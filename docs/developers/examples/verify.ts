// Checks an Atlas entry against the chain now: the program's upgrade authority and last deploy slot, and for a Squads v4 or
// Squads v3 multisig its threshold, voting members, members, time lock, config authority and signer fingerprint. Read-only
// JSON-RPC calls with fetch; no dependencies. Use your own RPC endpoint in production: the public one limits requests.
import { groupOf, programOf, type Atlas } from './atlas.ts';

export const PUBLIC_RPC = 'https://api.mainnet-beta.solana.com';

/** How to name an RPC endpoint in a log: the public one by its address, any other without it, because a provider's
 *  address often holds the API key, in the path, the query or the host. */
export const rpcLabel = (rpc: string): string => (rpc === PUBLIC_RPC ? PUBLIC_RPC : 'your RPC endpoint (address not shown)');
const LOADER_UPGRADEABLE = 'BPFLoaderUpgradeab1e11111111111111111111111';
const SQUADS_V4 = 'SQDS4ep65T869zMMBKyuUq6aD6EgTu8psMjkvj52pCf';
const SQUADS_V3 = 'SMPLecH534NA9acpos4G6x7uf3LWbCAwZQE9e8ZekMu';
/** Anchor discriminators: the first 8 bytes of sha256("account:Multisig") and sha256("account:Ms"). */
const DISC_V4 = 'e07479ba44a14fec';
const DISC_V3 = '4676096cfed71f78';
/** An all-zero config authority (the System Program's address) means that a Squads v4 multisig has none. */
const NO_ADDRESS = '11111111111111111111111111111111';

const ALPHABET = '123456789ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz';

/** Base58, as Solana writes addresses. */
export function base58(bytes: Uint8Array): string {
  let n = 0n;
  for (const b of bytes) n = n * 256n + BigInt(b);
  let out = '';
  while (n > 0n) {
    out = ALPHABET[Number(n % 58n)] + out;
    n /= 58n;
  }
  for (const b of bytes) {
    if (b !== 0) break;
    out = '1' + out;
  }
  return out;
}

const hex = (bytes: Uint8Array) => Array.from(bytes, (b) => b.toString(16).padStart(2, '0')).join('');
const addressAt = (bytes: Uint8Array, offset: number) => base58(bytes.subarray(offset, offset + 32));
const view = (bytes: Uint8Array) => new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);

/** The fingerprint the Atlas keeps for a set of signers: SHA-256, in hex, over the base58 addresses, each one once, sorted
 *  by character code, with a line feed after each. */
export async function signerFingerprint(addresses: string[]): Promise<string> {
  const text = [...new Set(addresses)].sort().map((a) => `${a}\n`).join('');
  return hex(new Uint8Array(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(text))));
}

/** Program account of the upgradeable loader: u32 tag 2, then the ProgramData address. */
export function decodeProgram(data: Uint8Array): { programData: string } | null {
  if (data.length < 36 || view(data).getUint32(0, true) !== 2) return null;
  return { programData: addressAt(data, 4) };
}

/** ProgramData: u32 tag 3, u64 slot of the last deploy, then Option<Pubkey>: one byte, and 32 bytes when it is 1. */
export function decodeProgramData(data: Uint8Array): { slot: number; authority: string | null } | null {
  if (data.length < 13 || view(data).getUint32(0, true) !== 3 || data[12] > 1 || (data[12] === 1 && data.length < 45)) return null;
  return { slot: Number(view(data).getBigUint64(4, true)), authority: data[12] === 1 ? addressAt(data, 13) : null };
}

export type Multisig = { threshold: number; voters: number; members: string[]; timeLockSeconds: number | null; configAuthority: string | null };

/** Squads v4 `Multisig`: discriminator 8 | create_key 32 | config_authority 32 | threshold u16 | time_lock u32 |
 *  transaction_index u64 | stale_transaction_index u64 | rent_collector Option<Pubkey> | bump u8 | members Vec<{ key 32,
 *  permissions u8 }>, where permission 2 is the vote. */
export function decodeSquadsV4(data: Uint8Array): Multisig | null {
  if (data.length < 100 || hex(data.subarray(0, 8)) !== DISC_V4 || data[94] > 1) return null;
  let o = data[94] === 1 ? 127 : 95;
  if (o + 5 > data.length) return null;
  const count = view(data).getUint32(o + 1, true);
  o += 5;
  if (o + count * 33 > data.length) return null;
  const members = Array.from({ length: count }, (_, i) => ({ key: addressAt(data, o + 33 * i), permissions: data[o + 33 * i + 32] }));
  const config = addressAt(data, 40);
  return {
    threshold: view(data).getUint16(72, true),
    voters: members.filter((m) => m.permissions & 2).length,
    members: members.map((m) => m.key),
    timeLockSeconds: view(data).getUint32(74, true),
    configAuthority: config === NO_ADDRESS ? null : config,
  };
}

/** Squads v3 `Ms`: discriminator 8 | threshold u16 | authority_index u16 | transaction_index u32 | ms_change_index u32 |
 *  bump u8 | create_key 32 | allow_external_execute bool | keys Vec<Pubkey>. Every key votes; v3 has no time lock. */
