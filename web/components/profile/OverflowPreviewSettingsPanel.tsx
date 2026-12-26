"use client";

import { useSyncExternalStore } from "react";
import {
  OVERFLOW_PREVIEW_OPTIONS,
  readOverflowPreviewMode,
  subscribeOverflowPreviewMode,
  writeOverflowPreviewMode,
  type OverflowPreviewMode,
} from "@/lib/field-overflow-preview-settings";

function modeSnapshot() {
  return readOverflowPreviewMode();
}

/** Personal control for the clipped text-field full-value preview. */
export function OverflowPreviewSettingsPanel() {
  const mode = useSyncExternalStore(
    subscribeOverflowPreviewMode,
    modeSnapshot,
    () => "hover" as OverflowPreviewMode,
  );

  return (
    <div>
      <p className="section-note">
        Long values in narrow fields can be hard to read. Choose how the full text appears on this
        device. The default hover tooltip stays out of the way while you type.
      </p>
      <div className="form-grid" style={{ marginTop: 12 }}>
        <label className="field">
          <span className="label">Clipped field preview</span>
          <select
            value={mode}
            onChange={(e) => writeOverflowPreviewMode(e.target.value as OverflowPreviewMode)}
          >
            {OVERFLOW_PREVIEW_OPTIONS.map((option) => (
              <option key={option.id} value={option.id}>
                {option.label}
              </option>
            ))}
          </select>
        </label>
      </div>
      <p className="section-note" style={{ marginTop: 10 }}>
        {OVERFLOW_PREVIEW_OPTIONS.find((o) => o.id === mode)?.hint}
      </p>
    </div>
  );
}
