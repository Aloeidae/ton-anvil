import { describe, it, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import { beginCell, toNano } from '@ton/core';
import { TonClient } from '@ton/ton';
import { buildSignedExternalTransfer } from '../engine/wallets.js';
import { startTonAnvil, type TonAnvilTestHarness } from '../testing/index.js';

describe('Toncenter v2 & v3 compatibility with @ton/ton TonClient', () => {
  let anvil: TonAnvilTestHarness | null = null;

  afterEach(async () => {
    if (anvil) {
      await anvil.stop();
      anvil = null;
    }
  });

  it('executes real WalletV4 transfers, get-methods, and queries via TonClient', async () => {
    anvil = await startTonAnvil({ accounts: 3, balanceTon: 500, walletVersion: 'v4r2' });
    const client = new TonClient({ endpoint: anvil.toncenterV2Url });

    const w0 = anvil.wallets[0];
    const w1 = anvil.wallets[1];

    const bal0Before = await client.getBalance(w0.address);
    const bal1Before = await client.getBalance(w1.address);
    assert.equal(bal0Before, toNano('500'));
    assert.equal(bal1Before, toNano('500'));

    const state0 = await client.getContractState(w0.address);
    assert.equal(state0.state, 'active');

    const seqBefore = await client.runMethod(w0.address, 'seqno');
    assert.equal(seqBefore.stack.readNumber(), 0);

    const extCell = buildSignedExternalTransfer({
      wallet: w0,
      globalId: anvil.server.engine.globalId,
      seqno: 0,
      messages: [
        {
          to: w1.address,
          value: toNano('12.5'),
          body: beginCell().storeUint(0, 32).storeStringTail('hello ton-anvil').endCell(),
        },
      ],
      timeout: anvil.server.engine.getNow() + 300,
    });
    await client.sendFile(extCell.toBoc());

    const bal1After = await client.getBalance(w1.address);
    assert.ok(bal1After > bal1Before + toNano('12'), 'recipient balance should increase by ~12.5 TON');

    const seqAfter = await client.runMethod(w0.address, 'seqno');
    assert.equal(seqAfter.stack.readNumber(), 1);

    const txs = await client.getTransactions(w1.address, { limit: 5 });
    assert.ok(txs.length >= 1);

    const mc = await client.getMasterchainInfo();
    assert.ok(mc.latestSeqno >= 1);

    const v3States = await fetch(
      `${anvil.toncenterV3Url}/accountStates?address=${encodeURIComponent(w1.rawAddress)}`,
    ).then((r) => r.json() as Promise<{ accounts: Array<{ balance: string; status: string }> }>);
    assert.equal(v3States.accounts.length, 1);
    assert.equal(v3States.accounts[0].status, 'active');
    assert.equal(BigInt(v3States.accounts[0].balance), bal1After);
  });

  it('supports Wallet W5 (v5r1) seeding and transfers', async () => {
    anvil = await startTonAnvil({ accounts: 2, balanceTon: 100, walletVersion: 'v5r1', globalId: -3 });
    const client = new TonClient({ endpoint: anvil.toncenterV2Url });
    const w0 = anvil.wallets[0];
    const w1 = anvil.wallets[1];

    const seq0 = await client.runMethod(w0.address, 'seqno');
    assert.equal(seq0.stack.readNumber(), 0);

    const extCell = buildSignedExternalTransfer({
      wallet: w0,
      globalId: -3,
      seqno: 0,
      messages: [{ to: w1.address, value: toNano('3') }],
      timeout: anvil.server.engine.getNow() + 300,
    });
    await client.sendFile(extCell.toBoc());

    const seq1 = await client.runMethod(w0.address, 'seqno');
    assert.equal(seq1.stack.readNumber(), 1);

    const bal1 = await client.getBalance(w1.address);
    assert.ok(bal1 > toNano('102.5'));
  });
});
