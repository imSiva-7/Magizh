"use client";
import AdminSummary from "@/components/AdminSummary";
import NightShiftAlert from "@/components/NightShiftAlert";
import { useSession } from "next-auth/react";
import AttendanceTimeEditor, { AttendanceTimeActions } from "@/components/AttendanceTimeEditor";
import CalendarInput from "@/components/CalendarInput";
import DataSkeleton from "@/components/DataSkeleton";
import { formatAttendanceHours } from "@/utils/attendanceHours";

import { useState, useEffect, useMemo } from "react";
import { attendanceToday, formatAttendanceDate } from "@/utils/attendanceDates.mjs";
import Link from "next/link";
import PageHeading from "@/components/PageHeading";
import styles from "@/css/attendance.module.css";
import { useEmployeeRankings, EmployeeLeaderboard } from "@/components/EmployeeRank";

const getCurrentMonth = () => attendanceToday().slice(0, 7);
const weekdayFormat = new Intl.DateTimeFormat("en-IN", { weekday: "long", timeZone: "UTC" });
const formatTime = (time) => {
  if (!time) return "—";
  const [hour, minute] = time.split(":");
  const hours = Number(hour);
  return `${hours % 12 || 12}:${minute} ${hours >= 12 ? "PM" : "AM"}`;
};

