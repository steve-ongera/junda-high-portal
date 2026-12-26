//src/pages/teacher/marksentry.jsx
import { useEffect, useRef, useState, useMemo } from "react";
import api, { teacherApi, examsApi, studentsApi, calendarApi, academicsApi } from "../../services/api";
import Breadcrumb from "../../components/Breadcrumb";
import jsPDF from "jspdf";
import autoTable from "jspdf-autotable";
import logoImage from "../../assets/junda_high_logo.svg";

// ---- School wording (same as the report card / roster / fee PDFs) ----
const SCHOOL_NAME = "JUNDA HIGH SCHOOL";
const SCHOOL_ADDRESS = "P.O BOX 87073-80100, MOMBASA   |   Email: jundahighschool83@gmail.com";
const SCHOOL_MOTTO = "STRIVE TO EXCELL"; // spelled as on the school's sample report card

const getImageBase64 = (url) =>
  new Promise((resolve) => {
    const img = new Image();
    img.crossOrigin = "Anonymous";
    img.src = url;
    img.onload = () => {
      const canvas = document.createElement("canvas");
      canvas.width = img.width;
      canvas.height = img.height;
      canvas.getContext("2d").drawImage(img, 0, 0);
      resolve(canvas.toDataURL("image/png"));
    };
    img.onerror = () => resolve(null);
  });

// Draws the logo at its natural aspect ratio within a max height and width
const placeLogo = (doc, logo, x, y, maxH, maxW) => {
  if (!logo) return;
  const props = doc.getImageProperties(logo);
  const ratio = props.width / props.height;
  let h = maxH;
  let w = h * ratio;
  if (w > maxW) {
    w = maxW;
    h = w / ratio;
  }
  doc.addImage(logo, "PNG", x, y, w, h);
};

const rowsOf = (res) => res.data.results ?? res.data;
const columnKeys = (subj) => {
  const papers = (subj?.papers ?? []).slice().sort((a, b) => a.paper_number - b.paper_number);
  return papers.length ? papers.map((p) => String(p.id)) : ["single"];
};
const blankCell = () => ({ marks_obtained: "", is_absent: false });
const hasValue = (v) => v !== "" && v != null;
const spinner = <span className="spinner-border spinner-border-sm me-1" role="status" aria-hidden="true"></span>;
const blue = { color: "var(--blue-700)" };

