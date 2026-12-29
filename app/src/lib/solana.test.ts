import { address, getAddressDecoder, getAddressEncoder, isOffCurveAddress, type Address } from '@solana/kit';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { actionPlan, controllerMissing, coverageNotes, rowsAxes, verdictOf } from '../components/verdict';
import selftest from './authority/fixtures/selftest-accounts.json';
import { transactions as TYPED } from './authority/fixtures/typed-transactions.json';
import { governanceBytes, ixAccounts, ixParsed, key, mintBytes, parsedTx, splMultisigBytes, tokenAccountBytes } from './authority/fixtures/vectors.mjs';
import { scanSolana, type SolanaReport } from './solana';

/** An account as the test chain holds it. `data` answers base64 reads (dataSlice honoured); `parsed` answers
 *  jsonParsed reads, which fall back to base64 without it, as the RPC does. `slot`, when set, is the context.slot of
 *  every getAccountInfo reply for this account; otherwise replies count up from `chain.slot`. */
type Fixture = {
  owner: string;
  executable?: boolean;
  lamports?: bigint;
  space?: bigint;
  data?: Uint8Array;
  parsed?: { program: string; type: string; info: Record<string, unknown> };
  slot?: bigint;
};
type Encoding = { encoding?: string; dataSlice?: { offset: number; length: number } };

const chain = vi.hoisted(() => {
  const state = {
    accounts: new Map<string, Fixture>(),
    slot: 100n,
    calls: {} as Record<string, number>,
    /** getTokenSupply's value.uiAmountString, or an error to reject with. */
    supply: new Error('getTokenSupply is not set up') as string | Error,
    urls: [] as string[],
    // The controller lookup's JSON-RPC (fetch), answered from the same accounts as plain JSON and counted apart from
    // the kit calls above.
    signatures: new Map<string, unknown>(),
    transactions: new Map<string, unknown>(),
    firstAvailable: 469_318_960,
    blockTimes: new Map<number, number>(),
    fail: {} as Partial<Record<string, { status?: number; code?: number }>>,
    lookup: {} as Record<string, number>,
    lookupUrls: [] as string[],
    /** context.slot of the lookup's account reads. */
    lookupSlot: 500,
    /** Answers a lookup request instead of the chain when it returns a response. */
    onLookup: null as null | ((method: string, init: RequestInit) => Promise<Response> | undefined),
    unexpected: [] as string[],
    /** The abort signal each kit send was given, in order. */
    sends: [] as { method: string; abortSignal: AbortSignal | undefined }[],
    /** Runs while a counted kit call is in flight, before it replies. */
    onKit: null as null | ((method: string, config?: Encoding) => void),
  };
  const b64 = (bytes: Uint8Array) => btoa(String.fromCharCode(...bytes));
  /** Every reply as kit delivers it: context.slot, lamports and space are bigints. */
  const reply = (method: string, value: unknown, slot?: bigint) => {
    state.calls[method] = (state.calls[method] ?? 0) + 1;
    return { context: { slot: slot ?? state.slot++ }, value };
  };
  const encoded = (f: Fixture | undefined, config: Encoding = {}) => {
    if (!f) return null;
    const bytes = f.data ?? new Uint8Array();
    const base = { owner: f.owner, executable: f.executable ?? false, lamports: f.lamports ?? 1_000_000n, rentEpoch: 0n, space: f.space ?? BigInt(bytes.length) };
    if (config.encoding === 'jsonParsed' && f.parsed) {
      return { ...base, data: { program: f.parsed.program, parsed: { type: f.parsed.type, info: f.parsed.info }, space: base.space } };
    }
    const { offset = 0, length = bytes.length } = config.dataSlice ?? {};
    return { ...base, data: [b64(bytes.slice(offset, offset + length)), 'base64'] };
  };
  type SendOptions = { abortSignal?: AbortSignal };
  /** One kit send, as kit's fetch transport behaves: a signal already aborted refuses the request before it is made
   *  (not counted), and one that aborts while the request is in flight rejects it with its reason. */
  const send = async <T>(method: string, options: SendOptions | undefined, config: Encoding | undefined, answer: () => T): Promise<T> => {
    const abortSignal = options?.abortSignal;
    state.sends.push({ method, abortSignal });
    abortSignal?.throwIfAborted();
    const result = answer();
    state.onKit?.(method, config);
    abortSignal?.throwIfAborted();
    return result;
  };
  const rpc = {
    getAccountInfo: (a: string, config?: Encoding) => ({
      send: (options?: SendOptions) =>
        send('getAccountInfo', options, config, () => reply('getAccountInfo', encoded(state.accounts.get(a), config), state.accounts.get(a)?.slot)),
    }),
    getMultipleAccounts: (addresses: string[], config?: Encoding) => ({
      send: (options?: SendOptions) =>
        send('getMultipleAccounts', options, config, () => reply('getMultipleAccounts', addresses.map((a) => encoded(state.accounts.get(a), config)))),
    }),
    getTokenAccountsByOwner: () => ({ send: (options?: SendOptions) => send('getTokenAccountsByOwner', options, undefined, () => reply('getTokenAccountsByOwner', [])) }),
    getTokenSupply: () => ({
      send: (options?: SendOptions) =>
        send('getTokenSupply', options, undefined, () => {
          const res = reply('getTokenSupply', { amount: '0', decimals: 0, uiAmount: null, uiAmountString: state.supply });
          if (state.supply instanceof Error) throw state.supply;
          return res;
        }),
    }),
  };
  const json = (body: object, status = 200) => new Response(JSON.stringify({ jsonrpc: '2.0', id: 1, ...body }), { status });
  const fetch = async (url: string, init: RequestInit): Promise<Response> => {
    const { method, params } = JSON.parse(String(init.body)) as { method: string; params: unknown[] };
    state.lookupUrls.push(url);
    state.lookup[method] = (state.lookup[method] ?? 0) + 1;
    const custom = state.onLookup?.(method, init);
    if (custom) return custom;
    const failure = state.fail[method];
    if (failure?.status) return new Response('{}', { status: failure.status });
    if (failure?.code) return json({ error: { code: failure.code, message: 'refused' } });
    switch (method) {
      case 'getMultipleAccounts': {
        const [addresses, config] = params as [string[], Encoding];
        const value = addresses.map((a) => {
          const f = state.accounts.get(a);
          if (!f) return null;
          const bytes = f.data ?? new Uint8Array();
          const { offset = 0, length = bytes.length } = config.dataSlice ?? {};
          return {
            owner: f.owner, executable: f.executable ?? false, lamports: Number(f.lamports ?? 1_000_000n), rentEpoch: 0, space: Number(f.space ?? BigInt(bytes.length)),
            data: [b64(bytes.slice(offset, offset + length)), 'base64'],
          };
        });
        return json({ result: { context: { slot: state.lookupSlot }, value } });
      }
      case 'getSignaturesForAddress':
        return json({ result: state.signatures.get(params[0] as string) ?? [] });
      case 'getTransaction':
        return json({ result: state.transactions.get(params[0] as string) ?? null });
      case 'getFirstAvailableBlock':
        return json({ result: state.firstAvailable });
      case 'getBlockTime':
        return json({ result: state.blockTimes.get(params[0] as number) ?? null });
      default:
        state.unexpected.push(method);
        throw new Error(`unexpected lookup method ${method}`);
    }
  };
  return { state, rpc, fetch };
});

const jup = vi.hoisted(() => ({
  fetchHoldings: vi.fn(),
  fetchUsdPrices: vi.fn(),
  fetchSymbols: vi.fn(),
}));

/** The site's list of known controllers, as solana.ts loads it. Empty here, so that the lookup goes to the history as for
 *  an address the list does not have; the tests of the list fill it. */
const known = vi.hoisted(() => ({ controllers: {} as Record<string, string> }));

vi.mock('../data/controllers.json', () => ({ default: known.controllers }));
vi.mock('@solana/kit', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@solana/kit')>()),
  createSolanaRpc: (url: string) => {
    chain.state.urls.push(url);
    return chain.rpc;
  },
}));
vi.mock('./jupiter', async (importOriginal) => ({ ...(await importOriginal<typeof import('./jupiter')>()), ...jup }));

const NOW = '2026-11-23T14:05:00Z';
const KEYED_RPC = 'https://mainnet.helius-rpc.com/?api-key=SECRET';

const synthetic = (b: number) => getAddressDecoder().decode(new Uint8Array(32).fill(b));
const KEY = address('BJE5MMbqXjVwjAF7oxwPYXnTXDyspzZyt4vwenNw5ruG');
const OTHER_KEY = address('7dGbd2QZcCKcTndnHcTL8q7SMVXAkp688NTQYwrRCrar');
const SYSTEM_PROGRAM = '11111111111111111111111111111111';
const TOKEN_PROGRAM = 'TokenkegQfeZyiNwAJbNbGKPFXCWuBvf9Ss623VQ5DA';
const WSOL_MINT = 'So11111111111111111111111111111111111111112';
const LOADER_UPGRADEABLE = 'BPFLoaderUpgradeab1e11111111111111111111111';
const LOADER_V4 = 'LoaderV411111111111111111111111111111111111';
const NATIVE_LOADER = 'NativeLoader1111111111111111111111111111111';
const BPF_LOADER_2 = 'BPFLoader2111111111111111111111111111111111';
const STAKE_PROGRAM = 'Stake11111111111111111111111111111111111111';
const VOTE_PROGRAM = 'Vote111111111111111111111111111111111111111';

const calls = (method: string) => chain.state.calls[method] ?? 0;
const kitCalls = () => Object.values(chain.state.calls).reduce((sum, n) => sum + n, 0);
/** Controller lookup requests: of one method, or all of them. */
const lookups = (method?: string) => (method ? chain.state.lookup[method] ?? 0 : Object.values(chain.state.lookup).reduce((sum, n) => sum + n, 0));

const FIRST_BLOCK = 469_318_960;
const FIRST_BLOCK_TIME = 1_794_661_086;
const SQUADS_V4 = 'SQDS4ep65T869zMMBKyuUq6aD6EgTu8psMjkvj52pCf';
const STAKE_POOL_PROGRAM = 'SPoo1Ku8WFXoNDMHPsrGSTSG1Y47rzgn41SLUNakuHy';
const SPL_GOVERNANCE = 'GovER5Lthms3bLBqWub97yVrMmEogzX7xNjdXpPPCVZw';
const TOKEN_2022 = 'TokenzQdBNbLqP5VEhdkAS6EPFLC1PHnBqCXEpPxuEb';
// Recorded self-test accounts (fixtures/selftest-accounts.json) and the addresses readiness.mjs's self-test derives
// from them.
const V4_KAMINO = address('6hhBGCtmg7tPWUSgp3LG6X2rsmYWAc4tNsA6G4CnfQbM');
const V4_JUPITER = address('5rD6j4PWHJLdCuiR8Nc5eyRcuRNS5ZyCBXqTmWV36xHg');
const V3 = address('BnD53519LK7QM4ERBGvLedZDe1VoTPgtiBkGPWAACiMZ');
const POOL = address('Jito4APyf642JPZPx3hGc6WWJ8zPKtRbRs4P815Awbb');
const POOL_MINT = address('J1toso1uCk3RLmjorhTtrVwY9HJ7X8V9yYac6Y7kGCPn');
const KLEND = address('KLend2g3cP87fffoy8q1mQqGKjrxjC8boSyAYavgmjD');
const VAULT_0 = address('GzFgdRJXmawPhGeBsyRCDLx4jAKPsvbUqoqitzppkzkW');
const JUPITER_VAULT_0 = address('A4CcB3kdi3w4fJgAim4sdN8DvadZnN4R4PPbECQqz6j7');
const V3_AUTHORITY_1 = address('AeLmXCbPaQHGWRLr2saFsEVfmMNuKnxRAbWCT9P5twgz');
const CORAL_SIGNER = address('551FBXSXdhcRDDkdcb3ThDRg84Mwe5Zs6YjJ1EEoyzBp');
const WITHDRAW = address('6iQKfEyhr3bZMotVkW6beNZz5CPAkiwvgV2CTje9pVSS');
const GOVERNANCE = address('6rFUnQik5dhUsxJaxN2dKGJRD3cX8kQM3cyLD1kbaoCF');

const RECORDED = selftest.accounts as Record<string, { owner: string; space: number; data: string; lamports: number }>;
/** A recorded account, served whole. */
function putRecorded(a: Address) {
  const { owner, space, data, lamports } = RECORDED[a];
  chain.state.accounts.set(a, { owner, space: BigInt(space), lamports: BigInt(lamports), data: Uint8Array.from(atob(data), (c) => c.charCodeAt(0)) });
}

