import { createHmac } from "node:crypto";
import { ObjectId } from "mongodb";
import { POST as webhook } from "@/app/api/swipe/webhook/route";
import getDatabase from "@/database/connectToMongoDB";
import { buildDocument, readDocument } from "./swipe-documents";
import { processJob, pollInvoices } from "./swipe-sync";
import { createCustomerOrder } from "./customer-order-write";
import { withCustomerTransaction } from "./customer-transaction.mjs";

jest.mock("@/database/connectToMongoDB", () => ({ __esModule: true, default: jest.fn() }));
jest.mock("next/server", () => ({ ...jest.requireActual("next/server"), after: jest.fn() }));

const original = process.env;
const realFetch = global.fetch;
const customer = { _id: new ObjectId(), customerName: "Sample", customerNumber: "9876543210" };
const order = { customerId: customer._id, customerName: "Sample", date: "2026-12-16",
  items: [{ product: "Milk", quantity: 2, ratePerUnit: 50, totalAmount: 105 }],
  gstType: "exclusive", totalAmount: 105 };
const invoice = {
  ...buildDocument({ ...order, gstRate: 5, _id: new ObjectId() }, customer, { sequence: 1, type: "invoice" }),
  reference: "", serial_number: "S-1", hash_id: "abc123", amount_paid: 55, total_amount: 105,
};

function fixture() {
  const rows = { customers: [{ ...customer }] };
  function match(record, query) {
    return Object.entries(query).every(([key, value]) => {
      if (key === "$or") return value.some(filter => match(record, filter));
      if (value?.$exists) return key in record;
      return String(record[key]) === String(value);
    });
  }
  const db = {
    client: { startSession: () => ({ withTransaction: callback => callback(), endSession: jest.fn() }) },
    collection(name) {
      const list = rows[name] ||= [];
      return {
        findOne: async filter => {
          const row = list.find(item => match(item, filter));
          return row ? { ...row } : null;
        },
        find(filter) {
          const cursor = { limit: () => cursor, toArray: async () => list.filter(row => match(row, filter)) };
          return cursor;
        },
        async bulkWrite(ops) {
          for (const { updateOne: op } of ops) await this.updateOne(op.filter, op.update, { upsert: op.upsert });
        },
        async insertOne(row) { row._id ||= new ObjectId(); list.push(row); return { insertedId: row._id }; },
        async updateOne(filter, patch, options) {
          let row = list.find(item => match(item, filter));
          if (!row && options?.upsert) {
            row = { ...filter, ...patch.$setOnInsert };
            list.push(row);
          }
          if (!row) return;
          Object.assign(row, patch.$set);
          for (const [key, amount] of Object.entries(patch.$inc || {})) row[key] = (row[key] || 0) + amount;
          for (const [key, value] of Object.entries(patch.$push || {})) (row[key] ||= []).push(value);
        },
        async replaceOne(filter, value) { await this.updateOne(filter, { $set: value }, { upsert: true }); },
      };
    },
  };
  getDatabase.mockResolvedValue(db);
  return { rows, db };
}

beforeEach(() => {
  process.env = { ...original, SWIPE_SYNC_MODE: "full", SWIPE_SYNC_ENABLED: "true", SWIPE_API_TOKEN: "fake",
    SWIPE_WEBHOOK_SECRET: "test", SWIPE_DEDUCT_STOCK: "false", SWIPE_OUTBOUND_TYPE: "invoice" };
  global.fetch = jest.fn();
  jest.clearAllMocks();
});
afterEach(() => { process.env = original; global.fetch = realFetch; });

function event(type = "invoice", secret = "test", message = "Document Created") {
  const body = JSON.stringify({ event_type: "document", data: { message, document_type: type, hash_id: "abc123" } });
  return new Request("https://example.test/api/swipe/webhook", { method: "POST", body,
    headers: { "x-signature": createHmac("sha256", secret).update(body).digest("hex") } });
}

test("rejects forged events and ignores non-sales and edits", async () => {
  expect((await webhook(event("invoice", "bad"))).status).toBe(401);
  expect((await webhook(event("purchase"))).status).toBe(200);
  expect((await webhook(event("invoice", "test", "Document Updated"))).status).toBe(200);
  expect(getDatabase).not.toHaveBeenCalled();
});

