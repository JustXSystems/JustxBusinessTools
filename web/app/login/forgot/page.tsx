"use client";

import Link from "next/link";
import { useCallback, useEffect, useRef, useState } from "react";
import { Alert, BosIcon, Button, Field, Input } from "@/components/bos";
import { PasswordResetShell, PrOrb } from "@/components/auth/PasswordResetShell";
import { apiUrl } from "@/lib/api-base";
import { isOnPremDeployment } from "@/lib/deployment-mode";

type Options = { emailEnabled: boolean; ssoOnly: boolean };
type View = "loading" | "form" | "sent" | "manual" | "unavailable";

const RESEND_SECONDS = 60;
const CLI_BASE = "docker compose exec api npm run onprem:reset-password";

export default function ForgotPasswordPage() {
  const onPrem = isOnPremDeployment();
  const [view, setView] = useState<View>("loading");
  const [options, setOptions] = useState<Options>({ emailEnabled: false, ssoOnly: false });
  const [email, setEmail] = useState("");
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const [cooldown, setCooldown] = useState(0);
  const [copied, setCopied] = useState(false);
  const timer = useRef<ReturnType<typeof setInterval> | null>(null);

  useEffect(() => {
    const qs = new URLSearchParams(window.location.search);
    const prefill = qs.get("email");
    if (prefill) setEmail(prefill.slice(0, 190));
    if (!onPrem) {
      setView("unavailable");
      return;
    }
    let alive = true;
    fetch(apiUrl("/api/auth/password-reset/options"), { credentials: "include" })
      .then((r) => (r.ok ? (r.json() as Promise<Options>) : Promise.reject(new Error("options"))))
      .then((o) => {
        if (!alive) return;
        setOptions(o);
        setView(o.emailEnabled ? "form" : "manual");
      })
      .catch(() => {
        if (alive) setView("manual");
      });
    return () => {
      alive = false;
    };
  }, [onPrem]);

  const startCooldown = useCallback(() => {
    if (timer.current) clearInterval(timer.current);
    setCooldown(RESEND_SECONDS);
    timer.current = setInterval(() => {
      setCooldown((s) => {
        if (s <= 1) {
          if (timer.current) clearInterval(timer.current);
          return 0;
        }
        return s - 1;
      });
    }, 1000);
  }, []);
  useEffect(() => () => {
    if (timer.current) clearInterval(timer.current);
  }, []);

  async function submit(e?: React.FormEvent) {
    e?.preventDefault();
    const value = email.trim();
    if (!value || busy) return;
    setError("");
    setBusy(true);
    try {
      const res = await fetch(apiUrl("/api/auth/password-reset/request"), {
        method: "POST",
        credentials: "include",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ email: value }),
      });
      const data = (await res.json().catch(() => ({}))) as { error?: string };
      if (res.status === 202) {
        setView("sent");
        startCooldown();
        return;
      }
      setError(
        res.status === 429
          ? "Too many attempts. Please wait a few minutes and try again."
          : data.error || "We could not start the reset. Please try again.",
      );
    } catch {
      setError("Cannot reach the server. Check your connection and try again.");
    } finally {
      setBusy(false);
    }
  }

  const cliCommand = `${CLI_BASE} -- --email ${email.trim() || "you@company.com"}`;
  async function copyCommand() {
    try {
      await navigator.clipboard.writeText(cliCommand);
      setCopied(true);
      setTimeout(() => setCopied(false), 2000);
    } catch {
      setCopied(false);
    }
  }

  const steps = ["Your email", "Check inbox", "New password"];
  const backToSignIn = (
    <Link href="/login" className="bos-btn bos-btn-ghost bos-btn-block">
      Back to sign in
    </Link>
  );

  return (
    <PasswordResetShell
      title="Reset password"
      steps={steps}
      activeStep={view === "sent" ? 1 : 0}
    >
      {view === "loading" ? (
        <div className="pr-head">
          <PrOrb icon="lock" spin />
          <p>Preparing secure recovery…</p>
        </div>
      ) : null}

      {view === "unavailable" ? (
        <>
          <div className="pr-head">
            <PrOrb tone="amber" icon="alert" />
            <h2>Recovery happens in your account portal</h2>
            <p>Self-service reset is available on On-Premise ERP installs. Contact your administrator for help.</p>
          </div>
          <div className="pr-actions">{backToSignIn}</div>
        </>
      ) : null}

      {view === "form" ? (
        <form className="pr-form" onSubmit={submit} noValidate>
          <div className="pr-head">
            <PrOrb icon="lock" />
            <h2>Forgot your password?</h2>
            <p>Enter your work email. If it matches an account, we will send a secure link to choose a new password.</p>
          </div>
          <Field label="Work email">
            {({ id, describedBy, invalid }) => (
              <Input
                id={id}
                aria-describedby={describedBy}
                aria-invalid={invalid || undefined}
                type="email"
                inputMode="email"
                autoComplete="email"
                autoCapitalize="none"
                spellCheck={false}
                value={email}
                onChange={(e) => setEmail(e.target.value)}
                placeholder="you@company.com"
                required
                autoFocus
              />
            )}
          </Field>
          {error ? <Alert tone="coral" title="Could not send link">{error}</Alert> : null}
          <div className="pr-actions">
            <Button type="submit" variant="primary" block disabled={busy || !email.trim()}>
              {busy ? "Sending…" : "Email me a reset link"}
            </Button>
            {backToSignIn}
          </div>
          {options.ssoOnly ? (
            <p className="pr-hint">Your organization uses single sign-on. Only break-glass local admins can reset here.</p>
          ) : null}
        </form>
      ) : null}

      {view === "sent" ? (
        <>
          <div className="pr-head">
            <PrOrb tone="emerald" icon="check" />
            <h2>Check your inbox</h2>
            <p>If an account exists for the address below, a secure link is on its way. It expires in 30 minutes and works once.</p>
          </div>
          <span className="pr-identity">
            <BosIcon name="user" /> {email.trim()}
          </span>
          <ul className="pr-list">
            <li>Open the email titled &ldquo;Reset your password&rdquo;. Check spam if it does not arrive within a minute.</li>
            <li>Choose a new password. You will be signed out everywhere, then sign in again.</li>
          </ul>
          <div className="pr-actions">
            <Button variant="secondary" block disabled={cooldown > 0 || busy} onClick={() => void submit()}>
              {cooldown > 0 ? `Resend available in ${cooldown}s` : busy ? "Sending…" : "Resend the email"}
            </Button>
            <Button
              variant="ghost"
              block
              onClick={() => {
                setView("form");
                setError("");
              }}
            >
              Use a different email
            </Button>
            {backToSignIn}
          </div>
          {error ? <Alert tone="coral" title="Could not resend">{error}</Alert> : null}
        </>
      ) : null}

      {view === "manual" ? (
        <>
          <div className="pr-head">
            <PrOrb tone="amber" icon="settings" />
            <h2>Ask your administrator</h2>
            <p>Email delivery is not set up on this server, so we cannot send a link automatically. Pick whichever applies:</p>
          </div>
          <ul className="pr-list">
            <li>
              <b>Have an admin?</b> An Owner or Admin opens <b>Admin Console &rarr; Users &amp; Branches</b> and chooses{" "}
              <b>Reset password</b> to get a one-time link for you.
            </li>
            <li>
              <b>You manage this server?</b> Run this on the host to print a 30-minute link:
            </li>
          </ul>
          <div className="pr-code">
            <code>{cliCommand}</code>
            <Button size="sm" variant="secondary" onClick={() => void copyCommand()}>
              {copied ? "Copied" : "Copy"}
            </Button>
          </div>
          <Field label="Your email (fills the command)">
            {({ id }) => (
              <Input
                id={id}
                type="email"
                inputMode="email"
                autoComplete="email"
                autoCapitalize="none"
                spellCheck={false}
                value={email}
                onChange={(e) => setEmail(e.target.value)}
                placeholder="you@company.com"
              />
            )}
          </Field>
          <p className="pr-hint">Tip: configure Email in the Admin Console so people can recover access themselves.</p>
          <div className="pr-actions">{backToSignIn}</div>
        </>
      ) : null}
    </PasswordResetShell>
  );
}
