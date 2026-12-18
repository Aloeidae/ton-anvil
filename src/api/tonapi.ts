import type { IncomingMessage, ServerResponse } from 'node:http';
import { Address, beginCell, Cell, type TupleItem } from '@ton/core';
import { formatTvmHex, parseTvmInt } from '../engine/tvm-int.js';
import type {
  AccountSnapshot,
  ChainEngine,
  IndexedAction,
  IndexedMessage,
  IndexedTrace,
  IndexedTransaction,
  JettonMasterRecord,
  NftCollectionRecord,
  NftItemRecord,
} from '../types.js';

function decodeBocString(raw: string): Buffer {
  const s = raw.trim();
  if (/^[0-9a-fA-F]+$/.test(s) && s.length % 2 === 0) {
    return Buffer.from(s, 'hex');
  }
  return Buffer.from(s, 'base64');
}

function accountAddressJson(rawAddress: string, isWallet = false, name?: string) {
  return {
    address: rawAddress,
    ...(name ? { name } : {}),
    is_scam: false,
    is_wallet: isWallet,
  };
}

function formatTonApiAccount(acc: AccountSnapshot) {
  return {
    address: acc.address,
    balance: Number(acc.balance),
    last_activity: acc.lastActivity,
    status: acc.status,
    interfaces: acc.interfaces,
    ...(acc.name ? { name: acc.name } : {}),
    is_scam: false,
    get_methods: acc.getMethods,
    is_wallet: acc.isWallet,
  };
}

function formatTonApiRawAccount(acc: AccountSnapshot) {
  return {
    address: acc.address,
    balance: Number(acc.balance),
    ...(acc.codeBoc ? { code: Buffer.from(acc.codeBoc, 'base64').toString('hex') } : {}),
    ...(acc.dataBoc ? { data: Buffer.from(acc.dataBoc, 'base64').toString('hex') } : {}),
    last_transaction_lt: Number(acc.lastTxLt),
    last_transaction_hash: acc.lastTxHash,
    status: acc.status,
    storage: {
      used_cells: acc.storageUsedCells,
      used_bits: acc.storageUsedBits,
      used_public_cells: 0,
      last_paid: acc.storageLastPaid,
      due_payment: Number(acc.duePayment),
    },
  };
}

function formatTonApiStack(stack: TupleItem[]): unknown[] {
  return stack.map((item) => {
    switch (item.type) {
      case 'int':
        return { type: 'num', num: formatTvmHex(item.value) };
      case 'nan':
        return { type: 'nan' };
      case 'null':
        return { type: 'null' };
      case 'cell':
        return { type: 'cell', cell: item.cell.toBoc().toString('hex') };
      case 'slice':
        return { type: 'slice', slice: item.cell.toBoc().toString('hex') };
      case 'builder':
        return { type: 'cell', cell: item.cell.toBoc().toString('hex') };
      case 'tuple':
        return { type: 'tuple', tuple: formatTonApiStack(item.items) };
      default:
        return { type: 'null' };
    }
  });
}

function parseTonApiGetArgs(args: string[]): TupleItem[] {
  return args.map((arg) => {
    const trimmed = arg.trim();
    if (/^[+-]?0x[0-9a-fA-F]+$/i.test(trimmed) || /^[+-]?\d+$/.test(trimmed)) {
      return { type: 'int', value: parseTvmInt(trimmed) };
    }
    try {
      const addr = Address.parse(trimmed);
      return { type: 'slice', cell: beginCell().storeAddress(addr).endCell() };
    } catch {
      // Not an address.
    }
    try {
      const cell = /^[0-9a-fA-F]+$/.test(trimmed)
        ? Cell.fromBoc(Buffer.from(trimmed, 'hex'))[0]
        : Cell.fromBase64(trimmed);
      return { type: 'slice', cell };
    } catch {
      return { type: 'null' };
    }
  });
}

function formatTonApiMessage(msg: IndexedMessage) {
  return {
    msg_type: msg.msgType,
    created_lt: Number(msg.createdLt),
    ihr_disabled: msg.ihrDisabled,
    bounce: msg.bounce,
    bounced: msg.bounced,
    value: Number(msg.value),
    fwd_fee: Number(msg.fwdFee),
    ihr_fee: Number(msg.ihrFee),
    import_fee: Number(msg.importFee),
    created_at: msg.createdAt,
    hash: msg.hash,
    ...(msg.source ? { source: accountAddressJson(msg.source) } : {}),
    ...(msg.destination ? { destination: accountAddressJson(msg.destination) } : {}),
    ...(msg.opcode !== null ? { op_code: `0x${msg.opcode.toString(16).padStart(8, '0')}` } : {}),
    raw_body: Buffer.from(msg.bodyBoc, 'base64').toString('hex'),
  };
}

