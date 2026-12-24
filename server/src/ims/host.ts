import type { Request, RequestHandler } from "express";

/**
 * The IMS host contract. IMS never imports platform internals directly: identity,
 * write permission, audit, notifications and branding come from a host adapter.
 * JBT provides one (`hosts/jbt.ts`); a standalone IMS server provides its own.
 */

/** The platform role (JBT member role). IMS roles are resolved separately (see access.ts). */
export type ImsHostRole = "owner" | "admin" | "staff" | "viewer" | "legacy";

export type ImsActor = {
  /** Data partition. In JBT this is the active business profile. */
  tenantId: number;
  userId: number | null;
  role: ImsHostRole;
  name: string | null;
  email: string | null;
};

export type ImsNoticeKind = "approval_requested" | "approval_decided" | "activity" | "alert";

export type ImsNotice = {
  kind: ImsNoticeKind;
  title: string;
  body: string;
  /** In-app deep link, e.g. `/tools/imsdealer?m=purchase&open=<id>`. */
  href: string;
  entityType: string;
  entityId: string;
  dedupeKey?: string;
  targetUserId?: number | null;
};

export type ImsBrand = {
  name: string;
  gstin: string | null;
  state: string | null;
  stateCode: string | null;
  address: string | null;
  email: string | null;
  phone: string | null;
  logoUrl: string | null;
  logoLargeUrl?: string | null;
  letterheadLogoMode?: "mark" | "large";
  accent: string | null;
  bankName?: string | null;
  bankBranch?: string | null;
  bankAccount?: string | null;
  bankIfsc?: string | null;
  bankUpi?: string | null;
};

/** A team member as the host knows them (for assignment pickers and the team screen). */
export type ImsHostUser = { userId: number; name: string | null; email: string | null; role: ImsHostRole };

export type ImsEmailSendRequest = {
  toolId?: string;
  entityType: string;
  entityId: string | null;
  refNo?: string | null;
  to: string;
  cc?: string;
  subject: string;
  body: string;
  html?: string;
  templateId?: string;
  replyTo?: string;
  fromName?: string;
  fromEmail?: string;
  filename?: string | null;
  pdfBase64?: string | null;
  kind: string;
  queueOnly?: boolean;
  /** ISO datetime — queue and deliver not before this time. */
  sendAfter?: string | null;
  meta?: Record<string, unknown>;
};

export type ImsEmailSendResult = {
  delivered: boolean;
  via: string;
  outboxId?: string | null;
  outbox?: unknown;
  webhookConfigured?: boolean;
  hint?: string;
  error?: string;
};

export type ImsWhatsAppConfig = {
  cloudConfigured: boolean;
  webhookConfigured: boolean;
  canAutoAttach: boolean;
};

export type ImsWhatsAppSendRequest = {
  phones: string[];
  message: string;
  kind: string;
  filename?: string;
  pdfBase64?: string;
  entityId?: string | null;
  refNo?: string | null;
};

export type ImsWhatsAppSendResult = {
  delivered: boolean;
  via: string;
  sent: string[];
  errors: Array<{ phone?: string; error: string }>;
  hint?: string;
  error?: string;
};

export type ImsQuotationHostProfile = {
  businessName?: string | null;
  logoUrl?: string | null;
  logoLargeUrl?: string | null;
  letterheadLogoMode?: "mark" | "large";
  address?: string | null;
  state?: string | null;
  gstin?: string | null;
  phone?: string | null;
  email?: string | null;
  documentAccentColor?: string;
  documentTextTone?: string;
  documentFontFamily?: string;
  documentFontSize?: number;
  documentFontWeight?: number;
  bankName?: string | null;
  bankBranch?: string | null;
  bankAccount?: string | null;
  bankIfsc?: string | null;
  bankUpi?: string | null;
  authorizedSignatureUrl?: string | null;
  documentFooter?: unknown;
  /** When false, quotation preview / PDF omit GSTIN. */
  showGstinOnQuotation?: boolean;
  quoteTerms?: Record<string, string>;
  /** Shared Category + For taxonomy (also on business_profiles.quote_taxonomy). */
  quoteTaxonomy?: unknown;
  sendSettings?: unknown;
  legacyCompany?: Record<string, unknown>;
};

export type ImsFollowUpReminderResult = {
  date: string;
  sent: number;
  queued: number;
  [key: string]: unknown;
};

export type ImsOutboundNotice = {
  channel: "email" | "whatsapp";
  title: string;
  body: string;
  entityType: string;
  entityId: string;
  href: string;
};

export type ImsPublicNotice = {
  eventType: string;
  title: string;
  body: string;
  href: string;
  entityType: string;
  entityId: string;
  dedupeKey?: string;
  severity?: "info" | "attention" | "urgent";
  targetUserId?: number | null;
  meta?: Record<string, unknown>;
  expiresInHours?: number;
};

