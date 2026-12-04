"use client";

import Link from "next/link";
import { useEffect, useMemo, useState } from "react";
import { Alert, BosIcon, Button, Field, Input } from "@/components/bos";
import { PasswordResetShell, PrOrb } from "@/components/auth/PasswordResetShell";
import { apiUrl } from "@/lib/api-base";
import { assessPassword } from "@/lib/reset-password-strength";

type Phase = "checking" | "ready" | "invalid" | "done";
type Invalid = { code: string; message: string };

function readToken(): string {
  const hash = window.location.hash.replace(/^#/, "");
  return new URLSearchParams(hash).get("token")?.trim() ?? "";
}

function describeRemaining(ms: number): string {
  const mins = Math.max(0, Math.ceil(ms / 60_000));
  if (mins >= 120) return `${Math.round(mins / 60)} hours`;
  if (mins >= 60) return "about an hour";
  return `${mins} minute${mins === 1 ? "" : "s"}`;
}

export default function ResetPasswordPage() {
  const [phase, setPhase] = useState<Phase>("checking");
  const [token, setToken] = useState("");
  const [maskedEmail, setMaskedEmail] = useState("");
  const [expiresAt, setExpiresAt] = useState(0);
  const [now, setNow] = useState(() => Date.now());
  const [mfaRequired, setMfaRequired] = useState(false);
  const [invalid, setInvalid] = useState<Invalid | null>(null);

  const [password, setPassword] = useState("");
  const [confirm, setConfirm] = useState("");
  const [mfaCode, setMfaCode] = useState("");
  const [show, setShow] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");

  useEffect(() => {
    const t = readToken();
    setToken(t);
    if (!t) {
      setInvalid({ code: "RESET_LINK_INVALID", message: "This reset link is incomplete. Open the full link from your email, or request a new one." });
      setPhase("invalid");
      return;
    }
    let alive = true;
    fetch(apiUrl("/api/auth/password-reset/validate"), {
      method: "POST",
      credentials: "include",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ token: t }),
    })
      .then(async (res) => {
        const data = (await res.json().catch(() => ({}))) as {
          valid?: boolean;
          email?: string;
          expiresAt?: string;
          mfaRequired?: boolean;
          code?: string;
          error?: string;
        };
        if (!alive) return;
        if (res.ok && data.valid) {
          setMaskedEmail(data.email ?? "");
          setExpiresAt(data.expiresAt ? new Date(data.expiresAt).getTime() : 0);
          setMfaRequired(Boolean(data.mfaRequired));
          setNow(Date.now());
          setPhase("ready");
          return;
        }
        setInvalid({ code: data.code ?? "RESET_LINK_INVALID", message: data.error ?? "This reset link is not valid anymore." });
        setPhase("invalid");
      })
      .catch(() => {
        if (!alive) return;
        setInvalid({ code: "NETWORK", message: "Cannot reach the server. Check your connection and reload this page." });
        setPhase("invalid");
      });
    return () => {
      alive = false;
    };
  }, []);

  // Keep the "expires in" label fresh and flip to the expired state on time.
  useEffect(() => {
    if (phase !== "ready") return;
    const id = setInterval(() => setNow(Date.now()), 15_000);
    return () => clearInterval(id);
  }, [phase]);
  useEffect(() => {
    if (phase === "ready" && expiresAt && now >= expiresAt) {
      setInvalid({ code: "RESET_LINK_EXPIRED", message: "This reset link has expired. Request a new one." });
      setPhase("invalid");
    }
  }, [phase, expiresAt, now]);

  const assessment = useMemo(() => assessPassword(password), [password]);
  const matches = confirm.length > 0 && password === confirm;
  const mismatch = confirm.length > 0 && password !== confirm;
  const canSubmit = assessment.acceptable && matches && (!mfaRequired || mfaCode.trim().length >= 6) && !busy;

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    if (!canSubmit) return;
    setError("");
    setBusy(true);
    try {
      const res = await fetch(apiUrl("/api/auth/password-reset/confirm"), {
        method: "POST",
        credentials: "include",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ token, password, ...(mfaRequired ? { mfaCode: mfaCode.trim() } : {}) }),
      });
      const data = (await res.json().catch(() => ({}))) as { code?: string; error?: string; mfaRequired?: boolean };
      if (res.ok) {
        setPassword("");
        setConfirm("");
        setPhase("done");
        return;
      }
      if (res.status === 410) {
        setInvalid({ code: data.code ?? "RESET_LINK_INVALID", message: data.error ?? "This reset link is not valid anymore." });
        setPhase("invalid");
        return;
      }
      if (data.mfaRequired) setMfaRequired(true);
      setError(data.error || "We could not update your password. Please try again.");
    } catch {
      setError("Cannot reach the server. Check your connection and try again.");
    } finally {
      setBusy(false);
    }
  }

  const stepIndex = phase === "done" ? 3 : phase === "checking" ? 0 : phase === "ready" ? 1 : 0;

  return (
    <PasswordResetShell title="Secure reset" steps={["Verify link", "New password", "Done"]} activeStep={stepIndex}>
      {phase === "checking" ? (
        <div className="pr-head">
          <PrOrb icon="lock" spin />
          <h2>Verifying your link…</h2>
          <p>One moment while we confirm it is still valid.</p>
        </div>
      ) : null}

      {phase === "invalid" && invalid ? (
        <>
          <div className="pr-head">
            <PrOrb tone={invalid.code === "RESET_LINK_USED" ? "amber" : "coral"} icon={invalid.code === "RESET_LINK_EXPIRED" ? "clock" : "alert"} />
            <h2>
              {invalid.code === "RESET_LINK_EXPIRED"
                ? "This link has expired"
                : invalid.code === "RESET_LINK_USED"
                  ? "This link was already used"
                  : "This link can't be used"}
            </h2>
            <p>{invalid.message}</p>
          </div>
          <div className="pr-actions">
            <Link href="/login/forgot" className="bos-btn bos-btn-primary bos-btn-block">
              Request a new link
            </Link>
            <Link href="/login" className="bos-btn bos-btn-ghost bos-btn-block">
              Back to sign in
            </Link>
          </div>
        </>
      ) : null}

      {phase === "ready" ? (
        <form className="pr-form" onSubmit={submit} autoComplete="off">
          <div className="pr-head">
            <PrOrb icon="lock" />
            <h2>Choose a new password</h2>
            <p>
              Resetting for the account below. This link expires in <b>{describeRemaining(expiresAt - now)}</b>.
            </p>
          </div>
          {maskedEmail ? (
            <span className="pr-identity">
              <BosIcon name="user" /> {maskedEmail}
            </span>
          ) : null}

          <Field label="New password">
            {({ id, describedBy, invalid: inv }) => (
              <div className="pr-pw">
                <Input
                  id={id}
                  aria-describedby={describedBy}
                  aria-invalid={inv || undefined}
                  type={show ? "text" : "password"}
                  value={password}
                  onChange={(e) => setPassword(e.target.value)}
                  autoComplete="new-password"
                  autoCapitalize="none"
                  spellCheck={false}
                  maxLength={128}
                  required
                  autoFocus
                />
                <button type="button" className="pr-pw-toggle" onClick={() => setShow((s) => !s)} aria-pressed={show}>
                  {show ? "Hide" : "Show"}
                </button>
              </div>
            )}
          </Field>

          <div className="pr-meter" data-score={assessment.score} aria-live="polite">
            <div className="pr-meter-bars" aria-hidden="true">
              <span />
              <span />
              <span />
              <span />
            </div>
            <div className="pr-meter-label">
              <span>Password strength</span>
              <b>{assessment.label || "—"}</b>
            </div>
          </div>
          <ul className="pr-rules">
            {assessment.rules.map((r) => (
              <li key={r.id} className={r.ok ? "is-ok" : undefined}>
                <BosIcon name="check" />
                {r.label}
              </li>
            ))}
          </ul>

          <Field label="Confirm new password" error={mismatch ? "Passwords do not match yet." : undefined}>
            {({ id, describedBy, invalid: inv }) => (
              <Input
                id={id}
                aria-describedby={describedBy}
                aria-invalid={inv || undefined}
                type={show ? "text" : "password"}
                value={confirm}
                onChange={(e) => setConfirm(e.target.value)}
                autoComplete="new-password"
                autoCapitalize="none"
                spellCheck={false}
                maxLength={128}
                required
              />
            )}
          </Field>
          {matches ? <div className="pr-match is-ok">Passwords match</div> : null}

          {mfaRequired ? (
            <Field label="Authenticator code" hint="Your account uses two-step verification. Enter the 6-digit code from your app.">
              {({ id, describedBy }) => (
                <Input
                  id={id}
                  aria-describedby={describedBy}
                  inputMode="numeric"
                  pattern="[0-9]*"
                  autoComplete="one-time-code"
                  value={mfaCode}
                  onChange={(e) => setMfaCode(e.target.value.replace(/\s+/g, ""))}
                  maxLength={8}
                  required
                />
              )}
            </Field>
          ) : null}

          {error ? <Alert tone="coral" title="Could not update password">{error}</Alert> : null}

          <div className="pr-actions">
            <Button type="submit" variant="primary" block disabled={!canSubmit}>
              {busy ? "Updating…" : "Update password"}
            </Button>
            <Link href="/login" className="bos-btn bos-btn-ghost bos-btn-block">
              Cancel
            </Link>
          </div>
          <p className="pr-hint">After updating, every device is signed out and you sign in again with the new password.</p>
        </form>
      ) : null}

      {phase === "done" ? (
        <>
          <div className="pr-head">
            <PrOrb tone="emerald" icon="check" />
            <h2>Password updated</h2>
            <p>Your account is secured. All previous sessions were signed out. Sign in with your new password.</p>
          </div>
          <div className="pr-actions">
            <Link href="/login?reset=1" className="bos-btn bos-btn-primary bos-btn-block">
              Continue to sign in
            </Link>
          </div>
        </>
      ) : null}
    </PasswordResetShell>
  );
}
