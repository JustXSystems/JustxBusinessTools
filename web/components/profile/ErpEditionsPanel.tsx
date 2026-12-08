"use client";

import Link from "next/link";
import { useState } from "react";
import { useToast } from "@/components/common/ToastProvider";
import { useSubscription } from "@/hooks/useSubscription";
import { unlockErpOnPrem } from "@/lib/api";
import {
  erpEditionLabel,
  erpModeForOption,
  erpOptions,
  erpScenario,
  type ErpOptionId,
} from "@/lib/erp-deployment";
import type { ToolCatalogSku } from "@/lib/types/subscription";

/** Where each option goes in the Tool Market (it pre-selects the product and the deployment). */
export function erpOptionHref(toolId: string, id: ErpOptionId): string {
  const mode = erpModeForOption(id);
  return `/subscription?add=${encodeURIComponent(toolId)}${mode ? `&erp=${mode}` : ""}`;
}

/**
 * IMS / BOS (and any tool like them) are not just "have it or not": each can be held as Cloud SaaS, On-Premise or
 * both. This panel is always shown on the profile My Tools tab, whatever is held, and always offers whichever
 * edition is still missing — so licensing further is never a dead end.
 */
export function ErpEditionsPanel({ canManage }: { canManage: boolean }) {
  const { subscription, refresh } = useSubscription();
  const { showToast } = useToast();
  const [busy, setBusy] = useState<string | null>(null);

  const erpSkus: ToolCatalogSku[] = (subscription?.catalog ?? []).filter((s) => s.erp);
  if (erpSkus.length === 0) return null;

  async function unlock(sku: ToolCatalogSku) {
    setBusy(sku.toolId);
    try {
      await unlockErpOnPrem(sku.toolId);
      showToast(`${sku.name} On-Premise unlocked`);
      await refresh();
    } catch (err) {
      showToast(err instanceof Error ? err.message : "Could not unlock On-Premise");
    } finally {
      setBusy(null);
    }
  }

  return (
    <section className="erp-panel" aria-label="IMS and BOS editions">
      <div className="erp-panel-head">
        <h3>IMS &amp; BOS — Cloud SaaS or On-Premise</h3>
        <p>
          Most organizations run one edition. Hybrid (Cloud + On-Premise) is optional for HQ/remote plus plant.
          Missing editions are offered here and in the <Link href="/subscription?tab=mytools">Tool Market</Link>.
        </p>
      </div>
      <ul className="erp-panel-list">
        {erpSkus.map((sku) => {
          const erp = sku.erp!;
          const scenario = erpScenario(erp);
          const options = erpOptions(scenario);
          return (
            <li key={sku.toolId} className="erp-panel-item">
              <div className="erp-panel-name">
                <strong>{sku.name}</strong>
                <ul className="tm-editions is-inline">
                  <li className={`tm-edition${erp.saas.held ? " is-held" : ""}`}>
                    <span className="tm-edition-dot" aria-hidden />
                    <strong>Cloud SaaS</strong>
                    <span>{erpEditionLabel(erp.saas)}</span>
                  </li>
                  <li className={`tm-edition${erp.onprem.held ? " is-held" : ""}`}>
                    <span className="tm-edition-dot" aria-hidden />
                    <strong>On-Premise</strong>
                    <span>{erpEditionLabel(erp.onprem)}</span>
                  </li>
                </ul>
              </div>
              <div className="erp-panel-actions">
                {options.map((o) =>
                  o.id === "unlock_onprem" ? (
                    <button
                      key={o.id}
                      type="button"
                      className="btn btn-primary btn-sm"
                      title={o.hint}
                      disabled={!canManage || busy === sku.toolId}
                      onClick={() => void unlock(sku)}
                    >
                      {busy === sku.toolId ? "Unlocking…" : o.label}
                    </button>
                  ) : canManage ? (
                    <Link
                      key={o.id}
                      href={erpOptionHref(sku.toolId, o.id)}
                      className={`btn btn-sm ${
                        scenario === "none" && o.id === "buy_saas"
                          ? "btn-primary"
                          : scenario === "onprem_only" && o.id === "add_saas"
                            ? "btn-ghost"
                            : "btn-secondary"
                      }`}
                      title={o.hint}
                    >
                      {scenario === "none" ? `Get ${o.label}` : o.label}
                    </Link>
                  ) : (
                    <button
                      key={o.id}
                      type="button"
                      className="btn btn-sm btn-secondary"
                      title="Only Owners or Admins can license editions"
                      disabled
                    >
                      {scenario === "none" ? `Get ${o.label}` : o.label}
                    </button>
                  ),
                )}
                {erp.onprem.held ? (
                  <>
                    <Link
                      href="/install-kit"
                      className={`btn btn-sm ${scenario === "onprem_only" ? "btn-primary" : "btn-ghost"}`}
                    >
                      Install kit
                    </Link>
                    <Link
                      href="/subscription?tab=billing#onprem-licenses"
                      className="btn btn-ghost btn-sm"
                      title="Seat usage and renewals for On-Premise servers"
                    >
                      Manage seats
                    </Link>
                  </>
                ) : null}
                {scenario === "both" ? (
                  <Link href="/subscription?tab=mytools" className="btn btn-ghost btn-sm">
                    Manage
                  </Link>
                ) : null}
              </div>
            </li>
          );
        })}
      </ul>
      {!canManage ? <p className="muted">Only Owners or Admins can license or unlock editions.</p> : null}
    </section>
  );
}
