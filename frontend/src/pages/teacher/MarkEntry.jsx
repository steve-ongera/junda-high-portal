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

// Load an image URL as a base64 data URL (for embedding the logo in PDFs)
const getImageBase64 = (url) =>
  new Promise((resolve) => {
    const img = new Image();
    img.crossOrigin = "Anonymous";
    img.src = url;
    img.onload = () => {
      const canvas = document.createElement("canvas");
      canvas.width = img.width;
      canvas.height = img.height;
      const ctx = canvas.getContext("2d");
      ctx.drawImage(img, 0, 0);
      resolve(canvas.toDataURL("image/png"));
    };
    img.onerror = () => resolve(null);
  });

// Draws the logo at its NATURAL aspect ratio (never squashed into a square),
// limited by a max height and a max width. Returns the size it was drawn at.
const placeLogo = (doc, logo, x, y, maxH, maxW) => {
  if (!logo) return { w: 0, h: 0 };
  const props = doc.getImageProperties(logo);
  const ratio = props.width / props.height;
  let h = maxH;
  let w = h * ratio;
  if (w > maxW) {
    w = maxW;
    h = w / ratio;
  }
  doc.addImage(logo, "PNG", x, y, w, h);
  return { w, h };
};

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

  // Setup for THIS exam + class + subject (stored in ExamPaperSetup):
  //   papersSat: { [paperKey]: false } = not sat (hidden, not saved, not counted)
  //   paperMax : { [paperKey]: "60" }  = what this exam is out of
  const [papersSat, setPapersSat] = useState({});
  const [paperMax, setPaperMax] = useState({});

  // Paper keys that already have saved marks on the server (used to warn
  // before an untick deletes them).
  const [savedPapers, setSavedPapers] = useState(new Set());

  const subjectsByIdRef = useRef({});
  useEffect(() => { subjectsByIdRef.current = subjectsById; }, [subjectsById]);

  // A new class/subject or a new exam starts fresh; the effect that loads
  // saved data then restores this exam's own setup.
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
        setAllocations(allocRes.data.results ?? allocRes.data);

        const cMap = {};
        (classroomsRes.data.results ?? classroomsRes.data).forEach((c) => { cMap[c.id] = c; });
        setClassroomsById(cMap);

        const sMap = {};
        (subjectsRes.data.results ?? subjectsRes.data).forEach((s) => { sMap[s.id] = s; });
        setSubjectsById(sMap);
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
    if (!allocation) { setExams([]); return; }

    const classroom = classroomsById[allocation.classroom];
    if (!classroom) { setExams([]); return; }

    const load = async () => {
      setExamsLoading(true);
      try {
        const [termsRes, examsRes] = await Promise.all([
          calendarApi.terms({ academic_year: allocation.academic_year }),
          examsApi.exams({ grade_level: classroom.grade_level }),
        ]);
        const termIds = new Set((termsRes.data.results ?? termsRes.data).map((t) => t.id));
        const allExams = examsRes.data.results ?? examsRes.data;
        setExams(allExams.filter((ex) => termIds.has(ex.term)));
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

  // Every paper of the subject. `default_max` is the subject's configured
  // maximum (only a starting value); `max_marks` is what THIS exam is out of.
  const paperColumns = useMemo(() => {
    if (configuredPapers.length > 0) {
      return configuredPapers.map((p) => {
        const key = String(p.id);
        const def = Number(p.max_marks) || 100;
        return {
          key,
          id: p.id,
          label: p.name || `Paper ${p.paper_number}`,
          default_max: def,
          max_marks: Number(paperMax[key]) || def,
        };
      });
    }
    return [{
      key: "single",
      id: null,
      label: "Marks",
      default_max: 100,
      max_marks: Number(paperMax.single) || 100,
    }];
  }, [configuredPapers, paperMax]);

  // Only the papers actually sat in this exam. Everything that shows, saves,
  // counts or prints marks uses this list.
  const activePaperColumns = useMemo(
    () => paperColumns.filter((c) => papersSat[c.key] !== false),
    [paperColumns, papersSat]
  );

  const fetchAllEnrollments = async (classroomId) => {
    let results = [];
    let nextUrl = null;
    let params = { classroom: classroomId, status: "ACTIVE", page_size: 500 };

    do {
      const { data } = nextUrl ? await api.get(nextUrl) : await studentsApi.enrollments(params);
      results = results.concat(data.results ?? data);
      nextUrl = data.next || null;
      params = null;
    } while (nextUrl);

    return results;
  };

  useEffect(() => {
    if (!allocation) { setEnrollments([]); setMarks({}); return; }
    setLoading(true);
    fetchAllEnrollments(allocation.classroom).then((list) => {
      setEnrollments(list);

      const subj = subjectsByIdRef.current[allocation.subject];
      const configured = (subj?.papers ?? []).slice().sort((a, b) => a.paper_number - b.paper_number);
      const cols = configured.length > 0
        ? configured.map((p) => String(p.id))
        : ["single"];

      const initial = {};
      list.forEach((e) => {
        initial[e.id] = {};
        cols.forEach((key) => { initial[e.id][key] = { marks_obtained: "", is_absent: false }; });
      });
      setMarks(initial);
      setLoading(false);
    }).catch(() => setLoading(false));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [selectedAllocation]);

  // Load, for this class + subject + exam:
  //   - the saved marks
  //   - the saved setup (papers sat + what each is out of)
  // Exams from before the setup existed have no setup row: for those we fall
  // back to reading it from the saved marks.
  useEffect(() => {
    if (!allocation || !selectedExam || enrollments.length === 0) return;

    const subj = subjectsByIdRef.current[allocation.subject];
    const configured = (subj?.papers ?? []).slice().sort((a, b) => a.paper_number - b.paper_number);
    const cols = configured.length > 0 ? configured.map((p) => String(p.id)) : ["single"];

    let cancelled = false;
    setMarksLoading(true);

    Promise.all([
      examsApi.results({
        exam: selectedExam,
        subject: allocation.subject,
        enrollment__classroom: allocation.classroom,
        page_size: 1000,
      }),
      examsApi.paperSetup({
        exam: selectedExam,
        subject: allocation.subject,
        classroom: allocation.classroom,
      }),
    ]).then(([resultsRes, setupRes]) => {
      if (cancelled) return;
      const list = resultsRes.data.results ?? resultsRes.data;
      const setup = setupRes.data;

      setMarks((prev) => {
        const next = { ...prev };
        enrollments.forEach((en) => {
          next[en.id] = { ...next[en.id] };
          cols.forEach((key) => {
            next[en.id][key] = next[en.id][key] || { marks_obtained: "", is_absent: false };
          });
        });
        list.forEach((r) => {
          const key = r.paper ? String(r.paper) : "single";
          if (!next[r.enrollment]) return;
          next[r.enrollment] = {
            ...next[r.enrollment],
            [key]: {
              marks_obtained: r.is_absent ? "" : (r.marks_obtained ?? ""),
              is_absent: r.is_absent,
            },
          };
        });
        return next;
      });

      // Papers that already have saved marks.
      const keysWithRows = new Set();
      const rowMaxes = {};
      list.forEach((r) => {
        const key = r.paper ? String(r.paper) : "single";
        if (!cols.includes(key)) return;
        keysWithRows.add(key);
        if (r.max_marks != null && Number(r.max_marks) > 0 && rowMaxes[key] === undefined) {
          rowMaxes[key] = String(Number(r.max_marks));
        }
      });
      setSavedPapers(keysWithRows);

      if (setup.configured) {
        // ---- this exam's own saved setup ----
        // A paper with no setup row (e.g. added to the subject later) was not
        // part of this exam, so it stays hidden here.
        const byKey = {};
        setup.papers.forEach((p) => { byKey[p.paper_id ? String(p.paper_id) : "single"] = p; });
        const sat = {};
        const maxes = {};
        cols.forEach((key) => {
          const s = byKey[key];
          if (!s || !s.is_sat) sat[key] = false;
          if (s && Number(s.max_marks) > 0) maxes[key] = String(Number(s.max_marks));
        });
        setPapersSat(sat);
        setPaperMax(maxes);
      } else if (keysWithRows.size > 0) {
        // ---- older exam with no setup row: infer from the saved marks ----
        const sat = {};
        if (cols.length > 1) {
          cols.forEach((key) => { if (!keysWithRows.has(key)) sat[key] = false; });
        }
        setPapersSat(sat);
        setPaperMax(rowMaxes);
      } else {
        // ---- brand new exam: everything ticked, subject defaults ----
        setPapersSat({});
        setPaperMax({});
      }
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
    setAddingPaper(true);
    setMessage("");
    try {
      const nextNumber = configuredPapers.length
        ? configuredPapers[configuredPapers.length - 1].paper_number + 1
        : 2;
      const { data: newPaper } = await academicsApi.addSubjectPaper({
        subject: subject.id,
        paper_number: nextNumber,
        name: `Paper ${nextNumber}`,
        max_marks: 100,
      });

      setSubjectsById((prev) => ({
        ...prev,
        [subject.id]: {
          ...prev[subject.id],
          has_papers: true,
          papers: [...(prev[subject.id].papers || []), newPaper],
        },
      }));

      // The paper is being added for the exam the teacher is on right now,
      // so it is ticked here. Other exams that already have a setup keep it hidden.
      setPapersSat((prev) => ({ ...prev, [String(newPaper.id)]: true }));

      setMarks((prev) => {
        const next = { ...prev };
        enrollments.forEach((en) => {
          next[en.id] = {
            ...next[en.id],
            [String(newPaper.id)]: { marks_obtained: "", is_absent: false },
          };
        });
        return next;
      });
    } catch (err) {
      setMessage(err.response?.data ? JSON.stringify(err.response.data) : "Could not add paper.");
      setMessageType("danger");
    } finally {
      setAddingPaper(false);
    }
  };

  const submit = async (e) => {
    e.preventDefault();
    setMessage("");
    if (!allocation || !selectedExam) return;

    // ---- validation: "out of" values and every mark against them ----
    for (const col of activePaperColumns) {
      if (!(Number(col.max_marks) > 0)) {
        setMessage(`Enter what ${col.label} is out of (more than 0).`);
        setMessageType("danger");
        return;
      }
    }
    for (const en of enrollments) {
      for (const col of activePaperColumns) {
        const cell = marks[en.id]?.[col.key];
        if (!cell || cell.is_absent) continue;
        if (cell.marks_obtained === "" || cell.marks_obtained == null) continue;
        const v = Number(cell.marks_obtained);
        if (Number.isNaN(v) || v < 0 || v > col.max_marks) {
          setMessage(
            `${en.student_name} (${en.admission_no}) has an invalid mark for ${col.label}: ` +
            `it must be between 0 and ${col.max_marks}.`
          );
          setMessageType("danger");
          return;
        }
      }
    }

    // Unticked papers that already have saved marks will be deleted.
    const toRemove = paperColumns.filter(
      (c) => papersSat[c.key] === false && savedPapers.has(c.key)
    );
    if (
      toRemove.length &&
      !window.confirm(
        `${toRemove.map((c) => c.label).join(", ")} ${toRemove.length > 1 ? "have" : "has"} saved marks ` +
        `but ${toRemove.length > 1 ? "are" : "is"} now marked as not sat in this exam.\n\n` +
        `Saving will permanently delete those marks. Continue?`
      )
    ) {
      return;
    }

    setSaving(true);
    try {
      // 1) Save this exam's setup (papers sat + out of) for this class + subject only.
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

      // 2) Save the marks for the papers that were sat.
      let totalSaved = 0;
      let totalErrors = 0;
      for (const col of activePaperColumns) {
        const rows = enrollments.map((en) => {
          const cell = marks[en.id]?.[col.key] || {};
          return {
            enrollment_id: en.id,
            marks_obtained: cell.is_absent
              ? null
              : (cell.marks_obtained === "" || cell.marks_obtained == null ? null : Number(cell.marks_obtained)),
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

      // Rows now exist for every paper that was sat.
      setSavedPapers(new Set(activePaperColumns.map((c) => c.key)));

      setMessage(` Saved ${totalSaved} mark(s).${totalErrors ? ` ${totalErrors} error(s).` : ""}`);
      setMessageType(totalErrors ? "warning" : "success");
    } catch (err) {
      setMessage(err.response?.data?.detail || "Could not save marks.");
      setMessageType("danger");
    } finally {
      setSaving(false);
    }
  };

  const getMarksCount = () => {
    let count = 0;
    enrollments.forEach((en) => {
      activePaperColumns.forEach((col) => {
        const cell = marks[en.id]?.[col.key];
        if (cell && (cell.is_absent || (cell.marks_obtained !== "" && cell.marks_obtained != null))) count++;
      });
    });
    return count;
  };

  const totalStudents = enrollments.length;
  const totalCells = totalStudents * activePaperColumns.length;

  // ---------------------------------------------------------------------
  // Per-student aggregate — total % across the papers SAT, sorted best first.
  // Uses this exam's own "out of" per paper.
  // ---------------------------------------------------------------------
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
          return { key: col.key, value: "Abs", absent: true };
        }
        if (cell.marks_obtained !== "" && cell.marks_obtained != null) {
          const v = Number(cell.marks_obtained);
          marksTotal += v;
          maxTotal += maxM;
          hasAny = true;
          return { key: col.key, value: String(v), absent: false };
        }
        return { key: col.key, value: "-", absent: false };
      });

      const percentage = maxTotal > 0 && hasAny ? (marksTotal / maxTotal) * 100 : null;

      return {
        enrollment: en,
        perPaper,
        marksTotal,
        maxTotal,
        percentage,
      };
    });

    return list.sort((a, b) => {
      if (a.percentage === null && b.percentage === null) return 0;
      if (a.percentage === null) return 1;
      if (b.percentage === null) return -1;
      return b.percentage - a.percentage;
    });
  }, [enrollments, marks, activePaperColumns]);

  // ---------------------------------------------------------------------
  // Download the class performance PDF — per-paper exact marks, no grade.
  // Only the papers sat in this exam are included.
  // ---------------------------------------------------------------------
  const handleDownloadClassPdf = async () => {
    if (!enrollments.length) return;
    try {
      setDownloadingPdf(true);

      // Landscape when there are multiple papers so the per-paper columns
      // have room; portrait for a single-paper subject (cleaner look).
      const hasMultiplePapers = activePaperColumns.length > 1;
      const orientation = hasMultiplePapers ? "landscape" : "portrait";
      const doc = new jsPDF({ orientation, unit: "mm", format: "a4" });
      const pageWidth = doc.internal.pageSize.getWidth();
      const pageHeight = doc.internal.pageSize.getHeight();
      const M = 12; // page margin
      const navy = [31, 56, 100];
      const black = [0, 0, 0];
      const footerLineY = pageHeight - 14; // thin line above the footer text

      const base64Logo = await getImageBase64(logoImage);

      const generatedOn = new Date().toLocaleDateString("en-KE", {
        year: "numeric", month: "long", day: "numeric",
      });

      const examObj = exams.find((e) => String(e.id) === String(selectedExam));

      // --- Header: logo (left), school details (centre), generated date (right) ---
      placeLogo(doc, base64Logo, M, 9, 21, 34);

      doc.setFont("helvetica", "bold");
      doc.setFontSize(18);
      doc.setTextColor(...navy);
      doc.text(SCHOOL_NAME, pageWidth / 2, 17, { align: "center" });

      doc.setFont("helvetica", "normal");
      doc.setFontSize(8);
      doc.setTextColor(...black);
      doc.text(SCHOOL_ADDRESS, pageWidth / 2, 23, { align: "center" });

      doc.setFont("helvetica", "italic");
      doc.setFontSize(7.5);
      doc.setTextColor(110, 110, 110);
      doc.text(SCHOOL_MOTTO, pageWidth / 2, 27.5, { align: "center" });

      doc.setFont("helvetica", "normal");
      doc.setFontSize(7);
      doc.setTextColor(110, 110, 110);
      doc.text(`Generated ${generatedOn}`, pageWidth - M, 12, { align: "right" });

      doc.setDrawColor(...navy);
      doc.setLineWidth(0.6);
      doc.line(M, 34, pageWidth - M, 34);

      // --- Title ---
      doc.setFont("helvetica", "bold");
      doc.setFontSize(10.5);
      doc.setTextColor(...navy);
      doc.text("CLASS PERFORMANCE REPORT", pageWidth / 2, 41, { align: "center" });

      // --- Meta block ---
      autoTable(doc, {
        startY: 46,
        theme: "grid",
        body: [
          ["Subject", allocation?.subject_name || "-", "Class", allocation?.classroom_label || "-"],
          ["Exam", examObj?.name || "-", "Exam Type", examObj?.exam_type_name || "-"],
          [
            "Papers",
            activePaperColumns.map((c) => `${c.label} (/${c.max_marks})`).join(", "),
            "Students",
            String(sortedStudents.length),
          ],
        ],
        styles: {
          fontSize: 9,
          cellPadding: 2.5,
          lineColor: [226, 232, 240],
          lineWidth: 0.1,
          textColor: [51, 65, 85],
        },
        columnStyles: {
          0: { cellWidth: 30, fontStyle: "bold", fillColor: [241, 245, 249], textColor: [71, 85, 105] },
          1: { cellWidth: hasMultiplePapers ? 80 : 60 },
          2: { cellWidth: 30, fontStyle: "bold", fillColor: [241, 245, 249], textColor: [71, 85, 105] },
          3: { cellWidth: "auto" },
        },
        margin: { left: M, right: M, bottom: 22 },
      });

      const cursorY = doc.lastAutoTable.finalY + 6;

      // --- Ranked students table: per-paper mark columns + overall % ---
      const tableColumn = [
        "#", "Adm No", "Student",
        ...activePaperColumns.map((c) => `${c.label} (/${c.max_marks})`),
        "Overall %",
      ];

      const tableRows = sortedStudents.map((s, i) => {
        const pct = s.percentage !== null ? `${s.percentage.toFixed(1)}%` : "-";
        const paperCells = activePaperColumns.map((col) => {
          const cell = s.perPaper.find((p) => p.key === col.key);
          return cell ? cell.value : "-";
        });
        return [i + 1, s.enrollment.admission_no, s.enrollment.student_name, ...paperCells, pct];
      });

      const colStyles = {
        0: { cellWidth: 10, halign: "center" },
        1: { cellWidth: hasMultiplePapers ? 40 : 42, halign: "left" },
        2: { cellWidth: hasMultiplePapers ? 72 : 76, halign: "left", overflow: "ellipsize" },
      };
      const perPaperWidth = hasMultiplePapers ? 26 : 30;
      activePaperColumns.forEach((_, idx) => {
        colStyles[3 + idx] = { cellWidth: perPaperWidth, halign: "center" };
      });
      colStyles[3 + activePaperColumns.length] = { cellWidth: 26, halign: "right" };

      autoTable(doc, {
        startY: cursorY,
        head: [tableColumn],
        body: tableRows,
        theme: "grid",
        styles: {
          fontSize: 9,
          cellPadding: 2.5,
          lineColor: [226, 232, 240],
          lineWidth: 0.1,
          textColor: [51, 65, 85],
          overflow: "ellipsize",
        },
        headStyles: {
          fillColor: navy,
          textColor: [255, 255, 255],
          fontStyle: "bold",
          fontSize: 9,
          cellPadding: 2.5,
          halign: "left",
          lineColor: navy,
        },
        bodyStyles: {
          fontSize: 9,
          textColor: [51, 65, 85],
          cellPadding: 2.5,
          valign: "middle",
        },
        alternateRowStyles: { fillColor: [248, 250, 252] },
        columnStyles: colStyles,
        margin: { top: 14, left: M, right: M, bottom: 22 },
        didParseCell: (data) => {
          if (data.section !== "body") return;
          const row = sortedStudents[data.row.index];
          if (!row) return;

          const overallColIdx = 3 + activePaperColumns.length;
          if (data.column.index === overallColIdx) {
            data.cell.styles.fontStyle = "bold";
            data.cell.styles.textColor = [15, 23, 42];
          }
          const isPaperCol = data.column.index >= 3 && data.column.index < overallColIdx;
          if (isPaperCol && String(data.cell.raw).toLowerCase() === "abs") {
            data.cell.styles.textColor = [220, 38, 38];
            data.cell.styles.fontStyle = "bold";
          }
        },
      });

      // --- Signature blocks ---
      let finalY = doc.lastAutoTable.finalY + 14;
      if (finalY > pageHeight - 36) {
        doc.addPage();
        finalY = 24;
      }

      doc.setDrawColor(...black);
      doc.setLineWidth(0.25);

      doc.setFont("helvetica", "bold");
      doc.setFontSize(9);
      doc.setTextColor(...black);
      doc.text("Class Teacher's Signature:", M, finalY);
      doc.line(M, finalY + 10, 90, finalY + 10);
      doc.setFont("helvetica", "normal");
      doc.setFontSize(7.5);
      doc.setTextColor(100, 100, 100);
      doc.text("Sign & Official Stamp", M, finalY + 14);

      doc.setFont("helvetica", "bold");
      doc.setFontSize(9);
      doc.setTextColor(...black);
      doc.text("Principal's Signature:", pageWidth - 90, finalY);
      doc.line(pageWidth - 90, finalY + 10, pageWidth - M, finalY + 10);
      doc.setFont("helvetica", "normal");
      doc.setFontSize(7.5);
      doc.setTextColor(100, 100, 100);
      doc.text("Sign & Official Stamp", pageWidth - 90, finalY + 14);

      // --- FOOTER on every page (same as the report card) ---
      const totalPages = doc.getNumberOfPages();
      for (let p = 1; p <= totalPages; p++) {
        doc.setPage(p);

        doc.setDrawColor(...black);
        doc.setLineWidth(0.15);
        doc.line(M, footerLineY, pageWidth - M, footerLineY);

        doc.setFont("helvetica", "bold");
        doc.setFontSize(6);
        doc.setTextColor(...black);
        doc.text("© Junda High School. All rights reserved.", M, footerLineY + 4);

        doc.setFont("helvetica", "normal");
        doc.setFontSize(6);
        doc.text(`Page ${p} of ${totalPages}`, pageWidth / 2, footerLineY + 4, { align: "center" });

        doc.setFont("helvetica", "italic");
        doc.setFontSize(5.5);
        doc.setTextColor(90, 90, 90);
        doc.text(
          " Powered by Masomo Portal (www.masomoportal.com).",
          pageWidth - M,
          footerLineY + 4,
          { align: "right" }
        );

        doc.setFont("helvetica", "normal");
        doc.setFontSize(5.2);
        doc.text(
          "This document is the property of Junda High School. It contains confidential student information. Duplication or unauthorized printing is prohibited.",
          M,
          footerLineY + 7.5
        );
      }

      const safeSubject = (allocation?.subject_name || "subject").replace(/\s+/g, "_");
      const safeClass = (allocation?.classroom_label || "class").replace(/\s+/g, "_");
      const safeExam = (examObj?.name || "exam").replace(/\s+/g, "_");
      doc.save(`Class_Report_${safeSubject}_${safeClass}_${safeExam}.pdf`);
    } catch (err) {
      console.error("Failed to generate class PDF:", err);
      setMessage("Could not generate the class PDF.");
      setMessageType("danger");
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

      {/* Page Header with logo */}
      <div className="page-header">
        <div className="d-flex align-items-center gap-3">
          <img
            src={logoImage}
            alt="Junda High School Shanzu"
            style={{ width: 48, height: 48, objectFit: "contain" }}
          />
          <div>
            <h1 className="page-title">Enter Marks</h1>
            <p className="page-subtitle mb-0">
              Pick one of your allocated classes, then choose from the exams already set up for that
              grade this academic year — key in the whole class at once.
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

      {/* Selection Form */}
      <div className="card p-4 mb-4">
        <h6 className="mb-3" style={{ fontWeight: 700, color: "var(--ink-900)" }}>
          <i className="bi bi-pencil-square me-2" style={{ color: "var(--blue-700)" }}></i>
          Select Class & Exam
        </h6>
        <div className="row g-3">
          <div className="col-md-6">
            <label className="form-label">
              <i className="bi bi-door-open me-1" style={{ color: "var(--blue-700)" }}></i>
              Class & Subject
            </label>
            <select
              className="form-select"
              value={selectedAllocation}
              onChange={(e) => setSelectedAllocation(e.target.value)}
            >
              <option value="">Select...</option>
              {allocations.map((a) => (
                <option key={a.id} value={a.id}>
                  {a.subject_name} — {a.classroom_label}
                </option>
              ))}
            </select>
            {allocations.length === 0 && !loading && (
              <div className="form-text-hint">
                <i className="bi bi-info-circle me-1"></i>
                You have no allocated classes yet.
              </div>
            )}
          </div>
          <div className="col-md-6">
            <label className="form-label">
              <i className="bi bi-clipboard me-1" style={{ color: "var(--blue-700)" }}></i>
              Exam
            </label>
            <select
              className="form-select"
              value={selectedExam}
              onChange={(e) => setSelectedExam(e.target.value)}
              disabled={!allocation || examsLoading}
            >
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
              <div className="form-text-hint">
                <i className="bi bi-info-circle me-1"></i>
                No exams set up yet for this grade this academic year.
              </div>
            )}
          </div>
        </div>
      </div>

      {/* Mark Entry Table */}
      {selectedAllocation && selectedExam && (
        <>
          {loading ? (
            <div className="table-wrap">
              <div className="table-wrap__header">
                <span style={{ fontWeight: 600, color: "var(--ink-900)" }}>
                  <i className="bi bi-person-lines-fill me-2"></i>
                  Students
                </span>
                <span className="skeleton skeleton-text" style={{ width: "100px" }}></span>
              </div>
              <div className="table-responsive">
                <table className="table mb-0">
                  <thead>
                    <tr>
                      <th><div className="skeleton skeleton-text" style={{ width: "80px" }}></div></th>
                      <th><div className="skeleton skeleton-text" style={{ width: "120px" }}></div></th>
                      <th><div className="skeleton skeleton-text" style={{ width: "100px" }}></div></th>
                      <th><div className="skeleton skeleton-text" style={{ width: "80px" }}></div></th>
                    </tr>
                  </thead>
                  <tbody>
                    {[1, 2, 3, 4, 5].map((i) => (
                      <tr key={i}>
                        <td><div className="skeleton skeleton-text" style={{ width: "60px" }}></div></td>
                        <td><div className="skeleton skeleton-text" style={{ width: "100px" }}></div></td>
                        <td><div className="skeleton skeleton-text" style={{ width: "80px" }}></div></td>
                        <td><div className="skeleton skeleton-text" style={{ width: "40px" }}></div></td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </div>
          ) : enrollments.length === 0 ? (
            <div className="table-wrap">
              <div className="empty-state">
                <i className="bi bi-person-x"></i>
                <h6>No students found</h6>
                <p className="text-muted-soft">
                  This class has no active students enrolled.
                </p>
              </div>
            </div>
          ) : (
            <form onSubmit={submit}>
              <div className="table-wrap">
                <div className="table-wrap__header">
                  <span style={{ fontWeight: 600, color: "var(--ink-900)" }}>
                    <i className="bi bi-person-lines-fill me-2"></i>
                    Students
                    <span className="badge badge-neutral ms-2">{totalStudents}</span>
                  </span>
                  <div className="d-flex align-items-center gap-3 flex-wrap">
                    <span style={{ fontSize: "var(--fs-xs)", color: "var(--ink-400)" }}>
                      {marksLoading ? (
                        <>
                          <span className="spinner-border spinner-border-sm me-1" role="status" aria-hidden="true"></span>
                          Loading saved marks...
                        </>
                      ) : (
                        <>
                          <i className="bi bi-check-circle me-1" style={{ color: "var(--success-600)" }}></i>
                          {getMarksCount()} of {totalCells} entered
                        </>
                      )}
                    </span>
                    <button
                      type="button"
                      className="btn btn-sm btn-outline-primary"
                      onClick={addPaperColumn}
                      disabled={addingPaper || !subject}
                      title="Add another paper for this subject (e.g. Paper 2, Paper 3)"
                    >
                      {addingPaper ? (
                        <span className="spinner-border spinner-border-sm me-1" role="status" aria-hidden="true"></span>
                      ) : (
                        <i className="bi bi-plus-lg me-1"></i>
                      )}
                      Add Paper
                    </button>
                    <button
                      type="button"
                      className="btn btn-sm btn-outline-success"
                      onClick={handleDownloadClassPdf}
                      disabled={downloadingPdf || sortedStudents.length === 0 || marksLoading}
                      title="Download a ranked class performance PDF"
                    >
                      {downloadingPdf ? (
                        <>
                          <span className="spinner-border spinner-border-sm me-1" role="status" aria-hidden="true"></span>
                          Preparing...
                        </>
                      ) : (
                        <>
                          <i className="bi bi-file-earmark-pdf me-1"></i>
                          Download Report (PDF)
                        </>
                      )}
                    </button>
                  </div>
                </div>

                {/* Exam setup: which papers were sat + what each is out of, for THIS exam only */}
                <div
                  className="d-flex align-items-center gap-4 flex-wrap px-3 py-2"
                  style={{ fontSize: "var(--fs-sm)", borderBottom: "1px solid var(--border, #e2e8f0)" }}
                >
                  <strong>
                    <i className="bi bi-sliders me-1" style={{ color: "var(--blue-700)" }}></i>
                    {paperColumns.length > 1 ? "Papers sat & marks out of:" : "This exam is out of:"}
                  </strong>

                  {paperColumns.map((col) => {
                    const isSat = papersSat[col.key] !== false;
                    return (
                      <div key={col.key} className="d-flex align-items-center gap-2">
                        {paperColumns.length > 1 ? (
                          <label className="d-flex align-items-center gap-1 mb-0">
                            <input
                              type="checkbox"
                              className="form-check-input mt-0"
                              checked={isSat}
                              onChange={(e) =>
                                setPapersSat((prev) => ({ ...prev, [col.key]: e.target.checked }))
                              }
                              // keep at least one paper ticked
                              disabled={isSat && activePaperColumns.length === 1}
                            />
                            {col.label}
                          </label>
                        ) : (
                          <span>{col.label}</span>
                        )}
                        <span style={{ color: "var(--ink-400)" }}>out of</span>
                        <input
                          type="number"
                          className="form-control form-control-sm"
                          style={{ width: "80px" }}
                          min="1"
                          step="any"
                          value={paperMax[col.key] ?? String(col.default_max)}
                          disabled={!isSat}
                          onChange={(e) =>
                            setPaperMax((prev) => ({ ...prev, [col.key]: e.target.value }))
                          }
                          title={`What ${col.label} is marked out of in this exam (e.g. 60, 80, 100)`}
                        />
                      </div>
                    );
                  })}

                  <span style={{ fontSize: "var(--fs-xs)", color: "var(--ink-400)" }}>
                    This setup applies to this exam, this class and this subject only.
                    {paperColumns.length > 1
                      ? " Unticked papers are hidden, not saved, and left out of the report."
                      : ""}
                  </span>
                </div>

                <div className="table-responsive">
                  <table className="table table-hover mb-0">
                    <thead>
                      <tr>
                        <th style={{ width: "120px" }}>Admission No</th>
                        <th>Student</th>
                        {activePaperColumns.map((col) => (
                          <th key={col.key} style={{ minWidth: "170px" }}>
                            {col.label} (out of {col.max_marks})
                          </th>
                        ))}
                      </tr>
                    </thead>
                    <tbody>
                      {enrollments.map((en) => (
                        <tr key={en.id}>
                          <td>
                            <span style={{ fontWeight: 600, color: "var(--blue-700)", fontSize: "var(--fs-sm)" }}>
                              {en.admission_no}
                            </span>
                          </td>
                          <td>
                            <div className="table-avatar-cell">
                              <div className="avatar-sm">
                                {en.student_name?.split(' ').map(n => n[0]).join('') || 'S'}
                              </div>
                              <span className="cell-name">{en.student_name}</span>
                            </div>
                          </td>
                          {activePaperColumns.map((col) => {
                            const cell = marks[en.id]?.[col.key] || { marks_obtained: "", is_absent: false };
                            return (
                              <td key={col.key}>
                                <div className="d-flex align-items-center gap-2">
                                  <input
                                    type="number"
                                    className="form-control form-control-sm"
                                    min="0"
                                    max={col.max_marks}
                                    step="any"
                                    disabled={cell.is_absent}
                                    value={cell.marks_obtained}
                                    onChange={(e) => updateMark(en.id, col.key, "marks_obtained", e.target.value)}
                                    style={{ maxWidth: "90px" }}
                                    placeholder={`0-${col.max_marks}`}
                                  />
                                  <div className="form-check d-flex align-items-center gap-1" style={{ paddingLeft: "0" }}>
                                    <input
                                      type="checkbox"
                                      className="form-check-input"
                                      id={`absent-${en.id}-${col.key}`}
                                      checked={cell.is_absent}
                                      onChange={(e) => updateMark(en.id, col.key, "is_absent", e.target.checked)}
                                      style={{ marginLeft: "0" }}
                                    />
                                    <label className="form-check-label" htmlFor={`absent-${en.id}-${col.key}`} style={{ fontSize: "var(--fs-xs)" }}>
                                      Abs
                                    </label>
                                  </div>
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
                <button
                  className="btn btn-success"
                  type="submit"
                  disabled={!selectedExam || saving || loading || marksLoading}
                >
                  {saving ? (
                    <>
                      <span className="spinner-border spinner-border-sm me-2" role="status" aria-hidden="true"></span>
                      Saving...
                    </>
                  ) : (
                    <>
                      <i className="bi bi-check2 me-2"></i>
                      Save Marks
                    </>
                  )}
                </button>
                {getMarksCount() > 0 && (
                  <span className="badge badge-success d-flex align-items-center" style={{ fontSize: "0.85rem", padding: "0.4rem 0.8rem" }}>
                    <i className="bi bi-check-circle me-1"></i>
                    {getMarksCount()} marks ready to save
                  </span>
                )}
              </div>
            </form>
          )}
        </>
      )}

      {/* Helpful Info */}
      {selectedAllocation && selectedExam && enrollments.length > 0 && (
        <div className="card mt-3" style={{ background: "var(--bg-app)" }}>
          <div className="card-body" style={{ padding: "0.75rem 1rem" }}>
            <div className="d-flex flex-wrap gap-3" style={{ fontSize: "var(--fs-sm)", color: "var(--ink-600)" }}>
              <span>
                <i className="bi bi-info-circle me-1" style={{ color: "var(--blue-700)" }}></i>
                <strong>{allocation?.subject_name}</strong> — {allocation?.classroom_label}
              </span>
              <span>
                <i className="bi bi-clipboard me-1" style={{ color: "var(--blue-700)" }}></i>
                <strong>{exams.find(e => String(e.id) === selectedExam)?.name}</strong>
              </span>
              <span>
                <i className="bi bi-file-earmark-text me-1" style={{ color: "var(--blue-700)" }}></i>
                Papers sat: <strong>{activePaperColumns.length}</strong>
                {paperColumns.length > activePaperColumns.length && ` of ${paperColumns.length}`}
                {" "}({activePaperColumns.map((c) => `${c.label}: /${c.max_marks}`).join(", ")})
              </span>
              <span>
                <i className="bi bi-people me-1" style={{ color: "var(--blue-700)" }}></i>
                Students: <strong>{totalStudents}</strong>
              </span>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}