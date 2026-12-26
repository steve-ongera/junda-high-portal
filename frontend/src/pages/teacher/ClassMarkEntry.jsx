//src/pages/teacher/classmarkentry.jsx
import { useEffect, useMemo, useRef, useState } from "react";
import { academicsApi, calendarApi, examsApi, teacherApi } from "../../services/api";
import Breadcrumb from "../../components/Breadcrumb";
import PaperSetup from "../../components/PaperSetup";

const list = (r) => r.data.results ?? r.data;
const cellKey = (enrollmentId, subjectId, paperId) => `${enrollmentId}:${subjectId}:${paperId ?? "single"}`;
const isAbsent = (v) => /^a(bs)?$/i.test((v ?? "").trim());

const line = "1px solid var(--border-color)";
const cell = { borderBottom: line, borderRight: line, padding: "0.4rem 0.6rem", fontSize: "var(--fs-xs)" };
const head = { ...cell, background: "var(--blue-50)", color: "var(--blue-800)", textAlign: "center", fontWeight: 700 };
// frozen columns: [left offset, width]
const stick = [[0, 40], [40, 90], [130, 200]].map(([left, minWidth]) => ({ position: "sticky", left, minWidth }));

export default function ClassMarkEntry() {
  const [years, setYears] = useState([]);
  const [myClasses, setMyClasses] = useState([]);
  const [terms, setTerms] = useState([]);
  const [exams, setExams] = useState([]);

  const [yearId, setYearId] = useState("");
  const [classroomId, setClassroomId] = useState("");
  const [termId, setTermId] = useState("");
  const [examId, setExamId] = useState("");

  const [sheet, setSheet] = useState(null);
  const [values, setValues] = useState({});
  const [original, setOriginal] = useState({});
  const [loading, setLoading] = useState(false);
  const [saving, setSaving] = useState(false);
  const [msg, setMsg] = useState(null);
  const [rowErrors, setRowErrors] = useState({});
  const inputRefs = useRef({});

  useEffect(() => {
    (async () => {
      try {
        const [y, c] = await Promise.all([calendarApi.academicYears(), teacherApi.myClassTeacherClassrooms()]);
        const yl = list(y);
        setYears(yl);
        setMyClasses(list(c));
        const cur = yl.find((a) => a.is_current) || yl[0];
        if (cur) setYearId(String(cur.id));
      } catch {
        setMsg({ type: "danger", text: "Could not load your classes." });
      }
    })();
  }, []);

  const classesForYear = useMemo(
    () => myClasses.filter((c) => String(c.academic_year) === String(yearId)),
    [myClasses, yearId]
  );
  const classroom = myClasses.find((c) => String(c.id) === String(classroomId));

  useEffect(() => {
    setClassroomId("");
    setTermId("");
    setExamId("");
    setSheet(null);
    if (!yearId) return;
    calendarApi.terms({ academic_year: yearId }).then((r) => {
      const tl = list(r);
      setTerms(tl);
      const cur = tl.find((t) => t.is_current);
      if (cur) setTermId(String(cur.id));
    });
  }, [yearId]);

  useEffect(() => {
    setExamId("");
    setSheet(null);
    if (!termId || !classroom) {
      setExams([]);
      return;
    }
    examsApi
      .exams({ term: termId, grade_level: classroom.grade_level, page_size: 100 })
      .then((r) => setExams(list(r)))
      .catch(() => setExams([]));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [termId, classroomId]);

  // only the papers that were sat
  const columns = useMemo(
    () =>
      (sheet?.subjects ?? []).flatMap((s) =>
        s.columns.map((c) => ({
          subject_id: s.subject_id,
          subject_name: s.subject_name,
          paper_id: c.paper_id,
          label: c.label,
          max: c.max_marks,
        }))
      ),
    [sheet]
  );

  const dirtyKeys = useMemo(
    () => Object.keys(values).filter((k) => (values[k] ?? "") !== (original[k] ?? "")),
    [values, original]
  );

  const isInvalid = (raw, max) => {
    const v = (raw ?? "").trim();
    if (!v || isAbsent(v)) return false;
    const n = Number(v);
    return Number.isNaN(n) || n < 0 || n > max;
  };

  const invalidCount = (sheet?.students ?? []).reduce(
    (n, s) =>
      n + columns.filter((c) => isInvalid(values[cellKey(s.enrollment_id, c.subject_id, c.paper_id)], c.max)).length,
    0
  );

  const load = async () => {
    if (dirtyKeys.length && !window.confirm("You have unsaved marks. Discard them and reload?")) return;
    setLoading(true);
    setMsg(null);
    setRowErrors({});
    try {
      const { data } = await academicsApi.examSpreadsheet(classroomId, examId);
      const init = {};
      Object.entries(data.marks || {}).forEach(([k, m]) => {
        init[k] = m.is_absent ? "A" : m.marks_obtained == null ? "" : String(m.marks_obtained);
      });
      setSheet({
        ...data,
        all: data.subjects,
        subjects: data.subjects.map((s) => ({ ...s, columns: s.columns.filter((c) => c.is_sat !== false) })),
      });
      setValues(init);
      setOriginal(init);
    } catch (e) {
      setSheet(null);
      setMsg({ type: "danger", text: e.response?.data?.detail || "Could not load the mark sheet." });
    } finally {
      setLoading(false);
    }
  };

  const seedRandom = () => {
    setValues((prev) => {
      const next = { ...prev };
      sheet.students.forEach((s) =>
        columns.forEach((c) => {
          const k = cellKey(s.enrollment_id, c.subject_id, c.paper_id);
          if (!(next[k] ?? "").trim()) next[k] = String(Math.round(c.max * (0.4 + Math.random() * 0.6)));
        })
      );
      return next;
    });
  };

  const focusCell = (r, c) => inputRefs.current[`${r}-${c}`]?.focus();

  const onKeyDown = (e, r, c) => {
    const { selectionStart, value } = e.target;
    let target = null;
    if (e.key === "Enter" || e.key === "ArrowDown") target = [r + 1, c];
    else if (e.key === "ArrowUp") target = [r - 1, c];
    else if (e.key === "ArrowRight" && selectionStart === value.length) target = [r, c + 1];
    else if (e.key === "ArrowLeft" && selectionStart === 0) target = [r, c - 1];
    if (target) {
      e.preventDefault();
      focusCell(...target);
    }
  };

  const onPaste = (e, r, c) => {
    const text = e.clipboardData.getData("text");
    if (!text.includes("\t") && !text.includes("\n")) return;
    e.preventDefault();
    const rows = text.replace(/\r/g, "").replace(/\n$/, "").split("\n").map((l) => l.split("\t"));
    setValues((prev) => {
      const next = { ...prev };
      rows.forEach((cells, ri) => {
        const student = sheet.students[r + ri];
        if (!student) return;
        cells.forEach((val, ci) => {
          const col = columns[c + ci];
          if (col) next[cellKey(student.enrollment_id, col.subject_id, col.paper_id)] = val.trim();
        });
      });
      return next;
    });
  };

  const rowStats = (enrollmentId) => {
    let total = 0;
    let max = 0;
    columns.forEach((c) => {
      const v = (values[cellKey(enrollmentId, c.subject_id, c.paper_id)] ?? "").trim();
      if (!v || Number.isNaN(Number(v))) return;
      total += Number(v);
      max += c.max;
    });
    return { total, pct: max ? (total / max) * 100 : null };
  };

  const save = async () => {
    if (invalidCount) {
      setMsg({ type: "danger", text: `Fix ${invalidCount} invalid cell(s) shown in red first.` });
      return;
    }
    const entries = [];
    const savedKeys = [];
    dirtyKeys.forEach((k) => {
      const v = (values[k] ?? "").trim();
      if (!v) return;
      const [enrollmentId, subjectId, paper] = k.split(":");
      const col = columns.find((c) => `${c.subject_id}:${c.paper_id ?? "single"}` === `${subjectId}:${paper}`);
      if (!col) return;
      savedKeys.push(k);
      entries.push({
        enrollment_id: Number(enrollmentId),
        subject_id: col.subject_id,
        paper_id: col.paper_id,
        max_marks: col.max,
        marks_obtained: isAbsent(v) ? null : Number(v),
        is_absent: isAbsent(v),
      });
    });
    if (!entries.length) {
      setMsg({ type: "primary", text: "Nothing new to save." });
      return;
    }

    setSaving(true);
    setMsg(null);
    try {
      const { data } = await academicsApi.saveExamSpreadsheet(classroomId, { exam_id: Number(examId), entries });
      const errs = data.errors || [];
      const failed = Object.fromEntries(errs.map((x) => [`${x.enrollment_id}:${x.subject_id}`, x.error]));
      setRowErrors(failed);
      setOriginal((prev) => {
        const next = { ...prev };
        savedKeys.forEach((k) => {
          const [e, s] = k.split(":");
          if (!failed[`${e}:${s}`]) next[k] = values[k];
        });
        return next;
      });
      setMsg(
        errs.length
          ? { type: "danger", text: `${data.saved.length} saved, ${errs.length} failed (see highlighted cells).` }
          : { type: "success", text: `${data.saved.length} mark(s) saved.` }
      );
    } catch (e) {
      setMsg({ type: "danger", text: e.response?.data?.detail || "Save failed." });
    } finally {
      setSaving(false);
    }
  };

  const picker = (label, value, onChange, options, placeholder, disabled) => (
    <div className="col-sm-6 col-lg">
      <label className="form-label">{label}</label>
      <select className="form-select" value={value} disabled={disabled} onChange={(e) => onChange(e.target.value)}>
        <option value="">{placeholder}</option>
        {options.map(([id, text]) => <option key={id} value={id}>{text}</option>)}
      </select>
    </div>
  );

  const saveButton = (
    <button className="btn btn-success" onClick={save} disabled={saving || !dirtyKeys.length}>
      <i className="bi bi-check2 me-1"></i>
      {saving ? "Saving..." : "Save Marks"}
    </button>
  );

  return (
    <div>
      <Breadcrumb items={[{ label: "Dashboard", href: "/teacher" }, { label: "Exams", href: "/teacher/exams" }]} />

      <div className="page-header">
        <div>
          <h1 className="page-title">Class Teacher Marks Entry</h1>
          <p className="page-subtitle">
            Enter marks for every subject for your class. Type <strong>A</strong> for absent, or paste a block
            straight from Excel.
          </p>
        </div>
      </div>

      <div className="table-wrap mb-3 p-3">
        <div className="row g-3 align-items-end">
          {picker("Academic Year", yearId, setYearId,
            years.map((y) => [y.id, `${y.year}${y.is_current ? " (current)" : ""}`]), "Select year")}
          {picker("My Class", classroomId, setClassroomId,
            classesForYear.map((c) => [c.id, `${c.grade_level_name} ${c.stream_name}`]),
            classesForYear.length ? "Select class" : "No class assigned this year", !yearId)}
          {picker("Term", termId, setTermId,
            terms.map((t) => [t.id, `Term ${t.term_number}`]), "Select term", !yearId)}
          {picker("Exam", examId, (v) => { setExamId(v); setSheet(null); },
            exams.map((x) => [x.id, `${x.name} — ${x.exam_type_name}`]),
            exams.length || !termId || !classroomId ? "Select exam" : "No exams scheduled", !termId || !classroomId)}
          <div className="col-sm-6 col-lg-auto">
            <button className="btn btn-primary w-100" onClick={load} disabled={!classroomId || !examId || loading}>
              {loading ? "Loading..." : "Load Students"}
            </button>
          </div>
        </div>
      </div>

      {msg && (
        <div className={`alert alert-${msg.type} alert-dismissible fade show`} role="status">
          {msg.text}
          <button type="button" className="btn-close" onClick={() => setMsg(null)}></button>
        </div>
      )}

      {sheet && (
        <div className="table-wrap">
          <div className="table-wrap__header">
            <div>
              <strong>{sheet.classroom} · {sheet.exam}</strong>
              <div style={{ fontSize: "var(--fs-xs)", color: "var(--ink-400)" }}>
                {sheet.students.length} students · {columns.length} columns
                {dirtyKeys.length > 0 && ` · ${dirtyKeys.length} unsaved`}
                {invalidCount > 0 && ` · ${invalidCount} invalid`}
              </div>
            </div>
            <div className="d-flex gap-2">
              {import.meta.env.DEV && (
                <button className="btn btn-outline-secondary" onClick={seedRandom}>Seed Random (DEV)</button>
              )}
              {saveButton}
            </div>
          </div>

          <PaperSetup classroomId={classroomId} examId={examId} subjects={sheet.all} onSaved={load}
            disabled={dirtyKeys.length > 0} />

          <div style={{ maxHeight: "70vh", overflow: "auto" }}>
            <table className="table mb-0"
              style={{ borderCollapse: "separate", borderSpacing: 0, width: "max-content", minWidth: "100%" }}>
              <thead style={{ position: "sticky", top: 0, zIndex: 20 }}>
                <tr>
                  {["#", "Adm No", "Student"].map((t, i) => (
                    <th key={t} style={{ ...head, ...stick[i], zIndex: 30 }}>{t}</th>
                  ))}
                  {columns.map((c) => (
                    <th key={`${c.subject_id}-${c.paper_id}`} title={c.subject_name} style={{ ...head, minWidth: 78 }}>
                      {c.label}
                      <div style={{ fontSize: "0.6rem", color: "var(--ink-400)" }}>/{c.max}</div>
                    </th>
                  ))}
                  <th style={{ ...head, minWidth: 70 }}>Total</th>
                  <th style={{ ...head, minWidth: 70 }}>Avg %</th>
                </tr>
              </thead>
              <tbody>
                {sheet.students.map((s, r) => {
                  const stats = rowStats(s.enrollment_id);
                  const background = r % 2 === 0 ? "var(--surface)" : "var(--bg-app)";
                  return (
                    <tr key={s.enrollment_id}>
                      {[r + 1, s.admission_no, s.full_name].map((text, i) => (
                        <td key={i} style={{ ...cell, ...stick[i], zIndex: 10, background, fontWeight: 600 }}>{text}</td>
                      ))}
                      {columns.map((c, ci) => {
                        const k = cellKey(s.enrollment_id, c.subject_id, c.paper_id);
                        const v = values[k] ?? "";
                        const serverErr = rowErrors[`${s.enrollment_id}:${c.subject_id}`];
                        const bad = isInvalid(v, c.max) || serverErr;
                        const dirty = v !== (original[k] ?? "");
                        return (
                          <td key={k} title={serverErr} style={{ ...cell, padding: 0 }}>
                            <input
                              ref={(el) => (inputRefs.current[`${r}-${ci}`] = el)}
                              value={v}
                              onChange={(e) => setValues((p) => ({ ...p, [k]: e.target.value }))}
                              onKeyDown={(e) => onKeyDown(e, r, ci)}
                              onPaste={(e) => onPaste(e, r, ci)}
                              onFocus={(e) => e.target.select()}
                              inputMode="decimal"
                              style={{
                                height: 36, width: "100%", minWidth: 78, textAlign: "center",
                                border: "none", outline: "none",
                                background: bad ? "var(--danger-100)" : isAbsent(v) ? "var(--ink-100)"
                                  : dirty ? "var(--gold-100)" : "var(--surface)",
                                color: bad ? "var(--danger-600)" : "var(--ink-900)",
                                fontWeight: dirty ? 600 : 500,
                              }}
                            />
                          </td>
                        );
                      })}
                      <td style={{ ...cell, textAlign: "center", fontWeight: 700 }}>{stats.total || ""}</td>
                      <td style={{ ...cell, textAlign: "center", fontWeight: 700 }}>
                        {stats.pct == null ? "" : stats.pct.toFixed(1)}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>

          {!sheet.students.length ? (
            <div className="empty-state">
              <i className="bi bi-people"></i>
              <h6>No active students in this class</h6>
            </div>
          ) : (
            <div className="table-wrap__footer">
              <span className="table-wrap__footer-info">
                Type <strong>A</strong> for absent · <kbd>Enter</kbd> and arrows move between cells
              </span>
              {saveButton}
            </div>
          )}
        </div>
      )}
    </div>
  );
}