test.each(["invoice", "sales_order"])("duplicate %s deliveries create one order without re-export", async type => {
  const { rows, db } = fixture();
  expect((await webhook(event(type))).status).toBe(200);
  expect((await webhook(event(type))).status).toBe(200);
  expect(rows.swipe_jobs).toHaveLength(1);
  const job = Object.assign(rows.swipe_jobs[0], { state: "running", claim: "lease", attempts: 1 });
  global.fetch.mockImplementation(async () => Response.json({ success: true, data: { invoice_details: { ...invoice, document_type: type } } }));
  const copy = { ...job };
  await processJob(db, copy);
  await processJob(db, copy);
  expect(job.state).toBe("done");
  expect(rows.orders).toHaveLength(1);
  expect(rows.swipe_jobs).toHaveLength(1);
  expect(rows.total_orders[0]).toMatchObject({ paidAmount: 55, dueAmount: 50 });
  expect(rows.totalOrdersLedger[0].payments).toHaveLength(1);
  expect(rows.stock_ledger).toBeUndefined();
});

test("an app bill retries with the same serial and its webhook cannot duplicate the order", async () => {
  const { rows, db } = fixture();
  await withCustomerTransaction(db, scoped => createCustomerOrder(scoped, order));
  const job = Object.assign(rows.swipe_jobs[0], { state: "running", claim: "lease", attempts: 1 });
  global.fetch.mockRejectedValueOnce(new Error("network")).mockResolvedValueOnce(Response.json({
    success: true, data: { hash_id: "abc123", serial_number: "MD1" },
  }));
  await processJob(db, { ...job });
  expect(job.state).toBe("queued");
  job.state = "running";
  await processJob(db, { ...job });
  expect(job.state).toBe("done");
  expect(global.fetch.mock.calls[0][1].body).toEqual(global.fetch.mock.calls[1][1].body);
  const payload = JSON.parse(global.fetch.mock.calls[0][1].body);
  expect(payload.items[0]).toMatchObject({ unit_price: 50, price_with_tax: 52.5, total_amount: 105 });
  expect(rows.orders[0].invoiceNumber).toBe("MD1");
  await webhook(event());
  const inbound = Object.assign(rows.swipe_jobs[1], { state: "running", claim: "lease" });
  global.fetch.mockResolvedValueOnce(Response.json({ success: true, data: { invoice_details: {
    ...invoice, reference: payload.reference, serial_number: "MD1",
  } } }));
  await processJob(db, { ...inbound });
  expect(inbound.echo).toBe(true);
  expect(rows.orders).toHaveLength(1);
});

test("inconsistent totals and unknown products are held for review", () => {
  const job = { type: "invoice", hash: invoice.hash_id };
  expect(() => readDocument({ ...invoice, total_amount: 110 }, job)).toThrow("totals");
  expect(() => readDocument({ ...invoice, items: [{ name: "Unknown" }] }, job)).toThrow("product");
});

test("disabled sync leaves the existing order flow local", async () => {
  const { rows, db } = fixture();
  delete process.env.SWIPE_SYNC_ENABLED;
  await withCustomerTransaction(db, scoped => createCustomerOrder(scoped, order));
  expect(rows.swipe_jobs).toBeUndefined();
  expect((await webhook(event())).status).toBe(503);
});

test("first paginated scan skips history, subsequent scans share webhook keys and ignore cancellations", async () => {
  const { db, rows } = fixture();
  const old = Array.from({ length: 100 }, (_, i) => ({ hash_id: "old" + i }));
  const respond = (transactions, total_records = transactions.length) =>
    global.fetch.mockResolvedValueOnce(Response.json({ success: true, data: { transactions, total_records } }));
  respond(old, 101);
  respond([{ hash_id: "last" }], 101);
  expect(await pollInvoices(db, "2026-12-26")).toBe(true);
  expect(await pollInvoices(db, "2026-12-26")).toBe(false);
  expect(global.fetch.mock.calls[1][0]).toContain("page=2");
  expect(rows.swipe_jobs.filter(j => j.state === "baseline")).toHaveLength(101);
  const list = [old[0], { hash_id: "abc123" }, { hash_id: "void", payment_status: "cancelled" }];
  respond(list);
  respond(list);
  await pollInvoices(db, "2026-12-27");
  await webhook(event());
  await pollInvoices(db, "2026-12-27");
  expect(global.fetch.mock.calls[2][0]).toContain("start_date=25-12-2026");
  expect(rows.swipe_jobs.filter(j => j.state === "queued").map(j => j.hash)).toEqual(["abc123"]);
  expect(rows.orders).toBeUndefined();
});

test("token-only mode exports app orders but refuses unsigned webhook access", async () => {
  delete process.env.SWIPE_WEBHOOK_SECRET;
  const { db, rows } = fixture();
  await withCustomerTransaction(db, scoped => createCustomerOrder(scoped, order));
  expect(rows.swipe_jobs[0].type).toBe("invoice");
  expect((await webhook(event())).status).toBe(503);
});

