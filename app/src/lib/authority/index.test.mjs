// The engine's resolve() against an injected fake RPC that serves the recorded self-test accounts as base64 and
// synthetic histories (no real transaction is recorded). The global fetch throws, so nothing reaches the network.
import { readFileSync } from 'node:fs';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import * as engine from './index.mjs';
import { createAuthorityEngine, SCAN_LIMITS } from './index.mjs';
import { CORAL_MULTISIG, SPL_GOVERNANCE, SQUADS_V3, SQUADS_V4, SYSTEM_PROGRAM, TOKEN_PROGRAM } from './constants.mjs';
import { base64ToBytes, bytesToBase64 } from './bytes.mjs';
import { addressBytes, findProgramAddress } from './keys.mjs';
import { nativeTreasuryPda } from './governance.mjs';
import { v4VaultPda } from './squads.mjs';
import { governanceBytes, ixAccounts, ixParsed, key, parsedTx, prng, randomBytes, squadsV4Bytes, stakePoolBytes } from './fixtures/vectors.mjs';

const fixture = JSON.parse(readFileSync(new URL('./fixtures/selftest-accounts.json', import.meta.url), 'utf8'));
const recorded = (address) => {
  const a = fixture.accounts[address];
  return { owner: a.owner, bytes: base64ToBytes(a.data), space: a.space };
};

const RPC = 'https://rpc.example/v1?api-key=SECRET';
const V4_KAMINO = '6hhBGCtmg7tPWUSgp3LG6X2rsmYWAc4tNsA6G4CnfQbM';
const V4_JUPITER = '5rD6j4PWHJLdCuiR8Nc5eyRcuRNS5ZyCBXqTmWV36xHg';
const V3 = 'BnD53519LK7QM4ERBGvLedZDe1VoTPgtiBkGPWAACiMZ';
const CORAL = 'magrsHFQxkkioAy45VWnZnFBBdKVdy2ZiRoRGYT9Wed';
const POOL = 'Jito4APyf642JPZPx3hGc6WWJ8zPKtRbRs4P815Awbb';
const POOL_PROGRAM = 'SPoo1Ku8WFXoNDMHPsrGSTSG1Y47rzgn41SLUNakuHy';
const FORK = 'GoVERLMGbGF8kwAwhyNgF1BQ2uyQPawHCWbnFRmLZCf';
const GOVERNANCE = '6rFUnQik5dhUsxJaxN2dKGJRD3cX8kQM3cyLD1kbaoCF';
const VAULT_0 = 'GzFgdRJXmawPhGeBsyRCDLx4jAKPsvbUqoqitzppkzkW';
const JUPITER_VAULT_0 = 'A4CcB3kdi3w4fJgAim4sdN8DvadZnN4R4PPbECQqz6j7';
const V3_AUTHORITY_1 = 'AeLmXCbPaQHGWRLr2saFsEVfmMNuKnxRAbWCT9P5twgz';
const CORAL_SIGNER = '551FBXSXdhcRDDkdcb3ThDRg84Mwe5Zs6YjJ1EEoyzBp';
const WITHDRAW = '6iQKfEyhr3bZMotVkW6beNZz5CPAkiwvgV2CTje9pVSS';
const TREASURY = 'HF7gCq7BMB6cFfhharTGGm31sqDdpmvLTgF4WEoW8y9n';

const FIRST_BLOCK = 469_336_118;
const FIRST_BLOCK_TIME = 1_794_661_086;
const SLOT = 469_400_000;
const SYSTEM_ACCOUNT = Object.freeze({ owner: SYSTEM_PROGRAM, bytes: new Uint8Array(0), space: 0 });
const MARKER = 'Program log: GOVERNANCE-INSTRUCTION: ExecuteTransaction';
const FAST = { retryMs: [0] };

const sig = (n) => `sig${n}`;
/** A signature-list entry, newest first by slot. */
const entry = (n, { err = null, blockTime = FIRST_BLOCK_TIME + 10_000 - n } = {}) => ({ signature: sig(n), slot: SLOT - n, err, memo: null, blockTime, confirmationStatus: 'confirmed' });
/** A transaction that names the target in a System transfer only: no controller candidate. */
const plain = (target, n = 0) => parsedTx({ instructions: [ixParsed('system', SYSTEM_PROGRAM, 'transfer', { source: key(200), destination: target, lamports: 1 })], blockTime: FIRST_BLOCK_TIME + 10_000 - n });
/** A Squads v4 vault transaction execute that passes `vault` to the program. */
const squadsExecute = (multisig, vault, n = 0) => parsedTx({ instructions: [ixAccounts(SQUADS_V4, [multisig, key(61), key(62), key(63), vault])], blockTime: FIRST_BLOCK_TIME + 10_000 - n });

const json = (body, status = 200) => new Response(JSON.stringify({ jsonrpc: '2.0', id: 1, ...body }), { status });
/** A reply that never comes: it rejects once the request's signal aborts. */
const hang = (init) => new Promise((resolve, reject) => {
  if (init.signal.aborted) reject(init.signal.reason);
  init.signal.addEventListener('abort', () => reject(init.signal.reason));
});

/**
 * A fake RPC. `accounts` (address → { owner, bytes, space }) are served as base64 with dataSlice honoured;
 * `signatures` (address → entries), `transactions` (signature → result); `fail` (method → { status } | { code } |
 * { throws } | a function of the request giving one of those or nothing); `on(request)` may answer instead.
 */
function chainOf({ accounts = {}, signatures = {}, transactions = {}, firstAvailable = FIRST_BLOCK, blockTimes = { [FIRST_BLOCK]: FIRST_BLOCK_TIME }, fail = {}, on } = {}) {
  const requests = [];
  const fetch = async (url, init) => {
    const { method, params } = JSON.parse(init.body);
    const request = { url, method, params, init };
    requests.push(request);
    if (on) {
      const answer = on(request);
      if (answer) return answer;
    }
    const failure = typeof fail[method] === 'function' ? fail[method](request) : fail[method];
    if (failure?.status) return new Response('{}', { status: failure.status });
    if (failure?.code) return json({ error: { code: failure.code, message: 'refused' } });
    if (failure?.throws) throw new TypeError('network down');
    switch (method) {
      case 'getMultipleAccounts': {
        const [addresses, config] = params;
        const value = addresses.map((a) => {
          const account = accounts[a];
          if (!account) return null;
          const { offset = 0, length = account.bytes.length } = config.dataSlice ?? {};
          return { owner: account.owner, lamports: 1_000_000, executable: false, rentEpoch: 0, space: account.space ?? account.bytes.length, data: [bytesToBase64(account.bytes.slice(offset, offset + length)), 'base64'] };
        });
        return json({ result: { context: { slot: SLOT + requests.length }, value } });
      }
      case 'getSignaturesForAddress':
        return json({ result: signatures[params[0]] ?? [] });
      case 'getTransaction':
        return json({ result: transactions[params[0]] ?? null });
      case 'getFirstAvailableBlock':
        return json({ result: firstAvailable });
      case 'getBlockTime':
        return json({ result: blockTimes[params[0]] ?? null });
      default:
        throw new Error(`unexpected method ${method}`);
    }
  };
  const count = (method) => requests.filter((r) => r.method === method).length;
  const counts = () => Object.fromEntries([...new Set(requests.map((r) => r.method))].map((m) => [m, count(m)]));
  return { fetch, requests, count, counts };
}

const engineOn = (chain, limits = {}) => createAuthorityEngine({ endpoints: [RPC], fetch: chain.fetch, limits: { ...FAST, ...limits } });
const resolveOne = async (chain, request, limits) => {
  const result = await engineOn(chain, limits).resolve([request]);
  return { result, node: result.nodes.get(request.address) };
};

beforeEach(() => {
  vi.stubGlobal('fetch', () => {
    throw new Error('network access in a test');
  });
});
afterEach(() => vi.unstubAllGlobals());

