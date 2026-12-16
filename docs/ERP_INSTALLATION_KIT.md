# Justxsystems ERP — Slim Online Installation Kit

The **Justxsystems ERP Installation Kit** provides a Chrome-style, slim (~12 KB), cross-platform, fully automated interactive setup experience for customers subscribed to **IMS Dealer ERP**, **BOS Enterprise**, or **Both (IMS + BOS Suite)**.

---

## 1. Architecture Overview

Instead of forcing customers to download multi-gigabyte archives, manually craft `.env` files, copy-paste Ed25519 keys, or run multi-step Docker commands, the installation kit uses a **two-stage slim online bootstrapper**:

```text
[1] Customer subscribes to IMS / BOS / Suite on JBT
        │
        ▼  (Auto-unlocks "ERP Automated Installation Kit" card on /subscription & /install-kit)
[2] Downloads Slim Kit (~12 KB ZIP) or runs 1-Line Terminal Command
        │  Contains: OS-native auto-start launcher + 24h SHA-256 bootstrap token
        ▼
[3] Launcher Auto-Starts on Target Machine
        ├─ Detects Node.js >= 18 (or auto-downloads portable Node.js LTS — zero admin rights!)
        ├─ Downloads `installer/engine.mjs` from JBT Online & verifies `X-Justx-SHA256`
        └─ Opens Futuristic Dark-Glass Interactive Wizard in browser (or `--headless` on SSH)
        ▼
[4] 8-Stage Automated Setup Pipeline (`installer/engine.mjs`)
        1. Exchanges bootstrap token -> Ed25519-signed Release Manifest (signature verified!)
        2. Runs System Preflight + Docker self-heal (detect availability/readiness/version; auto-install or upgrade to >= 24.0 with Compose V2; start daemon; re-verify before continuing)
        3. Downloads Deployment Bundle (`docker-compose.yml`, Caddy, Nginx, upgrade.sh) + SHA-256 verify
        4. Generates cryptographic secrets (`ONPREM_ENCRYPTION_KEY`, DB passwords, `APP_PRODUCT=auto`)
        5. Pulls container images (`docker compose pull`) with live SSE terminal logs
        6. Starts MySQL 8.4 + ERP API + ERP Web (`docker compose up -d`)
        7. Probes local health (`GET /api/health`) until ready
        8. Auto-activates JBT license (`POST /api/onprem/setup`), creates desktop shortcut & sends completion telemetry
        ▼
[5] Customer clicks "Launch ERP Application →" and starts working immediately!
```

---

## 2. Automatic Subscription Eligibility

Eligibility is evaluated live from `profile_tool_licenses` and `onprem_licenses`:

| Active Subscription | Auto-Unlocked Kit Edition | Behavior |
|---|---|---|
| **IMS (`imsdealer`)** | `IMS Dealer ERP` (`ims`) | Deploys standalone IMS with `APP_PRODUCT=auto` |
| **BOS (`bos`)** | `BOS Enterprise` (`bos`) | Deploys standalone BOS with `APP_PRODUCT=auto` |
| **Both (`imsdealer` + `bos`)** | `IMS + BOS Suite` (`suite`) | Deploys unified Suite (or lets owner pick IMS/BOS) |

When a customer clicks **Download Slim Kit** (or generates the 1-line command), JBT automatically provisions an On-Premise license key matching their subscription expiry and binds it (AES-256-GCM encrypted) to a **24-hour bootstrap token** so the installer activates the server with zero manual copy-paste.

---

## 3. Quick Start by Operating System

### Windows (Windows 10 / 11 / Windows Server)
- **ZIP Kit:** Right-click `Justxsystems-ERP-<EDITION>-windows-Setup.zip` → **Extract All** (do not run from inside the zip), then double-click **`Install-Justxsystems-ERP.cmd`** (SmartScreen: More info → Run anyway). If Docker Desktop is missing or outdated, the installer auto-installs/upgrades it (admin/UAC may prompt) and waits until the daemon is ready.
- **1-Line (Command Prompt or PowerShell):**
  ```bat
  powershell -NoProfile -ExecutionPolicy Bypass -Command "irm 'https://<jbt-host>/jbt/api/installer/v1/bootstrap.ps1?token=<YOUR_TOKEN>' | iex"
  ```
  (`irm` is a PowerShell command, so it must be invoked through `powershell`; typing `irm ...` directly in `cmd.exe` fails.)
- Automatically downloads portable Node.js LTS into `%LOCALAPPDATA%\Justxsystems\installer-runtime` if Node is not installed, verifies `engine.mjs` SHA-256, opens the interactive browser wizard, and creates a Desktop shortcut upon completion.

