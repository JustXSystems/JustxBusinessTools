/** Floating Light/Dark switch position — persisted so the chip stays where the user left it. */

export const SCHEME_SWITCH_POS_KEY = "jbt.bos.theme.pos";

export type SchemeSwitchPos = { x: number; y: number };

const PAD = 8;

export function clampSchemeSwitchPos(
  x: number,
  y: number,
  size: { width: number; height: number },
  viewport: { width: number; height: number } = {
    width: typeof window === "undefined" ? 1280 : window.innerWidth,
    height: typeof window === "undefined" ? 800 : window.innerHeight,
  },
): SchemeSwitchPos {
  const maxX = Math.max(PAD, viewport.width - size.width - PAD);
  const maxY = Math.max(PAD, viewport.height - size.height - PAD);
  return {
    x: Math.min(maxX, Math.max(PAD, Math.round(x))),
    y: Math.min(maxY, Math.max(PAD, Math.round(y))),
  };
}

export function defaultSchemeSwitchPos(
  size: { width: number; height: number },
  viewport: { width: number; height: number },
  bottomInset = 12,
): SchemeSwitchPos {
  return clampSchemeSwitchPos(
    viewport.width - size.width - 12,
    viewport.height - size.height - bottomInset,
    size,
    viewport,
  );
}

export function readStoredSchemeSwitchPos(): SchemeSwitchPos | null {
  try {
    if (typeof window === "undefined") return null;
    const raw = window.localStorage.getItem(SCHEME_SWITCH_POS_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as Partial<SchemeSwitchPos>;
    if (!Number.isFinite(parsed.x) || !Number.isFinite(parsed.y)) return null;
    return { x: Number(parsed.x), y: Number(parsed.y) };
  } catch {
    return null;
  }
}

export function writeStoredSchemeSwitchPos(pos: SchemeSwitchPos): void {
  try {
    window.localStorage.setItem(SCHEME_SWITCH_POS_KEY, JSON.stringify(pos));
  } catch {
    /* storage unavailable */
  }
}
