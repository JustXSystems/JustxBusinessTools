#!/usr/bin/env bash
# Pack a deployable release tarball (run on Linux CI after web build).
# Usage: ./scripts/pack-release.sh [output.tgz]
#
# Intentionally omits node_modules — VPS runs `npm ci --omit=dev` (or reuses
# live node_modules when package-lock.json is unchanged). Keeps SCP small/fast.
# Writes <output>.sha256 alongside the tarball.
set -euo pipefail

ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
cd "$ROOT"

OUT="${1:-jbt-release.tgz}"
OUT_ABS="$(cd "$(dirname "$OUT")" && pwd)/$(basename "$OUT")"
SHA="${GITHUB_SHA:-$(git rev-parse HEAD 2>/dev/null || echo unknown)}"
SHORT_SHA="$(echo "$SHA" | cut -c1-12)"
BUILT_AT="$(date -u +%Y-%m-%dT%H:%M:%SZ)"
NODE_VER="$(node -v)"

if [[ ! -d web/.next ]]; then
  echo "ERROR: web/.next missing — run production web build first." >&2
  exit 1
fi
if [[ ! -f package-lock.json ]]; then
  echo "ERROR: package-lock.json missing." >&2
  exit 1
fi
if [[ ! -f installer/engine.mjs ]]; then
  echo "ERROR: installer/engine.mjs missing — ERP installer kit would 404 on the VPS." >&2
  exit 1
fi
if [[ ! -f deploy/onprem/docker-compose.yml ]]; then
  echo "ERROR: deploy/onprem/docker-compose.yml missing — ERP installer /bundle would be empty." >&2
  exit 1
fi

META_DIR="$(mktemp -d)"
trap 'rm -rf "$META_DIR"' EXIT

mkdir -p "$META_DIR/installer/onprem-bundle"
cp -a deploy/onprem/. "$META_DIR/installer/onprem-bundle/"

cat >"$META_DIR/RELEASE.json" <<EOF
{
  "sha": "$SHA",
  "shortSha": "$SHORT_SHA",
  "builtAt": "$BUILT_AT",
  "node": "$NODE_VER",
  "basePath": "${NEXT_PUBLIC_BASE_PATH:-/jbt}",
  "packager": "scripts/pack-release.sh",
  "includesNodeModules": false,
  "vpsInstall": "npm ci --omit=dev"
}
EOF

echo "==> Packing slim release ${SHORT_SHA} → ${OUT_ABS} (no node_modules)"

chmod +x scripts/*.sh 2>/dev/null || true

EXCLUDE_WIN=()
if [[ "${JBT_INCLUDE_WIN_AGENT:-0}" != "1" ]]; then
  EXCLUDE_WIN=(--exclude='web/public/Justxsystems-Sync-Agent-win-x64.zip')
  echo "    excluding Justxsystems-Sync-Agent-win-x64.zip (preserved on VPS)"
else
  echo "    including Justxsystems-Sync-Agent-win-x64.zip"
fi

# BOS "svg/" + bos-favicon.svg are ~1MB PNG-in-base64 wrappers (not real vectors).
# Runtime uses PNG/ICO under icons/BOS/png and icons/BOS/web. Keep full icon kits
# in git for design/export; omit native/desktop kits from the slim VPS tarball.
echo "    excluding BOS svg wrappers + macos/windows/android/mono icon kits"

# Exclude bulky / non-runtime trees. web/.next is included (minus cache/dev).
tar -czf "$OUT_ABS" \
  --exclude='.git' \
  --exclude='.github' \
  --exclude='.idea' \
  --exclude='.cursor' \
  --exclude='android' \
  --exclude='e2e' \
  --exclude='docs' \
  --exclude='test-results' \
  --exclude='playwright-report' \
  --exclude='blob-report' \
  --exclude='node_modules' \
  --exclude='**/node_modules' \
  --exclude='server/.env' \
  --exclude='server/uploads' \
  --exclude='uploads' \
  --exclude='web/.next/cache' \
  --exclude='web/.next/dev' \
  --exclude='web/.next/trace' \
  --exclude='web/**/*.map' \
  --exclude='web/public/JustX-Sync-Agent-win-x64.zip' \
  --exclude='web/public/icons/BOS/svg' \
  --exclude='web/public/icons/BOS/web/bos-favicon.svg' \
  --exclude='web/public/icons/BOS/macos' \
  --exclude='web/public/icons/BOS/windows' \
  --exclude='web/public/icons/BOS/android' \
  --exclude='web/public/icons/BOS/mono' \
  "${EXCLUDE_WIN[@]}" \
  --exclude='desktop-sync-agent/.runtime-cache' \
  --exclude='jbt-release.tgz' \
  --exclude='jbt-release-*.tgz' \
  -C "$ROOT" \
  package.json \
  package-lock.json \
  ecosystem.config.cjs \
  .env.example \
  web \
  server \
  shared \
  scripts \
  installer \
  deploy/onprem \
  mysql \
  desktop-sync-agent \
  -C "$META_DIR" \
  RELEASE.json \
  installer/onprem-bundle

(
  cd "$(dirname "$OUT_ABS")"
  sha256sum "$(basename "$OUT_ABS")" | tee "$(basename "$OUT_ABS").sha256"
)
ls -lh "$OUT_ABS" "${OUT_ABS}.sha256"
echo "==> Pack OK (${SHORT_SHA}) — install deps on VPS"
