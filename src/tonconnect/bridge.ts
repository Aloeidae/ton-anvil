import { createHash, createHmac, randomBytes } from 'node:crypto';
import type { IncomingMessage, ServerResponse } from 'node:http';
import { Address, beginCell, Cell } from '@ton/core';
import { sign } from '@ton/crypto';
import nacl from 'tweetnacl';
import { buildSignedExternalTransfer, createTonProof } from '../engine/wallets.js';
import type { ChainEngine, OutgoingWalletMessage, SeededWallet } from '../types.js';

export const APP_VERSION = '0.3.0';

function maxMessagesForWallet(wallet: SeededWallet): number {
  return wallet.version === 'v5r1' ? 255 : 4;
}

function buildDeviceFeatures(wallet: SeededWallet) {
  return [
    'SendTransaction',
    { name: 'SendTransaction', maxMessages: maxMessagesForWallet(wallet) },
    { name: 'SignData', types: ['text', 'binary', 'cell'] },
  ];
}

export interface TonConnectTxMessage {
  address: string;
  amount: string;
  payload?: string;
  stateInit?: string;
}

export interface SignedTonProofRecord {
  address: string;
  domain: string;
  timestamp: number;
  payload: string;
  at: number;
}

export interface BridgeChangeEvent {
  kind: 'bridge' | 'ton_proof';
  tonProof?: SignedTonProofRecord;
}

export function normalizeHttpUrl(raw?: string | null): string | undefined {
  if (!raw) return undefined;
  const trimmed = raw.trim();
  if (!trimmed) return undefined;
  try {
    const parsed = new URL(trimmed);
    if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
      return undefined;
    }
    return parsed.origin + (parsed.pathname === '/' && !parsed.search ? '' : parsed.pathname + parsed.search);
  } catch {
    return undefined;
  }
}

export interface PendingTonConnectRequest {
  id: string;
  kind: 'connect' | 'sendTransaction' | 'signData';
  dappClientId: string;
  walletClientId: string;
  rpcId?: string;
  createdAt: number;
  manifestUrl?: string;
  dappDomain?: string;
  walletIndex: number;
  messages?: TonConnectTxMessage[];
  signPayload?: unknown;
  emulationPreview?: {
    success: boolean;
    totalFeesNanoton: string;
    actions: string[];
    error?: string;
  };
  status: 'pending' | 'approved' | 'rejected';
}

interface BridgeQueuedEvent {
  id: string;
  from: string;
  message: string;
}

interface WalletSession {
  walletClientId: string;
  dappClientId: string;
  walletKeyPair: nacl.BoxKeyPair;
  walletIndex: number;
  dappDomain: string;
  manifestUrl: string;
}

interface PendingResolver {
  req: PendingTonConnectRequest;
  onApprove: (walletIndex?: number) => Promise<unknown>;
  onReject: (reason?: string) => Promise<unknown>;
}

function crc32(input: string): number {
  const bytes = Buffer.from(input, 'utf8');
  let crc = 0xffffffff;
  for (let i = 0; i < bytes.length; i++) {
    crc ^= bytes[i];
    for (let j = 0; j < 8; j++) {
      crc = (crc >>> 1) ^ (crc & 1 ? 0xedb88320 : 0);
    }
  }
  return (crc ^ 0xffffffff) >>> 0;
}

function isValidSignDataType(type: unknown): type is 'text' | 'binary' | 'cell' {
  return type === 'text' || type === 'binary' || type === 'cell';
}

function computeSignDataDigest(params: {
  wallet: SeededWallet;
  dappDomain: string;
  timestamp: number;
  payload: Record<string, unknown>;
}): Buffer {
  const { wallet, dappDomain, timestamp, payload } = params;
  const type = payload.type;
  if (!isValidSignDataType(type)) {
    throw new Error(`Invalid signData payload type: ${String(type)}`);
  }

  if (type === 'cell') {
    if (typeof payload.schema !== 'string') {
      throw new Error('signData cell payload requires string schema');
    }
    if (typeof payload.cell !== 'string') {
      throw new Error('signData cell payload requires base64 cell');
    }
    const cell = Cell.fromBase64(payload.cell);
    return beginCell()
      .storeUint(0x75569022, 32)
      .storeUint(crc32(payload.schema), 32)
      .storeUint(BigInt(timestamp), 64)
      .storeAddress(wallet.address)
      .storeStringRefTail(dappDomain)
      .storeRef(cell)
      .endCell()
      .hash();
  }

  let dataBytes: Buffer;
  if (type === 'text') {
    if (typeof payload.text !== 'string') {
      throw new Error('signData text payload requires string text');
    }
    dataBytes = Buffer.from(payload.text, 'utf8');
  } else {
    if (typeof payload.bytes !== 'string') {
      throw new Error('signData binary payload requires base64 bytes');
    }
    dataBytes = Buffer.from(payload.bytes, 'base64');
  }

  const wcBE = Buffer.alloc(4);
  wcBE.writeInt32BE(wallet.address.workChain, 0);

  const domainUtf8 = Buffer.from(dappDomain, 'utf8');
  const domainLenBE = Buffer.alloc(4);
  domainLenBE.writeUInt32BE(domainUtf8.length, 0);

  const tsBE = Buffer.alloc(8);
  tsBE.writeBigUInt64BE(BigInt(timestamp), 0);

  const dataLenBE = Buffer.alloc(4);
  dataLenBE.writeUInt32BE(dataBytes.length, 0);

  const envelope = Buffer.concat([
    Buffer.from([0xff, 0xff]),
    Buffer.from('ton-connect/sign-data/', 'utf8'),
    wcBE,
    wallet.address.hash,
    domainLenBE,
    domainUtf8,
    tsBE,
    Buffer.from(type === 'text' ? 'txt' : 'bin', 'utf8'),
    dataLenBE,
    dataBytes,
  ]);

  return createHash('sha256').update(envelope).digest();
}

