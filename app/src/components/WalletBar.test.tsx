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
  it('never shrinks or wraps once a wallet is connected, with or without a cluster tag', () => {
    for (const cluster of ['mainnet', 'devnet', null] as const) {
      const html = renderToStaticMarkup(<WalletBar w={connected} cluster={cluster} />);
      const outer = html.match(/^<div class="([^"]+)"/)![1].split(' ');
      expect(outer, String(cluster)).toEqual(expect.arrayContaining(['shrink-0', 'whitespace-nowrap']));
    }
    expect(appSource.replace(/\r\n/g, '\n')).toContain('<div className="ml-auto shrink-0">\n            <WalletBar');
  });

  it('keeps the page links in their own row until xl, where the header has room for them and a connected wallet', () => {
    const src = appSource.replace(/\r\n/g, '\n');
    expect(src).toContain('<nav aria-label={t(\'navLabel\')} className="hidden xl:block">');
    expect(src).toMatch(/<nav aria-label=\{t\('navLabel'\)\} className="border-t border-line\/60 xl:hidden">/);
  });
});
