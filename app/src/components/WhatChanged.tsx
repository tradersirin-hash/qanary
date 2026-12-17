import { t } from '../copy';
import { ATLAS } from '../data/atlas';
import type { Answers } from '../data/pq';
import { longDate } from '../lib/format';
import { Link, PATHS } from '../lib/router';
import { AnswerBar } from './AnswerBar';
import { COMPARED } from './atlasFacts';
import { CountUp } from './CountUp';
import { ArrowRight } from './icons';

const n = ATLAS.totals;

/** How many of a list changed, did not, or were not determined (null). */
function count(changed: (boolean | null)[]): Answers {
  const how = (x: boolean | null) => changed.filter((y) => y === x).length;
  return { yes: how(true), no: how(false), not_determined: how(null), does_not_apply: 0 };
}

// A program that is new on the list has nothing to compare, so it counts in neither bar.
const CHANGES = ATLAS.programs.flatMap((p) => p.changes ?? []);
const REDEPLOYED = count(CHANGES.map((c) => c.redeployed));
const AUTHORITY = count(CHANGES.map((c) => c.authority !== null));
const SIGNERS = count(ATLAS.groups.filter((g) => g.before).map((g) => g.signers_changed));

/** What changed between the two Atlas reads, in counts: this page names no protocol, so the names stay in the Atlas. */
export function WhatChanged() {
  const metrics = [
    [t('chgRedeployed'), REDEPLOYED.yes],
    [t('chgAuthorities'), AUTHORITY.yes],
    [t('chgSigners'), SIGNERS.yes],
    [t('chgShared'), n.signer_keys_on_several_groups],
  ] as const;
  return (
    <section aria-labelledby="changed-title" className="mb-16">
      <div className="q-panelhead">
        <div>
          <h2 id="changed-title" className="text-2xl font-semibold tracking-[-0.037em]">
            {t('chgTitle')}
          </h2>
          <p className="mt-2 text-sm leading-6 text-fg-muted">
            {t('chgSub', { before: longDate(ATLAS.before_read_at), after: longDate(ATLAS.read_at), programs: COMPARED })}
          </p>
        </div>
        <Link to={`${PATHS.atlas}#atlas-changes`} className="q-action">
          {t('chgLink')} <ArrowRight />
        </Link>
      </div>
      <ul className="q-metrics">
        {metrics.map(([label, value]) => (
          <li key={label}>
            <strong>
              <CountUp value={value} />
            </strong>
            <span>{label}</span>
          </li>
        ))}
      </ul>
      <div className="q-panel mt-8">
        <h3 className="q-h2 mb-6">{t('chgPanel')}</h3>
        <ul>
          <AnswerBar label={t('chgRedeployed')} answers={REDEPLOYED} />
          <AnswerBar label={t('chgAuthorities')} answers={AUTHORITY} />
          <AnswerBar label={t('chgSigners')} answers={SIGNERS} />
        </ul>
        <p className="q-note mt-6">{t('chgNote')}</p>
      </div>
    </section>
  );
}