/** A getSignaturesForAddress entry, newest first by slot. */
const entry = (n: number) => ({ signature: `sig${n}`, slot: 469_400_000 - n, err: null, memo: null, blockTime: FIRST_BLOCK_TIME + 10_000 - n, confirmationStatus: 'confirmed' });
/** `address`'s latest transactions: entries sig0, sig1, … with the transactions given (undefined: none recorded). */
function putHistory(a: string, transactions: (Record<string, unknown> | undefined)[]) {
  chain.state.signatures.set(a, transactions.map((_, n) => entry(n)));
  transactions.forEach((tx, n) => tx && chain.state.transactions.set(`sig${n}`, tx));
}
/** A transaction that names `target` in a System transfer only: no controller candidate. */
const plainTx = (target: string, n = 0) =>
  parsedTx({ instructions: [ixParsed('system', SYSTEM_PROGRAM, 'transfer', { source: key(200), destination: target, lamports: 1 })], blockTime: FIRST_BLOCK_TIME + 10_000 - n });
/** A Squads v4 vault transaction execute that passes `vault` to the program. */
const squadsExecute = (multisig: string, vault: string) => parsedTx({ instructions: [ixAccounts(SQUADS_V4, [multisig, key(61), key(62), key(63), vault])], blockTime: FIRST_BLOCK_TIME + 5_000 });
const jupiterCalls = () => jup.fetchHoldings.mock.calls.length + jup.fetchUsdPrices.mock.calls.length + jup.fetchSymbols.mock.calls.length;

/** A wallet: system-owned, no data. */
const putWallet = (a: Address, lamports: bigint, slot?: bigint) => chain.state.accounts.set(a, { owner: SYSTEM_PROGRAM, lamports, slot });

/** An SPL Token mint, parsed as the RPC serves it: decimals a number, supply a string, unset authorities null. */
function putMint(a: Address, info: Record<string, unknown> = {}) {
  chain.state.accounts.set(a, {
    owner: TOKEN_PROGRAM,
    data: new Uint8Array(82),
    parsed: {
      program: 'spl-token',
      type: 'mint',
      info: { decimals: 6, isInitialized: true, supply: '2500000000', mintAuthority: null, freezeAuthority: null, ...info },
    },
  });
}

const pubkey = (a: Address) => [...getAddressEncoder().encode(a)];
/** A little-endian u64. */
const u64 = (n: number) => Array.from({ length: 8 }, (_, i) => Number((BigInt(n) >> BigInt(8 * i)) & 0xffn));
const CODE = new Array<number>(100).fill(0xaa);

/** An upgradeable program and its ProgramData account (u32 tag 3, u64 slot of the last deploy, Option<Pubkey>, then
 *  the code). */
function putUpgradeable(program: Address, programData: Address, authority: Address | null, deploySlot = 9) {
  chain.state.accounts.set(program, { owner: LOADER_UPGRADEABLE, executable: true, data: Uint8Array.from([2, 0, 0, 0, ...pubkey(programData)]) });
  const option = authority ? [1, ...pubkey(authority)] : [0];
  chain.state.accounts.set(programData, { owner: LOADER_UPGRADEABLE, data: Uint8Array.from([3, 0, 0, 0, ...u64(deploySlot), ...option, ...CODE]) });
}

/** A loader v4 program: u64 slot of the last deploy, authority, u64 status (1 deployed, 2 finalized), then the code. */
const putLoaderV4 = (program: Address, authority: Address, status: number, slot = 9) =>
  chain.state.accounts.set(program, { owner: LOADER_V4, executable: true, data: Uint8Array.from([...u64(slot), ...pubkey(authority), ...u64(status), ...CODE]) });

/** The row with `label` on a controlled result. */
function rowOf(report: SolanaReport, label: string) {
  if (report.kind !== 'controlled') throw new Error(`expected a controlled result, got ${report.kind}`);
  return report.rows.find((r) => r.label === label);
}
const labels = (report: SolanaReport) => (report.kind === 'controlled' ? report.rows.map((r) => r.label) : []);

/** A stake account, parsed as kit delivers it: the lockup's unixTimestamp and epoch are bigints. */
function putStake(a: Address, lockup: { unixTimestamp: bigint; epoch: bigint; custodian?: string }, slot?: bigint) {
  chain.state.accounts.set(a, {
    owner: STAKE_PROGRAM,
    lamports: 5_000_000_000n,
    data: new Uint8Array(200),
    slot,
    parsed: {
      program: 'stake',
      type: 'delegated',
      info: {
        meta: {
          authorized: { staker: OTHER_KEY, withdrawer: KEY },
          lockup: { custodian: SYSTEM_PROGRAM, ...lockup },
          rentExemptReserve: '2282880',
        },
        stake: null,
      },
    },
  });
}

/** A token account, parsed as kit delivers it: amounts and UI amount strings are strings, decimals numbers. */
function putTokenAccount(a: Address, info: Record<string, unknown>) {
  chain.state.accounts.set(a, {
    owner: TOKEN_PROGRAM,
    data: new Uint8Array(165),
    parsed: {
      program: 'spl-token',
      type: 'account',
      info: { isNative: false, owner: KEY, state: 'initialized', tokenAmount: { amount: '1500000', decimals: 6, uiAmount: 1.5, uiAmountString: '1.5' }, ...info },
    },
  });
}
const priceOf = (mint: string, usd: number) => jup.fetchUsdPrices.mockResolvedValue({ prices: { [mint]: usd }, partial: false, failed: false });

/** Loads solana.ts afresh, optionally with VITE_SOLANA_RPC set, since it reads the setting when it loads. */
async function load(rpcUrl?: string) {
  if (rpcUrl !== undefined) vi.stubEnv('VITE_SOLANA_RPC', rpcUrl);
  vi.resetModules();
  return import('./solana');
}

beforeEach(() => {
  chain.state.accounts.clear();
  chain.state.slot = 100n;
  chain.state.calls = {};
  chain.state.supply = new Error('getTokenSupply is not set up');
  chain.state.signatures.clear();
  chain.state.transactions.clear();
  chain.state.firstAvailable = FIRST_BLOCK;
  chain.state.blockTimes = new Map([[FIRST_BLOCK, FIRST_BLOCK_TIME]]);
  chain.state.fail = {};
  chain.state.lookup = {};
  chain.state.lookupUrls = [];
  chain.state.lookupSlot = 500;
  chain.state.onLookup = null;
  chain.state.unexpected = [];
  chain.state.sends = [];
  chain.state.onKit = null;
  for (const a of Object.keys(known.controllers)) delete known.controllers[a];
  vi.stubGlobal('fetch', chain.fetch);
  jup.fetchHoldings.mockReset().mockResolvedValue(null);
  jup.fetchUsdPrices.mockReset().mockResolvedValue({ prices: {}, partial: false, failed: false });
  jup.fetchSymbols.mockReset().mockResolvedValue({ symbols: {}, failed: false });
  vi.useFakeTimers({ toFake: ['Date'] });
  vi.setSystemTime(NOW);
});

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
  expect(chain.state.unexpected).toEqual([]);
});

describe('test keys', () => {
  it('uses a synthetic key on the curve and one off it', () => {
    expect(isOffCurveAddress(synthetic(0x11))).toBe(false);
    expect(isOffCurveAddress(synthetic(0x44))).toBe(true);
  });
});

describe('read info', () => {
  it('states the slots read at, the scan time and the RPC host', async () => {
    const mint = synthetic(0x22);
    putMint(mint, { mintAuthority: KEY });
    const report = await scanSolana(mint);
    // The head, the parsed mint and the multisig lookup of its mint authority.
    expect(calls('getAccountInfo')).toBe(2);
    expect(calls('getMultipleAccounts')).toBe(1);
    expect(report.read.slots).toEqual({ min: 100n, max: 102n });
    expect(report.read.rpcHost).toBe('solana-rpc.publicnode.com');
    expect(report.read.at).toBe(Date.parse(NOW));
  });

  it('keeps the slots of two overlapping scans apart', async () => {
    const [x, y] = [synthetic(0x11), synthetic(0x55)];
    putWallet(x, 1n, 7n);
    putWallet(y, 1n, 9n);
    const [rx, ry] = await Promise.all([scanSolana(x), scanSolana(y)]);
    expect(rx.read.slots).toEqual({ min: 7n, max: 7n });
    expect(ry.read.slots).toEqual({ min: 9n, max: 9n });
  });

  it('names a keyed RPC by its host and never carries its key', async () => {
    const { scanSolana: scanKeyed } = await load(KEYED_RPC);
    expect(chain.state.urls.at(-1)).toBe(KEYED_RPC);
    const mint = synthetic(0x22);
    putMint(mint, { mintAuthority: KEY });
    const report: SolanaReport = await scanKeyed(mint);
    expect(report.read.rpcHost).toBe('mainnet.helius-rpc.com');
    const text = JSON.stringify(report, (_k, v) => (typeof v === 'bigint' ? String(v) : v));
    expect(text).not.toContain('SECRET');
    expect(text).not.toContain('api-key');
  });
});

describe('wallet', () => {
  const wallet = synthetic(0x11);

  it('says Jupiter supplied the holdings and prices when both lookups answered', async () => {
    putWallet(wallet, 2_000_000_000n);
    jup.fetchHoldings.mockResolvedValue({ lamports: 2_000_000_000n, tokens: [{ mint: synthetic(0x22), amount: 5n, uiAmount: 5 }] });
    jup.fetchUsdPrices.mockResolvedValue({ prices: { [WSOL_MINT]: 150 }, partial: true, failed: false });
    const report = await scanSolana(wallet);
    expect(report.kind).toBe('wallet');
    expect(report.read.jupiter).toBe('holdings');
  });

  it('says Jupiter supplied only balances when its holdings lookup answered but no price came back', async () => {
    putWallet(wallet, 2_000_000_000n);
    jup.fetchHoldings.mockResolvedValue({ lamports: 2_000_000_000n, tokens: [{ mint: synthetic(0x22), amount: 5n, uiAmount: 5 }] });
    jup.fetchUsdPrices.mockResolvedValue({ prices: {}, partial: false, failed: true });
    const report = await scanSolana(wallet);
    expect(report.kind === 'wallet' && report.pricesFailed).toBe(true);
    expect(report.read.jupiter).toBe('balances');
  });

  it('says Jupiter supplied prices when only the SOL price came back', async () => {
    putWallet(wallet, 2_000_000_000n);
    jup.fetchUsdPrices.mockResolvedValue({ prices: { [WSOL_MINT]: 150 }, partial: false, failed: false });
    const report = await scanSolana(wallet);
    expect(calls('getTokenAccountsByOwner')).toBe(0);
    expect(report.read.jupiter).toBe('prices');
  });

  it('says Jupiter supplied nothing when neither lookup answered', async () => {
    putWallet(wallet, 2_000_000_000n);
    expect((await scanSolana(wallet)).read.jupiter).toBe('none');
  });

  it('falls back to the configured RPC for token balances when Jupiter has no holdings', async () => {
    const { scanSolana: scanKeyed } = await load(KEYED_RPC);
    putWallet(wallet, 2_000_000_000n);
    const report = await scanKeyed(wallet);
    expect(calls('getTokenAccountsByOwner')).toBe(2);
    expect(report.read.slots).toEqual({ min: 100n, max: 102n });
    expect(jupiterCalls()).toBe(3);
  });
});

describe('programs', () => {
  const [program, programData] = [synthetic(0x44), synthetic(0x88)];

  it('reads an upgradeable program in 2 calls, reusing the first read of the program account', async () => {
    putUpgradeable(program, programData, KEY);
    const report = await scanSolana(program);
    expect(report).toMatchObject({ kind: 'program', control: { address: KEY, kind: 'exposed' } });
    // The slot of the last deploy comes with the same read.
    expect(report).toHaveProperty('deploySlot', 9);
    expect(calls('getAccountInfo')).toBe(2);
  });

  it('calls an upgradeable program without its ProgramData account closed', async () => {
    putUpgradeable(program, programData, KEY);
    chain.state.accounts.delete(programData);
    expect(await scanSolana(program)).toMatchObject({ kind: 'program', control: 'closed' });
  });

  it('reads a loader v4 program and a builtin in 1 call', async () => {
    putLoaderV4(program, KEY, 1);
    expect(await scanSolana(program)).toMatchObject({ kind: 'program', control: { address: KEY }, deploySlot: 9 });
    expect(calls('getAccountInfo')).toBe(1);

    chain.state.calls = {};
    putLoaderV4(program, KEY, 2);
    expect(await scanSolana(program)).toMatchObject({ kind: 'program', control: null });
    expect(calls('getAccountInfo')).toBe(1);

    chain.state.calls = {};
    chain.state.accounts.set(program, { owner: NATIVE_LOADER, executable: true, data: new TextEncoder().encode('solana_config_program') });
    const builtin = await scanSolana(program);
    expect(builtin).toMatchObject({ kind: 'program', control: 'builtin' });
    expect(builtin).not.toHaveProperty('deploySlot');
    expect(calls('getAccountInfo')).toBe(1);
  });
});

