import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { CORAL_MULTISIG, LOADER_V4, SQUADS_V3, SQUADS_V4, SYSTEM_PROGRAM, TOKEN_2022_PROGRAM, TOKEN_PROGRAM } from '../../app/src/lib/authority/constants.mjs';
import { decodeSquadsV4, summarizeSquadsV4, v4VaultPda } from '../../app/src/lib/authority/squads.mjs';
import { createBudget } from '../src/budget.mjs';
import { handleCommand } from '../src/commands.mjs';
import { decodeFingerprint, fingerprint } from '../src/detectors.mjs';
import { baselineReply, refusalReply } from '../src/messages.mjs';
import { kindMemo } from '../src/detectors.mjs';
import { identifyAddress, makeIdentify, UnreadableError } from '../src/resolve.mjs';
import { createChain } from '../src/rpc.mjs';
import * as store from '../src/store.mjs';
import { bufferAccount, loaderV4, mint, programAccount, programData, splMultisig, squadsV4, systemAccount, token2022Mint, tokenAccount } from './helpers/accounts.mjs';
import { blockNetwork, createFakeFetch } from './helpers/fake-fetch.mjs';
import { addressOf, createCluster, recordedAccounts, rpcRoute } from './helpers/fake-rpc.mjs';
import { ADMIN_CHAT, addr, freshDb, testConfig } from './helpers/world.mjs';

blockNetwork();

const NOW = Date.UTC(2026, 10, 21, 10, 0, 0);
const MAIN = 'mainnet-accounts.json';
const role = (r) => addressOf(MAIN, r);
const PROGRAM = role('program_vault_authority');
const PROGRAM_DATA = role('program_data_vault_authority');
const MULTISIG = role('squads_v4_multisig');
const VAULT_0 = 'GzFgdRJXmawPhGeBsyRCDLx4jAKPsvbUqoqitzppkzkW';
const LOADER_V4_PROGRAM = addressOf('devnet-accounts.json', 'loader_v4_program');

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
};

/** The recorded mainnet accounts, the devnet loader-v4 program and the hand-built ones, behind the public RPCs. */
function world({ env = {} } = {}) {
  const accounts = recordedAccounts(MAIN);
  accounts.set(LOADER_V4_PROGRAM, recordedAccounts('devnet-accounts.json').get(LOADER_V4_PROGRAM));
  for (const [a, acc] of Object.values(extra)) accounts.set(a, acc && padded(acc));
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
    assert.deepEqual(result.subject.controllers, vaults.map((address, i) => ({ address, level: 'verified', multisig: MULTISIG, vault_index: i })));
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
    await store.addWatch(w.db, 1, MULTISIG, { now: NOW, row: ms.subject, controllers: ms.subject.controllers });
    const program = (await w.identify(PROGRAM)).result;
    assert.equal(program.baselineFacts.authority.controller.type, 'squads_v4_vault');
    assert.equal(program.baselineFacts.authority.controller.vault_index, 0);
    assert.equal(program.baselineFacts.authority.controller.multisig, MULTISIG);
    assert.equal(program.baselineFacts.authority.controller.threshold, 5);
    const text = baselineReply({ address: PROGRAM, kind: 'program' }, program.baselineFacts);
    assert.match(text, new RegExp(`Controller: Squads v4 vault 0 of <code>${MULTISIG}</code> \\(verified on-chain: derived from <code>${MULTISIG}</code>\\)`));

    const other = await setup();
    const p = (await other.identify(PROGRAM)).result;
    await store.addWatch(other.db, 1, PROGRAM, { now: NOW, row: p.subject });
    const m = (await other.identify(MULTISIG)).result;
    assert.deepEqual(m.baselineFacts.linked, [{ program: PROGRAM, vault_index: 0 }]);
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
    assert.deepEqual(await refusal(role('squads_v3_multisig')), { code: 'not_followed', owner: SQUADS_V3 });
    assert.deepEqual(await refusal(role('multisig_other_program')), { code: 'not_followed', owner: CORAL_MULTISIG });
    assert.deepEqual(await refusal(extra.squadsProposal[0]), { code: 'not_followed', owner: SQUADS_V4 });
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

  it('reads the public RPCs once the tick has moved off Helius', async () => {
    const accounts = recordedAccounts(MAIN);
    const helius = createCluster({ accounts, slot: 1 });
    const pub = createCluster({ accounts, slot: 1 });
    const fetch = createFakeFetch([rpcRoute('https://mainnet.helius-rpc.com/', helius), rpcRoute('https://solana-rpc.publicnode.com', pub)]);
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
