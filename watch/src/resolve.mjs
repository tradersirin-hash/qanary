// /watch <address>: what is at the address, and what Watch follows there. At most 3 RPC calls, at most 4 PDA
// derivations (the vaults 0 to 3 of a Squads v4 multisig) and at most 40 curve checks, as in a tick (a key past them
// reads "not checked"); everything else decodes bytes already read.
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
// - anything else → not followed in v0.1.

import { BPF_LOADER_1, BPF_LOADER_2, IMMUTABLE_LOADERS, LOADER_UPGRADEABLE, LOADER_V4, NATIVE_LOADER, PLUMBING, SQUADS_V4, SYSTEM_PROGRAM, TOKEN_2022_PROGRAM, TOKEN_PROGRAM } from '../../app/src/lib/authority/constants.mjs';
import { KIND_NOT_CHECKED } from '../../app/src/lib/authority/evidence.mjs';
import { addrAt, isAddress, SMALL_ORDER } from '../../app/src/lib/authority/keys.mjs';
import { decodeLoaderV4, decodeProgramAccount, decodeProgramData, upgradeableKind } from '../../app/src/lib/authority/program.mjs';
import { decodeSquadsV4, v4VaultPda } from '../../app/src/lib/authority/squads.mjs';
import { decodeMintBase, decodeSplMultisig, tokenAccountType } from '../../app/src/lib/authority/token.mjs';
import { createBudget, DATA_SLICES } from './budget.mjs';
import { decodeFingerprint, fingerprint, holdsNoProgramData, kindMemo, MULTISIG_SLICE, splSummary, squadsSummary } from './detectors.mjs';
import { createChain, RPC_META_KEYS } from './rpc.mjs';
import { getMeta, programsWithAuthority, recordCredits, vaultControllers } from './store.mjs';

/** The first read: enough for every header Watch dispatches on, including byte 165 of an extended Token-2022 account. */
export const DISPATCH_SLICE = Object.freeze({ offset: 0, length: 170 });
/** Vaults 0..3 of a Squads v4 multisig are derived on /watch. */
export const VAULTS = 4;
const NONCE_SIZE = 80;

const LOADER_NAMES = Object.freeze({ [BPF_LOADER_2]: 'BPF loader 2', [BPF_LOADER_1]: 'BPF loader 1' });

/** A read that came back but did not decode with the layout its owner implies; /watch answers "try again". */
export class UnreadableError extends Error {
  constructor(what) {
    super(`${what} did not decode`);
    this.name = 'UnreadableError';
  }
}

const refuse = (code, extra = {}) => ({ refusal: { code, ...extra } });

/**
 * An authority as messages.mjs shows it ({ address, kind, controller? }), with the vault lookup for a
 * program-derived address: a verified vault of a Squads v4 multisig (followed: false when no chat watches the
 * multisig), or "not identified". `account` is the authority's own account when it was read (mint and freeze
 * authorities), and `tokenProgram` the mint's owner: an SPL Token multisig counts only under the mint's own program.
 * `kinds` is the invocation's kindMemo; the multisig's summary is shown only when all of its keys fit the budget.
 */
async function describe(address, db, { account, tokenProgram, kinds }) {
  if (!address) return null;
  const multisig = account && account.owner === tokenProgram && tokenAccountType(account) === 'multisig' ? decodeSplMultisig(account.bytes) : null;
  if (multisig?.initialized) return { address, kind: splSummary(multisig, kinds.of) };
  const kind = kinds.of(address);
  if (kind !== 'pda' && kind !== KIND_NOT_CHECKED) return { address, kind };
  const vault = (await vaultControllers(db, [address])).get(address);
  if (!vault) return kind === 'pda' ? { address, kind, controller: { type: 'not_identified' } } : { address, kind };
  const facts = decodeFingerprint('squads_v4', vault.multisigFp);
  const summary = facts && kinds.reserve([...facts.members.map((m) => m.key), facts.configAuthority].filter(Boolean)) ? squadsSummary(facts, kinds.of) : {};
  const controller = { type: 'squads_v4_vault', vault_index: vault.vaultIndex, multisig: vault.multisig, ...(vault.followed ? {} : { followed: false }), ...summary };
  // A verified vault is derived from its multisig, so it is off the curve.
  return { address, kind: 'pda', controller };
}

function wallet(address, account, slot) {
  return {
    subject: { address, kind: 'wallet', poll_address: address, slice: 'head', fp: fingerprint('wallet', account), slot, authority: null },
    baselineFacts: account ? { exists: true, owner: account.owner, space: account.space, executable: account.executable, slot } : { exists: false, slot },
  };
}

