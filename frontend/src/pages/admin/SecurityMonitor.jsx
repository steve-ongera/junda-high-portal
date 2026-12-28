// pages/admin/SecurityMonitor.jsx
import { Fragment, useEffect, useState, useCallback } from "react";
import { securityApi } from "../../services/api";
import Breadcrumb from "../../components/Breadcrumb";
import TableSkeleton from "../../components/TableSkeleton";

const RESULT_CONFIG = {
  SUCCESS: { className: "badge-success", label: "Success", icon: "bi-check-circle" },
  OTP_SUCCESS: { className: "badge-success", label: "OTP Verified", icon: "bi-shield-check" },
  OTP_SENT: { className: "badge-blue", label: "OTP Sent", icon: "bi-send" },
  BAD_PASSWORD: { className: "badge-warning", label: "Bad Password", icon: "bi-x-circle" },
  UNKNOWN_USER: { className: "badge-warning", label: "Unknown Username", icon: "bi-question-circle" },
  INVALID_FORMAT: { className: "badge-warning", label: "Invalid Format", icon: "bi-exclamation-circle" },
  OTP_FAILED: { className: "badge-warning", label: "OTP Failed", icon: "bi-shield-x" },
  ACCOUNT_LOCKED: { className: "badge-danger", label: "Account Locked", icon: "bi-lock" },
};

const ROLE_BADGE = {
  ADMIN: "badge-danger", TEACHER: "badge-blue", STUDENT: "badge-success",
  PARENT: "badge-gold", FINANCE: "badge-neutral",
};

const ROLE_ICON = {
  ADMIN: "bi-shield-lock", TEACHER: "bi-person-workspace", STUDENT: "bi-person",
  PARENT: "bi-people", FINANCE: "bi-cash-stack",
};

const PAGE_SIZE = 30;

const tabStyle = (active) => ({
  flex: 1,
  padding: "0.85rem 1.25rem",
  border: "none",
  background: "transparent",
  borderBottom: active ? "3px solid var(--blue-700)" : "3px solid transparent",
  color: active ? "var(--blue-700)" : "var(--ink-600)",
  fontWeight: 600,
  fontSize: "var(--fs-sm)",
  cursor: "pointer",
  display: "flex",
  alignItems: "center",
  justifyContent: "center",
  gap: "0.5rem",
  transition: "all 0.15s ease",
});

const fmtTime = (value) =>
  new Date(value).toLocaleString("en-KE", {
    month: "short", day: "numeric", hour: "2-digit", minute: "2-digit",
  });

// Builds [1, "…", 4, 5, 6, "…", 20] style page lists
function pageWindow(current, total) {
  if (total <= 7) return Array.from({ length: total }, (_, i) => i + 1);
  const pages = new Set([1, total, current, current - 1, current + 1]);
  const sorted = [...pages].filter((p) => p >= 1 && p <= total).sort((a, b) => a - b);
  const out = [];
  sorted.forEach((p, i) => {
    if (i > 0 && p - sorted[i - 1] > 1) out.push("…");
    out.push(p);
  });
  return out;
}

const ACTION_CONFIG = {
  CREATE: { className: "badge-success", label: "Created" },
  UPDATE: { className: "badge-blue", label: "Updated" },
  DELETE: { className: "badge-danger", label: "Deleted" },
  ACTION: { className: "badge-neutral", label: "Action" },
  LOGIN: { className: "badge-success", label: "Logged in" },
  LOGIN_FAILED: { className: "badge-warning", label: "Failed login" },
  DENIED: { className: "badge-danger", label: "Access denied" },
  FAILED: { className: "badge-warning", label: "Failed request" },
};

const DEVICE_ICON = { Desktop: "bi-pc-display", Mobile: "bi-phone", Tablet: "bi-tablet" };

const EMPTY_FILTERS = { search: "", action: "", model_name: "", date_from: "", date_to: "" };

const fmtFull = (value) =>
  new Date(value).toLocaleString("en-KE", {
    year: "numeric", month: "short", day: "numeric", hour: "2-digit", minute: "2-digit", second: "2-digit",
  });

