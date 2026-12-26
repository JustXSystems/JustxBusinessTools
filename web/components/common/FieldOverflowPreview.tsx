"use client";

import { useCallback, useEffect, useLayoutEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import {
  fieldValue,
  isOverflowPreviewField,
  placeOverflowPreview,
  shouldShowOverflowPreview,
} from "@/lib/field-overflow-preview";

type ActiveField = HTMLInputElement | HTMLTextAreaElement;

type PreviewView = {
  text: string;
  top: number;
  left: number;
  maxWidth: number;
  ready: boolean;
};

function viewportSize() {
  const vv = window.visualViewport;
  return {
    width: vv?.width ?? window.innerWidth,
    height: vv?.height ?? window.innerHeight,
  };
}

/**
 * App-wide live preview for clipped text fields. Shows the full value beside
 * the focused (or hovered readonly) control only when the text actually overflows.
 */
export function FieldOverflowPreview() {
  const cardRef = useRef<HTMLDivElement>(null);
  const activeRef = useRef<ActiveField | null>(null);
  const hoverRef = useRef<ActiveField | null>(null);
  const dismissedRef = useRef<ActiveField | null>(null);
  const [view, setView] = useState<PreviewView | null>(null);

  const hide = useCallback(() => {
    setView(null);
  }, []);

  const refresh = useCallback(() => {
    const focused = document.activeElement;
    const focusedField = isOverflowPreviewField(focused) ? focused : null;
    const hoverField = hoverRef.current && document.contains(hoverRef.current) ? hoverRef.current : null;
    const candidate = focusedField ?? hoverField;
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
      { width: Math.min(420, Math.max(rect.width, 160)), height: 40 },
      vp,
    );

    setView({
      text,
      top: provisional.top,
      left: provisional.left,
      maxWidth: provisional.maxWidth,
      ready: false,
    });
  }, [hide]);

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
      if (document.activeElement && isOverflowPreviewField(document.activeElement)) return;
      const target = event.target;
      if (!(target instanceof Element)) return;
      const field = target.closest("input, textarea");
      if (!isOverflowPreviewField(field) || !field.readOnly) return;
      hoverRef.current = field;
      refresh();
    };

    const onPointerOut = (event: PointerEvent) => {
      const field = hoverRef.current;
      if (!field) return;
      const next = event.relatedTarget;
      if (next instanceof Node && field.contains(next)) return;
      hoverRef.current = null;
      if (!isOverflowPreviewField(document.activeElement)) hide();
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
    };
  }, [hide, refresh]);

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
    );
    setView((prev) =>
      prev
        ? { ...prev, top: placed.top, left: placed.left, maxWidth: placed.maxWidth, ready: true }
        : prev,
    );
  }, [view]);

  if (!view || typeof document === "undefined") return null;

  return createPortal(
    <div
      ref={cardRef}
      className="field-overflow-preview no-print"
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
