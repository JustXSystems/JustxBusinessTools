"use client";

import { publicAssetUrl } from "@/lib/base-path";
import type { NavLauncherStyle } from "@/lib/nav-launcher";

type Props = {
  style: NavLauncherStyle;
  /** Company logo (for the "logo" style); falls back to the monogram. */
  logoUrl?: string | null;
  monogram: string;
  /** Panel open — the mark settles into a steady "active" glow. */
  active?: boolean;
  /** Static preview (settings cards): same look, smaller, no live animation hooks. */
  preview?: boolean;
};

/** The visual of the floating launcher: a glowing ring, a glowing square or the breathing company logo. */
export function NavOrbMark({ style, logoUrl, monogram, active = false, preview = false }: Props) {
  const cls = `nx-orb-mark is-${style}${active ? " is-active" : ""}${preview ? " is-preview" : ""}`;

  if (style === "logo") {
    return (
      <span className={cls} aria-hidden="true">
        <span className="nx-orb-halo" />
        <span className="nx-orb-face">
          {logoUrl ? (
            <img className="nx-orb-logo" src={publicAssetUrl(logoUrl)} alt="" draggable={false} />
          ) : (
            <span className="nx-orb-monogram">{monogram}</span>
          )}
        </span>
      </span>
    );
  }

  return (
    <span className={cls} aria-hidden="true">
      <span className="nx-orb-halo" />
      <span className="nx-orb-frame" />
      <span className="nx-orb-glyph">
        <i />
        <i />
        <i />
        <i />
      </span>
    </span>
  );
}
