import raw from './pq-plans.json';

// The data behind "Plan published" on /qday: for how many protocols of the Atlas a dated public plan for moving the upgrade keys was found.
// It comes from a search of public pages and not from the chain, so it is not in pq.json, which a script writes: these counts are typed in
// after each search. docs/pq-migration.md says how the search is done and what counts. The file names no protocol, and the repository holds
// no list of answers by protocol: next to a name, "no page found" would read as "no plan". pq-plans.test.ts checks the counts.

export type PlanSearch = {
  /** The version of these fields and of the rules for the search. */
  schema: number;
  /** The day of the search, YYYY-MM-DD. */
  searched_at: string;
  /** All protocols of the Atlas. The next three counts add up to it. */
  protocols: number;
  plan_published: number;
  /** Searched, and no page counts as a plan. This is not proof that there is none. */
  no_page_found: number;
  /** Neither the official site nor current docs or a blog could be read, so there is no answer. */
  not_searched: number;
};

export const PLANS: PlanSearch = raw;
