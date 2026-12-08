import { del, get, patch, post } from "./api";
import type { InvoiceDetail } from "./finance";

export type TimeEntry = {
  id: string;
  entryDate: string;
  customerId: string | null;
  customerName: string;
  projectName: string | null;
  taskName: string | null;
  description: string | null;
  hours: number;
  rate: number;
  gstRate: number;
  billable: boolean;
  invoiceId: string | null;
  billedAt: string | null;
  userId: number | null;
  userName: string | null;
  createdByName: string | null;
  createdAt: string;
  amount: number;
};

export type TimeEntryInput = {
  entryDate: string;
  customerId?: string | null;
  customerName: string;
  projectName?: string | null;
  taskName?: string | null;
  description?: string | null;
  hours: number;
  rate: number;
  gstRate?: number;
  billable?: boolean;
  userName?: string | null;
};

export const timesheets = {
  list: (params?: { unbilled?: boolean; customerId?: string }) =>
    get<{ entries: TimeEntry[] }>("/time-entries", {
      ...(params?.unbilled ? { unbilled: "1" } : {}),
      ...(params?.customerId ? { customerId: params.customerId } : {}),
    }),
  create: (input: TimeEntryInput) => post<{ entry: TimeEntry }>("/time-entries", input),
  update: (id: string, input: Partial<TimeEntryInput>) => patch<{ entry: TimeEntry }>(`/time-entries/${id}`, input),
  remove: (id: string) => del<{ ok: true }>(`/time-entries/${id}`),
  invoice: (input: { entryIds: string[]; issue?: boolean; invoiceDate?: string; notes?: string | null }) =>
    post<{ invoice: InvoiceDetail; entryIds: string[] }>("/time-entries/invoice", input),
};
