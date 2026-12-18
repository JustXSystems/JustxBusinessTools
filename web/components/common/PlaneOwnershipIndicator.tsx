"use client";

import { planeHolds, planeScenario, type PlaneHold } from "@/lib/tool-planes";
import type { ToolCatalogSku } from "@/lib/types/subscription";
import { isOnPremDeployment } from "@/lib/deployment-mode";

export type PlaneOwnership = {
  saas: PlaneHold;
  onprem: PlaneHold;
};

/** Resolve SaaS / On-Prem holds for a tool from catalog editions (or On-Prem Host defaults). */
export function resolvePlaneOwnership(
  toolId: string,
  opts?: {
    catalog?: ReadonlyArray<
      Pick<ToolCatalogSku, "toolId"> & Partial<Pick<ToolCatalogSku, "editions" | "erp" | "licenseHeld" | "licensed">>
    > | null;
    /** True when this session is the On-Prem appliance (Host). */
    onPremHost?: boolean;
    /** Tool is entitled/runnable in the current session. */
    licensedHere?: boolean;
  },
): PlaneOwnership {
  const sku = opts?.catalog?.find((s) => s.toolId === toolId);
  if (sku?.editions || sku?.erp) {
    return planeHolds(sku);
  }
  const onPremHost = opts?.onPremHost ?? isOnPremDeployment();
  const licensedHere = opts?.licensedHere ?? Boolean(sku?.licenseHeld || sku?.licensed);
  if (onPremHost) {
    return {
      saas: { held: false, until: null },
      onprem: { held: licensedHere, until: null },
    };
  }
  return {
    saas: { held: licensedHere, until: null },
    onprem: { held: false, until: null },
  };
}

export function planeOwnershipSummary(owns: PlaneOwnership): string {
  const s = planeScenario(owns);
  if (s === "both") return "SaaS + On-Premise";
  if (s === "saas_only") return "Cloud SaaS";
  if (s === "onprem_only") return "On-Premise";
  return "Not licensed";
}

type Props = {
  ownership: PlaneOwnership;
  /** `chips` = compact green-dot pills; `inline` = full edition rows; `dots` = dots only. */
  variant?: "chips" | "inline" | "dots";
  className?: string;
  /** Hide when neither plane is held (e.g. unlicensed market cards). */
  hideWhenEmpty?: boolean;
};

/**
 * Green-dot indicators for what the organization currently holds:
 * Cloud SaaS, On-Premise, or both.
 */
export function PlaneOwnershipIndicator({
  ownership,
  variant = "chips",
  className = "",
  hideWhenEmpty = false,
}: Props) {
  const saasHeld = ownership.saas.held;
  const onpremHeld = ownership.onprem.held;
  if (hideWhenEmpty && !saasHeld && !onpremHeld) return null;

  if (variant === "dots") {
    return (
      <span
        className={`plane-own plane-own-dots ${className}`.trim()}
        title={planeOwnershipSummary(ownership)}
        aria-label={planeOwnershipSummary(ownership)}
      >
        <i className={`plane-own-dot${saasHeld ? " is-on" : ""}`} title="Cloud SaaS" />
        <i className={`plane-own-dot${onpremHeld ? " is-on" : ""}`} title="On-Premise" />
      </span>
    );
  }

  if (variant === "inline") {
    return (
      <ul className={`tm-editions is-inline ${className}`.trim()} aria-label="Current editions">
        <li className={`tm-edition${saasHeld ? " is-held" : ""}`}>
          <span className="tm-edition-dot" aria-hidden />
          <strong>Cloud SaaS</strong>
          <span>{saasHeld ? (ownership.saas.until ? `Until ${ownership.saas.until.slice(0, 10)}` : "Active") : "Not added"}</span>
        </li>
        <li className={`tm-edition${onpremHeld ? " is-held" : ""}`}>
          <span className="tm-edition-dot" aria-hidden />
          <strong>On-Premise</strong>
          <span>
            {onpremHeld
              ? ownership.onprem.until
                ? `Until ${ownership.onprem.until.slice(0, 10)}`
                : "Active"
              : "Not added"}
          </span>
        </li>
      </ul>
    );
  }

  // chips
  return (
    <span className={`plane-own plane-own-chips ${className}`.trim()} aria-label={planeOwnershipSummary(ownership)}>
      <span className={`plane-own-chip${saasHeld ? " is-on" : ""}`} title={saasHeld ? "Cloud SaaS active" : "Cloud SaaS not licensed"}>
        <i className="plane-own-dot" aria-hidden />
        SaaS
      </span>
      <span
        className={`plane-own-chip${onpremHeld ? " is-on" : ""}`}
        title={onpremHeld ? "On-Premise active" : "On-Premise not licensed"}
      >
        <i className="plane-own-dot" aria-hidden />
        On-Prem
      </span>
      {saasHeld && onpremHeld ? (
        <span className="plane-own-chip is-on is-both" title="Both editions active">
          Both
        </span>
      ) : null}
    </span>
  );
}
