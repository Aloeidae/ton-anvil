import type { TonAnvilTestHarness } from './index.js';
import { startTonAnvil } from './index.js';
import type { TonAnvilOptions } from '../types.js';

// Structural subset of Playwright's Page so @playwright/test is not a required runtime dependency.
export interface PlaywrightPageLike {
  addInitScript(script: string | ((...args: unknown[]) => unknown)): Promise<void>;
  route?(
    url: string | RegExp,
    handler: (route: { fulfill: (opts: { status: number; contentType: string; body: string }) => Promise<void> }) => Promise<void>,
  ): Promise<void>;
}

export interface AttachPageOptions {
  walletIndex?: number;
  tma?: {
    botToken?: string;
    userId?: number;
    firstName?: string;
    username?: string;
  };
  interceptManifest?: boolean;
}

export async function attachTonAnvilToPage(
  page: PlaywrightPageLike,
  anvil: TonAnvilTestHarness,
  opts: AttachPageOptions = {},
): Promise<void> {
  if (opts.walletIndex !== undefined) {
    anvil.selectWallet(opts.walletIndex);
  }

  const bridgeScript = anvil.server.bridge.buildInjectedBridgeScript(anvil.url);
  await page.addInitScript(bridgeScript);

  if (opts.tma) {
    const initData = anvil.createTmaInitData(opts.tma);
    const parsedParams = new URLSearchParams(initData);
    const rawUser = parsedParams.get('user');
    const initDataUnsafe: Record<string, unknown> = {
      query_id: parsedParams.get('query_id') ?? undefined,
      user: rawUser ? JSON.parse(rawUser) : undefined,
      auth_date: Number(parsedParams.get('auth_date') ?? anvil.server.engine.getNow()),
      hash: parsedParams.get('hash') ?? undefined,
    };
    const tmaScript = `(function() {
  window.Telegram = window.Telegram || {};
  window.Telegram.WebApp = {
    initData: ${JSON.stringify(initData)},
    initDataUnsafe: ${JSON.stringify(initDataUnsafe)},
    version: '8.0',
    platform: 'tdesktop',
    colorScheme: 'dark',
    themeParams: { bg_color: '#0b0f14', text_color: '#e6edf3' },
    isExpanded: true,
    ready: function() {},
    expand: function() {},
    close: function() {},
    MainButton: { text: '', isVisible: false, show: function(){}, hide: function(){}, onClick: function(){} },
    BackButton: { isVisible: false, show: function(){}, hide: function(){}, onClick: function(){} }
  };
})();`;
    await page.addInitScript(tmaScript);
  }

  if (opts.interceptManifest !== false && typeof page.route === 'function') {
    const manifestBody = JSON.stringify(anvil.server.bridge.buildManifestJson(anvil.url));
    await page.route(/tonconnect-manifest\.json(\?.*)?$/, async (route) => {
      await route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: manifestBody,
      });
    });
  }
}

export function createTonAnvilPlaywrightFixture(opts: TonAnvilOptions = {}) {
  return async (
    { page }: { page: PlaywrightPageLike },
    use: (anvil: TonAnvilTestHarness) => Promise<void>,
  ) => {
    const anvil = await startTonAnvil(opts);
    try {
      await attachTonAnvilToPage(page, anvil);
      await use(anvil);
    } finally {
      await anvil.stop();
    }
  };
}
