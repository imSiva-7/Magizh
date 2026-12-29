import { flagNightShifts, reviewBoundaryFields } from "./attendance-review";

const attendance = (a, b) => ({
  "2026-12": { days: { 31: a } },
  "2027-01": { days: { "01": b } },
});

test("both month views flag the same pair across New Year", () => {
  expect(reviewBoundaryFields("2027-01")).toEqual({
    "attendance.2026-12.days.31": 1, "attendance.2027-02.days.01": 1,
  });
  const data = attendance({ checkIn: "20:00" }, { checkIn: "04:00" });
  for (const date of ["2026-12-31", "2027-01-01"]) {
    const row = { date };
    flagNightShifts([row], data, "2027-01-01");
    expect(row.nightShiftReviews).toEqual([{ start: "2026-12-31", end: "2027-01-01", from: "20:00", to: "04:00" }]);
  }
});

test.each([
  [undefined, { checkIn: "04:00" }],
  [{ checkIn: "09:00", checkOut: "19:00" }, { checkIn: "06:00" }],
  [{ checkIn: "19:00", checkOut: "04:00", checkOutNextDay: true }, { checkIn: "04:00" }],
  [{ checkIn: "19:00" }, { checkIn: "04:00", manualTimes: { checkIn: "04:00" } }],
  [{ checkIn: "18:00" }, { checkIn: "08:00" }],
])("skips unrelated or corrected punches %j and %j", (a, b) => {
  const row = { date: "2027-01-01" };
  flagNightShifts([row], attendance(a, b), "2027-01-01");
  expect(row.nightShiftReviews).toBeUndefined();
});