export default function TeacherMarkEntry() {
  const [allocations, setAllocations] = useState([]);
  const [classroomsById, setClassroomsById] = useState({});
  const [subjectsById, setSubjectsById] = useState({});
  const [exams, setExams] = useState([]);
  const [examsLoading, setExamsLoading] = useState(false);
  const [selectedAllocation, setSelectedAllocation] = useState("");
  const [selectedExam, setSelectedExam] = useState("");
  const [enrollments, setEnrollments] = useState([]);
  const [marks, setMarks] = useState({});
  const [message, setMessage] = useState("");
  const [messageType, setMessageType] = useState("info");
  const [saving, setSaving] = useState(false);
  const [addingPaper, setAddingPaper] = useState(false);
  const [loading, setLoading] = useState(false);
  const [marksLoading, setMarksLoading] = useState(false);
  const [downloadingPdf, setDownloadingPdf] = useState(false);

  // Setup for THIS exam + class + subject (stored in ExamPaperSetup)
  const [papersSat, setPapersSat] = useState({}); // { key: false } = not sat
  const [paperMax, setPaperMax] = useState({}); // { key: "60" } = out of
  const [savedPapers, setSavedPapers] = useState(new Set()); // papers with marks on the server

  const subjectsByIdRef = useRef({});
  useEffect(() => { subjectsByIdRef.current = subjectsById; }, [subjectsById]);

  const notify = (text, type = "danger") => {
    setMessage(text);
    setMessageType(type);
  };

  useEffect(() => {
    setPapersSat({});
    setPaperMax({});
    setSavedPapers(new Set());
  }, [selectedAllocation, selectedExam]);

  useEffect(() => {
    const loadStatic = async () => {
      setLoading(true);
      try {
        const [allocRes, classroomsRes, subjectsRes] = await Promise.all([
          teacherApi.myAllocations(),
          academicsApi.classrooms({ page_size: 200 }),
          academicsApi.subjects(),
        ]);
        setAllocations(rowsOf(allocRes));
        setClassroomsById(Object.fromEntries(rowsOf(classroomsRes).map((c) => [c.id, c])));
        setSubjectsById(Object.fromEntries(rowsOf(subjectsRes).map((s) => [s.id, s])));
      } catch (error) {
        console.error("Failed to load data:", error);
      } finally {
        setLoading(false);
      }
    };
    loadStatic();
  }, []);

  const allocation = allocations.find((a) => String(a.id) === String(selectedAllocation));

  useEffect(() => {
    setSelectedExam("");
    const classroom = allocation && classroomsById[allocation.classroom];
    if (!classroom) { setExams([]); return; }

    const load = async () => {
      setExamsLoading(true);
      try {
        const [termsRes, examsRes] = await Promise.all([
          calendarApi.terms({ academic_year: allocation.academic_year }),
          examsApi.exams({ grade_level: classroom.grade_level }),
        ]);
        const termIds = new Set(rowsOf(termsRes).map((t) => t.id));
        setExams(rowsOf(examsRes).filter((ex) => termIds.has(ex.term)));
      } catch (error) {
        console.error("Failed to load exams:", error);
        setExams([]);
      } finally {
        setExamsLoading(false);
      }
    };
    load();
  }, [selectedAllocation, allocation, classroomsById]);

  const subject = allocation ? subjectsById[allocation.subject] : null;

  const configuredPapers = useMemo(
    () => (subject?.papers ?? []).slice().sort((a, b) => a.paper_number - b.paper_number),
    [subject]
  );

  // default_max = the subject's maximum; max_marks = what THIS exam is out of
  const paperColumns = useMemo(() => {
    const base = configuredPapers.length
      ? configuredPapers.map((p) => ({
          key: String(p.id),
          id: p.id,
          label: p.name || `Paper ${p.paper_number}`,
          default_max: Number(p.max_marks) || 100,
        }))
      : [{ key: "single", id: null, label: "Marks", default_max: 100 }];
    return base.map((c) => ({ ...c, max_marks: Number(paperMax[c.key]) || c.default_max }));
  }, [configuredPapers, paperMax]);

  const activePaperColumns = useMemo(
    () => paperColumns.filter((c) => papersSat[c.key] !== false),
    [paperColumns, papersSat]
  );

  const fetchAllEnrollments = async (classroomId) => {
    let results = [];
    let nextUrl = null;
    do {
      const { data } = nextUrl
        ? await api.get(nextUrl)
        : await studentsApi.enrollments({ classroom: classroomId, status: "ACTIVE", page_size: 500 });
      results = results.concat(data.results ?? data);
      nextUrl = data.next || null;
    } while (nextUrl);
    return results;
  };

  useEffect(() => {
    if (!allocation) { setEnrollments([]); setMarks({}); return; }
    setLoading(true);
    fetchAllEnrollments(allocation.classroom).then((list) => {
      setEnrollments(list);
      const cols = columnKeys(subjectsByIdRef.current[allocation.subject]);
      setMarks(Object.fromEntries(
        list.map((e) => [e.id, Object.fromEntries(cols.map((key) => [key, blankCell()]))])
      ));
      setLoading(false);
    }).catch(() => setLoading(false));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [selectedAllocation]);

  // Load saved marks and this exam's saved setup
  useEffect(() => {
    if (!allocation || !selectedExam || enrollments.length === 0) return;
    const cols = columnKeys(subjectsByIdRef.current[allocation.subject]);
    let cancelled = false;
    setMarksLoading(true);

    Promise.all([
      examsApi.results({
        exam: selectedExam,
        subject: allocation.subject,
        enrollment__classroom: allocation.classroom,
        page_size: 1000,
      }),
      examsApi.paperSetup({ exam: selectedExam, subject: allocation.subject, classroom: allocation.classroom }),
    ]).then(([resultsRes, setupRes]) => {
      if (cancelled) return;
      const list = rowsOf(resultsRes);
      const setup = setupRes.data;

      setMarks((prev) => {
        const next = { ...prev };
        enrollments.forEach((en) => {
          next[en.id] = { ...next[en.id] };
          cols.forEach((key) => { next[en.id][key] = next[en.id][key] || blankCell(); });
        });
        list.forEach((r) => {
          const key = r.paper ? String(r.paper) : "single";
          if (!next[r.enrollment]) return;
          next[r.enrollment] = {
            ...next[r.enrollment],
            [key]: { marks_obtained: r.is_absent ? "" : (r.marks_obtained ?? ""), is_absent: r.is_absent },
          };
        });
        return next;
      });

      const keysWithRows = new Set();
      const rowMaxes = {};
      list.forEach((r) => {
        const key = r.paper ? String(r.paper) : "single";
        if (!cols.includes(key)) return;
        keysWithRows.add(key);
        if (Number(r.max_marks) > 0 && rowMaxes[key] === undefined) rowMaxes[key] = String(Number(r.max_marks));
      });
      setSavedPapers(keysWithRows);

      const sat = {};
      let maxes = {};
      if (setup.configured) {
        const byKey = {};
        setup.papers.forEach((p) => { byKey[p.paper_id ? String(p.paper_id) : "single"] = p; });
        cols.forEach((key) => {
          const s = byKey[key];
          if (!s || !s.is_sat) sat[key] = false;
          if (s && Number(s.max_marks) > 0) maxes[key] = String(Number(s.max_marks));
        });
      } else if (keysWithRows.size > 0) {
        // older exam with no setup row: infer from the saved marks
        if (cols.length > 1) cols.forEach((key) => { if (!keysWithRows.has(key)) sat[key] = false; });
        maxes = rowMaxes;
      }
      setPapersSat(sat);
      setPaperMax(maxes);
    }).catch((err) => {
      console.error("Failed to load existing marks:", err);
    }).finally(() => {
      if (!cancelled) setMarksLoading(false);
    });

    return () => { cancelled = true; };
  }, [selectedExam, selectedAllocation, enrollments, allocation]);

  const updateMark = (enrollmentId, columnKey, field, value) => {
    setMarks((prev) => ({
      ...prev,
      [enrollmentId]: {
        ...prev[enrollmentId],
        [columnKey]: { ...prev[enrollmentId]?.[columnKey], [field]: value },
      },
    }));
  };

  const addPaperColumn = async () => {
    if (!subject) return;
    if (!window.confirm("The page will reload and unsaved marks will be lost. Add a paper?")) return;
    setAddingPaper(true);
    setMessage("");
    try {
      await api.post(`/classrooms/${allocation.classroom}/add_paper/`, { subject_id: subject.id });
      window.location.reload();
    } catch (err) {
      notify(err.response?.data?.detail || "Could not add paper.");
      setAddingPaper(false);
    }
  };

  const submit = async (e) => {
    e.preventDefault();
    setMessage("");
    if (!allocation || !selectedExam) return;

    for (const col of activePaperColumns) {
      if (!(Number(col.max_marks) > 0)) return notify(`Enter what ${col.label} is out of (more than 0).`);
    }
    for (const en of enrollments) {
      for (const col of activePaperColumns) {
        const cell = marks[en.id]?.[col.key];
        if (!cell || cell.is_absent || !hasValue(cell.marks_obtained)) continue;
        const v = Number(cell.marks_obtained);
        if (Number.isNaN(v) || v < 0 || v > col.max_marks) {
          return notify(
            `${en.student_name} (${en.admission_no}) has an invalid mark for ${col.label}: ` +
            `it must be between 0 and ${col.max_marks}.`
          );
        }
      }
    }

    // unticked papers that already have saved marks will be deleted
    const toRemove = paperColumns.filter((c) => papersSat[c.key] === false && savedPapers.has(c.key));
    if (
      toRemove.length &&
      !window.confirm(
        `${toRemove.map((c) => c.label).join(", ")}: marked as not sat in this exam.\n\n` +
        `Saving will permanently delete the saved marks. Continue?`
      )
    ) return;

    setSaving(true);
    try {
      await examsApi.savePaperSetup({
        exam_id: Number(selectedExam),
        subject_id: allocation.subject,
        classroom_id: allocation.classroom,
        papers: paperColumns.map((c) => ({
          paper_id: c.id,
          is_sat: papersSat[c.key] !== false,
          max_marks: Number(c.max_marks),
        })),
      });

      let totalSaved = 0;
      let totalErrors = 0;
      for (const col of activePaperColumns) {
        const rows = enrollments.map((en) => {
          const cell = marks[en.id]?.[col.key] || {};
          return {
            enrollment_id: en.id,
            marks_obtained: cell.is_absent || !hasValue(cell.marks_obtained) ? null : Number(cell.marks_obtained),
            is_absent: !!cell.is_absent,
          };
        });
        const { data } = await examsApi.bulkEntry({
          exam_id: Number(selectedExam),
          subject_id: allocation.subject,
          paper_id: col.id,
          max_marks: Number(col.max_marks),
          rows,
        });
        totalSaved += data.saved.length;
        totalErrors += data.errors.length;
      }

      setSavedPapers(new Set(activePaperColumns.map((c) => c.key)));
      notify(
        `Saved ${totalSaved} mark(s).${totalErrors ? ` ${totalErrors} error(s).` : ""}`,
        totalErrors ? "warning" : "success"
      );
    } catch (err) {
      notify(err.response?.data?.detail || "Could not save marks.");
    } finally {
      setSaving(false);
    }
  };

  const getMarksCount = () =>
    enrollments.reduce(
      (n, en) =>
        n + activePaperColumns.filter((col) => {
          const cell = marks[en.id]?.[col.key];
          return cell && (cell.is_absent || hasValue(cell.marks_obtained));
        }).length,
      0
    );

  const totalStudents = enrollments.length;
  const totalCells = totalStudents * activePaperColumns.length;
  const marksCount = getMarksCount();

  // Students ranked by total % across the papers sat
  const sortedStudents = useMemo(() => {
    const list = enrollments.map((en) => {
      let marksTotal = 0;
      let maxTotal = 0;
      let hasAny = false;
      const perPaper = activePaperColumns.map((col) => {
        const cell = marks[en.id]?.[col.key] || {};
        const maxM = Number(col.max_marks) || 0;
        if (cell.is_absent) {
          maxTotal += maxM;
          return "Abs";
        }
        if (!hasValue(cell.marks_obtained)) return "-";
        marksTotal += Number(cell.marks_obtained);
        maxTotal += maxM;
        hasAny = true;
        return String(Number(cell.marks_obtained));
      });
      const percentage = maxTotal > 0 && hasAny ? (marksTotal / maxTotal) * 100 : null;
      return { enrollment: en, perPaper, percentage };
    });
    return list.sort((a, b) => (b.percentage ?? -1) - (a.percentage ?? -1));
  }, [enrollments, marks, activePaperColumns]);

  const handleDownloadClassPdf = async () => {
    if (!enrollments.length) return;
    try {
      setDownloadingPdf(true);
      const wide = activePaperColumns.length > 1;
      const doc = new jsPDF({ orientation: wide ? "landscape" : "portrait", unit: "mm", format: "a4" });
      const pageWidth = doc.internal.pageSize.getWidth();
      const pageHeight = doc.internal.pageSize.getHeight();
      const M = 12;
      const navy = [31, 56, 100];
      const black = [0, 0, 0];
      const footerLineY = pageHeight - 14;

      const text = (value, x, y, { size = 9, style = "normal", color = black, align = "left" } = {}) => {
        doc.setFont("helvetica", style);
        doc.setFontSize(size);
        doc.setTextColor(...color);
        doc.text(value, x, y, { align });
      };

      const examObj = exams.find((e) => String(e.id) === String(selectedExam));
      const generatedOn = new Date().toLocaleDateString("en-KE", { year: "numeric", month: "long", day: "numeric" });

      // header
      placeLogo(doc, await getImageBase64(logoImage), M, 9, 21, 34);
      const centre = pageWidth / 2;
      text(SCHOOL_NAME, centre, 17, { size: 18, style: "bold", color: navy, align: "center" });
      text(SCHOOL_ADDRESS, centre, 23, { size: 8, align: "center" });
      text(SCHOOL_MOTTO, centre, 27.5, { size: 7.5, style: "italic", color: [110, 110, 110], align: "center" });
      text(`Generated ${generatedOn}`, pageWidth - M, 12, { size: 7, color: [110, 110, 110], align: "right" });
      doc.setDrawColor(...navy);
      doc.setLineWidth(0.6);
      doc.line(M, 34, pageWidth - M, 34);
      text("CLASS PERFORMANCE REPORT", centre, 41, { size: 10.5, style: "bold", color: navy, align: "center" });

      const label = { cellWidth: 30, fontStyle: "bold", fillColor: [241, 245, 249], textColor: [71, 85, 105] };
      const tableStyles = {
        fontSize: 9, cellPadding: 2.5, lineColor: [226, 232, 240], lineWidth: 0.1, textColor: [51, 65, 85],
      };
      autoTable(doc, {
        startY: 46,
        theme: "grid",
        body: [
          ["Subject", allocation?.subject_name || "-", "Class", allocation?.classroom_label || "-"],
          ["Exam", examObj?.name || "-", "Exam Type", examObj?.exam_type_name || "-"],
          ["Papers", activePaperColumns.map((c) => `${c.label} (/${c.max_marks})`).join(", "),
            "Students", String(sortedStudents.length)],
        ],
        styles: tableStyles,
        columnStyles: { 0: label, 1: { cellWidth: wide ? 80 : 60 }, 2: label, 3: { cellWidth: "auto" } },
        margin: { left: M, right: M, bottom: 22 },
      });

      const overallCol = 3 + activePaperColumns.length;
      const columnStyles = {
        0: { cellWidth: 10, halign: "center" },
        1: { cellWidth: wide ? 40 : 42 },
        2: { cellWidth: wide ? 72 : 76 },
        [overallCol]: { cellWidth: 26, halign: "right" },
      };
      activePaperColumns.forEach((_, i) => {
        columnStyles[3 + i] = { cellWidth: wide ? 26 : 30, halign: "center" };
      });

      autoTable(doc, {
        startY: doc.lastAutoTable.finalY + 6,
        head: [["#", "Adm No", "Student",
          ...activePaperColumns.map((c) => `${c.label} (/${c.max_marks})`), "Overall %"]],
        body: sortedStudents.map((s, i) => [
          i + 1,
          s.enrollment.admission_no,
          s.enrollment.student_name,
          ...s.perPaper,
          s.percentage !== null ? `${s.percentage.toFixed(1)}%` : "-",
        ]),
        theme: "grid",
        styles: { ...tableStyles, overflow: "ellipsize", valign: "middle" },
        headStyles: { fillColor: navy, textColor: [255, 255, 255], fontStyle: "bold", lineColor: navy },
        alternateRowStyles: { fillColor: [248, 250, 252] },
        columnStyles,
        margin: { top: 14, left: M, right: M, bottom: 22 },
        didParseCell: (data) => {
          if (data.section !== "body") return;
          if (data.column.index === overallCol) {
            data.cell.styles.fontStyle = "bold";
            data.cell.styles.textColor = [15, 23, 42];
          }
          if (data.column.index >= 3 && data.column.index < overallCol && data.cell.raw === "Abs") {
            data.cell.styles.textColor = [220, 38, 38];
            data.cell.styles.fontStyle = "bold";
          }
        },
      });

      // signatures
      let finalY = doc.lastAutoTable.finalY + 14;
      if (finalY > pageHeight - 36) {
        doc.addPage();
        finalY = 24;
      }
      doc.setDrawColor(...black);
      doc.setLineWidth(0.25);
      [["Class Teacher's Signature:", M, 90], ["Principal's Signature:", pageWidth - 90, pageWidth - M]]
        .forEach(([title, x, end]) => {
          text(title, x, finalY, { style: "bold" });
          doc.line(x, finalY + 10, end, finalY + 10);
          text("Sign & Official Stamp", x, finalY + 14, { size: 7.5, color: [100, 100, 100] });
        });

      // footer on every page
      const totalPages = doc.getNumberOfPages();
      for (let p = 1; p <= totalPages; p++) {
        doc.setPage(p);
        doc.setDrawColor(...black);
        doc.setLineWidth(0.15);
        doc.line(M, footerLineY, pageWidth - M, footerLineY);
        text("© Junda High School. All rights reserved.", M, footerLineY + 4, { size: 6, style: "bold" });
        text(`Page ${p} of ${totalPages}`, centre, footerLineY + 4, { size: 6, align: "center" });
        text(" Powered by Masomo Portal (www.masomoportal.com).", pageWidth - M, footerLineY + 4,
          { size: 5.5, style: "italic", color: [90, 90, 90], align: "right" });
        text(
          "This document is the property of Junda High School. It contains confidential student information. Duplication or unauthorized printing is prohibited.",
          M, footerLineY + 7.5, { size: 5.2, color: [90, 90, 90] }
        );
      }

      const safe = (v, fallback) => (v || fallback).replace(/\s+/g, "_");
      doc.save(
        `Class_Report_${safe(allocation?.subject_name, "subject")}_` +
        `${safe(allocation?.classroom_label, "class")}_${safe(examObj?.name, "exam")}.pdf`
      );
    } catch (err) {
      console.error("Failed to generate class PDF:", err);
      notify("Could not generate the class PDF.");
    } finally {
      setDownloadingPdf(false);
    }
  };

  return (
    <div>
      <Breadcrumb items={[
        { label: "Dashboard", href: "/teacher" },
        { label: "Marks", href: "/teacher/marks" },
        { label: "Enter Marks", href: "#" },
      ]} />

      <div className="page-header">
        <div className="d-flex align-items-center gap-3">
          <div>
            <h1 className="page-title">Enter Marks</h1>
            <p className="page-subtitle mb-0">
              Pick one of your classes, choose an exam, set which papers were sat and what they are out of,
              then key in the whole class.
            </p>
          </div>
        </div>
      </div>

      {message && (
        <div className={`alert alert-${messageType} alert-dismissible fade show`} role="alert">
          {message}
          <button type="button" className="btn-close" onClick={() => setMessage("")}></button>
        </div>
      )}

      <div className="card p-4 mb-4">
        <div className="row g-3">
          <div className="col-md-6">
            <label className="form-label">Class & Subject</label>
            <select className="form-select" value={selectedAllocation}
              onChange={(e) => setSelectedAllocation(e.target.value)}>
              <option value="">Select...</option>
              {allocations.map((a) => (
                <option key={a.id} value={a.id}>{a.subject_name} — {a.classroom_label}</option>
              ))}
            </select>
            {allocations.length === 0 && !loading && (
              <div className="form-text-hint">You have no allocated classes yet.</div>
            )}
          </div>
          <div className="col-md-6">
            <label className="form-label">Exam</label>
            <select className="form-select" value={selectedExam} disabled={!allocation || examsLoading}
              onChange={(e) => setSelectedExam(e.target.value)}>
              <option value="">
                {!allocation ? "Pick a class first..." : examsLoading ? "Loading exams..." : "Select..."}
              </option>
              {exams.map((ex) => (
                <option key={ex.id} value={ex.id}>
                  {ex.name} ({ex.exam_type_name}){!ex.is_published ? " — unpublished" : ""}
                </option>
              ))}
            </select>
            {allocation && !examsLoading && exams.length === 0 && (
              <div className="form-text-hint">No exams set up yet for this grade this academic year.</div>
            )}
          </div>
        </div>
      </div>

      {selectedAllocation && selectedExam && (
        loading ? (
          <div className="table-wrap p-4">{spinner} Loading students...</div>
        ) : enrollments.length === 0 ? (
          <div className="table-wrap">
            <div className="empty-state">
              <i className="bi bi-person-x"></i>
              <h6>No students found</h6>
              <p className="text-muted-soft">This class has no active students enrolled.</p>
            </div>
          </div>
        ) : (
          <form onSubmit={submit}>
            <div className="table-wrap">
              <div className="table-wrap__header">
                <span style={{ fontWeight: 600, color: "var(--ink-900)" }}>
                  <i className="bi bi-person-lines-fill me-2"></i>
                  Students <span className="badge badge-neutral ms-2">{totalStudents}</span>
                </span>
                <div className="d-flex align-items-center gap-3 flex-wrap">
                  <span style={{ fontSize: "var(--fs-xs)", color: "var(--ink-400)" }}>
                    {marksLoading ? <>{spinner} Loading saved marks...</> : `${marksCount} of ${totalCells} entered`}
                  </span>
                  <button type="button" className="btn btn-sm btn-outline-primary" onClick={addPaperColumn}
                    disabled={addingPaper || !subject} title="Add another paper (e.g. Paper 2, Paper 3)">
                    {addingPaper ? spinner : <i className="bi bi-plus-lg me-1"></i>}
                    Add Paper
                  </button>
                  <button type="button" className="btn btn-sm btn-outline-success" onClick={handleDownloadClassPdf}
                    disabled={downloadingPdf || marksLoading}>
                    {downloadingPdf ? spinner : <i className="bi bi-file-earmark-pdf me-1"></i>}
                    {downloadingPdf ? "Preparing..." : "Download Report (PDF)"}
                  </button>
                </div>
              </div>

              {/* Papers sat + what each is out of, for this exam only */}
              <div className="d-flex align-items-center gap-4 flex-wrap px-3 py-2"
                style={{ fontSize: "var(--fs-sm)", borderBottom: "1px solid var(--border-color)" }}>
                <strong>
                  <i className="bi bi-sliders me-1" style={blue}></i>
                  {paperColumns.length > 1 ? "Papers sat & marks out of:" : "This exam is out of:"}
                </strong>
                {paperColumns.map((col) => {
                  const isSat = papersSat[col.key] !== false;
                  return (
                    <div key={col.key} className="d-flex align-items-center gap-2">
                      {paperColumns.length > 1 ? (
                        <label className="d-flex align-items-center gap-1 mb-0">
                          <input type="checkbox" className="form-check-input mt-0" checked={isSat}
                            disabled={isSat && activePaperColumns.length === 1}
                            onChange={(e) => setPapersSat((prev) => ({ ...prev, [col.key]: e.target.checked }))} />
                          {col.label}
                        </label>
                      ) : (
                        <span>{col.label}</span>
                      )}
                      <span style={{ color: "var(--ink-400)" }}>out of</span>
                      <input type="number" className="form-control form-control-sm" style={{ width: 80 }}
                        min="1" step="any" disabled={!isSat}
                        value={paperMax[col.key] ?? String(col.default_max)}
                        onChange={(e) => setPaperMax((prev) => ({ ...prev, [col.key]: e.target.value }))} />
                    </div>
                  );
                })}
                <span style={{ fontSize: "var(--fs-xs)", color: "var(--ink-400)" }}>
                  Applies to this exam, class and subject. Press Save Marks to keep it.
                </span>
              </div>

              <div className="table-responsive">
                <table className="table table-hover mb-0">
                  <thead>
                    <tr>
                      <th style={{ width: 120 }}>Admission No</th>
                      <th>Student</th>
                      {activePaperColumns.map((col) => (
                        <th key={col.key} style={{ minWidth: 170 }}>{col.label} (out of {col.max_marks})</th>
                      ))}
                    </tr>
                  </thead>
                  <tbody>
                    {enrollments.map((en) => (
                      <tr key={en.id}>
                        <td style={{ fontWeight: 600, fontSize: "var(--fs-sm)", ...blue }}>{en.admission_no}</td>
                        <td>
                          <div className="table-avatar-cell">
                            <div className="avatar-sm">
                              {en.student_name?.split(" ").map((n) => n[0]).join("") || "S"}
                            </div>
                            <span className="cell-name">{en.student_name}</span>
                          </div>
                        </td>
                        {activePaperColumns.map((col) => {
                          const cell = marks[en.id]?.[col.key] || blankCell();
                          return (
                            <td key={col.key}>
                              <div className="d-flex align-items-center gap-2">
                                <input type="number" className="form-control form-control-sm" style={{ maxWidth: 90 }}
                                  min="0" max={col.max_marks} step="any" placeholder={`0-${col.max_marks}`}
                                  disabled={cell.is_absent} value={cell.marks_obtained}
                                  onWheel={(e) => e.currentTarget.blur()}
                                  onChange={(e) => updateMark(en.id, col.key, "marks_obtained", e.target.value)} />
                                <label className="d-flex align-items-center gap-1 mb-0"
                                  style={{ fontSize: "var(--fs-xs)" }}>
                                  <input type="checkbox" className="form-check-input mt-0" checked={cell.is_absent}
                                    onChange={(e) => updateMark(en.id, col.key, "is_absent", e.target.checked)} />
                                  Abs
                                </label>
                              </div>
                            </td>
                          );
                        })}
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </div>

            <div className="mt-3 d-flex gap-2">
              <button className="btn btn-success" type="submit" disabled={saving || marksLoading}>
                {saving ? spinner : <i className="bi bi-check2 me-2"></i>}
                {saving ? "Saving..." : "Save Marks"}
              </button>
              {marksCount > 0 && (
                <span className="badge badge-success d-flex align-items-center">{marksCount} marks ready to save</span>
              )}
            </div>
          </form>
        )
      )}
    </div>
  );
}