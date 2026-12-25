// One sample of every message Watch renders, for the snapshot and the text checks in messages.test.mjs. Addresses
// come from role names (helpers/world.mjs addr), never from a protocol or token.

import { splMultisigSummary } from '../../../app/src/lib/authority/token.mjs';
import { DEFAULT_LIMITS } from '../../src/config.mjs';
import * as m from '../../src/messages.mjs';
import { addr } from './world.mjs';

export const A = {
  program: addr('program'),
  programData: addr('programdata', 'pda'),
  key1: addr('upgrade-key-1'),
  key2: addr('upgrade-key-2'),
  vault: addr('vault-0', 'pda'),
  vault2: addr('vault-1', 'pda'),
  unknownPda: addr('unknown-pda', 'pda'),
  multisig: addr('multisig'),
  mint: addr('mint'),
  splMultisig: addr('spl-token-multisig'),
  member1: addr('member-1'),
  member2: addr('member-2'),
  memberPda: addr('member-pda', 'pda'),
  config: addr('config-authority'),
  rent: addr('rent-collector'),
  wallet: addr('wallet'),
  owner1: addr('owner-1'),
  owner2: addr('owner-2'),
  claimer: addr('claimer'),
  v3Multisig: addr('v3-multisig', 'pda'),
  v3Authority: addr('v3-authority-1', 'pda'),
  coralMultisig: addr('coral-multisig'),
  coralSigner: addr('coral-signer', 'pda'),
  pool: addr('stake-pool'),
  poolProgram: addr('stake-pool-program'),
  poolMint: addr('stake-pool-mint'),
  poolDeposit: addr('stake-pool-deposit', 'pda'),
  signature: '5'.repeat(20) + 'Kx'.repeat(20) + 'z'.repeat(28),
};

export const V3_SUMMARY = Object.freeze({ threshold: 4, authority_index_max: 1, members: 6, member_kinds: { single_key: 6, pda: 0, burned: 0 } });
export const CORAL_SUMMARY = Object.freeze({ threshold: 6, members: 13, member_kinds: { single_key: 12, pda: 1, burned: 0 } });

export const SQUADS_SUMMARY = Object.freeze({
  threshold: 5,
  time_lock_seconds: 86400,
  members: 10,
  voters: 10,
  member_kinds: { single_key: 10, pda: 0, burned: 0 },
  config_authority: null,
});

const vaultController = { type: 'squads_v4_vault', vault_index: 0, multisig: A.multisig, ...SQUADS_SUMMARY };
const splSummary = splMultisigSummary({ m: 2, signers: [A.member1, A.member2, A.key1, A.key2] });
const SLOT = 380000123;

