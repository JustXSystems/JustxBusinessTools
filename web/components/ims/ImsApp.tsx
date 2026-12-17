"use client";

import "./ims-app.css";

import { Component, Suspense, useCallback, useEffect, useMemo, useRef, useState, type CSSProperties, type ErrorInfo, type FocusEvent, type ReactNode } from "react";
import {
  AppShell,
  Avatar,
  BosRoot,
  Brand,
  Button,
  CommandPalette,
  cx,
  Dialog,
  EmptyState,
  Footnote,
  IconButton,
  Input,
  NavBrand,
  SearchInput,
  Skeleton,
  ThemeToggle,
  TimePill,
  Topbar,
  useBosTheme,
  useCommandHotkey,
  type BosCommand,
} from "@/components/bos";
import { useOptionalPlatformConfig, usePageLayoutSettings, useToolIconConfig, useToolName, useToolTagline } from "@/components/config/ConfigProvider";
import { workspaceContentWidthPct } from "@/lib/page-layout";
import { PoweredByFooter } from "@/components/layout/PoweredByFooter";
import { getToolDefinition } from "@/config/tools.config";
import { isImageIcon, resolveIconAssetUrl, resolveToolIconSize, resolveToolIconSource } from "@/lib/tool-icons";
import { isOnPremDeployment } from "@/lib/deployment-mode";
import { publicAssetUrl, withBasePath } from "@/lib/base-path";
import { errorText, ims, ImsApiError, type ImsModuleKey, type ImsNotification, type ImsSearchResult, type ImsSession, type ImsSettings } from "@/lib/ims/api";
import { isAssistantPage } from "@/lib/ims/assistant";
import { applyIntentToSearchParams, intentFromOpenField, intentFromUrlQuery } from "@/lib/ims/deep-link";
import { initialsOf, timeAgo } from "@/lib/ims/format";
import { rememberModule } from "@/lib/ims/recent";
import { PageAskAi } from "./AskAi";
import { ErrorBlock, ImsAppProvider, LoadingBlock, type ImsAppContextValue, type ImsAppMode } from "./core";
import { getErpProduct, imsModulesForProduct } from "@/lib/erp-products";
import { isChunkLoadError, MODULE_KEYS, moduleDef, visibleModules } from "./modules";

export const IMS_LOGO = "/icons/IMS/justx-invoice-icon.svg";
const NAV_COLLAPSE_KEY = "ims.nav.collapsed";

export type ImsAppProps = {
  mode: ImsAppMode;
  onSignOut?: () => void;
  /** ERP launchpad product id — scopes nav modules for modular SKUs (CRM, BOM, …). */
  productId?: string;
};

function readNavCollapsed(): boolean {
  try {
    return typeof window !== "undefined" && window.localStorage.getItem(NAV_COLLAPSE_KEY) === "1";
  } catch {
    return false;
  }
}

function writeNavCollapsed(collapsed: boolean) {
  try {
    window.localStorage.setItem(NAV_COLLAPSE_KEY, collapsed ? "1" : "0");
  } catch {
    /* ignore quota / private mode */
  }
}

/** Reveal the IMS topbar at scroll-top or while the pointer / focus is in the top hotzone / bar. */
function useAutohideTopbar() {
  const [atTop, setAtTop] = useState(true);
  const [hover, setHover] = useState(false);
  const [focused, setFocused] = useState(false);

  useEffect(() => {
    const sync = () => setAtTop(window.scrollY <= 8);
    sync();
    window.addEventListener("scroll", sync, { passive: true });
    return () => window.removeEventListener("scroll", sync);
  }, []);

  return {
    atTop,
    revealed: atTop || hover || focused,
    onEnter: () => setHover(true),
    onLeave: () => setHover(false),
    onFocusCapture: () => setFocused(true),
    onBlurCapture: (e: FocusEvent<HTMLDivElement>) => {
      if (!e.currentTarget.contains(e.relatedTarget as Node | null)) setFocused(false);
    },
  };
}

type NavState = { module: ImsModuleKey; intent: { module: ImsModuleKey; value: string } | null; seq: number };

