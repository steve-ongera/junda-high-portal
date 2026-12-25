import { useState } from "react";
import { useNavigate, Link } from "react-router-dom";
import { useAuth } from "../hooks/useAuth";
import logo from "../assets/junda_high_logo.svg";

const HOME_BY_ROLE = {
  ADMIN: "/admin",
  TEACHER: "/teacher",
  STUDENT: "/student",
  PARENT: "/parent",
  FINANCE: "/finance",
  PRINCIPAL: "/principal",
  SECRETARY: "/secretary",
  DIRECTOR: "/director",
};

const USERNAME_MAX_LENGTH = 30;
const REMEMBER_KEY = "masomo_remember_username";

// Stores only the admission/staff number, never the password.
const readRemembered = () => {
  try {
    return localStorage.getItem(REMEMBER_KEY) || "";
  } catch {
    return "";
  }
};

const saveRemembered = (value) => {
  try {
    if (value) localStorage.setItem(REMEMBER_KEY, value);
    else localStorage.removeItem(REMEMBER_KEY);
  } catch {
    // Storage blocked: sign-in still works.
  }
};

export default function Login() {
  const { login, verifyOtp } = useAuth();
  const navigate = useNavigate();

  const [step, setStep] = useState("credentials"); // "credentials" | "otp"
  const [username, setUsername] = useState(readRemembered);
  const [rememberMe, setRememberMe] = useState(() => Boolean(readRemembered()));
  const [password, setPassword] = useState("");
  const [showPassword, setShowPassword] = useState(false);
  const [otpCode, setOtpCode] = useState("");
  const [challengeToken, setChallengeToken] = useState(null);
  const [maskedContact, setMaskedContact] = useState("");
  const [error, setError] = useState("");
  const [submitting, setSubmitting] = useState(false);

  const handleCredentialsSubmit = async (e) => {
    e.preventDefault();
    setError("");
    setSubmitting(true);
    try {
      const result = await login(username, password);
      saveRemembered(rememberMe ? username : "");
      if (result.otpRequired) {
        setChallengeToken(result.challengeToken);
        setMaskedContact(result.maskedContact);
        setStep("otp");
      } else {
        navigate(HOME_BY_ROLE[result.user.role] || "/");
      }
    } catch (err) {
      if (err?.response?.status === 423) {
        setError(err.response.data?.detail || "Account locked. Contact your administrator.");
      } else {
        setError("Invalid admission/staff number or password.");
      }
    } finally {
      setSubmitting(false);
    }
  };

  const handleOtpSubmit = async (e) => {
    e.preventDefault();
    setError("");
    setSubmitting(true);
    try {
      const user = await verifyOtp(challengeToken, otpCode);
      navigate(HOME_BY_ROLE[user.role] || "/");
    } catch (err) {
      if (err?.response?.status === 423) {
        setError("Too many failed attempts. Account locked - contact your administrator.");
        setStep("credentials");
      } else {
        setError("Invalid or expired code. Please try again.");
      }
    } finally {
      setSubmitting(false);
    }
  };

  const handleBackToLogin = () => {
    setStep("credentials");
    setOtpCode("");
    setError("");
  };

  return (
    <div className="login-page">
      <div className="login-card">
        <header className="login-header">
          <img src={logo} alt="Junda High School Shanzu logo" className="login-logo" />
          <h1 className="login-title">Junda High School Shanzu</h1>
          <p className="login-portal">Masomo Portal</p>
          <p className="login-card__subtitle">
            {step === "credentials"
              ? "Sign in to your school portal"
              : "Enter the verification code sent to your registered contact"}
          </p>
        </header>

        {error && (
          <div className="alert alert-danger login-alert" role="alert">
            <i className="bi bi-exclamation-circle"></i>
            <span>{error}</span>
          </div>
        )}

        {step === "credentials" ? (
          <form onSubmit={handleCredentialsSubmit}>
            <div className="login-field">
              <label className="login-float-label" htmlFor="login-username">
                Admission / Staff Number
              </label>
              <div className="input-icon-group">
                <input
                  id="login-username"
                  className="form-control"
                  autoComplete="username"
                  value={username}
                  maxLength={USERNAME_MAX_LENGTH}
                  onChange={(e) => setUsername(e.target.value)}
                  required
                />
              </div>
            </div>

            <div className="login-field">
              <label className="login-float-label" htmlFor="login-password">
                Password
              </label>
              <div className="input-icon-group has-toggle">
                <input
                  id="login-password"
                  type={showPassword ? "text" : "password"}
                  className="form-control"
                  autoComplete="current-password"
                  value={password}
                  maxLength={128}
                  onChange={(e) => setPassword(e.target.value)}
                  required
                />
                <button
                  type="button"
                  className="input-password-toggle"
                  onClick={() => setShowPassword(!showPassword)}
                  aria-label={showPassword ? "Hide password" : "Show password"}
                >
                  <i className={`bi bi-${showPassword ? "eye-slash" : "eye"}`}></i>
                </button>
              </div>
            </div>

            <div className="login-options">
              <label className="login-remember">
                <input
                  type="checkbox"
                  checked={rememberMe}
                  onChange={(e) => setRememberMe(e.target.checked)}
                />
                Remember Me
              </label>
              <Link to="/forgot-password" className="login-forgot">
                Forgot password?
              </Link>
            </div>

            <button
              className={`btn btn-primary login-submit ${submitting ? "btn--loading" : ""}`}
              type="submit"
              disabled={submitting}
            >
              <i className="bi bi-box-arrow-in-right"></i>
              {submitting ? "Signing in..." : "Sign In"}
            </button>
          </form>
        ) : (
          <form onSubmit={handleOtpSubmit}>
            <p className="login-otp-note">
              A 6-digit code was sent to your {maskedContact}. It expires shortly, so enter it now.
            </p>
            <div className="login-field">
              <label className="login-float-label" htmlFor="login-otp">
                Verification Code
              </label>
              <input
                id="login-otp"
                className="form-control login-otp-input"
                autoComplete="one-time-code"
                value={otpCode}
                inputMode="numeric"
                maxLength={6}
                onChange={(e) => setOtpCode(e.target.value.replace(/\D/g, ""))}
                required
                autoFocus
              />
            </div>
            <button
              className={`btn btn-primary login-submit ${submitting ? "btn--loading" : ""}`}
              type="submit"
              disabled={submitting || otpCode.length !== 6}
            >
              {submitting ? "Verifying..." : "Verify & Sign In"}
            </button>
            <button type="button" className="btn btn-link login-back" onClick={handleBackToLogin}>
              Back to login
            </button>
          </form>
        )}

        <footer className="login-card__footer">
          Masomo Portal © {new Date().getFullYear()} Designed &amp; Developed by{" "}
          <a
            href="https://www.google.com/search?q=Steve+Ongera"
            target="_blank"
            rel="noopener noreferrer"
          >
            Steve Ongera
          </a>
        </footer>
      </div>
    </div>
  );
}