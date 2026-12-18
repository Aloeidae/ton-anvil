import { Address, Cell, loadMessage, type TupleItem } from '@ton/core';
import {
  jettonMinterCode,
  jettonWalletCode,
  nftCollectionCode,
  nftItemCode,
} from '../contracts/compiled.js';
import { parseTvmInt } from './tvm-int.js';
import { buildSignedExternalTransfer, deriveSeededWallets } from './wallets.js';
import type {
  AccountSnapshot,
  AccountStatus,
  ChainEngine,
  DeployedContractRecord,
  EmulationOutcome,
  GetMethodExecution,
  IndexedMessage,
  IndexedTrace,
  IndexedTransaction,
  JettonMasterRecord,
  JettonWalletRecord,
  NextFaultRule,
  NftCollectionRecord,
  NftItemRecord,
  OutgoingWalletMessage,
  SeededWallet,
  SendMessageOutcome,
  TonAnvilOptions,
} from '../types.js';

interface UpstreamTxRaw {
  utime?: number;
  transaction_id?: { lt?: string; hash?: string };
  fee?: string | number;
  storage_fee?: string | number;
  other_fee?: string | number;
  data?: string;
  in_msg?: {
    source?: string;
    destination?: string;
    value?: string;
    fwd_fee?: string;
    ihr_fee?: string;
    created_lt?: string;
    message?: string;
    msg_data?: { body?: string };
  };
  out_msgs?: Array<{
    source?: string;
    destination?: string;
    value?: string;
    fwd_fee?: string;
    ihr_fee?: string;
    created_lt?: string;
    message?: string;
    msg_data?: { body?: string };
  }>;
}

function normalizeHashHex(raw?: string): string {
  if (!raw) return '0'.repeat(64);
  if (/^[0-9a-fA-F]{64}$/.test(raw)) return raw.toLowerCase();
  try {
    return Buffer.from(raw, 'base64').toString('hex');
  } catch {
    return '0'.repeat(64);
  }
}

function mapUpstreamMsg(
  msg: NonNullable<UpstreamTxRaw['in_msg']>,
  isInbound: boolean,
): IndexedMessage {
  let srcRaw: string | null = null;
  let dstRaw: string | null = null;
  if (msg.source) {
    try {
      srcRaw = Address.parse(msg.source).toRawString();
    } catch {
      srcRaw = msg.source;
    }
  }
  if (msg.destination) {
    try {
      dstRaw = Address.parse(msg.destination).toRawString();
    } catch {
      dstRaw = msg.destination;
    }
  }
  const bodyBoc = msg.msg_data?.body ?? '';
  let hash = '0'.repeat(64);
  let opcode: number | null = null;
  if (bodyBoc) {
    try {
      const c = Cell.fromBase64(bodyBoc);
      hash = c.hash().toString('hex');
      const s = c.beginParse();
      if (s.remainingBits >= 32) opcode = s.loadUint(32);
    } catch {
      // Non-BoC body.
    }
  }

  return {
    hash,
    msgType: isInbound && !srcRaw ? 'ext_in_msg' : 'int_msg',
    source: srcRaw,
    destination: dstRaw,
    value: BigInt(msg.value ?? '0'),
    fwdFee: BigInt(msg.fwd_fee ?? '0'),
    ihrFee: BigInt(msg.ihr_fee ?? '0'),
    importFee: 0n,
    createdLt: BigInt(msg.created_lt ?? '0'),
    createdAt: 0,
    ihrDisabled: true,
    bounce: Boolean(srcRaw && dstRaw),
    bounced: false,
    opcode,
    comment: msg.message || null,
    bodyBoc,
    initBoc: null,
  };
}

export class UpstreamError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'UpstreamError';
  }
}

const MAX_UPSTREAM_TRANSACTIONS = 2000;

function resolveUpstreamRpcEndpoint(upstreamUrl: string): string {
  let parsed: URL;
  try {
    parsed = new URL(upstreamUrl);
  } catch {
    throw new Error(`Invalid upstream URL: ${upstreamUrl}`);
  }
  if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
    throw new Error(`Unsupported upstream URL protocol: ${parsed.protocol} (expected http: or https:)`);
  }
  const cleanPath = parsed.pathname.replace(/\/+$/, '');
  if (!cleanPath.endsWith('/jsonRPC')) {
    parsed.pathname = `${cleanPath}/api/v2/jsonRPC`;
  } else {
    parsed.pathname = cleanPath;
  }
  return parsed.toString();
}