export interface ImsHost {
  readonly id: string;
  /** Resolve the caller; `null` → 401. */
  actor(req: Request): Promise<ImsActor | null>;
  /** Whether IMS is turned on for the caller; `false` → 403 `IMS_NOT_ENABLED`. Omit to always allow. */
  enabled?(actor: ImsActor): Promise<boolean>;
  /**
   * Optional module ceiling for this tenant (`null` = unrestricted / all modules enabled).
   * JBT SaaS reads `business_profiles.ims_modules`; On-Premise reads the signed license lease.
   */
  enabledModules?(actor: ImsActor): Promise<string[] | null>;
  /**
   * Optional feature switch check (e.g. `ims.bom.sample_templates`).
   * Omit to default to `false` (fail closed for gated beta/sample switches).
   */
  feature?(actor: ImsActor, key: string): Promise<boolean>;
  /**
   * Which of the other tools' ids (`toolIds`, e.g. `quotationv1`, `bos`) this caller is licensed to use.
   * Cross-tool connections to anything outside the returned set are hidden and refused.
   * Omit to allow every connection (a standalone IMS has nothing to license).
   */
  entitledTools?(req: Request, actor: ImsActor, toolIds: readonly string[]): Promise<ReadonlySet<string>>;
  /** Whether this actor may perform a full operational data wipe for the active tenant. */
  canClearOperationalData?(actor: ImsActor): Promise<boolean> | boolean;
  /** Gate for mutating requests (platform write permission). */
  requireWrite: RequestHandler;
  audit(actor: ImsActor, action: string, entityType: string, entityId: string, diff?: Record<string, unknown>, ip?: string): Promise<void>;
  notify(actor: ImsActor, notice: ImsNotice): void;
  /** Optional public/unauthenticated notification sink (e.g. customer accepted BOM proposal or webhook enquiry). */
  notifyPublic?(tenantId: number, notice: ImsPublicNotice): Promise<void> | void;
  /** Optional outbound document notification hook (quotation emailed / sent on WhatsApp). */
  notifyOutbound?(tenantId: number, notice: ImsOutboundNotice): void;
  brand(tenantId: number): Promise<ImsBrand>;
  /** People who can be given an IMS role (JBT: members of the organization). */
  users(actor: ImsActor): Promise<ImsHostUser[]>;
  /** Optional email delivery status (webhook / SMTP configured). */
  emailStatus?(tenantId: number): Promise<{ webhookConfigured: boolean }>;
  /** Optional outbound email delivery + outbox recording. */
  sendEmail?(actor: ImsActor | null, tenantId: number, req: ImsEmailSendRequest): Promise<ImsEmailSendResult>;
  /** Optional WhatsApp delivery capability check. */
  whatsappStatus?(tenantId: number): Promise<ImsWhatsAppConfig>;
  /** Optional outbound WhatsApp delivery (Cloud API / webhook). */
  sendWhatsApp?(actor: ImsActor | null, tenantId: number, req: ImsWhatsAppSendRequest): Promise<ImsWhatsAppSendResult>;
  /** Optional rich letterhead/footer/send-settings profile for IMS quotations. */
  quotationProfile?(tenantId: number): Promise<ImsQuotationHostProfile | null>;
  /** Optional manual trigger for quotation follow-up reminders. */
  runFollowUpReminders?(tenantId: number): Promise<ImsFollowUpReminderResult>;
  /** Optional file URL signer/resolver (e.g. attaches expiring browser file tokens for local uploads). */
  fileUrl?(url: string): string;
  /** Base path of the IMS screen for deep links (`/tools/imsdealer` inside JBT). */
  readonly appHref: string;
}

/** Normalize a phone number to WhatsApp E.164 digits (defaulting 10-digit numbers to India +91). */
export function normalizeImsWhatsAppPhone(raw: string): string {
  let digits = String(raw ?? "").replace(/\D/g, "");
  if (digits.length === 11 && digits.startsWith("0")) digits = digits.slice(1);
  if (digits.length === 10) digits = `91${digits}`;
  return digits;
}

export class ImsError extends Error {
  constructor(
    readonly status: number,
    message: string,
    readonly details?: string[],
    readonly code?: string,
  ) {
    super(message);
    this.name = "ImsError";
  }
}

export const notFound = (what: string) => new ImsError(404, `${what} not found`);
export const forbidden = (msg = "You don't have permission to do this in IMS") => new ImsError(403, msg, undefined, "IMS_FORBIDDEN");
export const conflict = (msg: string) => new ImsError(409, msg);
export const badRequest = (msg: string, details?: string[]) => new ImsError(400, msg, details);
