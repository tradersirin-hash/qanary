# Qanary Weekly and the protocol pages: method

[Qanary Weekly](https://qanary.xyz/weekly), the Solana Security Monitor, says what changed on the programs of the [Atlas](atlas.md) between two reads: which programs were redeployed, which upgrade authorities are new, which multisigs have other signers or settings, and which of these changes reach protocols that another team runs. It adds the dated news on Solana's move to post-quantum signatures. Each protocol of the Atlas also has a page of its own, such as [qanary.xyz/protocol/jupiter](https://qanary.xyz/protocol/jupiter), with its programs, who can upgrade them, its dependency map and its changes.

A change is not a security problem by itself. Teams redeploy programs and rotate signers as part of normal work. Neither page rates a protocol, a program or a change.

## Where the data comes from

Both pages read `app/src/data/history.json`. `app/scripts/history.mjs` writes it from `atlas.json` and reads nothing from the chain: how each fact is read stands in [docs/atlas.md](atlas.md). `atlas.json` knows its last two reads only. The history keeps one period per pair of reads, newest first, and a period starts where the one before it ended.

**A period**

| Field | Meaning |
|---|---|
| `from`, `from_slot`, `to`, `to_slot` | When the two reads began, and their slots |
| `protocols`, `programs` | How many the later read has |
| `programs_compared`, `multisigs_compared` | How many of them the earlier read has too. A program that is new on the list has nothing to compare |
| `signers_not_determined` | Multisigs whose transactions did not settle whether they have other signers |
| `redeployed` | Programs whose deploy slot moved: `program`, and the `date` and `slot` of the last deploy |
| `authorities` | Programs with a new upgrade authority: `program`, and who controlled it `before` and `now` |
| `multisigs` | Multisigs with other signers or settings: `multisig`, its `type`, the listed `programs` it can upgrade, `signers_changed`, how many were `added` and `removed`, and its counts `before` and `now` |

An issue of the Weekly is one entry of `app/src/data/weekly.json`: its `number`, its `slug` (the day it was published), the period it covers (`period_to`) and its `news`. The news are written by hand. Each entry has the date of its source and a link to it.

From the second issue on, an issue also has `pq`: which multisigs got or lost a post-quantum member in its period. `app/scripts/weekly-pq.mjs` writes it when the issue is drafted, from the reads of `app/src/data/pq.json` made with the Atlas reads the period starts and ends at ([docs/pq-migration.md](pq-migration.md) gives how a member is read). Stored in the issue, it does not change when later reads come.

| Field | Meaning |
|---|---|
| `read_at`, `before_read_at` | When the two PQ reads began. `before_read_at` is null when no PQ read was made with the earlier Atlas read |
| `comparable` | Both reads have the same schema and the same reviewed programs. Otherwise the method changed, and no multisig is shown as `added` or `removed` |
| `added`, `removed` | Multisigs in the list at both reads that got, or no longer have, a post-quantum member. Only where both reads are certain: comparable, and nothing left not determined on the side that matters |
| `entered`, `left` | Multisigs with a post-quantum member that came into the list, or went out of it with one |
| `not_shown` | Multisigs that gained or lost the answer "yes" where the two reads cannot show a change on the chain |
| `with_a_post_quantum_member`, `not_determined`, `total` | The counts of the later read |
| `reviewed_programs` | The post-quantum account programs the later read counted with. While it is empty, the issue says that no member can count as post-quantum yet |
| `keys_registered` | Keys in the PQ Key Registry; null while it has no program address |

**The feed.** The build writes [qanary.xyz/feed.xml](https://qanary.xyz/feed.xml), an RSS 2.0 feed with one entry per issue: its counts and its news, in the words of the page. `app/src/feed.ts` makes it from `weekly.json` and `history.json`, so a new issue is in the feed as soon as it is published. An issue has a day and no time, so its entry is dated 00:00 UTC of that day.

## What it does not show

- A program that was redeployed several times in a period counts once, with its last date.
- A change that was reversed between the two reads does not show.
- A new deploy slot does not prove that the code changed: extending the program's account moves the slot too.
- The list is a part of Solana's DeFi protocols, not all of them, and the admin keys a program keeps in its own state are not read.
- No signer is named. The file holds counts, and the addresses of programs, multisigs and upgrade authorities.
- A multisig whose answer moved between "yes" and "not determined" is never shown as having got or lost a post-quantum member, and neither is one that came into the list or went out of it.

## How to make an issue

Run these from `app/`. Step 1 is that of [docs/atlas.md](atlas.md#how-to-rerun-it), with the results of the last published read as `--before`.

```bash
# 1. Read the programs again, then build the Atlas from that read and the one before it.
node scripts/readiness.mjs --in ../docs/readiness/inputs-2026-12.json --out now.json
node scripts/atlas.mjs --inputs ../docs/readiness/inputs-2026-12.json --results now.json --before last.json

# 2. Add the period to the history.
node scripts/history.mjs

# 3. Add the issue to src/data/weekly.json, read the multisigs again, and write what changed in post-quantum members
#    into the issue. --before: atlas.json of the last published read.
node scripts/pq-migration.mjs
node scripts/weekly-pq.mjs --before last-atlas.json

# 4. Add the news to the issue by hand, then draw its link card.
node scripts/og-card.mjs

# 5. Print the texts of the posts about it. Nothing is sent.
node scripts/weekly-post.mjs

# 6. Check everything.
npm test
```
