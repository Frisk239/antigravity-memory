#Requires -Version 5.1
<#
.SYNOPSIS
  One-line installer for antigravity-memory (Google Antigravity plugin).
.EXAMPLE
  irm https://raw.githubusercontent.com/Frisk239/antigravity-memory/main/scripts/install.ps1 | iex
#>
param(
  [string]$Repo = 'Frisk239/antigravity-memory',
  [string]$Branch = 'main',
  [switch]$Uninstall,
  [switch]$Status
)

$ErrorActionPreference = 'Stop'

function Write-Info([string]$Msg) { Write-Host "[antigravity-memory] $Msg" -ForegroundColor Cyan }
function Write-Ok([string]$Msg)   { Write-Host "[antigravity-memory] $Msg" -ForegroundColor Green }
function Write-Err([string]$Msg)  { Write-Host "[antigravity-memory] $Msg" -ForegroundColor Red }

# 1. Verify Node.js >= 20
$nodeCmd = Get-Command node -ErrorAction SilentlyContinue
if (-not $nodeCmd) {
  Write-Err 'Node.js >= 20 is required. Install it from https://nodejs.org/ and re-run.'
  exit 1
}
$nodeVerRaw = (& node -v).Trim()
$nodeMajor = 0
if ($nodeVerRaw -match '^v(\d+)') { $nodeMajor = [int]$Matches[1] }
if ($nodeMajor -lt 20) {
  Write-Err "Detected Node.js $nodeVerRaw, but Node.js >= 20 is required."
  exit 1
}

# 2. Download repository archive into a clean temp folder (no git required)
$tmpRoot = Join-Path ([System.IO.Path]::GetTempPath()) ("ag-mem-install-" + [Guid]::NewGuid().ToString('N').Substring(0, 8))
New-Item -ItemType Directory -Path $tmpRoot -Force | Out-Null

try {
  $zipUrl = "https://github.com/$Repo/archive/refs/heads/$Branch.zip"
  $zipPath = Join-Path $tmpRoot 'repo.zip'
  $extractDir = Join-Path $tmpRoot 'src'
  $repoDir = $null

  Write-Info "Downloading $Repo ($Branch)..."
  try {
    [Net.ServicePointManager]::SecurityProtocol = [Net.SecurityProtocolType]::Tls12
    Invoke-WebRequest -Uri $zipUrl -OutFile $zipPath -UseBasicParsing
    Expand-Archive -Path $zipPath -DestinationPath $extractDir -Force
    $firstDir = Get-ChildItem -Path $extractDir -Directory | Select-Object -First 1
    if ($firstDir) { $repoDir = $firstDir.FullName }
  } catch {
    $gitCmd = Get-Command git -ErrorAction SilentlyContinue
    if ($gitCmd) {
      Write-Info 'Archive download failed; falling back to git clone...'
      & git clone --depth 1 --branch $Branch "https://github.com/$Repo.git" $extractDir
      if ($LASTEXITCODE -eq 0) { $repoDir = $extractDir }
    } else {
      throw
    }
  }

  if (-not $repoDir -or -not (Test-Path (Join-Path $repoDir 'src\install-plugin.mjs'))) {
    throw 'Downloaded archive is missing src/install-plugin.mjs.'
  }

  $flag = '--install'
  if ($Uninstall) { $flag = '--uninstall' }
  elseif ($Status) { $flag = '--status' }

  Write-Info "Running installer ($flag)..."
  & node (Join-Path $repoDir 'src\install-plugin.mjs') $flag
  if ($LASTEXITCODE -ne 0) {
    exit $LASTEXITCODE
  }

  if (-not $Uninstall -and -not $Status) {
    Write-Host ''
    Write-Ok 'Installation complete! Restart Antigravity, then open Settings -> 记忆管理.'
    Write-Host '  Tip: For the Settings UI panel, launch Antigravity with --remote-debugging-port=0.' -ForegroundColor DarkGray
  }
} finally {
  if (Test-Path $tmpRoot) {
    Remove-Item -Path $tmpRoot -Recurse -Force -ErrorAction SilentlyContinue
  }
}
