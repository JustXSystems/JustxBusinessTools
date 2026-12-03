"use client";

import { NavOrbMark } from "@/components/layout/NavOrbMark";
import {
  NAV_LAUNCHER_OPTIONS,
  companyMonogram,
  normalizeNavLauncherSettings,
  type NavLauncherSettings,
} from "@/lib/nav-launcher";

type Props = {
  value: NavLauncherSettings;
  logoUrl?: string | null;
  companyName?: string | null;
  disabled?: boolean;
  onChange: (next: NavLauncherSettings) => void;
};

/** Pick how the minimized navigation launcher looks: glowing ring, glowing square or the breathing company logo. */
export function NavLauncherSettingsPanel({ value, logoUrl, companyName, disabled, onChange }: Props) {
  const { style } = normalizeNavLauncherSettings(value);
  const monogram = companyMonogram(companyName);

  return (
    <div>
      <p className="section-note">
        When the sidebar is minimized the page uses the full screen and this launcher floats on top — click it to open
        the menu, drag it anywhere. It applies to everyone on this Business Profile.
      </p>
      <div className="nx-launcher-options" role="radiogroup" aria-label="Navigation launcher">
        {NAV_LAUNCHER_OPTIONS.map((opt) => {
          const on = opt.id === style;
          return (
            <button
              key={opt.id}
              type="button"
              role="radio"
              aria-checked={on}
              disabled={disabled}
              className={`nx-launcher-option${on ? " is-on" : ""}`}
              onClick={() => onChange({ style: opt.id })}
            >
              <span className="nx-launcher-stage">
                <NavOrbMark style={opt.id} logoUrl={logoUrl} monogram={monogram} />
              </span>
              <strong>{opt.label}</strong>
              <span>{opt.hint}</span>
            </button>
          );
        })}
      </div>
      {style === "logo" && !logoUrl ? (
        <p className="section-note" style={{ marginTop: 10 }}>
          No company logo uploaded yet — your initials are shown until you add one under Company.
        </p>
      ) : null}
      <p className="section-note" style={{ marginTop: 10 }}>
        Tip: press Ctrl + / (⌘ + / on Mac) to minimize the sidebar or open the launcher menu. Save the Business Profile
        to apply.
      </p>
    </div>
  );
}
