<p align="left">
  <img src="assets/logo.svg" alt="ton-anvil" width="64" height="64" />
</p>

# ton-anvil

[![CI](https://github.com/Aloeidae/ton-anvil/actions/workflows/ci.yml/badge.svg)](https://github.com/Aloeidae/ton-anvil/actions/workflows/ci.yml)

Local TON dApp and Telegram Mini App harness backed by `@ton/sandbox` (WASM TVM). Ships TonAPI v2, Toncenter v2/v3, a real NaCl-encrypted Local TonConnect v2 Bridge + virtual wallet, an embedded Workbench UI, Playwright E2E fixtures, and an Acton companion proxy mode in one cross-platform Node/TypeScript CLI.

[Use Cases](#use-cases) | [Quick Start](#quick-start) | [Endpoints](#endpoints) | [CLI Reference](#cli-reference) | [TonConnect UI & Mock IPFS](#tonconnect-ui--mock-ipfs) | [Dev JSON-RPC](#dev-json-rpc) | [Testing & Playwright SDK](#testing--playwright-sdk) | [Acton Companion Mode](#acton-companion-mode) | [Repo Map](#repo-map)

## Use Cases

- **Offline dApp & Telegram Mini App development:** Run `@tonconnect/ui-react`, `@ton-api/client`, and `@ton/ton` against `http://127.0.0.1:8081` with zero ngrok tunnels, zero `MANIFEST_NOT_FOUND` errors, and zero testnet flakiness.
- **Native cross-platform local TVM:** Boots in under a second on Windows, macOS, and Linux with no Docker, Java, or WSL required.
- **Deterministic CI & Playwright E2E tests:** Spawn isolated `ton-anvil` instances on ephemeral ports (`port: 0`), auto-approve or reject TonConnect transactions, verify real Ed25519 `ton_proof` signatures, deploy executable TEP-74 Jettons and TEP-62 NFTs (compiled from Tolk 1.5), simulate block latency and faults, advance time, and snapshot/revert state between tests.
- **Companion to `acton simulator`:** Run `ton-anvil --upstream http://127.0.0.1:<port>` in front of Acton's simulator to add TonAPI v2 translation, Local TonConnect, and Playwright fixtures without switching execution engines.

## Quick Start

Requires Node.js 20+.

### Run as a consumer (npm / npx)

```bash
npx ton-anvil --auto-approve
```

Or install into a project as a dev dependency:

```bash
npm install -D ton-anvil
npx ton-anvil --auto-approve
```

### Build and test from source (contributors)

```bash
git clone https://github.com/Aloeidae/ton-anvil.git
cd ton-anvil
npm install
npm test
npm start -- --auto-approve
```

Open `http://127.0.0.1:8081/` for the Workbench UI (light/dark theme, seeded V4R2/V5R1 wallets, dynamic wallet creation, live SSE updates, Contract Inspector with decoded TEP-62/TEP-74/wallet getters, custom contract labels, Trace & Gas Debugger with opcodes, gas used, storage/forward fees, decoded exit codes, and balance diffs, in-UI Telegram Mini App `initData` generator, latency simulation, time travel, and snapshot export/import).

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
| `GET /` | Embedded Workbench UI (accounts, TonConnect queue, contract inspector, traces, faucet, snapshots) |
| `GET /healthz` | Server liveness, active engine mode, network, globalId, seqno, and timestamp |
| `GET/POST /v2/*` | TonAPI v2 REST (`accounts`, `wallet`, `blockchain`, `traces`, `events`, `jettons`, `nfts`, emulation) |
| `GET /v2/sse/accounts/transactions` | TonAPI v2 live transaction SSE stream |
| `GET /v2/sse/accounts/traces` | TonAPI v2 live trace SSE stream |
| `POST /api/v2/jsonRPC` | Toncenter v2 JSON-RPC (`@ton/ton` `TonClient` drop-in) |
| `GET/POST /api/v3/*` | Toncenter v3 REST (`accountStates`, `walletStates`, `transactions`, `traces`, `jetton/*`, `nft/collections`, `nft/items`, `message`, `runGetMethod`) |
| `GET /bridge/events` | Local TonConnect v2 SSE bridge (NaCl `crypto_box`, `sendTransaction`, spec-compliant `signData`) |
| `POST /bridge/message` | Local TonConnect v2 encrypted RPC endpoint |
| `POST /tonconnect/connect` | Connect virtual wallet to a `tc://` universal link (with real `ton_proof`) |
| `GET /tonconnect-manifest.json` | CORS-enabled local manifest proxy (resolves `url` from `?origin=`, `--dapp-url`, or `Origin` header) |
| `GET /tonconnect-ui-wallet.json` | CamelCase `UIWallet` entry for `@tonconnect/ui` `walletsListConfiguration.includeWallets` |
| `GET /wallets-list.json` | TonConnect wallet list advertising `TON Anvil Wallet` |
| `GET /tonconnect-inject.js` | Drop-in browser script registering `window.tonAnvilWallet.tonconnect` |
| `POST /ipfs/add`, `GET /ipfs/:cid` | Local in-memory mock IPFS pinning (`multipart/form-data` or raw/JSON body) with deterministic CIDv1 |
| `GET /_dev/events` | Live Workbench SSE stream emitting trace, bridge, `ton_proof`, and RPC state notifications |
| `POST /rpc`, `GET/POST /_dev/*` | Dev control JSON-RPC and REST API (`anvil_*` methods) |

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
| `--fork <net\|url>` | none | Fork state from `mainnet`, `testnet`, or a Toncenter v2 / `TonClient4` endpoint |
| `--fork-block <seqno>` | latest | Pin remote fork to a specific masterchain seqno |
| `--fork-cache <dir>` | none | Cache forked account states on disk to avoid upstream rate limits |
| `--upstream <url>` | none | Companion mode: proxy execution to an upstream Toncenter URL |
| `--auto-approve` | `false` | Auto-approve incoming TonConnect `sendTransaction` and `signData` requests |
| `--block-time <ms>` | `0` | Simulate mainnet confirmation delay in milliseconds (0 to 15000) |
| `--load <file>` | none | Restore chain state from an exported snapshot JSON file |
| `--save-on-exit <file>` | none | Save chain state snapshot JSON atomically on graceful exit (SIGINT/SIGTERM) |
| `--dapp-url <url>` | none | Default dApp origin for `/tonconnect-manifest.json` and `ton_proof` domain signing |
| `--print-env` | `false` | Print ready-to-paste `TON_ENDPOINT`, `TON_V3_ENDPOINT`, `TON_ANVIL_URL`, `WALLET_0`, `WALLET_1` lines on startup |
| `--quiet` | `false` | Suppress startup banner |

### Environment Variables

| Variable | Purpose |
| :--- | :--- |
| `TONCENTER_API_KEY` | Optional API key sent as `X-API-Key` when `--fork` fetches remote account states from Toncenter |

## TonConnect UI & Mock IPFS

### `@tonconnect/ui` browser helper (`ton-anvil/client`)

Use the zero-dependency `ton-anvil/client` entry point to inject `/tonconnect-inject.js` once and register `TON Anvil Wallet` via `walletsListConfiguration.includeWallets`:

```ts
import { TonConnectUI } from '@tonconnect/ui';
import { anvilTonConnectOptions } from 'ton-anvil/client';

const anvilUrl = process.env.NEXT_PUBLIC_TON_ANVIL_URL ?? 'http://127.0.0.1:8081';
const options = await anvilTonConnectOptions(anvilUrl);

const tonConnectUI = new TonConnectUI({
  manifestUrl: `${anvilUrl}/tonconnect-manifest.json`,
  ...options,
});
```

Start `ton-anvil --dapp-url http://localhost:3000 --print-env` so `ton_proof` signatures bind to `localhost:3000` and pass server-side `verifyTonProof` checks out of the box. Recent signed `ton_proof` payloads and domains appear live in the Workbench UI and `/_dev/anvil_stateSummary`.

The virtual wallet also implements spec-compliant TonConnect v2 `signData` for `text`, `binary`, and `cell` payloads, producing real Ed25519 signatures verifiable against the wallet public key.

### Local mock IPFS pinning

Pin JSON metadata or binary assets locally without an external pinning service (10 MB per file, 50 MB in-memory cap):

```bash
curl -X POST http://127.0.0.1:8081/ipfs/add \
  -H 'Content-Type: application/json' \
  -d '{"name":"Launchpad Pass #1","image":"ipfs://demo"}'
# -> {"cid":"bafkrei...","url":"http://127.0.0.1:8081/ipfs/bafkrei...","size":49,"contentType":"application/json","sha256":"..."}
```

Multipart uploads (`multipart/form-data` with a `file` field) are also supported. All `GET /ipfs/:cid` responses include `X-Content-Type-Options: nosniff`, `Content-Security-Policy: default-src 'none'; sandbox`, and CORS headers; active document MIME types (such as `text/html`, `image/svg+xml`, `application/xhtml+xml`, `text/javascript`, `application/javascript`, and `text/xml`) are downgraded to `Content-Type: application/octet-stream` with `Content-Disposition: attachment` to prevent stored XSS.

## Dev JSON-RPC

Call any dev method via `POST /rpc` (`{ "id": "1", "jsonrpc": "2.0", "method": "<name>", "params": { ... } }`) or `POST /_dev/<name>`:

| Method | Description |
| :--- | :--- |
| `anvil_accounts` | List seeded and dynamically created wallets with balances and versions |
| `anvil_createWallet` | Create and deploy an additional `v4r2` or `v5r1` wallet (`{ version?, balanceTon? }`) |
| `anvil_fund`, `anvil_setBalance` | Add TON to or overwrite the balance of any address |
| `anvil_setCodeData` | Deploy or replace contract code and data cells directly at an address |
| `anvil_listContracts`, `anvil_labelContract` | List deployed contracts or assign a persistent custom label (surfaced in TonAPI `account.name`) |
| `anvil_runGetMethod` | Execute any TVM get-method with decoded TEP-62, TEP-74, and wallet fields |
| `anvil_increaseTime`, `anvil_setTime` | Advance or set local TVM clock |
| `anvil_setBlockTime`, `anvil_getBlockTime` | Configure or inspect simulated confirmation latency in milliseconds |
| `anvil_setNextFault`, `anvil_getNextFault` | Arm or inspect a one-shot `bounce`, `out_of_gas`, or `delay_ms` fault |
| `anvil_snapshot`, `anvil_revert`, `anvil_reset` | Save/restore in-memory chain checkpoints or reset to genesis |
| `anvil_exportSnapshot`, `anvil_importSnapshot` | Serialize or restore portable chain + indexer snapshot JSON |
| `anvil_deployMockJetton`, `anvil_mintJetton` | Deploy Tolk TEP-74 Jetton minter and mint balances |
| `anvil_deployMockNftCollection`, `anvil_mintNft` | Deploy Tolk TEP-62 NFT collection and mint items |
| `anvil_setAutoApprove`, `anvil_selectWallet` | Toggle TonConnect auto-approval or switch active wallet |
| `anvil_pendingRequests`, `anvil_approveRequest`, `anvil_rejectRequest` | Inspect and resolve queued TonConnect signing requests |
| `anvil_signedTonProofs` | List recent signed `ton_proof` metadata (`address`, `domain`, `timestamp`, `payload`, `at`) |
| `anvil_generateTmaInitData` | Generate HMAC-SHA256 signed Telegram WebApp `initData` |
| `anvil_stateSummary` | Fetch combined Workbench state snapshot |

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

`TonAnvilTestHarness` also exposes `setBlockTime`, `exportSnapshot`, `importSnapshot`, `reset`, and `runGetMethod` for direct test orchestration.

## Acton Companion Mode

If your smart contracts run on `acton simulator`, attach `ton-anvil` in front of its Toncenter endpoint to keep Acton's Rust simulator while adding TonAPI v2 endpoints and the Local TonConnect bridge:

```bash
npx ton-anvil --upstream http://127.0.0.1:8080 --port 8081 --auto-approve
```

## Repo Map

```text
assets/
  logo.svg                  Project logo included in published package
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
  run-tests.mjs             Cross-platform Node test runner for compiled test suites
src/
  cli.ts                    CLI entry point, --print-env, and startup banner
  client.ts                 Zero-dep browser helper exported as ton-anvil/client
  index.ts                  Public library exports
  server.ts                 HTTP router, CORS, mock IPFS routes, and SSE wiring
  types.ts                  Shared engine, indexer, and API types
  contracts/
    compiled.ts             Precompiled TVM bytecode cells for TEP-74 and TEP-62
  engine/
    exit-codes.ts           TVM and TEP exit code decoder
    fork-cache.ts           Disk cache for forked remote account states
    indexer.ts              In-memory tx/trace/action classifier and Jetton/NFT index
    sandbox-engine.ts       @ton/sandbox WASM TVM engine, forks, discovery, and snapshots
    tvm-int.ts              Signed TVM hex integer formatting and parsing helpers
    upstream-adapter.ts     Acton/Toncenter companion proxy adapter with tx/trace sync
    wallets.ts              Deterministic v4r2/v5r1 seeding, signing, and ton_proof
  api/
    ipfs.ts                 In-memory mock IPFS pinning store and multipart parser
    tonapi.ts               TonAPI v2 REST and SSE handlers
    toncenter.ts            Toncenter v2 JSON-RPC and v3 REST handlers
    dev-rpc.ts              Anvil dev controls, getter decoders, and TMA initData generator
  tonconnect/
    bridge.ts               NaCl TonConnect v2 bridge, virtual wallet, and JS bridge
  ui/
    workbench.ts            Embedded browser Workbench UI
  testing/
    index.ts                Programmatic test harness
    playwright.ts           Playwright page bridge and TMA injector
  test/                     Integration and regression tests against @ton/ton and @ton-api/client
```
