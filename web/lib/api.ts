import type { BusinessProfile } from "@/lib/types/business-profile";
import type { SessionUser } from "@/lib/types/auth";
import type {
  BillingHistoryPayload,
  CartQuote,
  CheckoutResult,
  SubscriptionInfo,
  UpiClaimResult,
} from "@/lib/types/subscription";
import type { NotificationsPayload } from "@/lib/types/notification";
import type { ToolRecord, ToolUsage } from "@/lib/types/tool-record";
import { apiUrl } from "@/lib/api-base";

export class ApiError extends Error {
  code?: string;
  limit?: number;

  constructor(message: string, code?: string, limit?: number) {
    super(message);
    this.name = "ApiError";
    this.code = code;
    this.limit = limit;
  }
}

export type Client = {
  id: number;
  name: string;
  email: string | null;
  phone: string | null;
  company: string | null;
  notes: string | null;
  created_at: string;
};

export type Invoice = {
  id: number;
  client_id: number;
  invoice_number: string;
  amount: number | string;
  status: "draft" | "sent" | "paid" | "overdue";
  issue_date: string;
  due_date: string;
  notes: string | null;
  client_name?: string;
  client_company?: string | null;
};

export type Task = {
  id: number;
  title: string;
  description: string | null;
  status: "todo" | "in_progress" | "done";
  due_date: string | null;
};

export type Expense = {
  id: number;
  category: string;
  amount: number | string;
  description: string | null;
  expense_date: string;
};

export type Stats = {
  clients: number;
  invoices: number;
  paid: number;
  outstanding: number;
  tasks: number;
  taskBreakdown: { todo: number; in_progress: number; done: number };
  expenses: number;
};

export async function api<T>(path: string, init?: RequestInit): Promise<T> {
  const method = (init?.method ?? "GET").toUpperCase();
  const res = await fetch(apiUrl(`/api${path}`), {
    ...init,
    method,
    credentials: "include",
    // Billing / entitlement state must never be served from HTTP or SW cache.
    cache: "no-store",
    headers: {
      "Content-Type": "application/json",
      "Cache-Control": "no-cache",
      Pragma: "no-cache",
      ...(init?.headers ?? {}),
    },
  });
  if (res.status === 204) {
    return undefined as T;
  }
  const data = await res.json().catch(() => ({}));
  if (!res.ok) {
    const payload = data as { error?: string; code?: string; limit?: number; details?: string[] };
    const detailText = Array.isArray(payload.details) ? payload.details.join(", ") : "";
    const message = detailText || payload.error || "Request failed";
    throw new ApiError(message, payload.code ?? payload.error, payload.limit);
  }
  return data as T;
}

export function money(value: number | string) {
  return new Intl.NumberFormat("en-US", {
    style: "currency",
    currency: "USD",
  }).format(Number(value) || 0);
}

export function shortDate(value: string | null | undefined) {
  if (!value) return "—";
  return String(value).slice(0, 10);
}

export async function fetchProfile(): Promise<BusinessProfile> {
  return api<BusinessProfile>("/profile");
}

export async function saveProfile(profile: Partial<BusinessProfile>): Promise<BusinessProfile> {
  return api<BusinessProfile>("/profile", {
    method: "PUT",
    body: JSON.stringify(profile),
  });
}

export function greeting(): string {
  const hour = new Date().getHours();
  if (hour < 12) return "Good morning";
  if (hour < 17) return "Good afternoon";
  return "Good evening";
}

export async function fetchToolUsage(toolId: string): Promise<ToolUsage> {
  return api<ToolUsage>(`/tools/${toolId}/usage`);
}

export async function fetchToolRecords(toolId: string): Promise<ToolRecord[]> {
  return api<ToolRecord[]>(`/tools/${toolId}/records`);
}

export async function createToolRecord(
  toolId: string,
  data: Record<string, unknown>,
  id?: string,
): Promise<ToolRecord> {
  return api<ToolRecord>(`/tools/${toolId}/records`, {
    method: "POST",
    body: JSON.stringify({ id, data }),
  });
}

