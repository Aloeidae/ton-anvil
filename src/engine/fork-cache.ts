import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, renameSync, unlinkSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { Cell, type AccountState, type Address } from '@ton/core';
import type { RemoteBlockchainStorageClient } from '@ton/sandbox';

let tmpFileSeq = 0;

function atomicWriteFile(file: string, content: string): void {
  const tmpFile = `${file}.${process.pid}.${++tmpFileSeq}.tmp`;
  try {
    writeFileSync(tmpFile, content, 'utf8');
    renameSync(tmpFile, file);
  } catch (err) {
    try {
      if (existsSync(tmpFile)) unlinkSync(tmpFile);
    } catch {
      // Ignore cleanup failure.
    }
    throw err;
  }
}

function parseRetryAfterMs(header: string | null): number | null {
  if (!header) return null;
  const trimmed = header.trim();
  if (/^\d+$/.test(trimmed)) {
    return Math.min(Number(trimmed) * 1000, 15_000);
  }
  const dateMs = Date.parse(trimmed);
  if (Number.isFinite(dateMs)) {
    return Math.max(0, Math.min(dateMs - Date.now(), 15_000));
  }
  return null;
}

interface CachedAccountJson {
  balance: string;
  state:
    | { type: 'uninit' }
    | { type: 'frozen'; stateHash: string }
    | { type: 'active'; code: string | null; data: string | null };
  lastTransaction?: {
    lt: string;
    hashHex: string;
  };
}

function serializeAccount(acc: Awaited<ReturnType<RemoteBlockchainStorageClient['getAccount']>>): CachedAccountJson {
  let state: CachedAccountJson['state'];
  if (acc.state.type === 'active') {
    state = {
      type: 'active',
      code: acc.state.state.code ? acc.state.state.code.toBoc().toString('base64') : null,
      data: acc.state.state.data ? acc.state.state.data.toBoc().toString('base64') : null,
    };
  } else if (acc.state.type === 'frozen') {
    state = {
      type: 'frozen',
      stateHash: acc.state.stateHash.toString(16).padStart(64, '0'),
    };
  } else {
    state = { type: 'uninit' };
  }

  return {
    balance: acc.balance.toString(),
    state,
    ...(acc.lastTransaction
      ? {
          lastTransaction: {
            lt: acc.lastTransaction.lt.toString(),
            hashHex: acc.lastTransaction.hash.toString('hex'),
          },
        }
      : {}),
  };
}

function deserializeAccount(raw: CachedAccountJson): Awaited<ReturnType<RemoteBlockchainStorageClient['getAccount']>> {
  let state: AccountState;
  if (raw.state.type === 'active') {
    state = {
      type: 'active',
      state: {
        code: raw.state.code ? Cell.fromBase64(raw.state.code) : null,
        data: raw.state.data ? Cell.fromBase64(raw.state.data) : null,
      },
    };
  } else if (raw.state.type === 'frozen') {
    state = {
      type: 'frozen',
      stateHash: BigInt(`0x${raw.state.stateHash}`),
    };
  } else {
    state = { type: 'uninit' };
  }

  return {
    balance: BigInt(raw.balance),
    state,
    ...(raw.lastTransaction
      ? {
          lastTransaction: {
            lt: BigInt(raw.lastTransaction.lt),
            hash: Buffer.from(raw.lastTransaction.hashHex, 'hex'),
          },
        }
      : {}),
  };
}

async function fetchWithRetry(url: string, headers: Record<string, string>, retries = 3): Promise<Response> {
  let attempt = 0;
  while (true) {
    const res = await fetch(url, {
      headers,
      signal: AbortSignal.timeout(15_000),
    });
    const retryable =
      res.status === 429 || res.status === 502 || res.status === 503 || res.status === 504;
    if (retryable && attempt < retries) {
      attempt += 1;
      const delayMs = parseRetryAfterMs(res.headers.get('retry-after')) ?? 1100 * attempt;
      await new Promise((resolve) => setTimeout(resolve, delayMs));
      continue;
    }
    return res;
  }
}

