#!/usr/bin/env bash
# Agentᴺ: Unified Agents Manager - one-line installer.
#   curl -fsSL https://raw.githubusercontent.com/ganeshadhikarisrinivas/agentn-unified-agents/main/install.sh | bash
# Installs the latest release into every editor it finds: VS Code, VS Code Insiders, VSCodium, Cursor, code-server.
# Pin a version with AGENTN_VERSION=2.5.0.
set -euo pipefail

REPO="ganeshadhikarisrinivas/agentn-unified-agents"
VERSION="${AGENTN_VERSION:-latest}"

say() { printf '\033[38;2;106;204;216m▸\033[0m %s\n' "$*"; }
die() { printf '\033[31m✗\033[0m %s\n' "$*" >&2; exit 1; }
command -v curl >/dev/null || die "curl is required"

if [ "$VERSION" = "latest" ]; then
  URL="https://github.com/$REPO/releases/latest/download/agentn-unified-agents.vsix"
else
  URL="https://github.com/$REPO/releases/download/v${VERSION#v}/agentn-unified-agents.vsix"
fi

TMP="$(mktemp -d)"; trap 'rm -rf "$TMP"' EXIT
VSIX="$TMP/agentn-unified-agents.vsix"
say "Downloading Agentᴺ ($VERSION)"
curl -fsSL "$URL" -o "$VSIX" || die "download failed: $URL"

EDITORS=(); REAL=()
add() {
  local c="$1" p
  p="$(command -v "$c" 2>/dev/null || true)"; [ -z "$p" ] && [ -x "$c" ] && p="$c"
  [ -z "$p" ] && return 0
  local real; real="$(readlink -f "$p" 2>/dev/null || echo "$p")"
  for e in "${REAL[@]+"${REAL[@]}"}"; do [ "$e" = "$real" ] && return 0; done
  EDITORS+=("$p"); REAL+=("$real")
}
for c in code code-insiders codium cursor code-server \
  "/Applications/Visual Studio Code.app/Contents/Resources/app/bin/code" \
  "/Applications/Cursor.app/Contents/Resources/app/bin/cursor" \
  /usr/lib/code-server/bin/code-server; do add "$c"; done

# code-server: create extensions.json if missing (upstream bug on fresh installs)
CS_EXT="${XDG_DATA_HOME:-$HOME/.local/share}/code-server/extensions"
if printf '%s\n' "${EDITORS[@]+"${EDITORS[@]}"}" | grep -q code-server; then
  mkdir -p "$CS_EXT"; [ -f "$CS_EXT/extensions.json" ] || echo "[]" > "$CS_EXT/extensions.json"
fi

[ ${#EDITORS[@]} -gt 0 ] || { cp "$VSIX" ./agentn-unified-agents.vsix; die "no editor CLI found; saved ./agentn-unified-agents.vsix - install it with: code --install-extension agentn-unified-agents.vsix"; }

OK=0
for e in "${EDITORS[@]}"; do
  say "Installing into $(basename "$e")"
  if out="$("$e" --install-extension "$VSIX" --force 2>&1)" && ! grep -qi "error" <<<"$out"; then OK=$((OK+1)); else echo "$out" >&2; fi
done
[ $OK -gt 0 ] || die "installation failed"

say "Done. Reload the editor and open the Agentᴺ icon in the activity bar."
say "Point it at your server: Settings → Agentᴺ → API URL / SSH host."
