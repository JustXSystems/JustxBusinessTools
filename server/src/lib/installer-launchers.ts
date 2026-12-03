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

/**
 * Windows uninstaller launcher shipped in the kit: downloads the verified engine from JBT Online and runs
 * `engine.mjs --uninstall` (no token needed). Offline-capable copies are also written into the install folder.
 */
export function buildWindowsUninstallPs1(params: Pick<LauncherTemplateParams, "jbtUrl">): string {
  const jbtUrl = sanitizeUrl(params.jbtUrl);
  return `param([string]$InstallDir = (Join-Path $env:USERPROFILE "Justxsystems-ERP"))
$ErrorActionPreference = "Stop"
[Net.ServicePointManager]::SecurityProtocol = [Net.SecurityProtocolType]::Tls12
$JbtUrl = "${jbtUrl}"
$Work = Join-Path $env:TEMP ("justx-uninstall-" + [guid]::NewGuid().ToString("N"))
New-Item -ItemType Directory -Force -Path $Work | Out-Null
$ExitCode = 0
try {
  $local = Join-Path $InstallDir ".installer\\engine.mjs"
  $Engine = Join-Path $Work "engine.mjs"
  if (Test-Path $local) {
    Copy-Item $local $Engine -Force
  } else {
    $Resp = Invoke-WebRequest -Uri "$JbtUrl/api/installer/v1/engine.mjs" -OutFile $Engine -PassThru -UseBasicParsing
    $Expected = $Resp.Headers["X-Justx-SHA256"]
    if ($Expected -and ((Get-FileHash $Engine -Algorithm SHA256).Hash.ToLower() -ne ("$Expected").Trim().ToLower())) {
      throw "Installer engine SHA-256 verification failed."
    }
  }
  $Node = $null
  $cmd = Get-Command node -ErrorAction SilentlyContinue
  if ($cmd) { try { if ([int]((& $cmd.Source -v).Trim().TrimStart("v").Split(".")[0]) -ge 18) { $Node = $cmd.Source } } catch {} }
  if (-not $Node) {
    Write-Host "Downloading portable Node.js (temporary)..." -ForegroundColor Yellow
    $arch = if ($env:PROCESSOR_ARCHITECTURE -eq "ARM64") { "arm64" } else { "x64" }
    $pkg = "node-v${NODE_PORTABLE_VERSION}-win-$arch"
    $zip = Join-Path $Work "node.zip"
    Invoke-WebRequest -Uri "https://nodejs.org/dist/v${NODE_PORTABLE_VERSION}/$pkg.zip" -OutFile $zip -UseBasicParsing
    Expand-Archive -Path $zip -DestinationPath $Work -Force
    $Node = Join-Path $Work "$pkg\\node.exe"
  }
  & $Node $Engine --uninstall --install-dir $InstallDir
  if ($LASTEXITCODE -ne $null) { $ExitCode = $LASTEXITCODE }
} finally {
  Set-Location $env:TEMP
  Remove-Item $Work -Recurse -Force -ErrorAction SilentlyContinue
}
Write-Host ""
Read-Host "Press Enter to close"
exit $ExitCode
`;
}

export function buildWindowsUninstallCmd(): string {
  return [
    "@echo off",
    "title Justxsystems ERP - Uninstall",
    'copy /y "%~dp0uninstall.ps1" "%TEMP%\\justx-uninstall-kit.ps1" >nul',
    'start "Justxsystems ERP - Uninstall" powershell -NoProfile -ExecutionPolicy Bypass -File "%TEMP%\\justx-uninstall-kit.ps1"',
    "exit",
    "",
  ].join("\r\n");
}

export function buildUnixUninstallSh(params: Pick<LauncherTemplateParams, "jbtUrl">): string {
  const jbtUrl = sanitizeUrl(params.jbtUrl);
  return `#!/usr/bin/env bash
set -euo pipefail
JBT_URL="${jbtUrl}"
INSTALL_DIR="\${1:-\${HOME}/justxsystems-erp}"
WORK="$(mktemp -d)"
trap 'cd /; rm -rf "\${WORK}"' EXIT
if [ -f "\${INSTALL_DIR}/.installer/engine.mjs" ]; then
  cp "\${INSTALL_DIR}/.installer/engine.mjs" "\${WORK}/engine.mjs"
else
  curl -fsSL "\${JBT_URL}/api/installer/v1/engine.mjs" -o "\${WORK}/engine.mjs"
fi
if ! command -v node >/dev/null 2>&1 || [ "$(node -v | sed 's/^v//' | cut -d. -f1)" -lt 18 ]; then
  echo "Node.js 18+ is required to run the uninstaller (https://nodejs.org)." >&2
  exit 1
fi
cd "\${WORK}"
node "\${WORK}/engine.mjs" --uninstall --install-dir "\${INSTALL_DIR}"
`.replace(/\r\n/g, "\n");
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

TO UNINSTALL: run the Uninstall launcher in this kit (or the one inside your install folder). It can keep your
data, or remove everything (database backed up first) and releases your license so a re-install activates cleanly.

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
      { name: "Uninstall-Justxsystems-ERP.cmd", content: buildWindowsUninstallCmd(), mode: 0o755 },
      { name: "uninstall.ps1", content: buildWindowsUninstallPs1(params), mode: 0o644 },
    );
  } else if (platform === "macos") {
    entries.unshift(
      { name: "Justxsystems-ERP-Setup.command", content: buildUnixBootstrapSh(params), mode: 0o755 },
      { name: "Justxsystems-ERP-Uninstall.command", content: buildUnixUninstallSh(params), mode: 0o755 },
    );
  } else {
    entries.unshift(
      { name: "justxsystems-erp-setup.sh", content: buildUnixBootstrapSh(params), mode: 0o755 },
      { name: "justxsystems-erp-uninstall.sh", content: buildUnixUninstallSh(params), mode: 0o755 },
    );
  }

  const fileName = `Justxsystems-ERP-${productSlug}-${platform}-Setup.zip`;
  return { fileName, buffer: buildZipBuffer(entries) };
}
