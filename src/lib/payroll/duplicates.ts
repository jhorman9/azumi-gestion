import type { RowDataPacket } from "mysql2";
import type { PoolConnection } from "mysql2/promise";

interface ConflictRow extends RowDataPacket {
  id: string | number;
}

interface PeriodConflictRow extends RowDataPacket {
  id: string | number;
  employee_name: string;
  period_start: string;
  period_end: string;
}

export function quincenaBounds(periodStart: string, periodEnd: string) {
  const startMonth = periodStart.slice(0, 7);
  const endMonth = periodEnd.slice(0, 7);
  const start = `${startMonth}-${Number(periodStart.slice(8, 10)) <= 15 ? "01" : "16"}`;
  const [year, month] = endMonth.split("-").map(Number);
  const end = Number(periodEnd.slice(8, 10)) <= 15
    ? `${endMonth}-15`
    : new Date(Date.UTC(year, month, 0)).toISOString().slice(0, 10);
  return { start, end };
}

export async function lockPayrollEmployees(
  connection: PoolConnection,
  employeeIds: string[],
): Promise<void> {
  if (employeeIds.length === 0) return;
  const placeholders = employeeIds.map(() => "?").join(", ");
  await connection.execute(
    `SELECT id FROM payroll_employees
     WHERE id IN (${placeholders}) ORDER BY id FOR UPDATE`,
    employeeIds,
  );
}

// Call only after locking the employees in a READ COMMITTED transaction.
// The lock serializes payment changes; the read then sees the previous commit.
export async function hasConflictingPayrollPayment(
  connection: PoolConnection,
  employeeIds: string[],
  paymentDate: string,
  excludeRunId?: string,
): Promise<boolean> {
  if (employeeIds.length === 0) return false;
  const placeholders = employeeIds.map(() => "?").join(", ");
  const [rows] = await connection.execute<ConflictRow[]>(
    `SELECT pr.id
     FROM payroll_items pi
     JOIN payroll_runs pr ON pr.id = pi.payroll_run_id
     WHERE pi.employee_id IN (${placeholders})
       AND pr.status = 'paid'
       AND pr.payment_date = ?
       ${excludeRunId ? "AND pr.id <> ?" : ""}
     LIMIT 1`,
    [...employeeIds, paymentDate, ...(excludeRunId ? [excludeRunId] : [])],
  );
  return rows.length > 0;
}

// The caller must hold the same employee locks used by payment-date checks.
export async function findConflictingPayrollPeriod(
  connection: PoolConnection,
  employeeIds: string[],
  periodStart: string,
  periodEnd: string,
  excludeRunId?: string,
): Promise<{ runId: string; employeeName: string; periodStart: string; periodEnd: string } | null> {
  if (employeeIds.length === 0) return null;
  const { start, end } = quincenaBounds(periodStart, periodEnd);
  const placeholders = employeeIds.map(() => "?").join(", ");
  const [rows] = await connection.execute<PeriodConflictRow[]>(
    `SELECT pr.id, pi.employee_name,
            DATE_FORMAT(pr.period_start, '%Y-%m-%d') AS period_start,
            DATE_FORMAT(pr.period_end, '%Y-%m-%d') AS period_end
     FROM payroll_items pi
     JOIN payroll_runs pr ON pr.id = pi.payroll_run_id
     WHERE pi.employee_id IN (${placeholders})
       AND pr.status = 'paid'
       AND pr.period_start <= ? AND pr.period_end >= ?
       ${excludeRunId ? "AND pr.id <> ?" : ""}
     ORDER BY pr.period_start, pr.id, pi.employee_id
     LIMIT 1`,
    [...employeeIds, end, start, ...(excludeRunId ? [excludeRunId] : [])],
  );
  const row = rows[0];
  return row ? {
    runId: String(row.id),
    employeeName: row.employee_name,
    periodStart: row.period_start,
    periodEnd: row.period_end,
  } : null;
}
