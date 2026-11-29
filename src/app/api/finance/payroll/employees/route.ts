import { NextResponse } from "next/server";
import type { ResultSetHeader } from "mysql2";
import { getCurrentUser } from "@/lib/auth/session";
import { hasPermission } from "@/lib/auth/roles";
import { writeAuditLog } from "@/lib/finance/audit";
import { getDbPool } from "@/lib/db";
import { hasSameOrigin } from "@/lib/security/origin";

export async function POST(request: Request) {
  if (!hasSameOrigin(request)) {
    return NextResponse.json({ error: "Solicitud no válida." }, { status: 403 });
  }

  const actor = await getCurrentUser();
  if (!actor || !hasPermission(actor.role, "finance:write")) {
    return NextResponse.json({ error: "Acceso denegado." }, { status: 403 });
  }

  let body: {
    full_name?: unknown;
    position?: unknown;
    hourly_rate?: unknown;
    hours_per_day?: unknown;
    overtime_percent?: unknown;
    educational_percent?: unknown;
    social_percent?: unknown;
  };

  try {
    body = await request.json();
  } catch {
    return NextResponse.json({ error: "Datos no válidos." }, { status: 400 });
  }

  const fullName = String(body.full_name ?? "").trim();
  const position = String(body.position ?? "").trim();
  const hourlyRate = String(body.hourly_rate ?? "").trim();
  const hoursPerDay = String(body.hours_per_day ?? "8").trim();
  const overtimePercent = String(body.overtime_percent ?? "25").trim();
  const educationalPercent = String(body.educational_percent ?? "1.25").trim();
  const socialPercent = String(body.social_percent ?? "9.75").trim();
  const decimal = /^\d{1,7}(?:\.\d{1,2})?$/;

  if (!fullName || fullName.length > 190 || position.length > 120 ||
      !decimal.test(hourlyRate) || !decimal.test(hoursPerDay) ||
      !decimal.test(overtimePercent) || !decimal.test(educationalPercent) ||
      !decimal.test(socialPercent)) {
    return NextResponse.json(
      { error: "Revisa los datos del colaborador." },
      { status: 400 },
    );
  }

  const connection = await getDbPool().getConnection();
  try {
    await connection.beginTransaction();
    const [result] = await connection.execute<ResultSetHeader>(
      `INSERT INTO payroll_employees
        (full_name, position, hourly_rate, hours_per_day, overtime_percent,
         educational_discount_percent, social_security_percent, is_active,
         created_by, created_at, updated_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, 1, ?, UTC_TIMESTAMP(3), UTC_TIMESTAMP(3))`,
      [
        fullName,
        position || null,
        hourlyRate,
        hoursPerDay,
        overtimePercent,
        educationalPercent,
        socialPercent,
        actor.id,
      ],
    );
    await writeAuditLog(connection, {
      actorUserId: actor.id,
      entityType: "payroll_employee",
      entityId: String(result.insertId),
      action: "created",
      afterData: { fullName, position, hourlyRate, hoursPerDay, overtimePercent, educationalPercent, socialPercent },
    });
    await connection.commit();
    return NextResponse.json({
      employee: {
        id: String(result.insertId),
        full_name: fullName,
        position: position || null,
        hourly_rate: hourlyRate,
        hours_per_day: hoursPerDay,
        overtime_percent: overtimePercent,
        educational_discount_percent: educationalPercent,
        social_security_percent: socialPercent,
      },
    });
  } catch (error) {
    await connection.rollback();
    console.error("Payroll employee creation failed.", error);
    return NextResponse.json(
      { error: "No fue posible registrar el colaborador." },
      { status: 500 },
    );
  } finally {
    connection.release();
  }
}
