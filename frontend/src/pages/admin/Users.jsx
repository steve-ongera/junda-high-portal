import { useEffect, useState, useCallback } from "react";
import api from "../../services/api";
import Breadcrumb from "../../components/Breadcrumb";
import TableSkeleton from "../../components/TableSkeleton";
import Pagination from "../../components/Pagination";
import Modal from "../../components/Modal";

const ROLE_OPTIONS = ["ADMIN","DIRECTOR", "TEACHER", "PARENT", "FINANCE" , "PRINCIPAL", "SECRETARY"]; // students are created via Admit Student

const ROLE_BADGE_COLORS = {
  ADMIN: "badge-danger",
  TEACHER: "badge-blue",
  PARENT: "badge-gold",
  FINANCE: "badge-success",
};

const ROLE_ICONS = {
  ADMIN: "bi-shield-lock",
  TEACHER: "bi-person-workspace",
  PARENT: "bi-people",
  FINANCE: "bi-cash-stack",
};

const emptyCreateForm = {
  username: "", first_name: "", last_name: "", email: "", phone_number: "", role: "TEACHER", password: "",
};

const emptyEditForm = {
  first_name: "",
  last_name: "",
  email: "",
  phone_number: "",
  national_id: "",
  role: "TEACHER",
  is_active_staff: true,
};

function errorText(err, fallback) {
  const data = err?.response?.data;
  if (!data) return fallback;
  if (typeof data === "string") return data;
  if (data.detail) return data.detail;
  if (typeof data === "object") {
    return Object.entries(data)
      .map(([field, errors]) => `${field}: ${Array.isArray(errors) ? errors.join(" ") : errors}`)
      .join(" | ");
  }
  return fallback;
}

// ===========================================================================
// Password input with eye toggle
// ===========================================================================
function PasswordInput({ value, onChange, required, placeholder, autoComplete }) {
  const [show, setShow] = useState(false);

  return (
    <div className="input-group">
      <input
        type={show ? "text" : "password"}
        className="form-control"
        required={required}
        placeholder={placeholder}
        autoComplete={autoComplete}
        value={value}
        onChange={onChange}
        style={{ borderRight: "none" }}
      />
      <button
        type="button"
        className="btn btn-outline-secondary"
        onClick={() => setShow((s) => !s)}
        tabIndex={-1}
        aria-label={show ? "Hide password" : "Show password"}
        title={show ? "Hide password" : "Show password"}
        style={{ borderLeft: "none" }}
      >
        <i className={`bi ${show ? "bi-eye-slash" : "bi-eye"}`}></i>
      </button>
    </div>
  );
}

