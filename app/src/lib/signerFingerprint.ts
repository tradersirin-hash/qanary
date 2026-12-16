// The fingerprint of a multisig's set of signers. atlas.json keeps it in place of the signers' addresses: scripts/atlas.mjs
// writes it, and "Check on chain now" computes it again from the members it has just read, so both call this one function.

/** SHA-256, in hex, over the base58 addresses: each one once, sorted by character code, with a line feed after each. The
 *  same set gives the same value in any order. With one address per line in a file:  LC_ALL=C sort -u <file> | sha256sum */
export async function signerFingerprint(addresses: readonly string[]): Promise<string> {
  const text = [...new Set(addresses)].sort().map((a) => `${a}\n`).join('');
  const hash = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(text));
  return Array.from(new Uint8Array(hash), (b) => b.toString(16).padStart(2, '0')).join('');
}
