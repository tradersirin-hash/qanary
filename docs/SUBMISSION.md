# Qanary: submission notes

*The hackathon submission as written in October 2026, kept as that record, except for changes made in November 2026 because the plan changed: the paid tiers (in the business model, the demo script and the next steps) and a line about the token were removed or replaced with the current position, and a Token section was added. Each changed place is marked "November 2026". The current plan is in the README and on the site's Roadmap page.*

Live: https://qanary.xyz · Code: https://github.com/tradersirin-hash/qanary · X: https://x.com/Qanaryxyz

## One-liner

Qanary is the quantum canary for Solana: a scanner that shows what a quantum computer could take, a vault that keeps funds behind hash-based post-quantum signatures, and a public on-chain flag that closes classical paths once someone proves elliptic-curve keys can be broken.

## Problem

- Every standard Solana address is an Ed25519 public key, so every wallet's key is public by design.
- In March 2026 Google Quantum AI estimated that 256-bit elliptic-curve keys could fall to under 500,000 physical qubits, minutes per key. Expert surveys put a cryptographically relevant quantum computer at 28–49% within 10 years.
- Solana's core teams (Anza, Firedancer) picked Falcon for future post-quantum wallets but say no change is required today (solana.com, April 2026). Holders cannot see what is exposed, and nobody gets warned when the threat arrives.

## What we built

1. **Qanary Scan** (live web app). Paste any Solana or EVM address. It shows whether the key is exposed, the value behind it, and every authority that controls the account: upgrade authority, mint and freeze authority, Token-2022 permanent delegate, stake withdrawer, nonce authority and more. When an authority is an SPL Token multisig, it lists the signers and how many must sign. A sourced Q-Day clock tracks attack-cost estimates and migration deadlines.
2. **Qanary Vault** (Anchor program). SOL and SPL tokens (program-level; the web app moves SOL only) behind LM-OTS one-time signatures (RFC 8554, NIST SP 800-208 parameter set `LMOTS_SHA256_N24_W8`). A signature is 652 bytes, so it fits a normal transaction any wallet can pay for. Each action commits to the next key: keys never repeat, and the vault address never changes. A 24-word phrase is the only secret.
3. **Qanary Bounty** (Anchor program). A SOL bounty behind an Ed25519 key that nobody knows the private key of (a nothing-up-my-sleeve curve point, reproducible by anyone). Claiming it requires breaking Ed25519 and permanently sets a public `tripped` flag. A honeypot balance at the same key also trips it once the watchdog sees a drop.

The vault reads the canary: an optional Ed25519 owner (off by default, added only by a post-quantum signature) can withdraw day to day while the canary lives. Once it trips, only post-quantum signatures can move funds. The canary is a signal the attacker chooses to send, not a detector; we say so in the app.

## Why it matters

- Real cryptography, not branding: LM-OTS hash-based signatures (RFC 8554, with a NIST SP 800-208 parameter set), verified on-chain with the `sol_sha256` syscall.
- Usable today: no protocol change, no special wallet. Phantom pays the fee; the browser signs the post-quantum part.
- A public good: the canary flag is a primitive any Solana program can read.

## Proof on devnet

A full vault round trip made through the web app (vault `HUC9wWKzvFeokxfiEDMvSRaJw8WWWA8kgR7TrYXQRN3g`):

1. Create the vault: [3aysTkNm…](https://explorer.solana.com/tx/3aysTkNmC5jyS8JazvBVwnJo5jS1dVk5yAKxQNpzMyjHvr38A6pBEsDepThQU8JJT3YcksY6NTnxMWYbN6zQgqsG?cluster=devnet)
2. Deposit SOL: [5SMFR5Bf…](https://explorer.solana.com/tx/5SMFR5BfRN3DoAamAbhpzNr263fWpxL9FTV8bPJajt7MjwA9jTTtAEJAG8dGsZhhutdApL9bdSp3fxLzaugaXkZc?cluster=devnet)
3. Withdraw with a 652-byte LM-OTS signature verified on-chain (386,179 compute units): [3T3aHpW3…](https://explorer.solana.com/tx/3T3aHpW3qtciZPLDtCUA7Nk6sqz6EwaPZnYjEuU9Ritfs9Kp4GLKXpwyrrSWoPGiLzkGb5SxNSSbMEZs31gf8MBS?cluster=devnet)

Programs: vault [`DoYraMDno33DYCUytDMvdGWWcsNz1Qm983K15pHnzaqu`](https://explorer.solana.com/address/DoYraMDno33DYCUytDMvdGWWcsNz1Qm983K15pHnzaqu?cluster=devnet), bounty [`HhrtGaEUk6Tar4cdCHkgTZj7jY5YXha4wjfdm8EteXRV`](https://explorer.solana.com/address/HhrtGaEUk6Tar4cdCHkgTZj7jY5YXha4wjfdm8EteXRV?cluster=devnet).

## Business model

*Replaced in November 2026.* Qanary offers no paid tiers: everything is free and open source, funded so far by small prizes, and Qanary is applying for grants. See "Funding and independence" in the README.

## Demo script (about 2 minutes)

Each part has its own page (`/`, `/how`, `/vault`, `/bounty`, `/qday`, `/roadmap`).

1. **Scan** (30 s). Paste a large exchange wallet: "over a billion dollars behind one public key". Paste the USDC mint: mint and freeze authority are each a 2-of-4 multisig, and all eight signers are plain Ed25519 keys. Open the Q-Day page.
2. **Vault** (50 s). Open the Vault page and connect Phantom on devnet. Create a vault: show the 24-word phrase. Deposit 0.5 SOL. Withdraw 0.1 SOL with a post-quantum signature: the explorer shows the transaction, and the vault's key counter moves from 0 to 1.
3. **Canary** (25 s). On the Bounty page, show the bounty pool and honeypot. Explain: the day someone signs for this key, the flag flips and every vault's classical path closes. Back on the Vault page (the open vault stays loaded), show the wallet-withdraw button disappearing when the canary is tripped (devnet test or recording).
4. **Roadmap** (15 s). *Replaced in November 2026.* Everything is free and open source; the Roadmap page shows the plan and how Qanary is funded.

## Honest limits

- Unaudited; devnet only. Both programs are still upgradeable by a classical (Ed25519) deployer key.
- The devnet bytecode matches our own local build by hash; that is not a reproducible "verified build".
- Token withdrawals are not supported for mints with a transfer hook, NonTransferable or a paused Pausable config, or into destinations that require memos or accept only confidential credits; the program skips such a request (the key is consumed, nothing moves). Tokens must sit in the vault's associated token account. The web app only moves SOL.
- The scanner reads through third-party public RPC endpoints (and Jupiter's price API), which can see which addresses are looked up.
- The vault protects the funds it holds. Fee payers and other Ed25519 accounts stay classical.
- The canary cannot stop the first or a silent attacker; until it trips, wallet access is only as safe as the wallet's key.
- One-time keys must never sign two different messages: signatures are deterministic, the browser blocks conflicting requests, and the program consumes a key on every verified signature. Two devices used at once remain a risk.
- No quantum computer can break 256-bit elliptic-curve keys today. The public record is a 15-bit key (April 2026).

## Next

- Audit, then mainnet.
- Token-2022 and SPL withdrawals in the web app (already in the program).
- Canary flag adopted by other programs (multisigs, treasuries).

*Two items removed in November 2026: a paid product and a line about the token.*

## Token

*Added in November 2026.* Qanary does not sell a token. Holding any token that uses the Qanary name, $QANARY included, gives no claim on Qanary, its code or any revenue.
