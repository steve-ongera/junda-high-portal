import { useCallback, useEffect, useState } from "react";
import {
  ResponsiveContainer, LineChart, Line, BarChart, Bar,
  PieChart, Pie, Cell, XAxis, YAxis, CartesianGrid, Tooltip, Legend,
} from "recharts";
import { directorApi } from "../../services/api";
import Breadcrumb from "../../components/Breadcrumb";

const KES = (n) =>
  new Intl.NumberFormat("en-KE", { style: "currency", currency: "KES", maximumFractionDigits: 0 }).format(n || 0);

const GENDER_COLORS = ["#3b82f6", "#ec4899"];
const tooltipStyle = {
  borderRadius: "var(--radius-md)",
  border: "1px solid var(--border-color)",
  boxShadow: "var(--shadow-sm)",
};
const crumbs = [
  { label: "Dashboard", href: "/director" },
  { label: "Overview", href: "#" },
];
const fmtDateTime = (v) =>
  v ? new Date(v).toLocaleString("en-KE", { day: "2-digit", month: "short", year: "numeric", hour: "2-digit", minute: "2-digit" }) : "-";

export default function DirectorDashboard() {
  const [data, setData] = useState(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState(null);

  const load = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const res = await directorApi.dashboard();
      setData(res.data);
    } catch (err) {
      setError(err.response?.data?.detail || "Failed to load dashboard.");
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => { load(); }, [load]);

  if (loading && !data) {
    return (
      <div>
        <Breadcrumb items={crumbs} />
        <div className="page-header">
          <div>
            <h1 className="page-title">Director Dashboard</h1>
            <p className="page-subtitle">Loading your dashboard...</p>
          </div>
        </div>
        <div className="row g-3">
          {[1, 2, 3, 4, 5].map((i) => (
            <div key={i} className="col-6 col-md-4 col-xl">
              <div className="stat-card stat-card--skeleton">
                <i className="bi bi-circle"></i>
                <div>
                  <div className="skeleton skeleton-text" style={{ width: "60px", height: "24px" }}></div>
                  <div className="skeleton skeleton-text" style={{ width: "80px", height: "14px", marginTop: "4px" }}></div>
                </div>
              </div>
            </div>
          ))}
        </div>
        <div className="row g-3 mt-1">
          {[8, 4].map((c) => (
            <div key={c} className={`col-12 col-lg-${c}`}>
              <div className="card p-3 h-100">
                <div className="skeleton skeleton-text" style={{ width: "180px", height: "20px", marginBottom: "16px" }}></div>
                <div className="skeleton skeleton-text" style={{ width: "100%", height: "250px" }}></div>
              </div>
            </div>
          ))}
        </div>
      </div>
    );
  }

  if (error) {
    return (
      <div>
        <Breadcrumb items={crumbs} />
        <div className="alert alert-danger">{error}</div>
      </div>
    );
  }
  if (!data) return null;

  const {
    stat_cards, payment_trend_30_days, revenue_trend, gender_population,
    class_population, admission_trend, recent_payments, recent_students,
  } = data;

  const genderData = [
    { name: "Boys", value: gender_population.male },
    { name: "Girls", value: gender_population.female },
  ];
  const genderTotal = genderData.reduce((s, g) => s + g.value, 0);
  const last30Total = payment_trend_30_days.reduce((s, d) => s + d.amount, 0);
  const last12Total = revenue_trend.reduce((s, d) => s + d.revenue, 0);

  const first = admission_trend[0]?.count || 0;
  const last = admission_trend[admission_trend.length - 1]?.count || 0;
  const admissionGrowth = admission_trend.length > 1 && first > 0 ? Math.round(((last - first) / first) * 100) : 0;

  return (
    <div>
      <Breadcrumb items={crumbs} />

      <div className="page-header">
        <div>
          <h1 className="page-title">Director Dashboard</h1>
          <p className="page-subtitle">Welcome back! Here's how your school is doing</p>
        </div>
        <div style={{ display: "flex", gap: "0.5rem" }}>
          <a href="/director/payments" className="btn btn-outline-primary btn-sm">
            <i className="bi bi-receipt me-1"></i>All Payments
          </a>
          <button className="btn btn-primary btn-sm" onClick={load} disabled={loading}>
            <i className="bi bi-arrow-clockwise me-1"></i>{loading ? "Refreshing..." : "Refresh"}
          </button>
        </div>
      </div>

      {/* 5 Stat Cards */}
      <div className="row g-3">
        <StatCard icon="bi-people" value={stat_cards.total_students} label="Total Students" />
        <StatCard icon="bi-door-open" value={stat_cards.total_classes} label="Active Classes" variant="gold" />
        <StatCard icon="bi-person-badge" value={stat_cards.total_teachers} label="Teachers" variant="success" />
        <StatCard icon="bi-cash-coin" value={KES(stat_cards.total_revenue)} label="Total Revenue (All Time)" variant="success" />
        <StatCard icon="bi-exclamation-circle" value={KES(stat_cards.outstanding_balance)} label="Outstanding Fees" variant="danger" />
      </div>

      <div className="row g-3 mt-1">
        {/* Payments last 30 days */}
        <div className="col-12 col-lg-6">
          <ChartCard
            icon="bi-graph-up"
            title="Payments — Last 30 Days"
            subtitle="Daily fee collection"
            badge={<span className="badge badge-blue">{KES(last30Total)}</span>}
          >
            <ResponsiveContainer width="100%" height={280}>
              <LineChart data={payment_trend_30_days}>
                <CartesianGrid strokeDasharray="3 3" stroke="var(--ink-100)" />
                <XAxis dataKey="label" tick={{ fontSize: 11, fill: "var(--ink-400)" }} interval={4} />
                <YAxis tickFormatter={(v) => `${(v / 1000).toFixed(0)}k`} tick={{ fontSize: 12, fill: "var(--ink-400)" }} />
                <Tooltip formatter={(v) => KES(v)} contentStyle={tooltipStyle} />
                <Line type="monotone" dataKey="amount" stroke="var(--blue-700)" strokeWidth={3}
                  dot={{ fill: "var(--blue-700)", r: 3 }} activeDot={{ r: 6 }} />
              </LineChart>
            </ResponsiveContainer>
          </ChartCard>
        </div>

        {/* Payments last 12 months */}
        <div className="col-12 col-lg-6">
          <ChartCard
            icon="bi-graph-up-arrow"
            title="Payments — Last 12 Months"
            subtitle="Monthly fee collection"
            badge={<span className="badge badge-gold">{KES(last12Total)}</span>}
          >
            <ResponsiveContainer width="100%" height={280}>
              <LineChart data={revenue_trend}>
                <CartesianGrid strokeDasharray="3 3" stroke="var(--ink-100)" />
                <XAxis dataKey="label" tick={{ fontSize: 11, fill: "var(--ink-400)" }} />
                <YAxis tickFormatter={(v) => `${(v / 1000).toFixed(0)}k`} tick={{ fontSize: 12, fill: "var(--ink-400)" }} />
                <Tooltip formatter={(v) => KES(v)} contentStyle={tooltipStyle} />
                <Line type="monotone" dataKey="revenue" stroke="var(--success-600)" strokeWidth={3}
                  dot={{ fill: "var(--success-600)", r: 4 }} activeDot={{ r: 6 }} />
              </LineChart>
            </ResponsiveContainer>
          </ChartCard>
        </div>

        {/* Boys vs Girls */}
        <div className="col-12 col-lg-4">
          <ChartCard icon="bi-gender-ambiguous" title="Boys vs Girls" subtitle={`Total: ${genderTotal} students`}>
            <ResponsiveContainer width="100%" height={280}>
              <PieChart>
                <Pie data={genderData} dataKey="value" nameKey="name" innerRadius={55} outerRadius={90}
                  label={({ name, percent }) => `${name} ${(percent * 100).toFixed(0)}%`} labelLine={false}>
                  {genderData.map((_, i) => <Cell key={i} fill={GENDER_COLORS[i]} />)}
                </Pie>
                <Tooltip formatter={(v) => `${v} students`} contentStyle={tooltipStyle} />
                <Legend iconType="circle" wrapperStyle={{ fontSize: "var(--fs-xs)", color: "var(--ink-600)" }} />
              </PieChart>
            </ResponsiveContainer>
          </ChartCard>
        </div>

        {/* Students per Class */}
        <div className="col-12 col-lg-4">
          <ChartCard
            icon="bi-building"
            title="Students per Class"
            subtitle="Current year distribution"
            badge={<span className="badge badge-neutral">{class_population.length} classes</span>}
          >
            <ResponsiveContainer width="100%" height={280}>
              <BarChart data={class_population} layout="vertical" margin={{ left: 24 }}>
                <CartesianGrid strokeDasharray="3 3" stroke="var(--ink-100)" />
                <XAxis type="number" allowDecimals={false} tick={{ fontSize: 12, fill: "var(--ink-400)" }} />
                <YAxis type="category" dataKey="classroom" width={110} tick={{ fontSize: 12, fill: "var(--ink-600)" }} />
                <Tooltip formatter={(v) => `${v} students`} contentStyle={tooltipStyle} />
                <Bar dataKey="count" fill="var(--success-600)" radius={[0, 4, 4, 0]} barSize={20} />
              </BarChart>
            </ResponsiveContainer>
          </ChartCard>
        </div>

        {/* Admissions Trend */}
        <div className="col-12 col-lg-4">
          <ChartCard
            icon="bi-person-plus"
            title="Admissions Trend"
            subtitle="Last 5 years"
            badge={
              <span className="badge badge-gold">
                <i className={`bi ${admissionGrowth >= 0 ? "bi-arrow-up" : "bi-arrow-down"} me-1`}></i>
                {admissionGrowth >= 0 ? "+" : ""}{admissionGrowth}%
              </span>
            }
          >
            <ResponsiveContainer width="100%" height={280}>
              <BarChart data={admission_trend}>
                <CartesianGrid strokeDasharray="3 3" stroke="var(--ink-100)" />
                <XAxis dataKey="year" tick={{ fontSize: 12, fill: "var(--ink-400)" }} />
                <YAxis allowDecimals={false} tick={{ fontSize: 12, fill: "var(--ink-400)" }} />
                <Tooltip formatter={(v) => `${v} students`} contentStyle={tooltipStyle} />
                <Bar dataKey="count" fill="var(--gold-500)" radius={[4, 4, 0, 0]} barSize={32} />
              </BarChart>
            </ResponsiveContainer>
          </ChartCard>
        </div>
      </div>

      {/* Recent Payments (10) */}
      <div className="table-wrap mt-3">
        <div className="table-wrap__header">
          <span style={{ fontWeight: 600, color: "var(--ink-900)" }}>
            <i className="bi bi-receipt me-2" style={{ color: "var(--blue-700)" }}></i>
            Recent Payments
          </span>
          <a href="/director/payments" style={{ fontSize: "var(--fs-xs)" }}>View all →</a>
        </div>
        <div className="table-responsive">
          <table className="table table-hover mb-0">
            <thead>
              <tr>
                <th>Date</th><th>Receipt</th><th>Student</th><th>Class</th>
                <th>Term</th><th>Method</th><th className="text-end">Amount</th>
              </tr>
            </thead>
            <tbody>
              {recent_payments.map((p) => (
                <tr key={p.id}>
                  <td style={{ color: "var(--ink-600)", fontSize: "var(--fs-sm)" }}>{fmtDateTime(p.paid_at)}</td>
                  <td><span style={{ fontWeight: 600, color: "var(--blue-700)", fontSize: "var(--fs-sm)" }}>{p.receipt_no}</span></td>
                  <td>
                    <div className="cell-name">{p.student_name}</div>
                    <div style={{ fontSize: "var(--fs-xs)", color: "var(--ink-400)" }}>{p.admission_no}</div>
                  </td>
                  <td><span className="badge badge-neutral">{p.classroom}</span></td>
                  <td style={{ fontSize: "var(--fs-sm)" }}>{p.term}</td>
                  <td><span className="badge badge-blue">{p.method}</span></td>
                  <td className="text-end" style={{ fontWeight: 600 }}>{KES(p.amount)}</td>
                </tr>
              ))}
              {recent_payments.length === 0 && (
                <EmptyRow cols={7} icon="bi-inbox" text="No payments recorded yet" />
              )}
            </tbody>
          </table>
        </div>
      </div>

      {/* Recently Admitted Students (5) */}
      <div className="table-wrap mt-3">
        <div className="table-wrap__header">
          <span style={{ fontWeight: 600, color: "var(--ink-900)" }}>
            <i className="bi bi-clock-history me-2" style={{ color: "var(--blue-700)" }}></i>
            Recently Admitted Students
          </span>
          <span style={{ fontSize: "var(--fs-xs)", color: "var(--ink-400)" }}>
            {recent_students.length} recent admission{recent_students.length !== 1 ? "s" : ""}
          </span>
        </div>
        <div className="table-responsive">
          <table className="table table-hover mb-0">
            <thead>
              <tr>
                <th>Admission No</th><th>Name</th><th>Gender</th>
                <th>Class</th><th>Status</th><th>Date Admitted</th>
              </tr>
            </thead>
            <tbody>
              {recent_students.map((s) => (
                <tr key={s.id}>
                  <td><span style={{ fontWeight: 600, color: "var(--blue-700)", fontSize: "var(--fs-sm)" }}>{s.admission_no}</span></td>
                  <td>
                    <div className="table-avatar-cell">
                      <div className="avatar-sm">{s.name?.split(" ").map((n) => n[0]).join("") || "S"}</div>
                      <span className="cell-name">{s.name}</span>
                    </div>
                  </td>
                  <td>
                    <span className={`badge ${s.gender === "Male" ? "badge-blue" : "badge-gold"}`}>{s.gender}</span>
                  </td>
                  <td><span className="badge badge-neutral">{s.classroom || "-"}</span></td>
                  <td>
                    <span className={`badge ${s.status === "ACTIVE" ? "badge-success" : "badge-danger"}`}>
                      <span className={`status-dot ${s.status === "ACTIVE" ? "status-dot--online" : "status-dot--offline"}`}></span>
                      {s.status || "Active"}
                    </span>
                  </td>
                  <td style={{ color: "var(--ink-600)", fontSize: "var(--fs-sm)" }}>{s.date_admitted}</td>
                </tr>
              ))}
              {recent_students.length === 0 && (
                <EmptyRow cols={6} icon="bi-inbox" text="No students admitted recently" />
              )}
            </tbody>
          </table>
        </div>
      </div>
    </div>
  );
}

