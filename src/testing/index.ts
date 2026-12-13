import { Address, toNano, type TupleItem } from '@ton/core';
import { TonAnvilServer } from '../server.js';
import { generateTelegramInitData } from '../tonconnect/bridge.js';
import type { GetMethodExecution, NextFaultRule, SeededWallet, TonAnvilOptions } from '../types.js';

export { generateTelegramInitData };

export interface TonAnvilTestHarness {
  readonly server: TonAnvilServer;
  readonly url: string;
  readonly toncenterV2Url: string;
  readonly toncenterV3Url: string;
  readonly tonapiUrl: string;
  readonly bridgeUrl: string;
  readonly manifestUrl: string;
  readonly wallets: SeededWallet[];
  fund(address: Address | string, amountTon: number | string): Promise<void>;
  snapshot(): string;
  revert(snapshotId: string): Promise<boolean>;
  reset(): Promise<void>;
  exportSnapshot(): string;
  importSnapshot(json: string): Promise<void>;
  increaseTime(seconds: number): number;
  setTime(unixSeconds: number): number;
  setBlockTime(ms: number): number;
  setNextFault(rule: NextFaultRule | null): NextFaultRule | null;
  runGetMethod(address: Address | string, method: string, stack?: TupleItem[]): Promise<GetMethodExecution>;
  setAutoApprove(enabled: boolean): void;
  selectWallet(index: number): SeededWallet;
  approveNext(): void;
  rejectNext(reason?: string): void;
  deployMockJetton(params: { name: string; symbol: string; decimals?: number }): Promise<{
    address: string;
    mint(recipient: Address | string, amount: bigint): Promise<string>;
  }>;
  deployMockNftCollection(params: { name: string; description?: string }): Promise<{
    address: string;
    mint(owner: Address | string, name?: string): Promise<string>;
  }>;
  createTmaInitData(params?: {
    botToken?: string;
    userId?: number;
    firstName?: string;
    username?: string;
  }): string;
  stop(): Promise<void>;
}

export async function startTonAnvil(opts: TonAnvilOptions = {}): Promise<TonAnvilTestHarness> {
  const server = await TonAnvilServer.start({
    port: 0,
    autoApprove: true,
    quiet: true,
    ...opts,
  });

  return {
    server,
    url: server.url,
    toncenterV2Url: server.toncenterV2Url,
    toncenterV3Url: server.toncenterV3Url,
    tonapiUrl: server.tonapiUrl,
    bridgeUrl: server.bridgeUrl,
    manifestUrl: server.manifestUrl,
    get wallets() {
      return server.engine.getWallets();
    },

    async fund(address, amountTon) {
      const addr = typeof address === 'string' ? Address.parse(address) : address;
      await server.engine.fund(addr, toNano(String(amountTon)));
    },

    snapshot() {
      return server.engine.snapshot();
    },

    revert(snapshotId) {
      return server.engine.revert(snapshotId);
    },

    reset() {
      return server.engine.reset();
    },

    exportSnapshot() {
      return server.engine.exportSnapshot();
    },

    importSnapshot(json) {
      return server.engine.importSnapshot(json);
    },

    increaseTime(seconds) {
      return server.engine.increaseTime(seconds);
    },

    setTime(unixSeconds) {
      return server.engine.setTime(unixSeconds);
    },

    setBlockTime(ms) {
      return server.engine.setBlockTime(ms);
    },

    setNextFault(rule) {
      return server.engine.setNextFault(rule);
    },

    runGetMethod(address, method, stack = []) {
      const addr = typeof address === 'string' ? Address.parse(address) : address;
      return server.engine.runGetMethod(addr, method, stack);
    },

    setAutoApprove(enabled) {
      server.bridge.setAutoApprove(enabled);
    },

    selectWallet(index) {
      return server.bridge.setActiveWalletIndex(index);
    },

    approveNext() {
      server.bridge.setNextDecision('approve');
    },

    rejectNext(reason) {
      server.bridge.setNextDecision('reject', reason);
    },

    async deployMockJetton(params) {
      const master = await server.engine.deployMockJetton(params);
      const masterAddr = Address.parse(master.address);
      return {
        address: master.address,
        async mint(recipient, amount) {
          const rec = typeof recipient === 'string' ? Address.parse(recipient) : recipient;
          const jw = await server.engine.mintMockJetton(masterAddr, rec, amount);
          return jw.walletAddress;
        },
      };
    },

    async deployMockNftCollection(params) {
      const col = await server.engine.deployMockNftCollection(params);
      const colAddr = Address.parse(col.address);
      return {
        address: col.address,
        async mint(owner, name) {
          const own = typeof owner === 'string' ? Address.parse(owner) : owner;
          const item = await server.engine.mintMockNft(colAddr, own, name ? { name } : undefined);
          return item.address;
        },
      };
    },

    createTmaInitData(params = {}) {
      return generateTelegramInitData({
        botToken: params.botToken ?? '123456:TEST_BOT_TOKEN',
        user: {
          id: params.userId ?? 99281932,
          first_name: params.firstName ?? 'Anvil',
          username: params.username ?? 'anvil_dev',
          language_code: 'en',
        },
        authDate: server.engine.getNow(),
      });
    },

    async stop() {
      await server.stop();
    },
  };
}
