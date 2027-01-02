import { reconcile } from "@/lib/swipe-reconcile.mjs";

const invoice = { date: "2026-12-01", hash: "abc", serial: "MD-5", reference: "Magizh-42", total: 105, name: "A. Dairy" };
const order = { _id: "1", date: "2026-12-01", customerName: "Other", totalAmount: 210 };

test.each([{ source: "swipe" }, { swipeHash: "abc" }, { _id: "42" }, { invoiceNumber: "md-5" }, { swipeSerial: "MD-5" }])(
  "excludes direct links even if dates or totals changed: %p", fields => {
    const [result] = reconcile([invoice], [{ ...order, date: "2026-12-15", ...fields }]);
    expect(result.linked).toBe(true);
    expect(result.net).toBeUndefined();
  }
);

test.each([{ totalAmount: 104.5 }, { customerName: "A Dairy" }, { swipeHash: "missing" },
  { totalAmount: 105, customerName: "A Dairy", date: "2026-12-02" }])(
  "withholds ambiguous records: %p", fields => {
    const [result] = reconcile([invoice], [{ ...order, ...fields }]);
    expect(result.reason).toBeTruthy();
    expect(result.net).toBeUndefined();
  }
);

test("counts a repeated app entry once while retaining other customers and zero GST", () => {
  const result = reconcile([invoice], [order, { ...order, _id: "2" },
    { ...order, _id: "3", customerName: "Market", gstRate: 0 },
    { ...order, _id: "4", date: "2026-12-05", gstRate: 5, gstType: "exclusive" }]);
  expect(result.map(row => row.net)).toEqual([20000, undefined, 21000, 20000]);
  expect(result[0].estimated).toBe(true);
  expect(result[1].reason).toMatch(/Repeated/);
});

test("distinct recurring amounts identify a possible alias without linking accounts", () => {
  const docs = [1, 2, 3, 4].map(i => ({ ...invoice, date: "2026-12-0" + i, total: 100 * i }));
  const orders = docs.map((doc, i) => ({ ...order, date: doc.date, totalAmount: i === 3 ? 500 : doc.total }));
  expect(reconcile(docs, orders)[3].reason).toMatch(/similar customer/);
  expect(reconcile(docs, orders.slice(1))[2].net).toBeDefined();
});
