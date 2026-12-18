import type { Address, Cell, TupleItem } from '@ton/core';

export type WalletVersion = 'v4r2' | 'v5r1';

export type AccountStatus = 'uninit' | 'active' | 'frozen' | 'nonexist';

export interface SeededWallet {
  index: number;
  version: WalletVersion;
  mnemonic: string[];
  publicKeyHex: string;
  secretKeyHex: string;
  address: Address;
  rawAddress: string;
  friendlyAddress: string;
  walletId: number;
  stateInitBoc: string;
}

export interface AccountSnapshot {
  address: string;
  friendlyAddress: string;
  balance: bigint;
  status: AccountStatus;
  codeBoc: string | null;
  dataBoc: string | null;
  lastTxLt: bigint;
  lastTxHash: string;
  lastActivity: number;
  storageUsedCells: number;
  storageUsedBits: number;
  storageLastPaid: number;
  duePayment: bigint;
  interfaces: string[];
  getMethods: string[];
  isWallet: boolean;
  name?: string;
}

export interface IndexedMessage {
  hash: string;
  msgType: 'int_msg' | 'ext_in_msg' | 'ext_out_msg';
  source: string | null;
  destination: string | null;
  value: bigint;
  fwdFee: bigint;
  ihrFee: bigint;
  importFee: bigint;
  createdLt: bigint;
  createdAt: number;
  ihrDisabled: boolean;
  bounce: boolean;
  bounced: boolean;
  opcode: number | null;
  comment: string | null;
  bodyBoc: string;
  initBoc: string | null;
}

export interface IndexedTransaction {
  hash: string;
  hashBase64: string;
  lt: bigint;
  utime: number;
  account: string;
  origStatus: AccountStatus;
  endStatus: AccountStatus;
  endBalance: bigint;
  totalFees: bigint;
  storageFee: bigint;
  computeFee: bigint;
  actionFee: bigint;
  inMsgOpcode?: string;
  opcodeLabel?: string;
  gasUsed?: bigint;
  gasFees?: bigint;
  totalFwdFees?: bigint;
  computeExitCode: number;
  actionResultCode: number;
  success: boolean;
  aborted: boolean;
  destroyed: boolean;
  inMsg: IndexedMessage | null;
  outMsgs: IndexedMessage[];
  rawBoc: string;
  traceId: string;
  parentHash: string | null;
  childrenHashes: string[];
  blockSeqno: number;
}

export interface IndexedAction {
  type: 'TonTransfer' | 'JettonTransfer' | 'NftItemTransfer' | 'ContractDeploy' | 'SmartContractExec';
  status: 'ok' | 'failed';
  sender: string;
  recipient: string;
  amount: bigint;
  comment?: string;
  jettonAddress?: string;
  jettonSymbol?: string;
  jettonName?: string;
  jettonDecimals?: number;
  sendersWallet?: string;
  recipientsWallet?: string;
  nftAddress?: string;
  operation?: string;
  baseTransactions: string[];
  simpleDescription: string;
}

export interface TraceBalanceDiff {
  account: string;
  friendlyAddress: string;
  deltaNanoton: string;
}

export interface DeployedContractRecord {
  rawAddress: string;
  friendlyAddress: string;
  label?: string;
  deployedAt: number;
  codeHash?: string;
}

export interface IndexedTrace {
  traceId: string;
  rootHash: string;
  utime: number;
  lt: bigint;
  emulated: boolean;
  transactions: IndexedTransaction[];
  actions: IndexedAction[];
  accountsInvolved: string[];
  balanceDiffs?: TraceBalanceDiff[];
}

export interface JettonMasterRecord {
  address: string;
  adminAddress: string;
  name: string;
  symbol: string;
  decimals: number;
  image: string;
  description: string;
  totalSupply: bigint;
  mintable: boolean;
}

export interface JettonWalletRecord {
  walletAddress: string;
  ownerAddress: string;
  masterAddress: string;
  balance: bigint;
}

export interface NftCollectionRecord {
  address: string;
  ownerAddress: string;
  name: string;
  description: string;
  image: string;
  nextItemIndex: number;
  rawContentBoc: string;
}

export interface NftItemRecord {
  address: string;
  collectionAddress: string;
  ownerAddress: string;
  index: number;
  name: string;
  description: string;
  image: string;
}

export interface GetMethodExecution {
  success: boolean;
  exitCode: number;
  gasUsed: number;
  stack: TupleItem[];
}

export interface SendMessageOutcome {
  hash: string;
  hashBase64: string;
  trace: IndexedTrace;
}

