// Types of the authority engine's public API, index.mjs. The app's TypeScript has no allowJs, so `import ... from
// './authority/index.mjs'` resolves to this file. index.test.mjs checks that the names declared here with
// `export declare` equal the runtime exports of index.mjs.

/** A key kind from the engine: an Ed25519 key, a program-derived address, or a small-order address no key can sign for. */
export type KeyKind = 'single_key' | 'pda';
export type MemberKind = KeyKind | 'burned';
export type KeyRef = { address: string; kind: MemberKind };

/** A multisig member: Squads v4 permissions from its mask; Squads v3 members and Coral owners hold all three. */
export type Member = { address: string; kind: MemberKind; initiate: boolean; vote: boolean; execute: boolean };

export type SquadsV4Facts = {
  type: 'squads_v4';
  program: string;
  multisig: string;
  threshold: number;
  timeLockSeconds: number;
  /** null when all zeros: then changing the config takes a member vote. 'burned': a small-order key, which must sign
   *  every config change and no key can sign for, so the config never changes. */
  configAuthority: { address: string; kind: MemberKind } | null;
  members: Member[];
};
export type SquadsV3Facts = { type: 'squads_v3'; program: string; multisig: string; threshold: number; authorityIndex: number; members: Member[] };
export type CoralFacts = { type: 'coral'; program: string; multisig: string; threshold: number; nonce: number; ownerSetSeqno: number; members: Member[] };
export type GovernanceFacts = {
  type: 'governance';
  program: string;
  governance: string;
  accountType: number;
  realm: string;
  governedAccount: string;
  /** The program is in the Realms registry (GOVERNANCE_PROGRAMS). */
  listed: boolean;
};
export type StakePoolFacts = {
  type: 'stake_pool';
  program: string;
  pool: string;
  manager: KeyRef;
  staker: KeyRef;
  depositAuthority: KeyRef;
  poolMint: string;
  withdrawBump: number;
};
/** A native post-quantum key that signs as the address itself, with no account program in between: its scheme's identifier and name. */
export type PqKeyFacts = { type: 'pq_key'; scheme: number; name: string };
export type ControllerFacts = SquadsV4Facts | SquadsV3Facts | CoralFacts | GovernanceFacts | StakePoolFacts;
export type ControllerType = ControllerFacts['type'];

/** 'self': a Squads v3 multisig's own address (authority 0), which its program signs as only for the multisig's own
 *  instructions; signerAddresses lists it, and resolve() never verifies it as a controller. */
export type SignerRole = 'vault' | 'self' | 'authority' | 'signer' | 'governance' | 'treasury' | 'withdraw_authority';
export type SignerAddress = { role: SignerRole; index: number | null; address: string };

/** An account the caller already read: bytes null when it arrived parsed (jsonParsed). */
export type Known = { owner: string; bytes: Uint8Array | null; space: number | null };

export type ResolveRequest = {
  /** A program-derived address. */
  address: string;
  /** The account the caller read, null for no account, undefined (or left out) to have it read. */
  known?: Known | null;
  /** Controller accounts to try before history: one counts only when `address` derives from it as read now. */
  candidates?: readonly string[];
  /** The address may get a pass over its latest transactions. */
  history?: boolean;
  /** Pass 2: a ProgramData with its deploy slot, or a loader-v4 program with its slot. */
  related?: { address: string; lastSlot?: number }[];
};

/** 'account': the address's own account. 'known': one of the request's candidates. */
export type Found = { source: 'account' } | { source: 'known' } | { source: 'transaction'; signature: string };

export type Gap =
  | { code: 'no_history' }
  | { code: 'not_matched'; examined: number; oldestTime: number | null }
  | { code: 'calls'; limit: number }
  | { code: 'time'; limitMs: number }
  | { code: 'derivations'; limit: number }
  | { code: 'rpc_refused' }
  | { code: 'rpc_error' }
  | { code: 'not_tried' }
  | { code: 'skipped'; limit: number }
  | { code: 'account_cut'; read: number; space: number }
  | { code: 'v4_multisig_account' }
  | { code: 'v3_multisig_account' }
  | { code: 'no_crypto' };
