import { useEffect, useState } from "react";
import api from "../services/api";

// fixedSubjectId: set by the modal so the subject is already chosen
export default function PaperSetup({ classroomId, examId, subjects, onSaved, disabled, fixedSubjectId }) {
  const [subjectId, setSubjectId] = useState(fixedSubjectId ? String(fixedSubjectId) : "");
  const [cols, setCols] = useState([]);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);

  // Refresh the ticks after every reload, so an added or removed paper shows at once
  useEffect(() => {
    setCols(subjects.find((s) => String(s.subject_id) === subjectId)?.columns.map((c) => ({ ...c })) || []);
  }, [subjects, subjectId]);

  const pick = (id) => {
    setSubjectId(id);
    setError("");
  };
  const change = (i, patch) => setCols(cols.map((c, n) => (n === i ? { ...c, ...patch } : c)));

  const send = async (action, body) => {
    if (!window.confirm("Unticked papers' marks will be lost. Continue?")) return;
    setBusy(true);
    setError("");
    try {
      await api.post(`/classrooms/${classroomId}/${action}/`, { subject_id: Number(subjectId), ...body });
      await onSaved();
    } catch (e) {
      setError(e.response?.data?.detail || "Could not save the setup.");
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="p-3 border-bottom d-flex flex-wrap align-items-center gap-3">
      {!fixedSubjectId && (
        <select className="form-select form-select-sm w-auto" value={subjectId}
          disabled={disabled} onChange={(e) => pick(e.target.value)}>
          <option value="">{disabled ? "Save marks before changing papers" : "Set up papers for..."}</option>
          {subjects.map((s) => <option key={s.subject_id} value={s.subject_id}>{s.subject_name}</option>)}
        </select>
      )}

      {subjectId && !disabled && (
        <>
          {cols.map((c, i) => (
            <label key={c.paper_id ?? "single"} className="d-flex align-items-center gap-1 mb-0">
              <input type="checkbox" checked={c.is_sat} onChange={(e) => change(i, { is_sat: e.target.checked })} />
              {c.label} out of
              <input type="number" min="1" className="form-control form-control-sm" style={{ width: 75 }}
                value={c.max_marks} onChange={(e) => change(i, { max_marks: e.target.value })} />
            </label>
          ))}
          <button type="button" className="btn btn-sm btn-outline-primary" disabled={busy}
            onClick={() => send("add_paper", {})}>+ Paper</button>
          <button type="button" className="btn btn-sm btn-primary" disabled={busy}
            onClick={() => send("save_paper_setup", {
              exam_id: Number(examId),
              papers: cols.map(({ paper_id, is_sat, max_marks }) => ({ paper_id, is_sat, max_marks })),
            })}>Save setup</button>
        </>
      )}
      {error && <span className="text-danger">{error}</span>}
    </div>
  );
}