/** `?m=receivables&open=<id>` or `?m=bomDc&intent=return:<id>` — shareable deep links. */
function navFromUrl(): NavState {
  const base: NavState = { module: "dashboard", intent: null, seq: 0 };
  if (typeof window === "undefined") return base;
  const q = new URLSearchParams(window.location.search);
  const m = q.get("m");
  if (!m || !MODULE_KEYS.has(m)) return base;
  const value = intentFromUrlQuery(q.get("open"), q.get("intent"));
  return { module: m as ImsModuleKey, intent: value ? { module: m as ImsModuleKey, value } : null, seq: 0 };
}

function writeUrl(module: ImsModuleKey, intent: string | null = null) {
  const url = new URL(window.location.href);
  if (module === "dashboard") url.searchParams.delete("m");
  else url.searchParams.set("m", module);
  applyIntentToSearchParams(url.searchParams, intent);
  if (url.href !== window.location.href) window.history.replaceState(window.history.state, "", url.href);
}

/** Full-screen app URL (`/ims`), keeping the current module / deep-link intent. */
function standaloneHref(module: ImsModuleKey, intent: string | null): string {
  const params = new URLSearchParams();
  if (module !== "dashboard") params.set("m", module);
  applyIntentToSearchParams(params, intent);
  const qs = params.toString();
  return withBasePath(qs ? `/ims?${qs}` : "/ims");
}

function openFullscreen(module: ImsModuleKey, intent: string | null) {
  window.open(standaloneHref(module, intent), "_blank", "noopener");
}

const NOTE_DOT: Record<ImsNotification["tone"], string> = { coral: "var(--bos-coral)", amber: "var(--bos-amber)", blue: "var(--bos-blue)", emerald: "var(--bos-emerald)" };

function NotificationsDialog({ open, onClose, notes, onOpen }: { open: boolean; onClose: () => void; notes: ImsNotification[]; onOpen: (n: ImsNotification) => void }) {
  return (
    <Dialog open={open} onClose={onClose} title="Notifications" description="Stock alerts, approvals and dues that need you." icon={{ tone: "blue", name: "bell" }}>
      {notes.length ? (
        <div className="ims-notes">
          {notes.map((n) => (
            <button key={n.id} type="button" className="ims-note" onClick={() => onOpen(n)}>
              <span className="ims-note-dot" style={{ background: NOTE_DOT[n.tone] }} aria-hidden="true" />
              <span>
                <div className="ims-note-title">{n.title}</div>
                <div className="ims-note-body">{n.body}</div>
              </span>
              <span className="ims-note-at">{n.at ? timeAgo(n.at) : ""}</span>
            </button>
          ))}
        </div>
      ) : (
        <EmptyState glyph="✓" title="You're all caught up">
          No low stock, pending approvals or overdue dues right now.
        </EmptyState>
      )}
    </Dialog>
  );
}

function SearchDialog({ open, onClose, onPick }: { open: boolean; onClose: () => void; onPick: (r: ImsSearchResult) => void }) {
  const [q, setQ] = useState("");
  const [results, setResults] = useState<ImsSearchResult[] | null>(null);
  const inputRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    const term = q.trim();
    if (term.length < 2) return;
    let alive = true;
    const t = setTimeout(() => {
      ims
        .search(term)
        .then((r) => alive && setResults(r.results))
        .catch(() => alive && setResults([]));
    }, 220);
    return () => {
      alive = false;
      clearTimeout(t);
    };
  }, [q]);

  const close = () => {
    setQ("");
    setResults(null);
    onClose();
  };
  const KIND: Record<ImsSearchResult["kind"], string> = {
    item: "📦",
    party: "👤",
    enquiry: "📩",
    quotation: "📋",
    invoice: "🧾",
    po: "🛒",
    bill: "📤",
    bom: "☰",
    bom_package: "⧉",
    bom_dc: "◫",
    bom_dc_return: "↺",
    opportunity: "🎯",
    contact: "👤",
  };
  const shown = q.trim().length >= 2 ? results : null;

  return (
    <Dialog open={open} onClose={close} title="Search IMS" description="Items, parties, CRM contacts & deals, enquiries, quotations, invoices, POs, bills and BOMs." initialFocus={inputRef}>
      <Input ref={inputRef} placeholder="Type at least 2 characters…" value={q} onChange={(e) => setQ(e.target.value)} aria-label="Search" />
      <div className="ims-pick" style={{ marginTop: 12 }}>
        {shown === null ? null : shown.length ? (
          shown.map((r) => (
            <button
              key={`${r.kind}:${r.id}`}
              type="button"
              className="ims-pick-row"
              onClick={() => {
                onPick(r);
                close();
              }}
            >
              <span className="ims-cell-stack">
                <span className="ims-strong">
                  {KIND[r.kind]} {r.title}
                </span>
                <small>{r.sub}</small>
              </span>
              <span className="ims-faint">{moduleDef(r.module)?.label}</span>
            </button>
          ))
        ) : (
          <p className="ims-faint">No matches for “{q.trim()}”.</p>
        )}
      </div>
    </Dialog>
  );
}

