import assert from "node:assert/strict";
import test from "node:test";
import {
  getPayrollEmployeeTotals,
  getPayrollPaidTotal,
  payrollHistoryFilter,
} from "../src/lib/payroll/report.ts";
import { findConflictingPayrollPeriod, hasConflictingPayrollPayment, lockPayrollEmployees } from "../src/lib/payroll/duplicates.ts";
import { calculatePayrollLine } from "../src/lib/payroll/calculate.ts";
import { updatePayrollItem } from "../src/lib/payroll/update-item.ts";

test("combines history filters and preserves parameter values", () => {
  const filter = payrollHistoryFilter({
    paymentDate: "2026-01-15",
    start: "2026-01-01",
    end: "2026-01-31",
    employeeId: "2",
  });
  assert.deepEqual(filter.values, ["2026-01-15", "2026-01-01", "2026-01-31", "2"]);
  assert.match(filter.where, /EXISTS/);
  assert.deepEqual(payrollHistoryFilter({ invalid: true }), { where: "WHERE 1 = 0", values: [] });
  const singleRun = payrollHistoryFilter({ runId: "123" });
  assert.match(singleRun.where, /pr\.id = \?/);
  assert.deepEqual(singleRun.values, ["123"]);
});

test("sums paid payroll by actual date and employee", {
  skip: process.env.PAYROLL_TEST_DB !== "1",
}, async () => {
  const { default: mysql } = await import("mysql2/promise");
  const db = await mysql.createConnection({
    host: process.env.DB_HOST,
    port: Number(process.env.DB_PORT || 3306),
    user: process.env.DB_USER,
    password: process.env.DB_PASSWORD,
    database: process.env.DB_NAME,
  });
  try {
    for (const table of ["payroll_runs", "payroll_employees", "payroll_items"]) {
      await db.query(`CREATE TEMPORARY TABLE test_${table} LIKE ${table}`);
    }
    const isolatedDb = {
      execute(sql, values) {
        return db.execute(sql.replace(/\bpayroll_(runs|employees|items)\b/g, "test_payroll_$1"), values);
      },
    };
    await isolatedDb.execute(
      `INSERT INTO payroll_employees (id, full_name, hourly_rate, created_by, created_at, updated_at)
       VALUES (1, 'Empleado A', 1, 1, UTC_TIMESTAMP(3), UTC_TIMESTAMP(3)),
              (2, 'Empleado B', 1, 1, UTC_TIMESTAMP(3), UTC_TIMESTAMP(3))`,
    );
    const runs = [
      [1, "paid", "2026-01-15"],
      [2, "paid", "2026-01-16"],
      [3, "paid", "2026-02-01"],
      [4, "void", "2026-01-15"],
      [5, "draft", null],
      [6, "paid", null],
    ];
    for (const [id, status, date] of runs) {
      await isolatedDb.execute(
        `INSERT INTO payroll_runs
         (id, period_start, period_end, status, payment_method, payment_date,
          paid_at, created_by, created_at, updated_at)
         VALUES (?, '2026-01-01', '2026-01-15', ?, 'cash', ?,
                 CASE WHEN ? = 1 THEN UTC_TIMESTAMP(3) ELSE NULL END,
                 1, UTC_TIMESTAMP(3), UTC_TIMESTAMP(3))`,
        [id, status, date, status === "paid" ? 1 : 0],
      );
    }
    for (const [runId, employeeId, amount] of [
      [1, 1, "100.00"], [1, 2, "50.00"],
      [2, 1, "70.00"], [2, 2, "80.00"],
      [3, 1, "25.00"], [4, 1, "999.00"],
      [5, 1, "999.00"], [6, 1, "999.00"],
    ]) {
      await isolatedDb.execute(
        `INSERT INTO payroll_items
         (payroll_run_id, employee_id, employee_name, hourly_rate, days_worked,
          hours_per_day, regular_hours, overtime_percent, overtime_hourly_rate,
          overtime_hours, regular_amount, overtime_amount, gross_amount,
          educational_discount_percent, educational_discount_amount,
          social_security_percent, social_security_amount, other_deductions, net_amount)
         VALUES (?, ?, 'Prueba', 1, 1, 1, 1, 0, 1, 0, ?, 0, ?, 0, 0, 0, 0, 0, ?)`,
        [runId, employeeId, amount, amount, amount],
      );
    }
    await db.beginTransaction();
    await lockPayrollEmployees(isolatedDb, ["1", "2"]);
    assert.equal(await hasConflictingPayrollPayment(isolatedDb, ["1"], "2026-01-15"), true);
    assert.equal(await hasConflictingPayrollPayment(isolatedDb, ["1"], "2026-01-15", "1"), false);
    assert.equal(await hasConflictingPayrollPayment(isolatedDb, ["2"], "2026-02-01"), false);
    assert.equal(await hasConflictingPayrollPayment(isolatedDb, ["1"], "2026-01-17"), false);
    assert.equal(await hasConflictingPayrollPayment(isolatedDb, [], "2026-01-15"), false);
    await isolatedDb.execute(
      "UPDATE payroll_runs SET status = 'void', paid_at = NULL WHERE id = 1",
    );
    assert.equal(await hasConflictingPayrollPayment(isolatedDb, ["1"], "2026-01-15"), false);
    await db.rollback();

    await isolatedDb.execute(
      `UPDATE payroll_runs SET period_start = '2026-01-16', period_end = '2026-01-31' WHERE id = 2`,
    );
    await isolatedDb.execute(
      `UPDATE payroll_runs SET period_start = '2026-02-01', period_end = '2026-02-15' WHERE id = 3`,
    );
    await isolatedDb.execute(
      `UPDATE payroll_runs SET period_start = '2026-02-16', period_end = '2026-02-28' WHERE id = 6`,
    );
    await db.beginTransaction();
    await lockPayrollEmployees(isolatedDb, ["1", "2"]);
    assert.equal((await findConflictingPayrollPeriod(isolatedDb, ["1"], "2026-01-14", "2026-01-14")).runId, "1");
    assert.equal((await findConflictingPayrollPeriod(isolatedDb, ["1"], "2026-01-16", "2026-01-31")).runId, "2");
    assert.equal((await findConflictingPayrollPeriod(isolatedDb, ["1"], "2026-01-15", "2026-01-16")).runId, "1");
    assert.equal((await findConflictingPayrollPeriod(isolatedDb, ["1"], "2026-02-16", "2026-02-28")).runId, "6");
    assert.equal((await findConflictingPayrollPeriod(isolatedDb, ["2", "1"], "2026-02-01", "2026-02-15")).runId, "3");
    assert.equal(await findConflictingPayrollPeriod(isolatedDb, ["2"], "2026-02-01", "2026-02-15"), null);
    assert.equal(await findConflictingPayrollPeriod(isolatedDb, ["1"], "2026-03-01", "2026-03-15"), null);
    assert.equal(await findConflictingPayrollPeriod(isolatedDb, ["2"], "2026-01-01", "2026-01-15", "1"), null);
    assert.equal(await findConflictingPayrollPeriod(isolatedDb, [], "2026-01-01", "2026-01-15"), null);
    await isolatedDb.execute("UPDATE payroll_runs SET status = 'void', paid_at = NULL WHERE id = 1");
    assert.equal(await findConflictingPayrollPeriod(isolatedDb, ["1"], "2026-01-01", "2026-01-15"), null);
    await db.rollback();

    await db.beginTransaction();
    const [itemRows] = await isolatedDb.execute(
      "SELECT id FROM payroll_items WHERE payroll_run_id = 1 AND employee_id = 1",
    );
    const line = calculatePayrollLine({
      employeeId: "1", employeeName: "Prueba", hourlyRate: "10", daysWorked: "2",
      hoursPerDay: "8", overtimePercent: "25", overtimeHours: "2",
      educationalPercent: "1", socialSecurityPercent: "0", otherDeductions: "5",
    });
    await updatePayrollItem(isolatedDb, "1", itemRows[0].id, line);
    const [updatedRuns] = await isolatedDb.execute(
      "SELECT gross_amount, educational_discount_amount, net_amount FROM payroll_runs WHERE id = 1",
    );
    assert.deepEqual(
      [updatedRuns[0].gross_amount, updatedRuns[0].educational_discount_amount, updatedRuns[0].net_amount],
      ["235.00", "1.85", "228.15"],
    );
    await db.rollback();
    const [rolledBack] = await isolatedDb.execute(
      "SELECT net_amount FROM payroll_items WHERE id = ?", [itemRows[0].id],
    );
    assert.equal(rolledBack[0].net_amount, "100.00");
    const january = { start: "2026-01-01", end: "2026-01-31" };
    assert.equal(await getPayrollPaidTotal(isolatedDb, { runId: "1" }), "150.00");
    assert.equal(await getPayrollPaidTotal(isolatedDb, { runId: "1", employeeId: "1" }), "100.00");
    assert.equal(await getPayrollPaidTotal(isolatedDb, january), "300.00");
    assert.equal(await getPayrollPaidTotal(isolatedDb, { ...january, employeeId: "1" }), "170.00");
    assert.equal(await getPayrollPaidTotal(isolatedDb, { paymentDate: "2026-01-15" }), "150.00");
    assert.equal(await getPayrollPaidTotal(isolatedDb, { start: "2026-01-01", end: "2026-12-31" }), "325.00");
    assert.equal(await getPayrollPaidTotal(isolatedDb, { invalid: true }), "0.00");
    const employeeTotals = await getPayrollEmployeeTotals(isolatedDb, january);
    assert.deepEqual(employeeTotals.map((row) => [String(row.employee_id), row.amount]), [
      ["1", "170.00"], ["2", "130.00"],
    ]);
    assert.deepEqual(
      (await getPayrollEmployeeTotals(isolatedDb, { ...january, employeeId: "2" }))
        .map((row) => [String(row.employee_id), row.amount]),
      [["2", "130.00"]],
    );
    const { where, values } = payrollHistoryFilter({ ...january, employeeId: "2" });
    const [history] = await isolatedDb.execute(
      `SELECT COUNT(*) AS total FROM payroll_runs pr ${where}`,
      values,
    );
    assert.equal(Number(history[0].total), 2);

    const extraIds = Array.from({ length: 31 }, (_, index) => index + 10);
    await isolatedDb.execute(
      `INSERT INTO payroll_runs
       (id, period_start, period_end, status, payment_method, payment_date,
        paid_at, created_by, created_at, updated_at)
       VALUES ${extraIds.map(() =>
         "(?, '2026-01-01', '2026-01-15', 'paid', 'cash', '2026-01-15', UTC_TIMESTAMP(3), 1, UTC_TIMESTAMP(3), UTC_TIMESTAMP(3))"
       ).join(", ")}`,
      extraIds,
    );
    await isolatedDb.execute(
      `INSERT INTO payroll_items
       (payroll_run_id, employee_id, employee_name, hourly_rate, days_worked,
        hours_per_day, regular_hours, overtime_percent, overtime_hourly_rate,
        overtime_hours, regular_amount, overtime_amount, gross_amount,
        educational_discount_percent, educational_discount_amount,
        social_security_percent, social_security_amount, other_deductions, net_amount)
       VALUES ${extraIds.map(() => "(?, 1, 'Prueba', 1, 1, 1, 1, 0, 1, 0, 1, 0, 1, 0, 0, 0, 0, 0, 1)").join(", ")}`,
      extraIds,
    );
    assert.equal(await getPayrollPaidTotal(isolatedDb, january), "331.00");
    assert.equal(await getPayrollPaidTotal(isolatedDb, { ...january, employeeId: "1" }), "201.00");
  } finally {
    await db.end();
  }
});