const show = (v) => (v === null || v === undefined || v === "" ? "—" : String(v));

const activeParams = (filters) => Object.fromEntries(Object.entries(filters).filter(([, v]) => v));

function AuditDetails({ entry }) {
  const changes = Object.entries(entry.changes || {});
  return (
    <div style={{ padding: "0.75rem 1.25rem", background: "var(--bg-app)", fontSize: "var(--fs-sm)" }}>
      {changes.length > 0 && (
        <table className="table table-sm mb-2">
          <thead><tr><th>Field</th><th>Before</th><th>After</th></tr></thead>
          <tbody>
            {changes.map(([field, [before, after]]) => (
              <tr key={field}>
                <td>{field.replace(/_/g, " ")}</td>
                <td style={{ wordBreak: "break-word" }}>{show(before)}</td>
                <td style={{ wordBreak: "break-word" }}>{show(after)}</td>
              </tr>
            ))}
          </tbody>
        </table>
      )}
      <div className="text-muted-soft" style={{ wordBreak: "break-word" }}>
        Request: {entry.method} {entry.path}{entry.status_code ? ` (status ${entry.status_code})` : ""}
        {entry.object_id ? ` · Record ID: ${entry.object_id}` : ""}
        <br />Browser signature: {entry.user_agent || "—"}
      </div>
    </div>
  );
}