describe('Phase A: the address\'s own account', () => {
  it('a known Squads v3 multisig account is not identified as its own controller and gets no history pass', async () => {
    // Squads v3 signs as the multisig itself (authority 0) only to run the multisig's own instructions.
    const chain = chainOf();
    const { node, result } = await resolveOne(chain, { address: V3, known: recorded(V3), history: true });
    expect(node).toEqual({ address: V3, status: 'not_identified', gap: { code: 'v3_multisig_account' } });
    expect(chain.requests).toHaveLength(0);
    expect(result).toMatchObject({ floor: null, slots: null, transactions: 0, stats: { calls: 0, byMethod: {}, derivations: 0, missing: 0 } });
  });

  it('a known governance account under a listed program signs for itself, with no request', async () => {
    const chain = chainOf();
    const { node } = await resolveOne(chain, { address: GOVERNANCE, known: { owner: SPL_GOVERNANCE, bytes: governanceBytes(), space: 236 }, history: true });
    expect(node).toMatchObject({ status: 'verified', found: { source: 'account' } });
    expect(node.controller).toMatchObject({ type: 'governance', program: SPL_GOVERNANCE, governance: GOVERNANCE, listed: true, role: 'governance', index: null });
    expect(chain.requests).toHaveLength(0);
  });

  it('a known Squads v4 multisig account is not identified as its own controller and gets no history pass', async () => {
    const chain = chainOf();
    const { node } = await resolveOne(chain, { address: V4_KAMINO, known: recorded(V4_KAMINO), history: true });
    expect(node).toEqual({ address: V4_KAMINO, status: 'not_identified', gap: { code: 'v4_multisig_account' } });
    expect(chain.requests).toHaveLength(0);
  });

  it('reads an account it was not given in one request, at the slice and commitment of the limits', async () => {
    const chain = chainOf({ accounts: { [V3]: recorded(V3) } });
    const result = await engineOn(chain).resolve([{ address: V3 }, { address: VAULT_0 }]);
    expect(result.nodes.get(V3)).toEqual({ address: V3, status: 'not_identified', gap: { code: 'v3_multisig_account' } });
    expect(result.nodes.get(VAULT_0)).toEqual({ address: VAULT_0, status: 'not_identified', gap: { code: 'not_tried' } });
    expect(chain.counts()).toEqual({ getMultipleAccounts: 1 });
    expect(chain.requests[0].params).toEqual([[V3, VAULT_0], { encoding: 'base64', commitment: 'confirmed', dataSlice: { offset: 0, length: 4096 } }]);
    expect(result.slots).toEqual({ min: SLOT + 1, max: SLOT + 1 });
  });

  it('a Squads v4 multisig read in the first wave ignores the signature list already asked for', async () => {
    const chain = chainOf({ accounts: { [V4_KAMINO]: recorded(V4_KAMINO) }, signatures: { [V4_KAMINO]: [entry(1)] }, transactions: { [sig(1)]: squadsExecute(V4_KAMINO, key(64)) } });
    const { node } = await resolveOne(chain, { address: V4_KAMINO, history: true });
    expect(node.gap).toEqual({ code: 'v4_multisig_account' });
    expect(chain.counts()).toEqual({ getMultipleAccounts: 1, getSignaturesForAddress: 1, getFirstAvailableBlock: 1 });
  });
});

describe('found through history', () => {
  it('a Squads v4 vault from a vault transaction, in four requests', async () => {
    const chain = chainOf({ accounts: { [V4_KAMINO]: recorded(V4_KAMINO) }, signatures: { [VAULT_0]: [entry(1)] }, transactions: { [sig(1)]: squadsExecute(V4_KAMINO, VAULT_0) } });
    const { node, result } = await resolveOne(chain, { address: VAULT_0, known: SYSTEM_ACCOUNT, history: true });
    expect(node).toMatchObject({ status: 'verified', found: { source: 'transaction', signature: sig(1) } });
    expect(node.controller).toMatchObject({ type: 'squads_v4', multisig: V4_KAMINO, threshold: 5, timeLockSeconds: 86_400, configAuthority: null, role: 'vault', index: 0 });
    expect(chain.counts()).toEqual({ getSignaturesForAddress: 1, getFirstAvailableBlock: 1, getTransaction: 1, getMultipleAccounts: 1 });
    // Vault 0 is the first derivation; the instruction's other accounts cost vaults 0..15 each (same-transaction search).
    expect(result.stats).toMatchObject({ calls: 4, byMethod: chain.counts(), derivations: 1 + 16 * 3, missing: 0 });
    expect(result.transactions).toBe(1);
    expect(result.slots).toEqual({ min: SLOT + 4, max: SLOT + 4 });
    expect(result.floor).toEqual({ slot: FIRST_BLOCK, time: null, full: false });
    const params = (method) => chain.requests.find((r) => r.method === method).params;
    expect(params('getSignaturesForAddress')).toEqual([VAULT_0, { limit: 40, commitment: 'confirmed' }]);
    expect(params('getFirstAvailableBlock')).toEqual([]);
    expect(params('getTransaction')).toEqual([sig(1), { encoding: 'jsonParsed', maxSupportedTransactionVersion: 2, commitment: 'confirmed' }]);
    expect(params('getMultipleAccounts')).toEqual([[V4_KAMINO], { encoding: 'base64', commitment: 'confirmed', dataSlice: { offset: 0, length: 4096 } }]);
    expect(new Set(chain.requests.map((r) => r.url))).toEqual(new Set([RPC]));
  });

  it('a stake pool\'s withdraw authority from a pool instruction shaped like the recorded legacy transaction', async () => {
    const tx = parsedTx({ instructions: [ixAccounts(POOL_PROGRAM, [POOL, WITHDRAW, key(50), key(51), key(52), key(53), TOKEN_PROGRAM])], version: 'legacy' });
    const chain = chainOf({ accounts: { [POOL]: recorded(POOL) }, signatures: { [WITHDRAW]: [entry(1)] }, transactions: { [sig(1)]: tx } });
    const { node } = await resolveOne(chain, { address: WITHDRAW, known: null, history: true });
    expect(node).toMatchObject({ status: 'verified', found: { source: 'transaction', signature: sig(1) } });
    expect(node.controller).toMatchObject({ type: 'stake_pool', program: POOL_PROGRAM, pool: POOL, poolMint: 'J1toso1uCk3RLmjorhTtrVwY9HJ7X8V9yYac6Y7kGCPn', withdrawBump: 253, role: 'withdraw_authority' });
    expect(chain.requests).toHaveLength(4);
  });

  it('a Coral signer from an execute instruction, confirmed by the stored nonce', async () => {
    const tx = parsedTx({ instructions: [ixAccounts(CORAL_MULTISIG, [CORAL, CORAL_SIGNER, key(60), key(61)])] });
    const chain = chainOf({ accounts: { [CORAL]: recorded(CORAL) }, signatures: { [CORAL_SIGNER]: [entry(1)] }, transactions: { [sig(1)]: tx } });
    const { node } = await resolveOne(chain, { address: CORAL_SIGNER, known: null, history: true });
    expect(node.controller).toMatchObject({ type: 'coral', multisig: CORAL, threshold: 6, nonce: 253, role: 'signer', index: null });
    expect(chain.requests).toHaveLength(4);
  });

  it('a governance fork\'s native treasury, found by its log line and confirmed by reading the governance', async () => {
    const tx = parsedTx({ instructions: [ixAccounts(FORK, [key(70), GOVERNANCE, key(71), TREASURY, key(72)])], logs: [`Program ${FORK} invoke [1]`, MARKER, `Program ${FORK} success`] });
    const chain = chainOf({ accounts: { [GOVERNANCE]: { owner: FORK, bytes: governanceBytes() } }, signatures: { [TREASURY]: [entry(1)] }, transactions: { [sig(1)]: tx } });
    const { node } = await resolveOne(chain, { address: TREASURY, known: SYSTEM_ACCOUNT, history: true });
    expect(node.controller).toMatchObject({ type: 'governance', program: FORK, governance: GOVERNANCE, listed: false, role: 'treasury', index: null });
    expect(chain.requests).toHaveLength(4);
  });

  it('a Squads v3 authority from a Squads v3 instruction', async () => {
    const tx = parsedTx({ instructions: [ixAccounts(SQUADS_V3, [V3, key(60), V3_AUTHORITY_1])] });
    const chain = chainOf({ accounts: { [V3]: recorded(V3) }, signatures: { [V3_AUTHORITY_1]: [entry(1)] }, transactions: { [sig(1)]: tx } });
    const { node } = await resolveOne(chain, { address: V3_AUTHORITY_1, known: SYSTEM_ACCOUNT, history: true });
    expect(node.controller).toMatchObject({ type: 'squads_v3', multisig: V3, role: 'authority', index: 1 });
  });

  it('a vault of a multisig created in the same transaction, which funds the vault', async () => {
    const create = ixAccounts(SQUADS_V4, [key(80), key(81), V4_JUPITER, key(82), key(83), SYSTEM_PROGRAM]);
    const fund = ixParsed('system', SYSTEM_PROGRAM, 'transfer', { source: key(83), destination: JUPITER_VAULT_0, lamports: 1 });
    const chain = chainOf({ accounts: { [V4_JUPITER]: recorded(V4_JUPITER) }, signatures: { [JUPITER_VAULT_0]: [entry(1)] }, transactions: { [sig(1)]: parsedTx({ instructions: [create, fund], version: 0 }) } });
    const { node, result } = await resolveOne(chain, { address: JUPITER_VAULT_0, known: SYSTEM_ACCOUNT, history: true });
    expect(node.controller).toMatchObject({ type: 'squads_v4', multisig: V4_JUPITER, threshold: 6, timeLockSeconds: 43_200, role: 'vault', index: 0 });
    // Only the multisig the vault derives from is read; each of the four other accounts costs vaults 0..15.
    expect(chain.count('getMultipleAccounts')).toBe(1);
    expect(chain.requests.find((r) => r.method === 'getMultipleAccounts').params[0]).toEqual([V4_JUPITER]);
    expect(result.stats.derivations).toBe(16 * 4 + 1);
  });

  it('a transaction that two addresses share is fetched once', async () => {
    const vault1 = await v4VaultPda(V4_KAMINO, 1);
    const tx = parsedTx({ instructions: [ixAccounts(SQUADS_V4, [V4_KAMINO, key(61), VAULT_0, vault1])] });
    const chain = chainOf({ accounts: { [V4_KAMINO]: recorded(V4_KAMINO) }, signatures: { [VAULT_0]: [entry(1)], [vault1]: [entry(1)] }, transactions: { [sig(1)]: tx } });
    const result = await engineOn(chain).resolve([{ address: VAULT_0, known: SYSTEM_ACCOUNT, history: true }, { address: vault1, known: SYSTEM_ACCOUNT, history: true }]);
    expect(result.nodes.get(VAULT_0).controller).toMatchObject({ role: 'vault', index: 0 });
    expect(result.nodes.get(vault1).controller).toMatchObject({ role: 'vault', index: 1 });
    expect(chain.counts()).toEqual({ getSignaturesForAddress: 2, getFirstAvailableBlock: 1, getTransaction: 1, getMultipleAccounts: 1 });
  });
});

