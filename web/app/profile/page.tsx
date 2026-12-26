"use client";

import Link from "next/link";
import { Suspense, useEffect, useMemo, useState } from "react";
import { useSearchParams } from "next/navigation";
import { HomeToolPicker } from "@/components/profile/HomeToolPicker";
import { useAuth } from "@/components/auth/AuthProvider";
import { usePlatformConfig } from "@/components/config/ConfigProvider";
import { MyToolsOnPremActions } from "@/components/profile/MyToolsOnPremActions";
import { canEditBusinessProfile, canManageBusinessTeam } from "@/lib/auth-access";
import { parseProfileTab, type ProfileTabId } from "@/lib/profile-tabs";
import {
  EMPTY_PROFILE,
  INDIAN_STATES,
  normalizeSendSettings,
  type BusinessProfile,
  type BusinessProfileSendSettings,
} from "@/lib/types/business-profile";
import { normalizeDocumentAccentColor, normalizeDocumentTextTone } from "@/lib/document-accent";
import { normalizeShowGstinOnQuotation } from "@/lib/show-gstin-on-quotation";
import {
  companyCodeFromBusinessName,
  normalizeQuoteNumbering,
  previewStructuredQuoteNo,
} from "@jbt/shared";
import {
  normalizeLetterheadLogoMode,
  type LetterheadLogoMode,
} from "@/lib/letterhead-logo";
import {
  DOCUMENT_FOOTER_TEMPLATE_OPTIONS,
  normalizeDocumentFooter,
} from "@/lib/document-footer";
import { DocumentFooterPanel } from "@/components/profile/DocumentFooterPanel";
import {
  findThemePresetTokens,
  normalizeThemePreset,
  savedThemePresetKey,
  THEME_PRESETS,
} from "@/lib/theme-presets";
import { type ThemeTokens } from "@/lib/theme";
import { setHostDefaultTokens } from "@/lib/host-color-scheme";
import { AppearanceSettingsPanel } from "@/components/profile/AppearanceSettingsPanel";
import { invalidateLiveData } from "@/hooks/useLiveRefresh";
import { fetchProfile, saveProfile } from "@/lib/api";
import { flashAppError, flashAppOk } from "@/lib/app-flash";
import { publicAssetUrl, withBasePath } from "@/lib/base-path";
import { openStandaloneAppWindow, resolveToolLaunch } from "@/lib/tool-launch";
import { useToolEntitlement } from "@/hooks/useToolEntitlement";
import type { ToolDefinition } from "@/config/tools.config";
import { mergedHomeTools } from "@/lib/dynamic-tools";
import { countCustomQuoteTerms, QuoteTermsPanel } from "@/components/profile/QuoteTermsPanel";
import {
  countCustomQuoteTaxonomy,
  QuoteTaxonomyEditor,
} from "@/components/quote/QuoteTaxonomyEditor";
import { defaultQuoteTaxonomy, normalizeQuoteTaxonomy } from "@/lib/ims/quote-taxonomy";
import { ensureGstinQuoteTaxonomy } from "@/lib/ims/justx-software-quote-taxonomy";
import { DownloadFolderPanel } from "@/components/profile/DownloadFolderPanel";
import { ChangePasswordPanel } from "@/components/profile/ChangePasswordPanel";
import { MfaSettingsPanel } from "@/components/profile/MfaSettingsPanel";
import { SendViaDefaultsPanel } from "@/components/profile/SendViaDefaultsPanel";
import { FollowUpReminderPanel } from "@/components/profile/FollowUpReminderPanel";
import { CollapsibleSection } from "@/components/common/CollapsibleSection";
import { TeamMembersPanel } from "@/components/profile/TeamMembersPanel";
import { ClockDisplaySettingsPanel } from "@/components/profile/ClockDisplaySettingsPanel";
import { FlashDisplaySettingsPanel } from "@/components/profile/FlashDisplaySettingsPanel";
import { normalizeClockDisplaySettings } from "@/lib/clock-display";
import { normalizeFlashDisplaySettings } from "@/lib/flash-display";
import { PageLayoutSettingsPanel } from "@/components/profile/PageLayoutSettingsPanel";
import { pageWidthLabel, normalizePageLayoutSettings } from "@/lib/page-layout";
import { NavLauncherSettingsPanel } from "@/components/profile/NavLauncherSettingsPanel";
import { NAV_LAUNCHER_OPTIONS, normalizeNavLauncherSettings } from "@/lib/nav-launcher";
import { HomeHeroCardSettingsPanel } from "@/components/profile/HomeHeroCardSettingsPanel";
import {
  countEnabledHeroFields,
  HOME_HERO_CARD_FIELDS,
  normalizeHomeHeroCardSettings,
} from "@/lib/home-hero-card";
import { hasValidGstin } from "@/lib/personal-account";

type ProfileTab = ProfileTabId;

const BUSINESS_PROFILE_TABS: Array<{ id: ProfileTab; label: string; hint: string }> = [
  { id: "company", label: "Company", hint: "Identity, address, bank & document terms" },
  { id: "brand", label: "Brand & UI", hint: "Theme, appearance, clock, alerts" },
  { id: "send", label: "Send Via", hint: "WhatsApp, email & follow-ups" },
  { id: "delivery", label: "Delivery", hint: "Downloads & file webhooks" },
  { id: "tools", label: "My Tools", hint: "Licensed tools on Home" },
  { id: "team", label: "Team", hint: "Roles & profile access" },
  { id: "quotations", label: "Quotations", hint: "Fonts, GSTIN, numbering, footer, category, For & terms" },
];

/** Individual / no-GSTIN accounts: personal details + home tools only. */
const PERSONAL_PROFILE_TABS: Array<{ id: ProfileTab; label: string; hint: string }> = [
  { id: "personal", label: "Personal", hint: "Name, phone & email" },
  { id: "brand", label: "Brand & UI", hint: "Light / Dark appearance" },
  { id: "tools", label: "My Tools", hint: "Licensed tools on Home" },
];

const TEAM_TAB: { id: ProfileTab; label: string; hint: string } = {
  id: "team",
  label: "Team",
  hint: "Join requests & access",
};

/** Tabs with more than one section render them collapsed by default. */
const TAB_SECTIONS: Record<ProfileTab, string[]> = {
  personal: ["personal"],
  company: ["identity", "address", "bank", "terms"],
  brand: ["appearance", "theme", "clock", "flash", "pageWidth", "navLauncher", "homeHeroCard"],
  send: ["sendDefaults", "followUp"],
  delivery: ["delivery"],
  tools: ["homeTools"],
  team: ["team"],
  quotations: ["previewPdf", "quoteNumbering", "fonts", "footer", "signature", "quoteTaxonomy", "quoteTerms"],
};

function syncProfileTabInUrl(next: ProfileTab, hasBusinessGstin: boolean) {
  try {
    const url = new URL(window.location.href);
    const fallback = hasBusinessGstin ? "company" : "personal";
    if (next === fallback) url.searchParams.delete("tab");
    else url.searchParams.set("tab", next);
    window.history.replaceState(null, "", url.toString());
  } catch {
    /* ignore */
  }
}

