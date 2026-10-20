<div align="center">

# Agentᴺ

### Unified agents manager *for agy and Claude Code*

One sidebar to launch, resume and steer your coding agents, with one chat history across every device and real controls for the local model behind them.

[![Release](https://img.shields.io/github/v/release/ganeshadhikarisrinivas/agentn-unified-agents?style=flat-square&color=0A0A0C&labelColor=0A0A0C&logo=github&logoColor=6ACCD8)](https://github.com/ganeshadhikarisrinivas/agentn-unified-agents/releases/latest)
[![Licence](https://img.shields.io/badge/licence-Apache_2.0-0A0A0C?style=flat-square&labelColor=0A0A0C&logoColor=6ACCD8)](LICENSE)
[![Works in](https://img.shields.io/badge/works_in-VS_Code_·_code--server_·_Cursor_·_VSCodium-0A0A0C?style=flat-square&labelColor=0A0A0C)](#install)

</div>

## Install

One line, for every editor on the machine (VS Code, Insiders, VSCodium, Cursor, code-server):

```bash
curl -fsSL https://raw.githubusercontent.com/ganeshadhikarisrinivas/agentn-unified-agents/main/install.sh | bash
```

Pin a version with `AGENTN_VERSION=2.5.0`, or download the `.vsix` from [Releases](https://github.com/ganeshadhikarisrinivas/agentn-unified-agents/releases) and run `code --install-extension agentn-unified-agents.vsix`.

## What it does

| | |
| :-- | :-- |
| **Two CLIs, one panel** | Start a chat in **agy** or **Claude Code** from the same sidebar; switch per chat. |
| **Chats that survive** | Every chat runs in a `dtach` session on its host: close the tab or lose Wi-Fi and it keeps going; reopen to reattach. |
| **One history** | agy and Claude chats from Mac, iPad and Linux in one list, with CLI and device badges. |
| **Local models** | Load, lock and unload a llama.cpp model (e.g. LFM2.5, Inkling), set context size, and see live status. |
| **GPU memory cap** | On Apple silicon, read and set `iogpu.wired_limit_mb` from the panel. |
| **Hybrid planning** | `local-orchestrator`: a cloud planner hands the work to a free local executor. |
| **Self-heal** | A timer checks the proxy, relay and model server and restarts what is down. |

## How it fits together

```
 editor (VS Code / code-server)
   └─ Agentᴺ sidebar ──► agy-chat (dtach) ──► agy | claude
                              │
                              └─► local model gate ──► llama.cpp (OpenAI + Anthropic APIs)
```

| Path | Purpose |
| :-- | :-- |
| `extension.js`, `webview.js` | The editor extension |
| `bin/` | `agy-chat` (persistent chats), `llm` (model control), local executors |
| `mac/` | Apple-silicon side: model gate, llama.cpp launcher, launchd plists, `install-mac.sh` |
| `gemini_openai_proxy.py` | Lets agy talk to any OpenAI-compatible local model |
| `systemd/`, `skills/agy/` | Server units and the self-heal skill |
| `agents/` | `local-orchestrator` agent for agy and Claude Code |

## Configure

Settings → **Agentᴺ**:

- `antigravity.apiUrl`: your Agentᴺ API server (chat history and relay).
- `antigravity.sshHost`: SSH host or alias that runs your chats (default alias `agentn-vps`).
- `antigravity.executionTarget`: `auto`, `local` or `ssh`.
- `antigravity.vpsFolders`: extra server folders offered as workspaces.

Your access token is stored in the editor's secret storage, never in settings.

## Contributing

Issues and pull requests are welcome. By contributing you agree your work is licensed under Apache 2.0 (section 5 of the licence). Please sign off commits (`git commit -s`).

## Licence

[Apache License 2.0](LICENSE). Copyright 2026 Ganesh Adhikari Srinivas and the Agentᴺ contributors.
