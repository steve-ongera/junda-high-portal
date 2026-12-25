import { useCallback, useEffect, useState } from "react";
import jsPDF from "jspdf";
import autoTable from "jspdf-autotable";
import { directorApi, calendarApi } from "../../services/api";
import Breadcrumb from "../../components/Breadcrumb";
import logoImage from "../../assets/junda_high_logo.svg";

const KES = (n) =>
  new Intl.NumberFormat("en-KE", { style: "currency", currency: "KES", maximumFractionDigits: 0 }).format(n || 0);

// Plain number, keeps cents when present (used inside the PDF table)
const currency = (value) =>
  Number(value || 0).toLocaleString("en-KE", { minimumFractionDigits: 0, maximumFractionDigits: 2 });

const fmtDateTime = (v) =>
  v ? new Date(v).toLocaleString("en-KE", { day: "2-digit", month: "short", year: "numeric", hour: "2-digit", minute: "2-digit" }) : "-";

const METHODS = [
  { value: "MPESA", label: "M-Pesa" },
  { value: "PAYBILL", label: "M-Pesa Paybill" },
  { value: "TILL", label: "M-Pesa Till Number" },
  { value: "SENDMONEY", label: "M-Pesa Send Money" },
  { value: "BANK", label: "Bank" },
  { value: "CASH", label: "Cash" },
  { value: "CHEQUE", label: "Cheque" },
];

// Short labels used inside the PDF table (same as the finance Payments page)
const METHOD_LABEL = {
  MPESA: "M-Pesa",
  PAYBILL: "M-Pesa Paybill",
  TILL: "M-Pesa Till",
  SENDMONEY: "M-Pesa Send Money",
  BANK: "Bank",
  CASH: "Cash",
  CHEQUE: "Cheque",
};

const PAGE_SIZE = 25;
const EMPTY = { date_from: "", date_to: "", method: "", academic_year: "", term: "", search: "" };

// ---- PDF theme (identical to the finance Payments page / receipts) ----
const RECEIPT_SCHOOL_NAME = "JUNDA HIGH SCHOOL";
const RECEIPT_ADDRESS_LINE_1 = "P.O BOX 87073-80100, MOMBASA";
const RECEIPT_ADDRESS_LINE_2 = "Email: jundahighschool83@gmail.com";
const RECEIPT_MOTTO = "STRIVE TO EXCELL";
const RC_NAVY = [31, 56, 100];
const RC_GREY = [242, 242, 242];
const RC_BORDER = [166, 166, 166];
const RC_BLACK = [0, 0, 0];

// Loads the school logo as a base64 data URL
const getImageBase64 = (url) =>
  new Promise((resolve) => {
    const img = new Image();
    img.crossOrigin = "Anonymous";
    img.src = url;
    img.onload = () => {
      const canvas = document.createElement("canvas");
      canvas.width = img.width;
      canvas.height = img.height;
      canvas.getContext("2d").drawImage(img, 0, 0);
      resolve(canvas.toDataURL("image/png"));
    };
    img.onerror = () => resolve(null);
  });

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

function toParams(f) {
  const p = {};
  if (f.date_from) p.date_from = f.date_from;
  if (f.date_to) p.date_to = f.date_to;
  if (f.method) p.method = f.method;
  if (f.academic_year) p.invoice__enrollment__academic_year = f.academic_year;
  if (f.term) p.invoice__fee_structure__term = f.term;
  if (f.search.trim()) p.search = f.search.trim();
  return p;
}

