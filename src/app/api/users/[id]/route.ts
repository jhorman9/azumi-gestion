import bcrypt from "bcryptjs";
import type { RowDataPacket } from "mysql2";
import { NextResponse } from "next/server";
import { verifyCredentials } from "@/lib/auth/credentials";
import { getCurrentUser, revokeCurrentSession } from "@/lib/auth/session";
import { hasPermission } from "@/lib/auth/roles";
import { getDbPool } from "@/lib/db";
import { hasSameOrigin } from "@/lib/security/origin";
import {
  loginSchema,
  passwordChangeSchema,
  profileSchema,
} from "@/lib/validation/auth";

function fail(error: string, status = 400) {
  return NextResponse.json({ error }, { status });
}

export async function POST(
  request: Request,
  context: { params: Promise<{ id: string }> },
) {
  if (!hasSameOrigin(request)) return fail("Solicitud no válida.", 403);
  const actor = await getCurrentUser();
  if (!actor) return fail("Vuelve a iniciar sesión.", 401);
  const { id } = await context.params;
  if (
    !/^[1-9]\d{0,19}$/.test(id) ||
    BigInt(id) > BigInt("18446744073709551615")
  ) {
    return fail("Usuario no válido.");
  }
  const form = await request.formData().catch(() => null);
  const action = form?.get("action");
  if (!form || (action !== "profile" && action !== "password")) {
    return fail("Solicitud no válida.");
  }

  const self = actor.id === id;
  const personal = self && action === "password";
  if (!personal && !hasPermission(actor.role, "users:manage")) {
    return fail("Acceso denegado.", 403);
  }

  let profile;
  let hash;
  let currentHash;
  if (action === "profile") {
    const parsed = profileSchema.safeParse(Object.fromEntries(form));
    if (!parsed.success) return fail("Revisa el nombre, el correo y el rol.");
    profile = parsed.data;
    if (self && profile.role !== actor.role)
      return fail("No puedes cambiar tu propio rol.");
  } else {
    const parsed = passwordChangeSchema.safeParse(Object.fromEntries(form));
    if (!parsed.success) return fail(parsed.error.issues[0].message);
    if (self) {
      const login = loginSchema.safeParse({
        email: actor.email,
        password: form.get("current"),
      });
      if (!login.success) return fail("Ingresa tu contraseña actual.");
      const check = await verifyCredentials(actor.email, login.data.password);
      if (check.status === "rate-limited")
        return fail("Demasiados intentos. Intenta más tarde.", 429);
      if (check.status !== "authenticated" || check.user.id !== id) {
        return fail("La contraseña actual es incorrecta.");
      }
      if (login.data.password === parsed.data.password)
        return fail("Elige una contraseña diferente.");
      currentHash = check.verifiedHash;
    }
    hash = await bcrypt.hash(parsed.data.password, 12);
  }

  const db = await getDbPool().getConnection();
  try {
    await db.beginTransaction();
    // Lock actor and target together. The actor must remain an active admin
    // throughout any change to another account, even during concurrent edits.
    const [rows] = await db.execute<RowDataPacket[]>(
      `SELECT id, name, email, user_role, password_hash FROM users
       WHERE id IN (?, ?) ORDER BY id FOR UPDATE`,
      [actor.id, id],
    );
    const target = rows.find((row) => String(row.id) === id);
    const session = await getCurrentUser(db);
    if (
      !session ||
      session.id !== actor.id ||
      (!personal && !hasPermission(session.role, "users:manage"))
    ) {
      await db.rollback();
      return fail("Sesión inválida o permisos insuficientes.", 403);
    }
    if (!target || target.user_role === "menu_editor") {
      await db.rollback();
      return fail("Usuario inexistente o rol retirado.", 404);
    }
    if (personal && target.password_hash !== currentHash) {
      await db.rollback();
      return fail("La contraseña cambió. Vuelve a iniciar sesión.", 409);
    }

    const before = {
      name: target.name,
      email: target.email,
      role: target.user_role,
    };
    if (profile) {
      await db.execute(
        `UPDATE users SET name = ?, email = ?, user_role = ?, updated_at = UTC_TIMESTAMP(3)
         WHERE id = ?`,
        [profile.name, profile.email, profile.role, id],
      );
    } else {
      if (!hash) throw new Error("Missing password hash");
      await db.execute(
        "UPDATE users SET password_hash = ?, updated_at = UTC_TIMESTAMP(3) WHERE id = ?",
        [hash, id],
      );
    }
    if (
      !profile ||
      profile.role !== before.role ||
      (!self && profile.email !== before.email)
    ) {
      await db.execute("DELETE FROM auth_sessions WHERE user_id = ?", [id]);
    }
    await db.execute(
      `INSERT INTO audit_logs
       (actor_user_id, entity_type, entity_id, action, before_data, after_data, created_at)
       VALUES (?, 'user', ?, ?, ?, ?, UTC_TIMESTAMP(3))`,
      [
        actor.id,
        id,
        profile ? "updated" : "password_changed",
        profile ? JSON.stringify(before) : null,
        profile ? JSON.stringify(profile) : null,
      ],
    );
    await db.commit();
  } catch (error) {
    await db.rollback();
    if (
      error instanceof Error &&
      "code" in error &&
      error.code === "ER_DUP_ENTRY"
    ) {
      return fail("Ya existe una cuenta con ese correo.", 409);
    }
    return fail("No se pudieron guardar los cambios.", 503);
  } finally {
    db.release();
  }
  if (personal) await revokeCurrentSession();
  return NextResponse.json({ ok: true, personal });
}
