import { Address, beginCell, Cell, external, storeMessage, type TupleItem } from '@ton/core';
import { formatTvmHex, parseTvmInt } from '../engine/tvm-int.js';
import type {
  AccountSnapshot,
  ChainEngine,
  IndexedMessage,
  IndexedTransaction,
} from '../types.js';

function makeBlockIdExt(seqno: number) {
  return {
    '@type': 'ton.blockIdExt',
    workchain: -1,
    shard: '-9223372036854775808',
    seqno,
    root_hash: Buffer.alloc(32, seqno & 0xff).toString('base64'),
    file_hash: Buffer.alloc(32, (seqno + 1) & 0xff).toString('base64'),
  };
}

function mapStateV2(status: AccountSnapshot['status']): 'active' | 'uninitialized' | 'frozen' {
  if (status === 'active') return 'active';
  if (status === 'frozen') return 'frozen';
  return 'uninitialized';
}

function formatToncenterTupleEntry(item: TupleItem): unknown {
  switch (item.type) {
    case 'int':
      return {
        '@type': 'tvm.stackEntryNumber',
        number: { '@type': 'tvm.numberDecimal', number: item.value.toString() },
      };
    case 'cell':
    case 'builder':
      return {
        '@type': 'tvm.stackEntryCell',
        cell: { '@type': 'tvm.cell', bytes: item.cell.toBoc().toString('base64') },
      };
    case 'slice':
      return {
        '@type': 'tvm.stackEntrySlice',
        slice: { '@type': 'tvm.slice', bytes: item.cell.toBoc().toString('base64') },
      };
    case 'tuple':
      return {
        '@type': 'tvm.stackEntryTuple',
        tuple: { '@type': 'tvm.tuple', elements: item.items.map(formatToncenterTupleEntry) },
      };
    default:
      return {
        '@type': 'tvm.stackEntryList',
        list: { '@type': 'tvm.list', elements: [] },
      };
  }
}

function formatToncenterStack(stack: TupleItem[]): unknown[] {
  return stack.map((item) => {
    switch (item.type) {
      case 'int':
        return ['num', formatTvmHex(item.value)];
      case 'nan':
        return ['nan', 'NaN'];
      case 'null':
        return ['null', null];
      case 'cell':
        return [
          'cell',
          {
            bytes: item.cell.toBoc().toString('base64'),
            object: { data: { b64: item.cell.toBoc().toString('base64'), len: item.cell.bits.length }, refs: [] },
          },
        ];
      case 'slice':
        return [
          'slice',
          {
            bytes: item.cell.toBoc().toString('base64'),
            object: { data: { b64: item.cell.toBoc().toString('base64'), len: item.cell.bits.length }, refs: [] },
          },
        ];
      case 'builder':
        return [
          'builder',
          {
            bytes: item.cell.toBoc().toString('base64'),
            object: { data: { b64: item.cell.toBoc().toString('base64'), len: item.cell.bits.length }, refs: [] },
          },
        ];
      case 'tuple':
        return ['tuple', { '@type': 'tvm.tuple', elements: item.items.map(formatToncenterTupleEntry) }];
      default:
        return ['null', null];
    }
  });
}

function formatToncenterV3Stack(stack: TupleItem[]): unknown[] {
  return stack.map((item) => {
    switch (item.type) {
      case 'int':
        return { type: 'num', value: formatTvmHex(item.value) };
      case 'nan':
        return { type: 'nan', value: 'NaN' };
      case 'null':
        return { type: 'null', value: null };
      case 'cell':
        return { type: 'cell', value: item.cell.toBoc().toString('base64') };
      case 'slice':
        return { type: 'slice', value: item.cell.toBoc().toString('base64') };
      case 'builder':
        return { type: 'builder', value: item.cell.toBoc().toString('base64') };
      case 'tuple':
        return { type: 'tuple', value: formatToncenterV3Stack(item.items) };
      default:
        return { type: 'null', value: null };
    }
  });
}

