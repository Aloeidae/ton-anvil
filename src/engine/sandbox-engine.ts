import {
  Address,
  beginCell,
  Cell,
  contractAddress,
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
import {
  jettonMinterCode,
  jettonWalletCode,
  nftCollectionCode,
  nftItemCode,
} from '../contracts/compiled.js';
import {
  createCachedRemoteStorageClient,
  createTonCenterRemoteStorageClient,
} from './fork-cache.js';
import {
  ChainIndexer,
  OP_JETTON_BURN,
  OP_JETTON_INTERNAL_TRANSFER,
  OP_JETTON_TRANSFER,
  OP_NFT_TRANSFER,
  type IndexerSnapshotState,
} from './indexer.js';
import {
  buildSignedExternalTransfer,
  createWalletContract,
  deriveSeededWallets,
  deriveWalletAtIndex,
} from './wallets.js';
import type {
  AccountSnapshot,
  AccountStatus,
  ChainEngine,
  DeployedContractRecord,
  EmulationOutcome,
  GetMethodExecution,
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
  TraceBalanceDiff,
  WalletVersion,
} from '../types.js';

interface SavedSnapshot {
  chain: BlockchainSnapshot;
  indexer: IndexerSnapshotState;
}

const DEFAULT_FORK_ENDPOINTS: Record<string, string> = {
  mainnet: 'https://toncenter.com/api/v2',
  testnet: 'https://testnet.toncenter.com/api/v2',
};

function mapAccountStateType(stateType: string): AccountStatus {
  if (stateType === 'active') return 'active';
  if (stateType === 'frozen') return 'frozen';
  return 'uninit';
}

function buildJettonMinterData(params: {
  totalSupply: bigint;
  adminAddress: Address;
  content: Cell;
  walletCode: Cell;
}): Cell {
  return beginCell()
    .storeCoins(params.totalSupply)
    .storeAddress(params.adminAddress)
    .storeRef(params.content)
    .storeRef(params.walletCode)
    .endCell();
}

function buildJettonWalletData(params: {
  balance: bigint;
  ownerAddress: Address;
  minterAddress: Address;
  walletCode: Cell;
}): Cell {
  return beginCell()
    .storeCoins(params.balance)
    .storeAddress(params.ownerAddress)
    .storeAddress(params.minterAddress)
    .storeRef(params.walletCode)
    .endCell();
}

function buildNftCollectionData(params: {
  ownerAddress: Address;
  nextItemIndex: bigint;
  content: Cell;
  itemCode: Cell;
}): Cell {
  return beginCell()
    .storeAddress(params.ownerAddress)
    .storeUint(params.nextItemIndex, 64)
    .storeRef(params.content)
    .storeRef(params.itemCode)
    .endCell();
}

function buildNftItemInitData(index: bigint, collectionAddress: Address): Cell {
  return beginCell().storeUint(index, 64).storeAddress(collectionAddress).endCell();
}

function buildNftItemData(params: {
  index: bigint;
  collectionAddress: Address;
  ownerAddress: Address;
  content: Cell;
}): Cell {
  return beginCell()
    .storeUint(params.index, 64)
    .storeAddress(params.collectionAddress)
    .storeAddress(params.ownerAddress)
    .storeRef(params.content)
    .endCell();
}

function parseSliceAddress(item: TupleItem | undefined): Address | null {
  if (!item || (item.type !== 'slice' && item.type !== 'cell')) return null;
  try {
    return item.cell.beginParse().loadAddress();
  } catch {
    return null;
  }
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
  private nextFault: NextFaultRule | null = null;
  private blockTimeMs = 0;

  private readonly walletCount: number;
  private readonly initialBalance: bigint;
  private readonly walletVersion: WalletVersion;
  private readonly mnemonic?: string;
  private readonly forkSpec?: string;
  private readonly forkBlock?: number;
  private readonly forkCacheDir?: string;
  private readonly jettonWalletCodeHash = jettonWalletCode().hash().toString('hex');
  private readonly nftItemCodeHash = nftItemCode().hash().toString('hex');

  private constructor(opts: TonAnvilOptions) {
    this.walletCount = opts.accounts ?? 10;
    this.initialBalance = toNano(String(opts.balanceTon ?? 10000));
    this.walletVersion = opts.walletVersion ?? 'v4r2';
    this.mnemonic = opts.mnemonic;
    this.forkSpec = opts.fork;
    this.forkBlock = opts.forkBlock;
    this.forkCacheDir = opts.forkCacheDir;
    this.blockTimeMs = Math.max(0, Math.min(Number(opts.blockTimeMs ?? 0) || 0, 15_000));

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
    this.wallets = await deriveSeededWallets({
      count: this.walletCount,
      version: this.walletVersion,
      globalId: this.globalId,
      mnemonic: this.mnemonic,
    });
    const seededSet = new Set(this.wallets.map((w) => w.rawAddress));

    if (this.forkSpec) {
      const endpoint = DEFAULT_FORK_ENDPOINTS[this.forkSpec] ?? this.forkSpec;
      const isTonCenter = endpoint.includes('/api/v2');
      let baseClient = isTonCenter
        ? createTonCenterRemoteStorageClient(endpoint, {
            apiKey: process.env.TONCENTER_API_KEY,
            skipAddresses: seededSet,
          })
        : wrapTonClient4ForRemote(new TonClient4({ endpoint }));
      if (!isTonCenter) {
        const rawInner = baseClient;
        baseClient = {
          getLastBlockSeqno: () => rawInner.getLastBlockSeqno(),
          getAccount: async (seqno, address) => {
            if (seededSet.has(address.toRawString())) {
              return { balance: 0n, state: { type: 'uninit' } };
            }
            return rawInner.getAccount(seqno, address);
          },
        };
      }
      const remoteClient = this.forkCacheDir
        ? createCachedRemoteStorageClient(baseClient, this.forkCacheDir, seededSet)
        : baseClient;
      this.blockchain = await Blockchain.create({
        storage: new RemoteBlockchainStorage(remoteClient, this.forkBlock),
      });
    } else {
      this.blockchain = await Blockchain.create();
    }

    this.blockchain.now = Math.floor(Date.now() / 1000);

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
    const jettonWallet = this.indexer.getJettonWallet(raw);
    const nftCol = this.indexer.getNftCollection(raw);
    const nftItem = this.indexer.getNftItem(raw);
    const customLabel = this.indexer.getContractLabel(raw);

    const interfaces: string[] = [];
    const getMethods: string[] = [];
    if (seeded) {
      interfaces.push(seeded.version === 'v5r1' ? 'wallet_v5r1' : 'wallet_v4r2');
      getMethods.push('seqno', 'get_public_key', 'get_subwallet_id');
      if (seeded.version === 'v5r1') {
        getMethods.push('is_signature_allowed');
      }
    }
    if (jettonMaster) {
      interfaces.push('jetton_master');
      getMethods.push('get_jetton_data', 'get_wallet_address');
    }
    if (jettonWallet) {
      interfaces.push('jetton_wallet');
      getMethods.push('get_wallet_data');
    }
    if (nftCol) {
      interfaces.push('nft_collection');
      getMethods.push('get_collection_data', 'get_nft_address_by_index');
    }
    if (nftItem) {
      interfaces.push('nft_item');
      getMethods.push('get_nft_data');
    }
    if (acc && acc.storage.state.type === 'active' && acc.storage.state.state.code) {
      const codeHash = acc.storage.state.state.code.hash().toString('hex');
      if (codeHash === this.jettonWalletCodeHash && !interfaces.includes('jetton_wallet')) {
        interfaces.push('jetton_wallet');
        getMethods.push('get_wallet_data');
      }
      if (codeHash === this.nftItemCodeHash && !interfaces.includes('nft_item')) {
        interfaces.push('nft_item');
        getMethods.push('get_nft_data');
      }
    }

    const resolvedName =
      customLabel ??
      (seeded ? `Anvil Wallet #${seeded.index}` : jettonMaster?.name ?? nftCol?.name ?? nftItem?.name);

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
        name: resolvedName,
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
      name: resolvedName,
    };
  }

  async sendExternalMessage(boc: Buffer): Promise<SendMessageOutcome> {
    const cell = Cell.fromBoc(boc)[0];
    const parsed = loadMessage(cell.beginParse());
    const extHash = cell.hash().toString('hex');

    if (this.nextFault) {
      const fault = this.nextFault;
      this.nextFault = null;
      if (fault.kind === 'delay_ms') {
        const waitMs = Math.max(0, Math.min(fault.delayMs ?? 250, 10_000));
        await new Promise((resolve) => setTimeout(resolve, waitMs));
      } else if (fault.kind === 'out_of_gas' || fault.kind === 'bounce') {
        const snap = this.blockchain.snapshot();
        const result = await this.blockchain.sendMessage(parsed);
        const trace = this.indexer.buildTrace(result.transactions, false);
        await this.blockchain.loadFrom(snap);

        const exitCode =
          fault.exitCode ?? (fault.kind === 'out_of_gas' ? -14 : 0xffff);
        const targetRaw = fault.targetAddress
          ? Address.parse(fault.targetAddress).toRawString()
          : null;

        for (let i = 0; i < trace.transactions.length; i++) {
          const tx = trace.transactions[i];
          const isMatch = targetRaw
            ? tx.account === targetRaw
            : i === trace.transactions.length - 1;
          if (isMatch) {
            tx.success = false;
            tx.aborted = true;
            tx.computeExitCode = exitCode;
            if (fault.kind === 'bounce' && tx.inMsg) {
              tx.inMsg.bounced = true;
            }
          }
        }
        for (const act of trace.actions) {
          act.status = 'failed';
          act.simpleDescription = `${act.simpleDescription} [injected ${fault.kind}]`;
        }

        const endBalances = new Map<string, bigint>();
        for (const addrStr of trace.accountsInvolved) {
          const sc = await this.blockchain.getContract(Address.parse(addrStr));
          endBalances.set(addrStr, sc.balance);
        }
        this.indexer.recordTrace(trace, endBalances);

        return {
          hash: extHash,
          hashBase64: Buffer.from(extHash, 'hex').toString('base64'),
          trace,
        };
      }
    }

    if (this.blockTimeMs > 0) {
      await new Promise((resolve) => setTimeout(resolve, this.blockTimeMs));
    }

    // Capture pre-execution balances of destination, seeded wallets, and known contracts for exact trace diffs.
    const preBalances = new Map<string, bigint>();
    const preAddrs = new Set<string>();
    if (parsed.info.type === 'external-in' || parsed.info.type === 'internal') {
      preAddrs.add(parsed.info.dest.toRawString());
    }
    for (const w of this.wallets) {
      preAddrs.add(w.rawAddress);
    }
    for (const c of this.indexer.getDeployedContracts()) {
      preAddrs.add(c.rawAddress);
    }
    for (const rawAddr of preAddrs) {
      const sc = await this.blockchain.getContract(Address.parse(rawAddr));
      preBalances.set(rawAddr, sc.balance);
    }

    const result = await this.blockchain.sendMessage(parsed);

    const trace = this.indexer.buildTrace(result.transactions, false);
    const endBalances = new Map<string, bigint>();
    const balanceDiffs: TraceBalanceDiff[] = [];
    for (const addrStr of trace.accountsInvolved) {
      const parsedAddr = Address.parse(addrStr);
      const sc = await this.blockchain.getContract(parsedAddr);
      endBalances.set(addrStr, sc.balance);

      const firstTx = trace.transactions.find((t) => t.account === addrStr);
      const beforeBal =
        preBalances.get(addrStr) ??
        (firstTx && firstTx.origStatus === 'nonexist' ? 0n : sc.balance);
      const delta = sc.balance - beforeBal;
      if (delta !== 0n) {
        balanceDiffs.push({
          account: addrStr,
          friendlyAddress: parsedAddr.toString({ testOnly: this.globalId === -3, bounceable: !this.walletByRaw.has(addrStr) }),
          deltaNanoton: delta.toString(),
        });
      }

      const acc = sc.account.account;
      if (
        !this.walletByRaw.has(addrStr) &&
        acc &&
        acc.storage.state.type === 'active' &&
        acc.storage.state.state.code
      ) {
        this.indexer.registerDeployedContract({
          rawAddress: addrStr,
          friendlyAddress: parsedAddr.toString({ testOnly: this.globalId === -3, bounceable: true }),
          deployedAt: this.getNow(),
          codeHash: acc.storage.state.state.code.hash().toString('hex'),
        });
      }
    }
    trace.balanceDiffs = balanceDiffs;

    this.indexer.recordTrace(trace, endBalances);
    await this.syncTokenStateFromTrace(trace);

    return {
      hash: extHash,
      hashBase64: Buffer.from(extHash, 'hex').toString('base64'),
      trace,
    };
  }

  private async ensureJettonMasterDiscovered(minterAddr: Address): Promise<void> {
    const minterRaw = minterAddr.toRawString();
    if (this.indexer.getJettonMaster(minterRaw)) return;
    const res = await this.runGetMethod(minterAddr, 'get_jetton_data');
    if (!res.success || res.stack.length < 3 || res.stack[0]?.type !== 'int') return;
    const totalSupply = res.stack[0].value;
    const mintable = res.stack[1]?.type === 'int' ? res.stack[1].value !== 0n : true;
    const admin = parseSliceAddress(res.stack[2]);
    let name = `Jetton ${minterRaw.slice(2, 8)}`;
    let symbol = 'JETTON';
    const contentItem = res.stack[3];
    if (contentItem && (contentItem.type === 'cell' || contentItem.type === 'slice')) {
      try {
        const s = contentItem.cell.beginParse();
        if (s.remainingBits >= 8) {
          const prefix = s.loadUint(8);
          if (prefix === 0x01 && s.remainingBits >= 8) {
            const uri = s.loadStringTail().trim();
            if (uri) name = uri;
          }
        }
      } catch {
        // Keep default metadata when content layout is custom.
      }
    }
    this.indexer.registerJettonMaster({
      address: minterRaw,
      adminAddress: admin?.toRawString() ?? minterRaw,
      name,
      symbol,
      decimals: 9,
      image: '',
      description: '',
      totalSupply,
      mintable,
    });
  }

  private async ensureNftCollectionDiscovered(colAddr: Address): Promise<void> {
    const colRaw = colAddr.toRawString();
    if (this.indexer.getNftCollection(colRaw)) return;
    const res = await this.runGetMethod(colAddr, 'get_collection_data');
    if (!res.success || res.stack.length < 3 || res.stack[0]?.type !== 'int') return;
    const nextItemIndex = Number(res.stack[0].value);
    const owner = parseSliceAddress(res.stack[2]);
    let rawContentBoc = '';
    let name = `NFT Collection ${colRaw.slice(2, 8)}`;
    const contentItem = res.stack[1];
    if (contentItem && (contentItem.type === 'cell' || contentItem.type === 'slice')) {
      rawContentBoc = contentItem.cell.toBoc().toString('hex');
      try {
        const s = contentItem.cell.beginParse();
        if (s.remainingBits >= 8) {
          const prefix = s.loadUint(8);
          if (prefix === 0x01 && s.remainingBits >= 8) {
            const uri = s.loadStringTail().trim();
            if (uri) name = uri;
          }
        }
      } catch {
        // Keep default metadata when content layout is custom.
      }
    }
    this.indexer.registerNftCollection({
      address: colRaw,
      ownerAddress: owner?.toRawString() ?? colRaw,
      name,
      description: '',
      image: '',
      nextItemIndex,
      rawContentBoc,
    });
  }

  private async syncTokenStateFromTrace(trace: IndexedTrace): Promise<void> {
    const tep74Addrs = new Set<string>();
    const tep62Addrs = new Set<string>();
    for (const tx of trace.transactions) {
      const op = tx.inMsg?.opcode;
      if (
        op === OP_JETTON_TRANSFER ||
        op === OP_JETTON_INTERNAL_TRANSFER ||
        op === OP_JETTON_BURN
      ) {
        tep74Addrs.add(tx.account);
      }
      if (op === OP_NFT_TRANSFER) {
        tep62Addrs.add(tx.account);
      }
    }

    for (const addrStr of trace.accountsInvolved) {
      const addr = Address.parse(addrStr);
      const sc = await this.blockchain.getContract(addr);
      const acc = sc.account.account;
      if (!acc || acc.storage.state.type !== 'active' || !acc.storage.state.state.code) {
        continue;
      }
      const codeHash = acc.storage.state.state.code.hash().toString('hex');

      const master = this.indexer.getJettonMaster(addrStr);
      if (master) {
        const res = await this.runGetMethod(addr, 'get_jetton_data');
        if (res.success && res.stack[0]?.type === 'int') {
          master.totalSupply = res.stack[0].value;
          this.indexer.registerJettonMaster(master);
        }
        continue;
      }

      if (
        codeHash === this.jettonWalletCodeHash ||
        this.indexer.getJettonWallet(addrStr) ||
        (!this.walletByRaw.has(addrStr) && tep74Addrs.has(addrStr))
      ) {
        const res = await this.runGetMethod(addr, 'get_wallet_data');
        if (res.success && res.stack.length >= 3 && res.stack[0]?.type === 'int') {
          const owner = parseSliceAddress(res.stack[1]);
          const minter = parseSliceAddress(res.stack[2]);
          if (owner && minter) {
            await this.ensureJettonMasterDiscovered(minter);
            this.indexer.upsertJettonWallet({
              walletAddress: addrStr,
              ownerAddress: owner.toRawString(),
              masterAddress: minter.toRawString(),
              balance: res.stack[0].value,
            });
          }
        }
        continue;
      }

      const col = this.indexer.getNftCollection(addrStr);
      if (col) {
        const res = await this.runGetMethod(addr, 'get_collection_data');
        if (res.success && res.stack[0]?.type === 'int') {
          col.nextItemIndex = Number(res.stack[0].value);
          this.indexer.registerNftCollection(col);
        }
        continue;
      }

      if (
        codeHash === this.nftItemCodeHash ||
        this.indexer.getNftItem(addrStr) ||
        (!this.walletByRaw.has(addrStr) && tep62Addrs.has(addrStr))
      ) {
        const res = await this.runGetMethod(addr, 'get_nft_data');
        if (res.success && res.stack.length >= 4 && res.stack[0]?.type === 'int' && res.stack[0].value !== 0n) {
          const index = res.stack[1]?.type === 'int' ? Number(res.stack[1].value) : 0;
          const collectionAddr = parseSliceAddress(res.stack[2]);
          const ownerAddr = parseSliceAddress(res.stack[3]);
          if (collectionAddr && ownerAddr) {
            await this.ensureNftCollectionDiscovered(collectionAddr);
            const existing = this.indexer.getNftItem(addrStr);
            const colRec = this.indexer.getNftCollection(collectionAddr.toRawString());
            this.indexer.upsertNftItem({
              address: addrStr,
              collectionAddress: collectionAddr.toRawString(),
              ownerAddress: ownerAddr.toRawString(),
              index,
              name: existing?.name ?? `${colRec?.name ?? 'NFT'} #${index}`,
              description: existing?.description ?? colRec?.description ?? '',
              image: existing?.image ?? colRec?.image ?? '',
            });
          }
        }
      }
    }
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
    if (!this.walletByRaw.has(address.toRawString())) {
      this.indexer.registerDeployedContract({
        rawAddress: address.toRawString(),
        friendlyAddress: address.toString({ testOnly: this.globalId === -3, bounceable: true }),
        deployedAt: this.getNow(),
        codeHash: code.hash().toString('hex'),
      });
    }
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
    return this.indexer.getDeployedContracts();
  }

  labelContract(address: Address, label: string): DeployedContractRecord {
    const raw = address.toRawString();
    const friendly = address.toString({ testOnly: this.globalId === -3, bounceable: true });
    return this.indexer.labelContract(raw, friendly, label, this.getNow());
  }

  async createWallet(params?: {
    version?: WalletVersion;
    balanceTon?: number;
  }): Promise<SeededWallet> {
    const version = params?.version ?? this.walletVersion;
    if (version !== 'v4r2' && version !== 'v5r1') {
      throw new Error(`Unsupported wallet version: ${String(version)}`);
    }
    const index = this.wallets.length;
    const balance =
      params?.balanceTon !== undefined
        ? toNano(String(params.balanceTon))
        : this.initialBalance;
    const wallet = await deriveWalletAtIndex({
      index,
      version,
      globalId: this.globalId,
      mnemonic: this.mnemonic,
    });
    const contract = createWalletContract(wallet, this.globalId);
    await this.blockchain.setShardAccount(
      wallet.address,
      createShardAccount({
        address: wallet.address,
        code: contract.init.code,
        data: contract.init.data,
        balance,
      }),
    );
    this.wallets.push(wallet);
    this.walletByRaw.set(wallet.rawAddress, wallet);
    return wallet;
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
    this.wallets = this.wallets.slice(0, this.walletCount);
    this.walletByRaw.clear();
    for (const w of this.wallets) {
      this.walletByRaw.set(w.rawAddress, w);
    }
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
        deployedContracts?: DeployedContractRecord[];
        contractLabels?: Record<string, string>;
      };
    };
    const chainSnap = snapshotFromSerializable(parsed.chain);
    await this.blockchain.loadFrom(chainSnap);
    if (typeof parsed.now === 'number') {
      this.blockchain.now = parsed.now;
    }
    this.indexer.clear();
    if (typeof parsed.indexer?.seqno === 'number') {
      this.indexer.setSeqno(parsed.indexer.seqno);
    }
    if (parsed.indexer?.contractLabels) {
      for (const [rawAddr, label] of Object.entries(parsed.indexer.contractLabels)) {
        try {
          const a = Address.parse(rawAddr);
          this.indexer.labelContract(
            a.toRawString(),
            a.toString({ testOnly: this.globalId === -3, bounceable: true }),
            String(label),
            this.getNow(),
          );
        } catch {
          // Skip malformed address entry.
        }
      }
    }
    if (parsed.indexer?.deployedContracts) {
      for (const c of parsed.indexer.deployedContracts) {
        this.indexer.registerDeployedContract({
          rawAddress: String(c.rawAddress),
          friendlyAddress: String(c.friendlyAddress),
          deployedAt: Number(c.deployedAt ?? this.getNow()),
          ...(c.label ? { label: String(c.label) } : {}),
          ...(c.codeHash ? { codeHash: String(c.codeHash) } : {}),
        });
      }
    }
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
    const minterCode = jettonMinterCode();
    const walletCode = jettonWalletCode();
    const contentCell = beginCell()
      .storeUint(0x01, 8)
      .storeStringTail(`ton-anvil://jetton/${params.symbol}/${params.name}`)
      .endCell();
    const dataCell = buildJettonMinterData({
      totalSupply: 0n,
      adminAddress: admin,
      content: contentCell,
      walletCode,
    });
    const addr = contractAddress(0, { code: minterCode, data: dataCell });
    await this.blockchain.setShardAccount(
      addr,
      createShardAccount({
        address: addr,
        code: minterCode,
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
    this.indexer.registerDeployedContract({
      rawAddress: addr.toRawString(),
      friendlyAddress: addr.toString({ testOnly: this.globalId === -3, bounceable: true }),
      label: `Jetton: ${params.symbol}`,
      deployedAt: this.getNow(),
      codeHash: minterCode.hash().toString('hex'),
    });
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

    const walletCode = jettonWalletCode();
    const ownerRaw = recipient.toRawString();
    const zeroWalletData = buildJettonWalletData({
      balance: 0n,
      ownerAddress: recipient,
      minterAddress: masterAddress,
      walletCode,
    });
    const walletAddr = contractAddress(0, { code: walletCode, data: zeroWalletData });

    let currentBal = 0n;
    const existingRes = await this.runGetMethod(walletAddr, 'get_wallet_data');
    if (existingRes.success && existingRes.stack[0]?.type === 'int') {
      currentBal = existingRes.stack[0].value;
    } else {
      const existing = this.indexer
        .getAccountJettons(ownerRaw)
        .find((w) => w.masterAddress === masterRaw);
      currentBal = existing?.balance ?? 0n;
    }
    const nextBalance = currentBal + amount;

    const walletData = buildJettonWalletData({
      balance: nextBalance,
      ownerAddress: recipient,
      minterAddress: masterAddress,
      walletCode,
    });
    const existingWalletSc = await this.blockchain.getContract(walletAddr);
    const walletTonBal = existingWalletSc.balance > toNano('0.2') ? existingWalletSc.balance : toNano('0.2');
    await this.blockchain.setShardAccount(
      walletAddr,
      createShardAccount({
        address: walletAddr,
        code: walletCode,
        data: walletData,
        balance: walletTonBal,
      }),
    );

    master.totalSupply += amount;
    const masterSc = await this.blockchain.getContract(masterAddress);
    const masterAcc = masterSc.account.account;
    if (masterAcc && masterAcc.storage.state.type === 'active' && masterAcc.storage.state.state.data) {
      const ds = masterAcc.storage.state.state.data.beginParse();
      ds.loadCoins();
      const adminAddress = ds.loadAddress();
      const content = ds.loadRef();
      const storedWalletCode = ds.loadRef();
      const updatedMasterData = buildJettonMinterData({
        totalSupply: master.totalSupply,
        adminAddress,
        content,
        walletCode: storedWalletCode,
      });
      await this.blockchain.setShardAccount(
        masterAddress,
        createShardAccount({
          address: masterAddress,
          code: masterAcc.storage.state.state.code ?? jettonMinterCode(),
          data: updatedMasterData,
          balance: masterSc.balance,
        }),
      );
    }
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
    const colCode = nftCollectionCode();
    const itemCode = nftItemCode();
    const contentCell = beginCell()
      .storeUint(0x01, 8)
      .storeStringTail(params.name)
      .endCell();
    const dataCell = buildNftCollectionData({
      ownerAddress: owner,
      nextItemIndex: 0n,
      content: contentCell,
      itemCode,
    });
    const addr = contractAddress(0, { code: colCode, data: dataCell });
    await this.blockchain.setShardAccount(
      addr,
      createShardAccount({
        address: addr,
        code: colCode,
        data: dataCell,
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
    this.indexer.registerDeployedContract({
      rawAddress: addr.toRawString(),
      friendlyAddress: addr.toString({ testOnly: this.globalId === -3, bounceable: true }),
      label: `NFT Collection: ${params.name}`,
      deployedAt: this.getNow(),
      codeHash: colCode.hash().toString('hex'),
    });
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
    const itemCode = nftItemCode();
    const initData = buildNftItemInitData(BigInt(idx), collectionAddress);
    const itemAddr = contractAddress(0, { code: itemCode, data: initData });
    const itemName = metadata?.name ?? `${col.name} #${idx}`;
    const itemContent = beginCell().storeUint(0x01, 8).storeStringTail(itemName).endCell();
    const dataCell = buildNftItemData({
      index: BigInt(idx),
      collectionAddress,
      ownerAddress: owner,
      content: itemContent,
    });
    await this.blockchain.setShardAccount(
      itemAddr,
      createShardAccount({
        address: itemAddr,
        code: itemCode,
        data: dataCell,
        balance: toNano('0.2'),
      }),
    );

    col.nextItemIndex += 1;
    const colSc = await this.blockchain.getContract(collectionAddress);
    const colAcc = colSc.account.account;
    if (colAcc && colAcc.storage.state.type === 'active' && colAcc.storage.state.state.data) {
      const ds = colAcc.storage.state.state.data.beginParse();
      const ownerAddress = ds.loadAddress();
      ds.loadUint(64);
      const content = ds.loadRef();
      const storedItemCode = ds.loadRef();
      await this.blockchain.setShardAccount(
        collectionAddress,
        createShardAccount({
          address: collectionAddress,
          code: colAcc.storage.state.state.code ?? nftCollectionCode(),
          data: buildNftCollectionData({
            ownerAddress,
            nextItemIndex: BigInt(col.nextItemIndex),
            content,
            itemCode: storedItemCode,
          }),
          balance: colSc.balance,
        }),
      );
    }
    this.indexer.registerNftCollection(col);

    const item: NftItemRecord = {
      address: itemAddr.toRawString(),
      collectionAddress: colRaw,
      ownerAddress: owner.toRawString(),
      index: idx,
      name: itemName,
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

  getTransactionByMessageHash(hash: string): IndexedTransaction | null {
    return this.indexer.getTransactionByMessageHash(hash);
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

  getJettonHolders(masterAddress: string): JettonWalletRecord[] {
    return this.indexer.getJettonHolders(masterAddress);
  }

  getAccountJettons(ownerAddress: string): JettonWalletRecord[] {
    return this.indexer.getAccountJettons(ownerAddress);
  }

  getNftCollection(address: string): NftCollectionRecord | null {
    return this.indexer.getNftCollection(address);
  }

  getNftCollections(): NftCollectionRecord[] {
    return this.indexer.getNftCollections();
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
