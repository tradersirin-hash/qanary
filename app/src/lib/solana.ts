import { address, createSolanaRpc, getAddressDecoder, isAddress, isOffCurveAddress, type Address } from '@solana/kit';
import type { Key } from '../copy';
import { MAINNET_PUBLIC_RPC, mainnetEpochOfSlot, rpcHost } from './cluster';
import { SHOWN_TOKENS } from './constants';
import { exactUnits } from './format';
import { fetchHoldings, fetchSymbols, fetchUsdPrices, jupiterDeadline, WSOL_MINT, type Holdings } from './jupiter';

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
 *  'pda': off the curve, so no private key exists; a program controls it. */
export type KeyKind = 'exposed' | 'pda';
/** An SPL Token multisig: any `m` of its signers can act for it; its own address signs nothing. */
export type Multisig = { m: number; signers: { address: Address; kind: KeyKind }[] };
/** null means "no authority" (revoked, unset or burned). For a multisig, `kind` is 'exposed' when
 *  at least `m` of its signers are Ed25519 keys. */
export type Authority = { address: Address; kind: KeyKind; multisig?: Multisig } | null;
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
};
type ProgramCard = { kind: 'program'; control: ProgramControl };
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

/** Account header plus the first bytes of its data. */
type Head = { owner: string; executable: boolean; lamports: bigint; space: bigint; bytes: Uint8Array };
/** A jsonParsed account, and the slot of the response it came in. */
type Parsed = { program: string; type: string; info: Record<string, unknown>; slot: bigint };

/** The reads of one scan. Each response's context.slot is noted, so the result can state the slots it read at. One
 *  reader per scan keeps two overlapping scans from mixing their slots. */
