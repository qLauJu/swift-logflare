// Webview UI for the unified agy + Claude Code panel (source: antigravity-master/webview.js).
// Thin client: it renders state sent by extension.js and posts messages back; every action is confirmed by
// the backend status that comes back, never assumed.

const AGY_MODELS = [
  ["local-orchestrator", "Hybrid · cloud planner → local model"],
  ["local-llama", "Local model (Mac)"],
  ["gemini-4-neon", "Gemini 4 Neon"],
  ["gemini-4-hydrogen", "Gemini 4 Hydrogen"],
  ["gemini-4-carbon", "Gemini 4 Carbon"],
  ["gemini-4-argon", "Gemini 4 Argon"],
  ["gemini-3.8-flash", "Gemini 3.8 Flash"],
  ["gemini-3.7-flash", "Gemini 3.7 Flash"],
  ["gemini-3.6-flash", "Gemini 3.6 Flash"],
  ["gemini-3.5-flash", "Gemini 3.5 Flash"],
  ["gemini-3.1-pro-low-thinking", "Gemini 3.1 Pro"],
  ["gemini-3.1-flash-lite-preview", "Gemini 3.1 Flash Lite"],
  ["gemini-3-flash-preview", "Gemini 3 Flash"]
];
const AGY_EFFORTS = {
  "local-llama": ["low", "medium", "high", "max"],
  "gemini-4-neon": ["low", "medium", "high", "xhigh"],
  "gemini-4-hydrogen": ["low", "medium", "high", "xhigh"],
  "gemini-3.1-pro-low-thinking": ["low"],
  "gemini-3.1-flash-lite-preview": ["default"],
  "gemini-3-flash-preview": ["default"]
};
const AGY_MODES = [["bypass", "Full auto"], ["auto", "Auto"], ["accept-edits", "Accept edits"], ["plan", "Plan only"]];
const CLAUDE_MODELS = [
  ["opus", "Claude Opus"], ["sonnet", "Claude Sonnet"], ["haiku", "Claude Haiku"],
  ["local", "Local model (Mac)"], ["local-orchestrator", "Hybrid · cloud planner → local model"]
];
const CLAUDE_PERMS = [["bypass", "Full auto"], ["acceptEdits", "Accept edits"], ["default", "Ask"], ["plan", "Plan only"]];

