#!/usr/bin/env node
import { mkdirSync, realpathSync, renameSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { TonAnvilServer } from './server.js';
import type { TonAnvilOptions, WalletVersion } from './types.js';

type CliOptions = TonAnvilOptions & { help?: boolean; saveOnExit?: string };

function printHelp(): void {
  console.log(`ton-anvil - Local TON dApp & Telegram Mini App harness

Usage:
  ton-anvil [options]

Options:
  --port <n>            HTTP server port (default: 8081)
  --host <addr>         Bind host (default: 127.0.0.1)
  --accounts <n>        Number of deterministic seeded wallets (default: 10)
  --balance <ton>       Initial balance per wallet in TON (default: 10000)
  --wallet <ver>        Wallet contract version: v4r2 | v5r1 (default: v4r2)
  --global-id <id>      Network global ID: -3 (testnet/local) or -239 (mainnet)
  --mnemonic <words>    Custom 24-word seed mnemonic
  --fork <net|url>      Fork state from mainnet, testnet, or TonClient4 URL
  --fork-block <seqno>  Pin fork to a specific masterchain block seqno
  --fork-cache <dir>    Cache forked account states on disk to avoid upstream rate limits
  --upstream <url>      Companion mode: proxy chain execution to acton simulator / Toncenter URL
  --auto-approve        Automatically approve TonConnect sendTransaction/signData requests
  --block-time <ms>     Simulate mainnet confirmation delay in milliseconds (default: 0)
  --load <file>         Restore chain state from exported snapshot JSON file
  --save-on-exit <file> Save chain state snapshot JSON atomically on graceful exit
  --dapp-url <url>      Default dApp origin for /tonconnect-manifest.json and ton_proof
  --print-env           Print ready-to-paste .env lines on startup
  --quiet               Suppress startup banner
  --help, -h            Show this help message
`);
}

function parseIntFlag(flag: string, raw: string, min?: number, max?: number): number {
  if (!/^[+-]?\d+$/.test(raw.trim())) {
    throw new Error(`Invalid integer value for ${flag}: ${raw}`);
  }
  const n = Number(raw);
  if (!Number.isSafeInteger(n)) {
    throw new Error(`Invalid integer value for ${flag}: ${raw}`);
  }
  if (min !== undefined && n < min) {
    throw new Error(`Value for ${flag} must be >= ${min} (got ${n})`);
  }
  if (max !== undefined && n > max) {
    throw new Error(`Value for ${flag} must be <= ${max} (got ${n})`);
  }
  return n;
}

function parseNumberFlag(flag: string, raw: string, min?: number): number {
  if (!raw.trim()) {
    throw new Error(`Invalid numeric value for ${flag}: ${raw}`);
  }
  const n = Number(raw);
  if (!Number.isFinite(n)) {
    throw new Error(`Invalid numeric value for ${flag}: ${raw}`);
  }
  if (min !== undefined && n < min) {
    throw new Error(`Value for ${flag} must be >= ${min} (got ${n})`);
  }
  return n;
}

function parseHttpUrlFlag(flag: string, raw: string): string {
  let parsed: URL;
  try {
    parsed = new URL(raw);
  } catch {
    throw new Error(`Invalid URL for ${flag}: ${raw}`);
  }
  if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
    throw new Error(`Invalid URL protocol for ${flag}: ${parsed.protocol} (expected http: or https:)`);
  }
  return raw;
}

function parseBoolFlagValue(flag: string, inlineVal: string | undefined): boolean {
  if (inlineVal === undefined) return true;
  if (inlineVal === 'true' || inlineVal === '1') return true;
  if (inlineVal === 'false' || inlineVal === '0') return false;
  throw new Error(`Invalid boolean value for ${flag}: ${inlineVal}`);
}

function isFlagLikeToken(token: string, allowNegativeNumber = false): boolean {
  if (token.startsWith('--')) return true;
  if (token.startsWith('-')) {
    if (allowNegativeNumber && /^-\d+(\.\d+)?$/.test(token)) return false;
    return true;
  }
  return false;
}

function formatAnvilEnv(baseUrl: string, wallets: Array<{ friendlyAddress: string }>): string {
  const lines = [
    `TON_ENDPOINT=${baseUrl}/api/v2/jsonRPC`,
    `TON_V3_ENDPOINT=${baseUrl}/api/v3`,
    `TON_ANVIL_URL=${baseUrl}`,
  ];
  if (wallets[0]) lines.push(`WALLET_0=${wallets[0].friendlyAddress}`);
  if (wallets[1]) lines.push(`WALLET_1=${wallets[1].friendlyAddress}`);
  return lines.join('\n');
}

