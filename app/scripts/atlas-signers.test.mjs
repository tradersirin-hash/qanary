import { createHash } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import { key, KEYS, squadsV3Bytes, squadsV4Bytes } from '../src/lib/authority/fixtures/vectors.mjs';
import { concatBytes, hexToBytes } from '../src/lib/authority/bytes.mjs';
import { controllerOfAccount } from '../src/lib/authority/classify.mjs';
import { SQUADS_V3, SQUADS_V4 } from '../src/lib/authority/constants.mjs';
import { addressBytes, findProgramAddress } from '../src/lib/authority/keys.mjs';
import { changesInAccounts, configActions, netChange, proposalStatus, signerChanges, signerInstructionsSince } from './atlas-signers.mjs';

const ms = key(20);
const disc = (name) => hexToBytes(createHash('sha256').update(`account:${name}`).digest('hex').slice(0, 16));
const le = (n, size) => Uint8Array.from({ length: size }, (_, i) => Number((BigInt(n) >> BigInt(8 * i)) & 0xffn));
const v4 = (bytes) => ({ owner: SQUADS_V4, bytes });

/** Config actions as the program stores them. */
const ADD = (n, mask = 7) => concatBytes(le(0, 1), addressBytes(key(n)), le(mask, 1));
const REMOVE = (n) => concatBytes(le(1, 1), addressBytes(key(n)));
const THRESHOLD = (n) => concatBytes(le(2, 1), le(n, 2));
const TIME_LOCK = (n) => concatBytes(le(3, 1), le(n, 4));
const SPENDING_LIMIT = concatBytes(le(4, 1), new Uint8Array(74), le(2, 4), new Uint8Array(64), le(1, 4), new Uint8Array(32));
const configTransaction = (...actions) => v4(concatBytes(disc('ConfigTransaction'), new Uint8Array(73), le(actions.length, 4), ...actions));
const proposal = (tag, at) => v4(concatBytes(disc('Proposal'), new Uint8Array(40), le(tag, 1), le(at ?? 0, 8), new Uint8Array(20)));
const EXECUTED = 5;
const ACTIVE = 1;

describe('configActions', () => {
  it('reads every action of a config transaction, also after one of variable length', () => {
    expect(configActions(configTransaction(SPENDING_LIMIT, REMOVE(1), ADD(2), THRESHOLD(3), TIME_LOCK(60), concatBytes(le(5, 1), new Uint8Array(32)), le(6, 2), ADD(4)))).toEqual([
      { type: 'other' }, { type: 'remove', key: key(1) }, { type: 'add', key: key(2) }, { type: 'setting' }, { type: 'setting' }, { type: 'other' }, { type: 'other' },
      { type: 'add', key: key(4) },
    ]);
  });

  it('gives null for another account and throws on a config transaction it cannot read', () => {
    for (const account of [null, v4(concatBytes(disc('VaultTransaction'), new Uint8Array(90))), { ...configTransaction(ADD(1)), owner: key(9) }]) expect(configActions(account)).toBeNull();
    const cut = configTransaction(ADD(1), REMOVE(2));
    expect(() => configActions({ ...cut, bytes: cut.bytes.slice(0, -1) })).toThrow('cut short');
    expect(() => configActions(configTransaction(le(7, 1)))).toThrow('unknown Squads v4 config action 7');
  });
});

describe('proposalStatus', () => {
  it('reads the status and its time, and no time while executing', () => {
    expect(proposalStatus(proposal(EXECUTED, 1794732883))).toEqual({ executed: true, at: 1794732883 });
    expect(proposalStatus(proposal(ACTIVE, 5))).toEqual({ executed: false, at: 5 });
    expect(proposalStatus(proposal(4))).toEqual({ executed: false, at: null });
    expect(proposalStatus(null)).toBeNull();
    expect(() => proposalStatus(proposal(7, 5))).toThrow('status 7');
  });
});

describe('netChange', () => {
  it('counts a key that comes back, or leaves again, as neither added nor removed', () => {
    const [add, remove] = ['add', 'remove'].map((type) => (n) => ({ type, key: key(n) }));
    expect(netChange([add(1), remove(2), { type: 'setting' }])).toEqual({ changed: true, added: 1, removed: 1 });
    expect(netChange([remove(1), add(1), add(2), remove(2)])).toEqual({ changed: false, added: 0, removed: 0 });
    expect(netChange([])).toEqual({ changed: false, added: 0, removed: 0 });
  });
});

