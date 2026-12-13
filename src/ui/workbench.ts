export const ANVIL_ICON_SVG = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 64 64" width="64" height="64">
  <rect width="64" height="64" rx="12" fill="#111318"/>
  <path d="M14 21h36l-7 11H21l-7-11z" fill="#0088ee"/>
  <rect x="24" y="34" width="16" height="8" rx="1.5" fill="#d4dae3"/>
  <rect x="16" y="44" width="32" height="5" rx="1.5" fill="#ffffff"/>
</svg>`;

export function renderWorkbenchHtml(baseUrl: string): string {
  const safeBase = JSON.stringify(baseUrl);
  return `<!DOCTYPE html>
<html lang="en" data-theme="light">
<head>
  <meta charset="utf-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1" />
  <title>ton-anvil Workbench</title>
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
      --bg: #f6f7f9;
      --surface: #ffffff;
      --surface-alt: #f9fafb;
      --surface-hover: #f1f3f6;
      --border: #e2e5ea;
      --border-strong: #cdd2da;
      --text: #111318;
      --text-secondary: #4e5664;
      --text-muted: #6c7482;
      --accent: #0077cc;
      --accent-hover: #0062ab;
      --accent-subtle: #edf5fc;
      --accent-text: #ffffff;
      --danger: #c62828;
      --danger-hover: #a81f1f;
      --danger-subtle: #fdf2f2;
      --danger-border: #f3c4c4;
      --ok: #157a43;
      --code-bg: #f3f5f8;
      --code-text: #1c222d;
      --shadow-sm: 0 1px 2px rgba(16, 24, 40, 0.04);
    }

    [data-theme="dark"] {
      --bg: #111316;
      --surface: #181b20;
      --surface-alt: #14171c;
      --surface-hover: #21252c;
      --border: #282d36;
      --border-strong: #373d49;
      --text: #eef0f4;
      --text-secondary: #b0b7c3;
      --text-muted: #7d8594;
      --accent: #2f96f0;
      --accent-hover: #4ba6f5;
      --accent-subtle: #162433;
      --accent-text: #ffffff;
      --danger: #ef6464;
      --danger-hover: #f27c7c;
      --danger-subtle: #2b1819;
      --danger-border: #5a272a;
      --ok: #38b873;
      --code-bg: #121519;
      --code-text: #d6dce6;
      --shadow-sm: 0 1px 2px rgba(0, 0, 0, 0.28);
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

    /* Top app bar */
    .topbar {
      position: sticky;
      top: 0;
      z-index: 20;
      background: var(--surface);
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
      gap: 16px;
      min-width: 0;
    }

    .brand {
      display: flex;
      align-items: center;
      gap: 9px;
      font-weight: 600;
      font-size: 15px;
      letter-spacing: -0.02em;
      color: var(--text);
      white-space: nowrap;
    }

    .brand img {
      width: 22px;
      height: 22px;
      border-radius: 5px;
      display: block;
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
      gap: 8px;
    }

    /* Navigation tabs */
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
      gap: 2px;
    }

    .tab-btn {
      appearance: none;
      background: transparent;
      border: 0;
      border-bottom: 2px solid transparent;
      border-radius: 0;
      padding: 11px 14px;
      font-size: 13px;
      font-weight: 500;
      color: var(--text-secondary);
      cursor: pointer;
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

    .chain-controls {
      display: flex;
      align-items: center;
      gap: 6px;
      padding: 6px 0;
      flex-wrap: wrap;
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
      transition: background 0.12s ease, border-color 0.12s ease, color 0.12s ease;
    }

    button:hover:not(:disabled) {
      background: var(--surface-hover);
      border-color: var(--border-strong);
    }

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

    input {
      background: var(--surface);
      color: var(--text);
      border: 1px solid var(--border);
      border-radius: 6px;
      padding: 6px 10px;
      font-family: inherit;
      font-size: 13px;
      outline: none;
      transition: border-color 0.12s ease;
    }

    input:focus {
      border-color: var(--accent);
    }

    input::placeholder {
      color: var(--text-muted);
    }

    /* Main container */
    .container {
      max-width: 1280px;
      margin: 0 auto;
      padding: 20px 24px 48px;
    }

    .tab-panel { display: none; }
    .tab-panel.active { display: block; }

    .grid-2 {
      display: grid;
      grid-template-columns: 1.2fr 1fr;
      gap: 20px;
      align-items: start;
    }

    @media (max-width: 960px) {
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
    }

    .panel-head {
      padding: 13px 16px;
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
    .table-wrap { overflow-x: auto; }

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
      font-size: 11.5px;
      font-weight: 600;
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

    /* Clean switch control */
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

    /* Trace and pending request items */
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
    }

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

    .trace-summary:hover {
      background: var(--surface-alt);
    }

    .trace-detail {
      border-top: 1px solid var(--border);
      padding: 10px 13px;
      background: var(--surface-alt);
      font-size: 12px;
    }

    .status-ok { color: var(--ok); font-weight: 600; font-size: 12px; }
    .status-err { color: var(--danger); font-weight: 600; font-size: 12px; }

    .muted { color: var(--text-muted); font-size: 12.5px; }
    .secondary { color: var(--text-secondary); font-size: 13px; }

    /* Code blocks and steps */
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
    }

    .step-num {
      font-size: 11.5px;
      font-weight: 600;
      color: var(--accent);
      text-transform: uppercase;
      letter-spacing: 0.04em;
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
      grid-template-columns: 150px 1fr auto;
      gap: 10px;
      align-items: center;
      padding: 8px 0;
      border-bottom: 1px solid var(--border);
    }

    .endpoint-row:last-child { border-bottom: 0; }
    .endpoint-label { font-size: 12.5px; font-weight: 500; color: var(--text-secondary); }
    .endpoint-url { font-size: 12px; color: var(--text); word-break: break-all; }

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

    .toast.show {
      opacity: 1;
      transform: translateY(0);
    }
  </style>