export interface EmulationOutcome {
  trace: IndexedTrace;
  balanceDeltas: Record<string, bigint>;
  totalFees: bigint;
  success: boolean;
}

export interface OutgoingWalletMessage {
  to: Address;
  value: bigint;
  body?: Cell;
  stateInit?: { code?: Cell; data?: Cell };
  bounce?: boolean;
}

export interface NextFaultRule {
  kind: 'bounce' | 'out_of_gas' | 'delay_ms';
  targetAddress?: string;
  exitCode?: number;
  delayMs?: number;
}

export interface ChainEngine {
  readonly mode: 'sandbox' | 'upstream';
  readonly globalId: number;
  readonly network: 'local' | 'mainnet' | 'testnet';
  getNow(): number;
  getSeqno(): number;
  getWallets(): SeededWallet[];
  getAccount(address: Address): Promise<AccountSnapshot>;
  sendExternalMessage(boc: Buffer): Promise<SendMessageOutcome>;
  emulateExternalMessage(boc: Buffer): Promise<EmulationOutcome>;
  runGetMethod(address: Address, method: string, stack?: TupleItem[]): Promise<GetMethodExecution>;
  sendFromWallet(walletIndex: number, messages: OutgoingWalletMessage[]): Promise<SendMessageOutcome>;
  fund(address: Address, amountNanoton: bigint): Promise<AccountSnapshot>;
  setBalance(address: Address, balanceNanoton: bigint): Promise<AccountSnapshot>;
  setCodeData(address: Address, code: Cell | null, data: Cell | null): Promise<AccountSnapshot>;
  increaseTime(seconds: number): number;
  setTime(unixSeconds: number): number;
  setNextFault(rule: NextFaultRule | null): NextFaultRule | null;
  getNextFault(): NextFaultRule | null;
  setBlockTime(ms: number): number;
  getBlockTime(): number;
  getDeployedContracts(): DeployedContractRecord[];
  labelContract(address: Address, label: string): DeployedContractRecord;
  createWallet(params?: { version?: WalletVersion; balanceTon?: number }): Promise<SeededWallet>;
  snapshot(): string;
  revert(snapshotId: string): Promise<boolean>;
  reset(): Promise<void>;
  exportSnapshot(): string;
  importSnapshot(json: string): Promise<void>;
  deployMockJetton(params: {
    name: string;
    symbol: string;
    decimals?: number;
    adminAddress?: Address;
    image?: string;
    description?: string;
  }): Promise<JettonMasterRecord>;
  mintMockJetton(masterAddress: Address, recipient: Address, amount: bigint): Promise<JettonWalletRecord>;
  deployMockNftCollection(params: {
    name: string;
    description?: string;
    ownerAddress?: Address;
    image?: string;
  }): Promise<NftCollectionRecord>;
  mintMockNft(collectionAddress: Address, owner: Address, metadata?: { name?: string; description?: string; image?: string }): Promise<NftItemRecord>;
  getTransactions(filter?: { address?: string; limit?: number; beforeLt?: bigint }): IndexedTransaction[];
  getTransactionByHash(hash: string): IndexedTransaction | null;
  getTransactionByMessageHash(hash: string): IndexedTransaction | null;
  getTraces(filter?: { address?: string; limit?: number }): IndexedTrace[];
  getTraceById(traceId: string): IndexedTrace | null;
  getJettonMaster(address: string): JettonMasterRecord | null;
  getJettonMasters(): JettonMasterRecord[];
  getJettonHolders(masterAddress: string): JettonWalletRecord[];
  getAccountJettons(ownerAddress: string): JettonWalletRecord[];
  getNftCollection(address: string): NftCollectionRecord | null;
  getNftCollections(): NftCollectionRecord[];
  getNftItem(address: string): NftItemRecord | null;
  getAccountNfts(ownerAddress: string): NftItemRecord[];
  getCollectionNfts(collectionAddress: string): NftItemRecord[];
  subscribe(listener: (trace: IndexedTrace) => void): () => void;
  close(): Promise<void>;
}

export interface TonAnvilOptions {
  host?: string;
  port?: number;
  accounts?: number;
  balanceTon?: number;
  walletVersion?: WalletVersion;
  globalId?: number;
  mnemonic?: string;
  fork?: 'mainnet' | 'testnet' | string;
  forkBlock?: number;
  forkCacheDir?: string;
  upstream?: string;
  autoApprove?: boolean;
  blockTimeMs?: number;
  loadSnapshotPath?: string;
  saveOnExit?: string;
  dappUrl?: string;
  printEnv?: boolean;
  quiet?: boolean;
}
