"use client";
import { useCallback, useEffect, useId, useRef, useState } from "react";
import RowActionPopup from "./RowActionPopup";
import styles from "./AttendanceTimeEditor.module.css";

function TimePicker({ label, value, onChange, disabled }) {
  const [hours = "09", minutes = "00"] = (value || "09:00:00").split(":");
  const hour = Number(hours), period = hour >= 12 ? "PM" : "AM";
  const change = (part, selected) => {
    const h = part === "hour" ? Number(selected) : (hour % 12 || 12);
    const m = part === "minute" ? selected : minutes;
    const meridiem = part === "period" ? selected : period;
    onChange(String(h % 12 + (meridiem === "PM" ? 12 : 0)).padStart(2, "0") + ":" + m + ":00");
  };
  return <fieldset className={styles.picker} disabled={disabled}>
    <legend>{label}</legend>
    <div className={styles.timeColumns}>
      <label>Hour<select aria-label={label + " hour"} value={hour % 12 || 12} onChange={e => change("hour", e.target.value)}>{Array.from({length:12}, (_, i) => <option key={i+1} value={i+1}>{String(i+1).padStart(2,"0")}</option>)}</select></label>
      <label>Minute<select aria-label={label + " minute"} value={minutes} onChange={e => change("minute", e.target.value)}>{Array.from({length:60}, (_, i) => <option key={i} value={String(i).padStart(2,"0")}>{String(i).padStart(2,"0")}</option>)}</select></label>
      <label>AM / PM<select aria-label={label + " AM or PM"} value={period} onChange={e => change("period", e.target.value)}><option>AM</option><option>PM</option></select></label>
    </div>
  </fieldset>;
}

export function AttendanceTimeActions({ empID, day, onEdit }) {
  const [menuOpen, setMenuOpen] = useState(false);
  const closeMenu = useCallback(() => setMenuOpen(false), []);
  const triggerId = `attendance-actions-${empID}-${day.date}`;

  return <div className={styles.wrapper}>
    <button id={triggerId} type="button" data-button="row-action" aria-label={`Attendance actions for ${empID} on ${day.date}`} aria-expanded={menuOpen} aria-haspopup="true" onClick={() => setMenuOpen(value => !value)}>⋮</button>
    {menuOpen && <RowActionPopup className={styles.menu} onClose={closeMenu}>
      <button type="button" onClick={() => onEdit({ empID, day, triggerId })}>Edit times</button>
    </RowActionPopup>}
  </div>;
}

export default function AttendanceTimeEditor({ empID, day, triggerId, onClose, onSaved }) {
  const dialogRef = useRef(null);
  const titleId = useId();
  const [savedTimes, setSavedTimes] = useState({ checkIn: day.checkIn || "", checkOut: day.checkOut || "" });
  const [checkIn, setCheckIn] = useState(day.checkIn || "09:00:00");
  const [checkOut, setCheckOut] = useState(day.checkOut || "");
  const [checkOutNextDay, setCheckOutNextDay] = useState(day.checkOutNextDay === true);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");
  const [saved, setSaved] = useState(false);
  const busy = useRef(false);
  useEffect(() => {
    const dialog = dialogRef.current;
    const overflow = document.body.style.overflow;
    dialog.showModal();
    document.body.style.overflow = "hidden";
    return () => {
      dialog.close();
      document.body.style.overflow = overflow;
      document.getElementById(triggerId)?.focus({ preventScroll: true });
    };
  }, [triggerId]);
  async function save(event) {
    event.preventDefault();
    if (busy.current || saved) return;
    busy.current = true; setSaving(true); setError("");
    try {
      const response = await fetch("/api/attendance/times", {
        method: "PATCH", headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ empID, date: day.date, checkIn, checkOut, checkOutNextDay: Boolean(checkOut) && checkOutNextDay, expectedCheckIn: savedTimes.checkIn, expectedCheckOut: savedTimes.checkOut }),
      });
      const result = await response.json();
      if (!response.ok) throw new Error(result.error || "Could not save attendance");
      setSavedTimes({ checkIn: result.checkIn, checkOut: result.checkOut || "" });
      setSaved(true);
      onSaved();
    } catch (cause) { setError(cause.message); }
    finally { busy.current = false; setSaving(false); }
  }
  return <dialog ref={dialogRef} className={styles.dialog} aria-labelledby={titleId} onCancel={event => { event.preventDefault(); if (!busy.current) onClose(); }}>
      <form data-entry-form className={styles.form} onSubmit={save} onChange={() => { setSaved(false); setError(""); }} aria-label={`Edit attendance for ${empID} on ${day.date}`}>
        <div className={styles.heading}><div><h2 id={titleId}>Edit attendance</h2><p>{day.date} · {empID} · IST</p></div><button type="button" data-button="icon" aria-label="Close attendance editor" disabled={saving} onClick={onClose}>×</button></div>
        <TimePicker label="Check in" value={checkIn} disabled={saving} onChange={setCheckIn} />
        <label className={styles.checkbox}><input type="checkbox" checked={Boolean(checkOut)} disabled={saving} onChange={event => setCheckOut(event.target.checked ? (savedTimes.checkOut || "18:00:00") : "")} />Check out recorded</label>
        {checkOut && <TimePicker label="Check out" value={checkOut} disabled={saving} onChange={setCheckOut} />}
        {checkOut && <label className={styles.checkbox}><input type="checkbox" checked={checkOutNextDay} disabled={saving} onChange={event => setCheckOutNextDay(event.target.checked)} />Checkout is next day (night shift)</label>}
        <small>For shifts crossing midnight, select next day. Shifts up to 24 hours count under the check-in date. Hours and salary update automatically.</small>
        {error && <p role="alert" className={styles.error}>{error}</p>}
        <p role="status" className={styles.status}>{saved && "Attendance times updated"}</p>
        <div className={styles.actions}>
          {saved ? <button data-button="primary" type="button" onClick={onClose}>Done</button> : <>
            <button data-button="secondary" type="button" disabled={saving} onClick={onClose}>Cancel</button>
            <button data-button="primary" disabled={saving}>{saving ? "Saving…" : "Save times"}</button>
          </>}
        </div>
      </form>
    </dialog>;
}
