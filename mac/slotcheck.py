"""Slot save/restore check (source: antigravity-master/mac/slotcheck.py).
usage: slotcheck.py <model.gguf> <ctx> [extra llama-server args...]
Starts a test llama-server on :8090 with --slot-save-path, fills the slot (~N tokens), saves it, erases it,
restores it and checks that the next request reuses the cache (prompt_n small) instead of re-reading everything."""
import json, os, subprocess, sys, tempfile, time, urllib.request

SERVER = os.path.expanduser("~/llama.cpp/llama-b12800/llama-server")
BASE = "http://127.0.0.1:8090"
model, ctx, extra = os.path.expanduser(sys.argv[1]), int(sys.argv[2]), sys.argv[3:]
slots = tempfile.mkdtemp(prefix="slotcheck-")
out = {"model": os.path.basename(model), "ctx": ctx}


def post(path, body, timeout=900):
    req = urllib.request.Request(BASE + path, data=json.dumps(body).encode(), headers={"Content-Type": "application/json"})
    t = time.time()
    with urllib.request.urlopen(req, timeout=timeout) as r:
        return json.loads(r.read()), round(time.time() - t, 2)


proc = subprocess.Popen([SERVER, "-m", model, "--jinja", "-c", str(ctx), "-ngl", "99", "-fa", "on", "-np", "1",
                         "--host", "127.0.0.1", "--port", "8090", "--slot-save-path", slots, "--reasoning-budget", "0"] + extra,
                        stdout=open(os.path.expanduser("~/logs/slotcheck.log"), "w"), stderr=subprocess.STDOUT)
try:
    for _ in range(300):
        try:
            if json.load(urllib.request.urlopen(BASE + "/health", timeout=2)).get("status") == "ok":
                break
        except Exception:
            pass
        time.sleep(1)
    filler = "\n".join("Line %d: the quick brown fox %d jumps over %d lazy dogs." % (i, i * 7, i * 3) for i in range(int(os.environ.get("LINES", "700"))))
    msgs = [{"role": "user", "content": filler + "\n\nWhat number follows 'Line 5: the quick brown fox'? Answer with the number only."}]
    r1, t1 = post("/v1/chat/completions", {"messages": msgs, "max_tokens": 16})
    out["fill_prompt_n"] = r1.get("timings", {}).get("prompt_n")
    out["fill_s"] = t1
    msgs2 = msgs + [{"role": "assistant", "content": r1["choices"][0]["message"].get("content") or ""},
                    {"role": "user", "content": "And for Line 9? Number only."}]

    sv, ts = post("/slots/0?action=save", {"filename": "chatA.bin"})
    out["save_s"] = ts
    out["save_resp"] = {k: sv.get(k) for k in ("n_saved", "n_written") if k in sv}
    out["slot_file_MB"] = round(os.path.getsize(os.path.join(slots, "chatA.bin")) / 1e6, 1)
    post("/slots/0?action=erase", {})
    # unrelated request in between (another chat using the slot)
    post("/v1/chat/completions", {"messages": [{"role": "user", "content": "Say hi."}], "max_tokens": 8})
    rs, tr = post("/slots/0?action=restore", {"filename": "chatA.bin"})
    out["restore_s"] = tr
    out["restore_resp"] = {k: rs.get(k) for k in ("n_restored", "n_read") if k in rs}
    r2, t2 = post("/v1/chat/completions", {"messages": msgs2, "max_tokens": 16})
    out["after_restore_prompt_n"] = r2.get("timings", {}).get("prompt_n")
    out["after_restore_s"] = t2
    out["cache_reused"] = (out["after_restore_prompt_n"] or 10**9) < (out["fill_prompt_n"] or 0) * 0.2
    out["result"] = "OK" if out["cache_reused"] else "FAIL restore did not reuse the cache"
except Exception as e:
    out["result"] = "ERROR " + repr(e)[:300]
finally:
    proc.terminate()
    try:
        proc.wait(20)
    except Exception:
        proc.kill()
    for f in os.listdir(slots):
        os.unlink(os.path.join(slots, f))
    os.rmdir(slots)
    print(json.dumps(out), flush=True)