function getHtml(planners) {
  return `<!DOCTYPE html>
<html>
<head>
<meta charset="UTF-8" />
<style>
  @import url('https://fonts.googleapis.com/css2?family=DM+Sans:opsz,wght@9..40,400;9..40,500;9..40,600&display=swap');
  /* Violet: black-first, saturated violet fills, lime live signal. Theme-aware (dark + light). */
  :root {
    --bg: var(--vscode-sideBar-background, var(--vscode-editor-background));
    --fg: var(--vscode-foreground);
    --muted: var(--vscode-descriptionForeground);
    --violet: #7c4dff; --violet-hi: #9d7bff; --violet-text: #b49bff;
    --live: #d4ff5c; --live-text: #d4ff5c;
    --warn: #f5c451; --danger: #ff7a85; --claude: #e0a27c;
    --card: color-mix(in srgb, var(--fg) 6%, var(--bg));
    --field: color-mix(in srgb, var(--fg) 6%, var(--bg));
    --field-hi: color-mix(in srgb, var(--fg) 10%, var(--bg));
    --soft: color-mix(in srgb, var(--fg) 8%, transparent);
    --soft2: color-mix(in srgb, var(--fg) 13%, transparent);
    --row: color-mix(in srgb, var(--fg) 5%, transparent);
    --bar: color-mix(in srgb, var(--violet) 20%, var(--bg));
    --bar-hi: color-mix(in srgb, var(--violet) 30%, var(--bg));
    --pill: var(--fg); --pill-fg: var(--bg);
    --menu: color-mix(in srgb, var(--fg) 9%, var(--bg));
    --shadow: 0 16px 40px -12px rgba(0,0,0,.65), 0 0 0 1px color-mix(in srgb, var(--fg) 8%, transparent);
    --ease: cubic-bezier(.22,.8,.24,1);
    --font: 'DM Sans', var(--vscode-font-family), system-ui, sans-serif;
  }
  body.vscode-dark, body.vscode-high-contrast { --pill: #fff; --pill-fg: #0a0a0a; }
  body.vscode-light { --pill: #111; --pill-fg: #fff; --violet-text: #5b2fe0; --live: #5f9c00; --live-text: #4d8000; --warn: #b7791f; --danger: #d1434f; --claude: #b4643a;
    --shadow: 0 16px 40px -14px rgba(0,0,0,.25), 0 0 0 1px rgba(0,0,0,.06); }
  html, body { scrollbar-width: none; }
  ::-webkit-scrollbar { display: none; width: 0; height: 0; }
  * { box-sizing: border-box; }
  body { margin: 0; padding: 12px 14px 28px; font: 12.5px/1.45 var(--font); color: var(--fg); background: transparent; -webkit-font-smoothing: antialiased; }
  button { font: inherit; color: inherit; background: none; border: 0; margin: 0; padding: 0; cursor: pointer; outline: none; }
  button:focus-visible, select:focus-visible, input:focus-visible, .meter:focus-visible { outline: none; box-shadow: 0 0 0 2px color-mix(in srgb, var(--violet) 60%, transparent); }
  button:disabled { opacity: .38; cursor: default; }
  .hidden { display: none !important; }
  .spacer { flex: 1; }
  .muted { color: var(--muted); }
  .small { font-size: 11px; }
  .mono { font-family: var(--vscode-editor-font-family); font-size: 11px; }
  .ellipsis { overflow: hidden; text-overflow: ellipsis; white-space: nowrap; min-width: 0; }
  .ico { width: 15px; height: 15px; fill: none; stroke: currentColor; stroke-width: 1.4; stroke-linecap: round; stroke-linejoin: round; display: block; }

  /* header */
  .hdr { display: flex; align-items: center; gap: 8px; margin-bottom: 14px; }
  .logo { width: 20px; height: 20px; border-radius: 50%; flex: none; background: radial-gradient(circle at 35% 35%, #fff 0 16%, var(--violet-hi) 46%, var(--violet) 82%); }
  .hdr .title { font-size: 14px; font-weight: 600; letter-spacing: -.01em; }
  .badge { display: inline-flex; align-items: center; gap: 5px; height: 20px; padding: 0 8px; border-radius: 999px; background: var(--soft); color: var(--muted); font-size: 10.5px; font-weight: 500; white-space: nowrap; }
  .badge.accent { background: color-mix(in srgb, var(--violet) 18%, transparent); color: var(--violet-text); }
  .badge.claude { background: color-mix(in srgb, var(--claude) 14%, transparent); color: var(--claude); }
  .ib { width: 28px; height: 28px; display: grid; place-items: center; border-radius: 50%; color: var(--muted); transition: background .2s, color .2s; flex: none; }
  .ib:hover:not(:disabled), .ib.on { background: var(--soft); color: var(--fg); }
  .pill-btn { height: 24px; padding: 0 10px; border-radius: 999px; font-size: 11px; font-weight: 500; background: var(--violet); color: #fff; }
  .pill-btn.warn { background: color-mix(in srgb, var(--warn) 18%, transparent); color: var(--warn); }
  .err { color: var(--danger); font-size: 11px; margin: -4px 0 12px; padding: 8px 12px; border-radius: 12px; background: color-mix(in srgb, var(--danger) 10%, transparent); white-space: pre-wrap; }

  /* dots */
  .dot { width: 7px; height: 7px; border-radius: 50%; display: inline-block; flex-shrink: 0; background: color-mix(in srgb, var(--fg) 22%, transparent); }
  .dot.ok, .dot.busy { background: var(--live); }
  .dot.busy { animation: ping 1.8s var(--ease) infinite; }
  .dot.warn { background: var(--warn); }
  .dot.queued { background: transparent; box-shadow: inset 0 0 0 1.5px var(--live); }
  @keyframes ping { 0% { box-shadow: 0 0 0 0 color-mix(in srgb, var(--live) 55%, transparent); } 70%, 100% { box-shadow: 0 0 0 6px transparent; } }

  /* sections */
  section { padding-bottom: 22px; }
  h2 { margin: 0 0 10px; padding: 0 2px; font-size: 13px; font-weight: 600; letter-spacing: -.01em; display: flex; align-items: center; gap: 8px; }
  h2 .count { font-size: 10.5px; font-weight: 500; color: var(--muted); background: var(--soft); border-radius: 999px; padding: 1px 7px; }
  .card { background: var(--card); border-radius: 20px; padding: 16px; }
  .lbl { color: var(--muted); font-size: 11.5px; }
  .row { display: flex; align-items: center; gap: 6px; }
  .hint { font-size: 11px; color: var(--muted); margin-top: 8px; min-height: 0; }
  .hint:empty { display: none; }
  .hint.warn { color: var(--warn); }

  /* segmented control */
  .seg { position: relative; display: inline-flex; padding: 3px; border-radius: 999px; background: var(--field); flex: none; }
  .seg button { position: relative; z-index: 1; height: 26px; padding: 0 12px; border-radius: 999px; color: var(--muted); font-size: 11.5px; font-weight: 500; white-space: nowrap; transition: color .3s var(--ease), background .3s var(--ease); }
  .seg button:hover:not(:disabled):not(.sel) { color: var(--fg); }
  .seg button.sel { background: var(--pill); color: var(--pill-fg); }
  .seg.full { display: flex; width: 100%; }
  .seg.full button { flex: 1; }

  /* model card */
  .mtop { display: flex; align-items: center; gap: 8px; }
  .big { display: flex; align-items: baseline; gap: 2px; margin-top: 14px; }
  .big .num { font-size: 42px; line-height: 1; font-weight: 500; letter-spacing: -.04em; font-variant-numeric: tabular-nums; }
  .big .unit { font-size: 24px; font-weight: 500; color: var(--muted); }
  .state { margin-left: auto; align-self: center; display: inline-flex; align-items: center; gap: 6px; height: 22px; padding: 0 10px 0 8px; border-radius: 999px; font-size: 11px; font-weight: 500; background: var(--soft); color: var(--muted); }
  .state.ok { background: color-mix(in srgb, var(--live) 12%, transparent); color: var(--live-text); }
  .state.warn { background: color-mix(in srgb, var(--warn) 12%, transparent); color: var(--warn); }
  #llmLine { margin-top: 6px; color: var(--muted); font-size: 11.5px; }
  #llmLine b { color: var(--fg); font-weight: 500; }

  /* context meter: uniform bars, no knob; the filled run is the value */
  .meter { display: flex; gap: 3px; height: 28px; margin-top: 16px; cursor: pointer; touch-action: none; border-radius: 6px; }
  .meter i { flex: 1; border-radius: 4px; background: var(--bar); transition: background .3s var(--ease), opacity .3s, box-shadow .3s; }
  .meter:hover i:not(.on):not(.na) { background: var(--bar-hi); }
  .meter i.on { background: linear-gradient(var(--violet-hi), var(--violet)); }
  .meter i.edge { box-shadow: 0 0 12px color-mix(in srgb, var(--violet-hi) 60%, transparent); }
  .meter i.na { opacity: .3; }
  .meter.off { pointer-events: none; opacity: .5; }
  .axis { display: flex; justify-content: space-between; margin-top: 8px; font-size: 10.5px; color: var(--muted); font-variant-numeric: tabular-nums; }
  #ctxRange { position: absolute; width: 1px; height: 1px; opacity: 0; pointer-events: none; }

  .acts { display: flex; gap: 6px; margin-top: 14px; }
  .btn { height: 32px; padding: 0 14px; border-radius: 999px; display: inline-flex; align-items: center; justify-content: center; gap: 6px; font-size: 12px; font-weight: 500; white-space: nowrap; transition: background .25s, color .25s, transform .15s; }
  .btn:active:not(:disabled) { transform: scale(.97); }
  .btn.primary { background: var(--violet); color: #fff; flex: 1; }
  .btn.primary:hover:not(:disabled) { background: var(--violet-hi); }
  .btn.soft { background: var(--soft); }
  .btn.soft:hover:not(:disabled) { background: var(--soft2); }
  .btn.soft.on { background: var(--pill); color: var(--pill-fg); }
  .btn.quiet { color: var(--muted); }
  .btn.quiet:hover:not(:disabled) { background: var(--soft); color: var(--fg); }
  .btn.danger:hover:not(:disabled) { color: var(--danger); background: color-mix(in srgb, var(--danger) 10%, transparent); }
  .btn.wide { width: 100%; flex: none; }

  .stats { display: grid; grid-template-columns: repeat(3, 1fr); gap: 8px; margin-top: 8px; }
  .tile { background: var(--card); border-radius: 16px; padding: 10px 12px 12px; min-width: 0; }
  .tile b { display: block; margin-top: 2px; font-size: 15px; font-weight: 500; letter-spacing: -.02em; font-variant-numeric: tabular-nums; white-space: nowrap; }
  .tile small { font-size: 10.5px; color: var(--muted); font-weight: 400; }
  .tile .bar { height: 3px; border-radius: 3px; background: var(--bar); margin-top: 8px; overflow: hidden; }
  .tile .bar i { display: block; height: 100%; border-radius: 3px; background: var(--live); transition: width .5s var(--ease); }
  .active-line { margin-top: 8px; padding: 0 4px; font-size: 11px; color: var(--muted); display: flex; gap: 6px; align-items: center; min-width: 0; }
  .active-line b { color: var(--fg); font-weight: 500; }
  .rowcard { display: flex; align-items: center; justify-content: space-between; gap: 10px; margin-top: 8px; padding: 12px 12px 12px 16px; }
  .rowcard .hint { margin-top: 2px; }

  /* lists: rows never sprout buttons over the text; one reserved ⋯ slot opens a small menu */
  .list { display: flex; flex-direction: column; gap: 2px; }
  .item { position: relative; display: flex; align-items: center; gap: 10px; padding: 8px 4px 8px 10px; border-radius: 14px; min-height: 44px; transition: background .2s; cursor: default; }
  #chatList .item { cursor: pointer; }
  .item:hover, .item.open { background: var(--row); }
  .item .t { flex: 1; min-width: 0; }
  .item .tt { font-weight: 500; }
  .item .meta { display: flex; align-items: center; gap: 6px; color: var(--muted); font-size: 11px; margin-top: 2px; white-space: nowrap; overflow: hidden; }
  .item .meta .badge { height: 17px; padding: 0 7px; }
  .item .time { flex: none; font-size: 11px; color: var(--muted); font-variant-numeric: tabular-nums; transition: opacity .2s; }
  .lead { width: 16px; height: 16px; flex: none; display: grid; place-items: center; }
  .lead > * { grid-area: 1 / 1; }
  .lead input { margin: 0; width: 14px; height: 14px; accent-color: var(--violet); opacity: 0; transition: opacity .15s; cursor: pointer; }
  #chatList .item:hover .lead input, body.selecting .lead input { opacity: 1; }
  #chatList .item:hover .lead .dot, body.selecting .lead .dot { opacity: 0; }
  .kebab { opacity: 0; width: 28px; height: 28px; }
  .item:hover .kebab, .item.open .kebab { opacity: 1; }
  .item.open .kebab { background: var(--soft); color: var(--fg); }
  .pop { position: absolute; right: 4px; top: calc(100% - 4px); z-index: 20; width: 196px; padding: 5px; border-radius: 14px; background: var(--menu); box-shadow: var(--shadow); opacity: 0; transform: translateY(-4px) scale(.98); transform-origin: top right; pointer-events: none; transition: opacity .16s, transform .2s var(--ease); visibility: hidden; }
  .pop.up { top: auto; bottom: calc(100% - 4px); transform-origin: bottom right; }
  .item.open .pop { opacity: 1; transform: none; pointer-events: auto; visibility: visible; }
  .pop button { display: flex; flex-direction: column; align-items: flex-start; width: 100%; padding: 7px 10px; border-radius: 9px; text-align: left; font-weight: 500; transition: background .15s; }
  .pop button small { color: var(--muted); font-weight: 400; font-size: 10.5px; }
  .pop button:hover:not(:disabled) { background: var(--soft); }
  .pop button.danger { color: var(--danger); }
  .pop hr { border: 0; height: 1px; background: var(--soft); margin: 4px 6px; }
  .empty { color: var(--muted); font-size: 11.5px; padding: 10px 6px; }

  /* new chat form */
  .form { display: flex; flex-direction: column; gap: 6px; }
  .field { display: flex; align-items: center; gap: 8px; height: 40px; padding: 0 12px 0 14px; border-radius: 12px; background: var(--field); position: relative; transition: background .2s; }
  .field:hover, .field:focus-within { background: var(--field-hi); }
  .field > label { color: var(--muted); font-size: 11.5px; width: 76px; flex: none; }
  .field select { flex: 1; min-width: 0; height: 100%; appearance: none; -webkit-appearance: none; border: 0; background: transparent; color: var(--fg); font: 500 12.5px var(--font); padding: 0 18px 0 0; cursor: pointer; outline: none; text-overflow: ellipsis; }
  .field select option { background: var(--vscode-dropdown-background); color: var(--vscode-dropdown-foreground); }
  .field select:disabled { cursor: default; opacity: .55; }
  .field::after { content: ''; position: absolute; right: 14px; top: 50%; width: 6px; height: 6px; margin-top: -5px; border-right: 1.4px solid var(--muted); border-bottom: 1.4px solid var(--muted); transform: rotate(45deg); pointer-events: none; }
  .form .btn.primary { height: 38px; margin-top: 6px; }
  .links { display: flex; justify-content: center; gap: 4px; margin-top: 2px; }

  /* search + chips */
  .search { display: flex; align-items: center; gap: 8px; height: 38px; padding: 0 14px; border-radius: 999px; background: var(--field); color: var(--muted); transition: background .2s; }
  .search:focus-within { background: var(--field-hi); }
  .search input { flex: 1; min-width: 0; border: 0; background: transparent; color: var(--fg); font: inherit; outline: none; }
  .search input::placeholder { color: var(--muted); }
  .search input::-webkit-search-cancel-button { display: none; }
  .chips { display: flex; gap: 4px; margin: 10px 0 8px; overflow-x: auto; -webkit-mask-image: linear-gradient(90deg, #000 85%, transparent); mask-image: linear-gradient(90deg, #000 85%, transparent); padding-right: 16px; }
  .chip { flex: none; height: 26px; padding: 0 11px; border-radius: 999px; color: var(--muted); font-size: 11.5px; font-weight: 500; transition: background .2s, color .2s; }
  .chip:hover:not(.sel) { background: var(--soft); color: var(--fg); }
  .chip.sel { background: var(--pill); color: var(--pill-fg); }
  .chip .n { opacity: .55; margin-left: 3px; font-variant-numeric: tabular-nums; }
  #moreRow { margin-top: 6px; }

  .skel { height: 12px; border-radius: 6px; margin: 8px 0; background: linear-gradient(90deg, var(--soft) 25%, var(--soft2) 50%, var(--soft) 75%); background-size: 200% 100%; animation: shimmer 1.3s infinite; }
  @keyframes shimmer { to { background-position: -200% 0; } }
  /* compact: everything from "On the model" down */
  .cmp { padding-bottom: 16px; font-size: 12px; }
  .cmp h2 { font-size: 12px; margin-bottom: 7px; gap: 6px; }
  .cmp h2 .count { font-size: 10px; padding: 0 6px; }
  .cmp .item { gap: 8px; padding: 5px 2px 5px 8px; min-height: 34px; border-radius: 10px; }
  .cmp .item .tt { font-size: 12px; }
  .cmp .item .meta { font-size: 10.5px; gap: 5px; margin-top: 1px; }
  .cmp .item .meta .badge { height: 15px; padding: 0 6px; font-size: 9.5px; }
  .cmp .item .time { font-size: 10.5px; }
  .cmp .lead { width: 14px; height: 14px; }
  .cmp .lead input { width: 12px; height: 12px; }
  .cmp .kebab { width: 22px; height: 22px; }
  .cmp .kebab .ico { width: 13px; height: 13px; }
  .cmp .pop { width: 176px; padding: 4px; border-radius: 11px; }
  .cmp .pop button { padding: 5px 8px; border-radius: 7px; font-size: 11.5px; }
  .cmp .pop button small { font-size: 10px; }
  .cmp .hint { font-size: 10.5px; margin-top: 6px; }
  .cmp .empty { font-size: 11px; padding: 6px 4px; }
  .cmp .card { padding: 10px; border-radius: 14px; }
  .cmp .form { gap: 4px; }
  .cmp .seg { padding: 2px; }
  .cmp .seg button { height: 22px; padding: 0 10px; font-size: 11px; }
  .cmp .field { height: 30px; padding: 0 10px 0 11px; border-radius: 9px; gap: 6px; }
  .cmp .field > label { width: 62px; font-size: 11px; }
  .cmp .field select { font-size: 12px; }
  .cmp .field::after { right: 11px; width: 5px; height: 5px; margin-top: -4px; }
  .cmp .btn { height: 26px; padding: 0 10px; font-size: 11.5px; }
  .cmp .form .btn.primary { height: 30px; margin-top: 4px; }
  .cmp .links .btn { height: 22px; font-size: 11px; }
  .cmp .search { height: 30px; padding: 0 11px; gap: 6px; font-size: 12px; }
  .cmp .search .ico { width: 13px; height: 13px; }
  .cmp .chips { flex-wrap: wrap; overflow: visible; -webkit-mask-image: none; mask-image: none; padding-right: 0; margin: 7px 0 5px; gap: 3px; }
  .cmp .chip { height: 22px; padding: 0 9px; font-size: 11px; }
  .cmp #moreRow .btn { height: 26px; }
  .chips { scrollbar-width: none; }
  .chips::-webkit-scrollbar, *::-webkit-scrollbar { display: none !important; width: 0 !important; height: 0 !important; }
  /* narrow sidebars: nothing may overflow its card */
  .hdr { min-width: 0; }
  .hdr .badge { min-width: 0; overflow: hidden; }
  #hostBadge { overflow: hidden; text-overflow: ellipsis; white-space: nowrap; min-width: 0; }
  .mtop { flex-wrap: wrap; row-gap: 8px; }
  .big { flex-wrap: wrap; row-gap: 6px; min-width: 0; }
  .stats { grid-template-columns: repeat(3, minmax(0, 1fr)); }
  .tile b { overflow: hidden; text-overflow: ellipsis; }
  .tile .lbl { white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
  .acts { flex-wrap: wrap; }
  .acts .btn { min-width: 0; }
  .acts .btn.primary { flex: 1 1 96px; }
  .acts .btn.soft, .acts .btn.quiet { flex: 0 1 auto; }
  .rowcard { flex-wrap: wrap; row-gap: 10px; }
  .rowcard > div:first-child { flex: 1 1 130px; }
  .field > label { flex-shrink: 1; min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
  .item .time { white-space: nowrap; }
  @media (max-width: 300px) {
    body { padding: 10px 10px 24px; }
    .card { padding: 12px; }
    .big .num { font-size: 34px; }
    .big .unit { font-size: 20px; }
    .tile { padding: 9px 10px 10px; }
    .tile b { font-size: 14px; }
    .tile b small { display: block; margin-top: 1px; }
    .acts .btn.primary { flex-basis: 100%; }
    .acts .btn.soft, .acts .btn.quiet { flex: 1 1 0; }
    .field > label, .cmp .field > label { width: 54px; }
  }
  @media (max-width: 230px) {
    .stats { grid-template-columns: 1fr; }
    .tile b small { display: inline; }
    .seg button { padding: 0 9px; }
  }
  @media (prefers-reduced-motion: reduce) { * { transition: none !important; animation: none !important; } }
</style>
</head>
<body>
  <div class="hdr">
    <span class="logo"></span>
    <span class="title">Agents</span>
    <span class="badge" id="hostBadgeWrap"><span class="dot off" id="connDot" title="API / Mac bridge"></span><span id="hostBadge">…</span></span>
    <span class="spacer"></span>
    <button class="pill-btn hidden" id="updateBtn" data-act="update"></button>
    <button class="pill-btn warn hidden" id="acctBtn" data-act="account" title="agy account"></button>
    <button class="ib" data-act="refresh" title="Refresh"><svg class="ico" viewBox="0 0 16 16"><path d="M13 8a5 5 0 1 1-1.5-3.6M13 2.5V5h-2.5"/></svg></button>
  </div>
  <div class="err hidden" id="errBox"></div>

  <!-- MODEL -->
  <section id="modelSec">
    <div class="card">
      <div class="mtop">
        <span class="lbl">Local model</span>
        <span class="badge hidden" id="lockBadge">locked</span>
        <span class="spacer"></span>
        <div class="seg" id="modelSeg"><button data-model="lfm25">LFM2.5</button><button data-model="inkling">Inkling</button></div>
      </div>
      <div id="modelSkel"><div class="skel" style="width:40%;height:34px;margin-top:16px"></div><div class="skel" style="width:70%"></div><div class="skel" style="height:28px"></div></div>
      <div id="modelBody" class="hidden">
        <div class="big"><span class="num" id="ctxVal">–</span><span class="unit">k</span><span class="state" id="llmState"><span class="dot off" id="llmDot"></span><span id="llmStateText"></span></span></div>
        <div id="llmLine" class="ellipsis"></div>
        <div class="meter" id="ctxMeter" role="slider" aria-label="Context size" tabindex="0"></div>
        <input type="range" id="ctxRange" min="0" max="5" step="1" tabindex="-1" aria-hidden="true" />
        <div class="axis" id="ctxAxis"></div>
        <div class="hint" id="ctxHint"></div>
        <div class="acts">
          <button class="btn primary" data-act="load" id="btnLoad">Load</button>
          <button class="btn soft" data-act="lock" id="btnLock" title="Pin model + context: nobody can switch them">Lock</button>
          <button class="btn quiet danger" data-act="unload" id="btnUnload" title="Stop the server for everyone">Unload</button>
        </div>
      </div>
    </div>
    <div id="modelExtra" class="hidden">
      <div class="stats" id="llmStats"></div>
      <div class="active-line" id="activeLine"></div>
      <div class="card rowcard">
        <div style="min-width:0"><div class="lbl">GPU memory cap</div><div class="hint" id="gpuHint"></div></div>
        <div class="seg" id="gpuSeg"><button data-gpu="20480">20</button><button data-gpu="21504">21</button><button data-gpu="22528">22</button></div>
      </div>
    </div>
  </section>

  <section id="onModelSec" class="cmp hidden">
    <h2>On the model <span class="count" id="modelChatCount">0</span></h2>
    <div class="list" id="modelChats"></div>
    <div class="hint">Only the chat you're in runs. The others are suspended (state saved) and wait.</div>
  </section>

  <!-- NEW CHAT -->
  <section class="cmp">
    <h2>New chat</h2>
    <div class="card form">
      <div class="seg full" id="cliSeg"><button data-cli="agy">agy</button><button data-cli="claude">Claude Code</button></div>
      <div id="agyCfg" class="form">
        <div class="field"><label>Model</label><select id="agyModel"></select></div>
        <div class="field" id="plannerField"><label>Planner</label><select id="agyPlanner"></select></div>
        <div class="field"><label>Effort</label><select id="agyEffort"></select></div>
        <div class="field"><label>Mode</label><select id="agyMode"></select></div>
      </div>
      <div id="claudeCfg" class="form hidden">
        <div class="field"><label>Model</label><select id="claudeModel"></select></div>
        <div class="field" id="claudePlannerField"><label>Planner</label><select id="claudePlanner"><option value="opus">Claude Opus</option><option value="sonnet">Claude Sonnet</option></select></div>
        <div class="field"><label>Permissions</label><select id="claudePerm"></select></div>
      </div>
      <div class="field"><label>Folder</label><select id="wsSelect"></select></div>
      <div class="hint" id="claudeHint"></div>
      <button class="btn primary wide" data-act="newChat" id="newChatBtn">New chat</button>
      <div class="links">
        <button class="btn quiet" data-act="continueLast" id="continueBtn" title="agy -c: continue the most recent agy chat">Continue last</button>
        <button class="btn quiet" data-act="import" title="Import an agy chat (JSON)">Import</button>
      </div>
    </div>
  </section>

  <!-- CHATS -->
  <section class="cmp">
    <h2>Chats <span class="count" id="chatCount"></span><span class="spacer"></span>
      <button class="btn quiet danger hidden" style="height:26px" id="bulkDelete" data-act="bulkDelete"></button>
    </h2>
    <label class="search"><svg class="ico" viewBox="0 0 16 16"><circle cx="7" cy="7" r="4.2"/><path d="M10.2 10.2 13.5 13.5"/></svg><input type="search" id="search" placeholder="Search chats" /></label>
    <div class="chips" id="chips"></div>
    <div id="chatSkel"><div class="skel"></div><div class="skel" style="width:80%"></div><div class="skel" style="width:60%"></div></div>
    <div class="list" id="chatList"></div>
    <div class="hidden" id="moreRow"><button class="btn soft wide" data-act="more" id="moreBtn"></button></div>
  </section>

<script>
  const vscode = acquireVsCodeApi();
  const AGY_MODELS = ${JSON.stringify(AGY_MODELS)};
  const AGY_EFFORTS = ${JSON.stringify(AGY_EFFORTS)};
  const AGY_MODES = ${JSON.stringify(AGY_MODES)};
  const CLAUDE_MODELS = ${JSON.stringify(CLAUDE_MODELS)};
  const CLAUDE_PERMS = ${JSON.stringify(CLAUDE_PERMS)};
  const PLANNERS = ${JSON.stringify(planners)};
  const CTX_STEPS = [16384, 32768, 49152, 65536, 98304, 131072];
  const st = { data: null, filter: "all", q: "", shown: 60, selected: new Set(), pendingModel: null, pendingCtx: null };
  const $ = (id) => document.getElementById(id);
  const esc = (s) => String(s == null ? "" : s).replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");
  const post = (m) => vscode.postMessage(m);
  const mb = (b) => b ? (b >= 1e9 ? (b / 1e9).toFixed(1) + " GB" : Math.round(b / 1e6) + " MB") : "–";
  const gib = (b) => ((b || 0) / 1073741824).toFixed(1);
  const kfmt = (n) => Math.round(n / 1024) + "k";
  function ago(ts) {
    if (!ts) return "";
    const s = Math.max(0, Math.round(Date.now() / 1000 - ts));
    return s < 60 ? s + "s" : s < 3600 ? Math.round(s / 60) + "m" : s < 86400 ? Math.round(s / 3600) + "h" : Math.round(s / 86400) + "d";
  }
  const shortKey = (k) => { const m = String(k || "").match(/^(?:agy|claude)-(?:new-)?([0-9a-z]+)/); return (m ? m[1] : String(k || "")).slice(-6); };
  function opts(el, list, val) { el.innerHTML = list.map(([v, l]) => '<option value="' + esc(v) + '"' + (v === val ? " selected" : "") + ">" + esc(l) + "</option>").join(""); if (val != null) el.value = val; }

  // ---------- model card ----------
  function modelSpec(raw, m) { const s = (raw.models || {})[m]; return s || { ctx_min: 16384, ctx_max: m === "inkling" ? 65536 : 131072 }; }
  function renderModel(raw) {
    $("modelSkel").classList.add("hidden");
    $("modelBody").classList.remove("hidden");
    $("modelExtra").classList.remove("hidden");
    const state = raw.state || "offline";
    const dotCls = { ready: "ok", busy: "busy", loading: "warn", unloading: "warn", unloaded: "off", offline: "off" }[state] || "off";
    $("llmDot").className = "dot " + dotCls;
    $("llmState").className = "state " + ({ ok: "ok", busy: "ok", warn: "warn" }[dotCls] || "");
    $("llmStateText").textContent = { ready: "Ready", busy: "Busy", loading: "Loading…", unloading: "Unloading…", unloaded: "Unloaded", offline: "Mac offline" }[state] || state;
    const lock = raw.lock || {};
    $("lockBadge").classList.toggle("hidden", !lock.on);
    $("lockBadge").textContent = lock.on ? "locked · " + (lock.by || "") : "";
    $("btnLock").innerHTML = lockIcon + (lock.on ? "Unlock" : "Lock");
    $("btnLock").classList.toggle("on", !!lock.on);
    if (state === "offline") {
      $("llmLine").innerHTML = esc(raw.error || "Mac bridge not connected");
      $("llmStats").innerHTML = ""; $("activeLine").innerHTML = "";
    } else {
      $("llmLine").innerHTML = "<b>" + esc(raw.model_label || raw.model) + "</b> · " + kfmt(raw.ctx || 0) + " loaded";
      const active = (raw.chats || []).find((c) => c.state === "active");
      const m = raw.mem || {};
      const pct = (a, b) => Math.max(0, Math.min(100, b ? (a / b) * 100 : 0)).toFixed(0) + "%";
      const swapGb = (m.swap_used_mb || 0) / 1024;
      const tile = (k, v, unit, w) => '<div class="tile"><div class="lbl">' + k + "</div><b>" + v + "<small> " + unit + '</small></b><div class="bar"><i style="width:' + w + '"></i></div></div>';
      const slots = (raw.slots || {}).used_bytes || 0;
      $("llmStats").innerHTML =
        tile("Memory", gib(m.wired_bytes), "/ " + gib(m.total_bytes) + " GiB", pct(m.wired_bytes, m.total_bytes)) +
        tile("Swap", swapGb.toFixed(1), "GiB", pct(swapGb, 4)) +
        tile("Saved", slots >= 1e9 ? (slots / 1e9).toFixed(1) : Math.round(slots / 1e6), slots >= 1e9 ? "GB" : "MB", pct(slots, 4e9));
      $("activeLine").innerHTML = active ? '<span class="dot busy"></span><span>Active</span><b class="ellipsis">' + esc(active.title || active.key) + "</b>" : "";
    }
    // model + ctx controls (keep what the user is choosing until it is applied)
    const model = st.pendingModel || raw.model || "lfm25";
    document.querySelectorAll("#modelSeg button").forEach((b) => b.classList.toggle("sel", b.dataset.model === model));
    const spec = modelSpec(raw, model);
    const steps = CTX_STEPS.filter((c) => c >= spec.ctx_min && c <= spec.ctx_max);
    const ctx = st.pendingCtx && steps.includes(st.pendingCtx) ? st.pendingCtx : (steps.includes(raw.ctx) ? raw.ctx : steps[Math.min(1, steps.length - 1)]);
    const r = $("ctxRange");
    r.max = String(steps.length - 1);
    r.value = String(Math.max(0, steps.indexOf(ctx)));
    r.dataset.steps = JSON.stringify(steps);
    paintMeter(ctx, spec.ctx_max);
    updateCtxHint(ctx, model);
    const busy = state === "loading" || state === "unloading";
    const lockedOther = lock.on && (lock.model !== model || Number(lock.ctx) !== ctx);
    $("btnLoad").disabled = busy || state === "offline" || lockedOther;
    $("btnLoad").title = lockedOther ? "Locked to " + lock.model + " " + kfmt(lock.ctx) : "";
    $("btnLoad").textContent = state === "unloaded" || model !== raw.model || ctx !== raw.ctx ? "Load" : "Loaded";
    $("btnUnload").disabled = busy || state === "unloaded" || state === "offline";
    $("btnLock").disabled = state === "offline";
    $("ctxMeter").classList.toggle("off", state === "offline");
    // GPU cap: needs the sudoers rule on the Mac
    const g = raw.gpu || {};
    document.querySelectorAll("#gpuSeg button").forEach((b) => {
      b.classList.toggle("sel", Number(b.dataset.gpu) === g.wired_limit_mb);
      b.disabled = !g.sudo_ok || state === "offline";
    });
    $("gpuHint").className = "hint" + (g.wired_limit_mb === 22528 ? " warn" : "");
    const capTxt = g.wired_limit_mb ? "Now " + (g.wired_limit_mb / 1024).toFixed(0) + " GiB. " : "";
    $("gpuHint").textContent = capTxt + (!g.sudo_ok ? "Needs the one-time sudoers rule on the Mac."
      : "22 GiB: close every app except Safari first. Resets when the Mac restarts.");
    // chats on the model
    const chats = raw.chats || [];
    $("onModelSec").classList.toggle("hidden", state === "offline" && !chats.length);
    $("modelChatCount").textContent = String(chats.length);
    const openKey = (document.querySelector("#modelChats .item.open") || {}).dataset;
    $("modelChats").innerHTML = chats.length ? chats.map((c) => {
      const cls = c.state === "active" ? (c.running ? "busy" : "ok") : c.state === "queued" ? "queued" : "off";
      const note = (c.state === "active" ? (c.running ? "generating" : "active") : c.state) + (c.slot_bytes ? " · " + mb(c.slot_bytes) : "") + (c.last_use ? " · " + ago(c.last_use) : "");
      return '<div class="item' + (openKey && openKey.key === c.key ? " open" : "") + '" data-key="' + esc(c.key) + '">' +
        '<span class="lead"><span class="dot ' + cls + '" title="' + esc(c.state) + '"></span></span>' +
        '<div class="t"><div class="tt ellipsis">' + esc(c.title || c.key) + ' <span class="muted mono">·' + esc(shortKey(c.key)) + "</span></div>" +
        '<div class="meta"><span class="badge ' + (c.cli === "claude" ? "claude" : "accent") + '">' + esc(c.cli || "") + "</span>" + esc(c.device || "") + " · " + esc(note) + "</div></div>" +
        kebab() +
        '<div class="pop">' +
        '<button data-chat-act="suspend" data-key="' + esc(c.key) + '"' + (c.state === "suspended" ? " disabled" : "") + "><span>Suspend</span><small>Free the model, keep saved state</small></button>" +
        '<button data-chat-act="release" data-key="' + esc(c.key) + '"><span>Release</span><small>Drop saved state; re-reads next time</small></button>' +
        "<hr>" +
        '<button class="danger" data-chat-act="end" data-key="' + esc(c.key) + '"><span>End chat</span><small>Stop the CLI process</small></button>' +
        "</div></div>";
    }).join("") : '<div class="empty">No chats on the local model.</div>';
  }
  // ---------- context meter (uniform bars; the hidden #ctxRange stays the source of truth) ----------
  const BARS = 24, CTX_MIN = 16384, CTX_MAX = 131072;
  const lockIcon = '<svg class="ico" viewBox="0 0 16 16" style="width:13px;height:13px"><rect x="3.5" y="7" width="9" height="6.5" rx="1.6"/><path d="M5.5 7V5.2a2.5 2.5 0 0 1 5 0V7"/></svg>';
  const kebab = () => '<button class="ib kebab" data-menu="1" title="Actions"><svg class="ico" viewBox="0 0 16 16"><circle cx="3.5" cy="8" r="1" fill="currentColor" stroke="none"/><circle cx="8" cy="8" r="1" fill="currentColor" stroke="none"/><circle cx="12.5" cy="8" r="1" fill="currentColor" stroke="none"/></svg></button>';
  $("ctxMeter").innerHTML = Array.from({ length: BARS }, () => "<i></i>").join("");
  $("ctxAxis").innerHTML = "<span>16k</span><span>64k</span><span>128k</span>";
  const frac = (c) => (c - CTX_MIN) / (CTX_MAX - CTX_MIN);
  function paintMeter(ctx, max) {
    const f = frac(ctx), lim = frac(max);
    [...$("ctxMeter").children].forEach((b, i) => {
      const p = (i + 0.5) / BARS, on = p <= f || (i === 0);
      b.className = on ? "on" : p > lim ? "na" : "";
      if (on && ((i + 1.5) / BARS > f || i === BARS - 1)) b.classList.add("edge");
    });
    $("ctxVal").textContent = Math.round(ctx / 1024);
    $("ctxMeter").setAttribute("aria-valuenow", String(Math.round(ctx / 1024)));
  }
  function setCtxIndex(i) {
    const r = $("ctxRange"), steps = JSON.parse(r.dataset.steps || "[]");
    if (!steps.length) return;
    i = Math.max(0, Math.min(steps.length - 1, i));
    if (String(i) === r.value && st.pendingCtx) return;
    r.value = String(i);
    r.dispatchEvent(new Event("input"));
  }
  function ctxFromX(x) {
    const m = $("ctxMeter").getBoundingClientRect(), steps = JSON.parse($("ctxRange").dataset.steps || "[]");
    const want = CTX_MIN + Math.max(0, Math.min(1, (x - m.left) / m.width)) * (CTX_MAX - CTX_MIN);
    let best = 0;
    steps.forEach((s, i) => { if (Math.abs(s - want) < Math.abs(steps[best] - want)) best = i; });
    setCtxIndex(best);
  }
  $("ctxMeter").addEventListener("pointerdown", (e) => {
    const m = $("ctxMeter"); m.setPointerCapture(e.pointerId); ctxFromX(e.clientX);
    const mv = (ev) => ctxFromX(ev.clientX);
    const up = () => { m.removeEventListener("pointermove", mv); m.removeEventListener("pointerup", up); };
    m.addEventListener("pointermove", mv); m.addEventListener("pointerup", up);
  });
  $("ctxMeter").addEventListener("keydown", (e) => {
    const i = Number($("ctxRange").value);
    if (e.key === "ArrowRight" || e.key === "ArrowUp") { setCtxIndex(i + 1); e.preventDefault(); }
    if (e.key === "ArrowLeft" || e.key === "ArrowDown") { setCtxIndex(i - 1); e.preventDefault(); }
  });
  // ---------- row menus ----------
  function closeMenus(except) { document.querySelectorAll(".item.open").forEach((x) => { if (x !== except) x.classList.remove("open"); }); }
  function toggleMenu(item) {
    const open = !item.classList.contains("open");
    closeMenus(item);
    if (!open) { item.classList.remove("open"); return; }
    const pop = item.querySelector(".pop");
    const r = item.getBoundingClientRect();
    pop.classList.toggle("up", r.bottom + 170 > window.innerHeight && r.top > 180);
    item.classList.add("open");
  }
  function updateCtxHint(ctx, model) {
    const cli = (st.data && st.data.cli) || "agy";
    const parts = [];
    if (model === "lfm25" && ctx >= 131072) parts.push("128k: ~100 s first token when the context is full; recall slightly less precise.");
    if (model === "inkling") parts.push("Inkling: up to 64k (more runs out of GPU memory).");
    if (cli === "claude" && ctx < 32768) parts.push("Claude Code needs at least 32k.");
    if (cli === "claude" && ctx < 100000) parts.push("Claude Code auto-compacts only at 100k+ (use LFM2.5 128k for long Claude chats).");
    $("ctxHint").className = "hint" + (cli === "claude" && ctx < 32768 ? " warn" : "");
    $("ctxHint").textContent = parts.join(" ");
  }

  // ---------- new chat ----------
  function renderNewChat(d) {
    const cli = d.cli || "agy";
    document.querySelectorAll("#cliSeg button").forEach((b) => b.classList.toggle("sel", b.dataset.cli === cli));
    $("agyCfg").classList.toggle("hidden", cli !== "agy");
    $("claudeCfg").classList.toggle("hidden", cli !== "claude");
    $("continueBtn").classList.toggle("hidden", cli !== "agy");
    const busyField = document.activeElement && document.activeElement.tagName === "SELECT";
    if (!busyField) {
      const c = d.config || {};
      opts($("agyModel"), AGY_MODELS, c.modelBase || "gemini-4-argon");
      opts($("agyPlanner"), PLANNERS.map((p) => [p.base, p.label]), c.plannerModel || "gemini-4-hydrogen");
      fillEfforts(c.effort);
      opts($("agyMode"), AGY_MODES, c.execMode || "bypass");
      $("plannerField").classList.toggle("hidden", $("agyModel").value !== "local-orchestrator");
      const cc = d.claudeCfg || {};
      opts($("claudeModel"), CLAUDE_MODELS, cc.claudeModel || "opus");
      $("claudePlanner").value = cc.claudePlanner || "opus";
      opts($("claudePerm"), CLAUDE_PERMS, cc.claudePerm || "acceptEdits");
      $("claudePlannerField").classList.toggle("hidden", $("claudeModel").value !== "local-orchestrator");
      const ws = $("wsSelect"), prev = ws.value;
      opts(ws, (d.workspaceOptions || []).map((o) => [o.value, o.label]), null);
      if (prev && [...ws.options].some((o) => o.value === prev)) ws.value = prev;
    }
    const inContainer = d.env && d.env.id === "vps-codeserver";
    const hints = [];
    if (cli === "claude") {
      hints.push(inContainer ? "Runs in the code-server container with its Claude Code." : d.env && d.env.isVps ? "Runs on VPS root." : "Runs on this Mac.");
      if ($("claudePerm").value === "bypass" && d.env && d.env.isVps && !inContainer) hints.push("As root, Full auto = Accept edits.");
      if (["local", "local-orchestrator"].includes($("claudeModel").value)) hints.push("Uses the local model loaded above.");
    }
    $("claudeHint").textContent = hints.join(" ");
    $("newChatBtn").textContent = cli === "claude" ? "New Claude chat" : "New agy chat";
  }
  function fillEfforts(val) {
    const m = $("agyModel").value;
    let list = AGY_EFFORTS[m] || ["low", "medium", "high"];
    if (m === "local-orchestrator") { const p = PLANNERS.find((x) => x.base === $("agyPlanner").value); if (p) list = p.efforts; }
    const v = list.includes(val) ? val : (list.includes("high") ? "high" : list[0]);
    opts($("agyEffort"), list.map((e) => [e, e === "xhigh" ? "Extra high" : e === "default" ? "Default" : e[0].toUpperCase() + e.slice(1)]), v);
    $("agyEffort").disabled = list.length <= 1;
  }
  function saveAgy() {
    $("plannerField").classList.toggle("hidden", $("agyModel").value !== "local-orchestrator");
    post({ type: "saveConfig", config: Object.assign({}, (st.data && st.data.config) || {}, {
      modelBase: $("agyModel").value, plannerModel: $("agyPlanner").value, effort: $("agyEffort").value, execMode: $("agyMode").value
    }) });
  }
  function saveClaude() {
    $("claudePlannerField").classList.toggle("hidden", $("claudeModel").value !== "local-orchestrator");
    post({ type: "saveClaudeCfg", cfg: { claudeModel: $("claudeModel").value, claudePlanner: $("claudePlanner").value, claudePerm: $("claudePerm").value } });
  }

  // ---------- chats ----------
  const FILTERS = [["all", "All"], ["live", "Live"], ["agy", "agy"], ["claude", "Claude"], ["VPS", "VPS"], ["code-server", "code-server"], ["Mac", "Mac"]];
  function matches(c) {
    const f = st.filter;
    if (f === "live" && !c.live) return false;
    if ((f === "agy" || f === "claude") && c.cli !== f) return false;
    if (["VPS", "code-server", "Mac"].includes(f) && c.device !== f) return false;
    if (st.q && !((c.title || "") + " " + c.id + " " + (c.workspace || "")).toLowerCase().includes(st.q)) return false;
    return true;
  }
  function renderChats(d) {
    $("chatSkel").classList.add("hidden");
    const chats = d.chats || [];
    const counts = {};
    for (const [k] of FILTERS) counts[k] = 0;
    for (const c of chats) {
      counts.all++; if (c.live) counts.live++; counts[c.cli] = (counts[c.cli] || 0) + 1; counts[c.device] = (counts[c.device] || 0) + 1;
    }
    $("chips").innerHTML = FILTERS.filter(([k]) => k === "all" || counts[k]).map(([k, l]) =>
      '<button class="chip' + (st.filter === k ? " sel" : "") + '" data-filter="' + k + '">' + l + '<span class="n">' + (counts[k] || 0) + "</span></button>").join("");
    const shown = chats.filter(matches);
    $("chatCount").textContent = shown.length === chats.length ? String(chats.length) : shown.length + " / " + chats.length;
    const page = shown.slice(0, st.shown);
    $("chatList").innerHTML = page.length ? page.map((c) => {
      const key = c.cli + ":" + c.id;
      return '<div class="item' + (st.selected.has(key) ? " selected" : "") + '" data-open="' + esc(key) + '">' +
        '<span class="lead"><span class="dot ' + (c.live ? "ok" : "off") + '" title="' + (c.live ? "running now" : "not running") + '"' + (c.live ? "" : ' style="background:transparent"') + '></span>' +
        '<input type="checkbox" data-sel="' + esc(key) + '"' + (st.selected.has(key) ? " checked" : "") + ' title="Select" /></span>' +
        '<div class="t"><div class="tt ellipsis" title="' + esc(c.title) + '">' + esc(c.title || c.id) + "</div>" +
        '<div class="meta"><span class="badge ' + (c.cli === "claude" ? "claude" : "accent") + '">' + esc(c.cli) + "</span>" + esc(c.device || "") +
        ((c.workspace || "") ? ' · <span class="ellipsis">' + esc((c.workspace || "").replace(/^\\/(home\\/coder|Users\\/[^/]+)/, "~")) + "</span>" : "") + "</div></div>" +
        '<span class="time">' + ago(c.updated) + "</span>" +
        kebab() +
        '<div class="pop">' +
        '<button data-chat="open" data-k="' + esc(key) + '"><span>' + (c.live ? "Show" : "Open") + "</span></button>" +
        '<button data-chat="rename" data-k="' + esc(key) + '"><span>Rename</span></button>' +
        "<hr>" +
        '<button class="danger" data-chat="delete" data-k="' + esc(key) + '"><span>Delete</span></button>' +
        "</div></div>";
    }).join("") : '<div class="empty">' + (chats.length ? "No chats match." : "No chats yet.") + "</div>";
    $("moreRow").classList.toggle("hidden", shown.length <= st.shown);
    $("moreBtn").textContent = "Show " + Math.min(60, shown.length - st.shown) + " more";
    $("bulkDelete").classList.toggle("hidden", st.selected.size === 0);
    $("bulkDelete").textContent = "Delete " + st.selected.size;
    document.body.classList.toggle("selecting", st.selected.size > 0);
  }
  function chatByKey(k) { const [cli, ...rest] = k.split(":"); const id = rest.join(":"); return ((st.data && st.data.chats) || []).find((c) => c.cli === cli && c.id === id); }

  // ---------- header ----------
  function renderHeader(d) {
    const env = d.env || {};
    $("hostBadge").textContent = env.id === "vps-codeserver" ? "VPS · code-server" : env.isVps ? "VPS" : (env.headerLabel || "Local");
    const raw = d.llmRaw || {};
    const ok = !d.error && raw.state && raw.state !== "offline";
    $("connDot").className = "dot " + (d.error ? "warn" : ok ? "ok" : "off");
    $("connDot").title = d.error ? "API: " + d.error : ok ? "API and Mac bridge connected" : "API ok, Mac bridge offline";
    $("errBox").classList.toggle("hidden", !d.error);
    $("errBox").textContent = d.error || "";
    $("updateBtn").classList.toggle("hidden", !d.updateVersion);
    $("updateBtn").textContent = d.updateVersion ? "Update v" + d.updateVersion : "";
    const sa = d.sa || {};
    const issue = sa.mismatch || sa.missingToken || (sa.staleOtherSessions > 0);
    $("acctBtn").textContent = issue ? "⚠ account" : "";
    $("acctBtn").title = issue ? "agy account issue: click to enforce the default account" : "";
    $("acctBtn").classList.toggle("hidden", !issue);
  }

  function render(d) {
    st.data = d;
    renderHeader(d);
    if (d.llmRaw) renderModel(d.llmRaw);
    renderNewChat(d);
    renderChats(d);
  }

  // ---------- events ----------
  document.addEventListener("click", (e) => {
    const b = e.target.closest("button, [data-open]");
    if (!b || !b.closest(".pop")) closeMenus(b && b.dataset.menu ? b.closest(".item") : null);
    if (!b) return;
    if (b.dataset.menu) { toggleMenu(b.closest(".item")); return; }
    if (b.closest(".pop")) closeMenus();
    if (b.dataset.act) {
      const a = b.dataset.act;
      if (a === "refresh") post({ type: "refresh" });
      else if (a === "update") post({ type: "installUpdate" });
      else if (a === "account") post({ type: "enforceAccount" });
      else if (a === "load") {
        const steps = JSON.parse($("ctxRange").dataset.steps || "[]");
        const model = st.pendingModel || (st.data.llmRaw || {}).model;
        post({ type: "loadLlm", model, contextSize: steps[Number($("ctxRange").value)] });
        st.pendingModel = null; st.pendingCtx = null;
      }
      else if (a === "unload") post({ type: "unloadLlm" });
      else if (a === "lock") post({ type: "lockLlm", toggle: true });
      else if (a === "newChat") post({ type: "newChat", cli: st.data.cli || "agy", workspace: $("wsSelect").value });
      else if (a === "continueLast") post({ type: "continueLast", workspace: $("wsSelect").value });
      else if (a === "bulkDelete") { post({ type: "deleteChats", items: [...st.selected].map((k) => { const c = chatByKey(k) || {}; return { cli: k.split(":")[0], id: k.split(":").slice(1).join(":"), title: c.title }; }) }); st.selected.clear(); }
      else if (a === "import") post({ type: "browseChatFile" });
      else if (a === "more") { st.shown += 60; renderChats(st.data); }
      return;
    }
    if (b.dataset.model) { st.pendingModel = b.dataset.model; renderModel(st.data.llmRaw || {}); return; }
    if (b.dataset.gpu) { post({ type: "gpuCap", mb: Number(b.dataset.gpu) }); return; }
    if (b.dataset.cli) { post({ type: "setCli", cli: b.dataset.cli }); st.data.cli = b.dataset.cli; renderNewChat(st.data); if (st.data.llmRaw) renderModel(st.data.llmRaw); return; }
    if (b.dataset.chatAct) { post({ type: "chatAction", key: b.dataset.key, action: b.dataset.chatAct }); return; }
    if (b.dataset.filter) { st.filter = b.dataset.filter; st.shown = 60; renderChats(st.data); return; }
    if (b.dataset.chat) {
      const c = chatByKey(b.dataset.k); if (!c) return;
      if (b.dataset.chat === "open") post({ type: "openChat", id: c.id, cli: c.cli, workspace: c.workspace, title: c.title });
      else if (b.dataset.chat === "rename") post({ type: "renameChat", id: c.id, cli: c.cli, title: c.title });
      else post({ type: "deleteChats", items: [{ cli: c.cli, id: c.id, title: c.title }] });
      return;
    }
    if (b.dataset.open && !e.target.closest("input, .lead")) {
      const c = chatByKey(b.dataset.open); if (c) post({ type: "openChat", id: c.id, cli: c.cli, workspace: c.workspace, title: c.title });
    }
  });
  document.addEventListener("change", (e) => {
    const t = e.target;
    if (t.dataset && t.dataset.sel) { t.checked ? st.selected.add(t.dataset.sel) : st.selected.delete(t.dataset.sel); renderChats(st.data); return; }
    if (t.id === "agyModel" || t.id === "agyPlanner") { fillEfforts($("agyEffort").value); saveAgy(); }
    else if (t.id === "agyEffort" || t.id === "agyMode") saveAgy();
    else if (["claudeModel", "claudePlanner", "claudePerm"].includes(t.id)) { saveClaude(); renderNewChat(st.data); }
  });
  $("ctxRange").addEventListener("input", () => {
    const steps = JSON.parse($("ctxRange").dataset.steps || "[]");
    st.pendingCtx = steps[Number($("ctxRange").value)];
    const pm = st.pendingModel || (st.data.llmRaw || {}).model;
    paintMeter(st.pendingCtx, modelSpec(st.data.llmRaw || {}, pm).ctx_max);
    updateCtxHint(st.pendingCtx, pm);
    const raw = st.data.llmRaw || {};
    $("btnLoad").textContent = st.pendingCtx !== raw.ctx || (st.pendingModel && st.pendingModel !== raw.model) || raw.state === "unloaded" ? "Load" : "Loaded";
  });
  $("search").addEventListener("input", (e) => { st.q = e.target.value.toLowerCase().trim(); st.shown = 60; renderChats(st.data); });
  window.addEventListener("message", (ev) => {
    const m = ev.data || {};
    if (m.type === "state") render(m.data);
    else if (m.type === "llmStatus" && m.raw) { st.data.llmRaw = m.raw; renderModel(m.raw); }
    else if (m.type === "busy") { const btn = $(m.id); if (btn) { btn.disabled = true; btn.textContent = m.label; } }
  });
  post({ type: "ready" });
</script>
</body>
</html>`;
}

module.exports = { getHtml };
