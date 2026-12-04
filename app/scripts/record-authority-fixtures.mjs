// Records the raw mainnet accounts behind readiness.mjs's --self-test into
// src/lib/authority/fixtures/selftest-accounts.json, so the engine's decoders can be tested offline on real bytes.
// Run from app/:  node scripts/record-authority-fixtures.mjs [--rpc <url>]
//
// Only the public addresses that the self-test names are read: programs (their first 48 bytes), their ProgramData
// heads (82 bytes, the slice Watch reads), and mints, SPL Token multisigs, Squads and Coral multisigs and the stake
// pool in full. Read-only: three getMultipleAccounts calls at finalized commitment, through the engine's own rpc.mjs.
// The census inputs and outputs are never recorded here. Multisig settings change over time, so a later recording
// may need the expectations in selftest-accounts.test.mjs updated; the recording date is kept in the file.
import { writeFileSync } from 'node:fs';
import { decodeProgramAccount } from '../src/lib/authority/program.mjs';
import { bytesToBase64 } from '../src/lib/authority/bytes.mjs';
import { createReaders, createRpc, endpointOrigin } from '../src/lib/authority/rpc.mjs';

const OUT = new URL('../src/lib/authority/fixtures/selftest-accounts.json', import.meta.url);
const argv = process.argv.slice(2);
const rpcAt = argv.indexOf('--rpc');
const PRIMARY = rpcAt === -1 ? 'https://solana-rpc.publicnode.com' : argv[rpcAt + 1];
const FALLBACK = 'https://api.mainnet-beta.solana.com';

const PROGRAMS = [
  'TokenkegQfeZyiNwAJbNbGKPFXCWuBvf9Ss623VQ5DA',
  'ATokenGPvbdGVxr1b2hvZbsiqW5xWH25efTNsLJA8knL',
  'KLend2g3cP87fffoy8q1mQqGKjrxjC8boSyAYavgmjD',
  'TokenzQdBNbLqP5VEhdkAS6EPFLC1PHnBqCXEpPxuEb',
  'GovER5Lthms3bLBqWub97yVrMmEogzX7xNjdXpPPCVZw',
  'MarBmsSgKXdrN1egZf5sqe1TMai9K1rChYNDJgjq7aD',
  'Vau1t6sLNxnzB7ZDsef8TLbPLfyZMYXH8WTNqUdm9g8',
  'jup6QF1sNDGpkkcu6F4qaFHcRBmnSS1VgyB4uFbBvNS',
  'Ccip842gzYHhvdDkSyi2YVCoAWPbYJoApMFzSxQroE9C',
];
/** [role, address], read in full. */
const WHOLE = [
  ['mint', 'EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v'],
  ['mint', 'J1toso1uCk3RLmjorhTtrVwY9HJ7X8V9yYac6Y7kGCPn'],
  ['mint', 'DEkqHyPN7GMRJ5cArtQFAWefqbZb33Hyf6s5iCwjEonT'],
  ['spl_multisig', 'BJE5MMbqXjVwjAF7oxwPYXnTXDyspzZyt4vwenNw5ruG'],
  ['spl_multisig', '7dGbd2QZcCKcTndnHcTL8q7SMVXAkp688NTQYwrRCrar'],
  ['squads_v4', '6hhBGCtmg7tPWUSgp3LG6X2rsmYWAc4tNsA6G4CnfQbM'],
  ['squads_v4', '5rD6j4PWHJLdCuiR8Nc5eyRcuRNS5ZyCBXqTmWV36xHg'],
  ['squads_v3', 'BnD53519LK7QM4ERBGvLedZDe1VoTPgtiBkGPWAACiMZ'],
  ['coral_multisig', 'magrsHFQxkkioAy45VWnZnFBBdKVdy2ZiRoRGYT9Wed'],
  ['stake_pool', 'Jito4APyf642JPZPx3hGc6WWJ8zPKtRbRs4P815Awbb'],
];

const rpc = createRpc({ endpoints: [PRIMARY, FALLBACK], log: (line) => process.stderr.write(`${line}\n`) });
const { readMany } = createReaders(rpc);
const accounts = {};

async function record(role, addrs, dataSlice) {
  const { slot, accounts: read } = await readMany(addrs, { dataSlice });
  read.forEach((account, i) => {
    if (!account) throw new Error(`${addrs[i]} (${role}) has no account`);
    accounts[addrs[i]] = {
      role,
      slot,
      owner: account.owner,
      executable: account.executable,
      lamports: account.lamports,
      space: account.space,
      slice: dataSlice ?? null,
      data: bytesToBase64(account.bytes),
    };
  });
  return read;
}

const programs = await record('program', PROGRAMS, { offset: 0, length: 48 });
const programData = programs.map((p) => decodeProgramAccount(p.bytes)?.programData).filter(Boolean);
await record('program_data', programData, { offset: 0, length: 82 });
for (const role of new Set(WHOLE.map(([r]) => r))) {
  await record(role, WHOLE.filter(([r]) => r === role).map(([, a]) => a));
}

const file = {
  note: 'Raw mainnet accounts of the public addresses that readiness.mjs --self-test names, from getMultipleAccounts (base64, finalized). data is base64 of the slice read (null: the whole account). Written by app/scripts/record-authority-fixtures.mjs; on-chain settings can change after recorded_at.',
  recorded_at: new Date().toISOString().slice(0, 10),
  rpc: endpointOrigin(rpc.lastEndpoint() ?? PRIMARY),
  accounts,
};
writeFileSync(OUT, `${JSON.stringify(file, null, 2)}\n`);
console.log(`${Object.keys(accounts).length} accounts in ${rpc.stats.rpc_calls} requests (${rpc.stats.retries} retries, ${rpc.stats.fallbacks} fallbacks)`);
