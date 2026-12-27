import { useEffect, useState, useCallback, useMemo } from "react";
import { studentsApi, studentRecordApi, academicsApi, authApi } from "../../services/api";
import Breadcrumb from "../../components/Breadcrumb";
import TableSkeleton from "../../components/TableSkeleton";
import Pagination from "../../components/Pagination";
import Modal from "../../components/Modal";
import StudentProfileModal from "../../components/StudentProfileModal";
import { downloadStudentListPdf } from "../../utils/studentPdfs";

// Red asterisk shown next to every required field label.
const Req = () => <span className="text-danger" style={{ color: "red" }}> *</span>;

const emptyAddForm = {
  first_name: "", last_name: "", email: "", phone_number: "", national_id: "",
  gender: "M", curriculum_type: "CBC", classroom_id: "", date_of_birth: "", upi_number: "",
  // For migrating a student who already has an admission number and
  // a real admission date from a previous system.
  admission_no: "", date_admitted: "",
  // Optional: total payable this term for a student admitted late in the term.
  term_fee_override: "",
  parent_name: "", parent_phone: "", parent_email: "", parent_relationship: "GUARDIAN",
};

const emptyEditForm = {
  first_name: "", last_name: "", email: "", phone_number: "", national_id: "",
  gender: "M", date_of_birth: "", curriculum_type: "CBC", upi_number: "", is_active: true,
  classroom_id: "",
  guardian_name: "", guardian_phone: "", guardian_email: "", guardian_relationship: "GUARDIAN",
};

const emptyFilters = {
  gender: "", curriculum_type: "", status: "",
  grade_level: "", stream: "",
};

