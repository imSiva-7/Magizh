import getDatabase from "@/database/connectToMongoDB";
import { documentTypes, signedEvent, validHash } from "@/lib/swipe-documents";
import { swipeEnabled, incomingJob } from "@/lib/swipe-queue";
import { scheduleSwipe } from "@/lib/swipe-sync";
import { editsEnabled, scheduleChecks } from "@/lib/swipe-edits";

export const runtime = "nodejs";
export const maxDuration = 45;

export async function POST(request) {
  if (!swipeEnabled() || !process.env.SWIPE_WEBHOOK_SECRET) return new Response(null, { status: 503 });
  const raw = Buffer.from(await request.arrayBuffer());
  if (!signedEvent(raw, request.headers.get("x-signature"), process.env.SWIPE_WEBHOOK_SECRET)) {
    return new Response(null, { status: 401 });
  }
  let event;
  try { event = JSON.parse(raw.toString("utf8")); }
  catch { return new Response(null, { status: 400 }); }
  const data = event?.data;
  if (event?.event_type !== "document" || !documentTypes.includes(data?.document_type)) return new Response(null, { status: 200 });
  const message = String(data.message).trim().toLowerCase();
  const edited = editsEnabled() && ["document updated", "document edited", "document modified"].includes(message);
  if (message !== "document created" && !edited) return new Response(null, { status: 200 });
  if (!validHash(data.hash_id)) return new Response(null, { status: 400 });
  const db = await getDatabase();
  if (edited) {
    await scheduleChecks(db, data.hash_id);
    scheduleSwipe(db);
    return new Response(null, { status: 200 });
  }
  const { filter, update } = incomingJob(data.document_type, data.hash_id, data.serial_number);
  await db.collection("swipe_jobs").updateOne(filter, update, { upsert: true });
  scheduleSwipe(db);
  return new Response(null, { status: 200 });
}
