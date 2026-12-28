// Caller supplies a transaction-scoped database and checks the receipt identity.
export async function saveReceipt(db, targetId, doc, balances, { paymentId, amount, kind, method, reference, note }) {
  const ledgerEntry = { paymentId, date: new Date(), amount, kind, method, reference, note,
    previousBalance: Number(doc.paidAmount || 0), newBalance: balances.paidAmount,
    previousDue: Math.round((Number(doc.totalAmount || 0) - Number(doc.paidAmount || 0)) * 100) / 100, newDue: balances.dueAmount };
  await db.collection("total_orders").updateOne({ _id: targetId }, { $set: { ...balances, updatedAt: new Date() } });
  await db.collection("totalOrdersLedger").updateOne({ _id: targetId }, { $push: { payments: ledgerEntry } }, { upsert: true });
  await db.collection("total_orders").updateOne({ _id: "global" }, { $inc: { paidAmount: amount, dueAmount: -amount }, $set: { updatedAt: new Date() } });
}
