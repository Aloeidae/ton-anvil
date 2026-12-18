export interface AnvilUiWallet {
  appName: 'tonAnvilWallet';
  name: 'TON Anvil Wallet';
  imageUrl: string;
  aboutUrl: string;
  universalLink: string;
  bridgeUrl: string;
  jsBridgeKey: 'tonAnvilWallet';
  platforms: string[];
}

export interface AnvilTonConnectOptions {
  walletsListConfiguration: {
    includeWallets: AnvilUiWallet[];
  };
}

const DEFAULT_BASE_URL = 'http://127.0.0.1:8081';
const scriptLoads = new Map<string, Promise<void>>();

function normalizeBaseUrl(baseUrl: string): string {
  return baseUrl.replace(/\/+$/, '');
}

export function getAnvilUiWallet(baseUrl = DEFAULT_BASE_URL): AnvilUiWallet {
  const base = normalizeBaseUrl(baseUrl);
  return {
    appName: 'tonAnvilWallet',
    name: 'TON Anvil Wallet',
    imageUrl: `${base}/icon.svg`,
    aboutUrl: base,
    universalLink: `${base}/tonconnect/open`,
    bridgeUrl: `${base}/bridge`,
    jsBridgeKey: 'tonAnvilWallet',
    platforms: ['chrome', 'firefox', 'safari', 'linux', 'macos', 'windows', 'ios', 'android'],
  };
}

export function loadAnvilWalletScript(baseUrl = DEFAULT_BASE_URL): Promise<void> {
  if (typeof document === 'undefined' || typeof window === 'undefined') {
    return Promise.resolve();
  }

  const win = window as unknown as { tonAnvilWallet?: { tonconnect?: unknown } };
  if (win.tonAnvilWallet?.tonconnect) {
    return Promise.resolve();
  }

  const base = normalizeBaseUrl(baseUrl);
  const existingPromise = scriptLoads.get(base);
  if (existingPromise) {
    return existingPromise;
  }

  const scriptUrl = `${base}/tonconnect-inject.js`;
  const promise = new Promise<void>((resolve, reject) => {
    const existingTag = Array.from(document.scripts).find(
      (el) =>
        el.dataset.tonAnvilBridge === base ||
        el.getAttribute('src') === scriptUrl ||
        el.src === scriptUrl,
    );
    if (existingTag) {
      if (win.tonAnvilWallet?.tonconnect || existingTag.dataset.tonAnvilLoaded === '1') {
        resolve();
        return;
      }
      existingTag.addEventListener('load', () => resolve(), { once: true });
      existingTag.addEventListener(
        'error',
        () => {
          existingTag.remove();
          scriptLoads.delete(base);
          reject(new Error(`Failed to load ${scriptUrl}`));
        },
        { once: true },
      );
      return;
    }

    const script = document.createElement('script');
    script.src = scriptUrl;
    script.async = true;
    script.dataset.tonAnvilBridge = base;
    script.onload = () => {
      script.dataset.tonAnvilLoaded = '1';
      resolve();
    };
    script.onerror = () => {
      script.remove();
      scriptLoads.delete(base);
      reject(new Error(`Failed to load ${scriptUrl}`));
    };
    (document.head || document.documentElement).appendChild(script);
  });

  scriptLoads.set(base, promise);
  return promise;
}

export async function anvilTonConnectOptions(
  baseUrl = DEFAULT_BASE_URL,
): Promise<AnvilTonConnectOptions> {
  await loadAnvilWalletScript(baseUrl);
  return {
    walletsListConfiguration: {
      includeWallets: [getAnvilUiWallet(baseUrl)],
    },
  };
}
