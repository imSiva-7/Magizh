import { QUANTITY_LIMIT, QUANTITY_LIMIT_MESSAGE } from "@/lib/record-limits.mjs";
import { requireAdmin, requireStaff } from "@/lib/mutation-auth";
import { NextResponse } from "next/server";
import getDatabase from "@/database/connectToMongoDB";
import { ObjectId } from "mongodb";
import { withCustomerTransaction } from "@/lib/customer-transaction.mjs";
import { STOCK_PRODUCTS } from "@/lib/stock";
import { applyStockMovement } from "@/lib/stock-movements.mjs";

const VALID_PRODUCTS = [
  "milk",
  "fat",
  "snf",
  "curd",
  "premium_paneer",
  "soft_paneer",
  "butter",
  "cream",
  "ghee",
];

const PERCENTAGE_FIELDS = ["fat", "snf"];
const productionFields = VALID_PRODUCTS.map(product => {
  const percentage = PERCENTAGE_FIELDS.includes(product);
  return { key: `${product}_${percentage ? "percentage" : "quantity"}`, percentage };
});

const METHOD_NAMES = {
  GET: "GET /api/production",
  POST: "POST /api/production",
  DELETE: "DELETE /api/production",
};

const logger = (method, message, data = null) => {
  const timestamp = new Date().toISOString();
  const dataString = data ? ` | Data: ${JSON.stringify(data)}` : "";
  console.log(`[${timestamp}] [${method}] ${message}${dataString}`);
};

// ---------- Product to stock field mapping (must match order route) ----------
const stockFields = new Set(STOCK_PRODUCTS.map(product => product.field));

// ---------- Helpers ----------
const parseQuantity = (val, isPercentage = false) => {
  if (val === "" || val === null || val === undefined) return null;
  if (!["number", "string"].includes(typeof val)) return null;
  const num = Number(val);
  if (!Number.isFinite(num) || num < 0) return null;
  if (isPercentage) {
    return num <= 100 ? parseFloat(num.toFixed(2)) : null;
  } else {
    return parseFloat(num.toFixed(2));
  }
};

const validateRequiredFields = (data, fields) => {
  const missing = fields.filter((field) => !data[field]);
  return missing.length === 0
    ? null
    : `Missing required fields: ${missing.join(", ")}`;
};

const validateAtLeastOneProduct = (data) => {
  const hasProduct = VALID_PRODUCTS.some(product => !PERCENTAGE_FIELDS.includes(product) &&
    parseQuantity(data[`${product}_quantity`]) > 0);
  return hasProduct ? null : "At least one product quantity is required";
};

const validatePercentageFields = (data) => {
  const errors = [];
  if (data.fat_percentage) {
    const fat = parseFloat(data.fat_percentage);
    if (isNaN(fat) || fat > 7.0) {
      errors.push("Fat percentage should be below 7.0");
    }
  }
  if (data.snf_percentage) {
    const snf = parseFloat(data.snf_percentage);
    if (isNaN(snf) || snf > 12) {
      errors.push("SNF percentage should be below 12");
    }
  }
  return errors.length > 0 ? errors.join(", ") : null;
};

function validateProductionValues(data) {
  if (data.affectStockValue !== undefined && typeof data.affectStockValue !== "boolean") {
    return "Affect stock must be true or false";
  }
  for (const { key, percentage } of productionFields) {
    const value = data[key];
    if (!percentage && Number(value) > QUANTITY_LIMIT) return QUANTITY_LIMIT_MESSAGE;
    if (value != null && value !== "" && parseQuantity(value, percentage) === null) {
      return `Invalid ${key}`;
    }
  }
  return validateAtLeastOneProduct(data) || validatePercentageFields(data);
}

const generateUniqueBatchName = async (db, batch, date) => {
  const existingEntries = await db
    .collection("entries")
    .find({ date: date })
    .sort({ createdAt: 1 })
    .toArray();

  if (existingEntries.length === 0) return batch;

  let maxNumber = 0;
  existingEntries.forEach((entry) => {
    const match = entry.batch.match(/\((\d+)\)$/);
    if (match) {
      const num = parseInt(match[1]);
      if (num > maxNumber) maxNumber = num;
    }
  });

  return maxNumber > 0 ? `${batch} (${maxNumber + 1})` : `${batch} (1)`;
};

/**
 * Helper: Insert ledger entries and update stock balance.
 * @param {Object} db - Database instance
 * @param {Array} entries - Array of ledger documents (type, product, quantity, ...)
 * @param {Object} incFields - Fields to $inc on stock_balance (e.g., { curd: 100 })
 */
async function applyStockChanges(db, entries, incFields) {
  await applyStockMovement(db, entries, incFields);
}

// ========== API HANDLERS ==========

