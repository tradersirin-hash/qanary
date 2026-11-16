import { address, getAddressDecoder, getAddressEncoder, isOffCurveAddress, type Address } from '@solana/kit';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { rowsAxes } from '../components/verdict';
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
  const rpc = {
    getAccountInfo: (a: string, config?: Encoding) => ({
      send: async () => reply('getAccountInfo', encoded(state.accounts.get(a), config), state.accounts.get(a)?.slot),
    }),
    getMultipleAccounts: (addresses: string[], config?: Encoding) => ({
      send: async () => reply('getMultipleAccounts', addresses.map((a) => encoded(state.accounts.get(a), config))),
    }),
    getTokenAccountsByOwner: () => ({ send: async () => reply('getTokenAccountsByOwner', []) }),
    getTokenSupply: () => ({
      send: async () => {
        const res = reply('getTokenSupply', { amount: '0', decimals: 0, uiAmount: null, uiAmountString: state.supply });
        if (state.supply instanceof Error) throw state.supply;
        return res;
      },
    }),
  };
  return { state, rpc };
});

const jup = vi.hoisted(() => ({
  fetchHoldings: vi.fn(),
  fetchUsdPrices: vi.fn(),
  fetchSymbols: vi.fn(),
}));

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
const u64 = (n: number) => [n, 0, 0, 0, 0, 0, 0, 0];
const CODE = new Array<number>(100).fill(0xaa);

/** An upgradeable program and its ProgramData account (u32 tag 3, u64 slot, Option<Pubkey>, then the code). */
function putUpgradeable(program: Address, programData: Address, authority: Address | null) {
  chain.state.accounts.set(program, { owner: LOADER_UPGRADEABLE, executable: true, data: Uint8Array.from([2, 0, 0, 0, ...pubkey(programData)]) });
  const option = authority ? [1, ...pubkey(authority)] : [0];
  chain.state.accounts.set(programData, { owner: LOADER_UPGRADEABLE, data: Uint8Array.from([3, 0, 0, 0, ...u64(9), ...option, ...CODE]) });
}

/** A loader v4 program: u64 slot, authority, u64 status (1 deployed, 2 finalized), then the code. */
const putLoaderV4 = (program: Address, authority: Address, status: number) =>
  chain.state.accounts.set(program, { owner: LOADER_V4, executable: true, data: Uint8Array.from([...u64(9), ...pubkey(authority), ...u64(status), ...CODE]) });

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
  jup.fetchHoldings.mockReset().mockResolvedValue(null);
  jup.fetchUsdPrices.mockReset().mockResolvedValue({ prices: {}, partial: false, failed: false });
  jup.fetchSymbols.mockReset().mockResolvedValue({ symbols: {}, failed: false });
  vi.useFakeTimers({ toFake: ['Date'] });
  vi.setSystemTime(NOW);
});

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllEnvs();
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
    expect(calls('getAccountInfo')).toBe(2);
  });

  it('calls an upgradeable program without its ProgramData account closed', async () => {
    putUpgradeable(program, programData, KEY);
    chain.state.accounts.delete(programData);
    expect(await scanSolana(program)).toMatchObject({ kind: 'program', control: 'closed' });
  });

  it('reads a loader v4 program and a builtin in 1 call', async () => {
    putLoaderV4(program, KEY, 1);
    expect(await scanSolana(program)).toMatchObject({ kind: 'program', control: { address: KEY } });
    expect(calls('getAccountInfo')).toBe(1);

    chain.state.calls = {};
    putLoaderV4(program, KEY, 2);
    expect(await scanSolana(program)).toMatchObject({ kind: 'program', control: null });
    expect(calls('getAccountInfo')).toBe(1);

    chain.state.calls = {};
    chain.state.accounts.set(program, { owner: NATIVE_LOADER, executable: true, data: new TextEncoder().encode('solana_config_program') });
    expect(await scanSolana(program)).toMatchObject({ kind: 'program', control: 'builtin' });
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
