// The transaction walk on synthetic jsonParsed transactions. No real transaction is recorded: the addresses are the
// self-test's, program ids, constants and key(n) keys.
import { describe, expect, it } from 'vitest';
import { CORAL_MULTISIG, SPL_GOVERNANCE, SQUADS_V3, SQUADS_V4, SYSTEM_PROGRAM, TOKEN_PROGRAM } from './constants.mjs';
import { accountsOf, commonCandidates, signatureEntries, signsIn, transactionCandidates } from './history.mjs';
import { ixAccounts, ixParsed, key, KEYS, parsedTx, prng } from './fixtures/vectors.mjs';

const TARGET = key(20);
const MS = key(21);
const MEMBER = key(22);
const P1 = key(30);
const P2 = key(31);
const FORK = 'GoVERLMGbGF8kwAwhyNgF1BQ2uyQPawHCWbnFRmLZCf';
const SPL_STAKE_POOL = 'SPoo1Ku8WFXoNDMHPsrGSTSG1Y47rzgn41SLUNakuHy';
const JITO_POOL = 'Jito4APyf642JPZPx3hGc6WWJ8zPKtRbRs4P815Awbb';
const JITO_WITHDRAW = '6iQKfEyhr3bZMotVkW6beNZz5CPAkiwvgV2CTje9pVSS';
const COMPUTE_BUDGET = 'ComputeBudget111111111111111111111111111111';

/** Log lines of one instruction of `program` at `depth`, around `body`. */
const run = (program, depth, body = []) => [`Program ${program} invoke [${depth}]`, ...body, `Program ${program} success`];
const MARKER = 'Program log: GOVERNANCE-INSTRUCTION: ExecuteTransaction';
const transfer = (source, destination, stackHeight) => ixParsed('system', SYSTEM_PROGRAM, 'transfer', { source, destination, lamports: 1_000_000 }, stackHeight);
const tokenTransfer = (authority, stackHeight) =>
  ixParsed('spl-token', TOKEN_PROGRAM, 'transfer', { source: key(40), destination: key(41), authority, amount: '1000' }, stackHeight);

describe('accountsOf', () => {
  it('lists the accounts of an unparsed instruction, strings only', () => {
    expect(accountsOf(ixAccounts(P1, [MS, TARGET, MS]))).toEqual([MS, TARGET, MS]);
    expect(accountsOf({ programId: P1, accounts: [MS, 7, null, { a: TARGET }, TARGET] })).toEqual([MS, TARGET]);
  });

  it('lists every address inside the info of a parsed instruction, at any depth', () => {
    const ix = ixParsed('spl-token', TOKEN_PROGRAM, 'transferChecked', {
      source: key(40), mint: key(42), destination: key(41), multisigAuthority: MS, signers: [MEMBER, key(23)], tokenAmount: { amount: '5', decimals: 6, uiAmountString: '0.000005' },
    });
    expect(accountsOf(ix)).toEqual([key(40), key(42), key(41), MS, MEMBER, key(23)]);
  });

  it('gives [] for anything malformed', () => {
    for (const ix of [undefined, null, 'x', 7, {}, { accounts: 'x' }, { parsed: 'a memo' }, { parsed: { info: 'x' } }, { parsed: null }]) expect(accountsOf(ix)).toEqual([]);
    let deep = { a: TARGET };
    for (let i = 0; i < 100; i++) deep = { deep };
    expect(accountsOf({ parsed: { type: 'x', info: deep } })).toEqual([]);
  });
});

describe('signsIn', () => {
  it('finds an account in a signer field or among the signers of a parsed instruction', () => {
    expect(signsIn(transfer(TARGET, MEMBER), TARGET)).toBe(true);
    expect(signsIn(transfer(MEMBER, TARGET), TARGET)).toBe(false);
    expect(signsIn(tokenTransfer(TARGET), TARGET)).toBe(true);
    expect(signsIn(ixParsed('spl-token', TOKEN_PROGRAM, 'transfer', { multisigAuthority: MS, signers: [MEMBER, TARGET] }), TARGET)).toBe(true);
    expect(signsIn(ixParsed('bpf-upgradeable-loader', 'BPFLoaderUpgradeab1e11111111111111111111111', 'upgrade', { authority: TARGET }), TARGET)).toBe(true);
  });

  it('skips initialize instructions, whose authority fields name a future authority', () => {
    expect(signsIn(ixParsed('spl-token', TOKEN_PROGRAM, 'initializeMint2', { mint: key(42), mintAuthority: TARGET, decimals: 6 }), TARGET)).toBe(false);
    expect(signsIn(ixParsed('spl-token', TOKEN_PROGRAM, 'initializeMultisig', { multisig: MS, signers: [TARGET] }), TARGET)).toBe(false);
  });

  it('is false for unparsed and malformed instructions', () => {
    for (const ix of [ixAccounts(P1, [TARGET]), undefined, null, {}, { parsed: { info: { authority: TARGET } } }, { parsed: { type: 7, info: { authority: TARGET } } }, { parsed: { type: 'x', info: null } }]) {
      expect(signsIn(ix, TARGET)).toBe(false);
    }
  });
});

