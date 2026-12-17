import raw from './pq.json';

// The data behind the part of /qday that is read from the chain: for the programs of the Atlas, which kinds of keys can approve an upgrade,
// and how far those keys have moved to post-quantum signatures. scripts/pq-migration.mjs writes pq.json from atlas.json and
// the chain; docs/pq-migration.md gives the rule behind each count. It names no program or key, and a multisig only when it has a
// post-quantum member.
// pq.test.mjs checks that the totals add up and agree with atlas.json.

/** An address on the Ed25519 curve; an account of a reviewed post-quantum account program; or anything else, which never
 *  counts as post-quantum. */
type ByKind = { ed25519_key: number; pq_account: number; other_address: number };

/** How many of the programs have each answer to one step. They add up to all of them. */
export type Answers = { yes: number; no: number; not_determined: number; does_not_apply: number };

export type PqRead = {
  /** The version of the fields and rules this read was made with: SCHEMA in scripts/pq-migration.mjs. */
  schema: number;
  /** When the read began. */
  read_at: string;
  /** The lowest slot at which the multisigs and the accounts of their members were read. */
  slot: number;
  /** The slot of the Atlas read, which the programs and their upgrade authorities come from. */
  atlas_slot: number;
  /** The distinct members of the multisigs, with or without the permission to vote. */
  keys: { total: number } & ByKind;
  multisigs: {
    total: number;
    /** A member is a reviewed post-quantum account, or the vault of a multisig with such a member, one level down. */
    with_a_post_quantum_member: number;
    /** No member is post-quantum, and one is an address of unknown kind. From schema 2 on. */
    post_quantum_member_not_determined?: number;
    /** The multisigs that have a post-quantum member, and only those. From schema 2 on. */
    with_a_post_quantum_member_addresses?: string[];
    /** Whether the members that are Ed25519 keys can propose, approve and execute a transaction with nobody else. */
    ed25519_members_can_act_alone: { yes: number; no: number; not_determined: number };
    /** What can change the members and the threshold without a vote. */
    config_authority: { none: number } & ByKind;
  };
  /** Members that are the vault of another multisig, and the distinct members of those multisigs, one level down. From
   *  schema 2 on. */
  vaults?: { total: number; members: { total: number } & ByKind };
  /** Who can approve an upgrade today. */
  programs: { total: number; ed25519_keys: number; post_quantum_signer_needed: number; not_determined: number; no_key: number };
  steps: { keys_known: Answers; post_quantum_signer_added: Answers; ed25519_keys_removed: Answers };
  /** Registrations in the PQ Key Registry. All null while it has no program address: not available yet, which is not 0. */
  registry: { program_id: string | null; keys_registered: number | null; keys_not_registered: number | null; keys_not_determined: number | null };
};

const { history, ...last } = raw as PqRead & { history: PqRead[] };

/** The last read. */
export const PQ: PqRead = last;

/** Every read of this list, oldest first, the last one included. */
export const PQ_HISTORY: PqRead[] = history;

/** What changed from one read to a later one, for the Weekly. */
export type PqChange = {
  /** Multisigs that have a post-quantum member now and had none before, by address. Null when the earlier read cannot say:
   *  it was made before schema 2 and counted one. */
  added: string[] | null;
  /** Multisigs that had a post-quantum member before and have none now. Null as for `added`. */
  removed: string[] | null;
  with_a_post_quantum_member: number;
  /** Null for a read before schema 2, which did not count it. */
  not_determined: number | null;
  total: number;
  /** Null while the PQ Key Registry has no program address. */
  keys_registered: number | null;
};

/** The change between two reads. A read before schema 2 names no multisig; when it counted none with a post-quantum member,
 *  that is still a list: the empty one. */
export function pqChange(before: PqRead, now: PqRead): PqChange {
  const list = (r: PqRead) => r.multisigs.with_a_post_quantum_member_addresses ?? (r.multisigs.with_a_post_quantum_member === 0 ? [] : null);
  const was = list(before);
  const is = list(now);
  return {
    added: was && is ? is.filter((a) => !was.includes(a)) : null,
    removed: was && is ? was.filter((a) => !is.includes(a)) : null,
    with_a_post_quantum_member: now.multisigs.with_a_post_quantum_member,
    not_determined: now.multisigs.post_quantum_member_not_determined ?? null,
    total: now.multisigs.total,
    keys_registered: now.registry.keys_registered,
  };
}
