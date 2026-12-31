import { lazy, Suspense } from "react";
import { Routes, Route } from "react-router-dom";
import { AuthProvider } from "./context/AuthContext";
import ProtectedRoute from "./components/ProtectedRoute";
import AppLayout from "./components/AppLayout";
import PageLoader from "./components/PageLoader";
// public website pages (eager, so there is no loader flash for visitors)
import PublicPage from "./public/PublicPage";
import { PAGES } from "./public/content";

// Portal pages are lazy-loaded.
const Login = lazy(() => import("./pages/Login"));
const ForgotPassword = lazy(() => import("./pages/ForgotPassword"));
const ResetPassword = lazy(() => import("./pages/ResetPassword"));
const Profile = lazy(() => import("./pages/Profile"));
const ChangePassword = lazy(() => import("./pages/ChangePassword"));
const Notifications = lazy(() => import("./pages/Notifications"));
const VerifyReportCard = lazy(() => import("./pages/VerifyReportCard"));
const NotFound = lazy(() => import("./pages/NotFound"));

// help & support
const UserManual = lazy(() => import("./pages/UserManual"));
const ContactDeveloper = lazy(() => import("./pages/ContactDeveloper"));

// clearance
const StudentClearance = lazy(() => import("./pages/student/Clearance"));
const AdminClearance = lazy(() => import("./pages/admin/Clearance"));

// admin
const AdminDashboard = lazy(() => import("./pages/admin/Dashboard"));
const AdminLicense = lazy(() => import("./pages/admin/License"));
const AdminStudents = lazy(() => import("./pages/admin/Students"));
const AdminMarkEntry = lazy(() => import("./pages/admin/MarkEntry"));
const AdminClassrooms = lazy(() => import("./pages/admin/Classrooms"));
const AdminSubjects = lazy(() => import("./pages/admin/Subjects"));
const AdminTeacherAllocation = lazy(() => import("./pages/admin/TeacherAllocation"));
const AdminTimetableManagement = lazy(() => import("./pages/admin/TimetableManagement"));
const AdminExams = lazy(() => import("./pages/admin/Exams"));
const AdminRankings = lazy(() => import("./pages/admin/Rankings"));
const AdminPromotions = lazy(() => import("./pages/admin/Promotions"));
const AdminFees = lazy(() => import("./pages/admin/Fees"));
const AdminUsers = lazy(() => import("./pages/admin/Users"));
const AdminSecurityMonitor = lazy(() => import("./pages/admin/SecurityMonitor"));
const AdminExpenses = lazy(() => import("./pages/admin/Expenses"));
const AdminReports = lazy(() => import("./pages/admin/Reports"));
const AdminCalendar = lazy(() => import("./pages/admin/Calendar"));
const AdminSettings = lazy(() => import("./pages/admin/Settings"));
const AdminParents = lazy(() => import("./pages/admin/Parents"));
const AdminLetters = lazy(() => import("./pages/admin/Letters"));

// admin finance reports
const AdminFinanceCollections = lazy(() => import("./pages/admin/finance/Collections"));
const AdminFinanceClassAnalysis = lazy(() => import("./pages/admin/finance/ClassAnalysis"));
const AdminFinanceDetailedReport = lazy(() => import("./pages/admin/finance/DetailedReport"));

// director, principal, secretary
const DirectorDashboard = lazy(() => import("./pages/director/Dashboard"));
const DirectorPayments = lazy(() => import("./pages/director/Payments"));
const PrincipalDashboard = lazy(() => import("./pages/principal/Dashboard"));
const SecretaryDashboard = lazy(() => import("./pages/secretary/Dashboard"));

