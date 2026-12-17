import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { CORAL_MULTISIG, LOADER_V4, SQUADS_V3, SQUADS_V4, SYSTEM_PROGRAM, TOKEN_2022_PROGRAM, TOKEN_PROGRAM } from '../../app/src/lib/authority/constants.mjs';
import { coralSignerFromNonce, coralSignerPda, decodeCoral, summarizeCoral } from '../../app/src/lib/authority/coral.mjs';
import { KIND_NOT_CHECKED } from '../../app/src/lib/authority/evidence.mjs';
import { decodeProgramAccount } from '../../app/src/lib/authority/program.mjs';
import { decodeSquadsV3, decodeSquadsV4, summarizeSquadsV3, summarizeSquadsV4, v3AuthorityPda, v4VaultPda } from '../../app/src/lib/authority/squads.mjs';
import { decodeStakePoolHead, depositAuthorityPda } from '../../app/src/lib/authority/stakePool.mjs';
import { createBudget, DATA_SLICES } from '../src/budget.mjs';
import { handleCommand } from '../src/commands.mjs';
import { decodeFingerprint, fingerprint, POOL_PROGRAMS } from '../src/detectors.mjs';
import { baselineReply, refusalReply, REPLIES } from '../src/messages.mjs';
import { kindMemo } from '../src/detectors.mjs';
import { identifyAddress, makeIdentify, makeReadProtocol, PROTOCOL_SLICE, UnreadableError } from '../src/resolve.mjs';
import { createChain } from '../src/rpc.mjs';
import * as store from '../src/store.mjs';
import { bufferAccount, coralMultisig, loaderV4, mint, programAccount, programData, SPL_STAKE_POOL, splMultisig, squadsV4, stakePool, systemAccount, token2022Mint, tokenAccount } from './helpers/accounts.mjs';
import { blockNetwork, createFakeFetch } from './helpers/fake-fetch.mjs';
import { addressOf, createCluster, recordedAccounts, recordedStakePools, rpcRoute, selftestAccounts, sliced } from './helpers/fake-rpc.mjs';
import { createProtocols, listedMultisig } from './helpers/follow.mjs';
import { ADMIN_CHAT, addr, addWatch, freshDb, testConfig } from './helpers/world.mjs';

blockNetwork();

const NOW = Date.UTC(2026, 10, 21, 10, 0, 0);
const MAIN = 'mainnet-accounts.json';
const role = (r) => addressOf(MAIN, r);
const PROGRAM = role('program_vault_authority');
const PROGRAM_DATA = role('program_data_vault_authority');
const MULTISIG = role('squads_v4_multisig');
const VAULT_0 = 'GzFgdRJXmawPhGeBsyRCDLx4jAKPsvbUqoqitzppkzkW';
const LOADER_V4_PROGRAM = addressOf('devnet-accounts.json', 'loader_v4_program');
// The self-test multisigs, read in full from the engine's recording (the Watch recording stops at 170 bytes), and the
// self-test program whose upgrade authority is the Coral signer, with its ProgramData.
const SELFTEST = selftestAccounts();
const V3_MS = role('squads_v3_multisig');
const CORAL_MS = role('multisig_other_program');
const MARINADE = 'MarBmsSgKXdrN1egZf5sqe1TMai9K1rChYNDJgjq7aD';
const MARINADE_PD = decodeProgramAccount(SELFTEST.get(MARINADE).bytes).programData;
const V3_AUTHORITY_1 = 'AeLmXCbPaQHGWRLr2saFsEVfmMNuKnxRAbWCT9P5twgz';
const CORAL_SIGNER = '551FBXSXdhcRDDkdcb3ThDRg84Mwe5Zs6YjJ1EEoyzBp';

const STAKE_POOLS = recordedStakePools();
/** Hand-built stake pool fields, with the manager and the stake deposit authority of the test's choice. */
const poolFields = (extra) => ({ manager: addr('pool-manager'), staker: addr('pool-staker'), validatorList: addr('pool-validators'), reserveStake: addr('pool-reserve'), poolMint: addr('pool-mint'), feeAccount: addr('pool-fees'), ...extra });

/** A hand-built account with its data padded to the 170 bytes the dispatch read asks for (or to its space). */
function padded(account) {
  const length = Math.min(account.space ?? 170, 4096);
  if (account.bytes.length >= length) return account;
  const bytes = new Uint8Array(length);
  bytes.set(account.bytes);
  return { ...account, bytes };
}

// Hand-built accounts for the cases no public recording covers.
const extra = {
  buffer: [addr('buffer'), bufferAccount(addr('buffer-authority'))],
  tokenAccount: [addr('token-account'), tokenAccount({ mint: role('mint_spl_multisig_authorities'), owner: addr('holder') })],
  nonce: [addr('nonce'), systemAccount({ space: 80 })],
  systemWithData: [addr('system-data'), systemAccount({ space: 10 })],
  closedProgram: [addr('closed-program'), programAccount(addr('closed-program-data', 'pda'))],
  closedProgramData: [addr('closed-program-data', 'pda'), null],
  fundedProgram: [addr('funded-program'), programAccount(addr('funded-program-data', 'pda'))],
  fundedProgramData: [addr('funded-program-data', 'pda'), systemAccount({ lamports: 890880 })],
  badProgram: [addr('bad-program'), programAccount(addr('bad-program-data', 'pda'))],
  badProgramData: [addr('bad-program-data', 'pda'), { ...programData({ authority: addr('k'), length: 30 }), space: 30 }],
  finalizedV4: [addr('finalized-v4'), loaderV4({ authority: addr('next-version'), status: 'finalized' })],
  squadsProposal: [addr('squads-proposal'), { owner: SQUADS_V4, executable: false, lamports: 1, space: 120, bytes: new Uint8Array(120).fill(3) }],
  crossMint: [addr('cross-mint'), mint({ mintAuthority: addr('cross-multisig') })],
  crossMultisig: [addr('cross-multisig'), splMultisig({ m: 2, signers: [addr('cross-signer-1'), addr('cross-signer-2'), addr('cross-signer-3')], owner: TOKEN_2022_PROGRAM })],
  vaultMint: [addr('vault-mint'), mint({ mintAuthority: addr('orphan-vault', 'pda'), freezeAuthority: addr('orphan-vault', 'pda') })],
  // A Token-2022 mint whose mint authority is a Token-2022 multisig and whose freeze authority is a key.
  t22Mint: [addr('t22-mint'), token2022Mint({ mintAuthority: addr('t22-multisig'), freezeAuthority: addr('t22-freeze') })],
  t22Multisig: [addr('t22-multisig'), splMultisig({ m: 2, signers: [addr('t22-signer-1'), addr('t22-signer-2'), addr('t22-signer-3')], owner: TOKEN_2022_PROGRAM })],
  t22Freeze: [addr('t22-freeze'), systemAccount()],
  // The most members a 4096-byte read holds, and a config authority.
  bigMultisig: [addr('big-multisig'), squadsV4({ createKey: addr('big-ck'), threshold: 61, configAuthority: addr('big-config'), members: Array.from({ length: 121 }, (_, i) => ({ key: addr(`big-member-${i}`), mask: 7 })) })],
  orphanVault: [addr('orphan-vault', 'pda'), null],
  // Programs whose upgrade authority is authority 1 of the self-test Squads v3 multisig, or the multisig itself.
  v3Program: [addr('v3-program'), programAccount(addr('v3-program-data', 'pda'))],
  v3ProgramData: [addr('v3-program-data', 'pda'), programData({ authority: V3_AUTHORITY_1 })],
  v3SelfProgram: [addr('v3-self-program'), programAccount(addr('v3-self-program-data', 'pda'))],
  v3SelfProgramData: [addr('v3-self-program-data', 'pda'), programData({ authority: V3_MS })],
  // Other accounts of the two multisig programs: a squads-mpl transaction and a Coral transaction.
  v3Transaction: [addr('v3-transaction'), { owner: SQUADS_V3, executable: false, lamports: 1, space: 200, bytes: new Uint8Array(200).fill(5) }],
  // A pool whose manager and staker are vault 0 of the recorded multisig, and whose stake deposit authority is a key;
  // and the other accounts of a stake pool program: a validator list, and one that was never initialized.
  vaultPool: [addr('vault-pool'), stakePool(poolFields({ manager: VAULT_0, staker: VAULT_0, stakeDeposit: addr('pool-deposit-key') }))],
  validatorList: [addr('validator-list'), stakePool(poolFields({ stakeDeposit: addr('pool-deposit-key'), accountType: 2 }))],
  emptyPool: [addr('empty-pool'), { owner: SPL_STAKE_POOL, executable: false, lamports: 1, space: 20, bytes: new Uint8Array(20) }],
  coralTransaction: [addr('coral-transaction'), { owner: CORAL_MULTISIG, executable: false, lamports: 1, space: 300, bytes: new Uint8Array(300).fill(6) }],
};