export function parseToncenterStack(raw: unknown): TupleItem[] {
  let list: unknown = raw;
  if (typeof list === 'string') {
    const trimmed = list.trim();
    if (!trimmed) return [];
    list = JSON.parse(trimmed);
  }
  if (!Array.isArray(list)) return [];
  const items: TupleItem[] = [];
  for (const entry of list) {
    let kind: string;
    let val: unknown;
    if (Array.isArray(entry) && entry.length >= 1) {
      kind = String(entry[0]);
      val = entry[1];
    } else if (typeof entry === 'object' && entry !== null && 'type' in entry) {
      const obj = entry as { type?: unknown; value?: unknown };
      kind = String(obj.type ?? '');
      val = obj.value;
    } else {
      continue;
    }
    if (kind === 'num' || kind === 'int') {
      items.push({ type: 'int', value: parseTvmInt(String(val)) });
    } else if (kind === 'tvm.Cell' || kind === 'cell') {
      const b64 = typeof val === 'string' ? val : String((val as { bytes?: string })?.bytes ?? '');
      items.push({ type: 'cell', cell: Cell.fromBase64(b64) });
    } else if (kind === 'tvm.Slice' || kind === 'slice') {
      const b64 = typeof val === 'string' ? val : String((val as { bytes?: string })?.bytes ?? '');
      items.push({ type: 'slice', cell: Cell.fromBase64(b64) });
    } else if (kind === 'tvm.Builder' || kind === 'builder') {
      const b64 = typeof val === 'string' ? val : String((val as { bytes?: string })?.bytes ?? '');
      items.push({ type: 'builder', cell: Cell.fromBase64(b64) });
    } else if (kind === 'nan') {
      items.push({ type: 'nan' });
    } else if (kind === 'null') {
      items.push({ type: 'null' });
    }
  }
  return items;
}

function formatMessageV2(msg: IndexedMessage, testOnly: boolean) {
  const src = msg.source ? Address.parse(msg.source).toString({ testOnly }) : '';
  const dst = msg.destination ? Address.parse(msg.destination).toString({ testOnly }) : '';
  const bodyHash = Buffer.from(msg.hash, 'hex').toString('base64');
  const msgData =
    msg.comment !== null
      ? { '@type': 'msg.dataText', text: Buffer.from(msg.comment, 'utf8').toString('base64') }
      : { '@type': 'msg.dataRaw', body: msg.bodyBoc };

  return {
    source: src,
    destination: dst,
    value: msg.value.toString(),
    fwd_fee: msg.fwdFee.toString(),
    ihr_fee: msg.ihrFee.toString(),
    created_lt: msg.createdLt.toString(),
    body_hash: bodyHash,
    msg_data: msgData,
    message: msg.comment ?? '',
  };
}

function formatTransactionV2(tx: IndexedTransaction, testOnly: boolean) {
  const otherFee = tx.totalFees > tx.storageFee ? tx.totalFees - tx.storageFee : 0n;
  return {
    '@type': 'raw.transaction',
    utime: tx.utime,
    data: tx.rawBoc,
    transaction_id: {
      '@type': 'internal.transactionId',
      lt: tx.lt.toString(),
      hash: tx.hashBase64,
    },
    fee: tx.totalFees.toString(),
    storage_fee: tx.storageFee.toString(),
    other_fee: otherFee.toString(),
    in_msg: tx.inMsg ? formatMessageV2(tx.inMsg, testOnly) : undefined,
    out_msgs: tx.outMsgs.map((m) => formatMessageV2(m, testOnly)),
  };
}

