"use client";

import "./settings.css";
import { useMemo, useState } from "react";
import { Alert, Button, useToast } from "@/components/bos";
import { FooterClockSettingsCard } from "@/components/layout/FooterClockSettingsCard";
import { NavLauncherSettingsCard } from "@/components/layout/NavLauncherSettingsCard";
import { WorkspaceWidthSettingsCard } from "@/components/layout/WorkspaceWidthSettingsCard";
import type { ImsSettings, ImsSettingsMeta } from "@/lib/ims/api";
import { withBomPaperSettingsDefaults } from "@/lib/ims/bom-paper";
import { PREFIX_FIELDS, PREFIX_RE, diffSettings, isValidGstin, settingsApi, unknownPlaceholders, withOpsSettingsDefaults, type SettingsPatch } from "@/lib/ims/settings";
import { Loaded, PageHeader, Stack, useIms, useImsAction, useImsData } from "../core";
import { CatalogTab, PermissionsTab } from "./AccessTabs";
import { BomSettingsTab } from "./BomSettingsTab";
import { CrmSettingsTab } from "./CrmSettingsTab";
import { DataTab } from "./DataTab";
import { EnquiriesTab } from "./EnquiriesTab";
import { BusinessTab, DocumentsTab } from "./GeneralTabs";
import { InventoryPurchasingTab } from "./InventoryPurchasingTab";
import { MapTab } from "./MapTab";
import { OperationsSupportTab } from "./OperationsSupportTab";
import type { SetDraft, SettingsErrors } from "./parts";
import { RemindersTab } from "./RemindersTab";
import { PricingFieldsTab } from "./PricingFieldsTab";
import { SalesBillingTab } from "./SalesBillingTab";
import { SettingsTabRail } from "./SettingsTabRail";
import { TeamTab } from "./TeamTab";

type Tab =
  | "business"
  | "documents"
  | "sales"
  | "pricing"
  | "inventory"
  | "bom"
  | "enquiries"
  | "crm"
  | "operations"
  | "reminders"
  | "team"
  | "permissions"
  | "catalog"
  | "map"
  | "navigation"
  | "footer"
  | "data";

const TABS: ReadonlyArray<{ value: Tab; label: string; group: string }> = [
  { value: "business", label: "Business", group: "General" },
  { value: "documents", label: "Documents & numbering", group: "General" },
  { value: "sales", label: "Sales & Billing", group: "Commerce" },
  { value: "pricing", label: "Price lists & fields", group: "Commerce" },
  { value: "inventory", label: "Inventory & Purchasing", group: "Commerce" },
  { value: "bom", label: "Bill of Materials", group: "Commerce" },
  { value: "enquiries", label: "Enquiries", group: "Commerce" },
  { value: "crm", label: "Customer Relationship Management", group: "Commerce" },
  { value: "operations", label: "Operations & Support", group: "Operations" },
  { value: "reminders", label: "Reminders & Audit", group: "Operations" },
  { value: "team", label: "Team & access", group: "Access" },
  { value: "permissions", label: "Role permissions", group: "Access" },
  { value: "catalog", label: "Catalog lists", group: "Access" },
  { value: "map", label: "Field map", group: "Workspace" },
  { value: "navigation", label: "Layout & navigation", group: "Workspace" },
  { value: "footer", label: "Footer & Clock", group: "Workspace" },
  { value: "data", label: "Data", group: "Workspace" },
];

