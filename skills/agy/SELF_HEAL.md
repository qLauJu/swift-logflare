# Self-heal runbook (agy + Claude Code, local model)

Run `selfheal.py --check` first; `--heal` applies the VPS-side fixes; `--deep` adds one short generation.

| Symptom | Check | Fix |
| :--- | :--- | :--- |
| Panel: "Status unavailable" | `curl -s 127.0.0.1:5690/health` | `systemctl restart agentn` (selfheal does it) |
| agy local chat: `EXECUTOR_UNAVAILABLE` / 503 | `systemctl status agy-gemini-proxy`, `llm` | restart the proxy unit; if `llm` says Mac offline, wake the Mac |
| `llm`: "Mac offline" | Mac awake? `launchctl print gui/$(id -u)/com.agy.llama-ws` on the Mac | launchd restarts the bridge; `mac/install-mac.sh` reinstalls it |
| Model stuck "Loading…" | `~/logs/local_llm.err.log` on the Mac | `llm unload` then `llm load`; Inkling needs a 21+ GiB GPU cap |
| A chat waits forever | `llm` shows it **queued** | focus its terminal (or `llm resume <#>`): only the active chat runs |
| Empty answer / `EMPTY_RESPONSE` | Mac memory in `llm` | the model ran out of GPU memory: lower the context or close apps |
| Chat gone after a disconnect | `agy-chat ls` | open it again from the list: it relaunches with `--conversation` / `--resume` |
| Claude Code "prompt too long" on a local model | context in `llm` | below 100k Claude cannot compact: start a new chat or load LFM2.5 128k |

Logs: VPS `/root/logs/{gemini_proxy.log,gemini_proxy_debug.log,agy-selfheal.log}`, `journalctl -u agentn`;
Mac `~/logs/{llm_gate.log,llama_ws.log,local_llm.log,local_llm.err.log}`.
