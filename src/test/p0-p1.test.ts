import assert from 'node:assert/strict';
import { createHmac } from 'node:crypto';
import { describe, it } from 'node:test';
import vm from 'node:vm';
import { toNano } from '@ton/core';
import { startTonAnvil } from '../testing/index.js';
import { attachTonAnvilToPage } from '../testing/playwright.js';

function verifyTelegramInitData(initData: string, botToken: string): boolean {
  const params = new URLSearchParams(initData);
  const hash = params.get('hash');
  if (!hash) return false;
  const pairs: Array<[string, string]> = [];
  for (const [k, v] of params.entries()) {
    if (k !== 'hash') pairs.push([k, v]);
  }
  pairs.sort((a, b) => a[0].localeCompare(b[0]));
  const checkString = pairs.map(([k, v]) => `${k}=${v}`).join('\n');
  const secretKey = createHmac('sha256', 'WebAppData').update(botToken).digest();
  const expected = createHmac('sha256', secretKey).update(checkString).digest('hex');
  return expected === hash;
}

describe('P0/P1: Fault injection, browser bridge VM E2E, and Workbench UI', () => {
  it('injects one-shot bounce, out_of_gas, and delay_ms faults via Dev RPC and reverts state', async () => {
    const anvil = await startTonAnvil({ accounts: 3 });
    try {
      const bob = anvil.wallets[1];
      const beforeBob = await anvil.server.engine.getAccount(bob.address);

      // 1. Out-of-gas fault (-14) should fail the trace and preserve Bob's balance.
      const setOog = await fetch(`${anvil.url}/rpc`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          id: '1',
          jsonrpc: '2.0',
          method: 'anvil_setNextFault',
          params: { kind: 'out_of_gas' },
        }),
      });
      assert.equal(setOog.status, 200);

      const oogOutcome = await anvil.server.engine.sendFromWallet(0, [
        { to: bob.address, value: toNano('5') },
      ]);
      const lastTx = oogOutcome.trace.transactions[oogOutcome.trace.transactions.length - 1];
      assert.equal(lastTx.success, false);
      assert.equal(lastTx.aborted, true);
      assert.equal(lastTx.computeExitCode, -14);

      const afterOogBob = await anvil.server.engine.getAccount(bob.address);
      assert.equal(afterOogBob.balance, beforeBob.balance);

      // One-shot rule was consumed; next normal transfer succeeds.
      assert.equal(anvil.server.engine.getNextFault(), null);
      const okOutcome = await anvil.server.engine.sendFromWallet(0, [
        { to: bob.address, value: toNano('2') },
      ]);
      assert.equal(
        okOutcome.trace.transactions.every((t) => t.success),
        true,
      );
      const afterOkBob = await anvil.server.engine.getAccount(bob.address);
      assert.ok(afterOkBob.balance > beforeBob.balance);

      // 2. Bounce fault sets bounced=true on target transaction and preserves balance.
      anvil.setNextFault({ kind: 'bounce' });
      const bounceOutcome = await anvil.server.engine.sendFromWallet(0, [
        { to: bob.address, value: toNano('3') },
      ]);
      const bouncedTx = bounceOutcome.trace.transactions[bounceOutcome.trace.transactions.length - 1];
      assert.equal(bouncedTx.success, false);
      assert.equal(bouncedTx.inMsg?.bounced, true);
      const afterBounceBob = await anvil.server.engine.getAccount(bob.address);
      assert.equal(afterBounceBob.balance, afterOkBob.balance);

      // 3. delay_ms fault delays execution without failing the transaction.
      anvil.setNextFault({ kind: 'delay_ms', delayMs: 80 });
      const t0 = Date.now();
      const delayed = await anvil.server.engine.sendFromWallet(0, [
        { to: bob.address, value: toNano('1') },
      ]);
      const elapsed = Date.now() - t0;
      assert.ok(elapsed >= 60, `Expected delay >= 60ms, got ${elapsed}ms`);
      assert.equal(
        delayed.trace.transactions.every((t) => t.success),
        true,
      );
    } finally {
      await anvil.stop();
    }
  });

  it('executes injected TonConnect JS bridge and Telegram WebApp initData inside a browser VM context', async () => {
    const anvil = await startTonAnvil({ accounts: 3, autoApprove: true });
    try {
      const botToken = '999999:ANVIL_E2E_BOT_TOKEN';
      const scripts: string[] = [];
      await attachTonAnvilToPage(
        {
          async addInitScript(script) {
            if (typeof script === 'string') scripts.push(script);
          },
        },
        anvil,
        {
          walletIndex: 0,
          tma: { botToken, userId: 777, firstName: 'Alice', username: 'alice_ton' },
        },
      );

      // Also confirm GET /tonconnect-inject.js serves valid JS matching the bridge.
      const jsRes = await fetch(`${anvil.url}/tonconnect-inject.js`);
      assert.equal(jsRes.status, 200);
      const servedJs = await jsRes.text();
      assert.ok(servedJs.includes('tonAnvilWallet'));

      const win: Record<string, unknown> = {};
      const sandbox = { window: win, fetch };
      for (const s of scripts) {
        vm.runInNewContext(s, sandbox);
      }

      // Verify Telegram.WebApp.initData HMAC signature.
      const tg = win.Telegram as { WebApp: { initData: string; initDataUnsafe: { user: { id: number } } } };
      assert.ok(tg?.WebApp?.initData);
      assert.equal(tg.WebApp.initDataUnsafe.user.id, 777);
      assert.equal(verifyTelegramInitData(tg.WebApp.initData, botToken), true);
      assert.equal(verifyTelegramInitData(tg.WebApp.initData, 'wrong:token'), false);

      // Exercise window.tonAnvilWallet.tonconnect connect + sendTransaction.
      const tonAnvilWallet = win.tonAnvilWallet as {
        tonconnect: {
          connect(v: number, req: unknown): Promise<{ event: string; payload: { items: Array<{ name: string; address?: string }> } }>;
          send(req: unknown): Promise<{ result?: string; error?: unknown }>;
        };
      };
      const connectEv = await tonAnvilWallet.tonconnect.connect(2, {
        items: [{ name: 'ton_addr' }, { name: 'ton_proof', payload: 'login-challenge-42' }],
      });
      assert.equal(connectEv.event, 'connect');
      const addrItem = connectEv.payload.items.find((i) => i.name === 'ton_addr');
      assert.equal(addrItem?.address, anvil.wallets[0].rawAddress);

      const bob = anvil.wallets[1];
      const bobBefore = await anvil.server.engine.getAccount(bob.address);
      const sendRes = await tonAnvilWallet.tonconnect.send({
        id: 'tx-1',
        method: 'sendTransaction',
        params: [
          JSON.stringify({
            valid_until: anvil.server.engine.getNow() + 300,
            messages: [{ address: bob.friendlyAddress, amount: toNano('4').toString() }],
          }),
        ],
      });
      assert.ok(sendRes.result, 'Expected signed BoC result from injected JS bridge');
      const bobAfter = await anvil.server.engine.getAccount(bob.address);
      assert.ok(bobAfter.balance > bobBefore.balance);
    } finally {
      await anvil.stop();
    }
  });

  it('exposes upgraded Workbench UI controls and state summary fields', async () => {
    const anvil = await startTonAnvil({ accounts: 2 });
    try {
      const htmlRes = await fetch(`${anvil.url}/`);
      assert.equal(htmlRes.status, 200);
      const html = await htmlRes.text();
      assert.ok(html.includes('Deploy &amp; Mint 1000 mUSDT'));
      assert.ok(html.includes('Deploy &amp; Mint Test NFT'));
      assert.ok(html.includes('Fault: Next Bounce'));
      assert.ok(html.includes('toggleTheme()'));
      assert.ok(html.includes('runContractGetter()'));
      assert.ok(html.includes('setBlockTime(3000)'));
      for (const m of html.matchAll(/<script>([\s\S]*?)<\/script>/g)) {
        new Function(m[1]);
      }

      // Verify block-time latency control, deployed contract tracking, getter runner, and trace balance diffs.
      const btRes = await fetch(`${anvil.url}/rpc`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ id: 'bt', jsonrpc: '2.0', method: 'anvil_setBlockTime', params: { ms: 60 } }),
      });
      const btJson = (await btRes.json()) as { result: { blockTimeMs: number } };
      assert.equal(btJson.result.blockTimeMs, 60);

      const t0 = Date.now();
      await anvil.server.engine.sendFromWallet(0, [
        { to: anvil.wallets[1].address, value: toNano('2') },
      ]);
      assert.ok(Date.now() - t0 >= 45, 'Expected block-time delay to slow transaction execution');

      const col = await anvil.server.engine.deployMockNftCollection({ name: 'Inspector Test' });
      const getterRes = await fetch(`${anvil.url}/rpc`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          id: 'g',
          jsonrpc: '2.0',
          method: 'anvil_runGetMethod',
          params: { address: col.address, method: 'get_collection_data', args: [] },
        }),
      });
      const getterJson = (await getterRes.json()) as { result: { success: boolean; stack: unknown[] } };
      assert.equal(getterJson.result.success, true);
      assert.ok(getterJson.result.stack.length >= 2);

      const summaryRes = await fetch(`${anvil.url}/rpc`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ id: 's', jsonrpc: '2.0', method: 'anvil_stateSummary', params: {} }),
      });
      const summary = (await summaryRes.json()) as {
        result: {
          nextFault: unknown;
          blockTimeMs: number;
          accounts: unknown[];
          contracts: Array<{ rawAddress: string }>;
          traces: Array<{ balanceDiffs?: Array<{ deltaNanoton: string }> }>;
        };
      };
      assert.equal(summary.result.nextFault, null);
      assert.equal(summary.result.blockTimeMs, 60);
      assert.equal(summary.result.accounts.length, 2);
      assert.ok(summary.result.contracts.some((c) => c.rawAddress === col.address));
      assert.ok((summary.result.traces[0]?.balanceDiffs?.length ?? 0) >= 2);
    } finally {
      await anvil.stop();
    }
  });
});
