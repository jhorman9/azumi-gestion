import type { RowDataPacket } from "mysql2";
import type { Pool } from "mysql2/promise";

export interface PayrollReportFilter {
  paymentDate?: string;
  start?: string;
  end?: string;
  employeeId?: string;
  runId?: string;
  invalid?: boolean;
}

interface AmountRow extends RowDataPacket {
  amount: string;
}

export interface PayrollEmployeeTotal extends RowDataPacket {
  employee_id: string | number;
  employee_name: string;
  amount: string;
  payment_count: number | string;
}

export function payrollHistoryFilter(filter: PayrollReportFilter): {
  where: string;
  values: string[];
} {
  if (filter.invalid) return { where: "WHERE 1 = 0", values: [] };
  const clauses: string[] = [];
  const values: string[] = [];
  if (filter.paymentDate) {
    clauses.push("pr.payment_date = ?");
    values.push(filter.paymentDate);
  }
  if (filter.start) {
    clauses.push("pr.payment_date >= ?");
    values.push(filter.start);
  }
  if (filter.end) {
    clauses.push("pr.payment_date <= ?");
    values.push(filter.end);
  }
  if (filter.employeeId) {
    clauses.push("EXISTS (SELECT 1 FROM payroll_items filter_item WHERE filter_item.payroll_run_id = pr.id AND filter_item.employee_id = ?)");
    values.push(filter.employeeId);
  }
  if (filter.runId) {
    clauses.push("pr.id = ?");
    values.push(filter.runId);
  }
  return {
    where: clauses.length ? `WHERE ${clauses.join(" AND ")}` : "",
    values,
  };
}

export async function getPayrollPaidTotal(
  pool: Pool,
  filter: PayrollReportFilter,
): Promise<string> {
  const { where, values } = payrollHistoryFilter({ ...filter, employeeId: undefined });
  const conditions = where ? `${where} AND pr.status = 'paid'` : "WHERE pr.status = 'paid'";
  const [rows] = await pool.execute<AmountRow[]>(
    `SELECT COALESCE(SUM(pi.net_amount), 0.00) AS amount
     FROM payroll_items pi
     JOIN payroll_runs pr ON pr.id = pi.payroll_run_id
     ${conditions}
       AND pr.payment_date IS NOT NULL
       ${filter.employeeId ? "AND pi.employee_id = ?" : ""}`,
    filter.employeeId ? [...values, filter.employeeId] : values,
  );
  return rows[0]?.amount ?? "0.00";
}

export async function getPayrollEmployeeTotals(
  pool: Pool,
  filter: PayrollReportFilter,
): Promise<PayrollEmployeeTotal[]> {
  const { where, values } = payrollHistoryFilter({ ...filter, employeeId: undefined });
  const conditions = where ? `${where} AND pr.status = 'paid'` : "WHERE pr.status = 'paid'";
  const [rows] = await pool.execute<PayrollEmployeeTotal[]>(
    `SELECT pi.employee_id, e.full_name AS employee_name,
            COALESCE(SUM(pi.net_amount), 0.00) AS amount,
            COUNT(*) AS payment_count
     FROM payroll_items pi
     JOIN payroll_runs pr ON pr.id = pi.payroll_run_id
     JOIN payroll_employees e ON e.id = pi.employee_id
     ${conditions}
       AND pr.payment_date IS NOT NULL
       ${filter.employeeId ? "AND pi.employee_id = ?" : ""}
     GROUP BY pi.employee_id, e.full_name
     ORDER BY e.full_name, pi.employee_id`,
    filter.employeeId ? [...values, filter.employeeId] : values,
  );
  return rows;
}
