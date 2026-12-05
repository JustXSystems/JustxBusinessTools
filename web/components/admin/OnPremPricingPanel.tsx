"use client";

import Link from "next/link";
import { useEffect, useMemo, useState } from "react";
import { AdminSection } from "@/components/admin/ui";
import { SwitchField, TextField, TextareaField } from "@/components/admin/ui/AdminFields";
import { Alert, Badge, Button, Card, FormGrid } from "@/components/bos";
import { api } from "@/lib/api";
import { bumpCommerceRevision } from "@/lib/commerce-revision";
import {
  analyzeOnPremPricing,
  DEFAULT_ONPREM_PRICING,
  type OnPremPricing,
  type OnPremSkuPricing,
} from "@/lib/types/subscription";

type Props = {
  onMessage: (msg: string) => void;
  onError: (msg: string) => void;
};

type SkuKey = "ims" | "bos" | "suite";

const SKUS: ReadonlyArray<{ key: SkuKey; label: string; hint: string }> = [
  { key: "ims", label: "IMS On-Premise", hint: "Inventory / dealer ERP on customer servers" },
  { key: "bos", label: "BOS On-Premise", hint: "Business ops suite on customer servers" },
  { key: "suite", label: "IMS + BOS Suite", hint: "Both products, one appliance (recommend slight discount)" },
];

function inr(n: number): string {
  return new Intl.NumberFormat("en-IN", { style: "currency", currency: "INR", maximumFractionDigits: 0 }).format(n);
}

function moneyStr(n: number): string {
  return String(Math.max(0, Math.round(n)));
}

function parseMoney(raw: string): number {
  const n = Number(String(raw).replace(/[, ]/g, ""));
  return Number.isFinite(n) ? Math.max(0, Math.round(n)) : 0;
}