/** The recorded mainnet accounts, the devnet loader-v4 program and the hand-built ones, behind the public RPCs. */
function world({ env = {} } = {}) {
  const accounts = recordedAccounts(MAIN);
  accounts.set(LOADER_V4_PROGRAM, recordedAccounts('devnet-accounts.json').get(LOADER_V4_PROGRAM));
  for (const [a, acc] of Object.values(extra)) accounts.set(a, acc && padded(acc));
  for (const a of [V3_MS, CORAL_MS, MARINADE, MARINADE_PD]) accounts.set(a, SELFTEST.get(a));
  for (const [a, pool] of STAKE_POOLS) accounts.set(a, pool);
  const cluster = createCluster({ accounts, slot: 469200000 });
  const fetch = createFakeFetch([rpcRoute('https://', cluster)]);
  return { cluster, fetch, env };
}

async function setup(env = {}) {
  const w = world({ env });
  const db = await freshDb();
  const config = testConfig(db, env);
  const identify = async (a) => {
    const chain = createChain(config, createBudget(), {}, { now: NOW, fetch: w.fetch });
    const before = w.cluster.calls.length;
    const result = await identifyAddress(a, chain, db);
    return { result, calls: w.cluster.calls.slice(before) };
  };
  return { ...w, db, config, identify };
}

/** Counts crypto.subtle.digest calls (each PDA derivation hashes at least once) while `fn` runs. */
async function digests(fn) {
  const original = crypto.subtle.digest;
  let n = 0;
  crypto.subtle.digest = function (...args) {
    n++;
    return original.apply(this, args);
  };
  try {
    return { value: await fn(), digests: n };
  } finally {
    crypto.subtle.digest = original;
  }
}

