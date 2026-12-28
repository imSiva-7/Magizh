import { getTodayDate, formatDateForDisplay } from "../src/lib/india-date.mjs";

export function attendanceToday(now = new Date()) {
  return getTodayDate(now);
}

export function formatAttendanceDate(value) {
  return formatDateForDisplay(value) || "—";
}

export function formatAttendanceMonth(month) {
  if (typeof month !== "string" || !/^\d{4}-(0[1-9]|1[0-2])$/.test(month)) return "—";
  return new Intl.DateTimeFormat("en-IN", {
    timeZone: "Asia/Kolkata", month: "long", year: "numeric",
  }).format(new Date(`${month}-01T00:00:00+05:30`));
}
