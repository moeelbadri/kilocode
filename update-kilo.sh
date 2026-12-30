#!/usr/bin/env bash
# Rebuild and deploy Kilo CLI from this checkout without losing local edits.
# Usage: ./update-kilo.sh [--no-pull] [--no-restart]
set -euo pipefail

REPO="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
PKG_DIR="$REPO/packages/opencode"
ARTIFACT="$PKG_DIR/dist/@kilocode/cli-linux-x64"
INSTALL_DIR="/usr/local/lib/kilo"
BACKUP_DIR="/usr/local/lib/kilo.old"
STAGE_DIR="/usr/local/lib/kilo.new"
BIN_LINK="/usr/local/bin/kilo"
NPM_PKG="/www/server/nodejs/v24.11.0/lib/node_modules/@kilocode/cli"
REMOTE_SESSIONS="/root/.local/share/kilo/storage/remote-attached"

REMOTE="${KILO_UPDATE_REMOTE:-origin}"
BRANCH="${KILO_UPDATE_BRANCH:-main}"
PULL=1
RESTART=1

for arg in "$@"; do
  case "$arg" in
    --no-pull) PULL=0 ;;
    --no-restart) RESTART=0 ;;
    -h|--help)
      cat <<EOF
Usage: $0 [--no-pull] [--no-restart]

  --no-pull     Build the current working tree without fetching/reconciling $REMOTE/$BRANCH
  --no-restart  Install the binary but do not restart kilo-daemon/kilo-remote

Uncommitted tracked edits are stashed before updating and re-applied afterwards.
A backup patch is written to /root/kilo-local-edits-<timestamp>.patch.
The previous deployment is kept at $BACKUP_DIR for rollback.
EOF
      exit 0
      ;;
    *)
      echo "Unknown option: $arg (use --help)" >&2
      exit 2
      ;;
  esac
done

log() { printf '[kilo-update] %s\n' "$*"; }
die() { printf '[kilo-update] ERROR: %s\n' "$*" >&2; exit 1; }

[ "$(id -u)" -eq 0 ] || die "run as root (needed for /usr/local and systemd)"
[ -d "$REPO/.git" ] || die "not a git checkout: $REPO"
[ -f "$REPO/script/kilocode/bun.json" ] || die "missing script/kilocode/bun.json"

STASHED=0
PATCH_FILE=""
TMP_DIR=""

cleanup() {
  local code=$?
  if [ "$code" -ne 0 ] && [ "$STASHED" -eq 1 ]; then
    log "restoring local edits from stash"
    git -C "$REPO" stash pop >/dev/null 2>&1 || true
  fi
  if [ -n "$TMP_DIR" ]; then rm -rf "$TMP_DIR"; fi
}
trap cleanup EXIT

restore_stash() {
  if [ "$STASHED" -eq 1 ]; then
    STASHED=0
    log "re-applying local edits"
    if ! git -C "$REPO" stash pop; then
      die "local edits did not apply cleanly; patch saved at $PATCH_FILE (stash kept in git stash list)"
    fi
  fi
}

cd "$REPO"

if [ "$PULL" -eq 1 ]; then
  if ! git diff --quiet || ! git diff --cached --quiet; then
    PATCH_FILE="/root/kilo-local-edits-$(date +%Y%m%d-%H%M%S).patch"
    git diff HEAD > "$PATCH_FILE"
    log "saved local edits to $PATCH_FILE"
    git stash push -m "kilo-local-update $(date -Iseconds)" >/dev/null
    STASHED=1
  fi

  log "fetching $REMOTE/$BRANCH"
  git fetch "$REMOTE" "$BRANCH"

  CURRENT_BRANCH="$(git symbolic-ref --short HEAD)"
  if [ "$CURRENT_BRANCH" = "$BRANCH" ]; then
    log "fast-forwarding $BRANCH to $REMOTE/$BRANCH"
    if ! git merge --ff-only "$REMOTE/$BRANCH"; then
      restore_stash
      die "cannot fast-forward $BRANCH (local commits exist); rebase manually and rerun"
    fi
  else
    log "rebasing $CURRENT_BRANCH onto $REMOTE/$BRANCH"
    if ! git rebase "$REMOTE/$BRANCH"; then
      git rebase --abort >/dev/null 2>&1 || true
      restore_stash
      die "rebase failed; resolve conflicts and rerun with --no-pull"
    fi
  fi

  restore_stash
fi

# --- Resolve the pinned Bun runtime required by packages/opencode/script/build.ts ---
BUN_JSON="$REPO/script/kilocode/bun.json"
read -r BUN_VERSION BUN_REVISION TARBALL INTEGRITY < <(
  node --input-type=commonjs -e '
    const fs = require("fs")
    const m = JSON.parse(fs.readFileSync(process.argv[1], "utf8"))
    const os = process.platform === "win32" ? "windows" : process.platform
    const arch = process.arch
    let slug = `${os}-${arch}`
    if (arch === "x64") {
      let avx2 = true
      try { avx2 = /(^|\s)avx2(\s|$)/i.test(fs.readFileSync("/proc/cpuinfo", "utf8")) } catch { avx2 = false }
      if (!avx2 && m.artifacts[`${slug}-baseline`]) slug = `${slug}-baseline`
    }
    const item = m.artifacts[slug] || m.artifacts[`${os}-${arch}`]
    if (!item) process.exit(1)
    console.log([m.version, m.revision, item.tarball, item.integrity].join("\t"))
  ' "$BUN_JSON"
) || die "could not resolve pinned Bun artifact from $BUN_JSON"
[ -n "${BUN_VERSION:-}" ] || die "empty Bun pin resolution"

