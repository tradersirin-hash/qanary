import { useState } from 'react';
import { t, type Key } from '../copy';
import { PQ, PQ_HISTORY } from '../data/pq';
import { PLANS, searchDays } from '../data/pq-plans';
import { longDate } from '../lib/format';
import { AnswerBar } from './AnswerBar';

type Part = [label: Key, value: number, color: string];

const { programs: n, keys, steps } = PQ;
const MIX: Record<'programs' | 'keys', { total: number; unit: Key; note: Key; parts: Part[] }> = {
  programs: {
    total: n.total,
    unit: 'dashPrograms',
    note: 'dashMixNote',
    parts: [
      ['dashEd', n.ed25519_keys, '#ffda43'],
      ['dashUnknown', n.not_determined, '#9983fa'],
      ['dashNoKey', n.no_key, '#7d8998'],
      ['dashPqNeeded', n.post_quantum_signer_needed, '#4bdfba'],
    ],
  },
  keys: {
    total: keys.total,
    unit: 'dashMemberKeys',
    note: 'dashKeysNote',
    parts: [
      ['dashKeyEd', keys.ed25519_key, '#ffda43'],
      ['dashKeyOther', keys.other_address, '#9983fa'],
      ['dashKeyPq', keys.pq_account, '#4bdfba'],
    ],
  },
};

/** The parts as slices of one ring, in the order of the list beside it. */
export function ring(parts: readonly Part[], total: number): string {
  let sum = 0;
  const at = () => `${((100 * sum) / total).toFixed(2)}%`;
  const slices = parts.map(([, value, color]) => {
    const from = at();
    sum += value;
    return `${color} ${from} ${at()}`;
  });
  return `conic-gradient(${slices.join(', ')})`;
}

/** The last read of the keys behind the Atlas programs at a glance: counts only, with no protocol named and no score. The
 *  sections under it say how each figure was read. */
export function PqDashboard() {
  const [view, setView] = useState<'programs' | 'keys'>('programs');
  const { total, unit, note, parts } = MIX[view];
  return (
    <div className="mb-16 space-y-[18px]">
      <div className="q-duo">
        <section aria-labelledby="dash-mix" className="q-panel">
          <div className="q-panelhead">
            <h2 id="dash-mix" className="q-h2">
              {t('dashMix')}
            </h2>
            <div className="q-tabs">
              {(['programs', 'keys'] as const).map((v) => (
                <button key={v} type="button" aria-pressed={view === v} onClick={() => setView(v)}>
                  {t(v === 'programs' ? 'dashPrograms' : 'dashKeys')}
                </button>
              ))}
            </div>
          </div>
          <div className="q-mix">
            <div className="q-ring" style={{ background: ring(parts, total) }}>
              <div>
                <strong>{total}</strong>
                {t(unit)}
              </div>
            </div>
            <ul className="q-lines">
              {parts.map(([label, value, color]) => (
                <li key={label}>
                  <span>
                    <i style={{ background: color }} />
                    {t(label)}
                  </span>
                  <b>{value}</b>
                </li>
              ))}
            </ul>
          </div>
          <p className="q-note">{t(note)}</p>
        </section>
        <section aria-labelledby="dash-steps" className="q-panel">
          <div className="q-panelhead">
            <h2 id="dash-steps" className="q-h2">
              {t('dashMilestones')}
            </h2>
            <span className="q-token">{t('dashPrograms')}</span>
          </div>
          <ul>
            <AnswerBar label={t('dashKnown')} answers={steps.keys_known} />
            <AnswerBar label={t('dashAdded')} answers={steps.post_quantum_signer_added} />
            <AnswerBar label={t('dashRemoved')} answers={steps.ed25519_keys_removed} />
          </ul>
        </section>
      </div>
      <div className="q-duo">
        <section aria-labelledby="dash-plans" className="q-panel">
          <h2 id="dash-plans" className="q-h2">
            {t('dashPlans')}
          </h2>
          <p className="q-feature q-gold">{t('dashFound', { n: PLANS.plan_published })}</p>
          <p className="text-[15px] leading-7 text-fg-muted">
            {t('dashPlansBody', { n: PLANS.protocols - PLANS.not_searched, total: PLANS.protocols, date: searchDays(PLANS) })}
          </p>
          {PLANS.open_proposals ? <p className="q-note mt-4">{t('migPlanOpen', { n: PLANS.open_proposals })}</p> : null}
          <p className="q-note mt-4">{t('dashPlansNote')}</p>
        </section>
        <section aria-labelledby="dash-history" className="q-panel">
          <h2 id="dash-history" className="q-h2">
            {t('dashHistory')}
          </h2>
          <ol reversed>
            {[...PQ_HISTORY].reverse().map((read) => (
              <li key={read.read_at}>
                <p className="q-feature">{longDate(read.read_at)}</p>
                <ul className="q-lines">
                  <li>
                    <span>{t('dashHistoryPq')}</span>
                    <b>
                      {read.multisigs.with_a_post_quantum_member} / {read.multisigs.total}
                    </b>
                  </li>
                  <li>
                    <span>{t('dashPqNeeded')}</span>
                    <b>
                      {read.programs.post_quantum_signer_needed} / {read.programs.total}
                    </b>
                  </li>
                </ul>
              </li>
            ))}
          </ol>
          {PQ_HISTORY.length === 1 && <p className="q-note mt-4">{t('dashHistoryOne')}</p>}
          {new Set(PQ_HISTORY.map((read) => read.programs.total)).size > 1 && <p className="q-note mt-4">{t('dashHistoryGrew')}</p>}
        </section>
      </div>
    </div>
  );
}
