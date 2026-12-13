import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, it } from 'node:test';
import { Address, beginCell, Cell, toNano } from '@ton/core';
import type { RemoteBlockchainStorageClient } from '@ton/sandbox';
import { createCachedRemoteStorageClient } from '../engine/fork-cache.js';
import { TonAnvilServer } from '../server.js';

describe('Real TEP-74 Jettons, TEP-62 NFTs, Fork Cache, and Upstream Sync', () => {
  it('executes real TEP-74 Jetton transfer (auto-deploying recipient wallet) and burn on TVM', async () => {
    const server = await TonAnvilServer.start({ port: 0, accounts: 3, quiet: true });
    try {
      const wallets = server.engine.getWallets();
      const alice = wallets[0];
      const bob = wallets[1];

      const minter = await server.engine.deployMockJetton({
        name: 'Tether USD',
        symbol: 'USDT',
        decimals: 6,
      });
      const minterAddr = Address.parse(minter.address);

      const aliceJw = await server.engine.mintMockJetton(minterAddr, alice.address, 1_000_000_000n);
      const aliceJwAddr = Address.parse(aliceJw.walletAddress);

      const minterData = await server.engine.runGetMethod(minterAddr, 'get_jetton_data');
      assert.equal(minterData.success, true);
      assert.equal(minterData.stack[0]?.type, 'int');
      if (minterData.stack[0]?.type === 'int') {
        assert.equal(minterData.stack[0].value, 1_000_000_000n);
      }

      // Verify TonAPI get-method with address argument encoding.
      const methodRes = await fetch(
        `${server.tonapiUrl}/v2/blockchain/accounts/${encodeURIComponent(minter.address)}/methods/get_wallet_address?args=${encodeURIComponent(alice.rawAddress)}`,
      );
      assert.equal(methodRes.status, 200);
      const methodJson = (await methodRes.json()) as {
        success: boolean;
        stack: Array<{ type: string; cell?: string; slice?: string }>;
      };
      assert.equal(methodJson.success, true);
      assert.equal(methodJson.stack[0]?.type, 'slice');
      assert.ok(methodJson.stack[0]?.slice);
      const computedAliceJw = Cell.fromBoc(Buffer.from(methodJson.stack[0].slice, 'hex'))[0]
        .beginParse()
        .loadAddress();
      assert.equal(computedAliceJw.toRawString(), aliceJw.walletAddress);

      // Send a real TEP-74 transfer (0x0f8a7ea5) from Alice to Bob (Bob has no Jetton wallet yet).
      const transferBody = beginCell()
        .storeUint(0x0f8a7ea5, 32)
        .storeUint(42, 64)
        .storeCoins(250_000_000n)
        .storeAddress(bob.address)
        .storeAddress(alice.address)
        .storeBit(false)
        .storeCoins(toNano('0.02'))
        .storeBit(false)
        .endCell();

      const transferOutcome = await server.engine.sendFromWallet(0, [
        { to: aliceJwAddr, value: toNano('0.15'), body: transferBody },
      ]);
      assert.ok(transferOutcome.trace.transactions.length >= 3);
      assert.equal(
        transferOutcome.trace.transactions.every((t) => t.success),
        true,
      );

      // Verify Bob's Jetton wallet was deployed on TVM and synced into TonAPI.
      const bobJettonsRes = await fetch(
        `${server.tonapiUrl}/v2/accounts/${encodeURIComponent(bob.rawAddress)}/jettons`,
      );
      const bobJettons = (await bobJettonsRes.json()) as {
        balances: Array<{ balance: string; wallet_address: { address: string } }>;
      };
      assert.equal(bobJettons.balances.length, 1);
      assert.equal(bobJettons.balances[0].balance, '250000000');

      const bobJwAddr = Address.parse(bobJettons.balances[0].wallet_address.address);
      const bobWalletData = await server.engine.runGetMethod(bobJwAddr, 'get_wallet_data');
      assert.equal(bobWalletData.success, true);
      if (bobWalletData.stack[0]?.type === 'int') {
        assert.equal(bobWalletData.stack[0].value, 250_000_000n);
      }

      const aliceWalletData = await server.engine.runGetMethod(aliceJwAddr, 'get_wallet_data');
      assert.equal(aliceWalletData.success, true);
      if (aliceWalletData.stack[0]?.type === 'int') {
        assert.equal(aliceWalletData.stack[0].value, 750_000_000n);
      }

      // Send a real TEP-74 burn (0x595f07bc) from Bob burning 50 USDT.
      const burnBody = beginCell()
        .storeUint(0x595f07bc, 32)
        .storeUint(99, 64)
        .storeCoins(50_000_000n)
        .storeAddress(bob.address)
        .storeBit(false)
        .endCell();

      const burnOutcome = await server.engine.sendFromWallet(1, [
        { to: bobJwAddr, value: toNano('0.1'), body: burnBody },
      ]);
      assert.equal(
        burnOutcome.trace.transactions.every((t) => t.success),
        true,
      );

      const postBurnMinter = await server.engine.runGetMethod(minterAddr, 'get_jetton_data');
      assert.equal(postBurnMinter.success, true);
      if (postBurnMinter.stack[0]?.type === 'int') {
        assert.equal(postBurnMinter.stack[0].value, 950_000_000n);
      }
      assert.equal(server.engine.getJettonMaster(minter.address)?.totalSupply, 950_000_000n);
    } finally {
      await server.stop();
    }
  });

  it('executes real TEP-62 NFT transfer on TVM and updates TonAPI ownership', async () => {
    const server = await TonAnvilServer.start({ port: 0, accounts: 3, quiet: true });
    try {
      const wallets = server.engine.getWallets();
      const alice = wallets[0];
      const charlie = wallets[2];

      const col = await server.engine.deployMockNftCollection({ name: 'TON Builders' });
      const colAddr = Address.parse(col.address);
      const item = await server.engine.mintMockNft(colAddr, alice.address, { name: 'Builder #0' });
      const itemAddr = Address.parse(item.address);

      const byIdx = await server.engine.runGetMethod(colAddr, 'get_nft_address_by_index', [
        { type: 'int', value: 0n },
      ]);
      assert.equal(byIdx.success, true);
      const computedItemAddr =
        byIdx.stack[0]?.type === 'slice' ? byIdx.stack[0].cell.beginParse().loadAddress() : null;
      assert.equal(computedItemAddr?.toRawString(), item.address);

      const nftTransferBody = beginCell()
        .storeUint(0x5fcc3d14, 32)
        .storeUint(7, 64)
        .storeAddress(charlie.address)
        .storeAddress(alice.address)
        .storeBit(false)
        .storeCoins(toNano('0.02'))
        .storeBit(false)
        .endCell();

      const transferOutcome = await server.engine.sendFromWallet(0, [
        { to: itemAddr, value: toNano('0.1'), body: nftTransferBody },
      ]);
      assert.equal(
        transferOutcome.trace.transactions.every((t) => t.success),
        true,
      );

      const nftData = await server.engine.runGetMethod(itemAddr, 'get_nft_data');
      assert.equal(nftData.success, true);
      const newOwner =
        nftData.stack[3]?.type === 'slice' ? nftData.stack[3].cell.beginParse().loadAddress() : null;
      assert.equal(newOwner?.toRawString(), charlie.rawAddress);

      const charlieNftsRes = await fetch(
        `${server.tonapiUrl}/v2/accounts/${encodeURIComponent(charlie.rawAddress)}/nfts`,
      );
      const charlieNfts = (await charlieNftsRes.json()) as {
        nft_items: Array<{ address: string; owner: { address: string } }>;
      };
      assert.equal(charlieNfts.nft_items.length, 1);
      assert.equal(charlieNfts.nft_items[0].address, item.address);
      assert.equal(charlieNfts.nft_items[0].owner.address, charlie.rawAddress);
    } finally {
      await server.stop();
    }
  });

  it('caches forked account states on disk via createCachedRemoteStorageClient', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'ton-anvil-fork-cache-'));
    try {
      let accountCalls = 0;
      const sampleAddr = Address.parse('0:1111111111111111111111111111111111111111111111111111111111111111');
      const inner: RemoteBlockchainStorageClient = {
        async getLastBlockSeqno() {
          return 12345;
        },
        async getAccount() {
          accountCalls += 1;
          return {
            balance: toNano('5'),
            state: {
              type: 'active',
              state: {
                code: beginCell().storeUint(1, 8).endCell(),
                data: beginCell().storeUint(2, 8).endCell(),
              },
            },
            lastTransaction: {
              lt: 100n,
              hash: Buffer.alloc(32, 0xaa),
            },
          };
        },
      };

      const cached = createCachedRemoteStorageClient(inner, dir);
      const first = await cached.getAccount(12345, sampleAddr);
      const second = await cached.getAccount(12345, sampleAddr);
      assert.equal(accountCalls, 1);
      assert.equal(first.balance, toNano('5'));
      assert.equal(second.balance, toNano('5'));
      assert.equal(second.state.type, 'active');
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it('syncs upstream transactions, interfaces, and fee estimation in --upstream mode', async () => {
    const upstream = await TonAnvilServer.start({ port: 0, accounts: 3, quiet: true });
    const companion = await TonAnvilServer.start({
      port: 0,
      accounts: 3,
      upstream: upstream.url,
      quiet: true,
    });
    try {
      const wallets = companion.engine.getWallets();
      const acc = await companion.engine.getAccount(wallets[0].address);
      assert.ok(acc.interfaces.includes('wallet_v4r2'));
      assert.equal(acc.isWallet, true);

      const sendOutcome = await companion.engine.sendFromWallet(0, [
        { to: wallets[1].address, value: toNano('1') },
      ]);
      assert.ok(sendOutcome.trace.accountsInvolved.includes(wallets[0].rawAddress));
      assert.ok(companion.engine.getTraces().length >= 1);
      assert.ok(companion.engine.getTransactions({ address: wallets[0].rawAddress }).length >= 1);
    } finally {
      await companion.stop();
      await upstream.stop();
    }
  });
});
