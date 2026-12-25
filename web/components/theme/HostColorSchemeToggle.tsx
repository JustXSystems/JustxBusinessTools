"use client";

import { useSyncExternalStore } from "react";
import {
  readActiveHostColorScheme,
  setHostColorScheme,
  subscribeHostColorScheme,
} from "@/lib/host-color-scheme";
import type { ColorScheme } from "@/lib/theme";

function getSchemeSnapshot(): ColorScheme {
  return readActiveHostColorScheme();
}

function getServerSchemeSnapshot(): ColorScheme {
  return "light";
}

/** BOS Light / Dark pill — same control as the kit top bar. */
export function HostColorSchemeToggle({ className }: { className?: string }) {
  const scheme = useSyncExternalStore(subscribeHostColorScheme, getSchemeSnapshot, getServerSchemeSnapshot);

  return (
    <div className={`jbt-scheme-toggle${className ? ` ${className}` : ""}`} role="radiogroup" aria-label="Color theme">
      {(["light", "dark"] as const).map((value) => (
        <button
          key={value}
          type="button"
          role="radio"
          aria-checked={scheme === value}
          className={scheme === value ? "is-active" : undefined}
          onClick={() => setHostColorScheme(value)}
        >
          {value === "light" ? "Light" : "Dark"}
        </button>
      ))}
    </div>
  );
}

/** Always-available switch so any screen can change Light/Dark. */
export function HostColorSchemeSwitch() {
  return (
    <div className="jbt-scheme-switch no-print">
      <HostColorSchemeToggle />
    </div>
  );
}