function parseStateInit(bocB64?: string): { code?: Cell; data?: Cell } | undefined {
  if (!bocB64) return undefined;
  const cell = Cell.fromBase64(bocB64);
  const s = cell.beginParse();
  const hasSplitDepth = s.loadBit();
  if (hasSplitDepth) s.loadUint(5);
  const hasSpecial = s.loadBit();
  if (hasSpecial) s.loadUint(2);
  const code = s.loadMaybeRef() ?? undefined;
  const data = s.loadMaybeRef() ?? undefined;
  return { code, data };
}

function naclEncrypt(plaintext: string, receiverPubHex: string, senderSecKey: Uint8Array): string {
  const nonce = nacl.randomBytes(nacl.box.nonceLength);
  const msgBytes = new TextEncoder().encode(plaintext);
  const receiverPub = Buffer.from(receiverPubHex, 'hex');
  const boxed = nacl.box(msgBytes, nonce, receiverPub, senderSecKey);
  const combined = new Uint8Array(nonce.length + boxed.length);
  combined.set(nonce, 0);
  combined.set(boxed, nonce.length);
  return Buffer.from(combined).toString('base64');
}

function naclDecrypt(base64Payload: string, senderPubHex: string, receiverSecKey: Uint8Array): string {
  const raw = Buffer.from(base64Payload, 'base64');
  const nonce = raw.subarray(0, nacl.box.nonceLength);
  const ciphertext = raw.subarray(nacl.box.nonceLength);
  const senderPub = Buffer.from(senderPubHex, 'hex');
  const opened = nacl.box.open(ciphertext, nonce, senderPub, receiverSecKey);
  if (!opened) {
    throw new Error('Failed to decrypt TonConnect NaCl box payload');
  }
  return new TextDecoder().decode(opened);
}

// HMAC-SHA256 signing matching official Telegram WebApp initData verification.
export function generateTelegramInitData(params: {
  botToken: string;
  user: {
    id: number;
    first_name: string;
    last_name?: string;
    username?: string;
    language_code?: string;
    is_premium?: boolean;
  };
  authDate?: number;
  queryId?: string;
}): string {
  const authDate = params.authDate ?? Math.floor(Date.now() / 1000);
  const fields: Array<[string, string]> = [
    ['auth_date', String(authDate)],
    ['query_id', params.queryId ?? `AAHdF6IQAAAAAN0XohDhrOrc`],
    ['user', JSON.stringify(params.user)],
  ];
  fields.sort((a, b) => a[0].localeCompare(b[0]));
  const dataCheckString = fields.map(([k, v]) => `${k}=${v}`).join('\n');
  const secretKey = createHmac('sha256', 'WebAppData').update(params.botToken).digest();
  const hash = createHmac('sha256', secretKey).update(dataCheckString).digest('hex');
  secretKey.fill(0);

  const search = new URLSearchParams();
  for (const [k, v] of fields) {
    search.set(k, v);
  }
  search.set('hash', hash);
  return search.toString();
}

export class LocalTonConnectBridge {
  private readonly engine: ChainEngine;
  private sseClients = new Map<string, Set<ServerResponse>>();
  private sseHeartbeats = new Set<ReturnType<typeof setInterval>>();
  private eventQueues = new Map<string, BridgeQueuedEvent[]>();
  private sessions = new Map<string, WalletSession>();
  private pending = new Map<string, PendingResolver>();
  private eventCounter = 1;
  private reqCounter = 1;
  private activeWalletIndex = 0;
  private autoApprove: boolean;
  private nextRule: 'approve' | 'reject' | null = null;
  private nextRejectReason = 'User rejected the transaction';
  private defaultDappUrl?: string;
  private signedTonProofs: SignedTonProofRecord[] = [];
  private changeListeners = new Set<(event?: BridgeChangeEvent) => void>();

  constructor(engine: ChainEngine, opts?: { autoApprove?: boolean; dappUrl?: string }) {
    this.engine = engine;
    this.autoApprove = opts?.autoApprove ?? false;
    if (opts?.dappUrl) {
      const normalized = normalizeHttpUrl(opts.dappUrl);
      if (!normalized) {
        throw new Error(`Invalid --dapp-url: ${opts.dappUrl} (expected http:// or https:// URL)`);
      }
      this.defaultDappUrl = normalized;
    }
  }

