import type { Address } from '@solana/kit';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import appSource from '../App.tsx?raw';
import canarySource from '../canary/canary.js?raw';
import { t } from '../copy';
import { ATLAS } from '../data/atlas';
import { PQ, PQ_HISTORY } from '../data/pq';
import { longDate } from '../lib/format';
import type { Authority, SolanaReport } from '../lib/solana';
import { NAV } from '../pages';
import { textOf } from '../testText';
import { Overview } from './Overview';
import { PqDashboard, ring } from './PqDashboard';
import { cardFacts, reportTitle } from './report';
import { cardText } from './ShareCard';
import { SiteHeader } from './SiteHeader';
import { Watch } from './Watch';
import CONTROLLERS from '../data/controllers.json';
import EXAMPLE from '../data/watch-example.json';
import { WhatChanged } from './WhatChanged';

const KEY = { address: 'BJE5MMbqXjVwjAF7oxwPYXnTXDyspzZyt4vwenNw5ruG' as Address, kind: 'exposed' } as Authority;
const READ = { slots: { min: 466_443_963n, max: 466_443_965n }, at: Date.UTC(2026, 10, 23, 14, 5), rpcHost: 'h', jupiter: 'none' } as const;
const program = (address: string, control: Authority | null | undefined): SolanaReport => ({ address: address as Address, read: READ, kind: 'program', control }) as SolanaReport;

describe('the header', () => {
  it('links every page once, also while the More menu is closed, and marks the open one', () => {
    const html = renderToStaticMarkup(<SiteHeader route="vault" onHome={() => {}} />);
    const links = [...html.matchAll(/<li><a [^>]*href="([^"]+)"/g)].map((m) => m[1]);
    expect(links).toHaveLength(NAV.length);
    expect(new Set(links).size).toBe(NAV.length);
    expect(html.match(/aria-current="page"/g)).toHaveLength(1);
    // A phone shows the pages of More in its one menu, so the list must not carry the hidden attribute, which no style can lift.
    expect(html).not.toContain('hidden=""');
    // The page stands in More, so More is marked too.
    expect(html).toContain('data-current=""');
  });
});

describe('the counts on the home page', () => {
  it('are those of the Atlas, with the day they were read', () => {
    const text = textOf(renderToStaticMarkup(<Overview />));
    const n = ATLAS.totals;
    for (const value of [n.protocols, n.programs, n.signer_keys, n.programs_used_by_several_protocols]) expect(text).toContain(String(value));
    expect(text).toContain(t('overviewRead', { date: longDate(ATLAS.read_at) }));
  });
});

