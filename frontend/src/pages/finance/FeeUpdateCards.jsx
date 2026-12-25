import { useEffect, useMemo, useState } from "react";
import { createPortal } from "react-dom";
import jsPDF from "jspdf";
import autoTable from "jspdf-autotable";
import { academicsApi, gatepassApi } from "../../services/api";
import Breadcrumb from "../../components/Breadcrumb";
import logoImage from "../../assets/junda_high_logo.svg";

// Compact card: 60 x 36 mm, sitting in a 64 x 40 mm cut cell (2 mm margin all round).
// 3 columns x 7 rows = 21 cards per A4 page. To change the layout, edit COLS / ROWS here and the
// matching mm values in CARD_CSS (.fuc-page columns/rows, .fuc-cell, .fuc-card).
const COLS = 3;
const ROWS = 7;
const CARDS_PER_PAGE = COLS * ROWS;
const STATUS_COLOR = { CLEARED: "#15803d", GRACE: "#d97706", OWING: "#b91c1c" };
const STATUS_TEXT = { CLEARED: "Cleared", GRACE: "Grace", OWING: "Owing" };

// ---- School details used on the printable attendance list (same look as the roster PDF) ----
const SCHOOL_NAME = "JUNDA HIGH SCHOOL";
const SCHOOL_ADDRESS = "P.O BOX 87073-80100, MOMBASA   |   Email: jundahighschool83@gmail.com";
const SCHOOL_MOTTO = "STRIVE TO EXCELL";

const currency = (value) =>
  Number(value || 0).toLocaleString("en-KE", { minimumFractionDigits: 0, maximumFractionDigits: 2 });

const fmtDate = (iso) =>
  iso
    ? new Date(`${iso}T00:00:00`).toLocaleDateString("en-KE", { day: "2-digit", month: "short", year: "numeric" })
    : "-";

const toIso = (d) => new Date(d.getTime() - d.getTimezoneOffset() * 60000).toISOString().slice(0, 10);

const chunk = (arr, size) => {
  const out = [];
  for (let i = 0; i < arr.length; i += size) out.push(arr.slice(i, i + size));
  return out;
};

// Loads the logo as a base64 data URL so it can be embedded in the PDF.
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

