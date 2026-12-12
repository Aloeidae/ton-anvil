import { createHash } from 'node:crypto';
import {
  Address,
  beginCell,
  Cell,
  loadMessage,
  toNano,
  type TupleItem,
} from '@ton/core';
import {
  Blockchain,
  createEmptyShardAccount,
  createShardAccount,
  RemoteBlockchainStorage,
  snapshotFromSerializable,
  snapshotToSerializable,
  wrapTonClient4ForRemote,
  type BlockchainSnapshot,
} from '@ton/sandbox';
import { TonClient4 } from '@ton/ton';
import { ChainIndexer, type IndexerSnapshotState } from './indexer.js';
import {
  buildSignedExternalTransfer,
  createWalletContract,
  deriveSeededWallets,
} from './wallets.js';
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
  WalletVersion,
} from '../types.js';

interface SavedSnapshot {
  chain: BlockchainSnapshot;
  indexer: IndexerSnapshotState;
}

const DEFAULT_FORK_ENDPOINTS: Record<string, string> = {
  mainnet: 'https://mainnet-v4.tonhubapi.com',
  testnet: 'https://testnet-v4.tonhubapi.com',
};

function mapAccountStateType(stateType: string): AccountStatus {
  if (stateType === 'active') return 'active';
  if (stateType === 'frozen') return 'frozen';
  return 'uninit';
}

function deterministicAddress(seed: string): Address {
  const hash = createHash('sha256').update(seed).digest();
  return new Address(0, hash);
}

export class SandboxEngine implements ChainEngine {
  readonly mode = 'sandbox' as const;
  readonly globalId: number;
  readonly network: 'local' | 'mainnet' | 'testnet';

  private blockchain!: Blockchain;
  private wallets: SeededWallet[] = [];
  private walletByRaw = new Map<string, SeededWallet>();
  private indexer = new ChainIndexer();
  private snapshots = new Map<string, SavedSnapshot>();
  private nextSnapshotNum = 1;
  private initialSnapshot!: SavedSnapshot;

  private readonly walletCount: number;
  private readonly initialBalance: bigint;
  private readonly walletVersion: WalletVersion;
  private readonly mnemonic?: string;
  private readonly forkSpec?: string;
  private readonly forkBlock?: number;

  private constructor(opts: TonAnvilOptions) {
    this.walletCount = opts.accounts ?? 10;
    this.initialBalance = toNano(String(opts.balanceTon ?? 10000));
    this.walletVersion = opts.walletVersion ?? 'v4r2';
    this.mnemonic = opts.mnemonic;
    this.forkSpec = opts.fork;
    this.forkBlock = opts.forkBlock;

    if (opts.fork === 'mainnet') {
      this.network = 'mainnet';
      this.globalId = opts.globalId ?? -239;
    } else if (opts.fork === 'testnet') {
      this.network = 'testnet';
      this.globalId = opts.globalId ?? -3;
    } else {
      this.network = 'local';
      this.globalId = opts.globalId ?? -3;
    }
  }

  static async create(opts: TonAnvilOptions = {}): Promise<SandboxEngine> {
    const engine = new SandboxEngine(opts);
    await engine.init();
    return engine;
  }

  private async init(): Promise<void> {
    if (this.forkSpec) {
      const endpoint = DEFAULT_FORK_ENDPOINTS[this.forkSpec] ?? this.forkSpec;
      const client4 = new TonClient4({ endpoint });
      this.blockchain = await Blockchain.create({
        storage: new RemoteBlockchainStorage(wrapTonClient4ForRemote(client4), this.forkBlock),
      });
    } else {
      this.blockchain = await Blockchain.create();
    }

    this.blockchain.now = Math.floor(Date.now() / 1000);
    this.wallets = await deriveSeededWallets({
      count: this.walletCount,
      version: this.walletVersion,
      globalId: this.globalId,
      mnemonic: this.mnemonic,
    });

    this.walletByRaw.clear();
    for (const w of this.wallets) {
      this.walletByRaw.set(w.rawAddress, w);
      const contract = createWalletContract(w, this.globalId);
      await this.blockchain.setShardAccount(
        w.address,
        createShardAccount({
          address: w.address,
          code: contract.init.code,
          data: contract.init.data,
          balance: this.initialBalance,
        }),
      );
    }

    this.indexer.clear();
    this.snapshots.clear();
    this.initialSnapshot = {
      chain: this.blockchain.snapshot(),
      indexer: this.indexer.captureState(),
    };
  }

