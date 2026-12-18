import { Address, beginCell, Cell, storeMessage, storeStateInit, storeTransaction } from '@ton/core';
import type { BlockchainTransaction } from '@ton/sandbox';
import { decodeOpcodeLabel } from './exit-codes.js';
import type {
  AccountStatus,
  DeployedContractRecord,
  IndexedAction,
  IndexedMessage,
  IndexedTrace,
  IndexedTransaction,
  JettonMasterRecord,
  JettonWalletRecord,
  NftCollectionRecord,
  NftItemRecord,
} from '../types.js';

export const OP_TEXT_COMMENT = 0x00000000;
export const OP_JETTON_TRANSFER = 0x0f8a7ea5;
export const OP_JETTON_INTERNAL_TRANSFER = 0x178d4519;
export const OP_JETTON_TRANSFER_NOTIFICATION = 0x7362d09c;
export const OP_JETTON_BURN = 0x595f07bc;
export const OP_NFT_TRANSFER = 0x5fcc3d14;
export const OP_NFT_OWNERSHIP_ASSIGNED = 0x05138d91;
export const OP_EXCESSES = 0xd53276db;

function mapStatus(s: string): AccountStatus {
  if (s === 'active') return 'active';
  if (s === 'frozen') return 'frozen';
  if (s === 'non-existing') return 'nonexist';
  return 'uninit';
}

function decodeBodyMeta(body: Cell): { opcode: number | null; comment: string | null } {
  const slice = body.beginParse();
  if (slice.remainingBits < 32) {
    return { opcode: null, comment: null };
  }
  const opcode = slice.loadUint(32);
  if (opcode === OP_TEXT_COMMENT && slice.remainingBits >= 8) {
    try {
      const text = slice.loadStringTail();
      return { opcode, comment: text };
    } catch {
      return { opcode, comment: null };
    }
  }
  return { opcode, comment: null };
}

function indexMessage(msg: NonNullable<BlockchainTransaction['inMessage']>): IndexedMessage {
  const { opcode, comment } = decodeBodyMeta(msg.body);
  const bodyBoc = msg.body.toBoc().toString('base64');
  const initBoc = msg.init
    ? beginCell().store(storeStateInit(msg.init)).endCell().toBoc().toString('base64')
    : null;
  const hash = beginCell().store(storeMessage(msg)).endCell().hash().toString('hex');

  if (msg.info.type === 'internal') {
    return {
      hash,
      msgType: 'int_msg',
      source: msg.info.src.toRawString(),
      destination: msg.info.dest.toRawString(),
      value: msg.info.value.coins,
      fwdFee: msg.info.forwardFee,
      ihrFee: msg.info.ihrFee,
      importFee: 0n,
      createdLt: msg.info.createdLt,
      createdAt: msg.info.createdAt,
      ihrDisabled: msg.info.ihrDisabled,
      bounce: msg.info.bounce,
      bounced: msg.info.bounced,
      opcode,
      comment,
      bodyBoc,
      initBoc,
    };
  }

  if (msg.info.type === 'external-in') {
    return {
      hash,
      msgType: 'ext_in_msg',
      source: null,
      destination: msg.info.dest.toRawString(),
      value: 0n,
      fwdFee: 0n,
      ihrFee: 0n,
      importFee: msg.info.importFee,
      createdLt: 0n,
      createdAt: 0,
      ihrDisabled: true,
      bounce: false,
      bounced: false,
      opcode,
      comment,
      bodyBoc,
      initBoc,
    };
  }

  return {
    hash,
    msgType: 'ext_out_msg',
    source: msg.info.src.toRawString(),
    destination: null,
    value: 0n,
    fwdFee: 0n,
    ihrFee: 0n,
    importFee: 0n,
    createdLt: msg.info.createdLt,
    createdAt: msg.info.createdAt,
    ihrDisabled: true,
    bounce: false,
    bounced: false,
    opcode,
    comment,
    bodyBoc,
    initBoc,
  };
}

export interface IndexerSnapshotState {
  transactions: IndexedTransaction[];
  traces: IndexedTrace[];
  jettonMasters: JettonMasterRecord[];
  jettonWallets: JettonWalletRecord[];
  nftCollections: NftCollectionRecord[];
  nftItems: NftItemRecord[];
  deployedContracts: DeployedContractRecord[];
  contractLabels: Record<string, string>;
  seqno: number;
}

