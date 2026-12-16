import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import appSource from '../App.tsx?raw';
import { t } from '../copy';
import { ATLAS } from '../data/atlas';
import { PATHS } from '../lib/router';
import { addressHash } from '../lib/scanLink';
import { PAGE_META } from '../pages';
import { riskWordingHits } from '../riskWording';
import { escapeRe, textOf, wordsOf } from '../testText';
import { Atlas, CheckResult } from './Atlas';
import { sharedPrograms, SINCE, type Check } from './atlasFacts';
import atlasSource from './Atlas.tsx?raw';

const HTML = renderToStaticMarkup(<Atlas />);
const TEXT = textOf(HTML);
const SECTIONS = ['atlas-shared', 'atlas-lookup', 'atlas-changes', 'atlas-keys', 'atlas-limits'];
/** The markup of one part of the page: from its id to the next part's. */
const part = (id: string) => {
  const next = SECTIONS[SECTIONS.indexOf(id) + 1];
  return HTML.slice(HTML.indexOf(`<section id="${id}"`), next ? HTML.indexOf(`<section id="${next}"`) : undefined);
};
const CARDS = part('atlas-shared').split('<article ').slice(1);
const ENTRIES = part('atlas-lookup').split('<details ').slice(1);

describe('Atlas', () => {
  it('shows its five parts in order, each with a heading a link to it can focus', () => {
    const at = SECTIONS.map((id) => HTML.indexOf(`<section id="${id}"`));
    expect(at).toEqual([...at].sort((a, b) => a - b));
    for (const id of SECTIONS) expect(HTML, id).toMatch(new RegExp(`<h2 id="${id}-heading" tabindex="-1"`));
  });

  it('states the totals of the data, the slot and the time of the read', () => {
    const n = ATLAS.totals;
    for (const [value, foot] of [
      [`${n.protocols_using_another_teams_program} of ${n.protocols}`, t('atlasFootAnother')],
      [`${n.programs_used_by_several_protocols} of ${n.programs}`, t('atlasFootShared')],
      [`${n.signer_keys_on_several_groups} of ${n.signer_keys}`, t('atlasFootKeys')],
      [`${n.programs_redeployed} of ${n.programs}`, t('atlasFootRedeployed', { since: SINCE })],
    ]) expect(TEXT).toContain(`${value}${foot}`);
    expect(TEXT).toContain(`slot ${ATLAS.slot.toLocaleString('en-US')}`);
    expect(TEXT).toContain(t('atlasContext'));
  });

  it('carries no score, rating, ranking or risk label, and claims no post-quantum safety', () => {
    expect(riskWordingHits(wordsOf(HTML))).toEqual([]);
    expect(TEXT).not.toMatch(/\b(dangerous|unsafe|weakest|insecure|at risk|quantum[- ](safe|secure|proof|resistant))\b/i);
  });

  it('puts no red, orange or amber on the page', () => expect(HTML).not.toMatch(/(red|rose|orange|amber|yellow)-\d|-(danger|caution|beak)\b/));

  it('gives no id twice and no protocol an id another page uses', () => {
    const ids = [...HTML.matchAll(/ id="([^"]+)"/g)].map((m) => m[1]);
    expect(new Set(ids).size).toBe(ids.length);
    const taken = [...Object.values(PAGE_META).flatMap((m) => [m.heading, m.heading.replace(/-title$/, '')]), ...[...appSource.matchAll(/\bid="([^"]+)"/g)].map((m) => m[1])];
    for (const p of ATLAS.protocols) expect(taken, p.slug).not.toContain(p.slug);
  });
});

describe('shared program cards', () => {
  const shared = sharedPrograms();

  it('come in the order of the data and name the program, its controller and every protocol that relies on it', () => {
    expect(CARDS).toHaveLength(shared.length);
    shared.forEach(({ program, protocols }, i) => {
      const card = textOf(CARDS[i]);
      const c = program.control;
      for (const text of [program.label, t('atlasApprove', { m: c.threshold!, n: c.voters! }), t('atlasRely', { n: protocols.length }), ...protocols.map((p) => p.protocol.name)])
        expect(card, program.label).toContain(text);
      for (const { protocol } of protocols) expect(CARDS[i]).toContain(`href="${PATHS.atlas}#${protocol.slug}"`);
      expect(card.includes(t('atlasNoRunner')), program.label).toBe(!protocols.some((p) => p.runs));
    });
  });

  it('draw one dot per member that can vote, filled up to the threshold, and hide them from screen readers', () => {
    shared.forEach(({ program: { control: c, label } }, i) => {
      const dots = CARDS[i].match(/<span aria-hidden="true" class="mt-2 flex flex-wrap gap-1">(.*?)<\/span><\/span>/)![0];
      expect(dots.match(/rounded-full/g), label).toHaveLength(c.voters!);
      expect(dots.match(/bg-fg/g), label).toHaveLength(c.threshold!);
    });
  });

  it('offer a check on chain and open the scanner on that program', () => {
    shared.forEach(({ program }, i) => {
      expect(textOf(CARDS[i])).toContain(t('atlasCheck'));
      expect(CARDS[i]).toContain(`href="${PATHS.home}${addressHash(program.id)}"`);
    });
  });

  it('load the chain SDK only when a check runs', () => {
    expect(atlasSource).toContain("await import('../lib/solana')");
    expect(atlasSource).not.toMatch(/^import (?!type).*lib\/solana'/m);
  });
});

describe('the result of a check', () => {
  const facts: Check['facts'] = [
    { label: 'upgradeAuthority', state: 'same', before: 'AAAA…BBBB', now: 'AAAA…BBBB' },
    { label: 'atlasApprovals', state: 'differs', before: '4 of 7', now: '5 of 7' },
  ];
  const check = (c: Partial<Check>): Check => ({ result: 'differs', facts, slot: 481_999_614n, at: Date.UTC(2026, 11, 16, 0, 4), ...c });
  const show = (c: Check | 'failed') => textOf(renderToStaticMarkup(<CheckResult check={c} />));

  it('says what differs, with the slot and the time of the read', () => {
    const text = show(check({}));
    expect(text).toContain(t('atlasCheckDiffers'));
    expect(text).toContain('5 of 7 now, 4 of 7 on this card');
    expect(text).toContain('Read at slot 481,999,614, 2026-12-16 00:04 UTC');
  });

  it('says when everything matches, when part was not read and when nothing was', () => {
    expect(show(check({ result: 'same', facts: [facts[0]] }))).toContain(t('atlasCheckSame'));
    expect(show(check({ result: 'partial' }))).toContain(t('atlasCheckPartial'));
    for (const c of ['failed', check({ result: 'not_read', facts: [] })] as const) {
      expect(show(c)).toContain(t('atlasCheckFailed'));
      expect(show(c)).not.toContain(t('atlasCheckSame'));
    }
  });
});

describe('protocol entries', () => {
  it('list every protocol once in alphabetical order, with its slug as the id a link opens', () => {
    expect(ENTRIES.map((e) => e.match(/^id="([^"]+)"/)![1])).toEqual(ATLAS.protocols.map((p) => p.slug));
    const names = ATLAS.protocols.map((p) => p.name.toLowerCase());
    expect(names).toEqual([...names].sort());
    expect(part('atlas-lookup')).not.toContain('<li hidden');
  });

  it('show every program with its label, whose it is, its explorer link and a link to Scan', () => {
    ATLAS.protocols.forEach((p, i) => {
      const text = textOf(ENTRIES[i]);
      for (const { id } of p.programs) {
        expect(text).toContain(ATLAS.programs.find((x) => x.id === id)!.label);
        expect(ENTRIES[i]).toContain(`https://solscan.io/account/${id}`);
        expect(ENTRIES[i]).toContain(`href="${PATHS.home}${addressHash(id)}"`);
      }
      const count = (key: 'atlasOwn' | 'atlasUses') => text.split(t(key)).length - 1;
      expect([count('atlasOwn'), count('atlasUses')], p.name).toEqual([p.programs.filter((x) => x.relation === 'own').length, p.programs.filter((x) => x.relation === 'uses').length]);
    });
  });

  it('mark every inferred controller, and no other', () => {
    const inferred = (slug: string) => ATLAS.protocols.find((p) => p.slug === slug)!.programs.some((x) => ATLAS.programs.find((y) => y.id === x.id)!.control.evidence === 'inferred');
    ATLAS.protocols.forEach((p, i) => expect(textOf(ENTRIES[i]).includes(t('atlasInferred')), p.name).toBe(inferred(p.slug)));
  });
});

describe('changes, keys and limits', () => {
  it('states the counts before the list', () => {
    const text = textOf(part('atlas-changes'));
    const n = ATLAS.totals;
    for (const line of [
      t('atlasChangesPrograms', { n: n.programs_redeployed, total: n.programs }),
      t('atlasChangesAuthorities', { n: n.programs_with_a_new_authority }),
      t('atlasChangesSigners', { n: n.groups_with_changed_signers }),
    ]) expect(text).toContain(line);
  });

  it('gives the state of the PQ Key Registry with the date it was checked, links it, and keeps registration apart from protection', () => {
    const html = part('atlas-keys');
    expect(html).toContain('href="https://github.com/solana-program/pq-key-registry"');
    expect(html).toContain(`href="${PATHS.qday}"`);
    const text = textOf(html);
    expect(text).toMatch(/a demo.*unaudited.*no mainnet program address yet.*16 December 2026/i);
    expect(text).toContain('a multisig vault included, cannot register there');
    expect(text).toContain(t('atlasRegistryVsProtection'));
  });

  it('says "None" for post-quantum signers only while every signer key is an Ed25519 key', () => {
    const { signer_keys: n, signer_keys_ed25519: ed } = ATLAS.totals;
    expect(textOf(part('atlas-keys')).includes(t('atlasKeysPqNoneNote'))).toBe(n === ed);
  });

  it('links related work, the method and the script', () => {
    const html = part('atlas-limits');
    for (const end of ['https://solgov.xyz', '/docs/atlas.md', '/app/scripts/atlas.mjs']) expect(html).toMatch(new RegExp(`href="[^"]*${escapeRe(end)}"`));
  });
});
