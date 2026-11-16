# Qanary Scan: what a Solana result says

This page explains every label and line of a Solana result on qanary.xyz: what it is based on and when it shows. Every line states what was read and how it is known. Scan gives no score and no ranking. The EVM basic check is not covered here.

The [wording table](#13-exact-wording) at the end is the site's own text. `app/src/scanDoc.test.ts` fails when it differs from `app/src/copy.ts` in either direction, so the two stay identical.

A result reads from top to bottom:

1. the header: the kind of account, its address and who controls it;
2. the list "Who controls it", "Quantum exposure" and "Today";
3. "What to do today";
4. what the account holds or controls: the value, whether a token account is frozen, every authority row, the stake lockup;
5. "Not covered by this result";
6. the source line.

## 1. What Scan reads

- **Account data**, through the configured Solana RPC: `VITE_SOLANA_RPC` when the build sets it, otherwise the public RPC at solana-rpc.publicnode.com. Reads use the `confirmed` commitment, the default of `@solana/kit`; Watch reads at `finalized`.
- **Jupiter** (lite-api.jup.ag): a wallet's token holdings and token names, and USD prices (price v3).
- Scan reads Solana mainnet only. It is read-only: no wallet, no signature, nothing sent on-chain.

## 2. Who controls it

The header label, repeated as the first line of the list. When one authority row sets it, the list names that row, for example "Mint authority: Single-key controlled".

Some rows can move funds or change supply; the header is about those, called supply or fund authorities below:

- mint: the mint, freeze, permanent delegate, pause, transfer hook, close mint, transfer fee, withheld fee, confidential transfer and UI multiplier authorities;
- token account: the owner, the delegate and, on a native account, the close authority;
- stake and vote accounts: the withdrawer;
- durable nonce: the nonce authority;
- ProgramData and buffer: the upgrade or buffer authority;
- SPL Token multisig: its signers.

The other rows (interest rate, metadata update and metadata pointer authorities, staker, lockup custodian, authorized voter) are shown with their key kind but do not set the header.

| Label | Shown when |
|---|---|
| Single-key controlled | One Ed25519 key holds the authority that sets the header: an ordinary wallet address, a program's upgrade authority, or an authority row. |
| {m}-of-{n} multisig | An SPL Token multisig holds it: any m of its n signer slots can act. A signer listed twice fills two slots, as the token program counts them. |
| Program-controlled | A program-derived address holds it; such an address has no private key. A program-owned account is always program-controlled, because its owner program's code decides what can move. |
| Authority revoked or never set | Every supply or fund authority of the account is unset. The RPC writes a revoked and a never-set authority alike, as null, so the two cannot be told apart. A small-order address, which no key can sign for, counts as unset. |
| No upgrade key | A program, or its ProgramData account, has no upgrade authority. |
| Built-in | The program is built into the validator (the native loader). |
| Closed | The program's ProgramData account no longer exists. |
| No supply or fund authority | No supply or fund authority holds a key, but another row does, such as a metadata update, staker or voter key. |
| Not identified | Scan could not read the authority that would set the header: the field was missing or malformed, or the program's loader is not one Scan decodes. |
| Time-locked {m}-of-{n} multisig | Not shown yet: needs the census-engine slice. |
| DAO-controlled | Not shown yet: needs the census-engine slice. |

**Why "No upgrade key" and not "immutable".** A program without an upgrade authority cannot be upgraded by any key, but a network feature gate can still replace it, as one did the SPL Token program. So the label says what was read: there is no upgrade key.

**When a supply or fund authority was not read.** It could be a single key, so the header claims nothing weaker: it says "Not identified" unless a key that can act alone already sets it.

The badge colour repeats the words and adds nothing to them: red when one key can use the authority, orange for a multisig that needs several keys or for a program-derived address, green when no key holds it, blue when only a row outside the supply and fund authorities holds a key or for a program-owned account whose owner program no single key can upgrade, grey when it was not read or the program is closed.

## 3. Quantum exposure

The second line of the list. It states whether the keys behind the header are Ed25519 keys, which a large enough quantum computer could derive from their public keys.

| Shown when | Line |
|---|---|
| One Ed25519 key sets the header. | `qKey` |
| An SPL Token multisig sets it, and one of its keys can meet the threshold alone (a 1-of-n multisig, or one key listed in enough slots). | `qMultisigOne` |
| An SPL Token multisig sets it, and meeting the threshold takes k distinct Ed25519 keys. | `qMultisig` |
| An SPL Token multisig sets it, and its Ed25519 signer slots are fewer than its threshold. | `qMultisigPda` |
| A program-derived address sets it. | `qPda` |
| No key holds the authority: revoked or never set, no upgrade key, built-in or closed. | `qNone` |
| No supply or fund authority holds a key, but another row does. | `qOtherRows` |
| The authority was not read. | `qNotRead` |
| A program-owned account whose owner program has one Ed25519 upgrade key. | `qOwnerKey` |
| A program-owned account whose owner program is upgraded through a program-derived address. | `qOwnerPda` |
| A program-owned account whose owner program has no upgrade key, is built in or is closed. | `qOwnerNone` |
| A program-owned account whose owner program's upgrade authority was not read. | `qOwnerNotRead` |

**No result says an authority is controlled by post-quantum keys.** Nothing Scan reads can show that a key is post-quantum, and a named list of such keys was considered and rejected. A multisig of Ed25519 keys is not post-quantum either: each signer key stays quantum-exposed.

Whoever can upgrade a program can also replace every check it makes, post-quantum signature checks included. Results that show an upgrade authority, or a program-derived address whose program Scan does not identify, say so under "Not covered by this result" (`codeCheckBound`).

## 4. Today

When a result shows an Ed25519 key that can use an authority on its own, or a multisig whose Ed25519 signers can meet its threshold, the Today line says the key is not exploitable today. It gives the size of the largest elliptic-curve key broken on a quantum computer so far, from the record on the Q-Day page, against the 256 bits of an Ed25519 key.

- `todayKey`: one key can use an authority on the result: an Ed25519 wallet, a lone key, or a multisig one key can use.
- `todayMultisig`: otherwise, when an authority on the result is a multisig whose Ed25519 signers can meet its threshold; an attacker would have to derive enough of them to meet it.

The line is left out when no such key is shown: for example a program-derived wallet or authority, an SPL Token multisig whose Ed25519 signers cannot meet its threshold (`qMultisigPda`), or no key at all. Such a multisig's Ed25519 signers are still listed on their row.

## 5. Evidence levels

Every authority row, and the "Who controls it" line, states how it was read, in the same four words Watch uses (the authority engine's `evidence.mjs`). `app/src/evidenceWords.test.mjs` keeps them identical.

| Word | In Scan |
|---|---|
| verified on-chain | Scan read the field in the account data of this result and decoded it: the key kind (an Ed25519 key or a program-derived address), a multisig's threshold and signers, or no authority. A closed or built-in program is read from the account itself. |
| not identified | Shown as "controller not identified" after "verified on-chain" for a program-derived address: the address is verified to have no private key, but Scan does not identify the program, multisig or DAO that controls it. |
| not read | The field was missing or malformed in the read, so Scan claims nothing about it. Its row says "Not read", never "None". |
| inferred from history | Watch's word for a controller found in transaction history. Scan does not produce it yet. |

A token amount in a value line is verified on-chain and written out exactly, never rounded, so a tiny balance never reads as 0; its USD value is Jupiter's price, not an on-chain read.

## 6. "Sets the verdict"

When two or more supply or fund authorities hold a key or a program-derived address, one of their rows is marked "Sets the verdict", and the header describes that row. It is the row whose authority needs the fewest distinct Ed25519 keys to use:

- a lone key needs one;
- an SPL Token multisig needs as many distinct keys as it takes to fill its threshold, a key listed twice filling two slots;
- a program-derived address, or a multisig whose Ed25519 signers cannot meet its threshold, comes after any number.

Ties go to the order the card lists the rows in: mint, freeze, then the token extensions; on a token account, owner, delegate, close authority. That order is fixed and says nothing about which authority matters more.

No row is marked when fewer than two such authorities hold a key, when an unread authority leaves the header at "Not identified", or on program, program-owned account and wallet results. The mark states a count of keys; it is not a ranking.

## 7. What to do today

Every result has this block. Its first sentence gives the priority in words; the colours stay neutral.

| Priority | When |
|---|---|
| Nothing is urgent. One change can be made today. | An authority result (mint, ProgramData, buffer, SPL Token multisig, program, program-owned account) where one key can use an authority. |
| Nothing needs fixing today. Worth planning ahead. | Any other result with something to plan for: a key, a program-derived address, or admin keys a program keeps in its own state, which Scan does not read. |
| Nothing to do today for the keys this scan reads. | The address holds nothing, no key holds its authorities (a revoked mint, a built-in or closed program), or Scan could not read who controls it. |

**Wallets and the accounts a holder owns** (token, stake, vote and nonce accounts):

- an Ed25519 key or a multisig of them: `helpSolPlan` and the canary line (`helpSolWatch`, or `helpSolWatchLive` once the canary runs on mainnet). In the canary line, `{canary}` and `{vault}` are links to the Bounty and Vault pages (`helpCanaryLink`, `helpVaultLink`), and `{vaultCluster}` is the cluster the vault runs on. An Ed25519 wallet that holds something opens with `helpSolCalm` instead of the priority sentence;
- a program-derived address, or a multisig whose Ed25519 signers cannot meet its threshold: `actController` and `actMigrationOrder`.

**Mints, ProgramData, buffers, SPL Token multisigs, programs and program-owned accounts.** The lines follow "If you control it:", collected from every supply or fund authority on the result, not only the one that sets the header:

- `actMultisig` when a lone key holds one;
- `actThreshold` when a multisig one key can use holds one;
- `actController` when a program-derived address holds one;
- `actProgramState` for a program with no upgrade key, or a program-owned account whose owner program has none or is built in, because Scan does not read the keys a program keeps in its own state;
- `actMigrationOrder` whenever one of them holds a key or address. `actMultisig` never appears without it.

"If you hold or use it:" and `actUser` follow.

When Scan could not read who controls the account, the only line is `actRetry`.

Value never changes the priority, except that an address that holds nothing gets nothing to do. There are no USD thresholds and no score.

## 8. Value lines

- **Mint: "Supply these authorities act on".** The full supply (the raw supply divided by 10 to the power of the decimals, the formula the readiness census uses) times the Jupiter price. It is not what could be sold.
- **Token account: "Balance in this account".** The balance as the RPC reports it, with any UI multiplier or accrued interest applied, times the Jupiter price.
- **A delegate's allowance.** The delegate row states the most it can move, priced from the same lookup as the balance. A delegate cannot move the whole balance unless its allowance covers it. An allowance can also be larger than the balance: approving does not check the balance, and the owner's own transfers do not lower the allowance. The token program refuses any transfer larger than the balance, a delegate's included, so:
  - an allowance up to the balance is stated with its value (`valAllowance`, `valAllowanceUsd`);
  - an allowance above the balance is stated, and the row says the delegate can move the whole balance, valued at the balance (`valAllowanceOver`, `valAllowanceOverUsd`).

A mint with no supply or fund authority set gets no value block at all: nothing acts on the supply, and no price lookup runs. No value is shown either when the only set authorities are the close mint or withheld fee authority: neither acts on the supply, since a mint with supply cannot be closed and the withheld fee authority reaches only the transfer fees withheld. An authority that was not read counts as possibly set.

An amount of 0 shows "0 tokens" with no price lookup and no note.

No USD value is shown, and a note under the value says why, when:

- a mint scales its displayed amounts (a UI multiplier or accrued interest) and either no RPC is configured (the public RPC refuses the supply call, `getTokenSupply`) or the configured RPC's supply call fails, so the amount is not computed (`valNotComputed`);
- Jupiter has no price for the token (`valNoPrice`);
- the price lookup failed (`valPriceFailed`).

For a mint or a token account, the price lookup waits about 5 seconds at most. Prices fetched in the last 60 seconds are reused.

## 9. Stake lockup

A stake account's lockup ends at a unix time, at an epoch, or both. Until each one that is set has passed, a withdrawal also needs the lockup custodian's signature, as the stake program checks it. The lockup custodian row shows only while the lockup is in force; an ended lockup still says when it ended.

- The epoch of the read is its slot divided by 432,000, mainnet's epoch length with no warm-up, so it is right on mainnet only.
- Whether the date has passed uses the device clock, not the chain's clock.
- A date too far ahead to write as a calendar date is shown as its unix time.

## 10. Not covered by this result

The last block before the source line lists what the result does not cover. Each line shows only when it applies.

| Shown when | Line |
|---|---|
| Any program-derived address is shown: a program-derived wallet, an upgrade authority or authority row that is one, or a multisig signer that is one. | `covPdaNotIdentified` |
| A program result (unless it is closed), and every program-owned account. | `notChecked` |
| A mint without the token-metadata extension. | `covMetadata` |
| A token-account result. | `covTokenAccountMint` |
| Any Ed25519 key or SPL Token multisig is shown: an Ed25519 wallet, an upgrade key, or an authority row of any kind that holds one. | `custodyNotChecked` |
| An upgrade authority is shown (a program, a program-owned account's owner program, or a ProgramData account whose upgrade authority was read and is set), and whenever `covPdaNotIdentified` shows. | `codeCheckBound` |

So a program with no upgrade key, a built-in program and a closed program get no `codeCheckBound`, and a mint whose authorities are all unset gets `covMetadata` only, when it has no metadata extension.

## 11. Source line

For example: "Read-only · Solana mainnet · slot 466,443,963 · 2026-11-23 14:05 UTC · RPC: solana-rpc.publicnode.com · prices from Jupiter".

- **Slot.** The slot each RPC response came from. When they differ, the line gives the range: a load-balanced RPC can answer from different slots.
- **Time.** The device clock when the scan finished, in UTC.
- **RPC.** The host name only. `VITE_SOLANA_RPC` can carry an API key in its path or query (`?api-key=`), so the line never shows the URL, and Scan never logs it.
- **Jupiter.** "prices from Jupiter" when a price was used; "token balances and prices from Jupiter" when a wallet's holdings and at least one price came from Jupiter; "token balances from Jupiter" when the holdings came from Jupiter but no price did; nothing when Jupiter supplied nothing.

## 12. Result kinds

What each kind of result reads, and how many calls it makes.

| Result kind | What it reads | RPC calls | Jupiter calls |
|---|---|---|---|
| Wallet (system-owned, or no account yet) | Its key kind and SOL; token holdings from Jupiter, or from a configured RPC when Jupiter's holdings lookup fails | 1, plus 2 token-account calls when Jupiter's holdings fail and `VITE_SOLANA_RPC` is set | holdings 1, price 1 to 3, names 0 to 1 |
| Durable nonce account | The nonce authority | 2 | 0 |
| Program, upgradeable loader | The upgrade authority in its ProgramData account | 2 | 0 |
| Program, loader v4 | The authority in the program account | 1 | 0 |
| Program, BPF loader 1 or 2, native or unknown loader | The loader alone | 1 | 0 |
| ProgramData or buffer account | Its upgrade or buffer authority | 1 | 0 |
| Mint | Mint, freeze and extension authorities, SPL Token multisigs among them, and the supply | 2, plus 0 to 1 multisig lookup (retried once on failure); plus 1 supply call only for a scaling mint with an authority that acts on the supply (any supply or fund authority but the close mint and withheld fee authorities) when `VITE_SOLANA_RPC` is set | 0 to 1 price, only with an authority that acts on the supply, an amount above 0 and no price cached in the last 60 seconds |
| Token account | Owner, delegate and allowance, close authority, balance, and whether it is frozen | 3 (the owner is always looked up as a possible multisig) | 0 to 1, only for a balance above 0 and no cached price |
| SPL Token multisig, stake or vote account | Its signers, or its withdrawer, staker, custodian and lockup, or its withdrawer and voter | 2 | 0 |
| Program-owned account, owner upgradeable | Its owner program's upgrade authority | 3 | 0 |
| Program-owned account, owner loader v4 | Its owner program's authority | 2 | 0 |
| Program-owned account, owner built in or BPF loader 2 | Its owner program's loader | 2 | 0 |

A program-owned account whose owner is the token, stake or vote program, but whose type did not match, adds one more read.

**A frozen token account.** When the token account's state is frozen, a line above its authority rows says so (`tokenFrozen`): the token program refuses transfers out of it until the mint's freeze authority thaws it. The state comes from the same account read, with no extra call. The rows stay as they are: their keys hold each authority once the account is thawed, and where a program controls the mint's freeze authority, as for many NFTs, that program can let the account's delegate thaw it and move the tokens in one transaction. So the line never says that no key can move the tokens.

## 13. Exact wording

Every line above, as the site shows it. Placeholders in braces are filled in on the site.

| Key | Text |
|---|---|
| `vProgramControlled` | Program-controlled |
| `vNoCriticalAuthority` | No supply or fund authority |
| `vImmutable` | No upgrade key |
| `vClosed` | Closed |
| `vBuiltin` | Built-in |
| `notChecked` | Not checked: admin, config, pause or fee keys stored in program state. This card shows only who can upgrade the code. |
| `todayKey` | Not exploitable today: no quantum computer can derive an Ed25519 private key yet. The largest elliptic-curve key broken on one so far has {bits} bits; Ed25519 keys have {target}. |
| `todayMultisig` | Not exploitable today: a quantum attacker would have to derive enough signer keys to meet the multisig threshold, and no quantum computer can derive even one Ed25519 key yet. The largest elliptic-curve key broken on one so far has {bits} bits; Ed25519 keys have {target}. |
| `ctlSingleKey` | Single-key controlled |
| `ctlMultisig` | {m}-of-{n} multisig |
| `ctlTimeLocked` | Time-locked {m}-of-{n} multisig |
| `ctlDao` | DAO-controlled |
| `ctlRevoked` | Authority revoked or never set |
| `ctlNotIdentified` | Not identified |
| `axisControl` | Who controls it |
| `axisQuantum` | Quantum exposure |
| `axisToday` | Today |
| `axisControlRow` | {row}: {label} |
| `qKey` | Ed25519 key: quantum-exposed. Its address is its public key. |
| `qMultisigOne` | Ed25519 signer keys: quantum-exposed. One of them can meet the threshold alone. |
| `qMultisig` | Ed25519 signer keys: quantum-exposed. Meeting the threshold takes {k} of them. |
| `qMultisigPda` | Its Ed25519 signers cannot meet the threshold alone; the others are program-derived addresses with no private key, and their programs' own checks decide. |
| `qPda` | No private key: the controlling program's own checks decide. |
| `qNone` | No key holds this authority, so no key is quantum-exposed here. |
| `qOtherRows` | No supply or fund authority holds a key. The rows below show the kind of every other key. |
| `qNotRead` | Not determined: Scan could not read who controls this. |
| `qOwnerKey` | Its owner program can be upgraded by one Ed25519 key: quantum-exposed. |
| `qOwnerPda` | Its owner program is upgraded through a program-derived address: no private key; that program's own checks decide. |
| `qOwnerNone` | No key can upgrade its owner program. |
| `qOwnerNotRead` | Not determined: Scan could not read who can upgrade its owner program. |
| `evVerified` | verified on-chain |
| `evInferred` | inferred from history |
| `evNotIdentified` | not identified |
| `evNotRead` | not read |
| `evController` | controller {level} |
| `authNotRead` | Not read |
| `setsVerdict` | Sets the verdict |
| `actTitle` | What to do today |
| `prioStep` | Nothing is urgent. One change can be made today. |
| `prioPlan` | Nothing needs fixing today. Worth planning ahead. |
| `prioNone` | Nothing to do today for the keys this scan reads. |
| `actForController` | If you control it: |
| `actForUser` | If you hold or use it: |
| `actUser` | Nothing is needed from you today. This scan shows who can change it. |
| `actMultisig` | Move an authority that one key holds to a multisig, so that no single key can use it alone. A multisig of Ed25519 keys is not post-quantum: each signer key stays quantum-exposed. |
| `actThreshold` | Raise the threshold, or remove a signer listed more than once, so that at least two different keys must sign. The signers stay Ed25519 keys, which are quantum-exposed. |
| `actMigrationOrder` | Write down every key that controls this, starting with the ones on this scan, and the order you would move them in once Solana supports post-quantum accounts. |
| `actController` | Find out which multisig or program controls each program-derived address here, and check its signers and threshold. Scan does not identify it. |
| `actProgramState` | Check who holds the admin keys the program keeps in its own state. Scan does not read them. |
| `actRetry` | Scan could not read who controls this, so it suggests no action. Try again in a moment. |
| `helpSolCalm` | Nothing is broken, and nothing needs fixing today. Every standard Solana address is an Ed25519 public key, so every Solana wallet shows this. |
| `helpSolPlan` | There is no way to hide a Solana address's key. The plan is to move larger holdings once post-quantum wallets are available on Solana; Anza and Firedancer have picked Falcon for them. |
| `helpSolWatch` | Meanwhile, {canary}: an on-chain flag that flips once someone proves Ed25519 keys can be broken, on devnet until its mainnet launch. You can also {vault} on {vaultCluster}. |
| `helpSolWatchLive` | Meanwhile, {canary}: an on-chain flag on mainnet that flips once someone proves Ed25519 keys can be broken. You can also {vault} on {vaultCluster}. |
| `helpCanaryLink` | watch the canary |
| `helpVaultLink` | try the post-quantum vault |
| `valSupplyTitle` | Supply these authorities act on |
| `valBalanceTitle` | Balance in this account |
| `valTokens` | {amount} tokens |
| `valSupplyNote` | Full supply times the Jupiter price, not what could be sold. |
| `valBalanceNote` | Balance times the Jupiter price. |
| `valAllowance` | This delegate can move up to {amount} tokens. |
| `valAllowanceUsd` | This delegate can move up to {amount} tokens ({usd} at the Jupiter price). |
| `valAllowanceOver` | This delegate's allowance is {amount} tokens, more than this account holds, so it can move the whole balance. |
| `valAllowanceOverUsd` | This delegate's allowance is {amount} tokens, more than this account holds, so it can move the whole balance ({usd} at the Jupiter price). |
| `valNoPrice` | Jupiter has no price for this token, so no USD value is shown. |
| `valPriceFailed` | The price could not be loaded right now, so no USD value is shown. Try again in a moment. |
| `valNotComputed` | This token scales its displayed amounts (a UI multiplier or accrued interest), and this read did not compute them, so no amount or value is shown. |
| `lockupUntil` | Locked until {date}. Until then, a withdrawal also needs the lockup custodian's signature. |
| `lockupUntilEpoch` | Locked until epoch {epoch}; this read is in epoch {current}. Until then, a withdrawal also needs the lockup custodian's signature. |
| `lockupUntilBoth` | Locked until {date} and epoch {epoch}; this read is in epoch {current}. Until both have passed, a withdrawal also needs the lockup custodian's signature. |
| `lockupEnded` | No lockup in force: it ended {date}. |
| `lockupEndedEpoch` | No lockup in force: it ended at epoch {epoch}. |
| `lockupEndedBoth` | No lockup in force: it ended {date} and at epoch {epoch}. |
| `tokenFrozen` | Frozen: the token program refuses transfers out of this account until the mint's freeze authority thaws it. |
| `covTitle` | Not covered by this result |
| `covPdaNotIdentified` | Not identified: the program, multisig or DAO behind each program-derived address shown here. |
| `covMetadata` | Not checked: a metadata account outside the mint (such as Metaplex) and its update authority, which can change the token's name, symbol and image. |
| `covTokenAccountMint` | Not checked here: the mint's freeze authority and, on Token-2022, its permanent delegate, which can also freeze or move these tokens. Scan the mint to see them. |
| `custodyNotChecked` | Not visible on-chain: how each key shown here is kept and who holds it (a hardware wallet, a custodian, a browser wallet). |
| `codeCheckBound` | Whoever can upgrade the code can also replace every check it makes, post-quantum signature checks included. |
| `srcSolana` | Read-only · Solana mainnet |
| `srcSlot` | slot {slot} |
| `srcSlots` | slots {min} to {max} |
| `srcRpc` | RPC: {host} |
| `srcPrices` | prices from Jupiter |
| `srcHoldings` | token balances and prices from Jupiter |
| `srcBalances` | token balances from Jupiter |
