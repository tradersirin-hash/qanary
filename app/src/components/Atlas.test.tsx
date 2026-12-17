import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import indexHtml from '../../index.html?raw';
import appSource from '../App.tsx?raw';
import { KEYS, t } from '../copy';
import { ATLAS, PROGRAMS } from '../data/atlas';
import { FOLLOW } from '../data/follow';
import { WATCH_BOT } from '../lib/links';
import { PATHS } from '../lib/router';
import { addressHash } from '../lib/scanLink';
import { cardHtml, PAGE_CARDS } from '../pageCards';
import { PAGE_META } from '../pages';
import { riskWordingHits } from '../riskWording';
import { escapeRe, textOf, wordsOf } from '../testText';
import { Atlas, CheckResult, FollowBlock, FollowNote, ProtocolEntry } from './Atlas';
import { approvalNotes, COMPARED, followText, sharedPrograms, SINCE, type Check } from './atlasFacts';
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
const entryOf = (slug: string) => ENTRIES[ATLAS.protocols.findIndex((p) => p.slug === slug)];
/** The source of one function of Atlas.tsx. There is no DOM here, so what only a click or a key shows is read from it. */
const SOURCE = atlasSource.replace(/\r\n/g, '\n');
const fn = (name: string) => SOURCE.match(new RegExp(`\\n(?:export )?function ${name}\\([\\s\\S]*?\\n\\}\\n`))![0];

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
      [`${n.signer_keys_on_several_groups} of ${n.signer_keys}`, t('atlasFootKeys', { within: n.signer_keys_on_several_groups - n.signer_keys_across_protocols })],
      [`${n.programs_redeployed} of ${COMPARED}`, t('atlasFootRedeployed', { since: SINCE })],
    ]) expect(TEXT).toContain(`${value}${foot}`);
    expect(TEXT).toContain(`slot ${ATLAS.slot.toLocaleString('en-US')}`);
    expect(TEXT).toContain(t('atlasContext'));
  });

  it('says which facts are read from the chain and which come from the list, and when each read was made', () => {
    expect(t('atlasContext')).toMatch(/read from the chain\. Which protocol runs or uses which program comes from Qanary's December list/);
    const limits = textOf(part('atlas-limits'));
    expect(limits).toContain(`slot ${ATLAS.slot.toLocaleString('en-US')}. The signer keys were read again at or after slot ${ATLAS.members_slot.toLocaleString('en-US')}.`);
    expect(limits).toContain(`${ATLAS.totals.protocols} DeFi protocols: the largest by Solana TVL on DefiLlama for which an official source names the programs, without centralized exchanges`);
    expect(textOf(part('atlas-keys'))).toContain('with or without a vote');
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

  it('name each check button after its program for a screen reader, beside the text it shows', () => {
    shared.forEach(({ program }, i) => {
      expect(CARDS[i]).toMatch(new RegExp(`<h3 id="shared-${program.id}"`));
      expect(CARDS[i].match(/<button [^>]*aria-describedby="([^"]+)"/)![1]).toBe(`shared-${program.id}`);
    });
  });

  it('say who else can change the multisig, when someone can', () => {
    expect(fn('SharedCard')).toContain('const notes = approvalNotes(c);');
    expect(fn('SharedCard')).toContain('items={notes}');
    shared.forEach(({ program }, i) => {
      for (const note of approvalNotes(program.control)) expect(textOf(CARDS[i]), program.label).toContain(note);
    });
  });

  it('run the check of their own program on a press, and keep the focus on the button while it reads', () => {
    expect(fn('SharedCard')).toContain('<LiveCheck program={program} title={title} />');
    const check = fn('LiveCheck');
    expect(check).toContain('onClick={() => void run()}');
    expect(check).toContain('await checkProgram(program, program.control.group ? GROUPS.get(program.control.group)! : null, readProgram, abort)');
    expect(check).toContain('setState(result)');
    // A disabled button loses the focus. This one says that it is busy and ignores a second press.
    expect(check).toContain('if (running.current) return;');
    expect(check).toContain('aria-disabled={reading || undefined}');
    expect(check).not.toMatch(/\sdisabled=|loading=/);
    // The start of the read is announced too.
    expect(check).toMatch(/<div role="status">\n\s+\{reading && <span className="sr-only">\{t\('atlasChecking'\)\}<\/span>\}/);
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

  it('says in words whether the signer keys are the same set, or why they were not compared', () => {
    const line = (f: Pick<Check['facts'][number], 'state' | 'now'>) => show(check({ facts: [{ label: 'atlasStatKeys', before: t('atlasCheckKeysOther', { n: 10 }), ...f }] }));
    expect(line({ state: 'same', now: t('atlasCheckKeysSame', { n: 10 }) })).toContain('Signer keys:the same 10 keys');
    expect(line({ state: 'differs', now: '10' })).toContain('Signer keys:10 now, a different set of 10 on this card');
    expect(line({ state: 'not_read', now: t('authNotRead') })).toContain('Signer keys:Not read');
    expect(line({ state: 'not_compared', now: t('atlasCheckKeysNone') })).toContain('Signer keys:not compared, since this card shows no multisig');
  });

  it('says when everything matches, when part was not read and when nothing was', () => {
    expect(show(check({ result: 'same', facts: [facts[0]] }))).toContain(t('atlasCheckSame'));
    // It speaks of what it compared.
    expect(t('atlasCheckSame')).toContain('compared');
    expect(show(check({ result: 'partial' }))).toContain(t('atlasCheckPartial'));
    for (const c of ['failed', check({ result: 'not_read', facts: [] })] as const) {
      expect(show(c)).toContain(t('atlasCheckFailed'));
      expect(show(c)).not.toContain(t('atlasCheckSame'));
      // Nothing was read, so there is no slot it was read at.
      expect(show(c)).not.toContain('Read at slot');
    }
  });
});

describe('links to Scan', () => {
  it('open the scanner without reloading the page, which would drop an open vault', () => {
    expect(fn('ScanLink')).toMatch(/return \(\n\s+<Link\n\s+to=\{`\$\{PATHS\.home\}\$\{addressHash\(program\.id\)\}`\}/);
  });

  it('are named by the text they show, then the program', () => {
    const links = [...HTML.matchAll(/<a [^>]*href="\/#a=([^"]+)"[^>]*>(.*?)<\/a>/g)].map(([tag, id, inner]) => ({ id, name: tag.match(/^[^>]*aria-label="([^"]+)"/)?.[1] ?? textOf(inner) }));
    expect(links.length).toBeGreaterThan(ATLAS.programs.length);
    for (const { name } of links) expect(name).toMatch(new RegExp(`^(${t('atlasOpenScan')}|${t('mapReport')}): .`));
  });
});

describe('the filter', () => {
  it('hides the entries it leaves out, and a link to an entry clears it first', () => {
    const p = ATLAS.protocols[0];
    expect(renderToStaticMarkup(<ProtocolEntry protocol={p} hidden />)).toMatch(/^<li hidden="">/);
    expect(renderToStaticMarkup(<ProtocolEntry protocol={p} hidden={false} />)).toMatch(/^<li>/);
    expect(SOURCE).toContain('const shown = new Set(matchProtocols(filter));');
    expect(SOURCE).toContain('<ProtocolEntry key={p.slug} protocol={p} hidden={!shown.has(p)} />');
    expect(SOURCE).toContain("const clearFilter = () => flushSync(() => setFilter(''));");
    expect(SOURCE.match(/onOpen=\{clearFilter\}/g)).toHaveLength(2);
    for (const name of ['SharedCard', 'ChangeRow']) expect(fn(name)).toMatch(/<Link\s+to=\{`\$\{PATHS\.atlas\}#\$\{protocol\.slug\}`\}\s+onClick=\{onOpen\}/);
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

  it('count the programs other teams run, without giving two of them to one team', () => {
    ATLAS.protocols.forEach((p, i) => {
      const summary = textOf(ENTRIES[i].slice(0, ENTRIES[i].indexOf('</summary>')));
      const used = p.programs.filter((x) => x.relation === 'uses').length;
      const line = used === 0 ? null : used === 1 ? '1 run by another team' : `${used} run by other teams`;
      if (line) expect(summary.endsWith(line), p.name).toBe(true);
      else expect(summary, p.name).not.toContain('run by');
    });
  });

  it('say nothing about a same or new upgrade authority on a program that has none or no earlier read, and leave no empty line for it', () => {
    const withAuthority = (p: { programs: { id: string }[] }) =>
      p.programs.filter((x) => PROGRAMS.get(x.id)!.authority !== null && PROGRAMS.get(x.id)!.changes !== null).length;
    ATLAS.protocols.forEach((p, i) => {
      const lines = textOf(ENTRIES[i]).split(/(?:Same|New) upgrade authority /).length - 1;
      expect(lines, p.name).toBe(withAuthority(p));
      expect(ENTRIES[i], p.name).not.toMatch(/<p[^>]*><\/p>/);
    });
    expect(ATLAS.programs.some((p) => p.authority === null)).toBe(true);
  });

  it('are headings a screen reader can move between, with who can upgrade the programs one level below', () => {
    ATLAS.protocols.forEach((p, i) => {
      const headings = [...ENTRIES[i].matchAll(/<h([2-6])[^>]*>(.*?)<\/h\1>/g)].map((m) => [m[1], textOf(m[2])]);
      expect(headings[0], p.name).toEqual(['3', p.name]);
      expect(new Set(headings.slice(1).map(([level]) => level)), p.name).toEqual(new Set(['4']));
    });
  });

  it('say who has to approve behind a config authority, or that it was not determined', () => {
    expect(textOf(entryOf('drift'))).toContain(t('atlasConfigDao'));
    expect(textOf(entryOf('jito'))).toContain(t('atlasConfigPda'));
  });

  it('show the note on a protocol with its program, and open Scan on it', () => {
    const noted = ATLAS.protocols.filter((p) => p.note);
    expect(noted.map((p) => p.slug)).toContain('drift');
    for (const { slug, note } of noted) {
      expect(textOf(entryOf(slug))).toContain(note!.text);
      if (note!.program) expect(entryOf(slug)).toContain(`href="${PATHS.home}${addressHash(note!.program)}"`);
      expect(PROGRAMS.has(note!.program ?? ''), slug).toBe(false);
    }
  });

  it('keep the URL on the entry opened last, and on the one a link to Scan is followed from', () => {
    expect(SOURCE).toContain('onToggle={onEntryToggle}');
    expect(SOURCE).toContain('markPlace(entryHash(window.location.hash, entry.id, entry.open))');
    expect(fn('ScanLink')).toContain("onClick={() => markPlace(entry ? `#${entry}` : '')}");
    expect(fn('ProtocolEntry')).toContain('block={block} entry={protocol.slug}');
    expect(fn('SharedCard')).not.toContain('entry=');
    // The toggle event comes after the click, when another page may be open already: its URL is left alone.
    expect(fn('markPlace')).toContain("if (parseRoute(pathname) === 'atlas' && next !== hash) window.history.replaceState(");
  });

  it('mark every inferred controller, and no other', () => {
    const inferred = (slug: string) => ATLAS.protocols.find((p) => p.slug === slug)!.programs.some((x) => ATLAS.programs.find((y) => y.id === x.id)!.control.evidence === 'inferred');
    ATLAS.protocols.forEach((p, i) => expect(textOf(ENTRIES[i]).includes(t('atlasInferred')), p.name).toBe(inferred(p.slug)));
  });
});

describe('the Follow button', () => {
  const note = (bot: string | null = 'example_bot') => renderToStaticMarkup(<FollowNote bot={bot} />);
  const block = (slug: string, bot: string | null = 'example_bot') => renderToStaticMarkup(<FollowBlock protocol={ATLAS.protocols.find((p) => p.slug === slug)!} bot={bot} />);

  it('is not on the page while WATCH_BOT names no bot, and neither the page nor its HTML file says a word about it', () => {
    for (const p of ATLAS.protocols) expect(block(p.slug, null), p.name).toBe('');
    expect(note(null)).toBe('');
    // One in each entry, and one beside the map for the protocol it shows.
    expect(HTML.split('?start=p_').length - 1).toBe(WATCH_BOT ? ATLAS.protocols.length + 1 : 0);
    // What each text says besides its counts and names. The name a screen reader adds is nothing but such a name.
    const texts = KEYS.filter((k) => k.startsWith('atlasFollow') && k !== 'atlasFollowName').flatMap((k) => t(k).split(/\{\w+\}/)).filter((s) => s.trim());
    expect(texts.length).toBeGreaterThan(9);
    const says = (html: string) => [...texts, 'Qanary Watch', 'Telegram', 't.me/'].filter((text) => html.includes(text) || textOf(html).includes(text));
    if (!WATCH_BOT) expect(says(HTML)).toEqual([]);
    expect(says(cardHtml(indexHtml, PAGE_CARDS.find((c) => c.path === '/atlas')!))).toEqual([]);
  });

  it('stands inside each entry, between the link to its own page and the programs', () => {
    expect(fn('ProtocolEntry')).toMatch(/\n {8}<\/p>\n {8}<FollowBlock protocol=\{protocol\} \/>\n {8}\{controlBlocks\(protocol\)/);
    expect(fn('FollowBlock')).toMatch(/^\nexport function FollowBlock\(\{ protocol, bot = WATCH_BOT \}/);
  });

  it('has what holds for every protocol once, above the entries, with the limit of a chat', () => {
    expect(SOURCE).toMatch(/\n {8}<FollowNote \/>\n {8}<ul className="mt-3 space-y-2">\n {10}\{ATLAS\.protocols\.map/);
    expect(fn('FollowNote')).toMatch(/^\nexport function FollowNote\(\{ bot = WATCH_BOT \}/);
    expect(textOf(note())).toBe(t('atlasFollowNote', { limit: FOLLOW.addresses_per_chat }));
    expect(riskWordingHits(wordsOf(note()))).toEqual([]);
  });

  it('opens the bot in Telegram on the protocol, in a new tab', () => {
    for (const { slug } of ATLAS.protocols) {
      const link = block(slug).match(/<a [^>]*>/g)!;
      expect(link, slug).toHaveLength(1);
      expect(link[0], slug).toMatch(/^<a href="https:\/\/t\.me\/example_bot\?start=p_[a-z0-9-]+" target="_blank" rel="noreferrer" /);
      expect(link[0], slug).toContain(`?start=p_${slug}"`);
      // Telegram takes up to 64 characters after start=, and Watch up to 46.
      expect(`p_${slug}`.length, slug).toBeLessThanOrEqual(46);
    }
  });

  it('has a name of its own in each entry: the text it shows, the protocol, and that it opens a new tab', () => {
    const names = ATLAS.protocols.map((p) => textOf(block(p.slug).match(/<a [^>]*>(.*?)<\/a>/)![1]));
    expect(names).toEqual(ATLAS.protocols.map((p) => `Follow in Telegram: ${p.name} (opens in a new tab)`));
    expect(new Set(names).size).toBe(ATLAS.protocols.length);
    for (const p of ATLAS.protocols) for (const [svg] of block(p.slug).matchAll(/<svg [^>]*>/g)) expect(svg).toContain('aria-hidden="true"');
  });

  it('says what one follow covers, in the counts of follow.json', () => {
    const what = (slug: string) => textOf(block(slug)).match(/^.*?a Telegram bot, follows (.*?) for this entry\./)![1];
    for (const { slug } of ATLAS.protocols) expect(what(slug), slug).toBe(followText(FOLLOW.protocols[slug]!));
    // With a stake pool, without one, without a known multisig, and with one program.
    expect(what('jupiter')).toMatch(/^\d+ programs, 1 stake pool and \d+ controlling multisigs$/);
    expect(what('meteora')).toMatch(/^\d+ programs and 1 controlling multisig$/);
    expect(what('chainlink')).toMatch(/^\d+ programs$/);
    expect(what('loopscale')).toBe('1 program and 1 controlling multisig');
  });

  it('explains stake pools where there are some, with where to see them, and says when a program is left out', () => {
    const pools = ATLAS.protocols.filter((p) => FOLLOW.protocols[p.slug]!.pools > 0).map((p) => p.slug);
    const leftOut = ATLAS.protocols.filter((p) => p.programs.some((x) => PROGRAMS.get(x.id)!.authority === null)).map((p) => p.slug);
    expect(pools).toContain('jupiter');
    expect(leftOut).toContain('orca');
    expect(t('atlasFollowPoolNote', { slug: 'jupiter' })).toContain(' /list\u00a0jupiter in the bot ');
    for (const { slug } of ATLAS.protocols) {
      const lines = [...(pools.includes(slug) ? [t('atlasFollowPoolNote', { slug })] : []), ...(leftOut.includes(slug) ? [t('atlasFollowLeftOut')] : [])];
      expect(block(slug).match(/<p [^>]*>(.*?)<\/p>/g)!.slice(1).map(textOf), slug).toEqual(lines.length ? [lines.join(' ')] : []);
    }
  });

  it('keeps the rules of the page: no warning color, no risk word, no empty line', () => {
    for (const p of ATLAS.protocols) {
      expect(block(p.slug), p.name).not.toMatch(/(red|rose|orange|amber|yellow)-\d|-(danger|caution|beak)\b|<p[^>]*><\/p>/);
      expect(riskWordingHits(wordsOf(block(p.slug))), p.name).toEqual([]);
    }
  });
});

describe('changes, keys and limits', () => {
  it('states the counts before the list', () => {
    const text = textOf(part('atlas-changes'));
    const n = ATLAS.totals;
    for (const line of [
      t('atlasChangesPrograms', { n: n.programs_redeployed, total: COMPARED }),
      t('atlasChangesAuthorities', { n: n.programs_with_a_new_authority }),
      t('atlasChangesSigners', { n: n.groups_with_changed_signers }),
    ]) expect(text).toContain(line);
  });

  it('gives the state of the PQ Key Registry with the date it was checked, links it, and keeps registration apart from protection', () => {
    const html = part('atlas-keys');
    expect(html).toContain('href="https://github.com/solana-program/pq-key-registry"');
    expect(html).toContain(`href="${PATHS.qday}"`);
    const text = textOf(html);
    expect(text).toMatch(/a demo.*unaudited.*no mainnet program address yet.*17 December 2026/i);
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
