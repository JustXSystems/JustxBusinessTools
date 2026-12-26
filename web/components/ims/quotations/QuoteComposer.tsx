"use client";

import "@/components/quotation-v1/quotation-v1.css";
import { useEffect, useMemo, useRef, useState } from "react";
import {
  Alert,
  Badge,
  Button,
  Card,
  Checkbox,
  Dialog,
  Field,
  FormGrid,
  Input,
  Select,
  Textarea,
  useToast,
} from "@/components/bos";
import { CustomerNameSuggest } from "@/components/quotation-v1/CustomerNameSuggest";
import { LineAmountReverseModal } from "@/components/quotation-v1/LineAmountReverseModal";
import { QuoteSheet } from "@/components/quotation-v1/QuoteSheet";
import { PaperFit } from "@/components/common/PaperFit";
import { ComposePreviewSplit } from "@/components/layout/ComposePreviewSplit";
import {
  ResizableColGroup,
  ResizableTh,
  useResizableTableCols,
} from "@/components/common/ResizableTableCols";
import { IMS_QUOTE_LINE_COLS } from "@/lib/resizable-table-cols";
import { SendViaEmailComposeModal } from "@/components/send-via/SendViaEmailComposeModal";
import { deliverToolArtifact, pdfBase64ToBytes } from "@/lib/artifact-delivery";
import { withBasePath } from "@/lib/base-path";
import type { ImsItem, ImsQuoteSettings } from "@/lib/ims/api";
import { imsCrm } from "@/lib/ims/crm";
import { customFieldsApi } from "@/lib/ims/custom-fields";
import { priceLists } from "@/lib/ims/price-lists";
import { purchase } from "@/lib/ims/purchase";
import {
  imsQuotations,
  type ImsQuotation,
  type ImsQuoteConvertTarget,
  type ImsQuoteStockInfo,
} from "@/lib/ims/quotations";
import { buildMailtoHref } from "@/lib/mailto";
import {
  buildQuotationEmailBodies,
  DEFAULT_CORPORATE_EMAIL_MESSAGE,
  normalizeQuotationEmailTemplateId,
  summarizeQuoteLineItems,
  type QuotationEmailVars,
} from "@/lib/quotation-email-templates";
import {
  buildTerms,
  CATEGORIES,
  CATEGORY_ENGAGEMENTS,
  computeTotals,
  customerFromSuggestion,
  DEFAULT_BUYBACK_LABEL,
  DEFAULT_GST_NOTE,
  DEFAULT_WHATSAPP_MESSAGE,
  engMeta,
  fillSendTemplate,
  countryHasStates,
  defaultStateForCountry,
  getMissingRequiredFields,
  hasCommonDiscount,
  hasEnteredDocumentGst,
  listCountries,
  mergeCustomerSuggestions,
  money,
  numToWordsIndian,
  statesForCountry,
  quotationPdfToBase64,
  sanitizeNumStr,
  sanitizeSignedNumStr,
  showDiscountColumnsOf,
  showGstColumnsOf,
  showGstNoteOf,
  withDocumentDiscount,
  withGstOverride,
  suggestCustomersFromQuotations,
  templateItems,
  typeLabel,
  uid,
  type CategoryKey,
  type CompanyProfileV1,
  type EngagementKey,
  type ProfileQuoteTerms,
  type QuoteItem,
  type QuoteStatus,
  type SuggestedCustomer,
} from "@/lib/quotation-v1";
import {
  coerceQuoteType,
  enabledQuoteCategories,
  engagementsForCategory,
  isOtherEngagement,
  resolveQuoteTaxonomy,
  taxonomyEngMeta,
  taxonomyTypeLabel,
} from "@/lib/ims/quote-taxonomy";
import { SearchableSelect } from "@/components/quote/SearchableSelect";
import { type BusinessProfileSendSettings } from "@/lib/types/business-profile";
import { api } from "@/lib/api";
import { checkPartyCodeAvailable, partyCodeTakenMessage } from "@/lib/party-code-check";
import { normalizePartyCode, normalizeQuoteNumbering, quoteNoMatchesFormat } from "@jbt/shared";
import { useIms, useImsData } from "../core";
import { ItemPickerDialog } from "../shared/pickers";
import { CustomFieldsEditor } from "../shared/CustomFieldsEditor";

type ExtendedLine = QuoteItem & { itemId?: string | null; sku?: string | null };

function waDigits(raw: string) {
  let digits = raw.replace(/\D/g, "");
  if (!digits) return "";
  if (digits.length === 11 && digits.startsWith("0")) digits = digits.slice(1);
  if (digits.length === 10) return `91${digits}`;
  return digits;
}