// finance
const FinanceDashboard = lazy(() => import("./pages/finance/Dashboard"));
const FinanceStructures = lazy(() => import("./pages/finance/Structures"));
const FinanceInvoices = lazy(() => import("./pages/finance/Invoices"));
const FinancePayments = lazy(() => import("./pages/finance/Payments"));
const FinanceExpenses = lazy(() => import("./pages/finance/Expenses"));
const FinanceCollections = lazy(() => import("./pages/finance/Collections"));
const FinanceClassAnalysis = lazy(() => import("./pages/finance/ClassAnalysis"));
const FinanceDetailedReport = lazy(() => import("./pages/finance/DetailedReport"));
const FinanceVerifyReceipt = lazy(() => import("./pages/finance/FinanceVerifyReceipt"));
const FeeUpdateCards = lazy(() => import("./pages/finance/FeeUpdateCards"));
const VerifyGatepass = lazy(() => import("./pages/VerifyGatepass"));

const GradingScales = lazy(() => import("./pages/admin/GradingScales"));

// teacher
const TeacherDashboard = lazy(() => import("./pages/teacher/Dashboard"));
const TeacherClasses = lazy(() => import("./pages/teacher/Classes"));
const TeacherMarkEntry = lazy(() => import("./pages/teacher/MarkEntry"));
const TeacherClassMarkEntry = lazy(() => import("./pages/teacher/ClassMarkEntry"));
const TeacherRankings = lazy(() => import("./pages/teacher/Rankings"));

// student
const StudentDashboard = lazy(() => import("./pages/student/Dashboard"));
const StudentResults = lazy(() => import("./pages/student/Results"));
const StudentSubjects = lazy(() => import("./pages/student/Subjects"));
const StudentFees = lazy(() => import("./pages/student/Fees"));
const StudentFeeStructure = lazy(() => import("./pages/student/FeeStructure"));

// parent
const ParentDashboard = lazy(() => import("./pages/parent/Dashboard"));
const ParentChildren = lazy(() => import("./pages/parent/Children"));
const ParentResults = lazy(() => import("./pages/parent/Results"));
const ParentFees = lazy(() => import("./pages/parent/Fees"));

// staff
const Payroll = lazy(() => import("./pages/Payroll"));
const StaffAttendance = lazy(() => import("./pages/StaffAttendance"));
const Leave = lazy(() => import("./pages/Leave"));

// communications
const Communications = lazy(() => import("./pages/Communications"));
const Messages = lazy(() => import("./pages/Messages"));

// Route guard: sidebar and navbar stay on screen while a page loads.
function Guarded({ roles, children }) {
  return (
    <ProtectedRoute allowedRoles={roles}>
      <Suspense fallback={<PageLoader inline />}>{children}</Suspense>
    </ProtectedRoute>
  );
}

// ADMIN can open every page in these role sections.
const ADMIN_ACCESSIBLE = ["FINANCE", "PRINCIPAL", "SECRETARY", "DIRECTOR"];

function RoleSection({ role, children }) {
  const roles = ADMIN_ACCESSIBLE.includes(role) ? [role, "ADMIN"] : [role];
  return <Guarded roles={roles}>{children}</Guarded>;
}

// every signed-in role except STUDENT
const GATEPASS_VERIFIER_ROLES = ["ADMIN", "DIRECTOR", "PRINCIPAL", "SECRETARY", "TEACHER", "PARENT", "FINANCE"];

const HELP_ROLES = ["ADMIN", "DIRECTOR", "TEACHER", "FINANCE", "STUDENT", "PRINCIPAL", "SECRETARY"];