/** Events by name: [event, recipient]. */
export const EVENTS = {
  redeployed: [{ type: 'program_redeployed', subject: A.program, slot: SLOT, loader: 'upgradeable', deploySlot: [370000000, 379999999], size: [1200000, 1250000], authority: { address: A.key1, kind: 'single_key' } }],
  resized: [{ type: 'program_resized', subject: A.program, slot: SLOT, loader: 'upgradeable', size: [1200000, 1250000], deploySlot: 379999999 }],
  redeployedV4: [{ type: 'program_redeployed', subject: A.program, slot: SLOT, loader: 'loader_v4', deploySlot: [1, 2], authority: { address: A.vault, kind: 'pda' } }],
  upgradeToVault: [{ type: 'upgrade_authority_changed', subject: A.program, slot: SLOT, before: { address: A.key1, kind: 'single_key', slot: 370000000 }, after: { address: A.vault, kind: 'pda', controller: vaultController } }],
  upgradeToUnfollowedVault: [{ type: 'upgrade_authority_changed', subject: A.program, slot: SLOT, before: { address: A.key1, kind: 'single_key', slot: 370000000 }, after: { address: A.vault, kind: 'pda', controller: { type: 'squads_v4_vault', vault_index: 0, multisig: A.multisig, followed: false } } }],
  upgradeToUnknownPda: [{ type: 'upgrade_authority_changed', subject: A.program, slot: SLOT, before: { address: A.key1, kind: 'single_key', slot: 370000000 }, after: { address: A.unknownPda, kind: 'pda', controller: { type: 'not_identified' } } }],
  mintToSplMultisig: [{ type: 'mint_authority_changed', subject: A.mint, slot: SLOT, before: { address: A.key1, kind: 'single_key', slot: 1 }, after: { address: A.splMultisig, kind: splSummary } }],
  freezeToKey: [{ type: 'freeze_authority_changed', subject: A.mint, slot: SLOT, before: { address: A.key1, slot: 2 }, after: { address: A.key2 } }],
  upgradeRemoved: [{ type: 'upgrade_authority_removed', subject: A.program, slot: SLOT, before: { address: A.vault, kind: 'pda', slot: 3 } }],
  mintRemoved: [{ type: 'mint_authority_removed', subject: A.mint, slot: SLOT, before: { address: A.key1, kind: 'single_key', slot: 4 } }],
  freezeRemoved: [{ type: 'freeze_authority_removed', subject: A.mint, slot: SLOT, before: { address: A.key2, kind: 'single_key' } }],
  programClosed: [{ type: 'program_closed', subject: A.program, slot: SLOT, programData: A.programData }],
  programClosedV4: [{ type: 'program_closed', subject: A.program, slot: SLOT }],
  movedToV4: [{ type: 'program_moved_to_loader_v4', subject: A.program, slot: SLOT, programData: A.programData, status: 'deployed', authority: { address: A.key1, kind: 'single_key' } }],
  statusFinalized: [{ type: 'program_status_changed', subject: A.program, slot: SLOT, status: ['deployed', 'finalized'] }],
  statusRetracted: [{ type: 'program_status_changed', subject: A.program, slot: SLOT, status: ['deployed', 'retracted'] }],
  mintClosed: [{ type: 'mint_closed', subject: A.mint, slot: SLOT }],
  mintRecreated: [{ type: 'mint_recreated', subject: A.mint, slot: SLOT, closedSlot: 379990000, tokenProgram: 'token_2022', mintAuthority: { address: A.vault, kind: 'pda', controller: vaultController }, freezeAuthority: null }],
  mintReinitialized: [
    {
      type: 'mint_recreated',
      subject: A.mint,
      slot: SLOT,
      why: 'authority_appeared',
      tokenProgram: 'token_2022',
      before: { mintAuthority: null, freezeAuthority: A.key2, slot: 379000000 },
      mintAuthority: { address: A.key1, kind: 'single_key' },
      freezeAuthority: { address: A.key2, kind: 'single_key' },
    },
  ],
  mintReinitializedDecimals: [{ type: 'mint_recreated', subject: A.mint, slot: SLOT, why: 'decimals', decimals: [6, 9], tokenProgram: 'token', before: { mintAuthority: A.key1, freezeAuthority: null, slot: 5 }, mintAuthority: { address: A.key1, kind: 'single_key' }, freezeAuthority: null }],
  mintReinitializedProgram: [{ type: 'mint_recreated', subject: A.mint, slot: SLOT, why: 'token_program', tokenPrograms: ['token_2022', 'token'], tokenProgram: 'token', before: { mintAuthority: A.key1, freezeAuthority: null, slot: 5 }, mintAuthority: { address: A.key2, kind: 'single_key' }, freezeAuthority: null }],
  programRecreated: [{ type: 'program_recreated', subject: A.program, slot: SLOT, closedSlot: 379990000, loader: 'loader_v4', deploySlot: 380000100, status: 'deployed', authority: { address: A.unknownPda, kind: 'pda', controller: { type: 'not_identified' } } }],
  programRecreatedFinalized: [{ type: 'program_recreated', subject: A.program, slot: SLOT, closedSlot: 379990000, loader: 'loader_v4', deploySlot: 380000100, status: 'finalized', authority: null }],
  squadsChanged: [
    {
      type: 'squads_changed',
      subject: A.multisig,
      slot: SLOT,
      threshold: [3, 3],
      members: [6, 7],
      timeLock: [86400, 0],
      added: [{ key: A.member1, mask: 7, kind: 'single_key' }, { key: A.memberPda, mask: 2 }],
      removed: [{ key: A.member2 }],
      permissions: [{ key: A.key1, before: 2, after: 7 }, { key: A.key2, before: 1, after: 0 }],
      configAuthority: [null, A.config],
      rentCollector: [null, A.rent],
    },
  ],
  squadsPqMember: [{ type: 'squads_changed', subject: A.multisig, slot: SLOT, threshold: [3, 3], members: [6, 7], added: [{ key: A.memberPda, mask: 7, kind: 'pda', controller: { type: 'pq_account', program: A.program } }] }, { lists: 1 }],
  squadsUnnamedMembers: [
    {
      type: 'squads_changed',
      subject: A.multisig,
      slot: SLOT,
      threshold: [3, 3],
      members: [6, 9],
      added: [
        { key: A.memberPda, mask: 7, kind: 'pda', controller: { type: 'not_identified', owner: null } },
        { key: A.unknownPda, mask: 2, kind: 'pda', controller: { type: 'not_identified', owner: A.program } },
        { key: A.vault2, mask: 2, kind: 'pda', controller: { ...vaultController, vault_index: 1, multisig: A.coralMultisig } },
      ],
    },
  ],
  upgradeToPqAccount: [{ type: 'upgrade_authority_changed', subject: A.program, slot: SLOT, before: { address: A.key1, kind: 'single_key', slot: 370000000 }, after: { address: A.unknownPda, kind: 'pda', controller: { type: 'pq_account', program: A.poolProgram } } }],
  squadsConfigRemoved: [{ type: 'squads_changed', subject: A.multisig, slot: SLOT, threshold: [2, 3], members: [5, 5], configAuthority: [A.config, null], rentCollector: [A.rent, null] }],
  squadsViaProgram: [{ type: 'squads_changed', subject: A.multisig, slot: SLOT, timeLock: [0, 3600] }, { via: A.program }],
  squadsClosed: [{ type: 'squads_closed', subject: A.multisig, slot: SLOT }],
  upgradeToV3Authority: [{ type: 'upgrade_authority_changed', subject: A.program, slot: SLOT, before: { address: A.key1, kind: 'single_key', slot: 370000000 }, after: { address: A.v3Authority, kind: 'pda', controller: { type: 'squads_v3_authority', authority_index: 1, multisig: A.v3Multisig, ...V3_SUMMARY } } }],
  upgradeToV3Multisig: [{ type: 'upgrade_authority_changed', subject: A.program, slot: SLOT, before: { address: A.key1, kind: 'single_key', slot: 370000000 }, after: { address: A.v3Multisig, kind: 'pda', controller: { type: 'squads_v3_authority', authority_index: 0, multisig: A.v3Multisig, ...V3_SUMMARY } } }],
  upgradeToUnfollowedV3: [{ type: 'upgrade_authority_changed', subject: A.program, slot: SLOT, before: { address: A.key1, kind: 'single_key', slot: 370000000 }, after: { address: A.v3Authority, kind: 'pda', controller: { type: 'squads_v3_authority', authority_index: 1, multisig: A.v3Multisig, followed: false } } }],
  mintToCoralSigner: [{ type: 'mint_authority_changed', subject: A.mint, slot: SLOT, before: { address: A.key1, kind: 'single_key', slot: 6 }, after: { address: A.coralSigner, kind: 'pda', controller: { type: 'coral_signer', multisig: A.coralMultisig, ...CORAL_SUMMARY } } }],
  upgradeToUnfollowedCoral: [{ type: 'upgrade_authority_changed', subject: A.program, slot: SLOT, before: { address: A.key1, kind: 'single_key', slot: 370000000 }, after: { address: A.coralSigner, kind: 'pda', controller: { type: 'coral_signer', multisig: A.coralMultisig, followed: false } } }],
  squadsV3Changed: [
    {
      type: 'squads_v3_changed',
      subject: A.v3Multisig,
      slot: SLOT,
      threshold: [4, 3],
      members: [6, 6],
      added: [{ key: A.member1, kind: 'single_key' }, { key: A.memberPda }],
      removed: [{ key: A.member2 }, { key: A.key2 }],
      authorityIndex: [1, 2],
      externalExecute: [false, true],
      changeIndex: [5, 31],
    },
  ],
  squadsV3Grown: [{ type: 'squads_v3_changed', subject: A.v3Multisig, slot: SLOT, threshold: [4, 5], members: [6, 7], added: [{ key: A.member1, kind: 'single_key' }], changeIndex: [31, 32] }],
  squadsV3MembersOnly: [{ type: 'squads_v3_changed', subject: A.v3Multisig, slot: SLOT, threshold: [4, 4], members: [6, 5], removed: [{ key: A.member2 }], changeIndex: [32, 33] }, { via: A.program }],
  squadsV3Closed: [{ type: 'squads_v3_closed', subject: A.v3Multisig, slot: SLOT }],
  coralChanged: [
    { type: 'coral_changed', subject: A.coralMultisig, slot: SLOT, threshold: [6, 5], members: [13, 13], added: [{ key: A.member1, kind: 'single_key' }], removed: [{ key: A.member2 }], ownerSetSeqno: [1, 2] },
  ],
  coralMembersNamed: [
    {
      type: 'coral_changed',
      subject: A.coralMultisig,
      slot: SLOT,
      threshold: [6, 6],
      members: [13, 16],
      added: [
        { key: A.v3Authority, kind: 'pda', controller: { type: 'squads_v3_authority', authority_index: 1, multisig: A.v3Multisig, ...V3_SUMMARY } },
        { key: A.coralSigner, kind: 'pda', controller: { type: 'coral_signer', multisig: A.multisig, ...CORAL_SUMMARY } },
        { key: A.memberPda, kind: 'pda', controller: { type: 'not_identified', owner: null } },
      ],
      ownerSetSeqno: [1, 2],
    },
  ],
  coralFromOne: [{ type: 'coral_changed', subject: A.coralMultisig, slot: SLOT, threshold: [1, 2], members: [3, 3], ownerSetSeqno: [7, 8] }, { via: A.mint, viaKind: 'mint' }],
  coralClosed: [{ type: 'coral_closed', subject: A.coralMultisig, slot: SLOT }],
  stakePoolManager: [{ type: 'stake_pool_changed', subject: A.pool, slot: SLOT, manager: { before: { address: A.key1, kind: 'single_key', slot: 370000000 }, after: { address: A.vault, kind: 'pda', controller: vaultController } } }],
  stakePoolAll: [
    {
      type: 'stake_pool_changed',
      subject: A.pool,
      slot: SLOT,
      manager: { before: { address: A.vault, kind: 'pda', slot: 370000000 }, after: { address: A.vault2, kind: 'pda', controller: { type: 'squads_v4_vault', vault_index: 1, multisig: A.multisig, followed: false } } },
      staker: { before: { address: A.key1, kind: 'single_key', slot: 370000000 }, after: { address: A.key2, kind: 'single_key' } },
      stakeDepositAuthority: { before: { address: A.key1, kind: 'single_key', slot: 370000000 }, after: { address: A.poolDeposit, kind: 'pda', controller: { type: 'not_identified' } } },
    },
  ],
  stakePoolClosed: [{ type: 'stake_pool_closed', subject: A.pool, slot: SLOT }],
  squadsViaStakePool: [{ type: 'squads_changed', subject: A.multisig, slot: SLOT, threshold: [3, 4], members: [6, 6] }, { via: A.pool, viaKind: 'stake_pool' }],
  redeployedListed: [{ type: 'program_redeployed', subject: A.program, slot: SLOT, loader: 'upgradeable', deploySlot: [370000000, 379999999], authority: { address: A.key1, kind: 'single_key' } }, { lists: 1 }],
  stakePoolListed: [{ type: 'stake_pool_closed', subject: A.pool, slot: SLOT }, { lists: 2 }],
  squadsViaListedProgram: [{ type: 'squads_changed', subject: A.multisig, slot: SLOT, threshold: [3, 4], members: [6, 6] }, { via: A.program, lists: 1 }],
  squadsViaListedStakePool: [{ type: 'squads_changed', subject: A.multisig, slot: SLOT, threshold: [4, 3], members: [6, 6] }, { via: A.pool, viaKind: 'stake_pool', lists: 3 }],
  walletCreated: [{ type: 'wallet_created', subject: A.wallet, slot: SLOT, owner: A.owner1, space: 0, executable: false }],
  walletClosed: [{ type: 'wallet_closed', subject: A.wallet, slot: SLOT }],
  walletOwner: [{ type: 'wallet_owner_changed', subject: A.wallet, slot: SLOT, owner: [A.owner1, A.owner2] }],
  walletChanged: [{ type: 'wallet_changed', subject: A.wallet, slot: SLOT, space: [0, 165], executable: [false, true] }],
  canaryTrippedClaim: [{ type: 'canary_tripped', subject: 'canary', cluster: 'devnet', slot: 420000500, confirmed: true, trippedSlot: 420000000, claimer: A.claimer, balance: '0', baseline: '1000000000' }],
  canaryTrippedDrop: [{ type: 'canary_tripped', subject: 'canary', cluster: 'devnet', slot: 420000500, confirmed: true, trippedSlot: 420000000, claimer: null, balance: 5000, baseline: 1000000000 }],
  canarySigned: [{ type: 'canary_signed', subject: 'canary', cluster: 'devnet', slot: 420000500, confirmed: true, signature: A.signature, signatureSlot: 420000400 }],
  canaryDrainedSubscriber: [{ type: 'canary_drained', subject: 'canary', cluster: 'devnet', slot: 420000500, confirmed: true, balance: 999995000, baseline: 1000000000 }],
  canaryDrainedAdmin: [{ type: 'canary_drained', subject: 'canary', cluster: 'devnet', slot: 420000500, confirmed: true, balance: 999995000, baseline: 1000000000 }, { admin: true }],
  canaryDrainedSingle: [{ type: 'canary_drained', subject: 'canary', cluster: 'devnet', slot: 420000500, confirmed: false, single: true, balance: 999995000, baseline: 1000000000 }, { admin: true }],
  canaryAliveSingle: [{ type: 'canary_alive', subject: 'canary', cluster: 'devnet', slot: 420000500, confirmed: false, single: true }, { admin: true }],
  canaryGap: [{ type: 'canary_history_gap', subject: 'canary', cluster: 'devnet', slot: 420000500 }],
  canaryAlive: [{ type: 'canary_alive', subject: 'canary', cluster: 'devnet', slot: 420000500, confirmed: true }],
  canaryMissing: [{ type: 'canary_missing', subject: 'canary', cluster: 'devnet', slot: 420000500, strikes: 2 }, { admin: true }],
  canaryUnconfirmed: [{ type: 'canary_unconfirmed', subject: 'canary', cluster: 'devnet', slot: 420000500, primary: 'tripped', confirm: 'alive' }, { admin: true }],
  canaryProgramRedeployed: [{ type: 'canary_program_redeployed', subject: 'canary', cluster: 'devnet', slot: 420000500, deploySlot: [410000000, 420000100] }],
  canaryProgramAuthority: [{ type: 'canary_program_authority_changed', subject: 'canary', cluster: 'devnet', slot: 420000500, authority: [A.key1, null] }],
};

