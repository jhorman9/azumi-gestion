import assert from "node:assert/strict";
import test from "node:test";
import { quincenaBounds } from "../src/lib/payroll/duplicates.ts";

test("expands partial periods to the quincenas they touch", () => {
  assert.deepEqual(quincenaBounds("2026-01-03", "2026-01-14"), {
    start: "2026-01-01", end: "2026-01-15",
  });
  assert.deepEqual(quincenaBounds("2026-01-15", "2026-01-16"), {
    start: "2026-01-01", end: "2026-01-31",
  });
  assert.deepEqual(quincenaBounds("2024-02-16", "2024-02-20"), {
    start: "2024-02-16", end: "2024-02-29",
  });
  assert.deepEqual(quincenaBounds("2026-12-20", "2027-01-02"), {
    start: "2026-12-16", end: "2027-01-15",
  });
  assert.deepEqual(quincenaBounds("2026-02-16", "2026-02-28"), {
    start: "2026-02-16", end: "2026-02-28",
  });
});