function formatTonApiTransaction(tx: IndexedTransaction) {
  return {
    hash: tx.hash,
    lt: Number(tx.lt),
    account: accountAddressJson(tx.account),
    success: tx.success,
    utime: tx.utime,
    orig_status: tx.origStatus,
    end_status: tx.endStatus,
    total_fees: Number(tx.totalFees),
    end_balance: Number(tx.endBalance),
    transaction_type: 'TransOrd',
    state_update_old: '0'.repeat(64),
    state_update_new: '0'.repeat(64),
    ...(tx.inMsg ? { in_msg: formatTonApiMessage(tx.inMsg) } : {}),
    out_msgs: tx.outMsgs.map(formatTonApiMessage),
    block: `(0,8000000000000000,${tx.blockSeqno})`,
    aborted: tx.aborted,
    destroyed: tx.destroyed,
    raw: Buffer.from(tx.rawBoc, 'base64').toString('hex'),
    compute_phase: {
      skipped: false,
      success: tx.computeExitCode === 0,
      gas_fees: Number(tx.computeFee),
      gas_used: 0,
      vm_steps: 0,
      exit_code: tx.computeExitCode,
    },
    storage_phase: {
      fees_collected: Number(tx.storageFee),
      status_change: 'acst_unchanged',
    },
    action_phase: {
      success: tx.actionResultCode === 0,
      result_code: tx.actionResultCode,
      total_actions: tx.outMsgs.length,
      skipped_actions: 0,
      fwd_fees: 0,
      total_fees: Number(tx.actionFee),
    },
  };
}

function formatTonApiTraceTree(trace: IndexedTrace): unknown {
  const byHash = new Map(trace.transactions.map((t) => [t.hash, t]));
  const buildNode = (tx: IndexedTransaction): unknown => ({
    transaction: formatTonApiTransaction(tx),
    interfaces: [],
    children: tx.childrenHashes
      .map((h) => byHash.get(h))
      .filter((c): c is IndexedTransaction => Boolean(c))
      .map(buildNode),
    emulated: trace.emulated,
  });

  const root = trace.transactions[0];
  if (!root) {
    return {
      transaction: {
        hash: trace.rootHash,
        lt: Number(trace.lt),
        account: accountAddressJson('0:' + '0'.repeat(64)),
        success: true,
        utime: trace.utime,
        orig_status: 'active',
        end_status: 'active',
        total_fees: 0,
        end_balance: 0,
        transaction_type: 'TransOrd',
        state_update_old: '0'.repeat(64),
        state_update_new: '0'.repeat(64),
        out_msgs: [],
        block: '(0,8000000000000000,1)',
        aborted: false,
        destroyed: false,
        raw: '',
      },
      interfaces: [],
      children: [],
      emulated: trace.emulated,
    };
  }
  return buildNode(root);
}

function formatTonApiAction(a: IndexedAction) {
  const senderAcc = accountAddressJson(a.sender);
  const recipientAcc = accountAddressJson(a.recipient);
  const base = {
    type: a.type,
    status: a.status,
    base_transactions: a.baseTransactions,
    simple_preview: {
      name: a.type,
      description: a.simpleDescription,
      accounts: [senderAcc, recipientAcc],
    },
  };

  if (a.type === 'TonTransfer') {
    return {
      ...base,
      TonTransfer: {
        sender: senderAcc,
        recipient: recipientAcc,
        amount: Number(a.amount),
        ...(a.comment ? { comment: a.comment } : {}),
      },
    };
  }

  if (a.type === 'JettonTransfer') {
    return {
      ...base,
      JettonTransfer: {
        sender: senderAcc,
        recipient: recipientAcc,
        senders_wallet: a.sendersWallet ?? a.sender,
        recipients_wallet: a.recipientsWallet ?? a.recipient,
        amount: a.amount.toString(),
        jetton: {
          address: a.jettonAddress ?? a.sender,
          name: a.jettonName ?? 'Jetton',
          symbol: a.jettonSymbol ?? 'JETTON',
          decimals: a.jettonDecimals ?? 9,
          image: '',
          verification: 'whitelist',
          score: 100,
        },
      },
    };
  }

  if (a.type === 'NftItemTransfer') {
    return {
      ...base,
      NftItemTransfer: {
        sender: senderAcc,
        recipient: recipientAcc,
        nft: a.nftAddress ?? a.recipient,
      },
    };
  }

  if (a.type === 'ContractDeploy') {
    return {
      ...base,
      ContractDeploy: {
        address: a.recipient,
        interfaces: [],
      },
    };
  }

  return {
    ...base,
    SmartContractExec: {
      executor: senderAcc,
      contract: recipientAcc,
      ton_attached: Number(a.amount),
      operation: a.operation ?? '0x00000000',
    },
  };
}

