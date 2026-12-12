import { describe, it, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import { Address, beginCell, toNano } from '@ton/core';
import { TonApiClient } from '@ton-api/client';
import { buildSignedExternalTransfer } from '../engine/wallets.js';
import { startTonAnvil, type TonAnvilTestHarness } from '../testing/index.js';

describe('TonAPI v2 compatibility with @ton-api/client, SSE, and Dev RPC', () => {
  let anvil: TonAnvilTestHarness | null = null;

  afterEach(async () => {
    if (anvil) {
      await anvil.stop();
      anvil = null;
    }
  });

  it('serves real @ton-api/client calls for accounts, methods, emulation, jettons, and NFTs', async () => {
    anvil = await startTonAnvil({ accounts: 3, balanceTon: 250 });
    const api = new TonApiClient({ baseUrl: anvil.tonapiUrl });
    const w0 = anvil.wallets[0];
    const w1 = anvil.wallets[1];

    const status = await api.utilities.status();
    assert.equal(status.restOnline, true);

    const acc = await api.accounts.getAccount(w0.address);
    assert.equal(acc.balance, toNano('250'));
    assert.equal(acc.status, 'active');
    assert.equal(acc.isWallet, true);

    const rawAcc = await api.blockchain.getBlockchainRawAccount(w0.address);
    assert.equal(rawAcc.balance, toNano('250'));

    const seqnoRes = await api.blockchain.execGetMethodForBlockchainAccount(w0.address, 'seqno');
    assert.equal(seqnoRes.success, true);
    assert.equal(seqnoRes.exitCode, 0);

    const extCell = buildSignedExternalTransfer({
      wallet: w0,
      globalId: anvil.server.engine.globalId,
      seqno: 0,
      messages: [
        {
          to: w1.address,
          value: toNano('5'),
          body: beginCell().storeUint(0, 32).storeStringTail('tonapi-transfer').endCell(),
        },
      ],
      timeout: anvil.server.engine.getNow() + 300,
    });

    // Emulate first without mutating state.
    const emulated = await api.emulation.emulateMessageToEvent({
      boc: extCell,
    });
    assert.ok(emulated.actions.length >= 1);
    const bal1AfterEmu = await api.accounts.getAccount(w1.address);
    assert.equal(bal1AfterEmu.balance, toNano('250'));

    // Broadcast real transaction via TonAPI.
    await api.blockchain.sendBlockchainMessage({ boc: extCell });

    const bal1AfterTx = await api.accounts.getAccount(w1.address);
    assert.ok(bal1AfterTx.balance > toNano('254'));

    const events = await api.accounts.getAccountEvents(w1.address, { limit: 10 });
    assert.ok(events.events.length >= 1);
    const transferAction = events.events[0].actions.find((a) => a.type === 'TonTransfer');
    assert.ok(transferAction, 'expected classified TonTransfer action');

    const trace = await api.traces.getTrace(events.events[0].eventId);
    assert.equal(trace.transaction.success, true);

    // Deploy mock Jetton and mint tokens.
    const usdt = await anvil.deployMockJetton({ name: 'Mock Tether', symbol: 'mUSDT', decimals: 6 });
    await usdt.mint(w1.address, 42_500_000n);

    const jettonBalances = await api.accounts.getAccountJettonsBalances(w1.address);
    assert.equal(jettonBalances.balances.length, 1);
    assert.equal(jettonBalances.balances[0].balance, 42_500_000n);
    assert.equal(jettonBalances.balances[0].jetton.symbol, 'mUSDT');

    const jettonInfo = await api.jettons.getJettonInfo(Address.parse(usdt.address));
    assert.equal(jettonInfo.totalSupply, 42_500_000n);

    // Deploy mock NFT collection and mint an NFT.
    const col = await anvil.deployMockNftCollection({ name: 'Anvil Passes', description: 'Dev NFTs' });
    const itemAddr = await col.mint(w1.address, 'Pass #0');

    const nfts = await api.accounts.getAccountNftItems(w1.address);
    assert.equal(nfts.nftItems.length, 1);
    assert.equal(nfts.nftItems[0].address.toRawString(), itemAddr);

    const colInfo = await api.nft.getNftCollection(Address.parse(col.address));
    assert.equal(colInfo.nextItemIndex, 1);
  });

  it('supports snapshots, revert, time travel, export/import, and SSE streaming', async () => {
    anvil = await startTonAnvil({ accounts: 2, balanceTon: 100 });
    const w0 = anvil.wallets[0];
    const w1 = anvil.wallets[1];

    const snapId = anvil.snapshot();
    const now0 = anvil.server.engine.getNow();
    const now1 = anvil.increaseTime(7200);
    assert.equal(now1, now0 + 7200);

    await anvil.fund(w1.address, 50);
    const fundedAcc = await anvil.server.engine.getAccount(w1.address);
    assert.equal(fundedAcc.balance, toNano('150'));

    const exported = anvil.server.engine.exportSnapshot();
    const reverted = await anvil.revert(snapId);
    assert.equal(reverted, true);

    const revertedAcc = await anvil.server.engine.getAccount(w1.address);
    assert.equal(revertedAcc.balance, toNano('100'));

    await anvil.server.engine.importSnapshot(exported);
    const importedAcc = await anvil.server.engine.getAccount(w1.address);
    assert.equal(importedAcc.balance, toNano('150'));

    // Verify live SSE stream delivers transaction notification.
    const ctrl = new AbortController();
    const sseRes = await fetch(
      `${anvil.tonapiUrl}/v2/sse/accounts/transactions?accounts=${encodeURIComponent(w1.rawAddress)}`,
      { signal: ctrl.signal },
    );
    assert.equal(sseRes.status, 200);
    const reader = sseRes.body!.getReader();
    const decoder = new TextDecoder();

    // Read initial heartbeat.
    await reader.read();
    await anvil.server.engine.sendFromWallet(0, [{ to: w1.address, value: toNano('1') }]);

    const { value } = await reader.read();
    const chunk = decoder.decode(value);
    assert.ok(chunk.includes('tx_hash'), `expected tx_hash in SSE chunk, got: ${chunk}`);
    ctrl.abort();
  });
});