function resolveTxWorkchain(tx: BlockchainTransaction): number {
  if (
    tx.inMessage &&
    (tx.inMessage.info.type === 'internal' || tx.inMessage.info.type === 'external-in')
  ) {
    return tx.inMessage.info.dest.workChain;
  }
  for (const outMsg of tx.outMessages.values()) {
    if (outMsg.info.type === 'internal' || outMsg.info.type === 'external-out') {
      return outMsg.info.src.workChain;
    }
  }
  return 0;
}

function normalizeAddressFilter(raw: string): string {
  try {
    return Address.parse(raw).toRawString();
  } catch {
    return raw.trim().toLowerCase();
  }
}

function normalizeLookupHash(raw: string): { hex: string; b64: string } {
  const s = raw.trim();
  if (/^[0-9a-fA-F]{64}$/.test(s)) {
    const hex = s.toLowerCase();
    return { hex, b64: Buffer.from(hex, 'hex').toString('base64') };
  }
  try {
    const buf = Buffer.from(s, 'base64');
    if (buf.length === 32) {
      return { hex: buf.toString('hex'), b64: buf.toString('base64') };
    }
  } catch {
    // Keep literal string fallback.
  }
  return { hex: s, b64: s };
}

export class ChainIndexer {
  private transactions: IndexedTransaction[] = [];
  private txByHash = new Map<string, IndexedTransaction>();
  private txByInMsgHash = new Map<string, IndexedTransaction>();
  private txByOutMsgHash = new Map<string, IndexedTransaction>();
  private traces: IndexedTrace[] = [];
  private traceById = new Map<string, IndexedTrace>();
  private jettonMasters = new Map<string, JettonMasterRecord>();
  private jettonWallets = new Map<string, JettonWalletRecord>();
  private nftCollections = new Map<string, NftCollectionRecord>();
  private nftItems = new Map<string, NftItemRecord>();
  private deployedContracts = new Map<string, DeployedContractRecord>();
  private contractLabels = new Map<string, string>();
  private listeners = new Set<(trace: IndexedTrace) => void>();
  private seqno = 1;

  getSeqno(): number {
    return this.seqno;
  }

  setSeqno(seqno: number): void {
    if (Number.isFinite(seqno) && seqno >= 1) {
      this.seqno = Math.floor(seqno);
    }
  }

  subscribe(listener: (trace: IndexedTrace) => void): () => void {
    this.listeners.add(listener);
    return () => {
      this.listeners.delete(listener);
    };
  }

  registerJettonMaster(master: JettonMasterRecord): void {
    this.jettonMasters.set(master.address, { ...master });
  }

  upsertJettonWallet(wallet: JettonWalletRecord): void {
    this.jettonWallets.set(wallet.walletAddress, { ...wallet });
  }

  registerNftCollection(col: NftCollectionRecord): void {
    this.nftCollections.set(col.address, { ...col });
  }

  upsertNftItem(item: NftItemRecord): void {
    this.nftItems.set(item.address, { ...item });
  }

  registerDeployedContract(rec: DeployedContractRecord): void {
    const prev = this.deployedContracts.get(rec.rawAddress);
    const customLabel = this.contractLabels.get(rec.rawAddress);
    this.deployedContracts.set(rec.rawAddress, {
      ...prev,
      ...rec,
      label: customLabel ?? rec.label ?? prev?.label,
      codeHash: rec.codeHash ?? prev?.codeHash,
    });
  }

  labelContract(rawAddress: string, friendlyAddress: string, label: string, now: number): DeployedContractRecord {
    const trimmed = label.trim();
    if (trimmed) {
      this.contractLabels.set(rawAddress, trimmed);
    } else {
      this.contractLabels.delete(rawAddress);
    }
    const prev = this.deployedContracts.get(rawAddress);
    const next: DeployedContractRecord = {
      rawAddress,
      friendlyAddress: prev?.friendlyAddress ?? friendlyAddress,
      deployedAt: prev?.deployedAt ?? now,
      codeHash: prev?.codeHash,
      label: trimmed || undefined,
    };
    this.deployedContracts.set(rawAddress, next);
    return { ...next };
  }

  getContractLabel(rawAddress: string): string | undefined {
    return this.contractLabels.get(normalizeAddressFilter(rawAddress));
  }

