import { address, createSolanaRpc, getAddressDecoder, isAddress, isOffCurveAddress, type Address } from '@solana/kit';
import type { Key } from '../copy';
import controllers from '../data/controllers.json';
import { MAINNET_PUBLIC_RPC, mainnetEpochOfSlot, rpcHost } from './cluster';
import { SHOWN_TOKENS } from './constants';
import { exactUnits } from './format';
import { fetchHoldings, fetchSymbols, fetchUsdPrices, jupiterDeadline, WSOL_MINT, type Holdings } from './jupiter';
import {
  controllerOfAccount,
  controllerTypeOfHead,
  createAuthorityEngine,
  decodeMintBase,
  decodeSplMultisig,
  decodeTokenAccountBase,
  memberKeysToAct,
  SCAN_LIMITS,
  signerAddresses,
  tokenAccountType,
} from './authority/index.mjs';
import type {
  ControllerFacts,
  Found as EngineFound,
  Gap,
  HistoryFloor,
  Known,
  MemberKind as EngineMemberKind,
  ResolveResult,
  SignerRole,
} from './authority/index.mjs';

// api.mainnet-beta.solana.com answers 403 to browser requests (any Origin header), so default to a CORS-friendly
// public RPC. That one refuses indexed calls (getTokenAccountsByOwner), so token balances come from Jupiter
// unless a keyed RPC is configured.
const CUSTOM_RPC = import.meta.env.VITE_SOLANA_RPC;
const RPC_URL = CUSTOM_RPC || MAINNET_PUBLIC_RPC;
const rpc = createSolanaRpc(RPC_URL);
/** Host for the source line. Never the URL: VITE_SOLANA_RPC can carry ?api-key=. Never logged. */
const RPC_HOST = rpcHost(RPC_URL);
/** Enough for ProgramData (45), Buffer (37), a Program account (36) and LoaderV4State (48). */
const HEAD_BYTES = 48;
/** A value lookup gives Jupiter at most this long; fetchUsdPrices keeps 5 s of it in reserve, so a price waits <= 5 s. */
const VALUE_BUDGET_MS = 10_000;
const addressDecoder = getAddressDecoder();
/** Program-derived authority → the controller account it derived from at the last census read. A hint on where to look,
 *  never evidence: a lookup counts it only once it has read that account and derived the authority from it. */
const KNOWN_CONTROLLERS: Readonly<Record<string, string>> = controllers;

const SYSTEM_PROGRAM: string = '11111111111111111111111111111111';
const TOKEN_PROGRAM: string = 'TokenkegQfeZyiNwAJbNbGKPFXCWuBvf9Ss623VQ5DA';
const TOKEN_2022_PROGRAM: string = 'TokenzQdBNbLqP5VEhdkAS6EPFLC1PHnBqCXEpPxuEb';
const STAKE_PROGRAM: string = 'Stake11111111111111111111111111111111111111';
const VOTE_PROGRAM: string = 'Vote111111111111111111111111111111111111111';
const NATIVE_LOADER: string = 'NativeLoader1111111111111111111111111111111';
const LOADER_UPGRADEABLE: string = 'BPFLoaderUpgradeab1e11111111111111111111111';
const LOADER_V4: string = 'LoaderV411111111111111111111111111111111111';
const LOADERS_IMMUTABLE = new Set<string>([
  'BPFLoader2111111111111111111111111111111111',
  'BPFLoader1111111111111111111111111111111111',
]);
const NONCE_ACCOUNT_SPACE = 80n;

/** Small-order Ed25519 encodings. They decode as curve points, but no key can sign for them,
 *  so an authority set to one of them (typically the all-zero System Program id) is burned. */
const SMALL_ORDER = new Set<string>(
  [
    '0000000000000000000000000000000000000000000000000000000000000000',
    '0100000000000000000000000000000000000000000000000000000000000000',
    'ecffffffffffffffffffffffffffffffffffffffffffffffffffffffffffff7f',
    '26e8958fc2b227b045c3f489f2ef98f0d5dfac05d3c63339b13802886d53fc05',
    '26e8958fc2b227b045c3f489f2ef98f0d5dfac05d3c63339b13802886d53fc85',
    'c7176a703d4dd84fba3c0b760d10670f2a2053fa2c39ccc64ec7fd7792ac037a',
    'c7176a703d4dd84fba3c0b760d10670f2a2053fa2c39ccc64ec7fd7792ac03fa',
  ].map((hex) => addressDecoder.decode(Uint8Array.from(hex.match(/../g)!.map((b) => parseInt(b, 16))))),
);

/** 'exposed': an Ed25519 point, so a private key exists and the address reveals its public key.
 *  'pda': off the curve, so no Ed25519 private key exists: a program controls it, or a native post-quantum key signs for
 *  it, which only a transaction it signed can show (PqKeyController). */
export type KeyKind = 'exposed' | 'pda';
/** A multisig member's or a pool role's key kind; 'burned': a small-order address no key can sign for. */
export type MemberKind = KeyKind | 'burned';
/** An SPL Token multisig: any `m` of its signers can act for it; its own address signs nothing. */
export type Multisig = { m: number; signers: { address: Address; kind: KeyKind }[] };

/** What a scan reports while it runs: 'controllers' when the controller lookup starts. */
export type ScanStage = 'controllers';
export type ScanOptions = { signal?: AbortSignal; onStage?: (stage: ScanStage) => void };

/** A Squads or Coral member and its permissions: Squads v4 from its mask; Squads v3 members and Coral owners hold all
 *  three. */
export type Member = { address: Address; kind: MemberKind; initiate: boolean; vote: boolean; execute: boolean };
/** Where the controller was found: the address's own account, the list of known controllers, or a transaction that names
 *  the address. In each case the controller account was read and the address derived from it, or is that account. A
 *  post-quantum key has no account: the address was derived from the public key in a transaction it signed. */
export type Found = { source: 'account' } | { source: 'known' } | { source: 'transaction'; signature: string };
export type ThresholdController = {
  type: 'squads_v4' | 'squads_v3' | 'coral';
  program: Address;
  multisig: Address;
  /** vault (v4), authority (v3 >= 1), signer (Coral), multisig (the scanned multisig account itself). A Squads v3
   *  multisig's own address (authority 0) is signed as only for its own instructions, so it controls no authority. */
  role: 'vault' | 'authority' | 'signer' | 'multisig';
  index: number | null;
  threshold: number;
  members: Member[];
  /** memberKeysToAct: fewest distinct Ed25519 members that can propose, approve and execute; null when they cannot alone. */
  memberKeys: number | null;
  /** v4 seconds; null for v3 and Coral, which cannot hold one. */
  timeLockSeconds: number | null;
  /** v4 only; null when none. 'burned': an address no key can sign for, which every config change needs, so the
   *  members, threshold and time lock can never change. */
  configAuthority: { address: Address; kind: MemberKind } | null;
};
export type DaoController = { type: 'governance'; program: Address; governance: Address; role: 'governance' | 'treasury'; realm: Address; listed: boolean };
export type PoolController = {
  type: 'stake_pool';
  program: Address;
  pool: Address;
  role: 'withdraw_authority';
  manager: { address: Address; kind: MemberKind };
  staker: { address: Address; kind: MemberKind };
  poolMint: Address;
  /** Mint card: the pool's mint is the scanned mint. null elsewhere. */
  poolMintMatches: boolean | null;
  /** Pool card: the pool mint's mint authority is the withdraw authority. null elsewhere. */
  mintAuthorityMatches: boolean | null;
};
/** A native post-quantum key that signs as the address itself. `scheme`: the name of its signature scheme. */
export type PqKeyController = { type: 'pq_key'; role: 'key'; scheme: string };
export type Controller = (ThresholdController | DaoController | PoolController | PqKeyController) & { found: Found };
export type GapCode =
  | 'no_history'
  | 'not_matched'
  | 'calls'
  | 'time'
  | 'derivations'
  | 'rpc_refused'
  | 'rpc_error'
  | 'not_tried'
  | 'skipped'
  | 'account_cut'
  | 'v4_multisig_account'
  | 'v3_multisig_account'
  | 'no_crypto'
  /** Scan's own: a row on a scanned controller's card, which looks up no controller. */
  | 'on_card';