const MOBILE_NAV: ReadonlyArray<{ key: ImsModuleKey; label: string }> = [
  { key: "dashboard", label: "Home" },
  { key: "stockin", label: "Stock In" },
  { key: "stockout", label: "Stock Out" },
  { key: "stock", label: "Stock" },
  { key: "more", label: "More" },
];

type BoundaryState = { error: Error | null; stack: string | null; moduleKey: string };

/**
 * Must sit *outside* the keyed module remount. If the boundary shares the
 * module's `key`, it unmounts with the screen and cannot catch effect-cleanup
 * errors (React 19: non-function `useEffect` return → "i is not a function").
 */
class ModuleBoundary extends Component<{ moduleKey: string; children: ReactNode }, BoundaryState> {
  state: BoundaryState = { error: null, stack: null, moduleKey: this.props.moduleKey };

  static getDerivedStateFromError(error: Error) {
    return { error };
  }

  static getDerivedStateFromProps(props: { moduleKey: string }, state: BoundaryState) {
    if (state.moduleKey !== props.moduleKey) return { error: null, stack: null, moduleKey: props.moduleKey };
    return null;
  }

  componentDidCatch(error: Error, info: ErrorInfo) {
    const stack = info.componentStack ?? null;
    console.error(`[IMS ${this.props.moduleKey}]`, error, stack);
    this.setState({ stack });
  }

  render() {
    if (this.state.error) {
      const chunkErr = isChunkLoadError(this.state.error);
      const detail = chunkErr
        ? "A newer version of IMS was deployed or your connection dropped. Click Retry to reload the page."
        : this.state.stack
          ? `${errorText(this.state.error)}\n\n${this.state.stack.trim()}`
          : this.state.error;
      return (
        <ErrorBlock
          error={detail}
          onRetry={() => {
            if (chunkErr && typeof window !== "undefined") {
              window.location.reload();
              return;
            }
            this.setState({ error: null, stack: null });
          }}
        />
      );
    }
    return this.props.children;
  }
}

function MobileNav({ available, active, onSelect }: { available: ReadonlySet<ImsModuleKey>; active: ImsModuleKey; onSelect: (key: ImsModuleKey) => void }) {
  const items = MOBILE_NAV.filter((n) => available.has(n.key));
  if (items.length < 2) return null;
  return (
    <nav className="ims-mnav" aria-label="IMS quick navigation">
      {items.map((n) => (
        <button key={n.key} type="button" className={`ims-mnav-btn${n.key === active ? " is-active" : ""}`} aria-current={n.key === active ? "page" : undefined} onClick={() => onSelect(n.key)}>
          <span className="ims-mnav-ic" aria-hidden="true">
            {moduleDef(n.key)?.icon}
          </span>
          <span className="ims-mnav-label">{n.label}</span>
        </button>
      ))}
    </nav>
  );
}

