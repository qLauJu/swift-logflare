const vscode = require("vscode");
const { exec } = require("child_process");
const fs = require("fs");
const os = require("os");
const path = require("path");

const PLANNERS = [
  { base: "gemini-4-hydrogen", label: "Gemini 4 Hydrogen", efforts: ["low", "medium", "high", "xhigh"] },
  { base: "gemini-3.8-flash", label: "Gemini 3.8 Flash", efforts: ["low", "medium", "high"] },
  { base: "claude-sonnet-5-5", label: "Claude Sonnet 5.5", efforts: ["low", "medium", "high"] },
  { base: "claude-opus-5-5", label: "Claude Opus 5.5", efforts: ["low", "medium", "high"] },
  { base: "gpt-oss-120b", label: "GPT-OSS 120B", efforts: ["medium"] },
  { base: "gemini-4-argon", label: "Gemini 4 Argon", efforts: ["low", "medium", "high"] },
  { base: "gemini-4-carbon", label: "Gemini 4 Carbon", efforts: ["low", "medium", "high"] },
  { base: "gemini-4-neon", label: "Gemini 4 Neon (heavy)", efforts: ["low", "medium", "high", "xhigh"] }
];

function execShell(cmd, timeoutMs = 45000) {
  return new Promise((resolve) => {
    exec(cmd, { shell: "/bin/zsh", timeout: timeoutMs }, (err, stdout, stderr) => {
      resolve({ ok: !err, stdout: stdout || "", stderr: stderr || (err ? err.message : "") });
    });
  });
}

// Model status comes from the Mac gate through the VPS API (same on code-server and Mac VS Code).
let lastModelCtx = 0;  // context the local model is loaded with (Claude launch uses it)
async function getLlmStatus(env, ctx) {
  const st = ctx ? await runApi(ctx, "/v1/llm/status") : null;
  if (st && st.ctx) lastModelCtx = st.n_ctx || st.ctx;
  if (!st || st.error && !st.state) {
    return { state: "unloaded", label: "Status unavailable", conn: (st && st.error) || "API unreachable", raw: st };
  }
  const k = Math.round((st.ctx || 0) / 1024);
  const labels = { ready: "Ready", busy: "Busy", loading: "Loading…", unloading: "Unloading…", unloaded: "Unloaded", offline: "Mac offline" };
  const state = st.state === "ready" || st.state === "busy" ? "loaded" : st.state === "loading" || st.state === "unloading" ? "loading" : "unloaded";
  const active = (st.chats || []).find(c => c.state === "active");
  return {
    state,
    label: `${st.model_label || st.model || "local model"} · ${k}k · ${labels[st.state] || st.state}${st.lock && st.lock.on ? " · locked" : ""}`,
    conn: st.state === "offline" ? (st.error || "Mac bridge not connected") : active ? `active: ${active.title || active.key}` : "no active chat",
    raw: st
  };
}

