import { customerAccountTrends, orderCardTrends } from "./history-card-trends";

test("receipt counts follow chart dates across customers and include sales-only days", () => {
  const trends = orderCardTrends([
    { salesDaily: [{ date: "2026-10-02", totalOrders: 1 }], receiptsDaily: [
      { date: "2026-10-03", receiptCount: "2" },
      { date: "2026-10-01", receiptCount: 1 },
    ] },
    { receiptsDaily: [{ date: "2026-10-03", receiptCount: 3 }] },
  ]);
  expect(trends.receiptCount).toEqual([
    { date: "2026-10-01", value: 1 },
    { date: "2026-10-02", value: 0 },
    { date: "2026-10-03", value: 5 },
  ]);
});

test("account graphs use signed receipts and preserve opening balances instead of treating Paid orders as receipts", () => {
  const trends = customerAccountTrends([
    { date: "2026-10-15", totalAmount: 200, paymentStatus: "Paid" },
    { date: "2026-10-16", totalAmount: 100, paymentStatus: "Paid" },
  ], [
    { date: "2026-10-15T04:00:00Z", amount: 80 },
    { date: "2026-10-16T04:00:00Z", amount: -20 },
  ], { totalAmount: 400, totalOrders: 3, paidAmount: 90 });
  expect(trends.received.map(row => row.value)).toEqual([110, 90]);
  expect(trends.due.map(row => row.value)).toEqual([190, 310]);
  expect(trends.sales.at(-1).value).toBe(400);
  expect(trends.orders.at(-1).value).toBe(3);
});

test("receipt dates use India days and unavailable receipts do not fabricate payment graphs", () => {
  const trends = customerAccountTrends([], [{ date: "2026-10-15T20:00:00Z", amount: 0.25 }], { totalAmount: 0, totalOrders: 0, paidAmount: 0.25 });
  expect(trends.received).toEqual([{ date: "2026-10-16", value: 0.25 }]);
  expect(trends.due[0].value).toBe(-0.25);
  const unavailable = customerAccountTrends([{ date: "2026-10-16", totalAmount: 100 }], null, { totalAmount: 100, totalOrders: 1 });
  expect(unavailable.orders).toHaveLength(1);
  expect(unavailable.received).toEqual([]);
  expect(unavailable.due).toEqual([]);
});

test("date-only receipts remain on their recorded India calendar day", () => {
  const trends = customerAccountTrends([], [{ date: "2026-10-16", amount: 5 }], {
    totalAmount: 0, totalOrders: 0, paidAmount: 5,
  });
  expect(trends.received).toEqual([{ date: "2026-10-16", value: 5 }]);
});

test("receipt charts skip missing and impossible dates and interpret local timestamps in India", () => {
  const trends = customerAccountTrends([], [
    { amount: 1 },
    { date: "2026-02-30", amount: 2 },
    { date: "2026-03-03T23:30:00", amount: 5 },
  ], { paidAmount: 8 });
  expect(trends.received).toEqual([{ date: "2026-03-03", value: 8 }]);
});
