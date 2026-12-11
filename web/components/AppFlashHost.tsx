"use client";

import { useEffect, useState } from "react";
import {
  dismissAppFlash,
  subscribeAppFlash,
  type AppFlashItem,
  type AppFlashKind,
} from "@/lib/app-flash";

const FLASH_ICON: Record<AppFlashKind, string> = {
  ok: "✓",
  warn: "⚠",
  error: "✕",
};

const FLASH_TITLE: Record<AppFlashKind, string> = {
  ok: "Success",
  warn: "Warning",
  error: "Error",
};

/**
 * Soft-BOS toast stack (design-system §15): top-right surface cards with
 * emerald / amber / coral icon chips. Duration from Business Profile; Close dismisses early.
 */
export function AppFlashHost() {
  const [items, setItems] = useState<AppFlashItem[]>([]);

  useEffect(() => {
    // Must not use expression-body form: subscribe's return is the cleanup.
    return subscribeAppFlash(setItems);
  }, []);

  if (!items.length) return null;

  return (
    <div className="app-flash-host no-print" role="region" aria-label="Notifications" aria-live="assertive" aria-relevant="additions">
      {items.map((item) => (
        <div
          key={item.id}
          className={`app-flash app-flash-${item.kind} is-shown`}
          role={item.kind === "ok" ? "status" : "alert"}
        >
          <div className="app-flash-icon" aria-hidden="true">
            {FLASH_ICON[item.kind]}
          </div>
          <div className="app-flash-copy">
            <div className="app-flash-title">{FLASH_TITLE[item.kind]}</div>
            <p className="app-flash-msg">{item.message}</p>
          </div>
          <button
            type="button"
            className="app-flash-dismiss"
            aria-label="Close message"
            title="Close"
            onClick={() => dismissAppFlash(item.id)}
          >
            ✕
          </button>
        </div>
      ))}
    </div>
  );
}