// Companion adapter layering TonAPI v2, Local TonConnect, and Playwright E2E fixtures
// on top of an external Toncenter-compatible node such as acton simulator.
export class UpstreamAdapter implements ChainEngine {
  readonly mode = 'upstream' as const;
  readonly globalId: number;
  readonly network = 'local' as const;

  private readonly rpcEndpoint: string;
  private wallets: SeededWallet[] = [];
  private listeners = new Set<(trace: IndexedTrace) => void>();
  private transactions: IndexedTransaction[] = [];
  private txByHash = new Map<string, IndexedTransaction>();
  private txByMsgHash = new Map<string, IndexedTransaction>();
  private contractLabels = new Map<string, string>();
  private traces: IndexedTrace[] = [];
  private traceById = new Map<string, IndexedTrace>();
  private seqno = 1;
  private timeOffset = 0;
  private nextFault: NextFaultRule | null = null;
  private blockTimeMs = 0;

  private readonly knownCodeHashes = new Map<string, { iface: string; methods: string[] }>([
    [jettonMinterCode().hash().toString('hex'), { iface: 'jetton_master', methods: ['get_jetton_data', 'get_wallet_address'] }],
    [jettonWalletCode().hash().toString('hex'), { iface: 'jetton_wallet', methods: ['get_wallet_data'] }],
    [nftCollectionCode().hash().toString('hex'), { iface: 'nft_collection', methods: ['get_collection_data', 'get_nft_address_by_index'] }],
    [nftItemCode().hash().toString('hex'), { iface: 'nft_item', methods: ['get_nft_data'] }],
  ]);

  private constructor(upstreamUrl: string, globalId: number) {
    this.rpcEndpoint = resolveUpstreamRpcEndpoint(upstreamUrl);
    this.globalId = globalId;
  }

  static async create(opts: TonAnvilOptions & { upstream: string }): Promise<UpstreamAdapter> {
    const adapter = new UpstreamAdapter(opts.upstream, opts.globalId ?? -3);
    adapter.blockTimeMs = Math.max(0, Math.min(Number(opts.blockTimeMs ?? 0) || 0, 15_000));
    adapter.wallets = await deriveSeededWallets({
      count: opts.accounts ?? 10,
      version: opts.walletVersion ?? 'v4r2',
      globalId: adapter.globalId,
      mnemonic: opts.mnemonic,
    });
    return adapter;
  }

