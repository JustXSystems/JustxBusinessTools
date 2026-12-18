# Tool data migration (SaaS → On-Prem)

Move **one tool at a time** from JBT Online into Host ERP without a full suite dump.
Wave 1 ships **Quotation V1** (`quotationv1`). More tools plug in via adapters.

## Flow

1. **On Host** → Settings → Migration → **Tool packs** → pick tool → **Request pack**.
2. **On Online** → Billing → **Move tool data** → request/start export → download `.jbttool` when ready.
3. **On Host** → upload the pack + passphrase → Import. The API:
   - snapshots the tool slice
   - replaces Host data for that tool
   - runs health checks
   - auto-heals when possible
   - rolls back that tool only if heal fails
4. Remaining tools in a multi-tool queue continue after a single-tool failure.

## Pack format

- Prefix: `JBT-TMIG-V1:`
- AES-256-GCM + scrypt (same family as suite migration packs)
- JSON body: `formatVersion: 3`, `toolId`, slices, `sha256`

## APIs

| Plane | Path |
|-------|------|
| Online | `POST/GET /api/subscription/tool-migration/...` |
| Host | `POST/GET /api/onprem/admin/migration/tools/...` |

Host org id is usually `1` for single-tenant installs; Online uses the signed-in org.

## Quotation V1 slices

- `document_records` (`quotation_v1`)
- `platform_config` keys `quotation_v1_*` / `quotation_v1.%`
- `jbt_parties` + `jbt_party_origins` referenced by quotes

## Installer (optional)

After activate, place encrypted packs under `<installDir>/tool-packs/*.jbtmig` (or `.jbttool`)
and set `JBT_TOOL_PACK_PASSPHRASE` (or per-file `.pass`). The installer signs in with the
Break-Glass admin and POSTs each pack to `/api/onprem/admin/migration/tools/import`.
The Host admin UI remains the primary path.
