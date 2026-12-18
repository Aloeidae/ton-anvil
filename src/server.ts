import http, { type IncomingMessage, type Server, type ServerResponse } from 'node:http';
import type { AddressInfo } from 'node:net';
import { readFile } from 'node:fs/promises';
import { handleDevMethod } from './api/dev-rpc.js';
import {
  IpfsPayloadTooLargeError,
  isActiveDocumentMimeType,
  LocalIpfsStore,
  parseMultipartFile,
} from './api/ipfs.js';
import { handleTonApiSse, handleTonApiV2Route } from './api/tonapi.js';
import { handleToncenterV2Method, handleToncenterV3Route } from './api/toncenter.js';
import { SandboxEngine } from './engine/sandbox-engine.js';
import { UpstreamAdapter, UpstreamError } from './engine/upstream-adapter.js';
import { LocalTonConnectBridge } from './tonconnect/bridge.js';
import { ANVIL_ICON_SVG, renderWorkbenchHtml } from './ui/workbench.js';
import type { ChainEngine, TonAnvilOptions } from './types.js';

const DEFAULT_MAX_BODY_BYTES = 2 * 1024 * 1024;
const IPFS_ROUTE_MAX_BODY_BYTES = 12 * 1024 * 1024;
const SNAPSHOT_MAX_BODY_BYTES = 64 * 1024 * 1024;

const READ_ONLY_DEV_METHODS = new Set([
  'anvil_stateSummary',
  'anvil_accounts',
  'ton_accounts',
  'anvil_pendingRequests',
  'anvil_signedTonProofs',
  'anvil_listContracts',
  'anvil_runGetMethod',
  'anvil_getBlockTime',
  'anvil_getNextFault',
  'anvil_exportSnapshot',
  'anvil_generateTmaInitData',
]);

export class PayloadTooLargeError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'PayloadTooLargeError';
  }
}

function setCors(res: ServerResponse): void {
  res.setHeader('Access-Control-Allow-Origin', '*');
  res.setHeader('Access-Control-Allow-Methods', 'GET, POST, OPTIONS');
  res.setHeader(
    'Access-Control-Allow-Headers',
    'Content-Type, Authorization, X-API-Key, X-Ton-Client-Version, Accept, Cache-Control, Last-Event-ID',
  );
}

function sendJson(res: ServerResponse, status: number, payload: unknown): void {
  setCors(res);
  res.writeHead(status, { 'Content-Type': 'application/json; charset=utf-8' });
  res.end(
    JSON.stringify(payload, (_k, v) => (typeof v === 'bigint' ? v.toString() : v)),
  );
}

async function readBodyBuffer(
  req: IncomingMessage,
  maxBytes = DEFAULT_MAX_BODY_BYTES,
): Promise<Buffer> {
  const contentLengthHeader = req.headers['content-length'];
  if (contentLengthHeader !== undefined) {
    const declared = Number(contentLengthHeader);
    if (Number.isFinite(declared) && declared > maxBytes) {
      req.resume();
      throw new PayloadTooLargeError(`Payload exceeds max size of ${maxBytes} bytes`);
    }
  }
  const chunks: Buffer[] = [];
  let total = 0;
  for await (const chunk of req) {
    const buf = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk);
    total += buf.length;
    if (total > maxBytes) {
      req.resume();
      throw new PayloadTooLargeError(`Payload exceeds max size of ${maxBytes} bytes`);
    }
    chunks.push(buf);
  }
  return Buffer.concat(chunks);
}

async function readBodyText(
  req: IncomingMessage,
  maxBytes = DEFAULT_MAX_BODY_BYTES,
): Promise<string> {
  return (await readBodyBuffer(req, maxBytes)).toString('utf8');
}

function isClientError(err: unknown): boolean {
  if (err instanceof SyntaxError || err instanceof URIError) return true;
  if (!(err instanceof Error)) return false;
  return /unknown address|invalid address|invalid checksum|invalid friendly|invalid length|invalid boc|invalid magic|not enough bytes|unexpected end|cannot parse|invalid header|bitstring|boc|cannot convert|missing |unsupported |out of range|not a valid|expired|invalid seconds|invalid timestamp/i.test(
    err.message,
  );
}