export default function App() {
  return (
    <AuthProvider>
      <Suspense fallback={<PageLoader />}>
        <Routes>
          {/* PUBLIC WEBSITE: /, /about, /contact ... */}
          {PAGES.map((p) => (
            <Route key={p.path} path={p.path} element={<PublicPage page={p} />} />
          ))}

          <Route path="/login" element={<Login />} />
          <Route path="/verify-report-card/:token" element={<VerifyReportCard />} />
          {/* student-only self-service password reset */}
          <Route path="/forgot-password" element={<ForgotPassword />} />
          <Route path="/reset-password/:token" element={<ResetPassword />} />

          <Route element={<AppLayout />}>
            {/* shared - any authenticated role */}
            <Route path="/profile" element={<Guarded><Profile /></Guarded>} />
            <Route path="/change-password" element={<Guarded><ChangePassword /></Guarded>} />
            <Route path="/messages" element={<Guarded><Messages /></Guarded>} />
            <Route path="/notifications" element={<Guarded><Notifications /></Guarded>} />

            {/* GATE PASS */}
            <Route path="/verify-gatepass" element={<Guarded roles={GATEPASS_VERIFIER_ROLES}><VerifyGatepass /></Guarded>} />
            <Route path="/verify-gatepass/:token" element={<Guarded roles={GATEPASS_VERIFIER_ROLES}><VerifyGatepass /></Guarded>} />

            {/* FEE UPDATE CARDS */}
            <Route path="/finance/fee-cards" element={<RoleSection role="FINANCE"><FeeUpdateCards /></RoleSection>} />
            <Route path="/secretary/fee-cards" element={<RoleSection role="SECRETARY"><FeeUpdateCards /></RoleSection>} />
            <Route path="/admin/fee-cards" element={<RoleSection role="ADMIN"><FeeUpdateCards /></RoleSection>} />
            <Route path="/principal/fee-cards" element={<RoleSection role="PRINCIPAL"><FeeUpdateCards /></RoleSection>} />

            {/* HELP & SUPPORT */}
            <Route path="/user-manual" element={<Guarded roles={HELP_ROLES}><UserManual /></Guarded>} />
            <Route path="/contact-developer" element={<Guarded roles={HELP_ROLES}><ContactDeveloper /></Guarded>} />

            {/* STAFF */}
            <Route path="/staff/payroll" element={<Guarded roles={["ADMIN", "DIRECTOR", "FINANCE"]}><Payroll /></Guarded>} />
            <Route path="/staff/attendance" element={<Guarded roles={["ADMIN", "SECRETARY", "DIRECTOR", "PRINCIPAL"]}><StaffAttendance /></Guarded>} />
            <Route path="/staff/leave" element={<Guarded roles={["ADMIN", "DIRECTOR", "PRINCIPAL", "SECRETARY", "TEACHER", "FINANCE"]}><Leave /></Guarded>} />

            {/* ADMIN */}
            <Route path="/admin" element={<RoleSection role="ADMIN"><AdminDashboard /></RoleSection>} />
            <Route path="/admin/license" element={<RoleSection role="ADMIN"><AdminLicense /></RoleSection>} />
            <Route path="/admin/students" element={<RoleSection role="ADMIN"><AdminStudents /></RoleSection>} />
            <Route path="/admin/classrooms" element={<RoleSection role="ADMIN"><AdminClassrooms /></RoleSection>} />
            <Route path="/admin/mark-entry" element={<RoleSection role="ADMIN"><AdminMarkEntry /></RoleSection>} />
            <Route path="/admin/subjects" element={<RoleSection role="ADMIN"><AdminSubjects /></RoleSection>} />
            <Route path="/admin/teachers" element={<RoleSection role="ADMIN"><AdminTeacherAllocation /></RoleSection>} />
            <Route path="/admin/timetable" element={<RoleSection role="ADMIN"><AdminTimetableManagement /></RoleSection>} />
            <Route path="/admin/exams" element={<RoleSection role="ADMIN"><AdminExams /></RoleSection>} />
            <Route path="/admin/rankings" element={<RoleSection role="ADMIN"><AdminRankings /></RoleSection>} />
            <Route path="/admin/promotions" element={<RoleSection role="ADMIN"><AdminPromotions /></RoleSection>} />
            <Route path="/admin/fees" element={<RoleSection role="ADMIN"><AdminFees /></RoleSection>} />
            <Route path="/admin/expenses" element={<RoleSection role="ADMIN"><AdminExpenses /></RoleSection>} />
            <Route path="/admin/users" element={<RoleSection role="ADMIN"><AdminUsers /></RoleSection>} />
            <Route path="/admin/security" element={<RoleSection role="ADMIN"><AdminSecurityMonitor /></RoleSection>} />
            <Route path="/admin/grading" element={<RoleSection role="ADMIN"><GradingScales /></RoleSection>} />
            <Route path="/admin/reports" element={<RoleSection role="ADMIN"><AdminReports /></RoleSection>} />
            <Route path="/admin/calendar" element={<RoleSection role="ADMIN"><AdminCalendar /></RoleSection>} />
            <Route path="/admin/settings" element={<RoleSection role="ADMIN"><AdminSettings /></RoleSection>} />
            <Route path="/admin/parents" element={<RoleSection role="ADMIN"><AdminParents /></RoleSection>} />
            <Route path="/admin/clearance" element={<RoleSection role="ADMIN"><AdminClearance /></RoleSection>} />
            <Route path="/admin/letters" element={<RoleSection role="ADMIN"><AdminLetters /></RoleSection>} />

            {/* ADMIN finance tools */}
            <Route path="/admin/invoices" element={<RoleSection role="ADMIN"><FinanceInvoices /></RoleSection>} />
            <Route path="/admin/payments" element={<RoleSection role="ADMIN"><FinancePayments /></RoleSection>} />
            <Route path="/admin/all-payments" element={<RoleSection role="ADMIN"><DirectorPayments /></RoleSection>} />
            <Route path="/admin/verify-receipt" element={<RoleSection role="ADMIN"><FinanceVerifyReceipt /></RoleSection>} />

            {/* ADMIN finance reports */}
            <Route path="/admin/finance-reports/collections" element={<RoleSection role="ADMIN"><AdminFinanceCollections /></RoleSection>} />
            <Route path="/admin/finance-reports/class-analysis" element={<RoleSection role="ADMIN"><AdminFinanceClassAnalysis /></RoleSection>} />
            <Route path="/admin/finance-reports/detailed" element={<RoleSection role="ADMIN"><AdminFinanceDetailedReport /></RoleSection>} />

            {/* DIRECTOR - read only */}
            <Route path="/director" element={<RoleSection role="DIRECTOR"><DirectorDashboard /></RoleSection>} />
            <Route path="/director/payments" element={<RoleSection role="DIRECTOR"><DirectorPayments /></RoleSection>} />
            <Route path="/director/finance-reports/collections" element={<RoleSection role="DIRECTOR"><AdminFinanceCollections /></RoleSection>} />
            <Route path="/director/finance-reports/class-analysis" element={<RoleSection role="DIRECTOR"><AdminFinanceClassAnalysis /></RoleSection>} />
            <Route path="/director/finance-reports/detailed" element={<RoleSection role="DIRECTOR"><AdminFinanceDetailedReport /></RoleSection>} />
            <Route path="/director/expenses" element={<RoleSection role="DIRECTOR"><AdminExpenses /></RoleSection>} />
            <Route path="/director/students" element={<RoleSection role="DIRECTOR"><AdminStudents /></RoleSection>} />
            <Route path="/director/classrooms" element={<RoleSection role="DIRECTOR"><AdminClassrooms /></RoleSection>} />
            <Route path="/director/rankings" element={<RoleSection role="DIRECTOR"><AdminRankings /></RoleSection>} />
            <Route path="/director/calendar" element={<RoleSection role="DIRECTOR"><AdminCalendar /></RoleSection>} />
            <Route path="/director/reports" element={<RoleSection role="DIRECTOR"><AdminReports /></RoleSection>} />

            {/* PRINCIPAL */}
            <Route path="/principal" element={<RoleSection role="PRINCIPAL"><PrincipalDashboard /></RoleSection>} />
            <Route path="/principal/students" element={<RoleSection role="PRINCIPAL"><AdminStudents /></RoleSection>} />
            <Route path="/principal/classrooms" element={<RoleSection role="PRINCIPAL"><AdminClassrooms /></RoleSection>} />
            <Route path="/principal/teachers" element={<RoleSection role="PRINCIPAL"><AdminTeacherAllocation /></RoleSection>} />
            <Route path="/principal/exams" element={<RoleSection role="PRINCIPAL"><AdminExams /></RoleSection>} />
            <Route path="/principal/grading" element={<RoleSection role="PRINCIPAL"><GradingScales /></RoleSection>} />
            <Route path="/principal/rankings" element={<RoleSection role="PRINCIPAL"><AdminRankings /></RoleSection>} />
            <Route path="/principal/promotions" element={<RoleSection role="PRINCIPAL"><AdminPromotions /></RoleSection>} />
            <Route path="/principal/reports" element={<RoleSection role="PRINCIPAL"><AdminReports /></RoleSection>} />
            <Route path="/principal/calendar" element={<RoleSection role="PRINCIPAL"><AdminCalendar /></RoleSection>} />
            <Route path="/principal/clearance" element={<RoleSection role="PRINCIPAL"><AdminClearance /></RoleSection>} />
            <Route path="/principal/communications" element={<RoleSection role="PRINCIPAL"><Communications /></RoleSection>} />
            <Route path="/principal/letters" element={<RoleSection role="PRINCIPAL"><AdminLetters /></RoleSection>} />
            <Route path="/principal/finance-reports/detailed" element={<RoleSection role="PRINCIPAL"><AdminFinanceDetailedReport /></RoleSection>} />

            {/* SECRETARY */}
            <Route path="/secretary" element={<RoleSection role="SECRETARY"><SecretaryDashboard /></RoleSection>} />
            <Route path="/secretary/students" element={<RoleSection role="SECRETARY"><AdminStudents /></RoleSection>} />
            <Route path="/secretary/parents" element={<RoleSection role="SECRETARY"><AdminParents /></RoleSection>} />
            <Route path="/secretary/classrooms" element={<RoleSection role="SECRETARY"><AdminClassrooms /></RoleSection>} />
            <Route path="/secretary/clearance" element={<RoleSection role="SECRETARY"><AdminClearance /></RoleSection>} />
            <Route path="/secretary/calendar" element={<RoleSection role="SECRETARY"><AdminCalendar /></RoleSection>} />
            <Route path="/secretary/communications" element={<RoleSection role="SECRETARY"><Communications /></RoleSection>} />
            <Route path="/secretary/letters" element={<RoleSection role="SECRETARY"><AdminLetters /></RoleSection>} />
            <Route path="/secretary/timetable" element={<RoleSection role="SECRETARY"><AdminTimetableManagement /></RoleSection>} />
            <Route path="/secretary/teachers" element={<RoleSection role="SECRETARY"><AdminTeacherAllocation /></RoleSection>} />
            <Route path="/secretary/mark-entry" element={<RoleSection role="SECRETARY"><AdminMarkEntry /></RoleSection>} />
            <Route path="/secretary/exams" element={<RoleSection role="SECRETARY"><AdminExams /></RoleSection>} />
            <Route path="/secretary/rankings" element={<RoleSection role="SECRETARY"><AdminRankings /></RoleSection>} />
            <Route path="/secretary/promotions" element={<RoleSection role="SECRETARY"><AdminPromotions /></RoleSection>} />
            <Route path="/secretary/expenses" element={<RoleSection role="SECRETARY"><AdminExpenses /></RoleSection>} />
            <Route path="/secretary/invoices" element={<RoleSection role="SECRETARY"><FinanceInvoices /></RoleSection>} />
            <Route path="/secretary/payments" element={<RoleSection role="SECRETARY"><FinancePayments /></RoleSection>} />
            <Route path="/secretary/verify-receipt" element={<RoleSection role="SECRETARY"><FinanceVerifyReceipt /></RoleSection>} />
            <Route path="/secretary/finance-reports/detailed" element={<RoleSection role="SECRETARY"><AdminFinanceDetailedReport /></RoleSection>} />

            {/* TEACHER */}
            <Route path="/teacher" element={<RoleSection role="TEACHER"><TeacherDashboard /></RoleSection>} />
            <Route path="/teacher/classes" element={<RoleSection role="TEACHER"><TeacherClasses /></RoleSection>} />
            <Route path="/teacher/marks" element={<RoleSection role="TEACHER"><TeacherMarkEntry /></RoleSection>} />
            <Route path="/teacher/class-marks" element={<RoleSection role="TEACHER"><TeacherClassMarkEntry /></RoleSection>} />
            <Route path="/teacher/rankings" element={<RoleSection role="TEACHER"><TeacherRankings /></RoleSection>} />

            {/* STUDENT */}
            <Route path="/student" element={<RoleSection role="STUDENT"><StudentDashboard /></RoleSection>} />
            <Route path="/student/results" element={<RoleSection role="STUDENT"><StudentResults /></RoleSection>} />
            <Route path="/student/subjects" element={<RoleSection role="STUDENT"><StudentSubjects /></RoleSection>} />
            <Route path="/student/fees" element={<RoleSection role="STUDENT"><StudentFees /></RoleSection>} />
            <Route path="/student/fee-structure" element={<RoleSection role="STUDENT"><StudentFeeStructure /></RoleSection>} />
            <Route path="/student/clearance" element={<RoleSection role="STUDENT"><StudentClearance /></RoleSection>} />

            {/* PARENT */}
            <Route path="/parent" element={<RoleSection role="PARENT"><ParentDashboard /></RoleSection>} />
            <Route path="/parent/children" element={<RoleSection role="PARENT"><ParentChildren /></RoleSection>} />
            <Route path="/parent/results" element={<RoleSection role="PARENT"><ParentResults /></RoleSection>} />
            <Route path="/parent/fees" element={<RoleSection role="PARENT"><ParentFees /></RoleSection>} />

            {/* FINANCE */}
            <Route path="/finance" element={<RoleSection role="FINANCE"><FinanceDashboard /></RoleSection>} />
            <Route path="/finance/structures" element={<Guarded roles={["FINANCE", "SECRETARY", "ADMIN"]}><FinanceStructures /></Guarded>} />
            <Route path="/finance/invoices" element={<RoleSection role="FINANCE"><FinanceInvoices /></RoleSection>} />
            <Route path="/finance/payments" element={<RoleSection role="FINANCE"><FinancePayments /></RoleSection>} />
            <Route path="/finance/expenses" element={<RoleSection role="FINANCE"><FinanceExpenses /></RoleSection>} />
            <Route path="/finance/verify-receipt" element={<RoleSection role="FINANCE"><FinanceVerifyReceipt /></RoleSection>} />
            <Route path="/verify-receipt/:receiptNo" element={<RoleSection role="FINANCE"><FinanceVerifyReceipt /></RoleSection>} />

            {/* FINANCE reports */}
            <Route path="/finance/reports/collections" element={<RoleSection role="FINANCE"><FinanceCollections /></RoleSection>} />
            <Route path="/finance/reports/class-analysis" element={<RoleSection role="FINANCE"><FinanceClassAnalysis /></RoleSection>} />
            <Route path="/finance/reports/detailed" element={<RoleSection role="FINANCE"><FinanceDetailedReport /></RoleSection>} />

            {/* COMMUNICATIONS */}
            <Route path="/admin/communications" element={<RoleSection role="ADMIN"><Communications /></RoleSection>} />
            <Route path="/finance/communications" element={<RoleSection role="FINANCE"><Communications /></RoleSection>} />

            {/* unknown path while signed in */}
            <Route path="*" element={<Guarded><NotFound /></Guarded>} />
          </Route>

          <Route path="*" element={<NotFound />} />
        </Routes>
      </Suspense>
    </AuthProvider>
  );
}