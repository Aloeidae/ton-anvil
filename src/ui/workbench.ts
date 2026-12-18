export const ANVIL_ICON_SVG = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 64 64" width="64" height="64">
  <rect width="64" height="64" rx="14" fill="#f6f7f9"/>
  <path d="M19 17 H55 V25 C45 26 40 31 40 38 C40 42 42 46 46 48 V52 H39 L36 49 H28 L25 52 H18 V48 C22 46 25 43 25 39 C25 35 23 32 19 30.5 L15 29 L6 22 V20 H19 Z" fill="#111318"/>
  <polygon points="32,24 27,24 24,29 32,41" fill="#ffffff"/>
  <polygon points="32,24 37,24 40,29 32,41" fill="#0088ee"/>
</svg>`;

export function renderWorkbenchHtml(baseUrl: string): string {
  const safeBase = JSON.stringify(baseUrl).replace(/</g, '\\u003c');
  return `<!DOCTYPE html>
<html lang="en" data-theme="light">
<head>
  <meta charset="utf-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1" />
  <title>ton-anvil Workbench</title>
  <link rel="icon" type="image/svg+xml" href="/icon.svg" />
  <script>
    (function() {
      var saved = null;
      try { saved = localStorage.getItem('ton-anvil-theme'); } catch (e) {}
      var pref = (window.matchMedia && window.matchMedia('(prefers-color-scheme: dark)').matches) ? 'dark' : 'light';
      document.documentElement.setAttribute('data-theme', saved || pref);
    })();
  </script>
  <style>
    :root, [data-theme="light"] {
      --bg: #f5f6f8;
      --surface: #ffffff;
      --surface-alt: #f9fafb;
      --surface-hover: #f1f3f6;
      --border: #e2e5ea;
      --border-strong: #c9cfd8;
      --text: #111318;
      --text-secondary: #4a5260;
      --text-muted: #6c7482;
      --accent: #0077cc;
      --accent-hover: #0062ab;
      --accent-subtle: #edf5fc;
      --accent-text: #ffffff;
      --danger: #c62828;
      --danger-hover: #a81f1f;
      --danger-subtle: #fdf2f2;
      --danger-border: #f3c4c4;
      --ok: #147a43;
      --code-bg: #f3f5f8;
      --code-text: #1c222d;
      --logo-body: #111318;
      --logo-left: #ffffff;
      --logo-right: #0088ee;
      --shadow-sm: 0 1px 2px rgba(16, 24, 40, 0.05), 0 1px 1px rgba(16, 24, 40, 0.03);
    }

    [data-theme="dark"] {
      --bg: #101215;
      --surface: #171a1f;
      --surface-alt: #13161b;
      --surface-hover: #20242c;
      --border: #262b34;
      --border-strong: #38404d;
      --text: #eef0f4;
      --text-secondary: #b0b7c3;
      --text-muted: #7e8695;
      --accent: #2f96f0;
      --accent-hover: #4ba6f5;
      --accent-subtle: #152333;
      --accent-text: #ffffff;
      --danger: #ef6464;
      --danger-hover: #f27c7c;
      --danger-subtle: #2b1819;
      --danger-border: #5a272a;
      --ok: #38b873;
      --code-bg: #111418;
      --code-text: #d6dce6;
      --logo-body: #eef0f4;
      --logo-left: #171a1f;
      --logo-right: #2f96f0;
      --shadow-sm: 0 1px 2px rgba(0, 0, 0, 0.35);
    }

    *, *::before, *::after { box-sizing: border-box; }

    body {
      margin: 0;
      min-height: 100vh;
      background: var(--bg);
      color: var(--text);
      font-family: -apple-system, BlinkMacSystemFont, "Segoe UI Variable", "Segoe UI", Roboto, "Helvetica Neue", Arial, sans-serif;
      font-size: 13.5px;
      line-height: 1.5;
      -webkit-font-smoothing: antialiased;
    }

    .mono {
      font-family: ui-monospace, "Cascadia Mono", "SFMono-Regular", Menlo, Consolas, monospace;
      font-variant-numeric: tabular-nums;
    }

    .num { font-variant-numeric: tabular-nums; }

    /* Top app bar with crisp brand accent line */
    .topbar {
      position: sticky;
      top: 0;
      z-index: 20;
      background: var(--surface);
      border-top: 2px solid var(--accent);
      border-bottom: 1px solid var(--border);
    }

    .topbar-inner {
      max-width: 1280px;
      margin: 0 auto;
      padding: 0 24px;
      height: 54px;
      display: flex;
      align-items: center;
      justify-content: space-between;
      gap: 16px;
    }

    .brand-group {
      display: flex;
      align-items: center;
      gap: 14px;
      min-width: 0;
    }

    .brand {
      display: flex;
      align-items: center;
      gap: 10px;
      font-weight: 700;
      font-size: 15.5px;
      letter-spacing: -0.025em;
      color: var(--text);
      white-space: nowrap;
    }

    .brand-mark {
      width: 28px;
      height: 28px;
      display: block;
      flex-shrink: 0;
    }

    .divider-v {
      width: 1px;
      height: 18px;
      background: var(--border);
    }

    .chain-meta {
      font-size: 12.5px;
      color: var(--text-muted);
      white-space: nowrap;
      overflow: hidden;
      text-overflow: ellipsis;
    }

    .topbar-actions {
      display: flex;
      align-items: center;
      gap: 10px;
    }

    /* Navigation tabs & chain bar */
    .subbar {
      background: var(--surface);
      border-bottom: 1px solid var(--border);
    }

    .subbar-inner {
      max-width: 1280px;
      margin: 0 auto;
      padding: 0 24px;
      display: flex;
      align-items: center;
      justify-content: space-between;
      gap: 16px;
      flex-wrap: wrap;
    }

    .tabs {
      display: flex;
      gap: 4px;
      overflow-x: auto;
      max-width: 100%;
      -webkit-overflow-scrolling: touch;
    }

    .tab-btn {
      appearance: none;
      background: transparent;
      border: 0;
      border-bottom: 2px solid transparent;
      border-radius: 0;
      padding: 11px 13px;
      font-size: 13px;
      font-weight: 500;
      color: var(--text-secondary);
      cursor: pointer;
      display: inline-flex;
      align-items: center;
      gap: 7px;
      transition: color 0.12s ease, border-color 0.12s ease;
    }

    .tab-btn:hover {
      color: var(--text);
      background: transparent;
      border-color: var(--border-strong);
    }

    .tab-btn.active {
      color: var(--text);
      border-bottom-color: var(--accent);
      font-weight: 600;
    }

    .tab-btn svg, button svg {
      width: 14px;
      height: 14px;
      flex-shrink: 0;
    }

    .chain-controls {
      display: flex;
      align-items: center;
      gap: 6px;
      padding: 6px 0;
      flex-wrap: wrap;
    }

    .control-group {
      display: inline-flex;
      align-items: center;
      border: 1px solid var(--border);
      border-radius: 6px;
      overflow: hidden;
      background: var(--surface-alt);
    }

    .control-group button {
      border: 0;
      border-right: 1px solid var(--border);
      border-radius: 0;
      background: transparent;
      padding: 4px 8px;
      font-size: 12px;
      color: var(--text-secondary);
    }

    .control-group button:last-child { border-right: 0; }
    .control-group button:hover:not(:disabled) { background: var(--surface-hover); color: var(--text); }
    .control-group button.active-choice {
      background: var(--accent);
      color: var(--accent-text);
      font-weight: 600;
    }

    /* Buttons & inputs */
    button {
      appearance: none;
      background: var(--surface);
      color: var(--text);
      border: 1px solid var(--border);
      border-radius: 6px;
      padding: 6px 11px;
      font-family: inherit;
      font-size: 12.5px;
      font-weight: 500;
      line-height: 1.3;
      cursor: pointer;
      display: inline-flex;
      align-items: center;
      justify-content: center;
      gap: 6px;
      transition: background 0.12s ease, border-color 0.12s ease, color 0.12s ease, transform 0.08s ease;
    }

    button:hover:not(:disabled) {
      background: var(--surface-hover);
      border-color: var(--border-strong);
    }

    button:active:not(:disabled) { transform: translateY(0.5px); }

    button:disabled {
      opacity: 0.45;
      cursor: not-allowed;
    }

    button.primary {
      background: var(--accent);
      border-color: var(--accent);
      color: var(--accent-text);
    }

    button.primary:hover:not(:disabled) {
      background: var(--accent-hover);
      border-color: var(--accent-hover);
    }

    button.danger {
      background: var(--danger-subtle);
      border-color: var(--danger-border);
      color: var(--danger);
    }

    button.danger:hover:not(:disabled) {
      background: var(--danger);
      border-color: var(--danger);
      color: #ffffff;
    }

    button.ghost {
      background: transparent;
      border-color: transparent;
      color: var(--text-secondary);
      padding: 4px 8px;
    }

    button.ghost:hover:not(:disabled) {
      background: var(--surface-hover);
      color: var(--text);
      border-color: transparent;
    }

    button.sm {
      padding: 4px 8px;
      font-size: 12px;
    }

    button.active-choice {
      background: var(--accent-subtle);
      border-color: var(--accent);
      color: var(--accent);
      font-weight: 600;
    }

    input, select {
      background: var(--surface);
      color: var(--text);
      border: 1px solid var(--border);
      border-radius: 6px;
      padding: 6px 10px;
      font-family: inherit;
      font-size: 13px;
      outline: none;
      transition: border-color 0.12s ease, box-shadow 0.12s ease;
    }

    select.sm {
      padding: 4px 8px;
      font-size: 12px;
    }

    input:focus, select:focus {
      border-color: var(--accent);
      box-shadow: 0 0 0 2px var(--accent-subtle);
    }

    input::placeholder { color: var(--text-muted); }

    /* Main container */
    .container {
      max-width: 1280px;
      margin: 0 auto;
      padding: 20px 24px 48px;
    }

    .tab-panel { display: none; }
    .tab-panel.active { display: block; }

    /* KPI Summary Strip */
    .kpi-strip {
      display: grid;
      grid-template-columns: repeat(4, 1fr);
      background: var(--surface);
      border: 1px solid var(--border);
      border-radius: 8px;
      box-shadow: var(--shadow-sm);
      margin-bottom: 20px;
      overflow: hidden;
    }

    .kpi-cell {
      padding: 13px 16px;
      border-right: 1px solid var(--border);
      min-width: 0;
    }

    .kpi-cell:last-child { border-right: 0; }

    .kpi-label {
      font-size: 11px;
      font-weight: 600;
      text-transform: uppercase;
      letter-spacing: 0.05em;
      color: var(--text-muted);
    }

    .kpi-val {
      margin-top: 4px;
      font-size: 18px;
      font-weight: 700;
      letter-spacing: -0.02em;
      color: var(--text);
      white-space: nowrap;
      overflow: hidden;
      text-overflow: ellipsis;
    }

    .kpi-sub {
      margin-top: 2px;
      font-size: 11.5px;
      color: var(--text-muted);
      white-space: nowrap;
      overflow: hidden;
      text-overflow: ellipsis;
    }

    .grid-2 {
      display: grid;
      grid-template-columns: 1.2fr 1fr;
      gap: 20px;
      align-items: start;
    }

    @media (max-width: 960px) {
      .kpi-strip { grid-template-columns: repeat(2, 1fr); }
      .kpi-cell:nth-child(2) { border-right: 0; }
      .kpi-cell:nth-child(1), .kpi-cell:nth-child(2) { border-bottom: 1px solid var(--border); }
      .grid-2 { grid-template-columns: 1fr; }
      .topbar-inner, .subbar-inner, .container { padding-left: 16px; padding-right: 16px; }
    }

    .stack { display: flex; flex-direction: column; gap: 20px; min-width: 0; }

    .panel {
      background: var(--surface);
      border: 1px solid var(--border);
      border-radius: 8px;
      box-shadow: var(--shadow-sm);
      overflow: hidden;
      min-width: 0;
    }

    .panel-head {
      padding: 12px 16px;
      border-bottom: 1px solid var(--border);
      display: flex;
      align-items: center;
      justify-content: space-between;
      gap: 12px;
      background: var(--surface);
    }

    .panel-title {
      margin: 0;
      font-size: 13.5px;
      font-weight: 600;
      letter-spacing: -0.01em;
      color: var(--text);
    }

    .panel-meta {
      font-size: 12px;
      color: var(--text-muted);
    }

    .panel-body {
      padding: 16px;
      display: flex;
      flex-direction: column;
      gap: 14px;
    }

    .row {
      display: flex;
      align-items: center;
      gap: 8px;
      flex-wrap: wrap;
    }

    .row-between {
      display: flex;
      align-items: center;
      justify-content: space-between;
      gap: 10px;
      flex-wrap: wrap;
    }

    /* Tables */
    .table-wrap { overflow-x: auto; max-width: 100%; -webkit-overflow-scrolling: touch; }
    .card { min-width: 0; }

    table {
      width: 100%;
      border-collapse: collapse;
      font-size: 12.5px;
    }

    th, td {
      text-align: left;
      padding: 9px 12px;
      border-bottom: 1px solid var(--border);
      vertical-align: middle;
    }

    th {
      font-size: 11px;
      font-weight: 600;
      text-transform: uppercase;
      letter-spacing: 0.04em;
      color: var(--text-muted);
      background: var(--surface-alt);
      white-space: nowrap;
    }

    tbody tr:last-child td { border-bottom: 0; }
    tbody tr:hover { background: var(--surface-alt); }
    tbody tr.active-row { background: var(--accent-subtle); }

    .active-label {
      font-size: 12px;
      font-weight: 600;
      color: var(--accent);
      padding: 4px 6px;
      display: inline-block;
    }

    /* Switch panel */
    .switch-row {
      display: flex;
      align-items: center;
      justify-content: space-between;
      gap: 12px;
      padding: 10px 12px;
      background: var(--surface-alt);
      border: 1px solid var(--border);
      border-radius: 6px;
    }

    .switch-copy strong {
      display: block;
      font-size: 13px;
      font-weight: 600;
      color: var(--text);
    }

    .switch-copy span {
      display: block;
      font-size: 12px;
      color: var(--text-muted);
      margin-top: 2px;
    }

    /* Trace & pending items */
    .list-item {
      border: 1px solid var(--border);
      border-radius: 6px;
      background: var(--surface-alt);
      padding: 11px 13px;
    }

    .trace-item {
      border: 1px solid var(--border);
      border-radius: 6px;
      background: var(--surface);
      overflow: hidden;
      transition: border-color 0.12s ease;
    }

    .trace-item:hover { border-color: var(--border-strong); }

    .trace-summary {
      width: 100%;
      text-align: left;
      border: 0;
      border-radius: 0;
      background: transparent;
      padding: 10px 13px;
      display: flex;
      flex-direction: column;
      align-items: stretch;
      gap: 4px;
    }

    .trace-summary:hover { background: var(--surface-alt); }

    .trace-detail {
      border-top: 1px solid var(--border);
      padding: 11px 13px;
      background: var(--surface-alt);
      font-size: 12px;
      display: flex;
      flex-direction: column;
      gap: 10px;
    }

    .sub-heading {
      font-size: 11px;
      font-weight: 600;
      text-transform: uppercase;
      letter-spacing: 0.04em;
      color: var(--text-muted);
      margin-bottom: 4px;
    }

    .status-ok { color: var(--ok); font-weight: 600; font-size: 12px; }
    .status-err { color: var(--danger); font-weight: 600; font-size: 12px; }
    .muted { color: var(--text-muted); font-size: 12.5px; }

    /* Code blocks & step cards */
    pre {
      margin: 0;
      padding: 12px 14px;
      background: var(--code-bg);
      color: var(--code-text);
      border: 1px solid var(--border);
      border-radius: 6px;
      overflow-x: auto;
      font-size: 12px;
      line-height: 1.55;
    }

    .step-grid {
      display: grid;
      grid-template-columns: repeat(3, 1fr);
      gap: 16px;
    }

    @media (max-width: 960px) {
      .step-grid { grid-template-columns: 1fr; }
    }

    .step-card {
      background: var(--surface);
      border: 1px solid var(--border);
      border-radius: 8px;
      padding: 16px;
      display: flex;
      flex-direction: column;
      gap: 10px;
      min-width: 0;
      box-shadow: var(--shadow-sm);
    }

    .step-num {
      font-size: 11px;
      font-weight: 700;
      color: var(--accent);
      text-transform: uppercase;
      letter-spacing: 0.05em;
    }

    .step-card h3 {
      margin: 0;
      font-size: 14px;
      font-weight: 600;
      color: var(--text);
    }

    .step-card p {
      margin: 0;
      font-size: 12.5px;
      color: var(--text-secondary);
    }

    .endpoint-row {
      display: grid;
      grid-template-columns: 155px 1fr auto;
      gap: 10px;
      align-items: center;
      padding: 8px 0;
      border-bottom: 1px solid var(--border);
    }

    .endpoint-row:last-child { border-bottom: 0; }
    .endpoint-label { font-size: 12.5px; font-weight: 500; color: var(--text-secondary); }
    .endpoint-url { font-size: 12px; color: var(--text); word-break: break-all; }

    .kv-grid {
      display: grid;
      grid-template-columns: 110px 1fr;
      gap: 6px 12px;
      font-size: 12.5px;
      padding: 10px 12px;
      background: var(--surface-alt);
      border: 1px solid var(--border);
      border-radius: 6px;
    }

    .toast {
      position: fixed;
      right: 20px;
      bottom: 20px;
      background: var(--text);
      color: var(--surface);
      padding: 8px 13px;
      border-radius: 6px;
      font-size: 12.5px;
      font-weight: 500;
      opacity: 0;
      pointer-events: none;
      transform: translateY(6px);
      transition: opacity 0.15s ease, transform 0.15s ease;
      z-index: 40;
    }

    .toast.show { opacity: 1; transform: translateY(0); }
  </style>