/** Why the controller of a program-derived address is not identified. */
export type ControllerGap = {
  code: GapCode;
  /** no_history: where the RPC's history starts (time in ms); null when it did not say. */
  floor?: HistoryFloor | null;
  /** not_matched: transactions read, and the block time in ms of the oldest one read. */
  examined?: number;
  oldestTime?: number | null;
  /** calls, derivations, skipped: a count; time: seconds. */
  limit?: number;
  /** account_cut: the bytes Scan reads of an account. */
  read?: number;
};
/** null means "no authority" (revoked, unset or burned). For a multisig, `kind` is 'exposed' when at least `m` of its
 *  signers are Ed25519 keys. A program-derived address without a multisig can carry the controller the lookup
 *  identified, or the gap that says why it did not. */
export type Authority = { address: Address; kind: KeyKind; multisig?: Multisig; controller?: Controller; gap?: ControllerGap } | null;
/** An address a scanned controller signs as, and its SOL (null when not read). */
export type SignsAs = { role: SignerRole; index: number | null; address: Address; sol: number | null };
/** Who can change a program: an authority, null (no upgrade authority), closed, built-in, or undefined (unknown). */
export type ProgramControl = Authority | 'closed' | 'builtin' | undefined;

/** Tokens an authority acts on, and their USD value at Jupiter's price. A fact line, never a score. */
export type TokenValue = {
  scope: 'supply' | 'balance' | 'allowance';
  mint: Address;
  /** UI amount, for the USD value and for whether anything is held; null when Scan did not compute it. */
  amount: number | null;
  /** The same amount as an exact decimal string, never rounded; this is what the card shows. null when amount is. */
  amountText: string | null;
  usd?: number;
  /** ok: usd is set. none: Jupiter has no price. failed: the lookup failed. zero: the amount is 0, so no lookup ran.
   *  not_computed: amount is null, so no lookup ran. */
  price: 'ok' | 'none' | 'failed' | 'zero' | 'not_computed';
  /** Allowance only: the delegated amount is larger than the balance. The token program refuses a transfer larger than
   *  the balance, a delegate's included, so the delegate can move the whole balance and no more: `amount` stays the
   *  allowance, while `usd` and `price` are the balance's. */
  exceedsBalance?: true;
};

export type ControlRow = {
  label: Key;
  /** undefined: the field was missing or malformed in the read (evidence 'not_read'). null: no authority (verified). */
  authority: Authority | undefined;
  critical: boolean;
  /** Delegate rows only: the most this delegate can move (delegatedAmount). */
  allowance?: TokenValue;
};

/** A stake account's lockup, as the stake program applies it to a withdrawal. */
export type Lockup = {
  /** 0n = no date set. */
  unixTimestamp: bigint;
  /** 0n = no epoch set. */
  epoch: bigint;
  /** Epoch of the slot the stake account was read at (mainnet: slot / 432,000). */
  currentEpoch: bigint;
  /** unixTimestamp > device time (s) OR epoch > currentEpoch: until both pass, a withdrawal needs the custodian. */
  inForce: boolean;
};

export type TokenHolding = {
  mint: Address;
  amount: bigint;
  uiAmount: number;
  symbol?: string;
  name?: string;
  /** False when Jupiter does not verify the mint: symbols like "NVDA" are often spam copies. */
  verified?: boolean;
  usd?: number;
};

/** Where and when this result read the chain. */
export type ReadInfo = {
  /** Lowest and highest context.slot among the RPC responses used (equal for a one-read scan). */
  slots: { min: bigint; max: bigint };
  /** Device clock when the scan finished, ms since 1970; shown in UTC. */
  at: number;
  /** RPC host name only; null if the URL does not parse. */
  rpcHost: string | null;
  /** What Jupiter supplied on this result. holdings: token balances and at least one price. balances: token balances,
   *  but no price came back. prices: prices only (the balances came from the RPC or there were none). */
  jupiter: 'none' | 'prices' | 'holdings' | 'balances';
  /** getTransaction replies the controller lookup examined; left out when it examined none. */
  transactions?: number;
};

type WalletCard = {
  kind: 'wallet';
  key: KeyKind;
  sol: number;
  solUsd?: number;
  tokens: TokenHolding[];
  tokensAvailable: boolean;
  totalUsd?: number;
  pricesPartial: boolean;
  /** A price lookup (SOL's included) still failed after retries, e.g. under rate limiting. */
  pricesFailed: boolean;
  /** The symbol lookup still failed after retries, so names and "Unverified" badges are missing. */
  symbolsFailed: boolean;
  /** Key 'pda' only: the controller the lookup identified, or why it did not. */
  controller?: Controller;
  gap?: ControllerGap;
};
type ProgramCard = {
  kind: 'program';
  control: ProgramControl;
  /** The slot of its last deploy, from the account that holds its upgrade authority; left out when its loader keeps none. */
  deploySlot?: number;
};
type ControlledCard = {
  kind: 'controlled';
  title: Key;
  body: Key;
  rows: ControlRow[];
  /** 'holding': the keys are the holder's own (token account, stake, vote, nonce). 'authority': a mint, ProgramData,
   *  buffer or SPL multisig, whose keys act for everyone who uses it. */
  subject: 'holding' | 'authority';
  sol?: number;
  scanTarget?: Address;
  /** Token accounts: the mint, for the Scan mint button. */
  mintTarget?: Address;
  /** Mint: supply. Token account: balance. */
  value?: TokenValue;
  lockup?: Lockup;
  /** Token accounts: the account's state is frozen, so the token program refuses transfers out of it until the mint's
   *  freeze authority thaws it. Its rows still show who holds each authority once it is thawed. */
  frozen?: true;
  /** Controller cards: every address the scanned controller signs as. */
  signsAs?: SignsAs[];
  /** Controller cards: the owner program, and who can upgrade it. */
  owner?: Address;
  ownerControl?: ProgramControl;
  /** A Token-2022 mint the RPC returned undecoded: its extensions were not read. */
  extensionsNotRead?: true;
};
type AccountCard = { kind: 'account'; owner: Address; ownerControl: ProgramControl };
type Card = WalletCard | ProgramCard | ControlledCard | AccountCard;

export type SolanaReport = { address: Address; read: ReadInfo } & Card;

/** A card and what Jupiter supplied for it. */
type Scanned = { card: Card; jupiter: ReadInfo['jupiter'] };
/** A card that used no Jupiter data. */
const chainOnly = (card: Card): Scanned => ({ card, jupiter: 'none' });

export function keyKind(a: Address): KeyKind {
  return isOffCurveAddress(a) ? 'pda' : 'exposed';
}

/** null: no authority (JSON null, or a small-order address no key can sign for). undefined: the field is missing or not
 *  an address, so the authority was not read. */
function authorityOf(value: unknown): Authority | undefined {
  if (value === null) return null;
  if (typeof value !== 'string' || !isAddress(value)) return undefined;
  const a = address(value);
  if (SMALL_ORDER.has(a)) return null;
  return { address: a, kind: keyKind(a) };
}

/** The address in `value`, or undefined when it is not one. */
function addressOf(value: unknown): Address | undefined {
  return typeof value === 'string' && isAddress(value) ? address(value) : undefined;
}

function multisigOf(info: Record<string, unknown>): Multisig | null {
  const m = Number(info.numRequiredSigners);
  const signers = (info.signers as unknown[] | undefined) ?? [];
  if (info.isInitialized !== true || !Number.isInteger(m) || m < 1 || signers.length < m) return null;
  const resolved = signers.filter((s): s is string => typeof s === 'string').map((s) => ({ address: address(s), kind: keyKind(address(s)) }));
  return { m, signers: resolved };
}

function multisigAuthority(a: Address, multisig: Multisig): Authority {
  const exposed = multisig.signers.filter((s) => s.kind === 'exposed').length;
  return { address: a, kind: exposed >= multisig.m ? 'exposed' : 'pda', multisig };
}

