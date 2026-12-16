# Changelog

Notable changes to Qanary are listed here. The format follows [Keep a Changelog 1.1.0](https://keepachangelog.com/en/1.1.0/), and versions follow [Semantic Versioning](https://semver.org/spec/v2.0.0.html).

## [Unreleased]

### Added

- The Atlas page at `/atlas` shows the programs that several of the listed protocols rely on. Each has a card that names who can upgrade it, how many must approve, the time lock, the protocols that rely on it and the signer keys its multisig has in common with others. A button reads the program again in the browser, compares the upgrade authority, last deploy, approvals, number of members, time lock and config authority with the card, and says what differs; it does not compare which keys sign. The page also has an entry per protocol, which `/atlas#<slug>` opens, what changed since the earlier read, the post-quantum status of the signer keys, and the limits. It names protocols and rates none of them. (fde6f54, 5f377bd, 34ebc96)
- `app/scripts/atlas.mjs` builds the page's data from two runs of `readiness.mjs`. It reads every controller account again, counts the signer keys that sit on more than one multisig, and how many of those sit only on multisigs of one protocol, and names none of them, and `app/scripts/atlas-signers.mjs` reads from a multisig's transactions whether its signers changed. `docs/atlas.md` gives the method, the fields, the limits and how to rerun it. (9fa747b, 0de041a, 7970a45, f9443e3, 8ff64d1)
- Scan uses a list of known controllers, `app/src/data/controllers.json`, as a hint on where to look for the controller of a program-derived address. It names one only after it has read that account and derived the address from it, so a program whose authority has no recent transactions can still be identified, with fewer requests. (c02f116, 6b03255, 85ff6fa, a81f39f)

### Changed

- The header lists the pages in a new order: Scan, Atlas, Readiness, PQ migration, How it works, Vault, Bounty, Roadmap. (fde6f54)
- The wallet bar shows on the Vault and Bounty pages only, the two that use a wallet. (f32fa2b)
- A Scan result with a controller it did not identify no longer says that nothing needs fixing today. It says that it cannot tell, and that it shows which addresses can change the account but not who controls every one of them. Without such a gap, the line now speaks only of what the scan read. (d018bd3)
- The Readiness page says under its token table how the 5 tokens one key can mint split: 2 with a single key as mint authority, 3 through an SPL Token multisig with a threshold of 1. Its note on the November output says which part of it the Atlas publishes. (51ac813, 883342e)

### Fixed

- A link on another page that opens the scanner with an address starts the scan, also when the last scan of that address failed. Before, it only opened the scanner. (1840844, a66a6a9)
- A link to a section that the page hides, such as an Atlas entry the filter leaves out, moves the focus to the page title instead of nowhere. (bf6bc96)

## [1.1.0] - 2026-12-12

### Security

- One-time keys are guarded across tabs and devices. Signing holds a lock shared by the site's tabs, and before every signature the app reads the vault's on-chain history back to the current key: a different request already signed elsewhere is refused, nothing is signed when that history cannot be read in full, and re-sending a create that already landed opens the existing vault. (6687af0, db29f4f, 8179a0d)
- A post-quantum request whose signature verifies always consumes its one-time key; a request that can no longer run is skipped with a reason code. (f735fa8)
- A strict Content-Security-Policy and security headers: scripts load only from the site, network requests go only to the site itself and the listed RPC and price hosts (Helius RPC hosts included), and framing is denied. (3a36911, 0730a53)
- Vault keys are derived per cluster, so one recovery phrase never signs with the same one-time key on two clusters. Devnet vaults still open from the same phrase. (ab88ef4)
- The one-time-key record that every tab shares is read before the copy in this page's memory, so a failed storage write cannot lead to a key signing two requests. (1c65e33)
- Vite 8.3.5 and source-map-js 1.2.2 fix high-severity advisories in the build tools, which the site never shipped, and CI now also fails on a high-severity advisory anywhere in the npm tree. (603bfa0)
- A scan link keeps the address in its fragment (`#a=`), which browsers never send to the site, so opening a shared link no longer tells qanary.xyz which address it is. Older `?a=` links still open, and the page moves the address into the fragment. The site's Referrer-Policy is now `strict-origin`, so the page's own requests never repeat a link's query, and a scan link pasted into a tab that already shows the scanner runs its scan. (4c8e8a2, eb1e414)
- The repository ignores every JSON file with `keypair` in its name and every `.dev.vars` file, so a wallet key or a local Worker secret is less likely to be committed by mistake. (5e38f4c)

### Added

- Creating a vault asks for three words of the new recovery phrase before the create button unlocks. (8b22a86)
- The LM-OTS signer and verifier are checked against the RFC 9858 test vectors, with property tests and a bound on the verifier's worst-case compute cost. (87ee17c, 524e100)
- Both programs embed a security.txt and build smaller, and a mainnet deploy script is a dry run until `--yes`. (c6c7fea)
- The build settings `VITE_CANARY_CLUSTER` and `VITE_VAULT_CLUSTER` choose devnet or mainnet for the canary and the vault, and the watchdog has a mainnet job that stays off until it is enabled. (afb4fdd)
- The README gives the canary-first mainnet launch steps. (1198f18)
- The watchdog raises the honeypot baseline to the current balance and alerts when the canary key signs a transaction. The site and the watchdog read the honeypot and its baseline in one call. (72d5033, 82b38d7)
- CI builds both programs for SBF from the committed Cargo.lock and runs every Rust test, the LiteSVM suites included. It fails when the test count the site states is out of date or the CSP does not allow a configured RPC host. (51e2180, f8fb1c0, 69a196c, ea813cb)
- CI checks Rust formatting, clippy and npm advisories. (7fe2d65, d517968, e212d4b)
- Tests pin the canary and vault account layouts and every signed vault message; initialization-order tests for the canary. (bcea601, 8357ad8, 189e0e3)
- The canary runbook covers the mainnet job too. A different alert status opens its own issue, and the watchdog alerts (`history_gap`) when it cannot read the canary key's whole recent history. (5ad86ec, 306dbb3)
- Each completed scan adds one to a daily total through `/api/scan-count`: an empty request with no scanned address, cookie or Referer (Vercel's request logs still see its time, IP address and browser, as for any request). Counting stays off until a counter database is connected, and a refused count is logged without the token. (148c9fa, bc1dadc, 428afd3)
- Qanary Watch v0.1 in `watch/`: a Telegram bot on a Cloudflare Worker (free plan) with its state in D1, built for a closed pilot beta and not deployed yet; no public opening is planned. `/watch` follows upgradeable and loader-v4 programs, mints, Squads v4 multisigs, wallets and the devnet canary. Once a minute, from finalized reads, it reports redeploys, authority changes and removals, multisig changes and closed accounts, with the evidence level of every fact line, and names a program's Squads v4 vault controller when that multisig is watched too. The canary's public channel gets one silent status line a day; a tripped or signed canary goes to the admin chat as the runbook's ready-to-post draft, never to the channel. CI runs Watch's checks and tests, and the deploy workflow on mainnet-prep skips its deploy until the Cloudflare secrets and the D1 database id are set. See `watch/README.md`. (5295bfa, 69af54a, 203428c, 7cfe76f, c3a7795, e801f7c, 3d0619d, e94dc20, 6b5b0e9, 6d37eff)
- The authority engine in `app/src/lib/authority/`: dependency-free decoders for programs, mints, SPL Token and Squads multisigs, Ed25519 key kinds and evidence levels, checked against `@solana/kit` and recorded public accounts. Watch and Scan use it. (e18a644, 671238b, 844dfd2, 847f469, f67544b, 620ca7c)
- The authority engine also reads the Coral (Serum) multisig in full, with its signer PDA both as `readiness.mjs` derives it (the highest bump) and from the nonce the account stores, the bytes Watch compares for a Squads v3 multisig (the transaction index left out), the SPL Governance program list, log walk and native treasury PDA, and the stake pool head and withdraw-authority PDA. The layouts are ported from `readiness.mjs` and checked against the recorded self-test accounts. The evidence texts state a Squads v3 multisig as "4 of 6 members (6 are Ed25519 keys); Squads v3 has no time lock" and a Coral multisig as "6 of 13 owners (13 are Ed25519 keys); Coral has no time lock". (d9aa784, 863b90d, 6d2ace4, b3ad932, 3fc6c8e)
- The authority engine finds the controller of a program-derived address: from its own account, or from its recent transactions on the same RPC within a fixed request and time budget. A controller counts only when the address derives from a controller account that was read, and anything else is reported as not identified with its reason. `readiness.mjs` does not use it yet. (4332f15, 1cf75de, df1fb34, 59646a5)
- Watch follows Squads v3 and Coral multisigs. `/watch` adds either with a reply that states its threshold, member count and member key kinds, derives the addresses it signs as (a Squads v3 multisig's own address and its authorities 1 to 4, a Coral multisig's signer) and links the watched programs whose upgrade authority is one of them; a program or mint watched later, or whose authority moves to one of them, is linked too. A linked multisig's changes reach the chats of those programs and mints. Alerts state the threshold before and after, and say when it went down; members or owners added and removed; the Squads v3 change index or the Coral owner set sequence number; and a closed multisig. Watch's D1 schema moves to version 2 on the first tick or command after the deploy, and existing rows are kept. SPL Governance and stake-pool controllers stay not followed. (7561a28, c29aa2e, d227dc7, 1f150b9, 1467c84, 6da8237)
- Mint and token-account results show the value behind their authorities, with no score: the supply those authorities act on, or the balance, written out exactly, times the Jupiter price, and a delegate's allowance, valued at no more than the balance. Stake results show when a lockup ends, by date or by epoch, and a token-account result links to its mint and says when the account is frozen. `docs/scan.md` explains every label and line, and a test keeps its wording identical to the site's. (b36af3c, e801d0d, 7a6207e, 16b8d69, 2b34ef8, daad35b, f93d70e, ae4ff29, 236f0f3, d1a55fe, 0dcb5ee)
- A Solana result names the Squads v4, Squads v3, Coral, SPL Governance or stake-pool controller behind a program-derived authority when the address derives from a controller account it read, with the threshold, each member's key kind and the time lock; the header can read "Time-locked m-of-n multisig" or "DAO-controlled"; a controller it cannot identify says why. The lookup asks only the configured RPC, within 12 requests and 6 seconds per result. Scanning a multisig, governance account or stake pool shows what it signs as. A mint, token account or SPL Token multisig that the RPC returns undecoded is read from its bytes. (9c71cac, 3ee9f0c, d61bf2d, d0b3ac4)
- A Readiness page at `/readiness` shows the November 2026 census in aggregates only: its headline figures, its five tables, its limits and the hash of its private per-address output, with links to the report. A test keeps every figure equal to `docs/readiness/2026-11.md`, and the page names no protocol or token. (4f89d0b)
- The How it works page explains how we know: what each evidence word on a Scan result means, and that the census counts a controller as confirmed only when it re-derives its address. The Readiness page's How we know link opens the How it works page at that section. (8dc447a, 119dba0)
- A test checks `README.md`, `docs/scan.md` and every census in `docs/readiness/` for risk labels, scores, ratings and rankings and for calling anything vulnerable or quantum-proof, and applies the same list to all of the site's text. Another checks the README, `docs/SUBMISSION.md` and all of the site's text for any sentence that ties a token to funding. (dd76da7, 1f330dc, 646bd28)
- A security.txt at `https://qanary.xyz/.well-known/security.txt` (RFC 9116) points to the private GitHub advisory form and `SECURITY.md`, and is valid until 1 June 2027. (f4fe629)

### Changed

- Scan says what it reads, and an exposed key is "Quantum-exposed" and not exploitable today. A multisig that one key can use shows red, like a lone key. (5047932, 74e0243)
- The planned monitoring tier is now called Qanary Watch. (d012044)
- The homepage no longer has the token band, and the footer no longer shows the token's mint address. (628d50b, 75a0ce1)
- The homepage asks who can change the tokens and programs you rely on. Its examples are neutral: the Jupiter program, the wrapped SOL mint and the Associated Token Account program. EVM addresses still get a basic key check. (4b534b6, 676064d)
- The README and the page descriptions say what Qanary shows: who can change the programs and tokens you rely on (one key, a multisig or a program), and which of those keys a future quantum computer could break. (fb1b2ae, 676064d)
- A program with no upgrade authority shows "No upgrade key" and "no key can upgrade the code" instead of "Code immutable" and "the code can no longer be changed": a feature gate can still replace a program, as it did the SPL Token program. (676064d, eb58037)
- The Roadmap page drops the paid tiers (the API, readiness reports, canary integration and Vault Pro) and shows the plan instead: Scan, a readiness census every quarter, Qanary Watch (built for a closed pilot beta that is not running yet), the canary on devnet, and the Vault as a devnet demo with research paused. Its Funding and independence block says that Qanary is free and open source, has been funded so far by small prizes, is applying for grants and offers no paid tiers, and that Qanary does not sell a token. The README and `docs/SUBMISSION.md` say the same and no longer tie the token to funding the bounty or an audit; the submission notes mark each change made in November 2026. (ea9713f, 66fbaab, 2f58d22, 88ec955, 7875a20)
- A Solana scan result leads with who controls the address: single-key controlled, an m-of-n multisig, program-controlled, authority revoked or never set, or no upgrade key. The quantum exposure of those keys and the Today line follow. Every authority row states how it was read (verified on-chain, controller not identified, or not read), and when several authorities hold keys, the row that sets the header is marked "Sets the verdict". Each result then says what to do today, and ends with what it does not cover (key custody, which is not visible on-chain, and that whoever can upgrade a program can replace every check it makes) and the slot, UTC time and RPC host of the read, never the RPC's key. (2487a04, ceaa45b, cd650e1, 4b4d691, 1977f2c, 7a6207e, 16b8d69, e9ed002)
- The Q-Day page is now a dated, sourced status of the post-quantum migration on Solana and other chains, still at `/qday` and listed as "PQ migration". Every entry has its date and source link, and the page makes no predictions. The 15-bit record now links to The Quantum Insider's report of it. (56a568c, 6f42517)
- The canary line on a wallet result no longer promises a mainnet launch. (66fbaab)
- The wallet result and the README no longer say Falcon was picked for post-quantum wallets; they state the Solana Foundation's plan of 3 December 2026 with its date. (9fb98d0, 2a3a086)
- Below 1280 px the page links sit in their own header row (from 1024 px before), so a connected wallet keeps room in the header. (b03b089)
- The PQ migration page opens with the Solana Foundation's plan of 3 December 2026: holders registering post-quantum recovery keys for their accounts, targeted for 31 March 2027, and hash-based signatures in consensus by the end of 2027. The April 2026 plan, SIMD-0461, the open-SIMD line and the note on what the plans cover are worded as of their dates, the wallet result's action line and the README state the new plan with its date, and the page was last checked on 4 December 2026. It also lists Anza's PQ Key Registry plan of the same day, and says multisigs appear in Anza's April 2026 list of exposed programs but in no migration plan. (2a3a086, 4d14032)
- The PQ migration page adds SIMD-0759 (8 December 2026), which proposes ML-DSA-44 transaction signers, and Squads' report of Falcon-512 signing on Solana mainnet (7 December 2026). It gives Ethereum's new target, the first half of 2027, and BIP-360's version 0.13.0, and was last checked on 12 December 2026. (46ae9b1)
- Scan reads token holdings, token names and prices from `api.jup.ag`, Jupiter's keyless host, instead of `lite-api.jup.ag`, which Jupiter is phasing out. The endpoints are the same. (17628f2)

### Fixed

- The Bounty page and the home status strip show a drained honeypot as Drained in red instead of Alive, with the check that trips the flag. (2dadfb2)
- A damaged one-time-key record in browser storage stops signing with a clear message instead of an internal error. (e17aafa)
- An RPC error while waiting for a sent transaction reports that it may still land, with the explorer link. (2e64cad, 5a498a7)
- An incomplete canary read is refused instead of shown as drained. (a421080, 267e065)
- A watchdog alert step that cannot list the open issues fails instead of dropping the alert. (6c32450)
- Scanning a stake account showed the network error: the RPC library delivers the lockup time as a bigint, which the old check multiplied by a number. The lockup is now read as the stake program applies it, by date or by epoch. (2487a04, e801d0d)
- An authority field missing from the account read, or a ProgramData account too short to hold its upgrade authority, now shows as not read instead of None. (e801d0d)
- An RPC error while the watchdog read the canary failed the run without opening an alert, so a tripped or drained canary could go unreported until a later run. The watchdog now tries the genesis-hash read and both canary reads three times, 2 s and then 5 s apart; when every attempt fails, it opens an `unreadable` alert and the run fails. The one exception is the read after `check_honeypot` for a drop: the drop is already measured, so that run opens a `drained` alert that says the flag was not read afterwards. Every alert now names the check the watchdog made and says "not checked" for signatures when the run read no history. The runbook explains the new status, has an outage longer than 48 hours read by hand before an `unreadable` issue is closed, and describes `missing` as an account that is not there. (b8bac90, bab6360, 7f123f6, 8b1cf00, 9344cf5)
- An EVM scan reads Robinhood Chain only through `rpc.mainnet.chain.robinhood.com`. The second RPC listed for it, `rpc.ordofi.network`, no longer resolves and is removed from the Content-Security-Policy. (fccd478)

## [1.0.0]

What qanary.xyz serves during the hackathon judging (main).

- Scan: Solana, plus the EVM basic check.
- The Vault on devnet.
- The Bounty canary on devnet, and the watchdog.
- The November 2026 readiness census (aggregates).
- The hotfixes on main during judging: security headers with a report-only CSP (637871c), the watchdog baseline ratchet and signature watch (73f25f5), the Qanary Watch rename and prior art (adfaa20, 8ffc2e6), keeping the site build identical (2945a73), the canary runbook linked from every watchdog alert (e056b6b), and the hash of the census's private per-address output (b1f1044). Tagged `v1.0.0` at b1f1044.
