import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { base64ToBytes, concatBytes } from './bytes.mjs';
import { addressBytes, base58Encode, findProgramAddress, isOnCurve, keyKind, sha256 } from './keys.mjs';
import { decodeTypedSigners, TYPED_SCHEMES, typedSignerAddress, typedSignerIn, typedSignerOf } from './typedSigner.mjs';
import { SYSTEM_PROGRAM } from './constants.mjs';
import { key } from './fixtures/vectors.mjs';

// Transactions that Edgenet accepted, as it returned them: the bytes, and the reply in the encoding 'jsonParsed'.
const { transactions } = JSON.parse(readFileSync(new URL('./fixtures/typed-transactions.json', import.meta.url), 'utf8'));
const recorded = transactions.map((t) => ({ ...t, bytes: base64ToBytes(t.base64) }));
const [ONE, TWO] = recorded;
const SCHEME = TYPED_SCHEMES[1];
const ENTRY = 2 + SCHEME.publicKey + SCHEME.signature;

/** A copy of `bytes` with `change` applied to it. */
const edited = (bytes, change) => {
  const copy = Uint8Array.from(bytes);
  change(copy);
  return copy;
};

/** A transaction with one instruction and the given signature entries: { address, entry }. */
const transaction = (signers, mask = 0, values = []) =>
  concatBytes(
    Uint8Array.of(130, signers.length, 0, 1, mask, 0, 0, 0), new Uint8Array(32), Uint8Array.of(1, signers.length + 1),
    ...signers.map((s) => addressBytes(s.address)), addressBytes(SYSTEM_PROGRAM), Uint8Array.from(values),
    Uint8Array.of(signers.length, 1, 3, 0), Uint8Array.of(0, 9, 9, 9), ...signers.map((s) => s.entry),
  );
const ed = { address: key(1), entry: new Uint8Array(65) };
async function typed(fill = 7) {
  const publicKey = new Uint8Array(SCHEME.publicKey).fill(fill);
  const [address, bump] = await findProgramAddress(['typed-signer', Uint8Array.of(1), await sha256(publicKey)], SYSTEM_PROGRAM);
  return { address, bump, publicKey, entry: concatBytes(Uint8Array.of(1, bump), publicKey, new Uint8Array(SCHEME.signature)) };
}

describe('the recorded transactions', () => {
  it('name a signer whose address derives from the public key in them', async () => {
    expect(recorded.map((t) => t.signers.length)).toEqual([1, 2]);
    for (const { bytes, signers } of recorded) {
      const decoded = decodeTypedSigners(bytes);
      expect(decoded.map((s) => s.address)).toEqual(signers);
      for (const s of decoded) {
        expect([s.scheme, s.publicKey.length, keyKind(s.address)]).toEqual([1, 1312, 'pda']);
        expect(await typedSignerAddress(s.scheme, s.publicKey, s.bump)).toBe(s.address);
        expect(await typedSignerOf(s.address, bytes)).toEqual({ scheme: 1, name: 'ML-DSA-44' });
      }
    }
  });

  it('prove nothing about an address that did not sign, even one they name', async () => {
    expect(await typedSignerOf(SYSTEM_PROGRAM, ONE.bytes)).toBeNull();
    expect(await typedSignerOf(TWO.signers[0], ONE.bytes)).toBeNull();
    expect(await typedSignerOf(key(1), ONE.bytes)).toBeNull();
  });

  it('prove nothing once the key, the bump, the scheme or the address is another', async () => {
    const [address] = ONE.signers;
    const entry = ONE.bytes.length - ENTRY;
    const change = {
      'one bit of the public key': (b) => (b[entry + 2 + 700] ^= 1),
      'the bump': (b) => (b[entry + 1] -= 1),
      'an unknown scheme': (b) => (b[entry] = 2),
      'Ed25519 as the scheme': (b) => (b[entry] = 0),
      'the version': (b) => (b[0] = 129),
      'the address': (b) => (b[42] ^= 1),
    };
    for (const [name, f] of Object.entries(change)) expect(await typedSignerOf(address, edited(ONE.bytes, f)), name).toBeNull();
  });

  it('do not decode when they are cut or longer, wherever that is', () => {
    const { bytes } = ONE;
    for (let n = 0; n < bytes.length; n += n < 200 ? 1 : 97) expect(decodeTypedSigners(bytes.subarray(0, n)), `${n} bytes`).toBeNull();
    expect(decodeTypedSigners(bytes.subarray(0, -1))).toBeNull();
    expect(decodeTypedSigners(concatBytes(bytes, new Uint8Array(1)))).toBeNull();
  });
});

