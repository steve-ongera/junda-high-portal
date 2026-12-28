// PDF layouts shared by the Students page and the student window.
// Taken from the Classrooms page (class list, report card) and the Finance
// Payments page (receipt), so the documents look the same everywhere.
import jsPDF from "jspdf";
import autoTable from "jspdf-autotable";
import logoImage from "../assets/junda_high_logo.svg";
import api, { reportCardsApi, teacherApi } from "../services/api";
import { cbcPrincipalRemark, cbcSubjectRemark, cbcTeacherRemark, isCbc, isPrePrimary, levelLabel } from "./cbc";

// ---- Report card wording (matches the school's official report card) ----
const SCHOOL_NAME = "JUNDA HIGH SCHOOL";
const SCHOOL_ADDRESS = "P.O BOX 87073-80100, MOMBASA   |   Email: jundahighschool83@gmail.com";
const SCHOOL_MOTTO = "STRIVE TO EXCELL"; // spelled as on the school's sample report card
const PASS_MARK = 50; // mean score below this = "has not attained a pass mark"

// Per-subject teacher remark, by the subject's average %.
const subjectRemark = (avg) => {
  if (avg === null || avg === undefined) return "Did not sit for this paper.";
  if (avg >= 80) return "Excellent performance. Keep up the good work.";
  if (avg >= 60) return "Good performance. Keep working hard to reach the top grade.";
  if (avg >= 45) return "Fair performance. More consistency and effort required.";
  if (avg >= 30) return "Below average. Needs close attention and extra practice.";
  return "Poor performance. Requires urgent remedial support.";
};

const firstNameOf = (fullName) => {
  const first = String(fullName || "The student").trim().split(/\s+/)[0] || "The student";
  return first.charAt(0).toUpperCase() + first.slice(1).toLowerCase();
};

const classTeacherRemark = (name, mean) => {
  if (mean === null || mean === undefined) {
    return `No examination marks have been recorded for ${name} this term.`;
  }
  let text;
  if (mean >= 80) text = `${name} has performed excellently this term. Keep up the outstanding work and aim even higher.`;
  else if (mean >= 60) text = `${name} has performed well this term. With continued effort, the top grade is within reach.`;
  else if (mean >= 45) text = `${name} has shown a fair performance this term. With more focus, a higher grade is achievable.`;
  else if (mean >= 30) text = `${name} has performed below average this term and needs to put in significantly more effort.`;
  else text = `${name} has performed poorly this term and requires urgent remedial support and closer supervision.`;
  if (mean < PASS_MARK) text += " The student has not attained a pass mark this term and needs to work much harder.";
  return text;
};

const principalRemark = (name, mean) => {
  if (mean === null || mean === undefined) {
    return `The school administration encourages ${name} to consult subject teachers and sit all papers next term.`;
  }
  if (mean < PASS_MARK) {
    return `The student has not attained a pass mark this term and needs to work much harder. The school administration encourages ${name} to maintain close consultation with subject teachers next term.`;
  }
  return `The student has attained a pass mark this term. The school administration encourages ${name} to keep up the good work and aim even higher next term.`;
};

// The title already says the term and year and ends in "EXAMINATION REPORT",
// so strip those words from the exam's own name to avoid printing them twice.
const examTitleName = (name) =>
  String(name || "")
    .toUpperCase()
    .replace(/\b((?:OF|MID|END)[\s-]+TERM)\s*(?:\d|I{1,3}|ONE|TWO|THREE)\b/g, "$1")
    .replace(/\bTERM\s*(\d|I{1,3}|ONE|TWO|THREE)\b/g, " ")
    .replace(/\b20\d\d\b/g, " ")
    .replace(/\bEXAM(INATION)?S?\b/g, " ")
    .replace(/\s+/g, " ")
    .replace(/^[\s,|:–—-]+|[\s,|:–—-]+$/g, "")
    .trim() || "END OF TERM";

// ---- Money helpers (fee balance on the ranking table + report cards) ----
const KES = (amount) =>
  `KES ${Number(amount || 0).toLocaleString("en-KE", {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  })}`;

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

const navy = [31, 56, 100];
const grey = [242, 242, 242];
const border = [166, 166, 166];
const black = [0, 0, 0];
const M = 12; // page margin