describe('changesInAccounts', () => {
  const A = { type: 'add', key: key(1) };
  const R = { type: 'remove', key: key(2) };
  /** Transactions by index: [actions or null for a vault transaction, proposal tag, time]; closed where left out. */
  const run = (stale, transactions, since = 1000) =>
    changesInAccounts(stale, since, async (list) =>
      list.map((i) => {
        const t = transactions[i];
        return t ? { exists: true, actions: t[0], status: { executed: t[1] === EXECUTED, at: t[2] } } : { exists: false, actions: null, status: null };
      }));

  it('collects the changes executed since, newest first, down to the last one before', async () => {
    const transactions = {
      8: [[A], EXECUTED, 1500], 7: [null, EXECUTED, 1400], 6: [[R], ACTIVE, 1300], 5: [[{ type: 'other' }], EXECUTED, 1250], 4: [[R], EXECUTED, 1200], 3: [[A], EXECUTED, 900],
    };
    expect(await run(8, transactions)).toEqual({ changes: [[A], [R]], settled: true });
    expect(await run(2, { 1: [null, EXECUTED, 1], 2: [null, EXECUTED, 2] })).toEqual({ changes: [], settled: true });
    expect(await run(0, {})).toEqual({ changes: [], settled: true });
  });

  it('is not settled when an account is closed or the walk is too long', async () => {
    expect(await run(5, { 4: [[A], EXECUTED, 1200], 3: [[R], EXECUTED, 900] })).toEqual({ changes: [[A]], settled: false });
    const vaults = Object.fromEntries(Array.from({ length: 500 }, (_, i) => [i + 1, [null, EXECUTED, 1]]));
    expect(await run(500, vaults)).toEqual({ changes: [], settled: false });
  });
});

/** An RPC whose history of the multisig holds these transactions, newest first: { slot, logs, err }. `created`: Map(other
 *  address → [slot, err] of its one transaction). */
const historyOf = (list, { calls = [], created = new Map() } = {}) => ({
  async call(method, [subject, options]) {
    calls.push(method);
    if (method === 'getTransaction') {
      const { logs } = list[Number(subject)];
      return logs && { meta: { logMessages: logs } };
    }
    if (subject !== ms) return created.has(subject) ? [{ signature: 'other', slot: created.get(subject)[0], err: created.get(subject)[1] ?? null }] : [];
    const from = options.before ? Number(options.before) + 1 : 0;
    return list.slice(from, from + options.limit).map((t, i) => ({ signature: String(from + i), slot: t.slot, err: t.err ?? null }));
  },
});
const ran = (name) => `Program log: Instruction: ${name}`;

describe('signerInstructionsSince', () => {
  it('counts the instructions that change signers in the successful transactions after the slot', async () => {
    const history = historyOf([
      { slot: 30, logs: [ran('ExecuteTransaction'), ran('AddMember')] },
      { slot: 29, logs: [ran('AddMember')], err: {} },
      { slot: 28, logs: [ran('ApproveTransaction'), ran('ChangeThreshold')] },
      { slot: 27, logs: [ran('RemoveMemberAndChangeThreshold')] },
      { slot: 10, logs: [ran('AddMember')] },
    ]);
    expect(await signerInstructionsSince(history, ms, 'squads_v3', 10)).toBe(2);
    expect(await signerInstructionsSince(history, ms, 'coral', 10)).toBe(0);
  });

  it('reads every page, and nothing at or below the slot', async () => {
    const calls = [];
    const many = Array.from({ length: 1100 }, (_, i) => ({ slot: 2000 - i, logs: [ran('SetOwners')] }));
    expect(await signerInstructionsSince(historyOf(many, { calls }), ms, 'coral', 950)).toBe(1050);
    expect(calls.filter((m) => m === 'getSignaturesForAddress')).toHaveLength(2);
  });

  it('asks for transactions up to version 2, which an endpoint refuses to return otherwise', async () => {
    const asked = [];
    const { call } = historyOf([{ slot: 30, logs: [ran('SetOwners')] }]);
    const rpc = { call: (method, params) => (method === 'getTransaction' && asked.push(params[1].maxSupportedTransactionVersion), call(method, params)) };
    expect(await signerInstructionsSince(rpc, ms, 'coral', 10)).toBe(1);
    expect(asked).toEqual([2]);
  });

  it('gives null when a transaction is missing or its logs are cut', async () => {
    expect(await signerInstructionsSince(historyOf([{ slot: 5, logs: null }]), ms, 'coral', 1)).toBeNull();
    expect(await signerInstructionsSince(historyOf([{ slot: 5, logs: ['Log truncated'] }]), ms, 'coral', 1)).toBeNull();
  });
});

