import { describe, it, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import { createHash, createHmac } from 'node:crypto';
import { Address, toNano } from '@ton/core';
import { signVerify } from '@ton/crypto';
import { TonApiClient } from '@ton-api/client';
import nacl from 'tweetnacl';
import { startTonAnvil, type TonAnvilTestHarness } from '../testing/index.js';
import { attachTonAnvilToPage } from '../testing/playwright.js';

function encryptForBridge(msg: unknown, receiverPubHex: string, senderSecKey: Uint8Array): string {
  const nonce = nacl.randomBytes(nacl.box.nonceLength);
  const bytes = new TextEncoder().encode(JSON.stringify(msg));
  const boxed = nacl.box(bytes, nonce, Buffer.from(receiverPubHex, 'hex'), senderSecKey);
  const combined = new Uint8Array(nonce.length + boxed.length);
  combined.set(nonce, 0);
  combined.set(boxed, nonce.length);
  return Buffer.from(combined).toString('base64');
}

function decryptFromBridge(b64: string, senderPubHex: string, receiverSecKey: Uint8Array): unknown {
  const raw = Buffer.from(b64, 'base64');
  const nonce = raw.subarray(0, nacl.box.nonceLength);
  const ciphertext = raw.subarray(nacl.box.nonceLength);
  const opened = nacl.box.open(
    ciphertext,
    nonce,
    Buffer.from(senderPubHex, 'hex'),
    receiverSecKey,
  );
  assert.ok(opened, 'NaCl box decryption must succeed');
  return JSON.parse(new TextDecoder().decode(opened));
}

describe('Local TonConnect v2 Bridge, ton_proof, Playwright helper, and Acton companion mode', () => {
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

  it('completes encrypted NaCl TonConnect handshake with verifiable ton_proof and sendTransaction', async () => {
    anvil = await startTonAnvil({ accounts: 3, balanceTon: 100, autoApprove: true });
    const w0 = anvil.wallets[0];
    const w1 = anvil.wallets[1];

    // Simulate dApp side SessionCrypto keypair.
    const dappKp = nacl.box.keyPair();
    const dappClientId = Buffer.from(dappKp.publicKey).toString('hex');

    // Open SSE stream before wallet connects.
    const ctrl = new AbortController();
    const sseRes = await fetch(`${anvil.bridgeUrl}/events?client_id=${dappClientId}`, {
      signal: ctrl.signal,
    });
    assert.equal(sseRes.status, 200);
    const reader = sseRes.body!.getReader();
    const decoder = new TextDecoder();
    await reader.read(); // heartbeat

    const proofPayload = 'login-challenge-42';
    const tcLink =
      `tc://?v=2&id=${dappClientId}&r=` +
      encodeURIComponent(
        JSON.stringify({
          manifestUrl: `${anvil.url}/tonconnect-manifest.json`,
          items: [{ name: 'ton_addr' }, { name: 'ton_proof', payload: proofPayload }],
        }),
      );

    const connectRes = await fetch(`${anvil.url}/tonconnect/connect`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ universalLink: tcLink, walletIndex: 0 }),
    }).then((r) => r.json() as Promise<{ walletClientId: string; address: string }>);

    assert.equal(connectRes.address, w0.rawAddress);

    // Read encrypted connect event from SSE bridge.
    const { value: connectChunk } = await reader.read();
    const connectLine = decoder
      .decode(connectChunk)
      .split('\n')
      .find((l) => l.startsWith('data: '));
    assert.ok(connectLine);
    const bridgeMsg = JSON.parse(connectLine.slice('data: '.length)) as {
      from: string;
      message: string;
    };
    const connectEvent = decryptFromBridge(
      bridgeMsg.message,
      bridgeMsg.from,
      dappKp.secretKey,
    ) as {
      event: string;
      payload: {
        items: Array<{
          name: string;
          address?: string;
          publicKey?: string;
          proof?: {
            timestamp: number;
            domain: { lengthBytes: number; value: string };
            payload: string;
            signature: string;
          };
        }>;
      };
    };

    assert.equal(connectEvent.event, 'connect');
    const addrItem = connectEvent.payload.items.find((i) => i.name === 'ton_addr');
    const proofItem = connectEvent.payload.items.find((i) => i.name === 'ton_proof');
    assert.equal(addrItem?.address, w0.rawAddress);
    assert.ok(proofItem?.proof);

    // Cryptographically verify Ed25519 ton_proof signature per TonConnect v2 spec.
    const addr = Address.parse(w0.rawAddress);
    const wcBuf = Buffer.alloc(4);
    wcBuf.writeInt32BE(addr.workChain, 0);
    const domBuf = Buffer.from(proofItem.proof.domain.value, 'utf8');
    const domLen = Buffer.alloc(4);
    domLen.writeUInt32LE(domBuf.length, 0);
    const tsBuf = Buffer.alloc(8);
    tsBuf.writeBigUInt64LE(BigInt(proofItem.proof.timestamp), 0);
    const mHash = createHash('sha256')
      .update(
        Buffer.concat([
          Buffer.from('ton-proof-item-v2/', 'utf8'),
          wcBuf,
          addr.hash,
          domLen,
          domBuf,
          tsBuf,
          Buffer.from(proofItem.proof.payload, 'utf8'),
        ]),
      )
      .digest();
    const fullHash = createHash('sha256')
      .update(Buffer.concat([Buffer.from([0xff, 0xff]), Buffer.from('ton-connect', 'utf8'), mHash]))
      .digest();
    const verified = signVerify(
      fullHash,
      Buffer.from(proofItem.proof.signature, 'base64'),
      Buffer.from(w0.publicKeyHex, 'hex'),
    );
    assert.equal(verified, true);

    // Send encrypted sendTransaction over bridge and confirm on-chain balance update.
    const txRpc = {
      id: '7',
      method: 'sendTransaction',
      params: [
        JSON.stringify({
          valid_until: anvil.server.engine.getNow() + 300,
          messages: [{ address: w1.rawAddress, amount: toNano('4').toString() }],
        }),
      ],
    };
    const encTx = encryptForBridge(txRpc, connectRes.walletClientId, dappKp.secretKey);
    const postRes = await fetch(
      `${anvil.bridgeUrl}/message?client_id=${dappClientId}&to=${connectRes.walletClientId}&ttl=300`,
      { method: 'POST', body: encTx },
    );
    assert.equal(postRes.status, 200);

    const { value: txChunk } = await reader.read();
    const txLine = decoder
      .decode(txChunk)
      .split('\n')
      .find((l) => l.startsWith('data: '));
    assert.ok(txLine);
    const txBridgeMsg = JSON.parse(txLine.slice('data: '.length)) as {
      from: string;
      message: string;
    };
    const txResp = decryptFromBridge(txBridgeMsg.message, txBridgeMsg.from, dappKp.secretKey) as {
      id: string;
      result?: string;
    };
    assert.equal(txResp.id, '7');
    assert.ok(txResp.result && txResp.result.length > 10);

    const w1After = await anvil.server.engine.getAccount(w1.address);
    assert.ok(w1After.balance > toNano('103.5'));
    ctrl.abort();
  });

  it('queues manual approvals, supports rejection, injected JS bridge, and Playwright TMA helper', async () => {
    anvil = await startTonAnvil({ accounts: 2, balanceTon: 100, autoApprove: false });
    const w1 = anvil.wallets[1];

    // Send via injected RPC without auto-approve -> should queue pending request.
    const rpcPromise = fetch(`${anvil.url}/tonconnect/injected/rpc`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        id: '99',
        method: 'sendTransaction',
        params: [JSON.stringify({ messages: [{ address: w1.rawAddress, amount: toNano('2').toString() }] })],
      }),
    }).then((r) => r.json() as Promise<{ id: string; error?: { code: number; message: string } }>);

    // Wait briefly for pending request to appear.
    await new Promise((r) => setTimeout(r, 50));
    const pending = anvil.server.bridge.listPendingRequests();
    assert.equal(pending.length, 1);
    assert.equal(pending[0].emulationPreview?.success, true);

    await anvil.server.bridge.rejectRequest(pending[0].id, 'Rejected by test');
    const rejectedResp = await rpcPromise;
    assert.equal(rejectedResp.error?.code, 300);

    // Verify manifest, wallets list, and Workbench UI endpoints.
    const manifest = await fetch(anvil.manifestUrl).then(
      (r) => r.json() as Promise<{ name: string; url: string }>,
    );
    assert.equal(manifest.name, 'TON Anvil Local dApp');

    const html = await fetch(`${anvil.url}/`).then((r) => r.text());
    assert.ok(html.includes('ton-anvil Workbench'));

    // Verify Playwright page helper and Telegram initData HMAC signature.
    const injectedScripts: string[] = [];
    let routedManifest = false;
    await attachTonAnvilToPage(
      {
        async addInitScript(s) {
          injectedScripts.push(String(s));
        },
        async route(_u, _h) {
          routedManifest = true;
        },
      },
      anvil,
      { tma: { botToken: '999:SECRET_TEST_TOKEN', userId: 12345, username: 'ton_dev' } },
    );
    assert.equal(injectedScripts.length, 2);
    assert.equal(routedManifest, true);

    const initData = anvil.createTmaInitData({
      botToken: '999:SECRET_TEST_TOKEN',
      userId: 12345,
      username: 'ton_dev',
    });
    const params = new URLSearchParams(initData);
    const hash = params.get('hash');
    params.delete('hash');
    const checkStr = Array.from(params.entries())
      .sort((a, b) => a[0].localeCompare(b[0]))
      .map(([k, v]) => `${k}=${v}`)
      .join('\n');
    const secret = createHmac('sha256', 'WebAppData').update('999:SECRET_TEST_TOKEN').digest();
    const expected = createHmac('sha256', secret).update(checkStr).digest('hex');
    assert.equal(hash, expected);
  });

  it('proxies TonAPI v2 calls in Acton companion (--upstream) mode', async () => {
    anvil = await startTonAnvil({ accounts: 2, balanceTon: 77 });
    companion = await startTonAnvil({ upstream: anvil.url, accounts: 2 });

    assert.equal(companion.server.engine.mode, 'upstream');
    const api = new TonApiClient({ baseUrl: companion.tonapiUrl });
    const acc = await api.accounts.getAccount(anvil.wallets[0].address);
    assert.equal(acc.balance, toNano('77'));
    assert.equal(acc.status, 'active');
  });
});
