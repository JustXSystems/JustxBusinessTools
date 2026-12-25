"use client";

import { useEffect, useState } from "react";
import { Badge, BosRoot, Card, Footnote, StatusLight } from "@/components/bos";
import { apiUrl, withBasePath } from "@/lib/api-base";
import { PlatformBrandMark } from "@/components/branding/PlatformBrandMark";
import { useBrandCopy } from "@/lib/use-brand-copy";

type StatusPayload = {
  ok: boolean;
  db?: string;
  checkedAt?: string;
  components?: Record<string, string>;
};

export default function StatusPage() {
  const { productName } = useBrandCopy();
  const [status, setStatus] = useState<StatusPayload | null>(null);
  const [error, setError] = useState("");

  useEffect(() => {
    let cancelled = false;
    async function load() {
      try {
        const res = await fetch(apiUrl("/api/public/status"), { cache: "no-store" });
        const data = (await res.json()) as StatusPayload;
        if (!cancelled) setStatus(data);
      } catch {
        if (!cancelled) setError("Unable to reach status API");
      }
    }
    void load();
    const t = setInterval(load, 30_000);
    return () => {
      cancelled = true;
      clearInterval(t);
    };
  }, []);

  const ok = status?.ok === true && status.db === "ok";

  return (
    <BosRoot canvas skin="bos">
      <main style={{ minHeight: "100vh", display: "grid", placeItems: "center", padding: "32px 20px" }}>
        <Card style={{ width: "min(480px, 100%)", display: "grid", gap: 14 }}>
          <div style={{ display: "flex", alignItems: "center", gap: 12 }}>
            <PlatformBrandMark size="md" showText={false} />
            <div>
              <h1 style={{ margin: 0, fontSize: 20, fontWeight: 650 }}>System status</h1>
              <p className="bos-text-muted" style={{ margin: "2px 0 0", fontSize: 13 }}>
                {productName}
              </p>
            </div>
          </div>
          {error ? (
            <Badge tone="coral" auto>
              {error}
            </Badge>
          ) : null}
          {!status && !error ? <p className="bos-text-muted">Checking…</p> : null}
          {status ? (
            <>
              <StatusLight state={ok ? "on" : "off"}>{ok ? "All systems operational" : "Degraded or unavailable"}</StatusLight>
              <ul className="bos-text-muted" style={{ listStyle: "none", padding: 0, lineHeight: 1.8, margin: 0, fontSize: 13 }}>
                <li>API: {status.components?.api ?? (status.ok ? "ok" : "error")}</li>
                <li>Database: {status.db ?? "unknown"}</li>
                {status.checkedAt ? <li>Checked: {new Date(status.checkedAt).toLocaleString()}</li> : null}
              </ul>
            </>
          ) : null}
          <p className="bos-text-muted" style={{ margin: 0, fontSize: 13 }}>
            <a href={withBasePath("/")}>Back to app</a>
            {" · "}
            <a href={withBasePath("/login")}>Sign in</a>
          </p>
          <Footnote>Justxsystems · Soft BOS</Footnote>
        </Card>
      </main>
    </BosRoot>
  );
}