### Linux (Ubuntu / Debian / RHEL — Desktop or Headless SSH)
- **ZIP Kit:** Unzip `Justxsystems-ERP-<EDITION>-linux-Setup.zip` and run:
  ```bash
  bash justxsystems-erp-setup.sh
  ```
- **1-Line Terminal:**
  ```bash
  curl -fsSL "https://<jbt-host>/api/installer/v1/bootstrap.sh?token=<YOUR_TOKEN>" | bash
  ```
- If Docker Engine / Compose is missing or below the required version, the installer runs the official `get.docker.com` script (sudo/root required once), enables the daemon, then continues.
- Automatically detects whether a graphical session (`DISPLAY`/`WAYLAND_DISPLAY`) is present:
  - **Desktop Linux:** Launches the dark-glass interactive browser wizard.
  - **Headless SSH Server:** Automatically switches to `--headless` unattended CLI installation and prints the live ERP URL & Break-Glass Admin credentials when done.

### macOS (Apple Silicon & Intel)
- **ZIP Kit:** Unzip `Justxsystems-ERP-<EDITION>-macos-Setup.zip`, then **right-click `Justxsystems-ERP-Setup.command` → Open → Open** (a plain double-click is blocked by Gatekeeper for downloaded files). If Docker Desktop is missing or outdated, the installer auto-installs/upgrades it (Homebrew cask or DMG) and waits until the daemon is ready.
- **1-Line Terminal:**
  ```bash
  curl -fsSL "https://<jbt-host>/api/installer/v1/bootstrap.sh?token=<YOUR_TOKEN>" | bash
  ```

---

## 3b. Publishing the container images (maintainers, one-time + per release)

The installer runs `docker compose pull`, so the images in the manifest must exist **and be anonymously pullable**.
If customers see `error from registry: denied`, one of these is missing:

1. **Images were never published.** This is automatic: every push to `master` that touches on-prem code
   (`web/`, `server/`, `shared/`, `mysql/`, `scripts/`, `desktop-sync-agent/`, `deploy/onprem/`, root `package*.json`)
   rebuilds and publishes the images from that commit, after the on-prem tests pass. Docs-only and SaaS-only commits skip the build.
   Version tags (`onprem-v<version>`) and manual runs (`Actions → Run workflow`, `push_images = true`) publish too.
   It publishes `ghcr.io/justxsystems/justx-onprem-api:latest` and
   `ghcr.io/justxsystems/justx-onprem-web:<ims|bos|suite>-latest` (there is no bare `:latest` web tag),
   plus `sha-<commit>` tags so every on-prem build maps to one commit (the same commit SaaS deploys from `master`).