describe('commonCandidates', () => {
  it('keeps the programs of the first use that every use holds, in its order', () => {
    expect(commonCandidates([{ candidates: [P2, P1, MS] }, { candidates: [MS, P2] }])).toEqual([P2, MS]);
    expect(commonCandidates([{ candidates: [P1] }])).toEqual([P1]);
    expect(commonCandidates([{ candidates: [P1] }, { candidates: [P2] }])).toEqual([]);
  });

  it('gives [] for no uses and treats a malformed use as empty', () => {
    expect(commonCandidates([])).toEqual([]);
    expect(commonCandidates(undefined)).toEqual([]);
    expect(commonCandidates([{ candidates: [P1] }, {}])).toEqual([]);
    expect(commonCandidates([null, { candidates: [P1] }])).toEqual([]);
  });
});

describe('signatureEntries', () => {
  it('keeps valid entries in order with their error and block time', () => {
    const reply = [
      { signature: 'a', slot: 10, err: null, blockTime: 1_794_661_086, memo: null, confirmationStatus: 'finalized' },
      { signature: 'b', slot: 9, err: { InstructionError: [0, 'Custom'] }, blockTime: null },
      { signature: 'c', slot: 0 },
    ];
    expect(signatureEntries(reply)).toEqual([
      { signature: 'a', slot: 10, err: null, blockTime: 1_794_661_086 },
      { signature: 'b', slot: 9, err: { InstructionError: [0, 'Custom'] }, blockTime: null },
      { signature: 'c', slot: 0, err: null, blockTime: null },
    ]);
  });

  it('drops entries without a string signature or an integer slot, and replies that are not arrays', () => {
    const reply = [
      null, 'sig', 7, { slot: 1 }, { signature: 7, slot: 1 }, { signature: '', slot: 1 }, { signature: 'x', slot: 1.5 }, { signature: 'x', slot: '5' },
      { signature: 'x', slot: -1 }, { signature: 'x', slot: null }, { signature: 'ok', slot: 3, blockTime: '1794661086' },
    ];
    expect(signatureEntries(reply)).toEqual([{ signature: 'ok', slot: 3, err: null, blockTime: null }]);
    for (const r of [undefined, null, {}, 'x', { result: [] }]) expect(signatureEntries(r)).toEqual([]);
  });
});

