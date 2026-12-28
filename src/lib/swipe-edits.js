import { isDeepStrictEqual as same } from "node:util";
import { withCustomerTransaction } from "@/lib/customer-transaction.mjs";
import { updateOrder } from "@/lib/customer-order-write";
import { buildDocument, readDocument, Review, validHash } from "@/lib/swipe-documents";
import { swipeEnabled } from "@/lib/swipe-queue";

export const editsEnabled = () => swipeEnabled() && process.env.SWIPE_EDITS_ENABLED === "true";

export function snapshot(order) {
  return {
    date: order.date, gstRate: order.gstRate, total: Math.round(order.totalAmount * 100) / 100,
    items: Array.from(order.items, item => ({
      product: item.product, quantity: item.quantity, amount: Math.round(item.totalAmount * 100) / 100,
      rate: Number((item.ratePerUnit * (order.gstType === "exclusive" ? 1 + order.gstRate / 100 : 1)).toFixed(6)),
    })),
  };
}

function editJob(order) {
  return { _id: "edit:" + order.swipeHash, orderId: order._id, hash: order.swipeHash,
    type: order.swipeType, serial: order.swipeSerial, createdAt: new Date() };
}

export async function queueLocalEdit(db, old, updated) {
  const before = snapshot(old), local = snapshot(updated);
  if (same(before, local)) return;
  const jobs = db.collection("swipe_jobs");
  const job = editJob(old);
  const prior = await jobs.findOne({ _id: job._id });
  const base = prior?.base || old.swipeBase || before;
  await jobs.updateOne({ _id: job._id }, {
    $setOnInsert: job,
    $set: { base, state: "queued", readyAt: new Date(), attempts: 0, error: null, decision: null },
  }, { upsert: true });
  await db.collection("swipe_edit_history").insertOne({
    orderId: old._id, source: "app", before, after: local, at: new Date(),
  });
}

// Rotate through linked documents, including older invoices outside the list window.
export async function scheduleChecks(db, hash) {
  const filter = hash ? { swipeHash: hash } : { swipeHash: { $exists: true } };
  const orders = await db.collection("orders").find(filter).sort({ swipeCheckedAt: 1, _id: 1 }).limit(3).toArray();
  for (const order of orders) {
    const job = editJob(order);
    const jobs = db.collection("swipe_jobs");
    await jobs.updateOne({ _id: job._id }, { $setOnInsert: { ...job, state: "done", base: order.swipeBase || null } }, { upsert: true });
    await jobs.updateOne({ _id: job._id, state: "done" }, { $set: { state: "queued", readyAt: new Date(), attempts: 0 } });
    await db.collection("orders").updateOne({ _id: order._id }, { $set: { swipeCheckedAt: new Date() } });
  }
}

export function direction(job, local, remote) {
  if (same(local, remote)) return "equal";
  if (job.decision) {
    return same(local, job.conflict?.local) && same(remote, job.conflict?.remote) ? job.decision : "conflict";
  }
  if (same(remote, job.base)) return "app";
  if (same(local, job.base)) return "swipe";
  return "conflict";
}

export function editPayload(order, doc, job) {
  const fresh = buildDocument(order, { customerName: order.customerName, _id: order.customerId }, job);
  if (order.source === "swipe" || Object.hasOwn(order, "swipeReference") ||
      doc.total_discount || doc.ewaybill?.ewaybill_number || doc.document_custom_headers?.length ||
      doc.is_created_by_recurring || doc.items.some(i => i.discount_amount || i.discount_percent) ||
      !doc.party.id || !doc.reference || doc.reference !== "Magizh-" + order._id) {
    throw new Review("Review document details in Swipe before editing");
  }
  const remote = readDocument(doc, job);
  if (remote.items.length !== order.items.length || remote.items.some((item, i) => item.product !== order.items[i].product)) {
    throw new Review("Product changes require review");
  }
  const items = fresh.items.map((line, i) => ({ ...doc.items[i], ...line, id: doc.items[i].id, name: doc.items[i].name }));
  return {
    document_type: job.type, document_date: fresh.document_date, party: doc.party, items,
    reference: doc.reference, notes: doc.notes, terms: doc.terms, round_off: false,
    ...(doc.due_date && { due_date: doc.due_date }),
  };
}

export async function syncEdit(db, job, filter, request) {
  if (!editsEnabled() || !validHash(job.hash)) throw new Review("Edit sync is disabled or the link is invalid");
  const orders = db.collection("orders");
  const order = await orders.findOne({ _id: job.orderId, swipeHash: job.hash });
  if (!order) throw new Review("Linked order is missing");
  const path = "/" + job.hash;
  const fetchDoc = async () => {
    const doc = (await request(path))?.invoice_details;
    const data = readDocument(doc, job);
    if (doc.serial_number !== job.serial || !doc.party.id ||
        ![String(order.customerId), order.swipePartyId].includes(String(doc.party.id))) {
      throw new Review("Check the customer or bill number");
    }
    if (data.paid || doc.payments?.length || order.paymentStatus === "Paid") throw new Review("Paid bill needs review");
    return { doc, data };
  };
  const { doc, data } = await fetchDoc();
  const local = snapshot(order), remote = snapshot(data);
  const action = direction(job, local, remote);
  if (action === "conflict") {
    await db.collection("swipe_jobs").updateOne(filter, { $set: {
      state: "review", error: "Conflicting edits", conflict: { local, remote },
      imported: order.source === "swipe" || Object.hasOwn(order, "swipeReference"), decision: null, updatedAt: new Date(),
    } });
    return;
  }
  if (action === "app") {
    const payload = editPayload(order, doc, job);
    await new Promise(resolve => setTimeout(resolve, 1100));
    if (!await db.collection("swipe_jobs").findOne(filter)) return;
    await request(path, payload, "PUT");
    await new Promise(resolve => setTimeout(resolve, 1100));
    if (!same(snapshot((await fetchDoc()).data), local)) throw new Review("Swipe edit could not be verified");
  }
  await withCustomerTransaction(db, async tx => {
    const jobs = tx.collection("swipe_jobs");
    if (!await jobs.findOne(filter)) return;
    const current = await tx.collection("orders").findOne({ _id: order._id, swipeHash: job.hash });
    if (!current || !same(snapshot(current), local) || current.paymentStatus === "Paid") throw new Review("Order changed during sync");
    if (action === "swipe") {
      const result = await updateOrder(tx, current, data, true);
      if (result.status >= 400) throw new Review("Check Swipe quantities or app stock");
      await tx.collection("swipe_edit_history").insertOne({
        orderId: order._id, source: "swipe", before: local, after: remote, at: new Date(),
      });
    }
    const base = action === "app" ? local : remote;
    await jobs.updateOne(filter, { $set: { base, state: "done", error: null, decision: null, conflict: null, updatedAt: new Date() } });
  });
}