2. **Packages are private** (GHCR default). Pick one:
   - **Public (simplest, no secrets):** GitHub -> org *Packages* -> `justx-onprem-api` / `justx-onprem-web` -> *Package settings* -> *Danger Zone* -> *Change visibility* -> **Public**. GitHub has no API for this, so it is a one-time manual click per package.
   - **Private + registry token (automatic for customers):** create a GitHub token with only `read:packages` and set these on the JBT server: `ONPREM_REGISTRY_USER` (the token owner's GitHub username) and `ONPREM_REGISTRY_TOKEN` (optional `ONPREM_REGISTRY_SERVER`, default `ghcr.io`). The signed manifest then carries the read-only credentials; the installer runs `docker login` (token via stdin, never on the command line or in logs), pulls, and logs out. The token is never shown in the setup UI.

The build workflow prints a warning (not a failure) when the images are private.

---

## 4. Security & Integrity Model

- **Short-Lived Tokens:** Bootstrap tokens (`jbt_inst_*`) expire after 24 hours; only their SHA-256 hashes are stored in `onprem_installer_tokens`.
- **Encrypted Auto-Activation:** Auto-provisioned On-Premise license keys are stored encrypted with AES-256-GCM (`encryptOnPremSecret`) and only decrypted over TLS during manifest exchange.
- **Ed25519 Signed Manifests:** Every Release Manifest returned by `POST /api/installer/v1/manifest` is signed with the JBT License Authority Ed25519 private key. `installer/engine.mjs` verifies the signature before writing a single file.
- **Strict SHA-256 Artifact Checks:** Both `engine.mjs` (`X-Justx-SHA256`) and the deployment bundle (`manifest.artifacts.bundleSha256`) are hash-verified prior to execution or extraction.
- **Hardened `.env` Generation:** Each installation generates unique random 256-bit `ONPREM_ENCRYPTION_KEY`, MySQL passwords, `ONPREM_HOST_ID`, and pins `JBT_LICENSE_PUBLIC_KEY_PEM` with `0600` file permissions.

---

## 5. Control Plane & Portal APIs

| Endpoint | Auth | Purpose |
|---|---|---|
| `GET /api/subscription/installer-kit/eligibility` | Session | Check IMS/BOS/Suite eligibility & list recent install sessions |
| `POST /api/subscription/installer-kit/generate` | Owner/Admin | Issue 24h bootstrap token, auto-provision license & return OS download URLs / 1-liners |
| `GET /api/subscription/installer-kit/sessions` | Session | Poll live progress telemetry for the customer's organization |
| `GET /api/installer/v1/download?platform=&token=` | Bootstrap Token | Download personalized slim `.zip` (< 15 KB) |
| `GET /api/installer/v1/bootstrap.ps1?token=` | Bootstrap Token | Serve 1-line Windows PowerShell bootstrapper |
| `GET /api/installer/v1/bootstrap.sh?token=` | Bootstrap Token | Serve 1-line Linux/macOS Bash bootstrapper |
| `GET /api/installer/v1/engine.mjs` | Public (SHA-256) | Serve zero-dependency local installer engine |
| `POST /api/installer/v1/manifest` | Bootstrap Token | Exchange token for Ed25519-signed Release Manifest |
| `GET /api/installer/v1/bundle` | Public (SHA-256) | Serve verified `deploy/onprem/*` deployment bundle |
| `POST /api/installer/v1/telemetry` | Bootstrap Token | Stream live installation stage & completion URL back to JBT |
| `GET /api/admin/onprem-licenses/installations` | Platform Admin | Monitor live customer installations & active manifest SHA-256 digests |

---

## 5b. Uninstalling

**One click (desktop):** every install contains **`Uninstall Justxsystems ERP`** (a shortcut icon; plus `Uninstall-Justxsystems-ERP.cmd`, or `uninstall.sh` on Linux/macOS) in the install folder. Double-click, confirm once, and it runs everything automatically (`--purge --yes --force`): starts Docker if needed, releases the license, backs up the database, runs `docker compose down -v`, sweeps leftovers, removes images/shortcuts/the install folder. Each step is isolated - if one fails (Docker down, locked files, failing `down`, failed backup) it is retried or worked around, logged as a warning, and the uninstall still completes. Locked files are deleted by a detached helper after exit.

**From the browser:** `/setup` (before first activation) and **On-Prem Admin → Uninstall** (signed-in admin). Type `UNINSTALL`; the `updater` sidecar starts a detached helper container that does the same thing for the Docker side. The database backup is left in the install folder's `backups/` (delete the folder by hand afterwards). Requires an ERP image that includes the uninstaller.

Every install writes an offline uninstaller into the install folder (`Uninstall-Justxsystems-ERP.cmd` on Windows, `uninstall.sh` on Linux/macOS); the kit ZIP also ships one. It runs `engine.mjs --uninstall`:

| Mode | What it does |
| --- | --- |
| **Keep my data** (`--keep-data`, default) | Removes containers, network, shortcuts. Keeps the MySQL/uploads volumes and `.env`, so a re-install restores everything. |
| **Remove everything** (`--purge`) | Backs up the database (+ uploads and `.env`) to `~/Justxsystems-ERP-backups`, removes volumes, images, shortcuts, the installer runtime and the install folder. Requires typing `DELETE` (or `--yes`). |

Both modes first **release the license's hardware binding** on JBT Online (`POST /api/license/v1/deactivate`), so the next install can activate the same license. Flags: `--install-dir`, `--no-backup`, `--backup-dir`, `--no-license-release`, `--yes`. `.env` is never deleted unless the MySQL volume is verified gone (otherwise a re-install would generate passwords that cannot open the leftover volume).

---

## 6. Troubleshooting

- **"Docker prerequisite could not be satisfied" / version too old:** The installer normally auto-installs or upgrades Docker (>= 24.0 with Compose V2) and starts the daemon. If that fails (no admin/sudo, blocked download, or first Desktop launch still pending), approve the UAC/`sudo` prompt (or install [Docker Desktop](https://www.docker.com/products/docker-desktop/) / `curl -fsSL https://get.docker.com | sh` yourself), wait until `docker version` works, then click **Retry Automated Installation**.
- **"Installation kit token expired" (HTTP 410):** Tokens expire after 24 hours for security. Visit `/subscription` or `/install-kit` to download a fresh slim kit in one click.
- **Port already in use (`3000`, `4000`, or `3306`):** Edit the Web/API/MySQL ports directly inside the interactive wizard (or pass `--web-port 3080 --api-port 4080 --db-port 3307` in headless mode).
