#!/usr/bin/env bash
set -euo pipefail

# One-line installer for antigravity-memory (Google Antigravity plugin).
# Usage:
#   curl -fsSL https://raw.githubusercontent.com/Frisk239/antigravity-memory/main/scripts/install.sh | bash
#   curl -fsSL https://raw.githubusercontent.com/Frisk239/antigravity-memory/main/scripts/install.sh | bash -s -- --uninstall

REPO="${ANTIGRAVITY_MEMORY_REPO:-Frisk239/antigravity-memory}"
BRANCH="${ANTIGRAVITY_MEMORY_BRANCH:-main}"
FLAG="--install"

for arg in "$@"; do
  case "$arg" in
    --uninstall|--status|--install)
      FLAG="$arg"
      ;;
  esac
done

info() { printf '\033[36m[antigravity-memory]\033[0m %s\n' "$1"; }
ok()   { printf '\033[32m[antigravity-memory]\033[0m %s\n' "$1"; }
err()  { printf '\033[31m[antigravity-memory]\033[0m %s\n' "$1" >&2; }

if ! command -v node >/dev/null 2>&1; then
  err "Node.js >= 20 is required. Install it from https://nodejs.org/ and re-run."
  exit 1
fi

NODE_MAJOR="$(node -p 'process.versions.node.split(".")[0]' 2>/dev/null || echo 0)"
if [ "$NODE_MAJOR" -lt 20 ]; then
  err "Detected Node.js $(node -v), but Node.js >= 20 is required."
  exit 1
fi

TMP_DIR="$(mktemp -d 2>/dev/null || mktemp -d -t ag-mem-install)"
cleanup() { rm -rf "$TMP_DIR"; }
trap cleanup EXIT

REPO_DIR=""
TAR_URL="https://github.com/${REPO}/archive/refs/heads/${BRANCH}.tar.gz"

info "Downloading ${REPO} (${BRANCH})..."
if command -v curl >/dev/null 2>&1 && command -v tar >/dev/null 2>&1; then
  if curl -fsSL "$TAR_URL" | tar -xz -C "$TMP_DIR"; then
    REPO_DIR="$(find "$TMP_DIR" -mindepth 1 -maxdepth 1 -type d | head -n 1)"
  fi
fi

if [ -z "$REPO_DIR" ] && command -v git >/dev/null 2>&1; then
  info "Archive download failed; falling back to git clone..."
  git clone --depth 1 --branch "$BRANCH" "https://github.com/${REPO}.git" "${TMP_DIR}/repo"
  REPO_DIR="${TMP_DIR}/repo"
fi

if [ -z "$REPO_DIR" ] || [ ! -f "${REPO_DIR}/src/install-plugin.mjs" ]; then
  err "Failed to download ${REPO}. Ensure curl+tar or git is available."
  exit 1
fi

info "Running installer (${FLAG})..."
node "${REPO_DIR}/src/install-plugin.mjs" "$FLAG"

if [ "$FLAG" = "--install" ]; then
  echo ""
  ok "Installation complete! Restart Antigravity, then open Settings -> 记忆管理."
  printf '  Tip: For the Settings UI panel, launch Antigravity with --remote-debugging-port=0.\n'
fi
