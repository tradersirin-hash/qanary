import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import { t, type Key } from '../copy';
import { textOf } from '../testText';
import { Roadmap } from './Roadmap';

const html = renderToStaticMarkup(<Roadmap />);
const text = textOf(html);

describe('Roadmap page', () => {
  it('shows the plan: Scan, the census, Watch, the canary and the vault, with their default phases', () => {
    for (const k of [
      'roadScanTitle', 'roadScanBody', 'roadCensusTitle', 'roadCensusBody', 'roadWatchTitle', 'roadWatchBody', 'roadCanaryTitle', 'roadCanaryBody',
      'roadVaultTitle', 'roadVaultBody', 'phaseLive', 'phaseBuilt', 'phaseDevnet', 'phasePaused',
    ] as Key[]) expect(text, k).toContain(t(k));
  });

  it('shows Funding and independence with the token note', () => {
    for (const k of ['fundingTitle', 'fundingFree', 'fundingPrizes', 'fundingGrants', 'fundingNoPaid', 'fundingAggregates', 'fundingTokenTitle', 'tokenNote'] as Key[]) {
      expect(text, k).toContain(t(k));
    }
  });

  it('sells nothing and shows no price, mint or date beyond release 1.1', () => {
    expect(text).not.toMatch(/Pricing|Subscription|Usage-based|Fixed fee|advisory fee|Qanary API|Vault Pro|Coming soon|After audit/i);
    expect(text).not.toMatch(/\b20(2[7-9]|[3-9]\d)\b/);
    expect(html).not.toMatch(/[1-9A-HJ-NP-Za-km-z]{32,44}/);
  });
});
