"use client";

/**
 * HRMS opens BOS with the HR workspace forced via query.
 * Full modular BOS shell filter can land later; this ships a sellable /hrms SKU today.
 */
import { useEffect } from "react";
import { useRouter } from "next/navigation";

export function ErpHrmsStandalone() {
  const router = useRouter();
  useEffect(() => {
    router.replace("/bos?ws=hr");
  }, [router]);
  return (
    <main style={{ minHeight: "40vh", display: "grid", placeItems: "center", padding: 24 }}>
      <p style={{ color: "var(--bos-text-muted, #64748b)" }}>Opening Human Resource Management System…</p>
    </main>
  );
}
