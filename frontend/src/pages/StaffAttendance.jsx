import { useCallback, useEffect, useState } from "react";
import { staffAttendanceApi } from "../services/api";
import { useAuth } from "../hooks/useAuth";
import Breadcrumb from "../components/Breadcrumb";

const pad = (n) => String(n).padStart(2, "0");
const today = () => { const d = new Date(); return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`; };
const timeNow = () => { const d = new Date(); return `${pad(d.getHours())}:${pad(d.getMinutes())}`; };

export default function StaffAttendance() {
  const { user } = useAuth();
  const canMark = ["ADMIN", "SECRETARY"].includes(user?.role);
  const [date, setDate] = useState(today());
  const [rows, setRows] = useState([]);
  const [search, setSearch] = useState("");
  const [error, setError] = useState("");

  const load = useCallback(() =>
    staffAttendanceApi.list(date)
      .then(({ data }) => setRows(data))
      .catch((e) => setError(e.response?.data?.detail || "Could not load attendance.")), [date]);

  useEffect(() => { setError(""); load(); }, [load]);

  const mark = async (employee, patch) => {
    setError("");
    try {
      await staffAttendanceApi.mark({ employee, date, ...patch });
    } catch (e) {
      setError(e.response?.data?.detail || "Could not save.");
    }
    await load();
  };

  // A button marks "now"; once marked, the time can be corrected.
  const cell = (row, key, text, disabled) => {
    if (row[key]) {
      return canMark ? (
        <input type="time" className="form-control form-control-sm" style={{ width: 120 }}
          key={`${date}-${row[key]}`} defaultValue={row[key]}
          onBlur={(e) => e.target.value !== row[key] && mark(row.employee, { [key]: e.target.value })} />
      ) : row[key];
    }
    if (!canMark || date !== today()) {
      return canMark ? (
        <input type="time" className="form-control form-control-sm" style={{ width: 120 }} key={date}
          disabled={disabled} onBlur={(e) => e.target.value && mark(row.employee, { [key]: e.target.value })} />
      ) : "-";
    }
    return (
      <button className="btn btn-sm btn-outline-primary" disabled={disabled}
        onClick={() => mark(row.employee, { [key]: timeNow() })}>
        {text}
      </button>
    );
  };

  const shown = rows.filter((r) => r.full_name.toLowerCase().includes(search.toLowerCase()));

  return (
    <div>
      <Breadcrumb items={[{ label: "Staff" }, { label: "Attendance", href: "#" }]} />
      <div className="page-header">
        <div>
          <h1 className="page-title">Staff Attendance</h1>
          <p className="page-subtitle">
            {rows.filter((r) => r.time_in).length} of {rows.length} arrived, {rows.filter((r) => r.time_out).length} left
          </p>
        </div>
      </div>
      {error && <div className="alert alert-danger">{error}</div>}
      <div className="d-flex flex-wrap gap-2 mb-3">
        <input type="date" className="form-control" style={{ width: "auto" }} value={date} max={today()}
          onChange={(e) => e.target.value && setDate(e.target.value)} />
        <input className="form-control" style={{ maxWidth: 260 }} placeholder="Search name..." value={search}
          onChange={(e) => setSearch(e.target.value)} />
      </div>
      <div className="table-wrap table-responsive">
        <table className="table table-sm align-middle mb-0">
          <thead><tr><th>Name</th><th>Job</th><th>Arrived</th><th>Left</th></tr></thead>
          <tbody>
            {shown.map((r) => (
              <tr key={r.employee}>
                <td>{r.full_name} {r.on_leave && <span className="badge badge-gold">On leave</span>}</td>
                <td>{r.job_title || "-"}</td>
                <td>{cell(r, "time_in", "Mark in", false)}</td>
                <td>{cell(r, "time_out", "Mark out", !r.time_in)}</td>
              </tr>
            ))}
            {!shown.length && <tr><td colSpan="4" className="text-muted text-center">No employees. Add them under Payroll, Employees.</td></tr>}
          </tbody>
        </table>
      </div>
    </div>
  );
}
