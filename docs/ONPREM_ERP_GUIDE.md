# Justxsystems On-Premise ERP Deployment & Operations Guide

Justxsystems supports running **IMS**, **BOS**, or the combined **IMS + BOS Suite** from this single monorepo in two cleanly separated modes:

| Mode | Where it runs | Database & Files | Authentication | License Enforcement |
|---|---|---|---|---|
| **SaaS (Default)** | `justxsystems.com` | JBT Cloud MySQL & Cloud Storage | JBT Accounts, Phone OTP, Google, MFA | JBT Subscriptions & Tool Catalog |
| **On-Premise Appliance** | Customer Server / VPC (Docker Compose) | Customer-hosted MySQL 8.4 & Local Disk | **Organization SSO (OIDC + SAML 2.0)** + Break-Glass Local Admin (TOTP MFA) | **Live JBT Online Ed25519 License Check on Every Login** |

---

## 1. Security & Licensing Architecture

1. **Zero Business Data Leaves the Customer Network:** All invoices, inventory, BOMs, HR/payroll, accounting ledgers, customer/supplier parties, and uploaded files reside exclusively in the customer's local MySQL 8.4 database and local volume (`/data/uploads`).
2. **Mandatory Live License Check on Every Login & Home Page Load:** Whenever any employee signs in (via Corporate SSO or Local Break-Glass Admin) **or reaches/reloads the Home page (`/`, `/ims`, `/bos`)**, the On-Premise API sends an HTTPS challenge with a fresh cryptographic nonce to `POST https://justxsystems.com/api/license/v1/verify`. If a license has been revoked, suspended, or expired, even an already-signed-in session is immediately cleared and redirected to `/login` with the exact license error message.
3. **Ed25519 Signed Leases:** JBT Online validates active status, expiry date, product SKU (`ims`, `bos`, or `suite`), hardware installation binding, seat limit (`max_users`), and branch limit (`max_branches`), then returns a compact **Ed25519-signed lease token** containing live IMS module allowlists and feature switches.
4. **Immediate Revocation / Suspension:** If a license is revoked, suspended, expired, or over its seat limit in JBT Admin Console, the On-Premise server **immediately hard-blocks logins** — it never falls back to offline grace on an explicit denial.
5. **Configurable Outage Grace Window & Anti-Clock-Rollback:** If JBT Online is temporarily unreachable due to an ISP/WAN outage:
   - If `grace_hours = 0` (strict mode): login fails closed immediately (`LICENSE_SERVER_UNREACHABLE`).
   - If `grace_hours > 0` (default `24h`): logins succeed using the cached Ed25519-signed lease while displaying a non-blocking amber **Offline Grace Mode** banner, until `grace_until` expires.
   - If the host clock is rolled backwards past `max_seen_server_time` (5-minute skew tolerance), logins are immediately blocked with `CLOCK_TAMPER_DETECTED`.
6. **Encryption at Rest:** The activation license key, SSO client secrets, SMTP credentials, and TOTP MFA secrets are encrypted in MySQL using **AES-256-GCM** derived from `ONPREM_ENCRYPTION_KEY`.

---

## 2. Issuing a License (JBT Platform Admin)

1. Sign in to JBT Cloud (`https://justxsystems.com/admin/onprem-licenses`).
2. Click **+ Issue On-Prem License**.
3. Select the customer's approved **Business Profile**, choose the SKU (`IMS Only`, `BOS Only`, or `IMS + BOS Suite`), and set:
   - **Valid Until** (expiry date)
   - **Max Active Users (Seats)**
   - **Max Branches / GSTINs**
   - **Network Outage Grace (Hours)** (`24` recommended; `0` for strict online-only)
   - **Lease Re-Check Window (Hours)** (`4` default)
4. Copy the one-time Activation Key (`JBT-IMS-...`, `JBT-BOS-...`, or `JBT-SUITE-...`) and deliver it securely to the customer's IT team.
5. *(Optional hardening)* Copy the **Ed25519 Public Key PEM** from the same screen and give it to the customer to pin in `JBT_LICENSE_PUBLIC_KEY_PEM`.

