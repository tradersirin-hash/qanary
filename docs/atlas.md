# The Atlas: method, fields and how to rerun it

The [Atlas page](https://qanary.xyz/atlas) shows which programs several Solana protocols rely on, who can change those programs, and how many signer keys sit on more than one of the multisigs behind them. This document says how each fact is read and what each field of the data means. It holds no figures: those are on the page, and they change with every read.

Sharing a program or a signer is normal practice and not a flaw. Who can change each program is read from the chain. Which protocol runs or uses which program comes from a list Qanary compiled from documentation and repositories, with a source for each entry. The Atlas does not rate any protocol, program or multisig.

## Where the data comes from

Everything on the page comes from one file, `app/src/data/atlas.json`. `app/scripts/atlas.mjs` writes it from three inputs:

- **The census list**, [`docs/readiness/inputs-2026-11.json`](readiness/inputs-2026-11.json): the protocols (the largest DeFi protocols by Solana TVL on DefiLlama when the list was made, without centralized exchanges and chain-level entries), the programs each one runs (`program_ids`) and the programs of other teams that hold or move its funds (`uses_programs`), each with its role and a source.
- **The read the page shows**: the output of `app/scripts/readiness.mjs` for that list. The script reads each program's upgrade authority and looks for the controller behind it.
- **An earlier read**: an output of the same script for the same list, to say what changed since.

All reads are read-only requests to public Solana RPC endpoints. No transaction is built or sent.

## Method

1. **Programs and protocols.** A protocol relies on a program when the census list has it under that protocol, as its own or as another team's. A program is shared when more than one protocol of the list has it. Most labels are the start of the role in the list; a few are written by hand and are listed in the script. So are the notes on a protocol, which say what the list does not: a new name, or a program that came after it.
2. **Who can upgrade a program.** The upgrade authority is read from the program's own account. Most authorities are program-derived addresses, which have no private key. Their controller counts as `derived` when the address derives again from a multisig or governance account that was read. When only past transactions show which program signed for the address, the controller is `inferred`, and the page marks it "inferred, not confirmed".
3. **Approvals and time lock.** The script reads every multisig and governance account again. It stops without writing anything when an account no longer derives the authority, or when its threshold, members, time lock or config authority differ from the read it was given.
4. **Signer keys.** The members of those multisigs are compared in memory. The file holds counts and the number of keys two multisigs have in common. It names no signer key. One team often runs several multisigs with the same signers, so the keys that sit on more than one are split: those whose multisigs all act for one protocol, and those whose multisigs act for different ones. A multisig acts for the protocols that run one of its programs; when none of the listed protocols does, it counts for itself.
5. **What changed.** A program counts as redeployed when the deploy slot in its ProgramData account moved, and has a new authority when that address differs. Two multisigs can have the same counts and different members, so `app/scripts/atlas-signers.mjs` reads the multisig's change index and its transactions since the earlier read. What they do not settle is "not determined", never "the same".
6. **Deploy dates.** The date of a program's last deploy slot comes from `getBlockTime`.

The same run writes `app/src/data/controllers.json`: program-derived authority to the controller account it derives from. Scan uses it as a hint on where to look. It still reads the account and derives the address before it names a controller, so a stale entry cannot give a wrong answer.

## Fields of `atlas.json`

The types are in `app/src/data/atlas.ts`.

| Field | Meaning |
|---|---|
| `read_at`, `slot` | When the read began, and its slot |
| `before_read_at`, `before_slot` | The same for the earlier read |
| `members_slot` | The lowest slot at which the multisig and governance accounts were read again for their members |
| `totals` | The counts the page shows. A test computes each of them again from the rows |
| `signer_key_spread` | How many signer keys sit on one multisig, on two, and so on (`groups`, `keys`), and for how many of them those multisigs all act for one protocol (`within_one_protocol`) |
| `protocols` | One entry per protocol, in alphabetical order |
| `programs` | One entry per program |
| `groups` | One entry per multisig or governance account that can upgrade a listed program |

**A protocol**

| Field | Meaning |
|---|---|
| `name`, `slug`, `category` | From the census list. The slug is the id of its entry on the page, so `/atlas#<slug>` opens it. The page does not show the category, which describes one product of a protocol and not all of it |
| `programs` | `id` and `relation`: `own` when the protocol's team runs the program, `uses` when another team does |
| `note` | Written by hand: a `text` on what the list does not say, and the `program` it is about, or null. Null without a note |

**A program**

| Field | Meaning |
|---|---|
| `id`, `label` | Its address and a short name |
| `authority` | The upgrade authority; null when nobody can upgrade the program |
| `control` | Who is behind the authority, below |
| `last_deploy_slot`, `last_deploy_date` | The slot in its ProgramData account and that slot's date in UTC; null when not known |
| `changes` | Since the earlier read: `redeployed`, and `authority` with the address and control it had `before`. Null when the earlier read does not have the program |

**`control`**

| Field | Meaning |
|---|---|
| `kind` | `squads_v4`, `squads_v3` or `coral` (multisigs), `governance` (an SPL Governance account), `program` (another program signs), `key` (one Ed25519 key), `none` (nobody) |
| `group` | The multisig or governance account, an `address` in `groups` |
| `controller_program` | For `program`: the program that signs |
| `threshold`, `voters`, `members` | `threshold` of `voters` must approve. A Squads v4 multisig can have members who cannot vote. Null when the kind has no such count |
| `time_lock_seconds` | 0: a Squads v4 multisig without a time lock. Null: Squads v3 and Coral cannot hold one, and for `key` and `none` there is no multisig to hold one; for `governance` and `program` it was not determined, which is not the same as none |
| `config_authority_kind` | The kind of an address that can change a Squads v4 multisig without a vote of its members: `single_key`, `pda`, or `burned` when no key can sign for it. Null without one |
| `config_authority_control` | Who signs for a config authority of kind `pda`, when it derives from an account that was read: `governance` (an SPL Governance account, where a proposal has to pass) or `multisig`. Null when that was not determined, and for the other kinds |
| `evidence` | `derived` or `inferred`. Null for `key` and `none`, where the program's own account holds the whole answer |

**A group** has the same counts, and:

| Field | Meaning |
|---|---|
| `address`, `type` | The account and its kind |
| `ed25519_keys` | How many of its members are Ed25519 keys |
| `programs` | The listed programs it can upgrade |
| `shared_keys` | The other groups that hold some of the same signer keys, with the number of `keys` |
| `before` | Its counts in the earlier read; null when it controlled no listed program then, and for a governance account, which has no such counts |
| `signers_changed`, `signers_added`, `signers_removed` | Whether its signer keys changed since, and by how many; null when not determined |

## "Check on chain now"

The button on a card runs Scan's read of that program in your browser, against the RPC the site uses, and compares the upgrade authority, the slot of the last deploy, the approvals, the number of members, the time lock and the kind of config authority with the snapshot. It shows the slot and time of the read. It does not compare which keys sign, because the file names none: a multisig that replaced one signer with another still matches, and the result says so. A read that takes longer than 20 seconds ends as "could not read".

## "Follow in Telegram"

Each protocol's entry can show a button that opens Telegram, where the Qanary Watch bot then follows the protocol's programs and stake pools. It is off while `WATCH_BOT` in `app/src/lib/links.ts` is null: the page then shows neither the button nor a word about it. To turn it on, in this order:

1. Bring Watch up with the [setup](../watch/README.md#setup), and check that it answers and that a tick runs every minute.
2. Decide on the daily total of all chats: `ONBOARDING_PER_DAY` in `watch/wrangler.toml` lets them send 300 `/watch` and `/follow` a day together, and after that every chat gets "Watch is at capacity today".
3. Send `/open` from the admin chat. Until then the bot answers `/follow` with "Watch is in a closed beta".
4. Change the texts that say Watch is closed or not running, each with the test that holds it: `roadWatchBody` and the label of its card on the Roadmap page (`app/src/copy.test.ts`), and the lines about Watch in `README.md` and at the top of `watch/README.md` (`app/src/docWording.test.ts`).
5. Set `WATCH_BOT` to the bot's username without @, and take out the line of `app/src/copy.test.ts` that expects null.
6. Deploy the site, and follow one protocol through its button.

The text under the button says how many programs, stake pools and controlling multisigs a follow covers, each address counted once. A note above the entries says how many addresses one chat can follow. These counts come from `app/src/data/follow.json` and not from `atlas.json`. The stake pools are in the census list, but the page has no row for them or for a multisig that is behind a pool alone: `/list <protocol>` in the bot shows both. A program that no key can upgrade is not counted. [watch/README.md](../watch/README.md#protocols) says what a follow covers and what it does not.

## How to rerun it

From `app/`, with Node 22.18 or newer and the dependencies installed:

```bash
# 1. Read the programs again. This uses public RPC endpoints and pauses between requests.
node scripts/readiness.mjs --in ../docs/readiness/inputs-2026-11.json --out <now.json>

# 2. Build the page's data from that read and an earlier one of the same list.
node scripts/atlas.mjs --inputs ../docs/readiness/inputs-2026-11.json --results <now.json> --before <earlier.json>

# 3. Draw the image of the page's link card again (public/og-atlas.png). It shows a figure of the new data.
node scripts/og-card.mjs

# 4. Read the multisigs again for the migration page (/qday), which describes the same list: docs/pq-migration.md.
node scripts/pq-migration.mjs

# 5. Read who manages the listed stake pools (a public RPC endpoint again), then write the list behind /follow in Watch
#    and its counts for the site: watch/README.md#protocols.
node ../watch/scripts/read-pools.mjs
node ../watch/scripts/build-follow-list.mjs

# 6. Check that the rows, the counts and the totals agree, and that the image was drawn from the current figure.
npm test
node --test "../watch/test/**/*.test.mjs"
```

Keep the outputs of `readiness.mjs` outside the repository: you need the latest one as `--before` for the next read. If `atlas.mjs` stops because a multisig differs from the results, it changed between the two steps; run `readiness.mjs` again.

When the list of protocols has changed, search for published plans again: [docs/pq-migration.md](pq-migration.md#how-published-plans-are-searched-for).

`og-card.mjs` draws the card in headless Microsoft Edge on Windows, with the fonts of the site from Google Fonts; `--browser <file>` names another Chromium browser. The words on the image and its alt text are in `app/src/pageCards.ts` and take their figure from `atlas.json`. The script stores the alt text in the PNG, and a test fails when it differs from the current one. Look at the image before you commit it.

## Limits

- It is a snapshot. Authorities, signers and time locks can change at any time. The signer keys are read after the rest, at or after `members_slot`.
- It covers the protocols of the census list, not all of Solana, and the programs that hold or move their funds, not every integration or oracle.
- The admin keys a program keeps in its own state are not read.
- The same key on two multisigs shows one key, not who holds it. One person may hold several keys, and one team may run several multisigs.
- A signer key is any member of a multisig, with or without the permission to vote. That is why a multisig can have more signer keys than members who approve.
- Extending a program's account moves its deploy slot too, so "redeployed" does not prove that the code changed.
- An inferred controller signed for the authority in past transactions. Nothing read confirms that it controls the authority.

Related work: [solgov.xyz](https://solgov.xyz) lists governance and dependencies for more protocols.