// Load an image URL as a base64 data URL (for embedding the logo in PDFs)
const getImageBase64 = (url) =>
  new Promise((resolve) => {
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

// Draws the logo at its NATURAL aspect ratio (never squashed into a square),
// limited by a max height and a max width. Returns the size it was drawn at.
const placeLogo = (doc, logo, x, y, maxH, maxW) => {
  if (!logo) return { w: 0, h: 0 };
  const props = doc.getImageProperties(logo);
  const ratio = props.width / props.height;
  let h = maxH;
  let w = h * ratio;
  if (w > maxW) {
    w = maxW;
    h = w / ratio;
  }
  doc.addImage(logo, "PNG", x, y, w, h);
  return { w, h };
};

// Page header shared by the student list and fee statement (same as the class roster).
const drawHeader = (doc, base64Logo, title) => {
  const pageWidth = doc.internal.pageSize.getWidth();
  const generatedOn = new Date().toLocaleDateString("en-KE", {
    year: "numeric", month: "long", day: "numeric",
  });

  // ---- Header: logo (left), school details (centre), generated date (right) ----
  placeLogo(doc, base64Logo, M, 9, 21, 34);

  doc.setFont("helvetica", "bold");
  doc.setFontSize(18);
  doc.setTextColor(...navy);
  doc.text(SCHOOL_NAME, pageWidth / 2, 17, { align: "center" });

  doc.setFont("helvetica", "normal");
  doc.setFontSize(8);
  doc.setTextColor(...black);
  doc.text(SCHOOL_ADDRESS, pageWidth / 2, 23, { align: "center" });

  doc.setFont("helvetica", "italic");
  doc.setFontSize(7.5);
  doc.setTextColor(110, 110, 110);
  doc.text(SCHOOL_MOTTO, pageWidth / 2, 27.5, { align: "center" });

  doc.setFont("helvetica", "normal");
  doc.setFontSize(7);
  doc.setTextColor(110, 110, 110);
  doc.text(`Generated ${generatedOn}`, pageWidth - M, 12, { align: "right" });

  doc.setDrawColor(...navy);
  doc.setLineWidth(0.6);
  doc.line(M, 34, pageWidth - M, 34);

  doc.setFont("helvetica", "bold");
  doc.setFontSize(10.5);
  doc.setTextColor(...navy);
  doc.text(title, pageWidth / 2, 41, { align: "center" });
};

// One bordered cell with auto-shrinking text.
const makeDrawCell = (doc) => (x, y, w, h, text, { bold = false, fill = false, align = "left", size = 8.5 } = {}) => {
  doc.setDrawColor(...border);
  doc.setLineWidth(0.2);
  if (fill) {
    doc.setFillColor(...grey);
    doc.rect(x, y, w, h, "FD");
  } else {
    doc.rect(x, y, w, h, "S");
  }
  const str = String(text ?? "-");
  doc.setFont("helvetica", bold ? "bold" : "normal");
  doc.setTextColor(...black);
  let fs = size;
  doc.setFontSize(fs);
  while (fs > 5.5 && doc.getTextWidth(str) > w - 4) {
    fs -= 0.5;
    doc.setFontSize(fs);
  }
  const tx = align === "center" ? x + w / 2 : x + 2;
  doc.text(str, tx, y + h / 2, { align, baseline: "middle" });
};

// Two signature blocks after the table.
const drawSignatures = (doc, leftLabel) => {
  const pageWidth = doc.internal.pageSize.getWidth();
  const pageHeight = doc.internal.pageSize.getHeight();

  // --- Signature / stamp blocks: Class Teacher + Principal ---
  let finalY = doc.lastAutoTable.finalY + 14;
  if (finalY > pageHeight - 36) {
    doc.addPage();
    finalY = 24;
  }

  doc.setDrawColor(...black);
  doc.setLineWidth(0.25);

  // Left block
  doc.setFont("helvetica", "bold");
  doc.setFontSize(9);
  doc.setTextColor(...black);
  doc.text(leftLabel, M, finalY);
  doc.line(M, finalY + 10, 85, finalY + 10);
  doc.setFont("helvetica", "normal");
  doc.setFontSize(7.5);
  doc.setTextColor(100, 100, 100);
  doc.text("Sign & Official Stamp", M, finalY + 14);

  // Principal (right)
  doc.setFont("helvetica", "bold");
  doc.setFontSize(9);
  doc.setTextColor(...black);
  doc.text("Principal's Signature:", pageWidth - 85, finalY);
  doc.line(pageWidth - 85, finalY + 10, pageWidth - M, finalY + 10);
  doc.setFont("helvetica", "normal");
  doc.setFontSize(7.5);
  doc.setTextColor(100, 100, 100);
  doc.text("Sign & Official Stamp", pageWidth - 85, finalY + 14);
};

// Footer on every page.
const drawFooters = (doc, note) => {
  const pageWidth = doc.internal.pageSize.getWidth();
  const pageHeight = doc.internal.pageSize.getHeight();
  const footerLineY = pageHeight - 14;

  // ---- FOOTER on every page (same as the report card) ----
  const totalPages = doc.internal.getNumberOfPages();
  for (let p = 1; p <= totalPages; p++) {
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
    doc.text(`Page ${p} of ${totalPages}`, pageWidth / 2, footerLineY + 4, { align: "center" });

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
      note,
      M,
      footerLineY + 7.5
    );
  }
};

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

const drawReportCardPage = (
  doc,
  {
    classroom, termLabel, titleText, resultRow, logoBase64, qrCodeBase64, teacherMap, isFirstPage,
    nextFee = null, nextFeeLabel = "Next Term", gradingScale = null,
  }
) => {
  if (!isFirstPage) doc.addPage();
  const pageWidth = doc.internal.pageSize.getWidth();
  const pageHeight = doc.internal.pageSize.getHeight();
  const M = 12; // page margin
  const cw = pageWidth - M * 2; // content width
  const navy = [31, 56, 100];
  const grey = [242, 242, 242];
  const border = [166, 166, 166];
  const black = [0, 0, 0];

  // ---- Header: logo (left), school details (centre), QR (right) ----
  placeLogo(doc, logoBase64, M, 9, 21, 34);

  doc.setFont("helvetica", "bold");
  doc.setFontSize(18);
  doc.setTextColor(...navy);
  doc.text(SCHOOL_NAME, pageWidth / 2, 17, { align: "center" });

  doc.setFont("helvetica", "normal");
  doc.setFontSize(8);
  doc.setTextColor(...black);
  doc.text(SCHOOL_ADDRESS, pageWidth / 2, 23, { align: "center" });

  doc.setFont("helvetica", "italic");
  doc.setFontSize(7.5);
  doc.setTextColor(110, 110, 110);
  doc.text(SCHOOL_MOTTO, pageWidth / 2, 27.5, { align: "center" });

  if (qrCodeBase64) {
    const qrSize = 20;
    const qrX = pageWidth - M - qrSize;
    doc.addImage(`data:image/png;base64,${qrCodeBase64}`, "PNG", qrX, 9, qrSize, qrSize);
    doc.setFont("helvetica", "normal");
    doc.setFontSize(4.8);
    doc.setTextColor(110, 110, 110);
    doc.text("Scan to verify", qrX + qrSize / 2, 31, { align: "center" });
  }

  doc.setDrawColor(...navy);
  doc.setLineWidth(0.6);
  doc.line(M, 34, pageWidth - M, 34);

  // ---- Report title ----
  doc.setFont("helvetica", "bold");
  doc.setFontSize(10.5);
  doc.setTextColor(...navy);
  doc.text(titleText, pageWidth / 2, 41, { align: "center" });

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
    const str = String(text ?? "-");
    doc.setFont("helvetica", bold ? "bold" : "normal");
    doc.setTextColor(...black);
    let fs = size;
    doc.setFontSize(fs);
    while (fs > 5.5 && doc.getTextWidth(str) > w - 4) {
      fs -= 0.5;
      doc.setFontSize(fs);
    }
    const tx = align === "center" ? x + w / 2 : x + 2;
    doc.text(str, tx, y + h / 2, { align, baseline: "middle" });
  };

  // ---- Student / term info table ----
  let y = 46;
  const rowH = 7.5;
  const labelW = 36;
  const valW = (cw - labelW * 2) / 2;
  drawCell(M, y, labelW, rowH, "Student Name", { bold: true, fill: true });
  drawCell(M + labelW, y, valW, rowH, resultRow.full_name);
  drawCell(M + labelW + valW, y, labelW, rowH, "Admission No.", { bold: true, fill: true });
  drawCell(M + labelW * 2 + valW, y, valW, rowH, resultRow.admission_no || "-");
  y += rowH;
  drawCell(M, y, labelW, rowH, "Term / Year", { bold: true, fill: true });
  drawCell(M + labelW, y, valW, rowH, termLabel);
  drawCell(M + labelW + valW, y, labelW, rowH, "Class / Form", { bold: true, fill: true });
  drawCell(
    M + labelW * 2 + valW, y, valW, rowH,
    `${classroom.grade_level_name} ${classroom.stream_name}`
  );
  y += rowH + 6;

  // ================================================================
  // PRE-CALCULATE the fixed-size sections so we know exactly how much
  // room is left for the subject table.
  // ================================================================
  const hasMarks = resultRow.has_marks && resultRow.average_marks != null;
  const mean = hasMarks ? resultRow.average_marks : null;
  const name = firstNameOf(resultRow.full_name);
  const cbc = isCbc(classroom);
  const early = isPrePrimary(classroom); // shows levels only, no marks

  // -- Bottom block (signatures + stamp) and footer, pinned to the page bottom --
  const footerLineY = pageHeight - 14;          // thin line above the footer text
  const blockH = 26;                            // signatures + stamp row
  const blockTop = footerLineY - 4 - blockH;    // where the bottom block starts

  // -- Fee statement height --
  const balance = resultRow.fee_balance;
  const hasFeeRecords = balance !== null && balance !== undefined;
  const feeH = 8 + (hasFeeRecords && balance < 0 ? 4 : 0);

  // -- Remarks boxes (measure the wrapped text) --
  const measureRemark = (text) => {
    doc.setFont("helvetica", "normal");
    doc.setFontSize(8);
    const lines = doc.splitTextToSize(text, cw - 8);
    return { lines, h: 10 + lines.length * 3.5 + 2.5 };
  };
  const ctRemark = measureRemark(
    cbc ? cbcTeacherRemark(name, hasMarks ? resultRow.overall_grade : null) : classTeacherRemark(name, mean)
  );
  const prRemark = measureRemark(cbc ? cbcPrincipalRemark(name) : principalRemark(name, mean));

  // -- Grading scale block (the scale actually used for this term) --
  const scaleBands = gradingScale?.bands || [];
  const bandsPerRow = 12;
  const bandRows = Math.ceil(scaleBands.length / bandsPerRow);
  const subjectScales = gradingScale?.subject_scales || [];
  const subjNote = subjectScales.length
    ? "Subject-specific scales: " +
      subjectScales.map((s) => `${s.subject} (${s.name})`).join("; ")
    : "";
  const scaleH = scaleBands.length ? 5 + bandRows * 9 + (subjNote ? 4 : 0) : 0;
  const fmtNum = (v) => String(Number(v));

  // -- Subject table sizing --
  // Only subjects the student sat for (a mark of 0 still counts as sat).
  const subjects = (resultRow.subjects || []).filter((s) => s.average != null);
  const n = subjects.length;
  const fontSize = n <= 9 ? 8 : n <= 12 ? 7.5 : n <= 16 ? 7 : 6.5;
  const sumH = 7;
  const summaryRows = cbc ? 1 : 2; // CBC learners are not ranked
  const fixedBelow =
    6 + sumH * summaryRows + 5 +   // gap + summary (2 rows) + gap
    feeH + 5 +           // fee statement + gap
    (scaleH ? scaleH + 4 : 0) +   // grading scale + gap
    ctRemark.h + 4 +     // class teacher remarks + gap
    prRemark.h + 4;      // principal remarks + gap
  const headH = 8;
  const availForRows = blockTop - 3 - y - fixedBelow - headH;
  const lineH = fontSize * 0.3528 * 1.15;
  const perRow = n > 0 ? availForRows / n : 6;
  const pad = Math.min(2.2, Math.max(0.35, (perRow - lineH) / 2));

  const body = subjects.map((s, i) => {
    const teacherNames = teacherMap?.[String(s.subject || "").trim().toLowerCase()];
    return [
      String(i + 1),
      s.subject,
      s.average != null ? String(s.average) : "-",
      s.grade || "-",
      cbc ? cbcSubjectRemark(s.grade) : subjectRemark(s.average),
      teacherNames && teacherNames.length ? teacherNames.join(" / ") : "-",
    ];
  });

  const colNo = 8, colSubject = 42, colMarks = 15, colGrade = 12, colTeacher = 34;
  const colRemarks = cw - colNo - colSubject - colMarks - colGrade - colTeacher;

  autoTable(doc, {
    startY: y,
    head: [early
      ? ["No", "Learning Area", "Level", "Teacher's Remarks", "Teacher"]
      : ["No", cbc ? "Learning Area" : "Subject", "Marks\n/100", cbc ? "Level" : "Grade", "Teacher's Remarks", "Teacher"]],
    body: early ? body.map((r) => r.filter((_, i) => i !== 2)) : body,
    theme: "grid",
    margin: { left: M, right: M },
    styles: {
      font: "helvetica",
      fontSize,
      textColor: black,
      lineColor: [191, 191, 191],
      lineWidth: 0.2,
      cellPadding: { top: pad, bottom: pad, left: 1.6, right: 1.6 },
      valign: "middle",
      overflow: "linebreak",
    },
    headStyles: {
      fillColor: navy,
      textColor: [255, 255, 255],
      fontStyle: "bold",
      fontSize: 7.5,
      halign: "left",
      lineColor: navy,
      cellPadding: { top: 1, bottom: 1, left: 1.6, right: 1.6 },
    },
    alternateRowStyles: { fillColor: grey },
    columnStyles: Object.fromEntries([
      { cellWidth: colNo, halign: "center" },
      { cellWidth: colSubject },
      ...(early ? [] : [{ cellWidth: colMarks, halign: "center" }]),
      { cellWidth: colGrade, halign: "center", fontStyle: "bold" },
      { cellWidth: colRemarks + (early ? colMarks : 0), fontSize: Math.max(5.8, fontSize - 1) },
      { cellWidth: colTeacher, fontSize: Math.max(5.8, fontSize - 0.5) },
    ].map((style, i) => [i, style])),
    didParseCell: (d) => {
      if (d.section === "head" && (early ? [0, 2] : [0, 2, 3]).includes(d.column.index)) d.cell.styles.halign = "center";
    },
  });

  y = doc.lastAutoTable.finalY + 6;

  // ---- Summary ----
  if (cbc) {
    // performance level only: no totals, means or positions
    drawCell(M, y, 36, sumH, "Overall Level", { bold: true, fill: true });
    drawCell(M + 36, y, cw - 36 - 40 - 20, sumH, hasMarks ? levelLabel(resultRow.overall_grade) : "-", { align: "center", bold: true });
    drawCell(M + cw - 60, y, 40, sumH, "Learning Areas", { bold: true, fill: true });
    drawCell(M + cw - 20, y, 20, sumH, n, { align: "center" });
    y += sumH + 5;
  } else {
    // ---- Summary: Total Marks / Mean Score / Mean Grade ----
    const w1 = 28, v1 = 66, w2 = 28, v2 = 22, w3 = 26;
    const v3 = cw - w1 - v1 - w2 - v2 - w3;
    let x = M;
    drawCell(x, y, w1, sumH, "Total Marks", { bold: true, fill: true }); x += w1;
    drawCell(x, y, v1, sumH, hasMarks ? resultRow.total_marks : "-", { align: "center" }); x += v1;
    drawCell(x, y, w2, sumH, "Mean Score", { bold: true, fill: true }); x += w2;
    drawCell(x, y, v2, sumH, hasMarks ? resultRow.average_marks : "-", { align: "center" }); x += v2;
    drawCell(x, y, w3, sumH, "Mean Grade", { bold: true, fill: true }); x += w3;
    drawCell(x, y, v3, sumH, resultRow.overall_grade || "-", { align: "center", bold: true });
    y += sumH;

    // ---- Second summary row: Class Position + Overall (grade-wide) Position ----
    drawCell(M, y, w1, sumH, "Class Position", { bold: true, fill: true });
    drawCell(
      M + w1, y, v1, sumH,
      resultRow.class_position != null
        ? `${resultRow.class_position} out of ${resultRow.class_size ?? "-"}`
        : "-",
      { align: "center" }
    );
    drawCell(M + w1 + v1, y, w2, sumH, "Overall Position", { bold: true, fill: true });
    drawCell(
      M + w1 + v1 + w2, y, cw - w1 - v1 - w2, sumH,
      resultRow.overall_position != null
        ? `${resultRow.overall_position} out of ${resultRow.overall_size ?? "-"} (${classroom.grade_level_name}, all streams)`
        : "-",
      { align: "center" }
    );
    y += sumH + 5;
  }

  // ---- FEE STATEMENT: balance + next-term fee only ----
  const feeLabelW = 30;
  const restW = cw - feeLabelW;
  const hasNextFee = nextFee !== null && nextFee !== undefined && !Number.isNaN(Number(nextFee));

  const balanceText = hasFeeRecords
    ? balance === 0
      ? "Balance: Fully cleared"
      : `${balance > 0 ? "Outstanding Balance" : "Credit (Prepaid)"}: ${KES(Math.abs(balance))}`
    : "No invoices raised for this student yet.";

  drawCell(M, y, feeLabelW, 8, "Fee Statement", { bold: true, fill: true });
  if (hasNextFee) {
    const half = restW / 2;
    drawCell(M + feeLabelW, y, half, 8, balanceText, { bold: hasFeeRecords, size: 8 });
    drawCell(M + feeLabelW + half, y, half, 8, `Fee for ${nextFeeLabel}: ${KES(nextFee)}`, { bold: true, size: 8 });
  } else {
    drawCell(M + feeLabelW, y, restW, 8, balanceText, { bold: hasFeeRecords, size: 8 });
  }

  if (hasFeeRecords && balance < 0) {
    doc.setFont("helvetica", "italic");
    doc.setFontSize(5.8);
    doc.setTextColor(110, 110, 110);
    doc.text(
      "This credit carries forward to next term's invoice automatically.",
      M + feeLabelW + 2,
      y + 8 + 3
    );
  }
  y += feeH + 5;

  // ---- GRADING SCALE (the scale in force for this term) ----
  if (scaleH) {
    doc.setFont("helvetica", "bold");
    doc.setFontSize(7);
    doc.setTextColor(...navy);
    const scaleTitle =
      "Grading Scale" + (gradingScale?.name ? ` - ${gradingScale.name}` : "") +
      (gradingScale?.version ? ` (v${gradingScale.version})` : "");
    doc.text(scaleTitle, M, y + 3);

    const perLine = Math.min(bandsPerRow, scaleBands.length);
    const bw = cw / perLine;
    scaleBands.forEach((b, i) => {
      const bx = M + (i % bandsPerRow) * bw;
      const by = y + 5 + Math.floor(i / bandsPerRow) * 9;
      doc.setDrawColor(...border);
      doc.setLineWidth(0.2);
      doc.setFillColor(...grey);
      doc.rect(bx, by, bw, 9, "FD");
      doc.setFont("helvetica", "bold");
      doc.setFontSize(7.5);
      doc.setTextColor(...black);
      doc.text(String(b.grade), bx + bw / 2, by + 3.8, { align: "center" });
      doc.setFont("helvetica", "normal");
      doc.setFontSize(5.5);
      doc.text(early ? levelLabel(b.grade) : `${fmtNum(b.min)}-${fmtNum(b.max)}`, bx + bw / 2, by + 7.3, { align: "center" });
    });

    if (subjNote) {
      doc.setFont("helvetica", "italic");
      doc.setFontSize(5.5);
      doc.setTextColor(90, 90, 90);
      doc.text(doc.splitTextToSize(subjNote, cw)[0], M, y + 5 + bandRows * 9 + 3);
    }
    y += scaleH + 4;
  }

  // ---- Remarks boxes ----
  const drawRemarkBox = (top, title, remark) => {
    doc.setDrawColor(...border);
    doc.setLineWidth(0.2);
    doc.rect(M, top, cw, remark.h);
    doc.setFont("helvetica", "bold");
    doc.setFontSize(8.5);
    doc.setTextColor(...navy);
    doc.text(title, M + 4, top + 5.5);
    doc.setFont("helvetica", "normal");
    doc.setFontSize(8);
    doc.setTextColor(...black);
    doc.text(remark.lines, M + 4, top + 10);
    return top + remark.h;
  };

  y = drawRemarkBox(y, "Class Teacher's Remarks:", ctRemark) + 4;
  y = drawRemarkBox(y, "Principal's Remarks:", prRemark);

  // ================================================================
  // BOTTOM BLOCK (pinned to the bottom of the page):
  //   [Class Teacher signature]   [ Official Stamp ]   [Principal signature]
  // ================================================================
  const stampW = 46;
  const stampX = pageWidth / 2 - stampW / 2;
  const sigGap = 6;
  const leftEnd = stampX - sigGap;
  const rightStart = stampX + stampW + sigGap;

  // Official stamp box (centre)
  doc.setDrawColor(...black);
  doc.setLineWidth(0.25);
  doc.rect(stampX, blockTop, stampW, blockH);
  doc.setFont("helvetica", "bold");
  doc.setFontSize(7);
  doc.setTextColor(...black);
  doc.text("Official School Stamp", pageWidth / 2, blockTop + 5, { align: "center" });
  doc.setFont("helvetica", "normal");
  doc.setFontSize(6);
  doc.setTextColor(120, 120, 120);
  doc.text("(Stamp here)", pageWidth / 2, blockTop + blockH / 2 + 3, { align: "center" });

  const drawSignature = (x1, x2, label, printedName) => {
    // printed name sits just above the signature line
    if (printedName) {
      doc.setFont("helvetica", "italic");
      doc.setFontSize(8);
      doc.setTextColor(...black);
      let fs = 8;
      while (fs > 5.5 && doc.getTextWidth(printedName) > x2 - x1) {
        fs -= 0.5;
        doc.setFontSize(fs);
      }
      doc.text(printedName, x1, blockTop + 12);
    }
    doc.setDrawColor(...black);
    doc.setLineWidth(0.25);
    doc.line(x1, blockTop + 15, x2, blockTop + 15);
    doc.setFont("helvetica", "bold");
    doc.setFontSize(7.5);
    doc.setTextColor(...black);
    doc.text(label, x1, blockTop + 19.5);
    doc.setFont("helvetica", "normal");
    doc.setFontSize(7.5);
    doc.text("Date: ____________________", x1, blockTop + 25);
  };
  drawSignature(M, leftEnd, "Class Teacher's Signature", classroom.class_teacher_name || "");
  drawSignature(rightStart, pageWidth - M, "Principal's Signature");

  // ================================================================
  // FOOTER (very bottom of the page)
  // ================================================================
  doc.setDrawColor(...black);
  doc.setLineWidth(0.15);
  doc.line(M, footerLineY, pageWidth - M, footerLineY);

  doc.setFont("helvetica", "bold");
  doc.setFontSize(6);
  doc.setTextColor(...black);
  doc.text("© Junda High School. All rights reserved.", M, footerLineY + 4);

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
    "This document is the property of Junda High School. Parents/guardians should keep it safe. Duplication or unauthorized printing is prohibited.",
    M,
    footerLineY + 7.5
  );
};

