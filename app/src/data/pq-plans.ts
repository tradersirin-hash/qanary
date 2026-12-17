import { longDate } from '../lib/format';
import raw from './pq-plans.json';

// The data behind "Plan published" on /qday: for how many protocols of the Atlas a dated public plan for moving the upgrade keys was found.
// It comes from a search of public pages and not from the chain, so it is not in pq.json, which a script writes: these counts are typed in
// after each search. The file keeps every search, so it can show the day a plan is first found: an earlier entry is never edited.
// docs/pq-migration.md says how the search is done, what counts and how a new one is added. The file names no protocol, and the repository
// holds no list of answers by protocol: next to a name, "no page found" would read as "no plan". pq-plans.test.ts checks the counts.

export type PlanSearch = {
  /** The version of these fields and of the rules: at the top of the file today's, in the history the one the search was made with. */
  schema: number;
  /** The day of the search, YYYY-MM-DD. */
  searched_at: string;
  /** When the search looked for a part of the protocols only and kept the answers for the others: the day of the oldest of those. */
  answers_since?: string;
  /** All protocols of the Atlas. The next three counts add up to it. */
  protocols: number;
  plan_published: number;
  /** Searched, and no page counts as a plan. This is not proof that there is none. */
  no_page_found: number;
  /** Neither the official site nor current docs or a blog could be read, so there is no answer. */
  not_searched: number;
  /** From schema 3 on. Of those without a plan: how many have a proposal of the team for these keys that is still open for discussion. */
  open_proposals?: number;
};

const { history, ...last } = raw;

/** The day of a search in words, or both days when it kept answers of an earlier one. */
export const searchDays = ({ answers_since, searched_at }: PlanSearch): string =>
  answers_since ? `${longDate(answers_since)} to ${longDate(searched_at)}` : longDate(searched_at);

/** The last search. */
export const PLANS: PlanSearch = last;

/** Every search, oldest first, the last one included. */
export const PLAN_HISTORY: PlanSearch[] = history;
