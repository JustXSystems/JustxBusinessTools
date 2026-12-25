"use client";

import Link from "next/link";
import { CollectionBody } from "@/components/common/CollectionDetailsTable";
import { useIsDetailsView } from "@/components/common/CollectionViewContext";
import { CollectionViewSurface, MARKET_VIEW_FIELDS, PACK_DETAILS_COLUMNS } from "@/components/common/CollectionViewSurface";
import { MarketCartButton } from "@/components/market/MarketCartButton";
import { formatInr, resolveClientPackPrice } from "@/lib/subscription-store-helpers";
import type { BillingCycle, ProductPack, ToolCatalogSku } from "@/lib/types/subscription";

type Props = {
  packs: ProductPack[];
  catalog: ToolCatalogSku[];
  cycle: BillingCycle;
  activePack: string | null;
  isIndividual: boolean;
  billingAllowed: boolean;
  onAddPack: (pack: ProductPack) => void;
  /** Optional override when selected pack should leave the storefront for checkout. */
  onCheckout?: () => void;
};

/**
 * A pack still has something to sell when it contains a paid tool that isn't licensed yet (or is up for renewal).
 * On-Premise-only ERP holdings still count as remaining — they can buy an additive Cloud SaaS seat.
 */
export function packRemainingToolIds(pack: ProductPack, catalog: ReadonlyArray<ToolCatalogSku>): string[] {
  return pack.toolIds.filter((id) => {
    const sku = catalog.find((s) => s.toolId === id);
    if (!sku || sku.includedFree || sku.priceInr <= 0) return false;
    if (sku.erp?.onprem?.held && !sku.erp?.saas?.held) return true;
    return !sku.licensed || Boolean(sku.canConvertOrRenew);
  });
}

export function PacksTab({
  packs,
  catalog,
  cycle,
  activePack,
  isIndividual,
  billingAllowed,
  onAddPack,
  onCheckout,
}: Props) {
  if (packs.length === 0) {
    return (
      <div className="tm-empty">
        <div className="tm-empty-icon" aria-hidden>
          📦
        </div>
        <h3>No packs available right now</h3>
        <p>Bundles that save money on several tools will appear here when they’re published for your workspace.</p>
      </div>
    );
  }

  return (
    <CollectionViewSurface screen="market-packs" defaultView="medium" fields={MARKET_VIEW_FIELDS}>
      <CollectionBody
        className="tm-packs"
        columns={PACK_DETAILS_COLUMNS}
        items={packs}
        itemKey={(pack) => pack.id}
        caption="Product packs"
        sortValue={(pack, key) => {
          if (key === "tools") return pack.toolCount;
          if (key === "price") return resolveClientPackPrice(pack, cycle).priceInr;
          if (key === "remaining") return packRemainingToolIds(pack, catalog).length;
          return pack.name;
        }}
        renderItem={(pack) => (
          <PackCard
            key={pack.id}
            pack={pack}
            catalog={catalog}
            cycle={cycle}
            activePack={activePack}
            isIndividual={isIndividual}
            billingAllowed={billingAllowed}
            onAddPack={onAddPack}
            onCheckout={onCheckout}
          />
        )}
      />
    </CollectionViewSurface>
  );
}

function PackCard({
  pack,
  catalog,
  cycle,
  activePack,
  isIndividual,
  billingAllowed,
  onAddPack,
  onCheckout,
}: {
  pack: ProductPack;
  catalog: ToolCatalogSku[];
  cycle: BillingCycle;
  activePack: string | null;
  isIndividual: boolean;
  billingAllowed: boolean;
  onAddPack: (pack: ProductPack) => void;
  onCheckout?: () => void;
}) {
  const remaining = packRemainingToolIds(pack, catalog);
  const selected = activePack === pack.id;
  const priced = resolveClientPackPrice(pack, cycle);
  const blocked = isIndividual && !pack.personalCompatible;
  const names = pack.toolIds.map((id) => catalog.find((s) => s.toolId === id)?.name ?? id);
  const shown = names.slice(0, 6);
  const details = useIsDetailsView();
  const actions = (
    <footer className="tm-pack-foot">
      <span>
        {remaining.length} of {pack.toolCount} tools still to add
        {pack.discountPct > 0 ? ` · ${pack.discountPct}% pack discount` : ""}
      </span>
      {blocked ? (
        <Link href="/profile" className="btn btn-secondary btn-sm">
          Requires Business GSTIN
        </Link>
      ) : selected && remaining.length > 0 && billingAllowed ? (
        onCheckout ? (
          <button type="button" className="btn btn-primary btn-sm" onClick={onCheckout}>
            Checkout pack
          </button>
        ) : (
          <Link href="/subscription/checkout" className="btn btn-primary btn-sm">
            Checkout pack
          </Link>
        )
      ) : remaining.length === 0 || !billingAllowed ? (
        <button type="button" className="btn btn-primary btn-sm" disabled>
          {remaining.length === 0 ? "You own all of these" : "Owner/Admin only"}
        </button>
      ) : (
        <MarketCartButton inCart={false} label="Add pack to cart" onClick={() => onAddPack(pack)} />
      )}
    </footer>
  );

  if (details) {
    return (
      <tr className={selected ? "is-selected" : undefined}>
        <td>
          <strong>{pack.name}</strong>
          {pack.tagline ? <div className="cv-cell-muted">{pack.tagline}</div> : null}
        </td>
        <td className="is-num">{pack.toolCount}</td>
        <td className="is-num">
          {formatInr(priced.priceInr)}
          {priced.periodSuffix}
        </td>
        <td className="is-num">{remaining.length}</td>
        <td>{actions}</td>
      </tr>
    );
  }

  return (
    <article className={`tm-pack${selected ? " is-selected" : ""}${pack.highlighted ? " is-featured" : ""}`}>
      <header className="tm-pack-head">
        <div>
          <div className="tm-pack-title">
            <strong>{pack.name}</strong>
            {pack.highlighted ? <span className="tm-badge is-trial">Popular</span> : null}
          </div>
          {pack.tagline ? <p>{pack.tagline}</p> : null}
        </div>
        <div className="tm-pack-price">
          <strong>
            {formatInr(priced.priceInr)}
            <small>{priced.periodSuffix}</small>
          </strong>
          {priced.savingsInr > 0 ? <span>You save {formatInr(priced.savingsInr)}</span> : null}
        </div>
      </header>

      <ul className="tm-pack-tools" aria-label={`Tools in ${pack.name}`}>
        {shown.map((n, i) => (
          <li key={`${n}-${i}`}>{n}</li>
        ))}
        {names.length > shown.length ? <li className="is-more">+{names.length - shown.length} more</li> : null}
      </ul>

      {actions}
    </article>
  );
}
