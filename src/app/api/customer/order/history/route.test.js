import { GET } from "./route";
import { getServerSession } from "next-auth";
import clientPromise from "@/lib/mongodb";
import { customerDaily } from "@/lib/customer-charts";

jest.mock("next-auth", () => ({ getServerSession: jest.fn() }));
jest.mock("@/app/api/auth/[...nextauth]/route", () => ({ authOptions: {} }));
jest.mock("@/lib/mongodb", () => ({ __esModule: true, default: Promise.resolve({ db: jest.fn() }) }));

test("combined history is restricted to admins", async () => {
  getServerSession.mockResolvedValue({ user: { role: "dev" } });
  expect((await GET({ url: "http://localhost/?includeSwipe=true" })).status).toBe(403);
});

test("combined history counts linked invoices once, withholds possible overlaps and splits partial payments", async () => {
  getServerSession.mockResolvedValue({ user: { role: "admin" } });
  const date = "2027-01-02";
  const orders = [
    { _id: "1", date, swipeHash: "hash", customerId: "a", totalAmount: 150 },
    { _id: "2", date, customerName: "Shop", totalAmount: 350, paymentStatus: "Paid" },
    { _id: "3", date, customerName: "Check", totalAmount: 120 },
  ];
  const invoice = { date, raw: { customer: { name: "Supplier Cafe", phone_number: "private" },
    hash_id: "hash", serial_number: "INV-1", total_amount: 150, amount_paid: 50, payment_status: "partially paid" } };
  const second = { date, raw: { hash_id: "new", serial_number: "INV-2", total_amount: 120, payment_status: "pending" } };
  const find = jest.fn(() => ({ toArray: async () => [invoice, second, second] }));
  (await clientPromise).db.mockReturnValue({ collection: name => ({
    orders: { find: () => ({ sort: () => ({ toArray: async () => orders }) }) },
    swipe_history_batches: { findOne: async () => ({ _id: "daily", base: "archive", from: "2026-07-01", to: date }) },
    swipe_history: { find },
  })[name] });
  const response = await GET({ url: "http://localhost/?includeSwipe=true&startDate=" + date });
  const body = await response.json();
  expect(find.mock.calls[0][0]).toMatchObject({ batch: { $in: ["archive", "daily"] }, type: "invoice",
    "raw.payment_status": { $nin: expect.arrayContaining(["cancelled"]) } });
  expect(body.summary).toEqual({ orderCount: 3, totalAmount: 620, paidAmount: 400, dueAmount: 220 });
  expect(body.held).toBe(1);
  expect(body.orders.find(x => x.linked)).toMatchObject({ _id: "1", swipeSerial: "INV-1", summaryOnly: true });
  expect(JSON.stringify(body)).not.toContain("private");
  expect(customerDaily(body.orders)).toEqual([{ date, orders: 3, amount: 620, paid: 400, due: 220 }]);
});

test.each(["dev", "admin"])("%s receives order records, only admins receive the summary", async role => {
  getServerSession.mockResolvedValue({ user: { role } });
  const orders = [{ _id: "order-1", totalAmount: 100 }];
  const summary = { totalAmount: 100, orderCount: 1 };
  (await clientPromise).db.mockReturnValue({ collection: () => ({ aggregate: () => ({ toArray: async () => [{ orders, summary: [summary] }] }) }) });
  const response = await GET({ url: "http://localhost/api/customer/order/history" });
  expect(response.status).toBe(200);
  const data = await response.json();
  expect(data.orders).toEqual(orders);
  expect(data.summary).toEqual(role === "admin" ? summary : undefined);
});

test("employees cannot read order history", async () => {
  const client = await clientPromise;
  client.db.mockClear();
  getServerSession.mockResolvedValue({ user: { role: "employee" } });
  expect((await GET({ url: "http://localhost/api/customer/order/history" })).status).toBe(403);
  expect(client.db).not.toHaveBeenCalled();
});

test("anonymous callers cannot read order history", async () => {
  getServerSession.mockResolvedValue(null);
  expect((await GET({ url: "http://localhost/api/customer/order/history" })).status).toBe(401);
});
