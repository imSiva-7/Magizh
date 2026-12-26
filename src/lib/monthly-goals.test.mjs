import test from "node:test";
import assert from "node:assert/strict";
import { currentGoalPeriod, goalProgress } from "./monthly-goals.mjs";

test("goal periods reset at midnight in India", () => {
  assert.equal(currentGoalPeriod("2026-12-31T18:29:59Z").month, "2026-12");
  assert.deepEqual(currentGoalPeriod("2026-12-31T18:30:00Z"), {
    month: "2027-01", startDate: "2027-01-01", throughDate: "2027-01-01",
  });
});

test("rounding cannot mark a goal complete early and the bar stops at 100", () => {
  const close = goalProgress(999.99, 1000);
  assert.equal(close.percent, 99.9);
  assert.equal(close.remaining, 0.01);
  assert.equal(close.reached, false);
  assert.deepEqual(goalProgress(1200, 1000), {
    percent: 120, progress: 100, remaining: 0, reached: true,
  });
});