BUN_CACHE="/root/.cache/kilo-bun/$BUN_VERSION"
BUN_BIN="${KILO_BUN_BIN:-}"

if [ -z "$BUN_BIN" ]; then
  if command -v bun >/dev/null 2>&1 && [ "$(bun --version 2>/dev/null || true)" = "$BUN_VERSION" ]; then
    BUN_BIN="$(command -v bun)"
  elif [ -x "$BUN_CACHE/bun" ] && [ "$("$BUN_CACHE/bun" --version 2>/dev/null || true)" = "$BUN_VERSION" ]; then
    BUN_BIN="$BUN_CACHE/bun"
  else
    log "downloading pinned Bun $BUN_VERSION"
    mkdir -p "$BUN_CACHE"
    TMP_DIR="$(mktemp -d)"
    TGZ="$TMP_DIR/bun.tgz"
    curl -fsSL --retry 3 "$TARBALL" -o "$TGZ" || die "failed to download $TARBALL"
    node --input-type=commonjs -e '
      const fs = require("fs"), crypto = require("crypto")
      const bytes = fs.readFileSync(process.argv[1])
      const actual = "sha512-" + crypto.createHash("sha512").update(bytes).digest("base64")
      if (actual !== process.argv[2]) process.exit(1)
    ' "$TGZ" "$INTEGRITY" || die "Bun checksum mismatch"
    tar -xzf "$TGZ" -C "$TMP_DIR" --strip-components=2 package/bin/bun || die "failed to extract Bun"
    install -m 755 "$TMP_DIR/bun" "$BUN_CACHE/bun"
    BUN_BIN="$BUN_CACHE/bun"
  fi
fi

[ -x "$BUN_BIN" ] || die "Bun executable not found: $BUN_BIN"
[ "$("$BUN_BIN" --version 2>/dev/null || true)" = "$BUN_VERSION" ] || die "Bun version mismatch (expected $BUN_VERSION)"
log "using Bun $BUN_VERSION ($BUN_BIN)"

# --- Build ---
log "building Kilo CLI from $REPO"
(
  cd "$PKG_DIR"
  env KILO_SKIP_BUNDLED_BWRAP="${KILO_SKIP_BUNDLED_BWRAP:-1}" "$BUN_BIN" run script/build.ts --single --skip-install
)

[ -x "$ARTIFACT/bin/kilo" ] || die "build artifact missing: $ARTIFACT/bin/kilo"
BUILT_VERSION="$("$ARTIFACT/bin/kilo" --version 2>/dev/null || true)"
log "built version: ${BUILT_VERSION:-unknown}"

# --- Install atomically with backup ---
log "installing to $INSTALL_DIR"
rm -rf "$STAGE_DIR"
mkdir -p "$STAGE_DIR"
cp -a "$ARTIFACT/bin"/. "$STAGE_DIR"/
find "$STAGE_DIR" -name '*.map' -delete
chmod 755 "$STAGE_DIR/kilo"

rm -rf "$BACKUP_DIR"
if [ -d "$INSTALL_DIR" ]; then
  mv "$INSTALL_DIR" "$BACKUP_DIR"
fi
mv "$STAGE_DIR" "$INSTALL_DIR"
ln -sfn "$INSTALL_DIR/kilo" "$BIN_LINK"

if [ -d "$NPM_PKG/bin" ]; then
  if [ -d "$INSTALL_DIR/tree-sitter" ]; then
    rm -rf "$NPM_PKG/bin/tree-sitter"
    mkdir -p "$NPM_PKG/bin/tree-sitter"
    cp -a "$INSTALL_DIR/tree-sitter/." "$NPM_PKG/bin/tree-sitter/"
  fi
  ln -sfn "$BIN_LINK" "$NPM_PKG/bin/.kilo"
fi

if ! "$BIN_LINK" --version >/dev/null 2>&1; then
  log "new binary failed version check; rolling back"
  rm -rf "$INSTALL_DIR"
  if [ -d "$BACKUP_DIR" ]; then mv "$BACKUP_DIR" "$INSTALL_DIR"; fi
  ln -sfn "$INSTALL_DIR/kilo" "$BIN_LINK"
  die "deployment rolled back"
fi
log "installed version: $("$BIN_LINK" --version 2>/dev/null || true)"

# --- Restart services ---
if [ "$RESTART" -eq 1 ]; then
  if command -v systemctl >/dev/null 2>&1; then
    COUNT=0
    if [ -d "$REMOTE_SESSIONS" ]; then
      COUNT="$(find "$REMOTE_SESSIONS" -type f -name '*.json' | wc -l | tr -d ' ')"
    fi
    log "persisted remote sessions before restart: $COUNT"
    if [ "$COUNT" -gt 0 ]; then
      find "$REMOTE_SESSIONS" -type f -name '*.json' -printf '  %f\n' | sed 's/\.json$//'
    else
      log "WARNING: no persisted remote-attached sessions; any active cloud chat may become read-only after restart"
    fi

    log "restarting kilo-daemon and kilo-remote"
    systemctl daemon-reload
    systemctl restart kilo-daemon.service
    systemctl restart kilo-remote.service
    sleep 2
    systemctl is-active --quiet kilo-daemon.service || die "kilo-daemon.service is not active"
    systemctl is-active --quiet kilo-remote.service || die "kilo-remote.service is not active"
    journalctl -u kilo-remote.service -n 12 --no-pager || true
  else
    log "systemctl not found; skipping service restart"
  fi
fi

log "done (previous build kept at $BACKUP_DIR)"