const safeName = (s) => String(s).replace(/[\\/\s]+/g, "_");

// ---------------- STUDENT LIST (landscape A4) ----------------
// students: rows from /students/roster/. info: [[label, value], ...]
export async function downloadStudentListPdf({ students, title, info }) {
  const doc = new jsPDF({ orientation: "landscape", unit: "mm", format: "a4" });
  const cw = doc.internal.pageSize.getWidth() - M * 2;
  drawHeader(doc, await getImageBase64(logoImage), title);

  const drawCell = makeDrawCell(doc);
  const rowH = 7.5;
  const labelW = 32;
  const valW = (cw - labelW * 3) / 3;
  let infoY = 46;
  for (let i = 0; i < info.length; i += 3) {
    let x = M;
    info.slice(i, i + 3).forEach(([label, value]) => {
      drawCell(x, infoY, labelW, rowH, label, { bold: true, fill: true });
      x += labelW;
      drawCell(x, infoY, valW, rowH, value);
      x += valW;
    });
    infoY += rowH;
  }

  const widths = [24, 42, 30, 16, 14, 20, 22, 26, 36, 20, 23];
  autoTable(doc, {
    startY: infoY + 5,
    head: [["Adm No", "Full Name", "Class", "Status", "Gender", "DOB", "Curriculum",
      "Phone", "Parent/Guardian", "Relationship", "Guardian Phone"]],
    body: students.map((s) => {
      const g = s.guardians?.[0];
      return [
        s.admission_no || "-", s.full_name || "-", s.classroom || "-",
        s.is_active ? "Active" : "Inactive",
        s.gender === "M" ? "Male" : s.gender === "F" ? "Female" : "-",
        s.date_of_birth || "-", s.curriculum_type || "-", s.phone_number || "-",
        g?.name || "-", g?.relationship || "-", g?.phone_number || "-",
      ];
    }),
    theme: "grid",
    styles: { overflow: "ellipsize" },
    headStyles: { fillColor: navy, textColor: [255, 255, 255], fontStyle: "bold", fontSize: 8, cellPadding: 1.5, lineColor: navy },
    bodyStyles: { fontSize: 7.5, textColor: [51, 65, 85], cellPadding: 1.5, valign: "middle", lineWidth: 0.1, lineColor: [226, 232, 240] },
    alternateRowStyles: { fillColor: grey },
    columnStyles: Object.fromEntries(widths.map((w, i) => [i, { cellWidth: w }])),
    margin: { top: 14, left: M, right: M, bottom: 22 },
  });

  drawSignatures(doc, "Class Teacher's Signature:");
  drawFooters(doc, "This document is the property of Junda High School. It contains confidential student information. Duplication or unauthorized printing is prohibited.");
  doc.save(`students_${new Date().toISOString().slice(0, 10)}.pdf`);
}