function base64Bytes(b64: string): Uint8Array {
  const bin = atob(b64);
  const out = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
  return out;
}

/** The bytes of `[base64, 'base64']` account data; null for anything else. */
function base64Data(data: unknown): Uint8Array | null {
  if (!Array.isArray(data) || data[1] !== 'base64' || typeof data[0] !== 'string') return null;
  try {
    return base64Bytes(data[0]);
  } catch {
    return null;
  }
}

/** Account header plus the first bytes of its data. */
type Head = { owner: string; executable: boolean; lamports: bigint; space: bigint; bytes: Uint8Array };
/** A jsonParsed account, and the slot of the response it came in. */
type Parsed = { program: string; type: string; info: Record<string, unknown>; slot: bigint };
/** An account the RPC could not parse, which jsonParsed returns as `[base64, 'base64']`: its full bytes. */
type Raw = { raw: Uint8Array; space: bigint; slot: bigint };

const isRaw = (p: Parsed | Raw | null): p is Raw => p !== null && 'raw' in p;
/** The nonce, stake and vote cards read only parsed accounts: an undecoded one counts as no match. */
const parsedOnly = (p: Parsed | Raw | null): Parsed | null => (isRaw(p) ? null : p);

/** An account in a base64 reply. */
type AccountReply = { owner: unknown; executable: boolean; lamports: unknown; space: unknown; data: unknown };
const headOf = (value: AccountReply): Head => ({
  owner: value.owner as string,
  executable: value.executable,
  lamports: value.lamports as bigint,
  space: value.space as bigint,
  bytes: base64Data(value.data) ?? new Uint8Array(),
});

/** The reads of one scan. Each response's context.slot is noted, so the result can state the slots it read at. One
 *  reader per scan keeps two overlapping scans from mixing their slots. Every call carries the scan's signal, so a
 *  newer scan cancels the reads of an older one. */
function createReader(signal?: AbortSignal) {
  let min: bigint | undefined;
  let max: bigint | undefined;
  let transactions = 0;
  const send = { abortSignal: signal };
  const noteSlot = (slot: bigint) => {
    if (min === undefined || slot < min) min = slot;
    if (max === undefined || slot > max) max = slot;
  };
  const note = <T extends { context: { slot: bigint } }>(res: T): T => {
    noteSlot(res.context.slot);
    return res;
  };
  return {
    /** The slot of an account read the controller lookup made. */
    noteSlot,
    /** getTransaction replies the controller lookup examined. */
    addTransactions(n: number) {
      transactions += n;
    },
    transactions: () => transactions,

    /** Account header plus the first `length` bytes of its data. */
    async head(a: Address, length = HEAD_BYTES): Promise<Head | null> {
      const { value } = note(await rpc.getAccountInfo(a, { encoding: 'base64', dataSlice: { offset: 0, length } }).send(send));
      return value ? headOf(value) : null;
    },

    /** Several accounts' headers plus the first `length` bytes of each, in one call. */
    async many(addresses: Address[], length: number): Promise<(Head | null)[]> {
      const { value } = note(await rpc.getMultipleAccounts(addresses, { encoding: 'base64', dataSlice: { offset: 0, length } }).send(send));
      return value.map((v) => (v ? headOf(v) : null));
    },

    /** A jsonParsed account, or its full bytes when the RPC could not parse it and returned base64. */
    async parsed(a: Address): Promise<Parsed | Raw | null> {
      const { context, value } = note(await rpc.getAccountInfo(a, { encoding: 'jsonParsed' }).send(send));
      const data = value?.data as { program: string; parsed: { type: string; info?: Record<string, unknown> } } | unknown[] | undefined;
      if (!value || !data) return null;
      if (Array.isArray(data)) {
        const raw = base64Data(data);
        return raw ? { raw, space: value.space, slot: context.slot } : null;
      }
      return { program: data.program, type: data.parsed.type, info: data.parsed.info ?? {}, slot: context.slot };
    },

    /** A failed lookup would silently fall back to the wrong single-key label, so it is retried once, and then the
     *  error reaches the usual "try again" message. */
    async multipleParsed(addresses: Address[]) {
      const fetchAccounts = () => rpc.getMultipleAccounts(addresses, { encoding: 'jsonParsed' }).send(send);
      return note(await fetchAccounts().catch(fetchAccounts)).value;
    },

    async tokenAccounts(owner: Address, programId: Address) {
      return note(await rpc.getTokenAccountsByOwner(owner, { programId }, { encoding: 'jsonParsed' }).send(send)).value;
    },

    /** The mint's UI supply as the RPC computes it, multiplier or accrued interest applied. */
    async tokenSupply(mint: Address): Promise<string> {
      return note(await rpc.getTokenSupply(mint).send(send)).value.uiAmountString;
    },

    /** Lowest and highest slot read so far. Every scan reads its address first, so there always is one. */
    slots(): { min: bigint; max: bigint } {
      if (min === undefined || max === undefined) throw new Error('Nothing was read yet.');
      return { min, max };
    },
  };
}
type Reader = ReturnType<typeof createReader>;

/** Rows whose authority the token program checks with `validate_owner`, which accepts a multisig.
 *  The token-metadata update authority, and the confidential-transfer authority for UpdateMint and
 *  ApproveAccount, must sign themselves, so they are left as is. */
const NO_MULTISIG_ROWS = new Set<Key>(['rowMetadataUpdate', 'rowConfidential']);

/** SPL Token and Token-2022, as deployed on mainnet, accept a multisig account owned by either token program
 *  wherever they call `validate_owner`: then m of its signers sign instead and the multisig's own signature is
 *  ignored. Show those signers rather than the multisig's own key.
 *
 *  The same call returns the controller lookup's `known` accounts: every authority it reads, plus the
 *  program-derived authorities of NO_MULTISIG_ROWS rows and `extra`, which are never multisig candidates. An account
 *  the RPC could not parse (a Squads, Coral, governance or pool account) comes with its bytes, a parsed one with null
 *  bytes, no account as null. With no multisig candidate there is no call, and the lookup reads the accounts itself. */
async function resolveMultisigs(r: Reader, rows: ControlRow[], extra: Address[] = []): Promise<{ rows: ControlRow[]; known: Map<Address, Known | null> }> {
  const known = new Map<Address, Known | null>();
  const candidates = new Set(rows.flatMap((row) => (row.authority && !NO_MULTISIG_ROWS.has(row.label) ? [row.authority.address] : [])));
  if (candidates.size === 0) return { rows, known };
  const others = rows.flatMap((row) => (lookedUp(row.authority) && NO_MULTISIG_ROWS.has(row.label) ? [row.authority.address] : []));
  const batch = [...new Set([...candidates, ...others, ...extra])];
  const value = await r.multipleParsed(batch);
  const found = new Map<string, Multisig>();
  value.forEach((account, i) => {
    known.set(batch[i], account ? { owner: account.owner as string, bytes: base64Data(account.data), space: Number(account.space) } : null);
    const data = account?.data as { parsed?: { type?: string; info?: Record<string, unknown> } } | unknown[] | undefined;
    const tokenOwned = account?.owner === TOKEN_PROGRAM || account?.owner === TOKEN_2022_PROGRAM;
    if (!candidates.has(batch[i]) || !tokenOwned || !data || Array.isArray(data) || data.parsed?.type !== 'multisig') return;
    const multisig = multisigOf(data.parsed.info ?? {});
    if (multisig) found.set(batch[i], multisig);
  });
  return {
    rows: rows.map((row) => {
      const multisig = row.authority && !NO_MULTISIG_ROWS.has(row.label) ? found.get(row.authority.address) : undefined;
      return multisig && row.authority ? { ...row, authority: multisigAuthority(row.authority.address, multisig) } : row;
    }),
    known,
  };
}

// The controller lookup: one engine run per card over the card's program-derived authorities (an SPL Token multisig
// shows its signers instead). It asks only the configured RPC, the one the card itself was read from.

/** A program-derived authority the lookup takes: off the curve and not an SPL Token multisig. */
const lookedUp = (a: Authority | undefined): a is NonNullable<Authority> => !!a && a.kind === 'pda' && !a.multisig;