export function decodeSquadsV3(data: Uint8Array): Multisig | null {
  if (data.length < 58 || hex(data.subarray(0, 8)) !== DISC_V3) return null;
  const count = view(data).getUint32(54, true);
  if (58 + count * 32 > data.length) return null;
  const members = Array.from({ length: count }, (_, i) => addressAt(data, 58 + 32 * i));
  return { threshold: view(data).getUint16(8, true), voters: members.length, members, timeLockSeconds: null, configAuthority: null };
}

type Account = { owner: string; data: Uint8Array };

async function getAccount(rpc: string, address: string, slice?: { offset: number; length: number }): Promise<{ slot: number; account: Account | null }> {
  const res = await fetch(rpc, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({
      jsonrpc: '2.0',
      id: 1,
      method: 'getAccountInfo',
      params: [address, { encoding: 'base64', commitment: 'finalized', ...(slice ? { dataSlice: slice } : {}) }],
    }),
  });
  if (!res.ok) throw new Error(`RPC: HTTP ${res.status}`);
  const body = (await res.json()) as {
    result?: { context: { slot: number }; value: { owner: string; data: [string, string] } | null };
    error?: { message: string };
  };
  if (!body.result) throw new Error(`RPC: ${body.error?.message ?? 'no result'}`);
  const value = body.result.value;
  const account = value ? { owner: value.owner, data: Uint8Array.from(atob(value.data[0]), (ch) => ch.charCodeAt(0)) } : null;
  return { slot: body.result.context.slot, account };
}

export type Check = { field: string; atlas: string; chain: string; same: boolean };
export type Verification = { program: string; readAt: string; slot: number; checks: Check[]; notChecked: string[] };

const text = (v: string | number | null) => (v === null ? 'none' : String(v));

/** Reads the program, its ProgramData and its multisig, and compares them with the Atlas entry. A check that differs
 *  means that the chain changed since the read, or that the reader needs a closer look: not that anything is wrong. */
export async function verifyProgram(atlas: Atlas, id: string, rpc: string = PUBLIC_RPC): Promise<Verification> {
  const p = programOf(atlas, id);
  if (!p) throw new Error(`${id} is not in the Atlas`);
  const checks: Check[] = [];
  const notChecked: string[] = [];
  const check = (field: string, a: string | number | null, b: string | number | null) =>
    checks.push({ field, atlas: text(a), chain: text(b), same: a === b });

  const program = await getAccount(rpc, id);
  const done = (): Verification => ({ program: id, readAt: atlas.read_at, slot: program.slot, checks, notChecked });
  if (!program.account) {
    checks.push({ field: 'program account', atlas: 'exists', chain: 'not found', same: false });
    return done();
  }
  if (program.account.owner !== LOADER_UPGRADEABLE) {
    notChecked.push(`the program belongs to ${program.account.owner}; this example reads programs of the upgradeable loader only`);
    return done();
  }
  const decoded = decodeProgram(program.account.data);
  const pd = decoded && (await getAccount(rpc, decoded.programData, { offset: 0, length: 45 })).account;
  const programData = pd && decodeProgramData(pd.data);
  if (!programData) {
    checks.push({ field: 'ProgramData', atlas: 'readable', chain: 'not readable', same: false });
    return done();
  }
  check('upgrade authority', p.authority, programData.authority);
  check('last deploy slot', p.last_deploy_slot, programData.slot);

  const group = groupOf(atlas, p.control.group);
  if (!group) {
    if (p.control.kind === 'program') notChecked.push('which program signs for the authority: Qanary inferred it from past transactions');
    return done();
  }
  if (group.type !== 'squads_v4' && group.type !== 'squads_v3') {
    notChecked.push(`the ${group.type} account ${group.address}: this example decodes Squads v4 and v3 only`);
    return done();
  }
  const ms = (await getAccount(rpc, group.address)).account;
  const owner = group.type === 'squads_v4' ? SQUADS_V4 : SQUADS_V3;
  const decodedMs = ms && ms.owner === owner ? (group.type === 'squads_v4' ? decodeSquadsV4(ms.data) : decodeSquadsV3(ms.data)) : null;
  if (!decodedMs) {
    checks.push({ field: `${group.type} multisig`, atlas: group.address, chain: 'not readable as one', same: false });
    return done();
  }
  check('threshold', group.threshold, decodedMs.threshold);
  check('voting members', group.voters, decodedMs.voters);
  check('members', group.members, decodedMs.members.length);
  check('signer fingerprint', group.signer_fingerprint, await signerFingerprint(decodedMs.members));
  if (group.type === 'squads_v4') {
    check('time lock (s)', group.time_lock_seconds, decodedMs.timeLockSeconds);
    check('config authority', group.config_authority_kind === null ? 'none' : 'set', decodedMs.configAuthority === null ? 'none' : 'set');
  }
  notChecked.push('that the upgrade authority derives from this multisig: Scan on qanary.xyz derives it');
  return done();
}