export async function handleToncenterV2Method(
  engine: ChainEngine,
  method: string,
  params: Record<string, unknown>,
): Promise<unknown> {
  const testOnly = engine.globalId === -3;

  switch (method) {
    case 'getAddressInformation':
    case 'getExtendedAddressInformation': {
      const addr = Address.parse(String(params.address ?? ''));
      const acc = await engine.getAccount(addr);
      const lastHashB64 = Buffer.from(acc.lastTxHash, 'hex').toString('base64');
      return {
        '@type': 'raw.fullAccountState',
        balance: acc.balance.toString(),
        code: acc.codeBoc ?? '',
        data: acc.dataBoc ?? '',
        last_transaction_id: {
          '@type': 'internal.transactionId',
          lt: acc.lastTxLt.toString(),
          hash: lastHashB64,
        },
        block_id: makeBlockIdExt(engine.getSeqno()),
        frozen_hash: '',
        sync_utime: engine.getNow(),
        state: mapStateV2(acc.status),
      };
    }

    case 'getAddressBalance': {
      const addr = Address.parse(String(params.address ?? ''));
      const acc = await engine.getAccount(addr);
      return acc.balance.toString();
    }

    case 'getAddressState': {
      const addr = Address.parse(String(params.address ?? ''));
      const acc = await engine.getAccount(addr);
      return mapStateV2(acc.status);
    }

    case 'getWalletInformation': {
      const addr = Address.parse(String(params.address ?? ''));
      const acc = await engine.getAccount(addr);
      let seqno = 0;
      const seqRes = await engine.runGetMethod(addr, 'seqno');
      if (seqRes.success && seqRes.stack[0]?.type === 'int') {
        seqno = Number(seqRes.stack[0].value);
      }
      return {
        wallet: acc.isWallet,
        balance: acc.balance.toString(),
        account_state: mapStateV2(acc.status),
        wallet_type: acc.interfaces[0] ?? 'wallet_v4r2',
        seqno,
        last_transaction_id: {
          '@type': 'internal.transactionId',
          lt: acc.lastTxLt.toString(),
          hash: Buffer.from(acc.lastTxHash, 'hex').toString('base64'),
        },
      };
    }

    case 'runGetMethod': {
      const addr = Address.parse(String(params.address ?? ''));
      const fn = String(params.method ?? '');
      const stack = parseToncenterStack(params.stack);
      const res = await engine.runGetMethod(addr, fn, stack);
      return {
        '@type': 'smc.runResult',
        gas_used: res.gasUsed,
        exit_code: res.exitCode,
        stack: formatToncenterStack(res.stack),
      };
    }

    case 'sendBoc': {
      const bocB64 = String(params.boc ?? '');
      await engine.sendExternalMessage(Buffer.from(bocB64, 'base64'));
      return { '@type': 'ok' };
    }

    case 'sendBocReturnHash': {
      const bocB64 = String(params.boc ?? '');
      const out = await engine.sendExternalMessage(Buffer.from(bocB64, 'base64'));
      return {
        '@type': 'raw.extMessageInfo',
        hash: out.hashBase64,
        hash_norm: out.hashBase64,
      };
    }

    case 'getTransactions': {
      const addr = Address.parse(String(params.address ?? ''));
      const limit = Number(params.limit ?? 10);
      const ltParam = params.lt !== undefined && params.lt !== '' ? BigInt(String(params.lt)) : undefined;
      const toLtParam = params.to_lt !== undefined && params.to_lt !== '' ? BigInt(String(params.to_lt)) : undefined;
      const hashParam = params.hash ? String(params.hash).trim() : undefined;
      let txs = engine.getTransactions({ address: addr.toRawString(), limit: Math.max(limit * 4, 200) });
      if (hashParam) {
        const hashLower = hashParam.toLowerCase();
        const hashFromB64 = /^[0-9a-fA-F]{64}$/.test(hashParam)
          ? hashLower
          : Buffer.from(hashParam, 'base64').toString('hex');
        const idx = txs.findIndex(
          (t) =>
            (t.hash === hashLower || t.hash === hashFromB64 || t.hashBase64 === hashParam) &&
            (ltParam === undefined || t.lt === ltParam),
        );
        if (idx >= 0) {
          txs = txs.slice(idx);
        } else if (ltParam !== undefined) {
          txs = txs.filter((t) => t.lt <= ltParam);
        } else {
          txs = [];
        }
      } else if (ltParam !== undefined) {
        txs = txs.filter((t) => t.lt <= ltParam);
      }
      if (toLtParam !== undefined) {
        txs = txs.filter((t) => t.lt > toLtParam);
      }
      return txs.slice(0, limit).map((t) => formatTransactionV2(t, testOnly));
    }

    case 'estimateFee': {
      const bodyB64 = String(params.body ?? '');
      const initCodeB64 = String(params.init_code ?? '');
      const initDataB64 = String(params.init_data ?? '');
      const addrStr = String(params.address ?? '').trim();
      const ignoreChksig =
        params.ignore_chksig === undefined
          ? true
          : params.ignore_chksig === true ||
            params.ignore_chksig === 'true' ||
            params.ignore_chksig === '1';
      let inFwdFee = 2_400_000;
      let storageFee = 1_200_000;
      let gasFee = 7_200_000;
      let fwdFee = 1_200_000;
      let destinationFees: Array<{
        '@type': 'fees';
        in_fwd_fee: number;
        storage_fee: number;
        gas_fee: number;
        fwd_fee: number;
      }> = [];
      if (bodyB64) {
        const mapTxFees = (tx: IndexedTransaction) => {
          const txStorage = Number(tx.storageFee);
          const txGas = Number(tx.computeFee);
          const txInFwd = Number(tx.inMsg?.importFee ?? 0n);
          let txFwd = Number(tx.actionFee);
          const sum = txInFwd + txStorage + txGas + txFwd;
          if (sum < Number(tx.totalFees)) {
            txFwd += Number(tx.totalFees) - sum;
          }
          return {
            '@type': 'fees' as const,
            in_fwd_fee: txInFwd,
            storage_fee: txStorage,
            gas_fee: txGas,
            fwd_fee: txFwd,
          };
        };
        try {
          let emuBoc: Buffer;
          if (addrStr) {
            const to = Address.parse(addrStr);
            const bodyCell = Cell.fromBase64(bodyB64);
            const code = initCodeB64 ? Cell.fromBase64(initCodeB64) : undefined;
            const data = initDataB64 ? Cell.fromBase64(initDataB64) : undefined;
            const extMsg = external({
              to,
              init: code || data ? { code, data } : undefined,
              body: bodyCell,
            });
            emuBoc = beginCell().store(storeMessage(extMsg)).endCell().toBoc();
          } else {
            emuBoc = Buffer.from(bodyB64, 'base64');
          }
          const emu = await engine.emulateExternalMessage(emuBoc);
          const rootTx = emu.trace.transactions[0];
          if (!ignoreChksig && (!emu.success || (rootTx && !rootTx.success))) {
            throw new Error(
              `Emulation failed with exit code ${rootTx?.computeExitCode ?? -1}`,
            );
          }
          if (rootTx && rootTx.totalFees > 0n) {
            const rootFees = mapTxFees(rootTx);
            inFwdFee = rootFees.in_fwd_fee;
            storageFee = rootFees.storage_fee;
            gasFee = rootFees.gas_fee;
            fwdFee = rootFees.fwd_fee;
          }
          destinationFees = emu.trace.transactions.slice(1).map(mapTxFees);
        } catch (err) {
          if (!ignoreChksig) {
            throw err;
          }
        }
      }
      return {
        '@type': 'query.fees',
        source_fees: {
          '@type': 'fees',
          in_fwd_fee: inFwdFee,
          storage_fee: storageFee,
          gas_fee: gasFee,
          fwd_fee: fwdFee,
        },
        destination_fees: destinationFees,
      };
    }

    case 'getMasterchainInfo': {
      const seqno = engine.getSeqno();
      return {
        '@type': 'blocks.masterchainInfo',
        last: makeBlockIdExt(seqno),
        state_root_hash: Buffer.alloc(32, seqno & 0xff).toString('base64'),
        init: makeBlockIdExt(1),
      };
    }

    case 'shards': {
      const seqno = Number(params.seqno ?? engine.getSeqno());
      return {
        '@type': 'blocks.shards',
        shards: [
          {
            ...makeBlockIdExt(seqno),
            workchain: 0,
          },
        ],
      };
    }

    case 'getBlockTransactions': {
      const seqno = Number(params.seqno ?? engine.getSeqno());
      const txs = engine.getTransactions({ limit: 100 }).filter((t) => t.blockSeqno === seqno);
      return {
        '@type': 'blocks.transactions',
        id: makeBlockIdExt(seqno),
        req_count: txs.length,
        incomplete: false,
        transactions: txs.map((t) => ({
          '@type': 'blocks.shortTxId',
          mode: 7,
          account: t.account,
          lt: t.lt.toString(),
          hash: t.hashBase64,
        })),
      };
    }

    case 'detectAddress': {
      const addr = Address.parse(String(params.address ?? ''));
      return {
        raw_form: addr.toRawString(),
        bounceable: {
          b64: addr.toString({ bounceable: true, urlSafe: false }),
          b64url: addr.toString({ bounceable: true, urlSafe: true }),
        },
        non_bounceable: {
          b64: addr.toString({ bounceable: false, urlSafe: false }),
          b64url: addr.toString({ bounceable: false, urlSafe: true }),
        },
        given_type: 'friendly',
        test_only: testOnly,
      };
    }

    case 'packAddress': {
      const addr = Address.parse(String(params.address ?? ''));
      return addr.toString({ testOnly, bounceable: true });
    }

    case 'unpackAddress': {
      const addr = Address.parse(String(params.address ?? ''));
      return addr.toRawString();
    }

    case 'tryLocateResultTx': {
      const dest = Address.parse(String(params.destination ?? '')).toRawString();
      const source = params.source ? Address.parse(String(params.source)).toRawString() : null;
      const createdLt = BigInt(String(params.created_lt ?? '0'));
      const txs = engine.getTransactions({ address: dest, limit: 200 });
      const found =
        txs.find(
          (t) =>
            t.inMsg?.createdLt === createdLt &&
            (!source || t.inMsg.source === source),
        ) ?? txs.find((t) => t.inMsg?.createdLt === createdLt);
      if (!found) {
        throw new Error('Transaction not found');
      }
      return formatTransactionV2(found, testOnly);
    }

    case 'tryLocateSourceTx': {
      const source = Address.parse(String(params.source ?? '')).toRawString();
      const dest = params.destination ? Address.parse(String(params.destination)).toRawString() : null;
      const createdLt = BigInt(String(params.created_lt ?? '0'));
      const txs = engine.getTransactions({ address: source, limit: 200 });
      const found =
        txs.find((t) =>
          t.outMsgs.some((m) => m.createdLt === createdLt && (!dest || m.destination === dest)),
        ) ?? txs.find((t) => t.outMsgs.some((m) => m.createdLt === createdLt));
      if (!found) {
        throw new Error('Transaction not found');
      }
      return formatTransactionV2(found, testOnly);
    }

    default:
      throw new Error(`Unsupported Toncenter v2 method: ${method}`);
  }
}

