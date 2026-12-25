import { useContext } from "react";
import { Link } from "react-router-dom";
import { AuthContext } from "../context/AuthContext";

// Each role's dashboard route (matches App.jsx / navigation.js)
const DASHBOARD_BY_ROLE = {
  ADMIN: "/admin",
  PRINCIPAL: "/principal",
  SECRETARY: "/secretary",
  TEACHER: "/teacher",
  STUDENT: "/student",
  PARENT: "/parent",
  FINANCE: "/finance",
};

export default function Breadcrumb({ items }) {
  const { user } = useContext(AuthContext);
  const dashboardHref = DASHBOARD_BY_ROLE[user?.role] || "/";

  return (
    <nav aria-label="breadcrumb">
      <ol className="breadcrumb">
        {items.map((item, index) => {
          const isLast = index === items.length - 1;

          // "/" is the generic "Dashboard" link used across pages:
          // send the user to their own role's dashboard instead.
          const href = item.href === "/" ? dashboardHref : item.href;

          // "#" or missing href = not a real link, render plain text
          const isRealLink = href && href !== "#";

          return (
            <li key={index} className={`breadcrumb-item ${isLast ? "active" : ""}`}>
              {isLast || !isRealLink ? (
                item.label
              ) : (
                <Link to={href}>{item.label}</Link>
              )}
            </li>
          );
        })}
      </ol>
    </nav>
  );
}