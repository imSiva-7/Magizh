import test from "node:test";
import assert from "node:assert/strict";
import { formatMonthForDisplay } from "./india-date.mjs";
import { getTodayDate, getCurrentMonthStartDate, getPreviousMonthDate, getPreviousMonthRange, formatDateForDisplay, formatDateTimeForDisplay, month, getIndiaTimePeriod } from "./india-date.mjs";

test("missing timestamps have no dangling time or timezone label", () => {
  for (const value of [null, undefined, "", "2026-02-30"]) {
    assert.equal(formatDateTimeForDisplay(value), "—");
  }
});

test("timestamp dates must exist before applying the timezone offset", () => {
  assert.equal(getTodayDate("2026-02-29T12:00:00Z"), "");
  assert.equal(getTodayDate("2026-04-31T09:00"), "");
  assert.equal(getTodayDate("2024-02-29T20:00:00Z"), "2024-03-01");
});

test("month labels accept January through December and reject invalid month numbers", () => {
  assert.equal(formatMonthForDisplay("2026-01"), "01/26");
  assert.equal(formatMonthForDisplay("2026-12"), "12/26");
  for (const invalid of ["2026-00", "2026-13", "2026-1", null]) {
    assert.equal(formatMonthForDisplay(invalid), "—");
  }
});

test("IST calendar and display dates stay consistent across device time zones", () => {
  const original = process.env.TZ;
  try {
    for (const zone of ["UTC", "America/Los_Angeles", "Asia/Tokyo", "Asia/Kolkata"]) {
      process.env.TZ = zone;
      assert.equal(formatDateForDisplay("2026-10-12"), "12/10/26");
      assert.equal(formatDateForDisplay("12/10/26"), "12/10/26");
      assert.equal(getTodayDate("2026-10-17T18:29:59Z"), "2026-10-17");
      assert.equal(getTodayDate("2026-10-17T18:30:00Z"), "2026-10-18");
      assert.equal(formatDateForDisplay("2026-10-17T19:00:00Z"), "18/10/26");
      assert.equal(getCurrentMonthStartDate("2026-12-31T20:00:00Z"), "2027-01-01");
      assert.equal(month("2026-12-31T20:00:00Z"), "2027-01");
      assert.equal(formatDateForDisplay("2026-10-12T00:10:00"), "12/10/26");
      assert.match(formatDateTimeForDisplay("2026-10-17T19:00:00Z"), /^18\/10\/26, 12:30 am IST$/i);
      assert.equal(getIndiaTimePeriod("2026-10-18T06:29:59Z"), "AM");
      assert.equal(getIndiaTimePeriod("2026-10-18T06:30:00Z"), "PM");
      assert.equal(getIndiaTimePeriod("2026-10-18T18:30:00Z"), "AM");
    }
  } finally {
    if (original === undefined) delete process.env.TZ;
    else process.env.TZ = original;
  }
});

test("month navigation clamps month-end days and invalid dates stay invalid", () => {
  assert.equal(getPreviousMonthDate("2024-03-31"), "2024-02-29");
  assert.equal(getPreviousMonthDate("2026-03-31"), "2026-02-28");
  assert.equal(getPreviousMonthDate("2026-01-15"), "2025-12-15");
  assert.equal(formatDateForDisplay("2026-02-30"), "—");
  assert.equal(formatDateForDisplay("invalid"), "—");
  assert.equal(formatDateForDisplay(null), "");
});

test("invalid calendar inputs yield empty month boundaries", () => {
  for (const value of [null, "", "2026-02-30", "invalid"]) {
    assert.equal(getCurrentMonthStartDate(value), "");
    assert.equal(getPreviousMonthDate(value), "");
    assert.deepEqual(getPreviousMonthRange(value), { startDate: "", endDate: "" });
  }
});

test("the previous month range uses full calendar months in India time", () => {
  assert.deepEqual(getPreviousMonthRange("2024-03-01"), { startDate: "2024-02-01", endDate: "2024-02-29" });
  assert.deepEqual(getPreviousMonthRange("2026-12-31T18:30:00Z"), { startDate: "2026-12-01", endDate: "2026-12-31" });
});
