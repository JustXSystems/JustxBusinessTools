# Justxsystems Business Tools (JBT)

Multi-tenant business tools for quotations, site surveys, and more — by **Justxsystems**.

| | |
|--|--|
| **Production** | https://justxsystems.com/jbt/ |
| **Stack** | Next.js (web) · Express (API) · MySQL 8 |
| **Repo** | https://github.com/JustXSystems/JustxBusinessTools |

## Documentation map

| Goal | Document |
|------|----------|
| **This file** | Overview + local development |
| **Roles & access** (Admin / Owner / Staff / Viewer) | [`docs/ROLES.md`](docs/ROLES.md) |
| **Product setup** (OAuth, env, clients) | [`docs/SETUP.md`](docs/SETUP.md) |
| **Production deploy** (VPS + GitHub Actions + PM2) | [`docs/DEPLOY.md`](docs/DEPLOY.md) |
| **Production support** (on-call, runbooks, triage) | [`docs/PRODUCTION_SUPPORT.md`](docs/PRODUCTION_SUPPORT.md) |
| **Sync Center** (Owner/Admin) | [`docs/SYNC_CENTER.md`](docs/SYNC_CENTER.md) |
| **Email Outbox** (Owner/Staff) | [`docs/EMAIL_OUTBOX.md`](docs/EMAIL_OUTBOX.md) |
| **Any-device email (M365 / Graph)** | [`docs/MICROSOFT_GRAPH_EMAIL.md`](docs/MICROSOFT_GRAPH_EMAIL.md) |
| **Env template** | [`.env.example`](.env.example) → `server/.env` |
| **Mobile (Capacitor)** | [`docs/MOBILE.md`](docs/MOBILE.md) |
| **UI/UX standard** (Business Operating System design system) | [`docs/BOS_DESIGN_SYSTEM.md`](docs/BOS_DESIGN_SYSTEM.md) |
| **Business Operating System app** (Finance, HR, Projects — `/tools/bos` + `/bos`) | [`docs/BOS_APP.md`](docs/BOS_APP.md) |
| **JustTestX BOS seed** (disposable 1-year prod QA tenant) | [`docs/JUSTTESTX_BOS_SEED.md`](docs/JUSTTESTX_BOS_SEED.md) |
| **JustTestX IMS seed** (disposable ≥2-year IMS Dealer QA tenant) | [`docs/JUSTTESTX_IMS_SEED.md`](docs/JUSTTESTX_IMS_SEED.md) |
| **Google Maps to Mappls** / GoogleMaps2Mappls (14-day trial, then ₹100/mo or ₹1000/yr) | [`docs/PINWAY.md`](docs/PINWAY.md) |
| Desktop UNC sync | [`desktop-sync-agent/README.md`](desktop-sync-agent/README.md) |

## Local development

```bash
cp .env.example server/.env
npm install
npm run db:up          # optional Docker MySQL
npm run db:setup       # schemas + seed
npm run dev
```

Open http://localhost:3000 (API on **4000** via proxy).

Do **not** set `WEB_BASE_PATH` / `NEXT_PUBLIC_BASE_PATH` for local root UI.

## Production (short)

1. One-time VPS + nginx + `server/.env` + MySQL — [`docs/DEPLOY.md`](docs/DEPLOY.md) Part 1  
2. Add GitHub secrets → push to `master` (or run **Deploy** workflow) — Part 2  
3. Google OAuth once — [`docs/SETUP.md`](docs/SETUP.md)

Ports: web **3002** · API **4002**. Port **3001** is reserved for Zigma.

## Layout

```
web/       Next.js UI
server/    Express API
shared/    @jbt/shared
mysql/     SQL schemas
scripts/   vps-deploy.sh
.github/   Deploy workflow
```
