import { useEffect, useMemo, useState } from "react";
import * as XLSX from "xlsx";
import jsPDF from "jspdf";
import autoTable from "jspdf-autotable";
import { financeApi, calendarApi, academicsApi, studentsApi, otherPaymentsApi } from "../../services/api";
import Breadcrumb from "../../components/Breadcrumb";
import TableSkeleton from "../../components/TableSkeleton";
import Pagination from "../../components/Pagination";
import logoImage from "../../assets/junda_high_logo.svg";

// Exact money display: keeps cents when present, never rounds a figure like 30,000 down.
const currency = (value) =>
  Number(value || 0).toLocaleString("en-KE", {
    minimumFractionDigits: 0,
    maximumFractionDigits: 2,
  });

// Legacy MPESA is kept so old payments still display correctly.
const METHOD_LABEL = {
  MPESA: "M-Pesa",
  PAYBILL: "M-Pesa Paybill",
  TILL: "M-Pesa Till",
  SENDMONEY: "M-Pesa Send Money",
  BANK: "Bank",
  CASH: "Cash",
  CHEQUE: "Cheque",
};

const METHOD_BADGE = {
  MPESA: "badge-success",
  PAYBILL: "badge-success",
  TILL: "badge-success",
  SENDMONEY: "badge-success",
  BANK: "badge-blue",
  CASH: "badge-gold",
  CHEQUE: "badge-neutral",
};

const METHOD_ICON = {
  MPESA: "bi-phone",
  PAYBILL: "bi-receipt",
  TILL: "bi-shop",
  SENDMONEY: "bi-send",
  BANK: "bi-building",
  CASH: "bi-cash",
  CHEQUE: "bi-file-text",
};

// Categories for non-fee items (must match ChargeItem.Category on the backend).
const CATEGORY_LABEL = {
  UNIFORM: "Uniform & Wear",
  ADMISSION: "Admission",
  HOLIDAY_TUITION: "Holiday Tuition",
  TRIP: "Trip / Tour",
  OTHER: "Other",
};

// Methods where the M-Pesa confirmation code is mandatory (matches the backend).
const CODE_REQUIRED_METHODS = ["PAYBILL", "TILL", "SENDMONEY"];
const MPESA_CODE_REGEX = /^[A-Z0-9]{10}$/;

// ---- Receipt PDF theme (matches the report card) ----
const RECEIPT_SCHOOL_NAME = "JUNDA HIGH SCHOOL";
const RECEIPT_ADDRESS_LINE_1 = "P.O BOX 87073-80100, MOMBASA";
const RECEIPT_ADDRESS_LINE_2 = "Email: jundahighschool83@gmail.com";
const RECEIPT_MOTTO = "STRIVE TO EXCELL";
const RC_NAVY = [31, 56, 100];
const RC_GREY = [242, 242, 242];
const RC_BORDER = [166, 166, 166];
const RC_BLACK = [0, 0, 0];

// Positive = still owes, negative = prepaid credit, 0 = fully paid.
// Used on the on-screen receipt and the PDF (which is also what gets printed).
const describeBalance = (balance) => {
  const b = Number(balance || 0);
  if (b > 0) return { label: "Balance Remaining", value: `KES ${currency(b)}`, tone: "owing" };
  if (b < 0) return { label: "Prepaid Credit", value: `KES ${currency(Math.abs(b))}`, tone: "credit" };
  return { label: "Balance", value: "KES 0 (Fully paid)", tone: "clear" };
};

// Groups a flat list of Invoice objects (from InvoiceSerializer) into
// one entry per student, keyed by admission_no.
const groupInvoicesByStudent = (invoiceList) => {
  const byAdmission = new Map();
  invoiceList.forEach((inv) => {
    if (!byAdmission.has(inv.admission_no)) {
      byAdmission.set(inv.admission_no, {
        admission_no: inv.admission_no,
        student_name: inv.student_name,
        invoices: [],
      });
    }
    byAdmission.get(inv.admission_no).invoices.push(inv);
  });
  return Array.from(byAdmission.values());
};

// Pulls the first readable message out of a DRF error response.
const firstErrorMessage = (d, fallback) => {
  if (!d) return fallback;
  if (typeof d === "string") return d;
  if (d.detail) return d.detail;
  const v = Object.values(d).flat()[0];
  if (v && typeof v === "object") {
    const inner = Object.values(v).flat()[0];
    return typeof inner === "string" ? inner : fallback;
  }
  return typeof v === "string" ? v : fallback;
};

// Shared helper: load the Masomo logo as a base64 data URL
const getImageBase64 = (url) => {
  return new Promise((resolve) => {
    const img = new Image();
    img.crossOrigin = "Anonymous";
    img.src = url;
    img.onload = () => {
      const canvas = document.createElement("canvas");
      canvas.width = img.width;
      canvas.height = img.height;
      const ctx = canvas.getContext("2d");
      ctx.drawImage(img, 0, 0);
      resolve(canvas.toDataURL("image/png"));
    };
    img.onerror = () => resolve(null);
  });
};

// Draws the logo at its natural aspect ratio (never squashed).
const placeLogo = (doc, logo, x, y, maxH, maxW) => {
  if (!logo) return;
  const props = doc.getImageProperties(logo);
  const ratio = props.width / props.height;
  let h = maxH;
  let w = h * ratio;
  if (w > maxW) {
    w = maxW;
    h = w / ratio;
  }
  doc.addImage(logo, "PNG", x, y, w, h);
};

const EMPTY_OTHER_LINE = { item_id: "", quantity: 1, unit_price: "" };

