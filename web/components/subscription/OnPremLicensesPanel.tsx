"use client";

import { useCallback, useEffect, useState, type FormEvent } from "react";
import { useAuth } from "@/components/auth/AuthProvider";
import { useToast } from "@/components/common/ToastProvider";
import { useSubscription } from "@/hooks/useSubscription";
import { api } from "@/lib/api";
import { canManageBilling } from "@/lib/auth-access";
import { DEFAULT_COMMERCE_POLICY } from "@/lib/types/subscription";

type HybridOutboxSummary = {
  pending: number;
  sent: number;
  failed: number;
  dead: number;
  recentProblems: Array<{
    id: string;
    entityType: string;
    entityId: string;
    op: string;
    status: string;
    attemptCount: number;
    lastError: string | null;
    updatedAt: string;
  }>;
};

type HybridSyncStatus = {
  enabled: boolean;
  entities: string[];
  lastPullAt: string | null;
  lastPushAt: string | null;
  installationId: string | null;
  outbox?: HybridOutboxSummary | null;
  note?: string;
};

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
  hybridSync?: HybridSyncStatus;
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
  const [hybridBusyId, setHybridBusyId] = useState<number | null>(null);
  const [hybridDetailId, setHybridDetailId] = useState<number | null>(null);
  const [hybridDetail, setHybridDetail] = useState<HybridSyncStatus | null>(null);
  const [hybridDetailBusy, setHybridDetailBusy] = useState(false);
  const [loadError, setLoadError] = useState<string | null>(null);

  const canManage = canManageBilling(user);

  const loadHybridDetail = async (lic: CustomerLicense) => {
    if (hybridDetailId === lic.id && hybridDetail) {
      setHybridDetailId(null);
      setHybridDetail(null);
      return;
    }
    setHybridDetailBusy(true);
    setHybridDetailId(lic.id);
    try {
      const res = await api<{ hybridSync: HybridSyncStatus }>(`/subscription/onprem-licenses/${lic.id}/hybrid-sync`);
      setHybridDetail(res.hybridSync);
    } catch (err) {
      setHybridDetail(null);
      showToast(err instanceof Error ? err.message : "Could not load Hybrid status");
    } finally {
      setHybridDetailBusy(false);
    }
  };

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

  const toggleHybridSync = async (lic: CustomerLicense, enabled: boolean) => {
    if (!lic.boundInstallationId) {
      showToast("Activate this license on an On-Premise server first");
      return;
    }
    setHybridBusyId(lic.id);
    try {
      const res = await api<{ message?: string; hybridSync: HybridSyncStatus }>(
        `/subscription/onprem-licenses/${lic.id}/hybrid-sync`,
        {
          method: "PUT",
          body: JSON.stringify({
            enabled,
            entities: [
              "parties",
              "items",
              "quotations",
              "sales_orders",
              "invoices",
              "purchase_orders",
              "boms",
            ],
          }),
        },
      );
      setLicenses((prev) =>
        prev.map((row) => (row.id === lic.id ? { ...row, hybridSync: res.hybridSync } : row)),
      );
      showToast(res.message || (enabled ? "Hybrid sync enabled" : "Hybrid sync paused"));
    } catch (err) {
      showToast(err instanceof Error ? err.message : "Could not update Hybrid sync");
    } finally {
      setHybridBusyId(null);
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
          <h2 style={{ margin: 0, fontSize: 18 }}>Your On-Premise server licenses</h2>
          <p className="muted" style={{ margin: "4px 0 0", fontSize: 13 }}>
            Servers that run IMS, BOS, or Suite on your network. Each license checks in online with this Justxsystems
            account.
          </p>
        </div>
        {publicKey ? (
          <button type="button" className="btn btn-secondary btn-sm" onClick={() => void copyPublicKey()}>
            Copy license public key ({publicKey.kid})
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

              {lic.boundInstallationId ? (
                <div
                  style={{
                    display: "flex",
                    flexWrap: "wrap",
                    gap: 10,
                    alignItems: "center",
                    fontSize: 13,
                    padding: "8px 10px",
                    borderRadius: 8,
                    background: "var(--surface-2, #f8fafc)",
                  }}
                >
                  <strong>Hybrid sync</strong>
                  <span className="muted">
                    Parties, items, and draft open docs (quote/SO/invoice/PO/BOM) with this cloud profile
                  </span>
                  <span
                    className="badge"
                    style={{
                      background: lic.hybridSync?.enabled ? "#dcfce7" : "#e2e8f0",
                      color: lic.hybridSync?.enabled ? "#166534" : "#475569",
                    }}
                  >
                    {lic.hybridSync?.enabled ? "On" : "Off"}
                  </span>
                  {lic.hybridSync?.lastPushAt ? (
                    <span className="muted">Last push {new Date(lic.hybridSync.lastPushAt).toLocaleString()}</span>
                  ) : null}
                  {lic.hybridSync?.lastPullAt ? (
                    <span className="muted">Last pull {new Date(lic.hybridSync.lastPullAt).toLocaleString()}</span>
                  ) : null}
                  <button
                    type="button"
                    className="btn btn-sm btn-ghost"
                    disabled={hybridDetailBusy && hybridDetailId === lic.id}
                    onClick={() => void loadHybridDetail(lic)}
                  >
                    {hybridDetailBusy && hybridDetailId === lic.id
                      ? "Loading…"
                      : hybridDetailId === lic.id && hybridDetail
                        ? "Hide status"
                        : "Sync status"}
                  </button>
                  {canManage ? (
                    <button
                      type="button"
                      className={`btn btn-sm ${lic.hybridSync?.enabled ? "btn-ghost" : "btn-secondary"}`}
                      disabled={hybridBusyId === lic.id}
                      onClick={() => void toggleHybridSync(lic, !lic.hybridSync?.enabled)}
                    >
                      {hybridBusyId === lic.id
                        ? "Saving…"
                        : lic.hybridSync?.enabled
                          ? "Pause sync"
                          : "Enable sync"}
                    </button>
                  ) : null}
                </div>
              ) : null}

              {hybridDetailId === lic.id && hybridDetail ? (
                <div
                  style={{
                    display: "grid",
                    gap: 8,
                    fontSize: 13,
                    padding: "10px 12px",
                    borderRadius: 8,
                    background: "var(--surface-2, #f8fafc)",
                    border: "1px solid var(--border, #e2e8f0)",
                  }}
                >
                  <div>
                    <strong>Entities:</strong>{" "}
                    <span className="muted">{(hybridDetail.entities || []).join(", ") || "—"}</span>
                  </div>
                  <div className="muted">
                    Last push {hybridDetail.lastPushAt ? new Date(hybridDetail.lastPushAt).toLocaleString() : "—"}
                    {" · "}
                    Last pull {hybridDetail.lastPullAt ? new Date(hybridDetail.lastPullAt).toLocaleString() : "—"}
                  </div>
                  {hybridDetail.outbox ? (
                    <div style={{ display: "flex", flexWrap: "wrap", gap: 8 }}>
                      <span className="badge">Pending {hybridDetail.outbox.pending}</span>
                      <span className="badge">Sent {hybridDetail.outbox.sent}</span>
                      <span className="badge">Failed {hybridDetail.outbox.failed}</span>
                      <span className="badge">Dead {hybridDetail.outbox.dead}</span>
                    </div>
                  ) : (
                    <span className="muted">Cloud outbox table not available on this database yet.</span>
                  )}
                  {hybridDetail.outbox?.recentProblems?.length ? (
                    <div style={{ display: "grid", gap: 6 }}>
                      <strong>Recent failed / dead</strong>
                      {hybridDetail.outbox.recentProblems.slice(0, 5).map((row) => (
                        <div key={row.id} className="muted">
                          {row.status}: {row.entityType}/{row.op} — {row.lastError || "no detail"}
                        </div>
                      ))}
                    </div>
                  ) : null}
                  {hybridDetail.note ? <p className="muted" style={{ margin: 0 }}>{hybridDetail.note}</p> : null}
                </div>
              ) : null}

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
