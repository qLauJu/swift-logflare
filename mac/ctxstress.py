"""Context stress test (source: antigravity-master/mac/ctxstress.py): start llama-server at a given context, fill ~90% of it, measure.
usage: ctxstress.py <name> <model.gguf> <ctx> [extra llama-server args...]"""
import json, sys, time, subprocess, urllib.request, os, re

SERVER = os.path.expanduser("~/llama.cpp/llama-b12800/llama-server")
PORT = 8090
BASE = "http://127.0.0.1:%d" % PORT
name, model, ctx = sys.argv[1], os.path.expanduser(sys.argv[2]), int(sys.argv[3])
extra = sys.argv[4:]
log_path = os.path.expanduser("~/logs/stress_%s_%d.log" % (name, ctx))
out = {"model": name, "ctx": ctx, "extra": " ".join(extra)}


def wired_mib():
    vm = subprocess.run(["vm_stat"], capture_output=True, text=True).stdout
    m = re.search(r"Pages wired down:\s+(\d+)", vm)
    return int(m.group(1)) * 16384 // (1024 * 1024) if m else None


proc = subprocess.Popen([SERVER, "-m", model, "--jinja", "-c", str(ctx), "-ngl", "99", "-fa", "on",
                         "-np", "1", "--host", "127.0.0.1", "--port", str(PORT)] + extra,
                        stdout=open(log_path, "w"), stderr=subprocess.STDOUT)
t0 = time.time()
peak = 0
try:
    while True:
        if proc.poll() is not None:
            out["result"] = "SERVER EXITED DURING LOAD"
            raise SystemExit
        try:
            if json.load(urllib.request.urlopen(BASE + "/health", timeout=2)).get("status") == "ok":
                break
        except Exception:
            pass
        if time.time() - t0 > 300:
            out["result"] = "LOAD TIMEOUT"
            raise SystemExit
        time.sleep(1)
    out["load_s"] = round(time.time() - t0, 1)
    out["wired_after_load_MiB"] = wired_mib()

    # Build a prompt filling ~90% of the context with varied, non-repeating text.
    target = int(ctx * 0.9)
    words = ("alpha bravo charlie delta echo foxtrot golf hotel india juliet kilo lima mike november "
             "oscar papa quebec romeo sierra tango uniform victor whiskey xray yankee zulu").split()
    lines, i = [], 0
    approx_tokens = 0
    while approx_tokens < target:
        line = "Record %d: %s %s %s value=%d." % (i, words[i % 26], words[(i * 7) % 26], words[(i * 13) % 26], i * 37 % 1000)
        lines.append(line)
        approx_tokens += 14
        i += 1
    secret = lines[len(lines) // 3]
    prompt = "\n".join(lines) + "\n\nQuestion: quote exactly the line that starts with 'Record %d:'." % (len(lines) // 3)
    body = {"messages": [{"role": "user", "content": prompt}], "max_tokens": int(os.environ.get("MAX_TOKENS", "2000")), "stream": True,
            "stream_options": {"include_usage": True}}
    if os.environ.get("NO_THINK") == "1":  # recall test without the model re-reading the list in its thinking
        body["chat_template_kwargs"] = {"enable_thinking": False}
        out["no_think"] = True
    req = urllib.request.Request(BASE + "/v1/chat/completions", data=json.dumps(body).encode(),
                                 headers={"Content-Type": "application/json"})
    t = time.time()
    first = None
    text = ""
    timings = {}
    usage = {}
    for line in urllib.request.urlopen(req, timeout=3600):
        peak = max(peak, wired_mib() or 0)
        s = line.decode("utf-8", "ignore").strip()
        if not s.startswith("data:") or s[5:].strip() == "[DONE]":
            continue
        c = json.loads(s[5:])
        if c.get("error"):
            out["stream_error"] = str(c["error"])[:300]
            break
        timings = c.get("timings") or timings
        usage = c.get("usage") or usage
        for ch in c.get("choices", []):
            d = ch.get("delta", {})
            piece = (d.get("content") or "") + (d.get("reasoning_content") or "")
            if piece and first is None:
                first = time.time() - t
            text += d.get("content") or ""
            out["reasoning_chars"] = out.get("reasoning_chars", 0) + len(d.get("reasoning_content") or "")
            reasoning_tail = (globals().get("reasoning_tail", "") + (d.get("reasoning_content") or ""))[-400:]
            globals()["reasoning_tail"] = reasoning_tail
    out["prompt_tokens"] = usage.get("prompt_tokens") or timings.get("prompt_n")
    out["fill_pct"] = round(100.0 * (out["prompt_tokens"] or 0) / ctx, 1)
    out["time_to_first_token_s"] = round(first, 1) if first else None
    out["prefill_tok_s"] = round(timings.get("prompt_per_second", 0), 1)
    out["decode_tok_s"] = round(timings.get("predicted_per_second", 0), 1)
    out["recall_correct"] = secret.split(":")[1].strip()[:30] in text
    out["answer_chars"] = len(text)
    out["expected"] = secret[:90]
    out["answer"] = text.strip()[:160]
    out["reasoning_tail"] = globals().get("reasoning_tail", "")[-300:]
    out["finish"] = (timings or {}).get("predicted_n")
    # an empty stream (0 tokens, e.g. Metal OOM mid-prefill) is a failure, never "OK"
    if out.get("stream_error"):
        out["result"] = "FAIL stream error"
    elif first is None or not (text or out.get("reasoning_chars")):
        out["result"] = "FAIL empty stream (0 tokens)"
    elif not out["recall_correct"]:
        out["result"] = "PARTIAL answered but recall wrong"
    else:
        out["result"] = "OK"
except SystemExit:
    pass
except Exception as e:
    out["result"] = "ERROR " + repr(e)
finally:
    logtxt = open(log_path, errors="ignore").read()
    out["oom_in_log"] = bool(re.search(r"Insufficient Memory|out of memory|failed to allocate", logtxt, re.I))
    out["peak_wired_MiB"] = peak or None
    proc.terminate()
    try:
        proc.wait(20)
    except Exception:
        proc.kill()
    print(json.dumps(out), flush=True)
