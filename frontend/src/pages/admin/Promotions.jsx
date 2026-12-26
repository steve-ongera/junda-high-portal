import { useEffect, useMemo, useState } from "react";
import { academicsApi } from "../../services/api";

export default function AdminPromotions() {
  const [classrooms, setClassrooms] = useState([]);
  const [loadingClassrooms, setLoadingClassrooms] = useState(true);

  const [year, setYear] = useState("");
  const [curriculum, setCurriculum] = useState("");
  const [force, setForce] = useState(false);

  const [preview, setPreview] = useState(null);
  const [result, setResult] = useState(null);
  const [loadingPreview, setLoadingPreview] = useState(false);
  const [promoting, setPromoting] = useState(false);
  const [message, setMessage] = useState("");

  const loadClassrooms = () =>
    academicsApi
      .allClassrooms()
      .then(({ data }) => setClassrooms(data))
      .catch(() => setMessage("Could not load the classes."))
      .finally(() => setLoadingClassrooms(false));

  useEffect(() => {
    loadClassrooms();
  }, []);

  const years = useMemo(
    () => [...new Set(classrooms.map((c) => c.academic_year_year))].sort((a, b) => b - a),
    [classrooms]
  );

  const curriculums = useMemo(() => {
    const map = new Map();
    classrooms.forEach((c) => map.set(c.curriculum_type, c.curriculum_display || c.curriculum_type));
    return [...map.entries()];
  }, [classrooms]);

  // any change of selection makes the old preview wrong
  const change = (setter) => (value) => {
    setter(value);
    setPreview(null);
    setResult(null);
    setMessage("");
  };

  const loadPreview = async () => {
    setPreview(null);
    setResult(null);
    setMessage("");
    setLoadingPreview(true);
    try {
      const { data } = await academicsApi.promoteAllPreview({
        from_year: year,
        curriculum,
        force: force ? 1 : 0,
      });
      setPreview(data);
    } catch (err) {
      setMessage(err.response?.data?.detail || "Could not load the preview.");
    } finally {
      setLoadingPreview(false);
    }
  };

  const confirmPromote = async () => {
    const { promote, graduate, classes } = preview.totals;
    const text =
      `Move ${classes} class(es) from ${preview.from_year} to ${preview.to_year}: ` +
      `promote ${promote} and graduate ${graduate} student(s)? This cannot be undone from here.`;
    if (!window.confirm(text)) return;
    setPromoting(true);
    setMessage("");
    try {
      const { data } = await academicsApi.promoteAll({ from_year: Number(year), curriculum, force });
      setResult(data);
      setPreview(null);
      loadClassrooms();
    } catch (err) {
      setMessage(err.response?.data?.detail || "Could not promote the students.");
    } finally {
      setPromoting(false);
    }
  };

  const shown = result || preview;
  const nothingToDo = preview && preview.totals.promote + preview.totals.graduate === 0;

  return (
    <div>
      <h2 className="page-title">Promotions</h2>
      <p className="text-muted">
        Promote the whole school in one step. Each class keeps its stream (Form 3 Blue → Form 4 Blue),
        and final-year classes graduate.
      </p>

      {message && <div className="alert alert-danger">{message}</div>}

      <div className="card p-3 mb-4">
        <div className="row g-3 align-items-end">
          <div className="col-md-3">
            <label className="form-label">From year</label>
            <select className="form-select" value={year} disabled={loadingClassrooms || promoting}
              onChange={(e) => change(setYear)(e.target.value)}>
              <option value="">{loadingClassrooms ? "Loading..." : "Select..."}</option>
              {years.map((y) => <option key={y} value={y}>{y}</option>)}
            </select>
          </div>
          <div className="col-md-3">
            <label className="form-label">To year</label>
            <input className="form-control" value={year ? Number(year) + 1 : ""} disabled />
          </div>
          <div className="col-md-3">
            <label className="form-label">Curriculum</label>
            <select className="form-select" value={curriculum} disabled={loadingClassrooms || promoting}
              onChange={(e) => change(setCurriculum)(e.target.value)}>
              <option value="">All curricula</option>
              {curriculums.map(([value, label]) => <option key={value} value={value}>{label}</option>)}
            </select>
          </div>
          <div className="col-md-3">
            <button className="btn btn-outline-primary w-100" onClick={loadPreview}
              disabled={!year || loadingPreview || promoting}>
              {loadingPreview ? "Loading..." : "Preview all classes"}
            </button>
          </div>
        </div>
        <div className="form-check mt-3">
          <input type="checkbox" className="form-check-input" id="forcePromote" checked={force}
            disabled={promoting} onChange={(e) => change(setForce)(e.target.checked)} />
          <label className="form-check-label" htmlFor="forcePromote">Override minimum marks</label>
        </div>
      </div>

      {shown && (
        <div className="card p-3 mb-4">
          {result && (
            <div className="alert alert-success">
              Done. Promoted <strong>{result.totals.promote}</strong> and graduated{" "}
              <strong>{result.totals.graduate}</strong> student(s) into {result.to_year}.
            </div>
          )}

          <div className="d-flex flex-wrap gap-4 mb-3">
            <span>Classes: <strong>{shown.totals.classes}</strong></span>
            <span>{result ? "Promoted" : "To promote"}: <strong>{shown.totals.promote}</strong></span>
            <span>{result ? "Graduated" : "To graduate"}: <strong>{shown.totals.graduate}</strong></span>
            <span>Staying behind: <strong>{shown.totals.held_back}</strong></span>
          </div>

          <div className="table-responsive" style={{ maxHeight: 420, overflowY: "auto" }}>
            <table className="table table-hover table-sm mb-0">
              <thead className="sticky-top bg-white">
                <tr>
                  <th>Class ({shown.from_year})</th>
                  <th>Goes to ({shown.to_year})</th>
                  <th className="text-end">Students</th>
                  <th className="text-end">{result ? "Moved" : "Moving"}</th>
                  <th className="text-end">Staying</th>
                  <th>Note</th>
                </tr>
              </thead>
              <tbody>
                {shown.classes.map((c) => (
                  <tr key={c.classroom_id} className={c.problem ? "text-muted" : undefined}>
                    <td>{c.source}</td>
                    <td>{c.target}</td>
                    <td className="text-end">{c.student_count}</td>
                    <td className="text-end">{c.moving}</td>
                    <td className="text-end">{c.held_back}</td>
                    <td>{c.problem || (!result && !c.graduating && !c.target_exists ? "Class will be created" : "")}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>

          {shown.skipped.length > 0 && (
            <details className="mt-3">
              <summary className="text-danger">Students staying behind ({shown.skipped.length})</summary>
              <ul className="mb-0 mt-2" style={{ maxHeight: 240, overflowY: "auto" }}>
                {shown.skipped.map((s) => (
                  <li key={`${s.classroom}-${s.admission_no}`}>
                    {s.admission_no} {s.name} ({s.classroom}): {s.reason}
                  </li>
                ))}
              </ul>
            </details>
          )}

          {preview && (
            <button className="btn btn-primary mt-3" disabled={promoting || nothingToDo} onClick={confirmPromote}>
              {promoting
                ? "Promoting..."
                : `Confirm & Promote All (${preview.totals.promote + preview.totals.graduate})`}
            </button>
          )}
        </div>
      )}
    </div>
  );
}