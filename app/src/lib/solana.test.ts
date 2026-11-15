import { address, getAddressDecoder, isOffCurveAddress, type Address } from '@solana/kit';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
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
const SYSTEM_PROGRAM = '11111111111111111111111111111111';
const TOKEN_PROGRAM = 'TokenkegQfeZyiNwAJbNbGKPFXCWuBvf9Ss623VQ5DA';
const WSOL_MINT = 'So11111111111111111111111111111111111111112';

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

  it('says Jupiter supplied the holdings when its holdings lookup answered', async () => {
    putWallet(wallet, 2_000_000_000n);
    jup.fetchHoldings.mockResolvedValue({ lamports: 2_000_000_000n, tokens: [{ mint: synthetic(0x22), amount: 5n, uiAmount: 5 }] });
    const report = await scanSolana(wallet);
    expect(report.kind).toBe('wallet');
    expect(report.read.jupiter).toBe('holdings');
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
