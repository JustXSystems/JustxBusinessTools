# Business Operating System Design System

Soft BOS light/dark is the **sole shipping theme** for all of JBT and every
tool. Source of truth in-repo: `web/styles/bos-pack.css` + `web/components/bos/`
(tokens, kit CSS, primitives). The old standalone HTML prototypes
(`Justxsystems_Core_Design_System.html`, `IMS_Distributor.html`) are **not**
shipped or tracked — use the live **Business Operating System Design** tool instead.

Quiet, macOS-adjacent calm: opaque surfaces, soft shadows (not glass),
low-saturation blue accents, IBM Plex, generous rounding. Pastels are
decorative only (never status or actions). Status uses blue / emerald /
amber / coral only.

The working application **Business Operating System** (`/tools/bos` and `/bos`) is
documented in [BOS_APP.md](BOS_APP.md). Live reference: **Business Operating System
Design** (`/tools/bosdesign`).

| Layer | Location | Purpose |
|------|----------|---------|
| Platform pack | `web/styles/bos-pack.css` + `variables.css` | Host chrome + shared `.btn`/`.panel`/nav/forms for every non-kit tool |
| Tokens | `web/components/bos/tokens.ts` | Kit colour, type, radius, spacing, motion (light + dark) |
| Styles | `web/components/bos/styles/bos.*.css` | Scoped kit CSS: `tokens` → `components` → `patterns` |
| Kit | `web/components/bos/` (`index.ts`) | Primitives, overlays, charts and page patterns |
| Pure logic | `web/lib/bos/` | Invoice math, month grid, chart geometry, theme resolution, clock |
| Module engine | `web/components/bos-design/modules/` | Declarative `ModuleSpec` → full module workspace |
| Reference tool | `web/components/bos-design/` | Design System, Launch & Login, HR, Invoice and Finance samples |

## Platform rule (entire JBT)

1. `applyThemeTokens()` always sets `data-pack="bos"` and maps surfaces to opaque soft BOS tokens.
2. Presets are only **Business Operating System (Light)** and **(Dark)**; legacy Electric/IMS names alias to these.
3. Kit tools always resolve to the soft BOS skin (`resolveBosSkin` → `"bos"`).
4. Primary actions are solid `--bos-blue-btn`; destructive is coral outline (not filled red).
5. Light/Dark is a **public** floating host switch on every screen, including on-prem and the offline fallback: compact sun/moon icons, labels on hover, drag to move. Chrome no longer repeats a second Light/Dark control. Resolution: stored user choice → Business Profile **Brand & UI** (`/profile?tab=brand`) / organization default → light.

## Kit isolation

1. Kit CSS only applies inside `<BosRoot>` (`class="bos" data-bos-theme="light|dark"`).
2. Every kit rule starts with `.bos`; tokens are `--bos-*`. `lib/bos/tokens-sync.test.ts` enforces scope + token sync.
3. The reference tool (`bosdesign`) is opt-in and sample-data only.

### Enabling the tool for an org

Admin → Tools → find **Business Operating System Design** → mark it available. It then appears under *Utilities* for that org (independent of saved home selections). The URL `/tools/bosdesign` always works for direct access.

## Adopting BOS in a screen or tool

```tsx
"use client";
import { BosRoot, Card, KpiCard, Button, useToast } from "@/components/bos";

export function MyToolScreen() {
  return (
    <BosRoot canvas>
      <Body />
    </BosRoot>
  );
}

function Body() {
  const toast = useToast(); // must be called under BosRoot
  return (
    <>
      <KpiCard label="Revenue" value="₹12.4L" delta="▲ 8%" deltaTone="up" />
      <Card>
        <Button onClick={() => toast.show({ title: "Saved", tone: "emerald" })}>Save</Button>
      </Card>
    </>
  );
}
```

Rules:

- Import only from `@/components/bos` (the public surface), never from `styles/` directly.
- Wrap the whole surface once in `BosRoot`. Use `canvas` for full pages; omit it when embedding inside an existing JBT layout.
- Theme: uncontrolled by default (persisted, seeded from the host `data-scheme`). Kit toggles write the same host scheme so JBT chrome and tools stay in sync. Pass `theme` + `onThemeChange` to control it.
- Overlays (`Dialog`, `CommandPalette`, toasts) portal into the BOS root so they keep the tokens. Use `contained` to keep a demo inside its frame.
- Keep business math in `web/lib/...` as pure functions with tests (see `web/lib/bos/invoice.ts`).
- Wrap new kit classes in `.bos …` and add tokens to both `tokens.ts` and `bos.tokens.css`; the sync test enforces this.

