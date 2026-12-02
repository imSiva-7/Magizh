import { getProcurementStore } from "./supplier-procurements.mjs";
import { flattenHeadEntries, HEAD_ENTRIES } from "./head-supplier-entries.mjs";
import { attendanceDayHours } from "../../utils/attendanceHours";
import { buildPayroll, validMonth } from "./payroll";

const employeeIdentity = ["empID", "name"];
const directoryDates = ["createdAt", "updatedAt"];
const productFields = ["milk", "curd", "soft_paneer", "premium_paneer", "butter", "cream", "ghee"];
const orderItemFields = ["product", "quantity", "ratePerUnit", "totalAmount", "taxableAmount", "gstAmount"];
const employeeFields = ["empID", "name", "mobile", "gender", "joiningDate", "salary", "paidLeaveDays", ...directoryDates];
const procurementFields = [
  "_id", "date", "time", "supplierId", "supplierName", "supplierType",
  "milkQuantity", "fatPercentage", "snfPercentage", "supplierTSRate", "supplierCustomRate",
  "rate", "totalAmount", "paymentStatus", "paymentRecord", "headSupplierId",
  "headSupplierName", "customRate", "parentTsr", "cutPercentage", "comment", "actionDoneBy", ...directoryDates,
];

function selectFields(record, fields) {
  return Object.fromEntries(fields.filter(field => record[field] != null).map(field => [field, record[field]]));
}

async function readRecords(store, fields, query = {}, sort = { _id: 1 }) {
  const projection = Object.fromEntries(fields.map(field => [field, 1]));
  if (!fields.includes("_id")) projection._id = 0;
  return store.find(query, { projection }).sort(sort).toArray();
}

async function readSection(db, title, collection, fields, query, sort) {
  return { title, rows: await readRecords(db.collection(collection), fields, query, sort) };
}

function employeeMonths(employee) {
  return [...new Set([
    ...Object.keys(employee.attendance || {}),
    ...Object.keys(employee.advances || {}),
    ...Object.keys(employee.leaves || {}),
  ])].filter(validMonth).sort();
}

function attendanceRows(employees) {
  return employees.flatMap(employee => Object.entries(employee.attendance || {}).flatMap(([month, attendance]) =>
    Object.entries(attendance?.days || {}).map(([day, record]) => ({
      ...selectFields(employee, employeeIdentity),
      date: `${month}-${day}`,
      ...selectFields(record, ["checkIn", "checkOut", "checkOutNextDay", "manualTimes", "updatedAt"]),
      hoursWorked: Number(attendanceDayHours(record).toFixed(4)),
      punches: (record.punches || []).map(punch => selectFields(punch, ["time", "timestamp", "deviceId", "method", "state"])),
    })),
  ));
}

