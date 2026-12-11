"use client";

import { createContext, useCallback, useContext, useMemo, type ReactNode } from "react";
import { flashAppError, flashAppOk, flashAppWarn } from "@/lib/app-flash";

export type ToastKind = "ok" | "success" | "warn" | "warning" | "error";

type ToastContextValue = {
  /** Soft-BOS toast via AppFlashHost. Default tone is success. */
  showToast: (message: string, kind?: ToastKind) => void;
};

const ToastContext = createContext<ToastContextValue | null>(null);

function normalizeKind(kind?: ToastKind): "ok" | "warn" | "error" {
  if (kind === "error") return "error";
  if (kind === "warn" || kind === "warning") return "warn";
  return "ok";
}

export function ToastProvider({ children }: { children: ReactNode }) {
  const showToast = useCallback((message: string, kind?: ToastKind) => {
    const tone = normalizeKind(kind);
    if (tone === "error") flashAppError(message);
    else if (tone === "warn") flashAppWarn(message);
    else flashAppOk(message);
  }, []);

  const value = useMemo(() => ({ showToast }), [showToast]);

  return <ToastContext.Provider value={value}>{children}</ToastContext.Provider>;
}

export function useToast() {
  const ctx = useContext(ToastContext);
  if (!ctx) {
    throw new Error("useToast must be used within ToastProvider");
  }
  return ctx;
}
