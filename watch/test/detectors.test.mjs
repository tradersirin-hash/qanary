import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { describe, it } from 'node:test';
import { CORAL_MULTISIG, LOADER_UPGRADEABLE, LOADER_V4, SQUADS_V3, SQUADS_V4, SYSTEM_PROGRAM, TOKEN_2022_PROGRAM } from '../../app/src/lib/authority/constants.mjs';
import { coralSignerFromNonce, decodeCoral, summarizeCoral } from '../../app/src/lib/authority/coral.mjs';
import { KIND_NOT_CHECKED } from '../../app/src/lib/authority/evidence.mjs';
import { addressBytes } from '../../app/src/lib/authority/keys.mjs';
import { RpcError } from '../../app/src/lib/authority/rpc.mjs';
import { decodeSquadsV3, decodeSquadsV4, summarizeSquadsV3, summarizeSquadsV4, v3AuthorityPda } from '../../app/src/lib/authority/squads.mjs';
import { decodeStakePoolHead } from '../../app/src/lib/authority/stakePool.mjs';
import { splMultisigSummary, decodeSplMultisig } from '../../app/src/lib/authority/token.mjs';
import { BudgetError, createBudget } from '../src/budget.mjs';
import { bytesToBase64, maskBytes } from '../../app/src/lib/authority/bytes.mjs';
import { coralSummary, decodeFingerprint, describeEvents, diff, fingerprint, KEEP, KINDS, maskedBase64, NOT_POLLED, POOL_PROGRAMS, splSummary, squadsSummary, squadsV3Summary } from '../src/detectors.mjs';
import { renderEvent } from '../src/messages.mjs';
import * as store from '../src/store.mjs';
import { coralMultisig, loaderV4, mint, patch, programAccount, programData, SPL_STAKE_POOL, splMultisig, squadsV3, squadsV4, stakePool, systemAccount, token2022Mint } from './helpers/accounts.mjs';
import { blockNetwork } from './helpers/fake-fetch.mjs';
import { addressOf, recordedAccounts, recordedStakePools, selftestAccounts, sliced } from './helpers/fake-rpc.mjs';
import { addr, addWatch, freshDb } from './helpers/world.mjs';

blockNetwork();

const SLOT = 400000000;
const LATER = SLOT + 25;
const MAINNET = recordedAccounts('mainnet-accounts.json');
const DEVNET = recordedAccounts('devnet-accounts.json');
const at = (role, file = 'mainnet-accounts.json') => (file.startsWith('devnet') ? DEVNET : MAINNET).get(addressOf(file, role));
/** The recorded self-test multisigs, in full: Squads v3 (4 of 6) and Coral (6 of 13). */
const SELFTEST = selftestAccounts();
const V3_MS = addressOf('mainnet-accounts.json', 'squads_v3_multisig');
const CORAL_MS = addressOf('mainnet-accounts.json', 'multisig_other_program');

const KEY_A = addr('authority-a');
const KEY_B = addr('authority-b');
const PDA = addr('authority-pda', 'pda');
const PROGRAM = addr('program');
const PD = addr('programdata', 'pda');

const subject = (kind, account, extra = {}) => ({
  address: extra.address ?? PROGRAM,
  kind,
  poll_address: extra.poll_address ?? (kind === 'program' ? PD : (extra.address ?? PROGRAM)),
  slice: ['squads_v4', 'squads_v3', 'coral_multisig', 'stake_pool'].includes(kind) ? 'full' : 'head',
  bucket: 5,
  fp: account === undefined ? null : fingerprint(kind, account),
  slot: SLOT,
  misses: 0,
  authority: null,
  ...extra,
});
const read = (account, slot = LATER) => ({ slot, account });
const types = (r) => r.events.map((e) => e.type);

describe('fingerprints', () => {
  it('keep the bytes Watch compares: the same for the dispatch slice and the polling slice', () => {
    const pd = at('program_data_vault_authority');
    assert.equal(pd.bytes.length, 170);
    assert.equal(fingerprint('program', pd), fingerprint('program', sliced(pd, 82)));
    const f = decodeFingerprint('program', fingerprint('program', pd));
    assert.equal(f.authority, 'GzFgdRJXmawPhGeBsyRCDLx4jAKPsvbUqoqitzppkzkW');
    assert.equal(typeof f.deploySlot, 'bigint');
    assert.equal(f.space, pd.space);

    const usdc = at('mint_spl_multisig_authorities');
    assert.equal(fingerprint('mint', usdc), fingerprint('mint', sliced(usdc, 82)));
    const minted = patch(usdc, 36, [0xff, 0xff, 0xff]);
    assert.equal(fingerprint('mint', minted), fingerprint('mint', usdc), 'the supply is zeroed');

    const t22 = token2022Mint({ mintAuthority: KEY_A });
    assert.equal(fingerprint('mint', t22), fingerprint('mint', sliced(t22, 82)), 'the extensions are not compared');
    assert.equal(decodeFingerprint('mint', fingerprint('mint', sliced(t22, 82))).owner, TOKEN_2022_PROGRAM);
  });

  it('ignore the Squads transaction indices and still decode the members', () => {
    const ms = at('squads_v4_multisig');
    const bumped = patch(ms, 78, [9, 9, 9, 9]);
    const staler = patch(ms, 86, [7]);
    assert.equal(fingerprint('squads_v4', bumped), fingerprint('squads_v4', ms));
    assert.equal(fingerprint('squads_v4', staler), fingerprint('squads_v4', ms));
    const f = decodeFingerprint('squads_v4', fingerprint('squads_v4', ms));
    assert.equal(f.threshold, 5);
    assert.equal(f.members.length, 10);
    assert.equal(f.timeLockSeconds, 86400);
  });

  it('leave a wallet\'s lamports out, and decode a loader-v4 program recorded on devnet', () => {
    const w = at('wallet_system_account');
    assert.equal(fingerprint('wallet', { ...w, lamports: 1 }), fingerprint('wallet', w));
    assert.deepEqual(decodeFingerprint('wallet', fingerprint('wallet', w)), { exists: true, owner: SYSTEM_PROGRAM, space: 0, executable: false });
    assert.deepEqual(decodeFingerprint('wallet', '-'), { exists: false });
    const v4 = decodeFingerprint('program_v4', fingerprint('program_v4', at('loader_v4_program', 'devnet-accounts.json')));
    assert.equal(v4.status, 'deployed');
    assert.equal(v4.owner, LOADER_V4);
  });

  it('decode to null for a not-read mark, the wrong owner or malformed text', () => {
    const fp = fingerprint('program', programData({ authority: KEY_A }));
    assert.equal(decodeFingerprint('program', `!${fp}`), null);
    assert.equal(decodeFingerprint('mint', fp), null, 'a ProgramData is not a mint');
    assert.equal(decodeFingerprint('program', 'a:b'), null);
    assert.equal(decodeFingerprint('program', '-'), null);
    assert.equal(decodeFingerprint('program', null), null);
  });

  it('encode exactly as bytesToBase64(maskBytes(...)), for every length and keep range Watch uses', () => {
    let seed = 7;
    const rnd = () => (seed = (seed * 1103515245 + 12345) % 2 ** 31) & 0xff;
    for (const keep of [...Object.values(KEEP), [[0, 1]], [[2, 3], [5, 9]]]) {
      for (let len = 0; len < 140; len++) {
        const bytes = Uint8Array.from({ length: len }, rnd);
        const end = Math.max(...keep.map(([, e]) => e));
        assert.equal(maskedBase64(bytes, keep, end), bytesToBase64(maskBytes(bytes.subarray(0, Math.min(len, end)), keep)), `${JSON.stringify(keep)} at ${len}`);
      }
    }
  });

  it('summarize multisigs as the engine does, with each key checked once', () => {
    const ms = at('squads_v4_multisig');
    const d = decodeSquadsV4(ms);
    assert.deepEqual(squadsSummary(d), summarizeSquadsV4(d));
    const spl = decodeSplMultisig(at('spl_multisig').bytes);
    assert.deepEqual(splSummary(spl), splMultisigSummary(spl));
    const v3 = decodeSquadsV3(SELFTEST.get(V3_MS));
    assert.deepEqual(squadsV3Summary(v3), summarizeSquadsV3(v3));
    const coral = decodeCoral(SELFTEST.get(CORAL_MS));
    assert.deepEqual(coralSummary(coral), summarizeCoral(coral));
  });

  it('ignore the Squads v3 transaction index, keep every byte of a Coral multisig, and decode both from the recorded self-test accounts', () => {
    const v3 = SELFTEST.get(V3_MS);
    assert.equal(v3.bytes.length, v3.space, 'recorded in full');
    assert.equal(fingerprint('squads_v3', patch(v3, 12, [0x63, 1, 0, 0])), fingerprint('squads_v3', v3), 'a new proposal moves transaction_index alone');
    for (const [offset, what] of [[8, 'threshold'], [10, 'authority_index'], [16, 'ms_change_index'], [53, 'allow_external_execute'], [60, 'a key']]) {
      assert.notEqual(fingerprint('squads_v3', patch(v3, offset, [0x7f])), fingerprint('squads_v3', v3), what);
    }
    const f = decodeFingerprint('squads_v3', fingerprint('squads_v3', v3));
    const { transactionIndex: _t, ...kept } = decodeSquadsV3(v3);
    assert.deepEqual(f, { owner: SQUADS_V3, space: 250, ...kept });
    assert.equal(f.threshold, 4);
    assert.equal(f.keys.length, 6);

    const coral = SELFTEST.get(CORAL_MS);
    assert.equal(fingerprint('coral_multisig', coral), `${CORAL_MULTISIG}:825:${bytesToBase64(coral.bytes)}`, 'every byte, the discriminator included');
    const c = decodeFingerprint('coral_multisig', fingerprint('coral_multisig', coral));
    assert.deepEqual({ threshold: c.threshold, owners: c.owners.length, nonce: c.nonce, seqno: c.ownerSetSeqno }, { threshold: 6, owners: 13, nonce: 253, seqno: 1 });
    assert.equal(decodeFingerprint('coral_multisig', fingerprint('coral_multisig', { ...coral, owner: SQUADS_V4 })), null, 'Coral bytes under the Squads v4 owner');
    assert.equal(decodeFingerprint('squads_v3', fingerprint('squads_v3', { ...v3, owner: SQUADS_V4 })), null);
    assert.equal(decodeFingerprint('squads_v4', fingerprint('squads_v4', { ...coral, owner: SQUADS_V4 })), null, 'nor as a Squads v4 multisig');
  });
});

