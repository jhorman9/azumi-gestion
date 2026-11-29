import type { PoolConnection } from "mysql2/promise";
import type { RowDataPacket } from "mysql2";
import type { PayrollLineCalculated } from "./calculate";

interface TotalsRow extends RowDataPacket {
  regular_amount: string;
  overtime_amount: string;
  gross_amount: string;
  educational_amount: string;
  social_amount: string;
  other_amount: string;
  net_amount: string;
}

export async function updatePayrollItem(
  connection: PoolConnection,
  runId: string,
  itemId: string | number,
  line: PayrollLineCalculated,
): Promise<void> {
  await connection.execute(
    `UPDATE payroll_items SET hourly_rate = ?, days_worked = ?, hours_per_day = ?,
     regular_hours = ?, overtime_percent = ?, overtime_hourly_rate = ?, overtime_hours = ?,
     regular_amount = ?, overtime_amount = ?, gross_amount = ?, educational_discount_percent = ?,
     educational_discount_amount = ?, social_security_percent = ?, social_security_amount = ?,
     other_deductions = ?, net_amount = ? WHERE id = ?`,
    [line.hourlyRate, line.daysWorked, line.hoursPerDay, line.regularHours,
      line.overtimePercent, line.overtimeHourlyRate, line.overtimeHours,
      line.regularAmount, line.overtimeAmount, line.grossAmount, line.educationalPercent,
      line.educationalAmount, line.socialSecurityPercent, line.socialSecurityAmount,
      line.otherDeductions, line.netAmount, itemId],
  );
  const [rows] = await connection.execute<TotalsRow[]>(
    `SELECT SUM(regular_amount) AS regular_amount, SUM(overtime_amount) AS overtime_amount,
     SUM(gross_amount) AS gross_amount, SUM(educational_discount_amount) AS educational_amount,
     SUM(social_security_amount) AS social_amount, SUM(other_deductions) AS other_amount,
     SUM(net_amount) AS net_amount FROM payroll_items WHERE payroll_run_id = ?`,
    [runId],
  );
  const totals = rows[0];
  if (!totals || totals.net_amount === null) throw new Error("Payroll has no items.");
  await connection.execute(
    `UPDATE payroll_runs SET regular_amount = ?, overtime_amount = ?, gross_amount = ?,
     educational_discount_amount = ?, social_security_amount = ?,
     other_deductions_amount = ?, net_amount = ?,
     updated_at = GREATEST(UTC_TIMESTAMP(3), TIMESTAMPADD(MICROSECOND, 1000, updated_at))
     WHERE id = ?`,
    [totals.regular_amount, totals.overtime_amount, totals.gross_amount, totals.educational_amount,
      totals.social_amount, totals.other_amount, totals.net_amount, runId],
  );
}
