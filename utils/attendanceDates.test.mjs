import test from "node:test";
import assert from "node:assert/strict";
import { formatAttendanceDate, formatAttendanceMonth } from "./attendanceDates.mjs";

test("attendance respects local timestamps and explicit offsets", () => {
  assert.equal(formatAttendanceDate("2026-12-31T23:00"), "31/12/26");
  assert.equal(formatAttendanceDate("2026-12-31T23:00Z"), "01/01/27");
  assert.equal(formatAttendanceDate("2026-02-30"), "—");
  assert.equal(formatAttendanceMonth(""), "—");
});
