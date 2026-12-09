"use client";

import { telHref, waHref } from "@/lib/ims/crm";

/** One-click Call / WhatsApp — used across CRM desks and lists. */
export function ContactQuickLinks({
  phone,
  name,
  waText,
}: {
  phone?: string | null;
  name?: string;
  waText?: string;
}) {
  if (!phone?.trim()) return null;
  const tel = telHref(phone);
  const wa = waHref(phone, waText ?? (name ? `Hello ${name},` : undefined));
  return (
    <span className="ims-crm-quick">
      {tel ? (
        <a className="bos-btn bos-btn-secondary bos-btn-sm" href={tel}>
          📞 Call
        </a>
      ) : null}
      <a className="bos-btn bos-btn-secondary bos-btn-sm" href={wa} target="_blank" rel="noreferrer">
        💬 WA
      </a>
    </span>
  );
}