describe('a native post-quantum key', () => {
  // Recorded on Edgenet: transactions that such keys signed, as getTransaction gives them.
  const { transactions: TYPED } = JSON.parse(readFileSync(new URL('./fixtures/typed-transactions.json', import.meta.url), 'utf8'));
  const [{ json_parsed: ONE }, { json_parsed: TWO, signers: PAIR }] = TYPED;
  const facts = { type: 'pq_key', scheme: 1, name: 'ML-DSA-44', role: 'key', index: null };

  it('is found in the transaction it signed, first or second signer, in three requests and no account read', async () => {
    for (const { signers, json_parsed: tx } of TYPED)
      for (const address of signers) {
        const chain = chainOf({ signatures: { [address]: [entry(1)] }, transactions: { [sig(1)]: tx } });
        const { node, result } = await resolveOne(chain, { address, known: SYSTEM_ACCOUNT, history: true });
        expect(node).toEqual({ address, status: 'verified', controller: facts, found: { source: 'transaction', signature: sig(1) } });
        expect(chain.counts()).toEqual({ getSignaturesForAddress: 1, getFirstAvailableBlock: 1, getTransaction: 1 });
        expect(result.stats.derivations).toBe(0);
      }
  });

  it('is looked for in older transactions when the latest only name the address', async () => {
    const [address] = PAIR;
    const chain = chainOf({ signatures: { [address]: [entry(1), entry(2)] }, transactions: { [sig(1)]: ONE, [sig(2)]: TWO } });
    expect(ONE.transaction.message.accountKeys.map((k) => k.pubkey)).toContain(address);
    expect((await resolveOne(chain, { address, known: SYSTEM_ACCOUNT, history: true })).node).toMatchObject({ status: 'verified', found: { signature: sig(2) } });
  });

  it('is not claimed for an address that such a transaction only names', async () => {
    const chain = chainOf({ signatures: { [VAULT_0]: [entry(1)] }, transactions: { [sig(1)]: { ...ONE, transaction: { ...ONE.transaction, message: { ...ONE.transaction.message, accountKeys: [...ONE.transaction.message.accountKeys, { pubkey: VAULT_0, signer: true, source: 'transaction', writable: false }] } } } } });
    const { node } = await resolveOne(chain, { address: VAULT_0, known: SYSTEM_ACCOUNT, history: true });
    expect(node).toMatchObject({ status: 'not_identified', gap: { code: 'not_matched', examined: 1 } });
  });

  it('is not looked for without the history', async () => {
    const chain = chainOf({ signatures: { [PAIR[0]]: [entry(1)] }, transactions: { [sig(1)]: TWO } });
    expect((await resolveOne(chain, { address: PAIR[0], known: SYSTEM_ACCOUNT })).node).toMatchObject({ status: 'not_identified', gap: { code: 'not_tried' } });
    expect(chain.requests).toHaveLength(0);
  });
});

describe('a candidate counts only when its account confirms it', () => {
  const vaultTx = { [sig(1)]: squadsExecute(V4_KAMINO, VAULT_0) };
  const lookup = (multisigAccount) => resolveOne(
    chainOf({ accounts: { [V4_KAMINO]: multisigAccount }, signatures: { [VAULT_0]: [entry(1)] }, transactions: vaultTx }),
    { address: VAULT_0, known: SYSTEM_ACCOUNT, history: true },
  );
  const notMatched = { code: 'not_matched', examined: 1, oldestTime: (FIRST_BLOCK_TIME + 10_000) * 1000 };

  it('not with another owner, bytes that do not decode, or a governance type that is not a governance', async () => {
    expect((await lookup({ ...recorded(V4_KAMINO), owner: SQUADS_V3 })).node.gap).toEqual(notMatched);
    const bytes = recorded(V4_KAMINO).bytes.slice();
    bytes[0] ^= 1;
    expect((await lookup({ owner: SQUADS_V4, bytes })).node.gap).toEqual(notMatched);
    expect((await lookup(null)).node.gap).toEqual(notMatched);

    const tx = parsedTx({ instructions: [ixAccounts(FORK, [GOVERNANCE, TREASURY])], logs: [`Program ${FORK} invoke [1]`, MARKER, `Program ${FORK} success`], blockTime: FIRST_BLOCK_TIME + 10_000 });
    const chain = chainOf({ accounts: { [GOVERNANCE]: { owner: FORK, bytes: governanceBytes({ type: 17 }) } }, signatures: { [TREASURY]: [entry(1)] }, transactions: { [sig(1)]: tx } });
    expect((await resolveOne(chain, { address: TREASURY, known: SYSTEM_ACCOUNT, history: true })).node.gap).toEqual(notMatched);
  });

  it('and a candidate from which the address does not derive costs no read', async () => {
    const chain = chainOf({ accounts: { [V4_JUPITER]: recorded(V4_JUPITER) }, signatures: { [VAULT_0]: [entry(1)] }, transactions: { [sig(1)]: squadsExecute(V4_JUPITER, VAULT_0) } });
    const { node, result } = await resolveOne(chain, { address: VAULT_0, known: SYSTEM_ACCOUNT, history: true });
    expect(node.gap).toEqual(notMatched);
    expect(chain.count('getMultipleAccounts')).toBe(0);
    // Vaults 0..255 of the instruction's multisig, and 0..15 of each other account (same-transaction search).
    expect(result.stats.derivations).toBe(256 + 16 * 3);
  });

  it('a multisig account cut by the slice is reported as cut', async () => {
    const members = Array.from({ length: 130 }, (_, i) => ({ key: key(i + 1), mask: 7 }));
    const big = squadsV4Bytes({ threshold: 2, members });
    expect(big.length).toBeGreaterThan(4096);
    const { node } = await lookup({ owner: SQUADS_V4, bytes: big });
    expect(node.gap).toEqual({ code: 'account_cut', read: 4096, space: big.length });
  });
});

