import { useCallback, useEffect, useRef, useState } from "react";
import { studentsApi, studentRecordApi, financeApi, otherPaymentsApi } from "../services/api";
import {
  downloadReceiptPdf, printReceiptPdf, downloadFeeStatementPdf, downloadStudentReportCard,
} from "../utils/studentPdfs";

const kes = (n) => `KES ${Number(n || 0).toLocaleString("en-KE", { maximumFractionDigits: 2 })}`;
const fmtDate = (d) => (d ? new Date(d).toLocaleDateString("en-KE", { day: "2-digit", month: "short", year: "numeric" }) : "-");
const errText = (e, fallback) => e?.response?.data?.detail || fallback;
// Display only: "15 Jan 2009 (Age 16)"
const ageOf = (d) => {
  if (!d) return null;
  const b = new Date(d);
  if (Number.isNaN(b.getTime())) return null;
  const now = new Date();
  let a = now.getFullYear() - b.getFullYear();
  if (now.getMonth() < b.getMonth() || (now.getMonth() === b.getMonth() && now.getDate() < b.getDate())) a -= 1;
  return a >= 0 ? a : null;
};
const dobText = (d) => {
  if (!d) return "-";
  const a = ageOf(d);
  return a === null ? fmtDate(d) : `${fmtDate(d)} (Age ${a})`;
};


const TABS = [
  ["overview", "Personal Info", "bi-person"],
  ["fees", "Fee Statement", "bi-cash-coin"],
  ["receipts", "Payments & Receipts", "bi-receipt"],
  ["academics", "Marks", "bi-journal-check"],
];