export function OnPremPricingPanel({ onMessage, onError }: Props) {
  const [pricing, setPricing] = useState<OnPremPricing>(DEFAULT_ONPREM_PRICING);
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    setLoading(true);
    void api<{ pricing: OnPremPricing }>("/admin/subscriptions/onprem-pricing")
      .then((res) => {
        if (res.pricing) {
          setPricing({
            ...DEFAULT_ONPREM_PRICING,
            ...res.pricing,
            ims: { ...DEFAULT_ONPREM_PRICING.ims, ...res.pricing.ims },
            bos: { ...DEFAULT_ONPREM_PRICING.bos, ...res.pricing.bos },
            suite: { ...DEFAULT_ONPREM_PRICING.suite, ...res.pricing.suite },
          });
        }
      })
      .catch((err) => onError(err instanceof Error ? err.message : "Could not load On-Premise pricing"))
      .finally(() => setLoading(false));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const patchSku = (key: SkuKey, patch: Partial<OnPremSkuPricing>) => {
    setPricing((p) => ({ ...p, [key]: { ...p[key], ...patch } }));
  };

  const yearlyHints = useMemo(() => {
    const out: Record<SkuKey, string> = { ims: "", bos: "", suite: "" };
    for (const { key } of SKUS) {
      const sku = pricing[key];
      const list = sku.monthlyInr * 12;
      const save = Math.max(0, list - sku.yearlyInr);
      out[key] =
        save > 0
          ? `Saves ${inr(save)} vs 12× monthly (${Math.round((save / Math.max(1, list)) * 100)}% off)`
          : sku.yearlyInr > list
            ? `Yearly is higher than 12× monthly — check the figure`
            : `Same as 12× monthly`;
    }
    return out;
  }, [pricing]);

  const warnings = useMemo(() => analyzeOnPremPricing(pricing), [pricing]);
  const suiteVsCombo = useMemo(() => {
    const comboMo = pricing.ims.monthlyInr + pricing.bos.monthlyInr;
    const save = Math.max(0, comboMo - pricing.suite.monthlyInr);
    return { comboMo, save };
  }, [pricing]);

  const save = async () => {
    setSaving(true);
    try {
      const res = await api<{ pricing: OnPremPricing }>("/admin/subscriptions/onprem-pricing", {
        method: "PUT",
        body: JSON.stringify(pricing),
      });
      if (res.pricing) setPricing(res.pricing);
      bumpCommerceRevision();
      onMessage("On-Premise pricing saved. Customer store and install kit will use these list prices.");
    } catch (err) {
      onError(err instanceof Error ? err.message : "Could not save On-Premise pricing");
    } finally {
      setSaving(false);
    }
  };

  const reset = async () => {
    setSaving(true);
    try {
      const res = await api<{ pricing: OnPremPricing }>("/admin/subscriptions/onprem-pricing/reset", {
        method: "POST",
      });
      if (res.pricing) setPricing(res.pricing);
      bumpCommerceRevision();
      onMessage("On-Premise pricing reset to defaults (₹5k/mo · ₹50k/yr per product).");
    } catch (err) {
      onError(err instanceof Error ? err.message : "Could not reset On-Premise pricing");
    } finally {
      setSaving(false);
    }
  };

  if (loading) {
    return (
      <AdminSection title="On-Premise pricing" description="Loading list prices…">
        <p className="bos-text-muted" style={{ margin: 0, fontSize: 13 }}>
          Loading…
        </p>
      </AdminSection>
    );
  }

  return (
    <div style={{ display: "grid", gap: 16 }}>
      <AdminSection
        title="On-Premise pricing"
        description="Set list prices for IMS, BOS and Suite separately. Support and professional services stay optional add-ons."
        actions={
          <div style={{ display: "flex", gap: 8, flexWrap: "wrap" }}>
            <Button variant="secondary" disabled={saving} onClick={() => void reset()}>
              Reset defaults
            </Button>
            <Button variant="primary" disabled={saving} onClick={() => void save()}>
              {saving ? "Saving…" : "Save prices"}
            </Button>
          </div>
        }
      >
        <Alert tone="blue" title="How this works">
          Most buyers take one product (IMS or BOS). Suite is a discounted bundle (IMS+BOS monthly today ={" "}
          {inr(suiteVsCombo.comboMo)}
          {suiteVsCombo.save > 0 ? `, Suite saves ${inr(suiteVsCombo.save)}/mo` : ""}). Support and install /
          migration / SSO / training are sold separately. Issuing a license in{" "}
          <Link href="/admin/onprem-licenses">On-Prem licenses</Link> prefills seats/branches from these cards.
        </Alert>

        {warnings.map((w) => (
          <Alert key={`${w.code}-${w.message}`} tone={w.severity === "warn" ? "amber" : "blue"} title={w.severity === "warn" ? "Check this" : "Note"}>
            {w.message}
          </Alert>
        ))}

        <SwitchField
          label="Show prices on customer store & install kit"
          checked={pricing.showOnPublicStore}
          onChange={(v) => setPricing((p) => ({ ...p, showOnPublicStore: v }))}
          hint="When off, only admins see these figures. Licenses can still be issued manually."
        />
      </AdminSection>

      <div style={{ display: "grid", gap: 12, gridTemplateColumns: "repeat(auto-fit, minmax(280px, 1fr))" }}>
        {SKUS.map(({ key, label, hint }) => {
          const sku = pricing[key];
          return (
            <Card key={key} style={{ display: "grid", gap: 12, padding: 16 }}>
              <div style={{ display: "flex", justifyContent: "space-between", gap: 8, alignItems: "start" }}>
                <div>
                  <h3 style={{ margin: 0, fontSize: 15 }}>{label}</h3>
                  <p className="bos-text-muted" style={{ margin: "4px 0 0", fontSize: 12 }}>
                    {hint}
                  </p>
                </div>
                <Badge tone={sku.available ? "emerald" : "coral"}>{sku.available ? "Listed" : "Hidden"}</Badge>
              </div>
              <SwitchField
                label="Available for sale"
                checked={sku.available}
                onChange={(v) => patchSku(key, { available: v })}
              />
              <FormGrid>
                <TextField
                  label="Monthly (₹)"
                  value={moneyStr(sku.monthlyInr)}
                  onChange={(e) => patchSku(key, { monthlyInr: parseMoney(e.target.value) })}
                  inputMode="numeric"
                />
                <TextField
                  label="Yearly (₹)"
                  value={moneyStr(sku.yearlyInr)}
                  onChange={(e) => patchSku(key, { yearlyInr: parseMoney(e.target.value) })}
                  inputMode="numeric"
                  hint={yearlyHints[key]}
                />
                <TextField
                  label="Included users"
                  value={String(sku.includedUsers)}
                  onChange={(e) => patchSku(key, { includedUsers: Math.max(1, parseMoney(e.target.value) || 1) })}
                  inputMode="numeric"
                />
                <TextField
                  label="Included branches"
                  value={String(sku.includedBranches)}
                  onChange={(e) => patchSku(key, { includedBranches: Math.max(1, parseMoney(e.target.value) || 1) })}
                  inputMode="numeric"
                />
              </FormGrid>
              <p className="bos-text-muted" style={{ margin: 0, fontSize: 12 }}>
                Preview: <strong>{inr(sku.monthlyInr)}</strong>/mo · <strong>{inr(sku.yearlyInr)}</strong>/yr ·{" "}
                {sku.includedUsers} seats · {sku.includedBranches} branch{sku.includedBranches === 1 ? "" : "es"}
              </p>
            </Card>
          );
        })}
      </div>

      <AdminSection title="Support retainer (optional add-on)" description="Monthly or yearly support sold on top of the license.">
        <SwitchField
          label="Offer support add-on"
          checked={pricing.supportAvailable}
          onChange={(v) => setPricing((p) => ({ ...p, supportAvailable: v }))}
        />
        <FormGrid>
          <TextField
            label="Support label"
            value={pricing.supportLabel}
            onChange={(e) => setPricing((p) => ({ ...p, supportLabel: e.target.value }))}
          />
          <TextField
            label="Monthly (₹)"
            value={moneyStr(pricing.supportMonthlyInr)}
            onChange={(e) => setPricing((p) => ({ ...p, supportMonthlyInr: parseMoney(e.target.value) }))}
            inputMode="numeric"
          />
          <TextField
            label="Yearly (₹)"
            value={moneyStr(pricing.supportYearlyInr)}
            onChange={(e) => setPricing((p) => ({ ...p, supportYearlyInr: parseMoney(e.target.value) }))}
            inputMode="numeric"
          />
          <TextareaField
            label="Support description"
            value={pricing.supportDescription}
            onChange={(e) => setPricing((p) => ({ ...p, supportDescription: e.target.value }))}
            full
          />
        </FormGrid>
      </AdminSection>

      <AdminSection title="Professional services (one-time)" description="Quoted separately from the recurring license.">
        <SwitchField
          label="Offer services add-ons"
          checked={pricing.servicesAvailable}
          onChange={(v) => setPricing((p) => ({ ...p, servicesAvailable: v }))}
        />
        <FormGrid>
          <TextField
            label="Install / setup (₹)"
            value={moneyStr(pricing.servicesInstallInr)}
            onChange={(e) => setPricing((p) => ({ ...p, servicesInstallInr: parseMoney(e.target.value) }))}
            inputMode="numeric"
          />
          <TextField
            label="Data migration (₹)"
            value={moneyStr(pricing.servicesMigrationInr)}
            onChange={(e) => setPricing((p) => ({ ...p, servicesMigrationInr: parseMoney(e.target.value) }))}
            inputMode="numeric"
          />
          <TextField
            label="SSO setup (₹)"
            value={moneyStr(pricing.servicesSsoInr)}
            onChange={(e) => setPricing((p) => ({ ...p, servicesSsoInr: parseMoney(e.target.value) }))}
            inputMode="numeric"
          />
          <TextField
            label="Training (₹)"
            value={moneyStr(pricing.servicesTrainingInr)}
            onChange={(e) => setPricing((p) => ({ ...p, servicesTrainingInr: parseMoney(e.target.value) }))}
            inputMode="numeric"
          />
        </FormGrid>
      </AdminSection>

      <AdminSection title="Customer-facing note" description="Shown under the price cards when prices are public.">
        <TextareaField
          label="Notes"
          value={pricing.notes}
          onChange={(e) => setPricing((p) => ({ ...p, notes: e.target.value }))}
          full
          hint="e.g. GST exclusive, seat upgrades quoted separately."
        />
        <div style={{ display: "flex", justifyContent: "flex-end", gap: 8, marginTop: 8 }}>
          <Button variant="secondary" disabled={saving} onClick={() => void reset()}>
            Reset defaults
          </Button>
          <Button variant="primary" disabled={saving} onClick={() => void save()}>
            {saving ? "Saving…" : "Save prices"}
          </Button>
        </div>
      </AdminSection>
    </div>
  );
}
