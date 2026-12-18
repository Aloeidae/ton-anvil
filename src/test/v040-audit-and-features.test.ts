import assert from 'node:assert/strict';
import { createHash, createHmac } from 'node:crypto';
import http from 'node:http';
import { afterEach, describe, it } from 'node:test';
import { Address, beginCell, Cell, toNano } from '@ton/core';
import { mnemonicToPrivateKey, mnemonicValidate, signVerify } from '@ton/crypto';
import { WalletContractV4 } from '@ton/ton';
import { parseArgs } from '../cli.js';
import { buildSignedExternalTransfer, DEFAULT_WALLET_V4_ID } from '../engine/wallets.js';
import { startTonAnvil, type TonAnvilTestHarness } from '../testing/index.js';

function crc32(input: string): number {
  const bytes = Buffer.from(input, 'utf8');
  let crc = 0xffffffff;
  for (let i = 0; i < bytes.length; i++) {
    crc ^= bytes[i];
    for (let j = 0; j < 8; j++) {
      crc = (crc >>> 1) ^ (crc & 1 ? 0xedb88320 : 0);
    }
  }
  return (crc ^ 0xffffffff) >>> 0;
}

function openSseStream(url: string): Promise<{ req: http.ClientRequest; res: http.IncomingMessage }> {
  return new Promise((resolve, reject) => {
    const req = http.get(url, (res) => {
      res.once('data', () => {
        resolve({ req, res });
      });
    });
    req.on('error', reject);
  });
}