describe('the canary', () => {
  it('moves faster while the form scans, and its picture loads after the page', () => {
    expect(canarySource).toContain("closest('[data-scanning]')");
    expect(appSource).toContain("data-scanning={loading ? '' : undefined}");
    expect(appSource).not.toMatch(/canary\/(QanaryCanary|canary\.js)/);
  });

  it('asks for nothing from another host', () => expect(canarySource).not.toMatch(/https?:|fetch\(|new Image|eval\(|new Function/));
});

describe('the share card', () => {
  it('states the control, the approvals and the signatures of a program, with the slot and a link that reads it again', () => {
    const report = program(ATLAS.programs[0].id, KEY);
    expect(cardFacts(report)).toEqual([
      ['cardControl', t('ctlSingleKey')],
      ['cardApprovals', t('cardOneKey')],
      ['cardSignatures', t('repEd25519')],
    ]);
    const text = cardText(report);
    expect(text.split('\n')[0]).toBe(reportTitle(report));
    expect(text).toContain(t('cardRead', { date: '23 November 2026', slot: '466,443,965' }));
    expect(text).toContain(`https://qanary.xyz/#a=${report.address}`);
  });

  it('gives no number of approvals where the read has none', () => {
    for (const control of [null, undefined]) expect(cardFacts(program(ATLAS.programs[0].id, control)).map(([label]) => label)).toEqual(['cardControl', 'cardSignatures']);
  });

  it('says it when one key can change the number of approvals', () => {
    const members = [0, 1, 2, 3].map((index) => ({ address: KEY!.address, kind: 'exposed', initiate: true, vote: index > 0, execute: true }));
    const controller = { type: 'squads_v4', program: KEY!.address, multisig: KEY!.address, role: 'vault', index: 0, threshold: 2, members, memberKeys: 2, timeLockSeconds: 0, found: { source: 'account' } };
    const facts = (configAuthority: unknown) => cardFacts(program(ATLAS.programs[0].id, { address: KEY!.address, kind: 'pda', controller: { ...controller, configAuthority } } as unknown as Authority));
    expect(facts(null)[1]).toEqual(['cardApprovals', t('censusOf', { n: 2, total: 3 })]);
    expect(facts(KEY)[1]).toEqual(['cardApprovals', t('cardConfigKey', { n: 2, total: 3 })]);
  });

  it('rates nothing', () => {
    for (const control of [KEY, null, undefined]) expect(cardText(program(ATLAS.programs[0].id, control))).not.toMatch(/risk|unsafe|\bsafe\b|danger|score|critical|vulnerab/i);
  });
});

describe('the migration dashboard', () => {
  const html = renderToStaticMarkup(<PqDashboard />);

  it('splits its ring into parts that fill it', () => {
    expect(ring([['dashEd', 3, '#111'], ['dashNoKey', 1, '#222']], 4)).toBe('conic-gradient(#111 0.00% 75.00%, #222 75.00% 100.00%)');
    const { total, ...parts } = PQ.programs;
    expect(Object.values(parts).reduce((a, b) => a + b)).toBe(total);
    expect(PQ.keys.ed25519_key + PQ.keys.pq_account + PQ.keys.other_address).toBe(PQ.keys.total);
  });

  it('lists every measurement, the newest first', () => {
    const days = [...html.matchAll(/<p class="q-feature">([^<]+)<\/p>/g)].map((m) => m[1]);
    expect(days).toEqual([...PQ_HISTORY].reverse().map((r) => longDate(r.read_at)));
  });

  it('names no protocol and no address', () => {
    for (const p of ATLAS.protocols) expect(textOf(html)).not.toContain(p.name);
    expect(html).not.toMatch(/[1-9A-HJ-NP-Za-km-z]{32,44}/);
  });
});

describe('what changed, on the Readiness page', () => {
  it('counts what the Atlas counts', () => {
    const text = textOf(renderToStaticMarkup(<WhatChanged />));
    const n = ATLAS.totals;
    for (const [label, value] of [['chgRedeployed', n.programs_redeployed], ['chgAuthorities', n.programs_with_a_new_authority], ['chgSigners', n.groups_with_changed_signers], ['chgShared', n.signer_keys_on_several_groups]] as const)
      expect(text).toContain(`${value}${t(label)}`);
  });
});

describe('the Watch page', () => {
  const html = renderToStaticMarkup(<Watch />);

  it('opens empty with three programs to begin with, and calls the bot a closed beta', () => {
    expect(html.match(/aria-pressed="false"/g)).toHaveLength(3);
    const text = textOf(html);
    expect(text).toContain(t('listEmptyTitle'));
    expect(text).toContain(t('botStatus'));
    // The invite is given by hand; the page must not carry it.
    expect([...html.matchAll(/t\.me\/([A-Za-z]+\?start=[^"]*)"/g)].map((m) => m[1])).toEqual(['QanaryWatchBot?start=request', 'QanaryWatchBot?start=list']);
  });

  it('shows both sample messages whole, as made up, and links nothing in them', () => {
    const text = textOf(html);
    for (const lines of [EXAMPLE.alert, EXAMPLE.weekly]) for (const line of lines) expect(text).toContain(textOf(line.map((p) => p.text).join('')));
    expect(text).toContain(t('botSampleNote'));
    const [, samples] = html.split('class="q-samples"');
    expect(samples.slice(0, samples.lastIndexOf('</figure>'))).not.toContain('<a ');
    // No address of a real protocol, program or multisig.
    const shown = new Set(JSON.stringify(EXAMPLE).match(/[1-9A-HJ-NP-Za-km-z]{43,44}/g));
    for (const address of shown) expect(JSON.stringify([ATLAS, CONTROLLERS])).not.toContain(address);
    expect(shown.size).toBe(3);
  });
});
