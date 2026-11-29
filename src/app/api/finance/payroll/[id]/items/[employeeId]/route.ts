import { NextResponse } from "next/server";
import type { RowDataPacket } from "mysql2";
import { getCurrentUser } from "@/lib/auth/session";
import { hasPermission } from "@/lib/auth/roles";
import { getDbPool } from "@/lib/db";
import { writeAuditLog } from "@/lib/finance/audit";
import { calculatePayrollLine, type PayrollLineInput } from "@/lib/payroll/calculate";
import { updatePayrollItem } from "@/lib/payroll/update-item";
import { getSameOriginUrl, hasSameOrigin } from "@/lib/security/origin";

interface RunRow extends RowDataPacket {
  status: "draft" | "paid" | "void";
  version: string;
}

interface ItemRow extends RowDataPacket {
  id: string | number;
  employee_name: string;
  hourly_rate: string;
  days_worked: string;
  hours_per_day: string;
  overtime_percent: string;
  overtime_hours: string;
  educational_discount_percent: string;
  social_security_percent: string;
  other_deductions: string;
  net_amount: string;
}

function back(request: Request, query: string) {
  if (request.headers.get("accept")?.includes("application/json")) {
    const result = new URLSearchParams(query);
    const error = result.get("error");
    const messages: Record<string, string> = {
      "invalid-edit": "Revisa los importes, descuentos y motivo de la corrección.",
      stale: "La nómina cambió mientras la editabas. Recarga la página y revisa los datos actuales.",
      locked: "La nómina o el colaborador ya no están disponibles para esta operación.",
      failed: "No fue posible completar la operación.",
    };
    return error
      ? NextResponse.json({ error: messages[error] ?? messages.failed }, { status: error === "stale" ? 409 : 400 })
      : NextResponse.json({ ok: true });
  }
  return NextResponse.redirect(getSameOriginUrl(request, `/dashboard/payroll?${query}#payroll-history`), 303);
}

export async function POST(
  request: Request,
  context: { params: Promise<{ id: string; employeeId: string }> },
) {
  if (!hasSameOrigin(request)) {
    return NextResponse.json({ error: "Solicitud no válida." }, { status: 403 });
  }
  const actor = await getCurrentUser();
  if (!actor || !hasPermission(actor.role, "finance:write")) {
    return NextResponse.json({ error: "Acceso denegado." }, { status: 403 });
  }
  const { id, employeeId } = await context.params;
  if (!/^[1-9]\d{0,19}$/.test(id) || !/^[1-9]\d{0,19}$/.test(employeeId)) {
    return back(request, "error=invalid-edit");
  }
  const form = await request.formData();
  const fields = {
    hourlyRate: 9999999999.99,
    daysWorked: 999.99,
    hoursPerDay: 999.99,
    overtimePercent: 999.99,
    overtimeHours: 99999.99,
    educationalPercent: 999.99,
    socialSecurityPercent: 999.99,
    otherDeductions: 9999999999.99,
  } as const;
  const inputs = {} as Omit<PayrollLineInput, "employeeId" | "employeeName">;
  for (const field of Object.keys(fields) as (keyof typeof fields)[]) {
    const value = form.get(field);
    if (typeof value !== "string" || !/^\d{1,10}(?:\.\d{1,2})?$/.test(value) ||
        Number(value) > fields[field]) {
      return back(request, "error=invalid-edit");
    }
    inputs[field] = value;
  }
  const reason = form.get("reason");
  const version = form.get("version");
  if (typeof reason !== "string" || !reason.trim() || reason.trim().length > 500 ||
      typeof version !== "string") {
    return back(request, "error=invalid-edit");
  }

  const connection = await getDbPool().getConnection();
  try {
    await connection.beginTransaction();
    const [runs] = await connection.execute<RunRow[]>(
      `SELECT status, DATE_FORMAT(updated_at, '%Y-%m-%dT%H:%i:%s.%f') AS version
       FROM payroll_runs WHERE id = ? FOR UPDATE`,
      [id],
    );
    if (!runs[0] || runs[0].status === "void") {
      await connection.rollback();
      return back(request, "error=locked");
    }
    if (runs[0].version !== version) {
      await connection.rollback();
      return back(request, "error=stale");
    }
    const [items] = await connection.execute<ItemRow[]>(
      `SELECT * FROM payroll_items WHERE payroll_run_id = ? AND employee_id = ? FOR UPDATE`,
      [id, employeeId],
    );
    const item = items[0];
    if (!item) {
      await connection.rollback();
      return back(request, "error=locked");
    }
    let line;
    try {
      line = calculatePayrollLine({ employeeId, employeeName: item.employee_name, ...inputs });
    } catch {
      await connection.rollback();
      return back(request, "error=invalid-edit");
    }
    if (Number(line.regularHours) > 99999.99 ||
        [line.overtimeHourlyRate, line.regularAmount, line.overtimeAmount, line.grossAmount,
          line.educationalAmount, line.socialSecurityAmount, line.netAmount]
          .some((value) => Number(value) > 9999999999.99)) {
      await connection.rollback();
      return back(request, "error=invalid-edit");
    }
    await updatePayrollItem(connection, id, item.id, line);
    await writeAuditLog(connection, {
      actorUserId: actor.id,
      entityType: "payroll_run",
      entityId: id,
      action: "updated",
      beforeData: { item },
      afterData: { item: line, reason: reason.trim() },
    });
    await connection.commit();
    return back(request, "created=payroll-edit");
  } catch (error) {
    await connection.rollback();
    console.error("Payroll item update failed.", error);
    return back(request, "error=failed");
  } finally {
    connection.release();
  }
}