describe('program-owned accounts', () => {
  const [program, programData, account] = [synthetic(0x44), synthetic(0x88), synthetic(0x99)];
  const putAccount = (owner: Address) => chain.state.accounts.set(account, { owner, data: Uint8Array.from(CODE) });

  it('reads the owner program from its first read: 3 calls with an upgradeable owner', async () => {
    putUpgradeable(program, programData, KEY);
    putAccount(program);
    expect(await scanSolana(account)).toMatchObject({ kind: 'account', owner: program, ownerControl: { address: KEY } });
    expect(calls('getAccountInfo')).toBe(3);
  });

  it('takes 2 calls with a loader v4, builtin or BPF loader 2 owner', async () => {
    putLoaderV4(program, KEY, 1);
    putAccount(program);
    expect(await scanSolana(account)).toMatchObject({ ownerControl: { address: KEY } });
    expect(calls('getAccountInfo')).toBe(2);

    for (const [loader, control] of [[NATIVE_LOADER, 'builtin'], [BPF_LOADER_2, null]] as const) {
      chain.state.calls = {};
      chain.state.accounts.set(program, { owner: loader, executable: true, data: Uint8Array.from(CODE) });
      expect(await scanSolana(account), loader).toMatchObject({ ownerControl: control });
      expect(calls('getAccountInfo'), loader).toBe(2);
    }
  });

  it('leaves the owner unread when its account is missing', async () => {
    putAccount(program);
    expect(await scanSolana(account)).toMatchObject({ kind: 'account', ownerControl: undefined });
    expect(calls('getAccountInfo')).toBe(2);
  });
});

describe('no Jupiter calls', () => {
  it('for programs and program-owned accounts', async () => {
    const [program, programData] = [synthetic(0x44), synthetic(0x88)];
    putUpgradeable(program, programData, KEY);
    await scanSolana(program);
    await scanSolana(programData);
    expect(jupiterCalls()).toBe(0);
  });
});

describe('authority fields', () => {
  const mint = synthetic(0x22);

  it('reads a null extension authority as none and a missing one as not read', async () => {
    putMint(mint, { extensions: [{ extension: 'permanentDelegate', state: { delegate: null } }] });
    expect(rowOf(await scanSolana(mint), 'rowPermanentDelegate')).toEqual({ label: 'rowPermanentDelegate', authority: null, critical: true });
    putMint(mint, { extensions: [{ extension: 'permanentDelegate', state: {} }] });
    const report = await scanSolana(mint);
    const row = rowOf(report, 'rowPermanentDelegate');
    expect(row).toBeDefined();
    expect(row?.authority).toBeUndefined();
    expect(report.kind === 'controlled' && rowsAxes(report.rows).control).toBe('not_identified');
  });

  it('reads a value that is not an address, or a missing field, as not read, without throwing', async () => {
    putMint(mint, { mintAuthority: 'not-an-address', freezeAuthority: undefined });
    const report = await scanSolana(mint);
    expect(rowOf(report, 'rowMintAuthority')?.authority).toBeUndefined();
    expect(rowOf(report, 'rowFreezeAuthority')?.authority).toBeUndefined();
  });

  it('reads a small-order address as no authority', async () => {
    putMint(mint, { mintAuthority: SYSTEM_PROGRAM });
    expect(rowOf(await scanSolana(mint), 'rowMintAuthority')?.authority).toBeNull();
  });
});

describe('ProgramData and buffer accounts', () => {
  const account = synthetic(0x88);
  const put = (bytes: number[]) => chain.state.accounts.set(account, { owner: LOADER_UPGRADEABLE, data: Uint8Array.from(bytes) });

  it('reads the upgrade authority of a ProgramData account in 1 call', async () => {
    put([3, 0, 0, 0, ...u64(9), 1, ...pubkey(KEY), ...CODE]);
    expect(rowOf(await scanSolana(account), 'rowUpgradeAuthority')?.authority).toEqual({ address: KEY, kind: 'exposed' });
    expect(calls('getAccountInfo')).toBe(1);
    put([3, 0, 0, 0, ...u64(9), 0, ...new Array<number>(32).fill(0), ...CODE]);
    expect(rowOf(await scanSolana(account), 'rowUpgradeAuthority')?.authority).toBeNull();
  });

  it('reads a ProgramData account too short to hold its authority as not read, not as none', async () => {
    put([3, 0, 0, 0, ...u64(9), 1, ...pubkey(KEY).slice(0, 20)]);
    const row = rowOf(await scanSolana(account), 'rowUpgradeAuthority');
    expect(row).toBeDefined();
    expect(row?.authority).toBeUndefined();
  });

  it('reads the authority of a buffer in 1 call', async () => {
    put([1, 0, 0, 0, 1, ...pubkey(KEY), ...CODE]);
    expect(rowOf(await scanSolana(account), 'rowBufferAuthority')?.authority).toEqual({ address: KEY, kind: 'exposed' });
    expect(calls('getAccountInfo')).toBe(1);
    put([1, 0, 0, 0, 0, ...new Array<number>(32).fill(0), ...CODE]);
    expect(rowOf(await scanSolana(account), 'rowBufferAuthority')?.authority).toBeNull();
    put([1, 0, 0, 0, 7, ...pubkey(KEY), ...CODE]);
    expect(rowOf(await scanSolana(account), 'rowBufferAuthority')?.authority).toBeUndefined();
  });
});

describe('stake lockup', () => {
  const stake = synthetic(0x66);
  const CUSTODIAN = synthetic(0x55);
  const seconds = (iso: string) => BigInt(Date.parse(iso) / 1000);

  it('reads a stake account without a lockup, delivered as bigints, without throwing', async () => {
    putStake(stake, { unixTimestamp: 0n, epoch: 0n });
    const report = await scanSolana(stake);
    expect(report).toMatchObject({ kind: 'controlled', title: 'stakeTitle', sol: 5 });
    expect(report.kind === 'controlled' && report.lockup).toBeUndefined();
    expect(labels(report)).toEqual(['rowWithdrawer', 'rowStaker']);
    expect(calls('getAccountInfo')).toBe(2);
  });

  it('shows the custodian while a lockup date is in the future', async () => {
    const until = seconds('2027-01-01T00:00:00Z');
    putStake(stake, { unixTimestamp: until, epoch: 0n, custodian: CUSTODIAN });
    const report = await scanSolana(stake);
    expect(report).toMatchObject({ lockup: { unixTimestamp: until, epoch: 0n, currentEpoch: 0n, inForce: true } });
    expect(rowOf(report, 'rowCustodian')).toEqual({ label: 'rowCustodian', authority: { address: CUSTODIAN, kind: 'exposed' }, critical: false });
  });

  it('keeps a lockup that has ended, without the custodian', async () => {
    const until = seconds('2026-01-01T00:00:00Z');
    putStake(stake, { unixTimestamp: until, epoch: 0n, custodian: CUSTODIAN });
    const report = await scanSolana(stake);
    expect(report).toMatchObject({ lockup: { unixTimestamp: until, inForce: false } });
    expect(labels(report)).toEqual(['rowWithdrawer', 'rowStaker']);
  });

  it('applies an epoch lockup against the epoch of the slot read', async () => {
    putStake(stake, { unixTimestamp: 0n, epoch: 1080n, custodian: CUSTODIAN }, 466_443_963n);
    const ahead = await scanSolana(stake);
    expect(ahead).toMatchObject({ lockup: { unixTimestamp: 0n, epoch: 1080n, currentEpoch: 1079n, inForce: true } });
    expect(labels(ahead)).toContain('rowCustodian');

    putStake(stake, { unixTimestamp: 0n, epoch: 1079n, custodian: CUSTODIAN }, 466_443_963n);
    const reached = await scanSolana(stake);
    expect(reached).toMatchObject({ lockup: { epoch: 1079n, currentEpoch: 1079n, inForce: false } });
    expect(labels(reached)).not.toContain('rowCustodian');
  });
});

describe('nonce, vote and SPL multisig accounts', () => {
  const account = synthetic(0x77);

  it('read in 2 calls each, with no Jupiter call', async () => {
    chain.state.accounts.set(account, {
      owner: SYSTEM_PROGRAM, space: 80n, data: new Uint8Array(80),
      parsed: { program: 'nonce', type: 'initialized', info: { authority: KEY, blockhash: SYSTEM_PROGRAM, feeCalculator: { lamportsPerSignature: '5000' } } },
    });
    expect(await scanSolana(account)).toMatchObject({ kind: 'controlled', title: 'nonceTitle', rows: [{ authority: { address: KEY } }] });
    expect(calls('getAccountInfo')).toBe(2);

    chain.state.calls = {};
    chain.state.accounts.set(account, {
      owner: VOTE_PROGRAM, data: new Uint8Array(200),
      parsed: { program: 'vote', type: 'vote', info: { authorizedWithdrawer: KEY, authorizedVoters: [{ authorizedVoter: OTHER_KEY, epoch: 1079n }], commission: 0 } },
    });
    expect(await scanSolana(account)).toMatchObject({ title: 'voteTitle', rows: [{ authority: { address: KEY } }, { authority: { address: OTHER_KEY } }] });
    expect(calls('getAccountInfo')).toBe(2);

    chain.state.calls = {};
    chain.state.accounts.set(account, {
      owner: TOKEN_PROGRAM, data: new Uint8Array(355),
      parsed: { program: 'spl-token', type: 'multisig', info: { isInitialized: true, numRequiredSigners: 2, numValidSigners: 3, signers: [KEY, OTHER_KEY, synthetic(0x44)] } },
    });
    expect(await scanSolana(account)).toMatchObject({ title: 'multisigTitle', rows: [{ authority: { kind: 'exposed', multisig: { m: 2 } } }] });
    expect(calls('getAccountInfo')).toBe(2);
    expect(jupiterCalls()).toBe(0);
  });

  it('make no Jupiter calls for a vote account without voters, nor for a stake account', async () => {
    chain.state.accounts.set(account, {
      owner: VOTE_PROGRAM, data: new Uint8Array(200),
      parsed: { program: 'vote', type: 'vote', info: { authorizedWithdrawer: KEY, authorizedVoters: [] } },
    });
    await scanSolana(account);
    putStake(account, { unixTimestamp: 0n, epoch: 0n });
    await scanSolana(account);
    expect(jupiterCalls()).toBe(0);
  });
});

