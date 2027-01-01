import test from "node:test";
import assert from "node:assert/strict";
import {
  paymentPeriodRange,
  paymentCardTrends,
  combinePaymentPeriod,
  sumPaymentPeriod,
  matchesPeriodActivity,
} from "./customer-payment-period.mjs";

test("global and unidentified rows cannot double count orders or receipts", () => {
  const ids = ["global", null, "shop"];
  const result = combinePaymentPeriod(
    ids.map(_id => ({ _id, totalOrders: 2, totalAmount: 100 })),
    ids.map(_id => ({ _id, receiptCount: 1, receivedAmount: 30 })),
  );
  assert.deepEqual(result.customers.map(row => row.customerId), ["shop"]);
  assert.deepEqual(result.overall, {
    totalOrders: 2, totalAmount: 100, receiptCount: 1, receivedAmount: 30, netChange: 70,
  });
});

test("receipt-only days show signed corrections in chronological order", () => {
  const trends = paymentCardTrends([{ receiptsDaily: [
    { date: "2026-12-03", receivedAmount: -2.15 },
    { date: "2026-12-01", receivedAmount: 7.25 },
  ] }]);
  assert.deepEqual(trends.netChange, [
    { date: "2026-12-01", value: -7.25 },
    { date: "2026-12-03", value: 2.15 },
  ]);
  assert.deepEqual(trends.totalOrders.map(point => point.value), [0, 0]);
});

test("payment charts keep leap days and omit nonexistent dates", () => {
  const trends = paymentCardTrends([{
    salesDaily: [{ date: "2026-02-29", totalAmount: 10 }],
    receiptsDaily: [{ date: "2024-02-29", receivedAmount: 4 }],
  }]);
  assert.deepEqual(trends.netChange, [{ date: "2024-02-29", value: -4 }]);
});

test("period and daily counts add numeric strings as numbers", () => {
  const date = "2026-10-15";
  const customers = [
    { totalOrders: "2", receiptCount: "1", salesDaily: [{ date, totalOrders: "2" }] },
    { totalOrders: 3, receiptCount: 2, salesDaily: [{ date, totalOrders: 3 }] },
  ];
  const totals = sumPaymentPeriod(customers);
  assert.equal(totals.totalOrders, 5);
  assert.equal(totals.receiptCount, 3);
  assert.deepEqual(paymentCardTrends(customers).totalOrders, [{ date, value: 5 }]);
});

test("one-sided receipt ranges preserve India midnight across calendar boundaries", () => {
  assert.deepEqual(paymentPeriodRange("2024-02-29", null).receiptMatch, {
    __paymentDate: { $gte: new Date("2024-02-28T18:30:00Z") },
  });
  assert.deepEqual(paymentPeriodRange(null, "2026-12-31").receiptMatch, {
    __paymentDate: { $lt: new Date("2026-12-31T18:30:00Z") },
  });
});

test("payment-date bounds include the full selected day in India", () => {
  const { orderMatch, receiptMatch } = paymentPeriodRange(
    "2026-10-15",
    "2026-10-15",
  );
  assert.deepEqual(orderMatch, {
    date: { $gte: "2026-10-15", $lte: "2026-10-15" },
  });
  assert.equal(
    receiptMatch.__paymentDate.$gte.toISOString(),
    "2026-10-14T18:30:00.000Z",
  );
  assert.equal(
    receiptMatch.__paymentDate.$lt.toISOString(),
    "2026-10-15T18:30:00.000Z",
  );
});
test("invalid dates and reversed ranges are rejected; open-ended ranges work", () => {
  assert.throws(() => paymentPeriodRange("2026-02-30", null));
  assert.throws(() => paymentPeriodRange("2026-10-16", "2026-10-01"));
  assert.deepEqual(paymentPeriodRange(null, null), {
    orderMatch: {},
    receiptMatch: {},
  });
  assert.ok(
    paymentPeriodRange(null, "2026-10-16").receiptMatch.__paymentDate.$lt,
  );
});
test("period activity merges sales and actual receipts without using order payment status or lifetime balances", () => {
  const result = combinePaymentPeriod(
    [{ _id: "a", totalOrders: 2, totalAmount: 1000 }],
    [
      { _id: "a", receiptCount: 2, receivedAmount: 250 },
      { _id: "b", receiptCount: 1, receivedAmount: 400 },
    ],
  );
  assert.deepEqual(result.overall, {
    totalOrders: 2,
    receiptCount: 3,
    totalAmount: 1000,
    receivedAmount: 650,
    netChange: 350,
  });
  assert.equal(
    result.customers.find((row) => row.customerId === "b").netChange,
    -400,
  );
  assert.equal(
    result.customers.find((row) => row.customerId === "b").totalOrders,
    0,
  );
});
test("signed corrections and searched subsets retain exact cent totals", () => {
  const { customers } = combinePaymentPeriod(
    [{ _id: "a", totalOrders: 1, totalAmount: 0.3 }],
    [
      { _id: "a", receiptCount: 1, receivedAmount: 0.1 },
      { _id: "a", receiptCount: 1, receivedAmount: -0.05 },
      { _id: "b", receiptCount: 1, receivedAmount: 100 },
    ],
  );
  assert.deepEqual(
    sumPaymentPeriod(customers.filter((row) => row.customerId === "a")),
    {
      totalOrders: 1,
      receiptCount: 2,
      totalAmount: 0.3,
      receivedAmount: 0.05,
      netChange: 0.25,
    },
  );
});
test("text zero counts do not create activity or hide sales-only accounts", () => {
  const empty = { totalOrders: "0", receiptCount: "0" };
  assert.equal(matchesPeriodActivity(empty, ""), false);
  const sales = { totalOrders: "2", receiptCount: "0" };
  assert.equal(matchesPeriodActivity(sales, "sales-only"), true);
  assert.equal(matchesPeriodActivity(sales, "receipts"), false);
});

test("activity filters include receipt-only and correction-only customers and omit empty accounts", () => {
  assert.equal(
    matchesPeriodActivity(
      { totalOrders: 0, receiptCount: 1, netChange: -500 },
      "receipts",
    ),
    true,
  );
  assert.equal(
    matchesPeriodActivity(
      { totalOrders: 0, receiptCount: 1, netChange: 100 },
      "increase",
    ),
    true,
  );
  assert.equal(
    matchesPeriodActivity(
      { totalOrders: 1, receiptCount: 0, netChange: 500 },
      "sales-only",
    ),
    true,
  );
  assert.equal(
    matchesPeriodActivity({ totalOrders: 0, receiptCount: 0 }, ""),
    false,
  );
});
