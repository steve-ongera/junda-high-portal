import { useState } from "react";
import Breadcrumb from "../components/Breadcrumb";

/**
 * ============================================================================
 * USER MANUAL — Written Guides (bullet-point tutorials)
 * ============================================================================
 * Shown to ADMIN / TEACHER / FINANCE / STUDENT (see App.jsx route guard).
 *
 * Each guide in GUIDES has:
 *   - title, description, category
 *   - steps:   what to do, in order (shown as bullets)
 *   - tips:    optional extra notes (shown as bullets under "Good to know")
 *
 * To add a guide, copy an entry in GUIDES and edit the text.
 * `category` drives the filter pills — edit CATEGORIES if you add or rename one.
 * ============================================================================
 */

const CATEGORIES = ["All", "Getting Started", "Academics", "Finance", "Admin"];

const GUIDES = [
  {
    id: 1,
    title: "Getting Started: Logging In & Navigating the Portal",
    description:
      "Log in, reset a forgotten password, and find your way around the dashboard, sidebar, and notifications.",
    category: "Getting Started",
    steps: [
      "Open the Masomo System portal in your browser.",
      "Enter your username and password, then select Login.",
      "Forgot your password? Select Forgot password on the login page, enter your email, and follow the reset link sent to you.",
      "After login, you land on the Dashboard. It shows a summary for your role.",
      "Use the sidebar on the left to move between pages. The items you see depend on your role.",
      "Select the bell icon at the top to read your notifications.",
      "Select your name at the top right to view your profile or log out.",
    ],
    tips: [
      "Always log out when using a shared computer.",
      "If the reset email does not arrive, check your spam folder or ask an admin to reset it for you.",
    ],
  },
  {
    id: 2,
    title: "Admin Dashboard Overview",
    description:
      "A tour of the admin dashboard: key stats, quick links, and where to find students, classrooms, and reports.",
    category: "Admin",
    steps: [
      "Select Dashboard in the sidebar to open the admin dashboard.",
      "Read the stat cards at the top for totals such as students, teachers, and classrooms.",
      "Use the quick links to jump straight to common tasks.",
      "Open Students or Classrooms from the sidebar to view and manage records.",
      "Open Reports to view academic and finance summaries.",
    ],
    tips: [
      "The dashboard updates each time you open it, so refresh the page to see the latest numbers.",
    ],
  },
  {
    id: 3,
    title: "Managing Students & Classrooms",
    description:
      "Add new students, assign them to classrooms, and keep student records up to date.",
    category: "Admin",
    steps: [
      "Select Students in the sidebar.",
      "Select Add Student and fill in the student's details (name, admission number, guardian contact).",
      "Choose the student's classroom from the Classroom list.",
      "Select Save to create the record.",
      "To edit a student, find them in the list, select Edit, change the details, and select Save.",
      "To move a student, open their record and choose a different classroom.",
      "Open Classrooms in the sidebar to see who is in each class.",
    ],
    tips: [
      "Use the search box to find a student by name or admission number.",
      "Check guardian phone numbers carefully. They are used for messages and payment records.",
    ],
  },
  {
    id: 4,
    title: "Mark Entry & Exam Rankings",
    description:
      "Enter exam marks and generate class rankings (for teachers and admins).",
    category: "Academics",
    steps: [
      "Select Marks (or Exams) in the sidebar.",
      "Choose the exam, classroom, and subject.",
      "Type each student's mark in the list.",
      "Select Save to store the marks.",
      "Open Rankings to see students ordered by their total or average marks.",
      "Select Export or Print if you need a copy of the ranking.",
    ],
    tips: [
      "Check that every student has a mark before opening Rankings. Missing marks affect positions.",
      "Marks can be corrected later by reopening the same exam, classroom, and subject.",
    ],
  },
  {
    id: 5,
    title: "Timetable Management",
    description:
      "Build and edit the school timetable, allocate teachers to subjects, and resolve clashes.",
    category: "Admin",
    steps: [
      "Select Timetable in the sidebar.",
      "Choose the classroom whose timetable you want to build or edit.",
      "Select a day and time slot, then choose the subject and teacher.",
      "Select Save to place the lesson.",
      "If the system reports a clash, the teacher or room is already booked in that slot. Choose a different slot or teacher.",
      "To change a lesson, select it, edit the details, and save.",
    ],
    tips: [
      "Build the timetable one classroom at a time so clashes are easy to spot.",
    ],
  },
  {
    id: 6,
    title: "Fee Structures & M-Pesa Payments",
    description:
      "Create fee structures per grade and term, download fee structure PDFs, and track M-Pesa payments and invoices.",
    category: "Finance",
    steps: [
      "Select Fees in the sidebar.",
      "Select Add Fee Structure and choose the grade and term.",
      "Add each fee item (for example tuition, transport, lunch) with its amount, then select Save.",
      "Select Download PDF on a fee structure to share it with parents.",
      "Open Payments to see M-Pesa payments as they come in.",
      "Open a student's invoice to see what has been paid and what is outstanding.",
    ],
    tips: [
      "Double-check amounts before saving. Invoices are generated from the fee structure.",
      "Match a payment to a student using the admission number or the M-Pesa reference.",
    ],
  },
  {
    id: 7,
    title: "Finance Reports: Collections & Class Analysis",
    description:
      "Read the collections report and class analysis, and export the detailed finance report.",
    category: "Finance",
    steps: [
      "Select Reports in the sidebar, then choose Finance.",
      "Pick the term or date range you want to review.",
      "Open the Collections report to see how much has been collected.",
      "Open Class Analysis to compare expected fees, amounts paid, and balances for each class.",
      "Select Export to download the detailed finance report.",
    ],
    tips: [
      "Run reports after recording the latest payments so the totals are current.",
    ],
  },
  {
    id: 8,
    title: "Messaging & School Communications",
    description:
      "Send one-to-one messages, broadcast announcements, and check notifications so nothing gets missed.",
    category: "Getting Started",
    steps: [
      "Select Messages in the sidebar.",
      "To message one person, select New Message, choose the recipient, type your message, and select Send.",
      "To send an announcement, choose Broadcast, select the audience (for example a class or all parents), and select Send.",
      "Open a conversation from the list to read replies.",
      "Select the bell icon at the top to see new notifications.",
    ],
    tips: [
      "Keep announcements short and clear, and include dates where relevant.",
      "Check notifications at least once a day.",
    ],
  },
];