export default function AdminStudents() {
  const [students, setStudents] = useState([]);
  const [totalItems, setTotalItems] = useState(0);

  // All classrooms: used by the Class / Stream filters and the forms.
  const [allClassrooms, setAllClassrooms] = useState([]);
  const [loading, setLoading] = useState(true);

  const [searchInput, setSearchInput] = useState("");
  const [searchQuery, setSearchQuery] = useState("");
  const [filters, setFilters] = useState(emptyFilters);
  const [currentPage, setCurrentPage] = useState(1);
  const [itemsPerPage, setItemsPerPage] = useState(25);

  const [message, setMessage] = useState("");
  const [messageType, setMessageType] = useState("info");

  // ---- Current logged-in user's role — controls which action icons show
  // (e.g. only an Admin or Secretary gets the Edit pencil). Backend
  // permissions are the real enforcement; this just keeps the UI honest
  // for other roles.
  const [currentUserRole, setCurrentUserRole] = useState(null);

  useEffect(() => {
    authApi.me().then(({ data }) => setCurrentUserRole(data.role)).catch(() => {});
  }, []);

  const isAdmin = currentUserRole === "ADMIN";
  // Admin AND Secretary may edit a student's record (the backend's
  // StudentProfileViewSet allows both for retrieve/update).
  const canEditStudents = currentUserRole === "ADMIN" || currentUserRole === "SECRETARY";

  // ---- Add modal ----
  const [showAddModal, setShowAddModal] = useState(false);
  const [addForm, setAddForm] = useState(emptyAddForm);
  const [addSaving, setAddSaving] = useState(false);

  // ---- View window ----
  const [viewId, setViewId] = useState(null);
  const closeView = useCallback(() => setViewId(null), []);

  // ---- Edit modal ----
  const [showEditModal, setShowEditModal] = useState(false);
  const [editTarget, setEditTarget] = useState(null); // { id, admission_no, username }
  const [editForm, setEditForm] = useState(emptyEditForm);
  const [editSaving, setEditSaving] = useState(false);

  // ---- Reset password modal ----
  const [showResetModal, setShowResetModal] = useState(false);
  const [resetTarget, setResetTarget] = useState(null);
  const [resetPasswordValue, setResetPasswordValue] = useState("");
  const [resetSaving, setResetSaving] = useState(false);
  const [resetResult, setResetResult] = useState(null);

  // Debounce the search box so we're not firing a request per keystroke.
  useEffect(() => {
    const t = setTimeout(() => {
      setSearchQuery(searchInput.trim());
      setCurrentPage(1);
    }, 400);
    return () => clearTimeout(t);
  }, [searchInput]);

  const loadStudents = useCallback(async () => {
    setLoading(true);
    try {
      const params = { page: currentPage, page_size: itemsPerPage };
      if (searchQuery) params.search = searchQuery;
      if (filters.gender) params.gender = filters.gender;
      if (filters.curriculum_type) params.curriculum_type = filters.curriculum_type;
      if (filters.status) params.is_active = filters.status === "active";
      // Both filter on the student's class in the current academic year.
      if (filters.grade_level) params.grade_level = filters.grade_level;
      if (filters.stream) params.stream = filters.stream;

      const { data } = await studentsApi.list(params);
      if (Array.isArray(data)) {
        // Pagination disabled server-side — fall back gracefully.
        setStudents(data);
        setTotalItems(data.length);
      } else {
        setStudents(data.results ?? []);
        setTotalItems(data.count ?? 0);
      }
    } catch (error) {
      console.error("Failed to load students:", error);
      setMessage("Could not load students.");
      setMessageType("danger");
    } finally {
      setLoading(false);
    }
  }, [currentPage, itemsPerPage, searchQuery, filters]);

  useEffect(() => {
    loadStudents();
  }, [loadStudents]);

  useEffect(() => {
    // Unpaginated on purpose — the default /classrooms/ list pages at 12,
    // and since CBC grades sort before legacy 8-4-4 forms, a paginated
    // fetch here would silently hide every Form 1-4 classroom for the
    // current year once a school has more than a page's worth of classes.
    academicsApi.allClassrooms().then(({ data }) => setAllClassrooms(data));
  }, []);

  // Classrooms allowed in the Admit / Edit forms — current academic year
  // only, so new admissions can never land in a stale/past year again.
  const admitClassrooms = useMemo(
    () => allClassrooms.filter((c) => c.academic_year_is_current),
    [allClassrooms]
  );

  // Class (Form 3, Grade 10...) options from the current year's classrooms.
  const gradeLevelOptions = useMemo(
    () => [...new Map(admitClassrooms.map((c) => [c.grade_level, c.grade_level_name])).entries()],
    [admitClassrooms]
  );

  // Streams (Red, Blue...), limited to the chosen class if there is one.
  const streamOptions = useMemo(() => {
    const pool = filters.grade_level
      ? admitClassrooms.filter((c) => String(c.grade_level) === String(filters.grade_level))
      : admitClassrooms;
    return [...new Map(pool.map((c) => [c.stream, c.stream_name])).entries()];
  }, [admitClassrooms, filters.grade_level]);

  const totalPages = Math.max(1, Math.ceil(totalItems / itemsPerPage));
  const startIndex = (currentPage - 1) * itemsPerPage;
  const endIndex = startIndex + students.length;
  const hasActiveFilters = !!(
    searchInput || filters.gender || filters.curriculum_type || filters.status ||
    filters.grade_level || filters.stream
  );

  const handlePageChange = (page) => {
    if (page < 1 || page > totalPages) return;
    setCurrentPage(page);
  };

  const clearFilters = () => {
    setSearchInput("");
    setSearchQuery("");
    setFilters(emptyFilters);
    setCurrentPage(1);
  };

  const updateFilter = (patch) => {
    // Changing the class clears the stream, which may not exist in the new one.
    setFilters((prev) => ({ ...prev, ...patch, ...("grade_level" in patch ? { stream: "" } : {}) }));
    setCurrentPage(1);
  };

  // ---------------- DOWNLOAD LIST (PDF) ----------------
  const [downloading, setDownloading] = useState(false);

  // Downloads every student matching the search and filters, not just this page.
  const handleDownloadPdf = async () => {
    setDownloading(true);
    try {
      const params = {};
      if (searchQuery) params.search = searchQuery;
      if (filters.gender) params.gender = filters.gender;
      if (filters.curriculum_type) params.curriculum_type = filters.curriculum_type;
      if (filters.status) params.is_active = filters.status === "active";
      if (filters.grade_level) params.grade_level = filters.grade_level;
      if (filters.stream) params.stream = filters.stream;

      const { data } = await studentRecordApi.roster(params);
      if (!data.length) {
        setMessage("No students match these filters.");
        setMessageType("warning");
        return;
      }

      const gradeName = gradeLevelOptions.find(([id]) => String(id) === String(filters.grade_level))?.[1];
      const streamName = streamOptions.find(([id]) => String(id) === String(filters.stream))?.[1];
      const matches = admitClassrooms.filter(
        (c) => String(c.grade_level) === String(filters.grade_level) && String(c.stream) === String(filters.stream)
      );
      const extra = [
        filters.gender && (filters.gender === "M" ? "Male" : "Female"),
        filters.curriculum_type,
        filters.status && (filters.status === "active" ? "Active" : "Inactive"),
        searchQuery && `"${searchQuery}"`,
      ].filter(Boolean);

      await downloadStudentListPdf({
        students: data,
        title: matches.length === 1 ? "CLASS STUDENT ROSTER" : "STUDENT LIST",
        info: [
          ["Class", gradeName || "All classes"],
          ["Stream", streamName || "All streams"],
          ["Academic Year", String(admitClassrooms[0]?.academic_year_year || "-")],
          ["Class Teacher", matches.length === 1 ? matches[0].class_teacher_name || "Unassigned" : "-"],
          ["Students", String(data.length)],
          ["Filters", extra.join(", ") || "None"],
        ],
      });
    } catch (err) {
      console.error("Failed to generate the student list PDF:", err);
      setMessage("Could not generate the student list PDF.");
      setMessageType("danger");
    } finally {
      setDownloading(false);
    }
  };

  // ---------------- ADD ----------------
  const handleAdmit = async (e) => {
    e.preventDefault();
    setAddSaving(true);
    try {
      const payload = {
        ...addForm,
        date_of_birth: addForm.date_of_birth || null,
        admission_no: addForm.admission_no.trim(),
        date_admitted: addForm.date_admitted || null,
        // Blank = use the full fee structure amount for the term.
        term_fee_override: addForm.term_fee_override === "" ? null : addForm.term_fee_override,
      };
      const { data } = await studentsApi.admit(payload);
      setMessage(
        `Admitted successfully. Admission No / login username: ${data.admission_no}` +
        (data.current_classroom ? ` — enrolled in ${data.current_classroom}` : "") +
        (data.guardian ? ` — guardian ${data.guardian.name} linked${data.guardian.email ? ` (${data.guardian.email})` : ""}` : "")
      );
      setMessageType("success");
      setShowAddModal(false);
      setAddForm(emptyAddForm);
      setCurrentPage(1);
      await loadStudents();
    } catch (err) {
      const data = err.response?.data;
      const detail =
        data?.detail ||
        data?.admission_no?.[0] ||
        data?.classroom_id?.[0] ||
        data?.term_fee_override?.[0] ||
        "Could not admit student.";
      setMessage(detail);
      setMessageType("danger");
    } finally {
      setAddSaving(false);
    }
  };

  // ---------------- EDIT ----------------
  const openEdit = async (student) => {
    setShowEditModal(true);
    setEditTarget(null);
    try {
      const { data } = await studentsApi.detail(student.id);
      setEditTarget({ id: data.id, admission_no: data.admission_no, username: data.user.username });
      setEditForm({
        first_name: data.user.first_name || "",
        last_name: data.user.last_name || "",
        email: data.user.email || "",
        phone_number: data.user.phone_number || "",
        national_id: data.user.national_id || "",
        gender: data.gender,
        date_of_birth: data.date_of_birth || "",
        curriculum_type: data.curriculum_type,
        upi_number: data.upi_number || "",
        is_active: data.is_active,
        classroom_id: data.current_classroom?.id || "",
        guardian_name: data.guardian?.name || "",
        guardian_phone: data.guardian?.phone_number || "",
        guardian_email: data.guardian?.email || "",
        guardian_relationship: data.guardian?.relationship || "GUARDIAN",
      });
    } catch (err) {
      setMessage("Could not load student for editing.");
      setMessageType("danger");
      setShowEditModal(false);
    }
  };

  const handleEditSubmit = async (e) => {
    e.preventDefault();
    if (!editTarget) return;
    setEditSaving(true);
    try {
      const payload = {
        user: {
          first_name: editForm.first_name,
          last_name: editForm.last_name,
          email: editForm.email,
          phone_number: editForm.phone_number,
          national_id: editForm.national_id,
        },
        gender: editForm.gender,
        date_of_birth: editForm.date_of_birth || null,
        curriculum_type: editForm.curriculum_type,
        upi_number: editForm.upi_number,
        is_active: editForm.is_active,
      };
      if (editForm.classroom_id) payload.classroom_id = editForm.classroom_id;
      if (editForm.guardian_phone) {
        payload.guardian_name = editForm.guardian_name;
        payload.guardian_phone = editForm.guardian_phone;
        payload.guardian_email = editForm.guardian_email;
        payload.guardian_relationship = editForm.guardian_relationship;
      }

      await studentsApi.update(editTarget.id, payload);
      setMessage("Student updated successfully.");
      setMessageType("success");
      setShowEditModal(false);
      await loadStudents();
    } catch (err) {
      const data = err.response?.data;
      const detail =
        data?.detail ||
        data?.user?.national_id?.[0] ||
        data?.user?.email?.[0] ||
        (typeof data === "string" ? data : null) ||
        "Could not update student.";
      setMessage(detail);
      setMessageType("danger");
    } finally {
      setEditSaving(false);
    }
  };

  // ---------------- RESET PASSWORD ----------------
  const openReset = (student) => {
    setResetTarget(student);
    setResetPasswordValue("");
    setResetResult(null);
    setShowResetModal(true);
  };

  const handleReset = async (e) => {
    e.preventDefault();
    if (!resetTarget) return;
    setResetSaving(true);
    try {
      const { data } = await studentsApi.resetPassword(resetTarget.id, {
        new_password: resetPasswordValue || undefined,
      });
      setResetResult(data.new_password);
    } catch (err) {
      setMessage(err.response?.data?.detail || "Could not reset password.");
      setMessageType("danger");
      setShowResetModal(false);
    } finally {
      setResetSaving(false);
    }
  };

  return (
    <div>
      <Breadcrumb items={[
        { label: "Dashboard", href: "/admin" },
        { label: "Students", href: "/admin/students" },
        { label: "All Students", href: "#" },
      ]} />

      <div className="page-header">
        <div>
          <h1 className="page-title">Students</h1>
          <p className="page-subtitle">Manage all students across the school</p>
        </div>
        <div className="d-flex flex-wrap gap-2">
          {canEditStudents && (
            <button className="btn btn-outline-primary" onClick={handleDownloadPdf} disabled={downloading || loading}>
              {downloading
                ? <span className="spinner-border spinner-border-sm me-1"></span>
                : <i className="bi bi-file-earmark-pdf me-1"></i>}
              Download PDF
            </button>
          )}
          <button className="btn btn-primary" onClick={() => setShowAddModal(true)}>
            <i className="bi bi-plus-lg me-1"></i>
            Admit Student
          </button>
        </div>
      </div>

      {message && (
        <div className={`alert alert-${messageType} alert-dismissible fade show`} role="alert">
          {message}
          <button type="button" className="btn-close" onClick={() => setMessage("")}></button>
        </div>
      )}

      <div className="table-wrap">
        <div className="table-wrap__header" style={{ flexDirection: "column", alignItems: "stretch", gap: "0.75rem" }}>
          {/* All filters + search share one row. Options are kept short so
              everything fits without wrapping on a normal desktop width. */}
          <div className="d-flex flex-wrap gap-2" style={{ width: "100%" }}>
            <div style={{ flex: "1 1 180px", minWidth: "160px", position: "relative" }}>
              <i className="bi bi-search" style={{ position: "absolute", left: "0.85rem", top: "50%", transform: "translateY(-50%)", color: "var(--ink-400)" }}></i>
              <input
                type="text"
                className="form-control"
                placeholder="Search name / adm no..."
                value={searchInput}
                onChange={(e) => setSearchInput(e.target.value)}
                style={{ paddingLeft: "2.4rem" }}
              />
            </div>
            <select
              className="form-select"
              value={filters.gender}
              onChange={(e) => updateFilter({ gender: e.target.value })}
              style={{ width: "auto", minWidth: "100px" }}
            >
              <option value="">Gender</option>
              <option value="M">Male</option>
              <option value="F">Female</option>
            </select>
            <select
              className="form-select"
              value={filters.curriculum_type}
              onChange={(e) => updateFilter({ curriculum_type: e.target.value })}
              style={{ width: "auto", minWidth: "110px" }}
            >
              <option value="">Curriculum</option>
              <option value="CBC">CBC</option>
              <option value="8-4-4">8-4-4</option>
            </select>
            <select
              className="form-select"
              value={filters.status}
              onChange={(e) => updateFilter({ status: e.target.value })}
              style={{ width: "auto", minWidth: "100px" }}
            >
              <option value="">Status</option>
              <option value="active">Active</option>
              <option value="inactive">Inactive</option>
            </select>
            <select
              className="form-select"
              value={filters.grade_level}
              onChange={(e) => updateFilter({ grade_level: e.target.value })}
              style={{ width: "auto", minWidth: "110px" }}
              aria-label="Class"
            >
              <option value="">All classes</option>
              {gradeLevelOptions.map(([id, name]) => (
                <option key={id} value={id}>{name}</option>
              ))}
            </select>
            <select
              className="form-select"
              value={filters.stream}
              onChange={(e) => updateFilter({ stream: e.target.value })}
              style={{ width: "auto", minWidth: "110px" }}
              aria-label="Stream"
            >
              <option value="">All streams</option>
              {streamOptions.map(([id, name]) => (
                <option key={id} value={id}>{name}</option>
              ))}
            </select>
            {hasActiveFilters && (
              <button className="btn btn-sm btn-light" onClick={clearFilters}>
                <i className="bi bi-x-lg"></i> Clear
              </button>
            )}
          </div>

          {hasActiveFilters && (
            <div className="d-flex flex-wrap gap-1">
              {searchQuery && (
                <span className="filter-chip">
                  Search: "{searchQuery}"
                  <button onClick={() => setSearchInput("")}><i className="bi bi-x"></i></button>
                </span>
              )}
              {filters.gender && (
                <span className="filter-chip">
                  Gender: {filters.gender === "M" ? "Male" : "Female"}
                  <button onClick={() => updateFilter({ gender: "" })}><i className="bi bi-x"></i></button>
                </span>
              )}
              {filters.curriculum_type && (
                <span className="filter-chip">
                  Curriculum: {filters.curriculum_type}
                  <button onClick={() => updateFilter({ curriculum_type: "" })}><i className="bi bi-x"></i></button>
                </span>
              )}
              {filters.status && (
                <span className="filter-chip">
                  Status: {filters.status}
                  <button onClick={() => updateFilter({ status: "" })}><i className="bi bi-x"></i></button>
                </span>
              )}
              {filters.grade_level && (
                <span className="filter-chip">
                  Class: {gradeLevelOptions.find(([id]) => String(id) === String(filters.grade_level))?.[1]}
                  <button onClick={() => updateFilter({ grade_level: "" })}><i className="bi bi-x"></i></button>
                </span>
              )}
              {filters.stream && (
                <span className="filter-chip">
                  Stream: {streamOptions.find(([id]) => String(id) === String(filters.stream))?.[1]}
                  <button onClick={() => updateFilter({ stream: "" })}><i className="bi bi-x"></i></button>
                </span>
              )}
            </div>
          )}

          <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", flexWrap: "wrap", gap: "0.5rem" }}>
            <span style={{ fontWeight: 600, color: "var(--ink-900)" }}>
              <i className="bi bi-person-lines-fill me-2"></i>
              Student List
            </span>
            <span style={{ fontSize: "var(--fs-xs)", color: "var(--ink-400)" }}>
              {totalItems} student{totalItems !== 1 ? "s" : ""}
            </span>
          </div>
        </div>

        {loading ? (
          <TableSkeleton rows={Math.min(itemsPerPage, 10)} columns={7} />
        ) : students.length === 0 ? (
          <div className="empty-state">
            <i className="bi bi-people"></i>
            <h6>{hasActiveFilters ? "No students match your search" : "No students admitted yet"}</h6>
            <p className="text-muted-soft">
              {hasActiveFilters ? "Try adjusting your search or filters" : "Click 'Admit Student' to add your first student"}
            </p>
          </div>
        ) : (
          <div className="table-responsive">
            <table className="table table-hover mb-0">
              <thead>
                <tr>
                  <th>Admission No</th>
                  <th>Name</th>
                  <th>Gender</th>
                  <th>Curriculum</th>
                  <th>Current Class</th>
                  <th>Status</th>
                  <th style={{ width: "120px" }}>Actions</th>
                </tr>
              </thead>
              <tbody>
                {students.map((s) => (
                  <tr key={s.id}>
                    <td>
                      <span style={{ fontWeight: 600, color: "var(--blue-700)", fontSize: "var(--fs-sm)" }}>
                        {s.admission_no}
                      </span>
                    </td>
                    <td>
                      <div className="table-avatar-cell">
                        <div className="avatar-sm">
                          {(s.full_name || "").split(" ").filter(Boolean).slice(0, 2).map((n) => n[0]).join("")}
                        </div>
                        <span className="cell-name">{s.full_name}</span>
                      </div>
                    </td>
                    <td>
                      <span className={`badge ${s.gender === "M" ? "badge-blue" : "badge-gold"}`}>
                        {s.gender === "M" ? "Male" : "Female"}
                      </span>
                    </td>
                    <td>
                      <span className="badge badge-neutral">{s.curriculum_type}</span>
                    </td>
                    <td>{s.current_classroom || "-"}</td>
                    <td>
                      <span className={`badge ${s.is_active ? "badge-success" : "badge-danger"}`}>
                        <span className={`status-dot ${s.is_active ? "status-dot--online" : "status-dot--offline"}`}></span>
                        {s.is_active ? "Active" : "Inactive"}
                      </span>
                    </td>
                    <td>
                      <div className="table-actions">
                        <button className="btn btn-sm btn-outline-primary btn-icon" title="View" onClick={() => setViewId(s.id)}>
                          <i className="bi bi-eye"></i>
                        </button>
                        {canEditStudents && (
                          <button className="btn btn-sm btn-outline-secondary btn-icon" title="Edit" onClick={() => openEdit(s)}>
                            <i className="bi bi-pencil"></i>
                          </button>
                        )}
                        <button className="btn btn-sm btn-outline-warning btn-icon" title="Reset Password" onClick={() => openReset(s)}>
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
      </div>

      {!loading && students.length > 0 && (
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
      )}

      {/* ---------------- ADD MODAL ---------------- */}
      <Modal show={showAddModal} onClose={() => setShowAddModal(false)} title="Admit New Student" size="lg">
        <form onSubmit={handleAdmit}>
          <h6 style={{ fontWeight: 700 }}>Student Details</h6>
          <div className="row g-3">
            <div className="col-md-6">
              <label className="form-label">First Name<Req /></label>
              <input className="form-control" required
                value={addForm.first_name}
                onChange={(e) => setAddForm({ ...addForm, first_name: e.target.value })} />
            </div>
            <div className="col-md-6">
              <label className="form-label">Last Name<Req /></label>
              <input className="form-control" required
                value={addForm.last_name}
                onChange={(e) => setAddForm({ ...addForm, last_name: e.target.value })} />
            </div>
            <div className="col-md-6">
              <label className="form-label">Email<Req /></label>
              <input type="email" className="form-control" required
                value={addForm.email}
                onChange={(e) => setAddForm({ ...addForm, email: e.target.value })} />
            </div>
            <div className="col-md-6">
              <label className="form-label">Phone Number<Req /></label>
              <input className="form-control" required
                value={addForm.phone_number}
                onChange={(e) => setAddForm({ ...addForm, phone_number: e.target.value })} />
            </div>
            <div className="col-md-6">
              <label className="form-label">National ID / Birth No<Req /></label>
              <input className="form-control" required
                value={addForm.national_id}
                onChange={(e) => setAddForm({ ...addForm, national_id: e.target.value })} />
            </div>
            <div className="col-md-6">
              <label className="form-label">UPI / NEMIS No (optional)</label>
              <input className="form-control" value={addForm.upi_number}
                onChange={(e) => setAddForm({ ...addForm, upi_number: e.target.value })} />
            </div>
            <div className="col-md-4">
              <label className="form-label">Gender<Req /></label>
              <select className="form-select" required value={addForm.gender}
                onChange={(e) => setAddForm({ ...addForm, gender: e.target.value })}>
                <option value="M">Male</option>
                <option value="F">Female</option>
              </select>
            </div>
            <div className="col-md-4">
              <label className="form-label">Date of Birth<Req /></label>
              <input type="date" className="form-control" required value={addForm.date_of_birth}
                onChange={(e) => setAddForm({ ...addForm, date_of_birth: e.target.value })} />
            </div>
            <div className="col-md-4">
              <label className="form-label">Curriculum<Req /></label>
              <select className="form-select" required value={addForm.curriculum_type}
                onChange={(e) => setAddForm({ ...addForm, curriculum_type: e.target.value })}>
                <option value="CBC">CBC</option>
                <option value="8-4-4">8-4-4 (Legacy)</option>
              </select>
            </div>

            <div className="col-md-6">
              <label className="form-label">Admission Number (optional)</label>
              <input
                className="form-control"
                placeholder="Leave blank to auto-generate"
                value={addForm.admission_no}
                onChange={(e) => setAddForm({ ...addForm, admission_no: e.target.value })}
              />
            </div>
            <div className="col-md-6">
              <label className="form-label">Date Admitted (optional)</label>
              <input
                type="date"
                className="form-control"
                value={addForm.date_admitted}
                onChange={(e) => setAddForm({ ...addForm, date_admitted: e.target.value })}
              />
            </div>
            <div className="col-12">
              <div className="form-text" style={{ fontSize: "var(--fs-xs)" }}>
                Leave both blank for a brand-new admission — the admission number auto-generates and
                today's date is used, exactly as before. Only fill these in when migrating a student
                who was already admitted under your previous system and already has these on record.
              </div>
            </div>

            <div className="col-md-12">
              <label className="form-label">Classroom<Req /></label>
              <select className="form-select" required value={addForm.classroom_id}
                onChange={(e) => setAddForm({ ...addForm, classroom_id: e.target.value })}>
                <option value="">Select...</option>
                {admitClassrooms.map((c) => (
                  <option key={c.id} value={c.id}>
                    {c.grade_level_name} {c.stream_name} - {c.academic_year_year}
                  </option>
                ))}
              </select>
              <div className="form-text" style={{ fontSize: "var(--fs-xs)" }}>
                Only classrooms in the current academic year are shown — CBC and 8-4-4 alike.
              </div>
            </div>

            <div className="col-md-6">
              <label className="form-label">Amount Payable This Term (KES, optional)</label>
              <input
                type="number"
                min="1"
                step="0.01"
                className="form-control"
                placeholder="Leave blank for the full term fee"
                value={addForm.term_fee_override}
                onChange={(e) => setAddForm({ ...addForm, term_fee_override: e.target.value })}
              />
            </div>
            <div className="col-md-6 d-flex align-items-end">
              <div className="form-text" style={{ fontSize: "var(--fs-xs)" }}>
                For a student joining late in the term: enter the total they should pay
                (e.g. admission fee 2,000 + school fees 6,500 = 8,500). Leave blank to
                charge the full fee structure amount. Next term is billed normally.
              </div>
            </div>
          </div>

          <h6 className="mt-4" style={{ fontWeight: 700 }}>Parent / Guardian</h6>
          <div className="row g-3">
            <div className="col-md-5">
              <label className="form-label">Parent/Guardian Name<Req /></label>
              <input className="form-control" required
                placeholder="e.g. Jane Wanjiku"
                value={addForm.parent_name}
                onChange={(e) => setAddForm({ ...addForm, parent_name: e.target.value })} />
            </div>
            <div className="col-md-3">
              <label className="form-label">Parent/Guardian Phone<Req /></label>
              <input className="form-control" required
                placeholder="07XXXXXXXX"
                value={addForm.parent_phone}
                onChange={(e) => setAddForm({ ...addForm, parent_phone: e.target.value })} />
            </div>
            <div className="col-md-2">
              <label className="form-label">Relationship<Req /></label>
              <select className="form-select" required value={addForm.parent_relationship}
                onChange={(e) => setAddForm({ ...addForm, parent_relationship: e.target.value })}>
                <option value="MOTHER">Mother</option>
                <option value="FATHER">Father</option>
                <option value="GUARDIAN">Guardian</option>
              </select>
            </div>
            <div className="col-md-2">
              <label className="form-label">Parent/Guardian Email (optional)</label>
              <input type="email" className="form-control"
                placeholder="optional"
                value={addForm.parent_email}
                onChange={(e) => setAddForm({ ...addForm, parent_email: e.target.value })} />
            </div>
            <div className="col-12">
              <div className="form-text" style={{ fontSize: "var(--fs-xs)" }}>
                If this phone number already belongs to a registered parent (e.g. an older sibling),
                the student is linked to that existing parent account instead of creating a duplicate.
                An email entered here fills in a blank one on that existing account, but never overwrites one already on file.
              </div>
            </div>
          </div>

          <p className="text-muted-soft mt-3" style={{ fontSize: "var(--fs-xs)" }}>
            When left blank, the admission number is generated automatically and used as the student's
            login username. The initial password for every new student is always <strong>password123</strong>.
          </p>
          <div className="mt-3 d-flex gap-2 justify-content-end">
            <button type="button" className="btn btn-secondary" onClick={() => setShowAddModal(false)}>Cancel</button>
            <button className="btn btn-success" type="submit" disabled={addSaving}>
              {addSaving ? "Saving..." : "Save Student"}
            </button>
          </div>
        </form>
      </Modal>

      {/* ---------------- VIEW WINDOW ---------------- */}
      <StudentProfileModal
        show={viewId !== null}
        studentId={viewId}
        onClose={closeView}
        onEdit={canEditStudents ? (id) => { closeView(); openEdit({ id }); } : undefined}
      />

      {/* ---------------- EDIT MODAL ---------------- */}
      <Modal show={showEditModal} onClose={() => setShowEditModal(false)} title="Edit Student & Account" size="lg">
        {!editTarget ? (
          <div className="text-center py-4"><span className="spinner-border spinner-border-sm me-2"></span>Loading...</div>
        ) : (
          <form onSubmit={handleEditSubmit}>
            <div className="d-flex gap-3 mb-2" style={{ fontSize: "var(--fs-xs)", color: "var(--ink-400)" }}>
              <span><strong>Admission No:</strong> {editTarget.admission_no}</span>
              <span><strong>Username:</strong> {editTarget.username}</span>
            </div>

            <h6 className="mt-2" style={{ fontWeight: 700 }}>Account</h6>
            <div className="row g-3">
              <div className="col-md-6">
                <label className="form-label">First Name</label>
                <input className="form-control" required value={editForm.first_name}
                  onChange={(e) => setEditForm({ ...editForm, first_name: e.target.value })} />
              </div>
              <div className="col-md-6">
                <label className="form-label">Last Name</label>
                <input className="form-control" required value={editForm.last_name}
                  onChange={(e) => setEditForm({ ...editForm, last_name: e.target.value })} />
              </div>
              <div className="col-md-6">
                <label className="form-label">Email</label>
                <input type="email" className="form-control" value={editForm.email}
                  onChange={(e) => setEditForm({ ...editForm, email: e.target.value })} />
              </div>
              <div className="col-md-6">
                <label className="form-label">Phone Number</label>
                <input className="form-control" value={editForm.phone_number}
                  onChange={(e) => setEditForm({ ...editForm, phone_number: e.target.value })} />
              </div>
              <div className="col-md-6">
                <label className="form-label">National ID / Birth No</label>
                <input className="form-control" value={editForm.national_id}
                  onChange={(e) => setEditForm({ ...editForm, national_id: e.target.value })} />
                <div className="form-text" style={{ fontSize: "var(--fs-xs)" }}>
                  Leaving this exactly as-is is fine — saving no longer wrongly flags it as a duplicate.
                </div>
              </div>
            </div>

            <h6 className="mt-4" style={{ fontWeight: 700 }}>Student Profile</h6>
            <div className="row g-3">
              <div className="col-md-4">
                <label className="form-label">Gender</label>
                <select className="form-select" value={editForm.gender}
                  onChange={(e) => setEditForm({ ...editForm, gender: e.target.value })}>
                  <option value="M">Male</option>
                  <option value="F">Female</option>
                </select>
              </div>
              <div className="col-md-4">
                <label className="form-label">Date of Birth</label>
                <input type="date" className="form-control" value={editForm.date_of_birth || ""}
                  onChange={(e) => setEditForm({ ...editForm, date_of_birth: e.target.value })} />
              </div>
              <div className="col-md-4">
                <label className="form-label">Curriculum</label>
                <select className="form-select" value={editForm.curriculum_type}
                  onChange={(e) => setEditForm({ ...editForm, curriculum_type: e.target.value })}>
                  <option value="CBC">CBC</option>
                  <option value="8-4-4">8-4-4 (Legacy)</option>
                </select>
              </div>
              <div className="col-md-4">
                <label className="form-label">UPI / NEMIS No</label>
                <input className="form-control" value={editForm.upi_number}
                  onChange={(e) => setEditForm({ ...editForm, upi_number: e.target.value })} />
              </div>
              <div className="col-md-4 d-flex align-items-end">
                <div className="form-check">
                  <input className="form-check-input" type="checkbox" id="editIsActive"
                    checked={editForm.is_active}
                    onChange={(e) => setEditForm({ ...editForm, is_active: e.target.checked })} />
                  <label className="form-check-label" htmlFor="editIsActive">Active</label>
                </div>
              </div>
            </div>

            <h6 className="mt-4" style={{ fontWeight: 700 }}>Classroom</h6>
            <div className="row g-3">
              <div className="col-12">
                <label className="form-label">Current Classroom</label>
                <select className="form-select" value={editForm.classroom_id}
                  onChange={(e) => setEditForm({ ...editForm, classroom_id: e.target.value })}>
                  <option value="">Keep current classroom</option>
                  {admitClassrooms.map((c) => (
                    <option key={c.id} value={c.id}>
                      {c.grade_level_name} {c.stream_name} - {c.academic_year_year}
                    </option>
                  ))}
                </select>
                <div className="form-text" style={{ fontSize: "var(--fs-xs)" }}>
                  Only reassigns their current-year class. To move a student up a grade, use Promote instead.
                </div>
              </div>
            </div>

            <h6 className="mt-4" style={{ fontWeight: 700 }}>Parent / Guardian</h6>
            <div className="row g-3">
              <div className="col-md-4">
                <label className="form-label">Guardian Name</label>
                <input className="form-control" value={editForm.guardian_name}
                  onChange={(e) => setEditForm({ ...editForm, guardian_name: e.target.value })} />
              </div>
              <div className="col-md-3">
                <label className="form-label">Guardian Phone</label>
                <input className="form-control" placeholder="07XXXXXXXX" value={editForm.guardian_phone}
                  onChange={(e) => setEditForm({ ...editForm, guardian_phone: e.target.value })} />
              </div>
              <div className="col-md-3">
                <label className="form-label">Guardian Email</label>
                <input type="email" className="form-control" placeholder="optional" value={editForm.guardian_email}
                  onChange={(e) => setEditForm({ ...editForm, guardian_email: e.target.value })} />
              </div>
              <div className="col-md-2">
                <label className="form-label">Relationship</label>
                <select className="form-select" value={editForm.guardian_relationship}
                  onChange={(e) => setEditForm({ ...editForm, guardian_relationship: e.target.value })}>
                  <option value="MOTHER">Mother</option>
                  <option value="FATHER">Father</option>
                  <option value="GUARDIAN">Guardian</option>
                </select>
              </div>
              <div className="col-12">
                <div className="form-text" style={{ fontSize: "var(--fs-xs)" }}>
                  Leave phone blank to leave the current guardian link unchanged. Changing the phone
                  number replaces the linked guardian entirely (reusing an existing parent account if
                  that number is already registered). Email only fills in / updates the guardian's
                  email — it never touches the phone-based link on its own.
                </div>
              </div>
            </div>

            <div className="mt-4 d-flex gap-2 justify-content-end">
              <button type="button" className="btn btn-secondary" onClick={() => setShowEditModal(false)}>Cancel</button>
              <button className="btn btn-success" type="submit" disabled={editSaving}>
                {editSaving ? "Saving..." : "Save Changes"}
              </button>
            </div>
          </form>
        )}
      </Modal>

      {/* ---------------- RESET PASSWORD MODAL ---------------- */}
      <Modal show={showResetModal} onClose={() => setShowResetModal(false)} title="Reset Password">
        {resetTarget && (
          resetResult ? (
            <div>
              <div className="alert alert-success">
                Password reset for <strong>{resetTarget.full_name}</strong>.
              </div>
              <p>New password: <code>{resetResult}</code></p>
              <p className="text-muted-soft" style={{ fontSize: "var(--fs-xs)" }}>
                Share this with the student securely — it won't be shown again.
              </p>
              <div className="d-flex justify-content-end">
                <button className="btn btn-secondary" onClick={() => setShowResetModal(false)}>Close</button>
              </div>
            </div>
          ) : (
            <form onSubmit={handleReset}>
              <p>Resetting password for <strong>{resetTarget.full_name}</strong> ({resetTarget.admission_no}).</p>
              <label className="form-label">New Password (optional)</label>
              <input
                className="form-control"
                placeholder="Leave blank to reset to password123"
                value={resetPasswordValue}
                onChange={(e) => setResetPasswordValue(e.target.value)}
              />
              <div className="mt-3 d-flex gap-2 justify-content-end">
                <button type="button" className="btn btn-secondary" onClick={() => setShowResetModal(false)}>Cancel</button>
                <button className="btn btn-warning" type="submit" disabled={resetSaving}>
                  {resetSaving ? "Resetting..." : "Reset Password"}
                </button>
              </div>
            </form>
          )
        )}
      </Modal>
    </div>
  );
}