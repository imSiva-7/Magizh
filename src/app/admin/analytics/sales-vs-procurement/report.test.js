import { renderToStaticMarkup } from "react-dom/server";
import { getInitialSession } from "@/lib/server-session";
import getDatabase from "@/database/connectToMongoDB";
import { getProcurementStore } from "@/lib/supplier-procurements.mjs";
import SalesComparison from "./page";
import { loadComparison } from "./report.mjs";

jest.mock("@/lib/server-session", () => ({ getInitialSession: jest.fn() }));
jest.mock("@/database/connectToMongoDB", () => ({ __esModule: true, default: jest.fn() }));
jest.mock("@/lib/supplier-procurements.mjs", () => ({ getProcurementStore: jest.fn() }));
jest.mock("next/navigation", () => ({ redirect: path => { throw new Error(path); } }));

beforeEach(() => jest.clearAllMocks());

test.each(["employee", "dev", undefined])("blocks %s before querying the database", async role => {
  getInitialSession.mockResolvedValue({ user: { role } });
  await expect(SalesComparison()).rejects.toThrow("/unauthorized");
  expect(getDatabase).not.toHaveBeenCalled();
});

test("no verified batch does not imply zero sales", async () => {
  const db = { collection: () => ({ findOne: async () => null }) };
  expect(await loadComparison(db)).toEqual([]);
  expect(getProcurementStore).not.toHaveBeenCalled();
});

test("adds only unmatched orders to saved invoices and retains months with missing entries", async () => {
  const batch = { _id: "swipeDailyInvoices", base: "saved", from: "2026-11-01", to: "2027-01-31" };
  const store = rows => ({ aggregate: jest.fn(() => ({ toArray: async () => rows })) });
  const invoices = store([{ _id: "2026-11", count: 1, paise: 12345,
    documents: [{ date: "2026-11-01", hash: "h", total: 123.45 }] }]);
  const orders = { find: jest.fn(() => ({ sort: () => ({ toArray: async () => [
    { _id: "1", date: "2026-11-01", swipeHash: "h", totalAmount: 123.45 },
    { _id: "2", date: "2026-11-02", totalAmount: 1.05, customerName: "Store" },
  ] }) })) };
  const costs = store([{ _id: "2027-01", count: 1, paise: 13000, litres: 3.5 }]);
  const db = { collection: name => ({
    settings: { findOne: async ({ _id }) => _id.startsWith("swipeCalls:") ? { used: 23 } : null },
    swipe_history_batches: { findOne: async () => batch }, swipe_history: invoices, orders,
  })[name] };
  getInitialSession.mockResolvedValue({ user: { role: "admin" } });
  getDatabase.mockResolvedValue(db);
  getProcurementStore.mockReturnValue(costs);
  const html = renderToStaticMarkup(await SalesComparison());
  expect(html).toContain("77 of 100 API calls left");
  expect(html).toContain("Dec 2026");
  expect(html).toContain("-₹5.55");
  expect(html).toContain("₹124.45");
  const link = html.match(/href="(data:text\/csv[^"]+)"/)[1];
  expect(decodeURIComponent(link)).toContain("2027-01,0,0.00,1,3.5,130.00,-130.00");
  const pipeline = invoices.aggregate.mock.calls[0][0];
  const date = { $gte: batch.from, $lte: batch.to };
  expect(orders.find.mock.calls[0][0].date).toEqual(date);
  expect(pipeline[0].$match).toMatchObject({ type: "invoice", batch: { $in: ["saved", "swipeDailyInvoices"] }, date,
    "raw.payment_status": { $nin: expect.arrayContaining(["cancelled"]) } });
  expect(JSON.stringify(pipeline)).toContain("$raw.net_amount");
  expect(costs.aggregate.mock.calls[0][0][0]).toEqual({ $match: { date } });
});
