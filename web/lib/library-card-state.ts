/**
 * Unified Library card vocabulary (mirrors server/src/lib/tool-packages/library-state.ts).
 * Keep labels in sync when changing either side.
 */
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

export function libraryCardLabel(state: LibraryCardState): string {
  return LABELS[state] ?? state;
}

export function libraryCardTone(state: LibraryCardState): LibraryCardTone {
  return TONES[state] ?? "neutral";
}

export function resolveLibraryCardState(input: {
  entitled: boolean;
  packageState?: "available" | "installed" | "disabled" | "uninstalled" | null;
}): LibraryCardState {
  if (!input.entitled) return "available";
  const state = input.packageState ?? null;
  if (state === "disabled") return "disabled";
  if (state === "uninstalled") return "uninstalled";
  if (state === "available") return "entitled";
  return "installed";
}
