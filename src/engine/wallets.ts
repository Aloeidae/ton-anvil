import { createHash, createHmac } from 'node:crypto';
import {
  Address,
  beginCell,
  Cell,
  external,
  internal,
  SendMode,
  storeMessage,
  storeStateInit,
} from '@ton/core';
import {
  mnemonicToPrivateKey,
  mnemonicValidate,
  mnemonicWordList,
  sign,
} from '@ton/crypto';
import { WalletContractV4, WalletContractV5R1 } from '@ton/ton';
import type { OutgoingWalletMessage, SeededWallet, WalletVersion } from '../types.js';

// Well-known deterministic dev seed (analogous to Anvil's default test mnemonic).
export const DEFAULT_DEV_MNEMONIC =
  'abandon ability able about above absent absorb abstract absurd abuse access accident account accuse achieve acid acoustic acquire across act action actor actress actual';

export const DEFAULT_WALLET_V4_ID = 698983191;

const derivedKeyCache = new Map<string, { words: string[]; publicKeyHex: string; secretKeyHex: string }>();

async function deriveValidSubMnemonic(seed: Buffer, index: number): Promise<string[]> {
  const list = mnemonicWordList;
  for (let nonce = 0; ; nonce++) {
    const h = createHmac('sha512', seed)
      .update(`ton-anvil-wallet-${index}-${nonce}`)
      .digest();
    const words: string[] = [];
    for (let i = 0; i < 24; i++) {
      const offset = (i * 2) % (h.length - 2);
      const val = ((h[offset] << 8) | h[offset + 1]) % list.length;
      words.push(list[val]);
    }
    if (await mnemonicValidate(words)) {
      return words;
    }
  }
}

export async function deriveWalletAtIndex(opts: {
  index: number;
  version: WalletVersion;
  globalId: number;
  mnemonic?: string;
}): Promise<SeededWallet> {
  const baseWords = (opts.mnemonic ?? DEFAULT_DEV_MNEMONIC)
    .trim()
    .split(/\s+/)
    .filter(Boolean);
  const cacheKey = `${baseWords.join(' ')}\0${opts.index}`;
  const cached = derivedKeyCache.get(cacheKey);

  let kp: { publicKey: Buffer; secretKey: Buffer };
  let words: string[];

  if (cached) {
    words = [...cached.words];
    kp = {
      publicKey: Buffer.from(cached.publicKeyHex, 'hex'),
      secretKey: Buffer.from(cached.secretKeyHex, 'hex'),
    };
  } else {
    const rootKey = await mnemonicToPrivateKey(baseWords);
    const rootSeed = Buffer.from(rootKey.secretKey.subarray(0, 32));
    try {
      if (opts.index === 0) {
        kp = rootKey;
        words = baseWords;
      } else {
        const childSeed = createHmac('sha256', rootSeed)
          .update(`m/44'/607'/${opts.index}'`)
          .digest();
        try {
          words = await deriveValidSubMnemonic(childSeed, opts.index);
          kp = await mnemonicToPrivateKey(words);
        } finally {
          childSeed.fill(0);
        }
      }
    } finally {
      rootSeed.fill(0);
    }
    derivedKeyCache.set(cacheKey, {
      words: [...words],
      publicKeyHex: kp.publicKey.toString('hex'),
      secretKeyHex: kp.secretKey.toString('hex'),
    });
  }

  let address: Address;
  let init: { code: Cell; data: Cell };
  let walletId: number;

  if (opts.version === 'v5r1') {
    const wallet = WalletContractV5R1.create({
      publicKey: kp.publicKey,
      walletId: {
        networkGlobalId: opts.globalId,
        context: {
          workchain: 0,
          walletVersion: 'v5r1',
          subwalletNumber: 0,
        },
      },
    });
    address = wallet.address;
    init = wallet.init;
    walletId = opts.globalId;
  } else {
    walletId = DEFAULT_WALLET_V4_ID;
    const wallet = WalletContractV4.create({
      workchain: 0,
      publicKey: kp.publicKey,
      walletId,
    });
    address = wallet.address;
    init = wallet.init;
  }

  const stateInitCell = beginCell().store(storeStateInit(init)).endCell();
  return {
    index: opts.index,
    version: opts.version,
    mnemonic: words,
    publicKeyHex: kp.publicKey.toString('hex'),
    secretKeyHex: kp.secretKey.toString('hex'),
    address,
    rawAddress: address.toRawString(),
    friendlyAddress: address.toString({ testOnly: opts.globalId === -3, bounceable: false }),
    walletId,
    stateInitBoc: stateInitCell.toBoc().toString('base64'),
  };
}

