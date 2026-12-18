// The Qanary Atlas file: its types, how to load it, and lookups and links for one program. No dependencies.
// The types follow app/src/data/atlas.ts, which is the reference when the two differ.

/** The published file. qanary.xyz is built from the same file on the main branch. Pin a commit in place of `main` to get a
 *  file that never changes. */
export const ATLAS_URL = 'https://raw.githubusercontent.com/tradersirin-hash/qanary/main/app/src/data/atlas.json';
export const SITE = 'https://qanary.xyz';
export const WATCH_BOT = 'https://t.me/QanaryWatchBot';

export type ControlKind = 'squads_v4' | 'squads_v3' | 'coral' | 'governance' | 'program' | 'key' | 'none';

/** `threshold` of `voters` must approve. Null where the kind has no such count or it was not determined. */
export type Counts = {
  threshold: number | null;
  voters: number | null;
  members: number | null;
  /** 0: a Squads v4 multisig without a time lock. Null: Squads v3 and Coral cannot hold one, `key` and `none` have no
   *  multisig; for `governance` and `program` it was not determined, which is not the same as none. */
  time_lock_seconds: number | null;
  config_authority_kind: 'single_key' | 'pda' | 'burned' | null;
};

export type Control = Counts & {
  kind: ControlKind;
  /** The multisig or governance account: an `address` in `groups`. */
  group: string | null;
  /** For kind `program`: the program that signs as the upgrade authority. */
  controller_program: string | null;
  config_authority_control: 'governance' | 'multisig' | null;
  /** Null for `key` and `none`, where the program's own account holds the whole answer. */
  evidence: 'derived' | 'inferred' | null;
};

export type Program = {
  id: string;
  label: string;
  /** Null when nobody can upgrade the program. */
  authority: string | null;
  control: Control;
  last_deploy_slot: number | null;
  /** UTC, YYYY-MM-DD. */
  last_deploy_date: string | null;
  /** Since the earlier read; null when that read does not have the program. */
  changes: { redeployed: boolean; authority: { before: string | null; control: Control } | null } | null;
};

export type Group = Counts & {
  address: string;
  type: 'squads_v4' | 'squads_v3' | 'coral' | 'governance';
  ed25519_keys: number | null;
  signer_fingerprint: string | null;
  programs: string[];
  shared_keys: { group: string; keys: number }[];
  before: Counts | null;
  signers_changed: boolean | null;
  signers_added: number | null;
  signers_removed: number | null;
};

export type Protocol = {
  name: string;
  slug: string;
  category: string;
  programs: { id: string; relation: 'own' | 'uses' }[];
  note: { text: string; program: string | null } | null;
};

export type Atlas = {
  read_at: string;
  slot: number;
  before_read_at: string;
  before_slot: number;
  members_slot: number;
  totals: Record<string, number>;
  signer_key_spread: { groups: number; keys: number; within_one_protocol: number }[];
  protocols: Protocol[];
  programs: Program[];
  groups: Group[];
};

/** Fetches the file. Fetch it once and keep it: see "Freshness" in the README for how often it changes. */
export async function loadAtlas(url: string = ATLAS_URL): Promise<Atlas> {
  const res = await fetch(url);
  if (!res.ok) throw new Error(`Atlas: HTTP ${res.status} from ${url}`);
  const atlas = (await res.json()) as Atlas;
  if (typeof atlas.read_at !== 'string' || !Array.isArray(atlas.programs) || !Array.isArray(atlas.groups)) {
    throw new Error('Atlas: the file does not have the expected fields');
  }
  return atlas;
}

export const programOf = (atlas: Atlas, id: string): Program | undefined => atlas.programs.find((p) => p.id === id);
export const groupOf = (atlas: Atlas, address: string | null): Group | undefined =>
  address === null ? undefined : atlas.groups.find((g) => g.address === address);

/** The protocols whose team runs the program, and those that rely on it although another team runs it. */
export function protocolsOf(atlas: Atlas, id: string): { runBy: Protocol[]; usedBy: Protocol[] } {
  const relation = (p: Protocol) => p.programs.find((x) => x.id === id)?.relation;
  return {
    runBy: atlas.protocols.filter((p) => relation(p) === 'own'),
    usedBy: atlas.protocols.filter((p) => relation(p) === 'uses'),
  };
}

/** Pages to link to. The Scan link keeps the address after `#`, so the browser never sends it to qanary.xyz. */
export const links = {
  /** The protocol's page: its programs, who can upgrade them and what changed. */
  protocol: (slug: string) => `${SITE}/protocol/${slug}`,
  /** The protocol's entry on the Atlas page. */
  atlasEntry: (slug: string) => `${SITE}/atlas#${slug}`,
  /** Scan reads any address on chain, in the visitor's browser. */
  scan: (address: string) => `${SITE}/#a=${address}`,
  /** Qanary Watch (closed beta) follows one program, multisig, mint or stake pool. */
  watch: (address: string) => `${WATCH_BOT}?start=w_${address}`,
  /** Qanary Watch follows every address it lists for the protocol. */
  follow: (slug: string) => `${WATCH_BOT}?start=p_${slug}`,
};
