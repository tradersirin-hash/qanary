import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { LOADER_UPGRADEABLE, LOADER_V4, SYSTEM_PROGRAM, TOKEN_2022_PROGRAM } from '../../app/src/lib/authority/constants.mjs';
import { KIND_NOT_CHECKED } from '../../app/src/lib/authority/evidence.mjs';
import { summarizeSquadsV4, decodeSquadsV4 } from '../../app/src/lib/authority/squads.mjs';
import { splMultisigSummary, decodeSplMultisig } from '../../app/src/lib/authority/token.mjs';
import { BudgetError, createBudget } from '../src/budget.mjs';
import { bytesToBase64, maskBytes } from '../../app/src/lib/authority/bytes.mjs';
import { decodeFingerprint, describeEvents, diff, fingerprint, KEEP, maskedBase64, NOT_POLLED, splSummary, squadsSummary } from '../src/detectors.mjs';
import { renderEvent } from '../src/messages.mjs';
import * as store from '../src/store.mjs';
import { loaderV4, mint, patch, programAccount, programData, splMultisig, squadsV4, systemAccount, token2022Mint } from './helpers/accounts.mjs';
import { blockNetwork } from './helpers/fake-fetch.mjs';
import { addressOf, recordedAccounts, sliced } from './helpers/fake-rpc.mjs';
import { addr, freshDb } from './helpers/world.mjs';

blockNetwork();

const SLOT = 400000000;
const LATER = SLOT + 25;
const MAINNET = recordedAccounts('mainnet-accounts.json');
const DEVNET = recordedAccounts('devnet-accounts.json');
const at = (role, file = 'mainnet-accounts.json') => (file.startsWith('devnet') ? DEVNET : MAINNET).get(addressOf(file, role));

const KEY_A = addr('authority-a');
const KEY_B = addr('authority-b');
const PDA = addr('authority-pda', 'pda');
const PROGRAM = addr('program');
const PD = addr('programdata', 'pda');