function createReader() {
  let min: bigint | undefined;
  let max: bigint | undefined;
  const note = <T extends { context: { slot: bigint } }>(res: T): T => {
    const { slot } = res.context;
    if (min === undefined || slot < min) min = slot;
    if (max === undefined || slot > max) max = slot;
    return res;
  };
  return {
    /** Account header plus the first `length` bytes of its data. */
    async head(a: Address, length = HEAD_BYTES): Promise<Head | null> {
      const { value } = note(await rpc.getAccountInfo(a, { encoding: 'base64', dataSlice: { offset: 0, length } }).send());
      if (!value) return null;
      return {
        owner: value.owner as string,
        executable: value.executable,
        lamports: value.lamports as bigint,
        space: value.space,
        bytes: base64Bytes(value.data[0]),
      };
    },

    async parsed(a: Address): Promise<Parsed | null> {
      const { context, value } = note(await rpc.getAccountInfo(a, { encoding: 'jsonParsed' }).send());
      const data = value?.data as { program: string; parsed: { type: string; info?: Record<string, unknown> } } | unknown[] | undefined;
      if (!data || Array.isArray(data)) return null;
      return { program: data.program, type: data.parsed.type, info: data.parsed.info ?? {}, slot: context.slot };
    },

    /** A failed lookup would silently fall back to the wrong single-key label, so it is retried once, and then the
     *  error reaches the usual "try again" message. */
    async multipleParsed(addresses: Address[]) {
      const fetchAccounts = () => rpc.getMultipleAccounts(addresses, { encoding: 'jsonParsed' }).send();
      return note(await fetchAccounts().catch(fetchAccounts)).value;
    },

    async tokenAccounts(owner: Address, programId: Address) {
      return note(await rpc.getTokenAccountsByOwner(owner, { programId }, { encoding: 'jsonParsed' }).send()).value;
    },

    /** The mint's UI supply as the RPC computes it, multiplier or accrued interest applied. */
    async tokenSupply(mint: Address): Promise<string> {
      return note(await rpc.getTokenSupply(mint).send()).value.uiAmountString;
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
 *  ignored. Show those signers rather than the multisig's own key. */
async function resolveMultisigs(r: Reader, rows: ControlRow[]): Promise<ControlRow[]> {
  const candidates = [...new Set(rows.flatMap((row) => (row.authority && !NO_MULTISIG_ROWS.has(row.label) ? [row.authority.address] : [])))];
  if (candidates.length === 0) return rows;
  const value = await r.multipleParsed(candidates);
  const found = new Map<string, Multisig>();
  value.forEach((account, i) => {
    const data = account?.data as { parsed?: { type?: string; info?: Record<string, unknown> } } | unknown[] | undefined;
    const tokenOwned = account?.owner === TOKEN_PROGRAM || account?.owner === TOKEN_2022_PROGRAM;
    if (!tokenOwned || !data || Array.isArray(data) || data.parsed?.type !== 'multisig') return;
    const multisig = multisigOf(data.parsed.info ?? {});
    if (multisig) found.set(candidates[i], multisig);
  });
  return rows.map((row) => {
    const multisig = row.authority && !NO_MULTISIG_ROWS.has(row.label) ? found.get(row.authority.address) : undefined;
    return multisig && row.authority ? { ...row, authority: multisigAuthority(row.authority.address, multisig) } : row;
  });
}

/** A bincode Option<Pubkey> at `at`: null for None; undefined when the tag is neither 0 nor 1 or the key is cut off. */
function optionAuthority(bytes: Uint8Array, at: number): Authority | undefined {
  if (bytes[at] === 0) return null;
  if (bytes[at] !== 1 || bytes.length < at + 33) return undefined;
  return authorityOf(addressDecoder.decode(bytes.slice(at + 1, at + 33)));
}

/** Upgrade authority stored in a ProgramData account: u32 tag (3) + u64 slot + Option<Pubkey>. undefined when the
 *  account is too short to hold it. */
function programDataAuthority(bytes: Uint8Array): Authority | undefined {
  if (bytes.length < 13 || bytes[0] !== 3) return undefined;
  return optionAuthority(bytes, 12);
}

/** Who can change `program`, owned by `loader`. `bytes`, when given, are the first HEAD_BYTES of the program account
 *  from a read already made, so it is not read again. */
async function programControl(r: Reader, program: Address, loader: string, bytes?: Uint8Array): Promise<ProgramControl> {
  if (loader === NATIVE_LOADER) return 'builtin';
  if (LOADERS_IMMUTABLE.has(loader)) return null;
  if (loader !== LOADER_UPGRADEABLE && loader !== LOADER_V4) return undefined;

  const head = bytes ?? (await r.head(program))?.bytes;
  if (!head) return undefined;

  if (loader === LOADER_UPGRADEABLE) {
    // Program account: u32 tag (2 = Program) + programdata address.
    if (head.length < 36 || head[0] !== 2) return undefined;
    const pd = await r.head(addressDecoder.decode(head.slice(4, 36)));
    if (!pd) return 'closed';
    return programDataAuthority(pd.bytes);
  }

  // LoaderV4State: u64 slot + authority (or next version) + u64 status (2 = Finalized).
  if (head.length < 48) return undefined;
  if (head[40] === 2) return null;
  return authorityOf(addressDecoder.decode(head.slice(8, 40)));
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

async function scanWallet(r: Reader, a: Address, lamports: bigint): Promise<Scanned> {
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

export async function scanSolana(input: string): Promise<SolanaReport> {
  const a = address(input);
  const r = createReader();
  const { card, jupiter } = await scanCard(r, a);
  return { ...card, address: a, read: { slots: r.slots(), at: Date.now(), rpcHost: RPC_HOST, jupiter } };
}

async function scanCard(r: Reader, a: Address): Promise<Scanned> {
  const head = await r.head(a);
  const sol = head ? Number(head.lamports) / 1e9 : 0;

  // Durable nonce accounts are system-owned but only their stored authority can move the SOL.
  if (head && head.owner === SYSTEM_PROGRAM && head.space === NONCE_ACCOUNT_SPACE) {
    const parsed = await r.parsed(a);
    if (parsed?.program === 'nonce' && parsed.type === 'initialized') {
      return chainOnly({
        kind: 'controlled', title: 'nonceTitle', body: 'nonceBody', subject: 'holding', sol,
        rows: [{ label: 'rowNonceAuthority', authority: authorityOf(parsed.info.authority), critical: true }],
      });
    }
  }

  // Wallets: system-owned or not yet created. PDAs that hold SOL (e.g. multisig vaults) land here too.
  if (!head || head.owner === SYSTEM_PROGRAM) return scanWallet(r, a, head?.lamports ?? 0n);

  if (head.executable) return chainOnly({ kind: 'program', control: await programControl(r, a, head.owner, head.bytes) });

  if (head.owner === LOADER_UPGRADEABLE) {
    if (head.bytes[0] === 3) {
      return chainOnly({
        kind: 'controlled', title: 'programDataTitle', body: 'programDataBody', subject: 'authority',
        rows: [{ label: 'rowUpgradeAuthority', authority: programDataAuthority(head.bytes), critical: true }],
      });
    }
    if (head.bytes[0] === 1 && head.bytes.length >= 37) {
      // Buffer: u32 tag (1) + Option<Pubkey> authority.
      return chainOnly({
        kind: 'controlled', title: 'bufferTitle', body: 'bufferBody', subject: 'authority',
        rows: [{ label: 'rowBufferAuthority', authority: optionAuthority(head.bytes, 4), critical: true }],
      });
    }
  }

  if (head.owner === TOKEN_PROGRAM || head.owner === TOKEN_2022_PROGRAM) {
    const parsed = await r.parsed(a);
    if (parsed?.type === 'mint') {
      const rows = mintRows(parsed.info);
      const [resolved, value] = await Promise.all([resolveMultisigs(r, rows), mintValue(r, a, parsed.info, rows)]);
      return {
        card: { kind: 'controlled', title: 'mintTitle', body: 'mintBody', subject: 'authority', rows: resolved, value },
        jupiter: value?.price === 'ok' ? 'prices' : 'none',
      };
    }
    if (parsed?.type === 'account') {
      // For a native account the mint is the wrapped SOL mint.
      const mint = addressOf(parsed.info.mint);
      const [rows, values] = await Promise.all([
        resolveMultisigs(r, tokenAccountRows(parsed.info)),
        mint ? tokenAccountValues(mint, parsed.info) : undefined,
      ]);
      const allowance = values?.allowance;
      return {
        card: {
          kind: 'controlled', title: 'tokenAccountTitle', body: 'tokenAccountBody', subject: 'holding',
          rows: allowance ? rows.map((row) => (row.label === 'rowDelegate' ? { ...row, allowance } : row)) : rows,
          scanTarget: addressOf(parsed.info.owner), mintTarget: mint, value: values?.value,
          ...(parsed.info.state === 'frozen' && { frozen: true }),
        },
        jupiter: values?.value.price === 'ok' ? 'prices' : 'none',
      };
    }
    const multisig = parsed?.type === 'multisig' ? multisigOf(parsed.info) : null;
    if (multisig) {
      return chainOnly({
        kind: 'controlled', title: 'multisigTitle', body: 'multisigBody', subject: 'authority',
        rows: [{ label: 'rowSigners', authority: multisigAuthority(a, multisig), critical: true }],
      });
    }
  }

  if (head.owner === STAKE_PROGRAM || head.owner === VOTE_PROGRAM) {
    const parsed = await r.parsed(a);
    if (parsed && head.owner === STAKE_PROGRAM && (parsed.type === 'initialized' || parsed.type === 'delegated')) {
      return chainOnly({ kind: 'controlled', title: 'stakeTitle', body: 'stakeBody', subject: 'holding', sol, ...stakeCard(parsed.info, parsed.slot) });
    }
    if (parsed && head.owner === VOTE_PROGRAM && parsed.type === 'vote') {
      return chainOnly({ kind: 'controlled', title: 'voteTitle', body: 'voteBody', subject: 'holding', sol, rows: voteRows(parsed.info) });
    }
  }

  // Any other program-owned account: only its owner program's upgrade authority is read, not keys in its state.
  const owner = address(head.owner);
  const ownerHead = await r.head(owner);
  return chainOnly({
    kind: 'account', owner, ownerControl: ownerHead ? await programControl(r, owner, ownerHead.owner, ownerHead.bytes) : undefined,
  });
}
