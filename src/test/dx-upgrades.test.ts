import { describe, it, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { createHash } from 'node:crypto';
import { fileURLToPath } from 'node:url';
import path from 'node:path';
import { Address } from '@ton/core';
import { signVerify } from '@ton/crypto';
import {
  anvilTonConnectOptions,
  getAnvilUiWallet,
  loadAnvilWalletScript,
} from '../client.js';
import { IpfsPayloadTooLargeError, LocalIpfsStore } from '../api/ipfs.js';
import { startTonAnvil, type TonAnvilTestHarness } from '../testing/index.js';

function verifyTonProofSignature(
  rawAddress: string,
  publicKeyHex: string,
  proof: {
    timestamp: number;
    domain: { lengthBytes: number; value: string };
    payload: string;
    signature: string;
  },
): boolean {
  const addr = Address.parse(rawAddress);
  const wcBuf = Buffer.alloc(4);
  wcBuf.writeInt32BE(addr.workChain, 0);
  const domBuf = Buffer.from(proof.domain.value, 'utf8');
  const domLen = Buffer.alloc(4);
  domLen.writeUInt32LE(domBuf.length, 0);
  const tsBuf = Buffer.alloc(8);
  tsBuf.writeBigUInt64LE(BigInt(proof.timestamp), 0);
  const mHash = createHash('sha256')
    .update(
      Buffer.concat([
        Buffer.from('ton-proof-item-v2/', 'utf8'),
        wcBuf,
        addr.hash,
        domLen,
        domBuf,
        tsBuf,
        Buffer.from(proof.payload, 'utf8'),
      ]),
    )
    .digest();
  const fullHash = createHash('sha256')
    .update(Buffer.concat([Buffer.from([0xff, 0xff]), Buffer.from('ton-connect', 'utf8'), mHash]))
    .digest();
  return signVerify(
    fullHash,
    Buffer.from(proof.signature, 'base64'),
    Buffer.from(publicKeyHex, 'hex'),
  );
}

describe('DX upgrades: UI wallet, dynamic ton_proof origin, proof readout, --print-env, and mock IPFS', () => {
  let anvil: TonAnvilTestHarness | null = null;

  afterEach(async () => {
    if (anvil) {
      await anvil.stop();
      anvil = null;
    }
  });

  it('serves /tonconnect-ui-wallet.json and exports ton-anvil/client helpers', async () => {
    anvil = await startTonAnvil({ accounts: 2 });

    const res = await fetch(`${anvil.url}/tonconnect-ui-wallet.json`);
    assert.equal(res.status, 200);
    const uiWallet = (await res.json()) as Record<string, unknown>;
    assert.deepEqual(uiWallet, {
      appName: 'tonAnvilWallet',
      name: 'TON Anvil Wallet',
      imageUrl: `${anvil.url}/icon.svg`,
      aboutUrl: anvil.url,
      universalLink: `${anvil.url}/tonconnect/open`,
      bridgeUrl: `${anvil.url}/bridge`,
      jsBridgeKey: 'tonAnvilWallet',
      platforms: ['chrome', 'firefox', 'safari', 'linux', 'macos', 'windows', 'ios', 'android'],
    });

    assert.deepEqual(getAnvilUiWallet(`${anvil.url}/`), uiWallet);

    await loadAnvilWalletScript(anvil.url);
    const tcOpts = await anvilTonConnectOptions(anvil.url);
    assert.deepEqual(tcOpts, {
      walletsListConfiguration: {
        includeWallets: [uiWallet],
      },
    });
  });

  it('resolves dynamic manifest origin in priority order and signs verifiable ton_proof for dApp host', async () => {
    anvil = await startTonAnvil({ accounts: 2, dappUrl: 'http://localhost:3000' });

    const fromDefault = await fetch(anvil.manifestUrl).then(
      (r) => r.json() as Promise<{ url: string }>,
    );
    assert.equal(fromDefault.url, 'http://localhost:3000');

    const fromQuery = await fetch(
      `${anvil.manifestUrl}?origin=${encodeURIComponent('https://launch.example:8443')}`,
      { headers: { Origin: 'http://ignored-header.local:5173' } },
    ).then((r) => r.json() as Promise<{ url: string }>);
    assert.equal(fromQuery.url, 'https://launch.example:8443');

    const invalidQuery = await fetch(
      `${anvil.manifestUrl}?origin=${encodeURIComponent('javascript:alert(1)')}`,
    ).then((r) => r.json() as Promise<{ url: string }>);
    assert.equal(invalidQuery.url, 'http://localhost:3000');

    const connectEv = await fetch(`${anvil.url}/tonconnect/injected/connect`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        manifestUrl: anvil.manifestUrl,
        items: [{ name: 'ton_addr' }, { name: 'ton_proof', payload: 'nonce-abc-123' }],
      }),
    }).then(
      (r) =>
        r.json() as Promise<{
          payload: {
            items: Array<{
              name: string;
              address?: string;
              proof?: {
                timestamp: number;
                domain: { lengthBytes: number; value: string };
                payload: string;
                signature: string;
              };
            }>;
          };
        }>,
    );

    const proofItem = connectEv.payload.items.find((i) => i.name === 'ton_proof');
    assert.ok(proofItem?.proof);
    assert.equal(proofItem.proof.domain.value, 'localhost:3000');
    assert.equal(
      verifyTonProofSignature(
        anvil.wallets[0].rawAddress,
        anvil.wallets[0].publicKeyHex,
        proofItem.proof,
      ),
      true,
    );

    const queryConnectEv = await fetch(`${anvil.url}/tonconnect/injected/connect`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        manifestUrl: `${anvil.manifestUrl}?origin=http://custom.local:4000`,
        items: [{ name: 'ton_addr' }, { name: 'ton_proof', payload: 'nonce-custom' }],
      }),
    }).then(
      (r) =>
        r.json() as Promise<{
          payload: {
            items: Array<{
              name: string;
              proof?: {
                timestamp: number;
                domain: { lengthBytes: number; value: string };
                payload: string;
                signature: string;
              };
            }>;
          };
        }>,
    );
    const customProof = queryConnectEv.payload.items.find((i) => i.name === 'ton_proof')?.proof;
    assert.ok(customProof);
    assert.equal(customProof.domain.value, 'custom.local:4000');
    assert.equal(
      verifyTonProofSignature(
        anvil.wallets[0].rawAddress,
        anvil.wallets[0].publicKeyHex,
        customProof,
      ),
      true,
    );

    await anvil.stop();
    anvil = await startTonAnvil({ accounts: 2 });

    const fromHeader = await fetch(anvil.manifestUrl, {
      headers: { Origin: 'http://localhost:5173' },
    }).then((r) => r.json() as Promise<{ url: string }>);
    assert.equal(fromHeader.url, 'http://localhost:5173');

    const headerConnectEv = await fetch(`${anvil.url}/tonconnect/injected/connect`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Origin: 'http://localhost:5173',
      },
      body: JSON.stringify({
        manifestUrl: anvil.manifestUrl,
        items: [{ name: 'ton_addr' }, { name: 'ton_proof', payload: 'nonce-header' }],
      }),
    }).then(
      (r) =>
        r.json() as Promise<{
          payload: {
            items: Array<{
              name: string;
              proof?: {
                timestamp: number;
                domain: { lengthBytes: number; value: string };
                payload: string;
                signature: string;
              };
            }>;
          };
        }>,
    );
    const headerProof = headerConnectEv.payload.items.find((i) => i.name === 'ton_proof')?.proof;
    assert.ok(headerProof);
    assert.equal(headerProof.domain.value, 'localhost:5173');
  });

  it('tracks signed ton_proof metadata in /_dev state, SSE stream, and Workbench UI', async () => {
    anvil = await startTonAnvil({ accounts: 2, dappUrl: 'http://localhost:3000' });

    const ctrl = new AbortController();
    const sseRes = await fetch(`${anvil.url}/_dev/events`, { signal: ctrl.signal });
    assert.equal(sseRes.status, 200);
    const reader = sseRes.body!.getReader();
    const decoder = new TextDecoder();
    await reader.read();

    await fetch(`${anvil.url}/tonconnect/injected/connect`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        manifestUrl: anvil.manifestUrl,
        items: [{ name: 'ton_addr' }, { name: 'ton_proof', payload: 'sse-proof-payload' }],
      }),
    });

    const { value: chunk } = await reader.read();
    const text = decoder.decode(chunk);
    assert.ok(text.includes('"kind":"ton_proof"'));
    assert.ok(text.includes('"domain":"localhost:3000"'));
    assert.ok(text.includes('"payload":"sse-proof-payload"'));
    ctrl.abort();

    const summary = await fetch(`${anvil.url}/_dev/anvil_stateSummary`).then(
      (r) =>
        r.json() as Promise<{
          ok: boolean;
          result: {
            signedTonProofs: Array<{
              address: string;
              domain: string;
              timestamp: number;
              payload: string;
              at: number;
            }>;
          };
        }>,
    );
    assert.equal(summary.ok, true);
    assert.equal(summary.result.signedTonProofs.length, 1);
    assert.equal(summary.result.signedTonProofs[0].domain, 'localhost:3000');
    assert.equal(summary.result.signedTonProofs[0].payload, 'sse-proof-payload');
    assert.equal(summary.result.signedTonProofs[0].address, anvil.wallets[0].rawAddress);

    const html = await fetch(`${anvil.url}/`).then((r) => r.text());
    assert.ok(html.includes('Signed ton_proof'));
    assert.ok(html.includes('Copy .env'));
    assert.ok(html.includes('copyEnvBlock'));
  });

  it('prints ready-to-paste env lines when started with --print-env', async () => {
    const cliPath = path.resolve(
      path.dirname(fileURLToPath(import.meta.url)),
      '../cli.js',
    );
    const child = spawn(
      process.execPath,
      [cliPath, '--port', '0', '--quiet', '--print-env', '--accounts', '2'],
      { stdio: ['ignore', 'pipe', 'pipe'] },
    );

    const output = await new Promise<string>((resolve, reject) => {
      let stdout = '';
      let stderr = '';
      const timer = setTimeout(() => {
        child.kill();
        reject(new Error(`CLI timed out. stdout=${stdout} stderr=${stderr}`));
      }, 10_000);

      child.stdout.on('data', (chunk: Buffer) => {
        stdout += chunk.toString('utf8');
        if (stdout.includes('WALLET_1=')) {
          clearTimeout(timer);
          resolve(stdout);
        }
      });
      child.stderr.on('data', (chunk: Buffer) => {
        stderr += chunk.toString('utf8');
      });
      child.once('error', (err) => {
        clearTimeout(timer);
        reject(err);
      });
      child.once('exit', (code) => {
        if (!stdout.includes('WALLET_1=')) {
          clearTimeout(timer);
          reject(new Error(`CLI exited early (${code}). stdout=${stdout} stderr=${stderr}`));
        }
      });
    });

    child.kill();

    assert.match(output, /^TON_ENDPOINT=http:\/\/127\.0\.0\.1:\d+\/api\/v2\/jsonRPC$/m);
    assert.match(output, /^TON_V3_ENDPOINT=http:\/\/127\.0\.0\.1:\d+\/api\/v3$/m);
    assert.match(output, /^TON_ANVIL_URL=http:\/\/127\.0\.0\.1:\d+$/m);
    assert.match(output, /^WALLET_0=\S+$/m);
    assert.match(output, /^WALLET_1=\S+$/m);
  });

  it('pins JSON and multipart binary files via POST /ipfs/add and serves GET /ipfs/:cid', async () => {
    anvil = await startTonAnvil({ accounts: 1 });

    const metadata = JSON.stringify({ name: 'Launchpad Pass #1', image: 'ipfs://demo' });
    const addJsonRes = await fetch(`${anvil.url}/ipfs/add`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: metadata,
    });
    assert.equal(addJsonRes.status, 200);
    const jsonPinned = (await addJsonRes.json()) as {
      cid: string;
      url: string;
      size: number;
      contentType: string;
      sha256: string;
    };
    assert.ok(jsonPinned.cid.startsWith('bafk'));
    assert.equal(jsonPinned.url, `${anvil.url}/ipfs/${jsonPinned.cid}`);
    assert.equal(jsonPinned.size, Buffer.byteLength(metadata));
    assert.equal(jsonPinned.contentType, 'application/json');
    assert.equal(
      jsonPinned.sha256,
      createHash('sha256').update(metadata).digest('hex'),
    );

    const dupRes = await fetch(`${anvil.url}/ipfs/add`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: metadata,
    }).then((r) => r.json() as Promise<{ cid: string }>);
    assert.equal(dupRes.cid, jsonPinned.cid);

    const getJsonRes = await fetch(jsonPinned.url);
    assert.equal(getJsonRes.status, 200);
    assert.equal(getJsonRes.headers.get('content-type'), 'application/json');
    assert.equal(getJsonRes.headers.get('access-control-allow-origin'), '*');
    assert.equal(await getJsonRes.text(), metadata);

    const pngBytes = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0x00, 0xff]);
    const form = new FormData();
    form.append('file', new Blob([pngBytes], { type: 'image/png' }), 'nft.png');
    const addMultipartRes = await fetch(`${anvil.url}/ipfs/add`, {
      method: 'POST',
      body: form,
    });
    assert.equal(addMultipartRes.status, 200);
    const binPinned = (await addMultipartRes.json()) as {
      cid: string;
      url: string;
      size: number;
      contentType: string;
      sha256: string;
    };
    assert.ok(binPinned.cid.startsWith('bafk'));
    assert.equal(binPinned.size, pngBytes.length);
    assert.equal(binPinned.contentType, 'image/png');

    const getBinRes = await fetch(binPinned.url);
    assert.equal(getBinRes.status, 200);
    assert.equal(getBinRes.headers.get('content-type'), 'image/png');
    assert.deepEqual(Buffer.from(await getBinRes.arrayBuffer()), pngBytes);

    const missingRes = await fetch(`${anvil.url}/ipfs/bafkreimissing`);
    assert.equal(missingRes.status, 404);

    const emptyRes = await fetch(`${anvil.url}/ipfs/add`, { method: 'POST', body: '' });
    assert.equal(emptyRes.status, 400);

    const store = new LocalIpfsStore({ maxFileBytes: 16, maxTotalBytes: 24 });
    assert.throws(() => store.add(Buffer.alloc(17), 'application/octet-stream'), IpfsPayloadTooLargeError);
    const a = store.add(Buffer.alloc(16, 1), 'application/octet-stream');
    const b = store.add(Buffer.alloc(16, 2), 'application/octet-stream');
    assert.equal(store.get(a.cid), null);
    assert.ok(store.get(b.cid));
  });
});