describe('mint value', () => {
  const mint = synthetic(0x22);
  const supply = '2500000000';

  it('values the supply behind a mint authority at the Jupiter price, by the census formula', async () => {
    putMint(mint, { mintAuthority: KEY, supply, decimals: 6 });
    priceOf(mint, 0.4);
    const report = await scanSolana(mint);
    const amount = Number(BigInt(supply)) / 10 ** 6;
    expect(report).toMatchObject({ kind: 'controlled', subject: 'authority', value: { scope: 'supply', mint, amount, usd: amount * 0.4, price: 'ok' } });
    expect(jup.fetchUsdPrices).toHaveBeenCalledTimes(1);
    expect(jup.fetchUsdPrices).toHaveBeenCalledWith([mint], Date.parse(NOW) + 10_000);
    expect(report.read.jupiter).toBe('prices');
  });

  it('shows no value and asks Jupiter nothing when no authority is set', async () => {
    putMint(mint, { supply });
    const report = await scanSolana(mint);
    expect(report.kind === 'controlled' && report.value).toBeUndefined();
    expect(jupiterCalls()).toBe(0);
    expect(report.read.jupiter).toBe('none');
  });

  it('shows no value when the only authority set is the close mint authority, which cannot close a mint with supply', async () => {
    putMint(mint, { supply, extensions: [{ extension: 'mintCloseAuthority', state: { closeAuthority: KEY } }] });
    priceOf(mint, 1);
    const report = await scanSolana(mint);
    expect(rowOf(report, 'rowCloseMint')?.authority).toEqual({ address: KEY, kind: 'exposed' });
    expect(report.kind === 'controlled' && report.value).toBeUndefined();
    expect(jupiterCalls()).toBe(0);
  });

  it('shows no value when the only authority set is the withheld fee authority, which reaches only withheld fees', async () => {
    putMint(mint, {
      supply,
      extensions: [{ extension: 'transferFeeConfig', state: { transferFeeConfigAuthority: null, withdrawWithheldAuthority: KEY, withheldAmount: 0 } }],
    });
    priceOf(mint, 1);
    const report = await scanSolana(mint);
    expect(rowOf(report, 'rowFeeWithdraw')?.authority).toEqual({ address: KEY, kind: 'exposed' });
    expect(report.kind === 'controlled' && report.value).toBeUndefined();
    expect(jupiterCalls()).toBe(0);
  });

  it('values the supply behind an authority that acts on it, even beside the close mint authority', async () => {
    putMint(mint, {
      supply,
      extensions: [
        { extension: 'mintCloseAuthority', state: { closeAuthority: KEY } },
        { extension: 'permanentDelegate', state: { delegate: OTHER_KEY } },
      ],
    });
    priceOf(mint, 1);
    expect(await scanSolana(mint)).toMatchObject({ value: { scope: 'supply', price: 'ok' } });
  });

  it('counts an unread authority that would act on the supply as possibly set', async () => {
    putMint(mint, { supply, mintAuthority: undefined });
    priceOf(mint, 1);
    expect(await scanSolana(mint)).toMatchObject({ value: { scope: 'supply', price: 'ok' } });
  });

  it('writes the supply exactly from the raw supply and the decimals', async () => {
    putMint(mint, { mintAuthority: KEY, supply, decimals: 6 });
    expect(await scanSolana(mint)).toMatchObject({ value: { amount: 2500, amountText: '2500' } });
    putMint(mint, { mintAuthority: KEY, supply: '4', decimals: 9 });
    expect(await scanSolana(mint)).toMatchObject({ value: { amount: 4e-9, amountText: '0.000000004' } });
    putMint(mint, { mintAuthority: KEY, supply: '1000040000', decimals: 9 });
    expect(await scanSolana(mint)).toMatchObject({ value: { amount: 1.00004, amountText: '1.00004' } });
  });

  it('asks Jupiter nothing for a supply of 0', async () => {
    putMint(mint, { mintAuthority: KEY, supply: '0' });
    expect(await scanSolana(mint)).toMatchObject({ value: { amount: 0, price: 'zero' } });
    expect(jupiterCalls()).toBe(0);
  });

  it('says when Jupiter has no price, and when the lookup failed', async () => {
    putMint(mint, { mintAuthority: KEY, supply });
    const none = await scanSolana(mint);
    expect(none).toMatchObject({ value: { price: 'none' } });
    expect(none.kind === 'controlled' && none.value?.usd).toBeUndefined();
    expect(none.read.jupiter).toBe('none');
    jup.fetchUsdPrices.mockResolvedValue({ prices: {}, partial: true, failed: true });
    expect(await scanSolana(mint)).toMatchObject({ value: { price: 'failed' } });
  });

  it('does not compute a supply it cannot read', async () => {
    putMint(mint, { mintAuthority: KEY, supply: 12 });
    expect(await scanSolana(mint)).toMatchObject({ value: { amount: null, price: 'not_computed' } });
    expect(jupiterCalls()).toBe(0);
  });

  for (const extension of [
    { extension: 'scaledUiAmountConfig', state: { authority: null, multiplier: '1.5', newMultiplier: '1.5', newMultiplierEffectiveTimestamp: 0n } },
    { extension: 'interestBearingConfig', state: { rateAuthority: null, currentRate: 500, preUpdateAverageRate: 500, initializationTimestamp: 0n, lastUpdateTimestamp: 0n } },
  ]) {
    describe(`with ${extension.extension}`, () => {
      const put = () => putMint(mint, { mintAuthority: KEY, supply, extensions: [extension] });

      it('does not compute the supply on the public RPC, which refuses getTokenSupply', async () => {
        put();
        expect(await scanSolana(mint)).toMatchObject({ value: { scope: 'supply', amount: null, price: 'not_computed' } });
        expect(calls('getTokenSupply')).toBe(0);
        expect(jupiterCalls()).toBe(0);
      });

      it('asks a configured RPC for the UI supply', async () => {
        const { scanSolana: scanKeyed } = await load(KEYED_RPC);
        put();
        chain.state.supply = '3750.25';
        priceOf(mint, 2);
        const report = await scanKeyed(mint);
        expect(calls('getTokenSupply')).toBe(1);
        expect(jup.fetchUsdPrices).toHaveBeenCalledTimes(1);
        expect(report).toMatchObject({ value: { amount: 3750.25, amountText: '3750.25', usd: 7500.5, price: 'ok' } });
      });

      it('does not compute the supply when getTokenSupply fails', async () => {
        const { scanSolana: scanKeyed } = await load(KEYED_RPC);
        put();
        expect(await scanKeyed(mint)).toMatchObject({ value: { amount: null, price: 'not_computed' } });
        expect(calls('getTokenSupply')).toBe(1);
        expect(jupiterCalls()).toBe(0);
      });

      it('asks nothing when no authority is set', async () => {
        const { scanSolana: scanKeyed } = await load(KEYED_RPC);
        putMint(mint, { supply, extensions: [extension] });
        expect(await scanKeyed(mint)).toMatchObject({ value: undefined });
        expect(calls('getTokenSupply')).toBe(0);
      });
    });
  }
});

describe('token account value', () => {
  const [account, mint] = [synthetic(0x99), synthetic(0x22)];
  const delegated = { delegate: OTHER_KEY, delegatedAmount: { amount: '500000', decimals: 6, uiAmount: 0.5, uiAmountString: '0.5' } };

  it('values the balance and the delegate allowance from one lookup, and links the owner and the mint', async () => {
    putTokenAccount(account, { mint, ...delegated });
    priceOf(mint, 4);
    const report = await scanSolana(account);
    expect(report).toMatchObject({
      kind: 'controlled', title: 'tokenAccountTitle', subject: 'holding', scanTarget: KEY, mintTarget: mint,
      value: { scope: 'balance', mint, amount: 1.5, usd: 6, price: 'ok' },
    });
    expect(rowOf(report, 'rowDelegate')).toMatchObject({ authority: { address: OTHER_KEY }, allowance: { scope: 'allowance', mint, amount: 0.5, usd: 2, price: 'ok' } });
    expect(rowOf(report, 'rowOwner')?.allowance).toBeUndefined();
    expect(jup.fetchUsdPrices).toHaveBeenCalledTimes(1);
    expect(report.read.jupiter).toBe('prices');
    // The head, the parsed account and the multisig lookup of the owner and the delegate.
    expect(calls('getAccountInfo') + calls('getMultipleAccounts')).toBe(3);
  });

  it('asks Jupiter nothing for a balance of 0', async () => {
    putTokenAccount(account, { mint, tokenAmount: { amount: '0', decimals: 6, uiAmount: 0, uiAmountString: '0' }, ...delegated });
    const report = await scanSolana(account);
    expect(report).toMatchObject({ value: { amount: 0, price: 'zero' } });
    // An allowance on an empty account exceeds the balance: the delegate can move nothing now.
    expect(rowOf(report, 'rowDelegate')?.allowance).toEqual({ scope: 'allowance', mint, amount: 0.5, amountText: '0.5', price: 'zero', exceedsBalance: true });
    expect(jupiterCalls()).toBe(0);
    expect(report.read.jupiter).toBe('none');
  });

  it('values an allowance above the balance at the balance, since a transfer cannot exceed the balance', async () => {
    putTokenAccount(account, {
      mint, delegate: OTHER_KEY,
      tokenAmount: { amount: '10000000', decimals: 6, uiAmount: 10, uiAmountString: '10' },
      delegatedAmount: { amount: '18446744073709551615', decimals: 6, uiAmount: 18446744073709.55, uiAmountString: '18446744073709.551615' },
    });
    priceOf(mint, 1);
    const report = await scanSolana(account);
    expect(report).toMatchObject({ value: { amount: 10, usd: 10, price: 'ok' } });
    expect(rowOf(report, 'rowDelegate')?.allowance).toMatchObject({
      scope: 'allowance', amount: 18446744073709.551615, amountText: '18446744073709.551615', usd: 10, price: 'ok', exceedsBalance: true,
    });
    expect(jup.fetchUsdPrices).toHaveBeenCalledTimes(1);
  });

  it('values an allowance the owner has spent past at the balance: approve 100, then send 90', async () => {
    putTokenAccount(account, {
      mint, delegate: OTHER_KEY,
      tokenAmount: { amount: '10000000', decimals: 6, uiAmount: 10, uiAmountString: '10' },
      delegatedAmount: { amount: '100000000', decimals: 6, uiAmount: 100, uiAmountString: '100' },
    });
    priceOf(mint, 2);
    expect(rowOf(await scanSolana(account), 'rowDelegate')?.allowance).toMatchObject({ amount: 100, usd: 20, price: 'ok', exceedsBalance: true });
  });

  it('values an allowance equal to or below the balance at the allowance', async () => {
    for (const [raw, ui] of [['10000000', '10'], ['500000', '0.5']]) {
      putTokenAccount(account, {
        mint, delegate: OTHER_KEY,
        tokenAmount: { amount: '10000000', decimals: 6, uiAmount: 10, uiAmountString: '10' },
        delegatedAmount: { amount: raw, decimals: 6, uiAmount: Number(ui), uiAmountString: ui },
      });
      priceOf(mint, 2);
      const allowance = rowOf(await scanSolana(account), 'rowDelegate')?.allowance;
      expect(allowance, raw).toMatchObject({ amount: Number(ui), usd: Number(ui) * 2, price: 'ok' });
      expect(allowance?.exceedsBalance, raw).toBeUndefined();
    }
  });

  it('keeps the exact balance and allowance as the RPC writes them, however small', async () => {
    putTokenAccount(account, {
      mint, delegate: OTHER_KEY,
      tokenAmount: { amount: '4', decimals: 9, uiAmount: 4e-9, uiAmountString: '0.000000004' },
      delegatedAmount: { amount: '1000040000', decimals: 9, uiAmount: 1.00004, uiAmountString: '1.00004' },
    });
    const report = await scanSolana(account);
    expect(report).toMatchObject({ value: { amount: 4e-9, amountText: '0.000000004' } });
    expect(rowOf(report, 'rowDelegate')?.allowance).toMatchObject({ amount: 1.00004, amountText: '1.00004', exceedsBalance: true });
  });

  it('says when the account is frozen, from the same read, and keeps its rows', async () => {
    putTokenAccount(account, { mint, state: 'frozen', ...delegated });
    const frozen = await scanSolana(account);
    expect(frozen).toMatchObject({ kind: 'controlled', title: 'tokenAccountTitle', frozen: true });
    expect(labels(frozen)).toEqual(['rowOwner', 'rowDelegate']);
    expect(calls('getAccountInfo') + calls('getMultipleAccounts')).toBe(3);

    putTokenAccount(account, { mint, state: 'initialized' });
    const open = await scanSolana(account);
    expect(open.kind === 'controlled' && 'frozen' in open).toBe(false);
  });

  it('shows the close authority of a native account, whose mint is wrapped SOL', async () => {
    putTokenAccount(account, {
      isNative: true, mint: WSOL_MINT, closeAuthority: OTHER_KEY,
      rentExemptReserve: { amount: '2039280', decimals: 9, uiAmount: 0.00203928, uiAmountString: '0.00203928' },
      tokenAmount: { amount: '1000000000', decimals: 9, uiAmount: 1, uiAmountString: '1' },
    });
    const report = await scanSolana(account);
    expect(rowOf(report, 'rowCloseAuthority')?.authority).toEqual({ address: OTHER_KEY, kind: 'exposed' });
    expect(report).toMatchObject({ mintTarget: WSOL_MINT, value: { mint: WSOL_MINT, amount: 1 } });
  });
});

describe('subject', () => {
  it('is holding for the holder\'s own keys and authority for keys that act for everyone', async () => {
    const account = synthetic(0x77);
    const subject = async () => {
      const report = await scanSolana(account);
      return report.kind === 'controlled' ? report.subject : report.kind;
    };
    putTokenAccount(account, { mint: synthetic(0x22) });
    expect(await subject()).toBe('holding');
    putStake(account, { unixTimestamp: 0n, epoch: 0n });
    expect(await subject()).toBe('holding');
    putMint(account);
    expect(await subject()).toBe('authority');
    chain.state.accounts.set(account, { owner: LOADER_UPGRADEABLE, data: Uint8Array.from([3, 0, 0, 0, ...u64(9), 0, ...CODE]) });
    expect(await subject()).toBe('authority');
    chain.state.accounts.set(account, { owner: LOADER_UPGRADEABLE, data: Uint8Array.from([1, 0, 0, 0, 0, ...CODE]) });
    expect(await subject()).toBe('authority');

    // The same nonce, vote and SPL multisig accounts as above.
    chain.state.accounts.set(account, {
      owner: SYSTEM_PROGRAM, space: 80n, data: new Uint8Array(80),
      parsed: { program: 'nonce', type: 'initialized', info: { authority: KEY, blockhash: SYSTEM_PROGRAM, feeCalculator: { lamportsPerSignature: '5000' } } },
    });
    expect(await subject()).toBe('holding');
    chain.state.accounts.set(account, {
      owner: VOTE_PROGRAM, data: new Uint8Array(200),
      parsed: { program: 'vote', type: 'vote', info: { authorizedWithdrawer: KEY, authorizedVoters: [] } },
    });
    expect(await subject()).toBe('holding');
    chain.state.accounts.set(account, {
      owner: TOKEN_PROGRAM, data: new Uint8Array(355),
      parsed: { program: 'spl-token', type: 'multisig', info: { isInitialized: true, numRequiredSigners: 2, numValidSigners: 3, signers: [KEY, OTHER_KEY, synthetic(0x44)] } },
    });
    expect(await subject()).toBe('authority');
  });
});