async function readBodyJson(
  req: IncomingMessage,
  maxBytes = DEFAULT_MAX_BODY_BYTES,
): Promise<Record<string, unknown>> {
  const raw = (await readBodyText(req, maxBytes)).trim();
  if (!raw) return {};
  return JSON.parse(raw) as Record<string, unknown>;
}

export class TonAnvilServer {
  readonly engine: ChainEngine;
  readonly bridge: LocalTonConnectBridge;
  readonly ipfs: LocalIpfsStore;
  readonly host: string;
  private server: Server;
  private boundPort: number;
  private devSseClients = new Map<ServerResponse, () => void>();
  private tonApiSseClients = new Map<ServerResponse, () => void>();
  private unsubEngine: () => void;
  private unsubBridge: () => void;

  private constructor(engine: ChainEngine, bridge: LocalTonConnectBridge, host: string) {
    this.engine = engine;
    this.bridge = bridge;
    this.ipfs = new LocalIpfsStore();
    this.host = host;
    this.boundPort = 0;
    this.server = http.createServer((req, res) => {
      void this.handleRequest(req, res);
    });
    this.unsubEngine = this.engine.subscribe((trace) => {
      this.broadcastDevEvent({ kind: 'trace', traceId: trace.traceId });
    });
    this.unsubBridge = this.bridge.onChange((ev) => {
      if (ev?.kind === 'ton_proof' && ev.tonProof) {
        this.broadcastDevEvent({ kind: 'ton_proof', tonProof: ev.tonProof });
      } else {
        this.broadcastDevEvent({ kind: 'bridge' });
      }
    });
  }

  private broadcastDevEvent(payload: Record<string, unknown>): void {
    if (this.devSseClients.size === 0) return;
    const msg = `event: state\ndata: ${JSON.stringify(payload)}\n\n`;
    for (const [res, cleanup] of Array.from(this.devSseClients.entries())) {
      if (res.writableEnded || res.destroyed) {
        cleanup();
        continue;
      }
      try {
        res.write(msg);
      } catch {
        cleanup();
      }
    }
  }

  static async start(opts: TonAnvilOptions = {}): Promise<TonAnvilServer> {
    const engine: ChainEngine = opts.upstream
      ? await UpstreamAdapter.create({ ...opts, upstream: opts.upstream })
      : await SandboxEngine.create(opts);

    if (opts.loadSnapshotPath) {
      const snap = await readFile(opts.loadSnapshotPath, 'utf8');
      await engine.importSnapshot(snap);
    }

    const bridge = new LocalTonConnectBridge(engine, {
      autoApprove: opts.autoApprove ?? false,
      dappUrl: opts.dappUrl,
    });
    const host = opts.host ?? '127.0.0.1';
    const port = opts.port ?? 8081;
    const instance = new TonAnvilServer(engine, bridge, host);

    await new Promise<void>((resolve, reject) => {
      instance.server.once('error', reject);
      instance.server.listen(port, host, () => {
        const addr = instance.server.address() as AddressInfo;
        instance.boundPort = addr.port;
        resolve();
      });
    });

    return instance;
  }

  get port(): number {
    return this.boundPort;
  }

  get url(): string {
    return `http://${this.host}:${this.boundPort}`;
  }

  get toncenterV2Url(): string {
    return `${this.url}/api/v2/jsonRPC`;
  }

  get toncenterV3Url(): string {
    return `${this.url}/api/v3`;
  }

  get tonapiUrl(): string {
    return this.url;
  }

  get bridgeUrl(): string {
    return `${this.url}/bridge`;
  }

  get manifestUrl(): string {
    return `${this.url}/tonconnect-manifest.json`;
  }

  async stop(): Promise<void> {
    this.unsubEngine();
    this.unsubBridge();
    for (const [res, cleanup] of Array.from(this.devSseClients.entries())) {
      cleanup();
      if (!res.writableEnded && !res.destroyed) {
        try {
          res.end();
        } catch {
          // Ignore close errors.
        }
      }
    }
    this.devSseClients.clear();
    for (const [res, cleanup] of Array.from(this.tonApiSseClients.entries())) {
      cleanup();
      if (!res.writableEnded && !res.destroyed) {
        try {
          res.end();
        } catch {
          // Ignore close errors.
        }
      }
    }
    this.tonApiSseClients.clear();
    (this.bridge as { close?: () => void }).close?.();
    await new Promise<void>((resolve) => {
      this.server.close(() => resolve());
      this.server?.closeAllConnections?.();
    });
    await this.engine.close();
  }

