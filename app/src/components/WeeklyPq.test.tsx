// The post-quantum part of a Weekly issue, from made-up changes. The issues of the site are rendered in ProtocolPage.test.tsx.
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import { t } from '../copy';
import { ATLAS } from '../data/atlas';
import type { IssuePq } from '../data/weekly';
import { riskWordingHits } from '../riskWording';
import { textOf, wordsOf } from '../testText';
import { PqPart } from './Weekly';

const [A, B] = ATLAS.groups.filter((g) => g.type !== 'governance').map((g) => g.address);
const base: IssuePq = {
  read_at: '2026-12-28T10:00:00.000Z',
  before_read_at: '2026-12-17T18:10:30.421Z',
  comparable: true,
  added: [],
  removed: [],
  entered: [],
  left: [],
  not_shown: [],
  with_a_post_quantum_member: 0,
  not_determined: 0,
  total: 38,
  reviewed_programs: [],
  keys_registered: null,
};
const render = (pq: Partial<IssuePq>) => renderToStaticMarkup(<PqPart pq={{ ...base, ...pq }} />);

describe('the post-quantum part of a Weekly issue', () => {
  it('says that no program is reviewed while none is, and that nothing changed', () => {
    const text = textOf(render({}));
    for (const part of [t('weeklyPqReviewedNone'), t('weeklyPqNoneYet'), t('weeklyPqWith', { n: 38 }), '17 December 2026']) expect(text).toContain(part);
    expect(text).not.toContain(t('weeklyPqMethod'));
  });

  it('names each multisig under what happened to it, and says when the method changed', () => {
    const html = render({ added: [A], not_shown: [B], with_a_post_quantum_member: 2, reviewed_programs: ['P'], comparable: false });
    const text = textOf(html);
    expect(html.match(/class="q-record q-change"/g)).toHaveLength(2);
    for (const part of [t('weeklyPqAdded'), t('weeklyPqNotShown'), t('weeklyPqMethod'), t('weeklyPqReviewed', { n: 1 })]) expect(text).toContain(part);
    expect(text).not.toContain(t('weeklyPqReviewedNone'));
    for (const address of [A, B]) expect(html).toContain(address);
  });

  it('says when there was no earlier read, without calling that a change of method', () => {
    const text = textOf(render({ before_read_at: null, comparable: false }));
    expect(text).toContain(t('weeklyPqReadOnce', { now: '28 December 2026' }));
    expect(text).not.toContain(t('weeklyPqMethod'));
  });

  it('rates nothing and leaves no placeholder', () => {
    for (const html of [render({}), render({ removed: [A], left: [B], with_a_post_quantum_member: 0, not_determined: 3 })]) {
      expect(riskWordingHits(wordsOf(html))).toEqual([]);
      expect(html).not.toMatch(/undefined|NaN|\{\w+\}/);
    }
  });
});
