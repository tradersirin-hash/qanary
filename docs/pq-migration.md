# Post-quantum migration read from the chain: method, fields and how to rerun it

The [migration page](https://qanary.xyz/qday) opens with counts read from the chain: for the programs of the [Atlas](atlas.md), which kinds of keys can approve an upgrade today, and whether a post-quantum key is among them. One row, about published plans, comes from a search of public pages instead. This document says what each step means, what makes each answer, and what the read does not show. It holds no figures: those are on the page, and they change with every read.

That part shows counts and names no protocol, program or multisig. It gives no score and adds no steps together. Ed25519 is what Solana signs with today, so an Ed25519 key behind a program is the normal case and not a flaw.

## The steps

Five steps describe an upgrade authority, and one row describes the network. They are not a ladder: a team can add a post-quantum signer without a backup key on record, and no step follows from another. The steps that are read from the chain today count programs. "Plan published" counts protocols, because a team would write one plan for all its programs.

| Step | What it asks | Where the answer comes from |
|---|---|---|
| Keys known | Are the keys that can approve an upgrade known, down to each key? | Read from the chain |
| Plan published | Has the team published a dated plan for moving these keys? | A search of public pages |
| Backup key on record | Is a post-quantum key registered next to the Ed25519 key? | Read from the chain, once the registry has a program address |
| Post-quantum signer added | Can a post-quantum key approve an upgrade? | Read from the chain |
| Ed25519 keys removed | Is there no Ed25519 key, or group of them, that can approve an upgrade alone? | Read from the chain |
| Network stops accepting Ed25519 | Do validators refuse Ed25519 signatures? | Stated by the source |

**What makes each answer**

| Step | Yes | No | Not determined | Not available yet | Does not apply |
|---|---|---|---|---|---|
| Keys known | One key, or a multisig whose voting members are all keys of a known kind | Never: a key we cannot name is not determined | A DAO or another program signs, or a voting member is an address of unknown kind | | Nobody can upgrade the program |
| Plan published | A dated public page by the team that says how or when these keys move, by the rules below | Never: no page found is not proof that there is none | No page found, or neither the official site nor current docs or a blog could be read. The page gives the date of the search | | Nobody can upgrade any of its programs |
| Backup key on record | The registry holds an account for the key, by the rules below | It holds none | The account at that address is not what the rules ask for | The registry has no program address. This is the answer for every key today | A program-derived address, which cannot register |
| Post-quantum signer added | A voting member is a native post-quantum key or an account of a reviewed post-quantum account program | All voting members are Ed25519 keys | As for "Keys known" | | Nobody can upgrade the program |
| Ed25519 keys removed | Not given by these reads, see below | One Ed25519 key is the authority or the config authority, or the Ed25519 members can propose, approve and execute a transaction with nobody else | Everything else | | Nobody can upgrade the program |
| Network stops accepting Ed25519 | Validators run a release that refuses them | | | The developers have given no date. This is the answer today, and the page says "No date" | |

A plan for wallets, for a whole company or for the network is not a plan for a protocol's upgrade authority. [How published plans are searched for](#how-published-plans-are-searched-for) gives the rules, the day of the last search and what it can miss.

"Keys known" and "Post-quantum signer added" look at the members that may vote. A config authority approves nothing, so it does not count there, but it can change who the members are. When it is an address without a private key, this read does not show who signs for it. The data counts those multisigs in `config_authority`, and the page gives the number under "Limits".

A multisig can have a post-quantum member and still answer "No" to "Ed25519 keys removed": that is the case while its Ed25519 members can act on their own. The answer never becomes "Yes" from a list of members, because other ways can remain:

- a transaction the former members approved can still be executed in Squads v4 (`vault_transaction_execute.rs`),
- a spending limit in Squads v4 has its own list of members (`spending_limit.rs`),
- whoever can upgrade the account program, or the program that checks its signatures, can change what counts as a signature.

## Evidence

- **Read from the chain**: an account was read. The page gives the slot and the date.
- **Stated by the source**: someone wrote it, and the page links to it with its date. A statement never becomes a read without an account or a transaction.
- **Public pages searched**: the answer is what a search found and did not find, with its date. It says nothing about pages the search did not reach.
- **Not available yet**: there is nothing to read. It is written as null in the data and never as 0.

## Method

`app/scripts/pq-migration.mjs` writes `app/src/data/pq.json`. Its one input is `app/src/data/atlas.json`, so the page and the Atlas describe the same programs.

1. **Programs.** Each program, its upgrade authority and the kind of control come from the Atlas read, at `atlas_slot`. They are not read again.
2. **Multisigs.** Each multisig and governance account is read again and decoded, and the authority has to derive from it. The script stops without writing anything when one no longer does, when a threshold, the number of members or voters, a time lock or the kind of config authority differs from the Atlas, or when the number of distinct signer keys does. A signer replaced by another one can pass: the counts then describe the new signer.
3. **Members.** The account at the address of every member and config authority is read. A member is one of three kinds:
   - `ed25519_key`: its address is on the Ed25519 curve, so a private key signs for it. No program can sign for such an address, so it is never post-quantum.
   - `pq_account`: its address is off the curve and is an account of a reviewed post-quantum account program, or the second address of such an account, or a native post-quantum key (step 4). The list of reviewed programs is empty and mainnet takes no native key today, so nothing counts as this kind.
   - `other_address`: anything else, such as the vault of another multisig or an address without an account. It never counts as post-quantum.
4. **Members that hold no data.** A member off the curve that holds no data (no account, or one of the System Program without data) may be a native post-quantum key (see "Native keys" below), the vault of another multisig, or the second address of a post-quantum account (see "The system address" below). Reading the address shows none of these, so the script works from the other side. It reads the member's own history: its five oldest and five newest transactions that did not fail, the oldest within 3000 signatures. When a native key signed one of them as the member, that is the answer. Otherwise every account in them is a candidate. Transactions are not chosen by where Squads ran in them, because a vault or an account program calls Squads from inside its own instruction. A candidate counts only when the member's address derives from it: as the second address of an account of a reviewed program (`systemAddressOf`), or as the vault `i` of a Squads v4 multisig, or the authority `i` of a Squads v3 multisig, that decodes, for `i` from 0 to 15 (`vaultOf`). How the candidate was found does not matter: the derivation is the proof. The members of that multisig are then read and given a kind too. The script goes no deeper: a member down there that is not an Ed25519 key or a reviewed account, a native key or a vault included, leaves the answer "not determined". The vault itself stays `other_address` in `keys`: it is not an Ed25519 key.
5. **Post-quantum member.** Each multisig gets one answer. `yes`: a member is a `pq_account`, or a vault whose multisig has one. `not_determined`: no member is post-quantum, and one is an `other_address` that step 4 did not resolve, or a vault whose multisig has such a member. `no`: every member is an Ed25519 key, or a vault whose members all are. A "no" therefore rests on addresses on the curve only, which a post-quantum key cannot sign for today.
6. **Acting alone.** The members that are Ed25519 keys can act alone when enough of them may vote to reach the threshold and at least one of them may propose and one may execute. This is the rule Scan uses (`memberKeysToAct` in `app/src/lib/authority/classify.mjs`).
7. **Programs again.** Each program gets one of four states, and the states add up to all of them.

| State | When |
|---|---|
| `ed25519_keys` | One Ed25519 key is the upgrade authority, or the Ed25519 members of its multisig can act alone, or an Ed25519 key is the config authority, which can change the members without a vote |
| `post_quantum_signer_needed` | The Ed25519 members cannot act without a post-quantum member, and no other address can change the members |
| `not_determined` | A DAO or another program signs, or an address of unknown kind could decide |
| `no_key` | Nobody can upgrade the program. There is no key to move, and the program cannot be updated later either |

All reads are read-only requests to a public Solana RPC endpoint, at finalized commitment. No transaction is built or sent. The file names no program or key. It names a multisig only when it has a post-quantum member: next to a name, "no" or "not determined" would read as a judgement of its team. The [key tracker](keys.md) does list programs by name; it gives the kind of key and not a yes or no. The script refuses to write a file that holds the address of a member, of a member one level down, or of a multisig one level down.

## Fields of `pq.json`

The types are in `app/src/data/pq.ts`.

| Field | Meaning |
|---|---|
| `schema` | The version of these fields and rules that the read was made with. Version 2 added step 4 (vaults, and second addresses of reviewed accounts), `post_quantum_member_not_determined`, `with_a_post_quantum_member_addresses` and `vaults`, and counts a vault whose multisig has a post-quantum member in `with_a_post_quantum_member` |
| `reviewed_programs` | The post-quantum account programs on the reviewed list when the read was made. Empty: none was reviewed, so a multisig with a member that signs through such a program shows as not determined at best. Two reads with different lists, or different schemas, are not compared as a change on the chain. From schema 2 on |
| `read_at`, `slot` | When the read began, and the lowest slot at which the multisigs and the accounts of their members were read |
| `atlas_slot` | The slot of the Atlas read |
| `keys` | The distinct members of the multisigs, with or without the permission to vote: `total`, then how many are `ed25519_key`, `pq_account` and `other_address` |
| `multisigs` | `total`; how many are `with_a_post_quantum_member` and how many are `post_quantum_member_not_determined` (step 5); `with_a_post_quantum_member_addresses`, the addresses of the first and of no others; `ed25519_members_can_act_alone` as `yes`, `no` or `not_determined`; and what the `config_authority` is: `none`, `ed25519_key`, `pq_account` or `other_address` |
| `vaults` | `total`: members that are the vault of another multisig (step 4); `members`: the distinct members of those multisigs, with their `total` and how many are an `ed25519_key`, a `pq_account` or an `other_address`. From schema 2 on |
| `programs` | `total` and the four states above: `ed25519_keys`, `post_quantum_signer_needed`, `not_determined` and `no_key` |
| `steps` | For `keys_known`, `post_quantum_signer_added` and `ed25519_keys_removed`: how many programs answer `yes`, `no`, `not_determined` and `does_not_apply` |
| `registry` | The `program_id` of the PQ Key Registry, and how many keys are registered (`keys_registered`), not registered (`keys_not_registered`) or not determined (`keys_not_determined`). All null while it has no program address |
| `history` | The same fields for every read so far, the last one included. Each entry keeps the `schema` it was made with. A read before this file existed is not in it: it would need the member addresses of that day |

## How published plans are searched for

The last search was on 17 December 2026. It looked for pages of the protocols that came onto the Atlas that day, and kept the answers of 16 December 2026 for the others: the page gives both days. A second pass on 16 December searched in other ways for what the first had missed, and changed no answer. Sites that refused the program that read the pages were opened in a browser, and hold no page that counts.

**What counts.** A dated public page by the team itself. It names the Solana program, its upgrade authority or the multisig behind it, and says how or when those keys move to post-quantum keys.

**What does not count:**

- a plan for wallets, for another chain or for the whole Solana network,
- a plan for a company or a product as a whole that does not name the keys that can upgrade its Solana programs,
- being a member of a working group,
- a general statement that a team follows the subject, or advice to others about keys,
- a post, an article or a pull request by someone else,
- a proposal of the team that is still open, such as a draft pull request in its own repository that asks for discussion. It is counted in `open_proposals` and on the page, among the protocols without a plan, until the team adopts it.

**Which pages.** For each protocol, as far as it has them and they could be read: the official site, the docs, the blog or news page, the governance forum, and the issues and pull requests of its public GitHub organization. For a staking token that a larger company issues, also that company's pages. Beyond the teams' own pages: the Solana Foundation's posts of 3, 9, 14 and 17 December 2026, web searches for each team, press, and the text of X posts that search engines show.

**Which words.** "Post-quantum" and "quantum", and in longer texts also the signature schemes by name: Falcon, ML-DSA and Dilithium. The web searches put the name of the team next to these words and to "upgrade authority", "multisig", "migration" or "plan".

**The answers.** A protocol whose pages were read without finding a plan is `no_page_found`. That is not proof that there is none. A protocol is `not_searched` when its official site refused access and neither its current docs nor its blog could be read. When only the home page refused access and the docs or the blog could be read, it counts as searched. In the last search no protocol is `not_searched`; when one is, the note of the row has to say so. The page gives these counts and no names, and this repository holds no list of answers by protocol. Next to a name, "no page found" would read as "no plan".

**What the search can miss:**

- X was searched through the text that search engines show, and one post was opened. No Discord server was opened, and almost no Telegram channel. A plan posted there and nowhere else can be missed.
- Some official blogs refused access and were covered by web search alone. On some blogs and forums the titles were read and not every post.
- The pages were mostly read with a program, and text that a page shows only after a click can be missed.
- GitHub was searched by issues and pull requests, not by source code.
- Many of these protocols use a program that another team runs. A plan for that key would have to come from the team that holds it. Some of those teams are not on the list, so their pages were searched less closely.
- It is the answer of one day. A team can publish a plan on any later day.

**Adding a search.** The counts are in `app/src/data/pq-plans.json`, which keeps every search. No script writes this file: the counts are typed in after a search. The types are in `app/src/data/pq-plans.ts`. Add the new search as the last entry of `history`, and put the same values at the top of the file in place of the ones there. Never edit an earlier entry, also when a plan is found later: an entry says what a search found on its day. The day a plan is first found then shows in the history. It is the day of a search, and the plan itself can be older. From the second search on, the page has a line with the day and the count of each earlier one.

| Field | Meaning |
|---|---|
| `schema` | The version of these fields and of the rules above. Version 2 added `history` and changed no rule. Version 3 added `answers_since` and `open_proposals`, and the rule on open proposals |
| `searched_at` | The day of the search |
| `answers_since` | Only when the search kept answers of the one before it: the day of the oldest of them |
| `protocols` | All protocols of the Atlas. The next three add up to it |
| `plan_published` | For how many a page that counts was found |
| `no_page_found` | For how many the search found no such page |
| `not_searched` | For how many neither the official site nor current docs or a blog could be read |
| `open_proposals` | How many of those without a plan have a proposal of the team for these keys that is still open |
| `history` | The same fields for every search so far, oldest first, the last one included. Each entry keeps the `schema` it was made with: 1 for the search of 16 December 2026, which was made before there was a history |

## The PQ Key Registry

The [PQ Key Registry](https://github.com/solana-program/pq-key-registry) is a program in which the owner of an Ed25519 key can record a hash of post-quantum keys. Its README calls it a demo and says that nothing has been audited and that it has no fixed program address yet. The rules here are those of commit [`ebb7d73`](https://github.com/solana-program/pq-key-registry/tree/ebb7d735c98912594d6be158b09704afa50589ce) (`ebb7d735c98912594d6be158b09704afa50589ce`), read on 17 December 2026. They have to be checked again when the registry is deployed.

A registration is one account of 114 bytes at the program-derived address of the seeds `"registry"` and the key:

| Offset | Bytes | Field | Meaning |
|---|---|---|---|
| 0 | 1 | `account_version` | 1 when initialized |
| 1 | 1 | `bump` | Of the program-derived address |
| 2 | 32 | `wallet` | The Ed25519 key that registered |
| 34 | 32 | `root` | A hash over this key, the list of signature schemes and the post-quantum public keys |
| 66 | 16 | `lock_nonce` | Public part of the lock on later changes |
| 82 | 32 | `lock` | Hash of the secret that a later change has to show |

The account holds no date, no signature scheme, no public key and no number of keys. `app/scripts/pq-registry.mjs` decodes it and looks a key up by these rules, and the tests run them on made-up bytes:

- No account at the address, or one that the System Program owns: not registered. Anyone can send SOL to an address.
- An account of the registry with this length and version and the same key inside: registered.
- Anything else: not determined. This is stricter than the project's own tool, which treats an account with any other owner as not registered.

Nothing calls this code while the registry has no program address. The source holds 32 zero bytes in that place, which is the address of the System Program. An address derived from it looks valid and means nothing, so the code refuses it. An account under someone else's copy of the registry is no registration either: the address has to be the one the project itself publishes.

### Why a registration is not protection

- Solana does not check the registered keys today. The Ed25519 key still signs alone.
- The program accepts any 32 bytes that are not all zero. A registration shows that the Ed25519 key signed it, not that post-quantum keys stand behind it.
- The specification describes the use of these keys after a halt of the network, a new validator version and a restart, and leaves that part out of its scope. It has no feature gate and no cutoff on the chain.
- A program-derived address cannot register, and the vault of a multisig is one. Its members can, each for their own key.

What happens to a key without a registration is not settled. The specification calls it open once signatures can be forged: whoever forges one can register a root of their own for it, and only going back to an earlier snapshot undoes that. The Solana Foundation's [post of 3 December 2026](https://solana.com/news/solana-is-going-post-quantum) says that owners whose keys come from a seed could still prove ownership after a break of Ed25519, and that keys imported without a seed get a separate path. It does not say how the network would use such a proof. Anza's [post of 27 April 2026](https://www.anza.xyz/blog/securing-solana-against-a-powerful-quantum-adversary) describes one and names a condition: the network no longer accepts Ed25519 signatures.

The specification also says what a registered key would sign for after that restart: the runtime would treat the wallet as a signer, for every authority it holds. An address that a program derives would stay under that program.

## How a post-quantum signer would be recognised

On mainnet, no transaction is signed with a post-quantum key itself today. A post-quantum key acts through a program: an account program keeps the public key or a hash of it, a checker program verifies the signature, and the account program then signs for an address of its own. That address can be a member of a multisig. An example on devnet: in transaction `5pXBQhk4c8ZsUvhKvmGb2B6DNx9jvTVk5zL1FxLYgW512VGAZEBYMBvAnTuQaNoT57SUvHf9tbmwjhFBqFU2coMe` (9 December 2026), two addresses of an account program approved a Squads v4 proposal that upgraded a program. Read again on 16 December 2026, that multisig has one member, an Ed25519 key.

A program goes on the reviewed list in `app/src/lib/authority/pq.mjs`, which [Qanary Watch](../watch/README.md) reads too, when all of these are settled, with a source for each:

1. **The account program.** Its source is published and the deployed program was built from it.
2. **The account.** The member's address is off the curve and the program owns its account. The owner alone is not enough. The account must have a known length and a nonce that is not zero, because the same program can own accounts of another type, or an account nobody has finished.
3. **The checker.** The account names the program that checks its signatures, or the scheme. The same account program can also hold Ed25519 keys, so the scheme has to be read. A checker that returns without checking anything does not count, and neither does one whose source is not known.
4. **Who can upgrade both programs.** If one Ed25519 key can replace the account program or the checker, that is part of the answer.
5. **A signature since the last upgrade.** An upgrade can change the layout and leave older accounts unable to sign. A member counts as able to sign when it has signed after the last upgrade of both programs, and as "not seen" otherwise.

**The system address.** An account program can sign for a second address that derives from the account and holds no data. When that address is the member, reading it shows nothing, and it looks like any other empty program-derived address. The link can only be shown from the other side, by deriving the address from a known account: step 4 does this for the reviewed programs whose entry gives `systemBump`, the offset of the bump that derives the second address from the account's own address. For any other program, such a member is `other_address` and the answer is "not determined". In the devnet transaction above, both approving members were second addresses of this kind.

**Native keys.** [SIMD-0759](https://github.com/solana-foundation/solana-improvement-documents/blob/main/proposals/0759-typed-transaction-signers.md) proposes transactions that a post-quantum key signs itself, with no account program in between and so with nothing to review. The address of such a key derives from its public key, the scheme and a bump. It is off the curve and its account is an ordinary one of the System Program, so reading the account does not show it. The public key is on the chain only inside a transaction it signed. `app/src/lib/authority/typedSigner.mjs` takes it from there and derives the address again. When the result is the member's address, the member is a post-quantum key: nobody can find another key that gives the same address. The signature itself is not checked again, because the network accepted the transaction. The proposal is still an idea, and its format can change. The rule was tried on Edgenet, the public test cluster that runs it, and `npm test` repeats it on transactions recorded there.

The key behind an account can also change while the address stays, so a kind has to be read again with every read.

## What the read proves

- The members, the thresholds and the config authorities of these multisigs at `slot`, and the upgrade authorities at `atlas_slot`.
- That a member's address is a point on the Ed25519 curve, so a private key can sign for it.
- That no member is an account of a reviewed post-quantum account program or was seen signing as a native key. The list is empty and mainnet takes no native key today, so this says no more than the kinds do: when every member is an Ed25519 key, none of them is post-quantum.
- For a member that is the vault of another multisig: that it derives from that multisig, and what kinds its members are.

It does not prove who holds a key, how it is kept, whether it is still in use, or what a team plans.

## How to rerun it

From `app/`, with Node 22.18 or newer and the dependencies installed:

```bash
# Read the multisigs and their members again. Uses a public RPC endpoint and pauses between requests.
node scripts/pq-migration.mjs

# Check that the counts add up and agree with the Atlas.
npm test
```

It takes under a minute and about 20 requests. Each run adds one entry to `history`.

- When the script stops because a multisig changed, build the Atlas again as [docs/atlas.md](atlas.md) describes.
- When `app/src/components/PqChain.test.tsx` fails after a new read, an answer on the page has changed: rewrite the sentences in `app/src/copy.ts` to match.
- The script does not search for plans. After a new search, add it to `app/src/data/pq-plans.json` as "Adding a search" above says, and change the day and the rules in that section to match. When the Atlas lists other protocols than the last search looked for, a test fails: search again, then update the list in `app/src/data/pq-plans.test.ts`. When a page counts as a plan, or when a protocol was not searched, a test fails until the row's sentences say so.
- When the Atlas was built again, run this script too. A test fails until both files come from the same Atlas read.

## Limits

- It is a snapshot. A member, a threshold or an authority can change with one transaction.
- It covers the programs of the Atlas and their upgrade authorities, not token authorities, admin keys inside a program's state, or wallets.
- Behind a DAO or another program, no key is read. An upgrade authority that is itself a native post-quantum key or an address of a post-quantum account program would show as "not determined".
- An address off the curve without an account cannot be told apart from any other, unless step 4 shows what it is. It is never called post-quantum, and never called an Ed25519 key, and its multisig is counted as not determined.
- Step 4 finds a vault or an account only when one of the transactions it looks at holds it. A member whose multisig or account is in none of them stays not determined. Vaults of other multisig programs than Squads v3 and v4, and nesting deeper than one level, are not followed. A member one level down is given a kind from its own account only: a second address down there stays not determined.
- A post-quantum account program that nobody has reviewed is never counted, even when its accounts can be read. Its members are not determined.
- A native post-quantum key that has not signed a transaction yet cannot be seen, and neither can one whose signatures are all outside the transactions step 4 looks at. Until then its multisig is not determined.
- A config authority that is an address without a private key can change the members of a multisig too. The answers count the members that can approve today, and the page says in how many multisigs this is so.
- A post-quantum member does not change who pays the network fee. The fee payer signs with Ed25519.