  private async handleRequest(req: IncomingMessage, res: ServerResponse): Promise<void> {
    setCors(res);
    const method = req.method ?? 'GET';
    if (method === 'OPTIONS') {
      res.writeHead(204);
      res.end();
      return;
    }

    const parsedUrl = new URL(req.url ?? '/', this.url);
    const pathname = parsedUrl.pathname;
    const query = parsedUrl.searchParams;

    try {
      // Root Workbench UI & static helpers
      if (method === 'GET' && pathname === '/') {
        res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
        res.end(renderWorkbenchHtml(this.url));
        return;
      }

      if (method === 'GET' && pathname === '/icon.svg') {
        res.writeHead(200, { 'Content-Type': 'image/svg+xml' });
        res.end(ANVIL_ICON_SVG);
        return;
      }

      if (method === 'GET' && pathname === '/healthz') {
        sendJson(res, 200, {
          ok: true,
          mode: this.engine.mode,
          network: this.engine.network,
          globalId: this.engine.globalId,
          seqno: this.engine.getSeqno(),
          now: this.engine.getNow(),
        });
        return;
      }

      // TonConnect Manifest, Wallets List, Injected Bridge, and HTTP/SSE Bridge
      if (method === 'GET' && pathname === '/tonconnect-manifest.json') {
        const headerOrigin = typeof req.headers.origin === 'string' ? req.headers.origin : null;
        sendJson(
          res,
          200,
          this.bridge.buildManifestJson(this.url, {
            origin: query.get('origin'),
            url: query.get('url'),
            headerOrigin,
          }),
        );
        return;
      }

      if (method === 'GET' && pathname === '/tonconnect-ui-wallet.json') {
        sendJson(res, 200, this.bridge.buildUiWalletJson(this.url));
        return;
      }

      if (method === 'GET' && pathname === '/wallets-list.json') {
        sendJson(res, 200, this.bridge.buildWalletsListJson(this.url));
        return;
      }

      if (method === 'GET' && pathname === '/tonconnect-inject.js') {
        res.writeHead(200, { 'Content-Type': 'application/javascript; charset=utf-8' });
        res.end(this.bridge.buildInjectedBridgeScript(this.url));
        return;
      }

      if (method === 'GET' && pathname === '/bridge/events') {
        this.bridge.handleBridgeSse(req, res, query);
        return;
      }

      if (method === 'POST' && pathname === '/bridge/message') {
        const raw = await readBodyText(req);
        const out = await this.bridge.handleBridgePost(query, raw);
        sendJson(res, out.status, out.payload);
        return;
      }

      if (method === 'POST' && pathname === '/tonconnect/connect') {
        const body = await readBodyJson(req);
        const requestOrigin = typeof req.headers.origin === 'string' ? req.headers.origin : undefined;
        const out = await this.bridge.connectFromUniversalLink({
          universalLink: body.universalLink ? String(body.universalLink) : undefined,
          dappClientId: body.dappClientId ? String(body.dappClientId) : undefined,
          request: body.request as { manifestUrl?: string; items?: Array<{ name: string; payload?: string }> } | undefined,
          walletIndex: body.walletIndex !== undefined ? Number(body.walletIndex) : undefined,
          requestOrigin,
        });
        sendJson(res, 200, out);
        return;
      }

      if (method === 'GET' && pathname === '/tonconnect/open') {
        const requestOrigin = typeof req.headers.origin === 'string' ? req.headers.origin : undefined;
        const out = await this.bridge.connectFromUniversalLink({
          universalLink: parsedUrl.toString(),
          requestOrigin,
        });
        sendJson(res, 200, out);
        return;
      }

      if (method === 'POST' && pathname === '/tonconnect/injected/connect') {
        const body = await readBodyJson(req);
        const requestOrigin = typeof req.headers.origin === 'string' ? req.headers.origin : undefined;
        const out = await this.bridge.handleInjectedConnect({
          manifestUrl: body.manifestUrl ? String(body.manifestUrl) : undefined,
          items: body.items as Array<{ name: string; payload?: string }> | undefined,
          walletIndex: body.walletIndex !== undefined ? Number(body.walletIndex) : undefined,
          requestOrigin,
        });
        sendJson(res, 200, out);
        return;
      }

      if (method === 'POST' && pathname === '/tonconnect/injected/rpc') {
        const body = await readBodyJson(req);
        const requestOrigin = typeof req.headers.origin === 'string' ? req.headers.origin : undefined;
        const out = await this.bridge.handleInjectedRpc({
          id: String(body.id ?? '1'),
          method: String(body.method ?? ''),
          params: Array.isArray(body.params) ? body.params.map(String) : [],
          walletIndex: body.walletIndex !== undefined ? Number(body.walletIndex) : undefined,
          requestOrigin,
        });
        sendJson(res, 200, out);
        return;
      }

      // Built-in local mock IPFS pinning
      if (method === 'POST' && pathname === '/ipfs/add') {
        const contentTypeHeader = String(req.headers['content-type'] ?? 'application/octet-stream');
        const isMultipart = /^multipart\/form-data\b/i.test(contentTypeHeader);
        const rawBody = await readBodyBuffer(req, IPFS_ROUTE_MAX_BODY_BYTES);
        let data: Buffer;
        let contentType: string;
        if (isMultipart) {
          const parsedPart = parseMultipartFile(rawBody, contentTypeHeader);
          if (!parsedPart) {
            sendJson(res, 400, { ok: false, error: 'Missing file part in multipart/form-data upload' });
            return;
          }
          data = parsedPart.data;
          contentType = parsedPart.contentType;
        } else {
          data = rawBody;
          contentType = contentTypeHeader.split(';')[0]?.trim() || 'application/octet-stream';
        }
        if (data.length === 0) {
          sendJson(res, 400, { ok: false, error: 'Missing IPFS payload body' });
          return;
        }
        const entry = this.ipfs.add(data, contentType);
        sendJson(res, 200, {
          cid: entry.cid,
          url: `${this.url}/ipfs/${entry.cid}`,
          size: entry.size,
          contentType: entry.contentType,
          sha256: entry.sha256,
        });
        return;
      }

      if (method === 'GET' && pathname.startsWith('/ipfs/')) {
        const cid = decodeURIComponent(pathname.slice('/ipfs/'.length)).replace(/\/+$/, '');
        if (!cid || cid.includes('/')) {
          sendJson(res, 404, { ok: false, error: `IPFS object not found: ${cid}` });
          return;
        }
        const entry = this.ipfs.get(cid);
        if (!entry) {
          sendJson(res, 404, { ok: false, error: `IPFS object not found: ${cid}` });
          return;
        }
        setCors(res);
        const isActiveDoc = isActiveDocumentMimeType(entry.contentType);
        const headers: Record<string, string> = {
          'Content-Type': isActiveDoc ? 'application/octet-stream' : entry.contentType,
          'Content-Length': String(entry.size),
          'Cache-Control': 'public, max-age=31536000, immutable',
          'X-Content-Type-Options': 'nosniff',
          'Content-Security-Policy': "default-src 'none'; sandbox",
        };
        if (isActiveDoc) {
          headers['Content-Disposition'] = 'attachment';
        }
        res.writeHead(200, headers);
        res.end(entry.data);
        return;
      }

      if (method === 'GET' && pathname === '/_dev/events') {
        res.writeHead(200, {
          'Content-Type': 'text/event-stream',
          'Cache-Control': 'no-cache',
          Connection: 'keep-alive',
          'Access-Control-Allow-Origin': '*',
        });
        let closed = false;
        let hb: ReturnType<typeof setInterval> | null = null;
        const cleanup = () => {
          if (closed) return;
          closed = true;
          if (hb) {
            clearInterval(hb);
            hb = null;
          }
          this.devSseClients.delete(res);
        };
        const safeWrite = (chunk: string): boolean => {
          if (closed || res.writableEnded || res.destroyed) {
            cleanup();
            return false;
          }
          try {
            res.write(chunk);
            return true;
          } catch {
            cleanup();
            return false;
          }
        };
        this.devSseClients.set(res, cleanup);
        if (!safeWrite('event: connected\ndata: {"ok":true}\n\n')) {
          return;
        }
        hb = setInterval(() => {
          safeWrite('event: heartbeat\ndata: {}\n\n');
        }, 15_000);
        hb.unref();
        req.on('close', cleanup);
        res.on('close', cleanup);
        res.on('error', cleanup);
        return;
      }

      // Dev Control JSON-RPC (/rpc) and REST (/_dev/<method>)
      if (method === 'POST' && pathname === '/rpc') {
        const body = await readBodyJson(req);
        const rpcMethod = String(body.method ?? '');
        const rpcParams = (body.params as Record<string, unknown> | undefined) ?? {};
        const result = await handleDevMethod(this.engine, this.bridge, rpcMethod, rpcParams);
        if (!READ_ONLY_DEV_METHODS.has(rpcMethod)) {
          this.broadcastDevEvent({ kind: 'rpc', method: rpcMethod });
        }
        sendJson(res, 200, {
          ok: true,
          jsonrpc: '2.0',
          id: body.id ?? '1',
          result,
        });
        return;
      }

      if (pathname.startsWith('/_dev/')) {
        const devMethod = pathname.slice('/_dev/'.length);
        const maxBody =
          devMethod === 'anvil_importSnapshot' ? SNAPSHOT_MAX_BODY_BYTES : DEFAULT_MAX_BODY_BYTES;
        const params: Record<string, unknown> =
          method === 'POST' ? await readBodyJson(req, maxBody) : Object.fromEntries(query.entries());
        const result = await handleDevMethod(this.engine, this.bridge, devMethod, params);
        if (!READ_ONLY_DEV_METHODS.has(devMethod)) {
          this.broadcastDevEvent({ kind: 'rpc', method: devMethod });
        }
        sendJson(res, 200, { ok: true, result });
        return;
      }

      // Toncenter v2 JSON-RPC and REST
      if (pathname === '/api/v2/jsonRPC' && method === 'POST') {
        const body = await readBodyJson(req);
        const rpcMethod = String(body.method ?? '');
        const rpcParams = (body.params as Record<string, unknown> | undefined) ?? {};
        const result = await handleToncenterV2Method(this.engine, rpcMethod, rpcParams);
        sendJson(res, 200, {
          ok: true,
          result,
          id: body.id ?? '1',
          jsonrpc: '2.0',
        });
        return;
      }

      if (pathname.startsWith('/api/v2/')) {
        const rpcMethod = pathname.slice('/api/v2/'.length);
        const params: Record<string, unknown> =
          method === 'POST' ? await readBodyJson(req) : Object.fromEntries(query.entries());
        const result = await handleToncenterV2Method(this.engine, rpcMethod, params);
        sendJson(res, 200, { ok: true, result });
        return;
      }

      // Toncenter v3 REST
      if (pathname.startsWith('/api/v3/')) {
        const subpath = pathname.slice('/api/v3/'.length);
        const body = method === 'POST' ? await readBodyJson(req) : {};
        const out = await handleToncenterV3Route(this.engine, method, subpath, query, body);
        sendJson(res, out.status, out.payload);
        return;
      }

      // TonAPI v2 SSE & REST
      if (pathname.startsWith('/v2/')) {
        const subpath = pathname.slice('/v2/'.length);
        if (
          method === 'GET' &&
          handleTonApiSse(this.engine, req, res, subpath, query, (sseRes, cleanup) => {
            const wrapped = () => {
              this.tonApiSseClients.delete(sseRes);
              cleanup();
            };
            this.tonApiSseClients.set(sseRes, wrapped);
            sseRes.on('close', () => this.tonApiSseClients.delete(sseRes));
            sseRes.on('error', () => this.tonApiSseClients.delete(sseRes));
          })
        ) {
          return;
        }
        const body = method === 'POST' ? await readBodyJson(req) : {};
        const out = await handleTonApiV2Route(this.engine, method, subpath, query, body);
        sendJson(res, out.status, out.payload);
        return;
      }

      sendJson(res, 404, { ok: false, error: `Not found: ${method} ${pathname}` });
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      const status =
        err instanceof PayloadTooLargeError || err instanceof IpfsPayloadTooLargeError
          ? 413
          : err instanceof UpstreamError
            ? 502
            : isClientError(err)
              ? 400
              : 500;
      sendJson(res, status, { ok: false, error: msg });
    }
  }
}
