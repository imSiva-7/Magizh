import { jsPDF } from "jspdf";
import autoTable from "jspdf-autotable";
import getDatabase from "@/database/connectToMongoDB";
import { getTodayDate } from "@/lib/india-date.mjs";
import { loadOverviewExport } from "@/lib/overview-export-data";
import { overviewExportEnabled, overviewExportOptions } from "@/lib/overview-export-options";
import { requireSummaryAdmin } from "@/lib/summary-auth";

export const runtime = "nodejs";

const allowed = new Set(overviewExportOptions.map(([key]) => key));
const headers = { "Cache-Control": "private, no-store" };
const fieldName = (key) => key === "_id" ? "ID" : key.replace(/_/g, " ").replace(/([a-z])([A-Z])/g, "$1 $2").replace(/^./, character => character.toUpperCase());

function printValue(value) {
  if (value == null) return "-";
  if (value instanceof Date) return value.toISOString();
  if (typeof value.toHexString === "function") return value.toHexString();
  if (Array.isArray(value)) return value.map(printValue).join("\n");
  if (typeof value === "object") return Object.entries(value).map(([key, item]) => `${fieldName(key)}: ${printValue(item)}`).join(" | ");
  if (typeof value === "boolean") return value ? "Yes" : "No";
  // Helvetica in jsPDF supports Latin text. Keep other characters lossless as code points.
  return String(value).replace(/[^\x20-\x7E\xA0-\xFF\n\r\t–—’“”₹]/gu, character => `[U+${character.codePointAt(0).toString(16).toUpperCase()}]`).replaceAll("₹", "INR ");
}

function renderReport(sections, today) {
  const doc = new jsPDF({ orientation: "portrait", unit: "mm", format: "a4", compress: true });
  doc.setProperties({ title: "Magizh business records", subject: "All-time Overview export" });
  doc.setFontSize(20);
  doc.text("Magizh business records", 14, 21);
  doc.setFontSize(10);
  doc.text(`All dates | Exported ${today} | Amounts in INR`, 14, 29);
  let y = 41;

  for (const section of sections) {
    if (y > 255) {
      doc.addPage();
      y = 18;
    }
    doc.setFontSize(13);
    doc.text(`${section.title} (${section.rows.length})`, 14, y);
    if (section.rows.length === 0) {
      doc.setFontSize(10);
      doc.text("No records", 14, y + 7);
      y += 19;
      continue;
    }

    autoTable(doc, {
      startY: y + 4,
      margin: { top: 15, bottom: 15, left: 14, right: 14 },
      head: [["#", "Date / name", "Record details"]],
      body: section.rows.map((row, index) => [
        index + 1,
        [row.date || row.month, row.customerName || row.supplierName || row.childSupplierName || row.name || row.batch || row.product]
          .filter(Boolean).map(printValue).join("\n") || "-",
        Object.entries(row).filter(([, value]) => value != null && value !== "" && (!Array.isArray(value) || value.length))
          .map(([key, value]) => `${fieldName(key)}: ${printValue(value)}`).join("  |  "),
      ]),
      styles: { fontSize: 8, cellPadding: 2.2, valign: "top", overflow: "linebreak" },
      columnStyles: { 0: { cellWidth: 12 }, 1: { cellWidth: 40 } },
      headStyles: { fillColor: [39, 121, 93] },
      rowPageBreak: "avoid",
    });
    y = doc.lastAutoTable.finalY + 12;
  }

  const pages = doc.getNumberOfPages();
  for (let page = 1; page <= pages; page++) {
    doc.setPage(page);
    doc.setFontSize(8);
    doc.text(`Page ${page} of ${pages}`, 196, 288, { align: "right" });
  }
  return doc.output("arraybuffer");
}

export async function GET(request) {
  if (!overviewExportEnabled) {
    return Response.json({ error: "Overview PDF export is currently disabled." }, { status: 503, headers });
  }

  const denied = await requireSummaryAdmin();
  if (denied) return denied;

  const selected = new Set(new URL(request.url).searchParams.getAll("section"));
  if (!selected.size || [...selected].some(section => !allowed.has(section))) {
    return Response.json({ error: "Choose at least one valid export section." }, { status: 400, headers });
  }

  try {
    const today = getTodayDate();
    const db = await getDatabase();
    const sections = await loadOverviewExport(db, selected, today);
    return new Response(renderReport(sections, today), {
      headers: {
        ...headers,
        "Content-Type": "application/pdf",
        "Content-Disposition": `attachment; filename="magizh-business-records-${today}.pdf"`,
      },
    });
  } catch (error) {
    console.error("Overview PDF export failed", error);
    return Response.json({ error: "Could not generate the PDF. Please try again." }, { status: 500, headers });
  }
}
