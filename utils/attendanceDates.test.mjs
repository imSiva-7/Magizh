import test from "node:test";
import assert from "node:assert/strict";
import { formatAttendanceDate, formatAttendanceMonth } from "./attendanceDates.mjs";

test("attendance month labels preserve the selected year and reject invalid months", () => {
  assert.equal(formatAttendanceMonth("2026-12"), "December 2026");
  assert.equal(formatAttendanceMonth("2027-01"), "January 2027");
  for (const value of [null, "2026-00", "2026-13", "2026-01-01"]) {
    assert.equal(formatAttendanceMonth(value), "—");
  }
});

test("attendance respects local timestamps and explicit offsets", () => {
  assert.equal(formatAttendanceDate("2026-12-31T23:00"), "31/12/26");
  assert.equal(formatAttendanceDate("2026-12-31T23:00Z"), "01/01/27");
  assert.equal(formatAttendanceDate("2026-02-30"), "—");
  assert.equal(formatAttendanceMonth(""), "—");
});