// ===========================================================================
// Edit User modal
// ===========================================================================
function EditUserModal({ user, form, setForm, saving, error, onSave, onCancel }) {
  return (
    <>
      <div className="modal d-block" tabIndex="-1" role="dialog" style={{ zIndex: 1055 }}>
        <div className="modal-dialog modal-dialog-centered" role="document">
          <form className="modal-content" onSubmit={onSave}>
            <div className="modal-header">
              <h5 className="modal-title">Edit User — {user.username}</h5>
              <button type="button" className="btn-close" onClick={onCancel} aria-label="Close" />
            </div>
            <div className="modal-body">
              {error && <div className="alert alert-danger py-2 px-3">{error}</div>}

              <div className="row g-3">
                <div className="col-12">
                  <label className="form-label small text-muted">Username</label>
                  <input className="form-control" value={user.username} disabled />
                  <div className="form-text">Username is the login identity and can't be changed here.</div>
                </div>
                <div className="col-md-6">
                  <label className="form-label">First Name</label>
                  <input
                    className="form-control"
                    required
                    value={form.first_name}
                    onChange={(e) => setForm({ ...form, first_name: e.target.value })}
                  />
                </div>
                <div className="col-md-6">
                  <label className="form-label">Last Name</label>
                  <input
                    className="form-control"
                    required
                    value={form.last_name}
                    onChange={(e) => setForm({ ...form, last_name: e.target.value })}
                  />
                </div>
                <div className="col-md-6">
                  <label className="form-label">Role</label>
                  <select
                    className="form-select"
                    required
                    value={form.role}
                    onChange={(e) => setForm({ ...form, role: e.target.value })}
                  >
                    <option value="" disabled>Select role…</option>
                    {ROLE_OPTIONS.map((r) => (
                      <option key={r} value={r}>{r}</option>
                    ))}
                  </select>
                </div>
                <div className="col-md-6">
                  <label className="form-label">National ID</label>
                  <input
                    className="form-control"
                    value={form.national_id}
                    onChange={(e) => setForm({ ...form, national_id: e.target.value })}
                  />
                </div>
                <div className="col-md-6">
                  <label className="form-label">Email</label>
                  <input
                    type="email"
                    className="form-control"
                    value={form.email}
                    onChange={(e) => setForm({ ...form, email: e.target.value })}
                  />
                </div>
                <div className="col-md-6">
                  <label className="form-label">Phone</label>
                  <input
                    className="form-control"
                    value={form.phone_number}
                    onChange={(e) => setForm({ ...form, phone_number: e.target.value })}
                  />
                </div>
                <div className="col-12">
                  <div className="form-check">
                    <input
                      type="checkbox"
                      className="form-check-input"
                      id="editIsActiveStaff"
                      checked={form.is_active_staff}
                      onChange={(e) => setForm({ ...form, is_active_staff: e.target.checked })}
                    />
                    <label className="form-check-label" htmlFor="editIsActiveStaff">
                      Account active (unchecking suspends login access without deleting the account)
                    </label>
                  </div>
                </div>
              </div>
            </div>
            <div className="modal-footer">
              <button type="button" className="btn btn-outline-secondary btn-sm" onClick={onCancel}>
                Cancel
              </button>
              <button type="submit" className="btn btn-primary btn-sm" disabled={saving}>
                {saving ? "Saving…" : "Save Changes"}
              </button>
            </div>
          </form>
        </div>
      </div>
      <div className="modal-backdrop show" style={{ zIndex: 1050 }} />
    </>
  );
}

// ===========================================================================
// Create User modal
// ===========================================================================
function CreateUserModal({ show, form, setForm, saving, error, onSave, onCancel }) {
  const update = (field) => (e) => setForm({ ...form, [field]: e.target.value });

  return (
    <Modal
      show={show}
      onClose={onCancel}
      closeOnBackdrop={false}
      size="lg"
      title={
        <>
          <i className="bi bi-person-plus" style={{ color: "var(--blue-700)" }}></i>
          Create New User Account
        </>
      }
      footer={
        <>
          <button type="button" className="btn btn-outline-secondary btn-sm" onClick={onCancel} disabled={saving}>
            Cancel
          </button>
          <button type="submit" form="create-user-form" className="btn btn-primary btn-sm" disabled={saving}>
            {saving ? "Creating..." : "Create Account"}
          </button>
        </>
      }
    >
      <form id="create-user-form" onSubmit={onSave}>
        {error && <div className="alert alert-danger py-2 px-3">{error}</div>}
        <div className="row g-3">
          <div className="col-md-6">
            <label className="form-label">First Name</label>
            <input className="form-control" required value={form.first_name} onChange={update("first_name")} />
          </div>
          <div className="col-md-6">
            <label className="form-label">Last Name</label>
            <input className="form-control" required value={form.last_name} onChange={update("last_name")} />
          </div>
          <div className="col-md-6">
            <label className="form-label">Username</label>
            <input className="form-control" required autoComplete="off" value={form.username} onChange={update("username")} />
          </div>
          <div className="col-md-6">
            <label className="form-label">Role</label>
            <select className="form-select" value={form.role} onChange={update("role")}>
              {ROLE_OPTIONS.map((r) => (
                <option key={r} value={r}>{r}</option>
              ))}
            </select>
          </div>
          <div className="col-md-6">
            <label className="form-label">Email</label>
            <input type="email" className="form-control" value={form.email} onChange={update("email")} />
          </div>
          <div className="col-md-6">
            <label className="form-label">Phone</label>
            <input className="form-control" value={form.phone_number} onChange={update("phone_number")} />
          </div>
          <div className="col-12">
            <label className="form-label">Password</label>
            <PasswordInput
              required
              autoComplete="new-password"
              value={form.password}
              onChange={update("password")}
              placeholder="Enter password"
            />
          </div>
        </div>
      </form>
    </Modal>
  );
}

