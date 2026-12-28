import test from "node:test";
import assert from "node:assert/strict";
import { ObjectId } from "mongodb";
import { checkSwipe, hasOrderFields } from "./swipe-check.mjs";

test("order checks reject missing customers and inconsistent totals", () => {
  const order = {
    customerId: new ObjectId(), customerName: "Example", gstRate: 5, gstType: "inclusive",
    items: [{ product: "Milk", quantity: 2, ratePerUnit: 50, totalAmount: 100 }],
    totalAmount: 100,
  };
  assert.equal(hasOrderFields(order), true);
  assert.equal(hasOrderFields({ ...order, customerId: null }), false);
  assert.equal(hasOrderFields({ ...order, totalAmount: 99 }), false);
});

test("only explicit sales orders with IDs count as confirmed", async () => {
  const result = await checkSwipe("test", "2026-12-16", async (url, options) => {
    assert.equal(options.method, "GET");
    assert.equal(options.redirect, "error");
    assert.equal(url.searchParams.get("start_date"), "16-12-2026");
    assert.equal(url.searchParams.get("document_type"), "sales_order");
    return Response.json({ success: true, data: { transactions: [
      { hash_id: "a" }, { hash_id: "b", document_type: "invoice" },
      { hash_id: "c", document_type: "sales_order" },
    ] } });
  });
  assert.equal(result.confirmedSalesOrders, 1);
});

test("authentication failures do not expose the response body or retry", async () => {
  const result = await checkSwipe("test", "2026-12-16", async () =>
    Response.json({ message: "private" }, { status: 401 }));
  assert.deepEqual(result, { status: "Sales order lookup failed", http: 401 });
});