  private async rpcCall<T>(method: string, params: Record<string, unknown>): Promise<T> {
    let res: Response;
    try {
      res = await fetch(this.rpcEndpoint, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ id: '1', jsonrpc: '2.0', method, params }),
        signal: AbortSignal.timeout(15_000),
      });
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      throw new UpstreamError(`Upstream RPC ${method} request failed: ${msg}`);
    }
    if (!res.ok) {
      await res.text().catch(() => '');
      throw new UpstreamError(`Upstream RPC ${method} HTTP ${res.status}`);
    }
    const json = (await res.json()) as { ok: boolean; result?: T; error?: unknown };
    if (!json.ok || json.result === undefined) {
      const errMsg =
        typeof json.error === 'string'
          ? json.error
          : json.error !== undefined
            ? JSON.stringify(json.error)
            : 'unknown error';
      throw new UpstreamError(`Upstream RPC ${method} failed: ${errMsg}`);
    }
    return json.result;
  }

  getNow(): number {
    return Math.floor(Date.now() / 1000) + this.timeOffset;
  }

  getSeqno(): number {
    return this.seqno;
  }

  getWallets(): SeededWallet[] {
    return this.wallets;
  }

  async getAccount(address: Address): Promise<AccountSnapshot> {
    const raw = address.toRawString();
    const friendly = address.toString({ testOnly: this.globalId === -3, bounceable: false });
    const info = await this.rpcCall<{
      balance: string | number;
      state: string;
      code: string;
      data: string;
      last_transaction_id?: { lt: string; hash: string };
      sync_utime?: number;
    }>('getAddressInformation', { address: raw });

    let status: AccountStatus = 'uninit';
    if (info.state === 'active') status = 'active';
    else if (info.state === 'frozen') status = 'frozen';

    const lastHash = normalizeHashHex(info.last_transaction_id?.hash);
    const seeded = this.wallets.find((w) => w.rawAddress === raw);
    const interfaces: string[] = [];
    const getMethods: string[] = [];

    if (seeded) {
      interfaces.push(seeded.version === 'v5r1' ? 'wallet_v5r1' : 'wallet_v4r2');
      getMethods.push('seqno', 'get_public_key');
    }

    if (info.code) {
      try {
        const codeHash = Cell.fromBase64(info.code).hash().toString('hex');
        const known = this.knownCodeHashes.get(codeHash);
        if (known) {
          interfaces.push(known.iface);
          getMethods.push(...known.methods);
        }
      } catch {
        // Ignore malformed code BoC from upstream.
      }
    }

    if (status === 'active' && interfaces.length === 0) {
      try {
        const seqProbe = await this.runGetMethod(address, 'seqno');
        if (seqProbe.success) {
          interfaces.push('wallet');
          getMethods.push('seqno');
        }
      } catch {
        // Optional probe.
      }
    }

    return {
      address: raw,
      friendlyAddress: friendly,
      balance: BigInt(String(info.balance ?? '0')),
      status,
      codeBoc: info.code || null,
      dataBoc: info.data || null,
      lastTxLt: BigInt(info.last_transaction_id?.lt ?? '0'),
      lastTxHash: lastHash,
      lastActivity: info.sync_utime ?? this.getNow(),
      storageUsedCells: 0,
      storageUsedBits: 0,
      storageLastPaid: 0,
      duePayment: 0n,
      interfaces,
      getMethods,
      isWallet: Boolean(seeded) || interfaces.includes('wallet'),
      ...(this.contractLabels.get(raw)
        ? { name: this.contractLabels.get(raw) }
        : seeded
          ? { name: `Anvil Wallet #${seeded.index}` }
          : {}),
    };
  }

  private recordTrace(trace: IndexedTrace): void {
    this.traces.unshift(trace);
    this.traceById.set(trace.traceId, trace);
    for (const tx of trace.transactions) {
      if (!this.txByHash.has(tx.hash)) {
        this.transactions.unshift(tx);
        this.txByHash.set(tx.hash, tx);
        this.txByHash.set(tx.hashBase64, tx);
        if (tx.inMsg?.hash) {
          this.txByMsgHash.set(tx.inMsg.hash, tx);
          this.txByMsgHash.set(Buffer.from(tx.inMsg.hash, 'hex').toString('base64'), tx);
        }
        for (const outMsg of tx.outMsgs) {
          if (outMsg.hash && !this.txByMsgHash.has(outMsg.hash)) {
            this.txByMsgHash.set(outMsg.hash, tx);
            this.txByMsgHash.set(Buffer.from(outMsg.hash, 'hex').toString('base64'), tx);
          }
        }
      }
    }
    while (this.transactions.length > MAX_UPSTREAM_TRANSACTIONS) {
      const removedTx = this.transactions.pop();
      if (removedTx) {
        this.txByHash.delete(removedTx.hash);
        this.txByHash.delete(removedTx.hashBase64);
        if (removedTx.inMsg?.hash) {
          this.txByMsgHash.delete(removedTx.inMsg.hash);
          this.txByMsgHash.delete(Buffer.from(removedTx.inMsg.hash, 'hex').toString('base64'));
        }
        for (const outMsg of removedTx.outMsgs) {
          if (outMsg.hash) {
            this.txByMsgHash.delete(outMsg.hash);
            this.txByMsgHash.delete(Buffer.from(outMsg.hash, 'hex').toString('base64'));
          }
        }
      }
    }
    if (this.traces.length > 500) {
      const removed = this.traces.pop();
      if (removed) this.traceById.delete(removed.traceId);
    }
    for (const l of this.listeners) {
      try {
        l(trace);
      } catch {
        // Ignore subscriber error.
      }
    }
  }

  async sendExternalMessage(boc: Buffer): Promise<SendMessageOutcome> {
    const cell = Cell.fromBoc(boc)[0];
    const hash = cell.hash().toString('hex');
    const hashBase64 = Buffer.from(hash, 'hex').toString('base64');

    let destRaw: string | null = null;
    try {
      const parsed = loadMessage(cell.beginParse());
      if (parsed.info.type === 'external-in' || parsed.info.type === 'internal') {
        destRaw = parsed.info.dest.toRawString();
      }
    } catch {
      // Unparsed external message.
    }

    if (this.nextFault) {
      const fault = this.nextFault;
      this.nextFault = null;
      if (fault.kind === 'delay_ms') {
        const waitMs = Math.max(0, Math.min(fault.delayMs ?? 250, 10_000));
        await new Promise((resolve) => setTimeout(resolve, waitMs));
      } else if (fault.kind === 'out_of_gas' || fault.kind === 'bounce') {
        this.seqno += 1;
        const exitCode = fault.exitCode ?? (fault.kind === 'out_of_gas' ? -14 : 0xffff);
        const targetRaw = fault.targetAddress
          ? Address.parse(fault.targetAddress).toRawString()
          : (destRaw ?? '0:' + '0'.repeat(64));
        const failedTx: IndexedTransaction = {
          hash,
          hashBase64,
          lt: BigInt(this.seqno) * 1_000_000n,
          utime: this.getNow(),
          account: targetRaw,
          origStatus: 'active',
          endStatus: 'active',
          endBalance: 0n,
          totalFees: 0n,
          storageFee: 0n,
          computeFee: 0n,
          actionFee: 0n,
          computeExitCode: exitCode,
          actionResultCode: 0,
          success: false,
          aborted: true,
          destroyed: false,
          inMsg: {
            hash,
            msgType: 'ext_in_msg',
            source: null,
            destination: targetRaw,
            value: 0n,
            fwdFee: 0n,
            ihrFee: 0n,
            importFee: 0n,
            createdLt: 0n,
            createdAt: 0,
            ihrDisabled: true,
            bounce: false,
            bounced: fault.kind === 'bounce',
            opcode: null,
            comment: null,
            bodyBoc: boc.toString('base64'),
            initBoc: null,
          },
          outMsgs: [],
          rawBoc: '',
          traceId: hash,
          parentHash: null,
          childrenHashes: [],
          blockSeqno: this.seqno,
        };
        const trace: IndexedTrace = {
          traceId: hash,
          rootHash: hash,
          utime: failedTx.utime,
          lt: failedTx.lt,
          emulated: false,
          transactions: [failedTx],
          actions: [],
          accountsInvolved: [targetRaw],
        };
        this.recordTrace(trace);
        return { hash, hashBase64, trace };
      }
    }

    if (this.blockTimeMs > 0) {
      await new Promise((resolve) => setTimeout(resolve, this.blockTimeMs));
    }

    await this.rpcCall('sendBoc', { boc: boc.toString('base64') });
    this.seqno += 1;

    const syncedTxs: IndexedTransaction[] = [];
    const accountsSet = new Set<string>();
    if (destRaw) {
      accountsSet.add(destRaw);
      try {
        const rawTxs = await this.rpcCall<UpstreamTxRaw[]>('getTransactions', {
          address: destRaw,
          limit: 3,
        });
        const latest = rawTxs?.[0];
        if (latest) {
          const txHash = normalizeHashHex(latest.transaction_id?.hash);
          const lt = BigInt(latest.transaction_id?.lt ?? String(this.seqno * 1_000_000));
          const inMsg = latest.in_msg ? mapUpstreamMsg(latest.in_msg, true) : null;
          const outMsgs = (latest.out_msgs ?? []).map((m) => mapUpstreamMsg(m, false));
          for (const om of outMsgs) {
            if (om.destination) accountsSet.add(om.destination);
          }
          const totalFees = BigInt(String(latest.fee ?? '0'));
          syncedTxs.push({
            hash: txHash,
            hashBase64: Buffer.from(txHash, 'hex').toString('base64'),
            lt,
            utime: latest.utime ?? this.getNow(),
            account: destRaw,
            origStatus: 'active',
            endStatus: 'active',
            endBalance: 0n,
            totalFees,
            storageFee: BigInt(String(latest.storage_fee ?? '0')),
            computeFee: BigInt(String(latest.other_fee ?? '0')),
            actionFee: 0n,
            computeExitCode: 0,
            actionResultCode: 0,
            success: true,
            aborted: false,
            destroyed: false,
            inMsg,
            outMsgs,
            rawBoc: latest.data ?? '',
            traceId: txHash,
            parentHash: null,
            childrenHashes: [],
            blockSeqno: this.seqno,
          });
        }
      } catch {
        // Upstream node may not index transactions immediately.
      }
    }

    const rootTx = syncedTxs[0];
    const traceId = rootTx?.hash ?? hash;
    const trace: IndexedTrace = {
      traceId,
      rootHash: traceId,
      utime: rootTx?.utime ?? this.getNow(),
      lt: rootTx?.lt ?? BigInt(this.seqno) * 1_000_000n,
      emulated: false,
      transactions: syncedTxs,
      actions: [],
      accountsInvolved: Array.from(accountsSet),
    };
    this.recordTrace(trace);
    return { hash, hashBase64, trace };
  }

  async emulateExternalMessage(boc: Buffer): Promise<EmulationOutcome> {
    const cell = Cell.fromBoc(boc)[0];
    const hash = cell.hash().toString('hex');
    let totalFees = 0n;
    const balanceDeltas: Record<string, bigint> = {};
    const accountsInvolved: string[] = [];

    try {
      const parsed = loadMessage(cell.beginParse());
      if (parsed.info.type === 'external-in' || parsed.info.type === 'internal') {
        const destRaw = parsed.info.dest.toRawString();
        accountsInvolved.push(destRaw);
        const est = await this.rpcCall<{
          source_fees?: {
            in_fwd_fee?: number | string;
            storage_fee?: number | string;
            gas_fee?: number | string;
            fwd_fee?: number | string;
          };
        }>('estimateFee', {
          address: destRaw,
          body: parsed.body.toBoc().toString('base64'),
          init_code: parsed.init?.code ? parsed.init.code.toBoc().toString('base64') : '',
          init_data: parsed.init?.data ? parsed.init.data.toBoc().toString('base64') : '',
          ignore_chksig: true,
        });
        if (est?.source_fees) {
          const f = est.source_fees;
          totalFees =
            BigInt(f.in_fwd_fee ?? 0) +
            BigInt(f.storage_fee ?? 0) +
            BigInt(f.gas_fee ?? 0) +
            BigInt(f.fwd_fee ?? 0);
          balanceDeltas[destRaw] = -totalFees;
        }
      }
    } catch {
      // Upstream simulator may not expose estimateFee; keep zero-fee fallback.
    }

    return {
      trace: {
        traceId: hash,
        rootHash: hash,
        utime: this.getNow(),
        lt: BigInt(this.seqno) * 1_000_000n,
        emulated: true,
        transactions: [],
        actions: [],
        accountsInvolved,
      },
      balanceDeltas,
      totalFees,
      success: true,
    };
  }

  async runGetMethod(
    address: Address,
    method: string,
    stack: TupleItem[] = [],
  ): Promise<GetMethodExecution> {
    const encoded = stack.map((item) => {
      if (item.type === 'int') return ['num', item.value.toString()];
      if (item.type === 'cell') return ['tvm.Cell', item.cell.toBoc().toString('base64')];
      if (item.type === 'slice') return ['tvm.Slice', item.cell.toBoc().toString('base64')];
      if (item.type === 'builder') return ['tvm.Builder', item.cell.toBoc().toString('base64')];
      return ['null'];
    });
    const res = await this.rpcCall<{
      exit_code: number;
      gas_used: number;
      stack: Array<[string, unknown]>;
    }>('runGetMethod', {
      address: address.toRawString(),
      method,
      stack: encoded,
    });
    const parseEntry = (entry: unknown): TupleItem => {
      if (Array.isArray(entry)) {
        const [kind, val] = entry as [string, unknown];
        if (kind === 'num') {
          return { type: 'int', value: parseTvmInt(String(val)) };
        }
        if (kind === 'nan') {
          return { type: 'nan' };
        }
        if (
          (kind === 'cell' || kind === 'slice' || kind === 'builder') &&
          typeof val === 'object' &&
          val !== null &&
          'bytes' in val
        ) {
          return {
            type: kind,
            cell: Cell.fromBase64(String((val as { bytes: string }).bytes)),
          };
        }
        if ((kind === 'tuple' || kind === 'list') && typeof val === 'object' && val !== null && 'elements' in val) {
          const elements = (val as { elements?: unknown[] }).elements ?? [];
          return { type: 'tuple', items: elements.map(parseEntry) };
        }
        return { type: 'null' };
      }
      if (typeof entry === 'object' && entry !== null) {
        const obj = entry as Record<string, unknown>;
        const t = String(obj['@type'] ?? '');
        if (t === 'tvm.stackEntryNumber' && obj.number) return parseEntry(obj.number);
        if (t === 'tvm.numberDecimal') return { type: 'int', value: parseTvmInt(String(obj.number ?? '0')) };
        if (t === 'tvm.stackEntryCell' && obj.cell) return parseEntry(obj.cell);
        if (t === 'tvm.cell') return { type: 'cell', cell: Cell.fromBase64(String(obj.bytes ?? '')) };
        if (t === 'tvm.stackEntrySlice' && obj.slice) return parseEntry(obj.slice);
        if (t === 'tvm.slice') return { type: 'slice', cell: Cell.fromBase64(String(obj.bytes ?? '')) };
        if (t === 'tvm.stackEntryBuilder' && obj.builder) return parseEntry(obj.builder);
        if (t === 'tvm.builder') return { type: 'builder', cell: Cell.fromBase64(String(obj.bytes ?? '')) };
        if ((t === 'tvm.stackEntryTuple' && obj.tuple) || (t === 'tvm.stackEntryList' && obj.list)) {
          return parseEntry(obj.tuple ?? obj.list);
        }
        if (t === 'tvm.tuple' || t === 'tvm.list') {
          const elements = Array.isArray(obj.elements) ? obj.elements : [];
          return { type: 'tuple', items: elements.map(parseEntry) };
        }
      }
      return { type: 'null' };
    };
    const parsedStack: TupleItem[] = (res.stack ?? []).map(parseEntry);
    return {
      success: res.exit_code === 0,
      exitCode: res.exit_code,
      gasUsed: res.gas_used ?? 0,
      stack: parsedStack,
    };
  }

  async sendFromWallet(
    walletIndex: number,
    messages: OutgoingWalletMessage[],
  ): Promise<SendMessageOutcome> {
    const wallet = this.wallets[walletIndex];
    if (!wallet) {
      throw new Error(`Wallet index ${walletIndex} out of range`);
    }
    let seqno = 0;
    try {
      const res = await this.runGetMethod(wallet.address, 'seqno');
      if (res.success && res.stack[0]?.type === 'int') {
        seqno = Number(res.stack[0].value);
      }
    } catch {
      seqno = 0;
    }
    const extCell = buildSignedExternalTransfer({
      wallet,
      globalId: this.globalId,
      seqno,
      messages,
      timeout: this.getNow() + 300,
    });
    return this.sendExternalMessage(extCell.toBoc());
  }

  async fund(_address: Address, _amountNanoton: bigint): Promise<AccountSnapshot> {
    throw new Error('fund() is only available in local sandbox mode; fund accounts via upstream simulator');
  }

  async setBalance(_address: Address, _balanceNanoton: bigint): Promise<AccountSnapshot> {
    throw new Error('setBalance() is only available in local sandbox mode');
  }

  async setCodeData(_address: Address, _code: Cell | null, _data: Cell | null): Promise<AccountSnapshot> {
    throw new Error('setCodeData() is only available in local sandbox mode');
  }

  increaseTime(seconds: number): number {
    this.timeOffset += seconds;
    return this.getNow();
  }

  setTime(unixSeconds: number): number {
    this.timeOffset = unixSeconds - Math.floor(Date.now() / 1000);
    return this.getNow();
  }

  setNextFault(rule: NextFaultRule | null): NextFaultRule | null {
    this.nextFault = rule ? { ...rule } : null;
    return this.nextFault;
  }

  getNextFault(): NextFaultRule | null {
    return this.nextFault ? { ...this.nextFault } : null;
  }

  setBlockTime(ms: number): number {
    this.blockTimeMs = Math.max(0, Math.min(Math.floor(Number(ms) || 0), 15_000));
    return this.blockTimeMs;
  }

  getBlockTime(): number {
    return this.blockTimeMs;
  }

  getDeployedContracts(): DeployedContractRecord[] {
    return [];
  }

  labelContract(address: Address, label: string): DeployedContractRecord {
    const raw = address.toRawString();
    const trimmed = label.trim();
    if (trimmed) {
      this.contractLabels.set(raw, trimmed);
    } else {
      this.contractLabels.delete(raw);
    }
    return {
      rawAddress: raw,
      friendlyAddress: address.toString({ testOnly: this.globalId === -3, bounceable: true }),
      deployedAt: this.getNow(),
      label: trimmed || undefined,
    };
  }

  async createWallet(): Promise<SeededWallet> {
    throw new Error('createWallet() is only available in local sandbox mode');
  }

  snapshot(): string {
    throw new Error('snapshot() is only available in local sandbox mode');
  }

  async revert(_snapshotId: string): Promise<boolean> {
    return false;
  }

  async reset(): Promise<void> {
    throw new Error('reset() is only available in local sandbox mode');
  }

  exportSnapshot(): string {
    throw new Error('exportSnapshot() is only available in local sandbox mode');
  }

  async importSnapshot(_json: string): Promise<void> {
    throw new Error('importSnapshot() is only available in local sandbox mode');
  }

  async deployMockJetton(): Promise<JettonMasterRecord> {
    throw new Error('deployMockJetton() is only available in local sandbox mode');
  }

  async mintMockJetton(): Promise<JettonWalletRecord> {
    throw new Error('mintMockJetton() is only available in local sandbox mode');
  }

  async deployMockNftCollection(): Promise<NftCollectionRecord> {
    throw new Error('deployMockNftCollection() is only available in local sandbox mode');
  }

  async mintMockNft(): Promise<NftItemRecord> {
    throw new Error('mintMockNft() is only available in local sandbox mode');
  }

  getTransactions(filter?: { address?: string; limit?: number; beforeLt?: bigint }): IndexedTransaction[] {
    let list = this.transactions;
    if (filter?.address) {
      list = list.filter((t) => t.account === filter.address);
    }
    if (filter?.beforeLt !== undefined) {
      list = list.filter((t) => t.lt < filter.beforeLt!);
    }
    const limit = filter?.limit ?? 50;
    return list.slice(0, limit);
  }

  getTransactionByHash(hash: string): IndexedTransaction | null {
    return this.txByHash.get(hash) ?? null;
  }

  getTransactionByMessageHash(hash: string): IndexedTransaction | null {
    return this.txByMsgHash.get(hash) ?? null;
  }

  getTraces(filter?: { address?: string; limit?: number }): IndexedTrace[] {
    let list = this.traces;
    if (filter?.address) {
      list = list.filter((t) => t.accountsInvolved.includes(filter.address!));
    }
    const limit = filter?.limit ?? 50;
    return list.slice(0, limit);
  }

  getTraceById(traceId: string): IndexedTrace | null {
    return this.traceById.get(traceId) ?? null;
  }

  getJettonMaster(): JettonMasterRecord | null {
    return null;
  }

  getJettonMasters(): JettonMasterRecord[] {
    return [];
  }

  getJettonHolders(): JettonWalletRecord[] {
    return [];
  }

  getAccountJettons(): JettonWalletRecord[] {
    return [];
  }

  getNftCollection(): NftCollectionRecord | null {
    return null;
  }

  getNftCollections(): NftCollectionRecord[] {
    return [];
  }

  getNftItem(): NftItemRecord | null {
    return null;
  }

  getAccountNfts(): NftItemRecord[] {
    return [];
  }

  getCollectionNfts(): NftItemRecord[] {
    return [];
  }

  subscribe(listener: (trace: IndexedTrace) => void): () => void {
    this.listeners.add(listener);
    return () => {
      this.listeners.delete(listener);
    };
  }

  async close(): Promise<void> {
    this.listeners.clear();
  }
}
