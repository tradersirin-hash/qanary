// Records the public accounts Watch's tests replay, into test/fixtures/rpc/, named by role.
// Run from the repository root:  node watch/scripts/record-fixtures.mjs [mainnet] [stake-pools] [devnet]
// Each name records its own file or files; with no name, all of them are recorded again.
//
// Read-only JSON-RPC at finalized commitment through the engine's rpc.mjs: getMultipleAccounts, plus
// getSignaturesForAddress and getTransaction for the devnet canary key. Each account is stored with the largest
// slice Watch ever reads for its role (170 bytes for the /watch dispatch read, 355 for an SPL Token multisig, 4096
// for a Squads multisig or a stake pool, 66 for the canary trio), so the tests can answer any of Watch's reads from
// it. Only public addresses are read: the readiness self-test set, one stake pool of each Sanctum stake pool program,
// the devnet canary and the bounty program, one devnet loader-v4 program and one address with no account. Nothing
// else from the readiness census is recorded: its full per-address output is kept privately, and the Atlas publishes
// part of it (docs/readiness/2026-11.md). So the Token-2022 mints of the tests are hand-built
// (test/helpers/accounts.mjs), and the two stake pools are ones the census does not name, with pool mints it does not
// name either. On-chain settings change over time, so a later recording may need test expectations updated; the
// recording date is in each file.

import { writeFileSync } from 'node:fs';
import { bytesToBase64, utf8 } from '../../app/src/lib/authority/bytes.mjs';
import { addressBytes, base58Encode, findProgramAddress, sha256 } from '../../app/src/lib/authority/keys.mjs';
import { decodeProgramAccount } from '../../app/src/lib/authority/program.mjs';
import { createReaders, createRpc, endpointOrigin } from '../../app/src/lib/authority/rpc.mjs';
import { decodeSquadsV4 } from '../../app/src/lib/authority/squads.mjs';
import { decodeStakePool } from '../../app/src/lib/authority/stakePool.mjs';
import { TYPED_TX_VERSION } from '../../app/src/lib/authority/typedSigner.mjs';

const OUT = new URL('../test/fixtures/rpc/', import.meta.url);
const MAINNET = ['https://solana-rpc.publicnode.com', 'https://api.mainnet-beta.solana.com'];
const DEVNET = ['https://api.devnet.solana.com'];
const today = new Date().toISOString().slice(0, 10);

const SLICE = Object.freeze({ dispatch: 170, multisig: 355, full: 4096, canary: 66 });

/** [role, address, slice] on mainnet. */
const MAINNET_ACCOUNTS = [
  ['program_vault_authority', 'KLend2g3cP87fffoy8q1mQqGKjrxjC8boSyAYavgmjD', SLICE.dispatch],
  ['program_vault_authority_2', 'jup6QF1sNDGpkkcu6F4qaFHcRBmnSS1VgyB4uFbBvNS', SLICE.dispatch],
  ['squads_v4_multisig', '6hhBGCtmg7tPWUSgp3LG6X2rsmYWAc4tNsA6G4CnfQbM', SLICE.full],
  ['squads_v4_multisig_2', '5rD6j4PWHJLdCuiR8Nc5eyRcuRNS5ZyCBXqTmWV36xHg', SLICE.full],
  ['mint_spl_multisig_authorities', 'EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v', SLICE.multisig],
  ['spl_multisig', 'BJE5MMbqXjVwjAF7oxwPYXnTXDyspzZyt4vwenNw5ruG', SLICE.multisig],
  ['spl_multisig_2', '7dGbd2QZcCKcTndnHcTL8q7SMVXAkp688NTQYwrRCrar', SLICE.multisig],
  ['mint_pda_authority', 'DEkqHyPN7GMRJ5cArtQFAWefqbZb33Hyf6s5iCwjEonT', SLICE.multisig],
  ['pda_mint_authority', '4x3oQtX4MhjTKGBeXDZbtTSLZ9cUWo5waN2UChAuthtS', SLICE.multisig],
  ['immutable_loader_program', 'Feat1YXHhH6t1juaWF74WLcfv4XoNocjXA6sPWHNgAse', SLICE.dispatch],
  ['builtin_program', 'ZkE1Gama1Proof11111111111111111111111111111', SLICE.dispatch],
  ['squads_v3_multisig', 'BnD53519LK7QM4ERBGvLedZDe1VoTPgtiBkGPWAACiMZ', SLICE.dispatch],
  ['multisig_other_program', 'magrsHFQxkkioAy45VWnZnFBBdKVdy2ZiRoRGYT9Wed', SLICE.dispatch],
];