describe('/watch dispatch on recorded accounts', () => {
  it('an upgradeable program: polled at its ProgramData, with a program-derived authority not identified yet', async () => {
    const w = await setup();
    const { value, digests: n } = await digests(() => w.identify(PROGRAM));
    const { result, calls } = value;
    assert.deepEqual(calls.map(([m, p]) => [m, p[0], p[1].dataSlice]), [
      ['getMultipleAccounts', [PROGRAM], { offset: 0, length: 170 }],
      ['getMultipleAccounts', [PROGRAM_DATA], { offset: 0, length: 82 }],
    ]);
    assert.equal(n, 0, 'no derivation');
    const { subject, baselineFacts } = result;
    assert.deepEqual({ ...subject, fp: undefined }, { address: PROGRAM, kind: 'program', poll_address: PROGRAM_DATA, slice: 'head', fp: undefined, slot: 469200000, authority: VAULT_0 });
    assert.equal(decodeFingerprint('program', subject.fp).authority, VAULT_0);
    assert.deepEqual(baselineFacts.authority, { address: VAULT_0, kind: 'pda', controller: { type: 'not_identified' } });
    assert.equal(baselineFacts.loader, 'upgradeable');
    assert.equal(typeof baselineFacts.deploySlot, 'bigint');
    assert.match(baselineReply({ address: PROGRAM, kind: 'program' }, baselineFacts), /Controller: not identified\. If you know the multisig \(Squads v4, Squads v3 or Coral\), send \/watch &lt;multisig&gt;\./);
  });

  it('a Squads v4 multisig: read in full, vaults 0 to 3 derived into controllers, and its summary', async () => {
    const w = await setup();
    const { value, digests: n } = await digests(() => w.identify(MULTISIG));
    const { result, calls } = value;
    assert.equal(calls.length, 2);
    assert.deepEqual(calls[1][1][1].dataSlice, { offset: 0, length: 4096 });
    assert.ok(n >= 4, 'four derivations');
    const vaults = await Promise.all([0, 1, 2, 3].map((i) => v4VaultPda(MULTISIG, i)));
    assert.equal(vaults[0], VAULT_0);
    assert.deepEqual(result.subject.controllers, vaults.map((address, i) => ({ address, level: 'verified', multisig: MULTISIG, multisig_kind: 'squads_v4', vault_index: i })));
    assert.equal(result.subject.slice, 'full');
    assert.equal(result.subject.kind, 'squads_v4');
    assert.deepEqual(result.baselineFacts.vaults, vaults);
    assert.deepEqual(result.baselineFacts.linked, []);
    const d = decodeSquadsV4(w.cluster.accounts.get(MULTISIG));
    assert.deepEqual(result.baselineFacts.summary, { ...summarizeSquadsV4(d), rentCollector: null });
    assert.match(baselineReply({ address: MULTISIG, kind: 'squads_v4' }, result.baselineFacts), /5 of 10 members \(10 can vote; 10 are Ed25519 keys\), time lock 86400 s, no config authority \(verified on-chain\)/);
  });

  it('links in both orders: a program watched after its multisig shows the vault, a multisig watched after the program lists it', async () => {
    const w = await setup();
    const ms = (await w.identify(MULTISIG)).result;
    await addWatch(w.db, 1, MULTISIG, { now: NOW, row: ms.subject, controllers: ms.subject.controllers });
    const program = (await w.identify(PROGRAM)).result;
    assert.equal(program.baselineFacts.authority.controller.type, 'squads_v4_vault');
    assert.equal(program.baselineFacts.authority.controller.vault_index, 0);
    assert.equal(program.baselineFacts.authority.controller.multisig, MULTISIG);
    assert.equal(program.baselineFacts.authority.controller.threshold, 5);
    const text = baselineReply({ address: PROGRAM, kind: 'program' }, program.baselineFacts);
    assert.match(text, new RegExp(`Controller: Squads v4 vault 0 of <code>${MULTISIG}</code> \\(verified on-chain: derived from <code>${MULTISIG}</code>\\)`));

    const other = await setup();
    const p = (await other.identify(PROGRAM)).result;
    await addWatch(other.db, 1, PROGRAM, { now: NOW, row: p.subject });
    const m = (await other.identify(MULTISIG)).result;
    assert.deepEqual(m.baselineFacts.linked, [{ program: PROGRAM, vault_index: 0 }]);
  });

  it('a Squads v3 multisig: read in full, the multisig itself as authority 0 and authorities 1 to 4 derived into controllers, and its summary', async () => {
    const w = await setup();
    const { value, digests: n } = await digests(() => w.identify(V3_MS));
    const { result, calls } = value;
    assert.deepEqual(calls.map(([m, p]) => [m, p[0], p[1].dataSlice]), [
      ['getMultipleAccounts', [V3_MS], { offset: 0, length: 170 }],
      ['getMultipleAccounts', [V3_MS], { offset: 0, length: 4096 }],
    ]);
    assert.ok(n >= 4, 'four derivations');
    const authorities = [V3_MS, ...(await Promise.all([1, 2, 3, 4].map((i) => v3AuthorityPda(V3_MS, i))))];
    assert.equal(authorities[1], V3_AUTHORITY_1, 'the self-test: the Token-2022 upgrade authority is authority 1');
    const { subject, baselineFacts } = result;
    assert.deepEqual({ ...subject, fp: undefined, controllers: undefined }, { address: V3_MS, kind: 'squads_v3', poll_address: V3_MS, slice: 'full', fp: undefined, slot: 469200000, authority: null, controllers: undefined });
    assert.equal(subject.fp, fingerprint('squads_v3', SELFTEST.get(V3_MS)));
    assert.deepEqual(subject.controllers, authorities.map((address, i) => ({ address, level: 'verified', multisig: V3_MS, multisig_kind: 'squads_v3', vault_index: i })));
    const d = decodeSquadsV3(SELFTEST.get(V3_MS));
    assert.deepEqual(baselineFacts.summary, { ...summarizeSquadsV3(d), changeIndex: d.msChangeIndex, externalExecute: false });
    assert.deepEqual(baselineFacts.authorities, authorities);
    assert.deepEqual(baselineFacts.linked, []);
    const text = baselineReply({ address: V3_MS, kind: 'squads_v3' }, baselineFacts);
    assert.match(text, new RegExp(`^<b>Now watching</b> Squads v3 multisig <code>${V3_MS}</code>\\n4 of 6 members \\(6 are Ed25519 keys\\); Squads v3 has no time lock \\(verified on-chain\\)\\n`));
    assert.match(text, new RegExp(`\\nMultisig change index ${d.msChangeIndex}; authority counter \\(authority_index, which add_authority raises\\) 1; execution by keys that are not members: not allowed \\(verified on-chain\\)\\n`));
    assert.doesNotMatch(text, /highest authority index/i, 'squads-mpl does not hold a transaction to the counter');
    // The counter is 1, and a program can still name authority 5 or above as its upgrade authority.
    assert.match(text, /\nWatch derives authorities 1 to 4; a program whose upgrade authority is authority 5 or above of this multisig reads "not identified"\.\n/);
    assert.match(text, new RegExp(`\\nAuthorities 1 to 4: <code>${V3_AUTHORITY_1}</code>, <code>[^<]+</code>, <code>[^<]+</code>, <code>[^<]+</code>; authority 0 is the multisig itself \\(verified on-chain: derived from <code>${V3_MS}</code>\\)\\n`));
  });

  it('links a program to a Squads v3 multisig through authority 1 or the multisig itself, in both orders', async () => {
    const w = await setup();
    const [P1, P0] = [extra.v3Program[0], extra.v3SelfProgram[0]];
    for (const p of [P1, P0]) {
      const found = (await w.identify(p)).result;
      assert.equal(found.baselineFacts.authority.controller.type, 'not_identified', 'nothing to link to yet');
      await addWatch(w.db, 1, p, { now: NOW, row: found.subject });
    }
    const ms = (await w.identify(V3_MS)).result;
    assert.deepEqual(ms.baselineFacts.linked, [{ program: P1, authority_index: 1 }, { program: P0, authority_index: 0 }].sort((a, b) => (a.program < b.program ? -1 : 1)));
    const text = baselineReply({ address: V3_MS, kind: 'squads_v3' }, ms.baselineFacts);
    assert.match(text, new RegExp(`\\nProgram <code>${P1}</code>: its upgrade authority is authority 1 of this multisig, so its watchers now follow this multisig too \\(verified on-chain\\)`));
    assert.match(text, new RegExp(`\\nProgram <code>${P0}</code>: its upgrade authority is this multisig itself \\(authority 0\\), so its watchers now follow this multisig too \\(verified on-chain\\)`));
    await addWatch(w.db, 2, V3_MS, { now: NOW, row: ms.subject, controllers: ms.subject.controllers });
    assert.deepEqual(w.db.peek('SELECT from_subject, to_subject, role FROM follows ORDER BY from_subject'), [P0, P1].sort().map((p) => ({ from_subject: p, to_subject: V3_MS, role: 'upgrade' })));

    const other = await setup();
    const m = (await other.identify(V3_MS)).result;
    await addWatch(other.db, 2, V3_MS, { now: NOW, row: m.subject, controllers: m.subject.controllers });
    const p1 = (await other.identify(P1)).result;
    const d = decodeSquadsV3(SELFTEST.get(V3_MS));
    assert.deepEqual(p1.baselineFacts.authority, { address: V3_AUTHORITY_1, kind: 'pda', controller: { type: 'squads_v3_authority', authority_index: 1, multisig: V3_MS, ...summarizeSquadsV3(d) } });
    assert.match(
      baselineReply({ address: P1, kind: 'program' }, p1.baselineFacts),
      new RegExp(`\\nController: Squads v3 authority 1 of <code>${V3_MS}</code> \\(verified on-chain: derived from <code>${V3_MS}</code>\\)\\n<code>${V3_MS}</code>: 4 of 6 members \\(6 are Ed25519 keys\\); Squads v3 has no time lock \\(verified on-chain\\)\\n`),
    );
    await addWatch(other.db, 1, P1, { now: NOW, row: p1.subject });
    const p0 = (await other.identify(P0)).result;
    assert.equal(p0.baselineFacts.authority.controller.authority_index, 0);
    await addWatch(other.db, 1, P0, { now: NOW, row: p0.subject });
    assert.equal(other.db.peek('SELECT COUNT(*) AS n FROM follows WHERE to_subject = ?1', V3_MS)[0].n, 2);
  });

  it('a Coral multisig: read in full, its signer derived once from the stored nonce, and a watched program linked (the self-test Marinade program)', async () => {
    const w = await setup();
    const program = (await w.identify(MARINADE)).result;
    assert.equal(program.subject.authority, CORAL_SIGNER);
    assert.equal(program.baselineFacts.authority.controller.type, 'not_identified');
    await addWatch(w.db, 1, MARINADE, { now: NOW, row: program.subject });
    const { value, digests: n } = await digests(() => w.identify(CORAL_MS));
    const { result, calls } = value;
    assert.equal(calls.length, 2);
    assert.deepEqual(calls[1][1][1].dataSlice, { offset: 0, length: 4096 });
    assert.equal(n, 1, 'one derivation: createProgramAddress with the stored nonce');
    const d = decodeCoral(SELFTEST.get(CORAL_MS));
    assert.equal(await coralSignerFromNonce(CORAL_MS, d.nonce), CORAL_SIGNER);
    const { subject, baselineFacts } = result;
    assert.equal(subject.kind, 'coral_multisig');
    assert.equal(subject.slice, 'full');
    assert.equal(subject.fp, fingerprint('coral_multisig', SELFTEST.get(CORAL_MS)));
    assert.deepEqual(subject.controllers, [{ address: CORAL_SIGNER, level: 'verified', multisig: CORAL_MS, multisig_kind: 'coral_multisig', vault_index: null }]);
    assert.deepEqual(baselineFacts.summary, { ...summarizeCoral(d), ownerSetSeqno: 1, nonce: 253 });
    assert.equal(baselineFacts.signer, CORAL_SIGNER);
    assert.deepEqual(baselineFacts.linked, [{ program: MARINADE }]);
    const text = baselineReply({ address: CORAL_MS, kind: 'coral_multisig' }, baselineFacts);
    assert.match(text, new RegExp(`^<b>Now watching</b> Coral multisig <code>${CORAL_MS}</code>\\n6 of 13 owners \\(13 are Ed25519 keys\\); Coral has no time lock \\(verified on-chain\\)\\nOwner set sequence number 1 \\(verified on-chain\\)\\n`));
    assert.match(text, new RegExp(`\\nSigner: <code>${CORAL_SIGNER}</code> \\(verified on-chain: derived from <code>${CORAL_MS}</code> and its stored nonce 253\\)\\n`));
    assert.match(text, new RegExp(`\\nProgram <code>${MARINADE}</code>: its upgrade authority is the signer of this multisig, so its watchers now follow this multisig too \\(verified on-chain\\)\\n`));
    await addWatch(w.db, 2, CORAL_MS, { now: NOW, row: subject, controllers: subject.controllers });
    assert.deepEqual(await store.watchersOf(w.db, [CORAL_MS]), [{ chatId: 1, subject: CORAL_MS, via: MARINADE, viaKind: 'program' }, { chatId: 2, subject: CORAL_MS }]);

    const again = (await w.identify(MARINADE)).result;
    assert.deepEqual(again.baselineFacts.authority.controller, { type: 'coral_signer', multisig: CORAL_MS, ...summarizeCoral(d) });
    assert.match(
      baselineReply({ address: MARINADE, kind: 'program' }, again.baselineFacts),
      new RegExp(`\\nController: the signer of Coral multisig <code>${CORAL_MS}</code> \\(verified on-chain: derived from <code>${CORAL_MS}</code> and its stored nonce\\)\\n<code>${CORAL_MS}</code>: 6 of 13 owners`),
    );
  });

  it('a Coral multisig whose stored nonce gives no signer: followed, with no controller row', async () => {
    const w = await setup();
    const ms = addr('coral-no-signer');
    let nonce = 255;
    while ((await coralSignerFromNonce(ms, nonce)) !== null) nonce--;
    w.cluster.accounts.set(ms, padded(coralMultisig({ owners: [addr('cns-1'), addr('cns-2')], threshold: 1, nonce })));
    const { subject, baselineFacts } = (await w.identify(ms)).result;
    assert.equal(subject.kind, 'coral_multisig');
    assert.deepEqual(subject.controllers, []);
    assert.equal(baselineFacts.signer, null);
    assert.match(baselineReply({ address: ms, kind: 'coral_multisig' }, baselineFacts), new RegExp(`\\nSigner: none; the stored nonce ${nonce} gives no program-derived address \\(verified on-chain\\)\\n`));
  });

  it('a Coral multisig whose stored nonce is a lower valid bump: the signer is the one the program signs as, not the highest bump', async () => {
    const w = await setup();
    const ms = addr('coral-lower-nonce');
    const highest = await coralSignerPda(ms);
    let nonce = 255;
    while ((await coralSignerFromNonce(ms, nonce)) !== highest) nonce--;
    do nonce--;
    while ((await coralSignerFromNonce(ms, nonce)) === null);
    const signer = await coralSignerFromNonce(ms, nonce);
    assert.notEqual(signer, highest);
    w.cluster.accounts.set(ms, padded(coralMultisig({ owners: [addr('cln-1'), addr('cln-2')], threshold: 1, nonce })));
    const { subject, baselineFacts } = (await w.identify(ms)).result;
    assert.equal(baselineFacts.signer, signer);
    assert.deepEqual(subject.controllers, [{ address: signer, level: 'verified', multisig: ms, multisig_kind: 'coral_multisig', vault_index: null }]);
  });

  it('a mint whose mint authority is the signer of a watched Coral multisig gets a mint follows edge', async () => {
    const w = await setup();
    const ms = (await w.identify(CORAL_MS)).result;
    await addWatch(w.db, 2, CORAL_MS, { now: NOW, row: ms.subject, controllers: ms.subject.controllers });
    const MINT = addr('coral-signer-mint');
    w.cluster.accounts.set(MINT, padded(mint({ mintAuthority: CORAL_SIGNER })));
    w.cluster.accounts.set(CORAL_SIGNER, null);
    const found = (await w.identify(MINT)).result;
    assert.equal(found.baselineFacts.mintAuthority.controller.type, 'coral_signer');
    assert.deepEqual(found.subject.follows, [{ from: MINT, to: CORAL_MS, role: 'mint' }]);
  });

  it('a stake pool of each of the three programs: read in full, with its manager, staker and stake deposit authority, and at most one derivation', async () => {
    for (const [address, pool] of STAKE_POOLS) {
      const w = await setup();
      const { result, calls } = await w.identify(address);
      assert.deepEqual(calls.map(([m, p]) => [m, p[0], p[1].dataSlice]), [
        ['getMultipleAccounts', [address], { offset: 0, length: 170 }],
        ['getMultipleAccounts', [address], { offset: 0, length: 4096 }],
      ]);
      const d = decodeStakePoolHead(pool.bytes);
      const { subject, baselineFacts } = result;
      assert.deepEqual(subject, { address, kind: 'stake_pool', poll_address: address, slice: 'full', fp: fingerprint('stake_pool', pool), slot: 469200000, authority: null });
      assert.deepEqual([baselineFacts.program, baselineFacts.poolMint], [pool.owner, d.poolMint]);
      assert.deepEqual([baselineFacts.manager.address, baselineFacts.staker.address, baselineFacts.stakeDepositAuthority.address], [d.manager, d.staker, d.stakeDepositAuthority]);
      const isDefault = d.stakeDepositAuthority === (await depositAuthorityPda(pool.owner, address));
      assert.equal(isDefault, pool.owner !== SPL_STAKE_POOL, 'the two Sanctum pools hold the default one, the self-test pool its own');
      assert.deepEqual(baselineFacts.stakeDepositAuthority.controller, isDefault ? { type: 'stake_pool_default', pool: address } : { type: 'not_identified' });
      const text = baselineReply({ address, kind: 'stake_pool' }, baselineFacts);
      assert.match(text, new RegExp(`^<b>Now watching</b> stake pool <code>${address}</code>\\nStake pool program <code>${pool.owner}</code>; pool mint <code>${d.poolMint}</code> \\(verified on-chain\\)\\nManager: <code>${d.manager}</code>, `));
      assert.match(text, new RegExp(`\\nStaker: <code>${d.staker}</code>, `));
      assert.match(text, new RegExp(`\\nStake deposit authority: <code>${d.stakeDepositAuthority}</code>, a program-derived address `));
      assert.match(text, /\nWatch does not follow the SOL deposit authority, the SOL withdraw authority, the manager fee account, /);
      if (isDefault) assert.match(text, new RegExp(`: the stake pool program, which derives this address from the pool as its default stake deposit authority \\(verified on-chain: derived from <code>${address}</code>\\)\\n`));
    }
    assert.deepEqual([...STAKE_POOLS.values()].map((p) => p.owner).sort(), [...POOL_PROGRAMS].sort());
  });

  it('a stake pool read after the curve checks are spent: the default stake deposit authority is still named, the other keys read "not checked"', async () => {
    const pools = [...STAKE_POOLS].filter(([, pool]) => pool.owner !== SPL_STAKE_POOL);
    assert.equal(pools.length, 2, 'the two Sanctum pools hold the default one');
    for (const [address] of pools) {
      const w = await setup();
      const chain = createChain(w.config, createBudget(), {}, { now: NOW, fetch: w.fetch });
      const { baselineFacts } = await identifyAddress(address, chain, w.db, { kinds: kindMemo(createBudget({ curveChecks: 0 })) });
      assert.equal(baselineFacts.manager.kind, KIND_NOT_CHECKED);
      assert.equal(baselineFacts.stakeDepositAuthority.kind, 'pda', 'derived from the pool, so it needs no curve check');
      assert.deepEqual(baselineFacts.stakeDepositAuthority.controller, { type: 'stake_pool_default', pool: address });
    }
  });

  it('a stake pool whose manager and staker are a vault of a watched multisig: linked once per role, with no derivation; a key is never compared with the default', async () => {
    const w = await setup();
    const [POOL] = extra.vaultPool;
    const before = (await w.identify(POOL)).result;
    assert.equal(before.baselineFacts.manager.controller.type, 'not_identified');
    assert.equal(before.subject.follows, undefined);
    const ms = (await w.identify(MULTISIG)).result;
    await addWatch(w.db, 2, MULTISIG, { now: NOW, row: ms.subject, controllers: ms.subject.controllers });
    const { value, digests: n } = await digests(() => w.identify(POOL));
    assert.equal(n, 0, 'the stake deposit authority is a key, so there is nothing to derive');
    const { subject, baselineFacts } = value.result;
    assert.equal(baselineFacts.manager.controller.type, 'squads_v4_vault');
    assert.equal(baselineFacts.stakeDepositAuthority.kind, 'single_key');
    assert.deepEqual(subject.follows, ['manager', 'staker'].map((role) => ({ from: POOL, to: MULTISIG, role })));
    await addWatch(w.db, 1, POOL, { now: NOW, row: subject, follows: subject.follows });
    assert.deepEqual(await store.watchersOf(w.db, [MULTISIG]), [{ chatId: 1, subject: MULTISIG, via: POOL, viaKind: 'stake_pool' }, { chatId: 2, subject: MULTISIG }]);
  });

  it('another account of a stake pool program: a hint to send the pool, and no subject', async () => {
    const w = await setup();
    for (const [a] of [extra.validatorList, extra.emptyPool]) {
      const { refusal } = (await w.identify(a)).result;
      assert.deepEqual(refusal, { code: 'stake_pool_account', owner: SPL_STAKE_POOL });
      assert.match(refusalReply(refusal, a), new RegExp(`^<code>${a}</code> belongs to stake pool program <code>${SPL_STAKE_POOL}</code> but is not a stake pool \\(verified on-chain\\)\\. Send the address of the pool: /watch &lt;stake pool&gt;\\.\\n`));
    }
  });

  it('a multisig or a stake pool that the second read does not find: "try again", not a statement about what it is', async () => {
    const w = await setup();
    const pool = [...STAKE_POOLS].at(-1)[0];
    const read = w.cluster.answer;
    // Each second read comes from a node that has not seen the account yet.
    w.cluster.answer = (method, params) => {
      if (params[1].dataSlice.length === 170) return read(method, params);
      const now = new Map(w.cluster.accounts);
      for (const a of params[0]) w.cluster.accounts.set(a, null);
      const reply = read(method, params);
      w.cluster.accounts = now;
      return reply;
    };
    for (const [address, what] of [[MULTISIG, 'Squads v4 multisig'], [V3_MS, 'Squads v3 multisig'], [CORAL_MS, 'Coral multisig'], [role('spl_multisig'), 'SPL Token multisig'], [pool, 'stake pool']])
      await assert.rejects(w.identify(address), (e) => e instanceof UnreadableError && e.message === `${what} was not found by the second read`, what);
    const deps = { db: w.db, config: w.config, now: NOW, api: async () => ({ ok: true }), identify: makeIdentify({ db: w.db, config: w.config, now: NOW, fetch: w.fetch }) };
    const reply = await handleCommand({ kind: 'command', chatId: ADMIN_CHAT, chatType: 'private', fromId: ADMIN_CHAT, senderChat: null, messageId: 1, command: 'watch', args: [MULTISIG], addressed: false, target: null }, deps);
    assert.equal(reply.text, REPLIES.readFailed());
    assert.equal(w.db.peek('SELECT COUNT(*) AS n FROM subjects')[0].n, 0);
  });

  it('a mint whose authorities are SPL Token multisigs: both read in one call', async () => {
    const w = await setup();
    const { result, calls } = await w.identify(role('mint_spl_multisig_authorities'));
    assert.equal(calls.length, 2);
    assert.deepEqual(calls[1][1][0].sort(), [role('spl_multisig'), role('spl_multisig_2')].sort());
    assert.deepEqual(calls[1][1][1].dataSlice, { offset: 0, length: 355 });
    const { subject, baselineFacts } = result;
    assert.equal(subject.kind, 'mint');
    assert.equal(subject.slice, 'head');
    assert.equal(baselineFacts.tokenProgram, 'token');
    for (const a of [baselineFacts.mintAuthority, baselineFacts.freezeAuthority]) {
      assert.equal(a.kind.type, 'spl_token');
      assert.equal(a.kind.m, 2);
      assert.equal(a.kind.n, 4);
    }
    assert.equal(subject.fp, fingerprint('mint', { ...w.cluster.accounts.get(role('mint_spl_multisig_authorities')) }));
    assert.match(baselineReply({ address: subject.address, kind: 'mint' }, baselineFacts), /Mint authority: <code>[^<]+<\/code>, SPL Token multisig, 2 of 4 signers; 4 of them Ed25519 keys \(verified on-chain\)/);
  });

  it('a mint whose authority is a program-derived address, and a Token-2022 mint with a Token-2022 multisig', async () => {
    const w = await setup();
    const pda = (await w.identify(role('mint_pda_authority'))).result.baselineFacts;
    assert.deepEqual(pda.mintAuthority, { address: role('pda_mint_authority'), kind: 'pda', controller: { type: 'not_identified' } });
    assert.equal(pda.freezeAuthority, null);
    const t22 = (await w.identify(extra.t22Mint[0])).result;
    assert.equal(t22.baselineFacts.tokenProgram, 'token_2022');
    assert.equal(t22.baselineFacts.mintAuthority.kind.type, 'spl_token');
    assert.equal(t22.baselineFacts.freezeAuthority.kind, 'single_key');
    assert.match(baselineReply({ address: t22.subject.address, kind: 'mint' }, t22.baselineFacts), /Token-2022 extension authorities are not followed by Watch v0\.1; Scan shows them\./);
  });

  it('a mint whose authority is an SPL Token multisig of the other token program: a plain address, since only its own program honors it', async () => {
    const w = await setup();
    const facts = (await w.identify(extra.crossMint[0])).result.baselineFacts;
    assert.equal(facts.tokenProgram, 'token');
    assert.deepEqual(facts.mintAuthority, { address: extra.crossMultisig[0], kind: 'single_key' });
  });

  it('a mint whose authorities are vaults of a multisig nobody watches: named, not linked, with the hint to watch it', async () => {
    const w = await setup();
    const MS = addr('orphan-multisig');
    await store.commitTick(w.db, { controllerUpdates: [{ address: extra.orphanVault[0], level: 'verified', multisig: MS, vault_index: 2 }], now: NOW });
    const { subject, baselineFacts } = (await w.identify(extra.vaultMint[0])).result;
    assert.deepEqual(baselineFacts.mintAuthority.controller, { type: 'squads_v4_vault', vault_index: 2, multisig: MS, followed: false });
    assert.equal(subject.follows, undefined, 'no edge to a multisig Watch does not read');
    assert.match(baselineReply({ address: subject.address, kind: 'mint' }, baselineFacts), new RegExp(`Watch does not follow <code>${MS}</code> now\\.`));
  });

  it('a Squads v4 multisig of 121 members: at most 40 curve checks, the config authority first, the rest "not checked"', async () => {
    const w = await setup();
    const chain = createChain(w.config, createBudget(), {}, { now: NOW, fetch: w.fetch });
    const budget = createBudget();
    const { baselineFacts } = await identifyAddress(extra.bigMultisig[0], chain, w.db, { kinds: kindMemo(budget) });
    const s = baselineFacts.summary;
    assert.equal(budget.curvesLeft(), 0, '40 checks, no more');
    assert.equal(s.config_authority.kind, 'single_key');
    assert.deepEqual(s.member_kinds, { single_key: 39, pda: 0, burned: 0, not_checked: 82 });
    assert.match(baselineReply({ address: extra.bigMultisig[0], kind: 'squads_v4' }, baselineFacts), /61 of 121 members \(121 can vote; 39 are Ed25519 keys, 82 not checked\), time lock 0 s, config authority /);
  });

  it('a loader-v4 program is followed unless finalized', async () => {
    const w = await setup();
    const { result, calls } = await w.identify(LOADER_V4_PROGRAM);
    assert.equal(calls.length, 1);
    assert.equal(result.subject.kind, 'program_v4');
    assert.equal(result.subject.poll_address, LOADER_V4_PROGRAM);
    assert.equal(result.baselineFacts.status, 'deployed');
    assert.equal(decodeFingerprint('program_v4', result.subject.fp).owner, LOADER_V4);
    assert.deepEqual((await w.identify(extra.finalizedV4[0])).result, { refusal: { code: 'finalized_v4' } });
  });

  it('gives facts or a hint, and no subject, for everything else', async () => {
    const w = await setup();
    const refusal = async (a) => (await w.identify(a)).result.refusal;
    assert.deepEqual(await refusal(role('immutable_loader_program')), { code: 'immutable_program', loader: 'BPF loader 2' });
    assert.deepEqual(await refusal(role('builtin_program')), { code: 'builtin' });
    assert.deepEqual(await refusal(PROGRAM_DATA), { code: 'program_data' });
    assert.deepEqual(await refusal(extra.buffer[0]), { code: 'buffer' });
    assert.deepEqual(await refusal(extra.tokenAccount[0]), { code: 'token_account', mint: role('mint_spl_multisig_authorities') });
    assert.deepEqual(await refusal(extra.nonce[0]), { code: 'nonce' });
    assert.deepEqual(await refusal(extra.systemWithData[0]), { code: 'not_followed', owner: SYSTEM_PROGRAM });
    assert.deepEqual(await refusal(extra.squadsProposal[0]), { code: 'not_followed', owner: SQUADS_V4 });
    assert.deepEqual(await refusal(extra.v3Transaction[0]), { code: 'not_followed', owner: SQUADS_V3 });
    assert.deepEqual(await refusal(extra.coralTransaction[0]), { code: 'not_followed', owner: CORAL_MULTISIG });
    assert.deepEqual(await refusal(extra.closedProgram[0]), { code: 'closed_program', programData: extra.closedProgramData[0] });
    assert.deepEqual(await refusal(extra.fundedProgram[0]), { code: 'closed_program', programData: extra.fundedProgramData[0] }, 'a closed ProgramData address funded since');
    const spl = await refusal(role('spl_multisig'));
    assert.equal(spl.code, 'spl_multisig');
    assert.equal(spl.summary.m, 2);
    for (const r of [await refusal(PROGRAM_DATA), spl, await refusal(role('builtin_program'))]) assert.ok(refusalReply(r, PROGRAM).length > 0);
  });

  it('a wallet: a System account without data, or no account yet', async () => {
    const w = await setup();
    const wallet = (await w.identify(role('wallet_system_account'))).result;
    assert.deepEqual({ ...wallet.subject, fp: undefined }, { address: role('wallet_system_account'), kind: 'wallet', poll_address: role('wallet_system_account'), slice: 'head', fp: undefined, slot: 469200000, authority: null });
    assert.deepEqual(decodeFingerprint('wallet', wallet.subject.fp), { exists: true, owner: SYSTEM_PROGRAM, space: 0, executable: false });
    const none = (await w.identify(role('no_account'))).result;
    assert.equal(none.subject.fp, '-');
    assert.deepEqual(none.baselineFacts, { exists: false, slot: 469200000 });
  });

  it('refuses without a read an address that is not one, a small-order point or a runtime program', async () => {
    const w = await setup();
    for (const a of ['not-an-address', '11111111111111111111111111111111', TOKEN_PROGRAM, 'Vote111111111111111111111111111111111111111']) {
      assert.deepEqual((await w.identify(a)).result, { refusal: { code: 'nothing' } }, a);
    }
    assert.equal(w.cluster.calls.length, 0);
  });

  it('throws on a ProgramData that does not decode, so /watch answers "try again"', async () => {
    const w = await setup();
    await assert.rejects(w.identify(extra.badProgram[0]), UnreadableError);
  });
});

