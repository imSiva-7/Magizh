import { dailyStatus, eveningDate, syncDailyInvoices } from "./swipe-daily.mjs";


const original = process.env;
beforeEach(() => { process.env = { ...original, SWIPE_API_TOKEN: "test", SWIPE_SYNC_ENABLED: "false" }; });
afterEach(() => { process.env = original; });

function fixture(used = 0) {
  const usage = { used };
  const state = { through: "2026-01-01" };
  const isUsage = f => f._id.startsWith("swipeCalls:");
  const settings = {
    findOne: async f => isUsage(f) ? usage : state,
    findOneAndUpdate: async (f, change) => {
      if (state.attempted >= change.$set.attempted) return null;
      Object.assign(state, change.$set);
      return state;
    },
    updateOne: async (f, change) => {
      if (change.$inc) {
        if (usage.used >= f.used.$lt || usage.exhausted) return { modifiedCount: 0 };
        usage.used++;
      }
      Object.assign(isUsage(f) ? usage : state, change.$set);
      return { modifiedCount: 1, matchedCount: 1 };
    },
  };
  const invoices = new Map();
  const db = {
    client: { startSession: () => ({ withTransaction: fn => fn(), endSession: jest.fn() }) },
    collection: name => ({
      settings, swipe_history_batches: { findOne: async () => null, updateOne: jest.fn() },
      swipe_history: { bulkWrite: async writes => {
        const before = invoices.size;
        for (const { updateOne } of writes) invoices.set(updateOne.filter._id, updateOne.update.$set);
        return { upsertedCount: invoices.size - before };
      } },
    })[name],
  };
  return { db, invoices, usage, state };
}
const row = { hash_id: "abc", document_date: "02-01-2026", total_amount: 105, net_amount: 100 };
const page = (rows, total = rows.length) => Response.json({ success: true, data: { transactions: rows, total_records: total } });
const through = "2026-01-02";

test("midnight delay uses the previous India evening", () => {
  expect(eveningDate(Date.parse("2026-01-02T19:10:00Z"))).toBe(through);
});

test("reserves once, prevents simultaneous imports and updates overlapping dates without duplicates", async () => {
  const { db, invoices } = fixture(22);
  const request = jest.fn().mockResolvedValueOnce(page([row])).mockResolvedValueOnce(page([{ ...row, net_amount: 99 }]));
  await Promise.all([1, 2].map(() => syncDailyInvoices(db, { through, request })));
  expect(request).toHaveBeenCalledTimes(1);
  expect(request.mock.calls[0][0]).toContain("num_records=100");
  expect(await dailyStatus(db)).toMatchObject({ remaining: 77, through });
  const next = await syncDailyInvoices(db, { through: "2026-01-03", request });
  expect(next.added).toBe(0);
  expect(invoices.size).toBe(1);
  expect(invoices.get("invoice:abc").raw.net_amount).toBe(99);
});

test("monthly cap stops the next page without publishing partial results", async () => {
  const { db, invoices, state } = fixture(89);
  const rows = Array.from({ length: 100 }, (_, i) => ({ ...row, hash_id: String(i) }));
  const request = jest.fn().mockResolvedValueOnce(page(rows, 101));
  expect(await syncDailyInvoices(db, { through, request })).toHaveProperty("error");
  expect(request).toHaveBeenCalledTimes(1);
  expect(state.through).toBe("2026-01-01");
  expect(invoices.size).toBe(0);
  expect((await dailyStatus(db)).remaining).toBe(10);
});

test("failed requests consume a call and provider exhaustion overrides the estimate", async () => {
  const { db, usage } = fixture();
  const request = jest.fn().mockResolvedValue(Response.json({ success: false, error_code: "MONTHLY_LIMIT_EXCEEDED" }));
  await syncDailyInvoices(db, { through, request });
  expect(usage.used).toBe(1);
  expect((await dailyStatus(db)).remaining).toBe(0);
});

test("keeps separate monthly budgets", async () => {
  const settings = { findOne: jest.fn() };
  await dailyStatus({ collection: () => settings }, "2026-02-01");
  expect(settings.findOne).toHaveBeenCalledWith({ _id: "swipeCalls:2026-02" });
});

test("does not publish incomplete or duplicate lists", async () => {
  const { db, invoices } = fixture();
  const request = jest.fn().mockResolvedValueOnce(page([row, row]));
  expect(await syncDailyInvoices(db, { through, request })).toHaveProperty("error");
  expect(invoices.size).toBe(0);
});