describe('stake pool fingerprints', () => {
  const pools = recordedStakePools();

  it('cover one recorded pool of each stake pool program Watch follows, decoded with the same layout', () => {
    assert.deepEqual([...pools.values()].map((p) => p.owner).sort(), [...POOL_PROGRAMS].sort());
    for (const [address, pool] of pools) {
      assert.equal(pool.bytes.length, pool.space, 'recorded in full');
      const f = decodeFingerprint('stake_pool', fingerprint('stake_pool', pool));
      const { managerFeeAccount: _fee, tokenProgramId, ...head } = decodeStakePoolHead(pool.bytes);
      assert.deepEqual(f, { owner: pool.owner, space: 611, program: pool.owner, ...head }, address);
      assert.equal(tokenProgramId, 'TokenkegQfeZyiNwAJbNbGKPFXCWuBvf9Ss623VQ5DA', 'the field after the compared bytes is where the layout puts it');
      assert.equal(fingerprint('stake_pool', pool).split(':')[2].length, Math.ceil(194 / 3) * 4, '194 bytes are stored');
    }
  });

  it('hold pools and pool mints that the readiness census does not name, apart from the self-test pool', () => {
    const census = readFileSync(new URL('../../docs/readiness/inputs-2026-12.json', import.meta.url), 'utf8');
    const recorded = [...recordedAccounts('stake-pools.json')];
    assert.equal(recorded.length, 2);
    for (const [address, pool] of recorded) for (const a of [address, decodeStakePoolHead(pool.bytes).poolMint]) assert.equal(census.includes(a), false, a);
  });

  it('change with the manager, the staker and the stake deposit authority, and with no field after the pool mint', () => {
    for (const pool of pools.values()) {
      const fp = fingerprint('stake_pool', pool);
      const bumped = (offset) => fingerprint('stake_pool', patch(pool, offset, [pool.bytes[offset] ^ 0x55]));
      for (const [offset, what] of [[0, 'account type'], [1, 'manager'], [33, 'staker'], [65, 'stake deposit authority'], [97, 'bump'], [98, 'validator list'], [130, 'reserve stake'], [162, 'pool mint'], [193, 'the last compared byte']]) assert.notEqual(bumped(offset), fp, what);
      for (const [offset, what] of [[194, 'manager fee account'], [226, 'token program'], [258, 'total lamports'], [266, 'pool token supply'], [274, 'last update epoch'], [330, 'epoch fee'], [419, 'last epoch totals'], [427, 'last epoch totals']]) assert.equal(bumped(offset), fp, what);
    }
  });

  it('decode to null for another owner, a validator list and a truncated account', () => {
    const pool = [...pools.values()][0];
    assert.equal(decodeFingerprint('stake_pool', fingerprint('stake_pool', { ...pool, owner: SYSTEM_PROGRAM })), null);
    assert.equal(decodeFingerprint('stake_pool', fingerprint('stake_pool', patch(pool, 0, [2]))), null);
    assert.equal(decodeFingerprint('stake_pool', fingerprint('stake_pool', sliced(pool, 193))), null);
    assert.notEqual(decodeFingerprint('stake_pool', fingerprint('stake_pool', sliced(pool, 194))), null);
  });

  it('have a byte range for every kind but wallets', () => {
    assert.deepEqual(KINDS.filter((k) => !KEEP[k]), ['wallet']);
  });
});

describe('diff: upgradeable programs', () => {
  const before = programData({ slot: 100n, authority: KEY_A, space: 200000 });

  it('reports a redeploy, with the size line only when the size changed', () => {
    const r = diff(subject('program', before), read(programData({ slot: 200n, authority: KEY_A, space: 200000 })));
    assert.deepEqual(types(r), ['program_redeployed']);
    assert.deepEqual(r.events[0], { type: 'program_redeployed', subject: PROGRAM, slot: LATER, loader: 'upgradeable', deploySlot: [100n, 200n], authority: { address: KEY_A } });
    assert.equal(r.update.slot, LATER);
    assert.equal(r.update.authority, KEY_A);
    const grown = diff(subject('program', before), read(programData({ slot: 200n, authority: KEY_A, space: 250000 })));
    assert.deepEqual(grown.events[0].size, [200000, 250000]);
    const resized = diff(subject('program', before), read(programData({ slot: 100n, authority: KEY_A, space: 250000 })));
    assert.deepEqual(resized.events, [{ type: 'program_resized', subject: PROGRAM, slot: LATER, loader: 'upgradeable', size: [200000, 250000], deploySlot: 100n }]);
  });

  it('reports a new upgrade authority with the slot of the state before', () => {
    const r = diff(subject('program', before), read(programData({ slot: 100n, authority: KEY_B })));
    assert.deepEqual(r.events, [{ type: 'upgrade_authority_changed', subject: PROGRAM, slot: LATER, before: { address: KEY_A, slot: SLOT }, after: { address: KEY_B } }]);
    assert.equal(r.update.authority, KEY_B);
  });

  it('reports a removed upgrade authority, and refuses none → key as not read', () => {
    const removed = diff(subject('program', before), read(programData({ slot: 100n, authority: null })));
    assert.deepEqual(types(removed), ['upgrade_authority_removed']);
    assert.equal(removed.update.authority, null);
    const appeared = diff(subject('program', programData({ authority: null })), read(programData({ authority: KEY_B })));
    assert.deepEqual(appeared.events, []);
    assert.deepEqual(appeared.notRead, { reason: 'authority_appeared' });
    assert.ok(appeared.update.fp.startsWith('!'));
  });

  it('sends nothing for truncated ProgramData or a bad tag, marks it not read once, and compares the next good read with the state before', () => {
    const s = subject('program', before);
    const truncated = diff(s, read(programData({ authority: KEY_A, length: 30 })));
    assert.deepEqual(truncated.events, []);
    assert.deepEqual(truncated.notRead, { reason: 'undecodable' });
    assert.equal(truncated.update.fp, `!${s.fp}`);
    assert.equal(truncated.update.slot, undefined, 'the slot of the last change stays');
    const badTag = diff(s, read(programData({ authority: KEY_A, tag: 9 })));
    assert.deepEqual(badTag.notRead, { reason: 'undecodable' });
    const marked = { ...s, fp: truncated.update.fp };
    assert.equal(diff(marked, read(programData({ authority: KEY_A, length: 30 }))).update, null, 'the notice goes once');
    assert.equal(decodeFingerprint('program', marked.fp), null, '/list says not read');
    const back = diff(marked, read(programData({ slot: 100n, authority: KEY_B })));
    assert.deepEqual(types(back), ['upgrade_authority_changed']);
    assert.equal(back.events[0].before.address, KEY_A);
    const same = diff(marked, read(before));
    assert.deepEqual(same.update, { address: PROGRAM, fp: s.fp, misses: 0 }, 'the mark clears without an alert');
  });

  it('counts a ProgramData address that holds no ProgramData (a funded System account, an empty or uninitialized loader account, a buffer) as missing', () => {
    const s = subject('program', before);
    const funded = systemAccount({ lamports: 890880 });
    const uninitialized = programData({ tag: 0, length: 4, space: 200000 });
    const empty = { owner: LOADER_UPGRADEABLE, executable: false, lamports: 890880, space: 0, bytes: new Uint8Array(0) };
    const buffer = programData({ tag: 1, length: 37, space: 200000 });
    for (const account of [funded, uninitialized, empty, buffer]) {
      const once = diff(s, read(account));
      assert.deepEqual(once.update, { address: PROGRAM, misses: 1 }, 'the first read counts as a miss');
      assert.equal(once.notRead, undefined);
      const twice = diff({ ...s, misses: 1 }, read(account));
      assert.equal(twice.gone, true, 'the second read sends it to the program-account check');
    }
    // Once reported closed, such an account stays "no account", without a notice.
    assert.deepEqual(diff({ ...s, fp: '-' }, read(funded)), { address: PROGRAM, update: null, events: [] });
  });

  it('needs 2 consecutive reads without ProgramData before it looks at the program account', () => {
    const s = subject('program', before);
    const once = diff(s, read(null));
    assert.deepEqual(once.update, { address: PROGRAM, misses: 1 });
    assert.deepEqual(once.events, []);
    const recovered = diff({ ...s, misses: 1 }, read(before));
    assert.deepEqual(recovered.update, { address: PROGRAM, fp: s.fp, misses: 0 });
    const twice = diff({ ...s, misses: 1 }, read(null));
    assert.equal(twice.gone, true);
    assert.equal(twice.update, null);
  });

  it('accepts nothing below the slot of the stored fingerprint, and nothing from a failed read', () => {
    const s = subject('program', before);
    const stale = diff(s, read(programData({ slot: 300n, authority: KEY_B }), SLOT - 1));
    assert.equal(stale.skipped, 'stale');
    assert.equal(stale.update, null);
    assert.equal(diff(s, { error: 'rpc' }).skipped, 'error');
    assert.equal(diff(s, undefined).skipped, 'error');
    assert.equal(diff(s, read(before, SLOT)).update, null, 'the same slot is accepted; nothing changed');
  });

  it('sets a baseline without alerts on the first read', () => {
    const r = diff(subject('program', undefined), read(before));
    assert.deepEqual(r.events, []);
    assert.equal(r.update.fp, fingerprint('program', before));
  });
});

