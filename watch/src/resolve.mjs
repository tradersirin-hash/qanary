// /watch <address>: what is at the address, and what Watch follows there. At most 3 RPC calls, at most 4 PDA
// derivations (the vaults 0 to 3 of a Squads v4 multisig, the authorities 1 to 4 of a Squads v3 multisig, the signer
// of a Coral multisig, or the default stake deposit authority of a stake pool) and at most 40 curve checks, as in a
// tick (a key past them reads "not checked"); everything else decodes bytes already read.
//
// Dispatch on the first read ({0, 170} bytes, finalized):
// - no account, or a System account without data → wallet; a System account of 80 bytes → a nonce account;
// - upgradeable loader: a program → its ProgramData (read 2) → 'program'; ProgramData or a buffer → "send the
//   program id"; a program whose ProgramData is gone, or holds no ProgramData any more → closed;
// - loader v4 → 'program_v4', unless finalized; BPF loader 1 or 2 → no key can change it; native loader → builtin;
// - token programs: a mint → its authorities (read 2: an SPL Token multisig sits at an address on the curve, so
//   each authority is read whatever its key kind); a token account or an SPL Token multisig → a hint;
// - Squads v4: the multisig in full (read 2), its vaults 0 to 3 derived into `controllers`, and the programs whose
//   upgrade authority is one of them linked;
// - Squads v3: the same, with its authorities: the multisig's own address as authority 0 (squads-mpl signs as the
//   multisig for index 0) and authorities 1 to 4 derived; Coral: the same, with its signer, derived from the nonce
//   the account stores;
// - the stake pool programs of detectors.POOL_PROGRAMS: a stake pool in full (read 2) → its manager, staker and stake
//   deposit authority; another account of them, such as a validator list → a hint;
// - anything else (SPL Governance accounts included) → not followed in v0.1.
//
// /follow <protocol>: the programs and stake pools on a protocol's list, all in 1 RPC call (2 when the reply lacks one of
// them), with no derivation and no curve check (readProtocol): the list holds the derived addresses.

import { BPF_LOADER_1, BPF_LOADER_2, CORAL_MULTISIG, IMMUTABLE_LOADERS, LOADER_UPGRADEABLE, LOADER_V4, NATIVE_LOADER, PLUMBING, SQUADS_V3, SQUADS_V4, SYSTEM_PROGRAM, TOKEN_2022_PROGRAM, TOKEN_PROGRAM } from '../../app/src/lib/authority/constants.mjs';
import { coralSignerFromNonce, decodeCoral } from '../../app/src/lib/authority/coral.mjs';
import { KIND_NOT_CHECKED } from '../../app/src/lib/authority/evidence.mjs';
import { addrAt, isAddress, SMALL_ORDER } from '../../app/src/lib/authority/keys.mjs';
import { decodeLoaderV4, decodeProgramAccount, decodeProgramData, upgradeableKind } from '../../app/src/lib/authority/program.mjs';
import { decodeSquadsV3, decodeSquadsV4, v3AuthorityPda, v4VaultPda } from '../../app/src/lib/authority/squads.mjs';
import { decodeStakePool, depositAuthorityPda, STAKE_POOL_KEEP } from '../../app/src/lib/authority/stakePool.mjs';
import { decodeMintBase, decodeSplMultisig, tokenAccountType } from '../../app/src/lib/authority/token.mjs';
import { createBudget, DATA_SLICES } from './budget.mjs';
import { coralSummary, fingerprint, holdsNoProgramData, kindMemo, multisigController, MULTISIG_CONTROLLERS, MULTISIG_SLICE, POOL_PROGRAMS, POOL_ROLES, splSummary, squadsSummary, squadsV3Summary } from './detectors.mjs';
import { createChain, RPC_META_KEYS } from './rpc.mjs';
import { getMeta, programsWithAuthority, recordCredits, vaultControllers } from './store.mjs';

/** The first read: enough for every header Watch dispatches on, including byte 165 of an extended Token-2022 account. */
export const DISPATCH_SLICE = Object.freeze({ offset: 0, length: 170 });
/** The read of a protocol's accounts: all that fingerprint() keeps of a stake pool, which is more than it keeps of a
 *  ProgramData or loader-v4 account, so the next tick sees no change. */
