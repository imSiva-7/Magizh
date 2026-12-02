"use client";

import { useEffect, useId, useRef, useState } from "react";
import { getTodayDate } from "@/lib/india-date.mjs";
import { overviewExportOptions } from "@/lib/overview-export-options";
import styles from "./OverviewExport.module.css";

const allSections = overviewExportOptions.map(([key]) => key);

export default function OverviewExport() {
  const dialogRef = useRef(null);
  const requestRef = useRef(null);
  const titleId = useId();
  const [selected, setSelected] = useState(allSections);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");

  useEffect(() => () => requestRef.current?.abort(), []);

  async function download(event) {
    event.preventDefault();
    if (!selected.length || requestRef.current) return;
    const controller = new AbortController();
    requestRef.current = controller;
    setBusy(true);
    setError("");
    const params = new URLSearchParams(selected.map(section => ["section", section]));
    try {
      const response = await fetch(`/api/overview/export?${params}`, { signal: controller.signal });
      if (!response.ok) {
        const result = await response.json().catch(() => null);
        throw new Error(result?.error || "Could not download the PDF.");
      }
      if (!response.headers.get("Content-Type")?.includes("application/pdf")) throw new Error("The server did not return a PDF.");
      const url = URL.createObjectURL(await response.blob());
      const link = document.createElement("a");
      link.href = url;
      link.download = `magizh-business-records-${getTodayDate()}.pdf`;
      document.body.append(link);
      link.click();
      link.remove();
      setTimeout(() => URL.revokeObjectURL(url), 30_000);
      dialogRef.current.close();
    } catch (cause) {
      if (!controller.signal.aborted) setError(cause.message);
    } finally {
      requestRef.current = null;
      if (!controller.signal.aborted) setBusy(false);
    }
  }

  return <>
    <button
      data-button="secondary"
      type="button"
      className={styles.trigger}
      onClick={() => { setError(""); dialogRef.current.showModal(); }}
    >
      Download data
    </button>
    <dialog
      ref={dialogRef}
      className={styles.dialog}
      aria-labelledby={titleId}
      onCancel={event => { if (requestRef.current) event.preventDefault(); }}
    >
      <form onSubmit={download}>
        <h2 id={titleId}>Download business data</h2>
        <p>Choose which records to include in one PDF. Each selected section covers all dates.</p>
        <fieldset disabled={busy} className={styles.fields}>
          <legend>Sections to include</legend>
          <button data-button="secondary" type="button" onClick={() => setSelected(selected.length === allSections.length ? [] : allSections)}>
            {selected.length === allSections.length ? "Clear selection" : "Select all"}
          </button>
          <div className={styles.options}>
            {overviewExportOptions.map(([key, label]) => (
              <label key={key}>
                <input type="checkbox" checked={selected.includes(key)} onChange={event => {
                  const checked = event.currentTarget.checked;
                  setSelected(current => checked ? [...current, key] : current.filter(section => section !== key));
                }} />
                {label}
              </label>
            ))}
          </div>
        </fieldset>
        {error && <p role="alert">{error}</p>}
        <div className={styles.actions}>
          <button data-button="secondary" type="button" disabled={busy} onClick={() => dialogRef.current.close()}>Cancel</button>
          <button data-button="primary" type="submit" disabled={busy || !selected.length}>{busy ? "Preparing PDF…" : "Download PDF"}</button>
        </div>
      </form>
    </dialog>
  </>;
}