function formatTonApiAccountEvent(trace: IndexedTrace, accountRaw: string) {
  return {
    event_id: trace.traceId,
    account: accountAddressJson(accountRaw),
    timestamp: trace.utime,
    actions: trace.actions.map(formatTonApiAction),
    is_scam: false,
    lt: Number(trace.lt),
    in_progress: false,
    extra: 0,
  };
}

function formatJettonPreview(master: JettonMasterRecord) {
  return {
    address: master.address,
    name: master.name,
    symbol: master.symbol,
    decimals: master.decimals,
    image: master.image,
    verification: 'whitelist',
    score: 100,
  };
}

function formatJettonInfo(master: JettonMasterRecord, holdersCount: number) {
  return {
    mintable: master.mintable,
    total_supply: master.totalSupply.toString(),
    admin: accountAddressJson(master.adminAddress, true),
    metadata: {
      address: master.address,
      name: master.name,
      symbol: master.symbol,
      decimals: String(master.decimals),
      image: master.image,
      description: master.description,
    },
    preview: master.image,
    verification: 'whitelist',
    holders_count: holdersCount,
  };
}

function formatNftCollection(col: NftCollectionRecord) {
  return {
    address: col.address,
    next_item_index: col.nextItemIndex,
    owner: accountAddressJson(col.ownerAddress, true),
    raw_collection_content: col.rawContentBoc,
    metadata: {
      name: col.name,
      description: col.description,
      image: col.image,
    },
    previews: [],
    approved_by: [],
  };
}

function formatNftItem(item: NftItemRecord, col: NftCollectionRecord | null) {
  return {
    address: item.address,
    index: item.index,
    owner: accountAddressJson(item.ownerAddress, true),
    ...(col
      ? {
          collection: {
            address: col.address,
            name: col.name,
            description: col.description,
          },
        }
      : {}),
    verified: true,
    metadata: {
      name: item.name,
      description: item.description,
      image: item.image,
    },
    approved_by: [],
    trust: 'whitelist',
  };
}

