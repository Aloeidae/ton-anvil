import { Address, beginCell, Cell, toNano, type TupleItem } from '@ton/core';
import { decodeExitCode } from '../engine/exit-codes.js';
import { formatTvmHex, parseTvmInt } from '../engine/tvm-int.js';
import {
  generateTelegramInitData,
  type LocalTonConnectBridge,
} from '../tonconnect/bridge.js';
import type { ChainEngine, NextFaultRule, WalletVersion } from '../types.js';

function parseGetterArg(raw: unknown): TupleItem {
  const s = String(raw ?? '').trim();
  if (/^[+-]?\d+$/.test(s) || /^[+-]?0x[0-9a-fA-F]+$/i.test(s)) {
    return { type: 'int', value: parseTvmInt(s) };
  }
  try {
    const addr = Address.parse(s);
    return { type: 'slice', cell: beginCell().storeAddress(addr).endCell() };
  } catch {
    // Fall back to base64 BoC or UTF-8 string slice.
  }
  try {
    if (/^[A-Za-z0-9+/=]{8,}$/.test(s)) {
      return { type: 'cell', cell: Cell.fromBase64(s) };
    }
  } catch {
    // Plain text slice below.
  }
  return { type: 'slice', cell: beginCell().storeStringTail(s).endCell() };
}

function tryReadAddress(item: TupleItem | undefined, testOnly: boolean): string | null {
  if (!item || (item.type !== 'slice' && item.type !== 'cell' && item.type !== 'builder')) {
    return null;
  }
  try {
    const addr = item.cell.beginParse().loadAddress();
    return addr ? addr.toString({ testOnly, bounceable: true }) : null;
  } catch {
    return null;
  }
}

function tryReadBoc(item: TupleItem | undefined): string | null {
  if (!item || (item.type !== 'slice' && item.type !== 'cell' && item.type !== 'builder')) {
    return null;
  }
  return item.cell.toBoc().toString('base64');
}

function decodeKnownGetter(
  method: string,
  stack: TupleItem[],
  testOnly: boolean,
): Record<string, unknown> | undefined {
  switch (method) {
    case 'get_jetton_data': {
      if (stack.length < 5 || stack[0]?.type !== 'int' || stack[1]?.type !== 'int') return undefined;
      return {
        total_supply: stack[0].value.toString(),
        mintable: stack[1].value !== 0n,
        admin_address: tryReadAddress(stack[2], testOnly),
        jetton_content_boc: tryReadBoc(stack[3]),
        jetton_wallet_code_boc: tryReadBoc(stack[4]),
      };
    }
    case 'get_wallet_data': {
      if (stack.length < 4 || stack[0]?.type !== 'int') return undefined;
      return {
        balance: stack[0].value.toString(),
        owner_address: tryReadAddress(stack[1], testOnly),
        jetton_master_address: tryReadAddress(stack[2], testOnly),
        jetton_wallet_code_boc: tryReadBoc(stack[3]),
      };
    }
    case 'get_collection_data': {
      if (stack.length < 3 || stack[0]?.type !== 'int') return undefined;
      return {
        next_item_index: stack[0].value.toString(),
        collection_content_boc: tryReadBoc(stack[1]),
        owner_address: tryReadAddress(stack[2], testOnly),
      };
    }
    case 'get_nft_data': {
      if (stack.length < 5 || stack[0]?.type !== 'int' || stack[1]?.type !== 'int') return undefined;
      return {
        init: stack[0].value !== 0n,
        index: stack[1].value.toString(),
        collection_address: tryReadAddress(stack[2], testOnly),
        owner_address: tryReadAddress(stack[3], testOnly),
        individual_content_boc: tryReadBoc(stack[4]),
      };
    }
    case 'seqno': {
      if (stack[0]?.type !== 'int') return undefined;
      return { seqno: Number(stack[0].value) };
    }
    case 'get_public_key': {
      if (stack[0]?.type !== 'int') return undefined;
      const pk = stack[0].value;
      return {
        public_key_hex: (pk < 0n ? 0n : pk).toString(16).padStart(64, '0'),
        public_key_int: pk.toString(),
      };
    }
    case 'get_subwallet_id': {
      if (stack[0]?.type !== 'int') return undefined;
      return { subwallet_id: stack[0].value.toString() };
    }
    case 'is_signature_allowed': {
      if (stack[0]?.type !== 'int') return undefined;
      return { signature_allowed: stack[0].value !== 0n };
    }
    default:
      return undefined;
  }
}

