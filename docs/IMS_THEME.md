# Inventory Management System theme (retired)

Soft BOS light/dark is now the **only** shipping theme for JBT and all tools.
The IMS frosted-glass / gradient pack is retained in the repo for reference
but is never activated:

- `applyThemeTokens()` always sets `<html data-pack="bos">`
- `resolveBosSkin()` always returns `"bos"` (ignores `skin="ims"`)
- Theme Studio presets are only **Business Operating System (Light)** and **(Dark)**

See [BOS_DESIGN_SYSTEM.md](BOS_DESIGN_SYSTEM.md) and `web/styles/bos-pack.css`.

Legacy files (not used at runtime for the host chrome):

| File | Former role |
|---|---|
| `web/styles/ims-pack.css` | Host chrome when `data-pack="ims"` |
| `web/components/bos/styles/bos.skin-ims.css` | Kit skin when `data-bos-skin="ims"` |