export function handleTonApiSse(
  engine: ChainEngine,
  req: IncomingMessage,
  res: ServerResponse,
  subpath: string,
  query: URLSearchParams,
  registerSse?: (res: ServerResponse, cleanup: () => void) => void,
): boolean {
  if (subpath !== 'sse/accounts/transactions' && subpath !== 'sse/accounts/traces') {
    return false;
  }

  const accountsParam = query.get('accounts') ?? 'ALL';
  const filterSet =
    accountsParam === 'ALL'
      ? null
      : new Set(
          accountsParam
            .split(',')
            .filter(Boolean)
            .map((a) => Address.parse(a).toRawString()),
        );

  res.writeHead(200, {
    'Content-Type': 'text/event-stream',
    'Cache-Control': 'no-cache',
    Connection: 'keep-alive',
    'Access-Control-Allow-Origin': '*',
  });

  let closed = false;
  let keepalive: ReturnType<typeof setInterval> | null = null;
  let unsub: (() => void) | null = null;

  const cleanup = () => {
    if (closed) return;
    closed = true;
    if (keepalive) {
      clearInterval(keepalive);
      keepalive = null;
    }
    if (unsub) {
      unsub();
      unsub = null;
    }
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

  if (!safeWrite('event: heartbeat\ndata: {}\n\n')) {
    return true;
  }

  let eventId = 1;
  unsub = engine.subscribe((trace) => {
    if (subpath === 'sse/accounts/transactions') {
      for (const tx of trace.transactions) {
        if (filterSet && !filterSet.has(tx.account)) continue;
        const payload = JSON.stringify({
          account_id: tx.account,
          lt: Number(tx.lt),
          tx_hash: tx.hash,
        });
        if (!safeWrite(`id: ${eventId++}\nevent: message\ndata: ${payload}\n\n`)) {
          return;
        }
      }
    } else {
      const matched =
        !filterSet || trace.accountsInvolved.some((a) => filterSet.has(a));
      if (matched) {
        const payload = JSON.stringify({
          accounts: trace.accountsInvolved,
          hash: trace.traceId,
        });
        safeWrite(`id: ${eventId++}\nevent: message\ndata: ${payload}\n\n`);
      }
    }
  });

  keepalive = setInterval(() => {
    safeWrite('event: heartbeat\ndata: {}\n\n');
  }, 15_000);
  keepalive.unref();

  registerSse?.(res, cleanup);

  req.on('close', cleanup);
  res.on('close', cleanup);
  res.on('error', cleanup);

  return true;
}

function clampTonApiLimit(raw: string | null, defaultVal: number, maxVal = 1000): number {
  if (raw === null || raw.trim() === '') return defaultVal;
  const n = Number(raw);
  if (!Number.isFinite(n) || n < 1) return defaultVal;
  return Math.min(Math.floor(n), maxVal);
}

function parseTonApiOffset(raw: string | null): number {
  if (raw === null || raw.trim() === '') return 0;
  const n = Number(raw);
  return Number.isFinite(n) && n > 0 ? Math.floor(n) : 0;
}

function parseTonApiLt(raw: string | null): bigint | undefined {
  if (raw === null || raw.trim() === '') return undefined;
  return BigInt(raw.trim());
}

function paginateByLt<T extends { lt: bigint }>(
  items: T[],
  query: URLSearchParams,
  defaultLimit = 20,
): { page: T[]; nextFrom: number } {
  const beforeLt = parseTonApiLt(query.get('before_lt'));
  const afterLt = parseTonApiLt(query.get('after_lt'));
  const sortOrder = query.get('sort_order') === 'asc' ? 'asc' : 'desc';
  const limit = clampTonApiLimit(query.get('limit'), defaultLimit);
  const offset = parseTonApiOffset(query.get('offset'));

  let list = items;
  if (beforeLt !== undefined) {
    list = list.filter((item) => item.lt < beforeLt);
  }
  if (afterLt !== undefined) {
    list = list.filter((item) => item.lt > afterLt);
  }
  list = [...list].sort((a, b) => {
    if (a.lt === b.lt) return 0;
    return sortOrder === 'asc' ? (a.lt < b.lt ? -1 : 1) : (a.lt > b.lt ? -1 : 1);
  });

  const page = list.slice(offset, offset + limit);
  const hasMore = offset + limit < list.length;
  const last = page[page.length - 1];
  const nextFrom = hasMore && last ? Number(last.lt) : 0;
  return { page, nextFrom };
}

export async function handleTonApiV2Route(
  engine: ChainEngine,
  method: string,
  subpath: string,
  query: URLSearchParams,
  body: Record<string, unknown>,
): Promise<{ status: number; payload: unknown }> {
  const parts = subpath.split('/').filter(Boolean);

  if (method === 'GET' && subpath === 'status') {
    return {
      status: 200,
      payload: {
        rest_online: true,
        indexing_latency: 0,
        last_known_masterchain_seqno: engine.getSeqno(),
      },
    };
  }

  // /v2/address/{account_id}/parse
  if (method === 'GET' && parts[0] === 'address' && parts[2] === 'parse') {
    const addr = Address.parse(decodeURIComponent(parts[1]));
    return {
      status: 200,
      payload: {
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
        test_only: engine.globalId === -3,
      },
    };
  }

  // /v2/accounts/_bulk
  if (method === 'POST' && subpath === 'accounts/_bulk') {
    const ids = Array.isArray(body.account_ids) ? body.account_ids.map(String) : [];
    const accounts = await Promise.all(
      ids.map(async (id) => formatTonApiAccount(await engine.getAccount(Address.parse(id)))),
    );
    return { status: 200, payload: { accounts } };
  }

  // /v2/accounts/{id}[/...]
  if (parts[0] === 'accounts' && parts[1]) {
    const addr = Address.parse(decodeURIComponent(parts[1]));
    const raw = addr.toRawString();
    const sub = parts[2];

    if (method === 'GET' && !sub) {
      const acc = await engine.getAccount(addr);
      return { status: 200, payload: formatTonApiAccount(acc) };
    }

    if (method === 'GET' && sub === 'publickey') {
      const seeded = engine.getWallets().find((w) => w.rawAddress === raw);
      if (seeded) {
        return { status: 200, payload: { public_key: seeded.publicKeyHex } };
      }
      const pkRes = await engine.runGetMethod(addr, 'get_public_key');
      if (pkRes.success && pkRes.stack[0]?.type === 'int') {
        return {
          status: 200,
          payload: { public_key: pkRes.stack[0].value.toString(16).padStart(64, '0') },
        };
      }
      return { status: 404, payload: { error: 'Public key not found' } };
    }

    if (method === 'GET' && sub === 'jettons') {
      if (parts[3] === 'history') {
        const allTraces = engine
          .getTraces({ address: raw, limit: 500 })
          .filter((tr) => tr.actions.some((a) => a.type === 'JettonTransfer'));
        const { page, nextFrom } = paginateByLt(allTraces, query, 20);
        return {
          status: 200,
          payload: {
            events: page.map((tr) => formatTonApiAccountEvent(tr, raw)),
            next_from: nextFrom,
          },
        };
      }
      const jws = engine.getAccountJettons(raw);
      if (parts[3]) {
        const masterRaw = Address.parse(decodeURIComponent(parts[3])).toRawString();
        if (parts[4] === 'history') {
          const allTraces = engine
            .getTraces({ address: raw, limit: 500 })
            .filter((tr) =>
              tr.actions.some((a) => a.type === 'JettonTransfer' && a.jettonAddress === masterRaw),
            );
          const { page, nextFrom } = paginateByLt(allTraces, query, 20);
          return {
            status: 200,
            payload: {
              events: page.map((tr) => formatTonApiAccountEvent(tr, raw)),
              next_from: nextFrom,
            },
          };
        }
        const found = jws.find((w) => w.masterAddress === masterRaw);
        const master = engine.getJettonMaster(masterRaw);
        if (!found || !master) {
          return { status: 404, payload: { error: 'Jetton balance not found' } };
        }
        return {
          status: 200,
          payload: {
            balance: found.balance.toString(),
            wallet_address: accountAddressJson(found.walletAddress),
            jetton: formatJettonPreview(master),
          },
        };
      }
      const offset = parseTonApiOffset(query.get('offset'));
      const limit = clampTonApiLimit(query.get('limit'), 1000);
      const balances = jws
        .map((w) => {
          const master = engine.getJettonMaster(w.masterAddress);
          if (!master) return null;
          return {
            balance: w.balance.toString(),
            wallet_address: accountAddressJson(w.walletAddress),
            jetton: formatJettonPreview(master),
          };
        })
        .filter(Boolean)
        .slice(offset, offset + limit);
      return { status: 200, payload: { balances } };
    }

    if (method === 'GET' && sub === 'nfts') {
      const colParam = query.get('collection');
      const colRaw = colParam ? Address.parse(colParam).toRawString() : null;
      const offset = parseTonApiOffset(query.get('offset'));
      const limit = clampTonApiLimit(query.get('limit'), 1000);
      const items = engine
        .getAccountNfts(raw)
        .filter((item) => !colRaw || item.collectionAddress === colRaw)
        .slice(offset, offset + limit);
      return {
        status: 200,
        payload: {
          nft_items: items.map((item) =>
            formatNftItem(item, engine.getNftCollection(item.collectionAddress)),
          ),
        },
      };
    }

    if (method === 'POST' && sub === 'events' && parts[3] === 'emulate') {
      const boc = String(body.boc ?? '');
      if (!boc) return { status: 400, payload: { error: 'Missing boc field' } };
      const emu = await engine.emulateExternalMessage(decodeBocString(boc));
      return { status: 200, payload: formatTonApiAccountEvent(emu.trace, raw) };
    }

    if (method === 'GET' && sub === 'events') {
      if (parts[3]) {
        const trace = engine.getTraceById(parts[3]);
        if (!trace) return { status: 404, payload: { error: 'Event not found' } };
        return { status: 200, payload: formatTonApiAccountEvent(trace, raw) };
      }
      const allTraces = engine.getTraces({ address: raw, limit: 500 });
      const { page, nextFrom } = paginateByLt(allTraces, query, 20);
      return {
        status: 200,
        payload: {
          events: page.map((tr) => formatTonApiAccountEvent(tr, raw)),
          next_from: nextFrom,
        },
      };
    }

    if (method === 'GET' && sub === 'traces') {
      const allTraces = engine.getTraces({ address: raw, limit: 500 });
      const { page } = paginateByLt(allTraces, query, 20);
      return {
        status: 200,
        payload: {
          traces: page.map((tr) => ({ id: tr.traceId, utime: tr.utime })),
        },
      };
    }
  }

  // /v2/blockchain/...
  if (parts[0] === 'blockchain') {
    if (method === 'POST' && parts[1] === 'message') {
      if (Array.isArray(body.batch) && body.batch.length > 0) {
        for (const item of body.batch) {
          const rawBoc = String(item ?? '');
          if (!rawBoc) return { status: 400, payload: { error: 'Missing boc in batch' } };
          await engine.sendExternalMessage(decodeBocString(rawBoc));
        }
        return { status: 200, payload: {} };
      }
      const boc = String(body.boc ?? '');
      if (!boc) return { status: 400, payload: { error: 'Missing boc field' } };
      await engine.sendExternalMessage(decodeBocString(boc));
      return { status: 200, payload: {} };
    }

    if (method === 'GET' && parts[1] === 'masterchain-head') {
      const seqno = engine.getSeqno();
      return {
        status: 200,
        payload: {
          tx_quantity: engine.getTransactions({ limit: 1000 }).length,
          value_flow: {
            from_prev_blk: { grams: 0, other: [] },
            to_next_blk: { grams: 0, other: [] },
            imported: { grams: 0, other: [] },
            exported: { grams: 0, other: [] },
            fees_collected: { grams: 0, other: [] },
            fees_imported: { grams: 0, other: [] },
            recovered: { grams: 0, other: [] },
            created: { grams: 0, other: [] },
            minted: { grams: 0, other: [] },
          },
          workchain_id: -1,
          shard: '8000000000000000',
          seqno,
          root_hash: '0'.repeat(64),
          file_hash: '0'.repeat(64),
          global_id: engine.globalId,
          version: 0,
          after_merge: false,
          before_split: false,
          after_split: false,
          want_split: false,
          want_merge: false,
          key_block: false,
          gen_utime: engine.getNow(),
          start_lt: 1,
          end_lt: seqno * 1_000_000,
          vert_seqno: 0,
          gen_catchain_seqno: 0,
          min_ref_mc_seqno: 1,
          prev_key_block_seqno: 0,
          master_ref: null,
          prev_refs: [],
          in_msg_descr_length: 0,
          out_msg_descr_length: 0,
          rand_seed: '0'.repeat(64),
          created_by: '0'.repeat(64),
        },
      };
    }

    if (method === 'GET' && parts[1] === 'transactions' && parts[2]) {
      const tx = engine.getTransactionByHash(decodeURIComponent(parts[2]));
      if (!tx) return { status: 404, payload: { error: 'Transaction not found' } };
      return { status: 200, payload: formatTonApiTransaction(tx) };
    }

    if (method === 'GET' && parts[1] === 'messages' && parts[2] && parts[3] === 'transaction') {
      const tx = engine.getTransactionByMessageHash(decodeURIComponent(parts[2]));
      if (!tx) return { status: 404, payload: { error: 'Transaction not found for message' } };
      return { status: 200, payload: formatTonApiTransaction(tx) };
    }

    if (parts[1] === 'accounts' && parts[2]) {
      const addr = Address.parse(decodeURIComponent(parts[2]));
      const raw = addr.toRawString();
      const sub = parts[3];

      if (method === 'GET' && !sub) {
        const acc = await engine.getAccount(addr);
        return { status: 200, payload: formatTonApiRawAccount(acc) };
      }

      if (method === 'GET' && sub === 'transactions') {
        const allTxs = engine.getTransactions({ address: raw, limit: 2000 });
        const { page } = paginateByLt(allTxs, query, 20);
        return {
          status: 200,
          payload: { transactions: page.map(formatTonApiTransaction) },
        };
      }

      if (sub === 'methods' && parts[4]) {
        const methodName = decodeURIComponent(parts[4]);
        let args: TupleItem[] = [];
        if (method === 'GET') {
          args = parseTonApiGetArgs(query.getAll('args'));
        } else if (method === 'POST' && Array.isArray(body.args)) {
          args = (body.args as Array<{ type?: string; value?: string }>).map((a) => {
            if (a.type === 'int257' || a.type === 'num' || a.type === 'tinyint') {
              return { type: 'int', value: parseTvmInt(String(a.value ?? '0')) };
            }
            if (a.type === 'nan') {
              return { type: 'nan' };
            }
            if (a.type === 'null') {
              return { type: 'null' };
            }
            if (a.type === 'cell_boc_base64') {
              return { type: 'cell', cell: Cell.fromBase64(String(a.value ?? '')) };
            }
            if (a.type === 'cell_boc_hex') {
              return { type: 'cell', cell: Cell.fromBoc(Buffer.from(String(a.value ?? ''), 'hex'))[0] };
            }
            if (a.type === 'slice_boc_hex') {
              return { type: 'slice', cell: Cell.fromBoc(Buffer.from(String(a.value ?? ''), 'hex'))[0] };
            }
            if (a.type === 'slice_boc_base64') {
              return { type: 'slice', cell: Cell.fromBase64(String(a.value ?? '')) };
            }
            return { type: 'null' };
          });
        }
        const res = await engine.runGetMethod(addr, methodName, args);
        return {
          status: 200,
          payload: {
            success: res.success,
            exit_code: res.exitCode,
            stack: formatTonApiStack(res.stack),
          },
        };
      }
    }
  }

  // /v2/traces/...
  if (parts[0] === 'traces') {
    if (method === 'POST' && parts[1] === 'emulate') {
      const boc = String(body.boc ?? '');
      const emu = await engine.emulateExternalMessage(decodeBocString(boc));
      return { status: 200, payload: formatTonApiTraceTree(emu.trace) };
    }
    if (method === 'GET' && parts[1]) {
      const trace = engine.getTraceById(parts[1]);
      if (!trace) return { status: 404, payload: { error: 'Trace not found' } };
      return { status: 200, payload: formatTonApiTraceTree(trace) };
    }
  }

  // /v2/events/...
  if (parts[0] === 'events') {
    if (method === 'POST' && parts[1] === 'emulate') {
      const boc = String(body.boc ?? '');
      const emu = await engine.emulateExternalMessage(decodeBocString(boc));
      return {
        status: 200,
        payload: {
          event_id: emu.trace.traceId,
          timestamp: emu.trace.utime,
          actions: emu.trace.actions.map(formatTonApiAction),
          value_flow: [],
          is_scam: false,
          lt: Number(emu.trace.lt),
          in_progress: false,
        },
      };
    }
    if (method === 'GET' && parts[1]) {
      const trace = engine.getTraceById(parts[1]);
      if (!trace) return { status: 404, payload: { error: 'Event not found' } };
      return {
        status: 200,
        payload: {
          event_id: trace.traceId,
          timestamp: trace.utime,
          actions: trace.actions.map(formatTonApiAction),
          value_flow: [],
          is_scam: false,
          lt: Number(trace.lt),
          in_progress: false,
        },
      };
    }
  }

  // /v2/wallet/{account_id}/seqno
  if (method === 'GET' && parts[0] === 'wallet' && parts[1] && parts[2] === 'seqno') {
    const addr = Address.parse(decodeURIComponent(parts[1]));
    const seqRes = await engine.runGetMethod(addr, 'seqno');
    const seqno = seqRes.success && seqRes.stack[0]?.type === 'int' ? Number(seqRes.stack[0].value) : 0;
    return { status: 200, payload: { seqno } };
  }

  // /v2/wallet/emulate (MessageConsequences)
  if (method === 'POST' && subpath === 'wallet/emulate') {
    const boc = String(body.boc ?? '');
    const emu = await engine.emulateExternalMessage(decodeBocString(boc));
    const rootAccount = emu.trace.accountsInvolved[0] ?? '0:' + '0'.repeat(64);
    const delta = emu.balanceDeltas[rootAccount] ?? 0n;
    return {
      status: 200,
      payload: {
        trace: formatTonApiTraceTree(emu.trace),
        risk: {
          transfer_all_remaining_balance: false,
          ton: delta < 0n ? Number(-delta) : 0,
          jettons: [],
          nfts: [],
        },
        event: formatTonApiAccountEvent(emu.trace, rootAccount),
      },
    };
  }

  // /v2/jettons/...
  if (parts[0] === 'jettons') {
    if (method === 'POST' && parts[1] === '_bulk') {
      const ids = Array.isArray(body.account_ids) ? body.account_ids.map(String) : [];
      const jettons = ids
        .map((id) => engine.getJettonMaster(Address.parse(id).toRawString()))
        .filter((m): m is JettonMasterRecord => Boolean(m))
        .map((m) => formatJettonInfo(m, engine.getJettonHolders(m.address).length));
      return { status: 200, payload: { jettons } };
    }
    if (method === 'GET' && !parts[1]) {
      const offset = parseTonApiOffset(query.get('offset'));
      const limit = clampTonApiLimit(query.get('limit'), 100);
      const masters = engine.getJettonMasters().slice(offset, offset + limit);
      return {
        status: 200,
        payload: {
          jettons: masters.map((m) =>
            formatJettonInfo(m, engine.getJettonHolders(m.address).length),
          ),
        },
      };
    }
    if (method === 'GET' && parts[1] && parts[2] === 'holders') {
      const addr = Address.parse(decodeURIComponent(parts[1])).toRawString();
      const master = engine.getJettonMaster(addr);
      if (!master) return { status: 404, payload: { error: 'Jetton not found' } };
      const holders = engine.getJettonHolders(addr);
      const offset = parseTonApiOffset(query.get('offset'));
      const limit = clampTonApiLimit(query.get('limit'), 1000);
      const page = holders.slice(offset, offset + limit);
      return {
        status: 200,
        payload: {
          addresses: page.map((h) => ({
            address: h.walletAddress,
            owner: accountAddressJson(h.ownerAddress, true),
            balance: h.balance.toString(),
          })),
          total: holders.length,
        },
      };
    }
    if (method === 'GET' && parts[1]) {
      const addr = Address.parse(decodeURIComponent(parts[1])).toRawString();
      const master = engine.getJettonMaster(addr);
      if (!master) return { status: 404, payload: { error: 'Jetton not found' } };
      return {
        status: 200,
        payload: formatJettonInfo(master, engine.getJettonHolders(addr).length),
      };
    }
  }

  // /v2/nfts/...
  if (parts[0] === 'nfts') {
    if (method === 'POST' && parts[1] === '_bulk') {
      const ids = Array.isArray(body.account_ids) ? body.account_ids.map(String) : [];
      const nft_items = ids
        .map((id) => engine.getNftItem(Address.parse(id).toRawString()))
        .filter((item): item is NftItemRecord => Boolean(item))
        .map((item) => formatNftItem(item, engine.getNftCollection(item.collectionAddress)));
      return { status: 200, payload: { nft_items } };
    }
    if (method === 'GET' && parts[1] === 'collections' && !parts[2]) {
      const offset = parseTonApiOffset(query.get('offset'));
      const limit = clampTonApiLimit(query.get('limit'), 100);
      const cols = engine.getNftCollections().slice(offset, offset + limit);
      return {
        status: 200,
        payload: { nft_collections: cols.map(formatNftCollection) },
      };
    }
    if (method === 'GET' && parts[1] === 'collections' && parts[2]) {
      const colAddr = Address.parse(decodeURIComponent(parts[2])).toRawString();
      const col = engine.getNftCollection(colAddr);
      if (!col) return { status: 404, payload: { error: 'NFT collection not found' } };
      if (parts[3] === 'items') {
        const offset = parseTonApiOffset(query.get('offset'));
        const limit = clampTonApiLimit(query.get('limit'), 1000);
        const items = engine.getCollectionNfts(colAddr).slice(offset, offset + limit);
        return {
          status: 200,
          payload: { nft_items: items.map((i) => formatNftItem(i, col)) },
        };
      }
      return { status: 200, payload: formatNftCollection(col) };
    }
    if (method === 'GET' && parts[1] && parts[1] !== 'collections') {
      const itemAddr = Address.parse(decodeURIComponent(parts[1])).toRawString();
      const item = engine.getNftItem(itemAddr);
      if (!item) return { status: 404, payload: { error: 'NFT item not found' } };
      return {
        status: 200,
        payload: formatNftItem(item, engine.getNftCollection(item.collectionAddress)),
      };
    }
  }

  return { status: 404, payload: { error: `Unknown TonAPI v2 route: ${method} /v2/${subpath}` } };
}
