import { after } from "next/server";
import { randomUUID } from "node:crypto";
import { withCustomerTransaction } from "@/lib/customer-transaction.mjs";
import { buildDocument, validHash, Review } from "@/lib/swipe-documents";
import { importSale } from "@/lib/swipe-import";
import { swipeEnabled, incomingJob } from "@/lib/swipe-queue";
import { getTodayDate } from "@/lib/india-date.mjs";
import { editsEnabled, scheduleChecks, snapshot, syncEdit } from "@/lib/swipe-edits";

async function request(path, payload, method = payload ? "POST" : "GET") {
  const response = await fetch("https://app.getswipe.in/api/partner/v2/doc" + path, {
    method, redirect: "error", cache: "no-store", signal: AbortSignal.timeout(10000),
    headers: { Authorization: "Bearer " + process.env.SWIPE_API_TOKEN, "Content-Type": "application/json" },
    body: payload ? JSON.stringify(payload) : undefined,
  });
  const body = await response.json().catch(() => null);
  if (response.status === 429 || response.status >= 500) throw new Error("Temporary Swipe error");
  if (!response.ok || !body?.success) {
    const code = /^[A-Z_]{3,70}$/.test(body?.error_code) ? body.error_code : "HTTP " + response.status;
    throw new Review("Swipe rejected request: " + code);
  }
  return body.data;
}

async function sendOrder(db, job) {
  const order = await db.collection("orders").findOne({ _id: job.orderId });
  if (!order) throw new Review("Order was deleted");
  const customer = await db.collection("customers").findOne({ _id: order.customerId });
  const result = await request("", buildDocument(order, customer, job));
  if (!validHash(result?.hash_id)) throw new Review("Check Swipe for missing confirmation");
  return { hash: result.hash_id, serial: result.serial_number || "MD" + job.sequence, base: snapshot(order) };
}

async function linkOrder(db, job, hash, serial) {
  await db.collection("orders").updateOne({ _id: job.orderId }, { $set: {
    swipeType: job.type, swipeHash: hash, swipeSerial: serial,
    ...(job.type === "invoice" && { invoiceNumber: serial }),
  } });
}

async function receiveOrder(db, job, doc) {
  if (!doc || doc.hash_id !== job.hash || doc.document_type !== job.type) throw new Review("Unexpected Swipe document");
  const jobs = db.collection("swipe_jobs");
  const match = /^Magizh-([0-9a-f]{24})$/i.exec(doc?.reference || "");
  const serial = /^MD-?(\d+)$/.exec(doc?.serial_number || "");
  const outbound = await jobs.findOne({ $or: [
    { hash: job.hash, sequence: { $exists: true } },
    ...(match ? [{ _id: "out:" + match[1] }] : []),
    ...(serial ? [{ sequence: Number(serial[1]) }] : []),
  ] });
  if (outbound) {
    if (outbound.type !== job.type || (outbound.hash && outbound.hash !== job.hash)) {
      throw new Review("Check linked Swipe document");
    }
    if (!outbound.hash && (!match || match[1] !== String(outbound.orderId) || Number(serial?.[1]) !== outbound.sequence)) {
      throw new Review("Verify bill number and app reference");
    }
    await linkOrder(db, outbound, job.hash, doc.serial_number || "MD" + outbound.sequence);
    await jobs.updateOne({ _id: outbound._id }, { $set: {
      hash: job.hash, serial: doc.serial_number, state: "done", error: null, updatedAt: new Date(),
    } });
    return { orderId: outbound.orderId, echo: true };
  }
  if (match || serial) throw new Review("Unmatched app reference");
  return importSale(db, doc, job);
}

export async function processJob(database, job) {
  const filter = { _id: job._id, state: "running", claim: job.claim };
  const incoming = job._id.startsWith("in:");
  try {
    if (job._id.startsWith("edit:")) return await syncEdit(database, job, filter, request);
    const data = incoming ? await request("/" + job.hash) : await sendOrder(database, job);
    await withCustomerTransaction(database, async db => {
      const jobs = db.collection("swipe_jobs");
      if (!await jobs.findOne(filter)) return;
      const result = incoming ? await receiveOrder(db, job, data?.invoice_details) : data;
      if (!incoming) {
        await linkOrder(db, job, data.hash, data.serial);
        await db.collection("orders").updateOne({ _id: job.orderId }, { $set: { swipeBase: data.base } });
      }
      await jobs.updateOne(filter, { $set: { ...result, state: "done", updatedAt: new Date(), error: null } });
    });
  } catch (error) {
    const state = error instanceof Review || job.attempts >= 6 ? "review" : "queued";
    await database.collection("swipe_jobs").updateOne(filter, { $set: {
      state, error: error instanceof Review ? error.message : "Temporary sync failure",
      updatedAt: new Date(), readyAt: new Date(Date.now() + 1000 * 2 ** job.attempts),
    } });
  }
}