// The controller lookup: the authority engine, on the same RPC, through fetch. Slice 1's kit calls stay as they were;
// the lookup's requests are counted apart (lookups()).

describe('test addresses', () => {
  it('uses program-derived addresses for every looked-up authority', () => {
    for (const a of [VAULT_0, JUPITER_VAULT_0, V3_AUTHORITY_1, CORAL_SIGNER, WITHDRAW, GOVERNANCE, V3]) expect(isOffCurveAddress(a), a).toBe(true);
  });
});

describe('controller lookup: calls per result kind', () => {
  const [program, programData, account] = [synthetic(0x44), synthetic(0x88), synthetic(0x99)];
  /** Kit calls and lookup requests of the last scan. */
  const counts = () => ({ kit: kitCalls(), lookup: lookups() });
  /** The requests of a lookup that found nothing in the RPC's window: [own account read,] signatures, first block, block time. */
  const EMPTY = { getSignaturesForAddress: 1, getFirstAvailableBlock: 1, getBlockTime: 1 };

  it('wallet, Ed25519: 1 call and no lookup; wallet, program-derived: +3 alongside Jupiter', async () => {
    putWallet(KEY, 1n);
    await scanSolana(KEY);
    expect(counts()).toEqual({ kit: 1, lookup: 0 });

    chain.state.calls = {};
    putWallet(VAULT_0, 1n);
    const report = await scanSolana(VAULT_0);
    expect(counts()).toEqual({ kit: 1, lookup: 3 });
    expect(chain.state.lookup).toEqual(EMPTY);
    expect(report).toMatchObject({ kind: 'wallet', key: 'pda', gap: { code: 'no_history', floor: { slot: FIRST_BLOCK, time: FIRST_BLOCK_TIME * 1000, full: false } } });
    expect(jup.fetchHoldings).toHaveBeenCalledTimes(2);
  });

  it('wallet, program-derived, found in its latest transaction: +4', async () => {
    putWallet(VAULT_0, 1n);
    putRecorded(V4_KAMINO);
    putHistory(VAULT_0, [squadsExecute(V4_KAMINO, VAULT_0)]);
    const report = await scanSolana(VAULT_0);
    expect(counts()).toEqual({ kit: 1, lookup: 4 });
    expect(report).toMatchObject({ kind: 'wallet', controller: { type: 'squads_v4', multisig: V4_KAMINO, role: 'vault', index: 0, found: { source: 'transaction', signature: 'sig0' } } });
    expect(report.read.transactions).toBe(1);
  });

  it('wallet of a native post-quantum key, found in the transaction it signed: +3', async () => {
    const wallet = TYPED[0].signers[0] as Address;
    putWallet(wallet, 1n);
    putHistory(wallet, [TYPED[0].json_parsed]);
    const report = await scanSolana(wallet);
    expect(counts()).toEqual({ kit: 1, lookup: 3 });
    expect(report).toMatchObject({ kind: 'wallet', key: 'pda', controller: { type: 'pq_key', role: 'key', scheme: 'ML-DSA-44', found: { source: 'transaction', signature: 'sig0' } } });
    expect(report).not.toHaveProperty('gap');
  });

  it('durable nonce, stake and vote: +4 (the authority account read, signatures, first block, block time)', async () => {
    chain.state.accounts.set(account, {
      owner: SYSTEM_PROGRAM, space: 80n, data: new Uint8Array(80),
      parsed: { program: 'nonce', type: 'initialized', info: { authority: VAULT_0, blockhash: SYSTEM_PROGRAM, feeCalculator: { lamportsPerSignature: '5000' } } },
    });
    expect(rowOf(await scanSolana(account), 'rowNonceAuthority')?.authority).toMatchObject({ address: VAULT_0, gap: { code: 'no_history' } });
    expect(counts()).toEqual({ kit: 2, lookup: 4 });
    expect(chain.state.lookup).toEqual({ getMultipleAccounts: 1, ...EMPTY });

    chain.state.calls = {};
    chain.state.lookup = {};
    putStake(account, { unixTimestamp: 0n, epoch: 0n });
    chain.state.accounts.get(account)!.parsed!.info = { meta: { authorized: { staker: V3_AUTHORITY_1, withdrawer: VAULT_0 }, lockup: { custodian: SYSTEM_PROGRAM, unixTimestamp: 0n, epoch: 0n } } };
    const stake = await scanSolana(account);
    expect(counts()).toEqual({ kit: 2, lookup: 4 });
    expect(rowOf(stake, 'rowWithdrawer')?.authority).toMatchObject({ gap: { code: 'no_history' } });
    // The staker is not a supply or fund authority: read from its account only.
    expect(rowOf(stake, 'rowStaker')?.authority).toMatchObject({ gap: { code: 'not_tried' } });

    chain.state.calls = {};
    chain.state.lookup = {};
    chain.state.accounts.set(account, {
      owner: VOTE_PROGRAM, data: new Uint8Array(200),
      parsed: { program: 'vote', type: 'vote', info: { authorizedWithdrawer: VAULT_0, authorizedVoters: [{ authorizedVoter: KEY, epoch: 1079n }] } },
    });
    await scanSolana(account);
    expect(counts()).toEqual({ kit: 2, lookup: 4 });
  });

  it('program, upgradeable: +4; found: +5', async () => {
    putUpgradeable(program, programData, VAULT_0);
    expect(await scanSolana(program)).toMatchObject({ kind: 'program', control: { address: VAULT_0, kind: 'pda', gap: { code: 'no_history' } } });
    expect(counts()).toEqual({ kit: 2, lookup: 4 });

    chain.state.calls = {};
    chain.state.lookup = {};
    putRecorded(V4_KAMINO);
    putHistory(VAULT_0, [squadsExecute(V4_KAMINO, VAULT_0)]);
    expect(await scanSolana(program)).toMatchObject({ control: { controller: { type: 'squads_v4', role: 'vault', index: 0 } } });
    expect(counts()).toEqual({ kit: 2, lookup: 5 });
  });

  it('program, loader v4: 1 + 4; BPF loader 2 and native: no lookup', async () => {
    putLoaderV4(program, VAULT_0, 1);
    await scanSolana(program);
    expect(counts()).toEqual({ kit: 1, lookup: 4 });
    for (const loader of [BPF_LOADER_2, NATIVE_LOADER]) {
      chain.state.calls = {};
      chain.state.lookup = {};
      chain.state.accounts.set(program, { owner: loader, executable: true, data: Uint8Array.from(CODE) });
      await scanSolana(program);
      expect(counts(), loader).toEqual({ kit: 1, lookup: 0 });
    }
  });

  it('ProgramData and buffer: 1 + 4', async () => {
    chain.state.accounts.set(programData, { owner: LOADER_UPGRADEABLE, data: Uint8Array.from([3, 0, 0, 0, ...u64(9), 1, ...pubkey(VAULT_0), ...CODE]) });
    expect(rowOf(await scanSolana(programData), 'rowUpgradeAuthority')?.authority).toMatchObject({ gap: { code: 'no_history' } });
    expect(counts()).toEqual({ kit: 1, lookup: 4 });

    chain.state.calls = {};
    chain.state.lookup = {};
    chain.state.accounts.set(programData, { owner: LOADER_UPGRADEABLE, data: Uint8Array.from([1, 0, 0, 0, 1, ...pubkey(VAULT_0), ...CODE]) });
    await scanSolana(programData);
    expect(counts()).toEqual({ kit: 1, lookup: 4 });
  });

  it('mint: +3 for one program-derived authority, +4 for two (their accounts come with the multisig lookup)', async () => {
    const mint = synthetic(0x22);
    putMint(mint, { mintAuthority: VAULT_0 });
    await scanSolana(mint);
    expect(counts()).toEqual({ kit: 3, lookup: 3 });

    chain.state.calls = {};
    chain.state.lookup = {};
    putMint(mint, { mintAuthority: VAULT_0, freezeAuthority: V3_AUTHORITY_1 });
    await scanSolana(mint);
    expect(counts()).toEqual({ kit: 3, lookup: 4 });
    expect(chain.state.lookup).toEqual({ getSignaturesForAddress: 2, getFirstAvailableBlock: 1, getBlockTime: 1 });
  });

  it('token account: 3 + 3; SPL Token multisig: 2 + 0', async () => {
    putTokenAccount(account, { mint: synthetic(0x22), owner: VAULT_0, tokenAmount: { amount: '0', decimals: 6, uiAmount: 0, uiAmountString: '0' } });
    await scanSolana(account);
    expect(counts()).toEqual({ kit: 3, lookup: 3 });

    chain.state.calls = {};
    chain.state.lookup = {};
    chain.state.accounts.set(account, {
      owner: TOKEN_PROGRAM, data: new Uint8Array(355),
      parsed: { program: 'spl-token', type: 'multisig', info: { isInitialized: true, numRequiredSigners: 2, numValidSigners: 3, signers: [KEY, OTHER_KEY, VAULT_0] } },
    });
    await scanSolana(account);
    expect(counts()).toEqual({ kit: 2, lookup: 0 });
  });

  it('program-owned account with an upgradeable owner: 3 + 4', async () => {
    putUpgradeable(program, programData, VAULT_0);
    chain.state.accounts.set(account, { owner: program, data: Uint8Array.from(CODE) });
    expect(await scanSolana(account)).toMatchObject({ kind: 'account', ownerControl: { address: VAULT_0, gap: { code: 'no_history' } } });
    expect(counts()).toEqual({ kit: 3, lookup: 4 });
  });

  it('asks nothing for an Ed25519 authority or an Ed25519 wallet', async () => {
    putUpgradeable(program, programData, KEY);
    await scanSolana(program);
    putWallet(OTHER_KEY, 5n);
    await scanSolana(OTHER_KEY);
    putMint(synthetic(0x22), { mintAuthority: KEY, freezeAuthority: OTHER_KEY });
    await scanSolana(synthetic(0x22));
    expect(chain.state.lookupUrls).toEqual([]);
  });
});