export const PROTOCOL_SLICE = Object.freeze({ offset: 0, length: STAKE_POOL_KEEP[0][1] });
/** Vaults 0..3 of a Squads v4 multisig are derived on /watch. */
export const VAULTS = 4;
/** Authorities 1..4 of a Squads v3 multisig are derived on /watch: the same 4 derivations as the v4 vaults (about
 *  1.2 ms of CPU). squads-mpl makes authority 1 the default vault, and index 0 signs as the multisig account itself,
 *  so authority 0 needs no derivation. An upgrade authority that is authority 5 or above reads "not identified". */
export const V3_AUTHORITIES = 4;
const NONCE_SIZE = 80;

const LOADER_NAMES = Object.freeze({ [BPF_LOADER_2]: 'BPF loader 2', [BPF_LOADER_1]: 'BPF loader 1' });

/** A read that came back but did not decode with the layout its owner implies, or a second read that found no account
 *  where the first one had found it (an RPC node can lag behind the one before); /watch answers "try again". */
export class UnreadableError extends Error {
  constructor(what, why = 'did not decode') {
    super(`${what} ${why}`);
    this.name = 'UnreadableError';
  }
}

const refuse = (code, extra = {}) => ({ refusal: { code, ...extra } });

/** Reads `address`, which the first read found, again with a longer slice: the reply, with the account in accounts[0]. */
async function secondRead(address, what, dataSlice, chain, keep) {
  const read = await chain.mainnet.getMultiple([address], { dataSlice, keep });
  if (!read.accounts[0]) throw new UnreadableError(what, 'was not found by the second read');
  return read;
}

/**
 * An authority as messages.mjs shows it ({ address, kind, controller? }), with the controller lookup for a
 * program-derived address: a verified Squads v4 vault, Squads v3 authority or Coral signer (detectors.
 * multisigController; followed: false when no chat watches the multisig), or "not identified". `account` is the
 * authority's own account when it was read (mint and freeze authorities), and `tokenProgram` the mint's owner: an SPL
 * Token multisig counts only under the mint's own program. `kinds` is the invocation's kindMemo; the multisig's
 * summary is shown only when all of its keys fit the budget.
 */
async function describe(address, db, { account, tokenProgram, kinds }) {
  if (!address) return null;
  const multisig = account && account.owner === tokenProgram && tokenAccountType(account) === 'multisig' ? decodeSplMultisig(account.bytes) : null;
  if (multisig?.initialized) return { address, kind: splSummary(multisig, kinds.of) };
  const kind = kinds.of(address);
  if (kind !== 'pda' && kind !== KIND_NOT_CHECKED) return { address, kind };
  const vault = (await vaultControllers(db, [address])).get(address);
  if (!vault) return kind === 'pda' ? { address, kind, controller: { type: 'not_identified' } } : { address, kind };
  // A verified controller is derived from its multisig (or is a Squads v3 multisig itself), so it is off the curve.
  return { address, kind: 'pda', controller: multisigController(vault, kinds) };
}

/** The follows edges of a mint or a stake pool to the multisigs among its authorities that Watch reads, one per role;
 *  `pairs`: [[role, the authority as describe() gives it]]. */
const edgesTo = (from, pairs) =>
  pairs
    .filter(([, a]) => MULTISIG_CONTROLLERS.includes(a?.controller?.type) && a.controller.followed !== false)
    .map(([role, a]) => ({ from, to: a.controller.multisig, role }));

function wallet(address, account, slot) {
  return {
    subject: { address, kind: 'wallet', poll_address: address, slice: 'head', fp: fingerprint('wallet', account), slot, authority: null },
    baselineFacts: account ? { exists: true, owner: account.owner, space: account.space, executable: account.executable, slot } : { exists: false, slot },
  };
}

/** { decoded, subject } of an upgradeable program from its ProgramData account; null for a closed program. */
function programSubject(address, programData, account, slot) {
  // A closed program's ProgramData address can hold a System account (someone sent it lamports since): still closed.
  if (!account || holdsNoProgramData(account)) return null;
  const decoded = account.owner === LOADER_UPGRADEABLE ? decodeProgramData(account.bytes) : null;
  if (!decoded) throw new UnreadableError('ProgramData');
  return { decoded, subject: { address, kind: 'program', poll_address: programData, slice: 'head', fp: fingerprint('program', account), slot, authority: decoded.authority } };
}