/** A ProgramData account with the slot of its last deploy, or a loader-v4 program with its slot: its history is read
 *  too when the authority's own latest transactions filled the list and named no controller. */
type Related = { address: Address; lastSlot?: number };
type Lookup = { address: Address; known?: Known | null; history: boolean; related?: Related[] };
type Looked = { controller: Controller } | { gap: ControllerGap };

const KIND: Readonly<Record<EngineMemberKind, MemberKind>> = { single_key: 'exposed', pda: 'pda', burned: 'burned' };
const keyRef = (k: { address: string; kind: EngineMemberKind }) => ({ address: k.address as Address, kind: KIND[k.kind] });

const foundOf = (found: EngineFound): Found => (found.source === 'transaction' ? { source: 'transaction', signature: found.signature } : { source: found.source });

/** The engine's facts about a controller, as Scan shows them. Null when `role` is not one that controller has. */
function controllerOf(
  facts: ControllerFacts,
  role: SignerRole | 'multisig',
  index: number | null,
  engineFound: EngineFound,
  context: { mint?: Address; mintAuthorityMatches?: boolean } = {},
): Controller | null {
  const program = facts.program as Address;
  const found = foundOf(engineFound);
  switch (facts.type) {
    case 'squads_v4':
    case 'squads_v3':
    case 'coral': {
      if (role !== 'vault' && role !== 'authority' && role !== 'signer' && role !== 'multisig') return null;
      const v4 = facts.type === 'squads_v4' ? facts : null;
      const config = v4?.configAuthority;
      return {
        type: facts.type, program, multisig: facts.multisig as Address, role, index, threshold: facts.threshold,
        members: facts.members.map((m) => ({ ...keyRef(m), initiate: m.initiate, vote: m.vote, execute: m.execute })),
        memberKeys: memberKeysToAct(facts),
        timeLockSeconds: v4 ? v4.timeLockSeconds : null,
        configAuthority: config ? keyRef(config) : null,
        found,
      };
    }
    case 'governance':
      if (role !== 'governance' && role !== 'treasury') return null;
      return { type: 'governance', program, governance: facts.governance as Address, role, realm: facts.realm as Address, listed: facts.listed, found };
    case 'stake_pool':
      if (role !== 'withdraw_authority') return null;
      return {
        type: 'stake_pool', program, pool: facts.pool as Address, role, manager: keyRef(facts.manager), staker: keyRef(facts.staker),
        poolMint: facts.poolMint as Address,
        poolMintMatches: context.mint ? facts.poolMint === context.mint : null,
        mintAuthorityMatches: context.mintAuthorityMatches ?? null,
        found,
      };
  }
}

/** An engine gap as the result states it: a time limit in seconds, the history floor with no_history. */
function gapOf(gap: Gap, floor: HistoryFloor | null): ControllerGap {
  switch (gap.code) {
    case 'no_history':
      return { code: gap.code, floor };
    case 'not_matched':
      return { code: gap.code, examined: gap.examined, oldestTime: gap.oldestTime };
    case 'calls':
    case 'derivations':
    case 'skipped':
      return { code: gap.code, limit: gap.limit };
    case 'time':
      return { code: gap.code, limit: gap.limitMs / 1000 };
    case 'account_cut':
      return { code: gap.code, read: gap.read };
    default:
      return { code: gap.code };
  }
}

/** One engine run for a card's program-derived addresses; no lookup, no call. An address in KNOWN_CONTROLLERS goes with
 *  its account there, to try before history. Calls onStage('controllers') before the run. The slots of its account
 *  reads and the transactions it examined go to the reader. Never shows an error: every failure is a gap code, and
 *  only the caller's own abort rejects. */
async function lookupControllers(r: Reader, lookups: Lookup[], options: ScanOptions, context: { mint?: Address } = {}): Promise<Map<Address, Looked>> {
  const out = new Map<Address, Looked>();
  if (lookups.length === 0) return out;
  options.onStage?.('controllers');
  const requests = lookups.map((l) => (Object.hasOwn(KNOWN_CONTROLLERS, l.address) ? { ...l, candidates: [KNOWN_CONTROLLERS[l.address]] } : l));
  let result: ResolveResult;
  try {
    result = await createAuthorityEngine({ endpoints: [RPC_URL] }).resolve(requests, { signal: options.signal });
  } catch (e) {
    if (options.signal?.aborted) throw e;
    for (const l of lookups) out.set(l.address, { gap: { code: 'rpc_error' } });
    return out;
  }
  if (result.slots) {
    r.noteSlot(BigInt(result.slots.min));
    r.noteSlot(BigInt(result.slots.max));
  }
  r.addTransactions(result.transactions);
  for (const [a, node] of result.nodes) {
    const facts = node.status === 'verified' ? node.controller : null;
    const controller: Controller | null =
      node.status !== 'verified' || !facts ? null
        : facts.type === 'pq_key' ? { type: 'pq_key', role: 'key', scheme: facts.name, found: foundOf(node.found) }
          : controllerOf(facts, facts.role, facts.index, node.found, context);
    out.set(a as Address, controller ? { controller } : { gap: node.status === 'verified' ? { code: 'rpc_error' } : gapOf(node.gap, result.floor) });
  }
  return out;
}

/** `a` with the controller, or the gap, the lookup found for it. */
function withController(a: Authority | undefined, found: Map<Address, Looked>): Authority | undefined {
  const hit = lookedUp(a) ? found.get(a.address) : undefined;
  return hit && a ? { ...a, ...hit } : a;
}

/** A card's lookups, in card order: the supply and fund authorities first, with a pass over their history, then the
 *  other rows from their accounts only. */
function rowLookups(rows: ControlRow[], known: Map<Address, Known | null>, related?: Related): Lookup[] {
  const lookup = (a: Address, history: boolean): Lookup => ({
    address: a, history, ...(known.has(a) && { known: known.get(a) }), ...(history && related && { related: [related] }),
  });
  const pdas = (critical: boolean) => rows.flatMap((row) => (row.critical === critical && lookedUp(row.authority) ? [row.authority.address] : []));
  return [...pdas(true).map((a) => lookup(a, true)), ...pdas(false).map((a) => lookup(a, false))];
}

/** A card's rows with the controllers the lookup found. */
async function lookupRows(
  r: Reader,
  rows: ControlRow[],
  options: ScanOptions,
  { known = new Map(), related, mint }: { known?: Map<Address, Known | null>; related?: Related; mint?: Address } = {},
): Promise<ControlRow[]> {
  const found = await lookupControllers(r, rowLookups(rows, known, related), options, { mint });
  if (found.size === 0) return rows;
  return rows.map((row) => {
    const authority = withController(row.authority, found);
    return authority === row.authority ? row : { ...row, authority };
  });
}

/** A program's, or an owner program's, upgrade authority with the controller the lookup found. */
async function lookupControl(r: Reader, { control, related }: { control: ProgramControl; related?: Related }, options: ScanOptions): Promise<ProgramControl> {
  if (control === 'closed' || control === 'builtin' || !lookedUp(control)) return control;
  const found = await lookupControllers(r, [{ address: control.address, history: true, ...(related && { related: [related] }) }], options);
  return withController(control, found);
}

/** A bincode Option<Pubkey> at `at`: null for None; undefined when the tag is neither 0 nor 1 or the key is cut off. */
function optionAuthority(bytes: Uint8Array, at: number): Authority | undefined {
  if (bytes[at] === 0) return null;
  if (bytes[at] !== 1 || bytes.length < at + 33) return undefined;
  return authorityOf(addressDecoder.decode(bytes.slice(at + 1, at + 33)));
}

/** The ProgramData address in an upgradeable program account (u32 tag 2 + address); undefined for anything else. */
function programDataOf(bytes: Uint8Array): Address | undefined {
  return bytes.length >= 36 && bytes[0] === 2 ? addressDecoder.decode(bytes.slice(4, 36)) : undefined;
}

/** Upgrade authority stored in a ProgramData account: u32 tag (3) + u64 slot + Option<Pubkey>. undefined when the
 *  account is too short to hold it. */