const pause = () => new Promise(resolve => setTimeout(resolve, 1100));
const dayOffset = (date, days) => new Date(Date.parse(date) + days * 86400000).toISOString().slice(0, 10);
const swipeDate = date => date.split("-").reverse().join("-");

// Store the cursor only after all invoices on a page are durable. Re-reading
// a page after a crash is safe because webhook and polling use the same key.
export async function pollInvoices(db, today = getTodayDate()) {
  const settings = db.collection("settings");
  const key = { _id: "swipeInvoiceScan" };
  const last = await settings.findOne(key);
  const start = last?.start || dayOffset(last?.through || today, -1);
  const end = last?.end || [today, dayOffset(start, 6)].sort()[0];
  const page = last?.page || 1;
  const query = new URLSearchParams({ document_type: "invoice", start_date: swipeDate(start),
    end_date: swipeDate(end), num_records: "100", page: String(page) });
  const data = await request("/list?" + query);
  const rows = data?.transactions;
  if (!Array.isArray(rows) || !Number.isSafeInteger(data.total_records) ||
      rows.some(row => !validHash(row?.hash_id) || (row.document_type && row.document_type !== "invoice"))) {
    throw new Review("Unexpected Swipe invoice list");
  }
  const more = (page - 1) * 100 + rows.length < data.total_records;
  if (more && rows.length !== 100) throw new Review("Incomplete Swipe invoice page");
  const operations = rows.filter(row => row.payment_status !== "cancelled").map(row => ({
    updateOne: incomingJob("invoice", row.hash_id, row.serial_number, !last?.through),
  }));
  if (operations.length) await db.collection("swipe_jobs").bulkWrite(operations);
  const cursor = more ? { start, end, page: page + 1 } : { start: null, end: null, page: 1, through: end };
  await settings.updateOne(key, { $set: { ...cursor, checkedAt: new Date(), error: null } }, { upsert: true });
  return more || end < today;
}

// A single worker per database keeps requests below Swipe's one-per-second limit.
export async function drainSwipe(db, duration = 15000, poll = false) {
  if (!swipeEnabled()) return;
  const locks = db.collection("settings");
  const claim = randomUUID();
  const start = Date.now();
  const lock = { _id: "swipeWorker" };
  try {
    await locks.updateOne({ ...lock, until: { $lte: new Date() } },
      { $set: { claim, until: new Date(start + duration + 30000) } }, { upsert: true });
  } catch (error) {
    if (error.code === 11000) return;
    throw error;
  }
  try {
    const jobs = db.collection("swipe_jobs");
    if (poll) {
      if (editsEnabled()) await scheduleChecks(db);
      try {
        for (let page = 0; page < 3 && Date.now() - start < duration / 2; page++) {
          if (!await pollInvoices(db)) break;
          await pause();
        }
      } catch (error) {
        await locks.updateOne({ _id: "swipeInvoiceScan" }, { $set: {
          error: error instanceof Review ? error.message : "Invoice lookup failed",
        } }, { upsert: true });
      }
      await pause();
    }
    while (Date.now() - start < duration) {
      const job = await jobs.findOneAndUpdate({
        state: { $in: ["queued", "running"] }, readyAt: { $lte: new Date() },
      }, { $set: { state: "running", claim, readyAt: new Date(Date.now() + 90000) }, $inc: { attempts: 1 } },
      { sort: { readyAt: 1 }, returnDocument: "after" });
      if (!job) break;
      await processJob(db, job);
      await pause();
    }
  } finally {
    await locks.updateOne({ ...lock, claim }, { $set: { until: new Date(0) } });
  }
}

export function scheduleSwipe(db, poll = false) {
  if (!swipeEnabled()) return;
  after(async () => {
    try { await drainSwipe(db, 15000, poll); }
    catch { console.error("Swipe queue unavailable"); }
  });
}
