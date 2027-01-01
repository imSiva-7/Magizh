import { getProcurementStore } from "../../../../lib/supplier-procurements.mjs";

// Keep decimal precision until each month's totals are expressed in paise.
function monthly(store, match, amount, volume) {
  const decimal = field => ({ $toDecimal: { $ifNull: [field, "missing"] } });
  return store.aggregate([
    { $match: match },
    { $group: {
      _id: { $substrBytes: ["$date", 0, 7] },
      count: { $sum: 1 },
      amount: { $sum: decimal(amount) },
      ...(volume && { litres: { $sum: decimal(volume) } }),
    } },
    { $project: {
      count: 1,
      paise: { $toDouble: { $round: [{ $multiply: ["$amount", 100] }, 0] } },
      ...(volume && { litres: { $toDouble: "$litres" } }),
    } },
  ]).toArray();
}

export async function loadComparison(db) {
  const batch = await db.collection("swipe_history_batches").findOne(
    { verifiedAt: { $exists: true } }, { sort: { to: -1, verifiedAt: -1 } }
  );
  if (!batch) return [];
  const date = { $gte: batch.from, $lte: batch.to };
  const [sales, costs] = await Promise.all([
    monthly(db.collection("swipe_history"), {
      batch: batch._id, date, type: "invoice",
      "raw.payment_status": { $nin: ["cancelled", "canceled"] },
    }, "$raw.net_amount"),
    monthly(getProcurementStore(db), { date }, "$totalAmount", "$milkQuantity"),
  ]);

  const rows = [];
  const cursor = new Date(batch.from.slice(0, 7) + "-01T00:00:00Z");
  while (cursor.toISOString().slice(0, 10) <= batch.to) {
    const month = cursor.toISOString().slice(0, 7);
    const invoice = sales.find(row => row._id === month);
    const cost = costs.find(row => row._id === month);
    rows.push({
      month, invoices: invoice?.count ?? 0, sales: invoice?.paise ?? 0,
      purchases: cost?.count ?? 0, cost: cost?.paise ?? 0, litres: cost?.litres ?? 0,
    });
    cursor.setUTCMonth(cursor.getUTCMonth() + 1);
  }
  return rows;
}
