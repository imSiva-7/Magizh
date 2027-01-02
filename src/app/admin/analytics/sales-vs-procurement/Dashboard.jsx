"use client";

import { useState } from "react";
import { Bar, BarChart, CartesianGrid, ResponsiveContainer, Tooltip, XAxis, YAxis } from "recharts";
import styles from "./report.module.css";

const inr = new Intl.NumberFormat("en-IN", { style: "currency", currency: "INR" });
const number = new Intl.NumberFormat("en-IN", { maximumFractionDigits: 2 });
const money = paise => inr.format(paise / 100);
const label = month => new Date(month + "-01T00:00:00Z").toLocaleDateString("en-IN", {
  month: "short", year: "numeric", timeZone: "UTC",
});
const difference = row => row.sales - row.cost;
const fields = ["sales", "swipeSales", "appSales", "appOrders", "linked", "estimated", "cost", "invoices", "purchases", "litres"];

function downloadReview(orders) {
  const quote = value => '"' + String(value).replace(/^(?=\s*[=+@-])/, "'").replaceAll('"', '""') + '"';
  const lines = ["Date,App order ID,Customer,Gross INR,Reason held,Possible Swipe invoice"];
  for (const order of orders) {
    lines.push([order.date, order.id, order.customer, (order.gross / 100).toFixed(2),
      order.reason, order.candidate].map(quote).join(","));
  }
  const url = URL.createObjectURL(new Blob(["\uFEFF", lines.join("\r\n")], { type: "text/csv;charset=utf-8" }));
  const link = document.createElement("a");
  link.href = url;
  link.download = "orders-for-review.csv";
  link.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

function csv(rows) {
  const lines = ["Month,Swipe invoices,Net sales INR,Procurements,Milk litres,Procurement INR,Difference INR,Swipe net INR,App orders added,App net INR,Linked excluded,Held for review,Default GST orders"];
  for (const row of rows) {
    lines.push([row.month, row.invoices, (row.sales / 100).toFixed(2), row.purchases,
      row.litres, (row.cost / 100).toFixed(2), (difference(row) / 100).toFixed(2),
      (row.swipeSales / 100).toFixed(2), row.appOrders, (row.appSales / 100).toFixed(2),
      row.linked, row.review.length, row.estimated].join(","));
  }
  return "data:text/csv;charset=utf-8," + encodeURIComponent(lines.join("\r\n"));
}

function Amounts({ row }) {
  return (
    <>
      <td>{money(row.swipeSales)}</td>
      <td>{money(row.appSales)}</td>
      <td>{money(row.sales)}</td>
      <td>{number.format(row.litres)}</td>
      <td>{money(row.cost)}</td>
      <td className={difference(row) < 0 ? styles.loss : styles.gain}>{money(difference(row))}</td>
    </>
  );
}

export default function Dashboard({ rows }) {
  const [from, setFrom] = useState(rows[0].month);
  const [to, setTo] = useState(rows.at(-1).month);
  const selected = rows.filter(row => row.month >= from && row.month <= to);
  const review = selected.flatMap(row => row.review);
  const total = Object.fromEntries(fields.map(key => [key, selected.reduce((sum, row) => sum + row[key], 0)]));
  const share = total.sales ? number.format(100 * difference(total) / total.sales) + "% of sales" : "No net sales";
  const options = rows.map(({ month }) => <option key={month} value={month}>{label(month)}</option>);

  return (
    <>
      <div className={styles.controls}>
        <label>From<select value={from} onChange={e => {
          setFrom(e.target.value);
          if (e.target.value > to) setTo(e.target.value);
        }}>{options}</select></label>
        <label>Through<select value={to} onChange={e => {
          setTo(e.target.value);
          if (e.target.value < from) setFrom(e.target.value);
        }}>{options}</select></label>
        <button type="button" onClick={() => { setFrom(rows[0].month); setTo(rows.at(-1).month); }}>All months</button>
        <a download={`sales-procurement-${from}-${to}.csv`} href={csv(selected)}>Download CSV ↓</a>
      </div>

      <div className={styles.metrics} aria-live="polite">
        <article>
          <h2>Sales excluding GST</h2>
          <strong>{money(total.sales)}</strong>
          <span>{number.format(total.invoices)} Swipe invoices + {number.format(total.appOrders)} app orders</span>
        </article>
        <article>
          <h2>Milk procurement</h2>
          <strong>{money(total.cost)}</strong>
          <span>{number.format(total.litres)} L · {number.format(total.purchases)} entries</span>
        </article>
        <article className={difference(total) < 0 ? styles.negative : styles.positive}>
          <h2>Sales less procurement</h2>
          <strong>{money(difference(total))}</strong>
          <span>{share}</span>
        </article>
      </div>
      <p className={styles.note}>This difference excludes inventory changes, wages and other costs. Net profit requires those adjustments.</p>
      <aside className={styles.review}>
        <div>
          <strong>{number.format(review.length)} app orders held for review</strong>
          <p>Possible overlaps are excluded from sales. {number.format(total.linked)} orders already linked to Swipe are also excluded.</p>
          <details>
            <summary>How orders are matched</summary>
            <p>Swipe takes priority. We check invoice IDs, references and serials, then flag same-day totals within ₹1,
              similar customer names on the same day, matching amounts for similar customers one day apart,
              and repeated app entries. Different names can match if at least three amounts recur across three dates.
              The review file lists possible matches for manual checking.</p>
          </details>
        </div>
        {review.length > 0 && <button type="button" onClick={() => downloadReview(review)}>Download review CSV</button>}
      </aside>

      <section className={styles.panel}>
        <div className={styles.heading}>
          <h2>Monthly comparison</h2>
          <div className={styles.legend}><span>Net sales</span><span>Procurement</span></div>
        </div>
        <div className={styles.chart} aria-hidden="true">
          <ResponsiveContainer width="100%" height="100%" initialDimension={{ width: 640, height: 270 }}>
            <BarChart data={selected} margin={{ top: 10, right: 4, bottom: 0, left: 0 }} barGap={4}>
              <CartesianGrid vertical={false} stroke="#e3ebe6" />
              <XAxis dataKey="month" tickFormatter={month => label(month).split(" ")[0]}
                tickLine={false} axisLine={false} tickMargin={10} minTickGap={4} />
              <YAxis width={54} tickFormatter={value => "₹" + number.format(value / 1e7) + "L"}
                tickLine={false} axisLine={false} />
              <Tooltip labelFormatter={label} formatter={money} cursor={{ fill: "#f3f7f4" }} />
              <Bar dataKey="sales" name="Net sales" fill="#267858" maxBarSize={46} radius={[5,5,0,0]} isAnimationActive={false} />
              <Bar dataKey="cost" name="Procurement" fill="#d98c36" maxBarSize={46} radius={[5,5,0,0]} isAnimationActive={false} />
            </BarChart>
          </ResponsiveContainer>
        </div>
        <div className={styles.scroll} tabIndex={0} role="region" aria-label="Monthly amounts">
          <table aria-label="Sales and procurement by month">
            <thead><tr>{["Month", "Swipe sales", "App sales", "Net sales", "Milk (L)", "Procurement", "Difference"].map(title =>
              <th key={title} scope="col">{title}</th>)}</tr></thead>
            <tbody>{selected.map(row => (
              <tr key={row.month}><th scope="row">{label(row.month)}</th><Amounts row={row} /></tr>
            ))}</tbody>
            <tfoot><tr><th scope="row">Total</th><Amounts row={total} /></tr></tfoot>
          </table>
        </div>
      </section>
      <p className={styles.note}>Sales include unpaid invoices and app orders, excluding payments.
        {" "}{number.format(total.estimated)} included app orders had no GST rate, so their net sales use the app’s 5% default.
        Procurement uses milk entries by purchase date.</p>
    </>
  );
}