describe('candidates: controller accounts the caller names', () => {
  const READ_OPTIONS = { encoding: 'base64', commitment: 'confirmed', dataSlice: { offset: 0, length: 4096 } };
  const KAMINO = { [V4_KAMINO]: recorded(V4_KAMINO) };
  const reads = (chain) => chain.requests.filter((r) => r.method === 'getMultipleAccounts').map((r) => r.params[0]);
  const multisigOf = (n) => ({ owner: SQUADS_V4, bytes: squadsV4Bytes({ threshold: 1, members: [{ key: key(n), mask: 7 }] }) });

  it('one that derives the address verifies it with no history request', async () => {
    // The history would name it too: nothing asks.
    const chain = chainOf({ accounts: KAMINO, signatures: { [VAULT_0]: [entry(1)] }, transactions: { [sig(1)]: squadsExecute(V4_KAMINO, VAULT_0) } });
    const { node, result } = await resolveOne(chain, { address: VAULT_0, known: SYSTEM_ACCOUNT, candidates: [V4_KAMINO], history: true });
    expect(node).toMatchObject({ status: 'verified', found: { source: 'known' } });
    expect(node.found).toEqual({ source: 'known' });
    expect(node.controller).toMatchObject({ type: 'squads_v4', multisig: V4_KAMINO, threshold: 5, timeLockSeconds: 86_400, configAuthority: null, role: 'vault', index: 0 });
    expect(chain.counts()).toEqual({ getMultipleAccounts: 1 });
    expect(chain.requests[0].params).toEqual([[V4_KAMINO], READ_OPTIONS]);
    expect(result).toMatchObject({ floor: null, transactions: 0, slots: { min: SLOT + 1, max: SLOT + 1 }, stats: { calls: 1, derivations: 1, missing: 0 } });
  });

  it('is read in the same request as the address, when its account was not given', async () => {
    const chain = chainOf({ accounts: { ...KAMINO, [VAULT_0]: SYSTEM_ACCOUNT } });
    const { node } = await resolveOne(chain, { address: VAULT_0, candidates: [V4_KAMINO], history: true });
    expect(node.found).toEqual({ source: 'known' });
    expect(chain.requests.map((r) => r.params[0])).toEqual([[VAULT_0, V4_KAMINO]]);
  });

  it('works for each kind of controller, under the rules of each', async () => {
    const treasury = await nativeTreasuryPda(SPL_GOVERNANCE, GOVERNANCE);
    const vault20 = await v4VaultPda(V4_KAMINO, 20);
    // A pool of another program with the stake pool layout, as one found in a transaction.
    const [withdraw, bump] = await findProgramAddress([addressBytes(key(45)), 'withdraw'], key(46));
    const pool = { owner: key(46), bytes: stakePoolBytes({ bump }) };
    const cases = [
      [vault20, V4_KAMINO, recorded(V4_KAMINO), { type: 'squads_v4', role: 'vault', index: 20 }],
      [V3_AUTHORITY_1, V3, recorded(V3), { type: 'squads_v3', role: 'authority', index: 1, threshold: 4 }],
      [CORAL_SIGNER, CORAL, recorded(CORAL), { type: 'coral', role: 'signer', index: null, threshold: 6 }],
      [treasury, GOVERNANCE, { owner: SPL_GOVERNANCE, bytes: governanceBytes() }, { type: 'governance', role: 'treasury', listed: true }],
      [WITHDRAW, POOL, recorded(POOL), { type: 'stake_pool', program: POOL_PROGRAM, role: 'withdraw_authority' }],
      [withdraw, key(45), pool, { type: 'stake_pool', program: key(46), pool: key(45), role: 'withdraw_authority' }],
    ];
    for (const [address, account, value, want] of cases) {
      const chain = chainOf({ accounts: { [account]: value } });
      const { node } = await resolveOne(chain, { address, known: SYSTEM_ACCOUNT, candidates: [account], history: true });
      expect(node, address).toMatchObject({ status: 'verified', controller: want, found: { source: 'known' } });
      expect(chain.counts()).toEqual({ getMultipleAccounts: 1 });
    }
  });

  describe('one that does not derive the address', () => {
    const cut = squadsV4Bytes({ threshold: 2, members: Array.from({ length: 130 }, (_, i) => ({ key: key(i + 1), mask: 7 })) });
    const broken = recorded(V4_KAMINO).bytes.slice();
    broken[0] ^= 1;
    const WRONG = [
      ['another multisig', V4_JUPITER, recorded(V4_JUPITER)],
      ['a multisig of another program', V3, recorded(V3)],
      ['a closed account', key(90), undefined],
      ['an account of the same address under another owner', key(90), { ...recorded(V4_KAMINO), owner: SYSTEM_PROGRAM }],
      ['bytes that do not decode', key(90), { owner: SQUADS_V4, bytes: broken }],
      ['an account longer than the bytes read', key(90), { owner: SQUADS_V4, bytes: cut }],
      ['a governance outside the listed programs', GOVERNANCE, { owner: FORK, bytes: governanceBytes() }],
    ];
    const HISTORY = [
      ['found in a transaction', { signatures: { [VAULT_0]: [entry(1)] }, transactions: { [sig(1)]: squadsExecute(V4_KAMINO, VAULT_0) } }],
      ['no history', {}],
      ['history that names no controller', { signatures: { [VAULT_0]: [entry(1), entry(2)] }, transactions: { [sig(1)]: plain(VAULT_0, 1), [sig(2)]: plain(VAULT_0, 2) } }],
      ['a refused history', { fail: { getSignaturesForAddress: { status: 403 } } }],
    ];
    for (const [wrong, address, account] of WRONG) {
      it(`is ignored (${wrong}): the history lookup gives the same answer with the same requests`, async () => {
        for (const [name, history] of HISTORY) {
          const accounts = { ...KAMINO, ...(account && { [address]: account }) };
          const request = { address: VAULT_0, known: SYSTEM_ACCOUNT, history: true };
          const before = chainOf({ accounts, ...history });
          const without = await resolveOne(before, request);
          const after = chainOf({ accounts, ...history });
          const withWrong = await resolveOne(after, { ...request, candidates: [address] });
          expect(withWrong.node, name).toEqual(without.node);
          expect(withWrong.result.floor, name).toEqual(without.result.floor);
          const asked = (chain) => chain.requests.map((r) => JSON.stringify([r.method, r.params]));
          expect(asked(after), name).toEqual([JSON.stringify(['getMultipleAccounts', [[address], READ_OPTIONS]]), ...asked(before)]);
        }
      });
    }

    it('is ignored when its read fails, and the address is not reported as unread', async () => {
      for (const failure of [{ status: 403 }, { code: -32602 }, { status: 500 }, { throws: true }]) {
        const chain = chainOf({
          accounts: KAMINO, signatures: { [VAULT_0]: [entry(1)] }, transactions: { [sig(1)]: squadsExecute(V4_KAMINO, VAULT_0) },
          fail: { getMultipleAccounts: (r) => (r.params[0].includes(key(90)) ? failure : null) },
        });
        const { node } = await resolveOne(chain, { address: VAULT_0, known: SYSTEM_ACCOUNT, candidates: [key(90)], history: true });
        expect(node).toMatchObject({ status: 'verified', found: { source: 'transaction', signature: sig(1) } });
        const empty = chainOf({ fail: { getMultipleAccounts: failure } });
        expect((await resolveOne(empty, { address: VAULT_0, known: SYSTEM_ACCOUNT, candidates: [key(90)], history: true })).node.gap).toEqual({ code: 'no_history' });
      }
      // Nor is an address of the same run whose account was given, when it is the candidate that could not be read.
      const both = chainOf({ fail: { getMultipleAccounts: { status: 403 } } });
      const { nodes } = await engineOn(both).resolve([{ address: VAULT_0, known: SYSTEM_ACCOUNT, candidates: [V3] }, { address: V3, known: { owner: SQUADS_V3, bytes: null, space: null } }]);
      expect([...nodes.values()].map((n) => n.gap)).toEqual([{ code: 'not_tried' }, { code: 'not_tried' }]);
    });

    it('does not hide one that does: they are tried in order', async () => {
      const chain = chainOf({ accounts: { ...KAMINO, [V4_JUPITER]: recorded(V4_JUPITER) } });
      const { node } = await resolveOne(chain, { address: VAULT_0, known: SYSTEM_ACCOUNT, candidates: [V4_JUPITER, key(90), V4_KAMINO], history: true });
      expect(node).toMatchObject({ status: 'verified', controller: { multisig: V4_KAMINO }, found: { source: 'known' } });
      expect(chain.counts()).toEqual({ getMultipleAccounts: 1 });
    });
  });

  it('never makes a multisig account sign for itself', async () => {
    for (const [address, code] of [[V3, 'v3_multisig_account'], [V4_KAMINO, 'v4_multisig_account']]) {
      const other = address === V3 ? V4_KAMINO : V3;
      // Given, or read here together with the candidate.
      const given = chainOf();
      expect((await resolveOne(given, { address, known: recorded(address), candidates: [address, other], history: true })).node).toEqual({ address, status: 'not_identified', gap: { code } });
      expect(given.requests).toHaveLength(0);
      const read = chainOf({ accounts: { [address]: recorded(address), [other]: recorded(other) } });
      expect((await resolveOne(read, { address, candidates: [address, other], history: true })).node).toEqual({ address, status: 'not_identified', gap: { code } });
      expect(read.counts()).toEqual({ getMultipleAccounts: 1 });
      // Named for an address whose own account the caller could not give as bytes: not even tried.
      const unknown = chainOf({ accounts: { [address]: recorded(address) } });
      expect((await resolveOne(unknown, { address, known: null, candidates: [address], history: true })).node.gap).toEqual({ code: 'no_history' });
      expect(reads(unknown)).toEqual([]);
    }
    // A multisig in front of another one's address is not its controller either.
    const chain = chainOf({ accounts: { [V3]: recorded(V3) } });
    expect((await resolveOne(chain, { address: VAULT_0, known: SYSTEM_ACCOUNT, candidates: [V3], history: true })).node.status).toBe('not_identified');
  });

  it('identifies an address that gets no history pass', async () => {
    const chain = chainOf({ accounts: KAMINO });
    expect((await resolveOne(chain, { address: VAULT_0, known: SYSTEM_ACCOUNT, candidates: [V4_KAMINO] })).node.found).toEqual({ source: 'known' });
    const wrong = chainOf();
    expect((await resolveOne(wrong, { address: VAULT_0, known: SYSTEM_ACCOUNT, candidates: [key(90)] })).node.gap).toEqual({ code: 'not_tried' });
    expect(wrong.counts()).toEqual({ getMultipleAccounts: 1 });
  });

  it('leaves the place in the history of an address it settled to the next one, and keeps it otherwise', async () => {
    const vault1 = await v4VaultPda(V4_KAMINO, 1);
    const requests = (candidates) => [
      { address: VAULT_0, known: SYSTEM_ACCOUNT, candidates, history: true },
      { address: JUPITER_VAULT_0, known: SYSTEM_ACCOUNT, history: true },
      { address: vault1, known: SYSTEM_ACCOUNT, history: true },
    ];
    const asked = (chain) => chain.requests.filter((r) => r.method === 'getSignaturesForAddress').map((r) => r.params[0]);
    const right = chainOf({ accounts: KAMINO });
    const settled = await engineOn(right).resolve(requests([V4_KAMINO]));
    expect(settled.nodes.get(VAULT_0).found).toEqual({ source: 'known' });
    expect(settled.nodes.get(vault1).gap).toEqual({ code: 'no_history' });
    expect(asked(right)).toEqual([JUPITER_VAULT_0, vault1]);
    expect(right.count('getFirstAvailableBlock')).toBe(1);

    const wrong = chainOf();
    const open = await engineOn(wrong).resolve(requests([key(90)]));
    expect(open.nodes.get(VAULT_0).gap).toEqual({ code: 'no_history' });
    expect(open.nodes.get(vault1).gap).toEqual({ code: 'skipped', limit: 2 });
    expect(asked(wrong)).toEqual([JUPITER_VAULT_0, VAULT_0]);
  });

  it('are tried as soon as they are read, whatever history another address still waits for', async () => {
    const requests = [
      { address: VAULT_0, known: SYSTEM_ACCOUNT, candidates: [V4_KAMINO], history: true },
      { address: JUPITER_VAULT_0, known: SYSTEM_ACCOUNT, history: true },
    ];
    for (const slow of ['getSignaturesForAddress', 'getFirstAvailableBlock']) {
      const chain = chainOf({ accounts: KAMINO, on: ({ method, init }) => (method === slow ? hang(init) : null) });
      const { nodes } = await engineOn(chain, { deadlineMs: 250 }).resolve(requests);
      expect(nodes.get(VAULT_0), slow).toMatchObject({ status: 'verified', found: { source: 'known' } });
      expect(nodes.get(JUPITER_VAULT_0).gap, slow).toEqual({ code: 'time', limitMs: 250 });
    }
  });

  it('are joined over the requests of one address, and anything but an address is dropped', async () => {
    const chain = chainOf({ accounts: KAMINO });
    const result = await engineOn(chain).resolve([
      { address: VAULT_0, known: SYSTEM_ACCOUNT, candidates: [null, 7, 'not an address', key(90), VAULT_0] },
      { address: VAULT_0, candidates: 'not a list' },
      { address: VAULT_0, candidates: [key(90), V4_KAMINO] },
    ]);
    expect(result.nodes.get(VAULT_0).found).toEqual({ source: 'known' });
    expect(reads(chain)).toEqual([[key(90), V4_KAMINO]]);
  });

  it('costs no read when the run holds its account already', async () => {
    const chain = chainOf();
    const result = await engineOn(chain).resolve([{ address: V4_KAMINO, known: recorded(V4_KAMINO) }, { address: VAULT_0, known: SYSTEM_ACCOUNT, candidates: [V4_KAMINO], history: true }]);
    expect(result.nodes.get(VAULT_0).found).toEqual({ source: 'known' });
    expect(chain.requests).toHaveLength(0);
  });

  it('keeps the limits: accounts per request, candidates per run, requests and derivations', async () => {
    const wrong = Array.from({ length: 30 }, (_, i) => key(100 + i));
    const accounts = { ...Object.fromEntries(wrong.map((a, i) => [a, multisigOf(i + 1)])), ...KAMINO };
    const history = { signatures: { [VAULT_0]: [entry(1)] }, transactions: { [sig(1)]: squadsExecute(V4_KAMINO, VAULT_0) } };

    const many = chainOf({ accounts, ...history });
    const { node, result } = await resolveOne(many, { address: VAULT_0, candidates: [...wrong, V4_KAMINO], history: true });
    // The address and 9 candidates in the first request, the tenth in another, none of the rest.
    expect(reads(many).map((list) => list.length)).toEqual([10, 1, 1]);
    expect(reads(many).flat().slice(0, 11)).toEqual([VAULT_0, ...wrong.slice(0, 10)]);
    // Two wrong Squads v4 multisigs cost 256 vaults each; no third one is tried, and history finds the controller.
    expect(node).toMatchObject({ status: 'verified', found: { source: 'transaction', signature: sig(1) } });
    expect(result.stats.derivations).toBe(2 * 256 + 1 + 16 * 3);
    expect(result.stats.derivations).toBeLessThanOrEqual(SCAN_LIMITS.maxDerivations);

    for (const maxCalls of [1, 2, 3, 4]) {
      const chain = chainOf({ accounts, ...history });
      const { node: n, result: r } = await resolveOne(chain, { address: VAULT_0, candidates: wrong.slice(0, 2), history: true }, { maxCalls });
      expect(chain.requests.length).toBeLessThanOrEqual(maxCalls);
      expect(r.stats.calls).toBe(chain.requests.length);
      expect(n.gap).toEqual({ code: 'calls', limit: maxCalls });
    }

    const capped = chainOf({ accounts, ...history });
    const { node: stopped, result: cap } = await resolveOne(capped, { address: VAULT_0, known: SYSTEM_ACCOUNT, candidates: wrong.slice(0, 1), history: true }, { maxDerivations: 10 });
    expect(cap.stats.derivations).toBe(10);
    expect(stopped.gap).toEqual({ code: 'derivations', limit: 10 });
  });

  it('the deadline while one is read: time, and no history request', async () => {
    const chain = chainOf({ on: ({ init }) => hang(init) });
    const result = await engineOn(chain, { deadlineMs: 30 }).resolve([{ address: VAULT_0, known: SYSTEM_ACCOUNT, candidates: [V4_KAMINO], history: true }]);
    expect(result.nodes.get(VAULT_0).gap).toEqual({ code: 'time', limitMs: 30 });
    expect(chain.counts()).toEqual({ getMultipleAccounts: 1 });
    expect(chain.requests.every((r) => r.init.signal.aborted)).toBe(true);
  });

  it('a caller\'s abort while one is read: resolve rejects with its reason and starts no request after it', async () => {
    const controller = new AbortController();
    const reason = new Error('a newer scan started');
    const chain = chainOf({
      on: ({ init }) => {
        controller.abort(reason);
        return hang(init);
      },
    });
    await expect(engineOn(chain).resolve([{ address: VAULT_0, known: SYSTEM_ACCOUNT, candidates: [V4_KAMINO], history: true }], { signal: controller.signal })).rejects.toBe(reason);
    await new Promise((resolve) => setTimeout(resolve, 20));
    expect(chain.counts()).toEqual({ getMultipleAccounts: 1 });
  });

  it('random ones only ever verify an address that derives from them', async () => {
    const next = prng(1216);
    const pick = (list) => list[next() % list.length];
    const pairs = { [VAULT_0]: V4_KAMINO, [JUPITER_VAULT_0]: V4_JUPITER, [V3_AUTHORITY_1]: V3, [CORAL_SIGNER]: CORAL, [WITHDRAW]: POOL };
    const stored = [...Object.values(pairs), key(40), key(41)];
    for (let run = 0; run < 150; run++) {
      const accounts = Object.fromEntries(Object.values(pairs).flatMap((a) => (next() % 4 ? [[a, recorded(a)]] : [])));
      for (const a of [key(40), key(41)]) accounts[a] = { owner: pick([SQUADS_V4, SQUADS_V3, CORAL_MULTISIG, SPL_GOVERNANCE, POOL_PROGRAM, key(30)]), bytes: randomBytes(next, next() % 300), space: 5000 };
      const chain = chainOf({ accounts, fail: { getMultipleAccounts: pick([null, null, null, { status: 403 }, { throws: true }]) } });
      const requests = Array.from({ length: 1 + (next() % 4) }, () => ({
        address: pick(Object.keys(pairs)), known: pick([undefined, null, SYSTEM_ACCOUNT]), history: next() % 2 === 0, candidates: Array.from({ length: next() % 4 }, () => pick(stored)),
      }));
      const { nodes, stats } = await engineOn(chain).resolve(requests);
      expect(stats.calls).toBeLessThanOrEqual(SCAN_LIMITS.maxCalls);
      expect(stats.derivations).toBeLessThanOrEqual(SCAN_LIMITS.maxDerivations);
      for (const [address, node] of nodes) {
        if (node.status !== 'verified') continue;
        const named = requests.filter((r) => r.address === address).flatMap((r) => r.candidates);
        const c = node.controller;
        expect(node.found).toEqual({ source: 'known' });
        expect(c.multisig ?? c.pool).toBe(pairs[address]);
        expect(named).toContain(pairs[address]);
      }
    }
  }, 60_000);
});