function Shell({
  session: initial,
  mode,
  onSignOut,
  productId = "imsdealer",
}: {
  session: ImsSession;
  mode: ImsAppMode;
  onSignOut?: () => void;
  productId?: string;
}) {
  const { theme, setTheme, toggleTheme } = useBosTheme();
  const erpProduct = getErpProduct(productId);
  const toolId = productId;
  const iconCfg = useToolIconConfig(toolId);
  const fallbackIcon = erpProduct?.icon && erpProduct.icon.startsWith("/") ? erpProduct.icon : IMS_LOGO;
  const resolvedIcon = resolveToolIconSource(iconCfg, fallbackIcon, { theme, size: "md" });
  const logoSrc = isImageIcon(resolvedIcon) ? resolveIconAssetUrl(resolvedIcon) : publicAssetUrl(fallbackIcon);
  const productName = useToolName(toolId, erpProduct?.name ?? "Justxsystems Inventory Management System");
  const productTagline = useToolTagline(toolId, erpProduct?.desc ?? getToolDefinition("imsdealer")?.desc);
  useEffect(() => {
    if (mode === "standalone") document.title = productName;
  }, [mode, productName]);
  const productModuleFilter = useMemo(() => imsModulesForProduct(productId), [productId]);
  const defaultModule = (erpProduct?.runtime.kind === "ims" && erpProduct.runtime.defaultModule
    ? erpProduct.runtime.defaultModule
    : "dashboard") as ImsModuleKey;
  const [session, setSession] = useState(initial);
  const [nav, setNav] = useState<NavState>(() => {
    const fromUrl = navFromUrl();
    if (fromUrl.module && fromUrl.module !== "dashboard") return fromUrl;
    if (productId !== "imsdealer" && defaultModule !== "dashboard") {
      return { ...fromUrl, module: defaultModule };
    }
    return fromUrl;
  });
  const [version, setVersion] = useState(0);
  const [paletteOpen, setPaletteOpen] = useState(false);
  const [searchOpen, setSearchOpen] = useState(false);
  const [notesOpen, setNotesOpen] = useState(false);
  const [askOpen, setAskOpen] = useState(false);
  const [notes, setNotes] = useState<ImsNotification[]>([]);
  const [notesTick, setNotesTick] = useState(0);
  const [navCollapsed, setNavCollapsed] = useState(false);

  useEffect(() => {
    const id = requestAnimationFrame(() => setNavCollapsed(readNavCollapsed()));
    return () => cancelAnimationFrame(id);
  }, []);

  useCommandHotkey(() => setPaletteOpen(true));

  const setCollapsed = useCallback((collapsed: boolean) => {
    setNavCollapsed(collapsed);
    writeNavCollapsed(collapsed);
  }, []);

  const modules = useMemo(() => visibleModules(session, productModuleFilter), [session, productModuleFilter]);
  const currentOrUndef = modules.find((x) => x.key === nav.module) ?? modules.find((x) => x.key === defaultModule) ?? modules[0];
  // Always-on modules normally guarantee a screen; modular SKUs can still leave an empty set when profile ceiling denies everything.
  const current = currentOrUndef ?? moduleDef("helpdesk") ?? moduleDef("dashboard")!;
  const moduleKeys = useMemo(() => new Set(modules.map((x) => x.key)), [modules]);
  const perms = useMemo(() => new Set(session.access.perms), [session.access.perms]);

  useEffect(() => {
    const intentValue = nav.intent?.module === current.key ? nav.intent.value : null;
    writeUrl(current.key, intentValue);
    rememberModule(current.key);
  }, [current.key, nav.intent]);

  useEffect(() => {
    let alive = true;
    ims
      .notifications()
      .then((r) => alive && setNotes(r.notifications))
      .catch(() => undefined);
    return () => {
      alive = false;
    };
  }, [version, notesTick]);

  const invalidate = useCallback(() => setVersion((v) => v + 1), []);

  const navigate = useCallback((module: ImsModuleKey, intent?: string) => {
    const nextIntent = intent ? { module, value: intent } : null;
    setNav((n) => ({
      module,
      intent: nextIntent,
      // Bump seq on deep-links and when re-selecting the active module (e.g. sidebar
      // click while inside a DC workspace) so the screen remounts / returns to list.
      seq: intent || n.module === module ? n.seq + 1 : n.seq,
    }));
    writeUrl(module, intent ?? null);
    setAskOpen(false);
    window.scrollTo({ top: 0, behavior: "smooth" });
  }, []);

  const settingsTabs =
    erpProduct && productId !== "imsdealer" ? erpProduct.runtime.settingsTabs : null;

  const ctx = useMemo<ImsAppContextValue>(
    () => ({
      session,
      mode,
      productId,
      settingsTabs,
      can: (perm) => perms.has(perm),
      version,
      invalidate,
      navigate,
      takeIntent: (module) => (nav.intent?.module === module ? nav.intent.value : null),
      navSeq: nav.seq,
      active: current.key,
      notifications: notes,
      refreshNotifications: () => setNotesTick((t) => t + 1),
      setSettings: (settings: ImsSettings) => setSession((s) => ({ ...s, settings })),
      openPalette: () => setPaletteOpen(true),
    }),
    [session, mode, productId, settingsTabs, perms, version, invalidate, navigate, nav, current.key, notes],
  );

  const askPage = isAssistantPage(current.key) ? current.key : null;
  const navBadges = useMemo(() => {
    const m = new Map<ImsModuleKey, { count: number; tone: "coral" | "amber"; label: string }>();
    for (const n of notes) {
      const prev = m.get(n.module);
      const count = (prev?.count ?? 0) + 1;
      m.set(n.module, { count, tone: prev?.tone === "coral" || n.tone === "coral" ? "coral" : "amber", label: `${count} alert${count === 1 ? "" : "s"}` });
    }
    return m;
  }, [notes]);
  const go = (module: ImsModuleKey, intent?: string) => () => navigate(module, intent);
  const can = (p: Parameters<ImsAppContextValue["can"]>[0]) => perms.has(p);
  const commands: BosCommand[] = [
    ...(can("items") ? [{ id: "q-item", section: "Quick actions", label: "Add a new item", icon: "＋", keywords: "product sku create", onSelect: go("items", "new") }] : []),
    ...(can("stockIn") ? [{ id: "q-in", section: "Quick actions", label: "Stock in (receive goods)", icon: "⬇", keywords: "grn inward", onSelect: go("stockin") }] : []),
    ...(can("stockOut") ? [{ id: "q-out", section: "Quick actions", label: "Stock out (issue goods)", icon: "⬆", keywords: "dispatch outward", onSelect: go("stockout") }] : []),
    ...(can("sales") ? [{ id: "q-inv", section: "Quick actions", label: "Create GST invoice", icon: "🧾", keywords: "bill sale", onSelect: go("sales", "new") }] : []),
    ...(can("enquiries") || can("quotations") || can("sales") ? [{ id: "q-enq", section: "Quick actions", label: "Log new enquiry", icon: "📩", keywords: "enquiry lead prospect intake", onSelect: go("enquiries", "new") }] : []),
    ...(can("po") ? [{ id: "q-po", section: "Quick actions", label: "Create purchase order", icon: "🛒", keywords: "po buy", onSelect: go("purchase", "new") }] : []),
    ...(can("receivables") ? [{ id: "q-pay", section: "Quick actions", label: "Receive a payment", icon: "💰", keywords: "collection receipt", onSelect: go("receivables", "pay") }] : []),
    ...(can("bom") && modules.some((x) => x.key === "bomDc")
      ? [
          { id: "q-dc", section: "Quick actions", label: "New delivery challan", icon: "◫", keywords: "dc bom delivery challan", onSelect: go("bomDc", "new") },
          { id: "q-rtn", section: "Quick actions", label: "New material return", icon: "↺", keywords: "rtn return unused stock dc", onSelect: go("bomDc", "new-return") },
          { id: "q-rtns", section: "Quick actions", label: "All material returns", icon: "↺", keywords: "rtn list zig-rtn returns", onSelect: go("bomDc", "returns") },
        ]
      : []),
    ...(modules.some((x) => x.key === "scanner") ? [{ id: "q-scan", section: "Quick actions", label: "Scan stock (QR / barcode)", icon: "⌗", onSelect: go("scanner") }] : []),
    { id: "q-search", section: "Quick actions", label: "Search items, parties & documents", icon: "⌕", keywords: "find lookup", onSelect: () => setSearchOpen(true) },
    ...(askPage ? [{ id: "q-ask", section: "Quick actions", label: `Ask AI about ${current.label}`, icon: "✦", keywords: "assistant question gemini help", onSelect: () => setAskOpen(true) }] : []),
    ...modules.map((x) => ({ id: `m-${x.key}`, section: x.section, label: x.label, icon: x.icon, keywords: `${x.desc} ${x.keywords ?? ""}`, onSelect: go(x.key) })),
    { id: "theme", section: "Preferences", label: `Switch to ${theme === "dark" ? "light" : "dark"} mode`, icon: "◐", onSelect: toggleTheme },
    mode === "tool"
      ? {
          id: "fullscreen",
          section: "Quick actions",
          label: "Open IMS as a full-screen app",
          icon: "⤢",
          keywords: "standalone fullscreen expand",
          onSelect: () => openFullscreen(current.key, nav.intent?.module === current.key ? nav.intent.value : null),
        }
      : {
          id: "jbt",
          section: "Preferences",
          label: isOnPremDeployment() ? "Open Suite Home" : "Open Justxsystems Business Tools",
          icon: "⤺",
          onSelect: () => window.location.assign(withBasePath("/")),
        },
    {
      id: "nav-collapse",
      section: "Preferences",
      label: navCollapsed ? "Expand left navigation" : "Collapse left navigation",
      icon: navCollapsed ? ">>" : "<<",
      keywords: "sidebar collapse expand space",
      onSelect: () => setCollapsed(!navCollapsed),
    },
    ...(onSignOut ? [{ id: "signout", section: "Preferences", label: "Sign out", icon: "⎋", onSelect: onSignOut }] : []),
  ];

  const actorName = session.actor.name ?? session.actor.email ?? "You";
  const businessName = session.settings.businessName || session.brand?.name || "Your business";
  /** Customer logo only for the nav mark (+ documents). Topbar stays Justxsystems product branding. */
  const companyLogoSrc = session.brand?.logoUrl ? publicAssetUrl(session.brand.logoUrl) : undefined;
  const topbar = useAutohideTopbar();
  const Module = current.component;
  const openIntent = nav.intent?.module === current.key ? nav.intent.value : null;

  return (
    <ImsAppProvider value={ctx}>
      <div className="ims-app">
        <div
          className="ims-topbar-hotzone"
          aria-hidden="true"
          style={{ pointerEvents: topbar.revealed ? "none" : "auto" }}
          onMouseEnter={topbar.onEnter}
        />
        <div
          className={cx("ims-topbar-slot", topbar.atTop && "is-at-top", topbar.revealed && "is-revealed")}
          onMouseEnter={topbar.onEnter}
          onMouseLeave={topbar.onLeave}
          onFocusCapture={topbar.onFocusCapture}
          onBlurCapture={topbar.onBlurCapture}
        >
          <Topbar sticky="desktop">
            <Brand logoSrc={logoSrc} logoSize={resolveToolIconSize(28, iconCfg, "sm")} name={productName} sub={productTagline} />
            <div className="bos-topbar-actions">
              <SearchInput
                readOnly
                placeholder="Search items, parties, invoices…"
                aria-label="Search IMS"
                shortcut="⌘K"
                onClick={() => setSearchOpen(true)}
                onKeyDown={(e) => {
                  if (e.key === "Enter" || e.key === " ") setSearchOpen(true);
                }}
              />
              {askPage ? (
                <Button size="sm" variant="secondary" icon="sparkle" className="ims-ask-btn" onClick={() => setAskOpen(true)} aria-label={`Ask AI about ${current.label}`}>
                  <span className="ims-topbar-label">Ask AI</span>
                </Button>
              ) : null}
              <ThemeToggle theme={theme} onChange={setTheme} />
              <span className="ims-bell">
                <IconButton icon="bell" aria-label={`Notifications${notes.length ? ` (${notes.length})` : ""}`} onClick={() => setNotesOpen(true)} />
                {notes.length ? <span className="ims-bell-dot">{notes.length > 9 ? "9+" : notes.length}</span> : null}
              </span>
              <span className="ims-role-pill" title="Your IMS role">
                {session.access.roleLabel}
              </span>
              {mode === "tool" ? (
                <Button
                  size="sm"
                  variant="ghost"
                  onClick={() => openFullscreen(current.key, openIntent)}
                  title="Open IMS as a full-screen app"
                  aria-label="Full screen"
                >
                  <span className="ims-topbar-label">Full screen</span> ↗
                </Button>
              ) : onSignOut ? (
                <Button size="sm" variant="ghost" icon="login" onClick={onSignOut} aria-label="Sign out">
                  <span className="ims-topbar-label">Sign out</span>
                </Button>
              ) : null}
              <Avatar size="md" tone="var(--bos-blue)">
                <span title={actorName}>{initialsOf(actorName)}</span>
              </Avatar>
            </div>
          </Topbar>
        </div>

        <div className="bos-wrap ims-wrap" style={{ paddingTop: 20 }}>
          <AppShell
            brand={<NavBrand name={businessName} logoSrc={companyLogoSrc} mark="I" />}
            items={modules.map((x) => ({ key: x.key, label: x.label, icon: x.icon, section: x.section, badge: navBadges.get(x.key) }))}
            active={current.key}
            onSelect={(k) => navigate(k)}
            onSearch={() => setPaletteOpen(true)}
            searchLabel="Jump to… ⌘K"
            footer={<TimePill />}
            collapsible
            collapseToOrb
            collapsed={navCollapsed}
            onCollapsedChange={setCollapsed}
            orbBrandName={businessName}
            orbLogoUrl={companyLogoSrc}
            orbStorageKey="ims.nav-orb.pos"
            mobileNav={false}
            aria-label="IMS modules"
          >
            <ModuleBoundary moduleKey={current.key}>
              <div key={`${current.key}:${nav.seq}`} className="bos-fade-in">
                <Suspense fallback={<LoadingBlock />}>
                  <Module />
                </Suspense>
              </div>
            </ModuleBoundary>
          </AppShell>

          <div className="ims-foot">
            <Footnote>
              {productName} · part of{" "}
              <a href={withBasePath("/")} target={mode === "tool" ? undefined : "_blank"} rel="noopener noreferrer">
                Justxsystems Business Tools
              </a>{" "}
              · © 2026 Justxsystems. All Rights Reserved.
            </Footnote>
          </div>
        </div>

        {/* Tool + standalone: curated floating dock (AppShell mobileNav is off for IMS). */}
        <MobileNav available={moduleKeys} active={current.key} onSelect={(k) => navigate(k)} />
        {mode === "standalone" ? <PoweredByFooter variant="bar" /> : null}
        <CommandPalette open={paletteOpen} onClose={() => setPaletteOpen(false)} commands={commands} placeholder="Type a command or module…" />
        {askPage ? <PageAskAi key={askPage} page={askPage} open={askOpen} onClose={() => setAskOpen(false)} /> : null}
        <SearchDialog
          open={searchOpen}
          onClose={() => setSearchOpen(false)}
          onPick={(r) => navigate(r.module, intentFromOpenField(r.open))}
        />
        <NotificationsDialog
          open={notesOpen}
          onClose={() => setNotesOpen(false)}
          notes={notes}
          onOpen={(n) => {
            setNotesOpen(false);
            navigate(n.module, n.open ? intentFromOpenField(n.open) : undefined);
          }}
        />
      </div>
    </ImsAppProvider>
  );
}

