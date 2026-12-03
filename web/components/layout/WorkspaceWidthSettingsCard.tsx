"use client";

import { useState } from "react";
import { Button, Card, useToast } from "@/components/bos";
import { useOptionalPlatformConfig, usePageLayoutSettings } from "@/components/config/ConfigProvider";
import { api } from "@/lib/api";
import {
  PAGE_WIDTH_MAX,
  PAGE_WIDTH_MIN,
  normalizePageLayoutSettings,
  normalizePageWidthPct,
  pageWidthLabel,
  type PageLayoutSettings,
} from "@/lib/page-layout";

/**
 * Page-width slider for IMS and BOS Settings. It edits the same Business Profile setting as
 * Business Profile → Brand & UI → Page width, so it applies to JBT, IMS and BOS alike.
 */
export function WorkspaceWidthSettingsCard({ disabled = false }: { disabled?: boolean }) {
  const ctx = useOptionalPlatformConfig();
  const active = usePageLayoutSettings();
  const { show } = useToast();
  // null = untouched, follow the saved value (which changes when the config refreshes).
  const [edited, setEdited] = useState<number | null>(null);
  const draft = edited ?? active.widthPct;
  const setDraft = setEdited;
  const [busy, setBusy] = useState(false);

  const dirty = draft !== active.widthPct;
  const label = pageWidthLabel(draft);

  async function save() {
    setBusy(true);
    try {
      const res = await api<{ pageLayout: PageLayoutSettings }>("/profile/page-layout", {
        method: "PATCH",
        body: JSON.stringify({ widthPct: draft }),
      });
      setEdited(normalizePageLayoutSettings(res.pageLayout).widthPct);
      if (ctx?.refresh) {
        const ok = await ctx.refresh().then(() => true, () => false);
        if (ok) setEdited(null);
      }
      show({ title: "Page width saved", description: "Applied across IMS, BOS and JBT." });
    } catch (err) {
      show({
        title: "Could not save page width",
        description: err instanceof Error ? err.message : "Request failed",
        tone: "amber",
      });
    } finally {
      setBusy(false);
    }
  }

  return (
    <Card interactive={false} style={{ maxWidth: 760 }}>
      <div className="bos-kpi-label">Page width</div>
      <div className="bos-text-faint" style={{ fontSize: 12, marginTop: 4 }}>
        Choose how much of the screen the workspace uses. <strong>Standard</strong> keeps the centered column with
        margins on both sides; <strong>Full width</strong> uses every available pixel so tables, forms and cards spread
        across wide screens. Applies to everyone on this Business Profile (it is the same setting as Business Profile →
        Brand &amp; UI → Page width).
      </div>

      <label className="bos-width-field">
        <span className="bos-width-label">
          Width: <strong data-testid="workspace-width-label">{label}</strong>
        </span>
        <input
          type="range"
          className="bos-width-slider"
          min={PAGE_WIDTH_MIN}
          max={PAGE_WIDTH_MAX}
          step={5}
          value={draft}
          disabled={disabled || busy}
          aria-label="Page width"
          aria-valuetext={label}
          onChange={(e) => setDraft(normalizePageWidthPct(Number(e.target.value)))}
        />
        <span className="bos-width-scale" aria-hidden="true">
          <span>Standard</span>
          <span>Full width</span>
        </span>
      </label>

      <div className="bos-width-preview" aria-hidden="true">
        <div className="bos-width-preview-screen">
          <div className="bos-width-preview-content" style={{ width: `${Math.round(62 + 38 * (draft / 100))}%` }}>
            Page
          </div>
        </div>
      </div>

      {!disabled ? (
        <div className="bos-row" style={{ gap: 8, marginTop: 16, justifyContent: "flex-end" }}>
          <Button size="sm" variant="ghost" type="button" disabled={busy || draft === 0} onClick={() => setDraft(0)}>
            Standard
          </Button>
          <Button size="sm" variant="ghost" type="button" disabled={busy || draft === 100} onClick={() => setDraft(100)}>
            Use full width
          </Button>
          <Button size="sm" variant="primary" type="button" disabled={!dirty || busy} onClick={() => void save()}>
            {busy ? "Saving…" : "Save page width"}
          </Button>
        </div>
      ) : null}
    </Card>
  );
}
