import assert from "node:assert/strict";
import test from "node:test";
import { isValidPayrollPaymentDate, todayInPanama } from "../src/lib/finance/dates.ts";

test("accepts a real payment date today or before, including leap day", () => {
  assert.equal(isValidPayrollPaymentDate("2024-02-29", "2024-03-02"), true);
  assert.equal(isValidPayrollPaymentDate("2024-03-02", "2024-03-02"), true);
  assert.equal(isValidPayrollPaymentDate("2024-03-03", "2024-03-02"), false);
});

test("rejects missing and invalid payment dates", () => {
  for (const value of [null, "", "2025-02-29", "2024-13-01", "2024-2-01"]) {
    assert.equal(isValidPayrollPaymentDate(value, "2024-03-02"), false);
  }
});

test("uses Panama's calendar day at UTC midnight", () => {
  assert.equal(todayInPanama(new Date("2024-03-01T04:30:00Z")), "2024-02-29");
});
