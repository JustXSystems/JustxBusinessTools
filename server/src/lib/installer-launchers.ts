import { buildZipBuffer, type ZipEntryInput } from "./zip-builder.js";

export type InstallerPlatform = "windows" | "linux" | "macos";

export type LauncherTemplateParams = {
  jbtUrl: string;
  token: string;
  product: string;
  organizationName?: string;
};

const NODE_PORTABLE_VERSION = "22.14.0";

function sanitizeUrl(u: string): string {
  return u.replace(/\/+$/, "").replace(/["'`$\r\n]/g, "");
}

function sanitizeToken(t: string): string {
  return t.replace(/[^a-zA-Z0-9_-]/g, "");
}

/**
 * Windows PowerShell Chrome-style slim bootstrapper:
 * - Detects Node.js >= 18 or automatically downloads portable Node.js LTS (no admin needed!)
 * - Downloads installer/engine.mjs from JBT Online & verifies its SHA-256 header
 * - Auto-starts the interactive dark-glass browser setup wizard
 */
export function buildWindowsBootstrapPs1(params: LauncherTemplateParams): string {
  const jbtUrl = sanitizeUrl(params.jbtUrl);
  const token = sanitizeToken(params.token);
  const productLabel = params.product.toUpperCase();

  return `$ErrorActionPreference = "Stop"
[Net.ServicePointManager]::SecurityProtocol = [Net.SecurityProtocolType]::Tls12

Write-Host ""
Write-Host "  ============================================================" -ForegroundColor Cyan
Write-Host "   Justxsystems ERP (${productLabel}) - Slim Online Installer" -ForegroundColor White
Write-Host "  ============================================================" -ForegroundColor Cyan
Write-Host ""

$JbtUrl = "${jbtUrl}"
$Token  = "${token}"
$RuntimeDir = Join-Path $env:LOCALAPPDATA "Justxsystems\\installer-runtime"
New-Item -ItemType Directory -Force -Path $RuntimeDir | Out-Null

function Get-NodePath {
  $cmd = Get-Command node -ErrorAction SilentlyContinue
  if ($cmd) {
    try {
      $ver = (& $cmd.Source -v).Trim().TrimStart("v")
      $major = [int]($ver.Split(".")[0])
      if ($major -ge 18) { return $cmd.Source }
    } catch {}
  }
  $arch = if ($env:PROCESSOR_ARCHITECTURE -eq "ARM64") { "arm64" } else { "x64" }
  $pkgName = "node-v${NODE_PORTABLE_VERSION}-win-$arch"
  $portable = Join-Path $RuntimeDir "$pkgName\\node.exe"
  if (Test-Path $portable) { return $portable }

  Write-Host "[1/3] Downloading portable Node.js runtime (one-time, win-$arch)..." -ForegroundColor Yellow
  $zipUrl = "https://nodejs.org/dist/v${NODE_PORTABLE_VERSION}/$pkgName.zip"
  $zipPath = Join-Path $RuntimeDir "node-portable.zip"
  Invoke-WebRequest -Uri $zipUrl -OutFile $zipPath -UseBasicParsing
  Expand-Archive -Path $zipPath -DestinationPath $RuntimeDir -Force
  Remove-Item $zipPath -Force -ErrorAction SilentlyContinue
  return $portable
}

$NodeExe = Get-NodePath
Write-Host "[2/3] Downloading verified Justxsystems installer engine..." -ForegroundColor Cyan
$EngineUrl = "$JbtUrl/api/installer/v1/engine.mjs"
$EnginePath = Join-Path $RuntimeDir "engine.mjs"

$Resp = Invoke-WebRequest -Uri $EngineUrl -OutFile $EnginePath -PassThru -UseBasicParsing

$ExpectedSha = $Resp.Headers["X-Justx-SHA256"]
if ($ExpectedSha) {
  $ActualSha = (Get-FileHash -Path $EnginePath -Algorithm SHA256).Hash.ToLower()
  $ExpectedNorm = ("$ExpectedSha").Trim().ToLower()
  if ($ActualSha -ne $ExpectedNorm) {
    throw "Installer engine SHA-256 verification failed! Expected $ExpectedNorm, got $ActualSha"
  }
  Write-Host "      SHA-256 verified ($($ActualSha.Substring(0,16))...)" -ForegroundColor Green
}

Write-Host "[3/3] Launching futuristic ERP Setup Wizard in your browser..." -ForegroundColor Green
$ExitCode = 0
try {
  & $NodeExe $EnginePath --jbt-url $JbtUrl --token $Token --product "${params.product.toLowerCase()}" --auto-start
  if ($LASTEXITCODE -ne $null) { $ExitCode = $LASTEXITCODE }
} finally {
  Remove-Item $EnginePath -Force -ErrorAction SilentlyContinue
  if ($ExitCode -eq 0) {
    Remove-Item $RuntimeDir -Recurse -Force -ErrorAction SilentlyContinue
    Write-Host "      Cleaned up temporary installer runtime." -ForegroundColor DarkGray
  }
}
if ($ExitCode -ne 0) { exit $ExitCode }
`;
}

export function buildWindowsAutoStartCmd(): string {
  return [
    "@echo off",
    "setlocal",
    "title Justxsystems ERP - Interactive Setup Wizard",
    'powershell -NoProfile -ExecutionPolicy Bypass -File "%~dp0bootstrap.ps1"',
    "if errorlevel 1 (",
    "  echo.",
    "  echo Setup exited with an error. Press any key to close.",
    "  pause >nul",
    ")",
    "",
  ].join("\r\n");
}

/**
 * POSIX Bash slim bootstrapper for Linux & macOS:
 * - Auto-detects Node >= 18 or downloads portable Node LTS tarball for current OS/Arch
 * - Downloads installer/engine.mjs & verifies SHA-256
 * - Auto-selects interactive browser wizard (desktop/macOS) or --headless mode (SSH server)
 */
export function buildUnixBootstrapSh(params: LauncherTemplateParams): string {
  const jbtUrl = sanitizeUrl(params.jbtUrl);
  const token = sanitizeToken(params.token);
  const productLabel = params.product.toUpperCase();

  return `#!/usr/bin/env bash
set -euo pipefail

echo ""
echo "  ============================================================"
echo "   Justxsystems ERP (${productLabel}) — Slim Online Installer"
echo "  ============================================================"
echo ""

JBT_URL="${jbtUrl}"
TOKEN="${token}"
RUNTIME_DIR="\${HOME}/.local/share/justxsystems-installer"
mkdir -p "\${RUNTIME_DIR}"

find_node() {
  if command -v node >/dev/null 2>&1; then
    local major
    major="$(node -v | sed 's/^v//' | cut -d. -f1)"
    if [ "\${major:-0}" -ge 18 ]; then
      command -v node
      return 0
    fi
  fi

  local os_name arch_name pkg_name node_bin
  os_name="$(uname -s | tr '[:upper:]' '[:lower:]')"
  arch_name="$(uname -m)"
  case "\${arch_name}" in
    x86_64|amd64) arch_name="x64" ;;
    arm64|aarch64) arch_name="arm64" ;;
  esac
  pkg_name="node-v${NODE_PORTABLE_VERSION}-\${os_name}-\${arch_name}"
  node_bin="\${RUNTIME_DIR}/\${pkg_name}/bin/node"
  if [ -x "\${node_bin}" ]; then
    echo "\${node_bin}"
    return 0
  fi

  echo "[1/3] Downloading portable Node.js runtime (\${os_name}/\${arch_name})..." >&2
  curl -fsSL "https://nodejs.org/dist/v${NODE_PORTABLE_VERSION}/\${pkg_name}.tar.gz" | tar -xz -C "\${RUNTIME_DIR}"
  echo "\${node_bin}"
}

NODE_BIN="$(find_node)"
ENGINE_PATH="\${RUNTIME_DIR}/engine.mjs"
HEADER_FILE="\${RUNTIME_DIR}/engine.headers"

echo "[2/3] Downloading verified Justxsystems installer engine..."
curl -fsSL -D "\${HEADER_FILE}" "\${JBT_URL}/api/installer/v1/engine.mjs" -o "\${ENGINE_PATH}"

EXPECTED_SHA="$(grep -i '^x-justx-sha256:' "\${HEADER_FILE}" | tail -n 1 | awk '{print $2}' | tr -d '\\r\\n' | tr '[:upper:]' '[:lower:]' || true)"
if [ -n "\${EXPECTED_SHA}" ]; then
  if command -v sha256sum >/dev/null 2>&1; then
    ACTUAL_SHA="$(sha256sum "\${ENGINE_PATH}" | awk '{print $1}' | tr '[:upper:]' '[:lower:]')"
  else
    ACTUAL_SHA="$(shasum -a 256 "\${ENGINE_PATH}" | awk '{print $1}' | tr '[:upper:]' '[:lower:]')"
  fi
  if [ "\${ACTUAL_SHA}" != "\${EXPECTED_SHA}" ]; then
    echo "ERROR: SHA-256 verification failed for installer engine!" >&2
    exit 1
  fi
  echo "      SHA-256 verified (\${ACTUAL_SHA:0:16}...)"
fi
rm -f "\${HEADER_FILE}"

MODE_FLAG="--auto-start"
if [ "$(uname -s)" = "Linux" ] && { [ -z "\${DISPLAY:-}" ] && [ -z "\${WAYLAND_DISPLAY:-}" ] || [ -n "\${SSH_CONNECTION:-}" ]; }; then
  echo "[3/3] Headless Linux server detected — running automated unattended installation..."
  MODE_FLAG="--headless"
else
  echo "[3/3] Launching futuristic ERP Setup Wizard in your browser..."
fi

EXIT_CODE=0
"\${NODE_BIN}" "\${ENGINE_PATH}" --jbt-url "\${JBT_URL}" --token "\${TOKEN}" --product "${params.product.toLowerCase()}" "\${MODE_FLAG}" "$@" || EXIT_CODE=$?

rm -f "\${ENGINE_PATH}" "\${HEADER_FILE}"
if [ "\${EXIT_CODE}" -eq 0 ]; then
  rm -rf "\${RUNTIME_DIR}"
  echo "      Cleaned up temporary installer runtime."
fi
exit "\${EXIT_CODE}"
`.replace(/\r\n/g, "\n");
}

export function buildReadmeText(platform: InstallerPlatform, params: LauncherTemplateParams): string {
  const productLabel = params.product.toUpperCase();
  const orgLine = params.organizationName ? `Organization: ${params.organizationName}\n` : "";
  const startStep =
    platform === "windows"
      ? "1. Right-click this ZIP -> Extract All (do not run it from inside the ZIP).\n2. Double-click:  Install-Justxsystems-ERP.cmd\n   (If SmartScreen appears: More info -> Run anyway.)"
      : platform === "macos"
        ? "1. Unzip this file.\n2. Right-click  Justxsystems-ERP-Setup.command  -> Open -> Open.\n   (A plain double-click is blocked by Gatekeeper for downloaded files.)"
        : "1. Extract this ZIP and open a terminal in the folder.\n2. Run:  bash justxsystems-erp-setup.sh\n   (Desktop: opens the browser wizard. SSH / no display: installs unattended in the terminal.)";

  return `Justxsystems ERP (${productLabel}) — Slim Online Installation Kit
===================================================================
${orgLine}Control Plane: ${sanitizeUrl(params.jbtUrl)}

HOW TO START (FULLY AUTOMATED):
${startStep}

WHAT HAPPENS AUTOMATICALLY:
- Verifies your JBT subscription via Ed25519 signed manifest
- Downloads verified ERP deployment files & Docker containers
- Generates cryptographic secrets & activates your license automatically
- Starts your local ERP server and opens it directly in your browser

REQUIREMENT: Docker ${platform === "linux" ? "Engine" : "Desktop"} must be installed and running.

NOTE: Your personalized bootstrap token expires in 24 hours.
If it expires, simply generate a fresh slim kit from JBT -> Subscription -> ERP Installation Kit.
`;
}

/**
 * Package a slim, personalized, cross-platform auto-starting ZIP installation kit (< 15 KB!).
 */
export function buildSlimInstallerKitZip(
  platform: InstallerPlatform,
  params: LauncherTemplateParams,
): { fileName: string; buffer: Buffer } {
  const productSlug = params.product.toUpperCase();
  const tokenMeta = JSON.stringify(
    {
      jbtUrl: sanitizeUrl(params.jbtUrl),
      token: sanitizeToken(params.token),
      product: params.product,
      organizationName: params.organizationName ?? "",
      generatedAt: new Date().toISOString(),
    },
    null,
    2,
  );

  const entries: ZipEntryInput[] = [
    { name: "install-token.json", content: tokenMeta, mode: 0o600 },
    { name: "START-HERE.txt", content: buildReadmeText(platform, params), mode: 0o644 },
  ];

  if (platform === "windows") {
    entries.unshift(
      { name: "Install-Justxsystems-ERP.cmd", content: buildWindowsAutoStartCmd(), mode: 0o755 },
      { name: "bootstrap.ps1", content: buildWindowsBootstrapPs1(params), mode: 0o644 },
    );
  } else if (platform === "macos") {
    entries.unshift({
      name: "Justxsystems-ERP-Setup.command",
      content: buildUnixBootstrapSh(params),
      mode: 0o755,
    });
  } else {
    entries.unshift({
      name: "justxsystems-erp-setup.sh",
      content: buildUnixBootstrapSh(params),
      mode: 0o755,
    });
  }

  const fileName = `Justxsystems-ERP-${productSlug}-${platform}-Setup.zip`;
  return { fileName, buffer: buildZipBuffer(entries) };
}
