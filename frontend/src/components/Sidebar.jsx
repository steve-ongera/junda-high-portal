import { useEffect, useState } from "react";
import { NavLink } from "react-router-dom";
import { useAuth } from "../hooks/useAuth";
import logo from "../assets/junda_high_logo.svg";
import { NAV_BY_ROLE } from "../config/navigation";

const STORAGE_KEY = "sidebar-closed-groups";

// Staff links, added under the menu from config/navigation.js.
const STAFF_LINKS = [
  { to: "/staff/payroll", label: "Payroll & Profit", icon: "bi-cash-stack", roles: ["ADMIN", "DIRECTOR", "FINANCE"] },
  { to: "/staff/attendance", label: "Staff Attendance", icon: "bi-clock-history", roles: ["ADMIN", "SECRETARY", "DIRECTOR", "PRINCIPAL"] },
  { to: "/staff/leave", label: "Leave", icon: "bi-calendar2-check", roles: ["ADMIN", "DIRECTOR", "PRINCIPAL", "SECRETARY", "TEACHER", "FINANCE"] },
];

/**
 * Sidebar driven by useSidebar() and config/navigation.js.
 * - Desktop: `collapsed` hides it completely.
 * - Mobile/tablet: off-canvas drawer, opened by `mobileOpen`.
 *
 * Groups with a `label` are collapsible and open by default; a group stays
 * closed only if the user closes it. Groups without a label are always shown.
 */
export default function Sidebar({ isDesktop, collapsed, mobileOpen, onClose }) {
  const { user } = useAuth();
  const staffItems = user ? STAFF_LINKS.filter((l) => l.roles.includes(user.role)) : [];
  const groups = user
    ? [...(NAV_BY_ROLE[user.role] || []), ...(staffItems.length ? [{ label: "Staff", items: staffItems }] : [])]
    : [];

  // Every section starts open; we only remember the ones the user closes.
  const [closedGroups, setClosedGroups] = useState(() => {
    try {
      const saved = JSON.parse(localStorage.getItem(STORAGE_KEY));
      return Array.isArray(saved) ? saved : [];
    } catch {
      return [];
    }
  });

  const toggleGroup = (label) =>
    setClosedGroups((prev) =>
      prev.includes(label) ? prev.filter((l) => l !== label) : [...prev, label]
    );

  useEffect(() => {
    try {
      localStorage.setItem(STORAGE_KEY, JSON.stringify(closedGroups));
    } catch {
      // storage unavailable: the choice just lasts until reload
    }
  }, [closedGroups]);

  const sidebarClass = [
    "app-sidebar",
    isDesktop && collapsed ? "app-sidebar--collapsed" : "",
    !isDesktop && mobileOpen ? "app-sidebar--open" : "",
  ]
    .filter(Boolean)
    .join(" ");

  const renderLink = (item) => (
    <NavLink
      key={item.to}
      to={item.to}
      end={item.to.split("/").length === 2}
      className={({ isActive }) =>
        `app-sidebar__link ${isActive ? "app-sidebar__link--active" : ""}`
      }
      onClick={!isDesktop ? onClose : undefined}
      title={item.label}
    >
      <i className={`bi ${item.icon}`}></i>
      <span>{item.label}</span>
    </NavLink>
  );

  return (
    <>
      <aside className={sidebarClass}>
        <div className="app-sidebar__brand">
          <div className="app-sidebar__brand-inner">
            <span className="app-sidebar__logo">
              <img src={logo} alt="Masomo System Logo" />
            </span>
            <span className="app-sidebar__brand-text">MASOMO PORTAL</span>
            <button
              type="button"
              className="app-sidebar__close"
              onClick={onClose}
              aria-label="Close menu"
            >
              <i className="bi bi-x-lg"></i>
            </button>
          </div>
        </div>

        <nav className="app-sidebar__nav">
          {groups.length === 0 ? (
            <div className="app-sidebar__empty">No items available</div>
          ) : (
            groups.map((group, gi) => {
              if (!group.label) {
                return (
                  <div className="app-sidebar__links" key={`group-${gi}`}>
                    {group.items.map(renderLink)}
                  </div>
                );
              }

              const isOpen = !closedGroups.includes(group.label);
              return (
                <div className="app-sidebar__group" key={group.label}>
                  <button
                    type="button"
                    className={`app-sidebar__group-header ${isOpen ? "is-open" : ""}`}
                    onClick={() => toggleGroup(group.label)}
                    aria-expanded={isOpen}
                  >
                    <span>{group.label}</span>
                    <i className="bi bi-chevron-right app-sidebar__group-chevron"></i>
                  </button>
                  <div
                    className={`app-sidebar__group-collapse ${isOpen ? "is-open" : ""}`}
                  >
                    {/* hidden links are also removed from keyboard tabbing */}
                    <div
                      className="app-sidebar__links"
                      style={{
                        visibility: isOpen ? undefined : "hidden",
                        transition: "visibility 0.18s",
                      }}
                    >
                      {group.items.map(renderLink)}
                    </div>
                  </div>
                </div>
              );
            })
          )}
        </nav>

        <div className="app-sidebar__footer">
          <span className="app-sidebar__footer-icon">
            <i className="bi bi-mortarboard"></i>
          </span>
          <span className="app-sidebar__footer-text">
            <span className="app-sidebar__copy">
              Masomo Portal © {new Date().getFullYear()}
            </span>
            <span className="app-sidebar__version">v2.1.0</span>
          </span>
        </div>
      </aside>

      {!isDesktop && mobileOpen && (
        <div className="app-sidebar__backdrop" onClick={onClose} />
      )}
    </>
  );
}