  getNow(): number {
    return this.blockchain.now ?? Math.floor(Date.now() / 1000);
  }

  getSeqno(): number {
    return this.indexer.getSeqno();
  }

  getWallets(): SeededWallet[] {
    return this.wallets;
  }

  async getAccount(address: Address): Promise<AccountSnapshot> {
    const raw = address.toRawString();
    const friendly = address.toString({ testOnly: this.globalId === -3, bounceable: false });
    const sc = await this.blockchain.getContract(address);
    const acc = sc.account.account;
    const seeded = this.walletByRaw.get(raw);
    const jettonMaster = this.indexer.getJettonMaster(raw);
    const nftCol = this.indexer.getNftCollection(raw);
    const nftItem = this.indexer.getNftItem(raw);

    const interfaces: string[] = [];
    const getMethods: string[] = [];
    if (seeded) {
      interfaces.push(seeded.version === 'v5r1' ? 'wallet_v5r1' : 'wallet_v4r2');
      getMethods.push('seqno', 'get_public_key');
    }
    if (jettonMaster) {
      interfaces.push('jetton_master');
      getMethods.push('get_jetton_data', 'get_wallet_address');
    }
    if (nftCol) {
      interfaces.push('nft_collection');
      getMethods.push('get_collection_data', 'get_nft_address_by_index');
    }
    if (nftItem) {
      interfaces.push('nft_item');
      getMethods.push('get_nft_data');
    }

    if (!acc) {
      return {
        address: raw,
        friendlyAddress: friendly,
        balance: 0n,
        status: 'nonexist',
        codeBoc: null,
        dataBoc: null,
        lastTxLt: 0n,
        lastTxHash: '0'.repeat(64),
        lastActivity: 0,
        storageUsedCells: 0,
        storageUsedBits: 0,
        storageLastPaid: 0,
        duePayment: 0n,
        interfaces,
        getMethods,
        isWallet: Boolean(seeded),
        name: seeded ? `Anvil Wallet #${seeded.index}` : jettonMaster?.name ?? nftCol?.name ?? nftItem?.name,
      };
    }

    const state = acc.storage.state;
    const status = mapAccountStateType(state.type);
    const codeBoc =
      state.type === 'active' && state.state.code
        ? state.state.code.toBoc().toString('base64')
        : null;
    const dataBoc =
      state.type === 'active' && state.state.data
        ? state.state.data.toBoc().toString('base64')
        : null;

    const lastTxHash = sc.account.lastTransactionHash.toString(16).padStart(64, '0');
    const lastTx = this.indexer.getTransactions({ address: raw, limit: 1 })[0];

    return {
      address: raw,
      friendlyAddress: friendly,
      balance: acc.storage.balance.coins,
      status,
      codeBoc,
      dataBoc,
      lastTxLt: sc.account.lastTransactionLt,
      lastTxHash,
      lastActivity: lastTx?.utime ?? this.getNow(),
      storageUsedCells: Number(acc.storageStats.used.cells),
      storageUsedBits: Number(acc.storageStats.used.bits),
      storageLastPaid: acc.storageStats.lastPaid,
      duePayment: acc.storageStats.duePayment ?? 0n,
      interfaces,
      getMethods,
      isWallet: Boolean(seeded),
      name: seeded ? `Anvil Wallet #${seeded.index}` : jettonMaster?.name ?? nftCol?.name ?? nftItem?.name,
    };
  }

