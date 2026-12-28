import { useCallback, useEffect, useState } from "react";
import { leaveApi, staffAttendanceApi } from "../services/api";
import { useAuth } from "../hooks/useAuth";
import Breadcrumb from "../components/Breadcrumb";

const TYPES = [
  ["LEAVE_OUT", "Leave-out (permission)"], ["ANNUAL", "Annual leave"], ["SICK", "Sick leave"],
  ["COMPASSIONATE", "Compassionate leave"], ["PARENTAL", "Maternity / Paternity leave"], ["OTHER", "Other"],
];
const BADGE = { PENDING: "badge-gold", APPROVED: "badge-success", REJECTED: "badge-danger" };
const empty = { employee: "", leave_type: "LEAVE_OUT", start_date: "", end_date: "", reason: "" };

export default function Leave() {
  const { user } = useAuth();
  const canApprove = ["ADMIN", "DIRECTOR", "PRINCIPAL"].includes(user?.role);
  const canFileForOthers = ["ADMIN", "SECRETARY"].includes(user?.role);
  const [rows, setRows] = useState([]);
  const [people, setPeople] = useState([]);
  const [form, setForm] = useState(empty);
  const [saving, setSaving] = useState(false);
  const [msg, setMsg] = useState(null);

  const fail = (e) => setMsg({ type: "danger", text: e.response?.data?.detail || "That did not work." });
  const load = useCallback(() => leaveApi.list().then(({ data }) => setRows(data)).catch(fail), []);

  useEffect(() => { load(); }, [load]);

  useEffect(() => {
    if (!canFileForOthers) return;
    // the attendance list is the office's list of employee names
    staffAttendanceApi.list(new Date().toISOString().slice(0, 10)).then(({ data }) => setPeople(data)).catch(() => {});
  }, [canFileForOthers]);

  const submit = async (e) => {
    e.preventDefault();
    setSaving(true);
    setMsg(null);
    try {
      const { employee, ...rest } = form;
      await leaveApi.create(employee ? { ...rest, employee } : rest);
      setForm(empty);
      setMsg({ type: "success", text: "Request sent." });
      await load();
    } catch (err) {
      fail(err);
    } finally {
      setSaving(false);
    }
  };

  const review = async (row, status) => {
    const note = status === "REJECTED" ? window.prompt("Reason for rejecting (optional)") : "";
    if (note === null) return;
    await leaveApi.review(row.id, status, note).catch(fail);
    await load();
  };

  const set = (patch) => setForm((f) => ({ ...f, ...patch }));

  return (
    <div>
      <Breadcrumb items={[{ label: "Staff" }, { label: "Leave", href: "#" }]} />
      <div className="page-header">
        <div>
          <h1 className="page-title">Leave</h1>
          <p className="page-subtitle">Ask for leave-out or leave and follow the answer</p>
        </div>
      </div>
      {msg && <div className={`alert alert-${msg.type}`}>{msg.text}</div>}

      <form className="table-wrap p-3 mb-3" onSubmit={submit}>
        <div className="row g-2">
          {canFileForOthers && (
            <div className="col-md-3">
              <label className="form-label">For</label>
              <select className="form-select" value={form.employee} onChange={(e) => set({ employee: e.target.value })}>
                <option value="">Myself</option>
                {people.map((p) => <option key={p.employee} value={p.employee}>{p.full_name}</option>)}
              </select>
            </div>
          )}
          <div className="col-md-3">
            <label className="form-label">Type</label>
            <select className="form-select" value={form.leave_type} onChange={(e) => set({ leave_type: e.target.value })}>
              {TYPES.map(([v, t]) => <option key={v} value={v}>{t}</option>)}
            </select>
          </div>
          <div className="col-md-3">
            <label className="form-label">From</label>
            <input type="date" className="form-control" required value={form.start_date}
              onChange={(e) => set({ start_date: e.target.value, end_date: form.end_date || e.target.value })} />
          </div>
          <div className="col-md-3">
            <label className="form-label">To</label>
            <input type="date" className="form-control" required min={form.start_date} value={form.end_date}
              onChange={(e) => set({ end_date: e.target.value })} />
          </div>
          <div className="col-12">
            <label className="form-label">Reason</label>
            <textarea className="form-control" rows="2" required value={form.reason} onChange={(e) => set({ reason: e.target.value })} />
          </div>
          <div className="col-12">
            <button className="btn btn-primary" disabled={saving}><i className="bi bi-send me-1"></i>Send request</button>
          </div>
        </div>
      </form>

      <div className="table-wrap table-responsive">
        <table className="table table-sm align-middle mb-0">
          <thead><tr><th>Name</th><th>Type</th><th>From</th><th>To</th><th>Reason</th><th>Status</th><th></th></tr></thead>
          <tbody>
            {rows.map((r) => (
              <tr key={r.id}>
                <td>{r.employee_name}</td><td>{r.leave_type_display}</td><td>{r.start_date}</td><td>{r.end_date}</td>
                <td>{r.reason}</td>
                <td>
                  <span className={`badge ${BADGE[r.status]}`}>{r.status}</span>
                  {r.review_note && <div className="small text-muted">{r.review_note}</div>}
                </td>
                <td style={{ whiteSpace: "nowrap" }}>
                  {canApprove && r.status === "PENDING" && (!r.mine || user.role === "ADMIN") && (
                    <>
                      <button className="btn btn-sm btn-success me-1" onClick={() => review(r, "APPROVED")}>Approve</button>
                      <button className="btn btn-sm btn-outline-danger me-1" onClick={() => review(r, "REJECTED")}>Reject</button>
                    </>
                  )}
                  {r.mine && r.status === "PENDING" && (
                    <button className="btn btn-sm btn-light" onClick={() => leaveApi.cancel(r.id).then(load).catch(fail)}>Cancel</button>
                  )}
                </td>
              </tr>
            ))}
            {!rows.length && <tr><td colSpan="7" className="text-muted text-center">No requests yet.</td></tr>}
          </tbody>
        </table>
      </div>
    </div>
  );
}