// ---------------- RECEIPT (A5) ----------------
// receipt: the object returned by the receipt endpoints.
export async function downloadReceiptPdf(receipt) {
  const doc = await buildReceiptPdf(receipt);
  doc.save(`receipt_${safeName(receipt.receipt_no)}.pdf`);
}

// ---------------- WHOLE FEE STATEMENT (portrait A4) ----------------
// student: student detail. fees: response of /students/{id}/fees/
export async function downloadFeeStatementPdf({ student, fees }) {
  const doc = new jsPDF({ orientation: "portrait", unit: "mm", format: "a4" });
  const pageWidth = doc.internal.pageSize.getWidth();
  const pageHeight = doc.internal.pageSize.getHeight();
  const cw = pageWidth - M * 2;
  drawHeader(doc, await getImageBase64(logoImage), "FEE STATEMENT");

  const s = fees.summary;
  const drawCell = makeDrawCell(doc);
  const labelW = 30;
  const valW = (cw - labelW * 2) / 2;
  let y = 46;
  [
    [["Student", student.full_name], ["Admission No", student.admission_no]],
    [["Class", student.current_classroom?.label || "Not enrolled"], ["Generated", new Date().toLocaleString("en-KE")]],
    [["Opening Balance", KES(s.opening_balance)], ["Total Charged", KES(s.total_charged)]],
    [["Total Paid", KES(s.total_paid)], [s.balance < 0 ? "Prepaid Credit" : "Balance Due", KES(Math.abs(s.balance))]],
  ].forEach((pairs) => {
    let x = M;
    pairs.forEach(([label, value]) => {
      drawCell(x, y, labelW, 7, label, { bold: true, fill: true });
      x += labelW;
      drawCell(x, y, valW, 7, value);
      x += valW;
    });
    y += 7;
  });

  const table = (heading, head, body, rightCols, foot) => {
    if (y > pageHeight - 50) { doc.addPage(); y = 14; }
    doc.setFont("helvetica", "bold");
    doc.setFontSize(9);
    doc.setTextColor(...navy);
    doc.text(heading, M, y + 7);
    autoTable(doc, {
      startY: y + 9,
      head: [head],
      body: body.length ? body : [[{ content: "No records.", colSpan: head.length }]],
      foot: foot && body.length ? [foot] : undefined,
      showFoot: "lastPage",
      theme: "grid",
      styles: { font: "helvetica", fontSize: 7, cellPadding: 1.2, overflow: "linebreak", valign: "middle", lineColor: [191, 191, 191], lineWidth: 0.15, textColor: black },
      headStyles: { fillColor: navy, textColor: [255, 255, 255], fontStyle: "bold", lineColor: navy },
      footStyles: { fillColor: grey, textColor: black, fontStyle: "bold" },
      alternateRowStyles: { fillColor: grey },
      margin: { top: 14, left: M, right: M, bottom: 22 },
      didParseCell: (d) => {
        if (rightCols.includes(d.column.index)) d.cell.styles.halign = "right";
      },
    });
    y = doc.lastAutoTable.finalY;
  };

  table(
    "Invoices by term",
    ["Term", "Class", "Brought Fwd", "Term Fee", "Due", "Paid", "Balance"],
    fees.invoices.map((i) => [i.term, i.classroom, currency(i.brought_forward), currency(i.term_charge),
      currency(i.amount_due), currency(i.amount_paid), currency(i.balance)]),
    [2, 3, 4, 5, 6],
  );
  table(
    "Fee payments",
    ["Date", "Receipt No", "Term", "Method", "Reference", "Recorded By", "Amount (KES)"],
    fees.payments.map((p) => [new Date(p.paid_at).toLocaleDateString("en-KE"), p.receipt_no || "-", p.term,
      p.method, p.reference || "-", p.recorded_by || "-", currency(p.amount)]),
    [6],
    ["TOTAL", "", "", "", "", "", currency(fees.payments.reduce((t, p) => t + Number(p.amount), 0))],
  );
  if (fees.other_payments.length) {
    table(
      "Other payments (not part of the fee balance)",
      ["Date", "Receipt No", "Items", "Method", "Amount (KES)"],
      fees.other_payments.map((p) => [new Date(p.paid_at).toLocaleDateString("en-KE"), p.receipt_no, p.items,
        p.method, currency(p.amount)]),
      [4],
    );
  }

  drawSignatures(doc, "Finance Officer's Signature:");
  drawFooters(doc, "This document is the property of Junda High School. It contains confidential financial information. Duplication or unauthorized printing is prohibited.");
  doc.save(`${safeName(student.admission_no)}_fee_statement.pdf`);
}

