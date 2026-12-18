#!/usr/bin/env node
import { TonAnvilServer } from './server.js';
import type { TonAnvilOptions, WalletVersion } from './types.js';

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
  --dapp-url <url>      Default dApp origin for /tonconnect-manifest.json and ton_proof
  --print-env           Print ready-to-paste .env lines on startup
  --quiet               Suppress startup banner
  --help, -h            Show this help message
`);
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

function parseArgs(argv: string[]): TonAnvilOptions & { help?: boolean } {
  const opts: TonAnvilOptions & { help?: boolean } = {};
  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i];
    const next = () => {
      const v = argv[++i];
      if (v === undefined) throw new Error(`Missing value for ${arg}`);
      return v;
    };
    switch (arg) {
      case '--help':
      case '-h':
        opts.help = true;
        break;
      case '--port':
        opts.port = Number(next());
        break;
      case '--host':
        opts.host = next();
        break;
      case '--accounts':
        opts.accounts = Number(next());
        break;
      case '--balance':
        opts.balanceTon = Number(next());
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
        opts.globalId = Number(next());
        break;
      case '--mnemonic':
        opts.mnemonic = next();
        break;
      case '--fork':
        opts.fork = next();
        break;
      case '--fork-block':
        opts.forkBlock = Number(next());
        break;
      case '--fork-cache':
        opts.forkCacheDir = next();
        break;
      case '--upstream':
        opts.upstream = next();
        break;
      case '--auto-approve':
        opts.autoApprove = true;
        break;
      case '--block-time':
        opts.blockTimeMs = Number(next());
        break;
      case '--load':
        opts.loadSnapshotPath = next();
        break;
      case '--dapp-url':
        opts.dappUrl = next();
        break;
      case '--print-env':
        opts.printEnv = true;
        break;
      case '--quiet':
        opts.quiet = true;
        break;
      default:
        throw new Error(`Unknown flag: ${arg}`);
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

  const shutdown = async () => {
    await server.stop();
    process.exit(0);
  };
  process.on('SIGINT', () => void shutdown());
  process.on('SIGTERM', () => void shutdown());
}

main().catch((err) => {
  console.error(err instanceof Error ? err.message : String(err));
  process.exit(1);
});
