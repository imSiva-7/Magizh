"use client";

import { useCallback, useEffect, useState } from "react";

export default function SwipeStatus({ onRefresh }) {
  const [status, setStatus] = useState(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState(false);
  const load = useCallback(async () => {
    try {
      const res = await fetch("/api/admin/swipe", { cache: "no-store" });
      if (!res.ok) throw new Error();
      setStatus(await res.json());
      setError(false);
    } catch { setError(true); }
  }, []);

  useEffect(() => {
    const timer = setTimeout(load, 0);
    return () => clearTimeout(timer);
  }, [load]);

  const retry = useCallback(async (id = "", decision, version) => {
    setBusy(true);
    try {
      const res = await fetch("/api/admin/swipe", {
        method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ id, decision, version }),
      });
      if (!res.ok) throw new Error();
      await load();
      await onRefresh();
    } catch { setError(true); }
    finally { setBusy(false); }
  }, [load, onRefresh]);

  useEffect(() => {
    if (!status?.enabled || busy) return;
    const timer = setInterval(() => {
      if (document.visibilityState === "visible") retry();
    }, 120000);
    return () => clearInterval(timer);
  }, [status?.enabled, busy, retry]);

  if (!status?.enabled) return null;
  return (
    <details data-filter="card" onToggle={event => { if (event.currentTarget.open) load(); }}>
      <summary>Swipe · {status.pending} pending · {status.review} need review{status.scan?.error && " · Check failed"}</summary>
      <p>Checks invoices every two minutes while this page is visible. {status.edits ? "Linked orders are checked in batches." : "Edit sync is off."} Cancellations stay separate.</p>
      <p>{status.scan?.through ? "Last scan: " + new Date(status.scan.checkedAt).toLocaleString("en-IN")
        : "Run the first scan before entering new sales. Existing invoices will be skipped."}</p>
      {status.scan?.error && <p role="alert">{status.scan.error}</p>}
      <button type="button" data-button="secondary" disabled={busy} onClick={() => retry()}>
        {busy ? "Syncing…" : "Sync invoices now"}
      </button>
      {error && <p role="alert">Could not refresh Swipe status.</p>}
      {status.issues.map(job => (
        <div key={job._id}>
          {job.serial || "MD" + job.sequence} · {job.error}{" "}
          {status.edits && job.error === "Conflicting edits" ? (
            <details>
              <summary>Review differences</summary>
              {["app", "swipe"].map(side => {
                const value = job.conflict[side];
                const label = side === "app" ? "App" : "Swipe";
                return <div key={side}>
                  <p>{label} · {value.date} · ₹{value.total} · GST {value.gstRate}%</p>
                  {value.items.map((item, index) => <p key={index}>{item.product} · {item.quantity} × ₹{item.rate}</p>)}
                  <button type="button" data-button="secondary" disabled={busy || (job.imported && side === "app")}
                    onClick={() => { if (window.confirm("Replace the other version with the " + label + " version?")) retry(job._id, side, job.updatedAt); }}>
                    Keep {label} version
                  </button>
                </div>;
              })}
            </details>
          ) : <button type="button" data-button="secondary" disabled={busy} onClick={() => retry(job._id)}>Retry</button>}
        </div>
      ))}
      <ul>{status.recent.map(job => (
        <li key={job._id}>
          {job._id.startsWith("edit:") ? "Edit check" : job._id.startsWith("in:") ? "From Swipe" : "To Swipe"} · {job.type === "invoice" ? "Bill" : "Order"}{" "}
          {job.serial || "MD" + job.sequence} · {job.state}
        </li>
      ))}</ul>
    </details>
  );
}
