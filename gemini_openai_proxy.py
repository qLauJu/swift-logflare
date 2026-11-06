#!/usr/bin/env python3
"""
Robust Gemini to OpenAI Adapter Proxy for Antigravity CLI (agy).
Bridges Gemini API protocol (/v1beta/models/*:streamGenerateContent)
to local llama.cpp OpenAI-compatible server (http://127.0.0.1:8080/v1/chat/completions).
"""

import http.server
import socketserver
import json
import urllib.request
import urllib.error
import urllib.parse
import re
import html as html_mod
import base64
import sys
import os
import time
import threading

LLAMA_URL = os.environ.get("LLAMA_URL", "http://127.0.0.1:8080/v1/chat/completions")
LLAMA_API_KEY = os.environ.get("LLAMA_API_KEY", "").strip()
if not LLAMA_API_KEY:
    key_file = os.path.expanduser("~/.llama_api_key")
    if os.path.exists(key_file):
        try:
            with open(key_file, "r") as kf:
                LLAMA_API_KEY = kf.read().strip()
        except Exception:
            pass
PORT = int(os.environ.get("PROXY_PORT", "8085"))
LOCAL_CTX = int(os.environ.get("LOCAL_CTX", "32768"))
LLAMA_ENDPOINT_FILE = os.environ.get("LLAMA_ENDPOINT_FILE", "/root/.agy_llama_endpoint.json")
UPSTREAM_ERR_CODE = int(os.environ.get("UPSTREAM_ERR_CODE", "400"))
_endpoint_cache = {"mtime": None, "url": None}
_upstream_lock = threading.Lock()
_ctx_cache = {"t": 0.0, "n": None}


class UpstreamUnavailable(Exception):
    pass


CHAT_PREFIX_RE = re.compile(r"^/c/([A-Za-z0-9._-]{1,96})(?:/e/(low|medium|high|xhigh|max))?(?=/)")


def split_chat_prefix(path):
    """agy keeps the base-URL path, so each chat launches with GOOGLE_GEMINI_BASE_URL=http://127.0.0.1:8085/c/<chat-key>/e/<effort>.
    Returns (chat_key, effort, path_without_prefix)."""
    m = CHAT_PREFIX_RE.match(path)
    if not m:
        return "", "", path
    return m.group(1), (m.group(2) or ""), path[m.end():]


def current_llama_url():
    """On the VPS the bridge publishes its relay URL to LLAMA_ENDPOINT_FILE (hot-reloaded, no restart needed).
    Without that file (Mac / local) the static LLAMA_URL is used."""
    try:
        st = os.stat(LLAMA_ENDPOINT_FILE)
    except OSError:
        return LLAMA_URL
    if _endpoint_cache["mtime"] != st.st_mtime:
        url = None
        try:
            with open(LLAMA_ENDPOINT_FILE, "r") as f:
                url = (json.load(f).get("url") or "").strip().rstrip("/")
        except Exception:
            url = None
        _endpoint_cache["mtime"] = st.st_mtime
        _endpoint_cache["url"] = url
    url = _endpoint_cache["url"]
    if url is None:
        return LLAMA_URL
    if url == "":
        raise UpstreamUnavailable("EXECUTOR_UNAVAILABLE: the local model is unloaded on the Mac (no endpoint published). Load it from the extension (Load LLM) and retry.")
    return url + "/v1/chat/completions"


def effective_ctx():
    """The context the model server is really running with (llama.cpp /props n_ctx, cached 30 s).
    Falls back to LOCAL_CTX when the server cannot be asked."""
    now = time.time()
    if _ctx_cache["n"] and now - _ctx_cache["t"] < 30:
        return _ctx_cache["n"]
    n = None
    try:
        base = current_llama_url().rsplit("/v1/chat/completions", 1)[0]
        req = urllib.request.Request(base + "/props", method="GET")
        if LLAMA_API_KEY:
            req.add_header("Authorization", f"Bearer {LLAMA_API_KEY}")
        with urllib.request.urlopen(req, timeout=3) as resp:
            props = json.loads(resp.read().decode("utf-8"))
        n = int((props.get("default_generation_settings") or {}).get("n_ctx") or props.get("n_ctx") or 0) or None
    except Exception:
        n = None
    n = min(max(n or LOCAL_CTX, 16384), 131072)
    _ctx_cache.update(t=now, n=n)
    return n