/** { decoded, subject } of a loader-v4 program; null for a finalized one. */
function programV4Subject(address, account, slot) {
  const decoded = decodeLoaderV4(account.bytes);
  if (!decoded || decoded.status === 'unknown') throw new UnreadableError('loader-v4 program');
  if (decoded.status === 'finalized') return null;
  return { decoded, subject: { address, kind: 'program_v4', poll_address: address, slice: 'head', fp: fingerprint('program_v4', account), slot, authority: decoded.authority } };
}

/** { decoded, subject } of a stake pool; null for an account that is none. */
function stakePoolSubject(address, account, slot) {
  const decoded = decodeStakePool(account, POOL_PROGRAMS);
  return decoded && { decoded, subject: { address, kind: 'stake_pool', poll_address: address, slice: 'full', fp: fingerprint('stake_pool', account), slot, authority: null } };
}

async function upgradeable(address, account, chain, db, keep, kinds) {
  const kind = upgradeableKind(account.bytes);
  if (kind === 'program_data') return refuse('program_data');
  if (kind === 'buffer') return refuse('buffer');
  const program = kind === 'program' ? decodeProgramAccount(account.bytes) : null;
  if (!program) return refuse('nothing');
  const read = await chain.mainnet.getMultiple([program.programData], { dataSlice: DATA_SLICES.head, keep });
  const found = programSubject(address, program.programData, read.accounts[0], read.slot);
  if (!found) return refuse('closed_program', { programData: program.programData });
  const authority = await describe(found.decoded.authority, db, { kinds });
  return { subject: found.subject, baselineFacts: { loader: 'upgradeable', deploySlot: found.decoded.deploySlot, authority, slot: read.slot } };
}

async function loaderV4(address, account, slot, db, kinds) {
  const found = programV4Subject(address, account, slot);
  if (!found) return refuse('finalized_v4');
  const { authority: key, deploySlot, status } = found.decoded;
  return { subject: found.subject, baselineFacts: { deploySlot, status, authority: await describe(key, db, { kinds }), slot } };
}

async function token(address, account, slot, chain, db, keep, kinds) {
  const type = tokenAccountType(account);
  if (type === 'account') return refuse('token_account', { mint: addrAt(account.bytes, 0) });
  if (type === 'multisig') {
    const read = await secondRead(address, 'SPL Token multisig', MULTISIG_SLICE, chain, keep);
    const multisig = decodeSplMultisig(read.accounts[0].bytes);
    return multisig?.initialized ? refuse('spl_multisig', { summary: splSummary(multisig, kinds.of) }) : refuse('nothing');
  }
  if (type !== 'mint') return refuse('not_followed', { owner: account.owner });
  const mint = decodeMintBase(account.bytes);
  if (!mint) throw new UnreadableError('mint');
  if (!mint.initialized) return refuse('nothing');
  const authorities = [...new Set([mint.mintAuthority, mint.freezeAuthority].filter(Boolean))];
  const accounts = new Map();
  if (authorities.length) {
    const read = await chain.mainnet.getMultiple(authorities, { dataSlice: MULTISIG_SLICE, keep });
    authorities.forEach((a, i) => accounts.set(a, read.accounts[i]));
  }
  const mintAuthority = await describe(mint.mintAuthority, db, { account: accounts.get(mint.mintAuthority), tokenProgram: account.owner, kinds });
  const freezeAuthority = await describe(mint.freezeAuthority, db, { account: accounts.get(mint.freezeAuthority), tokenProgram: account.owner, kinds });
  const follows = edgesTo(address, [
    ['mint', mintAuthority],
    ['freeze', freezeAuthority],
  ]);
  return {
    subject: { address, kind: 'mint', poll_address: address, slice: 'head', fp: fingerprint('mint', account), slot, authority: null, ...(follows.length ? { follows } : {}) },
    baselineFacts: { tokenProgram: account.owner === TOKEN_2022_PROGRAM ? 'token_2022' : 'token', mintAuthority, freezeAuthority, slot },
  };
}