function forceDownloadPdf(filename: string, pdfBase64: string) {
  const bytes = pdfBase64ToBytes(pdfBase64);
  const safeName = filename.toLowerCase().endsWith(".pdf") ? filename : `${filename}.pdf`;
  const blob = new Blob([bytes.buffer as ArrayBuffer], { type: "application/octet-stream" });
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = safeName;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

type Props = {
  quote: ImsQuotation;
  onChange: (next: ImsQuotation) => void;
  company: CompanyProfileV1;
  quoteSettings: ImsQuoteSettings;
  sendSettings: BusinessProfileSendSettings;
  emailWebhookConfigured: boolean;
  whatsappAutoAttach: boolean;
  allQuotations: ImsQuotation[];
  stockByItem: Record<string, ImsQuoteStockInfo>;
  onSaved: (saved: ImsQuotation) => void;
  onNew: () => void;
  onRevise: (q: ImsQuotation) => void;
  onConvert: (q: ImsQuotation, target: ImsQuoteConvertTarget) => void;
};

export function QuoteComposer({
  quote,
  onChange,
  company,
  quoteSettings,
  sendSettings,
  emailWebhookConfigured,
  whatsappAutoAttach,
  allQuotations,
  stockByItem,
  onSaved,
  onNew,
  onRevise,
  onConvert,
}: Props) {
  const { session, can, navigate } = useIms();
  const toast = useToast();
  const sheetRef = useRef<HTMLDivElement>(null);

  const [saving, setSaving] = useState(false);
  const [exporting, setExporting] = useState(false);
  const [itemPickerOpen, setItemPickerOpen] = useState(false);
  const [reverseIdx, setReverseIdx] = useState<number | null>(null);
  const lineCols = useResizableTableCols("ims.quote.line", IMS_QUOTE_LINE_COLS);
  const [forceSignature, setForceSignature] = useState(false);

  // Customer suggestions (shared Party Registry + past quotations)
  const [partySuggestions, setPartySuggestions] = useState<SuggestedCustomer[]>([]);
  const [suggestOpen, setSuggestOpen] = useState(false);
  const [suggestIdx, setSuggestIdx] = useState(0);
  const [codeError, setCodeError] = useState<string | null>(null);

  // Email modal state
  const [emailOpen, setEmailOpen] = useState(false);
  const [emailTo, setEmailTo] = useState("");
  const [emailCc, setEmailCc] = useState("");
  const [emailReplyTo, setEmailReplyTo] = useState("");
  const [emailSubject, setEmailSubject] = useState("");
  const [emailTemplate, setEmailTemplate] = useState("");
  const [emailSending, setEmailSending] = useState(false);

  // WhatsApp modal state
  const [waOpen, setWaOpen] = useState(false);
  const [waPhones, setWaPhones] = useState("");
  const [waMsg, setWaMsg] = useState("");
  const [waSending, setWaSending] = useState(false);

  const totals = useMemo(() => computeTotals(quote, company), [quote, company]);
  const showGstCols = showGstColumnsOf(quote);
  const showGstNote = showGstNoteOf(quote);
  const showDiscCols = showDiscountColumnsOf(quote);
  const profileTerms = (quoteSettings.termsByEngagement ?? {}) as ProfileQuoteTerms;
  const quoteCustomDefs = useImsData(() => customFieldsApi.list("quotation").then((r) => r.fields.filter((f) => f.active)), []);
  const partyPriceList = useImsData(
    () =>
      quote.partyId
        ? purchase.party(quote.partyId).then((d) => d.party.priceListId ?? null)
        : Promise.resolve(null),
    [quote.partyId],
  );
  const isOwner = session.access.role === "owner";
  const canSales = can("sales");
  const canBom = can("bom");
  const numbering = normalizeQuoteNumbering(company.quoteNumbering, company.name);
  const activeNumberKind =
    numbering.format === "structured"
      ? "structured"
      : quoteSettings.numberingMode === "ims_fy"
        ? "ims_fy"
        : "legacy";
  const needsNumberFormatConvert =
    Boolean(quote.quoteNo) &&
    !quoteNoMatchesFormat(
      quote.quoteNo,
      activeNumberKind,
      activeNumberKind === "ims_fy" ? undefined : numbering.dateSeparator,
    );

  const signatureLocked = Boolean(
    quote.quoteNo &&
      quote.createdByUserId != null &&
      session.actor.userId != null &&
      quote.createdByUserId !== session.actor.userId,
  );

  // Query shared Party Registry when typing customer name
  useEffect(() => {
    const q = quote.customer.name.trim();
    if (q.length < 2) return;
    let cancelled = false;
    const timer = setTimeout(() => {
      void api<{
        suggestions?: Array<SuggestedCustomer & { id?: string }>;
      }>(`/parties/suggest?kind=customer&q=${encodeURIComponent(q)}`)
        .then((res) => {
          if (cancelled) return;
          const list: SuggestedCustomer[] = (res.suggestions ?? []).map((s) => ({
            key: s.id || s.key || s.phone || s.name,
            sourceQuoteId: "",
            partyId: s.id || s.partyId,
            name: s.name,
            company: s.company ?? "",
            code: (s as { code?: string }).code ?? "",
            phone: s.phone ?? "",
            email: s.email ?? "",
            gstin: s.gstin ?? "",
            address: s.address ?? "",
            city: s.city ?? "",
            state: s.state ?? "",
            country: s.country ?? "",
            source: "party",
          }));
          setPartySuggestions(list);
        })
        .catch(() => {
          if (!cancelled) setPartySuggestions([]);
        });
    }, 180);
    return () => {
      cancelled = true;
      clearTimeout(timer);
    };
  }, [quote.customer.name]);

  useEffect(() => {
    const code = normalizePartyCode(quote.customer.code);
    if (!code) {
      setCodeError(null);
      return;
    }
    let cancelled = false;
    const timer = setTimeout(() => {
      void checkPartyCodeAvailable(code, { exceptId: quote.partyId, name: quote.customer.company || quote.customer.name })
        .then((result) => {
          if (!cancelled) setCodeError(partyCodeTakenMessage(result));
        })
        .catch(() => {
          if (!cancelled) setCodeError(null);
        });
    }, 220);
    return () => {
      cancelled = true;
      clearTimeout(timer);
    };
  }, [quote.customer.code, quote.customer.name, quote.customer.company, quote.partyId]);

  const customerSuggestions = useMemo(() => {
    const activeParty = quote.customer.name.trim().length >= 2 ? partySuggestions : [];
    const fromQuotes = suggestCustomersFromQuotations(allQuotations, quote.customer.name);
    return mergeCustomerSuggestions(activeParty, fromQuotes);
  }, [allQuotations, quote.customer.name, partySuggestions]);

  const setField = <K extends keyof ImsQuotation>(key: K, value: ImsQuotation[K]) => {
    onChange({ ...quote, [key]: value });
  };
  const onChangeQuoteGst = (gstOverride: ImsQuotation["gstOverride"]) => {
    onChange(withGstOverride(quote, gstOverride));
  };

  const setCustomer = <K extends keyof ImsQuotation["customer"]>(key: K, value: string) => {
    onChange({ ...quote, customer: { ...quote.customer, [key]: value } });
  };

  const setCategory = (cat: CategoryKey) => {
    const tax = resolveQuoteTaxonomy(quoteSettings);
    const coerced = coerceQuoteType(tax, cat, quote.engagement);
    const engLabel = taxonomyEngMeta(tax, coerced.category, coerced.engagement).label;
    onChange({
      ...quote,
      category: coerced.category,
      engagement: coerced.engagement,
      engagementCustomLabel: isOtherEngagement(coerced.engagement, engLabel)
        ? quote.engagementCustomLabel
        : "",
      notes: buildTerms(coerced.category, coerced.engagement, profileTerms),
    });
  };

  const setEngagement = (eng: EngagementKey) => {
    const tax = resolveQuoteTaxonomy(quoteSettings);
    const engLabel = taxonomyEngMeta(tax, quote.category, eng).label;
    onChange({
      ...quote,
      engagement: eng,
      engagementCustomLabel: isOtherEngagement(eng, engLabel) ? quote.engagementCustomLabel : "",
      notes: buildTerms(quote.category, eng, profileTerms),
    });
  };

  const lines = quote.items as ExtendedLine[];

  const updateLine = (idx: number, patch: Partial<ExtendedLine>) => {
    if (patch.discount !== undefined && hasCommonDiscount(quote)) return;
    const next = lines.map((it, i) => (i === idx ? { ...it, ...patch } : it));
    setField("items", next);
  };

  const addBlankLine = (buyback = false) => {
    setField("items", [
      ...lines,
      {
        id: uid(),
        desc: buyback ? "Old Battery / Equipment Buyback" : "",
        hsn: "",
        unit: "nos",
        qty: 1,
        rate: buyback ? "-1000" : "",
        gst: buyback ? 0 : 18,
        discount: 0,
      },
    ]);
  };

  const addCatalogItem = (item: ImsItem) => {
    const nextLine: ExtendedLine = {
      id: uid(),
      itemId: item.id,
      sku: item.sku ?? null,
      desc: item.name,
      hsn: item.hsn ?? "",
      unit: item.unit || "nos",
      qty: 1,
      rate: item.sellingPrice > 0 ? String(item.sellingPrice) : "",
      gst: Number.isFinite(item.gstRate) ? item.gstRate : 18,
      discount: 0,
    };
    const isOnlyEmpty = lines.length === 1 && !lines[0].desc.trim() && !lines[0].rate;
    const nextItems = isOnlyEmpty ? [nextLine] : [...lines, nextLine];
    setField("items", nextItems);
    toast.show({ tone: "emerald", title: `Added ${item.name}` });
    const listId = partyPriceList.data;
    if (!listId) return;
    void priceLists.rate(listId, item.id).then((out) => {
      if (out.rate.source !== "price_list") return;
      setField(
        "items",
        nextItems.map((l) => (l.id === nextLine.id ? { ...l, rate: String(out.rate.rate) } : l)),
      );
    });
  };

  const loadTemplateLines = () => {
    const tpl = templateItems(quote.category, quote.engagement);
    if (!tpl.length) {
      toast.show({ tone: "blue", title: "No built-in template items for this Category / For combination." });
      return;
    }
    setField("items", tpl);
    toast.show({ tone: "emerald", title: `Loaded ${tpl.length} template line${tpl.length === 1 ? "" : "s"}` });
  };

  const removeLine = (idx: number) => {
    if (lines.length <= 1) {
      setField("items", [{ id: uid(), desc: "", hsn: "", unit: "nos", qty: 1, rate: "", gst: 18, discount: 0 }]);
      return;
    }
    setField("items", lines.filter((_, i) => i !== idx));
  };

  const saveQuote = async (nextStatus?: QuoteStatus, historyEvent?: string) => {
    const missing = getMissingRequiredFields(quote);
    if (missing.length) {
      toast.show({ tone: "coral", title: `Required: ${missing.join(", ")}` });
      return null;
    }
    const latestCode = await checkPartyCodeAvailable(quote.customer.code, {
      exceptId: quote.partyId,
      name: quote.customer.company || quote.customer.name,
    }).catch(() => null);
    const taken = latestCode ? partyCodeTakenMessage(latestCode) : codeError;
    if (taken) {
      setCodeError(taken);
      toast.show({ tone: "coral", title: taken });
      return null;
    }
    const crmCfg = session.settings?.moduleConfigs?.crm;
    const discountGate = Number(crmCfg?.discountApprovalPct ?? 0);
    if (discountGate > 0) {
      const maxLineDisc = Math.max(
        0,
        ...((quote.items ?? []) as Array<{ discount?: number | string }>).map((it) => Number(it.discount) || 0),
      );
      if (maxLineDisc > discountGate && !can("approvals")) {
        try {
          const gate = await imsCrm.approvalsCheck({ discountPct: maxLineDisc, creditExposureInr: 0 });
          if (gate.required) {
            toast.show({
              tone: "coral",
              title: gate.reasons[0] || `Discount ${maxLineDisc}% needs Approvals (gate ${discountGate}%)`,
            });
            return null;
          }
        } catch {
          toast.show({ tone: "coral", title: `Discount ${maxLineDisc}% exceeds CRM approval gate ${discountGate}%` });
          return null;
        }
      }
    }
    setSaving(true);
    try {
      const statusToSave = nextStatus ?? quote.status;
      const now = new Date().toISOString();
      const nextHistory = [
        ...(quote.history ?? []),
        ...(historyEvent ? [{ ts: now, event: historyEvent }] : []),
      ];
      const payload: ImsQuotation = {
        ...quote,
        typeDisplayLabel: taxonomyTypeLabel(
          resolveQuoteTaxonomy(quoteSettings),
          quote.category,
          quote.engagement,
          quote.categoryCustomLabel,
          quote.engagementCustomLabel,
        ),
        status: statusToSave,
        history: nextHistory,
        companySnapshot: company,
      };
      const res = await imsQuotations.save(payload, {
        historyAction: nextStatus ? `status:${nextStatus}` : quote.quoteNo ? "update" : "create",
        forceSignature,
        grandTotal: totals.grand,
      });
      onSaved(res.quotation);
      setForceSignature(false);
      toast.show({ tone: "emerald", title: `Saved ${res.quotation.quoteNo} (${res.quotation.status})` });
      return res.quotation;
    } catch (err) {
      toast.show({ tone: "coral", title: err instanceof Error ? err.message : "Failed to save quotation" });
      return null;
    } finally {
      setSaving(false);
    }
  };

  const convertSavedQuoteNumber = async () => {
    if (!quote.quoteNo) return;
    if (
      !window.confirm(
        `Convert ${quote.quoteNo} to the active numbering format? A new quotation number will be assigned.`,
      )
    ) {
      return;
    }
    setSaving(true);
    try {
      const res = await imsQuotations.convertNumbering(quote.id);
      if (res.converted) onSaved(res.quotation);
      toast.show({
        tone: "emerald",
        title: res.converted
          ? `Converted ${res.previousQuoteNo} to ${res.quotation.quoteNo}`
          : `${quote.quoteNo} already uses the active numbering format`,
      });
    } catch (err) {
      toast.show({
        tone: "coral",
        title: err instanceof Error ? err.message : "Could not convert quotation number",
      });
    } finally {
      setSaving(false);
    }
  };

  const generatePdfBase64 = async (savedQuote: ImsQuotation) => {
    const stamped: ImsQuotation = {
      ...savedQuote,
      typeDisplayLabel: taxonomyTypeLabel(
        resolveQuoteTaxonomy(quoteSettings),
        savedQuote.category,
        savedQuote.engagement,
        savedQuote.categoryCustomLabel,
        savedQuote.engagementCustomLabel,
      ),
    };
    const { pdfBase64 } = await quotationPdfToBase64(stamped, company);
    return pdfBase64;
  };

  const handleDownloadPdf = async () => {
    setExporting(true);
    try {
      const saved = quote.quoteNo ? quote : await saveQuote();
      if (!saved) return;
      const pdfBase64 = await generatePdfBase64(saved);
      const filename = `${(saved.quoteNo || "quotation").replace(/[^A-Za-z0-9_-]+/g, "_")}.pdf`;
      const delivered = await deliverToolArtifact({
        toolId: "quotationv1",
        filename,
        mimeType: "application/pdf",
        bytes: pdfBase64ToBytes(pdfBase64),
      }).catch(() => null);
      if (!delivered) {
        forceDownloadPdf(filename, pdfBase64);
      }
      toast.show({ tone: "emerald", title: `PDF ready: ${filename}` });
    } catch (err) {
      toast.show({ tone: "coral", title: err instanceof Error ? err.message : "PDF export failed" });
    } finally {
      setExporting(false);
    }
  };

  const approvalUrl = useMemo(() => {
    if (!quote.approvalToken) return "";
    const path = withBasePath(`/q/${encodeURIComponent(quote.approvalToken)}`);
    return typeof window !== "undefined" ? `${window.location.origin}${path}` : path;
  }, [quote.approvalToken]);

  const copyApprovalLink = async () => {
    const saved = quote.quoteNo && quote.status === "sent" ? quote : await saveQuote("sent", "Approval link copied");
    if (!saved) return;
    const url = `${window.location.origin}${withBasePath(`/q/${encodeURIComponent(saved.approvalToken)}`)}`;
    await navigator.clipboard.writeText(url).catch(() => undefined);
    await imsQuotations.addAlert(saved.id, `Approval link copied for ${saved.quoteNo}`).catch(() => undefined);
    toast.show({ tone: "emerald", title: "Customer approval link copied" });
  };

  const buildEmailVars = (saved: ImsQuotation): QuotationEmailVars => {
    const summary = summarizeQuoteLineItems(saved.items);
    return {
      companyName: company.name,
      companyPhone: company.phone || "",
      companyEmail: company.email || "",
      companyAddress: company.address || "",
      companyGstin: company.gstin || "",
      customerName: saved.customer.name || saved.customer.company || "Customer",
      quoteNo: saved.quoteNo || "",
      date: saved.date || "",
      validTill: saved.validTill || "",
      grandTotal: `₹${money(totals.grand)}`,
      grandTotalWords: "",
      typeLabel: typeLabel({
        ...saved,
        typeDisplayLabel: taxonomyTypeLabel(
          resolveQuoteTaxonomy(quoteSettings),
          saved.category,
          saved.engagement,
          saved.categoryCustomLabel,
          saved.engagementCustomLabel,
        ),
      }),
      quoteLink: approvalUrl,
      LoggedinUserName: saved.preparedBy || session.actor.name || "",
      LogginUserPhonenumber: saved.preparedByPhone || company.phone || "",
      lineItems: summary.lineItems,
      moreItemsCount: summary.moreItemsCount,
    };
  };

  const openEmailDialog = async () => {
    const saved = quote.quoteNo ? quote : await saveQuote();
    if (!saved) return;
    const templateId = normalizeQuotationEmailTemplateId(
      quoteSettings.defaultEmailTemplateId || sendSettings.email?.templateId,
    );
    const built = buildQuotationEmailBodies({
      templateId,
      customPlainMessage: sendSettings.email?.message,
      customCorporateMessage: sendSettings.email?.corporateMessage || DEFAULT_CORPORATE_EMAIL_MESSAGE,
      vars: buildEmailVars(saved),
    });
    setEmailTo(saved.customer.email || "");
    setEmailCc(sendSettings.email?.cc || company.salesEmail || "");
    setEmailReplyTo(sendSettings.email?.replyTo || saved.preparedByEmail || company.email || "");
    setEmailSubject(
      `Quotation ${saved.quoteNo || ""} — ${typeLabel({
        ...saved,
        typeDisplayLabel: taxonomyTypeLabel(
          resolveQuoteTaxonomy(quoteSettings),
          saved.category,
          saved.engagement,
          saved.categoryCustomLabel,
          saved.engagementCustomLabel,
        ),
      })} (${company.name})`.trim(),
    );
    setEmailTemplate(built.text);
    setEmailOpen(true);
  };

  const handleSendEmail = async () => {
    if (!emailTo.trim()) {
      toast.show({ tone: "coral", title: "Recipient email is required" });
      return;
    }
    setEmailSending(true);
    try {
      const saved = await saveQuote("sent", `Emailed to ${emailTo.trim()}`);
      if (!saved) return;
      const pdfBase64 = await generatePdfBase64(saved);
      const filename = `${(saved.quoteNo || "quotation").replace(/[^A-Za-z0-9_-]+/g, "_")}.pdf`;
      const templateId = normalizeQuotationEmailTemplateId(
        quoteSettings.defaultEmailTemplateId || sendSettings.email?.templateId,
      );
      const built = buildQuotationEmailBodies({
        templateId,
        customPlainMessage: emailTemplate.trim(),
        customCorporateMessage: emailTemplate.trim(),
        vars: buildEmailVars(saved),
      });
      const res = await imsQuotations.sendEmail({
        to: emailTo.trim(),
        cc: emailCc.trim(),
        replyTo: emailReplyTo.trim(),
        subject: emailSubject.trim(),
        message: emailTemplate.trim(),
        html: built.html,
        templateId,
        quotationId: saved.id,
        quoteNo: saved.quoteNo,
        filename,
        pdfBase64,
        fromName: company.name,
        fromEmail: company.email,
      });
      setEmailOpen(false);
      if (res.delivered) {
        toast.show({ tone: "emerald", title: `Email sent to ${emailTo.trim()}` });
      } else {
        forceDownloadPdf(filename, pdfBase64);
        window.open(buildMailtoHref({ to: emailTo.trim(), cc: emailCc.trim(), subject: emailSubject.trim(), body: emailTemplate.trim() }), "_blank");
        toast.show({ tone: "blue", title: res.hint || "Saved to Email Outbox and opened mail client." });
      }
    } catch (err) {
      toast.show({ tone: "coral", title: err instanceof Error ? err.message : "Email send failed" });
    } finally {
      setEmailSending(false);
    }
  };

  const openWhatsappDialog = async () => {
    const saved = quote.quoteNo ? quote : await saveQuote();
    if (!saved) return;
    const defaultMsg = fillSendTemplate(sendSettings.whatsappMessage || DEFAULT_WHATSAPP_MESSAGE, {
      customer: saved.customer.name || saved.customer.company || "Customer",
      quoteNo: saved.quoteNo || "",
      amount: `₹${money(totals.grand)}`,
      company: company.name,
      approvalUrl,
    });
    setWaPhones(saved.customer.phone || "");
    setWaMsg(defaultMsg);
    setWaOpen(true);
  };

  const handleSendWhatsapp = async () => {
    const phones = waPhones
      .split(/[,;\s]+/)
      .map(waDigits)
      .filter((p) => p.length >= 10);
    if (!phones.length) {
      toast.show({ tone: "coral", title: "Enter at least one valid WhatsApp number" });
      return;
    }
    setWaSending(true);
    try {
      const saved = await saveQuote("sent", `Sent via WhatsApp to ${phones.join(", ")}`);
      if (!saved) return;
      const pdfBase64 = await generatePdfBase64(saved);
      const filename = `${(saved.quoteNo || "quotation").replace(/[^A-Za-z0-9_-]+/g, "_")}.pdf`;
      const res = await imsQuotations.sendWhatsapp({
        phones,
        message: waMsg.trim(),
        filename,
        pdfBase64,
        quotationId: saved.id,
        quoteNo: saved.quoteNo,
      });
      setWaOpen(false);
      if (res.delivered) {
        toast.show({ tone: "emerald", title: `WhatsApp PDF sent to ${phones.join(", ")}` });
      } else {
        forceDownloadPdf(filename, pdfBase64);
        window.open(`https://wa.me/${phones[0]}?text=${encodeURIComponent(waMsg.trim())}`, "_blank", "noopener,noreferrer");
        toast.show({ tone: "blue", title: "Downloaded PDF and opened WhatsApp Web — attach the PDF and send." });
      }
    } catch (err) {
      toast.show({ tone: "coral", title: err instanceof Error ? err.message : "WhatsApp send failed" });
    } finally {
      setWaSending(false);
    }
  };

  const taxonomy = resolveQuoteTaxonomy(quoteSettings);
  const categoryOptions = enabledQuoteCategories(taxonomy);
  const engagementsForCat = engagementsForCategory(taxonomy, quote.category);
  const quoteTypeDisplayLabel = taxonomyTypeLabel(
    taxonomy,
    quote.category,
    quote.engagement,
    quote.categoryCustomLabel,
    quote.engagementCustomLabel,
  );
  const quoteForSheet = { ...quote, typeDisplayLabel: quoteTypeDisplayLabel };

  // Unsaved drafts: snap Category/For onto the enabled catalog when settings load/change.
  useEffect(() => {
    if (quote.quoteNo) return;
    const tax = resolveQuoteTaxonomy(quoteSettings);
    const coerced = coerceQuoteType(tax, quote.category, quote.engagement);
    if (!coerced.changed) return;
    const engLabel = taxonomyEngMeta(tax, coerced.category, coerced.engagement).label;
    onChange({
      ...quote,
      category: coerced.category,
      engagement: coerced.engagement,
      engagementCustomLabel: isOtherEngagement(coerced.engagement, engLabel)
        ? quote.engagementCustomLabel
        : "",
      notes: buildTerms(coerced.category, coerced.engagement, profileTerms),
    });
    // Intentionally omit full `quote` — only re-coerce when type keys or settings change.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [quote.quoteNo, quote.category, quote.engagement, quoteSettings]);

  return (
    <div style={{ display: "grid", gap: 14 }}>
      {/* Top Action Bar */}
      <Card interactive={false} className="ims-q-no-print">
        <div className="ims-between" style={{ flexWrap: "wrap", gap: 10 }}>
          <div style={{ display: "flex", alignItems: "center", gap: 8, flexWrap: "wrap" }}>
            <span className="ims-mono ims-strong" style={{ fontSize: 15 }}>
              {quote.quoteNo || "New Quotation"}
            </span>
            <Badge tone={quote.status === "approved" ? "emerald" : quote.status === "rejected" ? "coral" : quote.status === "sent" ? "amber" : "blue"}>
              {quote.status}
            </Badge>
            {quote.revision && quote.revision > 1 ? <Badge tone="neutral">Rev R{quote.revision}</Badge> : null}
            {needsNumberFormatConvert ? (
              <Button size="sm" variant="secondary" disabled={saving} onClick={() => void convertSavedQuoteNumber()}>
                Convert to active format
              </Button>
            ) : null}
            {quote.enquiryId ? (
              <Button size="sm" variant="ghost" onClick={() => navigate("enquiries", `open:${quote.enquiryId}`)}>
                📩 {quote.enquiryNo ?? "Enquiry"} ↗
              </Button>
            ) : null}
            {quote.conversions?.salesOrderId ? (
              <Button size="sm" variant="ghost" onClick={() => navigate("salesOrders", `open:${quote.conversions!.salesOrderId}`)}>
                SO {quote.conversions.salesOrderNo ?? "View"} ↗
              </Button>
            ) : null}
            {quote.conversions?.invoiceId ? (
              <Button size="sm" variant="ghost" onClick={() => navigate("sales", `open:${quote.conversions!.invoiceId}`)}>
                INV {quote.conversions.invoiceNo ?? "View"} ↗
              </Button>
            ) : null}
            {quote.conversions?.bomId ? (
              <Button size="sm" variant="ghost" onClick={() => navigate("bom", quote.conversions!.bomId!)}>
                BOM {quote.conversions.bomDocNo ?? "View"} ↗
              </Button>
            ) : null}
          </div>

          <div className="ims-q-actions-bar">
            <Button size="sm" variant="ghost" onClick={onNew}>
              + New
            </Button>
            <Button size="sm" variant="primary" disabled={saving} onClick={() => void saveQuote()}>
              {saving ? "Saving…" : quote.quoteNo ? "Save changes" : "Save draft"}
            </Button>
            {quote.status === "draft" ? (
              <Button size="sm" variant="secondary" disabled={saving} onClick={() => void saveQuote("submitted", "Submitted")}>
                Submit
              </Button>
            ) : null}
            {quote.status !== "approved" ? (
              <Button size="sm" variant="secondary" disabled={saving} onClick={() => void saveQuote("approved", "Marked approved")}>
                Approve
              </Button>
            ) : null}
            {quote.quoteNo ? (
              <Button size="sm" variant="ghost" disabled={saving} onClick={() => onRevise(quote)}>
                Revise (R{(quote.revision ?? 1) + 1})
              </Button>
            ) : null}
            <Button size="sm" variant="secondary" disabled={exporting} onClick={() => void handleDownloadPdf()}>
              {exporting ? "PDF…" : "PDF"}
            </Button>
            <Button size="sm" variant="ghost" onClick={() => window.print()}>
              Print
            </Button>
            <Button size="sm" variant="secondary" onClick={() => void openEmailDialog()}>
              Email
            </Button>
            <Button size="sm" variant="secondary" onClick={() => void openWhatsappDialog()}>
              WhatsApp
            </Button>
            <Button size="sm" variant="ghost" onClick={() => void copyApprovalLink()}>
              Approval Link
            </Button>
          </div>
        </div>

        {/* IMS-Native 1-Click Conversions */}
        {quote.quoteNo ? (
          <div style={{ marginTop: 10, paddingTop: 10, borderTop: "1px solid var(--bos-border, #e2e8f0)", display: "flex", gap: 8, flexWrap: "wrap", alignItems: "center" }}>
            <span style={{ fontSize: 12, color: "var(--bos-text-muted)", fontWeight: 600 }}>Convert inside IMS:</span>
            {canSales ? (
              <>
                <Button size="sm" variant="secondary" onClick={() => onConvert(quote, "sales_order")}>
                  → Sales Order
                </Button>
                <Button size="sm" variant="secondary" onClick={() => onConvert(quote, "proforma")}>
                  → Proforma Invoice
                </Button>
                <Button size="sm" variant="secondary" onClick={() => onConvert(quote, "invoice")}>
                  → Draft Tax Invoice
                </Button>
              </>
            ) : null}
            {canBom ? (
              <Button size="sm" variant="secondary" onClick={() => onConvert(quote, "bom")}>
                → Customer BOM
              </Button>
            ) : null}
          </div>
        ) : null}
      </Card>

      {/* Main Split: Composer (Left) + Exact V1 Live Preview Sheet (Right) */}
      <ComposePreviewSplit
        className="ims-q-split"
        storageKey="ims.quote.split"
        composeLabel="Composer"
        previewLabel="PDF preview"
        compose={
        <div style={{ display: "grid", gap: 14 }} className="ims-q-no-print">
          {/* 1. Category, Engagement & Dates */}
          <Card interactive={false}>
            <div style={{ display: "grid", gap: 12 }}>
              <b style={{ fontSize: 14 }}>Quotation details</b>
              <FormGrid>
                <Field label="Category">
                  {({ id }) => (
                    <SearchableSelect
                      id={id}
                      aria-label="Category"
                      placeholder="Search category…"
                      value={quote.category}
                      options={categoryOptions.map((c) => ({
                        value: c.key,
                        label: c.label,
                        searchText: c.code,
                      }))}
                      onChange={(key) => setCategory(key as CategoryKey)}
                    />
                  )}
                </Field>
                <Field label="For (Engagement)">
                  {({ id }) => (
                    <SearchableSelect
                      id={id}
                      aria-label="Quotation For"
                      placeholder="Search quotation for…"
                      value={quote.engagement}
                      options={engagementsForCat.map((eng) => {
                        const meta = taxonomyEngMeta(taxonomy, quote.category, eng);
                        return { value: eng, label: meta.label, searchText: meta.code };
                      })}
                      onChange={(key) => setEngagement(key as EngagementKey)}
                    />
                  )}
                </Field>
                {quote.category === "other" ? (
                  <Field label="Custom category label">
                    {({ id }) => (
                      <Input
                        id={id}
                        value={quote.categoryCustomLabel}
                        placeholder="e.g. CCTV / Networking"
                        onChange={(e) => setField("categoryCustomLabel", e.target.value)}
                      />
                    )}
                  </Field>
                ) : null}
                {isOtherEngagement(
                  quote.engagement,
                  taxonomyEngMeta(taxonomy, quote.category, quote.engagement).label,
                ) ? (
                  <Field label="Other details *" hint="Required when For is Other">
                    {({ id }) => (
                      <Input
                        id={id}
                        value={quote.engagementCustomLabel}
                        placeholder="Describe the work / scope…"
                        onChange={(e) => setField("engagementCustomLabel", e.target.value)}
                      />
                    )}
                  </Field>
                ) : null}
                <Field label="Quotation Date">
                  {({ id }) => <Input id={id} type="date" value={quote.date} onChange={(e) => setField("date", e.target.value)} />}
                </Field>
                <Field label="Valid Till">
                  {({ id }) => <Input id={id} type="date" value={quote.validTill} onChange={(e) => setField("validTill", e.target.value)} />}
                </Field>
                <Field label="Follow-up Date" hint="Triggers daily reminder">
                  {({ id }) => <Input id={id} type="date" value={quote.followUpDate} onChange={(e) => setField("followUpDate", e.target.value)} />}
                </Field>
              </FormGrid>
            </div>
          </Card>

          {/* 2. Customer (Shared Party Registry Suggest) */}
          <Card interactive={false}>
            <div className="qgv1-customer-sections">
              <b style={{ fontSize: 14 }}>Customer details</b>
              <div className="qgv1-customer-section">
                <h4>Identity</h4>
                <FormGrid>
                  <Field label="Customer / Company Name *">
                    {() => (
                      <CustomerNameSuggest
                        hideLabel
                        value={quote.customer.name}
                        suggestions={customerSuggestions}
                        open={suggestOpen}
                        activeIndex={suggestIdx}
                        onOpenChange={setSuggestOpen}
                        onActiveIndexChange={setSuggestIdx}
                        onValueChange={(val) => {
                          setCustomer("name", val);
                          setSuggestOpen(true);
                          setSuggestIdx(0);
                        }}
                        onSelect={(s) => {
                          const c = customerFromSuggestion(s);
                          onChange({ ...quote, partyId: s.partyId ?? quote.partyId, customer: c });
                          setSuggestOpen(false);
                        }}
                      />
                    )}
                  </Field>
                  <Field label="Owner / Person Name">
                    {({ id }) => <Input id={id} value={quote.customer.company} onChange={(e) => setCustomer("company", e.target.value)} />}
                  </Field>
                  <Field
                    label="Client / party code"
                    hint="Optional · must be unique across the party master"
                    error={codeError || undefined}
                  >
                    {({ id, describedBy, invalid }) => (
                      <Input
                        id={id}
                        aria-describedby={describedBy}
                        aria-invalid={invalid}
                        value={quote.customer.code || ""}
                        maxLength={24}
                        placeholder="e.g. C001"
                        onChange={(e) =>
                          setCustomer(
                            "code",
                            e.target.value
                              .toUpperCase()
                              .replace(/[^A-Z0-9_-]/gi, "")
                              .slice(0, 24),
                          )
                        }
                      />
                    )}
                  </Field>
                </FormGrid>
              </div>
              <div className="qgv1-customer-section">
                <h4>Address</h4>
                <FormGrid>
                  <Field label="Site / billing address">
                    {({ id }) => (
                      <Textarea
                        id={id}
                        rows={3}
                        value={quote.customer.address}
                        onChange={(e) => setCustomer("address", e.target.value)}
                      />
                    )}
                  </Field>
                  <Field label="Country">
                    {({ id }) => (
                      <Select
                        id={id}
                        value={quote.customer.country || "India"}
                        onChange={(e) => {
                          const country = e.target.value;
                          onChange({
                            ...quote,
                            customer: {
                              ...quote.customer,
                              country,
                              state: defaultStateForCountry(country, quote.customer.state),
                            },
                          });
                        }}
                      >
                        {listCountries().map((c) => (
                          <option key={c.code} value={c.name}>
                            {c.name}
                          </option>
                        ))}
                      </Select>
                    )}
                  </Field>
                  <Field label="State / Province">
                    {({ id }) =>
                      countryHasStates(quote.customer.country) ? (
                        <Select
                          id={id}
                          value={
                            statesForCountry(quote.customer.country).includes(quote.customer.state)
                              ? quote.customer.state
                              : defaultStateForCountry(quote.customer.country)
                          }
                          onChange={(e) => setCustomer("state", e.target.value)}
                        >
                          {statesForCountry(quote.customer.country).map((st) => (
                            <option key={st} value={st}>
                              {st}
                            </option>
                          ))}
                        </Select>
                      ) : (
                        <Input
                          id={id}
                          value={quote.customer.state || ""}
                          onChange={(e) => setCustomer("state", e.target.value)}
                          placeholder="State / province / region"
                        />
                      )
                    }
                  </Field>
                  <Field label="City">
                    {({ id }) => <Input id={id} value={quote.customer.city} onChange={(e) => setCustomer("city", e.target.value)} />}
                  </Field>
                </FormGrid>
              </div>
              <div className="qgv1-customer-section">
                <h4>Tax &amp; contact</h4>
                <FormGrid>
                  <Field label="GSTIN">
                    {({ id }) => (
                      <Input
                        id={id}
                        value={quote.customer.gstin}
                        maxLength={15}
                        onChange={(e) => setCustomer("gstin", e.target.value.toUpperCase())}
                      />
                    )}
                  </Field>
                  <Field label="Phone *">
                    {({ id }) => <Input id={id} value={quote.customer.phone} onChange={(e) => setCustomer("phone", e.target.value)} />}
                  </Field>
                  <Field label="Email">
                    {({ id }) => <Input id={id} type="email" value={quote.customer.email} onChange={(e) => setCustomer("email", e.target.value)} />}
                  </Field>
                </FormGrid>
              </div>
            </div>
          </Card>

          {/* 3. Line Items (Hybrid: IMS Catalog + V1 Templates + Buyback + Reverse Calc) */}
          <Card interactive={false}>
            <div style={{ display: "grid", gap: 10 }}>
              <div className="ims-between" style={{ flexWrap: "wrap", gap: 8 }}>
                <b style={{ fontSize: 14 }}>Line items</b>
                <div style={{ display: "flex", gap: 6, flexWrap: "wrap" }}>
                  <Button size="sm" variant="primary" onClick={() => setItemPickerOpen(true)}>
                    + Pick IMS Item
                  </Button>
                  <Button size="sm" variant="secondary" onClick={loadTemplateLines}>
                    Load V1 Template
                  </Button>
                  <Button size="sm" variant="secondary" onClick={() => addBlankLine(false)}>
                    + Free Line
                  </Button>
                  <Button size="sm" variant="ghost" onClick={() => addBlankLine(true)}>
                    + Buyback (−)
                  </Button>
                </div>
              </div>

              <div style={{ overflowX: "auto" }}>
                <table
                  className={`ims-q-line-table rtc-table${lineCols.activeId ? " is-col-resizing" : ""}`}
                  style={lineCols.tableStyle}
                >
                  <ResizableColGroup cols={IMS_QUOTE_LINE_COLS} widths={lineCols.widths} />
                  <thead>
                    <tr>
                      {(
                        [
                          ["desc", "Description"],
                          ["hsn", "HSN"],
                          ["unit", "Unit"],
                          ["qty", "Qty"],
                          ["rate", "Rate (₹)"],
                          ["disc", "Disc %"],
                          ["gst", "GST %"],
                          ["act", ""],
                        ] as const
                      ).map(([id, label]) => {
                        const col = IMS_QUOTE_LINE_COLS.find((c) => c.id === id)!;
                        return (
                          <ResizableTh
                            key={id}
                            col={col}
                            widths={lineCols.widths}
                            activeId={lineCols.activeId}
                            beginResize={lineCols.beginResize}
                            nudge={lineCols.nudge}
                            reset={lineCols.reset}
                          >
                            {label}
                          </ResizableTh>
                        );
                      })}
                    </tr>
                  </thead>
                  <tbody>
                    {lines.map((it, idx) => {
                      const stock = it.itemId ? stockByItem[it.itemId] : undefined;
                      const qtyNum = Number(it.qty) || 0;
                      const stockClass = !stock
                        ? ""
                        : stock.free <= 0
                          ? "ims-q-stock-out"
                          : stock.free < qtyNum
                            ? "ims-q-stock-low"
                            : "ims-q-stock-ok";
                      return (
                        <tr key={it.id || idx}>
                          <td>
                            <Input
                              value={it.desc}
                              placeholder="Item / service description"
                              onChange={(e) => updateLine(idx, { desc: e.target.value })}
                            />
                            {stock ? (
                              <span className={`ims-q-stock-pill ${stockClass}`}>
                                {stock.free > 0 ? `${stock.free} ${stock.unit} free` : `Out of stock (${stock.currentStock} on hand)`}
                              </span>
                            ) : null}
                          </td>
                          <td>
                            <Input value={it.hsn ?? ""} placeholder="HSN" onChange={(e) => updateLine(idx, { hsn: e.target.value })} />
                          </td>
                          <td>
                            <Input value={it.unit ?? "nos"} onChange={(e) => updateLine(idx, { unit: e.target.value })} />
                          </td>
                          <td>
                            <Input
                              value={String(it.qty ?? "")}
                              onChange={(e) => updateLine(idx, { qty: sanitizeNumStr(e.target.value) })}
                            />
                          </td>
                          <td>
                            <Input
                              value={String(it.rate ?? "")}
                              placeholder="0.00"
                              onChange={(e) => updateLine(idx, { rate: sanitizeSignedNumStr(e.target.value) })}
                            />
                          </td>
                          <td>
                            <Input
                              value={String(hasCommonDiscount(quote) ? 0 : (it.discount ?? ""))}
                              disabled={hasCommonDiscount(quote)}
                              onChange={(e) => updateLine(idx, { discount: sanitizeNumStr(e.target.value) })}
                            />
                          </td>
                          <td>
                            <Input
                              value={String(it.gst ?? "")}
                              onChange={(e) => updateLine(idx, { gst: sanitizeNumStr(e.target.value) })}
                            />
                          </td>
                          <td>
                            <div style={{ display: "flex", gap: 4 }}>
                              <Button
                                size="sm"
                                variant="ghost"
                                title="Reverse-calculate rate from GST-inclusive total"
                                onClick={() => setReverseIdx(idx)}
                              >
                                ₹
                              </Button>
                              <Button size="sm" variant="ghost" title="Remove line" onClick={() => removeLine(idx)}>
                                ✕
                              </Button>
                            </div>
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>

              {/* Extra charge + GST Override + Display Toggles */}
              <FormGrid columns="repeat(2, minmax(0, 1fr))">
                <Field label="Extra Charge Label" full>
                  {({ id }) => (
                    <Input
                      id={id}
                      value={quote.extraCharge?.label ?? ""}
                      placeholder="e.g. Freight / Installation"
                      onChange={(e) => setField("extraCharge", { ...quote.extraCharge, label: e.target.value })}
                    />
                  )}
                </Field>
                <Field label="Extra Charge Amount (₹)">
                  {({ id }) => (
                    <Input
                      id={id}
                      value={String(quote.extraCharge?.amount ?? "")}
                      onChange={(e) => setField("extraCharge", { ...quote.extraCharge, amount: sanitizeNumStr(e.target.value) })}
                    />
                  )}
                </Field>
                <Field label="Extra Charge GST %">
                  {({ id }) => (
                    <Input
                      id={id}
                      value={String(quote.extraCharge?.gst ?? 18)}
                      onChange={(e) => setField("extraCharge", { ...quote.extraCharge, gst: sanitizeNumStr(e.target.value) })}
                    />
                  )}
                </Field>
                <Field label="GST Mode">
                  {({ id }) => (
                    <Select
                      id={id}
                      value={quote.gstOverride?.mode ?? "auto"}
                      onChange={(e) =>
                        onChangeQuoteGst({
                          ...quote.gstOverride,
                          mode: e.target.value === "manual" ? "manual" : "auto",
                        })
                      }
                    >
                      <option value="auto">Auto (per line GST)</option>
                      <option value="manual">Manual GST % override</option>
                    </Select>
                  )}
                </Field>
                {quote.gstOverride?.mode === "manual" ? (
                  totals.interState ? (
                    <Field label="Manual IGST %">
                      {({ id }) => (
                        <Input
                          id={id}
                          value={String(quote.gstOverride.igst ?? "")}
                          onChange={(e) =>
                            onChangeQuoteGst({ ...quote.gstOverride, igst: sanitizeNumStr(e.target.value) })
                          }
                        />
                      )}
                    </Field>
                  ) : (
                    <>
                      <Field label="Manual CGST %">
                        {({ id }) => (
                          <Input
                            id={id}
                            value={String(quote.gstOverride.cgst ?? "")}
                            onChange={(e) =>
                              onChangeQuoteGst({ ...quote.gstOverride, cgst: sanitizeNumStr(e.target.value) })
                            }
                          />
                        )}
                      </Field>
                      <Field label="Manual SGST %">
                        {({ id }) => (
                          <Input
                            id={id}
                            value={String(quote.gstOverride.sgst ?? "")}
                            onChange={(e) =>
                              onChangeQuoteGst({ ...quote.gstOverride, sgst: sanitizeNumStr(e.target.value) })
                            }
                          />
                        )}
                      </Field>
                    </>
                  )
                ) : null}
              </FormGrid>

              <div style={{ display: "flex", flexWrap: "wrap", gap: 12, alignItems: "center" }}>
                <label style={{ display: "inline-flex", alignItems: "center", gap: 8, fontSize: 13, cursor: "pointer" }}>
                  <Checkbox
                    checked={showGstCols}
                    disabled={hasEnteredDocumentGst(quote)}
                    onChange={(checked) => setField("showGstColumns", checked)}
                  />
                  <span>Show GST on preview &amp; PDF</span>
                </label>
                <label style={{ display: "inline-flex", alignItems: "center", gap: 8, fontSize: 13, cursor: "pointer" }}>
                  <Checkbox
                    checked={showDiscCols}
                    disabled={hasCommonDiscount(quote)}
                    onChange={(checked) => setField("showDiscountColumns", checked)}
                  />
                  <span>Show Discount on preview &amp; PDF</span>
                </label>
                <label style={{ display: "inline-flex", alignItems: "center", gap: 8, fontSize: 13, cursor: "pointer" }}>
                  <Checkbox
                    checked={showGstNote}
                    onChange={(checked) => setField("showGstNote", checked)}
                  />
                  <span>Show GST / tax note on PDF / preview</span>
                </label>
              </div>

              <FormGrid>
                <Field label="Document discount type">
                  {({ id }) => (
                    <Select
                      id={id}
                      value={quote.documentDiscount?.mode === "fixed" ? "fixed" : "percent"}
                      onChange={(e) =>
                        onChange(
                          withDocumentDiscount(quote, {
                            mode: e.target.value === "fixed" ? "fixed" : "percent",
                          }),
                        )
                      }
                    >
                      <option value="percent">Percent (%)</option>
                      <option value="fixed">Fixed (₹)</option>
                    </Select>
                  )}
                </Field>
                <Field label={quote.documentDiscount?.mode === "fixed" ? "Discount ₹" : "Discount %"}>
                  {({ id }) => (
                    <Input
                      id={id}
                      value={String(quote.documentDiscount?.value ?? 0)}
                      onChange={(e) =>
                        onChange(
                          withDocumentDiscount(quote, {
                            value: sanitizeNumStr(e.target.value),
                          }),
                        )
                      }
                    />
                  )}
                </Field>
                <Field label="Round off">
                  {({ id }) => (
                    <Select
                      id={id}
                      value={
                        quote.roundOffMode === "off" || quote.roundOffMode === "manual"
                          ? quote.roundOffMode
                          : "nearest"
                      }
                      onChange={(e) =>
                        setField(
                          "roundOffMode",
                          e.target.value === "off" || e.target.value === "manual"
                            ? e.target.value
                            : "nearest",
                        )
                      }
                    >
                      <option value="nearest">Nearest rupee</option>
                      <option value="off">Off (paise)</option>
                      <option value="manual">Manual</option>
                    </Select>
                  )}
                </Field>
                {quote.roundOffMode === "manual" ? (
                  <Field label="Manual round off ₹">
                    {({ id }) => (
                      <Input
                        id={id}
                        value={String(quote.roundOffManual ?? 0)}
                        onChange={(e) => setField("roundOffManual", sanitizeSignedNumStr(e.target.value))}
                      />
                    )}
                  </Field>
                ) : null}
                <Field label="GST / tax note · Beside totals on PDF">
                  {({ id }) =>
                    showGstNote ? (
                      <Input
                        id={id}
                        value={quote.gstNote ?? DEFAULT_GST_NOTE}
                        onChange={(e) => setField("gstNote", e.target.value)}
                      />
                    ) : (
                      <p style={{ margin: 0, fontSize: 12, color: "var(--bos-muted)" }}>
                        Hidden on PDF and preview. Turn on “Show GST / tax note on PDF / preview” to edit the note.
                      </p>
                    )
                  }
                </Field>
                <Field label="Buyback Row Label">
                  {({ id }) => (
                    <Input
                      id={id}
                      value={quote.buybackLabel ?? DEFAULT_BUYBACK_LABEL}
                      onChange={(e) => setField("buybackLabel", e.target.value)}
                    />
                  )}
                </Field>
              </FormGrid>

              {/* Totals Summary */}
              <div className="ims-q-totals-box">
                <div className="ims-q-totals-row">
                  <span>Subtotal</span>
                  <span className="ims-mono">₹{money(totals.subtotal)}</span>
                </div>
                {totals.discountTotal > 0 ? (
                  <div className="ims-q-totals-row">
                    <span>Discount</span>
                    <span className="ims-mono">−₹{money(totals.discountTotal)}</span>
                  </div>
                ) : null}
                {totals.totalGst > 0 ? (
                  <div className="ims-q-totals-row">
                    <span>Total GST ({totals.interState ? "IGST" : "CGST + SGST"})</span>
                    <span className="ims-mono">₹{money(totals.totalGst)}</span>
                  </div>
                ) : null}
                {totals.oldBuybackLess < 0 ? (
                  <div className="ims-q-totals-row">
                    <span>{quote.buybackLabel || DEFAULT_BUYBACK_LABEL}</span>
                    <span className="ims-mono">−₹{money(Math.abs(totals.oldBuybackLess))}</span>
                  </div>
                ) : null}
                {Math.abs(totals.roundOff) > 0.0001 ? (
                  <div className="ims-q-totals-row">
                    <span>Round off</span>
                    <span className="ims-mono">₹{money(totals.roundOff)}</span>
                  </div>
                ) : null}
                <div className="ims-q-totals-row ims-q-totals-grand">
                  <span>Grand Total</span>
                  <span className="ims-mono">₹{money(totals.grand)}</span>
                </div>
                <div className="ims-muted" style={{ fontSize: 12, fontStyle: "italic", marginTop: 4 }}>
                  {numToWordsIndian(totals.grand)}
                </div>
              </div>
            </div>
          </Card>

          {/* 4. Billing milestones (copied to SO on convert) */}
          <Card interactive={false}>
            <div style={{ display: "grid", gap: 12 }}>
              <div className="ims-between">
                <b style={{ fontSize: 14 }}>Progress billing milestones</b>
                <Button
                  size="sm"
                  variant="ghost"
                  onClick={() =>
                    setField("billingMilestones", [
                      ...(quote.billingMilestones ?? []),
                      { label: `Milestone ${(quote.billingMilestones?.length ?? 0) + 1}`, pct: null, amount: null },
                    ])
                  }
                >
                  Add milestone
                </Button>
              </div>
              <p className="ims-muted" style={{ margin: 0, fontSize: 12.5 }}>
                Optional. On convert to sales order these drive progress invoices (prefer % of remaining qty, or a fixed amount line).
              </p>
              {(quote.billingMilestones ?? []).length === 0 ? (
                <p className="ims-muted" style={{ margin: 0 }}>
                  No milestones — full remaining qty can still be billed from the SO wizard.
                </p>
              ) : (
                <div style={{ display: "grid", gap: 8 }}>
                  {(quote.billingMilestones ?? []).map((m, idx) => (
                    <div key={idx} className="ims-row" style={{ gap: 8, flexWrap: "wrap", alignItems: "center" }}>
                      <Input
                        style={{ flex: "1 1 160px" }}
                        value={m.label}
                        placeholder="Label"
                        onChange={(e) => {
                          const next = [...(quote.billingMilestones ?? [])];
                          next[idx] = { ...next[idx]!, label: e.target.value };
                          setField("billingMilestones", next);
                        }}
                      />
                      <Input
                        style={{ width: 90 }}
                        inputMode="decimal"
                        placeholder="% "
                        value={m.pct == null ? "" : String(m.pct)}
                        onChange={(e) => {
                          const v = e.target.value.trim();
                          const next = [...(quote.billingMilestones ?? [])];
                          next[idx] = {
                            ...next[idx]!,
                            pct: v === "" ? null : Number(v),
                            amount: v === "" ? next[idx]!.amount ?? null : null,
                          };
                          setField("billingMilestones", next);
                        }}
                      />
                      <Input
                        style={{ width: 110 }}
                        inputMode="decimal"
                        placeholder="₹ amount"
                        value={m.amount == null ? "" : String(m.amount)}
                        onChange={(e) => {
                          const v = e.target.value.trim();
                          const next = [...(quote.billingMilestones ?? [])];
                          next[idx] = {
                            ...next[idx]!,
                            amount: v === "" ? null : Number(v),
                            pct: v === "" ? next[idx]!.pct ?? null : null,
                          };
                          setField("billingMilestones", next);
                        }}
                      />
                      <Button
                        size="sm"
                        variant="ghost"
                        onClick={() => setField("billingMilestones", (quote.billingMilestones ?? []).filter((_, i) => i !== idx))}
                      >
                        Remove
                      </Button>
                    </div>
                  ))}
                </div>
              )}
            </div>
          </Card>

          {(quoteCustomDefs.data?.length ?? 0) > 0 ? (
            <Card interactive={false}>
              <div style={{ display: "grid", gap: 12 }}>
                <b style={{ fontSize: 14 }}>Custom fields</b>
                <CustomFieldsEditor
                  defs={quoteCustomDefs.data ?? []}
                  values={quote.customFields ?? {}}
                  onChange={(customFields) => setField("customFields", customFields)}
                />
              </div>
            </Card>
          ) : null}

          {/* 5. Terms & Signature */}
          <Card interactive={false}>
            <div style={{ display: "grid", gap: 12 }}>
              <div className="ims-between">
                <b style={{ fontSize: 14 }}>Terms &amp; Sign-off</b>
                <Button
                  size="sm"
                  variant="ghost"
                  onClick={() => setField("notes", buildTerms(quote.category, quote.engagement, profileTerms))}
                >
                  Reset to default terms
                </Button>
              </div>
              <Textarea rows={6} value={quote.notes} onChange={(e) => setField("notes", e.target.value)} />

              {signatureLocked ? (
                <Alert tone="amber" title="Creator signature locked">
                  Prepared By is locked to the original creator ({quote.preparedBy}).{" "}
                  {isOwner ? "As Owner, check below to force an override." : "Only the Business Owner can override it."}
                </Alert>
              ) : null}

              <FormGrid>
                <Field label="Prepared By *">
                  {({ id }) => (
                    <Input
                      id={id}
                      disabled={signatureLocked && !forceSignature}
                      value={quote.preparedBy}
                      onChange={(e) => setField("preparedBy", e.target.value)}
                    />
                  )}
                </Field>
                <Field label="Prepared By Phone">
                  {({ id }) => (
                    <Input
                      id={id}
                      disabled={signatureLocked && !forceSignature}
                      value={quote.preparedByPhone ?? ""}
                      onChange={(e) => setField("preparedByPhone", e.target.value)}
                    />
                  )}
                </Field>
                <Field label="Prepared By Email">
                  {({ id }) => (
                    <Input
                      id={id}
                      type="email"
                      disabled={signatureLocked && !forceSignature}
                      value={quote.preparedByEmail ?? ""}
                      onChange={(e) => setField("preparedByEmail", e.target.value)}
                    />
                  )}
                </Field>
              </FormGrid>

              {signatureLocked && isOwner ? (
                <label style={{ display: "inline-flex", alignItems: "center", gap: 8, fontSize: 13, cursor: "pointer" }}>
                  <Checkbox
                    checked={forceSignature}
                    onChange={setForceSignature}
                  />
                  <span>Owner override: force-update creator signature (recorded in audit trail)</span>
                </label>
              ) : null}
            </div>
          </Card>
        </div>
        }
        preview={
        <div className="ims-q-preview-sticky">
          <div ref={sheetRef}>
            <PaperFit>
              <QuoteSheet quote={quoteForSheet} company={company} customFieldDefs={quoteCustomDefs.data ?? []} />
            </PaperFit>
          </div>
        </div>
        }
      />

      {/* IMS Item Picker Dialog */}
      <ItemPickerDialog
        open={itemPickerOpen}
        onClose={() => setItemPickerOpen(false)}
        onPick={addCatalogItem}
        price="selling"
        title="Add item from IMS catalog"
        allowCreate
      />

      {/* Reverse Line Amount Calculator Modal (exact V1 parity) */}
      {reverseIdx != null && lines[reverseIdx] ? (
        <LineAmountReverseModal
          open
          item={lines[reverseIdx]}
          onClose={() => setReverseIdx(null)}
          onApply={(next) => {
            updateLine(reverseIdx, { rate: next.rate, gst: next.gst });
            setReverseIdx(null);
          }}
        />
      ) : null}

      {/* Email Compose Modal */}
      {emailOpen ? (
        <SendViaEmailComposeModal
          formatId={normalizeQuotationEmailTemplateId(
            quoteSettings.defaultEmailTemplateId || sendSettings.email?.templateId,
          )}
          deliveryHint={
            emailWebhookConfigured
              ? "Will deliver directly with PDF attached via your configured Email Webhook."
              : "No Email Webhook configured — saves to Email Outbox, downloads PDF, and opens your mail client."
          }
          attachmentNote={`Attaches ${(quote.quoteNo || "quotation")}.pdf`}
          to={emailTo}
          onToChange={setEmailTo}
          cc={emailCc}
          onCcChange={setEmailCc}
          subject={emailSubject}
          onSubjectChange={setEmailSubject}
          replyTo={emailReplyTo}
          onReplyToChange={setEmailReplyTo}
          messageTemplate={emailTemplate}
          onMessageTemplateChange={setEmailTemplate}
          previewText={emailTemplate}
          previewHtml={null}
          busy={emailSending}
          onClose={() => setEmailOpen(false)}
          onSend={() => void handleSendEmail()}
        />
      ) : null}

      {/* WhatsApp Send Dialog */}
      <Dialog
        open={waOpen}
        onClose={() => setWaOpen(false)}
        title="Send Quotation on WhatsApp"
        description={
          whatsappAutoAttach
            ? "Delivers PDF automatically via your configured WhatsApp integration."
            : "Downloads the PDF and opens WhatsApp Web with your message pre-filled."
        }
        actions={
          <>
            <Button variant="ghost" onClick={() => setWaOpen(false)}>
              Cancel
            </Button>
            <Button variant="primary" disabled={waSending} onClick={() => void handleSendWhatsapp()}>
              {waSending ? "Sending…" : "Send on WhatsApp"}
            </Button>
          </>
        }
      >
        <div style={{ display: "grid", gap: 12 }}>
          <Field label="WhatsApp Number(s)" hint="Comma-separated 10-digit Indian numbers or with country code">
            {({ id }) => <Input id={id} value={waPhones} onChange={(e) => setWaPhones(e.target.value)} />}
          </Field>
          {sendSettings.whatsappNumbers?.length ? (
            <div style={{ display: "flex", gap: 6, flexWrap: "wrap" }}>
              {sendSettings.whatsappNumbers.map((entry) => (
                <Button
                  key={entry.id}
                  size="sm"
                  variant="ghost"
                  onClick={() =>
                    setWaPhones((prev) => (prev.trim() ? `${prev.trim()}, ${entry.phone}` : entry.phone))
                  }
                >
                  + {entry.label || entry.phone}
                </Button>
              ))}
            </div>
          ) : null}
          <Field label="Message">
            {({ id }) => <Textarea id={id} rows={5} value={waMsg} onChange={(e) => setWaMsg(e.target.value)} />}
          </Field>
        </div>
      </Dialog>
    </div>
  );
}
