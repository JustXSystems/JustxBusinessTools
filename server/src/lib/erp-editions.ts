/**
 * IMS / BOS can be held in two editions that are independent of each other:
 *   - Cloud SaaS : an active per-profile tool licence for `imsdealer` / `bos`.
 *   - On-Premise : an active org-level On-Premise licence for `ims` / `bos` (or the `suite` licence, which covers both).
 * An organization can hold either, both, or neither, so the Tool Market and My Tools must describe each edition
 * on its own and always offer whichever one is still missing.
 */

export type ErpProduct = "ims" | "bos";

export type ErpEditionHold = {
  held: boolean;
  /** Latest valid-until across the licences backing this edition (ISO), or null when open-ended / not held. */
  until: string | null;
};

export type ErpEditions = {
  product: ErpProduct;
  toolId: string;
  saas: ErpEditionHold;
  onprem: ErpEditionHold;
};

const TOOL_TO_PRODUCT: Record<string, ErpProduct> = { imsdealer: "ims", ims: "ims", bos: "bos" };
const PRODUCT_TO_TOOL: Record<ErpProduct, string> = { ims: "imsdealer", bos: "bos" };

export function erpProductOfTool(toolId: string): ErpProduct | null {
  return TOOL_TO_PRODUCT[toolId.toLowerCase()] ?? null;
}

type LicenseLike = { toolId: string; periodEnd?: string | Date | null };
type OnPremLike = { product: string; effectiveStatus: string; validUntil?: string | Date | null };

function latest(dates: Array<string | Date | null | undefined>): string | null {
  let best = 0;
  for (const d of dates) {
    if (!d) continue;
    const ms = new Date(d).getTime();
    if (!Number.isNaN(ms) && ms > best) best = ms;
  }
  return best > 0 ? new Date(best).toISOString() : null;
}

/**
 * `licenses` are the profile's ACTIVE tool licences; `onprem` the organization's On-Premise licence records
 * (any status — only `effectiveStatus === "active"` counts, so suspended / expired / revoked never read as held).
 */
export function computeErpEditions(licenses: readonly LicenseLike[], onprem: readonly OnPremLike[]): ErpEditions[] {
  return (Object.keys(PRODUCT_TO_TOOL) as ErpProduct[]).map((product) => {
    const saas = licenses.filter((l) => erpProductOfTool(l.toolId) === product);
    const prem = onprem.filter(
      (l) => l.effectiveStatus === "active" && (l.product === product || l.product === "suite"),
    );
    return {
      product,
      toolId: PRODUCT_TO_TOOL[product],
      saas: { held: saas.length > 0, until: latest(saas.map((l) => l.periodEnd)) },
      onprem: { held: prem.length > 0, until: latest(prem.map((l) => l.validUntil)) },
    };
  });
}
