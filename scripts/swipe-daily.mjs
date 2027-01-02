import { MongoClient } from "mongodb";
import { dailyStatus, syncDailyInvoices } from "../src/lib/swipe-daily.mjs";

const client = new MongoClient(process.env.MONGODB_URI, { serverSelectionTimeoutMS: 10000 });
try {
  const db = client.db("production");
  const result = await syncDailyInvoices(db);
  const { remaining, through, issue } = await dailyStatus(db);
  console.log({ ...result, through, remaining, issue });
  if (result.error || issue) process.exitCode = 1;
} catch {
  console.error("Swipe daily sync unavailable. Check the server configuration and database.");
  process.exitCode = 1;
} finally {
  await client.close();
}
