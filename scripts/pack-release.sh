#!/usr/bin/env bash
# Pack a deployable release tarball (run on Linux CI after web build).
# Usage: ./scripts/pack-release.sh [output.tgz]
#
# Intentionally omits node_modules — VPS runs `npm ci --omit=dev` (or reuses
# live node_modules when package-lock.json is unchanged). Keeps transfer small.
# Writes <output>.sha256 alongside the tarball.
#
# Slim rules:
#   - web runtime = .next + public + next.config (no app/components/lib source)
#   - no browser sourcemaps / .next cache|dev
#   - no design-reference HTML, BOS native icon kits, or unused PNG ladders
#   - desktop-sync-agent source only when packing the win agent zip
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
if [[ ! -f web/next.config.ts && ! -f web/next.config.js && ! -f web/next.config.mjs ]]; then
  echo "ERROR: web/next.config.* missing — next start needs it on the VPS." >&2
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
  "includesWebSource": false,
  "vpsInstall": "npm ci --omit=dev"
}
EOF

echo "==> Packing slim release ${SHORT_SHA} → ${OUT_ABS} (no node_modules, no web source)"

chmod +x scripts/*.sh 2>/dev/null || true

EXCLUDE_EXTRA=(
  --exclude='*.map'
  --exclude='web/app'
  --exclude='web/components'
  --exclude='web/lib'
  --exclude='web/styles'
  --exclude='web/scripts'
  --exclude='web/config'
  --exclude='web/src'
  --exclude='web/CLAUDE.md'
  --exclude='web/AGENTS.md'
  --exclude='web/.next/cache'
  --exclude='web/.next/dev'
  --exclude='web/.next/trace'
  --exclude='web/.next/trace-build'
  --exclude='web/public/JustX-Sync-Agent-win-x64.zip'
  --exclude='web/public/icons/BOS/svg'
  --exclude='web/public/icons/BOS/macos'
  --exclude='web/public/icons/BOS/windows'
  --exclude='web/public/icons/BOS/android'
  --exclude='web/public/icons/BOS/mono'
  --exclude='web/public/icons/BOS/web/bos-favicon.svg'
  --exclude='web/public/icons/BOS/web/head-snippet.html'
  --exclude='IMS_Distributor.html'
  --exclude='Justxsystems_Core_Design_System.html'
  --exclude='server/**/*.test.ts'
  --exclude='server/**/*.test.js'
  --exclude='desktop-sync-agent/.runtime-cache'
)

# Drop unused BOS PNG ladder sizes (runtime keeps 64/128/192/512/1024).
for px in 16 20 24 32 40 48 96 180 256 384; do
  EXCLUDE_EXTRA+=(--exclude="web/public/icons/BOS/png/*/*-${px}.png")
done

EXCLUDE_WIN=()
if [[ "${JBT_INCLUDE_WIN_AGENT:-0}" != "1" ]]; then
  EXCLUDE_WIN=(--exclude='web/public/Justxsystems-Sync-Agent-win-x64.zip')
  echo "    excluding Justxsystems-Sync-Agent-win-x64.zip (preserved on VPS)"
else
  echo "    including Justxsystems-Sync-Agent-win-x64.zip"
fi

INCLUDE_AGENT=()
if [[ "${JBT_INCLUDE_WIN_AGENT:-0}" == "1" ]]; then
  INCLUDE_AGENT=(desktop-sync-agent)
  echo "    including desktop-sync-agent source (win agent pack)"
else
  echo "    excluding desktop-sync-agent source (not needed at runtime)"
fi

echo "    excluding web TypeScript source (served from web/.next)"
echo "    excluding design-reference HTML + unused BOS icon kits/ladder sizes"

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
  --exclude='jbt-release.tgz' \
  --exclude='jbt-release-*.tgz' \
  "${EXCLUDE_EXTRA[@]}" \
  "${EXCLUDE_WIN[@]}" \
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
  "${INCLUDE_AGENT[@]}" \
  -C "$META_DIR" \
  RELEASE.json \
  installer/onprem-bundle

(
  cd "$(dirname "$OUT_ABS")"
  sha256sum "$(basename "$OUT_ABS")" | tee "$(basename "$OUT_ABS").sha256"
)
ls -lh "$OUT_ABS" "${OUT_ABS}.sha256"
echo "==> Pack OK (${SHORT_SHA}) — install deps on VPS"
