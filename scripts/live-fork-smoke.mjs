import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { Address } from '@ton/core';
import { TonAnvilServer } from '../dist/server.js';

// Mainnet Tether USDt Jetton Master.
const MAINNET_USDT = Address.parse('EQCxE6mUtQJKFnGfaROTKOt1lZbDiiX1kCixRv7Nw2Id_sDs');

const cacheDir = mkdtempSync(join(tmpdir(), 'ton-anvil-live-fork-'));
const server = await TonAnvilServer.start({
  port: 0,
  accounts: 2,
  fork: 'mainnet',
  forkCacheDir: cacheDir,
  quiet: true,
});

try {
  const acc = await server.engine.getAccount(MAINNET_USDT);
  assert.equal(acc.status, 'active', `Expected active mainnet USDT contract, got ${acc.status}`);
  const data = await server.engine.runGetMethod(MAINNET_USDT, 'get_jetton_data');
  assert.equal(data.success, true, `get_jetton_data failed with exitCode=${data.exitCode}`);
  assert.equal(data.stack[0]?.type, 'int');
  console.log(`Live mainnet fork OK: USDT totalSupply=${data.stack[0]?.type === 'int' ? data.stack[0].value : 'unknown'}`);
} finally {
  await server.stop();
  rmSync(cacheDir, { recursive: true, force: true });
}