function formatTupleItem(item: TupleItem, testOnly: boolean): unknown {
  switch (item.type) {
    case 'int':
      return { type: 'int', value: item.value.toString(), hex: formatTvmHex(item.value) };
    case 'null':
      return { type: 'null', value: null };
    case 'nan':
      return { type: 'nan', value: 'NaN' };
    case 'cell':
    case 'slice':
    case 'builder': {
      const boc = item.cell.toBoc().toString('base64');
      let decoded: string | undefined;
      try {
        const s = item.cell.beginParse();
        if (s.remainingBits === 267 && s.remainingRefs === 0) {
          const addr = s.loadAddress();
          if (addr) decoded = addr.toString({ testOnly, bounceable: true });
        } else if (s.remainingBits >= 8 && s.remainingBits % 8 === 0 && s.remainingRefs === 0) {
          const buf = s.loadBuffer(s.remainingBits / 8);
          const str = buf.toString('utf8');
          if (/^[\x20-\x7e]+$/.test(str)) decoded = str;
        }
      } catch {
        // Keep raw BoC only.
      }
      return { type: item.type, boc, ...(decoded ? { decoded } : {}) };
    }
    case 'tuple':
      return { type: 'tuple', items: item.items.map((x) => formatTupleItem(x, testOnly)) };
    default:
      return { type: 'unknown' };
  }
}