export default function FinancePayments() {
  // ---------------------------------------------------------------------
  // TABS - "payment" (record a fee payment + receipt) | "payments" (history)
  //        | "edit" (correct a wrongly recorded payment by receipt no.)
  //        | "alumni" | "other" (uniform, admission, holiday tuition, trips...)
  // ---------------------------------------------------------------------
  const [activeTab, setActiveTab] = useState("payment");

  // ---------------------------------------------------------------------
  // STEP 1 - find a student by admission number / name, then SELECT them
  // ---------------------------------------------------------------------
  const [studentQuery, setStudentQuery] = useState("");
  const [debouncedStudentQuery, setDebouncedStudentQuery] = useState("");
  const [studentSearchLoading, setStudentSearchLoading] = useState(false);
  const [studentResults, setStudentResults] = useState([]); // [{admission_no, student_name, invoices:[]}]
  const [selectedAdmission, setSelectedAdmission] = useState(null);
  const [studentSearchError, setStudentSearchError] = useState("");

  useEffect(() => {
    const t = setTimeout(() => setDebouncedStudentQuery(studentQuery.trim()), 350);
    return () => clearTimeout(t);
  }, [studentQuery]);

  const runStudentSearch = async (term) => {
    if (!term) {
      setStudentResults([]);
      setSelectedAdmission(null);
      return;
    }
    setStudentSearchLoading(true);
    setStudentSearchError("");
    try {
      const { data } = await financeApi.invoices({ search: term, page_size: 200 });
      const rows = data.results ?? data;
      const outstanding = rows.filter((inv) => Number(inv.balance) > 0);
      const grouped = groupInvoicesByStudent(outstanding);
      setStudentResults(grouped);
      // exactly one match -> auto-select; otherwise keep the current pick if it is still listed
      if (grouped.length === 1) {
        setSelectedAdmission(grouped[0].admission_no);
      } else if (!grouped.some((g) => g.admission_no === selectedAdmission)) {
        setSelectedAdmission(null);
      }
      if (grouped.length === 0) {
        setStudentSearchError("No matching student with an outstanding balance was found.");
      }
    } catch (err) {
      setStudentSearchError("Could not search invoices. Please try again.");
    } finally {
      setStudentSearchLoading(false);
    }
  };

  useEffect(() => {
    runStudentSearch(debouncedStudentQuery);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [debouncedStudentQuery]);

  const clearStudentSearch = () => {
    setStudentQuery("");
    setDebouncedStudentQuery("");
    setStudentResults([]);
    setSelectedAdmission(null);
    setStudentSearchError("");
  };

  // ---------------------------------------------------------------------
  // STEP 2 - ONE Pay Balance button. The backend
  // (services.record_bulk_payment) splits the amount across the student's
  // unpaid invoices oldest-first; any excess is kept as prepaid credit.
  // ---------------------------------------------------------------------
  const [payingBalance, setPayingBalance] = useState(null); // { admission_no, student_name, totalOwed }
  const [paymentDraft, setPaymentDraft] = useState({ amount: "", method: "PAYBILL", reference: "" });
  const [recording, setRecording] = useState(false);
  const [paymentError, setPaymentError] = useState("");

  // Bank-style verification step shown BEFORE the payment is actually recorded.
  const [showConfirm, setShowConfirm] = useState(false);
  const [confirmChecked, setConfirmChecked] = useState(false);

  const openBalancePaymentPanel = (student, totalOwed) => {
    setPayingBalance({
      admission_no: student.admission_no,
      student_name: student.student_name,
      totalOwed,
    });
    // Amount starts EMPTY on purpose: the cashier must type what was actually
    // received, instead of accepting a prefilled balance.
    setPaymentDraft({ amount: "", method: "PAYBILL", reference: "" });
    setPaymentError("");
    setShowConfirm(false);
    setConfirmChecked(false);
  };

  const closePaymentPanel = () => {
    if (recording) return; // never close while a payment is being saved
    setPayingBalance(null);
    setPaymentError("");
    setShowConfirm(false);
    setConfirmChecked(false);
  };

  const amountNumber = Number(paymentDraft.amount || 0);
  // Blank, zero, negative or non-numeric amounts are never accepted.
  const amountIsValid =
    String(paymentDraft.amount ?? "").trim() !== "" && Number.isFinite(amountNumber) && amountNumber > 0;
  const activeBalanceDue = payingBalance ? payingBalance.totalOwed : 0;
  const excessOverBalance = amountNumber > activeBalanceDue ? amountNumber - activeBalanceDue : 0;
  // What the student will still owe (or hold as credit, if negative) after this payment.
  const balanceAfterPayment = activeBalanceDue - amountNumber;

  const codeRequired = CODE_REQUIRED_METHODS.includes(paymentDraft.method);

  // ---------------------------------------------------------------------
  // STEP 3 - receipt (fetched from the backend, includes QR + allocations + balance)
  // Used by BOTH fee payments and "other" payments (receipt.kind === "OTHER").
  // ---------------------------------------------------------------------
  const [receipt, setReceipt] = useState(null);
  const [receiptLoading, setReceiptLoading] = useState(false);

  const [message, setMessage] = useState("");
  const [messageType, setMessageType] = useState("info");

  // Form submit only validates, then opens the verification popup.
  const requestConfirmation = (e) => {
    e.preventDefault();
    if (!payingBalance || recording) return;
    if (!amountIsValid) {
      setPaymentError("Enter the amount received. It cannot be blank or zero.");
      return;
    }
    if (CODE_REQUIRED_METHODS.includes(paymentDraft.method)) {
      const code = paymentDraft.reference.trim().toUpperCase();
      if (!MPESA_CODE_REGEX.test(code)) {
        setPaymentError("Enter the 10-character M-Pesa confirmation code.");
        return;
      }
    }
    setPaymentError("");
    setConfirmChecked(false);
    setShowConfirm(true);
  };

  const cancelConfirmation = () => {
    if (recording) return;
    setShowConfirm(false);
    setConfirmChecked(false);
  };

  // Runs only after the cashier verifies and confirms in the popup.
  const submitPayment = async () => {
    if (!payingBalance || recording) return;
    if (!amountIsValid) {
      setShowConfirm(false);
      setPaymentError("Enter the amount received. It cannot be blank or zero.");
      return;
    }
    setRecording(true);
    setPaymentError("");
    try {
      const reference = CODE_REQUIRED_METHODS.includes(paymentDraft.method)
        ? paymentDraft.reference.trim().toUpperCase()
        : paymentDraft.reference.trim();

      const { data } = await financeApi.recordBulkPayment({
        admission_no: payingBalance.admission_no,
        amount: paymentDraft.amount,
        method: paymentDraft.method,
        reference,
      });

      // Accuracy check: what the server recorded must equal what was typed
      const recordedTotal = (data.payments || []).reduce((sum, p) => sum + Number(p.amount), 0);
      const mismatch = Math.abs(recordedTotal - amountNumber) > 0.005;

      setReceiptLoading(true);
      const { data: receiptData } = await financeApi.paymentReceipt(data.last_payment_id);
      setReceipt({ ...receiptData, excess: excessOverBalance, payment_id: data.last_payment_id });

      const studentName = payingBalance.student_name;
      setPayingBalance(null);

      if (mismatch) {
        setMessage(
          `WARNING: you entered KES ${currency(amountNumber)} but KES ${currency(recordedTotal)} was recorded. Please verify before giving out the receipt.`
        );
        setMessageType("danger");
      } else {
        setMessage(
          `Payment of KES ${currency(recordedTotal)} recorded for ${studentName}. The receipt is ready below.`
        );
        setMessageType("success");
      }

      // refresh this student's outstanding invoices and the history table
      runStudentSearch(debouncedStudentQuery);
      loadPayments(1);
    } catch (err) {
      const d = err.response?.data;
      setPaymentError(
        d?.detail ||
          d?.reference?.[0] ||
          d?.method?.[0] ||
          d?.amount?.[0] ||
          (d ? JSON.stringify(d) : "Could not record this payment.")
      );
    } finally {
      setRecording(false);
      setReceiptLoading(false);
      setShowConfirm(false);
      setConfirmChecked(false);
    }
  };

  // ---- Build the professional A5 receipt PDF. ALWAYS exactly ONE page. ----
  // Compact fonts, fixed-position bottom block (QR + stamp + signatures +
  // copyright footer), and no addPage() anywhere - so it can never spill
  // onto a second page. Long "Applied to" lists switch to a two-column grid.
  //
  // This is the SINGLE source of truth for the receipt layout: the download
  // button saves it, and the print button prints the very same document, so
  // the two are always identical.
  //
  // r.kind === "OTHER" (uniform, admission, tours...) has no fee balance row,
  // and its "allocations" are the purchased items.
  const buildReceiptPdf = async (r) => {
    const isOther = r.kind === "OTHER";
    const doc = new jsPDF({ orientation: "portrait", unit: "mm", format: "a5" });
    const pageWidth = doc.internal.pageSize.getWidth(); // 148
    const pageHeight = doc.internal.pageSize.getHeight(); // 210
    const marginX = 10;
    const year = new Date().getFullYear();

    const base64Logo = await getImageBase64(logoImage);

    // --- Header (same look as the report card): logo left, school details centred ---
    if (base64Logo) {
      const props = doc.getImageProperties(base64Logo);
      const ratio = props.width / props.height || 1;
      const maxH = 13;
      const maxW = 28;
      let drawW = maxH * ratio;
      let drawH = maxH;
      if (drawW > maxW) {
        drawW = maxW;
        drawH = drawW / ratio;
      }
      doc.addImage(base64Logo, "PNG", marginX, 6 + (maxH - drawH) / 2, drawW, drawH);
    }

    doc.setFont("helvetica", "bold");
    doc.setFontSize(15);
    doc.setTextColor(...RC_NAVY);
    doc.text(RECEIPT_SCHOOL_NAME, pageWidth / 2, 12, { align: "center" });

    doc.setFont("helvetica", "normal");
    doc.setFontSize(6.5);
    doc.setTextColor(...RC_BLACK);
    doc.text(RECEIPT_ADDRESS_LINE_1, pageWidth / 2, 16.5, { align: "center" });
    doc.text(RECEIPT_ADDRESS_LINE_2, pageWidth / 2, 19.5, { align: "center" });

    doc.setFont("helvetica", "italic");
    doc.setFontSize(6.5);
    doc.setTextColor(110, 110, 110);
    doc.text(RECEIPT_MOTTO, pageWidth / 2, 22.8, { align: "center" });

    doc.setFont("helvetica", "normal");
    doc.setFontSize(5.5);
    doc.setTextColor(110, 110, 110);
    doc.text(
      `Generated ${new Date().toLocaleDateString("en-KE", { year: "numeric", month: "long", day: "numeric" })}`,
      pageWidth - marginX,
      8.5,
      { align: "right" }
    );

    doc.setDrawColor(...RC_NAVY);
    doc.setLineWidth(0.6);
    doc.line(marginX, 25.5, pageWidth - marginX, 25.5);

    // --- Title ---
    doc.setFont("helvetica", "bold");
    doc.setFontSize(9.5);
    doc.setTextColor(...RC_NAVY);
    doc.text(isOther ? "OFFICIAL RECEIPT" : "OFFICIAL PAYMENT RECEIPT", pageWidth / 2, 31, { align: "center" });

    // --- Receipt number + date strip ---
    doc.setFont("helvetica", "normal");
    doc.setFontSize(7.5);
    doc.setTextColor(...RC_BLACK);
    doc.text(`Receipt No: ${r.receipt_no}`, marginX, 36.5);
    doc.text(`Date: ${new Date(r.paid_at).toLocaleString("en-KE")}`, pageWidth - marginX, 36.5, {
      align: "right",
    });

    // --- Info table ---
    // Fee receipts: balance row (index 5) is red when the student still owes,
    // green when prepaid. Other-payment receipts have no balance row at all.
    const bal = describeBalance(r.balance);
    const BALANCE_ROW_INDEX = isOther ? -1 : 5;

    const rows = [
      [isOther ? "Student / Payer" : "Student", r.student_name],
      ["Admission No", r.admission_no],
      ["Current Class", r.classroom || "-"],
      ["Term", r.term || "-"],
      ["Amount Paid", `KES ${currency(r.amount)}`],
      ...(isOther ? [] : [[bal.label, bal.value]]),
      ["Method", METHOD_LABEL[r.method] || r.method],
      ["Reference", r.reference || "-"],
      ["Recorded By", r.recorded_by_name || "-"],
    ];

    autoTable(doc, {
      startY: 39.5,
      margin: { left: marginX, right: marginX },
      pageBreak: "avoid",
      body: rows,
      theme: "grid",
      styles: {
        font: "helvetica",
        fontSize: 7.5,
        cellPadding: 1.3,
        lineColor: RC_BORDER,
        lineWidth: 0.2,
        textColor: RC_BLACK,
        overflow: "ellipsize",
      },
      columnStyles: {
        0: { fontStyle: "bold", cellWidth: 30, fillColor: RC_GREY },
        1: { cellWidth: "auto" },
      },
      didParseCell: (data) => {
        if (data.section === "body" && data.row.index === BALANCE_ROW_INDEX) {
          data.cell.styles.fontStyle = "bold";
          if (data.column.index === 1) {
            data.cell.styles.textColor =
              bal.tone === "owing"
                ? [185, 28, 28]
                : bal.tone === "credit"
                ? [22, 101, 52]
                : RC_BLACK;
          }
        }
      },
    });

    // --- Breakdown: which terms (fees) or which items (other) this payment covers ---
    const showBreakdown = r.allocations && (isOther ? r.allocations.length >= 1 : r.allocations.length > 1);
    if (showBreakdown) {
      const allocs = r.allocations;
      const firstHead = isOther ? "Item" : "Applied To";
      let head;
      let body;
      if (allocs.length > 5) {
        // two side-by-side columns keep long lists short
        const half = Math.ceil(allocs.length / 2);
        head = [[firstHead, "Amount (KES)", firstHead, "Amount (KES)"]];
        body = Array.from({ length: half }, (_, i) => {
          const left = allocs[i];
          const right = allocs[i + half];
          return [
            left.term,
            currency(left.amount),
            right ? right.term : "",
            right ? currency(right.amount) : "",
          ];
        });
      } else {
        head = [[firstHead, "Amount (KES)"]];
        body = allocs.map((a) => [a.term, currency(a.amount)]);
      }

      autoTable(doc, {
        startY: doc.lastAutoTable.finalY + 3,
        margin: { left: marginX, right: marginX },
        pageBreak: "avoid",
        head,
        body,
        theme: "grid",
        styles: {
          font: "helvetica",
          fontSize: 6.8,
          cellPadding: 1,
          overflow: "ellipsize",
          textColor: RC_BLACK,
          lineColor: [191, 191, 191],
          lineWidth: 0.2,
        },
        headStyles: { fillColor: RC_NAVY, textColor: [255, 255, 255], fontStyle: "bold", lineColor: RC_NAVY },
        alternateRowStyles: { fillColor: RC_GREY },
        columnStyles:
          allocs.length > 5 ? { 1: { halign: "right" }, 3: { halign: "right" } } : { 1: { halign: "right" } },
      });
    }

    let cursorY = doc.lastAutoTable.finalY + 4;

    // --- Excess / overpayment note (fee receipts only) ---
    if (r.excess > 0) {
      doc.setFont("helvetica", "normal");
      doc.setFontSize(7);
      doc.setTextColor(25, 135, 84);
      const note = doc.splitTextToSize(
        `This payment exceeds the amount due by KES ${currency(r.excess)}. The excess has been ` +
          `recorded as a credit and will automatically reduce the student's next invoice.`,
        pageWidth - marginX * 2
      );
      doc.text(note, marginX, cursorY);
      cursorY += note.length * 3.2;
    }

    // ================================================================
    // BOTTOM BLOCK - pinned to fixed positions from the page bottom:
    //   QR + stamp row  ->  signatures  ->  copyright footer
    // ================================================================
    const footerLineY = pageHeight - 15;
    const sigY = footerLineY - 12;
    const qrSize = 28;
    const qrX = marginX;
    const qrY = sigY - qrSize - 10;

    if (r.qr_code_base64) {
      doc.addImage(`data:image/png;base64,${r.qr_code_base64}`, "PNG", qrX, qrY, qrSize, qrSize);
      doc.setFont("helvetica", "normal");
      doc.setFontSize(6);
      doc.setTextColor(110, 110, 110);
      doc.text("Scan to verify this receipt", qrX + qrSize / 2, qrY + qrSize + 3, { align: "center" });
    } else {
      doc.setDrawColor(...RC_BORDER);
      doc.setLineWidth(0.2);
      doc.rect(qrX, qrY, qrSize, qrSize);
      doc.setFont("helvetica", "normal");
      doc.setFontSize(6);
      doc.setTextColor(110, 110, 110);
      doc.text("Verification QR", qrX + qrSize / 2, qrY + qrSize / 2 - 1, { align: "center" });
      doc.text("unavailable", qrX + qrSize / 2, qrY + qrSize / 2 + 3, { align: "center" });
    }

    // Official stamp box, same row as the QR
    const stampX = qrX + qrSize + 5;
    const stampWidth = pageWidth - stampX - marginX;

    doc.setDrawColor(...RC_BLACK);
    doc.setLineWidth(0.25);
    doc.rect(stampX, qrY, stampWidth, qrSize);

    doc.setFont("helvetica", "bold");
    doc.setFontSize(7);
    doc.setTextColor(...RC_BLACK);
    doc.text("Official School Stamp", stampX + stampWidth / 2, qrY + 5, { align: "center" });
    doc.setFont("helvetica", "normal");
    doc.setFontSize(6);
    doc.setTextColor(120, 120, 120);
    doc.text("(Stamp here)", stampX + stampWidth / 2, qrY + qrSize / 2 + 2, { align: "center" });

    // Signature lines
    doc.setDrawColor(...RC_BLACK);
    doc.setLineWidth(0.25);
    doc.setFont("helvetica", "bold");
    doc.setFontSize(7);
    doc.setTextColor(...RC_BLACK);
    doc.text("Finance Officer's Signature:", marginX, sigY);
    doc.line(marginX, sigY + 6, pageWidth / 2 - 3, sigY + 6);
    doc.text("Principal's Signature:", pageWidth / 2 + 3, sigY);
    doc.line(pageWidth / 2 + 3, sigY + 6, pageWidth - marginX, sigY + 6);

    // Copyright / anti-duplication footer (always on the page)
    doc.setDrawColor(...RC_BLACK);
    doc.setLineWidth(0.15);
    doc.line(marginX, footerLineY, pageWidth - marginX, footerLineY);

    doc.setFont("helvetica", "bold");
    doc.setFontSize(6);
    doc.setTextColor(...RC_BLACK);
    doc.text(`© ${year} Junda High School Shanzu. All rights reserved.`, marginX, footerLineY + 4);

    doc.setFont("helvetica", "italic");
    doc.setFontSize(5.5);
    doc.setTextColor(90, 90, 90);
    doc.text("Powered by Masomo Portal (www.masomoportal.com)", pageWidth - marginX, footerLineY + 4, { align: "right" });

    doc.setFont("helvetica", "normal");
    doc.setFontSize(5.2);
    doc.text(
      "This is an official payment receipt. Duplication  is prohibited.",
      marginX,
      footerLineY + 7.5
    );

    // --- Marketing line, directly below the Finance Department footer ---
    doc.setFont("helvetica", "italic");
    doc.setFontSize(5.5);
    doc.setTextColor(90, 90, 90);

    return doc;
  };

  // ---- Download the receipt PDF ----
  const downloadReceiptPdf = async (r) => {
    const doc = await buildReceiptPdf(r);
    doc.save(`receipt_${r.receipt_no}.pdf`);
  };

  // ---- Print a receipt (from the receipt panel or a history list) ----
  // Prints the exact same PDF that the download button produces.
  // payment = { id, kind? } - kind "OTHER" loads it from the other-payments endpoint.
  // printingReceiptId is a string key like "fee-12" / "other-12" so ids never clash.
  const [printingReceiptId, setPrintingReceiptId] = useState(null);
  const printKey = (payment) => `${payment.kind === "OTHER" ? "other" : "fee"}-${payment.id}`;

  const handlePrintPaymentReceipt = async (payment) => {
    try {
      setPrintingReceiptId(printKey(payment));
      const { data: r } =
        payment.kind === "OTHER"
          ? await otherPaymentsApi.receipt(payment.id)
          : await financeApi.paymentReceipt(payment.id);

      // Same PDF as the download, so print and download always match
      const doc = await buildReceiptPdf(r);
      const blobUrl = URL.createObjectURL(doc.output("blob"));

      const iframe = document.createElement("iframe");
      iframe.style.position = "fixed";
      iframe.style.right = "0";
      iframe.style.bottom = "0";
      iframe.style.width = "1px";
      iframe.style.height = "1px";
      iframe.style.border = "0";
      iframe.style.opacity = "0";
      iframe.style.pointerEvents = "none";
      iframe.src = blobUrl;

      const cleanup = () => {
        setTimeout(() => {
          if (iframe.parentNode) iframe.parentNode.removeChild(iframe);
          URL.revokeObjectURL(blobUrl);
        }, 60000); // keep alive long enough for the print dialog
      };

      iframe.onload = () => {
        setTimeout(() => {
          try {
            iframe.contentWindow.focus();
            iframe.contentWindow.print();
          } catch (e) {
            // Fallback: open the PDF in a tab so the user can print from there
            window.open(blobUrl, "_blank");
          } finally {
            cleanup();
          }
        }, 300);
      };

      document.body.appendChild(iframe);
    } catch (err) {
      setMessage("Could not prepare the receipt for printing.");
      setMessageType("danger");
    } finally {
      setPrintingReceiptId(null);
    }
  };

  // ---------------------------------------------------------------------
  // EDIT PAYMENT TAB - look a receipt up by its number, correct it, save.
  // The backend (services.edit_finance_receipt) voids the old receipt and
  // re-records the corrected one in a single transaction, so invoices,
  // balances and reports all stay accurate.
  // ---------------------------------------------------------------------
  const [editReceiptNo, setEditReceiptNo] = useState("");
  const [editLoading, setEditLoading] = useState(false);
  const [editLookupError, setEditLookupError] = useState("");
  const [editOriginal, setEditOriginal] = useState(null); // receipt as currently stored
  const [editDraft, setEditDraft] = useState({
    admission_no: "",
    amount: "",
    method: "PAYBILL",
    reference: "",
    reason: "",
  });
  const [editError, setEditError] = useState("");
  const [editSaving, setEditSaving] = useState(false);
  const [showEditConfirm, setShowEditConfirm] = useState(false);
  const [editConfirmChecked, setEditConfirmChecked] = useState(false);
  const [editedReceipt, setEditedReceipt] = useState(null); // receipt after a successful correction

  const lookupReceiptForEdit = async (e) => {
    e.preventDefault();
    const term = editReceiptNo.trim();
    if (!term) {
      setEditLookupError("Enter a receipt number.");
      return;
    }
    setEditLoading(true);
    setEditLookupError("");
    setEditOriginal(null);
    setEditedReceipt(null);
    setEditError("");
    try {
      const { data } = await financeApi.lookupReceipt(term);
      setEditOriginal(data);
      setEditDraft({
        admission_no: data.admission_no,
        amount: String(data.amount),
        method: data.method,
        reference: data.reference || "",
        reason: "",
      });
    } catch (err) {
      setEditLookupError(firstErrorMessage(err.response?.data, "Could not look up that receipt."));
    } finally {
      setEditLoading(false);
    }
  };

  const editAmountNumber = Number(editDraft.amount || 0);
  const editAmountValid =
    String(editDraft.amount ?? "").trim() !== "" && Number.isFinite(editAmountNumber) && editAmountNumber > 0;
  const editCodeRequired = CODE_REQUIRED_METHODS.includes(editDraft.method);
  const editNewRef = editCodeRequired ? editDraft.reference.trim().toUpperCase() : editDraft.reference.trim();

  // Before / after rows for the confirmation popup (changed rows are highlighted).
  const editDiffRows = editOriginal
    ? [
        {
          label: "Student",
          before: `${editOriginal.admission_no} - ${editOriginal.student_name}`,
          after: editDraft.admission_no.trim() || editOriginal.admission_no,
          changed: (editDraft.admission_no.trim() || editOriginal.admission_no) !== editOriginal.admission_no,
        },
        {
          label: "Amount",
          before: `KES ${currency(editOriginal.amount)}`,
          after: `KES ${currency(editAmountNumber)}`,
          changed: Math.abs(editAmountNumber - Number(editOriginal.amount)) > 0.005,
        },
        {
          label: "Method",
          before: METHOD_LABEL[editOriginal.method] || editOriginal.method,
          after: METHOD_LABEL[editDraft.method] || editDraft.method,
          changed: editDraft.method !== editOriginal.method,
        },
        {
          label: "Reference",
          before: editOriginal.reference || "-",
          after: editNewRef || "-",
          changed: editNewRef !== (editOriginal.reference || ""),
        },
      ]
    : [];
  const editHasChanges = editDiffRows.some((r) => r.changed);
  const editStudentChanged = Boolean(editDiffRows[0]?.changed);

  // Form submit only validates, then opens the confirmation popup.
  const requestEditConfirmation = (e) => {
    e.preventDefault();
    if (!editOriginal || editSaving) return;
    if (!editAmountValid) {
      setEditError("Enter the correct amount. It cannot be blank or zero.");
      return;
    }
    if (editCodeRequired && !MPESA_CODE_REGEX.test(editNewRef)) {
      setEditError("Enter the 10-character M-Pesa confirmation code.");
      return;
    }
    if (editDraft.reason.trim().length < 3) {
      setEditError("Give a short reason for the correction.");
      return;
    }
    if (!editHasChanges) {
      setEditError("Nothing has been changed.");
      return;
    }
    setEditError("");
    setEditConfirmChecked(false);
    setShowEditConfirm(true);
  };

  // Runs only after the user ticks the checkbox and confirms in the popup.
  const submitEdit = async () => {
    if (!editOriginal || editSaving) return;
    setEditSaving(true);
    setEditError("");
    try {
      const { data } = await financeApi.editReceipt({
        receipt_no: editOriginal.receipt_no,
        admission_no: editDraft.admission_no.trim(),
        amount: editDraft.amount,
        method: editDraft.method,
        reference: editNewRef,
        reason: editDraft.reason.trim(),
      });
      setEditedReceipt(data.receipt);
      setEditOriginal(null);
      setMessage(
        `Receipt ${data.receipt.receipt_no} corrected. It now shows KES ${currency(data.receipt.amount)} for ${data.receipt.student_name}.`
      );
      setMessageType("success");

      // refresh the history table and the Record-a-payment search results
      loadPayments(1);
      runStudentSearch(debouncedStudentQuery);
    } catch (err) {
      setEditError(firstErrorMessage(err.response?.data, "Could not save the correction."));
    } finally {
      setEditSaving(false);
      setShowEditConfirm(false);
      setEditConfirmChecked(false);
    }
  };

  // ---------------------------------------------------------------------
  // ALUMNI - register a past Form 4 leaver with their outstanding balance
  // (0 if fully paid). Those who owe continue into the normal payment flow.
  // ---------------------------------------------------------------------
  const EMPTY_ALUMNI = {
    first_name: "",
    last_name: "",
    gender: "M",
    leaving_year: "",
    admission_no: "",
    phone_number: "",
    national_id: "",
    balance: "",
  };
  const [alumniDraft, setAlumniDraft] = useState(EMPTY_ALUMNI);
  const [alumniSaving, setAlumniSaving] = useState(false);
  const [alumniError, setAlumniError] = useState("");

  const setAlumniField = (field, value) =>
    setAlumniDraft((prev) => ({ ...prev, [field]: value }));

  const submitAlumni = async (e) => {
    e.preventDefault();
    setAlumniError("");
    setAlumniSaving(true);
    try {
      const payload = {
        first_name: alumniDraft.first_name.trim(),
        last_name: alumniDraft.last_name.trim(),
        gender: alumniDraft.gender,
        leaving_year: Number(alumniDraft.leaving_year),
        balance: alumniDraft.balance,
      };
      if (alumniDraft.admission_no.trim()) payload.admission_no = alumniDraft.admission_no.trim();
      if (alumniDraft.phone_number.trim()) payload.phone_number = alumniDraft.phone_number.trim();
      if (alumniDraft.national_id.trim()) payload.national_id = alumniDraft.national_id.trim();

      const { data } = await financeApi.registerAlumni(payload);
      setAlumniDraft(EMPTY_ALUMNI);
      // A 0 balance is allowed. Only alumni who owe money go on to the Payment tab,
      // because that tab lists students with an outstanding balance.
      const owes = Number(data.balance) > 0;
      setMessage(
        owes
          ? `${data.student_name} registered as alumni (${data.admission_no}) with a balance of KES ${currency(data.balance)}. You can record their payment below.`
          : `${data.student_name} registered as alumni (${data.admission_no}) with no outstanding balance.`
      );
      setMessageType("success");
      if (owes) {
        setActiveTab("payment");
        setStudentQuery(data.admission_no);
      }
    } catch (err) {
      setAlumniError(firstErrorMessage(err.response?.data, "Could not register the alumnus."));
    } finally {
      setAlumniSaving(false);
    }
  };

  // ---------------------------------------------------------------------
  // filter dropdown options (for the payment history table below)
  // ---------------------------------------------------------------------
  const [academicYears, setAcademicYears] = useState([]);
  const [gradeLevels, setGradeLevels] = useState([]);
  const [streams, setStreams] = useState([]);
  const [terms, setTerms] = useState([]);

  useEffect(() => {
    calendarApi.academicYears().then(({ data }) => setAcademicYears(data.results ?? data));
    academicsApi.gradeLevels().then(({ data }) => setGradeLevels(data.results ?? data));
    academicsApi.streams().then(({ data }) => setStreams(data.results ?? data));
    calendarApi.terms().then(({ data }) => setTerms(data.results ?? data));
  }, []);

  // ---------------------------------------------------------------------
  // OTHER PAYMENTS TAB - uniform / tie / badge, admission fee, holiday
  // tuition, trips... Kept completely separate from fee balances, but uses
  // the same RCT- receipt numbers and the same receipt PDF.
  // ---------------------------------------------------------------------
  const [otherItems, setOtherItems] = useState([]);
  const [otherItemsLoading, setOtherItemsLoading] = useState(false);

  // payer: either a selected student, or a free-text payer (e.g. admission applicant)
  const [otherPayerMode, setOtherPayerMode] = useState("student"); // "student" | "other"
  const [otherStudentQuery, setOtherStudentQuery] = useState("");
  const [otherStudentDebounced, setOtherStudentDebounced] = useState("");
  const [otherStudentResults, setOtherStudentResults] = useState([]);
  const [otherStudentLoading, setOtherStudentLoading] = useState(false);
  const [otherStudent, setOtherStudent] = useState(null); // { admission_no, full_name, current_classroom }

  const EMPTY_OTHER_DRAFT = {
    payer_name: "",
    payer_phone: "",
    term_id: "",
    method: "CASH",
    reference: "",
    note: "",
  };
  const [otherDraft, setOtherDraft] = useState(EMPTY_OTHER_DRAFT);
  const [otherLines, setOtherLines] = useState([{ ...EMPTY_OTHER_LINE }]);
  const [otherError, setOtherError] = useState("");
  const [otherSaving, setOtherSaving] = useState(false);
  const [showOtherConfirm, setShowOtherConfirm] = useState(false);
  const [otherConfirmChecked, setOtherConfirmChecked] = useState(false);

  // items catalogue management
  const [showItemManager, setShowItemManager] = useState(false);
  const [newItem, setNewItem] = useState({ name: "", category: "UNIFORM", default_price: "" });
  const [itemSaving, setItemSaving] = useState(false);
  const [itemError, setItemError] = useState("");

  // history of other payments
  const [otherPayments, setOtherPayments] = useState([]);
  const [otherCount, setOtherCount] = useState(0);
  const [otherPage, setOtherPage] = useState(1);
  const otherPageSize = 15;
  const [otherListLoading, setOtherListLoading] = useState(false);
  const [otherSearch, setOtherSearch] = useState("");
  const [otherSearchDebounced, setOtherSearchDebounced] = useState("");
  const [otherCategoryFilter, setOtherCategoryFilter] = useState("");

  const loadOtherItems = async () => {
    setOtherItemsLoading(true);
    try {
      const { data } = await otherPaymentsApi.items({ page_size: 500 });
      setOtherItems(data.results ?? data);
    } catch (err) {
      console.error("Failed to load charge items:", err);
    } finally {
      setOtherItemsLoading(false);
    }
  };

  const loadOtherPayments = async (targetPage = 1) => {
    setOtherListLoading(true);
    try {
      const params = { page: targetPage, page_size: otherPageSize };
      if (otherSearchDebounced) params.search = otherSearchDebounced;
      if (otherCategoryFilter) params.lines__item__category = otherCategoryFilter;
      const { data } = await otherPaymentsApi.list(params);
      const rows = data.results ?? data;
      setOtherPayments(rows);
      setOtherCount(data.count ?? rows.length);
      setOtherPage(targetPage);
    } catch (err) {
      console.error("Failed to load other payments:", err);
    } finally {
      setOtherListLoading(false);
    }
  };

  useEffect(() => {
    const t = setTimeout(() => setOtherStudentDebounced(otherStudentQuery.trim()), 350);
    return () => clearTimeout(t);
  }, [otherStudentQuery]);

  useEffect(() => {
    const t = setTimeout(() => setOtherSearchDebounced(otherSearch.trim()), 400);
    return () => clearTimeout(t);
  }, [otherSearch]);

  // load catalogue + default the term to the current one when the tab is first opened
  useEffect(() => {
    if (activeTab === "other") {
      loadOtherItems();
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [activeTab]);

  useEffect(() => {
    if (activeTab === "other") loadOtherPayments(1);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [activeTab, otherSearchDebounced, otherCategoryFilter]);

  useEffect(() => {
    if (!otherDraft.term_id && terms.length) {
      const current = terms.find((t) => t.is_current);
      if (current) setOtherDraft((prev) => ({ ...prev, term_id: String(current.id) }));
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [terms]);

  // student search for the Other tab
  useEffect(() => {
    let cancelled = false;
    const run = async () => {
      if (!otherStudentDebounced || otherStudent) {
        setOtherStudentResults([]);
        return;
      }
      setOtherStudentLoading(true);
      try {
        const { data } = await studentsApi.list({ search: otherStudentDebounced, page_size: 8 });
        if (!cancelled) setOtherStudentResults(data.results ?? data);
      } catch (err) {
        if (!cancelled) setOtherStudentResults([]);
      } finally {
        if (!cancelled) setOtherStudentLoading(false);
      }
    };
    run();
    return () => {
      cancelled = true;
    };
  }, [otherStudentDebounced, otherStudent]);

  const itemsByCategory = useMemo(() => {
    const groups = {};
    otherItems
      .filter((i) => i.is_active)
      .forEach((i) => {
        (groups[i.category] = groups[i.category] || []).push(i);
      });
    return groups;
  }, [otherItems]);

  const updateOtherLine = (index, patch) =>
    setOtherLines((prev) => prev.map((l, i) => (i === index ? { ...l, ...patch } : l)));

  const pickOtherItem = (index, itemId) => {
    const item = otherItems.find((i) => String(i.id) === String(itemId));
    updateOtherLine(index, {
      item_id: itemId,
      unit_price: item ? String(item.default_price) : "",
    });
  };

  const addOtherLine = () => setOtherLines((prev) => [...prev, { ...EMPTY_OTHER_LINE }]);
  const removeOtherLine = (index) =>
    setOtherLines((prev) => (prev.length === 1 ? [{ ...EMPTY_OTHER_LINE }] : prev.filter((_, i) => i !== index)));

  const otherLineTotal = (l) => Number(l.quantity || 0) * Number(l.unit_price || 0);
  const otherGrandTotal = otherLines.reduce((sum, l) => sum + otherLineTotal(l), 0);
  const otherCodeRequired = CODE_REQUIRED_METHODS.includes(otherDraft.method);
  const otherRef = otherCodeRequired ? otherDraft.reference.trim().toUpperCase() : otherDraft.reference.trim();

  const otherLinesValid = otherLines.every(
    (l) => l.item_id && Number(l.quantity) >= 1 && Number(l.unit_price) > 0
  );
  const otherPayerValid =
    otherPayerMode === "student" ? Boolean(otherStudent) : otherDraft.payer_name.trim().length > 1;

  const resetOtherForm = () => {
    setOtherDraft((prev) => ({ ...EMPTY_OTHER_DRAFT, term_id: prev.term_id }));
    setOtherLines([{ ...EMPTY_OTHER_LINE }]);
    setOtherStudent(null);
    setOtherStudentQuery("");
    setOtherStudentDebounced("");
    setOtherStudentResults([]);
    setOtherError("");
  };

  const requestOtherConfirmation = (e) => {
    e.preventDefault();
    if (otherSaving) return;
    if (!otherPayerValid) {
      setOtherError(
        otherPayerMode === "student" ? "Search for and select the student." : "Enter the payer's name."
      );
      return;
    }
    if (!otherLinesValid) {
      setOtherError("Every line needs an item, a quantity of at least 1 and a price above zero.");
      return;
    }
    if (otherCodeRequired && !MPESA_CODE_REGEX.test(otherRef)) {
      setOtherError("Enter the 10-character M-Pesa confirmation code.");
      return;
    }
    setOtherError("");
    setOtherConfirmChecked(false);
    setShowOtherConfirm(true);
  };

  const submitOtherPayment = async () => {
    if (otherSaving) return;
    setOtherSaving(true);
    setOtherError("");
    try {
      const payload = {
        method: otherDraft.method,
        reference: otherRef,
        note: otherDraft.note.trim(),
        lines: otherLines.map((l) => ({
          item_id: Number(l.item_id),
          quantity: Number(l.quantity),
          unit_price: l.unit_price,
        })),
      };
      if (otherDraft.term_id) payload.term_id = Number(otherDraft.term_id);
      if (otherPayerMode === "student") {
        payload.admission_no = otherStudent.admission_no;
      } else {
        payload.payer_name = otherDraft.payer_name.trim();
        payload.payer_phone = otherDraft.payer_phone.trim();
      }

      const { data } = await otherPaymentsApi.record(payload);
      setReceipt({ ...data, kind: "OTHER", excess: 0 });
      setMessage(
        `Payment of KES ${currency(data.amount)} recorded for ${data.student_name}. The receipt is ready below.`
      );
      setMessageType("success");
      resetOtherForm();
      loadOtherPayments(1);
    } catch (err) {
      setOtherError(firstErrorMessage(err.response?.data, "Could not record this payment."));
    } finally {
      setOtherSaving(false);
      setShowOtherConfirm(false);
      setOtherConfirmChecked(false);
    }
  };

  const submitNewItem = async (e) => {
    e.preventDefault();
    setItemError("");
    if (!newItem.name.trim()) {
      setItemError("Enter the item name.");
      return;
    }
    setItemSaving(true);
    try {
      await otherPaymentsApi.createItem({
        name: newItem.name.trim(),
        category: newItem.category,
        default_price: newItem.default_price || 0,
        is_active: true,
      });
      setNewItem({ name: "", category: newItem.category, default_price: "" });
      loadOtherItems();
    } catch (err) {
      setItemError(firstErrorMessage(err.response?.data, "Could not add the item."));
    } finally {
      setItemSaving(false);
    }
  };

  const toggleItemActive = async (item) => {
    try {
      await otherPaymentsApi.updateItem(item.id, { is_active: !item.is_active });
      loadOtherItems();
    } catch (err) {
      setItemError(firstErrorMessage(err.response?.data, "Could not update the item."));
    }
  };

  const updateItemPrice = async (item, price) => {
    if (price === "" || Number(price) === Number(item.default_price)) return;
    try {
      await otherPaymentsApi.updateItem(item.id, { default_price: price });
      loadOtherItems();
    } catch (err) {
      setItemError(firstErrorMessage(err.response?.data, "Could not update the price."));
    }
  };

  const otherTotalPages = Math.max(1, Math.ceil(otherCount / otherPageSize));

  // ---- payments list: filters, search, pagination ----
  const [filters, setFilters] = useState({
    invoice__enrollment__academic_year: "",
    invoice__enrollment__classroom__grade_level: "",
    invoice__enrollment__classroom__stream: "",
    invoice__fee_structure__term: "",
    method: "",
    date_from: "", // exact "paid from" date (YYYY-MM-DD), filtered in the DB
    date_to: "", // exact "paid to" date (YYYY-MM-DD), filtered in the DB
  });
  const [search, setSearch] = useState("");
  const [debouncedSearch, setDebouncedSearch] = useState("");
  const [payments, setPayments] = useState([]);
  const [count, setCount] = useState(0);
  const [page, setPage] = useState(1);
  const pageSize = 25;
  const [listLoading, setListLoading] = useState(false);
  const [exportingExcel, setExportingExcel] = useState(false);
  const [exportingPdf, setExportingPdf] = useState(false);

  useEffect(() => {
    const t = setTimeout(() => setDebouncedSearch(search), 400);
    return () => clearTimeout(t);
  }, [search]);

  const activeParams = useMemo(() => {
    const params = { page_size: pageSize };
    Object.entries(filters).forEach(([key, value]) => {
      if (value) params[key] = value;
    });
    if (debouncedSearch) params.search = debouncedSearch;
    return params;
  }, [filters, debouncedSearch]);

  const loadPayments = async (targetPage = page) => {
    setListLoading(true);
    try {
      const { data } = await financeApi.payments({ ...activeParams, page: targetPage });
      setPayments(data.results ?? data);
      setCount(data.count ?? (data.results ?? data).length);
      setPage(targetPage);
    } catch (error) {
      console.error("Failed to load payments:", error);
    } finally {
      setListLoading(false);
    }
  };

  useEffect(() => {
    loadPayments(1);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [activeParams]);

  const totalPages = Math.max(1, Math.ceil(count / pageSize));

  const updateFilter = (key, value) => setFilters((prev) => ({ ...prev, [key]: value }));

  const clearFilters = () => {
    setFilters({
      invoice__enrollment__academic_year: "",
      invoice__enrollment__classroom__grade_level: "",
      invoice__enrollment__classroom__stream: "",
      invoice__fee_structure__term: "",
      method: "",
      date_from: "",
      date_to: "",
    });
    setSearch("");
    setDebouncedSearch("");
  };

  const hasActiveFilters =
    filters.invoice__enrollment__academic_year ||
    filters.invoice__enrollment__classroom__grade_level ||
    filters.invoice__enrollment__classroom__stream ||
    filters.invoice__fee_structure__term ||
    filters.method ||
    filters.date_from ||
    filters.date_to ||
    search;

  // ---- Excel export ----
  const downloadExcel = async () => {
    setExportingExcel(true);
    try {
      const { data } = await financeApi.payments({ ...activeParams, page_size: 5000, page: 1 });
      const rows = data.results ?? data;

      const sheetData = rows.map((p) => ({
        "Date Paid": p.paid_at ? new Date(p.paid_at).toLocaleString() : "",
        "Admission No": p.admission_no,
        "Student Name": p.student_name,
        "Student Phone": p.student_phone,
        "Guardian Name": p.guardian_name || "",
        "Guardian Phone": p.guardian_phone || "",
        Classroom: p.classroom,
        "Academic Year": p.academic_year,
        Term: p.term,
        "Amount (KES)": Number(p.amount),
        Method: METHOD_LABEL[p.method] || p.method,
        Reference: p.reference || "",
        "Receipt No": p.receipt_no || "",
        "Recorded By": p.recorded_by_name,
      }));

      const worksheet = XLSX.utils.json_to_sheet(sheetData);
      const workbook = XLSX.utils.book_new();
      XLSX.utils.book_append_sheet(workbook, worksheet, "Payments");

      const stamp = new Date().toISOString().slice(0, 10);
      XLSX.writeFile(workbook, `payments_${stamp}.xlsx`);
    } catch (error) {
      console.error("Failed to export Excel:", error);
    } finally {
      setExportingExcel(false);
    }
  };

  // ---- Excel export for the Other Payments history ----
  const [exportingOtherExcel, setExportingOtherExcel] = useState(false);
  const downloadOtherExcel = async () => {
    setExportingOtherExcel(true);
    try {
      const params = { page_size: 5000, page: 1 };
      if (otherSearchDebounced) params.search = otherSearchDebounced;
      if (otherCategoryFilter) params.lines__item__category = otherCategoryFilter;
      const { data } = await otherPaymentsApi.list(params);
      const rows = data.results ?? data;
      const sheetData = rows.map((p) => ({
        "Date Paid": p.paid_at ? new Date(p.paid_at).toLocaleString() : "",
        "Receipt No": p.receipt_no,
        "Admission No": p.admission_no,
        "Student / Payer": p.student_name,
        Phone: p.payer_phone || "",
        Items: p.items,
        "Amount (KES)": Number(p.total_amount),
        Method: METHOD_LABEL[p.method] || p.method,
        Reference: p.reference || "",
        "Recorded By": p.recorded_by_name,
      }));
      const worksheet = XLSX.utils.json_to_sheet(sheetData);
      const workbook = XLSX.utils.book_new();
      XLSX.utils.book_append_sheet(workbook, worksheet, "Other Payments");
      XLSX.writeFile(workbook, `other_payments_${new Date().toISOString().slice(0, 10)}.xlsx`);
    } catch (error) {
      console.error("Failed to export Excel:", error);
    } finally {
      setExportingOtherExcel(false);
    }
  };

  // ---- PDF export (payment history, not the receipt) ----
  // Same look as the class roster PDF: logo left, navy school name /
  // address / motto centred, navy rule, navy title, a bordered info table,
  // then a compact table with TINY rows so many payments fit on each sheet,
  // and a footer with copyright, page numbers and the Masomo credit.
  const downloadPdf = async () => {
    setExportingPdf(true);
    try {
      const { data } = await financeApi.payments({ ...activeParams, page_size: 5000, page: 1 });
      const rows = data.results ?? data;

      const doc = new jsPDF({ orientation: "portrait", unit: "mm", format: "a4" });
      const pageWidth = doc.internal.pageSize.getWidth();
      const pageHeight = doc.internal.pageSize.getHeight();
      const M = 12; // page margin
      const cw = pageWidth - M * 2; // content width
      const navy = RC_NAVY;
      const grey = RC_GREY;
      const border = RC_BORDER;
      const black = RC_BLACK;
      const footerLineY = pageHeight - 14; // thin line above the footer text

      const base64Logo = await getImageBase64(logoImage);
      const totalAmount = rows.reduce((sum, p) => sum + Number(p.amount || 0), 0);

      const generatedOn = new Date().toLocaleDateString("en-KE", {
        year: "numeric", month: "long", day: "numeric",
      });

      // ---- Header: logo (left), school details (centre), generated date (right) ----
      placeLogo(doc, base64Logo, M, 9, 21, 34);

      doc.setFont("helvetica", "bold");
      doc.setFontSize(18);
      doc.setTextColor(...navy);
      doc.text(RECEIPT_SCHOOL_NAME, pageWidth / 2, 17, { align: "center" });

      doc.setFont("helvetica", "normal");
      doc.setFontSize(8);
      doc.setTextColor(...black);
      doc.text(`${RECEIPT_ADDRESS_LINE_1}   |   ${RECEIPT_ADDRESS_LINE_2}`, pageWidth / 2, 23, { align: "center" });

      doc.setFont("helvetica", "italic");
      doc.setFontSize(7.5);
      doc.setTextColor(110, 110, 110);
      doc.text(RECEIPT_MOTTO, pageWidth / 2, 27.5, { align: "center" });

      doc.setFont("helvetica", "normal");
      doc.setFontSize(7);
      doc.setTextColor(110, 110, 110);
      doc.text(`Generated ${generatedOn}`, pageWidth - M, 12, { align: "right" });

      doc.setDrawColor(...navy);
      doc.setLineWidth(0.6);
      doc.line(M, 34, pageWidth - M, 34);

      // ---- Title ----
      doc.setFont("helvetica", "bold");
      doc.setFontSize(10.5);
      doc.setTextColor(...navy);
      doc.text("PAYMENT HISTORY REPORT", pageWidth / 2, 41, { align: "center" });

      // small helper: one bordered cell with (auto-shrinking) text
      const drawCell = (x, y, w, h, text, { bold = false, fill = false, align = "left", size = 8.5 } = {}) => {
        doc.setDrawColor(...border);
        doc.setLineWidth(0.2);
        if (fill) {
          doc.setFillColor(...grey);
          doc.rect(x, y, w, h, "FD");
        } else {
          doc.rect(x, y, w, h, "S");
        }
        let str = String(text ?? "-");
        doc.setFont("helvetica", bold ? "bold" : "normal");
        doc.setTextColor(...black);
        let fs = size;
        doc.setFontSize(fs);
        while (fs > 5.5 && doc.getTextWidth(str) > w - 4) {
          fs -= 0.5;
          doc.setFontSize(fs);
        }
        // still too long at the smallest size -> trim with an ellipsis
        while (str.length > 3 && doc.getTextWidth(str) > w - 4) {
          str = str.slice(0, -2).trimEnd() + "…";
        }
        const tx = align === "center" ? x + w / 2 : x + 2;
        doc.text(str, tx, y + h / 2, { align, baseline: "middle" });
      };

      // ---- Summary / filter info table (3 label-value pairs per row) ----
      const yearName = academicYears.find(
        (y) => String(y.id) === String(filters.invoice__enrollment__academic_year)
      )?.year;
      const gradeName = gradeLevels.find(
        (g) => String(g.id) === String(filters.invoice__enrollment__classroom__grade_level)
      )?.name;
      const streamName = streams.find(
        (s) => String(s.id) === String(filters.invoice__enrollment__classroom__stream)
      )?.name;
      const termNumber = terms.find(
        (t) => String(t.id) === String(filters.invoice__fee_structure__term)
      )?.term_number;

      const filterParts = [
        yearName,
        gradeName,
        streamName,
        termNumber ? `Term ${termNumber}` : null,
        debouncedSearch ? `"${debouncedSearch}"` : null,
      ].filter(Boolean);

      const dateRangeText =
        filters.date_from || filters.date_to
          ? `${filters.date_from || "Start"} to ${filters.date_to || "Today"}`
          : "All dates";

      // Portrait page: two label/value pairs per row so every cell has room.
      const rowH = 7;
      const labelW = 30;
      const valW = (cw - labelW * 2) / 2;
      let infoY = 46;
      const infoRow = (pairs) => {
        let x = M;
        pairs.forEach(([label, value]) => {
          drawCell(x, infoY, labelW, rowH, label, { bold: true, fill: true });
          x += labelW;
          drawCell(x, infoY, valW, rowH, value);
          x += valW;
        });
        infoY += rowH;
      };
      infoRow([
        ["Total Collected", `KES ${currency(totalAmount)}`],
        ["Payments", String(rows.length)],
      ]);
      infoRow([
        ["Date Range", dateRangeText],
        ["Method", filters.method ? METHOD_LABEL[filters.method] || filters.method : "All methods"],
      ]);
      infoRow([
        ["Filters", filterParts.length ? filterParts.join(", ") : "None"],
        ["Generated", new Date().toLocaleString("en-KE")],
      ]);

      // ---- Payments table: TINY rows so many payments fit on one sheet ----
      const tableColumn = [
        "No", "Date", "Adm No", "Student Name", "Class", "Term",
        "Amount", "Method", "Reference", "Recorded By",
      ];

      const tableRows = rows.map((p, i) => [
        String(i + 1),
        p.paid_at ? new Date(p.paid_at).toLocaleDateString("en-KE") : "-",
        p.admission_no || "-",
        p.student_name || "-",
        p.classroom || "-",
        p.term || "-",
        currency(p.amount),
        METHOD_LABEL[p.method] || p.method || "-",
        p.reference || "-",
        p.recorded_by_name || "-",
      ]);

      autoTable(doc, {
        startY: infoY + 5,
        head: [tableColumn],
        body: tableRows,
        foot: [["", "", "", "TOTAL", "", "", currency(totalAmount), "", "", ""]],
        showFoot: "lastPage",
        theme: "grid",
        styles: { cellWidth: "wrap", overflow: "ellipsize" },
        headStyles: {
          fillColor: navy,
          textColor: [255, 255, 255],
          fontStyle: "bold",
          fontSize: 6.5,
          cellPadding: { top: 1.2, bottom: 1.2, left: 1.2, right: 1.2 },
          halign: "left",
          overflow: "ellipsize",
          lineColor: navy,
        },
        bodyStyles: {
          fontSize: 6,
          textColor: [51, 65, 85],
          // very tight vertical padding = tiny rows = fewer sheets of paper
          cellPadding: { top: 0.7, bottom: 0.7, left: 1.2, right: 1.2 },
          valign: "middle",
          lineWidth: 0.1,
          lineColor: [226, 232, 240],
          overflow: "ellipsize",
        },
        footStyles: {
          fillColor: grey,
          textColor: black,
          fontStyle: "bold",
          fontSize: 6.5,
          cellPadding: { top: 1.2, bottom: 1.2, left: 1.2, right: 1.2 },
          lineColor: [226, 232, 240],
          lineWidth: 0.1,
        },
        alternateRowStyles: { fillColor: grey },
        // Portrait A4 has 186 mm of usable width. Fixed columns total 153 mm,
        // so Student Name gets the remaining ~33 mm.
        columnStyles: {
          0: { cellWidth: 6, halign: "center" },                    // No
          1: { cellWidth: 15, halign: "left" },                     // Date
          2: { cellWidth: 13, halign: "left" },                     // Adm No
          3: { cellWidth: "auto", halign: "left" },                 // Student Name (takes the spare width)
          4: { cellWidth: 26, halign: "left" },                     // Class (wide enough for e.g. "Grade 10 Red")
          5: { cellWidth: 21, halign: "left" },                     // Term (wider so it is never cut off)
          6: { cellWidth: 17, halign: "right", fontStyle: "bold" }, // Amount
          7: { cellWidth: 18, halign: "left" },                     // Method
          8: { cellWidth: 18, halign: "left" },                     // Reference
          9: { cellWidth: 19, halign: "left" },                     // Recorded By
        },
        // bottom margin keeps rows clear of the footer; later pages start near the top
        margin: { top: 14, left: M, right: M, bottom: 22 },
      });

      // ---- Signature blocks: Finance Officer + Principal ----
      let sigY = doc.lastAutoTable.finalY + 12;
      if (sigY > pageHeight - 36) {
        doc.addPage();
        sigY = 24;
      }
      doc.setDrawColor(...black);
      doc.setLineWidth(0.25);

      doc.setFont("helvetica", "bold");
      doc.setFontSize(9);
      doc.setTextColor(...black);
      doc.text("Finance Officer's Signature:", M, sigY);
      doc.line(M, sigY + 10, 85, sigY + 10);
      doc.setFont("helvetica", "normal");
      doc.setFontSize(7.5);
      doc.setTextColor(100, 100, 100);
      doc.text("Sign & Official Stamp", M, sigY + 14);

      doc.setFont("helvetica", "bold");
      doc.setFontSize(9);
      doc.setTextColor(...black);
      doc.text("Principal's Signature:", pageWidth - 85, sigY);
      doc.line(pageWidth - 85, sigY + 10, pageWidth - M, sigY + 10);
      doc.setFont("helvetica", "normal");
      doc.setFontSize(7.5);
      doc.setTextColor(100, 100, 100);
      doc.text("Sign & Official Stamp", pageWidth - 85, sigY + 14);

      // ---- FOOTER on every page (same as the class roster) ----
      const totalPdfPages = doc.internal.getNumberOfPages();
      for (let p = 1; p <= totalPdfPages; p++) {
        doc.setPage(p);

        doc.setDrawColor(...black);
        doc.setLineWidth(0.15);
        doc.line(M, footerLineY, pageWidth - M, footerLineY);

        doc.setFont("helvetica", "bold");
        doc.setFontSize(6);
        doc.setTextColor(...black);
        doc.text("© Junda High School. All rights reserved.", M, footerLineY + 4);

        doc.setFont("helvetica", "normal");
        doc.setFontSize(6);
        doc.text(`Page ${p} of ${totalPdfPages}`, pageWidth / 2, footerLineY + 4, { align: "center" });

        doc.setFont("helvetica", "italic");
        doc.setFontSize(5.5);
        doc.setTextColor(90, 90, 90);
        doc.text(
          " Powered by Masomo Portal (www.masomoportal.com).",
          pageWidth - M,
          footerLineY + 4,
          { align: "right" }
        );

        doc.setFont("helvetica", "normal");
        doc.setFontSize(5.2);
        doc.text(
          "This document is the property of Junda High School. It contains confidential financial information. Duplication or unauthorized printing is prohibited.",
          M,
          footerLineY + 7.5
        );
      }

      const stamp = new Date().toISOString().slice(0, 10);
      doc.save(`payments_report_${stamp}.pdf`);
    } catch (error) {
      console.error("Failed to export PDF:", error);
    } finally {
      setExportingPdf(false);
    }
  };

  // ---------------------------------------------------------------------
  // RECEIPT CARD - shared by the "Payment" and "Other Payments" tabs.
  // Fee receipts show balance + "Applied to" (terms); other receipts show
  // the purchased items and no balance.
  // ---------------------------------------------------------------------
  const receiptIsOther = receipt?.kind === "OTHER";
  const receiptCard =
    receipt || receiptLoading ? (
      <div className="card p-4 mb-4">
        <h6 className="mb-3" style={{ fontWeight: 700, color: "var(--ink-900)" }}>
          <i className="bi bi-receipt-cutoff me-2" style={{ color: "var(--success-600, #198754)" }}></i>
          Receipt
        </h6>

        {receiptLoading && (
          <div className="d-flex align-items-center text-muted-soft">
            <span className="spinner-border spinner-border-sm me-2"></span>
            Preparing receipt...
          </div>
        )}

        {receipt && !receiptLoading && (
          <div className="row g-4 align-items-center">
            <div className="col-md-8">
              <div className="row g-2">
                <div className="col-6">
                  <span className="text-muted-soft">Receipt No.</span>
                </div>
                <div className="col-6 fw-bold">{receipt.receipt_no}</div>

                <div className="col-6">
                  <span className="text-muted-soft">{receiptIsOther ? "Student / Payer" : "Student"}</span>
                </div>
                <div className="col-6">
                  {receipt.student_name}
                  {receipt.admission_no && receipt.admission_no !== "-" ? ` (${receipt.admission_no})` : ""}
                </div>

                <div className="col-6">
                  <span className="text-muted-soft">Current Class</span>
                </div>
                <div className="col-6">{receipt.classroom || "-"}</div>

                <div className="col-6">
                  <span className="text-muted-soft">Term</span>
                </div>
                <div className="col-6">{receipt.term}</div>

                <div className="col-6">
                  <span className="text-muted-soft">Amount Paid</span>
                </div>
                <div className="col-6 fw-bold" style={{ color: "var(--success-600, #198754)" }}>
                  KES {currency(receipt.amount)}
                </div>

                {/* Balance remaining / prepaid credit after this payment (fee receipts only) */}
                {!receiptIsOther &&
                  (() => {
                    const bal = describeBalance(receipt.balance);
                    const color =
                      bal.tone === "owing"
                        ? "var(--danger-600, #dc3545)"
                        : bal.tone === "credit"
                        ? "var(--success-600, #198754)"
                        : undefined;
                    return (
                      <>
                        <div className="col-6">
                          <span className="text-muted-soft">{bal.label}</span>
                        </div>
                        <div className="col-6 fw-bold" style={{ color }}>
                          {bal.value}
                        </div>
                      </>
                    );
                  })()}

                {receipt.allocations?.length > (receiptIsOther ? 0 : 1) && (
                  <div className="col-12 mt-2">
                    <div className="text-muted-soft mb-1">{receiptIsOther ? "Items" : "Applied to"}</div>
                    <table className="table table-sm mb-0">
                      <tbody>
                        {receipt.allocations.map((a, i) => (
                          <tr key={i}>
                            <td>{a.term}</td>
                            <td className="text-end">KES {currency(a.amount)}</td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                )}

                <div className="col-6">
                  <span className="text-muted-soft">Method</span>
                </div>
                <div className="col-6">
                  <span className={`badge ${METHOD_BADGE[receipt.method] || "badge-neutral"}`}>
                    <i className={`bi ${METHOD_ICON[receipt.method] || "bi-credit-card"} me-1`}></i>
                    {METHOD_LABEL[receipt.method] || receipt.method}
                  </span>
                </div>

                <div className="col-6">
                  <span className="text-muted-soft">Reference</span>
                </div>
                <div className="col-6">{receipt.reference || "-"}</div>

                <div className="col-6">
                  <span className="text-muted-soft">Recorded By</span>
                </div>
                <div className="col-6">{receipt.recorded_by_name || "-"}</div>

                <div className="col-6">
                  <span className="text-muted-soft">Date</span>
                </div>
                <div className="col-6">{new Date(receipt.paid_at).toLocaleString("en-KE")}</div>
              </div>

              {receipt.excess > 0 && (
                <div className="alert alert-success mt-3 mb-0 py-2" style={{ fontSize: "var(--fs-sm)" }}>
                  <i className="bi bi-piggy-bank me-1"></i>
                  KES {currency(receipt.excess)} was paid above the balance and has been carried forward
                  as credit toward the student's next invoice.
                </div>
              )}

              <button
                type="button"
                className="btn btn-success mt-3"
                onClick={() => downloadReceiptPdf(receipt)}
              >
                <i className="bi bi-file-earmark-pdf me-2"></i>
                Download Receipt (PDF)
              </button>
              <button
                type="button"
                className="btn btn-primary mt-3 ms-2"
                onClick={() => handlePrintPaymentReceipt({ id: receipt.payment_id, kind: receipt.kind })}
                disabled={printingReceiptId === printKey({ id: receipt.payment_id, kind: receipt.kind })}
              >
                {printingReceiptId === printKey({ id: receipt.payment_id, kind: receipt.kind }) ? (
                  <span className="spinner-border spinner-border-sm me-2" role="status" aria-hidden="true"></span>
                ) : (
                  <i className="bi bi-printer me-2"></i>
                )}
                Print Receipt
              </button>
              <button
                type="button"
                className="btn btn-outline-secondary mt-3 ms-2"
                onClick={() => setReceipt(null)}
              >
                Dismiss
              </button>
            </div>

            {receipt.qr_code_base64 && (
              <div className="col-md-4 text-center">
                <img
                  src={`data:image/png;base64,${receipt.qr_code_base64}`}
                  alt="Receipt verification QR code"
                  style={{ width: "140px", height: "140px" }}
                />
                <div className="text-muted-soft mt-1" style={{ fontSize: "var(--fs-xs)" }}>
                  Scan to verify this receipt
                </div>
              </div>
            )}
          </div>
        )}
      </div>
    ) : null;

  return (
    <div>
      <Breadcrumb
        items={[
          { label: "Dashboard", href: "/finance" },
          { label: "Payments", href: "/finance/payments" },
          { label: "All Payments", href: "#" },
        ]}
      />

      <div className="page-header">
        <div>
          <h1 className="page-title">Payments</h1>
          <p className="page-subtitle">Record and manage all fee payments made by students</p>
        </div>
        <span className="badge badge-neutral" style={{ fontSize: "0.85rem", padding: "0.4rem 0.8rem" }}>
          <i className="bi bi-cash-stack me-1"></i>
          {count} payments
        </span>
      </div>

      {message && (
        <div className={`alert alert-${messageType} alert-dismissible fade show`} role="alert">
          {message}
          <button type="button" className="btn-close" onClick={() => setMessage("")}></button>
        </div>
      )}

      {/* ================= TABS ================= */}
      <ul className="nav nav-tabs mb-4">
        <li className="nav-item">
          <button
            type="button"
            className={`nav-link ${activeTab === "payment" ? "active" : ""}`}
            onClick={() => setActiveTab("payment")}
          >
            <i className="bi bi-cash-coin me-1"></i>
            Payment
          </button>
        </li>
        <li className="nav-item">
          <button
            type="button"
            className={`nav-link ${activeTab === "other" ? "active" : ""}`}
            onClick={() => setActiveTab("other")}
          >
            <i className="bi bi-bag-check me-1"></i>
            Other Payments
          </button>
        </li>
        <li className="nav-item">
          <button
            type="button"
            className={`nav-link ${activeTab === "payments" ? "active" : ""}`}
            onClick={() => setActiveTab("payments")}
          >
            <i className="bi bi-list-ul me-1"></i>
            Payments
            <span className="badge badge-neutral ms-2">{count}</span>
          </button>
        </li>
        <li className="nav-item">
          <button
            type="button"
            className={`nav-link ${activeTab === "edit" ? "active" : ""}`}
            onClick={() => setActiveTab("edit")}
          >
            <i className="bi bi-pencil-square me-1"></i>
            Edit Payment
          </button>
        </li>
        <li className="nav-item">
          <button
            type="button"
            className={`nav-link ${activeTab === "alumni" ? "active" : ""}`}
            onClick={() => setActiveTab("alumni")}
          >
            <i className="bi bi-mortarboard me-1"></i>
            Alumni Payment
          </button>
        </li>
      </ul>

      {activeTab === "payment" && (
        <>
          {/* ================= STEP 1: FIND + SELECT STUDENT ================= */}
          <div className="card p-4 mb-4">
            <h6 className="mb-1" style={{ fontWeight: 700, color: "var(--ink-900)" }}>
              <i className="bi bi-search me-2" style={{ color: "var(--blue-700)" }}></i>
              Record a Payment
            </h6>
            <p className="text-muted-soft mb-3" style={{ fontSize: "var(--fs-sm)" }}>
              Search for the student by admission number or name, then select them. The payment is applied
              to their oldest unpaid term first, so arrears are always cleared correctly. Anything paid
              above the total balance is saved as credit for the next term. For uniform, admission,
              holiday tuition or trips, use the <strong>Other Payments</strong> tab.
            </p>

            <div className="row g-2 align-items-end">
              <div className="col-md-8">
                <label className="form-label">Admission No. or Student Name</label>
                <div className="input-group">
                  <span className="input-group-text bg-white">
                    <i className="bi bi-person-badge"></i>
                  </span>
                  <input
                    className="form-control"
                    placeholder="e.g. 00081 or Jane Wanjiru"
                    value={studentQuery}
                    onChange={(e) => setStudentQuery(e.target.value)}
                    autoFocus
                  />
                  {studentQuery && (
                    <button className="btn btn-outline-secondary" type="button" onClick={clearStudentSearch}>
                      <i className="bi bi-x-lg"></i>
                    </button>
                  )}
                </div>
              </div>
            </div>

            {/* search state */}
            <div className="mt-3">
              {studentSearchLoading && (
                <div className="d-flex align-items-center text-muted-soft" style={{ fontSize: "var(--fs-sm)" }}>
                  <span className="spinner-border spinner-border-sm me-2"></span>
                  Searching...
                </div>
              )}

              {!studentSearchLoading && !debouncedStudentQuery && (
                <div className="empty-state py-3">
                  <i className="bi bi-person-lines-fill"></i>
                  <p className="text-muted-soft mb-0">
                    Start typing an admission number or student name to bring up their fee balance.
                  </p>
                </div>
              )}

              {!studentSearchLoading && debouncedStudentQuery && studentSearchError && (
                <div className="alert alert-warning py-2 mb-0" style={{ fontSize: "var(--fs-sm)" }}>
                  <i className="bi bi-info-circle me-1"></i>
                  {studentSearchError}
                </div>
              )}

              {!studentSearchLoading &&
                studentResults.length > 0 &&
                (() => {
                  const selected = studentResults.find((s) => s.admission_no === selectedAdmission);

                  // The most recently issued invoice already folds in earlier arrears
                  // (brought_forward), so its balance is the student's total owed.
                  const latestInvoice = selected
                    ? [...selected.invoices].sort(
                        (a, b) => new Date(a.issued_at) - new Date(b.issued_at) || a.id - b.id
                      ).at(-1)
                    : null;
                  const totalOwed = latestInvoice ? Number(latestInvoice.balance) : 0;

                  return (
                    <>
                      <div className="text-muted-soft mb-2" style={{ fontSize: "var(--fs-sm)" }}>
                        {studentResults.length > 1 ? "Select the student to pay for:" : "Student found:"}
                      </div>
                      <div className="d-flex flex-column gap-2 mb-3">
                        {studentResults.map((s) => {
                          const isSelected = selectedAdmission === s.admission_no;
                          return (
                            <button
                              key={s.admission_no}
                              type="button"
                              onClick={() => setSelectedAdmission(isSelected ? null : s.admission_no)}
                              className={`btn text-start d-flex justify-content-between align-items-center px-3 py-2 ${
                                isSelected ? "btn-primary" : "btn-outline-secondary"
                              }`}
                            >
                              <span>
                                <strong>{s.admission_no}</strong>
                                {"  "}
                                {s.student_name}
                              </span>
                              {isSelected && <i className="bi bi-check-circle-fill"></i>}
                            </button>
                          );
                        })}
                      </div>

                      {selected && (
                        <div className="border rounded-3 overflow-hidden">
                          <div className="d-flex justify-content-between align-items-center px-3 py-3 bg-white">
                            <div>
                              <div style={{ fontWeight: 700 }}>{selected.student_name}</div>
                              <div className="text-muted-soft" style={{ fontSize: "var(--fs-sm)" }}>
                                {selected.admission_no}
                              </div>
                            </div>
                            <div className="text-end">
                              <div className="text-muted-soft" style={{ fontSize: "var(--fs-xs)" }}>
                                Total balance owed
                              </div>
                              <div className="fw-bold fs-5" style={{ color: "var(--danger-600, #dc3545)" }}>
                                KES {currency(totalOwed)}
                              </div>
                            </div>
                          </div>

                          <div className="table-responsive border-top">
                            <table className="table table-sm mb-0">
                              <thead>
                                <tr>
                                  <th>Term</th>
                                  <th>Class</th>
                                  <th className="text-end">Due</th>
                                  <th className="text-end">Paid</th>
                                  <th className="text-end">Balance</th>
                                </tr>
                              </thead>
                              <tbody>
                                {selected.invoices.map((inv) => (
                                  <tr key={inv.id}>
                                    <td>{inv.term_label}</td>
                                    <td>{inv.grade_level_name}</td>
                                    <td className="text-end">KES {currency(inv.amount_due)}</td>
                                    <td className="text-end">KES {currency(inv.amount_paid)}</td>
                                    <td className="text-end fw-bold">KES {currency(inv.balance)}</td>
                                  </tr>
                                ))}
                              </tbody>
                            </table>
                          </div>

                          <div className="p-3 border-top bg-white text-end">
                            <button
                              type="button"
                              className="btn btn-success"
                              onClick={() => openBalancePaymentPanel(selected, totalOwed)}
                            >
                              <i className="bi bi-cash-coin me-1"></i>
                              Pay Balance
                            </button>
                          </div>
                        </div>
                      )}
                    </>
                  );
                })()}
            </div>
          </div>

          {/* ================= STEP 2: PAYMENT PANEL (MODAL) ================= */}
          {payingBalance && (
            <div className="modal fade show d-block" tabIndex="-1" style={{ backgroundColor: "rgba(15,23,42,0.5)" }}>
              <div className="modal-dialog modal-dialog-centered">
                <div className="modal-content">
                  <div className="modal-header">
                    <h6 className="modal-title mb-0" style={{ fontWeight: 700 }}>
                      <i className="bi bi-cash-coin me-2" style={{ color: "var(--blue-700)" }}></i>
                      Record Payment
                    </h6>
                    <button type="button" className="btn-close" onClick={closePaymentPanel}></button>
                  </div>
                  <form onSubmit={requestConfirmation}>
                    <div className="modal-body">
                      <div
                        className="d-flex justify-content-between mb-3 p-2 rounded-2"
                        style={{ background: "var(--surface-100, #f8f9fa)" }}
                      >
                        <div>
                          <div style={{ fontWeight: 600 }}>{payingBalance.student_name}</div>
                          <div className="text-muted-soft" style={{ fontSize: "var(--fs-sm)" }}>
                            {payingBalance.admission_no} · All outstanding terms
                          </div>
                        </div>
                        <div className="text-end">
                          <div className="text-muted-soft" style={{ fontSize: "var(--fs-xs)" }}>
                            Balance due
                          </div>
                          <div className="fw-bold" style={{ color: "var(--danger-600, #dc3545)" }}>
                            KES {currency(activeBalanceDue)}
                          </div>
                        </div>
                      </div>

                      {paymentError && (
                        <div className="alert alert-danger py-2" style={{ fontSize: "var(--fs-sm)" }}>
                          {paymentError}
                        </div>
                      )}

                      <div className="mb-3">
                        <label className="form-label">Amount Received (KES)</label>
                        <input
                          type="number"
                          className="form-control"
                          required
                          min="0.01"
                          step="0.01"
                          placeholder="Type the amount received"
                          autoFocus
                          inputMode="decimal"
                          onWheel={(e) => e.currentTarget.blur()}
                          value={paymentDraft.amount}
                          onChange={(e) => setPaymentDraft({ ...paymentDraft, amount: e.target.value })}
                        />
                        {amountIsValid && excessOverBalance > 0 ? (
                          <div className="form-text-hint text-success">
                            <i className="bi bi-info-circle me-1"></i>
                            KES {currency(excessOverBalance)} above the balance will be saved as credit and
                            automatically applied to this student's next term invoice.
                          </div>
                        ) : (
                          <div className="form-text-hint">
                            Type the exact amount received. This field cannot be left blank.
                          </div>
                        )}
                      </div>

                      <div className="row g-3">
                        <div className="col-md-6">
                          <label className="form-label">Method</label>
                          <select
                            className="form-select"
                            value={paymentDraft.method}
                            onChange={(e) => setPaymentDraft({ ...paymentDraft, method: e.target.value })}
                          >
                            <optgroup label="M-Pesa">
                              <option value="PAYBILL">Paybill</option>
                              <option value="TILL">Till Number</option>
                              <option value="SENDMONEY">Send Money</option>
                              <option value="MPESA">M-Pesa (other)</option>
                            </optgroup>
                            <option value="BANK">Bank</option>
                            <option value="CASH">Cash</option>
                            <option value="CHEQUE">Cheque</option>
                          </select>
                        </div>
                        <div className="col-md-6">
                          <label className="form-label">{codeRequired ? "M-Pesa Code *" : "Reference"}</label>
                          <input
                            className="form-control"
                            required={codeRequired}
                            maxLength={codeRequired ? 10 : 60}
                            style={codeRequired ? { textTransform: "uppercase" } : undefined}
                            placeholder={codeRequired ? "e.g. SJK4H7P2QX" : "M-Pesa code / receipt no."}
                            value={paymentDraft.reference}
                            onChange={(e) => setPaymentDraft({ ...paymentDraft, reference: e.target.value })}
                          />
                        </div>
                      </div>

                      {amountIsValid && (
                      <div className="alert alert-light border py-2 mt-3 mb-0" style={{ fontSize: "var(--fs-sm)" }}>
                        You are recording <strong>KES {currency(amountNumber)}</strong> from{" "}
                        <strong>{payingBalance.student_name}</strong> ({payingBalance.admission_no}) via{" "}
                        <strong>{METHOD_LABEL[paymentDraft.method]}</strong>. Applied to the oldest term first.
                      </div>
                      )}
                    </div>
                    <div className="modal-footer">
                      <button type="button" className="btn btn-outline-secondary" onClick={closePaymentPanel}>
                        Cancel
                      </button>
                      <button type="submit" className="btn btn-primary" disabled={recording || !amountIsValid}>
                        <i className="bi bi-check2-circle me-1"></i>
                        Confirm Payment
                      </button>
                    </div>
                  </form>
                </div>
              </div>
            </div>
          )}

          {/* ================= STEP 2b: VERIFY TRANSACTION (BANK-STYLE POPUP) ================= */}
          {payingBalance && showConfirm && (
            <div
              className="modal fade show d-block"
              tabIndex="-1"
              role="dialog"
              aria-modal="true"
              style={{ backgroundColor: "rgba(15,23,42,0.8)", zIndex: 1080 }}
            >
              <div className="modal-dialog modal-dialog-centered">
                <div className="modal-content" style={{ border: "3px solid #f59e0b", overflow: "hidden" }}>
                  <div className="modal-header" style={{ background: "#fffbeb" }}>
                    <h6 className="modal-title mb-0" style={{ fontWeight: 700, color: "#92400e" }}>
                      <i className="bi bi-shield-check me-2"></i>
                      Review Transaction
                    </h6>
                  </div>

                  <div className="modal-body">
                    <div className="text-center text-muted-soft" style={{ fontSize: "var(--fs-sm)" }}>
                      Please verify the amount received before proceeding
                    </div>

                    {/* Highlighted amount */}
                    <div
                      className="text-center my-3 py-3 rounded-3"
                      style={{
                        background: "#fef3c7",
                        border: "2px dashed #f59e0b",
                      }}
                    >
                      <div
                        style={{
                          fontSize: "var(--fs-xs)",
                          fontWeight: 700,
                          color: "#92400e",
                          textTransform: "uppercase",
                          letterSpacing: "1px",
                        }}
                      >
                        Amount Received
                      </div>
                      <div style={{ fontSize: "2.4rem", fontWeight: 800, color: "#0f172a", lineHeight: 1.2 }}>
                        KES {currency(amountNumber)}
                      </div>
                    </div>

                    {/* Transaction details */}
                    <div className="border rounded-3 p-3" style={{ fontSize: "var(--fs-sm)" }}>
                      <div className="d-flex justify-content-between mb-1">
                        <span className="text-muted-soft">Student</span>
                        <strong>{payingBalance.student_name}</strong>
                      </div>
                      <div className="d-flex justify-content-between mb-1">
                        <span className="text-muted-soft">Admission No</span>
                        <strong>{payingBalance.admission_no}</strong>
                      </div>
                      <div className="d-flex justify-content-between mb-1">
                        <span className="text-muted-soft">Payment Method</span>
                        <strong>{METHOD_LABEL[paymentDraft.method]}</strong>
                      </div>
                      <div className="d-flex justify-content-between mb-1">
                        <span className="text-muted-soft">{codeRequired ? "M-Pesa Code" : "Reference"}</span>
                        <strong>
                          {codeRequired
                            ? paymentDraft.reference.trim().toUpperCase() || "-"
                            : paymentDraft.reference || "-"}
                        </strong>
                      </div>
                      <hr className="my-2" />
                      <div className="d-flex justify-content-between mb-1">
                        <span className="text-muted-soft">Balance Before</span>
                        <strong>KES {currency(activeBalanceDue)}</strong>
                      </div>
                      <div className="d-flex justify-content-between">
                        <span className="text-muted-soft">
                          {balanceAfterPayment < 0 ? "Credit After Payment" : "Balance After"}
                        </span>
                        <strong
                          style={{
                            color:
                              balanceAfterPayment > 0
                                ? "#b91c1c"
                                : balanceAfterPayment < 0
                                ? "#166534"
                                : "#0f172a",
                          }}
                        >
                          {balanceAfterPayment === 0
                            ? "KES 0 (Fully paid)"
                            : `KES ${currency(Math.abs(balanceAfterPayment))}`}
                        </strong>
                      </div>
                    </div>

                    {excessOverBalance > 0 && (
                      <div className="mt-2 text-success" style={{ fontSize: "var(--fs-sm)" }}>
                        <i className="bi bi-info-circle me-1"></i>
                        KES {currency(excessOverBalance)} above the balance will be saved as credit.
                      </div>
                    )}
                    {amountNumber < activeBalanceDue && (
                      <div className="mt-2" style={{ fontSize: "var(--fs-sm)", color: "#b45309" }}>
                        <i className="bi bi-info-circle me-1"></i>
                        Partial payment: KES {currency(activeBalanceDue - amountNumber)} will remain unpaid.
                      </div>
                    )}

                    {/* Verification checkbox */}
                    <div
                      className="form-check mt-3 p-2 ps-5 rounded-2"
                      style={{ background: "#fef2f2", border: "1px solid #fecaca" }}
                    >
                      <input
                        className="form-check-input"
                        type="checkbox"
                        id="confirmAmountVerified"
                        checked={confirmChecked}
                        disabled={recording}
                        onChange={(e) => setConfirmChecked(e.target.checked)}
                      />
                      <label
                        className="form-check-label"
                        htmlFor="confirmAmountVerified"
                        style={{ fontSize: "var(--fs-sm)", fontWeight: 600, color: "#b91c1c" }}
                      >
                        I have verified that KES {currency(amountNumber)} was received (cash count, M-Pesa
                        message or bank slip).
                      </label>
                    </div>
                  </div>

                  <div className="modal-footer">
                    <button
                      type="button"
                      className="btn btn-outline-secondary"
                      onClick={cancelConfirmation}
                      disabled={recording}
                    >
                      <i className="bi bi-arrow-left me-1"></i>
                      Back
                    </button>
                    <button
                      type="button"
                      className="btn btn-success"
                      onClick={submitPayment}
                      disabled={!confirmChecked || recording}
                    >
                      {recording ? (
                        <>
                          <span className="spinner-border spinner-border-sm me-2"></span>
                          Processing...
                        </>
                      ) : (
                        <>
                          <i className="bi bi-check2-circle me-1"></i>
                          Confirm &amp; Record
                        </>
                      )}
                    </button>
                  </div>
                </div>
              </div>
            </div>
          )}

          {/* ================= STEP 3: RECEIPT ================= */}
          {receiptCard}
        </>
      )}

      {/* ================= OTHER PAYMENTS TAB ================= */}
      {activeTab === "other" && (
        <>
          <div className="card p-4 mb-4">
            <div className="d-flex justify-content-between align-items-start flex-wrap gap-2">
              <div>
                <h6 className="mb-1" style={{ fontWeight: 700, color: "var(--ink-900)" }}>
                  <i className="bi bi-bag-check me-2" style={{ color: "var(--blue-700)" }}></i>
                  Record an Other Payment
                </h6>
                <p className="text-muted-soft mb-0" style={{ fontSize: "var(--fs-sm)" }}>
                  For uniform, tie, badge, admission fee, holiday tuition, trips and anything else that is
                  not term fees. These payments do <strong>not</strong> change the student's fee balance. You
                  can add several items on one receipt.
                </p>
              </div>
              <button
                type="button"
                className="btn btn-sm btn-outline-secondary"
                onClick={() => setShowItemManager((v) => !v)}
              >
                <i className="bi bi-gear me-1"></i>
                {showItemManager ? "Hide items" : "Manage items & prices"}
              </button>
            </div>

            {/* ---- Items catalogue manager ---- */}
            {showItemManager && (
              <div className="border rounded-3 p-3 mt-3">
                {itemError && (
                  <div className="alert alert-danger py-2" style={{ fontSize: "var(--fs-sm)" }}>
                    {itemError}
                  </div>
                )}

                <form onSubmit={submitNewItem} className="row g-2 align-items-end mb-3">
                  <div className="col-md-4">
                    <label className="form-label">Item name</label>
                    <input
                      className="form-control form-control-sm"
                      placeholder="e.g. School Tie, Form 4 Tour 2026"
                      value={newItem.name}
                      onChange={(e) => setNewItem({ ...newItem, name: e.target.value })}
                    />
                  </div>
                  <div className="col-md-3">
                    <label className="form-label">Category</label>
                    <select
                      className="form-select form-select-sm"
                      value={newItem.category}
                      onChange={(e) => setNewItem({ ...newItem, category: e.target.value })}
                    >
                      {Object.entries(CATEGORY_LABEL).map(([value, label]) => (
                        <option key={value} value={value}>
                          {label}
                        </option>
                      ))}
                    </select>
                  </div>
                  <div className="col-md-3">
                    <label className="form-label">Default price (KES)</label>
                    <input
                      type="number"
                      min="0"
                      step="0.01"
                      className="form-control form-control-sm"
                      onWheel={(e) => e.currentTarget.blur()}
                      value={newItem.default_price}
                      onChange={(e) => setNewItem({ ...newItem, default_price: e.target.value })}
                    />
                  </div>
                  <div className="col-md-2">
                    <button type="submit" className="btn btn-sm btn-primary w-100" disabled={itemSaving}>
                      <i className="bi bi-plus-lg me-1"></i>
                      Add item
                    </button>
                  </div>
                </form>

                {otherItemsLoading ? (
                  <div className="text-muted-soft" style={{ fontSize: "var(--fs-sm)" }}>
                    <span className="spinner-border spinner-border-sm me-2"></span>Loading items...
                  </div>
                ) : otherItems.length === 0 ? (
                  <div className="text-muted-soft" style={{ fontSize: "var(--fs-sm)" }}>
                    No items yet. Add your first item above (for example "School Tie").
                  </div>
                ) : (
                  <div className="table-responsive">
                    <table className="table table-sm mb-0" style={{ fontSize: "var(--fs-sm)" }}>
                      <thead>
                        <tr>
                          <th>Item</th>
                          <th>Category</th>
                          <th style={{ width: 150 }}>Default price</th>
                          <th className="text-center">Active</th>
                        </tr>
                      </thead>
                      <tbody>
                        {otherItems.map((item) => (
                          <tr key={item.id} style={item.is_active ? undefined : { opacity: 0.55 }}>
                            <td>{item.name}</td>
                            <td>{CATEGORY_LABEL[item.category] || item.category}</td>
                            <td>
                              <input
                                type="number"
                                min="0"
                                step="0.01"
                                className="form-control form-control-sm"
                                defaultValue={item.default_price}
                                key={`${item.id}-${item.default_price}`}
                                onWheel={(e) => e.currentTarget.blur()}
                                onBlur={(e) => updateItemPrice(item, e.target.value)}
                              />
                            </td>
                            <td className="text-center">
                              <div className="form-check form-switch d-inline-block">
                                <input
                                  className="form-check-input"
                                  type="checkbox"
                                  checked={item.is_active}
                                  onChange={() => toggleItemActive(item)}
                                />
                              </div>
                            </td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                )}
              </div>
            )}

            {otherError && (
              <div className="alert alert-danger py-2 mt-3 mb-0" style={{ fontSize: "var(--fs-sm)" }}>
                {otherError}
              </div>
            )}

            <form onSubmit={requestOtherConfirmation} className="mt-3">
              {/* ---- Payer ---- */}
              <div className="mb-3">
                <div className="btn-group btn-group-sm mb-2" role="group">
                  <button
                    type="button"
                    className={`btn ${otherPayerMode === "student" ? "btn-primary" : "btn-outline-secondary"}`}
                    onClick={() => setOtherPayerMode("student")}
                  >
                    <i className="bi bi-person-badge me-1"></i>Existing student
                  </button>
                  <button
                    type="button"
                    className={`btn ${otherPayerMode === "other" ? "btn-primary" : "btn-outline-secondary"}`}
                    onClick={() => setOtherPayerMode("other")}
                  >
                    <i className="bi bi-person-plus me-1"></i>Not a student yet (e.g. admission)
                  </button>
                </div>

                {otherPayerMode === "student" ? (
                  otherStudent ? (
                    <div
                      className="d-flex justify-content-between align-items-center p-2 rounded-2 border"
                      style={{ background: "var(--surface-100, #f8f9fa)" }}
                    >
                      <div>
                        <div style={{ fontWeight: 600 }}>{otherStudent.full_name}</div>
                        <div className="text-muted-soft" style={{ fontSize: "var(--fs-sm)" }}>
                          {otherStudent.admission_no}
                          {otherStudent.current_classroom ? ` · ${otherStudent.current_classroom}` : ""}
                        </div>
                      </div>
                      <button
                        type="button"
                        className="btn btn-sm btn-outline-secondary"
                        onClick={() => {
                          setOtherStudent(null);
                          setOtherStudentQuery("");
                        }}
                      >
                        Change
                      </button>
                    </div>
                  ) : (
                    <>
                      <div className="input-group" style={{ maxWidth: 480 }}>
                        <span className="input-group-text bg-white">
                          <i className="bi bi-search"></i>
                        </span>
                        <input
                          className="form-control"
                          placeholder="Admission number or student name"
                          value={otherStudentQuery}
                          onChange={(e) => setOtherStudentQuery(e.target.value)}
                        />
                      </div>
                      {otherStudentLoading && (
                        <div className="text-muted-soft mt-2" style={{ fontSize: "var(--fs-sm)" }}>
                          <span className="spinner-border spinner-border-sm me-2"></span>Searching...
                        </div>
                      )}
                      {!otherStudentLoading && otherStudentResults.length > 0 && (
                        <div className="d-flex flex-column gap-1 mt-2" style={{ maxWidth: 480 }}>
                          {otherStudentResults.map((s) => (
                            <button
                              key={s.id}
                              type="button"
                              className="btn btn-outline-secondary text-start btn-sm"
                              onClick={() => {
                                setOtherStudent({
                                  admission_no: s.admission_no,
                                  full_name: s.full_name,
                                  current_classroom: s.current_classroom,
                                });
                                setOtherStudentResults([]);
                              }}
                            >
                              <strong>{s.admission_no}</strong> {s.full_name}
                              {s.current_classroom ? (
                                <span className="text-muted-soft"> · {s.current_classroom}</span>
                              ) : null}
                            </button>
                          ))}
                        </div>
                      )}
                      {!otherStudentLoading && otherStudentDebounced && otherStudentResults.length === 0 && (
                        <div className="text-muted-soft mt-2" style={{ fontSize: "var(--fs-sm)" }}>
                          No student found. Use "Not a student yet" for admission applicants.
                        </div>
                      )}
                    </>
                  )
                ) : (
                  <div className="row g-2" style={{ maxWidth: 640 }}>
                    <div className="col-md-7">
                      <label className="form-label">Payer name *</label>
                      <input
                        className="form-control"
                        maxLength={150}
                        placeholder="e.g. Mary Atieno (parent of applicant)"
                        value={otherDraft.payer_name}
                        onChange={(e) => setOtherDraft({ ...otherDraft, payer_name: e.target.value })}
                      />
                    </div>
                    <div className="col-md-5">
                      <label className="form-label">Phone (optional)</label>
                      <input
                        className="form-control"
                        maxLength={20}
                        value={otherDraft.payer_phone}
                        onChange={(e) => setOtherDraft({ ...otherDraft, payer_phone: e.target.value })}
                      />
                    </div>
                  </div>
                )}
              </div>

              {/* ---- Items ---- */}
              <div className="table-responsive mb-2">
                <table className="table table-sm align-middle mb-0">
                  <thead>
                    <tr>
                      <th>Item</th>
                      <th style={{ width: 90 }}>Qty</th>
                      <th style={{ width: 140 }}>Unit price (KES)</th>
                      <th className="text-end" style={{ width: 130 }}>
                        Amount
                      </th>
                      <th style={{ width: 40 }}></th>
                    </tr>
                  </thead>
                  <tbody>
                    {otherLines.map((line, idx) => (
                      <tr key={idx}>
                        <td>
                          <select
                            className="form-select form-select-sm"
                            value={line.item_id}
                            onChange={(e) => pickOtherItem(idx, e.target.value)}
                          >
                            <option value="">Select item...</option>
                            {Object.entries(itemsByCategory).map(([category, items]) => (
                              <optgroup key={category} label={CATEGORY_LABEL[category] || category}>
                                {items.map((item) => (
                                  <option key={item.id} value={item.id}>
                                    {item.name}
                                  </option>
                                ))}
                              </optgroup>
                            ))}
                          </select>
                        </td>
                        <td>
                          <input
                            type="number"
                            min="1"
                            step="1"
                            className="form-control form-control-sm"
                            onWheel={(e) => e.currentTarget.blur()}
                            value={line.quantity}
                            onChange={(e) => updateOtherLine(idx, { quantity: e.target.value })}
                          />
                        </td>
                        <td>
                          <input
                            type="number"
                            min="0.01"
                            step="0.01"
                            className="form-control form-control-sm"
                            onWheel={(e) => e.currentTarget.blur()}
                            value={line.unit_price}
                            onChange={(e) => updateOtherLine(idx, { unit_price: e.target.value })}
                          />
                        </td>
                        <td className="text-end fw-bold">KES {currency(otherLineTotal(line))}</td>
                        <td className="text-end">
                          <button
                            type="button"
                            className="btn btn-sm btn-outline-danger"
                            title="Remove line"
                            onClick={() => removeOtherLine(idx)}
                          >
                            <i className="bi bi-x-lg"></i>
                          </button>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                  <tfoot>
                    <tr>
                      <td colSpan={3} className="text-end fw-bold">
                        Total
                      </td>
                      <td className="text-end fw-bold fs-6">KES {currency(otherGrandTotal)}</td>
                      <td></td>
                    </tr>
                  </tfoot>
                </table>
              </div>
              <button type="button" className="btn btn-sm btn-outline-primary mb-3" onClick={addOtherLine}>
                <i className="bi bi-plus-lg me-1"></i>Add another item
              </button>

              {otherItems.length > 0 && Object.keys(itemsByCategory).length === 0 && (
                <div className="alert alert-warning py-2" style={{ fontSize: "var(--fs-sm)" }}>
                  All items are switched off. Turn at least one on under "Manage items & prices".
                </div>
              )}

              {/* ---- Payment details ---- */}
              <div className="row g-3">
                <div className="col-md-3">
                  <label className="form-label">Method</label>
                  <select
                    className="form-select"
                    value={otherDraft.method}
                    onChange={(e) => setOtherDraft({ ...otherDraft, method: e.target.value })}
                  >
                    <optgroup label="M-Pesa">
                      <option value="PAYBILL">Paybill</option>
                      <option value="TILL">Till Number</option>
                      <option value="SENDMONEY">Send Money</option>
                      <option value="MPESA">M-Pesa (other)</option>
                    </optgroup>
                    <option value="BANK">Bank</option>
                    <option value="CASH">Cash</option>
                    <option value="CHEQUE">Cheque</option>
                  </select>
                </div>
                <div className="col-md-3">
                  <label className="form-label">{otherCodeRequired ? "M-Pesa Code *" : "Reference"}</label>
                  <input
                    className="form-control"
                    maxLength={otherCodeRequired ? 10 : 60}
                    style={otherCodeRequired ? { textTransform: "uppercase" } : undefined}
                    placeholder={otherCodeRequired ? "e.g. SJK4H7P2QX" : "Optional"}
                    value={otherDraft.reference}
                    onChange={(e) => setOtherDraft({ ...otherDraft, reference: e.target.value })}
                  />
                </div>
                <div className="col-md-3">
                  <label className="form-label">Term (optional)</label>
                  <select
                    className="form-select"
                    value={otherDraft.term_id}
                    onChange={(e) => setOtherDraft({ ...otherDraft, term_id: e.target.value })}
                  >
                    <option value="">Not term-specific</option>
                    {terms.map((t) => (
                      <option key={t.id} value={t.id}>
                        {t.term_number ? `Term ${t.term_number}` : `Term #${t.id}`}
                        {t.academic_year_label ? ` ${t.academic_year_label}` : ""}
                      </option>
                    ))}
                  </select>
                </div>
                <div className="col-md-3">
                  <label className="form-label">Note (optional)</label>
                  <input
                    className="form-control"
                    maxLength={255}
                    placeholder="e.g. Size 34 trousers"
                    value={otherDraft.note}
                    onChange={(e) => setOtherDraft({ ...otherDraft, note: e.target.value })}
                  />
                </div>
              </div>

              <div className="mt-4 d-flex gap-2">
                <button type="submit" className="btn btn-primary" disabled={otherSaving || otherGrandTotal <= 0}>
                  <i className="bi bi-check2-circle me-1"></i>
                  Review &amp; Record
                </button>
                <button type="button" className="btn btn-outline-secondary" onClick={resetOtherForm}>
                  Clear
                </button>
              </div>
            </form>
          </div>

          {/* ---- Confirmation popup ---- */}
          {showOtherConfirm && (
            <div
              className="modal fade show d-block"
              tabIndex="-1"
              role="dialog"
              aria-modal="true"
              style={{ backgroundColor: "rgba(15,23,42,0.8)", zIndex: 1080 }}
            >
              <div className="modal-dialog modal-dialog-centered">
                <div className="modal-content" style={{ border: "3px solid #f59e0b", overflow: "hidden" }}>
                  <div className="modal-header" style={{ background: "#fffbeb" }}>
                    <h6 className="modal-title mb-0" style={{ fontWeight: 700, color: "#92400e" }}>
                      <i className="bi bi-shield-check me-2"></i>
                      Review Transaction
                    </h6>
                  </div>
                  <div className="modal-body">
                    <div
                      className="text-center my-2 py-3 rounded-3"
                      style={{ background: "#fef3c7", border: "2px dashed #f59e0b" }}
                    >
                      <div
                        style={{
                          fontSize: "var(--fs-xs)",
                          fontWeight: 700,
                          color: "#92400e",
                          textTransform: "uppercase",
                          letterSpacing: "1px",
                        }}
                      >
                        Amount Received
                      </div>
                      <div style={{ fontSize: "2.4rem", fontWeight: 800, color: "#0f172a", lineHeight: 1.2 }}>
                        KES {currency(otherGrandTotal)}
                      </div>
                    </div>

                    <div className="border rounded-3 p-3" style={{ fontSize: "var(--fs-sm)" }}>
                      <div className="d-flex justify-content-between mb-1">
                        <span className="text-muted-soft">Payer</span>
                        <strong>
                          {otherPayerMode === "student"
                            ? `${otherStudent?.full_name} (${otherStudent?.admission_no})`
                            : otherDraft.payer_name.trim()}
                        </strong>
                      </div>
                      <div className="d-flex justify-content-between mb-1">
                        <span className="text-muted-soft">Method</span>
                        <strong>{METHOD_LABEL[otherDraft.method]}</strong>
                      </div>
                      <div className="d-flex justify-content-between mb-2">
                        <span className="text-muted-soft">{otherCodeRequired ? "M-Pesa Code" : "Reference"}</span>
                        <strong>{otherRef || "-"}</strong>
                      </div>
                      <hr className="my-2" />
                      {otherLines.map((l, i) => {
                        const item = otherItems.find((it) => String(it.id) === String(l.item_id));
                        return (
                          <div key={i} className="d-flex justify-content-between mb-1">
                            <span>
                              {item?.name} × {l.quantity}
                            </span>
                            <strong>KES {currency(otherLineTotal(l))}</strong>
                          </div>
                        );
                      })}
                    </div>

                    <div
                      className="form-check mt-3 p-2 ps-5 rounded-2"
                      style={{ background: "#fef2f2", border: "1px solid #fecaca" }}
                    >
                      <input
                        className="form-check-input"
                        type="checkbox"
                        id="confirmOtherVerified"
                        checked={otherConfirmChecked}
                        disabled={otherSaving}
                        onChange={(e) => setOtherConfirmChecked(e.target.checked)}
                      />
                      <label
                        className="form-check-label"
                        htmlFor="confirmOtherVerified"
                        style={{ fontSize: "var(--fs-sm)", fontWeight: 600, color: "#b91c1c" }}
                      >
                        I have verified that KES {currency(otherGrandTotal)} was received (cash count, M-Pesa
                        message or bank slip).
                      </label>
                    </div>
                  </div>
                  <div className="modal-footer">
                    <button
                      type="button"
                      className="btn btn-outline-secondary"
                      onClick={() => setShowOtherConfirm(false)}
                      disabled={otherSaving}
                    >
                      <i className="bi bi-arrow-left me-1"></i>
                      Back
                    </button>
                    <button
                      type="button"
                      className="btn btn-success"
                      onClick={submitOtherPayment}
                      disabled={!otherConfirmChecked || otherSaving}
                    >
                      {otherSaving ? (
                        <>
                          <span className="spinner-border spinner-border-sm me-2"></span>
                          Processing...
                        </>
                      ) : (
                        <>
                          <i className="bi bi-check2-circle me-1"></i>
                          Confirm &amp; Record
                        </>
                      )}
                    </button>
                  </div>
                </div>
              </div>
            </div>
          )}

          {/* ---- Receipt (same card as fee payments) ---- */}
          {receiptCard}

          {/* ---- History of other payments ---- */}
          <div className="table-wrap">
            <div className="table-wrap__header">
              <span style={{ fontWeight: 600, color: "var(--ink-900)" }}>
                <i className="bi bi-list-ul me-2" style={{ color: "var(--blue-700)" }}></i>
                Other Payments History
              </span>
              <span style={{ fontSize: "var(--fs-xs)", color: "var(--ink-400)" }}>
                {otherCount} payment{otherCount !== 1 ? "s" : ""} found
              </span>
            </div>

            <div
              className="d-flex flex-wrap align-items-center gap-2 px-3 py-2 border-bottom"
              style={{ fontSize: "var(--fs-xs)" }}
            >
              <div className="input-group input-group-sm" style={{ width: 260 }}>
                <span className="input-group-text bg-white px-2">
                  <i className="bi bi-search"></i>
                </span>
                <input
                  className="form-control"
                  placeholder="Search receipt, student, payer..."
                  value={otherSearch}
                  onChange={(e) => setOtherSearch(e.target.value)}
                />
              </div>
              <select
                className="form-select form-select-sm"
                style={{ width: 170 }}
                value={otherCategoryFilter}
                onChange={(e) => setOtherCategoryFilter(e.target.value)}
              >
                <option value="">All categories</option>
                {Object.entries(CATEGORY_LABEL).map(([value, label]) => (
                  <option key={value} value={value}>
                    {label}
                  </option>
                ))}
              </select>
              <span className="ms-auto">
                <button
                  className="btn btn-sm btn-success"
                  type="button"
                  onClick={downloadOtherExcel}
                  disabled={exportingOtherExcel}
                >
                  {exportingOtherExcel ? (
                    <span className="spinner-border spinner-border-sm" role="status" aria-hidden="true"></span>
                  ) : (
                    <>
                      <i className="bi bi-file-earmark-excel me-1"></i>Excel
                    </>
                  )}
                </button>
              </span>
            </div>

            {otherListLoading ? (
              <TableSkeleton rows={5} columns={8} />
            ) : otherPayments.length === 0 ? (
              <div className="empty-state">
                <i className="bi bi-bag"></i>
                <h6>No other payments found</h6>
                <p className="text-muted-soft">Uniform, admission, holiday tuition and trip payments will appear here.</p>
              </div>
            ) : (
              <>
                <div className="table-responsive">
                  <table className="table table-hover table-sm mb-0" style={{ fontSize: "var(--fs-sm)" }}>
                    <thead>
                      <tr>
                        <th>Date</th>
                        <th>Receipt No</th>
                        <th>Student / Payer</th>
                        <th>Items</th>
                        <th className="text-end">Amount</th>
                        <th>Method</th>
                        <th>Reference</th>
                        <th>Recorded By</th>
                        <th className="text-center">Receipt</th>
                      </tr>
                    </thead>
                    <tbody>
                      {otherPayments.map((p) => {
                        const key = printKey({ id: p.id, kind: "OTHER" });
                        return (
                          <tr key={p.id}>
                            <td style={{ color: "var(--ink-600)" }}>
                              {p.paid_at ? new Date(p.paid_at).toLocaleDateString("en-KE") : "-"}
                            </td>
                            <td style={{ fontWeight: 600, color: "var(--blue-700)" }}>{p.receipt_no}</td>
                            <td className="cell-name">
                              {p.student_name}
                              {p.admission_no && p.admission_no !== "-" && (
                                <div className="text-muted-soft" style={{ fontSize: "var(--fs-xs)" }}>
                                  {p.admission_no}
                                </div>
                              )}
                            </td>
                            <td>{p.items}</td>
                            <td className="text-end fw-bold" style={{ color: "var(--success-600)" }}>
                              KES {currency(p.total_amount)}
                            </td>
                            <td>
                              <span className={`badge ${METHOD_BADGE[p.method] || "badge-neutral"}`}>
                                <i className={`bi ${METHOD_ICON[p.method] || "bi-credit-card"} me-1`}></i>
                                {METHOD_LABEL[p.method] || p.method}
                              </span>
                            </td>
                            <td>{p.reference || <span className="text-muted-soft">-</span>}</td>
                            <td style={{ color: "var(--ink-600)" }}>{p.recorded_by_name}</td>
                            <td className="text-center">
                              <button
                                type="button"
                                className="btn btn-sm btn-outline-primary"
                                title="Print this receipt"
                                onClick={() => handlePrintPaymentReceipt({ id: p.id, kind: "OTHER" })}
                                disabled={printingReceiptId === key}
                              >
                                {printingReceiptId === key ? (
                                  <span className="spinner-border spinner-border-sm" role="status" aria-hidden="true"></span>
                                ) : (
                                  <i className="bi bi-printer"></i>
                                )}
                              </button>
                            </td>
                          </tr>
                        );
                      })}
                    </tbody>
                  </table>
                </div>

                <Pagination
                  currentPage={otherPage}
                  totalPages={otherTotalPages}
                  onPageChange={(newPage) => loadOtherPayments(newPage)}
                  itemsPerPage={otherPageSize}
                  setItemsPerPage={() => {}}
                  startIndex={(otherPage - 1) * otherPageSize}
                  endIndex={Math.min(otherPage * otherPageSize, otherCount)}
                  totalItems={otherCount}
                />
              </>
            )}
          </div>
        </>
      )}

      {/* ================= ALUMNI PAYMENT TAB ================= */}
      {activeTab === "alumni" && (
        <div className="card p-4 mb-4">
          <h6 className="mb-1" style={{ fontWeight: 700, color: "var(--ink-900)" }}>
            <i className="bi bi-mortarboard me-2" style={{ color: "var(--blue-700)" }}></i>
            Register Alumnus
          </h6>
          <p className="text-muted-soft mb-3" style={{ fontSize: "var(--fs-sm)" }}>
            For past Form 4 leavers who are not in the system. Enter their details and any
            balance they still owe (0 if fully paid). If they owe money, you will be taken to
            the payment screen.
          </p>

          {alumniError && (
            <div className="alert alert-danger py-2" style={{ fontSize: "var(--fs-sm)" }}>
              {alumniError}
            </div>
          )}

          <form onSubmit={submitAlumni}>
            <div className="row g-3">
              <div className="col-md-4">
                <label className="form-label">First name</label>
                <input
                  className="form-control"
                  required
                  value={alumniDraft.first_name}
                  onChange={(e) => setAlumniField("first_name", e.target.value)}
                />
              </div>
              <div className="col-md-4">
                <label className="form-label">Last name</label>
                <input
                  className="form-control"
                  required
                  value={alumniDraft.last_name}
                  onChange={(e) => setAlumniField("last_name", e.target.value)}
                />
              </div>
              <div className="col-md-4">
                <label className="form-label">Gender</label>
                <select
                  className="form-select"
                  value={alumniDraft.gender}
                  onChange={(e) => setAlumniField("gender", e.target.value)}
                >
                  <option value="M">Male</option>
                  <option value="F">Female</option>
                </select>
              </div>
              <div className="col-md-4">
                <label className="form-label">Year finished Form 4</label>
                <input
                  type="number"
                  className="form-control"
                  required
                  min="1990"
                  max={new Date().getFullYear() - 1}
                  placeholder="e.g. 2022"
                  value={alumniDraft.leaving_year}
                  onChange={(e) => setAlumniField("leaving_year", e.target.value)}
                />
              </div>
              <div className="col-md-4">
                <label className="form-label">Old admission no. (optional)</label>
                <input
                  className="form-control"
                  placeholder="Leave blank to auto-generate"
                  value={alumniDraft.admission_no}
                  onChange={(e) => setAlumniField("admission_no", e.target.value)}
                />
              </div>
              <div className="col-md-4">
                <label className="form-label">Outstanding balance (KES)</label>
                <input
                  type="number"
                  className="form-control"
                  required
                  min="0"
                  step="0.01"
                  placeholder="Enter 0 if fully paid"
                  onWheel={(e) => e.currentTarget.blur()}
                  value={alumniDraft.balance}
                  onChange={(e) => setAlumniField("balance", e.target.value)}
                />
              </div>
              <div className="col-md-6">
                <label className="form-label">Phone (optional)</label>
                <input
                  className="form-control"
                  value={alumniDraft.phone_number}
                  onChange={(e) => setAlumniField("phone_number", e.target.value)}
                />
              </div>
              <div className="col-md-6">
                <label className="form-label">National ID (optional)</label>
                <input
                  className="form-control"
                  value={alumniDraft.national_id}
                  onChange={(e) => setAlumniField("national_id", e.target.value)}
                />
              </div>
            </div>

            <div className="mt-4">
              <button type="submit" className="btn btn-primary" disabled={alumniSaving}>
                {alumniSaving ? "Registering..." : "Register Alumnus"}
              </button>
            </div>
          </form>
        </div>
      )}

      {/* ================= EDIT PAYMENT TAB ================= */}
      {activeTab === "edit" && (
        <>
          {/* ---- Find the receipt ---- */}
          <div className="card p-4 mb-4">
            <h6 className="mb-1" style={{ fontWeight: 700, color: "var(--ink-900)" }}>
              <i className="bi bi-pencil-square me-2" style={{ color: "var(--blue-700)" }}></i>
              Correct a Payment
            </h6>
            <p className="text-muted-soft mb-3" style={{ fontSize: "var(--fs-sm)" }}>
              Enter the receipt number of the payment that was recorded wrongly. You can then correct the
              amount, method, reference or student. The student's balance, invoices and all reports are
              updated automatically, so there is no need to edit anything in the admin panel.
            </p>

            <form onSubmit={lookupReceiptForEdit} className="row g-2 align-items-end">
              <div className="col-md-6">
                <label className="form-label">Receipt No.</label>
                <div className="input-group">
                  <span className="input-group-text bg-white">
                    <i className="bi bi-receipt"></i>
                  </span>
                  <input
                    className="form-control"
                    placeholder="e.g. RCT-39847 or 39847"
                    value={editReceiptNo}
                    onChange={(e) => setEditReceiptNo(e.target.value)}
                    autoFocus
                  />
                </div>
              </div>
              <div className="col-auto">
                <button type="submit" className="btn btn-primary" disabled={editLoading}>
                  {editLoading ? (
                    <span className="spinner-border spinner-border-sm me-2"></span>
                  ) : (
                    <i className="bi bi-search me-2"></i>
                  )}
                  Find Receipt
                </button>
              </div>
            </form>

            {editLookupError && (
              <div className="alert alert-warning py-2 mt-3 mb-0" style={{ fontSize: "var(--fs-sm)" }}>
                <i className="bi bi-info-circle me-1"></i>
                {editLookupError}
              </div>
            )}
          </div>

          {/* ---- The edit form (shown once a receipt is found) ---- */}
          {editOriginal && (
            <div className="card p-4 mb-4">
              <div
                className="d-flex justify-content-between flex-wrap mb-3 p-2 rounded-2"
                style={{ background: "var(--surface-100, #f8f9fa)" }}
              >
                <div>
                  <div style={{ fontWeight: 700 }}>{editOriginal.receipt_no}</div>
                  <div className="text-muted-soft" style={{ fontSize: "var(--fs-sm)" }}>
                    {editOriginal.student_name} ({editOriginal.admission_no}) · {editOriginal.classroom}
                  </div>
                  <div className="text-muted-soft" style={{ fontSize: "var(--fs-xs)" }}>
                    Paid {new Date(editOriginal.paid_at).toLocaleString("en-KE")} · Recorded by{" "}
                    {editOriginal.recorded_by_name || "-"}
                  </div>
                </div>
                <div className="text-end">
                  <div className="text-muted-soft" style={{ fontSize: "var(--fs-xs)" }}>
                    Currently recorded
                  </div>
                  <div className="fw-bold fs-5">KES {currency(editOriginal.amount)}</div>
                </div>
              </div>

              {editOriginal.allocations?.length > 1 && (
                <div className="mb-3">
                  <div className="text-muted-soft mb-1" style={{ fontSize: "var(--fs-sm)" }}>
                    Currently applied to
                  </div>
                  <table className="table table-sm mb-0">
                    <tbody>
                      {editOriginal.allocations.map((a, i) => (
                        <tr key={i}>
                          <td>{a.term}</td>
                          <td className="text-end">KES {currency(a.amount)}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}

              {editError && (
                <div className="alert alert-danger py-2" style={{ fontSize: "var(--fs-sm)" }}>
                  {editError}
                </div>
              )}

              <form onSubmit={requestEditConfirmation}>
                <div className="row g-3">
                  <div className="col-md-6">
                    <label className="form-label">Student (Admission No.)</label>
                    <input
                      className="form-control"
                      value={editDraft.admission_no}
                      onChange={(e) => setEditDraft({ ...editDraft, admission_no: e.target.value })}
                    />
                    {editStudentChanged && (
                      <div className="form-text-hint" style={{ color: "#b45309" }}>
                        <i className="bi bi-exclamation-triangle me-1"></i>
                        This moves the whole receipt from {editOriginal.admission_no} to{" "}
                        {editDraft.admission_no.trim() || "…"}.
                      </div>
                    )}
                  </div>

                  <div className="col-md-6">
                    <label className="form-label">Correct Amount (KES)</label>
                    <input
                      type="number"
                      className="form-control"
                      required
                      min="0.01"
                      step="0.01"
                      inputMode="decimal"
                      onWheel={(e) => e.currentTarget.blur()}
                      value={editDraft.amount}
                      onChange={(e) => setEditDraft({ ...editDraft, amount: e.target.value })}
                    />
                  </div>

                  <div className="col-md-6">
                    <label className="form-label">Method</label>
                    <select
                      className="form-select"
                      value={editDraft.method}
                      onChange={(e) => setEditDraft({ ...editDraft, method: e.target.value })}
                    >
                      <optgroup label="M-Pesa">
                        <option value="PAYBILL">Paybill</option>
                        <option value="TILL">Till Number</option>
                        <option value="SENDMONEY">Send Money</option>
                        <option value="MPESA">M-Pesa (other)</option>
                      </optgroup>
                      <option value="BANK">Bank</option>
                      <option value="CASH">Cash</option>
                      <option value="CHEQUE">Cheque</option>
                    </select>
                  </div>

                  <div className="col-md-6">
                    <label className="form-label">{editCodeRequired ? "M-Pesa Code *" : "Reference"}</label>
                    <input
                      className="form-control"
                      required={editCodeRequired}
                      maxLength={editCodeRequired ? 10 : 60}
                      style={editCodeRequired ? { textTransform: "uppercase" } : undefined}
                      placeholder={editCodeRequired ? "e.g. SJK4H7P2QX" : "M-Pesa code / receipt no."}
                      value={editDraft.reference}
                      onChange={(e) => setEditDraft({ ...editDraft, reference: e.target.value })}
                    />
                  </div>

                  <div className="col-12">
                    <label className="form-label">Reason for correction *</label>
                    <input
                      className="form-control"
                      required
                      maxLength={255}
                      placeholder="e.g. Typed 3,000 instead of 30,000"
                      value={editDraft.reason}
                      onChange={(e) => setEditDraft({ ...editDraft, reason: e.target.value })}
                    />
                  </div>
                </div>

                <div className="mt-4 d-flex gap-2">
                  <button type="submit" className="btn btn-primary" disabled={editSaving}>
                    <i className="bi bi-check2-circle me-1"></i>
                    Review &amp; Save Correction
                  </button>
                  <button
                    type="button"
                    className="btn btn-outline-secondary"
                    onClick={() => {
                      setEditOriginal(null);
                      setEditError("");
                    }}
                  >
                    Cancel
                  </button>
                </div>
              </form>
            </div>
          )}

          {/* ---- Confirmation popup (before / after) ---- */}
          {editOriginal && showEditConfirm && (
            <div
              className="modal fade show d-block"
              tabIndex="-1"
              role="dialog"
              aria-modal="true"
              style={{ backgroundColor: "rgba(15,23,42,0.8)", zIndex: 1080 }}
            >
              <div className="modal-dialog modal-dialog-centered">
                <div className="modal-content" style={{ border: "3px solid #f59e0b", overflow: "hidden" }}>
                  <div className="modal-header" style={{ background: "#fffbeb" }}>
                    <h6 className="modal-title mb-0" style={{ fontWeight: 700, color: "#92400e" }}>
                      <i className="bi bi-shield-check me-2"></i>
                      Confirm Correction - {editOriginal.receipt_no}
                    </h6>
                  </div>

                  <div className="modal-body">
                    <table className="table table-sm" style={{ fontSize: "var(--fs-sm)" }}>
                      <thead>
                        <tr>
                          <th></th>
                          <th>Before</th>
                          <th>After</th>
                        </tr>
                      </thead>
                      <tbody>
                        {editDiffRows.map((r) => (
                          <tr
                            key={r.label}
                            style={r.changed ? { background: "#fef3c7", fontWeight: 700 } : undefined}
                          >
                            <td>{r.label}</td>
                            <td>{r.before}</td>
                            <td>{r.after}</td>
                          </tr>
                        ))}
                      </tbody>
                    </table>

                    <div className="text-muted-soft" style={{ fontSize: "var(--fs-xs)" }}>
                      Reason: {editDraft.reason}
                    </div>

                    <div
                      className="form-check mt-3 p-2 ps-5 rounded-2"
                      style={{ background: "#fef2f2", border: "1px solid #fecaca" }}
                    >
                      <input
                        className="form-check-input"
                        type="checkbox"
                        id="confirmEditVerified"
                        checked={editConfirmChecked}
                        disabled={editSaving}
                        onChange={(e) => setEditConfirmChecked(e.target.checked)}
                      />
                      <label
                        className="form-check-label"
                        htmlFor="confirmEditVerified"
                        style={{ fontSize: "var(--fs-sm)", fontWeight: 600, color: "#b91c1c" }}
                      >
                        I have checked the figures above. The old printed receipt will no longer match and must
                        be replaced.
                      </label>
                    </div>
                  </div>

                  <div className="modal-footer">
                    <button
                      type="button"
                      className="btn btn-outline-secondary"
                      onClick={() => setShowEditConfirm(false)}
                      disabled={editSaving}
                    >
                      <i className="bi bi-arrow-left me-1"></i>
                      Back
                    </button>
                    <button
                      type="button"
                      className="btn btn-success"
                      onClick={submitEdit}
                      disabled={!editConfirmChecked || editSaving}
                    >
                      {editSaving ? (
                        <>
                          <span className="spinner-border spinner-border-sm me-2"></span>
                          Saving...
                        </>
                      ) : (
                        <>
                          <i className="bi bi-check2-circle me-1"></i>
                          Confirm &amp; Save
                        </>
                      )}
                    </button>
                  </div>
                </div>
              </div>
            </div>
          )}

          {/* ---- Corrected receipt (after a successful edit) ---- */}
          {editedReceipt && (
            <div className="card p-4 mb-4">
              <h6 className="mb-3" style={{ fontWeight: 700, color: "var(--ink-900)" }}>
                <i className="bi bi-receipt-cutoff me-2" style={{ color: "var(--success-600, #198754)" }}></i>
                Corrected Receipt
              </h6>

              <div className="row g-4 align-items-center">
                <div className="col-md-8">
                  <div className="row g-2">
                    <div className="col-6">
                      <span className="text-muted-soft">Receipt No.</span>
                    </div>
                    <div className="col-6 fw-bold">{editedReceipt.receipt_no}</div>

                    <div className="col-6">
                      <span className="text-muted-soft">Student</span>
                    </div>
                    <div className="col-6">
                      {editedReceipt.student_name} ({editedReceipt.admission_no})
                    </div>

                    <div className="col-6">
                      <span className="text-muted-soft">Amount Paid</span>
                    </div>
                    <div className="col-6 fw-bold" style={{ color: "var(--success-600, #198754)" }}>
                      KES {currency(editedReceipt.amount)}
                    </div>

                    {(() => {
                      const bal = describeBalance(editedReceipt.balance);
                      const color =
                        bal.tone === "owing"
                          ? "var(--danger-600, #dc3545)"
                          : bal.tone === "credit"
                          ? "var(--success-600, #198754)"
                          : undefined;
                      return (
                        <>
                          <div className="col-6">
                            <span className="text-muted-soft">{bal.label}</span>
                          </div>
                          <div className="col-6 fw-bold" style={{ color }}>
                            {bal.value}
                          </div>
                        </>
                      );
                    })()}

                    {editedReceipt.allocations?.length > 1 && (
                      <div className="col-12 mt-2">
                        <div className="text-muted-soft mb-1">Applied to</div>
                        <table className="table table-sm mb-0">
                          <tbody>
                            {editedReceipt.allocations.map((a, i) => (
                              <tr key={i}>
                                <td>{a.term}</td>
                                <td className="text-end">KES {currency(a.amount)}</td>
                              </tr>
                            ))}
                          </tbody>
                        </table>
                      </div>
                    )}

                    <div className="col-6">
                      <span className="text-muted-soft">Method</span>
                    </div>
                    <div className="col-6">
                      <span className={`badge ${METHOD_BADGE[editedReceipt.method] || "badge-neutral"}`}>
                        <i className={`bi ${METHOD_ICON[editedReceipt.method] || "bi-credit-card"} me-1`}></i>
                        {METHOD_LABEL[editedReceipt.method] || editedReceipt.method}
                      </span>
                    </div>

                    <div className="col-6">
                      <span className="text-muted-soft">Reference</span>
                    </div>
                    <div className="col-6">{editedReceipt.reference || "-"}</div>

                    <div className="col-6">
                      <span className="text-muted-soft">Date</span>
                    </div>
                    <div className="col-6">{new Date(editedReceipt.paid_at).toLocaleString("en-KE")}</div>
                  </div>

                  <button
                    type="button"
                    className="btn btn-success mt-3"
                    onClick={() => downloadReceiptPdf(editedReceipt)}
                  >
                    <i className="bi bi-file-earmark-pdf me-2"></i>
                    Download Corrected Receipt (PDF)
                  </button>
                  <button
                    type="button"
                    className="btn btn-primary mt-3 ms-2"
                    onClick={() => handlePrintPaymentReceipt({ id: editedReceipt.payment_id })}
                    disabled={printingReceiptId === printKey({ id: editedReceipt.payment_id })}
                  >
                    {printingReceiptId === printKey({ id: editedReceipt.payment_id }) ? (
                      <span className="spinner-border spinner-border-sm me-2" role="status" aria-hidden="true"></span>
                    ) : (
                      <i className="bi bi-printer me-2"></i>
                    )}
                    Print Corrected Receipt
                  </button>
                  <button
                    type="button"
                    className="btn btn-outline-secondary mt-3 ms-2"
                    onClick={() => setEditedReceipt(null)}
                  >
                    Dismiss
                  </button>
                </div>

                {editedReceipt.qr_code_base64 && (
                  <div className="col-md-4 text-center">
                    <img
                      src={`data:image/png;base64,${editedReceipt.qr_code_base64}`}
                      alt="Receipt verification QR code"
                      style={{ width: "140px", height: "140px" }}
                    />
                    <div className="text-muted-soft mt-1" style={{ fontSize: "var(--fs-xs)" }}>
                      Scan to verify this receipt
                    </div>
                  </div>
                )}
              </div>
            </div>
          )}
        </>
      )}

      {activeTab === "payments" && (
        <>
          {/* ================= PAYMENTS TABLE (filters live inside, one compact row) ================= */}
          <div className="table-wrap">
            <div className="table-wrap__header">
              <span style={{ fontWeight: 600, color: "var(--ink-900)" }}>
                <i className="bi bi-list-ul me-2" style={{ color: "var(--blue-700)" }}></i>
                Payment History
              </span>
              <span style={{ fontSize: "var(--fs-xs)", color: "var(--ink-400)" }}>
                {count} payment{count !== 1 ? "s" : ""} found
              </span>
            </div>

            {/* ---- Compact single-row filter toolbar (search first) ---- */}
            <div
              className="d-flex flex-nowrap align-items-center gap-2 px-3 py-2 border-bottom"
              style={{ overflowX: "auto", fontSize: "var(--fs-xs)" }}
            >
              {/* Search first */}
              <div className="input-group input-group-sm" style={{ minWidth: 220, width: 220, flex: "0 0 auto" }}>
                <span className="input-group-text bg-white px-2">
                  <i className="bi bi-search"></i>
                </span>
                <input
                  className="form-control"
                  placeholder="Search student, admission no, phone..."
                  value={search}
                  onChange={(e) => setSearch(e.target.value)}
                />
              </div>

              <select
                className="form-select form-select-sm"
                style={{ minWidth: 92, width: 92, flex: "0 0 auto" }}
                title="Academic Year"
                value={filters.invoice__enrollment__academic_year}
                onChange={(e) => updateFilter("invoice__enrollment__academic_year", e.target.value)}
              >
                <option value="">Year</option>
                {academicYears.map((y) => (
                  <option key={y.id} value={y.id}>
                    {y.year}
                  </option>
                ))}
              </select>

              <select
                className="form-select form-select-sm"
                style={{ minWidth: 90, width: 90, flex: "0 0 auto" }}
                title="Grade"
                value={filters.invoice__enrollment__classroom__grade_level}
                onChange={(e) => updateFilter("invoice__enrollment__classroom__grade_level", e.target.value)}
              >
                <option value="">Grade</option>
                {gradeLevels.map((g) => (
                  <option key={g.id} value={g.id}>
                    {g.name}
                  </option>
                ))}
              </select>

              <select
                className="form-select form-select-sm"
                style={{ minWidth: 90, width: 90, flex: "0 0 auto" }}
                title="Stream"
                value={filters.invoice__enrollment__classroom__stream}
                onChange={(e) => updateFilter("invoice__enrollment__classroom__stream", e.target.value)}
              >
                <option value="">Stream</option>
                {streams.map((s) => (
                  <option key={s.id} value={s.id}>
                    {s.name}
                  </option>
                ))}
              </select>

              <select
                className="form-select form-select-sm"
                style={{ minWidth: 90, width: 90, flex: "0 0 auto" }}
                title="Term"
                value={filters.invoice__fee_structure__term}
                onChange={(e) => updateFilter("invoice__fee_structure__term", e.target.value)}
              >
                <option value="">Term</option>
                {terms.map((t) => (
                  <option key={t.id} value={t.id}>
                    {t.term_number ? `Term ${t.term_number}` : `Term #${t.id}`}
                  </option>
                ))}
              </select>

              <select
                className="form-select form-select-sm"
                style={{ minWidth: 110, width: 110, flex: "0 0 auto" }}
                title="Method"
                value={filters.method}
                onChange={(e) => updateFilter("method", e.target.value)}
              >
                <option value="">Method</option>
                <option value="PAYBILL">Paybill</option>
                <option value="TILL">Till</option>
                <option value="SENDMONEY">Send Money</option>
                <option value="MPESA">M-Pesa (other)</option>
                <option value="BANK">Bank</option>
                <option value="CASH">Cash</option>
                <option value="CHEQUE">Cheque</option>
              </select>

              <input
                type="date"
                className="form-control form-control-sm"
                style={{ minWidth: 128, width: 128, flex: "0 0 auto" }}
                title="From date"
                value={filters.date_from}
                max={filters.date_to || undefined}
                onChange={(e) => updateFilter("date_from", e.target.value)}
              />
              <span className="text-muted-soft" style={{ flex: "0 0 auto" }}>
                &rarr;
              </span>
              <input
                type="date"
                className="form-control form-control-sm"
                style={{ minWidth: 128, width: 128, flex: "0 0 auto" }}
                title="To date"
                value={filters.date_to}
                min={filters.date_from || undefined}
                onChange={(e) => updateFilter("date_to", e.target.value)}
              />

              {hasActiveFilters && (
                <button
                  className="btn btn-sm btn-outline-secondary"
                  style={{ flex: "0 0 auto" }}
                  onClick={clearFilters}
                  type="button"
                  title="Clear filters"
                >
                  <i className="bi bi-arrow-counterclockwise"></i>
                </button>
              )}

              <span className="ms-auto d-flex gap-2" style={{ flex: "0 0 auto" }}>
                <button
                  className="btn btn-sm btn-success"
                  onClick={downloadExcel}
                  disabled={exportingExcel}
                  type="button"
                  title="Download Excel"
                >
                  {exportingExcel ? (
                    <span className="spinner-border spinner-border-sm" role="status" aria-hidden="true"></span>
                  ) : (
                    <>
                      <i className="bi bi-file-earmark-excel me-1"></i>Excel
                    </>
                  )}
                </button>
                <button
                  className="btn btn-sm btn-danger"
                  onClick={downloadPdf}
                  disabled={exportingPdf}
                  type="button"
                  title="Download PDF"
                >
                  {exportingPdf ? (
                    <span className="spinner-border spinner-border-sm" role="status" aria-hidden="true"></span>
                  ) : (
                    <>
                      <i className="bi bi-file-earmark-pdf me-1"></i>PDF
                    </>
                  )}
                </button>
              </span>
            </div>

            {/* ---- Active filter chips (compact, only shown when set) ---- */}
            {hasActiveFilters && (
              <div className="d-flex flex-wrap gap-1 px-3 py-2 border-bottom" style={{ fontSize: "var(--fs-xs)" }}>
                {search && (
                  <span className="filter-chip">
                    Search: "{search}"
                    <button onClick={() => setSearch("")}>
                      <i className="bi bi-x"></i>
                    </button>
                  </span>
                )}
                {filters.invoice__enrollment__academic_year && (
                  <span className="filter-chip">
                    Year:{" "}
                    {
                      academicYears.find(
                        (y) => String(y.id) === String(filters.invoice__enrollment__academic_year)
                      )?.year
                    }
                    <button onClick={() => updateFilter("invoice__enrollment__academic_year", "")}>
                      <i className="bi bi-x"></i>
                    </button>
                  </span>
                )}
                {filters.invoice__enrollment__classroom__grade_level && (
                  <span className="filter-chip">
                    Grade:{" "}
                    {
                      gradeLevels.find(
                        (g) => String(g.id) === String(filters.invoice__enrollment__classroom__grade_level)
                      )?.name
                    }
                    <button onClick={() => updateFilter("invoice__enrollment__classroom__grade_level", "")}>
                      <i className="bi bi-x"></i>
                    </button>
                  </span>
                )}
                {filters.invoice__enrollment__classroom__stream && (
                  <span className="filter-chip">
                    Stream:{" "}
                    {
                      streams.find(
                        (s) => String(s.id) === String(filters.invoice__enrollment__classroom__stream)
                      )?.name
                    }
                    <button onClick={() => updateFilter("invoice__enrollment__classroom__stream", "")}>
                      <i className="bi bi-x"></i>
                    </button>
                  </span>
                )}
                {filters.invoice__fee_structure__term && (
                  <span className="filter-chip">
                    Term:{" "}
                    {
                      terms.find((t) => String(t.id) === String(filters.invoice__fee_structure__term))
                        ?.term_number
                    }
                    <button onClick={() => updateFilter("invoice__fee_structure__term", "")}>
                      <i className="bi bi-x"></i>
                    </button>
                  </span>
                )}
                {filters.method && (
                  <span className="filter-chip">
                    Method: {METHOD_LABEL[filters.method] || filters.method}
                    <button onClick={() => updateFilter("method", "")}>
                      <i className="bi bi-x"></i>
                    </button>
                  </span>
                )}
                {filters.date_from && (
                  <span className="filter-chip">
                    From: {filters.date_from}
                    <button onClick={() => updateFilter("date_from", "")}>
                      <i className="bi bi-x"></i>
                    </button>
                  </span>
                )}
                {filters.date_to && (
                  <span className="filter-chip">
                    To: {filters.date_to}
                    <button onClick={() => updateFilter("date_to", "")}>
                      <i className="bi bi-x"></i>
                    </button>
                  </span>
                )}
              </div>
            )}

            {listLoading ? (
              <TableSkeleton rows={5} columns={10} />
            ) : payments.length === 0 ? (
              <div className="empty-state">
                <i className="bi bi-cash-stack"></i>
                <h6>No payments found</h6>
                <p className="text-muted-soft">
                  {hasActiveFilters
                    ? "No payments match your filters. Try adjusting your search criteria."
                    : "No payments have been recorded yet."}
                </p>
              </div>
            ) : (
              <>
                <div className="table-responsive">
                  <table className="table table-hover table-sm mb-0" style={{ fontSize: "var(--fs-sm)" }}>
                    <thead>
                      <tr>
                        <th>Date</th>
                        <th>Admission No</th>
                        <th>Student</th>
                       
                        <th>Class</th>
                        <th>Term</th>
                        <th className="text-end">Amount</th>
                        <th>Method</th>
                        <th>Reference</th>
                        <th>Recorded By</th>
                        <th className="text-center">Receipt</th>
                      </tr>
                    </thead>
                    <tbody>
                      {payments.map((p) => (
                        <tr key={p.id}>
                          <td style={{ fontSize: "var(--fs-sm)", color: "var(--ink-600)" }}>
                            {p.paid_at ? new Date(p.paid_at).toLocaleDateString("en-KE") : "-"}
                          </td>
                          <td>
                            <span style={{ fontWeight: 600, color: "var(--blue-700)", fontSize: "var(--fs-sm)" }}>
                              {p.admission_no}
                            </span>
                          </td>
                          <td className="cell-name">{p.student_name}</td>
                          
                          <td>
                            <span className="badge badge-neutral">{p.classroom}</span>
                          </td>
                          <td>{p.term}</td>
                          <td className="text-end fw-bold" style={{ color: "var(--success-600)" }}>
                            KES {currency(p.amount)}
                          </td>
                          <td>
                            <span className={`badge ${METHOD_BADGE[p.method] || "badge-neutral"}`}>
                              <i className={`bi ${METHOD_ICON[p.method] || "bi-credit-card"} me-1`}></i>
                              {METHOD_LABEL[p.method] || p.method}
                            </span>
                          </td>
                          <td>
                            {p.reference ? (
                              <span style={{ fontSize: "var(--fs-sm)", color: "var(--ink-600)" }}>{p.reference}</span>
                            ) : (
                              <span className="text-muted-soft">-</span>
                            )}
                          </td>
                          <td style={{ fontSize: "var(--fs-sm)", color: "var(--ink-600)" }}>{p.recorded_by_name}</td>
                          <td className="text-center">
                            <button
                              type="button"
                              className="btn btn-sm btn-outline-primary"
                              title="Print this receipt"
                              onClick={() => handlePrintPaymentReceipt(p)}
                              disabled={printingReceiptId === printKey(p)}
                            >
                              {printingReceiptId === printKey(p) ? (
                                <span className="spinner-border spinner-border-sm" role="status" aria-hidden="true"></span>
                              ) : (
                                <i className="bi bi-printer"></i>
                              )}
                            </button>
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>

                <Pagination
                  currentPage={page}
                  totalPages={totalPages}
                  onPageChange={(newPage) => loadPayments(newPage)}
                  itemsPerPage={pageSize}
                  setItemsPerPage={() => {}}
                  startIndex={(page - 1) * pageSize}
                  endIndex={Math.min(page * pageSize, count)}
                  totalItems={count}
                />
              </>
            )}
          </div>
        </>
      )}
    </div>
  );
}