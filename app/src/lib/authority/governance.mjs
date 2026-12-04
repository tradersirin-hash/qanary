// SPL Governance (the program Realms runs) and its forks: which programs of a transaction run spl-governance, the
// head of a governance account, and the SOL treasury of a governance. A governance account signs for itself; its
// native treasury is a PDA of the governance program.

import { GOVERNANCE_ACCOUNT_TYPES, GOVERNANCE_PROGRAMS, SPL_GOVERNANCE } from './constants.mjs';
import { isBytes } from './bytes.mjs';
import { addressBytes, addrAt, findProgramAddress } from './keys.mjs';

/** The Realms registry's program ids and the SPL Governance id, kept in constants.mjs with the other address tables
 *  and re-exported here; GOVERNANCE_PROGRAMS equals readiness.mjs's list (governance.test.mjs compares them). */
export { GOVERNANCE_PROGRAMS, SPL_GOVERNANCE };

const INVOKE = /^Program (\w+) invoke \[\d+\]$/;
const RETURN = /^Program \w+ (success|failed)/;
const MARKER = 'Program log: GOVERNANCE-INSTRUCTION:';

/** The programs that printed "GOVERNANCE-INSTRUCTION:" in a transaction's log messages, as readiness.mjs finds them:
 *  spl-governance prints that line for every instruction, so a fork shows itself even when it is not in
 *  GOVERNANCE_PROGRAMS. The program a log line belongs to is the innermost one invoked and not yet returned, from the
 *  "invoke [n]" and "success"/"failed" lines. Any program can print the line, so a match is a candidate that the
 *  caller still confirms by derivation. `ids` (default none), such as GOVERNANCE_PROGRAMS, are added to the result,
 *  so one Set answers whether a program of the transaction runs spl-governance. Logs that are missing or not an
 *  array, and lines that are not strings, add nothing. Returns a new Set. */
export function governanceLoggers(logs, ids = []) {
  const found = new Set(ids);
  const stack = [];
  for (const line of Array.isArray(logs) ? logs : []) {
    if (typeof line !== 'string') continue;
    const invoke = INVOKE.exec(line);
    if (invoke) stack.push(invoke[1]);
    else if (RETURN.test(line)) stack.pop();
    else if (line.startsWith(MARKER) && stack.length) found.add(stack[stack.length - 1]);
  }
  return found;
}

/** Bytes up to the end of governed_account. */
const GOVERNANCE_HEAD_LENGTH = 65;

/** A governance account (program/src/state/governance.rs, Borsh): account_type u8 | realm 32 | governed_account 32,
 *  then the config, which is not read here; GovernanceV1 and V2 share this head. Its owner must be in `programs`
 *  (a Set) and its account_type in GOVERNANCE_ACCOUNT_TYPES. Returns { program, accountType, realm, governedAccount },
 *  program being the owner. Never throws: null for anything else, short bytes and input that is not an account. */
export function decodeGovernance(account, programs = GOVERNANCE_PROGRAMS) {
  const { owner, bytes } = account ?? {};
  if (typeof owner !== 'string' || !programs?.has?.(owner)) return null;
  if (!isBytes(bytes) || bytes.length < GOVERNANCE_HEAD_LENGTH || !GOVERNANCE_ACCOUNT_TYPES.has(bytes[0])) return null;
  return { program: owner, accountType: bytes[0], realm: addrAt(bytes, 1), governedAccount: addrAt(bytes, 33) };
}

/** The native treasury of a governance, the account that holds its SOL: PDA ["native-treasury", governance] of the
 *  governance program. Rejects with a TypeError if either is not an address. */
export async function nativeTreasuryPda(program, governance) {
  return (await findProgramAddress(['native-treasury', addressBytes(governance)], program))[0];
}
