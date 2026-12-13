export const ANVIL_ICON_SVG = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 64 64" width="64" height="64">
  <rect width="64" height="64" rx="14" fill="#0d1117"/>
  <path d="M14 22h36l-8 12H22l-8-12z" fill="#0098ea"/>
  <rect x="24" y="34" width="16" height="10" rx="2" fill="#38bdf8"/>
  <rect x="16" y="44" width="32" height="6" rx="3" fill="#e2e8f0"/>
</svg>`;

export function renderWorkbenchHtml(baseUrl: string): string {
  const safeBase = JSON.stringify(baseUrl);
  return `<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="utf-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1" />
  <title>ton-anvil Workbench</title>
  <style>
    :root {
      --bg: #0b0f14;
      --panel: #131a24;
      --border: #223042;
      --text: #e6edf3;
      --muted: #8b9bb0;
      --accent: #0098ea;
      --ok: #22c55e;
      --err: #ef4444;
      --warn: #f59e0b;
    }
    * { box-sizing: border-box; }
    body {
      margin: 0;
      font-family: ui-monospace, SFMono-Regular, Menlo, Consolas, monospace;
      background: var(--bg);
      color: var(--text);
      font-size: 13px;
      line-height: 1.5;
    }
    header {
      display: flex;
      align-items: center;
      justify-content: space-between;
      padding: 14px 20px;
      border-bottom: 1px solid var(--border);
      background: #0f151d;
    }
    .brand { display: flex; align-items: center; gap: 10px; font-weight: 700; font-size: 15px; }
    .badge {
      padding: 2px 8px;
      border-radius: 999px;
      font-size: 11px;
      border: 1px solid var(--border);
      color: var(--muted);
    }
    .badge.ok { color: var(--ok); border-color: rgba(34, 197, 94, 0.4); }
    .controls { display: flex; flex-wrap: wrap; gap: 8px; align-items: center; }
    button {
      background: #1a2433;
      color: var(--text);
      border: 1px solid var(--border);
      border-radius: 6px;
      padding: 6px 10px;
      cursor: pointer;
      font-family: inherit;
      font-size: 12px;
    }
    button:hover { border-color: var(--accent); }
    button.primary { background: var(--accent); border-color: var(--accent); color: #fff; font-weight: 600; }
    button.danger { background: rgba(239, 68, 68, 0.15); border-color: var(--err); color: #fca5a5; }
    main {
      display: grid;
      grid-template-columns: 1.15fr 1fr;
      gap: 16px;
      padding: 16px 20px;
      max-width: 1480px;
      margin: 0 auto;
    }
    @media (max-width: 980px) { main { grid-template-columns: 1fr; } }
    section {
      background: var(--panel);
      border: 1px solid var(--border);
      border-radius: 10px;
      padding: 14px;
      display: flex;
      flex-direction: column;
      gap: 10px;
    }
    h2 {
      margin: 0;
      font-size: 13px;
      text-transform: uppercase;
      letter-spacing: 0.06em;
      color: var(--muted);
      display: flex;
      justify-content: space-between;
      align-items: center;
    }
    table { width: 100%; border-collapse: collapse; font-size: 12px; }
    th, td { text-align: left; padding: 6px 8px; border-bottom: 1px solid var(--border); }
    th { color: var(--muted); font-weight: 600; }
    .mono { font-family: inherit; word-break: break-all; }
    .muted { color: var(--muted); }
    .ok-text { color: var(--ok); }
    .err-text { color: var(--err); }
    .card {
      border: 1px solid var(--border);
      border-radius: 8px;
      padding: 10px;
      background: #0e141c;
    }
    .row { display: flex; gap: 8px; align-items: center; flex-wrap: wrap; }
    input {
      background: #0b0f14;
      color: var(--text);
      border: 1px solid var(--border);
      border-radius: 6px;
      padding: 6px 8px;
      font-family: inherit;
      font-size: 12px;
      flex: 1;
      min-width: 160px;
    }
    pre {
      margin: 0;
      padding: 10px;
      background: #090d12;
      border-radius: 6px;
      overflow-x: auto;
      font-size: 11px;
      color: #cbd5e1;
    }
  </style>
</head>
<body>
  <header>
    <div class="brand">
      <img src="/icon.svg" width="24" height="24" alt="ton-anvil" />
      <span>ton-anvil</span>
      <span id="meta-badge" class="badge ok">booting</span>
    </div>
    <div class="controls">
      <button onclick="devCall('anvil_increaseTime', { seconds: 3600 })">+1h Time</button>
      <button onclick="devCall('anvil_increaseTime', { seconds: 86400 })">+1d Time</button>
      <button onclick="takeSnapshot()">Snapshot</button>
      <button id="revert-btn" onclick="revertSnapshot()" disabled>Revert</button>
      <button onclick="toggleAutoApprove()" id="auto-btn">Auto-Approve: OFF</button>
      <button class="danger" onclick="devCall('anvil_reset', {})">Reset Chain</button>
    </div>
  </header>

  <main>
    <div style="display:flex;flex-direction:column;gap:16px;">
      <section>
        <h2>
          <span>Seeded Accounts</span>
          <span class="muted" id="clock-label"></span>
        </h2>
        <div class="row">
          <input id="faucet-addr" placeholder="Address to fund (raw or friendly)" />
          <input id="faucet-ton" value="100" style="max-width:90px;" />
          <button class="primary" onclick="fundCustom()">Fund TON</button>
        </div>
        <table>
          <thead>
            <tr><th>#</th><th>Address</th><th>Balance (TON)</th><th>Action</th></tr>
          </thead>
          <tbody id="accounts-body"></tbody>
        </table>
      </section>

      <section>
        <h2>
          <span>Live Traces &amp; Transactions</span>
          <span class="muted" id="tx-count">0 traces</span>
        </h2>
        <div id="traces-list" style="display:flex;flex-direction:column;gap:8px;"></div>
      </section>
    </div>

    <div style="display:flex;flex-direction:column;gap:16px;">
      <section>
        <h2>
          <span>Local TonConnect Approvals</span>
          <span class="muted" id="pending-count">0 pending</span>
        </h2>
        <div class="row">
          <input id="tc-link" placeholder="Paste tc:// universal link to connect virtual wallet" />
          <button class="primary" onclick="connectTcLink()">Connect</button>
        </div>
        <div id="pending-list" style="display:flex;flex-direction:column;gap:8px;"></div>
      </section>

      <section>
        <h2><span>Endpoints &amp; Quick Tools</span></h2>
        <pre id="endpoints-box"></pre>
        <div class="row">
          <button onclick="deployAndMintUsdt()">Deploy &amp; Mint 1000 mUSDT</button>
          <button onclick="deployAndMintNft()">Deploy &amp; Mint Test NFT</button>
          <button onclick="genTmaInit()">Generate TMA initData</button>
        </div>
        <div class="row">
          <button onclick="setFault('bounce')">Fault: Next Bounce</button>
          <button onclick="setFault('out_of_gas')">Fault: Next OOG (-14)</button>
          <button onclick="setFault(null)">Clear Fault</button>
          <span class="muted" id="fault-label">fault: none</span>
        </div>
        <pre id="tool-output" style="display:none;"></pre>
      </section>
    </div>
  </main>

  <script>
    const BASE = ${safeBase};
    let lastSnapshotId = null;
    let currentAuto = false;

    document.getElementById('endpoints-box').textContent =
      'TonAPI v2:     ' + BASE + '/v2/status\n' +
      'Toncenter v2:  ' + BASE + '/api/v2/jsonRPC\n' +
      'Toncenter v3:  ' + BASE + '/api/v3/masterchainInfo\n' +
      'TonConnect:    ' + BASE + '/bridge\n' +
      'Manifest:      ' + BASE + '/tonconnect-manifest.json\n' +
      'JS Bridge:     ' + BASE + '/tonconnect-inject.js';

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
        btn.textContent = 'Revert ' + lastSnapshotId;
      }
    }

    async function revertSnapshot() {
      if (!lastSnapshotId) return;
      await devCall('anvil_revert', { snapshotId: lastSnapshotId });
    }

    async function toggleAutoApprove() {
      await devCall('anvil_setAutoApprove', { enabled: !currentAuto });
    }

    async function fundCustom() {
      const address = document.getElementById('faucet-addr').value.trim();
      const amountTon = document.getElementById('faucet-ton').value.trim() || '100';
      if (!address) return;
      await devCall('anvil_fund', { address, amountTon });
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
      await refresh();
    }

    let activeAccountRaw = null;

    async function deployAndMintUsdt() {
      const master = await devCall('anvil_deployMockJetton', { name: 'Mock USD Tether', symbol: 'mUSDT', decimals: 6 });
      if (master && master.address && activeAccountRaw) {
        const wallet = await devCall('anvil_mintJetton', {
          masterAddress: master.address,
          recipient: activeAccountRaw,
          amount: '1000000000'
        });
        showToolOutput({ master, mintedWallet: wallet });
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
        return;
      }
      showToolOutput(col);
    }

    async function setFault(kind) {
      const out = await devCall('anvil_setNextFault', kind ? { kind } : {});
      showToolOutput(out);
    }

    async function genTmaInit() {
      const out = await devCall('anvil_generateTmaInitData', {});
      showToolOutput(out);
    }

    function showToolOutput(obj) {
      const el = document.getElementById('tool-output');
      el.style.display = 'block';
      el.textContent = JSON.stringify(obj, null, 2);
    }

    function shortAddr(a) {
      return a.length > 20 ? a.slice(0, 10) + '...' + a.slice(-8) : a;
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
      document.getElementById('fault-label').textContent = s.nextFault ? 'fault: ' + s.nextFault.kind : 'fault: none';
      document.getElementById('auto-btn').textContent = 'Auto-Approve: ' + (currentAuto ? 'ON' : 'OFF');
      document.getElementById('meta-badge').textContent = s.mode + ' | ' + s.network + ' | seqno ' + s.seqno;
      document.getElementById('clock-label').textContent = 'now: ' + s.now;

      const tbody = document.getElementById('accounts-body');
      tbody.innerHTML = s.accounts.map((a) => {
        const ton = (Number(a.balance) / 1e9).toFixed(2);
        const activeBtn = a.active
          ? '<span class="badge ok">active</span>'
          : '<button onclick="devCall(\'anvil_selectWallet\', { index: ' + a.index + ' })">Use</button>';
        return '<tr>' +
          '<td>' + a.index + '</td>' +
          '<td class="mono" title="' + a.friendlyAddress + '">' + shortAddr(a.friendlyAddress) + '</td>' +
          '<td>' + ton + '</td>' +
          '<td>' + activeBtn + ' <button onclick="devCall(\'anvil_fund\', { address: \'' + a.rawAddress + '\', amountTon: 100 })">+100</button></td>' +
          '</tr>';
      }).join('');

      document.getElementById('pending-count').textContent = s.pendingRequests.length + ' pending';
      const pEl = document.getElementById('pending-list');
      if (s.pendingRequests.length === 0) {
        pEl.innerHTML = '<div class="muted">No pending TonConnect requests.</div>';
      } else {
        pEl.innerHTML = s.pendingRequests.map((r) => {
          const preview = r.emulationPreview
            ? '<div class="muted">Emulation: ' + (r.emulationPreview.success ? 'OK' : 'FAIL') +
              ' | fees: ' + (Number(r.emulationPreview.totalFeesNanoton) / 1e9).toFixed(4) + ' TON</div>'
            : '';
          return '<div class="card">' +
            '<div><strong>' + r.kind + '</strong> <span class="muted">' + r.id + '</span></div>' +
            preview +
            '<div class="row" style="margin-top:8px;">' +
            '<button class="primary" onclick="devCall(\'anvil_approveRequest\', { id: \'' + r.id + '\' })">Approve</button>' +
            '<button class="danger" onclick="devCall(\'anvil_rejectRequest\', { id: \'' + r.id + '\' })">Reject</button>' +
            '</div></div>';
        }).join('');
      }

      document.getElementById('tx-count').textContent = s.traces.length + ' traces';
      const tEl = document.getElementById('traces-list');
      if (s.traces.length === 0) {
        tEl.innerHTML = '<div class="muted">No transactions yet. Send a transfer via TonClient, TonAPI, or TonConnect.</div>';
      } else {
        tEl.innerHTML = s.traces.map((tr) => {
          const txs = tr.transactions || [];
          const ok = txs.every((t) => t.success);
          const acts = (tr.actions || []).map((a) => a.simpleDescription).join('; ') || 'Contract execution';
          return '<div class="card">' +
            '<div class="row" style="justify-content:space-between;">' +
            '<span class="mono">' + shortAddr(tr.traceId) + '</span>' +
            '<span class="' + (ok ? 'ok-text' : 'err-text') + '">' + (ok ? 'OK' : 'FAILED') + ' (' + txs.length + ' txs)</span>' +
            '</div>' +
            '<div class="muted" style="margin-top:4px;">' + acts + '</div>' +
            '</div>';
        }).join('');
      }
    }

    refresh();
    setInterval(refresh, 2000);
  </script>
</body>
</html>`;
}
