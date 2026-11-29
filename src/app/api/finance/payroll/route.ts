import { NextResponse } from "next/server";
import type { ResultSetHeader, RowDataPacket } from "mysql2";
import type { PoolConnection } from "mysql2/promise";
import { getCurrentUser } from "@/lib/auth/session";
import { hasPermission } from "@/lib/auth/roles";
import { getDbPool } from "@/lib/db";
import { writeAuditLog } from "@/lib/finance/audit";
import { sumMoney } from "@/lib/finance/money";
import { isValidBusinessDate, isValidPayrollPaymentDate, todayInPanama } from "@/lib/finance/dates";
import { getSameOriginUrl, hasSameOrigin } from "@/lib/security/origin";
import { calculatePayrollLine } from "@/lib/payroll/calculate";
import { findConflictingPayrollPeriod, hasConflictingPayrollPayment } from "@/lib/payroll/duplicates";

interface EmployeeRow extends RowDataPacket {
  id: string | number;
  full_name: string;
  is_active: number;
}

export async function POST(request: Request) {
  if (!hasSameOrigin(request)) {
    return NextResponse.json({ error: "Solicitud no válida." }, { status: 403 });
  }

  const actor = await getCurrentUser();
  if (!actor || !hasPermission(actor.role, "finance:write")) {
    return NextResponse.json({ error: "Acceso denegado." }, { status: 403 });
  }

  let body: {
    period_start?: unknown;
    period_end?: unknown;
    status?: unknown;
    payment_method?: unknown;
    payment_date?: unknown;
    payment_reference?: unknown;
    lines?: unknown;
  };

  try {
    body = await request.json();
  } catch {
    return NextResponse.json({ error: "Datos no válidos." }, { status: 400 });
  }

  if (
    typeof body.period_start !== "string" ||
    !isValidBusinessDate(body.period_start) ||
    typeof body.period_end !== "string" ||
    !isValidBusinessDate(body.period_end) ||
    body.period_end < body.period_start ||
    (body.status !== "draft" && body.status !== "paid") ||
    !["cash", "card", "transfer", "yappy", "other"].includes(String(body.payment_method)) ||
    !Array.isArray(body.lines) ||
    body.lines.length === 0
  ) {
    return NextResponse.json({ error: "Revisa el periodo, el pago y los colaboradores." }, { status: 400 });
  }

  if (body.status === "paid" &&
      !isValidPayrollPaymentDate(body.payment_date, todayInPanama())) {
    return NextResponse.json(
      { error: "Indica una fecha real de pago válida, no posterior a hoy." },
      { status: 400 },
    );
  }

  let connection: PoolConnection | undefined;

  try {
    connection = await getDbPool().getConnection();
    await connection.query("SET TRANSACTION ISOLATION LEVEL READ COMMITTED");
    await connection.beginTransaction();

    const employeeIds = body.lines.map((line) =>
      typeof line === "object" && line !== null && "employeeId" in line
        ? String(line.employeeId)
        : "",
    );

    if (new Set(employeeIds).size !== employeeIds.length ||
        employeeIds.some((id) => !/^[1-9]\d*$/.test(id))) {
      await connection.rollback();
      return NextResponse.json({ error: "Hay colaboradores duplicados o no válidos." }, { status: 400 });
    }

    const placeholders = employeeIds.map(() => "?").join(", ");
    const [employees] = await connection.execute<EmployeeRow[]>(
      `SELECT id, full_name, is_active
       FROM payroll_employees
       WHERE id IN (${placeholders}) AND is_active = 1
       ORDER BY id
       FOR UPDATE`,
      employeeIds,
    );
    const employeeMap = new Map(employees.map((employee) => [String(employee.id), employee]));

    if (employeeMap.size !== employeeIds.length) {
      await connection.rollback();
      return NextResponse.json({ error: "Uno o más colaboradores no están activos." }, { status: 400 });
    }

    if (body.status === "paid") {
      const conflict = await findConflictingPayrollPeriod(
        connection, employeeIds, body.period_start, body.period_end,
      );
      if (conflict) {
        await connection.rollback();
        return NextResponse.json(
          {
            error: `${conflict.employeeName} ya tiene una nómina pagada en una quincena de este período (${conflict.periodStart} al ${conflict.periodEnd}). Corrige el registro existente.`,
            conflict_type: "period",
            run_id: conflict.runId,
          },
          { status: 409 },
        );
      }
    }

    if (body.status === "paid" &&
        await hasConflictingPayrollPayment(connection, employeeIds, String(body.payment_date))) {
      await connection.rollback();
      return NextResponse.json(
        { error: "Ya existe un pago para al menos un colaborador en esa fecha. Corrige la nómina existente en el historial.", conflict_type: "date" },
        { status: 409 },
      );
    }

    const calculated = body.lines.map((rawLine) => {
      if (typeof rawLine !== "object" || rawLine === null) {
        throw new Error("Invalid payroll line.");
      }
      const line = rawLine as Record<string, unknown>;
      const employeeId = String(line.employeeId);
      const employee = employeeMap.get(employeeId);
      if (!employee) throw new Error("Invalid employee.");

      return calculatePayrollLine({
        employeeId,
        employeeName: employee.full_name,
        hourlyRate: String(line.hourlyRate ?? ""),
        daysWorked: String(line.daysWorked ?? ""),
        hoursPerDay: String(line.hoursPerDay ?? ""),
        overtimePercent: String(line.overtimePercent ?? ""),
        overtimeHours: String(line.overtimeHours ?? ""),
        educationalPercent: String(line.educationalPercent ?? ""),
        socialSecurityPercent: String(line.socialSecurityPercent ?? ""),
        otherDeductions: String(line.otherDeductions ?? "0"),
      });
    });

    const regularAmount = sumMoney(calculated.map((line) => line.regularAmount));
    const overtimeAmount = sumMoney(calculated.map((line) => line.overtimeAmount));
    const grossAmount = sumMoney(calculated.map((line) => line.grossAmount));
    const educationalAmount = sumMoney(calculated.map((line) => line.educationalAmount));
    const socialAmount = sumMoney(calculated.map((line) => line.socialSecurityAmount));
    const otherAmount = sumMoney(calculated.map((line) => line.otherDeductions));
    const netAmount = sumMoney(calculated.map((line) => line.netAmount));
    const periodStart = String(body.period_start);
    const periodEnd = String(body.period_end);
    const status = String(body.status);
    const paymentMethod = String(body.payment_method);
    const reference = typeof body.payment_reference === "string" && body.payment_reference.trim()
      ? body.payment_reference.trim().slice(0, 120)
      : null;

    const [runResult] = await connection.execute<ResultSetHeader>(
      `INSERT INTO payroll_runs
        (period_start, period_end, status, payment_method, payment_reference, payment_date,
         regular_amount, overtime_amount, gross_amount,
         educational_discount_amount, social_security_amount,
         other_deductions_amount, net_amount,
         paid_at, voided_at, created_by, created_at, updated_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?,
         CASE WHEN ? = 1 THEN UTC_TIMESTAMP(3) ELSE NULL END,
         NULL, ?, UTC_TIMESTAMP(3), UTC_TIMESTAMP(3))`,
      [
        periodStart,
        periodEnd,
        status,
        paymentMethod,
        reference,
        status === "paid" ? String(body.payment_date) : null,
        regularAmount,
        overtimeAmount,
        grossAmount,
        educationalAmount,
        socialAmount,
        otherAmount,
        netAmount,
        status === "paid" ? 1 : 0,
        actor.id,
      ],
    );

    const runId = String(runResult.insertId);

    for (const line of calculated) {
      await connection.execute(
        `INSERT INTO payroll_items
          (payroll_run_id, employee_id, employee_name, hourly_rate,
           days_worked, hours_per_day, regular_hours, overtime_percent,
           overtime_hourly_rate, overtime_hours, regular_amount,
           overtime_amount, gross_amount, educational_discount_percent,
           educational_discount_amount, social_security_percent,
           social_security_amount, other_deductions, net_amount)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        [
          runId,
          line.employeeId,
          line.employeeName,
          line.hourlyRate,
          line.daysWorked,
          line.hoursPerDay,
          line.regularHours,
          line.overtimePercent,
          line.overtimeHourlyRate,
          line.overtimeHours,
          line.regularAmount,
          line.overtimeAmount,
          line.grossAmount,
          line.educationalPercent,
          line.educationalAmount,
          line.socialSecurityPercent,
          line.socialSecurityAmount,
          line.otherDeductions,
          line.netAmount,
        ],
      );
    }

    await writeAuditLog(connection, {
      actorUserId: actor.id,
      entityType: "payroll_run",
      entityId: runId,
      action: body.status === "paid" ? "paid" : "created",
      afterData: {
        periodStart: body.period_start,
        periodEnd: body.period_end,
        status: body.status,
        paymentMethod: body.payment_method,
        paymentDate: status === "paid" ? body.payment_date : null,
        netAmount,
        employeeCount: calculated.length,
      },
    });

    await connection.commit();
    return NextResponse.redirect(
      getSameOriginUrl(request, `/dashboard/payroll?created=payroll&run=${runId}`),
      303,
    );
  } catch (error) {
    if (connection) {
      try {
        await connection.rollback();
      } catch {
        console.error("Payroll rollback failed.");
      }
    }
    console.error("Payroll run creation failed.", error);
    return NextResponse.json({ error: "No fue posible guardar la nómina." }, { status: 400 });
  } finally {
    connection?.release();
  }
}