describe('v0.4.0 audit fixes and feature regressions', () => {
  let anvil: TonAnvilTestHarness | null = null;

  afterEach(async () => {
    if (anvil) {
      await anvil.stop();
      anvil = null;
    }
  });

  it('derives deterministic valid mnemonics for wallets #1 and #2 matching publicKey and friendlyAddress', async () => {
    anvil = await startTonAnvil({ accounts: 3, walletVersion: 'v4r2', globalId: -3 });
    const w1 = anvil.wallets[1];
    const w2 = anvil.wallets[2];

    for (const w of [w1, w2]) {
      assert.equal(w.mnemonic.length, 24);
      assert.equal(await mnemonicValidate(w.mnemonic), true);
      const kp = await mnemonicToPrivateKey(w.mnemonic);
      assert.equal(kp.publicKey.toString('hex'), w.publicKeyHex);
      const contract = WalletContractV4.create({
        workchain: 0,
        publicKey: kp.publicKey,
        walletId: DEFAULT_WALLET_V4_ID,
      });
      assert.equal(
        contract.address.toString({ testOnly: true, bounceable: false }),
        w.friendlyAddress,
      );
    }

    const second = await startTonAnvil({ accounts: 3, walletVersion: 'v4r2', globalId: -3 });
    try {
      assert.deepEqual(second.wallets[1].mnemonic, w1.mnemonic);
      assert.deepEqual(second.wallets[2].mnemonic, w2.mnemonic);
      assert.equal(second.wallets[1].friendlyAddress, w1.friendlyAddress);
      assert.equal(second.wallets[2].friendlyAddress, w2.friendlyAddress);
    } finally {
      await second.stop();
    }
  });

  it('serializes concurrent emulateExternalMessage and sendExternalMessage without corrupting chain or indexer', async () => {
    anvil = await startTonAnvil({ accounts: 3, balanceTon: 100 });
    const engine = anvil.server.engine;
    const alice = anvil.wallets[0];
    const bob = anvil.wallets[1];
    const carol = anvil.wallets[2];

    const bobBefore = (await engine.getAccount(bob.address)).balance;
    const transferAmount = toNano('2.5');
    const aliceBoc = buildSignedExternalTransfer({
      wallet: alice,
      globalId: engine.globalId,
      seqno: 0,
      messages: [
        {
          to: bob.address,
          value: transferAmount,
          bounce: false,
        },
      ],
      timeout: engine.getNow() + 300,
    }).toBoc();

    const carolBoc = buildSignedExternalTransfer({
      wallet: carol,
      globalId: engine.globalId,
      seqno: 0,
      messages: [
        {
          to: bob.address,
          value: toNano('1'),
          bounce: false,
        },
      ],
      timeout: engine.getNow() + 300,
    }).toBoc();

    const [emu1, sendOut, emu2] = await Promise.all([
      engine.emulateExternalMessage(aliceBoc),
      engine.sendExternalMessage(aliceBoc),
      engine.emulateExternalMessage(carolBoc),
    ]);

    assert.equal(emu1.success, true);
    assert.equal(sendOut.trace.emulated, false);
    assert.equal(emu2.success, true);

    const aliceSeq = await engine.runGetMethod(alice.address, 'seqno');
    assert.equal(aliceSeq.success, true);
    assert.equal(aliceSeq.stack[0]?.type, 'int');
    if (aliceSeq.stack[0]?.type === 'int') {
      assert.equal(aliceSeq.stack[0].value, 1n);
    }

    const carolSeq = await engine.runGetMethod(carol.address, 'seqno');
    assert.equal(carolSeq.success, true);
    assert.equal(carolSeq.stack[0]?.type, 'int');
    if (carolSeq.stack[0]?.type === 'int') {
      assert.equal(carolSeq.stack[0].value, 0n);
    }

    const bobAfter = (await engine.getAccount(bob.address)).balance;
    assert.ok(bobAfter - bobBefore >= toNano('2.4'));

    const recordedTraces = engine.getTraces({ limit: 10 });
    assert.equal(recordedTraces.length, 1);
    assert.equal(recordedTraces[0].emulated, false);
  });

  it('restores wallets, nextFault, and blockTimeMs on revert, and transactions and traces on importSnapshot', async () => {
    anvil = await startTonAnvil({ accounts: 2, balanceTon: 50 });
    const engine = anvil.server.engine;
    const snapId = anvil.snapshot();

    await engine.createWallet({ version: 'v5r1', balanceTon: 25 });
    anvil.setNextFault({ kind: 'bounce' });
    anvil.setBlockTime(150);
    assert.equal(anvil.wallets.length, 3);
    assert.equal(engine.getNextFault()?.kind, 'bounce');
    assert.equal(engine.getBlockTime(), 150);

    const reverted = await anvil.revert(snapId);
    assert.equal(reverted, true);
    assert.equal(anvil.wallets.length, 2);
    assert.equal(engine.getNextFault(), null);
    assert.equal(engine.getBlockTime(), 0);

    const extBoc = buildSignedExternalTransfer({
      wallet: anvil.wallets[0],
      globalId: engine.globalId,
      seqno: 0,
      messages: [
        {
          to: anvil.wallets[1].address,
          value: toNano('1'),
          bounce: false,
          body: beginCell().storeUint(0, 32).storeStringTail('snap-check').endCell(),
        },
      ],
      timeout: engine.getNow() + 300,
    }).toBoc();
    await engine.sendExternalMessage(extBoc);

    const txsBefore = engine.getTransactions({ limit: 50 });
    const tracesBefore = engine.getTraces({ limit: 50 });
    assert.ok(txsBefore.length >= 2);
    assert.equal(tracesBefore.length, 1);

    const exported = anvil.exportSnapshot();
    await anvil.reset();
    assert.equal(engine.getTransactions({ limit: 50 }).length, 0);
    assert.equal(engine.getTraces({ limit: 50 }).length, 0);

    await anvil.importSnapshot(exported);
    const txsRestored = engine.getTransactions({ limit: 50 });
    const tracesRestored = engine.getTraces({ limit: 50 });
    assert.equal(txsRestored.length, txsBefore.length);
    assert.equal(tracesRestored.length, tracesBefore.length);
    assert.equal(tracesRestored[0].traceId, tracesBefore[0].traceId);
  });

  it('hardens mock IPFS active document responses against XSS and rejects oversized JSON bodies with 413', async () => {
    anvil = await startTonAnvil({ accounts: 2 });

    const htmlAdd = await fetch(`${anvil.url}/ipfs/add`, {
      method: 'POST',
      headers: { 'Content-Type': 'text/html' },
      body: '<script>alert(1)</script>',
    });
    assert.equal(htmlAdd.status, 200);
    const htmlInfo = (await htmlAdd.json()) as { cid: string };

    const htmlGet = await fetch(`${anvil.url}/ipfs/${htmlInfo.cid}`);
    assert.equal(htmlGet.status, 200);
    assert.equal(htmlGet.headers.get('x-content-type-options'), 'nosniff');
    assert.equal(htmlGet.headers.get('content-security-policy'), "default-src 'none'; sandbox");
    assert.equal(htmlGet.headers.get('content-type'), 'application/octet-stream');
    assert.equal(htmlGet.headers.get('content-disposition'), 'attachment');

    const svgAdd = await fetch(`${anvil.url}/ipfs/add`, {
      method: 'POST',
      headers: { 'Content-Type': 'image/svg+xml' },
      body: '<svg xmlns="http://www.w3.org/2000/svg" onload="alert(1)"/>',
    });
    assert.equal(svgAdd.status, 200);
    const svgInfo = (await svgAdd.json()) as { cid: string };

    const svgGet = await fetch(`${anvil.url}/ipfs/${svgInfo.cid}`);
    assert.equal(svgGet.status, 200);
    assert.equal(svgGet.headers.get('x-content-type-options'), 'nosniff');
    assert.equal(svgGet.headers.get('content-security-policy'), "default-src 'none'; sandbox");
    assert.equal(svgGet.headers.get('content-type'), 'application/octet-stream');
    assert.equal(svgGet.headers.get('content-disposition'), 'attachment');

    const oversizedPayload = JSON.stringify({
      id: '1',
      jsonrpc: '2.0',
      method: 'anvil_accounts',
      params: { pad: 'x'.repeat(2 * 1024 * 1024 + 4096) },
    });
    const tooLarge = await fetch(`${anvil.url}/rpc`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: oversizedPayload,
    });
    assert.equal(tooLarge.status, 413);
  });

  it('supports Toncenter v3 nft/collections, nft/items filtering, walletStates, message_hash_norm, and v2 estimateFee destination_fees', async () => {
    anvil = await startTonAnvil({ accounts: 3, balanceTon: 100 });
    const engine = anvil.server.engine;
    const alice = anvil.wallets[0];
    const bob = anvil.wallets[1];

    const colA = await engine.deployMockNftCollection({ name: 'Col A', ownerAddress: alice.address });
    const colB = await engine.deployMockNftCollection({ name: 'Col B', ownerAddress: bob.address });
    await engine.mintMockNft(Address.parse(colA.address), alice.address, { name: 'A0' });
    await engine.mintMockNft(Address.parse(colA.address), alice.address, { name: 'A1' });
    await engine.mintMockNft(Address.parse(colA.address), bob.address, { name: 'A2' });
    await engine.mintMockNft(Address.parse(colB.address), alice.address, { name: 'B0' });

    const colsAll = (await fetch(`${anvil.toncenterV3Url}/nft/collections`).then((r) =>
      r.json(),
    )) as { nft_collections: Array<{ address: string; owner_address: string }> };
    assert.equal(colsAll.nft_collections.length, 2);

    const colsByOwner = (await fetch(
      `${anvil.toncenterV3Url}/nft/collections?owner_address=${encodeURIComponent(bob.rawAddress)}`,
    ).then((r) => r.json())) as { nft_collections: Array<{ address: string }> };
    assert.equal(colsByOwner.nft_collections.length, 1);
    assert.equal(colsByOwner.nft_collections[0].address, colB.address);

    const itemsAnd = (await fetch(
      `${anvil.toncenterV3Url}/nft/items?owner_address=${encodeURIComponent(alice.rawAddress)}&collection_address=${encodeURIComponent(colA.address)}&limit=1&offset=1`,
    ).then((r) => r.json())) as {
      nft_items: Array<{ owner_address: string; collection_address: string; content: { name: string } }>;
    };
    assert.equal(itemsAnd.nft_items.length, 1);
    assert.equal(itemsAnd.nft_items[0].owner_address, alice.rawAddress);
    assert.equal(itemsAnd.nft_items[0].collection_address, colA.address);
    assert.equal(itemsAnd.nft_items[0].content.name, 'A1');

    const walletStates = (await fetch(
      `${anvil.toncenterV3Url}/walletStates?address=${encodeURIComponent(alice.rawAddress)}&address=${encodeURIComponent(colA.address)}`,
    ).then((r) => r.json())) as {
      wallets: Array<{ address: string; is_wallet: boolean; wallet_type: string | null; seqno: number | null }>;
    };
    assert.equal(walletStates.wallets.length, 2);
    assert.equal(walletStates.wallets[0].is_wallet, true);
    assert.equal(walletStates.wallets[0].wallet_type, 'wallet_v4r2');
    assert.equal(typeof walletStates.wallets[0].seqno, 'number');
    assert.equal(walletStates.wallets[1].is_wallet, false);
    assert.equal(walletStates.wallets[1].wallet_type, null);
    assert.equal(walletStates.wallets[1].seqno, null);

    const extCell = buildSignedExternalTransfer({
      wallet: alice,
      globalId: engine.globalId,
      seqno: 0,
      messages: [{ to: bob.address, value: toNano('1'), bounce: false }],
      timeout: engine.getNow() + 300,
    });
    const feeRes = (await fetch(anvil.toncenterV2Url, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        id: 'fee-1',
        jsonrpc: '2.0',
        method: 'estimateFee',
        params: { body: extCell.toBoc().toString('base64') },
      }),
    }).then((r) => r.json())) as {
      ok: boolean;
      result: {
        source_fees: { gas_fee: number };
        destination_fees: Array<{ gas_fee: number; storage_fee: number; fwd_fee: number }>;
      };
    };
    assert.equal(feeRes.ok, true);
    assert.ok(feeRes.result.source_fees.gas_fee >= 0);
    assert.ok(feeRes.result.destination_fees.length >= 1);

    const msgRes = (await fetch(`${anvil.toncenterV3Url}/message`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ boc: extCell.toBoc().toString('base64') }),
    }).then((r) => r.json())) as { message_hash: string; message_hash_norm: string };
    assert.ok(msgRes.message_hash.length > 0);
    assert.equal(msgRes.message_hash_norm, msgRes.message_hash);
  });

  it('supports TonAPI v2 before_lt pagination with next_from=0 exhaustion and POST /v2/blockchain/message batch', async () => {
    anvil = await startTonAnvil({ accounts: 3, balanceTon: 100 });
    const engine = anvil.server.engine;
    const alice = anvil.wallets[0];
    const bob = anvil.wallets[1];
    const carol = anvil.wallets[2];

    const boc1 = buildSignedExternalTransfer({
      wallet: alice,
      globalId: engine.globalId,
      seqno: 0,
      messages: [{ to: bob.address, value: toNano('1'), bounce: false }],
      timeout: engine.getNow() + 300,
    })
      .toBoc()
      .toString('base64');

    const boc2 = buildSignedExternalTransfer({
      wallet: alice,
      globalId: engine.globalId,
      seqno: 1,
      messages: [{ to: carol.address, value: toNano('2'), bounce: false }],
      timeout: engine.getNow() + 300,
    })
      .toBoc()
      .toString('base64');

    const batchResp = await fetch(`${anvil.tonapiUrl}/v2/blockchain/message`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ batch: [boc1, boc2] }),
    });
    assert.equal(batchResp.status, 200);

    const page1 = (await fetch(
      `${anvil.tonapiUrl}/v2/accounts/${encodeURIComponent(alice.rawAddress)}/events?limit=1`,
    ).then((r) => r.json())) as { events: Array<{ event_id: string; lt: number }>; next_from: number };
    assert.equal(page1.events.length, 1);
    assert.ok(page1.next_from > 0);

    const page2 = (await fetch(
      `${anvil.tonapiUrl}/v2/accounts/${encodeURIComponent(alice.rawAddress)}/events?limit=1&before_lt=${page1.next_from}`,
    ).then((r) => r.json())) as { events: Array<{ event_id: string; lt: number }>; next_from: number };
    assert.equal(page2.events.length, 1);
    assert.notEqual(page2.events[0].event_id, page1.events[0].event_id);
    assert.equal(page2.next_from, 0);
  });

  it('verifies TonConnect v2 signData Ed25519 signatures for text/binary/cell, validUntil, maxMessages, and clean stop with open SSE clients', async () => {
    anvil = await startTonAnvil({
      accounts: 2,
      walletVersion: 'v4r2',
      autoApprove: true,
      dappUrl: 'https://demo.ton.local',
    });
    const wallet = anvil.wallets[0];
    const bob = anvil.wallets[1];
    const pubKey = Buffer.from(wallet.publicKeyHex, 'hex');

    const callInjectedRpc = async (method: string, params: string[]) =>
      fetch(`${anvil!.url}/tonconnect/injected/rpc`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ id: '1', method, params }),
      }).then(
        (r) =>
          r.json() as Promise<{
            result?: { signature: string; address: string; timestamp: number; domain: string; payload: unknown };
            error?: { code: number; message: string };
          }>,
      );

    const textPayload = { type: 'text', text: 'Hello TON Anvil v0.4.0' };
    const textResp = await callInjectedRpc('signData', [JSON.stringify(textPayload)]);
    assert.ok(textResp.result);
    {
      const { signature, timestamp, domain } = textResp.result;
      assert.equal(domain, 'demo.ton.local');
      const wcBE = Buffer.alloc(4);
      wcBE.writeInt32BE(wallet.address.workChain, 0);
      const domainBuf = Buffer.from(domain, 'utf8');
      const domainLenBE = Buffer.alloc(4);
      domainLenBE.writeUInt32BE(domainBuf.length, 0);
      const tsBE = Buffer.alloc(8);
      tsBE.writeBigUInt64BE(BigInt(timestamp), 0);
      const dataBuf = Buffer.from(textPayload.text, 'utf8');
      const dataLenBE = Buffer.alloc(4);
      dataLenBE.writeUInt32BE(dataBuf.length, 0);
      const digest = createHash('sha256')
        .update(
          Buffer.concat([
            Buffer.from([0xff, 0xff]),
            Buffer.from('ton-connect/sign-data/', 'utf8'),
            wcBE,
            wallet.address.hash,
            domainLenBE,
            domainBuf,
            tsBE,
            Buffer.from('txt', 'utf8'),
            dataLenBE,
            dataBuf,
          ]),
        )
        .digest();
      assert.equal(signVerify(digest, Buffer.from(signature, 'base64'), pubKey), true);
    }

    const binBytes = Buffer.from([0xde, 0xad, 0xbe, 0xef]);
    const binPayload = { type: 'binary', bytes: binBytes.toString('base64') };
    const binResp = await callInjectedRpc('signData', [JSON.stringify(binPayload)]);
    assert.ok(binResp.result);
    {
      const { signature, timestamp, domain } = binResp.result;
      const wcBE = Buffer.alloc(4);
      wcBE.writeInt32BE(wallet.address.workChain, 0);
      const domainBuf = Buffer.from(domain, 'utf8');
      const domainLenBE = Buffer.alloc(4);
      domainLenBE.writeUInt32BE(domainBuf.length, 0);
      const tsBE = Buffer.alloc(8);
      tsBE.writeBigUInt64BE(BigInt(timestamp), 0);
      const dataLenBE = Buffer.alloc(4);
      dataLenBE.writeUInt32BE(binBytes.length, 0);
      const digest = createHash('sha256')
        .update(
          Buffer.concat([
            Buffer.from([0xff, 0xff]),
            Buffer.from('ton-connect/sign-data/', 'utf8'),
            wcBE,
            wallet.address.hash,
            domainLenBE,
            domainBuf,
            tsBE,
            Buffer.from('bin', 'utf8'),
            dataLenBE,
            binBytes,
          ]),
        )
        .digest();
      assert.equal(signVerify(digest, Buffer.from(signature, 'base64'), pubKey), true);
    }

    const innerCell = beginCell().storeUint(0x12345678, 32).storeUint(99, 64).endCell();
    const cellPayload = {
      type: 'cell',
      schema: 'ping#12345678 nonce:uint64 = Ping;',
      cell: innerCell.toBoc().toString('base64'),
    };
    const cellResp = await callInjectedRpc('signData', [JSON.stringify(cellPayload)]);
    assert.ok(cellResp.result);
    {
      const { signature, timestamp, domain } = cellResp.result;
      const digest = beginCell()
        .storeUint(0x75569022, 32)
        .storeUint(crc32(cellPayload.schema), 32)
        .storeUint(BigInt(timestamp), 64)
        .storeAddress(wallet.address)
        .storeStringRefTail(domain)
        .storeRef(Cell.fromBase64(cellPayload.cell))
        .endCell()
        .hash();
      assert.equal(signVerify(digest, Buffer.from(signature, 'base64'), pubKey), true);
    }

    const expiredResp = await callInjectedRpc('sendTransaction', [
      JSON.stringify({
        valid_until: anvil.server.engine.getNow() - 60,
        messages: [{ address: bob.friendlyAddress, amount: '10000000' }],
      }),
    ]);
    assert.equal(expiredResp.error?.code, 400);
    assert.match(expiredResp.error?.message ?? '', /expired/i);

    const tooManyResp = await callInjectedRpc('sendTransaction', [
      JSON.stringify({
        valid_until: anvil.server.engine.getNow() + 300,
        messages: Array.from({ length: 5 }, () => ({
          address: bob.friendlyAddress,
          amount: '10000000',
        })),
      }),
    ]);
    assert.equal(tooManyResp.error?.code, 400);
    assert.match(tooManyResp.error?.message ?? '', /Invalid messages count/i);

    const bridgeSse = await openSseStream(`${anvil.url}/bridge/events?client_id=test-sse-client`);
    const tonApiSse = await openSseStream(`${anvil.url}/v2/sse/accounts/transactions?accounts=ALL`);
    bridgeSse.res.resume();
    tonApiSse.res.resume();

    const stopStart = Date.now();
    await anvil.stop();
    anvil = null;
    assert.ok(Date.now() - stopStart < 3000);
    bridgeSse.req.destroy();
    tonApiSse.req.destroy();
  });

  it('exposes Trace & Gas Debugger fields in anvil_stateSummary, is_premium in TMA initData, and parses enabled=false query param', async () => {
    anvil = await startTonAnvil({ accounts: 2, balanceTon: 100, autoApprove: true });
    const engine = anvil.server.engine;
    const alice = anvil.wallets[0];
    const bob = anvil.wallets[1];

    const extBoc = buildSignedExternalTransfer({
      wallet: alice,
      globalId: engine.globalId,
      seqno: 0,
      messages: [
        {
          to: bob.address,
          value: toNano('1'),
          bounce: false,
          body: beginCell().storeUint(0, 32).storeStringTail('debugger-check').endCell(),
        },
      ],
      timeout: engine.getNow() + 300,
    }).toBoc();
    await engine.sendExternalMessage(extBoc);

    const summaryResp = (await fetch(`${anvil.url}/_dev/anvil_stateSummary`).then((r) => r.json())) as {
      ok: boolean;
      result: {
        traces: Array<{
          transactions: Array<{
            inMsgOpcode: string | null;
            opcodeLabel: string | null;
            gasUsed: string;
            storageFee: string;
            computeExitCodeLabel: string;
          }>;
        }>;
      };
    };
    assert.equal(summaryResp.ok, true);
    const txs = summaryResp.result.traces[0]?.transactions ?? [];
    assert.ok(txs.length >= 2);
    const commentTx = txs.find((t) => t.inMsgOpcode === '0x00000000') ?? txs[0];
    assert.ok('inMsgOpcode' in commentTx);
    assert.ok('opcodeLabel' in commentTx);
    assert.equal(typeof commentTx.gasUsed, 'string');
    assert.equal(typeof commentTx.storageFee, 'string');
    assert.equal(typeof commentTx.computeExitCodeLabel, 'string');
    assert.ok(commentTx.computeExitCodeLabel.length > 0);

    const botToken = '999999:PREMIUM_TEST_TOKEN';
    const tmaResp = (await fetch(`${anvil.url}/_dev/anvil_generateTmaInitData`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        botToken,
        user: { id: 777, first_name: 'Premium', username: 'pro_user', is_premium: true },
      }),
    }).then((r) => r.json())) as { ok: boolean; result: { initData: string } };
    assert.equal(tmaResp.ok, true);
    const params = new URLSearchParams(tmaResp.result.initData);
    const parsedUser = JSON.parse(params.get('user') ?? '{}') as { is_premium?: boolean };
    assert.equal(parsedUser.is_premium, true);

    const hash = params.get('hash');
    const checkPairs: Array<[string, string]> = [];
    for (const [k, v] of params.entries()) {
      if (k !== 'hash') checkPairs.push([k, v]);
    }
    checkPairs.sort((a, b) => a[0].localeCompare(b[0]));
    const dataCheckString = checkPairs.map(([k, v]) => `${k}=${v}`).join('\n');
    const secretKey = createHmac('sha256', 'WebAppData').update(botToken).digest();
    const expectedHash = createHmac('sha256', secretKey).update(dataCheckString).digest('hex');
    assert.equal(hash, expectedHash);

    const disableResp = (await fetch(`${anvil.url}/_dev/anvil_setAutoApprove?enabled=false`).then((r) =>
      r.json(),
    )) as { ok: boolean; result: { autoApprove: boolean } };
    assert.equal(disableResp.ok, true);
    assert.equal(disableResp.result.autoApprove, false);
    assert.equal(anvil.server.bridge.isAutoApprove(), false);

    const enableResp = (await fetch(`${anvil.url}/_dev/anvil_setAutoApprove?enabled=true`).then((r) =>
      r.json(),
    )) as { ok: boolean; result: { autoApprove: boolean } };
    assert.equal(enableResp.result.autoApprove, true);
    assert.equal(anvil.server.bridge.isAutoApprove(), true);
  });

  it('validates CLI parseArgs for invalid ports, inline --flag=value syntax, and --save-on-exit', () => {
    assert.throws(() => parseArgs(['--port', 'abc']), /Invalid integer value for --port/);
    assert.throws(() => parseArgs(['--port=99999']), /Value for --port must be <= 65535/);

    const parsed = parseArgs([
      '--port=8090',
      '--accounts=5',
      '--auto-approve=false',
      '--dapp-url=http://localhost:3000',
      '--save-on-exit',
      './snapshots/state.json',
    ]);
    assert.equal(parsed.port, 8090);
    assert.equal(parsed.accounts, 5);
    assert.equal(parsed.autoApprove, false);
    assert.equal(parsed.dappUrl, 'http://localhost:3000');
    assert.equal(parsed.saveOnExit, './snapshots/state.json');
  });
});