const SAVE_KEYS: ReadonlyArray<keyof SettingsPatch> = [
  "businessName",
  "seriesCode",
  "businessType",
  "gstin",
  "baseCurrency",
  "state",
  "stateCode",
  "address",
  "phone",
  "bankUpi",
  "bankAccountName",
  "bankAccountNo",
  "bankIfsc",
  "bankName",
  "msmeRegistered",
  "msmeUdyam",
  "email",
  "fiscalYearStart",
  "retainerPrefix",
  "soPrefix",
  "soDcPrefix",
  "poPrefix",
  "invoicePrefix",
  "cnPrefix",
  "dnPrefix",
  "proformaPrefix",
  "billPrefix",
  "payrunPrefix",
  "returnPrefix",
  "checkPrefix",
  "ticketPrefix",
  "bomPrefix",
  "bomDcPrefix",
  "bomDcReturnPrefix",
  "bomPaperTemplate",
  "bomIndustryPack",
  "bomPaperTone",
  "bomPaperDensity",
  "invoicePaperDensity",
  "bomHideMargin",
  "bomConfirmNeedsApproval",
  "bomQuotationStatuses",
  "docRequiredFields",
  "quoteSettings",
  "enquirySettings",
  "moduleConfigs",
  "bomScheduleColumns",
  "poApprovalLimit",
  "invoiceApprovalLimit",
  "dunningSequences",
  "draftPoPurgeDays",
  "paymentTermsDays",
  "defaultGstRate",
  "allowNegativeStock",
  "printPackMax",
  "attachmentMaxBytes",
  "agingBreaks",
  "arPriority",
  "apDueSoonDays",
  "paymentTermPresets",
  "defaultRoundToRupee",
  "defaultRetentionPct",
  "gstRateOptions",
  "payMethods",
  "defaultPayMethod",
  "posPayMethods",
  "posRoundToRupee",
  "defaultInstallmentCount",
  "installmentEveryMonths",
  "maxInstallments",
  "reorderFallbackFactor",
  "bankMatchDefaults",
  "auditRules",
  "auditSeverityAmount",
  "dunningFirmPayWithinDays",
  "commonCurrencies",
  "exciseEnabled",
  "permissions",
  "taxonomy",
  "reminders",
  "terms",
];

/** Which tab shows each error key, so the save bar can point at it. */
const ERROR_TAB: Record<string, Tab> = {
  businessName: "business",
  seriesCode: "business",
  gstin: "business",
  baseCurrency: "business",
  dunningSequences: "reminders",
  phone: "business",
  email: "business",
  poApprovalLimit: "inventory",
  billApprovalLimit: "inventory",
  defaultCreditLimit: "inventory",
  defaultUnit: "inventory",
  stockCheckAutoApproveMax: "inventory",
  draftPoPurgeDays: "inventory",
  paymentTermsDays: "inventory",
  reorderFallbackFactor: "inventory",
  invoiceApprovalLimit: "sales",
  maxDiscountPct: "sales",
  paymentTermPresets: "sales",
  defaultRetentionPct: "sales",
  gstRateOptions: "sales",
  payMethods: "sales",
  defaultPayMethod: "sales",
  posPayMethods: "sales",
  defaultInstallmentCount: "sales",
  installmentEveryMonths: "sales",
  maxInstallments: "sales",
  quoteValidityDays: "sales",
  quoteFollowUpDays: "sales",
  quoteSalesEmail: "sales",
  quoteManagerEmail: "sales",
  bomDefaultMarginPct: "bom",
  bomDefaultValidityDays: "bom",
  closingVarianceNote: "operations",
  closingVarianceAlert: "operations",
  fieldMaxAccuracyM: "operations",
  fieldMinStepM: "operations",
  fieldMaxSpeedKmh: "operations",
  helpdeskSlaHours: "operations",
  crmHighValue: "crm",
  crmHotAmount: "crm",
  crmHotProb: "crm",
  crmAtRiskDays: "crm",
  crmServiceSla: "crm",
  crmDigestHour: "crm",
  crmWeightActivity: "crm",
  crmWeightStageAge: "crm",
  crmWeightCommittee: "crm",
  crmWeightArHealth: "crm",
  crmWeightAmount: "crm",
  crmForecastMonths: "crm",
  crmQuietStart: "crm",
  crmQuietEnd: "crm",
  crmStaleDays: "crm",
  crmSilentDays: "crm",
  crmDiscountPct: "crm",
  crmCreditInr: "crm",
  printPackMax: "documents",
  attachmentMaxBytes: "documents",
  agingBreaks: "reminders",
  arPriority: "reminders",
  apDueSoonDays: "reminders",
  bankMatchDefaults: "reminders",
  auditRules: "reminders",
  auditSeverityAmount: "reminders",
  dunningFirmPayWithinDays: "reminders",
  commonCurrencies: "business",
  categories: "catalog",
  reminders: "reminders",
  enquiryPrefix: "documents",
  quotePrefix: "documents",
  ...Object.fromEntries(PREFIX_FIELDS.map((f) => [f.key, "documents"])),
};

