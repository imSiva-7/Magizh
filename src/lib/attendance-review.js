function adjacentDate(date, offset) {
  const value = new Date(date + "T00:00:00Z");
  value.setUTCDate(value.getUTCDate() + offset);
  return value.toISOString().slice(0, 10);
}

export function reviewBoundaryFields(month) {
  const previous = adjacentDate(month + "-01", -1);
  const next = adjacentDate(month + "-01", 31);
  return {
    [`attendance.${previous.slice(0, 7)}.days.${previous.slice(8)}`]: 1,
    [`attendance.${next.slice(0, 7)}.days.01`]: 1,
  };
}

// Annotate display rows only. Never move a punch or change payable time.
export function flagNightShifts(rows, attendance, today, firstWorkDate) {
  if (!rows.length) return;
  const byDate = new Map(rows.map(row => [row.date, row]));
  const lookup = date => attendance?.[date.slice(0, 7)]?.days?.[date.slice(8)];
  const early = time => /^0[0-7]:[0-5]\d(?::[0-5]\d)?$/.test(time);
  const evening = time => /^(1[89]|2[0-3]):[0-5]\d(?::[0-5]\d)?$/.test(time);
  for (const start of [adjacentDate(rows[0].date, -1), ...byDate.keys()]) {
    const end = adjacentDate(start, 1);
    if (end > today || (firstWorkDate && start < firstWorkDate)) continue;
    const a = lookup(start);
    const b = lookup(end);
    if (!a || !b || a.manualTimes || b.manualTimes || a.checkOutNextDay || b.checkOutNextDay) continue;
    // Consecutive nights can appear as a morning check-in and evening checkout.
    if (a.checkOut && !early(a.checkIn)) continue;
    const from = a.checkOut || a.checkIn;
    if (!evening(from) || !early(b.checkIn)) continue;
    const pair = { start, end, from, to: b.checkIn };
    for (const date of [start, end]) {
      const row = byDate.get(date);
      if (row) (row.nightShiftReviews ??= []).push(pair);
    }
  }
}
