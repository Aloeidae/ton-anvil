import http, { type IncomingMessage, type Server, type ServerResponse } from 'node:http';
import type { AddressInfo } from 'node:net';
import { readFile } from 'node:fs/promises';
import { handleDevMethod } from './api/dev-rpc.js';
import { handleTonApiSse, handleTonApiV2Route } from './api/tonapi.js';
import { handleToncenterV2Method, handleToncenterV3Route } from './api/toncenter.js';
import { SandboxEngine } from './engine/sandbox-engine.js';
import { UpstreamAdapter } from './engine/upstream-adapter.js';
import { LocalTonConnectBridge } from './tonconnect/bridge.js';
import { ANVIL_ICON_SVG, renderWorkbenchHtml } from './ui/workbench.js';
import type { ChainEngine, TonAnvilOptions } from './types.js';

function setCors(res: ServerResponse): void {
  res.setHeader('Access-Control-Allow-Origin', '*');
  res.setHeader('Access-Control-Allow-Methods', 'GET, POST, OPTIONS');
  res.setHeader('Access-Control-Allow-Headers', 'Content-Type, Authorization, X-API-Key, X-Ton-Client-Version');
}

function sendJson(res: ServerResponse, status: number, payload: unknown): void {
  setCors(res);
  res.writeHead(status, { 'Content-Type': 'application/json; charset=utf-8' });
  res.end(
    JSON.stringify(payload, (_k, v) => (typeof v === 'bigint' ? v.toString() : v)),
  );
}

async function readBodyText(req: IncomingMessage): Promise<string> {
  const chunks: Buffer[] = [];
  for await (const chunk of req) {
    chunks.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk));
  }
  return Buffer.concat(chunks).toString('utf8');
}

function isClientError(err: unknown): boolean {
  if (err instanceof SyntaxError) return true;
  if (!(err instanceof Error)) return false;
  return /unknown address|invalid address|invalid checksum|invalid friendly|invalid length|invalid boc|cannot convert|missing |unsupported |out of range|not a valid|expired/i.test(
    err.message,
  );
}

async function readBodyJson(req: IncomingMessage): Promise<Record<string, unknown>> {
  const raw = (await readBodyText(req)).trim();
  if (!raw) return {};
  return JSON.parse(raw) as Record<string, unknown>;
}

export class TonAnvilServer {
  readonly engine: ChainEngine;
  readonly bridge: LocalTonConnectBridge;
  readonly host: string;
  private server: Server;
  private boundPort: number;
  private devSseClients = new Set<ServerResponse>();
  private unsubEngine: () => void;
  private unsubBridge: () => void;

  private constructor(engine: ChainEngine, bridge: LocalTonConnectBridge, host: string) {
    this.engine = engine;
    this.bridge = bridge;
    this.host = host;
    this.boundPort = 0;
    this.server = http.createServer((req, res) => {
      void this.handleRequest(req, res);
    });
    this.unsubEngine = this.engine.subscribe((trace) => {
      this.broadcastDevEvent({ kind: 'trace', traceId: trace.traceId });
    });
    this.unsubBridge = this.bridge.onChange(() => {
      this.broadcastDevEvent({ kind: 'bridge' });
    });
  }

  private broadcastDevEvent(payload: Record<string, unknown>): void {
    if (this.devSseClients.size === 0) return;
    const msg = `event: state\ndata: ${JSON.stringify(payload)}\n\n`;
    for (const res of this.devSseClients) {
      if (!res.writableEnded) {
        res.write(msg);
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
    for (const res of this.devSseClients) {
      if (!res.writableEnded) res.end();
    }
    this.devSseClients.clear();
    await new Promise<void>((resolve) => {
      this.server.close(() => resolve());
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
        const appUrl = query.get('url') ?? undefined;
        sendJson(res, 200, this.bridge.buildManifestJson(this.url, appUrl));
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
        const out = await this.bridge.connectFromUniversalLink({
          universalLink: body.universalLink ? String(body.universalLink) : undefined,
          dappClientId: body.dappClientId ? String(body.dappClientId) : undefined,
          request: body.request as { manifestUrl?: string; items?: Array<{ name: string; payload?: string }> } | undefined,
          walletIndex: body.walletIndex !== undefined ? Number(body.walletIndex) : undefined,
        });
        sendJson(res, 200, out);
        return;
      }

      if (method === 'GET' && pathname === '/tonconnect/open') {
        const out = await this.bridge.connectFromUniversalLink({
          universalLink: parsedUrl.toString(),
        });
        sendJson(res, 200, out);
        return;
      }

      if (method === 'POST' && pathname === '/tonconnect/injected/connect') {
        const body = await readBodyJson(req);
        const out = await this.bridge.handleInjectedConnect({
          manifestUrl: body.manifestUrl ? String(body.manifestUrl) : undefined,
          items: body.items as Array<{ name: string; payload?: string }> | undefined,
          walletIndex: body.walletIndex !== undefined ? Number(body.walletIndex) : undefined,
        });
        sendJson(res, 200, out);
        return;
      }

      if (method === 'POST' && pathname === '/tonconnect/injected/rpc') {
        const body = await readBodyJson(req);
        const out = await this.bridge.handleInjectedRpc({
          id: String(body.id ?? '1'),
          method: String(body.method ?? ''),
          params: Array.isArray(body.params) ? body.params.map(String) : [],
          walletIndex: body.walletIndex !== undefined ? Number(body.walletIndex) : undefined,
        });
        sendJson(res, 200, out);
        return;
      }

      if (method === 'GET' && pathname === '/_dev/events') {
        res.writeHead(200, {
          'Content-Type': 'text/event-stream',
          'Cache-Control': 'no-cache',
          Connection: 'keep-alive',
          'Access-Control-Allow-Origin': '*',
        });
        res.write('event: connected\ndata: {"ok":true}\n\n');
        this.devSseClients.add(res);
        const hb = setInterval(() => {
          if (!res.writableEnded) res.write('event: heartbeat\ndata: {}\n\n');
        }, 15_000);
        hb.unref();
        req.on('close', () => {
          clearInterval(hb);
          this.devSseClients.delete(res);
        });
        return;
      }

      // Dev Control JSON-RPC (/rpc) and REST (/_dev/<method>)
      if (method === 'POST' && pathname === '/rpc') {
        const body = await readBodyJson(req);
        const rpcMethod = String(body.method ?? '');
        const rpcParams = (body.params as Record<string, unknown> | undefined) ?? {};
        const result = await handleDevMethod(this.engine, this.bridge, rpcMethod, rpcParams);
        if (rpcMethod !== 'anvil_stateSummary' && rpcMethod !== 'anvil_accounts' && rpcMethod !== 'anvil_pendingRequests' && rpcMethod !== 'anvil_listContracts' && rpcMethod !== 'anvil_runGetMethod' && rpcMethod !== 'anvil_getBlockTime' && rpcMethod !== 'anvil_getNextFault') {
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
        const params: Record<string, unknown> =
          method === 'POST' ? await readBodyJson(req) : Object.fromEntries(query.entries());
        const result = await handleDevMethod(this.engine, this.bridge, devMethod, params);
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
        if (method === 'GET' && handleTonApiSse(this.engine, req, res, subpath, query)) {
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
      sendJson(res, isClientError(err) ? 400 : 500, { ok: false, error: msg });
    }
  }
}