describe('diff: loader-v4 programs', () => {
  const before = loaderV4({ slot: 50n, authority: KEY_A, status: 'deployed', space: 60000 });
  const s = () => subject('program_v4', before);

  it('reports redeploys, status changes and authority changes', () => {
    assert.deepEqual(diff(s(), read(loaderV4({ slot: 60n, authority: KEY_A, space: 61000 }))).events[0], {
      type: 'program_redeployed', subject: PROGRAM, slot: LATER, loader: 'loader_v4', deploySlot: [50n, 60n], size: [60000, 61000], authority: { address: KEY_A },
    });
    assert.deepEqual(diff(s(), read(loaderV4({ slot: 50n, authority: KEY_A, status: 'retracted' }))).events, [{ type: 'program_status_changed', subject: PROGRAM, slot: LATER, status: ['deployed', 'retracted'] }]);
    assert.deepEqual(types(diff(s(), read(loaderV4({ slot: 50n, authority: KEY_B })))), ['upgrade_authority_changed']);
  });

  it('stops reading a finalized program, with the status event alone', () => {
    const r = diff(s(), read(loaderV4({ slot: 50n, authority: KEY_B, status: 'finalized' })));
    assert.deepEqual(types(r), ['program_status_changed']);
    assert.equal(r.update.bucket, NOT_POLLED);
    assert.equal(r.update.authority, null);
    assert.deepEqual(r.update.follows, [{ role: 'upgrade', to: null }], 'a finalized program has no authority, so no multisig controls it');
  });

  it('reports a program created again after Watch reported it closed', () => {
    const closed = { ...s(), fp: '-', authority: null };
    const r = diff(closed, read(loaderV4({ slot: 70n, authority: KEY_B, status: 'deployed' })));
    assert.deepEqual(r.events, [{ type: 'program_recreated', subject: PROGRAM, slot: LATER, closedSlot: SLOT, loader: 'loader_v4', deploySlot: 70n, status: 'deployed', authority: { address: KEY_B } }]);
    assert.equal(r.update.authority, KEY_B);
    const finalized = diff(closed, read(loaderV4({ slot: 70n, authority: KEY_B, status: 'finalized' })));
    assert.equal(finalized.events[0].authority, null);
    assert.equal(finalized.update.bucket, NOT_POLLED);
  });

  it('reports a closed program account after 2 reads, without a ProgramData line', () => {
    const r = diff({ ...s(), misses: 1 }, read(null));
    assert.deepEqual(r.events, [{ type: 'program_closed', subject: PROGRAM, slot: LATER }]);
    assert.deepEqual(r.update, { address: PROGRAM, fp: '-', slot: LATER, misses: 0, authority: null, follows: [{ role: 'upgrade', to: null }] });
    assert.match(renderEvent(r.events[0]), /The program account no longer exists \(verified on-chain: 2 consecutive reads\)/);
  });
});

describe('diff: mints', () => {
  const MINT = addr('mint');
  const before = mint({ mintAuthority: KEY_A, freezeAuthority: KEY_B, supply: 5n });
  const s = () => subject('mint', before, { address: MINT });

  it('sends nothing when only the supply changes', () => {
    assert.deepEqual(diff(s(), read(mint({ mintAuthority: KEY_A, freezeAuthority: KEY_B, supply: 999999n }))), { address: MINT, update: null, events: [] });
  });

  it('reports mint and freeze authority changes and removals from one read', () => {
    const r = diff(s(), read(mint({ mintAuthority: PDA, freezeAuthority: null })));
    assert.deepEqual(r.events, [
      { type: 'mint_authority_changed', subject: MINT, slot: LATER, before: { address: KEY_A, slot: SLOT }, after: { address: PDA } },
      { type: 'freeze_authority_removed', subject: MINT, slot: LATER, before: { address: KEY_B, slot: SLOT } },
    ]);
    assert.equal(r.update.authority, undefined, 'subjects.authority is for programs only');
    assert.deepEqual(types(diff(s(), read(mint({ mintAuthority: null, freezeAuthority: KEY_A })))), ['mint_authority_removed', 'freeze_authority_changed']);
  });

  it('reports a closed mint after 2 reads, and refuses an authority that appears on a Token mint as not read', () => {
    assert.deepEqual(types(diff({ ...s(), misses: 1 }, read(null))), ['mint_closed']);
    const appeared = diff(subject('mint', mint({ mintAuthority: KEY_A }), { address: MINT }), read(mint({ mintAuthority: KEY_A, freezeAuthority: KEY_B })));
    assert.deepEqual(appeared.notRead, { reason: 'authority_appeared' }, 'a Token mint cannot be closed, so nothing explains it');
  });

  it('reports a mint created again after Watch reported it closed, with the authorities it holds now', () => {
    const closed = { ...subject('mint', null, { address: MINT }), fp: '-', slot: SLOT };
    const r = diff(closed, read(mint({ mintAuthority: KEY_B, freezeAuthority: null, owner: TOKEN_2022_PROGRAM })));
    assert.deepEqual(r.events, [{ type: 'mint_recreated', subject: MINT, slot: LATER, closedSlot: SLOT, tokenProgram: 'token_2022', mintAuthority: { address: KEY_B }, freezeAuthority: null }]);
    assert.equal(r.update.fp, fingerprint('mint', mint({ mintAuthority: KEY_B, owner: TOKEN_2022_PROGRAM })));
    assert.match(renderEvent({ ...r.events[0], mintAuthority: { address: KEY_B, kind: 'single_key' } }), /^<b>Mint account re-created<\/b>\nMint: <code>[^<]+<\/code>\nClosed: no account at slot 400000000 \(verified on-chain: 2 consecutive reads\)\nCreated again: a Token-2022 mint \(verified on-chain\)\nMint authority: <code>/);
  });

  it('reports a Token-2022 mint closed and initialized again between two reads, and keeps reading it afterwards', () => {
    const t22 = (fields) => mint({ owner: TOKEN_2022_PROGRAM, ...fields });
    const s22 = subject('mint', t22({}), { address: MINT });
    const r = diff(s22, read(t22({ mintAuthority: KEY_B })));
    assert.equal(r.notRead, undefined, 'not a change no instruction can make: close and initialize can');
    assert.deepEqual(r.events, [
      { type: 'mint_recreated', subject: MINT, slot: LATER, why: 'authority_appeared', tokenProgram: 'token_2022', before: { mintAuthority: null, freezeAuthority: null, slot: SLOT }, mintAuthority: { address: KEY_B }, freezeAuthority: null },
    ]);
    const next = diff({ ...s22, fp: r.update.fp, slot: LATER }, read(t22({ mintAuthority: KEY_A }), LATER + 10));
    assert.deepEqual(types(next), ['mint_authority_changed'], 'later changes are reported as usual');
    // A new token program or new decimals can only come from a new initialization too.
    assert.equal(diff(s(), read(mint({ mintAuthority: KEY_A, freezeAuthority: KEY_B, owner: TOKEN_2022_PROGRAM }))).events[0].why, 'token_program');
    const decimals = diff(s(), read(mint({ mintAuthority: KEY_A, freezeAuthority: KEY_B, decimals: 9 }))).events[0];
    assert.deepEqual([decimals.type, decimals.why, decimals.decimals], ['mint_recreated', 'decimals', [6, 9]]);
  });
});

describe('diff: Squads v4 multisigs', () => {
  const MS = addr('multisig');
  const M1 = addr('member-1');
  const M2 = addr('member-2');
  const M3 = addr('member-3');
  const CONFIG = addr('config');
  const RENT = addr('rent');
  const base = { createKey: addr('create-key'), threshold: 2, timeLock: 3600, members: [{ key: M1, mask: 7 }, { key: M2, mask: 7 }] };
  const s = () => subject('squads_v4', squadsV4(base), { address: MS });

  it('sends nothing when only the transaction indices move', () => {
    assert.equal(diff(s(), read(squadsV4({ ...base, transactionIndex: 99n, staleIndex: 98n }))).update, null);
  });

  it('lists threshold, time lock, members, permissions, config authority and rent collector in one event', () => {
    const r = diff(s(), read(squadsV4({ ...base, threshold: 3, timeLock: 0, configAuthority: CONFIG, rentCollector: RENT, members: [{ key: M1, mask: 3 }, { key: M3, mask: 2 }] })));
    assert.deepEqual(r.events, [
      {
        type: 'squads_changed',
        subject: MS,
        slot: LATER,
        threshold: [2, 3],
        members: [2, 2],
        timeLock: [3600, 0],
        added: [{ key: M3, mask: 2 }],
        removed: [{ key: M2 }],
        permissions: [{ key: M1, before: 7, after: 3 }],
        configAuthority: [null, CONFIG],
        rentCollector: [null, RENT],
      },
    ]);
    const back = diff(subject('squads_v4', squadsV4({ ...base, configAuthority: CONFIG, rentCollector: RENT }), { address: MS }), read(squadsV4(base)));
    assert.deepEqual(back.events[0].configAuthority, [CONFIG, null]);
    assert.deepEqual(back.events[0].rentCollector, [RENT, null]);
    assert.equal(back.events[0].threshold, undefined);
  });

  it('reports a member added with no other change as a threshold line too (n changed)', () => {
    const r = diff(s(), read(squadsV4({ ...base, members: [...base.members, { key: M3, mask: 1 }] })));
    assert.deepEqual(r.events[0].threshold, [2, 2]);
    assert.deepEqual(r.events[0].members, [2, 3]);
  });

  it('checks the owner and the discriminator on every read, marks what does not decode as not read, and reports a closed multisig after 2 reads', () => {
    // The fingerprint zeroes the discriminator, so it is checked on the bytes read.
    const wrongDisc = diff(s(), read(patch(squadsV4(base), 0, [1, 2, 3])));
    assert.deepEqual(wrongDisc.notRead, { reason: 'undecodable' });
    assert.deepEqual(wrongDisc.events, []);
    assert.deepEqual(diff(s(), read({ ...squadsV4(base), owner: SYSTEM_PROGRAM })).notRead, { reason: 'undecodable' });
    const overrun = diff(s(), read(patch(squadsV4(base), 96, [0xff, 0xff])));
    assert.deepEqual(overrun.notRead, { reason: 'undecodable' }, 'a member count past the end of the bytes');
    assert.deepEqual(types(diff({ ...s(), misses: 1 }, read(null))), ['squads_closed']);
  });
});

