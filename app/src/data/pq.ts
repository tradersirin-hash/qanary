import { atlas_slot, history, keys, multisigs, programs, read_at, registry, schema, slot, steps } from './pq.json';

// The data behind "Read from the chain" on /qday: for the programs of the Atlas, which kinds of keys can approve an upgrade,
// and how far those keys have moved to post-quantum signatures. scripts/pq-migration.mjs writes pq.json from atlas.json and
// the chain; docs/pq-migration.md gives the rule behind each count. It names no program, multisig or key.
// pq.test.mjs checks that the totals add up and agree with atlas.json.

/** An address on the Ed25519 curve; an account of a reviewed post-quantum account program; or anything else, which never
 *  counts as post-quantum. */
type ByKind = { ed25519_key: number; pq_account: number; other_address: number };

/** How many of the programs have each answer to one step. They add up to all of them. */
export type Answers = { yes: number; no: number; not_determined: number; does_not_apply: number };

export type PqRead = {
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
    with_a_post_quantum_member: number;
    /** Whether the members that are Ed25519 keys and may vote reach the threshold with nobody else's vote. */
    ed25519_voters_reach_threshold: { yes: number; no: number; not_determined: number };
    /** What can change the members and the threshold without a vote. */
    config_authority: { none: number } & ByKind;
  };
  /** Who can approve an upgrade today. */
  programs: { total: number; ed25519_keys: number; post_quantum_signer_needed: number; not_determined: number; no_key: number };
  steps: { keys_known: Answers; post_quantum_signer_added: Answers; ed25519_keys_removed: Answers };
  /** Registrations in the PQ Key Registry. All null while it has no program address: not available yet, which is not 0. */
  registry: { program_id: string | null; keys_registered: number | null; keys_not_registered: number | null; keys_not_determined: number | null };
};

/** The last read. */
export const PQ: PqRead = { read_at, slot, atlas_slot, keys, multisigs, programs, steps, registry };

/** Every read of this list, oldest first, the last one included. Nothing on the site uses it yet, so it is a name of its own
 *  that the build can leave out of the page. */
export const PQ_HISTORY: PqRead[] = history;
export const PQ_SCHEMA: number = schema;
