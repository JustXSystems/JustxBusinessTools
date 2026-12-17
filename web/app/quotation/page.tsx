"use client";

import dynamic from "next/dynamic";

const QuotationGeneratorV1 = dynamic(
  () => import("@/components/quotation-v1/QuotationGeneratorV1").then((m) => m.QuotationGeneratorV1),
  {
    ssr: false,
    loading: () => (
      <main style={{ minHeight: "40vh", display: "grid", placeItems: "center", padding: 24 }}>
        <p style={{ color: "var(--bos-text-muted, #64748b)" }}>Loading Quotation…</p>
      </main>
    ),
  },
);

/** ERP Launchpad Quotation — Quotation Generator V1 (not the IMS-native duplicate). */
export default function QuotationErpPage() {
  return <QuotationGeneratorV1 />;
}