function ChartCard({ icon, title, subtitle, badge, children }) {
  return (
    <div className="chart-card h-100">
      <div className="chart-card__header">
        <div>
          <div className="chart-card__title">
            <i className={`bi ${icon} me-2`} style={{ color: "var(--blue-700)" }}></i>
            {title}
          </div>
          <div className="chart-card__subtitle">{subtitle}</div>
        </div>
        {badge}
      </div>
      {children}
    </div>
  );
}

function EmptyRow({ cols, icon, text }) {
  return (
    <tr>
      <td colSpan={cols} className="text-center text-muted-soft" style={{ padding: "2rem" }}>
        <i className={`bi ${icon}`} style={{ fontSize: "1.5rem", display: "block", marginBottom: "0.5rem" }}></i>
        {text}
      </td>
    </tr>
  );
}

function StatCard({ icon, value, label, variant = "primary" }) {
  const variantClass =
    variant === "gold" ? "stat-card--gold" :
    variant === "success" ? "stat-card--success" :
    variant === "danger" ? "stat-card--danger" : "";
  return (
    <div className="col-6 col-md-4 col-xl">
      <div className={`stat-card ${variantClass}`}>
        <i className={`bi ${icon}`}></i>
        <div>
          <div className="stat-card__value">{value}</div>
          <div className="stat-card__label">{label}</div>
        </div>
      </div>
    </div>
  );
}