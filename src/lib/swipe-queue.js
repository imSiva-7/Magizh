import { documentTypes } from "@/lib/swipe-documents";

export function swipeEnabled() {
  // A legacy enable flag alone must not start per-order calls in daily mode.
  return process.env.SWIPE_SYNC_MODE === "full" && process.env.SWIPE_SYNC_ENABLED === "true" && Boolean(process.env.SWIPE_API_TOKEN);
}

export function incomingJob(type, hash, serial, baseline = false) {
  const now = new Date();
  return { filter: { _id: "in:" + hash }, upsert: true,
    update: { $setOnInsert: { state: baseline ? "baseline" : "queued", type, hash,
      serial: String(serial || ""), createdAt: now, readyAt: now },
    },
  };
}

// Run in the order transaction. A stable number makes a retry safe even
// when Swipe accepted the first request but its response was lost.
export async function enqueueOrder(db, orderId, requestedType) {
  const type = requestedType || process.env.SWIPE_OUTBOUND_TYPE || "invoice";
  if (!documentTypes.includes(type)) throw new Error("Invalid Swipe document type");
  const key = { _id: "swipeSerial" };
  await db.collection("settings").updateOne(key, { $inc: { value: 1 } }, { upsert: true });
  const { value } = await db.collection("settings").findOne(key);
  const now = new Date();
  await db.collection("swipe_jobs").insertOne({
    _id: "out:" + orderId, orderId, type, sequence: value, state: "queued", readyAt: now, createdAt: now,
  });
}
