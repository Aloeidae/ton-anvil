import { Address, Cell, type TupleItem } from '@ton/core';
import { buildSignedExternalTransfer, deriveSeededWallets } from './wallets.js';
import type {
  AccountSnapshot,
  AccountStatus,
  ChainEngine,
  EmulationOutcome,
  GetMethodExecution,
  IndexedTrace,
  IndexedTransaction,
  JettonMasterRecord,
  JettonWalletRecord,
  NftCollectionRecord,
  NftItemRecord,
  OutgoingWalletMessage,
  SeededWallet,
  SendMessageOutcome,
  TonAnvilOptions,
} from '../types.js';

// Companion adapter that lets ton-anvil layer TonAPI v2, Local TonConnect, and
// Playwright E2E fixtures on top of an external Toncenter-compatible node such as acton simulator.
export class UpstreamAdapter implements ChainEngine {
  readonly mode = 'upstream' as const;
  readonly globalId: number;
  readonly network = 'local' as const;

  private readonly upstreamBase: string;
  private wallets: SeededWallet[] = [];
  private listeners = new Set<(trace: IndexedTrace) => void>();
  private seqno = 1;
  private timeOffset = 0;

  private constructor(upstreamUrl: string, globalId: number) {
    this.upstreamBase = upstreamUrl.replace(/\/+$/, '');
    this.globalId = globalId;
  }

  static async create(opts: TonAnvilOptions & { upstream: string }): Promise<UpstreamAdapter> {
    const adapter = new UpstreamAdapter(opts.upstream, opts.globalId ?? -3);
    adapter.wallets = await deriveSeededWallets({
      count: opts.accounts ?? 10,
      version: opts.walletVersion ?? 'v4r2',
      globalId: adapter.globalId,
      mnemonic: opts.mnemonic,
    });
    return adapter;
  }

  private async rpcCall<T>(method: string, params: Record<string, unknown>): Promise<T> {
    const endpoint = this.upstreamBase.endsWith('/jsonRPC')
      ? this.upstreamBase
      : `${this.upstreamBase}/api/v2/jsonRPC`;
    const res = await fetch(endpoint, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ id: '1', jsonrpc: '2.0', method, params }),
    });
    if (!res.ok) {
      throw new Error(`Upstream RPC ${method} HTTP ${res.status}`);
    }
    const json = (await res.json()) as { ok: boolean; result?: T; error?: string };
    if (!json.ok || json.result === undefined) {
      throw new Error(`Upstream RPC ${method} failed: ${json.error ?? 'unknown error'}`);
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

    const lastHash = info.last_transaction_id?.hash
      ? Buffer.from(info.last_transaction_id.hash, 'base64').toString('hex')
      : '0'.repeat(64);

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
      interfaces: [],
      getMethods: [],
      isWallet: this.wallets.some((w) => w.rawAddress === raw),
    };
  }

  async sendExternalMessage(boc: Buffer): Promise<SendMessageOutcome> {
    const cell = Cell.fromBoc(boc)[0];
    const hash = cell.hash().toString('hex');
    const hashBase64 = Buffer.from(hash, 'hex').toString('base64');
    await this.rpcCall('sendBoc', { boc: boc.toString('base64') });
    this.seqno += 1;

    const trace: IndexedTrace = {
      traceId: hash,
      rootHash: hash,
      utime: this.getNow(),
      lt: BigInt(this.seqno) * 1_000_000n,
      emulated: false,
      transactions: [],
      actions: [],
      accountsInvolved: [],
    };
    for (const l of this.listeners) {
      try {
        l(trace);
      } catch {
        // Ignore subscriber error.
      }
    }
    return { hash, hashBase64, trace };
  }

  async emulateExternalMessage(boc: Buffer): Promise<EmulationOutcome> {
    const cell = Cell.fromBoc(boc)[0];
    const hash = cell.hash().toString('hex');
    return {
      trace: {
        traceId: hash,
        rootHash: hash,
        utime: this.getNow(),
        lt: BigInt(this.seqno) * 1_000_000n,
        emulated: true,
        transactions: [],
        actions: [],
        accountsInvolved: [],
      },
      balanceDeltas: {},
      totalFees: 0n,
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
    const parsedStack: TupleItem[] = (res.stack ?? []).map((entry) => {
      const [kind, val] = entry;
      if (kind === 'num') {
        return { type: 'int', value: BigInt(String(val)) };
      }
      if (kind === 'cell' && typeof val === 'object' && val !== null && 'bytes' in val) {
        return { type: 'cell', cell: Cell.fromBase64(String((val as { bytes: string }).bytes)) };
      }
      return { type: 'null' };
    });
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

  getTransactions(): IndexedTransaction[] {
    return [];
  }

  getTransactionByHash(): IndexedTransaction | null {
    return null;
  }

  getTraces(): IndexedTrace[] {
    return [];
  }

  getTraceById(): IndexedTrace | null {
    return null;
  }

  getJettonMaster(): JettonMasterRecord | null {
    return null;
  }

  getJettonMasters(): JettonMasterRecord[] {
    return [];
  }

  getAccountJettons(): JettonWalletRecord[] {
    return [];
  }

  getNftCollection(): NftCollectionRecord | null {
    return null;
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
