#!/usr/bin/env python3
"""agy self-heal (source: antigravity-master/skills/agy/selfheal.py). Runs on the VPS as root.

  selfheal.py --check     report only
  selfheal.py --heal      report and fix what can be fixed from the VPS
  selfheal.py --deep      also do one short generation round trip (as a guest: never takes a chat's slot)
  selfheal.py --json      machine-readable result
A systemd timer (agy-selfheal.timer, every 10 min) runs `--heal --quiet`; incidents go to /root/logs/agy-selfheal.log.

Chain: agy (VPS) -> proxy :8085 (systemd agy-gemini-proxy) -> API :5690 relay -> WebSocket -> Mac bridge
       (launchd com.agy.llama-ws) -> gate :8081 (launchd com.agy.llm-gate) -> llama-server :8080 (launchd com.agy.local-llm).
Claude Code chats talk Anthropic Messages to the relay (VPS root) or the public relay (code-server container) directly.
The Mac side keeps itself alive with launchd; from here we can only report it.
"""
import json
import os
import subprocess
import sys
import time
import urllib.request

API = "http://127.0.0.1:5690"
LOG = "/root/logs/agy-selfheal.log"
ARGS = set(sys.argv[1:])
HEAL, DEEP, QUIET, AS_JSON = "--heal" in ARGS, "--deep" in ARGS, "--quiet" in ARGS, "--json" in ARGS
results = []


def token():
    try:
        return open("/root/.agy_api_token").read().split()[0]
    except Exception:
        return ""


def http(path, method="GET", body=None, timeout=10, base=API, auth=True):
    req = urllib.request.Request(base + path, data=json.dumps(body).encode() if body is not None else None, method=method,
                                 headers={"Content-Type": "application/json", **({"Authorization": f"Bearer {token()}"} if auth else {})})
    with urllib.request.urlopen(req, timeout=timeout) as r:
        raw = r.read()
        try:
            return r.status, json.loads(raw or b"{}")
        except Exception:
            return r.status, {"raw": raw[:200].decode("utf-8", "ignore")}


def sh(cmd, timeout=30):
    r = subprocess.run(cmd, capture_output=True, text=True, timeout=timeout)
    return r.returncode, (r.stdout + r.stderr).strip()


def record(name, ok, detail="", fixed=None):
    results.append({"check": name, "ok": ok, "detail": detail, "fixed": fixed})
    if not QUIET and not AS_JSON:
        mark = "OK  " if ok else ("FIXED" if fixed else "FAIL")
        print(f"[{mark}] {name}: {detail}")
    if (not ok or fixed) and HEAL:
        os.makedirs(os.path.dirname(LOG), exist_ok=True)
        with open(LOG, "a") as f:
            f.write(f"{time.strftime('%F %T')} {name}: {'fixed' if fixed else 'FAILED'} - {detail}\n")


def check_api():
    try:
        code, _ = http("/health", auth=False)
        record("API :5690", code == 200, f"HTTP {code}")
        return code == 200
    except Exception as e:
        if HEAL:
            sh(["systemctl", "restart", "agentn"])
            time.sleep(3)
            try:
                code, _ = http("/health", auth=False)
                record("API :5690", code == 200, f"was down ({e}); restarted agentn", fixed=code == 200)
                return code == 200
            except Exception as e2:
                record("API :5690", False, f"down after restart: {e2}")
                return False
        record("API :5690", False, str(e))
        return False


def check_proxy():
    _, active = sh(["systemctl", "is-active", "agy-gemini-proxy"])
    try:
        code, d = http("/", base="http://127.0.0.1:8085", auth=False, timeout=5)
        ok = active == "active" and code == 200
    except Exception as e:
        ok, d = False, {"error": str(e)}
    if not ok and HEAL:
        sh(["systemctl", "restart", "agy-gemini-proxy"])
        time.sleep(2)
        try:
            code, d = http("/", base="http://127.0.0.1:8085", auth=False, timeout=5)
            record("proxy :8085 (agy-gemini-proxy)", code == 200, "restarted", fixed=code == 200)
            return
        except Exception as e:
            record("proxy :8085 (agy-gemini-proxy)", False, f"still down after restart: {e}")
            return
    record("proxy :8085 (agy-gemini-proxy)", ok, f"unit {active}, ctx {d.get('effective_ctx', '?')}")


def check_mac():
    try:
        _, st = http("/v1/llm/status", timeout=20)
    except Exception as e:
        record("Mac bridge + gate", False, f"status failed: {e}")
        return None
    if st.get("state") == "offline":
        record("Mac bridge + gate", False, "Mac offline (asleep, or bridge com.agy.llama-ws down; launchd restarts it)")
        return None
    record("Mac bridge + gate", True, f"gate {st.get('gate')}, model {st.get('model')} {int(st.get('ctx') or 0) // 1024}k, {st.get('state')}")
    if st.get("state") == "loading":
        time.sleep(30)
        _, st2 = http("/v1/llm/status", timeout=20)
        record("model not stuck loading", st2.get("state") != "loading", f"still {st2.get('state')} after 30 s; see ~/logs/local_llm.err.log on the Mac")
    g = st.get("gpu") or {}
    record("GPU cap", True, f"{(g.get('wired_limit_mb') or 0) / 1024:.0f} GiB (sudoers rule {'present' if g.get('sudo_ok') else 'not installed'})")
    m = st.get("mem") or {}
    swap = (m.get("swap_used_mb") or 0) / 1024
    record("Mac swap", swap < 4, f"{swap:.1f} GiB used")
    return st


def check_sessions():
    # `ls` tidies sessions whose socket no longer answers (both session dirs)
    n = 0
    for env in ({}, {"AGY_CHAT_DIR": "/opt/sites/data/code-home/.cache/agy-chats"}):
        try:
            out = subprocess.run(["/root/.local/bin/agy-chat", "ls", "--json"], capture_output=True, text=True, timeout=15,
                                 env=dict(os.environ, **env)).stdout
            n += len(json.loads(out).get("sessions", []))
        except Exception:
            pass
    record("chat sessions", True, f"{n} live (dead sockets tidied)")


def check_deep(st):
    if not st or st.get("state") not in ("ready", "busy"):
        record("generation round trip", True, "skipped (model not loaded)")
        return
    t = time.time()
    try:
        # no chat key -> guest: the active chat's slot is saved and restored around it
        code, d = http("/v1/agy/llama/proxy/v1/chat/completions", "POST",
                       {"messages": [{"role": "user", "content": "Reply with: ok"}], "max_tokens": 8}, timeout=300, auth=False)
        ok = code == 200 and bool(d.get("choices"))
        record("generation round trip", ok, f"{time.time() - t:.1f} s")
    except Exception as e:
        record("generation round trip", False, str(e))


def main():
    if not ("--check" in ARGS or HEAL or DEEP or AS_JSON):
        print(__doc__)
        return
    if check_api():
        check_proxy()
        st = check_mac()
        check_sessions()
        if DEEP:
            check_deep(st)
    if AS_JSON:
        print(json.dumps({"ok": all(r["ok"] or r["fixed"] for r in results), "results": results}))
    sys.exit(0 if all(r["ok"] or r["fixed"] for r in results) else 1)


if __name__ == "__main__":
    main()
