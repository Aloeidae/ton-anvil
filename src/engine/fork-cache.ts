import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { Cell, type AccountState, type Address } from '@ton/core';
import type { RemoteBlockchainStorageClient } from '@ton/sandbox';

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
    const res = await fetch(url, { headers });
    if ((res.status === 429 || res.status === 503) && attempt < retries) {
      attempt += 1;
      await new Promise((resolve) => setTimeout(resolve, 1100 * attempt));
      continue;
    }
    return res;
  }
}

// Persists forked account states by (seqno, address) so repeated CI runs avoid upstream rate limits.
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
        state = {
          type: 'frozen',
          stateHash: BigInt(`0x${Buffer.from(info.frozen_hash, 'base64').toString('hex')}`),
        };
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
): RemoteBlockchainStorageClient {
  mkdirSync(cacheDir, { recursive: true });
  const seqnoFile = join(cacheDir, 'last-seqno.json');

  return {
    async getLastBlockSeqno(): Promise<number> {
      try {
        const seqno = await inner.getLastBlockSeqno();
        writeFileSync(seqnoFile, JSON.stringify({ seqno }), 'utf8');
        return seqno;
      } catch (err) {
        if (existsSync(seqnoFile)) {
          const cached = JSON.parse(readFileSync(seqnoFile, 'utf8')) as { seqno: number };
          return cached.seqno;
        }
        throw err;
      }
    },

    async getAccount(seqno: number, address: Address) {
      if (skipAddresses?.has(address.toRawString())) {
        return { balance: 0n, state: { type: 'uninit' as const } };
      }
      const safeAddr = address.toRawString().replace(':', '_');
      const blockDir = join(cacheDir, String(seqno));
      const file = join(blockDir, `${safeAddr}.json`);

      if (existsSync(file)) {
        const raw = JSON.parse(readFileSync(file, 'utf8')) as CachedAccountJson;
        return deserializeAccount(raw);
      }

      const fetched = await inner.getAccount(seqno, address);
      mkdirSync(blockDir, { recursive: true });
      writeFileSync(file, JSON.stringify(serializeAccount(fetched), null, 2), 'utf8');
      return fetched;
    },
  };
}