describe('decodeTypedSigners', () => {
  it('reads Ed25519 keys and post-quantum keys side by side, in any order, and past config values', async () => {
    const pq = await typed();
    for (const signers of [[ed, pq], [pq, ed]])
      for (const [mask, values] of [[0, []], [0b10100, new Array(8).fill(255)]]) {
        const bytes = transaction(signers, mask, values);
        expect(decodeTypedSigners(bytes).map((s) => [s.address, s.scheme, s.bump])).toEqual(signers.map((s) => [s.address, s === ed ? 0 : 1, s.bump ?? null]));
        expect(await typedSignerOf(pq.address, bytes)).toEqual({ scheme: 1, name: 'ML-DSA-44' });
        expect(await typedSignerOf(ed.address, bytes)).toBeNull();
      }
  });

  it('refuses a transaction without signers or with more signers than addresses', async () => {
    const bytes = transaction([await typed()]);
    expect(decodeTypedSigners(bytes)).toHaveLength(1);
    expect(decodeTypedSigners(edited(bytes, (b) => (b[1] = 0)))).toBeNull();
    expect(decodeTypedSigners(edited(bytes, (b) => (b[1] = 3)))).toBeNull();
  });
});

describe('typedSignerIn', () => {
  const ML_DSA = { scheme: 1, name: 'ML-DSA-44' };
  /** A copy of a reply with `change` applied to it. */
  const changed = (reply, change) => {
    const copy = structuredClone(reply);
    change(copy);
    return copy;
  };
  /** The same transaction as the encoding 'json' gives it: the keys as strings. */
  const asJson = (reply) => changed(reply, (tx) => (tx.transaction.message.accountKeys = tx.transaction.message.accountKeys.map((k) => k.pubkey)));

  it('finds every signer of the recorded replies, in both encodings, and gives what the bytes give', async () => {
    for (const { bytes, signers, json_parsed: reply } of recorded) {
      expect(reply.transaction.signatures).toHaveLength(signers.length);
      for (const address of signers)
        for (const tx of [reply, asJson(reply)]) {
          expect(await typedSignerIn(tx, address)).toEqual(ML_DSA);
          expect(await typedSignerIn(tx, address)).toEqual(await typedSignerOf(address, bytes));
        }
    }
  });

  it('proves nothing about an address that did not sign, even one the reply calls a signer', async () => {
    const reply = ONE.json_parsed;
    const named = reply.transaction.message.accountKeys.filter((k) => !k.signer).map((k) => k.pubkey);
    expect(named).toHaveLength(2);
    for (const address of [...named, key(1)]) expect(await typedSignerIn(reply, address)).toBeNull();
    const swapped = changed(reply, (tx) => tx.transaction.message.accountKeys.reverse());
    for (const address of [...ONE.signers, ...named]) expect(await typedSignerIn(swapped, address)).toBeNull();
  });

  it('proves nothing once the entry, the version or the reply is another', async () => {
    const [address] = ONE.signers;
    const entry = ONE.bytes.subarray(ONE.bytes.length - ENTRY);
    const withEntry = (value) => changed(ONE.json_parsed, (tx) => (tx.transaction.signatures[0] = value));
    expect(await typedSignerIn(withEntry(base58Encode(entry)), address)).toEqual(ML_DSA);
    const others = {
      'one bit of the public key': base58Encode(edited(entry, (b) => (b[2 + 700] ^= 1))),
      'the bump': base58Encode(edited(entry, (b) => (b[1] -= 1))),
      'an unknown scheme': base58Encode(edited(entry, (b) => (b[0] = 2))),
      'a byte less': base58Encode(entry.subarray(0, -1)),
      'a byte more': base58Encode(concatBytes(entry, new Uint8Array(1))),
      'an Ed25519 signature': base58Encode(new Uint8Array(64).fill(7)),
      'a character outside base58': `0${base58Encode(entry).slice(1)}`,
      'a text of any length': '2'.repeat(1_000_000),
      'an empty text': '',
      'no text': null,
    };
    for (const [name, value] of Object.entries(others)) expect(await typedSignerIn(withEntry(value), address), name).toBeNull();
    for (const version of [undefined, 'legacy', 0, 1, 3]) expect(await typedSignerIn({ ...ONE.json_parsed, version }, address)).toBeNull();
    for (const tx of [null, undefined, {}, { version: 2 }, { version: 2, transaction: {} }, { version: 2, transaction: ['AA==', 'base64'] }, { version: 2, transaction: { signatures: [], message: {} } }])
      expect(await typedSignerIn(tx, address)).toBeNull();
  });
});

describe('typedSignerAddress', () => {
  it('gives null for a bump that puts the address on the curve', async () => {
    const publicKey = new Uint8Array(SCHEME.publicKey);
    const all = await Promise.all(Array.from({ length: 256 }, (_, bump) => typedSignerAddress(1, publicKey, bump)));
    expect(all.some((a) => a === null)).toBe(true);
    for (const a of all) if (a) expect(isOnCurve(addressBytes(a))).toBe(false);
  });
});
