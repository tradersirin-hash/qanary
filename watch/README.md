# Qanary Watch

Qanary Watch is a Telegram bot that reads public Solana accounts about once a minute and tells a chat when the authority over a program, a mint, a multisig (Squads v4, Squads v3 or Coral) or a stake pool changes. Every fact it sends ends with its evidence level. It runs as a Cloudflare Worker on the free plan, keeps its state in Cloudflare D1, and is free to use.

Status: version 0.1. It runs as a closed beta. `/watch` and `/follow` work in the admin chat and in chats that have [access](#access); no public opening is planned.

## What Watch follows

Send `/follow <protocol>` for [every listed address of a protocol](#protocols), or `/watch <address>` with one of these:

| You send | Watch reads | It reports |
|---|---|---|
| An upgradeable program id | The program's ProgramData account | Program redeployed, ProgramData resized, upgrade authority changed or removed, program closed or moved to loader v4 (also when someone funds the emptied ProgramData address afterwards) |
| A loader-v4 program id | The program account | Program redeployed, upgrade authority changed, program status changed (a finalized program is no longer read), program closed, program created again at the same address |
| A mint (Token or Token-2022) | The mint's base fields | Mint or freeze authority changed or removed, mint closed, mint created again at the same address (also when the close and the new initialization fall between two reads). Supply changes never alert. Token-2022 extension authorities are not followed in v0.1; Scan shows them. |
| A Squads v4 multisig | The multisig account | Threshold, time lock, members added or removed, member permissions, config authority, rent collector, multisig closed |
| A Squads v3 multisig | The multisig account | Threshold (before and after, and whether it went down or up), members added or removed, the authority counter (`authority_index`, which `add_authority` raises; squads-mpl does not hold a transaction's authority index to it), execution by keys that are not members, multisig change index (`ms_change_index`, which moves when the multisig executes one of its own config transactions), multisig closed. A new proposal moves the transaction index alone and never alerts. |
| A Coral multisig | The multisig account | Threshold (before and after, and whether it went down or up), owners added or removed, owner set sequence number (`owner_set_seqno`, which goes up each time the owner list is replaced), multisig closed. Proposals are separate accounts, so every byte of the multisig account is compared. |
| A stake pool (SPL stake pool program, or one of the two Sanctum programs listed under [Stake pools](#stake-pools)) | The stake pool account | Manager, staker or stake deposit authority changed (before and after), stake pool closed. Deposits, withdrawals and the update of every epoch never alert. |
| A wallet | The account itself | Account created, closed, owner changed, size or executable flag changed. Signing activity is not read in v0.1. |
| `canary` | The devnet canary | See [The canary](#the-canary) |

When a new authority is a program-derived address, Watch names its controller when the address is one that a multisig a chat already watches signs as:

- vault 0, 1, 2 or 3 of a Squads v4 multisig;
- authority 1, 2, 3 or 4 of a Squads v3 multisig, or the Squads v3 multisig's own address, which squads-mpl signs as for authority 0;
- the signer of a Coral multisig, derived from the multisig and the nonce its account stores.

`/watch <multisig>` derives these addresses once, at most 4 per multisig (`/follow` takes those of every multisig on its list), and links the watched programs whose upgrade authority is one of them; a program, mint or stake pool watched later, or whose authority moves to one of them, is linked too. A mint or stake pool watched before its multisig is not linked until then. A chat that watches a program (or mint, or stake pool) also hears about changes to the multisig it is linked to, with the line "You follow this multisig through program P". Any other program-derived authority reads "Controller: not identified", with the hint to send `/watch <multisig>`. A Squads v3 authority of 5 or above is not derived, whatever the multisig's authority counter says, and reads "not identified" too; the `/watch` reply of every Squads v3 multisig states this range.

Watch does not follow nonce accounts, programs of the immutable BPF loaders, builtin programs, token accounts, SPL Token multisigs (it shows their m of n), SPL Governance accounts, validator lists of stake pools or accounts of other programs. It answers what it found and links to Scan instead. An authority that is an SPL Governance native treasury or a stake pool's withdraw authority reads "Controller: not identified": Watch v0.1 does not derive those addresses.

### Stake pools

`/watch <stake pool>` takes the address of the pool account, not of its pool mint or its validator list. The pools of three programs are read, all with the account layout of the SPL stake pool program:

- `SPoo1Ku8WFXoNDMHPsrGSTSG1Y47rzgn41SLUNakuHy`, the SPL stake pool program;
- `SP12tWFxD9oJsVWNavTTBZvMbA6gkAmxtVgxdqvyvhY`, SanctumSpl;
- `SPMBzsVUuoHA4Jm6KunbsotaahvVikZs1JyTW6iJvbn`, SanctumSplMulti.

Watch follows three authorities of a pool: the manager, the staker and the stake deposit authority. It compares bytes 0 to 194 of the account, which hold them, the withdraw authority's bump, the validator list, the reserve stake and the pool mint.

Not followed, and never in an alert: the SOL deposit authority, the SOL withdraw authority, the manager fee account, the fees, the balances, the lockup and the validators. A `SetManager` instruction that keeps the manager and changes the fee account gives no alert. The upgrade authority of the stake pool program is a separate watch: send `/watch` with the program id.

A pool created without a stake deposit authority of its own gets a default one, an address the pool program derives from the pool. `/watch` derives it once and says when the pool uses it. An alert derives nothing: a new stake deposit authority that is a program-derived address and no known multisig's reads "not identified", with a line saying that this was not checked.

### Protocols

`/follow <protocol>` follows the addresses that Watch lists for one of the 50 protocols of the [Atlas](../docs/atlas.md). `/follow` alone shows the list: the name to send for each protocol, how many addresses it has, and how many addresses the chat follows already. A follow covers:

- the programs of the protocol's Atlas entry that a key can upgrade, its own and those of other teams it uses;
- its stake pools, with the three authorities named [above](#stake-pools);
- the multisigs that sign as an upgrade authority of these programs, or as a manager, staker or stake deposit authority of these pools.

Watch reads the programs and the pools before it adds them, and links them to the multisigs by the authorities it reads then. It reads an account that the reply lacks a second time. A program that no key can upgrade any more, and an address that holds no stake pool, is left out, and the reply names it. When Watch cannot read all of the accounts, or the chat has no room for all of the addresses, it adds nothing and says so.

**An address counts once.** Two protocols can share an address, and a chat can also watch it by itself. Watch then reads it once, counts it once and sends the chat one message when it changes. The multisigs behind them do not count. The replies to `/follow`, `/unfollow` and `/list` give the count, for example "This chat follows 12 of 100 addresses".

**It stays while something needs it.** `/unfollow <protocol>` removes the protocol's addresses, except those that another followed protocol or a `/watch` of the chat needs. `/unwatch <address>` removes the chat's own watch; when a followed protocol needs the address, Watch keeps following it and says which one.

**An alert names no protocol.** It says "This address is on a list you follow", or on how many lists it is, unless the chat also watches that address itself. The names appear in the answers to commands.

<a id="key-tracker"></a>**The key tracker is one more list.** `/follow key-tracker` follows the multisigs of [qanary.xyz/keys](https://qanary.xyz/keys): those that can change the programs of the [key tracker](../docs/keys.md). It works like a protocol's list, with two differences: each multisig takes one of the chat's places, and Watch reads nothing when it adds them, since the next read stores their state.

What a follow does not do:

- The list is dated. It holds the programs and stake pools of the census list of 7 November 2026, not everything a protocol runs. After a new list, a follow keeps the addresses it has; `/list` says by how many addresses the list differs, and `/follow <protocol>` moves the follow to it and names the addresses it leaves out. `/list` counts those as a difference too, so the line stays while a listed program has no upgrade authority. A protocol that left the list stays followed until `/unfollow`. Watch sends no message about a new list.
- A multisig is followed when the authority derives from it, in the ranges given above. Watch does not read SPL Governance accounts, and for three authorities of the listed pools (a manager, a staker and a stake deposit authority) the account behind them was not found on 16 December 2026. Watch still reports when such an authority changes.
- An authority can move to another multisig after the follow. The alert names the new multisig when it is one of this list, or one that a chat watches, but Watch does not start to follow it by itself: send `/follow <protocol>` again, or `/watch <multisig>` as the alert says. The same holds when a new list names a multisig that the one before did not.
- `/follow` does not read the multisigs. The next read stores their state, and until then `/list` shows them as "not read"; a change before that read is not seen.
- A single address cannot be left out of a follow.

## Evidence levels

Every fact line of an alert ends with one of these:

| Level | Meaning |
|---|---|
| verified on-chain | Read from the account itself at a finalized slot, or derived from it (a Squads vault or authority address, or a Coral signer, is derived from its multisig) |
| inferred from history | Read from recent transactions rather than from an account (not used by v0.1 alerts) |
| not identified | Watch could not tell who controls the address |
| not read | The read failed or did not decode; this appears in `/list` and admin notices, never in an alert |

Watch states facts and their level. It does not rate what it reports.

One line of a program alert has no level, because it is not read from the chain: "12 of the 50 protocols in Qanary's census list of 17 December 2026 use this program (a fixed list, not on-chain data)". It is a count and names no protocol. The list is the one of the [Atlas](../docs/atlas.md#where-the-data-comes-from): 50 of the largest Solana DeFi protocols by TVL, and the programs that hold or move their users' funds. A protocol counts when its entry names the program, as its own or as a shared one. A program the list does not name gets no line. The counts are in `src/protocolUse.mjs`, which `scripts/build-protocol-use.mjs` writes from the list; run it again with each new census.

Key facts read like this: "one Ed25519 key (the address is its public key)", "a program-derived address (off the curve; no Ed25519 private key exists for it)", "SPL Token multisig, 2 of 4 signers; 4 of them Ed25519 keys", "Squads v4 vault 0 of M: 5 of 10 members (10 can vote; 10 are Ed25519 keys), time lock 86400 s, no config authority", "Squads v3 authority 1 of M" with "4 of 6 members (6 are Ed25519 keys); Squads v3 has no time lock", "the signer of Coral multisig M" with "6 of 13 owners (13 are Ed25519 keys); Coral has no time lock".

Telling a key from a program-derived address costs CPU, so one tick, or one `/watch`, checks at most 40 addresses, in this order: the authorities an alert names now, the ones before, then added multisig members; subjects take turns from minute to minute. An address past that reads "key kind not checked in this read; scan this address to see it"; the alert itself is never held back for it. A `/follow` checks none.

## What Watch reads

- Account data of the addresses chats follow, with `getMultipleAccounts` at finalized commitment: 100 accounts per call for programs, mints and wallets (bytes 0 to 82), 50 per call for Squads v4, Squads v3 and Coral multisigs and stake pools (bytes 0 to 4096).
- When a followed multisig gets a member that no Ed25519 key signs for directly, the account at that address (bytes 0 to 4096), unless it is an address that a multisig Watch knows signs as. The same goes for a new authority once a post-quantum account program is on the reviewed list.
- Mainnet reads go to Helius while the daily credit cap allows, and to the public RPCs (`solana-mainnet.gateway.tatum.io`, then `solana-rpc.publicnode.com`, which answers at most 10 accounts per call) without a Helius key, after the cap, or for an hour after Helius answers with a rate limit.
- The devnet canary on Helius devnet, and the same accounts on a public devnet RPC (`rpc.magicblock.app/devnet`) to confirm a change of status and the daily line. Solana's own public RPCs refuse requests from Cloudflare Workers.
- Telegram updates of two kinds: commands sent to the bot, and the bot's own membership in a chat. In groups, privacy mode stays on, so Watch sees commands and not the conversation.

Watch never writes to the chain and holds no Solana key.

## What Watch stores

In D1:

- for each chat: its id and type (private, group, supergroup), whether it has access to the beta, whether it wants the weekly summary, and its command counters;
- for a chat whose request for access waits: the request's number and time, and the text it sent after `/request` (at most 100 characters). They are deleted when the request is answered, and after 30 days in any case;
- the addresses each chat follows, when it started, the protocols it follows them for, and the links between a watched program, mint or stake pool and its multisig;
- for each followed address: the account bytes Watch compares (with balances and counters zeroed), the slot of the read that found them and the authority;
- the addresses that a watched multisig, or one behind a listed protocol, signs as (Squads v4 vaults, Squads v3 authorities, the Coral signer), derived from the multisig;
- each change it alerted about (the address, the kind of change and the time), for 15 days, for the weekly summary;
- messages waiting to be sent, deleted once sent, and after 24 hours or 5 failed attempts in any case;
- how many requests for access and alert messages there were in each week, as totals over all chats;
- counters and settings (the lease of the minute tick, Helius credits used today, the canary's last reading).

Watch does not store names, usernames or message text, other than the text of a waiting request and its own queued messages. Its logs hold counts, setting names and error names, never addresses, URLs, tokens or message text.

## Deleting your data

- `/unwatch <address>` stops one watch and `/unfollow <protocol>` one protocol; `/unwatch all` and `/stop` delete everything Watch keeps about the chat.
- Removing the bot from a group, or blocking it in a private chat, deletes the chat's data the same way.
- Once a day (00:05 UTC) Watch deletes addresses nobody follows, messages older than 24 hours, requests for access older than 30 days, recorded changes older than 15 days, and chat rows with no watches, no access, no waiting request and no command for a day.

## Access

While Watch is in its closed beta, a chat gets access in one of two ways:

- **It asks.** `/request <team or protocol>` sends the admin chat the text and the kind of the chat (private or group), and no name. The link `https://t.me/<bot>?start=request` does the same without a text, which the chat can add afterwards, once. A chat has one request at a time. The admin answers with `/approve_<number>` or `/decline_<number>`, which Telegram shows as links, and Watch tells the chat. A request that nobody answers is deleted after 30 days, and the chat can then send a new one.
- **It opens the invite link** that `/stats` shows the admin.

Access belongs to the chat: a group and a private chat of the same person are two chats. Every other command works without access. `/open` lifts the gate for every chat and `/close` sets it again; a chat with access keeps it.

## The weekly summary

On Mondays from 13:00 UTC (`WEEKLY_UTC_HOUR`) each chat that follows an address gets one message without a sound about the week before, Monday 00:00 to Monday 00:00 UTC: how many addresses it follows, and which kinds of change Watch found at each of them and at the multisigs behind them. It names at most 20 addresses and says how many more there are. A quiet week gets a message too, which says that no change was found. An address counts from the moment the chat began to follow it. `/weekly off` stops the summary and `/weekly on` starts it again. A chat that follows the canary alone gets none.

After the update that brings it, summaries begin with the week that starts next, so that each covers a whole week of reads.

## Commands

| Command | What it does |
|---|---|
| `/watch <address>` or `/watch canary` | Follows an address, or the devnet canary |
| `/unwatch <address>`, `/unwatch canary`, `/unwatch all` | Stops following |
| `/follow` | The protocols the chat can follow, and how many addresses it follows already |
| `/follow <protocol>` | Follows a protocol's programs and stake pools and the multisigs behind them; sent again, it moves the follow to the current list |
| `/follow key-tracker` | Follows the multisigs of the [key tracker](#key-tracker) |
| `/unfollow <protocol>` | Stops following a protocol, or `key-tracker` |
| `/list` | What the chat follows: one line for each protocol, then the addresses it watches by themselves, with key facts and the slot since which Watch has seen no change (that of the read that stored the address, or of the one that found the latest change). A list longer than one Telegram message comes in parts: `/list 2` gives the second one, and each part says whether there is another. |
| `/list <protocol>` | The addresses followed for one protocol, with the same facts; `/list <protocol> 2` gives the second part |
| `/weekly`, `/weekly on`, `/weekly off` | Whether the chat gets the [weekly summary](#the-weekly-summary), which is on at the start |
| `/request <team or protocol>` | Asks for [access](#access) to the closed beta |
| `/canary` | The canary's current status |
| `/stop` | Deletes the chat's watches and data |
| `/id` | The chat's id |
| `/help` | What Watch reads, the evidence levels, limits, latency and what it stores |
| `/start w_<address>`, `/start p_<protocol>`, `/start canary`, `/start list`, `/start request`, `/start beta_<code>` | Deep links (`https://t.me/<bot>?start=p_<protocol>`): watch an address, follow a protocol, watch the canary, show the chat's list, ask for access, or redeem the beta invite |

In a group, `/watch`, `/unwatch`, `/follow`, `/unfollow`, `/weekly on`, `/weekly off`, `/request` and `/stop` need a chat admin (an anonymous admin counts), and `/command@otherbot` is ignored.

Admin chat (`ADMIN_CHAT_ID`): `/stats` (how many chats follow an address, also for a week or longer, the requests and alert messages of this week and the last, subjects by kind, stride, RPC mode and credits, outbox, the invite link), `/requests`, `/approve <number>` and `/decline <number>` (access), `/open` and `/close` (the beta gate), `/pause` and `/resume` (ticks read and send nothing while paused).

## Limits

| Limit | Default | Setting |
|---|---|---|
| Addresses per chat | 100, of them at most 5 wallets. An address counts once, however many protocols and watches need it; multisigs followed through a program, mint or stake pool do not count | `MAX_WATCHES_PER_CHAT`, `MAX_WALLETS_PER_CHAT` |
| `/watch` and `/follow` per chat | 30 per UTC day | `ADDS_PER_CHAT_PER_DAY` |
| Commands per chat | 10 per minute | `COMMANDS_PER_CHAT_PER_MIN` |
| Addresses in all | 2,000, of them at most 300 wallets | `MAX_SUBJECTS`, `MAX_WALLETS` |
| New `/watch` and `/follow` reads in all | 300 per UTC day, then "Watch is at capacity today" | `ONBOARDING_PER_DAY` |
| Requests for access that wait at a time | 200; then Watch takes no new one | `MAX_REQUESTS` |
| Messages sent per minute | 12, and one per chat | `OUTBOX_PER_TICK` |
| Webhook request body | 64 KB | `WEBHOOK_MAX_BYTES` |

## Latency

- The tick runs every minute and reads finalized state, which trails the newest slot by about 13 seconds.
- With up to about 600 programs, mints and wallets, every address is read every minute. With more, Watch reads a share of them each minute and a full pass takes 2, 4 or more minutes (the stride). The stride also doubles while mainnet reads go to the public RPCs.
- An alert goes out in the tick that finds the change. A chat that already has a message waiting gets the next one a minute later, and a busy minute (more than 12 chats to tell) spreads over the next ones. An alert for more than 100 chats is queued for 100 chats a minute, and a later alert waits until the earlier one has reached every chat.
- A change that is undone between two reads is not seen. Cloudflare can skip a scheduled run, and a change to the schedule takes up to 15 minutes to apply.
- Watch reports changes after they execute. It does not read proposals.

## The canary

`/watch canary` follows the devnet canary that the [bounty page](https://qanary.xyz/bounty) describes: the canary account, its honeypot key and the bounty program. Watch reads the three in one call every minute and the honeypot key's transactions every 10 minutes, and computes the status with the GitHub watchdog's own logic (`app/scripts/watchdog-logic.mjs`). A change of status counts once the public devnet RPC reads the same as Helius devnet. Without a Helius key Watch reads the public RPC alone and there is no second provider: a change of status then goes to the admin chat alone, saying so, and the daily channel line is held.

| Event | Public channel | `/watch canary` chats | Admin chat |
|---|---|---|---|
| Tripped flag set | never | yes | a ready-to-post draft, the text of section 4 of `docs/canary-runbook.md`, to post by hand |
| Canary key signed a transaction | never | yes | a ready-to-post draft, to post by hand |
| Honeypot below its recorded baseline | never | yes | yes, with "send check_honeypot from /bounty" |
| More transactions than Watch reads (history gap) | never | no (and no "alive" while it lasts) | yes |
| Canary account not read on 2 reads in a row, or reads failing | never | no | yes |
| The two providers disagree for 3 reads | never | no | yes |
| Back to alive, bounty program redeployed or its authority changed | never | yes | no |
| Daily status at 12:00 UTC, while the canary reads alive on both providers | one silent line | no | no; a held line is reported to the admin |

The daily line's "Last signature by the canary key: none read in the last 24 h" reads "verified on-chain" when Watch has read the key's history without a break for the last 24 hours, most recently within 20 minutes, with no transaction left unread; otherwise it reads "not identified". After a deploy, the opening history read just sets the cursor, so the line of that day says "not identified".

Every canary message to the channel or to `/watch canary` chats says "devnet" and "unaudited research", and links to the bounty page and the devnet explorer, not to Scan, which reads mainnet. The admin's draft is the runbook's text with the cluster filled in; Watch never posts it. Watch holds no fee-payer key; the GitHub watchdog keeps sending `check_honeypot`.

## How a tick spends the free plan

Each minute's tick has at most 45 of the 50 subrequests Cloudflare allows per invocation, counting D1, RPC and Bot API calls alike. In order of priority: the lease and the reads from D1 (1), the canary (1, up to 6 with its history and a second provider's confirmation), the polled addresses (up to `MAX_POLL_CALLS`, 8 by default, plus 2 retries on the public RPC), the chats to tell and the commit (2), the messages (up to 12) and their acknowledgement (1), then retention, the daily webhook check, the self-registration and the weekly summaries (2, for 20 chats a tick) with what is left. An idle tick writes one D1 row and spends one D1 call, one RPC call for the canary, and one per 100 programs, mints or wallets and per 50 multisigs or stake pools it reads.

A command is an invocation of its own. A `/follow` spends 5 subrequests with a Helius key and 4 without one, whose credits it would count, and one more in a group: all accounts of a protocol fit one RPC call, and everything it stores goes to D1 in one batch. A second read of an account that the reply lacks is one more, and 12 is the most (when it also upgrades the database schema and both reads fall back to another RPC).

An address whose kind the running version does not know (a newer version added it, before a rollback or while a deploy replaces one version with the next) is skipped: the tick does not read or change it, and reads the others as usual. The same holds for an alert that a newer version left waiting for more chats: the tick drops its events with a type or a value the running version has no text for, and sends the rest and the alerts behind it. The tick's log line counts both.

A tick holds a 55-second lease. It starts no RPC request, message or late job after 40 seconds, and skips its commit after 50, so it ends inside the lease even when the network is slow; the messages it is about to send are claimed, so a tick that overlaps a slow one never sends them a second time.

Helius credits are counted per UTC day; at `DAILY_CREDIT_CAP` (15,000) mainnet reads move to the public RPCs until 00:00 UTC, and the admin chat is told. A rate limit (HTTP 429 or -32005) or a refused key (HTTP 401, 402 or 403: revoked, restricted to other domains, or a suspended account) moves them there for an hour, with a notice to the admin chat; any other failed Helius request moves the rest of that minute's reads there.

## Setup

These are the steps to bring Watch up, in order. Nobody needs wrangler on their own computer: the deploy runs in GitHub Actions.

1. **Bot.** In Telegram, send BotFather `/newbot` and pick a name and a username. Keep the token for step 7. Leave privacy mode on. Watch sets its commands and descriptions itself.
2. **Channel or group.** Choose the public channel or group for the daily canary line. In a channel, add the bot as an admin with the "Post messages" permission and nothing else. In a group, add it as a member; it needs no admin rights. Note the `@handle`. Qanary uses its community group.
3. **Cloudflare.** Create a free account without a payment card. Pick a workers.dev subdomain that is not a personal name. Under Storage & Databases, D1, create a database named `qanary-watch` and copy its `database_id` (it is not a secret).
4. **Deploy token.** In Cloudflare, create an API token from the "Edit Cloudflare Workers" template, add Account, D1, Edit, and limit it to this account. In GitHub, Settings, Environments, create `watch-production` with the deployment branch `main`, and add the secrets `CLOUDFLARE_API_TOKEN` and `CLOUDFLARE_ACCOUNT_ID`. If the repository is private on GitHub Free, where environments are not available, add the two as repository secrets instead.
5. **Helius.** Create an API key named "watch" without a domain restriction. If Scan's `VITE_SOLANA_RPC` is a Helius key on the same account, restrict that key to the qanary.xyz domains. Check that the account has no payment card and no autoscaling. Without a Helius key Watch still runs, on the public RPCs, with half the read rate and no second provider for the canary: canary status changes then go to the admin chat alone, and the daily channel line is held.
6. **Deploy.** In `watch/wrangler.toml`, put the id of the database into `database_id` and the `@handle` of step 2 into `CANARY_CHANNEL`. Commit and push to `main`. CI and the Watch deploy workflow run. Until the secrets of step 7 are set, the Worker answers 503 and its tick does nothing.
7. **Secrets.** In Cloudflare, Workers & Pages, `qanary-watch`, Settings, Variables and Secrets, add `TELEGRAM_BOT_TOKEN`, `HELIUS_API_KEY` and `WEBHOOK_URL` = `https://qanary-watch.<subdomain>.workers.dev/telegram`. Secrets stay in place across deploys.
8. **Registration.** Within about a minute the Worker calls `getMe`, `setWebhook` (with a secret derived from the bot token, the update kinds `message` and `my_chat_member`, and at most 10 connections), `setMyCommands`, `setMyDescription` and `setMyShortDescription`. `https://qanary-watch.<subdomain>.workers.dev/health` then shows the time of the latest tick.
9. **Admin and testers.** Send the bot `/id` in a private chat, and add the number it answers as the secret `ADMIN_CHAT_ID`. Send `/stats` for the invite link, then `/watch canary` and `/watch <a public program id>`. Share the invite link with the testers, or let them send `/request` and answer it.

For 48 hours after the launch, watch the Worker's Cron Events and CPU time, and the D1 and Helius usage, and adjust `MAX_POLL_CALLS` from what `/stats` shows. Raise it toward 13 when CPU p99 stays under 5 ms; lower it above 7 ms.

If the bot token ever leaks, revoke it in BotFather and set the new one as `TELEGRAM_BOT_TOKEN`: the webhook secret and the beta invite code are derived from the token and change with it, and the next tick registers the webhook again. A daily `getWebhookInfo` check tells the admin chat when the webhook URL was changed elsewhere, and sets it back.

## Configuration

Secrets (Cloudflare dashboard): `TELEGRAM_BOT_TOKEN` and `WEBHOOK_URL` (both required), `HELIUS_API_KEY` (optional), `ADMIN_CHAT_ID` (optional until `/id` gives it), `TELEGRAM_WEBHOOK_SECRET` (optional; replaces the secret derived from the token).

Variables (`wrangler.toml`): the links (`SCAN_BASE`, `BOUNTY_PAGE`), the public RPCs (`MAINNET_PUBLIC_RPC`, `MAINNET_PUBLIC_RPC_2`, `DEVNET_PUBLIC_RPC`), the canary (`CANARY_CHANNEL`, `CANARY_TOPIC`, `CANARY_CLUSTERS`, `CANARY_HISTORY_EVERY_MIN`, `CHANNEL_DAILY_UTC_HOUR`), the topic of a group's alerts (`ALERT_TOPICS`), the hour of the weekly summary (`WEEKLY_UTC_HOUR`), the read rate (`MAX_POLL_CALLS`, `DAILY_CREDIT_CAP`) and the limits above. `app/src/data/follow.json` gives the site the default of `MAX_WATCHES_PER_CHAT` in `src/config.mjs`; another value set here changes the bot and not the site. While `CANARY_CHANNEL` is the placeholder, Watch posts nothing to a channel.

In a group with topics, Watch answers a command in the topic where it was sent. The daily canary line goes to `CANARY_TOPIC`, and alerts go to the topic that `ALERT_TOPICS` names for the group (`<group id>:<topic>`). Both take the number at the end of the topic's link. Without them, or when the topic was deleted or closed, the message goes to the General topic. `CANARY_TOPIC` needs `CANARY_CHANNEL` to be a `@handle`, because a group's id is also where its alerts go.

## Development

Watch has no runtime dependency. The Worker and the authority engine it shares with the site (`app/src/lib/authority/`, plus `app/scripts/watchdog-logic.mjs`) use Web APIs that Cloudflare Workers, browsers and Node 22 all provide, through relative imports. wrangler is a dev dependency for the deploy job alone.

```sh
node --test "watch/test/**/*.test.mjs"   # from the repository root; Node 22, nothing to install
node watch/scripts/check-imports.mjs     # everything the Worker loads: relative .mjs imports, no node:*, Buffer or process
node watch/scripts/check-text.mjs        # message templates and this README state facts without rating them
node watch/scripts/build-protocol-use.mjs   # rewrites src/protocolUse.mjs from the census list (local files alone)
node watch/scripts/read-pools.mjs        # rewrites data/pools.json: who manages the listed stake pools, and the multisigs behind them (read-only RPC)
node watch/scripts/build-follow-list.mjs   # rewrites src/followList.mjs and app/src/data/follow.json from the Atlas, the key tracker and data/pools.json (local files alone)
node watch/scripts/build-example.mjs     # rewrites app/src/data/watch-example.json, the sample messages on the site, from the templates (local files alone)
node watch/scripts/record-fixtures.mjs   # re-records the public accounts the tests replay (read-only RPC); a name records one set: mainnet, stake-pools or devnet
```

The tests run the Worker against a D1 shim on `node:sqlite`, recorded public RPC replies named by role and a fake Bot API, and never use the network. `WATCH_UPDATE_SNAPSHOTS=1` rewrites the message snapshot.

| File | Role |
|---|---|
| `src/index.mjs` | The Worker: the webhook, `/health` and the minute tick |
| `src/config.mjs` | Settings from the env |
| `src/budget.mjs` | The subrequest budget and the stride |
| `src/rpc.mjs` | Helius and public RPC endpoints, fallback and credits |
| `src/store.mjs` | The D1 schema, the lease, queries and retention |
| `src/telegram.mjs` | The webhook, its secret and the Bot API |
| `src/commands.mjs` | Commands, limits, the beta gate and requests for access |
| `src/resolve.mjs` | What `/watch` finds at an address, and `/follow` at those of a protocol |
| `src/poll.mjs`, `src/detectors.mjs` | Reading followed addresses and comparing them |
| `src/canary.mjs` | The devnet canary |
| `src/weekly.mjs` | The weekly summary |
| `src/messages.mjs`, `src/outbox.mjs` | Message texts, digests and sending |
| `src/protocolUse.mjs` | How many protocols of the dated census list use each program (generated) |
| `src/followList.mjs` | The programs, stake pools and multisigs of each protocol, and the multisigs of the key tracker, for `/follow` (generated) |
| `data/pools.json` | Who manages the listed stake pools, with the slot of the read (generated) |