KEEPALIVE_CHUNK = ("data: " + json.dumps({"candidates": [{"content": {"role": "model", "parts": [{"text": ""}]}, "index": 0}]}) + "\n\n").encode("utf-8")
LOCAL_EFFORT = os.environ.get("LOCAL_EFFORT", "high").lower()
REASONING_AS = os.environ.get("REASONING_AS", "thought").lower()
EFFORT_MAX_TOKENS = {"low": 1024, "medium": 4096, "high": 8192, "max": 16384}
DEBUG_LOG = os.path.expanduser("~/logs/gemini_proxy_debug.log")

def debug(msg):
    try:
        with open(DEBUG_LOG, "a") as f:
            f.write(f"{msg}\n")
    except Exception:
        pass

def normalize_schema(schema):
    """Recursively normalize Gemini JSON schema types (e.g. OBJECT -> object) for OpenAI/llama.cpp."""
    if isinstance(schema, dict):
        out = {}
        for k, v in schema.items():
            if k == "type" and isinstance(v, str):
                out[k] = v.lower()
            else:
                out[k] = normalize_schema(v)
        return out
    if isinstance(schema, list):
        return [normalize_schema(item) for item in schema]
    return schema


def decode_bing_url(href):
    """Extract the target URL from a Bing /ck/a redirect link when present."""
    if "bing.com/ck/a" in href and "&u=a1" in href:
        try:
            u_param = href.split("&u=a1", 1)[1].split("&", 1)[0]
            pad = "=" * ((4 - len(u_param) % 4) % 4)
            return base64.urlsafe_b64decode(u_param + pad).decode("utf-8", "ignore")
        except Exception:
            pass
    return href


def perform_web_search(query, max_results=6):
    """Fetch live web search results via Bing HTML (with Wikipedia API fallback)."""
    results = []
    try:
        url = "https://www.bing.com/search?q=" + urllib.parse.quote(query)
        req = urllib.request.Request(url, headers={
            "User-Agent": "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36",
            "Accept-Language": "en-US,en;q=0.9",
        })
        with urllib.request.urlopen(req, timeout=10) as resp:
            body = resp.read().decode("utf-8", "ignore")
        blocks = re.findall(r'<li class="b_algo"[^>]*>(.*?)</li>\s*(?=<li class="b_|</ol>)', body, re.S)
        for b in blocks[:max_results]:
            m_link = re.search(r'<h2[^>]*>.*?<a[^>]+href="([^"]+)"[^>]*>(.*?)</a>', b, re.S)
            m_snip = re.search(r'<div class="b_caption"[^>]*>.*?<p[^>]*>(.*?)</p>', b, re.S) or re.search(r'<p[^>]*>(.*?)</p>', b, re.S)
            if m_link:
                href = decode_bing_url(html_mod.unescape(m_link.group(1)))
                title = html_mod.unescape(re.sub(r"<[^>]+>", "", m_link.group(2))).strip()
                snip = html_mod.unescape(re.sub(r"<[^>]+>", "", m_snip.group(1))).strip() if m_snip else ""
                if title:
                    results.append({"title": title, "url": href, "snippet": snip})
    except Exception as e:
        debug(f"Bing search error: {e}")

    if not results:
        try:
            wiki_url = "https://en.wikipedia.org/w/api.php?action=query&list=search&format=json&srsearch=" + urllib.parse.quote(query)
            req = urllib.request.Request(wiki_url, headers={"User-Agent": "agy-local-proxy/1.0"})
            with urllib.request.urlopen(req, timeout=8) as resp:
                data = json.loads(resp.read().decode("utf-8", "ignore"))
            for item in data.get("query", {}).get("search", [])[:max_results]:
                title = item.get("title", "")
                snip = html_mod.unescape(re.sub(r"<[^>]+>", "", item.get("snippet", ""))).strip()
                href = f"https://en.wikipedia.org/wiki/{urllib.parse.quote(title.replace(' ', '_'))}"
                results.append({"title": title, "url": href, "snippet": snip})
        except Exception as e:
            debug(f"Wikipedia fallback error: {e}")
    return results


