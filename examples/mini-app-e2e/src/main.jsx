import React from 'react';
import { createRoot } from 'react-dom/client';
import { TonConnectUIProvider } from '@tonconnect/ui-react';
import { App } from './App.jsx';

const anvilUrl = import.meta.env.VITE_ANVIL_URL || 'http://127.0.0.1:8081';

createRoot(document.getElementById('root')).render(
  <React.StrictMode>
    <TonConnectUIProvider
      manifestUrl={`${anvilUrl}/tonconnect-manifest.json`}
      walletsListConfiguration={{
        includeWallets: [
          {
            appName: 'tonAnvilWallet',
            name: 'TON Anvil Wallet',
            imageUrl: `${anvilUrl}/icon.svg`,
            aboutUrl: anvilUrl,
            universalLink: `${anvilUrl}/tonconnect/open`,
            bridgeUrl: `${anvilUrl}/bridge`,
            jsBridgeKey: 'tonAnvilWallet',
            platforms: ['chrome', 'firefox', 'safari', 'linux', 'macos', 'windows'],
          },
        ],
      }}
    >
      <App anvilUrl={anvilUrl} />
    </TonConnectUIProvider>
  </React.StrictMode>,
);