### Server Migration / Hardware Re-Binding
Licenses automatically bind to the first server's `installation_id` and hardware `fingerprint_hash`. If the customer migrates to new hardware, open **Manage** on the license in `/admin/onprem-licenses` and click **Reset Hardware Binding** so the new server can activate cleanly.

---

## 3. Customer Server Prerequisites & Firewall Rules

- **Server:** Linux VM or bare-metal server (4 vCPU, 8 GB RAM, 100 GB SSD minimum) with **Docker Engine 24+** and **Docker Compose v2**.
- **NTP Time Sync:** `systemd-timesyncd` or `chrony` enabled (prevents false `CLOCK_TAMPER_DETECTED`).
- **Outbound Firewall Allowlist (TCP 443):**
  - `https://justxsystems.com/api/license/v1/*` (mandatory for activation, login verification, and heartbeats).
  - Your corporate Identity Provider domain (e.g., `login.microsoftonline.com`, `accounts.google.com`, `*.okta.com`, or internal ADFS/Keycloak).
  - If the server requires a corporate outbound proxy, set `HTTPS_PROXY` in `.env`.

---

## 4. Installing the On-Premise Appliance

```bash
cd deploy/onprem
cp .env.onprem.example .env
```

Edit `.env` and set:
- `APP_PRODUCT=ims` (or `bos` or `suite`)
- `ONPREM_PUBLIC_URL=https://erp.yourcompany.com`
- `COOKIE_SECURE=true` (when served over HTTPS)
- Strong random values for `DB_PASSWORD`, `MYSQL_ROOT_PASSWORD`, and `ONPREM_ENCRYPTION_KEY` (`openssl rand -hex 32`)
- Stable `ONPREM_HOST_ID` (e.g., `acme-erp-prod-01`)

Start the stack:

```bash
# Option A: With built-in automatic HTTPS via Caddy (copy Caddyfile.example -> Caddyfile first)
cp Caddyfile.example Caddyfile
docker compose --profile caddy up -d --build

# Option B: Behind your existing corporate Nginx / F5 / Load Balancer
docker compose up -d --build
```

Verify health:

```bash
curl -s http://127.0.0.1:3000/api/health
```

### First-Run Setup Wizard
Open `https://erp.yourcompany.com` in your browser. Uninitialized installations automatically redirect to `/setup`:
1. Paste your **JBT Activation License Key**.
2. Enter your **Organization Name**, **Primary Branch Name**, and **GSTIN**.
3. Create the **Break-Glass Local IT Admin** account (recommended: enroll TOTP MFA immediately after setup).
4. Click **Activate License & Complete Setup**.

Once completed, `/setup` is permanently locked (`409 SETUP_ALREADY_COMPLETED`).

---

## 5. Configuring Enterprise Organization SSO

Open **On-Premise IT Admin Console** at `https://erp.yourcompany.com/onprem-admin` → **Organization SSO (OIDC / SAML)**.

### Option A: OpenID Connect (Microsoft Entra ID, Google Workspace, Okta, Keycloak)
1. Click **+ Add OIDC / SAML Provider** → choose **OIDC** and a URL slug (e.g., `entra`).
2. Register an application in your IdP with Redirect URI:
   ```
   https://erp.yourcompany.com/api/auth/sso/oidc/entra/callback
   ```
3. Paste the **Issuer URL**, **Client ID**, and **Client Secret**:
   - **Microsoft Entra ID:** `https://login.microsoftonline.com/<TENANT_ID>/v2.0` (enable Group claims or App Roles in Token Configuration).
   - **Google Workspace:** `https://accounts.google.com`.
   - **Okta:** `https://<your-org>.okta.com/oauth2/default`.
   - **Keycloak:** `https://sso.yourcompany.com/realms/<realm>`.
4. Choose **Authorization Mode**:
   - **Full SSO Sync (`sso_synced`):** Maps IdP groups → ERP role (`owner`, `admin`, `staff`, `viewer`), optional granular IMS role (`sales_exec`, `store_keeper`, `accountant`, `manager`, `admin`), and allowed branches on **every login** (supports JIT provisioning and instant group-driven deprovisioning).
   - **Hybrid (`hybrid`):** Employees authenticate with Corporate SSO while ERP admins manage roles/branches inside the ERP.
