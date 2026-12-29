import { requireSummaryAdmin } from "@/lib/summary-auth";
import { NextResponse } from "next/server";
import getDatabase from "@/database/connectToMongoDB";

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

// Each reading is optional. Count only the milk with a reading for that metric.
function qualitySums(metric) {
  const reading = `$${metric}_percentage`;
  const milk = { $cond: [{ $isNumber: reading }, "$milk_quantity", 0] };
  return {
    [`${metric}Milk`]: { $sum: milk },
    [`${metric}Weighted`]: { $sum: { $cond: [
      { $isNumber: reading }, { $multiply: ["$milk_quantity", reading] }, 0,
    ] } },
  };
}

const qualityFields = { ...qualitySums("fat"), ...qualitySums("snf") };

function average(weightedSum, milk) {
  return milk > 0 && weightedSum ? (weightedSum / milk).toFixed(2) : 0;
}

export async function GET(request) {
  const denied = await requireSummaryAdmin();
  if (denied) return denied;
  try {
    const { searchParams } = new URL(request.url);
    const startDate = searchParams.get("startDate");
    const endDate = searchParams.get("endDate");

    const db = await getDatabase();

    // Build date filter
    const matchStage = {};
    if (startDate || endDate) {
      matchStage.date = {};
      if (startDate) matchStage.date.$gte = startDate;
      if (endDate) matchStage.date.$lte = endDate;
    }

    // Daily aggregation pipeline
    const dailyPipeline = [
      { $match: matchStage },
      {
        $group: {
          _id: "$date",
          batchCount: { $sum: 1 },
          // Milk quantity
          milk: { $sum: "$milk_quantity" },
          ...qualityFields,
          // Other products
          curd: { $sum: "$curd_quantity" },
          premium_paneer: { $sum: "$premium_paneer_quantity" },
          soft_paneer: { $sum: "$soft_paneer_quantity" },
          butter: { $sum: "$butter_quantity" },
          cream: { $sum: "$cream_quantity" },
          ghee: { $sum: "$ghee_quantity" },
        },
      },
      { $sort: { _id: 1 } },
    ];

    const dailyStats = await db
      .collection("entries")
      .aggregate(dailyPipeline)
      .toArray();

    // Overall totals (all products)
    const overallPipeline = [
      { $match: matchStage },
      {
        $group: {
          _id: null,
          totalBatches: { $sum: 1 },
          milk: { $sum: "$milk_quantity" },
          curd: { $sum: "$curd_quantity" },
          premium_paneer: { $sum: "$premium_paneer_quantity" },
          soft_paneer: { $sum: "$soft_paneer_quantity" },
          butter: { $sum: "$butter_quantity" },
          cream: { $sum: "$cream_quantity" },
          ghee: { $sum: "$ghee_quantity" },
          ...qualityFields,
        },
      },
    ];

    const overallResult = await db
      .collection("entries")
      .aggregate(overallPipeline)
      .toArray();

    const overall = overallResult[0] || {
      totalBatches: 0,
      milk: 0,
      curd: 0,
      premium_paneer: 0,
      soft_paneer: 0,
      butter: 0,
      cream: 0,
      ghee: 0,
    };

    // Product breakdown for pie chart
    const productBreakdown = [
    //   { name: "Milk", quantity: overall.milk },
      { name: "Curd", quantity: overall.curd },
      { name: "Premium Paneer", quantity: overall.premium_paneer },
      { name: "Soft Paneer", quantity: overall.soft_paneer },
      { name: "Butter", quantity: overall.butter },
      { name: "Cream", quantity: overall.cream },
      { name: "Ghee", quantity: overall.ghee },
    ].filter(p => p.quantity > 0);

    // Format daily data for frontend
    const daily = dailyStats.map(d => ({
      date: d._id,
      batches: d.batchCount,
      milk: d.milk || 0,
      fat: average(d.fatWeighted, d.fatMilk),
      snf: average(d.snfWeighted, d.snfMilk),
      curd: d.curd || 0,
      premium_paneer: d.premium_paneer || 0,
      soft_paneer: d.soft_paneer || 0,
      butter: d.butter || 0,
      cream: d.cream || 0,
      ghee: d.ghee || 0,
    }));

    return NextResponse.json({
      daily,
      totals: {
        totalBatches: overall.totalBatches,
        milk: overall.milk,
        curd: overall.curd,
        premium_paneer: overall.premium_paneer,
        soft_paneer: overall.soft_paneer,
        butter: overall.butter,
        cream: overall.cream,
        ghee: overall.ghee,
        avgFat: average(overall.fatWeighted, overall.fatMilk),
        avgSnf: average(overall.snfWeighted, overall.snfMilk),
      },
      products: productBreakdown,
    });
  } catch (error) {
    console.error("Production analytics API error:", error);
    return NextResponse.json(
      { error: "Failed to fetch production analytics" },
      { status: 500 }
    );
  }
}
