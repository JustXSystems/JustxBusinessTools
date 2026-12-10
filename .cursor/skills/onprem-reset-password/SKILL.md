---
name: onprem-reset-password
description: >-
  Automates local on-prem ERP password reset: detects or starts the Docker API/web
  stack, issues a one-time reset link, verifies the token, and opens the Choose a
  new password page. Use when the user says reset password, onprem reset password,
  forgot password recovery for local Docker, or asks to open the password reset page.
---

# On-prem password reset automation

Prefer the in-app path first: **Forgot password?** → enter email → **Continue to reset** (works when SMTP is not configured; no Docker). Only use the host helper below when the UI is unreachable or the API image is old.

When the user asks to reset a password for the local on-prem ERP and the UI cannot be used:

1. Do **not** ask them to run `docker compose exec` manually.
2. Run the host helper (prefer the user’s email if given; otherwise default `santhosh.hs@justxsystems.com`):

```powershell
node deploy/onprem/reset-password.mjs --email <email>
```

Or:

```powershell
.\deploy\onprem\reset-password.ps1 -Email <email>
```

3. The script:
   - Prefers an already-running healthy Compose `api` (e.g. `justxsystems-erp` or `onprem`)
   - Starts `deploy/onprem` only if none is up (requires `deploy/onprem/.env`)
   - Issues `npm run onprem:reset-password` inside the API container
   - Rewrites the link to the published web port
   - POSTs `/api/auth/password-reset/validate` so verification is already complete
   - Opens the browser on `/login/reset#token=…` (step 2 — new password form)

4. Reply with the reset URL and confirm the browser was opened. Do not set the password for them unless they ask.

5. If ports 3000/4000 conflict, use the already-bound ERP stack; do not start a second stack on the same ports.
