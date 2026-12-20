import { NextResponse } from "next/server";
import type { ResultSetHeader } from "mysql2";
import type { PoolConnection } from "mysql2/promise";
import { getCurrentUser } from "@/lib/auth/session";
import { hasPermission } from "@/lib/auth/roles";
import { writeAuditLog } from "@/lib/finance/audit";
import {
  calculateClosingTotals,
  hasDifference,
  collectClosingFormFields,
} from "@/lib/finance/closing";
import { formFields } from "@/lib/finance/form";
import { getDbPool } from "@/lib/db";
import { getSameOriginUrl, hasSameOrigin } from "@/lib/security/origin";
import { saveReconciliation } from "@/lib/finance/reconciliation";
import { closingFormSchema } from "@/lib/validation/finance";

function redirectToClosings(request: Request, result: string) {
  return NextResponse.redirect(
    getSameOriginUrl(request, `/dashboard/closings?${result}`),
    303,
  );
}

export async function POST(request: Request) {
  if (!hasSameOrigin(request)) {
    return NextResponse.json(
      { error: "Solicitud no válida." },
      { status: 403 },
    );
  }

  const actor = await getCurrentUser();

  if (!actor) {
    return NextResponse.json({ error: "No autorizado." }, { status: 401 });
  }

  if (!hasPermission(actor.role, "closings:write")) {
    return NextResponse.json({ error: "Acceso denegado." }, { status: 403 });
  }

  let formData: FormData;

  try {
    formData = await request.formData();
  } catch {
    return redirectToClosings(request, "error=invalid");
  }

  const parsed = closingFormSchema.safeParse(
    collectClosingFormFields(formFields(formData)),
  );

  if (!parsed.success) {
    const invalidOutflows = parsed.error.issues.some(
      (issue) => issue.path[0] === "cash_outflows",
    );
    return redirectToClosings(
      request,
      invalidOutflows ? "error=outflow-invalid" : "error=invalid",
    );
  }

  if (parsed.data.action === "correct" || parsed.data.revision !== 0) {
    return redirectToClosings(request, "error=invalid");
  }

  const totals = calculateClosingTotals({
    openingCash: parsed.data.opening_cash,
    posTotal: parsed.data.pos_total,
    countedCash: parsed.data.counted_cash,
    pedidosYaTotal: parsed.data.pedidos_ya_total,
    cashTotal: parsed.data.cash_total,
    channelPayments: parsed.data.channel_payments,
    cashOutflows: parsed.data.cash_outflows,
    tipsTotal: parsed.data.tips_total,
  });

  if (!totals) {
    return redirectToClosings(request, "error=invalid");
  }

  if (
    parsed.data.action !== "save" &&
    hasDifference(totals) &&
    actor.role !== "admin"
  ) {
    return redirectToClosings(request, "error=review");
  }
  let connection: PoolConnection | undefined;
  let transactionStarted = false;

  try {
    connection = await getDbPool().getConnection();
    await connection.beginTransaction();
    transactionStarted = true;

    const confirmed = parsed.data.action === "confirm";
    const [result] = await connection.execute<ResultSetHeader>(
      `INSERT INTO daily_closings
        (operation_date, reported_sales_total, gross_reported_sales_total,
         pedidos_ya_total, cash_total, gross_cash_total, tips_total, status, notes,
         created_by, confirmed_by, confirmed_at, created_at, updated_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, IF(? = 1, UTC_TIMESTAMP(3), NULL),
         UTC_TIMESTAMP(3), UTC_TIMESTAMP(3))`,
      [
        parsed.data.operation_date,
        totals.reportedSalesTotal,
        totals.grossReportedSalesTotal,
        parsed.data.pedidos_ya_total,
        totals.cashTotal,
        totals.grossCashTotal,
        totals.tipsTotal,
        confirmed ? "confirmed" : "draft",
        parsed.data.notes,
        actor.id,
        confirmed ? actor.id : null,
        confirmed ? 1 : 0,
      ],
    );
    const closingId = String(result.insertId);

    for (const payment of parsed.data.channel_payments) {
      await connection.execute(
        `INSERT INTO daily_closing_channel_payments
          (daily_closing_id, payment_type, payment_channel, amount)
         VALUES (?, ?, ?, ?)`,
        [
          closingId,
          payment.payment_type,
          payment.payment_channel,
          payment.amount,
        ],
      );
    }

    const reconciliation = await saveReconciliation(
      connection,
      closingId,
      actor.id,
      parsed.data,
      totals,
    );
    await writeAuditLog(connection, {
      actorUserId: actor.id,
      entityType: "daily_closing",
      entityId: closingId,
      action: confirmed ? "confirmed" : "created",
      afterData: {
        ...reconciliation,
        operation_date: parsed.data.operation_date,
        reported_sales_total: totals.reportedSalesTotal,
        gross_reported_sales_total: totals.grossReportedSalesTotal,
        pedidos_ya_total: parsed.data.pedidos_ya_total,
        cash_total: totals.cashTotal,
        gross_cash_total: totals.grossCashTotal,
        cash_outflow_total: totals.cashOutflowTotal,
        tips_total: totals.tipsTotal,
        channel_payments: parsed.data.channel_payments,
        cash_outflows: parsed.data.cash_outflows,
        status: confirmed ? "confirmed" : "draft",
      },
    });

    await connection.commit();
    transactionStarted = false;
    return redirectToClosings(
      request,
      confirmed ? "created=confirmed" : "created=draft",
    );
  } catch (error) {
    if (transactionStarted && connection) {
      try {
        await connection.rollback();
      } catch {
        console.error("Daily closing rollback failed.");
      }
    }

    const code =
      typeof error === "object" &&
      error !== null &&
      "code" in error &&
      typeof error.code === "string"
        ? error.code
        : "UNKNOWN";

    if (code === "ER_DUP_ENTRY") {
      return redirectToClosings(request, "error=duplicate");
    }

    console.error(`Daily closing creation failed (${code}).`);
    return redirectToClosings(request, "error=failed");
  } finally {
    connection?.release();
  }
}