export async function updateToolRecord(
  toolId: string,
  recordId: string,
  data: Record<string, unknown>,
): Promise<ToolRecord> {
  return api<ToolRecord>(`/tools/${toolId}/records/${recordId}`, {
    method: "PUT",
    body: JSON.stringify({ data }),
  });
}

export async function deleteToolRecord(toolId: string, recordId: string): Promise<void> {
  return api<void>(`/tools/${toolId}/records/${recordId}`, { method: "DELETE" });
}

export type DocSequence = { docNo: string; prefix: string; year: number; month: number; seq: number };

export async function fetchNextDocNumber(toolId: string): Promise<DocSequence> {
  return api<DocSequence>(`/sequences/${toolId}/next`, { method: "POST" });
}

export async function fetchDocumentList(toolId: string) {
  return api<import("@/lib/types/document").DocumentListItem[]>(`/documents/${toolId}`);
}

export async function fetchDocument(toolId: string, id: string) {
  return api<import("@/lib/types/document").DocumentState & { id: string }>(
    `/documents/${toolId}/${id}`,
  );
}

export async function createDocument(toolId: string, state: Record<string, unknown>) {
  return api(`/documents/${toolId}`, {
    method: "POST",
    body: JSON.stringify(state),
  });
}

export async function updateDocument(
  toolId: string,
  id: string,
  state: Record<string, unknown>,
) {
  return api(`/documents/${toolId}/${id}`, {
    method: "PUT",
    body: JSON.stringify(state),
  });
}

export async function deleteDocument(toolId: string, id: string): Promise<void> {
  return api<void>(`/documents/${toolId}/${id}`, { method: "DELETE" });
}

export async function fetchSubscription(): Promise<SubscriptionInfo> {
  return api<SubscriptionInfo>("/subscription");
}

export async function fetchBillingHistory(): Promise<BillingHistoryPayload> {
  return api<BillingHistoryPayload>("/subscription/history");
}

type ErpModesByTool = Record<string, "saas" | "onprem" | "both">;

function serializeErpModesParam(map?: ErpModesByTool): string | undefined {
  if (!map) return undefined;
  const encoded = Object.entries(map)
    .filter(([, m]) => m === "saas" || m === "onprem" || m === "both")
    .map(([id, m]) => `${id}:${m}`)
    .sort()
    .join(",");
  return encoded || undefined;
}

export async function fetchCartQuote(
  toolIds: string[],
  bundleId?: string,
  billingCycle: "month" | "year" = "month",
  promoCode?: string,
  erpDeploymentMode?: "saas" | "onprem" | "both",
  erpModesByTool?: ErpModesByTool,
): Promise<CartQuote> {
  const params = new URLSearchParams();
  if (bundleId) params.set("bundleId", bundleId);
  else params.set("tools", toolIds.join(","));
  params.set("cycle", billingCycle);
  if (promoCode?.trim()) params.set("promo", promoCode.trim().toUpperCase());
  if (erpDeploymentMode) params.set("erpMode", erpDeploymentMode);
  const erpModes = serializeErpModesParam(erpModesByTool);
  if (erpModes) params.set("erpModes", erpModes);
  return api<CartQuote>(`/subscription/quote?${params.toString()}`);
}

export async function startCheckout(
  planId: string,
  toolIds?: string[],
  extra?: {
    gatewayId?: number;
    method?: string;
    bundleId?: string;
    billingCycle?: "month" | "year";
    promoCode?: string;
    erpDeploymentMode?: "saas" | "onprem" | "both";
    erpModesByTool?: ErpModesByTool;
  },
): Promise<CheckoutResult> {
  const erpModes = serializeErpModesParam(extra?.erpModesByTool);
  return api<CheckoutResult>("/subscription/checkout", {
    method: "POST",
    body: JSON.stringify({
      planId,
      ...(toolIds?.length ? { toolIds } : {}),
      ...(extra?.gatewayId ? { gatewayId: extra.gatewayId } : {}),
      ...(extra?.method ? { method: extra.method } : {}),
      ...(extra?.bundleId ? { bundleId: extra.bundleId } : {}),
      ...(extra?.billingCycle ? { billingCycle: extra.billingCycle } : {}),
      ...(extra?.promoCode ? { promoCode: extra.promoCode } : {}),
      ...(extra?.erpDeploymentMode ? { erpDeploymentMode: extra.erpDeploymentMode } : {}),
      ...(erpModes ? { erpModes } : {}),
    }),
  });
}