export async function GET(request) {
  const METHOD = METHOD_NAMES.GET;

  try {
    const { searchParams } = new URL(request.url);
    if (searchParams.has("id")) {
      const denied = await requireAdmin();
      if (denied) return denied;
      const id = searchParams.get("id");
      if (!ObjectId.isValid(id)) return NextResponse.json({ error: "Valid entry ID is required" }, { status: 400 });
      const db = await getDatabase();
      const entry = await db.collection("entries").findOne({ _id: new ObjectId(id) });
      return entry
        ? NextResponse.json(entry, { headers: { "Cache-Control": "no-store" } })
        : NextResponse.json({ error: "Entry not found" }, { status: 404 });
    }
    const startDate = searchParams.get("startDate");
    const endDate = searchParams.get("endDate");

    logger(METHOD, "Fetching started", { startDate, endDate });

    const query = {};

    if (startDate || endDate) {
      query.date = {};
      if (startDate) query.date.$gte = startDate;
      if (endDate) query.date.$lte = endDate;
    }

    const db = await getDatabase();
    const entries = await db
      .collection("entries")
      .find(query)
      .sort({ date: -1, createdAt: -1 })
      .limit(30)
      .toArray();

    logger(METHOD, `Success. Found ${entries.length} entries`);
    return NextResponse.json(entries);
  } catch (error) {
    logger(METHOD, "CRITICAL ERROR", error.message);
    return NextResponse.json(
      {
        error: "Failed to fetch production records",
        details:
          process.env.NODE_ENV === "development" ? error.message : undefined,
      },
      { status: 500 }
    );
  }
}

export async function POST(request) {
  const denied = await requireStaff();
  if (denied) return denied;
  const METHOD = METHOD_NAMES.POST;

  try {
    const data = await request.json();
    logger(METHOD, "Request received", data);

    // Validation
    const requiredError = validateRequiredFields(data, ["date", "batch"]);
    if (requiredError) {
      logger(METHOD, "Validation failed", requiredError);
      return NextResponse.json({ error: requiredError }, { status: 400 });
    }

    const productError = validateProductionValues(data);
    if (productError) {
      logger(METHOD, "Validation failed", productError);
      return NextResponse.json({ error: productError }, { status: 400 });
    }

    const database = await getDatabase();
    return await withCustomerTransaction(database, async db => {

    // Generate unique batch name
    const finalBatchName = await generateUniqueBatchName(
      db,
      data.batch,
      data.date
    );
    if (finalBatchName !== data.batch) {
      logger(METHOD, `Batch renamed to: ${finalBatchName}`);
    }

    // Prepare production data
    const productionData = {
      date: data.date,
      batch: finalBatchName,
      affectStockValue: data.affectStockValue === true,
      actionDoneBy: data.actionDoneBy,
      createdAt: new Date(),
      updatedAt: new Date(),
    };

    // Add product quantities and percentages
    for (const { key, percentage } of productionFields) {
      productionData[key] = parseQuantity(data[key], percentage);
    }

    // Insert into database
    const result = await db.collection("entries").insertOne(productionData);
    if (!result.acknowledged) {
      throw new Error("Database insertion failed");
    }
    logger(METHOD, "Insertion successful", { id: result.insertedId });

    // ============= NEW: Stock Ledger + Balance Update =============
    if (data.affectStockValue === true) {
      // Build ledger entries and increment fields
      const ledgerEntries = [];
      const incFields = {};

      // Only process quantity fields (not percentages)
      const quantityProducts = VALID_PRODUCTS.filter(
        (p) => !PERCENTAGE_FIELDS.includes(p)
      );

      for (const product of quantityProducts) {
        const key = `${product}_quantity`;
        const qty = productionData[key];

        if (qty && qty > 0) {
          const stockField = stockFields.has(product) ? product : null;
          if (stockField) {
            ledgerEntries.push({
              type: "production",
              batch: finalBatchName,
              product: stockField,          // stock field name
              quantity: qty,                // positive = addition
              date: data.date,
              referenceId: result.insertedId,
              actionDoneBy: data.actionDoneBy || "",
              createdAt: new Date(),
            });

            incFields[stockField] = (incFields[stockField] || 0) + qty;
          }
        }
      }

      if (Object.keys(incFields).length > 0) {
        await applyStockChanges(db, ledgerEntries, incFields);

        // Optional low-stock alert (implement checkLowStockAndNotify separately)
        // await checkLowStockAndNotify();
      }

      logger(METHOD, "Stock ledger and balance updated");
    }

    return NextResponse.json(
      {
        success: true,
        id: result.insertedId,
        batch: finalBatchName,
        message: `Batch ${finalBatchName} saved successfully!`,
        stockAffected: data.affectStockValue === true,
      },
      { status: 201 }
    );
    });
  } catch (error) {
    logger(METHOD, "CRITICAL ERROR", error.message);
    return NextResponse.json(
      { error: "Failed to save production entry" },
      { status: 500 }
    );
  }
}