5. Click **Test Connection** to validate OIDC Discovery and JWKS signing keys.

### Option B: SAML 2.0 (Entra Enterprise App, ADFS, Okta, OneLogin)
1. Click **+ Add OIDC / SAML Provider** → choose **SAML 2.0** and a slug (e.g., `okta`).
2. Copy the generated **SP Metadata XML URL**:
   ```
   https://erp.yourcompany.com/api/auth/sso/saml/okta/metadata
   ```
   (or manually enter SP Entity ID + ACS URL `https://erp.yourcompany.com/api/auth/sso/saml/okta/acs` into your IdP).
3. Paste your IdP's **SSO URL (HTTP-Redirect)** and **X.509 Signing Certificate (PEM)**.
4. Click **Test Connection** to verify the X.509 certificate.

### Enforcing SSO-Only & Break-Glass Access
- Toggle **SSO-Only Mode** ON once SSO is verified. Standard users will only see Corporate SSO login buttons.
- If your corporate IdP ever experiences an outage, IT administrators can still sign in using the Break-Glass Local Admin account at:
  ```
  https://erp.yourcompany.com/login?local=1
  ```

### On-Premise list prices (Admin)
Platform admins set IMS / BOS / Suite monthly and yearly list prices, plus optional support and one-time services, under **Admin → Subscriptions → On-Prem pricing** (`#onprem`). Defaults are ₹5,000/mo or ₹50,000/yr per product and a discounted Suite (₹8,000/mo · ₹80,000/yr).

- Toggle **Show prices on customer store & install kit** to publish or hide them (install kit / Tool Market).
- Seat and branch allowances on each SKU card prefill **Admin → On-Prem licenses → Issue**.
- Soft warnings flag: yearly costlier than 12× monthly, Suite not cheaper than IMS+BOS, ₹0 listed as “Custom quote”, or store hidden.
- Support retainer and one-time services (install / migration / SSO / training) stay optional add-ons, separate from the license.

### Password Recovery (Forgot Password)
Local accounts can recover access these ways. SSO accounts reset their password at your identity provider.

1. **Forgot password (no Docker).** Users click **Forgot password?** on the sign-in page and enter their email.
   - **Email not configured yet:** the server returns a one-time link and the browser opens **Choose a new password** immediately (useful for first boot / LAN). Prefer configuring Email for production.
   - **Email configured:** a 30-minute link is emailed. `ONPREM_PUBLIC_URL` must match the address users open. The emailed response never reveals whether an address exists. Accounts with an authenticator app must also enter a code.
2. **Admin-issued link.** In **Admin Console → Users & Branches**, an Owner or Admin chooses **Reset password** on a user. The one-time link (24 hours) can be copied or emailed. Only Owners can reset Admin, Owner or break-glass accounts.
3. **Server operator (optional break-glass).** On the host run:
   ```
   # Local host helper (detects/starts the stack, verifies the token, opens the reset page):
   npm run onprem:reset-password:open -- --email you@company.com
   docker compose exec api npm run onprem:reset-password                      # lists recoverable owner/break-glass accounts
   docker compose exec api npm run onprem:reset-password -- --email you@company.com
   ```
   It prints a 30-minute link. Shell access to the server is the proof of ownership.

New passwords must be 8-128 characters, must not start or end with a space, and cannot be a very common password or the user's email. Every reset is written to the audit log; the body of reset emails is redacted in the email outbox.

---

## 6. Backups, Upgrades & Rollback

### Safe Upgrade
```bash
cd deploy/onprem
./upgrade.sh           # pulls latest registry images
# or
./upgrade.sh --build   # rebuilds from local git checkout
```
`upgrade.sh` automatically takes a timestamped `mysqldump` into `./backups/`, updates containers, runs idempotent on-premise SQL migrations (`onprem-core` + `shared-erp` + `ims`/`bos`), and verifies `/api/health`.

