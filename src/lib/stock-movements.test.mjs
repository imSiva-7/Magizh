import test from "node:test";
import assert from "node:assert/strict";
import { applyStockMovement } from "./stock-movements.mjs";

test("the first movement creates balances from zero and empty batches skip storage", async () => {
  const writes = [];
  const db = { collection: name => ({
    findOne: async () => null,
    insertMany: async entries => writes.push([name, entries]),
    updateOne: async (filter, update, options) => {
      const { updatedAt, ...balances } = update.$set;
      assert.ok(updatedAt instanceof Date);
      writes.push([name, filter, balances, options]);
    },
  }) };
  await applyStockMovement(null, [], {});
  const entries = [{ quantity: 5 }, { quantity: 2 }];
  await applyStockMovement(db, entries, { milk: 5, butter: 2 });
  assert.deepEqual(writes, [
    ["stock_ledger", entries],
    ["stock_balance", { _id: "current" }, { milk: 5, butter: 2 }, { upsert: true }],
  ]);
});

test("stock writes round to four decimals and invalid deltas cause no writes", async () => {
  const writes = [];
  const db = { collection: name => ({
    findOne: async () => ({ milk: 1 }),
    insertMany: async rows => writes.push([name, rows]),
    updateOne: async (_, update) => writes.push([name, update.$set.milk]),
  }) };
  await applyStockMovement(db, [{ quantity: 0.12346 }], { milk: 0.12346 });
  assert.deepEqual(writes, [
    ["stock_ledger", [{ quantity: 0.1235 }]],
    ["stock_balance", 1.1235],
  ]);
  await assert.rejects(applyStockMovement(db, [{ quantity: 1 }], { milk: NaN }), /invalid quantity/);
  await assert.rejects(
    applyStockMovement(db, [{ quantity: 1 }], { milk: Number.MAX_VALUE }),
    /invalid quantity/,
  );
  assert.equal(writes.length, 2);
  await assert.rejects(
    applyStockMovement(db, [{ quantity: 1 }, { quantity: "invalid" }], { milk: 1 }),
    /invalid quantity/,
  );
  assert.equal(writes.length, 2);
});
