import type { PqRead } from './pq';

// The change of post-quantum members between two reads of pq.json, for Qanary Weekly. Apart from pq.ts, which imports
// pq.json, so that scripts/weekly-pq.mjs can run it with Node.

/** What changed from one read to a later one, for the Weekly. A multisig is in at most one of the five lists. */
export type PqChange = {
  /** Both reads were made with the same rules and the same reviewed programs. Otherwise a multisig can gain or lose the answer
   *  "yes" because the method changed, with nothing changed on the chain, and `added` and `removed` stay empty. */
  comparable: boolean;
  /** In the list of multisigs at both reads: no post-quantum member before, one now. Only where that is certain: the reads are
   *  comparable and the earlier one left no multisig not determined. */
  added: string[];
  /** In the list at both reads: a post-quantum member before, none now. Only where that is certain: the reads are comparable
   *  and the later one left no multisig not determined. */
  removed: string[];
  /** Not in the list of multisigs at the earlier read, and with a post-quantum member now. */
  entered: string[];
  /** With a post-quantum member at the earlier read, and not in the list now. */
  left: string[];
  /** Gained or lost the answer "yes" where these two reads cannot show a change on the chain: the method changed, or the
   *  other read left multisigs not determined, so this one may have been one of them. */
  not_shown: string[];
  with_a_post_quantum_member: number;
  /** Null for a read before schema 2, which did not count it. */
  not_determined: number | null;
  total: number;
  /** The programs the later read counted with. Empty: none is reviewed, so no member can count as post-quantum. */
  reviewed_programs: string[];
  /** Null while the PQ Key Registry has no program address. */
  keys_registered: number | null;
};

/** The multisigs a read names as having a post-quantum member. A read before schema 2 names none: when it counted none, that
 *  is still a list, the empty one; when it counted some, it cannot say which. */
const yesOf = (r: PqRead) => r.multisigs.with_a_post_quantum_member_addresses ?? (r.multisigs.with_a_post_quantum_member === 0 ? [] : null);
/** The reviewed programs of a read. The list was empty before schema 2. */
const reviewedOf = (r: PqRead) => r.reviewed_programs ?? (r.schema < 2 ? [] : null);

/**
 * The change between two reads. `lists`: the multisigs of the Atlas at each read, governance accounts left out, which pq.json
 * does not hold. A multisig that is in one list and not the other is `entered` or `left`, never `added` or `removed`. Without
 * an earlier read (`before` null) nothing is compared, and every multisig with a post-quantum member is `not_shown` or
 * `entered`.
 */
export function pqChange(before: PqRead | null, now: PqRead, lists: { before: readonly string[]; now: readonly string[] }): PqChange {
  const was = before ? yesOf(before) : [];
  const is = yesOf(now) ?? [];
  const [rulesBefore, rulesNow] = [before ? reviewedOf(before) : null, reviewedOf(now)];
  const comparable =
    before !== null && before.schema === now.schema && was !== null && rulesBefore !== null && rulesNow !== null && rulesBefore.join() === rulesNow.join();
  const certainBefore = comparable && before.multisigs.post_quantum_member_not_determined === 0;
  const certainNow = comparable && now.multisigs.post_quantum_member_not_determined === 0;
  const change: PqChange = {
    comparable,
    added: [],
    removed: [],
    entered: [],
    left: [],
    not_shown: [],
    with_a_post_quantum_member: now.multisigs.with_a_post_quantum_member,
    not_determined: now.multisigs.post_quantum_member_not_determined ?? null,
    total: now.multisigs.total,
    reviewed_programs: rulesNow ?? [],
    keys_registered: now.registry.keys_registered,
  };
  for (const m of is.filter((a) => !(was ?? []).includes(a))) {
    if (!lists.before.includes(m)) change.entered.push(m);
    else change[certainBefore ? 'added' : 'not_shown'].push(m);
  }
  for (const m of (was ?? []).filter((a) => !is.includes(a))) {
    if (!lists.now.includes(m)) change.left.push(m);
    else change[certainNow ? 'removed' : 'not_shown'].push(m);
  }
  return change;
}
