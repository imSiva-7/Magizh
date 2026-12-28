import { addMagizhWatermark } from "./pdfWatermark";
import { jsPDF } from "jspdf";
import { reportFilename } from "./reportFilename";
import autoTable from "jspdf-autotable";
import { formatDateForDisplay } from "./dateUtils";
import { formatNumberWithCommas } from "./formatNumberWithComma";
import QRCode from "qrcode";

const kg = ["Butter", "Fresh Cream", "Soft Paneer", "Premium Paneer"];

// Brand Colors - Minimal & Professional
const BRAND_GREEN = [39, 121, 93];        // Primary brand color
const BRAND_LIGHT = [234, 245, 241];      // Light green background
const CARD_BACKGROUND = [248, 251, 249];
const TEXT_PRIMARY = [30, 41, 59];        // Dark slate
const TEXT_SECONDARY = [100, 116, 139];   // Muted gray
const DIVIDER = [226, 232, 240];          // Light divider
const WHITE = [255, 255, 255];

// Helper to build the UPI intent URL
const buildUPILink = (amount) => {
  const upiID = "boim-837163140233@boi";
  const payeeName = "MAGIZH AGRO PRODUCT";
  const currency = "INR";
  const amt = Number(amount).toFixed(2);
  return `upi://pay?pa=${upiID}&pn=${encodeURIComponent(payeeName)}&am=${amt}&cu=${currency}`;
};

