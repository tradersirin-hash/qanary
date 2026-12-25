import raw from './keys.json';

// The data of the key tracker (/keys): every program Qanary follows, who can upgrade it, and whether a post-quantum key is
// among those who approve. scripts/keys.mjs writes keys.json from atlas.json, docs/readiness/infrastructure-2026-12.json and
// the chain; docs/keys.md gives the rule behind each field. It holds no address of a multisig's signer.
// keys.test.mjs checks that the totals add up.

/** What stands behind a program's upgrade. 'not_determined': a DAO or another program signs, or a member is an address of
 *  unknown kind. 'no_key': nobody can upgrade it. */
export type State = 'post_quantum' | 'ed25519' | 'not_determined' | 'no_key';

export type TrackedProgram = {
  id: string;
  label: string;
  team: string;
  /** The slug of the Atlas protocol whose team runs it. */
  protocol: string | null;
  /** It is one of the programs of the Atlas. */
  atlas: boolean;
  /** Null when nobody can upgrade it. */
  authority: string | null;
  kind: 'squads_v4' | 'squads_v3' | 'coral' | 'governance' | 'program' | 'key' | 'none';
  /** The multisig or governance account behind the authority. */
  group: string | null;
  state: State;
};

export type TrackedMultisig = {
  address: string;
  type: 'squads_v4' | 'squads_v3' | 'coral';
  threshold: number;
  voters: number;
  members: number;
  time_lock_seconds: number | null;
  /** lib/signerFingerprint.ts */
  signer_fingerprint: string;
  post_quantum_member: 'yes' | 'no' | 'not_determined';
  /** How many of the programs it can upgrade. */
  programs: number;
};

export type KeysTotals = {
  programs: { total: number } & Record<State, number>;
  multisigs: { total: number; with_a_post_quantum_member: number; not_determined: number };
  /** The distinct members of the multisigs. */
  keys: { total: number; ed25519_key: number; pq_account: number; other_address: number };
};

type Counted = { schema: number; read_at: string; slot: number; totals: KeysTotals };

export type KeysRead = Counted & {
  /** The post-quantum account programs that were reviewed when the read was made. */
  reviewed_programs: string[];
  programs: TrackedProgram[];
  multisigs: TrackedMultisig[];
  /** The counts of every read so far, oldest first, this one last. */
  history: Counted[];
};

export const TRACKER = raw as KeysRead;

export const MULTISIGS: ReadonlyMap<string, TrackedMultisig> = new Map(TRACKER.multisigs.map((m) => [m.address, m]));
