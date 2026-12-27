# The key tracker

The page [qanary.xyz/keys](https://qanary.xyz/keys) answers one question: have the keys that can change Solana programs moved to post-quantum signatures? It lists programs by name, says who has to approve an upgrade of each, and says which kind of key approves. Its data is `app/src/data/keys.json`.

Ed25519 is what Solana signs with today, so an Ed25519 key behind a program is the normal case and not a flaw. The page gives no score and no ranking.

## Which programs

- Every program of the [Atlas](atlas.md): those that large DeFi protocols on Solana run or rely on.
- The programs in `docs/readiness/infrastructure-2026-12.json`: others that many programs and apps build on, such as tokens, NFTs, wallets, swap routers, oracles, bridges and networks. The list is a choice. It is not complete, and its order means nothing.

`programs_method` in that file says how the second list was made. The addresses to look at came from the program table of the [SolPQ index](https://solpq.xyz/ecosystem). Each address was then looked up in a repository, a package or the docs of the team that runs the program, and it is on the list only when it was found there. `source_url` names that page. Who can upgrade the program was read from the chain by Qanary, not taken from the index.

## What each program shows

| `state` | On the page | Rule |
|---|---|---|
| `post_quantum` | Post-quantum key | A member of its multisig is a native post-quantum key or an account of a reviewed post-quantum account program, or the vault of a multisig with such a member, one level down |
| `ed25519` | Ed25519 key, or Ed25519 keys | One Ed25519 key can upgrade it, or a multisig whose members all are Ed25519 keys |
| `not_determined` | Not determined | A DAO or another program signs, or a member of the multisig is an address of unknown kind |
| `no_key` | No key | Nobody can upgrade it |

"Not determined" is about the read and not about the team: the keys behind a DAO or another program are not visible in the account that signs.

The rules for a member are those of the migration page. [docs/pq-migration.md](pq-migration.md) explains them, with the conditions under which a post-quantum account program goes on the reviewed list. While that list is empty, a multisig with a member that signs through such a program shows as not determined. A native key needs no review, but it can be seen only once it has signed a transaction.

## The count

The large figure counts multisigs, not programs. A multisig that controls ten programs counts once, because one change of its members moves all ten. DAOs, other programs and lone keys are not in it.

When the page opens, the browser reads all of these multisigs again from a public Solana RPC endpoint and counts anew:

- The signers are those of `keys.json`: the answer in the file holds. The page compares the fingerprint of the set of signers, not the addresses, which the file does not have.
- The signers changed and all of them are Ed25519 keys: the multisig has no post-quantum key.
- The signers changed and one is another kind of address: not determined. The browser does not look at what stands behind it.

When a request fails, or an account is no multisig any more, the page shows the count of the file with its date, and says that the chain could not be read. The table below the count is always that of the file.

## Messages when a signer changes

`/follow key-tracker` in [Qanary Watch](../watch/README.md#key-tracker), or the button on the page, follows every multisig of `keys.json`. Watch reads them about once a minute. When a member is added, the message says what signs for it: an Ed25519 key, the vault of another multisig, a post-quantum key, or not identified. The rule for a post-quantum key is the same as here (`app/src/lib/authority/pq.mjs`).

## Fields of `keys.json`

| Field | Meaning |
|---|---|
| `schema` | The version of these fields and rules |
| `read_at`, `slot` | When the read began, and the lowest slot of its replies |
| `reviewed_programs` | The post-quantum account programs on the reviewed list when the read was made |
| `totals` | `programs` by `state`; `multisigs`: how many there are, `with_a_post_quantum_member`, and `not_determined`; `keys`: the distinct members of the multisigs, as `ed25519_key`, `pq_account` or `other_address`. Each has its `total` |
| `programs` | One entry per program: `id`, `label`, `team`, `protocol` (the slug of its page, for a program that a protocol of the Atlas runs), `atlas` (it is one of the programs of the Atlas), `authority` (its upgrade authority), `kind` (what controls it), `group` (the multisig or governance account behind the authority) and `state` |
| `multisigs` | One entry per multisig: `address`, `type`, `threshold`, `voters`, `members`, `time_lock_seconds`, `signer_fingerprint`, `post_quantum_member` (`yes`, `no` or `not_determined`) and `programs` (how many it controls) |
| `history` | The `schema`, `read_at`, `slot` and `totals` of every read, oldest first, the last one included |

The file has no address of a signer. The script refuses to write one.

## How to rerun it

From `app/`, with the Atlas up to date:

```sh
node scripts/readiness.mjs --in <programs.json> --out <read.json>
node scripts/keys.mjs --list ../docs/readiness/infrastructure-2026-12.json --results <read.json>
```

The first command finds what controls each program of the second list, from the history of its upgrade authority, and takes several minutes. `<programs.json>` holds `{ "programs": [{ "id", "label" }] }`. Then `node watch/scripts/build-follow-list.mjs`, from the root of the repository, puts the multisigs of the new file on the list of Watch. The second command reads every program and every multisig again in one run of about a minute. It stops when an upgrade authority is not the one of its inputs; then the Atlas or the first command has to run again. A changed threshold or a new member does not stop it: the file takes what was read last, and can be newer than the Atlas page in that.

All reads are read-only requests to a public Solana RPC endpoint, at finalized commitment. No transaction is built or sent.

## Limits

- A snapshot. One transaction can change a multisig or an upgrade authority.
- It shows keys and not who holds them. One key can stand for several people who sign together outside the chain.
- In some multisigs an address can change the members without a vote. The Atlas page shows it for the multisigs of its programs, and this page does not.
- The browser reads the multisigs again, not the upgrade authorities. A program that moved to another multisig since the read keeps its old row until the next one.
