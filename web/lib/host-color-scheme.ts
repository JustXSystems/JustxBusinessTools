/** Host Light/Dark scheme — BOS guideline: stored choice, then Brand/org default, then light. */

import {
  BOS_THEME_STORAGE_KEY,
  isBosTheme,
  readStoredBosTheme,
  writeStoredBosTheme,
} from "@/lib/bos/theme";
import {
  applyThemeTokens,
  JUSTX_BOS_DARK,
  JUSTX_BOS_LIGHT,
  type ColorScheme,
  type ThemeTokens,
} from "@/lib/theme";

export const HOST_COLOR_SCHEME_EVENT = "jbt:color-scheme";
export const HOST_COLOR_SCHEME_STORAGE_KEY = BOS_THEME_STORAGE_KEY;
export const HOST_COLOR_SCHEME_COOKIE = BOS_THEME_STORAGE_KEY;

function writeHostColorSchemeCookie(scheme: ColorScheme | null): void {
  if (typeof document === "undefined") return;
  try {
    if (!scheme) {
      document.cookie = `${HOST_COLOR_SCHEME_COOKIE}=; Path=/; Max-Age=0; SameSite=Lax`;
      return;
    }
    document.cookie = `${HOST_COLOR_SCHEME_COOKIE}=${scheme}; Path=/; Max-Age=31536000; SameSite=Lax`;
  } catch {
    /* cookie unavailable */
  }
}

let defaultTokens: ThemeTokens = { ...JUSTX_BOS_LIGHT };
let sessionScheme: ColorScheme | null = null;

export function isColorScheme(value: unknown): value is ColorScheme {
  return value === "light" || value === "dark";
}

export function schemeFromThemeTokens(tokens: Partial<ThemeTokens> | null | undefined): ColorScheme {
  if (!tokens) return "light";
  return tokens.scheme === "dark" ? "dark" : "light";
}

/**
 * Priority (BOS):
 * 1. explicit user choice
 * 2. Brand & UI / organization default scheme
 * 3. light
 */
export function resolveHostColorScheme(input: {
  stored?: string | null;
  defaultScheme?: string | null;
}): ColorScheme {
  if (isColorScheme(input.stored)) return input.stored;
  if (isColorScheme(input.defaultScheme)) return input.defaultScheme;
  return "light";
}

export function readStoredHostColorScheme(): ColorScheme | null {
  const stored = readStoredBosTheme();
  return isBosTheme(stored) ? stored : null;
}

export function writeStoredHostColorScheme(scheme: ColorScheme): void {
  writeStoredBosTheme(scheme);
  writeHostColorSchemeCookie(scheme);
}

export function clearStoredHostColorScheme(): void {
  try {
    window.localStorage.removeItem(HOST_COLOR_SCHEME_STORAGE_KEY);
  } catch {
    /* storage unavailable */
  }
  writeHostColorSchemeCookie(null);
}

function bosBaseFor(scheme: ColorScheme): ThemeTokens {
  return scheme === "light" ? JUSTX_BOS_LIGHT : JUSTX_BOS_DARK;
}

/** Swap BOS light/dark surfaces while keeping Brand accent / type / radius. */
export function tokensForHostScheme(
  defaults: Partial<ThemeTokens> | null | undefined,
  scheme: ColorScheme,
): ThemeTokens {
  const source = { ...JUSTX_BOS_LIGHT, ...(defaults ?? {}) };
  const defaultScheme = schemeFromThemeTokens(source);
  if (defaultScheme === scheme) {
    return { ...bosBaseFor(scheme), ...source, scheme, pack: "bos" };
  }
  const base = bosBaseFor(scheme);
  return {
    ...base,
    accent: source.accent?.trim() || base.accent,
    teal: source.teal?.trim() || base.teal,
    accentStrong: source.accentStrong?.trim() || base.accentStrong,
    radius: source.radius?.trim() || base.radius,
    font: source.font?.trim() || base.font,
    scheme,
    pack: "bos",
  };
}

export function getHostDefaultTokens(): ThemeTokens {
  return defaultTokens;
}

export function setHostDefaultTokens(tokens: Partial<ThemeTokens> | null | undefined): void {
  defaultTokens = {
    ...JUSTX_BOS_LIGHT,
    ...(tokens ?? {}),
    scheme: schemeFromThemeTokens(tokens ?? JUSTX_BOS_LIGHT),
    pack: "bos",
  };
  applyCurrentHostColorScheme();
}

export function readActiveHostColorScheme(): ColorScheme {
  if (typeof document !== "undefined") {
    const fromDom = document.documentElement.dataset.scheme;
    if (isColorScheme(fromDom)) return fromDom;
  }
  return resolveHostColorScheme({
    stored: sessionScheme ?? readStoredHostColorScheme(),
    defaultScheme: schemeFromThemeTokens(defaultTokens),
  });
}

function emitHostColorScheme(scheme: ColorScheme): void {
  if (typeof window === "undefined") return;
  window.dispatchEvent(new CustomEvent(HOST_COLOR_SCHEME_EVENT, { detail: scheme }));
}

export function applyCurrentHostColorScheme(): ColorScheme {
  const scheme = resolveHostColorScheme({
    stored: sessionScheme ?? readStoredHostColorScheme(),
    defaultScheme: schemeFromThemeTokens(defaultTokens),
  });
  if (typeof document !== "undefined") {
    applyThemeTokens(tokensForHostScheme(defaultTokens, scheme));
  }
  emitHostColorScheme(scheme);
  return scheme;
}

/** Persist an explicit Light/Dark choice and paint the whole JBT host. */
export function setHostColorScheme(scheme: ColorScheme): ColorScheme {
  sessionScheme = scheme;
  writeStoredHostColorScheme(scheme);
  return applyCurrentHostColorScheme();
}

/** Drop the personal override and follow Brand & UI / organization default. */
export function followHostDefaultColorScheme(): ColorScheme {
  sessionScheme = null;
  clearStoredHostColorScheme();
  return applyCurrentHostColorScheme();
}

export function subscribeHostColorScheme(onChange: () => void): () => void {
  if (typeof window === "undefined") return () => undefined;
  const onStorage = (event: StorageEvent) => {
    if (event.key === HOST_COLOR_SCHEME_STORAGE_KEY || event.key === null) {
      sessionScheme = readStoredHostColorScheme();
      applyCurrentHostColorScheme();
      onChange();
    }
  };
  window.addEventListener(HOST_COLOR_SCHEME_EVENT, onChange);
  window.addEventListener("storage", onStorage);
  const observer = new MutationObserver(onChange);
  observer.observe(document.documentElement, {
    attributes: true,
    attributeFilter: ["data-scheme", "data-theme"],
  });
  return () => {
    window.removeEventListener(HOST_COLOR_SCHEME_EVENT, onChange);
    window.removeEventListener("storage", onStorage);
    observer.disconnect();
  };
}

/** Before paint: honour a stored Light/Dark choice so public pages never flash the wrong scheme. */
export function buildHostColorSchemeInlineScript(): string {
  return `(function(){try{var k=${JSON.stringify(HOST_COLOR_SCHEME_STORAGE_KEY)};var s=localStorage.getItem(k);if(s!=="light"&&s!=="dark")return;var r=document.documentElement;r.dataset.scheme=s;r.dataset.theme=s;r.style.colorScheme=s;document.cookie=k+"="+s+"; Path=/; Max-Age=31536000; SameSite=Lax";}catch(e){}})();`;
}
