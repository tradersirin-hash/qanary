# Qanary

**The quantum canary for Solana.** Qanary shows who can change the Solana programs and tokens you rely on (one key, a multisig or a program), how strong that control is, which of those keys a future quantum computer could break, and how each fact was read. Its readiness census publishes the same answers for Solana's largest protocols and tokens, in aggregates only. Its Atlas shows which programs several protocols rely on, who can change them, and how many signer keys sit on more than one of the multisigs behind them. On devnet it also runs a public on-chain flag that flips once someone proves elliptic-curve keys can be broken, and a post-quantum vault demo.

**Live:** https://qanary.xyz (Scan on mainnet, read-only; Vault and Bounty on devnet) · **X:** [@Qanaryxyz](https://x.com/Qanaryxyz)

Every standard Solana address *is* an Ed25519 public key. Google Quantum AI estimated in March 2026 that 256-bit elliptic-curve keys could fall to fewer than 500,000 physical qubits. The Solana Foundation's timeline (17 December 2026) targets post-quantum signatures on mainnet in February 2027 and does not name upgrade authorities, and nobody gets warned when the threat arrives. Qanary does three things:

| Part | What it does | Code |
|---|---|---|
| **Qanary Scan** | Paste a Solana or EVM address. See whether its key is exposed, how much value sits behind it, and which authorities (upgrade, mint, freeze, permanent delegate, stake withdrawer, ...) are Ed25519 keys, alone or as the signers of an SPL Token multisig, and, for program-derived addresses, the Squads, Coral, SPL Governance or stake-pool controller with its threshold, member key kinds and time lock. Includes a page on the status of Solana's post-quantum migration: what is read from the chain for the programs of the Atlas, then dated entries with their sources. Each result names who controls the address and how that was read, then its quantum exposure, what to do today and what it does not cover ([docs/scan.md](docs/scan.md)). | `app/` |
| **Qanary Vault** | A devnet demo, unaudited; new work is paused until an audit is funded. Holds SOL (the program also handles SPL / Token-2022 tokens, with the exceptions under Honest claims; the web app moves SOL only) behind **LM-OTS one-time signatures** (RFC 8554, NIST SP 800-208 parameter set `LMOTS_SHA256_N24_W8`). Each action is signed by the current one-time key and commits to the next, so keys never repeat while the vault address stays fixed. An optional Ed25519 owner, added only by a post-quantum signature, can withdraw day to day while the canary lives. | `onchain/programs/qanary_vault` |
| **Qanary Bounty** | The canary: a SOL bounty behind an Ed25519 key that nobody knows the private key of (a nothing-up-my-sleeve point). Claiming it requires breaking Ed25519 and permanently sets a public `tripped` flag. A honeypot balance at the same key also trips the flag once anyone runs the watchdog after it drops. It runs on devnet, and moves to mainnet only if a grant pays for it. | `onchain/programs/qanary_bounty` |

## How the pieces fit

```
          Qanary Scan ──── "your key is exposed" ────► Qanary Vault
                                                          │
   Ed25519 owner path (convenience) ── allowed only while ─┤
                                                          │ reads `tripped`
   LM-OTS path (post-quantum) ─────── always allowed      ▼
                                                     Qanary Bounty (canary)
```

## Developers

