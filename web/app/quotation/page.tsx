"use client";

import dynamic from "next/dynamic";
import { useToolName } from "@/components/config/ConfigProvider";
import "@/components/quotation-v1/quotation-v1.css";

function QuotationLoading() {
  const productName = useToolName("quotationv1", "Quotation");
  return (
    <main style={{ minHeight: "40vh", display: "grid", placeItems: "center", padding: 24 }}>
      <p style={{ color: "var(--bos-text-muted, #64748b)" }}>Loading {productName}…</p>
    </main>
  );
}

const QuotationGeneratorV1 = dynamic(
  () => import("@/components/quotation-v1/QuotationGeneratorV1").then((m) => m.QuotationGeneratorV1),
  {
    ssr: false,
    loading: () => <QuotationLoading />,
  },
);

/** ERP Launchpad Quotation — Quotation Generator V1 (not the IMS-native duplicate). */
export default function QuotationErpPage() {
  return (
    <div className="qgv1-standalone">
      <QuotationGeneratorV1 />
    </div>
  );
}