describe('/follow reads a protocol', () => {
  const V4 = listedMultisig('listed-v4');
  const V3 = listedMultisig('listed-v3', 'squads_v3');
  const CORAL = listedMultisig('listed-coral', 'coral_multisig');

  it('takes 12 programs and a stake pool from one RPC call, with no derivation and no curve check, and counts its Helius credit', async () => {
    const labels = Array.from({ length: 12 }, (_, i) => `big-${i}`);
    const p = createProtocols({ programs: Object.fromEntries(labels.map((l, i) => [l, [V4, V3][i % 2].signers[i % 4]])), pools: { pool: { manager: CORAL.signers[0] } }, multisigs: [V4, V3, CORAL], protocols: { big: [...labels, 'pool'] } });
    const cluster = createCluster({ accounts: p.accounts, slot: 469200000 });
    const db = await freshDb();
    const config = testConfig(db, { HELIUS_API_KEY: 'test-key' });
    const readProtocol = makeReadProtocol({ db, config, now: NOW, fetch: createFakeFetch([rpcRoute('https://', cluster)]) });
    const { value: read, digests: hashed } = await digests(() => readProtocol(p.list.protocols.big, p.list));
    assert.equal(hashed, 0);
    assert.deepEqual(cluster.calls.map(([method, [addresses, { dataSlice }]]) => [method, addresses.length, dataSlice]), [['getMultipleAccounts', 25, PROTOCOL_SLICE]]);
    assert.equal((await store.getMeta(db, ['rpc_credits'])).rpc_credits, '1');
    assert.deepEqual(read.subjects, p.addresses('big'));
    assert.deepEqual([read.left, read.slot], [[], 469200000]);
    assert.deepEqual(read.rows.map((r) => r.kind), [...Array(12).fill('program'), 'stake_pool', 'squads_v4', 'squads_v3', 'coral_multisig']);
    assert.deepEqual(read.controllers.map((c) => [c.address, c.multisig, c.multisig_kind, c.vault_index]), [
      ...V4.signers.map((s, i) => [s, V4.address, 'squads_v4', i]),
      ...V3.signers.map((s, i) => [s, V3.address, 'squads_v3', i]),
      [CORAL.signers[0], CORAL.address, 'coral_multisig', null],
    ]);
  });

  it('takes the authority the accounts name now, not the one the list was built from', async () => {
    const p = createProtocols({ programs: { moved: V4.signers[0], other: V3.signers[0] }, multisigs: [V4, V3], protocols: { one: ['moved', 'other'] } });
    p.setAuthority('moved', addr('new-key'));
    p.accounts.set(p.at('other'), loaderV4({ authority: V4.signers[1] }));
    const read = await p.read('one');
    assert.deepEqual(read.edges, [{ from: p.at('moved'), role: 'upgrade', authority: addr('new-key'), slot: 1000 }, { from: p.at('other'), role: 'upgrade', authority: V4.signers[1], slot: 1000 }]);
    assert.deepEqual(read.rows.map((r) => [r.address, r.kind, r.poll_address]), [
      [p.at('moved'), 'program', p.list.programData[p.at('moved')]],
      [p.at('other'), 'program_v4', p.at('other')],
      [V4.address, 'squads_v4', V4.address],
    ]);
  });

  it('reads once more what the first reply lacks, and takes the state and the slot of that read', async () => {
    const p = createProtocols({ programs: { fine: V4.signers[0], late: V4.signers[0], final: addr('k') }, pools: { pool: {} }, multisigs: [V4], protocols: { one: ['fine', 'late', 'final', 'pool'] } });
    p.setAuthority('final', null);
    const lateData = p.list.programData[p.at('late')];
    const { getMultiple } = p.chain.mainnet;
    p.chain.mainnet.getMultiple = async (addresses, options) => {
      const { slot, accounts } = await getMultiple(addresses, options);
      return p.chain.reads.length > 1 ? { slot: slot + 3, accounts } : { slot, accounts: accounts.map((a, i) => ([lateData, p.at('pool')].includes(addresses[i]) ? null : a)) };
    };
    const read = await p.read('one');
    assert.deepEqual(p.chain.reads[1], [p.at('late'), lateData, p.at('pool')], 'what the first call found is not read again');
    assert.deepEqual(read.rows.map((r) => [r.address, r.slot]), [[p.at('fine'), 1000], [p.at('late'), 1003], [p.at('pool'), 1003], [V4.address, null]]);
    assert.deepEqual([...new Set(read.edges.map((e) => e.slot))], [1000, 1003]);
    assert.deepEqual([read.left, read.slot], [[{ address: p.at('final'), why: 'fixed' }], 1000]);
  });

  it('leaves out, with the reason, a program no key can change and an address that holds no stake pool', async () => {
    const programs = Object.fromEntries(['fine', 'final', 'closed', 'funded', 'finalized-v4', 'gone'].map((l) => [l, addr('some-key')]));
    const p = createProtocols({ programs, pools: { 'fine-pool': {}, validators: { accountType: 2 }, 'gone-pool': {}, 'other-pool': {} }, protocols: { mixed: [...Object.keys(programs), 'fine-pool', 'validators', 'gone-pool', 'other-pool'] } });
    const dataOf = (label) => p.list.programData[p.at(label)];
    p.setAuthority('final', null);
    p.accounts.set(dataOf('closed'), null);
    p.accounts.set(dataOf('funded'), systemAccount({ lamports: 890880 }));
    p.accounts.set(p.at('finalized-v4'), loaderV4({ authority: addr('next-version'), status: 'finalized' }));
    for (const a of [p.at('gone'), dataOf('gone'), p.at('gone-pool')]) p.accounts.set(a, null);
    p.accounts.set(p.at('other-pool'), systemAccount());
    const read = await p.read('mixed');
    assert.deepEqual(read.subjects, [p.at('fine'), p.at('fine-pool')]);
    assert.deepEqual(read.rows.map((r) => r.address), read.subjects);
    assert.deepEqual([...new Set(read.edges.map((e) => e.from))], read.subjects);
    assert.deepEqual(p.chain.reads[1], [...['closed', 'gone'].flatMap((l) => [p.at(l), dataOf(l)]), p.at('gone-pool')]);
    assert.deepEqual(read.left, [
      ...['final', 'closed', 'funded', 'finalized-v4', 'gone'].map((l) => ({ address: p.at(l), why: 'fixed' })),
      ...['validators', 'gone-pool', 'other-pool'].map((l) => ({ address: p.at(l), why: 'no_pool' })),
    ]);
  });

  it('throws when one account alone does not decode: a follow is added whole or not at all', async () => {
    const p = createProtocols({ programs: { fine: addr('some-key'), bad: addr('some-key') }, protocols: { one: ['fine', 'bad'] } });
    p.accounts.set(p.list.programData[p.at('bad')], { ...programData({ authority: addr('k'), length: 30 }), space: 30 });
    await assert.rejects(p.read('one'), UnreadableError);
    p.setAuthority('bad', addr('some-key'));
    p.accounts.set(p.at('bad'), loaderV4({ authority: addr('k'), status: 9n }));
    await assert.rejects(p.read('one'), UnreadableError);
  });

  it('keeps the fingerprints the next tick makes from its own slices, on recorded accounts', () => {
    const accounts = recordedAccounts(MAIN);
    const same = (kind, account, slice) => {
      const followed = fingerprint(kind, sliced(account, PROTOCOL_SLICE.length));
      assert.ok(followed);
      assert.equal(followed, fingerprint(kind, sliced(account, DATA_SLICES[slice].length)), `${kind} ${account.role}`);
    };
    for (const account of [accounts.get(PROGRAM_DATA), SELFTEST.get(MARINADE_PD)]) same('program', account, 'head');
    same('program_v4', recordedAccounts('devnet-accounts.json').get(LOADER_V4_PROGRAM), 'head');
    for (const pool of STAKE_POOLS.values()) same('stake_pool', pool, 'full');
  });
});

