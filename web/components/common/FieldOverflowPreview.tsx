"use client";

import { useCallback, useEffect, useLayoutEffect, useRef, useState, useSyncExternalStore } from "react";
import { createPortal } from "react-dom";
import {
  fieldValue,
  isOverflowPreviewField,
  placeOverflowPreview,
  shouldShowOverflowPreview,
} from "@/lib/field-overflow-preview";
import {
  readOverflowPreviewMode,
  subscribeOverflowPreviewMode,
  type OverflowPreviewMode,
} from "@/lib/field-overflow-preview-settings";

type ActiveField = HTMLInputElement | HTMLTextAreaElement;

type PreviewView = {
  text: string;
  top: number;
  left: number;
  maxWidth: number;
  ready: boolean;
};

const NATIVE_TITLE_ATTR = "data-overflow-title";

function viewportSize() {
  const vv = window.visualViewport;
  return {
    width: vv?.width ?? window.innerWidth,
    height: vv?.height ?? window.innerHeight,
  };
}

function modeSnapshot() {
  return readOverflowPreviewMode();
}

function clearNativeTitle(field: ActiveField | null) {
  if (!field || field.getAttribute(NATIVE_TITLE_ATTR) !== "1") return;
  field.removeAttribute("title");
  field.removeAttribute(NATIVE_TITLE_ATTR);
}

function applyNativeTitle(field: ActiveField) {
  if (field.hasAttribute("title") && field.getAttribute(NATIVE_TITLE_ATTR) !== "1") return;
  field.setAttribute("title", fieldValue(field));
  field.setAttribute(NATIVE_TITLE_ATTR, "1");
}

/**
 * App-wide clipped-field preview. Profile → Brand & UI chooses Off, Hover, or While editing.
 */