export function parseArgs(argv: string[]): CliOptions {
  const opts: CliOptions = {};
  for (let i = 0; i < argv.length; i++) {
    const rawArg = argv[i];
    let flag = rawArg;
    let inlineValue: string | undefined;
    if (rawArg.startsWith('--')) {
      const eqIdx = rawArg.indexOf('=');
      if (eqIdx !== -1) {
        flag = rawArg.slice(0, eqIdx);
        inlineValue = rawArg.slice(eqIdx + 1);
      }
    }
    const next = (allowNegativeNumber = false): string => {
      if (inlineValue !== undefined) {
        if (inlineValue === '') {
          throw new Error(`Missing value for ${flag}`);
        }
        return inlineValue;
      }
      const v = argv[++i];
      if (v === undefined || v === '' || isFlagLikeToken(v, allowNegativeNumber)) {
        throw new Error(`Missing value for ${flag}`);
      }
      return v;
    };
    switch (flag) {
      case '--help':
      case '-h':
        opts.help = true;
        break;
      case '--port':
        opts.port = parseIntFlag(flag, next(), 0, 65535);
        break;
      case '--host':
        opts.host = next();
        break;
      case '--accounts':
        opts.accounts = parseIntFlag(flag, next(), 1, 1000);
        break;
      case '--balance':
        opts.balanceTon = parseNumberFlag(flag, next(), 0);
        break;
      case '--wallet': {
        const v = next();
        if (v !== 'v4r2' && v !== 'v5r1') {
          throw new Error(`Unsupported wallet version: ${v} (expected v4r2 or v5r1)`);
        }
        opts.walletVersion = v as WalletVersion;
        break;
      }
      case '--global-id':
        opts.globalId = parseIntFlag(flag, next(true));
        break;
      case '--mnemonic':
        opts.mnemonic = next();
        break;
      case '--fork':
        opts.fork = next();
        break;
      case '--fork-block':
        opts.forkBlock = parseIntFlag(flag, next(), 0);
        break;
      case '--fork-cache':
        opts.forkCacheDir = next();
        break;
      case '--upstream':
        opts.upstream = parseHttpUrlFlag(flag, next());
        break;
      case '--auto-approve':
        opts.autoApprove = parseBoolFlagValue(flag, inlineValue);
        break;
      case '--block-time':
        opts.blockTimeMs = parseNumberFlag(flag, next(), 0);
        break;
      case '--load':
        opts.loadSnapshotPath = next();
        break;
      case '--save-on-exit':
        opts.saveOnExit = next();
        break;
      case '--dapp-url':
        opts.dappUrl = parseHttpUrlFlag(flag, next());
        break;
      case '--print-env':
        opts.printEnv = parseBoolFlagValue(flag, inlineValue);
        break;
      case '--quiet':
        opts.quiet = parseBoolFlagValue(flag, inlineValue);
        break;
      default:
        throw new Error(`Unknown flag: ${rawArg}`);
    }
  }
  return opts;
}

async function main(): Promise<void> {
  const opts = parseArgs(process.argv.slice(2));
  if (opts.help) {
    printHelp();
    return;
  }

  const server = await TonAnvilServer.start(opts);
  const wallets = server.engine.getWallets();

  if (!opts.quiet) {
    console.log('');
    console.log(`ton-anvil listening on ${server.url}`);
    console.log(`Mode:          ${server.engine.mode} (network=${server.engine.network}, globalId=${server.engine.globalId})`);
    console.log(`Workbench UI:  ${server.url}/`);
    console.log(`TonAPI v2:     ${server.tonapiUrl}/v2/status`);
    console.log(`Toncenter v2:  ${server.toncenterV2Url}`);
    console.log(`Toncenter v3:  ${server.toncenterV3Url}/masterchainInfo`);
    console.log(`TonConnect:    ${server.bridgeUrl} (auto-approve: ${server.bridge.isAutoApprove() ? 'ON' : 'OFF'})`);
    console.log(`Manifest:      ${server.manifestUrl}`);
    console.log(`UI Wallet:     ${server.url}/tonconnect-ui-wallet.json`);
    console.log(`JS Bridge:     ${server.url}/tonconnect-inject.js`);
    console.log(`Mock IPFS:     ${server.url}/ipfs/add`);
    if (server.bridge.getDefaultDappUrl()) {
      console.log(`dApp Origin:   ${server.bridge.getDefaultDappUrl()}`);
    }
    console.log('');
    console.log('Seeded Accounts:');
    for (const w of wallets) {
      const acc = await server.engine.getAccount(w.address);
      const ton = (Number(acc.balance) / 1e9).toFixed(2);
      console.log(`  (${w.index}) ${w.friendlyAddress} [${w.version}] (${ton} TON)`);
    }
    console.log('');
    console.log(`Wallet #0 Mnemonic: ${wallets[0]?.mnemonic.join(' ')}`);
    console.log('');
  }

  if (opts.printEnv) {
    console.log(formatAnvilEnv(server.url, wallets));
  }

  let shuttingDown = false;
  const shutdown = async () => {
    if (shuttingDown) return;
    shuttingDown = true;
    if (opts.saveOnExit) {
      try {
        const snapshotJson = server.engine.exportSnapshot();
        const targetPath = path.resolve(opts.saveOnExit);
        mkdirSync(path.dirname(targetPath), { recursive: true });
        const tmpPath = `${targetPath}.${process.pid}.tmp`;
        writeFileSync(tmpPath, snapshotJson, 'utf8');
        renameSync(tmpPath, targetPath);
      } catch (err) {
        console.error(
          `Failed to save snapshot on exit: ${err instanceof Error ? err.message : String(err)}`,
        );
      }
    }
    await server.stop();
    process.exit(0);
  };
  process.on('SIGINT', () => void shutdown());
  process.on('SIGTERM', () => void shutdown());
}

function isDirectExecution(): boolean {
  if (!process.argv[1]) return false;
  try {
    const entry = realpathSync(process.argv[1]);
    const self = realpathSync(fileURLToPath(import.meta.url));
    return process.platform === 'win32'
      ? entry.toLowerCase() === self.toLowerCase()
      : entry === self;
  } catch {
    return false;
  }
}

if (isDirectExecution()) {
  main().catch((err) => {
    console.error(err instanceof Error ? err.message : String(err));
    process.exit(1);
  });
}