export const exportInvoiceToPDF = async (
  orders,
  customer,
  dateRange,
  fileName,
  isGST,
) => {
  if (!orders?.length) return alert("No orders to export");

  const doc = new jsPDF();
  const pageWidth = doc.internal.pageSize.getWidth();
  const pageHeight = doc.internal.pageSize.getHeight();
  const margin = 15;

  // ========== HEADER SECTION (Minimal & Modern) ==========
  const drawHeader = () => {
    // Top accent bar
    doc.setFillColor(...BRAND_GREEN);
    doc.rect(0, 0, pageWidth, 3, "F");

    // Company name with modern typography
    doc.setTextColor(...BRAND_GREEN);
    doc.setFont("helvetica", "bold");
    doc.setFontSize(20);
    doc.text("MAGIZH AGRO PRODUCT", margin, 18);


    // Tagline with elegant style
    doc.setFontSize(9);
    doc.setTextColor(...TEXT_SECONDARY);
    doc.text("Your Premium Dairy Partner", margin + 1, 24);

    // Company details on the right (minimal)
    doc.setFontSize(9);
    doc.setTextColor(...TEXT_PRIMARY);
    doc.setFont("helvetica", "normal");
    doc.text("GSTIN: 33ACBFM9128J1Z4", pageWidth - margin, 15, { align: "right" });
    doc.text("Gudiyatham, Tamil Nadu", pageWidth - margin, 20, { align: "right" });
    doc.text("+91 93636 46314", pageWidth - margin, 25, { align: "right" });

    // Share icon with WhatsApp functionality (top right corner)
    // doc.setFillColor(...BRAND_GREEN);
    // doc.circle(pageWidth - margin - 3, 33, 2.5, "F");
    // doc.setTextColor(...WHITE);
    // doc.setFontSize(10);
    // doc.text("⤴", pageWidth - margin - 3.8, 34.5);

    // Add WhatsApp share link annotation
    // const whatsappMessage = `Invoice for ${customer?.customerName || "Customer"} - Period: ${dateRange.start === dateRange.end ? dateRange.start : `${dateRange.start} to ${dateRange.end}`} - Total: Rs. ${formatNumberWithCommas(grandTotal, 2)}`;
    // doc.link(pageWidth - margin - 6, 30.5, 5, 5, { 
    //   url: `https://wa.me/?text=${encodeURIComponent(whatsappMessage)}` 
    // });

    // Invoice title banner
    doc.setFillColor(...BRAND_LIGHT);
    doc.roundedRect(margin, 38, pageWidth - margin * 2, 12, 4, 4, "F");
    doc.setFont("helvetica", "bold");
    doc.setFontSize(16);
    doc.setTextColor(...BRAND_GREEN);
    doc.text("INVOICE", pageWidth / 2, 46, { align: "center" });
  };

  // ========== BILL TO & INVOICE DETAILS (Clean Grid) ==========
  const drawDetailsGrid = (startY) => {
    const boxWidth = (pageWidth - margin * 3) / 2;
    doc.setFont("helvetica", "bold");
    doc.setFontSize(11);
    const nameLines = doc.splitTextToSize(customer?.customerName || "All Customers", boxWidth - 12);
    doc.setFont("helvetica", "normal");
    doc.setFontSize(9);
    const address = customer?.customerName ? customer?.address || "No Address Provided" : "";
    const splitAddress = doc.splitTextToSize(address, boxWidth - 12);
    const addressY = 22 + (nameLines.length - 1) * 4.5;
    const boxHeight = Math.max(38, addressY + splitAddress.length * 4 + (customer?.customerGST ? 5 : 0) + (customer?.mobile ? 5 : 0) + 5);

    // Left box - Bill To
    doc.setDrawColor(...DIVIDER);
    doc.setLineWidth(0.25);
    doc.setFillColor(...CARD_BACKGROUND);
    doc.roundedRect(margin, startY, boxWidth, boxHeight, 4, 4, "FD");

    doc.setFont("helvetica", "bold");
    doc.setFontSize(10);
    doc.setTextColor(...BRAND_GREEN);
    doc.text("BILL TO", margin + 5, startY + 8);

    doc.setFont("helvetica", "bold");
    doc.setFontSize(11);
    doc.setTextColor(...TEXT_PRIMARY);
    doc.text(
      nameLines,
      margin + 5,
      startY + 16
    );

    doc.setFont("helvetica", "normal");
    doc.setFontSize(9);
    doc.setTextColor(...TEXT_SECONDARY);
    doc.text(splitAddress, margin + 5, startY + addressY);

    // Customer GST on left side (below address, above phone)
    let nextY = startY + addressY + (splitAddress.length * 4);
    if (customer?.customerGST) {
      doc.setFont("helvetica", "normal");
      doc.setFontSize(8);
      doc.setTextColor(...TEXT_SECONDARY);
      doc.text("GST:", margin + 5, nextY + 3);
      doc.setFont("helvetica", "bold");
      doc.setTextColor(...TEXT_PRIMARY);
      doc.text(customer.customerGST, margin + 15, nextY + 3);
      nextY += 5;
    }

    if (customer?.mobile) {
      doc.setFont("helvetica", "normal");
      doc.setFontSize(9);
      doc.setTextColor(...TEXT_SECONDARY);
      doc.text(` ${customer.mobile}`, margin + 5, nextY + 3);
    }

    // Right box - Invoice Details
    const rightBoxX = margin * 2 + boxWidth;
    doc.setFillColor(...CARD_BACKGROUND);
    doc.roundedRect(rightBoxX, startY, boxWidth, boxHeight, 4, 4, "FD");

    doc.setFont("helvetica", "bold");
    doc.setFontSize(10);
    doc.setTextColor(...BRAND_GREEN);
    doc.text("INVOICE DETAILS", rightBoxX + 5, startY + 8);

    doc.setFont("helvetica", "normal");
    doc.setFontSize(9);
    doc.setTextColor(...TEXT_PRIMARY);

    doc.text("Invoice Date:", rightBoxX + 5, startY + 16);
    doc.setFont("helvetica", "bold");
    const linked = orders.length === 1 && orders[0].swipeSerial ? orders[0] : null;
    doc.text(formatDateForDisplay(linked?.date || new Date()), rightBoxX + 35, startY + 16);
    if (linked) {
      doc.text(linked.swipeType === "invoice" ? "Swipe bill:" : "Swipe order:", rightBoxX + 5, startY + 29);
      doc.text(String(linked.swipeSerial), rightBoxX + 35, startY + 29, { maxWidth: boxWidth - 40 });
    }

    doc.setFont("helvetica", "normal");
    doc.text("Period:", rightBoxX + 5, startY + 22);
    doc.setFont("helvetica", "bold");
    const periodStart = /^\d{4}-\d{2}-\d{2}/.test(dateRange.start) ? formatDateForDisplay(dateRange.start) : dateRange.start;
    const periodEnd = /^\d{4}-\d{2}-\d{2}/.test(dateRange.end) ? formatDateForDisplay(dateRange.end) : dateRange.end;
    const periodText = periodStart === periodEnd ? periodStart : `${periodStart} - ${periodEnd}`;
    const splitPeriod = doc.splitTextToSize(periodText, boxWidth - 40);
    doc.text(splitPeriod, rightBoxX + 35, startY + 22);
    return startY + boxHeight;
  };

  // ========== CALCULATE TOTALS ==========
  let subTotal = 0;
  const productQuantities = {};
  const tableRows = orders.flatMap((order) => {
    return order.items.map((item, idx) => {
      subTotal += item.totalAmount;
      productQuantities[item.product] =
        (productQuantities[item.product] || 0) + item.quantity;

      if (customer?.customerName) {
        return [
          idx === 0 ? formatDateForDisplay(order.date) : "",
          item.product,
          `${item.quantity} ${kg.includes(item.product) ? "Kg" : "L"}`,
          `Rs. ${formatNumberWithCommas(item.ratePerUnit, 2)}`,
          `Rs. ${formatNumberWithCommas(item.totalAmount, 2)}`,
        ];
      } else {
        return [
          idx === 0 ? formatDateForDisplay(order.date) : "",
          idx === 0 ? order.customerName : "",
          item.product,
          `${item.quantity} ${kg.includes(item.product) ? "Kg" : "L"}`,
          `Rs. ${formatNumberWithCommas(item.ratePerUnit, 2)}`,
          `Rs. ${formatNumberWithCommas(item.totalAmount, 2)}`,
        ];
      }
    });
  });

  const taxAmount = 0;
  const grandTotal = subTotal + taxAmount;

  // ========== RENDER DOCUMENT ==========
  drawHeader();
  const detailsBottom = drawDetailsGrid(56);

  // ========== ITEMS TABLE (Modern Design) ==========
  const tableStartY = detailsBottom + 8;

  if (customer?.customerName) {
    autoTable(doc, {
      rowPageBreak: "avoid",
      startY: tableStartY,
      margin: { left: margin, right: margin, bottom: 25 },
      head: [["Date", "Product", "Quantity", "Rate", "Amount"]],
      body: tableRows,
      theme: "plain",
      headStyles: {
        fillColor: BRAND_GREEN,
        textColor: WHITE,
        fontSize: 10,
        fontStyle: "bold",
        halign: "center",
        cellPadding: { top: 4, bottom: 4, left: 3, right: 3 },
      },
      bodyStyles: {
        fontSize: 9,
        textColor: TEXT_PRIMARY,
        cellPadding: { top: 3, bottom: 3, left: 3, right: 3 },
      },
      alternateRowStyles: {
        fillColor: CARD_BACKGROUND,
      },
      columnStyles: {
        0: { cellWidth: 32, halign: "left" },
        1: { cellWidth: "auto", halign: "left" },
        2: { cellWidth: 28, halign: "center" },
        3: { cellWidth: 32, halign: "right" },
        4: { cellWidth: 36, halign: "right", fontStyle: "bold" },
      },
      didParseCell: ({ section, column, cell }) => {
        if (section === "head") cell.styles.halign = column.index < (customer?.customerName ? 2 : 3) ? "left" : column.index === (customer?.customerName ? 2 : 3) ? "center" : "right";
      },
      styles: {
        valign: "middle",
        lineColor: DIVIDER,
        lineWidth: { bottom: 0.15 },
      },
    });
  } else {
    autoTable(doc, {
      rowPageBreak: "avoid",
      startY: tableStartY,
      margin: { left: margin, right: margin, bottom: 25 },
      head: [["Date", "Customer", "Product", "Qty", "Rate", "Amount"]],
      body: tableRows,
      theme: "plain",
      headStyles: {
        fillColor: BRAND_GREEN,
        textColor: WHITE,
        fontSize: 10,
        fontStyle: "bold",
        halign: "center",
        cellPadding: { top: 4, bottom: 4, left: 3, right: 3 },
      },
      bodyStyles: {
        fontSize: 9,
        textColor: TEXT_PRIMARY,
        cellPadding: { top: 3, bottom: 3, left: 3, right: 3 },
      },
      alternateRowStyles: {
        fillColor: CARD_BACKGROUND,
      },
      columnStyles: {
        0: { cellWidth: 28, halign: "left" },
        1: { cellWidth: "auto", halign: "left" },
        2: { cellWidth: "auto", halign: "left" },
        3: { cellWidth: 22, halign: "center" },
        4: { cellWidth: 28, halign: "right" },
        5: { cellWidth: 32, halign: "right", fontStyle: "bold" },
      },
      didParseCell: ({ section, column, cell }) => {
        if (section === "head") cell.styles.halign = column.index < (customer?.customerName ? 2 : 3) ? "left" : column.index === (customer?.customerName ? 2 : 3) ? "center" : "right";
      },
      styles: {
        valign: "middle",
        lineColor: DIVIDER,
        lineWidth: { bottom: 0.15 },
      },
    });
  }

  let finalY = doc.lastAutoTable.finalY + 10;
  const summaryHeight = Math.max(42, 12 + Object.keys(productQuantities).length * 5);
  if (finalY + summaryHeight > pageHeight - 25) {
    doc.addPage();
    finalY = 25;
  }

  // ========== PRODUCT SUMMARY & TOTAL SECTION (Side by Side) ==========
  const summaryWidth = 80;
  const summaryX = pageWidth - margin - summaryWidth;

  // Product Summary on the left
  doc.setFont("helvetica", "bold");
  doc.setFontSize(11);
  doc.setTextColor(...BRAND_GREEN);
  doc.text("PRODUCT SUMMARY", margin, finalY);

  doc.setFont("helvetica", "normal");
  doc.setFontSize(9);
  doc.setTextColor(...TEXT_PRIMARY);
  let itemY = finalY + 7;
  Object.entries(productQuantities).forEach(([name, qty]) => {
    doc.setTextColor(...TEXT_SECONDARY);
    doc.text("•", margin, itemY);
    doc.setTextColor(...TEXT_PRIMARY);
    doc.text(
      `${name}: ${qty.toFixed(2)} ${kg.includes(name) ? "Kg" : "L"}`,
      margin + 4,
      itemY
    );
    itemY += 5;
  });

  // Total Summary on the right (Minimal Card Design)
  doc.setDrawColor(...DIVIDER);
  doc.setLineWidth(0.25);
  doc.setFillColor(...CARD_BACKGROUND);
  doc.roundedRect(summaryX, finalY - 5, summaryWidth, 42, 4, 4, "FD");

  // Sub-total
  doc.setFont("helvetica", "normal");
  doc.setFontSize(10);
  doc.setTextColor(...TEXT_PRIMARY);
  doc.text("Subtotal", summaryX + 5, finalY + 5);
  doc.text(
    `Rs. ${formatNumberWithCommas(subTotal, 2)}`,
    pageWidth - margin - 5,
    finalY + 5,
    { align: "right" }
  );

  // GST
  doc.text("GST (5%)", summaryX + 5, finalY + 13);
  doc.setTextColor(...TEXT_SECONDARY);
  doc.text("Not Applicable", pageWidth - margin - 5, finalY + 13, {
    align: "right",
  });

  // Divider
  doc.setDrawColor(...DIVIDER);
  doc.line(summaryX + 5, finalY + 18, pageWidth - margin - 5, finalY + 18);

  // Grand Total (Highlighted)
  doc.setFillColor(...BRAND_GREEN);
  doc.roundedRect(summaryX + 2, finalY + 22, summaryWidth - 4, 13, 3, 3, "F");

  doc.setFont("helvetica", "bold");
  doc.setFontSize(8);
  doc.setTextColor(...WHITE);
  doc.text("TOTAL AMOUNT", summaryX + 5, finalY + 31);
  doc.setFontSize(11);
  doc.text(
    `Rs. ${formatNumberWithCommas(grandTotal, 2)}`,
    pageWidth - margin - 5,
    finalY + 31,
    { align: "right" }
  );

  // ========== CHECK IF PAYMENT SECTION FITS ON CURRENT PAGE ==========
  const paymentSectionHeight = 65; // Payment box (45) + signature (15) + margins
  let paymentY = finalY + summaryHeight + 8;

  // If payment section would overflow, start on new page
  if (paymentY + paymentSectionHeight > pageHeight - 20) {
    doc.addPage();
    paymentY = 20;
  }

   // ========== PAYMENT SECTION (UPI/QR) - VERTICAL LAYOUT ==========
  const paymentBoxX = margin;
  const paymentBoxW = 35;      // narrow box
  const paymentBoxH = 45;      // slightly taller to accommodate button
  const paymentBoxPadding = 3;

  // Payment box background
  doc.setFillColor(...BRAND_LIGHT);
  doc.roundedRect(paymentBoxX, paymentY, paymentBoxW, paymentBoxH, 3, 3, "F");

  // Title
  doc.setFont("helvetica", "bold");
  doc.setFontSize(8);
  doc.setTextColor(...BRAND_GREEN);
  doc.text("PAYMENT OPTIONS", paymentBoxX + paymentBoxPadding, paymentY + 7);

  // ===== UPI Button (clickable) =====
  const buttonX = paymentBoxX + paymentBoxPadding;
  const buttonY = paymentY + 10;
  const buttonW = paymentBoxW - 2 * paymentBoxPadding; // 29
  const buttonH = 6;

  // Button background (green)
  doc.setFillColor(...BRAND_GREEN);
  doc.roundedRect(buttonX, buttonY, buttonW, buttonH, 1.5, 1.5, "F");

  // Button text
  doc.setFont("helvetica", "bold");
  doc.setFontSize(7);
  doc.setTextColor(...WHITE);
  doc.text("Pay via UPI", buttonX + buttonW / 2, buttonY + 4, {
    align: "center",
  });

  // Make the button clickable (link covers entire button)
  const upiLink = buildUPILink(grandTotal);
  doc.link(buttonX, buttonY, buttonW, buttonH, { url: upiLink });

  // "or" separator
  doc.setFontSize(7);
  doc.setFont("helvetica", "normal");
  doc.setTextColor(...TEXT_SECONDARY);
  doc.text("or scan QR", paymentBoxX + paymentBoxW / 2, paymentY + 20, {
    align: "center",
  });

  // QR Code – centered below the button
  const qrSize = 20;
  const qrX = paymentBoxX + (paymentBoxW - qrSize) / 2;
  const qrY = paymentY + 22;
  const qrDataUrl = await QRCode.toDataURL(upiLink, { width: 200 });
  doc.addImage(qrDataUrl, "PNG", qrX, qrY, qrSize, qrSize);

  // "Scan to Pay" caption below QR
  // doc.setFontSize(6);
  // doc.setFont("helvetica", "normal");
  // doc.setTextColor(...TEXT_SECONDARY);
  // doc.text("Scan to Pay", paymentBoxX + paymentBoxW / 2, qrY + qrSize + 3, {
  //   align: "center",
  // });
  

  // ========== SIGNATURE SECTION ==========
  const sigY = paymentY + paymentBoxH + 8; // 8px gap after the box
  doc.setDrawColor(...DIVIDER);
  doc.line(pageWidth - margin - 50, sigY, pageWidth - margin, sigY);
  doc.setFont("helvetica", "normal");
  doc.setFontSize(9);
  doc.setTextColor(...TEXT_PRIMARY);
  doc.text("Authorized Signature", pageWidth - margin - 25, sigY + 6, {
    align: "center",
  });

  // ========== FOOTER ==========
  const footerY = pageHeight - 15;
  doc.setFillColor(...BRAND_GREEN);
  doc.rect(0, footerY, pageWidth, 3, "F");

  doc.setFontSize(7);
  doc.setTextColor(...TEXT_SECONDARY);
  doc.text(
    "Thank you for being a valuable customer!",
    pageWidth / 2,
    footerY + 7,
    { align: "center" }
  );

  // Save PDF
  addMagizhWatermark(doc);
  doc.save(reportFilename("Invoice", customer?.customerName || "All Customers", orders.map(order => order.date)));
};