function AuditLogTab({ reloadKey }) {
  const [filters, setFilters] = useState(EMPTY_FILTERS);
  const [applied, setApplied] = useState(EMPTY_FILTERS);
  const [page, setPage] = useState(1);
  const [rows, setRows] = useState([]);
  const [total, setTotal] = useState(0);
  const [areas, setAreas] = useState([]);
  const [openId, setOpenId] = useState(null);
  const [loading, setLoading] = useState(true);
  const [exporting, setExporting] = useState(false);
  const [error, setError] = useState("");

  // wait for typing to stop, then filter from page 1
  useEffect(() => {
    const t = setTimeout(() => { setApplied(filters); setPage(1); }, 350);
    return () => clearTimeout(t);
  }, [filters]);

  useEffect(() => {
    securityApi.auditAreas().then(({ data }) => setAreas(data)).catch(() => setAreas([]));
  }, [reloadKey]);

  useEffect(() => {
    let current = true; // ignore a slow reply to an older filter
    setLoading(true);
    setError("");
    securityApi.auditLogs({ ...activeParams(applied), page, page_size: PAGE_SIZE })
      .then(({ data }) => {
        if (!current) return;
        setRows(data.results || data);
        setTotal(data.count ?? (data.results || data).length);
      })
      .catch(() => current && setError("Could not load the audit log."))
      .finally(() => current && setLoading(false));
    return () => { current = false; };
  }, [applied, page, reloadKey]);

  const totalPages = Math.max(1, Math.ceil(total / PAGE_SIZE));
  const set = (name) => (e) => setFilters((f) => ({ ...f, [name]: e.target.value }));

  // exports everything matching the filters, up to 5,000 entries
  const exportCsv = async () => {
    setExporting(true);
    try {
      const all = [];
      for (let p = 1; p <= 25; p += 1) {
        const { data } = await securityApi.auditLogs({ ...activeParams(applied), page: p, page_size: 200 });
        all.push(...(data.results || data));
        if (!data.next) break;
      }
      // the leading quote stops spreadsheet programs treating a value as a formula
      const cell = (v) => `"${String(v ?? "").replace(/^([=+\-@])/, "'$1").replace(/"/g, '""')}"`;
      const lines = [
        ["Time", "User", "Role", "Action", "Area", "Record", "IP address", "Device", "Browser", "System", "Changes"],
        ...all.map((r) => [fmtFull(r.created_at), r.user_name || "System", r.user_role, r.action_label,
          r.model_name, r.object_repr, r.ip_address, r.device_type, r.browser, r.os_name,
          Object.entries(r.changes || {}).map(([k, [a, b]]) => `${k}: ${show(a)} -> ${show(b)}`).join("; ")]),
      ];
      const url = URL.createObjectURL(new Blob(["\ufeff" + lines.map((l) => l.map(cell).join(",")).join("\r\n")],
        { type: "text/csv;charset=utf-8;" }));
      const a = document.createElement("a");
      a.href = url;
      a.download = "audit_log.csv";
      a.click();
      URL.revokeObjectURL(url);
    } catch {
      setError("Could not export the audit log.");
    } finally {
      setExporting(false);
    }
  };

  return (
    <>
      <div style={{ padding: "1rem 1.25rem", borderBottom: "1px solid var(--border-color)", display: "flex", flexWrap: "wrap", gap: "0.75rem", alignItems: "center" }}>
        <input type="text" className="form-control" style={{ flex: 1, minWidth: 200 }}
          placeholder="Search person, record, IP, browser..." value={filters.search} onChange={set("search")} />
        <select className="form-select" style={{ width: "auto" }} value={filters.action} onChange={set("action")}>
          <option value="">All actions</option>
          {Object.entries(ACTION_CONFIG).map(([key, cfg]) => <option key={key} value={key}>{cfg.label}</option>)}
        </select>
        <select className="form-select" style={{ width: "auto" }} value={filters.model_name} onChange={set("model_name")}>
          <option value="">All areas</option>
          {areas.map((name) => <option key={name} value={name}>{name}</option>)}
        </select>
        <input type="date" className="form-control" style={{ width: "auto" }} title="From" aria-label="From date"
          value={filters.date_from} onChange={set("date_from")} />
        <input type="date" className="form-control" style={{ width: "auto" }} title="To" aria-label="To date"
          value={filters.date_to} onChange={set("date_to")} />
        {Object.values(filters).some(Boolean) && (
          <button type="button" className="btn btn-sm btn-light" onClick={() => setFilters(EMPTY_FILTERS)}>
            <i className="bi bi-x-lg"></i> Clear
          </button>
        )}
        <button type="button" className="btn btn-sm btn-outline-primary" disabled={exporting || !total} onClick={exportCsv}>
          <i className="bi bi-download me-1"></i>{exporting ? "Exporting..." : "CSV"}
        </button>
      </div>

      {error && <div className="alert alert-danger m-3">{error}</div>}

      {loading ? (
        <TableSkeleton rows={8} columns={7} />
      ) : rows.length === 0 ? (
        <div className="empty-state">
          <i className="bi bi-journal-text"></i>
          <h6>No activity found</h6>
          <p className="text-muted-soft">Changes made in the system will appear here.</p>
        </div>
      ) : (
        <div className="table-responsive">
          <table className="table table-hover mb-0">
            <thead>
              <tr><th>Time</th><th>Who</th><th>Action</th><th>What was affected</th><th>IP Address</th><th>Device / Browser</th><th></th></tr>
            </thead>
            <tbody>
              {rows.map((r) => {
                const cfg = ACTION_CONFIG[r.action] || { className: "badge-neutral", label: r.action };
                const open = openId === r.id;
                return (
                  <Fragment key={r.id}>
                    <tr>
                      <td style={{ fontSize: "var(--fs-sm)", whiteSpace: "nowrap" }}>{fmtFull(r.created_at)}</td>
                      <td>
                        <div style={{ fontWeight: 600 }}>{r.user_name || "System / not signed in"}</div>
                        {r.user_role && <span className={`badge ${ROLE_BADGE[r.user_role] || "badge-neutral"}`}>{r.user_role}</span>}
                      </td>
                      <td><span className={`badge ${cfg.className}`}>{cfg.label}</span></td>
                      <td>
                        <div>{r.object_repr || "—"}</div>
                        <div className="text-muted-soft" style={{ fontSize: "var(--fs-xs)" }}>{r.model_name}</div>
                      </td>
                      <td style={{ fontFamily: "monospace", fontSize: "var(--fs-sm)" }}>{r.ip_address || "—"}</td>
                      <td style={{ fontSize: "var(--fs-sm)" }}>
                        <i className={`bi ${DEVICE_ICON[r.device_type] || "bi-cpu"} me-1`}></i>{r.device_type}
                        <div className="text-muted-soft" style={{ fontSize: "var(--fs-xs)" }}>{r.browser} · {r.os_name}</div>
                      </td>
                      <td className="text-end">
                        <button type="button" className="btn btn-sm btn-light" aria-expanded={open}
                          title={open ? "Hide details" : "View details"} onClick={() => setOpenId(open ? null : r.id)}>
                          <i className={`bi ${open ? "bi-chevron-up" : "bi-eye"}`}></i>
                        </button>
                      </td>
                    </tr>
                    {open && <tr><td colSpan="7" style={{ padding: 0 }}><AuditDetails entry={r} /></td></tr>}
                  </Fragment>
                );
              })}
            </tbody>
          </table>
        </div>
      )}

      {!loading && total > 0 && (
        <div className="table-wrap__footer" style={{ flexWrap: "wrap", gap: "0.75rem" }}>
          <span className="table-wrap__footer-info">
            <strong>{total.toLocaleString()}</strong> entries, page <strong>{page}</strong> of <strong>{totalPages}</strong> (newest first)
          </span>
          <div style={{ display: "flex", gap: "0.35rem" }}>
            <button type="button" className="btn btn-sm btn-light" disabled={page === 1} onClick={() => setPage(page - 1)}>
              <i className="bi bi-chevron-left"></i> Prev
            </button>
            <button type="button" className="btn btn-sm btn-light" disabled={page >= totalPages} onClick={() => setPage(page + 1)}>
              Next <i className="bi bi-chevron-right"></i>
            </button>
          </div>
        </div>
      )}
    </>
  );
}