  getDeployedContracts(): DeployedContractRecord[] {
    return Array.from(this.deployedContracts.values()).reverse();
  }

  getJettonMaster(address: string): JettonMasterRecord | null {
    return this.jettonMasters.get(normalizeAddressFilter(address)) ?? null;
  }

  getJettonMasters(): JettonMasterRecord[] {
    return Array.from(this.jettonMasters.values());
  }

  getJettonWallet(walletAddress: string): JettonWalletRecord | null {
    const rec = this.jettonWallets.get(normalizeAddressFilter(walletAddress));
    return rec ? { ...rec } : null;
  }

  getJettonHolders(masterAddress: string): JettonWalletRecord[] {
    const target = normalizeAddressFilter(masterAddress);
    const out: JettonWalletRecord[] = [];
    for (const w of this.jettonWallets.values()) {
      if (w.masterAddress === target && w.balance > 0n) {
        out.push({ ...w });
      }
    }
    out.sort((a, b) => (b.balance > a.balance ? 1 : b.balance < a.balance ? -1 : 0));
    return out;
  }

  getAccountJettons(ownerAddress: string): JettonWalletRecord[] {
    const target = normalizeAddressFilter(ownerAddress);
    const out: JettonWalletRecord[] = [];
    for (const w of this.jettonWallets.values()) {
      if (w.ownerAddress === target) {
        out.push({ ...w });
      }
    }
    return out;
  }

  getNftCollection(address: string): NftCollectionRecord | null {
    return this.nftCollections.get(normalizeAddressFilter(address)) ?? null;
  }

  getNftCollections(): NftCollectionRecord[] {
    return Array.from(this.nftCollections.values());
  }

  getNftItem(address: string): NftItemRecord | null {
    return this.nftItems.get(normalizeAddressFilter(address)) ?? null;
  }

  getAccountNfts(ownerAddress: string): NftItemRecord[] {
    const target = normalizeAddressFilter(ownerAddress);
    const out: NftItemRecord[] = [];
    for (const item of this.nftItems.values()) {
      if (item.ownerAddress === target) {
        out.push({ ...item });
      }
    }
    return out;
  }

  getCollectionNfts(collectionAddress: string): NftItemRecord[] {
    const target = normalizeAddressFilter(collectionAddress);
    const out: NftItemRecord[] = [];
    for (const item of this.nftItems.values()) {
      if (item.collectionAddress === target) {
        out.push({ ...item });
      }
    }
    return out;
  }

