import { t } from '../copy';
import type { Answers } from '../data/pq';

/** One question over a list: how many answer yes, as a figure, a bar (yes, no, not determined) and in words. */
export function AnswerBar({ label, answers: { yes, no, not_determined: unknown, does_not_apply: na } }: { label: string; answers: Answers }) {
  const total = yes + no + unknown + na;
  const width = (n: number) => ({ width: `${(100 * n) / total}%` });
  return (
    <li className="q-step">
      <div>
        {label}
        <b>
          {yes} / {total}
        </b>
      </div>
      <div aria-hidden className="q-bar">
        <i style={width(yes)} />
        <i style={width(no)} />
        <i style={width(unknown)} />
      </div>
      <small>{t(na > 0 ? 'barCountsNa' : 'barCounts', { yes, no, unknown, na })}</small>
    </li>
  );
}
