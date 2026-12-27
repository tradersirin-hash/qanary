// Which accounts count as post-quantum: the rule that the site's counts (app/scripts/pq-migration.mjs) and Qanary Watch
// share, so that both always give the same answer about an address. docs/pq-migration.md explains it. A native post-quantum key
// has no such account: the site finds it in a transaction it signed (typedSigner.mjs), and Watch calls it not identified.

import { isBytes } from './bytes.mjs';
import { addrAt } from './keys.mjs';

/**
 * Post-quantum account programs someone has reviewed. Empty: none has been. An entry is
 * { program, layouts: [{ length, nonce, checker, systemBump? }], checkers }: the accounts the program keeps, by their exact
 * length, with the byte offsets of the 32-byte nonce and of the address of the program that checks the signature, and the
 * Set of those checkers that were reviewed too. `systemBump`, when the program signs for the account through a second
 * address as well: the offset of the bump that derives that address from the account's own (seeds: the account's address and
 * the bump, under `program`). Such an address keeps no data, so only the derivation shows whose it is. docs/pq-migration.md
 * lists what a review has to settle before an entry goes in.
 */
export const PQ_ACCOUNT_PROGRAMS = Object.freeze([]);

/** True for a finished account of a reviewed post-quantum account program: a known length, a nonce that is not zero, and a
 *  reviewed program that checks its signatures. The owner alone is not enough: the same program can own accounts of
 *  another type, and an account can name a checker that checks nothing. */
export function isPqAccount(account, reviewed = PQ_ACCOUNT_PROGRAMS) {
  const entry = reviewed.find((e) => e.program === account?.owner);
  if (!entry || !isBytes(account.bytes)) return false;
  const layout = entry.layouts.find((l) => l.length === account.bytes.length);
  if (!layout) return false;
  return account.bytes.subarray(layout.nonce, layout.nonce + 32).some((b) => b !== 0) && entry.checkers.has(addrAt(account.bytes, layout.checker));
}