// ===========================================================================
// Reset Password modal
// ===========================================================================
function ResetPasswordModal({ user, password, setPassword, saving, error, onSave, onCancel }) {
  const tooShort = password.length > 0 && password.length < 4;

  return (
    <>
      <div className="modal d-block" tabIndex="-1" role="dialog" style={{ zIndex: 1055 }}>
        <div className="modal-dialog modal-dialog-centered" role="document">
          <form className="modal-content" onSubmit={onSave}>
            <div className="modal-header">
              <h5 className="modal-title">
                <i className="bi bi-key me-2" style={{ color: "var(--blue-700)" }}></i>
                Reset Password
              </h5>
              <button type="button" className="btn-close" onClick={onCancel} aria-label="Close" />
            </div>
            <div className="modal-body">
              {error && <div className="alert alert-danger py-2 px-3">{error}</div>}

              <div
                className="d-flex align-items-center gap-2 mb-3 p-2 rounded-2"
                style={{ background: "var(--surface-100, #f8f9fa)" }}
              >
                <div className="avatar-sm">{user.first_name?.[0]}{user.last_name?.[0]}</div>
                <div>
                  <div style={{ fontWeight: 600 }}>{user.first_name} {user.last_name}</div>
                  <div className="text-muted-soft" style={{ fontSize: "var(--fs-sm)" }}>
                    {user.username} · {user.role}
                  </div>
                </div>
              </div>

              <label className="form-label">New Password</label>
              <PasswordInput
                required
                value={password}
                onChange={(e) => setPassword(e.target.value)}
                placeholder="e.g. monkey125"
              />
              <div className={`form-text ${tooShort ? "text-danger" : ""}`}>
                {tooShort
                  ? "Password must be at least 4 characters."
                  : "You don't need the old password. Any password with 4+ characters works."}
              </div>

              <div className="alert alert-light border py-2 mt-3 mb-0" style={{ fontSize: "var(--fs-sm)" }}>
                <i className="bi bi-info-circle me-1"></i>
                The user can log in with this password straight away. If the account was locked, it will also
                be unlocked. Tell the user their new password and ask them to change it after logging in.
              </div>
            </div>
            <div className="modal-footer">
              <button type="button" className="btn btn-outline-secondary btn-sm" onClick={onCancel}>
                Cancel
              </button>
              <button type="submit" className="btn btn-primary btn-sm" disabled={saving || password.length < 4}>
                {saving ? "Resetting…" : "Reset Password"}
              </button>
            </div>
          </form>
        </div>
      </div>
      <div className="modal-backdrop show" style={{ zIndex: 1050 }} />
    </>
  );
}

