import { attendanceDayHours, completedAttendanceAverage, formatAttendanceHours, formatAttendanceAverage } from "./attendanceHours";

test("decimal hours display as hours and minutes with correct rollover", () => {
  expect(formatAttendanceHours(9.12)).toBe("9h 07m");
  expect(formatAttendanceHours(8.999)).toBe("9h 00m");
  expect(formatAttendanceHours(0)).toBe("0h 00m");
  expect(formatAttendanceHours(Infinity, { zeroLabel: "—" })).toBe("—");
  expect(formatAttendanceHours(Number.MAX_VALUE)).toBe("0h 00m");
});

test("durations ignore seconds on both punches and display averages in hours and minutes", () => {
  const day = { status: "present", checkIn: "08:00:59", checkOut: "16:29:01", hoursWorked: 99 };
  expect(attendanceDayHours(day)).toBe(509 / 60);
  expect(completedAttendanceAverage([day]).average).toBeLessThan(8.5);
  expect(formatAttendanceAverage(completedAttendanceAverage([day]).average)).toBe("8h 29m");
  expect(formatAttendanceAverage(8.5)).toBe("8h 30m");
  expect(formatAttendanceAverage((509 + 510) / 120)).toBe("8h 29m");
  expect(attendanceDayHours({ ...day, checkIn: "08:00:01", checkOut: "08:00:59" })).toBe(0);
  expect(attendanceDayHours({ ...day, checkOut: null })).toBe(0);
  expect(attendanceDayHours({ ...day, checkOut: "07:59" })).toBe(0);
  expect(attendanceDayHours({ ...day, checkIn: "25:00" })).toBe(0);
});

test("incomplete attendance does not reduce the completed-day average", () => {
  expect(completedAttendanceAverage([
    { status: "present", checkIn: "09:00", checkOut: "18:00", hoursWorked: 9 },
    { status: "present", checkIn: "09:00", checkOut: "19:00", hoursWorked: 10 },
    { status: "present", checkIn: "09:00", hoursWorked: 0 },
    { status: "paid_leave", hoursWorked: 0 },
  ])).toEqual({ days: 2, hours: 19, average: 9.5 });
  expect(completedAttendanceAverage()).toEqual({ days: 0, hours: 0, average: null });
});

 test("overnight hours require an explicit next-day flag and stay within 24 hours", () => {
  const day = { status: "present", checkIn: "22:00", checkOut: "06:00", checkOutNextDay: true };
  expect(attendanceDayHours(day)).toBe(8);
  expect(completedAttendanceAverage([day])).toEqual({ days: 1, hours: 8, average: 8 });
  expect(attendanceDayHours({ ...day, checkOutNextDay: false })).toBe(0);
  expect(attendanceDayHours({ ...day, checkOut: null })).toBe(0);
  expect(attendanceDayHours({ ...day, checkOut: "23:00" })).toBe(0);
  expect(attendanceDayHours({ ...day, checkOut: "22:00" })).toBe(24);
});
