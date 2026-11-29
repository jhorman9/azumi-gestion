import { NextResponse } from "next/server";
import type { RowDataPacket } from "mysql2";
import { getCurrentUser } from "@/lib/auth/session";
import { hasPermission } from "@/lib/auth/roles";
import { getDbPool } from "@/lib/db";
import { writeAuditLog } from "@/lib/finance/audit";
import { isValidPayrollPaymentDate, todayInPanama } from "@/lib/finance/dates";
import { findConflictingPayrollPeriod, hasConflictingPayrollPayment, lockPayrollEmployees } from "@/lib/payroll/duplicates";
import { getSameOriginUrl, hasSameOrigin } from "@/lib/security/origin";

interface PayrollRunRow extends RowDataPacket {
  status: "draft" | "paid" | "void";
  payment_date: string | null;
  period_start: string;
  period_end: string;
}

interface PayrollEmployeeIdRow extends RowDataPacket {
  employee_id: string | number;
}

export async function POST(request: Request) {
  if (!hasSameOrigin(request)) {
    return NextResponse.json({ error: "Solicitud no válida." }, { status: 403 });
  }
  const actor = await getCurrentUser();
  if (!actor || !hasPermission(actor.role, "finance:write")) {
    return NextResponse.json({ error: "Acceso denegado." }, { status: 403 });
  }

  const segments = new URL(request.url).pathname.split("/");
  const runId = segments[segments.length - 2];
  if (!/^[1-9]\d*$/.test(runId)) {
    return NextResponse.json({ error: "Nómina no válida." }, { status: 400 });
  }

  const formData = await request.formData();
  const action = String(formData.get("action") ?? "");
  if (action !== "pay" && action !== "void" && action !== "update-date") {
    return NextResponse.json({ error: "Acción no válida." }, { status: 400 });
  }

  const paymentDate = formData.get("payment_date");
  if ((action === "pay" || action === "update-date") &&
      !isValidPayrollPaymentDate(paymentDate, todayInPanama())) {
    return NextResponse.redirect(
      getSameOriginUrl(request, "/dashboard/payroll?error=payment-date"),
      303,
    );
  }

  const connection = await getDbPool().getConnection();
  try {
    await connection.query("SET TRANSACTION ISOLATION LEVEL READ COMMITTED");
    await connection.beginTransaction();
    const [rows] = await connection.execute<PayrollRunRow[]>(
      `SELECT status, DATE_FORMAT(payment_date, '%Y-%m-%d') AS payment_date,
              DATE_FORMAT(period_start, '%Y-%m-%d') AS period_start,
              DATE_FORMAT(period_end, '%Y-%m-%d') AS period_end
       FROM payroll_runs WHERE id = ? FOR UPDATE`,
      [runId],
    );
    const run = rows[0];
    if (!run || (action === "pay" && run.status !== "draft") ||
        (action === "update-date" && run.status !== "paid") ||
        (action === "void" && run.status === "void")) {
      await connection.rollback();
      return NextResponse.redirect(
        getSameOriginUrl(request, "/dashboard/payroll?error=locked"),
        303,
      );
    }

    const [itemRows] = await connection.execute<PayrollEmployeeIdRow[]>(
      `SELECT employee_id FROM payroll_items WHERE payroll_run_id = ? ORDER BY employee_id`,
      [runId],
    );
    const employeeIds = itemRows.map((item) => String(item.employee_id));
    if (employeeIds.length) {
      await lockPayrollEmployees(connection, employeeIds);
    }
    if (action === "pay") {
      const conflict = await findConflictingPayrollPeriod(
        connection, employeeIds, run.period_start, run.period_end, runId,
      );
      if (conflict) {
        await connection.rollback();
        const query = new URLSearchParams({ error: "duplicate-period", history_run: conflict.runId });
        return NextResponse.redirect(
          getSameOriginUrl(request, `/dashboard/payroll?${query.toString()}#payroll-history`),
          303,
        );
      }
    }
    if ((action === "pay" || (action === "update-date" && paymentDate !== run.payment_date)) &&
        await hasConflictingPayrollPayment(connection, employeeIds, String(paymentDate), runId)) {
      await connection.rollback();
      const query = new URLSearchParams({ error: "duplicate", payment_date: String(paymentDate) });
      return NextResponse.redirect(
        getSameOriginUrl(request, `/dashboard/payroll?${query.toString()}#payroll-history`),
        303,
      );
    }

    if (action === "pay") {
      await connection.execute(
        `UPDATE payroll_runs
         SET status = 'paid', payment_date = ?, paid_at = UTC_TIMESTAMP(3),
             updated_at = GREATEST(UTC_TIMESTAMP(3), TIMESTAMPADD(MICROSECOND, 1000, updated_at))
         WHERE id = ?`,
        [String(paymentDate), runId],
      );
    } else if (action === "update-date") {
      await connection.execute(
        `UPDATE payroll_runs
         SET payment_date = ?,
             updated_at = GREATEST(UTC_TIMESTAMP(3), TIMESTAMPADD(MICROSECOND, 1000, updated_at))
         WHERE id = ?`,
        [String(paymentDate), runId],
      );
    } else {
      await connection.execute(
        `UPDATE payroll_runs
         SET status = 'void', paid_at = NULL, voided_at = UTC_TIMESTAMP(3),
             updated_at = GREATEST(UTC_TIMESTAMP(3), TIMESTAMPADD(MICROSECOND, 1000, updated_at))
         WHERE id = ?`,
        [runId],
      );
    }

    await writeAuditLog(connection, {
      actorUserId: actor.id,
      entityType: "payroll_run",
      entityId: runId,
      action: action === "update-date" ? "updated" : action === "pay" ? "paid" : "voided",
      beforeData: { status: run.status, paymentDate: run.payment_date },
      afterData: action === "void"
        ? { status: "void", paymentDate: run.payment_date }
        : { status: "paid", paymentDate },
    });
    await connection.commit();
    return NextResponse.redirect(
      getSameOriginUrl(request, `/dashboard/payroll?created=payroll-status&run=${runId}`),
      303,
    );
  } catch (error) {
    await connection.rollback();
    console.error("Payroll status update failed.", error);
    return NextResponse.redirect(
      getSameOriginUrl(request, "/dashboard/payroll?error=failed"),
      303,
    );
  } finally {
    connection.release();
  }
}