test("catalog labels map to local products and mismatched units require review", () => {
  const job = { type: "invoice", hash: invoice.hash_id };
  const entry = { ...invoice.items[0], id: "external", name: "Butter (Unsalted)", unit: "KGS" };
  expect(readDocument({ ...invoice, items: [entry] }, job).items[0].product).toBe("Butter");
  expect(() => readDocument({ ...invoice, items: [{ ...entry, unit: "LTR" }] }, job)).toThrow("unit");
});

describe("linked order edit sync", () => {
  beforeEach(() => { process.env.SWIPE_EDITS_ENABLED = "true"; });
  async function linked() {
    const { rows, db } = fixture();
    const initial = { ...order, gstType: "inclusive", totalAmount: 380,
      items: [{ product: "Soft Paneer", quantity: 1, ratePerUnit: 380, totalAmount: 380 }] };
    await withCustomerTransaction(db, scoped => createCustomerOrder(scoped, initial, {
      swipeHash: "abc123", swipeType: "invoice", swipeSerial: "MD1", gstRate: 0,
    }));
    const local = rows.orders[0];
    const doc = { ...buildDocument(local, customer, { type: "invoice", sequence: 1 }),
      serial_number: "MD1", hash_id: "abc123", total_amount: 380, amount_paid: 0, payment_status: "pending" };
    const { snapshot } = require("./swipe-edits");
    const job = { _id: "edit:abc123", orderId: local._id, state: "running", claim: "test",
      type: "invoice", hash: "abc123", serial: "MD1", base: snapshot(local), attempts: 1 };
    rows.swipe_jobs = [job];
    return { db, rows, job, doc, local };
  }
  function reply(doc) {
    global.fetch.mockResolvedValueOnce(Response.json({ success: true, data: { invoice_details: doc } }));
  }
  function change(doc, qty) {
    return { ...doc, total_amount: 380 * qty,
      items: [{ ...doc.items[0], quantity: qty, total_amount: 380 * qty, net_amount: 380 * qty }] };
  }
  test("Swipe quantity edit updates balances once, preserves zero GST and never creates another order", async () => {
    const { db, rows, job, doc } = await linked();
    reply(change(doc, 3));
    await processJob(db, { ...job });
    expect(job.state).toBe("done");
    expect(rows.orders).toHaveLength(1);
    expect(rows.orders[0]).toMatchObject({ gstRate: 0, totalAmount: 1140 });
    expect(rows.total_orders[0].dueAmount).toBe(1140);
    expect(rows.swipe_edit_history).toHaveLength(1);
    expect(rows.stock_ledger).toBeUndefined();
    job.state = "running";
    reply(change(doc, 3));
    await processJob(db, { ...job });
    expect(rows.swipe_edit_history).toHaveLength(1);
    expect(rows.total_orders[0].dueAmount).toBe(1140);
  });
  test("app edit uses the existing hash and reads back before confirming", async () => {
    const { db, job, doc, local } = await linked();
    local.items[0].quantity = 2;
    local.items[0].totalAmount = local.totalAmount = 760;
    reply(doc);
    global.fetch.mockResolvedValueOnce(Response.json({ success: true, data: {} }));
    reply(change(doc, 2));
    await processJob(db, { ...job });
    expect(job.error).toBeNull();
    expect(job.state).toBe("done");
    expect(global.fetch.mock.calls.map(call => call[1].method)).toEqual(["GET", "PUT", "GET"]);
    expect(global.fetch.mock.calls[1][0]).toMatch(/doc\/abc123$/);
    expect(JSON.parse(global.fetch.mock.calls[1][1].body).items[0]).toMatchObject({ quantity: 2, tax_rate: 0 });
  });
  test("competing edits and paid invoices never overwrite either record", async () => {
    const { db, job, doc, local } = await linked();
    local.items[0].quantity = 2;
    local.items[0].totalAmount = local.totalAmount = 760;
    reply(change(doc, 3));
    await processJob(db, { ...job });
    expect(job.error).toBe("Conflicting edits");
    expect(job.conflict.remote.total).toBe(1140);
    job.state = "running";
    job.decision = "app";
    reply(change(doc, 4));
    await processJob(db, { ...job });
    expect(job.error).toBe("Conflicting edits");
    expect(job.conflict.remote.total).toBe(1520);
    expect(job.decision).toBeNull();
    job.state = "running";
    reply({ ...doc, amount_paid: 50 });
    await processJob(db, { ...job });
    expect(job.error).toBe("Paid bill needs review");
    expect(local.totalAmount).toBe(760);
    expect(global.fetch).toHaveBeenCalledTimes(3);
  });
});
