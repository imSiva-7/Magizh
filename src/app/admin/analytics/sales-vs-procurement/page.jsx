import { redirect } from "next/navigation";
import { getInitialSession } from "@/lib/server-session";
import getDatabase from "@/database/connectToMongoDB";
import { loadComparison } from "./report.mjs";
import Dashboard from "./Dashboard";
import SwipeBudget from "@/components/SwipeBudget";
import { dailyStatus } from "@/lib/swipe-daily.mjs";
import styles from "./report.module.css";

export const metadata = { title: "Sales vs Procurement | Magizh Dairy" };

export default async function SalesComparison() {
  const session = await getInitialSession();
  if (session?.user?.role !== "admin") redirect("/unauthorized");

  let rows;
  let budget;
  try {
    const db = await getDatabase();
    [rows, budget] = await Promise.all([loadComparison(db), dailyStatus(db)]);
  } catch (error) {
    console.error("Sales comparison failed", error.name);
  }
  return (
    <section className={styles.page}>
      <p className={styles.eyebrow}>Magizh Dairy · Financial overview</p>
      <h1>Sales vs Procurement</h1>
      {budget && <SwipeBudget status={budget} />}
      {rows?.length ? <Dashboard rows={rows} /> : (
        <p role="status">{rows ? "No verified Swipe imports are available yet." :
          "Could not load sales and procurement. Please refresh to try again."}</p>
      )}
    </section>
  );
}