const CARD_CSS = `
/* Cut grid: every cell is 64 x 40 mm; dashed lines between cells are the ruler cut lines */
.fuc-page { display:grid; grid-template-columns:repeat(3,64mm); grid-auto-rows:40mm; justify-content:center; align-content:start;
  width:fit-content; margin:0 auto; border-top:0.2mm dashed #64748b; border-left:0.2mm dashed #64748b; }
.fuc-cell { box-sizing:border-box; display:flex; align-items:center; justify-content:center;
  border-right:0.2mm dashed #64748b; border-bottom:0.2mm dashed #64748b; }

/* The card itself: 60 x 36 mm with a solid ID-style border */
.fuc-card { width:60mm; height:36mm; box-sizing:border-box; border:0.3mm solid #475569;
  border-radius:2mm; overflow:hidden; background:#fff; color:#0f172a; display:flex; flex-direction:column;
  font-family:Arial,Helvetica,sans-serif; -webkit-print-color-adjust:exact; print-color-adjust:exact; break-inside:avoid; }
.fuc-head { display:flex; align-items:center; gap:1mm; padding:0.8mm 1.6mm; border-bottom:0.2mm solid #e2e8f0; }
.fuc-head img { height:5.6mm; width:auto; }
.fuc-headtxt { min-width:0; flex:1; }
.fuc-school { font-size:5.2pt; font-weight:800; line-height:1.1; white-space:nowrap; }
.fuc-addr { font-size:3.8pt; color:#475569; line-height:1.1; }
.fuc-status { flex:0 0 auto; color:#fff; font-size:4.2pt; font-weight:800; letter-spacing:0.1mm; padding:0.5mm 1.3mm; border-radius:0.6mm; white-space:nowrap; }
.fuc-title { background:#0f2947; color:#fff; text-align:center; font-size:4.2pt; font-weight:700; letter-spacing:0.15mm; padding:0.5mm 0; }
.fuc-body { flex:1; display:flex; gap:1.5mm; padding:1mm 1.6mm; min-height:0; }
.fuc-info { flex:1; min-width:0; }
.fuc-name { font-size:6.2pt; font-weight:800; text-transform:uppercase; white-space:nowrap; overflow:hidden; text-overflow:ellipsis; }
.fuc-meta { font-size:4.8pt; color:#334155; margin-bottom:0.9mm; white-space:nowrap; overflow:hidden; text-overflow:ellipsis; }
.fuc-lbl { font-size:3.8pt; color:#64748b; text-transform:uppercase; letter-spacing:0.1mm; }
.fuc-bal { font-size:7.6pt; font-weight:800; line-height:1.15; margin-bottom:0.9mm; white-space:nowrap; }
.fuc-grace { font-size:4.8pt; font-weight:700; white-space:nowrap; }
.fuc-qr { width:17mm; text-align:center; flex:0 0 17mm; }
.fuc-qr img { width:17mm; height:17mm; display:block; }
.fuc-qr div { font-size:3.6pt; color:#64748b; margin-top:0.3mm; }
.fuc-foot { display:flex; justify-content:space-between; font-size:3.6pt; color:#64748b; padding:0.4mm 1.6mm; border-top:0.2mm solid #e2e8f0; }

.fuc-preview .fuc-page { background:#fff; margin-bottom:10px; box-shadow:0 1px 4px rgba(0,0,0,.15); }
.fuc-print-root { display:none; }

/* Side-by-side layout: roster (4 cols) on the left, card preview (8 cols) on the right.
   On large screens both stay in view while you scroll; on small screens they stack. */
.fuc-roster { max-height:60vh; min-height:220px; overflow-y:auto; }
.fuc-roster tr { cursor:pointer; }
.fuc-roster .fuc-row-selected { background:#eff6ff; }
.fuc-preview { overflow:auto; }

@media (min-width: 992px) {
  .fuc-sticky { position:sticky; top:12px; }
  .fuc-roster { max-height:calc(100vh - 330px); }
  .fuc-preview { max-height:calc(100vh - 150px); }
}

@media print {
  #root { display:none !important; }
  .fuc-print-root { display:block !important; }
  .fuc-print-root .fuc-page { break-after:page; page-break-after:always; }
  .fuc-print-root .fuc-page:last-child { break-after:auto; page-break-after:auto; }
  @page { size:A4 portrait; margin:6mm; }
}
`;

function FeeCard({ card, meta }) {
  const color = STATUS_COLOR[card.status];
  const bal = Number(card.balance || 0);
  const balText = bal < 0 ? `Credit KES ${currency(Math.abs(bal))}` : `KES ${currency(bal)}`;

  // Access line: CLEARED learners have no window at all; GRACE learners
  // get a window sized to their own balance; OWING (no/expired band) get
  // a plain "see Finance" note instead of blank/misleading dates.
  let accessLine;
  if (card.status === "CLEARED") {
    accessLine = "Fully cleared \u2014 full access";
  } else if (card.status === "GRACE" && card.grace_to) {
    accessLine = `Allowed in school until ${fmtDate(card.grace_to)}`;
  } else {
    accessLine = "No grace period \u2014 see Finance office";
  }

  return (
    <div className="fuc-card">
      <div className="fuc-head">
        <img src={logoImage} alt="" />
        <div className="fuc-headtxt">
          <div className="fuc-school">JUNDA HIGH SCHOOL SHANZU</div>
          <div className="fuc-addr">P.O. Box 87073 Mombasa</div>
        </div>
        <div className="fuc-status" style={{ background: color , width: "50px", height: "15px",}}></div>
      </div>
      <div className="fuc-title">SCHOOL FEE UPDATE CARD &amp; GATEPASS</div>

      <div className="fuc-body">
        <div className="fuc-info">
          <div className="fuc-name">{card.name}</div>
          <div className="fuc-meta">
            Adm: <b>{card.admission_no}</b> &middot; {card.classroom}
          </div>
          <div className="fuc-lbl">Fee balance</div>
          <div className="fuc-bal" style={{ color }}>{balText}</div>
          <div className="fuc-lbl">Access</div>
          <div className="fuc-grace">{accessLine}</div>
        </div>
        <div className="fuc-qr">
          <img src={`data:image/png;base64,${card.qr_code_base64}`} alt="Verification QR" />
          <div>Scan to verify</div>
        </div>
      </div>

      <div className="fuc-foot">
        <span>{card.serial}</span>
        <span>
          Issued {fmtDate(meta.issue_date)}
          {meta.term ? ` · ${meta.term}` : ""}
        </span>
      </div>
    </div>
  );
}

