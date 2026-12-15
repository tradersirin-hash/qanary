import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import appSource from '../App.tsx?raw';
import { CANARY_KEY_ID } from '../lib/constants';
import type { WalletState } from '../lib/useWallet';
import { WalletBar } from './WalletBar';

const connected: WalletState = {
  wallets: [],
  wallet: null,
  account: { address: CANARY_KEY_ID, publicKey: new Uint8Array(32), chains: [], features: [] },
  connectTo: async () => {},
  disconnectNow: async () => {},
};

describe('header wallet bar', () => {
  it('never shrinks or wraps once a wallet is connected', () => {
    for (const cluster of ['mainnet', 'devnet'] as const) {
      const html = renderToStaticMarkup(<WalletBar w={connected} cluster={cluster} />);
      const outer = html.match(/^<div class="([^"]+)"/)![1].split(' ');
      expect(outer, cluster).toEqual(expect.arrayContaining(['shrink-0', 'whitespace-nowrap']));
    }
    expect(appSource).toMatch(/<div className="ml-auto shrink-0">\s*<WalletBar/);
  });

  it('shows on the two pages that use a wallet, with the cluster of each, and on no other page', () => {
    expect(appSource).toContain("const walletCluster = route === 'vault' ? VAULT_CLUSTER : route === 'bounty' ? CANARY_CLUSTER : null;");
    expect(appSource).toMatch(/\{walletCluster && \(\s*<div className="ml-auto shrink-0">\s*<WalletBar w=\{wallet\} cluster=\{walletCluster\} \/>\s*<\/div>\s*\)\}/);
    expect(appSource.match(/<WalletBar\b/g)).toHaveLength(1);
    // Everything else that takes the wallet is on those two pages.
    expect([...appSource.matchAll(/<(\w+) w=\{wallet\}/g)].map((m) => m[1])).toEqual(['WalletBar', 'VaultPanel', 'CanaryPanel']);
  });

  it('keeps the page links in their own row until xl, where the header has room for them and a connected wallet', () => {
    const src = appSource.replace(/\r\n/g, '\n');
    expect(src).toContain('<nav aria-label={t(\'navLabel\')} className="hidden xl:block">');
    expect(src).toMatch(/<nav aria-label=\{t\('navLabel'\)\} className="border-t border-line\/60 xl:hidden">/);
  });
});
