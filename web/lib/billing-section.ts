/** Billing tab sub-sections (U1) — deep-link via `?tab=billing&section=`. */

export type BillingSection = "payments" | "deploy" | "install" | "plans";

export const BILLING_SECTIONS: ReadonlyArray<{
  id: BillingSection;
  label: string;
  hint: string;
}> = [
  { id: "payments", label: "Payments", hint: "Invoices & receipts" },
  { id: "deploy", label: "Cloud vs On-Prem", hint: "Where new ERP runs" },
  { id: "install", label: "Install & migrate", hint: "Kit, move data, licenses" },
  { id: "plans", label: "Plans", hint: "Freemium & workspace type" },
];

export function parseBillingSection(raw: string | null | undefined): BillingSection {
  const v = (raw ?? "").trim().toLowerCase().replace(/[\s_-]+/g, "");
  if (v === "deploy" || v === "deployment" || v === "erp" || v === "edition") return "deploy";
  if (v === "install" || v === "onprem" || v === "migrate" || v === "migration" || v === "kit") return "install";
  if (v === "plans" || v === "packs" || v === "catalog" || v === "tiers" || v === "categories") return "plans";
  return "payments";
}

export type BillingNextStep = {
  title: string;
  body: string;
  ctaLabel?: string;
  /** Market tab or billing section target */
  action?: { kind: "tab"; tab: "discover" | "packs" | "checkout" } | { kind: "section"; section: BillingSection };
  tone?: "info" | "warn" | "ok";
};

type NextStepInput = {
  hasPendingPayment: boolean;
  hasPaymentHistory: boolean;
  hasErpTools: boolean;
  hasOnPremLicense: boolean;
  hasCloudErpLicense: boolean;
  billingAllowed: boolean;
};

/** Contextual “what to do next” for the Billing tab (U3). */
export function resolveBillingNextStep(input: NextStepInput): BillingNextStep {
  if (input.hasPendingPayment) {
    return {
      title: "Finish your payment",
      body: "A checkout is waiting. Complete it to activate licenses, or cancel it from the banner above.",
      ctaLabel: "Open checkout",
      action: { kind: "tab", tab: "checkout" },
      tone: "warn",
    };
  }
  if (input.hasErpTools && input.hasCloudErpLicense && !input.hasOnPremLicense && input.billingAllowed) {
    return {
      title: "Optional: run ERP on your own server",
      body: "You already have Cloud. Open Install & migrate when you want the On-Premise kit — you do not need it to keep working in the cloud.",
      ctaLabel: "Open Install & migrate",
      action: { kind: "section", section: "install" },
      tone: "info",
    };
  }
  if (input.hasOnPremLicense && input.billingAllowed) {
    return {
      title: "Manage your On-Premise servers",
      body: "Download the install kit, move data, or renew server licenses from Install & migrate.",
      ctaLabel: "Open Install & migrate",
      action: { kind: "section", section: "install" },
      tone: "ok",
    };
  }
  if (!input.hasPaymentHistory) {
    return {
      title: "No payments yet",
      body: "When you buy a tool or pack, receipts appear under Payments. Browse Discover to get started.",
      ctaLabel: "Browse tools",
      action: { kind: "tab", tab: "discover" },
      tone: "info",
    };
  }
  return {
    title: "You are up to date",
    body: "Download a receipt anytime, or adjust Cloud vs On-Prem before you add the next ERP license.",
    ctaLabel: "Review payments",
    action: { kind: "section", section: "payments" },
    tone: "ok",
  };
}