### Daily Off-Box Backups
Schedule a daily cron job backing up:
1. MySQL dump (`docker compose exec -T mysql mysqldump ... | gzip > ...`)
2. Local uploads volume (`uploads_data`)
3. `deploy/onprem/.env` (stored securely in your secrets vault — required to decrypt `ONPREM_ENCRYPTION_KEY`-protected fields).

---

## 7. Zero-Rebuild SKU Upgrades, Per-Product RBAC, Native Comms & Data Migration

### Universal Container Image (`APP_PRODUCT=auto`)
By default, `deploy/onprem/docker-compose.yml` uses `APP_PRODUCT=auto`. A single container image dynamically unlocks **IMS**, **BOS**, or **IMS + BOS Suite** from your signed JBT Online license lease:
- Upgrading from **IMS-only** or **BOS-only** to **IMS + BOS Suite** requires **zero container rebuilds** — upgrade the license in JBT (or request via `/subscription` -> **On-Premise Licenses**), click **Re-verify with Justxsystems Now** in `/onprem-admin`, and the server automatically runs pending domain DB migrations and unlocks the new module!
- In **Suite Mode**, use the built-in **IMS ↔ BOS & Multi-Branch Switcher Bar** at the top of IMS and BOS, and optionally restrict individual users or SSO groups (`Group=staff@ims` or `Group=staff@bos`) to specific apps.

### Native SMTP (TLS/STARTTLS) & Customer-Owned WhatsApp Cloud API
Configure in `/onprem-admin` -> **Email & Audit Log**:
- **Direct SMTP:** Enter your corporate SMTP host, port (`587` STARTTLS or `465` implicit TLS), username, and password (encrypted at rest via AES-256-GCM) and click **Send Test Email**.
- **WhatsApp Business Cloud API:** Enter your Meta **Phone Number ID** and **Permanent Access Token** (or an internal gateway webhook) to send IMS quotations, invoices, and PDFs directly from your server with zero JBT cloud dependency.

### SaaS ↔ On-Premise Portable Tenant Data Migration
Move a single company/branch's IMS, BOS, or Suite **business rows** between JBT Cloud SaaS and On-Premise with AES-256-GCM encryption, gzip compression, SHA-256 integrity, and schema fingerprint compatibility gates.

**Guided UI (recommended)**
- Cloud: `/subscription` → **Billing** → **ERP Data Migration** (Owner/Admin)
- On-Premise: `/onprem-admin?tab=migration` → **Data Migration**

**HTTP APIs**
- SaaS: `GET/POST /api/subscription/tenant-migration/{preflight,export,inspect,import,import-binary,health}` plus async `jobs/export|import` (202) and `jobs/:id`
- On-Prem: `/api/onprem/admin/migration/{preflight,export,inspect,import,import-binary,health,jobs/*}`

Export returns a binary `.jbt-tenant.enc` file. Prefer `import-binary` (octet-stream + passphrase headers) for the same bytes. **formatVersion 2** packs referenced `/api/files/...` blobs with key/URL remap. Users, seats, billing, and licenses are never packed (one-shot cutover/clone — not live Hybrid sync). Post-import **health** verifies row counts. Browser/API sync is capped (~250k rows); larger tenants use async jobs or the CLI below.

**In-product DR playbook** (same Migration screens): checklist for Backup → Migrate → Verify → Rollback with a named rollback owner and freeze-window notes.

**Selective Hybrid sync (opt-in, foundation):** when Cloud + On-Prem are both licensed, enable a `hybrid_sync_link` for an installation. License-bound APIs under `/api/license/v1/hybrid/{push,pull,ack}` exchange **party book + item master** plus **draft open docs** (quotations, sales orders, invoices, purchase orders, BOM cards) with LWW on `updated_at`. Stock quantities and issued/confirmed/cancelled documents stay local SoR. Outbox tables ship on both surfaces via shared-erp migration `076_hybrid_sync`. Operators can inspect outbox pending/failed/dead counts under **Subscription → On-Premise licenses → Sync status** and **IMS Settings → Data → Hybrid sync status**.

