"use client";

import { QuoteTaxonomyEditor } from "@/components/quote/QuoteTaxonomyEditor";
import type { ImsQuoteSettings } from "@/lib/ims/api";
import { DEFAULT_IMS_QUOTE_SETTINGS } from "@/lib/ims/quotations";
import { normalizeQuoteTaxonomy, type QuoteTaxonomy } from "@/lib/ims/quote-taxonomy";
import { SectionCard, type TabProps } from "./parts";

/** Category + For manager — first card on Sales & Billing (same data as /jbt/profile). */
export function QuoteTaxonomySettingsCard({ draft, set, readOnly }: TabProps) {
  const qs: ImsQuoteSettings = {
    ...DEFAULT_IMS_QUOTE_SETTINGS,
    ...(draft.quoteSettings ?? {}),
    termsByEngagement: { ...(draft.quoteSettings?.termsByEngagement ?? {}) },
  };
  const taxonomy = normalizeQuoteTaxonomy(qs.taxonomy);

  const patchTaxonomy = (next: QuoteTaxonomy) =>
    set("quoteSettings", { ...qs, taxonomy: normalizeQuoteTaxonomy(next) });

  return (
    <SectionCard
      title="Quotation Category & For"
      desc="Show/hide, rename, edit codes, and add/remove For under each Category. Same configuration as Business Profile → Quotations — also drives Quotation V1, Enquiries, and CRM Service."
    >
      <QuoteTaxonomyEditor
        value={taxonomy}
        disabled={readOnly}
        onChange={patchTaxonomy}
        hint="Changes save with IMS Settings and sync to Business Profile automatically."
      />
    </SectionCard>
  );
}