describe('/watch end to end', () => {
  it('identifies through the chain the tick chose, counts the Helius credits, and links the program to the multisig', async () => {
    const w = world();
    const db = await freshDb();
    const config = testConfig(db, { HELIUS_API_KEY: 'test-key' });
    const deps = (now) => ({ db, config, now, api: async () => ({ ok: true }), identify: makeIdentify({ db, config, now, fetch: w.fetch }), decodeFingerprint });
    const cmd = (text, now) => handleCommand({ kind: 'command', chatId: ADMIN_CHAT, chatType: 'private', fromId: ADMIN_CHAT, senderChat: null, messageId: 1, command: 'watch', args: [text], addressed: false, target: null }, deps(now));
    const ms = await cmd(MULTISIG, NOW);
    assert.match(ms.text, /^<b>Now watching<\/b> Squads v4 multisig/);
    const program = await cmd(PROGRAM, NOW + 61000);
    assert.match(program.text, /Controller: Squads v4 vault 0 of/);
    const meta = await store.getMeta(db, ['rpc_credits', 'rpc_day']);
    assert.equal(meta.rpc_credits, '4', 'two reads for each /watch, all on Helius');
    assert.deepEqual(db.peek('SELECT from_subject, to_subject, role FROM follows'), [{ from_subject: PROGRAM, to_subject: MULTISIG, role: 'upgrade' }]);
    assert.equal(db.peek("SELECT COUNT(*) AS n FROM controllers WHERE level = 'verified'")[0].n, 4);
    const list = await handleCommand({ kind: 'command', chatId: ADMIN_CHAT, chatType: 'private', fromId: ADMIN_CHAT, senderChat: null, messageId: 2, command: 'list', args: [], addressed: false, target: null }, deps(NOW + 122000));
    assert.match(list.text, new RegExp(`Program <code>${PROGRAM}</code>: last deployed at slot \\d+; upgrade authority <code>${VAULT_0}</code>`));
    assert.match(list.text, /Squads v4 multisig <code>[^<]+<\/code>: 5 of 10 members, time lock 86400 s; no config authority/);
  });

  it('follows a Squads v3 and a Coral multisig through /watch, and lists them with their facts', async () => {
    const w = world();
    const db = await freshDb();
    const config = testConfig(db, { HELIUS_API_KEY: 'test-key' });
    const deps = (now) => ({ db, config, now, api: async () => ({ ok: true }), identify: makeIdentify({ db, config, now, fetch: w.fetch }), decodeFingerprint });
    const cmd = (command, args, now) => handleCommand({ kind: 'command', chatId: ADMIN_CHAT, chatType: 'private', fromId: ADMIN_CHAT, senderChat: null, messageId: 1, command, args, addressed: false, target: null }, deps(now));
    assert.match((await cmd('watch', [MARINADE], NOW)).text, /Controller: not identified\./);
    assert.match((await cmd('watch', [CORAL_MS], NOW + 61000)).text, new RegExp(`^<b>Now watching</b> Coral multisig <code>${CORAL_MS}</code>`));
    assert.match((await cmd('watch', [V3_MS], NOW + 122000)).text, new RegExp(`^<b>Now watching</b> Squads v3 multisig <code>${V3_MS}</code>`));
    assert.deepEqual(db.peek('SELECT from_subject, to_subject, role FROM follows'), [{ from_subject: MARINADE, to_subject: CORAL_MS, role: 'upgrade' }]);
    assert.deepEqual(db.peek('SELECT multisig_kind, COUNT(*) AS n FROM controllers GROUP BY multisig_kind ORDER BY multisig_kind'), [{ multisig_kind: 'coral_multisig', n: 1 }, { multisig_kind: 'squads_v3', n: 5 }]);
    assert.deepEqual(db.peek('SELECT address, kind, slice FROM subjects ORDER BY kind'), [
      { address: CORAL_MS, kind: 'coral_multisig', slice: 'full' },
      { address: MARINADE, kind: 'program', slice: 'head' },
      { address: V3_MS, kind: 'squads_v3', slice: 'full' },
    ]);
    assert.equal((await store.getMeta(db, ['count_full'])).count_full, '2');
    const list = (await cmd('list', [], NOW + 183000)).text;
    assert.match(list, new RegExp(`Coral multisig <code>${CORAL_MS}</code>: 6 of 13 owners; owner set sequence number 1; no change seen since slot \\d+ \\(verified on-chain\\)`));
    assert.match(list, new RegExp(`Squads v3 multisig <code>${V3_MS}</code>: 4 of 6 members; multisig change index \\d+; no change seen since slot \\d+ \\(verified on-chain\\)`));
  });

  it('follows a stake pool through /watch, and lists it with its three authorities', async () => {
    const w = world();
    const db = await freshDb();
    const config = testConfig(db);
    const deps = (now) => ({ db, config, now, api: async () => ({ ok: true }), identify: makeIdentify({ db, config, now, fetch: w.fetch }), decodeFingerprint });
    const cmd = (command, args, now) => handleCommand({ kind: 'command', chatId: ADMIN_CHAT, chatType: 'private', fromId: ADMIN_CHAT, senderChat: null, messageId: 1, command, args, addressed: false, target: null }, deps(now));
    const [address, pool] = [...STAKE_POOLS].at(-1);
    const d = decodeStakePoolHead(pool.bytes);
    assert.match((await cmd('watch', [address], NOW)).text, new RegExp(`^<b>Now watching</b> stake pool <code>${address}</code>`));
    assert.deepEqual(db.peek('SELECT address, kind, slice, authority FROM subjects'), [{ address, kind: 'stake_pool', slice: 'full', authority: null }]);
    assert.equal((await store.getMeta(db, ['count_full'])).count_full, '1');
    const list = (await cmd('list', [], NOW + 61000)).text;
    assert.ok(list.includes(`Stake pool <code>${address}</code>: manager <code>${d.manager}</code>; staker <code>${d.staker}</code>; stake deposit authority <code>${d.stakeDepositAuthority}</code>; no change seen since slot 469200000 (verified on-chain)`), list);
    assert.match((await cmd('unwatch', [address], NOW + 122000)).text, /^Stopped watching/);
    assert.equal(db.peek('SELECT COUNT(*) AS n FROM subjects')[0].n, 0);
  });

  it('reads the public RPCs once the tick has moved off Helius', async () => {
    const accounts = recordedAccounts(MAIN);
    const helius = createCluster({ accounts, slot: 1 });
    const pub = createCluster({ accounts, slot: 1 });
    const fetch = createFakeFetch([rpcRoute('https://mainnet.helius-rpc.com/', helius), rpcRoute('https://solana-mainnet.gateway.tatum.io', pub)]);
    const db = await freshDb();
    const config = testConfig(db, { HELIUS_API_KEY: 'test-key', DAILY_CREDIT_CAP: '100' });
    await store.setMeta(db, { rpc_day: String(store.dayOf(NOW)), rpc_credits: '100', rpc_mode: 'public' });
    const result = await makeIdentify({ db, config, now: NOW, fetch })(role('wallet_system_account'));
    assert.equal(result.subject.kind, 'wallet');
    assert.equal(helius.calls.length, 0);
    assert.equal(pub.calls.length, 1);
    assert.equal((await store.getMeta(db, ['rpc_credits'])).rpc_credits, '100');
  });
});