function clampV3Limit(raw: string | null, defaultVal: number, maxVal = 256): number {
  if (raw === null || raw.trim() === '') return defaultVal;
  const n = Number(raw);
  if (!Number.isFinite(n) || n < 1) return defaultVal;
  return Math.min(Math.floor(n), maxVal);
}

function parseV3Offset(raw: string | null): number {
  if (raw === null || raw.trim() === '') return 0;
  const n = Number(raw);
  return Number.isFinite(n) && n > 0 ? Math.floor(n) : 0;
}

function parseOptionalBigInt(raw: string | null): bigint | undefined {
  if (raw === null || raw.trim() === '') return undefined;
  return BigInt(raw.trim());
}

function parseAddressList(query: URLSearchParams, paramName: string): string[] {
  return query
    .getAll(paramName)
    .flatMap((v) => v.split(','))
    .map((v) => v.trim())
    .filter(Boolean)
    .map((v) => Address.parse(v).toRawString());
}

function matchesTxHash(tx: IndexedTransaction, queryHash: string): boolean {
  const q = queryHash.trim();
  const qLower = q.toLowerCase();
  if (tx.hash === qLower || tx.hashBase64 === q) return true;
  if (!/^[0-9a-fA-F]{64}$/.test(q)) {
    try {
      const hex = Buffer.from(q, 'base64').toString('hex');
      if (tx.hash === hex) return true;
    } catch {
      return false;
    }
  }
  return false;
}

