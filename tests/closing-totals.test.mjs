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
