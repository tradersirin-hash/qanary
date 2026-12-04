import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import { DEPLOYMENT, t } from '../copy';
import { textOf } from '../testText';
import { SiteFooter } from './SiteFooter';

const html = renderToStaticMarkup(<SiteFooter />);

describe('site footer', () => {
  it('shows no token block, mint address or token link', () =>
    expect(html).not.toMatch(/\$QANARY|solscan\.io\/token|Official token|Token · mainnet|[1-9A-HJ-NP-Za-km-z]{32,44}pump\b/));

  it('keeps the honest limits and the unaudited devnet bar', () => {
    const text = textOf(html);
    for (const s of [t('limitsTitle'), DEPLOYMENT.limit4, DEPLOYMENT.footerBar]) expect(text).toContain(s);
  });
});
