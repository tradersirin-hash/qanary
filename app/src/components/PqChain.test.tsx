import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import { t } from '../copy';
import { ATLAS } from '../data/atlas';
import { PQ } from '../data/pq';
import { REGISTRY_SPEC } from '../data/qday';
import { longDate } from '../lib/format';
import { REGISTRY_URL } from '../lib/links';
import { riskWordingHits } from '../riskWording';
import { escapeRe, textOf, wordsOf } from '../testText';
import { PqChain } from './PqChain';

const HTML = renderToStaticMarkup(<PqChain />);
const TEXT = textOf(HTML);
/** Step name → the row's text, the name and its definition left out. */
const ROWS = new Map(
  [...HTML.matchAll(/<dt class="text-sm[^>]*><span[^>]*>(.*?)<\/span>.*?<\/dt><dd[^>]*>(.*?)<\/dd>/g)].map(([, name, rest]) => [textOf(name), { text: textOf(rest), html: rest }]),
);
const row = (key: 'migKnown' | 'migPlan' | 'migBackup' | 'migAdded' | 'migRemoved' | 'migStop') => ROWS.get(t(key))!;

describe('the part of /qday read from the chain', () => {
  it('states whose programs these are, and the date and slot of both reads', () => {
    expect(TEXT).toContain(`the ${ATLAS.totals.programs} programs behind ${ATLAS.totals.protocols} large DeFi protocols, the same list as the Atlas.`);
    expect(TEXT).toContain(`read on ${longDate(PQ.read_at)} at slot ${PQ.slot.toLocaleString('en-US')}, the upgrade authorities on ${longDate(ATLAS.read_at)} at slot ${ATLAS.slot.toLocaleString('en-US')}.`);
    expect(TEXT).not.toMatch(/\{\w+\}/);
  });

  it('shows who can approve an upgrade, in four figures from pq.json', () => {
    const { programs: n, keys } = PQ;
    expect(n.ed25519_keys + n.not_determined + n.no_key + n.post_quantum_signer_needed).toBe(n.total);
    for (const [value, foot] of [
      [`${n.ed25519_keys} of ${n.total}`, t('migEdFoot')],
      [`${n.not_determined} of ${n.total}`, t('migUnknownFoot')],
      [`${n.no_key} of ${n.total}`, t('migNoKeyFoot')],
      ['None', `${keys.pq_account} of ${keys.total} signer keys`],
    ]) expect(TEXT).toContain(`${value}${foot}`);
  });

  // The sentences of the page state these answers. A read that changes one needs new sentences, so it has to fail here.
  it('has sentences that match the read: every signer is an Ed25519 key, and what is not determined is a DAO or another program', () => {
    expect([PQ.keys.ed25519_key, PQ.keys.pq_account, PQ.programs.post_quantum_signer_needed]).toEqual([PQ.keys.total, 0, 0]);
    const others = ATLAS.programs.filter((p) => p.control.kind === 'governance' || p.control.kind === 'program').length;
    expect(PQ.programs.not_determined).toBe(others);
    const { ed25519_keys: ed, not_determined, no_key: does_not_apply } = PQ.programs;
    expect(PQ.steps).toEqual({
      keys_known: { yes: ed, no: 0, not_determined, does_not_apply },
      post_quantum_signer_added: { yes: 0, no: ed, not_determined, does_not_apply },
      ed25519_keys_removed: { yes: 0, no: ed, not_determined, does_not_apply },
    });
    expect(PQ.registry.program_id).toBeNull();
  });

  it('answers the five steps in order and then the network, each with how the answer is known', () => {
    expect([...ROWS.keys()]).toEqual(['Keys known', 'Plan published', 'Backup key on record', 'Post-quantum signer added', 'Ed25519 keys removed', 'Network stops accepting Ed25519']);
    const read = `${t('migRead')}${longDate(PQ.read_at)}, slot ${PQ.slot.toLocaleString('en-US')}`;
    const n = PQ.programs;
    for (const [key, answer] of [['migKnown', 'Yes'], ['migAdded', 'No'], ['migRemoved', 'No']] as const) {
      expect(row(key).text).toContain(`${answer}: ${n.ed25519_keys} of ${n.total} programs`);
      expect(row(key).text.endsWith(read), key).toBe(true);
    }
    for (const [key, answer, url] of [['migBackup', 'Not available yet', REGISTRY_URL], ['migStop', 'No date', REGISTRY_SPEC.url]] as const) {
      expect(row(key).text.startsWith(answer)).toBe(true);
      expect(row(key).text).toContain(`${t('migStated')}checked ${longDate(REGISTRY_SPEC.date)}`);
      expect(row(key).html).toContain(`href="${url}"`);
    }
    expect(row('migPlan').text).toBe(`Not counted yet${t('migPlanNote')}`);
  });

  it('never shows a record as a key in use, and never shows a missing count as 0', () => {
    expect(row('migBackup').text).toContain('A record is not a key in use: Solana does not check it today, and the Ed25519 key still signs alone.');
    expect(row('migBackup').text).not.toMatch(/\b0\b/);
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
