"use client";

import Link from "next/link";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { flushSync } from "react-dom";
import { api, fetchProfile } from "@/lib/api";
import {
  formatQuoteMonthStamp,
  normalizePartyCode,
  normalizeQuoteNumbering,
  previewStructuredQuoteNo,
  quoteNoMatchesFormat,
} from "@jbt/shared";
import { checkPartyCodeAvailable, partyCodeTakenMessage } from "@/lib/party-code-check";
import { flashAppError, flashAppOk } from "@/lib/app-flash";
import { publicAssetUrl, withBasePath, absolutePublicAssetUrl } from "@/lib/base-path";
import { useAuth } from "@/components/auth/AuthProvider";
import { useToolName } from "@/components/config/ConfigProvider";
import { FitButton } from "@/components/common/FitButton";
import { SendToBos } from "@/components/bos-app/SendToBos";
import { useLiveRefresh, invalidateAdminData, invalidateLiveData } from "@/hooks/useLiveRefresh";
import { useToolTabSync } from "@/hooks/useToolTabSync";
import {
  buildTerms,
  CATEGORIES,
  computeTotals,
  DEFAULT_BUYBACK_LABEL,
  DEFAULT_COMPANY,
  DEFAULT_GST_NOTE,
  DEFAULT_SEND_SETTINGS,
  DEFAULT_WHATSAPP_MESSAGE,
  fillSendTemplate,
  getMissingRequiredFields,
  hasCommonDiscount,
  hasEnteredDocumentGst,
  INDIAN_STATES,
  countryHasStates,
  defaultStateForCountry,
  listCountries,
  statesForCountry,
  mergeCompanyFromBusinessProfile,
  money,
  newQuotationDraft,
  normalizeQuotation,
  normalizeSendSettings,
  numToWordsIndian,
  quotationPdfToBase64,
  renderPageBreakMarkers,
  sanitizeNumStr,
  sanitizeSignedNumStr,
  showDiscountColumnsOf,
  showGstColumnsOf,
  showGstNoteOf,
  withDocumentDiscount,
  withGstOverride,
  snapshotOf,
  templateItems,
  buildSavedQuoteListRow,
  exportSavedQuotationsExcel,
  exportSavedQuotationsPdf,
  filterSavedQuotations,
  countActiveSavedFilters,
  uniqueSavedCities,
  uniqueSavedPreparedBy,
  buildQuoteActivityTimeline,
  filterQuoteActivity,
  quoteActivityStats,
  EMPTY_SAVED_FILTERS,
  SAVED_STATUS_OPTIONS,
  suggestCustomersFromQuotations,
  mergeCustomerSuggestions,
  customerFromSuggestion,
  CUSTOMER_SUGGEST_MIN_CHARS,
  classifyQuoteAlert,
  quoteAlertMatchesFilter,
  quoteAlertFilterStats,
  countQuotationsByStatus,
  type SuggestedCustomer,
  type SavedQuoteFilters,
  type FollowUpFilter,
  type CategoryKey,
  type CompanyProfileV1,
  type EngagementKey,
  type ProfileQuoteTerms,
  type QuotationV1,
  type QuoteHistoryRow,
  type QuoteNotification,
  type QuoteStatus,
  type QuoteAlertFilter,
} from "@/lib/quotation-v1";
import { fmtRelativeTime } from "@/lib/format";
import { footerShowsSender, normalizeDocumentFooter } from "@/lib/document-footer";
import {
  coerceQuoteType,
  defaultQuoteTaxonomy,
  defaultQuoteType,
  enabledQuoteCategories,
  engagementsForCategory,
  isOtherEngagement,
  normalizeQuoteTaxonomy,
  taxonomyEngMeta,
  taxonomyTypeLabel,
  type QuoteTaxonomy,
} from "@/lib/ims/quote-taxonomy";
import { ensureGstinQuoteTaxonomy } from "@/lib/ims/justx-software-quote-taxonomy";
import { SearchableSelect } from "@/components/quote/SearchableSelect";
import {
  resolveCorporateEmailMessage,
  type BusinessProfileSendSettings,
} from "@/lib/types/business-profile";
import {
  buildQuotationEmailBodies,
  normalizeQuotationEmailTemplateId,
  summarizeQuoteLineItems,
  type QuotationEmailTemplateId,
  type QuotationEmailVars,
} from "@/lib/quotation-email-templates";
import { deliverToolArtifact, pdfBase64ToBytes } from "@/lib/artifact-delivery";
import { buildMailtoHref } from "@/lib/mailto";
import { SendViaEmailComposeModal } from "@/components/send-via/SendViaEmailComposeModal";
import { ToolPageHero } from "@/components/shell/ToolPageHero";
import { PaperFit } from "@/components/common/PaperFit";
import { ComposePreviewSplit } from "@/components/layout/ComposePreviewSplit";
import {
  ResizableColGroup,
  ResizableTh,
  useResizableTableCols,
} from "@/components/common/ResizableTableCols";
import { QGV1_LINE_COLS } from "@/lib/resizable-table-cols";
import { CollectionViewSurface, TRACKER_VIEW_FIELDS } from "@/components/common/CollectionViewSurface";
import { CustomerNameSuggest } from "./CustomerNameSuggest";
import { LineAmountReverseModal } from "./LineAmountReverseModal";
import { QuoteSheet } from "./QuoteSheet";
import "./quotation-v1.css";

type Route = "new" | "list" | "notifications" | "history" | "company";
type SendChannel = "whatsapp" | "email";

function withTypeDisplayLabel(q: QuotationV1, tax: QuoteTaxonomy): QuotationV1 {
  return {
    ...q,
    typeDisplayLabel: taxonomyTypeLabel(
      tax,
      q.category,
      q.engagement,
      q.categoryCustomLabel,
      q.engagementCustomLabel,
    ),
  };
}

function waDigits(raw: string) {
  let digits = raw.replace(/\D/g, "");
  if (!digits) return "";
  // Strip leading 0 from Indian local numbers (e.g. 09876543210).
  if (digits.length === 11 && digits.startsWith("0")) digits = digits.slice(1);
  if (digits.length === 10) return `91${digits}`;
  return digits;
}

/** Force a real file download (Chrome often opens PDF blobs in a viewer otherwise). */
function pdfBase64ToUint8(pdfBase64: string) {
  const binary = atob(pdfBase64);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) bytes[i] = binary.charCodeAt(i);
  return bytes;
}

function forceDownloadPdf(filename: string, pdfBase64: string) {
  const bytes = pdfBase64ToUint8(pdfBase64);
  const safeName = filename.toLowerCase().endsWith(".pdf") ? filename : `${filename}.pdf`;
  // octet-stream + download attr avoids inline PDF viewer on desktop browsers.
  const blob = new Blob([bytes], { type: "application/octet-stream" });
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = safeName;
  a.rel = "noopener";
  a.style.display = "none";
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  window.setTimeout(() => URL.revokeObjectURL(url), 5000);
  return new File([bytes], safeName, { type: "application/pdf" });
}

function whatsappChatUrl(phoneDigits: string, text: string) {
  // api.whatsapp.com is more reliable for ?text= prefill than wa.me after async UI work.
  return `https://api.whatsapp.com/send?phone=${encodeURIComponent(phoneDigits)}&text=${encodeURIComponent(text)}`;
}

function userDisplayName(user: { name?: string | null; email?: string } | null | undefined) {
  const name = (user?.name ?? "").trim();
  if (name) return name;
  const email = (user?.email ?? "").trim();
  if (email.includes("@")) return email.split("@")[0] || "";
  return email;
}

function userSenderContact(user: { phone?: string | null; email?: string } | null | undefined) {
  return {
    preparedByPhone: (user?.phone ?? "").trim(),
    preparedByEmail: (user?.email ?? "").trim(),
  };
}

function previewQuoteNo(
  q: QuotationV1,
  company: CompanyProfileV1,
  counters: Record<string, number>,
  taxonomy: QuoteTaxonomy = defaultQuoteTaxonomy(),
) {
  if (q.quoteNo) return q.quoteNo;
  const now = new Date();
  const yyyy = now.getFullYear();
  const mm = String(now.getMonth() + 1).padStart(2, "0");
  const key = `${q.category}-${q.engagement}-${yyyy}-${mm}`;
  const nextSeq = (counters[key] || 0) + 1;
  const seq = String(nextSeq).padStart(4, "0");
  const p = (company.quotePrefix || "QT").toUpperCase().replace(/[^A-Z0-9]/g, "").slice(0, 6) || "QT";
  const catCode =
    taxonomy.categories.find((c) => c.key === q.category)?.code ??
    (q.category in CATEGORIES
      ? CATEGORIES[q.category as keyof typeof CATEGORIES].code
      : q.category.slice(0, 3).toUpperCase());
  const numbering = normalizeQuoteNumbering(company.quoteNumbering, company.name);
  if (numbering.format === "structured") {
    return previewStructuredQuoteNo({
      settings: numbering,
      businessName: company.name,
      client: q.customer,
      categoryCode: catCode,
      dateIso: q.date || now.toISOString().slice(0, 10),
      seq: nextSeq,
    });
  }
  const engCode = taxonomyEngMeta(taxonomy, q.category, q.engagement).code;
  const stamp = formatQuoteMonthStamp(
    q.date || `${yyyy}-${mm}-01`,
    numbering.dateSeparator,
  );
  return `${p}-${catCode}/${engCode}-${stamp}-${seq}`;
}