function parseBool(val: unknown): boolean {
  return val === true || val === 'true' || val === '1';
}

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
      if (!Number.isFinite(seconds)) {
        throw new Error('Invalid seconds value');
      }
      return { now: engine.increaseTime(seconds) };
    }

    case 'anvil_setTime': {
      const timestamp = Number(params.timestamp ?? Math.floor(Date.now() / 1000));
      if (!Number.isFinite(timestamp)) {
        throw new Error('Invalid timestamp value');
      }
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

    case 'anvil_setBlockTime': {
      const ms = engine.setBlockTime(Number(params.ms ?? 0));
      return { blockTimeMs: ms };
    }

    case 'anvil_getBlockTime': {
      return { blockTimeMs: engine.getBlockTime() };
    }

    case 'anvil_listContracts': {
      const records = engine.getDeployedContracts();
      const detailed = await Promise.all(
        records.map(async (c) => {
          const acc = await engine.getAccount(Address.parse(c.rawAddress));
          return {
            rawAddress: c.rawAddress,
            friendlyAddress: c.friendlyAddress,
            label: c.label ?? acc.name ?? (acc.interfaces[0] || 'Contract'),
            deployedAt: c.deployedAt,
            balance: acc.balance.toString(),
            status: acc.status,
            codeHash: c.codeHash ?? (acc.codeBoc ? Cell.fromBase64(acc.codeBoc).hash().toString('hex') : null),
            interfaces: acc.interfaces,
            getMethods: acc.getMethods,
          };
        }),
      );
      return detailed;
    }

    case 'anvil_labelContract': {
      const addr = Address.parse(String(params.address ?? ''));
      const label = String(params.label ?? '').trim();
      if (!label) {
        throw new Error('Missing contract label');
      }
      return engine.labelContract(addr, label);
    }

    case 'anvil_createWallet': {
      const versionParam = params.version ? String(params.version) : undefined;
      if (versionParam && versionParam !== 'v4r2' && versionParam !== 'v5r1') {
        throw new Error(`Unsupported wallet version: ${versionParam}`);
      }
      const wallet = await engine.createWallet({
        version: versionParam as WalletVersion | undefined,
        balanceTon: params.balanceTon !== undefined ? Number(params.balanceTon) : undefined,
      });
      const acc = await engine.getAccount(wallet.address);
      return {
        index: wallet.index,
        version: wallet.version,
        rawAddress: wallet.rawAddress,
        friendlyAddress: wallet.friendlyAddress,
        publicKey: wallet.publicKeyHex,
        balance: acc.balance.toString(),
        status: acc.status,
      };
    }

    case 'anvil_runGetMethod': {
      const addr = Address.parse(String(params.address ?? ''));
      const getterName = String(params.method ?? '').trim();
      if (!getterName) {
        throw new Error('Missing getter method name');
      }
      const rawArgs = Array.isArray(params.args) ? params.args : [];
      const stackArgs = rawArgs.map(parseGetterArg);
      const res = await engine.runGetMethod(addr, getterName, stackArgs);
      const testOnly = engine.globalId === -3;
      const decoded = res.success ? decodeKnownGetter(getterName, res.stack, testOnly) : undefined;
      return {
        success: res.success,
        exitCode: res.exitCode,
        exitCodeLabel: decodeExitCode(res.exitCode),
        gasUsed: res.gasUsed,
        ...(decoded ? { decoded } : {}),
        stack: res.stack.map((item) => formatTupleItem(item, testOnly)),
      };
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
      bridge.setAutoApprove(parseBool(params.enabled));
      return { autoApprove: bridge.isAutoApprove() };
    }

    case 'anvil_selectWallet': {
      const w = bridge.setActiveWalletIndex(Number(params.index ?? 0));
      return { index: w.index, rawAddress: w.rawAddress, friendlyAddress: w.friendlyAddress };
    }

    case 'anvil_pendingRequests': {
      return bridge.listPendingRequests();
    }

    case 'anvil_signedTonProofs': {
      return bridge.listSignedTonProofs();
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
          ...(user.is_premium !== undefined ? { is_premium: parseBool(user.is_premium) } : {}),
        },
        authDate: engine.getNow(),
        ...(params.queryId !== undefined ? { queryId: String(params.queryId) } : {}),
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
      const deployedRecords = engine.getDeployedContracts();
      const contracts = await Promise.all(
        deployedRecords.map(async (c) => {
          const acc = await engine.getAccount(Address.parse(c.rawAddress));
          return {
            rawAddress: c.rawAddress,
            friendlyAddress: c.friendlyAddress,
            label: c.label ?? acc.name ?? (acc.interfaces[0] || 'Contract'),
            deployedAt: c.deployedAt,
            balance: acc.balance.toString(),
            status: acc.status,
            codeHash: c.codeHash ?? (acc.codeBoc ? Cell.fromBase64(acc.codeBoc).hash().toString('hex') : null),
            interfaces: acc.interfaces,
            getMethods: acc.getMethods,
          };
        }),
      );
      const traces = engine.getTraces({ limit: 30 }).map((tr) => ({
        ...tr,
        transactions: tr.transactions.map((tx) => {
          const extTx = tx as typeof tx & {
            inMsgOpcode?: string;
            opcodeLabel?: string;
            gasUsed?: bigint;
            gasFees?: bigint;
            totalFwdFees?: bigint;
          };
          const inMsgOpcode =
            extTx.inMsgOpcode ??
            (tx.inMsg?.opcode !== null && tx.inMsg?.opcode !== undefined
              ? `0x${tx.inMsg.opcode.toString(16).padStart(8, '0')}`
              : undefined);
          const totalFwdFees =
            extTx.totalFwdFees ?? tx.outMsgs.reduce((acc, m) => acc + m.fwdFee, 0n);
          const computeExitCodeLabel = decodeExitCode(tx.computeExitCode);
          const actionResultCodeLabel = decodeExitCode(tx.actionResultCode);
          return {
            ...tx,
            exitCodeLabel: computeExitCodeLabel,
            inMsgOpcode: inMsgOpcode ?? null,
            opcodeLabel: extTx.opcodeLabel ?? null,
            gasUsed: extTx.gasUsed ?? 0n,
            gasFees: extTx.gasFees ?? tx.computeFee,
            storageFee: tx.storageFee,
            totalFwdFees,
            computeExitCode: tx.computeExitCode,
            computeExitCodeLabel,
            actionResultCode: tx.actionResultCode,
            actionResultCodeLabel,
          };
        }),
      }));
      return jsonSafe({
        mode: engine.mode,
        network: engine.network,
        globalId: engine.globalId,
        now: engine.getNow(),
        seqno: engine.getSeqno(),
        blockTimeMs: engine.getBlockTime(),
        autoApprove: bridge.isAutoApprove(),
        accounts,
        contracts,
        pendingRequests: bridge.listPendingRequests(),
        signedTonProofs: bridge.listSignedTonProofs(),
        sessions: bridge.listSessions(),
        traces,
        jettons: engine.getJettonMasters(),
        nextFault: engine.getNextFault(),
      });
    }

    default:
      throw new Error(`Unknown dev RPC method: ${method}`);
  }
}