describe('controller lookup: what it finds', () => {
  it('states where the RPC history starts when it holds no transaction of the authority', async () => {
    putUpgradeable(KLEND, synthetic(0x88), VAULT_0);
    const report = await scanSolana(KLEND);
    expect(report).toMatchObject({ control: { gap: { code: 'no_history', floor: { slot: FIRST_BLOCK, time: FIRST_BLOCK_TIME * 1000, full: false } } } });
    expect(lookups()).toBe(4);
    expect(report.read.transactions).toBeUndefined();
  });

  it('names the Squads v4 multisig behind an upgrade authority from its latest transaction, and widens the slots', async () => {
    putUpgradeable(KLEND, synthetic(0x88), VAULT_0);
    putRecorded(V4_KAMINO);
    putHistory(VAULT_0, [squadsExecute(V4_KAMINO, VAULT_0)]);
    const report = await scanSolana(KLEND);
    expect(report).toMatchObject({
      kind: 'program',
      control: {
        address: VAULT_0, kind: 'pda',
        controller: {
          type: 'squads_v4', program: SQUADS_V4, multisig: V4_KAMINO, role: 'vault', index: 0, threshold: 5, timeLockSeconds: 86_400, configAuthority: null,
          memberKeys: 5, found: { source: 'transaction', signature: 'sig0' },
        },
      },
    });
    const control = report.kind === 'program' ? report.control : undefined;
    const members = control && control !== 'closed' && control !== 'builtin' && control.controller?.type === 'squads_v4' ? control.controller.members : [];
    expect(members).toHaveLength(10);
    expect(members.every((m) => m.kind === 'exposed' && m.initiate && m.vote && m.execute)).toBe(true);
    expect(report.read.transactions).toBe(1);
    expect(report.read.slots).toEqual({ min: 100n, max: 500n });
  });

  it('names the stake pool behind a mint authority, and says the pool mints this token', async () => {
    putMint(POOL_MINT, { mintAuthority: WITHDRAW, supply: '1000000000', decimals: 9 });
    putRecorded(POOL);
    // A legacy transaction whose top-level SPoo1 instruction holds 7 accounts: the pool, its withdraw authority and others.
    putHistory(WITHDRAW, [parsedTx({ instructions: [ixAccounts(STAKE_POOL_PROGRAM, [POOL, WITHDRAW, key(71), key(72), key(73), key(74), key(75)])], blockTime: FIRST_BLOCK_TIME + 100 })]);
    const report = await scanSolana(POOL_MINT);
    expect(rowOf(report, 'rowMintAuthority')?.authority).toMatchObject({
      address: WITHDRAW,
      controller: { type: 'stake_pool', program: STAKE_POOL_PROGRAM, pool: POOL, role: 'withdraw_authority', poolMint: POOL_MINT, poolMintMatches: true, mintAuthorityMatches: null },
    });
    expect(lookups()).toBe(4);
  });

  it('decides a mint authority that is a Squads v3 multisig or a governance account from the multisig lookup, with no request', async () => {
    const mint = synthetic(0x22);
    putRecorded(V3);
    putMint(mint, { mintAuthority: V3 });
    // Squads v3 signs as the multisig itself (authority 0) only to run the multisig's own instructions.
    const v3 = await scanSolana(mint);
    expect(rowOf(v3, 'rowMintAuthority')?.authority).toEqual({ address: V3, kind: 'pda', gap: { code: 'v3_multisig_account' } });
    expect(verdictOf(v3)).toMatchObject({ tone: 'warn', control: 'program', quantum: 'pda', evidence: { level: 'verified', controller: 'not_identified' } });
    expect(lookups()).toBe(0);

    chain.state.accounts.set(GOVERNANCE, { owner: SPL_GOVERNANCE, data: governanceBytes({ realm: key(31), governed: mint }) });
    putMint(mint, { mintAuthority: GOVERNANCE });
    expect(rowOf(await scanSolana(mint), 'rowMintAuthority')?.authority).toMatchObject({
      controller: { type: 'governance', program: SPL_GOVERNANCE, governance: GOVERNANCE, role: 'governance', realm: key(31), listed: true, found: { source: 'account' } },
    });
    expect(lookups()).toBe(0);
  });

  it('names the vault of a program-derived wallet from a multisig in the same transaction, alongside Jupiter', async () => {
    putWallet(JUPITER_VAULT_0, 5_000_000_000n);
    putRecorded(V4_JUPITER);
    // The multisig appears in a Squads instruction, the vault only in a System transfer of the same transaction.
    putHistory(JUPITER_VAULT_0, [
      parsedTx({
        instructions: [
          ixAccounts(SQUADS_V4, [V4_JUPITER, key(81)]),
          ixParsed('system', SYSTEM_PROGRAM, 'transfer', { source: key(82), destination: JUPITER_VAULT_0, lamports: 1 }),
        ],
        blockTime: FIRST_BLOCK_TIME + 100,
      }),
    ]);
    // Jupiter's holdings answer only once the lookup has started: run one after the other, the scan would never end.
    let started!: () => void;
    const lookupStarted = new Promise<void>((resolve) => (started = resolve));
    chain.state.onLookup = () => {
      started();
      return undefined;
    };
    jup.fetchHoldings.mockImplementation(async () => {
      await lookupStarted;
      return null;
    });
    const report = await scanSolana(JUPITER_VAULT_0);
    expect(report).toMatchObject({ kind: 'wallet', controller: { type: 'squads_v4', multisig: V4_JUPITER, role: 'vault', index: 0, threshold: 6, timeLockSeconds: 43_200 } });
    expect(lookups()).toBe(4);
  });
});

describe('controller lookup: the list of known controllers', () => {
  const [program, programData] = [synthetic(0x44), synthetic(0x88)];
  /** Answers the lookup's requests as before, and records which accounts and histories were asked for. */
  function record() {
    const asked: string[] = [];
    chain.state.onLookup = (_method, init) => {
      const { method, params } = JSON.parse(String(init.body)) as { method: string; params: unknown[] };
      asked.push(`${method} ${[params[0] ?? ''].flat().join(' ')}`.trim());
      return undefined;
    };
    return asked;
  }

  it('confirms a listed controller on-chain with one request and no history, and the rest of the result follows', async () => {
    putUpgradeable(program, programData, VAULT_0);
    putRecorded(V4_KAMINO);
    putHistory(VAULT_0, [squadsExecute(V4_KAMINO, VAULT_0)]);
    const through = await scanSolana(program);
    known.controllers[VAULT_0] = V4_KAMINO;
    const asked = record();
    const report = await scanSolana(program);
    expect(asked).toEqual([`getMultipleAccounts ${VAULT_0} ${V4_KAMINO}`]);
    expect(report).toMatchObject({ kind: 'program', control: { address: VAULT_0, kind: 'pda', controller: { type: 'squads_v4', multisig: V4_KAMINO, role: 'vault', index: 0, threshold: 5, found: { source: 'known' } } } });
    expect(report.read.transactions).toBeUndefined();
    expect(report.read.slots.max).toBe(500n);

    // The same verdict and actions as when a transaction named it; only the note on transaction history goes.
    expect(verdictOf(report)).toEqual(verdictOf(through));
    expect(actionPlan(report)).toEqual(actionPlan(through));
    expect(controllerMissing(actionPlan(report))).toBe(false);
    expect(coverageNotes(through)).toEqual(['history', ...coverageNotes(report)]);
    expect(coverageNotes(report)).toEqual(['notChecked', 'spendingLimits', 'controllerProgram', 'custody', 'codeCheckBound']);
  });

  it('goes to the history when the listed account is closed or does not derive the authority', async () => {
    putUpgradeable(program, programData, VAULT_0);
    for (const listed of [V4_KAMINO, V4_JUPITER]) {
      known.controllers[VAULT_0] = listed;
      if (listed === V4_JUPITER) putRecorded(V4_JUPITER);
      const asked = record();
      const report = await scanSolana(program);
      expect(report).toMatchObject({ control: { gap: { code: 'no_history' } } });
      expect(asked).toEqual([`getMultipleAccounts ${VAULT_0} ${listed}`, `getSignaturesForAddress ${VAULT_0}`, 'getFirstAvailableBlock', `getBlockTime ${FIRST_BLOCK}`]);
      expect(coverageNotes(report)).toContain('history');
    }
  });

  it('reads the listed controllers of a mint in one request, rows outside the supply and fund authorities included', async () => {
    const mint = synthetic(0x22);
    known.controllers[VAULT_0] = V4_KAMINO;
    known.controllers[JUPITER_VAULT_0] = V4_JUPITER;
    putRecorded(V4_KAMINO);
    putRecorded(V4_JUPITER);
    const metadata = { extension: 'tokenMetadata', state: { updateAuthority: JUPITER_VAULT_0, name: 'x', symbol: 'x', uri: '' } };
    putMint(mint, { mintAuthority: VAULT_0, freezeAuthority: VAULT_0, extensions: [metadata] });
    const asked = record();
    const report = await scanSolana(mint);
    expect(asked).toEqual([`getMultipleAccounts ${V4_KAMINO} ${V4_JUPITER}`]);
    for (const [row, multisig] of [['rowMintAuthority', V4_KAMINO], ['rowFreezeAuthority', V4_KAMINO], ['rowMetadataUpdate', V4_JUPITER]] as const) {
      expect(rowOf(report, row)?.authority, row).toMatchObject({ controller: { multisig, found: { source: 'known' } } });
    }
    expect(coverageNotes(report)).not.toContain('history');

    // Beside an authority the list does not have, the note on history stays: that lookup did use it.
    putMint(mint, { mintAuthority: VAULT_0, freezeAuthority: V3_AUTHORITY_1 });
    const mixed = await scanSolana(mint);
    expect(rowOf(mixed, 'rowMintAuthority')?.authority?.controller?.found).toEqual({ source: 'known' });
    expect(rowOf(mixed, 'rowFreezeAuthority')?.authority?.gap?.code).toBe('no_history');
    expect(coverageNotes(mixed)).toContain('history');
  });

  it('names the pool behind a program-derived wallet in one request, and a multisig account of the list stays unnamed', async () => {
    known.controllers[WITHDRAW] = POOL;
    putRecorded(POOL);
    putWallet(WITHDRAW, 5n);
    expect(await scanSolana(WITHDRAW)).toMatchObject({ kind: 'wallet', controller: { type: 'stake_pool', pool: POOL, role: 'withdraw_authority', found: { source: 'known' } } });
    expect(lookups()).toBe(1);

    // A list that named a Squads v3 multisig for itself would change nothing.
    known.controllers[V3] = V3;
    putRecorded(V3);
    putUpgradeable(program, programData, V3);
    expect(await scanSolana(program)).toMatchObject({ control: { address: V3, gap: { code: 'v3_multisig_account' } } });
  });

  it('rejects when its signal aborts while the listed account is read, and starts no request after it', async () => {
    known.controllers[VAULT_0] = V4_KAMINO;
    putUpgradeable(program, programData, VAULT_0);
    const controller = new AbortController();
    const reason = new Error('a newer scan started');
    chain.state.onLookup = (_method, init) => {
      controller.abort(reason);
      return Promise.reject(init.signal?.reason);
    };
    await expect(scanSolana(program, { signal: controller.signal })).rejects.toBe(reason);
    await new Promise((resolve) => setTimeout(resolve, 20));
    expect(chain.state.lookup).toEqual({ getMultipleAccounts: 1 });
  });

  it("takes the site's own list: the recorded accounts it names are confirmed as they are", async () => {
    const { default: list } = await vi.importActual<{ default: Record<string, string> }>('../data/controllers.json');
    Object.assign(known.controllers, list);
    const recorded: [Address, Address][] = [[VAULT_0, V4_KAMINO], [JUPITER_VAULT_0, V4_JUPITER], [WITHDRAW, POOL]];
    for (const [authority, account] of recorded) {
      expect(list[authority]).toBe(account);
      putRecorded(account);
      putUpgradeable(program, programData, authority);
      chain.state.lookup = {};
      expect(await scanSolana(program), authority).toMatchObject({ control: { address: authority, controller: { found: { source: 'known' } } } });
      expect(chain.state.lookup).toEqual({ getMultipleAccounts: 1 });
    }
  });
});

