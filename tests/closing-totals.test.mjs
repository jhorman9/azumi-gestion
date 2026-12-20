import assert from "node:assert/strict";
import test from "node:test";
import {
  calculateClosingTotals,
  hasDifference,
  differenceLabel,
} from "../src/lib/finance/closing.ts";
import { calculatePayrollLine } from "../src/lib/payroll/calculate.ts";

const sample = {
  openingCash: "100",
  cashTotal: "500",
  posTotal: "1500",
  countedCash: "570",
  pedidosYaTotal: "150",
  channelPayments: [{ amount: "850" }],
  cashOutflows: [{ amount: "30" }],
  tipsTotal: "25",
};
test("opening and ice expense affect expected cash only", () => {
  const result = calculateClosingTotals(sample);
  assert.deepEqual(result, {
    bankTotal: "850.00",
    reportedSalesTotal: "1500.00",
    grossReportedSalesTotal: "1500.00",
    grossCashTotal: "500.00",
    cashTotal: "570.00",
    cashOutflowTotal: "30.00",
    tipsTotal: "25.00",
    salesDifference: "0.00",
    cashDifference: "0.00",
  });
  assert.equal(hasDifference(result), false);
  assert.equal(
    calculateClosingTotals({ ...sample, tipsTotal: "0" }).cashTotal,
    result.cashTotal,
  );
});
test("independent POS and physical differences retain direction", () => {
  const result = calculateClosingTotals({
    ...sample,
    countedCash: "550",
    posTotal: "1499.99",
  });
  assert.equal(result.salesDifference, "0.01");
  assert.equal(result.cashDifference, "-20.00");
  assert.equal(differenceLabel(result.cashDifference), "Faltante · $20.00");
  assert.ok(hasDifference(result));
});
test("unverified draft is distinct from an explicit zero", () => {
  const draft = calculateClosingTotals({
    ...sample,
    countedCash: null,
    posTotal: null,
  });
  assert.equal(draft.cashDifference, null);
  assert.equal(draft.salesDifference, null);
  assert.equal(
    calculateClosingTotals({ ...sample, countedCash: "0" }).cashDifference,
    "-570.00",
  );
});
test("cash expenses may use opening float but cannot exceed funds", () => {
  assert.equal(
    calculateClosingTotals({ ...sample, cashOutflows: [{ amount: "600.01" }] }),
    null,
  );
  assert.equal(
    calculateClosingTotals({ ...sample, cashOutflows: [{ amount: "600" }] })
      .cashTotal,
    "0.00",
  );
  assert.equal(
    calculateClosingTotals({ ...sample, cashTotal: "9999999999.99" }),
    null,
  );
});
test("regular pay rounds after multiplication and rejects impossible shifts", () => {
  const line = {
    employeeId: "1",
    employeeName: "A",
    daysWorked: "1.5",
    hoursPerDay: "7.25",
    hourlyRate: "10",
    overtimeHours: "0",
    overtimePercent: "0",
    educationalPercent: "0",
    socialSecurityPercent: "0",
    otherDeductions: "0",
  };
  assert.equal(calculatePayrollLine(line).netAmount, "108.75");
  assert.throws(() => calculatePayrollLine({ ...line, hoursPerDay: "25" }));
});

import {
  collectClosingFormFields,
  emptyClosingFormDefaults,
} from "../src/lib/finance/closing.ts";

test("new closing has no rows and St. Georges Bank is counted separately in both payment types", () => {
  const initial = emptyClosingFormDefaults("2026-12-19");
  assert.deepEqual(initial.cashOutflows, []);
  const fields = Object.fromEntries(
    initial.channelPayments.map((p) => [
      `payment_${p.payment_type}_${p.payment_channel}`,
      p.amount,
    ]),
  );
  const values = collectClosingFormFields({
    ...fields,
    payment_credit_card_st_georges: "85.30",
    payment_clave_st_georges: "14.70",
  });
  assert.equal(values.channel_payments.length, 12);
  const result = calculateClosingTotals({
    ...sample,
    channelPayments: values.channel_payments,
    posTotal: "750",
  });
  assert.equal(result.bankTotal, "100.00");
  assert.equal(result.salesDifference, "0.00");
});
test("dynamic rows preserve persistent IDs when row 2 is removed and a new row is appended", () => {
  const fields = { cash_outflow_count: "8" };
  const lines = [1, 3, 4, 5, 6, 7, 8, 0];
  lines.forEach((line, i) => {
    const prefix = "cash_outflow_" + (i + 1) + "_";
    fields[prefix + "line"] = String(line);
    fields[prefix + "description"] = "Compra " + line;
    fields[prefix + "amount"] = "1.25";
    fields[prefix + "kind"] = "other";
  });
  const rows = collectClosingFormFields(fields).cash_outflows;
  assert.deepEqual(
    rows.map((r) => Number(r.line_number)),
    lines,
  );
  assert.equal(
    calculateClosingTotals({ ...sample, cashOutflows: rows }).cashTotal,
    "590.00",
  );
});