function SessionGate({
  mode,
  onSignOut,
  productId,
}: {
  mode: ImsAppMode;
  onSignOut?: () => void;
  productId?: string;
}) {
  const [state, setState] = useState<{ session: ImsSession | null; error: unknown }>({ session: null, error: null });
  const [attempt, setAttempt] = useState(0);
  const label = getErpProduct(productId ?? "imsdealer")?.shortName ?? "Inventory Management System";

  useEffect(() => {
    let alive = true;
    ims
      .session()
      .then((session) => alive && setState({ session, error: null }))
      .catch((error) => alive && setState({ session: null, error }));
    return () => {
      alive = false;
    };
  }, [attempt]);

  if (state.session) return <Shell session={state.session} mode={mode} onSignOut={onSignOut} productId={productId} />;
  return (
    <div className="bos-wrap" style={{ paddingTop: 32, paddingBottom: 32 }}>
      {state.error ? (
        state.error instanceof ImsApiError && state.error.status === 401 ? (
          <ErrorBlock error={new ImsApiError(401, "Your session has expired — please sign in again.", "UNAUTHENTICATED")} />
        ) : (
          <ErrorBlock error={state.error} onRetry={() => setAttempt((a) => a + 1)} />
        )
      ) : (
        <div aria-busy="true" aria-label={`Loading ${label}`} className="bos-stack" style={{ "--bos-gap": "14px" } as CSSProperties}>
          <Skeleton width="38%" height={14} />
          <Skeleton height={44} />
          <Skeleton height={220} />
        </div>
      )}
    </div>
  );
}

