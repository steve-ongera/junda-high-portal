//src/pages/admin/marksentry.jsx for junda school
import { useEffect, useMemo, useRef, useState } from "react";
import api, { academicsApi, calendarApi, examsApi } from "../../services/api";
import Breadcrumb from "../../components/Breadcrumb";
import PaperSetup from "../../components/PaperSetup";

export default function AdminMarkEntry() {
  const [classrooms, setClassrooms] = useState([]);
  const [year, setYear] = useState("");
  const [gradeId, setGradeId] = useState("");
  const [classroomId, setClassroomId] = useState("");

  const [terms, setTerms] = useState([]);
  const [termId, setTermId] = useState("");

  const [exams, setExams] = useState([]);
  const [examId, setExamId] = useState("");
  const [examsLoading, setExamsLoading] = useState(false);

  const [sheet, setSheet] = useState(null);
  const [cells, setCells] = useState({}); // "enrollment:subject:paperKey" -> { marks_obtained }
  const [loadingSheet, setLoadingSheet] = useState(false);
  const [saving, setSaving] = useState(false);
  const [message, setMessage] = useState("");
  const [messageType, setMessageType] = useState("info");
  const [setupSubjectId, setSetupSubjectId] = useState(null); // subject open in the papers modal
  const [removing, setRemoving] = useState(false);
  const dirty = useRef(new Set()); // cells typed but not yet saved

  useEffect(() => {
    academicsApi.allClassrooms().then(({ data }) => setClassrooms(data));
  }, []);

  const years = useMemo(
    () => [...new Set(classrooms.map((c) => c.academic_year_year))].sort((a, b) => b - a),
    [classrooms]
  );

  const gradesForYear = useMemo(() => {
    const pool = year ? classrooms.filter((c) => String(c.academic_year_year) === String(year)) : classrooms;
    const seen = new Map();
    pool.forEach((c) => seen.set(c.grade_level, c.grade_level_name));
    return [...seen.entries()];
  }, [classrooms, year]);

  const classroomsForGrade = useMemo(() => {
    return classrooms.filter((c) => {
      if (year && String(c.academic_year_year) !== String(year)) return false;
      if (gradeId && String(c.grade_level) !== String(gradeId)) return false;
      return true;
    });
  }, [classrooms, year, gradeId]);

  const selectedClassroom = classrooms.find((c) => String(c.id) === String(classroomId));

  useEffect(() => {
    setTermId("");
    setTerms([]);
    if (!selectedClassroom) return;
    calendarApi.terms({ academic_year: selectedClassroom.academic_year }).then(({ data }) => {
      setTerms(data.results ?? data);
    });
  }, [classroomId]); // eslint-disable-line react-hooks/exhaustive-deps

  useEffect(() => {
    setExamId("");
    setExams([]);
    if (!selectedClassroom || !termId) return;
    setExamsLoading(true);
    examsApi.exams({ grade_level: selectedClassroom.grade_level, term: termId })
      .then(({ data }) => setExams(data.results ?? data))
      .finally(() => setExamsLoading(false));
  }, [termId, classroomId]); // eslint-disable-line react-hooks/exhaustive-deps

  const resetSheet = () => {
    setSheet(null);
    setCells({});
    setMessage("");
    setSetupSubjectId(null);
    dirty.current.clear();
  };

  // Fetches the sheet without clearing the screen. Unsaved marks are kept,
  // except on papers that are no longer sat.
  const fetchSheet = async () => {
    const { data } = await academicsApi.examSpreadsheet(classroomId, examId);
    // "all" feeds the paper setup panel; the table shows only the papers that were sat
    setSheet({
      ...data,
      all: data.subjects,
      subjects: data.subjects.map((s) => ({ ...s, columns: s.columns.filter((c) => c.is_sat !== false) })),
    });
    setCells((prev) => {
      const next = {};
      data.students.forEach((s) => {
        data.subjects.forEach((subj) => {
          subj.columns.forEach((col) => {
            const key = `${s.enrollment_id}:${subj.subject_id}:${col.paper_id ?? "single"}`;
            if (col.is_sat === false) dirty.current.delete(key);
            const existing = data.marks[key];
            next[key] = dirty.current.has(key) && prev[key]
              ? prev[key]
              : { marks_obtained: existing && existing.marks_obtained != null ? existing.marks_obtained : "" };
          });
        });
      });
      return next;
    });
  };

  const loadSheet = async () => {
    if (!classroomId || !examId) return;
    resetSheet();
    setLoadingSheet(true);
    try {
      await fetchSheet();
    } catch (err) {
      setMessage(err.response?.data?.detail || "Could not load the spreadsheet.");
      setMessageType("danger");
    } finally {
      setLoadingSheet(false);
    }
  };

  // Unticks one paper through the same endpoint PaperSetup uses, so it saves at once.
  const removePaper = async (subjectId, col) => {
    const subject = sheet.all.find((s) => s.subject_id === subjectId);
    if (!window.confirm(`Remove ${col.label}? Its marks for this exam will be lost.`)) return;
    setRemoving(true);
    setMessage("");
    try {
      await api.post(`/classrooms/${classroomId}/save_paper_setup/`, {
        subject_id: Number(subjectId),
        exam_id: Number(examId),
        papers: subject.columns.map((c) => ({
          paper_id: c.paper_id,
          is_sat: c.paper_id === col.paper_id ? false : c.is_sat,
          max_marks: c.max_marks,
        })),
      });
      await fetchSheet();
      setMessage(`${col.label} removed.`);
      setMessageType("success");
    } catch (err) {
      setMessage(err.response?.data?.detail || `Could not remove ${col.label}.`);
      setMessageType("danger");
    } finally {
      setRemoving(false);
    }
  };

  const updateCell = (key, value) => {
    dirty.current.add(key);
    setCells((prev) => ({ ...prev, [key]: { marks_obtained: value } }));
  };

  // Local testing only. The button is hidden in the production build.
  const seedDemoMarks = () => {
    if (!sheet) return;
    setCells((prev) => {
      const next = { ...prev };
      sheet.students.forEach((s) => {
        sheet.subjects.forEach((subj) => {
          subj.columns.forEach((col) => {
            const key = `${s.enrollment_id}:${subj.subject_id}:${col.paper_id ?? "single"}`;
            const max = col.max_marks || 100;
            const min = Math.round(max * 0.3);
            const cap = Math.round(max * 0.95);
            dirty.current.add(key);
            next[key] = { marks_obtained: String(Math.floor(min + Math.random() * (cap - min + 1))) };
          });
        });
      });
      return next;
    });
    setMessage("Demo marks filled in locally (not saved yet).");
    setMessageType("warning");
  };

  const save = async () => {
    if (!sheet) return;
    setMessage("");
    const entries = [];
    let invalid = 0;
    sheet.students.forEach((s) => {
      sheet.subjects.forEach((subj) => {
        subj.columns.forEach((col) => {
          const key = `${s.enrollment_id}:${subj.subject_id}:${col.paper_id ?? "single"}`;
          const raw = cells[key]?.marks_obtained;
          const value = raw === "" || raw == null ? null : Number(raw);
          if (value !== null && (value < 0 || value > col.max_marks)) invalid++;
          entries.push({
            enrollment_id: s.enrollment_id,
            subject_id: subj.subject_id,
            paper_id: col.paper_id,
            max_marks: col.max_marks,
            marks_obtained: value,
            is_absent: false,
          });
        });
      });
    });

    if (invalid) {
      setMessage(`Fix ${invalid} mark(s) shown in red: they are outside what the paper is out of.`);
      setMessageType("danger");
      return;
    }

    setSaving(true);
    const sent = [...dirty.current];
    try {
      const { data } = await academicsApi.saveExamSpreadsheet(classroomId, { exam_id: examId, entries });
      setMessage(`Saved ${data.saved.length} mark(s).${data.errors.length ? ` ${data.errors.length} error(s).` : ""}`);
      setMessageType(data.errors.length ? "warning" : "success");
      if (!data.errors.length) sent.forEach((key) => dirty.current.delete(key));
    } catch (err) {
      setMessage(err.response?.data?.detail || "Could not save marks.");
      setMessageType("danger");
    } finally {
      setSaving(false);
    }
  };

  const totalColumns = sheet ? sheet.subjects.reduce((sum, s) => sum + s.columns.length, 0) : 0;

  const setupSubject = sheet?.all.find((s) => s.subject_id === setupSubjectId);

  return (
    <div>
      <Breadcrumb items={[
        { label: "Dashboard", href: "/admin" },
        { label: "Exams", href: "/admin/exams" },
        { label: "Mark Entry (All Subjects)", href: "#" },
      ]} />

      <div className="page-header">
        <div>
          <h1 className="page-title">Mark Entry — All Subjects</h1>
          <p className="page-subtitle">
            Pick a class and exam, then enter marks for every subject at once. Leave a cell empty for a
            student who didn’t sit that paper.
          </p>
        </div>
      </div>

      {message && (
        <div className={`alert alert-${messageType} alert-dismissible fade show`} role="alert">
          {message}
          <button type="button" className="btn-close" onClick={() => setMessage("")}></button>
        </div>
      )}

      <div className="card p-4 mb-4">
        <div className="row g-3 align-items-end">
          <div className="col-md-2">
            <label className="form-label">Year</label>
            <select className="form-select" value={year} onChange={(e) => { setYear(e.target.value); setGradeId(""); setClassroomId(""); resetSheet(); }}>
              <option value="">All</option>
              {years.map((y) => <option key={y} value={y}>{y}</option>)}
            </select>
          </div>
          <div className="col-md-3">
            <label className="form-label">Grade</label>
            <select className="form-select" value={gradeId} onChange={(e) => { setGradeId(e.target.value); setClassroomId(""); resetSheet(); }}>
              <option value="">Select...</option>
              {gradesForYear.map(([id, name]) => <option key={id} value={id}>{name}</option>)}
            </select>
          </div>
          <div className="col-md-3">
            <label className="form-label">Stream / Class</label>
            <select className="form-select" value={classroomId} onChange={(e) => { setClassroomId(e.target.value); resetSheet(); }}>
              <option value="">Select...</option>
              {classroomsForGrade.map((c) => (
                <option key={c.id} value={c.id}>{c.stream_name} — {c.student_count} active</option>
              ))}
            </select>
          </div>
          <div className="col-md-2">
            <label className="form-label">Term</label>
            <select className="form-select" value={termId} onChange={(e) => { setTermId(e.target.value); resetSheet(); }} disabled={!selectedClassroom}>
              <option value="">Select...</option>
              {terms.map((t) => <option key={t.id} value={t.id}>Term {t.term_number}</option>)}
            </select>
          </div>
          <div className="col-md-2">
            <label className="form-label">Exam Type</label>
            <select className="form-select" value={examId} onChange={(e) => { setExamId(e.target.value); resetSheet(); }} disabled={!termId || examsLoading}>
              <option value="">{examsLoading ? "Loading..." : "Select..."}</option>
              {exams.map((ex) => <option key={ex.id} value={ex.id}>{ex.exam_type_name}</option>)}
            </select>
          </div>
        </div>
        <div className="mt-3">
          <button className="btn btn-primary" disabled={!classroomId || !examId || loadingSheet} onClick={loadSheet}>
            {loadingSheet ? "Loading..." : "Load Spreadsheet"}
          </button>
        </div>
      </div>

      {sheet && (
        <div className="table-wrap">
          <div className="table-wrap__header">
            <span style={{ fontWeight: 600 }}>
              <i className="bi bi-grid-3x3 me-2"></i>
              {sheet.classroom} — {sheet.exam}
            </span>
            <span style={{ fontSize: "var(--fs-xs)", color: "var(--ink-400)" }}>
              {sheet.students.length} students · {sheet.subjects.length} subjects · {totalColumns} columns
            </span>
          </div>

          <PaperSetup classroomId={classroomId} examId={examId} subjects={sheet.all} onSaved={fetchSheet} />

          <div className="table-responsive" style={{ maxHeight: "70vh" }}>
            <table className="table table-bordered mb-0 spreadsheet-table">
              <thead className="sticky-top bg-white">
                <tr>
                  <th rowSpan={2} className="spreadsheet-th-sticky-1">Adm No</th>
                  <th rowSpan={2} className="spreadsheet-th-sticky-2">Student</th>
                  {sheet.subjects.filter((subj) => subj.columns.length > 0).map((subj) => (
                    <th key={subj.subject_id} colSpan={subj.columns.length} className="text-center">
                      <button
                        type="button"
                        className="spreadsheet-subject-btn"
                        title={`Set up ${subj.subject_name} papers`}
                        onClick={() => setSetupSubjectId(subj.subject_id)}
                      >
                        {subj.subject_code} <i className="bi bi-gear"></i>
                      </button>
                    </th>
                  ))}
                </tr>
                <tr>
                  {sheet.subjects.map((subj) =>
                    subj.columns.map((col) => (
                      <th key={`${subj.subject_id}-${col.paper_id ?? "single"}`} className="text-center spreadsheet-subhead" title={subj.subject_name}>
                        {col.label}
                        <div style={{ fontSize: "9px" }}>/{col.max_marks}</div>
                        {subj.columns.length > 1 && (
                          <button
                            type="button"
                            className="spreadsheet-remove-btn"
                            title={`Remove ${col.label}`}
                            aria-label={`Remove ${col.label}`}
                            disabled={removing || saving}
                            onClick={() => removePaper(subj.subject_id, col)}
                          >
                            <i className="bi bi-trash"></i>
                          </button>
                        )}
                      </th>
                    ))
                  )}
                </tr>
              </thead>
              <tbody>
                {sheet.students.map((s) => (
                  <tr key={s.enrollment_id}>
                    <td className="spreadsheet-td-sticky-1">{s.admission_no}</td>
                    <td className="spreadsheet-td-sticky-2" title={s.full_name}>{s.full_name}</td>
                    {sheet.subjects.map((subj) =>
                      subj.columns.map((col) => {
                        const key = `${s.enrollment_id}:${subj.subject_id}:${col.paper_id ?? "single"}`;
                        const value = cells[key]?.marks_obtained ?? "";
                        const bad = value !== "" && (Number(value) < 0 || Number(value) > col.max_marks);
                        return (
                          <td key={key} className="spreadsheet-cell">
                            <input
                              type="number"
                              className="spreadsheet-input"
                              style={bad ? { background: "#fee2e2", color: "#b91c1c" } : undefined}
                              min="0"
                              max={col.max_marks}
                              value={value}
                              onChange={(e) => updateCell(key, e.target.value)}
                              onWheel={(e) => e.currentTarget.blur()}
                            />
                          </td>
                        );
                      })
                    )}
                  </tr>
                ))}
                {sheet.students.length === 0 && (
                  <tr>
                    <td colSpan={2 + totalColumns} className="text-center text-muted py-3">
                      No active students in this class.
                    </td>
                  </tr>
                )}
              </tbody>
            </table>
          </div>

          {sheet.students.length > 0 && (
            <div className="p-3 d-flex gap-2 align-items-center flex-wrap">
              <button className="btn btn-success" disabled={saving} onClick={save}>
                {saving ? "Saving..." : "Save All Marks"}
              </button>
              {import.meta.env.DEV && (
                <button type="button" className="btn btn-outline-secondary" onClick={seedDemoMarks}>
                  Seed Demo Marks (DEV)
                </button>
              )}
            </div>
          )}
        </div>
      )}

      {setupSubject && (
        <>
          <div
            className="modal d-block"
            tabIndex={-1}
            role="dialog"
            aria-modal="true"
            onClick={(e) => e.target === e.currentTarget && setSetupSubjectId(null)}
            onKeyDown={(e) => e.key === "Escape" && setSetupSubjectId(null)}
          >
            <div className="modal-dialog modal-dialog-centered">
              <div className="modal-content">
                <div className="modal-header">
                  <h5 className="modal-title">{setupSubject.subject_name} papers</h5>
                  <button type="button" className="btn-close" aria-label="Close" autoFocus onClick={() => setSetupSubjectId(null)}></button>
                </div>
                <PaperSetup
                  key={setupSubject.subject_id}
                  fixedSubjectId={setupSubject.subject_id}
                  classroomId={classroomId}
                  examId={examId}
                  subjects={sheet.all}
                  onSaved={fetchSheet}
                />
              </div>
            </div>
          </div>
          <div className="modal-backdrop show"></div>
        </>
      )}

      <style>{`
        /* ---------- Grid frame ---------- */
        .table-responsive { overflow-x: auto; -webkit-overflow-scrolling: touch; }
        .table-responsive:has(> .spreadsheet-table) {
          margin: 0 16px 4px;
          border: 1px solid #d5dbe5;
          border-radius: 8px;
          background: #fff;
          position: relative;
          isolation: isolate;
        }

        /* "separate" keeps the borders attached to frozen cells while scrolling */
        .spreadsheet-table {
          --head-1: 32px;
          --head-2: 42px;
          --adm-w: 84px;
          --name-w: 220px;
          --line: #e2e8f0;
          --line-strong: #cbd5e1;
          --head-bg: #f1f5f9;
          width: 100%;
          min-width: 100%;
          border-collapse: separate;
          border-spacing: 0;
          font-size: 13px;
        }
        .spreadsheet-table th,
        .spreadsheet-table td {
          border-style: solid !important;
          border-color: var(--line) !important;
          border-width: 0 1px 1px 0 !important;
          vertical-align: middle;
          box-shadow: none;
          white-space: nowrap;
        }
        .spreadsheet-table tr > :last-child { border-right-width: 0 !important; }
        .spreadsheet-table tbody tr:last-child > td { border-bottom-width: 0 !important; }

        /* ---------- Header: each row freezes at its own offset ---------- */
        .spreadsheet-table thead.sticky-top { position: static !important; }
        .spreadsheet-table thead th {
          position: sticky !important;
          z-index: 3;
          margin: 0;
          padding: 0 8px !important;
          background: var(--head-bg) !important;
          color: #334155;
          line-height: 1.25;
          border-color: var(--line-strong) !important;
        }
        .spreadsheet-table thead tr:first-child th {
          top: 0 !important;
          height: var(--head-1);
          font-size: 12px;
          font-weight: 700;
          letter-spacing: 0.04em;
        }
        .spreadsheet-table thead tr:nth-child(2) th {
          top: var(--head-1) !important;
          height: var(--head-2);
        }
        .spreadsheet-subhead {
          min-width: 64px;
          font-size: 11.5px;
          font-weight: 600;
        }
        .spreadsheet-subhead div { color: #64748b; font-weight: 500; line-height: 1.2; }

        .spreadsheet-subject-btn {
          width: 100%; height: 100%; padding: 4px 0; border: none; background: transparent;
          font: inherit; letter-spacing: inherit; color: inherit; cursor: pointer;
        }
        .spreadsheet-subject-btn i { margin-left: 4px; font-size: 10px; color: #94a3b8; }
        .spreadsheet-subject-btn:hover, .spreadsheet-subject-btn:hover i { color: var(--blue-700, #1d4ed8); }
        .spreadsheet-table thead tr:nth-child(2) th.spreadsheet-subhead { padding: 0 20px !important; }
        .spreadsheet-remove-btn {
          position: absolute; top: 2px; right: 2px; padding: 2px 3px; border: none; border-radius: 4px;
          background: transparent; color: #94a3b8; font-size: 11px; line-height: 1; cursor: pointer;
        }
        .spreadsheet-remove-btn:hover:not(:disabled) { background: #fee2e2; color: #b91c1c; }
        .spreadsheet-remove-btn:disabled { opacity: 0.4; cursor: default; }

        /* ---------- Body ---------- */
        .spreadsheet-table tbody td { height: 34px; background: #fff; }
        .spreadsheet-table tbody td:not([colspan]) { padding: 0 !important; }
        .spreadsheet-table tbody tr:nth-child(even) > td { background: #f8fafc; }
        .spreadsheet-table tbody tr:hover > td { background: #eef4ff; }
        .spreadsheet-table tbody tr:focus-within > td { background: #e6efff; }
        .spreadsheet-cell { text-align: center; }

        /* ---------- Frozen student columns ---------- */
        .spreadsheet-th-sticky-1, .spreadsheet-td-sticky-1,
        .spreadsheet-th-sticky-2, .spreadsheet-td-sticky-2 {
          position: sticky !important;
          text-align: left;
        }
        .spreadsheet-th-sticky-1, .spreadsheet-td-sticky-1 {
          left: 0;
          width: var(--adm-w);
          min-width: var(--adm-w);
          max-width: var(--adm-w);
        }
        .spreadsheet-th-sticky-2, .spreadsheet-td-sticky-2 {
          left: var(--adm-w);
          width: var(--name-w);
          min-width: var(--name-w);
          max-width: var(--name-w);
          overflow: hidden;
          text-overflow: ellipsis;
          border-right: 2px solid var(--line-strong) !important;
        }
        .spreadsheet-table thead .spreadsheet-th-sticky-1,
        .spreadsheet-table thead .spreadsheet-th-sticky-2 {
          z-index: 5;
          padding: 0 12px !important;
        }
        .spreadsheet-table tbody td.spreadsheet-td-sticky-1,
        .spreadsheet-table tbody td.spreadsheet-td-sticky-2 {
          z-index: 2;
          padding: 0 12px !important;
        }
        .spreadsheet-td-sticky-1 {
          color: var(--blue-700, #1d4ed8);
          font-weight: 600;
          font-variant-numeric: tabular-nums;
        }
        .spreadsheet-td-sticky-2 { color: #0f172a; font-weight: 500; }

        /* ---------- Mark inputs ---------- */
        .spreadsheet-input {
          display: block;
          box-sizing: border-box;
          width: 100%;
          min-width: 64px;
          height: 34px;
          margin: 0;
          padding: 0 6px;
          border: none;
          border-radius: 0;
          background: transparent;
          color: #0f172a;
          font-family: inherit;
          font-size: 13px;
          font-variant-numeric: tabular-nums;
          text-align: center;
          -moz-appearance: textfield;
          appearance: textfield;
        }
        .spreadsheet-input::-webkit-outer-spin-button,
        .spreadsheet-input::-webkit-inner-spin-button { -webkit-appearance: none; margin: 0; }
        .spreadsheet-input:focus {
          outline: none;
          background: #fff;
          box-shadow: inset 0 0 0 2px var(--blue-600, #2563eb);
        }
      `}</style>
    </div>
  );
}