</head>
<body>
  <header class="topbar">
    <div class="topbar-inner">
      <div class="brand-group">
        <div class="brand">
          <svg class="brand-mark" viewBox="0 0 64 64" aria-hidden="true">
            <path d="M19 17 H55 V25 C45 26 40 31 40 38 C40 42 42 46 46 48 V52 H39 L36 49 H28 L25 52 H18 V48 C22 46 25 43 25 39 C25 35 23 32 19 30.5 L15 29 L6 22 V20 H19 Z" fill="var(--logo-body)"/>
            <polygon points="32,24 27,24 24,29 32,41" fill="var(--logo-left)"/>
            <polygon points="32,24 37,24 40,29 32,41" fill="var(--logo-right)"/>
          </svg>
          <span>ton-anvil</span>
        </div>
        <span class="divider-v"></span>
        <span id="meta-line" class="chain-meta num">Connecting to local TVM...</span>
      </div>
      <div class="topbar-actions">
        <span id="live-status" class="chain-meta">Live</span>
        <span class="divider-v"></span>
        <span id="clock-label" class="chain-meta mono"></span>
        <button id="theme-btn" type="button" onclick="toggleTheme()" aria-label="Toggle color theme">Theme</button>
      </div>
    </div>
  </header>

  <nav class="subbar">
    <div class="subbar-inner">
      <div class="tabs" role="tablist">
        <button class="tab-btn active" role="tab" data-tab="overview" onclick="switchTab('overview')">
          <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8"><rect x="3" y="3" width="7" height="7" rx="1"/><rect x="14" y="3" width="7" height="7" rx="1"/><rect x="3" y="14" width="7" height="7" rx="1"/><rect x="14" y="14" width="7" height="7" rx="1"/></svg>
          Overview
        </button>
        <button class="tab-btn" role="tab" data-tab="contracts" onclick="switchTab('contracts')">
          <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8"><path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8z"/><polyline points="14 2 14 8 20 8"/><line x1="8" y1="13" x2="16" y2="13"/><line x1="8" y1="17" x2="13" y2="17"/></svg>
          Contracts
        </button>
        <button class="tab-btn" role="tab" data-tab="connect" onclick="switchTab('connect')">
          <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8"><path d="M12 22v-5"/><path d="M9 8V2"/><path d="M15 8V2"/><path d="M18 8v5a6 6 0 0 1-12 0V8z"/></svg>
          Connect Your App
        </button>
        <button class="tab-btn" role="tab" data-tab="tools" onclick="switchTab('tools')">
          <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8"><path d="M14.7 6.3a1 1 0 0 0 0 1.4l1.6 1.6a1 1 0 0 0 1.4 0l3.77-3.77a6 6 0 0 1-7.94 7.94l-6.91 6.91a2.12 2.12 0 0 1-3-3l6.91-6.91a6 6 0 0 1 7.94-7.94l-3.76 3.76z"/></svg>
          Tokens &amp; Tools
        </button>
      </div>
      <div class="chain-controls">
        <span class="muted" style="font-size:12px;">Latency:</span>
        <div class="control-group" role="group" aria-label="Simulated block latency">
          <button id="lat-0" type="button" onclick="setBlockTime(0)">Instant</button>
          <button id="lat-1500" type="button" onclick="setBlockTime(1500)">1.5s</button>
          <button id="lat-3000" type="button" onclick="setBlockTime(3000)">3s Mainnet</button>
        </div>
        <span class="divider-v" style="margin:0 2px;"></span>
        <button class="sm" onclick="devCall('anvil_increaseTime', { seconds: 3600 })">+1h</button>
        <button class="sm" onclick="devCall('anvil_increaseTime', { seconds: 86400 })">+1d</button>
        <button class="sm" onclick="takeSnapshot()">Snapshot</button>
        <button class="sm" id="revert-btn" onclick="revertSnapshot()" disabled>Revert</button>
        <button class="sm" onclick="exportSnapshotFile()">Export</button>
        <button class="sm" onclick="document.getElementById('import-snap-input').click()">Import</button>
        <input type="file" id="import-snap-input" accept=".json,application/json" style="display:none;" onchange="handleImportSnapshot(this)" />
        <button class="sm danger" onclick="resetChain()">Reset Chain</button>
      </div>
    </div>
  </nav>

  <main class="container">
    <!-- TAB 1: OVERVIEW -->
    <div id="tab-overview" class="tab-panel active">
      <div class="kpi-strip">
        <div class="kpi-cell">
          <div class="kpi-label">Active Wallet</div>
          <div class="kpi-val num" id="kpi-wallet-bal">-- TON</div>
          <div class="kpi-sub mono" id="kpi-wallet-addr">loading...</div>
        </div>
        <div class="kpi-cell">
          <div class="kpi-label">Deployed Contracts</div>
          <div class="kpi-val num" id="kpi-contracts">0</div>
          <div class="kpi-sub">Click Contracts tab to run getters</div>
        </div>
        <div class="kpi-cell">
          <div class="kpi-label">Traces Recorded</div>
          <div class="kpi-val num" id="kpi-traces">0</div>
          <div class="kpi-sub" id="kpi-seqno">seqno 1</div>
        </div>
        <div class="kpi-cell">
          <div class="kpi-label">Block Latency</div>
          <div class="kpi-val num" id="kpi-latency">Instant</div>
          <div class="kpi-sub" id="kpi-fault">fault: none</div>
        </div>
      </div>

      <div class="grid-2">
        <div class="stack">
          <section class="panel">
            <div class="panel-head">
              <h2 class="panel-title">Local Seeded Wallets</h2>
              <div class="row" style="gap:6px;">
                <button class="sm" id="copy-env-btn" type="button" onclick="copyEnvBlock()">Copy .env</button>
                <select id="new-wallet-ver" class="sm" aria-label="New wallet version">
                  <option value="v4r2">v4r2</option>
                  <option value="v5r1">v5r1</option>
                </select>
                <button class="sm" onclick="createNewWallet()">+ Wallet</button>
              </div>
            </div>
            <div class="table-wrap">
              <table>
                <thead>
                  <tr>
                    <th>#</th>
                    <th>Version</th>
                    <th>Address</th>
                    <th>Balance</th>
                    <th>Actions</th>
                  </tr>
                </thead>
                <tbody id="accounts-body"></tbody>
              </table>
            </div>
            <div class="panel-body" style="border-top: 1px solid var(--border); padding-top: 12px;">
              <div class="row">
                <input id="faucet-addr" style="flex: 1; min-width: 200px;" placeholder="Fund any raw or friendly address..." />
                <input id="faucet-ton" value="100" style="width: 84px;" />
                <button class="primary" onclick="fundCustom()">Fund TON</button>
              </div>
            </div>
          </section>

          <section class="panel">
            <div class="panel-head">
              <h2 class="panel-title">Transactions &amp; Traces</h2>
              <span class="panel-meta num" id="tx-count">0 traces</span>
            </div>
            <div class="panel-body">
              <div id="traces-list" class="stack" style="gap: 8px;"></div>
            </div>
          </section>
        </div>

        <div class="stack">
          <section class="panel">
            <div class="panel-head">
              <h2 class="panel-title">Local TonConnect Wallet</h2>
              <span class="panel-meta num" id="pending-count">0 pending</span>
            </div>
            <div class="panel-body">
              <div class="switch-row">
                <div class="switch-copy">
                  <strong>Auto-Approve Transactions</strong>
                  <span id="auto-desc">When off, transactions from your dApp pause here for inspection and manual approval.</span>
                </div>
                <button id="auto-btn" onclick="toggleAutoApprove()">OFF</button>
              </div>

              <div id="pending-list" class="stack" style="gap: 10px;"></div>

              <div style="border-top: 1px solid var(--border); padding-top: 12px;">
                <div class="row-between" style="margin-bottom: 6px;">
                  <span class="sub-heading" style="margin-bottom: 0;">Signed ton_proof</span>
                  <span class="panel-meta num" id="proof-count">0 signed</span>
                </div>
                <div id="signed-proofs-list" class="stack" style="gap: 8px;"></div>
              </div>

              <div style="border-top: 1px solid var(--border); padding-top: 12px;">
                <div class="muted" style="margin-bottom: 6px;">External app universal link (optional)</div>
                <div class="row">
                  <input id="tc-link" style="flex: 1; min-width: 180px;" placeholder="Paste tc:// link to pair an external dApp" />
                  <button onclick="connectTcLink()">Pair</button>
                </div>
              </div>
            </div>
          </section>

          <section class="panel">
            <div class="panel-head">
              <h2 class="panel-title">Quick Endpoints</h2>
              <button class="ghost sm" onclick="switchTab('connect')">Full setup guide</button>
            </div>
            <div class="panel-body" style="gap: 8px;">
              <div class="row-between">
                <span class="muted">Local RPC &amp; TonAPI Base</span>
                <span class="mono" style="font-size: 12px;" id="quick-base"></span>
              </div>
              <div class="row-between">
                <span class="muted">Active Fault Rule</span>
                <span class="mono" style="font-size: 12px;" id="fault-label">none</span>
              </div>
              <div class="row-between">
                <span class="muted">TonConnect Wallets List</span>
                <button class="ghost sm mono" onclick="copyText(BASE + '/wallets-list.json', 'Copied wallets-list URL')">/wallets-list.json (Copy)</button>
              </div>
            </div>
          </section>
        </div>
      </div>
    </div>

    <!-- TAB 2: CONTRACTS & GETTER INSPECTOR -->
    <div id="tab-contracts" class="tab-panel">
      <div class="grid-2">
        <section class="panel">
          <div class="panel-head">
            <h2 class="panel-title">Deployed Contracts</h2>
            <span class="panel-meta num" id="contracts-count">0 contracts</span>
          </div>
          <div class="table-wrap">
            <table>
              <thead>
                <tr>
                  <th>Label</th>
                  <th>Address</th>
                  <th>Balance</th>
                  <th>Action</th>
                </tr>
              </thead>
              <tbody id="contracts-body"></tbody>
            </table>
          </div>
        </section>

        <section class="panel">
          <div class="panel-head">
            <h2 class="panel-title">Contract Inspector &amp; Getter Runner</h2>
            <span class="panel-meta">Call any TVM get-method live</span>
          </div>
          <div class="panel-body">
            <div class="row">
              <input id="inspect-addr" style="flex: 1; min-width: 220px;" placeholder="Contract address (or click Inspect on left)" />
            </div>
            <div id="inspect-meta" class="kv-grid" style="display:none;"></div>
            <div class="row">
              <input id="inspect-method" style="flex: 1; min-width: 150px;" placeholder="Getter name (e.g. get_jetton_data, seqno)" />
              <input id="inspect-args" style="flex: 1; min-width: 120px;" placeholder="Args (optional, comma-separated)" />
              <button class="primary" onclick="runContractGetter()">Run Getter</button>
            </div>
            <div class="row" id="quick-getters"></div>
            <pre id="inspect-output" class="mono" style="display:none;"></pre>
          </div>
        </section>
      </div>
    </div>

    <!-- TAB 3: CONNECT YOUR APP -->
    <div id="tab-connect" class="tab-panel">
      <div class="stack">
        <div class="step-grid">
          <div class="step-card">
            <div class="step-num">Step 1</div>
            <h3>Point TonConnect to Local Anvil</h3>
            <p>Pass <code>walletsListSource</code> to <code>TonConnect</code> so your app lists only the local TON Anvil Wallet instead of mainnet wallets like Tonkeeper.</p>
            <pre class="mono" id="snippet-tc"></pre>
            <div class="row">
              <button class="sm" onclick="copyById('snippet-tc', 'Copied TonConnect snippet')">Copy Snippet</button>
            </div>
          </div>

          <div class="step-card">
            <div class="step-num">Step 2</div>
            <h3>Load the Local Wallet Bridge</h3>
            <p>Include this script tag in your local HTML page (or inject it via your dev server) so the browser exposes <code>window.tonAnvilWallet</code>.</p>
            <pre class="mono" id="snippet-script"></pre>
            <div class="row">
              <button class="sm" onclick="copyById('snippet-script', 'Copied script tag')">Copy Script Tag</button>
            </div>
          </div>

          <div class="step-card">
            <div class="step-num">Step 3</div>
            <h3>Read &amp; Send Against Local TVM</h3>
            <p>Point TonAPI or Toncenter clients to this local URL. Flip Latency to 3s Mainnet to verify your frontend handles real confirmation delays.</p>
            <pre class="mono" id="snippet-api"></pre>
            <div class="row">
              <button class="sm" onclick="copyById('snippet-api', 'Copied API config')">Copy API Snippet</button>
            </div>
          </div>
        </div>

        <section class="panel">
          <div class="panel-head">
            <h2 class="panel-title">Available Local Endpoints</h2>
            <span class="panel-meta">All endpoints support CORS for local frontends</span>
          </div>
          <div class="panel-body" id="endpoints-list" style="gap: 0;"></div>
        </section>
      </div>
    </div>

    <!-- TAB 4: TOKENS & TOOLS -->
    <div id="tab-tools" class="tab-panel">
      <div class="grid-2">
        <section class="panel">
          <div class="panel-head">
            <h2 class="panel-title">Mock Tokens &amp; Telegram Helpers</h2>
            <span class="panel-meta">Mints directly to the active wallet</span>
          </div>
          <div class="panel-body">
            <div class="muted">Deploy compiled Tolk 1.5 TEP-74 Jetton or TEP-62 NFT contracts on the local TVM for immediate UI testing.</div>
            <div class="row">
              <button class="primary" onclick="deployAndMintUsdt()">Deploy &amp; Mint 1000 mUSDT</button>
              <button onclick="deployAndMintNft()">Deploy &amp; Mint Test NFT</button>
            </div>

            <div style="border-top: 1px solid var(--border); padding-top: 14px;">
              <div class="panel-title" style="margin-bottom: 6px;">Telegram Mini App initData</div>
              <div class="muted" style="margin-bottom: 10px;">Generate HMAC-SHA256 signed WebApp initData with custom bot token and user fields.</div>
              <div class="stack" style="gap: 8px;">
                <div class="row">
                  <input id="tma-bot-token" style="flex: 1; min-width: 190px;" value="123456:TEST_BOT_TOKEN" placeholder="Bot token" aria-label="Bot token" />
                  <input id="tma-user-id" type="number" style="width: 120px;" value="99281932" placeholder="User ID" aria-label="User ID" />
                </div>
                <div class="row">
                  <input id="tma-first-name" style="flex: 1; min-width: 120px;" value="Anvil" placeholder="First name" aria-label="First name" />
                  <input id="tma-username" style="flex: 1; min-width: 120px;" value="anvil_dev" placeholder="Username" aria-label="Username" />
                  <label class="row muted" style="gap: 5px; font-size: 12px; cursor: pointer;">
                    <input id="tma-is-premium" type="checkbox" style="width: auto; margin: 0;" />
                    is_premium
                  </label>
                </div>
                <div class="row">
                  <button class="primary" type="button" onclick="genTmaInit()">Generate TMA initData</button>
                </div>
              </div>
            </div>

            <div style="border-top: 1px solid var(--border); padding-top: 14px;">
              <div class="panel-title" style="margin-bottom: 6px;">Fault Injection</div>
              <div class="muted" style="margin-bottom: 10px;">Force the next transaction to fail so you can test error handling and recovery in your frontend.</div>
              <div class="row">
                <button id="fault-none-btn" onclick="setFault(null)">None</button>
                <button id="fault-bounce-btn" onclick="setFault('bounce')">Fault: Next Bounce</button>
                <button id="fault-oog-btn" onclick="setFault('out_of_gas')">Fault: Next OOG (-14)</button>
              </div>
            </div>
          </div>
        </section>

        <section class="panel">
          <div class="panel-head">
            <h2 class="panel-title">Tool Output</h2>
            <div class="row" style="gap: 6px;">
              <button class="sm" id="copy-initdata-btn" type="button" style="display:none;" onclick="copyLastInitData()">Copy initData</button>
              <button class="ghost sm" id="copy-output-btn" style="display:none;" onclick="copyById('tool-output', 'Copied JSON output')">Copy JSON</button>
            </div>
          </div>
          <div class="panel-body">
            <div id="tool-empty" class="muted">Run a mock token deployment, Telegram initData generator, or fault rule to inspect the returned payload here.</div>
            <pre id="tool-output" class="mono" style="display:none;"></pre>
          </div>
        </section>
      </div>
    </div>
  </main>

  <div id="toast" class="toast" role="status" aria-live="polite"></div>

  <script>
    const BASE = ${safeBase};
    let lastSnapshotId = null;
    let currentAuto = false;
    let currentSeqno = 1;
    let activeAccountRaw = null;
    let expandedTraces = new Set();
    let latestAccounts = [];
    let latestContracts = [];
    let toastTimer = null;
    let lastTmaInitData = null;
    let refreshInFlight = null;
    let refreshDirty = false;
    const DEFAULT_QUICK_GETTERS = ['get_jetton_data', 'get_wallet_data', 'get_collection_data', 'get_nft_data', 'seqno'];

    function showToast(msg) {
      const el = document.getElementById('toast');
      el.textContent = msg;
      el.classList.add('show');
      clearTimeout(toastTimer);
      toastTimer = setTimeout(() => el.classList.remove('show'), 1800);
    }

    function updateThemeButton() {
      const theme = document.documentElement.getAttribute('data-theme') || 'light';
      const btn = document.getElementById('theme-btn');
      btn.textContent = theme === 'dark' ? 'Light Mode' : 'Dark Mode';
    }

    function toggleTheme() {
      const curr = document.documentElement.getAttribute('data-theme') || 'light';
      const next = curr === 'dark' ? 'light' : 'dark';
      document.documentElement.setAttribute('data-theme', next);
      try { localStorage.setItem('ton-anvil-theme', next); } catch (e) {}
      updateThemeButton();
    }

    function switchTab(name) {
      document.querySelectorAll('.tab-btn').forEach((b) => {
        b.classList.toggle('active', b.getAttribute('data-tab') === name);
      });
      document.querySelectorAll('.tab-panel').forEach((p) => {
        p.classList.toggle('active', p.id === 'tab-' + name);
      });
    }

    async function copyText(text, label) {
      try {
        await navigator.clipboard.writeText(text);
        showToast(label || 'Copied');
      } catch (e) {
        showToast('Copy failed');
      }
    }

    function copyById(id, label) {
      const el = document.getElementById(id);
      if (el) copyText(el.textContent || '', label);
    }

    function escapeHtml(s) {
      return String(s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
    }

    function shortAddr(a) {
      if (!a) return '';
      return a.length > 22 ? a.slice(0, 10) + '...' + a.slice(-8) : a;
    }

    function formatTon(nanoVal, decimals) {
      const d = decimals === undefined ? 4 : decimals;
      let n;
      try {
        n = BigInt(nanoVal == null ? 0 : String(nanoVal));
      } catch (_) {
        return (0).toFixed(d);
      }
      const neg = n < 0n;
      const abs = neg ? -n : n;
      const whole = abs / 1000000000n;
      const rem = abs % 1000000000n;
      const fracFull = rem.toString().padStart(9, '0');
      const frac = d > 0 ? '.' + fracFull.slice(0, d) : '';
      return (neg ? '-' : '') + whole.toString() + frac;
    }

    function formatDeltaTon(nanoStr) {
      let n = 0n;
      try {
        n = BigInt(nanoStr == null ? 0 : String(nanoStr));
      } catch (_) {}
      const sign = n > 0n ? '+' : '';
      return sign + formatTon(n, 4) + ' TON';
    }

    function initStaticContent() {
      updateThemeButton();
      document.getElementById('quick-base').textContent = BASE;

      document.getElementById('snippet-tc').textContent =
        "import { TonConnect } from '@tonconnect/sdk';\\n" +
        "const connector = new TonConnect({\\n" +
        "  manifestUrl: '" + BASE + "/tonconnect-manifest.json',\\n" +
        "  walletsListSource: '" + BASE + "/wallets-list.json',\\n" +
        "});\\n" +
        "// Pass <TonConnectUIProvider connector={connector}>";

      document.getElementById('snippet-script').textContent =
        '<script src="' + BASE + '/tonconnect-inject.js"></' + 'script>';

      document.getElementById('snippet-api').textContent =
        "TonAPI v2:    " + BASE + "\\n" +
        "Toncenter v2: " + BASE + "/api/v2/jsonRPC\\n" +
        "Toncenter v3: " + BASE + "/api/v3";

      const endpoints = [
        ['TonAPI v2', BASE + '/v2/status'],
        ['Toncenter v2 RPC', BASE + '/api/v2/jsonRPC'],
        ['Toncenter v3 REST', BASE + '/api/v3/masterchainInfo'],
        ['TonConnect UI Wallet', BASE + '/tonconnect-ui-wallet.json'],
        ['TonConnect Wallets', BASE + '/wallets-list.json'],
        ['TonConnect Bridge', BASE + '/bridge'],
        ['TonConnect Manifest', BASE + '/tonconnect-manifest.json'],
        ['Injected JS Bridge', BASE + '/tonconnect-inject.js'],
        ['Mock IPFS Pinning', BASE + '/ipfs/add'],
        ['Live Dev SSE', BASE + '/_dev/events'],
        ['Dev JSON-RPC', BASE + '/rpc']
      ];

      document.getElementById('endpoints-list').innerHTML = endpoints.map(([label, url]) =>
        '<div class="endpoint-row">' +
          '<div class="endpoint-label">' + escapeHtml(label) + '</div>' +
          '<div class="endpoint-url mono">' + escapeHtml(url) + '</div>' +
          '<button class="sm" data-copy="' + escapeHtml(url) + '" data-label="' + escapeHtml('Copied ' + label) + '">Copy</button>' +
        '</div>'
      ).join('');
    }

    function renderQuickGetters(methods) {
      const list = (Array.isArray(methods) && methods.length > 0) ? methods : DEFAULT_QUICK_GETTERS;
      const el = document.getElementById('quick-getters');
      el.innerHTML =
        '<span class="muted" style="font-size:12px;">Quick:</span>' +
        list.map((m) => '<button class="sm" data-getter="' + escapeHtml(m) + '">' + escapeHtml(m) + '</button>').join('');
    }

    async function devCall(method, params) {
      let res;
      let data;
      try {
        res = await fetch('/rpc', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ id: 'ui', jsonrpc: '2.0', method, params })
        });
        data = await res.json();
      } catch (err) {
        const msg = err && err.message ? err.message : String(err);
        showToast('Error: ' + msg);
        throw err;
      }
      if (!res.ok || data.ok === false || data.error) {
        const errMsg = data && data.error ? String(data.error) : ('HTTP ' + res.status);
        showToast('Error: ' + errMsg);
        throw new Error(errMsg);
      }
      if (method !== 'anvil_runGetMethod' && method !== 'anvil_exportSnapshot') {
        await refresh();
      }
      return data.result;
    }

    async function setBlockTime(ms) {
      try {
        await devCall('anvil_setBlockTime', { ms });
        showToast(ms === 0 ? 'Latency: Instant' : 'Latency: ' + (ms / 1000) + 's');
      } catch (_) {}
    }

    async function takeSnapshot() {
      try {
        const out = await devCall('anvil_snapshot', {});
        if (out && out.snapshotId) {
          lastSnapshotId = out.snapshotId;
          const btn = document.getElementById('revert-btn');
          btn.disabled = false;
          btn.textContent = 'Revert (' + lastSnapshotId + ')';
          showToast('Saved snapshot ' + lastSnapshotId);
        }
      } catch (_) {}
    }

    function clearRevertButton() {
      lastSnapshotId = null;
      const btn = document.getElementById('revert-btn');
      if (btn) {
        btn.disabled = true;
        btn.textContent = 'Revert';
      }
    }

    async function revertSnapshot() {
      if (!lastSnapshotId) return;
      try {
        const out = await devCall('anvil_revert', { snapshotId: lastSnapshotId });
        if (out && out.reverted) {
          showToast('Reverted to ' + lastSnapshotId);
        } else {
          showToast('Snapshot not found: ' + lastSnapshotId);
          clearRevertButton();
        }
      } catch (_) {}
    }

    async function resetChain() {
      try {
        await devCall('anvil_reset', {});
        clearRevertButton();
        showToast('Chain reset');
      } catch (_) {}
    }

    async function exportSnapshotFile() {
      try {
        const out = await devCall('anvil_exportSnapshot', {});
        if (!out || typeof out.snapshot !== 'string') return;
        const blob = new Blob([out.snapshot], { type: 'application/json' });
        const url = URL.createObjectURL(blob);
        const a = document.createElement('a');
        a.href = url;
        a.download = 'ton-anvil-snapshot-' + currentSeqno + '.json';
        document.body.appendChild(a);
        a.click();
        a.remove();
        URL.revokeObjectURL(url);
        showToast('Exported snapshot JSON');
      } catch (_) {}
    }

    async function handleImportSnapshot(input) {
      const file = input && input.files && input.files[0];
      if (!file) return;
      try {
        const text = await file.text();
        await devCall('anvil_importSnapshot', { snapshot: text });
        clearRevertButton();
        showToast('Imported snapshot');
      } catch (_) {
      } finally {
        input.value = '';
      }
    }

    function copyEnvBlock() {
      const lines = [
        'TON_ENDPOINT=' + BASE + '/api/v2/jsonRPC',
        'TON_V3_ENDPOINT=' + BASE + '/api/v3',
        'TON_ANVIL_URL=' + BASE
      ];
      if (latestAccounts[0] && latestAccounts[0].friendlyAddress) {
        lines.push('WALLET_0=' + latestAccounts[0].friendlyAddress);
      }
      if (latestAccounts[1] && latestAccounts[1].friendlyAddress) {
        lines.push('WALLET_1=' + latestAccounts[1].friendlyAddress);
      }
      copyText(lines.join('\\n'), 'Copied .env');
    }

    async function createNewWallet() {
      const sel = document.getElementById('new-wallet-ver');
      const version = sel ? sel.value : 'v4r2';
      try {
        const w = await devCall('anvil_createWallet', { version });
        if (w) showToast('Created Wallet #' + w.index + ' (' + w.version + ')');
      } catch (_) {}
    }

    async function renameContract(address, currentLabel) {
      const next = window.prompt('Enter contract label:', currentLabel || '');
      if (!next || !next.trim()) return;
      try {
        await devCall('anvil_labelContract', { address, label: next.trim() });
        showToast('Updated contract label');
      } catch (_) {}
    }

    async function toggleAutoApprove() {
      try {
        await devCall('anvil_setAutoApprove', { enabled: !currentAuto });
        showToast(currentAuto ? 'Auto-Approve enabled' : 'Auto-Approve disabled');
      } catch (_) {}
    }

    async function fundCustom() {
      const address = document.getElementById('faucet-addr').value.trim();
      const amountTon = document.getElementById('faucet-ton').value.trim() || '100';
      if (!address) return;
      try {
        await devCall('anvil_fund', { address, amountTon });
        showToast('Funded ' + amountTon + ' TON');
      } catch (_) {}
    }

    async function connectTcLink() {
      const universalLink = document.getElementById('tc-link').value.trim();
      if (!universalLink) return;
      try {
        const res = await fetch('/tonconnect/connect', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ universalLink })
        });
        const out = await res.json();
        if (!res.ok || out.ok === false) {
          showToast('Error: ' + (out.error || ('HTTP ' + res.status)));
          return;
        }
        showToolOutput(out);
        document.getElementById('tc-link').value = '';
        showToast('Paired external app');
        await refresh();
      } catch (err) {
        showToast('Error: ' + (err && err.message ? err.message : String(err)));
      }
    }

    function selectContractForInspect(addr) {
      document.getElementById('inspect-addr').value = addr;
      const rec = latestContracts.find((c) => c.friendlyAddress === addr || c.rawAddress === addr);
      const metaEl = document.getElementById('inspect-meta');
      if (rec) {
        metaEl.style.display = 'grid';
        metaEl.innerHTML =
          '<span class="muted">Label</span><span>' + escapeHtml(rec.label || 'Contract') + '</span>' +
          '<span class="muted">Status</span><span class="mono">' + escapeHtml(rec.status) + '</span>' +
          '<span class="muted">Balance</span><span class="num">' + escapeHtml(formatTon(rec.balance, 4)) + ' TON</span>' +
          '<span class="muted">Code Hash</span><span class="mono">' + escapeHtml(shortAddr(rec.codeHash || 'none')) + '</span>';
        renderQuickGetters(rec.getMethods || []);
        if (rec.getMethods && rec.getMethods.length > 0) {
          document.getElementById('inspect-method').value = rec.getMethods[0];
        }
      } else {
        metaEl.style.display = 'none';
        renderQuickGetters([]);
      }
      switchTab('contracts');
    }

    async function runContractGetter() {
      const address = document.getElementById('inspect-addr').value.trim();
      const method = document.getElementById('inspect-method').value.trim();
      const rawArgs = document.getElementById('inspect-args').value.trim();
      if (!address || !method) {
        showToast('Enter contract address and getter name');
        return;
      }
      const args = rawArgs ? rawArgs.split(',').map((s) => s.trim()).filter(Boolean) : [];
      const outEl = document.getElementById('inspect-output');
      outEl.style.display = 'block';
      outEl.textContent = 'Running ' + method + '...';
      try {
        const res = await fetch('/rpc', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ id: 'inspect', jsonrpc: '2.0', method: 'anvil_runGetMethod', params: { address, method, args } })
        });
        const data = await res.json();
        if (!res.ok || data.ok === false) {
          outEl.textContent = 'Error: ' + (data.error || ('HTTP ' + res.status));
          return;
        }
        outEl.textContent = JSON.stringify(data.result ?? data, null, 2);
      } catch (err) {
        outEl.textContent = 'Error: ' + (err && err.message ? err.message : String(err));
      }
    }

    async function deployAndMintUsdt() {
      try {
        const master = await devCall('anvil_deployMockJetton', { name: 'Mock USD Tether', symbol: 'mUSDT', decimals: 6 });
        if (master && master.address && activeAccountRaw) {
          const wallet = await devCall('anvil_mintJetton', {
            masterAddress: master.address,
            recipient: activeAccountRaw,
            amount: '1000000000'
          });
          showToolOutput({ master, mintedWallet: wallet });
          showToast('Minted 1000 mUSDT');
          return;
        }
        showToolOutput(master);
      } catch (_) {}
    }

    async function deployAndMintNft() {
      try {
        const col = await devCall('anvil_deployMockNftCollection', { name: 'TON Anvil Pass' });
        if (col && col.address && activeAccountRaw) {
          const item = await devCall('anvil_mintNft', {
            collectionAddress: col.address,
            owner: activeAccountRaw,
            name: 'Anvil Pass #0'
          });
          showToolOutput({ collection: col, mintedItem: item });
          showToast('Minted Test NFT');
          return;
        }
        showToolOutput(col);
      } catch (_) {}
    }

    async function setFault(kind) {
      try {
        const out = await devCall('anvil_setNextFault', kind ? { kind } : {});
        showToolOutput(out);
        showToast(kind ? 'Fault armed: ' + kind : 'Fault cleared');
      } catch (_) {}
    }

    async function genTmaInit() {
      const botToken = document.getElementById('tma-bot-token').value.trim();
      const rawId = document.getElementById('tma-user-id').value.trim();
      const firstName = document.getElementById('tma-first-name').value.trim();
      const username = document.getElementById('tma-username').value.trim();
      const isPremium = document.getElementById('tma-is-premium').checked;
      const userId = Number(rawId);
      const user = {
        id: Number.isFinite(userId) && rawId !== '' ? userId : 99281932,
        first_name: firstName || 'Anvil',
        is_premium: isPremium
      };
      if (username) user.username = username;
      const params = { user };
      if (botToken) params.botToken = botToken;
      try {
        const out = await devCall('anvil_generateTmaInitData', params);
        showToolOutput(out);
        showToast('Generated signed TMA initData');
      } catch (_) {}
    }

    function copyLastInitData() {
      if (!lastTmaInitData) return;
      copyText(lastTmaInitData, 'Copied initData');
    }

    function showToolOutput(obj) {
      document.getElementById('tool-empty').style.display = 'none';
      document.getElementById('copy-output-btn').style.display = 'inline-flex';
      lastTmaInitData = obj && typeof obj.initData === 'string' ? obj.initData : null;
      document.getElementById('copy-initdata-btn').style.display = lastTmaInitData ? 'inline-flex' : 'none';
      const el = document.getElementById('tool-output');
      el.style.display = 'block';
      el.textContent = JSON.stringify(obj, null, 2);
    }

    function toggleTrace(traceId) {
      if (expandedTraces.has(traceId)) {
        expandedTraces.delete(traceId);
      } else {
        expandedTraces.add(traceId);
      }
      refresh();
    }

    async function refresh() {
      if (refreshInFlight) {
        refreshDirty = true;
        return refreshInFlight;
      }
      refreshInFlight = (async () => {
        try {
          await doRefresh();
        } catch (_) {
        } finally {
          refreshInFlight = null;
          if (refreshDirty) {
            refreshDirty = false;
            void refresh();
          }
        }
      })();
      return refreshInFlight;
    }

    async function doRefresh() {
      const res = await fetch('/rpc', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ id: 'ui', jsonrpc: '2.0', method: 'anvil_stateSummary', params: {} })
      });
      if (!res.ok) return;
      const payload = await res.json();
      const s = payload.result;
      if (!s) return;

      currentAuto = !!s.autoApprove;
      currentSeqno = Number(s.seqno || 1);
      const activeAcc = (s.accounts || []).find((a) => a.active) || (s.accounts || [])[0];
      activeAccountRaw = activeAcc ? activeAcc.rawAddress : null;
      latestAccounts = s.accounts || [];
      latestContracts = s.contracts || [];

      const blockMs = Number(s.blockTimeMs || 0);
      document.getElementById('lat-0').classList.toggle('active-choice', blockMs === 0);
      document.getElementById('lat-1500').classList.toggle('active-choice', blockMs === 1500);
      document.getElementById('lat-3000').classList.toggle('active-choice', blockMs === 3000);

      const faultKind = s.nextFault ? s.nextFault.kind : null;
      document.getElementById('fault-label').textContent = faultKind || 'none';
      document.getElementById('fault-none-btn').classList.toggle('active-choice', !faultKind);
      document.getElementById('fault-bounce-btn').classList.toggle('active-choice', faultKind === 'bounce');
      document.getElementById('fault-oog-btn').classList.toggle('active-choice', faultKind === 'out_of_gas');

      // KPI Strip
      if (activeAcc) {
        document.getElementById('kpi-wallet-bal').textContent = formatTon(activeAcc.balance, 2) + ' TON';
        document.getElementById('kpi-wallet-addr').textContent = 'Wallet #' + activeAcc.index + ' / ' + shortAddr(activeAcc.friendlyAddress);
      }
      document.getElementById('kpi-contracts').textContent = String(latestContracts.length);
      document.getElementById('kpi-traces').textContent = String((s.traces || []).length);
      document.getElementById('kpi-seqno').textContent = 'seqno ' + s.seqno;
      document.getElementById('kpi-latency').textContent = blockMs === 0 ? 'Instant' : (blockMs / 1000) + 's';
      document.getElementById('kpi-fault').textContent = faultKind ? ('fault: ' + faultKind) : 'fault: none';

      const autoBtn = document.getElementById('auto-btn');
      autoBtn.textContent = currentAuto ? 'ON' : 'OFF';
      autoBtn.classList.toggle('primary', currentAuto);
      document.getElementById('auto-desc').textContent = currentAuto
        ? 'Transactions from your dApp are signed and executed immediately.'
        : 'Transactions from your dApp pause here for inspection and manual approval.';

      const netLabel = s.network === 'local' ? 'Local TVM' : (s.network + ' fork');
      document.getElementById('meta-line').textContent = netLabel + ' / ' + s.mode + ' / seqno ' + s.seqno;
      document.getElementById('clock-label').textContent = 'now ' + s.now;

      const tbody = document.getElementById('accounts-body');
      tbody.innerHTML = s.accounts.map((a) => {
        const ton = formatTon(a.balance, 2);
        const activeControl = a.active
          ? '<span class="active-label">Active</span>'
          : '<button class="sm" data-select-wallet="' + a.index + '">Use</button>';
        return '<tr class="' + (a.active ? 'active-row' : '') + '">' +
          '<td class="num">' + a.index + '</td>' +
          '<td class="mono muted">' + escapeHtml(a.version || 'v4r2') + '</td>' +
          '<td class="mono" title="' + escapeHtml(a.friendlyAddress) + '">' +
            escapeHtml(shortAddr(a.friendlyAddress)) +
            ' <button class="ghost sm" data-copy="' + escapeHtml(a.friendlyAddress) + '" data-label="Copied address">Copy</button>' +
          '</td>' +
          '<td class="num"><strong>' + ton + '</strong> TON</td>' +
          '<td><div class="row" style="gap:6px;">' + activeControl +
            '<button class="sm" data-fund-addr="' + escapeHtml(a.rawAddress) + '">+100</button>' +
          '</div></td>' +
          '</tr>';
      }).join('');

      // Deployed Contracts Table
      document.getElementById('contracts-count').textContent = latestContracts.length + ' contracts';
      const cBody = document.getElementById('contracts-body');
      if (latestContracts.length === 0) {
        cBody.innerHTML = '<tr><td colspan="4" class="muted">No contracts deployed yet. Deploy a contract via your app or the Tools tab.</td></tr>';
      } else {
        cBody.innerHTML = latestContracts.map((c) => {
          const ton = formatTon(c.balance, 3);
          return '<tr>' +
            '<td><strong>' + escapeHtml(c.label || 'Contract') + '</strong></td>' +
            '<td class="mono" title="' + escapeHtml(c.friendlyAddress) + '">' +
              escapeHtml(shortAddr(c.friendlyAddress)) +
              ' <button class="ghost sm" data-copy="' + escapeHtml(c.friendlyAddress) + '" data-label="Copied contract address">Copy</button>' +
            '</td>' +
            '<td class="num">' + ton + ' TON</td>' +
            '<td><div class="row" style="gap:6px;">' +
              '<button class="sm" data-inspect-addr="' + escapeHtml(c.friendlyAddress) + '">Inspect</button>' +
              '<button class="ghost sm" data-rename-addr="' + escapeHtml(c.rawAddress) + '" data-rename-label="' + escapeHtml(c.label || '') + '">Rename</button>' +
            '</div></td>' +
            '</tr>';
        }).join('');
        const inspectInput = document.getElementById('inspect-addr');
        if (!inspectInput.value && latestContracts[0]) {
          inspectInput.value = latestContracts[0].friendlyAddress;
          renderQuickGetters(latestContracts[0].getMethods || []);
          if (!document.getElementById('inspect-method').value && latestContracts[0].getMethods && latestContracts[0].getMethods.length > 0) {
            document.getElementById('inspect-method').value = latestContracts[0].getMethods[0];
          }
        }
      }

      document.getElementById('pending-count').textContent = s.pendingRequests.length + ' pending';
      const pEl = document.getElementById('pending-list');
      if (s.pendingRequests.length === 0) {
        pEl.innerHTML = '<div class="muted">No pending TonConnect requests. Connect a dApp and send a transaction to inspect it here.</div>';
      } else {
        pEl.innerHTML = s.pendingRequests.map((r) => {
          const preview = r.emulationPreview
            ? '<div class="muted" style="margin-top:4px;">Emulation: ' +
                (r.emulationPreview.success ? 'OK' : 'FAILED') +
                ' | est. fee ' + escapeHtml(formatTon(r.emulationPreview.totalFeesNanoton, 4)) + ' TON' +
              '</div>' +
              (r.emulationPreview.error
                ? '<div class="status-err mono" style="margin-top:3px; font-size:11.5px; word-break:break-word;">' + escapeHtml(r.emulationPreview.error) + '</div>'
                : '')
            : '';
          const msgsHtml = (Array.isArray(r.messages) && r.messages.length > 0)
            ? '<div class="stack" style="gap:3px; margin-top:6px;">' +
                r.messages.map((m, idx) =>
                  '<div class="row-between mono" style="font-size:11.5px;">' +
                    '<span class="muted">#' + idx + ' ' + escapeHtml(shortAddr(m.address || '')) + '</span>' +
                    '<span class="num">' + escapeHtml(formatTon(m.amount || '0', 4)) + ' TON</span>' +
                  '</div>'
                ).join('') +
              '</div>'
            : '';
          const msgCount = (r.messages && r.messages.length) ? (' (' + r.messages.length + ' msg)') : '';
          return '<div class="list-item">' +
            '<div class="row-between">' +
              '<strong>' + escapeHtml(r.kind) + msgCount + '</strong>' +
              '<span class="mono muted">' + escapeHtml(r.id) + '</span>' +
            '</div>' +
            msgsHtml +
            preview +
            '<div class="row" style="margin-top:10px;">' +
              '<button class="primary sm" data-approve-req="' + escapeHtml(r.id) + '">Approve</button>' +
              '<button class="danger sm" data-reject-req="' + escapeHtml(r.id) + '">Reject</button>' +
            '</div>' +
          '</div>';
        }).join('');
      }

      const proofs = s.signedTonProofs || [];
      document.getElementById('proof-count').textContent = proofs.length + ' signed';
      const prEl = document.getElementById('signed-proofs-list');
      if (proofs.length === 0) {
        prEl.innerHTML = '<div class="muted">No ton_proof signatures yet.</div>';
      } else {
        prEl.innerHTML = proofs.slice(0, 5).map((p) =>
          '<div class="list-item">' +
            '<div class="row-between">' +
              '<strong class="mono">' + escapeHtml(p.domain) + '</strong>' +
              '<span class="mono muted">ts ' + escapeHtml(p.timestamp) + '</span>' +
            '</div>' +
            '<div class="muted mono" style="margin-top:4px; word-break:break-all;">payload: ' + escapeHtml(p.payload) + '</div>' +
            '<div class="muted mono" style="margin-top:2px;">addr: ' + escapeHtml(shortAddr(p.address)) + '</div>' +
          '</div>'
        ).join('');
      }

      document.getElementById('tx-count').textContent = s.traces.length + ' traces';
      const tEl = document.getElementById('traces-list');
      if (s.traces.length === 0) {
        tEl.innerHTML = '<div class="muted">No transactions recorded yet. Send a transaction from your dApp, TonClient, or Tools tab.</div>';
      } else {
        tEl.innerHTML = s.traces.map((tr) => {
          const txs = tr.transactions || [];
          const ok = txs.every((t) => t.success);
          const acts = (tr.actions || []).map((a) => a.simpleDescription).join('; ') || 'Contract execution';
          const isOpen = expandedTraces.has(tr.traceId);
          let detailHtml = '';
          if (isOpen) {
            const diffs = tr.balanceDiffs || [];
            const diffHtml = diffs.length > 0
              ? '<div><div class="sub-heading">Balance Diffs</div>' +
                  diffs.map((d) => {
                    let neg = false;
                    try { neg = BigInt(d.deltaNanoton || 0) < 0n; } catch (_) {}
                    return '<div class="row-between" style="padding:3px 0;">' +
                      '<span class="mono">' + escapeHtml(shortAddr(d.friendlyAddress || d.account)) + '</span>' +
                      '<span class="num ' + (neg ? 'status-err' : 'status-ok') + '">' + escapeHtml(formatDeltaTon(d.deltaNanoton)) + '</span>' +
                    '</div>';
                  }).join('') +
                '</div>'
              : '';
            const rows = txs.map((t, i) => {
              const fees = t.totalFees ? formatTon(t.totalFees, 5) + ' TON' : '0 TON';
              const compCode = t.computeExitCode !== undefined && t.computeExitCode !== null ? String(t.computeExitCode) : '0';
              const compLabel = t.computeExitCodeLabel || t.exitCodeLabel || (t.success ? 'ok' : 'error');
              const exitLabel = t.success
                ? 'OK'
                : ('EXIT ' + compCode + (compLabel ? ' (' + compLabel + ')' : ''));
              const opText = t.opcodeLabel
                ? (t.inMsgOpcode && !String(t.opcodeLabel).includes(t.inMsgOpcode) ? t.opcodeLabel + ' (' + t.inMsgOpcode + ')' : t.opcodeLabel)
                : (t.inMsgOpcode || '');
              const gasUsed = t.gasUsed !== undefined && t.gasUsed !== null ? String(t.gasUsed) : '0';
              const actCode = t.actionResultCode !== undefined && t.actionResultCode !== null ? String(t.actionResultCode) : '0';
              const actLabel = t.actionResultCodeLabel ? ' (' + t.actionResultCodeLabel + ')' : '';
              const storFee = formatTon(t.storageFee || '0', 6);
              const detailLine = 'compute: ' + compCode + ' (' + compLabel + ', ' + gasUsed + ' gas) \u00b7 action: ' + actCode + actLabel + ' \u00b7 storage: ' + storFee + ' TON';
              return '<div style="padding:5px 0; border-bottom:1px solid var(--border);">' +
                '<div class="row-between">' +
                  '<span class="mono">#' + i + ' ' + escapeHtml(shortAddr(t.account || '')) +
                    (opText ? ' <span class="muted">[' + escapeHtml(opText) + ']</span>' : '') +
                  '</span>' +
                  '<span class="' + (t.success ? 'status-ok' : 'status-err') + '">' +
                    escapeHtml(exitLabel) + ' | fee ' + escapeHtml(fees) +
                  '</span>' +
                '</div>' +
                '<div class="muted mono" style="font-size:11.5px; margin-top:2px;">' + escapeHtml(detailLine) + '</div>' +
              '</div>';
            }).join('');
            detailHtml = '<div class="trace-detail">' +
              '<div class="muted">Trace ID: <span class="mono">' + escapeHtml(tr.traceId) + '</span></div>' +
              diffHtml +
              '<div><div class="sub-heading">Message Hops</div>' + rows + '</div>' +
            '</div>';
          }
          return '<div class="trace-item">' +
            '<button class="trace-summary" type="button" data-trace-id="' + escapeHtml(tr.traceId) + '">' +
              '<div class="row-between">' +
                '<span class="mono" style="font-size:12px;">' + escapeHtml(shortAddr(tr.traceId)) + '</span>' +
                '<span class="' + (ok ? 'status-ok' : 'status-err') + '">' + (ok ? 'OK' : 'FAILED') + ' (' + txs.length + ' tx)</span>' +
              '</div>' +
              '<div class="muted">' + escapeHtml(acts) + '</div>' +
            '</button>' +
            detailHtml +
          '</div>';
        }).join('');
      }
    }

    document.addEventListener('click', (e) => {
      const btn = e.target.closest('button');
      if (!btn) return;
      if (btn.hasAttribute('data-copy')) {
        copyText(btn.getAttribute('data-copy') || '', btn.getAttribute('data-label') || 'Copied');
      } else if (btn.hasAttribute('data-select-wallet')) {
        devCall('anvil_selectWallet', { index: Number(btn.getAttribute('data-select-wallet')) }).catch(() => {});
      } else if (btn.hasAttribute('data-fund-addr')) {
        devCall('anvil_fund', { address: btn.getAttribute('data-fund-addr'), amountTon: 100 }).catch(() => {});
      } else if (btn.hasAttribute('data-approve-req')) {
        devCall('anvil_approveRequest', { id: btn.getAttribute('data-approve-req') }).catch(() => {});
      } else if (btn.hasAttribute('data-reject-req')) {
        devCall('anvil_rejectRequest', { id: btn.getAttribute('data-reject-req') }).catch(() => {});
      } else if (btn.hasAttribute('data-trace-id')) {
        toggleTrace(btn.getAttribute('data-trace-id'));
      } else if (btn.hasAttribute('data-inspect-addr')) {
        selectContractForInspect(btn.getAttribute('data-inspect-addr') || '');
      } else if (btn.hasAttribute('data-rename-addr')) {
        renameContract(btn.getAttribute('data-rename-addr') || '', btn.getAttribute('data-rename-label') || '');
      } else if (btn.hasAttribute('data-getter')) {
        document.getElementById('inspect-method').value = btn.getAttribute('data-getter') || '';
        runContractGetter();
      }
    });

    function connectLiveEvents() {
      if (typeof EventSource === 'undefined') return;
      const es = new EventSource('/_dev/events');
      es.addEventListener('connected', () => {
        document.getElementById('live-status').textContent = 'Live SSE';
      });
      es.addEventListener('state', () => {
        refresh();
      });
      es.onerror = () => {
        document.getElementById('live-status').textContent = 'Syncing';
      };
    }

    initStaticContent();
    renderQuickGetters([]);
    refresh();
    connectLiveEvents();
    setInterval(refresh, 10000);
  </script>
</body>
</html>`;
}