</head>
<body>
  <header class="topbar">
    <div class="topbar-inner">
      <div class="brand-group">
        <div class="brand">
          <img src="/icon.svg" alt="ton-anvil" />
          <span>ton-anvil</span>
        </div>
        <span class="divider-v"></span>
        <span id="meta-line" class="chain-meta num">Connecting to local TVM...</span>
      </div>
      <div class="topbar-actions">
        <span id="clock-label" class="chain-meta mono"></span>
        <button id="theme-btn" type="button" onclick="toggleTheme()" aria-label="Toggle color theme">Theme</button>
      </div>
    </div>
  </header>

  <nav class="subbar">
    <div class="subbar-inner">
      <div class="tabs" role="tablist">
        <button class="tab-btn active" role="tab" data-tab="overview" onclick="switchTab('overview')">Overview</button>
        <button class="tab-btn" role="tab" data-tab="connect" onclick="switchTab('connect')">Connect Your App</button>
        <button class="tab-btn" role="tab" data-tab="tools" onclick="switchTab('tools')">Tokens &amp; Tools</button>
      </div>
      <div class="chain-controls">
        <button class="sm" onclick="devCall('anvil_increaseTime', { seconds: 3600 })">+1h</button>
        <button class="sm" onclick="devCall('anvil_increaseTime', { seconds: 86400 })">+1d</button>
        <button class="sm" onclick="takeSnapshot()">Snapshot</button>
        <button class="sm" id="revert-btn" onclick="revertSnapshot()" disabled>Revert</button>
        <button class="sm danger" onclick="devCall('anvil_reset', {})">Reset Chain</button>
      </div>
    </div>
  </nav>

  <main class="container">
    <!-- TAB 1: OVERVIEW -->
    <div id="tab-overview" class="tab-panel active">
      <div class="grid-2">
        <div class="stack">
          <section class="panel">
            <div class="panel-head">
              <h2 class="panel-title">Local Seeded Wallets</h2>
              <span class="panel-meta" id="active-wallet-meta">Select wallet used by TonConnect</span>
            </div>
            <div class="table-wrap">
              <table>
                <thead>
                  <tr>
                    <th>#</th>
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
              <h2 class="panel-title">Quick Status</h2>
              <button class="ghost sm" onclick="switchTab('connect')">Setup guide</button>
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

    <!-- TAB 2: CONNECT YOUR APP -->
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
            <p>Point TonAPI or Toncenter clients to this local URL. Transactions execute immediately on the in-memory TVM and show up under Overview.</p>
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

    <!-- TAB 3: TOKENS & TOOLS -->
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
              <button onclick="genTmaInit()">Generate TMA initData</button>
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
            <button class="ghost sm" id="copy-output-btn" style="display:none;" onclick="copyById('tool-output', 'Copied JSON output')">Copy JSON</button>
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
    let activeAccountRaw = null;
    let expandedTraces = new Set();
    let toastTimer = null;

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
        ['TonConnect Wallets', BASE + '/wallets-list.json'],
        ['TonConnect Bridge', BASE + '/bridge'],
        ['TonConnect Manifest', BASE + '/tonconnect-manifest.json'],
        ['Injected JS Bridge', BASE + '/tonconnect-inject.js'],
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

    async function devCall(method, params) {
      const res = await fetch('/rpc', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ id: 'ui', jsonrpc: '2.0', method, params })
      });
      const data = await res.json();
      await refresh();
      return data.result;
    }

    async function takeSnapshot() {
      const out = await devCall('anvil_snapshot', {});
      if (out && out.snapshotId) {
        lastSnapshotId = out.snapshotId;
        const btn = document.getElementById('revert-btn');
        btn.disabled = false;
        btn.textContent = 'Revert (' + lastSnapshotId + ')';
        showToast('Saved snapshot ' + lastSnapshotId);
      }
    }

    async function revertSnapshot() {
      if (!lastSnapshotId) return;
      await devCall('anvil_revert', { snapshotId: lastSnapshotId });
      showToast('Reverted to ' + lastSnapshotId);
    }

    async function toggleAutoApprove() {
      await devCall('anvil_setAutoApprove', { enabled: !currentAuto });
      showToast(!currentAuto ? 'Auto-Approve enabled' : 'Auto-Approve disabled');
    }

    async function fundCustom() {
      const address = document.getElementById('faucet-addr').value.trim();
      const amountTon = document.getElementById('faucet-ton').value.trim() || '100';
      if (!address) return;
      await devCall('anvil_fund', { address, amountTon });
      showToast('Funded ' + amountTon + ' TON');
    }

    async function connectTcLink() {
      const universalLink = document.getElementById('tc-link').value.trim();
      if (!universalLink) return;
      const res = await fetch('/tonconnect/connect', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ universalLink })
      });
      const out = await res.json();
      showToolOutput(out);
      document.getElementById('tc-link').value = '';
      showToast('Paired external app');
      await refresh();
    }

    async function deployAndMintUsdt() {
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
    }

    async function deployAndMintNft() {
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
    }

    async function setFault(kind) {
      const out = await devCall('anvil_setNextFault', kind ? { kind } : {});
      showToolOutput(out);
      showToast(kind ? 'Fault armed: ' + kind : 'Fault cleared');
    }

    async function genTmaInit() {
      const out = await devCall('anvil_generateTmaInitData', {});
      showToolOutput(out);
      showToast('Generated signed TMA initData');
    }

    function showToolOutput(obj) {
      document.getElementById('tool-empty').style.display = 'none';
      document.getElementById('copy-output-btn').style.display = 'inline-flex';
      const el = document.getElementById('tool-output');
      el.style.display = 'block';
      el.textContent = JSON.stringify(obj, null, 2);
    }

    function shortAddr(a) {
      if (!a) return '';
      return a.length > 22 ? a.slice(0, 10) + '...' + a.slice(-8) : a;
    }

    function escapeHtml(s) {
      return String(s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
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
      const res = await fetch('/rpc', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ id: 'ui', jsonrpc: '2.0', method: 'anvil_stateSummary', params: {} })
      });
      const payload = await res.json();
      const s = payload.result;
      if (!s) return;

      currentAuto = !!s.autoApprove;
      const activeAcc = (s.accounts || []).find((a) => a.active) || (s.accounts || [])[0];
      activeAccountRaw = activeAcc ? activeAcc.rawAddress : null;

      const faultKind = s.nextFault ? s.nextFault.kind : null;
      document.getElementById('fault-label').textContent = faultKind || 'none';
      document.getElementById('fault-none-btn').classList.toggle('active-choice', !faultKind);
      document.getElementById('fault-bounce-btn').classList.toggle('active-choice', faultKind === 'bounce');
      document.getElementById('fault-oog-btn').classList.toggle('active-choice', faultKind === 'out_of_gas');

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
        const ton = (Number(a.balance) / 1e9).toFixed(2);
        const activeControl = a.active
          ? '<span class="active-label">Active</span>'
          : '<button class="sm" data-select-wallet="' + a.index + '">Use</button>';
        return '<tr class="' + (a.active ? 'active-row' : '') + '">' +
          '<td class="num">' + a.index + '</td>' +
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

      document.getElementById('pending-count').textContent = s.pendingRequests.length + ' pending';
      const pEl = document.getElementById('pending-list');
      if (s.pendingRequests.length === 0) {
        pEl.innerHTML = '<div class="muted">No pending TonConnect requests. Connect a dApp and send a transaction to inspect it here.</div>';
      } else {
        pEl.innerHTML = s.pendingRequests.map((r) => {
          const preview = r.emulationPreview
            ? '<div class="muted" style="margin-top:4px;">Emulation: ' +
                (r.emulationPreview.success ? 'OK' : 'FAILED') +
                ' | est. fee ' + (Number(r.emulationPreview.totalFeesNanoton) / 1e9).toFixed(4) + ' TON' +
              '</div>'
            : '';
          const msgCount = (r.messages && r.messages.length) ? (' (' + r.messages.length + ' msg)') : '';
          return '<div class="list-item">' +
            '<div class="row-between">' +
              '<strong>' + escapeHtml(r.kind) + msgCount + '</strong>' +
              '<span class="mono muted">' + escapeHtml(r.id) + '</span>' +
            '</div>' +
            preview +
            '<div class="row" style="margin-top:10px;">' +
              '<button class="primary sm" data-approve-req="' + escapeHtml(r.id) + '">Approve</button>' +
              '<button class="danger sm" data-reject-req="' + escapeHtml(r.id) + '">Reject</button>' +
            '</div>' +
          '</div>';
        }).join('');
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
            const rows = txs.map((t, i) => {
              const fees = t.totalFees ? (Number(t.totalFees) / 1e9).toFixed(5) + ' TON' : '0';
              return '<div style="padding:6px 0; border-bottom:1px solid var(--border);">' +
                '<div class="row-between">' +
                  '<span class="mono">#' + i + ' ' + escapeHtml(shortAddr(t.account || '')) + '</span>' +
                  '<span class="' + (t.success ? 'status-ok' : 'status-err') + '">' +
                    (t.success ? 'OK' : 'EXIT ' + (t.exitCode ?? '?')) + ' | fee ' + fees +
                  '</span>' +
                '</div>' +
              '</div>';
            }).join('');
            detailHtml = '<div class="trace-detail">' +
              '<div class="muted" style="margin-bottom:6px;">Trace ID: <span class="mono">' + escapeHtml(tr.traceId) + '</span></div>' +
              rows +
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
        devCall('anvil_selectWallet', { index: Number(btn.getAttribute('data-select-wallet')) });
      } else if (btn.hasAttribute('data-fund-addr')) {
        devCall('anvil_fund', { address: btn.getAttribute('data-fund-addr'), amountTon: 100 });
      } else if (btn.hasAttribute('data-approve-req')) {
        devCall('anvil_approveRequest', { id: btn.getAttribute('data-approve-req') });
      } else if (btn.hasAttribute('data-reject-req')) {
        devCall('anvil_rejectRequest', { id: btn.getAttribute('data-reject-req') });
      } else if (btn.hasAttribute('data-trace-id')) {
        toggleTrace(btn.getAttribute('data-trace-id'));
      }
    });

    initStaticContent();
    refresh();
    setInterval(refresh, 2000);
  </script>
</body>
</html>`;
}
