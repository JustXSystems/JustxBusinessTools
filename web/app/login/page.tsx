"use client";

import Link from "next/link";
import { useEffect, useState } from "react";
import {
  Alert,
  BosIcon,
  BosRoot,
  Button,
  Checkbox,
  Field,
  Footnote,
  Input,
  Segmented,
} from "@/components/bos";
import { ApiHealthBanner } from "@/components/layout/ApiHealthBanner";
import { PlatformBrandMark } from "@/components/branding/PlatformBrandMark";
import { usePlatformBranding } from "@/components/branding/BrandingProvider";
import { apiUrl, withBasePath } from "@/lib/api-base";
import { requestPhoneOtp } from "@/lib/api";
import { flashAppError } from "@/lib/app-flash";
import { OnPremSsoButtons } from "@/components/onprem/OnPremSsoButtons";
import {
  defaultOnPremLandingPath,
  formatLicenseErrorMessage,
  isOnPremDeployment,
  resolveEffectiveOnPremProduct,
} from "@/lib/deployment-mode";
import "@/components/bos-app/bos-app.css";

type AuthMethods = { password: boolean; phoneOtp: boolean; google: boolean; mfa: boolean };
type Stage = "splash" | "login";

export default function LoginPage() {
  const { branding } = usePlatformBranding();
  const [stage, setStage] = useState<Stage>("splash");
  const [mode, setMode] = useState<"password" | "phone">("password");
  const [methods, setMethods] = useState<AuthMethods>({
    password: true,
    phoneOtp: false,
    google: false,
    mfa: true,
  });
  const [username, setUsername] = useState("");
  const [password, setPassword] = useState("");
  const [phone, setPhone] = useState("");
  const [otpCode, setOtpCode] = useState("");
  const [otpSent, setOtpSent] = useState(false);
  const [mfaToken, setMfaToken] = useState("");
  const [mfaCode, setMfaCode] = useState("");
  const [onPremMfaNeeded, setOnPremMfaNeeded] = useState(false);
  const [ssoOnly, setSsoOnly] = useState(false);
  const [showBreakGlass, setShowBreakGlass] = useState(false);
  const [remember, setRemember] = useState(true);
  const onPrem = isOnPremDeployment();
  const [error, setErrorState] = useState("");
  const [loading, setLoading] = useState(false);
  const [mounted, setMounted] = useState(false);
  const [fieldsUnlocked, setFieldsUnlocked] = useState(false);
  const [resetDone, setResetDone] = useState(false);

  function setError(msg: string) {
    setErrorState(msg);
    if (msg.trim()) flashAppError(msg);
  }

  useEffect(() => {
    setMounted(true);
    if (typeof window !== "undefined") {
      const qs = new URLSearchParams(window.location.search);
      if (qs.get("local") === "1") setShowBreakGlass(true);
      if (qs.get("reset") === "1") {
        setResetDone(true);
        setStage("login");
      }
      // Returning users who already saw splash this session go straight to sign-in.
      try {
        if (sessionStorage.getItem("jbt.login.splash") === "1") setStage("login");
      } catch {
        /* ignore */
      }
    }
    if ("serviceWorker" in navigator) {
      navigator.serviceWorker.getRegistrations().then((regs) => {
        for (const reg of regs) void reg.unregister();
      });
    }
    if (!onPrem) {
      fetch(apiUrl("/api/auth/methods"), { credentials: "include" })
        .then((r) => r.json())
        .then((data: AuthMethods) => setMethods(data))
        .catch(() => undefined);
    }
  }, [onPrem]);

  function unlockFields() {
    if (!fieldsUnlocked) setFieldsUnlocked(true);
  }

  function goToLogin() {
    try {
      sessionStorage.setItem("jbt.login.splash", "1");
    } catch {
      /* ignore */
    }
    setStage("login");
  }

  function redirectAfterLogin(user?: {
    isPlatformAdmin?: boolean;
    role?: string;
    deploymentMode?: string;
    product?: string;
    license?: { product?: string | null };
  }) {
    const params = new URLSearchParams(window.location.search);
    const next = params.get("next");
    if (onPrem || user?.deploymentMode === "onprem") {
      const effective = resolveEffectiveOnPremProduct(user?.license?.product ?? user?.product ?? null);
      const dest =
        next && next.startsWith("/") && !next.startsWith("/login") && !next.startsWith("/setup")
          ? next
          : defaultOnPremLandingPath(effective);
      window.location.assign(withBasePath(dest));
      return;
    }
    const canAdmin = user?.isPlatformAdmin || user?.role === "admin";
    const dest =
      next &&
      next.startsWith("/") &&
      !next.startsWith("/login") &&
      !next.startsWith("/register")
        ? canAdmin || !next.startsWith("/admin")
          ? next
          : "/admin"
        : canAdmin
          ? "/admin"
          : "/";
    window.location.assign(withBasePath(dest));
  }

  async function handlePasswordSubmit(e: React.FormEvent) {
    e.preventDefault();
    setError("");
    setLoading(true);
    try {
      const res = await fetch(apiUrl("/api/auth/login"), {
        method: "POST",
        credentials: "include",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          email: username.trim(),
          password: password.trim(),
          remember,
          ...(onPrem && onPremMfaNeeded && mfaCode.trim() ? { mfaCode: mfaCode.trim() } : {}),
          ...(onPrem && showBreakGlass ? { localBreakGlass: true } : {}),
        }),
      });
      const data = (await res.json().catch(() => ({}))) as {
        code?: string;
        error?: string;
        mfaRequired?: boolean;
        mfaToken?: string;
        licenseBlocked?: boolean;
        user?: { isPlatformAdmin?: boolean; role?: string };
      };
      if (!res.ok) {
        if (onPrem && data.mfaRequired) {
          setOnPremMfaNeeded(true);
          setError(data.error || "Enter your 6-digit authenticator code.");
          return;
        }
        setError(
          onPrem && data.code
            ? formatLicenseErrorMessage(data.code, data.error)
            : typeof data.error === "string"
              ? data.error
              : "Invalid username or password",
        );
        return;
      }
      if (data.mfaRequired && data.mfaToken) {
        setMfaToken(data.mfaToken);
        return;
      }
      redirectAfterLogin(data.user);
    } catch {
      setError(
        "Cannot reach the API server. Run npm run dev (web + API) and ensure the API is on port 4000.",
      );
    } finally {
      setLoading(false);
    }
  }

  async function handleMfaSubmit(e: React.FormEvent) {
    e.preventDefault();
    setError("");
    setLoading(true);
    try {
      const res = await fetch(apiUrl("/api/auth/mfa/verify"), {
        method: "POST",
        credentials: "include",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ mfaToken, code: mfaCode.trim() }),
      });
      const data = (await res.json().catch(() => ({}))) as {
        error?: string;
        user?: { isPlatformAdmin?: boolean; role?: string };
      };
      if (!res.ok) {
        setError(typeof data.error === "string" ? data.error : "Invalid authenticator code");
        return;
      }
      redirectAfterLogin(data.user);
    } catch {
      setError("Cannot reach the API server.");
    } finally {
      setLoading(false);
    }
  }

  async function handleSendOtp(e: React.FormEvent) {
    e.preventDefault();
    setError("");
    setLoading(true);
    try {
      await requestPhoneOtp(phone.trim());
      setOtpSent(true);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not send OTP");
    } finally {
      setLoading(false);
    }
  }

  async function handleVerifyOtp(e: React.FormEvent) {
    e.preventDefault();
    setError("");
    setLoading(true);
    try {
      const res = await fetch(apiUrl("/api/auth/otp/verify"), {
        method: "POST",
        credentials: "include",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ phone: phone.trim(), code: otpCode.trim() }),
      });
      const data = (await res.json().catch(() => ({}))) as {
        error?: string;
        user?: { isPlatformAdmin?: boolean; role?: string };
      };
      if (!res.ok) {
        setError(typeof data.error === "string" ? data.error : "Invalid code");
        return;
      }
      redirectAfterLogin(data.user);
    } catch {
      setError("Cannot reach the API server.");
    } finally {
      setLoading(false);
    }
  }

  const securityNote = (
    <div className="bos-login-note">
      <BosIcon name="lock" />
      Protected by enterprise-grade encryption
    </div>
  );

  const workspaceLabel = onPrem
    ? "Sign in to your on-prem workspace."
    : `Sign in to your ${branding.appName || "Justxsystems"} workspace.`;

  return (
    <BosRoot canvas className="bos-app-standalone jbt-login-root" defaultTheme="light" skin="bos">
      <main className="bos-app-gate jbt-login-gate">
        <ApiHealthBanner />
        {!mounted ? null : stage === "splash" ? (
          <>
            <div className="bos-splash-mark">
              <PlatformBrandMark size="xl" showText={false} />
            </div>
            <div className="bos-splash-welcome">Welcome to Justxsystems</div>
            <div className="bos-splash-sub">Setting up your workspace…</div>
            <Button variant="primary" className="bos-splash-cta" onClick={goToLogin}>
              Login
            </Button>
          </>
        ) : mfaToken ? (
          <form className="bos-login-card" onSubmit={handleMfaSubmit} autoComplete="off">
            <h2 className="bos-login-title">Two-step verification</h2>
            <p className="bos-login-sub">Enter the 6-digit code from your authenticator app.</p>
            <Field label="Authenticator code">
              {({ id, describedBy, invalid }) => (
                <Input
                  id={id}
                  aria-describedby={describedBy}
                  aria-invalid={invalid || undefined}
                  inputMode="numeric"
                  pattern="[0-9]*"
                  value={mfaCode}
                  onChange={(e) => setMfaCode(e.target.value)}
                  required
                  autoComplete="one-time-code"
                  autoFocus
                />
              )}
            </Field>
            {error ? (
              <Alert tone="coral" title="Verification failed">
                {error}
              </Alert>
            ) : null}
            <Button type="submit" variant="primary" block disabled={loading}>
              {loading ? "Verifying…" : "Verify & sign in"}
            </Button>
            <div className="bos-login-between" style={{ justifyContent: "center" }}>
              <button
                type="button"
                className="bos-link"
                onClick={() => {
                  setMfaToken("");
                  setMfaCode("");
                }}
              >
                ← Back
              </button>
            </div>
            {securityNote}
          </form>
        ) : (
          <div className="bos-login-card">
            <h2 className="bos-login-title">Welcome to Justxsystems</h2>
            <p className="bos-login-sub">{workspaceLabel}</p>

            {resetDone ? (
              <Alert tone="emerald" title="Password updated">
                Sign in with your new password. Other devices were signed out for your protection.
              </Alert>
            ) : null}

            {onPrem ? (
              <OnPremSsoButtons
                redirectTo={defaultOnPremLandingPath()}
                onMetaLoaded={(meta) => setSsoOnly(meta.ssoOnly)}
              />
            ) : null}

            {onPrem && ssoOnly && !showBreakGlass ? (
              <div style={{ textAlign: "center" }}>
                <button type="button" className="bos-link" onClick={() => setShowBreakGlass(true)}>
                  Emergency Break-Glass Local Admin Sign-In
                </button>
              </div>
            ) : null}

            {methods.phoneOtp && !onPrem ? (
              <Segmented
                block
                role="tabs"
                aria-label="Sign-in method"
                value={mode}
                onChange={(m) => {
                  setMode(m);
                  setError("");
                }}
                options={[
                  { value: "password", label: "Password" },
                  { value: "phone", label: "Mobile OTP" },
                ]}
              />
            ) : null}

            {(!onPrem || !ssoOnly || showBreakGlass) && mode === "password" ? (
              <form onSubmit={handlePasswordSubmit} autoComplete="off" method="post">
                <Field label={onPrem ? "Work email" : "Employee ID or work email"}>
                  {({ id, describedBy, invalid }) => (
                    <Input
                      id={id}
                      aria-describedby={describedBy}
                      aria-invalid={invalid || undefined}
                      name="jbt-sign-in-user"
                      type="text"
                      value={username}
                      onChange={(e) => setUsername(e.target.value)}
                      onFocus={unlockFields}
                      required
                      readOnly={!fieldsUnlocked}
                      autoComplete="off"
                      autoCapitalize="none"
                      spellCheck={false}
                      inputMode="email"
                      autoFocus
                    />
                  )}
                </Field>
                <Field label="Password">
                  {({ id, describedBy, invalid }) => (
                    <Input
                      id={id}
                      aria-describedby={describedBy}
                      aria-invalid={invalid || undefined}
                      name="jbt-sign-in-pass"
                      type="password"
                      value={password}
                      onChange={(e) => setPassword(e.target.value)}
                      onFocus={unlockFields}
                      required
                      readOnly={!fieldsUnlocked}
                      autoComplete="off"
                    />
                  )}
                </Field>
                {onPrem && onPremMfaNeeded ? (
                  <Field label="6-Digit Authenticator Code">
                    {({ id }) => (
                      <Input
                        id={id}
                        inputMode="numeric"
                        value={mfaCode}
                        onChange={(e) => setMfaCode(e.target.value)}
                        required
                        autoComplete="one-time-code"
                      />
                    )}
                  </Field>
                ) : null}
                {error ? (
                  <Alert tone="coral" title="Sign-in failed">
                    {error}
                  </Alert>
                ) : null}
                <div className="bos-login-between">
                  <div className="bos-login-remember">
                    <Checkbox checked={remember} onChange={setRemember} aria-label="Remember this device" />
                    <span role="presentation" onClick={() => setRemember((v) => !v)}>
                      Remember this device
                    </span>
                  </div>
                  <Link
                    href={
                      username.trim()
                        ? `/login/forgot?email=${encodeURIComponent(username.trim())}`
                        : "/login/forgot"
                    }
                    className="bos-link"
                  >
                    Forgot password?
                  </Link>
                </div>
                <Button type="submit" variant="primary" block disabled={loading}>
                  {loading ? "Signing in…" : "Sign in"}
                </Button>
              </form>
            ) : !onPrem && mode === "phone" ? (
              <form onSubmit={otpSent ? handleVerifyOtp : handleSendOtp} autoComplete="off">
                <Field label="Registered mobile number">
                  {({ id, describedBy, invalid }) => (
                    <Input
                      id={id}
                      aria-describedby={describedBy}
                      aria-invalid={invalid || undefined}
                      type="tel"
                      value={phone}
                      onChange={(e) => setPhone(e.target.value)}
                      required
                      disabled={otpSent}
                      placeholder="+91 …"
                      autoFocus={!otpSent}
                    />
                  )}
                </Field>
                {otpSent ? (
                  <>
                    <p className="bos-otp-hint">Enter the 6-digit code sent to your phone.</p>
                    <Field label="One-time code">
                      {({ id, describedBy, invalid }) => (
                        <Input
                          id={id}
                          aria-describedby={describedBy}
                          aria-invalid={invalid || undefined}
                          inputMode="numeric"
                          value={otpCode}
                          onChange={(e) => setOtpCode(e.target.value)}
                          required
                          autoComplete="one-time-code"
                          autoFocus
                        />
                      )}
                    </Field>
                  </>
                ) : null}
                {error ? (
                  <Alert tone="coral" title="OTP failed">
                    {error}
                  </Alert>
                ) : null}
                <Button type="submit" variant="primary" block disabled={loading}>
                  {loading ? "Please wait…" : otpSent ? "Verify & sign in" : "Send code"}
                </Button>
                {otpSent ? (
                  <div className="bos-login-between" style={{ justifyContent: "center" }}>
                    <button
                      type="button"
                      className="bos-link"
                      onClick={() => {
                        setOtpSent(false);
                        setOtpCode("");
                      }}
                    >
                      Change number
                    </button>
                  </div>
                ) : null}
              </form>
            ) : null}

            {methods.google && !onPrem ? (
              <>
                <div
                  role="separator"
                  aria-label="or"
                  className="bos-text-muted"
                  style={{
                    display: "flex",
                    alignItems: "center",
                    gap: 12,
                    fontSize: 12,
                    margin: "4px 0",
                  }}
                >
                  <span style={{ flex: 1, height: 1, background: "currentColor", opacity: 0.2 }} />
                  <span>or</span>
                  <span style={{ flex: 1, height: 1, background: "currentColor", opacity: 0.2 }} />
                </div>
                <Button
                  type="button"
                  variant="secondary"
                  block
                  disabled={loading}
                  onClick={() => window.location.assign(apiUrl("/api/auth/google"))}
                >
                  Continue with Google
                </Button>
              </>
            ) : null}

            {!onPrem ? (
              <div className="bos-login-between" style={{ marginTop: 8, marginBottom: 0 }}>
                <span className="bos-text-muted" style={{ fontSize: 12.5 }}>
                  No account yet?
                </span>
                <Link href="/register" className="bos-link">
                  Create account
                </Link>
              </div>
            ) : null}

            {securityNote}
          </div>
        )}
        <div className="bos-app-gate-foot">
          <Footnote>
            {branding.appName || "Justxsystems"} · © {new Date().getFullYear()} Justxsystems. All Rights
            Reserved.
          </Footnote>
        </div>
      </main>
    </BosRoot>
  );
}
