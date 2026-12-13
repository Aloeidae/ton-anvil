import React, { useEffect, useState } from 'react';
import { Address, toNano } from '@ton/core';
import { TonApiClient } from '@ton-api/client';
import { TonConnectButton, useTonAddress, useTonConnectUI } from '@tonconnect/ui-react';

export function App({ anvilUrl }) {
  const userAddress = useTonAddress();
  const [tonConnectUI] = useTonConnectUI();
  const [balanceTon, setBalanceTon] = useState('0.00');
  const [jettons, setJettons] = useState([]);
  const [recipient, setRecipient] = useState('');
  const [amountTon, setAmountTon] = useState('1.5');
  const [status, setStatus] = useState('idle');

  const tgUser = typeof window !== 'undefined' ? window.Telegram?.WebApp?.initDataUnsafe?.user : null;

  async function refreshAccount(addr) {
    if (!addr) return;
    const api = new TonApiClient({ baseUrl: anvilUrl });
    const parsed = Address.parse(addr);
    const [acc, jettonRes] = await Promise.all([
      api.accounts.getAccount(parsed),
      api.accounts.getAccountJettonsBalances(parsed),
    ]);
    setBalanceTon((Number(acc.balance) / 1e9).toFixed(4));
    setJettons(jettonRes.balances || []);
  }

  useEffect(() => {
    if (userAddress) {
      refreshAccount(userAddress).catch((err) => setStatus(`error: ${err.message}`));
    }
  }, [userAddress, anvilUrl]);

  async function handleSend(e) {
    e.preventDefault();
    if (!recipient.trim()) return;
    setStatus('sending');
    try {
      await tonConnectUI.sendTransaction({
        validUntil: Math.floor(Date.now() / 1000) + 300,
        messages: [
          {
            address: recipient.trim(),
            amount: toNano(amountTon || '1').toString(),
          },
        ],
      });
      await refreshAccount(userAddress);
      setStatus('confirmed');
    } catch (err) {
      setStatus(`rejected: ${err?.message || 'cancelled'}`);
    }
  }

  return (
    <main style={{ maxWidth: 520, margin: '40px auto', fontFamily: 'system-ui, sans-serif', padding: 20 }}>
      <h1>TON Mini App Demo</h1>
      {tgUser && (
        <p data-testid="tg-user">
          Telegram user: @{tgUser.username || tgUser.first_name} ({tgUser.id})
        </p>
      )}
      <TonConnectButton />

      {userAddress && (
        <section style={{ marginTop: 24 }}>
          <p data-testid="wallet-addr">Connected: {userAddress}</p>
          <p data-testid="ton-balance">Balance: {balanceTon} TON</p>
          <div data-testid="jetton-list">
            {jettons.map((j) => (
              <div key={j.jetton.address.toRawString()}>
                {j.jetton.symbol}: {(Number(j.balance) / 10 ** j.jetton.decimals).toFixed(2)}
              </div>
            ))}
          </div>

          <form onSubmit={handleSend} style={{ display: 'grid', gap: 10, marginTop: 18 }}>
            <input
              data-testid="recipient-input"
              placeholder="Recipient TON address"
              value={recipient}
              onChange={(e) => setRecipient(e.target.value)}
            />
            <input
              data-testid="amount-input"
              value={amountTon}
              onChange={(e) => setAmountTon(e.target.value)}
            />
            <button type="submit" data-testid="send-btn">
              Send TON
            </button>
          </form>
          <p data-testid="tx-status">Status: {status}</p>
        </section>
      )}
    </main>
  );
}