export async function deriveSeededWallets(opts: {
  count: number;
  version: WalletVersion;
  globalId: number;
  mnemonic?: string;
}): Promise<SeededWallet[]> {
  const wallets: SeededWallet[] = [];
  for (let i = 0; i < opts.count; i++) {
    wallets.push(
      await deriveWalletAtIndex({
        index: i,
        version: opts.version,
        globalId: opts.globalId,
        mnemonic: opts.mnemonic,
      }),
    );
  }
  return wallets;
}

export function createWalletContract(wallet: SeededWallet, globalId: number): WalletContractV4 | WalletContractV5R1 {
  const publicKey = Buffer.from(wallet.publicKeyHex, 'hex');
  if (wallet.version === 'v5r1') {
    return WalletContractV5R1.create({
      publicKey,
      walletId: {
        networkGlobalId: globalId,
        context: {
          workchain: 0,
          walletVersion: 'v5r1',
          subwalletNumber: 0,
        },
      },
    });
  }
  return WalletContractV4.create({
    workchain: 0,
    publicKey,
    walletId: wallet.walletId,
  });
}

export function buildSignedExternalTransfer(params: {
  wallet: SeededWallet;
  globalId: number;
  seqno: number;
  messages: OutgoingWalletMessage[];
  includeInit?: boolean;
  timeout?: number;
}): Cell {
  const secretKey = Buffer.from(params.wallet.secretKeyHex, 'hex');
  const contract = createWalletContract(params.wallet, params.globalId);
  const relaxed = params.messages.map((m) =>
    internal({
      to: m.to,
      value: m.value,
      bounce: m.bounce ?? false,
      body: m.body,
      init: m.stateInit,
    }),
  );

  const transferBody =
    contract instanceof WalletContractV5R1
      ? contract.createTransfer({
          seqno: params.seqno,
          secretKey,
          sendMode: SendMode.PAY_GAS_SEPARATELY | SendMode.IGNORE_ERRORS,
          messages: relaxed,
          timeout: params.timeout,
        })
      : contract.createTransfer({
          seqno: params.seqno,
          secretKey,
          sendMode: SendMode.PAY_GAS_SEPARATELY | SendMode.IGNORE_ERRORS,
          messages: relaxed,
          timeout: params.timeout,
        });

  secretKey.fill(0);

  const extMsg = external({
    to: contract.address,
    init: params.includeInit ? contract.init : undefined,
    body: transferBody,
  });

  return beginCell().store(storeMessage(extMsg)).endCell();
}

// TonConnect v2 ton_proof signing per spec:
// message = utf8("ton-proof-item-v2/") || workchain(be32) || hash(32) || domainLen(le32) || domain || timestamp(le64) || payload
// sig = ed25519_sign(sha256(0xffff || utf8("ton-connect") || sha256(message)))
export function createTonProof(params: {
  wallet: SeededWallet;
  domain: string;
  payload: string;
  timestamp: number;
}): {
  timestamp: number;
  domain: { lengthBytes: number; value: string };
  payload: string;
  signature: string;
} {
  if (!Number.isFinite(params.timestamp) || params.timestamp < 0) {
    throw new RangeError(`Invalid ton_proof timestamp: ${params.timestamp}`);
  }
  const timestamp = Math.floor(params.timestamp);

  const domainBuf = Buffer.from(params.domain, 'utf8');
  const domainLenBuf = Buffer.alloc(4);
  domainLenBuf.writeUInt32LE(domainBuf.length, 0);

  const wcBuf = Buffer.alloc(4);
  wcBuf.writeInt32BE(params.wallet.address.workChain, 0);

  const tsBuf = Buffer.alloc(8);
  tsBuf.writeBigUInt64LE(BigInt(timestamp), 0);

  const payloadBuf = Buffer.from(params.payload, 'utf8');
  const msg = Buffer.concat([
    Buffer.from('ton-proof-item-v2/', 'utf8'),
    wcBuf,
    params.wallet.address.hash,
    domainLenBuf,
    domainBuf,
    tsBuf,
    payloadBuf,
  ]);
  const msgHash = createHash('sha256').update(msg).digest();

  const fullMsg = Buffer.concat([
    Buffer.from([0xff, 0xff]),
    Buffer.from('ton-connect', 'utf8'),
    msgHash,
  ]);
  const fullHash = createHash('sha256').update(fullMsg).digest();

  const secretKey = Buffer.from(params.wallet.secretKeyHex, 'hex');
  const signature = sign(fullHash, secretKey);
  secretKey.fill(0);

  return {
    timestamp,
    domain: {
      lengthBytes: domainBuf.length,
      value: params.domain,
    },
    payload: params.payload,
    signature: signature.toString('base64'),
  };
}