describe('signerChanges', () => {
  const since = { slot: 100, seconds: 1000 };
  const v4Pda = async (index, ...rest) => (await findProgramAddress(['multisig', addressBytes(ms), 'transaction', le(index, 8), ...rest], SQUADS_V4))[0];
  const v3Pda = async (index) => (await findProgramAddress(['squad', addressBytes(ms), le(index, 4), 'transaction'], SQUADS_V3))[0];
  const ask = async ({ stale, last = stale, configAuthority = null, transactions = {}, history = [], created, controlledBefore = false }) => {
    const account = v4(squadsV4Bytes({ threshold: 2, transactionIndex: last, staleTransactionIndex: stale, configAuthority, members: [{ key: key(1), mask: 7 }] }));
    const accounts = new Map();
    for (const [i, [tx, status]] of Object.entries(transactions)) accounts.set(await v4Pda(i), tx).set(await v4Pda(i, 'proposal'), status);
    const readAccounts = async (addresses) => addresses.map((a) => accounts.get(a) ?? null);
    return signerChanges({ facts: controllerOfAccount(ms, account), account, controlledBefore, since, readAccounts, rpc: historyOf(history, { created }) });
  };
  const vault = v4(concatBytes(disc('VaultTransaction'), new Uint8Array(90)));
  const SAME = { changed: false, added: 0, removed: 0 };
  const OPEN = { changed: null, added: null, removed: null };
  const changed = { slot: 150, logs: [ran('ConfigTransactionExecute')] };

  it('finds no change when the transaction after the change index is older than the earlier read', async () => {
    const created = async (pda, slot, err) => new Map([[pda, [slot, err]]]);
    expect(await ask({ stale: 2, last: 4, history: [changed], created: await created(await v4Pda(3), 100) })).toEqual(SAME);
    expect(await ask({ stale: 2, last: 4, configAuthority: KEYS.pda, history: [changed], created: await created(await v4Pda(3), 100) })).toEqual(SAME);
    for (const [slot, err] of [[101], [100, {}]]) expect(await ask({ stale: 2, last: 4, history: [changed], created: await created(await v4Pda(3), slot, err) })).toEqual(OPEN);

    const v3 = { owner: SQUADS_V3, bytes: squadsV3Bytes({ transactionIndex: 9, msChangeIndex: 5, keys: [key(1)] }) };
    const askV3 = (history, created) => signerChanges({ facts: controllerOfAccount(ms, v3), account: v3, since, rpc: historyOf(history, { created }) });
    const added = [{ slot: 150, logs: [ran('AddMember')] }];
    expect(await askV3(added, await created(await v3Pda(6), 99))).toEqual(SAME);
    expect(await askV3(added)).toEqual({ ...OPEN, changed: true });
    expect(await askV3([])).toEqual(SAME);
  });

  it('reads a swap from the transaction accounts', async () => {
    const transactions = {
      3: [configTransaction(REMOVE(5), ADD(1)), proposal(EXECUTED, 1500)], 2: [vault, proposal(EXECUTED, 1400)], 1: [configTransaction(ADD(5)), proposal(EXECUTED, 900)],
    };
    expect(await ask({ stale: 3, transactions })).toEqual({ changed: true, added: 1, removed: 1 });
    expect(await ask({ stale: 0 })).toEqual(SAME);
    expect(await ask({ stale: 1, transactions: { 1: [configTransaction(TIME_LOCK(60)), proposal(EXECUTED, 1500)] } })).toEqual(SAME);
    // A key added in one transaction and removed in a later one.
    expect(await ask({ stale: 2, transactions: { 2: [configTransaction(REMOVE(7)), proposal(EXECUTED, 1500)], 1: [configTransaction(ADD(7)), proposal(EXECUTED, 1400)] } })).toEqual(SAME);
  });

  it('lets the history settle what closed accounts leave open', async () => {
    const transactions = { 3: [configTransaction(ADD(1)), proposal(EXECUTED, 1500)], 1: [configTransaction(ADD(5)), proposal(EXECUTED, 900)] };
    expect(await ask({ stale: 3, transactions, history: [changed] })).toEqual({ changed: true, added: 1, removed: 0 });
    expect(await ask({ stale: 3, transactions, history: [changed, changed] })).toEqual({ ...OPEN, changed: true });
    expect(await ask({ stale: 2, history: [{ slot: 150, logs: [ran('VaultTransactionExecute')] }] })).toEqual(SAME);
    expect(await ask({ stale: 2, history: [changed] })).toEqual(OPEN);
  });

  it('asks the history about a multisig that has, or had, a config authority', async () => {
    const history = [{ slot: 150, logs: [ran('MultisigAddMember')] }];
    expect(await ask({ stale: 0, configAuthority: KEYS.pda, history })).toEqual(OPEN);
    expect(await ask({ stale: 0, controlledBefore: true, history })).toEqual(OPEN);
    expect(await ask({ stale: 0, configAuthority: KEYS.pda })).toEqual(SAME);
  });

  it('takes the history alone for Coral', async () => {
    const coral = (history) => signerChanges({ facts: { type: 'coral', multisig: ms }, since, rpc: historyOf(history) });
    expect(await coral([{ slot: 150, logs: [ran('SetOwners')] }])).toEqual({ ...OPEN, changed: true });
    expect(await coral([{ slot: 150, logs: [ran('Approve')] }])).toEqual(SAME);
    expect(await coral([{ slot: 150, logs: null }])).toEqual(OPEN);
  });
});
