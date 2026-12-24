"use client";

import Link from "next/link";
import { useOptionalSubscriptionContext } from "@/components/subscription/SubscriptionProvider";
import { planeHolds } from "@/lib/tool-planes";
import type { ToolCatalogSku } from "@/lib/types/subscription";

type OnPremHoldSku = Pick<ToolCatalogSku, "editions" | "erp"> &
  Partial<Pick<ToolCatalogSku, "licenseHeld" | "licensed" | "toolId">>;

/** True when the organization holds at least one On-Premise licence. */
export function orgHoldsOnPremLicense(catalog: ReadonlyArray<OnPremHoldSku> | null | undefined): boolean {
  return (catalog ?? []).some((sku) => planeHolds(sku).onprem.held);
}

/**
 * One Install kit entry for My Tools. Shown only when an On-Premise licence is held.
 * Per-tool SaaS / On-Premise chips stay on the tool tiles.
 */
export function MyToolsOnPremActions() {
  const catalog = useOptionalSubscriptionContext()?.subscription?.catalog ?? null;
  if (!orgHoldsOnPremLicense(catalog)) return null;

  return (
    <div className="profile-tools-onprem-actions">
      <Link href="/install-kit" className="btn btn-primary btn-sm">
        Install kit
      </Link>
      <Link
        href="/subscription?tab=billing&section=install#onprem-licenses"
        className="btn btn-ghost btn-sm"
        title="Seat usage and renewals for On-Premise servers"
      >
        Manage seats
      </Link>
    </div>
  );
}
