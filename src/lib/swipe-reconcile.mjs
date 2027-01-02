const key = value => String(value ?? "").trim().toLowerCase();
const nameKey = value => key(value).replace(/[^\p{L}\p{N}]/gu, "");
const paise = amount => Math.round(Number(amount) * 100);
const day = date => Date.parse(date) / 86400000;
const sameAmount = (invoice, gross) => Math.abs(invoice.gross - gross) <= 100;

export const activeOrders = {
  status: { $nin: ["cancelled", "canceled", "deleted"] },
  cancelled: { $ne: true }, deleted: { $ne: true },
};

export function latestSalesBatch(db) {
  return db.collection("swipe_history_batches").findOne(
    { $or: [{ verifiedAt: { $exists: true } }, { _id: "swipeDailyInvoices", lastSuccess: { $exists: true } }] },
    { sort: { to: -1, lastSuccess: -1 } }
  );
}

export function invoiceFilter(batch) {
  return {
    batch: batch.base ? { $in: [batch.base, batch._id] } : batch._id,
    date: { $gte: batch.from, $lte: batch.to }, type: "invoice",
    "raw.payment_status": { $nin: ["cancelled", "canceled"] },
  };
}

// These hints can hold an order for review, never merge customer accounts.
function similar(a, b) {
  if (!a || !b) return false;
  if (a === b || (Math.min(a.length, b.length) >= 3 && (a.includes(b) || b.includes(a)))) return true;
  const simplify = s => s.replace(/[aeiouh]/g, "").replace(/(.)\1+/g, "$1");
  return a.length >= 6 && simplify(a) === simplify(b);
}

export function reconcile(invoices, orders) {
  const hashes = new Map(), serials = new Map(), references = new Map();
  const byDay = new Map();
  for (const invoice of invoices) {
    if (invoice.hash) hashes.set(invoice.hash, invoice);
    if (invoice.serial) serials.set(key(invoice.serial), invoice);
    if (invoice.reference) references.set(key(invoice.reference), invoice);
    const date = day(invoice.date);
    if (!byDay.has(date)) byDay.set(date, []);
    byDay.get(date).push({ ...invoice, gross: paise(invoice.total), name: nameKey(invoice.name) });
  }

  // Repeated same-day totals can identify different spellings or trading names.
  const evidence = new Map();
  for (const order of orders) {
    const name = nameKey(order.customerName);
    for (const invoice of byDay.get(day(order.date)) ?? []) {
      if (!name || !invoice.name || !sameAmount(invoice, paise(order.totalAmount))) continue;
      const pair = name + "|" + invoice.name;
      if (!evidence.has(pair)) evidence.set(pair, { dates: new Set(), totals: new Set() });
      evidence.get(pair).dates.add(order.date);
      evidence.get(pair).totals.add(invoice.gross);
    }
  }

  const seen = new Set();
  return orders.map(order => {
    const id = String(order._id);
    const name = nameKey(order.customerName);
    const gross = paise(order.totalAmount);
    const rate = Number(order.gstRate ?? 5);
    const base = { date: order.date, id };
    const hold = (reason, candidate) => ({
      ...base, reason, candidate: String(candidate ?? ""), customer: String(order.customerName ?? ""), gross,
    });
    const match = hashes.get(order.swipeHash) || references.get("magizh-" + key(id)) ||
      references.get(key(id)) || serials.get(key(order.swipeSerial)) || serials.get(key(order.invoiceNumber));
    if (order.source === "swipe" || match) {
      return { ...base, linked: true, matchedHash: match?.hash };
    }
    if (order.swipeHash || order.swipeSerial || order.swipeReference != null) return hold("Swipe link outside saved invoices");
    if (!Number.isSafeInteger(gross) || gross <= 0 || !Number.isFinite(rate) || rate < 0 || rate > 100) {
      return hold("Check amount or GST rate");
    }

    const date = day(order.date);
    for (const offset of [0, -1, 1]) {
      for (const invoice of byDay.get(date + offset) ?? []) {
        const history = evidence.get(name + "|" + invoice.name);
        const sameCustomer = (order.customerId && String(order.customerId) === String(invoice.party)) ||
          (order.swipePartyId && String(order.swipePartyId) === String(invoice.party)) ||
          similar(name, invoice.name) || (history?.dates.size >= 3 && history.totals.size >= 3);
        const amount = sameAmount(invoice, gross);
        if (offset === 0 && amount) return hold("Same date and amount (within ₹1)", invoice.serial);
        if (offset === 0 && sameCustomer) return hold("Same date and similar customer", invoice.serial);
        if (amount && sameCustomer) return hold("Similar customer and amount one day apart", invoice.serial);
      }
    }

    const fingerprint = [order.date, order.customerId || name, gross].join("|");
    if (seen.has(fingerprint)) return hold("Repeated app customer, date and amount");
    seen.add(fingerprint);
    // Both inclusive and exclusive order forms store the final GST-inclusive total.
    return { ...base, net: Math.round(gross * 100 / (100 + rate)), estimated: order.gstRate == null };
  });
}