function programDataAuthority(bytes: Uint8Array): Authority | undefined {
  if (bytes.length < 13 || bytes[0] !== 3) return undefined;
  return optionAuthority(bytes, 12);
}

/** A little-endian u64 at `at` as a number; undefined when cut off or above 2^53. */
function u64At(bytes: Uint8Array, at: number): number | undefined {
  if (bytes.length < at + 8) return undefined;
  let n = 0n;
  for (let i = 7; i >= 0; i--) n = (n << 8n) | BigInt(bytes[at + i]);
  return n <= BigInt(Number.MAX_SAFE_INTEGER) ? Number(n) : undefined;
}

/** A ProgramData account and the slot of its last deploy (u64 @4), for the lookup's second pass. */
const deployedAt = (programData: Address, bytes: Uint8Array): Related => ({ address: programData, lastSlot: u64At(bytes, 4) });

/** Who can change `program`, owned by `loader`, and the account whose history holds its deploys. `bytes`, when given,
 *  are the first HEAD_BYTES of the program account from a read already made, so it is not read again. */
async function programControl(r: Reader, program: Address, loader: string, bytes?: Uint8Array): Promise<{ control: ProgramControl; related?: Related }> {
  if (loader === NATIVE_LOADER) return { control: 'builtin' };
  if (LOADERS_IMMUTABLE.has(loader)) return { control: null };
  if (loader !== LOADER_UPGRADEABLE && loader !== LOADER_V4) return { control: undefined };

  const head = bytes ?? (await r.head(program))?.bytes;
  if (!head) return { control: undefined };

  if (loader === LOADER_UPGRADEABLE) {
    // Program account: u32 tag (2 = Program) + programdata address.
    const programData = programDataOf(head);
    if (!programData) return { control: undefined };
    const pd = await r.head(programData);
    if (!pd) return { control: 'closed' };
    return { control: programDataAuthority(pd.bytes), related: deployedAt(programData, pd.bytes) };
  }

  // LoaderV4State: u64 slot + authority (or next version) + u64 status (2 = Finalized).
  if (head.length < 48) return { control: undefined };
  if (head[40] === 2) return { control: null };
  return { control: authorityOf(addressDecoder.decode(head.slice(8, 40))), related: { address: program, lastSlot: u64At(head, 0) } };
}

/** Token balances straight from a keyed RPC; the fallback when Jupiter is unreachable. */
async function rpcHoldings(r: Reader, a: Address): Promise<Holdings['tokens'] | null> {
  try {
    const responses = await Promise.all([TOKEN_PROGRAM, TOKEN_2022_PROGRAM].map((programId) => r.tokenAccounts(a, address(programId))));
    const byMint = new Map<string, Holdings['tokens'][number]>();
    for (const value of responses) {
      for (const { account } of value) {
        const info = account.data.parsed.info;
        const raw = BigInt(info.tokenAmount.amount);
        if (raw === 0n) continue;
        const prev = byMint.get(info.mint);
        if (prev) {
          prev.amount += raw;
          prev.uiAmount += Number(info.tokenAmount.uiAmountString);
        } else {
          byMint.set(info.mint, { mint: info.mint, amount: raw, uiAmount: Number(info.tokenAmount.uiAmountString) });
        }
      }
    }
    return [...byMint.values()];
  } catch {
    return null;
  }
}

/** A wallet: its holdings and their prices, and for a program-derived address the controller lookup alongside. */
async function scanWallet(r: Reader, a: Address, head: Head | null, options: ScanOptions): Promise<Scanned> {
  const known: Known | null = head ? { owner: head.owner, bytes: head.bytes, space: Number(head.space) } : null;
  const [scanned, found] = await Promise.all([
    walletHoldings(r, a, head?.lamports ?? 0n),
    keyKind(a) === 'pda' ? lookupControllers(r, [{ address: a, known, history: true }], options) : null,
  ]);
  const looked = found?.get(a);
  return looked && scanned.card.kind === 'wallet' ? { ...scanned, card: { ...scanned.card, ...looked } } : scanned;
}

async function walletHoldings(r: Reader, a: Address, lamports: bigint): Promise<Scanned> {
  const deadline = jupiterDeadline();
  const jup = await fetchHoldings(a, deadline);
  const held = jup?.tokens ?? (CUSTOM_RPC ? await rpcHoldings(r, a) : null);
  const tokens: TokenHolding[] = (held ?? []).map((h) => ({ mint: address(h.mint), amount: h.amount, uiAmount: h.uiAmount }));

  // One price lookup for SOL (as wrapped SOL) and every token, largest holdings first, so a capped or
  // rate-limited lookup only loses the long tail.
  const byAmount = [...tokens].sort((x, y) => y.uiAmount - x.uiAmount).map((t) => t.mint as string);
  const { prices, partial, failed } = await fetchUsdPrices([WSOL_MINT, ...byAmount], deadline);
  const solPrice = prices[WSOL_MINT];
  const sol = Number(lamports) / 1e9;
  const solUsd = solPrice !== undefined ? sol * solPrice : undefined;
  for (const t of tokens) {
    const price = prices[t.mint];
    if (price !== undefined) t.usd = t.uiAmount * price;
  }
  tokens.sort((x, y) => (y.usd ?? -1) - (x.usd ?? -1) || y.uiAmount - x.uiAmount);

  const { symbols, failed: symbolsFailed } = await fetchSymbols(tokens.slice(0, SHOWN_TOKENS).map((t) => t.mint as string), deadline);
  for (const t of tokens.slice(0, SHOWN_TOKENS)) {
    const s = symbols[t.mint];
    if (s) {
      t.symbol = s.symbol;
      t.name = s.name;
      t.verified = s.verified;
    }
  }

  const tokenUsd = tokens.reduce((sum, t) => sum + (t.usd ?? 0), 0);
  const anyPriced = solUsd !== undefined || tokens.some((t) => t.usd !== undefined);
  // Without a SOL price a USD headline would silently leave the SOL out, so show the SOL amount instead.
  const totalUsd = !anyPriced || (solUsd === undefined && sol > 0) ? undefined : (solUsd ?? 0) + tokenUsd;
  const pricesPartial = partial || tokens.some((t) => t.usd === undefined) || (solUsd === undefined && sol > 0);

  return {
    card: {
      kind: 'wallet', key: keyKind(a), sol, solUsd, tokens, tokensAvailable: held !== null, totalUsd, pricesPartial,
      pricesFailed: failed, symbolsFailed,
    },
    // The source line names prices only when one came back, even if Jupiter answered the holdings lookup.
    jupiter: jup !== null ? (anyPriced ? 'holdings' : 'balances') : anyPriced ? 'prices' : 'none',
  };
}

const MINT_EXTENSION_ROWS: { extension: string; field: string; label: Key; critical: boolean }[] = [
  { extension: 'permanentDelegate', field: 'delegate', label: 'rowPermanentDelegate', critical: true },
  { extension: 'pausableConfig', field: 'authority', label: 'rowPause', critical: true },
  { extension: 'transferHook', field: 'authority', label: 'rowTransferHook', critical: true },
  { extension: 'mintCloseAuthority', field: 'closeAuthority', label: 'rowCloseMint', critical: true },
  { extension: 'transferFeeConfig', field: 'transferFeeConfigAuthority', label: 'rowFeeConfig', critical: true },
  { extension: 'transferFeeConfig', field: 'withdrawWithheldAuthority', label: 'rowFeeWithdraw', critical: true },
  { extension: 'confidentialTransferMint', field: 'authority', label: 'rowConfidential', critical: true },
  { extension: 'scaledUiAmountConfig', field: 'authority', label: 'rowScaledUi', critical: true },
  { extension: 'interestBearingConfig', field: 'rateAuthority', label: 'rowInterest', critical: false },
  { extension: 'tokenMetadata', field: 'updateAuthority', label: 'rowMetadataUpdate', critical: false },
  { extension: 'metadataPointer', field: 'authority', label: 'rowMetadataPointer', critical: false },
];

