"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import { Alert, Badge, Button, Card, type BosBadgeTone } from "@/components/bos";
import { api } from "@/lib/api";
import { usePlatformConfig } from "@/components/config/ConfigProvider";
import {
  libraryCardLabel,
  libraryCardTone,
  resolveLibraryCardState,
  type LibraryCardState,
} from "@/lib/library-card-state";

type PackageRow = {
  toolId: string;
  name: string;
  version: string;
  category: string;
  runtime: string;
  entitled: boolean;
  state: "available" | "installed" | "disabled" | "uninstalled";
  libraryState?: LibraryCardState;
  runnable: boolean;
};

function rowLibraryState(p: PackageRow): LibraryCardState {
  return p.libraryState ?? resolveLibraryCardState({ entitled: p.entitled, packageState: p.state });
}

function toneFor(state: LibraryCardState): BosBadgeTone {
  return libraryCardTone(state) as BosBadgeTone;
}

export function OnPremPackagesAdminTab() {
  const { refresh: refreshConfig } = usePlatformConfig();
  const [packages, setPackages] = useState<PackageRow[]>([]);
  const [busyId, setBusyId] = useState<string | null>(null);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const [filter, setFilter] = useState<"entitled" | "all">("entitled");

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
            : `${toolId} uninstalled (licence kept — Library state: Entitled / Uninstalled)`,
      );
    } catch (err) {
      setError(err instanceof Error ? err.message : "Package action failed");
    } finally {
      setBusyId(null);
    }
  }

  const entitled = useMemo(() => packages.filter((p) => p.entitled), [packages]);
  const other = useMemo(() => packages.filter((p) => !p.entitled), [packages]);
  const visible = filter === "entitled" ? entitled : packages;

  const counts = useMemo(() => {
    const c: Record<LibraryCardState, number> = {
      available: 0,
      entitled: 0,
      installed: 0,
      disabled: 0,
      uninstalled: 0,
    };
    for (const p of packages) c[rowLibraryState(p)] += 1;
    return c;
  }, [packages]);

  return (
    <div style={{ display: "grid", gap: 16 }}>
      <Card>
        <h2 style={{ margin: "0 0 8px", fontSize: 18 }}>Host package library</h2>
        <p className="bos-text-muted" style={{ margin: 0, fontSize: 13, lineHeight: 1.45 }}>
          Same Library states as Tool Market: Available → Entitled → Installed. Disable or uninstall keeps the
          licence; Launchpad and APIs follow Installed only.
        </p>
        <div style={{ display: "flex", flexWrap: "wrap", gap: 8, marginTop: 12 }}>
          <Badge auto tone="emerald">
            Installed {counts.installed}
          </Badge>
          <Badge auto tone="amber">
            Disabled {counts.disabled}
          </Badge>
          <Badge auto tone="coral">
            Uninstalled {counts.uninstalled}
          </Badge>
          <Badge auto tone="blue">
            Entitled {counts.entitled}
          </Badge>
          <Badge auto tone="neutral">
            Available {counts.available}
          </Badge>
        </div>
      </Card>

      {error ? <Alert tone="coral" title={error} /> : null}
      {notice ? <Alert tone="emerald" title={notice} /> : null}

      <Card>
        <div
          style={{
            display: "flex",
            flexWrap: "wrap",
            gap: 10,
            alignItems: "center",
            justifyContent: "space-between",
            marginBottom: 12,
          }}
        >
          <h3 style={{ margin: 0, fontSize: 15 }}>
            {filter === "entitled" ? `Entitled on this lease (${entitled.length})` : `Full catalog (${packages.length})`}
          </h3>
          <div style={{ display: "flex", gap: 8 }}>
            <Button disabled={filter === "entitled"} onClick={() => setFilter("entitled")}>
              Entitled
            </Button>
            <Button disabled={filter === "all"} onClick={() => setFilter("all")}>
              All packages
            </Button>
          </div>
        </div>
        <div style={{ display: "grid", gap: 10 }}>
          {visible.map((p) => {
            const lib = rowLibraryState(p);
            return (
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
                  <Badge auto tone={toneFor(lib)}>
                    {libraryCardLabel(lib)}
                  </Badge>
                  {p.runnable ? (
                    <Badge auto tone="emerald">
                      runnable
                    </Badge>
                  ) : null}
                  {lib !== "installed" && p.entitled ? (
                    <Button disabled={busyId === p.toolId} onClick={() => void act(p.toolId, "install")}>
                      Install
                    </Button>
                  ) : null}
                  {lib === "installed" ? (
                    <Button disabled={busyId === p.toolId} onClick={() => void act(p.toolId, "disable")}>
                      Disable
                    </Button>
                  ) : null}
                  {lib !== "uninstalled" && lib !== "available" ? (
                    <Button disabled={busyId === p.toolId} onClick={() => void act(p.toolId, "uninstall")}>
                      Uninstall
                    </Button>
                  ) : null}
                </div>
              </div>
            );
          })}
          {visible.length === 0 ? (
            <p className="bos-text-muted" style={{ margin: 0, fontSize: 13 }}>
              {filter === "entitled"
                ? "No tools on the current lease yet. Activate or refresh the licence, then return here."
                : "Package registry is empty."}
            </p>
          ) : null}
        </div>
      </Card>

      {filter === "entitled" && other.length > 0 ? (
        <Card>
          <h3 style={{ margin: "0 0 8px", fontSize: 15 }}>Available (not entitled) · {other.length}</h3>
          <p className="bos-text-muted" style={{ margin: "0 0 12px", fontSize: 12 }}>
            Add these to the On-Prem lease from JBT Online, then Install on this Host.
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