function GuideCard({ guide, isOpen, onToggle }) {
  const panelId = `guide-panel-${guide.id}`;

  return (
    <div
      className="card mb-3"
      style={{ border: "1px solid rgba(0,0,0,0.1)", borderRadius: "0.5rem" }}
    >
      <button
        type="button"
        className="w-100 d-flex align-items-start justify-content-between text-start"
        onClick={onToggle}
        aria-expanded={isOpen}
        aria-controls={panelId}
        style={{
          background: "none",
          border: "none",
          padding: "1rem 1.25rem",
          cursor: "pointer",
        }}
      >
        <span>
          <span className="badge badge-blue mb-2 d-inline-block">{guide.category}</span>
          <h6 className="mb-1">{guide.title}</h6>
          <span className="text-muted-soft d-block" style={{ fontSize: "0.9rem" }}>
            {guide.description}
          </span>
        </span>
        <i
          className={`bi ${isOpen ? "bi-chevron-up" : "bi-chevron-down"} ms-3 mt-1`}
          aria-hidden="true"
        ></i>
      </button>

      {isOpen && (
        <div id={panelId} style={{ padding: "0 1.25rem 1.25rem" }}>
          <h6 className="mb-2">Steps</h6>
          <ul className="mb-3" style={{ lineHeight: 1.7 }}>
            {guide.steps.map((step, i) => (
              <li key={i}>{step}</li>
            ))}
          </ul>

          {guide.tips && guide.tips.length > 0 && (
            <>
              <h6 className="mb-2">Good to know</h6>
              <ul className="mb-0" style={{ lineHeight: 1.7 }}>
                {guide.tips.map((tip, i) => (
                  <li key={i}>{tip}</li>
                ))}
              </ul>
            </>
          )}
        </div>
      )}
    </div>
  );
}

export default function UserManual() {
  const [activeCategory, setActiveCategory] = useState("All");
  const [openId, setOpenId] = useState(null);

  const filteredGuides =
    activeCategory === "All" ? GUIDES : GUIDES.filter((g) => g.category === activeCategory);

  return (
    <div className="manual-page">
      <Breadcrumb
        items={[
          { label: "Dashboard", href: "/" },
          { label: "User Manual", href: "#" },
        ]}
      />

      <div className="page-header">
        <div>
          <h1 className="page-title">User Manual</h1>
          <p className="page-subtitle">
            Step-by-step guides covering everything you need to use the Masomo System portal.
          </p>
        </div>
        <span className="badge badge-neutral" style={{ fontSize: "0.85rem", padding: "0.4rem 0.8rem" }}>
          <i className="bi bi-journal-text me-1"></i>
          {GUIDES.length} guides
        </span>
      </div>

      {/* Category filter pills */}
      <ul className="nav nav-pills mb-4">
        {CATEGORIES.map((cat) => (
          <li className="nav-item" key={cat}>
            <button
              type="button"
              className={`nav-link ${activeCategory === cat ? "active" : ""}`}
              onClick={() => {
                setActiveCategory(cat);
                setOpenId(null);
              }}
              style={{ border: "none" }}
            >
              {cat}
            </button>
          </li>
        ))}
      </ul>

      <div className="manual-page__content">
        {filteredGuides.map((guide) => (
          <GuideCard
            key={guide.id}
            guide={guide}
            isOpen={openId === guide.id}
            onToggle={() => setOpenId(openId === guide.id ? null : guide.id)}
          />
        ))}

        {filteredGuides.length === 0 && (
          <div className="empty-state">
            <i className="bi bi-journal-text"></i>
            <h6>No guides in this category yet</h6>
            <p className="text-muted-soft">Check back soon, or try a different category.</p>
          </div>
        )}
      </div>
    </div>
  );
}