async function upgradeable(address, account, chain, db, keep, kinds) {
  const kind = upgradeableKind(account.bytes);
  if (kind === 'program_data') return refuse('program_data');
  if (kind === 'buffer') return refuse('buffer');
  const program = kind === 'program' ? decodeProgramAccount(account.bytes) : null;
  if (!program) return refuse('nothing');
  const read = await chain.mainnet.getMultiple([program.programData], { dataSlice: DATA_SLICES.head, keep });
  const pd = read.accounts[0];
  // A closed program's ProgramData address can hold a System account (someone sent it lamports since): still closed.
  if (!pd || holdsNoProgramData(pd)) return refuse('closed_program', { programData: program.programData });
  const decoded = pd.owner === LOADER_UPGRADEABLE ? decodeProgramData(pd.bytes) : null;
  if (!decoded) throw new UnreadableError('ProgramData');
  const authority = await describe(decoded.authority, db, { kinds });
  return {
    subject: { address, kind: 'program', poll_address: program.programData, slice: 'head', fp: fingerprint('program', pd), slot: read.slot, authority: decoded.authority },
    baselineFacts: { loader: 'upgradeable', deploySlot: decoded.deploySlot, authority, slot: read.slot },
  };
}

async function loaderV4(address, account, slot, db, kinds) {
  const decoded = decodeLoaderV4(account.bytes);
  if (!decoded || decoded.status === 'unknown') throw new UnreadableError('loader-v4 program');
  if (decoded.status === 'finalized') return refuse('finalized_v4');
  const authority = await describe(decoded.authority, db, { kinds });
  return {
    subject: { address, kind: 'program_v4', poll_address: address, slice: 'head', fp: fingerprint('program_v4', account), slot, authority: decoded.authority },
    baselineFacts: { deploySlot: decoded.deploySlot, status: decoded.status, authority, slot },
  };
}

async function token(address, account, slot, chain, db, keep, kinds) {
  const type = tokenAccountType(account);
  if (type === 'account') return refuse('token_account', { mint: addrAt(account.bytes, 0) });
  if (type === 'multisig') {
    const read = await chain.mainnet.getMultiple([address], { dataSlice: MULTISIG_SLICE, keep });
    const multisig = read.accounts[0] ? decodeSplMultisig(read.accounts[0].bytes) : null;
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
  const follows = [
    ['mint', mintAuthority],
    ['freeze', freezeAuthority],
  ]
    .filter(([, a]) => a?.controller?.type === 'squads_v4_vault' && a.controller.followed !== false)
    .map(([role, a]) => ({ from: address, to: a.controller.multisig, role }));
  return {
    subject: { address, kind: 'mint', poll_address: address, slice: 'head', fp: fingerprint('mint', account), slot, authority: null, ...(follows.length ? { follows } : {}) },
    baselineFacts: { tokenProgram: account.owner === TOKEN_2022_PROGRAM ? 'token_2022' : 'token', mintAuthority, freezeAuthority, slot },
  };
}

async function squads(address, chain, db, keep, kinds) {
  const read = await chain.mainnet.getMultiple([address], { dataSlice: DATA_SLICES.full, keep });
  const full = read.accounts[0];
  const d = full ? decodeSquadsV4(full) : null;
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
      controllers: vaults.map((vault, i) => ({ address: vault, level: 'verified', multisig: address, vault_index: i })),
    },
    baselineFacts: { summary: { ...squadsSummary(d, kinds.of), rentCollector: d.rentCollector }, vaults, linked, slot: read.slot },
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
  return refuse('not_followed', { owner });
}

/**
 * The `identify` dependency of commands.mjs for one webhook update: it reads the RPC meta (one D1 call) so /watch
 * follows the tick's choice of endpoints, identifies the address, and adds the Helius credits it spent to today's
 * count (one D1 call when there were any). deps: { db, config, now, fetch?, budget?, log? }.
 */
export function makeIdentify({ db, config, now = Date.now(), fetch = globalThis.fetch, budget = createBudget(), log = () => {} }) {
  return async (address) => {
    const meta = await getMeta(db, RPC_META_KEYS);
    const chain = createChain(config, budget, meta, { now, fetch, log });
    try {
      return await identifyAddress(address, chain, db, { kinds: kindMemo(budget) });
    } finally {
      await recordCredits(db, chain.credits().used, now);
    }
  };
}