function mintRows(info: Record<string, unknown>): ControlRow[] {
  const rows: ControlRow[] = [
    { label: 'rowMintAuthority', authority: authorityOf(info.mintAuthority), critical: true },
    { label: 'rowFreezeAuthority', authority: authorityOf(info.freezeAuthority), critical: true },
  ];
  const extensions = (info.extensions as { extension: string; state?: Record<string, unknown> }[] | undefined) ?? [];
  for (const spec of MINT_EXTENSION_ROWS) {
    const ext = extensions.find((e) => e.extension === spec.extension);
    if (ext) rows.push({ label: spec.label, authority: authorityOf(ext.state?.[spec.field]), critical: spec.critical });
  }
  return rows;
}

/** Extensions with which the RPC scales a mint's UI amounts: a UI multiplier or accrued interest. */
const SCALED_EXTENSIONS = new Set(['scaledUiAmountConfig', 'interestBearingConfig']);

/** An amount as a number, for its USD value, and as the exact decimal string the card shows. */
type Units = { amount: number; text: string };

/** A UI amount string as the RPC writes it ("1234.5678"); null for anything else. */
function uiUnits(value: unknown): Units | null {
  if (typeof value !== 'string' || !/^\d+(\.\d+)?$/.test(value)) return null;
  const n = Number(value);
  return Number.isFinite(n) ? { amount: n, text: value } : null;
}

/** A raw token amount as the RPC writes it (a u64 in decimal); null for anything else. */
function rawAmount(value: unknown): bigint | null {
  return typeof value === 'string' && /^\d+$/.test(value) ? BigInt(value) : null;
}

/** One Jupiter price lookup for one mint. */
type Quote = { usd?: number; failed: boolean };

async function quote(mint: Address): Promise<Quote> {
  const { prices, failed } = await fetchUsdPrices([mint], Date.now() + VALUE_BUDGET_MS);
  return { usd: prices[mint], failed };
}

/** `units` of `mint` at the price in `q`. No lookup runs for 0 (zero) or for an amount Scan did not compute. */
function valued(scope: TokenValue['scope'], mint: Address, units: Units | null, q: Quote | null): TokenValue {
  if (units?.amount === 0) return { scope, mint, amount: 0, amountText: units.text, price: 'zero' };
  if (units === null || q === null) return { scope, mint, amount: null, amountText: null, price: 'not_computed' };
  const { amount, text: amountText } = units;
  if (q.usd !== undefined) return { scope, mint, amount, amountText, usd: amount * q.usd, price: 'ok' };
  return { scope, mint, amount, amountText, price: q.failed ? 'failed' : 'none' };
}

/** Mint rows whose authority acts on the supply. The close mint authority does not: Token-2022 refuses to close a mint
 *  whose supply is not 0. Nor does the withheld fee authority, which reaches only the transfer fees withheld. */
const SUPPLY_ROWS = new Set<Key>([
  'rowMintAuthority', 'rowFreezeAuthority', 'rowPermanentDelegate', 'rowPause', 'rowTransferHook', 'rowFeeConfig', 'rowConfidential', 'rowScaledUi',
]);

/** The supply a mint's authorities act on, by the census formula: raw supply / 10^decimals, or for a scaled or
 *  interest-bearing mint the RPC's UI supply, which publicnode refuses, so only a configured RPC is asked.
 *  undefined when no authority that acts on the supply is set (one not read counts as possibly set): then nothing
 *  acts on the supply and no lookup runs. */
async function mintValue(r: Reader, mint: Address, info: Record<string, unknown>, rows: ControlRow[]): Promise<TokenValue | undefined> {
  if (rows.every((row) => !SUPPLY_ROWS.has(row.label) || row.authority === null)) return undefined;
  const extensions = (info.extensions as { extension?: unknown }[] | undefined) ?? [];
  let units: Units | null = null;
  if (extensions.some((e) => SCALED_EXTENSIONS.has(e.extension as string))) {
    units = CUSTOM_RPC ? uiUnits(await r.tokenSupply(mint).catch(() => null)) : null;
  } else {
    const raw = rawAmount(info.supply);
    const decimals = Number(info.decimals);
    if (raw !== null && Number.isInteger(decimals) && decimals >= 0) {
      const n = Number(raw) / 10 ** decimals;
      if (Number.isFinite(n)) units = { amount: n, text: exactUnits(raw, decimals) };
    }
  }
  return valued('supply', mint, units, units?.amount ? await quote(mint) : null);
}

/** A token account's balance and its delegate's allowance, priced from one lookup, run only for a balance above 0.
 *  The RPC's UI amounts already apply a scaled multiplier or accrued interest, and are kept as the RPC writes them. */
async function tokenAccountValues(mint: Address, info: Record<string, unknown>): Promise<{ value: TokenValue; allowance?: TokenValue }> {
  const balance = info.tokenAmount as { amount?: unknown; uiAmountString?: unknown } | undefined;
  const units = balance?.amount === '0' ? { amount: 0, text: '0' } : uiUnits(balance?.uiAmountString);
  const q = units?.amount ? await quote(mint) : null;
  const value = valued('balance', mint, units, q);
  const delegated = info.delegate ? (info.delegatedAmount as { amount?: unknown; uiAmountString?: unknown } | undefined) : undefined;
  if (!delegated) return { value };
  const allowed = uiUnits(delegated.uiAmountString);
  const held = rawAmount(balance?.amount);
  const granted = rawAmount(delegated.amount);
  // Approve does not check the balance, and the owner's own transfers never lower the allowance, so an allowance can
  // exceed the balance. A transfer cannot: the delegate can then move the whole balance, which is what gets valued.
  if (allowed !== null && value.amount !== null && held !== null && granted !== null && granted > held) {
    const { usd, price } = value;
    return {
      value,
      allowance: { scope: 'allowance', mint, amount: allowed.amount, amountText: allowed.text, ...(usd !== undefined && { usd }), price, exceedsBalance: true },
    };
  }
  const allowance: TokenValue =
    value.price === 'zero' && allowed !== null
      ? { scope: 'allowance', mint, amount: allowed.amount, amountText: allowed.text, price: 'zero' }
      : valued('allowance', mint, allowed, q);
  return { value, allowance };
}

function tokenAccountRows(info: Record<string, unknown>): ControlRow[] {
  const rows: ControlRow[] = [{ label: 'rowOwner', authority: authorityOf(info.owner), critical: true }];
  if (info.delegate) rows.push({ label: 'rowDelegate', authority: authorityOf(info.delegate), critical: true });
  if (info.isNative && info.closeAuthority) rows.push({ label: 'rowCloseAuthority', authority: authorityOf(info.closeAuthority), critical: true });
  return rows;
}

/** A bigint from what kit delivers (bigint), or a number or decimal string; null otherwise. */
function toBigInt(v: unknown): bigint | null {
  if (typeof v === 'bigint') return v;
  if (typeof v === 'number') return Number.isInteger(v) ? BigInt(v) : null;
  if (typeof v === 'string' && /^-?\d+$/.test(v)) return BigInt(v);
  return null;
}

/** Stake authorities and lockup. kit delivers the lockup's unixTimestamp and epoch as bigints (they are not in its
 *  list of numeric paths), so every comparison stays in bigint. `slot` is the slot the account was read at. */
function stakeCard(info: Record<string, unknown>, slot: bigint): { rows: ControlRow[]; lockup?: Lockup } {
  const meta = info.meta as
    | { authorized?: { staker?: unknown; withdrawer?: unknown }; lockup?: { unixTimestamp?: unknown; epoch?: unknown; custodian?: unknown } }
    | undefined;
  const ts = toBigInt(meta?.lockup?.unixTimestamp) ?? 0n;
  const ep = toBigInt(meta?.lockup?.epoch) ?? 0n;
  const currentEpoch = mainnetEpochOfSlot(slot);
  // The stake program's Lockup::is_in_force, without its exception for a withdrawal the custodian signs.
  const inForce = ts > BigInt(Math.floor(Date.now() / 1000)) || ep > currentEpoch;
  const rows: ControlRow[] = [
    { label: 'rowWithdrawer', authority: authorityOf(meta?.authorized?.withdrawer), critical: true },
    { label: 'rowStaker', authority: authorityOf(meta?.authorized?.staker), critical: false },
  ];
  if (inForce) rows.push({ label: 'rowCustodian', authority: authorityOf(meta?.lockup?.custodian), critical: false });
  // Kept after it has ended, so the result can say when it ended.
  return ts > 0n || ep > 0n ? { rows, lockup: { unixTimestamp: ts, epoch: ep, currentEpoch, inForce } } : { rows };
}