export async function PATCH(request) {
  const denied = await requireAdmin();
  if (denied) return denied;

  const id = new URL(request.url).searchParams.get("id");
  if (!id || !ObjectId.isValid(id)) {
    return NextResponse.json({ error: "Valid entry ID is required" }, { status: 400 });
  }

  const data = await request.json().catch(() => null);
  if (!data || typeof data !== "object" || Array.isArray(data)) {
    return NextResponse.json({ error: "Invalid production entry" }, { status: 400 });
  }

  try {
    const database = await getDatabase();
    return await withCustomerTransaction(database, async db => {
      const entries = db.collection("entries");
      const _id = new ObjectId(id);
      const entry = await entries.findOne({ _id });
      if (!entry) return NextResponse.json({ error: "Entry not found" }, { status: 404 });

      const updatedAt = entry.updatedAt instanceof Date ? entry.updatedAt.toISOString() : entry.updatedAt ?? null;
      if (data.expectedUpdatedAt !== updatedAt) {
        return NextResponse.json({ error: "This entry changed. Reload it before editing again." }, { status: 409 });
      }

      const next = {
        affectStockValue: Object.hasOwn(data, "affectStockValue") ? data.affectStockValue : entry.affectStockValue === true,
      };
      for (const { key } of productionFields) {
        next[key] = Object.hasOwn(data, key) ? data[key] : entry[key];
      }

      const error = validateProductionValues(next);
      if (error) return NextResponse.json({ error }, { status: 400 });
      for (const { key, percentage } of productionFields) {
        next[key] = parseQuantity(next[key], percentage);
      }

      const ledger = [];
      const deltas = {};
      next.updatedAt = new Date(Math.max(Date.now(), (Date.parse(updatedAt) || 0) + 1));
      for (const product of stockFields) {
        const key = `${product}_quantity`;
        const previousQuantity = entry.affectStockValue === true ? Number(entry[key]) || 0 : 0;
        const nextQuantity = next.affectStockValue ? next[key] ?? 0 : 0;
        const delta = nextQuantity - previousQuantity;
        if (delta === 0) continue;
        deltas[product] = delta;
        ledger.push({
          type: delta > 0 ? "production" : "reversal",
          batch: entry.batch,
          product,
          quantity: delta,
          date: entry.date,
          referenceId: _id,
          createdAt: next.updatedAt,
        });
      }

      await entries.updateOne({ _id }, { $set: next });
      await applyStockChanges(db, ledger, deltas);
      return NextResponse.json({ ...entry, ...next });
    });
  } catch (error) {
    logger("PATCH /api/production", "CRITICAL ERROR", error.message);
    return NextResponse.json({ error: "Failed to update production entry" }, { status: 500 });
  }
}

export async function DELETE(request) {
  const denied = await requireAdmin();
  if (denied) return denied;
  const METHOD = METHOD_NAMES.DELETE;

  try {
    const { searchParams } = new URL(request.url);
    const id = searchParams.get("id");

    logger(METHOD, "Request received", { id });

    if (!id || !ObjectId.isValid(id)) {
      return NextResponse.json(
        { error: "Valid entry ID is required" },
        { status: 400 }
      );
    }

    const database = await getDatabase();
    return await withCustomerTransaction(database, async db => {

    // Check if entry exists
    const entry = await db.collection("entries").findOne({
      _id: new ObjectId(id),
    });

    if (!entry) {
      logger(METHOD, "Entry not found", { id });
      return NextResponse.json({ error: "Entry not found" }, { status: 404 });
    }

    // Delete the production entry
    const result = await db.collection("entries").deleteOne({
      _id: new ObjectId(id),
    });
    if (result.deletedCount !== 1) {
      return NextResponse.json({ error: "Entry not found" }, { status: 404 });
    }

    // ============= Reverse stock if previously affected =============
    if (entry.affectStockValue === true) {
      const reversalEntries = [];
      const incFields = {};

      // Only quantity fields
      const quantityProducts = VALID_PRODUCTS.filter(
        (p) => !PERCENTAGE_FIELDS.includes(p)
      );

      for (const product of quantityProducts) {
        const key = `${product}_quantity`;
        const qty = entry[key];

        if (qty && qty > 0) {
          const stockField = stockFields.has(product) ? product : null;
          if (stockField) {
            reversalEntries.push({
              type: "reversal",
              product: stockField,
              quantity: -qty,             // negative to subtract back
              date: entry.date,
              referenceId: new ObjectId(id),
              actionDoneBy: entry.actionDoneBy || "",
              createdAt: new Date(),
            });

            incFields[stockField] = (incFields[stockField] || 0) - qty;
          }
        }
      }

      if (Object.keys(incFields).length > 0) {
        await applyStockChanges(db, reversalEntries, incFields);
      }
    }

    logger(METHOD, "Deletion successful", { id });

    return NextResponse.json({
      success: true,
      message: "Entry deleted successfully",
      stockReversed: entry.affectStockValue === true,
    });
    });
  } catch (error) {
    logger(METHOD, "CRITICAL ERROR", error.message);
    return NextResponse.json(
      { error: "Failed to delete entry" },
      { status: 500 }
    );
  }
}
