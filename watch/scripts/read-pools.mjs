// Reads who manages the stake pools of the census list, and looks for the multisig behind each program-derived manager,
// staker and stake deposit authority. The Atlas reads programs and not pools, so build-follow-list.mjs takes this from here.
// Usage: node watch/scripts/read-pools.mjs   (from anywhere; run it after a new census, before build-follow-list.mjs)
//
// Read-only JSON-RPC on the public endpoint that keeps old transactions, with a pause between requests:
// 1. one getMultipleAccounts of the pools, finalized, the part that holds the three authorities;
// 2. for each authority that is program-derived, not in app/src/data/controllers.json and not the address the pool
//    program gives a pool by default: up to PAGES pages of its signatures and up to TRANSACTIONS of those transactions,
//    spread over them. A multisig they name counts only when the authority derives from it (multisigOf).
// Output: watch/data/pools.json, { read_at, slot, pools: { address: { manager, staker, stake_deposit } }, controllers:
// { authority: multisig } }. An authority with no multisig found is not in controllers; the count is printed.

import { writeFileSync } from 'node:fs';
import { signatureEntries, transactionCandidates } from '../../app/src/lib/authority/history.mjs';
import { keyKind } from '../../app/src/lib/authority/keys.mjs';
import { createReaders, createRpc } from '../../app/src/lib/authority/rpc.mjs';
import { decodeStakePool, depositAuthorityPda, STAKE_POOL_HEAD_LENGTH } from '../../app/src/lib/authority/stakePool.mjs';
import { TYPED_TX_VERSION } from '../../app/src/lib/authority/typedSigner.mjs';
import { POOL_PROGRAMS, POOL_ROLES } from '../src/detectors.mjs';
import { multisigOf, readSource, SOURCES, stakePools } from './build-follow-list.mjs';

const ENDPOINT = 'https://api.mainnet-beta.solana.com';
const GAP_MS = 1300;
const PAGES = 3;
const PAGE = 1000;
const TRANSACTIONS = 20;

const log = (line) => process.stderr.write(`${line}\n`);

/** { slot, pools: { address: { manager, staker, stake_deposit } }, unknown: [the authorities to look for] }. */
async function readPools(rpc, addresses, controllers) {
  const { slot, accounts } = await createReaders(rpc).readMany(addresses, { dataSlice: { offset: 0, length: STAKE_POOL_HEAD_LENGTH } });
  const pools = {};
  const unknown = new Set();
  for (const [i, address] of addresses.entries()) {
    const pool = decodeStakePool(accounts[i], POOL_PROGRAMS);
    if (!pool) throw new Error(`${address} is not a stake pool`);
    pools[address] = Object.fromEntries(POOL_ROLES.map(([role, field]) => [role, pool[field]]));
    const byDefault = await depositAuthorityPda(pool.program, address);
    for (const a of Object.values(pools[address])) if (keyKind(a) === 'pda' && a !== byDefault && !Object.hasOwn(controllers, a)) unknown.add(a);
  }
  return { slot, pools, unknown: [...unknown].sort() };
}

/** The signatures of the successful transactions that name `address`, newest to oldest, PAGES pages of them at most. */
async function signatures(rpc, address) {
  const found = [];
  for (let page = 0, before; page < PAGES; page++) {
    const entries = signatureEntries(await rpc.call('getSignaturesForAddress', [address, { limit: PAGE, commitment: 'finalized', ...(before ? { before } : {}) }]));
    found.push(...entries.filter((e) => e.err === null).map((e) => e.signature));
    if (entries.length < PAGE) break;
    before = entries.at(-1).signature;
  }
  return found;
}

/** The multisig that signs with `address`, from its own transactions, or null when those read name none. */
async function findMultisig(rpc, address) {
  const all = await signatures(rpc, address);
  const n = Math.min(all.length, TRANSACTIONS);
  const picked = Array.from({ length: n }, (_, i) => all[n === 1 ? 0 : Math.round((i * (all.length - 1)) / (n - 1))]);
  const tried = new Set();
  for (const [i, signature] of picked.entries()) {
    const tx = await rpc.call('getTransaction', [signature, { encoding: 'jsonParsed', commitment: 'finalized', maxSupportedTransactionVersion: TYPED_TX_VERSION }]);
    for (const { multisig } of transactionCandidates(tx, address).candidates) {
      if (!multisig || tried.has(multisig)) continue;
      tried.add(multisig);
      if (await multisigOf(multisig, address)) {
        log(`${address}: multisig ${multisig}, in transaction ${i + 1} of ${n}`);
        return multisig;
      }
    }
  }
  log(`${address}: ${n} of ${all.length} transactions named no multisig that gives it`);
  return null;
}

const rpc = createRpc({ endpoints: [ENDPOINT], minGapMs: GAP_MS, log });
const { slot, pools, unknown } = await readPools(rpc, [...stakePools(readSource('inputs')).values()].flat().sort(), readSource('controllers'));
const controllers = {};
for (const address of unknown) {
  const multisig = await findMultisig(rpc, address);
  if (multisig) controllers[address] = multisig;
}
const out = { read_at: new Date().toISOString(), slot, pools, controllers };
writeFileSync(new URL(`../../${SOURCES.pools}`, import.meta.url), `${JSON.stringify(out, null, 1)}\n`);
const found = Object.keys(controllers).length;
log(`wrote ${SOURCES.pools}: ${Object.keys(pools).length} stake pools, ${found} authorities with a multisig, ${unknown.length - found} not identified (${rpc.stats.rpc_calls} requests)`);
