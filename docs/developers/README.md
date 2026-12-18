# Qanary data for developers

Qanary's Atlas records who can upgrade the programs that 50 large Solana DeFi protocols run or rely on. For each program it gives the upgrade authority, the multisig, DAO or key behind it, how many approvals an upgrade needs, the time lock, and what changed since the read before. Wallets, explorers and DeFi apps can show these facts where their users meet a program: before signing a transaction, or on a program's page.

There is no API. The data is one JSON file in Qanary's public repository, under the Apache-2.0 license. You download it, keep a copy and look programs up in it. No key, no account and no request per user are needed.

This guide covers the file, its fields, how to show each fact, the badge, how to check a fact against the chain, and what the data does not say. Every example runs as it is, with Node 22.18 or newer and no packages.

## Contents

1. [Quick start](#quick-start)
2. [The file](#the-file)
3. [Field reference](#field-reference)
4. [Showing who can upgrade a program](#showing-who-can-upgrade-a-program)
5. [In a wallet](#in-a-wallet)
6. [In an explorer](#in-an-explorer)
7. [Qanary Badge](#qanary-badge)
8. [Unknown, missing and not covered](#unknown-missing-and-not-covered)
9. [Freshness](#freshness)
10. [Checking a fact against the chain](#checking-a-fact-against-the-chain)
11. [End to end: SanctumSpl](#end-to-end-sanctumspl)
12. [Limits](#limits)
13. [License and attribution](#license-and-attribution)
14. [Files in this folder](#files-in-this-folder)

## Quick start

You need Node 22.18 or newer, which runs TypeScript files as they are. On Node 22.6 to 22.17, add `--experimental-strip-types`. Any other TypeScript setup works too: the examples use `fetch` and nothing else.

```bash
git clone https://github.com/tradersirin-hash/qanary.git
cd qanary/docs/developers/examples
node quickstart.ts                                              # SanctumSpl
node quickstart.ts PERPHjGBqRHArX4DySjwM6UJHiR3sWAatqfdBS2qQJu  # Jupiter Perpetuals
```

`quickstart.ts` holds everything it needs:

```ts
// Who can upgrade a Solana program, from the Qanary Atlas: one JSON file, no API key, no dependencies.
// Run with Node 22.18 or newer: node quickstart.ts [program id]
const ATLAS_URL = 'https://raw.githubusercontent.com/tradersirin-hash/qanary/main/app/src/data/atlas.json';
const id = process.argv[2] ?? 'SP12tWFxD9oJsVWNavTTBZvMbA6gkAmxtVgxdqvyvhY'; // SanctumSpl

type Control = { kind: string; group: string | null; threshold: number | null; voters: number | null; time_lock_seconds: number | null };
type Program = { id: string; label: string; authority: string | null; control: Control; last_deploy_date: string | null };

const res = await fetch(ATLAS_URL);
if (!res.ok) throw new Error(`HTTP ${res.status}`);
const atlas = (await res.json()) as { read_at: string; programs: Program[] };
const program = atlas.programs.find((p) => p.id === id);

if (!program) {
  console.log(`${id} is not in the Atlas read at ${atlas.read_at}. Scan reads any address: https://qanary.xyz/#a=${id}`);
} else {
  const c = program.control;
  const lock =
    c.time_lock_seconds !== null ? (c.time_lock_seconds > 0 ? `${c.time_lock_seconds} s` : 'none')
    : c.kind === 'squads_v3' || c.kind === 'coral' ? 'none: this kind of multisig cannot hold one'
    : c.kind === 'key' || c.kind === 'none' ? 'no approval step'
    : 'not determined';
  const approvals =
    c.threshold !== null ? `${c.threshold} of ${c.voters} must approve`
    : c.kind === 'governance' ? 'a proposal must pass'
    : c.kind === 'key' ? 'this key signs alone'
    : c.kind === 'none' ? 'no key can upgrade the code'
    : 'not determined';
  console.log(program.label);
  console.log(`  upgrade authority: ${program.authority ?? 'none: nobody can upgrade it'}`);
  console.log(`  controlled by:     ${c.kind}${c.group ? ` ${c.group}` : ''}`);
  console.log(`  approvals:         ${approvals}`);
  console.log(`  time lock:         ${lock}`);
  console.log(`  last deploy:       ${program.last_deploy_date ?? 'not known'}`);
  console.log(`  read at:           ${atlas.read_at}`);
}
```

With the file of the read of 17 December 2026, the first command prints:

```text
SanctumSpl stake pool program
  upgrade authority: 47SND7bGKvNXrqfP1bjsLCbwTgZhFBzAgmZ42QSkRScz
  controlled by:     squads_v3 AApfiPZgV5MoPU691GwhdDhq5sKEMMH1Uh8S4Z9xvP6b
  approvals:         6 of 11 must approve
  time lock:         none: this kind of multisig cannot hold one
  last deploy:       2026-11-16
  read at:           2026-12-17T18:10:30.421Z
```

A program the file does not have prints a line that says so, with a link to Scan, which reads any address on chain.

## The file

| | |
|---|---|
| URL | `https://raw.githubusercontent.com/tradersirin-hash/qanary/main/app/src/data/atlas.json` |
| A fixed version | Put a commit hash in place of `main`: `.../tradersirin-hash/qanary/<commit>/app/src/data/atlas.json` |
| Size | About 120 KB |
| Served with | `ETag`, `Cache-Control: max-age=300` and `Access-Control-Allow-Origin: *`, so a conditional request (`If-None-Match`) returns 304 when nothing changed |
| Types | [`examples/atlas.ts`](examples/atlas.ts), which follows [`app/src/data/atlas.ts`](../../app/src/data/atlas.ts) |
| How each fact is read | [docs/atlas.md](../atlas.md) |

[qanary.xyz](https://qanary.xyz) is built from the same file on the same branch, so the site and the file show the same read.

The file has four parts:

- **When it was read**: `read_at` and `slot`, and the same for the read it is compared with.
- **`protocols`**: one entry per protocol, with the programs it runs (`relation: "own"`) and those another team runs that it relies on (`relation: "uses"`).
- **`programs`**: one entry per program, with its upgrade authority and who is behind it (`control`).
- **`groups`**: one entry per multisig or DAO that can upgrade a listed program.

They join on addresses:

```text
protocols[].programs[].id  ──>  programs[].id
programs[].control.group   ──>  groups[].address
groups[].programs[]        ──>  programs[].id
groups[].shared_keys[].group ──> groups[].address
```

Which program belongs to which protocol comes from a list compiled from each protocol's documentation and repositories, with a source for every entry: [docs/readiness/inputs-2026-12.json](../readiness/inputs-2026-12.json). Everything else is read from the chain with read-only requests.

## Field reference

Every field of the file, as of the read of 17 December 2026. "Null" says what a null value means; a field without that note is never null.

### Top level

| Field | Type | Meaning |
|---|---|---|
| `read_at` | string, ISO 8601 | When the read began |
| `slot` | number | The slot of the read |
| `before_read_at` | string, ISO 8601 | When the read it is compared with began |
| `before_slot` | number | Its slot |
| `members_slot` | number | The lowest slot at which the multisig and governance accounts were read again for their members |
| `totals` | object | The counts the Atlas page shows, below |
| `signer_key_spread` | array | How many signer keys sit on one multisig, on two, and so on |
| `protocols` | array | One entry per protocol, in alphabetical order |
| `programs` | array | One entry per program |
| `groups` | array | One entry per multisig or governance account that can upgrade a listed program |

### `totals`

Counts over the whole file. A test in the repository computes each one again from the rows.

| Field | Meaning |
|---|---|
| `protocols` | Protocols in the file |
| `programs` | Programs in the file |
| `protocols_using_another_teams_program` | Protocols that rely on at least one program another team runs |
| `programs_used_by_several_protocols` | Programs that more than one protocol runs or relies on |
| `protocols_on_those_programs` | Protocols that run or rely on one of those programs |
| `groups` | Entries in `groups` |
| `signer_keys` | Distinct signer keys across all multisigs |
| `signer_keys_ed25519` | Of those, the Ed25519 keys |
| `signer_keys_on_several_groups` | Signer keys that sit on more than one multisig |
| `signer_keys_across_protocols` | Of those, the keys on multisigs that act for different protocols |
| `programs_redeployed` | Programs whose deploy slot moved since the earlier read |
| `programs_with_a_new_authority` | Programs whose upgrade authority changed since the earlier read |
| `groups_with_changed_signers` | Multisigs whose signer keys changed since the earlier read |

### `signer_key_spread[]`

| Field | Type | Meaning |
|---|---|---|
| `groups` | number | A number of multisigs |
| `keys` | number | How many signer keys sit on exactly that many |
| `within_one_protocol` | number | Of those keys, how many sit only on multisigs that act for one protocol |

### `protocols[]`

| Field | Type | Meaning |
|---|---|---|
| `name` | string | The protocol's name |
| `slug` | string | Its id: a-z, 0-9 and hyphens. `https://qanary.xyz/protocol/<slug>` is its page |
| `category` | string | From the source list. It describes one product of the protocol, not all of it |
| `programs` | array | The programs it runs or relies on: `id` (a program address) and `relation` |
| `programs[].relation` | `"own"` or `"uses"` | `own`: the protocol's team runs the program. `uses`: another team does |
| `note` | object or null | Written by hand: a `text` on what the list does not say, and the `program` it is about, or null. Null without a note |

### `programs[]`

| Field | Type | Meaning |
|---|---|---|
| `id` | string | The program address |
| `label` | string | A short name |
| `authority` | string or null | The upgrade authority. Null: nobody can upgrade the program |
| `control` | object | Who is behind the authority, below |
| `last_deploy_slot` | number or null | The slot in its ProgramData account. Null: not known |
| `last_deploy_date` | string or null | That slot's date in UTC, `YYYY-MM-DD`. Null: not known |
| `changes` | object or null | Since the earlier read. Null: the earlier read does not have the program, so nothing can be compared |
| `changes.redeployed` | boolean | The deploy slot moved. Extending a program's account moves it too, so this does not prove that the code changed |
| `changes.authority` | object or null | Null: the authority did not change. Otherwise the authority it had `before` (null if none) and its `control` then |

### `programs[].control`

| Field | Type | Meaning |
|---|---|---|
| `kind` | string | `squads_v4`, `squads_v3`, `coral` (multisigs), `governance` (an SPL Governance DAO), `program` (another program signs), `key` (one Ed25519 key), `none` (nobody) |
| `group` | string or null | The multisig or governance account, an `address` in `groups`. Null for `program`, `key` and `none` |
| `controller_program` | string or null | For `program`: the program that signs as the authority. Null for every other kind |
| `threshold` | number or null | How many must approve. Null: the kind has no such count, or it was not determined |
| `voters` | number or null | How many members can vote |
| `members` | number or null | How many members there are. On a Squads v4 multisig some members may be unable to vote, so `members` can be larger than `voters` |
| `time_lock_seconds` | number or null | How long an approved upgrade waits. 0: a Squads v4 multisig without a time lock. Null: see [the table below](#showing-who-can-upgrade-a-program); for `governance` and `program` it means not determined, never none |
| `config_authority_kind` | string or null | An address that can change a Squads v4 multisig without a vote of its members: `single_key`, `pda` (a program-derived address), or `burned` (no key can sign for it). Null: there is none |
| `config_authority_control` | string or null | For `pda`: `governance` or `multisig`, when the address derives from an account that was read. Null: not determined, and for the other kinds |
| `evidence` | string or null | `derived`: the controller's account was read and the authority derives from it again. `inferred`: only past transactions show the controller, and nothing read confirms it. Null for `key` and `none`, where the program's own account holds the whole answer |

### `groups[]`

A group has `threshold`, `voters`, `members`, `time_lock_seconds` and `config_authority_kind` as in `control`, and:

| Field | Type | Meaning |
|---|---|---|
| `address` | string | The multisig or governance account |
| `type` | string | `squads_v4`, `squads_v3`, `coral` or `governance` |
| `ed25519_keys` | number or null | How many of its members are Ed25519 keys. Null for a governance account |
| `signer_fingerprint` | string or null | SHA-256, in hex, over its members' addresses, each once, sorted by character code, with a line feed after each. It stands for the set and names no key. Null for a governance account, which has no member list |
| `programs` | string[] | The listed programs it can upgrade |
| `shared_keys` | array | The other groups that hold some of the same signer keys: `group` (an address) and the number of `keys`, most first |
| `before` | object or null | Its counts in the earlier read. Null: it controlled no listed program then, and for a governance account |
| `signers_changed` | boolean or null | Whether its signer keys changed since the earlier read. Null: not determined |
| `signers_added` | number or null | How many keys were added since. Null: not known |
| `signers_removed` | number or null | How many keys were removed since. Null: not known |

## Showing who can upgrade a program

[`examples/describe.ts`](examples/describe.ts) turns an entry into sentences, in the words qanary.xyz uses. One program can be described in three facts: who can upgrade it, how long an approved upgrade waits, and who can change the multisig itself.

| `kind` | Who can upgrade it | Time lock |
|---|---|---|
| `squads_v4` | Squads v4 multisig: 4 of 8 must approve (when `members` > `voters`: "; 2 members cannot vote") | `24 h time lock`, or `No time lock` when 0 |
| `squads_v3` | Squads v3 multisig: 6 of 11 must approve | No time lock: this kind of multisig cannot hold one |
| `coral` | Coral multisig: 6 of 13 must approve | No time lock: this kind of multisig cannot hold one |
| `governance` | DAO (SPL Governance): a proposal must pass | Time lock not determined |
| `program` | Another program signs as the upgrade authority; approvals not determined | Time lock not determined |
| `key` | One Ed25519 key: this key signs alone | Nothing to show: there is no approval step |
| `none` | Nobody: no key can upgrade the code | Nothing to show |

A Squads v4 multisig can have a config authority, an address that changes its members, threshold and time lock without a vote of its members:

| `config_authority_kind` | `config_authority_control` | What to say |
|---|---|---|
| null | | None: only a vote of its members changes the multisig |
| `single_key` | | One more Ed25519 key, its config authority, can change the members, threshold and time lock without a vote of its members |
| `pda` | `governance` | A DAO is its config authority: a proposal that passes there can change the members, threshold and time lock |
| `pda` | `multisig` | Another multisig is its config authority: an approved transaction there can change them |
| `pda` | null | A program-derived address can change them; who controls that address was not determined |
| `burned` | | No key can sign for its config authority, so its members, threshold and time lock cannot change |

When `evidence` is `inferred`, say so next to the controller: "inferred, not confirmed".

**How to word it.** The Atlas states facts and rates nothing. An integration that shows them should keep it that way:

- Show who can upgrade the program and how, and nothing on top: no score, no traffic-light colour, and no verdict on whether the program can be trusted.
- Most programs can be upgraded by design. An upgrade authority is not a flaw, and a time lock or a high threshold is not a guarantee.
- Keep the date of the read with every fact: "Read 17 December 2026".
- Do not present Qanary data as an audit, a certification or an endorsement by Qanary or anyone else.

## In a wallet

Before a user signs, a wallet can say who can change each program the transaction calls. [`walletNotice`](examples/describe.ts) gives the lines:

```ts
import { loadAtlas } from './atlas.ts';
import { walletNotice } from './describe.ts';

const atlas = await loadAtlas(); // once, then from your cache
const lines = walletNotice(atlas, transactionProgramIds); // the program ids of the transaction's instructions
```

For a transaction that calls SanctumSpl and the System Program:

```text
SanctumSpl stake pool program
  Who can change it: Squads v3 multisig: 6 of 11 must approve.
  No time lock: this kind of multisig cannot hold one.
  Redeployed since 7 November 2026.
Source: Qanary Atlas, read 17 December 2026. Not a rating or an audit.
```

The System Program is not in the Atlas, so it gets no line.

- **Look up locally.** Keep a copy of the file on your side and look programs up in memory. Then no request leaves the wallet when a user signs, and neither Qanary nor GitHub learns which transactions anyone makes.
- **Which programs.** The program ids of the transaction's top-level instructions. If the wallet simulates the transaction, it can add the programs of inner instructions.
- **A program the Atlas does not have gets no line**, not a warning. The Atlas covers the programs of 50 protocols, not all of Solana.
- **Link to the details**: the protocol's page, or Scan for a program that no listed protocol runs. See [Links](#links).
- **Do not block signing** on these facts alone. They describe who can change a program, not whether anyone will.

## In an explorer

On a program's page, [`explorerRows`](examples/describe.ts) gives label and value pairs for a panel:

```text
Upgrade authority      47SND7bGKvNXrqfP1bjsLCbwTgZhFBzAgmZ42QSkRScz
Controlled by          Squads v3 multisig AApfiPZgV5MoPU691GwhdDhq5sKEMMH1Uh8S4Z9xvP6b
Who can upgrade it     Squads v3 multisig: 6 of 11 must approve
Time lock              No time lock: this kind of multisig cannot hold one
Last deploy            16 November 2026
Since the earlier read Redeployed since 7 November 2026.
Run by                 Sanctum
Also relied on by      7 protocols: Bybit Staked SOL (bbSOL), DFDV Staked SOL (dfdvSOL), Drift, Forward Industries SOL (fwdSOL), Gate (GTSOL), Helius Staked SOL (hSOL), Japan Staked SOL (japanSOL)
Read                   17 December 2026, slot 482,701,144
Source                 https://qanary.xyz/protocol/sanctum
```

On a multisig's page, the entry in `groups` gives the listed programs it can upgrade (`programs`), its counts, how many members are Ed25519 keys (`ed25519_keys`), how many signer keys it shares with other multisigs (`shared_keys`) and whether its signers changed since the earlier read (`signers_changed`).

### Links

| Page | URL |
|---|---|
| A protocol: its programs, who can upgrade them, what changed | `https://qanary.xyz/protocol/<slug>` |
| The protocol's entry on the Atlas page | `https://qanary.xyz/atlas#<slug>` |
| Scan: reads any address on chain, in the visitor's browser | `https://qanary.xyz/#a=<address>` |
| Qanary Watch: a Telegram message when one program, multisig, mint or stake pool changes | `https://t.me/QanaryWatchBot?start=w_<address>` |
| Qanary Watch: follow a protocol's programs, stake pools and the multisigs behind them | `https://t.me/QanaryWatchBot?start=p_<slug>` |

The Scan link keeps the address after `#`, so the browser does not send it to qanary.xyz. Qanary Watch is in closed beta: a chat without access is told how to ask for it. Watching one program sends a message when it is redeployed or its upgrade authority changes; following a protocol also covers its other programs, its stake pools and their multisigs. A program that nobody can upgrade has nothing to watch.

## Qanary Badge

A badge shows one fact from the Atlas in a README or on a web page: who can upgrade a protocol's programs, and the date of the read, linked to the protocol's page. It is an SVG file that qanary.xyz serves for each protocol of the Atlas; nothing is computed when it is requested. [qanary.xyz/developers](https://qanary.xyz/developers) shows the badge of each protocol and gives its code to copy.

| Design | For | Address |
|---|---|---|
| Shield | A README: one line, 20 px high | `https://qanary.xyz/badge/shield/<slug>.svg` |
| Compact shield | A narrow screen: the shield's words on two lines, narrow enough for a 320 px phone | `https://qanary.xyz/badge/compact/<slug>.svg` |
| Card | A web page: 320 px wide, on as many lines as it takes | `https://qanary.xyz/badge/card/<slug>.svg` |

The slug is the protocol's `slug`. Each address has three files: `<slug>.svg` follows the reader's system theme, with its two sets of colours in a `<style>`, and `<slug>-light.svg` and `<slug>-dark.svg` have fixed colours.

In a README, use the HTML. It follows GitHub's own light or dark theme, and its first two `<source>` elements ask for the compact shield on a screen up to 480 px wide:

```html
<a href="https://qanary.xyz/protocol/sanctum">
  <picture>
    <source media="(max-width: 480px) and (prefers-color-scheme: dark)" srcset="https://qanary.xyz/badge/compact/sanctum-dark.svg">
    <source media="(max-width: 480px)" srcset="https://qanary.xyz/badge/compact/sanctum-light.svg">
    <source media="(prefers-color-scheme: dark)" srcset="https://qanary.xyz/badge/shield/sanctum-dark.svg">
    <img src="https://qanary.xyz/badge/shield/sanctum-light.svg" alt="Qanary Atlas badge for Sanctum: who can upgrade the programs it runs on, and the date of the read" style="max-width:100%;height:auto">
  </picture>
</a>
```

A browser follows the width query on a web page. GitHub documents `<picture>` only for its light and dark themes, but on 18 December 2026 a preview of this HTML in a GitHub comment kept all three `media` queries, loaded the files through GitHub's image proxy and showed the compact shield in a frame 375 px wide. It is not tried yet in a README file or in the GitHub mobile app. Where the switch does not happen, the HTML shows the one-line shield, scaled down to the width of the screen. The `<img>` has no width or height of its own: GitHub drops the `style` but would keep a height, and draw the two-line compact shield at the shield's height. The Markdown is shorter, but it cannot switch to the compact shield, and its colours follow the reader's system theme rather than GitHub's:

```md
[![Qanary Atlas badge for Sanctum: who can upgrade the programs it runs on, and the date of the read](https://qanary.xyz/badge/shield/sanctum.svg)](https://qanary.xyz/protocol/sanctum)
```

What a badge says:

- **Who can upgrade the protocol's own programs**: the approvals of a single multisig ("6 of 11"), a DAO vote, one key, another program, or that they are not upgradeable; with several controllers, how many. The card adds the kind of controller, the time lock and how many programs cannot be upgraded.
- **Its own programs, not those it relies on.** The card names the programs of other teams that a protocol relies on as not counted. A protocol that runs no program of its own, such as a liquid staking token on another team's stake pool program, has a badge that says "Relies on" and names that program.
- **"Inferred"**, in every design, for a controller that was inferred from past transactions rather than read from an account.
- **"as of" and the date of the read.** Each new read writes the files again at the same addresses. Until then a badge stays true as dated, however long that takes.
- **No date and no number in the alternative text**, so the code you copy stays true when the badge changes. The SVG's title holds the whole fact, with its date.
- **A protocol that leaves the Atlas** keeps a badge at its address that says it is not in the current Atlas, and its page on qanary.xyz says so too. Any other name under `/badge/` gets the same neutral badge rather than an error.

A badge states a fact. It does not call a protocol verified, safe or certified, and its yellow is Qanary's mark, not a colour for good or bad. The files are sent with `Cache-Control: public, max-age=3600` and `Cross-Origin-Resource-Policy: cross-origin`, so another site can show them, and with a Content-Security-Policy that allows nothing but their own styles. [`app/src/badge/badge.ts`](../../app/src/badge/badge.ts) writes them when the site is built.

## Unknown, missing and not covered

"Not determined" is never "none", and never "the same". Say what is not known in so many words.

| Situation | What it means | What to show |
|---|---|---|
| The program is not in the file | The Atlas does not cover it | Nothing, or "Not in the Qanary Atlas" with a Scan link. Never "unknown risk" |
| `authority` is null, `kind` is `none` | Nobody can upgrade the program | "Nobody: no key can upgrade the code" |
| `threshold` or `voters` is null on a multisig | Not determined | "Approvals not determined" |
| `time_lock_seconds` is null | Depends on `kind`: none possible for `squads_v3` and `coral`, not determined for `governance` and `program`, nothing to wait for with `key` and `none` | See [the table above](#showing-who-can-upgrade-a-program) |
| `evidence` is `inferred` | Past transactions show the controller; nothing read confirms it | "Inferred, not confirmed" next to the controller |
| `config_authority_kind` is `pda`, `config_authority_control` is null | Who controls the config authority was not determined | "Who controls that address was not determined" |
| `last_deploy_slot` or `last_deploy_date` is null | Not known | "Last deploy: not known" |
| `changes` is null | The earlier read does not have the program | Nothing about changes. Not "unchanged" |
| `signers_changed`, `signers_added` or `signers_removed` is null | Not determined | Nothing, or "not determined". Not "unchanged" |
| `before` is null on a group | It controlled no listed program in the earlier read | Nothing about changes |
| `ed25519_keys` or `signer_fingerprint` is null | A governance account, which has no member list | Nothing |

## Freshness

The file is a snapshot. It describes the chain at `slot`, and an authority, a threshold or a time lock can change at any time after it. Reads are made by hand and published on the main branch; there is no fixed schedule. Each new read replaces the file, and `read_at` says when it was taken.

- **Show the date** with the facts: "Read 17 December 2026". When the read is old for your use, say so, and offer a check on chain (next section) or a link to Scan.
- **Fetch on your side**, not from each user's browser. Once a day is plenty. Send the last `ETag` in `If-None-Match`: the answer is 304 when the file did not change.
- **For changes as they happen**, read the chain yourself, or follow the program in Qanary Watch.

## Checking a fact against the chain

[`examples/verify.ts`](examples/verify.ts) reads the chain now and compares it with an entry. It makes three read-only `getAccountInfo` calls: the program, its ProgramData account (45 bytes) and, for a Squads v4 or v3 multisig, the multisig account.

```ts
import { loadAtlas } from './atlas.ts';
import { verifyProgram } from './verify.ts';

const atlas = await loadAtlas();
const result = await verifyProgram(atlas, 'SP12tWFxD9oJsVWNavTTBZvMbA6gkAmxtVgxdqvyvhY', 'https://your-rpc.example');
// result.checks: { field, atlas, chain, same }[]; result.notChecked: string[]
```

| Compared | From |
|---|---|
| Upgrade authority, last deploy slot | The ProgramData account |
| Threshold, voting members, members | The Squads v4 or v3 multisig account |
| Signer fingerprint | Computed from the members just read, as the Atlas computes it |
| Time lock, whether a config authority is set | The Squads v4 multisig account |

It does not check that the upgrade authority derives from the multisig, does not decode Coral or SPL Governance accounts, and cannot confirm a controller of kind `program`; it lists what it left out in `notChecked`. Scan on qanary.xyz derives the address and reads those accounts too.

A check that differs means that the chain changed since the read, or that the account needs a closer look. It does not mean that anything is wrong. Use your own RPC endpoint in production: the public one limits requests. A provider's endpoint address often holds its API key, so keep it out of logs: the examples name it with `rpcLabel`, which shows only the public endpoint's address.

## End to end: SanctumSpl

[`examples/sanctum.ts`](examples/sanctum.ts) takes one real program through every step above: SanctumSpl, the stake pool program that Sanctum runs and that several liquid staking tokens rely on.

```bash
node sanctum.ts                       # public RPC
node sanctum.ts https://your-rpc.example
```

1. It loads the file and finds the program, its multisig and the protocols that run or rely on it.
2. It prints the lines a wallet would show for a transaction that calls the program.
3. It prints the rows of an explorer's program page.
4. It reads the program, its ProgramData and its multisig on chain and compares them with the file.

On 18 December 2026, with the file of the read of 17 December, it printed:

```text
Atlas read at 2026-12-17T18:10:30.421Z (slot 482701144); 110 programs, 50 protocols

1. The entry
   SanctumSpl stake pool program: authority 47SND7bGKvNXrqfP1bjsLCbwTgZhFBzAgmZ42QSkRScz, squads_v3 AApfiPZgV5MoPU691GwhdDhq5sKEMMH1Uh8S4Z9xvP6b
   run by Sanctum; relied on by 7 more: Bybit Staked SOL (bbSOL), DFDV Staked SOL (dfdvSOL), Drift, Forward Industries SOL (fwdSOL), Gate (GTSOL), Helius Staked SOL (hSOL), Japan Staked SOL (japanSOL)
   the multisig can upgrade 4 listed programs; 11 of its 11 members are Ed25519 keys

2. In a wallet, before signing
   SanctumSpl stake pool program
     Who can change it: Squads v3 multisig: 6 of 11 must approve.
     No time lock: this kind of multisig cannot hold one.
     Redeployed since 7 November 2026.
   Source: Qanary Atlas, read 17 December 2026. Not a rating or an audit.

3. In an explorer, on the program page
   Upgrade authority      47SND7bGKvNXrqfP1bjsLCbwTgZhFBzAgmZ42QSkRScz
   Controlled by          Squads v3 multisig AApfiPZgV5MoPU691GwhdDhq5sKEMMH1Uh8S4Z9xvP6b
   Who can upgrade it     Squads v3 multisig: 6 of 11 must approve
   Time lock              No time lock: this kind of multisig cannot hold one
   Last deploy            16 November 2026
   Since the earlier read Redeployed since 7 November 2026.
   Run by                 Sanctum
   Also relied on by      7 protocols: Bybit Staked SOL (bbSOL), DFDV Staked SOL (dfdvSOL), Drift, Forward Industries SOL (fwdSOL), Gate (GTSOL), Helius Staked SOL (hSOL), Japan Staked SOL (japanSOL)
   Read                   17 December 2026, slot 482,701,144
   Source                 https://qanary.xyz/protocol/sanctum
   Watch in Telegram      https://t.me/QanaryWatchBot?start=w_SP12tWFxD9oJsVWNavTTBZvMbA6gkAmxtVgxdqvyvhY

4. Checked on chain, with https://api.mainnet-beta.solana.com
   read at slot 482798963
   same    upgrade authority    atlas 47SND7bGKvNXrqfP1bjsLCbwTgZhFBzAgmZ42QSkRScz | chain 47SND7bGKvNXrqfP1bjsLCbwTgZhFBzAgmZ42QSkRScz
   same    last deploy slot     atlas 469964062 | chain 469964062
   same    threshold            atlas 6 | chain 6
   same    voting members       atlas 11 | chain 11
   same    members              atlas 11 | chain 11
   same    signer fingerprint   atlas 2879ea8d11b26785d8f6716b5efc17e4a560e187bdd3d457a5533b9646619a16 | chain 2879ea8d11b26785d8f6716b5efc17e4a560e187bdd3d457a5533b9646619a16
   not checked: that the upgrade authority derives from this multisig: Scan on qanary.xyz derives it
```

A later file or a later state of the chain prints other values.

## Limits

- **Coverage.** The programs that 50 large Solana DeFi protocols run or rely on, as their documentation names them: not all of Solana, and not every integration or oracle.
- **A snapshot.** Everything can change after `slot`. The signer keys were read at or after `members_slot`.
- **Upgrade authority only.** Admin keys that a program keeps in its own state are not read.
- **"Redeployed"** means that the deploy slot moved. Extending a program's account moves it too, so it does not prove that the code changed.
- **Inferred controllers** signed for the authority in past transactions. Nothing read confirms them.
- **Keys, not people.** The same key on two multisigs shows one key, not who holds it. One person may hold several keys.
- **Not an audit and not a rating.** The data says who can change a program, not whether anyone will, and not whether its code is sound.
- **No API and no service level.** The file's path and fields can change between commits; pin a commit if you need a fixed version. [`app/src/data/atlas.ts`](../../app/src/data/atlas.ts) is the reference for the fields.

## License and attribution

The repository, `atlas.json` and the examples in this folder included, is licensed under the [Apache License 2.0](../../LICENSE). The license text is what applies; this section only points out what it asks.

- If you copy or redistribute the file, the examples or a modified version of them, keep a copy of the license and the notices that come with them, and mark the files you changed (section 4 of the license).
- The license does not grant use of the Qanary name or logo, beyond saying where the data comes from (section 6).

Qanary also asks, without making it a condition, that an interface which shows these facts names the source and its date, and links to the page the fact comes from. For example: "Source: Qanary Atlas, read 17 December 2026", linking to `https://qanary.xyz/protocol/sanctum`.

Showing Qanary's data does not mean that Qanary reviewed, endorsed or certified a program, a protocol or your product, and it should not be presented that way.

Questions, corrections and integration plans are welcome as an issue in the [repository](https://github.com/tradersirin-hash/qanary/issues).

## Files in this folder

| File | What it does |
|---|---|
| [`examples/quickstart.ts`](examples/quickstart.ts) | Loads the file and prints who can upgrade one program. Self-contained |
| [`examples/atlas.ts`](examples/atlas.ts) | The types of the file, `loadAtlas`, lookups (`programOf`, `groupOf`, `protocolsOf`) and `links` |
| [`examples/describe.ts`](examples/describe.ts) | The words to show: `describeProgram`, `walletNotice`, `explorerRows` |
| [`examples/verify.ts`](examples/verify.ts) | `verifyProgram`: checks an entry against the chain with `fetch` |
| [`examples/sanctum.ts`](examples/sanctum.ts) | The end-to-end example with SanctumSpl |
| `examples/tsconfig.json`, `examples/node-globals.d.ts` | `tsc -p .` in the folder type-checks the examples without other packages |

`app/src/data/developers.test.mjs` checks this guide against the file: every field of `atlas.json` appears in the field reference, the quick start above is the file `quickstart.ts`, the examples describe every program of the file in words, and their decoders agree with Qanary's own on recorded mainnet accounts.