export default function AdminUsers() {
  const [users, setUsers] = useState([]);
  const [totalItems, setTotalItems] = useState(0);
  const [loading, setLoading] = useState(true);
  const [message, setMessage] = useState("");
  const [messageType, setMessageType] = useState("info");

  const [showCreate, setShowCreate] = useState(false);
  const [form, setForm] = useState(emptyCreateForm);
  const [formSaving, setFormSaving] = useState(false);
  const [createError, setCreateError] = useState("");

  const [searchInput, setSearchInput] = useState("");
  const [searchQuery, setSearchQuery] = useState("");
  const [roleFilter, setRoleFilter] = useState("");
  const [currentPage, setCurrentPage] = useState(1);
  const [itemsPerPage, setItemsPerPage] = useState(10);

  // ---- Edit user modal state ---------------------------------------------
  const [editingUser, setEditingUser] = useState(null); // the raw user row being edited
  const [editForm, setEditForm] = useState(emptyEditForm);
  const [editSaving, setEditSaving] = useState(false);
  const [editError, setEditError] = useState("");

  // ---- Reset password modal state ----------------------------------------
  const [resetUser, setResetUser] = useState(null);
  const [resetPassword, setResetPassword] = useState("");
  const [resetSaving, setResetSaving] = useState(false);
  const [resetError, setResetError] = useState("");

  // Debounce the search box.
  useEffect(() => {
    const t = setTimeout(() => {
      setSearchQuery(searchInput.trim());
      setCurrentPage(1);
    }, 400);
    return () => clearTimeout(t);
  }, [searchInput]);

  const loadUsers = useCallback(async () => {
    setLoading(true);
    try {
      const params = { page: currentPage, page_size: itemsPerPage };
      if (searchQuery) params.search = searchQuery;
      if (roleFilter) params.role = roleFilter;

      const { data } = await api.get("/users/", { params });
      if (Array.isArray(data)) {
        // Pagination disabled server-side — fall back gracefully.
        setUsers(data);
        setTotalItems(data.length);
      } else {
        setUsers(data.results ?? []);
        setTotalItems(data.count ?? 0);
      }
    } catch (error) {
      console.error("Failed to load users:", error);
      setMessage("Could not load users.");
      setMessageType("danger");
    } finally {
      setLoading(false);
    }
  }, [currentPage, itemsPerPage, searchQuery, roleFilter]);

  useEffect(() => { loadUsers(); }, [loadUsers]);

  // ---------------------------------------------------------------------
  // Create user
  // ---------------------------------------------------------------------
  const openCreate = () => {
    setForm(emptyCreateForm);
    setCreateError("");
    setShowCreate(true);
  };

  const cancelCreate = () => {
    if (formSaving) return;
    setShowCreate(false);
    setForm(emptyCreateForm);
    setCreateError("");
  };

  const submit = async (e) => {
    e.preventDefault();
    setMessage("");
    setCreateError("");
    setFormSaving(true);
    try {
      await api.post("/users/", form);
      setShowCreate(false);
      setForm(emptyCreateForm);
      setCurrentPage(1);
      await loadUsers();
      setMessage("Account created successfully.");
      setMessageType("success");
    } catch (err) {
      setCreateError(errorText(err, "Could not create account."));
    } finally {
      setFormSaving(false);
    }
  };

  // ---------------------------------------------------------------------
  // Edit user
  // ---------------------------------------------------------------------
  const startEdit = (user) => {
    setEditingUser(user);
    setEditError("");
    setEditForm({
      first_name: user.first_name || "",
      last_name: user.last_name || "",
      email: user.email || "",
      phone_number: user.phone_number || "",
      national_id: user.national_id || "",
      role: ROLE_OPTIONS.includes(user.role) ? user.role : "", // blank/unknown: force a choice
      is_active_staff: user.is_active_staff ?? true,
    });
  };

  const cancelEdit = () => {
    setEditingUser(null);
    setEditForm(emptyEditForm);
    setEditError("");
  };

  const saveEdit = async (e) => {
    e.preventDefault();
    setEditSaving(true);
    setEditError("");
    try {
      // Send "" as null for national_id so we don't trip the unique
      // constraint by round-tripping an empty string for every blank user.
      const payload = { ...editForm, national_id: editForm.national_id || null };
      await api.patch(`/users/${editingUser.id}/`, payload);
      cancelEdit();
      await loadUsers();
      setMessage("User account updated.");
      setMessageType("success");
    } catch (err) {
      setEditError(errorText(err, "Could not update this user."));
    } finally {
      setEditSaving(false);
    }
  };

  // ---------------------------------------------------------------------
  // Reset password (admin sets any password, no old password needed)
  // ---------------------------------------------------------------------
  const startReset = (user) => {
    setResetUser(user);
    setResetPassword("");
    setResetError("");
  };

  const cancelReset = () => {
    if (resetSaving) return;
    setResetUser(null);
    setResetPassword("");
    setResetError("");
  };

  const saveReset = async (e) => {
    e.preventDefault();
    if (resetPassword.length < 4) return;
    setResetSaving(true);
    setResetError("");
    try {
      await api.post(`/users/${resetUser.id}/reset_password/`, { new_password: resetPassword });
      const name = `${resetUser.first_name} ${resetUser.last_name}`.trim() || resetUser.username;
      setResetUser(null);
      setResetPassword("");
      setMessage(`Password for ${name} has been reset. They can now log in with the new password.`);
      setMessageType("success");
    } catch (err) {
      setResetError(errorText(err, "Could not reset this password."));
    } finally {
      setResetSaving(false);
    }
  };

  const totalPages = Math.max(1, Math.ceil(totalItems / itemsPerPage));
  const startIndex = (currentPage - 1) * itemsPerPage;
  const endIndex = startIndex + users.length;
  const hasActiveFilters = !!(searchInput || roleFilter);

  const handlePageChange = (page) => {
    if (page < 1 || page > totalPages) return;
    setCurrentPage(page);
  };

  const clearFilters = () => {
    setSearchInput("");
    setSearchQuery("");
    setRoleFilter("");
    setCurrentPage(1);
  };

  const getRoleBadge = (role) => ROLE_BADGE_COLORS[role] || "badge-neutral";
  const getRoleIcon = (role) => ROLE_ICONS[role] || "bi-person";

  return (
    <div>
      <Breadcrumb items={[
        { label: "Dashboard", href: "/admin" },
        { label: "Users", href: "/admin/users" },
        { label: "All Users", href: "#" },
      ]} />

      <div className="page-header">
        <div>
          <h1 className="page-title">User Accounts</h1>
          <p className="page-subtitle">
            Admin, Teacher, Parent and Finance accounts. Students are created via Admit Student.
          </p>
        </div>
      </div>

      {message && (
        <div className={`alert alert-${messageType} alert-dismissible fade show`} role="alert">
          {message}
          <button type="button" className="btn-close" onClick={() => setMessage("")}></button>
        </div>
      )}

      {/* Users table: toolbar, rows and pagination in one card */}
      <div className="table-wrap">
        <div className="table-wrap__header" style={{ flexDirection: "column", alignItems: "stretch", gap: "0.5rem" }}>
          <div className="d-flex flex-wrap align-items-center gap-2" style={{ width: "100%" }}>
            <div style={{ flex: 1, minWidth: "200px", position: "relative" }}>
              <i className="bi bi-search" style={{ position: "absolute", left: "0.85rem", top: "50%", transform: "translateY(-50%)", color: "var(--ink-400)" }}></i>
              <input
                type="text"
                className="form-control"
                placeholder="Search by name, username, email, or phone..."
                value={searchInput}
                onChange={(e) => setSearchInput(e.target.value)}
                style={{ paddingLeft: "2.4rem" }}
              />
            </div>
            <select
              className="form-select"
              value={roleFilter}
              onChange={(e) => { setRoleFilter(e.target.value); setCurrentPage(1); }}
              style={{ width: "auto", minWidth: "140px" }}
            >
              <option value="">All Roles</option>
              {ROLE_OPTIONS.map((r) => (
                <option key={r} value={r}>{r}</option>
              ))}
            </select>
            {hasActiveFilters && (
              <button type="button" className="btn btn-sm btn-light" onClick={clearFilters}>
                <i className="bi bi-x-lg"></i> Clear
              </button>
            )}
            <span style={{ fontSize: "var(--fs-xs)", color: "var(--ink-400)" }}>
              {totalItems} user{totalItems !== 1 ? "s" : ""}
            </span>
            <button type="button" className="btn btn-primary btn-sm" onClick={openCreate}>
              <i className="bi bi-person-plus me-1"></i> New User
            </button>
          </div>

          {hasActiveFilters && (
            <div className="d-flex flex-wrap gap-1">
              {searchQuery && (
                <span className="filter-chip">
                  Search: "{searchQuery}"
                  <button onClick={() => setSearchInput("")}><i className="bi bi-x"></i></button>
                </span>
              )}
              {roleFilter && (
                <span className="filter-chip">
                  Role: {roleFilter}
                  <button onClick={() => { setRoleFilter(""); setCurrentPage(1); }}><i className="bi bi-x"></i></button>
                </span>
              )}
            </div>
          )}

        </div>

        {loading ? (
          <TableSkeleton rows={Math.min(itemsPerPage, 10)} columns={5} />
        ) : users.length === 0 ? (
          <div className="empty-state">
            <i className="bi bi-people"></i>
            <h6>{hasActiveFilters ? "No users match your search" : "No users created yet"}</h6>
            <p className="text-muted-soft">
              {hasActiveFilters
                ? "Try adjusting your search or filters"
                : "Click New User to create your first account"}
            </p>
          </div>
        ) : (
          <div className="table-responsive">
            <table className="table table-hover mb-0">
              <thead>
                <tr>
                  <th>Username</th>
                  <th>Name</th>
                  <th>Role</th>
                  <th>Email</th>
                  <th>Phone</th>
                  <th>Status</th>
                  <th style={{ width: "100px" }}>Actions</th>
                </tr>
              </thead>
              <tbody>
                {users.map((u) => (
                  <tr key={u.id}>
                    <td>
                      <span style={{ fontWeight: 600, color: "var(--blue-700)", fontSize: "var(--fs-sm)" }}>
                        {u.username}
                      </span>
                    </td>
                    <td>
                      <div className="table-avatar-cell">
                        <div className="avatar-sm">
                          {u.first_name?.[0]}{u.last_name?.[0]}
                        </div>
                        <span className="cell-name">{u.first_name} {u.last_name}</span>
                      </div>
                    </td>
                    <td>
                      <span className={`badge ${getRoleBadge(u.role)}`}>
                        <i className={`bi ${getRoleIcon(u.role)} me-1`}></i>
                        {u.role}
                      </span>
                    </td>
                    <td>{u.email || <span className="text-muted-soft">-</span>}</td>
                    <td>{u.phone_number || <span className="text-muted-soft">-</span>}</td>
                    <td>
                      {u.is_active_staff ? (
                        <span className="badge badge-success">Active</span>
                      ) : (
                        <span className="badge badge-neutral">Suspended</span>
                      )}
                    </td>
                    <td>
                      <div className="table-actions">
                        <button
                          type="button"
                          className="btn btn-sm btn-outline-primary btn-icon"
                          title="Edit"
                          onClick={() => startEdit(u)}
                        >
                          <i className="bi bi-pencil"></i>
                        </button>
                        <button
                          type="button"
                          className="btn btn-sm btn-outline-warning btn-icon ms-1"
                          title="Reset password"
                          onClick={() => startReset(u)}
                        >
                          <i className="bi bi-key"></i>
                        </button>
                      </div>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}

        {!loading && users.length > 0 && (
          <div className="px-3 py-2 border-top">
            <Pagination
              currentPage={currentPage}
              totalPages={totalPages}
              onPageChange={handlePageChange}
              itemsPerPage={itemsPerPage}
              setItemsPerPage={(n) => { setItemsPerPage(n); setCurrentPage(1); }}
              startIndex={startIndex}
              endIndex={endIndex}
              totalItems={totalItems}
            />
          </div>
        )}
      </div>

      <CreateUserModal
        show={showCreate}
        form={form}
        setForm={setForm}
        saving={formSaving}
        error={createError}
        onSave={submit}
        onCancel={cancelCreate}
      />

      {editingUser && (
        <EditUserModal
          user={editingUser}
          form={editForm}
          setForm={setEditForm}
          saving={editSaving}
          error={editError}
          onSave={saveEdit}
          onCancel={cancelEdit}
        />
      )}

      {resetUser && (
        <ResetPasswordModal
          user={resetUser}
          password={resetPassword}
          setPassword={setResetPassword}
          saving={resetSaving}
          error={resetError}
          onSave={saveReset}
          onCancel={cancelReset}
        />
      )}
    </div>
  );
}