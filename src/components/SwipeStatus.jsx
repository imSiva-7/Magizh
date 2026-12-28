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

  const retry = useCallback(async (id = "", decision, version, order) => {
    setBusy(true);
    try {
      const res = await fetch("/api/admin/swipe", {
        method: "POST", headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ id, decision, version, orderId: order?._id, total: order?.totalAmount }),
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

  if (!status) return error ? <p role="alert">Swipe status unavailable. <button type="button" onClick={load}>Retry</button></p> : null;
  if (!status.enabled) return (
    <details data-filter="card">
      <summary>Swipe sync is off</summary>
      {!status.tokenConfigured && <p>Set SWIPE_API_TOKEN in Vercel Production.</p>}
      {!status.switchEnabled && <p>Set SWIPE_SYNC_ENABLED to true in Vercel Production.</p>}
      <p>Redeploy after saving. Orders created while sync is off need to be sent individually.</p>
    </details>
  );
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
      {status.unsent?.length > 0 && <details>
        <summary>Recent orders without a Swipe link ({status.unsent.length})</summary>
        <p>Check Swipe first. Sending creates a real invoice and may deduct Swipe inventory.</p>
        {status.unsent.map(order => <p key={order._id}>
          {order.date} · {order.customerName} · ₹{order.totalAmount}{" "}
          <button type="button" data-button="secondary" disabled={busy} onClick={() => {
            if (window.confirm(`Create a new Swipe invoice for ${order.customerName} for ₹${order.totalAmount}? Only continue if it is missing in Swipe.`)) retry("", undefined, undefined, order);
          }}>Send to Swipe</button>
        </p>)}
      </details>}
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
