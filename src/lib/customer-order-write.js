import { QUANTITY_LIMIT, QUANTITY_LIMIT_MESSAGE } from "@/lib/record-limits.mjs";
import { NextResponse } from "next/server";
import { ObjectId } from "mongodb";
import { getTodayDate } from "@/lib/india-date.mjs";
import { updateCustomerSummaries } from "@/lib/customer-summaries.mjs";
import { applyStockMovement, roundStockQuantity } from "@/lib/stock-movements.mjs";

import { STOCK_PRODUCTS } from "@/lib/stock";
import { enqueueOrder, swipeEnabled } from "@/lib/swipe-queue";

export const productToStockField = Object.fromEntries(STOCK_PRODUCTS.map(({ name, field }) => [name, field]));

// New mapping for total_orders fields
const productToTotalField = {
  "Milk": "milkTotalQuantity",
  "Butter": "butterTotalQuantity",
  "Fresh Cream": "freshCreamTotalQuantity",
  "Curd": "curdTotalQuantity",
  "Ghee": "gheeTotalQuantity",
  "Soft Paneer": "softPaneerTotalQuantity",
  "Premium Paneer": "premiumPaneerTotalQuantity",
};

// -------------------------------------------------------------------
// Helper: get quantity for a product from items array
// -------------------------------------------------------------------
function getQuantity(items, productName) {
  return (items || []).filter(item => item.product === productName)
    .reduce((sum, item) => sum + (parseFloat(item.quantity) || 0), 0);
}

// -------------------------------------------------------------------
// Helper: apply order changes to total_orders (customer + global)
// operation: "add" or "remove"
// -------------------------------------------------------------------
export async function applyOrderToTotals(db, order, operation) {
  const multiplier = operation === "add" ? 1 : -1;
  const customerId = order.customerId;

  // Build increment object for customer document
  const incCustomer = {
    totalAmount: multiplier * (order.totalAmount || 0),
    totalOrders: multiplier * 1,
    milkTotalQuantity: multiplier * getQuantity(order.items, "Milk"),
    butterTotalQuantity: multiplier * getQuantity(order.items, "Butter"),
    freshCreamTotalQuantity: multiplier * getQuantity(order.items, "Fresh Cream"),
    curdTotalQuantity: multiplier * getQuantity(order.items, "Curd"),
    gheeTotalQuantity: multiplier * getQuantity(order.items, "Ghee"),
    softPaneerTotalQuantity: multiplier * getQuantity(order.items, "Soft Paneer"),
    premiumPaneerTotalQuantity: multiplier * getQuantity(order.items, "Premium Paneer"),
  };

  // Upsert customer document
  await db.collection("total_orders").updateOne(
    { _id: customerId },
    {
      $inc: incCustomer,
      $set: { updatedAt: new Date() },
      $setOnInsert: {
        paidAmount: 0,
        dueAmount: 0,
        customerName: order.customerName || "",
        customerType: order.customerType || "",
      },
    },
    { upsert: true }
  );

  // Recalculate customer's due amount (totalAmount - paidAmount)
  const customerDoc = await db.collection("total_orders").findOne({ _id: customerId });
  if (customerDoc) {
    await db.collection("total_orders").updateOne(
      { _id: customerId },
      { $set: { dueAmount: customerDoc.totalAmount - (customerDoc.paidAmount || 0) } }
    );
  }

  // Upsert global document
  const incGlobal = { ...incCustomer };
  await db.collection("total_orders").updateOne(
    { _id: "global" },
    {
      $inc: incGlobal,
      $set: { updatedAt: new Date() },
      $setOnInsert: {
        paidAmount: 0,
        dueAmount: 0,
      },
    },
    { upsert: true }
  );

  // Recalculate global due amount
  const globalDoc = await db.collection("total_orders").findOne({ _id: "global" });
  if (globalDoc) {
    await db.collection("total_orders").updateOne(
      { _id: "global" },
      { $set: { dueAmount: globalDoc.totalAmount - (globalDoc.paidAmount || 0) } }
    );
  }
}

// -------------------------------------------------------------------
// Helper: insert stock ledger entries and update balance atomically
// -------------------------------------------------------------------
export async function applyStockChanges(db, entries, incFields) {
  await applyStockMovement(db, entries, incFields);
}

