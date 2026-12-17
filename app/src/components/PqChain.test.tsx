import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import { t } from '../copy';
import { ATLAS } from '../data/atlas';
import { PQ } from '../data/pq';
import { PLAN_HISTORY, PLANS, searchDays, type PlanSearch } from '../data/pq-plans';
import { ANZA_REGISTRY_URL, CHECKED, REGISTRY_SPEC_URL } from '../data/qday';
import { longDate } from '../lib/format';
import { REGISTRY_URL } from '../lib/links';
import { riskWordingHits } from '../riskWording';
import { escapeRe, textOf, wordsOf } from '../testText';
import { PlanRow, PqChain } from './PqChain';

const HTML = renderToStaticMarkup(<PqChain />);
const TEXT = textOf(HTML);
const slotText = (slot: number) => slot.toLocaleString('en-US');
/** Step name → the row's text, the name and its definition left out. */
const ROWS = new Map(
  [...HTML.matchAll(/<dt class="text-sm[^>]*><span[^>]*>(.*?)<\/span>.*?<\/dt><dd[^>]*>(.*?)<\/dd>/g)].map(([, name, rest]) => [textOf(name), { text: textOf(rest), html: rest }]),
);
const row = (key: 'migKnown' | 'migPlan' | 'migBackup' | 'migAdded' | 'migRemoved' | 'migStop') => ROWS.get(t(key))!;

describe('the part of /qday read from the chain', () => {
  it('states whose programs these are, and that an Ed25519 key behind one is normal practice', () => {
    expect(TEXT).toContain(`the ${ATLAS.totals.programs} programs behind ${ATLAS.totals.protocols} large DeFi protocols, the same list as the Atlas.`);
    expect(TEXT).toContain('Ed25519 is the kind of key Solana wallets use today, so an Ed25519 key here is the normal case and not a flaw.');
    expect(TEXT).not.toMatch(/\{\w+\}/);
  });

  it('has one h2 that names its subject, then h3s: how each answer is known is said by the labels', () => {
    const headings = [...HTML.matchAll(/<h([1-6])[^>]*>(.*?)<\/h\1>/g)].map((m) => [m[1], textOf(m[2])]);
    expect(headings).toEqual([
      ['2', `Upgrade keys of ${PQ.programs.total} DeFi programs`],
      ...(['migWho', 'migSteps', 'migNetwork', 'censusLimitsTitle'] as const).map((key) => ['3', t(key)]),
    ]);
  });

  it('shows who can approve an upgrade, in four figures from pq.json', () => {
    const { programs: n, keys } = PQ;
    expect(n.ed25519_keys + n.not_determined + n.no_key + n.post_quantum_signer_needed).toBe(n.total);
    for (const [value, foot] of [
      [`${n.ed25519_keys} of ${n.total}`, t('migEdFoot')],
      [`${n.not_determined} of ${n.total}`, t('migUnknownFoot')],
      [`${n.no_key} of ${n.total}`, t('migNoKeyFoot')],
      ['None', `${keys.pq_account} of ${keys.total} multisig member keys`],
    ]) expect(TEXT).toContain(`${value}${foot}`);
    const figures = textOf(HTML.slice(HTML.indexOf('<dl'), HTML.indexOf(`>${t('migSteps')}<`)));
    expect(figures).toContain(`${t('migRead')}${longDate(PQ.read_at)}, slot ${slotText(PQ.slot)}`);
  });

  // The sentences of the page state these answers. A read that changes one needs new sentences, so it has to fail here.
  it('has sentences that match the read: no signer is a post-quantum account, and what is not determined is a DAO, another program or a signer of unknown kind', () => {
    expect([PQ.keys.pq_account, PQ.programs.post_quantum_signer_needed]).toEqual([0, 0]);
    expect(PQ.keys.ed25519_key + PQ.keys.other_address).toBe(PQ.keys.total);
    expect(row('migAdded').text).toContain(
      PQ.keys.other_address === 0 ? t('atlasKeysPqNoneNote') : t('migAddedOther', { ed: PQ.keys.ed25519_key, total: PQ.keys.total }),
    );
    const others = ATLAS.programs.filter((p) => p.control.kind === 'governance' || p.control.kind === 'program').length;
    expect(PQ.programs.not_determined).toBe(others);
    const { ed25519_keys: ed, not_determined, no_key: does_not_apply } = PQ.programs;
    // Programs whose multisig has a voting member of unknown kind: the keys that are known can still upgrade them alone.
    const unknown = PQ.steps.keys_known.not_determined - not_determined;
    expect(unknown > 0).toBe(PQ.keys.other_address > 0);
    expect(PQ.steps).toEqual({
      keys_known: { yes: ed - unknown, no: 0, not_determined: not_determined + unknown, does_not_apply },
      post_quantum_signer_added: { yes: 0, no: ed - unknown, not_determined: not_determined + unknown, does_not_apply },
      ed25519_keys_removed: { yes: 0, no: ed, not_determined, does_not_apply },
    });
    expect(PQ.registry.program_id).toBeNull();
    // The row says "None found", and names no protocol that was not searched.
    expect(PLANS.plan_published).toBe(0);
    expect(PLANS.not_searched, 'some protocols were not searched: say how many, and why, in migPlanNote').toBe(0);
    // Under "Limits": some config authorities are addresses without a private key, and none is a key.
    expect(PQ.multisigs.config_authority).toMatchObject({ ed25519_key: 0, pq_account: 0 });
    expect(PQ.multisigs.config_authority.other_address).toBeGreaterThan(0);
  });

  it('answers the five steps in order and then the network, each with how the answer is known', () => {
    expect([...ROWS.keys()]).toEqual(['Keys known', 'Plan published', 'Backup key on record', 'Post-quantum signer added', 'Ed25519 keys removed', 'Network stops accepting Ed25519']);
    const read = `${t('migRead')}${longDate(PQ.read_at)}, slot ${slotText(PQ.slot)}`;
    const n = PQ.programs;
    const { keys_known, post_quantum_signer_added, ed25519_keys_removed } = PQ.steps;
    for (const [key, answer, step, count] of [
      ['migKnown', 'Yes', keys_known, keys_known.yes],
      ['migAdded', 'No', post_quantum_signer_added, post_quantum_signer_added.no],
      ['migRemoved', 'No', ed25519_keys_removed, ed25519_keys_removed.no],
    ] as const) {
      expect(row(key).text).toContain(`${answer} for ${count} of ${n.total} programs`);
      expect(row(key).text).toContain(`Not determined: ${step.not_determined}`);
      expect(row(key).text.endsWith(read), key).toBe(true);
    }
    for (const [key, answer, ...urls] of [['migBackup', 'Not available yet', REGISTRY_URL], ['migStop', 'No date', REGISTRY_SPEC_URL, ANZA_REGISTRY_URL]] as const) {
      expect(row(key).text.startsWith(answer)).toBe(true);
      expect(row(key).text).toContain(`${t('migStated')}checked ${longDate(CHECKED)}`);
      expect([...row(key).html.matchAll(/href="([^"]+)"/g)].map((m) => m[1])).toEqual(urls);
    }
  });

  /** The answer of the row for one search, word for word. */
  const planText = (s: PlanSearch) =>
    'None found' +
    `Searched: ${s.protocols - s.not_searched} of ${s.protocols} protocols. ` +
    'This row counts protocols, not programs. A plan may exist that this search did not find. ' +
    'A plan for wallets, for a whole company or for the network does not count as one.' +
    (s.open_proposals ? ` Proposals by a team that are still open for discussion, and so not counted as a plan: ${s.open_proposals}.` : '') +
    `Public pages searched${searchDays(s)}`;

  it('answers "Plan published" from the search, in protocols, with its day, and never with "No" or as read from the chain', () => {
    const { text } = row('migPlan');
    if (PLAN_HISTORY.length === 1) expect(text).toBe(planText(PLANS));
    else expect(text.startsWith(`${planText(PLANS)}Earlier searches: `)).toBe(true);
    expect(text).not.toMatch(/^No\b/);
    for (const label of ['migRead', 'migStated'] as const) expect(text).not.toContain(t(label));
    for (const key of ['migPlanValue', 'migPlanNote', 'migSearched'] as const) expect(t(key), key).not.toMatch(/\d/);
  });

  it('adds one line with the earlier searches from the second one on, with the day and the count of each', () => {
    const made = (searched_at: string, protocols: number, plan_published: number, not_searched: number): PlanSearch =>
      ({ schema: 9, searched_at, protocols, plan_published, no_page_found: protocols - plan_published - not_searched, not_searched });
    const [a, b, c, d] = [made('2031-03-04', 12, 0, 0), made('2031-04-05', 12, 0, 2), made('2031-05-06', 14, 3, 1), made('2031-06-07', 14, 3, 0)];
    const answer = (last: PlanSearch, ...earlier: PlanSearch[]) => textOf(renderToStaticMarkup(<PlanRow last={last} earlier={earlier} />)).replace(`${t('migPlan')}${t('migPlanAbout')}`, '');
    expect(answer(a)).toBe(planText(a));
    expect(answer(b, a)).toBe(`${planText(b)}Earlier searches: 4 March 2031, found for none of 12 protocols.`);
    // A plan shows with the day it was first found, the searches before it keep their answer, and each counts the protocols it read.
    expect(answer(d, a, b, c)).toContain('Earlier searches: 4 March 2031, found for none of 12 protocols; 5 April 2031, found for none of 10 protocols; 6 May 2031, found for 3 of 13 protocols.');
    const keys = ['migPlanEarlier', 'migPlanEarlierNone', 'migPlanEarlierFound'] as const;
    for (const key of keys) expect(t(key), key).not.toMatch(/\d|\b(first|only|protected|secured?|safe|ready)\b/i);
  });

  it('never shows a record as a key in use, and never shows a missing count as 0', () => {
    expect(row('migBackup').text).toContain('A record is not a key in use: Solana does not check it today, and the Ed25519 key still signs alone.');
    expect(row('migBackup').text).not.toMatch(/\b0\b/);
  });

  it('ends with what the read does not show, in figures from pq.json, and when both reads were made', () => {
    const limits = TEXT.slice(TEXT.lastIndexOf(t('censusLimitsTitle')));
    const { config_authority: config, total } = PQ.multisigs;
    for (const sentence of [
      'A key behind a DAO or another program is not seen.',
      `In ${config.other_address} of the ${total} multisigs, an address without a private key can change the members and the threshold without a vote, and this read does not show who signs for it.`,
      'It shows keys, not who holds them.',
      `read on ${longDate(PQ.read_at)} at slot ${slotText(PQ.slot)}, the upgrade authorities on ${longDate(ATLAS.read_at)} at slot ${slotText(ATLAS.slot)}. One transaction can change any of them.`,
      // What pqtracker.xyz shows on the day of the last check: read it again before CHECKED moves.
      `follows 41 chains (read ${longDate(CHECKED)})`,
    ]) expect(limits).toContain(sentence);
  });

  it('links related work, the method and the script', () => {
    const links = [...HTML.matchAll(/href="(https:[^"]+)"/g)].map((m) => m[1]);
    for (const end of ['https://quantum.blueshift.gg', 'https://pqtracker.xyz', 'https://defillama.com/quantum-readiness', '/blob/main/docs/pq-migration.md', '/blob/main/app/scripts/pq-migration.mjs'])
      expect(links.filter((url) => url.endsWith(end)), end).toHaveLength(1);
  });

  it('names no protocol and no address, and adds nothing up', () => {
    for (const { name } of ATLAS.protocols) expect(TEXT, name).not.toMatch(new RegExp(`\\b${escapeRe(name)}\\b`));
    expect(TEXT).not.toMatch(/\b[1-9A-HJ-NP-Za-km-z]{32,44}\b/);
    expect(wordsOf(HTML)).not.toMatch(/%|\bpercent|\blevel\b|\bstage\b|\bprogress\b|\bscore/i);
  });

  it('uses no risk wording, no promise word and no warning color', () => {
    expect(riskWordingHits(wordsOf(HTML))).toEqual([]);
    expect(wordsOf(HTML)).not.toMatch(/\b(protected|secured?|safe|ready|vulnerable|compliant|hybrid|first|only|PQ Tracker)\b|—/i);
    expect(HTML).not.toMatch(/text-(danger|caution|safe|red|orange|emerald)|bg-(danger|caution|safe)/);
  });
});