/** Matches the horizontal padding of the JBT `.page-shell` the tool renders in. */
const HOST_GUTTER = { "--bos-bleed": "20px" } as CSSProperties;

/** Survives module switches; surfaces componentStack so prod "i is not a function" is diagnosable. */
class ShellBoundary extends Component<{ children: ReactNode }, { error: Error | null; stack: string | null }> {
  state: { error: Error | null; stack: string | null } = { error: null, stack: null };

  static getDerivedStateFromError(error: Error) {
    return { error };
  }

  componentDidCatch(error: Error, info: ErrorInfo) {
    const stack = info.componentStack ?? null;
    console.error("[IMS shell]", error, stack);
    this.setState({ stack });
  }

  render() {
    if (this.state.error) {
      const chunkErr = isChunkLoadError(this.state.error);
      const detail = chunkErr
        ? "A newer version of IMS was deployed or your connection dropped. Click Retry to reload the page."
        : this.state.stack
          ? `${errorText(this.state.error)}\n\n${this.state.stack.trim()}`
          : this.state.error;
      return (
        <div className="bos-wrap" style={{ paddingTop: 32, paddingBottom: 32 }}>
          <ErrorBlock
            error={detail}
            onRetry={() => {
              if (chunkErr && typeof window !== "undefined") {
                window.location.reload();
                return;
              }
              this.setState({ error: null, stack: null });
            }}
          />
        </div>
      );
    }
    return this.props.children;
  }
}