/** [role, pool, the program it must belong to]: one stake pool of each program Watch follows beside the SPL stake pool
 *  program, whose pool is in the engine's recording (app/src/lib/authority/fixtures/selftest-accounts.json). */
const STAKE_POOLS = [
  ['stake_pool_sanctum_spl', 'ERhozr6u9drmAANXGRNP1oh3quSqPKEwioKH5b8v9Kkt', 'SP12tWFxD9oJsVWNavTTBZvMbA6gkAmxtVgxdqvyvhY'],
  ['stake_pool_sanctum_spl_multi', '3aUmJDNpMHjkxunQEkHTj2chzyryKoH2uQj6YACLD174', 'SPMBzsVUuoHA4Jm6KunbsotaahvVikZs1JyTW6iJvbn'],
];

const CANARY = 'DDNM18i4XcRS2n2Uwh8BaYQcJhJZBz4hRjK4pyZbbq1Q';
const HONEYPOT = '4H3XvrAPRRJuSaTZJt3XSRpEVPCPKJjWy69jDkx1VNwZ';
const BOUNTY_PROGRAM = 'HhrtGaEUk6Tar4cdCHkgTZj7jY5YXha4wjfdm8EteXRV';
const DEVNET_LOADER_V4 = 'RrQnrwVoEKo7PDPuh2ABDJzecYvMf7Cb2uDm9v9MYeA';

const log = (line) => process.stderr.write(`${line}\n`);

const FILES = ['mainnet', 'stake-pools', 'devnet'];
const asked = process.argv.slice(2);
for (const name of asked) if (!FILES.includes(name)) throw new Error(`unknown recording ${name}; one of ${FILES.join(', ')}`);
const wanted = (name) => asked.length === 0 || asked.includes(name);
const stats = [];

function recorder(endpoints) {
  const rpc = createRpc({ endpoints, log });
  const { readMany } = createReaders(rpc);
  const accounts = {};
  async function read(entries) {
    // One call per slice length, in the order given.
    for (const length of [...new Set(entries.map(([, , len]) => len))]) {
      const group = entries.filter(([, , len]) => len === length);
      const { slot, accounts: got } = await readMany(group.map(([, a]) => a), { dataSlice: { offset: 0, length } });
      group.forEach(([role, address], i) => {
        const a = got[i];
        accounts[address] = a
          ? { role, slot, owner: a.owner, executable: a.executable, lamports: a.lamports, space: a.space, slice: { offset: 0, length }, data: bytesToBase64(a.bytes) }
          : { role, slot, absent: true };
      });
    }
    return accounts;
  }
  return { rpc, accounts, read };
}

function write(name, body) {
  writeFileSync(new URL(name, OUT), `${JSON.stringify(body, null, 2)}\n`);
  log(`wrote test/fixtures/rpc/${name}`);
}

const bytesOf = (rec) => Uint8Array.from(atob(rec.data), (c) => c.charCodeAt(0));

// ---------------------------------------------------------------------------------------------------------------
// Mainnet

if (wanted('mainnet')) {
  const main = recorder(MAINNET);
  await main.read(MAINNET_ACCOUNTS);
  const programData = ['program_vault_authority', 'program_vault_authority_2'].map((role) => {
    const [, address] = MAINNET_ACCOUNTS.find(([r]) => r === role);
    return [`${role.replace('program', 'program_data')}`, decodeProgramAccount(bytesOf(main.accounts[address])).programData, SLICE.dispatch];
  });
  const multisig = decodeSquadsV4({ owner: main.accounts['6hhBGCtmg7tPWUSgp3LG6X2rsmYWAc4tNsA6G4CnfQbM'].owner, bytes: bytesOf(main.accounts['6hhBGCtmg7tPWUSgp3LG6X2rsmYWAc4tNsA6G4CnfQbM']) });
  const noAccount = base58Encode(await sha256(utf8('qanary watch test fixture: an address with no account')));
  await main.read([
    ...programData,
    ['wallet_system_account', multisig.members[0].key, SLICE.dispatch],
    ['no_account', noAccount, SLICE.dispatch],
  ]);
  write('mainnet-accounts.json', {
    note: 'Public mainnet accounts by role, from getMultipleAccounts (base64, finalized). data is base64 of the slice read; absent: no account. Written by watch/scripts/record-fixtures.mjs; on-chain settings can change after recorded_at.',
    recorded_at: today,
    cluster: 'mainnet',
    rpc: endpointOrigin(main.rpc.lastEndpoint() ?? MAINNET[0]),
    accounts: main.accounts,
  });
  stats.push(main.rpc.stats);
}