function voteRows(info: Record<string, unknown>): ControlRow[] {
  const voters = (info.authorizedVoters as { authorizedVoter?: string }[] | undefined) ?? [];
  return [
    { label: 'rowWithdrawer', authority: authorityOf(info.authorizedWithdrawer), critical: true },
    { label: 'rowVoter', authority: authorityOf(voters[0]?.authorizedVoter), critical: false },
  ];
}

/** Scans one Solana address. With a program-derived authority on the result, the controller lookup runs on the same
 *  RPC before the result is returned, so the result is complete when it first shows. `signal` cancels the scan: it
 *  then rejects with the signal's reason. */
export async function scanSolana(input: string, options: ScanOptions = {}): Promise<SolanaReport> {
  const a = address(input);
  options.signal?.throwIfAborted();
  const r = createReader(options.signal);
  const { card, jupiter } = await scanCard(r, a, options);
  options.signal?.throwIfAborted();
  const transactions = r.transactions();
  return { ...card, address: a, read: { slots: r.slots(), at: Date.now(), rpcHost: RPC_HOST, jupiter, ...(transactions > 0 && { transactions }) } };
}

/** Mint authorities and the supply value of a mint the RPC parsed, or decoded from its bytes (`extensionsNotRead`
 *  when Token-2022 extensions could not be decoded: then no value is shown). */
async function mintCard(r: Reader, a: Address, info: Record<string, unknown>, rows: ControlRow[], options: ScanOptions, extensionsNotRead = false): Promise<Scanned> {
  const [resolved, value] = await Promise.all([
    resolveMultisigs(r, rows).then(({ rows: withSigners, known }) => lookupRows(r, withSigners, options, { known, mint: a })),
    extensionsNotRead ? undefined : mintValue(r, a, info, rows),
  ]);
  return {
    card: { kind: 'controlled', title: 'mintTitle', body: 'mintBody', subject: 'authority', rows: resolved, value, ...(extensionsNotRead && { extensionsNotRead: true }) },
    jupiter: value?.price === 'ok' ? 'prices' : 'none',
  };
}

/** A token account's authorities, with its balance and allowance values when the RPC parsed it (`info`). */
async function tokenAccountCard(
  r: Reader,
  rows: ControlRow[],
  { owner, mint, frozen, info }: { owner: Address | undefined; mint: Address | undefined; frozen: boolean; info?: Record<string, unknown> },
  options: ScanOptions,
): Promise<Scanned> {
  const [looked, values] = await Promise.all([
    resolveMultisigs(r, rows).then(({ rows: withSigners, known }) => lookupRows(r, withSigners, options, { known })),
    mint && info ? tokenAccountValues(mint, info) : undefined,
  ]);
  const allowance = values?.allowance;
  return {
    card: {
      kind: 'controlled', title: 'tokenAccountTitle', body: 'tokenAccountBody', subject: 'holding',
      rows: allowance ? looked.map((row) => (row.label === 'rowDelegate' ? { ...row, allowance } : row)) : looked,
      scanTarget: owner, mintTarget: mint, value: values?.value,
      ...(frozen && { frozen: true }),
    },
    jupiter: values?.value.price === 'ok' ? 'prices' : 'none',
  };
}

const splMultisigCard = (a: Address, multisig: Multisig): Scanned =>
  chainOnly({
    kind: 'controlled', title: 'multisigTitle', body: 'multisigBody', subject: 'authority',
    rows: [{ label: 'rowSigners', authority: multisigAuthority(a, multisig), critical: true }],
  });

/** A token-program account the RPC returned undecoded under jsonParsed (new Token-2022 extensions, for example),
 *  read from its bytes: the base mint, token account or SPL Token multisig. Null when the bytes are none of them. */
async function rawTokenCard(r: Reader, a: Address, owner: string, raw: Raw, options: ScanOptions): Promise<Scanned | null> {
  const type = tokenAccountType({ owner, bytes: raw.raw, space: raw.space });
  if (type === 'mint') {
    const mint = decodeMintBase(raw.raw);
    if (!mint) return null;
    const rows: ControlRow[] = [
      { label: 'rowMintAuthority', authority: authorityOf(mint.mintAuthority), critical: true },
      { label: 'rowFreezeAuthority', authority: authorityOf(mint.freezeAuthority), critical: true },
    ];
    // An extended Token-2022 mint may hold a permanent delegate or other authorities in extensions that were not
    // decoded, so the card cannot claim less than it read.
    const extended = owner === TOKEN_2022_PROGRAM && raw.space > 82n;
    if (extended) rows.push({ label: 'rowExtensions', authority: undefined, critical: true });
    return mintCard(r, a, { supply: String(mint.supply), decimals: mint.decimals }, rows, options, extended);
  }
  if (type === 'account') {
    const account = decodeTokenAccountBase(raw.raw);
    if (!account) return null;
    const rows: ControlRow[] = [{ label: 'rowOwner', authority: authorityOf(account.owner), critical: true }];
    if (account.delegate !== null) rows.push({ label: 'rowDelegate', authority: authorityOf(account.delegate), critical: true });
    if (account.isNative !== null && account.closeAuthority !== null) rows.push({ label: 'rowCloseAuthority', authority: authorityOf(account.closeAuthority), critical: true });
    return tokenAccountCard(r, rows, { owner: addressOf(account.owner), mint: addressOf(account.mint), frozen: account.state === 'frozen' }, options);
  }
  if (type === 'multisig') {
    const decoded = decodeSplMultisig(raw.raw);
    const multisig = decoded ? multisigOf({ isInitialized: decoded.initialized, numRequiredSigners: decoded.m, signers: decoded.signers }) : null;
    return multisig ? splMultisigCard(a, multisig) : null;
  }
  return null;
}

/** The card of each kind of scanned controller. */
const CONTROLLER_CARD: Readonly<Record<ControllerFacts['type'], { title: Key; body: Key }>> = {
  squads_v4: { title: 'squadsV4Title', body: 'squadsV4Body' },
  squads_v3: { title: 'squadsV3Title', body: 'squadsV3Body' },
  coral: { title: 'coralTitle', body: 'coralBody' },
  governance: { title: 'governanceTitle', body: 'governanceBody' },
  stake_pool: { title: 'stakePoolTitle', body: 'stakePoolBody' },
};

/** Bytes of a mint read for its mint authority, and of a ProgramData account for its upgrade authority. */
const MINT_BYTES = 82;

/** Who can upgrade the owner program of a scanned controller, from its account and, for the upgradeable loader, its
 *  ProgramData account (null: closed), both already read. */
function ownerControlOf(ownerAccount: Head | null, programData: Head | null | undefined): ProgramControl {
  if (!ownerAccount) return undefined;
  const loader = ownerAccount.owner;
  if (loader === NATIVE_LOADER) return 'builtin';
  if (LOADERS_IMMUTABLE.has(loader)) return null;
  if (loader === LOADER_UPGRADEABLE) {
    if (programData === undefined) return undefined;
    return programData ? programDataAuthority(programData.bytes) : 'closed';
  }
  if (loader !== LOADER_V4 || ownerAccount.bytes.length < 48) return undefined;
  if (ownerAccount.bytes[40] === 2) return null;
  return authorityOf(addressDecoder.decode(ownerAccount.bytes.slice(8, 40)));
}

/** A program-derived authority a scanned controller's card shows without a lookup, with the gap that says so. */
function notLookedUp(a: Authority | undefined): Authority | undefined {
  return lookedUp(a) ? { ...a, gap: { code: 'on_card' } } : a;
}

