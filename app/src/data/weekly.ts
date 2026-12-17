import { HISTORY, type Period } from './history';
import type { PqChange } from './pqChange';
import raw from './weekly.json';

// The issues of Qanary Weekly, newest first. An issue is one period of history.json plus the migration news of those days.
// weekly.json is written by hand: the number, the day of publication (also the slug) and the news. The texts stand in the
// issue itself, not in copy.ts, because a published issue does not change when the PQ migration page does.

/** One dated, linked fact on Solana's move to post-quantum signatures. `date`: the day of the source. */
export type News = { date: string; text: string; url: string };
/** What changed in post-quantum members during the issue, as scripts/weekly-pq.mjs wrote it when the issue was drafted.
 *  `before_read_at`: the PQ read it was compared with, null when there was none. Issues before the second have none. */
export type IssuePq = PqChange & { read_at: string; before_read_at: string | null };
export type Issue = { number: number; slug: string; period: Period; news: News[]; pq?: IssuePq };
type Raw = Omit<Issue, 'period'> & { period_to: string };

export const ISSUES: Issue[] = (raw.issues as Raw[]).map(({ period_to, ...issue }) => {
  const period = HISTORY.find((p) => p.to === period_to);
  if (!period) throw new Error(`Issue ${issue.number} of Qanary Weekly names a period that history.json does not have: ${period_to}`);
  return { ...issue, period };
});
