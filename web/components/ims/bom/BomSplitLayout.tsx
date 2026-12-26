"use client";

import type { ReactNode } from "react";
import { ComposePreviewSplit } from "@/components/layout/ComposePreviewSplit";

/** BOM / DC / return compose + PDF preview. Uses the shared split library. */
export function BomSplitLayout({
  compose,
  preview,
  confirm = false,
}: {
  compose: ReactNode;
  preview: ReactNode;
  confirm?: boolean;
}) {
  return (
    <ComposePreviewSplit
      storageKey="ims.bom.split"
      legacyPctKey="ims.bom.split.composePct"
      legacyMinKey="ims.bom.split.min"
      legacyTabKey="ims.bom.split.mobileTab"
      className={`ims-bom-layout${confirm ? " ims-bom-layout--confirm" : ""}`}
      composeClassName="ims-bom-compose"
      previewClassName="ims-bom-preview-wrap"
      composeLabel="Composer"
      previewLabel="PDF preview"
      compose={compose}
      preview={preview}
    />
  );
}
