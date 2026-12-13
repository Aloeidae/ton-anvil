# TON Mini App E2E Example (`ton-anvil`)

Minimal Vite + React + `@tonconnect/ui-react` + `@ton-api/client` Telegram Mini App wired to `ton-anvil` for offline local development and deterministic CI testing.

## Local Development

1. Start `ton-anvil` in one terminal:

```bash
npx ton-anvil --wallet v5r1 --auto-approve
```

2. Run the Mini App in another terminal:

```bash
cd examples/mini-app-e2e
npm install
npm run dev
```

## Automated E2E Test

Builds the React bundle with Vite, starts an isolated `ton-anvil` instance, mints real TEP-74 `mUSDT`, injects `window.tonAnvilWallet.tonconnect` and signed Telegram `initData`, executes a real Jetton transfer, verifies balances via `@ton-api/client`, and tests wallet rejection handling:

```bash
npm run test:e2e
```