function ProfilePageInner() {
  const { user, refresh: refreshAuth } = useAuth();
  const searchParams = useSearchParams();
  const canEdit = canEditBusinessProfile(user);
  const canManageTeam = canManageBusinessTeam(user);
  const { config, refresh: refreshConfig } = usePlatformConfig();
  const platformTools = config?.tools ?? [];
  const catalogIds = useMemo(
    () => mergedHomeTools(platformTools).map((t) => t.id),
    [platformTools],
  );
  const isEntitled = useToolEntitlement();
  const [profile, setProfile] = useState<BusinessProfile>(EMPTY_PROFILE);
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [message, setMessage] = useState("");
  const [error, setError] = useState("");
  const [webhookSecretDraft, setWebhookSecretDraft] = useState("");
  const [activeTab, setActiveTab] = useState<ProfileTab>(() => parseProfileTab(searchParams.get("tab")) ?? "company");
  const [openSections, setOpenSections] = useState<Record<string, boolean>>({
    fonts: true,
    previewPdf: true,
    quoteNumbering: true,
    appearance: true,
  });

  const branchGstin = user?.branches?.find((b) => b.id === user.businessProfileId)?.gstin;
  const hasBusinessGstin = hasValidGstin(profile.gstin) || hasValidGstin(branchGstin);
  const visibleTabs = useMemo(() => {
    // Owners/Admins must always reach Team requests (org-wide), even on a no-GSTIN branch.
    if (hasBusinessGstin) {
      return BUSINESS_PROFILE_TABS.filter((tab) => tab.id !== "team" || canManageTeam);
    }
    const tabs = [...PERSONAL_PROFILE_TABS];
    if (canManageTeam) tabs.push(TEAM_TAB);
    return tabs;
  }, [hasBusinessGstin, canManageTeam]);
  const activeSections =
    activeTab === "brand" && !hasBusinessGstin ? ["appearance"] : TAB_SECTIONS[activeTab];
  const quoteTermsCustomCount = countCustomQuoteTerms(profile.quoteTerms);
  const quoteTaxonomyCustom = countCustomQuoteTaxonomy(profile.quoteTaxonomy);
  const allActiveOpen = activeSections.every((id) => openSections[id]);

  useEffect(() => {
    if (loading) return;
    const fromUrl = parseProfileTab(searchParams.get("tab"));
    if (fromUrl && visibleTabs.some((t) => t.id === fromUrl)) {
      setActiveTab(fromUrl);
      return;
    }
    if (!visibleTabs.some((t) => t.id === activeTab)) {
      setActiveTab(visibleTabs[0]?.id ?? (hasBusinessGstin ? "company" : "personal"));
    }
  }, [loading, visibleTabs, activeTab, hasBusinessGstin, searchParams]);

  function selectTab(next: ProfileTab) {
    setActiveTab(next);
    syncProfileTabInUrl(next, hasBusinessGstin);
  }

  /**
   * Double-click on a tool in the picker. Opens in its own window/tab (never this one) so unsaved
   * selections on this page are not lost.
   */
  function openTool(tool: ToolDefinition) {
    const launch = resolveToolLaunch(
      tool.id,
      config?.catalog?.find((c) => c.id === tool.id),
      tool.route,
    );
    const href = withBasePath(launch.href);
    if (launch.openInNewWindow) {
      if (!openStandaloneAppWindow(launch.href, tool.id, href)) window.open(href, "_blank");
      return;
    }
    window.open(href, "_blank");
  }

  function sectionProps(id: string) {
    return {
      open: Boolean(openSections[id]),
      onOpenChange: (open: boolean) => setOpenSections((s) => ({ ...s, [id]: open })),
    };
  }

  function setAllActiveSections(open: boolean) {
    setOpenSections((s) => ({
      ...s,
      ...Object.fromEntries(activeSections.map((id) => [id, open])),
    }));
  }

  const send = normalizeSendSettings(profile.sendSettings);
  const themePresets = profile.themePresets?.length
    ? profile.themePresets
    : THEME_PRESETS.map((p) => ({ name: p.name, tokens: p.tokens as Record<string, string> }));
  const orgThemes = profile.orgThemes ?? [];
  const selectedThemeKey = normalizeThemePreset(profile.themePreset) ?? "";

  useEffect(() => {
    fetchProfile()
      .then((p) => {
        setProfile({
          ...EMPTY_PROFILE,
          ...p,
          logo: p.logo ?? null,
          logoLarge: p.logoLarge ?? null,
          letterheadLogoMode: normalizeLetterheadLogoMode(p.letterheadLogoMode),
          quoteTaxonomy: ensureGstinQuoteTaxonomy(p.gstin, p.quoteTaxonomy),
          documentAccentColor: normalizeDocumentAccentColor(p.documentAccentColor),
          documentTextTone: normalizeDocumentTextTone(p.documentTextTone),
          showGstinOnQuotation: normalizeShowGstinOnQuotation(p.showGstinOnQuotation),
          quoteNumbering: normalizeQuoteNumbering(p.quoteNumbering, p.businessName),
          documentFooter: normalizeDocumentFooter(p.documentFooter),
          themePreset: normalizeThemePreset(p.themePreset),
          themePresets: p.themePresets ?? [],
          orgThemes: p.orgThemes ?? [],
          organizationTheme: p.organizationTheme ?? null,
          clockDisplay: normalizeClockDisplaySettings(p.clockDisplay),
          flashDisplay: normalizeFlashDisplaySettings(p.flashDisplay),
          pageLayout: normalizePageLayoutSettings(p.pageLayout),
          navLauncher: normalizeNavLauncherSettings(p.navLauncher),
          homeHeroCard: normalizeHomeHeroCardSettings(p.homeHeroCard),
          sendSettings: normalizeSendSettings(p.sendSettings),
          // Keep NULL so new Live tools still auto-append until the user edits My Tools.
          homeToolIds: p.homeToolIds ?? null,
        });
      })
      .catch((err: Error) => {
        setError(err.message);
        flashAppError(err.message);
      })
      .finally(() => setLoading(false));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  function patchSend(next: BusinessProfileSendSettings) {
    if (!canEdit) return;
    setProfile((p) => ({ ...p, sendSettings: next }));
  }

  function previewTheme(presetKey: string | null) {
    const key = normalizeThemePreset(presetKey);
    if (!key) {
      const orgTokens = profile.organizationTheme || config?.theme;
      if (orgTokens) setHostDefaultTokens(orgTokens as ThemeTokens);
      return;
    }
    const fromPreset = findThemePresetTokens(key);
    if (fromPreset) {
      setHostDefaultTokens(fromPreset);
      return;
    }
    const org = orgThemes.find((t) => t.key === key || savedThemePresetKey(t.id) === key);
    if (org?.tokens) setHostDefaultTokens(org.tokens as ThemeTokens);
  }

  function setThemePreset(next: string | null) {
    if (!canEdit) return;
    const normalized = normalizeThemePreset(next);
    setProfile((p) => ({ ...p, themePreset: normalized }));
    previewTheme(normalized);
  }

  async function handleSave() {
    if (!canEdit) {
      const msg = hasBusinessGstin
        ? "Only the Business Owner or Admin can edit Business Profile details."
        : "You cannot edit these profile settings.";
      setError(msg);
      flashAppError(msg);
      return;
    }
    setSaving(true);
    setMessage("");
    setError("");
    try {
      const normalized = normalizeSendSettings(profile.sendSettings);
      const payload: BusinessProfile & { artifactWebhookSecret?: string } = {
        ...profile,
        // Personal accounts may self-serve a valid GSTIN to unlock Business Profile tabs.
        gstin: profile.gstin ?? "",
        quoteTaxonomy: ensureGstinQuoteTaxonomy(profile.gstin, profile.quoteTaxonomy),
        documentAccentColor: normalizeDocumentAccentColor(profile.documentAccentColor),
        documentTextTone: normalizeDocumentTextTone(profile.documentTextTone),
        showGstinOnQuotation: normalizeShowGstinOnQuotation(profile.showGstinOnQuotation),
        quoteNumbering: normalizeQuoteNumbering(profile.quoteNumbering, profile.businessName),
        documentFooter: normalizeDocumentFooter(profile.documentFooter),
        themePreset: normalizeThemePreset(profile.themePreset),
        clockDisplay: normalizeClockDisplaySettings(profile.clockDisplay),
        flashDisplay: normalizeFlashDisplaySettings(profile.flashDisplay),
        pageLayout: normalizePageLayoutSettings(profile.pageLayout),
        navLauncher: normalizeNavLauncherSettings(profile.navLauncher),
        homeHeroCard: normalizeHomeHeroCardSettings(profile.homeHeroCard),
        sendSettings: {
          ...normalized,
          whatsappNumbers: normalized.whatsappNumbers.filter((n) => n.phone.trim()),
        },
      };
      // Omit until the user edits My Tools — preserves server NULL (auto-append Live tools).
      if (profile.homeToolIds == null) {
        delete (payload as { homeToolIds?: string[] | null }).homeToolIds;
      }
      if (webhookSecretDraft.trim()) {
        payload.artifactWebhookSecret = webhookSecretDraft.trim();
      }
      const saved = await saveProfile(payload);
      setProfile({
        ...EMPTY_PROFILE,
        ...saved,
        logo: saved.logo ?? null,
        logoLarge: saved.logoLarge ?? null,
        letterheadLogoMode: normalizeLetterheadLogoMode(saved.letterheadLogoMode),
        quoteTaxonomy: ensureGstinQuoteTaxonomy(saved.gstin, saved.quoteTaxonomy),
        documentAccentColor: normalizeDocumentAccentColor(saved.documentAccentColor),
        documentTextTone: normalizeDocumentTextTone(saved.documentTextTone),
        showGstinOnQuotation: normalizeShowGstinOnQuotation(saved.showGstinOnQuotation),
        quoteNumbering: normalizeQuoteNumbering(saved.quoteNumbering, saved.businessName),
        documentFooter: normalizeDocumentFooter(saved.documentFooter),
        themePreset: normalizeThemePreset(saved.themePreset),
        themePresets: saved.themePresets ?? [],
        orgThemes: saved.orgThemes ?? [],
        organizationTheme: saved.organizationTheme ?? null,
        clockDisplay: normalizeClockDisplaySettings(saved.clockDisplay),
        flashDisplay: normalizeFlashDisplaySettings(saved.flashDisplay),
        pageLayout: normalizePageLayoutSettings(saved.pageLayout),
        navLauncher: normalizeNavLauncherSettings(saved.navLauncher),
        homeHeroCard: normalizeHomeHeroCardSettings(saved.homeHeroCard),
        sendSettings: normalizeSendSettings(saved.sendSettings),
        homeToolIds: saved.homeToolIds ?? null,
      });
      setWebhookSecretDraft("");
      invalidateLiveData("config");
      await refreshConfig();
      await refreshAuth();
      const nowBusiness = hasValidGstin(saved.gstin) || hasValidGstin(branchGstin);
      const okMsg = nowBusiness
        ? hasBusinessGstin
          ? "Business profile saved. Theme and tools apply to this Business Profile."
          : "GSTIN saved — Business Profile settings are now unlocked."
        : "Profile saved. Personal details and home tools are up to date.";
      setMessage(okMsg);
      flashAppOk(okMsg);
    } catch (err) {
      const msg = err instanceof Error ? err.message : "Save failed";
      setError(msg);
      flashAppError(msg);
    } finally {
      setSaving(false);
    }
  }

  function handleLogoUpload(e: React.ChangeEvent<HTMLInputElement>, field: "logo" | "logoLarge") {
    if (!canEdit) return;
    const file = e.target.files?.[0];
    if (!file) return;
    const reader = new FileReader();
    reader.onload = () => {
      setProfile((p) => ({ ...p, [field]: String(reader.result) }));
    };
    reader.readAsDataURL(file);
  }

  if (loading) {
    return (
      <div className="empty-state">
        <div className="es-icon">⏳</div>
        <div className="es-title">Loading profile…</div>
      </div>
    );
  }

  return (
    <div>
      <div className="tool-header">
        <Link href="/" className="back-btn" aria-label="Back">
          ←
        </Link>
        <div className="tool-header-text">
          <div className="tool-header-title">{hasBusinessGstin ? "Business Profile" : "Profile"}</div>
          <div className="tool-header-sub">
            {hasBusinessGstin
              ? "Company settings, home tools, and — for Business Owners — team roles and access for this profile."
              : "Your personal details and which tools appear on Home. Add a GSTIN later to unlock Business Profile settings."}
          </div>
        </div>
        {canEdit && activeTab !== "team" ? (
          <button type="button" className="btn btn-primary btn-sm" onClick={handleSave} disabled={saving}>
            {saving ? "Saving…" : "Save"}
          </button>
        ) : null}
      </div>

      {!canEdit && hasBusinessGstin ? (
        <div className="panel" style={{ marginBottom: 14 }}>
          <p className="section-note" style={{ margin: 0 }}>
            {user?.role === "staff"
              ? "Staff can view Business Profile details but cannot edit them. Only the Business Owner can make changes."
              : "Viewing as a team user — Business Profile details are read-only. Only the Business Owner can edit these settings."}
          </p>
        </div>
      ) : null}

      <ChangePasswordPanel />
      <MfaSettingsPanel />

      {error ? <div className="error-banner">{error}</div> : null}
      {message ? <div className="panel profile-success">{message}</div> : null}

      <div className="profile-shell">
        <nav
          className="profile-tabs-bar"
          aria-label={hasBusinessGstin ? "Business Profile sections" : "Profile sections"}
        >
          <div className="profile-tabs" role="tablist">
            {visibleTabs.map((tab) => (
              <button
                key={tab.id}
                type="button"
                role="tab"
                aria-selected={activeTab === tab.id}
                className={activeTab === tab.id ? "active" : undefined}
                onClick={() => selectTab(tab.id)}
              >
                <span className="profile-tab-label">{tab.label}</span>
                <span className="profile-tab-hint">{tab.hint}</span>
              </button>
            ))}
          </div>
        </nav>

        <div className="profile-tab-panel" role="tabpanel">
          {activeSections.length > 1 ? (
            <div className="profile-section-tools">
              <button
                type="button"
                className="btn btn-ghost btn-sm"
                onClick={() => setAllActiveSections(!allActiveOpen)}
              >
                {allActiveOpen ? "Collapse all" : "Expand all"}
              </button>
            </div>
          ) : null}

          {activeTab === "personal" && !hasBusinessGstin ? (
            <div className="panel profile-hero">
              <h3 className="panel-title">Personal information</h3>
              <p className="section-note">Name, phone and email for your account.</p>
              <div className="field-row2">
                <label className="field">
                  <span className="label">Name</span>
                  <input
                    value={profile.businessName}
                    disabled={!canEdit}
                    onChange={(e) => setProfile({ ...profile, businessName: e.target.value })}
                    placeholder="Your name"
                    autoComplete="name"
                  />
                </label>
                <label className="field">
                  <span className="label">Sign-in email</span>
                  <input type="email" value={user?.email ?? profile.email ?? ""} readOnly disabled />
                </label>
              </div>
              <div className="field-row2">
                <label className="field">
                  <span className="label">Phone</span>
                  <input
                    value={profile.phone ?? ""}
                    disabled={!canEdit}
                    onChange={(e) => setProfile({ ...profile, phone: e.target.value })}
                    placeholder="Mobile number"
                    autoComplete="tel"
                  />
                </label>
                <label className="field">
                  <span className="label">Contact email (optional)</span>
                  <input
                    type="email"
                    value={profile.email ?? ""}
                    disabled={!canEdit}
                    onChange={(e) => setProfile({ ...profile, email: e.target.value })}
                    placeholder={user?.email ?? "you@example.com"}
                    autoComplete="email"
                  />
                </label>
              </div>
              <div className="field-row2">
                <label className="field">
                  <span className="label">GSTIN (optional)</span>
                  <input
                    value={profile.gstin ?? ""}
                    disabled={!canEdit}
                    onChange={(e) =>
                      setProfile({ ...profile, gstin: e.target.value.toUpperCase() })
                    }
                    placeholder="29ABCDE1234F1Z5"
                    autoComplete="off"
                    maxLength={15}
                  />
                </label>
              </div>
              <p className="section-note">
                Add a valid 15-character GSTIN and Save to unlock Business Profile settings (company,
                bank, Send Via, team). Leave blank to stay on a personal account.
              </p>
            </div>
          ) : null}

          {activeTab === "company" && hasBusinessGstin ? (
            <>
      <CollapsibleSection
        {...sectionProps("identity")}
        className="profile-hero"
        title="Business identity"
        hint={profile.businessName.trim() || "Business name, logos & document accent color"}
      >
        <div className="flex-row-wrap">
          <div className="logo-preview-lg">
            {profile.logo ? <img src={publicAssetUrl(profile.logo)} alt="Logo" /> : <span>🏢</span>}
          </div>
          <div className="min-w-240">
            <label className="label" htmlFor="businessName">
              Business Name
            </label>
            <input
              id="businessName"
              className="business-name-input"
              value={profile.businessName}
              disabled={!canEdit}
              onChange={(e) => setProfile({ ...profile, businessName: e.target.value })}
              placeholder="Your Business Name"
            />
            <p className="section-note">
              Compact logo is used as the icon/mark (nav). Large logo (wordmark with company name) is preferred on
              document Live Preview / PDF when selected.
            </p>
            <div className="profile-logo-slots">
              <div className="profile-logo-slot">
                <span className="label">Logo (icon / mark)</span>
                {canEdit ? (
                  <div className="btn-row">
                    <label className="btn btn-secondary btn-sm">
                      Upload mark
                      <input
                        type="file"
                        accept="image/*"
                        hidden
                        onChange={(e) => handleLogoUpload(e, "logo")}
                      />
                    </label>
                    {profile.logo ? (
                      <button
                        type="button"
                        className="btn btn-destructive btn-sm"
                        onClick={() => setProfile({ ...profile, logo: null })}
                      >
                        Remove
                      </button>
                    ) : null}
                  </div>
                ) : null}
              </div>
              <div className="profile-logo-slot">
                <span className="label">Large logo (letterhead)</span>
                <div className="logo-preview-wide">
                  {profile.logoLarge ? (
                    <img src={publicAssetUrl(profile.logoLarge)} alt="Large logo" />
                  ) : (
                    <span className="section-note" style={{ margin: 0 }}>
                      Optional wordmark
                    </span>
                  )}
                </div>
                {canEdit ? (
                  <div className="btn-row">
                    <label className="btn btn-secondary btn-sm">
                      Upload large logo
                      <input
                        type="file"
                        accept="image/*"
                        hidden
                        onChange={(e) => handleLogoUpload(e, "logoLarge")}
                      />
                    </label>
                    {profile.logoLarge ? (
                      <button
                        type="button"
                        className="btn btn-destructive btn-sm"
                        onClick={() => setProfile({ ...profile, logoLarge: null })}
                      >
                        Remove
                      </button>
                    ) : null}
                  </div>
                ) : null}
              </div>
            </div>
            <div className="profile-accent-field" style={{ marginTop: 16 }}>
              <label className="label" id="letterheadLogoModeLabel">
                Letterhead logo on documents
              </label>
              <div
                className="profile-segmented"
                role="group"
                aria-labelledby="letterheadLogoModeLabel"
              >
                {(
                  [
                    { id: "mark", label: "Logo (mark)" },
                    { id: "large", label: "Large logo" },
                  ] as Array<{ id: LetterheadLogoMode; label: string }>
                ).map((opt) => {
                  const active = normalizeLetterheadLogoMode(profile.letterheadLogoMode) === opt.id;
                  return (
                    <button
                      key={opt.id}
                      type="button"
                      className={active ? "is-active" : undefined}
                      aria-pressed={active}
                      disabled={!canEdit}
                      onClick={() => setProfile({ ...profile, letterheadLogoMode: opt.id })}
                    >
                      {opt.label}
                    </button>
                  );
                })}
              </div>
              <p className="section-note">
                Large logo uses the wordmark when uploaded (hides duplicate business name on the sheet); otherwise
                falls back to the mark. Admins can also set this per profile under Admin → Business Profiles →
                Branding.
              </p>
            </div>
            <div className="profile-accent-field" style={{ marginTop: 16 }}>
              <label className="label" htmlFor="documentAccentColor">
                Document accent color
              </label>
              <div className="flex-row-wrap" style={{ alignItems: "center", gap: 10 }}>
                <input
                  id="documentAccentColor"
                  type="color"
                  value={normalizeDocumentAccentColor(profile.documentAccentColor)}
                  disabled={!canEdit}
                  onChange={(e) =>
                    setProfile({
                      ...profile,
                      documentAccentColor: normalizeDocumentAccentColor(e.target.value),
                    })
                  }
                  aria-label="Document accent color"
                  style={{
                    width: 48,
                    height: 36,
                    padding: 2,
                    borderRadius: 8,
                    border: "1px solid var(--border-hair)",
                    background: "transparent",
                    cursor: canEdit ? "pointer" : "default",
                  }}
                />
                <input
                  className="mono"
                  value={normalizeDocumentAccentColor(profile.documentAccentColor)}
                  disabled={!canEdit}
                  onChange={(e) =>
                    setProfile({
                      ...profile,
                      documentAccentColor: e.target.value,
                    })
                  }
                  onBlur={() =>
                    setProfile((p) => ({
                      ...p,
                      documentAccentColor: normalizeDocumentAccentColor(p.documentAccentColor),
                    }))
                  }
                  placeholder="#0f3d3e"
                  style={{ maxWidth: 120 }}
                  aria-label="Document accent color hex"
                />
                <span
                  aria-hidden
                  style={{
                    display: "inline-block",
                    width: 72,
                    height: 8,
                    borderRadius: 4,
                    background: normalizeDocumentAccentColor(profile.documentAccentColor),
                  }}
                />
              </div>
              <p className="section-note">
                Used on generated PDFs (quotations, site surveys, orders, etc.) and Corporate HTML
                email. Owner and Admin can change this.
              </p>
            </div>
          </div>
        </div>
      </CollapsibleSection>

      <CollapsibleSection
        {...sectionProps("address")}
        title="Registered address & contact"
        hint="Address, GSTIN, PAN, state, pincode, phone & email"
      >
        <div className="field-row2">
          <label className="field">
            <span className="label">Address line 1</span>
            <input
              value={profile.addressLine1 ?? ""}
              disabled={!canEdit}
              onChange={(e) => setProfile({ ...profile, addressLine1: e.target.value })}
            />
          </label>
          <label className="field">
            <span className="label">Address line 2</span>
            <input
              value={profile.addressLine2 ?? ""}
              disabled={!canEdit}
              onChange={(e) => setProfile({ ...profile, addressLine2: e.target.value })}
            />
          </label>
        </div>
        <div className="field-row2">
          <label className="field">
            <span className="label">GSTIN</span>
            <input
              value={profile.gstin ?? ""}
              disabled={!canEdit}
              onChange={(e) => setProfile({ ...profile, gstin: e.target.value })}
            />
          </label>
          <label className="field">
            <span className="label">PAN</span>
            <input
              value={profile.pan ?? ""}
              disabled={!canEdit}
              onChange={(e) => setProfile({ ...profile, pan: e.target.value })}
            />
          </label>
        </div>
        <div className="field-row2">
          <label className="field">
            <span className="label">State</span>
            <select
              value={profile.state ?? ""}
              disabled={!canEdit}
              onChange={(e) => {
                const state = e.target.value;
                const code = INDIAN_STATES.find(([n]) => n === state)?.[1] ?? "";
                setProfile({ ...profile, state, stateCode: code });
              }}
            >
              <option value="">Select state</option>
              {INDIAN_STATES.map(([name, code]) => (
                <option key={code} value={name}>
                  {name}
                </option>
              ))}
            </select>
          </label>
          <label className="field">
            <span className="label">State code</span>
            <input value={profile.stateCode ?? ""} readOnly />
          </label>
        </div>
        <div className="field-row2">
          <label className="field">
            <span className="label">Pincode</span>
            <input
              value={profile.pincode ?? ""}
              disabled={!canEdit}
              inputMode="numeric"
              maxLength={12}
              placeholder="560061"
              onChange={(e) => setProfile({ ...profile, pincode: e.target.value })}
            />
          </label>
        </div>
        <div className="field-row2">
          <label className="field">
            <span className="label">Phone</span>
            <input
              value={profile.phone ?? ""}
              disabled={!canEdit}
              onChange={(e) => setProfile({ ...profile, phone: e.target.value })}
            />
          </label>
          <label className="field">
            <span className="label">Email</span>
            <input
              type="email"
              value={profile.email ?? ""}
              disabled={!canEdit}
              onChange={(e) => setProfile({ ...profile, email: e.target.value })}
            />
          </label>
        </div>
      </CollapsibleSection>

      <CollapsibleSection
        {...sectionProps("bank")}
        title="Bank details"
        hint="Bank, branch, account, IFSC and UPI printed on quotations and invoices"
      >
        <div className="field-row2">
          <label className="field">
            <span className="label">Bank name</span>
            <input
              value={profile.bankName ?? ""}
              disabled={!canEdit}
              onChange={(e) => setProfile({ ...profile, bankName: e.target.value })}
            />
          </label>
          <label className="field">
            <span className="label">Branch</span>
            <input
              value={profile.bankBranch ?? ""}
              disabled={!canEdit}
              onChange={(e) => setProfile({ ...profile, bankBranch: e.target.value })}
            />
          </label>
        </div>
        <div className="field-row2">
          <label className="field">
            <span className="label">Account number</span>
            <input
              value={profile.bankAccount ?? ""}
              disabled={!canEdit}
              onChange={(e) => setProfile({ ...profile, bankAccount: e.target.value })}
            />
          </label>
          <label className="field">
            <span className="label">IFSC</span>
            <input
              value={profile.bankIfsc ?? ""}
              disabled={!canEdit}
              onChange={(e) => setProfile({ ...profile, bankIfsc: e.target.value })}
            />
          </label>
        </div>
        <label className="field">
          <span className="label">UPI ID</span>
          <input
            value={profile.bankUpi ?? ""}
            disabled={!canEdit}
            onChange={(e) => setProfile({ ...profile, bankUpi: e.target.value })}
          />
        </label>
      </CollapsibleSection>

      <CollapsibleSection
        {...sectionProps("terms")}
        title="Default document terms"
        hint="Used on invoices, orders and other non-quotation documents"
      >
        <label className="field">
          <span className="label">Terms (shown on documents)</span>
          <textarea
            rows={5}
            value={profile.terms ?? ""}
            disabled={!canEdit}
            onChange={(e) => setProfile({ ...profile, terms: e.target.value })}
          />
        </label>
        <p className="section-note">
          Quotation terms stay on the Quotations tab, per For (Installation, AMC, Sales…). Existing
          saved terms are kept as-is.
        </p>
      </CollapsibleSection>
            </>
          ) : null}

          {activeTab === "brand" ? (
            <>
      <CollapsibleSection
        {...sectionProps("appearance")}
        title="Appearance"
        hint="Light or Dark on this device — available on every screen"
      >
        <AppearanceSettingsPanel />
      </CollapsibleSection>
      {hasBusinessGstin ? (
      <>
      <CollapsibleSection
        {...sectionProps("theme")}
        title="Theme preset"
        hint="Default Light / Dark for everyone on this Business Profile"
        badge={selectedThemeKey ? "Override" : "Org default"}
        badgeTone={selectedThemeKey ? "accent" : "default"}
      >
        <p className="section-note">
          Default follows the organization theme set in Admin. A selection here overrides that theme
          for this Business Profile only (takes precedence for every user on this branch). Staff can
          still switch Light or Dark for themselves from any screen.
        </p>
        <label className="field">
          <span className="label">Active theme for this profile</span>
          <select
            value={selectedThemeKey}
            disabled={!canEdit}
            onChange={(e) => setThemePreset(e.target.value || null)}
          >
            <option value="">Organization default (Admin)</option>
            <optgroup label="Built-in presets">
              {themePresets.map((p) => (
                <option key={p.name} value={p.name}>
                  {p.name}
                </option>
              ))}
            </optgroup>
            {orgThemes.length ? (
              <optgroup label="Saved organization themes">
                {orgThemes.map((t) => (
                  <option key={t.key} value={t.key}>
                    {t.name}
                    {t.isActive ? " (Admin active)" : ""}
                  </option>
                ))}
              </optgroup>
            ) : null}
          </select>
        </label>
        <div className="admin-theme-presets" style={{ marginTop: 12 }}>
          <button
            type="button"
            className="admin-theme-swatch"
            disabled={!canEdit}
            style={{
              background: "linear-gradient(135deg, var(--bg-1) 0%, var(--bg-2) 55%, var(--accent) 100%)",
              borderColor: selectedThemeKey === "" ? "var(--accent)" : "var(--border-hair)",
              outline: selectedThemeKey === "" ? "2px solid var(--accent)" : undefined,
            }}
            onClick={() => setThemePreset(null)}
          >
            <span style={{ color: "#fff", textShadow: "0 1px 2px rgba(0,0,0,.5)" }}>
              Org default
            </span>
          </button>
          {themePresets.map((p) => {
            const tokens = p.tokens as ThemeTokens;
            const active = selectedThemeKey === p.name;
            return (
              <button
                key={p.name}
                type="button"
                className="admin-theme-swatch"
                disabled={!canEdit}
                style={{
                  background: `linear-gradient(135deg, ${tokens.bg1} 0%, ${tokens.bg2} 55%, ${tokens.accent} 100%)`,
                  borderColor: tokens.accent,
                  outline: active ? `2px solid ${tokens.accent}` : undefined,
                }}
                onClick={() => setThemePreset(p.name)}
              >
                <span style={{ color: "#fff", textShadow: "0 1px 2px rgba(0,0,0,.5)" }}>{p.name}</span>
              </button>
            );
          })}
        </div>
        <p className="section-note" style={{ marginTop: 10 }}>
          {selectedThemeKey
            ? `Override active — this profile uses “${
                orgThemes.find((t) => t.key === selectedThemeKey)?.name || selectedThemeKey
              }”.`
            : "Using Admin organization theme (no profile override)."}{" "}
          Save to apply for all staff on this Business Profile.
        </p>
      </CollapsibleSection>

      <CollapsibleSection
        {...sectionProps("clock")}
        title="Status bar date & time"
        hint="Footer clock next to Powered by"
        badge={normalizeClockDisplaySettings(profile.clockDisplay).visible ? "Visible" : "Hidden"}
      >
        <ClockDisplaySettingsPanel
          value={normalizeClockDisplaySettings(profile.clockDisplay)}
          disabled={!canEdit}
          poweredByText={config?.poweredBy?.text}
          onChange={(clockDisplay) => {
            if (!canEdit) return;
            setProfile((p) => ({ ...p, clockDisplay }));
          }}
        />
      </CollapsibleSection>

      <CollapsibleSection
        {...sectionProps("flash")}
        title="On-screen messages"
        hint="How long error and success banners stay visible"
      >
        <FlashDisplaySettingsPanel
          value={normalizeFlashDisplaySettings(profile.flashDisplay)}
          disabled={!canEdit}
          onChange={(flashDisplay) => {
            if (!canEdit) return;
            setProfile((p) => ({ ...p, flashDisplay }));
          }}
        />
      </CollapsibleSection>

      <CollapsibleSection
        {...sectionProps("pageWidth")}
        title="Page width"
        hint="Use more of the screen on every page"
        badge={pageWidthLabel(normalizePageLayoutSettings(profile.pageLayout).widthPct)}
      >
        <PageLayoutSettingsPanel
          value={normalizePageLayoutSettings(profile.pageLayout)}
          disabled={!canEdit}
          onChange={(pageLayout) => {
            if (!canEdit) return;
            setProfile((p) => ({ ...p, pageLayout }));
          }}
        />
      </CollapsibleSection>

      <CollapsibleSection
        {...sectionProps("navLauncher")}
        title="Navigation launcher"
        hint="How the minimized menu floats over the page"
        badge={
          NAV_LAUNCHER_OPTIONS.find((o) => o.id === normalizeNavLauncherSettings(profile.navLauncher).style)?.label
        }
      >
        <NavLauncherSettingsPanel
          value={normalizeNavLauncherSettings(profile.navLauncher)}
          logoUrl={profile.logo}
          companyName={profile.businessName}
          disabled={!canEdit}
          onChange={(navLauncher) => {
            if (!canEdit) return;
            setProfile((p) => ({ ...p, navLauncher }));
          }}
        />
      </CollapsibleSection>

      <CollapsibleSection
        {...sectionProps("homeHeroCard")}
        title="Home hero card"
        hint="Signed-in operator & workspace details shown on the right of the Home hero"
        badge={(() => {
          const cfg = normalizeHomeHeroCardSettings(profile.homeHeroCard);
          if (!cfg.visible) return "Hidden";
          return `${countEnabledHeroFields(cfg)}/${HOME_HERO_CARD_FIELDS.length} fields`;
        })()}
      >
        <HomeHeroCardSettingsPanel
          value={normalizeHomeHeroCardSettings(profile.homeHeroCard)}
          businessName={profile.businessName}
          gstin={profile.gstin}
          disabled={!canEdit}
          onChange={(homeHeroCard) => {
            if (!canEdit) return;
            setProfile((p) => ({ ...p, homeHeroCard }));
          }}
        />
      </CollapsibleSection>
      </>
      ) : null}
            </>
          ) : null}

          {activeTab === "tools" ? (
      <div className="panel">
        <div className="profile-tools-head">
          <h3 className="panel-title">My Tools on Home</h3>
          {hasBusinessGstin ? <MyToolsOnPremActions /> : null}
        </div>
        <p className="section-note">
          Every tool this organization is licensed for is listed here — including ERP suites and modules.
          Only your selections appear on Home / Launchpad after login (free tools too: add them in the Tool
          Market; no payment needed). Click a tool to select it; double-click to open it. SaaS and On-Premise
          chips on each tool show which licences you hold. The Tool Market always shows the full catalog
          {hasBusinessGstin
            ? ". Justxsystems admins assign commercial licenses in Admin → Access Fabric."
            : "."}
        </p>
        <HomeToolPicker
          selectedIds={profile.homeToolIds ?? []}
          platformTools={platformTools}
          personalOnly={!hasBusinessGstin}
          isLicensed={isEntitled}
          onOpenTool={openTool}
          onChange={(ids) => {
            if (!canEdit) return;
            setProfile({ ...profile, homeToolIds: ids });
          }}
          disabled={!canEdit}
        />
      </div>
          ) : null}

          {activeTab === "team" && canManageTeam ? <TeamMembersPanel /> : null}

          {activeTab === "send" && hasBusinessGstin ? (
            <>
      <CollapsibleSection
        {...sectionProps("sendDefaults")}
        title="Send Via defaults"
        hint="WhatsApp numbers, email templates & email webhook"
      >
        <SendViaDefaultsPanel
          profile={profile}
          canEdit={canEdit}
          send={send}
          onPatchSend={patchSend}
          onEmailWebhookUrl={(url) => setProfile((p) => ({ ...p, emailWebhookUrl: url }))}
        />
      </CollapsibleSection>
      <CollapsibleSection
        {...sectionProps("followUp")}
        title="Quotation follow-up reminder email"
        hint="Daily email to Prepared By when the follow-up date is today"
        badge={send.followUpReminder.enabled ? "On" : "Off"}
        badgeTone={send.followUpReminder.enabled ? "accent" : "default"}
      >
        <FollowUpReminderPanel
          canEdit={canEdit}
          value={send.followUpReminder}
          emailWebhookUrl={profile.emailWebhookUrl}
          onChange={(followUpReminder) => patchSend({ ...send, followUpReminder })}
        />
      </CollapsibleSection>
            </>
          ) : null}

          {activeTab === "delivery" && hasBusinessGstin ? (
      <Suspense fallback={<div className="panel"><p className="section-note">Loading delivery settings…</p></div>}>
        <DownloadFolderPanel
          canEdit={canEdit}
          downloadFolder={profile.downloadFolder}
          conflictPolicy={profile.downloadFolderConflictPolicy ?? "overwrite"}
          artifactDestination={profile.artifactDestination ?? "auto"}
          artifactWebhookUrl={profile.artifactWebhookUrl}
          artifactWebhookSecretConfigured={profile.artifactWebhookSecretConfigured}
          onFolderChange={(path) => setProfile((p) => ({ ...p, downloadFolder: path || null }))}
          onPolicyChange={(policy) =>
            setProfile((p) => ({ ...p, downloadFolderConflictPolicy: policy }))
          }
          onDestinationChange={(d) => setProfile((p) => ({ ...p, artifactDestination: d }))}
          onWebhookUrlChange={(url) =>
            setProfile((p) => ({ ...p, artifactWebhookUrl: url || null }))
          }
          onWebhookSecretChange={(secret) => setWebhookSecretDraft(secret)}
        />
      </Suspense>
          ) : null}

          {activeTab === "quotations" && hasBusinessGstin ? (
            <>
              <CollapsibleSection
                {...sectionProps("previewPdf")}
                title="Preview & PDF"
                hint="Choose which identity details print on quotation preview and PDF"
                badge={
                  normalizeShowGstinOnQuotation(profile.showGstinOnQuotation) ? "GSTIN shown" : "GSTIN hidden"
                }
                badgeTone={
                  normalizeShowGstinOnQuotation(profile.showGstinOnQuotation) ? "default" : "accent"
                }
              >
                <label className="field toggle-row toggle-inline" htmlFor="showGstinOnQuotation">
                  <input
                    id="showGstinOnQuotation"
                    type="checkbox"
                    checked={normalizeShowGstinOnQuotation(profile.showGstinOnQuotation)}
                    disabled={!canEdit}
                    onChange={(e) =>
                      setProfile({ ...profile, showGstinOnQuotation: e.target.checked })
                    }
                  />
                  <span className="toggle-hint">Show GSTIN on quotation preview and PDF</span>
                </label>
                <p className="section-note">
                  Turn this off to omit GSTIN from the letterhead and customer details on the quotation
                  preview and exported PDF. The GSTIN stored on this Business Profile stays the same.
                </p>
              </CollapsibleSection>

              <CollapsibleSection
                {...sectionProps("quoteNumbering")}
                title="Quotation numbering"
                hint="Per Business Profile. Other profiles keep their current format until they opt in."
                badge={
                  normalizeQuoteNumbering(profile.quoteNumbering, profile.businessName).format === "structured"
                    ? "structured"
                    : "current"
                }
                badgeTone={
                  normalizeQuoteNumbering(profile.quoteNumbering, profile.businessName).format === "structured"
                    ? "accent"
                    : "default"
                }
              >
                {(() => {
                  const numbering = {
                    format:
                      profile.quoteNumbering?.format === "structured" ? "structured" : "legacy",
                    companyCode: String(profile.quoteNumbering?.companyCode ?? "")
                      .toUpperCase()
                      .replace(/[^A-Z0-9]/g, "")
                      .slice(0, 3),
                    productCode: String(profile.quoteNumbering?.productCode ?? "QT")
                      .toUpperCase()
                      .replace(/[^A-Z0-9]/g, "")
                      .slice(0, 3),
                  } as const;
                  const companyCode =
                    numbering.companyCode || companyCodeFromBusinessName(profile.businessName);
                  const preview =
                    numbering.format === "structured"
                      ? previewStructuredQuoteNo({
                          settings: {
                            format: "structured",
                            companyCode,
                            productCode: numbering.productCode || "QT",
                          },
                          businessName: profile.businessName,
                          client: { code: "CLI" },
                          categoryCode: "UPS",
                          dateIso: new Date().toISOString().slice(0, 10),
                          seq: 1,
                        })
                      : `${companyCode}-UPS/RPR-${new Date().toISOString().slice(0, 7).replace("-", "/")}-0001`;
                  return (
                    <>
                      <label className="field" htmlFor="quoteNumberingFormat">
                        <span className="label">Number format</span>
                        <select
                          id="quoteNumberingFormat"
                          value={numbering.format}
                          disabled={!canEdit}
                          onChange={(e) =>
                            setProfile({
                              ...profile,
                              quoteNumbering: {
                                ...numbering,
                                format: e.target.value === "structured" ? "structured" : "legacy",
                              },
                            })
                          }
                        >
                          <option value="legacy">Current (COMPANY-CATEGORY/FOR-YYYY/MM-0001)</option>
                          <option value="structured">
                            Structured (COMPANY-PRODUCT-CLIENT-CATEGORY-YYYY/MM-0001)
                          </option>
                        </select>
                      </label>
                      <div className="field-row2" style={{ marginTop: 12 }}>
                        <label className="field" htmlFor="quoteCompanyCode">
                          <span className="label">Owner company code</span>
                          <input
                            id="quoteCompanyCode"
                            value={numbering.companyCode}
                            disabled={!canEdit || numbering.format !== "structured"}
                            maxLength={3}
                            placeholder={companyCodeFromBusinessName(profile.businessName)}
                            onChange={(e) =>
                              setProfile({
                                ...profile,
                                quoteNumbering: {
                                  ...numbering,
                                  companyCode: e.target.value.toUpperCase().replace(/[^A-Z0-9]/g, "").slice(0, 3),
                                },
                              })
                            }
                          />
                        </label>
                        <label className="field" htmlFor="quoteProductCode">
                          <span className="label">Product / document code</span>
                          <input
                            id="quoteProductCode"
                            value={numbering.productCode}
                            disabled={!canEdit || numbering.format !== "structured"}
                            maxLength={3}
                            placeholder="QT"
                            onChange={(e) =>
                              setProfile({
                                ...profile,
                                quoteNumbering: {
                                  ...numbering,
                                  productCode: e.target.value.toUpperCase().replace(/[^A-Z0-9]/g, "").slice(0, 3),
                                },
                              })
                            }
                          />
                        </label>
                      </div>
                      <p className="section-note">
                        Structured numbers look like <span className="mono">{preview}</span>
                        {" "}
                        — 3-character company code, 2- or 3-character product code (QT / INV / PO / SO),
                        3-character client code from the quotation, 3-character category code, then the
                        month and a 4-digit sequence that restarts each month. Existing saved quotations
                        keep their original numbers until you convert them in Composer to the active format.
                      </p>
                    </>
                  );
                })()}
              </CollapsibleSection>

              <CollapsibleSection
                {...sectionProps("fonts")}
                title="Font settings"
                hint="Family, size, weight & text tone for quotation preview and PDF"
              >
                <div className="field-row2">
                  <label className="field" htmlFor="documentFontFamily">
                    <span className="label">Document font family</span>
                    <select
                      id="documentFontFamily"
                      value={profile.documentFontFamily || ""}
                      disabled={!canEdit}
                      onChange={(e) => setProfile({ ...profile, documentFontFamily: e.target.value })}
                    >
                      <option value="">Default (system)</option>
                      <option value="Segoe UI">Segoe UI</option>
                      <option value="Calibri">Calibri</option>
                      <option value="Georgia">Georgia</option>
                      <option value="Garamond">Garamond</option>
                      <option value="Trebuchet MS">Trebuchet MS</option>
                      <option value="Arial">Arial</option>
                    </select>
                  </label>
                  <label className="field" htmlFor="documentFontSize">
                    <span className="label">Font size (px)</span>
                    <select
                      id="documentFontSize"
                      value={String(profile.documentFontSize || 12)}
                      disabled={!canEdit}
                      onChange={(e) =>
                        setProfile({ ...profile, documentFontSize: Number(e.target.value) || 12 })
                      }
                    >
                      {[10, 11, 12, 13, 14].map((n) => (
                        <option key={n} value={n}>
                          {n}px
                        </option>
                      ))}
                    </select>
                  </label>
                  <label className="field" htmlFor="documentFontWeight">
                    <span className="label">Font weight</span>
                    <select
                      id="documentFontWeight"
                      value={String(profile.documentFontWeight || 400)}
                      disabled={!canEdit}
                      onChange={(e) =>
                        setProfile({ ...profile, documentFontWeight: Number(e.target.value) || 400 })
                      }
                    >
                      <option value={400}>Regular (400)</option>
                      <option value={500}>Medium (500)</option>
                      <option value={600}>Semibold (600)</option>
                      <option value={700}>Bold (700)</option>
                    </select>
                  </label>
                </div>
                <label className="field" htmlFor="documentTextTone" style={{ marginTop: 12, maxWidth: 260 }}>
                  <span className="label">Document text tone</span>
                  <select
                    id="documentTextTone"
                    value={normalizeDocumentTextTone(profile.documentTextTone)}
                    disabled={!canEdit}
                    onChange={(e) =>
                      setProfile({
                        ...profile,
                        documentTextTone: normalizeDocumentTextTone(e.target.value),
                      })
                    }
                  >
                    <option value="standard">Standard (soft gray)</option>
                    <option value="dark">Dark (high contrast black)</option>
                  </select>
                </label>
                <p className="section-note">
                  Font choices and text tone apply to Quotation live preview and exported PDFs. Choose
                  Dark if gray details are hard to read.
                </p>
              </CollapsibleSection>

              <CollapsibleSection
                {...sectionProps("footer")}
                title="Quotation footer & sender contact"
                hint="Sign-off layout and the Prepared by employee's name, mobile & email"
                badge={
                  DOCUMENT_FOOTER_TEMPLATE_OPTIONS.find(
                    (o) => o.id === normalizeDocumentFooter(profile.documentFooter).template,
                  )?.label
                }
                badgeTone={
                  normalizeDocumentFooter(profile.documentFooter).template === "classic"
                    ? "default"
                    : "accent"
                }
              >
                <DocumentFooterPanel
                  value={profile.documentFooter}
                  disabled={!canEdit}
                  onChange={(documentFooter) => {
                    if (!canEdit) return;
                    setProfile((p) => ({ ...p, documentFooter }));
                  }}
                  company={{
                    name: profile.businessName,
                    phone: profile.phone ?? "",
                    email: profile.email ?? "",
                    accentColor: normalizeDocumentAccentColor(profile.documentAccentColor),
                    textTone: normalizeDocumentTextTone(profile.documentTextTone),
                  }}
                  sender={{
                    name: (user?.name ?? "").trim(),
                    phone: (user?.phone ?? "").trim(),
                    email: (user?.email ?? "").trim(),
                  }}
                />
              </CollapsibleSection>

              <CollapsibleSection
                {...sectionProps("signature")}
                title="Authorized signature"
                hint="Signature image printed on quotation PDFs above the sign-off block"
              >
                <label className="field">
                  <span className="label">Authorized signature image URL</span>
                  <input
                    value={profile.authorizedSignatureUrl ?? ""}
                    disabled={!canEdit}
                    placeholder="https://… or /uploads/…"
                    onChange={(e) =>
                      setProfile({ ...profile, authorizedSignatureUrl: e.target.value.trim() || null })
                    }
                  />
                </label>
              </CollapsibleSection>

              <CollapsibleSection
                title="Categories & For types"
                hint="Add / update / hide / remove · same catalog as IMS Settings → Sales & Billing"
                badge={quoteTaxonomyCustom ? "customised" : undefined}
                badgeTone="accent"
                open={openSections.quoteTaxonomy ?? true}
                onOpenChange={(open) => setOpenSections((s) => ({ ...s, quoteTaxonomy: open }))}
              >
                <QuoteTaxonomyEditor
                  value={profile.quoteTaxonomy ?? defaultQuoteTaxonomy()}
                  disabled={!canEdit}
                  hint="Add, rename, hide, or remove Category and Quotation For options. Quotation V1 uses searchable dropdowns from this catalog (Domain, Hosting, Email, Server Setup, Networking, Social Media, and Digital Marketing stay independent categories)."
                  onChange={(quoteTaxonomy) =>
                    setProfile({ ...profile, quoteTaxonomy: normalizeQuoteTaxonomy(quoteTaxonomy) })
                  }
                />
              </CollapsibleSection>

              <CollapsibleSection
                {...sectionProps("quoteTerms")}
                title="Quotation terms & notes"
                hint={'Per "For" (Installation, AMC, Repair, Sales…)'}
                badge={quoteTermsCustomCount ? `${quoteTermsCustomCount} customised` : undefined}
                badgeTone="accent"
              >
                <QuoteTermsPanel
                  value={profile.quoteTerms ?? {}}
                  disabled={!canEdit}
                  onChange={(quoteTerms) => setProfile({ ...profile, quoteTerms })}
                />
              </CollapsibleSection>
            </>
          ) : null}

        </div>

        {canEdit ? (
          <div className="profile-save-bar">
            <button type="button" className="btn btn-primary" onClick={handleSave} disabled={saving}>
              {saving ? "Saving…" : hasBusinessGstin ? "Save Business Profile" : "Save profile"}
            </button>
          </div>
        ) : null}
      </div>
    </div>
  );
}

export default function ProfilePage() {
  return (
    <Suspense fallback={<div className="page"><p className="muted">Loading profile…</p></div>}>
      <ProfilePageInner />
    </Suspense>
  );
}
