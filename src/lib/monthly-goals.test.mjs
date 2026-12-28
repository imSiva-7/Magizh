import test from "node:test";
import assert from "node:assert/strict";
import { currentGoalPeriod, goalProgress, validateGoalTargets } from "./monthly-goals.mjs";

test("goals allow independent clearing and require positive whole cents", () => {
  const targets = { sales: 0.01, profit: null };
  assert.deepEqual(validateGoalTargets(targets), targets);
  for (const profit of [0, -1, 0.001, Infinity, "10"]) {
    assert.throws(() => validateGoalTargets({ sales: null, profit }), /Profit goal/);
  }
});

test("invalid goal dates leave all period fields empty", () => {
  assert.deepEqual(currentGoalPeriod("2026-02-30"), { month: "", startDate: "", throughDate: "" });
});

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
