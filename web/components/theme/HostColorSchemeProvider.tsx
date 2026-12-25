"use client";

import { useEffect, type ReactNode } from "react";
import { HostColorSchemeSwitch } from "@/components/theme/HostColorSchemeToggle";
import { applyCurrentHostColorScheme } from "@/lib/host-color-scheme";

/** Boots the public Light/Dark scheme and keeps the always-on switch mounted. */
export function HostColorSchemeProvider({ children }: { children: ReactNode }) {
  useEffect(() => {
    applyCurrentHostColorScheme();
  }, []);

  return (
    <>
      {children}
      <HostColorSchemeSwitch />
    </>
  );
}
