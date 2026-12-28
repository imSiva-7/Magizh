import { ObjectId } from "mongodb";
import { snapshot } from "@/lib/swipe-edits";
import { createCustomerOrder } from "@/lib/customer-order-write";
import { paymentBalance } from "@/lib/customer-payments.mjs";
import { saveReceipt } from "@/lib/customer-receipt";
import { PAYMENT_LIMIT } from "@/lib/record-limits.mjs";
import { readDocument, Review } from "@/lib/swipe-documents";

async function customerFor(db, party) {
  const customers = db.collection("customers");
  const id = String(party.id ?? "").trim();
  const mapped = id && id !== "-1" && id !== "0";
  const phone = String(party.phone_number || "").trim().replace(/^(?:\+91|91)(?=\d{10}$)/, "");
  const gst = String(party.gstin || "").trim().toUpperCase();
  const name = party.name.trim();
  const keys = [];
  if (mapped) keys.push({ swipePartyId: id });
  if (/^[a-f0-9]{24}$/i.test(id)) keys.push({ _id: new ObjectId(id) });
  if (phone) keys.push({ customerNumber: phone });
  if (gst) keys.push({ customerGST: gst });
  if (!keys.length) throw new Review("Missing customer identifier");
  const matches = await customers.find({ $or: keys }).limit(2).toArray();
  const result = matches[0];
  if (matches.length > 1 || (result?.customerGST && gst && result.customerGST !== gst) ||
      (result?.swipePartyId && mapped && result.swipePartyId !== id)) throw new Review("Conflicting customer match");
  if (result) {
    if (mapped && !result.swipePartyId) await customers.updateOne({ _id: result._id }, { $set: { swipePartyId: id } });
    return result;
  }
  if (await customers.findOne({ customerName: name })) throw new Review("Match existing customer phone or GST first");
  const customer = {
    _id: new ObjectId(), customerName: name, customerNumber: phone, customerGST: gst, customerType: "",
    ...(mapped && { swipePartyId: id }), createdAt: new Date(), updatedAt: new Date(),
  };
  await customers.insertOne(customer);
  return customer;
}

// Called inside the same transaction as the job completion marker.
export async function importSale(db, doc, job) {
  const data = readDocument(doc, job);
  const customer = await customerFor(db, doc.party);
  const serial = String(doc.serial_number || job.hash);
  if (data.paid > PAYMENT_LIMIT) throw new Review("Payment exceeds app limit");
  const otherType = job.type === "invoice" ? "sales_order" : "invoice";
  const related = await db.collection("orders").findOne({
    customerId: customer._id, swipeType: otherType, totalAmount: data.totalAmount,
    $or: [{ date: data.date }, ...(doc.reference ? [{ swipeReference: doc.reference }] : [])],
  });
  if (related) {
    throw new Review("Possible sales order and invoice for the same sale");
  }
  const response = await createCustomerOrder(db, {
    ...data, customerId: customer._id, customerName: customer.customerName, customerType: customer.customerType,
    affectStockValue: job.type === "invoice" && process.env.SWIPE_DEDUCT_STOCK === "true",
    comment: "Swipe " + (job.type === "invoice" ? "bill " : "sales order ") + serial,
  }, {
    source: "swipe", swipeHash: job.hash, swipeSerial: serial, swipeType: job.type, swipeReference: doc.reference || "", gstRate: data.gstRate,
    swipeBase: snapshot(data), swipePartyId: String(doc.party.id || ""),
    ...(job.type === "invoice" && { invoiceNumber: serial }),
  });
  if (response.status !== 201) throw new Review("Check order quantities, totals or stock");
  const orderId = new ObjectId((await response.json())._id);
  if (data.paid) {
    const account = await db.collection("total_orders").findOne({ _id: customer._id });
    const balances = paymentBalance(account.totalAmount, account.paidAmount, data.paid);
    await saveReceipt(db, customer._id, account, balances, {
      paymentId: "swipe-" + job.hash, amount: data.paid, kind: "payment", method: "Other",
      reference: serial, note: "Received at creation in Swipe",
    });
  }
  return { orderId, serial };
}
