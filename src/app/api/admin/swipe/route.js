import { requireAdmin } from "@/lib/mutation-auth";
import getDatabase from "@/database/connectToMongoDB";
import { swipeEnabled } from "@/lib/swipe-queue";
import { drainSwipe } from "@/lib/swipe-sync";
import { editsEnabled } from "@/lib/swipe-edits";

export const maxDuration = 45;

export async function GET() {
  const denied = await requireAdmin();
  if (denied) return denied;
  if (!swipeEnabled()) return Response.json({ enabled: false });
  const db = await getDatabase();
  const jobs = db.collection("swipe_jobs");
  const pending = await jobs.countDocuments({ state: { $in: ["queued", "running"] } });
  const review = await jobs.countDocuments({ state: "review" });
  const scan = await db.collection("settings").findOne({ _id: "swipeInvoiceScan" });
  const recent = await jobs.find({ echo: { $ne: true }, state: { $ne: "baseline" } }, {
    projection: { state: 1, type: 1, serial: 1, sequence: 1, error: 1, orderId: 1 },
  }).sort({ createdAt: -1 }).limit(10).toArray();
  const issues = await jobs.find({ state: "review" }).sort({ createdAt: 1 }).limit(20).toArray();
  return Response.json({ enabled: true, edits: editsEnabled(), pending, review, recent, issues, scan });
}

export async function POST(request) {
  const denied = await requireAdmin();
  if (denied) return denied;
  if (!swipeEnabled()) return new Response(null, { status: 503 });
  const db = await getDatabase();
  const body = await request.json().catch(() => null);
  if (!body || typeof body.id !== "string") return new Response(null, { status: 400 });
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
  await drainSwipe(db, 15000, !body.id);
  return Response.json({ success: true });
}
