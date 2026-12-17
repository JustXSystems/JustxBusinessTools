"use client";

import dynamic from "next/dynamic";
import Link from "next/link";
import { Suspense, useEffect } from "react";
import { DOCUMENT_CONFIGS } from "@/config/tools.config";
import { usePlatformConfig } from "@/components/config/ConfigProvider";
import { DocumentTool } from "@/components/documents/DocumentTool";
import { CalculatorTool } from "@/components/calculators/CalculatorTool";
import { QrTool } from "@/components/utilities/QrTool";
import { QuotationGeneratorV1 } from "@/components/quotation-v1/QuotationGeneratorV1";
import { SiteSurveyV1 } from "@/components/site-survey-v1/SiteSurveyV1";
import { TrackerTool } from "@/components/tools/TrackerTool";
import { isPersonalUsageTool, resolveToolDefinition } from "@/lib/dynamic-tools";
import { ToolPageHero } from "@/components/shell/ToolPageHero";
import { withBasePath } from "@/lib/base-path";
import { openStandaloneAppWindow, resolveToolLaunch, toStandaloneHref } from "@/lib/tool-launch";
import { useAuth } from "@/components/auth/AuthProvider";
import { isPersonalAccount } from "@/lib/personal-account";
import { ToolIconMark, useDynamicToolFavicon } from "@/components/common/ToolIconMark";

const QrGeneratorTool = dynamic(
  () => import("@/components/utilities/QrGeneratorTool").then((m) => m.QrGeneratorTool),
  {
    ssr: false,
    loading: () => (
      <div className="empty-state">
        <div className="es-icon">⏳</div>
        <div className="es-title">Loading…</div>
      </div>
    ),
  },
);

const Gmap2MapplsTool = dynamic(
  () => import("@/components/utilities/Gmap2MapplsTool").then((m) => m.Gmap2MapplsTool),
  {
    ssr: false,
    loading: () => (
      <div className="empty-state">
        <div className="es-icon">⏳</div>
        <div className="es-title">Loading…</div>
      </div>
    ),
  },
);

const BosDesignTool = dynamic(() => import("@/components/bos-design/BosDesignTool"), {
  ssr: false,
  loading: () => (
    <div className="empty-state">
      <div className="es-icon">⏳</div>
      <div className="es-title">Loading…</div>
    </div>
  ),
});

const BosTool = dynamic(() => import("@/components/bos-app/BosTool"), {
  ssr: false,
  loading: () => (
    <div className="empty-state">
      <div className="es-icon">⏳</div>
      <div className="es-title">Loading…</div>
    </div>
  ),
});

const ImsDealerTool = dynamic(
  () =>
    import("@/components/ims/ImsDealerTool").then((m) => {
      const Comp = m.default;
      if (typeof Comp !== "function") {
        throw new Error(`ImsDealerTool failed to load (default export is ${typeof Comp})`);
      }
      return Comp;
    }),
  {
    ssr: false,
    loading: () => (
      <div className="empty-state">
        <div className="es-icon">⏳</div>
        <div className="es-title">Loading…</div>
      </div>
    ),
  },
);

const ErpImsProductTool = dynamic(
  () => import("@/components/erp/ErpImsProductTool").then((m) => m.default),
  {
    ssr: false,
    loading: () => (
      <div className="empty-state">
        <div className="es-icon">⏳</div>
        <div className="es-title">Loading…</div>
      </div>
    ),
  },
);

const IMS_BACKED_ERP_TOOL_IDS = new Set([
  "erp-crm",
  "erp-quotation",
  "erp-bom",
  "erp-inventory",
  "erp-purchasing",
  "erp-sales",
  "erp-field",
]);

