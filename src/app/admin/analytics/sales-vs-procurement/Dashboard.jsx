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
const fields = ["sales", "cost", "invoices", "purchases", "litres"];

function csv(rows) {
  const lines = ["Month,Invoices,Net sales INR,Procurements,Milk litres,Procurement INR,Difference INR"];
  for (const row of rows) {
    lines.push([row.month, row.invoices, (row.sales / 100).toFixed(2), row.purchases,
      row.litres, (row.cost / 100).toFixed(2), (difference(row) / 100).toFixed(2)].join(","));
  }
  return "data:text/csv;charset=utf-8," + encodeURIComponent(lines.join("\r\n"));
}

function Amounts({ row }) {
  return (
    <>
      <td>{number.format(row.invoices)}</td>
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
          <span>{number.format(total.invoices)} Swipe invoices</span>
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
            <thead><tr>{["Month", "Invoices", "Net sales", "Milk (L)", "Procurement", "Difference"].map(title =>
              <th key={title} scope="col">{title}</th>)}</tr></thead>
            <tbody>{selected.map(row => (
              <tr key={row.month}><th scope="row">{label(row.month)}</th><Amounts row={row} /></tr>
            ))}</tbody>
            <tfoot><tr><th scope="row">Total</th><Amounts row={total} /></tr></tfoot>
          </table>
        </div>
      </section>
      <p className={styles.note}>Sales use saved Swipe invoices by invoice date, including unpaid sales. App orders and payment records are excluded to avoid double counting. Procurement uses the app’s milk entries by purchase date.</p>
    </>
  );
}