export function FieldOverflowPreview() {
  const mode = useSyncExternalStore(
    subscribeOverflowPreviewMode,
    modeSnapshot,
    () => "hover" as OverflowPreviewMode,
  );
  const cardRef = useRef<HTMLDivElement>(null);
  const activeRef = useRef<ActiveField | null>(null);
  const hoverRef = useRef<ActiveField | null>(null);
  const nativeRef = useRef<ActiveField | null>(null);
  const dismissedRef = useRef<ActiveField | null>(null);
  const [view, setView] = useState<PreviewView | null>(null);

  const hide = useCallback(() => {
    setView(null);
  }, []);

  const refresh = useCallback(() => {
    if (mode === "off") {
      hide();
      return;
    }

    const focused = document.activeElement;
    const focusedField = isOverflowPreviewField(focused) ? focused : null;
    const hoverField = hoverRef.current && document.contains(hoverRef.current) ? hoverRef.current : null;
    const candidate = mode === "edit" ? (focusedField ?? hoverField) : hoverField;
    activeRef.current = candidate;

    if (!candidate || dismissedRef.current === candidate || !shouldShowOverflowPreview(candidate)) {
      hide();
      return;
    }

    const text = fieldValue(candidate);
    const rect = candidate.getBoundingClientRect();
    const vp = viewportSize();
    const provisional = placeOverflowPreview(
      {
        top: rect.top,
        left: rect.left,
        width: rect.width,
        height: rect.height,
        bottom: rect.bottom,
        right: rect.right,
      },
      { width: Math.min(mode === "hover" ? 320 : 420, Math.max(rect.width, 140)), height: 32 },
      vp,
      6,
      8,
      mode === "hover",
    );

    setView({
      text,
      top: provisional.top,
      left: provisional.left,
      maxWidth: mode === "hover" ? Math.min(320, provisional.maxWidth) : provisional.maxWidth,
      ready: false,
    });
  }, [hide, mode]);

  const [seenMode, setSeenMode] = useState(mode);
  if (seenMode !== mode) {
    setSeenMode(mode);
    setView(null);
  }

  useEffect(() => {
    const onFocusIn = (event: FocusEvent) => {
      if (isOverflowPreviewField(event.target)) {
        dismissedRef.current = null;
        hoverRef.current = null;
      }
      refresh();
    };

    const onFocusOut = () => {
      dismissedRef.current = null;
      requestAnimationFrame(refresh);
    };

    const onInput = (event: Event) => {
      if (mode !== "edit") return;
      if (event.target === document.activeElement) refresh();
    };

    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key !== "Escape") return;
      const field = document.activeElement;
      if (!isOverflowPreviewField(field)) return;
      dismissedRef.current = field;
      hide();
    };

    const onPointerOver = (event: PointerEvent) => {
      const target = event.target;
      if (!(target instanceof Element)) return;
      const field = target.closest("input, textarea");
      if (!isOverflowPreviewField(field)) return;

      if (mode === "off") {
        if (!shouldShowOverflowPreview(field)) return;
        if (nativeRef.current && nativeRef.current !== field) clearNativeTitle(nativeRef.current);
        nativeRef.current = field;
        applyNativeTitle(field);
        return;
      }

      if (mode === "edit") {
        if (document.activeElement && isOverflowPreviewField(document.activeElement)) return;
        if (!field.readOnly) return;
      } else if (document.activeElement === field) {
        return;
      }

      hoverRef.current = field;
      refresh();
    };

    const onPointerOut = (event: PointerEvent) => {
      const next = event.relatedTarget;
      if (mode === "off") {
        const field = nativeRef.current;
        if (!field) return;
        if (next instanceof Node && field.contains(next)) return;
        clearNativeTitle(field);
        nativeRef.current = null;
        return;
      }

      const field = hoverRef.current;
      if (!field) return;
      if (next instanceof Node && field.contains(next)) return;
      hoverRef.current = null;
      if (mode !== "edit" || !isOverflowPreviewField(document.activeElement)) hide();
    };

    const onReposition = () => refresh();

    document.addEventListener("focusin", onFocusIn);
    document.addEventListener("focusout", onFocusOut);
    document.addEventListener("input", onInput);
    document.addEventListener("compositionupdate", onInput);
    document.addEventListener("compositionend", onInput);
    document.addEventListener("keydown", onKeyDown);
    document.addEventListener("pointerover", onPointerOver);
    document.addEventListener("pointerout", onPointerOut);
    window.addEventListener("scroll", onReposition, true);
    window.addEventListener("resize", onReposition);
    window.visualViewport?.addEventListener("resize", onReposition);
    window.visualViewport?.addEventListener("scroll", onReposition);

    return () => {
      document.removeEventListener("focusin", onFocusIn);
      document.removeEventListener("focusout", onFocusOut);
      document.removeEventListener("input", onInput);
      document.removeEventListener("compositionupdate", onInput);
      document.removeEventListener("compositionend", onInput);
      document.removeEventListener("keydown", onKeyDown);
      document.removeEventListener("pointerover", onPointerOver);
      document.removeEventListener("pointerout", onPointerOut);
      window.removeEventListener("scroll", onReposition, true);
      window.removeEventListener("resize", onReposition);
      window.visualViewport?.removeEventListener("resize", onReposition);
      window.visualViewport?.removeEventListener("scroll", onReposition);
      hoverRef.current = null;
      clearNativeTitle(nativeRef.current);
      nativeRef.current = null;
    };
  }, [hide, refresh, mode]);

  useLayoutEffect(() => {
    if (!view || view.ready) return;
    const card = cardRef.current;
    const field = activeRef.current;
    if (!card || !field) return;
    const rect = field.getBoundingClientRect();
    const placed = placeOverflowPreview(
      {
        top: rect.top,
        left: rect.left,
        width: rect.width,
        height: rect.height,
        bottom: rect.bottom,
        right: rect.right,
      },
      { width: card.offsetWidth, height: card.offsetHeight },
      viewportSize(),
      6,
      8,
      mode === "hover",
    );
    setView((prev) =>
      prev
        ? {
            ...prev,
            top: placed.top,
            left: placed.left,
            maxWidth: mode === "hover" ? Math.min(320, placed.maxWidth) : placed.maxWidth,
            ready: true,
          }
        : prev,
    );
  }, [view, mode]);

  if (!view || mode === "off" || typeof document === "undefined") return null;

  return createPortal(
    <div
      ref={cardRef}
      className={`field-overflow-preview no-print${mode === "hover" ? " is-hover" : ""}`}
      role="tooltip"
      style={{
        top: view.top,
        left: view.left,
        maxWidth: view.maxWidth,
        visibility: view.ready ? "visible" : "hidden",
      }}
    >
      {view.text}
    </div>,
    document.body,
  );
}