/** When admin chooses standalone launch, bounce `/tools/bos|imsdealer|gmap2mappls` into the full-screen app (no JBT chrome). */
function StandaloneRedirect({ toolId }: { toolId: string }) {
  useEffect(() => {
    const target = toStandaloneHref(toolId, window.location.search);
    if (!target) return;
    const abs = withBasePath(target);
    // Prefer an independent app window; fall back to same-tab full-screen app.
    const opened = openStandaloneAppWindow(target, toolId, abs);
    if (opened) {
      window.location.replace(withBasePath("/"));
      return;
    }
    window.location.replace(abs);
  }, [toolId]);
  return (
    <div className="empty-state">
      <div className="es-icon">⤢</div>
      <div className="es-title">Opening independent app…</div>
    </div>
  );
}

export function ToolView({ toolId }: { toolId: string }) {
  const { user } = useAuth();
  const { config, loading } = usePlatformConfig();
  const platformTools = config?.tools ?? [];
  const tool = resolveToolDefinition(toolId, platformTools, config?.toolNames);
  const catalogRow = config?.catalog?.find((c) => c.id === toolId);
  const launch = resolveToolLaunch(toolId, catalogRow);
  const personal = isPersonalAccount(user);
  const personalAllowed = isPersonalUsageTool(toolId, tool, config?.toolPersonalUsage);
  useDynamicToolFavicon(toolId);

  if (loading && !tool) {
    return (
      <div className="empty-state">
        <div className="es-icon">⏳</div>
        <div className="es-title">Loading…</div>
      </div>
    );
  }

  if (!tool) {
    return (
      <div className="empty-state">
        <div className="es-icon">🚧</div>
        <div className="es-title">Tool not found</div>
        <Link href="/" className="btn btn-secondary btn-sm">Back to home</Link>
      </div>
    );
  }

  if (personal && !personalAllowed) {
    return (
      <div className="empty-state">
        <div className="es-icon">🔒</div>
        <div className="es-title">Business tool</div>
        <p className="section-note" style={{ maxWidth: 360, margin: "8px auto 16px" }}>
          This tool needs a Business Profile with GSTIN. Personal accounts can only use
          GSTIN-independent tools.
        </p>
        <Link href="/" className="btn btn-secondary btn-sm">
          Back to home
        </Link>
      </div>
    );
  }

  if (launch.mode === "standalone") {
    return <StandaloneRedirect toolId={toolId} />;
  }

  if (tool.type === "tracker") {
    return <TrackerTool tool={tool} />;
  }

  if (tool.type === "document" && DOCUMENT_CONFIGS[tool.id as keyof typeof DOCUMENT_CONFIGS]) {
    return (
      <Suspense
        fallback={
          <div className="empty-state">
            <div className="es-icon">⏳</div>
            <div className="es-title">Loading…</div>
          </div>
        }
      >
        <DocumentTool tool={tool} />
      </Suspense>
    );
  }

  if (tool.type === "calculator") {
    return <CalculatorTool tool={tool} />;
  }

  if (tool.id === "qrscanner") {
    return <QrTool />;
  }

  if (tool.id === "qrgenerator") {
    return <QrGeneratorTool />;
  }

  if (tool.id === "gmap2mappls") {
    return <Gmap2MapplsTool />;
  }

  if (tool.id === "bosdesign") {
    return <BosDesignTool />;
  }

  if (tool.id === "bos") {
    return <BosTool />;
  }

  if (tool.id === "imsdealer") {
    return <ImsDealerTool />;
  }

  if (IMS_BACKED_ERP_TOOL_IDS.has(tool.id)) {
    return <ErpImsProductTool productId={tool.id} />;
  }

  if (tool.id === "erp-hrms") {
    return <BosTool />;
  }

  if (tool.id === "quotationv1") {
    return <QuotationGeneratorV1 />;
  }

  if (tool.id === "sitesurveyv1") {
    return <SiteSurveyV1 />;
  }

  return (
    <div className="tool-workspace">
      <ToolPageHero
        eyebrow={tool.category}
        title={tool.name}
        subtitle={tool.desc}
        meta={
          <span className="tool-shell-chip">
            <ToolIconMark toolId={tool.id} fallback={tool.icon} size={22} sizeHint="sm" />
          </span>
        }
      />
      <div className="panel">
        <p className="section-note mt-0">This tool is not available yet.</p>
      </div>
    </div>
  );
}