export default function AttendanceHistoryPage() {
  const { data: session } = useSession();
  const isAdmin = session?.user?.role === "admin";
  const today = attendanceToday();
  const [month, setMonth] = useState(getCurrentMonth);
  const [search, setSearch] = useState("");
  const [searchDebounced, setSearchDebounced] = useState("");
  const [status, setStatus] = useState("all");
  const [refresh, setRefresh] = useState(0);
  const [data, setData] = useState({ records: [], summary: null });
  const [editingAttendance, setEditingAttendance] = useState(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const ranking = useEmployeeRankings(month, refresh);

  useEffect(() => {
    const timer = setTimeout(() => setSearchDebounced(search), 300);
    return () => clearTimeout(timer);
  }, [search]);

  useEffect(() => {
    if (!month) {
      setLoading(false);
      setData({ records: [], summary: null });
      return;
    }
    const controller = new AbortController();
    async function fetchHistory() {
      setLoading(true);
      setError("");
      try {
        const params = new URLSearchParams({ month });
        if (searchDebounced.trim()) params.set("search", searchDebounced.trim());
        if (status !== "all") params.set("status", status);
        const response = await fetch(`/api/attendance/history?${params}`, { signal: controller.signal });
        const json = await response.json();
        if (!response.ok) throw new Error(json.error || "Could not load attendance history");
        setData({ records: Array.isArray(json.records) ? json.records : [], summary: json.summary || null });
      } catch (cause) {
        if (controller.signal.aborted) return;
        setError(cause.message || "Could not load attendance history");
      } finally {
        if (!controller.signal.aborted) setLoading(false);
      }
    }
    fetchHistory();
    return () => controller.abort();
  }, [month, searchDebounced, status, refresh]);

  const groups = useMemo(() => {
    const byDate = new Map();
    for (const record of data.records) {
      if (!byDate.has(record.date)) {
        byDate.set(record.date, {
          date: record.date,
          label: `${formatAttendanceDate(record.date)} - ${weekdayFormat.format(new Date(record.date))}`,
          records: [],
          totalHours: 0,
        });
      }
      const group = byDate.get(record.date);
      group.records.push(record);
      group.totalHours += Number(record.hoursWorked) || 0;
    }
    return [...byDate.values()];
  }, [data.records]);

  const reset = () => {
    setMonth(getCurrentMonth());
    setSearch("");
    setSearchDebounced("");
    setStatus("all");
  };

  return (
    <div className={`${styles.container} ${styles.compactHistory}`}>
      <div className={styles.headerContent}>
        <PageHeading title="Attendance History" section="YOUR TEAM" />
        <Link data-button="secondary" href="/employee/attendance" className={styles.secondaryButton}>Employee details</Link>
      </div>

      <AdminSummary><div data-filter="card" className={styles.historyControls}>
        <div className={styles.inputGroup}>
          <label htmlFor="history-month">Month</label>
          <CalendarInput
            id="history-month"
            type="month"
            compactMonth
            value={month}
            max={getCurrentMonth()}
            onChange={(event) => setMonth(event.target.value)}
            className={styles.input}
            required
          />
        </div>
        <div className={styles.inputGroup}>
          <label htmlFor="history-search">Employee</label>
          <input id="history-search" type="search" value={search} onChange={(event) => setSearch(event.target.value)} placeholder="Name or employee ID" autoComplete="off" className={styles.input} />
        </div>
        <div className={styles.inputGroup}>
          <label htmlFor="history-status">Show</label>
          <select id="history-status" value={status} onChange={(event) => setStatus(event.target.value)} className={styles.selectInput}>
            <option value="all">All attendance</option>
            <option value="complete">Complete</option>
            <option value="incomplete">Missing checkout</option>
            <option value="review">Night shift review</option>
          </select>
        </div>
        <div data-filter="actions" className={styles.historyControlActions}>
          <button data-button="secondary" type="button" onClick={reset} className={styles.secondaryButton}>Reset</button>
          <button data-button="primary" type="button" onClick={() => setRefresh((value) => value + 1)} className={styles.primaryButton} disabled={loading} aria-label="Refresh attendance">Refresh</button>
        </div>
      </div></AdminSummary>

      {!loading && !error && <NightShiftAlert rows={data.records} />}
      <EmployeeLeaderboard month={month} state={ranking} />

      {loading ? (
        <DataSkeleton label="Loading attendance…" />
      ) : error ? (
        <div className={styles.emptyState} role="alert"><p>{error}</p><button data-button="secondary" type="button" onClick={() => setRefresh((value) => value + 1)} className={styles.primaryButton}>Try again</button></div>
      ) : !data.records.length ? (
        <div data-fade-up="" className={styles.emptyState}><p>{!month ? "Choose a month to view attendance." : searchDebounced ? `No attendance found for “${searchDebounced}”.` : "No attendance found for these filters."}</p></div>
      ) : (
        <>
          {data.summary && <AdminSummary><div data-fade-up="" className={styles.historyOverview} aria-label="Attendance summary">
            <div className={styles.historyStat}><span>Employees</span><strong>{data.summary.uniqueEmployees}</strong></div>
            <div className={`${styles.historyStat} ${styles.historyStatHours}`}><span>Total hours</span><strong>{formatAttendanceHours(data.summary.totalHours)}</strong></div>
            <div className={`${styles.historyStat} ${data.summary.incompleteCount > 0 ? styles.historyStatAttention : ""}`}><span>Missing checkout</span><strong>{data.summary.incompleteCount || 0}</strong></div>
          </div></AdminSummary>}
          <div data-fade-up="" className={styles.historyGroups}>
            {groups.map(({ date, label, records, totalHours }) => (
              <section key={date} className={styles.historyGroup} aria-labelledby={`attendance-date-${date}`}>
                <div className={`${styles.historyGroupHeader} ${records.some(record => record.nightShiftReviews) ? styles.reviewHeader : ""}`}>
                  <h2 id={`attendance-date-${date}`} className={styles.historyDateTitle}><time dateTime={date}>{label}</time></h2>
                  {date !== today && (
                    <span className={styles.historyDayHours}>Total hours: {formatAttendanceHours(totalHours, { zeroLabel: "-" })}</span>
                  )}
                </div>
                <div className={styles.tableWrapper}>
                  <table data-numeric-columns="4" className={styles.attendanceTable}>
                    <thead><tr><th scope="col">Employee</th><th scope="col">Check in</th><th scope="col">Check out</th><th scope="col">Hours</th>{isAdmin && <th scope="col">Actions</th>}</tr></thead>
                    <tbody>{records.map((record, index) => (
                      <tr key={`${record.empID}-${date}-${index}`} id={`review-${record.empID}-${date}`} className={record.nightShiftReviews ? styles.reviewRow : ""}>
                        <td className={styles.nameCell}>
                          <Link href={`/employee/attendance?empID=${encodeURIComponent(record.empID)}&month=${month}`} className={styles.historyEmployee} title={record.name || record.empID}>{record.name || record.empID}</Link>
                          <span className={styles.historyEmployeeId}>{record.empID}</span>
                          {record.nightShiftReviews && <span className={styles.reviewBadge}>⚠ Review</span>}
                        </td>
                        <td className={styles.historyTimeCell}>{record.checkIn ? <span className={styles.checkInTime}>{formatTime(record.checkIn)}</span> : "—"}</td>
                        <td className={styles.historyTimeCell}>{record.checkOut ? <span className={styles.checkOutTime}>{formatTime(record.checkOut)}{record.checkOutNextDay && <span className={styles.nextDayMarker}> (+1 day)</span>}</span> : record.checkIn ? <span className={styles.missingBadge}>Missing</span> : "—"}</td>
                        <td className={styles.hoursCell}>{formatAttendanceHours(record.hoursWorked, { zeroLabel: "-" })}</td>
                        {isAdmin && <td><AttendanceTimeActions empID={record.empID} day={record} onEdit={setEditingAttendance} /></td>}
                      </tr>
                    ))}</tbody>
                  </table>
                </div>
              </section>
            ))}
          </div>
        </>
      )}
      {isAdmin && editingAttendance && (
        <AttendanceTimeEditor
          {...editingAttendance}
          onClose={() => setEditingAttendance(null)}
          onSaved={() => setRefresh((value) => value + 1)}
        />
      )}
    </div>
  );
}