describe('diff: Squads v3 multisigs', () => {
  const MS = addr('v3-multisig', 'pda');
  const [K1, K2, K3, K4] = [1, 2, 3, 4].map((i) => addr(`v3-member-${i}`));
  const base = { createKey: addr('v3-create-key'), threshold: 2, authorityIndex: 1, changeIndex: 3, keys: [K1, K2, K3] };
  const s = () => subject('squads_v3', squadsV3(base), { address: MS });

  it('sends nothing when only the transaction index moves', () => {
    assert.equal(diff(s(), read(squadsV3({ ...base, transactionIndex: 99 }))).update, null);
  });

  it('reports the threshold going down with both values, members added and removed, and the change index, in one event', () => {
    const r = diff(s(), read(squadsV3({ ...base, threshold: 1, changeIndex: 7, keys: [K1, K3, K4] })));
    assert.deepEqual(r.events, [{ type: 'squads_v3_changed', subject: MS, slot: LATER, threshold: [2, 1], members: [3, 3], added: [{ key: K4 }], removed: [{ key: K2 }], changeIndex: [3, 7] }]);
    assert.equal(r.update.slot, LATER);
    const text = renderEvent(r.events[0]);
    assert.match(text, /^<b>Squads v3 multisig changed<\/b>\nMultisig: <code>/);
    assert.match(text, /\nThreshold: 2 of 3 → 1 of 3; it went down, from 2 approvals to 1 \(verified on-chain\)\n/);
    assert.match(text, new RegExp(`\\nAdded: <code>${K4}</code>, one Ed25519 key \\(verified on-chain\\)\\nRemoved: <code>${K2}</code> \\(verified on-chain\\)\\n`));
    assert.match(text, /\nMultisig change index: 3 → 7; it moves when the multisig executes one of its own config transactions \(verified on-chain\)\n/);
  });

  it('reports the threshold going up, a member count change alone, the authority index and execution by keys that are not members', () => {
    const up = diff(s(), read(squadsV3({ ...base, threshold: 3, keys: [...base.keys, K4] }))).events[0];
    assert.deepEqual([up.threshold, up.members], [[2, 3], [3, 4]]);
    assert.match(renderEvent(up), /\nThreshold: 2 of 3 → 3 of 4; it went up, from 2 approvals to 3 \(verified on-chain\)\n/);
    const grown = diff(s(), read(squadsV3({ ...base, keys: [...base.keys, K4] }))).events[0];
    assert.deepEqual([grown.threshold, grown.members, grown.added], [[2, 2], [3, 4], [{ key: K4 }]]);
    assert.match(renderEvent(grown), /\nThreshold: 2 of 3 → 2 of 4 \(verified on-chain\)\n/);
    const shrunk = diff(s(), read(squadsV3({ ...base, keys: [K1, K2] }))).events[0];
    assert.deepEqual([shrunk.threshold, shrunk.members, shrunk.removed], [[2, 2], [3, 2], [{ key: K3 }]]);
    const config = diff(s(), read(squadsV3({ ...base, authorityIndex: 2, externalExecute: true }))).events[0];
    assert.deepEqual([config.authorityIndex, config.externalExecute, config.threshold], [[1, 2], [false, true], undefined]);
    const text = renderEvent(config);
    assert.match(text, /\nAuthority counter \(authority_index, which add_authority raises\): 1 → 2 \(verified on-chain\)\n/);
    assert.match(text, /\nExecution by keys that are not members: not allowed → allowed \(verified on-chain\)\n/);
  });

  it('checks the owner and the discriminator on every read, marks what does not decode as not read, and reports a closed multisig after 2 reads', () => {
    const wrongDisc = diff(s(), read(patch(squadsV3(base), 0, [1, 2, 3])));
    assert.deepEqual([wrongDisc.notRead, wrongDisc.events], [{ reason: 'undecodable' }, []]);
    assert.equal(wrongDisc.update.fp, `!${s().fp}`, 'the state before is kept for the next read that decodes');
    assert.deepEqual(diff(s(), read({ ...squadsV3(base), owner: SYSTEM_PROGRAM })).notRead, { reason: 'undecodable' }, 'an owner change is not read, as for Squads v4');
    assert.deepEqual(diff(s(), read(patch(squadsV3(base), 54, [0xff]))).notRead, { reason: 'undecodable' }, 'a key count past the end of the bytes');
    const once = diff(s(), read(null));
    assert.deepEqual([once.update, once.events], [{ address: MS, misses: 1 }, []]);
    const closed = diff({ ...s(), misses: 1 }, read(null));
    assert.deepEqual(closed.events, [{ type: 'squads_v3_closed', subject: MS, slot: LATER }]);
    assert.match(renderEvent(closed.events[0]), /^<b>Squads v3 multisig closed<\/b>\nMultisig: <code>[^<]+<\/code>\nThe multisig account no longer exists \(verified on-chain: 2 consecutive reads\)\n/);
  });
});

describe('diff: Coral multisigs', () => {
  const MS = addr('coral-multisig');
  const [O1, O2, O3, O4] = [1, 2, 3, 4].map((i) => addr(`coral-owner-${i}`));
  const base = { owners: [O1, O2, O3], threshold: 2, nonce: 254, seqno: 4 };
  const s = () => subject('coral_multisig', coralMultisig(base), { address: MS });

  it('sends nothing for a read with the same bytes, whatever its lamports', () => {
    assert.equal(diff(s(), read({ ...coralMultisig(base), lamports: 1 })).update, null);
  });

  it('reports the threshold going down, owners replaced and the owner set sequence number, in one event', () => {
    const r = diff(s(), read(coralMultisig({ ...base, owners: [O1, O3, O4], threshold: 1, seqno: 5 })));
    assert.deepEqual(r.events, [{ type: 'coral_changed', subject: MS, slot: LATER, threshold: [2, 1], members: [3, 3], added: [{ key: O4 }], removed: [{ key: O2 }], ownerSetSeqno: [4, 5] }]);
    const text = renderEvent(r.events[0]);
    assert.match(text, /^<b>Coral multisig changed<\/b>\nMultisig: <code>/);
    assert.match(text, /\nThreshold: 2 of 3 → 1 of 3; it went down, from 2 approvals to 1 \(verified on-chain\)\n/);
    assert.match(text, new RegExp(`\\nAdded owner: <code>${O4}</code>, one Ed25519 key \\(verified on-chain\\)\\nRemoved owner: <code>${O2}</code> \\(verified on-chain\\)\\n`));
    assert.match(text, /\nOwner set sequence number: 4 → 5; it goes up each time the owner list is replaced \(verified on-chain\)\n/);
  });

  it('reports the threshold going up from one approval, and an owner list replaced with the same owners', () => {
    const one = subject('coral_multisig', coralMultisig({ ...base, threshold: 1 }), { address: MS });
    const up = diff(one, read(coralMultisig({ ...base, threshold: 2 }))).events[0];
    assert.match(renderEvent(up), /\nThreshold: 1 of 3 → 2 of 3; it went up, from 1 approval to 2 \(verified on-chain\)\n/);
    const same = diff(s(), read(coralMultisig({ ...base, owners: [O3, O2, O1], seqno: 5 }))).events;
    assert.deepEqual(same, [{ type: 'coral_changed', subject: MS, slot: LATER, ownerSetSeqno: [4, 5] }]);
  });

  it('marks Coral bytes under another owner, or a truncated account, as not read, and reports a closed multisig after 2 reads', () => {
    assert.deepEqual(diff(s(), read({ ...coralMultisig(base), owner: SQUADS_V4 })).notRead, { reason: 'undecodable' });
    assert.deepEqual(diff(s(), read({ ...coralMultisig(base), owner: SYSTEM_PROGRAM })).notRead, { reason: 'undecodable' });
    assert.deepEqual(diff(s(), read(patch(coralMultisig(base), 8, [0x40]))).notRead, { reason: 'undecodable' }, 'an owner count past the end of the bytes');
    assert.deepEqual(diff(s(), read(patch(coralMultisig(base), 0, [9]))).notRead, { reason: 'undecodable' }, 'another account type of the Coral program');
    assert.deepEqual(types(diff({ ...s(), misses: 1 }, read(null))), ['coral_closed']);
    assert.equal(diff(s(), read(coralMultisig(base))).update, null);
  });
});