// ---------------------------------------------------------------------------------------------------------------
// Mainnet: the stake pools

if (wanted('stake-pools')) {
  const pools = recorder(MAINNET);
  await pools.read(STAKE_POOLS.map(([role, address]) => [role, address, SLICE.full]));
  // Each must decode with the SPL stake pool layout under its own program, and the bump it stores must be the one of
  // the withdraw authority derived from the pool, which ties the layout to the program. Otherwise nothing is written.
  for (const [role, address, program] of STAKE_POOLS) {
    const rec = pools.accounts[address];
    const pool = rec.absent ? null : decodeStakePool({ owner: rec.owner, bytes: bytesOf(rec) }, new Set([program]));
    if (!pool) throw new Error(`${role} did not decode as a stake pool of ${program}`);
    const [, bump] = await findProgramAddress([addressBytes(address), 'withdraw'], program);
    if (bump !== pool.stakeWithdrawBumpSeed) throw new Error(`${role} stores bump ${pool.stakeWithdrawBumpSeed}, not its withdraw authority's ${bump}`);
  }
  write('stake-pools.json', {
    note: 'One public stake pool of each Sanctum stake pool program, by role, from getMultipleAccounts (base64, finalized), in full. Neither pool nor its mint is named in the readiness census. Written by watch/scripts/record-fixtures.mjs; on-chain settings can change after recorded_at.',
    recorded_at: today,
    cluster: 'mainnet',
    rpc: endpointOrigin(pools.rpc.lastEndpoint() ?? MAINNET[0]),
    accounts: pools.accounts,
  });
  stats.push(pools.rpc.stats);
}

// ---------------------------------------------------------------------------------------------------------------
// Devnet: the canary trio, the bounty program, one loader-v4 program, and the canary key's newest transactions

if (wanted('devnet')) {
  const dev = recorder(DEVNET);
  await dev.read([
    ['canary_account', CANARY, SLICE.canary],
    ['canary_honeypot', HONEYPOT, SLICE.canary],
    ['bounty_program', BOUNTY_PROGRAM, SLICE.canary],
  ]);
  const bountyData = decodeProgramAccount(bytesOf(dev.accounts[BOUNTY_PROGRAM])).programData;
  await dev.read([
    ['bounty_program_data', bountyData, SLICE.canary],
    ['loader_v4_program', DEVNET_LOADER_V4, SLICE.dispatch],
  ]);
  const signatures = await dev.rpc.call('getSignaturesForAddress', [HONEYPOT, { limit: 21, commitment: 'finalized' }]);
  const transactions = {};
  for (const { signature } of signatures.slice(0, 3)) {
    transactions[signature] = await dev.rpc.call('getTransaction', [signature, { encoding: 'json', commitment: 'finalized', maxSupportedTransactionVersion: TYPED_TX_VERSION }]);
  }
  write('devnet-accounts.json', {
    note: 'Public devnet accounts by role (the canary, its honeypot key, the bounty program and its ProgramData, a loader-v4 program), from getMultipleAccounts (base64, finalized). Written by watch/scripts/record-fixtures.mjs.',
    recorded_at: today,
    cluster: 'devnet',
    rpc: endpointOrigin(dev.rpc.lastEndpoint() ?? DEVNET[0]),
    accounts: dev.accounts,
  });
  write('devnet-canary-history.json', {
    note: "The canary key's newest finalized signatures (getSignaturesForAddress, limit 21) and the getTransaction replies ('json', version 1) of the newest three. Written by watch/scripts/record-fixtures.mjs.",
    recorded_at: today,
    cluster: 'devnet',
    key: HONEYPOT,
    signatures,
    transactions,
  });
  stats.push(dev.rpc.stats);
}

log(`${stats.reduce((n, s) => n + s.rpc_calls, 0)} requests (${stats.reduce((n, s) => n + s.retries, 0)} retries)`);
