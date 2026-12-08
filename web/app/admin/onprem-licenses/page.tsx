"use client";

import Link from "next/link";
import { useCallback, useEffect, useRef, useState, type FormEvent } from "react";
import { api } from "@/lib/api";
import { AdminBusinessProfileSelect } from "@/components/admin/AdminBusinessProfileSelect";
import {
  Alert,
  Badge,
  Button,
  Card,
  Dialog,
  EmptyState,
  Field,
  FormGrid,
  Grid,
  Input,
  KpiCard,
  Select,
  useToast,
  type BosBadgeTone,
} from "@/components/bos";
import { DEFAULT_ONPREM_PRICING, type OnPremPricing } from "@/lib/types/subscription";

type OnPremProduct = "ims" | "bos" | "suite";

type LicenseRow = {
  id: number;
  organizationId: number;
  organizationName: string | null;
  businessProfileId: number;
  businessName: string | null;
  gstin: string | null;
  product: OnPremProduct;
  label: string | null;
  licenseKeyPrefix: string;
  status: "active" | "suspended" | "revoked";
  effectiveStatus: "active" | "suspended" | "revoked" | "expired";
  validFrom: string;
  validUntil: string;
  maxUsers: number;
  maxBranches: number;
  graceHours: number;
  leaseTtlHours: number;
  boundInstallationId: string | null;
  boundHostname: string | null;
  boundAt: string | null;
  lastVerifiedAt: string | null;
  lastAppVersion: string | null;
  lastActiveUsers: number | null;
  lastIp: string | null;
  createdAt: string;
};

type AuditRow = {
  id: number;
  eventType: string;
  outcome: string;
  reasonCode: string | null;
  installationId: string | null;
  activeUsers: number | null;
  appVersion: string | null;
  ip: string | null;
  createdAt: string;
};

type ProfileOption = {
  id: number;
  businessName: string;
  organizationName?: string | null;
  gstin?: string | null;
  approvalStatus?: string;
  archivedAt?: string | null;
};

type AdminInstallSession = {
  id: number;
  tokenPrefix: string;
  organizationId: number;
  organizationName: string | null;
  businessProfileId: number;
  businessName: string | null;
  product: OnPremProduct;
  status: string;
  currentStage: string | null;
  progressPct: number;
  targetOs: string | null;
  targetArch: string | null;
  targetHostname: string | null;
  installedUrl: string | null;
  lastError: string | null;
  createdAt: string;
  updatedAt: string;
};

type ReleaseManifestMeta = {
  appVersion: string;
  bundleSha256: string;
  engineSha256: string | null;
  apiImage: string;
  webImage: string;
};

function installTone(s: string): BosBadgeTone {
  if (s === "completed") return "emerald";
  if (s === "failed" || s === "revoked") return "coral";
  if (s === "installing" || s === "downloading") return "blue";
  return "neutral";
}

const PRODUCT_LABEL: Record<OnPremProduct, string> = {
  ims: "IMS Only",
  bos: "BOS Only",
  suite: "IMS + BOS Suite",
};

function statusTone(s: LicenseRow["effectiveStatus"]): BosBadgeTone {
  if (s === "active") return "emerald";
  if (s === "suspended") return "amber";
  if (s === "revoked" || s === "expired") return "coral";
  return "neutral";
}

function defaultExpiryDate(): string {
  const d = new Date();
  d.setFullYear(d.getFullYear() + 1);
  return d.toISOString().slice(0, 10);
}

function fmtDate(iso: string | null): string {
  if (!iso) return "—";
  try {
    return new Date(iso).toLocaleString();
  } catch {
    return iso;
  }
}

