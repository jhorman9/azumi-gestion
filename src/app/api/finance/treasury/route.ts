import { NextResponse } from "next/server";
import { z } from "zod";
import type { ResultSetHeader, RowDataPacket } from "mysql2";
import { getCurrentUser } from "@/lib/auth/session";
import { hasPermission } from "@/lib/auth/roles";
import { getSameOriginUrl, hasSameOrigin } from "@/lib/security/origin";
import { getDbPool } from "@/lib/db";
import { writeAuditLog } from "@/lib/finance/audit";
import { isValidBusinessDate, todayInPanama } from "@/lib/finance/dates";
import { moneyToCents } from "@/lib/finance/money";
import { formFields } from "@/lib/finance/form";

const money = z.string().regex(/^\d{1,10}(?:\.\d{1,2})?$/);
const fields = z.object({
  account_name: z.string().trim().min(1).max(100),
  business_date: z
    .string()
    .refine((d) => isValidBusinessDate(d) && d <= todayInPanama()),
  amount: money,
});
const schema = z.discriminatedUnion("kind", [
  fields.extend({ kind: z.literal("balance") }),
  fields.extend({
    kind: z.literal("settlement"),
    fee: money,
    reference_code: z.string().trim().min(1).max(120),
  }),
  z.object({
    kind: z.literal("void"),
    id: z.string().regex(/^[1-9]\d{0,19}$/),
    reason: z.string().trim().min(1).max(500),
  }),
]);

export async function POST(request: Request) {
  if (!hasSameOrigin(request)) return new NextResponse(null, { status: 403 });
  const actor = await getCurrentUser();
  if (!actor || !hasPermission(actor.role, "finance:write"))
    return new NextResponse(null, { status: 403 });
  const redirect = (status: string) =>
    NextResponse.redirect(
      getSameOriginUrl(request, "/dashboard/treasury?result=" + status),
      303,
    );
  const form = await request.formData().catch(() => null);
  if (!form) return redirect("invalid");
  const parsed = schema.safeParse(formFields(form));
  if (!parsed.success) return redirect("invalid");
  const entry = parsed.data;
  if (
    entry.kind === "settlement" &&
    moneyToCents(entry.amount) <= moneyToCents(entry.fee)
  )
    return redirect("invalid");
  const db = await getDbPool().getConnection();
  try {
    await db.beginTransaction();
    if (entry.kind === "void") {
      const [rows] = await db.execute<RowDataPacket[]>(
        "SELECT * FROM treasury_entries WHERE id=? AND voided_at IS NULL FOR UPDATE",
        [entry.id],
      );
      if (!rows.length) {
        await db.rollback();
        return redirect("invalid");
      }
      await db.execute(
        "UPDATE treasury_entries SET voided_at=UTC_TIMESTAMP(3) WHERE id=?",
        [entry.id],
      );
      await writeAuditLog(db, {
        actorUserId: actor.id,
        entityType: "treasury",
        entityId: entry.id,
        action: "voided",
        beforeData: rows[0],
        afterData: entry,
      });
    } else {
      const [result] = await db.execute<ResultSetHeader>(
        `INSERT INTO treasury_entries(kind,account_name,business_date,reference_code,amount,fee,created_by,created_at)
        VALUES(?,?,?,?,?,?,?,UTC_TIMESTAMP(3))`,
        [
          entry.kind,
          entry.account_name,
          entry.business_date,
          entry.kind === "balance" ? entry.business_date : entry.reference_code,
          entry.amount,
          entry.kind === "balance" ? "0" : entry.fee,
          actor.id,
        ],
      );
      await writeAuditLog(db, {
        actorUserId: actor.id,
        entityType: "treasury",
        entityId: String(result.insertId),
        action: "created",
        afterData: entry,
      });
    }
    await db.commit();
    return redirect("ok");
  } catch (error) {
    await db.rollback();
    return redirect(
      (error as { code?: string }).code === "ER_DUP_ENTRY"
        ? "duplicate"
        : "failed",
    );
  } finally {
    db.release();
  }
}