  async sendExternalMessage(boc: Buffer): Promise<SendMessageOutcome> {
    const cell = Cell.fromBoc(boc)[0];
    const parsed = loadMessage(cell.beginParse());
    const result = await this.blockchain.sendMessage(parsed);

    const trace = this.indexer.buildTrace(result.transactions, false);
    const endBalances = new Map<string, bigint>();
    for (const addrStr of trace.accountsInvolved) {
      const sc = await this.blockchain.getContract(Address.parse(addrStr));
      endBalances.set(addrStr, sc.balance);
    }

    this.indexer.recordTrace(trace, endBalances);

    const extHash = cell.hash().toString('hex');
    return {
      hash: extHash,
      hashBase64: Buffer.from(extHash, 'hex').toString('base64'),
      trace,
    };
  }

  async emulateExternalMessage(boc: Buffer): Promise<EmulationOutcome> {
    const preSnap = this.blockchain.snapshot();
    const cell = Cell.fromBoc(boc)[0];
    const parsed = loadMessage(cell.beginParse());

    const preBalances = new Map<string, bigint>();
    let trace: IndexedTrace;
    const balanceDeltas: Record<string, bigint> = {};
    let totalFees = 0n;

    try {
      // Collect destination balance before execution if known.
      if (parsed.info.type === 'external-in' || parsed.info.type === 'internal') {
        const dest = parsed.info.dest;
        const sc = await this.blockchain.getContract(dest);
        preBalances.set(dest.toRawString(), sc.balance);
      }

      const result = await this.blockchain.sendMessage(parsed);
      trace = this.indexer.buildTrace(result.transactions, true);

      for (const addrStr of trace.accountsInvolved) {
        const afterSc = await this.blockchain.getContract(Address.parse(addrStr));
        const afterBal = afterSc.balance;
        for (const tx of trace.transactions) {
          if (tx.account === addrStr) {
            tx.endBalance = afterBal;
          }
        }
        balanceDeltas[addrStr] = afterBal;
      }

      for (const tx of trace.transactions) {
        totalFees += tx.totalFees;
      }
    } finally {
      await this.blockchain.loadFrom(preSnap);
    }

    // Compute exact delta by reading pre-state after restore for every touched account.
    for (const addrStr of Object.keys(balanceDeltas)) {
      const beforeSc = await this.blockchain.getContract(Address.parse(addrStr));
      balanceDeltas[addrStr] = balanceDeltas[addrStr] - beforeSc.balance;
    }

    const success = trace.transactions.length > 0 && trace.transactions.every((t) => t.success);
    return {
      trace,
      balanceDeltas,
      totalFees,
      success,
    };
  }

  async runGetMethod(
    address: Address,
    method: string,
    stack: TupleItem[] = [],
  ): Promise<GetMethodExecution> {
    try {
      const res = await this.blockchain.runGetMethod(address, method, stack, {
        now: this.getNow(),
      });
      return {
        success: res.exitCode === 0,
        exitCode: res.exitCode,
        gasUsed: Number(res.gasUsed),
        stack: res.stack,
      };
    } catch (err) {
      const e = err as { exitCode?: number; gasUsed?: bigint };
      return {
        success: false,
        exitCode: typeof e.exitCode === 'number' ? e.exitCode : -13,
        gasUsed: typeof e.gasUsed === 'bigint' ? Number(e.gasUsed) : 0,
        stack: [],
      };
    }
  }

