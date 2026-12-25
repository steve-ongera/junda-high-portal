// pages/admin/SecurityMonitor.jsx
import { useEffect, useState, useCallback } from "react";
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
          <p className="page-subtitle">Login attempts, account lockouts, and account recovery</p>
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
        </div>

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

      <div className="card mt-3" style={{ background: "var(--bg-app)" }}>
        <div className="card-body" style={{ padding: "0.75rem 1.25rem" }}>
          <div style={{ display: "flex", alignItems: "flex-start", gap: "0.75rem", fontSize: "var(--fs-sm)", flexWrap: "wrap" }}>
            <i className="bi bi-info-circle" style={{ color: "var(--blue-700)", fontSize: "1.1rem", marginTop: "0.1rem" }}></i>
            <span style={{ color: "var(--ink-600)" }}>
              <strong>About this page:</strong> This monitor tracks all login attempts including OTP verification.
              Accounts are automatically locked after multiple failed attempts. Use the <strong>Locked Accounts</strong> tab
              (or the Unlock button on a lockout entry in the log) to unlock users when needed.
            </span>
          </div>
        </div>
      </div>
    </div>
  );
}