const CANARY_STATE = { status: 'alive', slot: 420000500, tripped: false, balance: '1250000000', baseline: '1000000000', pd_slot: 410000000 };

const ASKED_AT = Date.UTC(2026, 10, 20, 12);

/** Every text of messages.REQUEST_TEXT and the admin's notice. */
function requestSamples() {
  const t = m.REQUEST_TEXT;
  const request = (asked_no, type, asked_for) => ({ asked_no, asked_at: ASKED_AT, type, asked_for });
  return {
    'request.sent': t.sent('Team <A> & Co'),
    'request.sentBare': t.sent(null),
    'request.noted': t.noted('Team A'),
    'request.waiting': t.waiting({ since: ASKED_AT, text: 'Team A' }),
    'request.waitingBare': t.waiting({ since: ASKED_AT, text: null }),
    'request.hasAccess': t.hasAccess(),
    'request.full': t.full(),
    'request.approved': t.approved(),
    'request.approvedProtocol': t.approved({ slug: 'proto-a', name: 'Proto A & Co', addresses: [1, 2, 3] }),
    'request.declined': t.declined(),
    'request.unknown': t.unknown(12),
    'request.unknownBare': t.unknown(null),
    'request.answered': t.answered(12, true),
    'request.answeredNo': t.answered(12, false),
    'request.list': t.list({ requests: [request(3, 'private', 'Team <A> & Co'), request(4, 'supergroup', null)], total: 5 }),
    'request.listEmpty': t.list({ requests: [], total: 0 }),
    'notice.access_request': m.adminNotice({ code: 'access_request', no: 12, type: 'private', text: 'Team <A> & Co' }),
    'notice.access_requestBare': m.adminNotice({ code: 'access_request', no: 13, type: 'supergroup', text: null }),
  };
}