def trim_messages_for_context(messages, tools_chars=0, max_chars=None):
    """Ensure total message + tools size stays safely within llama.cpp's configured context."""
    if max_chars is None:
        # Reserve ~2.5 chars/token budget minus tool schema chars and output headroom
        total_budget = max(12000, int((effective_ctx() - 2048) * 2.0))
        max_chars = max(6000, total_budget - tools_chars)
    trimmed = []
    for m in messages:
        m_copy = dict(m)
        if m_copy.get("role") == "tool" and isinstance(m_copy.get("content"), str) and len(m_copy["content"]) > 1500:
            m_copy["content"] = m_copy["content"][:1500] + "... [truncated]"
        trimmed.append(m_copy)

    def msg_len(m):
        return len(str(m.get("content") or "")) + len(json.dumps(m.get("tool_calls") or ""))

    if len(trimmed) <= 2:
        return trimmed

    # Keep system message (if any) and protect the active user query + trailing assistant/tool exchange
    sys_msgs = [m for m in trimmed if m.get("role") == "system"]
    rest = [m for m in trimmed if m.get("role") != "system"]
    last_user_idx = 0
    for i, m in enumerate(rest):
        if m.get("role") == "user":
            last_user_idx = i
    older = rest[:last_user_idx]
    active_tail = rest[last_user_idx:]

    # Cap historical turns so prompt prefill on MLX stays within seconds
    if len(older) > 24:
        older = older[-24:]
        while older and older[0].get("role") == "tool":
            older.pop(0)
    while older and (sum(msg_len(m) for m in sys_msgs) + sum(msg_len(m) for m in older) + sum(msg_len(m) for m in active_tail)) > max_chars:
        older.pop(0)
        # Do not leave orphan tool messages at the start
        while older and older[0].get("role") == "tool":
            older.pop(0)
    # Still too big: prune oldest assistant/tool exchanges inside the active tail (keep the user msg at index 0)
    def tail_total():
        return sum(msg_len(m) for m in sys_msgs) + sum(msg_len(m) for m in active_tail)
    while len(active_tail) > 2 and tail_total() > max_chars:
        active_tail.pop(1)
        while len(active_tail) > 2 and active_tail[1].get("role") == "tool":
            active_tail.pop(1)
    # Last resort: shrink huge remaining contents
    if tail_total() > max_chars:
        for m in active_tail + sys_msgs:
            c = m.get("content")
            if isinstance(c, str) and len(c) > 4000:
                m["content"] = c[:2500] + "\n...[truncated]...\n" + c[-1200:]
    return sys_msgs + older + active_tail

