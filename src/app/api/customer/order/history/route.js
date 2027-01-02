import { getServerSession } from "next-auth";
import { authOptions } from "@/app/api/auth/[...nextauth]/route";
import { NextResponse } from "next/server";
import clientPromise from "@/lib/mongodb"
import { combinedHistory } from "@/lib/swipe-order-history.mjs";
import { getTodayDate } from "@/lib/india-date.mjs";

export async function GET(request) {
  const session = await getServerSession(authOptions);
  if (!session?.user) return NextResponse.json({ error: "Authentication required" }, { status: 401 });
  if (session.user.role === "employee") return NextResponse.json({ error: "Order history is unavailable to employees" }, { status: 403 });
  try {
    const { searchParams } = new URL(request.url);
    const startDate = searchParams.get("startDate");
    const endDate = searchParams.get("endDate");
    const combined = searchParams.get("includeSwipe") === "true";
    if (combined && session.user.role !== "admin") {
      return NextResponse.json({ error: "Admin access required" }, { status: 403 });
    }
    if (combined && ([startDate, endDate].some(date => date && getTodayDate(date) !== date) ||
        (startDate && endDate && startDate > endDate))) {
      return NextResponse.json({ error: "Invalid date range" }, { status: 400 });
    }

    const client = await clientPromise;
    const db = client.db("production");
    if (combined) {
      return NextResponse.json(await combinedHistory(db, startDate, endDate), {
        headers: { "Cache-Control": "private, no-store" },
      });
    }
    const collection = db.collection("orders");

    // 1. Build Match Query
    const matchStage = {};
    if (startDate || endDate) {
      matchStage.date = {};
      if (startDate) matchStage.date.$gte = startDate;
      if (endDate) matchStage.date.$lte = endDate;
    }

    // 2. Execute Aggregation for both Data and Totals
    const [results] = await collection.aggregate([
      { $match: matchStage },
      { $sort: { date: -1, createdAt: -1 } },
      {
        $facet: {
          orders: [
            { $project: { _id: { $toString: "$_id" }, customerId: { $toString: "$customerId" }, customerName: 1, date: 1, totalAmount: 1, paymentStatus: 1, items: 1, comment: 1, swipeSerial: 1, swipeType: 1, invoiceNumber: 1, source: 1, swipeHash: 1, swipeReference: 1 } }
          ],
          summary: [
            {
              $group: {
                _id: null,
                totalAmount: { $sum: "$totalAmount" },
                orderCount: { $sum: 1 },
                paidAmount: {
                  $sum: { $cond: [{ $eq: ["$paymentStatus", "Paid"] }, "$totalAmount", 0] }
                },
                dueAmount: {
                  $sum: { $cond: [{ $ne: ["$paymentStatus", "Paid"] }, "$totalAmount", 0] }
                }
              }
            }
          ]
        }
      }
    ]).toArray();

    const responseData = {
      orders: results.orders || [],
      summary: results.summary[0] || {
        totalAmount: 0,
        orderCount: 0,
        paidAmount: 0,
        dueAmount: 0
      }
    };

    if (session.user.role !== "admin") delete responseData.summary;
    return NextResponse.json(responseData, {
      status: 200,
      headers: { "Cache-Control": "no-store" }
    });
  } catch (error) {
    console.error("Order History Error:", error);
    return NextResponse.json({ error: error.message }, { status: 500 });
  }
}
