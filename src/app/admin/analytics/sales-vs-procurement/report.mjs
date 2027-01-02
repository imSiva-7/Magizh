import { getProcurementStore } from "../../../../lib/supplier-procurements.mjs";
import { reconcile } from "./reconcile.mjs";

// Keep decimal precision until each month's totals are expressed in paise.
function monthly(store, match, amount, volume) {
  const decimal = field => ({ $toDecimal: { $ifNull: [field, "missing"] } });
  return store.aggregate([
    { $match: match },
    { $group: {
      _id: { $substrBytes: ["$date", 0, 7] },
      count: { $sum: 1 },
      amount: { $sum: decimal(amount) },
      ...(volume ? { litres: { $sum: decimal(volume) } } : {
        documents: { $push: {
          date: "$date", hash: "$raw.hash_id", serial: "$raw.serial_number",
          reference: "$raw.reference", name: "$raw.customer.name",
          party: "$raw.customer.id", total: "$raw.total_amount",
        } },
      }),
    } },
    { $project: {
      count: 1,
      paise: { $toDouble: { $round: [{ $multiply: ["$amount", 100] }, 0] } },
      ...(volume ? { litres: { $toDouble: "$litres" } } : { documents: 1 }),
    } },
  ]).toArray();
}

export async function loadComparison(db) {
  const batch = await db.collection("swipe_history_batches").findOne(
    { verifiedAt: { $exists: true } }, { sort: { to: -1, verifiedAt: -1 } }
  );
  if (!batch) return [];
  const date = { $gte: batch.from, $lte: batch.to };
  const [sales, costs, orders] = await Promise.all([
    monthly(db.collection("swipe_history"), {
      batch: batch._id, date, type: "invoice",
      "raw.payment_status": { $nin: ["cancelled", "canceled"] },
    }, "$raw.net_amount"),
    monthly(getProcurementStore(db), { date }, "$totalAmount", "$milkQuantity"),
    db.collection("orders").find({
      date, status: { $nin: ["cancelled", "canceled", "deleted"] },
      cancelled: { $ne: true }, deleted: { $ne: true },
    }, { projection: {
      date: 1, customerId: 1, customerName: 1, totalAmount: 1, gstRate: 1,
      source: 1, swipeHash: 1, swipeSerial: 1, swipeReference: 1, swipePartyId: 1, invoiceNumber: 1,
    } }).sort({ date: 1, _id: 1 }).toArray(),
  ]);
  const reconciled = reconcile(sales.flatMap(row => row.documents), orders);

  const rows = [];
  const cursor = new Date(batch.from.slice(0, 7) + "-01T00:00:00Z");
  while (cursor.toISOString().slice(0, 10) <= batch.to) {
    const month = cursor.toISOString().slice(0, 7);
    const invoice = sales.find(row => row._id === month);
    const cost = costs.find(row => row._id === month);
    const app = reconciled.filter(order => order.date.startsWith(month));
    const included = app.filter(order => order.net != null);
    const appSales = included.reduce((sum, order) => sum + order.net, 0);
    const swipeSales = invoice?.paise ?? 0;
    rows.push({
      month, invoices: invoice?.count ?? 0, swipeSales, appSales, sales: swipeSales + appSales,
      appOrders: included.length, estimated: included.filter(order => order.estimated).length,
      linked: app.filter(order => order.linked).length, review: app.filter(order => order.reason),
      purchases: cost?.count ?? 0, cost: cost?.paise ?? 0, litres: cost?.litres ?? 0,
    });
    cursor.setUTCMonth(cursor.getUTCMonth() + 1);
  }
  return rows;
}
