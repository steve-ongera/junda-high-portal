import { useCallback, useEffect, useState } from "react";
import { payrollApi } from "../services/api";
import Breadcrumb from "../components/Breadcrumb";
import Modal from "../components/Modal";
import { downloadTablePdf } from "../utils/studentPdfs";

const MONTHS = ["January", "February", "March", "April", "May", "June", "July", "August",
  "September", "October", "November", "December"];
const kes = (n) => Number(n || 0).toLocaleString("en-KE", { maximumFractionDigits: 2 });
const errText = (e, fallback) => {
  const d = e?.response?.data;
  if (!d) return fallback;
  return d.detail ? String(d.detail) : Object.entries(d).map(([k, v]) => `${k}: ${[v].flat().join(" ")}`).join("; ");
};

const emptyEmployee = {
  full_name: "", job_title: "", phone: "", pay_account: "", basic_salary: "",
  join_date: "", left_date: "", is_active: true, allowances: [],
};

const TABS = [
  ["payroll", "Payroll", "bi-cash-stack"],
  ["employees", "Employees", "bi-people"],
  ["report", "Profit Report", "bi-graph-up"],
];

export default function Payroll() {
  const now = new Date();
  const [tab, setTab] = useState("payroll");
  const [month, setMonth] = useState(now.getMonth() + 1);
  const [year, setYear] = useState(now.getFullYear());
  const [runs, setRuns] = useState([]);
  const [employees, setEmployees] = useState([]);
  const [report, setReport] = useState(null);
  const [form, setForm] = useState(null); // employee being added / edited
  const [showRemoved, setShowRemoved] = useState(false);
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState(null);

  const fail = (e, fallback) => setMsg({ type: "danger", text: errText(e, fallback) });

  const loadRuns = useCallback(() =>
    payrollApi.runs().then(({ data }) => setRuns(data)).catch((e) => fail(e, "Could not load payrolls.")), []);
  const loadEmployees = useCallback(() =>
    payrollApi.employees(showRemoved).then(({ data }) => setEmployees(data))
      .catch((e) => fail(e, "Could not load employees.")), [showRemoved]);

  useEffect(() => { loadRuns(); loadEmployees(); }, [loadRuns, loadEmployees]);

  useEffect(() => {
    if (tab !== "report") return;
    setReport(null);
    payrollApi.financeReport(year).then(({ data }) => setReport(data)).catch((e) => fail(e, "Could not load the report."));
  }, [tab, year]);

  // Runs one request at a time, then reloads the payroll list.
  const act = async (job, done) => {
    setBusy(true);
    setMsg(null);
    try {
      await job();
      await loadRuns();
      if (done) setMsg({ type: "success", text: done });
    } catch (e) {
      fail(e, "That did not work.");
    } finally {
      setBusy(false);
    }
  };

  const monthRuns = runs.filter((r) => r.year === year && r.month === month).slice().reverse();
  const label = `${MONTHS[month - 1]} ${year}`;

  const listRows = (run) => run.items.map((i, n) => [
    n + 1, i.full_name, i.job_title || "-", i.pay_account || "-", kes(i.basic_salary),
    i.allowances.map((a) => `${a.name} ${kes(a.amount)}`).join(", ") || "-",
    `${i.days_paid}/${i.days_in_month}`, kes(i.net_pay),
  ]);
  const HEAD = ["#", "Name", "Job", "Pay to", "Salary", "Allowances", "Days", "Net pay (KES)"];

  const downloadPdf = (run) => downloadTablePdf({
    title: `PAYROLL - ${label.toUpperCase()}${run.status === "DRAFT" ? " (DRAFT)" : ""}`,
    summary: [["Month", label], ["Employees", String(run.items.length)], ["Total (KES)", kes(run.total)]],
    head: HEAD,
    body: listRows(run),
    foot: ["", "TOTAL", "", "", "", "", "", kes(run.total)],
    rightFrom: 6,
    filename: `payroll_${year}_${month}_${run.id}.pdf`,
  }).catch(() => setMsg({ type: "danger", text: "Could not create the PDF." }));

  const downloadCsv = (run) => {
    // the leading quote stops spreadsheet programs treating a name as a formula
    const cell = (v) => `"${String(v).replace(/^([=+\-@])/, "'$1").replace(/"/g, '""')}"`;
    const rows = [HEAD, ...run.items.map((i, n) => [n + 1, i.full_name, i.job_title, i.pay_account, i.basic_salary,
      i.allowance_total, `${i.days_paid} of ${i.days_in_month}`, i.net_pay])];
    const url = URL.createObjectURL(new Blob(["\ufeff" + rows.map((r) => r.map(cell).join(",")).join("\r\n")],
      { type: "text/csv;charset=utf-8;" }));
    const a = document.createElement("a");
    a.href = url;
    a.download = `payroll_${year}_${month}_${run.id}.csv`;
    a.click();
    URL.revokeObjectURL(url);
  };

  const setDays = (run, item, value) => {
    if (value === "" || Number(value) === item.days_paid) return;
    act(() => payrollApi.updateItem(run.id, { item_id: item.id, days_paid: Number(value) }));
  };

  const saveEmployee = async (e) => {
    e.preventDefault();
    setBusy(true);
    setMsg(null);
    const payload = {
      ...form,
      basic_salary: form.basic_salary || 0,
      join_date: form.join_date || null,
      left_date: form.left_date || null,
      allowances: form.allowances.filter((a) => a.name.trim() && a.amount !== ""),
    };
    try {
      if (form.id) await payrollApi.updateEmployee(form.id, payload);
      else await payrollApi.createEmployee(payload);
      setForm(null);
      await loadEmployees();
    } catch (err) {
      fail(err, "Could not save the employee.");
    } finally {
      setBusy(false);
    }
  };

  const deleteEmployee = (emp) => {
    if (!window.confirm(`Delete ${emp.full_name} from payroll? Payrolls already paid to them are kept.`)) return;
    act(async () => {
      await payrollApi.deleteEmployee(emp.id);
      await loadEmployees();
    }, `${emp.full_name} was removed from payroll.`);
  };

  const restoreEmployee = (emp) => act(async () => {
    await payrollApi.restoreEmployee(emp.id);
    await loadEmployees();
  }, `${emp.full_name} was restored.`);

  const importStaff = async () => {
    setBusy(true);
    try {
      const { data } = await payrollApi.importStaff();
      await loadEmployees();
      setMsg({ type: "success", text: `Added ${data.added} staff account(s). Now set their salaries.` });
    } catch (e) {
      fail(e, "Could not import staff.");
    } finally {
      setBusy(false);
    }
  };

  const field = (name, text, type = "text", extra = {}) => (
    <div className="col-md-6">
      <label className="form-label">{text}</label>
      <input type={type} className="form-control" value={form[name] ?? ""} {...extra}
        onChange={(e) => setForm({ ...form, [name]: e.target.value })} />
    </div>
  );

  const setAllowance = (index, patch) =>
    setForm({ ...form, allowances: form.allowances.map((a, i) => (i === index ? { ...a, ...patch } : a)) });

  const gross = (e) => Number(e.basic_salary) + e.allowances.reduce((t, a) => t + Number(a.amount), 0);

  return (
    <div>
      <Breadcrumb items={[{ label: "Staff" }, { label: "Payroll", href: "#" }]} />
      <div className="page-header">
        <div>
          <h1 className="page-title">Payroll</h1>
          <p className="page-subtitle">Pay all employees, and see what the school makes</p>
        </div>
      </div>

      {msg && (
        <div className={`alert alert-${msg.type} alert-dismissible`}>
          {msg.text}
          <button type="button" className="btn-close" onClick={() => setMsg(null)}></button>
        </div>
      )}

      <ul className="nav nav-tabs mb-3">
        {TABS.map(([key, text, icon]) => (
          <li className="nav-item" key={key}>
            <button type="button" className={`nav-link ${tab === key ? "active" : ""}`} onClick={() => setTab(key)}>
              <i className={`bi ${icon} me-1`}></i>{text}
            </button>
          </li>
        ))}
      </ul>

      {tab === "payroll" && (
        <>
          <div className="d-flex flex-wrap gap-2 mb-3">
            <select className="form-select" style={{ width: "auto" }} value={month} onChange={(e) => setMonth(Number(e.target.value))}>
              {MONTHS.map((m, i) => <option key={m} value={i + 1}>{m}</option>)}
            </select>
            <input type="number" className="form-control" style={{ width: 110 }} value={year}
              onChange={(e) => setYear(Number(e.target.value))} />
            <button className="btn btn-primary" disabled={busy}
              onClick={() => act(() => payrollApi.prepare(year, month))}>
              <i className="bi bi-calculator me-1"></i>
              {monthRuns.some((r) => r.status === "DRAFT") ? "Recalculate draft" : "Prepare payroll"}
            </button>
          </div>

          {monthRuns.length === 0 && (
            <div className="text-muted">No payroll for {label} yet. Prepare it to preview before paying.</div>
          )}

          {monthRuns.map((run, index) => (
            <div className="table-wrap mb-4" key={run.id}>
              <div className="table-wrap__header d-flex flex-wrap justify-content-between align-items-center gap-2">
                <div>
                  <strong>{label}{index > 0 ? ` - additional payment ${index}` : ""}</strong>{" "}
                  <span className={`badge ${run.status === "PAID" ? "badge-success" : "badge-gold"}`}>
                    {run.status === "PAID" ? "Paid" : "Preview - not paid"}
                  </span>
                  <div className="small text-muted">{run.items.length} employee(s), total KES {kes(run.total)}</div>
                </div>
                <div className="d-flex flex-wrap gap-2">
                  <button className="btn btn-sm btn-outline-primary" onClick={() => downloadPdf(run)}>
                    <i className="bi bi-file-earmark-pdf me-1"></i>PDF
                  </button>
                  <button className="btn btn-sm btn-outline-secondary" onClick={() => downloadCsv(run)}>
                    <i className="bi bi-filetype-csv me-1"></i>Excel (CSV)
                  </button>
                  {run.status === "DRAFT" && (
                    <>
                      <button className="btn btn-sm btn-outline-danger" disabled={busy}
                        onClick={() => window.confirm("Delete this draft?") && act(() => payrollApi.discard(run.id))}>
                        Delete draft
                      </button>
                      <button className="btn btn-sm btn-success" disabled={busy || !run.items.length}
                        onClick={() => window.confirm(`Mark KES ${kes(run.total)} for ${label} as PAID? This cannot be undone.`)
                          && act(() => payrollApi.markPaid(run.id), "Payroll marked as paid.")}>
                        <i className="bi bi-check2-circle me-1"></i>Mark as paid
                      </button>
                    </>
                  )}
                </div>
              </div>
              <div className="table-responsive">
                <table className="table table-sm mb-0">
                  <thead>
                    <tr>{HEAD.map((h) => <th key={h}>{h}</th>)}{run.status === "DRAFT" && <th></th>}</tr>
                  </thead>
                  <tbody>
                    {run.items.map((i, n) => (
                      <tr key={i.id}>
                        <td>{n + 1}</td><td>{i.full_name}</td><td>{i.job_title || "-"}</td>
                        <td>{i.pay_account || "-"}</td><td>{kes(i.basic_salary)}</td>
                        <td>{i.allowances.map((a) => `${a.name} ${kes(a.amount)}`).join(", ") || "-"}</td>
                        <td style={{ whiteSpace: "nowrap" }}>
                          {run.status === "DRAFT" ? (
                            <input type="number" min="0" max={i.days_in_month} className="form-control form-control-sm d-inline-block"
                              style={{ width: 70 }} key={i.days_paid} defaultValue={i.days_paid}
                              onBlur={(e) => setDays(run, i, e.target.value)} />
                          ) : i.days_paid}
                          {" "}/ {i.days_in_month}
                        </td>
                        <td className="fw-semibold">{kes(i.net_pay)}</td>
                        {run.status === "DRAFT" && (
                          <td>
                            <button className="btn btn-sm btn-light" title="Leave out of this payroll" disabled={busy}
                              onClick={() => act(() => payrollApi.updateItem(run.id, { item_id: i.id, remove: true }))}>
                              <i className="bi bi-trash text-danger"></i>
                            </button>
                          </td>
                        )}
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </div>
          ))}
        </>
      )}

      {tab === "employees" && (
        <>
          <div className="d-flex flex-wrap gap-2 mb-3">
            <button className="btn btn-primary" onClick={() => setForm({ ...emptyEmployee })}>
              <i className="bi bi-plus-lg me-1"></i>Add employee / worker
            </button>
            <button className="btn btn-outline-primary" onClick={importStaff} disabled={busy}>
              <i className="bi bi-person-check me-1"></i>Import staff accounts
            </button>
            <button className="btn btn-link ms-auto" onClick={() => setShowRemoved((v) => !v)}>
              {showRemoved ? "Back to employees" : "Show deleted"}
            </button>
          </div>
          <div className="table-wrap table-responsive">
            <table className="table table-sm mb-0">
              <thead><tr><th>Name</th><th>Job</th><th>Phone</th><th>Salary</th><th>With allowances</th><th>Joined</th><th>Status</th><th></th></tr></thead>
              <tbody>
                {employees.map((e) => (
                  <tr key={e.id}>
                    <td>{e.full_name}</td><td>{e.job_title || "-"}</td><td>{e.phone || "-"}</td>
                    <td>{kes(e.basic_salary)}</td><td>{kes(gross(e))}</td><td>{e.join_date || "-"}</td>
                    <td><span className={`badge ${e.is_active ? "badge-success" : "badge-neutral"}`}>{e.is_active ? "Active" : "Left"}</span></td>
                    <td style={{ whiteSpace: "nowrap" }}>
                      {showRemoved ? (
                        <button className="btn btn-sm btn-outline-success" disabled={busy} onClick={() => restoreEmployee(e)}>
                          <i className="bi bi-arrow-counterclockwise me-1"></i>Restore
                        </button>
                      ) : (
                        <>
                          <button className="btn btn-sm btn-outline-secondary me-1" title="Edit" onClick={() => setForm({ ...e })}>
                            <i className="bi bi-pencil"></i>
                          </button>
                          <button className="btn btn-sm btn-outline-danger" title="Delete" disabled={busy}
                            onClick={() => deleteEmployee(e)}>
                            <i className="bi bi-trash"></i>
                          </button>
                        </>
                      )}
                    </td>
                  </tr>
                ))}
                {!employees.length && <tr><td colSpan="8" className="text-muted text-center">{showRemoved ? "No deleted employees." : "No employees yet."}</td></tr>}
              </tbody>
            </table>
          </div>
        </>
      )}

      {tab === "report" && (
        <ProfitReport report={report} year={year} setYear={setYear} />
      )}

      <Modal show={!!form} onClose={() => setForm(null)} title={form?.id ? "Edit employee" : "Add employee"} size="lg">
        {form && (
          <form onSubmit={saveEmployee}>
            {msg?.type === "danger" && <div className="alert alert-danger py-2">{msg.text}</div>}
            <div className="row g-3">
              {field("full_name", "Full name", "text", { required: true })}
              {field("job_title", "Job (e.g. Cook, Teacher)")}
              {field("phone", "Phone")}
              {field("pay_account", "Pay to (M-Pesa no. or bank account)")}
              {field("basic_salary", "Monthly salary (KES)", "number", { min: 0, step: "0.01" })}
              {field("join_date", "Join date (leave blank for existing staff)", "date")}
              {field("left_date", "Left on (only if they left)", "date")}
              <div className="col-md-6 d-flex align-items-end">
                <label className="form-check">
                  <input type="checkbox" className="form-check-input" checked={form.is_active}
                    onChange={(e) => setForm({ ...form, is_active: e.target.checked })} />
                  <span className="form-check-label">Still employed</span>
                </label>
              </div>
              <div className="col-12">
                <label className="form-label">Allowances</label>
                {form.allowances.map((a, i) => (
                  <div className="d-flex gap-2 mb-2" key={i}>
                    <input className="form-control" placeholder="Name, e.g. House" value={a.name}
                      onChange={(e) => setAllowance(i, { name: e.target.value })} />
                    <input type="number" min="0" step="0.01" className="form-control" placeholder="KES" value={a.amount}
                      onChange={(e) => setAllowance(i, { amount: e.target.value })} />
                    <button type="button" className="btn btn-light"
                      onClick={() => setForm({ ...form, allowances: form.allowances.filter((_, x) => x !== i) })}>
                      <i className="bi bi-x-lg"></i>
                    </button>
                  </div>
                ))}
                <button type="button" className="btn btn-sm btn-outline-primary"
                  onClick={() => setForm({ ...form, allowances: [...form.allowances, { name: "", amount: "" }] })}>
                  <i className="bi bi-plus-lg me-1"></i>Add allowance
                </button>
              </div>
            </div>
            <div className="d-flex justify-content-end gap-2 mt-4">
              <button type="button" className="btn btn-secondary" onClick={() => setForm(null)}>Cancel</button>
              <button type="submit" className="btn btn-success" disabled={busy}>Save</button>
            </div>
          </form>
        )}
      </Modal>
    </div>
  );
}

const SERIES = [
  ["revenue", "Revenue", "#2563eb"],
  ["expenses", "Expenses", "#ea580c"],
  ["payroll", "Payroll", "#7c3aed"],
  ["profit", "Profit", "#16a34a"],
];

// Grouped bars per month, drawn as SVG so no chart library is needed.
// A loss is drawn below the zero line.
function Chart({ months }) {
  const W = 960, H = 320, left = 70, top = 10, bottom = 28;
  const values = months.flatMap((m) => SERIES.map(([k]) => m[k]));
  const max = Math.max(1, ...values);
  const min = Math.min(0, ...values);
  const y = (v) => top + ((max - v) / (max - min)) * (H - top - bottom);
  const groupW = (W - left) / 12;
  const barW = (groupW - 12) / SERIES.length;
  const ticks = [max, max / 2, 0, ...(min < 0 ? [min] : [])];
  return (
    <div style={{ overflowX: "auto" }}>
      <svg viewBox={`0 0 ${W} ${H}`} style={{ width: "100%", minWidth: 640 }} role="img" aria-label="Revenue, expenses, payroll and profit by month">
        {ticks.map((t) => (
          <g key={t}>
            <line x1={left} x2={W} y1={y(t)} y2={y(t)} stroke={t === 0 ? "#9ca3af" : "#e5e7eb"} />
            <text x={left - 8} y={y(t) + 4} textAnchor="end" fontSize="11" fill="#6b7280">{kes(Math.round(t))}</text>
          </g>
        ))}
        {months.map((m, i) => (
          <g key={m.month}>
            {SERIES.map(([key, name, color], s) => (
              <rect key={key} x={left + i * groupW + 6 + s * barW} width={Math.max(1, barW - 1)}
                y={Math.min(y(m[key]), y(0))} height={Math.abs(y(m[key]) - y(0))}
                fill={key === "profit" && m[key] < 0 ? "#dc2626" : color}>
                <title>{`${MONTHS[i]} ${name}: KES ${kes(m[key])}`}</title>
              </rect>
            ))}
            <text x={left + i * groupW + groupW / 2} y={H - 8} textAnchor="middle" fontSize="11" fill="#6b7280">
              {MONTHS[i].slice(0, 3)}
            </text>
          </g>
        ))}
      </svg>
    </div>
  );
}

function ProfitReport({ report, year, setYear }) {
  const yearInput = (
    <input type="number" className="form-control" style={{ width: 110 }} value={year}
      onChange={(e) => setYear(Number(e.target.value))} aria-label="Year" />
  );
  if (!report) return <div>{yearInput}<div className="mt-3 text-muted">Loading...</div></div>;

  const t = report.totals;
  const HEAD = ["Month", "Fees", "Other income", "Revenue", "Expenses", "Payroll", "Profit"];
  const cols = ["fees", "other_income", "revenue", "expenses", "payroll", "profit"];
  const body = report.months.map((m) => [MONTHS[m.month - 1], ...cols.map((c) => kes(m[c]))]);
  const foot = ["TOTAL", ...cols.map((c) => kes(t[c]))];

  return (
    <>
      <div className="d-flex flex-wrap gap-2 mb-3">
        {yearInput}
        <button className="btn btn-outline-primary" onClick={() => downloadTablePdf({
          title: `REVENUE, EXPENSES AND PROFIT - ${report.year}`,
          summary: [["Revenue", kes(t.revenue)], ["Expenses + Payroll", kes(t.expenses + t.payroll)], ["Profit", kes(t.profit)]],
          head: HEAD, body, foot, rightFrom: 1, filename: `profit_report_${report.year}.pdf`,
        })}>
          <i className="bi bi-file-earmark-pdf me-1"></i>Download PDF
        </button>
      </div>

      <div className="row g-2 mb-3">
        {SERIES.map(([key, name, color]) => (
          <div className="col-6 col-md-3" key={key}>
            <div className="border rounded p-3">
              <div className="small text-muted">
                <span style={{ display: "inline-block", width: 10, height: 10, background: color, borderRadius: 2, marginRight: 6 }}></span>
                {name}
              </div>
              <div className={`fw-bold ${key === "profit" && t[key] < 0 ? "text-danger" : ""}`}>KES {kes(t[key])}</div>
            </div>
          </div>
        ))}
      </div>

      <div className="table-wrap p-3 mb-3"><Chart months={report.months} /></div>

      <div className="table-wrap table-responsive">
        <table className="table table-sm mb-0">
          <thead><tr>{HEAD.map((h) => <th key={h}>{h}</th>)}</tr></thead>
          <tbody>
            {body.map((r) => <tr key={r[0]}>{r.map((c, i) => <td key={i}>{c}</td>)}</tr>)}
            <tr className="fw-bold">{foot.map((c, i) => <td key={i}>{c}</td>)}</tr>
          </tbody>
        </table>
      </div>
      <p className="small text-muted mt-2">
        Profit = money received - expenses - paid payrolls. Don't also record salaries under Expenses, or they are counted twice.
      </p>
    </>
  );
}