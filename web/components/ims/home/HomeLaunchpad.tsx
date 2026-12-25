"use client";

import { useMemo, useState } from "react";
import { FilterChip } from "@/components/bos";
import { CollectionBody } from "@/components/common/CollectionDetailsTable";
import { useIsDetailsView } from "@/components/common/CollectionViewContext";
import { CollectionViewSurface, HOME_VIEW_FIELDS, LAUNCHPAD_DETAILS_COLUMNS } from "@/components/common/CollectionViewSurface";
import type { ImsModuleKey } from "@/lib/ims/api";
import { FAV_KEY, RECENT_KEY, useStoredList } from "@/lib/ims/recent";
import type { ImsModuleDef, ImsSection } from "../modules";
import { filterModules } from "./home-layout";

const SECTION_ORDER: ReadonlyArray<ImsSection> = [
  "Inventory",
  "Purchasing",
  "Bill of Materials",
  "Customer Relationship Management",
  "Sales & Finance",
  "Operations",
  "Insights",
  "Auditing",
  "System",
];

const SECTION_TONE: Record<ImsSection, string> = {
  Inventory: "emerald",
  Purchasing: "blue",
  "Bill of Materials": "lavender",
  "Customer Relationship Management": "blue",
  "Sales & Finance": "cyan",
  Operations: "amber",
  Insights: "lavender",
  Auditing: "rose",
  System: "slate",
};

function LaunchTile({
  def,
  badge,
  pinned,
  onOpen,
  onTogglePin,
}: {
  def: ImsModuleDef;
  badge?: number;
  pinned: boolean;
  onOpen: () => void;
  onTogglePin: () => void;
}) {
  const details = useIsDetailsView();
  if (details) {
    return (
      <tr>
        <td>
          <button type="button" className="cv-namecell" onClick={onOpen} title={def.desc}>
            <span className="ims-lp-ic" aria-hidden="true">
              {def.icon}
            </span>
            <strong>{def.label}</strong>
          </button>
        </td>
        <td className="cv-cell-muted">{def.section}</td>
        <td className="cv-cell-muted">{def.desc}</td>
        <td>
          <button
            type="button"
            className="ims-lp-pin"
            onClick={onTogglePin}
            aria-pressed={pinned}
            aria-label={pinned ? `Unpin ${def.label}` : `Pin ${def.label}`}
          >
            {pinned ? "★" : "☆"}
          </button>
        </td>
      </tr>
    );
  }
  return (
    <div className={`ims-lp-tile${pinned ? " is-pinned" : ""}`} data-tone={SECTION_TONE[def.section]}>
      <button type="button" className="ims-lp-open" onClick={onOpen} title={def.desc}>
        <span className="ims-lp-ic" aria-hidden="true">
          {def.icon}
        </span>
        <span className="ims-lp-text">
          <span className="ims-lp-title">{def.label}</span>
          <span className="ims-lp-desc">{def.desc}</span>
        </span>
        {badge ? <span className="ims-lp-badge">{badge > 99 ? "99+" : badge}</span> : null}
      </button>
      <button
        type="button"
        className="ims-lp-pin"
        onClick={onTogglePin}
        aria-pressed={pinned}
        aria-label={pinned ? `Unpin ${def.label}` : `Pin ${def.label}`}
        title={pinned ? "Unpin from home" : "Pin to home"}
      >
        {pinned ? "★" : "☆"}
      </button>
    </div>
  );
}

/**
 * Every workspace the caller can open: pinned (shared with More actions favourites), recently used,
 * then all modules grouped by section — searchable and filterable by section so a long nav stays easy to scan.
 */