/** The weekly summary of a quiet week, of one with changes, and of one with more addresses than it names. */
function weeklySamples() {
  const week = { from: Date.UTC(2026, 10, 16), to: Date.UTC(2026, 10, 23) - 1 };
  return {
    'weekly.quiet': m.weeklySummary({ ...week, addresses: 1, changes: [] }),
    'weekly.changes': m.weeklySummary({
      ...week,
      addresses: 14,
      changes: [{ subject: A.program, type: 'program_redeployed', n: 2 }, { subject: A.multisig, type: 'squads_changed', n: 1 }, { subject: A.program, type: 'upgrade_authority_changed', n: 1 }],
    }),
    'weekly.many': m.weeklySummary({ ...week, addresses: 60, changes: Array.from({ length: 23 }, (_, i) => ({ subject: addr(`weekly-${i}`), type: 'program_redeployed', n: 1 })) }),
  };
}

/** Every text of messages.FOLLOW_TEXT, in the singular and the plural where it has both. */
function followSamples() {
  const t = m.FOLLOW_TEXT;
  const a = { slug: 'proto-a', name: 'Proto A & Co' };
  const b = { slug: 'proto-b', name: 'Proto B' };
  const c = { slug: 'proto-c', name: 'Proto C' };
  const k = { slug: 'key-tracker', name: 'Key tracker' };
  const read = (programs, pools, left = []) => ({
    subjects: Array.from({ length: programs + pools }, (_, i) => addr(`listed-${i}`)),
    rows: Array.from({ length: pools }, () => ({ kind: 'stake_pool' })),
    edges: Array.from({ length: programs + 3 * pools }),
    left,
    slot: SLOT,
  });
  const left = ['fixed', 'no_pool'].flatMap((why) => [1, 2, 3].map((i) => ({ address: addr(`left-${why}-${i}`), why })));
  return {
    'follow.guide': t.guide({ date: '7 November 2026', protocols: [{ ...a, addresses: 12, followed: true }, { ...b, addresses: 1, followed: false }] }, { total: 12, limit: 100 }),
    'follow.guideTracker': t.guide({ date: '7 November 2026', protocols: [{ ...a, addresses: 12, followed: false }], tracker: { ...k, addresses: 57, followed: true } }, { total: 57, limit: 100 }),
    'follow.tracker': t.followingTracker({ ...k, date: '28 December 2026' }, { read: { subjects: Array.from({ length: 57 }) }, stored: { dropped: 0, total: 57 }, shared: 0, limit: 100 }),
    'follow.trackerAgain': t.followingTracker({ ...k, date: '28 December 2026' }, { read: { subjects: Array.from({ length: 57 }) }, stored: { dropped: 1, total: 60 }, shared: 2, limit: 100 }),
    'follow.one': t.following(a, { read: read(1, 0), stored: { multisigs: 1, programs: 1, roles: 0, dropped: 0, total: 1 }, shared: 0, limit: 100 }),
    'follow.oneKey': t.following(a, { read: read(1, 0), stored: { multisigs: 0, programs: 0, roles: 0, dropped: 1, total: 1 }, shared: 1, limit: 100 }),
    'follow.several': t.following(b, { read: read(9, 2, [left[0], left[3]]), stored: { multisigs: 4, programs: 7, roles: 5, dropped: 0, total: 20 }, shared: 1, limit: 100 }),
    'follow.pools': t.following(b, { read: read(0, 2, [left[1], left[2], left[4], left[5]]), stored: { multisigs: 0, programs: 0, roles: 0, dropped: 2, total: 20 }, shared: 2, limit: 100 }),
    'follow.noRoom': t.noRoom(a, { missing: 12, total: 95, limit: 100 }),
    'follow.noRoomOverLimit': t.noRoom(a, { missing: 1, total: 100, limit: 60 }),
    'follow.readFailed': t.readFailed(a),
    'follow.nothing': t.nothing(a),
    'follow.unknown': t.unknown(),
    'follow.stopped': t.stopped(a, { removed: 9, stayed: 0, total: 3 }, 100),
    'follow.stoppedOneStays': t.stopped(a, { removed: 1, stayed: 1, total: 3 }, 100),
    'follow.stoppedSeveralStay': t.stopped(a, { removed: 0, stayed: 2, total: 3 }, 100),
    'follow.notFollowing': t.notFollowing(a),
    'follow.usageUnfollow': t.usageUnfollow(),
    'follow.watchedToo': t.watchedToo(A.program, [a]),
    'follow.watchedTooSeveral': t.watchedToo(A.program, [a, b, c]),
    'follow.stillFollowed': t.stillFollowed(A.program, [a], false),
    'follow.stillFollowedSeveral': t.stillFollowed(A.program, [a, b], false),
    'follow.ownWatchRemoved': t.stillFollowed(A.program, [a], true),
  };
}