// ---------------- PRINT RECEIPT (same PDF as the download) ----------------
export async function printReceiptPdf(receipt) {
  const doc = await buildReceiptPdf(receipt);
  const blobUrl = URL.createObjectURL(doc.output("blob"));
  const iframe = document.createElement("iframe");
  iframe.style.cssText = "position:fixed;right:0;bottom:0;width:1px;height:1px;border:0;opacity:0;pointer-events:none";
  iframe.src = blobUrl;
  iframe.onload = () => {
    setTimeout(() => {
      try {
        iframe.contentWindow.focus();
        iframe.contentWindow.print();
      } catch {
        window.open(blobUrl, "_blank");
      }
      // keep alive long enough for the print dialog
      setTimeout(() => {
        iframe.remove();
        URL.revokeObjectURL(blobUrl);
      }, 60000);
    }, 300);
  };
  document.body.appendChild(iframe);
}

// ---------------- REPORT CARD (one A4 page) ----------------
// Subject -> teacher name(s). If the account can't read allocations, the
// Teacher column shows "-" and the card still downloads.
async function loadSubjectTeachers(classroomId) {
  const map = {};
  try {
    for (let page = 1; page <= 50; page += 1) {
      const { data } = await teacherApi.allAllocations({ classroom: classroomId, page });
      (Array.isArray(data) ? data : data.results ?? []).forEach((a) => {
        const subject = String(a.subject_name || a.subject?.name || "").trim().toLowerCase();
        const teacher = String(
          a.teacher_name || a.teacher_full_name ||
            (a.teacher?.first_name ? `${a.teacher.first_name} ${a.teacher.last_name || ""}` : "")
        ).trim();
        if (!subject || !teacher) return;
        map[subject] = map[subject] || [];
        if (!map[subject].includes(teacher)) map[subject].push(teacher);
      });
      if (Array.isArray(data) || !data.next) break;
    }
  } catch (err) {
    console.error("Could not load subject teachers for the report card:", err);
  }
  return map;
}