const CSS = `
.sp-overlay{position:fixed;inset:0;z-index:2000;background:rgba(17,22,51,.5);backdrop-filter:blur(3px);
  display:flex;align-items:center;justify-content:center;padding:1rem}
.sp-card{width:100%;max-width:64rem;height:min(46rem,92vh);display:flex;flex-direction:column;overflow:hidden;
  background:var(--surface,#fff);color:var(--ink-900);border-radius:var(--radius-xl);
  box-shadow:var(--shadow-xl);border:1px solid var(--border-color)}

/* title bar (drag handle) */
.sp-drag{cursor:grab;touch-action:none;user-select:none}
.sp-drag:active{cursor:grabbing}
@media (max-width:700px){.sp-drag{cursor:default;touch-action:auto}}
.sp-top{flex:0 0 auto;display:flex;align-items:center;gap:.85rem;padding:1.1rem 1.3rem;
  border-bottom:1px solid var(--border-color)}
.sp-top__icon{font-size:1.7rem;color:var(--blue-600);line-height:1;flex-shrink:0}
.sp-top__text{flex:1;min-width:0}
.sp-top__title{margin:0;font-size:var(--fs-lg);font-weight:700;letter-spacing:-.01em;line-height:1.25}
.sp-top__sub{margin:.1rem 0 0;font-size:var(--fs-sm);color:var(--ink-500)}
.sp-close{width:2.1rem;height:2.1rem;border-radius:var(--radius-md);border:0;background:transparent;
  color:var(--ink-600);font-size:1rem;display:flex;align-items:center;justify-content:center;cursor:pointer;flex-shrink:0}
.sp-close:hover{background:var(--bg-app);color:var(--ink-900)}

/* two columns: profile card | tabs + content */
.sp-main{flex:1 1 auto;min-height:0;display:flex;gap:1.25rem;padding:1.1rem 1.3rem 1.3rem}

/* left profile card */
.sp-side{position:relative;flex:0 0 16rem;display:flex;flex-direction:column;align-items:stretch;
  background:var(--blue-50);border:1px solid var(--blue-100);border-radius:var(--radius-lg);
  padding:1.25rem 1.1rem;overflow-y:auto;text-align:center}
.sp-status{position:absolute;top:.8rem;right:.8rem;display:inline-flex;align-items:center;gap:.35rem;
  padding:.2rem .6rem;border-radius:var(--radius-md);font-weight:600;font-size:var(--fs-xs)}
.sp-status--on{background:var(--success-100);color:#15803d}
.sp-status--off{background:var(--danger-100);color:#c2272d}
.sp-dot{width:.45rem;height:.45rem;border-radius:50%;background:currentColor}
.sp-avatar-wrap{position:relative;align-self:center;margin:1.4rem 0 .8rem}
.sp-avatar{width:7rem;height:7rem;border-radius:50%;border:4px solid #fff;object-fit:cover;background:var(--blue-100);
  display:flex;align-items:center;justify-content:center;font-size:2rem;font-weight:700;color:var(--blue-600);
  box-shadow:var(--shadow-md)}
.sp-side__name{margin:0;font-size:var(--fs-xl);font-weight:700;letter-spacing:-.02em;line-height:1.2}
.sp-side__adm{margin-top:.15rem;color:var(--ink-600);font-size:var(--fs-base)}
.sp-side__list{margin:1rem 0 0;padding:.9rem 0 0;border-top:1px solid var(--blue-100);list-style:none;
  display:flex;flex-direction:column;gap:.7rem;text-align:left}
.sp-side__row{display:flex;gap:.65rem;align-items:flex-start;min-width:0}
.sp-side__row>i{font-size:1rem;color:var(--blue-600);width:1.2rem;text-align:center;margin-top:.1rem}
.sp-side__l{display:block;font-size:var(--fs-xs);color:var(--ink-500);line-height:1.2}
.sp-side__v{display:block;font-size:var(--fs-base);font-weight:500;overflow-wrap:anywhere;line-height:1.3}
.sp-side__actions{margin-top:1.1rem;display:flex;flex-direction:column;gap:.5rem}
.sp-btn{display:inline-flex;align-items:center;justify-content:center;gap:.45rem;border-radius:var(--radius-md);
  padding:.55rem 1rem;font-size:var(--fs-sm);font-weight:600;cursor:pointer;border:1px solid var(--border-color-strong);
  background:var(--surface);color:var(--ink-900)}
.sp-btn:hover{background:var(--bg-app)}
.sp-btn--primary{background:var(--blue-600);border-color:var(--blue-600);color:#fff;box-shadow:var(--shadow-xs)}
.sp-btn--primary:hover{background:var(--blue-700);border-color:var(--blue-700)}

/* right: tabs + body */
.sp-content{flex:1 1 auto;min-width:0;min-height:0;display:flex;flex-direction:column}
.sp-tabs{flex:0 0 auto;display:flex;gap:.2rem;border-bottom:1px solid var(--border-color);
  overflow-x:auto;scrollbar-width:none;background:var(--surface)}
.sp-tabs::-webkit-scrollbar{display:none}
.sp-tab{display:inline-flex;align-items:center;gap:.45rem;white-space:nowrap;background:none;border:0;
  padding:.6rem .85rem;font-size:var(--fs-sm);font-weight:600;color:var(--ink-500);
  border-bottom:2px solid transparent;margin-bottom:-1px;cursor:pointer}
.sp-tab i{font-size:.95rem}
.sp-tab:hover{color:var(--blue-600)}
.sp-tab.is-active{color:var(--blue-600);border-bottom-color:var(--blue-600)}

/* body = the only scrolling area */
.sp-body{flex:1 1 auto;min-height:0;overflow-y:auto;overscroll-behavior:contain;padding:1.1rem .25rem .25rem 0}

/* label / value list */
.sp-dl{display:grid;grid-template-columns:11rem minmax(0,1fr);gap:.7rem 1rem;margin:0;font-size:var(--fs-base)}
.sp-dl dt{color:var(--ink-500);font-weight:400}
.sp-dl dd{margin:0;color:var(--ink-900);font-weight:500;overflow-wrap:anywhere}
.sp-chip{display:inline-flex;align-items:center;padding:.2rem .6rem;border-radius:var(--radius-md);
  background:var(--blue-100);color:var(--blue-700);font-size:var(--fs-xs);font-weight:600}
.sp-pill{display:inline-flex;align-items:center;gap:.35rem;padding:.2rem .6rem;border-radius:var(--radius-md);
  font-weight:600;font-size:var(--fs-xs)}
.sp-pill--on{background:var(--success-100);color:#15803d}
.sp-pill--off{background:var(--danger-100);color:#c2272d}
.sp-section{margin:1.2rem 0 .7rem;padding-top:1.1rem;border-top:1px solid var(--border-color);
  font-size:var(--fs-md);font-weight:700;color:var(--ink-900)}
.sp-section:first-child{margin-top:0;padding-top:0;border-top:0}

/* data inside tabs: denser, so more rows fit without scrolling */
.sp-body .table{font-size:var(--fs-xs)}
.sp-body .table thead th{padding:.5rem .7rem;font-size:var(--fs-xs)}
.sp-body .table tbody td{padding:.45rem .7rem}
.sp-body .alert{font-size:var(--fs-xs);padding:.45rem .75rem}
.sp-body .form-label{font-size:var(--fs-xs)}
.sp-body .border.rounded{border-radius:var(--radius-md)!important;border-color:var(--border-color)!important}

@media (max-width:860px){
  .sp-side{flex-basis:14rem}
  .sp-dl{grid-template-columns:8.5rem minmax(0,1fr)}
}
@media (max-width:700px){
  .sp-overlay{padding:0}
  .sp-card{height:100dvh;max-width:none;border-radius:0;border:0}
  .sp-top{padding:.9rem 1rem}
  .sp-main{display:block;overflow-y:auto;padding:.9rem 1rem calc(1rem + var(--safe-bottom))}
  .sp-side{padding:1rem}
  .sp-content{display:block;margin-top:1rem}
  .sp-tabs{position:sticky;top:-.9rem;z-index:2}
  .sp-body{overflow:visible;padding:1rem 0 0}
  .sp-dl{grid-template-columns:1fr;gap:.1rem 0}
  .sp-dl dd{margin-bottom:.6rem}
}
`;

