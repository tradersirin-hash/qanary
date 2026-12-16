import raw from './atlas.json';

// The Atlas page's data: who can upgrade the programs of the listed protocols. scripts/atlas.mjs writes atlas.json from
// two runs of the readiness census and says how each field is read; nothing in it is typed by hand but a few labels and notes.
// It counts signer keys and names none; a fingerprint stands for each multisig's set of them. atlas.test.mjs checks that the
// rows, the counts and the totals agree.

export type ControlKind = 'squads_v4' | 'squads_v3' | 'coral' | 'governance' | 'program' | 'key' | 'none';

/** `threshold` of `voters` must approve; `members` can be more than `voters` on a Squads v4 multisig. Null where the kind
 *  has no such count or it is not known. */
export type Counts = {
  threshold: number | null;
  voters: number | null;
  members: number | null;
  /** 0: a Squads v4 multisig without a time lock. Null: Squads v3 and Coral have none to set, nor do a key and a program
   *  that nobody can upgrade; for a governance or a program it was not determined, which is not the same as having none. */
  time_lock_seconds: number | null;
  /** The key kind of an address that can change a Squads v4 multisig without a vote of its members. */
  config_authority_kind: 'single_key' | 'pda' | 'burned' | null;
};
export type ConfigKind = NonNullable<Counts['config_authority_kind']>;

export type Control = Counts & {
  kind: ControlKind;
  /** The controlling multisig or governance account, an `address` of `groups`. */
  group: string | null;
  /** For kind 'program': the program that signs as the authority. */
  controller_program: string | null;
  /** Who signs for a config authority of kind 'pda': a DAO, whose proposal has to pass, or a multisig. Null when that was
   *  not determined, and for every other kind. */
  config_authority_control: 'governance' | 'multisig' | null;
  /** Null for 'key' and 'none', which the program's own account answers. */
  evidence: 'derived' | 'inferred' | null;
};

export type Program = {
  id: string;
  label: string;
  /** The upgrade authority; null when nobody can upgrade the program. */
  authority: string | null;
  control: Control;
  last_deploy_slot: number | null;
  /** UTC, YYYY-MM-DD. */
  last_deploy_date: string | null;
  /** Since the earlier read; null when that read does not have the program. `authority` is null when unchanged, else
   *  the earlier one, whose group may no longer be in `groups`. */
  changes: { redeployed: boolean; authority: { before: string | null; control: Control } | null } | null;
};

export type Group = Counts & {
  address: string;
  type: 'squads_v4' | 'squads_v3' | 'coral' | 'governance';
  ed25519_keys: number | null;
  /** Stands for the set of its signers, with or without a vote, as read at or after `members_slot`: SHA-256, in hex, over their
   *  sorted addresses, each one once and with a line feed after it (lib/signerFingerprint.ts). It names no signer, and two
   *  reads of the same set give the same value. Null for a governance, which has no member list. */
  signer_fingerprint: string | null;
  /** The listed programs it can upgrade. */
  programs: string[];
  /** The other groups it has signer keys in common with, most keys first. */
  shared_keys: { group: string; keys: number }[];
  /** Its counts in the earlier read; null when it controlled no listed program then, and for a governance. */
  before: Counts | null;
  /** Whether its signer keys changed since the earlier read, from its transactions; null when that was not determined or
   *  `before` is null. A multisig can have new signers and the same counts. */
  signers_changed: boolean | null;
  /** How many keys were added and removed since; null when not known. */
  signers_added: number | null;
  signers_removed: number | null;
};

export type Protocol = {
  name: string;
  /** Also the id of its entry on the page: a-z, 0-9 and hyphens. */
  slug: string;
  category: string;
  /** 'own': the protocol's team runs the program. 'uses': another team does. */
  programs: { id: string; relation: 'own' | 'uses' }[];
  /** Written by hand: what the list does not say about this protocol, and the program that is about, if any. */
  note: { text: string; program: string | null } | null;
};

export type Atlas = {
  read_at: string;
  slot: number;
  before_read_at: string;
  before_slot: number;
  /** The lowest slot at which the group accounts were read again for their signer keys. */
  members_slot: number;
  totals: {
    protocols: number;
    programs: number;
    protocols_using_another_teams_program: number;
    programs_used_by_several_protocols: number;
    /** Protocols that run or use one of those programs. */
    protocols_on_those_programs: number;
    groups: number;
    signer_keys: number;
    signer_keys_ed25519: number;
    signer_keys_on_several_groups: number;
    /** Of those, the keys on multisigs that act for different protocols. A multisig acts for the protocols that run one of
     *  its programs, or for itself when none of the listed ones does. */
    signer_keys_across_protocols: number;
    programs_redeployed: number;
    programs_with_a_new_authority: number;
    groups_with_changed_signers: number;
  };
  /** How many distinct signer keys sit on exactly `groups` groups, and for how many of them those all act for one
   *  protocol. */
  signer_key_spread: { groups: number; keys: number; within_one_protocol: number }[];
  protocols: Protocol[];
  programs: Program[];
  groups: Group[];
};

export const ATLAS = raw as Atlas;

export const PROGRAMS: ReadonlyMap<string, Program> = new Map(ATLAS.programs.map((p) => [p.id, p]));
export const GROUPS: ReadonlyMap<string, Group> = new Map(ATLAS.groups.map((g) => [g.address, g]));

/** The protocols that run or use a program, in alphabetical order. */
export const protocolsOn = (program: string): Protocol[] => ATLAS.protocols.filter((p) => p.programs.some((x) => x.id === program));
