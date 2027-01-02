import { attendanceFilename } from "./attendanceFilename";

test("salary reports retain a readable employee label for missing names", () => {
  for (const name of [null, undefined, "  "]) {
    expect(attendanceFilename(name, "2027-01")).toBe("Attendance and Salary - Employee - Jan 2027.pdf");
  }
  expect(attendanceFilename(" Anu ", "2026-12")).toBe("Attendance and Salary - Anu - Dec 2026.pdf");
});
