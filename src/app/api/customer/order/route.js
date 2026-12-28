import { createCustomerOrder, applyOrderToTotals, applyStockChanges, productToStockField, updateOrder, orderAffectedStock } from "@/lib/customer-order-write";
import { editsEnabled, queueLocalEdit } from "@/lib/swipe-edits";
import { requireAdmin, requireStaff } from "@/lib/mutation-auth";
import { NextResponse } from "next/server";
import getDatabase from "@/database/connectToMongoDB";
import { ObjectId } from "mongodb";
import { withCustomerTransaction } from "@/lib/customer-transaction.mjs";
import { scheduleSwipe } from "@/lib/swipe-sync";
import { importedFromSwipe } from "@/lib/order-origin";
import { updateCustomerSummaries } from "@/lib/customer-summaries.mjs";

function swipeEditDenied() {
  return NextResponse.json({ error: "Orders imported from Swipe cannot be edited here." }, { status: 409 });
}


// -------------------------------------------------------------------
// Constants & mappings
// -------------------------------------------------------------------
const METHOD_NAMES = {
  GET: "GET /api/customer/order",
  POST: "POST /api/customer/order",
  PUT: "PUT /api/customer/order",
  DELETE: "DELETE /api/customer/order",
  PATCH: "PATCH /api/customer/order",
};

// -------------------------------------------------------------------
// GET – fetch orders (by id or customerId)
// -------------------------------------------------------------------
export async function GET(request) {
  const METHOD = METHOD_NAMES.GET;

  try {
    const { searchParams } = new URL(request.url);
    const orderId = searchParams.get("id");
    const customerId = searchParams.get("customerId");

    const db = await getDatabase();

    if (orderId) {
      if (!ObjectId.isValid(orderId)) {
        return NextResponse.json(
          { error: "Invalid order ID" },
          { status: 400 }
        );
      }
      const order = await db
        .collection("orders")
        .findOne({ _id: new ObjectId(orderId) });
      if (!order) {
        return NextResponse.json({ error: "Order not found" }, { status: 404 });
      }
      return NextResponse.json({ ...order, affectStockValue: await orderAffectedStock(db, order) });
    }

    if (!customerId) {
      return NextResponse.json(
        { error: "customerId is required" },
        { status: 400 }
      );
    }

    if (!ObjectId.isValid(customerId)) {
      return NextResponse.json(
        { error: "Invalid customer ID" },
        { status: 400 }
      );
    }

    const orders = await db
      .collection("orders")
      .find({ customerId: new ObjectId(customerId) })
      .sort({ date: -1, createdAt: -1 })
      .toArray();

    return NextResponse.json(await Promise.all(orders.map(async order => ({ ...order, affectStockValue: await orderAffectedStock(db, order) }))));
  } catch (error) {
    console.error(`${METHOD} error:`, error);
    return NextResponse.json({ error: "Fetch failed" }, { status: 500 });
  }
}

// -------------------------------------------------------------------
// POST – create order, optionally deduct from stock
// -------------------------------------------------------------------
export async function POST(request) {
  const denied = await requireStaff();
  if (denied) return denied;
  const METHOD = METHOD_NAMES.POST;

  try {
    const data = await request.json();
    const database = await getDatabase();
    const response = await withCustomerTransaction(database, db => createCustomerOrder(db, data));
    if (response.status === 201) scheduleSwipe(database);
    return response;
  } catch (error) {
    console.error(`${METHOD} error:`, error);
    return NextResponse.json(
      { error: "Failed to create order", details: error.message },
      { status: 500 }
    );
  }
}

// -------------------------------------------------------------------
// PUT – update order, adjust stock if items / affectStockValue change
// -------------------------------------------------------------------
export async function PUT(request) {
  const denied = await requireAdmin();
  if (denied) return denied;
  const METHOD = METHOD_NAMES.PUT;

  try {
    const data = await request.json();
    const database = await getDatabase();
    const response = await withCustomerTransaction(database, async (db) => {
      const { searchParams } = new URL(request.url);
      const id = searchParams.get("id");

      if (!id || !ObjectId.isValid(id)) {
        return NextResponse.json(
          { error: "Valid order ID required" },
          { status: 400 }
        );
      }


      // Get the existing order for stock reversal and totals reversal
      const oldOrder = await db.collection("orders").findOne({ _id: new ObjectId(id) });
      if (!oldOrder) {
        return NextResponse.json({ error: "Order not found" }, { status: 404 });
      }

      if (importedFromSwipe(oldOrder)) return swipeEditDenied();

      const updated = await updateOrder(db, oldOrder, data);
      if (updated.status >= 400) return updated;
      if (oldOrder.swipeHash && editsEnabled()) {
        await queueLocalEdit(db, oldOrder, updated);
      }
      return NextResponse.json({ message: "Order updated successfully" });
    });
    if (response.status === 200 && editsEnabled()) scheduleSwipe(database);
    return response;
  } catch (error) {
    console.error(`${METHOD} error:`, error);
    return NextResponse.json({ error: "Update failed" }, { status: 500 });
  }
}