describe('gaps', () => {
  const pdaRequest = { address: VAULT_0, known: SYSTEM_ACCOUNT, history: true };

  it('an empty history: no_history, with the floor of the RPC\'s history as a slot and a time', async () => {
    const chain = chainOf();
    const { node, result } = await resolveOne(chain, pdaRequest);
    expect(node.gap).toEqual({ code: 'no_history' });
    expect(result.floor).toEqual({ slot: FIRST_BLOCK, time: FIRST_BLOCK_TIME * 1000, full: false });
    expect(chain.counts()).toEqual({ getSignaturesForAddress: 1, getFirstAvailableBlock: 1, getBlockTime: 1 });
    expect(chain.requests.find((r) => r.method === 'getBlockTime').params).toEqual([FIRST_BLOCK]);
  });

  it('a full history from slot 0 needs no block time; a floor that fails is left out, a time that fails is null', async () => {
    const full = chainOf({ firstAvailable: 0 });
    expect((await resolveOne(full, pdaRequest)).result.floor).toEqual({ slot: 0, time: null, full: true });
    expect(full.count('getBlockTime')).toBe(0);
    const noFloor = chainOf({ fail: { getFirstAvailableBlock: { status: 500 } } });
    const { node, result } = await resolveOne(noFloor, pdaRequest);
    expect(node.gap).toEqual({ code: 'no_history' });
    expect(result.floor).toBeNull();
    expect(noFloor.count('getBlockTime')).toBe(0);
    const noTime = chainOf({ fail: { getBlockTime: { code: -32009 } } });
    expect((await resolveOne(noTime, pdaRequest)).result.floor).toEqual({ slot: FIRST_BLOCK, time: null, full: false });
    const nullTime = chainOf({ blockTimes: {} });
    expect((await resolveOne(nullTime, pdaRequest)).result.floor).toEqual({ slot: FIRST_BLOCK, time: null, full: false });
  });

  it('transactions the RPC no longer serves: no_history, none counted', async () => {
    const chain = chainOf({ signatures: { [VAULT_0]: [entry(1), entry(2), entry(3)] } });
    const { node, result } = await resolveOne(chain, pdaRequest);
    expect(node.gap).toEqual({ code: 'no_history' });
    expect(result.transactions).toBe(0);
    expect(result.stats.missing).toBe(3);
    expect(chain.count('getBlockTime')).toBe(1);
  });

  it('transactions that name no controller: not_matched with how many were read and back to when', async () => {
    const list = Array.from({ length: 10 }, (_, i) => entry(i + 1));
    const transactions = Object.fromEntries(list.map((e, i) => [e.signature, plain(VAULT_0, i + 1)]));
    const chain = chainOf({ signatures: { [VAULT_0]: [entry(0, { err: { InstructionError: [0, 'Custom'] } }), ...list] }, transactions });
    const { node, result } = await resolveOne(chain, pdaRequest);
    expect(node.gap).toEqual({ code: 'not_matched', examined: 4, oldestTime: (FIRST_BLOCK_TIME + 10_000 - 4) * 1000 });
    expect(result.transactions).toBe(4);
    expect(chain.requests.filter((r) => r.method === 'getTransaction').map((r) => r.params[0])).toEqual([sig(1), sig(2), sig(3), sig(4)]);
  });

  it('a list holding failed transactions only: not_matched with none read', async () => {
    const chain = chainOf({ signatures: { [VAULT_0]: [entry(1, { err: { InstructionError: [0, 'Custom'] } })] } });
    expect((await resolveOne(chain, pdaRequest)).node.gap).toEqual({ code: 'not_matched', examined: 0, oldestTime: null });
    expect(chain.count('getTransaction')).toBe(0);
  });

  it('a refused or failing signature lookup: rpc_refused or rpc_error', async () => {
    for (const failure of [{ status: 403 }, { status: 401 }, { code: -32602 }, { code: -32601 }]) {
      const chain = chainOf({ fail: { getSignaturesForAddress: failure } });
      expect((await resolveOne(chain, pdaRequest)).node.gap).toEqual({ code: 'rpc_refused' });
      expect(chain.count('getSignaturesForAddress')).toBe(1);
    }
    const failing = chainOf({ fail: { getSignaturesForAddress: { status: 500 } } });
    expect((await resolveOne(failing, pdaRequest)).node.gap).toEqual({ code: 'rpc_error' });
    expect(failing.count('getSignaturesForAddress')).toBe(2);
    const down = chainOf({ fail: { getSignaturesForAddress: { throws: true } } });
    expect((await resolveOne(down, pdaRequest)).node.gap).toEqual({ code: 'rpc_error' });
  });

  it('an own account read that fails: rpc_refused or rpc_error, unless history finds the controller', async () => {
    const refused = chainOf({ fail: { getMultipleAccounts: { status: 403 } } });
    expect((await resolveOne(refused, { address: VAULT_0 })).node.gap).toEqual({ code: 'rpc_refused' });
    const failing = chainOf({ fail: { getMultipleAccounts: { status: 503 } } });
    expect((await resolveOne(failing, { address: VAULT_0, history: true })).node.gap).toEqual({ code: 'rpc_error' });
    const found = chainOf({
      fail: { getMultipleAccounts: (r) => (r.params[0].includes(VAULT_0) ? { status: 503 } : null) },
      accounts: { [V4_KAMINO]: recorded(V4_KAMINO) }, signatures: { [VAULT_0]: [entry(1)] }, transactions: { [sig(1)]: squadsExecute(V4_KAMINO, VAULT_0) },
    });
    expect((await resolveOne(found, { address: VAULT_0, history: true })).node.status).toBe('verified');
  });

  it('a transaction request that fails, with nothing read: rpc_error', async () => {
    const chain = chainOf({ signatures: { [VAULT_0]: [entry(1)] }, fail: { getTransaction: { status: 500 } } });
    expect((await resolveOne(chain, pdaRequest)).node.gap).toEqual({ code: 'rpc_error' });
    expect(chain.count('getTransaction')).toBe(2);
  });

  it('the request budget: calls, and never more requests than maxCalls', async () => {
    const list = Array.from({ length: 5 }, (_, i) => entry(i + 1));
    const transactions = Object.fromEntries(list.map((e) => [e.signature, plain(VAULT_0)]));
    for (const maxCalls of [1, 2, 3, 4, 5]) {
      const chain = chainOf({ signatures: { [VAULT_0]: list }, transactions });
      const { node, result } = await resolveOne(chain, { address: VAULT_0, history: true }, { maxCalls });
      expect(chain.requests.length).toBeLessThanOrEqual(maxCalls);
      expect(result.stats.calls).toBe(chain.requests.length);
      expect(node.gap).toEqual({ code: 'calls', limit: maxCalls });
    }
  });

  it('the deadline: time, within 100 ms, with requests in flight aborted', async () => {
    const chain = chainOf({ on: ({ init }) => hang(init) });
    const started = Date.now();
    const result = await engineOn(chain, { deadlineMs: 30 }).resolve([{ address: VAULT_0, history: true }, { address: V3 }]);
    expect(Date.now() - started).toBeLessThan(100);
    expect(result.nodes.get(VAULT_0).gap).toEqual({ code: 'time', limitMs: 30 });
    expect(result.nodes.get(V3).gap).toEqual({ code: 'time', limitMs: 30 });
    expect(chain.requests.every((r) => r.init.signal.aborted)).toBe(true);
  });

  it('a caller\'s abort: resolve rejects with its reason and starts no request after it', async () => {
    const controller = new AbortController();
    const reason = new Error('a newer scan started');
    let atAbort = -1;
    const chain = chainOf({
      signatures: { [VAULT_0]: [entry(1), entry(2), entry(3)] },
      on: ({ method, init }) => {
        if (method !== 'getTransaction') return null;
        if (atAbort < 0) {
          controller.abort(reason);
          atAbort = chain.requests.length;
        }
        return hang(init);
      },
    });
    await expect(engineOn(chain).resolve([pdaRequest], { signal: controller.signal })).rejects.toBe(reason);
    await new Promise((resolve) => setTimeout(resolve, 20));
    expect(chain.requests).toHaveLength(atAbort);
    // An already aborted signal: nothing at all.
    const none = chainOf();
    await expect(engineOn(none).resolve([pdaRequest], { signal: controller.signal })).rejects.toBe(reason);
    expect(none.requests).toHaveLength(0);
  });

  it('the derivation cap: derivations', async () => {
    const chain = chainOf({ signatures: { [VAULT_0]: [entry(1), entry(2)] }, transactions: { [sig(1)]: squadsExecute(V4_JUPITER, VAULT_0), [sig(2)]: squadsExecute(key(90), VAULT_0) } });
    const { node, result } = await resolveOne(chain, pdaRequest, { maxDerivations: 10 });
    expect(node.gap).toEqual({ code: 'derivations', limit: 10 });
    expect(result.stats.derivations).toBe(10);
    expect(chain.count('getMultipleAccounts')).toBe(0);
  });

  it('the derivation cap reached after a match: the match found before it is still read and confirmed', async () => {
    // Two other multisigs' executes pass the vault first (vaults 0..255 each, no match), then V4_KAMINO's (vault 0, one
    // derivation). The same-transaction search over the 64 other accounts (vaults 0..15 each) then passes 1,500.
    const others = (from, n) => Array.from({ length: n }, (_, i) => key(from + i));
    const tx = parsedTx({
      instructions: [
        ixAccounts(SQUADS_V4, [key(90), ...others(100, 18), VAULT_0]),
        ixAccounts(SQUADS_V4, [key(91), ...others(120, 18), VAULT_0]),
        ixAccounts(SQUADS_V4, [V4_KAMINO, ...others(140, 28), VAULT_0]),
      ],
      blockTime: FIRST_BLOCK_TIME,
    });
    const chain = chainOf({ accounts: { [V4_KAMINO]: recorded(V4_KAMINO) }, signatures: { [VAULT_0]: [entry(1)] }, transactions: { [sig(1)]: tx } });
    const { node, result } = await resolveOne(chain, pdaRequest);
    expect(result.stats.derivations).toBe(1500);
    expect(node).toMatchObject({ status: 'verified', found: { source: 'transaction', signature: sig(1) }, controller: { type: 'squads_v4', multisig: V4_KAMINO, role: 'vault', index: 0 } });
    expect(chain.counts()).toEqual({ getSignaturesForAddress: 1, getFirstAvailableBlock: 1, getTransaction: 1, getMultipleAccounts: 1 });
    expect(chain.requests.find((r) => r.method === 'getMultipleAccounts').params[0]).toEqual([V4_KAMINO]);
  });

  it('history for the first two addresses that ask, skipped for the third, not tried without history', async () => {
    const third = await v4VaultPda(V4_KAMINO, 2);
    const fourth = await v4VaultPda(V4_KAMINO, 3);
    const chain = chainOf();
    const requests = [VAULT_0, JUPITER_VAULT_0, third].map((address) => ({ address, known: SYSTEM_ACCOUNT, history: true }));
    const result = await engineOn(chain).resolve([...requests, { address: fourth, known: SYSTEM_ACCOUNT }]);
    expect(result.nodes.get(VAULT_0).gap).toEqual({ code: 'no_history' });
    expect(result.nodes.get(JUPITER_VAULT_0).gap).toEqual({ code: 'no_history' });
    expect(result.nodes.get(third).gap).toEqual({ code: 'skipped', limit: 2 });
    expect(result.nodes.get(fourth).gap).toEqual({ code: 'not_tried' });
    expect(chain.requests.filter((r) => r.method === 'getSignaturesForAddress').map((r) => r.params[0])).toEqual([VAULT_0, JUPITER_VAULT_0]);
    expect(chain.counts()).toEqual({ getSignaturesForAddress: 2, getFirstAvailableBlock: 1, getBlockTime: 1 });
  });

  it('an address without history asks for nothing but its account', async () => {
    const chain = chainOf();
    const { node } = await resolveOne(chain, { address: VAULT_0, known: SYSTEM_ACCOUNT, history: false });
    expect(node.gap).toEqual({ code: 'not_tried' });
    expect(chain.requests).toHaveLength(0);
  });

  it('no Web Crypto: no_crypto for every address, and no request', async () => {
    vi.stubGlobal('crypto', undefined);
    const chain = chainOf();
    const result = await engineOn(chain).resolve([pdaRequest, { address: V3, known: recorded(V3) }]);
    expect([...result.nodes.values()].map((n) => n.gap)).toEqual([{ code: 'no_crypto' }, { code: 'no_crypto' }]);
    expect(chain.requests).toHaveLength(0);
  });
});