async function squads(address, chain, db, keep, kinds) {
  const read = await secondRead(address, 'Squads v4 multisig', DATA_SLICES.full, chain, keep);
  const full = read.accounts[0];
  const d = decodeSquadsV4(full);
  if (!d) return refuse('not_followed', { owner: SQUADS_V4 });
  const vaults = [];
  for (let i = 0; i < VAULTS; i++) vaults.push(await v4VaultPda(address, i));
  const linked = (await programsWithAuthority(db, vaults)).map((p) => ({ program: p.program, vault_index: vaults.indexOf(p.authority) }));
  return {
    subject: {
      address,
      kind: 'squads_v4',
      poll_address: address,
      slice: 'full',
      fp: fingerprint('squads_v4', full),
      slot: read.slot,
      authority: null,
      controllers: vaults.map((vault, i) => ({ address: vault, level: 'verified', multisig: address, multisig_kind: 'squads_v4', vault_index: i })),
    },
    baselineFacts: { summary: { ...squadsSummary(d, kinds.of), rentCollector: d.rentCollector }, vaults, linked, slot: read.slot },
  };
}

/** The multisig's own address is authority 0 (it signs as itself), and authorities 1 to V3_AUTHORITIES are derived. */
async function squadsV3(address, chain, db, keep, kinds) {
  const read = await secondRead(address, 'Squads v3 multisig', DATA_SLICES.full, chain, keep);
  const full = read.accounts[0];
  const d = decodeSquadsV3(full);
  if (!d) return refuse('not_followed', { owner: SQUADS_V3 });
  const authorities = [address];
  for (let i = 1; i <= V3_AUTHORITIES; i++) authorities.push(await v3AuthorityPda(address, i));
  const linked = (await programsWithAuthority(db, authorities)).map((p) => ({ program: p.program, authority_index: authorities.indexOf(p.authority) }));
  return {
    subject: {
      address,
      kind: 'squads_v3',
      poll_address: address,
      slice: 'full',
      fp: fingerprint('squads_v3', full),
      slot: read.slot,
      authority: null,
      controllers: authorities.map((a, i) => ({ address: a, level: 'verified', multisig: address, multisig_kind: 'squads_v3', vault_index: i })),
    },
    baselineFacts: { summary: { ...squadsV3Summary(d, kinds.of), changeIndex: d.msChangeIndex, externalExecute: d.allowExternalExecute }, authorities, linked, slot: read.slot },
  };
}

/** The signer is createProgramAddress([multisig, nonce]) with the nonce the account stores: one derivation. */
async function coral(address, chain, db, keep, kinds) {
  const read = await secondRead(address, 'Coral multisig', DATA_SLICES.full, chain, keep);
  const full = read.accounts[0];
  const d = decodeCoral(full);
  if (!d) return refuse('not_followed', { owner: CORAL_MULTISIG });
  const signer = await coralSignerFromNonce(address, d.nonce);
  const linked = signer ? (await programsWithAuthority(db, [signer])).map((p) => ({ program: p.program })) : [];
  return {
    subject: {
      address,
      kind: 'coral_multisig',
      poll_address: address,
      slice: 'full',
      fp: fingerprint('coral_multisig', full),
      slot: read.slot,
      authority: null,
      controllers: signer ? [{ address: signer, level: 'verified', multisig: address, multisig_kind: 'coral_multisig', vault_index: null }] : [],
    },
    baselineFacts: { summary: { ...coralSummary(d, kinds.of), ownerSetSeqno: d.ownerSetSeqno, nonce: d.nonce }, signer, linked, slot: read.slot },
  };
}

/**
 * A stake pool: its manager, staker and stake deposit authority. A stake deposit authority that is not a known
 * multisig's is compared with the default the pool program derives from the pool (one derivation), and named when it is
 * that. Only /watch checks this: the poll path derives nothing. The SOL deposit and SOL withdraw authorities, the
 * manager fee account and the fees are not read.
 */