export default function AdminOnPremLicensesPage() {
  const toast = useToast();
  const notify = useCallback(
    (title: string, kind: "success" | "error" = "success") => {
      toast.show({ tone: kind === "error" ? "coral" : "emerald", title });
    },
    [toast],
  );
  const [licenses, setLicenses] = useState<LicenseRow[]>([]);
  const [profiles, setProfiles] = useState<ProfileOption[]>([]);
  const [publicKey, setPublicKey] = useState<{ kid: string; publicKeyPem: string } | null>(null);
  const [installSessions, setInstallSessions] = useState<AdminInstallSession[]>([]);
  const [releaseMeta, setReleaseMeta] = useState<ReleaseManifestMeta | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");

  // Issue dialog state
  const [issueOpen, setIssueOpen] = useState(false);
  const [profileId, setProfileId] = useState<number | null>(null);
  const [product, setProduct] = useState<OnPremProduct>("ims");
  const [validUntil, setValidUntil] = useState(defaultExpiryDate());
  const [maxUsers, setMaxUsers] = useState(String(DEFAULT_ONPREM_PRICING.ims.includedUsers));
  const [maxBranches, setMaxBranches] = useState(String(DEFAULT_ONPREM_PRICING.ims.includedBranches));
  const [graceHours, setGraceHours] = useState("24");
  const [leaseTtlHours, setLeaseTtlHours] = useState("4");
  const [label, setLabel] = useState("");
  const [submitting, setSubmitting] = useState(false);
  const [issuedKey, setIssuedKey] = useState<{ key: string; license: LicenseRow } | null>(null);
  const [listPricing, setListPricing] = useState<OnPremPricing>(DEFAULT_ONPREM_PRICING);
  const seatsSeededRef = useRef(false);

  // Detail / Edit / Audit dialog
  const [selected, setSelected] = useState<{ license: LicenseRow; audit: AuditRow[] } | null>(null);
  const [editValidUntil, setEditValidUntil] = useState("");
  const [editMaxUsers, setEditMaxUsers] = useState("");
  const [editMaxBranches, setEditMaxBranches] = useState("");
  const [editGraceHours, setEditGraceHours] = useState("");
  const [editLabel, setEditLabel] = useState("");

  // Online Release Announcement (pushed to all On-Premise installations)
  const [relVersion, setRelVersion] = useState("");
  const [relSha, setRelSha] = useState("");
  const [relNotes, setRelNotes] = useState("");
  const [relNotesUrl, setRelNotesUrl] = useState("");
  const [relMandatory, setRelMandatory] = useState(false);
  const [relPublishedAt, setRelPublishedAt] = useState<string | null>(null);
  const [relSaving, setRelSaving] = useState(false);

  const applySkuDefaults = useCallback((pricing: OnPremPricing, next: OnPremProduct) => {
    const sku = pricing[next];
    setMaxUsers(String(sku.includedUsers));
    setMaxBranches(String(sku.includedBranches));
  }, []);

  const load = useCallback(async () => {
    setLoading(true);
    setError("");
    try {
      const [licRes, profRes, keyRes, instRes, relRes, priceRes] = await Promise.all([
        api<{ licenses: LicenseRow[] }>("/admin/onprem-licenses"),
        api<{ profiles: ProfileOption[] }>("/admin/profiles").catch(() => ({ profiles: [] })),
        api<{ kid: string; publicKeyPem: string }>("/admin/onprem-licenses/public-key").catch(() => null),
        api<{ sessions: AdminInstallSession[]; release: ReleaseManifestMeta }>("/admin/onprem-licenses/installations").catch(
          () => null,
        ),
        api<{
          release: {
            version: string;
            buildSha: string | null;
            publishedAt: string | null;
            releaseNotes: string | null;
            releaseNotesUrl: string | null;
            mandatory: boolean;
          } | null;
        }>("/admin/onprem-licenses/release").catch(() => null),
        api<{ pricing: OnPremPricing }>("/admin/subscriptions/onprem-pricing").catch(() => null),
      ]);
      setLicenses(licRes.licenses ?? []);
      setProfiles(
        (profRes.profiles ?? []).filter((p) => !p.archivedAt && (p.approvalStatus ?? "approved") === "approved"),
      );
      if (keyRes) setPublicKey(keyRes);
      if (instRes) {
        setInstallSessions(instRes.sessions ?? []);
        setReleaseMeta(instRes.release ?? null);
      }
      if (priceRes?.pricing) {
        setListPricing(priceRes.pricing);
        // Seed seats once from list prices; product onChange re-applies when switching SKU.
        // Avoid tying `load` to `product` so refreshing the table does not wipe seat edits.
        if (!seatsSeededRef.current) {
          applySkuDefaults(priceRes.pricing, product);
          seatsSeededRef.current = true;
        }
      }
      if (relRes?.release) {
        setRelVersion(relRes.release.version || "");
        setRelSha(relRes.release.buildSha || "");
        setRelNotes(relRes.release.releaseNotes || "");
        setRelNotesUrl(relRes.release.releaseNotesUrl || "");
        setRelMandatory(Boolean(relRes.release.mandatory));
        setRelPublishedAt(relRes.release.publishedAt || null);
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to load on-premise licenses");
    } finally {
      setLoading(false);
    }
    // product / listPricing intentionally omitted: product changes apply seats via the select onChange;
    // listPricing is updated inside this callback and must not retrigger a full reload.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [applySkuDefaults]);

  const handlePublishRelease = async (e: FormEvent) => {
    e.preventDefault();
    if (!relVersion.trim()) return;
    setRelSaving(true);
    try {
      const res = await api<{ release: { version: string; publishedAt: string | null } }>(
        "/admin/onprem-licenses/release",
        {
          method: "PUT",
          body: JSON.stringify({
            version: relVersion.trim(),
            buildSha: relSha.trim() || null,
            releaseNotes: relNotes.trim() || null,
            releaseNotesUrl: relNotesUrl.trim() || null,
            mandatory: relMandatory,
          }),
        },
      );
      setRelPublishedAt(res.release.publishedAt);
      notify(`Announced On-Premise release v${res.release.version} to all customer servers`);
    } catch (err) {
      notify(err instanceof Error ? err.message : "Failed to publish release", "error");
    } finally {
      setRelSaving(false);
    }
  };

  useEffect(() => {
    void load();
  }, [load]);

  const openDetail = async (id: number) => {
    try {
      const res = await api<{ license: LicenseRow; audit: AuditRow[] }>(`/admin/onprem-licenses/${id}`);
      setSelected(res);
      setEditValidUntil(res.license.validUntil.slice(0, 10));
      setEditMaxUsers(String(res.license.maxUsers));
      setEditMaxBranches(String(res.license.maxBranches));
      setEditGraceHours(String(res.license.graceHours));
      setEditLabel(res.license.label ?? "");
    } catch (err) {
      notify(err instanceof Error ? err.message : "Could not load license details", "error");
    }
  };

  const handleIssue = async (e: FormEvent) => {
    e.preventDefault();
    if (profileId == null) {
      notify("Select a Business Profile first", "error");
      return;
    }
    setSubmitting(true);
    try {
      const res = await api<{ license: LicenseRow; licenseKey: string }>("/admin/onprem-licenses", {
        method: "POST",
        body: JSON.stringify({
          businessProfileId: profileId,
          product,
          validUntil: `${validUntil}T23:59:59Z`,
          maxUsers: Number(maxUsers) || 15,
          maxBranches: Number(maxBranches) || 1,
          graceHours: Number(graceHours) || 0,
          leaseTtlHours: Number(leaseTtlHours) || 4,
          label: label.trim() || null,
        }),
      });
      setIssuedKey({ key: res.licenseKey, license: res.license });
      setIssueOpen(false);
      setLabel("");
      notify("On-premise license issued", "success");
      await load();
    } catch (err) {
      notify(err instanceof Error ? err.message : "Failed to issue license", "error");
    } finally {
      setSubmitting(false);
    }
  };

  const handleSaveEdit = async (e: FormEvent) => {
    e.preventDefault();
    if (!selected) return;
    setSubmitting(true);
    try {
      await api(`/admin/onprem-licenses/${selected.license.id}`, {
        method: "PATCH",
        body: JSON.stringify({
          validUntil: `${editValidUntil}T23:59:59Z`,
          maxUsers: Number(editMaxUsers) || 15,
          maxBranches: Number(editMaxBranches) || 1,
          graceHours: Number(editGraceHours) || 0,
          label: editLabel.trim() || null,
        }),
      });
      notify("License updated", "success");
      await Promise.all([load(), openDetail(selected.license.id)]);
    } catch (err) {
      notify(err instanceof Error ? err.message : "Update failed", "error");
    } finally {
      setSubmitting(false);
    }
  };

  const handleStatus = async (id: number, status: "active" | "suspended" | "revoked") => {
    try {
      await api(`/admin/onprem-licenses/${id}/status`, {
        method: "POST",
        body: JSON.stringify({ status }),
      });
      notify(`License marked ${status}`, "success");
      await load();
      if (selected?.license.id === id) await openDetail(id);
    } catch (err) {
      notify(err instanceof Error ? err.message : "Status update failed", "error");
    }
  };

  const handleResetBinding = async (id: number) => {
    try {
      await api(`/admin/onprem-licenses/${id}/reset-binding`, {
        method: "POST",
        body: JSON.stringify({ reason: "Server migration reset by platform admin" }),
      });
      notify("Hardware binding cleared — customer can now re-activate on a new server", "success");
      await load();
      if (selected?.license.id === id) await openDetail(id);
    } catch (err) {
      notify(err instanceof Error ? err.message : "Failed to reset binding", "error");
    }
  };

  const copyText = (text: string, what: string) => {
    void navigator.clipboard?.writeText(text).then(
      () => notify(`${what} copied to clipboard`, "success"),
      () => notify("Copy failed — select and copy manually", "error"),
    );
  };

  const activeCount = licenses.filter((l) => l.effectiveStatus === "active").length;
  const boundCount = licenses.filter((l) => Boolean(l.boundInstallationId)).length;
  const issueAlertCount = licenses.filter((l) => l.effectiveStatus === "expired" || l.effectiveStatus === "suspended").length;

  return (
    <div style={{ display: "grid", gap: 16 }}>
      <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", flexWrap: "wrap", gap: 12 }}>
        <div>
          <h1 style={{ margin: 0, fontSize: 22, fontWeight: 700 }}>On-Premise ERP Licenses</h1>
          <p style={{ margin: "4px 0 0", opacity: 0.72, fontSize: 13 }}>
            Issue and manage Ed25519-signed licenses for customer-hosted IMS, BOS, and IMS+BOS Suite servers. Every login on a customer server validates live against JBT Online.
          </p>
        </div>
        <div style={{ display: "flex", gap: 8 }}>
          <Button onClick={() => void load()} disabled={loading}>
            Refresh
          </Button>
          <Link href="/admin/subscriptions#onprem" className="bos-btn bos-btn-secondary bos-btn-sm">
            Edit list prices
          </Link>
          <Button
            variant="primary"
            onClick={() => {
              setProfileId(null);
              setIssueOpen(true);
            }}
          >
            + Issue On-Prem License
          </Button>
        </div>
      </div>

      {error ? <Alert tone="coral" title="Error loading licenses">{error}</Alert> : null}

      {issuedKey ? (
        <Alert tone="emerald" title="Save this Activation Key now — it will not be shown again">
          <div style={{ display: "grid", gap: 8, marginTop: 6 }}>
            <div style={{ fontFamily: "monospace", fontSize: 15, fontWeight: 700, padding: "8px 12px", background: "rgba(0,0,0,0.06)", borderRadius: 6 }}>
              {issuedKey.key}
            </div>
            <div style={{ fontSize: 12 }}>
              Business Profile: <strong>{issuedKey.license.businessName}</strong> · Product:{" "}
              <strong>{PRODUCT_LABEL[issuedKey.license.product]}</strong> · Valid until:{" "}
              <strong>{issuedKey.license.validUntil.slice(0, 10)}</strong>
            </div>
            <div style={{ display: "flex", gap: 8 }}>
              <Button size="sm" variant="primary" onClick={() => copyText(issuedKey.key, "License key")}>
                Copy License Key
              </Button>
              <Button size="sm" onClick={() => setIssuedKey(null)}>
                Dismiss
              </Button>
            </div>
          </div>
        </Alert>
      ) : null}

      <Grid cols={4}>
        <KpiCard label="Total Issued" value={String(licenses.length)} />
        <KpiCard label="Active" value={String(activeCount)} />
        <KpiCard label="Activated Servers" value={String(boundCount)} />
        <KpiCard label="Expired / Suspended" value={String(issueAlertCount)} />
      </Grid>

      <Card style={{ display: "grid", gap: 12 }}>
        <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", flexWrap: "wrap", gap: 8 }}>
          <div>
            <h2 style={{ margin: 0, fontSize: 15, fontWeight: 600 }}>On-Premise Release Control (Auto-Update Broadcast)</h2>
            <p style={{ margin: "3px 0 0", opacity: 0.72, fontSize: 12 }}>
              Announce the latest GHCR Docker image release here (or automatically from CI). Every On-Premise server checks this and offers 1-click &amp; daily automatic updates.
              {relPublishedAt ? ` Last published: ${fmtDate(relPublishedAt)}` : ""}
            </p>
          </div>
          {relVersion ? <Badge tone="blue">Active: v{relVersion}</Badge> : null}
        </div>
        <form onSubmit={handlePublishRelease} style={{ display: "grid", gap: 10 }}>
          <FormGrid>
            <Field label="Latest Version (e.g. 2026.12.03-abc1234)">
              {({ id }) => (
                <Input
                  id={id}
                  value={relVersion}
                  onChange={(e) => setRelVersion(e.target.value)}
                  placeholder="2026.12.03"
                  required
                />
              )}
            </Field>
            <Field label="Git Build SHA (optional)">
              {({ id }) => (
                <Input
                  id={id}
                  value={relSha}
                  onChange={(e) => setRelSha(e.target.value)}
                  placeholder="40-char or 7-char commit SHA"
                />
              )}
            </Field>
            <Field label="Release Summary / Changelog">
              {({ id }) => (
                <Input
                  id={id}
                  value={relNotes}
                  onChange={(e) => setRelNotes(e.target.value)}
                  placeholder="New IMS home command center, automated updates & fixes"
                />
              )}
            </Field>
            <Field label="Release Notes URL (optional)">
              {({ id }) => (
                <Input
                  id={id}
                  value={relNotesUrl}
                  onChange={(e) => setRelNotesUrl(e.target.value)}
                  placeholder="https://github.com/..."
                />
              )}
            </Field>
          </FormGrid>
          <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", flexWrap: "wrap", gap: 10 }}>
            <label style={{ display: "inline-flex", alignItems: "center", gap: 8, fontSize: 12.5 }}>
              <input
                type="checkbox"
                checked={relMandatory}
                onChange={(e) => setRelMandatory(e.target.checked)}
              />
              Mark as mandatory security/critical release (non-dismissible banner)
            </label>
            <Button type="submit" variant="primary" size="sm" disabled={relSaving}>
              {relSaving ? "Publishing…" : "Publish Release to On-Premise Fleet"}
            </Button>
          </div>
        </form>
      </Card>

      <Card>
        <h2 style={{ margin: "0 0 12px", fontSize: 15, fontWeight: 600 }}>Issued On-Premise Licenses</h2>
        {loading ? (
          <p style={{ opacity: 0.7, padding: 12 }}>Loading licenses…</p>
        ) : licenses.length === 0 ? (
          <EmptyState
            title="No on-premise licenses issued yet"
            actions={
              <Button
            variant="primary"
            onClick={() => {
              setProfileId(null);
              setIssueOpen(true);
            }}
          >
                Issue first license
              </Button>
            }
          >
            Issue a license key bound to a customer Business Profile to enable an on-premise IMS or BOS installation.
          </EmptyState>
        ) : (
          <div style={{ overflowX: "auto" }}>
            <table style={{ width: "100%", borderCollapse: "collapse", fontSize: 13 }}>
              <thead>
                <tr style={{ textAlign: "left", borderBottom: "1px solid var(--bos-border, #e5e7eb)" }}>
                  <th style={{ padding: "8px 10px" }}>Key Prefix</th>
                  <th style={{ padding: "8px 10px" }}>Business Profile</th>
                  <th style={{ padding: "8px 10px" }}>Product</th>
                  <th style={{ padding: "8px 10px" }}>Status</th>
                  <th style={{ padding: "8px 10px" }}>Valid Until</th>
                  <th style={{ padding: "8px 10px" }}>Seats</th>
                  <th style={{ padding: "8px 10px" }}>Bound Server</th>
                  <th style={{ padding: "8px 10px" }}>Last Login Verify</th>
                  <th style={{ padding: "8px 10px" }}>Actions</th>
                </tr>
              </thead>
              <tbody>
                {licenses.map((lic) => (
                  <tr key={lic.id} style={{ borderBottom: "1px solid var(--bos-border-subtle, #f1f5f9)" }}>
                    <td style={{ padding: "10px", fontFamily: "monospace", fontWeight: 600 }}>
                      {lic.licenseKeyPrefix}…
                      {lic.label ? <div style={{ fontFamily: "inherit", fontSize: 11, opacity: 0.7 }}>{lic.label}</div> : null}
                    </td>
                    <td style={{ padding: "10px" }}>
                      <strong>{lic.businessName || `#${lic.businessProfileId}`}</strong>
                      {lic.organizationName ? <div style={{ fontSize: 11, opacity: 0.7 }}>{lic.organizationName}</div> : null}
                    </td>
                    <td style={{ padding: "10px" }}>{PRODUCT_LABEL[lic.product]}</td>
                    <td style={{ padding: "10px" }}>
                      <Badge tone={statusTone(lic.effectiveStatus)}>{lic.effectiveStatus}</Badge>
                    </td>
                    <td style={{ padding: "10px" }}>{lic.validUntil.slice(0, 10)}</td>
                    <td style={{ padding: "10px" }}>
                      {lic.lastActiveUsers ?? 0} / {lic.maxUsers}
                    </td>
                    <td style={{ padding: "10px", fontSize: 12 }}>
                      {lic.boundInstallationId ? (
                        <>
                          <div>{lic.boundHostname || lic.boundInstallationId.slice(0, 12)}</div>
                          <div style={{ opacity: 0.65 }}>{lic.lastAppVersion || ""}</div>
                        </>
                      ) : (
                        <span style={{ opacity: 0.6 }}>Unbound</span>
                      )}
                    </td>
                    <td style={{ padding: "10px", fontSize: 12 }}>{fmtDate(lic.lastVerifiedAt)}</td>
                    <td style={{ padding: "10px" }}>
                      <div style={{ display: "flex", gap: 6, flexWrap: "wrap" }}>
                        <Button size="sm" onClick={() => void openDetail(lic.id)}>
                          Manage
                        </Button>
                        {lic.status === "active" ? (
                          <Button size="sm" onClick={() => void handleStatus(lic.id, "suspended")}>
                            Suspend
                          </Button>
                        ) : lic.status === "suspended" ? (
                          <Button size="sm" onClick={() => void handleStatus(lic.id, "active")}>
                            Reactivate
                          </Button>
                        ) : null}
                      </div>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </Card>

      <Card>
        <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", gap: 12, marginBottom: 10, flexWrap: "wrap" }}>
          <div>
            <h2 style={{ margin: 0, fontSize: 15, fontWeight: 600 }}>Live ERP Installation Kit Monitor</h2>
            <p style={{ margin: "2px 0 0", fontSize: 12, opacity: 0.72 }}>
              Real-time progress telemetry from customer Slim Online Installer runs and active signed Release Manifest digests.
            </p>
          </div>
          <Button size="sm" onClick={() => void load()}>
            Refresh Telemetry
          </Button>
        </div>

        {releaseMeta ? (
          <div
            style={{
              display: "flex",
              flexWrap: "wrap",
              gap: 12,
              padding: "10px 12px",
              borderRadius: 8,
              background: "rgba(99,102,241,0.06)",
              border: "1px solid rgba(99,102,241,0.18)",
              fontSize: 12,
              marginBottom: 12,
            }}
          >
            <span><strong>Release:</strong> v{releaseMeta.appVersion}</span>
            <span><strong>Bundle SHA-256:</strong> <code>{releaseMeta.bundleSha256.slice(0, 14)}…</code></span>
            {releaseMeta.engineSha256 ? (
              <span><strong>Engine SHA-256:</strong> <code>{releaseMeta.engineSha256.slice(0, 14)}…</code></span>
            ) : null}
            <span><strong>API Image:</strong> <code>{releaseMeta.apiImage}</code></span>
          </div>
        ) : null}

        {installSessions.length === 0 ? (
          <div style={{ fontSize: 13, opacity: 0.65, padding: "8px 2px" }}>
            No customer ERP Installation Kit runs recorded yet.
          </div>
        ) : (
          <div style={{ overflowX: "auto" }}>
            <table style={{ width: "100%", borderCollapse: "collapse", fontSize: 13 }}>
              <thead>
                <tr style={{ textAlign: "left", borderBottom: "1px solid var(--bos-border, #e5e7eb)" }}>
                  <th style={{ padding: "8px 10px" }}>Organization / Business</th>
                  <th style={{ padding: "8px 10px" }}>Edition</th>
                  <th style={{ padding: "8px 10px" }}>Status</th>
                  <th style={{ padding: "8px 10px" }}>Stage & Progress</th>
                  <th style={{ padding: "8px 10px" }}>Host / OS</th>
                  <th style={{ padding: "8px 10px" }}>Updated</th>
                </tr>
              </thead>
              <tbody>
                {installSessions.map((s) => (
                  <tr key={s.id} style={{ borderBottom: "1px solid var(--bos-border-subtle, #f1f5f9)" }}>
                    <td style={{ padding: "9px 10px" }}>
                      <strong>{s.businessName || `Profile #${s.businessProfileId}`}</strong>
                      {s.organizationName ? <div style={{ fontSize: 11, opacity: 0.7 }}>{s.organizationName}</div> : null}
                    </td>
                    <td style={{ padding: "9px 10px" }}>{PRODUCT_LABEL[s.product]}</td>
                    <td style={{ padding: "9px 10px" }}>
                      <Badge tone={installTone(s.status)}>{s.status}</Badge>
                    </td>
                    <td style={{ padding: "9px 10px", fontSize: 12 }}>
                      <div>
                        <code>{s.currentStage || "issued"}</code> · <strong>{s.progressPct}%</strong>
                      </div>
                      {s.installedUrl ? (
                        <div style={{ fontSize: 11, opacity: 0.75 }}>{s.installedUrl}</div>
                      ) : null}
                      {s.lastError ? (
                        <div style={{ fontSize: 11, color: "#e11d48" }}>{s.lastError}</div>
                      ) : null}
                    </td>
                    <td style={{ padding: "9px 10px", fontSize: 12 }}>
                      {s.targetHostname || "—"}
                      {s.targetOs ? <div style={{ opacity: 0.65 }}>{s.targetOs}/{s.targetArch ?? ""}</div> : null}
                    </td>
                    <td style={{ padding: "9px 10px", fontSize: 12 }}>{fmtDate(s.updatedAt)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </Card>

      {publicKey ? (
        <Card>
          <h2 style={{ margin: "0 0 8px", fontSize: 15, fontWeight: 600 }}>JBT License Authority Public Key (Ed25519)</h2>
          <p style={{ margin: "0 0 8px", fontSize: 12, opacity: 0.75 }}>
            Key ID: <code>{publicKey.kid}</code> — Customers can pin this public key in <code>JBT_LICENSE_PUBLIC_KEY_PEM</code> on their on-premise server to verify signed license leases offline during configured grace windows.
          </p>
          <pre style={{ margin: 0, padding: 10, borderRadius: 6, background: "rgba(0,0,0,0.04)", fontSize: 11, overflowX: "auto" }}>
            {publicKey.publicKeyPem}
          </pre>
          <div style={{ marginTop: 8 }}>
            <Button size="sm" onClick={() => copyText(publicKey.publicKeyPem, "Public key PEM")}>
              Copy Public Key
            </Button>
          </div>
        </Card>
      ) : null}

      <Dialog open={issueOpen} onClose={() => setIssueOpen(false)} title="Issue On-Premise License">
        <form onSubmit={handleIssue} style={{ display: "grid", gap: 12 }}>
          <FormGrid>
            <AdminBusinessProfileSelect
              full
              required
              label="Business Profile"
              value={profileId}
              options={profiles.map((p) => ({
                id: p.id,
                businessName: p.gstin
                  ? `${p.businessName} · ${p.gstin}`
                  : p.businessName,
                organizationName: p.organizationName ?? null,
              }))}
              emptyLabel="Select approved business profile…"
              onChange={setProfileId}
            />
            <Field label="Product" hint="Seats & branches prefill from Admin → Subscriptions → On-Prem pricing">
              {({ id }) => (
                <Select
                  id={id}
                  value={product}
                  onChange={(e) => {
                    const next = e.target.value as OnPremProduct;
                    setProduct(next);
                    applySkuDefaults(listPricing, next);
                  }}
                >
                  <option value="ims">IMS Only · list {listPricing.ims.monthlyInr.toLocaleString("en-IN")}/mo</option>
                  <option value="bos">BOS Only · list {listPricing.bos.monthlyInr.toLocaleString("en-IN")}/mo</option>
                  <option value="suite">IMS + BOS Suite · list {listPricing.suite.monthlyInr.toLocaleString("en-IN")}/mo</option>
                </Select>
              )}
            </Field>
            <Field label="Valid Until">
              {({ id }) => <Input id={id} type="date" value={validUntil} onChange={(e) => setValidUntil(e.target.value)} required />}
            </Field>
            <Field label="Max Active Users (Seats)" hint={`Default from list price card: ${listPricing[product].includedUsers}`}>
              {({ id }) => <Input id={id} type="number" min={1} value={maxUsers} onChange={(e) => setMaxUsers(e.target.value)} required />}
            </Field>
            <Field label="Max Branches / GSTINs" hint={`Default from list price card: ${listPricing[product].includedBranches}`}>
              {({ id }) => <Input id={id} type="number" min={1} value={maxBranches} onChange={(e) => setMaxBranches(e.target.value)} required />}
            </Field>
            <Field label="Network Outage Grace (Hours; 0 = strict)">
              {({ id }) => <Input id={id} type="number" min={0} max={720} value={graceHours} onChange={(e) => setGraceHours(e.target.value)} required />}
            </Field>
            <Field label="Lease Re-Check Window (Hours)">
              {({ id }) => <Input id={id} type="number" min={1} max={72} value={leaseTtlHours} onChange={(e) => setLeaseTtlHours(e.target.value)} required />}
            </Field>
            <Field label="Server / Site Label (optional)">
              {({ id }) => <Input id={id} value={label} onChange={(e) => setLabel(e.target.value)} placeholder="e.g. Mumbai HQ ERP Server" />}
            </Field>
          </FormGrid>
          <div style={{ display: "flex", justifyContent: "flex-end", gap: 8 }}>
            <Button type="button" onClick={() => setIssueOpen(false)}>
              Cancel
            </Button>
            <Button type="submit" variant="primary" disabled={submitting}>
              {submitting ? "Issuing…" : "Issue License Key"}
            </Button>
          </div>
        </form>
      </Dialog>

      <Dialog
        open={Boolean(selected)}
        onClose={() => setSelected(null)}
        title={selected ? `License ${selected.license.licenseKeyPrefix}… — ${selected.license.businessName ?? ""}` : ""}
      >
        {selected ? (
          <div style={{ display: "grid", gap: 14 }}>
            <div style={{ display: "flex", gap: 8, alignItems: "center", flexWrap: "wrap" }}>
              <Badge tone={statusTone(selected.license.effectiveStatus)}>{selected.license.effectiveStatus}</Badge>
              <span style={{ fontSize: 12 }}>
                Bound server: <strong>{selected.license.boundHostname || selected.license.boundInstallationId || "Not activated yet"}</strong>
              </span>
              {selected.license.boundInstallationId ? (
                <Button size="sm" onClick={() => void handleResetBinding(selected.license.id)}>
                  Reset Hardware Binding
                </Button>
              ) : null}
              {selected.license.status !== "revoked" ? (
                <Button size="sm" onClick={() => void handleStatus(selected.license.id, "revoked")}>
                  Revoke Permanently
                </Button>
              ) : null}
            </div>

            <form onSubmit={handleSaveEdit} style={{ display: "grid", gap: 10 }}>
              <FormGrid>
                <Field label="Valid Until">
                  {({ id }) => <Input id={id} type="date" value={editValidUntil} onChange={(e) => setEditValidUntil(e.target.value)} required />}
                </Field>
                <Field label="Max Users">
                  {({ id }) => <Input id={id} type="number" min={1} value={editMaxUsers} onChange={(e) => setEditMaxUsers(e.target.value)} required />}
                </Field>
                <Field label="Max Branches">
                  {({ id }) => <Input id={id} type="number" min={1} value={editMaxBranches} onChange={(e) => setEditMaxBranches(e.target.value)} required />}
                </Field>
                <Field label="Grace Hours">
                  {({ id }) => <Input id={id} type="number" min={0} max={720} value={editGraceHours} onChange={(e) => setEditGraceHours(e.target.value)} required />}
                </Field>
                <Field label="Label">
                  {({ id }) => <Input id={id} value={editLabel} onChange={(e) => setEditLabel(e.target.value)} />}
                </Field>
              </FormGrid>
              <div style={{ display: "flex", justifyContent: "flex-end", gap: 8 }}>
                <Button type="submit" variant="primary" disabled={submitting}>
                  Save Changes
                </Button>
              </div>
            </form>

            <div>
              <h4 style={{ margin: "0 0 8px", fontSize: 13 }}>Recent Verification & Lifecycle Audit</h4>
              <div style={{ maxHeight: 220, overflowY: "auto", border: "1px solid var(--bos-border, #e5e7eb)", borderRadius: 6 }}>
                <table style={{ width: "100%", borderCollapse: "collapse", fontSize: 12 }}>
                  <thead>
                    <tr style={{ textAlign: "left", borderBottom: "1px solid var(--bos-border, #e5e7eb)" }}>
                      <th style={{ padding: "6px 8px" }}>Time</th>
                      <th style={{ padding: "6px 8px" }}>Event</th>
                      <th style={{ padding: "6px 8px" }}>Outcome</th>
                      <th style={{ padding: "6px 8px" }}>Users</th>
                      <th style={{ padding: "6px 8px" }}>IP</th>
                    </tr>
                  </thead>
                  <tbody>
                    {selected.audit.map((a) => (
                      <tr key={a.id} style={{ borderBottom: "1px solid var(--bos-border-subtle, #f1f5f9)" }}>
                        <td style={{ padding: "6px 8px" }}>{fmtDate(a.createdAt)}</td>
                        <td style={{ padding: "6px 8px" }}>
                          {a.eventType}
                          {a.reasonCode ? ` (${a.reasonCode})` : ""}
                        </td>
                        <td style={{ padding: "6px 8px" }}>
                          <Badge tone={a.outcome === "ok" ? "emerald" : "coral"}>{a.outcome}</Badge>
                        </td>
                        <td style={{ padding: "6px 8px" }}>{a.activeUsers ?? "—"}</td>
                        <td style={{ padding: "6px 8px" }}>{a.ip ?? "—"}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </div>
          </div>
        ) : null}
      </Dialog>
    </div>
  );
}
