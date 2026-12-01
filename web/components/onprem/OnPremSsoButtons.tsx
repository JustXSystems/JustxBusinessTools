"use client";

import { useEffect, useState } from "react";
import { apiUrl } from "@/lib/api-base";
import { formatLicenseErrorMessage, isOnPremDeployment } from "@/lib/deployment-mode";

export type SsoProviderButton = {
  id: number;
  slug: string;
  name: string;
  protocol: "oidc" | "saml";
  isDefault: boolean;
};

export function OnPremSsoButtons({
  redirectTo = "/",
  onMetaLoaded,
}: {
  redirectTo?: string;
  onMetaLoaded?: (meta: { ssoOnly: boolean; providers: SsoProviderButton[] }) => void;
}) {
  const [providers, setProviders] = useState<SsoProviderButton[]>([]);
  const [ssoError, setSsoError] = useState<{ code: string; message: string } | null>(null);
  const onPrem = isOnPremDeployment();

  useEffect(() => {
    if (!onPrem) return;
    const params = new URLSearchParams(window.location.search);
    const err = params.get("sso_error");
    const code = params.get("sso_code") || "";
    if (err || code) {
      setSsoError({ code, message: formatLicenseErrorMessage(code, err || undefined) });
    }

    fetch(apiUrl("/api/auth/sso/providers"), { credentials: "include" })
      .then((r) => (r.ok ? r.json() : null))
      .then((data: { ssoOnly?: boolean; providers?: SsoProviderButton[] } | null) => {
        if (!data) return;
        const list = Array.isArray(data.providers) ? data.providers : [];
        setProviders(list);
        onMetaLoaded?.({ ssoOnly: Boolean(data.ssoOnly), providers: list });
      })
      .catch(() => undefined);
  }, [onPrem, onMetaLoaded]);

  if (!onPrem) return null;

  return (
    <div style={{ display: "grid", gap: 10 }}>
      {ssoError ? (
        <div
          role="alert"
          style={{
            padding: "10px 12px",
            borderRadius: 8,
            background: "rgba(239, 68, 68, 0.12)",
            border: "1px solid rgba(239, 68, 68, 0.4)",
            color: "#b91c1c",
            fontSize: 13,
          }}
        >
          <strong>{ssoError.code ? `${ssoError.code}: ` : ""}</strong>
          {ssoError.message}
        </div>
      ) : null}

      {providers.length > 0 ? (
        <div style={{ display: "grid", gap: 8 }}>
          {providers.map((p) => {
            const href = apiUrl(
              `/api/auth/sso/${p.protocol}/${encodeURIComponent(p.slug)}/start?redirect=${encodeURIComponent(redirectTo)}`,
            );
            return (
              <a
                key={p.id}
                href={href}
                className="bos-btn bos-btn-primary bos-btn-block"
                style={{ textDecoration: "none", justifyContent: "center" }}
              >
                Sign in with {p.name} ({p.protocol.toUpperCase()})
              </a>
            );
          })}
        </div>
      ) : null}
    </div>
  );
}