function shellQuote(s) {
  return "'" + String(s).replace(/'/g, "'\\''") + "'";
}

function truncateText(s, maxLen = 46) {
  const str = String(s || "");
  if (str.length <= maxLen) return str;
  return str.slice(0, maxLen - 1) + "…";
}

function isRootOnHost() {
  return process.platform === "linux" && typeof process.getuid === "function" && process.getuid() === 0 && fs.existsSync("/root/.agy_env");
}

function hasLocalAgy() {
  const home = os.homedir();
  return (
    fs.existsSync(path.join(home, ".local/bin/agy")) ||
    fs.existsSync("/usr/local/bin/agy") ||
    fs.existsSync("/opt/homebrew/bin/agy") ||
    fs.existsSync(path.join(home, ".agy_env"))
  );
}

function shouldRunLocally() {
  if (isRootOnHost()) return true;
  const isCodeServerContainer = process.platform === "linux" && fs.existsSync(path.join(os.homedir(), ".ssh/vps_root_key"));
  const cfg = vscode.workspace.getConfiguration("antigravity");
  const targetMode = cfg.get("executionTarget", "auto");
  if (targetMode === "local") return true;
  if (targetMode === "ssh") return false;
  if (isCodeServerContainer) return false;
  return hasLocalAgy();
}

function detectEnvironment() {
  const isCodeServer = process.platform === "linux" && fs.existsSync(path.join(os.homedir(), ".ssh/vps_root_key"));
  const rootHost = isRootOnHost();
  const runLocal = shouldRunLocally();
  const isVps = !runLocal || rootHost || isCodeServer;

  if (isVps) {
    return {
      id: isCodeServer ? "vps-codeserver" : "vps-host",
      isVps: true,
      headerLabel: isCodeServer ? "VPS · Code Server" : "VPS · Root Host",
      defaultRoot: "/root",
      runLocal
    };
  }
  return {
    id: process.platform === "darwin" ? "mac-local" : "linux-local",
    isVps: false,
    headerLabel: process.platform === "darwin" ? "Mac" : "Linux",
    defaultRoot: os.homedir(),
    runLocal: true
  };
}

function getWorkspaceOptions(env) {
  const openFolders = (vscode.workspace.workspaceFolders || []).map(f => f.uri.fsPath);
  const opts = [];
  const seen = new Set();
  const addOpt = (val, label) => {
    if (!val || seen.has(val)) return;
    seen.add(val);
    opts.push({ value: val, label: truncateText(label, 48), title: label });
  };

  if (env.isVps) {
    addOpt("/root", "Root (/root)");
    addOpt("/", "System Root (/)");
    for (const f of (vscode.workspace.getConfiguration("antigravity").get("vpsFolders") || [])) addOpt(f, `${path.basename(f) || f} (${f})`);
    for (const f of openFolders) {
      addOpt(f, `Workspace (${path.basename(f) || f})`);
    }
  } else {
    const homeDir = os.homedir();
    addOpt(homeDir, `Home (${homeDir})`);
    for (const f of openFolders) {
      addOpt(f, `Workspace (${path.basename(f) || f})`);
    }
  }
  return opts;
}

function getDeviceTag() {
  const cfg = vscode.workspace.getConfiguration("antigravity");
  const configured = cfg.get("deviceTag", "auto");
  if (configured && configured !== "auto") return configured;
  if (process.platform === "darwin") return "Mac";
  if (process.platform === "linux") {
    try {
      if (fs.existsSync("/root/.gemini/antigravity-cli")) {
        return "iPad";
      }
    } catch (e) {}
    return "Linux";
  }
  return "Mac";
}

// A token is one word of [A-Za-z0-9._-]; anything else (e.g. a pasted install command) is cut off.
function cleanToken(t) {
  const w = String(t || "").trim().split(/\s+/)[0] || "";
  return /^[A-Za-z0-9._-]{16,256}$/.test(w) ? w : "";
}

function redactToken(msg, token) {
  let m = String(msg || "");
  if (token) m = m.split(token).join("<token>");
  return m.replace(/Bearer\s+\S+/g, "Bearer <token>");
}

function readLocalApiToken() {
  const candidates = [
    path.join(os.homedir(), ".agy_api_token"),
    "/root/.agy_api_token"
  ];
  for (const p of candidates) {
    try {
      if (fs.existsSync(p)) {
        const val = cleanToken(fs.readFileSync(p, "utf8"));
        if (val) return val;
      }
    } catch (e) {}
  }
  return "";
}

async function getApiToken(context) {
  let token = cleanToken(await context.secrets.get("agy_api_token"));
  if (!token) {
    token = readLocalApiToken();
    if (token) {
      try {
        await context.secrets.store("agy_api_token", token);
      } catch (e) {}
    }
  }
  return token || "";
}

async function runApi(context, endpoint, method = "GET", body = null) {
  const cfg = vscode.workspace.getConfiguration("antigravity");
  const baseUrl = (cfg.get("apiUrl") || "https://api.agentn.co").replace(/\/+$/, "");
  let token = await getApiToken(context);

  const headers = { "Accept": "application/json" };
  if (token) headers["Authorization"] = `Bearer ${token}`;
  if (body) headers["Content-Type"] = "application/json";

  const url = `${baseUrl}${endpoint.startsWith("/") ? "" : "/"}${endpoint}`;

  try {
    let res = await fetch(url, {
      method,
      headers,
      body: body ? JSON.stringify(body) : undefined
    });

    if (res.status === 401) {
      const diskToken = readLocalApiToken();
      if (diskToken && diskToken !== token) {
        token = diskToken;
        try {
          await context.secrets.store("agy_api_token", token);
        } catch (e) {}
        headers["Authorization"] = `Bearer ${token}`;
        res = await fetch(url, {
          method,
          headers,
          body: body ? JSON.stringify(body) : undefined
        });
      }
    }

    if (res.status === 401) {
      const entered = await vscode.window.showInputBox({
        prompt: "Agentᴺ access token Required. Found at ~/.agy_api_token or /root/.agy_api_token on VPS:",
        password: true,
        ignoreFocusOut: true
      });
      if (entered && entered.trim()) {
        token = cleanToken(entered);
        await context.secrets.store("agy_api_token", token);
        headers["Authorization"] = `Bearer ${token}`;
        res = await fetch(url, {
          method,
          headers,
          body: body ? JSON.stringify(body) : undefined
        });
      } else {
        return { error: "Unauthorized: Invalid or missing token" };
      }
    }

    return await res.json();
  } catch (err) {
    return { error: "API connection failed: " + redactToken(err.message, token) };
  }
}

async function runRemote(context, args) {
  const cmd = args[0];
  if (cmd === "status") {
    return await runApi(context, "/v1/agy/status");
  } else if (cmd === "save-config") {
    try {
      const payload = JSON.parse(Buffer.from(args[1], "base64").toString("utf8"));
      return await runApi(context, "/v1/agy/config", "POST", { config: payload });
    } catch (e) {
      return { error: e.message };
    }
  } else if (cmd === "rename-chat") {
    return await runApi(context, "/v1/agy/chats/rename", "POST", { id: args[1], title: args[2] });
  } else if (cmd === "delete-chat") {
    return await runApi(context, "/v1/agy/chats/delete", "POST", { id: args[1] });
  } else if (cmd === "delete-chats") {
    try {
      const ids = JSON.parse(Buffer.from(args[1], "base64").toString("utf8"));
      return await runApi(context, "/v1/agy/chats/delete", "POST", { ids });
    } catch (e) {
      return { error: e.message };
    }
  } else if (cmd === "set-chat-tag") {
    return await runApi(context, "/v1/agy/chats/tag", "POST", { id: args[1], tag: args[2] });
  } else if (cmd === "import-chat") {
    try {
      const payload = JSON.parse(Buffer.from(args[1], "base64").toString("utf8"));
      return await runApi(context, "/v1/agy/chats/autosave", "POST", payload);
    } catch (e) {
      return { error: e.message };
    }
  } else if (cmd === "kill-tmux") {
    return await runApi(context, "/v1/agy/tmux/kill", "POST", { name: args[1] });
  } else if (cmd === "enforce-account") {
    return await runApi(context, "/v1/agy/account/enforce", "POST", {});
  }
  return { error: "Unsupported command: " + cmd };
}

function resolvePlannerModelId(plannerBase, eff) {
  const pb = plannerBase || "gemini-4-hydrogen";
  const p = PLANNERS.find(x => x.base === pb);
  const order = ["low", "medium", "high", "xhigh"];
  let e = eff === "max" ? "xhigh" : (eff || "medium");
  if (p && !p.efforts.includes(e)) {
    const want = order.indexOf(e);
    const lower = p.efforts.filter(x => order.indexOf(x) <= want);
    e = lower.length ? lower[lower.length - 1] : p.efforts[0];
  }
  return `${pb}-${e}`;
}

function getLocalCliFlags(cfg) {
  const m = (cfg && cfg.resolvedModel) || "gemini-4-argon-high";
  const eff = (cfg && cfg.effort) || "high";
  const mode = (cfg && cfg.execMode) || "bypass";
  const modeFlag = mode === "bypass" ? "--dangerously-skip-permissions" : `--mode ${mode}`;
  if (cfg && cfg.modelBase === "local-llama") {
    const cliEff = eff === "max" ? "xhigh" : eff;
    const effFlag = ["low", "medium", "high", "xhigh"].includes(cliEff) ? ` --effort ${cliEff}` : "";
    return `--settings '{"modelProvider":"gemini"}'${effFlag} ${modeFlag}`;
  }
  if (cfg && cfg.modelBase === "local-orchestrator") {
    const plannerId = resolvePlannerModelId(cfg.plannerModel || "gemini-4-hydrogen", eff);
    return `--model ${plannerId} --agent local-orchestrator ${modeFlag}`;
  }
  return `--model ${m} ${modeFlag}`;
}

const VPS_CHAT_HELPER = "/root/.local/bin/agy-chat";
const PROXY_BASE = "http://127.0.0.1:8085";

function newChatKey(cli) {
  return `${cli}-new-${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`;
}

// 6-character id shown in the terminal name and in `llm`, so a tab and its row can be matched
function shortKey(key) {
  const m = String(key).match(/^(?:agy|claude)-(?:new-)?([0-9a-z]+)/);
  return m ? m[1].slice(-6) : String(key).slice(-6);
}

function localChatHelper() {
  const cands = [path.join(os.homedir(), ".local/bin/agy-chat"), "/opt/homebrew/bin/agy-chat", "/usr/local/bin/agy-chat"];
  return cands.find(p => fs.existsSync(p)) || "";
}

// Builds the one command that runs a chat. The extension only launches: the CLI itself runs in a
// dtach session (agy-chat) on the target host, so closing the tab or losing the connection never kills it.
//   spec = { cli: "agy"|"claude", ws, chatId?, key, extraArgs?: string[] }
// Claude Code on the local model: Anthropic Messages straight to llama.cpp through the gate (no translation proxy)
// where: "vps" (VPS root: relay on loopback), "code-server" (container: public relay + API token), "mac" (gate)
function claudeLocalEnv(where) {
  const base = where === "vps" ? "http://127.0.0.1:5690/v1/agy/llama/proxy"
    : where === "code-server" ? `${(vscode.workspace.getConfiguration("antigravity").get("apiUrl") || "https://api.agentn.co").replace(/\/+$/, "")}/v1/agy/llama/proxy`
    : "http://127.0.0.1:8081";
  const e = [
    `ANTHROPIC_BASE_URL=${base}/c/{key}`, `ANTHROPIC_AUTH_TOKEN=${where === "code-server" ? "{agy_token}" : "local"}`,
    "ANTHROPIC_MODEL=local-llm", "ANTHROPIC_DEFAULT_OPUS_MODEL=local-llm", "ANTHROPIC_DEFAULT_SONNET_MODEL=local-llm",
    "ANTHROPIC_DEFAULT_HAIKU_MODEL=local-llm", "CLAUDE_CODE_SUBAGENT_MODEL=local-llm",
    "CLAUDE_CODE_DISABLE_NONESSENTIAL_TRAFFIC=1", "API_TIMEOUT_MS=3600000", "CLAUDE_CODE_MAX_OUTPUT_TOKENS=8192"
  ];
  if (where === "code-server") e.push("ANTHROPIC_CUSTOM_HEADERS=X-Agent-Device: code-server");
  // Claude Code assumes 1M tokens for a model it does not know. Its auto-compact window cannot go below 100k, so:
  // >= 100k (LFM 128k): auto-compact at the real size; smaller: no compaction, but the real limit is known.
  const ctx = Number(lastModelCtx) || 32768;
  if (ctx >= 100000) e.push(`CLAUDE_CODE_AUTO_COMPACT_WINDOW=${ctx}`);
  else e.push("DISABLE_COMPACT=1", `CLAUDE_CODE_MAX_CONTEXT_TOKENS=${ctx}`);
  return e;
}

// Claude chats in code-server run in the container itself (its logged-in Claude Code); agy chats run on VPS root over ssh
function claudeRunsInContainer(cli) {
  return cli === "claude" && detectEnvironment().id === "vps-codeserver";
}

function buildChatCommand(cfg, spec) {
  const env = detectEnvironment();
  const cli = spec.cli || "agy";
  const inContainer = claudeRunsInContainer(cli);
  const onVps = env.isVps && !inContainer;
  const eff = ((cfg && cfg.effort) || "high") === "max" ? "xhigh" : ((cfg && cfg.effort) || "high");
  let ws = spec.ws || env.defaultRoot;
  if (inContainer && (!ws || ws === "/" || ws.startsWith("/root"))) ws = os.homedir();  // container has no /root

  const chatEnv = [];
  let cliArgs = [];
  let isLocalLlama = false, isLocalOrch = false;
  if (cli === "agy") {
    isLocalLlama = !!(cfg && cfg.modelBase === "local-llama");
    isLocalOrch = !!(cfg && cfg.modelBase === "local-orchestrator");
    if (isLocalLlama || isLocalOrch) chatEnv.push(`LOCAL_EFFORT=${eff}`);
    if (isLocalLlama) {
      chatEnv.push(`GOOGLE_GEMINI_BASE_URL=${PROXY_BASE}/c/{key}/e/${eff}`, "GEMINI_API_KEY=local");
    }
    cliArgs = getLocalCliFlags(cfg).match(/'[^']*'|\S+/g).map(a => a.replace(/^'(.*)'$/, "$1"));
  } else {
    // claudeModel: opus | sonnet | haiku (cloud) | local | local-orchestrator (cloud planner + local executor)
    const cm = (cfg && cfg.claudeModel) || "opus";
    isLocalLlama = cm === "local";
    isLocalOrch = cm === "local-orchestrator";
    if (isLocalLlama) chatEnv.push(...claudeLocalEnv(inContainer ? "code-server" : onVps ? "vps" : "mac"));
    if (!isLocalLlama) cliArgs.push("--model", isLocalOrch ? ((cfg && cfg.claudePlanner) || "opus") : cm);
    if (isLocalOrch) cliArgs.push("--agent", "local-orchestrator");
    // Claude Code refuses --dangerously-skip-permissions as root: on VPS root "Full auto" = acceptEdits
    const pm = (cfg && cfg.claudePerm) || "acceptEdits";
    const asRoot = onVps || (typeof process.getuid === "function" && process.getuid() === 0);  // container user is not root
    if (pm === "bypass" && !asRoot) cliArgs.push("--dangerously-skip-permissions");
    else cliArgs.push("--permission-mode", pm === "bypass" ? "acceptEdits" : pm);
  }
  cliArgs = cliArgs.concat(spec.extraArgs || []);

  const helper = onVps ? VPS_CHAT_HELPER : localChatHelper();
  const parts = [helper || "agy-chat", "open", "--cli", cli, "--key", spec.key, "--cwd", ws];
  if (spec.chatId) parts.push("--id", spec.chatId);
  if (isLocalLlama || isLocalOrch) parts.push("--local");
  for (const e of chatEnv) parts.push("--chat-env", e);
  parts.push("--", ...cliArgs);
  const openCmd = parts.map(shellQuote).join(" ");

  const usesLocalModel = !!(isLocalLlama || isLocalOrch || spec.localModel);
  if (onVps) {
    const pre = cli === "agy" ? "/root/.local/bin/agy-manager.py check-account >/dev/null 2>&1; " : "";
    return { remote: `${pre}${openCmd}`, helperMissing: false, localModel: usesLocalModel };
  }
  if (helper) return { local: openCmd, helperMissing: false, localModel: usesLocalModel };
  // Mac/Linux without agy-chat yet: run the CLI directly (no persistence)
  const bin = cli === "claude" ? "claude" : `"$(command -v agy || echo "$HOME/.local/bin/agy")"`;
  const envPrefix = chatEnv.map(e => { const i = e.indexOf("="); return `${e.slice(0, i)}=${shellQuote(e.slice(i + 1).replace("{key}", spec.key))}`; }).join(" ");
  const idArgs = spec.chatId ? (cli === "claude" ? ["--resume", spec.chatId] : ["--conversation", spec.chatId]) : [];
  return {
    local: `cd ${shellQuote(ws)} 2>/dev/null || cd "$HOME"; ${envPrefix} ${bin} ${idArgs.concat(cliArgs).map(shellQuote).join(" ")}`,
    helperMissing: true,
    localModel: usesLocalModel
  };
}

function sshTarget() {
  const cfg = vscode.workspace.getConfiguration("antigravity");
  const configured = (cfg.get("sshHost") || "").trim();
  const isCodeServerContainer = process.platform === "linux" && fs.existsSync(path.join(os.homedir(), ".ssh/vps_root_key"));
  return configured || (isCodeServerContainer ? "master-vps" : "agentn-vps");
}

// key -> vscode.Terminal for chats opened in this window; keys of chats that use the local model
const chatTerminals = new Map();
const localChatKeys = new Set();

function openChatTerminal(name, key, built) {
  const existing = chatTerminals.get(key);
  if (existing && vscode.window.terminals.includes(existing)) {
    existing.show();
    return existing;
  }
  let script;
  if (built.remote !== undefined && !isRootOnHost()) {
    // reconnect loop: ssh exit 255 = connection lost -> reattach the same dtach session (same --key)
    const ssh = `ssh -t -o ServerAliveInterval=15 -o ServerAliveCountMax=4 -o LogLevel=ERROR ${sshTarget()} ${shellQuote(built.remote)}`;
    script = `while :; do ${ssh}; rc=$?; [ $rc -ne 255 ] && break; printf '\\r\\n[connection lost, reattaching in 2s...]\\r\\n'; sleep 2; done; printf '\\r\\n[chat closed - press Enter to close this tab]'; read -r _`;
  } else {
    const cmd = built.remote !== undefined ? built.remote : built.local;
    script = `${cmd}; printf '\\r\\n[chat closed - press Enter to close this tab]'; read -r _`;
  }
  const shellPath = process.platform === "darwin" ? (fs.existsSync(process.env.SHELL || "") ? process.env.SHELL : "/bin/zsh") : "/bin/bash";
  const term = vscode.window.createTerminal({ name, shellPath, shellArgs: ["-lc", script] });
  chatTerminals.set(key, term);
  if (built.localModel) localChatKeys.add(key);
  term.show();
  return term;
}

function closeMatchingTerminals(prefix) {
  vscode.window.terminals.forEach(t => {
    if (t.name.includes(prefix)) {
      t.dispose();
    }
  });
}

class AgySidebarProvider {
  constructor(context) {
    this.context = context;
    this._view = null;
    this._htmlInitialized = false;
    this._updateTimer = null;
    this._availableUpdateVersion = null;
  }

  scheduleUpdate(delayMs = 250) {
    if (this._updateTimer) clearTimeout(this._updateTimer);
    this._updateTimer = setTimeout(() => {
      this._updateTimer = null;
      this.update();
    }, delayMs);
  }

  resolveWebviewView(webviewView) {
    this._view = webviewView;
    this._htmlInitialized = false;
    webviewView.webview.options = { enableScripts: true };
    webviewView.webview.html = this.getStaticShellHtml();
    this._htmlInitialized = true;

    webviewView.onDidChangeVisibility(() => {
      if (webviewView.visible) {
        try {
          this._view.webview.postMessage({ type: "nudgePaint" });
        } catch (e) {}
        this.scheduleUpdate(150);
      }
    });

    webviewView.webview.onDidReceiveMessage(async (msg) => {
      if (msg.type === "ready") {
        this.update();
      } else if (msg.type === "refresh") {
        await syncLocalChatsToVps(this.context);
        await syncClaudeSessionsToVps(this.context);
        await this.update();
      } else if (msg.type === "loadLlm") {
        const ctx = Number(msg.contextSize) || (this._lastCfg && this._lastCfg.contextSize) || 32768;
        const model = msg.model || undefined;
        try { this._view.webview.postMessage({ type: "llmStatus", llm: { state: "loading", label: "Loading…", conn: `ctx ${Math.round(ctx / 1024)}k` } }); } catch (e) {}
        const res = await runApi(this.context, "/v1/llm/load", "POST", { model, ctx });
        if (!res || res.ok === false) vscode.window.showErrorMessage(`Load failed: ${(res && res.error) || "no answer"}`);
        await this.update();
      } else if (msg.type === "unloadLlm") {
        try { this._view.webview.postMessage({ type: "llmStatus", llm: { state: "loading", label: "Unloading…", conn: "" } }); } catch (e) {}
        const res = await runApi(this.context, "/v1/llm/unload", "POST", {});
        if (!res || res.ok === false) vscode.window.showErrorMessage(`Unload failed: ${(res && res.error) || "no answer"}`);
        await this.update();
      } else if (msg.type === "setCli") {
        await this.context.globalState.update("chat_cli", msg.cli === "claude" ? "claude" : "agy");
      } else if (msg.type === "saveClaudeCfg") {
        const c = msg.cfg || {};
        await this.context.globalState.update("claude_cfg", { claudeModel: c.claudeModel, claudePlanner: c.claudePlanner, claudePerm: c.claudePerm });
        this.scheduleUpdate(100);
      } else if (msg.type === "lockLlm") {
        // toggle from fresh backend state (the panel's copy can be a moment old)
        const now = await runApi(this.context, "/v1/llm/status");
        const on = msg.toggle ? !((now && now.lock) || {}).on : !!msg.on;
        const res = await runApi(this.context, "/v1/llm/lock", "POST", { on, by: "panel" });
        if (!res || res.ok === false) vscode.window.showErrorMessage(`Lock failed: ${(res && res.error) || "no answer"}`);
        await this.update();
      } else if (msg.type === "chatAction") {
        const action = ["suspend", "release", "end"].includes(msg.action) ? msg.action : null;
        if (!action) return;
        if (action === "end") {
          const ans = await vscode.window.showWarningMessage(`End chat ${shortKey(msg.key)}? Its CLI process stops.`, { modal: true }, "End chat");
          if (ans !== "End chat") return;
        }
        const res = await runApi(this.context, `/v1/llm/chats/${encodeURIComponent(msg.key)}/${action}`, "POST", {});
        if (!res || res.ok === false) vscode.window.showErrorMessage(`${action} failed: ${(res && res.error) || "no answer"}`);
        await this.update();
      } else if (msg.type === "gpuCap") {
        const raw = (this._lastLlmRaw || {});
        if (!(raw.gpu && raw.gpu.sudo_ok)) { vscode.window.showWarningMessage("The GPU cap needs the one-time sudoers rule on the Mac (set up at the end)."); return; }
        if (Number(msg.mb) === 22528) {
          const ans = await vscode.window.showWarningMessage("22 GiB: close every app except Safari first.", { modal: true }, "Set 22 GiB");
          if (ans !== "Set 22 GiB") return;
        }
        const res = await runApi(this.context, "/v1/llm/gpu-cap", "POST", { mb: Number(msg.mb) });
        if (!res || res.ok === false) vscode.window.showErrorMessage(`GPU cap failed: ${(res && res.error) || "no answer"}`);
        await this.update();
      } else if (msg.type === "installUpdate") {
        await checkForUpdates(this.context, true);
      } else if (msg.type === "setChatTag") {
        await runRemote(this.context, ["set-chat-tag", msg.id, msg.tag]);
        await this.update();
      } else if (msg.type === "saveConfig") {
        const localOverrides = {
          contextSize: Number(msg.config.contextSize) || 16384,
          useLocalLlama: msg.config.modelBase === "local-llama",
          useLocalOrchestrator: msg.config.modelBase === "local-orchestrator",
          plannerModel: msg.config.plannerModel || "gemini-4-hydrogen",
          plannerMigrated: true,
          localEffort: msg.config.effort || "high",
          execMode: msg.config.execMode || "bypass"
        };
        await this.context.globalState.update("antigravity_local_overrides", localOverrides);

        if (msg.config.modelBase === "local-llama") {
          vscode.window.setStatusBarMessage(`Agentᴺ: local-llama (${localOverrides.localEffort}, ctx ${localOverrides.contextSize})`, 3000);
        } else if (msg.config.modelBase === "local-orchestrator") {
          vscode.window.setStatusBarMessage(`Agents: hybrid (${localOverrides.plannerModel} → local model)`, 3000);
        } else {
          const remoteCfg = Object.assign({}, msg.config);
          delete remoteCfg.contextSize;
          delete remoteCfg.plannerModel;
          const b64Cfg = Buffer.from(JSON.stringify(remoteCfg), "utf8").toString("base64");
          const res = await runRemote(this.context, ["save-config", b64Cfg]);
          if (res && res.error) {
            vscode.window.showErrorMessage(`Agentᴺ config save failed: ${res.error}`);
          } else {
            const resolved = res && res.config ? res.config.resolvedModel : "";
            vscode.window.setStatusBarMessage(`Agentᴺ: Active model set to ${resolved}`, 3000);
          }
        }
        await this.update();
      } else if (msg.type === "openChat") {
        const env = detectEnvironment();
        const shortId = msg.id.slice(0, 8);
        const ws = msg.workspace || env.defaultRoot;
        if (env.runLocal && !isRootOnHost() && (msg.cli || "agy") !== "claude" && ((this._lastChats || []).find(c => c.id === msg.id) || {}).cli !== "claude") {
          const match = (this._lastChats || []).find(c => c.id === msg.id);
          const vpsUpdated = match && match.updated ? Number(match.updated) : 0;
          const okDb = await ensureLocalConversationDb(this.context, msg.id, vpsUpdated);
          if (!okDb) return;
        }
        const row = (this._lastChats || []).find(c => c.id === msg.id && (!msg.cli || c.cli === msg.cli)) || {};
        const cli = (msg.cli || row.cli) === "claude" ? "claude" : "agy";
        const key = row.key || `${cli}-${msg.id}`;
        const open = chatTerminals.get(key);
        if (open && vscode.window.terminals.includes(open)) { open.show(); return; }
        let runWs = ws;
        if (cli === "claude" && !row.live) {
          // claude --resume only finds a session in the project folder of the folder it runs in
          if (claudeRunsInContainer("claude")) {
            if (row.device === "code-server" && row.workspace && fs.existsSync(row.workspace)) {
              runWs = row.workspace;
            } else {
              const prep = await runApi(this.context, `/v1/chats/claude/${msg.id}/prepare`, "POST", { target: "code-server" });
              if (!prep || !prep.ok) { vscode.window.showErrorMessage(`Cannot open Claude chat: ${(prep && prep.error) || "no answer"}`); return; }
              runWs = prep.cwd;
            }
          } else if (env.isVps) {
            const prep = await runApi(this.context, `/v1/chats/claude/${msg.id}/prepare`, "POST", {});
            if (!prep || !prep.ok) { vscode.window.showErrorMessage(`Cannot open Claude chat: ${(prep && prep.error) || "no answer"}`); return; }
            runWs = prep.cwd;
          } else {
            runWs = await ensureLocalClaudeSession(this.context, Object.assign({ id: msg.id }, row));
            if (!runWs) return;
          }
        }
        const built = buildChatCommand(Object.assign({}, this._lastCfg, cli === "claude" && row.model === "local-llm" ? { claudeModel: "local" } : {}), { cli, ws: runWs, chatId: msg.id, key });
        openChatTerminal(`${cli === "claude" ? "CLAUDE" : "AGY"} · ${truncateText(msg.title || shortId, 28)} · ${shortKey(key)}`, key, built);
        this.scheduleUpdate(800);
      } else if (msg.type === "newChat") {
        const env = detectEnvironment();
        const ws = msg.workspace || env.defaultRoot;
        const tag = ws === "/" ? "root" : (ws.split("/").filter(Boolean).pop() || "root");
        const suffix = Date.now().toString().slice(-4);
        const cli = (msg.cli || this.context.globalState.get("chat_cli", "agy")) === "claude" ? "claude" : "agy";
        const key = newChatKey(cli);
        const built = buildChatCommand(this._lastCfg, { cli, ws, key });
        openChatTerminal(`${cli === "claude" ? "CLAUDE" : "AGY"} · ${tag} · ${shortKey(key)}`, key, built);
        this.scheduleUpdate(800);
      } else if (msg.type === "continueLast") {
        const env = detectEnvironment();
        const ws = msg.workspace || env.defaultRoot;
        const key = newChatKey("agy");
        const built = buildChatCommand(this._lastCfg, { cli: "agy", ws, key, extraArgs: ["-c"] });
        openChatTerminal(`AGY · Continue · ${shortKey(key)}`, key, built);
        this.scheduleUpdate(800);
      } else if (msg.type === "renameChat") {
        const newTitle = await vscode.window.showInputBox({ prompt: "New title for chat " + String(msg.id).slice(0, 8), value: msg.title || "" });
        if (newTitle !== undefined && newTitle.trim()) {
          const res = await runApi(this.context, "/v1/chats/rename", "POST", { cli: msg.cli || "agy", id: msg.id, title: newTitle.trim() });
          if (!res || res.ok === false) vscode.window.showErrorMessage(`Rename failed: ${(res && res.error) || "no answer"}`);
          await this.update();
        }
      } else if (msg.type === "deleteChats" || msg.type === "deleteChat") {
        const items = Array.isArray(msg.items) ? msg.items : msg.id ? [{ cli: msg.cli || "agy", id: msg.id, title: msg.title }] : (msg.ids || []).map(id => ({ cli: "agy", id }));
        if (!items.length) return;
        const what = items.length === 1 ? `"${items[0].title || items[0].id}"` : `${items.length} chats`;
        const ans = await vscode.window.showWarningMessage(`Delete ${what}? Claude chats go to a trash folder on the VPS.`, { modal: true }, "Delete");
        if (ans === "Delete") {
          const res = await runApi(this.context, "/v1/chats/delete", "POST", { items: items.map(i => ({ cli: i.cli, id: i.id })) });
          if (!res || res.ok === false) vscode.window.showErrorMessage(`Delete failed: ${(res && res.error) || "no answer"}`);
          await this.update();
        }
      } else if (msg.type === "browseChatFile") {
        const uris = await vscode.window.showOpenDialog({
          canSelectMany: false,
          filters: { "JSON Files": ["json"] },
          openLabel: "Import Chat JSON"
        });
        if (uris && uris[0]) {
          try {
            const raw = fs.readFileSync(uris[0].fsPath, "utf8");
            const b64 = Buffer.from(raw, "utf8").toString("base64");
            const res = await runRemote(this.context, ["import-chat", b64]);
            if (res && res.ok) {
              vscode.window.showInformationMessage(`Imported chat: ${res.title || res.id}`);
              await this.update();
            } else {
              vscode.window.showErrorMessage(`Import failed: ${(res && res.error) || "Invalid JSON"}`);
            }
          } catch (err) {
            vscode.window.showErrorMessage(`Import failed: ${err.message}`);
          }
        }
      } else if (msg.type === "importChatContent") {
        try {
          const b64 = Buffer.from(msg.content, "utf8").toString("base64");
          const res = await runRemote(this.context, ["import-chat", b64]);
          if (res && res.ok) {
            vscode.window.showInformationMessage(`Imported chat: ${res.title || res.id}`);
            await this.update();
          } else {
            vscode.window.showErrorMessage(`Import failed: ${(res && res.error) || "Invalid JSON"}`);
          }
        } catch (err) {
          vscode.window.showErrorMessage(`Import failed: ${err.message}`);
        }
      } else if (msg.type === "focusTerminal") {
        const t = vscode.window.terminals.find(term => term.name === msg.name);
        if (t) t.show();
      } else if (msg.type === "closeTerminal") {
        const t = vscode.window.terminals.find(term => term.name === msg.name);
        if (t) t.dispose();
        this.scheduleUpdate(200);
      } else if (msg.type === "closeAllTerminals") {
        closeMatchingTerminals("AGY ·");
        this.scheduleUpdate(200);
      } else if (msg.type === "enforceAccount") {
        const res = await runRemote(this.context, ["enforce-account"]);
        if (res && res.error) {
          vscode.window.showErrorMessage(`Account enforcement failed: ${res.error}`);
        } else {
          const killed = (res && Array.isArray(res.killedPids)) ? res.killedPids.length : 0;
          const removed = (res && res.removedWrongToken) ? ` Cleared non-default token (${res.removedWrongToken}).` : "";
          vscode.window.showInformationMessage(
            `Default account enforced (${killed} stale session(s) cleaned).${removed}`
          );
        }
        await this.update();
      }
    });

    this.update();
  }

  async update() {
    if (!this._view) return;
    if (!this._htmlInitialized) {
      this._view.webview.html = this.getStaticShellHtml();
      this._htmlInitialized = true;
    }

    const data = await runRemote(this.context, ["status"]);
    const baseCfg = data.config || {
      modelBase: "gemini-4-argon",
      effort: "high",
      resolvedModel: "gemini-4-argon-high",
      execMode: "bypass",
      allowNonWorkspaceAccess: true,
      autoSave: true
    };
    const localOverrides = this.context.globalState.get("antigravity_local_overrides", {});
    const mergedCfg = Object.assign({}, baseCfg, {
      contextSize: localOverrides.contextSize || 16384,
      plannerModel: (localOverrides.plannerMigrated ? localOverrides.plannerModel : "") || "gemini-4-hydrogen"
    });
    const ctxLabel = mergedCfg.contextSize >= 1048576 ? "1M" : `${Math.round(mergedCfg.contextSize / 1024)}K`;

    if (localOverrides.useLocalOrchestrator) {
      mergedCfg.modelBase = "local-orchestrator";
      mergedCfg.effort = (localOverrides.plannerMigrated ? localOverrides.localEffort : "") || "medium";
      mergedCfg.resolvedModel = `Hybrid (${(PLANNERS.find(p => p.base === mergedCfg.plannerModel) || { label: mergedCfg.plannerModel }).label} → local)`;
      if (localOverrides.execMode) mergedCfg.execMode = localOverrides.execMode;
    } else if (localOverrides.useLocalLlama) {
      mergedCfg.modelBase = "local-llama";
      mergedCfg.effort = localOverrides.localEffort || "high";
      mergedCfg.resolvedModel = `Local model (${mergedCfg.effort})`;
      if (localOverrides.execMode) mergedCfg.execMode = localOverrides.execMode;
    }

    const env = detectEnvironment();
    const openTerms = (vscode.window.terminals || []).filter(t => t.name.startsWith("AGY ·") || t.name.startsWith("TMUX ·"));

    Object.assign(mergedCfg, this.context.globalState.get("claude_cfg", {}));
    this._lastCfg = mergedCfg;
    // one list: agy + Claude Code, every device (falls back to the agy-only list if the API is older)
    const unified = await runApi(this.context, "/v1/chats");
    this._lastChats = unified && unified.ok
      ? unified.chats.map(c => Object.assign({}, c, { tag: c.device, updated: c.updated }))
      : (data.chats || []);

    const llm = await getLlmStatus(env, this.context);
    this._lastLlmRaw = llm.raw || null;
    const payload = {
      config: mergedCfg,
      sa: data.sa || {
        email: "",
        activeEmail: "",
        defaultEmail: "",
        valid: true,
        mismatch: false,
        missingToken: false,
        staleOtherSessions: 0,
        staleOtherAccounts: []
      },
      chats: this._lastChats,
      llmRaw: llm.raw || null,
      cli: this.context.globalState.get("chat_cli", "agy"),
      claudeCfg: this.context.globalState.get("claude_cfg", {}),
      error: data.error || "",
      env,
      llm,
      planners: PLANNERS,
      workspaceOptions: getWorkspaceOptions(env),
      activeDevice: getDeviceTag(),
      activeTerminals: openTerms.map(t => ({
        name: t.name,
        active: vscode.window.activeTerminal === t
      })),
      updateVersion: this._availableUpdateVersion || ""
    };

    try {
      this._view.webview.postMessage({ type: "state", data: payload });
    } catch (e) {}
  }

  getStaticShellHtml() {
    return require("./webview").getHtml(PLANNERS);
  }

}

const RELEASES_API = "https://api.github.com/repos/ganeshadhikarisrinivas/agentn-unified-agents/releases/latest";

const newer = (a, b) => {
  const pa = String(a).split(".").map(Number), pb = String(b).split(".").map(Number);
  for (let i = 0; i < 3; i++) if ((pa[i] || 0) !== (pb[i] || 0)) return (pa[i] || 0) > (pb[i] || 0);
  return false;
};

// Updates come from GitHub Releases: the newest release's .vsix asset.
async function checkForUpdates(context, manual = false, provider = null) {
  try {
    const res = await fetch(RELEASES_API, { headers: { Accept: "application/vnd.github+json", "User-Agent": "agentn-unified-agents" } });
    if (!res.ok) return;
    const rel = await res.json();
    const latest = String(rel.tag_name || "").replace(/^v/, "");
    const asset = (rel.assets || []).find(a => a.name.endsWith(".vsix"));
    const current = context.extension.packageJSON.version;
    if (latest && asset && newer(latest, current)) {
      if (provider) {
        provider._availableUpdateVersion = latest;
        provider.scheduleUpdate(100);
      }
      const act = await vscode.window.showInformationMessage(
        `Agentᴺ v${latest} is available (current: v${current}). Update now?`,
        "Update Now",
        "Later"
      );
      if (act === "Update Now") {
        const tempPath = path.join(os.tmpdir(), "agentn-unified-agents-update.vsix");
        const dlRes = await fetch(asset.browser_download_url);
        if (!dlRes.ok) throw new Error(`download failed (HTTP ${dlRes.status})`);
        fs.writeFileSync(tempPath, Buffer.from(await dlRes.arrayBuffer()));
        await vscode.commands.executeCommand("workbench.extensions.installExtension", vscode.Uri.file(tempPath));
        const r = await vscode.window.showInformationMessage(`Agentᴺ updated to v${latest}. Reload window?`, "Reload Window");
        if (r === "Reload Window") vscode.commands.executeCommand("workbench.action.reloadWindow");
      }
    } else if (manual) {
      vscode.window.showInformationMessage(`Agentᴺ is up to date (v${current}).`);
    }
  } catch (e) {
    if (manual) vscode.window.showErrorMessage(`Update check failed: ${e.message}`);
  }
}

let _chatSyncRunning = false;

async function syncLocalChatsToVps(context) {
  if (_chatSyncRunning) return 0;
  if (!shouldRunLocally() || isRootOnHost()) return 0;
  const token = await getApiToken(context);
  if (!token) return 0;

  const baseDir = path.join(os.homedir(), ".gemini", "antigravity-cli");
  const brainDir = path.join(baseDir, "brain");
  if (!fs.existsSync(brainDir)) return 0;

  _chatSyncRunning = true;
  let uploaded = 0;
  try {
    const cfg = vscode.workspace.getConfiguration("antigravity");
    const baseUrl = (cfg.get("apiUrl") || "https://api.agentn.co").replace(/\/+$/, "");
    const deviceTag = getDeviceTag();
    const uuidRe = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

    let localIdx = {};
    try {
      const idxFile = path.join(baseDir, "auto_saved_index.json");
      if (fs.existsSync(idxFile)) localIdx = JSON.parse(fs.readFileSync(idxFile, "utf8"));
    } catch (e) {}

    const synced = Object.assign({}, context.globalState.get("synced_chat_mtimes", {}));
    const entries = fs.readdirSync(brainDir, { withFileTypes: true });
    let dirty = false;

    for (const ent of entries) {
      if (!ent.isDirectory() || !uuidRe.test(ent.name)) continue;
      const cid = ent.name;
      const tPath = path.join(brainDir, cid, ".system_generated", "logs", "transcript.jsonl");
      if (!fs.existsSync(tPath)) continue;

      let stat;
      try {
        stat = fs.statSync(tPath);
      } catch (e) { continue; }
      if (!stat.size || (synced[cid] && stat.mtimeMs <= synced[cid])) continue;

      try {
        const rawLines = fs.readFileSync(tPath, "utf8").split(/\r?\n/).filter(Boolean);
        const steps = [];
        const cleanChatTitle = (raw) => {
          if (!raw || typeof raw !== "string") return "";
          return raw
            .replace(/<ADDITIONAL_METADATA>[\s\S]*?<\/ADDITIONAL_METADATA>/gi, "")
            .replace(/<USER_SETTINGS_CHANGE>[\s\S]*?<\/USER_SETTINGS_CHANGE>/gi, "")
            .replace(/<\/?USER_REQUEST>/gi, "")
            .replace(/<[^>]+>/g, "")
            .replace(/^[>\s]+/, "")
            .replace(/\s+/g, " ")
            .trim()
            .slice(0, 90);
        };
        let title = cleanChatTitle((localIdx[cid] && localIdx[cid].title) || "");
        for (const ln of rawLines) {
          try {
            const obj = JSON.parse(ln);
            if (!obj || typeof obj !== "object") continue;
            if (!title && obj.type === "USER_INPUT" && typeof obj.content === "string") {
              title = cleanChatTitle(obj.content);
            }
            if (typeof obj.content === "string" && obj.content.length > 24000) {
              obj.content = obj.content.slice(0, 24000) + "\n...[truncated]";
            }
            if (obj.type && obj.content !== undefined) {
              steps.push(obj);
            }
          } catch (e) {}
        }
        if (!steps.length) continue;

        const openWs = vscode.workspace.workspaceFolders && vscode.workspace.workspaceFolders[0]
          ? vscode.workspace.workspaceFolders[0].uri.fsPath
          : os.homedir();
        const payload = {
          id: cid,
          title: title || `Mac Chat ${cid.slice(0, 8)}`,
          workspace: (localIdx[cid] && localIdx[cid].workspace) || openWs,
          updated: stat.mtimeMs / 1000,
          tag: deviceTag,
          steps
        };

        const res = await fetch(`${baseUrl}/v1/agy/chats/autosave`, {
          method: "POST",
          headers: {
            "Accept": "application/json",
            "Content-Type": "application/json",
            "Authorization": `Bearer ${token}`
          },
          body: JSON.stringify(payload)
        });
        if (res.ok) {
          try {
            const localDbPath = path.join(baseDir, "conversations", `${cid}.db`);
            if (fs.existsSync(localDbPath)) {
              const dbStat = fs.statSync(localDbPath);
              if (dbStat.size > 0 && dbStat.size <= 35 * 1024 * 1024) {
                const dbBuf = fs.readFileSync(localDbPath);
                await fetch(`${baseUrl}/v1/agy/chats/${cid}/db`, {
                  method: "POST",
                  headers: {
                    "Accept": "application/json",
                    "Content-Type": "application/json",
                    "Authorization": `Bearer ${token}`
                  },
                  body: JSON.stringify({
                    base64: dbBuf.toString("base64"),
                    updatedMs: dbStat.mtimeMs
                  })
                });
              }
            }
          } catch (e) {}

          synced[cid] = stat.mtimeMs;
          dirty = true;
          uploaded++;
        }
      } catch (e) {}
    }

    if (dirty) {
      await context.globalState.update("synced_chat_mtimes", synced);
    }
  } finally {
    _chatSyncRunning = false;
  }
  return uploaded;
}

// ---------- Claude Code sessions: upload (Mac -> VPS) and fetch for a cross-device resume ----------
const SID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
const claudeProjectsDir = () => path.join(os.homedir(), ".claude", "projects");
const encodeCwd = (cwd) => String(cwd).replace(/[^A-Za-z0-9]/g, "-");
let _claudeSyncRunning = false;

async function syncClaudeSessionsToVps(context) {
  if (_claudeSyncRunning || detectEnvironment().isVps) return 0;
  const root = claudeProjectsDir();
  if (!fs.existsSync(root)) return 0;
  _claudeSyncRunning = true;
  let uploaded = 0;
  try {
    const zlib = require("zlib");
    const synced = Object.assign({}, context.globalState.get("synced_claude_mtimes", {}));
    for (const project of fs.readdirSync(root)) {
      const dir = path.join(root, project);
      let files = [];
      try { files = fs.readdirSync(dir).filter(f => f.endsWith(".jsonl") && SID_RE.test(f.slice(0, -6))); } catch (e) { continue; }
      for (const f of files) {
        const fp = path.join(dir, f);
        let st;
        try { st = fs.statSync(fp); } catch (e) { continue; }
        const k = `${project}/${f}`;
        if (!st.size || (synced[k] && st.mtimeMs <= synced[k])) continue;
        const gz = zlib.gzipSync(fs.readFileSync(fp)).toString("base64");
        const res = await runApi(context, "/v1/chats/claude/upload", "POST", { device: getDeviceTag(), project, id: f.slice(0, -6), gz, mtime: Math.round(st.mtimeMs) });
        if (res && res.ok) { synced[k] = st.mtimeMs; uploaded++; }
      }
    }
    await context.globalState.update("synced_claude_mtimes", synced);
  } catch (e) {
  } finally {
    _claudeSyncRunning = false;
  }
  return uploaded;
}

// Mac: make a Claude session from another device resumable here; returns the folder to run `claude --resume` in
async function ensureLocalClaudeSession(context, row) {
  const root = claudeProjectsDir();
  if (fs.existsSync(root)) {
    for (const project of fs.readdirSync(root)) {
      if (fs.existsSync(path.join(root, project, `${row.id}.jsonl`))) {
        return row.workspace && fs.existsSync(row.workspace) ? row.workspace : os.homedir();
      }
    }
  }
  const d = await runApi(context, `/v1/chats/claude/${row.id}`);
  if (!d || !d.ok) {
    vscode.window.showErrorMessage(`Could not fetch Claude chat ${row.id.slice(0, 8)}: ${(d && d.error) || "no answer"}`);
    return null;
  }
  const cwd = d.workspace && fs.existsSync(d.workspace) ? d.workspace : os.homedir();
  const dir = path.join(root, encodeCwd(cwd));
  fs.mkdirSync(dir, { recursive: true });
  fs.writeFileSync(path.join(dir, `${row.id}.jsonl`), require("zlib").gunzipSync(Buffer.from(d.gz, "base64")));
  return cwd;
}

async function ensureLocalConversationDb(context, cid, vpsUpdatedSec = 0) {
  const convDir = path.join(os.homedir(), ".gemini", "antigravity-cli", "conversations");
  const localDb = path.join(convDir, `${cid}.db`);
  let needsDownload = !fs.existsSync(localDb);
  if (!needsDownload && vpsUpdatedSec > 0) {
    try {
      const st = fs.statSync(localDb);
      if ((vpsUpdatedSec * 1000) > (st.mtimeMs + 2000)) {
        needsDownload = true;
      }
    } catch (e) {
      needsDownload = true;
    }
  }
  if (!needsDownload) return true;

  const token = await getApiToken(context);
  if (!token) {
    vscode.window.showErrorMessage("Agentᴺ access token is required to download this chat from VPS.");
    return false;
  }
  const cfg = vscode.workspace.getConfiguration("antigravity");
  const baseUrl = (cfg.get("apiUrl") || "https://api.agentn.co").replace(/\/+$/, "");

  return await vscode.window.withProgress(
    {
      location: vscode.ProgressLocation.Notification,
      title: `Syncing chat ${cid.slice(0, 8)} from VPS...`,
      cancellable: false
    },
    async () => {
      try {
        const res = await fetch(`${baseUrl}/v1/agy/chats/${cid}/db`, {
          headers: { "Authorization": `Bearer ${token}` }
        });
        if (!res.ok) {
          let errMsg = `HTTP ${res.status}`;
          try {
            const j = await res.json();
            if (j && j.error) errMsg = j.error;
          } catch (e) {}
          vscode.window.showWarningMessage(`Cannot resume chat ${cid.slice(0, 8)} locally: ${errMsg}`);
          return false;
        }
        const buf = Buffer.from(await res.arrayBuffer());
        fs.mkdirSync(convDir, { recursive: true });
        const tmpFile = path.join(convDir, `.${cid}.tmp-${Date.now()}`);
        fs.writeFileSync(tmpFile, buf, { mode: 0o600 });
        fs.renameSync(tmpFile, localDb);
        try { fs.unlinkSync(`${localDb}-wal`); } catch (e) {}
        try { fs.unlinkSync(`${localDb}-shm`); } catch (e) {}
        return true;
      } catch (e) {
        vscode.window.showErrorMessage(`Failed to download chat ${cid.slice(0, 8)}: ${e.message}`);
        return false;
      }
    }
  );
}

// The chat you are in is the one that runs on the local model: focusing its terminal activates it.
let _activateTimer = null;
function watchTerminalFocus(context) {
  return vscode.window.onDidChangeActiveTerminal((term) => {
    if (!term) return;
    let key = null;
    for (const [k, t] of chatTerminals.entries()) if (t === term) key = k;
    if (!key) return;
    clearTimeout(_activateTimer);
    _activateTimer = setTimeout(() => {
      const chatId = (key.match(/^(?:agy|claude)-([0-9a-f]{8}-[0-9a-f-]{27})$/) || [])[1];
      const local = localChatKeys.has(key);
      const device = key.startsWith("claude-") && claudeRunsInContainer("claude") ? "code-server" : detectEnvironment().isVps ? "VPS" : "Mac";
      runApi(context, "/v1/llm/activate", "POST", { key, chatId, register: local, device }).catch(() => {});
    }, 400);
  });
}

function activate(context) {
  context.subscriptions.push(watchTerminalFocus(context));
  const provider = new AgySidebarProvider(context);
  const runSyncAndRefresh = async (refreshUi = false) => {
    const count = (await syncLocalChatsToVps(context)) + (await syncClaudeSessionsToVps(context));
    if (refreshUi || count > 0) {
      await provider.update();
    }
  };
  const syncTimer = setInterval(() => { runSyncAndRefresh(false); }, 20000);
  const updateTimer = setInterval(() => {
    const cfg = vscode.workspace.getConfiguration("antigravity");
    if (cfg.get("autoUpdate", true)) {
      checkForUpdates(context, false, provider);
    }
  }, 300000);

  context.subscriptions.push(
    { dispose: () => clearInterval(syncTimer) },
    { dispose: () => clearInterval(updateTimer) },
    vscode.window.registerWebviewViewProvider("antigravityMasterView", provider, {
      webviewOptions: { retainContextWhenHidden: true }
    }),
    vscode.commands.registerCommand("antigravity.refreshChats", async () => {
      await syncLocalChatsToVps(context);
      await syncClaudeSessionsToVps(context);
      await provider.update();
    }),
    vscode.commands.registerCommand("antigravity.checkForUpdates", () => checkForUpdates(context, true, provider)),
    vscode.commands.registerCommand("antigravity.setApiToken", async () => {
      const val = await vscode.window.showInputBox({
        prompt: "Enter your Agentᴺ access token (from VPS /root/.agy_api_token):",
        password: true,
        ignoreFocusOut: true
      });
      if (val && val.trim()) {
        await context.secrets.store("agy_api_token", val.trim());
        vscode.window.showInformationMessage("Agentᴺ token saved successfully!");
        await syncLocalChatsToVps(context);
        await syncClaudeSessionsToVps(context);
      await syncClaudeSessionsToVps(context);
        provider.update();
      }
    }),
    vscode.commands.registerCommand("antigravity.setDeviceTag", async () => {
      const choice = await vscode.window.showQuickPick(["Mac", "iPad", "Linux", "auto"], {
        placeHolder: "Select your active device tag for chats"
      });
      if (choice) {
        await vscode.workspace.getConfiguration("antigravity").update("deviceTag", choice, vscode.ConfigurationTarget.Global);
        vscode.window.showInformationMessage(`Active device tag set to: ${choice}`);
        provider.update();
      }
    }),
    vscode.window.onDidOpenTerminal(() => provider.scheduleUpdate(300)),
    vscode.window.onDidCloseTerminal(() => runSyncAndRefresh(true)),
    vscode.window.onDidChangeActiveTerminal(() => provider.scheduleUpdate(300))
  );

  setTimeout(() => runSyncAndRefresh(false), 4000);

  const cfg = vscode.workspace.getConfiguration("antigravity");
  if (cfg.get("autoUpdate", true)) {
    setTimeout(() => checkForUpdates(context, false, provider), 3000);
  }
}

module.exports = { activate };
