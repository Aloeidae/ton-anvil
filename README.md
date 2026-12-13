<p align="left">
  <img src="assets/logo.svg" alt="ton-anvil" width="64" height="64" />
</p>

# ton-anvil

[![CI](https://github.com/Aloeidae/ton-anvil/actions/workflows/ci.yml/badge.svg)](https://github.com/Aloeidae/ton-anvil/actions/workflows/ci.yml)

Local TON dApp and Telegram Mini App harness backed by `@ton/sandbox` (WASM TVM). Ships TonAPI v2, Toncenter v2/v3, a real NaCl-encrypted Local TonConnect v2 Bridge + virtual wallet, an embedded Workbench UI, Playwright E2E fixtures, and an Acton companion proxy mode in one cross-platform Node/TypeScript CLI.

[Use Cases](#use-cases) | [Quick Start](#quick-start) | [Endpoints](#endpoints) | [CLI Reference](#cli-reference) | [Testing & Playwright SDK](#testing--playwright-sdk) | [Acton Companion Mode](#acton-companion-mode) | [Repo Map](#repo-map)

## Use Cases

- **Offline dApp & Telegram Mini App development:** Run `@tonconnect/ui-react`, `@ton-api/client`, and `@ton/ton` against `http://127.0.0.1:8081` with zero ngrok tunnels, zero `MANIFEST_NOT_FOUND` errors, and zero testnet flakiness.
- **Native cross-platform local TVM:** Boots in under a second on Windows, macOS, and Linux with no Docker, Java, or WSL required.
- **Deterministic CI & Playwright E2E tests:** Spawn isolated `ton-anvil` instances on ephemeral ports (`port: 0`), auto-approve or reject TonConnect transactions, verify real Ed25519 `ton_proof` signatures, deploy executable TEP-74 Jettons and TEP-62 NFTs (compiled from Tolk 1.5), advance time, and snapshot/revert state between tests.
- **Companion to `acton simulator`:** Run `ton-anvil --upstream http://127.0.0.1:<port>` in front of Acton's simulator to add TonAPI v2 translation, Local TonConnect, and Playwright fixtures without switching execution engines.

## Quick Start

Requires Node.js 20+:

```bash
npm install
npm test
npx ton-anvil --auto-approve
```

Open `http://127.0.0.1:8081/` for the Workbench UI (light/dark theme, seeded accounts, live SSE updates, Contract Inspector & getter runner, trace viewer with decoded exit codes and balance diffs, latency simulation, time travel, and snapshots).

Point your existing SDKs straight at `ton-anvil`:

```ts
import { TonClient } from '@ton/ton';
import { TonApiClient } from '@ton-api/client';

const tonClient = new TonClient({ endpoint: 'http://127.0.0.1:8081/api/v2/jsonRPC' });
const tonApi = new TonApiClient({ baseUrl: 'http://127.0.0.1:8081' });
```

## Endpoints

| Path | Protocol / Purpose |
| :--- | :--- |
| `GET /` | Embedded Workbench UI (accounts, TonConnect queue, traces, faucet, snapshots) |
| `GET /healthz` | Server liveness, active engine mode, network, globalId, and seqno |
| `GET/POST /v2/*` | TonAPI v2 REST (`accounts`, `blockchain`, `traces`, `events`, `jettons`, `nfts`, emulation) |
| `GET /v2/sse/accounts/transactions` | TonAPI v2 live transaction SSE stream |
| `GET /v2/sse/accounts/traces` | TonAPI v2 live trace SSE stream |
| `POST /api/v2/jsonRPC` | Toncenter v2 JSON-RPC (`@ton/ton` `TonClient` drop-in) |
| `GET/POST /api/v3/*` | Toncenter v3 REST (`accountStates`, `transactions`, `traces`, `jetton/*`, `nft/*`) |
| `GET /bridge/events` | Local TonConnect v2 SSE bridge (NaCl `crypto_box`) |
| `POST /bridge/message` | Local TonConnect v2 encrypted RPC endpoint |
| `POST /tonconnect/connect` | Connect virtual wallet to a `tc://` universal link (with real `ton_proof`) |
| `GET /tonconnect-manifest.json` | CORS-enabled local manifest proxy |
| `GET /wallets-list.json` | TonConnect wallet list advertising `TON Anvil Wallet` |
| `GET /tonconnect-inject.js` | Drop-in browser script registering `window.tonAnvilWallet.tonconnect` |
| `POST /rpc`, `GET/POST /_dev/*` | Dev control API (`anvil_snapshot`, `anvil_revert`, `anvil_increaseTime`, `anvil_fund`, `anvil_deployMockJetton`, `anvil_setNextFault`, `anvil_generateTmaInitData`) |

## CLI Reference

| Flag | Default | Description |
| :--- | :--- | :--- |
| `--port <n>` | `8081` | HTTP server port (`0` for ephemeral) |
| `--host <addr>` | `127.0.0.1` | Bind address |
| `--accounts <n>` | `10` | Number of deterministic seeded wallets |
| `--balance <ton>` | `10000` | Initial balance per wallet in TON |
| `--wallet <ver>` | `v4r2` | Seeded wallet version (`v4r2` or `v5r1`) |
| `--global-id <id>` | `-3` | Network global ID (`-3` testnet/local, `-239` mainnet) |
| `--mnemonic <words>` | dev default | Custom 24-word root mnemonic |
| `--fork <net\|url>` | none | Fork state from `mainnet`, `testnet`, or a `TonClient4` endpoint |
| `--fork-block <seqno>` | latest | Pin remote fork to a specific masterchain seqno |
| `--fork-cache <dir>` | none | Cache forked account states on disk to avoid upstream rate limits |
| `--upstream <url>` | none | Companion mode: proxy execution to an upstream Toncenter URL |
| `--auto-approve` | `false` | Auto-approve incoming TonConnect `sendTransaction` and `signData` requests |
| `--load <file>` | none | Restore chain state from an exported snapshot JSON file |
| `--quiet` | `false` | Suppress startup banner |

## Testing & Playwright SDK

```ts
import { startTonAnvil } from 'ton-anvil/testing';
import { attachTonAnvilToPage } from 'ton-anvil/playwright';

const anvil = await startTonAnvil({ walletVersion: 'v5r1', autoApprove: true });
const usdt = await anvil.deployMockJetton({ name: 'Mock Tether', symbol: 'mUSDT', decimals: 6 });
await usdt.mint(anvil.wallets[0].address, 100_000_000n);

await attachTonAnvilToPage(page, anvil, {
  tma: { botToken: process.env.BOT_TOKEN, userId: 42, username: 'builder' },
});

const snap = anvil.snapshot();
// run E2E actions against your Vite/React Mini App
await anvil.revert(snap);
await anvil.stop();
```

## Acton Companion Mode

If your smart contracts run on `acton simulator`, attach `ton-anvil` in front of its Toncenter endpoint to keep Acton's Rust simulator while adding TonAPI v2 endpoints and the Local TonConnect bridge:

```bash
npx ton-anvil --upstream http://127.0.0.1:8080 --port 8081 --auto-approve
```

## Repo Map

```text
examples/
  mini-app-e2e/             Vite + React + @tonconnect/ui-react Mini App E2E template
contracts/
  jetton_minter.tolk        TEP-74 Jetton Minter (Tolk 1.5)
  jetton_wallet.tolk        TEP-74 Jetton Wallet with transfer, burn, and bounce recovery
  nft_collection.tolk       TEP-62 NFT Collection (Tolk 1.5)
  nft_item.tolk             TEP-62 NFT Item with transfer and static data getter
scripts/
  compile-contracts.mjs     Compiles contracts/*.tolk into src/contracts/compiled.ts
  live-fork-smoke.mjs       Live mainnet fork smoke check against USDt Jetton Master
src/
  cli.ts                    CLI entry point and startup banner
  index.ts                  Public library exports
  server.ts                 HTTP router, CORS, and SSE wiring
  types.ts                  Shared engine, indexer, and API types
  contracts/
    compiled.ts             Precompiled TVM bytecode cells for TEP-74 and TEP-62
  engine/
    wallets.ts              Deterministic v4r2/v5r1 seeding, signing, and ton_proof
    indexer.ts              In-memory tx/trace/action classifier and Jetton/NFT index
    fork-cache.ts           Disk cache for forked remote account states
    sandbox-engine.ts       @ton/sandbox WASM TVM engine, forks, and snapshots
    upstream-adapter.ts     Acton/Toncenter companion proxy adapter with tx/trace sync
  api/
    tonapi.ts               TonAPI v2 REST and SSE handlers
    toncenter.ts            Toncenter v2 JSON-RPC and v3 REST handlers
    dev-rpc.ts              Anvil dev controls and TMA initData generator
  tonconnect/
    bridge.ts               NaCl TonConnect v2 bridge, virtual wallet, and JS bridge
  ui/
    workbench.ts            Embedded browser Workbench UI
  testing/
    index.ts                Programmatic test harness
    playwright.ts           Playwright page bridge and TMA injector
  test/                     Integration tests against @ton/ton and @ton-api/client
```
