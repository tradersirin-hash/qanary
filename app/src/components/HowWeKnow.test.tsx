import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import scanDocRaw from '../../../docs/scan.md?raw';
import { t, type Key } from '../copy';
import { REPO_URL } from '../lib/links';
import { textOf } from '../testText';
import { HowItWorks } from './HowItWorks';
import { HOW_WE_KNOW, HowWeKnow } from './HowWeKnow';

const html = renderToStaticMarkup(<HowWeKnow />);
const section6 = scanDocRaw.replace(/\r\n/g, '\n').split('## 6. Evidence levels')[1].split('\n## 7.')[0];
const docWords = [...section6.matchAll(/^\| ([a-z -]+) \| /gm)].map((m) => m[1]);

describe('How we know', () => {
  it('explains exactly the four evidence words of docs/scan.md section 6', () =>
    expect([...docWords].sort()).toEqual([t('evVerified'), t('evInferred'), t('evNotIdentified'), t('evNotRead')].sort()));

  it('shows each word as a Scan result shows it', () => {
    const text = textOf(html);
    for (const w of [t('evVerified'), t('evController', { level: t('evVerified') }), t('evController', { level: t('evNotIdentified') }), t('evNotRead'), t('evInferred')]) {
      expect(text).toContain(w);
    }
    for (const k of ['knowVerified', 'knowControllerVerified', 'knowNotIdentified', 'knowNotRead', 'knowInferred', 'knowCensus', 'knowNoPq'] as Key[]) {
      expect(text).toContain(t(k));
    }
  });

  it('links the full explanation', () => {
    if (REPO_URL) expect(html).toContain(`href="${REPO_URL}/blob/main/docs/scan.md"`);
  });

  it('sits on the How it works page', () => expect(renderToStaticMarkup(<HowItWorks />)).toContain(`id="${HOW_WE_KNOW}"`));

  it('can be the target of a link: the section names its heading, and the heading takes focus', () => {
    expect(HOW_WE_KNOW).toBe('how-we-know');
    expect(html).toMatch(/^<section id="how-we-know" aria-labelledby="know-title"/);
    expect(html).toMatch(/<h2 id="know-title" tabindex="-1" class="[^"]*focus:outline-hidden/);
  });
});
