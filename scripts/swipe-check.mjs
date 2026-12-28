import { pathToFileURL } from "node:url";
import { MongoClient } from "mongodb";
import dotenv from "dotenv";
import { getTodayDate } from "../src/lib/india-date.mjs";

export function hasOrderFields(order) {
  return Boolean(order.customerId?.toHexString && order.customerName?.trim() &&
    ["inclusive", "exclusive"].includes(order.gstType) &&
    Number.isFinite(order.gstRate) && Number.isFinite(order.totalAmount) &&
    Array.isArray(order.items) && order.items.length &&
    order.items.every(item => item?.product?.trim() &&
      Number.isFinite(item.quantity) && item.quantity > 0 &&
      Number.isFinite(item.ratePerUnit) && item.ratePerUnit > 0 &&
      Number.isFinite(item.totalAmount)) &&
    Math.abs(order.items.reduce((sum, item) => sum + item.totalAmount, 0) - order.totalAmount) < 0.005);
}

export async function checkSwipe(token, day, request = fetch) {
  if (!token) return { status: "Missing SWIPE_API_TOKEN" };
  const date = day.split("-").reverse().join("-");
  const url = new URL("https://app.getswipe.in/api/partner/v2/doc/list");
  url.search = new URLSearchParams({
    document_type: "sales_order", start_date: date, end_date: date, num_records: "10", page: "1",
  });
  const response = await request(url, {
    method: "GET", redirect: "error", signal: AbortSignal.timeout(15000),
    headers: { Authorization: "Bearer " + token },
  });
  const body = await response.json().catch(() => null);
  const rows = body?.data?.transactions;
  if (!response.ok || body?.success !== true || !Array.isArray(rows)) {
    const result = { status: "Sales order lookup failed", http: response.status };
    if (response.status === 400) {
      await new Promise(resolve => setTimeout(resolve, 1100));
      const control = new URL(url);
      control.searchParams.set("document_type", "invoice");
      const comparison = await request(control, {
        method: "GET", redirect: "error", signal: AbortSignal.timeout(15000),
        headers: { Authorization: "Bearer " + token },
      });
      result.invoiceLookupAccepted = comparison.ok && (await comparison.json())?.success === true;
    }
    return result;
  }
  // A successful list alone cannot establish that Swipe honored the type filter.
  return {
    status: "List returned", total: body.data.total_records, sampled: rows.length,
    confirmedSalesOrders: rows.filter(row => row?.document_type === "sales_order" && row.hash_id).length,
  };
}

async function checkApp(uri, date) {
  if (!uri) return { status: "Missing MONGODB_URI" };
  const client = new MongoClient(uri, { serverSelectionTimeoutMS: 10000 });
  try {
    const orders = client.db("production").collection("orders").find({ date }, {
      projection: { customerId: 1, customerName: 1, items: 1, totalAmount: 1, gstType: 1, gstRate: 1 },
    });
    let total = 0, basicChecksPassed = 0;
    for await (const order of orders) {
      total++;
      if (hasOrderFields(order)) basicChecksPassed++;
    }
    return { total, basicChecksPassed };
  } finally {
    await client.close();
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  dotenv.config({ path: ".env.local", quiet: true });
  const date = process.argv[2] ?? getTodayDate();
  if (getTodayDate(date) !== date || !date) throw new Error("Expected YYYY-MM-DD");
  const [app, swipe] = await Promise.all([
    checkApp(process.env.MONGODB_URI, date).catch(() => ({ status: "Database check failed" })),
    checkSwipe(process.env.SWIPE_API_TOKEN, date).catch(() => ({ status: "Swipe request failed" })),
  ]);
  console.log({ date, app, swipe });
  if (app.status || swipe.status !== "List returned") process.exitCode = 1;
}
