import { useEffect, useMemo, useState } from "react";
import jsPDF from "jspdf";
import autoTable from "jspdf-autotable";
import { financeApi, calendarApi, academicsApi } from "../../services/api";
import Breadcrumb from "../../components/Breadcrumb";
import logoImage from "../../assets/junda_high_logo.svg";

const currency = (value) => Number(value || 0).toLocaleString();

const emptyItem = () => ({ name: "", amount: "" });

// ---- Same school details used on the roster / report card PDFs ----
const SCHOOL_NAME = "JUNDA HIGH SCHOOL";
const SCHOOL_ADDRESS = "P.O BOX 87073-80100, MOMBASA   |   Email: jundahighschool83@gmail.com";
const SCHOOL_MOTTO = "STRIVE TO EXCELL"; // spelled as on the school's sample report card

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

export default function FinanceStructures() {
  const [structures, setStructures] = useState([]);
  const [gradeLevels, setGradeLevels] = useState([]);
  const [academicYears, setAcademicYears] = useState([]);
  const [terms, setTerms] = useState([]);

  const [message, setMessage] = useState(null);
  const [saving, setSaving] = useState(false);
  const [loading, setLoading] = useState(true);

  // ---- create form state ----
  const [form, setForm] = useState({ academic_year: "", grade_level: "", term: "" });
  const [items, setItems] = useState([emptyItem()]);

  // ---- list filters ----
  const [filters, setFilters] = useState({ term__academic_year: "", grade_level: "" });

  // ---- inline edit state (per fee structure) ----
  const [editingId, setEditingId] = useState(null);
  const [editItems, setEditItems] = useState([]);
  const [editSaving, setEditSaving] = useState(false);
  const [deletingId, setDeletingId] = useState(null);

  const loadStructures = async (params = {}) => {
    setLoading(true);
    try {
      const { data } = await financeApi.feeStructures(params);
      setStructures(data.results ?? data);
    } catch (error) {
      console.error("Failed to load structures:", error);
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    academicsApi.gradeLevels().then(({ data }) => setGradeLevels(data.results ?? data));
    calendarApi.academicYears().then(({ data }) => setAcademicYears(data.results ?? data));
    calendarApi.terms().then(({ data }) => setTerms(data.results ?? data));
    loadStructures();
  }, []);

  useEffect(() => {
    const params = {};
    if (filters.term__academic_year) params.term__academic_year = filters.term__academic_year;
    if (filters.grade_level) params.grade_level = filters.grade_level;
    loadStructures(params);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [filters]);

  const formTerms = useMemo(
    () => terms.filter((t) => !form.academic_year || String(t.academic_year) === String(form.academic_year)),
    [terms, form.academic_year]
  );

  const existingCombos = useMemo(
    () => new Set(structures.map((s) => `${s.grade_level}-${s.term}`)),
    [structures]
  );
  const isDuplicate = form.grade_level && form.term && existingCombos.has(`${form.grade_level}-${form.term}`);

  const total = items.reduce((sum, i) => sum + (Number(i.amount) || 0), 0);

  const updateItem = (idx, field, value) => {
    setItems((prev) => prev.map((item, i) => (i === idx ? { ...item, [field]: value } : item)));
  };
  const addItem = () => setItems((prev) => [...prev, emptyItem()]);
  const removeItem = (idx) => setItems((prev) => prev.filter((_, i) => i !== idx));

  const resetForm = () => {
    setForm({ academic_year: "", grade_level: "", term: "" });
    setItems([emptyItem()]);
  };

  const refreshList = () =>
    loadStructures({
      ...(filters.term__academic_year ? { term__academic_year: filters.term__academic_year } : {}),
      ...(filters.grade_level ? { grade_level: filters.grade_level } : {}),
    });

  const submit = async (e) => {
    e.preventDefault();
    setMessage(null);

    const cleanItems = items
      .filter((i) => i.name.trim() && i.amount !== "")
      .map((i) => ({ name: i.name.trim(), amount: Number(i.amount) }));

    if (!form.grade_level || !form.term) {
      setMessage({ type: "danger", text: "Select a grade and term." });
      return;
    }
    if (cleanItems.length === 0) {
      setMessage({ type: "danger", text: "Add at least one fee item." });
      return;
    }
    if (isDuplicate) {
      setMessage({ type: "danger", text: "A fee structure already exists for this grade and term." });
      return;
    }

    setSaving(true);
    try {
      await financeApi.createFeeStructure({
        grade_level: form.grade_level,
        term: form.term,
        total_amount: total,
        items: cleanItems,
      });
      setMessage({ type: "success", text: " Fee structure created successfully." });
      resetForm();
      refreshList();
    } catch (err) {
      const data = err.response?.data;
      const text =
        data?.non_field_errors?.[0] ||
        (typeof data === "object" ? JSON.stringify(data) : null) ||
        "Could not create fee structure — it may already exist for this grade and term.";
      setMessage({ type: "danger", text });
    } finally {
      setSaving(false);
    }
  };

  // ---- Inline edit (items + total) for an existing fee structure ----
  const startEdit = (structure) => {
    setMessage(null);
    setEditingId(structure.id);
    setEditItems(
      (structure.items || []).length > 0
        ? structure.items.map((i) => ({ name: i.name, amount: i.amount }))
        : [emptyItem()]
    );
  };

  const cancelEdit = () => {
    setEditingId(null);
    setEditItems([]);
  };

  const updateEditItem = (idx, field, value) => {
    setEditItems((prev) => prev.map((item, i) => (i === idx ? { ...item, [field]: value } : item)));
  };
  const addEditItem = () => setEditItems((prev) => [...prev, emptyItem()]);
  const removeEditItem = (idx) => setEditItems((prev) => prev.filter((_, i) => i !== idx));

  const editTotal = editItems.reduce((sum, i) => sum + (Number(i.amount) || 0), 0);

  const saveEdit = async (id) => {
    setMessage(null);
    const cleanItems = editItems
      .filter((i) => i.name.trim() && i.amount !== "")
      .map((i) => ({ name: i.name.trim(), amount: Number(i.amount) }));

    if (cleanItems.length === 0) {
      setMessage({ type: "danger", text: "Add at least one fee item." });
      return;
    }

    setEditSaving(true);
    try {
      await financeApi.updateFeeStructure(id, {
        total_amount: editTotal,
        items: cleanItems,
      });
      setMessage({ type: "success", text: " Fee structure updated successfully." });
      cancelEdit();
      refreshList();
    } catch (err) {
      const data = err.response?.data;
      const text =
        data?.non_field_errors?.[0] ||
        (typeof data === "object" ? JSON.stringify(data) : null) ||
        "Could not update fee structure.";
      setMessage({ type: "danger", text });
    } finally {
      setEditSaving(false);
    }
  };

  const deleteStructure = async (structure) => {
    const confirmed = window.confirm(
      `Delete the fee structure for ${structure.grade_level_name} — ${structure.term_label}? This cannot be undone.`
    );
    if (!confirmed) return;

    setMessage(null);
    setDeletingId(structure.id);
    try {
      await financeApi.deleteFeeStructure(structure.id);
      setMessage({ type: "success", text: " Fee structure deleted." });
      if (editingId === structure.id) cancelEdit();
      refreshList();
    } catch (err) {
      setMessage({ type: "danger", text: "Could not delete fee structure." });
    } finally {
      setDeletingId(null);
    }
  };

  // ---- Fee structure PDF: same header / footer as the class roster PDF ----
  const downloadPdf = async (structure) => {
    const doc = new jsPDF({ orientation: "portrait", unit: "mm", format: "a4" });
    const pageWidth = doc.internal.pageSize.getWidth();
    const pageHeight = doc.internal.pageSize.getHeight();
    const M = 12; // page margin
    const cw = pageWidth - M * 2; // content width
    const navy = [31, 56, 100];
    const grey = [242, 242, 242];
    const border = [166, 166, 166];
    const black = [0, 0, 0];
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

    // ---- Title ----
    doc.setFont("helvetica", "bold");
    doc.setFontSize(10.5);
    doc.setTextColor(...navy);
    doc.text("FEE STRUCTURE", pageWidth / 2, 41, { align: "center" });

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

    // ---- Info table (2 label/value pairs per row) ----
    const rowH = 7.5;
    const labelW = 32;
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
      ["Grade", structure.grade_level_name || "-"],
      ["Term", structure.term_label || "-"],
    ]);
    infoRow([
      ["Academic Year", structure.academic_year_label || "-"],
      ["Curriculum", structure.curriculum_display || structure.curriculum_type || "-"],
    ]);

    // ---- Fee items table ----
    const pdfItems = structure.items || [];
    const tableRows = pdfItems.map((it, i) => [String(i + 1), it.name || "-", currency(it.amount)]);
    const allRows = [...tableRows, ["", "TOTAL DUE", currency(structure.total_amount)]];

    autoTable(doc, {
      startY: infoY + 6,
      head: [["#", "Fee Item", "Amount (KES)"]],
      body: allRows,
      theme: "grid",
      styles: {
        overflow: "linebreak",
        valign: "middle",
      },
      headStyles: {
        fillColor: navy,
        textColor: [255, 255, 255],
        fontStyle: "bold",
        fontSize: 8.5,
        cellPadding: 2,
        halign: "left",
        lineColor: navy,
      },
      bodyStyles: {
        fontSize: 9,
        textColor: [51, 65, 85],
        cellPadding: 2.2,
        lineWidth: 0.1,
        lineColor: [226, 232, 240],
      },
      alternateRowStyles: { fillColor: grey },
      columnStyles: {
        0: { cellWidth: 12, halign: "center" },
        1: { cellWidth: "auto", halign: "left" },
        2: { cellWidth: 42, halign: "right" },
      },
      // bottom margin keeps table rows clear of the footer on every page
      margin: { top: 14, left: M, right: M, bottom: 22 },
      didParseCell: (data) => {
        if (data.section !== "body") return;
        if (data.row.index === allRows.length - 1) {
          data.cell.styles.fontStyle = "bold";
          data.cell.styles.fillColor = [225, 231, 241];
          data.cell.styles.textColor = navy;
          data.cell.styles.fontSize = 10;
        }
      },
    });

    // ---- Signature / stamp blocks: Finance Officer + Principal ----
    let finalY = doc.lastAutoTable.finalY + 14;
    if (finalY > pageHeight - 36) {
      doc.addPage();
      finalY = 24;
    }

    doc.setDrawColor(...black);
    doc.setLineWidth(0.25);

    // Finance Officer (left)
    doc.setFont("helvetica", "bold");
    doc.setFontSize(9);
    doc.setTextColor(...black);
    doc.text("Finance Officer's Signature:", M, finalY);
    doc.line(M, finalY + 10, 90, finalY + 10);
    doc.setFont("helvetica", "normal");
    doc.setFontSize(7.5);
    doc.setTextColor(100, 100, 100);
    doc.text("Sign & Official Stamp", M, finalY + 14);

    // Principal (right)
    doc.setFont("helvetica", "bold");
    doc.setFontSize(9);
    doc.setTextColor(...black);
    doc.text("Principal's Signature:", pageWidth - 90, finalY);
    doc.line(pageWidth - 90, finalY + 10, pageWidth - M, finalY + 10);
    doc.setFont("helvetica", "normal");
    doc.setFontSize(7.5);
    doc.setTextColor(100, 100, 100);
    doc.text("Sign & Official Stamp", pageWidth - 90, finalY + 14);

    // ---- FOOTER on every page (same as the roster / report card) ----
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
        "This fee structure is valid for the grade and term shown above. Please retain a copy for your records. Duplication or unauthorized printing is prohibited.",
        M,
        footerLineY + 7.5
      );
    }

    doc.save(
      `FeeStructure_${(structure.grade_level_name || "grade").replace(/\s+/g, "_")}_${(structure.term_label || "term").replace(/\s+/g, "_")}.pdf`
    );
  };

  const clearFilters = () => {
    setFilters({ term__academic_year: "", grade_level: "" });
  };

  const hasActiveFilters = filters.term__academic_year || filters.grade_level;

  return (
    <div>
      {/* Breadcrumb */}
      <Breadcrumb items={[
        { label: "Dashboard", href: "/finance" },
        { label: "Fee Structures", href: "/finance/structures" },
        { label: "All Structures", href: "#" },
      ]} />

      {/* Page Header */}
      <div className="page-header">
        <div>
          <h1 className="page-title">Fee Structures</h1>
          <p className="page-subtitle">
            Create a fee structure once per grade and term. Each is downloadable as a PDF to hand out to students.
          </p>
        </div>
        <span className="badge badge-neutral" style={{ fontSize: "0.85rem", padding: "0.4rem 0.8rem" }}>
          <i className="bi bi-cash-stack me-1"></i>
          {structures.length} structure{structures.length !== 1 ? "s" : ""}
        </span>
      </div>

      {/* Messages */}
      {message && (
        <div className={`alert alert-${message.type} alert-dismissible fade show`} role="alert">
          {message.text}
          <button type="button" className="btn-close" onClick={() => setMessage(null)}></button>
        </div>
      )}

      {/* Create Form */}
      <div className="card p-4 mb-4">
        <h6 className="mb-3" style={{ fontWeight: 700, color: "var(--ink-900)" }}>
          <i className="bi bi-plus-circle me-2" style={{ color: "var(--blue-700)" }}></i>
          New Fee Structure
        </h6>
        <form onSubmit={submit}>
          <div className="row g-3 mb-3">
            <div className="col-md-4">
              <label className="form-label">
                <i className="bi bi-calendar3 me-1" style={{ color: "var(--blue-700)" }}></i>
                Academic Year
              </label>
              <select
                className="form-select"
                value={form.academic_year}
                onChange={(e) => setForm({ ...form, academic_year: e.target.value, term: "" })}
              >
                <option value="">Select...</option>
                {academicYears.map((y) => (
                  <option key={y.id} value={y.id}>
                    {y.year}
                  </option>
                ))}
              </select>
            </div>
            <div className="col-md-4">
              <label className="form-label">
                <i className="bi bi-book me-1" style={{ color: "var(--blue-700)" }}></i>
                Grade
              </label>
              <select
                className="form-select"
                required
                value={form.grade_level}
                onChange={(e) => setForm({ ...form, grade_level: e.target.value })}
              >
                <option value="">Select...</option>
                {gradeLevels.map((g) => (
                  <option key={g.id} value={g.id}>
                    {g.name}
                  </option>
                ))}
              </select>
            </div>
            <div className="col-md-4">
              <label className="form-label">
                <i className="bi bi-clock me-1" style={{ color: "var(--blue-700)" }}></i>
                Term
              </label>
              <select
                className="form-select"
                required
                value={form.term}
                onChange={(e) => setForm({ ...form, term: e.target.value })}
                disabled={!form.academic_year}
              >
                <option value="">{form.academic_year ? "Select..." : "Choose academic year first"}</option>
                {formTerms.map((t) => (
                  <option key={t.id} value={t.id}>
                    Term {t.term_number}
                  </option>
                ))}
              </select>
            </div>
          </div>

          {isDuplicate && (
            <div className="alert alert-warning py-2 mb-3">
              <i className="bi bi-exclamation-triangle me-2"></i>
              A fee structure already exists for this grade and term. Edit or delete the existing one instead of
              creating a duplicate.
            </div>
          )}

          <label className="form-label" style={{ fontWeight: 600 }}>
            <i className="bi bi-list-ul me-1" style={{ color: "var(--blue-700)" }}></i>
            Fee Items
          </label>
          {items.map((item, idx) => (
            <div className="row g-2 mb-2" key={idx}>
              <div className="col-md-6">
                <input
                  className="form-control"
                  placeholder="e.g. Tuition, Boarding, Activity fee"
                  value={item.name}
                  onChange={(e) => updateItem(idx, "name", e.target.value)}
                />
              </div>
              <div className="col-md-4">
                <input
                  type="number"
                  className="form-control"
                  placeholder="Amount (KES)"
                  value={item.amount}
                  onChange={(e) => updateItem(idx, "amount", e.target.value)}
                />
              </div>
              <div className="col-md-2">
                <button
                  type="button"
                  className="btn btn-outline-danger w-100"
                  onClick={() => removeItem(idx)}
                  disabled={items.length === 1}
                >
                  <i className="bi bi-trash"></i>
                </button>
              </div>
            </div>
          ))}
          <button type="button" className="btn btn-outline-secondary btn-sm mb-3" onClick={addItem}>
            <i className="bi bi-plus-lg me-1"></i> Add Item
          </button>

          <div className="d-flex justify-content-between align-items-center border-top pt-3">
            <div>
              <span className="text-muted">Total: </span>
              <span className="fw-bold fs-5" style={{ color: "var(--blue-700)" }}>
                KES {currency(total)}
              </span>
            </div>
            <button className="btn btn-primary" disabled={saving || isDuplicate}>
              {saving ? "Saving..." : "Create Fee Structure"}
            </button>
          </div>
        </form>
      </div>

      {/* Filters */}
      <div className="card p-4 mb-4">
        <h6 className="mb-3" style={{ fontWeight: 700, color: "var(--ink-900)" }}>
          <i className="bi bi-funnel me-2" style={{ color: "var(--blue-700)" }}></i>
          Filter Fee Structures
        </h6>
        <div className="row g-3 align-items-end">
          <div className="col-md-4">
            <label className="form-label">Academic Year</label>
            <select
              className="form-select"
              value={filters.term__academic_year}
              onChange={(e) => setFilters({ ...filters, term__academic_year: e.target.value })}
            >
              <option value="">All</option>
              {academicYears.map((y) => (
                <option key={y.id} value={y.id}>
                  {y.year}
                </option>
              ))}
            </select>
          </div>
          <div className="col-md-4">
            <label className="form-label">Grade</label>
            <select
              className="form-select"
              value={filters.grade_level}
              onChange={(e) => setFilters({ ...filters, grade_level: e.target.value })}
            >
              <option value="">All</option>
              {gradeLevels.map((g) => (
                <option key={g.id} value={g.id}>
                  {g.name}
                </option>
              ))}
            </select>
          </div>
          <div className="col-md-4">
            <button
              className="btn btn-outline-secondary w-100"
              type="button"
              onClick={clearFilters}
            >
              <i className="bi bi-arrow-counterclockwise me-1"></i>
              Clear Filters
            </button>
          </div>
        </div>

        {hasActiveFilters && (
          <div className="d-flex flex-wrap gap-1 mt-3">
            {filters.term__academic_year && (
              <span className="filter-chip">
                Year: {academicYears.find(y => String(y.id) === String(filters.term__academic_year))?.year}
                <button onClick={() => setFilters({ ...filters, term__academic_year: "" })}><i className="bi bi-x"></i></button>
              </span>
            )}
            {filters.grade_level && (
              <span className="filter-chip">
                Grade: {gradeLevels.find(g => String(g.id) === String(filters.grade_level))?.name}
                <button onClick={() => setFilters({ ...filters, grade_level: "" })}><i className="bi bi-x"></i></button>
              </span>
            )}
          </div>
        )}
      </div>

      {/* Fee Structures Cards Grid */}
      {loading ? (
        <div className="row g-4">
          {[1, 2, 3].map((i) => (
            <div className="col-12 col-md-6 col-lg-4" key={i}>
              <div className="card">
                <div className="card-body">
                  <div className="skeleton skeleton-text" style={{ width: "60%", height: "24px", marginBottom: "0.5rem" }}></div>
                  <div className="skeleton skeleton-text" style={{ width: "40%", height: "16px", marginBottom: "1rem" }}></div>
                  <div className="skeleton skeleton-text" style={{ width: "100%", height: "60px", marginBottom: "0.5rem" }}></div>
                  <div className="skeleton skeleton-text" style={{ width: "50%", height: "20px" }}></div>
                </div>
              </div>
            </div>
          ))}
        </div>
      ) : structures.length === 0 ? (
        <div className="empty-state">
          <i className="bi bi-cash-stack"></i>
          <h6>No fee structures found</h6>
          <p className="text-muted-soft">
            {hasActiveFilters
              ? "No fee structures match your filters. Try adjusting your search criteria."
              : "Create your first fee structure using the form above."}
          </p>
        </div>
      ) : (
        <div className="row g-4">
          {structures.map((f) => {
            const isEditing = editingId === f.id;
            return (
              <div className="col-12 col-md-6 col-lg-4" key={f.id}>
                <div className="card h-100">
                  <div className="card-body">
                    <div style={{ display: "flex", justifyContent: "space-between", alignItems: "flex-start", marginBottom: "0.5rem" }}>
                      <h6 style={{ fontWeight: 700, color: "var(--ink-900)", margin: 0 }}>
                        {f.grade_level_name}
                      </h6>
                      <span className="badge badge-blue">
                        <i className="bi bi-clock me-1"></i>
                        {f.term_label}
                      </span>
                    </div>

                    <div style={{ marginBottom: "1rem", display: "flex", gap: "0.4rem", flexWrap: "wrap" }}>
                      <span className="badge badge-neutral">
                        <i className="bi bi-calendar3 me-1"></i>
                        {f.academic_year_label || "Academic Year"}
                      </span>
                      {f.curriculum_display && (
                        <span className="badge badge-neutral">
                          <i className="bi bi-mortarboard me-1"></i>
                          {f.curriculum_display}
                        </span>
                      )}
                    </div>

                    {isEditing ? (
                      <div style={{
                        background: "var(--bg-app)",
                        borderRadius: "var(--radius-md)",
                        padding: "0.75rem",
                        marginBottom: "1rem"
                      }}>
                        <div style={{ fontSize: "var(--fs-xs)", color: "var(--ink-400)", marginBottom: "0.5rem" }}>
                          <i className="bi bi-pencil-square me-1"></i> Editing Fee Items
                        </div>
                        {editItems.map((item, idx) => (
                          <div className="row g-2 mb-2" key={idx}>
                            <div className="col-6">
                              <input
                                className="form-control form-control-sm"
                                placeholder="Item name"
                                value={item.name}
                                onChange={(e) => updateEditItem(idx, "name", e.target.value)}
                              />
                            </div>
                            <div className="col-4">
                              <input
                                type="number"
                                className="form-control form-control-sm"
                                placeholder="Amount"
                                value={item.amount}
                                onChange={(e) => updateEditItem(idx, "amount", e.target.value)}
                              />
                            </div>
                            <div className="col-2">
                              <button
                                type="button"
                                className="btn btn-outline-danger btn-sm w-100"
                                onClick={() => removeEditItem(idx)}
                                disabled={editItems.length === 1}
                              >
                                <i className="bi bi-trash"></i>
                              </button>
                            </div>
                          </div>
                        ))}
                        <button
                          type="button"
                          className="btn btn-outline-secondary btn-sm mb-2"
                          onClick={addEditItem}
                        >
                          <i className="bi bi-plus-lg me-1"></i> Add Item
                        </button>
                        <div className="d-flex justify-content-between align-items-center border-top pt-2">
                          <span className="text-muted" style={{ fontSize: "var(--fs-sm)" }}>Total:</span>
                          <span className="fw-bold" style={{ color: "var(--blue-700)" }}>
                            KES {currency(editTotal)}
                          </span>
                        </div>
                      </div>
                    ) : (
                      <div style={{
                        background: "var(--bg-app)",
                        borderRadius: "var(--radius-md)",
                        padding: "0.75rem",
                        marginBottom: "1rem"
                      }}>
                        <div style={{ fontSize: "var(--fs-xs)", color: "var(--ink-400)", marginBottom: "0.3rem" }}>
                          <i className="bi bi-list-ul me-1"></i> Breakdown
                        </div>
                        {(f.items || []).length > 0 ? (
                          (f.items || []).map((item, idx) => (
                            <div key={idx} style={{
                              display: "flex",
                              justifyContent: "space-between",
                              fontSize: "var(--fs-sm)",
                              padding: "0.2rem 0",
                              borderBottom: idx < (f.items || []).length - 1 ? "1px dashed var(--border-color)" : "none"
                            }}>
                              <span style={{ color: "var(--ink-700)" }}>{item.name}</span>
                              <span style={{ fontWeight: 600, color: "var(--ink-900)" }}>
                                KES {currency(item.amount)}
                              </span>
                            </div>
                          ))
                        ) : (
                          <span className="text-muted-soft" style={{ fontSize: "var(--fs-sm)" }}>No items</span>
                        )}
                      </div>
                    )}

                    {!isEditing && (
                      <div style={{
                        display: "flex",
                        justifyContent: "space-between",
                        alignItems: "center",
                        paddingTop: "0.75rem",
                        borderTop: "2px solid var(--border-color)"
                      }}>
                        <span style={{ fontWeight: 600, color: "var(--ink-700)" }}>Total Due</span>
                        <span style={{
                          fontWeight: 700,
                          fontSize: "1.1rem",
                          color: "var(--blue-700)"
                        }}>
                          KES {currency(f.total_amount)}
                        </span>
                      </div>
                    )}
                  </div>
                  <div className="card-footer" style={{
                    background: "transparent",
                    borderTop: "1px solid var(--border-color)",
                    padding: "0.75rem 1.25rem",
                    display: "flex",
                    flexWrap: "wrap",
                    gap: "0.5rem"
                  }}>
                    {isEditing ? (
                      <>
                        <button
                          className="btn btn-sm btn-primary flex-fill"
                          onClick={() => saveEdit(f.id)}
                          disabled={editSaving}
                        >
                          <i className="bi bi-check-lg me-1"></i>
                          {editSaving ? "Saving..." : "Save"}
                        </button>
                        <button
                          className="btn btn-sm btn-outline-secondary flex-fill"
                          onClick={cancelEdit}
                          disabled={editSaving}
                        >
                          <i className="bi bi-x-lg me-1"></i> Cancel
                        </button>
                      </>
                    ) : (
                      <>
                        <button className="btn btn-sm btn-primary flex-fill" onClick={() => downloadPdf(f)}>
                          <i className="bi bi-download me-1"></i> PDF
                        </button>
                        <button
                          className="btn btn-sm btn-outline-secondary flex-fill"
                          onClick={() => startEdit(f)}
                        >
                          <i className="bi bi-pencil me-1"></i> Edit
                        </button>
                        <button
                          className="btn btn-sm btn-outline-danger flex-fill"
                          onClick={() => deleteStructure(f)}
                          disabled={deletingId === f.id}
                        >
                          <i className="bi bi-trash me-1"></i>
                          {deletingId === f.id ? "Deleting..." : "Delete"}
                        </button>
                      </>
                    )}
                  </div>
                </div>
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
}