  buildTrace(rawTxs: BlockchainTransaction[], emulated: boolean): IndexedTrace {
    const blockSeqno = emulated ? this.seqno : ++this.seqno;
    const hashByRef = new Map<BlockchainTransaction, string>();
    const rawBocByRef = new Map<BlockchainTransaction, string>();

    for (const tx of rawTxs) {
      const cell = beginCell().store(storeTransaction(tx)).endCell();
      hashByRef.set(tx, cell.hash().toString('hex'));
      rawBocByRef.set(tx, cell.toBoc().toString('base64'));
    }

    const rootTx = rawTxs[0];
    const rootHash = rootTx ? hashByRef.get(rootTx)! : '0'.repeat(64);
    const traceId = rootHash;
    const accountsSet = new Set<string>();
    const indexedTxs: IndexedTransaction[] = [];

    for (const tx of rawTxs) {
      const hash = hashByRef.get(tx)!;
      const hashBase64 = Buffer.from(hash, 'hex').toString('base64');
      const workchain = resolveTxWorkchain(tx);
      const addr = new Address(
        workchain,
        Buffer.from(tx.address.toString(16).padStart(64, '0'), 'hex'),
      ).toRawString();
      accountsSet.add(addr);

      let storageFee = 0n;
      let computeFee = 0n;
      let gasUsed = 0n;
      let actionFee = 0n;
      let totalFwdFees = 0n;
      let computeExitCode = 0;
      let actionResultCode = 0;
      let aborted = false;
      let destroyed = false;

      if (tx.description.type === 'generic') {
        aborted = tx.description.aborted;
        destroyed = tx.description.destroyed;
        if (tx.description.storagePhase) {
          storageFee = tx.description.storagePhase.storageFeesCollected;
        }
        if (tx.description.computePhase.type === 'vm') {
          computeFee = tx.description.computePhase.gasFees;
          gasUsed = tx.description.computePhase.gasUsed;
          computeExitCode = tx.description.computePhase.exitCode;
        }
        if (tx.description.actionPhase) {
          actionFee = tx.description.actionPhase.totalActionFees ?? 0n;
          totalFwdFees = tx.description.actionPhase.totalFwdFees ?? 0n;
          actionResultCode = tx.description.actionPhase.resultCode;
        }
      }

      const inMsg = tx.inMessage ? indexMessage(tx.inMessage) : null;
      const inMsgOpcode =
        inMsg && inMsg.opcode !== null
          ? `0x${(inMsg.opcode >>> 0).toString(16).padStart(8, '0')}`
          : undefined;
      const opcodeLabel = decodeOpcodeLabel(inMsg?.opcode ?? undefined);
      const outMsgs = tx.outMessages.values().map(indexMessage);
      const parentHash = tx.parent ? (hashByRef.get(tx.parent) ?? null) : null;
      const childrenHashes = tx.children
        .map((c) => hashByRef.get(c))
        .filter((h): h is string => Boolean(h));

      indexedTxs.push({
        hash,
        hashBase64,
        lt: tx.lt,
        utime: tx.now,
        account: addr,
        origStatus: mapStatus(tx.oldStatus),
        endStatus: mapStatus(tx.endStatus),
        endBalance: 0n,
        totalFees: tx.totalFees.coins,
        storageFee,
        computeFee,
        actionFee,
        inMsgOpcode,
        opcodeLabel,
        gasUsed,
        gasFees: computeFee,
        totalFwdFees,
        computeExitCode,
        actionResultCode,
        success: !aborted && (computeExitCode === 0 || computeExitCode === 1) && actionResultCode === 0,
        aborted,
        destroyed,
        inMsg,
        outMsgs,
        rawBoc: rawBocByRef.get(tx)!,
        traceId,
        parentHash,
        childrenHashes,
        blockSeqno,
      });
    }

    const actions = this.classifyActions(indexedTxs);
    const trace: IndexedTrace = {
      traceId,
      rootHash,
      utime: indexedTxs[0]?.utime ?? Math.floor(Date.now() / 1000),
      lt: indexedTxs[0]?.lt ?? 0n,
      emulated,
      transactions: indexedTxs,
      actions,
      accountsInvolved: Array.from(accountsSet),
    };

    return trace;
  }

  indexExternalMessageHash(extHash: string, tx: IndexedTransaction): void {
    const { hex, b64 } = normalizeLookupHash(extHash);
    this.txByInMsgHash.set(extHash, tx);
    this.txByInMsgHash.set(hex, tx);
    this.txByInMsgHash.set(b64, tx);
  }

  private indexTxMessages(tx: IndexedTransaction): void {
    if (tx.inMsg?.hash) {
      const b64 = Buffer.from(tx.inMsg.hash, 'hex').toString('base64');
      this.txByInMsgHash.set(tx.inMsg.hash, tx);
      this.txByInMsgHash.set(b64, tx);
    }
    for (const outMsg of tx.outMsgs) {
      if (outMsg.hash) {
        const b64 = Buffer.from(outMsg.hash, 'hex').toString('base64');
        this.txByOutMsgHash.set(outMsg.hash, tx);
        this.txByOutMsgHash.set(b64, tx);
      }
    }
  }

  recordTrace(trace: IndexedTrace, endBalances: Map<string, bigint>): IndexedTrace {
    for (const tx of trace.transactions) {
      const bal = endBalances.get(tx.account);
      if (bal !== undefined) {
        tx.endBalance = bal;
      }
      this.transactions.push(tx);
      this.txByHash.set(tx.hash, tx);
      this.txByHash.set(tx.hashBase64, tx);
      this.indexTxMessages(tx);
    }
    this.traces.push(trace);
    this.traceById.set(trace.traceId, trace);

    for (const listener of this.listeners) {
      try {
        listener(trace);
      } catch {
        // Isolate subscriber errors from chain execution.
      }
    }
    return trace;
  }