export function normalizeOrderItems(items) {
  if (!Array.isArray(items) || !items.length) throw new Error("At least one order item is required");
  const quantities = new Map();
  return items.map(item => {
    if (!item || typeof item.product !== "string" || !Object.hasOwn(productToTotalField, item.product.trim())) {
      throw new Error("Select a valid order product");
    }
    const numeric = value => ["number", "string"].includes(typeof value) && String(value).trim() !== "" && Number.isFinite(Number(value));
    if (!numeric(item.quantity) || Number(item.quantity) <= 0 ||
        !numeric(item.ratePerUnit) || Number(item.ratePerUnit) <= 0 ||
        !numeric(item.totalAmount) || Number(item.totalAmount) < 0) {
      throw new Error("Order quantities and rates must be positive; amounts cannot be negative");
    }
    const quantity = roundStockQuantity(item.quantity);
    if (quantity <= 0 || Math.abs(quantity - Number(item.quantity)) > 1e-8) throw new Error("Use at most four decimal places for quantities");
    const product = item.product.trim();
    const productQuantity = roundStockQuantity((quantities.get(product) ?? 0) + quantity);
    if (Number(item.quantity) > QUANTITY_LIMIT || productQuantity > QUANTITY_LIMIT) throw new Error(QUANTITY_LIMIT_MESSAGE);
    quantities.set(product, productQuantity);
    return { product, quantity, ratePerUnit: Number(item.ratePerUnit), totalAmount: Number(item.totalAmount) };
  });
}

export async function orderAffectedStock(db, order) {
  if (typeof order.affectStockValue === "boolean") return order.affectStockValue;
  // Legacy orders without a checkbox flag must have evidence of a deduction.
  return Boolean(await db.collection("stock_ledger").findOne({ referenceId: order._id, type: "order" }));
}


// Caller supplies a transaction-scoped database.
export async function createCustomerOrder(db, data, metadata = {}) {
      // --- validation ---
      if (!data.customerId) {
        return NextResponse.json(
          { error: "customerId is required" },
          { status: 400 }
        );
      }
      if (!ObjectId.isValid(data.customerId)) {
        return NextResponse.json(
          { error: "Invalid customerId" },
          { status: 400 }
        );
      }

      const {
        items,
        totalAmount,
        date,
        paymentStatus,
        customerName,
        customerType,
        comment,
        actionDoneBy,
        affectStockValue,
      } = data;

      if (data.gstType !== undefined && !["inclusive", "exclusive"].includes(data.gstType)) {
        return NextResponse.json({ error: "Invalid GST option" }, { status: 400 });
      }

      if (affectStockValue !== undefined && typeof affectStockValue !== "boolean") {
        return NextResponse.json({ error: "Affect stock must be true or false" }, { status: 400 });
      }
      let normalizedItems;
      try { normalizedItems = normalizeOrderItems(items); }
      catch (error) { return NextResponse.json({ error: error.message }, { status: 400 }); }

      if (!["number", "string"].includes(typeof totalAmount) || String(totalAmount).trim() === "" || !Number.isFinite(Number(totalAmount)) || Number(totalAmount) < 0) {
        return NextResponse.json({ error: "Order amount cannot be negative" }, { status: 400 });
      }

      // --- build order document (include affectStockValue) ---
      const orderData = {
        ...metadata,
        customerId: new ObjectId(data.customerId),
        customerName: customerName?.trim() || "",
        customerType: customerType?.trim() || "",
        date: date || getTodayDate(),
        items: normalizedItems,
        totalAmount: Number(totalAmount),
        gstType: data.gstType || "inclusive",
        gstRate: metadata.gstRate ?? 5,
        paymentStatus: paymentStatus || "Not Paid",
        comment: comment?.trim() || "",
        actionDoneBy: actionDoneBy?.trim() || "",
        affectStockValue: affectStockValue === true,
        createdAt: new Date(),
        updatedAt: new Date(),
      };

      // --- insert order ---
      const result = await db.collection("orders").insertOne(orderData);
      if (!metadata.swipeHash && swipeEnabled()) {
        await enqueueOrder(db, result.insertedId, data.swipeDocumentType);
      }

      // --- stock deduction (only if affectStockValue is true) ---
      if (orderData.affectStockValue) {
        const ledgerEntries = [];
        const incFields = {};

        for (const item of orderData.items) {
          const stockField = productToStockField[item.product];
          if (!stockField) continue;

          const quantity = parseFloat(item.quantity);
          if (quantity <= 0) continue;

          // Negative quantity for deduction
          ledgerEntries.push({
            type: "order",
            product: stockField,
            quantity: -quantity,
            date: orderData.date,
            referenceId: result.insertedId,
            actionDoneBy: actionDoneBy?.trim() || "",
            createdAt: new Date(),
          });

          incFields[stockField] = (incFields[stockField] || 0) - quantity;
        }

        if (Object.keys(incFields).length > 0) {
          // Check stock availability
          const currentBalance = await db.collection("stock_balance").findOne({ _id: "current" });
          for (const [field, delta] of Object.entries(incFields)) {
            const current = currentBalance?.[field] || 0;
            if (roundStockQuantity(Number(current) + delta) < 0) {
              return NextResponse.json(
                { error: `Insufficient stock for ${field}. Available: ${current}` },
                { status: 400 }
              );
            }
          }

          await applyStockChanges(db, ledgerEntries, incFields);
        }
      }

      // Update total_orders collection
      await applyOrderToTotals(db, orderData, "add");
      await updateCustomerSummaries(db, [], [{ ...orderData, _id: result.insertedId }]);

      return NextResponse.json(
        {
          _id: result.insertedId,
          ...orderData,
          message: "Order created successfully",
          stockDeducted: orderData.affectStockValue,
        },
        { status: 201 }
      );
}

