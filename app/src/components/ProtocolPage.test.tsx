// A protocol's own page and the Weekly, rendered from the data of the site.
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import { t } from '../copy';
import { ATLAS, PROGRAMS, protocolsOn, type Protocol } from '../data/atlas';
import { HISTORY, historyOf, type Period } from '../data/history';
import { ISSUES } from '../data/weekly';
import { longDate } from '../lib/format';
import { riskWordingHits } from '../riskWording';
import { textOf, wordsOf } from '../testText';
import { controlBlocks, runnerOf } from './atlasFacts';
import { programName } from './atlasMap';
import { ChangeRows, programOf } from './ChangeRecords';
import { ProtocolPage } from './ProtocolPage';
import { byTeam, farReaching, Weekly } from './Weekly';

const page = (p: Protocol) => renderToStaticMarkup(<ProtocolPage slug={p.slug} />);
const section = (html: string, id: string) => html.slice(html.indexOf(`<section id="${id}"`)).split(/<section id="(?!$)/)[1] ?? '';
const links = (html: string) => [...html.matchAll(/href="\/protocol\/([a-z0-9-]+)"/g)].map((m) => m[1]);

describe.each(ATLAS.protocols.map((p) => [p.name, p] as const))('the page of %s', (name, protocol) => {
  const html = page(protocol);

  it('names the protocol in its h1 and shows each of its programs under who can upgrade it', () => {
    expect(textOf(html.match(/<h1 [^>]*>(.*?)<\/h1>/)![1])).toBe(name);
    const upgrades = section(html, 'protocol-upgrades');
    for (const { id } of protocol.programs) expect(upgrades, id).toContain(`/account/${id}"`);
    expect(upgrades.match(/<h3 /g)).toHaveLength(controlBlocks(protocol).length);
  });

  it('lists every recorded change of its programs, and none of another protocol', () => {
    const changed = section(html, 'protocol-history');
    const rows = historyOf(protocol).flatMap((p) => [...p.authorities.map((c) => c.program), ...p.multisigs.map(programOf), ...p.redeployed.map((c) => c.program)]);
    expect(changed.match(/class="q-record /g)?.length ?? 0).toBe(rows.length);
    for (const id of rows) expect(textOf(changed)).toContain(programName(PROGRAMS.get(id)!));
  });

  it('links to the pages of the protocols that share its programs', () => {
    const others = new Set(protocol.programs.flatMap((x) => protocolsOn(x.id)).filter((p) => p !== protocol).map((p) => p.slug));
    expect(new Set(links(section(html, 'protocol-map')))).toEqual(others);
  });

  it('rates nothing, says that a change is no problem by itself and that the page is not one of the protocol', () => {
    expect(riskWordingHits(wordsOf(html))).toEqual([]);
    expect(textOf(html)).toContain(t('protocolHistorySub'));
    expect(textOf(html)).toContain(t('protocolIndependent', { protocol: name }));
    expect(html).not.toMatch(/undefined|NaN|\{\w+\}/);
  });
});

it('an unknown slug renders nothing', () => expect(renderToStaticMarkup(<ProtocolPage slug="nobody" />)).toBe(''));

describe.each(ISSUES.map((i) => [i.number, i] as const))('issue %i of Qanary Weekly', (_, issue) => {
  const { period } = issue;
  const html = renderToStaticMarkup(<Weekly slug={issue.slug} />);
  const text = textOf(html);

  it('names each redeployed program once under the team that runs it', () => {
    const teams = byTeam(period.redeployed);
    expect(teams.flatMap((x) => x.items).map((x) => x.program).sort()).toEqual(period.redeployed.map((x) => x.program).sort());
    for (const { protocol, items } of teams) for (const x of items) expect(runnerOf(x.program), x.program).toBe(protocol);
    expect(section(html, 'weekly-programs').match(/class="q-record-name"/g) ?? []).toHaveLength(period.redeployed.length);
  });

  it('puts a change under the shared ones only when a protocol relies on the program without running it', () => {
    const far = farReaching(period);
    for (const x of [...far.redeployed, ...far.authorities]) expect(ATLAS.protocols.some((p) => p.programs.some((y) => y.id === x.program && y.relation === 'uses')), x.program).toBe(true);
    const left = period.redeployed.filter((x) => !far.redeployed.includes(x));
    for (const x of left) expect(ATLAS.protocols.some((p) => p.programs.some((y) => y.id === x.program && y.relation === 'uses')), x.program).toBe(false);
  });

  it('states its dates and slots, and that a change is not a security problem by itself', () => {
    for (const part of [longDate(period.from), longDate(period.to), period.from_slot.toLocaleString('en-US'), t('weeklyNotice'), t('weeklyHowOnce')]) expect(text).toContain(part);
    expect(riskWordingHits(wordsOf(html))).toEqual([]);
    expect(html).not.toMatch(/undefined|NaN|\{\w+\}/);
  });
});

describe('a period without changes', () => {
  it('shows no empty list', () => {
    const quiet: Period = { ...HISTORY[0], redeployed: [], authorities: [], multisigs: [] };
    expect(farReaching(quiet)).toEqual({ redeployed: [], authorities: [], multisigs: [] });
    expect(byTeam(quiet.redeployed)).toEqual([]);
    expect(renderToStaticMarkup(<ChangeRows {...quiet} />)).toBe('<ul></ul>');
  });
});
