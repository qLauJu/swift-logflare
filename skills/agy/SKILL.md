---
name: agy
description: >-
  Architecture and operations of the unified agy + Claude Code setup: terminal chats persisted with dtach, the local
  model on the Mac (llama.cpp: LFM2.5 default, Inkling) behind the agy-llm-gate (single-active-chat rule, slot
  save/restore), the VPS relay and Gemini proxy, the `llm` command, the unified chat history and self-heal.
---

# agy + Claude Code: how it fits together

Source of truth: this repository. Never edit installed copies:
`mac/install-mac.sh` (Mac), `install.sh` (editor extension).

## Chats (terminal-first)
- agy chats run on **VPS root**; Claude Code chats run in the **code-server container** (its logged-in Claude Code);
  on the Mac both run locally.
- Every chat is one **dtach** session (`agy-chat open|ls|end`): `/run/agy-chats/` (VPS root),
  `~/.cache/agy-chats/` (container / Mac). Closing the tab or losing the connection never stops the CLI.
- Recovery: a dead session is relaunched with `agy --conversation <id>` / `claude --resume <id>`.
- Terminal tabs are named `AGY · <folder> · <6-char id>`; `llm` shows the same id.

## Local model (Mac)
```
agy (VPS) -> proxy :8085 (systemd agy-gemini-proxy, Gemini -> OpenAI) ─┐
Claude Code -> Anthropic Messages ─────────────────────────────────────┤
                    API :5690 /v1/agy/llama/proxy (relay) -> WebSocket -> bridge com.agy.llama-ws (Mac)
                    -> gate 127.0.0.1:8081 (com.agy.llm-gate) -> llama-server 127.0.0.1:8080 (com.agy.local-llm, -np 1)
```
- Models: LFM2.5 24B A2B (16k-128k; 128k full = ~100 s first token), Inkling 2 Mini (16k-64k, low-memory flags).
- **Single-active-chat rule** (gate): only the chat you are in runs. It becomes active when you focus its terminal,
  send it a message, open it, or `llm resume <chat>`. Others are suspended (KV state saved to
  `~/models/slots/<model>-<ctx>/`, restore ~0.02-0.1 s) or queued (never an error). Chat key = `/c/<key>/` URL prefix.
- Lock pins model + context. A client that leaves cancels its request on the Mac (relay `cancel`).
- Claude Code on a local model: `CLAUDE_CODE_AUTO_COMPACT_WINDOW=<ctx>` at >= 100k, otherwise
  `DISABLE_COMPACT=1` + `CLAUDE_CODE_MAX_CONTEXT_TOKENS=<ctx>`.

## Commands
- `llm` — chats on the local model: **Suspend** (free compute, keep state), **Release** (drop state), **End chat**
  (stop the CLI), **Unload model**; also `llm load lfm25 128k`, `llm lock on|off`, `llm gpu 20|21|22`.
- `agy-chat ls` — chat sessions. `agy-local-exec` / `claude-local-exec` — executors for the hybrid orchestrators.

## API (VPS, token in /root/.agy_api_token)
`/v1/llm/{status,load,unload,lock,gpu-cap,activate}`, `/v1/llm/chats/<key>/{suspend,release,resume,end}`,
`/v1/chats` (agy + Claude, every device), `/v1/chats/claude/{upload,<id>,<id>/prepare}`, `/v1/chats/{rename,delete}`.

## Self-heal
`python3 /root/.gemini/antigravity-cli/skills/agy/selfheal.py --check | --heal | --deep | --json`
(timer `agy-selfheal.timer`, every 10 min, log `/root/logs/agy-selfheal.log`). See SELF_HEAL.md.
