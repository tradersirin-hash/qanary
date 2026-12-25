import type { ReactNode } from 'react';
import { DEPLOYMENT, t, type Key } from '../copy';
import { ATLAS } from '../data/atlas';
import { TRACKER } from '../data/keys';
import { ISSUES } from '../data/weekly';
import { longDate } from '../lib/format';
import { Link, PATHS } from '../lib/router';
import { CountUp } from './CountUp';
import { ArrowRight, Clock, Code, Key as KeyIcon, Layers, Nodes } from './icons';

// The small dot drawings beside the counts. Each is one curve: a dot near it is larger and brighter. They illustrate
// nothing measured, so a screen reader skips them.
const CURVES: ((x: number, y: number) => number)[] = [
  (x, y) => y - 0.34 * Math.cos(3 * x),
  (x, y) => y - 0.4 * Math.sin(5 * x),
  (x, y) => Math.hypot(x, y) - 0.6,
  (x, y) => Math.abs(y) - Math.abs(0.6 * Math.cos(3 * x)),
];

/** One image per drawing: 180 circles each would otherwise be 720 elements of the page. */
const DRAWINGS = CURVES.map((curve) => {
  let dots = '';
  for (let a = 0; a < 15; a++) {
    for (let b = 0; b < 12; b++) {
      const x = (a - 7) / 7;
      const y = (b - 5.5) / 6;
      const near = Math.exp(-(curve(x, y) ** 2) * 7) * Math.max(0, 1 - x * x * 0.78 - y * y * 0.49);
      dots += `<circle cx="${(3 + a * 5.3).toFixed(1)}" cy="${(4 + b * 5.3).toFixed(1)}" r="${(1 + near * 0.66).toFixed(2)}" opacity="${(0.095 + 0.86 * near).toFixed(2)}"/>`;
    }
  }
  return `data:image/svg+xml,${encodeURIComponent(`<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 82 67" fill="#ffda43">${dots}</svg>`)}`;
});

const n = ATLAS.totals;
const COUNTS: { label: Key; value: number; icon: ReactNode }[] = [
  { label: 'censusStatProtocols', value: n.protocols, icon: <Layers /> },
  { label: 'censusStatPrograms', value: n.programs, icon: <Code /> },
  { label: 'atlasStatKeys', value: n.signer_keys, icon: <KeyIcon /> },
  { label: 'overviewShared', value: n.programs_used_by_several_protocols, icon: <Nodes /> },
];

const tally = TRACKER.totals.multisigs;

/** Under the scan form: the count of the key tracker, and what the Atlas holds, each with the day it was read. */
export function Overview() {
  return (
    <section aria-labelledby="overview-title" className="q-wrap">
      <Link to={PATHS.keys} className="q-panel q-tally q-tally-link">
        <strong className="q-tally-figure">{t('keysCount', { n: tally.with_a_post_quantum_member, total: tally.total })}</strong>
        <span className="min-w-0">
          <span className="q-tally-line">{t('overviewKeysLine')}</span>
          <span className="q-note">
            {t('overviewKeysRead', { programs: TRACKER.totals.programs.total, date: longDate(TRACKER.read_at) })}
            {tally.not_determined > 0 && ` ${t('keysUndetermined', { n: tally.not_determined })}`}
          </span>
        </span>
        <span className="q-link">
          {t('overviewKeysLink')} <ArrowRight />
        </span>
      </Link>
      <div className="q-summary">
        <div className="q-head">
          <h2 id="overview-title">{t('overviewTitle')}</h2>
          <Link to={PATHS.atlas} className="q-link">
            {t('overviewLink')} <ArrowRight />
          </Link>
        </div>
        <dl className="q-stats">
          {COUNTS.map((c, i) => (
            <div key={c.label} className="q-stat">
              <dt>
                {c.icon}
                {t(c.label)}
              </dt>
              <dd>
                <CountUp value={c.value} />
                <img src={DRAWINGS[i]} alt="" width={82} height={67} />
              </dd>
            </div>
          ))}
        </dl>
        <p className="q-meta">
          <span>
            <Clock />
            {t('overviewRead', { date: longDate(ATLAS.read_at) })}
          </span>
          <span>{DEPLOYMENT.heroLive}</span>
          <Link to={PATHS.weekly} className="q-link">
            {t('overviewWeekly', { n: ISSUES[0].number })} <ArrowRight />
          </Link>
        </p>
      </div>
    </section>
  );
}