describe('pass 2: the related account\'s history', () => {
  const PROGRAM_DATA = key(77);
  const full = Array.from({ length: 40 }, (_, i) => entry(i + 1));
  const upgrade = { ...entry(100), signature: 'upgrade' };
  const setup = (list, related) => chainOf({
    accounts: { [V4_KAMINO]: recorded(V4_KAMINO) },
    signatures: { [VAULT_0]: list, [PROGRAM_DATA]: [upgrade] },
    transactions: { ...Object.fromEntries(list.map((e) => [e.signature, plain(VAULT_0)])), upgrade: squadsExecute(V4_KAMINO, VAULT_0) },
  });

  it('runs after a full list that named no controller, and finds the upgrade', async () => {
    const chain = setup(full);
    const { node } = await resolveOne(chain, { address: VAULT_0, known: SYSTEM_ACCOUNT, history: true, related: [{ address: PROGRAM_DATA, lastSlot: FIRST_BLOCK + 5 }] });
    expect(node).toMatchObject({ status: 'verified', found: { source: 'transaction', signature: 'upgrade' }, controller: { role: 'vault', index: 0 } });
    expect(chain.requests.filter((r) => r.method === 'getSignaturesForAddress').map((r) => r.params[0])).toEqual([VAULT_0, PROGRAM_DATA]);
    expect(chain.requests.length).toBeLessThanOrEqual(12);
  });

  it('does not run after a list that was not full, or for a deploy slot older than the RPC\'s history', async () => {
    const short = setup(full.slice(0, 39));
    const notFull = await resolveOne(short, { address: VAULT_0, known: SYSTEM_ACCOUNT, history: true, related: [{ address: PROGRAM_DATA }] });
    expect(notFull.node.gap).toMatchObject({ code: 'not_matched', examined: 4 });
    expect(short.requests.some((r) => r.params[0] === PROGRAM_DATA)).toBe(false);
    const old = setup(full);
    const before = await resolveOne(old, { address: VAULT_0, known: SYSTEM_ACCOUNT, history: true, related: [{ address: PROGRAM_DATA, lastSlot: FIRST_BLOCK - 1 }] });
    expect(before.node.gap).toMatchObject({ code: 'not_matched', examined: 4 });
    expect(old.requests.some((r) => r.params[0] === PROGRAM_DATA)).toBe(false);
    const off = setup(full);
    await resolveOne(off, { address: VAULT_0, known: SYSTEM_ACCOUNT, history: true, related: [{ address: PROGRAM_DATA }] }, { passes: ['latest'] });
    expect(off.requests.some((r) => r.params[0] === PROGRAM_DATA)).toBe(false);
  });
});