/** A scanned Squads v4 or v3 multisig, Coral multisig, SPL Governance account or stake pool: what it is, every
 *  address it signs as with its SOL, and who can upgrade its program. Three calls in all, as the account card: the
 *  head, this account with its owner program, then the ProgramData, the signs-as addresses and a pool's mint. No
 *  lookup: its members, config authority, manager and staker are shown as they are, and a program-derived manager,
 *  staker or program upgrade authority says its controller was not looked up here. */
async function controllerCard(r: Reader, a: Address, facts: ControllerFacts, owner: Address, ownerAccount: Head | null): Promise<Card> {
  const signs = await signerAddresses(facts).catch(() => []);
  const programData = ownerAccount?.owner === LOADER_UPGRADEABLE ? programDataOf(ownerAccount.bytes) : undefined;
  const poolMint = facts.type === 'stake_pool' ? address(facts.poolMint) : undefined;
  const wanted = [...(programData ? [programData] : []), ...signs.map((s) => address(s.address)), ...(poolMint ? [poolMint] : [])];
  const read = wanted.length > 0 ? await r.many(wanted, MINT_BYTES) : [];
  const at = (x: Address | undefined) => (x === undefined ? undefined : (read[wanted.indexOf(x)] ?? null));
  const signsAs: SignsAs[] = signs.map((s) => {
    const account = at(address(s.address));
    return { role: s.role, index: s.index, address: address(s.address), sol: account === undefined ? null : account ? Number(account.lamports) / 1e9 : 0 };
  });
  const self = { address: a, kind: keyKind(a) };
  const found = { source: 'account' as const };
  const rows: ControlRow[] = [];
  switch (facts.type) {
    case 'squads_v4':
    case 'squads_v3':
    case 'coral':
      rows.push({ label: 'rowMembers', authority: { ...self, controller: controllerOf(facts, 'multisig', null, found)! }, critical: true });
      break;
    case 'governance':
      rows.push({ label: 'rowGovernance', authority: { ...self, controller: controllerOf(facts, 'governance', null, found)! }, critical: true });
      break;
    case 'stake_pool': {
      const withdraw = signs.find((s) => s.role === 'withdraw_authority');
      const mintAuthority = poolMint ? decodeMintBase(at(poolMint)?.bytes)?.mintAuthority : undefined;
      const authority = withdraw && address(withdraw.address);
      rows.push(
        {
          label: 'rowWithdrawAuthority',
          authority: authority
            ? { address: authority, kind: keyKind(authority), controller: controllerOf(facts, 'withdraw_authority', null, found, { mintAuthorityMatches: mintAuthority === authority })! }
            : undefined,
          critical: true,
        },
        { label: 'rowManager', authority: notLookedUp(authorityOf(facts.manager.address)), critical: false },
        { label: 'rowStaker', authority: notLookedUp(authorityOf(facts.staker.address)), critical: false },
      );
      break;
    }
  }
  const control = ownerControlOf(ownerAccount, programData && at(programData));
  return {
    kind: 'controlled', ...CONTROLLER_CARD[facts.type], subject: 'authority', rows, signsAs, owner,
    ownerControl: control === 'closed' || control === 'builtin' ? control : notLookedUp(control),
  };
}

async function scanCard(r: Reader, a: Address, options: ScanOptions): Promise<Scanned> {
  const head = await r.head(a);
  const sol = head ? Number(head.lamports) / 1e9 : 0;

  // Durable nonce accounts are system-owned but only their stored authority can move the SOL.
  if (head && head.owner === SYSTEM_PROGRAM && head.space === NONCE_ACCOUNT_SPACE) {
    const parsed = parsedOnly(await r.parsed(a));
    if (parsed?.program === 'nonce' && parsed.type === 'initialized') {
      const rows = await lookupRows(r, [{ label: 'rowNonceAuthority', authority: authorityOf(parsed.info.authority), critical: true }], options);
      return chainOnly({ kind: 'controlled', title: 'nonceTitle', body: 'nonceBody', subject: 'holding', sol, rows });
    }
  }

  // Wallets: system-owned or not yet created. PDAs that hold SOL (e.g. multisig vaults) land here too.
  if (!head || head.owner === SYSTEM_PROGRAM) return scanWallet(r, a, head, options);

  if (head.executable) {
    const read = await programControl(r, a, head.owner, head.bytes);
    const deploySlot = read.related?.lastSlot;
    return chainOnly({ kind: 'program', control: await lookupControl(r, read, options), ...(deploySlot !== undefined && { deploySlot }) });
  }

  if (head.owner === LOADER_UPGRADEABLE) {
    if (head.bytes[0] === 3) {
      const rows = await lookupRows(r, [{ label: 'rowUpgradeAuthority', authority: programDataAuthority(head.bytes), critical: true }], options, {
        related: deployedAt(a, head.bytes),
      });
      return chainOnly({ kind: 'controlled', title: 'programDataTitle', body: 'programDataBody', subject: 'authority', rows });
    }
    if (head.bytes[0] === 1 && head.bytes.length >= 37) {
      // Buffer: u32 tag (1) + Option<Pubkey> authority.
      const rows = await lookupRows(r, [{ label: 'rowBufferAuthority', authority: optionAuthority(head.bytes, 4), critical: true }], options);
      return chainOnly({ kind: 'controlled', title: 'bufferTitle', body: 'bufferBody', subject: 'authority', rows });
    }
  }

  if (head.owner === TOKEN_PROGRAM || head.owner === TOKEN_2022_PROGRAM) {
    const read = await r.parsed(a);
    if (isRaw(read)) {
      const card = await rawTokenCard(r, a, head.owner, read, options);
      if (card) return card;
    }
    const parsed = parsedOnly(read);
    if (parsed?.type === 'mint') return mintCard(r, a, parsed.info, mintRows(parsed.info), options);
    if (parsed?.type === 'account') {
      // For a native account the mint is the wrapped SOL mint.
      const { info } = parsed;
      return tokenAccountCard(r, tokenAccountRows(info), { owner: addressOf(info.owner), mint: addressOf(info.mint), frozen: info.state === 'frozen', info }, options);
    }
    const multisig = parsed?.type === 'multisig' ? multisigOf(parsed.info) : null;
    if (multisig) return splMultisigCard(a, multisig);
  }

  if (head.owner === STAKE_PROGRAM || head.owner === VOTE_PROGRAM) {
    const parsed = parsedOnly(await r.parsed(a));
    if (parsed && head.owner === STAKE_PROGRAM && (parsed.type === 'initialized' || parsed.type === 'delegated')) {
      const { rows, lockup } = stakeCard(parsed.info, parsed.slot);
      return chainOnly({ kind: 'controlled', title: 'stakeTitle', body: 'stakeBody', subject: 'holding', sol, rows: await lookupRows(r, rows, options), ...(lockup && { lockup }) });
    }
    if (parsed && head.owner === VOTE_PROGRAM && parsed.type === 'vote') {
      return chainOnly({ kind: 'controlled', title: 'voteTitle', body: 'voteBody', subject: 'holding', sol, rows: await lookupRows(r, voteRows(parsed.info), options) });
    }
  }

  // A Squads, Coral, governance or stake-pool account: its first bytes say so, and the whole account is read only then,
  // together with its owner program's account.
  const owner = address(head.owner);
  let ownerHead: Head | null;
  if (controllerTypeOfHead({ owner: head.owner, bytes: head.bytes })) {
    const [self, ownerAccount] = await r.many([a, owner], SCAN_LIMITS.accountSlice);
    const facts = self ? controllerOfAccount(a, { owner: self.owner, bytes: self.bytes, space: self.space }) : null;
    if (facts) return chainOnly(await controllerCard(r, a, facts, owner, ownerAccount));
    ownerHead = ownerAccount;
  } else {
    ownerHead = await r.head(owner);
  }

  // Any other program-owned account: only its owner program's upgrade authority is read, not keys in its state.
  const ownerControl = ownerHead ? await lookupControl(r, await programControl(r, owner, ownerHead.owner, ownerHead.bytes), options) : undefined;
  return chainOnly({ kind: 'account', owner, ownerControl });
}