export async function handleToncenterV3Route(
  engine: ChainEngine,
  method: string,
  subpath: string,
  query: URLSearchParams,
  body: Record<string, unknown>,
): Promise<{ status: number; payload: unknown }> {
  if (method === 'GET' && subpath === 'masterchainInfo') {
    const seqno = engine.getSeqno();
    return {
      status: 200,
      payload: {
        last: makeBlockIdExt(seqno),
        first: makeBlockIdExt(1),
      },
    };
  }

  if (method === 'GET' && (subpath === 'accountStates' || subpath === 'walletStates')) {
    const addresses = query.getAll('address').flatMap((v) => v.split(',')).filter(Boolean);
    const isWalletRoute = subpath === 'walletStates';
    const results = await Promise.all(
      addresses.map(async (raw) => {
        const parsedAddr = Address.parse(raw);
        const acc = await engine.getAccount(parsedAddr);
        const base = {
          address: acc.address,
          account_state_hash: Buffer.from(acc.lastTxHash, 'hex').toString('base64'),
          balance: acc.balance.toString(),
          status: acc.status === 'nonexist' ? 'uninit' : acc.status,
          code_boc: acc.codeBoc,
          data_boc: acc.dataBoc,
          last_transaction_lt: acc.lastTxLt.toString(),
          last_transaction_hash: Buffer.from(acc.lastTxHash, 'hex').toString('base64'),
        };
        if (!isWalletRoute) return base;
        let seqno: number | null = null;
        if (acc.isWallet) {
          seqno = 0;
          try {
            const seqRes = await engine.runGetMethod(parsedAddr, 'seqno');
            if (seqRes.success && seqRes.stack[0]?.type === 'int') {
              seqno = Number(seqRes.stack[0].value);
            }
          } catch {
            seqno = 0;
          }
        }
        return {
          ...base,
          is_wallet: acc.isWallet,
          wallet_type: acc.isWallet ? (acc.interfaces[0] ?? 'wallet_v4r2') : null,
          seqno,
        };
      }),
    );
    return {
      status: 200,
      payload: isWalletRoute ? { wallets: results } : { accounts: results },
    };
  }

  if (method === 'GET' && subpath === 'transactions') {
    const addrParam = query.get('account');
    const addr = addrParam ? Address.parse(addrParam).toRawString() : undefined;
    const hashParam = query.get('hash')?.trim() || undefined;
    const startLt = parseOptionalBigInt(query.get('start_lt'));
    const endLt = parseOptionalBigInt(query.get('end_lt'));
    const offset = parseV3Offset(query.get('offset'));
    const limit = clampV3Limit(query.get('limit'), 20);
    let txs = engine.getTransactions({ address: addr, limit: 2000 });
    if (hashParam) {
      txs = txs.filter((t) => matchesTxHash(t, hashParam));
    }
    if (startLt !== undefined) {
      txs = txs.filter((t) => t.lt >= startLt);
    }
    if (endLt !== undefined) {
      txs = txs.filter((t) => t.lt <= endLt);
    }
    txs = txs.slice(offset, offset + limit);
    return {
      status: 200,
      payload: {
        transactions: txs.map((t) => ({
          account: t.account,
          hash: t.hashBase64,
          lt: t.lt.toString(),
          now: t.utime,
          orig_status: t.origStatus,
          end_status: t.endStatus,
          total_fees: t.totalFees.toString(),
          description: {
            aborted: t.aborted,
            destroyed: t.destroyed,
            compute_ph: { exit_code: t.computeExitCode, gas_fees: t.computeFee.toString() },
            action: { result_code: t.actionResultCode, total_action_fees: t.actionFee.toString() },
          },
          in_msg: t.inMsg
            ? {
                hash: Buffer.from(t.inMsg.hash, 'hex').toString('base64'),
                source: t.inMsg.source,
                destination: t.inMsg.destination,
                value: t.inMsg.value.toString(),
                opcode: t.inMsg.opcode !== null ? `0x${t.inMsg.opcode.toString(16)}` : null,
                message_content: { body: t.inMsg.bodyBoc },
              }
            : null,
          out_msgs: t.outMsgs.map((m) => ({
            hash: Buffer.from(m.hash, 'hex').toString('base64'),
            source: m.source,
            destination: m.destination,
            value: m.value.toString(),
            opcode: m.opcode !== null ? `0x${m.opcode.toString(16)}` : null,
            message_content: { body: m.bodyBoc },
          })),
        })),
      },
    };
  }

  if (method === 'GET' && subpath === 'traces') {
    const addrParam = query.get('account');
    const addr = addrParam ? Address.parse(addrParam).toRawString() : undefined;
    const traceIds = query
      .getAll('trace_id')
      .flatMap((v) => v.split(','))
      .map((v) => v.trim())
      .filter(Boolean);
    const startLt = parseOptionalBigInt(query.get('start_lt'));
    const endLt = parseOptionalBigInt(query.get('end_lt'));
    const offset = parseV3Offset(query.get('offset'));
    const limit = clampV3Limit(query.get('limit'), 20);
    let traces = engine.getTraces({ address: addr, limit: 500 });
    if (traceIds.length > 0) {
      const idSet = new Set(traceIds);
      traces = traces.filter((tr) => idSet.has(tr.traceId));
    }
    if (startLt !== undefined) {
      traces = traces.filter((tr) => tr.lt >= startLt);
    }
    if (endLt !== undefined) {
      traces = traces.filter((tr) => tr.lt <= endLt);
    }
    traces = traces.slice(offset, offset + limit);
    return {
      status: 200,
      payload: {
        traces: traces.map((tr) => ({
          trace_id: tr.traceId,
          external_hash: tr.rootHash,
          is_incomplete: false,
          transactions_order: tr.transactions.map((t) => t.hashBase64),
          actions: tr.actions.map((a) => ({
            type: a.type,
            success: a.status === 'ok',
            description: a.simpleDescription,
          })),
        })),
      },
    };
  }

  if (method === 'GET' && subpath === 'jetton/masters') {
    const addrParam = query.get('address');
    const masters = addrParam
      ? [engine.getJettonMaster(Address.parse(addrParam).toRawString())].filter(Boolean)
      : engine.getJettonMasters();
    return {
      status: 200,
      payload: {
        jetton_masters: masters.map((m) => ({
          address: m!.address,
          total_supply: m!.totalSupply.toString(),
          mintable: m!.mintable,
          admin_address: m!.adminAddress,
          jetton_content: {
            name: m!.name,
            symbol: m!.symbol,
            decimals: String(m!.decimals),
            image: m!.image,
            description: m!.description,
          },
        })),
      },
    };
  }

  if (method === 'GET' && subpath === 'jetton/wallets') {
    const walletAddrs = parseAddressList(query, 'address');
    const ownerAddrs = parseAddressList(query, 'owner_address');
    const jettonAddrs = parseAddressList(query, 'jetton_address');
    const offset = parseV3Offset(query.get('offset'));
    const limit = clampV3Limit(query.get('limit'), 50);

    let wallets =
      ownerAddrs.length === 1
        ? engine.getAccountJettons(ownerAddrs[0])
        : jettonAddrs.length === 1
          ? engine.getJettonHolders(jettonAddrs[0])
          : engine.getJettonMasters().flatMap((m) => engine.getJettonHolders(m.address));

    if (walletAddrs.length > 0) {
      const set = new Set(walletAddrs);
      wallets = wallets.filter((w) => set.has(w.walletAddress));
    }
    if (ownerAddrs.length > 0) {
      const set = new Set(ownerAddrs);
      wallets = wallets.filter((w) => set.has(w.ownerAddress));
    }
    if (jettonAddrs.length > 0) {
      const set = new Set(jettonAddrs);
      wallets = wallets.filter((w) => set.has(w.masterAddress));
    }
    const page = wallets.slice(offset, offset + limit);
    return {
      status: 200,
      payload: {
        jetton_wallets: page.map((w) => ({
          address: w.walletAddress,
          balance: w.balance.toString(),
          owner: w.ownerAddress,
          jetton: w.masterAddress,
        })),
      },
    };
  }

  if (method === 'GET' && subpath === 'nft/collections') {
    const colAddrs = parseAddressList(query, 'collection_address');
    const ownerAddrs = parseAddressList(query, 'owner_address');
    const offset = parseV3Offset(query.get('offset'));
    const limit = clampV3Limit(query.get('limit'), 50);

    let collections = engine.getNftCollections();
    if (colAddrs.length > 0) {
      const set = new Set(colAddrs);
      collections = collections.filter((c) => set.has(c.address));
    }
    if (ownerAddrs.length > 0) {
      const set = new Set(ownerAddrs);
      collections = collections.filter((c) => set.has(c.ownerAddress));
    }
    const page = collections.slice(offset, offset + limit);
    return {
      status: 200,
      payload: {
        nft_collections: page.map((c) => ({
          address: c.address,
          owner_address: c.ownerAddress,
          next_item_index: String(c.nextItemIndex),
          collection_content: {
            name: c.name,
            description: c.description,
            image: c.image,
          },
        })),
      },
    };
  }

  if (method === 'GET' && subpath === 'nft/items') {
    const itemAddrs = parseAddressList(query, 'address');
    const ownerAddrs = parseAddressList(query, 'owner_address');
    const colAddrs = parseAddressList(query, 'collection_address');
    const offset = parseV3Offset(query.get('offset'));
    const limit = clampV3Limit(query.get('limit'), 50);

    let items =
      ownerAddrs.length === 1
        ? engine.getAccountNfts(ownerAddrs[0])
        : colAddrs.length === 1
          ? engine.getCollectionNfts(colAddrs[0])
          : itemAddrs.length > 0
            ? itemAddrs
                .map((a) => engine.getNftItem(a))
                .filter((n): n is NonNullable<typeof n> => Boolean(n))
            : engine.getNftCollections().flatMap((c) => engine.getCollectionNfts(c.address));

    if (itemAddrs.length > 0) {
      const set = new Set(itemAddrs);
      items = items.filter((n) => set.has(n.address));
    }
    if (ownerAddrs.length > 0) {
      const set = new Set(ownerAddrs);
      items = items.filter((n) => set.has(n.ownerAddress));
    }
    if (colAddrs.length > 0) {
      const set = new Set(colAddrs);
      items = items.filter((n) => set.has(n.collectionAddress));
    }
    const page = items.slice(offset, offset + limit);
    return {
      status: 200,
      payload: {
        nft_items: page.map((n) => ({
          address: n.address,
          collection_address: n.collectionAddress,
          owner_address: n.ownerAddress,
          index: String(n.index),
          content: { name: n.name, description: n.description, image: n.image },
        })),
      },
    };
  }

  if (method === 'POST' && subpath === 'message') {
    const boc = String(body.boc ?? '');
    const out = await engine.sendExternalMessage(Buffer.from(boc, 'base64'));
    return {
      status: 200,
      payload: { message_hash: out.hashBase64, message_hash_norm: out.hashBase64 },
    };
  }

  if (method === 'POST' && subpath === 'runGetMethod') {
    const addr = Address.parse(String(body.address ?? ''));
    const fn = String(body.method ?? '');
    const stack = parseToncenterStack(body.stack);
    const res = await engine.runGetMethod(addr, fn, stack);
    return {
      status: 200,
      payload: {
        gas_used: res.gasUsed,
        exit_code: res.exitCode,
        stack: formatToncenterV3Stack(res.stack),
      },
    };
  }

  return { status: 404, payload: { error: `Unknown Toncenter v3 route: ${method} /api/v3/${subpath}` } };
}