async function stakePool(address, owner, chain, db, keep, kinds) {
  const read = await secondRead(address, 'stake pool', DATA_SLICES.full, chain, keep);
  const found = stakePoolSubject(address, read.accounts[0], read.slot);
  if (!found) return refuse('stake_pool_account', { owner });
  const d = found.decoded;
  const authorities = {};
  for (const [, field] of POOL_ROLES) authorities[field] = await describe(d[field], db, { kinds });
  const deposit = authorities.stakeDepositAuthority;
  if ((deposit.controller?.type === 'not_identified' || deposit.kind === KIND_NOT_CHECKED) && deposit.address === (await depositAuthorityPda(d.program, address))) {
    authorities.stakeDepositAuthority = { address: deposit.address, kind: 'pda', controller: { type: 'stake_pool_default', pool: address } };
  }
  const follows = edgesTo(address, POOL_ROLES.map(([role, field]) => [role, authorities[field]]));
  return {
    subject: { ...found.subject, ...(follows.length ? { follows } : {}) },
    baselineFacts: { program: d.program, poolMint: d.poolMint, ...authorities, slot: read.slot },
  };
}

/**
 * Identifies `address` for /watch: { subject, baselineFacts } (see commands.mjs and messages.baselineReply) or
 * { refusal } (see messages.refusalReply). Throws on a failed read (RpcError, BudgetError) or one that does not
 * decode (UnreadableError); /watch then answers "try again". `chain` is rpc.createChain's; `db` serves the vault
 * lookups. `keep` is passed to the budget; `kinds` is a kindMemo (default: a fresh budget of 40 curve checks).
 */
export async function identifyAddress(address, chain, db, { keep = 0, kinds = kindMemo(createBudget()) } = {}) {
  if (!isAddress(address) || SMALL_ORDER.has(address) || PLUMBING.has(address)) return refuse('nothing');
  const first = await chain.mainnet.getMultiple([address], { dataSlice: DISPATCH_SLICE, keep });
  const account = first.accounts[0];
  const { slot } = first;
  if (!account || (account.owner === SYSTEM_PROGRAM && account.space === 0)) return wallet(address, account, slot);
  const { owner } = account;
  if (owner === SYSTEM_PROGRAM) return account.space === NONCE_SIZE ? refuse('nonce') : refuse('not_followed', { owner });
  if (owner === LOADER_UPGRADEABLE) return upgradeable(address, account, chain, db, keep, kinds);
  if (owner === LOADER_V4) return loaderV4(address, account, slot, db, kinds);
  if (owner === NATIVE_LOADER) return refuse('builtin');
  if (IMMUTABLE_LOADERS.has(owner)) return account.executable ? refuse('immutable_program', { loader: LOADER_NAMES[owner] }) : refuse('not_followed', { owner });
  if (owner === TOKEN_PROGRAM || owner === TOKEN_2022_PROGRAM) return token(address, account, slot, chain, db, keep, kinds);
  if (owner === SQUADS_V4) return squads(address, chain, db, keep, kinds);
  if (owner === SQUADS_V3) return squadsV3(address, chain, db, keep, kinds);
  if (owner === CORAL_MULTISIG) return coral(address, chain, db, keep, kinds);
  if (POOL_PROGRAMS.has(owner)) return stakePool(address, owner, chain, db, keep, kinds);
  return refuse('not_followed', { owner });
}

/** A Map from each address that a multisig of followList.mjs signs with to that multisig. */
export const multisigBySigner = (multisigs) => new Map(Object.entries(multisigs).flatMap(([multisig, { signers }]) => signers.map((s) => [s, multisig])));

/** The controller rows of every multisig on the list, also of those this follow does not need: when an authority moves to
 *  one of them later, the alert names the multisig. */
const listedControllers = (multisigs) =>
  Object.entries(multisigs).flatMap(([multisig, { kind, signers }]) => signers.map((address, i) => ({ address, multisig, multisig_kind: kind, vault_index: kind === 'coral_multisig' ? null : i })));