**Multi-GSTIN / branch series:** set **Document series code** in IMS Settings → Business (2–8 alnum). Document numbers use that code instead of the first three letters of the business name; issued invoices and quotations snapshot `seller_gstin` + `series_code`.

**Progress billing:** quotation `billingMilestones` copy onto the sales order on convert; SO invoice wizard can bill a milestone `%` of remaining qty (or a fixed amount line). Cumulative `progress_billed_pct` caps over-billing.

**Ops polish:** dry-run → Print/Save PDF report; **Export migration audit CSV** on the Migration wizard; worker seat-usage anomaly alerts when On-Prem `last_active_users` ≥ 90% of `max_users`.

```bash
# 0. Preflight row counts + schema fingerprint
npm run tenant:preflight -w server -- --tenant 14 --scope suite

# 1. Export tenant 14 (Suite) from source DB
npm run tenant:export -w server -- --tenant 14 --scope suite --out ./acme.jbt-tenant.enc --passphrase "STRONG_PASSPHRASE"

# 2. Inspect archive counts & verify checksum
npm run tenant:inspect -w server -- --in ./acme.jbt-tenant.enc --passphrase "STRONG_PASSPHRASE"

# 3. Dry-run and live import into target On-Premise tenant 1
npm run tenant:import -w server -- --in ./acme.jbt-tenant.enc --target-tenant 1 --passphrase "STRONG_PASSPHRASE" --dry-run
npm run tenant:import -w server -- --in ./acme.jbt-tenant.enc --target-tenant 1 --passphrase "STRONG_PASSPHRASE"
# Ops-only schema override: add --force-schema (On-Prem also needs ONPREM_ALLOW_FORCE_SCHEMA=1)
```

### Active Sessions, Break-Glass MFA & Diagnostics
- **Active Sessions Manager (`/onprem-admin` -> Users & Branches):** View all active sessions, revoke any session individually or revoke all other sessions, and disabling a user automatically revokes all their active sessions.
- **Break-Glass TOTP MFA (`/onprem-admin` -> SSO):** Enroll Google/Microsoft Authenticator on your local break-glass admin account.
- **Redacted Diagnostics (`/onprem-admin` -> License):** Download a zero-business-data, zero-secret JSON health & license diagnostics report for support.

---

## 8. Troubleshooting Reference

| Error Code | Meaning | Resolution |
|---|---|---|
| `LICENSE_EXPIRED` | Subscription `valid_until` passed in JBT | Renew license in JBT Admin Console; users can log in immediately afterward. |
| `LICENSE_REVOKED` / `LICENSE_SUSPENDED` | License revoked or suspended by Justxsystems | Contact Justxsystems support/billing to reactivate. |
| `SEAT_LIMIT_EXCEEDED` | Active users exceed `max_users` | Disable unused users in `/onprem-admin` or request a seat upgrade in JBT. |
| `LICENSE_ALREADY_BOUND` / `INSTALLATION_MISMATCH` | Key bound to another server's hardware ID | Ask JBT Platform Admin to click **Reset Hardware Binding**. |
| `LICENSE_SERVER_UNREACHABLE` | Cannot reach `justxsystems.com` over HTTPS 443 | The ERP retries activation and license checks automatically. If it still fails, check firewall/proxy rules (`HTTPS_PROXY`) and DNS resolution. |
| `LICENSE_GRACE_EXPIRED` | Offline outage exceeded `grace_hours` | Restore outbound HTTPS access to `justxsystems.com`. |
| `CLOCK_TAMPER_DETECTED` | Host server clock moved backwards | Enable NTP sync (`timedatectl set-ntp true`) and retry login. |
| `SSO_GROUP_NOT_AUTHORIZED` | User lacks any mapped IdP group (`requireMappedGroup`) | Add user to an authorized AD/Entra/Okta group. |
| `SAML_VALIDATION_FAILED` | XMLDSig mismatch, expired assertion, or Audience mismatch | Re-check IdP X.509 certificate PEM, SP Entity ID, and NTP clock sync. |