/** Every rendered message by name, in a stable order. */
export function renderAll() {
  const out = {};
  for (const [name, [event, recipient]] of Object.entries(EVENTS)) out[`event.${name}`] = m.renderEvent(event, recipient);
  out['canary.daily'] = m.canaryDailyLine({ date: '2026-11-20', cluster: 'devnet', tripped: false, confirmed: true, balance: 1000000000, baseline: 1000000000, lastSignature: null, signatureLevel: 'verified', deploySlot: 410000000 });
  out['canary.dailyTripped'] = m.canaryDailyLine({ date: '2026-11-21', tripped: true, trippedSlot: 420000000, confirmed: true, balance: 0, baseline: 1000000000, lastSignature: { signature: A.signature, slot: 420000400 }, signatureLevel: 'verified', deploySlot: 410000000 });
  out['canary.dailyGap'] = m.canaryDailyLine({ date: '2026-11-22', tripped: false, confirmed: false, balance: 1, baseline: 1, lastSignature: null, signatureLevel: 'not_identified', deploySlot: 410000000 });
  out['canary.draftTrippedDrop'] = m.canaryDraft(EVENTS.canaryTrippedDrop[0]);
  out['canary.draftTrippedClaim'] = m.canaryDraft(EVENTS.canaryTrippedClaim[0]);
  out['canary.draftSigned'] = m.canaryDraft(EVENTS.canarySigned[0]);
  out['canary.draftTrippedSingle'] = m.canaryDraft({ ...EVENTS.canaryTrippedClaim[0], confirmed: false, single: true });
  out['canary.statusUnread'] = m.canaryStatusReply(null);
  out['canary.statusAliveSurplus'] = m.canaryStatusReply(CANARY_STATE);
  out['canary.statusWatching'] = m.canaryStatusReply({ ...CANARY_STATE, balance: '1000000000' }, { watching: true });
  out['canary.statusTripped'] = m.canaryStatusReply({ ...CANARY_STATE, status: 'tripped', trippedSlot: 420000000, claimer: null, balance: '0' });
  out['canary.statusSigned'] = m.canaryStatusReply({ ...CANARY_STATE, status: 'signed', signed_sig: A.signature, signed_slot: 420000400 });
  out['canary.statusDrained'] = m.canaryStatusReply({ ...CANARY_STATE, status: 'drained', balance: '5000' });
  out['canary.statusGap'] = m.canaryStatusReply({ ...CANARY_STATE, status: 'history_gap' });
  out['canary.statusMissing'] = m.canaryStatusReply({ ...CANARY_STATE, status: 'missing' });

  out['baseline.programVault'] = m.baselineReply({ address: A.program, kind: 'program' }, { loader: 'upgradeable', deploySlot: 379999999, authority: { address: A.vault, kind: 'pda', controller: vaultController }, slot: SLOT });
  out['baseline.programUnknownPda'] = m.baselineReply({ address: A.program, kind: 'program' }, { deploySlot: 379999999, authority: { address: A.unknownPda, kind: 'pda', controller: { type: 'not_identified' } }, slot: SLOT });
  out['baseline.programKey'] = m.baselineReply({ address: A.program, kind: 'program' }, { deploySlot: 1, authority: { address: A.key1 }, slot: SLOT });
  out['baseline.programImmutable'] = m.baselineReply({ address: A.program, kind: 'program' }, { deploySlot: 1, authority: null, slot: SLOT });
  out['baseline.programV4'] = m.baselineReply({ address: A.program, kind: 'program_v4' }, { deploySlot: 5, status: 'deployed', authority: { address: A.key1, kind: 'single_key' }, slot: SLOT });
  out['baseline.mint2022'] = m.baselineReply({ address: A.mint, kind: 'mint' }, { tokenProgram: 'token_2022', mintAuthority: { address: A.splMultisig, kind: splSummary }, freezeAuthority: null, slot: SLOT });
  out['baseline.mintToken'] = m.baselineReply({ address: A.mint, kind: 'mint' }, { tokenProgram: 'token', mintAuthority: null, freezeAuthority: { address: A.key2, kind: 'single_key' }, slot: SLOT });
  out['baseline.squads'] = m.baselineReply(
    { address: A.multisig, kind: 'squads_v4' },
    { summary: { ...SQUADS_SUMMARY, config_authority: { address: A.config, kind: 'single_key' }, rentCollector: null }, vaults: [A.vault, addr('vault-1', 'pda'), addr('vault-2', 'pda'), addr('vault-3', 'pda')], linked: [{ program: A.program, vault_index: 0 }], slot: SLOT },
  );
  out['baseline.squadsV3'] = m.baselineReply(
    { address: A.v3Multisig, kind: 'squads_v3' },
    {
      summary: { ...V3_SUMMARY, changeIndex: 5, externalExecute: false },
      authorities: [A.v3Multisig, A.v3Authority, addr('v3-authority-2', 'pda'), addr('v3-authority-3', 'pda'), addr('v3-authority-4', 'pda')],
      linked: [{ program: A.program, authority_index: 1 }, { program: addr('program-under-v3-multisig'), authority_index: 0 }],
      slot: SLOT,
    },
  );
  out['baseline.squadsV3ManyAuthorities'] = m.baselineReply(
    { address: A.v3Multisig, kind: 'squads_v3' },
    { summary: { ...V3_SUMMARY, authority_index_max: 7, changeIndex: 40, externalExecute: true }, authorities: [A.v3Multisig, A.v3Authority, addr('v3-authority-2', 'pda'), addr('v3-authority-3', 'pda'), addr('v3-authority-4', 'pda')], linked: [], slot: SLOT },
  );
  out['baseline.coral'] = m.baselineReply({ address: A.coralMultisig, kind: 'coral_multisig' }, { summary: { ...CORAL_SUMMARY, ownerSetSeqno: 1, nonce: 253 }, signer: A.coralSigner, linked: [{ program: A.program }], slot: SLOT });
  out['baseline.coralNoSigner'] = m.baselineReply({ address: A.coralMultisig, kind: 'coral_multisig' }, { summary: { ...CORAL_SUMMARY, ownerSetSeqno: 0, nonce: 7 }, signer: null, linked: [], slot: SLOT });
  out['baseline.programV3Authority'] = m.baselineReply({ address: A.program, kind: 'program' }, { loader: 'upgradeable', deploySlot: 379999999, authority: { address: A.v3Authority, kind: 'pda', controller: { type: 'squads_v3_authority', authority_index: 1, multisig: A.v3Multisig, ...V3_SUMMARY } }, slot: SLOT });
  out['baseline.programCoralSigner'] = m.baselineReply({ address: A.program, kind: 'program' }, { loader: 'upgradeable', deploySlot: 379999999, authority: { address: A.coralSigner, kind: 'pda', controller: { type: 'coral_signer', multisig: A.coralMultisig, followed: false } }, slot: SLOT });
  const pool = (facts) => m.baselineReply({ address: A.pool, kind: 'stake_pool' }, { program: A.poolProgram, poolMint: A.poolMint, slot: SLOT, ...facts });
  out['baseline.stakePoolDefault'] = pool({ manager: { address: A.key1, kind: 'single_key' }, staker: { address: A.key2, kind: 'single_key' }, stakeDepositAuthority: { address: A.poolDeposit, kind: 'pda', controller: { type: 'stake_pool_default', pool: A.pool } } });
  out['baseline.stakePoolVault'] = pool({ manager: { address: A.vault, kind: 'pda', controller: vaultController }, staker: { address: A.unknownPda, kind: 'pda', controller: { type: 'not_identified' } }, stakeDepositAuthority: { address: A.key1, kind: 'single_key' } });
  out['baseline.walletExists'] = m.baselineReply({ address: A.wallet, kind: 'wallet' }, { exists: true, owner: A.owner1, space: 0, executable: false, slot: SLOT });
  out['baseline.walletAbsent'] = m.baselineReply({ address: A.wallet, kind: 'wallet' }, { exists: false, slot: SLOT });

  for (const code of ['nonce', 'builtin', 'finalized_v4', 'program_data', 'buffer', 'not_followed', 'nothing']) out[`refusal.${code}`] = m.refusalReply({ code, owner: A.owner1 }, A.program);
  out['refusal.immutable'] = m.refusalReply({ code: 'immutable_program', loader: 'BPF loader 2' }, A.program);
  out['refusal.tokenAccount'] = m.refusalReply({ code: 'token_account', mint: A.mint }, A.wallet);
  out['refusal.splMultisig'] = m.refusalReply({ code: 'spl_multisig', summary: splSummary }, A.splMultisig);
  const list = { date: '7 November 2026', protocols: 25, programs: { [A.program]: 6, [A.poolProgram]: 1 } };
  out['protocolUse.several'] = m.protocolUseLine(A.program, list);
  out['protocolUse.one'] = m.protocolUseLine(A.poolProgram, list);
  out['refusal.stakePoolAccount'] = m.refusalReply({ code: 'stake_pool_account', owner: A.poolProgram }, addr('validator-list'));
  out['refusal.text'] = m.refusalReply('Not <followed> & co', A.program);
  out['refusal.closedProgram'] = m.refusalReply({ code: 'closed_program', programData: A.programData }, A.program);

  out['admin.notReadUndecodable'] = m.adminNotice({ code: 'not_read', subject: A.multisig, kind: 'squads_v4', reason: 'undecodable' });
  out['admin.notReadAppeared'] = m.adminNotice({ code: 'not_read', subject: A.program, kind: 'program', reason: 'authority_appeared' });
  out['admin.notReadCoral'] = m.adminNotice({ code: 'not_read', subject: A.coralMultisig, kind: 'coral_multisig', reason: 'undecodable' });
  out['admin.notReadStakePool'] = m.adminNotice({ code: 'not_read', subject: A.pool, kind: 'stake_pool', reason: 'undecodable' });
  const signer = { code: 'new_signer', subject: A.multisig, key: A.memberPda, slot: SLOT, more: 0 };
  out['admin.newSignerSeveral'] = m.adminNotice({ ...signer, more: 2, controller: { type: 'not_identified', owner: null } });
  out['admin.newSigner'] = m.adminNotice({ ...signer, controller: { type: 'not_identified', owner: A.program } });
  out['admin.newSignerNoAccount'] = m.adminNotice({ ...signer, controller: { type: 'not_identified', owner: null } });
  out['admin.newSignerPq'] = m.adminNotice({ ...signer, controller: { type: 'pq_account', program: A.program } });
  out['admin.rpcCap'] = m.adminNotice({ code: 'rpc_cap', used: 15000, cap: 15000 });
  out['admin.rpcBackoff'] = m.adminNotice({ code: 'rpc_backoff', until: Date.UTC(2026, 10, 20, 13, 0) });
  out['admin.rpcRefused'] = m.adminNotice({ code: 'rpc_refused', status: 401, until: Date.UTC(2026, 10, 20, 13, 0) });
  out['admin.canaryReadFailed'] = m.adminNotice({ code: 'canary_read_failed', cluster: 'devnet', failures: 5, status: 403 });
  out['admin.canaryDailyHeld'] = m.adminNotice({ code: 'canary_daily_held', cluster: 'devnet', status: 'drained', date: '2026-11-23' });
  out['admin.canaryDailyUnconfirmed'] = m.adminNotice({ code: 'canary_daily_held', cluster: 'devnet', status: 'unconfirmed', date: '2026-11-24' });
  out['admin.canaryDailyNoSecond'] = m.adminNotice({ code: 'canary_daily_held', cluster: 'devnet', status: 'no_second_provider', date: '2026-11-25' });
  out['admin.webhookDriftUrl'] = m.adminNotice({ code: 'webhook_drift', url: true, updates: false });
  out['admin.webhookDriftBoth'] = m.adminNotice({ code: 'webhook_drift', url: true, updates: true });
  out['admin.webhookError'] = m.adminNotice({ code: 'webhook_error', at: Date.UTC(2026, 10, 20, 11, 58), message: 'Wrong response from the webhook: 503 Service Unavailable', pending: 4 });

  const facts = {
    [A.program]: { deploySlot: 379999999, authority: A.key1 },
    [A.mint]: { mintAuthority: null, freezeAuthority: A.key2 },
    [A.multisig]: { threshold: 5, timeLockSeconds: 86400, members: Array.from({ length: 10 }, () => ({})), configAuthority: null },
    [A.wallet]: { exists: true, owner: A.owner1, space: 0, executable: false },
    [A.v3Multisig]: { threshold: 4, keys: Array.from({ length: 6 }, () => ''), msChangeIndex: 5 },
    [A.coralMultisig]: { threshold: 6, owners: Array.from({ length: 13 }, () => ''), ownerSetSeqno: 1 },
    [A.pool]: { manager: A.vault, staker: A.key1, stakeDepositAuthority: A.poolDeposit },
  };
  const factsOf = (row) => facts[row.subject] ?? null;
  const capacity = { total: 8, limit: 100 };
  out['list.empty'] = m.listReply({ watches: [], followed: [], total: 0, limit: 100 });
  out['list.mixed'] = m.listReply(
    {
      watches: [
        { subject: A.program, kind: 'program', fp: 'x', slot: 379999999 },
        { subject: A.mint, kind: 'mint', fp: 'x', slot: null },
        { subject: A.wallet, kind: 'wallet', fp: 'x', slot: 5 },
        { subject: addr('unread'), kind: 'program_v4', fp: null, slot: null },
        { subject: addr('undecodable'), kind: 'mint', fp: 'garbage', slot: 9 },
        { subject: addr('missing-account'), kind: 'wallet', fp: '-', slot: 11 },
        { subject: A.v3Multisig, kind: 'squads_v3', fp: 'x', slot: 12 },
        { subject: A.pool, kind: 'stake_pool', fp: 'x', slot: 13 },
        { subject: 'canary', kind: null, fp: null, slot: null },
      ],
      followed: [
        { subject: A.multisig, via: A.program, kind: 'squads_v4', fp: 'x', slot: 7 },
        { subject: A.coralMultisig, via: A.program, kind: 'coral_multisig', fp: 'x', slot: 8 },
      ],
      ...capacity,
    },
    factsOf,
  );
  const protocols = [
    { slug: 'proto-a', name: 'Proto A', addresses: 3, differ: 0 },
    { slug: 'proto-b', name: 'Proto B', addresses: 1, differ: 1 },
    { slug: 'proto-c', name: 'Proto C', addresses: 5, differ: 2 },
    { slug: 'proto-old', name: 'proto-old', addresses: 4, differ: null },
  ];
  out['list.protocols'] = m.listReply({ watches: [], followed: [], protocols, ...capacity });
  out['list.protocolsAndWatches'] = m.listReply({ watches: [{ subject: A.mint, kind: 'mint', fp: 'x', slot: null }, { subject: 'canary', kind: null, fp: null, slot: null }], followed: [], protocols: protocols.slice(0, 1), ...capacity }, factsOf);
  out['list.ofProtocol'] = m.listReply(
    {
      protocol: protocols[0],
      watches: [{ subject: A.program, kind: 'program', fp: 'x', slot: 379999999 }, { subject: A.pool, kind: 'stake_pool', fp: 'x', slot: 13 }],
      followed: [{ subject: A.multisig, via: A.program, kind: 'squads_v4', fp: 'x', slot: 7 }],
    },
    factsOf,
  );

  out.help = m.helpReply(DEFAULT_LIMITS);
  for (const [name, fn] of Object.entries(m.REPLIES)) out[`reply.${name}`] = fn(name === 'id' ? -1001234567890 : name === 'welcome' ? false : name === 'closedBeta' ? 'proto-a' : name.startsWith('limit') ? 20 : A.program, 100);
  out['reply.welcomeOpen'] = m.REPLIES.welcome(true);
  out['reply.closedBetaPlain'] = m.REPLIES.closedBeta();
  out['reply.weeklyOff'] = m.REPLIES.weekly(false);
  Object.assign(out, requestSamples(), weeklySamples());
  out['reply.removedCanary'] = m.REPLIES.removed('canary');
  Object.assign(out, followSamples());
  out.stats = m.statsReply(
    {
      use: { waiting: 2, following: 5, kept: 3, quiet: 1, thisWeek: { asked: 2, alerts: 14 }, lastWeek: { asked: 4, approved: 3, declined: 1, alerts: 9 } },
      subjects: { program: 12, mint: 30, squads_v4: 2, squads_v3: 1, coral_multisig: 1, stake_pool: 3, wallet: 4 },
      chats: 9,
      betaChats: 6,
      watches: 51,
      canaryWatches: 3,
      follows: 7,
      outbox: 2,
      outboxOldest: Date.UTC(2026, 10, 20, 11, 59),
      controllers: { verified: 8 },
      meta: { count_head: '46', count_full: '2', count_wallets: '4', rpc_mode: 'helius', rpc_credits: '2210', onboard_count: '4', open: '0', paused: '0', stride: '1', calls_per_tick: '1' },
    },
    { inviteLink: 'https://t.me/qanary_watch_test_bot?start=beta_0123456789abcdef', limits: DEFAULT_LIMITS },
  );
  out.statsBare = m.statsReply({ subjects: {}, chats: 0, betaChats: 0, watches: 0, canaryWatches: 0, follows: 0, outbox: 0, outboxOldest: null, controllers: {}, meta: {} });
  out.botCommands = m.BOT_COMMANDS.map((c) => `/${c.command}: ${c.description}`).join('\n');
  out.botDescription = m.BOT_DESCRIPTION;
  out.botShortDescription = m.BOT_SHORT_DESCRIPTION;
  return out;
}