  async sendFromWallet(
    walletIndex: number,
    messages: OutgoingWalletMessage[],
  ): Promise<SendMessageOutcome> {
    const wallet = this.wallets[walletIndex];
    if (!wallet) {
      throw new Error(`Wallet index ${walletIndex} out of range (0..${this.wallets.length - 1})`);
    }

    let seqno = 0;
    const seqRes = await this.runGetMethod(wallet.address, 'seqno');
    if (seqRes.success && seqRes.stack.length > 0 && seqRes.stack[0].type === 'int') {
      seqno = Number(seqRes.stack[0].value);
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

  async fund(address: Address, amountNanoton: bigint): Promise<AccountSnapshot> {
    const current = await this.getAccount(address);
    return this.setBalance(address, current.balance + amountNanoton);
  }

  async setBalance(address: Address, balanceNanoton: bigint): Promise<AccountSnapshot> {
    const sc = await this.blockchain.getContract(address);
    const acc = sc.account.account;
    if (acc && acc.storage.state.type === 'active' && acc.storage.state.state.code && acc.storage.state.state.data) {
      await this.blockchain.setShardAccount(
        address,
        createShardAccount({
          address,
          code: acc.storage.state.state.code,
          data: acc.storage.state.state.data,
          balance: balanceNanoton,
        }),
      );
    } else {
      const empty = createEmptyShardAccount(address);
      empty.account = {
        addr: address,
        storageStats: {
          used: { cells: 0n, bits: 0n },
          storageExtra: null,
          lastPaid: this.getNow(),
        },
        storage: {
          lastTransLt: sc.account.lastTransactionLt,
          balance: { coins: balanceNanoton },
          state: { type: 'uninit' },
        },
      };
      await this.blockchain.setShardAccount(address, empty);
    }
    return this.getAccount(address);
  }

  async setCodeData(
    address: Address,
    code: Cell | null,
    data: Cell | null,
  ): Promise<AccountSnapshot> {
    const current = await this.getAccount(address);
    if (!code || !data) {
      const empty = createEmptyShardAccount(address);
      await this.blockchain.setShardAccount(address, empty);
      return this.getAccount(address);
    }
    await this.blockchain.setShardAccount(
      address,
      createShardAccount({
        address,
        code,
        data,
        balance: current.balance > 0n ? current.balance : toNano('1'),
      }),
    );
    return this.getAccount(address);
  }

  increaseTime(seconds: number): number {
    const next = this.getNow() + seconds;
    this.blockchain.now = next;
    return next;
  }

  setTime(unixSeconds: number): number {
    this.blockchain.now = unixSeconds;
    return unixSeconds;
  }

  snapshot(): string {
    const id = `0x${(this.nextSnapshotNum++).toString(16)}`;
    this.snapshots.set(id, {
      chain: this.blockchain.snapshot(),
      indexer: this.indexer.captureState(),
    });
    return id;
  }

  async revert(snapshotId: string): Promise<boolean> {
    const saved = this.snapshots.get(snapshotId);
    if (!saved) return false;
    await this.blockchain.loadFrom(saved.chain);
    this.indexer.restoreState(saved.indexer);
    return true;
  }

  async reset(): Promise<void> {
    await this.blockchain.loadFrom(this.initialSnapshot.chain);
    this.indexer.restoreState(this.initialSnapshot.indexer);
    this.snapshots.clear();
  }

  exportSnapshot(): string {
    const serializable = snapshotToSerializable(this.blockchain.snapshot());
    const idx = this.indexer.captureState();
    return JSON.stringify(
      {
        version: 1,
        now: this.getNow(),
        globalId: this.globalId,
        chain: serializable,
        indexer: idx,
      },
      (_k, v) => (typeof v === 'bigint' ? v.toString() : v),
      2,
    );
  }

  async importSnapshot(json: string): Promise<void> {
    const parsed = JSON.parse(json) as {
      now?: number;
      chain: Parameters<typeof snapshotFromSerializable>[0];
      indexer?: {
        seqno?: number;
        jettonMasters?: Array<Record<string, unknown>>;
        jettonWallets?: Array<Record<string, unknown>>;
        nftCollections?: NftCollectionRecord[];
        nftItems?: NftItemRecord[];
      };
    };
    const chainSnap = snapshotFromSerializable(parsed.chain);
    await this.blockchain.loadFrom(chainSnap);
    if (typeof parsed.now === 'number') {
      this.blockchain.now = parsed.now;
    }
    this.indexer.clear();
    if (parsed.indexer?.jettonMasters) {
      for (const j of parsed.indexer.jettonMasters) {
        this.indexer.registerJettonMaster({
          address: String(j.address),
          adminAddress: String(j.adminAddress),
          name: String(j.name),
          symbol: String(j.symbol),
          decimals: Number(j.decimals),
          image: String(j.image ?? ''),
          description: String(j.description ?? ''),
          totalSupply: BigInt(String(j.totalSupply ?? '0')),
          mintable: Boolean(j.mintable),
        });
      }
    }
    if (parsed.indexer?.jettonWallets) {
      for (const w of parsed.indexer.jettonWallets) {
        this.indexer.upsertJettonWallet({
          walletAddress: String(w.walletAddress),
          ownerAddress: String(w.ownerAddress),
          masterAddress: String(w.masterAddress),
          balance: BigInt(String(w.balance ?? '0')),
        });
      }
    }
    if (parsed.indexer?.nftCollections) {
      for (const c of parsed.indexer.nftCollections) {
        this.indexer.registerNftCollection(c);
      }
    }
    if (parsed.indexer?.nftItems) {
      for (const n of parsed.indexer.nftItems) {
        this.indexer.upsertNftItem(n);
      }
    }
  }

  async deployMockJetton(params: {
    name: string;
    symbol: string;
    decimals?: number;
    adminAddress?: Address;
    image?: string;
    description?: string;
  }): Promise<JettonMasterRecord> {
    const admin = params.adminAddress ?? this.wallets[0].address;
    const addr = deterministicAddress(
      `ton-anvil-jetton:${params.symbol}:${params.name}:${admin.toRawString()}`,
    );
    const dataCell = beginCell()
      .storeUint(0x6a657474, 32)
      .storeStringTail(params.symbol)
      .endCell();
    // Minimal active placeholder account on-chain so Toncenter/TonAPI account queries succeed.
    const codeCell = beginCell().endCell();
    await this.blockchain.setShardAccount(
      addr,
      createShardAccount({
        address: addr,
        code: codeCell,
        data: dataCell,
        balance: toNano('1'),
      }),
    );

    const record: JettonMasterRecord = {
      address: addr.toRawString(),
      adminAddress: admin.toRawString(),
      name: params.name,
      symbol: params.symbol,
      decimals: params.decimals ?? 9,
      image: params.image ?? '',
      description: params.description ?? `${params.name} mock jetton on ton-anvil`,
      totalSupply: 0n,
      mintable: true,
    };
    this.indexer.registerJettonMaster(record);
    return record;
  }

  async mintMockJetton(
    masterAddress: Address,
    recipient: Address,
    amount: bigint,
  ): Promise<JettonWalletRecord> {
    const masterRaw = masterAddress.toRawString();
    const master = this.indexer.getJettonMaster(masterRaw);
    if (!master) {
      throw new Error(`Mock jetton master not found: ${masterRaw}`);
    }

    const ownerRaw = recipient.toRawString();
    const walletAddr = deterministicAddress(`ton-anvil-jw:${masterRaw}:${ownerRaw}`);
    const existing = this.indexer
      .getAccountJettons(ownerRaw)
      .find((w) => w.masterAddress === masterRaw);
    const nextBalance = (existing?.balance ?? 0n) + amount;

    const dataCell = beginCell()
      .storeCoins(nextBalance)
      .storeAddress(recipient)
      .storeAddress(masterAddress)
      .endCell();
    await this.blockchain.setShardAccount(
      walletAddr,
      createShardAccount({
        address: walletAddr,
        code: beginCell().endCell(),
        data: dataCell,
        balance: toNano('0.1'),
      }),
    );

    master.totalSupply += amount;
    this.indexer.registerJettonMaster(master);

    const record: JettonWalletRecord = {
      walletAddress: walletAddr.toRawString(),
      ownerAddress: ownerRaw,
      masterAddress: masterRaw,
      balance: nextBalance,
    };
    this.indexer.upsertJettonWallet(record);
    return record;
  }

  async deployMockNftCollection(params: {
    name: string;
    description?: string;
    ownerAddress?: Address;
    image?: string;
  }): Promise<NftCollectionRecord> {
    const owner = params.ownerAddress ?? this.wallets[0].address;
    const addr = deterministicAddress(
      `ton-anvil-nft-col:${params.name}:${owner.toRawString()}`,
    );
    const contentCell = beginCell()
      .storeUint(0x01, 8)
      .storeStringTail(params.name)
      .endCell();
    await this.blockchain.setShardAccount(
      addr,
      createShardAccount({
        address: addr,
        code: beginCell().endCell(),
        data: contentCell,
        balance: toNano('1'),
      }),
    );

    const record: NftCollectionRecord = {
      address: addr.toRawString(),
      ownerAddress: owner.toRawString(),
      name: params.name,
      description: params.description ?? `${params.name} mock NFT collection`,
      image: params.image ?? '',
      nextItemIndex: 0,
      rawContentBoc: contentCell.toBoc().toString('hex'),
    };
    this.indexer.registerNftCollection(record);
    return record;
  }

  async mintMockNft(
    collectionAddress: Address,
    owner: Address,
    metadata?: { name?: string; description?: string; image?: string },
  ): Promise<NftItemRecord> {
    const colRaw = collectionAddress.toRawString();
    const col = this.indexer.getNftCollection(colRaw);
    if (!col) {
      throw new Error(`Mock NFT collection not found: ${colRaw}`);
    }

    const idx = col.nextItemIndex;
    const itemAddr = deterministicAddress(`ton-anvil-nft-item:${colRaw}:${idx}`);
    const dataCell = beginCell()
      .storeUint(idx, 64)
      .storeAddress(collectionAddress)
      .storeAddress(owner)
      .endCell();
    await this.blockchain.setShardAccount(
      itemAddr,
      createShardAccount({
        address: itemAddr,
        code: beginCell().endCell(),
        data: dataCell,
        balance: toNano('0.1'),
      }),
    );

    col.nextItemIndex += 1;
    this.indexer.registerNftCollection(col);

    const item: NftItemRecord = {
      address: itemAddr.toRawString(),
      collectionAddress: colRaw,
      ownerAddress: owner.toRawString(),
      index: idx,
      name: metadata?.name ?? `${col.name} #${idx}`,
      description: metadata?.description ?? col.description,
      image: metadata?.image ?? col.image,
    };
    this.indexer.upsertNftItem(item);
    return item;
  }

  getTransactions(filter?: { address?: string; limit?: number; beforeLt?: bigint }): IndexedTransaction[] {
    return this.indexer.getTransactions(filter);
  }

  getTransactionByHash(hash: string): IndexedTransaction | null {
    return this.indexer.getTransactionByHash(hash);
  }

  getTraces(filter?: { address?: string; limit?: number }): IndexedTrace[] {
    return this.indexer.getTraces(filter);
  }

  getTraceById(traceId: string): IndexedTrace | null {
    return this.indexer.getTraceById(traceId);
  }

  getJettonMaster(address: string): JettonMasterRecord | null {
    return this.indexer.getJettonMaster(address);
  }

  getJettonMasters(): JettonMasterRecord[] {
    return this.indexer.getJettonMasters();
  }

  getAccountJettons(ownerAddress: string): JettonWalletRecord[] {
    return this.indexer.getAccountJettons(ownerAddress);
  }

  getNftCollection(address: string): NftCollectionRecord | null {
    return this.indexer.getNftCollection(address);
  }

  getNftItem(address: string): NftItemRecord | null {
    return this.indexer.getNftItem(address);
  }

  getAccountNfts(ownerAddress: string): NftItemRecord[] {
    return this.indexer.getAccountNfts(ownerAddress);
  }

  getCollectionNfts(collectionAddress: string): NftItemRecord[] {
    return this.indexer.getCollectionNfts(collectionAddress);
  }

  subscribe(listener: (trace: IndexedTrace) => void): () => void {
    return this.indexer.subscribe(listener);
  }

  async close(): Promise<void> {
    this.snapshots.clear();
  }
}
