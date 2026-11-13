#!/bin/zsh
# Install / update the Mac side from the source tree (run on the Mac). Idempotent.
#   usage: install-mac.sh <source-dir>      (a checkout of this repo)
# Installed files are generated from the source and never edited by hand.
set -eu
SRC="${1:?source dir}"
BIN="$HOME/.local/bin"; LA="$HOME/Library/LaunchAgents"; DOM="gui/$(id -u)"
mkdir -p "$BIN" "$LA" "$HOME/logs" "$HOME/models/slots" "$HOME/.config/agy-llm"
for f in agy-llm-gate agy-llama-ws serve-local-llm; do install -m 755 "$SRC/mac/$f" "$BIN/$f"; done
# dtach (chat persistence for Mac terminals): Homebrew if present, else built once from upstream source
if ! command -v dtach >/dev/null 2>&1 && [[ ! -x "$BIN/dtach" ]]; then
  if command -v brew >/dev/null 2>&1; then brew install dtach; fi
fi
if ! command -v dtach >/dev/null 2>&1 && [[ ! -x "$BIN/dtach" ]]; then
  B="$(mktemp -d)"
  curl -fsSL https://github.com/crigler/dtach/archive/refs/tags/v0.9.tar.gz | tar -xz -C "$B"
  (cd "$B/dtach-0.9" && ./configure >/dev/null && make >/dev/null) && install -m 755 "$B/dtach-0.9/dtach" "$BIN/dtach"
  rm -rf "$B"
  echo "dtach: $("$BIN/dtach" --help 2>&1 | head -1)"
fi
for f in llm agy-chat claude-local-exec agy-local-exec; do install -m 755 "$SRC/bin/$f" "$BIN/$f"; done
mkdir -p "$HOME/.gemini/config/agents" && install -m 644 "$SRC/agents/agy-local-orchestrator.md" "$HOME/.gemini/config/agents/local-orchestrator.md"
mkdir -p "$HOME/.claude/agents" && install -m 644 "$SRC"/agents/claude/*.md "$HOME/.claude/agents/"
install -m 644 "$SRC/mac/ctxstress.py" "$HOME/models/ctxstress.py"
# local-llm-model: kept as a shortcut, now a Load through the gate
cat > "$BIN/local-llm-model" <<'EOS'
#!/bin/zsh
# usage: local-llm-model [lfm25|inkling] [ctx]   (no argument = show current). Same as: llm load <model> [ctx]
[[ -z "${1:-}" ]] && exec "$HOME/.local/bin/llm" status
exec "$HOME/.local/bin/llm" load "$@"
EOS
chmod 755 "$BIN/local-llm-model"

# Gemini->OpenAI proxy for local agy chats on the Mac (-> gate); same file as the VPS proxy
mkdir -p "$HOME/.local/share/agy"
install -m 644 "$SRC/gemini_openai_proxy.py" "$HOME/.local/share/agy/gemini_openai_proxy.py"
for n in llm-gate llama-ws gemini-proxy; do
  sed "s#__HOME__#$HOME#g" "$SRC/mac/com.agy.$n.plist" > "$LA/com.agy.$n.plist"
done

# the bridge used to be started by hand: stop that instance so launchd owns the only one
if [[ -f /tmp/agy-llama-ws.lock ]]; then
  old="$(head -1 /tmp/agy-llama-ws.lock 2>/dev/null || true)"
  if [[ -n "$old" ]] && ! launchctl print "$DOM/com.agy.llama-ws" 2>/dev/null | grep -q "pid = $old"; then
    kill "$old" 2>/dev/null || true; sleep 1
  fi
fi

for n in llm-gate llama-ws gemini-proxy; do
  launchctl bootout "$DOM/com.agy.$n" 2>/dev/null || true
  launchctl bootstrap "$DOM" "$LA/com.agy.$n.plist"
done
# restart the model server so the new serve-local-llm (slot path, 128k cap) is used
if launchctl print "$DOM/com.agy.local-llm" >/dev/null 2>&1; then
  launchctl kickstart -k "$DOM/com.agy.local-llm"
fi
for _ in {1..60}; do curl -sf --max-time 1 http://127.0.0.1:8081/agy/status >/dev/null && break; sleep 0.5; done
for _ in {1..120}; do curl -sf --max-time 1 http://127.0.0.1:8080/health >/dev/null && break; sleep 1; done
echo "gate:   $(launchctl print $DOM/com.agy.llm-gate | grep -m1 'state =' | xargs)"
echo "bridge: $(launchctl print $DOM/com.agy.llama-ws | grep -m1 'state =' | xargs)"
echo "proxy:  $(curl -s --max-time 3 http://127.0.0.1:8085/ | head -c 60)"
echo "model:  $(curl -s --max-time 2 http://127.0.0.1:8080/health)"
