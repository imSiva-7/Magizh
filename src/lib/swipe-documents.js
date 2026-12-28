import { createHmac, timingSafeEqual } from "node:crypto";
import { DAIRY_PRODUCTS } from "@/lib/stock";
import { getTodayDate } from "@/lib/india-date.mjs";

export const documentTypes = ["invoice", "sales_order"];
export class Review extends Error {}

export function signedEvent(raw, signature, secret) {
  if (!secret || !/^[a-f0-9]{64}$/i.test(signature || "")) return false;
  const expected = createHmac("sha256", secret).update(raw).digest();
  return timingSafeEqual(expected, Buffer.from(signature, "hex"));
}

export function validHash(value) {
  return typeof value === "string" && /^[a-z0-9_-]{1,100}$/i.test(value);
}

const money = n => Math.round((n + Number.EPSILON) * 100) / 100;
const price = n => Number(n.toFixed(6));
const reverseDate = date => date.split("-").reverse().join("-");
const positive = value => Number.isFinite(value) && value > 0;
const productId = product => "MD-" + product.field;
const aliases = new Map([
  ["premium paneer (wholesale)", "premium paneer"],
  ["butter (unsalted)", "butter"],
  ["soft paneer bulk", "soft paneer"],
  ["magizh soft (wholesale)", "soft paneer"],
]);

export function buildDocument(order, customer, job) {
  if (!customer?.customerName || !documentTypes.includes(job.type)) throw new Review("Check customer or document type");
  if (!order.date || getTodayDate(order.date) !== order.date) throw new Review("Check order date");
  const items = order.items.map(item => {
    const product = DAIRY_PRODUCTS.find(p => p.name === item.product);
    if (!product || !positive(item.ratePerUnit) || !positive(item.quantity)) throw new Review("Check item");
    const factor = 1 + order.gstRate / 100;
    const net = order.gstType === "exclusive" ? item.ratePerUnit : item.ratePerUnit / factor;
    const gross = order.gstType === "inclusive" ? item.ratePerUnit : item.ratePerUnit * factor;
    if (Math.abs(gross * item.quantity - item.totalAmount) > .00501) throw new Review("Check item amount");
    return {
      id: productId(product), name: product.name, item_type: "Product",
      quantity: item.quantity, tax_rate: order.gstRate, unit_price: price(net),
      price_with_tax: price(gross), net_amount: money(net * item.quantity), total_amount: money(item.totalAmount),
    };
  });
  if (!items.length || money(items.reduce((sum, item) => sum + item.total_amount, 0)) !== money(order.totalAmount)) {
    throw new Review("Item totals differ from order total");
  }
  return {
    document_type: job.type, document_date: reverseDate(order.date),
    serial_number_v2: { prefix: "MD", doc_number: job.sequence, suffix: "" },
    reference: "Magizh-" + order._id,
    party: {
      type: "customer", id: customer.swipePartyId || String(customer._id), name: customer.customerName,
      ...(customer.customerNumber && { phone_number: customer.customerNumber }),
      ...(customer.customerGST && { gstin: customer.customerGST }),
    },
    items, round_off: false,
  };
}

export function readDocument(doc, job) {
  if (!doc || doc.hash_id !== job.hash || doc.document_type !== job.type ||
      doc.party?.type !== "customer" || !doc.party.name?.trim() || !doc.items?.length ||
      doc.payment_status === "cancelled") throw new Review("Check Swipe document details");
  const date = reverseDate(String(doc.document_date));
  if (!date || getTodayDate(date) !== date) throw new Review("Check Swipe date");
  const items = doc.items.map(item => {
    const name = item.name?.trim().toLowerCase();
    const product = DAIRY_PRODUCTS.find(p => productId(p) === item.id ||
      p.name.toLowerCase() === (aliases.get(name) || name));
    const units = product?.unit === "kg" ? ["kg", "kgs", "kilogram"] : ["l", "ltr", "litre", "liter"];
    if (item.unit && !units.includes(item.unit.trim().toLowerCase())) throw new Review("Check product unit");
    if (!product || !positive(item.quantity) || !positive(item.total_amount) || !positive(item.price_with_tax) ||
        Math.abs(item.price_with_tax * item.quantity - item.total_amount) > .00501) {
      throw new Review("Check product name, price or discount");
    }
    if (![0, 5].includes(item.tax_rate)) throw new Review("Unsupported tax rate");
    return { product: product.name, quantity: item.quantity, ratePerUnit: item.price_with_tax, totalAmount: item.total_amount };
  });
  const totalAmount = money(items.reduce((sum, item) => sum + item.totalAmount, 0));
  const paid = doc.amount_paid ?? 0;
  if (totalAmount !== doc.total_amount || !Number.isFinite(paid) || paid < 0 || paid > totalAmount ||
      (doc.payment_status === "paid" && paid !== totalAmount)) throw new Review("Check Swipe totals or payments");
  if (doc.items.some(item => item.tax_rate !== doc.items[0].tax_rate)) throw new Review("Mixed tax rates require review");
  return { date, items, totalAmount, paid, gstRate: doc.items[0].tax_rate, gstType: "inclusive",
    paymentStatus: paid === totalAmount ? "Paid" : "Not Paid", actionDoneBy: "Swipe" };
}