  private classifyActions(txs: IndexedTransaction[]): IndexedAction[] {
    const actions: IndexedAction[] = [];

    for (const tx of txs) {
      const m = tx.inMsg;
      if (!m) continue;

      if (tx.origStatus !== 'active' && tx.endStatus === 'active' && m.initBoc) {
        actions.push({
          type: 'ContractDeploy',
          status: tx.success ? 'ok' : 'failed',
          sender: m.source ?? tx.account,
          recipient: tx.account,
          amount: m.value,
          baseTransactions: [tx.hash],
          simpleDescription: `Deploy contract ${tx.account}`,
        });
      }

      if (m.msgType !== 'int_msg' || !m.source || !m.destination) {
        continue;
      }

      if (m.opcode === OP_JETTON_TRANSFER) {
        const parsed = this.tryParseJettonTransfer(m.bodyBoc, m.destination, m.source);
        if (parsed) {
          actions.push({
            type: 'JettonTransfer',
            status: tx.success ? 'ok' : 'failed',
            sender: m.source,
            recipient: parsed.recipient,
            amount: parsed.amount,
            jettonAddress: parsed.masterAddress,
            jettonSymbol: parsed.symbol,
            jettonName: parsed.name,
            jettonDecimals: parsed.decimals,
            sendersWallet: m.destination,
            recipientsWallet: parsed.recipientWallet,
            baseTransactions: [tx.hash, ...tx.childrenHashes],
            simpleDescription: `Transfer ${parsed.amount.toString()} ${parsed.symbol}`,
          });
          continue;
        }
      }

      if (m.opcode === OP_NFT_TRANSFER) {
        const parsed = this.tryParseNftTransfer(m.bodyBoc, m.destination);
        if (parsed) {
          actions.push({
            type: 'NftItemTransfer',
            status: tx.success ? 'ok' : 'failed',
            sender: m.source,
            recipient: parsed.newOwner,
            amount: m.value,
            nftAddress: m.destination,
            baseTransactions: [tx.hash],
            simpleDescription: `Transfer NFT ${m.destination}`,
          });
          continue;
        }
      }

      if (m.opcode === null || m.opcode === OP_TEXT_COMMENT) {
        actions.push({
          type: 'TonTransfer',
          status: tx.success ? 'ok' : 'failed',
          sender: m.source,
          recipient: m.destination,
          amount: m.value,
          comment: m.comment ?? undefined,
          baseTransactions: [tx.hash],
          simpleDescription: `Transfer ${Number(m.value) / 1e9} TON`,
        });
      } else if (m.opcode !== OP_EXCESSES && m.opcode !== OP_JETTON_INTERNAL_TRANSFER && m.opcode !== OP_JETTON_TRANSFER_NOTIFICATION) {
        const opHex = `0x${m.opcode.toString(16).padStart(8, '0')}`;
        actions.push({
          type: 'SmartContractExec',
          status: tx.success ? 'ok' : 'failed',
          sender: m.source,
          recipient: m.destination,
          amount: m.value,
          operation: opHex,
          baseTransactions: [tx.hash],
          simpleDescription: `Call ${opHex} on ${m.destination}`,
        });
      }
    }

    return actions;
  }

  private tryParseJettonTransfer(
    bodyBoc: string,
    walletAddr: string,
    fallbackOwner: string,
  ): {
    amount: bigint;
    recipient: string;
    masterAddress: string;
    symbol: string;
    name: string;
    decimals: number;
    recipientWallet: string;
  } | null {
    try {
      const slice = Cell.fromBase64(bodyBoc).beginParse();
      slice.loadUint(32); // op
      slice.loadUintBig(64); // query_id
      const amount = slice.loadCoins();
      const dest = slice.loadMaybeAddress();
      const walletRec = this.jettonWallets.get(walletAddr);
      const master = walletRec ? this.jettonMasters.get(walletRec.masterAddress) : null;
      return {
        amount,
        recipient: dest ? dest.toRawString() : fallbackOwner,
        masterAddress: master?.address ?? walletAddr,
        symbol: master?.symbol ?? 'JETTON',
        name: master?.name ?? 'Jetton',
        decimals: master?.decimals ?? 9,
        recipientWallet: dest ? dest.toRawString() : walletAddr,
      };
    } catch {
      return null;
    }
  }

  private tryParseNftTransfer(bodyBoc: string, _nftAddr: string): { newOwner: string } | null {
    try {
      const slice = Cell.fromBase64(bodyBoc).beginParse();
      slice.loadUint(32); // op
      slice.loadUintBig(64); // query_id
      const newOwner = slice.loadMaybeAddress();
      if (!newOwner) return null;
      return { newOwner: newOwner.toRawString() };
    } catch {
      return null;
    }
  }