  getDefaultDappUrl(): string | undefined {
    return this.defaultDappUrl;
  }

  listSignedTonProofs(): SignedTonProofRecord[] {
    return [...this.signedTonProofs];
  }

  onChange(listener: (event?: BridgeChangeEvent) => void): () => void {
    this.changeListeners.add(listener);
    return () => {
      this.changeListeners.delete(listener);
    };
  }

  private emitChange(event: BridgeChangeEvent = { kind: 'bridge' }): void {
    for (const fn of this.changeListeners) {
      try {
        fn(event);
      } catch {
        // Isolate listener errors.
      }
    }
  }

  setAutoApprove(enabled: boolean): void {
    this.autoApprove = enabled;
    this.emitChange();
  }

  isAutoApprove(): boolean {
    return this.autoApprove;
  }

  setActiveWalletIndex(index: number): SeededWallet {
    const wallets = this.engine.getWallets();
    if (index < 0 || index >= wallets.length) {
      throw new Error(`Invalid wallet index: ${index}`);
    }
    this.activeWalletIndex = index;
    this.emitChange();
    return wallets[index];
  }

  getActiveWalletIndex(): number {
    return this.activeWalletIndex;
  }

  setNextDecision(decision: 'approve' | 'reject' | null, reason?: string): void {
    this.nextRule = decision;
    if (reason) this.nextRejectReason = reason;
  }

  listPendingRequests(): PendingTonConnectRequest[] {
    return Array.from(this.pending.values()).map((p) => p.req);
  }

  listSessions(): Array<{
    walletClientId: string;
    dappClientId: string;
    walletIndex: number;
    dappDomain: string;
  }> {
    return Array.from(this.sessions.values()).map((s) => ({
      walletClientId: s.walletClientId,
      dappClientId: s.dappClientId,
      walletIndex: s.walletIndex,
      dappDomain: s.dappDomain,
    }));
  }

  private getActiveWallet(overrideIndex?: number): SeededWallet {
    const idx = overrideIndex ?? this.activeWalletIndex;
    const wallets = this.engine.getWallets();
    return wallets[idx] ?? wallets[0];
  }

  private pushToBridge(recipientClientId: string, fromClientId: string, encryptedMessage: string): void {
    const event: BridgeQueuedEvent = {
      id: String(this.eventCounter++),
      from: fromClientId,
      message: encryptedMessage,
    };

    const queue = this.eventQueues.get(recipientClientId) ?? [];
    queue.push(event);
    if (queue.length > 200) {
      queue.shift();
    }
    this.eventQueues.set(recipientClientId, queue);

    const clients = this.sseClients.get(recipientClientId);
    if (clients && clients.size > 0) {
      const data = JSON.stringify({ from: event.from, message: event.message });
      for (const res of clients) {
        if (!res.writableEnded) {
          res.write(`id: ${event.id}\ndata: ${data}\n\n`);
        }
      }
    }
  }

  handleBridgeSse(req: IncomingMessage, res: ServerResponse, query: URLSearchParams): void {
    const clientIds = (query.get('client_id') ?? '')
      .split(',')
      .map((s) => s.trim())
      .filter(Boolean);
    const lastEventId = Number(query.get('last_event_id') ?? '0');

    res.writeHead(200, {
      'Content-Type': 'text/event-stream',
      'Cache-Control': 'no-cache',
      Connection: 'keep-alive',
      'Access-Control-Allow-Origin': '*',
    });
    res.write('event: heartbeat\ndata: heartbeat\n\n');

    for (const cid of clientIds) {
      let set = this.sseClients.get(cid);
      if (!set) {
        set = new Set();
        this.sseClients.set(cid, set);
      }
      set.add(res);

      // Replay queued messages after last_event_id.
      const queue = this.eventQueues.get(cid) ?? [];
      for (const ev of queue) {
        if (Number(ev.id) > lastEventId) {
          const data = JSON.stringify({ from: ev.from, message: ev.message });
          res.write(`id: ${ev.id}\ndata: ${data}\n\n`);
        }
      }
    }

    const heartbeat = setInterval(() => {
      if (!res.writableEnded) {
        res.write('event: heartbeat\ndata: heartbeat\n\n');
      }
    }, 15_000);
    heartbeat.unref();
    this.sseHeartbeats.add(heartbeat);

    req.on('close', () => {
      clearInterval(heartbeat);
      this.sseHeartbeats.delete(heartbeat);
      for (const cid of clientIds) {
        const set = this.sseClients.get(cid);
        if (set) {
          set.delete(res);
          if (set.size === 0) {
            this.sseClients.delete(cid);
          }
        }
      }
    });
  }

  close(): void {
    for (const timer of this.sseHeartbeats) {
      clearInterval(timer);
    }
    this.sseHeartbeats.clear();

    for (const clients of this.sseClients.values()) {
      for (const res of clients) {
        if (!res.writableEnded) {
          res.end();
        }
      }
    }
    this.sseClients.clear();

    const pendingEntries = Array.from(this.pending.values());
    this.pending.clear();
    for (const entry of pendingEntries) {
      void entry.onReject('Bridge closed').catch(() => {});
    }
  }