export function createTonCenterRemoteStorageClient(
  baseUrl: string,
  opts?: { apiKey?: string; skipAddresses?: Set<string> },
): RemoteBlockchainStorageClient {
  const cleanBase = baseUrl.replace(/\/+$/, '');
  const headers: Record<string, string> = { Accept: 'application/json' };
  if (opts?.apiKey) headers['X-API-Key'] = opts.apiKey;

  return {
    async getLastBlockSeqno(): Promise<number> {
      const res = await fetchWithRetry(`${cleanBase}/getMasterchainInfo`, headers);
      if (!res.ok) {
        throw new Error(`Toncenter getMasterchainInfo HTTP ${res.status}`);
      }
      const json = (await res.json()) as { ok: boolean; result?: { last?: { seqno?: number } }; error?: string };
      if (!json.ok || !json.result?.last?.seqno) {
        throw new Error(`Toncenter getMasterchainInfo failed: ${json.error ?? 'missing seqno'}`);
      }
      return json.result.last.seqno;
    },

    async getAccount(_seqno: number, address: Address) {
      if (opts?.skipAddresses?.has(address.toRawString())) {
        return { balance: 0n, state: { type: 'uninit' as const } };
      }
      const url = `${cleanBase}/getAddressInformation?address=${encodeURIComponent(address.toRawString())}`;
      const res = await fetchWithRetry(url, headers);
      if (!res.ok) {
        throw new Error(`Toncenter getAddressInformation HTTP ${res.status}`);
      }
      const json = (await res.json()) as {
        ok: boolean;
        error?: string;
        result?: {
          balance?: string | number;
          state?: string;
          code?: string;
          data?: string;
          frozen_hash?: string;
          last_transaction_id?: { lt?: string; hash?: string };
        };
      };
      if (!json.ok || !json.result) {
        throw new Error(`Toncenter getAddressInformation failed: ${json.error ?? 'unknown error'}`);
      }
      const info = json.result;
      let state: AccountState = { type: 'uninit' };
      if (info.state === 'active') {
        state = {
          type: 'active',
          state: {
            code: info.code ? Cell.fromBase64(info.code) : null,
            data: info.data ? Cell.fromBase64(info.data) : null,
          },
        };
      } else if (info.state === 'frozen' && info.frozen_hash) {
        const frozenBuf = Buffer.from(info.frozen_hash, 'base64');
        if (frozenBuf.length === 32) {
          state = {
            type: 'frozen',
            stateHash: BigInt(`0x${frozenBuf.toString('hex')}`),
          };
        }
      }
      const lt = info.last_transaction_id?.lt ? BigInt(info.last_transaction_id.lt) : 0n;
      const hash = info.last_transaction_id?.hash
        ? Buffer.from(info.last_transaction_id.hash, 'base64')
        : null;
      return {
        balance: BigInt(String(info.balance ?? '0')),
        state,
        ...(lt > 0n && hash && hash.length === 32 ? { lastTransaction: { lt, hash } } : {}),
      };
    },
  };
}

export function createCachedRemoteStorageClient(
  inner: RemoteBlockchainStorageClient,
  cacheDir: string,
  skipAddresses?: Set<string>,
  endpointKey?: string,
): RemoteBlockchainStorageClient {
  const effectiveDir = endpointKey
    ? join(cacheDir, createHash('sha256').update(endpointKey).digest('hex').slice(0, 16))
    : cacheDir;
  mkdirSync(effectiveDir, { recursive: true });
  const seqnoFile = join(effectiveDir, 'last-seqno.json');
  type RemoteAccount = Awaited<ReturnType<RemoteBlockchainStorageClient['getAccount']>>;
  const inFlight = new Map<string, Promise<RemoteAccount>>();

  return {
    async getLastBlockSeqno(): Promise<number> {
      try {
        const seqno = await inner.getLastBlockSeqno();
        atomicWriteFile(seqnoFile, JSON.stringify({ seqno }));
        return seqno;
      } catch (err) {
        if (existsSync(seqnoFile)) {
          try {
            const cached = JSON.parse(readFileSync(seqnoFile, 'utf8')) as { seqno?: unknown };
            if (typeof cached.seqno === 'number' && Number.isFinite(cached.seqno)) {
              return cached.seqno;
            }
          } catch {
            // Treat corrupt seqno cache as miss.
          }
        }
        throw err;
      }
    },

    async getAccount(seqno: number, address: Address) {
      const rawAddr = address.toRawString();
      if (skipAddresses?.has(rawAddr)) {
        return { balance: 0n, state: { type: 'uninit' as const } };
      }
      const safeAddr = rawAddr.replace(':', '_');
      const blockDir = join(effectiveDir, String(seqno));
      const file = join(blockDir, `${safeAddr}.json`);

      if (existsSync(file)) {
        try {
          const raw = JSON.parse(readFileSync(file, 'utf8')) as CachedAccountJson;
          return deserializeAccount(raw);
        } catch {
          // Treat corrupt account cache as miss.
        }
      }

      const key = `${seqno}:${rawAddr}`;
      const existing = inFlight.get(key);
      if (existing) {
        return existing;
      }

      const pending = (async () => {
        const fetched = await inner.getAccount(seqno, address);
        mkdirSync(blockDir, { recursive: true });
        atomicWriteFile(file, JSON.stringify(serializeAccount(fetched), null, 2));
        return fetched;
      })();
      inFlight.set(key, pending);
      try {
        return await pending;
      } finally {
        inFlight.delete(key);
      }
    },
  };
}