describe('diff: stake pools', () => {
  const POOL = addr('stake-pool');
  const [MANAGER, STAKER, NEW_KEY] = ['pool-manager', 'pool-staker', 'pool-new-key'].map((l) => addr(l));
  const DEPOSIT = addr('pool-deposit', 'pda');
  const base = { manager: MANAGER, staker: STAKER, stakeDeposit: DEPOSIT, validatorList: addr('pool-validators'), reserveStake: addr('pool-reserve'), poolMint: addr('pool-mint'), feeAccount: addr('pool-fees') };
  const s = () => subject('stake_pool', stakePool(base), { address: POOL });

  it('sends nothing, and writes nothing, for deposits, an epoch update or a new manager fee account', () => {
    assert.deepEqual(diff(s(), read(stakePool({ ...base, totalLamports: 5n, supply: 4n, epoch: 1001n, feeAccount: addr('pool-fees-2') }))), { address: POOL, update: null, events: [] });
  });

  it('reports each authority that changed with its state before, all of them in one event', () => {
    for (const [change, field, before] of [[{ manager: NEW_KEY }, 'manager', MANAGER], [{ staker: NEW_KEY }, 'staker', STAKER], [{ stakeDeposit: NEW_KEY }, 'stakeDepositAuthority', DEPOSIT]]) {
      const r = diff(s(), read(stakePool({ ...base, ...change })));
      assert.deepEqual(r.events, [{ type: 'stake_pool_changed', subject: POOL, slot: LATER, [field]: { before: { address: before, slot: SLOT }, after: { address: NEW_KEY } } }]);
      assert.equal(r.update.authority, undefined, 'subjects.authority is for programs alone');
      assert.equal(r.update.slot, LATER);
    }
    const all = diff(s(), read(stakePool({ ...base, manager: NEW_KEY, staker: NEW_KEY, stakeDeposit: NEW_KEY, totalLamports: 1n })));
    assert.equal(all.events.length, 1);
    assert.deepEqual(Object.keys(all.events[0]), ['subject', 'slot', 'type', 'manager', 'staker', 'stakeDepositAuthority']);
  });

  it('marks another owner, another account type or a truncated account as not read, and reports a closed pool after 2 reads', () => {
    assert.deepEqual(diff(s(), read({ ...stakePool(base), owner: SYSTEM_PROGRAM })).notRead, { reason: 'undecodable' });
    assert.deepEqual(diff(s(), read(stakePool({ ...base, accountType: 2 }))).notRead, { reason: 'undecodable' });
    assert.deepEqual(diff(s(), read(sliced(stakePool(base), 100))).notRead, { reason: 'undecodable' });
    assert.deepEqual(diff(s(), read(null)).update, { address: POOL, misses: 1 });
    const closed = diff({ ...s(), misses: 1 }, read(null));
    assert.deepEqual(closed.events, [{ type: 'stake_pool_closed', subject: POOL, slot: LATER }]);
    assert.deepEqual(closed.update.follows, ['manager', 'staker', 'stake_deposit'].map((role) => ({ role, to: null })), 'the pool no longer links to a multisig');
    assert.match(renderEvent(closed.events[0]), /^<b>Stake pool closed<\/b>\nStake pool: <code>[^<]+<\/code>\nThe stake pool account no longer exists \(verified on-chain: 2 consecutive reads\)\n/);
  });

  it('describes the new and the former authorities, links a manager that is a vault of a watched multisig, and reads no token account', async () => {
    const db = await freshDb();
    const ms = at('squads_v4_multisig');
    const msAddress = addressOf('mainnet-accounts.json', 'squads_v4_multisig');
    const VAULT = addr('vault-0', 'pda');
    await addWatch(db, 1, msAddress, { now: 1, row: { kind: 'squads_v4', poll_address: msAddress, slice: 'full', fp: fingerprint('squads_v4', ms), slot: 1 }, controllers: [{ address: VAULT, level: 'verified', multisig: msAddress, vault_index: 0 }] });
    await addWatch(db, 2, POOL, { now: 1, row: s() });
    const results = [diff(s(), read(stakePool({ ...base, manager: VAULT, staker: NEW_KEY, stakeDeposit: PDA, owner: SPL_STAKE_POOL })))];
    const chain = stubChain(new Map());
    const budget = createBudget();
    assert.deepEqual(await describeEvents(results, { subjects: [s()], chain, db, budget }), { deferred: 0 });
    assert.equal(chain.calls.length, 0, 'the pool program honors no SPL Token multisig, so nothing is read');
    assert.deepEqual(budget.spent(), { d1: 1 }, 'one lookup for all three');
    const e = results[0].events[0];
    assert.deepEqual([e.manager.before.kind, e.staker.before.kind, e.stakeDepositAuthority.before.kind], ['single_key', 'single_key', 'pda']);
    assert.equal(e.manager.after.controller.type, 'squads_v4_vault');
    assert.equal(e.staker.after.kind, 'single_key');
    assert.deepEqual(e.stakeDepositAuthority.after.controller, { type: 'not_identified' });
    assert.deepEqual(results[0].update.follows, [{ role: 'manager', to: msAddress }, { role: 'staker', to: null }, { role: 'stake_deposit', to: null }]);
    const text = renderEvent(e);
    assert.match(text, new RegExp(`\\nManager before: <code>${MANAGER}</code>, one Ed25519 key \\(the address is its public key\\) \\(verified on-chain, slot ${SLOT}\\)\\nManager after: <code>${VAULT}</code>, a program-derived address`));
    assert.match(text, new RegExp(`\\nController of <code>${VAULT}</code>: Squads v4 vault 0 of <code>${msAddress}</code> `));
    assert.match(text, new RegExp(`\\nStake deposit authority after: <code>${PDA}</code>, `));
    assert.match(text, /\nAn alert does not check whether this is the default address that the stake pool program derives for the pool\.\n/);

    await store.commitTick(db, { subjectUpdates: [results[0].update], now: 2 });
    assert.deepEqual(await store.watchersOf(db, [msAddress]), [{ chatId: 1, subject: msAddress }, { chatId: 2, subject: msAddress, via: POOL, viaKind: 'stake_pool' }]);
  });

  it('keeps the link of a role that did not change: a new staker leaves the manager linked to its multisig', async () => {
    const db = await freshDb();
    const ms = at('squads_v4_multisig');
    const msAddress = addressOf('mainnet-accounts.json', 'squads_v4_multisig');
    const VAULT = addr('vault-0', 'pda');
    const before = { ...base, manager: VAULT };
    const pool = subject('stake_pool', stakePool(before), { address: POOL });
    await addWatch(db, 1, msAddress, { now: 1, row: { kind: 'squads_v4', poll_address: msAddress, slice: 'full', fp: fingerprint('squads_v4', ms), slot: 1 }, controllers: [{ address: VAULT, level: 'verified', multisig: msAddress, vault_index: 0 }] });
    await addWatch(db, 2, POOL, { now: 1, row: pool, follows: [{ from: POOL, to: msAddress, role: 'manager' }] });
    const results = [diff(pool, read(stakePool({ ...before, staker: NEW_KEY })))];
    assert.deepEqual(await describeEvents(results, { subjects: [pool], chain: stubChain(new Map()), db, budget: createBudget() }), { deferred: 0 });
    assert.deepEqual(results[0].update.follows, [{ role: 'staker', to: null }], 'the roles that did not change are left alone');
    await store.commitTick(db, { subjectUpdates: [results[0].update], now: 2 });
    assert.deepEqual(db.peek('SELECT from_subject, to_subject, role FROM follows'), [{ from_subject: POOL, to_subject: msAddress, role: 'manager' }]);
    assert.deepEqual(await store.watchersOf(db, [msAddress]), [{ chatId: 1, subject: msAddress }, { chatId: 2, subject: msAddress, via: POOL, viaKind: 'stake_pool' }]);
  });

  it('says that the default address was not checked for the stake deposit authority alone', async () => {
    const line = /An alert does not check whether this is the default address/;
    for (const [change, field, says] of [[{ manager: PDA }, 'manager', false], [{ staker: PDA }, 'staker', false], [{ stakeDeposit: PDA }, 'stakeDepositAuthority', true]]) {
      const results = [diff(s(), read(stakePool({ ...base, ...change })))];
      await describeEvents(results, { subjects: [s()], chain: stubChain(new Map()), db: await freshDb(), budget: createBudget() });
      const e = results[0].events[0];
      assert.deepEqual(e[field].after.controller, { type: 'not_identified' }, field);
      assert.equal(line.test(renderEvent(e)), says, field);
    }
  });

  it('holds nothing back when the token read of another alert fails', async () => {
    const MINT = addr('pool-neighbour-mint');
    const m = subject('mint', mint({ mintAuthority: KEY_A }), { address: MINT });
    const results = [diff(s(), read(stakePool({ ...base, manager: NEW_KEY }))), diff(m, read(mint({ mintAuthority: KEY_B })))];
    const out = await describeEvents(results, { subjects: [s(), m], chain: stubChain(new Map(), { fail: new BudgetError('rpc') }), db: null, budget: createBudget() });
    assert.equal(out.deferred, 1, 'the mint waits for the next tick');
    assert.deepEqual(types(results[0]), ['stake_pool_changed']);
    assert.deepEqual(types(results[1]), []);
  });
});

describe('diff: wallets', () => {
  const W = addr('wallet');
  const OWNER = addr('new-owner');

  it('reports creation at once, closing after 2 reads, owner, size and executable changes, and never lamports', () => {
    const created = diff(subject('wallet', null, { address: W }), read(systemAccount()));
    assert.deepEqual(created.events, [{ type: 'wallet_created', subject: W, slot: LATER, owner: SYSTEM_PROGRAM, space: 0, executable: false }]);
    const s = subject('wallet', systemAccount(), { address: W });
    assert.equal(diff(s, read(systemAccount({ lamports: 1 }))).update, null);
    assert.deepEqual(types(diff(s, read({ ...systemAccount(), owner: OWNER }))), ['wallet_owner_changed']);
    assert.deepEqual(diff(s, read({ ...systemAccount(), space: 165, executable: true })).events[0], { type: 'wallet_changed', subject: W, slot: LATER, space: [0, 165], executable: [false, true] });
    assert.deepEqual(diff(s, read(null)).update, { address: W, misses: 1 });
    assert.deepEqual(types(diff({ ...s, misses: 1 }, read(null))), ['wallet_closed']);
    const absent = subject('wallet', null, { address: W });
    assert.equal(diff(absent, read(null)).update, null, 'still no account: nothing to write');
  });
});

// ---------------------------------------------------------------------------------------------------------------

/** A chain stub whose mainnet answers from `accounts`, recording each call. */
function stubChain(accounts, { fail = null, slot = LATER + 5 } = {}) {
  const calls = [];
  return {
    calls,
    mainnet: {
      async getMultiple(addrs, opts) {
        calls.push({ addrs, opts });
        if (fail) throw fail;
        return { slot, accounts: addrs.map((a) => accounts.get(a) ?? null) };
      },
    },
  };
}