describe('transactionCandidates', () => {
  it('names the multisig of a Squads v4, Squads v3 or Coral instruction that holds the target', () => {
    for (const [program, type] of [[SQUADS_V4, 'squads_v4'], [SQUADS_V3, 'squads_v3'], [CORAL_MULTISIG, 'coral']]) {
      const tx = parsedTx({ instructions: [ixAccounts(COMPUTE_BUDGET, []), ixAccounts(program, [MS, MEMBER, TARGET, SYSTEM_PROGRAM])] });
      const result = transactionCandidates(tx, TARGET);
      expect(result.present).toBe(true);
      expect(result.candidates[0]).toEqual({ type, multisig: MS, source: 'instruction' });
      expect(result.seenWith).toEqual([program]);
      expect(result.uses).toEqual([]);
    }
  });

  it('adds every other account of a Squads instruction as a same-transaction candidate, after the instruction ones', () => {
    const tx = parsedTx({ instructions: [ixAccounts(SQUADS_V4, [MS, MEMBER, TARGET, SYSTEM_PROGRAM, 'SysvarRent111111111111111111111111111111111'])] });
    expect(transactionCandidates(tx, TARGET).candidates).toEqual([
      { type: 'squads_v4', multisig: MS, source: 'instruction' },
      { type: 'squads_v4', multisig: MEMBER, source: 'same_transaction' },
    ]);
    // Coral has no same-transaction search, as in readiness.mjs.
    const coral = parsedTx({ instructions: [ixAccounts(CORAL_MULTISIG, [MS, MEMBER, TARGET])] });
    expect(transactionCandidates(coral, TARGET).candidates).toEqual([{ type: 'coral', multisig: MS, source: 'instruction' }]);
  });

  it('finds a governance fork by its log line, and a listed program without one', () => {
    const ix = ixAccounts(FORK, [key(24), TARGET, key(25)]);
    const withLog = parsedTx({ instructions: [ix], logs: run(FORK, 1, [MARKER]) });
    expect(transactionCandidates(withLog, TARGET).candidates).toEqual([
      { type: 'governance', program: FORK, accounts: [key(24), TARGET, key(25)], source: 'instruction' },
    ]);
    // Without the log line the fork is any other program: a stake-pool candidate.
    const without = parsedTx({ instructions: [ix] });
    expect(transactionCandidates(without, TARGET).candidates).toEqual([{ type: 'stake_pool', program: FORK, accounts: [key(24), TARGET, key(25)], source: 'instruction' }]);
    expect(transactionCandidates(without, TARGET, { governancePrograms: new Set([FORK]) }).candidates[0]).toMatchObject({ type: 'governance', program: FORK });
    const listed = parsedTx({ instructions: [ixAccounts(SPL_GOVERNANCE, [key(24), TARGET])] });
    expect(transactionCandidates(listed, TARGET).candidates[0]).toMatchObject({ type: 'governance', program: SPL_GOVERNANCE, source: 'instruction' });
  });

  it('names the program of a stake-pool withdraw shaped like the recorded legacy transaction', () => {
    const accounts = [JITO_POOL, JITO_WITHDRAW, key(50), key(51), key(52), key(53), TOKEN_PROGRAM];
    const tx = parsedTx({ instructions: [ixAccounts(SPL_STAKE_POOL, accounts)], version: 'legacy' });
    expect(transactionCandidates(tx, JITO_WITHDRAW)).toEqual({
      present: true, candidates: [{ type: 'stake_pool', program: SPL_STAKE_POOL, accounts, source: 'instruction' }], uses: [], seenWith: [SPL_STAKE_POOL],
    });
    // More than stakePoolMaxAccounts accounts: not a candidate.
    const wide = parsedTx({ instructions: [ixAccounts(P1, [TARGET, ...Array.from({ length: 64 }, (_, i) => key(100 + i))])] });
    expect(transactionCandidates(wide, TARGET).candidates).toEqual([]);
    expect(transactionCandidates(wide, TARGET, { stakePoolMaxAccounts: 65 }).candidates).toHaveLength(1);
  });

  it('walks inner instructions by stack height and lists signing uses innermost first', () => {
    // P1 (height 1) calls P2 (2), which calls the token program (3), where TARGET signs as the authority.
    const inner = [{ index: 0, instructions: [ixAccounts(P2, [TARGET, key(40)], 2), tokenTransfer(TARGET, 3)] }];
    const tx = parsedTx({ instructions: [ixAccounts(P1, [MS, TARGET])], inner });
    const result = transactionCandidates(tx, TARGET);
    expect(result.uses).toEqual([[P2, P1]]);
    expect(result.seenWith).toEqual([P1, P2]);
    expect(result.candidates).toEqual([
      { type: 'stake_pool', program: P1, accounts: [MS, TARGET], source: 'instruction' },
      { type: 'stake_pool', program: P2, accounts: [TARGET, key(40)], source: 'instruction' },
    ]);
    // Only the programs above that hold the target count while one does; otherwise every program above.
    const outerOnly = parsedTx({ instructions: [ixAccounts(P1, [MS])], inner: [{ index: 0, instructions: [ixAccounts(P2, [TARGET], 2), tokenTransfer(TARGET, 3)] }] });
    expect(transactionCandidates(outerOnly, TARGET).uses).toEqual([[P2]]);
    const neither = parsedTx({ instructions: [ixAccounts(P1, [MS])], inner: [{ index: 0, instructions: [ixAccounts(P2, [MS], 2), tokenTransfer(TARGET, 3)] }] });
    expect(transactionCandidates(neither, TARGET).uses).toEqual([[P2, P1]]);
    // A missing stack height counts as 2, as readiness.mjs reads old transactions.
    const old = parsedTx({ instructions: [ixAccounts(P1, [TARGET])], inner: [{ index: 0, instructions: [{ ...tokenTransfer(TARGET), stackHeight: undefined }] }] });
    expect(transactionCandidates(old, TARGET).uses).toEqual([[P1]]);
  });

  it('finds a multisig created in the same transaction that funds the target', () => {
    // A Squads v4 create, then a System transfer to the target: only the transfer holds the target.
    const create = ixAccounts(SQUADS_V4, [key(60), key(61), MS, key(62), MEMBER, SYSTEM_PROGRAM]);
    const tx = parsedTx({ instructions: [ixAccounts(COMPUTE_BUDGET, []), create, transfer(MEMBER, TARGET)], version: 0 });
    const result = transactionCandidates(tx, TARGET);
    expect(result.present).toBe(true);
    expect(result.seenWith).toEqual([]);
    expect(result.candidates).toEqual([key(60), key(61), MS, key(62), MEMBER].map((multisig) => ({ type: 'squads_v4', multisig, source: 'same_transaction' })));
    // Without the transfer the target is not in the transaction at all.
    expect(transactionCandidates(parsedTx({ instructions: [create] }), TARGET)).toEqual({ present: false, candidates: [], uses: [], seenWith: [] });
  });

  it('reads version 0 and 1 transactions and partially decoded instructions the same way', () => {
    const instructions = [ixAccounts(SQUADS_V4, [MS, TARGET]), ixAccounts(P1, [TARGET, key(40)])];
    const legacy = transactionCandidates(parsedTx({ instructions }), TARGET);
    for (const version of [0, 1]) expect(transactionCandidates(parsedTx({ instructions, version }), TARGET)).toEqual(legacy);
    expect(legacy.candidates.map((c) => c.type)).toEqual(['squads_v4', 'stake_pool']);
  });

  it('keeps readiness.mjs\'s order: instruction candidates in order, then same-transaction Squads v4, Squads v3 and governance', () => {
    const tx = parsedTx({
      instructions: [
        ixAccounts(P1, [TARGET, key(40)]),
        ixAccounts(SQUADS_V3, [key(70), TARGET, key(71)]),
        ixAccounts(SPL_GOVERNANCE, [key(80), key(81)]),
        ixAccounts(SQUADS_V4, [key(90), key(91)]),
      ],
      inner: [{ index: 0, instructions: [ixAccounts(SQUADS_V4, [MS, TARGET], 2)] }],
    });
    expect(transactionCandidates(tx, TARGET).candidates).toEqual([
      { type: 'stake_pool', program: P1, accounts: [TARGET, key(40)], source: 'instruction' },
      { type: 'squads_v4', multisig: MS, source: 'instruction' },
      { type: 'squads_v3', multisig: key(70), source: 'instruction' },
      { type: 'squads_v4', multisig: key(90), source: 'same_transaction' },
      { type: 'squads_v4', multisig: key(91), source: 'same_transaction' },
      { type: 'squads_v3', multisig: key(71), source: 'same_transaction' },
      { type: 'governance', program: SPL_GOVERNANCE, accounts: [key(80), key(81)], source: 'same_transaction' },
    ]);
  });

  it('de-duplicates candidates and merges the accounts of one governance or stake-pool program', () => {
    const tx = parsedTx({
      instructions: [
        ixAccounts(SQUADS_V4, [MS, TARGET]), ixAccounts(SQUADS_V4, [MS, TARGET, MEMBER]),
        ixAccounts(P1, [key(40), TARGET]), ixAccounts(P1, [TARGET, key(41), key(40)]),
        ixAccounts(SPL_GOVERNANCE, [key(80), TARGET]), ixAccounts(SPL_GOVERNANCE, [key(81)]),
      ],
    });
    expect(transactionCandidates(tx, TARGET).candidates).toEqual([
      { type: 'squads_v4', multisig: MS, source: 'instruction' },
      { type: 'stake_pool', program: P1, accounts: [key(40), TARGET, key(41)], source: 'instruction' },
      { type: 'governance', program: SPL_GOVERNANCE, accounts: [key(80), TARGET, key(81)], source: 'instruction' },
      { type: 'squads_v4', multisig: MEMBER, source: 'same_transaction' },
    ]);
  });

  it('gives an empty result for a transaction without the target or without a message', () => {
    const none = { present: false, candidates: [], uses: [], seenWith: [] };
    expect(transactionCandidates(parsedTx({ instructions: [ixAccounts(SQUADS_V4, [MS, MEMBER])] }), TARGET)).toEqual(none);
    for (const tx of [undefined, null, 'tx', {}, { transaction: {} }, { transaction: { message: null } }, { transaction: { message: { instructions: 'x' } } }]) {
      expect(transactionCandidates(tx, TARGET)).toEqual(none);
    }
    expect(transactionCandidates(parsedTx({ instructions: [ixAccounts(SQUADS_V4, [MS, TARGET])] }), undefined)).toEqual(none);
  });

  it('skips malformed instructions, inner groups and log lines without throwing', () => {
    const good = ixAccounts(SQUADS_V4, [MS, TARGET]);
    const tx = parsedTx({ instructions: [good] });
    tx.transaction.message.instructions = [null, 7, 'ix', { programId: 7, accounts: [MS, TARGET] }, { programId: P1, accounts: 'x' }, { programId: P1, accounts: [3, TARGET] }, good];
    tx.meta.innerInstructions = [null, { index: 6 }, { index: 'x', instructions: [] }, { index: 6, instructions: [null, { programId: P2, accounts: [TARGET], stackHeight: -3 }, { programId: P2, accounts: [TARGET], stackHeight: 1e9 }] }];
    tx.meta.logMessages = [null, 7, { line: MARKER }, 'Program log: GOVERNANCE-INSTRUCTION: x'];
    const result = transactionCandidates(tx, TARGET);
    expect(result.present).toBe(true);
    expect(result.candidates.map((c) => `${c.type}:${c.multisig ?? c.program}`)).toEqual([`stake_pool:${P1}`, `squads_v4:${MS}`, `stake_pool:${P2}`]);
    // Groups that are not arrays and meta that is not an object add nothing.
    for (const meta of [null, 'x', { innerInstructions: 'x', logMessages: 'x' }]) {
      const t = parsedTx({ instructions: [good] });
      t.meta = meta;
      expect(transactionCandidates(t, TARGET).candidates).toEqual([{ type: 'squads_v4', multisig: MS, source: 'instruction' }]);
    }
  });

  it('only numeric program ids and non-string accounts give no candidates', () => {
    const tx = parsedTx({ instructions: [ixAccounts(P1, [])] });
    tx.transaction.message.instructions = [{ programId: 7, accounts: [MS, TARGET] }, { programId: P1, accounts: [7, null, { TARGET }] }];
    expect(transactionCandidates(tx, TARGET)).toEqual({ present: false, candidates: [], uses: [], seenWith: [] });
  });

  it('never throws on random transactions', () => {
    const next = prng(11);
    const pick = (list) => list[next() % list.length];
    const programs = [SQUADS_V4, SQUADS_V3, CORAL_MULTISIG, SPL_GOVERNANCE, FORK, SYSTEM_PROGRAM, TOKEN_PROGRAM, P1, P2, 7, null];
    const accounts = [TARGET, MS, MEMBER, key(40), KEYS.pda, KEYS.singleKey, 'SysvarRent111111111111111111111111111111111', 3, null, ''];
    const ix = () => (next() % 4 === 0 ? pick([null, 'x', 5, {}]) : next() % 2
      ? { programId: pick(programs), accounts: Array.from({ length: next() % 6 }, () => pick(accounts)), stackHeight: pick([null, 2, 3, 0, -1, 'x', 99]) }
      : { programId: pick(programs), parsed: { type: pick(['transfer', 'initializeMint', 7]), info: { authority: pick(accounts), signers: [pick(accounts)] } }, stackHeight: pick([2, 3]) });
    for (let i = 0; i < 300; i++) {
      const tx = {
        transaction: { message: { instructions: Array.from({ length: next() % 5 }, ix) } },
        meta: { innerInstructions: Array.from({ length: next() % 3 }, () => ({ index: next() % 5, instructions: Array.from({ length: next() % 4 }, ix) })), logMessages: [...run(pick(programs), 1, [MARKER])] },
      };
      expect(() => transactionCandidates(tx, TARGET)).not.toThrow();
      const result = transactionCandidates(tx, TARGET);
      for (const c of result.candidates) expect(['squads_v4', 'squads_v3', 'coral', 'governance', 'stake_pool']).toContain(c.type);
    }
  });
});