## Mobile & touch

Every kit component is responsive out of the box. There are two breakpoints, **≤900px** (tablet) and **≤560px** (phone), plus capability queries for touch screens.

| Pattern | Small-screen behaviour |
|---------|------------------------|
| `AppShell` sidebar | Becomes a horizontally scrolling pill strip; the active module is kept in view |
| `Grid` | Reflows to auto-fit; pass `min={140}` on KPI rows so they stay two-up on phones |
| `DataTable` | Keeps its columns and scrolls sideways (no crushed cells) |
| `Kanban` | One swipeable column at a time; a native **Move to…** picker replaces drag & drop on touch |
| `Dialog` | Bottom sheet with safe-area padding |
| Toasts / `CommandPalette` | Full-width at the top edge |
| `Segmented` | Scrolls instead of overflowing; the active option is kept in view |
| Forms | Single column; inputs are 16px on touch so iOS never zooms on focus |

Touch screens (`pointer: coarse`) also get larger hit areas. Devices without hover drop lift-on-hover effects, which otherwise stick after a tap, and get press feedback instead.

When embedding under a host header that is already sticky on phones (like the JBT app bar), use `<Topbar sticky="desktop">`. To run edge-to-edge on phones inside a padded host container, add `className="bos-bleed"` to `BosRoot` and set `--bos-bleed` to the host padding.

## Building a module declaratively

Business modules (HR, Finance, …) are described as data and rendered by `ModuleWorkspace`:

```tsx
import { ModuleWorkspace } from "@/components/bos-design/modules/ModuleWorkspace";
import { cell, type ModuleSpec } from "@/components/bos-design/modules/schema";

const MODULES: ModuleSpec[] = [
  {
    key: "sales",
    label: "Sales",
    icon: "📈",
    title: "Sales",
    sub: "Pipeline and orders",
    blocks: [
      { type: "kpis", items: [{ label: "Open deals", value: "42" }] },
      {
        type: "table",
        columns: [
          { key: "customer", header: "Customer" },
          { key: "status", header: "Status" },
        ],
        rows: [{ customer: cell.text("Acme"), status: cell.badge("WON", "emerald") }],
      },
      { type: "custom", id: "sales-toolbar" },
    ],
  },
];

<ModuleWorkspace
  modules={MODULES}
  brandName="Business Operating System"
  renderCustom={(id, api) => (id === "sales-toolbar" ? <MyToolbar onOpen={() => api.navigate("sales")} /> : null)}
/>;
```

Available blocks: `kpis`, `widgets`, `charts`, `table`, `approvals`, `balances`, `calendar`, `kanban`, `label`, `note`, `alert`, `chips`, `progress`, `cards`, `grid`, `actions`, `celebrations`, `custom`. Modules may declare `subtabs` with per-subtab blocks. See `data/finance.ts` and `data/hrm.ts` for complete examples.

## Reference tool map

| Workspace | Shows |
|-----------|-------|
| Design System | Brand, colour tokens (live hex per theme), type scale, buttons, forms, status, cards, tables, navigation, empty/loading, charts, kanban, calendar, dialog, toasts, command palette, token reference |
| Launch & Login | Splash → login (password / OTP) → home shell with profile, dashboard and module placeholders |
| HR Management | Overview, employee list → detail (approval flow, masked bank details), org chart, policies, leave, payroll and more |
| Invoice Creator | Live GST invoice form + paper preview + print (`body.bos-printing`) |
| Finance & Accounts | 14 modules: dashboard, accounting, invoices, receivables, payables, banking, GST, payroll, budgeting, audit, … |

Global: `⌘K` / `Ctrl+K` command palette, light/dark toggle.

## Verification

```bash
cd web
npx tsc --noEmit -p .
npx eslint components/bos components/bos-design lib/bos
npx vitest run lib/bos lib/dynamic-tools.test.ts
```
