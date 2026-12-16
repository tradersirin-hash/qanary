// A fake Solana JSON-RPC endpoint for tests, answering from the recorded accounts in test/fixtures/rpc (or from
// accounts a test builds). It serves getMultipleAccounts with any dataSlice inside what was recorded,
// getSignaturesForAddress (newest first, with until and limit) and getTransaction, and refuses everything else,
// so a test that reads an address nobody recorded fails loudly instead of seeing "no account".

import { readFileSync } from 'node:fs';
import { base64ToBytes, bytesToBase64 } from '../../../app/src/lib/authority/bytes.mjs';

export function loadFixture(name) {
  return JSON.parse(readFileSync(new URL(`../fixtures/rpc/${name}`, import.meta.url), 'utf8'));
}

/** Map(address → account | null) of a recorded accounts file: { role, owner, executable, lamports, space, bytes }. */
export function recordedAccounts(name) {
  return accountsOf(loadFixture(name));
}

/** The engine's recorded self-test accounts (app/src/lib/authority/fixtures/selftest-accounts.json), read in full
 *  where the Watch recordings stop at the 170-byte dispatch slice: Map(address → account), as recordedAccounts. */
export function selftestAccounts() {
  return accountsOf(JSON.parse(readFileSync(new URL('../../../app/src/lib/authority/fixtures/selftest-accounts.json', import.meta.url), 'utf8')));
}

/** One recorded stake pool of each program Watch follows: the self-test pool of the SPL stake pool program and the two
 *  Sanctum pools of stake-pools.json. Map(address → account), in full. */
export function recordedStakePools() {
  const spl = [...selftestAccounts()].filter(([, a]) => a?.role === 'stake_pool');
  return new Map([...spl, ...recordedAccounts('stake-pools.json')]);
}

function accountsOf(file) {
  return new Map(
    Object.entries(file.accounts).map(([address, a]) => [
      address,
      a.absent ? null : { role: a.role, owner: a.owner, executable: a.executable, lamports: a.lamports, space: a.space, bytes: base64ToBytes(a.data), slot: a.slot },
    ]),
  );
}

/** The address recorded under `role` in an accounts file. */
export function addressOf(name, role) {
  const file = loadFixture(name);
  const hit = Object.entries(file.accounts).find(([, a]) => a.role === role);
  if (!hit) throw new Error(`no ${role} in ${name}`);
  return hit[0];
}

/** An account as the engine's readMany returns it, sliced like a dataSlice read. */
export function sliced(account, length) {
  return account && { ...account, bytes: account.bytes.subarray(0, Math.min(length, account.bytes.length)) };
}

const rpcError = (code, message) => ({ json: { jsonrpc: '2.0', id: 1, error: { code, message } } });
const ok = (result) => ({ json: { jsonrpc: '2.0', id: 1, result } });

/**
 * A cluster: { accounts: Map(address → account | null), slot, signatures: { [address]: entries newest first },
 * transactions: { [signature]: reply | null }, hook?(method, params) }. `hook` may return a reply to override the
 * answer (an error, a lagging slot); `calls` records [method, params] of every request.
 */
export function createCluster({ accounts = new Map(), slot = 1000, signatures = {}, transactions = {}, hook = null } = {}) {
  const cluster = { accounts, slot, signatures, transactions, hook, calls: [] };
  cluster.answer = (method, params) => {
    cluster.calls.push([method, params]);
    const hooked = cluster.hook?.(method, params, cluster);
    if (hooked) return hooked;
    switch (method) {
      case 'getMultipleAccounts': {
        const [addrs, config = {}] = params;
        const { offset = 0, length } = config.dataSlice ?? {};
        const value = addrs.map((a) => {
          if (!cluster.accounts.has(a)) throw new Error(`fake RPC: ${a} was not recorded`);
          const acc = cluster.accounts.get(a);
          if (!acc) return null;
          const end = length === undefined ? acc.bytes.length : offset + length;
          if (end > acc.bytes.length && (acc.space ?? acc.bytes.length) > acc.bytes.length) throw new Error(`fake RPC: ${a} was recorded to ${acc.bytes.length} bytes, not ${end}`);
          return { data: [bytesToBase64(acc.bytes.subarray(offset, end)), 'base64'], executable: Boolean(acc.executable), lamports: acc.lamports ?? 0, owner: acc.owner, rentEpoch: 0, space: acc.space ?? acc.bytes.length };
        });
        return ok({ context: { apiVersion: '3.0.0', slot: cluster.slot }, value });
      }
      case 'getSignaturesForAddress': {
        const [address, config = {}] = params;
        const list = cluster.signatures[address] ?? [];
        const end = config.until ? list.findIndex((e) => e.signature === config.until) : -1;
        const fresh = end === -1 ? list : list.slice(0, end);
        return ok(fresh.slice(0, config.limit ?? 1000));
      }
      case 'getTransaction':
        return ok(cluster.transactions[params[0]] ?? null);
      default:
        return rpcError(-32601, `fake RPC: method ${method} not served`);
    }
  };
  return cluster;
}

/** A createFakeFetch route that sends requests for `origin` (an endpoint URL prefix) to `cluster`. */
export function rpcRoute(origin, cluster) {
  return {
    match: (call) => call.url.startsWith(origin),
    respond: (call) => cluster.answer(call.json.method, call.json.params),
  };
}

/** The most accounts solana-rpc.publicnode.com answers in one getMultipleAccounts call (read in December 2026). */
export const PUBLICNODE_ACCOUNTS = 10;

/** A cluster's hook that refuses more accounts than that, in the words of the real one. */
export const publicnodeLimit = (method, params) =>
  method === 'getMultipleAccounts' && params[0].length > PUBLICNODE_ACCOUNTS ? { status: 403, ...rpcError(-32602, `A maximum of ${PUBLICNODE_ACCOUNTS} accounts is allowed.`) } : null;

export const RPC_ERRORS = {
  rateLimited: () => ({ status: 429, text: 'Too Many Requests' }),
  heliusLimit: () => rpcError(-32005, 'Too many requests'),
  server: () => ({ status: 503, text: 'Service Unavailable' }),
};
