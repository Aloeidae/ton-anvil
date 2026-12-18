---
name: verify-ton-anvil
description: Run typecheck, build, unit/integration tests, mini-app E2E tests, and Workbench smoke checks for ton-anvil.
---

# Verify ton-anvil

Run these checks from the repository root (`ton-anvil/`) before merging or releasing.

## 1. Typecheck, Build, and Test Suite

```bash
npm run typecheck
npm run build
npm test
```

All compiled `dist/test/*.test.js` suites are discovered automatically by `scripts/run-tests.mjs`.

## 2. Mini App E2E Verification

```bash
cd examples/mini-app-e2e
npm run test:e2e
```

This builds the Vite + React + `@tonconnect/ui-react` app and runs `test/e2e.test.mjs` against an ephemeral `ton-anvil` instance.

## 3. Workbench & HTTP Smoke Checks

Start a local server on a temporary port:

```bash
node dist/cli.js --port 18081 --auto-approve --quiet
```

In a second terminal, verify core routes:

```bash
curl -sf http://127.0.0.1:18081/healthz
curl -sf http://127.0.0.1:18081/_dev/anvil_stateSummary | head -c 300
curl -sf http://127.0.0.1:18081/api/v3/nft/collections
curl -sf -I http://127.0.0.1:18081/
```

Open `http://127.0.0.1:18081/` in a browser to confirm:
- Seeded wallets load with live balances and active wallet selection.
- Transactions & Traces expand to show opcode labels, gas used, storage fees, decoded exit codes, and balance diffs.
- Tools panel generates HMAC-SHA256 signed Telegram Mini App `initData` (including `is_premium`) and copies the payload.