export function QuotationGeneratorV1() {
  const { user } = useAuth();
  const productName = useToolName("quotationv1", "Quotation");
  useEffect(() => {
    document.title = productName;
  }, [productName]);
  const [route, setRoute] = useToolTabSync<Route>("quotationv1", "new");
  const [company, setCompany] = useState<CompanyProfileV1>({ ...DEFAULT_COMPANY });
  const [sendSettings, setSendSettings] = useState<BusinessProfileSendSettings>(() =>
    normalizeSendSettings(null),
  );
  const [current, setCurrent] = useState<QuotationV1>(() => newQuotationDraft());
  const lineCols = useResizableTableCols("jbt.qgv1.line", QGV1_LINE_COLS);
  const [list, setList] = useState<QuotationV1[]>([]);
  const [history, setHistory] = useState<QuoteHistoryRow[]>([]);
  const [notifications, setNotifications] = useState<QuoteNotification[]>([]);
  const [lastSaved, setLastSaved] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [bannerDismissed, setBannerDismissed] = useState(false);
  const [sendOpen, setSendOpen] = useState(false);
  const [sendChannel, setSendChannel] = useState<SendChannel>("whatsapp");
  const [waSelected, setWaSelected] = useState<string[]>([]);
  const [waExtra, setWaExtra] = useState("");
  const [waMessage, setWaMessage] = useState("");
  const [waCanAutoAttach, setWaCanAutoAttach] = useState(false);
  const [emailTo, setEmailTo] = useState("");
  const [emailCc, setEmailCc] = useState("");
  const [emailSubject, setEmailSubject] = useState("");
  const [emailMessage, setEmailMessage] = useState("");
  const [emailMessageTemplate, setEmailMessageTemplate] = useState("");
  const [emailHtml, setEmailHtml] = useState<string | null>(null);
  const [emailTemplateId, setEmailTemplateId] = useState(() =>
    normalizeQuotationEmailTemplateId(DEFAULT_SEND_SETTINGS.email.templateId),
  );
  const [emailReplyTo, setEmailReplyTo] = useState("");
  const [emailFromName, setEmailFromName] = useState("");
  const [emailFromEmail, setEmailFromEmail] = useState("");
  const [approvalLink, setApprovalLink] = useState<string | null>(null);
  const [savedFilters, setSavedFilters] = useState<SavedQuoteFilters>(EMPTY_SAVED_FILTERS);
  const [filtersExpanded, setFiltersExpanded] = useState(false);
  const [activityQuery, setActivityQuery] = useState("");
  const [alertFilter, setAlertFilter] = useState<QuoteAlertFilter>("all");
  const [alertQuery, setAlertQuery] = useState("");
  const [alertBusy, setAlertBusy] = useState(false);
  const [customerSuggestOpen, setCustomerSuggestOpen] = useState(false);
  const [customerSuggestIndex, setCustomerSuggestIndex] = useState(0);
  const [registryCustomerSuggestions, setRegistryCustomerSuggestions] = useState<SuggestedCustomer[]>([]);
  const [codeError, setCodeError] = useState<string | null>(null);
  const [reverseItemId, setReverseItemId] = useState<string | null>(null);
  /** Off-screen QuoteSheet host when exporting a saved quote that is not on the new/edit route. */
  const [pdfHostQuote, setPdfHostQuote] = useState<QuotationV1 | null>(null);
  const sheetRef = useRef<HTMLDivElement>(null);
  const preparedBySeeded = useRef(false);
  const profileTermsRef = useRef<ProfileQuoteTerms>({});
  const [quoteTaxonomy, setQuoteTaxonomy] = useState<QuoteTaxonomy>(() => defaultQuoteTaxonomy());
  const quoteTaxonomyRef = useRef<QuoteTaxonomy>(defaultQuoteTaxonomy());
  /** Business Owner force-unlock of a saved quotation's signature, with the values to restore on cancel. */
  const [signatureForce, setSignatureForce] = useState<{
    quoteId: string;
    saved: Pick<QuotationV1, "preparedBy" | "preparedByPhone" | "preparedByEmail">;
  } | null>(null);

  useEffect(() => {
    if (!sendOpen || sendChannel !== "whatsapp") return;
    const prev = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    return () => {
      document.body.style.overflow = prev;
    };
  }, [sendOpen, sendChannel]);

  const totals = useMemo(() => computeTotals(current, company), [current, company]);
  const senderFooterOn = footerShowsSender(normalizeDocumentFooter(company.documentFooter));
  const signatureForceOn = signatureForce?.quoteId === current.id;
  const signatureLocked =
    Boolean(current.quoteNo) &&
    Boolean(user) &&
    Number(current.createdByUserId) !== user?.id &&
    !signatureForceOn;
  const canForceSignature = user?.role === "owner";
  const filteredList = useMemo(
    () => filterSavedQuotations(list, company, savedFilters),
    [list, company, savedFilters],
  );
  const statusCounts = useMemo(() => countQuotationsByStatus(list), [list]);
  const pendingApprovals = useMemo(
    () => filteredList.filter((q) => q.status === "sent").length,
    [filteredList],
  );
  const pendingApprovalsTotal = useMemo(
    () => list.filter((q) => q.status === "sent").length,
    [list],
  );
  const isSaved = Boolean(current.quoteNo && snapshotOf(current) === lastSaved);
  const numbering = normalizeQuoteNumbering(company.quoteNumbering, company.name);
  const needsNumberFormatConvert =
    Boolean(current.quoteNo) &&
    !quoteNoMatchesFormat(
      current.quoteNo,
      numbering.format === "structured" ? "structured" : "legacy",
      numbering.dateSeparator,
    );
  const savedCityOptions = useMemo(() => uniqueSavedCities(list), [list]);
  const savedPreparedByOptions = useMemo(() => uniqueSavedPreparedBy(list), [list]);
  const activeFilterCount = useMemo(() => countActiveSavedFilters(savedFilters), [savedFilters]);
  const activityRows = useMemo(
    () => buildQuoteActivityTimeline(history, list),
    [history, list],
  );
  const filteredActivity = useMemo(
    () => filterQuoteActivity(activityRows, activityQuery),
    [activityRows, activityQuery],
  );
  const activityStats = useMemo(() => quoteActivityStats(filteredActivity), [filteredActivity]);
  const activityStatsAll = useMemo(() => quoteActivityStats(activityRows), [activityRows]);
  const quoteCustomerSuggestions = useMemo(
    () => suggestCustomersFromQuotations(list, current.customer.name),
    [list, current.customer.name],
  );
  const customerSuggestions = useMemo(
    () =>
      mergeCustomerSuggestions(
        current.customer.name.trim().length >= CUSTOMER_SUGGEST_MIN_CHARS ? registryCustomerSuggestions : [],
        quoteCustomerSuggestions,
      ),
    [current.customer.name, registryCustomerSuggestions, quoteCustomerSuggestions],
  );
  const reverseItem = useMemo(
    () => (reverseItemId ? current.items.find((x) => x.id === reverseItemId) ?? null : null),
    [current.items, reverseItemId],
  );

  useEffect(() => {
    const q = current.customer.name.trim();
    if (q.length < CUSTOMER_SUGGEST_MIN_CHARS) return;
    let cancelled = false;
    const t = window.setTimeout(() => {
      void api<{
        suggestions: Array<SuggestedCustomer & { id?: string }>;
      }>(`/parties/suggest?kind=customer&q=${encodeURIComponent(q)}`)
        .then((res) => {
          if (cancelled) return;
          setRegistryCustomerSuggestions(
            (res.suggestions ?? []).map((s) => ({
              key: s.id || s.key || s.phone || s.name,
              sourceQuoteId: "",
              partyId: s.id || s.partyId,
              name: s.name,
              company: s.company ?? "",
              code: s.code ?? "",
              address: s.address ?? "",
              city: s.city ?? "",
              state: s.state ?? "",
              country: s.country ?? "",
              gstin: s.gstin ?? "",
              phone: s.phone ?? "",
              email: s.email ?? "",
            })),
          );
        })
        .catch(() => {
          if (!cancelled) setRegistryCustomerSuggestions([]);
        });
    }, 220);
    return () => {
      cancelled = true;
      window.clearTimeout(t);
    };
  }, [current.customer.name]);

  useEffect(() => {
    const code = normalizePartyCode(current.customer.code);
    if (!code) {
      setCodeError(null);
      return;
    }
    let cancelled = false;
    const timer = window.setTimeout(() => {
      void checkPartyCodeAvailable(code, { exceptId: current.partyId, name: current.customer.name })
        .then((result) => {
          if (!cancelled) setCodeError(partyCodeTakenMessage(result));
        })
        .catch(() => {
          if (!cancelled) setCodeError(null);
        });
    }, 220);
    return () => {
      cancelled = true;
      window.clearTimeout(timer);
    };
  }, [current.customer.code, current.customer.name, current.partyId]);

  const applySuggestedCustomer = useCallback((s: SuggestedCustomer) => {
    setCustomerSuggestOpen(false);
    setCustomerSuggestIndex(0);
    setCurrent((q) => ({
      ...q,
      partyId: s.partyId || q.partyId,
      customer: customerFromSuggestion(s),
    }));
  }, []);

  const flash = useCallback((msg: string, kind = "ok") => {
    if (kind === "err") flashAppError(msg);
    else flashAppOk(msg);
  }, []);

  const reloadMeta = useCallback(async () => {
    const [c, h, n, q, profile] = await Promise.all([
      api<{ company: CompanyProfileV1 | null }>("/quotation-v1/company"),
      api<{ history: QuoteHistoryRow[] }>("/quotation-v1/history"),
      api<{ notifications: QuoteNotification[] }>("/quotation-v1/notifications"),
      api<{ quotations: QuotationV1[] }>("/quotation-v1"),
      fetchProfile().catch(() => null),
    ]);
    const stored = c.company ? { ...DEFAULT_COMPANY, ...c.company, logo: c.company.logo ?? null } : { ...DEFAULT_COMPANY };
    const merged = mergeCompanyFromBusinessProfile(stored, profile);
    setCompany(merged);
    setSendSettings(normalizeSendSettings(profile?.sendSettings ?? null));
    if (profile) {
      const prevTerms = profileTermsRef.current;
      const nextTerms: ProfileQuoteTerms = profile.quoteTerms ?? {};
      profileTermsRef.current = nextTerms;
      const nextTax = ensureGstinQuoteTaxonomy(profile.gstin, profile.quoteTaxonomy);
      quoteTaxonomyRef.current = nextTax;
      setQuoteTaxonomy(nextTax);
      // Align unsaved Type with enabled Category/For (hidden built-ins otherwise leave
      // the select showing a custom label while For chips stay on the old category).
      setCurrent((q) => {
        let next = q;
        if (!q.quoteNo) {
          const coerced = coerceQuoteType(nextTax, q.category, q.engagement);
          if (coerced.changed) {
            const engLabel = taxonomyEngMeta(nextTax, coerced.category, coerced.engagement).label;
            next = {
              ...q,
              category: coerced.category,
              engagement: coerced.engagement,
              categoryCustomLabel: coerced.category !== "other" ? "" : q.categoryCustomLabel,
              engagementCustomLabel: isOtherEngagement(coerced.engagement, engLabel)
                ? q.engagementCustomLabel
                : "",
              items: templateItems(coerced.category, coerced.engagement),
              notes: buildTerms(coerced.category, coerced.engagement, nextTerms),
            };
          }
        }
        // Swap in changed profile terms only on an unsaved draft whose notes haven't been edited.
        if (next.quoteNo || next.notes !== buildTerms(next.category, next.engagement, prevTerms)) {
          return next;
        }
        const notes = buildTerms(next.category, next.engagement, nextTerms);
        return notes === next.notes ? next : { ...next, notes };
      });
    }
    setHistory(h.history ?? []);
    setNotifications(n.notifications ?? []);
    setList(
      (q.quotations ?? []).flatMap((row) => {
        try {
          return [normalizeQuotation(row)];
        } catch {
          return [];
        }
      }),
    );
  }, []);

  useLiveRefresh(async () => {
    try {
      await reloadMeta();
    } catch (e) {
      flash(e instanceof Error ? e.message : "Failed to load", "err");
    }
  }, { intervalMs: 45_000, deps: [user?.businessProfileId] });

  useEffect(() => {
    const name = userDisplayName(user);
    if (!name || preparedBySeeded.current) return;
    preparedBySeeded.current = true;
    const contact = userSenderContact(user);
    setCurrent((q) => {
      if (q.quoteNo) return q;
      const preparedBy = q.preparedBy.trim() ? q.preparedBy : name;
      if (preparedBy.trim() !== name) return q;
      return {
        ...q,
        preparedBy,
        preparedByPhone: q.preparedByPhone?.trim() ? q.preparedByPhone : contact.preparedByPhone,
        preparedByEmail: q.preparedByEmail?.trim() ? q.preparedByEmail : contact.preparedByEmail,
      };
    });
  }, [user]);

  function patch(updater: (q: QuotationV1) => QuotationV1) {
    setCurrent((q) => updater({ ...q }));
  }

  function switchType(category: CategoryKey, engagement: EngagementKey) {
    if (current.status !== "draft" && current.quoteNo) {
      flash("This quotation is already saved/sent. Create a new one to change its type.", "err");
      return;
    }
    const tax = quoteTaxonomyRef.current;
    const coerced = coerceQuoteType(tax, category, engagement);
    const engLabel = taxonomyEngMeta(tax, coerced.category, coerced.engagement).label;
    setCurrent((q) => ({
      ...q,
      category: coerced.category,
      engagement: coerced.engagement,
      categoryCustomLabel: coerced.category !== "other" ? "" : q.categoryCustomLabel,
      engagementCustomLabel: isOtherEngagement(coerced.engagement, engLabel)
        ? q.engagementCustomLabel
        : "",
      items: templateItems(coerced.category, coerced.engagement),
      notes: buildTerms(coerced.category, coerced.engagement, profileTermsRef.current),
      gstOverride: { mode: "manual", cgst: 0, sgst: 0, igst: null },
    }));
  }

  async function saveQuote(markStatus?: QuotationV1["status"]) {
    const missing = getMissingRequiredFields(current);
    if (missing.length) {
      flash(`Please fill in before continuing: ${missing.join(", ")}.`, "err");
      return null;
    }
    const latestCode = await checkPartyCodeAvailable(current.customer.code, {
      exceptId: current.partyId,
      name: current.customer.name,
    }).catch(() => null);
    const taken = latestCode ? partyCodeTakenMessage(latestCode) : codeError;
    if (taken) {
      setCodeError(taken);
      flash(taken, "err");
      return null;
    }
    if (current.quoteNo && snapshotOf(current) === lastSaved && !markStatus) {
      flash(`No changes since last save — ${current.quoteNo} is already up to date.`);
      return current;
    }
    setBusy(true);
    try {
      const payload: QuotationV1 = withTypeDisplayLabel(
        {
          ...current,
          status: markStatus ?? current.status,
          companySnapshot: company,
          history: markStatus
            ? [...current.history, { ts: new Date().toISOString(), event: `Status set to ${markStatus}` }]
            : current.history,
        },
        quoteTaxonomyRef.current,
      );
      const isCreate = !current.quoteNo;
      const historyAction = isCreate
        ? "create"
        : markStatus
          ? `status:${markStatus}`
          : "update";
      const data = await api<{ quotation: QuotationV1 }>("/quotation-v1", {
        method: "POST",
        body: JSON.stringify({
          quotation: {
            ...payload,
            _catCode:
              quoteTaxonomyRef.current.categories.find((c) => c.key === payload.category)?.code ??
              (payload.category in CATEGORIES
                ? CATEGORIES[payload.category as keyof typeof CATEGORIES].code
                : payload.category.slice(0, 3).toUpperCase()),
            _engCode: taxonomyEngMeta(
              quoteTaxonomyRef.current,
              payload.category,
              payload.engagement,
            ).code,
          },
          grandTotal: computeTotals(payload, company).grand,
          historyAction,
          ...(signatureForceOn ? { forceSignature: true } : {}),
        }),
      });
      const saved = data.quotation;
      setCurrent(saved);
      setLastSaved(snapshotOf(saved));
      setSignatureForce(null);
      if (!markStatus) {
        flash(`Saved as ${saved.quoteNo}.`);
      } else if (markStatus === "submitted") {
        flash(`Status set to submitted — ${saved.quoteNo}.`);
      }
      invalidateAdminData("quotation-v1");
      await reloadMeta();
      return saved;
    } catch (e) {
      flash(e instanceof Error ? e.message : "Save failed", "err");
      return null;
    } finally {
      setBusy(false);
    }
  }

  async function convertSavedQuoteNumber() {
    if (!current.quoteNo) {
      flash("Save this quotation first.", "err");
      return;
    }
    if (snapshotOf(current) !== lastSaved) {
      flash("Save changes first, then convert the quotation number to the active format.", "err");
      return;
    }
    if (
      !window.confirm(
        `Convert ${current.quoteNo} to the active numbering format? A new quotation number will be assigned.`,
      )
    ) {
      return;
    }
    setBusy(true);
    try {
      const data = await api<{ quotation: QuotationV1; previousQuoteNo?: string; converted?: boolean }>(
        `/quotation-v1/${encodeURIComponent(current.id)}/convert-numbering`,
        {
          method: "POST",
          body: JSON.stringify({
            _catCode:
              quoteTaxonomyRef.current.categories.find((c) => c.key === current.category)?.code ??
              (current.category in CATEGORIES
                ? CATEGORIES[current.category as keyof typeof CATEGORIES].code
                : current.category.slice(0, 3).toUpperCase()),
            _engCode: taxonomyEngMeta(
              quoteTaxonomyRef.current,
              current.category,
              current.engagement,
            ).code,
          }),
        },
      );
      if (data.converted) {
        const saved = normalizeQuotation(data.quotation);
        setCurrent(saved);
        setLastSaved(snapshotOf(saved));
        flash(`Converted ${data.previousQuoteNo || current.quoteNo} to ${saved.quoteNo}.`);
      } else {
        flash(`${current.quoteNo} already uses the active numbering format.`);
      }
      invalidateAdminData("quotation-v1");
      await reloadMeta();
    } catch (e) {
      flash(e instanceof Error ? e.message : "Could not convert quotation number", "err");
    } finally {
      setBusy(false);
    }
  }

  useEffect(() => {
    if (route !== "new") return;
    const node = document.getElementById("quote-sheet");
    if (!node) return;
    const timer = window.setTimeout(() => {
      renderPageBreakMarkers(node, withTypeDisplayLabel(current, quoteTaxonomyRef.current));
    }, 60);
    return () => {
      window.clearTimeout(timer);
      node.querySelectorAll(".page-break-marker").forEach((m) => m.remove());
    };
  }, [route, current, company, totals]);

  async function buildPdfPayload(
    q: QuotationV1,
    opts?: { requireClean?: boolean },
  ): Promise<{ filename: string; pdfBase64: string } | null> {
    if (!q.quoteNo) {
      flash("Please Save this quotation first.", "err");
      return null;
    }
    if (opts?.requireClean && snapshotOf(q) !== lastSaved) {
      flash("Please Save this quotation first — pending edits must be saved.", "err");
      return null;
    }
    let node: HTMLElement | null = null;
    for (let i = 0; i < 25; i++) {
      node = document.getElementById("quote-sheet");
      if (node && node.offsetWidth >= 200 && node.scrollHeight >= 40) break;
      await new Promise((r) => window.setTimeout(r, 40));
    }
    if (!node) throw new Error("Preview not ready");
    const fit = node.closest(".paper-fit, .qgv1-preview-fit");
    fit?.classList.add("is-exporting");
    try {
      // Refresh markers after forced export width so geometry matches the PDF.
      await new Promise((r) => requestAnimationFrame(() => setTimeout(r, 30)));
      const stamped = withTypeDisplayLabel(q, quoteTaxonomyRef.current);
      renderPageBreakMarkers(node, stamped);
      return await quotationPdfToBase64(stamped, company);
    } finally {
      fit?.classList.remove("is-exporting");
      // Restore preview markers at live layout width.
      window.setTimeout(() => {
        const live = document.getElementById("quote-sheet");
        if (live) renderPageBreakMarkers(live, withTypeDisplayLabel(q, quoteTaxonomyRef.current));
      }, 40);
    }
  }

  /** Local PDF download only — does not push to Company document delivery. */
  async function downloadPdf(q: QuotationV1, opts?: { requireClean?: boolean }) {
    setBusy(true);
    const normalized = normalizeQuotation(q);
    const sheetLive =
      route === "new" && current.id === normalized.id
        ? document.getElementById("quote-sheet")
        : null;
    try {
      if (!sheetLive) {
        flushSync(() => {
          setPdfHostQuote(normalized);
        });
        await new Promise<void>((resolve) => {
          requestAnimationFrame(() => {
            window.setTimeout(() => resolve(), 80);
          });
        });
      }
      const payload = await buildPdfPayload(normalized, {
        requireClean: opts?.requireClean ?? false,
      });
      if (!payload) return;
      forceDownloadPdf(payload.filename, payload.pdfBase64);
      flash(`Downloaded ${payload.filename}.`);
    } catch (e) {
      flash(e instanceof Error ? e.message : "PDF download failed", "err");
    } finally {
      setPdfHostQuote(null);
      setBusy(false);
    }
  }

  /** Save as submitted and deliver a copy per Company document delivery (no local download). */
  async function submitQuote() {
    const saved = await saveQuote("submitted");
    if (!saved) return;
    setBusy(true);
    try {
      const payload = await buildPdfPayload(saved, { requireClean: false });
      if (!payload) return;
      const result = await deliverToolArtifact({
        toolId: "quotation-v1",
        filename: payload.filename.toLowerCase().endsWith(".pdf")
          ? payload.filename
          : `${payload.filename}.pdf`,
        bytes: pdfBase64ToBytes(payload.pdfBase64),
        mimeType: "application/pdf",
        companyOnly: true,
        meta: { quoteNo: saved.quoteNo, quotationId: saved.id, status: "submitted" },
      });
      const summary = result.message || "Submitted.";
      await pushNotif(
        saved.id,
        result.cloudOk
          ? `Quotation ${saved.quoteNo} submitted — ${summary}`
          : `Quotation ${saved.quoteNo} submitted, but company delivery failed — ${summary}`,
      );
      flash(
        result.cloudOk
          ? `Submitted. ${summary}`
          : `Submitted, but delivery failed. ${summary}`,
        result.cloudOk === false ? "err" : undefined,
      );
    } catch (e) {
      flash(e instanceof Error ? e.message : "Submit failed", "err");
    } finally {
      setBusy(false);
    }
  }

  function validateSaved(q: QuotationV1, opts?: { requireClean?: boolean }) {
    const missing = getMissingRequiredFields(q);
    if (missing.length) {
      flash(`Please fill in before continuing: ${missing.join(", ")}.`, "err");
      return false;
    }
    if (!q.quoteNo) {
      flash("Please Save this quotation first.", "err");
      return false;
    }
    const requireClean = opts?.requireClean !== false;
    if (requireClean && snapshotOf(q) !== lastSaved) {
      flash("Please Save this quotation first — pending edits must be saved.", "err");
      return false;
    }
    return true;
  }

  function messageVars(q: QuotationV1): QuotationEmailVars {
    const t = computeTotals(q, company);
    const quoteLink =
      typeof window !== "undefined" && q.approvalToken
        ? `${window.location.origin}${withBasePath(`/q/${q.approvalToken}`)}`
        : "";
    const flatAddress = (company.address || "")
      .replace(/\r\n/g, "\n")
      .split(/\n+/)
      .map((s) => s.replace(/\s+/g, " ").trim())
      .filter(Boolean)
      .join(", ");
    const state = (company.state || "").trim();
    const address =
      state && flatAddress.toLowerCase().includes(state.toLowerCase())
        ? flatAddress
        : [flatAddress, state].filter(Boolean).join(", ");
    const { lineItems, moreItemsCount } = summarizeQuoteLineItems(q.items);
    const placeholders: Record<string, string> = {
      customerName: q.customer.name || "Customer",
      quoteNo: q.quoteNo || "",
      typeLabel: taxonomyTypeLabel(
        quoteTaxonomyRef.current,
        q.category,
        q.engagement,
        q.categoryCustomLabel,
        q.engagementCustomLabel,
      ),
      date: q.date,
      validTill: q.validTill,
      grandTotal: money(t.grand),
      grandTotalWords: numToWordsIndian(t.grand),
      companyName: company.name,
      companyPhone: company.phone,
      companyEmail: company.email || "",
      companyAddress: address,
      companyGstin: company.gstin || "",
      quoteLink,
      LoggedinUserName: userDisplayName(user),
      LogginUserPhonenumber: (user?.phone ?? "").trim(),
    };
    return {
      customerName: placeholders.customerName,
      quoteNo: placeholders.quoteNo,
      typeLabel: placeholders.typeLabel,
      date: placeholders.date,
      validTill: placeholders.validTill,
      grandTotal: placeholders.grandTotal,
      grandTotalWords: placeholders.grandTotalWords,
      companyName: placeholders.companyName,
      companyPhone: placeholders.companyPhone,
      companyEmail: placeholders.companyEmail,
      companyAddress: placeholders.companyAddress,
      companyGstin: placeholders.companyGstin,
      quoteLink: placeholders.quoteLink,
      LoggedinUserName: placeholders.LoggedinUserName,
      LogginUserPhonenumber: placeholders.LogginUserPhonenumber,
      logoUrl: company.logo
        ? absolutePublicAssetUrl(
            company.logo,
            typeof window !== "undefined" ? window.location.origin : "",
          )
        : "",
      accentColor: company.documentAccentColor || "",
      lineItems,
      moreItemsCount,
    };
  }

  function buildEmailBodiesFromTemplate(
    q: QuotationV1,
    templateId: QuotationEmailTemplateId,
    messageTemplate: string,
  ) {
    const send = normalizeSendSettings(sendSettings);
    const vars = messageVars(q);
    return buildQuotationEmailBodies({
      templateId,
      vars,
      customPlainMessage:
        templateId === "plain"
          ? messageTemplate
          : send.email.message || DEFAULT_SEND_SETTINGS.email.message,
      customCorporateMessage:
        templateId === "corporate"
          ? messageTemplate
          : resolveCorporateEmailMessage(send.email),
    });
  }

  function emailPlaceholders(vars: QuotationEmailVars): Record<string, string> {
    return {
      customerName: vars.customerName,
      quoteNo: vars.quoteNo,
      typeLabel: vars.typeLabel,
      date: vars.date,
      validTill: vars.validTill,
      grandTotal: vars.grandTotal,
      grandTotalWords: vars.grandTotalWords,
      companyName: vars.companyName,
      companyPhone: vars.companyPhone,
      companyEmail: vars.companyEmail || "",
      companyAddress: vars.companyAddress || "",
      companyGstin: vars.companyGstin || "",
      quoteLink: vars.quoteLink || "",
      LoggedinUserName: userDisplayName(user),
      LogginUserPhonenumber: (user?.phone ?? "").trim(),
    };
  }

  function buildWhatsAppText(q: QuotationV1) {
    const send = normalizeSendSettings(sendSettings);
    const vars = messageVars(q);
    const tpl =
      send.whatsappMessage?.trim() ||
      DEFAULT_WHATSAPP_MESSAGE ||
      send.email.message ||
      DEFAULT_SEND_SETTINGS.email.message;
    return fillSendTemplate(tpl, emailPlaceholders(vars));
  }

  async function openSendModal(channel: SendChannel) {
    const missing = getMissingRequiredFields(current);
    if (missing.length) {
      flash(`Please fill in before continuing: ${missing.join(", ")}.`, "err");
      return;
    }
    // Persist first so the public /q/{token} link resolves for corporate CTA.
    const saved = await saveQuote();
    if (!saved?.approvalToken) {
      flash("Could not prepare a public quotation link. Please Save and try again.", "err");
      return;
    }
    const send = normalizeSendSettings(sendSettings);
    const vars = messageVars(saved);
    const ph = emailPlaceholders(vars);
    const customerPhone = saved.customer.phone.replace(/\D/g, "");
    const defaults = [
      ...(customerPhone ? [`customer:${customerPhone}`] : []),
      ...send.whatsappNumbers.filter((n) => n.phone).map((n) => n.id),
    ];
    setWaSelected(defaults);
    setWaExtra("");
    setWaMessage(
      fillSendTemplate(send.whatsappMessage?.trim() || DEFAULT_WHATSAPP_MESSAGE, ph),
    );
    setEmailTo(send.email.to.trim() || saved.customer.email || "");
    const ccConfigured = send.email.cc.trim();
    setEmailCc(
      ccConfigured ||
        [company.salesEmail, company.managerEmail].filter(Boolean).join(", "),
    );
    setEmailSubject(
      fillSendTemplate(send.email.subject || DEFAULT_SEND_SETTINGS.email.subject, ph),
    );
    const templateId = normalizeQuotationEmailTemplateId(send.email.templateId);
    setEmailTemplateId(templateId);
    const messageTemplate =
      templateId === "corporate"
        ? resolveCorporateEmailMessage(send.email)
        : send.email.message || DEFAULT_SEND_SETTINGS.email.message;
    setEmailMessageTemplate(messageTemplate);
    const bodies = buildEmailBodiesFromTemplate(saved, templateId, messageTemplate);
    setEmailMessage(bodies.text);
    setEmailHtml(bodies.html ?? null);
    const replyTo =
      send.email.replyTo.trim() ||
      company.salesEmail.trim() ||
      company.email.trim() ||
      "";
    setEmailReplyTo(replyTo);
    setEmailFromName(company.name || "");
    setEmailFromEmail(company.salesEmail.trim() || company.email.trim() || "");
    setSendChannel(channel);
    setSendOpen(true);
    if (channel === "whatsapp") {
      void api<{ canAutoAttach?: boolean }>("/quotation-v1/send/whatsapp/status")
        .then((s) => setWaCanAutoAttach(Boolean(s.canAutoAttach)))
        .catch(() => setWaCanAutoAttach(false));
    }
  }

  async function submitQuotationEmail() {
    if (!emailTo.trim()) {
      flash("Enter an email To address.", "err");
      return;
    }
    setBusy(true);
    try {
      let pdf: { filename: string; pdfBase64: string } | null = null;
      try {
        pdf = await buildPdfPayload(current);
      } catch {
        pdf = null;
      }
      const result = await api<{
        ok: boolean;
        delivered: boolean;
        via: string;
        outboxId?: string;
        hint?: string;
      }>("/quotation-v1/send/email", {
        method: "POST",
        body: JSON.stringify({
          to: emailTo.trim(),
          cc: emailCc.trim(),
          subject: emailSubject.trim(),
          message: emailMessage,
          html: emailHtml || undefined,
          templateId: emailTemplateId,
          replyTo: emailReplyTo.trim() || undefined,
          fromName: emailFromName.trim() || undefined,
          fromEmail: emailFromEmail.trim() || undefined,
          quotationId: current.id,
          quoteNo: current.quoteNo,
          filename: pdf?.filename,
          pdfBase64: pdf?.pdfBase64,
        }),
      });
      invalidateLiveData("email-outbox");
      if (!result.delivered) {
        let openedViaOutlook = false;
        if (result.outboxId && (emailHtml || pdf?.pdfBase64)) {
          try {
            const { openOutboxInOutlook } = await import("@/lib/email-outbox");
            const r = await openOutboxInOutlook(result.outboxId);
            openedViaOutlook = Boolean(r.ok);
            if (!r.ok && emailHtml) {
              flash(
                r.error ||
                  "Could not open Outlook with HTML. Start the Sync Center agent and use classic Outlook, or Email Outbox → Open in Outlook.",
                "err",
              );
            }
          } catch {
            openedViaOutlook = false;
          }
        }
        if (!openedViaOutlook && pdf?.pdfBase64) {
          try {
            const { pdfBase64ToBytes } = await import("@/lib/artifact-delivery");
            const bytes = pdfBase64ToBytes(pdf.pdfBase64);
            const blob = new Blob([bytes as BlobPart], { type: "application/pdf" });
            const url = URL.createObjectURL(blob);
            const a = document.createElement("a");
            a.href = url;
            a.download = pdf.filename || "quotation.pdf";
            a.click();
            window.setTimeout(() => URL.revokeObjectURL(url), 5000);
          } catch {
            /* continue */
          }
        }
        if (!openedViaOutlook && !emailHtml) {
          window.location.href = buildMailtoHref({
            to: emailTo.trim(),
            cc: emailCc.trim(),
            subject: emailSubject.trim(),
            body: emailMessage,
          });
        }
      }
      await saveQuote("sent");
      await pushNotif(
        current.id,
        result.delivered
          ? `Quotation ${current.quoteNo} emailed to ${emailTo.trim()}.`
          : `Quotation ${current.quoteNo} queued in Email Outbox for ${emailTo.trim()}.`,
      );
      setSendOpen(false);
      flash(
        result.delivered
          ? "Email handed off to your email webhook."
          : emailHtml
            ? result.hint ||
              "Saved to Email Outbox. Corporate HTML opens in Outlook via the desktop agent (mailto is plain text only)."
            : result.hint ||
              "Saved to Email Outbox. Open mail app or Open in Outlook from Email Outbox; attach the PDF if needed.",
      );
    } catch (e) {
      flash(e instanceof Error ? e.message : "Email send failed", "err");
    } finally {
      setBusy(false);
    }
  }

  function collectWhatsAppRecipients() {
    const send = normalizeSendSettings(sendSettings);
    const entries: Array<{ phone: string; label: string }> = [];
    for (const key of waSelected) {
      if (key.startsWith("customer:")) {
        const raw = key.slice("customer:".length);
        const phone = waDigits(raw);
        if (phone) {
          entries.push({
            phone,
            label: current.customer.name ? `Customer (${current.customer.name})` : "Customer",
          });
        }
      } else {
        const row = send.whatsappNumbers.find((n) => n.id === key);
        if (row?.phone) {
          const phone = waDigits(row.phone);
          if (phone) entries.push({ phone, label: row.label || row.phone });
        }
      }
    }
    for (const part of waExtra.split(/[,;\n]+/)) {
      const phone = waDigits(part);
      if (phone) entries.push({ phone, label: phone });
    }
    const seen = new Set<string>();
    return entries.filter((e) => {
      if (seen.has(e.phone)) return false;
      seen.add(e.phone);
      return true;
    });
  }

  async function pushNotif(quotationId: string, message: string) {
    await api("/quotation-v1/notifications", {
      method: "POST",
      body: JSON.stringify({ quotationId, message }),
    });
    invalidateAdminData("quotation-v1");
    await reloadMeta();
  }

  async function exportHistoryExcel() {
    const XLSX = await import("xlsx");
    const rows = activityRows.map((h) => ({
      When: h.savedAtLabel,
      Action: h.actionLabel,
      "Q No.": h.quoteNo || "(unsaved)",
      Customer: h.customerName,
      Type: h.typeLabel,
      Status: h.status,
      Amount: h.grand,
      "Amount change": h.amountDelta != null ? h.amountDelta : "",
      "Prepared by": h.preparedBy ?? "",
      "Quote on file": h.quoteExists ? "Yes" : "Deleted / log only",
    }));
    const ws = XLSX.utils.json_to_sheet(rows);
    const wb = XLSX.utils.book_new();
    XLSX.utils.book_append_sheet(wb, ws, "History");
    XLSX.writeFile(wb, "quotation-history.xlsx");
    flash("History Excel downloaded.");
  }

  async function exportSavedExcel() {
    if (!filteredList.length) {
      flash("No quotations to export.", "err");
      return;
    }
    try {
      await exportSavedQuotationsExcel(filteredList, company);
      flash(
        activeFilterCount
          ? `Excel downloaded (${filteredList.length} filtered).`
          : "Saved quotations Excel downloaded.",
      );
    } catch (e) {
      flash(e instanceof Error ? e.message : "Excel export failed", "err");
    }
  }

  async function exportSavedPdf() {
    if (!filteredList.length) {
      flash("No quotations to export.", "err");
      return;
    }
    try {
      await exportSavedQuotationsPdf(filteredList, company);
      flash(
        activeFilterCount
          ? `PDF downloaded (${filteredList.length} filtered).`
          : "Saved quotations PDF downloaded.",
      );
    } catch (e) {
      flash(e instanceof Error ? e.message : "PDF export failed", "err");
    }
  }

  function patchSavedFilters(patch: Partial<SavedQuoteFilters>) {
    setSavedFilters((prev) => ({ ...prev, ...patch }));
  }

  function toggleSavedStatus(status: QuoteStatus) {
    setSavedFilters((prev) => {
      const has = prev.statuses.includes(status);
      return {
        ...prev,
        statuses: has ? prev.statuses.filter((s) => s !== status) : [...prev.statuses, status],
      };
    });
  }

  function statusPillClass(status: QuotationV1["status"]) {
    if (status === "approved" || status === "submitted") return "success";
    if (status === "rejected") return "danger";
    if (status === "sent") return "warning";
    return "neutral";
  }

  const unread = notifications.filter((n) => !n.read).length;

  const alertRows = useMemo(() => {
    const q = alertQuery.trim().toLowerCase();
    return notifications
      .map((n) => {
        const meta = classifyQuoteAlert(n.message);
        const quote = list.find((x) => x.id === n.quotationId);
        return { n, meta, quote };
      })
      .filter(({ n, meta }) => {
        if (
          !quoteAlertMatchesFilter(alertFilter, {
            read: n.read,
            kind: meta.kind,
            actionable: meta.actionable,
          })
        ) {
          return false;
        }
        if (!q) return true;
        const hay = `${n.message} ${n.quotationId} ${list.find((x) => x.id === n.quotationId)?.quoteNo ?? ""}`.toLowerCase();
        return hay.includes(q);
      });
  }, [notifications, alertFilter, alertQuery, list]);

  const alertStats = useMemo(() => quoteAlertFilterStats(notifications), [notifications]);

  async function markAlertRead(id: string) {
    setAlertBusy(true);
    try {
      await api(`/quotation-v1/notifications/${id}/read`, { method: "POST" });
      await reloadMeta();
    } finally {
      setAlertBusy(false);
    }
  }

  async function markAllAlertsRead() {
    if (!unread) return;
    setAlertBusy(true);
    try {
      await api("/quotation-v1/notifications/read-all", { method: "POST" });
      await reloadMeta();
      flash("All alerts marked read.");
    } catch (e) {
      flash(e instanceof Error ? e.message : "Could not mark alerts read", "err");
    } finally {
      setAlertBusy(false);
    }
  }

  const NAV: Array<{ id: Route; label: string; hint: string; hidden?: boolean }> = [
    { id: "new", label: "Compose", hint: "Build a quote" },
    { id: "list", label: "Saved", hint: "Open & manage" },
    { id: "notifications", label: "Alerts", hint: "Approvals & sends" },
    { id: "history", label: "Activity", hint: "Save audit", hidden: history.length === 0 },
    { id: "company", label: "Company", hint: "Profile · bank · fonts · signature" },
  ];

  useEffect(() => {
    if (route !== "history" || history.length > 0) return;
    const t = window.setTimeout(() => setRoute("list"), 0);
    return () => window.clearTimeout(t);
  }, [route, history.length]);

  function openQuotationById(quotationId: string) {
    const q = list.find((x) => x.id === quotationId);
    if (!q) {
      flash("This quotation was deleted — only the audit log remains.", "err");
      return;
    }
    const full = normalizeQuotation(q);
    setCurrent(full);
    setLastSaved(snapshotOf(full));
    setCustomerSuggestOpen(false);
    setRoute("new");
  }

  return (
    <div className="qgv1-root tool-workspace qgv1-root-shell">
      <ToolPageHero
        eyebrow="Sales · Documents"
        title={productName}
        subtitle="Draft · submit to company delivery · PDF · WhatsApp / Email"
        meta={
          <>
            {user?.role ? (
              <span className="tool-shell-chip">
                {user.role.charAt(0).toUpperCase()}
                {user.role.slice(1)}
              </span>
            ) : null}
            {user?.email ? (
              <span className="tool-shell-chip tool-shell-chip-muted" title={user.email}>
                {user.email}
              </span>
            ) : null}
          </>
        }
        actions={
          route === "new" ? (
            <button
              type="button"
              className="btn btn-secondary btn-sm"
              onClick={() => {
                preparedBySeeded.current = true;
                const tax = quoteTaxonomyRef.current;
                const { category, engagement } = defaultQuoteType(tax);
                setCurrent({
                  ...newQuotationDraft(
                    category,
                    engagement,
                    userDisplayName(user),
                    profileTermsRef.current,
                    engagementsForCategory(tax, category),
                  ),
                  ...userSenderContact(user),
                });
                setLastSaved(null);
                setCustomerSuggestOpen(false);
              }}
            >
              New draft
            </button>
          ) : null
        }
      />

      <nav className="qgv1-seg tool-seg-nav" aria-label="Quotation sections">
        {NAV.filter((item) => !item.hidden).map((item) => {
          const badge =
            item.id === "list" && list.length
              ? list.length
              : item.id === "notifications" && unread
                ? unread
                : item.id === "history" && history.length
                  ? history.length
                  : 0;
          return (
            <button
              key={item.id}
              type="button"
              className={`qgv1-seg-item ${route === item.id ? "active" : ""}`}
              onClick={() => {
                setRoute(item.id);
              }}
            >
              <span className="qgv1-seg-label">{item.label}</span>
              <span className="qgv1-seg-hint">{item.hint}</span>
              {badge ? <span className="qgv1-badge">{badge}</span> : null}
            </button>
          );
        })}
      </nav>

      <main className="qgv1-main">
        {route === "new" ? (
          <ComposePreviewSplit
            className="qgv1-workspace qgv1-compose-shell preview-workspace"
            storageKey="jbt.qgv1.split"
            composeLabel="Composer"
            previewLabel="PDF preview"
            compose={
            <div className="qgv1-editor qgv1-compose preview-editor">
            <div className="qgv1-page-head qgv1-compose-head">
              <div>
                <h1>Compose</h1>
                <p className="qgv1-compose-lede">
                  Save draft · Submit · PDF · WhatsApp / Email — preview updates live.
                </p>
              </div>
            </div>

            <div className="qgv1-compose-bar" aria-label="Quote summary">
              <span className="qgv1-compose-bar-no mono" title="Quotation number">
                {previewQuoteNo(current, company, {}, quoteTaxonomy)}
              </span>
              {needsNumberFormatConvert ? (
                <button
                  type="button"
                  className="btn btn-secondary btn-sm qgv1-compose-convert-format"
                  disabled={busy}
                  onClick={() => void convertSavedQuoteNumber()}
                >
                  Convert to active format
                </button>
              ) : null}
              <span className="qgv1-compose-bar-total">₹{money(totals.grand)}</span>
              <span className={`qgv1-compose-bar-status is-${current.status}`}>{current.status}</span>
            </div>

            {!bannerDismissed ? (
              <div className="qgv1-banner">
                <button type="button" className="qgv1-banner-x" onClick={() => setBannerDismissed(true)}>
                  ✕
                </button>
                <b>Workflow:</b> Fill required fields → <b>Save</b> (draft) → <b>Submit</b> (company delivery) →{" "}
                <b>Download PDF</b> when you need the file, or <b>WhatsApp</b> / <b>Email</b> to send the message.
              </div>
            ) : null}

            <section className="qgv1-card qgv1-card-compact">
              <h3>Type</h3>
              <div className="qgv1-compose-type qgv1-compose-type-dropdowns">
                <label className="field qgv1-compose-type-cat">
                  <span>Category *</span>
                  <SearchableSelect
                    aria-label="Category"
                    className="qgv1-search-select"
                    inputClassName="qgv1-cat"
                    placeholder="Search category…"
                    value={current.category}
                    options={enabledQuoteCategories(quoteTaxonomy).map((c) => ({
                      value: c.key,
                      label: c.label,
                      searchText: c.code,
                    }))}
                    onChange={(key) => switchType(key as CategoryKey, current.engagement)}
                  />
                </label>
                <label className="field qgv1-compose-type-for">
                  <span>For *</span>
                  <SearchableSelect
                    aria-label="Quotation For"
                    className="qgv1-search-select"
                    inputClassName="qgv1-cat"
                    placeholder="Search quotation for…"
                    value={current.engagement}
                    options={engagementsForCategory(quoteTaxonomy, current.category).map((k) => {
                      const meta = taxonomyEngMeta(quoteTaxonomy, current.category, k);
                      return { value: k, label: meta.label, searchText: meta.code };
                    })}
                    onChange={(key) => switchType(current.category, key as EngagementKey)}
                  />
                </label>
                {current.category === "other" ? (
                  <label className="field qgv1-compose-type-custom">
                    <span>Custom label</span>
                    <input
                      className="qgv1-input"
                      placeholder="e.g. Water Heater, CCTV…"
                      value={current.categoryCustomLabel}
                      onChange={(e) => patch((q) => ({ ...q, categoryCustomLabel: e.target.value }))}
                    />
                  </label>
                ) : null}
                {isOtherEngagement(
                  current.engagement,
                  taxonomyEngMeta(quoteTaxonomy, current.category, current.engagement).label,
                ) ? (
                  <label className="field qgv1-compose-type-custom">
                    <span>Other details *</span>
                    <input
                      className="qgv1-input"
                      placeholder="Describe the work / scope…"
                      value={current.engagementCustomLabel}
                      onChange={(e) => patch((q) => ({ ...q, engagementCustomLabel: e.target.value }))}
                    />
                  </label>
                ) : null}
              </div>
            </section>

            <section className="qgv1-card qgv1-card-compact">
              <h3>Details</h3>
              <div className="qgv1-compose-meta-grid">
                <label className="field">
                  <span>Date</span>
                  <input
                    type="date"
                    value={current.date}
                    onChange={(e) => patch((q) => ({ ...q, date: e.target.value }))}
                  />
                </label>
                <label className="field">
                  <span>Valid till</span>
                  <input
                    type="date"
                    value={current.validTill}
                    onChange={(e) => patch((q) => ({ ...q, validTill: e.target.value }))}
                  />
                </label>
                <label className="field">
                  <span>Follow-up</span>
                  <input
                    type="date"
                    value={current.followUpDate || ""}
                    onChange={(e) => patch((q) => ({ ...q, followUpDate: e.target.value }))}
                  />
                </label>
                <label className="field">
                  <span>Prepared by *</span>
                  <input
                    value={current.preparedBy}
                    readOnly={signatureLocked}
                    onChange={(e) => patch((q) => ({ ...q, preparedBy: e.target.value }))}
                    placeholder="Your name"
                  />
                </label>
                {senderFooterOn ? (
                  <>
                    <label className="field" title="Printed in the quotation footer">
                      <span>Sender mobile</span>
                      <input
                        type="tel"
                        value={current.preparedByPhone ?? ""}
                        readOnly={signatureLocked}
                        onChange={(e) => patch((q) => ({ ...q, preparedByPhone: e.target.value }))}
                        placeholder={signatureLocked ? "" : user?.phone || "Mobile number"}
                      />
                    </label>
                    <label className="field" title="Printed in the quotation footer">
                      <span>Sender email</span>
                      <input
                        type="email"
                        value={current.preparedByEmail ?? ""}
                        readOnly={signatureLocked}
                        onChange={(e) => patch((q) => ({ ...q, preparedByEmail: e.target.value }))}
                        placeholder={signatureLocked ? "" : user?.email || "name@company.com"}
                      />
                    </label>
                  </>
                ) : null}
              </div>
              {signatureLocked ? (
                <div className="qgv1-sig-lock">
                  <span>
                    <b>Signature locked.</b> This quotation is signed by{" "}
                    {current.preparedBy || "the user who saved it"}; only they can change it.
                    {canForceSignature ? "" : " Ask the Business Owner if it must change."}
                  </span>
                  {canForceSignature ? (
                    <button
                      type="button"
                      className="btn btn-ghost btn-sm"
                      onClick={() => {
                        if (
                          !window.confirm(
                            `Change the signature on ${current.quoteNo}? The change is recorded in the audit log and the quotation history.`,
                          )
                        ) {
                          return;
                        }
                        setSignatureForce({
                          quoteId: current.id,
                          saved: {
                            preparedBy: current.preparedBy,
                            preparedByPhone: current.preparedByPhone,
                            preparedByEmail: current.preparedByEmail,
                          },
                        });
                      }}
                    >
                      Force update signature
                    </button>
                  ) : null}
                </div>
              ) : signatureForceOn && signatureForce ? (
                <div className="qgv1-sig-lock is-forced">
                  <span>
                    <b>Force update on.</b> Your next save replaces the signature and is recorded in
                    the audit log.
                  </span>
                  <button
                    type="button"
                    className="btn btn-ghost btn-sm"
                    onClick={() => {
                      const saved = signatureForce.saved;
                      patch((q) => ({ ...q, ...saved }));
                      setSignatureForce(null);
                    }}
                  >
                    Cancel
                  </button>
                </div>
              ) : null}
            </section>

            <section className="qgv1-card qgv1-card-compact">
              <h3>Customer details</h3>
              <div className="qgv1-customer-sections">
                <div className="qgv1-customer-section">
                  <h4>Identity</h4>
                  <div className="qgv1-grid2">
                    <CustomerNameSuggest
                      value={current.customer.name}
                      suggestions={customerSuggestions}
                      open={customerSuggestOpen}
                      activeIndex={customerSuggestIndex}
                      onOpenChange={(next) => {
                        setCustomerSuggestOpen(next);
                        if (next) setCustomerSuggestIndex(0);
                      }}
                      onActiveIndexChange={setCustomerSuggestIndex}
                      onValueChange={(name) => {
                        setCustomerSuggestIndex(0);
                        setCustomerSuggestOpen(name.trim().length >= CUSTOMER_SUGGEST_MIN_CHARS);
                        patch((q) => ({ ...q, customer: { ...q.customer, name } }));
                      }}
                      onSelect={applySuggestedCustomer}
                    />
                    <label className="field">
                      <span>Owner / Person Name</span>
                      <input
                        value={current.customer.company}
                        onChange={(e) =>
                          patch((q) => ({ ...q, customer: { ...q.customer, company: e.target.value } }))
                        }
                      />
                    </label>
                    <label className="field">
                      <span>Client / party code</span>
                      <input
                        value={current.customer.code || ""}
                        onChange={(e) =>
                          patch((q) => ({
                            ...q,
                            customer: { ...q.customer, code: e.target.value.toUpperCase().replace(/[^A-Z0-9_-]/gi, "").slice(0, 24) },
                          }))
                        }
                        placeholder="Optional · must be unique on the party master"
                        maxLength={24}
                        aria-invalid={Boolean(codeError)}
                      />
                      {codeError ? <small className="err">{codeError}</small> : null}
                    </label>
                  </div>
                </div>
                <div className="qgv1-customer-section">
                  <h4>Address</h4>
                  <div className="qgv1-grid2">
                    <label className="field" style={{ gridColumn: "1 / -1" }}>
                      <span>Site / billing address</span>
                      <textarea
                        rows={3}
                        value={current.customer.address}
                        onChange={(e) =>
                          patch((q) => ({ ...q, customer: { ...q.customer, address: e.target.value } }))
                        }
                      />
                    </label>
                    <label className="field">
                      <span>Country</span>
                      <select
                        value={current.customer.country || "India"}
                        onChange={(e) => {
                          const country = e.target.value;
                          patch((q) => ({
                            ...q,
                            customer: {
                              ...q.customer,
                              country,
                              state: defaultStateForCountry(country, q.customer.state),
                            },
                          }));
                        }}
                      >
                        {listCountries().map((c) => (
                          <option key={c.code} value={c.name}>
                            {c.name}
                          </option>
                        ))}
                      </select>
                    </label>
                    <label className="field">
                      <span>State / province</span>
                      {countryHasStates(current.customer.country) ? (
                        <select
                          value={
                            statesForCountry(current.customer.country).includes(current.customer.state)
                              ? current.customer.state
                              : defaultStateForCountry(current.customer.country)
                          }
                          onChange={(e) =>
                            patch((q) => ({ ...q, customer: { ...q.customer, state: e.target.value } }))
                          }
                        >
                          {statesForCountry(current.customer.country).map((s) => (
                            <option key={s} value={s}>
                              {s}
                            </option>
                          ))}
                        </select>
                      ) : (
                        <input
                          value={current.customer.state || ""}
                          onChange={(e) =>
                            patch((q) => ({ ...q, customer: { ...q.customer, state: e.target.value } }))
                          }
                          placeholder="State / province / region"
                        />
                      )}
                    </label>
                    <label className="field">
                      <span>City</span>
                      <input
                        value={current.customer.city || ""}
                        onChange={(e) =>
                          patch((q) => ({ ...q, customer: { ...q.customer, city: e.target.value } }))
                        }
                        placeholder="Falls back to State in Saved list if blank"
                      />
                    </label>
                  </div>
                </div>
                <div className="qgv1-customer-section">
                  <h4>Tax &amp; contact</h4>
                  <div className="qgv1-grid2">
                    <label className="field">
                      <span>GSTIN</span>
                      <input
                        value={current.customer.gstin}
                        onChange={(e) =>
                          patch((q) => ({ ...q, customer: { ...q.customer, gstin: e.target.value } }))
                        }
                      />
                    </label>
                    <label className="field">
                      <span>Phone (WhatsApp) *</span>
                      <input
                        value={current.customer.phone}
                        onChange={(e) =>
                          patch((q) => ({ ...q, customer: { ...q.customer, phone: e.target.value } }))
                        }
                      />
                    </label>
                    <label className="field">
                      <span>Email</span>
                      <input
                        value={current.customer.email}
                        onChange={(e) =>
                          patch((q) => ({ ...q, customer: { ...q.customer, email: e.target.value } }))
                        }
                      />
                    </label>
                  </div>
                </div>
              </div>
            </section>

            <section className="qgv1-card qgv1-card-compact">
              <div className="qgv1-card-head-row">
                <h3>Line items</h3>
                <div className="qgv1-btn-row">
                  <button
                    type="button"
                    className="btn btn-secondary btn-sm"
                    onClick={() =>
                      patch((q) => ({
                        ...q,
                        items: [
                          ...q.items,
                          { id: Math.random().toString(36).slice(2), desc: "New item", qty: 1, rate: 0, gst: 0, discount: 0 },
                        ],
                      }))
                    }
                  >
                    + Add row
                  </button>
                  <button
                    type="button"
                    className="btn btn-ghost btn-sm"
                    onClick={() =>
                      patch((q) => ({
                        ...q,
                        items: templateItems(q.category, q.engagement),
                      }))
                    }
                  >
                    Reset template
                  </button>
                </div>
              </div>
              <div className="qgv1-table-wrap">
                <table
                  className={`qgv1-items rtc-table${lineCols.activeId ? " is-col-resizing" : ""}`}
                  style={lineCols.tableStyle}
                >
                  <ResizableColGroup cols={QGV1_LINE_COLS} widths={lineCols.widths} />
                  <thead>
                    <tr>
                      <ResizableTh
                        col={QGV1_LINE_COLS[0]!}
                        widths={lineCols.widths}
                        activeId={lineCols.activeId}
                        beginResize={lineCols.beginResize}
                        nudge={lineCols.nudge}
                        reset={lineCols.reset}
                      >
                        Description
                      </ResizableTh>
                      <ResizableTh
                        col={QGV1_LINE_COLS[1]!}
                        widths={lineCols.widths}
                        activeId={lineCols.activeId}
                        beginResize={lineCols.beginResize}
                        nudge={lineCols.nudge}
                        reset={lineCols.reset}
                      >
                        Qty
                      </ResizableTh>
                      <ResizableTh
                        col={QGV1_LINE_COLS[2]!}
                        widths={lineCols.widths}
                        activeId={lineCols.activeId}
                        beginResize={lineCols.beginResize}
                        nudge={lineCols.nudge}
                        reset={lineCols.reset}
                      >
                        Rate
                      </ResizableTh>
                      <ResizableTh
                        col={QGV1_LINE_COLS[3]!}
                        widths={lineCols.widths}
                        activeId={lineCols.activeId}
                        beginResize={lineCols.beginResize}
                        nudge={lineCols.nudge}
                        reset={lineCols.reset}
                      >
                        Disc %
                      </ResizableTh>
                      <ResizableTh
                        col={QGV1_LINE_COLS[4]!}
                        widths={lineCols.widths}
                        activeId={lineCols.activeId}
                        beginResize={lineCols.beginResize}
                        nudge={lineCols.nudge}
                        reset={lineCols.reset}
                      >
                        GST%
                      </ResizableTh>
                      <ResizableTh
                        col={QGV1_LINE_COLS[5]!}
                        widths={lineCols.widths}
                        activeId={lineCols.activeId}
                        beginResize={lineCols.beginResize}
                        nudge={lineCols.nudge}
                        reset={lineCols.reset}
                        title="Click amount to reverse-calculate rate from inclusive total"
                      >
                        Amount
                      </ResizableTh>
                      <ResizableTh
                        col={QGV1_LINE_COLS[6]!}
                        widths={lineCols.widths}
                        activeId={lineCols.activeId}
                        beginResize={lineCols.beginResize}
                        nudge={lineCols.nudge}
                        reset={lineCols.reset}
                      />
                    </tr>
                  </thead>
                  <tbody>
                    {current.items.map((it) => {
                      const gross = (Number(it.qty) || 0) * (Number(it.rate) || 0);
                      const lineDiscPct = hasCommonDiscount(current)
                        ? 0
                        : Math.min(100, Math.max(0, Number(it.discount) || 0));
                      const disc = gross > 0 ? gross * (lineDiscPct / 100) : 0;
                      const amt = gross - disc;
                      return (
                        <tr key={it.id}>
                          <td>
                            <input
                              value={it.desc}
                              onChange={(e) =>
                                patch((q) => ({
                                  ...q,
                                  items: q.items.map((x) =>
                                    x.id === it.id ? { ...x, desc: e.target.value } : x,
                                  ),
                                }))
                              }
                            />
                          </td>
                          <td>
                            <input
                              value={String(it.qty)}
                              onChange={(e) => {
                                const v = sanitizeNumStr(e.target.value);
                                patch((q) => ({
                                  ...q,
                                  items: q.items.map((x) => (x.id === it.id ? { ...x, qty: v } : x)),
                                }));
                              }}
                            />
                          </td>
                          <td>
                            <input
                              value={String(it.rate)}
                              onChange={(e) => {
                                const v = sanitizeSignedNumStr(e.target.value);
                                patch((q) => ({
                                  ...q,
                                  items: q.items.map((x) => (x.id === it.id ? { ...x, rate: v } : x)),
                                }));
                              }}
                            />
                          </td>
                          <td>
                            <input
                              value={String(hasCommonDiscount(current) ? 0 : (it.discount ?? 0))}
                              disabled={hasCommonDiscount(current)}
                              onChange={(e) => {
                                const v = sanitizeNumStr(e.target.value);
                                patch((q) => ({
                                  ...q,
                                  items: q.items.map((x) =>
                                    x.id === it.id ? { ...x, discount: v } : x,
                                  ),
                                }));
                              }}
                            />
                          </td>
                          <td>
                            <input
                              value={String(it.gst)}
                              onChange={(e) => {
                                const v = sanitizeNumStr(e.target.value);
                                patch((q) => ({
                                  ...q,
                                  items: q.items.map((x) => (x.id === it.id ? { ...x, gst: v } : x)),
                                }));
                              }}
                            />
                          </td>
                          <td className="amt">
                            <button
                              type="button"
                              className="qgv1-amt-btn"
                              title="Reverse calculate rate from total + GST %"
                              onClick={() => setReverseItemId(it.id)}
                            >
                              <span className="qgv1-amt-btn-value">₹{money(amt)}</span>
                              <span className="qgv1-amt-btn-hint">Reverse</span>
                            </button>
                          </td>
                          <td>
                            <button
                              type="button"
                              className="btn btn-destructive btn-sm"
                              onClick={() =>
                                patch((q) => ({ ...q, items: q.items.filter((x) => x.id !== it.id) }))
                              }
                            >
                              ✕
                            </button>
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>

              <div className="qgv1-extra-charge" style={{ marginTop: 14 }}>
                <label className="field qgv1-extra-charge-label">
                  <span>Extra charge label</span>
                  <input
                    value={current.extraCharge.label}
                    onChange={(e) =>
                      patch((q) => ({
                        ...q,
                        extraCharge: { ...q.extraCharge, label: e.target.value },
                      }))
                    }
                  />
                </label>
                <div className="qgv1-grid2">
                  <label className="field">
                    <span>Amount</span>
                    <input
                      value={String(current.extraCharge.amount)}
                      onChange={(e) =>
                        patch((q) => ({
                          ...q,
                          extraCharge: { ...q.extraCharge, amount: sanitizeNumStr(e.target.value) },
                        }))
                      }
                    />
                  </label>
                  <label className="field">
                    <span>GST %</span>
                    <input
                      value={String(current.extraCharge.gst)}
                      onChange={(e) =>
                        patch((q) => ({
                          ...q,
                          extraCharge: { ...q.extraCharge, gst: sanitizeNumStr(e.target.value) },
                        }))
                      }
                    />
                  </label>
                </div>
              </div>

              <div className="qgv1-preview-toggles">
                <label className="qgv1-preview-toggle">
                  <input
                    type="checkbox"
                    checked={showGstColumnsOf(current)}
                    disabled={hasEnteredDocumentGst(current)}
                    onChange={(e) => patch((q) => ({ ...q, showGstColumns: e.target.checked }))}
                  />
                  <span>Show GST on preview &amp; PDF</span>
                </label>
                <label className="qgv1-preview-toggle">
                  <input
                    type="checkbox"
                    checked={showDiscountColumnsOf(current)}
                    disabled={hasCommonDiscount(current)}
                    onChange={(e) => patch((q) => ({ ...q, showDiscountColumns: e.target.checked }))}
                  />
                  <span>Show Discount on preview &amp; PDF</span>
                </label>
              </div>

              <label className="qgv1-preview-toggle" style={{ marginTop: 8 }}>
                <input
                  type="checkbox"
                  checked={showGstNoteOf(current)}
                  onChange={(e) => patch((q) => ({ ...q, showGstNote: e.target.checked }))}
                />
                <span>Show GST / tax note on preview &amp; PDF</span>
              </label>

              <div className="qgv1-grid3" style={{ marginTop: 14 }}>
                <label className="field">
                  <span>Document discount</span>
                  <select
                    value={current.documentDiscount?.mode === "fixed" ? "fixed" : "percent"}
                    onChange={(e) =>
                      patch((q) =>
                        withDocumentDiscount(q, {
                          mode: e.target.value === "fixed" ? "fixed" : "percent",
                        }),
                      )
                    }
                  >
                    <option value="percent">Percent (%)</option>
                    <option value="fixed">Fixed (₹)</option>
                  </select>
                </label>
                <label className="field">
                  <span>
                    {current.documentDiscount?.mode === "fixed" ? "Discount ₹" : "Discount %"}
                  </span>
                  <input
                    value={String(current.documentDiscount?.value ?? 0)}
                    onChange={(e) =>
                      patch((q) =>
                        withDocumentDiscount(q, {
                          value: sanitizeNumStr(e.target.value),
                        }),
                      )
                    }
                  />
                </label>
                <label className="field">
                  <span>Round off</span>
                  <select
                    value={current.roundOffMode === "off" || current.roundOffMode === "manual" ? current.roundOffMode : "nearest"}
                    onChange={(e) =>
                      patch((q) => ({
                        ...q,
                        roundOffMode:
                          e.target.value === "off" || e.target.value === "manual"
                            ? e.target.value
                            : "nearest",
                      }))
                    }
                  >
                    <option value="nearest">Nearest rupee</option>
                    <option value="off">Off (paise)</option>
                    <option value="manual">Manual</option>
                  </select>
                </label>
                {current.roundOffMode === "manual" ? (
                  <label className="field">
                    <span>Manual round off ₹</span>
                    <input
                      value={String(current.roundOffManual ?? 0)}
                      onChange={(e) =>
                        patch((q) => ({
                          ...q,
                          roundOffManual: sanitizeSignedNumStr(e.target.value),
                        }))
                      }
                    />
                  </label>
                ) : null}
              </div>

              <table className="qgv1-totals">
                <tbody>
                  <tr>
                    <td>Subtotal</td>
                    <td className="amt">₹{money(totals.subtotal)}</td>
                  </tr>
                  {totals.discountTotal > 0 ? (
                    <tr>
                      <td>Discount</td>
                      <td className="amt">−₹{money(totals.discountTotal)}</td>
                    </tr>
                  ) : null}
                  <tr>
                    <td>Taxable</td>
                    <td className="amt">₹{money(totals.taxable)}</td>
                  </tr>
                  <tr>
                    <td>Subtotal GST</td>
                    <td className="amt">₹{money(totals.subtotalGst)}</td>
                  </tr>
                  {totals.interState ? (
                    <tr>
                      <td>
                        IGST %{" "}
                        <input
                          className="qgv1-rate"
                          value={String(current.gstOverride.igst ?? totals.igstRate.toFixed(2))}
                          onChange={(e) =>
                            patch((q) =>
                              withGstOverride(q, {
                                mode: "manual",
                                cgst: q.gstOverride.cgst,
                                sgst: q.gstOverride.sgst,
                                igst: sanitizeNumStr(e.target.value),
                              }),
                            )
                          }
                        />
                      </td>
                      <td className="amt">₹{money(totals.igst)}</td>
                    </tr>
                  ) : (
                    <>
                      <tr>
                        <td>
                          CGST %{" "}
                          <input
                            className="qgv1-rate"
                            value={String(current.gstOverride.cgst ?? totals.cgstRate.toFixed(2))}
                            onChange={(e) =>
                              patch((q) =>
                                withGstOverride(q, {
                                  mode: "manual",
                                  cgst: sanitizeNumStr(e.target.value),
                                  sgst: q.gstOverride.sgst,
                                  igst: q.gstOverride.igst,
                                }),
                              )
                            }
                          />
                        </td>
                        <td className="amt">₹{money(totals.cgst)}</td>
                      </tr>
                      <tr>
                        <td>
                          SGST %{" "}
                          <input
                            className="qgv1-rate"
                            value={String(current.gstOverride.sgst ?? totals.sgstRate.toFixed(2))}
                            onChange={(e) =>
                              patch((q) =>
                                withGstOverride(q, {
                                  mode: "manual",
                                  cgst: q.gstOverride.cgst,
                                  sgst: sanitizeNumStr(e.target.value),
                                  igst: q.gstOverride.igst,
                                }),
                              )
                            }
                          />
                        </td>
                        <td className="amt">₹{money(totals.sgst)}</td>
                      </tr>
                    </>
                  )}
                  <tr>
                    <td>Total GST</td>
                    <td className="amt">₹{money(totals.totalGst)}</td>
                  </tr>
                  {totals.oldBuybackLess ? (
                    <tr>
                      <td>
                        <input
                          className="qgv1-totals-label"
                          aria-label="Buyback row label"
                          placeholder={DEFAULT_BUYBACK_LABEL}
                          value={current.buybackLabel ?? DEFAULT_BUYBACK_LABEL}
                          onChange={(e) =>
                            patch((q) => ({ ...q, buybackLabel: e.target.value }))
                          }
                        />
                      </td>
                      <td className="amt">₹{money(totals.oldBuybackLess)}</td>
                    </tr>
                  ) : null}
                  <tr>
                    <td>Round off</td>
                    <td className="amt">₹{money(totals.roundOff)}</td>
                  </tr>
                  <tr className="grand">
                    <td>Grand Total</td>
                    <td className="amt">₹{money(totals.grand)}</td>
                  </tr>
                </tbody>
              </table>
              <p className="muted" style={{ fontStyle: "italic", marginTop: 8 }}>
                {numToWordsIndian(totals.grand)}
              </p>
              <button
                type="button"
                className="btn btn-ghost btn-sm"
                onClick={() =>
                  patch((q) =>
                    withGstOverride(q, { mode: "auto", cgst: null, sgst: null, igst: null }),
                  )
                }
              >
                Reset GST to auto
              </button>

              <div className="field qgv1-gst-note-field">
                <span>
                  GST / tax note
                  <span className="muted"> · Beside totals on PDF</span>
                </span>
                {showGstNoteOf(current) ? (
                  <textarea
                    className="qgv1-notes-area qgv1-gst-note-area"
                    rows={3}
                    value={current.gstNote ?? DEFAULT_GST_NOTE}
                    onChange={(e) => patch((q) => ({ ...q, gstNote: e.target.value }))}
                    placeholder={DEFAULT_GST_NOTE}
                  />
                ) : (
                  <p className="muted qgv1-gst-note-hidden">
                    Hidden on live preview and PDF. Turn on “Show GST / tax note on preview &amp; PDF” to edit the note.
                  </p>
                )}
              </div>
            </section>

            <details className="qgv1-card qgv1-card-compact qgv1-disclosure qgv1-notes-card" open>
              <summary className="qgv1-disclosure-summary">
                <span>Terms &amp; notes</span>
                <span className="qgv1-disclosure-hint muted">On PDF · Terms &amp; Conditions</span>
              </summary>
              <textarea
                className="qgv1-notes-area"
                rows={6}
                value={current.notes}
                onChange={(e) => patch((q) => ({ ...q, notes: e.target.value }))}
                placeholder="Payment terms, warranty, delivery timeline, exclusions…"
              />
            </details>

            <div className="qgv1-btn-row qgv1-editor-actions">
              <button type="button" className="btn btn-secondary" disabled={busy} onClick={() => void saveQuote()}>
                Save
              </button>
              <button
                type="button"
                className="btn btn-primary"
                disabled={busy}
                onClick={() => void submitQuote()}
              >
                Submit
              </button>
              <button
                type="button"
                className="btn btn-secondary"
                disabled={busy}
                onClick={() => void downloadPdf(current)}
              >
                Download PDF
              </button>
              <button
                type="button"
                className="btn btn-secondary"
                disabled={busy}
                onClick={() => void openSendModal("whatsapp")}
              >
                WhatsApp
              </button>
              <button
                type="button"
                className="btn btn-secondary"
                disabled={busy}
                onClick={() => void openSendModal("email")}
              >
                Email
              </button>
              <SendToBos
                tool="quotationv1"
                recordId={current.quoteNo ? current.id : null}
                status={current.status}
                saved={isSaved}
                className="btn btn-secondary"
                onFlash={flash}
              />
              {!isSaved && current.quoteNo ? (
                <span className="pill pill-warning">Unsaved changes</span>
              ) : null}
            </div>
            </div>
            }
            preview={
            <aside className="qgv1-preview-pane preview-pane" aria-label="Live quotation preview">
              <div className="qgv1-preview-toolbar preview-pane-toolbar">
                <div>
                  <span className="qgv1-preview-title preview-pane-title">Live preview</span>
                  <span className="qgv1-preview-sub preview-pane-sub">Updates as you type</span>
                </div>
                <div className="qgv1-preview-toolbar-actions">
                  <button
                    type="button"
                    className="btn btn-ghost btn-sm"
                    disabled={busy || !current.quoteNo}
                    onClick={async () => {
                      if (!validateSaved(current)) return;
                      const saved = await saveQuote("sent");
                      if (!saved) return;
                      const link = `${window.location.origin}${withBasePath(`/q/${saved.approvalToken}`)}`;
                      setApprovalLink(link);
                      await pushNotif(saved.id, `Approval link generated for ${saved.quoteNo}.`);
                    }}
                  >
                    Approval link
                  </button>
                  <button
                    type="button"
                    className="btn btn-secondary btn-sm"
                    disabled={busy}
                    onClick={() => void downloadPdf(current)}
                  >
                    Download PDF
                  </button>
                </div>
              </div>
              <div className="qgv1-preview-scroll preview-pane-scroll" ref={sheetRef}>
                <PaperFit>
                  <QuoteSheet quote={withTypeDisplayLabel(current, quoteTaxonomy)} company={company} />
                </PaperFit>
              </div>
            </aside>
            }
          />
        ) : null}

        {route === "list" ? (
          <div className="qgv1-tab-panel">
          <section className="qgv1-card qgv1-card-compact">
            <div className="qgv1-page-head qgv1-panel-head">
              <div>
                <h1>Saved</h1>
                <p className="qgv1-tab-lede">Filter · open · PDF · export register.</p>
              </div>
              {list.length > 0 ? (
                <div className="qgv1-export-group" role="group" aria-label="Export saved quotations">
                  <button
                    type="button"
                    className="btn btn-secondary btn-sm"
                    disabled={busy || !filteredList.length}
                    onClick={() => void exportSavedExcel()}
                  >
                    Export Excel
                  </button>
                  <button
                    type="button"
                    className="btn btn-secondary btn-sm"
                    disabled={busy || !filteredList.length}
                    onClick={() => void exportSavedPdf()}
                  >
                    Export PDF
                  </button>
                </div>
              ) : null}
            </div>
            {list.length === 0 ? (
              <div className="empty-state">
                <div className="es-title">No quotations yet</div>
              </div>
            ) : (
              <>
                <div className="qgv1-compose-bar qgv1-tab-bar" aria-label="Saved register summary">
                  <span className="qgv1-tab-bar-label">Pipeline</span>
                  <span className="qgv1-compose-bar-total">
                    {filteredList.length} of {list.length}
                  </span>
                  {pendingApprovalsTotal ? (
                    <span className="qgv1-compose-bar-status is-sent">
                      {activeFilterCount
                        ? `${pendingApprovals} pending in view`
                        : `${pendingApprovalsTotal} pending`}
                    </span>
                  ) : null}
                </div>
                <div className="qgv1-saved-filters">
                  <div className="qgv1-saved-filters-main">
                    <label className="qgv1-saved-search">
                      <span className="sr-only">Search quotations</span>
                      <input
                        type="search"
                        value={savedFilters.query}
                        onChange={(e) => patchSavedFilters({ query: e.target.value })}
                        placeholder="Search quote no., company, city, description…"
                      />
                    </label>
                    <div className="qgv1-saved-status-chips" role="group" aria-label="Status filter">
                      {SAVED_STATUS_OPTIONS.map((status) => {
                        const on = savedFilters.statuses.includes(status);
                        const count = statusCounts[status] ?? 0;
                        return (
                          <button
                            key={status}
                            type="button"
                            className={`qgv1-filter-chip${on ? " is-on" : ""}`}
                            aria-pressed={on}
                            onClick={() => toggleSavedStatus(status)}
                          >
                            {status}
                            <span className="qgv1-filter-chip-count">{count}</span>
                          </button>
                        );
                      })}
                    </div>
                    <button
                      type="button"
                      className={`btn btn-ghost btn-sm qgv1-filters-toggle${filtersExpanded ? " is-on" : ""}`}
                      aria-expanded={filtersExpanded}
                      onClick={() => setFiltersExpanded((v) => !v)}
                    >
                      More filters{activeFilterCount ? ` · ${activeFilterCount}` : ""}
                    </button>
                    {activeFilterCount > 0 ? (
                      <button
                        type="button"
                        className="btn btn-ghost btn-sm"
                        onClick={() => {
                          setSavedFilters(EMPTY_SAVED_FILTERS);
                          setFiltersExpanded(false);
                        }}
                      >
                        Clear
                      </button>
                    ) : null}
                  </div>

                  {filtersExpanded ? (
                    <div className="qgv1-saved-filters-grid">
                      <label className="field">
                        <span>City</span>
                        <select
                          value={savedFilters.city}
                          onChange={(e) => patchSavedFilters({ city: e.target.value })}
                        >
                          <option value="">All cities</option>
                          {savedCityOptions.map((c) => (
                            <option key={c} value={c}>
                              {c}
                            </option>
                          ))}
                        </select>
                      </label>
                      <label className="field">
                        <span>Prepared By</span>
                        <select
                          value={savedFilters.preparedBy}
                          onChange={(e) => patchSavedFilters({ preparedBy: e.target.value })}
                        >
                          <option value="">All</option>
                          {savedPreparedByOptions.map((name) => (
                            <option key={name} value={name}>
                              {name}
                            </option>
                          ))}
                        </select>
                      </label>
                      <label className="field">
                        <span>Follow-up</span>
                        <select
                          value={savedFilters.followUp}
                          onChange={(e) =>
                            patchSavedFilters({ followUp: e.target.value as FollowUpFilter })
                          }
                        >
                          <option value="all">All</option>
                          <option value="overdue">Overdue</option>
                          <option value="upcoming">Upcoming</option>
                          <option value="set">Has follow-up</option>
                          <option value="none">No follow-up</option>
                        </select>
                      </label>
                      <label className="field">
                        <span>Submitted from</span>
                        <input
                          type="date"
                          value={savedFilters.submittedFrom}
                          onChange={(e) => patchSavedFilters({ submittedFrom: e.target.value })}
                        />
                      </label>
                      <label className="field">
                        <span>Submitted to</span>
                        <input
                          type="date"
                          value={savedFilters.submittedTo}
                          onChange={(e) => patchSavedFilters({ submittedTo: e.target.value })}
                        />
                      </label>
                      <label className="field">
                        <span>Follow-up from</span>
                        <input
                          type="date"
                          value={savedFilters.followUpFrom}
                          onChange={(e) => patchSavedFilters({ followUpFrom: e.target.value })}
                        />
                      </label>
                      <label className="field">
                        <span>Follow-up to</span>
                        <input
                          type="date"
                          value={savedFilters.followUpTo}
                          onChange={(e) => patchSavedFilters({ followUpTo: e.target.value })}
                        />
                      </label>
                      <label className="field">
                        <span>Min quote value (₹)</span>
                        <input
                          inputMode="decimal"
                          value={savedFilters.valueMin}
                          onChange={(e) =>
                            patchSavedFilters({ valueMin: sanitizeNumStr(e.target.value) })
                          }
                          placeholder="0"
                        />
                      </label>
                      <label className="field">
                        <span>Max quote value (₹)</span>
                        <input
                          inputMode="decimal"
                          value={savedFilters.valueMax}
                          onChange={(e) =>
                            patchSavedFilters({ valueMax: sanitizeNumStr(e.target.value) })
                          }
                          placeholder="Any"
                        />
                      </label>
                    </div>
                  ) : null}

                  <div className="qgv1-saved-meta">
                    Showing <b>{filteredList.length}</b> of {list.length}
                    {activeFilterCount ? (
                      <span className="qgv1-saved-meta-tag">
                        {activeFilterCount} filter{activeFilterCount === 1 ? "" : "s"} active
                      </span>
                    ) : null}
                  </div>
                </div>

                {filteredList.length === 0 ? (
                  <div className="empty-state qgv1-saved-empty">
                    <div className="es-title">No matches</div>
                    <p className="muted">Try clearing filters or broadening the search.</p>
                    <button
                      type="button"
                      className="btn btn-secondary btn-sm"
                      onClick={() => setSavedFilters(EMPTY_SAVED_FILTERS)}
                    >
                      Clear filters
                    </button>
                  </div>
                ) : (
                  <>
                  <CollectionViewSurface screen="quotation-saved" defaultView="details" fields={TRACKER_VIEW_FIELDS}>
                  <div className="qgv1-saved-cards" aria-label="Saved quotations">
                    {filteredList.map((q) => {
                      const row = buildSavedQuoteListRow(q, company);
                      return (
                        <article key={q.id} className="qgv1-saved-card">
                          <div className="qgv1-saved-card-top">
                            <span className="qgv1-saved-qno mono">{row.quoteNo}</span>
                            <span className={`pill pill-${statusPillClass(row.status)}`}>{row.status}</span>
                          </div>
                          <div className="qgv1-saved-card-main">
                            <strong>{row.companyName}</strong>
                            <span className="muted">
                              {row.companyCity} · {row.submittedDate}
                            </span>
                            <p className="qgv1-saved-desc">{row.description}</p>
                          </div>
                          <div className="qgv1-saved-card-meta">
                            <span className="qgv1-saved-grand">₹{row.grandTotalLabel}</span>
                            <span className="muted">{row.preparedBy}</span>
                          </div>
                          <div className="qgv1-saved-card-actions">
                            <FitButton
                              label="Open"
                              className="btn btn-primary btn-sm"
                              onClick={() => {
                                const full = normalizeQuotation(q);
                                setCurrent(full);
                                setLastSaved(snapshotOf(full));
                                setRoute("new");
                              }}
                            />
                            <FitButton
                              label="PDF"
                              className="btn btn-secondary btn-sm"
                              disabled={busy}
                              onClick={() => void downloadPdf(q)}
                            />
                            <FitButton
                              label="Delete"
                              className="btn btn-destructive btn-sm"
                              onClick={async () => {
                                if (!confirm(`Delete ${q.quoteNo}?`)) return;
                                await api(`/quotation-v1/${q.id}`, { method: "DELETE" });
                                flash("Deleted.");
                                await reloadMeta();
                              }}
                            />
                          </div>
                        </article>
                      );
                    })}
                  </div>
                  <div className="qgv1-saved-wrap qgv1-saved-table-desktop">
                    <table className="qgv1-saved-table">
                      <thead>
                        <tr>
                          <th>Quotation No.</th>
                          <th>Submitted</th>
                          <th>Company</th>
                          <th>City</th>
                          <th>Description</th>
                          <th className="num">Basic Total</th>
                          <th className="num">Grand Total</th>
                          <th className="num">Quote Value</th>
                          <th>Status</th>
                          <th>Follow-up</th>
                          <th>Prepared By</th>
                          <th className="actions">Actions</th>
                        </tr>
                      </thead>
                      <tbody>
                        {filteredList.map((q) => {
                          const row = buildSavedQuoteListRow(q, company);
                          return (
                            <tr key={q.id}>
                              <td className="mono qgv1-saved-qno">{row.quoteNo}</td>
                              <td className="nowrap">{row.submittedDate}</td>
                              <td>
                                <div className="qgv1-saved-company">{row.companyName}</div>
                              </td>
                              <td className="nowrap">{row.companyCity}</td>
                              <td>
                                <div className="qgv1-saved-desc" title={row.description}>
                                  {row.description}
                                </div>
                              </td>
                              <td className="num nowrap">₹{row.basicTotalLabel}</td>
                              <td className="num nowrap qgv1-saved-grand">₹{row.grandTotalLabel}</td>
                              <td className="num nowrap">₹{row.totalValueLabel}</td>
                              <td>
                                <span className={`pill pill-${statusPillClass(row.status)}`}>
                                  {row.status}
                                </span>
                              </td>
                              <td className="nowrap">{row.followUpDate}</td>
                              <td className="nowrap">{row.preparedBy}</td>
                              <td className="actions">
                                <div className="qgv1-saved-actions">
                                  <FitButton
                                    label="Open"
                                    className="btn btn-secondary btn-sm"
                                    onClick={() => {
                                      const full = normalizeQuotation(q);
                                      setCurrent(full);
                                      setLastSaved(snapshotOf(full));
                                      setRoute("new");
                                    }}
                                  />
                                  <FitButton
                                    label="PDF"
                                    className="btn btn-ghost btn-sm"
                                    disabled={busy}
                                    title="Download PDF"
                                    onClick={() => void downloadPdf(q)}
                                  />
                                  <FitButton
                                    label="Delete"
                                    className="btn btn-destructive btn-sm"
                                    onClick={async () => {
                                      if (!confirm(`Delete ${q.quoteNo}?`)) return;
                                      await api(`/quotation-v1/${q.id}`, { method: "DELETE" });
                                      flash("Deleted.");
                                      await reloadMeta();
                                    }}
                                  />
                                </div>
                              </td>
                            </tr>
                          );
                        })}
                      </tbody>
                    </table>
                  </div>
                  </CollectionViewSurface>
                  </>
                )}
              </>
            )}
          </section>
          </div>
        ) : null}

        {route === "notifications" ? (
          <div className="qgv1-tab-panel">
          <section className="qgv1-card qgv1-card-compact qgv1-alerts-panel">
            <div className="qgv1-page-head qgv1-panel-head qgv1-alerts-head">
              <div>
                <h1>Alerts</h1>
                <p className="qgv1-tab-lede">Sends, approvals, and delivery — open & clear.</p>
              </div>
              {unread > 0 ? (
                <button
                  type="button"
                  className="btn btn-secondary btn-sm"
                  disabled={alertBusy}
                  onClick={() => void markAllAlertsRead()}
                >
                  Mark all read
                </button>
              ) : null}
            </div>

            <div className="qgv1-compose-bar qgv1-tab-bar qgv1-alerts-stats" aria-label="Alert summary">
              {(
                [
                  ["all", "Total", alertStats.all, ""],
                  ["unread", "Unread", alertStats.unread, "is-unread"],
                  ["action", "Action", alertStats.action, "is-action"],
                  ["approval", "Approved", alertStats.approval, ""],
                  ["sent", "Sends", alertStats.sent, ""],
                  ["link", "Links", alertStats.link, ""],
                  ["rejected", "Rejected", alertStats.rejected, ""],
                ] as Array<[QuoteAlertFilter, string, number, string]>
              ).map(([key, label, val, extra]) => (
                <button
                  key={key}
                  type="button"
                  className={`qgv1-alerts-stat${extra ? ` ${extra}` : ""}${alertFilter === key ? " is-active" : ""}`}
                  onClick={() => setAlertFilter(key)}
                >
                  <span className="qgv1-alerts-stat-val">{val}</span>
                  <span className="qgv1-alerts-stat-lbl">{label}</span>
                </button>
              ))}
            </div>

            <div className="qgv1-alerts-toolbar">
              <div className="qgv1-alerts-filters" role="tablist" aria-label="Alert filters">
                {(
                  [
                    ["all", "All"],
                    ["unread", "Unread"],
                    ["action", "Action"],
                    ["sent", "Sends"],
                    ["approval", "Approved"],
                    ["link", "Links"],
                    ["rejected", "Rejected"],
                  ] as Array<[QuoteAlertFilter, string]>
                ).map(([key, label]) => (
                  <button
                    key={key}
                    type="button"
                    role="tab"
                    aria-selected={alertFilter === key}
                    className={`qgv1-alerts-chip${alertFilter === key ? " is-active" : ""}`}
                    onClick={() => setAlertFilter(key)}
                  >
                    {label}
                    <span className="qgv1-filter-chip-count">{alertStats[key]}</span>
                  </button>
                ))}
              </div>
              <label className="qgv1-saved-search qgv1-alerts-search">
                <span className="sr-only">Search alerts</span>
                <input
                  type="search"
                  value={alertQuery}
                  onChange={(e) => setAlertQuery(e.target.value)}
                  placeholder="Search message, quote…"
                />
              </label>
            </div>

            {notifications.length > 0 ? (
              <div className="qgv1-saved-meta qgv1-alerts-meta">
                Showing <b>{alertRows.length}</b> of {notifications.length}
                {alertFilter !== "all" || alertQuery.trim() ? (
                  <span className="qgv1-saved-meta-tag">filtered</span>
                ) : null}
              </div>
            ) : null}

            {notifications.length === 0 ? (
              <div className="qgv1-alerts-empty">
                <strong>No alerts yet</strong>
                <p className="muted">Sends and approvals will appear in this table.</p>
              </div>
            ) : alertRows.length === 0 ? (
              <p className="muted qgv1-tab-empty">No alerts match this filter.</p>
            ) : (
              <>
                <div className="qgv1-alerts-cards" aria-label="Alerts">
                  {alertRows.map(({ n, meta, quote }) => (
                    <article
                      key={n.id}
                      className={`qgv1-alert-mcard tone-${meta.tone}${n.read ? " is-read" : " is-unread"}`}
                    >
                      <div className="qgv1-alert-mcard-top">
                        <span className={`qgv1-alert-kind tone-${meta.tone}`}>{meta.label}</span>
                        <time dateTime={n.createdAt} title={n.createdAt}>
                          {fmtRelativeTime(n.createdAt)}
                        </time>
                      </div>
                      <strong className="qgv1-alert-mcard-msg">{n.message}</strong>
                      <dl className="qgv1-alert-mcard-grid">
                        <div>
                          <dt>Quote</dt>
                          <dd className="mono">{quote?.quoteNo || "—"}</dd>
                        </div>
                        <div>
                          <dt>Customer</dt>
                          <dd>{quote?.customer?.name || "—"}</dd>
                        </div>
                        <div>
                          <dt>Status</dt>
                          <dd>{n.read ? "Read" : "Unread"}</dd>
                        </div>
                      </dl>
                      <div className="qgv1-alert-mcard-actions">
                        {quote ? (
                          <button
                            type="button"
                            className="btn btn-primary btn-sm"
                            onClick={() => {
                              if (!n.read) void markAlertRead(n.id);
                              openQuotationById(quote.id);
                            }}
                          >
                            Open
                          </button>
                        ) : (
                          <span className="muted qgv1-alert-gone">Removed</span>
                        )}
                        {!n.read ? (
                          <button
                            type="button"
                            className="btn btn-secondary btn-sm"
                            disabled={alertBusy}
                            onClick={() => void markAlertRead(n.id)}
                          >
                            Mark read
                          </button>
                        ) : null}
                      </div>
                    </article>
                  ))}
                </div>

                <div className="qgv1-saved-wrap qgv1-alerts-table-wrap qgv1-saved-table-desktop">
                  <table className="qgv1-alerts-table">
                    <thead>
                      <tr>
                        <th>When</th>
                        <th>Kind</th>
                        <th>Status</th>
                        <th>Quote</th>
                        <th>Customer</th>
                        <th>Message</th>
                        <th className="actions">Actions</th>
                      </tr>
                    </thead>
                    <tbody>
                      {alertRows.map(({ n, meta, quote }) => (
                        <tr
                          key={n.id}
                          className={`tone-${meta.tone}${n.read ? " is-read" : " is-unread"}`}
                        >
                          <td className="nowrap">
                            <time dateTime={n.createdAt} title={n.createdAt}>
                              {fmtRelativeTime(n.createdAt)}
                            </time>
                          </td>
                          <td>
                            <span className={`qgv1-alert-kind tone-${meta.tone}`}>{meta.label}</span>
                          </td>
                          <td>
                            {n.read ? (
                              <span className="muted">Read</span>
                            ) : (
                              <span className="qgv1-alert-live">Unread</span>
                            )}
                          </td>
                          <td className="mono nowrap">{quote?.quoteNo || "—"}</td>
                          <td className="qgv1-alert-cust">{quote?.customer?.name || "—"}</td>
                          <td className="qgv1-alert-msg" title={n.message}>
                            {n.message}
                          </td>
                          <td className="actions">
                            <div className="qgv1-alert-row-actions">
                              {quote ? (
                                <button
                                  type="button"
                                  className="btn btn-primary btn-sm"
                                  onClick={() => {
                                    if (!n.read) void markAlertRead(n.id);
                                    openQuotationById(quote.id);
                                  }}
                                >
                                  Open
                                </button>
                              ) : (
                                <span className="muted">—</span>
                              )}
                              {!n.read ? (
                                <button
                                  type="button"
                                  className="btn btn-secondary btn-sm"
                                  disabled={alertBusy}
                                  onClick={() => void markAlertRead(n.id)}
                                >
                                  Read
                                </button>
                              ) : null}
                            </div>
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              </>
            )}
          </section>
          </div>
        ) : null}

        {route === "history" && history.length > 0 ? (
          <div className="qgv1-tab-panel">
          <section className="qgv1-card qgv1-card-compact">
            <div className="qgv1-page-head qgv1-panel-head">
              <div>
                <h1>Activity</h1>
                <p className="qgv1-tab-lede">
                  Audit trail of saves and status changes — open live quotes from here; deleted quotes stay in the log only.
                </p>
              </div>
              <button type="button" className="btn btn-secondary btn-sm" onClick={() => void exportHistoryExcel()}>
                Export Excel
              </button>
            </div>

            <div className="qgv1-compose-bar qgv1-tab-bar" aria-label="Activity summary">
              <span className="qgv1-tab-bar-label">Audit</span>
              <span className="qgv1-compose-bar-total">
                {activityQuery.trim()
                  ? `${activityStats.events} of ${activityStatsAll.events} events`
                  : `${activityStats.events} events`}
              </span>
              <span className="qgv1-compose-bar-status">
                {activityQuery.trim()
                  ? `${activityStats.uniqueQuotes} of ${activityStatsAll.uniqueQuotes} quotations`
                  : `${activityStats.uniqueQuotes} quotations`}
              </span>
            </div>

            <label className="qgv1-saved-search qgv1-activity-search">
              <span className="sr-only">Search activity</span>
              <input
                type="search"
                value={activityQuery}
                onChange={(e) => setActivityQuery(e.target.value)}
                placeholder="Search quote, customer, action…"
              />
            </label>

            {filteredActivity.length === 0 ? (
              <p className="muted qgv1-tab-empty">No activity matches your search.</p>
            ) : (
              <>
                <div className="qgv1-activity-cards">
                  {filteredActivity.map((h) => (
                    <article key={h.id} className="qgv1-activity-card">
                      <div className="qgv1-activity-card-top">
                        <span className={`qgv1-activity-action is-${h.actionKind}`}>{h.actionLabel}</span>
                        <time className="qgv1-activity-when muted">{h.savedAtLabel}</time>
                      </div>
                      <div className="qgv1-activity-card-body">
                        <button
                          type="button"
                          className="qgv1-activity-quote mono"
                          disabled={!h.quoteExists}
                          title={h.quoteExists ? "Open in Compose" : "Quotation no longer on file"}
                          onClick={() => openQuotationById(h.quotationId)}
                        >
                          {h.quoteNo || "(unsaved)"}
                        </button>
                        <span className="qgv1-activity-customer">{h.customerName || "—"}</span>
                        <span className="muted qgv1-activity-meta">
                          {h.typeLabel}
                          {h.preparedBy ? ` · ${h.preparedBy}` : ""}
                        </span>
                      </div>
                      <div className="qgv1-activity-card-foot">
                        <div className="qgv1-activity-amounts">
                          <span className="qgv1-history-val">₹{money(h.grand)}</span>
                          {h.amountDelta != null ? (
                            <span
                              className={`qgv1-activity-delta ${h.amountDelta >= 0 ? "is-up" : "is-down"}`}
                            >
                              {h.amountDelta >= 0 ? "+" : "−"}₹{money(Math.abs(h.amountDelta))}
                            </span>
                          ) : null}
                        </div>
                        <span className={`pill pill-${statusPillClass(h.status as QuoteStatus)}`}>{h.status}</span>
                      </div>
                      <div className="qgv1-activity-card-actions">
                        {h.quoteExists ? (
                          <>
                            <button
                              type="button"
                              className="btn btn-primary btn-sm"
                              onClick={() => openQuotationById(h.quotationId)}
                            >
                              Open
                            </button>
                            <button
                              type="button"
                              className="btn btn-secondary btn-sm"
                              disabled={busy}
                              onClick={() => {
                                const q = list.find((x) => x.id === h.quotationId);
                                if (q) void downloadPdf(q);
                              }}
                            >
                              PDF
                            </button>
                          </>
                        ) : (
                          <span className="qgv1-activity-archived muted">Deleted — log only</span>
                        )}
                        {h.isLatestForQuote && h.quoteExists ? (
                          <span className="qgv1-activity-latest">Latest</span>
                        ) : null}
                      </div>
                    </article>
                  ))}
                </div>

                <div className="qgv1-activity-table-wrap qgv1-saved-table-desktop">
                  <table className="qgv1-activity-table">
                    <thead>
                      <tr>
                        <th>When</th>
                        <th>Action</th>
                        <th>Quote</th>
                        <th>Customer</th>
                        <th className="num">Amount</th>
                        <th>Status</th>
                        <th className="actions">Actions</th>
                      </tr>
                    </thead>
                    <tbody>
                      {filteredActivity.map((h) => (
                        <tr key={h.id}>
                          <td className="nowrap">{h.savedAtLabel}</td>
                          <td>
                            <span className={`qgv1-activity-action is-${h.actionKind}`}>{h.actionLabel}</span>
                            {h.amountDelta != null ? (
                              <span className="qgv1-activity-delta-inline muted">
                                {" "}
                                ({h.amountDelta >= 0 ? "+" : "−"}₹{money(Math.abs(h.amountDelta))})
                              </span>
                            ) : null}
                          </td>
                          <td className="mono">{h.quoteNo || "—"}</td>
                          <td>{h.customerName || "—"}</td>
                          <td className="num nowrap">₹{money(h.grand)}</td>
                          <td>
                            <span className={`pill pill-${statusPillClass(h.status as QuoteStatus)}`}>
                              {h.status}
                            </span>
                          </td>
                          <td className="actions">
                            {h.quoteExists ? (
                              <div className="qgv1-saved-actions">
                                <button
                                  type="button"
                                  className="btn btn-secondary btn-sm"
                                  onClick={() => openQuotationById(h.quotationId)}
                                >
                                  Open
                                </button>
                                <button
                                  type="button"
                                  className="btn btn-ghost btn-sm"
                                  disabled={busy}
                                  onClick={() => {
                                    const q = list.find((x) => x.id === h.quotationId);
                                    if (q) void downloadPdf(q);
                                  }}
                                >
                                  PDF
                                </button>
                              </div>
                            ) : (
                              <span className="muted">Log only</span>
                            )}
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              </>
            )}
          </section>
          </div>
        ) : null}

        {route === "company" ? (
          <div className="qgv1-tab-panel">
          <section className="qgv1-card qgv1-card-compact qgv1-letterhead-panel">
            <div className="qgv1-page-head qgv1-panel-head">
              <div>
                <h1>Company Profile</h1>
                <p className="qgv1-tab-lede">
                  Logo, name, phone, email and GSTIN from <Link href="/profile">Business Profile</Link> — update
                  quotation extras, bank, fonts and signature below for the PDF.
                </p>
              </div>
            </div>
            <div className="qgv1-brand-sync qgv1-brand-sync-compact">
              {company.logo ? (
                <img className="qgv1-brand-sync-logo" src={publicAssetUrl(company.logo)} alt="" title="Mark" />
              ) : (
                <div className="qgv1-brand-sync-logo is-empty">No mark</div>
              )}
              {company.logoLarge ? (
                <img
                  className="qgv1-brand-sync-logo qgv1-brand-sync-logo-wide"
                  src={publicAssetUrl(company.logoLarge)}
                  alt=""
                  title="Large logo"
                />
              ) : null}
              <div>
                <div className="qgv1-brand-sync-name">{company.name}</div>
                <p className="muted" style={{ margin: "4px 0 0" }}>
                  Company profile uses{" "}
                  {company.letterheadLogoMode === "mark" ? "Logo (mark)" : "Large logo (preferred)"}
                  . Edit logos &amp; switch in Business Profile (or Admin → Branding).
                </p>
              </div>
            </div>
            <div className="qgv1-grid2 qgv1-letterhead-grid">
              {(
                [
                  ["tagline", "Tagline"],
                  ["gstin", "GSTIN"],
                  ["state", "State"],
                  ["landline", "Landline"],
                  ["phone", "Mobile"],
                  ["email", "Quotation Email"],
                  ["salesEmail", "Sales Team Email"],
                  ["managerEmail", "Manager Email"],
                  ["website", "Website"],
                  ["quotePrefix", "Quote No. Prefix"],
                  ["place", "Place (on signature)"],
                ] as const
              ).map(([key, label]) => (
                <label key={key} className="field">
                  <span>{label}</span>
                  {key === "state" ? (
                    <select
                      value={company.state}
                      onChange={(e) => setCompany({ ...company, state: e.target.value })}
                    >
                      {INDIAN_STATES.map((s) => (
                        <option key={s}>{s}</option>
                      ))}
                    </select>
                  ) : (
                    <input
                      value={company[key]}
                      readOnly={key === "phone" || key === "email" || key === "gstin"}
                      title={
                        key === "phone" || key === "email" || key === "gstin"
                          ? "From Business Profile"
                          : undefined
                      }
                      onChange={(e) => setCompany({ ...company, [key]: e.target.value })}
                    />
                  )}
                </label>
              ))}
              <label className="field" style={{ gridColumn: "1 / -1" }}>
                <span>Registered Address</span>
                <textarea
                  rows={3}
                  value={company.address}
                  onChange={(e) => setCompany({ ...company, address: e.target.value })}
                />
              </label>
              <label className="field">
                <span>Document font family</span>
                <select
                  value={company.documentFontFamily || ""}
                  onChange={(e) => setCompany({ ...company, documentFontFamily: e.target.value })}
                >
                  <option value="">Default (system)</option>
                  <option value="Segoe UI">Segoe UI</option>
                  <option value="Calibri">Calibri</option>
                  <option value="Georgia">Georgia</option>
                  <option value="Garamond">Garamond</option>
                  <option value="Trebuchet MS">Trebuchet MS</option>
                  <option value="Arial">Arial</option>
                </select>
              </label>
              <label className="field">
                <span>Font size (px)</span>
                <select
                  value={String(company.documentFontSize || 12)}
                  onChange={(e) =>
                    setCompany({ ...company, documentFontSize: Number(e.target.value) || 12 })
                  }
                >
                  {[10, 11, 12, 13, 14].map((n) => (
                    <option key={n} value={n}>
                      {n}px
                    </option>
                  ))}
                </select>
              </label>
              <label className="field">
                <span>Font weight</span>
                <select
                  value={String(company.documentFontWeight || 400)}
                  onChange={(e) =>
                    setCompany({ ...company, documentFontWeight: Number(e.target.value) || 400 })
                  }
                >
                  <option value={400}>Regular (400)</option>
                  <option value={500}>Medium (500)</option>
                  <option value={600}>Semibold (600)</option>
                  <option value={700}>Bold (700)</option>
                </select>
              </label>
              <label className="field">
                <span>Include client in quote number</span>
                <select
                  value={company.includeClientInQuoteNo ? "yes" : "no"}
                  onChange={(e) =>
                    setCompany({ ...company, includeClientInQuoteNo: e.target.value === "yes" })
                  }
                >
                  <option value="no">No</option>
                  <option value="yes">Yes</option>
                </select>
              </label>
              <label className="field">
                <span>Client segment source</span>
                <select
                  value={company.clientQuoteNoSource === "name" ? "name" : "code"}
                  onChange={(e) =>
                    setCompany({
                      ...company,
                      clientQuoteNoSource: e.target.value === "name" ? "name" : "code",
                    })
                  }
                >
                  <option value="code">Client code (fallback name)</option>
                  <option value="name">Client name</option>
                </select>
              </label>
              <label className="field">
                <span>Bank name</span>
                <input
                  value={company.bankName || ""}
                  onChange={(e) => setCompany({ ...company, bankName: e.target.value })}
                />
              </label>
              <label className="field">
                <span>Bank branch</span>
                <input
                  value={company.bankBranch || ""}
                  onChange={(e) => setCompany({ ...company, bankBranch: e.target.value })}
                />
              </label>
              <label className="field">
                <span>Bank account</span>
                <input
                  value={company.bankAccount || ""}
                  onChange={(e) => setCompany({ ...company, bankAccount: e.target.value })}
                />
              </label>
              <label className="field">
                <span>IFSC</span>
                <input
                  value={company.bankIfsc || ""}
                  onChange={(e) => setCompany({ ...company, bankIfsc: e.target.value })}
                />
              </label>
              <label className="field">
                <span>UPI</span>
                <input
                  value={company.bankUpi || ""}
                  onChange={(e) => setCompany({ ...company, bankUpi: e.target.value })}
                />
              </label>
              <label className="field" style={{ gridColumn: "1 / -1" }}>
                <span>Authorized signature image URL</span>
                <input
                  value={company.authorizedSignatureUrl || ""}
                  onChange={(e) =>
                    setCompany({
                      ...company,
                      authorizedSignatureUrl: e.target.value.trim() || null,
                    })
                  }
                  placeholder="https://… or /uploads/…"
                />
              </label>
            </div>

            <details className="qgv1-disclosure qgv1-send-admin-disclosure">
              <summary className="qgv1-disclosure-summary qgv1-send-admin-summary">
                <span>Send Via</span>
                <span className="qgv1-disclosure-hint muted">WhatsApp &amp; email on Business Profile</span>
              </summary>
              <p className="muted qgv1-send-admin-note">
                WhatsApp numbers and email templates are configured on the{" "}
                <Link href="/profile">Business Profile</Link> (Business Owner only). Those defaults apply to
                every tool under this profile.
              </p>
            </details>

            <div className="qgv1-tab-sticky-actions">
            <button
              type="button"
              className="btn btn-primary"
              onClick={async () => {
                const profile = await fetchProfile().catch(() => null);
                const next = mergeCompanyFromBusinessProfile(company, profile);
                setCompany(next);
                if (profile?.sendSettings) {
                  setSendSettings(normalizeSendSettings(profile.sendSettings));
                }
                await api("/quotation-v1/company", {
                  method: "PUT",
                  body: JSON.stringify({ company: next }),
                });
                flash("Company profile saved.");
              }}
            >
              Save company details
            </button>
            </div>
          </section>
          </div>
        ) : null}
      </main>

      {sendOpen && sendChannel === "email" ? (
        <SendViaEmailComposeModal
          formatId={emailTemplateId}
          deliveryHint={
            emailTemplateId === "corporate"
              ? "Corporate HTML + PDF via webhook when configured; otherwise Email Outbox / Outlook agent. Mailto is plain text only."
              : "PDF attaches on webhook send; otherwise use Email Outbox or mailto + download."
          }
          attachmentNote={current.quoteNo ? `Quotation ${current.quoteNo}.pdf` : "Quotation PDF"}
          to={emailTo}
          onToChange={setEmailTo}
          cc={emailCc}
          onCcChange={setEmailCc}
          subject={emailSubject}
          onSubjectChange={setEmailSubject}
          replyTo={emailReplyTo}
          onReplyToChange={setEmailReplyTo}
          messageTemplate={emailMessageTemplate}
          onMessageTemplateChange={(next) => {
            setEmailMessageTemplate(next);
            const bodies = buildEmailBodiesFromTemplate(current, emailTemplateId, next);
            setEmailMessage(bodies.text);
            setEmailHtml(bodies.html ?? null);
          }}
          previewText={emailMessage}
          previewHtml={emailHtml}
          busy={busy}
          onClose={() => setSendOpen(false)}
          onSend={() => void submitQuotationEmail()}
        />
      ) : null}

      {sendOpen && sendChannel === "whatsapp" ? (
        <div
          className="modal-overlay"
          onClick={() => {
            setSendOpen(false);
          }}
        >
          <div
            className="modal-box qgv1-send-modal"
            style={{ ["--modal-max-width" as string]: "560px" }}
            onClick={(e) => e.stopPropagation()}
          >
            <h3 className="modal-title">WhatsApp</h3>
              <>
                <p className="modal-msg">
                  {waCanAutoAttach
                    ? "Preview the message, then Send — the PDF attaches automatically via WhatsApp Business."
                    : "Preview the message, then Send to open WhatsApp with that text. Use Download PDF only if you need to attach the file yourself."}
                </p>
                <div className="qgv1-wa-list">
                  {current.customer.phone ? (
                    <label className="qgv1-check-row">
                      <input
                        type="checkbox"
                        checked={waSelected.includes(
                          `customer:${current.customer.phone.replace(/\D/g, "")}`,
                        )}
                        onChange={(e) => {
                          const key = `customer:${current.customer.phone.replace(/\D/g, "")}`;
                          setWaSelected((prev) =>
                            e.target.checked
                              ? [...new Set([...prev, key])]
                              : prev.filter((x) => x !== key),
                          );
                        }}
                      />
                      <span>
                        Customer — {current.customer.phone}
                        {current.customer.name ? ` (${current.customer.name})` : ""}
                      </span>
                    </label>
                  ) : null}
                  {normalizeSendSettings(sendSettings)
                    .whatsappNumbers.filter((n) => n.phone)
                    .map((n) => (
                      <label key={n.id} className="qgv1-check-row">
                        <input
                          type="checkbox"
                          checked={waSelected.includes(n.id)}
                          onChange={(e) => {
                            setWaSelected((prev) =>
                              e.target.checked
                                ? [...new Set([...prev, n.id])]
                                : prev.filter((x) => x !== n.id),
                            );
                          }}
                        />
                        <span>
                          {n.label || "Team"} — {n.phone}
                        </span>
                      </label>
                    ))}
                </div>
                <label className="field" style={{ marginTop: 10 }}>
                  <span>Extra numbers (comma-separated)</span>
                  <input
                    value={waExtra}
                    onChange={(e) => setWaExtra(e.target.value)}
                    placeholder="e.g. 9876543210, 9123456789"
                  />
                </label>
                <label className="field" style={{ marginTop: 10 }}>
                  <span>WhatsApp message</span>
                  <textarea
                    rows={9}
                    value={waMessage}
                    onChange={(e) => setWaMessage(e.target.value)}
                    placeholder="Message that will open in WhatsApp"
                  />
                </label>
                <div className="modal-btns">
                  <button
                    type="button"
                    className="btn btn-ghost"
                    onClick={() => {
                      setSendOpen(false);
                    }}
                  >
                    Cancel
                  </button>
                  <button
                    type="button"
                    className="btn btn-primary"
                    disabled={busy}
                    onClick={async () => {
                      const unique = collectWhatsAppRecipients();
                      if (!unique.length) {
                        flash("Select or enter at least one WhatsApp number.", "err");
                        return;
                      }
                      const text = (waMessage.trim() || buildWhatsAppText(current)).trim();
                      if (!text) {
                        flash("Enter a WhatsApp message before sending.", "err");
                        return;
                      }
                      setWaMessage(text);

                      setBusy(true);
                      try {
                        if (waCanAutoAttach) {
                          const pdf = await buildPdfPayload(current);
                          if (!pdf) return;

                          const result = await api<{
                            ok: boolean;
                            delivered: boolean;
                            via: string;
                            sent?: string[];
                            errors?: Array<{ phone: string; error: string }>;
                          }>("/quotation-v1/send/whatsapp", {
                            method: "POST",
                            body: JSON.stringify({
                              phones: unique.map((e) => e.phone),
                              message: text,
                              filename: pdf.filename,
                              pdfBase64: pdf.pdfBase64,
                              quotationId: current.id,
                              quoteNo: current.quoteNo,
                            }),
                          });
                          if (result.delivered) {
                            await saveQuote("sent");
                            await pushNotif(
                              current.id,
                              `Quotation ${current.quoteNo} sent on WhatsApp with PDF (${(result.sent ?? unique).length} recipient${(result.sent ?? unique).length > 1 ? "s" : ""}).`,
                            );
                            setSendOpen(false);
                            const partial = result.errors?.length
                              ? ` Some failed: ${result.errors.map((e) => e.phone).join(", ")}.`
                              : "";
                            flash(
                              result.via === "cloud"
                                ? `WhatsApp delivered with PDF attachment.${partial}`
                                : `WhatsApp handed off to your webhook with PDF.${partial}`,
                            );
                            return;
                          }
                        }

                        await saveQuote("sent");
                        await pushNotif(
                          current.id,
                          `Quotation ${current.quoteNo} opened on WhatsApp (${unique.length} number${unique.length > 1 ? "s" : ""}).`,
                        );
                        setSendOpen(false);
                        for (const e of unique) {
                          window.open(whatsappChatUrl(e.phone, text), "_blank", "noopener,noreferrer");
                        }
                        flash(
                          unique.length === 1
                            ? "WhatsApp opened with your message. Use Download PDF if you need to attach the file."
                            : `Opened WhatsApp for ${unique.length} numbers. Use Download PDF if you need to attach the file.`,
                        );
                      } catch (e) {
                        flash(e instanceof Error ? e.message : "WhatsApp send failed", "err");
                      } finally {
                        setBusy(false);
                      }
                    }}
                  >
                    Send
                  </button>
                </div>
              </>
          </div>
        </div>
      ) : null}

      {approvalLink ? (
        <div className="modal-overlay" onClick={() => setApprovalLink(null)}>
          <div className="modal-box" onClick={(e) => e.stopPropagation()}>
            <h3 className="modal-title">Customer approval link</h3>
            <p className="modal-msg mono" style={{ wordBreak: "break-all" }}>
              {approvalLink}
            </p>
            <div className="modal-btns">
              <button
                type="button"
                className="btn btn-primary"
                onClick={async () => {
                  await navigator.clipboard.writeText(approvalLink);
                  flash("Link copied.");
                }}
              >
                Copy link
              </button>
              <button type="button" className="btn btn-secondary" onClick={() => setApprovalLink(null)}>
                Close
              </button>
            </div>
          </div>
        </div>
      ) : null}

      {pdfHostQuote ? (
        <div className="qgv1-pdf-host" aria-hidden="true">
          <div className="qgv1-preview-fit">
            <QuoteSheet quote={withTypeDisplayLabel(pdfHostQuote, quoteTaxonomy)} company={company} />
          </div>
        </div>
      ) : null}

      <LineAmountReverseModal
        open={Boolean(reverseItem)}
        item={reverseItem}
        onClose={() => setReverseItemId(null)}
        onApply={({ rate, gst }) => {
          if (!reverseItemId) return;
          patch((q) => ({
            ...q,
            items: q.items.map((x) =>
              x.id === reverseItemId ? { ...x, rate, gst } : x,
            ),
          }));
        }}
      />
    </div>
  );
}
