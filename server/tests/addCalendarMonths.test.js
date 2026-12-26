import assert from "node:assert/strict";
import test from "node:test";
import { addCalendarMonths } from "../utils/addCalendarMonths.js";

test("clamps January month-end to the last day of February", () => {
  assert.equal(
    addCalendarMonths(new Date("2025-01-31T12:00:00.000Z"), 1).toISOString(),
    "2025-02-28T12:00:00.000Z"
  );
});

test("preserves February 29 in a leap year and clamps it in a non-leap year", () => {
  assert.equal(
    addCalendarMonths(new Date("2024-01-31T12:00:00.000Z"), 1).toISOString(),
    "2024-02-29T12:00:00.000Z"
  );
  assert.equal(
    addCalendarMonths(new Date("2024-02-29T12:00:00.000Z"), 12).toISOString(),
    "2025-02-28T12:00:00.000Z"
  );
});

test("adds monthly, quarterly, and yearly billing periods", () => {
  const start = new Date("2024-01-31T12:00:00.000Z");
  const billingCycles = {
    monthly: 1,
    quarterly: 3,
    yearly: 12,
  };

  assert.equal(
    addCalendarMonths(start, billingCycles.monthly).toISOString(),
    "2024-02-29T12:00:00.000Z"
  );
  assert.equal(
    addCalendarMonths(start, billingCycles.quarterly).toISOString(),
    "2024-04-30T12:00:00.000Z"
  );
  assert.equal(
    addCalendarMonths(start, billingCycles.yearly).toISOString(),
    "2025-01-31T12:00:00.000Z"
  );
});
