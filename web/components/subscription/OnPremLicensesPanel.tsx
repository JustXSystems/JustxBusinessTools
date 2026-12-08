"use client";

import { useCallback, useEffect, useState, type FormEvent } from "react";
import { useAuth } from "@/components/auth/AuthProvider";
import { useToast } from "@/components/common/ToastProvider";
import { useSubscription } from "@/hooks/useSubscription";
import { api } from "@/lib/api";
import { canManageBilling } from "@/lib/auth-access";
import { DEFAULT_COMMERCE_POLICY } from "@/lib/types/subscription";

type CustomerLicense = {
  id: number;
  product: "ims" | "bos" | "suite";
  label: string | null;
  businessName: string | null;
  licenseKeyPrefix: string;
  status: string;
  effectiveStatus: string;
  validUntil: string;
  maxUsers: number;
  maxBranches: number;
  graceHours: number;
  boundInstallationId: string | null;
  boundHostname: string | null;
  lastVerifiedAt: string | null;
  lastAppVersion: string | null;
  lastActiveUsers: number | null;
};

type PublicKeyInfo = { kid: string; publicKeyPem: string } | null;

export function OnPremLicensesPanel({
  annualDurationDays,
}: {
  /** Override from parent; otherwise read from subscription commerce policy. */
  annualDurationDays?: number;
} = {}) {
  const { user } = useAuth();
  const { showToast } = useToast();
  const { subscription } = useSubscription();
  const extendDays =
    annualDurationDays ??
    subscription?.commercePolicy?.annualDurationDays ??
    DEFAULT_COMMERCE_POLICY.annualDurationDays;
  const [licenses, setLicenses] = useState<CustomerLicense[]>([]);
  const [publicKey, setPublicKey] = useState<PublicKeyInfo>(null);
  const [loaded, setLoaded] = useState(false);

  const [requestingId, setRequestingId] = useState<number | null>(null);
  const [requestType, setRequestType] = useState<"renewal" | "upgrade" | "rebind">("renewal");
  const [desiredProduct, setDesiredProduct] = useState<"ims" | "bos" | "suite">("suite");
  const [desiredSeats, setDesiredSeats] = useState("");
  const [desiredBranches, setDesiredBranches] = useState("");
  const [note, setNote] = useState("");
  const [submitting, setSubmitting] = useState(false);
  const [loadError, setLoadError] = useState<string | null>(null);

  const canManage = canManageBilling(user);

  const load = useCallback(async () => {
    try {
      const data = await api<{ licenses: CustomerLicense[]; publicKey: PublicKeyInfo }>("/subscription/onprem-licenses");
      setLicenses(data.licenses ?? []);
      setPublicKey(data.publicKey ?? null);
      setLoadError(null);
    } catch (err) {
      setLicenses([]);
      setLoadError(err instanceof Error ? err.message : "Could not load On-Premise licenses");
    } finally {
      setLoaded(true);
    }
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  const submitRequest = async (e: FormEvent, licenseId: number) => {
    e.preventDefault();
    setSubmitting(true);
    try {
      const payload: Record<string, unknown> = {
        requestType,
        note: note.trim() || null,
      };
      if (requestType === "renewal") {
        payload.extendDays = extendDays;
      } else if (requestType === "upgrade") {
        payload.desiredProduct = desiredProduct;
        if (desiredSeats.trim()) payload.desiredMaxUsers = Number(desiredSeats);
        if (desiredBranches.trim()) payload.desiredMaxBranches = Number(desiredBranches);
      }
      const res = await api<{ message: string }>(`/subscription/onprem-licenses/${licenseId}/request`, {
        method: "POST",
        body: JSON.stringify(payload),
      });
      showToast(res.message || "Request submitted.");
      setRequestingId(null);
      setNote("");
      setDesiredSeats("");
      setDesiredBranches("");
    } catch (err) {
      showToast(err instanceof Error ? err.message : "Could not submit request");
    } finally {
      setSubmitting(false);
    }
  };

  const copyPublicKey = async () => {
    if (!publicKey?.publicKeyPem) return;
    try {
      await navigator.clipboard.writeText(publicKey.publicKeyPem);
      showToast("Ed25519 public key copied to clipboard.");
    } catch {
      showToast("Copy failed — select manually.");
    }
  };

  if (!loaded) return null;
  if (licenses.length === 0 && !loadError) return null;

  return (
    <section
      id="onprem-licenses"
      className="card"
      style={{
        marginTop: 24,
        padding: 20,
        display: "grid",
        gap: 16,
      }}
    >
      <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", flexWrap: "wrap", gap: 10 }}>
        <div>
          <h2 style={{ margin: 0, fontSize: 18 }}>On-Premise ERP Server Licenses</h2>
          <p className="muted" style={{ margin: "4px 0 0", fontSize: 13 }}>
            Self-hosted IMS, BOS, and Suite appliances verified online against your Justxsystems account.
          </p>
        </div>
        {publicKey ? (
          <button type="button" className="btn btn-secondary btn-sm" onClick={() => void copyPublicKey()}>
            Copy Ed25519 Public Key ({publicKey.kid})
          </button>
        ) : null}
      </div>

      {loadError ? (
        <div className="alert" style={{ display: "flex", justifyContent: "space-between", gap: 12, alignItems: "center" }}>
          <span>{loadError}</span>
          <button type="button" className="btn btn-secondary btn-sm" onClick={() => void load()}>
            Retry
          </button>
        </div>
      ) : null}

      <div style={{ display: "grid", gap: 12 }}>
        {licenses.map((lic) => {
          const daysLeft = Math.ceil((new Date(lic.validUntil).getTime() - Date.now()) / 86_400_000);
          const expiringSoon = lic.effectiveStatus === "active" && daysLeft <= 30;
          const isOpen = requestingId === lic.id;

          return (
            <article
              key={lic.id}
              style={{
                border: "1px solid var(--border, #e2e8f0)",
                borderRadius: 10,
                padding: 14,
                display: "grid",
                gap: 10,
              }}
            >
              <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", flexWrap: "wrap", gap: 8 }}>
                <div style={{ display: "flex", alignItems: "center", gap: 8, flexWrap: "wrap" }}>
                  <strong>{lic.label || lic.businessName || `On-Premise Server #${lic.id}`}</strong>
                  <span className="badge">{lic.product.toUpperCase()}</span>
                  <span
                    className="badge"
                    style={{
                      background:
                        lic.effectiveStatus === "active"
                          ? expiringSoon
                            ? "#fef3c7"
                            : "#dcfce7"
                          : "#fee2e2",
                      color:
                        lic.effectiveStatus === "active"
                          ? expiringSoon
                            ? "#92400e"
                            : "#166534"
                          : "#991b1b",
                    }}
                  >
                    {lic.effectiveStatus}
                    {expiringSoon ? ` (${Math.max(0, daysLeft)}d left)` : ""}
                  </span>
                </div>
                {canManage ? (
                  <button
                    type="button"
                    className="btn btn-secondary btn-sm"
                    onClick={() => {
                      setRequestingId(isOpen ? null : lic.id);
                      setDesiredProduct(lic.product);
                    }}
                  >
                    {isOpen ? "Close" : "Renew / Upgrade / Re-bind"}
                  </button>
                ) : null}
              </div>

              <div style={{ fontSize: 13, display: "flex", flexWrap: "wrap", gap: 16 }}>
                <span>
                  Key: <code>{lic.licenseKeyPrefix}…</code>
                </span>
                <span>
                  Valid until: <strong>{lic.validUntil.slice(0, 10)}</strong>
                </span>
                <span>
                  Seats: <strong>{lic.lastActiveUsers ?? 0} / {lic.maxUsers}</strong>
                </span>
                <span>
                  Branches: <strong>{lic.maxBranches}</strong>
                </span>
                <span>
                  Server: <strong>{lic.boundHostname || (lic.boundInstallationId ? "Bound" : "Not activated yet")}</strong>
                </span>
                {lic.lastVerifiedAt ? (
                  <span className="muted">Last check: {new Date(lic.lastVerifiedAt).toLocaleString()}</span>
                ) : null}
              </div>

              {isOpen ? (
                <form
                  onSubmit={(e) => void submitRequest(e, lic.id)}
                  style={{
                    borderTop: "1px solid var(--border, #e2e8f0)",
                    paddingTop: 12,
                    display: "grid",
                    gap: 10,
                  }}
                >
                  <div style={{ display: "flex", gap: 10, flexWrap: "wrap", alignItems: "flex-end" }}>
                    <label style={{ display: "grid", gap: 4, fontSize: 12 }}>
                      <span>Request Type</span>
                      <select
                        className="input"
                        value={requestType}
                        onChange={(e) => setRequestType(e.target.value as "renewal" | "upgrade" | "rebind")}
                      >
                        <option value="renewal">Renew License (+1 Year)</option>
                        <option value="upgrade">Upgrade SKU / Seats / Branches</option>
                        <option value="rebind">Reset Server Hardware Binding (Migration)</option>
                      </select>
                    </label>

                    {requestType === "upgrade" ? (
                      <>
                        <label style={{ display: "grid", gap: 4, fontSize: 12 }}>
                          <span>Target Product</span>
                          <select
                            className="input"
                            value={desiredProduct}
                            onChange={(e) => setDesiredProduct(e.target.value as "ims" | "bos" | "suite")}
                          >
                            <option value="ims">IMS Only</option>
                            <option value="bos">BOS Only</option>
                            <option value="suite">IMS + BOS Suite (Zero-Rebuild)</option>
                          </select>
                        </label>
                        <label style={{ display: "grid", gap: 4, fontSize: 12 }}>
                          <span>Seats</span>
                          <input
                            className="input"
                            type="number"
                            min={1}
                            placeholder={String(lic.maxUsers)}
                            value={desiredSeats}
                            onChange={(e) => setDesiredSeats(e.target.value)}
                            style={{ width: 90 }}
                          />
                        </label>
                        <label style={{ display: "grid", gap: 4, fontSize: 12 }}>
                          <span>Branches</span>
                          <input
                            className="input"
                            type="number"
                            min={1}
                            placeholder={String(lic.maxBranches)}
                            value={desiredBranches}
                            onChange={(e) => setDesiredBranches(e.target.value)}
                            style={{ width: 90 }}
                          />
                        </label>
                      </>
                    ) : null}

                    <label style={{ display: "grid", gap: 4, fontSize: 12, flex: "1 1 200px" }}>
                      <span>Note (optional)</span>
                      <input
                        className="input"
                        value={note}
                        onChange={(e) => setNote(e.target.value)}
                        placeholder="e.g. Upgrading to IMS+BOS Suite for Pune branch"
                      />
                    </label>

                    <button type="submit" className="btn btn-primary btn-sm" disabled={submitting}>
                      {submitting ? "Submitting…" : "Submit Request"}
                    </button>
                  </div>
                </form>
              ) : null}
            </article>
          );
        })}
      </div>
    </section>
  );
}
