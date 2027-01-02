function formatMinutes(minutes) {
  return `${Math.floor(minutes / 60)}h ${String(minutes % 60).padStart(2, "0")}m`;
}

export function formatAttendanceHours(hours, { zeroLabel = "0h 00m" } = {}) {
  const minutes = Math.round(Math.max(0, Number(hours) || 0) * 60);
  return Number.isFinite(minutes) && minutes > 0 ? formatMinutes(minutes) : zeroLabel;
}

// An average can contain a partial minute even when each shift uses whole minutes.
export function formatAttendanceAverage(hours) {
  if (hours === null || hours === undefined || !Number.isFinite(Number(hours))) return "—";
  return formatMinutes(Math.floor(Math.max(0, Number(hours)) * 60 + 1e-7));
}

function timeMinutes(value) {
  if (typeof value !== "string" || !/^(?:[01]\d|2[0-3]):[0-5]\d(?::[0-5]\d)?$/.test(value)) return null;
  return Number(value.slice(0, 2)) * 60 + Number(value.slice(3, 5));
}

export function attendanceDayMinutes(day) {
  const start = timeMinutes(day?.checkIn);
  const end = timeMinutes(day?.checkOut);
  if (start === null || end === null) return 0;
  const minutesPerDay = 24 * 60;
  const duration = end - start + (day?.checkOutNextDay === true ? minutesPerDay : 0);
  return duration > 0 && duration <= minutesPerDay ? duration : 0;
}

export function attendanceDayHours(day) {
  return attendanceDayMinutes(day) / 60;
}

export function completedAttendanceAverage(attendance = []) {
  let days = 0;
  let minutes = 0;
  for (const day of attendance) {
    if (day.status !== "present") continue;
    const duration = attendanceDayMinutes(day);
    if (!duration) continue;
    days++;
    minutes += duration;
  }
  const hours = minutes / 60;
  return { days, hours, average: days ? hours / days : null };
}