const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const intIn = (n: number, min: number, max: number) => Number.isInteger(n) && n >= min && n <= max;

function validate(d: ImsSettings): SettingsErrors {
  const e: SettingsErrors = {};
  if (!d.businessName.trim()) e.businessName = "Enter your business name";
  const series = String(d.seriesCode ?? "").trim();
  if (series && !/^[A-Za-z0-9]{2,8}$/.test(series)) e.seriesCode = "Use 2–8 letters or digits (e.g. MUM01)";
  if (d.gstin && !isValidGstin(d.gstin)) e.gstin = "Not a valid GSTIN";
  if (d.baseCurrency !== undefined && !/^[A-Z]{3}$/.test(d.baseCurrency.trim().toUpperCase())) e.baseCurrency = "Use a 3-letter ISO code, e.g. INR";
  if (d.email && !EMAIL_RE.test(d.email.trim())) e.email = "Not a valid email";
  if (d.phone && !/^[+\d][\d\s-]{5,39}$/.test(d.phone.trim())) e.phone = "Not a valid phone number";
  for (const f of PREFIX_FIELDS) if (!PREFIX_RE.test(d[f.key])) e[f.key] = "1–12 letters, digits or dashes";
  if (d.enquirySettings?.enquiryPrefix !== undefined && !/^[A-Za-z0-9]{1,8}$/.test(d.enquirySettings.enquiryPrefix.trim())) {
    e.enquiryPrefix = "1–8 letters or digits (e.g. ENQ)";
  }
  if (d.quoteSettings?.quotePrefix && !/^[A-Za-z0-9]{1,8}$/.test(d.quoteSettings.quotePrefix.trim())) {
    e.quotePrefix = "Leave blank for auto, or 1–8 letters/digits";
  }
  if (d.quoteSettings?.defaultValidityDays !== undefined && !intIn(d.quoteSettings.defaultValidityDays, 0, 365)) {
    e.quoteValidityDays = "Whole days, 0–365";
  }
  if (d.quoteSettings?.autoFollowUpDays !== undefined && !intIn(d.quoteSettings.autoFollowUpDays, 0, 365)) {
    e.quoteFollowUpDays = "Whole days, 0–365";
  }
  const mc = d.moduleConfigs;
  if (mc) {
    if (!mc.inventory.defaultUnit.trim() || mc.inventory.defaultUnit.trim().length > 20) e.defaultUnit = "1–20 characters";
    if (!Number.isFinite(mc.inventory.stockCheckAutoApproveMax) || mc.inventory.stockCheckAutoApproveMax < 0 || mc.inventory.stockCheckAutoApproveMax > 1e9) e.stockCheckAutoApproveMax = "Enter 0 or more";
    if (!Number.isFinite(mc.purchasing.billApprovalLimit) || mc.purchasing.billApprovalLimit < 0) e.billApprovalLimit = "Enter 0 or more";
    if (!Number.isFinite(mc.purchasing.defaultCreditLimit) || mc.purchasing.defaultCreditLimit < 0) e.defaultCreditLimit = "Enter 0 or more";
    if (!Number.isFinite(mc.sales.maxDiscountPct) || mc.sales.maxDiscountPct < 0 || mc.sales.maxDiscountPct > 100) e.maxDiscountPct = "Between 0 and 100";
    if (!Number.isFinite(mc.bom.defaultMarginPct) || mc.bom.defaultMarginPct < 0 || mc.bom.defaultMarginPct > 100) e.bomDefaultMarginPct = "Between 0 and 100";
    if (!intIn(mc.bom.defaultValidityDays, 0, 365)) e.bomDefaultValidityDays = "Whole days, 0–365";
    if (!Number.isFinite(mc.closing.varianceNoteThreshold) || mc.closing.varianceNoteThreshold < 0 || mc.closing.varianceNoteThreshold > 1e6) e.closingVarianceNote = "₹0–10,00,000";
    if (!Number.isFinite(mc.closing.varianceAlertThreshold) || mc.closing.varianceAlertThreshold < 0 || mc.closing.varianceAlertThreshold > 1e6) e.closingVarianceAlert = "₹0–10,00,000";
    if (!intIn(mc.field.maxAccuracyM, 10, 5000)) e.fieldMaxAccuracyM = "10–5000 meters";
    if (!intIn(mc.field.minStepM, 5, 1000)) e.fieldMinStepM = "5–1000 meters";
    if (!intIn(mc.field.maxSpeedKmh, 20, 500)) e.fieldMaxSpeedKmh = "20–500 km/h";
    if (!intIn(mc.helpdesk.slaHours, 1, 720)) e.helpdeskSlaHours = "Whole hours, 1–720";
    if (mc.crm) {
      if (!Number.isFinite(mc.crm.highValueWonContactInr) || mc.crm.highValueWonContactInr < 10000) e.crmHighValue = "₹10,000 or more";
      if (!Number.isFinite(mc.crm.hotDealAmountInr) || mc.crm.hotDealAmountInr < 0) e.crmHotAmount = "Enter 0 or more";
      if (!intIn(mc.crm.hotDealProbability, 0, 100)) e.crmHotProb = "0–100";
      if (!intIn(mc.crm.atRiskAfterOverdueDays, 1, 365)) e.crmAtRiskDays = "Whole days, 1–365";
      if (!intIn(mc.crm.serviceSlaHours, 1, 720)) e.crmServiceSla = "Whole hours, 1–720";
      if (!intIn(mc.crm.digestCronHourLocal, 0, 23)) e.crmDigestHour = "Hour 0–23";
      if (!intIn(mc.crm.dealScoreWeightActivity, 0, 100)) e.crmWeightActivity = "0–100";
      if (!intIn(mc.crm.dealScoreWeightStageAge, 0, 100)) e.crmWeightStageAge = "0–100";
      if (!intIn(mc.crm.dealScoreWeightCommittee, 0, 100)) e.crmWeightCommittee = "0–100";
      if (!intIn(mc.crm.dealScoreWeightArHealth, 0, 100)) e.crmWeightArHealth = "0–100";
      if (!intIn(mc.crm.dealScoreWeightAmount, 0, 100)) e.crmWeightAmount = "0–100";
      if (!intIn(mc.crm.forecastHorizonMonths, 1, 12)) e.crmForecastMonths = "1–12 months";
      if (!intIn(mc.crm.cadenceQuietHourStart, 0, 23)) e.crmQuietStart = "Hour 0–23";
      if (!intIn(mc.crm.cadenceQuietHourEnd, 0, 23)) e.crmQuietEnd = "Hour 0–23";
      if (!intIn(mc.crm.staleDealDays, 1, 365)) e.crmStaleDays = "Whole days, 1–365";
      if (!intIn(mc.crm.silentAccountDays, 1, 365)) e.crmSilentDays = "Whole days, 1–365";
      if (!Number.isFinite(mc.crm.discountApprovalPct) || mc.crm.discountApprovalPct < 0 || mc.crm.discountApprovalPct > 100) e.crmDiscountPct = "0–100 (0 = off)";
      if (!Number.isFinite(mc.crm.creditApprovalInr) || mc.crm.creditApprovalInr < 0) e.crmCreditInr = "Enter 0 or more (0 = off)";
    }
  }
  if (d.quoteSettings?.salesEmail?.trim() && !EMAIL_RE.test(d.quoteSettings.salesEmail.trim())) {
    e.quoteSalesEmail = "Not a valid email";
  }
  if (d.quoteSettings?.managerEmail?.trim() && !EMAIL_RE.test(d.quoteSettings.managerEmail.trim())) {
    e.quoteManagerEmail = "Not a valid email";
  }
  if (!Number.isFinite(d.poApprovalLimit) || d.poApprovalLimit < 0) e.poApprovalLimit = "Enter 0 or more";
  if (!Number.isFinite(d.invoiceApprovalLimit) || d.invoiceApprovalLimit < 0) e.invoiceApprovalLimit = "Enter 0 or more";
  if (!intIn(d.draftPoPurgeDays, 0, 365)) e.draftPoPurgeDays = "Whole days, 0–365";
  if (!intIn(d.paymentTermsDays, 0, 365)) e.paymentTermsDays = "Whole days, 0–365";
  if (!intIn(d.printPackMax ?? 25, 1, 200)) e.printPackMax = "Whole number, 1–200";
  if (!Number.isFinite(d.attachmentMaxBytes) || d.attachmentMaxBytes < 256 * 1024 || d.attachmentMaxBytes > 20 * 1024 * 1024) {
    e.attachmentMaxBytes = "Between 0.25 MB and 20 MB";
  }
  const breaks = d.agingBreaks ?? [];
  if (breaks.length !== 4 || breaks.some((n, i) => !Number.isInteger(n) || n < 1 || n > 3650 || (i > 0 && n <= breaks[i - 1]!))) {
    e.agingBreaks = "Enter four ascending day caps (1–3650)";
  }
  const ap = d.arPriority;
  if (!ap || !Number.isInteger(ap.critical) || !Number.isInteger(ap.high) || !Number.isInteger(ap.medium) || !(ap.critical > ap.high && ap.high > ap.medium && ap.medium >= 1)) {
    e.arPriority = "Critical > high > medium (whole days)";
  }
  if (!intIn(d.apDueSoonDays ?? 7, 1, 365)) e.apDueSoonDays = "Whole days, 1–365";
  const terms = d.paymentTermPresets ?? [];
  if (!terms.length || terms.length > 12 || terms.some((n) => !intIn(n, 0, 365))) e.paymentTermPresets = "1–12 whole-day terms, each 0–365";
  if (!Number.isFinite(d.defaultRetentionPct) || d.defaultRetentionPct < 0 || d.defaultRetentionPct > 100) e.defaultRetentionPct = "Between 0 and 100";
  const gst = d.gstRateOptions ?? [];
  if (!gst.length || gst.length > 20 || gst.some((n) => !Number.isFinite(n) || n < 0 || n > 100)) e.gstRateOptions = "1–20 rates, each 0–100";
  if (!(d.payMethods ?? []).length) e.payMethods = "Keep at least one payment method";
  else if (!(d.payMethods ?? []).includes(d.defaultPayMethod)) e.defaultPayMethod = "Pick one of the enabled methods";
  if (!(d.posPayMethods ?? []).length) e.posPayMethods = "Keep at least one counter method";
  if (!intIn(d.maxInstallments ?? 60, 1, 60)) e.maxInstallments = "Whole number, 1–60";
  if (!intIn(d.defaultInstallmentCount ?? 3, 1, Math.min(60, Number.isInteger(d.maxInstallments) ? d.maxInstallments : 60))) e.defaultInstallmentCount = "Whole number, 1 up to the maximum";
  if (!intIn(d.installmentEveryMonths ?? 1, 1, 12)) e.installmentEveryMonths = "Whole months, 1–12";
  const numIn = (n: unknown, min: number, max: number) => typeof n === "number" && Number.isFinite(n) && n >= min && n <= max;
  if (!numIn(d.reorderFallbackFactor ?? 2, 1, 20)) e.reorderFallbackFactor = "Between 1 and 20";
  const bm = d.bankMatchDefaults;
  if (bm) {
    if (!intIn(bm.windowDays, 1, 30)) e.bankMatchDefaults = "Match window: whole days, 1–30";
    else if (!intIn(bm.autoScore, 50, 100)) e.bankMatchDefaults = "Auto-match score: whole number, 50–100";
    else if (!numIn(bm.amountTolerance, 0, 10)) e.bankMatchDefaults = "Amount tolerance: ₹0–10";
  }
  const ar2 = d.auditRules;
  if (ar2) {
    if (!intIn(ar2.overdueArDays, 1, 3650) || !intIn(ar2.overdueApDays, 1, 3650)) e.auditRules = "Overdue days: whole days, 1–3650";
    else if (!intIn(ar2.unreconciledDays, 0, 365)) e.auditRules = "Unreconciled days: whole days, 0–365";
    else if (!numIn(ar2.largeAdjustment, 1, 1e9) || !numIn(ar2.largeWriteOff, 1, 1e9) || !numIn(ar2.b2cLargeLimit, 1, 1e9)) e.auditRules = "Amounts must be between ₹1 and ₹100 crore";
    else if (!numIn(ar2.gstTolerance, 0, 100)) e.auditRules = "GST tolerance: ₹0–100";
  }
  const sev = d.auditSeverityAmount;
  if (sev && !(numIn(sev.high, 1, 1e9 - 1) && numIn(sev.critical, 2, 1e9) && sev.critical > sev.high)) e.auditSeverityAmount = "Critical amount must be above the high amount";
  if (!intIn(d.dunningFirmPayWithinDays ?? 7, 1, 90)) e.dunningFirmPayWithinDays = "Whole days, 1–90";
  const cur = d.commonCurrencies;
  if (cur && (!cur.length || cur.length > 12 || cur.some((c) => !/^[A-Za-z]{3}$/.test(c)))) e.commonCurrencies = "1–12 three-letter codes, e.g. INR, USD";
  const offsets = d.reminders?.offsets;
  if (offsets) {
    const vals = Object.entries(offsets).filter(([k]) => k !== "due").map(([, v]) => v);
    if (vals.some((v) => !Number.isInteger(v) || v < -365 || v > 3650)) e.reminders = "Reminder offsets must be whole days (−365…3650)";
    else if (new Set(vals).size !== vals.length) e.reminders = "Reminder day offsets must be unique";
  }
  const names = d.taxonomy.categories.map((c) => c.name.trim().toLowerCase());
  if (names.some((n) => !n)) e.categories = "Every category needs a name";
  else if (new Set(names).size !== names.length) e.categories = "Category names must be unique";
  const badTpl = d.reminders.templates.find((t) => !t.label.trim() || !t.body.trim() || unknownPlaceholders(t.body).length > 0);
  if (badTpl) e.reminders = `“${badTpl.label || "Untitled"}” needs a name, a message and only known placeholders`;
  const lv = d.dunningSequences;
  if (!lv) {
    /* older API without dunning levels — nothing to validate */
  } else if (!lv.length) e.dunningSequences = "Keep at least one dunning level";
  else if (lv.some((l) => !/^[A-Za-z0-9_-]{1,24}$/.test(l.key.trim()))) e.dunningSequences = "Level keys use letters, digits, dashes or underscores (max 24)";
  else if (new Set(lv.map((l) => l.key.trim().toUpperCase())).size !== lv.length) e.dunningSequences = "Level keys must be unique";
  else if (lv.some((l) => !l.label.trim() || !Number.isInteger(l.minDaysOverdue) || l.minDaysOverdue < 0 || l.minDaysOverdue > 3650)) e.dunningSequences = "Every level needs a name and whole days overdue (0–3650)";
  return e;
}

