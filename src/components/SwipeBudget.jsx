export default function SwipeBudget({ status }) {
  return (
    <details data-filter="card">
      <summary>
        Swipe · {status.remaining} of {status.limit} API calls left (estimated)
        {status.through && " · Synced through " + status.through}
        {status.issue && " · Check sync"}
      </summary>
      <p>Daily invoice summaries at 11:55 PM IST. The sales dashboard checks these against app orders.
        No orders, stock movements or payments are created.</p>
      <p>{status.month} · {status.used} tracked calls. Daily sync stops at {status.stopAt}.
        Other tools may use calls too. The estimate resets on the first of each month.</p>
      {!status.configured && <p>Swipe API token missing on this server.</p>}
      {!status.cronConfigured && <p>Server scheduling needs CRON_SECRET.</p>}
      {status.issue && <p role="alert">{status.issue}</p>}
    </details>
  );
}