/**
 * Reads what /follow adds for one protocol: `entry` is its entry in `list` (followList.mjs). One RPC call, and a second one
 * for the accounts the first did not find: a node can lack one account of a reply, and /follow sent again would then drop an
 * address that is still there. The tick takes two reads too before it calls an account closed.
 * Returns { subjects, rows, edges, controllers, left, slot }, which store.followProtocol takes:
 * - subjects: the addresses to follow, programs before stake pools; rows: their subjects rows, and one for each multisig
 *   of the list that signs with an authority read here. A multisig is not read: its row has no fingerprint, and the next
 *   tick that reads it stores the one it finds without an alert;
 * - edges: [{ from, role, authority, slot }], every authority read; controllers: the addresses that the multisigs of the
 *   list sign with;
 * - left: [{ address, why }] for what is not followed: 'fixed', a program that no key can change (final or closed), or
 *   'no_pool', an address that holds no stake pool;
 * - slot: the slot of the first call.
 * The key tracker's entry (its `multisigs`) needs no read: each multisig is a subject, and its row has no fingerprint either.
 * `slot` is null then.
 * The authority read now decides, not the one the list was built from. Throws as identifyAddress does, also when one
 * account alone does not decode: a follow is added whole or not at all.
 */
export async function readProtocol(entry, list, chain) {
  const unread = (address) => ({ address, kind: list.multisigs[address].kind, poll_address: address, slice: 'full', fp: null, slot: null, authority: null });
  const controllers = listedControllers(list.multisigs);
  if (entry.multisigs) return { subjects: entry.multisigs, rows: entry.multisigs.map(unread), edges: [], controllers, left: [], slot: null };
  const at = new Map();
  const readAll = async (addresses) => {
    const { accounts, slot } = await chain.mainnet.getMultiple(addresses, { dataSlice: PROTOCOL_SLICE });
    addresses.forEach((a, i) => at.set(a, { account: accounts[i], slot }));
    return slot;
  };
  const isV4 = (program) => at.get(program).account?.owner === LOADER_V4;
  const slot = await readAll([...entry.programs, ...entry.programs.map((p) => list.programData[p]), ...entry.pools]);
  const missing = [
    ...entry.programs.filter((p) => !isV4(p) && !at.get(list.programData[p]).account).flatMap((p) => [p, list.programData[p]]),
    ...entry.pools.filter((p) => !at.get(p).account),
  ];
  if (missing.length) await readAll(missing);
  const rows = [];
  const edges = [];
  const left = [];
  for (const address of entry.programs) {
    const holder = at.get(isV4(address) ? address : list.programData[address]);
    const found = isV4(address) ? programV4Subject(address, holder.account, holder.slot) : programSubject(address, list.programData[address], holder.account, holder.slot);
    if (!found?.decoded.authority) left.push({ address, why: 'fixed' });
    else {
      rows.push(found.subject);
      edges.push({ from: address, role: 'upgrade', authority: found.decoded.authority, slot: holder.slot });
    }
  }
  for (const address of entry.pools) {
    const { account, slot: readAt } = at.get(address);
    const found = stakePoolSubject(address, account, readAt);
    if (!found) left.push({ address, why: 'no_pool' });
    else {
      rows.push(found.subject);
      edges.push(...POOL_ROLES.map(([role, field]) => ({ from: address, role, authority: found.decoded[field], slot: readAt })));
    }
  }
  const subjects = rows.map((r) => r.address);
  const behind = multisigBySigner(list.multisigs);
  for (const address of new Set(edges.map((e) => behind.get(e.authority)).filter(Boolean))) rows.push(unread(address));
  return { subjects, rows, edges, controllers, left, slot };
}

/** Runs `read(chain, budget)` for one webhook update: it reads the RPC meta (one D1 call) so a command follows the tick's
 *  choice of endpoints, and adds the Helius credits it spent to today's count (one D1 call when there were any).
 *  deps: { db, config, now, fetch?, budget?, log? }. */
async function withChain({ db, config, now = Date.now(), fetch = globalThis.fetch, budget = createBudget(), log = () => {} }, read) {
  const meta = await getMeta(db, RPC_META_KEYS);
  const chain = createChain(config, budget, meta, { now, fetch, log });
  try {
    return await read(chain, budget);
  } finally {
    await recordCredits(db, chain.credits().used, now);
  }
}

/** The `identify` dependency of commands.mjs for one webhook update. deps: see withChain. */
export const makeIdentify = (deps) => (address) => withChain(deps, (chain, budget) => identifyAddress(address, chain, deps.db, { kinds: kindMemo(budget) }));

/** The `readProtocol` dependency of commands.mjs for one webhook update. deps: see withChain. */
export const makeReadProtocol = (deps) => (entry, list) => withChain(deps, (chain) => readProtocol(entry, list, chain));