// dt/dd pair for .sp-dl
function Field({ label: l, children, value }) {
  return (
    <>
      <dt>{l}</dt>
      <dd>{children ?? value ?? "-"}</dd>
    </>
  );
}

function Stat({ title, value, tone }) {
  return (
    <div className="col-6 col-md-3">
      <div className="border rounded p-2 h-100">
        <div className="text-muted small">{title}</div>
        <div className={`fw-bold ${tone || ""}`}>{value}</div>
      </div>
    </div>
  );
}

function Empty({ text }) {
  return <p className="form-text-hint">{text}</p>;
}

/**
 * Props: show, studentId, onClose, onEdit(studentId) - optional.
 */
export default function StudentProfileModal({ show, studentId, onClose, onEdit }) {
  const [tab, setTab] = useState("overview");
  const [detail, setDetail] = useState(null);
  const [sections, setSections] = useState({});
  const [err, setErr] = useState("");
  const [busy, setBusy] = useState(""); // which document is being generated
  const [nextFee, setNextFee] = useState(""); // optional, shown on report cards

  // ---- drag to move (grab the title bar) ----
  const cardRef = useRef(null);
  const dragRef = useRef(null);
  const [pos, setPos] = useState({ x: 0, y: 0 });

  const onDragStart = (e) => {
    if (e.button !== undefined && e.button !== 0) return;
    if (e.target.closest("button, input, a")) return;
    if (window.innerWidth <= 700 || !cardRef.current) return; // full-screen on phones
    dragRef.current = { sx: e.clientX, sy: e.clientY, ox: pos.x, oy: pos.y, rect: cardRef.current.getBoundingClientRect() };
    e.currentTarget.setPointerCapture?.(e.pointerId);
  };
  const onDragMove = (e) => {
    const d = dragRef.current;
    if (!d) return;
    // keep the card inside the screen, with its top bar always reachable
    const dx = Math.min(Math.max(e.clientX - d.sx, -d.rect.left), window.innerWidth - d.rect.right);
    const dy = Math.min(Math.max(e.clientY - d.sy, -d.rect.top), window.innerHeight - 48 - d.rect.top);
    setPos({ x: d.ox + dx, y: d.oy + dy });
  };
  const onDragEnd = () => { dragRef.current = null; };
  const dragProps = {
    onPointerDown: onDragStart, onPointerMove: onDragMove,
    onPointerUp: onDragEnd, onPointerCancel: onDragEnd,
  };

  // Loads one section once; "receipts" shares the fees data.
  const dataKey = tab === "receipts" ? "fees" : tab;
  const loaded = useRef(new Set());
  const currentId = useRef(null);

  const fetchSection = useCallback(async (key) => {
    const id = currentId.current;
    if (loaded.current.has(key)) return;
    loaded.current.add(key);
    try {
      const { data } = await studentRecordApi[key](id);
      if (currentId.current === id) setSections((s) => ({ ...s, [key]: data }));
    } catch (e) {
      loaded.current.delete(key); // switching tabs retries
      if (currentId.current === id) setErr(errText(e, "Could not load this section."));
    }
  }, []);

  useEffect(() => {
    currentId.current = show ? studentId : null;
    loaded.current = new Set();
    setSections({}); setDetail(null); setErr(""); setBusy(""); setNextFee(""); setTab("overview"); setPos({ x: 0, y: 0 });
    if (!show) return;
    studentsApi.detail(studentId)
      .then(({ data }) => { if (currentId.current === studentId) setDetail(data); })
      .catch(() => setErr("Could not load student."));
  }, [show, studentId]);

  useEffect(() => {
    if (!show) return;
    setErr("");
    fetchSection(dataKey);
  }, [show, studentId, dataKey, fetchSection]);

  useEffect(() => {
    if (!show) return undefined;
    const onKey = (e) => { if (e.key === "Escape") onClose(); };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [show, onClose]);

  const data = sections[dataKey];
  const ov = sections.overview;
  const initials = (detail?.full_name || "").split(" ").filter(Boolean).slice(0, 2).map((n) => n[0]).join("");

  // Runs one PDF job at a time and shows any problem at the top of the window.
  const run = async (key, job) => {
    setBusy(key);
    setErr("");
    try {
      const warning = await job();
      if (warning) setErr(warning);
    } catch (e) {
      console.error("PDF failed:", e);
      setErr(errText(e, e?.message || "Could not create the PDF."));
    } finally {
      setBusy("");
    }
  };

  const pdfButton = (key, job, icon, text, style = "btn-outline-primary") => (
    <button type="button" className={`btn btn-sm ${style}`} disabled={!!busy} onClick={() => run(key, job)}>
      {busy === key
        ? <span className="spinner-border spinner-border-sm me-1"></span>
        : <i className={`bi ${icon} me-1`}></i>}
      {text}
    </button>
  );

  const loading = (
    <div className="text-center py-4"><span className="spinner-border spinner-border-sm me-2"></span>Loading...</div>
  );

  const renderOverview = () => {
    if (!detail) return loading;
    const g = detail.guardian;
    return (
      <>
        {ov && (
          <div className="row g-2 mb-3">
            <Stat title={ov.balance < 0 ? "Prepaid credit" : "Fee balance"} value={kes(Math.abs(ov.balance))}
              tone={ov.balance > 0 ? "text-danger" : "text-success"} />
            <Stat title="Portal login" value={ov.login_enabled ? "Enabled" : "Disabled"}
              tone={ov.login_enabled ? "text-success" : "text-danger"} />
          </div>
        )}

        <h3 className="sp-section">Personal Information</h3>
        <dl className="sp-dl">
          <Field label="Full name" value={detail.full_name} />
          <Field label="Admission number" value={detail.admission_no} />
          <Field label="Class" value={detail.current_classroom?.label || "Not enrolled"} />
          <Field label="Gender" value={detail.gender === "M" ? "Male" : "Female"} />
          <Field label="Date of birth" value={dobText(detail.date_of_birth)} />
          <Field label="Phone" value={detail.user.phone_number || "-"} />
          <Field label="Email" value={detail.user.email || "-"} />
          <Field label="Curriculum" value={detail.curriculum_type} />
          <Field label="Date admitted" value={fmtDate(detail.date_admitted)} />
          <Field label="National ID / Birth No" value={detail.user.national_id || "-"} />
          <Field label="UPI / NEMIS" value={detail.upi_number || "-"} />
          <Field label="Username" value={detail.user.username} />
        </dl>

        <h3 className="sp-section">Parent / Guardian</h3>
        {g ? (
          <dl className="sp-dl">
            <Field label="Name" value={g.name} />
            <Field label="Phone" value={g.phone_number || "-"} />
            <Field label="Relationship" value={g.relationship_display} />
            <Field label="Email" value={g.email || "-"} />
          </dl>
        ) : <Empty text="No guardian linked to this student." />}
      </>
    );
  };

  const renderFees = () => {
    const s = data.summary;
    return (
      <>
        <div className="d-flex justify-content-end mb-2">
          {detail && pdfButton("statement", () => downloadFeeStatementPdf({ student: detail, fees: data }),
            "bi-file-earmark-pdf", "Download fee statement")}
        </div>
        <div className="row g-2 mb-3">
          <Stat title="Brought forward (opening)" value={kes(s.opening_balance)} />
          <Stat title="Total charged" value={kes(s.total_charged)} />
          <Stat title="Total paid" value={kes(s.total_paid)} tone="text-success" />
          <Stat title={s.balance < 0 ? "Prepaid credit" : "Balance owing"} value={kes(Math.abs(s.balance))}
            tone={s.balance > 0 ? "text-danger" : "text-success"} />
        </div>
        {data.invoices.length === 0 ? <Empty text="No invoices yet." /> : (
          <div className="table-responsive">
            <table className="table table-sm">
              <thead><tr><th>Term</th><th>Class</th><th className="text-end">B/F</th><th className="text-end">Term fee</th>
                <th className="text-end">Due</th><th className="text-end">Paid</th><th className="text-end">Balance</th></tr></thead>
              <tbody>
                {data.invoices.map((i) => (
                  <tr key={i.id}>
                    <td>{i.term}</td><td>{i.classroom}</td>
                    <td className="text-end">{kes(i.brought_forward)}</td>
                    <td className="text-end">{kes(i.term_charge)}</td>
                    <td className="text-end">{kes(i.amount_due)}</td>
                    <td className="text-end">{kes(i.amount_paid)}</td>
                    <td className={`text-end fw-semibold ${i.balance > 0 ? "text-danger" : "text-success"}`}>{kes(i.balance)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </>
    );
  };

  const receiptButtons = (key, load) => {
    const get = async () => (await load()).data;
    return (
      <div className="d-flex gap-1 justify-content-end">
        {pdfButton(`dl-${key}`, async () => downloadReceiptPdf(await get()), "bi-download", "PDF")}
        {pdfButton(`pr-${key}`, async () => printReceiptPdf(await get()), "bi-printer", "Print", "btn-outline-secondary")}
      </div>
    );
  };

  const renderReceipts = () => (
    <>
      <h3 className="sp-section">Fee payments</h3>
      {data.payments.length === 0 ? <Empty text="No payments recorded." /> : (
        <div className="table-responsive">
          <table className="table table-sm">
            <thead><tr><th>Date</th><th>Receipt</th><th>Term</th><th>Method</th><th>Reference</th>
              <th className="text-end">Amount</th><th>Recorded by</th><th></th></tr></thead>
            <tbody>
              {data.payments.map((p) => (
                <tr key={p.id}>
                  <td>{fmtDate(p.paid_at)}</td><td className="cell-mono">{p.receipt_no || "-"}</td><td>{p.term}</td>
                  <td>{p.method}</td><td className="cell-mono">{p.reference || "-"}</td>
                  <td className="text-end">{kes(p.amount)}</td><td>{p.recorded_by}</td>
                  <td>{receiptButtons(`fee-${p.id}`, () => financeApi.paymentReceipt(p.id))}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}

      <h3 className="sp-section">Other payments (uniform, trips, etc.)</h3>
      {data.other_payments.length === 0 ? <Empty text="No other payments." /> : (
        <div className="table-responsive">
          <table className="table table-sm">
            <thead><tr><th>Date</th><th>Receipt</th><th>Items</th><th>Method</th>
              <th className="text-end">Amount</th><th></th></tr></thead>
            <tbody>
              {data.other_payments.map((p) => (
                <tr key={p.id}>
                  <td>{fmtDate(p.paid_at)}</td><td className="cell-mono">{p.receipt_no}</td><td>{p.items}</td>
                  <td>{p.method}</td><td className="text-end">{kes(p.amount)}</td>
                  <td>{receiptButtons(`other-${p.id}`, async () => {
                    const { data: r } = await otherPaymentsApi.receipt(p.id);
                    return { data: { ...r, kind: "OTHER" } };
                  })}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </>
  );

  // ---------------- ACADEMICS ----------------
  const renderAcademics = () => {
    if (data.years.length === 0) return <Empty text="No enrollment history." />;
    const fee = String(nextFee).trim() === "" || Number(nextFee) < 0 ? null : Number(nextFee);
    const card = (y, ex, single) => () => downloadStudentReportCard({
      classroomId: y.classroom_id, enrollmentId: y.enrollment_id,
      termId: ex.term_id, termNumber: ex.term_number,
      examId: single ? ex.exam_id : null, examName: ex.exam, nextFee: fee,
    });
    const feeInput = (
      <div className="d-flex justify-content-end align-items-center gap-2 mb-2">
        <label className="small text-muted mb-0" htmlFor="sp-next-fee">Next term fee on report card (optional)</label>
        <input id="sp-next-fee" type="number" min="0" className="form-control form-control-sm" style={{ width: 130 }}
          value={nextFee} onChange={(e) => setNextFee(e.target.value)} placeholder="KES" />
      </div>
    );
    const years = data.years.map((y) => (
      <div key={y.enrollment_id} className="mb-4">
        <div className="d-flex justify-content-between align-items-center border-bottom pb-1 mb-2">
          <h6 className="mb-0 fw-bold">{y.classroom} <span className="text-muted fw-normal">- {y.academic_year}</span></h6>
          <span className="badge badge-neutral">{y.status}{y.is_current ? " (current)" : ""}</span>
        </div>
        {y.exams.length === 0 ? <Empty text="No marks recorded for this year." /> : y.exams.map((ex) => (
          <div key={ex.exam_id} className="border rounded p-2 mb-2">
            <div className="d-flex flex-wrap justify-content-between gap-2 mb-1">
              <strong>{ex.exam} <span className="text-muted fw-normal">({ex.term})</span></strong>
              <span className="small">
                Avg <strong>{ex.average ?? "-"}%</strong> - Grade <strong>{ex.overall_grade ?? "-"}</strong>
                {ex.class_position ? <> - Class <strong>{ex.class_position}/{ex.class_size}</strong></> : null}
                {ex.grade_position ? <> - Overall <strong>{ex.grade_position}/{ex.grade_size}</strong></> : null}
                {!ex.is_published && <span className="badge badge-neutral ms-2">Unpublished</span>}
              </span>
            </div>
            <div className="d-flex flex-wrap justify-content-end gap-1 mb-1">
              {pdfButton(`exam-${y.enrollment_id}-${ex.exam_id}`, card(y, ex, true),
                "bi-file-earmark-pdf", "Exam report card", "btn-outline-secondary")}
              {pdfButton(`term-${y.enrollment_id}-${ex.exam_id}`, card(y, ex, false),
                "bi-file-earmark-pdf", "Term report card")}
            </div>
            <div className="table-responsive">
              <table className="table table-sm mb-0">
                <thead><tr><th>Subject</th><th className="text-end">Marks</th><th className="text-end">%</th><th>Grade</th><th>Remark</th></tr></thead>
                <tbody>
                  {ex.subjects.map((s) => (
                    <tr key={s.subject}>
                      <td>{s.subject}</td><td className="text-end">{s.marks}/{s.out_of}</td>
                      <td className="text-end">{s.percentage}</td><td>{s.grade}</td><td>{s.remark || "-"}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>
        ))}
      </div>
    ));
    return <>{feeInput}{years}</>;
  };

  const renderers = { fees: renderFees, receipts: renderReceipts, academics: renderAcademics };

  if (!show) return null; // after every hook, so hook order never changes

  const isActive = detail ? detail.is_active : true;
  const phone = detail?.user.phone_number || detail?.guardian?.phone_number;

  return (
    <div className="sp-overlay" onMouseDown={(e) => { if (e.target === e.currentTarget) onClose(); }}>
      <style>{CSS}</style>
      <div ref={cardRef} className="sp-card" role="dialog" aria-modal="true" aria-label="Student details"
        style={{ transform: `translate(${pos.x}px, ${pos.y}px)` }}>

        <div className="sp-top sp-drag" title="Drag to move" {...dragProps}>
          <i className="bi bi-mortarboard sp-top__icon" aria-hidden="true"></i>
          <div className="sp-top__text">
            <h2 className="sp-top__title">Student Details</h2>
            <p className="sp-top__sub">View complete information about this student</p>
          </div>
          <button className="sp-close" onClick={onClose} aria-label="Close"><i className="bi bi-x-lg"></i></button>
        </div>

        <div className="sp-main">
          <aside className="sp-side">
            <span className={`sp-status ${isActive ? "sp-status--on" : "sp-status--off"}`}>
              <span className="sp-dot"></span>{isActive ? "Active" : "Inactive"}
            </span>
            <div className="sp-avatar-wrap">
              <div className="sp-avatar">{initials || <i className="bi bi-person"></i>}</div>
            </div>
            <h3 className="sp-side__name">{detail?.full_name || "Loading..."}</h3>
            <div className="sp-side__adm">{detail?.admission_no || ""}</div>

            {detail && (
              <ul className="sp-side__list">
                {[
                  ["bi-mortarboard", "Class", detail.current_classroom?.label || "Not enrolled"],
                  ["bi-calendar-event", "Date of birth", dobText(detail.date_of_birth)],
                  ["bi-telephone", "Phone", phone || "-"],
                  ...(ov ? [["bi-cash-coin", "Fee balance", kes(ov.balance)]] : []),
                ].map(([icon, l, value]) => (
                  <li className="sp-side__row" key={l}>
                    <i className={`bi ${icon}`}></i>
                    <span><span className="sp-side__l">{l}</span><span className="sp-side__v">{value}</span></span>
                  </li>
                ))}
              </ul>
            )}

            {onEdit && (
              <div className="sp-side__actions">
                <button className="sp-btn sp-btn--primary" onClick={() => onEdit(studentId)}>
                  <i className="bi bi-pencil-square"></i>Edit Profile
                </button>
              </div>
            )}
          </aside>

          <section className="sp-content">
            <div className="sp-tabs" role="tablist">
              {TABS.map(([key, text, icon]) => (
                <button key={key} type="button" role="tab" aria-selected={tab === key}
                  className={`sp-tab ${tab === key ? "is-active" : ""}`} onClick={() => setTab(key)}>
                  <i className={`bi ${icon}`}></i>{text}
                </button>
              ))}
            </div>

            <div className="sp-body">
              {err && <div className="alert alert-danger py-2">{err}</div>}
              {tab === "overview" ? renderOverview() : data ? renderers[tab]() : err ? null : loading}
            </div>
          </section>
        </div>
      </div>
    </div>
  );
}