class GeminiToOpenAIHandler(http.server.BaseHTTPRequestHandler):
    def log_message(self, format, *args):
        debug(f"[HTTP] {format % args}")

    def safe_write(self, data_bytes):
        try:
            self.wfile.write(data_bytes)
            self.wfile.flush()
            return True
        except (BrokenPipeError, ConnectionResetError):
            debug("Client disconnected during SSE stream.")
            return False

    def send_upstream_unavailable(self, message):
        body = json.dumps({"error": {"code": UPSTREAM_ERR_CODE, "message": message, "status": "FAILED_PRECONDITION"}}).encode("utf-8")
        debug(f"upstream unavailable -> {UPSTREAM_ERR_CODE}: {message}")
        self.send_response(UPSTREAM_ERR_CODE)
        self.send_header("Content-Type", "application/json")
        self.send_header("Content-Length", str(len(body)))
        self.send_header("Connection", "close")
        self.end_headers()
        self.safe_write(body)

    def do_GET(self):
        self.send_response(200)
        self.send_header("Content-Type", "application/json")
        self.end_headers()
        try:
            live_url = current_llama_url()
        except UpstreamUnavailable:
            live_url = ""
        self.wfile.write(json.dumps({"status": "ok", "llama_url": LLAMA_URL, "live_url": live_url, "local_ctx": LOCAL_CTX, "effective_ctx": effective_ctx()}).encode("utf-8"))

    def sse_error(self, code, status, message):
        """Real error inside an already-open SSE stream (agy shows it instead of a fake 'Done.')."""
        debug(f"SSE error {code} {status}: {message}")
        evt = {"error": {"code": code, "message": message, "status": status}}
        self.safe_write(f"data: {json.dumps(evt)}\n\n".encode("utf-8"))

    def do_POST(self):
        self.close_connection = True
        self.chat_key, path_effort, self.path = split_chat_prefix(self.path)
        self.chat_key = self.chat_key or self.headers.get("X-Agent-Chat", "")
        self.effort = path_effort or LOCAL_EFFORT

        length = int(self.headers.get("Content-Length", 0))
        body = self.rfile.read(length)
        try:
            req_data = json.loads(body.decode("utf-8"))
        except Exception as e:
            self.send_error(400, f"Invalid JSON: {e}")
            return

        debug(f"=== NEW REQUEST (contents: {len(req_data.get('contents', []))}) ===")

        openai_messages = []

        # Handle flash-lite background requests (title/summary generation) instantly
        # so they do not compete with the active turn for Apple Silicon unified memory
        if "flash-lite" in self.path.lower():
            user_text = ""
            for c in req_data.get("contents", []):
                for p in c.get("parts", []):
                    if p.get("text"):
                        user_text = p["text"]
                        break
            title_text = user_text[:30].strip() or "Chat"
            is_stream = ("streamGenerateContent" in self.path) or ("alt=sse" in self.path)
            resp_obj = {
                "candidates": [{
                    "content": {"role": "model", "parts": [{"text": title_text}]},
                    "finishReason": "STOP",
                }],
                "usageMetadata": {"promptTokenCount": 10, "candidatesTokenCount": 5, "totalTokenCount": 15},
            }
            if is_stream:
                self.send_response(200)
                self.send_header("Content-Type", "text/event-stream")
                self.send_header("Cache-Control", "no-cache")
                self.send_header("Connection", "close")
                self.end_headers()
                self.safe_write(f"data: {json.dumps(resp_obj)}\n\n".encode("utf-8"))
            else:
                body_bytes = json.dumps(resp_obj).encode("utf-8")
                self.send_response(200)
                self.send_header("Content-Type", "application/json")
                self.send_header("Content-Length", str(len(body_bytes)))
                self.send_header("Connection", "close")
                self.end_headers()
                self.safe_write(body_bytes)
            return

        # Handle Gemini built-in googleSearch tool requests directly with live web search
        has_google_search = any(
            isinstance(t, dict) and ("googleSearch" in t or "google_search" in t)
            for t in (req_data.get("tools") or [])
        )
        if has_google_search:
            query_parts = []
            for c in req_data.get("contents", []):
                for p in c.get("parts", []):
                    if p.get("text"):
                        query_parts.append(p["text"])
            raw_query = " ".join(query_parts).strip()
            # Extract quoted or concise query if wrapped in a search prompt
            m_q = re.search(r'search(?:\s+the\s+web)?\s+for[:\s]+"?([^"\n]+)"?', raw_query, re.I)
            search_query = m_q.group(1).strip() if m_q else raw_query
            debug(f"Handling googleSearch directly for query: {search_query!r}")
            results = perform_web_search(search_query)
            if results:
                lines = [f"Web search results for \"{search_query}\":\n"]
                chunks = []
                for idx, r in enumerate(results, 1):
                    lines.append(f"[{idx}] {r['title']} ({r['url']})\n{r['snippet']}\n")
                    chunks.append({"web": {"uri": r["url"], "title": r["title"]}})
                summary_text = "\n".join(lines)
            else:
                summary_text = f"No web search results found for \"{search_query}\"."
                chunks = []

            is_stream = ("streamGenerateContent" in self.path) or ("alt=sse" in self.path)
            resp_obj = {
                "candidates": [{
                    "content": {"role": "model", "parts": [{"text": summary_text}]},
                    "finishReason": "STOP",
                    "groundingMetadata": {"groundingChunks": chunks},
                }],
                "usageMetadata": {"promptTokenCount": 50, "candidatesTokenCount": 100, "totalTokenCount": 150},
            }
            if is_stream:
                self.send_response(200)
                self.send_header("Content-Type", "text/event-stream")
                self.send_header("Cache-Control", "no-cache")
                self.send_header("Connection", "close")
                self.end_headers()
                self.safe_write(f"data: {json.dumps(resp_obj)}\n\n".encode("utf-8"))
            else:
                body_bytes = json.dumps(resp_obj).encode("utf-8")
                self.send_response(200)
                self.send_header("Content-Type", "application/json")
                self.send_header("Content-Length", str(len(body_bytes)))
                self.send_header("Connection", "close")
                self.end_headers()
                self.safe_write(body_bytes)
            return

        # 1. System instruction
        if "systemInstruction" in req_data:
            sys_parts = req_data["systemInstruction"].get("parts", [])
            sys_text = "\n".join(p.get("text", "") for p in sys_parts if "text" in p and p["text"])
            if sys_text:
                openai_messages.append({"role": "system", "content": sys_text})

        # 2. Conversation turns
        call_counter = 0
        pending_tool_calls = []

        raw_contents = req_data.get("contents", [])
        roles_seen = [(c.get("role", "user"), [list(p.keys()) for p in c.get("parts", [])]) for c in raw_contents]
        debug(f"Contents structure: {roles_seen}")

        # Flatten and group turns
        for c in raw_contents:
            role = c.get("role", "user")
            parts = c.get("parts", [])

            # Extract functionResponse parts regardless of role (agy sends them with role="model")
            tool_resps = []
            non_tool_resp_parts = []
            for p in parts:
                if "functionResponse" in p:
                    fn_res = p["functionResponse"]
                    fn_name = fn_res.get("name", "")
                    res_id = fn_res.get("id")

                    matched_id = None
                    for i, (saved_name, saved_id) in enumerate(pending_tool_calls):
                        if (res_id and saved_id == res_id) or (not res_id and saved_name == fn_name):
                            matched_id = saved_id
                            pending_tool_calls.pop(i)
                            break
                    if not matched_id:
                        matched_id = res_id or f"call_res_{fn_name}"

                    res_obj = fn_res.get("response", {})
                    res_content = json.dumps(res_obj) if isinstance(res_obj, (dict, list)) else str(res_obj)
                    tool_resps.append({
                        "role": "tool",
                        "tool_call_id": matched_id,
                        "name": fn_name,
                        "content": res_content
                    })
                else:
                    non_tool_resp_parts.append(p)

            for tr in tool_resps:
                openai_messages.append(tr)

            if not non_tool_resp_parts:
                continue

            if role in ("model", "assistant"):
                text_parts = []
                tool_calls = []

                for p in non_tool_resp_parts:
                    if p.get("thought"):
                        # Skip historical thinking blocks to preserve context window
                        continue
                    if "text" in p and p["text"]:
                        text_parts.append(p["text"])
                    elif "functionCall" in p:
                        fn = p["functionCall"]
                        fn_name = fn.get("name", "")
                        call_counter += 1
                        call_id = fn.get("id") or f"call_{call_counter}_{fn_name}"
                        pending_tool_calls.append((fn_name, call_id))
                        tool_calls.append({
                            "id": call_id,
                            "type": "function",
                            "function": {
                                "name": fn_name,
                                "arguments": json.dumps(fn.get("args") or {})
                            }
                        })

                if not text_parts and not tool_calls:
                    continue

                # Merge consecutive assistant messages to avoid llama.cpp 400 error
                if openai_messages and openai_messages[-1].get("role") == "assistant":
                    prev = openai_messages[-1]
                    if text_parts:
                        prev_content = prev.get("content") or ""
                        new_content = "\n".join(text_parts)
                        prev["content"] = f"{prev_content}\n{new_content}".strip() if prev_content else new_content
                    if tool_calls:
                        prev_calls = prev.get("tool_calls") or []
                        prev["tool_calls"] = prev_calls + tool_calls
                else:
                    asst_msg = {"role": "assistant"}
                    asst_msg["content"] = "\n".join(text_parts) if text_parts else None
                    if tool_calls:
                        asst_msg["tool_calls"] = tool_calls
                    openai_messages.append(asst_msg)

            elif role in ("user", "function", "tool"):
                text_parts = []
                for p in non_tool_resp_parts:
                    if "text" in p and p["text"]:
                        text_parts.append(p["text"])

                if text_parts:
                    openai_messages.append({
                        "role": "user",
                        "content": "\n".join(text_parts)
                    })

        # Ensure no two assistant messages exist consecutively anywhere in openai_messages
        sanitized_messages = []
        for msg in openai_messages:
            if sanitized_messages and sanitized_messages[-1].get("role") == "assistant" and msg.get("role") == "assistant":
                prev = sanitized_messages[-1]
                if msg.get("content"):
                    p_c = prev.get("content") or ""
                    m_c = msg.get("content") or ""
                    prev["content"] = f"{p_c}\n{m_c}".strip() if p_c else m_c
                if msg.get("tool_calls"):
                    p_tc = prev.get("tool_calls") or []
                    prev["tool_calls"] = p_tc + msg.get("tool_calls")
            else:
                sanitized_messages.append(msg)

        # If the last message is an assistant message (e.g. from an incomplete turn), remove it
        if sanitized_messages and sanitized_messages[-1].get("role") == "assistant":
            debug("Warning: Last message was assistant. Removing trailing assistant message.")
            sanitized_messages.pop()

        # 3. Tools
        openai_tools = []
        for t in req_data.get("tools", []):
            for fn in (t.get("functionDeclarations") or []):
                raw_params = fn.get("parameters") or fn.get("parametersJsonSchema") or {}
                openai_tools.append({
                    "type": "function",
                    "function": {
                        "name": fn.get("name"),
                        "description": fn.get("description", ""),
                        "parameters": normalize_schema(raw_params)
                    }
                })

        gen_cfg = req_data.get("generationConfig", {})
        temperature = gen_cfg.get("temperature", 0.7)
        effort_cap = EFFORT_MAX_TOKENS.get("max" if self.effort == "xhigh" else self.effort, 4096)
        max_tokens = min(gen_cfg.get("maxOutputTokens", effort_cap), effort_cap)

        is_stream = ("streamGenerateContent" in self.path) or ("alt=sse" in self.path)
        tools_chars = len(json.dumps(openai_tools)) if openai_tools else 0
        sanitized_messages = trim_messages_for_context(sanitized_messages, tools_chars=tools_chars)

        payload = {
            "messages": sanitized_messages,
            "temperature": temperature,
            "max_tokens": max_tokens,
            "stream": is_stream,
        }
        if is_stream:
            payload["stream_options"] = {"include_usage": True}
        if openai_tools:
            payload["tools"] = openai_tools

        debug(f"Calling llama.cpp (stream={is_stream}) with {len(sanitized_messages)} messages, {len(openai_tools)} tools (last role={sanitized_messages[-1].get('role') if sanitized_messages else None})")

        req_headers = {"Content-Type": "application/json"}
        if self.chat_key:
            req_headers["X-Agent-Chat"] = self.chat_key
        if LLAMA_API_KEY:
            req_headers["Authorization"] = f"Bearer {LLAMA_API_KEY}"

        try:
            target_url = current_llama_url()
        except UpstreamUnavailable as ue:
            self.send_upstream_unavailable(str(ue))
            return

        req = urllib.request.Request(
            target_url,
            data=json.dumps(payload).encode("utf-8"),
            headers=req_headers
        )

        if is_stream:
            # Send SSE headers immediately so proxies/clients never time out while
            # llama.cpp is still evaluating the prompt (TTFT can be long).
            self.send_response(200)
            self.send_header("Content-Type", "text/event-stream")
            self.send_header("Cache-Control", "no-cache, no-transform")
            self.send_header("Connection", "close")
            self.send_header("X-Accel-Buffering", "no")
            self.end_headers()
            self.safe_write(KEEPALIVE_CHUNK)
            hb_stop = {"stop": False}

            def _heartbeat():
                while not hb_stop["stop"]:
                    time.sleep(10)
                    if hb_stop["stop"]:
                        break
                    self.safe_write(KEEPALIVE_CHUNK)

            hb_thread = threading.Thread(target=_heartbeat, daemon=True)
            hb_thread.start()
        else:
            hb_stop = None
            hb_thread = None

        try:
            _upstream_lock.acquire()
            try:
                upstream = urllib.request.urlopen(req, timeout=600)
            finally:
                _upstream_lock.release()
        except urllib.error.HTTPError as e:
            err_body = e.read()
            err_text = err_body.decode("utf-8", "ignore")
            debug(f"llama.cpp HTTP error {e.code}: {err_text[:300]}")
            try:
                up_msg = (json.loads(err_text).get("error") or {}).get("message") or err_text
            except Exception:
                up_msg = err_text
            up_msg = f"local model returned HTTP {e.code}: {str(up_msg).strip()[:400]}"
            if is_stream:
                if hb_stop is not None:
                    hb_stop["stop"] = True
                self.sse_error(e.code, "UNAVAILABLE" if e.code >= 500 else "FAILED_PRECONDITION", up_msg)
                return
            err_body = json.dumps({"error": {"code": e.code, "message": up_msg, "status": "UNAVAILABLE"}}).encode("utf-8")
            self.send_response(e.code)
            self.send_header("Content-Type", "application/json")
            self.send_header("Connection", "close")
            self.end_headers()
            self.wfile.write(err_body)
            return
        except Exception as e:
            debug(f"llama.cpp error: {e}")
            if is_stream:
                if hb_stop is not None:
                    hb_stop["stop"] = True
                self.sse_error(503, "UNAVAILABLE", f"EXECUTOR_UNAVAILABLE: cannot reach the local model ({e}). Is it loaded? Check the model card or run: llm status")
                return
            self.send_upstream_unavailable(f"EXECUTOR_UNAVAILABLE: cannot reach the local model at {target_url} ({e}). The Mac tunnel/llama server is down.")
            return

        if is_stream and hb_stop is not None:
            hb_stop["stop"] = True

        if not is_stream:
            raw_resp = upstream.read().decode("utf-8", "ignore")
            try:
                oa_resp = json.loads(raw_resp)
            except Exception as e:
                self.send_error(502, f"Invalid JSON from llama serve: {e}")
                return
            choice = (oa_resp.get("choices") or [{}])[0]
            msg = choice.get("message") or {}
            parts = []
            reasoning = msg.get("reasoning") or msg.get("reasoning_content") or ""
            if reasoning:
                parts.append({"thought": True, "text": reasoning})

            has_tool_call = False
            for tc in (msg.get("tool_calls") or []):
                fn_info = tc.get("function") or {}
                args_str = (fn_info.get("arguments") or "").strip()
                try:
                    parsed_args = json.loads(args_str) if args_str else {}
                except Exception:
                    parsed_args = {}
                parts.append({
                    "functionCall": {
                        "name": fn_info.get("name", ""),
                        "args": parsed_args
                    }
                })
                has_tool_call = True

            content_str = (msg.get("content") or "").strip()
            if content_str:
                parts.append({"text": msg["content"]})
            elif reasoning:
                parts.append({"text": reasoning})
            elif not has_tool_call:
                self.send_upstream_unavailable(
                    f"EMPTY_RESPONSE: the local model returned no tokens (finish_reason={choice.get('finish_reason')}). "
                    "It most likely ran out of GPU memory during prefill; lower the context or the GPU load and retry.")
                return

            usage = oa_resp.get("usage") or {}
            p_tok = usage.get("prompt_tokens", 100)
            c_tok = usage.get("completion_tokens", 20)
            gemini_resp = {
                "candidates": [{
                    "content": {"role": "model", "parts": parts},
                    "finishReason": "STOP"
                }],
                "usageMetadata": {
                    "promptTokenCount": p_tok,
                    "candidatesTokenCount": c_tok,
                    "totalTokenCount": p_tok + c_tok
                }
            }
            body_bytes = json.dumps(gemini_resp).encode("utf-8")
            self.send_response(200)
            self.send_header("Content-Type", "application/json")
            self.send_header("Content-Length", str(len(body_bytes)))
            self.send_header("Connection", "close")
            self.end_headers()
            self.safe_write(body_bytes)
            return

        # Real-time SSE streaming for MLX / llama.cpp
        tool_call_accumulator = {}
        total_prompt_tokens = 0
        total_completion_tokens = 0
        finish_reason = None
        accumulated_reasoning = ""
        has_emitted_content = False

        stream_error = None
        line_iter = iter(upstream)
        while True:
            try:
                line = next(line_iter)
            except StopIteration:
                break
            except Exception as ex:
                stream_error = f"stream from the local model broke off: {ex}"
                break
            line_str = line.decode("utf-8", "ignore").strip()
            if not line_str or line_str.startswith(":"):
                # Ignore keepalive comments from MLX
                continue
            if not line_str.startswith("data:"):
                continue
            data_str = line_str[5:].strip()
            if data_str == "[DONE]":
                break
            try:
                chunk = json.loads(data_str)
            except Exception:
                continue
            if chunk.get("error"):
                err = chunk["error"]
                stream_error = f"local model error: {err.get('message') if isinstance(err, dict) else err}"
                break

            if "usage" in chunk and chunk["usage"]:
                u = chunk["usage"]
                total_prompt_tokens = u.get("prompt_tokens", total_prompt_tokens)
                total_completion_tokens = u.get("completion_tokens", total_completion_tokens)

            choices = chunk.get("choices", [])
            if not choices:
                continue

            delta = choices[0].get("delta", {})
            if choices[0].get("finish_reason"):
                finish_reason = choices[0].get("finish_reason")

            # Support both MLX ("reasoning") and standard ("reasoning_content")
            reasoning_text = delta.get("reasoning") or delta.get("reasoning_content")
            content_text = delta.get("content")

            parts_out = []
            if reasoning_text:
                accumulated_reasoning += reasoning_text
                # Reasoning streams live as a thought part (agy renders it as thinking, not as the answer).
                # REASONING_AS=text restores the old behaviour of printing it as answer text.
                if REASONING_AS == "text":
                    has_emitted_content = True
                    parts_out.append({"text": reasoning_text})
                else:
                    parts_out.append({"thought": True, "text": reasoning_text})
            if content_text:
                has_emitted_content = True
                parts_out.append({"text": content_text})

            if parts_out:
                gemini_chunk = {
                    "candidates": [
                        {
                            "content": {
                                "role": "model",
                                "parts": parts_out
                            }
                        }
                    ]
                }
                if not self.safe_write(f"data: {json.dumps(gemini_chunk)}\n\n".encode("utf-8")):
                    return

            # Accumulate tool calls across chunks
            if "tool_calls" in delta and delta["tool_calls"]:
                for tc in delta["tool_calls"]:
                    idx = tc.get("index", 0)
                    if idx not in tool_call_accumulator:
                        tool_call_accumulator[idx] = {
                            "id": tc.get("id") or f"call_{idx}",
                            "name": "",
                            "arguments": ""
                        }
                    fn = tc.get("function") or {}
                    if fn.get("name"):
                        tool_call_accumulator[idx]["name"] = fn["name"]
                    if fn.get("arguments"):
                        tool_call_accumulator[idx]["arguments"] += fn["arguments"]

        # Final chunk to signal STOP and provide tool calls or fallback text
        final_parts = []
        if stream_error:
            self.sse_error(502, "UNAVAILABLE", stream_error)
            return
        if tool_call_accumulator:
            for idx in sorted(tool_call_accumulator.keys()):
                tc = tool_call_accumulator[idx]
                args_str = tc["arguments"].strip()
                try:
                    parsed_args = json.loads(args_str) if args_str else {}
                except Exception as ex:
                    debug(f"Failed to parse JSON args '{args_str}': {ex}")
                    parsed_args = {}
                final_parts.append({
                    "functionCall": {
                        "name": tc["name"],
                        "args": parsed_args
                    }
                })
        elif not has_emitted_content:
            if not accumulated_reasoning:
                self.sse_error(502, "UNAVAILABLE",
                    f"EMPTY_RESPONSE: the local model streamed no tokens (finish_reason={finish_reason}). "
                    "It most likely ran out of GPU memory during prefill; lower the context or the GPU load and retry.")
                return
            # model only thought and never answered: surface the thinking as the answer instead of a fake 'Done.'
            final_parts.append({"text": accumulated_reasoning})

        final_chunk = {
            "candidates": [
                {
                    "content": {
                        "role": "model",
                        "parts": final_parts
                    },
                    "finishReason": "STOP"
                }
            ],
            "usageMetadata": {
                "promptTokenCount": total_prompt_tokens or 100,
                "candidatesTokenCount": total_completion_tokens or 20,
                "totalTokenCount": (total_prompt_tokens or 100) + (total_completion_tokens or 20)
            }
        }
        self.safe_write(f"data: {json.dumps(final_chunk)}\n\n".encode("utf-8"))
        debug(f"Stream finished. final_parts={len(final_parts)}, tool_calls={len(tool_call_accumulator)}")
        return



class ThreadingTCPServer(socketserver.ThreadingMixIn, socketserver.TCPServer):
    allow_reuse_address = True

if __name__ == "__main__":
    server = ThreadingTCPServer(("127.0.0.1", PORT), GeminiToOpenAIHandler)
    sys.stderr.write(f"Starting Gemini->OpenAI Proxy on http://127.0.0.1:{PORT} -> {LLAMA_URL}\n")
    try:
        server.serve_forever()
    except KeyboardInterrupt:
        pass
