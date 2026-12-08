"use client";

import { useCallback, useEffect, useState } from "react";
import { api } from "@/lib/api";
import { useAuth } from "@/components/auth/AuthProvider";
import { CollapsibleSection } from "@/components/common/CollapsibleSection";

/** TOTP MFA setup for signed-in users (Owner/Admin recommended). */
export function MfaSettingsPanel() {
  const { user } = useAuth();
  const [enabled, setEnabled] = useState(false);
  const [secret, setSecret] = useState("");
  const [otpauthUrl, setOtpauthUrl] = useState("");
  const [qrDataUrl, setQrDataUrl] = useState("");
  const [code, setCode] = useState("");
  const [message, setMessage] = useState("");
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);

  const refresh = useCallback(async () => {
    try {
      const data = await api<{ enabled: boolean }>("/auth/mfa/status");
      setEnabled(Boolean(data.enabled));
    } catch {
      /* MFA optional */
    }
  }, []);

  useEffect(() => {
    if (user) void refresh();
  }, [user, refresh]);

  useEffect(() => {
    if (!otpauthUrl) {
      setQrDataUrl("");
      return;
    }
    let cancelled = false;
    void import("qrcode")
      .then((QRCode) =>
        QRCode.toDataURL(otpauthUrl, { margin: 1, width: 180, errorCorrectionLevel: "M" }),
      )
      .then((url) => {
        if (!cancelled) setQrDataUrl(url);
      })
      .catch(() => {
        if (!cancelled) setQrDataUrl("");
      });
    return () => {
      cancelled = true;
    };
  }, [otpauthUrl]);

  if (!user) return null;

  async function startSetup() {
    setError("");
    setMessage("");
    setBusy(true);
    try {
      const data = await api<{ secret: string; otpauthUrl: string }>("/auth/mfa/setup", {
        method: "POST",
        body: "{}",
      });
      setSecret(data.secret);
      setOtpauthUrl(data.otpauthUrl);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Setup failed");
    } finally {
      setBusy(false);
    }
  }

  async function confirmSetup() {
    setError("");
    setBusy(true);
    try {
      await api("/auth/mfa/confirm", {
        method: "POST",
        body: JSON.stringify({ code }),
      });
      setSecret("");
      setOtpauthUrl("");
      setQrDataUrl("");
      setCode("");
      setMessage("Authenticator enabled.");
      await refresh();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Invalid code");
    } finally {
      setBusy(false);
    }
  }

  async function disable() {
    setError("");
    setBusy(true);
    try {
      await api("/auth/mfa/disable", {
        method: "POST",
        body: JSON.stringify({ code }),
      });
      setCode("");
      setMessage("Authenticator disabled.");
      await refresh();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not disable");
    } finally {
      setBusy(false);
    }
  }

  return (
    <CollapsibleSection
      className="profile-page-section"
      title="Security · Authenticator (MFA)"
      hint="Two-factor sign-in for your account"
      badge={enabled ? "On" : "Off"}
      badgeTone={enabled ? "accent" : "default"}
    >
      <p className="section-note">
        {enabled
          ? "Two-factor authentication is on for this account."
          : "Add an authenticator app (Google Authenticator, 1Password, etc.) for Owner/Admin sign-in."}
      </p>
      {message ? <p className="muted">{message}</p> : null}
      {error ? <p className="field-error">{error}</p> : null}
      {!enabled && !secret ? (
        <button type="button" className="btn btn-primary" disabled={busy} onClick={() => void startSetup()}>
          Set up authenticator
        </button>
      ) : null}
      {secret ? (
        <div className="stack" style={{ gap: "0.75rem" }}>
          {qrDataUrl ? (
            <div>
              <p className="muted" style={{ marginBottom: 8 }}>
                Scan this QR with your authenticator app:
              </p>
              {/* eslint-disable-next-line @next/next/no-img-element */}
              <img
                src={qrDataUrl}
                alt="Authenticator setup QR code"
                width={180}
                height={180}
                style={{ borderRadius: 8, background: "#fff", padding: 8 }}
              />
            </div>
          ) : null}
          <p className="muted">
            Or enter secret manually: <code>{secret}</code>
          </p>
          <label className="field">
            <span className="label">Confirm with 6-digit code</span>
            <input value={code} onChange={(e) => setCode(e.target.value)} inputMode="numeric" />
          </label>
          <button type="button" className="btn btn-primary" disabled={busy} onClick={() => void confirmSetup()}>
            Enable MFA
          </button>
        </div>
      ) : null}
      {enabled ? (
        <div className="stack" style={{ gap: "0.75rem", marginTop: "0.75rem" }}>
          <label className="field">
            <span className="label">Code to disable</span>
            <input value={code} onChange={(e) => setCode(e.target.value)} inputMode="numeric" />
          </label>
          <button type="button" className="btn" disabled={busy} onClick={() => void disable()}>
            Disable MFA
          </button>
        </div>
      ) : null}
    </CollapsibleSection>
  );
}
