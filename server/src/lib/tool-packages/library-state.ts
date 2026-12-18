/**
 * Unified Library card vocabulary for SaaS Tool Market / Admin and On-Prem Packages.
 * Same words everywhere: Available → Entitled → Installed (plus Disabled / Uninstalled soft-remove).
 */
import type { HostPackageState } from "./host-store.js";

export type LibraryCardState =
  | "available"
  | "entitled"
  | "installed"
  | "disabled"
  | "uninstalled";

export type LibraryCardTone = "neutral" | "blue" | "emerald" | "amber" | "coral";

const LABELS: Record<LibraryCardState, string> = {
  available: "Available",
  entitled: "Entitled",
  installed: "Installed",
  disabled: "Disabled",
  uninstalled: "Uninstalled",
};

const TONES: Record<LibraryCardState, LibraryCardTone> = {
  available: "neutral",
  entitled: "blue",
  installed: "emerald",
  disabled: "amber",
  uninstalled: "coral",
};

/**
 * Map entitlement + Host package row into a Library card state.
 * Missing store row while entitled ⇒ Installed (sync will create the row).
 */
export function resolveLibraryCardState(input: {
  entitled: boolean;
  packageState?: HostPackageState | "available" | null;
}): LibraryCardState {
  if (!input.entitled) return "available";
  const state = input.packageState ?? null;
  if (state === "disabled") return "disabled";
  if (state === "uninstalled") return "uninstalled";
  if (state === "available") return "entitled";
  // installed, missing row, or unknown → installed when entitled
  return "installed";
}

export function libraryCardLabel(state: LibraryCardState): string {
  return LABELS[state];
}

export function libraryCardTone(state: LibraryCardState): LibraryCardTone {
  return TONES[state];
}