export async function loadOverviewExport(db, selected, today) {
  const sections = [];
  const dated = { date: -1, _id: 1 };
  const add = async (...args) => sections.push(await readSection(db, ...args));

  if (selected.has("production")) {
    await add("Production", "entries", [
      "_id", "date", "batch", ...productFields.map(product => `${product}_quantity`),
      "fat_percentage", "snf_percentage", "affectStockValue", "actionDoneBy", ...directoryDates,
    ], {}, dated);
  }
  if (selected.has("procurement")) {
    sections.push({ title: "Supplier procurement", rows: await readRecords(getProcurementStore(db), procurementFields, {}, dated) });
    const heads = await readRecords(db.collection(HEAD_ENTRIES), ["_id", "schemaVersion", "entries", "years"]);
    sections.push({ title: "Supplier commissions", rows: heads.flatMap(head => flattenHeadEntries(head).map(entry => ({
      headSupplierId: head._id,
      ...selectFields(entry, ["procurementId", "date", "time", "childSupplierId", "childSupplierName", "milkQuantity",
        "fatPercentage", "snfPercentage", "totalSolids", "parentTsr", "childTsr", "cutPercentage", "ratePerLiter",
        "totalAmount", "paymentStatus", "paymentReviewRequired", "comment", "actionDoneBy", ...directoryDates]),
    }))) });
  }
  if (selected.has("orders")) {
    const orders = await readRecords(db.collection("orders"), [
      "_id", "date", "customerId", "customerName", "customerType", "items", "totalAmount",
      "gstType", "gstRate", "paymentStatus", "comment", "affectStockValue", "actionDoneBy",
      "subscriptionId", "invoiceNumber", ...directoryDates,
    ], {}, dated);
    sections.push({ title: "Customer orders", rows: orders.map(({ items, ...order }) => ({
      ...order, items: (items || []).map(item => selectFields(item, orderItemFields)),
    })) });
  }
  if (selected.has("customerPayments")) {
    const accounts = await readRecords(db.collection("totalOrdersLedger"), ["_id", "payments"]);
    sections.push({ title: "Customer payments", rows: accounts.flatMap(account => (account.payments || []).map(payment => ({
      customerId: account._id,
      ...selectFields(payment, ["date", "amount", "kind", "method", "reference", "note", "paymentId", "actionDoneBy"]),
    }))) });
    await add("Customer balances", "total_orders", [
      "_id", "customerName", "customerType", "totalOrders", "totalAmount", "paidAmount", "dueAmount", "updatedAt",
    ], { _id: { $ne: "global" } });
  }
  if (["attendance", "advances", "payroll", "employees"].some(key => selected.has(key))) {
    const employees = await readRecords(db.collection("employee"), [...employeeFields, "attendance", "advances", "leaves"], {}, { empID: 1 });
    if (selected.has("attendance")) sections.push({ title: "Employee attendance", rows: attendanceRows(employees) });
    if (selected.has("advances")) sections.push({ title: "Employee advances", rows: employees.flatMap(employee =>
      Object.entries(employee.advances || {}).flatMap(([month, advances]) => (advances || []).map(advance => ({
        ...selectFields(employee, employeeIdentity), month,
        ...selectFields(advance, ["_id", "date", "amount", "reason", "createdAt", "updatedAt"]),
      }))),
    ) });
    if (selected.has("payroll")) sections.push({ title: "Employee payroll", rows: employees.flatMap(employee =>
      employeeMonths(employee).map(month => ({
        ...selectFields(employee, employeeIdentity), month,
        ...buildPayroll(employee, month, today).summary,
      })),
    ) });
    if (selected.has("employees")) sections.push({ title: "Employee directory", rows: employees.map(employee => selectFields(employee, employeeFields)) });
  }
  if (selected.has("stock")) {
    await add("Stock balances", "stock_balance", ["_id", ...productFields, "updatedAt"], { _id: "current" });
    await add("Stock limits", "settings", ["_id", "thresholds", "updatedAt"], { _id: "stock_alerts" });
    await add("Stock movements", "stock_ledger", [
      "_id", "date", "type", "product", "quantity", "batch", "referenceId", "comment", "actionDoneBy", "createdAt",
    ], {}, dated);
  }
  if (selected.has("subscriptions")) {
    const subscriptions = await readRecords(db.collection("customer_subscriptions"), [
      "_id", "customerId", "customerName", "items", "status", "weekdays", "skipDates", "gstType",
      "startDate", "endDate", "nextDate", "affectStockValue", ...directoryDates,
    ]);
    sections.push({ title: "Customer subscriptions", rows: subscriptions.map(({ items, ...subscription }) => ({
      ...subscription, items: (items || []).map(item => selectFields(item, orderItemFields)),
    })) });
  }
  if (selected.has("customers")) {
    await add("Customer directory", "customers", [
      "_id", "customerName", "customerType", "customerNumber", "customerAddress", "customerGST",
      "milkPrice", "curdPrice", "butterPrice", "freshCreamPrice", "gheePrice", "softPaneerPrice", "premiumPaneerPrice", ...directoryDates,
    ]);
  }
  if (selected.has("suppliers")) {
    await add("Supplier directory", "suppliers", [
      "_id", "supplierName", "supplierType", "supplierNumber", "supplierAddress", "supplierTSRate",
      "supplierCustomRate", "isHeadSupplier", "isChildSupplier", "headSupplierId", "headSupplierName",
      "cutPercentage", "childSuppliers", ...directoryDates,
    ]);
  }
  if (selected.has("goals")) {
    await add("Monthly goals", "settings", ["month", "targets", "updatedAt"], { _id: /^monthly_goals:/ }, { month: -1 });
  }
  return sections;
}
