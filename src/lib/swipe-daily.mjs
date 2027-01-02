import { randomUUID } from "node:crypto";
import { getTodayDate } from "./india-date.mjs";

const limit = 100;
const stopAt = 90;
const stateId = "swipeDailyInvoices";
const usageId = date => "swipeCalls:" + date.slice(0, 7);
const addDays = (date, n) => new Date(Date.parse(date) + n * 86400000).toISOString().slice(0, 10);
const reverse = date => date.split("-").reverse().join("-");
const sleep = ms => new Promise(resolve => setTimeout(resolve, ms));

export async function dailyStatus(db, date = getTodayDate()) {
  const settings = db.collection("settings");
  const [usage, state] = await Promise.all([
    settings.findOne({ _id: usageId(date) }),
    settings.findOne({ _id: stateId }),
  ]);
  const used = usage?.used ?? 0;
  return {
    month: date.slice(0, 7), used, limit, stopAt,
    remaining: usage?.exhausted ? 0 : Math.max(0, limit - used),
    through: state?.through ?? null, lastSuccess: state?.lastSuccess ?? null,
    issue: state?.issue ?? null, configured: Boolean(process.env.SWIPE_API_TOKEN?.trim()),
    cronConfigured: Boolean(process.env.CRON_SECRET),
  };
}

// Reserve before fetch, including requests whose response never reaches us.
async function reserve(settings, date) {
  const _id = usageId(date);
  await settings.updateOne({ _id }, { $setOnInsert: { used: 0 } }, { upsert: true });
  const reserved = await settings.updateOne(
    { _id, used: { $lt: stopAt }, exhausted: { $ne: true } },
    { $inc: { used: 1 }, $set: { lastAttempt: new Date() } }
  );
  return reserved.modifiedCount === 1;
}

class SyncIssue extends Error {}

async function readInvoices(settings, token, from, to, request) {
  const records = new Map();
  let total;
  const deadline = Date.now() + 40000;
  for (let page = 1; ; page++) {
    if (page > 1) await sleep(1100);
    if (Date.now() >= deadline) throw new SyncIssue("Invoice scan timed out");
    const query = new URLSearchParams({ document_type: "invoice", start_date: reverse(from),
      end_date: reverse(to), num_records: "100", page: String(page) });
    const today = getTodayDate();
    if (!await reserve(settings, today)) throw new SyncIssue("Monthly sync budget reached");
    const response = await request("https://app.getswipe.in/api/partner/v2/doc/list?" + query, {
      method: "GET", headers: { Authorization: "Bearer " + token }, redirect: "error",
      cache: "no-store", signal: AbortSignal.timeout(10000),
    });
    const body = await response.json();
    if (body?.error_code === "MONTHLY_LIMIT_EXCEEDED") {
      await settings.updateOne({ _id: usageId(today) }, { $set: { exhausted: true } });
      throw new SyncIssue("Swipe monthly limit reached");
    }
    if (body?.error_code === "DAILY_LIMIT_EXCEEDED") throw new SyncIssue("Swipe daily limit reached");
    if (!response.ok || body?.success !== true) throw new SyncIssue("Swipe rejected the invoice request");
    const rows = body.data?.transactions;
    total ??= body.data?.total_records;
    if (!Number.isSafeInteger(total) || total < 0 || total !== body.data?.total_records ||
        !Array.isArray(rows) || rows.length !== Math.min(100, total - (page - 1) * 100)) {
      throw new SyncIssue("Incomplete invoice list");
    }
    for (const raw of rows) {
      const date = getTodayDate(reverse(String(raw?.document_date)));
      if (!date || date < from || date > to || typeof raw.hash_id !== "string" ||
          !/^[a-zA-Z0-9_-]{1,100}$/.test(raw.hash_id) ||
          (raw.document_type && raw.document_type !== "invoice") ||
          ![raw.net_amount, raw.total_amount].every(value => value != null &&
            String(value).trim() && Number.isFinite(Number(value)))) throw new SyncIssue("Invalid invoice data");
      const id = "invoice:" + raw.hash_id;
      if (records.has(id)) throw new SyncIssue("Duplicate invoice in Swipe response");
      records.set(id, { date, raw });
    }
    if (records.size === total) return records;
  }
}

// A delayed 23:55 run after midnight still belongs to the previous evening.
export function eveningDate(now = Date.now()) {
  return getTodayDate(new Date(now - 12 * 3600000));
}

export async function syncDailyInvoices(db, { through = eveningDate(), request = fetch } = {}) {
  if (process.env.SWIPE_SYNC_MODE === "full" && process.env.SWIPE_SYNC_ENABLED === "true") return { skipped: true };
  const token = process.env.SWIPE_API_TOKEN?.trim();
  if (!token) return { error: "Swipe API token missing" };
  if (!through || getTodayDate(through) !== through || through > getTodayDate()) throw new Error("Invalid sync date");
  const settings = db.collection("settings");
  const key = { _id: stateId };
  const claim = randomUUID();
  const now = new Date();
  await settings.updateOne(key, { $setOnInsert: { until: new Date(0) } }, { upsert: true });
  const state = await settings.findOneAndUpdate({
    ...key, until: { $lte: now }, $or: [{ attempted: { $lt: through } }, { attempted: { $exists: false } }],
  }, { $set: { claim, attempted: through, until: new Date(now.getTime() + 120000) } },
  { returnDocument: "after" });
  if (!state) return { skipped: true };

  try {
    const batches = db.collection("swipe_history_batches");
    const previous = await batches.findOne({ verifiedAt: { $exists: true } }, { sort: { to: -1, verifiedAt: -1 } });
    // Overlap the previous scan so late invoices near midnight are picked up.
    const start = state.through || (previous ? addDays(previous.to, 1) : addDays(through, -1));
    const from = start > through ? through : start;
    const records = await readInvoices(settings, token, from, through, request);
    const verifiedAt = new Date();
    const session = db.client.startSession();
    let added = 0;
    try {
      await session.withTransaction(async () => {
        const writes = Array.from(records, ([_id, { date, raw }]) => ({ updateOne: {
          filter: { _id }, upsert: true, update: {
            $set: { date, raw, type: "invoice", syncedAt: verifiedAt },
            $setOnInsert: { batch: stateId, importedAt: verifiedAt },
          },
        } }));
        if (writes.length) {
          const result = await db.collection("swipe_history").bulkWrite(writes, { session });
          added = result.upsertedCount;
        }
        await batches.updateOne(key, { $set: {
          base: previous?._id ?? null, to: through, lastSuccess: verifiedAt,
          source: "Swipe daily invoice summaries", itemDetails: false,
        }, $setOnInsert: { from: previous?.from || from }
        }, { session, upsert: true });
        const updated = await settings.updateOne({ ...key, claim }, { $set: {
          through, lastSuccess: verifiedAt, issue: null, until: new Date(0),
        } }, { session });
        if (!updated.matchedCount) throw new Error("Sync lease lost");
      });
    } finally { await session.endSession(); }
    return { from, through, received: records.size, added };
  } catch (error) {
    const issue = error instanceof SyncIssue ? error.message : "Invoice sync failed";
    await settings.updateOne({ ...key, claim }, { $set: { issue, until: new Date(0) } });
    return { error: issue };
  }
}