// Uses the same class results as the Classrooms page, so marks, positions and
// remarks match the cards printed there. Leave examId empty for the combined
// end-of-term card. Returns a warning message, or null.
export async function downloadStudentReportCard({
  classroomId, enrollmentId, termId, termNumber, examId = null, examName = "", nextFee = null,
}) {
  const params = { term: termId, include_left: 1 };
  if (examId) params.exam = examId;
  const [{ data: classroom }, { data: results }] = await Promise.all([
    api.get(`/classrooms/${classroomId}/`),
    api.get(`/classrooms/${classroomId}/results/`, { params }),
  ]);
  const row = results.results.find((r) => r.enrollment_id === enrollmentId);
  if (!row) throw new Error("No results found for this student in that term.");

  let qr = null;
  try {
    if (row.verification_token) {
      qr = (await reportCardsApi.qrCode(row.verification_token)).data?.qr_code_base64 || null;
    }
  } catch (err) {
    console.error("Could not fetch report card verification QR:", err);
  }

  const year = Number(classroom.academic_year_year);
  const termLabel = `Term ${termNumber}, ${year}`;
  const doc = new jsPDF({ orientation: "portrait", unit: "mm", format: "a4" });
  drawReportCardPage(doc, {
    classroom,
    termLabel,
    titleText: `${termLabel.toUpperCase()} ${examId ? examTitleName(examName) : "END OF TERM"} ${isCbc(classroom) ? "ASSESSMENT" : "EXAMINATION"} REPORT`,
    resultRow: { ...row, class_size: results.class_size, overall_size: results.overall_size },
    logoBase64: await getImageBase64(logoImage),
    qrCodeBase64: qr,
    teacherMap: await loadSubjectTeachers(classroomId),
    isFirstPage: true,
    nextFee,
    nextFeeLabel: termNumber >= 3 ? `Term 1, ${year + 1}` : `Term ${termNumber + 1}, ${year}`,
    gradingScale: results.grading_scale,
  });
  doc.save(safeName(`${row.admission_no}_report_card.pdf`));
  return qr ? null : "Report card downloaded WITHOUT a verification QR code. Please contact the administrator.";
}