export function HomeLaunchpad({
  modules,
  badges,
  onOpen,
}: {
  modules: ReadonlyArray<ImsModuleDef>;
  badges: ReadonlyMap<string, number>;
  onOpen: (key: ImsModuleKey) => void;
}) {
  const [favs, setFavs] = useStoredList(FAV_KEY);
  const [recent] = useStoredList(RECENT_KEY);
  const [query, setQuery] = useState("");
  const [section, setSection] = useState<ImsSection | "all">("all");

  const launchable = useMemo(() => modules.filter((m) => m.key !== "dashboard" && m.key !== "more"), [modules]);
  const byKey = useMemo(() => new Map(launchable.map((m) => [m.key as string, m])), [launchable]);
  const sections = useMemo(() => SECTION_ORDER.filter((s) => launchable.some((m) => m.section === s)), [launchable]);
  const pinned = favs.map((k) => byKey.get(k)).filter((m): m is ImsModuleDef => Boolean(m));
  const recentDefs = recent
    .filter((k) => !favs.includes(k))
    .map((k) => byKey.get(k))
    .filter((m): m is ImsModuleDef => Boolean(m))
    .slice(0, 6);
  const searching = query.trim().length > 0 || section !== "all";
  const results = filterModules(launchable, query, section);

  const togglePin = (key: string) => setFavs(favs.includes(key) ? favs.filter((k) => k !== key) : [...favs, key]);
  const tile = (def: ImsModuleDef) => (
    <LaunchTile
      key={def.key}
      def={def}
      badge={badges.get(def.key)}
      pinned={favs.includes(def.key)}
      onOpen={() => onOpen(def.key)}
      onTogglePin={() => togglePin(def.key)}
    />
  );

  return (
    <section className="ims-lp" aria-labelledby="ims-lp-title">
      <div className="ims-lp-head">
        <div>
          <h2 id="ims-lp-title" className="ims-home-h2">
            Launchpad
          </h2>
          <p className="ims-home-sub">{launchable.length} workspaces · pin the ones you use most with ☆</p>
        </div>
        <label className="ims-lp-search">
          <span aria-hidden="true">⌕</span>
          <input
            type="search"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder="Find a workspace…"
            aria-label="Find a workspace"
            onKeyDown={(e) => {
              if (e.key === "Enter" && results[0]) onOpen(results[0].key);
              if (e.key === "Escape") setQuery("");
            }}
          />
        </label>
      </div>

      <div className="ims-lp-chips" role="group" aria-label="Filter by section">
        <FilterChip active={section === "all"} onClick={() => setSection("all")}>
          All
        </FilterChip>
        {sections.map((s) => (
          <FilterChip key={s} active={section === s} onClick={() => setSection(section === s ? "all" : s)}>
            {s}
          </FilterChip>
        ))}
      </div>

      <CollectionViewSurface screen="ims-launchpad" defaultView="medium" fields={HOME_VIEW_FIELDS}>
      {searching ? (
        results.length ? (
          <CollectionBody
            className="ims-lp-grid"
            columns={LAUNCHPAD_DETAILS_COLUMNS}
            items={results}
            itemKey={(m) => m.key}
            sortValue={(m, key) => (key === "family" ? m.section : key === "blurb" ? m.desc : m.label)}
            renderItem={tile}
            caption="Workspace search"
          />
        ) : (
          <p className="ims-faint">No workspace matches “{query.trim()}”.</p>
        )
      ) : (
        <>
          {pinned.length ? (
            <div className="ims-lp-group">
              <div className="ims-lp-group-title">★ Pinned</div>
              <CollectionBody
                className="ims-lp-grid"
                columns={LAUNCHPAD_DETAILS_COLUMNS}
                items={pinned}
                itemKey={(m) => m.key}
                sortValue={(m, key) => (key === "family" ? m.section : key === "blurb" ? m.desc : m.label)}
                renderItem={tile}
                caption="Pinned workspaces"
              />
            </div>
          ) : null}
          {recentDefs.length ? (
            <div className="ims-lp-group">
              <div className="ims-lp-group-title">Recently used</div>
              <CollectionBody
                className="ims-lp-grid"
                columns={LAUNCHPAD_DETAILS_COLUMNS}
                items={recentDefs}
                itemKey={(m) => m.key}
                sortValue={(m, key) => (key === "family" ? m.section : key === "blurb" ? m.desc : m.label)}
                renderItem={tile}
                caption="Recent workspaces"
              />
            </div>
          ) : null}
          <div className="ims-lp-sections">
            {sections.map((s) => {
              const list = launchable.filter((m) => m.section === s);
              return (
                <div key={s} className="ims-lp-section" data-tone={SECTION_TONE[s]}>
                  <div className="ims-lp-section-head">
                    <span className="ims-lp-section-dot" aria-hidden="true" />
                    {s}
                    <span className="ims-lp-section-count">{list.length}</span>
                  </div>
                  <ul className="ims-lp-links">
                    {list.map((m) => {
                      const badge = badges.get(m.key);
                      const isPinned = favs.includes(m.key);
                      return (
                        <li key={m.key}>
                          <button type="button" className="ims-lp-link" onClick={() => onOpen(m.key)} title={m.desc}>
                            <span className="ims-lp-link-ic" aria-hidden="true">
                              {m.icon}
                            </span>
                            <span className="ims-lp-link-label">{m.label}</span>
                            {badge ? <span className="ims-lp-link-badge">{badge > 99 ? "99+" : badge}</span> : null}
                          </button>
                          <button
                            type="button"
                            className={`ims-lp-link-pin${isPinned ? " is-on" : ""}`}
                            onClick={() => togglePin(m.key)}
                            aria-pressed={isPinned}
                            aria-label={isPinned ? `Unpin ${m.label}` : `Pin ${m.label}`}
                          >
                            {isPinned ? "★" : "☆"}
                          </button>
                        </li>
                      );
                    })}
                  </ul>
                </div>
              );
            })}
          </div>
        </>
      )}
      </CollectionViewSurface>
    </section>
  );
}