export function SettingsModule() {
  const { takeIntent, settingsTabs } = useIms();
  const [intent] = useState(() => takeIntent("settings"));
  const state = useImsData(() => settingsApi.meta(), []);
  const allowedTabs = useMemo(() => {
    if (!settingsTabs || settingsTabs.length === 0) return TABS;
    const allow = new Set(settingsTabs);
    const filtered = TABS.filter((t) => allow.has(t.value));
    return filtered.length > 0 ? filtered : TABS;
  }, [settingsTabs]);
  const initialTab = allowedTabs.some((t) => t.value === intent)
    ? (intent as Tab)
    : allowedTabs[0]?.value ?? "business";

  return (
    <Loaded state={state} rows={5}>
      {(meta) => <SettingsEditor meta={meta} initialTab={initialTab} tabs={allowedTabs} />}
    </Loaded>
  );
}

function SettingsEditor({
  meta,
  initialTab,
  tabs,
}: {
  meta: ImsSettingsMeta;
  initialTab: Tab;
  tabs: ReadonlyArray<{ value: Tab; label: string; group: string }>;
}) {
  const { session, can, setSettings } = useIms();
  const { run, busy } = useImsAction();
  const { show } = useToast();
  const readOnly = !can("settings");
  const [tab, setTab] = useState<Tab>(initialTab);
  const hydrate = (s: ImsSettings) => withOpsSettingsDefaults(withBomPaperSettingsDefaults(s) as ImsSettings) as ImsSettings;
  const [base, setBase] = useState<ImsSettings>(() => hydrate(meta.settings));
  const [draft, setDraft] = useState<ImsSettings>(() => hydrate(meta.settings));
  const [showErrors, setShowErrors] = useState(false);

  const patch = diffSettings(base, draft, SAVE_KEYS);
  const changed = Object.keys(patch).length;
  const errors = validate(draft);
  const errorKeys = Object.keys(errors);
  const visibleErrors = showErrors ? errors : {};

  const set: SetDraft = (key, value) => setDraft((d) => ({ ...d, [key]: value }));

  const save = async () => {
    if (errorKeys.length) {
      setShowErrors(true);
      const first = ERROR_TAB[errorKeys[0]];
      if (first) setTab(first);
      show({ tone: "coral", title: "Fix the highlighted fields", description: errorKeys.map((k) => errors[k]).filter(Boolean).slice(0, 3).join(" · ") });
      return;
    }
    const out = await run("save", () => settingsApi.save(patch), { success: "Settings saved", description: `${changed} change${changed === 1 ? "" : "s"}` });
    if (!out) return;
    const next = hydrate(out.settings);
    setBase(next);
    setDraft(next);
    setShowErrors(false);
    setSettings(next);
  };

  const discard = () => {
    setDraft(base);
    setShowErrors(false);
  };

  const tabProps = { draft, set, errors: visibleErrors, readOnly };
  const editsTab = tab !== "team" && tab !== "data" && tab !== "map" && tab !== "navigation" && tab !== "footer";

  return (
    <Stack>
      <PageHeader title="Settings" sub={readOnly ? "You can view these settings. Ask an owner to change them." : "Business profile, numbering, team, permissions and lists used across IMS."} />
      {readOnly ? (
        <Alert tone="blue" title="View only">
          Changing settings needs the Settings permission.
        </Alert>
      ) : null}

      <SettingsTabRail<Tab> value={tab} onChange={setTab} label="Settings sections" options={tabs} />

      <div>
        {tab === "business" ? (
          <BusinessTab {...tabProps} meta={meta} />
        ) : tab === "documents" ? (
          <DocumentsTab {...tabProps} />
        ) : tab === "sales" ? (
          <SalesBillingTab {...tabProps} />
        ) : tab === "pricing" ? (
          <PricingFieldsTab readOnly={readOnly} />
        ) : tab === "inventory" ? (
          <InventoryPurchasingTab {...tabProps} />
        ) : tab === "bom" ? (
          <BomSettingsTab {...tabProps} />
        ) : tab === "enquiries" ? (
          <EnquiriesTab {...tabProps} />
        ) : tab === "crm" ? (
          <CrmSettingsTab {...tabProps} />
        ) : tab === "operations" ? (
          <OperationsSupportTab {...tabProps} />
        ) : tab === "team" ? (
          <TeamTab />
        ) : tab === "permissions" ? (
          <PermissionsTab {...tabProps} meta={meta} />
        ) : tab === "catalog" ? (
          <CatalogTab {...tabProps} />
        ) : tab === "reminders" ? (
          <RemindersTab {...tabProps} />
        ) : tab === "map" ? (
          <MapTab />
        ) : tab === "navigation" ? (
          <Stack>
            <WorkspaceWidthSettingsCard disabled={readOnly} />
            <NavLauncherSettingsCard
              disabled={readOnly}
              logoUrl={session.brand?.logoUrl ?? null}
              companyName={session.brand?.name || draft.businessName}
            />
          </Stack>
        ) : tab === "footer" ? (
          <FooterClockSettingsCard disabled={readOnly} />
        ) : (
          <DataTab />
        )}

        {!readOnly && (changed > 0 || editsTab) ? (
          <div className="ims-savebar" role="region" aria-label="Save settings">
            <span className="ims-savebar-note" aria-live="polite">
              {changed ? (
                <>
                  <strong>
                    {changed} unsaved change{changed === 1 ? "" : "s"}
                  </strong>
                  {showErrors && errorKeys.length ? <span className="ims-faint"> · {errorKeys.length} to fix</span> : null}
                </>
              ) : (
                <span className="ims-faint">All changes saved</span>
              )}
            </span>
            <span className="ims-savebar-actions">
              <Button size="sm" variant="ghost" disabled={!changed || busy === "save"} onClick={discard}>
                Discard
              </Button>
              <Button size="sm" variant="primary" icon="check" disabled={!changed || busy === "save"} onClick={save}>
                {busy === "save" ? "Saving…" : "Save changes"}
              </Button>
            </span>
          </div>
        ) : null}
      </div>
    </Stack>
  );
}

export default SettingsModule;