The Atlas is one public JSON file, [`app/src/data/atlas.json`](app/src/data/atlas.json): who can upgrade 110 programs of 50 Solana protocols, read on chain, with the date and slot of the read. A wallet, an explorer or a dashboard can use it with no API key and no package. [qanary.xyz/developers](https://qanary.xyz/developers) makes a badge and shows the wallet and explorer examples; the [developer guide](docs/developers/README.md) gives the fields, the examples and how to check an entry on chain.

The **Qanary Badge** shows one fact from the Atlas and the date of the read, linked to the protocol's page. It says who can upgrade the programs and rates nothing. Sanctum's badge, served from qanary.xyz:

<a href="https://qanary.xyz/protocol/sanctum">
  <picture>
    <source media="(max-width: 480px) and (prefers-color-scheme: dark)" srcset="https://qanary.xyz/badge/compact/sanctum-dark.svg">
    <source media="(max-width: 480px)" srcset="https://qanary.xyz/badge/compact/sanctum-light.svg">
    <source media="(prefers-color-scheme: dark)" srcset="https://qanary.xyz/badge/shield/sanctum-dark.svg">
    <img src="https://qanary.xyz/badge/shield/sanctum-light.svg" alt="Qanary Atlas badge for Sanctum: who can upgrade the programs it runs on, and the date of the read" style="max-width:100%;height:auto">
  </picture>
</a>

Its code:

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

It follows GitHub's light or dark theme, and on a web page up to 480 px wide it shows a compact two-line shield. On github.com this README switches too; the GitHub mobile app is not tried yet. The Markdown is shorter, but it stays on one line and follows the reader's system theme:

```md
[![Qanary Atlas badge for Sanctum: who can upgrade the programs it runs on, and the date of the read](https://qanary.xyz/badge/shield/sanctum.svg)](https://qanary.xyz/protocol/sanctum)
```

For another protocol, put the name from its page (`qanary.xyz/protocol/<name>`) in place of `sanctum`. A name the Atlas does not list shows a neutral badge. The guide's [badge section](docs/developers/README.md#qanary-badge) lists the designs and themes.

## Design notes

- **Signature scheme.** LM-OTS with SHA-256/192 and Winternitz w = 8: 26 hash chains, 652-byte signatures, security resting only on SHA-256. That fits a normal 1,232-byte Solana transaction, so ordinary wallets (Phantom, Solflare, Backpack) can pay the fee and submit it. Verification runs in the program with the `sol_sha256` syscall. To keep compute low, the browser derives 64 candidate randomizers deterministically from the secret seed and the message and signs with the one that is cheapest to verify, so the same request always yields the same signature. Verification costs about 135 compute units per hash step; even the worst case any signature can need (26 chains of 255 steps) is about 0.9M CU, under the 1.4M transaction limit (a test measures and extrapolates this).
- **Key chain.** Key `q` signs `domain || action || program || vault || q || next_key || params`. The program checks it, then stores `next_key`. A verified signature always consumes its key, even if the request cannot run (it is then skipped), so a key is never left half-used.
- **Unhijackable address.** The vault address is derived from its id *and* key 0, and new vaults start with no classical owner. A front-runner can only create the exact vault the user asked for.
- **One recovery phrase.** A 24-word BIP-39 phrase derives the vault id and the LM-OTS seed (RFC 8554 Appendix A key derivation). Signatures are deterministic, so retrying a request yields identical bytes on any device; the browser refuses to sign a different request with a key that is still pending, and refuses to sign at all if site storage is blocked.
- **Canary key.** `4H3XvrAPRRJuSaTZJt3XSRpEVPCPKJjWy69jDkx1VNwZ` = 8 · decompress(SHA-256("Qanary canary v1: nobody knows the private key of this point" ‖ 0x01)). Reproduce it with `onchain/scripts/canary_key.py`; `tests/test_canary_key.rs` re-derives it with curve25519-dalek.
- **Cross-checked.** The Rust verifier and the TypeScript signer share known-answer tests, including a message and signature produced by the browser and verified by the program. Both also reproduce the independent RFC 9858 Test Case 1 (LMS_SHA256_M24_H5 with LMOTS_SHA256_N24_W8) byte for byte: the signer regenerates the published signature from its seed, and the verifier recovers the published public key.
- **A verified signature always consumes its key.** Whatever the signed message fixes, or what other people or time can change (a closed, frozen or paused account, a memo-required destination), is checked only after the signature verifies; a request that cannot run is skipped with an `ActionSkipped` event and a reason code. Accounts the message does not fix (the token program, the vault's associated token account) are checked before it, so whoever submits the transaction cannot burn the key with wrong ones.
- **Keys per cluster.** The phrase derives different vault ids and one-time keys on each cluster, so it never signs with the same one-time key on devnet and mainnet. Devnet keeps the original derivation.

## Run it

```bash
# Web app (Windows or any OS with Node 22)
cd app && npm install && npm run dev

# Programs (WSL / Linux / macOS with Agave 4.3 and Anchor 1.2.1)
cd onchain && bash scripts/wsl-build.sh
```

`app/.npmrc` disables install scripts; dependencies are pinned exactly. The web app has one page per part (`/`, `/atlas`, `/keys`, `/readiness`, `/qday`, `/watch`, `/weekly`, `/how`, `/developers`, `/vault`, `/bounty`, `/roadmap`); `app/vercel.json` serves `index.html` for every path outside `/assets/`, `/api/` and `/badge/`, so a new page needs no change there, and sets the security headers. The build writes the Qanary Badge files to `/badge/` (`app/src/badge/badge.ts`), which `app/vercel.json` sends with a policy of their own and, for a name it has no file for, answers with the neutral badge. Each protocol of the Atlas has a page as well (`/protocol/jupiter`), and so has each issue of the Weekly. A page with its own link card has an entry in `app/src/pageCards.ts`, from which the build writes its HTML file; Vercel serves that file at the page's path, and only `/atlas` needs two rewrites for it in `app/vercel.json`. The Content-Security-Policy in that file allows scripts only from the site itself, and `fetch` requests (`connect-src`) only to the site itself and the listed RPC and price hosts. That makes it harder for injected code to send a recovery phrase elsewhere, but a CSP cannot stop a page from navigating to another site, so it is a second line of defense, not a guarantee. A new RPC host (for example through `VITE_SOLANA_RPC` or `VITE_DEVNET_RPC`) must be added to `connect-src` there, and the build fails until it is. `npm test` runs the app's unit tests. CI checks the packages the site ships against npm's advisory database, and the whole tree, build tools included, for high-severity advisories.

`wsl-build.sh` builds only from the committed `Cargo.lock` and fails if the lock is stale or the build changes it; `onchain/Anchor.toml` pins Anchor 1.2.1 and Agave 4.3.0. CI (`.github/workflows/ci.yml`) builds both programs for SBF the same way and runs every Rust test against them, the LiteSVM suites included, and fails if the test count shown on the site is out of date. CI also checks formatting against `onchain/rustfmt.toml` and runs clippy with warnings as errors.

Two build settings choose where the devnet panels point: `VITE_CANARY_CLUSTER` (the Bounty, read on the home, Vault and Bounty pages) and `VITE_VAULT_CLUSTER` (the Vault, whose one-time keys are derived per cluster). Both default to `devnet`, and any value other than `devnet` or `mainnet` fails the build. Site copy, explorer links, the wallet's network, the RPC and the devnet faucet button follow them; a vault always reads the canary on its own cluster.

## Mainnet, canary first

The canary stays on devnet for now and moves to mainnet only if a grant pays for it; the Vault stays a devnet demo. If the canary does launch, these are the steps. Mainnet reuses the devnet program ids. The release build is optimized for size (`opt-level = "z"`, with the vault at level 2 so its verifier keeps the same speed; a test fails above 1.2M CU), which brings the Bounty to 138,136 bytes: about 0.703 SOL of rent at 5,080 lamports per byte, returned only if the program is closed. Both programs embed a [security.txt](https://github.com/neodyme-labs/solana-security-txt) pointing to [SECURITY.md](SECURITY.md).

1. `QANARY_MAINNET_PAYER=<payer.json> bash onchain/scripts/deploy-mainnet.sh` is a dry run: it prints the exact rent, fees and payer balance, checks every security.txt link, and refuses the default Solana CLI keypair. Add `--yes` to deploy. The Vault needs both its name as an argument and `QANARY_ALLOW_UNAUDITED_VAULT=1`. `QANARY_UPGRADE_AUTHORITY` hands the upgrade authority to another key after the deploy.
2. `node app/scripts/canary-setup.mjs --cluster mainnet --keypair <payer.json> --pool <lamports> --honeypot <lamports>` is also a dry run until `--yes`. It initializes the canary and funds the pool and the honeypot in one transaction, and refuses an existing mainnet canary.
3. Add the GitHub secret `WATCHDOG_MAINNET_KEYPAIR` (a fee-only key holding a little SOL; optional `MAINNET_RPC_URL`) and set the repository variable `MAINNET_CANARY=true`. The watchdog's mainnet job stays off until then; its alerts are labelled `canary-mainnet`. When an alert opens, follow [docs/canary-runbook.md](docs/canary-runbook.md).
4. Set `VITE_CANARY_CLUSTER=mainnet` on the host and redeploy the site.

## Prior art and how Qanary differs

Qanary Scan, Qanary Vault and Qanary Watch (a closed beta, not open to the public) each have prior art:

- **Change monitors.** [Helius Watchtower](https://github.com/helius-labs/watchtower), the Solana Foundation's [Solana Microscope](https://github.com/solana-foundation/solana-microscope), the Squads [multisig monitor](https://github.com/Solana-Multisig-Tools/multisig-monitor) and [Range](https://docs.range.org/alerting/introduction) alert a team when the programs and multisigs it watches change: upgrades, authority transfers, and member, threshold or time-lock changes.
- **Post-quantum vaults.** Blueshift published a [Winternitz vault](https://github.com/blueshift-gg/solana-winternitz-vault) for Solana in January 2025, holding lamports behind hash-based one-time signatures. Qanary Vault is another design in this space (a devnet demo, unaudited, with new work paused) and doubles as the reference program that reads the canary.
- **Exposure checks.** [QuantumTrace](https://quantumtrace.vercel.app) offers a free, read-only quantum-exposure check for Solana and EVM addresses.
- **Dependency maps.** [solgov.xyz](https://solgov.xyz) maps the dependencies between named Solana protocols and lists who can upgrade their programs, for more protocols than the Atlas covers.

What Qanary adds:

- **Answers for anyone who depends on a program or token**, not only for the team that runs it: who can change it, how strong that control is (one Ed25519 key, m of n multisig keys, a time lock, or no key at all), and how that was established (read from the account, confirmed by re-deriving the address, or inferred from transactions and marked unconfirmed). Scan reads the authorities of any Solana address; the census answers all three for the 62 programs behind Solana's 25 largest DeFi protocols and for 22 large tokens.
- **A repeatable public census.** [Solana quantum readiness](docs/readiness/2026-11.md) publishes aggregates only, from an open script that anyone can re-run, so the same questions can be asked again and changes show over time. November 2026 is the first edition.
- **Shared control, as data.** The [Atlas](https://qanary.xyz/atlas) follows each shared program to the multisig that can upgrade it and to the protocols that rely on it, counts the signer keys those multisigs have in common, and says what changed since the read before. A reader can check each shared program on chain from the page. [docs/atlas.md](docs/atlas.md) gives the method, the fields and the steps to run it again.
- **A canary flag that programs can read.** The bounty's `tripped` flag is set on-chain by proof that someone can sign with an Ed25519 key nobody holds (a bounty claim, or a drop in that key's honeypot), not by a trusted signer. It runs on devnet for now, where any program can read it and close its classical paths.

## Funding and independence

Qanary is free and open source under the Apache-2.0 license, and everything it runs is free to use: Scan, the Atlas, the key tracker, the readiness census, the devnet canary and the devnet vault demo. No paid tiers are offered, and nothing is for sale.

So far Qanary has been funded by small prizes. It is applying for grants. The census publishes aggregates only and does not rate any single protocol or token. The Atlas names protocols and programs, states who can change each program, and rates none of them.

Qanary does not sell a token. Holding any token that uses the Qanary name, $QANARY included, gives no claim on Qanary, its code or any revenue.

The plan, with no dates promised: a readiness census every quarter; Scan v2, which leads each result with who can change the address; the Atlas, which names DeFi protocols and shows who can upgrade their programs, and the migration page, which covers the same programs; the key tracker, which shows when a post-quantum key joins those that approve an upgrade, with a review of each post-quantum account program that appears on mainnet; Qanary Watch as a closed pilot beta, not open to the public; the canary on devnet, moving to mainnet only if a grant pays for it; and the Vault as a devnet demo, with research paused until an audit is funded. The site's Roadmap page shows the same plan.

## Honest claims

- Qanary does not make Solana, or any SPL token, quantum-proof. The vault protects the funds it holds; fee payers and other Ed25519 accounts stay classical.
- The canary is a public signal that an attacker chooses to send, not a detector. It cannot stop the first attacker, and a silent attacker who never touches it is never flagged. While it is untripped, a vault with a classical owner is exactly as safe as that owner's Ed25519 key, which is why wallet access is off by default.
- Both programs are upgradeable by a classical (Ed25519) deployer key, so a key-breaker could replace them. On mainnet the Bounty stays upgradeable until it is audited, so its pool is only as safe as that key; it is then made immutable. Before the Vault reaches mainnet, its upgrade authority must go to a post-quantum-governed program.
- The deployed devnet bytecode matches our own local build by hash. That is not a reproducible "verified build".
- Before signing, the app takes a lock across this site's tabs and checks this browser and every vault transaction since the current one-time key took over for a request that key already signed (a failed transaction from another device included), and will then only re-send that request. If it cannot read that whole history (an RPC error, or 1,000 or more transactions since the key took over), it signs nothing, so anyone who pays the fees to flood the vault's address with transactions can block post-quantum signing in this app. Two devices signing *different* requests at the same moment, before either lands, would still weaken the key; use one device at a time.
- Token withdrawals are not supported for mints with a transfer hook, the NonTransferable extension or a paused Pausable config, or into destinations that require memos or accept only confidential credits. The program skips such a request (the one-time key is consumed, nothing moves) instead of failing. Tokens must sit in the vault's associated token account. The web app only moves SOL.
- Qanary Scan reads through third-party public RPC endpoints (and Jupiter's price API), which can see which addresses are looked up and, for a program-derived address on a result, its recent transactions. A scan link keeps the address after `#` (`#a=`), which browsers never send to a server. An older `?a=` link sends it to qanary.xyz once, in the request that opens the page: the site's Referrer-Policy is `strict-origin`, so the page's own file requests do not repeat it. On the scanner page the address then moves into the fragment, and other pages drop it. Each completed scan also sends one empty POST to `/api/scan-count` on qanary.xyz (`app/api/scan-count.ts`), which adds one to a daily total. It carries no scanned address, cookie or Referer, but like any request to the site, Vercel's request logs briefly keep its time, IP address and browser. Counting stays off until an Upstash Redis database is connected through `KV_REST_API_URL` and `KV_REST_API_TOKEN` (or `UPSTASH_REDIS_REST_URL` and `UPSTASH_REDIS_REST_TOKEN`); set them for the Production environment only, or preview deployments add to the same total. Anyone can send the request, so the total is approximate.
- No quantum computer can break 256-bit elliptic-curve keys today. The public record is a 15-bit key (April 2026).
- The programs are unaudited research code running on devnet. Do not use them with real funds.

## Reports

- [Solana quantum readiness, November 2026](docs/readiness/2026-11.md): who can upgrade the 62 programs behind Solana's 25 largest DeFi protocols, and who can mint or freeze 22 large Solana tokens. Aggregates only, read-only, re-runnable with `app/scripts/readiness.mjs`. The site shows the same figures at [qanary.xyz/readiness](https://qanary.xyz/readiness), and a test keeps them equal to the report.
- [The Atlas](https://qanary.xyz/atlas): 50 large DeFi protocols on Solana: the programs several of them rely on, who can change them and what changed since the read before. Its data is `app/src/data/atlas.json`, and [docs/atlas.md](docs/atlas.md) says how it is read. The page shows a snapshot with its date and slot.
- [Qanary Weekly](https://qanary.xyz/weekly): what changed on those programs between two reads, with the news on the post-quantum migration. Its data is `app/src/data/history.json`, and [docs/weekly.md](docs/weekly.md) says how an issue is made. Each protocol has a page with its own changes, such as [qanary.xyz/protocol/jupiter](https://qanary.xyz/protocol/jupiter).
- [The key tracker](https://qanary.xyz/keys): the programs of the Atlas and others that much of Solana builds on, who approves an upgrade of each, and whether a post-quantum key is among them. The page counts the multisigs again from the chain when it opens. Its data is `app/src/data/keys.json`, and [docs/keys.md](docs/keys.md) says how it is read and what each field means.
- [The post-quantum migration of Solana](https://qanary.xyz/qday): which kinds of keys can approve an upgrade of the programs of the Atlas, read from the chain, and which steps of a move to post-quantum keys can be seen there. Counts only, no names. Its data is `app/src/data/pq.json`. One row, whether the teams have published a plan, comes from a search of public pages, with its counts in `app/src/data/pq-plans.json`. [docs/pq-migration.md](docs/pq-migration.md) says how both are made and what they do not prove.

## License

Apache License 2.0. See [LICENSE](LICENSE).
