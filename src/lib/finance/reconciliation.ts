import type { PoolConnection } from "mysql2/promise";
import type { ResultSetHeader, RowDataPacket } from "mysql2";
import type { z } from "zod";
import type { closingFormSchema } from "@/lib/validation/finance";
import type { ClosingTotals } from "./closing";
import { writeAuditLog } from "./audit";
import { getDbPool } from "@/lib/db";

type Closing = z.output<typeof closingFormSchema>;

export async function closingSuppliers() {
  const [rows] = await getDbPool().query<RowDataPacket[]>(
    "SELECT id, legal_name, is_active FROM suppliers ORDER BY legal_name",
  );
  return rows.map((row) => ({
    id: String(row.id),
    name: String(row.legal_name),
    active: Boolean(row.is_active),
  }));
}

// Both callers hold the closing row lock and own the surrounding transaction.
export async function saveReconciliation(
  db: PoolConnection,
  id: string,
  actorUserId: string,
  data: Closing,
  totals: ClosingTotals,
) {
  const reconciliation = {
    opening_cash: data.opening_cash,
    pos_total: data.pos_total,
    counted_cash: data.counted_cash,
    sales_difference: totals.salesDifference,
    cash_difference: totals.cashDifference,
    difference_reason: data.difference_reason,
    revision: data.revision + 1,
  };
  await db.execute(
    `UPDATE daily_closings SET opening_cash=?,pos_total=?,counted_cash=?,
     sales_difference=?,cash_difference=?,difference_reason=?,revision=revision+1 WHERE id=?`,
    [
      data.opening_cash,
      data.pos_total,
      data.counted_cash,
      totals.salesDifference,
      totals.cashDifference,
      data.difference_reason,
      id,
    ],
  );
  const [current] = await db.execute<RowDataPacket[]>(
    "SELECT line_number FROM daily_closing_cash_outflows WHERE daily_closing_id=? FOR UPDATE",
    [id],
  );
  const [previous] = await db.execute<RowDataPacket[]>(
    `SELECT id,source_line,supplier_id,amount,status,DATE_FORMAT(incurred_on,'%Y-%m-%d') AS incurred_on
     FROM expenses WHERE source_closing_id=? FOR UPDATE`,
    [id],
  );
  // Display order can change. Never move an expense to another row or reuse a voided line.
  const existing = new Set(current.map((row) => Number(row.line_number)));
  const expenses = new Map(
    previous.map((item) => [Number(item.source_line), item]),
  );
  let highest = 0;
  for (const n of existing) highest = Math.max(highest, n);
  for (const n of expenses.keys()) highest = Math.max(highest, n);
  const rows = data.cash_outflows.map((row) => {
    if (row.line_number && !existing.has(row.line_number))
      throw new Error("Unknown closing line");
    return { ...row, line_number: row.line_number || ++highest };
  });
  await db.execute(
    "DELETE FROM daily_closing_cash_outflows WHERE daily_closing_id=?",
    [id],
  );
  for (const row of rows) {
    const line = row.line_number;
    const old = expenses.get(line);
    if (row.description) {
      if (row.supplier_id && String(old?.supplier_id) !== row.supplier_id) {
        const [supplier] = await db.execute<RowDataPacket[]>(
          "SELECT id FROM suppliers WHERE id=? AND is_active=1 FOR UPDATE",
          [row.supplier_id],
        );
        if (!supplier.length) throw new Error("Inactive supplier");
      }
      await db.execute(
        `INSERT INTO daily_closing_cash_outflows
         (daily_closing_id,line_number,description,amount,kind,supplier_id) VALUES (?,?,?,?,?,?)`,
        [
          id,
          line,
          row.description,
          row.amount,
          row.kind,
          row.supplier_id || null,
        ],
      );
    }
    if (data.action === "save") continue;
    if (row.kind !== "expense") continue;
    expenses.delete(line);
    if (
      old?.status === "paid" &&
      String(old.supplier_id) === row.supplier_id &&
      old.amount === row.amount &&
      old.incurred_on === data.operation_date
    )
      continue;
    // 05:00 UTC is midnight in Panama. Closing expenses use the business date.
    const values = [
      row.supplier_id,
      data.operation_date,
      row.amount,
      data.operation_date + " 05:00:00",
    ];
    let expenseId: string;
    if (old) {
      await db.execute(
        `UPDATE expenses SET supplier_id=?,incurred_on=?,amount=?,paid_at=?,
        status='paid',archived_at=NULL,voided_at=NULL,updated_at=UTC_TIMESTAMP(3) WHERE id=?`,
        [...values, old.id],
      );
      expenseId = String(old.id);
    } else {
      const [result] = await db.execute<ResultSetHeader>(
        `INSERT INTO expenses (supplier_id,incurred_on,amount,paid_at,payment_method,status,
          source_closing_id,source_line,created_by,created_at,updated_at)
          VALUES (?,?,?,?,'cash','paid',?,?,?,UTC_TIMESTAMP(3),UTC_TIMESTAMP(3))`,
        [...values, id, line, actorUserId],
      );
      expenseId = String(result.insertId);
    }
    await writeAuditLog(db, {
      actorUserId,
      entityType: "expense",
      entityId: expenseId,
      action: old ? "updated" : "created",
      beforeData: old,
      afterData: {
        ...row,
        source_closing_id: id,
        source_line: line,
        incurred_on: data.operation_date,
        status: "paid",
      },
    });
  }
  if (data.action !== "save") {
    for (const [line, old] of expenses) {
      if (old?.status === "paid") {
        await db.execute(
          "UPDATE expenses SET status='void',voided_at=UTC_TIMESTAMP(3),updated_at=UTC_TIMESTAMP(3) WHERE id=?",
          [old.id],
        );
        await writeAuditLog(db, {
          actorUserId,
          entityType: "expense",
          entityId: String(old.id),
          action: "voided",
          beforeData: old,
          afterData: {
            source_closing_id: id,
            source_line: line,
            status: "void",
          },
        });
      }
    }
  }
  return { ...reconciliation, cash_outflows: rows };
}