export type GapCode = Gap['code'];

export type Node =
  | { address: string; status: 'verified'; controller: (ControllerFacts & { role: SignerRole; index: number | null }) | (PqKeyFacts & { role: 'key'; index: null }); found: Found }
  | { address: string; status: 'not_identified'; gap: Gap };

/** The start of the history the RPC serves: time in ms, null when getBlockTime was not read; full when it is slot 0. */
export type HistoryFloor = { slot: number; time: number | null; full: boolean };

export type ResolveResult = {
  nodes: Map<string, Node>;
  floor: HistoryFloor | null;
  /** context.slot of the account reads only. */
  slots: { min: number; max: number } | null;
  /** getTransaction replies examined (null replies not counted). */
  transactions: number;
  stats: { calls: number; byMethod: Record<string, number>; derivations: number; missing: number; ms: number };
};

export type ScanLimits = {
  readonly passes: readonly ('latest' | 'related')[];
  readonly maxCalls: number;
  readonly deadlineMs: number;
  readonly timeoutMs: number;
  readonly retryMs: readonly number[];
  readonly maxCandidates: number;
  readonly candidateDerivations: number;
  readonly historyTargets: number;
  readonly sigLimit: number;
  readonly txsPerTarget: number;
  readonly txsTotal: number;
  readonly concurrency: number;
  readonly reserveCalls: number;
  readonly accountsPerCall: number;
  readonly accountSlice: number;
  readonly maxVaultIndex: number;
  readonly sameTxIndices: number;
  readonly v3MaxIndex: number;
  readonly stakePoolMaxAccounts: number;
  readonly maxDerivations: number;
  readonly maxTxVersion: number;
  readonly commitment: 'processed' | 'confirmed' | 'finalized';
};

export type AuthorityEngine = { resolve(requests: readonly ResolveRequest[], options?: { signal?: AbortSignal }): Promise<ResolveResult> };

export type ProgramLists = { governancePrograms?: ReadonlySet<string>; stakePoolPrograms?: ReadonlySet<string> };
export type AccountBytes = { owner: string; bytes: Uint8Array | null; space?: number | bigint | null };

export type MintBase = { mintAuthority: string | null; supply: bigint; decimals: number; initialized: boolean; freezeAuthority: string | null };
export type SplMultisig = { m: number; n: number; initialized: boolean; signers: string[] };
export type TokenAccountBase = {
  mint: string;
  owner: string;
  amount: bigint;
  delegate: string | null;
  state: 'uninitialized' | 'initialized' | 'frozen';
  isNative: bigint | null;
  delegatedAmount: bigint;
  closeAuthority: string | null;
};

export declare const SCAN_LIMITS: ScanLimits;
export declare function createAuthorityEngine(options: {
  endpoints: readonly string[];
  historyEndpoints?: readonly string[];
  fetch?: (input: string, init: RequestInit) => Promise<Response>;
  limits?: Partial<ScanLimits>;
}): AuthorityEngine;

export declare function controllerOfAccount(address: string, account: AccountBytes | null | undefined, options?: ProgramLists): ControllerFacts | null;
export declare function controllerTypeOfHead(account: AccountBytes | null | undefined, options?: ProgramLists): ControllerType | null;
export declare function signerAddresses(facts: ControllerFacts, options?: { vaults?: number; v3Authorities?: number }): Promise<SignerAddress[]>;
export declare function memberKeysToAct(facts: ControllerFacts | null | undefined): number | null;

export declare function decodeMintBase(bytes: Uint8Array | null | undefined): MintBase | null;
export declare function decodeSplMultisig(bytes: Uint8Array | null | undefined): SplMultisig | null;
export declare function decodeTokenAccountBase(bytes: Uint8Array | null | undefined): TokenAccountBase | null;
export declare function tokenAccountType(account: AccountBytes | null | undefined): 'mint' | 'account' | 'multisig' | null;

export declare const GOVERNANCE_PROGRAMS: ReadonlySet<string>;
