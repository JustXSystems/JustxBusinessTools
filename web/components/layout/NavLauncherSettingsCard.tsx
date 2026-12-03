"use client";

import { useEffect, useState } from "react";
import { Button, Card, useToast } from "@/components/bos";
import { useNavLauncher, useOptionalPlatformConfig } from "@/components/config/ConfigProvider";
import { NavLauncherSettingsPanel } from "@/components/profile/NavLauncherSettingsPanel";
import { api } from "@/lib/api";
import {
  NAV_LAUNCHER_CHANGE_EVENT,
  normalizeNavLauncherSettings,
  readLocalNavLauncherStyle,
  writeLocalNavLauncherStyle,
  type NavLauncherSettings,
} from "@/lib/nav-launcher";

type Props = {
  disabled?: boolean;
  /** Optional company logo URL from IMS/BOS session (overrides or falls back when ConfigProvider is absent). */
  logoUrl?: string | null;
  /** Optional company name for the monogram fallback. */
  companyName?: string | null;
};

/**
 * Reusable Navigation Launcher setting card for IMS Settings and BOS Settings.
 * Updates the same business-profile nav launcher style (glowing ring / glowing square / breathing logo)
 * as JBT Business Profile → Brand & UI, and mirrors to localStorage for standalone sessions.
 */
export function NavLauncherSettingsCard({ disabled = false, logoUrl, companyName }: Props) {
  const ctx = useOptionalPlatformConfig();
  const active = useNavLauncher();
  const { show } = useToast();

  const resolvedActiveStyle = ctx?.config?.navLauncher?.style ?? readLocalNavLauncherStyle() ?? active.style;
  const [savedStyle, setSavedStyle] = useState(resolvedActiveStyle);
  const [draft, setDraft] = useState<NavLauncherSettings>(() =>
    normalizeNavLauncherSettings({ style: resolvedActiveStyle }),
  );
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    const sync = () => {
      const next = ctx?.config?.navLauncher?.style ?? readLocalNavLauncherStyle() ?? active.style;
      setSavedStyle(next);
      setDraft(normalizeNavLauncherSettings({ style: next }));
    };
    window.addEventListener(NAV_LAUNCHER_CHANGE_EVENT, sync);
    return () => window.removeEventListener(NAV_LAUNCHER_CHANGE_EVENT, sync);
  }, [ctx?.config?.navLauncher?.style, active.style]);

  const dirty = draft.style !== savedStyle;
  const effectiveLogo = logoUrl ?? active.companyLogo ?? null;

  async function save() {
    setBusy(true);
    try {
      const res = await api<{ navLauncher: NavLauncherSettings }>("/profile/nav-launcher", {
        method: "PATCH",
        body: JSON.stringify(draft),
      });
      const next = normalizeNavLauncherSettings(res.navLauncher);
      writeLocalNavLauncherStyle(next.style);
      setSavedStyle(next.style);
      setDraft(next);
      await ctx?.refresh?.().catch(() => undefined);
      show({
        title: "Navigation launcher saved",
        description: "Applied across IMS, BOS and JBT.",
      });
    } catch {
      // Standalone sessions without a JBT profile cookie still persist locally immediately.
      writeLocalNavLauncherStyle(draft.style);
      setSavedStyle(draft.style);
      show({
        title: "Navigation launcher saved on this device",
        description: "Sign in to JBT Business Profile to sync across your team.",
      });
    } finally {
      setBusy(false);
    }
  }

  return (
    <Card interactive={false} style={{ maxWidth: 760 }}>
      <div className="bos-row-between" style={{ marginBottom: 14 }}>
        <div>
          <div className="bos-kpi-label">Minimized Navigation Launcher</div>
          <div className="bos-text-faint" style={{ fontSize: 12, marginTop: 4 }}>
            Minimize the sidebar to use 100% of the screen width and float this draggable launcher on top.
            Synced with your JBT Business Profile.
          </div>
        </div>
      </div>

      <NavLauncherSettingsPanel
        value={draft}
        logoUrl={effectiveLogo}
        companyName={companyName}
        disabled={disabled || busy}
        onChange={setDraft}
      />

      {!disabled ? (
        <div className="bos-row" style={{ gap: 8, marginTop: 16, justifyContent: "flex-end" }}>
          {dirty ? (
            <Button
              size="sm"
              variant="ghost"
              type="button"
              disabled={busy}
              onClick={() => setDraft(normalizeNavLauncherSettings({ style: savedStyle }))}
            >
              Reset
            </Button>
          ) : null}
          <Button size="sm" variant="primary" type="button" disabled={!dirty || busy} onClick={() => void save()}>
            {busy ? "Saving…" : "Save launcher style"}
          </Button>
        </div>
      ) : null}
    </Card>
  );
}
