import assert from 'node:assert/strict';
import { afterEach, describe, it } from 'node:test';
import vm from 'node:vm';
import { Address, beginCell, Cell, contractAddress, toNano } from '@ton/core';
import { TonClient } from '@ton/ton';
import { TonApiClient } from '@ton-api/client';
import { jettonMinterCode, jettonWalletCode } from '../contracts/compiled.js';
import { formatTvmHex, parseTvmInt } from '../engine/tvm-int.js';
import { buildSignedExternalTransfer } from '../engine/wallets.js';
import { APP_VERSION } from '../tonconnect/bridge.js';
import { startTonAnvil, type TonAnvilTestHarness } from '../testing/index.js';

describe('v0.3.0 P0 & P1 regressions', () => {
  let anvil: TonAnvilTestHarness | null = null;
  let companion: TonAnvilTestHarness | null = null;

  afterEach(async () => {
    if (companion) {
      await companion.stop();
      companion = null;
    }
    if (anvil) {
      await anvil.stop();
      anvil = null;
    }
  });

  it('formats and parses negative TVM ints cleanly across TonClient and TonApiClient', async () => {
    assert.equal(formatTvmHex(0n), '0x0');
    assert.equal(formatTvmHex(-1n), '-0x1');
    assert.equal(formatTvmHex(-256n), '-0x100');
    assert.equal(parseTvmInt('-0x1'), -1n);
    assert.equal(parseTvmInt('-0X10'), -16n);
    assert.equal(parseTvmInt('0x2a'), 42n);
    assert.equal(parseTvmInt('-99'), -99n);

    anvil = await startTonAnvil({ accounts: 3, balanceTon: 100 });
    const tonClient = new TonClient({ endpoint: anvil.toncenterV2Url });
    const tonApi = new TonApiClient({ baseUrl: anvil.tonapiUrl });
    const alice = anvil.wallets[0];

    const jetton = await anvil.deployMockJetton({ name: 'Tether', symbol: 'USDT', decimals: 6 });
    await jetton.mint(alice.address, 500_000_000n);
    const jettonAddr = Address.parse(jetton.address);

    // get_jetton_data returns mintable = -1 (TVM true).
    const tcJetton = await tonClient.runMethod(jettonAddr, 'get_jetton_data');
    assert.equal(tcJetton.stack.readBigNumber(), 500_000_000n);
    assert.equal(tcJetton.stack.readBoolean(), true);

    const taJetton = await tonApi.blockchain.execGetMethodForBlockchainAccount(jettonAddr, 'get_jetton_data');
    assert.equal(taJetton.success, true);
    assert.equal(taJetton.stack[0]?.type, 'int');
    assert.equal(taJetton.stack[1]?.type, 'int');
    if (taJetton.stack[1]?.type === 'int') {
      assert.equal(taJetton.stack[1].value, -1n);
    }

    // get_nft_data returns init = -1 (TVM true).
    const col = await anvil.deployMockNftCollection({ name: 'Passes' });
    const nftAddrStr = await col.mint(alice.address, 'Pass #0');
    const nftAddr = Address.parse(nftAddrStr);

    const tcNft = await tonClient.runMethod(nftAddr, 'get_nft_data');
    assert.equal(tcNft.stack.readBoolean(), true);
    assert.equal(tcNft.stack.readBigNumber(), 0n);

    const taNft = await tonApi.blockchain.execGetMethodForBlockchainAccount(nftAddr, 'get_nft_data');
    assert.equal(taNft.success, true);
    assert.equal(taNft.stack[0]?.type, 'int');
    if (taNft.stack[0]?.type === 'int') {
      assert.equal(taNft.stack[0].value, -1n);
    }

    // Toncenter v3 runGetMethod object stack format.
    const v3Res = await fetch(`${anvil.toncenterV3Url}/runGetMethod`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        address: col.address,
        method: 'get_nft_address_by_index',
        stack: [{ type: 'num', value: '0x0' }],
      }),
    }).then((r) => r.json() as Promise<{ exit_code: number; stack: Array<{ type: string; value: unknown }> }>);
    assert.equal(v3Res.exit_code, 0);
    assert.equal(v3Res.stack[0]?.type, 'slice');
    assert.equal(typeof v3Res.stack[0]?.value, 'string');
  });

  it('enforces TonConnect bounce flag, valid_until expiry, dynamic maxMessages, and disconnect reset', async () => {
    anvil = await startTonAnvil({ accounts: 3, walletVersion: 'v5r1', autoApprove: true });
    const bob = anvil.wallets[1];

    const js = await fetch(`${anvil.url}/tonconnect-inject.js`).then((r) => r.text());
    const win: Record<string, unknown> = {};
    vm.runInNewContext(js, { window: win, fetch });
    const bridge = (win.tonAnvilWallet as {
      tonconnect: {
        deviceInfo: {
          appVersion: string;
          features: Array<string | { name: string; maxMessages?: number; types?: string[] }>;
        };
        connect(v: number, req: unknown): Promise<{ event: string; id: number; payload: { device: { appVersion: string; features: unknown[] } } }>;
        restoreConnection(): Promise<{ id: number }>;
        send(req: unknown): Promise<{ id: string; result?: string; error?: { code: number; message: string } }>;
      };
    }).tonconnect;

    assert.equal(bridge.deviceInfo.appVersion, APP_VERSION);
    const sendTxFeat = bridge.deviceInfo.features.find(
      (f): f is { name: string; maxMessages: number } =>
        typeof f === 'object' && f.name === 'SendTransaction',
    );
    const signDataFeat = bridge.deviceInfo.features.find(
      (f): f is { name: string; types: string[] } =>
        typeof f === 'object' && f.name === 'SignData',
    );
    assert.equal(sendTxFeat?.maxMessages, 255);
    assert.ok(signDataFeat?.types.includes('text'));

    // Connect, cache event, then disconnect and verify restoreConnection fetches a new event.
    const ev1 = await bridge.connect(2, { items: [{ name: 'ton_addr' }] });
    assert.equal(ev1.payload.device.appVersion, APP_VERSION);
    const restoredSame = await bridge.restoreConnection();
    assert.equal(restoredSame.id, ev1.id);

    await bridge.send({ id: 'disc-1', method: 'disconnect', params: [] });
    await new Promise((r) => setTimeout(r, 15));
    const restoredFresh = await bridge.restoreConnection();
    assert.notEqual(restoredFresh.id, ev1.id);

    // Expired valid_until must be rejected with code 400.
    const expired = await bridge.send({
      id: 'exp-1',
      method: 'sendTransaction',
      params: [
        JSON.stringify({
          valid_until: anvil.server.engine.getNow() - 10,
          messages: [{ address: bob.friendlyAddress, amount: toNano('1').toString() }],
        }),
      ],
    });
    assert.equal(expired.error?.code, 400);

    // Bounceable vs non-bounceable address controls outgoing bounce flag.
    const bounceableAddr = bob.address.toString({ testOnly: true, bounceable: true });
    const nonBounceableAddr = bob.address.toString({ testOnly: true, bounceable: false });

    const r1 = await bridge.send({
      id: 'b-1',
      method: 'sendTransaction',
      params: [
        JSON.stringify({
          valid_until: anvil.server.engine.getNow() + 300,
          messages: [{ address: bounceableAddr, amount: toNano('1').toString() }],
        }),
      ],
    });
    assert.ok(r1.result);
    const trace1 = anvil.server.engine.getTraces({ limit: 1 })[0];
    assert.equal(trace1.transactions[0]?.outMsgs[0]?.bounce, true);

    const r2 = await bridge.send({
      id: 'b-2',
      method: 'sendTransaction',
      params: [
        JSON.stringify({
          valid_until: anvil.server.engine.getNow() + 300,
          messages: [{ address: nonBounceableAddr, amount: toNano('1').toString() }],
        }),
      ],
    });
    assert.ok(r2.result);
    const trace2 = anvil.server.engine.getTraces({ limit: 1 })[0];
    assert.equal(trace2.transactions[0]?.outMsgs[0]?.bounce, false);
  });

  it('serves new TonAPI v2 endpoints, Toncenter v2 fixes, and HTTP 400 on bad input', async () => {
    anvil = await startTonAnvil({ accounts: 3, balanceTon: 100 });
    const api = new TonApiClient({ baseUrl: anvil.tonapiUrl });
    const tonClient = new TonClient({ endpoint: anvil.toncenterV2Url });
    const alice = anvil.wallets[0];
    const bob = anvil.wallets[1];

    // Invalid address and malformed JSON must return 400, not 500.
    const badAddrRes = await fetch(`${anvil.tonapiUrl}/v2/accounts/not-an-address`);
    assert.equal(badAddrRes.status, 400);
    const badJsonRes = await fetch(`${anvil.url}/rpc`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: '{invalid-json',
    });
    assert.equal(badJsonRes.status, 400);

    // GET /v2/wallet/{id}/seqno
    const seq0 = await api.wallet.getAccountSeqno(alice.address);
    assert.equal(seq0.seqno, 0);

    // Emulate account-scoped event (POST /v2/accounts/{id}/events/emulate)
    const extCell = buildSignedExternalTransfer({
      wallet: alice,
      globalId: anvil.server.engine.globalId,
      seqno: 0,
      messages: [{ to: bob.address, value: toNano('2') }],
      timeout: anvil.server.engine.getNow() + 300,
    });
    const accEvent = await api.emulation.emulateMessageToAccountEvent(alice.address, { boc: extCell });
    assert.equal(accEvent.account.address.toRawString(), alice.rawAddress);
    assert.ok(accEvent.actions.length >= 1);

    // Toncenter v2 estimateFee with raw body + address.
    const feeEst = await tonClient.estimateExternalMessageFee(alice.address, {
      body: extCell.refs[0] ?? extCell,
      initCode: null,
      initData: null,
      ignoreSignature: true,
    });
    assert.ok(feeEst.source_fees.gas_fee >= 0);

    // Send transfer and look up transaction by full external message hash.
    const sendOut = await anvil.server.engine.sendExternalMessage(extCell.toBoc());
    const seq1 = await api.wallet.getAccountSeqno(alice.address);
    assert.equal(seq1.seqno, 1);

    const txByMsg = await api.blockchain.getBlockchainTransactionByMessageHash(sendOut.hash);
    assert.equal(txByMsg.account.address.toRawString(), alice.rawAddress);

    // Send a second tx so we can test getTransactions with hash & to_lt plus tryLocateSourceTx.
    const sendOut2 = await anvil.server.engine.sendFromWallet(0, [
      { to: bob.address, value: toNano('3') },
    ]);
    const aliceTx1 = sendOut.trace.transactions[0];
    const aliceTx2 = sendOut2.trace.transactions[0];
    const bobTx2 = sendOut2.trace.transactions.find((t) => t.account === bob.rawAddress)!;

    const locatedSource = await tonClient.tryLocateSourceTx(
      alice.address,
      bob.address,
      bobTx2.inMsg!.createdLt.toString(),
    );
    assert.equal(locatedSource.lt, aliceTx2.lt);

    const locatedResult = await tonClient.tryLocateResultTx(
      alice.address,
      bob.address,
      bobTx2.inMsg!.createdLt.toString(),
    );
    assert.equal(locatedResult.lt, bobTx2.lt);

    const filteredTxs = await tonClient.getTransactions(alice.address, {
      limit: 5,
      lt: aliceTx2.lt.toString(),
      hash: aliceTx2.hashBase64,
      to_lt: aliceTx1.lt.toString(),
      inclusive: true,
    });
    assert.equal(filteredTxs.length, 1);
    assert.equal(filteredTxs[0].lt, aliceTx2.lt);

    // Jettons holders, holders_count, _bulk, and /jettons/history (no 500 collision).
    const usdt = await anvil.deployMockJetton({ name: 'USD Tether', symbol: 'USDT', decimals: 6 });
    const usdtAddr = Address.parse(usdt.address);
    await usdt.mint(alice.address, 100_000_000n);
    await usdt.mint(bob.address, 250_000_000n);

    const info = await api.jettons.getJettonInfo(usdtAddr);
    assert.equal(info.holdersCount, 2);

    const holders = await api.jettons.getJettonHolders(usdtAddr);
    assert.equal(holders.total, 2);
    assert.equal(holders.addresses.length, 2);
    assert.equal(holders.addresses[0].balance, 250_000_000n);

    const bulkJettons = await api.jettons.getJettonInfosByAddresses({ accountIds: [usdtAddr] });
    assert.equal(bulkJettons.jettons.length, 1);
    assert.equal(bulkJettons.jettons[0].holdersCount, 2);

    const jHist = await api.accounts.getAccountJettonsHistory(alice.address, { limit: 10 });
    assert.ok(Array.isArray(jHist.events));

    // NFT collections listing, ?collection= filter, and _bulk.
    const col1 = await anvil.deployMockNftCollection({ name: 'Col A' });
    const col2 = await anvil.deployMockNftCollection({ name: 'Col B' });
    const nft1 = await col1.mint(alice.address, 'A #0');
    const nft2 = await col2.mint(alice.address, 'B #0');

    const allCols = await api.nft.getNftCollections();
    assert.equal(allCols.nftCollections.length, 2);

    const col1Nfts = await api.accounts.getAccountNftItems(alice.address, {
      collection: Address.parse(col1.address),
    });
    assert.equal(col1Nfts.nftItems.length, 1);
    assert.equal(col1Nfts.nftItems[0].address.toRawString(), nft1);

    const bulkNfts = await api.nft.getNftItemsByAddresses({
      accountIds: [Address.parse(nft1), Address.parse(nft2)],
    });
    assert.equal(bulkNfts.nftItems.length, 2);

    // POST /v2/blockchain/accounts/{id}/methods/{name} supports tinyint / cell_boc_hex / slice_boc_base64.
    const addrSliceB64 = beginCell().storeAddress(alice.address).endCell().toBoc().toString('base64');
    const postMethod = await fetch(
      `${anvil.tonapiUrl}/v2/blockchain/accounts/${encodeURIComponent(usdt.address)}/methods/get_wallet_address`,
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          args: [{ type: 'slice_boc_base64', value: addrSliceB64 }],
        }),
      },
    ).then((r) => r.json() as Promise<{ success: boolean; stack: Array<{ type: string; slice?: string }> }>);
    assert.equal(postMethod.success, true);
    assert.equal(postMethod.stack[0]?.type, 'slice');
    assert.ok(postMethod.stack[0]?.slice);
  });

  it('preserves deployedContracts/labels/seqno across snapshot export/import and supports P1 features', async () => {
    anvil = await startTonAnvil({ accounts: 2, balanceTon: 100 });
    const api = new TonApiClient({ baseUrl: anvil.tonapiUrl });
    const alice = anvil.wallets[0];

    // Harness parity: setBlockTime, runGetMethod, exportSnapshot, importSnapshot, reset.
    assert.equal(anvil.setBlockTime(0), 0);
    const seqRes = await anvil.runGetMethod(alice.address, 'seqno');
    assert.equal(seqRes.success, true);

    const usdt = await anvil.deployMockJetton({ name: 'Tether', symbol: 'USDT', decimals: 6 });
    const aliceJw = await usdt.mint(alice.address, 10_000_000n);

    // P1.1: Decoded getter labels via anvil_runGetMethod.
    const decodedJetton = await fetch(`${anvil.url}/rpc`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        id: '1',
        jsonrpc: '2.0',
        method: 'anvil_runGetMethod',
        params: { address: usdt.address, method: 'get_jetton_data', args: [] },
      }),
    }).then((r) => r.json() as Promise<{ result: { decoded?: { total_supply: string; mintable: boolean } } }>);
    assert.equal(decodedJetton.result.decoded?.total_supply, '10000000');
    assert.equal(decodedJetton.result.decoded?.mintable, true);

    const decodedJw = await fetch(`${anvil.url}/rpc`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        id: '2',
        jsonrpc: '2.0',
        method: 'anvil_runGetMethod',
        params: { address: aliceJw, method: 'get_wallet_data', args: [] },
      }),
    }).then((r) => r.json() as Promise<{ result: { decoded?: { balance: string; owner_address: string } } }>);
    assert.equal(decodedJw.result.decoded?.balance, '10000000');
    assert.ok(decodedJw.result.decoded?.owner_address);

    // P1.3: Custom contract label appears in TonAPI account.name and survives export/import.
    await fetch(`${anvil.url}/rpc`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        id: '3',
        jsonrpc: '2.0',
        method: 'anvil_labelContract',
        params: { address: usdt.address, label: 'Treasury USDT' },
      }),
    });
    const labeledAcc = await api.accounts.getAccount(Address.parse(usdt.address));
    assert.equal(labeledAcc.name, 'Treasury USDT');

    // Advance seqno via a transfer, export snapshot, reset, then import snapshot.
    await anvil.server.engine.sendFromWallet(0, [{ to: anvil.wallets[1].address, value: toNano('1') }]);
    const seqBeforeExport = anvil.server.engine.getSeqno();
    assert.ok(seqBeforeExport > 1);
    const exported = anvil.exportSnapshot();

    await anvil.reset();
    assert.equal(anvil.server.engine.getSeqno(), 1);
    assert.equal(anvil.server.engine.getDeployedContracts().length, 0);

    await anvil.importSnapshot(exported);
    assert.equal(anvil.server.engine.getSeqno(), seqBeforeExport);
    const contractsAfter = anvil.server.engine.getDeployedContracts();
    assert.ok(contractsAfter.some((c) => c.rawAddress === usdt.address && c.label === 'Treasury USDT'));
    const relabeledAcc = await api.accounts.getAccount(Address.parse(usdt.address));
    assert.equal(relabeledAcc.name, 'Treasury USDT');

    // P1.3: Create a new V5R1 wallet dynamically.
    const createRes = await fetch(`${anvil.url}/rpc`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        id: '4',
        jsonrpc: '2.0',
        method: 'anvil_createWallet',
        params: { version: 'v5r1', balanceTon: 42 },
      }),
    }).then((r) => r.json() as Promise<{ ok: boolean; result: { index: number; version: string; balance: string } }>);
    assert.equal(createRes.ok, true);
    assert.equal(createRes.result.index, 2);
    assert.equal(createRes.result.version, 'v5r1');
    assert.equal(createRes.result.balance, toNano('42').toString());
    assert.equal(anvil.wallets.length, 3);

    // Workbench HTML includes new P1 controls and valid JS.
    const html = await fetch(`${anvil.url}/`).then((r) => r.text());
    assert.ok(html.includes('exportSnapshotFile()'));
    assert.ok(html.includes('createNewWallet()'));
    assert.ok(html.includes('renderQuickGetters'));
    assert.ok(html.includes('data-rename-addr'));
    for (const m of html.matchAll(/<script>([\s\S]*?)<\/script>/g)) {
      new Function(m[1]);
    }
  });

  it('auto-discovers generic TEP-74 contracts deployed via setCodeData and supports upstream faults', async () => {
    anvil = await startTonAnvil({ accounts: 3, balanceTon: 100 });
    const alice = anvil.wallets[0];
    const bob = anvil.wallets[1];

    // Deploy a custom-seeded TEP-74 minter + wallet directly via setCodeData (bypassing deployMockJetton).
    const minterCode = jettonMinterCode();
    const walletCode = jettonWalletCode();
    const content = beginCell().storeUint(0x01, 8).storeStringTail('Custom Token').endCell();
    const minterData = beginCell()
      .storeCoins(1_000_000n)
      .storeAddress(alice.address)
      .storeRef(content)
      .storeRef(walletCode)
      .endCell();
    const minterAddr = contractAddress(0, { code: minterCode, data: minterData });
    await anvil.server.engine.setCodeData(minterAddr, minterCode, minterData);

    const zeroJwData = beginCell()
      .storeCoins(0n)
      .storeAddress(alice.address)
      .storeAddress(minterAddr)
      .storeRef(walletCode)
      .endCell();
    const aliceJwAddr = contractAddress(0, { code: walletCode, data: zeroJwData });
    const fundedJwData = beginCell()
      .storeCoins(1_000_000n)
      .storeAddress(alice.address)
      .storeAddress(minterAddr)
      .storeRef(walletCode)
      .endCell();
    await anvil.server.engine.setCodeData(aliceJwAddr, walletCode, fundedJwData);

    // Before transfer, indexer has no record of this custom minter.
    assert.equal(anvil.server.engine.getJettonMaster(minterAddr.toRawString()), null);

    // Send a TEP-74 transfer from Alice to Bob; generic discovery should populate TonAPI.
    const transferBody = beginCell()
      .storeUint(0x0f8a7ea5, 32)
      .storeUint(1, 64)
      .storeCoins(400_000n)
      .storeAddress(bob.address)
      .storeAddress(alice.address)
      .storeBit(false)
      .storeCoins(toNano('0.02'))
      .storeBit(false)
      .endCell();
    await anvil.server.engine.sendFromWallet(0, [
      { to: aliceJwAddr, value: toNano('0.15'), body: transferBody },
    ]);

    const discoveredMaster = anvil.server.engine.getJettonMaster(minterAddr.toRawString());
    assert.ok(discoveredMaster, 'Expected generic TEP-74 minter to be auto-discovered');
    const bobJettons = anvil.server.engine.getAccountJettons(bob.rawAddress);
    assert.equal(bobJettons.length, 1);
    assert.equal(bobJettons[0].balance, 400_000n);

    // UpstreamAdapter fault injection, blockTimeMs, and hashBase64 lookup.
    companion = await startTonAnvil({ upstream: anvil.url, accounts: 2 });
    companion.setBlockTime(50);
    const t0 = Date.now();
    const upSend = await companion.server.engine.sendFromWallet(0, [
      { to: companion.wallets[1].address, value: toNano('1') },
    ]);
    assert.ok(Date.now() - t0 >= 35);
    const rootTx = upSend.trace.transactions[0];
    if (rootTx) {
      assert.ok(companion.server.engine.getTransactionByHash(rootTx.hashBase64));
    }

    companion.setBlockTime(0);
    companion.setNextFault({ kind: 'out_of_gas' });
    const faulted = await companion.server.engine.sendFromWallet(0, [
      { to: companion.wallets[1].address, value: toNano('1') },
    ]);
    assert.equal(faulted.trace.transactions[0]?.success, false);
    assert.equal(faulted.trace.transactions[0]?.computeExitCode, -14);
  });
});