/**
 * Justxsystems IMS — Dealer (or a modular ERP product shell). Soft BOS skin;
 * follows the host's light / dark scheme.
 */
export function ImsApp({ mode, onSignOut, productId = "imsdealer" }: ImsAppProps) {
  const { config } = useOptionalPlatformConfig() ?? { config: null };
  const widthKey = productId === "imsdealer" ? "imsdealer" : productId;
  const baseWidthPct =
    config?.toolContentWidths?.[widthKey] ??
    config?.toolContentWidths?.imsdealer ??
    config?.imsLayout?.contentWidthPct ??
    90;
  // Settings → Layout slider (the Business Profile's page width): hands the workspace the remaining margin.
  const { widthPct: marginPct } = usePageLayoutSettings();
  const widthPct = workspaceContentWidthPct(baseWidthPct, marginPct);
  const rootStyle = {
    ...(mode === "tool" ? HOST_GUTTER : null),
    "--ims-content-width": `${widthPct}%`,
    "--bos-width-pct": marginPct,
  } as CSSProperties;

  return (
    <BosRoot
      skin="ims"
      canvas
      className={`${mode === "tool" ? "bos-bleed" : "ims-standalone"}${marginPct > 0 ? " bos-wide" : ""}`}
      style={rootStyle}
    >
      <ShellBoundary>
        <SessionGate mode={mode} onSignOut={onSignOut} productId={productId} />
      </ShellBoundary>
    </BosRoot>
  );
}