// ---------------- GENERIC TABLE REPORT (payroll, profit report) ----------------
// summary: [[label, value], ...]. rightFrom: first column to right-align.
export async function downloadTablePdf({ title, summary = [], head, body, foot, rightFrom = 99, filename, note }) {
  const doc = new jsPDF({ orientation: "landscape", unit: "mm", format: "a4" });
  const cw = doc.internal.pageSize.getWidth() - M * 2;
  drawHeader(doc, await getImageBase64(logoImage), title);

  const drawCell = makeDrawCell(doc);
  const labelW = 32;
  const valW = (cw - labelW * 3) / 3;
  let y = 46;
  for (let i = 0; i < summary.length; i += 3) {
    let x = M;
    summary.slice(i, i + 3).forEach(([label, value]) => {
      drawCell(x, y, labelW, 7.5, label, { bold: true, fill: true });
      x += labelW;
      drawCell(x, y, valW, 7.5, value);
      x += valW;
    });
    y += 7.5;
  }

  autoTable(doc, {
    startY: y + 5,
    head: [head],
    body,
    foot: foot ? [foot] : undefined,
    showFoot: "lastPage",
    theme: "grid",
    styles: { fontSize: 7.5, cellPadding: 1.5, lineColor: [191, 191, 191], lineWidth: 0.15, textColor: black },
    headStyles: { fillColor: navy, textColor: [255, 255, 255], fontStyle: "bold" },
    footStyles: { fillColor: grey, textColor: black, fontStyle: "bold" },
    alternateRowStyles: { fillColor: grey },
    margin: { top: 14, left: M, right: M, bottom: 22 },
    didParseCell: (d) => {
      if (d.column.index >= rightFrom) d.cell.styles.halign = "right";
    },
  });

  drawSignatures(doc, "Finance Officer's Signature:");
  drawFooters(doc, note || "This document is the property of Junda High School. It contains confidential financial information. Duplication or unauthorized printing is prohibited.");
  doc.save(safeName(filename));
}