describe('controller lookup: limits and failures', () => {
  it('reads at most 4 transactions of an address and 12 requests in all', async () => {
    putWallet(VAULT_0, 1n);
    putHistory(VAULT_0, Array.from({ length: 40 }, (_, n) => plainTx(VAULT_0, n)));
    const report = await scanSolana(VAULT_0);
    expect(lookups('getTransaction')).toBeLessThanOrEqual(4);
    expect(lookups()).toBeLessThanOrEqual(12);
    expect(report).toMatchObject({ gap: { code: 'not_matched', examined: 4, oldestTime: (FIRST_BLOCK_TIME + 10_000 - 3) * 1000 } });
    expect(report.read.transactions).toBe(4);
  });

  it('looks in the history of two supply or fund authorities, and says the third was skipped', async () => {
    const mint = synthetic(0x22);
    putMint(mint, { mintAuthority: VAULT_0, freezeAuthority: V3_AUTHORITY_1, extensions: [{ extension: 'permanentDelegate', state: { delegate: CORAL_SIGNER } }] });
    const report = await scanSolana(mint);
    expect(rowOf(report, 'rowMintAuthority')?.authority?.gap?.code).toBe('no_history');
    expect(rowOf(report, 'rowFreezeAuthority')?.authority?.gap?.code).toBe('no_history');
    expect(rowOf(report, 'rowPermanentDelegate')?.authority?.gap).toEqual({ code: 'skipped', limit: 2 });
    expect(lookups('getSignaturesForAddress')).toBe(2);
  });

  it('reads a row outside the supply and fund authorities from its account only', async () => {
    const mint = synthetic(0x22);
    putMint(mint, { extensions: [{ extension: 'tokenMetadata', state: { updateAuthority: VAULT_0, name: 'x', symbol: 'x', uri: '' } }] });
    const report = await scanSolana(mint);
    expect(rowOf(report, 'rowMetadataUpdate')?.authority).toMatchObject({ address: VAULT_0, gap: { code: 'not_tried' } });
    expect(chain.state.lookup).toEqual({ getMultipleAccounts: 1 });
  });

  it('shows the card with a refused history as a gap, never as a network error', async () => {
    putUpgradeable(synthetic(0x44), synthetic(0x88), VAULT_0);
    chain.state.fail = { getSignaturesForAddress: { status: 403 } };
    expect(await scanSolana(synthetic(0x44))).toMatchObject({ kind: 'program', control: { address: VAULT_0, gap: { code: 'rpc_refused' } } });
    chain.state.fail = { getSignaturesForAddress: { code: -32602 } };
    expect(await scanSolana(synthetic(0x44))).toMatchObject({ control: { gap: { code: 'rpc_refused' } } });
  });

  it('rejects when its signal aborts, and starts no request after it', async () => {
    putUpgradeable(synthetic(0x44), synthetic(0x88), VAULT_0);
    const before = new AbortController();
    before.abort(new Error('a newer scan'));
    await expect(scanSolana(synthetic(0x44), { signal: before.signal })).rejects.toThrow('a newer scan');
    expect(kitCalls() + lookups()).toBe(0);

    const during = new AbortController();
    const reason = new Error('a newer scan started');
    let at = -1;
    chain.state.onLookup = (method, init) => {
      if (method !== 'getSignaturesForAddress') return undefined;
      during.abort(reason);
      at = chain.state.lookupUrls.length;
      return Promise.reject(init.signal?.reason);
    };
    await expect(scanSolana(synthetic(0x44), { signal: during.signal })).rejects.toBe(reason);
    await new Promise((resolve) => setTimeout(resolve, 20));
    expect(at).toBeGreaterThan(0);
    expect(chain.state.lookupUrls.length).toBe(at);
  });

  it('cancels the kit read in flight when its signal aborts, and starts no read after it', async () => {
    const mint = synthetic(0x22);
    putMint(mint, { mintAuthority: VAULT_0 });
    const controller = new AbortController();
    const reason = new Error('a newer scan started');
    let atAbort = -1;
    // The abort comes while the jsonParsed getMultipleAccounts of the mint's authority is in flight.
    chain.state.onKit = (method, config) => {
      if (method !== 'getMultipleAccounts' || config?.encoding !== 'jsonParsed' || atAbort >= 0) return;
      controller.abort(reason);
      atAbort = kitCalls();
    };
    await expect(scanSolana(mint, { signal: controller.signal })).rejects.toBe(reason);
    await new Promise((resolve) => setTimeout(resolve, 20));
    // The head, the parsed mint and that read; its retry is refused before it is made, and no lookup starts.
    expect(atAbort).toBe(3);
    expect(kitCalls()).toBe(atAbort);
    expect(lookups()).toBe(0);
    expect(chain.state.sends.map((s) => s.method)).toEqual(['getAccountInfo', 'getAccountInfo', 'getMultipleAccounts', 'getMultipleAccounts']);
    expect(chain.state.sends.every((s) => s.abortSignal === controller.signal)).toBe(true);
  });

  it('gives the scan\'s signal to every kit read', async () => {
    const { scanSolana: scanKeyed } = await load(KEYED_RPC);
    const { signal } = new AbortController();
    // A scaled mint on a configured RPC: its head, the parsed mint, its authority's multisig lookup and its UI supply.
    const mint = synthetic(0x22);
    putMint(mint, { mintAuthority: KEY, extensions: [{ extension: 'scaledUiAmountConfig', state: { authority: null, multiplier: '1.5' } }] });
    chain.state.supply = '5';
    await scanKeyed(mint, { signal });
    // A scanned multisig: its head, then its account and its program's, then the addresses it signs as.
    putRecorded(V4_KAMINO);
    await scanKeyed(V4_KAMINO, { signal });
    // A wallet whose Jupiter holdings fail, on a configured RPC: its head and its token accounts.
    putWallet(KEY, 1n);
    await scanKeyed(KEY, { signal });
    expect(calls('getTokenSupply')).toBe(1);
    expect(calls('getTokenAccountsByOwner')).toBe(2);
    expect(chain.state.sends).toHaveLength(kitCalls());
    expect(chain.state.sends.filter((s) => s.abortSignal !== signal)).toEqual([]);
  });

  it('reports the controller stage once for a card with a program-derived authority, never for a key', async () => {
    const onStage = vi.fn();
    putUpgradeable(synthetic(0x44), synthetic(0x88), VAULT_0);
    await scanSolana(synthetic(0x44), { onStage });
    expect(onStage.mock.calls).toEqual([['controllers']]);
    onStage.mockClear();
    putUpgradeable(synthetic(0x44), synthetic(0x88), KEY);
    await scanSolana(synthetic(0x44), { onStage });
    putWallet(KEY, 1n);
    await scanSolana(KEY, { onStage });
    expect(onStage).not.toHaveBeenCalled();
  });

  it('asks only the configured RPC, and the result never carries its key', async () => {
    const { scanSolana: scanKeyed } = await load(KEYED_RPC);
    putUpgradeable(synthetic(0x44), synthetic(0x88), VAULT_0);
    putRecorded(V4_KAMINO);
    putHistory(VAULT_0, [squadsExecute(V4_KAMINO, VAULT_0)]);
    const report: SolanaReport = await scanKeyed(synthetic(0x44));
    expect(chain.state.lookupUrls.length).toBe(5);
    for (const url of chain.state.lookupUrls) expect(url).toBe(KEYED_RPC);
    const text = JSON.stringify(report, (_k, v) => (typeof v === 'bigint' ? String(v) : v));
    expect(text).not.toContain('SECRET');
    expect(text).not.toContain('api-key');
  });
});

describe('controller lookup: the history of the ProgramData or the program itself (pass 2)', () => {
  const [program, programData, account] = [synthetic(0x44), synthetic(0x88), synthetic(0x99)];
  /** A last deploy inside the RPC's history, and one before it. */
  const IN_WINDOW = FIRST_BLOCK + 5_000;
  const BEFORE_WINDOW = FIRST_BLOCK - 1;
  /** The upgrade authority's latest transactions: `n` that name no controller. */
  const busyAuthority = (n: number) => putHistory(VAULT_0, Array.from({ length: n }, (_, i) => plainTx(VAULT_0, i)));
  /** `a`'s history: one transaction, the multisig's execute that passes the vault, as an upgrade does. */
  const upgradeIn = (a: string) => {
    chain.state.signatures.set(a, [{ ...entry(100), signature: 'upgrade' }]);
    chain.state.transactions.set('upgrade', squadsExecute(V4_KAMINO, VAULT_0));
  };
  /** The addresses whose signature lists the lookup asks for, in order. */
  const signatureTargets = () => {
    const targets: string[] = [];
    chain.state.onLookup = (method, init) => {
      if (method === 'getSignaturesForAddress') targets.push((JSON.parse(String(init.body)) as { params: [string] }).params[0]);
      return undefined;
    };
    return targets;
  };
  const upgradeAuthority = (report: SolanaReport) =>
    report.kind === 'program' ? report.control : report.kind === 'account' ? report.ownerControl : rowOf(report, 'rowUpgradeAuthority')?.authority;

  /** Each result kind that passes a related account to the lookup: the scanned address, and the account whose history
   *  pass 2 reads. */
  const SITES: [string, (slot: number) => Address, Address][] = [
    ['an upgradeable program', (slot) => (putUpgradeable(program, programData, VAULT_0, slot), program), programData],
    ['a ProgramData account', (slot) => (putUpgradeable(program, programData, VAULT_0, slot), programData), programData],
    ['a loader-v4 program', (slot) => (putLoaderV4(program, VAULT_0, 1, slot), program), program],
    ['a program-owned account', (slot) => {
      putUpgradeable(program, programData, VAULT_0, slot);
      chain.state.accounts.set(account, { owner: program, data: Uint8Array.from(CODE) });
      return account;
    }, programData],
  ];
  for (const [name, setup, related] of SITES) {
    it(`${name}: after the authority's 40 latest transactions named no controller, finds the upgrade in the related history`, async () => {
      const scanned = setup(IN_WINDOW);
      putRecorded(V4_KAMINO);
      busyAuthority(40);
      upgradeIn(related);
      const targets = signatureTargets();
      const authority = upgradeAuthority(await scanSolana(scanned));
      expect(authority).toMatchObject({ address: VAULT_0, controller: { type: 'squads_v4', multisig: V4_KAMINO, role: 'vault', index: 0, found: { source: 'transaction', signature: 'upgrade' } } });
      expect(targets).toEqual([VAULT_0, related]);
      expect(lookups()).toBeLessThanOrEqual(12);
    });

    it(`${name}: not for a last deploy older than the RPC's history`, async () => {
      const scanned = setup(BEFORE_WINDOW);
      busyAuthority(40);
      upgradeIn(related);
      const targets = signatureTargets();
      expect(upgradeAuthority(await scanSolana(scanned))).toMatchObject({ address: VAULT_0, gap: { code: 'not_matched', examined: 4 } });
      expect(targets).toEqual([VAULT_0]);
    });
  }

  it('not after a list that was not full', async () => {
    putUpgradeable(program, programData, VAULT_0, IN_WINDOW);
    putRecorded(V4_KAMINO);
    busyAuthority(39);
    upgradeIn(programData);
    const targets = signatureTargets();
    expect(await scanSolana(program)).toMatchObject({ control: { address: VAULT_0, gap: { code: 'not_matched', examined: 4 } } });
    expect(targets).toEqual([VAULT_0]);
    expect(lookups('getSignaturesForAddress')).toBe(1);
  });
});

describe('malformed replies', () => {
  it('reads a signature list that is not an array as no history, and a transaction without a message as one read', async () => {
    putWallet(VAULT_0, 1n);
    chain.state.signatures.set(VAULT_0, 'not a list');
    expect(await scanSolana(VAULT_0)).toMatchObject({ gap: { code: 'no_history' } });

    putHistory(VAULT_0, [{ blockTime: FIRST_BLOCK_TIME, meta: null, transaction: {} }]);
    expect(await scanSolana(VAULT_0)).toMatchObject({ gap: { code: 'not_matched', examined: 1, oldestTime: FIRST_BLOCK_TIME * 1000 } });
  });

  it('reads a mint the RPC returned undecoded from its bytes', async () => {
    const mint = synthetic(0x22);
    chain.state.accounts.set(mint, { owner: TOKEN_PROGRAM, data: mintBytes({ mintAuthority: KEY, supply: 5_000_000, decimals: 6 }) });
    const report = await scanSolana(mint);
    expect(report).toMatchObject({ kind: 'controlled', title: 'mintTitle', value: { scope: 'supply', amount: 5, amountText: '5' } });
    expect(labels(report)).toEqual(['rowMintAuthority', 'rowFreezeAuthority']);
    expect(rowOf(report, 'rowMintAuthority')?.authority).toEqual({ address: KEY, kind: 'exposed' });
    expect(rowOf(report, 'rowFreezeAuthority')?.authority).toBeNull();
    expect(report.kind === 'controlled' && report.extensionsNotRead).toBeUndefined();
  });

  it('claims nothing about the extensions of an undecoded Token-2022 mint', async () => {
    const mint = synthetic(0x22);
    chain.state.accounts.set(mint, { owner: TOKEN_2022, data: mintBytes({ size: 300, accountType: 1 }) });
    const report = await scanSolana(mint);
    expect(report).toMatchObject({ kind: 'controlled', title: 'mintTitle', extensionsNotRead: true });
    expect(rowOf(report, 'rowExtensions')).toEqual({ label: 'rowExtensions', authority: undefined, critical: true });
    expect(report.kind === 'controlled' && report.value).toBeUndefined();
    expect(report.kind === 'controlled' && rowsAxes(report.rows).control).toBe('not_identified');
    expect(jupiterCalls()).toBe(0);

    // A lone key still decides.
    chain.state.accounts.set(mint, { owner: TOKEN_2022, data: mintBytes({ mintAuthority: KEY, size: 300, accountType: 1 }) });
    const keyed = await scanSolana(mint);
    expect(keyed.kind === 'controlled' && rowsAxes(keyed.rows).control).toBe('single_key');
  });

  it('reads an undecoded SPL Token multisig and token account from their bytes', async () => {
    const account = synthetic(0x77);
    chain.state.accounts.set(account, { owner: TOKEN_PROGRAM, data: splMultisigBytes({ m: 2, n: 3, signers: [KEY, OTHER_KEY, VAULT_0] }) });
    expect(await scanSolana(account)).toMatchObject({
      title: 'multisigTitle', rows: [{ label: 'rowSigners', authority: { address: account, kind: 'exposed', multisig: { m: 2, signers: [{ address: KEY }, { address: OTHER_KEY }, { address: VAULT_0, kind: 'pda' }] } } }],
    });

    const mint = synthetic(0x22);
    chain.state.accounts.set(account, { owner: TOKEN_PROGRAM, data: tokenAccountBytes({ mint, owner: KEY, amount: 7, delegate: OTHER_KEY, delegatedAmount: 3, state: 2 }) });
    const report = await scanSolana(account);
    expect(report).toMatchObject({ kind: 'controlled', title: 'tokenAccountTitle', subject: 'holding', scanTarget: KEY, mintTarget: mint, frozen: true });
    expect(labels(report)).toEqual(['rowOwner', 'rowDelegate']);
    expect(report.kind === 'controlled' && report.value).toBeUndefined();
    expect(jupiterCalls()).toBe(0);
  });

  it('reads a missing or non-base58 authority as not read, and suggests only a retry when it is the only one', async () => {
    const account = synthetic(0x77);
    for (const authority of [undefined, 'not-base58']) {
      chain.state.accounts.set(account, {
        owner: SYSTEM_PROGRAM, space: 80n, data: new Uint8Array(80), lamports: 5_000_000_000n,
        parsed: { program: 'nonce', type: 'initialized', info: { authority, blockhash: SYSTEM_PROGRAM } },
      });
      const report = await scanSolana(account);
      expect(rowOf(report, 'rowNonceAuthority')?.authority, String(authority)).toBeUndefined();
      expect(actionPlan(report).lines, String(authority)).toEqual(['retry']);
    }
    expect(lookups()).toBe(0);
  });
});

