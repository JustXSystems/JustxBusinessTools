/** Shared overflow-preview rules for editable text fields. */

export const OVERFLOW_PREVIEW_OPT_OUT = "off";

const TEXT_INPUT_TYPES = new Set(["", "text", "email", "url", "tel", "search"]);

export type PreviewRect = {
  top: number;
  left: number;
  width: number;
  height: number;
  bottom: number;
  right: number;
};

export type PreviewSize = { width: number; height: number };

export type PreviewViewport = { width: number; height: number };

export type PreviewPlacement = {
  top: number;
  left: number;
  side: "above" | "below" | "right";
  maxWidth: number;
};

const SLACK_PX = 1;

export function isTextOverflowing(textWidth: number, innerWidth: number, slack = SLACK_PX): boolean {
  if (!Number.isFinite(textWidth) || !Number.isFinite(innerWidth)) return false;
  if (innerWidth <= 0) return false;
  return textWidth > innerWidth + slack;
}

export function fieldInnerWidth(el: HTMLElement): number {
  const style = getComputedStyle(el);
  const pad = (parseFloat(style.paddingLeft) || 0) + (parseFloat(style.paddingRight) || 0);
  return Math.max(0, el.clientWidth - pad);
}

export function cssFont(style: CSSStyleDeclaration): string {
  const fontStyle = style.fontStyle || "normal";
  const fontVariant = style.fontVariant || "normal";
  const fontWeight = style.fontWeight || "400";
  const fontSize = style.fontSize || "14px";
  const fontFamily = style.fontFamily || "sans-serif";
  return `${fontStyle} ${fontVariant} ${fontWeight} ${fontSize} ${fontFamily}`;
}

let measureCanvas: HTMLCanvasElement | null = null;

export function measureTextWidth(text: string, font: string, letterSpacing = 0): number {
  if (!text) return 0;
  if (typeof document === "undefined") return text.length * 8;
  measureCanvas ??= document.createElement("canvas");
  const ctx = measureCanvas.getContext("2d");
  if (!ctx) {
    const size = parseFloat(font) || 14;
    return text.length * size * 0.6 + Math.max(0, text.length - 1) * letterSpacing;
  }
  ctx.font = font;
  const base = ctx.measureText(text).width;
  return base + Math.max(0, text.length - 1) * letterSpacing;
}

function letterSpacingPx(style: CSSStyleDeclaration): number {
  const raw = style.letterSpacing;
  if (!raw || raw === "normal") return 0;
  const n = parseFloat(raw);
  return Number.isFinite(n) ? n : 0;
}

export function fieldValue(el: HTMLInputElement | HTMLTextAreaElement): string {
  return el.value ?? "";
}

export function isOverflowPreviewField(el: EventTarget | null): el is HTMLInputElement | HTMLTextAreaElement {
  if (!(el instanceof HTMLElement)) return false;
  if (el.closest(`[data-overflow-preview="${OVERFLOW_PREVIEW_OPT_OUT}"]`)) return false;
  if (el instanceof HTMLTextAreaElement) {
    if (el.disabled) return false;
    return true;
  }
  if (!(el instanceof HTMLInputElement)) return false;
  if (el.disabled) return false;
  const type = (el.getAttribute("type") || el.type || "text").toLowerCase();
  return TEXT_INPUT_TYPES.has(type);
}

/** Combobox / suggest lists own the space around the field while open. */
export function fieldHasOpenListbox(el: HTMLElement): boolean {
  if (el.getAttribute("aria-expanded") !== "true") return false;
  const controls = el.getAttribute("aria-controls");
  if (!controls) return true;
  const ids = controls.split(/\s+/).filter(Boolean);
  return ids.some((id) => {
    const node = document.getElementById(id);
    if (!node) return true;
    if (node.hidden) return false;
    const style = getComputedStyle(node);
    return style.display !== "none" && style.visibility !== "hidden";
  });
}

export function fieldOverflows(
  el: HTMLInputElement | HTMLTextAreaElement,
  measure: (text: string, font: string, letterSpacing: number) => number = measureTextWidth,
): boolean {
  const value = fieldValue(el);
  if (!value.trim()) return false;
  if (el instanceof HTMLTextAreaElement) {
    return el.scrollHeight > el.clientHeight + SLACK_PX || el.scrollWidth > el.clientWidth + SLACK_PX;
  }
  const style = getComputedStyle(el);
  const inner = fieldInnerWidth(el);
  const textWidth = measure(value, cssFont(style), letterSpacingPx(style));
  if (textWidth > 0 && inner > 0) return isTextOverflowing(textWidth, inner);
  return el.scrollWidth > el.clientWidth + SLACK_PX;
}

export function shouldShowOverflowPreview(
  el: EventTarget | null,
  measure?: (text: string, font: string, letterSpacing: number) => number,
): el is HTMLInputElement | HTMLTextAreaElement {
  if (!isOverflowPreviewField(el)) return false;
  if (fieldHasOpenListbox(el)) return false;
  return fieldOverflows(el, measure);
}

export function placeOverflowPreview(
  anchor: PreviewRect,
  card: PreviewSize,
  viewport: PreviewViewport,
  gap = 6,
  margin = 8,
  preferRight = false,
): PreviewPlacement {
  const maxWidth = Math.max(120, Math.min(420, viewport.width - margin * 2));
  const width = Math.min(card.width || maxWidth, maxWidth);
  const height = card.height || 32;

  if (preferRight && anchor.right + gap + width <= viewport.width - margin) {
    let top = anchor.top;
    top = Math.min(Math.max(margin, top), Math.max(margin, viewport.height - margin - height));
    return { top, left: anchor.right + gap, side: "right", maxWidth };
  }

  const spaceBelow = viewport.height - anchor.bottom - gap - margin;
  const spaceAbove = anchor.top - gap - margin;
  const fitsBelow = spaceBelow >= height;
  const fitsAbove = spaceAbove >= height;
  const side: "above" | "below" = fitsBelow || spaceBelow >= spaceAbove ? "below" : "above";
  const preferredSide: "above" | "below" = !fitsBelow && (fitsAbove || spaceAbove > spaceBelow) ? "above" : side;

  let top = preferredSide === "below" ? anchor.bottom + gap : anchor.top - gap - height;
  top = Math.min(Math.max(margin, top), Math.max(margin, viewport.height - margin - height));

  let left = anchor.left;
  left = Math.min(left, viewport.width - margin - width);
  left = Math.max(margin, left);

  return { top, left, side: preferredSide, maxWidth };
}