export default function SecurityMonitor() {
  const [summary, setSummary] = useState(null);
  const [lockedUsers, setLockedUsers] = useState([]);
  const [attempts, setAttempts] = useState([]);
  const [totalAttempts, setTotalAttempts] = useState(0);
  const [page, setPage] = useState(1);

  const [loadingTop, setLoadingTop] = useState(true);       // stats + locked list
  const [loadingAttempts, setLoadingAttempts] = useState(true);
  const [unlockingId, setUnlockingId] = useState(null);
  const [unlockingAll, setUnlockingAll] = useState(false);

  const [resultFilter, setResultFilter] = useState("");
  const [search, setSearch] = useState("");
  const [debouncedSearch, setDebouncedSearch] = useState("");
  const [activeTab, setActiveTab] = useState("attempts");
  const [auditReload, setAuditReload] = useState(0);

  const totalPages = Math.max(1, Math.ceil(totalAttempts / PAGE_SIZE));

  // debounce the search box so we don't hit the API on every keystroke
  useEffect(() => {
    const t = setTimeout(() => setDebouncedSearch(search.trim()), 350);
    return () => clearTimeout(t);
  }, [search]);

  // any filter change goes back to page 1
  useEffect(() => {
    setPage(1);
  }, [debouncedSearch, resultFilter]);

  const loadTop = useCallback(async () => {
    setLoadingTop(true);
    try {
      const [summaryRes, lockedRes] = await Promise.all([
        securityApi.loginAttemptsSummary(),
        securityApi.lockedUsers(),
      ]);
      setSummary(summaryRes.data);
      setLockedUsers(lockedRes.data.results || lockedRes.data);
    } catch (error) {
      console.error("Failed to load security summary:", error);
    } finally {
      setLoadingTop(false);
    }
  }, []);

  const loadAttempts = useCallback(async () => {
    setLoadingAttempts(true);
    try {
      const res = await securityApi.loginAttempts({
        page,
        page_size: PAGE_SIZE,
        ...(resultFilter ? { result: resultFilter } : {}),
        ...(debouncedSearch ? { search: debouncedSearch } : {}),
      });
      const data = res.data;
      setAttempts(data.results || data);
      setTotalAttempts(data.count ?? (data.results || data).length);
    } catch (error) {
      // page past the end (e.g. after filters shrink the list) -> go back to page 1
      if (error?.response?.status === 404 && page > 1) setPage(1);
      else console.error("Failed to load login attempts:", error);
    } finally {
      setLoadingAttempts(false);
    }
  }, [page, resultFilter, debouncedSearch]);

  useEffect(() => { loadTop(); }, [loadTop]);
  useEffect(() => { loadAttempts(); }, [loadAttempts]);

  const refreshAll = async () => {
    setAuditReload((n) => n + 1);
    await Promise.all([loadTop(), loadAttempts()]);
  };

  const handleUnlock = async (userId) => {
    if (!window.confirm("Unlock this account? The user will be able to log in again immediately.")) return;
    setUnlockingId(userId);
    try {
      await securityApi.unlockUser(userId);
      await refreshAll();
    } catch (error) {
      window.alert(error?.response?.data?.detail || "Could not unlock this account.");
    } finally {
      setUnlockingId(null);
    }
  };

  const handleUnlockAll = async () => {
    if (!window.confirm(`Unlock all ${lockedUsers.length} locked account(s)?`)) return;
    setUnlockingAll(true);
    try {
      await securityApi.unlockAll();
      await refreshAll();
    } catch (error) {
      window.alert(error?.response?.data?.detail || "Could not unlock accounts.");
    } finally {
      setUnlockingAll(false);
    }
  };

  const clearFilters = () => {
    setSearch("");
    setResultFilter("");
  };

  const hasActiveFilters = search || resultFilter;
  const firstShown = totalAttempts === 0 ? 0 : (page - 1) * PAGE_SIZE + 1;
  const lastShown = Math.min(page * PAGE_SIZE, totalAttempts);

  const statValue = (v) =>
    loadingTop ? (
      <div className="skeleton skeleton-text" style={{ width: "60px", height: "28px" }}></div>
    ) : (v ?? "—");

  return (
    <div>
      <Breadcrumb items={[
        { label: "Dashboard", href: "/admin" },
        { label: "Security", href: "/admin/security" },
        { label: "Security Monitor", href: "#" },
      ]} />

      <div className="page-header">
        <div>
          <h1 className="page-title">Security Monitor</h1>
          <p className="page-subtitle">Activity audit log, login attempts, account lockouts and recovery</p>
        </div>
        <button className="btn btn-light" onClick={refreshAll} disabled={loadingTop || loadingAttempts}>
          <i className="bi bi-arrow-clockwise me-1"></i> Refresh
        </button>
      </div>

      {/* Stat Cards */}
      <div className="row g-3 mb-4">
        <div className="col-12 col-md-4">
          <div className="stat-card stat-card--danger">
            <i className="bi bi-x-circle"></i>
            <div>
              <div className="stat-card__value">{statValue(summary?.failed_last_24h)}</div>
              <div className="stat-card__label">Failed Attempts (24h)</div>
            </div>
          </div>
        </div>
        <div className="col-12 col-md-4">
          <div className="stat-card stat-card--gold">
            <i className="bi bi-lock"></i>
            <div>
              <div className="stat-card__value">{statValue(summary?.locked_accounts)}</div>
              <div className="stat-card__label">Locked Accounts</div>
            </div>
          </div>
        </div>
        <div className="col-12 col-md-4">
          <div className="stat-card stat-card--success">
            <i className="bi bi-check-circle"></i>
            <div>
              <div className="stat-card__value">{statValue(summary?.successful_last_24h)}</div>
              <div className="stat-card__label">Successful Logins (24h)</div>
            </div>
          </div>
        </div>
      </div>

      <div className="table-wrap">
        {/* Tabs */}
        <div style={{
          display: "flex",
          borderBottom: "1px solid var(--border-color)",
          background: "var(--bg-app)",
          borderRadius: "var(--radius-lg) var(--radius-lg) 0 0",
        }}>
          <button type="button" onClick={() => setActiveTab("attempts")} style={tabStyle(activeTab === "attempts")}>
            <i className="bi bi-clock-history"></i>
            Login Attempt Log
            {totalAttempts > 0 && (
              <span className={`badge ${activeTab === "attempts" ? "badge-blue" : "badge-neutral"}`}>
                {totalAttempts.toLocaleString()}
              </span>
            )}
          </button>
          <button type="button" onClick={() => setActiveTab("locked")} style={tabStyle(activeTab === "locked")}>
            <i className="bi bi-lock"></i>
            Locked Accounts
            {lockedUsers.length > 0 && <span className="badge badge-danger">{lockedUsers.length}</span>}
          </button>
          <button type="button" onClick={() => setActiveTab("audit")} style={tabStyle(activeTab === "audit")}>
            <i className="bi bi-journal-text"></i>
            Audit Log
          </button>
        </div>

        {activeTab === "audit" && <AuditLogTab reloadKey={auditReload} />}

        {/* ---- Login Attempts Tab ---- */}
        {activeTab === "attempts" && (
          <>
            <div style={{
              padding: "1rem 1.25rem",
              borderBottom: "1px solid var(--border-color)",
              display: "flex", flexWrap: "wrap", gap: "0.75rem", alignItems: "center",
            }}>
              <div style={{ flex: 1, minWidth: "200px", position: "relative" }}>
                <i className="bi bi-search" style={{
                  position: "absolute", left: "0.85rem", top: "50%",
                  transform: "translateY(-50%)", color: "var(--ink-400)",
                }}></i>
                <input
                  type="text"
                  className="form-control"
                  placeholder="Search username or IP..."
                  value={search}
                  onChange={(e) => setSearch(e.target.value)}
                  style={{ paddingLeft: "2.4rem" }}
                />
              </div>
              <select
                className="form-select"
                value={resultFilter}
                onChange={(e) => setResultFilter(e.target.value)}
                style={{ width: "auto", minWidth: "180px" }}
              >
                <option value="">All results</option>
                {Object.entries(RESULT_CONFIG).map(([key, cfg]) => (
                  <option key={key} value={key}>{cfg.label}</option>
                ))}
              </select>
              {hasActiveFilters && (
                <button className="btn btn-sm btn-light" onClick={clearFilters}>
                  <i className="bi bi-x-lg"></i> Clear
                </button>
              )}
            </div>

            {hasActiveFilters && (
              <div style={{ padding: "0.5rem 1.25rem", borderBottom: "1px solid var(--border-color)" }}>
                <div className="d-flex flex-wrap gap-1">
                  {search && (
                    <span className="filter-chip">
                      Search: "{search}"
                      <button onClick={() => setSearch("")}><i className="bi bi-x"></i></button>
                    </span>
                  )}
                  {resultFilter && (
                    <span className="filter-chip">
                      Result: {RESULT_CONFIG[resultFilter]?.label || resultFilter}
                      <button onClick={() => setResultFilter("")}><i className="bi bi-x"></i></button>
                    </span>
                  )}
                </div>
              </div>
            )}

            {loadingAttempts ? (
              <TableSkeleton rows={8} columns={6} />
            ) : attempts.length === 0 ? (
              <div className="empty-state">
                <i className="bi bi-shield-check"></i>
                <h6>No login attempts found</h6>
                <p className="text-muted-soft">
                  {hasActiveFilters
                    ? "No attempts match your filters. Try adjusting your search criteria."
                    : "Login attempts will appear here."}
                </p>
              </div>
            ) : (
              <div className="table-responsive">
                <table className="table table-hover mb-0">
                  <thead>
                    <tr>
                      <th>Time</th>
                      <th>Username Attempted</th>
                      <th>Matched User</th>
                      <th>IP Address</th>
                      <th>Result</th>
                      <th className="text-end">Action</th>
                    </tr>
                  </thead>
                  <tbody>
                    {attempts.map((a) => {
                      const cfg = RESULT_CONFIG[a.result] || { className: "badge-neutral", label: a.result, icon: "bi-question" };
                      return (
                        <tr key={a.id}>
                          <td style={{ fontSize: "var(--fs-sm)", color: "var(--ink-600)", whiteSpace: "nowrap" }}>
                            {fmtTime(a.created_at)}
                          </td>
                          <td>
                            <span style={{ fontWeight: 600, color: "var(--ink-900)", fontSize: "var(--fs-sm)" }}>
                              {a.username_attempted}
                            </span>
                          </td>
                          <td>
                            {a.user_full_name ? (
                              <div>
                                <span style={{ fontWeight: 500, color: "var(--ink-900)" }}>{a.user_full_name}</span>
                                <span className={`badge ${ROLE_BADGE[a.user_role] || "badge-neutral"} ms-2`}>
                                  <i className={`bi ${ROLE_ICON[a.user_role] || "bi-person"} me-1`}></i>
                                  {a.user_role}
                                </span>
                              </div>
                            ) : (
                              <span className="text-muted-soft">—</span>
                            )}
                          </td>
                          <td>
                            {a.ip_address ? (
                              <span style={{ fontFamily: "monospace", fontSize: "var(--fs-sm)", color: "var(--ink-600)" }}>
                                {a.ip_address}
                              </span>
                            ) : (
                              <span className="text-muted-soft">—</span>
                            )}
                          </td>
                          <td>
                            <span className={`badge ${cfg.className}`}>
                              <i className={`bi ${cfg.icon} me-1`}></i>
                              {cfg.label}
                            </span>
                          </td>
                          <td className="text-end">
                            {a.result === "ACCOUNT_LOCKED" && a.user ? (
                              <button
                                className="btn btn-sm btn-outline-danger"
                                disabled={unlockingId === a.user}
                                onClick={() => handleUnlock(a.user)}
                              >
                                <i className="bi bi-unlock me-1"></i>
                                {unlockingId === a.user ? "Unlocking..." : "Unlock"}
                              </button>
                            ) : (
                              <span className="text-muted-soft">—</span>
                            )}
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            )}

            {/* Pagination footer */}
            {!loadingAttempts && totalAttempts > 0 && (
              <div className="table-wrap__footer" style={{ flexWrap: "wrap", gap: "0.75rem" }}>
                <span className="table-wrap__footer-info">
                  Showing <strong>{firstShown.toLocaleString()}–{lastShown.toLocaleString()}</strong> of{" "}
                  <strong>{totalAttempts.toLocaleString()}</strong> attempts (newest first)
                </span>

                <div style={{ display: "flex", gap: "0.35rem", alignItems: "center", flexWrap: "wrap" }}>
                  <button className="btn btn-sm btn-light" disabled={page === 1} onClick={() => setPage(1)} title="Latest">
                    <i className="bi bi-chevron-double-left"></i>
                  </button>
                  <button className="btn btn-sm btn-light" disabled={page === 1} onClick={() => setPage((p) => p - 1)}>
                    <i className="bi bi-chevron-left"></i> Prev
                  </button>

                  {pageWindow(page, totalPages).map((p, i) =>
                    p === "…" ? (
                      <span key={`gap-${i}`} style={{ padding: "0 0.25rem", color: "var(--ink-400)" }}>…</span>
                    ) : (
                      <button
                        key={p}
                        className={`btn btn-sm ${p === page ? "btn-primary" : "btn-light"}`}
                        onClick={() => setPage(p)}
                      >
                        {p}
                      </button>
                    )
                  )}

                  <button className="btn btn-sm btn-light" disabled={page === totalPages} onClick={() => setPage((p) => p + 1)}>
                    Next <i className="bi bi-chevron-right"></i>
                  </button>
                  <button className="btn btn-sm btn-light" disabled={page === totalPages} onClick={() => setPage(totalPages)} title="Oldest">
                    <i className="bi bi-chevron-double-right"></i>
                  </button>
                </div>
              </div>
            )}
          </>
        )}

        {/* ---- Locked Accounts Tab ---- */}
        {activeTab === "locked" && (
          <>
            {loadingTop ? (
              <TableSkeleton rows={3} columns={5} />
            ) : lockedUsers.length === 0 ? (
              <div className="empty-state">
                <i className="bi bi-shield-check" style={{ color: "var(--success-600)" }}></i>
                <h6>No locked accounts</h6>
                <p className="text-muted-soft">All user accounts are currently accessible. No action needed.</p>
              </div>
            ) : (
              <>
                <div style={{
                  padding: "0.75rem 1.25rem",
                  borderBottom: "1px solid var(--border-color)",
                  display: "flex", justifyContent: "flex-end",
                }}>
                  <button className="btn btn-sm btn-danger" disabled={unlockingAll} onClick={handleUnlockAll}>
                    {unlockingAll ? (
                      <>
                        <span className="spinner-border spinner-border-sm me-1" role="status" aria-hidden="true"></span>
                        Unlocking all...
                      </>
                    ) : (
                      <>
                        <i className="bi bi-unlock me-1"></i>
                        Unlock all ({lockedUsers.length})
                      </>
                    )}
                  </button>
                </div>

                <div className="table-responsive">
                  <table className="table table-hover mb-0">
                    <thead>
                      <tr>
                        <th>User</th>
                        <th>Role</th>
                        <th className="text-center">Failed Attempts</th>
                        <th>Locked Until</th>
                        <th className="text-end">Action</th>
                      </tr>
                    </thead>
                    <tbody>
                      {lockedUsers.map((u) => (
                        <tr key={u.id}>
                          <td>
                            <div className="table-avatar-cell">
                              <div className="avatar-sm">{u.first_name?.[0]}{u.last_name?.[0]}</div>
                              <div>
                                <div className="cell-name">{u.first_name} {u.last_name}</div>
                                <div style={{ fontSize: "var(--fs-xs)", color: "var(--ink-400)" }}>@{u.username}</div>
                              </div>
                            </div>
                          </td>
                          <td>
                            <span className={`badge ${ROLE_BADGE[u.role] || "badge-neutral"}`}>
                              <i className={`bi ${ROLE_ICON[u.role] || "bi-person"} me-1`}></i>
                              {u.role}
                            </span>
                          </td>
                          <td className="text-center">
                            <span className="badge badge-danger">
                              <i className="bi bi-x-circle me-1"></i>
                              {u.failed_login_attempts}
                            </span>
                          </td>
                          <td style={{ fontSize: "var(--fs-sm)", color: "var(--ink-600)" }}>
                            {u.locked_until ? (
                              <span><i className="bi bi-clock me-1"></i>{fmtTime(u.locked_until)}</span>
                            ) : (
                              <span className="text-muted-soft">—</span>
                            )}
                          </td>
                          <td className="text-end">
                            <button
                              className="btn btn-sm btn-outline-danger"
                              disabled={unlockingId === u.id || unlockingAll}
                              onClick={() => handleUnlock(u.id)}
                            >
                              {unlockingId === u.id ? (
                                <>
                                  <span className="spinner-border spinner-border-sm me-1" role="status" aria-hidden="true"></span>
                                  Unlocking...
                                </>
                              ) : (
                                <>
                                  <i className="bi bi-unlock me-1"></i>
                                  Unlock
                                </>
                              )}
                            </button>
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>

                <div className="table-wrap__footer">
                  <span className="table-wrap__footer-info">
                    Showing <strong>{lockedUsers.length}</strong> locked account{lockedUsers.length !== 1 ? "s" : ""}
                  </span>
                  <span style={{ fontSize: "var(--fs-xs)", color: "var(--danger-600)" }}>
                    <i className="bi bi-exclamation-triangle me-1"></i>
                    Users will be able to log in after unlocking
                  </span>
                </div>
              </>
            )}
          </>
        )}
      </div>

      
    </div>
  );
}