describe('requests', () => {
  it('are merged by address: the first known account, history if any asks, related from the first that has it', async () => {
    const chain = chainOf();
    const result = await engineOn(chain).resolve([
      { address: VAULT_0 }, { address: VAULT_0, known: SYSTEM_ACCOUNT }, { address: VAULT_0, known: null, history: true }, { address: 'not an address', history: true }, null,
    ]);
    expect([...result.nodes.keys()]).toEqual([VAULT_0]);
    expect(result.nodes.get(VAULT_0).gap).toEqual({ code: 'no_history' });
    expect(chain.count('getMultipleAccounts')).toBe(0);
    expect(chain.count('getSignaturesForAddress')).toBe(1);
  });

  it('nothing to resolve: no request', async () => {
    const chain = chainOf();
    const result = await engineOn(chain).resolve([]);
    expect(result.nodes.size).toBe(0);
    expect(chain.requests).toHaveLength(0);
  });
});

describe('API', () => {
  it('exports exactly the names index.d.mts declares', () => {
    const declarations = readFileSync(new URL('./index.d.mts', import.meta.url), 'utf8');
    const declared = [...declarations.matchAll(/^export declare (?:function|const) (\w+)/gm)].map((m) => m[1]).sort();
    expect(Object.keys(engine).sort()).toEqual(declared);
    expect(declared).toEqual([
      'GOVERNANCE_PROGRAMS', 'SCAN_LIMITS', 'controllerOfAccount', 'controllerTypeOfHead', 'createAuthorityEngine', 'decodeMintBase', 'decodeSplMultisig',
      'decodeTokenAccountBase', 'memberKeysToAct', 'signerAddresses', 'tokenAccountType',
    ].sort());
  });

  it('freezes SCAN_LIMITS and its arrays', () => {
    expect(Object.isFrozen(SCAN_LIMITS)).toBe(true);
    expect(Object.isFrozen(SCAN_LIMITS.passes)).toBe(true);
    expect(Object.isFrozen(SCAN_LIMITS.retryMs)).toBe(true);
    expect(SCAN_LIMITS).toMatchObject({ maxCalls: 12, deadlineMs: 6000, timeoutMs: 4000, historyTargets: 2, sigLimit: 40, txsPerTarget: 4, txsTotal: 6, concurrency: 2, accountSlice: 4096 });
    expect(SCAN_LIMITS).toMatchObject({ maxCandidates: 10, candidateDerivations: 512, accountsPerCall: 10 });
  });

  it('refuses passes other than latest and related, and an engine without endpoints', () => {
    for (const passes of [['latest', 'oldest'], ['oldest'], ['related'], [], ['latest', 'latest'], 'latest']) {
      expect(() => createAuthorityEngine({ endpoints: [RPC], limits: { passes } })).toThrow(RangeError);
    }
    expect(() => createAuthorityEngine({ endpoints: [RPC], limits: { passes: ['latest'] } })).not.toThrow();
    expect(() => createAuthorityEngine({ endpoints: [] })).toThrow(TypeError);
    expect(() => createAuthorityEngine()).toThrow(TypeError);
  });

  it('keeps nothing between runs: a second engine, and a second run, read again', async () => {
    const chain = chainOf({ accounts: { [V3]: recorded(V3) } });
    const first = engineOn(chain);
    await first.resolve([{ address: V3 }]);
    await engineOn(chain).resolve([{ address: V3 }]);
    await first.resolve([{ address: V3 }]);
    expect(chain.count('getMultipleAccounts')).toBe(3);
  });

  it('uses the global fetch by default and never shows the endpoint\'s path or key', async () => {
    const chain = chainOf({ signatures: { [VAULT_0]: [entry(1)] }, fail: { getTransaction: { status: 500 } } });
    vi.stubGlobal('fetch', chain.fetch);
    const result = await createAuthorityEngine({ endpoints: [RPC], limits: FAST }).resolve([{ address: VAULT_0, history: true }]);
    expect(chain.requests.length).toBeGreaterThan(0);
    expect(new Set(chain.requests.map((r) => r.url))).toEqual(new Set([RPC]));
    const text = JSON.stringify(result, (k, v) => (v instanceof Map ? [...v] : typeof v === 'bigint' ? String(v) : v));
    expect(text).not.toContain('SECRET');
    expect(text).not.toContain('/v1');
  });
});

