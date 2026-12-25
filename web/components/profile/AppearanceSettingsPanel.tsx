"use client";

import { useSyncExternalStore } from "react";
import { HostColorSchemeToggle } from "@/components/theme/HostColorSchemeToggle";
import {
  followHostDefaultColorScheme,
  readActiveHostColorScheme,
  readStoredHostColorScheme,
  subscribeHostColorScheme,
} from "@/lib/host-color-scheme";

function storedSnapshot() {
  return readStoredHostColorScheme();
}

function schemeSnapshot() {
  return readActiveHostColorScheme();
}

/** Personal Light/Dark override. Brand & UI theme preset remains the staff default. */
export function AppearanceSettingsPanel() {
  const stored = useSyncExternalStore(subscribeHostColorScheme, storedSnapshot, () => null);
  const scheme = useSyncExternalStore(subscribeHostColorScheme, schemeSnapshot, () => "light" as const);
  const followingDefault = stored == null;

  return (
    <div className="profile-appearance">
      <p className="section-note">
        Switch Light or Dark on any screen with the theme control. This page is the default: Brand
        theme below (or the organization theme) applies until you pick Light or Dark for yourself.
      </p>
      <div className="profile-appearance-row">
        <HostColorSchemeToggle />
        <button
          type="button"
          className="btn btn-ghost btn-sm"
          disabled={followingDefault}
          onClick={() => followHostDefaultColorScheme()}
        >
          Use profile default
        </button>
      </div>
      <p className="section-note">
        {followingDefault
          ? `Following the profile default (${scheme === "dark" ? "Dark" : "Light"}).`
          : `Personal override: ${scheme === "dark" ? "Dark" : "Light"}.`}
      </p>
    </div>
  );
}
