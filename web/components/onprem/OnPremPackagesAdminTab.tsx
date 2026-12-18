"use client";

import { useCallback, useEffect, useState } from "react";
import { Alert, Badge, Button, Card, type BosBadgeTone } from "@/components/bos";
import { api } from "@/lib/api";
import { usePlatformConfig } from "@/components/config/ConfigProvider";

type PackageRow = {
  toolId: string;
  name: string;
  version: string;
  category: string;
  runtime: string;
  entitled: boolean;
  state: "available" | "installed" | "disabled" | "uninstalled";
  runnable: boolean;
};

function stateTone(state: PackageRow["state"]): BosBadgeTone {
  if (state === "installed") return "emerald";
  if (state === "disabled") return "amber";
  if (state === "uninstalled") return "coral";
  return "neutral";
}

export function OnPremPackagesAdminTab() {
  const { refresh: refreshConfig } = usePlatformConfig();
  const [packages, setPackages] = useState<PackageRow[]>([]);
  const [busyId, setBusyId] = useState<string | null>(null);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");

  const load = useCallback(async () => {
    setError("");
    const data = await api<{ packages: PackageRow[] }>("/onprem/admin/packages");
    setPackages(data.packages ?? []);
  }, []);

  useEffect(() => {
    void load().catch((err) => setError(err instanceof Error ? err.message : "Failed to load packages"));
  }, [load]);

  async function act(toolId: string, action: "install" | "disable" | "uninstall") {
    setBusyId(toolId);
    setError("");
    setNotice("");
    try {
      await api(`/onprem/admin/packages/${encodeURIComponent(toolId)}/${action}`, { method: "POST", body: "{}" });
      await load();
      await refreshConfig();
      setNotice(
        action === "install"
          ? `${toolId} installed`
          : action === "disable"
            ? `${toolId} disabled`
            : `${toolId} uninstalled (licence kept)`,
      );
    } catch (err) {
      setError(err instanceof Error ? err.message : "Package action failed");
    } finally {
      setBusyId(null);
    }
  }

  const entitled = packages.filter((p) => p.entitled);
  const other = packages.filter((p) => !p.entitled);

  return (
    <div style={{ display: "grid", gap: 16 }}>
      <Card>
        <h2 style={{ margin: "0 0 8px", fontSize: 18 }}>Host packages</h2>
        <p className="bos-text-muted" style={{ margin: 0, fontSize: 13, lineHeight: 1.45 }}>
          Install, disable, or uninstall any lease-entitled tool on this Host without rebuilding images. Uninstall keeps
          the licence; the tool leaves Launchpad until you install it again.
        </p>
      </Card>

      {error ? <Alert tone="coral" title={error} /> : null}
      {notice ? <Alert tone="emerald" title={notice} /> : null}

      <Card>
        <h3 style={{ margin: "0 0 12px", fontSize: 15 }}>Entitled on this lease ({entitled.length})</h3>
        <div style={{ display: "grid", gap: 10 }}>
          {entitled.map((p) => (
            <div
              key={p.toolId}
              style={{
                display: "flex",
                flexWrap: "wrap",
                gap: 10,
                alignItems: "center",
                justifyContent: "space-between",
                padding: "10px 0",
                borderBottom: "1px solid var(--bos-border, rgba(148,163,184,0.25))",
              }}
            >
              <div>
                <div style={{ fontWeight: 600 }}>{p.name}</div>
                <div className="bos-text-muted" style={{ fontSize: 12 }}>
                  {p.toolId} · {p.category} · {p.runtime} · v{p.version}
                </div>
              </div>
              <div style={{ display: "flex", flexWrap: "wrap", gap: 8, alignItems: "center" }}>
                <Badge auto tone={stateTone(p.state)}>
                  {p.state}
                </Badge>
                {p.runnable ? (
                  <Badge auto tone="emerald">
                    runnable
                  </Badge>
                ) : null}
                {p.state !== "installed" ? (
                  <Button
                    disabled={busyId === p.toolId}
                    onClick={() => void act(p.toolId, "install")}
                  >
                    Install
                  </Button>
                ) : null}
                {p.state === "installed" ? (
                  <Button
                    disabled={busyId === p.toolId}
                    onClick={() => void act(p.toolId, "disable")}
                  >
                    Disable
                  </Button>
                ) : null}
                {p.state !== "uninstalled" ? (
                  <Button
                    disabled={busyId === p.toolId}
                    onClick={() => void act(p.toolId, "uninstall")}
                  >
                    Uninstall
                  </Button>
                ) : null}
              </div>
            </div>
          ))}
          {entitled.length === 0 ? (
            <p className="bos-text-muted" style={{ margin: 0, fontSize: 13 }}>
              No tools on the current lease yet. Activate or refresh the licence, then return here.
            </p>
          ) : null}
        </div>
      </Card>

      {other.length > 0 ? (
        <Card>
          <h3 style={{ margin: "0 0 8px", fontSize: 15 }}>Catalog (not entitled) · {other.length}</h3>
          <p className="bos-text-muted" style={{ margin: "0 0 12px", fontSize: 12 }}>
            Available in the Host registry after you add them to the On-Prem lease from JBT Online.
          </p>
          <div style={{ display: "flex", flexWrap: "wrap", gap: 8 }}>
            {other.slice(0, 40).map((p) => (
              <Badge key={p.toolId} auto tone="neutral">
                {p.name}
              </Badge>
            ))}
            {other.length > 40 ? (
              <Badge auto tone="neutral">
                +{other.length - 40} more
              </Badge>
            ) : null}
          </div>
        </Card>
      ) : null}
    </div>
  );
}
