import { Address, Cell, toNano } from '@ton/core';
import {
  generateTelegramInitData,
  type LocalTonConnectBridge,
} from '../tonconnect/bridge.js';
import type { ChainEngine, NextFaultRule } from '../types.js';

function jsonSafe(val: unknown): unknown {
  return JSON.parse(
    JSON.stringify(val, (_k, v) => (typeof v === 'bigint' ? v.toString() : v)),
  );
}

export async function handleDevMethod(
  engine: ChainEngine,
  bridge: LocalTonConnectBridge,
  method: string,
  params: Record<string, unknown>,
): Promise<unknown> {
  switch (method) {
    case 'anvil_accounts':
    case 'ton_accounts': {
      const wallets = engine.getWallets();
      const rows = await Promise.all(
        wallets.map(async (w) => {
          const acc = await engine.getAccount(w.address);
          return {
            index: w.index,
            version: w.version,
            rawAddress: w.rawAddress,
            friendlyAddress: w.friendlyAddress,
            publicKey: w.publicKeyHex,
            balance: acc.balance.toString(),
            status: acc.status,
            active: bridge.getActiveWalletIndex() === w.index,
          };
        }),
      );
      return rows;
    }

    case 'anvil_fund':
    case 'ton_fund': {
      const addr = Address.parse(String(params.address ?? ''));
      const amount =
        params.amountTon !== undefined
          ? toNano(String(params.amountTon))
          : BigInt(String(params.amountNanoton ?? toNano('100').toString()));
      const acc = await engine.fund(addr, amount);
      return jsonSafe(acc);
    }

    case 'anvil_setBalance':
    case 'ton_setBalance': {
      const addr = Address.parse(String(params.address ?? ''));
      const bal =
        params.balanceTon !== undefined
          ? toNano(String(params.balanceTon))
          : BigInt(String(params.balanceNanoton ?? '0'));
      const acc = await engine.setBalance(addr, bal);
      return jsonSafe(acc);
    }

    case 'anvil_setCodeData': {
      const addr = Address.parse(String(params.address ?? ''));
      const code = params.codeBoc ? Cell.fromBase64(String(params.codeBoc)) : null;
      const data = params.dataBoc ? Cell.fromBase64(String(params.dataBoc)) : null;
      const acc = await engine.setCodeData(addr, code, data);
      return jsonSafe(acc);
    }

    case 'anvil_increaseTime':
    case 'evm_increaseTime': {
      const seconds = Number(params.seconds ?? 0);
      return { now: engine.increaseTime(seconds) };
    }

    case 'anvil_setTime': {
      const timestamp = Number(params.timestamp ?? Math.floor(Date.now() / 1000));
      return { now: engine.setTime(timestamp) };
    }

    case 'anvil_setNextFault': {
      if (!params.kind) {
        return { nextFault: engine.setNextFault(null) };
      }
      const kind = String(params.kind);
      if (kind !== 'bounce' && kind !== 'out_of_gas' && kind !== 'delay_ms') {
        throw new Error(`Unsupported fault kind: ${kind}`);
      }
      const rule: NextFaultRule = {
        kind,
        ...(params.targetAddress ? { targetAddress: String(params.targetAddress) } : {}),
        ...(params.exitCode !== undefined ? { exitCode: Number(params.exitCode) } : {}),
        ...(params.delayMs !== undefined ? { delayMs: Number(params.delayMs) } : {}),
      };
      return { nextFault: engine.setNextFault(rule) };
    }

    case 'anvil_getNextFault': {
      return { nextFault: engine.getNextFault() };
    }

    case 'anvil_snapshot':
    case 'evm_snapshot': {
      return { snapshotId: engine.snapshot() };
    }

    case 'anvil_revert':
    case 'evm_revert': {
      const ok = await engine.revert(String(params.snapshotId ?? ''));
      return { reverted: ok };
    }

    case 'anvil_reset': {
      await engine.reset();
      return { reset: true, now: engine.getNow() };
    }

    case 'anvil_exportSnapshot': {
      return { snapshot: engine.exportSnapshot() };
    }

    case 'anvil_importSnapshot': {
      await engine.importSnapshot(String(params.snapshot ?? ''));
      return { imported: true, now: engine.getNow() };
    }

    case 'anvil_deployMockJetton': {
      const rec = await engine.deployMockJetton({
        name: String(params.name ?? 'Mock USD Tether'),
        symbol: String(params.symbol ?? 'mUSDT'),
        decimals: params.decimals !== undefined ? Number(params.decimals) : 6,
        adminAddress: params.adminAddress ? Address.parse(String(params.adminAddress)) : undefined,
        image: params.image ? String(params.image) : undefined,
        description: params.description ? String(params.description) : undefined,
      });
      return jsonSafe(rec);
    }

    case 'anvil_mintJetton': {
      const master = Address.parse(String(params.masterAddress ?? ''));
      const recipient = Address.parse(String(params.recipient ?? ''));
      const amount = BigInt(String(params.amount ?? '0'));
      const rec = await engine.mintMockJetton(master, recipient, amount);
      return jsonSafe(rec);
    }

    case 'anvil_deployMockNftCollection': {
      const rec = await engine.deployMockNftCollection({
        name: String(params.name ?? 'Mock Collection'),
        description: params.description ? String(params.description) : undefined,
        ownerAddress: params.ownerAddress ? Address.parse(String(params.ownerAddress)) : undefined,
        image: params.image ? String(params.image) : undefined,
      });
      return jsonSafe(rec);
    }

    case 'anvil_mintNft': {
      const col = Address.parse(String(params.collectionAddress ?? ''));
      const owner = Address.parse(String(params.owner ?? ''));
      const rec = await engine.mintMockNft(col, owner, {
        name: params.name ? String(params.name) : undefined,
        description: params.description ? String(params.description) : undefined,
        image: params.image ? String(params.image) : undefined,
      });
      return jsonSafe(rec);
    }

    case 'anvil_setAutoApprove': {
      bridge.setAutoApprove(Boolean(params.enabled));
      return { autoApprove: bridge.isAutoApprove() };
    }

    case 'anvil_selectWallet': {
      const w = bridge.setActiveWalletIndex(Number(params.index ?? 0));
      return { index: w.index, rawAddress: w.rawAddress, friendlyAddress: w.friendlyAddress };
    }

    case 'anvil_pendingRequests': {
      return bridge.listPendingRequests();
    }

    case 'anvil_approveRequest': {
      const res = await bridge.approveRequest(
        String(params.id ?? ''),
        params.walletIndex !== undefined ? Number(params.walletIndex) : undefined,
      );
      return jsonSafe(res);
    }

    case 'anvil_rejectRequest': {
      const res = await bridge.rejectRequest(
        String(params.id ?? ''),
        params.reason ? String(params.reason) : undefined,
      );
      return jsonSafe(res);
    }

    case 'anvil_generateTmaInitData': {
      const botToken = String(params.botToken ?? '123456:TEST_BOT_TOKEN');
      const user = (params.user as Record<string, unknown> | undefined) ?? {};
      const initData = generateTelegramInitData({
        botToken,
        user: {
          id: Number(user.id ?? 99281932),
          first_name: String(user.first_name ?? 'Anvil'),
          last_name: user.last_name ? String(user.last_name) : 'Builder',
          username: user.username ? String(user.username) : 'anvil_dev',
          language_code: user.language_code ? String(user.language_code) : 'en',
        },
        authDate: engine.getNow(),
      });
      return { initData, authDate: engine.getNow() };
    }

    case 'anvil_stateSummary': {
      const wallets = engine.getWallets();
      const accounts = await Promise.all(
        wallets.map(async (w) => {
          const acc = await engine.getAccount(w.address);
          return {
            index: w.index,
            version: w.version,
            rawAddress: w.rawAddress,
            friendlyAddress: w.friendlyAddress,
            balance: acc.balance.toString(),
            status: acc.status,
            active: bridge.getActiveWalletIndex() === w.index,
          };
        }),
      );
      return jsonSafe({
        mode: engine.mode,
        network: engine.network,
        globalId: engine.globalId,
        now: engine.getNow(),
        seqno: engine.getSeqno(),
        autoApprove: bridge.isAutoApprove(),
        accounts,
        pendingRequests: bridge.listPendingRequests(),
        sessions: bridge.listSessions(),
        traces: engine.getTraces({ limit: 30 }),
        jettons: engine.getJettonMasters(),
        nextFault: engine.getNextFault(),
      });
    }

    default:
      throw new Error(`Unknown dev RPC method: ${method}`);
  }
}
