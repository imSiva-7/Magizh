import { requireAdmin } from "@/lib/mutation-auth";
import getDatabase from "@/database/connectToMongoDB";
import { swipeEnabled, enqueueOrder } from "@/lib/swipe-queue";
import { ObjectId } from "mongodb";
import { withCustomerTransaction } from "@/lib/customer-transaction.mjs";
import { drainSwipe } from "@/lib/swipe-sync";
import { dailyStatus } from "@/lib/swipe-daily.mjs";
import { editsEnabled } from "@/lib/swipe-edits";

export const maxDuration = 45;

export async function GET() {
  const denied = await requireAdmin();
  if (denied) return denied;
  if (!swipeEnabled()) return Response.json({
    enabled: false, daily: await dailyStatus(await getDatabase()),
  }, { headers: { "Cache-Control": "no-store" } });
  const db = await getDatabase();
  const jobs = db.collection("swipe_jobs");
  const pending = await jobs.countDocuments({ state: { $in: ["queued", "running"] } });
  const review = await jobs.countDocuments({ state: "review" });
  const scan = await db.collection("settings").findOne({ _id: "swipeInvoiceScan" });
  const recent = await jobs.find({ echo: { $ne: true }, state: { $ne: "baseline" } }, {
    projection: { state: 1, type: 1, serial: 1, sequence: 1, error: 1, orderId: 1 },
  }).sort({ createdAt: -1 }).limit(10).toArray();
  const issues = await jobs.find({ state: "review" }).sort({ createdAt: 1 }).limit(20).toArray();
  const unsent = await db.collection("orders").aggregate([
    { $sort: { createdAt: -1 } }, { $limit: 20 },
    { $match: { swipeHash: null, swipeSerial: null, source: { $ne: "swipe" } } },
    { $set: { jobId: { $concat: ["out:", { $toString: "$_id" }] } } },
    { $lookup: { from: "swipe_jobs", localField: "jobId", foreignField: "_id", as: "jobs" } },
    { $match: { "jobs.0": { $exists: false } } },
    { $project: { date: 1, customerName: 1, totalAmount: 1 } },
  ]).toArray();
  return Response.json({ enabled: true, edits: editsEnabled(), pending, review, recent, issues, scan, unsent });
}

export async function POST(request) {
  const denied = await requireAdmin();
  if (denied) return denied;
  if (!swipeEnabled()) return new Response(null, { status: 503 });
  const db = await getDatabase();
  const body = await request.json().catch(() => null);
  if (!body || typeof body.id !== "string") return new Response(null, { status: 400 });
  if (body.orderId !== undefined) {
    if (body.id || typeof body.orderId !== "string" || !ObjectId.isValid(body.orderId)) return new Response(null, { status: 400 });
    const orderId = new ObjectId(body.orderId);
    const queued = await withCustomerTransaction(db, async tx => {
      const order = await tx.collection("orders").findOne({ _id: orderId });
      if (!order || order.swipeHash || order.swipeSerial || order.source === "swipe" ||
          order.totalAmount !== body.total || await tx.collection("swipe_jobs").findOne({ _id: "out:" + orderId })) return false;
      await enqueueOrder(tx, orderId, "invoice");
      return true;
    });
    if (!queued) return new Response(null, { status: 409 });
  }
  if (body.id) {
    const filter = { _id: body.id, state: "review" };
    if (body.decision) {
      if (!editsEnabled() || !body.id.startsWith("edit:") || !["app","swipe"].includes(body.decision) ||
          !Number.isFinite(Date.parse(body.version))) return new Response(null, { status: 400 });
      filter.updatedAt = new Date(body.version);
      filter.error = "Conflicting edits";
    }
    const result = await db.collection("swipe_jobs").updateOne(filter,
      { $set: { state: "queued", readyAt: new Date(), attempts: 0, error: null, decision: body.decision || null } });
    if (!result.matchedCount) return new Response(null, { status: 409 });
  }
  await drainSwipe(db, 15000, !body.id && !body.orderId);
  return Response.json({ success: true });
}