  getTransactions(filter?: { address?: string; limit?: number; beforeLt?: bigint }): IndexedTransaction[] {
    let list = this.transactions;
    if (filter?.address) {
      const target = normalizeAddressFilter(filter.address);
      list = list.filter((tx) => tx.account === target);
    }
    if (filter?.beforeLt !== undefined) {
      list = list.filter((tx) => tx.lt < filter.beforeLt!);
    }
    const descending = [...list].reverse();
    const limit = filter?.limit ?? 50;
    return descending.slice(0, limit);
  }

  getTransactionByHash(hash: string): IndexedTransaction | null {
    const { hex, b64 } = normalizeLookupHash(hash);
    return this.txByHash.get(hash) ?? this.txByHash.get(hex) ?? this.txByHash.get(b64) ?? null;
  }

  getTransactionByMessageHash(hash: string): IndexedTransaction | null {
    const { hex, b64 } = normalizeLookupHash(hash);
    return (
      this.txByInMsgHash.get(hash) ??
      this.txByInMsgHash.get(hex) ??
      this.txByInMsgHash.get(b64) ??
      this.txByOutMsgHash.get(hash) ??
      this.txByOutMsgHash.get(hex) ??
      this.txByOutMsgHash.get(b64) ??
      null
    );
  }

  getTraces(filter?: { address?: string; limit?: number }): IndexedTrace[] {
    let list = this.traces;
    if (filter?.address) {
      const target = normalizeAddressFilter(filter.address);
      list = list.filter((tr) => tr.accountsInvolved.includes(target));
    }
    const descending = [...list].reverse();
    const limit = filter?.limit ?? 50;
    return descending.slice(0, limit);
  }

  getTraceById(traceId: string): IndexedTrace | null {
    return this.traceById.get(traceId) ?? null;
  }

  captureState(): IndexerSnapshotState {
    return {
      transactions: this.transactions.map((t) => ({ ...t })),
      traces: this.traces.map((t) => ({ ...t })),
      jettonMasters: Array.from(this.jettonMasters.values()).map((j) => ({ ...j })),
      jettonWallets: Array.from(this.jettonWallets.values()).map((j) => ({ ...j })),
      nftCollections: Array.from(this.nftCollections.values()).map((c) => ({ ...c })),
      nftItems: Array.from(this.nftItems.values()).map((n) => ({ ...n })),
      deployedContracts: Array.from(this.deployedContracts.values()).map((c) => ({ ...c })),
      contractLabels: Object.fromEntries(this.contractLabels.entries()),
      seqno: this.seqno,
    };
  }

  restoreState(state: IndexerSnapshotState): void {
    this.transactions = state.transactions.map((t) => ({ ...t }));
    this.txByHash.clear();
    this.txByInMsgHash.clear();
    this.txByOutMsgHash.clear();
    for (const tx of this.transactions) {
      this.txByHash.set(tx.hash, tx);
      this.txByHash.set(tx.hashBase64, tx);
      this.indexTxMessages(tx);
    }
    this.traces = state.traces.map((t) => ({ ...t }));
    this.traceById.clear();
    for (const tr of this.traces) {
      this.traceById.set(tr.traceId, tr);
    }
    this.jettonMasters = new Map(state.jettonMasters.map((j) => [j.address, { ...j }]));
    this.jettonWallets = new Map(state.jettonWallets.map((j) => [j.walletAddress, { ...j }]));
    this.nftCollections = new Map(state.nftCollections.map((c) => [c.address, { ...c }]));
    this.nftItems = new Map(state.nftItems.map((n) => [n.address, { ...n }]));
    this.deployedContracts = new Map(
      (state.deployedContracts ?? []).map((c) => [c.rawAddress, { ...c }]),
    );
    this.contractLabels = new Map(Object.entries(state.contractLabels ?? {}));
    this.seqno = state.seqno;
  }

  clear(): void {
    this.transactions = [];
    this.txByHash.clear();
    this.txByInMsgHash.clear();
    this.txByOutMsgHash.clear();
    this.traces = [];
    this.traceById.clear();
    this.jettonMasters.clear();
    this.jettonWallets.clear();
    this.nftCollections.clear();
    this.nftItems.clear();
    this.deployedContracts.clear();
    this.contractLabels.clear();
    this.seqno = 1;
  }
}
