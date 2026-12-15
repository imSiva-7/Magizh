import { getTodayDate } from "./india-date.mjs";
import { attendanceDayMinutes } from "../../utils/attendanceHours.js";

const escapeRegex = value => value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

export function rankEmployeeHours(totals) {
  const sorted = totals.filter(row => row.empID && Number.isSafeInteger(row.minutes) && row.minutes > 0)
    .sort((a, b) => b.minutes - a.minutes || String(a.empID).localeCompare(String(b.empID)));
  const ties = new Map();
  for (const row of sorted) ties.set(row.minutes, (ties.get(row.minutes) || 0) + 1);
  let rank = 0;
  return sorted.map((row, index) => {
    if (index === 0 || row.minutes !== sorted[index - 1].minutes) rank = index + 1;
    return { empID: String(row.empID), name: row.name || String(row.empID), totalHours: Number((row.minutes / 60).toFixed(2)), completedDays: row.completedDays, rank, tied: ties.get(row.minutes) > 1 };
  });
}

export async function getEmployeeRankings(db, month, today = getTodayDate()) {
  const shifts = await db.collection("employee").aggregate([
    { $match: { [`attendance.${month}.days`]: { $exists: true }, empID: { $nin: [null, ""] } } },
    { $project: { empID: 1, name: 1, days: { $objectToArray: { $ifNull: [`$attendance.${month}.days`, {}] } } } },
    { $unwind: "$days" },
    { $project: { _id: 0, empID: 1, name: 1, date: "$days.v.date", checkIn: "$days.v.checkIn", checkOut: "$days.v.checkOut", checkOutNextDay: "$days.v.checkOutNextDay" } },
    { $match: { date: { $regex: `^${escapeRegex(month)}-`, $lte: today }, checkIn: { $exists: true, $nin: [null, ""] }, checkOut: { $exists: true, $nin: [null, ""] } } },
  ]).toArray();
  const totals = new Map();
  for (const shift of shifts) {
    const minutes = attendanceDayMinutes(shift);
    if (!minutes) continue;
    const { empID, name } = shift;
    if (!totals.has(empID)) totals.set(empID, { empID, name, minutes: 0, completedDays: 0 });
    const total = totals.get(empID);
    total.minutes += minutes;
    total.completedDays++;
  }
  return rankEmployeeHours([...totals.values()]);
}
