import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it, vi } from 'vitest';
import type { Atlas as GuideAtlas } from '../../../docs/developers/examples/atlas.ts';
import { explorerRows, walletNotice } from '../../../docs/developers/examples/describe.ts';
import quickstartFile from '../../../docs/developers/examples/quickstart.ts?raw';
import atlasFile from '../data/atlas.json?raw';
import { badge, htmlCode, markdownCode, summarize } from '../badge/badge';
import { t } from '../copy';
import { ATLAS } from '../data/atlas';
import { textOf } from '../testText';
import { Developers } from './Developers';
import { NotFound } from './NotFound';

vi.mock('../data/listed', async (load) => {
  const real = await load<typeof import('../data/listed')>();
  const LISTED = [...real.LISTED, { slug: 'gone-protocol', name: 'Gone Protocol' }];
  return { ...real, LISTED, retiredProtocol: (slug: string, current: readonly { slug: string }[]) => (current.some((p) => p.slug === slug) ? null : (LISTED.find((p) => p.slug === slug) ?? null)) };
});

const html = renderToStaticMarkup(<Developers />);
const text = textOf(html);
const unescape = (s: string) => s.replace(/&quot;/g, '"').replace(/&#x27;/g, "'").replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&amp;/g, '&');

describe('the Developers page', () => {
  it('opens on the Sanctum shield, with its code to copy', () => {
    const s = summarize(ATLAS, 'sanctum')!;
    expect(unescape(html)).toContain(htmlCode(s, 'shield', 'auto'));
    expect(unescape(html)).toContain(markdownCode(s, 'shield', 'auto'));
    expect(text).toContain(s.sentence);
    // The previews are the badges themselves, drawn in the page from the same code as the files: the shield, and the
    // compact shield its HTML shows on a narrow screen, on a light and on a dark page.
    const previews = [...html.matchAll(/<img src="(data:image\/svg\+xml[^"]*)"/g)].map((m) => decodeURIComponent(unescape(m[1])));
    expect(previews).toEqual(
      [false, true].flatMap((dark) => ['shield', 'compact'].map((d) => `data:image/svg+xml;charset=utf-8,${badge(d as 'shield' | 'compact', dark ? 'dark' : 'light', s, ATLAS)}`)),
    );
    expect(text).toContain(t('devNarrow', { width: 480 }));
  });

  it("shows the guide's quick start as it is in the guide", () => {
    const file = quickstartFile.replace(/\r\n/g, '\n').trimEnd();
    expect(unescape(html)).toContain(file);
  });

  it('shows in the wallet and explorer frames what describe.ts writes', () => {
    const atlas = ATLAS as unknown as GuideAtlas;
    const first = ATLAS.programs.find((p) => unescape(html).includes(`explorer.example/program/${p.id}`))!;
    for (const line of walletNotice(atlas, [first.id]).slice(1, -1)) expect(unescape(html)).toContain(line.trim().replace(/^Who can change it: /, ''));
    // Under the title "Who can change this program" the wallet frame does not ask the question again.
    expect(text).toContain(t('devWalletBlock'));
    expect(text).not.toContain('Who can change it:');
    for (const [label, value] of explorerRows(atlas, first.id)!) {
      expect(unescape(html)).toContain(label);
      expect(unescape(html)).toContain(value);
    }
  });

  it('states the size of the published file, the Atlas as JSON.stringify writes it', () => {
    const lf = atlasFile.replace(/\r\n/g, '\n');
    expect(text).toContain(t('devFileFormatValue', { kb: Math.round(new TextEncoder().encode(lf).length / 1000) }));
  });

  it('links each part from the top of the page', () => {
    for (const id of ['developers-badge', 'developers-integration', 'developers-docs']) {
      expect(html).toContain(`href="/developers#${id}"`);
      expect(html).toContain(`id="${id}"`);
    }
  });
});

describe('the old page of a protocol that left the Atlas', () => {
  it('says the protocol is no longer listed, and links to the Atlas', () => {
    const page = textOf(renderToStaticMarkup(<NotFound pathname="/protocol/gone-protocol" />));
    expect(page).toContain(t('devRetiredTitle', { protocol: 'Gone Protocol' }));
    expect(page).toContain(t('devRetiredLink'));
    expect(page).not.toContain(t('notFoundTitle'));
  });

  it('keeps the plain not-found page for any other path', () => {
    for (const path of ['/protocol/never-listed', '/nothing-here']) expect(textOf(renderToStaticMarkup(<NotFound pathname={path} />))).toContain(t('notFoundTitle'));
  });
});
