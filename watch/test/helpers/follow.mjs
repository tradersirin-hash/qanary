// Protocols of synthetic addresses for the tests of /follow: a list in the shape of followList.mjs, the accounts behind it,
// and the read of one protocol as resolve.readProtocol makes it.

import { readProtocol } from '../../src/resolve.mjs';
import { coralMultisig, programAccount, programData, squadsV3, squadsV4, stakePool } from './accounts.mjs';
import { addr } from './world.mjs';

const pda = (label) => addr(label, 'pda');

/** A multisig as followList.mjs holds it, under its address, with the addresses it signs with in index order. */
export function listedMultisig(label, kind = 'squads_v4') {
  const address = kind === 'squads_v3' ? pda(label) : addr(label);
  const signers = {
    squads_v4: () => [0, 1, 2, 3].map((i) => pda(`${label}-vault-${i}`)),
    squads_v3: () => [address, ...[1, 2, 3, 4].map((i) => pda(`${label}-authority-${i}`))],
    coral_multisig: () => [pda(`${label}-signer`)],
  };
  return { address, kind, signers: signers[kind]() };
}

/** A stake pool account with these authorities; the other fields do not matter to a follow. */
export const poolAccount = ({ manager = addr('pool-manager'), staker = addr('pool-staker'), stakeDeposit = pda('pool-deposit'), ...rest } = {}) =>
  stakePool({ manager, staker, stakeDeposit, validatorList: addr('pool-validators'), reserveStake: addr('pool-reserve'), poolMint: addr('pool-mint'), feeAccount: addr('pool-fees'), ...rest });

/** What readProtocol reads `accounts` (a Map) through: a chain whose `reads` lists the addresses of each call. */
export function chainOf(accounts) {
  const reads = [];
  return {
    reads,
    mainnet: {
      getMultiple: async (addresses, { dataSlice: { offset, length } }) => {
        reads.push(addresses);
        return { slot: 1000, accounts: addresses.map((a) => accounts.get(a) ?? null).map((acc) => acc && { ...acc, bytes: acc.bytes.subarray(offset, offset + length) }) };
      },
    },
  };
}

const MEMBERS = ['listed-member-1', 'listed-member-2', 'listed-member-3'];
const MULTISIG_ACCOUNTS = {
  squads_v4: () => squadsV4({ createKey: addr('listed-create-key'), threshold: 2, members: MEMBERS.map((m) => ({ key: addr(m), mask: 7 })) }),
  squads_v3: () => squadsV3({ createKey: addr('listed-create-key'), threshold: 2, keys: MEMBERS.map((m) => addr(m)) }),
  coral_multisig: () => coralMultisig({ owners: MEMBERS.map((m) => addr(m)), threshold: 2 }),
};

/** Accounts for every address of `list`: each multisig of the list is in turn the upgrade authority of a program, and in
 *  turn the manager of a stake pool. */
export function listedAccounts(list) {
  const accounts = new Map(Object.entries(list.multisigs).map(([address, { kind }]) => [address, MULTISIG_ACCOUNTS[kind]()]));
  const signers = Object.values(list.multisigs).map((m) => m.signers[0]);
  Object.entries(list.programData).forEach(([program, data], i) => accounts.set(program, programAccount(data)).set(data, programData({ authority: signers[i % signers.length], length: 200 })));
  [...new Set(Object.values(list.protocols).flatMap((p) => p.pools))].forEach((pool, i) => accounts.set(pool, poolAccount({ manager: signers[i % signers.length] })));
  return accounts;
}

/**
 * A list and its accounts. `programs` is { label: upgrade authority }, `pools` { label: poolAccount fields }, `protocols`
 * { slug: [labels] }; a protocol is named after its slug ("proto-a" is "Proto A"), and an address after its label (at).
 * Returns { list, accounts (Map, to change the chain with), chain (chainOf), at, addresses(slug),
 * setAuthority(label, authority), read(slug) }.
 */
export function createProtocols({ programs = {}, pools = {}, multisigs = [], protocols }) {
  const at = (label) => addr(label);
  const dataOf = (label) => pda(`${label}-data`);
  const accounts = new Map();
  const setAuthority = (label, authority, slot = 100n) => accounts.set(dataOf(label), programData({ authority, slot, length: 200 }));
  for (const [label, authority] of Object.entries(programs)) {
    accounts.set(at(label), programAccount(dataOf(label)));
    setAuthority(label, authority);
  }
  for (const [label, fields] of Object.entries(pools)) accounts.set(at(label), poolAccount(fields));
  const name = (slug) => slug.split('-').map((w) => w[0].toUpperCase() + w.slice(1)).join(' ');
  const entry = (labels) => (kinds) => labels.filter((l) => Object.hasOwn(kinds, l)).map(at);
  const list = {
    date: '7 November 2026',
    protocols: Object.fromEntries(Object.entries(protocols).map(([slug, labels]) => [slug, { name: name(slug), programs: entry(labels)(programs), pools: entry(labels)(pools) }])),
    programData: Object.fromEntries(Object.keys(programs).map((label) => [at(label), dataOf(label)])),
    multisigs: Object.fromEntries(multisigs.map(({ address, kind, signers }) => [address, { kind, signers }])),
  };
  const chain = chainOf(accounts);
  return {
    list,
    accounts,
    chain,
    at,
    setAuthority,
    addresses: (slug) => [...list.protocols[slug].programs, ...list.protocols[slug].pools],
    read: (slug) => readProtocol(list.protocols[slug], list, chain),
  };
}
