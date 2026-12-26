import { ObjectId } from "mongodb";
import getDatabase from "@/database/connectToMongoDB";
import { getProcurementStore } from "@/lib/supplier-procurements.mjs";
import { DELETE as deleteCustomer, GET as getCustomers } from "@/app/api/customer/route";
import { DELETE as deleteSupplier, GET as getSuppliers } from "@/app/api/supplier/route";

jest.mock("@/database/connectToMongoDB", () => ({ __esModule: true, default: jest.fn() }));
jest.mock("@/lib/mutation-auth", () => ({ requireAdmin: jest.fn() }));
jest.mock("@/lib/supplier-procurements.mjs", () => ({ getProcurementStore: jest.fn() }));

const parties = Array.from({ length: 4 }, () => ({ _id: new ObjectId() }));
const cursor = (rows) => ({ sort: () => cursor(rows), toArray: async () => rows });
const request = (party) => ({ url: `http://localhost/api/${party}?includeDeleteStatus=true` });

test("customer listing allows deletion with orders but blocks active or paused subscriptions", async () => {
  const subscriptions = jest.fn().mockResolvedValue([parties[1]._id]);
  const collections = {
    customers: { find: () => cursor(parties) },
    orders: { distinct: async () => [parties[0]._id] },
    customer_subscriptions: { distinct: subscriptions },
  };
  getDatabase.mockResolvedValue({ collection: (name) => collections[name] });
  const response = await getCustomers(request("customer"));
  expect(response.status).toBe(200);
  expect((await response.json()).map((party) => party.deleteBlockedReason)).toEqual([
    null, "Customer has active or paused subscriptions", null, null,
  ]);
  expect(subscriptions).toHaveBeenCalledWith("customerId", expect.objectContaining({
    status: { $in: ["active", "paused"] },
  }));
});

test("deleting a customer with orders preserves the orders", async () => {
  const id = parties[0]._id;
  const deleteOne = jest.fn().mockResolvedValue({ deletedCount: 1 });
  const collections = {
    customers: { deleteOne },
    orders: { countDocuments: async () => 1 },
    customer_subscriptions: { countDocuments: async () => 0 },
  };
  const collection = jest.fn(name => collections[name]);
  getDatabase.mockResolvedValue({ collection });
  const response = await deleteCustomer({ url: `http://localhost/api/customer?id=${id}` });
  expect(response.status).toBe(200);
  expect(deleteOne).toHaveBeenCalledWith({ _id: id });
  expect(collection).not.toHaveBeenCalledWith("orders");
});

test("supplier listing allows procurement history but blocks commissions and head supplier links", async () => {
  const collections = {
    suppliers: { find: () => cursor(parties), distinct: async () => [parties[2]._id] },
    head_supplier_entries: { find: () => cursor([{ ...parties[1], entryIds: [new ObjectId()] }, parties[3]]) },
  };
  getDatabase.mockResolvedValue({ collection: (name) => collections[name] });
  getProcurementStore.mockReturnValue({ aggregate: () => cursor([parties[0]]) });
  const response = await getSuppliers(request("supplier"));
  expect(response.status).toBe(200);
  expect((await response.json()).map((party) => party.deleteBlockedReason)).toEqual([
    null, "Supplier has head commission history", "Supplier belongs to a head supplier", null,
  ]);
});

test.each([
  [null, 0, 200],
  [{ entryIds: [new ObjectId()] }, 0, 409],
  [null, 1, 409],
])("supplier with procurements, commissions %j and %i parents returns %i", async (commissions, parents, status) => {
  const _id = parties[0]._id;
  const deleteOne = jest.fn().mockResolvedValue({ deletedCount: 1 });
  const collections = {
    suppliers: { countDocuments: async () => parents, findOne: async () => ({ _id }), deleteOne },
    head_supplier_entries: { findOne: async () => commissions },
  };
  getDatabase.mockResolvedValue({ collection: name => collections[name] });
  getProcurementStore.mockClear().mockReturnValue({ countDocuments: async () => 1 });
  const response = await deleteSupplier({ url: "http://localhost/api/supplier?id=" + _id });
  expect(response.status).toBe(status);
  expect(getProcurementStore).not.toHaveBeenCalled();
  if (status === 200) expect(deleteOne).toHaveBeenCalledWith({ _id });
  else expect(deleteOne).not.toHaveBeenCalled();
});
