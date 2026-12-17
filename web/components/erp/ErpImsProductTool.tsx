"use client";

import { ImsApp } from "@/components/ims/ImsApp";

/** Embedded JBT tool shell for modular IMS-backed ERP products (`/tools/erp-*`). */
export default function ErpImsProductTool({ productId }: { productId: string }) {
  return <ImsApp mode="tool" productId={productId} />;
}
