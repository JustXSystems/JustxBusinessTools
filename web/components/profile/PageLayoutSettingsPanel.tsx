"use client";

import {
  PAGE_WIDTH_MAX,
  PAGE_WIDTH_MIN,
  pageWidthLabel,
  normalizePageLayoutSettings,
  type PageLayoutSettings,
} from "@/lib/page-layout";

type Props = {
  value: PageLayoutSettings;
  disabled?: boolean;
  onChange: (next: PageLayoutSettings) => void;
};

/** Slider that lets a Business Profile hand every page the unused side margin (0 = standard … 100 = full width). */
export function PageLayoutSettingsPanel({ value, disabled, onChange }: Props) {
  const { widthPct } = normalizePageLayoutSettings(value);

  function set(next: number) {
    onChange(normalizePageLayoutSettings({ widthPct: next }));
  }

  // Schematic only: a "typical" desktop where the standard column fills ~62% of the screen.
  const previewPct = Math.round(62 + (100 - 62) * (widthPct / 100));

  return (
    <div className="page-width-panel">
      <p className="section-note">
        Choose how much of the screen every page uses — Home, tools, billing, profile and the rest.{" "}
        <strong>Standard</strong> keeps the centered column with margins on both sides; <strong>Full width</strong>{" "}
        uses every available pixel, so cards, tables and forms spread across wide screens. It applies to everyone on
        this Business Profile.
      </p>

      <label className="field" style={{ marginTop: 12 }}>
        <span className="label">
          Page width: <strong data-testid="page-width-label">{pageWidthLabel(widthPct)}</strong>
        </span>
        <input
          type="range"
          className="page-width-slider"
          min={PAGE_WIDTH_MIN}
          max={PAGE_WIDTH_MAX}
          step={5}
          value={widthPct}
          disabled={disabled}
          aria-label="Page width"
          aria-valuetext={pageWidthLabel(widthPct)}
          onChange={(e) => set(Number(e.target.value))}
        />
        <span className="page-width-scale" aria-hidden>
          <span>Standard</span>
          <span>Full width</span>
        </span>
      </label>

      <div className="page-width-preview" aria-hidden>
        <div className="page-width-preview-screen">
          <div className="page-width-preview-content" style={{ width: `${previewPct}%` }}>
            Page
          </div>
        </div>
      </div>

      <div className="page-width-actions">
        <button type="button" className="btn btn-ghost" disabled={disabled || widthPct === 0} onClick={() => set(0)}>
          Standard
        </button>
        <button
          type="button"
          className="btn btn-ghost"
          disabled={disabled || widthPct === 100}
          onClick={() => set(100)}
        >
          Use full width
        </button>
      </div>
      <p className="section-note" style={{ marginTop: 10 }}>
        Save the Business Profile to apply. Phones and narrow windows are unaffected.
      </p>
    </div>
  );
}
