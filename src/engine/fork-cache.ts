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

// Persists forked account states by (seqno, address) so repeated CI runs avoid TonClient4 rate limits.
export function createCachedRemoteStorageClient(
  inner: RemoteBlockchainStorageClient,
  cacheDir: string,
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