// Caller supplies the transaction and verifies edit permissions.
export async function updateOrder(db, oldOrder, data, remote = false) {
  const id = oldOrder._id;
  // --- build update fields ---
  const updateData = { updatedAt: new Date() };
  if (data.gstType !== undefined) {
    if (!["inclusive", "exclusive"].includes(data.gstType)) return NextResponse.json({ error: "Invalid GST option" }, { status: 400 });
    updateData.gstType = data.gstType;
    updateData.gstRate = remote ? data.gstRate : oldOrder.swipeHash ? oldOrder.gstRate : 5;
  }

  if (data.date !== undefined) updateData.date = data.date;
  if (data.paymentStatus !== undefined) updateData.paymentStatus = data.paymentStatus;
  if (data.comment !== undefined) updateData.comment = data.comment?.trim() || "";
  if (data.actionDoneBy !== undefined) updateData.actionDoneBy = data.actionDoneBy?.trim() || "";

  // New affectStockValue flag
  if (data.affectStockValue !== undefined && typeof data.affectStockValue !== "boolean") {
    return NextResponse.json({ error: "Affect stock must be true or false" }, { status: 400 });
  }
  const oldAffected = await orderAffectedStock(db, oldOrder);
  const newAffectStock = data.affectStockValue !== undefined ? data.affectStockValue === true : oldAffected;
  updateData.affectStockValue = newAffectStock;

  let newItems = null;
  if (data.items !== undefined) {
    try { newItems = normalizeOrderItems(data.items); }
    catch (error) { return NextResponse.json({ error: error.message }, { status: 400 }); }
    updateData.items = newItems;
    updateData.totalAmount = newItems.reduce((sum, item) => sum + item.totalAmount, 0);
  }

  // --- perform update on orders collection ---
  await db.collection("orders").updateOne(
    { _id: new ObjectId(id) },
    { $set: updateData }
  );

  // --- stock adjustment logic (unchanged) ---
  if (oldAffected && (newItems || newAffectStock === false)) {
    const reversalEntries = [];
    const reversalInc = {};

    for (const item of (oldOrder.items || [])) {
      const stockField = Object.hasOwn(productToStockField, item.product) ? productToStockField[item.product] : null;
      if (!stockField) continue;

      const qty = parseFloat(item.quantity);
      if (!Number.isFinite(qty) || qty <= 0) continue;

      reversalEntries.push({
        type: "reversal",
        product: stockField,
        quantity: qty,
        date: oldOrder.date,
        referenceId: new ObjectId(id),
        actionDoneBy: data.actionDoneBy?.trim() || "",
        createdAt: new Date(),
      });

      reversalInc[stockField] = (reversalInc[stockField] || 0) + qty;
    }

    if (Object.keys(reversalInc).length > 0) {
      await applyStockChanges(db, reversalEntries, reversalInc);
    }
  }

  if (newAffectStock && (newItems || !oldAffected)) {
    const deductionEntries = [];
    const deductionInc = {};

    for (const item of (newItems || oldOrder.items || [])) {
      const stockField = Object.hasOwn(productToStockField, item.product) ? productToStockField[item.product] : null;
      if (!stockField) continue;

      const qty = parseFloat(item.quantity);
      if (!Number.isFinite(qty) || qty <= 0) continue;

      deductionEntries.push({
        type: "order",
        product: stockField,
        quantity: -qty,
        date: updateData.date || oldOrder.date,
        referenceId: new ObjectId(id),
        actionDoneBy: data.actionDoneBy?.trim() || "",
        createdAt: new Date(),
      });

      deductionInc[stockField] = (deductionInc[stockField] || 0) - qty;
    }

    if (Object.keys(deductionInc).length > 0) {
      const currentBalance = await db.collection("stock_balance").findOne({ _id: "current" });
      for (const [field, delta] of Object.entries(deductionInc)) {
        const current = currentBalance?.[field] || 0;
        if (roundStockQuantity(Number(current) + delta) < 0) {
          return NextResponse.json(
            { error: `Insufficient stock for ${field} after update. Available: ${current}` },
            { status: 400 }
          );
        }
      }

      await applyStockChanges(db, deductionEntries, deductionInc);
    }
  }

  // --- update total_orders: reverse old order and add new order ---
  await applyOrderToTotals(db, oldOrder, "remove");

  // Construct new order object for totals (we can use the updated data, but need the original customerId and other fields)
  const updatedOrderData = {
    ...oldOrder,
    ...updateData,
    customerId: oldOrder.customerId, // ensure we use the old customerId (if it hasn't changed)
    items: newItems || oldOrder.items,
    totalAmount: updateData.totalAmount !== undefined ? updateData.totalAmount : oldOrder.totalAmount,
  };

  await applyOrderToTotals(db, updatedOrderData, "add");
  await updateCustomerSummaries(db, [oldOrder], [updatedOrderData]);

  return updatedOrderData;
}