  async handleBridgePost(query: URLSearchParams, rawBody: string): Promise<{ status: number; payload: unknown }> {
    const from = query.get('client_id') ?? '';
    const to = query.get('to') ?? '';
    if (!from || !to) {
      return { status: 400, payload: { statusCode: 400, message: 'Missing client_id or to' } };
    }

    const encrypted = rawBody.trim();
    const session = this.sessions.get(to);
    if (session && session.dappClientId === from) {
      await this.handleVirtualWalletRpc(session, encrypted);
      return { status: 200, payload: { statusCode: 200, message: 'OK' } };
    }

    this.pushToBridge(to, from, encrypted);
    return { status: 200, payload: { statusCode: 200, message: 'OK' } };
  }

  private buildConnectEvent(
    wallet: SeededWallet,
    dappDomain: string,
    items: Array<{ name: string; payload?: string }>,
  ) {
    const replyItems: unknown[] = [
      {
        name: 'ton_addr',
        address: wallet.rawAddress,
        network: String(this.engine.globalId),
        walletStateInit: wallet.stateInitBoc,
        publicKey: wallet.publicKeyHex,
      },
    ];

    const proofReq = items.find((i) => i.name === 'ton_proof');
    if (proofReq && proofReq.payload) {
      const timestamp = this.engine.getNow();
      const proof = createTonProof({
        wallet,
        domain: dappDomain,
        payload: proofReq.payload,
        timestamp,
      });
      replyItems.push({
        name: 'ton_proof',
        proof,
      });
      const record: SignedTonProofRecord = {
        address: wallet.rawAddress,
        domain: dappDomain,
        timestamp,
        payload: proofReq.payload,
        at: Date.now(),
      };
      this.signedTonProofs.unshift(record);
      if (this.signedTonProofs.length > 25) {
        this.signedTonProofs.length = 25;
      }
      this.emitChange({ kind: 'ton_proof', tonProof: record });
    }

    return {
      event: 'connect',
      id: Date.now(),
      payload: {
        items: replyItems,
        device: {
          platform: 'linux',
          appName: 'ton-anvil-wallet',
          appVersion: APP_VERSION,
          maxProtocolVersion: 2,
          features: buildDeviceFeatures(wallet),
        },
      },
    };
  }

  private resolveDappDomain(manifestUrl?: string, requestOrigin?: string): string {
    const validOrigin = normalizeHttpUrl(requestOrigin);
    if (manifestUrl) {
      try {
        const parsed = new URL(manifestUrl);
        const queryOrigin = normalizeHttpUrl(
          parsed.searchParams.get('origin') ?? parsed.searchParams.get('url'),
        );
        if (queryOrigin) {
          return new URL(queryOrigin).host;
        }
        const hostNoPort = parsed.hostname.toLowerCase();
        const isLocalHost =
          hostNoPort === 'localhost' ||
          hostNoPort === '127.0.0.1' ||
          hostNoPort === '::1' ||
          hostNoPort === '[::1]' ||
          hostNoPort === '0.0.0.0';
        const isLocalManifest = parsed.pathname === '/tonconnect-manifest.json' && isLocalHost;
        if (isLocalManifest) {
          if (this.defaultDappUrl) return new URL(this.defaultDappUrl).host;
          if (validOrigin) return new URL(validOrigin).host;
        }
        return parsed.host;
      } catch {
        // Fall through to configured dApp URL or request origin.
      }
    }
    if (this.defaultDappUrl) return new URL(this.defaultDappUrl).host;
    if (validOrigin) return new URL(validOrigin).host;
    return 'localhost';
  }

