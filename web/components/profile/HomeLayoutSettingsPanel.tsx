"use client";

import {
  HOME_WIDTH_MAX,
  HOME_WIDTH_MIN,
  homeWidthLabel,
  normalizeHomeLayoutSettings,
  type HomeLayoutSettings,
} from "@/lib/home-layout";

type Props = {
  value: HomeLayoutSettings;
  disabled?: boolean;
  onChange: (next: HomeLayoutSettings) => void;
};

/** Slider that lets a Business Profile hand the Home page the unused side margin (0 = standard … 100 = full width). */
export function HomeLayoutSettingsPanel({ value, disabled, onChange }: Props) {
  const { widthPct } = normalizeHomeLayoutSettings(value);

  function set(next: number) {
    onChange(normalizeHomeLayoutSettings({ widthPct: next }));
  }

  // Schematic only: a "typical" desktop where the standard column fills ~62% of the screen.
  const previewPct = Math.round(62 + (100 - 62) * (widthPct / 100));

  return (
    <div className="home-width-panel">
      <p className="section-note">
        Choose how much of the screen the Home page uses. <strong>Standard</strong> keeps the centered column with
        margins on both sides; <strong>Full width</strong> uses every available pixel, so tool cards flow into more
        columns on wide screens. It applies to everyone on this Business Profile.
      </p>

      <label className="field" style={{ marginTop: 12 }}>
        <span className="label">
          Home page width: <strong data-testid="home-width-label">{homeWidthLabel(widthPct)}</strong>
        </span>
        <input
          type="range"
          className="home-width-slider"
          min={HOME_WIDTH_MIN}
          max={HOME_WIDTH_MAX}
          step={5}
          value={widthPct}
          disabled={disabled}
          aria-label="Home page width"
          aria-valuetext={homeWidthLabel(widthPct)}
          onChange={(e) => set(Number(e.target.value))}
        />
        <span className="home-width-scale" aria-hidden>
          <span>Standard</span>
          <span>Full width</span>
        </span>
      </label>

      <div className="home-width-preview" aria-hidden>
        <div className="home-width-preview-screen">
          <div className="home-width-preview-content" style={{ width: `${previewPct}%` }}>
            Home
          </div>
        </div>
      </div>

      <div className="home-width-actions">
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
