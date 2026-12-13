import assert from 'node:assert/strict';
import { createHmac } from 'node:crypto';
import { existsSync, readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { describe, it } from 'node:test';
import { fileURLToPath } from 'node:url';
import vm from 'node:vm';
import { Address, beginCell, toNano } from '@ton/core';
import { TonApiClient } from '@ton-api/client';
import { startTonAnvil } from '../../../dist/testing/index.js';
import { attachTonAnvilToPage } from '../../../dist/testing/playwright.js';

const exampleDir = join(dirname(fileURLToPath(import.meta.url)), '..');

function verifyTelegramInitData(initData, botToken) {
  const params = new URLSearchParams(initData);
  const hash = params.get('hash');
  if (!hash) return false;
  const pairs = [];
  for (const [k, v] of params.entries()) {
    if (k !== 'hash') pairs.push([k, v]);
  }
  pairs.sort((a, b) => a[0].localeCompare(b[0]));
  const checkString = pairs.map(([k, v]) => `${k}=${v}`).join('\n');
  const secretKey = createHmac('sha256', 'WebAppData').update(botToken).digest();
  const expected = createHmac('sha256', secretKey).update(checkString).digest('hex');
  return expected === hash;
}

describe('Mini App E2E Example against ton-anvil', () => {
  it('builds the Vite + React + @tonconnect/ui-react bundle cleanly', () => {
    const distIndex = join(exampleDir, 'dist', 'index.html');
    assert.equal(existsSync(distIndex), true, 'Expected dist/index.html from vite build');
    const html = readFileSync(distIndex, 'utf8');
    assert.ok(html.includes('TON Mini App E2E Demo'));
  });

  it('connects virtual wallet, verifies TMA initData, transfers TON and TEP-74 USDT, and handles rejections', async () => {
    const anvil = await startTonAnvil({ walletVersion: 'v5r1', autoApprove: true, accounts: 3 });
    try {
      const alice = anvil.wallets[0];
      const bob = anvil.wallets[1];

      // Seed real TEP-74 USDT on the local TVM.
      const usdt = await anvil.deployMockJetton({ name: 'Mock Tether', symbol: 'mUSDT', decimals: 6 });
      const aliceUsdtWallet = await usdt.mint(alice.address, 500_000_000n);

      // Attach injected TonConnect JS bridge and Telegram WebApp initData.
      const botToken = '123456:MINI_APP_TEST_TOKEN';
      const initScripts = [];
      await attachTonAnvilToPage(
        {
          async addInitScript(script) {
            if (typeof script === 'string') initScripts.push(script);
          },
        },
        anvil,
        {
          walletIndex: 0,
          tma: { botToken, userId: 4242, firstName: 'Builder', username: 'ton_builder' },
        },
      );

      const win = {};
      for (const script of initScripts) {
        vm.runInNewContext(script, { window: win, fetch });
      }
      assert.equal(verifyTelegramInitData(win.Telegram.WebApp.initData, botToken), true);

      // Connect through window.tonAnvilWallet.tonconnect (same path used by @tonconnect/ui-react).
      const conn = await win.tonAnvilWallet.tonconnect.connect(2, {
        items: [{ name: 'ton_addr' }, { name: 'ton_proof', payload: 'mini-app-session-1' }],
      });
      assert.equal(conn.event, 'connect');
      assert.equal(conn.payload.items.find((i) => i.name === 'ton_addr')?.address, alice.rawAddress);

      const aliceAddr = Address.parse(alice.rawAddress);
      const bobAddr = Address.parse(bob.rawAddress);

      // Send a real TEP-74 USDT transfer via TonConnect bridge.
      const jettonTransfer = beginCell()
        .storeUint(0x0f8a7ea5, 32)
        .storeUint(1, 64)
        .storeCoins(125_000_000n)
        .storeAddress(bobAddr)
        .storeAddress(aliceAddr)
        .storeBit(false)
        .storeCoins(toNano('0.02'))
        .storeBit(false)
        .endCell();

      const txRes = await win.tonAnvilWallet.tonconnect.send({
        id: 'send-usdt-1',
        method: 'sendTransaction',
        params: [
          JSON.stringify({
            valid_until: anvil.server.engine.getNow() + 300,
            messages: [
              {
                address: Address.parse(aliceUsdtWallet).toString({ testOnly: true, bounceable: true }),
                amount: toNano('0.15').toString(),
                payload: jettonTransfer.toBoc().toString('base64'),
              },
            ],
          }),
        ],
      });
      assert.ok(txRes.result, 'Expected confirmed transaction BoC');

      // Verify post-transfer balances via @ton-api/client (exact SDK used by App.jsx).
      const api = new TonApiClient({ baseUrl: anvil.tonapiUrl });
      const bobJettons = await api.accounts.getAccountJettonsBalances(bobAddr);
      assert.equal(bobJettons.balances.length, 1);
      assert.equal(bobJettons.balances[0].balance, 125_000_000n);
      assert.equal(bobJettons.balances[0].jetton.symbol, 'mUSDT');

      // Verify rejection UX when user declines next transaction.
      anvil.rejectNext('User declined in wallet');
      const rejected = await win.tonAnvilWallet.tonconnect.send({
        id: 'send-rejected',
        method: 'sendTransaction',
        params: [
          JSON.stringify({
            valid_until: anvil.server.engine.getNow() + 300,
            messages: [{ address: bob.friendlyAddress, amount: toNano('1').toString() }],
          }),
        ],
      });
      assert.ok(rejected.error, 'Expected TonConnect error on rejected transaction');
    } finally {
      await anvil.stop();
    }
  });
});