describe('describeEvents', () => {
  it('tells a program moved to loader v4 from a closed one with one read of the program accounts', async () => {
    const moved = subject('program', programData({ authority: KEY_A }), { address: addr('moved'), poll_address: addr('moved-pd', 'pda'), misses: 1 });
    const closed = subject('program', programData({ authority: KEY_A }), { address: addr('closed'), poll_address: addr('closed-pd', 'pda'), misses: 1 });
    const v4 = loaderV4({ authority: KEY_B, status: 'deployed' });
    const chain = stubChain(new Map([[moved.address, v4], [closed.address, programAccount(closed.poll_address)]]));
    const results = [diff(moved, read(null)), diff(closed, read(null))];
    await describeEvents(results, { subjects: [moved, closed], chain, db: null, budget: createBudget() });
    assert.equal(chain.calls.length, 1);
    assert.deepEqual(chain.calls[0].addrs, [moved.address, closed.address]);
    assert.deepEqual(results[0].events, [{ type: 'program_moved_to_loader_v4', subject: moved.address, slot: LATER + 5, programData: moved.poll_address, status: 'deployed', authority: { address: KEY_B, kind: 'single_key' } }]);
    assert.deepEqual(results[0].update, { address: moved.address, kind: 'program_v4', poll_address: moved.address, slice: 'head', fp: fingerprint('program_v4', v4), slot: LATER + 5, misses: 0, authority: KEY_B, follows: [{ role: 'upgrade', to: null }] });
    assert.deepEqual(results[1].events, [{ type: 'program_closed', subject: closed.address, slot: LATER + 5, programData: closed.poll_address }]);
    assert.deepEqual(results[1].update, { address: closed.address, fp: '-', slot: LATER + 5, misses: 0, authority: null, follows: [{ role: 'upgrade', to: null }] });
  });

  it('finds the move to loader v4 behind a ProgramData address that someone funded after the move', async () => {
    const s = subject('program', programData({ authority: KEY_A }), { address: addr('migrated'), poll_address: addr('migrated-pd', 'pda') });
    const funded = systemAccount({ lamports: 890880 });
    const first = diff(s, read(funded));
    assert.deepEqual(first.update, { address: s.address, misses: 1 });
    const results = [diff({ ...s, misses: 1 }, read(funded))];
    const v4 = loaderV4({ authority: KEY_A, status: 'deployed' });
    await describeEvents(results, { subjects: [s], chain: stubChain(new Map([[s.address, v4]])), db: null, budget: createBudget() });
    assert.deepEqual(types(results[0]), ['program_moved_to_loader_v4']);
    assert.equal(results[0].update.kind, 'program_v4');
    assert.equal(results[0].update.poll_address, s.address, 'the subject is re-targeted, so later loader-v4 changes are seen');
  });

  it('identifies a new upgrade authority that is a verified vault of a watched multisig, and adds the follows edge', async () => {
    const db = await freshDb();
    const ms = at('squads_v4_multisig');
    const msAddress = addressOf('mainnet-accounts.json', 'squads_v4_multisig');
    const VAULT = addr('vault-0', 'pda');
    await addWatch(db, 1, msAddress, { now: 1, row: { kind: 'squads_v4', poll_address: msAddress, slice: 'full', fp: fingerprint('squads_v4', ms), slot: 1 }, controllers: [{ address: VAULT, level: 'verified', multisig: msAddress, vault_index: 0 }] });
    const s = subject('program', programData({ authority: KEY_A }));
    const results = [diff(s, read(programData({ authority: VAULT })))];
    const budget = createBudget();
    await describeEvents(results, { subjects: [s], chain: stubChain(new Map()), db, budget });
    const e = results[0].events[0];
    assert.equal(e.before.kind, 'single_key');
    assert.equal(e.after.kind, 'pda');
    assert.deepEqual(e.after.controller, { type: 'squads_v4_vault', vault_index: 0, multisig: msAddress, ...summarizeSquadsV4(decodeSquadsV4(ms)) });
    assert.deepEqual(results[0].update.follows, [{ role: 'upgrade', to: msAddress }]);
    assert.deepEqual(budget.spent(), { d1: 1 });
    assert.equal(budget.curvesLeft(), 40 - 2 - 10, 'two authorities and ten members, each checked once');
    const text = renderEvent(e);
    assert.match(text, /Controller of <code>[^<]+<\/code>: Squads v4 vault 0 of <code>6hhB/);
    assert.match(text, /5 of 10 members \(10 can vote; 10 are Ed25519 keys\), time lock 86400 s, no config authority \(verified on-chain\)/);
  });

  it('drops the follows edges of a program or mint that is closed or finalized, and keeps the edge of a program that moved to loader v4 under the same vault', async () => {
    const db = await freshDb();
    const ms = at('squads_v4_multisig');
    const msAddress = addressOf('mainnet-accounts.json', 'squads_v4_multisig');
    const VAULT = addr('vault-0', 'pda');
    await addWatch(db, 1, msAddress, { now: 1, row: { kind: 'squads_v4', poll_address: msAddress, slice: 'full', fp: fingerprint('squads_v4', ms), slot: 1 }, controllers: [{ address: VAULT, level: 'verified', multisig: msAddress, vault_index: 0 }] });
    const finalized = subject('program_v4', loaderV4({ authority: VAULT }), { address: addr('edge-finalized'), authority: VAULT });
    const v4Closed = subject('program_v4', loaderV4({ authority: VAULT }), { address: addr('edge-v4-closed'), authority: VAULT, misses: 1 });
    const closed = subject('program', programData({ authority: VAULT }), { address: addr('edge-closed'), poll_address: addr('edge-closed-pd', 'pda'), authority: VAULT, misses: 1 });
    const moved = subject('program', programData({ authority: VAULT }), { address: addr('edge-moved'), poll_address: addr('edge-moved-pd', 'pda'), authority: VAULT, misses: 1 });
    const mintS = subject('mint', mint({ mintAuthority: VAULT, freezeAuthority: VAULT }), { address: addr('edge-mint'), misses: 1 });
    const all = [finalized, v4Closed, closed, moved, mintS];
    for (const s of all) {
      const follows = s.kind === 'mint' ? ['mint', 'freeze'].map((role) => ({ from: s.address, to: msAddress, role })) : [];
      await addWatch(db, 2, s.address, { now: 1, row: s, follows });
    }
    const edges = () => db.peek('SELECT from_subject, role FROM follows WHERE to_subject = ?1 ORDER BY from_subject, role', msAddress);
    assert.equal(edges().length, 6, 'four programs and two mint roles follow the multisig');
    const results = [
      diff(finalized, read(loaderV4({ authority: VAULT, status: 'finalized' }))),
      diff(v4Closed, read(null)),
      diff(closed, read(null)),
      diff(moved, read(null)),
      diff(mintS, read(null)),
    ];
    const chain = stubChain(new Map([[closed.address, programAccount(closed.poll_address)], [moved.address, loaderV4({ authority: VAULT })]]));
    await describeEvents(results, { subjects: all, chain, db, budget: createBudget() });
    assert.deepEqual(results.map(types), [['program_status_changed'], ['program_closed'], ['program_closed'], ['program_moved_to_loader_v4'], ['mint_closed']]);
    await store.commitTick(db, { subjectUpdates: results.map((r) => r.update), now: 2 });
    assert.deepEqual(edges(), [{ from_subject: moved.address, role: 'upgrade' }], 'only the moved program, whose loader-v4 authority is still the vault');
    assert.deepEqual(await store.watchersOf(db, [msAddress]), [{ chatId: 1, subject: msAddress }, { chatId: 2, subject: msAddress, via: moved.address, viaKind: 'program' }]);
    assert.match(renderEvent(results[3].events[0]), /Controller of <code>[^<]+<\/code>: Squads v4 vault 0 of /);
  });

  it('names a vault of a multisig nobody watches any more, adds no follows edge to it, and says how to follow it', async () => {
    const db = await freshDb();
    const ms = at('squads_v4_multisig');
    const msAddress = addressOf('mainnet-accounts.json', 'squads_v4_multisig');
    const VAULT = addr('vault-0', 'pda');
    await addWatch(db, 1, msAddress, { now: 1, row: { kind: 'squads_v4', poll_address: msAddress, slice: 'full', fp: fingerprint('squads_v4', ms), slot: 1 }, controllers: [{ address: VAULT, level: 'verified', multisig: msAddress, vault_index: 0 }] });
    await store.removeWatch(db, 1, msAddress);
    const s = subject('program', programData({ authority: KEY_A }));
    await addWatch(db, 2, s.address, { now: 1, row: s });
    const results = [diff(s, read(programData({ authority: VAULT })))];
    await describeEvents(results, { subjects: [s], chain: stubChain(new Map()), db, budget: createBudget() });
    const e = results[0].events[0];
    assert.deepEqual(e.after.controller, { type: 'squads_v4_vault', vault_index: 0, multisig: msAddress, followed: false });
    assert.deepEqual(results[0].update.follows, [{ role: 'upgrade', to: null }]);
    assert.match(renderEvent(e), new RegExp(`Watch does not follow <code>${msAddress}</code> now\\. To hear about its members, threshold and time lock, send /watch <code>${msAddress}</code>\\.`));
    await store.commitTick(db, { subjectUpdates: [results[0].update], now: 2 });
    assert.deepEqual((await store.listWatches(db, 2)).followed, [], '/list shows no multisig that Watch does not read');
  });

  it('identifies a new upgrade authority that is a Squads v3 authority, or the Squads v3 multisig itself, and adds the follows edge', async () => {
    const db = await freshDb();
    const v3 = SELFTEST.get(V3_MS);
    const AUTH1 = await v3AuthorityPda(V3_MS, 1);
    assert.equal(AUTH1, 'AeLmXCbPaQHGWRLr2saFsEVfmMNuKnxRAbWCT9P5twgz', 'the self-test: the Token-2022 upgrade authority is authority 1');
    const controllers = [V3_MS, AUTH1].map((address, i) => ({ address, level: 'verified', multisig: V3_MS, multisig_kind: 'squads_v3', vault_index: i }));
    await addWatch(db, 1, V3_MS, { now: 1, row: { kind: 'squads_v3', poll_address: V3_MS, slice: 'full', fp: fingerprint('squads_v3', v3), slot: 1 }, controllers });
    const p1 = subject('program', programData({ authority: KEY_A }), { address: addr('v3-program-1'), poll_address: addr('v3-program-1-pd', 'pda') });
    const p0 = subject('program', programData({ authority: KEY_A }), { address: addr('v3-program-0'), poll_address: addr('v3-program-0-pd', 'pda') });
    for (const p of [p1, p0]) await addWatch(db, 2, p.address, { now: 1, row: { ...p, authority: KEY_A } });
    const results = [diff(p1, read(programData({ authority: AUTH1 }))), diff(p0, read(programData({ authority: V3_MS })))];
    const budget = createBudget();
    await describeEvents(results, { subjects: [p1, p0], chain: stubChain(new Map()), db, budget });
    const [e1, e0] = results.map((r) => r.events[0]);
    assert.deepEqual(e1.after, { address: AUTH1, kind: 'pda', controller: { type: 'squads_v3_authority', authority_index: 1, multisig: V3_MS, ...summarizeSquadsV3(decodeSquadsV3(v3)) } });
    assert.equal(e0.after.controller.authority_index, 0);
    assert.deepEqual(results.map((r) => r.update.follows), [[{ role: 'upgrade', to: V3_MS }], [{ role: 'upgrade', to: V3_MS }]]);
    assert.deepEqual(budget.spent(), { d1: 1 }, 'one lookup for both');
    const text = renderEvent(e1);
    assert.match(text, new RegExp(`\\nController of <code>${AUTH1}</code>: Squads v3 authority 1 of <code>${V3_MS}</code> \\(verified on-chain: derived from <code>${V3_MS}</code>\\)\\n`));
    assert.match(text, new RegExp(`\\n<code>${V3_MS}</code>: 4 of 6 members \\(6 are Ed25519 keys\\); Squads v3 has no time lock \\(verified on-chain\\)\\n`));
    assert.match(renderEvent(e0), new RegExp(`\\nController of <code>${V3_MS}</code>: Squads v3 multisig <code>${V3_MS}</code> itself, which signs as its authority 0 \\(verified on-chain\\)\\n`));

    await store.commitTick(db, { subjectUpdates: results.map((r) => r.update), now: 2 });
    assert.deepEqual(db.peek('SELECT from_subject FROM follows WHERE to_subject = ?1 ORDER BY from_subject', V3_MS).map((r) => r.from_subject), [p0.address, p1.address].sort());
    const watchers = await store.watchersOf(db, [V3_MS]);
    assert.deepEqual(watchers.map((w) => [w.chatId, w.viaKind ?? null]), [[1, null], [2, 'program']], 'chat 2 hears about the multisig through its programs');
  });

  it('identifies a new mint authority that is the signer of a watched Coral multisig, links the mint, and names the multisig when nobody watches it', async () => {
    const db = await freshDb();
    const coral = SELFTEST.get(CORAL_MS);
    const SIGNER = await coralSignerFromNonce(CORAL_MS, decodeCoral(coral).nonce);
    assert.equal(SIGNER, '551FBXSXdhcRDDkdcb3ThDRg84Mwe5Zs6YjJ1EEoyzBp', 'the self-test: the Marinade upgrade authority');
    const controllers = [{ address: SIGNER, level: 'verified', multisig: CORAL_MS, multisig_kind: 'coral_multisig', vault_index: null }];
    await addWatch(db, 1, CORAL_MS, { now: 1, row: { kind: 'coral_multisig', poll_address: CORAL_MS, slice: 'full', fp: fingerprint('coral_multisig', coral), slot: 1 }, controllers });
    const MINT = addr('coral-mint');
    const s = subject('mint', mint({ mintAuthority: KEY_A }), { address: MINT });
    const results = [diff(s, read(mint({ mintAuthority: SIGNER })))];
    await describeEvents(results, { subjects: [s], chain: stubChain(new Map([[SIGNER, null]])), db, budget: createBudget() });
    const e = results[0].events[0];
    assert.deepEqual(e.after.controller, { type: 'coral_signer', multisig: CORAL_MS, ...summarizeCoral(decodeCoral(coral)) });
    assert.deepEqual(results[0].update.follows, [{ role: 'mint', to: CORAL_MS }]);
    const text = renderEvent(e);
    assert.match(text, new RegExp(`\\nController of <code>${SIGNER}</code>: the signer of Coral multisig <code>${CORAL_MS}</code> \\(verified on-chain: derived from <code>${CORAL_MS}</code> and its stored nonce\\)\\n`));
    assert.match(text, new RegExp(`\\n<code>${CORAL_MS}</code>: 6 of 13 owners \\(13 are Ed25519 keys\\); Coral has no time lock \\(verified on-chain\\)\\n`));

    await store.removeWatch(db, 1, CORAL_MS);
    const again = [diff(s, read(mint({ mintAuthority: SIGNER })))];
    await describeEvents(again, { subjects: [s], chain: stubChain(new Map([[SIGNER, null]])), db, budget: createBudget() });
    assert.deepEqual(again[0].events[0].after.controller, { type: 'coral_signer', multisig: CORAL_MS, followed: false });
    assert.deepEqual(again[0].update.follows, [{ role: 'mint', to: null }]);
    assert.match(renderEvent(again[0].events[0]), new RegExp(`Watch does not follow <code>${CORAL_MS}</code> now\\. To hear about its owners and threshold, send /watch <code>${CORAL_MS}</code>\\.`));
  });

  it('reads an SPL Token multisig of the other token program as a plain address, since only its own program honors it', async () => {
    const MINT = addr('mint-cross');
    const CROSS = addr('cross-program-multisig');
    const s = subject('mint', mint({ mintAuthority: KEY_A }), { address: MINT });
    const other = splMultisig({ m: 2, signers: [addr('cross-1'), addr('cross-2'), addr('cross-3')], owner: TOKEN_2022_PROGRAM });
    const results = [diff(s, read(mint({ mintAuthority: CROSS })))];
    await describeEvents(results, { subjects: [s], chain: stubChain(new Map([[CROSS, other]])), db: null, budget: createBudget() });
    assert.equal(results[0].events[0].after.kind, 'single_key', 'a Token mint ignores a Token-2022 multisig: the address is a key');
    const same = [diff(s, read(mint({ mintAuthority: CROSS })))];
    await describeEvents(same, { subjects: [s], chain: stubChain(new Map([[CROSS, { ...other, owner: s.fp.split(':')[0] }]])), db: null, budget: createBudget() });
    assert.equal(same[0].events[0].after.kind.type, 'spl_token');
  });

  it('says "not identified" for any other program-derived authority and drops the old edge', async () => {
    const db = await freshDb();
    const s = subject('program', programData({ authority: KEY_A }));
    const results = [diff(s, read(programData({ authority: PDA })))];
    await describeEvents(results, { subjects: [s], chain: stubChain(new Map()), db, budget: createBudget() });
    assert.deepEqual(results[0].events[0].after, { address: PDA, kind: 'pda', controller: { type: 'not_identified' } });
    assert.deepEqual(results[0].update.follows, [{ role: 'upgrade', to: null }]);
    const removed = [diff(s, read(programData({ authority: null })))];
    await describeEvents(removed, { subjects: [s], chain: stubChain(new Map()), db, budget: createBudget() });
    assert.deepEqual(removed[0].update.follows, [{ role: 'upgrade', to: null }]);
  });

  it('reads a new mint authority, since an SPL Token multisig sits at an address on the curve', async () => {
    const MINT = addr('mint-x');
    const MULTISIG = addressOf('mainnet-accounts.json', 'spl_multisig');
    const s = subject('mint', mint({ mintAuthority: KEY_A, freezeAuthority: KEY_A }), { address: MINT });
    const chain = stubChain(new Map([[MULTISIG, at('spl_multisig')], [KEY_B, systemAccount()]]));
    const results = [diff(s, read(mint({ mintAuthority: MULTISIG, freezeAuthority: KEY_B })))];
    await describeEvents(results, { subjects: [s], chain, db: null, budget: createBudget() });
    assert.equal(chain.calls.length, 1, 'one read for both authorities');
    assert.deepEqual(chain.calls[0].opts.dataSlice, { offset: 0, length: 355 });
    const [m, f] = results[0].events;
    assert.equal(m.after.kind.type, 'spl_token');
    assert.equal(m.after.kind.m, 2);
    assert.equal(m.after.kind.n, 4);
    assert.equal(f.after.kind, 'single_key');
    assert.deepEqual(results[0].update.follows, [{ role: 'mint', to: null }, { role: 'freeze', to: null }]);
    assert.match(renderEvent(m), /SPL Token multisig, 2 of 4 signers; 4 of them Ed25519 keys \(verified on-chain\)/);
  });

  it('describes the authorities of a re-created mint, and links a vault of a watched multisig', async () => {
    const db = await freshDb();
    const ms = at('squads_v4_multisig');
    const msAddress = addressOf('mainnet-accounts.json', 'squads_v4_multisig');
    const VAULT = addr('vault-0', 'pda');
    await addWatch(db, 1, msAddress, { now: 1, row: { kind: 'squads_v4', poll_address: msAddress, slice: 'full', fp: fingerprint('squads_v4', ms), slot: 1 }, controllers: [{ address: VAULT, level: 'verified', multisig: msAddress, vault_index: 0 }] });
    const MINT = addr('mint-recreated');
    const closed = { ...subject('mint', null, { address: MINT }), fp: '-' };
    const results = [diff(closed, read(mint({ mintAuthority: VAULT, freezeAuthority: KEY_A, owner: TOKEN_2022_PROGRAM })))];
    const chain = stubChain(new Map([[VAULT, null], [KEY_A, systemAccount()]]));
    await describeEvents(results, { subjects: [closed], chain, db, budget: createBudget() });
    const e = results[0].events[0];
    assert.equal(e.mintAuthority.controller.type, 'squads_v4_vault');
    assert.equal(e.freezeAuthority.kind, 'single_key');
    assert.deepEqual(results[0].update.follows, [{ role: 'mint', to: msAddress }, { role: 'freeze', to: null }]);
  });

  it('gives added Squads members their key kinds', async () => {
    const MS = addr('ms-kinds');
    const base = { createKey: addr('ck'), threshold: 1, members: [{ key: KEY_A, mask: 7 }] };
    const s = subject('squads_v4', squadsV4(base), { address: MS });
    const results = [diff(s, read(squadsV4({ ...base, members: [...base.members, { key: PDA, mask: 2 }, { key: KEY_B, mask: 1 }] })))];
    await describeEvents(results, { subjects: [s], chain: stubChain(new Map()), db: await freshDb(), budget: createBudget() });
    assert.deepEqual(results[0].events[0].added, [{ key: PDA, mask: 2, kind: 'pda', controller: { type: 'not_identified', owner: null } }, { key: KEY_B, mask: 1, kind: 'single_key' }]);
  });

  describe('added members that no Ed25519 key signs for', () => {
    const MS = addr('ms-signers');
    const PROGRAM = addr('pq-account-program');
    const CHECKER = addr('pq-checker');
    const REVIEWED = [{ program: PROGRAM, layouts: [{ length: 80, nonce: 8, checker: 40 }], checkers: new Set([CHECKER]) }];
    const base = { createKey: addr('ck-signers'), threshold: 1, members: [{ key: KEY_A, mask: 7 }] };
    const pqAccount = ({ owner = PROGRAM, checker = CHECKER, nonce = 1, length = 80 } = {}) => {
      const bytes = new Uint8Array(length);
      bytes[8] = nonce;
      bytes.set(addressBytes(checker), 40);
      return { owner, executable: false, lamports: 1, space: length, bytes };
    };
    const grow = (...keys) => {
      const s = subject('squads_v4', squadsV4(base), { address: MS });
      return { s, results: [diff(s, read(squadsV4({ ...base, members: [...base.members, ...keys.map((key) => ({ key, mask: 2 }))] })))] };
    };

    it('names a reviewed post-quantum account, in the title too', async () => {
      const { s, results } = grow(PDA);
      const chain = stubChain(new Map([[PDA, pqAccount()]]));
      await describeEvents(results, { subjects: [s], chain, db: await freshDb(), budget: createBudget(), reviewed: REVIEWED });
      const [e] = results[0].events;
      assert.deepEqual(e.added[0].controller, { type: 'pq_account', program: PROGRAM });
      assert.deepEqual(chain.calls.map((c) => c.addrs), [[PDA]]);
      const text = renderEvent(e);
      assert.match(text, /^<b>Squads multisig changed: post-quantum key added<\/b>\n/);
      assert.ok(text.includes(`Added: <code>${PDA}</code>, a post-quantum key, held by an account of <code>${PROGRAM}</code>; can vote (verified on-chain)`));
      assert.doesNotMatch(text, /not identified/);
    });

    it('calls nothing post-quantum without a review, a known length, a nonce and a reviewed checker', async () => {
      const cases = [[pqAccount(), []], [pqAccount({ owner: KEY_B }), REVIEWED], [pqAccount({ length: 81 }), REVIEWED], [pqAccount({ nonce: 0 }), REVIEWED], [pqAccount({ checker: KEY_B }), REVIEWED], [systemAccount(), REVIEWED]];
      for (const [account, reviewed] of cases) {
        const { s, results } = grow(PDA);
        await describeEvents(results, { subjects: [s], chain: stubChain(new Map([[PDA, account]])), db: await freshDb(), budget: createBudget(), reviewed });
        const [e] = results[0].events;
        assert.deepEqual(e.added[0].controller, { type: 'not_identified', owner: account.owner });
        const text = renderEvent(e);
        assert.match(text, /^<b>Squads multisig changed<\/b>\n/);
        assert.ok(text.includes(`What signs for <code>${PDA}</code> is not identified. No Ed25519 key signs for it directly: it can be the vault of a multisig Watch does not know, or an account with a key of another kind.`));
      }
    });

    it('never calls a key on the curve post-quantum, whatever its account holds, and reads no account for it', async () => {
      const { s, results } = grow(KEY_B);
      const chain = stubChain(new Map([[KEY_B, pqAccount()]]));
      await describeEvents(results, { subjects: [s], chain, db: null, budget: createBudget(), reviewed: REVIEWED });
      assert.deepEqual(results[0].events[0].added, [{ key: KEY_B, mask: 2, kind: 'single_key' }]);
      assert.equal(chain.calls.length, 0);
    });

    it('names the vault of a multisig that Watch knows, without reading the address', async () => {
      const db = await freshDb();
      const other = at('squads_v4_multisig');
      const otherAddress = addressOf('mainnet-accounts.json', 'squads_v4_multisig');
      await addWatch(db, 1, otherAddress, { now: 1, row: { kind: 'squads_v4', poll_address: otherAddress, slice: 'full', fp: fingerprint('squads_v4', other), slot: 1 }, controllers: [{ address: PDA, level: 'verified', multisig: otherAddress, vault_index: 1, multisig_kind: 'squads_v4' }] });
      const { s, results } = grow(PDA);
      const chain = stubChain(new Map());
      await describeEvents(results, { subjects: [s], chain, db, budget: createBudget(), reviewed: REVIEWED });
      assert.equal(chain.calls.length, 0);
      assert.ok(renderEvent(results[0].events[0]).includes(`Added: <code>${PDA}</code>, Squads v4 vault 1 of <code>${otherAddress}</code>, so the members of that multisig sign for it; can vote (verified on-chain)`));
      assert.equal(results[0].update.follows, undefined, 'a member adds no edge');
    });

    it('waits for the next tick when the address cannot be read', async () => {
      const { s, results } = grow(PDA);
      const failing = { mainnet: { getMultiple: async () => { throw new RpcError('down', { method: 'getMultipleAccounts' }); } } };
      const out = await describeEvents(results, { subjects: [s], chain: failing, db: await freshDb(), budget: createBudget() });
      assert.deepEqual([out.deferred, results[0].update, results[0].events], [1, null, []]);
    });

    it('names a new upgrade authority that is a post-quantum account, and reads it only after a program was reviewed', async () => {
      for (const reviewed of [REVIEWED, []]) {
        const s = subject('program', programData({ authority: KEY_A }));
        const results = [diff(s, read(programData({ authority: PDA })))];
        const chain = stubChain(new Map([[PDA, pqAccount()]]));
        await describeEvents(results, { subjects: [s], chain, db: await freshDb(), budget: createBudget(), reviewed });
        const text = renderEvent(results[0].events[0]);
        assert.equal(chain.calls.length, reviewed.length);
        assert.match(text, reviewed.length ? /^<b>Upgrade authority changed: post-quantum key<\/b>\n/ : /^<b>Upgrade authority changed<\/b>\n/);
        assert.match(text, reviewed.length ? /Controller of <code>[^<]+<\/code>: a post-quantum key, held by an account of <code>[^<]+<\/code> \(verified on-chain\)/ : /: not identified\. If you know the multisig/);
      }
    });
  });

  it('never holds an alert back for the curve budget: the new authority is checked first, and a key past the budget reads "not checked"', async () => {
    const s = subject('program', programData({ authority: KEY_A }));
    const tight = [diff(s, read(programData({ authority: KEY_B })))];
    const out = await describeEvents(tight, { subjects: [s], chain: stubChain(new Map()), db: null, budget: createBudget({ curveChecks: 1 }) });
    assert.equal(out.deferred, 0);
    assert.equal(tight[0].update.authority, KEY_B);
    assert.equal(tight[0].events[0].after.kind, 'single_key');
    assert.equal(tight[0].events[0].before.kind, KIND_NOT_CHECKED);
    assert.match(renderEvent(tight[0].events[0]), /\nBefore: <code>[^<]+<\/code>, key kind not checked in this read; scan this address to see it \(verified on-chain, slot 400000000\)\n/);
  });

  it('sends a Squads change that adds more than 40 members at once, with the key kinds that fit, and is quiet afterwards', async () => {
    const MS = addr('ms-41');
    const base = { createKey: addr('ck-41'), threshold: 2, timeLock: 86400, members: [{ key: KEY_A, mask: 7 }, { key: KEY_B, mask: 7 }] };
    const added = Array.from({ length: 41 }, (_, i) => ({ key: addr(`added-${i}`), mask: 2 }));
    const s = subject('squads_v4', squadsV4(base), { address: MS });
    const changed = squadsV4({ ...base, timeLock: 0, members: [...base.members, ...added] });
    const results = [diff(s, read(changed))];
    const budget = createBudget();
    const out = await describeEvents(results, { subjects: [s], chain: stubChain(new Map()), db: await freshDb(), budget });
    assert.equal(out.deferred, 0);
    const e = results[0].events[0];
    assert.deepEqual(e.timeLock, [86400, 0], 'the time lock change goes out with the members');
    assert.equal(e.added.filter((m) => m.kind === 'single_key').length, 40);
    assert.equal(e.added.filter((m) => m.kind === KIND_NOT_CHECKED).length, 1);
    assert.equal(budget.curvesLeft(), 0);
    const text = renderEvent(e);
    assert.match(text, /Added: <code>[^<]+<\/code>, key kind not checked; can vote \(verified on-chain\)/);
    assert.match(text, /Time lock: 86400 s → 0 s \(verified on-chain\)/);
    const next = diff({ ...s, fp: results[0].update.fp, slot: LATER }, read(changed, LATER + 10));
    assert.deepEqual([next.update, next.events], [null, []], 'committed once: the next tick finds nothing new');
  });

  it('checks the new authorities of every subject before added Squads members, and takes turns by minute', async () => {
    // A multisig that sorts first and adds 40 fresh members every minute cannot starve another subject's alert.
    const MS = addr('ms-busy');
    const base = { createKey: addr('ck-busy'), threshold: 1, members: [{ key: KEY_A, mask: 7 }] };
    const busy = subject('squads_v4', squadsV4(base), { address: MS });
    const victim = subject('program', programData({ authority: KEY_A }), { address: addr('victim'), poll_address: addr('victim-pd', 'pda') });
    const flood = squadsV4({ ...base, members: [...base.members, ...Array.from({ length: 40 }, (_, i) => ({ key: addr(`flood-${i}`), mask: 2 }))] });
    const results = [diff(busy, read(flood)), diff(victim, read(programData({ authority: KEY_B })))];
    const out = await describeEvents(results, { subjects: [busy, victim], chain: stubChain(new Map()), db: await freshDb(), budget: createBudget() });
    assert.equal(out.deferred, 0);
    assert.equal(results[1].events[0].after.kind, 'single_key', "the victim's new authority is checked");
    assert.equal(results[1].events[0].before.kind, 'single_key');
    assert.equal(results[0].events[0].added.filter((m) => m.kind === KIND_NOT_CHECKED).length, 2, 'two checks went to the victim first; 38 members fit');

    const p1 = subject('program', programData({ authority: KEY_A }), { address: addr('turn-1'), poll_address: addr('turn-1-pd', 'pda') });
    const p2 = subject('program', programData({ authority: KEY_A }), { address: addr('turn-2'), poll_address: addr('turn-2-pd', 'pda') });
    const turn = async (rotate) => {
      const rs = [diff(p1, read(programData({ authority: addr('turn-new-1') }))), diff(p2, read(programData({ authority: addr('turn-new-2') })))];
      // A key whose kind was not checked is still looked up among the verified vaults, hence the D1 shim.
      await describeEvents(rs, { subjects: [p1, p2], chain: stubChain(new Map()), db: await freshDb(), budget: createBudget({ curveChecks: 1 }), rotate });
      return rs.map((r) => r.events[0].after.kind);
    };
    assert.deepEqual(await turn(0), ['single_key', KIND_NOT_CHECKED]);
    assert.deepEqual(await turn(1), [KIND_NOT_CHECKED, 'single_key']);
  });

  it('reads more than 100 gone programs or new token authorities in calls of at most 100 addresses', async () => {
    const gone = Array.from({ length: 101 }, (_, i) => subject('program', programData({ authority: KEY_A }), { address: addr(`many-gone-${i}`), poll_address: addr(`many-gone-pd-${i}`, 'pda'), misses: 1 }));
    const mints = Array.from({ length: 101 }, (_, i) => subject('mint', mint({ mintAuthority: KEY_A }), { address: addr(`many-mint-${i}`) }));
    const results = [...gone.map((s) => diff(s, read(null))), ...mints.map((s, i) => diff(s, read(mint({ mintAuthority: addr(`many-new-${i}`) }))))];
    const chain = stubChain(new Map());
    const out = await describeEvents(results, { subjects: [...gone, ...mints], chain, db: await freshDb(), budget: createBudget() });
    assert.equal(out.deferred, 0);
    assert.deepEqual(chain.calls.map((c) => c.addrs.length), [100, 1, 100, 1]);
    assert.ok(results.every((r) => r.events.length === 1 && r.update));
  });

  it('defers a subject whose reads the subrequest budget cannot pay for, so the next tick sees it again', async () => {
    const MINT = addr('mint-y');
    const m = subject('mint', mint({ mintAuthority: KEY_A }), { address: MINT });
    const noRpc = [diff(m, read(mint({ mintAuthority: KEY_B })))];
    await describeEvents(noRpc, { subjects: [m], chain: stubChain(new Map(), { fail: new BudgetError('rpc') }), db: null, budget: createBudget() });
    assert.equal(noRpc[0].deferred, true);
    assert.equal(noRpc[0].update, null);

    const db = await freshDb();
    const p = subject('program', programData({ authority: KEY_A }));
    const noD1 = [diff(p, read(programData({ authority: PDA })))];
    await describeEvents(noD1, { subjects: [p], chain: stubChain(new Map()), db, budget: createBudget({ subrequests: 15 }), keep: 15 });
    assert.equal(noD1[0].deferred, true);
  });
});
