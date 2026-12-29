import { formatAttendanceDate } from "@/utils/attendanceDates.mjs";
import styles from "@/css/attendance.module.css";

function clock(time) {
  const [hour, minute] = time.split(":");
  return `${Number(hour) % 12 || 12}:${minute} ${Number(hour) >= 12 ? "PM" : "AM"}`;
}

export default function NightShiftAlert({ rows }) {
  const pairs = new Map();
  for (const row of rows) {
    for (const pair of row.nightShiftReviews || []) {
      const key = `${row.empID || ""}-${pair.start}`;
      if (!pairs.has(key) || row.date === pair.start) pairs.set(key, { row, pair });
    }
  }
  if (!pairs.size) return null;
  return (
    <aside className={styles.reviewAlert}>
      <strong role="alert">⚠ Review {pairs.size} possible night {pairs.size === 1 ? "shift" : "shifts"}</strong>
      <p>Check whether the morning punch ended the previous shift. Review both dates before payroll.</p>
      <ul>
        {Array.from(pairs, ([key, { row, pair }]) => (
          <li key={key}>
            <a href={`#review-${row.empID || "day"}-${row.date}`}>
              {row.empID && `${row.name || row.empID} · `}
              {formatAttendanceDate(pair.start)} {clock(pair.from)} → {formatAttendanceDate(pair.end)} {clock(pair.to)}
            </a>
          </li>
        ))}
      </ul>
    </aside>
  );
}