describe('random histories', () => {
  it('stay within the request budget, give every address a status and never throw', async () => {
    const next = prng(2026);
    const pick = (list) => list[next() % list.length];
    const programs = [SQUADS_V4, SQUADS_V3, CORAL_MULTISIG, SPL_GOVERNANCE, FORK, POOL_PROGRAM, SYSTEM_PROGRAM, TOKEN_PROGRAM, key(30), key(31)];
    const owners = [SQUADS_V4, SQUADS_V3, CORAL_MULTISIG, SPL_GOVERNANCE, POOL_PROGRAM, SYSTEM_PROGRAM];
    const stored = [V4_KAMINO, V4_JUPITER, V3, CORAL, POOL];
    const targets = [VAULT_0, JUPITER_VAULT_0, V3_AUTHORITY_1, CORAL_SIGNER, WITHDRAW, TREASURY, V4_KAMINO, V3, key(40)];
    const pool = [...stored, ...targets, GOVERNANCE, key(41), key(42), 'SysvarRent111111111111111111111111111111111'];
    const failures = [null, null, null, { status: 500 }, { status: 429 }, { status: 403 }, { code: -32602 }, { code: -32005 }, { throws: true }];
    for (let run = 0; run < 200; run++) {
      const accounts = {};
      for (const a of stored) if (next() % 4) accounts[a] = recorded(a);
      if (next() % 2) accounts[GOVERNANCE] = { owner: pick([FORK, SPL_GOVERNANCE]), bytes: governanceBytes({ type: pick([17, 18, 3]) }) };
      for (const a of [key(40), key(41)]) if (next() % 3 === 0) accounts[a] = { owner: pick(owners), bytes: randomBytes(next, next() % 300), space: 5000 };
      const signatures = {};
      const transactions = {};
      for (const t of targets) {
        signatures[t] = Array.from({ length: next() % 45 }, (_, i) => (next() % 10 ? entry(i + 1 + run * 100, { err: next() % 6 ? null : { e: 1 } }) : pick([null, { slot: 1 }, 'x'])));
        for (const e of signatures[t]) {
          if (!e?.signature || next() % 5 === 0) continue;
          const ix = () => ixAccounts(pick(programs), Array.from({ length: next() % 5 }, () => pick(pool)), pick([null, 2, 3]));
          transactions[e.signature] = parsedTx({ instructions: Array.from({ length: 1 + (next() % 3) }, ix), logs: next() % 3 ? [] : [`Program ${FORK} invoke [1]`, MARKER], blockTime: pick([null, FIRST_BLOCK_TIME]) });
        }
      }
      const fail = Object.fromEntries(['getMultipleAccounts', 'getSignaturesForAddress', 'getTransaction', 'getFirstAvailableBlock', 'getBlockTime'].map((m) => [m, pick(failures)]));
      const chain = chainOf({ accounts, signatures, transactions, fail, firstAvailable: pick([0, FIRST_BLOCK, null]) });
      const requests = Array.from({ length: 1 + (next() % 4) }, () => ({
        address: pick(targets), known: pick([undefined, null, SYSTEM_ACCOUNT]), history: next() % 3 !== 0, related: next() % 2 ? [{ address: pick(targets), lastSlot: pick([undefined, 0, SLOT]) }] : [],
      }));
      const maxCalls = 1 + (next() % 12);
      const result = await engineOn(chain, { maxCalls, maxDerivations: 80 }).resolve(requests);
      expect(chain.requests.length).toBeLessThanOrEqual(maxCalls);
      expect(result.stats.calls).toBe(chain.requests.length);
      const addresses = new Set(requests.map((r) => r.address));
      expect(new Set(result.nodes.keys())).toEqual(addresses);
      for (const node of result.nodes.values()) {
        expect(['verified', 'not_identified']).toContain(node.status);
        if (node.status === 'verified') expect(node.controller.role).toBeTruthy();
        else expect(node.gap.code).toMatch(/^(no_history|not_matched|calls|time|derivations|rpc_refused|rpc_error|not_tried|skipped|account_cut|v4_multisig_account|v3_multisig_account)$/);
      }
    }
  }, 60_000);
});
