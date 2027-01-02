import { timingSafeEqual } from "node:crypto";
import getDatabase from "@/database/connectToMongoDB";
import { syncDailyInvoices } from "@/lib/swipe-daily.mjs";

export const runtime = "nodejs";
export const maxDuration = 60;

export async function GET(request) {
  const secret = process.env.CRON_SECRET;
  if (!secret) return Response.json({ error: "Scheduler not configured" }, { status: 503 });
  const expected = Buffer.from("Bearer " + secret);
  const actual = Buffer.from(request.headers.get("authorization") || "");
  if (actual.length !== expected.length || !timingSafeEqual(actual, expected)) {
    return Response.json({ error: "Unauthorized" }, { status: 401 });
  }
  try {
    const result = await syncDailyInvoices(await getDatabase());
    return Response.json(result, { status: result.error ? 503 : 200, headers: { "Cache-Control": "no-store" } });
  } catch {
    return Response.json({ error: "Daily sync unavailable" }, { status: 503 });
  }
}