const subject = (kind, account, extra = {}) => ({
  address: extra.address ?? PROGRAM,
  kind,
  poll_address: extra.poll_address ?? (kind === 'program' ? PD : (extra.address ?? PROGRAM)),
  slice: kind === 'squads_v4' ? 'full' : 'head',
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
    await store.addWatch(db, 1, msAddress, { now: 1, row: { kind: 'squads_v4', poll_address: msAddress, slice: 'full', fp: fingerprint('squads_v4', ms), slot: 1 }, controllers: [{ address: VAULT, level: 'verified', multisig: msAddress, vault_index: 0 }] });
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
    await store.addWatch(db, 1, msAddress, { now: 1, row: { kind: 'squads_v4', poll_address: msAddress, slice: 'full', fp: fingerprint('squads_v4', ms), slot: 1 }, controllers: [{ address: VAULT, level: 'verified', multisig: msAddress, vault_index: 0 }] });
    const finalized = subject('program_v4', loaderV4({ authority: VAULT }), { address: addr('edge-finalized'), authority: VAULT });
    const v4Closed = subject('program_v4', loaderV4({ authority: VAULT }), { address: addr('edge-v4-closed'), authority: VAULT, misses: 1 });
    const closed = subject('program', programData({ authority: VAULT }), { address: addr('edge-closed'), poll_address: addr('edge-closed-pd', 'pda'), authority: VAULT, misses: 1 });
    const moved = subject('program', programData({ authority: VAULT }), { address: addr('edge-moved'), poll_address: addr('edge-moved-pd', 'pda'), authority: VAULT, misses: 1 });
    const mintS = subject('mint', mint({ mintAuthority: VAULT, freezeAuthority: VAULT }), { address: addr('edge-mint'), misses: 1 });
    const all = [finalized, v4Closed, closed, moved, mintS];
    for (const s of all) {
      const follows = s.kind === 'mint' ? ['mint', 'freeze'].map((role) => ({ from: s.address, to: msAddress, role })) : [];
      await store.addWatch(db, 2, s.address, { now: 1, row: s, follows });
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
    await store.addWatch(db, 1, msAddress, { now: 1, row: { kind: 'squads_v4', poll_address: msAddress, slice: 'full', fp: fingerprint('squads_v4', ms), slot: 1 }, controllers: [{ address: VAULT, level: 'verified', multisig: msAddress, vault_index: 0 }] });
    await store.removeWatch(db, 1, msAddress);
    const s = subject('program', programData({ authority: KEY_A }));
    await store.addWatch(db, 2, s.address, { now: 1, row: s });
    const results = [diff(s, read(programData({ authority: VAULT })))];
    await describeEvents(results, { subjects: [s], chain: stubChain(new Map()), db, budget: createBudget() });
    const e = results[0].events[0];
    assert.deepEqual(e.after.controller, { type: 'squads_v4_vault', vault_index: 0, multisig: msAddress, followed: false });
    assert.deepEqual(results[0].update.follows, [{ role: 'upgrade', to: null }]);
    assert.match(renderEvent(e), new RegExp(`Watch does not follow <code>${msAddress}</code> now\\. To hear about its members, threshold and time lock, send /watch <code>${msAddress}</code>\\.`));
    await store.commitTick(db, { subjectUpdates: [results[0].update], now: 2 });
    assert.deepEqual((await store.listWatches(db, 2)).followed, [], '/list shows no multisig that Watch does not read');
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
    await store.addWatch(db, 1, msAddress, { now: 1, row: { kind: 'squads_v4', poll_address: msAddress, slice: 'full', fp: fingerprint('squads_v4', ms), slot: 1 }, controllers: [{ address: VAULT, level: 'verified', multisig: msAddress, vault_index: 0 }] });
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
    await describeEvents(results, { subjects: [s], chain: stubChain(new Map()), db: null, budget: createBudget() });
    assert.deepEqual(results[0].events[0].added, [{ key: PDA, mask: 2, kind: 'pda' }, { key: KEY_B, mask: 1, kind: 'single_key' }]);
  });

  it('never holds an alert back for the curve budget: the new authority is checked first, and a key past the budget reads "not checked"', async () => {
    const s = subject('program', programData({ authority: KEY_A }));
    const tight = [diff(s, read(programData({ authority: KEY_B })))];
    const out = await describeEvents(tight, { subjects: [s], chain: stubChain(new Map()), db: null, budget: createBudget({ curveChecks: 1 }) });
    assert.equal(out.deferred, 0);
    assert.equal(tight[0].update.authority, KEY_B);
    assert.equal(tight[0].events[0].after.kind, 'single_key');
    assert.equal(tight[0].events[0].before.kind, KIND_NOT_CHECKED);
    assert.match(renderEvent(tight[0].events[0]), /\nBefore: <code>[^<]+<\/code>, key kind not checked in this read; Scan shows it \(verified on-chain, slot 400000000\)\n/);
  });

  it('sends a Squads change that adds more than 40 members at once, with the key kinds that fit, and is quiet afterwards', async () => {
    const MS = addr('ms-41');
    const base = { createKey: addr('ck-41'), threshold: 2, timeLock: 86400, members: [{ key: KEY_A, mask: 7 }, { key: KEY_B, mask: 7 }] };
    const added = Array.from({ length: 41 }, (_, i) => ({ key: addr(`added-${i}`), mask: 2 }));
    const s = subject('squads_v4', squadsV4(base), { address: MS });
    const changed = squadsV4({ ...base, timeLock: 0, members: [...base.members, ...added] });
    const results = [diff(s, read(changed))];
    const budget = createBudget();
    const out = await describeEvents(results, { subjects: [s], chain: stubChain(new Map()), db: null, budget });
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
    const out = await describeEvents(results, { subjects: [busy, victim], chain: stubChain(new Map()), db: null, budget: createBudget() });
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
