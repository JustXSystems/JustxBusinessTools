"use client";

import { useEffect, useState, type FormEvent } from "react";
import { useRouter } from "next/navigation";
import {
  Alert,
  Badge,
  BosRoot,
  Button,
  Card,
  Field,
  Footnote,
  FormGrid,
  Input,
} from "@/components/bos";
import { UninstallPanel } from "@/components/onprem/UninstallPanel";
import { requireEmployeeId } from "@jbt/shared";
import { apiUrl } from "@/lib/api-base";
import { defaultOnPremLandingPath, formatLicenseErrorMessage } from "@/lib/deployment-mode";

type StatusPayload = {
  mode: string;
  product: "ims" | "bos" | "suite";
  setupCompleted: boolean;
  installationId: string;
  licenseServerUrl?: string;
};

export default function OnPremSetupPage() {
  const router = useRouter();
  const [status, setStatus] = useState<StatusPayload | null>(null);
  const [checking, setChecking] = useState(true);
  const [error, setError] = useState("");
  const [submitting, setSubmitting] = useState(false);

  // License step
  const [licenseKey, setLicenseKey] = useState("");
  const [licenseServerUrl, setLicenseServerUrl] = useState("");

  // Organization & primary branch
  const [organizationName, setOrganizationName] = useState("");
  const [businessName, setBusinessName] = useState("");
  const [gstin, setGstin] = useState("");
  const [stateName, setStateName] = useState("");
  const [addressLine1, setAddressLine1] = useState("");
  const [phone, setPhone] = useState("");
  const [businessEmail, setBusinessEmail] = useState("");

  // Break-glass local Owner account
  const [adminName, setAdminName] = useState("");
  const [adminEmail, setAdminEmail] = useState("");
  const [adminEmployeeId, setAdminEmployeeId] = useState("");
  const [adminPassword, setAdminPassword] = useState("");
  const [confirmPassword, setConfirmPassword] = useState("");

  useEffect(() => {
    fetch(apiUrl("/api/onprem/status"), { credentials: "include" })
      .then((r) => (r.ok ? r.json() : null))
      .then((data: StatusPayload | null) => {
        if (data?.setupCompleted) {
          router.replace("/login");
          return;
        }
        setStatus(data);
        // Pre-fill with the server this install was configured for (the installer sets it in .env).
        if (data?.licenseServerUrl) setLicenseServerUrl((prev) => prev || data.licenseServerUrl || "");
      })
      .catch(() => undefined)
      .finally(() => setChecking(false));
  }, [router]);

  async function handleSubmit(e: FormEvent) {
    e.preventDefault();
    setError("");
    const employee = requireEmployeeId(adminEmployeeId);
    if (!employee.ok) {
      setError(employee.error);
      return;
    }
    if (adminPassword.length < 8) {
      setError("Admin password must be at least 8 characters long.");
      return;
    }
    if (adminPassword !== confirmPassword) {
      setError("Passwords do not match.");
      return;
    }
    setSubmitting(true);
    try {
      const setupBody = JSON.stringify({
        licenseKey: licenseKey.trim(),
        licenseServerUrl: licenseServerUrl.trim() || undefined,
        organizationName: organizationName.trim(),
        businessName: businessName.trim() || organizationName.trim(),
        gstin: gstin.trim() || null,
        state: stateName.trim() || null,
        addressLine1: addressLine1.trim() || null,
        phone: phone.trim() || null,
        businessEmail: businessEmail.trim() || null,
        adminName: adminName.trim(),
        adminEmail: adminEmail.trim(),
        adminEmployeeId: adminEmployeeId.trim(),
        adminPassword,
      });
      let res = await fetch(apiUrl("/api/onprem/setup"), {
        method: "POST",
        credentials: "include",
        headers: { "Content-Type": "application/json" },
        body: setupBody,
      });
      for (let attempt = 1; attempt < 4 && (res.status === 503 || res.status === 429); attempt++) {
        await new Promise((resolve) => setTimeout(resolve, 1500 * attempt));
        res = await fetch(apiUrl("/api/onprem/setup"), {
          method: "POST",
          credentials: "include",
          headers: { "Content-Type": "application/json" },
          body: setupBody,
        });
      }
      const data = (await res.json().catch(() => ({}))) as {
        code?: string;
        error?: string;
        details?: string[];
        product?: "ims" | "bos" | "suite" | "auto";
      };
      if (!res.ok) {
        const msg = data.details?.length
          ? `${data.error || "Invalid input"}: ${data.details.join("; ")}`
          : formatLicenseErrorMessage(data.code, data.error);
        setError(msg);
        return;
      }
      window.location.assign(defaultOnPremLandingPath(data.product ?? status?.product));
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not reach On-Premise API server");
    } finally {
      setSubmitting(false);
    }
  }

  return (
    <BosRoot canvas>
      <main style={{ maxWidth: 780, margin: "0 auto", padding: "36px 20px", display: "grid", gap: 20 }}>
        <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", flexWrap: "wrap", gap: 10 }}>
          <div>
            <h1 style={{ margin: 0, fontSize: 24, fontWeight: 700 }}>Justxsystems On-Premise Activation</h1>
            <p className="bos-text-muted" style={{ margin: "4px 0 0", fontSize: 13 }}>
              Activate your JBT Online license key, configure your primary company profile, and create the break-glass local IT Admin account.
            </p>
          </div>
          {status ? (
            <Badge tone="blue" auto>
              SKU: {status.product.toUpperCase()}
            </Badge>
          ) : null}
        </div>

        {checking ? (
          <Card>
            <p className="bos-text-muted">Checking server initialization status…</p>
          </Card>
        ) : (
          <form onSubmit={handleSubmit} style={{ display: "grid", gap: 16 }}>
            {error ? (
              <Alert tone="coral" title="Activation failed">
                {error}
              </Alert>
            ) : null}

            <Card style={{ display: "grid", gap: 12 }}>
              <h2 style={{ margin: 0, fontSize: 16, fontWeight: 600 }}>1. JBT Online License Activation</h2>
              <p className="bos-text-muted" style={{ margin: 0, fontSize: 12 }}>
                This server requires outbound HTTPS access to Justxsystems to bind your license key and verify entitlement on every user login.
                {status?.installationId ? (
                  <>
                    {" "}
                    Server ID: <code>{status.installationId}</code>
                  </>
                ) : null}
              </p>
              <FormGrid>
                <Field label="JBT Activation License Key" full>
                  {({ id }) => (
                    <Input
                      id={id}
                      value={licenseKey}
                      onChange={(e) => setLicenseKey(e.target.value)}
                      placeholder="JBT-IMS-XXXX-XXXX-XXXX-XXXX (or the installer token jbt_inst_...)"
                      required
                    />
                  )}
                </Field>
                <Field label="JBT License Server URL" full>
                  {({ id }) => (
                    <Input
                      id={id}
                      type="url"
                      value={licenseServerUrl}
                      onChange={(e) => setLicenseServerUrl(e.target.value)}
                      placeholder="https://justxsystems.com/jbt"
                    />
                  )}
                </Field>
              </FormGrid>
            </Card>

            <Card style={{ display: "grid", gap: 12 }}>
              <h2 style={{ margin: 0, fontSize: 16, fontWeight: 600 }}>2. Organization & Primary Branch</h2>
              <FormGrid>
                <Field label="Organization Name">
                  {({ id }) => (
                    <Input
                      id={id}
                      value={organizationName}
                      onChange={(e) => setOrganizationName(e.target.value)}
                      placeholder="Acme Industries Pvt Ltd"
                      required
                    />
                  )}
                </Field>
                <Field label="Primary Branch / Legal Name">
                  {({ id }) => (
                    <Input
                      id={id}
                      value={businessName}
                      onChange={(e) => setBusinessName(e.target.value)}
                      placeholder="Acme HQ (Bengaluru)"
                      required
                    />
                  )}
                </Field>
                <Field label="GSTIN (optional)">
                  {({ id }) => <Input id={id} value={gstin} onChange={(e) => setGstin(e.target.value)} placeholder="29ABCDE1234F1Z5" />}
                </Field>
                <Field label="State (optional)">
                  {({ id }) => <Input id={id} value={stateName} onChange={(e) => setStateName(e.target.value)} placeholder="Karnataka" />}
                </Field>
                <Field label="Address (optional)" full>
                  {({ id }) => <Input id={id} value={addressLine1} onChange={(e) => setAddressLine1(e.target.value)} />}
                </Field>
                <Field label="Business Phone (optional)">
                  {({ id }) => <Input id={id} value={phone} onChange={(e) => setPhone(e.target.value)} />}
                </Field>
                <Field label="Business Email (optional)">
                  {({ id }) => <Input id={id} type="email" value={businessEmail} onChange={(e) => setBusinessEmail(e.target.value)} />}
                </Field>
              </FormGrid>
            </Card>

            <Card style={{ display: "grid", gap: 12 }}>
              <h2 style={{ margin: 0, fontSize: 16, fontWeight: 600 }}>3. Break-Glass Local IT Admin Account</h2>
              <p className="bos-text-muted" style={{ margin: 0, fontSize: 12 }}>
                Used to configure Corporate SSO (Entra ID / Okta / Google / Keycloak / SAML 2.0) and as an emergency break-glass account if your IdP is unavailable.
              </p>
              <FormGrid>
                <Field label="Admin Full Name">
                  {({ id }) => <Input id={id} value={adminName} onChange={(e) => setAdminName(e.target.value)} required />}
                </Field>
                <Field label="Employee ID">
                  {({ id }) => <Input id={id} value={adminEmployeeId} onChange={(e) => setAdminEmployeeId(e.target.value)} required />}
                </Field>
                <Field label="Work email">
                  {({ id }) => <Input id={id} type="email" value={adminEmail} onChange={(e) => setAdminEmail(e.target.value)} required />}
                </Field>
                <Field label="Password (min 8 chars)">
                  {({ id }) => (
                    <Input
                      id={id}
                      type="password"
                      minLength={8}
                      value={adminPassword}
                      onChange={(e) => setAdminPassword(e.target.value)}
                      required
                    />
                  )}
                </Field>
                <Field label="Confirm Password">
                  {({ id }) => (
                    <Input
                      id={id}
                      type="password"
                      minLength={8}
                      value={confirmPassword}
                      onChange={(e) => setConfirmPassword(e.target.value)}
                      required
                    />
                  )}
                </Field>
              </FormGrid>
            </Card>

            <div style={{ display: "flex", justifyContent: "flex-end" }}>
              <Button type="submit" variant="primary" disabled={submitting}>
                {submitting ? "Activating against Justxsystems…" : "Activate License & Complete Setup"}
              </Button>
            </div>
          </form>
        )}

        {!checking && !status?.setupCompleted ? <UninstallPanel endpoint="/api/onprem/setup/uninstall" /> : null}

        <Footnote>Justxsystems On-Premise ERP · Hardware-bound Ed25519 License Protection</Footnote>
      </main>
    </BosRoot>
  );
}
