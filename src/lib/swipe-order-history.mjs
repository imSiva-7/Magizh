import { activeOrders, invoiceFilter, latestSalesBatch, reconcile } from "./swipe-reconcile.mjs";

const cents = value => Math.round(Number(value) * 100);

export async function combinedHistory(db, start, end) {
  const batch = await latestSalesBatch(db);
  const covered = batch && (!end || end >= batch.from) && (!start || start <= batch.to);
  const date = { ...(start && { $gte: start }), ...(end && { $lte: end }) };
  const store = db.collection("orders");
  // Match over the same coverage as the sales report before filtering. Narrowing
  // to a single day must not change the evidence for customer aliases.
  const [local, documents, candidates] = await Promise.all([
    store.find({ ...activeOrders, ...((start || end) && { date }) }, { projection: {
      customerId: 1, customerName: 1, date: 1, totalAmount: 1, paymentStatus: 1, items: 1,
      comment: 1, swipeSerial: 1, swipeType: 1, invoiceNumber: 1, source: 1, swipeHash: 1, swipeReference: 1,
    } }).sort({ date: -1, createdAt: -1 }).toArray(),
    covered ? db.collection("swipe_history").find(invoiceFilter(batch), { projection: {
      date: 1, "raw.hash_id": 1, "raw.customer.name": 1, "raw.customer.id": 1, "raw.serial_number": 1,
      "raw.reference": 1, "raw.total_amount": 1, "raw.amount_paid": 1, "raw.payment_status": 1,
    } }).toArray() : [],
    covered ? store.find({ ...activeOrders, date: { $gte: batch.from, $lte: batch.to } }, { projection: {
      date: 1, customerId: 1, customerName: 1, totalAmount: 1, gstRate: 1, source: 1,
      swipeHash: 1, swipeSerial: 1, swipeReference: 1, swipePartyId: 1, invoiceNumber: 1,
    } }).sort({ date: 1, _id: 1 }).toArray() : [],
  ]);
  const invoices = new Map();
  for (const { date, raw } of documents) {
    invoices.set(raw.hash_id, { hash: raw.hash_id, date, name: raw.customer?.name, party: raw.customer?.id,
      total: raw.total_amount, serial: raw.serial_number, reference: raw.reference,
      paid: raw.amount_paid, status: raw.payment_status });
  }

  const decisions = new Map(reconcile([...invoices.values()], candidates).map(row => [row.id, row]));
  const orders = [], links = new Map();
  let held = 0;
  for (const order of local) {
    const decision = decisions.get(String(order._id));
    if (decision?.matchedHash) {
      links.set(decision.matchedHash, order);
    } else if (decision?.reason && invoices.size) {
      held++;
    } else {
      orders.push(order);
    }
  }
  for (const invoice of invoices.values()) {
    if ((start && invoice.date < start) || (end && invoice.date > end)) continue;
    const linked = links.get(invoice.hash);
    const amount = cents(invoice.total);
    const paid = invoice.status === "paid" ? amount : Math.max(0, Math.min(amount, cents(invoice.paid || 0)));
    orders.push({
      _id: linked?._id ?? "swipe:" + invoice.hash, date: invoice.date,
      customerName: invoice.name || linked?.customerName || "Unnamed customer",
      customerId: linked?.customerId, source: "swipe", swipeType: "invoice",
      swipeSerial: invoice.serial, invoiceNumber: invoice.serial,
      summaryOnly: true, linked: Boolean(linked), items: [], totalAmount: amount / 100,
      paidAmount: paid / 100, paymentStatus: paid === amount ? "Paid" : paid ? "Partially paid" : "Due",
    });
  }
  orders.sort((a, b) => b.date.localeCompare(a.date));
  let total = 0, paid = 0;
  for (const order of orders) {
    total += cents(order.totalAmount);
    paid += cents(order.paidAmount ?? (order.paymentStatus === "Paid" ? order.totalAmount : 0));
  }
  return { orders, held, through: batch?.to, summary: { orderCount: orders.length, totalAmount: total / 100,
    paidAmount: paid / 100, dueAmount: (total - paid) / 100 } };
}