describe('controller lookup: the header', () => {
  it('heads a program whose upgrade authority is a time-locked Squads v4 vault "Time-locked 5-of-10 multisig"', async () => {
    putUpgradeable(KLEND, synthetic(0x88), VAULT_0);
    putRecorded(V4_KAMINO);
    putHistory(VAULT_0, [squadsExecute(V4_KAMINO, VAULT_0)]);
    const report = await scanSolana(KLEND);
    const v = verdictOf(report);
    expect([v.tone, v.control, v.counts, v.quantum, v.keys]).toEqual(['warn', 'time_locked', { m: 5, n: 10 }, 'members', 5]);
    expect(v.timeLock).toEqual({ kind: 'waits', seconds: 86_400 });
    expect(v.evidence).toEqual({ level: 'verified', controller: 'verified' });
    expect(coverageNotes(report)).toEqual(['history', 'notChecked', 'spendingLimits', 'controllerProgram', 'custody', 'codeCheckBound']);
  });

  it('heads a program-owned account by the Squads v4 multisig behind its owner program\'s upgrade authority', async () => {
    const account = synthetic(0x99);
    putUpgradeable(KLEND, synthetic(0x88), VAULT_0);
    chain.state.accounts.set(account, { owner: KLEND, data: Uint8Array.from(CODE) });
    putRecorded(V4_KAMINO);
    putHistory(VAULT_0, [squadsExecute(V4_KAMINO, VAULT_0)]);
    const report = await scanSolana(account);
    expect(report).toMatchObject({ kind: 'account', ownerControl: { address: VAULT_0, controller: { type: 'squads_v4', multisig: V4_KAMINO, role: 'vault', index: 0 } } });
    const v = verdictOf(report);
    expect([v.tone, v.control, v.quantum, v.keys, v.today]).toEqual(['info', 'program', 'owner_members', 5, 'todayMultisig']);
    expect(v.timeLock).toEqual({ kind: 'waits', seconds: 86_400 });
    expect(actionPlan(report).priority).toBe('plan');
  });

  it('keeps a stake pool\'s withdraw authority program-controlled, and says history was read', async () => {
    putMint(POOL_MINT, { mintAuthority: WITHDRAW, supply: '1000000000', decimals: 9 });
    putRecorded(POOL);
    putHistory(WITHDRAW, [parsedTx({ instructions: [ixAccounts(STAKE_POOL_PROGRAM, [POOL, WITHDRAW, key(71), key(72), key(73), key(74), key(75)])], blockTime: FIRST_BLOCK_TIME + 100 })]);
    const report = await scanSolana(POOL_MINT);
    expect(verdictOf(report)).toMatchObject({ tone: 'warn', control: 'program', quantum: 'pda', basisRow: 0, decidingRow: null });
    expect(coverageNotes(report)).toContain('history');
  });

  it('heads a mint behind a governance account "DAO-controlled"', async () => {
    const mint = synthetic(0x22);
    chain.state.accounts.set(GOVERNANCE, { owner: SPL_GOVERNANCE, data: governanceBytes({ realm: key(31), governed: mint }) });
    putMint(mint, { mintAuthority: GOVERNANCE });
    const report = await scanSolana(mint);
    expect(verdictOf(report)).toMatchObject({ tone: 'warn', control: 'dao', quantum: 'dao', timeLock: { kind: 'not_read' } });
    expect(coverageNotes(report)).toContain('daoRules');
  });

  it('heads a program-derived wallet with its vault\'s multisig: "Time-locked 6-of-10 multisig"', async () => {
    putWallet(JUPITER_VAULT_0, 5_000_000_000n);
    putRecorded(V4_JUPITER);
    putHistory(JUPITER_VAULT_0, [
      parsedTx({
        instructions: [ixAccounts(SQUADS_V4, [V4_JUPITER, key(81)]), ixParsed('system', SYSTEM_PROGRAM, 'transfer', { source: key(82), destination: JUPITER_VAULT_0, lamports: 1 })],
        blockTime: FIRST_BLOCK_TIME + 100,
      }),
    ]);
    const v = verdictOf(await scanSolana(JUPITER_VAULT_0));
    expect([v.control, v.counts, v.timeLock]).toEqual(['time_locked', { m: 6, n: 10 }, { kind: 'waits', seconds: 43_200 }]);
  });
});

describe('scanned controllers', () => {
  const counts = () => ({ kit: kitCalls(), lookup: lookups() });
  const signs = (report: SolanaReport) => (report.kind === 'controlled' ? (report.signsAs ?? []) : []);

  it('a Squads v4 multisig: its members, its first four vaults with their SOL, and its program\'s upgrade authority, in 3 calls', async () => {
    putRecorded(V4_KAMINO);
    putUpgradeable(address(SQUADS_V4), synthetic(0x88), OTHER_KEY);
    putWallet(VAULT_0, 2_000_000_000n);
    const report = await scanSolana(V4_KAMINO);
    expect(counts()).toEqual({ kit: 3, lookup: 0 });
    expect(report).toMatchObject({
      kind: 'controlled', title: 'squadsV4Title', body: 'squadsV4Body', subject: 'authority', owner: SQUADS_V4, ownerControl: { address: OTHER_KEY, kind: 'exposed' },
      rows: [{ label: 'rowMembers', critical: true, authority: { address: V4_KAMINO, controller: { type: 'squads_v4', role: 'multisig', index: null, threshold: 5, timeLockSeconds: 86_400, found: { source: 'account' } } } }],
    });
    expect(signs(report).map((s) => [s.role, s.index])).toEqual([['vault', 0], ['vault', 1], ['vault', 2], ['vault', 3]]);
    expect(signs(report)[0]).toEqual({ role: 'vault', index: 0, address: VAULT_0, sol: 2 });
    expect(signs(report)[1].sol).toBe(0);
    expect(verdictOf(report)).toMatchObject({ tone: 'warn', control: 'time_locked', counts: { m: 5, n: 10 } });
  });

  it('a Squads v4 multisig whose config authority no key can sign for keeps its time lock and shows that authority', async () => {
    putRecorded(V4_KAMINO);
    const recorded = chain.state.accounts.get(V4_KAMINO)!;
    // A small-order key other than all zeros, which Squads v4 reads as no config authority.
    const smallOrder = getAddressDecoder().decode(Uint8Array.of(1, ...new Array<number>(31).fill(0)));
    const data = recorded.data!.slice();
    data.set(getAddressEncoder().encode(smallOrder), 40);
    chain.state.accounts.set(V4_KAMINO, { ...recorded, data });
    const report = await scanSolana(V4_KAMINO);
    expect(rowOf(report, 'rowMembers')?.authority?.controller).toMatchObject({ type: 'squads_v4', timeLockSeconds: 86_400, configAuthority: { address: smallOrder, kind: 'burned' } });
    expect(verdictOf(report)).toMatchObject({ control: 'time_locked', counts: { m: 5, n: 10 }, timeLock: { kind: 'waits', seconds: 86_400 } });
    expect(actionPlan(report).lines).not.toContain('configAuthority');
  });

  it('a Squads v3 multisig signs as itself and its authorities', async () => {
    putRecorded(V3);
    const report = await scanSolana(V3);
    expect(counts()).toEqual({ kit: 3, lookup: 0 });
    expect(report).toMatchObject({ title: 'squadsV3Title', rows: [{ label: 'rowMembers', authority: { controller: { type: 'squads_v3', role: 'multisig', index: null } } }], ownerControl: undefined });
    expect(signs(report).slice(0, 2).map((s) => [s.role, s.index, s.address])).toEqual([['self', 0, V3], ['authority', 1, V3_AUTHORITY_1]]);
    expect(verdictOf(report)).toMatchObject({ control: 'multisig', counts: { m: 4, n: 6 }, quantum: 'members', keys: 4 });
  });

  it('a Coral multisig, whose own address is on the curve, is never read as a lone key', async () => {
    const CORAL = address('magrsHFQxkkioAy45VWnZnFBBdKVdy2ZiRoRGYT9Wed');
    putRecorded(CORAL);
    const report = await scanSolana(CORAL);
    expect(counts()).toEqual({ kit: 3, lookup: 0 });
    expect(rowOf(report, 'rowMembers')?.authority).toMatchObject({ address: CORAL, kind: 'exposed', controller: { type: 'coral', role: 'multisig', threshold: 6 } });
    expect(signs(report)).toEqual([{ role: 'signer', index: null, address: CORAL_SIGNER, sol: 0 }]);
    expect(verdictOf(report)).toMatchObject({ tone: 'warn', control: 'multisig', counts: { m: 6, n: 13 }, quantum: 'members', keys: 6, today: 'todayMultisig' });
    expect(actionPlan(report).lines).toEqual(['timeLockV4', 'migrationOrder']);
  });

  it('a stake pool signs as its withdraw authority, which is its pool token\'s mint authority', async () => {
    putRecorded(POOL);
    putRecorded(POOL_MINT);
    const report = await scanSolana(POOL);
    expect(counts()).toEqual({ kit: 3, lookup: 0 });
    expect(labels(report)).toEqual(['rowWithdrawAuthority', 'rowManager', 'rowStaker']);
    expect(rowOf(report, 'rowWithdrawAuthority')).toMatchObject({
      critical: true, authority: { address: WITHDRAW, kind: 'pda', controller: { type: 'stake_pool', pool: POOL, poolMint: POOL_MINT, mintAuthorityMatches: true, poolMintMatches: null } },
    });
    // The manager and staker are program-derived addresses, which the card shows without looking them up, and says so.
    expect(rowOf(report, 'rowManager')).toMatchObject({ critical: false, authority: { kind: 'pda', gap: { code: 'on_card' } } });
    expect(rowOf(report, 'rowStaker')).toMatchObject({ critical: false, authority: { kind: 'pda', gap: { code: 'on_card' } } });
    expect(signs(report).map((s) => [s.role, s.address])).toEqual([['withdraw_authority', WITHDRAW]]);
    expect(verdictOf(report)).toMatchObject({ control: 'program', quantum: 'pda' });
  });

  it('a governance account signs as itself and its SOL treasury', async () => {
    chain.state.accounts.set(GOVERNANCE, { owner: SPL_GOVERNANCE, data: governanceBytes({ realm: key(31) }) });
    putUpgradeable(address(SPL_GOVERNANCE), synthetic(0x88), VAULT_0);
    const report = await scanSolana(GOVERNANCE);
    expect(counts()).toEqual({ kit: 3, lookup: 0 });
    expect(report).toMatchObject({ title: 'governanceTitle', rows: [{ label: 'rowGovernance', authority: { controller: { type: 'governance', role: 'governance', listed: true } } }] });
    expect(signs(report).map((s) => s.role)).toEqual(['governance', 'treasury']);
    expect(signs(report)[0].address).toBe(GOVERNANCE);
    // The program's upgrade authority is shown, not looked up, and says so.
    expect(report).toMatchObject({ ownerControl: { address: VAULT_0, kind: 'pda', gap: { code: 'on_card' } } });
    expect(verdictOf(report)).toMatchObject({ control: 'dao' });
  });

  it('reads any other account of those programs, or one that does not decode, as a program-owned account in 3 calls', async () => {
    const account = synthetic(0x99);
    putUpgradeable(address(SQUADS_V4), synthetic(0x88), KEY);
    chain.state.accounts.set(account, { owner: SQUADS_V4, data: Uint8Array.from(CODE) });
    expect(await scanSolana(account)).toMatchObject({ kind: 'account', owner: SQUADS_V4, ownerControl: { address: KEY } });
    expect(counts()).toEqual({ kit: 3, lookup: 0 });

    chain.state.calls = {};
    // A Squads v4 multisig's first 48 bytes, and nothing after them.
    const head = Uint8Array.from(atob(RECORDED[V4_KAMINO].data), (c) => c.charCodeAt(0)).slice(0, 48);
    chain.state.accounts.set(account, { owner: SQUADS_V4, data: head });
    expect(await scanSolana(account)).toMatchObject({ kind: 'account', owner: SQUADS_V4, ownerControl: { address: KEY } });
    expect(counts()).toEqual({ kit: 3, lookup: 0 });
  });
});