export async function submitUpiClaim(body: {
  toolIds: string[];
  payerName: string;
  payerEmail: string;
  payerPhone?: string;
  payerUpi?: string;
  utr: string;
  paidAt?: string;
  notes?: string;
  bundleId?: string;
  billingCycle?: "month" | "year";
  promoCode?: string;
  erpDeploymentMode?: "saas" | "onprem" | "both";
  erpModesByTool?: ErpModesByTool;
}): Promise<UpiClaimResult> {
  const { erpModesByTool, ...rest } = body;
  const erpModes = serializeErpModesParam(erpModesByTool);
  return api<UpiClaimResult>("/subscription/upi-claims", {
    method: "POST",
    body: JSON.stringify({
      ...rest,
      ...(erpModes ? { erpModes } : {}),
    }),
  });
}

export async function startToolTrial(
  toolIds: string | string[],
  extra?: {
    erpDeploymentMode?: "saas" | "onprem" | "both";
    erpModesByTool?: ErpModesByTool;
  },
): Promise<{
  granted: string[];
  periodEnd: string;
  rejected?: Array<{ toolId: string; reason: string }>;
  subscription: SubscriptionInfo;
}> {
  const ids = Array.isArray(toolIds) ? toolIds : [toolIds];
  const erpModes = serializeErpModesParam(extra?.erpModesByTool);
  return api("/subscription/trial", {
    method: "POST",
    body: JSON.stringify({
      toolIds: ids,
      ...(extra?.erpDeploymentMode ? { erpDeploymentMode: extra.erpDeploymentMode } : {}),
      ...(erpModes ? { erpModes } : {}),
    }),
  });
}

/** Take the free licence for free tools on the active Business Profile (no payment step). */
export async function licenseFreeTools(
  toolIds: string | string[],
): Promise<{ granted: string[]; rejected?: Array<{ toolId: string; reason: string }> }> {
  const ids = Array.isArray(toolIds) ? toolIds : [toolIds];
  return api("/subscription/free-license", {
    method: "POST",
    body: JSON.stringify({ toolIds: ids }),
  });
}

/** IMS / BOS: unlock the On-Premise edition included with an active Cloud SaaS licence (no payment). */
export async function unlockErpOnPrem(toolId: string): Promise<{ ok: boolean; created: boolean }> {
  return api<{ ok: boolean; created: boolean }>("/subscription/erp-onprem", {
    method: "POST",
    body: JSON.stringify({ toolId }),
  });
}

export async function cancelProSubscription(toolIds?: string[]): Promise<SubscriptionInfo> {
  return api<SubscriptionInfo>("/subscription/cancel", {
    method: "POST",
    body: JSON.stringify(toolIds?.length ? { toolIds } : {}),
  });
}

export async function fetchNotifications(): Promise<NotificationsPayload> {
  return api<NotificationsPayload>("/notifications");
}

export async function markNotificationRead(id: string): Promise<void> {
  await api(`/notifications/${encodeURIComponent(id)}/read`, { method: "POST" });
}

export async function markAllNotificationsRead(): Promise<void> {
  await api("/notifications/read-all", { method: "POST" });
}

export async function requestPhoneOtp(phone: string): Promise<void> {
  await api("/auth/otp/request", {
    method: "POST",
    body: JSON.stringify({ phone }),
  });
}

export async function verifyPhoneOtp(phone: string, code: string): Promise<SessionUser> {
  const data = await api<{ user: SessionUser }>("/auth/otp/verify", {
    method: "POST",
    body: JSON.stringify({ phone, code }),
  });
  return data.user;
}
