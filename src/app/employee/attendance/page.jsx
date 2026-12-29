"use client";
import ConfirmDeleteButton from "@/components/ConfirmDeleteButton";
import { startDeleteToast } from "@/lib/delete-toast";
import AdminSummary from "@/components/AdminSummary";
import NightShiftAlert from "@/components/NightShiftAlert";
import {
  formatAttendanceHours,
  formatAttendanceAverage,
  completedAttendanceAverage,
} from "@/utils/attendanceHours";
import AttendanceTimeEditor, { AttendanceTimeActions } from "@/components/AttendanceTimeEditor";
import CalendarInput from "@/components/CalendarInput";
import { attendanceFilename } from "@/utils/attendanceFilename";
import DataSkeleton from "@/components/DataSkeleton";

import { Suspense, useState, useEffect, useCallback, useRef } from "react";
import { ToastContainer, toast } from "react-toastify";
import { useRouter, useSearchParams } from "next/navigation";
import { useSession } from "next-auth/react";
import "react-toastify/dist/ReactToastify.css";
import styles from "@/css/attendance.module.css";
import {
  attendanceToday,
  formatAttendanceDate,
  formatAttendanceMonth,
} from "@/utils/attendanceDates.mjs";

import {
  useEmployeeRankings,
  EmployeeRankBadge,
} from "@/components/EmployeeRank";