export default function DirectorPayments() {
  const [filters, setFilters] = useState(EMPTY);   // what's typed in the form
  const [applied, setApplied] = useState(EMPTY);   // what's actually in use
  const [page, setPage] = useState(1);
  const [rows, setRows] = useState([]);
  const [count, setCount] = useState(0);
  const [summary, setSummary] = useState({ total_amount: 0, count: 0 });
  const [years, setYears] = useState([]);
  const [terms, setTerms] = useState([]);
  const [loading, setLoading] = useState(true);
  const [printing, setPrinting] = useState(false);
  const [error, setError] = useState(null);

  // academic years once
  useEffect(() => {
    calendarApi.academicYears()
      .then((r) => setYears(r.data.results || r.data))
      .catch(() => {});
  }, []);

  // terms follow the chosen academic year
  useEffect(() => {
    if (!filters.academic_year) { setTerms([]); return; }
    calendarApi.terms({ academic_year: filters.academic_year })
      .then((r) => setTerms(r.data.results || r.data))
      .catch(() => setTerms([]));
  }, [filters.academic_year]);

  const load = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const res = await directorApi.payments({ ...toParams(applied), page, page_size: PAGE_SIZE });
      setRows(res.data.results);
      setCount(res.data.count);
      setSummary(res.data.summary);
    } catch (err) {
      setError(err.response?.data?.detail || "Failed to load payments.");
    } finally {
      setLoading(false);
    }
  }, [applied, page]);

  useEffect(() => { load(); }, [load]);

  const set = (k) => (e) => {
    const v = e.target.value;
    setFilters((f) => (k === "academic_year" ? { ...f, academic_year: v, term: "" } : { ...f, [k]: v }));
  };

  const apply = (e) => { e?.preventDefault(); setPage(1); setApplied(filters); };
  const reset = () => { setFilters(EMPTY); setApplied(EMPTY); setPage(1); };

  const totalPages = Math.max(1, Math.ceil(count / PAGE_SIZE));
  const hasFilters = Object.values(applied).some(Boolean);

  // ---- Builds the payments report PDF (same layout as the finance Payments page) ----
  const buildPaymentsPdf = async (list, totalAmount, f) => {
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

    // ---- Summary / filter info table (2 label-value pairs per row) ----
    const yearName = years.find((y) => String(y.id) === String(f.academic_year))?.year;
    const termNumber = terms.find((t) => String(t.id) === String(f.term))?.term_number;

    const filterParts = [
      yearName,
      termNumber ? `Term ${termNumber}` : null,
      f.search.trim() ? `"${f.search.trim()}"` : null,
    ].filter(Boolean);

    const dateRangeText =
      f.date_from || f.date_to
        ? `${f.date_from || "Start"} to ${f.date_to || "Today"}`
        : "All dates";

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
      ["Payments", String(list.length)],
    ]);
    infoRow([
      ["Date Range", dateRangeText],
      ["Method", f.method ? METHOD_LABEL[f.method] || f.method : "All methods"],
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

    const tableRows = list.map((p, i) => [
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
        4: { cellWidth: 26, halign: "left" },                     // Class
        5: { cellWidth: 21, halign: "left" },                     // Term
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

    // ---- FOOTER on every page ----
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

    return doc;
  };

  // Opens the print dialog for the generated PDF (same approach as receipt printing)
  const printPdf = (doc) => {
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
          // Fallback: open the PDF in a tab so it can be printed / saved from there
          window.open(blobUrl, "_blank");
        } finally {
          cleanup();
        }
      }, 300);
    };

    document.body.appendChild(iframe);
  };

  // Builds the PDF for either all payments or the currently applied filters
  const makePdf = async (useFilters) => {
    const f = useFilters ? applied : EMPTY;
    const res = await directorApi.payments({ ...toParams(f), page: 1, page_size: 5000 });
    const list = res.data.results;
    const total = res.data.summary.total_amount;
    return buildPaymentsPdf(list, total, f);
  };

  const printList = async (useFilters) => {
    setPrinting(true);
    try {
      const doc = await makePdf(useFilters);
      printPdf(doc);
    } catch (err) {
      alert(err.response?.data?.detail || "Could not prepare the print list.");
    } finally {
      setPrinting(false);
    }
  };

  const downloadList = async (useFilters) => {
    setPrinting(true);
    try {
      const doc = await makePdf(useFilters);
      const stamp = new Date().toISOString().slice(0, 10);
      doc.save(`payments_report${useFilters ? "_filtered" : "_all"}_${stamp}.pdf`);
    } catch (err) {
      alert(err.response?.data?.detail || "Could not download the PDF.");
    } finally {
      setPrinting(false);
    }
  };

  return (
    <div>
      <Breadcrumb items={[
        { label: "Dashboard", href: "/director" },
        { label: "Payments", href: "#" },
      ]} />

      <div className="page-header">
        <div>
          <h1 className="page-title">All Payments</h1>
          <p className="page-subtitle">Every payment received, newest first</p>
        </div>
        <div style={{ display: "flex", gap: "0.5rem", flexWrap: "wrap" }}>
          {/* Print / download ALL payments */}
          <div className="btn-group btn-group-sm">
            <button className="btn btn-outline-primary" onClick={() => printList(false)} disabled={printing}>
              <i className="bi bi-printer me-1"></i>Print All
            </button>
            <button
              className="btn btn-outline-primary"
              onClick={() => downloadList(false)}
              disabled={printing}
              title="Download all payments as PDF"
            >
              <i className="bi bi-file-earmark-arrow-down"></i>
            </button>
          </div>

          {/* Print / download the FILTERED list */}
          <div className="btn-group btn-group-sm">
            <button className="btn btn-primary" onClick={() => printList(true)} disabled={printing}>
              <i className="bi bi-file-earmark-pdf me-1"></i>
              {printing ? "Preparing..." : hasFilters ? "Print Filtered (PDF)" : "Print / PDF"}
            </button>
            <button
              className="btn btn-primary"
              onClick={() => downloadList(true)}
              disabled={printing}
              title={hasFilters ? "Download filtered payments as PDF" : "Download payments as PDF"}
            >
              <i className="bi bi-file-earmark-arrow-down"></i>
            </button>
          </div>
        </div>
      </div>

      {/* Summary cards */}
      <div className="row g-3">
        <div className="col-6 col-md-4">
          <div className="stat-card stat-card--success">
            <i className="bi bi-cash-coin"></i>
            <div>
              <div className="stat-card__value">{KES(summary.total_amount)}</div>
              <div className="stat-card__label">{hasFilters ? "Total (filtered)" : "Total Collected"}</div>
            </div>
          </div>
        </div>
        <div className="col-6 col-md-4">
          <div className="stat-card">
            <i className="bi bi-receipt"></i>
            <div>
              <div className="stat-card__value">{summary.count}</div>
              <div className="stat-card__label">Payments</div>
            </div>
          </div>
        </div>
      </div>

      {/* Filters */}
      <form className="card p-3 mt-3" onSubmit={apply}>
        <div className="row g-2 align-items-end">
          <div className="col-6 col-md-3 col-xl-2">
            <label className="form-label mb-1" style={{ fontSize: "var(--fs-xs)" }}>From</label>
            <input type="date" className="form-control form-control-sm" value={filters.date_from} onChange={set("date_from")} />
          </div>
          <div className="col-6 col-md-3 col-xl-2">
            <label className="form-label mb-1" style={{ fontSize: "var(--fs-xs)" }}>To</label>
            <input type="date" className="form-control form-control-sm" value={filters.date_to} onChange={set("date_to")} />
          </div>
          <div className="col-6 col-md-3 col-xl-2">
            <label className="form-label mb-1" style={{ fontSize: "var(--fs-xs)" }}>Payment Method</label>
            <select className="form-select form-select-sm" value={filters.method} onChange={set("method")}>
              <option value="">All methods</option>
              {METHODS.map((m) => <option key={m.value} value={m.value}>{m.label}</option>)}
            </select>
          </div>
          <div className="col-6 col-md-3 col-xl-2">
            <label className="form-label mb-1" style={{ fontSize: "var(--fs-xs)" }}>Academic Year</label>
            <select className="form-select form-select-sm" value={filters.academic_year} onChange={set("academic_year")}>
              <option value="">All years</option>
              {years.map((y) => <option key={y.id} value={y.id}>{y.year}</option>)}
            </select>
          </div>
          <div className="col-6 col-md-3 col-xl-2">
            <label className="form-label mb-1" style={{ fontSize: "var(--fs-xs)" }}>Term</label>
            <select className="form-select form-select-sm" value={filters.term} onChange={set("term")} disabled={!filters.academic_year}>
              <option value="">{filters.academic_year ? "All terms" : "Pick a year first"}</option>
              {terms.map((t) => <option key={t.id} value={t.id}>Term {t.term_number}</option>)}
            </select>
          </div>
          <div className="col-12 col-md-6 col-xl-2">
            <label className="form-label mb-1" style={{ fontSize: "var(--fs-xs)" }}>Search</label>
            <input className="form-control form-control-sm" placeholder="Name, adm no, receipt, M-Pesa code"
              value={filters.search} onChange={set("search")} />
          </div>
          <div className="col-12 d-flex gap-2 mt-2">
            <button type="submit" className="btn btn-primary btn-sm"><i className="bi bi-funnel me-1"></i>Apply Filters</button>
            <button type="button" className="btn btn-outline-secondary btn-sm" onClick={reset}>Reset</button>
          </div>
        </div>
      </form>

      {error && <div className="alert alert-danger mt-3">{error}</div>}

      {/* Table */}
      <div className="table-wrap mt-3">
        <div className="table-wrap__header">
          <span style={{ fontWeight: 600, color: "var(--ink-900)" }}>
            <i className="bi bi-receipt me-2" style={{ color: "var(--blue-700)" }}></i>
            Payments
          </span>
          <span style={{ fontSize: "var(--fs-xs)", color: "var(--ink-400)" }}>
            Page {page} of {totalPages}
          </span>
        </div>
        <div className="table-responsive">
          <table className="table table-hover mb-0">
            <thead>
              <tr>
                <th>Date</th><th>Receipt</th><th>Student</th><th>Class</th><th>Term</th>
                <th>Method</th><th>Reference</th><th>Recorded By</th><th className="text-end">Amount</th>
              </tr>
            </thead>
            <tbody>
              {loading && (
                <tr><td colSpan={9} className="text-center" style={{ padding: "2rem" }}>Loading...</td></tr>
              )}
              {!loading && rows.map((p) => (
                <tr key={p.id}>
                  <td style={{ color: "var(--ink-600)", fontSize: "var(--fs-sm)", whiteSpace: "nowrap" }}>{fmtDateTime(p.paid_at)}</td>
                  <td><span style={{ fontWeight: 600, color: "var(--blue-700)", fontSize: "var(--fs-sm)" }}>{p.receipt_no}</span></td>
                  <td>
                    <div className="cell-name">{p.student_name}</div>
                    <div style={{ fontSize: "var(--fs-xs)", color: "var(--ink-400)" }}>{p.admission_no}</div>
                  </td>
                  <td><span className="badge badge-neutral">{p.classroom}</span></td>
                  <td style={{ fontSize: "var(--fs-sm)" }}>{p.term}</td>
                  <td><span className="badge badge-blue">{p.method}</span></td>
                  <td style={{ fontSize: "var(--fs-sm)" }}>{p.reference || "-"}</td>
                  <td style={{ fontSize: "var(--fs-sm)" }}>{p.recorded_by_name}</td>
                  <td className="text-end" style={{ fontWeight: 600 }}>{KES(p.amount)}</td>
                </tr>
              ))}
              {!loading && rows.length === 0 && (
                <tr>
                  <td colSpan={9} className="text-center text-muted-soft" style={{ padding: "2rem" }}>
                    <i className="bi bi-inbox" style={{ fontSize: "1.5rem", display: "block", marginBottom: "0.5rem" }}></i>
                    No payments match these filters
                  </td>
                </tr>
              )}
            </tbody>
          </table>
        </div>
        <div className="d-flex justify-content-between align-items-center p-3">
          <span style={{ fontSize: "var(--fs-xs)", color: "var(--ink-400)" }}>{count} payment{count !== 1 ? "s" : ""}</span>
          <div className="d-flex gap-2">
            <button className="btn btn-outline-secondary btn-sm" disabled={page <= 1 || loading} onClick={() => setPage((p) => p - 1)}>
              <i className="bi bi-chevron-left"></i> Prev
            </button>
            <button className="btn btn-outline-secondary btn-sm" disabled={page >= totalPages || loading} onClick={() => setPage((p) => p + 1)}>
              Next <i className="bi bi-chevron-right"></i>
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}