  // Connects the virtual wallet to a dApp via a tc:// universal link or raw ConnectRequest.
  async connectFromUniversalLink(params: {
    universalLink?: string;
    dappClientId?: string;
    request?: { manifestUrl?: string; items?: Array<{ name: string; payload?: string }> };
    walletIndex?: number;
    requestOrigin?: string;
  }): Promise<{ walletClientId: string; address: string; connectEvent: unknown }> {
    let dappClientId = params.dappClientId ?? '';
    let request = params.request ?? { items: [{ name: 'ton_addr' }] };

    if (params.universalLink) {
      const normalized = params.universalLink.replace(/^tc:\/\//, 'http://localhost/');
      const parsed = new URL(normalized);
      dappClientId = parsed.searchParams.get('id') ?? dappClientId;
      const rParam = parsed.searchParams.get('r');
      if (rParam) {
        request = JSON.parse(rParam) as typeof request;
      }
    }

    if (!dappClientId) {
      throw new Error('Missing dApp client_id (id query parameter)');
    }

    const walletKeyPair = nacl.box.keyPair();
    const walletClientId = Buffer.from(walletKeyPair.publicKey).toString('hex');
    const manifestUrl = request.manifestUrl ?? 'http://localhost/tonconnect-manifest.json';
    const dappDomain = this.resolveDappDomain(request.manifestUrl, params.requestOrigin);

    const walletIndex = params.walletIndex ?? this.activeWalletIndex;
    const wallet = this.getActiveWallet(walletIndex);

    const session: WalletSession = {
      walletClientId,
      dappClientId,
      walletKeyPair,
      walletIndex: wallet.index,
      dappDomain,
      manifestUrl,
    };
    this.sessions.set(walletClientId, session);

    const connectEvent = this.buildConnectEvent(
      wallet,
      dappDomain,
      request.items ?? [{ name: 'ton_addr' }],
    );

    const encrypted = naclEncrypt(
      JSON.stringify(connectEvent),
      dappClientId,
      walletKeyPair.secretKey,
    );
    this.pushToBridge(dappClientId, walletClientId, encrypted);

    return {
      walletClientId,
      address: wallet.rawAddress,
      connectEvent,
    };
  }

  // Handles direct requests from the injected JS bridge (window.tonAnvilWallet.tonconnect).
  async handleInjectedConnect(params: {
    manifestUrl?: string;
    items?: Array<{ name: string; payload?: string }>;
    walletIndex?: number;
    requestOrigin?: string;
  }): Promise<unknown> {
    const dappDomain = this.resolveDappDomain(params.manifestUrl, params.requestOrigin);
    const wallet = this.getActiveWallet(params.walletIndex);
    return this.buildConnectEvent(wallet, dappDomain, params.items ?? [{ name: 'ton_addr' }]);
  }

  async handleInjectedRpc(rpc: {
    id: string;
    method: string;
    params: string[];
    walletIndex?: number;
    requestOrigin?: string;
  }): Promise<unknown> {
    if (rpc.method === 'disconnect') {
      return { id: rpc.id, result: {} };
    }
    if (rpc.method === 'sendTransaction') {
      let payload: { valid_until?: number | string; messages?: TonConnectTxMessage[] };
      try {
        payload = JSON.parse(rpc.params?.[0] ?? '{}') as typeof payload;
      } catch {
        return {
          id: rpc.id,
          error: { code: 400, message: 'Invalid JSON in sendTransaction params' },
        };
      }
      return this.processSendTransaction({
        rpcId: rpc.id,
        dappClientId: 'injected',
        walletClientId: 'injected',
        walletIndex: rpc.walletIndex ?? this.activeWalletIndex,
        validUntil: payload.valid_until,
        messages: payload.messages ?? [],
        sendResponse: async () => {},
      });
    }
    if (rpc.method === 'signData') {
      let payload: Record<string, unknown>;
      try {
        payload = JSON.parse(rpc.params?.[0] ?? '{}') as Record<string, unknown>;
      } catch {
        return {
          id: rpc.id,
          error: { code: 400, message: 'Invalid JSON in signData params' },
        };
      }
      return this.processSignData({
        rpcId: rpc.id,
        dappClientId: 'injected',
        walletClientId: 'injected',
        walletIndex: rpc.walletIndex ?? this.activeWalletIndex,
        payload,
        dappDomain: this.resolveDappDomain(undefined, rpc.requestOrigin),
        sendResponse: async () => {},
      });
    }
    return {
      id: rpc.id,
      error: { code: 400, message: `Unsupported TonConnect method: ${rpc.method}` },
    };
  }

  private async handleVirtualWalletRpc(session: WalletSession, encryptedB64: string): Promise<void> {
    const plaintext = naclDecrypt(
      encryptedB64,
      session.dappClientId,
      session.walletKeyPair.secretKey,
    );
    const rpc = JSON.parse(plaintext) as {
      id: string;
      method: string;
      params: string[];
    };

    const sendResponse = async (respObj: unknown) => {
      const enc = naclEncrypt(
        JSON.stringify(respObj),
        session.dappClientId,
        session.walletKeyPair.secretKey,
      );
      this.pushToBridge(session.dappClientId, session.walletClientId, enc);
    };

    if (rpc.method === 'disconnect') {
      this.sessions.delete(session.walletClientId);
      await sendResponse({ id: rpc.id, result: {} });
      return;
    }

    if (rpc.method === 'sendTransaction') {
      let payload: { valid_until?: number | string; messages?: TonConnectTxMessage[] };
      try {
        payload = JSON.parse(rpc.params?.[0] ?? '{}') as typeof payload;
      } catch {
        await sendResponse({
          id: rpc.id,
          error: { code: 400, message: 'Invalid JSON in sendTransaction params' },
        });
        return;
      }
      void this.processSendTransaction({
        rpcId: rpc.id,
        dappClientId: session.dappClientId,
        walletClientId: session.walletClientId,
        walletIndex: session.walletIndex,
        validUntil: payload.valid_until,
        messages: payload.messages ?? [],
        sendResponse,
      }).catch((err) => {
        void sendResponse({
          id: rpc.id,
          error: { code: 1, message: err instanceof Error ? err.message : String(err) },
        }).catch(() => {});
      });
      return;
    }

    if (rpc.method === 'signData') {
      let payload: Record<string, unknown>;
      try {
        payload = JSON.parse(rpc.params?.[0] ?? '{}') as Record<string, unknown>;
      } catch {
        await sendResponse({
          id: rpc.id,
          error: { code: 400, message: 'Invalid JSON in signData params' },
        });
        return;
      }
      void this.processSignData({
        rpcId: rpc.id,
        dappClientId: session.dappClientId,
        walletClientId: session.walletClientId,
        walletIndex: session.walletIndex,
        payload,
        dappDomain: session.dappDomain,
        sendResponse,
      }).catch((err) => {
        void sendResponse({
          id: rpc.id,
          error: { code: 1, message: err instanceof Error ? err.message : String(err) },
        }).catch(() => {});
      });
      return;
    }

    await sendResponse({
      id: rpc.id,
      error: { code: 400, message: `Unsupported method: ${rpc.method}` },
    });
  }

  private convertMessages(messages: TonConnectTxMessage[]): OutgoingWalletMessage[] {
    return messages.map((m) => {
      let bounce = true;
      try {
        bounce = Address.parseFriendly(m.address).isBounceable;
      } catch {
        bounce = true;
      }
      return {
        to: Address.parse(m.address),
        value: BigInt(m.amount),
        body: m.payload ? Cell.fromBase64(m.payload) : undefined,
        stateInit: parseStateInit(m.stateInit),
        bounce,
      };
    });
  }

  private async previewMessages(
    walletIndex: number,
    messages: TonConnectTxMessage[],
  ): Promise<PendingTonConnectRequest['emulationPreview']> {
    try {
      const wallet = this.getActiveWallet(walletIndex);
      let seqno = 0;
      const seqRes = await this.engine.runGetMethod(wallet.address, 'seqno');
      if (seqRes.success && seqRes.stack[0]?.type === 'int') {
        seqno = Number(seqRes.stack[0].value);
      }
      const extCell = buildSignedExternalTransfer({
        wallet,
        globalId: this.engine.globalId,
        seqno,
        messages: this.convertMessages(messages),
        timeout: this.engine.getNow() + 300,
      });
      const emu = await this.engine.emulateExternalMessage(extCell.toBoc());
      return {
        success: emu.success,
        totalFeesNanoton: emu.totalFees.toString(),
        actions: emu.trace.actions.map((a) => a.simpleDescription),
      };
    } catch (err) {
      return {
        success: false,
        totalFeesNanoton: '0',
        actions: [],
        error: err instanceof Error ? err.message : String(err),
      };
    }
  }

  private async processSendTransaction(ctx: {
    rpcId: string;
    dappClientId: string;
    walletClientId: string;
    walletIndex: number;
    validUntil?: number | string;
    messages: TonConnectTxMessage[];
    sendResponse: (resp: unknown) => Promise<void>;
  }): Promise<unknown> {
    let validUntil: number | undefined;
    if (ctx.validUntil !== undefined && ctx.validUntil !== null) {
      const coerced = Number(ctx.validUntil);
      if (!Number.isFinite(coerced)) {
        const resp = {
          id: ctx.rpcId,
          error: { code: 400, message: 'Invalid valid_until value' },
        };
        await ctx.sendResponse(resp);
        return resp;
      }
      validUntil = coerced;
    }

    if (validUntil !== undefined && validUntil < this.engine.getNow()) {
      const resp = {
        id: ctx.rpcId,
        error: { code: 400, message: 'Transaction expired (valid_until is in the past)' },
      };
      await ctx.sendResponse(resp);
      return resp;
    }

    const initialWallet = this.getActiveWallet(ctx.walletIndex);
    const maxMsgs = maxMessagesForWallet(initialWallet);
    if (!Array.isArray(ctx.messages) || ctx.messages.length < 1 || ctx.messages.length > maxMsgs) {
      const count = Array.isArray(ctx.messages) ? ctx.messages.length : 0;
      const resp = {
        id: ctx.rpcId,
        error: {
          code: 400,
          message: `Invalid messages count: expected 1..${maxMsgs}, got ${count}`,
        },
      };
      await ctx.sendResponse(resp);
      return resp;
    }

    const preview = await this.previewMessages(ctx.walletIndex, ctx.messages);
    const reqId = `tc_req_${this.reqCounter++}`;
    const record: PendingTonConnectRequest = {
      id: reqId,
      kind: 'sendTransaction',
      dappClientId: ctx.dappClientId,
      walletClientId: ctx.walletClientId,
      rpcId: ctx.rpcId,
      createdAt: this.engine.getNow(),
      walletIndex: ctx.walletIndex,
      messages: ctx.messages,
      emulationPreview: preview,
      status: 'pending',
    };

    const executeApprove = async (overrideIndex?: number) => {
      try {
        const now = this.engine.getNow();
        if (validUntil !== undefined && validUntil < now) {
          record.status = 'rejected';
          const resp = {
            id: ctx.rpcId,
            error: { code: 400, message: 'Transaction expired (valid_until is in the past)' },
          };
          await ctx.sendResponse(resp);
          return resp;
        }
        const wIdx = overrideIndex ?? ctx.walletIndex;
        const wallet = this.getActiveWallet(wIdx);
        const walletMax = maxMessagesForWallet(wallet);
        if (ctx.messages.length > walletMax) {
          throw new Error(`Wallet supports at most ${walletMax} messages, got ${ctx.messages.length}`);
        }
        let seqno = 0;
        const seqRes = await this.engine.runGetMethod(wallet.address, 'seqno');
        if (seqRes.success && seqRes.stack[0]?.type === 'int') {
          seqno = Number(seqRes.stack[0].value);
        }
        const timeout = validUntil !== undefined ? Math.min(now + 300, validUntil) : now + 300;
        const extCell = buildSignedExternalTransfer({
          wallet,
          globalId: this.engine.globalId,
          seqno,
          messages: this.convertMessages(ctx.messages),
          timeout,
        });
        const bocBuf = extCell.toBoc();
        await this.engine.sendExternalMessage(bocBuf);
        record.status = 'approved';
        const resp = { id: ctx.rpcId, result: bocBuf.toString('base64') };
        await ctx.sendResponse(resp);
        return resp;
      } catch (err) {
        record.status = 'rejected';
        const resp = {
          id: ctx.rpcId,
          error: { code: 1, message: err instanceof Error ? err.message : String(err) },
        };
        await ctx.sendResponse(resp);
        return resp;
      }
    };

    const executeReject = async (reason?: string) => {
      record.status = 'rejected';
      const resp = {
        id: ctx.rpcId,
        error: { code: 300, message: reason ?? 'User rejected the transaction' },
      };
      await ctx.sendResponse(resp);
      return resp;
    };

    const oneShotRule = this.nextRule;
    this.nextRule = null;

    if (oneShotRule === 'reject') {
      return executeReject(this.nextRejectReason);
    }
    if (oneShotRule === 'approve' || this.autoApprove) {
      return executeApprove();
    }

    return new Promise((resolve) => {
      this.pending.set(reqId, {
        req: record,
        onApprove: async (overrideIdx) => {
          this.pending.delete(reqId);
          this.emitChange();
          const out = await executeApprove(overrideIdx);
          resolve(out);
          return out;
        },
        onReject: async (reason) => {
          this.pending.delete(reqId);
          this.emitChange();
          const out = await executeReject(reason);
          resolve(out);
          return out;
        },
      });
      this.emitChange();
    });
  }

  private async processSignData(ctx: {
    rpcId: string;
    dappClientId: string;
    walletClientId: string;
    walletIndex: number;
    payload: Record<string, unknown>;
    dappDomain: string;
    sendResponse: (resp: unknown) => Promise<void>;
  }): Promise<unknown> {
    if (!ctx.payload || !isValidSignDataType(ctx.payload.type)) {
      const resp = {
        id: ctx.rpcId,
        error: { code: 400, message: 'Invalid signData payload type (expected text, binary, or cell)' },
      };
      await ctx.sendResponse(resp);
      return resp;
    }

    const reqId = `tc_req_${this.reqCounter++}`;
    const record: PendingTonConnectRequest = {
      id: reqId,
      kind: 'signData',
      dappClientId: ctx.dappClientId,
      walletClientId: ctx.walletClientId,
      rpcId: ctx.rpcId,
      createdAt: this.engine.getNow(),
      walletIndex: ctx.walletIndex,
      signPayload: ctx.payload,
      status: 'pending',
    };

    const executeApprove = async (overrideIndex?: number) => {
      let secretKey: Buffer | undefined;
      try {
        const wallet = this.getActiveWallet(overrideIndex ?? ctx.walletIndex);
        const timestamp = this.engine.getNow();
        const digest = computeSignDataDigest({
          wallet,
          dappDomain: ctx.dappDomain,
          timestamp,
          payload: ctx.payload,
        });
        secretKey = Buffer.from(wallet.secretKeyHex, 'hex');
        const signature = sign(digest, secretKey);
        record.status = 'approved';
        const resp = {
          id: ctx.rpcId,
          result: {
            signature: signature.toString('base64'),
            address: wallet.rawAddress,
            timestamp,
            domain: ctx.dappDomain,
            payload: ctx.payload,
          },
        };
        await ctx.sendResponse(resp);
        return resp;
      } catch (err) {
        record.status = 'rejected';
        const resp = {
          id: ctx.rpcId,
          error: { code: 1, message: err instanceof Error ? err.message : String(err) },
        };
        await ctx.sendResponse(resp);
        return resp;
      } finally {
        secretKey?.fill(0);
      }
    };

    const executeReject = async (reason?: string) => {
      record.status = 'rejected';
      const resp = {
        id: ctx.rpcId,
        error: { code: 300, message: reason ?? 'User rejected signData' },
      };
      await ctx.sendResponse(resp);
      return resp;
    };

    const oneShotRule = this.nextRule;
    this.nextRule = null;

    if (oneShotRule === 'reject') {
      return executeReject(this.nextRejectReason);
    }
    if (oneShotRule === 'approve' || this.autoApprove) {
      return executeApprove();
    }

    return new Promise((resolve) => {
      this.pending.set(reqId, {
        req: record,
        onApprove: async (overrideIdx) => {
          this.pending.delete(reqId);
          this.emitChange();
          const out = await executeApprove(overrideIdx);
          resolve(out);
          return out;
        },
        onReject: async (reason) => {
          this.pending.delete(reqId);
          this.emitChange();
          const out = await executeReject(reason);
          resolve(out);
          return out;
        },
      });
      this.emitChange();
    });
  }

  async approveRequest(requestId: string, walletIndex?: number): Promise<unknown> {
    const entry = this.pending.get(requestId);
    if (!entry) {
      throw new Error(`Pending TonConnect request not found: ${requestId}`);
    }
    return entry.onApprove(walletIndex);
  }

  async rejectRequest(requestId: string, reason?: string): Promise<unknown> {
    const entry = this.pending.get(requestId);
    if (!entry) {
      throw new Error(`Pending TonConnect request not found: ${requestId}`);
    }
    return entry.onReject(reason);
  }

  buildManifestJson(
    baseUrl: string,
    opts?: string | { origin?: string | null; url?: string | null; headerOrigin?: string | null },
  ) {
    const resolvedUrl =
      typeof opts === 'string'
        ? normalizeHttpUrl(opts) ?? this.defaultDappUrl ?? baseUrl
        : normalizeHttpUrl(opts?.origin) ??
          normalizeHttpUrl(opts?.url) ??
          this.defaultDappUrl ??
          normalizeHttpUrl(opts?.headerOrigin) ??
          baseUrl;
    return {
      url: resolvedUrl,
      name: 'TON Anvil Local dApp',
      iconUrl: `${baseUrl}/icon.svg`,
    };
  }

  buildUiWalletJson(baseUrl: string) {
    return {
      appName: 'tonAnvilWallet',
      name: 'TON Anvil Wallet',
      imageUrl: `${baseUrl}/icon.svg`,
      aboutUrl: baseUrl,
      universalLink: `${baseUrl}/tonconnect/open`,
      bridgeUrl: `${baseUrl}/bridge`,
      jsBridgeKey: 'tonAnvilWallet',
      platforms: ['chrome', 'firefox', 'safari', 'linux', 'macos', 'windows', 'ios', 'android'],
    };
  }

  buildWalletsListJson(baseUrl: string) {
    return [
      {
        app_name: 'tonAnvilWallet',
        name: 'TON Anvil Wallet',
        image: `${baseUrl}/icon.svg`,
        about_url: baseUrl,
        universal_url: `${baseUrl}/tonconnect/open`,
        bridge: [
          { type: 'sse', url: `${baseUrl}/bridge` },
          { type: 'js', key: 'tonAnvilWallet' },
        ],
        platforms: ['chrome', 'firefox', 'safari', 'linux', 'macos', 'windows', 'ios', 'android'],
      },
    ];
  }

  // Drop-in browser script registering window.tonAnvilWallet.tonconnect (official JS Bridge spec).
  buildInjectedBridgeScript(baseUrl: string): string {
    const safeUrl = JSON.stringify(baseUrl);
    const activeWallet = this.getActiveWallet();
    const safeVersion = JSON.stringify(APP_VERSION);
    const safeFeatures = JSON.stringify(buildDeviceFeatures(activeWallet));
    return `(function() {
  var BASE = ${safeUrl};
  var listeners = [];
  var lastEvent = null;
  var bridge = {
    deviceInfo: {
      platform: 'linux',
      appName: 'ton-anvil-wallet',
      appVersion: ${safeVersion},
      maxProtocolVersion: 2,
      features: ${safeFeatures}
    },
    walletInfo: {
      name: 'TON Anvil Wallet',
      app_name: 'tonAnvilWallet',
      image: BASE + '/icon.svg',
      about_url: BASE,
      platforms: ['chrome', 'firefox', 'safari', 'linux', 'macos', 'windows']
    },
    protocolVersion: 2,
    isWalletBrowser: false,
    connect: function(protocolVersion, message) {
      return fetch(BASE + '/tonconnect/injected/connect', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(message || {})
      }).then(function(r) {
        if (!r.ok) throw new Error('Bridge HTTP ' + r.status);
        return r.json();
      }).then(function(ev) {
        lastEvent = ev;
        return ev;
      });
    },
    restoreConnection: function() {
      if (lastEvent) return Promise.resolve(lastEvent);
      return bridge.connect(2, { items: [{ name: 'ton_addr' }] });
    },
    send: function(message) {
      if (message && message.method === 'disconnect') {
        lastEvent = null;
      }
      return fetch(BASE + '/tonconnect/injected/rpc', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(message)
      }).then(function(r) {
        if (!r.ok) throw new Error('Bridge HTTP ' + r.status);
        return r.json();
      });
    },
    listen: function(callback) {
      listeners.push(callback);
      return function() {
        listeners = listeners.filter(function(fn) { return fn !== callback; });
      };
    }
  };
  window.tonAnvilWallet = { tonconnect: bridge };
})();
`;
  }

  generateNonceHex(): string {
    return randomBytes(16).toString('hex');
  }
}