function AttendanceContent() {
  const router = useRouter();
  const searchParams = useSearchParams();
  const { data: session } = useSession();
  const isAdmin = session?.user?.role === "admin";

  const [loading, setLoading] = useState(false);
  const [employeesLoading, setEmployeesLoading] = useState(true);
  const [attendanceRefresh, setAttendanceRefresh] = useState(0);
  const [employees, setEmployees] = useState([]);
  const [selectedEmpID, setSelectedEmpID] = useState("");
  const [attendanceData, setAttendanceData] = useState(null);
  const [editingAttendance, setEditingAttendance] = useState(null);
  const [showAdvanceForm, setShowAdvanceForm] = useState(false);
  const [advanceForm, setAdvanceForm] = useState({
    amount: "",
    date: attendanceToday(),
    reason: "",
  });
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [confirmingDeleteAdvanceId, setConfirmingDeleteAdvanceId] =
    useState(null);
  const attendanceRequestRef = useRef(null);

  // Date filter state
  const currentMonth = attendanceToday().slice(0, 7);
  const [month, setMonth] = useState(currentMonth);
  const ranking = useEmployeeRankings(month);

  // Fetch employees list
  const fetchEmployees = useCallback(async () => {
    try {
      const res = await fetch("/api/employee");
      if (!res.ok) throw new Error("Failed to fetch employees");
      const data = await res.json();
      setEmployees(Array.isArray(data) ? data : []);
    } catch (error) {
      console.error("Fetch employees error:", error);
      toast.error("Failed to load employees");
    } finally {
      setEmployeesLoading(false);
    }
  }, []);

  // Fetch attendance data for selected employee
  const fetchAttendanceData = useCallback(async (empID, selectedMonth) => {
    if (!empID) return;
    attendanceRequestRef.current?.abort();
    const controller = new AbortController();
    attendanceRequestRef.current = controller;
    setLoading(true);
    try {
      const res = await fetch(
        `/api/attendance?empID=${empID}&month=${selectedMonth}`,
        { signal: controller.signal, cache: "no-store" },
      );
      if (!res.ok) {
        const error = await res.json();
        throw new Error(error.error || "Failed to fetch attendance");
      }
      const data = await res.json();
      if (!controller.signal.aborted) setAttendanceData(data);
    } catch (error) {
      if (controller.signal.aborted) return;
      console.error("Fetch attendance error:", error);
      toast.error(error.message || "Failed to load attendance data");
      setAttendanceData(null);
    } finally {
      if (!controller.signal.aborted) setLoading(false);
    }
  }, []);

  useEffect(() => {
    fetchEmployees();
  }, [fetchEmployees]);

  useEffect(() => {
    const empIDFromURL = searchParams.get("empID");
    if (empIDFromURL) {
      setSelectedEmpID(empIDFromURL);
    } else if (employees.length) {
      setSelectedEmpID((current) => current || String(employees[0].empID));
    }
    const monthFromURL = searchParams.get("month");
    if (
      /^\d{4}-(0[1-9]|1[0-2])$/.test(monthFromURL || "") &&
      monthFromURL <= currentMonth
    )
      setMonth(monthFromURL);
  }, [searchParams, currentMonth, employees]);

  useEffect(() => {
    if (selectedEmpID && month) {
      fetchAttendanceData(selectedEmpID, month);
    }
    return () => attendanceRequestRef.current?.abort();
  }, [selectedEmpID, month, fetchAttendanceData, attendanceRefresh]);

  const handleEmployeeChange = (empID) => {
    attendanceRequestRef.current?.abort();
    setLoading(false);
    setAttendanceData(null);
    setShowAdvanceForm(false);
    setAdvanceForm({ amount: "", date: attendanceToday(), reason: "" });
    setSelectedEmpID(empID);
    if (empID) {
      router.push(`/employee/attendance?empID=${empID}&month=${month}`);
    } else {
      router.push("/employee/attendance");
      setAttendanceData(null);
    }
  };

  const handleMonthChange = (newMonth) => {
    attendanceRequestRef.current?.abort();
    setLoading(false);
    setAttendanceData(null);
    setShowAdvanceForm(false);
    setAdvanceForm({ amount: "", date: attendanceToday(), reason: "" });
    setMonth(newMonth);
  };

  const handleAdvanceSubmit = async (e) => {
    e.preventDefault();

    if (!advanceForm.amount || parseFloat(advanceForm.amount) <= 0) {
      toast.error("Please enter a valid amount");
      return;
    }

    setIsSubmitting(true);

    try {
      const payload = {
        empID: selectedEmpID,
        amount: parseFloat(advanceForm.amount),
        date: advanceForm.date,
        month: month,
        reason: advanceForm.reason
          ? advanceForm.reason.trim()
          : "General Advance",
      };

      const res = await fetch("/api/attendance", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(payload),
      });

      const data = await res.json();

      if (!res.ok) {
        throw new Error(data.error || "Failed to add advance");
      }

      toast.success("Advance payment recorded successfully");
      setShowAdvanceForm(false);
      setAdvanceForm({
        amount: "",
        date: attendanceToday(),
        reason: "",
      });
      fetchAttendanceData(selectedEmpID, month);
    } catch (error) {
      console.error("Advance submit error:", error);
      toast.error(error.message || "Failed to record advance");
    } finally {
      setIsSubmitting(false);
    }
  };

  const handleDeleteAdvance = async (advanceId) => {
    if (confirmingDeleteAdvanceId !== advanceId) {
      setConfirmingDeleteAdvanceId(advanceId);
      return;
    }
    setConfirmingDeleteAdvanceId(null);
    const notification = startDeleteToast("Deleting advance payment…");

    try {
      const res = await fetch(
        `/api/attendance?id=${advanceId}&empID=${selectedEmpID}&month=${month}`,
        {
          method: "DELETE",
        },
      );

      const data = await res.json();

      if (!res.ok) {
        throw new Error(data.error || "Failed to delete advance");
      }

      notification.success("Advance payment deleted successfully");
      fetchAttendanceData(selectedEmpID, month);
    } catch (error) {
      console.error("Delete advance error:", error);
      notification.error(error.message || "Failed to delete advance");
    }
  };

  const formatCurrency = (amount) => {
    return `₹${parseFloat(amount).toLocaleString("en-IN", {
      minimumFractionDigits: 2,
      maximumFractionDigits: 2,
    })}`;
  };

  const formatTime = (time) => {
    if (!time) return "-";
    try {
      const [hours, minutes] = time.split(":");
      const hour = parseInt(hours);
      const ampm = hour >= 12 ? "PM" : "AM";
      const displayHour = hour > 12 ? hour - 12 : hour === 0 ? 12 : hour;
      return `${displayHour}:${minutes} ${ampm}`;
    } catch {
      return time;
    }
  };

  const handleExportPDF = async () => {
    setIsSubmitting(true);
    try {
      const response = await fetch(
        "/api/attendance/payroll?empID=" + selectedEmpID + "&month=" + month,
        { cache: "no-store" },
      );
      if (!response.ok) throw new Error((await response.json()).error);
      const url = URL.createObjectURL(await response.blob());
      const link = document.createElement("a");
      link.href = url;
      link.download = attendanceFilename(attendanceData?.employee?.name, month);
      link.click();
      URL.revokeObjectURL(url);
      toast.success("PDF exported successfully");
    } catch (error) {
      toast.error(error.message);
      fetchAttendanceData(selectedEmpID, month);
    } finally {
      setIsSubmitting(false);
    }
  };

  const completedHours = completedAttendanceAverage(attendanceData?.attendance);

  return (
    <div className={styles.container}>
      <ToastContainer
        position="top-right"
        autoClose={3000}
        hideProgressBar={false}
        closeOnClick
        pauseOnHover
        draggable
      />

      <div className={styles.headerSection}>
        <div className={styles.headerContent}>
          <h1>Employee Attendance & Salary</h1>
        </div>
      </div>

      {/* Employee Selection */}
      <AdminSummary>
        <div data-filter="card" className={styles.filterSection}>
          <div data-filter="grid" className={styles.filterGrid}>
            <div className={styles.inputGroup}>
              <label htmlFor="employee-select">Select Employee</label>
              <select
                id="employee-select"
                value={selectedEmpID}
                onChange={(e) => handleEmployeeChange(e.target.value)}
                className={styles.selectInput}
                disabled={isSubmitting || employeesLoading}
              >
                <option value="">
                  {employeesLoading
                    ? "Loading employees…"
                    : "-- Choose Employee --"}
                </option>
                {employees.map((emp) => (
                  <option key={emp._id} value={emp.empID}>
                    {emp.empID} - {emp.name}
                  </option>
                ))}
              </select>
            </div>

            {(selectedEmpID || employeesLoading) && (
              <div className={styles.inputGroup}>
                <label htmlFor="month-select">Select Month</label>
                <CalendarInput
                  id="month-select"
                  type="month"
                  compactMonth
                  value={month}
                  onChange={(event) => handleMonthChange(event.target.value)}
                  max={currentMonth}
                  className={styles.input}
                  disabled={isSubmitting}
                />
              </div>
            )}
          </div>
        </div>
      </AdminSummary>

      {/* Loading State */}
      {(employeesLoading || loading) && (
        <DataSkeleton label="Loading attendance data..." />
      )}

      {/* Attendance Data Display */}
      {!employeesLoading && !loading && attendanceData && (
        <>
          <NightShiftAlert rows={attendanceData.attendance} />
          {/* Employee Info Card */}
          <div data-fade-up="" className={styles.infoCard}>
            <h2>Employee Information</h2>
            <div className={styles.infoGrid}>
              <div className={styles.infoItem}>
                <span className={styles.infoLabel}>Name:</span>
                <span className={styles.infoValue}>
                  {attendanceData.employee.name}{" "}
                  {!ranking.loading && !ranking.error && (
                    <EmployeeRankBadge
                      ranking={ranking.byEmployee.get(
                        String(attendanceData.employee.empID),
                      )}
                      month={month}
                    />
                  )}
                </span>
              </div>
              <div className={styles.infoItem}>
                <span className={styles.infoLabel}>Employee ID:</span>
                <span className={styles.infoValue}>
                  {attendanceData.employee.empID}
                </span>
              </div>
              <div className={styles.infoItem}>
                <span className={styles.infoLabel}>Monthly Salary:</span>
                <span className={styles.infoValue}>
                  {formatCurrency(attendanceData.employee.salary)}
                </span>
              </div>
            </div>
          </div>

          <AdminSummary>
            <section
              className={styles.summaryCard}
              aria-labelledby="attendance-stats-title"
            >
              <h2 id="attendance-stats-title">
                Monthly Stats — {formatAttendanceMonth(month)}
              </h2>
              {[
                [
                  "Attendance",
                  [
                    ["Month Days", attendanceData.period.daysInPeriod],
                    ["Days Left", attendanceData.summary.remainingDays],
                    ["Present Days", attendanceData.summary.workedDays],
                    [
                      "Completed Days",
                      completedHours.days,
                      "Days with valid check-in and checkout times",
                    ],
                    ["Absent Days", attendanceData.summary.absentDays],
                    [
                      "Other Absent Days",
                      attendanceData.summary.excessLeaveDays,
                      "Absent days beyond the paid leave allowance",
                    ],
                    [
                      "Paid Leave Used / Limit",
                      `${attendanceData.summary.paidLeaveDays} / ${attendanceData.summary.paidLeaveAllowance} days`,
                    ],
                    [
                      "Paid Leave Left",
                      attendanceData.summary.remainingPaidLeave,
                    ],
                    ...(attendanceData.summary.paidLeaveEligible === false
                      ? [
                          [
                            "Paid Leave Eligible",
                            "No",
                            "Eligibility starts the month after the employee was created",
                          ],
                        ]
                      : []),
                    [
                      "Hours Worked",
                      formatAttendanceHours(
                        attendanceData.summary.totalHoursWorked,
                      ),
                    ],
                    [
                      "Month Hours",
                      formatAttendanceHours(
                        attendanceData.summary.standardHours,
                      ),
                    ],
                    [
                      "Hours for Full Pay",
                      formatAttendanceHours(
                        attendanceData.summary.fullSalaryThresholdHours,
                      ),
                    ],
                    [
                      "Hours Still Needed",
                      formatAttendanceAverage(
                        Math.max(
                          0,
                          attendanceData.summary.fullSalaryThresholdHours -
                            completedHours.hours,
                        ),
                      ),
                      "Additional worked hours needed to reach full salary",
                    ],
                    [
                      "Full Pay Eligible",
                      attendanceData.summary.fullSalaryEligible ? "Yes" : "No",
                    ],
                    [
                      "Overtime Hours",
                      formatAttendanceHours(
                        attendanceData.summary.totalOvertimeHours,
                      ),
                      "Already included in hours worked",
                    ],
                    [
                      "Avg / Completed Day",
                      formatAttendanceAverage(completedHours.average),
                    ],
                    ...(attendanceData.summary.incompleteDays > 0
                      ? [
                          [
                            "Incomplete Days",
                            attendanceData.summary.incompleteDays,
                          ],
                        ]
                      : []),
                  ],
                ],
                [
                  "Salary",
                  [
                    [
                      "Hourly Pay",
                      formatCurrency(attendanceData.summary.hourlyRate),
                    ],
                    [
                      "Daily Pay",
                      formatCurrency(attendanceData.summary.dailyRate),
                    ],
                    [
                      "Paid Leave Pay",
                      formatCurrency(attendanceData.summary.paidLeavePay),
                      "Included in pay with leave",
                    ],
                    [
                      "Pay Without Leave",
                      formatCurrency(
                        attendanceData.summary.salaryWithoutLeavePay,
                      ),
                      "Salary excluding paid leave pay, before advances",
                    ],
                    [
                      "Pay With Leave",
                      formatCurrency(
                        attendanceData.summary.salaryIncludingLeavePay,
                      ),
                      "Salary including paid leave pay, before advances",
                    ],
                    [
                      "Advances",
                      formatCurrency(attendanceData.summary.totalAdvances),
                    ],
                    [
                      "Net Salary",
                      formatCurrency(attendanceData.summary.netSalary),
                    ],
                  ],
                ],
              ].map(([title, items]) => (
                <section
                  key={title}
                  className={styles.summarySection}
                  aria-label={title}
                >
                  <h3>{title}</h3>
                  <div className={styles.summaryGrid}>
                    {items.map(([label, value, description]) => (
                      <div
                        key={label}
                        className={`${styles.summaryItem} ${label === "Net Salary" ? styles.netSalary : ""}`}
                      >
                        <span
                          className={styles.summaryLabel}
                          title={description}
                        >
                          {label}
                        </span>
                        <span className={styles.summaryValue}>{value}</span>
                      </div>
                    ))}
                  </div>
                </section>
              ))}
            </section>
          </AdminSummary>

          {/* Advances Section */}
          <div className={styles.advancesSection}>
            <div className={styles.recordsHeader}>
              <h2>Advance Payments</h2>
              {isAdmin && !showAdvanceForm && (
                <button
                  data-button="primary"
                  onClick={() => setShowAdvanceForm(true)}
                  className={styles.addButton}
                >
                  + Add Advance
                </button>
              )}
            </div>

            {showAdvanceForm && (
              <form
                data-entry-form
                onSubmit={handleAdvanceSubmit}
                className={styles.advanceForm}
              >
                <div className={styles.formGrid}>
                  <div className={styles.inputGroup}>
                    <label htmlFor="amount">Amount *</label>
                    <input
                      id="amount"
                      type="number"
                      step="0.01"
                      value={advanceForm.amount}
                      onChange={(e) =>
                        setAdvanceForm({
                          ...advanceForm,
                          amount: e.target.value,
                        })
                      }
                      className={styles.input}
                      placeholder="Enter amount"
                      required
                      disabled={isSubmitting}
                    />
                  </div>
                  <div className={styles.inputGroup}>
                    <label htmlFor="date">Date *</label>
                    <CalendarInput
                      id="date"
                      type="date"
                      value={advanceForm.date}
                      onChange={(e) =>
                        setAdvanceForm({ ...advanceForm, date: e.target.value })
                      }
                      className={styles.input}
                      required
                      disabled={isSubmitting}
                    />
                  </div>
                  <div className={styles.inputGroup}>
                    <label htmlFor="reason">Reason</label>
                    <input
                      id="reason"
                      type="text"
                      value={advanceForm.reason}
                      onChange={(e) =>
                        setAdvanceForm({
                          ...advanceForm,
                          reason: e.target.value,
                        })
                      }
                      className={styles.input}
                      placeholder="Enter reason (optional)"
                      disabled={isSubmitting}
                    />
                  </div>
                </div>
                <div className={styles.formActions}>
                  <button
                    data-button="primary"
                    type="submit"
                    disabled={isSubmitting}
                    className={styles.submitButton}
                  >
                    {isSubmitting ? "Saving..." : "Save Advance"}
                  </button>
                  <button
                    data-button="secondary"
                    type="button"
                    onClick={() => {
                      setShowAdvanceForm(false);
                      setAdvanceForm({
                        amount: "",
                        date: attendanceToday(),
                        reason: "",
                      });
                    }}
                    className={styles.cancelButton}
                    disabled={isSubmitting}
                  >
                    Cancel
                  </button>
                </div>
              </form>
            )}

            {attendanceData.advances.length > 0 ? (
              <div className={styles.advancesTable}>
                <table data-numeric-columns="2" aria-label="Advance payments">
                  <thead>
                    <tr>
                      <th>Date</th>
                      <th>Amount</th>
                      <th>Reason</th>
                      {isAdmin && <th>Actions</th>}
                    </tr>
                  </thead>
                  <tbody>
                    {attendanceData.advances.map((advance) => (
                      <tr key={advance._id}>
                        <td>{formatAttendanceDate(advance.date)}</td>
                        <td className={styles.amountCell}>
                          {formatCurrency(advance.amount)}
                        </td>
                        <td className={styles.reasonCell}>{advance.reason || "-"}</td>
                        {isAdmin && (
                          <td className={styles.actionsCell}>
                            <ConfirmDeleteButton
                              confirming={
                                confirmingDeleteAdvanceId === advance._id
                              }
                              onCancel={() =>
                                setConfirmingDeleteAdvanceId(null)
                              }
                              data-button="danger"
                              onClick={() => handleDeleteAdvance(advance._id)}
                              className={styles.deleteButton}
                            />
                          </td>
                        )}
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            ) : (
              <p className={styles.emptyMessage}>
                No advance payments recorded
              </p>
            )}
          </div>

          {/* Attendance Records Table */}
          <div data-fade-up="" className={styles.attendanceSection}>
            <div className={styles.recordsHeader}>
              <div>
                <h2>Daily Attendance Records</h2>
                <p>{attendanceData.employee.name} · {formatAttendanceMonth(month)}</p>
              </div>
              <AdminSummary>
                <button
                  type="button"
                  data-button="secondary"
                  disabled={isSubmitting}
                  onClick={handleExportPDF}
                  aria-label="Export attendance as PDF"
                >
                  Export as PDF
                </button>
              </AdminSummary>
            </div>
            {attendanceData.attendance.length > 0 ? (
              <div className={styles.tableWrapper}>
                <table data-numeric-columns="5" className={styles.attendanceTable} aria-label="Daily attendance records">
                  <thead>
                    <tr>
                      <th>Date</th>
                      <th>Status</th>
                      <th>Check In</th>
                      <th>Check Out</th>
                      <th>Hours Worked</th>
                      {isAdmin && <th>Actions</th>}
                    </tr>
                  </thead>
                  <tbody>
                    {attendanceData.attendance.map((day) => (
                      <tr
                        key={day.date}
                        id={`review-day-${day.date}`}
                        className={
                          day.nightShiftReviews ? styles.reviewRow :
                          day.status === "paid_leave"
                            ? styles.paidLeaveRow
                            : day.status !== "present" &&
                                day.status !== "pending"
                              ? styles.absentRow
                              : ""
                        }
                      >
                        <td className={styles.dateCell}>
                          {formatAttendanceDate(day.date)}
                          {day.nightShiftReviews && <span className={styles.reviewBadge}>⚠ Review</span>}
                        </td>
                        <td className={styles.statusCell}>
                          {day.status !== "present" ? (
                            <span
                              className={
                                day.status === "paid_leave"
                                  ? styles.paidLeaveBadge
                                  : styles.absentBadge
                              }
                            >
                              {
                                {
                                  paid_leave: "L",
                                  excess_leave: "A",
                                  pending: "NR",
                                }[day.status]
                              }
                            </span>
                          ) : (
                            <span className={styles.presentBadge}>P</span>
                          )}
                        </td>
                        <td className={styles.timeCell} data-label="Check in">
                          {day.status !== "present" ? (
                            "-"
                          ) : day.checkIn ? (
                            <span className={styles.checkInTime}>
                              {formatTime(day.checkIn)}
                            </span>
                          ) : (
                            "—"
                          )}
                        </td>
                        <td className={styles.timeCell} data-label="Check out">
                          {day.status !== "present" ? (
                            "-"
                          ) : day.checkOut ? (
                            <span className={styles.checkOutTime}>
                              {formatTime(day.checkOut)}
                              {day.checkOutNextDay && " (+1 day)"}
                            </span>
                          ) : (
                            "—"
                          )}
                        </td>
                        <td className={styles.hoursCell}>
                          {day.status === "present" && !day.checkOut ? (
                            day.date === attendanceToday() ? (
                              "In progress"
                            ) : (
                              <span className={styles.missingBadge}>
                                Missing
                              </span>
                            )
                          ) : day.hoursWorked > 0 ? (
                            formatAttendanceHours(day.hoursWorked)
                          ) : (
                            "-"
                          )}
                        </td>
                        {isAdmin && (
                          <td>
                            {day.status === "present" && (
                              <AttendanceTimeActions
                                empID={selectedEmpID}
                                day={day}
                                onEdit={setEditingAttendance}
                              />
                            )}
                          </td>
                        )}
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            ) : (
              <p className={styles.emptyMessage}>
                No attendance records found for this period
              </p>
            )}
          </div>
        </>
      )}

      {/* Empty State */}
      {!employeesLoading && !loading && !attendanceData && selectedEmpID && (
        <div data-fade-up="" className={styles.emptyState}>
          <div className={styles.emptyIcon}>📊</div>
          <p>No attendance data available for the selected period</p>
        </div>
      )}

      {!employeesLoading && !loading && !selectedEmpID && (
        <div data-fade-up="" className={styles.emptyState}>
          <div className={styles.emptyIcon}>👥</div>
          <p>Please select an employee to view attendance data</p>
        </div>
      )}
      {isAdmin && editingAttendance && (
        <AttendanceTimeEditor
          {...editingAttendance}
          onClose={() => setEditingAttendance(null)}
          onSaved={() => {
            setAttendanceRefresh((value) => value + 1);
            ranking.retry();
          }}
        />
      )}
    </div>
  );
}

export default function EmployeeAttendance() {
  return (
    <Suspense fallback={<DataSkeleton label="Loading..." />}>
      <AttendanceContent />
    </Suspense>
  );
}