// -------------------------------------------------------------------
// DELETE – remove order, restore stock if it was deducted
// -------------------------------------------------------------------
export async function DELETE(request) {
  const denied = await requireAdmin();
  if (denied) return denied;
  const METHOD = METHOD_NAMES.DELETE;

  try {
    const database = await getDatabase();
    return await withCustomerTransaction(database, async (db) => {
      const { searchParams } = new URL(request.url);
      const id = searchParams.get("id");

      if (!id || !ObjectId.isValid(id)) {
        return NextResponse.json(
          { error: "Valid order ID required" },
          { status: 400 }
        );
      }

      const order = await db.collection("orders").findOne({ _id: new ObjectId(id) });

      if (!order) {
        return NextResponse.json({ error: "Order not found" }, { status: 404 });
      }

      // Delete the order
      const deletion = await db.collection("orders").deleteOne({ _id: new ObjectId(id) });
      if (!deletion.deletedCount) return NextResponse.json({ error: "Order not found" }, { status: 404 });

      // Restore stock only if the order affected stock
      const affectedStock = await orderAffectedStock(db, order);
      if (affectedStock) {
        const reversalEntries = [];
        const incFields = {};

        if (order.items && Array.isArray(order.items)) {
          for (const item of order.items) {
            const stockField = Object.hasOwn(productToStockField, item.product) ? productToStockField[item.product] : null;
            if (!stockField) continue;

            const quantity = parseFloat(item.quantity);
            if (!Number.isFinite(quantity) || quantity <= 0) continue;

            reversalEntries.push({
              type: "reversal",
              product: stockField,
              quantity: quantity,
              date: order.date,
              referenceId: new ObjectId(id),
              actionDoneBy: order.actionDoneBy || "",
              createdAt: new Date(),
            });

            incFields[stockField] = (incFields[stockField] || 0) + quantity;
          }
        }

        if (Object.keys(incFields).length > 0) {
          await applyStockChanges(db, reversalEntries, incFields);
        }
      }

      // Update total_orders collection: remove this order's contribution
      await applyOrderToTotals(db, order, "remove");
      await updateCustomerSummaries(db, [order], []);

      return NextResponse.json({
        message: "Order deleted successfully",
        deletedId: id,
        stockRestored: affectedStock,
      });
    });
  } catch (error) {
    console.error(`${METHOD} error:`, error);
    return NextResponse.json({ error: "Delete failed" }, { status: 500 });
  }
}

// -------------------------------------------------------------------
// PATCH – bulk update (status/comment) – no stock impact, no totals impact
// -------------------------------------------------------------------
export async function PATCH(request) {
  const denied = await requireAdmin();
  if (denied) return denied;
  const METHOD = METHOD_NAMES.PATCH;

  try {
    const { orderIds, status, comment, actionDoneBy } = await request.json();
    const database = await getDatabase();
    return await withCustomerTransaction(database, async (db) => {

      if (!orderIds || !Array.isArray(orderIds) || orderIds.length === 0) {
        return NextResponse.json(
          { error: "orderIds array is required" },
          { status: 400 }
        );
      }

      if (!status && comment === undefined) {
        return NextResponse.json(
          { error: "Either status or comment must be provided" },
          { status: 400 }
        );
      }

      if (status && !["Paid", "Not Paid"].includes(status)) {
        return NextResponse.json(
          { error: "Valid status (Paid/Not Paid) is required" },
          { status: 400 }
        );
      }

      const validObjectIds = orderIds
        .map((id) => (ObjectId.isValid(id) ? new ObjectId(id) : null))
        .filter((id) => id !== null);

      if (validObjectIds.length === 0) {
        return NextResponse.json(
          { error: "No valid order IDs provided" },
          { status: 400 }
        );
      }

      const updateFields = {
        updatedAt: new Date(),
        updatedBy: actionDoneBy?.trim() || "",
      };

      if (status) {
        updateFields.paymentStatus = status;
        updateFields.paymentUpdatedAt = new Date();
        updateFields.paymentRecordDoneBy = actionDoneBy?.trim() || "";
      }

      if (comment !== undefined) {
        updateFields.comment = comment?.trim() || "";
      }

      const previousOrders = await db.collection("orders").find({ _id: { $in: validObjectIds } }).toArray();
      if (previousOrders.some(importedFromSwipe)) return swipeEditDenied();
      const result = await db
        .collection("orders")
        .updateMany({ _id: { $in: validObjectIds } }, { $set: updateFields });
      await updateCustomerSummaries(db, previousOrders, previousOrders.map(order => ({ ...order, ...updateFields })));

      // No longer update total_orders here because it has its own paidAmount field.
      // The paymentStatus on orders does not affect total_orders anymore.

      return NextResponse.json({
        message: `Updated ${result.modifiedCount} orders`,
        matchedCount: result.matchedCount,
        modifiedCount: result.modifiedCount,
      });
    });
  } catch (error) {
    console.error(`${METHOD} error:`, error);
    return NextResponse.json({ error: "Bulk update failed" }, { status: 500 });
  }
}