function CardSheet({ cards, meta }) {
  return chunk(cards, CARDS_PER_PAGE).map((pageCards, i) => (
    <div className="fuc-page" key={i}>
      {pageCards.map((c) => (
        <div className="fuc-cell" key={c.student_id}>
          <FeeCard card={c} meta={meta} />
        </div>
      ))}
    </div>
  ));
}

export default function FeeUpdateCards() {
  const [classrooms, setClassrooms] = useState([]);
  const [classroomId, setClassroomId] = useState("");
  const [issueDate, setIssueDate] = useState(toIso(new Date()));
  const [show, setShow] = useState("ALL"); // roster filter: ALL | UNPAID | CLEARED
  const [data, setData] = useState(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState("");
  const [downloadingPdf, setDownloadingPdf] = useState(false);

  // Learners ticked as present in school today (student_id values).
  // Nothing is saved to the database - this lives only on this page.
  const [selected, setSelected] = useState(() => new Set());
  const [rosterSearch, setRosterSearch] = useState("");

  useEffect(() => {
    academicsApi.allClassrooms().then(({ data }) => {
      const rows = data.results ?? data;
      const current = rows.filter((r) => r.academic_year_is_current);
      setClassrooms(current.length ? current : rows);
    });
  }, []);

  const onClassroomChange = (value) => {
    setClassroomId(value);
    // A different class means a different roster: start with nobody ticked.
    setSelected(new Set());
    setRosterSearch("");
    setData(null);
    setError("");
  };

  const generate = async () => {
    if (!classroomId) {
      setError("Select a classroom first.");
      return;
    }
    setLoading(true);
    setError("");
    try {
      const { data: fresh } = await gatepassApi.classCards({
        classroom: classroomId,
        issue_date: issueDate,
      });
      setData(fresh);
      // Regenerating (e.g. after a payment) keeps your ticks for learners still in the class.
      const ids = new Set(fresh.cards.map((c) => c.student_id));
      setSelected((prev) => new Set([...prev].filter((id) => ids.has(id))));
    } catch (err) {
      setData(null);
      setError(err.response?.data?.detail || "Could not generate the cards. Please try again.");
    } finally {
      setLoading(false);
    }
  };

  // Roster rows = the class list, narrowed by the status filter and the search box.
  const rosterRows = useMemo(() => {
    if (!data) return [];
    let rows = data.cards;
    if (show === "UNPAID") rows = rows.filter((c) => c.status !== "CLEARED");
    if (show === "CLEARED") rows = rows.filter((c) => c.status === "CLEARED");
    const q = rosterSearch.trim().toLowerCase();
    if (q) {
      rows = rows.filter(
        (c) => c.name.toLowerCase().includes(q) || String(c.admission_no).toLowerCase().includes(q)
      );
    }
    return rows;
  }, [data, show, rosterSearch]);

  // ONLY ticked learners are previewed and printed.
  const printCards = useMemo(
    () => (data ? data.cards.filter((c) => selected.has(c.student_id)) : []),
    [data, selected]
  );

  const allRosterSelected =
    rosterRows.length > 0 && rosterRows.every((c) => selected.has(c.student_id));

  const toggleOne = (id) =>
    setSelected((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });

  // Ticks / unticks everyone currently listed in the roster (respects the filter + search).
  const toggleAllListed = () =>
    setSelected((prev) => {
      const next = new Set(prev);
      if (allRosterSelected) rosterRows.forEach((c) => next.delete(c.student_id));
      else rosterRows.forEach((c) => next.add(c.student_id));
      return next;
    });

  const clearSelection = () => setSelected(new Set());

  const pageCount = Math.ceil(printCards.length / CARDS_PER_PAGE);

  // ================================================================
  // PRINTABLE ATTENDANCE LIST (PDF)
  // Whole class, one row per learner, with an empty tick box. It is given
  // to the students to tick "in school"; Finance then ticks the same
  // learners on this page and prints their cards.
  // Fee status / balances are deliberately NOT on this list, because it
  // is handed to the students and they should not see each other's balances.
  // Same styling as the classroom roster PDF (logo, navy header, info
  // table, signature blocks, footer).
  // ================================================================
  const downloadAttendancePdf = async () => {
    if (!data || data.cards.length === 0) return;
    setDownloadingPdf(true);
    try {
      const doc = new jsPDF({ orientation: "portrait", unit: "mm", format: "a4" });
      const pageWidth = doc.internal.pageSize.getWidth();
      const pageHeight = doc.internal.pageSize.getHeight();
      const M = 12;
      const cw = pageWidth - M * 2;
      const navy = [31, 56, 100];
      const grey = [242, 242, 242];
      const border = [166, 166, 166];
      const black = [0, 0, 0];
      const footerLineY = pageHeight - 14;

      const logo = await getImageBase64(logoImage);

      // ---- Header: logo (left), school details (centre), generated date (right) ----
      placeLogo(doc, logo, M, 9, 21, 34);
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
      doc.text(
        `Generated ${new Date().toLocaleDateString("en-KE", { year: "numeric", month: "long", day: "numeric" })}`,
        pageWidth - M,
        12,
        { align: "right" }
      );
      doc.setDrawColor(...navy);
      doc.setLineWidth(0.6);
      doc.line(M, 34, pageWidth - M, 34);

      // ---- Title ----
      doc.setFont("helvetica", "bold");
      doc.setFontSize(10.5);
      doc.setTextColor(...navy);
      doc.text("LEARNERS IN SCHOOL - FEE UPDATE CARD REGISTER", pageWidth / 2, 41, { align: "center" });

      // ---- Info table (Class / Date / Learners) ----
      const drawCell = (x, y, w, h, text, { bold = false, fill = false } = {}) => {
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
        let fs = 8.5;
        doc.setFontSize(fs);
        while (fs > 5.5 && doc.getTextWidth(str) > w - 4) {
          fs -= 0.5;
          doc.setFontSize(fs);
        }
        doc.text(str, x + 2, y + h / 2, { baseline: "middle" });
      };
      const rowH = 7.5;
      const labelW = 30;
      const valW = (cw - labelW * 3) / 3;
      let x = M;
      [
        ["Class", data.classroom],
        ["Date", fmtDate(issueDate)],
        ["Learners", String(data.cards.length)],
      ].forEach(([label, value]) => {
        drawCell(x, 46, labelW, rowH, label, { bold: true, fill: true });
        x += labelW;
        drawCell(x, 46, valW, rowH, value);
        x += valW;
      });

      doc.setFont("helvetica", "italic");
      doc.setFontSize(7.5);
      doc.setTextColor(90, 90, 90);
      doc.text(
        "Instructions: tick the box next to your name if you are in school today, then return this list to the Finance office.",
        M,
        58
      );

      // ---- Roster table with a tick box per learner ----
      autoTable(doc, {
        startY: 62,
        head: [["No", "Adm No", "Learner Name", "In School (tick)"]],
        body: data.cards.map((c, i) => [String(i + 1), c.admission_no, c.name, ""]),
        theme: "grid",
        margin: { top: 14, left: M, right: M, bottom: 22 },
        headStyles: {
          fillColor: navy,
          textColor: [255, 255, 255],
          fontStyle: "bold",
          fontSize: 8.5,
          cellPadding: 2,
          lineColor: navy,
        },
        bodyStyles: {
          fontSize: 8.5,
          textColor: [51, 65, 85],
          valign: "middle",
          lineWidth: 0.1,
          lineColor: [191, 191, 191],
          minCellHeight: 8,
        },
        alternateRowStyles: { fillColor: grey },
        columnStyles: {
          0: { cellWidth: 12, halign: "center" },
          1: { cellWidth: 28 },
          2: { cellWidth: "auto" },
          3: { cellWidth: 32, halign: "center" },
        },
        // Draws an empty square tick box centred in the last column.
        didDrawCell: (d) => {
          if (d.section === "body" && d.column.index === 3) {
            const size = 4.5;
            doc.setDrawColor(...black);
            doc.setLineWidth(0.3);
            doc.rect(
              d.cell.x + (d.cell.width - size) / 2,
              d.cell.y + (d.cell.height - size) / 2,
              size,
              size,
              "S"
            );
          }
        },
      });

      // ---- Signature blocks: Class Teacher + Finance Officer ----
      let sigY = doc.lastAutoTable.finalY + 14;
      if (sigY > pageHeight - 36) {
        doc.addPage();
        sigY = 24;
      }
      doc.setDrawColor(...black);
      doc.setLineWidth(0.25);
      doc.setFont("helvetica", "bold");
      doc.setFontSize(9);
      doc.setTextColor(...black);
      doc.text("Class Teacher's Signature:", M, sigY);
      doc.line(M, sigY + 10, 90, sigY + 10);
      doc.text("Finance Officer's Signature:", pageWidth - 90, sigY);
      doc.line(pageWidth - 90, sigY + 10, pageWidth - M, sigY + 10);

      // ---- Footer on every page ----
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
      }

      doc.save(`${data.classroom}_in_school_register.pdf`.replace(/\s+/g, "_"));
    } catch (err) {
      console.error("Failed to generate register PDF:", err);
      setError("Could not generate the PDF list.");
    } finally {
      setDownloadingPdf(false);
    }
  };

  return (
    <div>
      <style>{CARD_CSS}</style>

      <Breadcrumb
        items={[
          { label: "Dashboard", href: "#" },
          { label: "Payments", href: "#" },
          { label: "Fee Update Cards", href: "#" },
        ]}
      />

      <div className="page-header">
        <div>
          <h1 className="page-title">School Fee Update Card &amp; Gatepass</h1>
          <p className="page-subtitle">
            Download the class list for learners to tick if they are in school today, then tick those
            learners on the class roster and print only their cards.
          </p>
        </div>
      </div>

      <div className="card p-4 mb-4">
        <div className="row g-3 align-items-end">
          <div className="col-md-4">
            <label className="form-label">Classroom</label>
            <select className="form-select" value={classroomId} onChange={(e) => onClassroomChange(e.target.value)}>
              <option value="">Select classroom...</option>
              {classrooms.map((c) => (
                <option key={c.id} value={c.id}>
                  {c.grade_level_name} {c.stream_name} ({c.academic_year_year})
                </option>
              ))}
            </select>
          </div>
          <div className="col-md-3">
            <label className="form-label">Issue date</label>
            <input type="date" className="form-control" value={issueDate} onChange={(e) => setIssueDate(e.target.value)} />
            <div className="form-text" style={{ fontSize: "6pt" }}>
              Each learner's grace window is sized to their own balance from this date.
            </div>
          </div>
          <div className="col-md-2">
            <button type="button" className="btn btn-primary w-100" onClick={generate} disabled={loading}>
              {loading ? (
                <>
                  <span className="spinner-border spinner-border-sm me-2"></span>Loading...
                </>
              ) : (
                <>
                  <i className="bi bi-people me-1"></i>
                  {data ? "Refresh" : "Load roster"}
                </>
              )}
            </button>
          </div>
        </div>

        {error && (
          <div className="alert alert-danger py-2 mt-3 mb-0" style={{ fontSize: "var(--fs-sm)" }}>
            {error}
          </div>
        )}
      </div>

      {data && (
        <>
          <div className="row g-3">
            {/* ================= LEFT (4 cols): ROSTER, TICK WHO IS IN SCHOOL ================= */}
            <div className="col-lg-4">
              <div className="fuc-sticky">
                <div className="card">
                  <div className="d-flex flex-wrap align-items-center gap-2 px-3 py-2 border-bottom">
                    <span style={{ fontWeight: 700 }}>
                      <i className="bi bi-list-check me-2" style={{ color: "var(--blue-700)" }}></i>
                      Class roster &mdash; {data.classroom}
                    </span>
                  </div>

                  <div className="d-flex flex-wrap align-items-center gap-2 px-3 py-2 border-bottom">
                    <span className="badge" style={{ background: STATUS_COLOR.CLEARED }}>Cleared: {data.counts.CLEARED}</span>
                    <span className="badge" style={{ background: STATUS_COLOR.GRACE }}>Grace: {data.counts.GRACE}</span>
                    <span className="badge" style={{ background: STATUS_COLOR.OWING }}>Owing: {data.counts.OWING}</span>
                    <span className="badge badge-neutral ms-auto" style={{ fontSize: "0.8rem" }}>
                      {selected.size} of {data.cards.length} selected
                    </span>
                  </div>

                  <div className="px-3 py-2 border-bottom">
                    <button
                      type="button"
                      className="btn btn-sm btn-outline-primary w-100"
                      title="Download the class list with tick boxes (PDF) for learners to mark who is in school"
                      onClick={downloadAttendancePdf}
                      disabled={downloadingPdf || data.cards.length === 0}
                    >
                      {downloadingPdf ? (
                        <>
                          <span className="spinner-border spinner-border-sm me-1"></span>Preparing...
                        </>
                      ) : (
                        <>
                          <i className="bi bi-download me-1"></i>Download list (PDF)
                        </>
                      )}
                    </button>
                  </div>

                  <div className="d-flex flex-wrap align-items-center gap-2 px-3 py-2 border-bottom">
                    <div className="input-group input-group-sm">
                      <span className="input-group-text bg-white px-2">
                        <i className="bi bi-search"></i>
                      </span>
                      <input
                        className="form-control"
                        placeholder="Search name or admission no..."
                        value={rosterSearch}
                        onChange={(e) => setRosterSearch(e.target.value)}
                      />
                    </div>

                    <select
                      className="form-select form-select-sm"
                      value={show}
                      onChange={(e) => setShow(e.target.value)}
                      title="Filter the roster by fee status"
                    >
                      <option value="ALL">Show all learners</option>
                      <option value="UNPAID">Owing / Grace only</option>
                      <option value="CLEARED">Cleared only</option>
                    </select>

                    <button type="button" className="btn btn-sm btn-outline-primary" onClick={toggleAllListed} disabled={rosterRows.length === 0}>
                      <i className={`bi ${allRosterSelected ? "bi-square" : "bi-check2-square"} me-1`}></i>
                      {allRosterSelected ? "Untick listed" : "Tick all listed"}
                    </button>
                    <button type="button" className="btn btn-sm btn-outline-secondary" onClick={clearSelection} disabled={selected.size === 0}>
                      Clear all ticks
                    </button>
                  </div>

                  {rosterRows.length === 0 ? (
                    <div className="empty-state py-4">
                      <i className="bi bi-people"></i>
                      <p className="text-muted-soft mb-0">
                        {data.cards.length === 0
                          ? "No active learners in this class."
                          : "No learners match this search or filter."}
                      </p>
                    </div>
                  ) : (
                    <div className="fuc-roster">
                      <table className="table table-sm table-hover mb-0" style={{ fontSize: "var(--fs-sm)" }}>
                        <thead>
                          <tr>
                            <th style={{ width: 36 }} className="text-center">
                              <input
                                type="checkbox"
                                className="form-check-input"
                                checked={allRosterSelected}
                                onChange={toggleAllListed}
                                title="Tick / untick everyone listed"
                              />
                            </th>
                            <th style={{ width: 36 }}>#</th>
                            <th>Adm. No</th>
                            <th>Learner</th>
                            <th>Fee status</th>
                          </tr>
                        </thead>
                        <tbody>
                          {rosterRows.map((c, idx) => {
                            const isOn = selected.has(c.student_id);
                            return (
                              <tr
                                key={c.student_id}
                                className={isOn ? "fuc-row-selected" : ""}
                                onClick={() => toggleOne(c.student_id)}
                              >
                                <td className="text-center">
                                  <input
                                    type="checkbox"
                                    className="form-check-input"
                                    checked={isOn}
                                    onChange={() => toggleOne(c.student_id)}
                                    onClick={(e) => e.stopPropagation()}
                                  />
                                </td>
                                <td className="text-muted-soft">{idx + 1}</td>
                                <td style={{ fontWeight: 600 }}>{c.admission_no}</td>
                                <td>{c.name}</td>
                                <td>
                                  <span className="badge" style={{ background: STATUS_COLOR[c.status] }}>
                                    {STATUS_TEXT[c.status] || c.status}
                                  </span>
                                </td>
                              </tr>
                            );
                          })}
                        </tbody>
                      </table>
                    </div>
                  )}
                </div>
              </div>
            </div>

            {/* ================= RIGHT (8 cols): PRINT BAR + PREVIEW (selected only) ================= */}
            <div className="col-lg-8">
              <div className="d-flex flex-wrap align-items-center gap-2 mb-3">
                <span className="text-muted-soft" style={{ fontSize: "var(--fs-sm)" }}>
                  {printCards.length} card{printCards.length !== 1 ? "s" : ""} to print
                  {printCards.length > 0 ? ` · ${pageCount} page${pageCount !== 1 ? "s" : ""}` : ""}
                </span>
                <button
                  type="button"
                  className="btn btn-success ms-auto"
                  onClick={() => window.print()}
                  disabled={printCards.length === 0}
                >
                  <i className="bi bi-printer me-2"></i>
                  Print {printCards.length > 0 ? `${printCards.length} selected` : "selected"} / Save as PDF
                </button>
              </div>

              {printCards.length === 0 ? (
                <div className="empty-state">
                  <i className="bi bi-credit-card"></i>
                  <h6>No learners selected</h6>
                  <p className="text-muted-soft">
                    Tick the learners who are in school today on the roster to preview and print their cards.
                  </p>
                </div>
              ) : (
                <div className="fuc-preview">
                  <CardSheet cards={printCards} meta={data} />
                </div>
              )}
            </div>
          </div>

          {/* Print-only copy, mounted straight on <body> so the app layout can't clip or paginate it wrongly */}
          {printCards.length > 0 &&
            createPortal(
              <div className="fuc-print-root">
                <CardSheet cards={printCards} meta={data} />
              </div>,
              document.body
            )}
        </>
      )}
    </div>
  );
}