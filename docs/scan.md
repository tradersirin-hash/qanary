# Qanary Scan: what a Solana result says

This page explains every label and line of a Solana result on qanary.xyz: what it is based on and when it shows. Every line states what was read and how it is known. Scan gives no score and no ranking. The EVM basic check is not covered here.

The [wording table](#15-exact-wording) at the end is the site's own text. `app/src/scanDoc.test.ts` fails when it differs from `app/src/copy.ts` in either direction, so the two stay identical.

A result reads from top to bottom:

1. the header: the kind of account, its address and who controls it;
2. the list "Who controls it", "Quantum exposure", "Time lock" (when the controller behind the header has one to state) and "Today";
3. "What to do today";
4. what the account holds or controls: the value, whether a token account is frozen, every authority row with the controller behind a program-derived address, the stake lockup, and for a scanned multisig, DAO or stake pool every address it signs as;
5. "Not covered by this result";
6. the source line.

## 1. What Scan reads

- **Account data**, through the configured Solana RPC: `VITE_SOLANA_RPC` when the build sets it, otherwise the public RPC at solana-rpc.publicnode.com. Reads use the `confirmed` commitment, the default of `@solana/kit`; Watch reads at `finalized`.
- **The controller lookup**, for a program-derived address on a result: the same RPC is also asked for the address's account, for its controller's account when Qanary's list of known controllers has one, and otherwise for its latest transactions (`getSignaturesForAddress`, `getTransaction`), and where its transaction history starts (`getFirstAvailableBlock`, `getBlockTime`), within the limits in [section 7](#7-who-stands-behind-a-program-derived-address). The lookup never asks another host, for history or anything else. It reads at `confirmed` too.
- **Jupiter** (api.jup.ag): a wallet's token holdings and token names, and USD prices (price v3).
- Scan reads Solana mainnet only. It is read-only: no wallet, no signature, nothing sent on-chain.

## 2. Who controls it

The header label, repeated as the first line of the list. When one authority row sets it, the list names that row, for example "Mint authority: Single-key controlled".

Some rows can move funds or change supply; the header is about those, called supply or fund authorities below:

- mint: the mint, freeze, permanent delegate, pause, transfer hook, close mint, transfer fee, withheld fee, confidential transfer and UI multiplier authorities, and on a mint the RPC returned undecoded, its Token-2022 extensions;
- token account: the owner, the delegate and, on a native account, the close authority;
- stake and vote accounts: the withdrawer;
- durable nonce: the nonce authority;
- ProgramData and buffer: the upgrade or buffer authority;
- SPL Token multisig: its signers;
- a scanned multisig, governance account or stake pool: its members, the governance account itself, or the pool's withdraw authority.

The other rows (interest rate, metadata update and metadata pointer authorities, staker, lockup custodian, authorized voter, a stake pool's manager) are shown with their key kind but do not set the header.

| Label | Shown when |
|---|---|
| Single-key controlled | One Ed25519 key holds the authority that sets the header: an ordinary wallet address, a program's upgrade authority, or an authority row. |
| {m}-of-{n} multisig | An SPL Token multisig holds it: any m of its n signer slots can act. A signer listed twice fills two slots, as the token program counts them. Or a Squads v4, Squads v3 or Coral multisig controls it ([section 7](#7-who-stands-behind-a-program-derived-address)): m is its threshold and n the members who can vote; in Squads v3 and Coral every member can. |
| Time-locked {m}-of-{n} multisig | A Squads v4 multisig controls it, with a time lock above 0 and no config authority that can sign, so an approved transaction waits before it can run ([section 4](#4-time-lock)). |
| DAO-controlled | A verified SPL Governance account controls it: the authority is the governance account itself or its native SOL treasury. |
| Program-controlled | A program-derived address holds it; such an address has no private key. That includes a stake pool's withdraw authority and a program-derived address whose controller is not identified. A program-owned account is always program-controlled, because its owner program's code decides what can move. |
| Authority revoked or never set | Every supply or fund authority of the account is unset. The RPC writes a revoked and a never-set authority alike, as null, so the two cannot be told apart. A small-order address, which no key can sign for, counts as unset. |
| No upgrade key | A program, or its ProgramData account, has no upgrade authority. |
| Built-in | The program is built into the validator (the native loader). |
| Closed | The program's ProgramData account no longer exists. |
| No supply or fund authority | No supply or fund authority holds a key, but another row does, such as a metadata update, staker or voter key. |
| Not identified | Scan could not read the authority that would set the header: the field was missing or malformed, the program's loader is not one Scan decodes, or the Token-2022 extensions of an undecoded mint were not read. |

**Why "No upgrade key" and not "immutable".** A program without an upgrade authority cannot be upgraded by any key, but a network feature gate can still replace it, as one did the SPL Token program. So the label says what was read: there is no upgrade key.

**When a supply or fund authority was not read.** It could be a single key, so the header claims nothing weaker: it says "Not identified" unless a key that can act alone already sets it.

The badge colour repeats the words and adds nothing to them: red when one key can use the authority (a lone key, a multisig one key can use, or a multisig controller that one member or an Ed25519 config authority can act for alone), orange for a multisig that needs several keys, a DAO, a stake pool or a program-derived address, green when no key holds it, blue when only a row outside the supply and fund authorities holds a key or for a program-owned account whose owner program no single key can upgrade, grey when it was not read or the program is closed.

## 3. Quantum exposure

The second line of the list. It states whether the keys behind the header are Ed25519 keys, which a large enough quantum computer could derive from their public keys.

| Shown when | Line |
|---|---|
| One Ed25519 key sets the header. | `qKey` |
| An SPL Token multisig sets it, and one of its keys can meet the threshold alone (a 1-of-n multisig, or one key listed in enough slots). | `qMultisigOne` |
| An SPL Token multisig sets it, and meeting the threshold takes k distinct Ed25519 keys. | `qMultisig` |
| An SPL Token multisig sets it, and its Ed25519 signer slots are fewer than its threshold. | `qMultisigPda` |
| A Squads or Coral multisig sets it, and one Ed25519 member can propose, approve and execute a transaction alone. | `qMembersOne` |
| A Squads or Coral multisig sets it, and that takes k distinct Ed25519 members ([section 7](#7-who-stands-behind-a-program-derived-address)). | `qMembers` |
| A Squads or Coral multisig sets it, and its Ed25519 members cannot do it on their own. | `qMembersPda` |
| A Squads v4 multisig whose config authority is one Ed25519 key sets it. | `qConfigKey` |
| A Squads v4 multisig whose config authority is a program-derived address sets it, and no single member can act alone. | `qConfigPda` |
| An SPL Governance account sets it. | `qDao` |
| A program-derived address sets it: a stake pool's withdraw authority, or an address whose controller is not identified. | `qPda` |
| A native post-quantum key sets it: the address derives from the public key in a transaction that key signed ([section 7](#7-who-stands-behind-a-program-derived-address)). | `qPqKey` |
| No key holds the authority: revoked or never set, no upgrade key, built-in or closed. | `qNone` |
| No supply or fund authority holds a key, but another row does. | `qOtherRows` |
| The authority was not read. | `qNotRead` |
| A program-owned account whose owner program one Ed25519 key can upgrade: its upgrade key, or behind a program-derived upgrade authority a multisig one member can act for alone or whose config authority is an Ed25519 key. | `qOwnerKey` |
| A program-owned account whose owner program is upgraded through a Squads or Coral multisig, and an upgrade takes k distinct Ed25519 members ([section 7](#7-who-stands-behind-a-program-derived-address)). | `qOwnerMembers` |
| A program-owned account whose owner program is upgraded through an SPL Governance account. | `qOwnerDao` |
| A program-owned account whose owner program is upgraded through any other program-derived address: one whose controller is not identified, a stake pool's withdraw authority, or a multisig whose Ed25519 members cannot act on their own or whose config authority is a program-derived address. | `qOwnerPda` |
| A program-owned account whose owner program one native post-quantum key can upgrade. | `qOwnerPqKey` |
| A program-owned account whose owner program has no upgrade key, is built in or is closed. | `qOwnerNone` |
| A program-owned account whose owner program's upgrade authority was not read. | `qOwnerNotRead` |

**A result names a post-quantum key in one case only:** a native key, which signs transactions itself, as [SIMD-0759](https://github.com/solana-foundation/solana-improvement-documents/blob/main/proposals/0759-typed-transaction-signers.md) proposes. Its address derives from its public key, so a transaction it signed proves it. Mainnet takes no such key yet; the rule was tried on Edgenet, the public test cluster, and transactions recorded there are in the tests. The line says which kind of key signs. It does not say how the key is kept, and one key is still one key: the header reads "Single-key controlled".

**No result says an authority is controlled by post-quantum keys through a program.** Some programs check a post-quantum signature before they sign for an address, and an account of such a program can name its signature scheme or the program that checks it. Scan does not decode these accounts: it reports them like any other program-owned account or program-derived address. A named list of post-quantum keys was considered and rejected. A multisig of Ed25519 keys is not post-quantum either: each signer or member key stays quantum-exposed.

Whoever can upgrade a program can also replace every check it makes, post-quantum signature checks included. Results that show an upgrade authority, or a program-derived address, say so under "Not covered by this result" (`codeCheckBound`).

## 4. Time lock

The third line of the list, shown when the authority that sets the header has a Squads, Coral or SPL Governance controller, and on a program-owned account when its owner program's upgrade authority has one. It states a fact; a time lock never changes the header's colour, the row marked "Sets the verdict" or the priority of what to do today.

| Shown when | Line |
|---|---|
| A Squads v4 multisig with a time lock above 0 and no config authority, or one no key can sign for. | `tlWaits` |
| A Squads v4 multisig with a time lock of 0 and no config authority, or one no key can sign for. | `tlNone` |
| A Squads v4 multisig with an Ed25519 or program-derived config authority and a time lock above 0. | `tlConfig` |
| A Squads v4 multisig with an Ed25519 or program-derived config authority and a time lock of 0. | `tlConfigNone` |
| A Squads v3 or Coral multisig, which has no time lock. | `tlNoneType` |
| An SPL Governance account: Scan does not read its hold-up time. | `tlNotRead` |

**The config authority.** A Squads v4 multisig's config authority can change its members, threshold and time lock without a vote. A time lock it can change does not hold back that authority, so the header says "Time-locked" only when no config authority is set. All zeros means none: the members then vote on such changes. Any other config authority has to sign every change, so one set to an address no key can sign for (a small-order address) can never make one: the members, threshold and time lock stay as they are. Scan treats it as no config authority for the header, the keys to act and the time lock, says so under the row (`ctlrConfigBurned`), and suggests no time lock.

A duration is written in days (d), hours (h), minutes (min) and seconds (s), hours being the largest unit below 48 hours, with at most two units: 86,400 seconds is "24 h", 183,600 seconds "2 d 3 h". When the two units leave a remainder out, the exact seconds follow, as in "1 h 1 min (3,661 s)".

## 5. Today

When a result shows an Ed25519 key that can use an authority on its own, or several Ed25519 keys that together can (the signers of a multisig, or the members of a multisig controller), the Today line says the key is not exploitable today. It gives the size of the largest elliptic-curve key broken on a quantum computer so far, from the record on the post-quantum migration status page (`/qday`), against the 256 bits of an Ed25519 key.

- `todayKey`: one key can use an authority on the result: an Ed25519 wallet, a lone key, a multisig one key can use, a multisig controller one member can act for alone, or an Ed25519 config authority.
- `todayMultisig`: otherwise, when an authority on the result is an SPL Token multisig whose Ed25519 signers can meet its threshold, or a multisig controller whose Ed25519 members need two or more of them to act; an attacker would have to derive enough of them.

The line is left out when no such key is shown: for example a program-derived wallet or authority whose controller is not identified, a DAO, a stake pool, an SPL Token multisig whose Ed25519 signers cannot meet its threshold (`qMultisigPda`), or no key at all. Such a multisig's Ed25519 signers are still listed on their row.

## 6. Evidence levels

Every authority row, and the "Who controls it" line, states how it was read, in the same four words Watch uses (the authority engine's `evidence.mjs`). `app/src/evidenceWords.test.mjs` keeps them identical.

| Word | In Scan |
|---|---|
| verified on-chain | Scan read the field in the account data of this result and decoded it: the key kind (an Ed25519 key or a program-derived address), a multisig's threshold and signers, or no authority. A closed or built-in program is read from the account itself. After it, "controller verified on-chain" names a controller Scan verified, as below. |
| not identified | Shown as "controller not identified" after "verified on-chain" for a program-derived address: the address is verified to have no Ed25519 private key, but Scan did not identify the program, multisig or DAO that controls it. A line under the row says why ([section 7](#7-who-stands-behind-a-program-derived-address)). The program-derived signers of an SPL Token multisig, and the members, config authority, manager and staker a controller lists, carry no evidence word of their own; "Not covered by this result" names them (`covPdaNotIdentified`). |
| not read | The field was missing or malformed in the read, so Scan claims nothing about it. Its row says "Not read", never "None". |
| inferred from history | Watch's word for a controller found in transaction history and not confirmed. Scan does not produce it. |

**"controller verified on-chain"** needs all of this: Scan read the controller's account (a Squads v4 or v3 multisig, a Coral multisig, an SPL Governance governance account or a stake pool), checked the program that owns it and its layout, and either the address is that account, or Scan derived the address from it exactly: a Squads v4 vault, a Squads v3 authority (1 or above: the Squads v3 program signs as the multisig's own address, authority 0, only to run the multisig's own instructions), the Coral signer from the nonce the account stores, the governance account's native SOL treasury, or the pool's withdraw authority from the bump it stores. A transaction that names both only tells Scan where to look; it is never the evidence. A native post-quantum key is the one exception, because it has no account: there the evidence is the transaction itself, which holds the public key that the address derives from.

A token amount in a value line is verified on-chain and written out exactly, never rounded, so a tiny balance never reads as 0; its USD value is Jupiter's price, not an on-chain read.

## 7. Who stands behind a program-derived address

A program-derived address has no Ed25519 private key: a program signs as it, or a native post-quantum key does, whose address is off the curve too. For a program-derived wallet, and for every program-derived address on an authority row, Scan looks up which controller that is, with these exceptions:

- the signers of an SPL Token multisig, and the members, config authority, manager and staker a controller lists, are shown with their key kind only;
- on a scanned multisig, governance account or stake pool's card, the manager, the staker and the program's upgrade authority are not looked up; when one is a program-derived address, its row says so (`nidOnCard`), and scanning that address looks it up.

**Controllers Scan decodes:**

- a Squads v4 multisig: its threshold, time lock and config authority, and each member's key kind and permissions (propose, vote, execute). It signs as its vaults;
- a Squads v3 multisig: its threshold and each member's key kind. It signs as its authorities 1 and above, and as its own address (authority 0) only to run the multisig's own instructions;
- a Coral (Serum) multisig: its threshold and each owner's key kind. It signs as the signer address derived from the nonce it stores;
- an SPL Governance governance account: its program, its realm, and whether the program is in the Realms program list (a program outside it counts only when it prints SPL Governance's instruction log lines). It signs as itself and as its native SOL treasury;
- a stake pool of the SPL stake pool program: its manager, staker and pool mint. It signs as its withdraw authority, which holds the pool's stake and mints its pool token.

**A native post-quantum key** is not a controller account but a key that signs as the address itself. Scan names it when one of the address's latest transactions is signed by it: the signature entry holds the scheme, a bump and the public key, and the address must derive from them. A key that has not signed a transaction yet, or not within the transactions Scan reads, cannot be told apart from any other address off the curve, and its controller reads "not identified". Scan does not look for such keys among the members of a multisig; the [key tracker](keys.md) does.

**Where a controller comes from:**

- the address's own account: a governance account used as an authority is its own controller. A mint or token-account result reads it with its other authorities, so this costs no request;
- Qanary's list of known controllers: `app/src/data/controllers.json` maps program-derived authorities to the controller account each one derived from when Qanary read the programs and tokens it lists. The list only tells Scan where to look. Scan reads that account during the scan and derives the address from it, exactly as for a controller named by a transaction, and shows what the account says now. An entry whose account is closed, has changed, or no longer derives the address is ignored, and the lookup goes on as if the list did not have it. The list is tried for every row the lookup covers, supply and fund authority or not;
- the address's latest transactions on the same RPC, when neither of these gave its controller: a transaction that lists the address next to a Squads, Coral, SPL Governance or stake-pool instruction names a candidate, as does a Squads multisig in the same transaction. Scan then reads the candidate's account and derives the address from it;
- a scanned controller: scanning a multisig, governance account or stake pool shows a card that lists every address it signs as (a Squads v4 multisig's vaults 0 to 3; a Squads v3 multisig's own address and its authorities 1 to 4), with their SOL and a Scan button.

The line under a named controller says which of these it was: `ctlrFoundAccount`, `ctlrFoundKnown`, `ctlrFoundTx` or, on a scanned stake pool's card, `ctlrFoundCard`. For a native post-quantum key it is `ctlrFoundPqKey`. The evidence is the same for all the others: the account was read and the address derives from it, or is that account.

**Limits, per result.** The lookup makes at most 12 requests in 6 seconds, with at most 10 accounts in each. It tries at most 10 accounts from the list of known controllers, read together with the addresses' own accounts; an address confirmed this way needs no history and takes none of the places below. It reads the history of at most 2 addresses, the supply and fund authorities in card order; of each, the latest 40 signatures and at most 4 transactions, and 6 transactions in all. When an upgrade authority's own 40 signatures name no controller, the history of the program's ProgramData account (of a loader-v4 program, the program account) is read too, if its last deploy falls within the RPC's history. Rows outside the supply and fund authorities are looked up in their own accounts and in the list of known controllers, and not in history.

**The RPC's history.** A public RPC serves only recent transactions: on 2026-11-16, solana-rpc.publicnode.com served about the last 38 hours, and older history came back empty, with no error. Scan states the start the RPC reports. An authority whose controller has not acted since then stays not identified, unless the list of known controllers has it; an archival RPC set as `VITE_SOLANA_RPC` reaches further back.

**When a controller is not identified**, the line under the row says why:

| Shown when | Line |
|---|---|
| The RPC reports its history from slot 0, and none of it lists the address. | `nidFull` |
| No transaction the RPC serves lists the address; the line gives the date the RPC's history starts. | `nidFrom` |
| The same, when the RPC gave the slot its history starts at but not its date. | `nidFromSlot` |
| No transaction lists the address, and the RPC did not say where its history starts. | `nidNone` |
| Scan read the address's latest transactions, back to the time given, and none names a controller account from which the address derives. | `nidNotMatched` |
| The same, when the transactions carry no time. | `nidNotMatchedNoTime` |
| The same, for one transaction. | `nidNotMatchedOne`, `nidNotMatchedOneNoTime` |
| The address's latest transactions all failed on-chain, or other addresses used the result's 6 transactions. | `nidNoneRead` |
| The lookup used its 12 requests. | `nidCalls` |
| The lookup reached its 6 seconds. | `nidTime` |
| The lookup reached its 1,500 address derivations. | `nidDerivations` |
| The RPC refused a read (HTTP 401 or 403, or an unknown method or invalid parameters). | `nidRefused` |
| A read failed, after one retry. | `nidFailed` |
| A row outside the supply and fund authorities, read from its account only. | `nidNotTried` |
| A third supply or fund authority, or more. | `nidSkipped` |
| A controller account larger than the 4,096 bytes Scan reads did not decode. | `nidCut` |
| The address is a Squads v4 multisig account. | `nidV4Multisig` |
| The address is a Squads v3 multisig account. | `nidV3Multisig` |
| The browser has no Web Crypto, which deriving addresses needs. | `nidNoCrypto` |
| A row on a scanned multisig, governance account or stake pool's card: its manager, its staker or its program's upgrade authority. | `nidOnCard` |

**A Squads v4 multisig account used as an authority** is not identified. The Squads v4 program signs as the multisig's vaults, and nothing Scan reads shows it signing as the multisig account itself. Scanning the multisig shows its members and its vaults.

**A Squads v3 multisig account used as an authority** is not identified either. It is the multisig's authority 0, and the Squads v3 program signs as it only to run the multisig's own instructions, such as a change of members: it refuses any other program's instruction at that index, so no vote of the members makes it sign for a mint, an upgrade or any other program. The members' transactions sign as its authorities 1 and above. Scanning the multisig shows its members and the authorities it signs as.

**Not read:** Squads v4 spending limits; a DAO's vote thresholds, council, hold-up time and who holds its voting power; who can upgrade the program behind a controller (scan that program to see it); the controllers of program-derived members, config authorities, managers and stakers; transactions older than the RPC serves or beyond the latest few of each address.

**Keys to act.** A Squads or Coral multisig controller counts the fewest distinct Ed25519 members that together can propose, approve and execute a transaction:

- a Squads v4 member can hold any of three permissions: propose, vote and execute. A transaction needs a member who can propose, threshold-many votes from members who can vote, and a member who can execute. Squads v3 members and Coral owners hold all three;
- the count is the threshold when the members who vote can also propose and execute; one more when one more member is needed to propose or to execute (one member can do both); two more when two are needed;
- members that are program-derived addresses, or addresses no key can sign for, are not counted. When the Ed25519 members cannot reach the threshold, or no Ed25519 member can propose or execute, there is no count (`qMembersPda`);
- an Ed25519 config authority can change the members alone, so such a multisig counts as one key (`qConfigKey`). A config authority that is a program-derived address leaves only a count of one standing (`qConfigPda` otherwise). A config authority no key can sign for changes nothing, so the members' count stands;
- a DAO and a stake pool have no count: their programs' own checks decide.

**Scanned controller cards.** Scanning a Squads v4 or v3 multisig, a Coral multisig, an SPL Governance governance account or a stake pool shows what it is (its threshold and members, its realm, or its manager and staker), a "Signs as" list with each address's SOL, and its program's upgrade authority. It takes 3 calls and no lookup. A stake pool's withdraw authority row says Scan derived it from the scanned pool (`ctlrFoundCard`); the members, governance account and pool rows are the scanned account itself (`ctlrFoundAccount`).

## 8. "Sets the verdict"

When two or more supply or fund authorities hold a key or a program-derived address, one of their rows is marked "Sets the verdict", and the header describes that row. It is the row whose authority needs the fewest distinct Ed25519 keys to use:

- a lone key needs one;
- an SPL Token multisig needs as many distinct keys as it takes to fill its threshold, a key listed twice filling two slots;
- a Squads or Coral multisig controller needs its keys to act ([section 7](#7-who-stands-behind-a-program-derived-address)), one when an Ed25519 config authority can act alone;
- a DAO, a stake pool, a program-derived address whose controller is not identified, and a multisig whose Ed25519 signers or members cannot act on their own come after any number.

A time lock never enters the count: a time-locked 3-of-5 multisig needs the same keys as a 3-of-5 without one.

Ties go to the order the card lists the rows in: mint, freeze, then the token extensions; on a token account, owner, delegate, close authority. That order is fixed and says nothing about which authority matters more.

No row is marked when fewer than two such authorities hold a key, when an unread authority leaves the header at "Not identified", or on program, program-owned account and wallet results. The mark states a count of keys; it is not a ranking.

## 9. What to do today

Every result has this block. Its first sentence gives the priority in words; the colours stay neutral.

| Priority | When |
|---|---|
| Nothing is urgent. One change can be made today. | An authority result (mint, ProgramData, buffer, SPL Token multisig, program, program-owned account, scanned controller) where one key can use an authority: a lone key, a multisig one key or one member can use, or an Ed25519 config authority. |
| Nothing this scan read needs fixing today. Worth planning ahead. | Any other result with something to plan for: a key, a multisig, a DAO, a program-derived address, or admin keys a program keeps in its own state, which Scan does not read. |
| One change can be made today. Scan did not identify every controller here, so there may be more to change. | The first case, when `actController` is also listed: a controller on the result is not identified. |
| Scan did not identify every controller here, so it cannot tell whether anything needs changing today. | The second case, when `actController` is also listed. Scan then never says that nothing needs fixing, because the controller it could not identify may be a multisig that one key can use. |
| Nothing to do today for the keys this scan reads. | The address holds nothing, no key holds its authorities (a revoked mint, a built-in or closed program), or Scan could not read who controls it. |

**Wallets and the accounts a holder owns** (token, stake, vote and nonce accounts):

- an Ed25519 key or an SPL Token multisig of them: `helpSolPlan` and the canary line (`helpSolWatch`, or `helpSolWatchLive` once the canary runs on mainnet). In the canary line, `{canary}` and `{vault}` are links to the Bounty and Vault pages (`helpCanaryLink`, `helpVaultLink`), and `{vaultCluster}` is the cluster the vault runs on. An Ed25519 wallet that holds something opens with `helpSolCalm` instead of the priority sentence;
- a Squads or Coral multisig controller whose Ed25519 members can act: `actConfigAuthority` when its config authority is an Ed25519 key, `actTimeLock` for a Squads v4 multisig without a time lock (unless its config authority is an address no key can sign for, which keeps it at none), `actTimeLockV4` for a Squads v3 or Coral multisig, then `actMigrationOrder` and the canary line;
- a program-derived address whose controller is not identified, an SPL Token multisig whose Ed25519 signers cannot meet its threshold, or a multisig controller whose members cannot act on their own or whose config authority is a program-derived address: `actController` and `actMigrationOrder`. A stake pool's withdraw authority gets `actMigrationOrder` only;
- a DAO: `actDaoRules` and `actMigrationOrder`.

**Mints, ProgramData, buffers, SPL Token multisigs, programs, program-owned accounts and scanned controllers.** The lines follow "If you control it:", collected from every supply or fund authority on the result, not only the one that sets the header:

- `actMultisig` when a lone key holds one;
- `actThreshold` when an SPL Token multisig one key can use holds one, or a multisig controller one member can act for alone;
- `actConfigAuthority` when a Squads v4 multisig with an Ed25519 config authority holds one;
- `actTimeLock` when a Squads v4 multisig with a time lock of 0 holds one, unless its config authority is an address no key can sign for;
- `actTimeLockV4` when a Squads v3 or Coral multisig holds one;
- `actController` when a program-derived address whose controller is not identified holds one, or a multisig controller whose members cannot act on their own or whose config authority is a program-derived address;
- `actDaoRules` when a DAO holds one;
- `actProgramState` for a program with no upgrade key, or a program-owned account whose owner program has none or is built in, because Scan does not read the keys a program keeps in its own state;
- `actMigrationOrder` whenever one of them holds a key or address. `actMultisig` never appears without it.

The time-lock lines never change the priority. "If you hold or use it:" follows with `actUser`, or with `actUserPartial` when `actController` is listed.

When Scan could not read who controls the account, the only line is `actRetry`.

Value never changes the priority, except that an address that holds nothing gets nothing to do. There are no USD thresholds and no score.

## 10. Value lines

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

A mint or token account the RPC returned undecoded shows no value block.

For a mint or a token account, the price lookup waits about 5 seconds at most. Prices fetched in the last 60 seconds are reused.

## 11. Stake lockup

A stake account's lockup ends at a unix time, at an epoch, or both. Until each one that is set has passed, a withdrawal also needs the lockup custodian's signature, as the stake program checks it. The lockup custodian row shows only while the lockup is in force; an ended lockup still says when it ended.

- The epoch of the read is its slot divided by 432,000, mainnet's epoch length with no warm-up, so it is right on mainnet only.
- Whether the date has passed uses the device clock, not the chain's clock.
- A date too far ahead to write as a calendar date is shown as its unix time.

## 12. Not covered by this result

The last block before the source line lists what the result does not cover. Each line shows only when it applies.

| Shown when | Line |
|---|---|
| A program-derived address without a named controller is shown: a program-derived wallet, an upgrade authority or authority row, an SPL Token multisig signer, a multisig member or config authority, or a stake pool's manager or staker. | `covPdaNotIdentified` |
| A controller was found through a transaction, or a lookup in transaction history found none: nothing in the RPC's history, nothing matched, or a limit reached. A controller read from the address's own account or found through the list of known controllers needs no history, so it does not bring this line. | `covHistory` |
| A program result (unless it is closed), and every program-owned account. | `notChecked` |
| A mint without the token-metadata extension. | `covMetadata` |
| A token-account result. | `covTokenAccountMint` |
| A Token-2022 mint the RPC returned undecoded. | `covExtensionsNotRead` |
| A Squads v4 multisig is shown, as a controller or scanned. | `covSpendingLimits` |
| An SPL Governance account is shown, as a controller or scanned. | `covDaoRules` |
| A controller is shown on an authority row or a program-derived wallet, unless it is a native post-quantum key. A scanned controller's card shows its program's upgrade authority itself. | `covControllerProgram` |
| Any Ed25519 key, native post-quantum key or SPL Token multisig is shown: an Ed25519 wallet, an upgrade key, an authority row of any kind that holds one, or an Ed25519 multisig member, config authority, manager or staker. | `custodyNotChecked` |
| An upgrade authority is shown (a program, a program-owned account's owner program, a scanned controller's program, or a ProgramData account whose upgrade authority was read and is set), and whenever a program-derived address is shown, its controller identified or not, unless a native post-quantum key signs for it. | `codeCheckBound` |

So a program with no upgrade key, a built-in program and a closed program get no `codeCheckBound`, and a mint whose authorities are all unset gets `covMetadata` only, when it has no metadata extension.

## 13. Source line

For example: "Read-only · Solana mainnet · slot 466,443,963 · 2026-11-23 14:05 UTC · RPC: solana-rpc.publicnode.com · prices from Jupiter".

- **Slot.** The slot each RPC response came from. When they differ, the line gives the range: a load-balanced RPC can answer from different slots. The account reads of the controller lookup count too; the slots of transactions it read never do.
- **Time.** The device clock when the scan finished, in UTC.
- **RPC.** The host name only. `VITE_SOLANA_RPC` can carry an API key in its path or query (`?api-key=`), so the line never shows the URL, and Scan never logs it.
- **Transactions.** How many transactions the controller lookup read, when it read any (`srcTransaction`, `srcTransactions`).
- **Jupiter.** "prices from Jupiter" when a price was used; "token balances and prices from Jupiter" when a wallet's holdings and at least one price came from Jupiter; "token balances from Jupiter" when the holdings came from Jupiter but no price did; nothing when Jupiter supplied nothing.

## 14. Result kinds

What each kind of result reads, and how many calls it makes.

| Result kind | What it reads | RPC calls | Jupiter calls |
|---|---|---|---|
| Wallet (system-owned, or no account yet) | Its key kind and SOL; token holdings from Jupiter, or from a configured RPC when Jupiter's holdings lookup fails | 1, plus 2 token-account calls when Jupiter's holdings fail and `VITE_SOLANA_RPC` is set | holdings 1, price 1 to 3, names 0 to 1 |
| Durable nonce account | The nonce authority | 2 | 0 |
| Program, upgradeable loader | The upgrade authority in its ProgramData account | 2 | 0 |
| Program, loader v4 | The authority in the program account | 1 | 0 |
| Program, BPF loader 1 or 2, native or unknown loader | The loader alone | 1 | 0 |
| ProgramData or buffer account | Its upgrade or buffer authority | 1 | 0 |
| Mint | Mint, freeze and extension authorities, SPL Token multisigs among them, and the supply | 2, plus 0 to 1 multisig lookup (retried once on failure), which also returns the accounts of program-derived authorities; plus 1 supply call only for a scaling mint with an authority that acts on the supply (any supply or fund authority but the close mint and withheld fee authorities) when `VITE_SOLANA_RPC` is set | 0 to 1 price, only with an authority that acts on the supply, an amount above 0 and no price cached in the last 60 seconds |
| Token account | Owner, delegate and allowance, close authority, balance, and whether it is frozen | 3 (the owner is always looked up as a possible multisig) | 0 to 1, only for a balance above 0 and no cached price |
| SPL Token multisig, stake or vote account | Its signers, or its withdrawer, staker, custodian and lockup, or its withdrawer and voter | 2 | 0 |
| Program-owned account, owner upgradeable | Its owner program's upgrade authority | 3 | 0 |
| Program-owned account, owner loader v4 | Its owner program's authority | 2 | 0 |
| Program-owned account, owner built in or BPF loader 2 | Its owner program's loader | 2 | 0 |
| Squads v4 or v3 multisig, Coral multisig, SPL Governance account or stake pool | What it is, every address it signs as with its SOL, and its program's upgrade authority | 3: its first bytes, then the whole account with its program's, then the ProgramData, the addresses it signs as and a pool's mint | 0 |

A program-owned account whose owner is the token, stake or vote program, but whose type did not match, adds one more read. An account of the Squads, Coral, governance or stake pool programs that is not a multisig, governance account or pool (a proposal, for example) is read as any other program-owned account, in 3 calls.

**The controller lookup** adds requests to the same RPC, after the calls above, only for a result with a program-derived address (section 7). On the public RPC each round takes about 0.45 seconds.

| Result kind | No program-derived address | Program-derived address, nothing in the RPC's history | Found in its latest transaction |
|---|---|---|---|
| Wallet, Ed25519 key | 0 | – | – |
| Wallet, program-derived address | – | 3: signatures, first block, block time (alongside Jupiter) | 4 or 5: signatures, first block, 1 or 2 transactions, the controller's account |
| Durable nonce, stake or vote account | 0 | 4: the authority's account, signatures, first block, block time | 5 or 6 |
| Program, upgradeable or loader v4 | 0 | 4 | 5 or 6 |
| Program, BPF loader 1 or 2, native or unknown loader | 0 | – | – |
| ProgramData or buffer account | 0 | 4 | 5 or 6 |
| Mint | 0 | 3 for one program-derived authority, 4 for two (alongside the supply price) | 4 to 6 |
| Mint whose program-derived authority is a Squads v3 multisig or a governance account | – | 0: decoded from the multisig lookup | – |
| Token account | 0 | 3 (alongside the balance price) | 4 or 5 |
| SPL Token multisig | 0 | 0: its signers are not looked up | – |
| Program-owned account, owner upgradeable | 0 | 4 | 5 or 6 |
| Squads v4 or v3, Coral, SPL Governance or stake pool account | 0 | – | – |

When the list of known controllers has the address, and its entry is confirmed, the lookup makes 1 request in place of those in the last two columns, for a mint with two such authorities too: it reads the controller's account, together with the authority's own account where that is not known yet. An entry that is not confirmed is followed by the history lookup; that takes 1 request more than without the list for a wallet, a mint or a token account, and no more for the other kinds, which read the authority's account anyway.

The lookup stops at 12 requests or 6 seconds, whichever comes first, and the row then says which. The result shows once, after the lookup: while it runs, the page says it is looking up controllers. Jupiter calls are the same for every kind.

**A token-program account the RPC returns undecoded.** The RPC returns an account it cannot parse as raw bytes, as it can for a Token-2022 account with an extension it does not know. Scan then reads the base mint, token account or SPL Token multisig from the bytes, with no extra call: the mint and freeze authorities, a token account's owner, delegate and close authority and whether it is frozen, or a multisig's signers. Such a result has no value block. A Token-2022 mint with extensions adds a "Token-2022 extensions" row that was not read, so the header cannot claim less than was read (`covExtensionsNotRead`).

**A frozen token account.** When the token account's state is frozen, a line above its authority rows says so (`tokenFrozen`): the token program refuses transfers out of it until the mint's freeze authority thaws it. The state comes from the same account read, with no extra call. The rows stay as they are: their keys hold each authority once the account is thawed, and where a program controls the mint's freeze authority, as for many NFTs, that program can let the account's delegate thaw it and move the tokens in one transaction. So the line never says that no key can move the tokens.

## 15. Exact wording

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
| `axisTimeLock` | Time lock |
| `axisControlRow` | {row}: {label} |
| `qKey` | Ed25519 key: quantum-exposed. Its address is its public key. |
| `qMultisigOne` | Ed25519 signer keys: quantum-exposed. One of them can meet the threshold alone. |
| `qMultisig` | Ed25519 signer keys: quantum-exposed. Meeting the threshold takes {k} of them. |
| `qMultisigPda` | Its Ed25519 signers cannot meet the threshold alone; the others are program-derived addresses with no Ed25519 private key, and their programs' own checks decide. |
| `qPda` | No Ed25519 private key: the controlling program's own checks decide. |
| `qPqKey` | One native post-quantum key signs for it. Scan derived the address from the public key in a transaction that key signed. |
| `qNone` | No key holds this authority, so no key is quantum-exposed here. |
| `qOtherRows` | No supply or fund authority holds a key. The rows below show the kind of every other key. |
| `qNotRead` | Not determined: Scan could not read who controls this. |
| `qOwnerKey` | Its owner program can be upgraded by one Ed25519 key: quantum-exposed. |
| `qOwnerMembers` | Its owner program is upgraded through a multisig: proposing, approving and executing an upgrade takes {k} of its Ed25519 member keys, which are quantum-exposed. |
| `qOwnerDao` | Its owner program is upgraded through a DAO: the governance program carries out proposals that pass. Who can vote, and with which keys, is not read. |
| `qOwnerPda` | Its owner program is upgraded through a program-derived address: no Ed25519 private key; that program's own checks decide. |
| `qOwnerPqKey` | Its owner program can be upgraded by one native post-quantum key. |
| `qOwnerNone` | No key can upgrade its owner program. |
| `qOwnerNotRead` | Not determined: Scan could not read who can upgrade its owner program. |
| `qMembersOne` | Ed25519 member keys: quantum-exposed. One of them can propose, approve and execute a transaction alone. |
| `qMembers` | Ed25519 member keys: quantum-exposed. Proposing, approving and executing a transaction takes {k} of them. |
| `qMembersPda` | Its Ed25519 members cannot propose, approve and execute a transaction on their own; the other members it needs are program-derived addresses, whose programs' own checks decide, or addresses no key can sign for. |
| `qConfigKey` | One Ed25519 key, the multisig's config authority, can change its members, threshold and time lock without a vote: quantum-exposed. |
| `qConfigPda` | Its config authority, a program-derived address whose controller is not identified, can change its members, threshold and time lock without a vote. |
| `qDao` | No private key holds it: the governance program carries out proposals that pass. Who can vote, and with which keys, is not read. |
| `tlWaits` | An approved transaction waits {duration} before it can run. |
| `tlNone` | None: an approved transaction can run at once. |
| `tlConfig` | {duration}, which the config authority can change without a vote. |
| `tlConfigNone` | None, and the config authority can set one or change the members without a vote. |
| `tlNoneType` | None: this kind of multisig cannot hold a time lock. |
| `tlNotRead` | Not read: the DAO's hold-up time. |
| `evVerified` | verified on-chain |
| `evInferred` | inferred from history |
| `evNotIdentified` | not identified |
| `evNotRead` | not read |
| `evController` | controller {level} |
| `authNotRead` | Not read |
| `setsVerdict` | Sets the verdict |
| `actTitle` | What to do today |
| `prioStep` | Nothing is urgent. One change can be made today. |
| `prioPlan` | Nothing this scan read needs fixing today. Worth planning ahead. |
| `prioNone` | Nothing to do today for the keys this scan reads. |
| `prioStepPartial` | One change can be made today. Scan did not identify every controller here, so there may be more to change. |
| `prioPlanPartial` | Scan did not identify every controller here, so it cannot tell whether anything needs changing today. |
| `actForController` | If you control it: |
| `actForUser` | If you hold or use it: |
| `actUser` | Nothing is needed from you today. This scan shows who can change it. |
| `actUserPartial` | This scan shows which addresses can change it, but not who controls every one of them. |
| `actMultisig` | Move an authority that one key holds to a multisig, so that no single key can use it alone. A multisig of Ed25519 keys is not post-quantum: each signer key stays quantum-exposed. |
| `actThreshold` | Raise the threshold, or remove a signer listed more than once, so that at least two different keys must sign. The signers stay Ed25519 keys, which are quantum-exposed. |
| `actMigrationOrder` | Write down every key that controls this, starting with the ones on this scan, and the order you would move them in once Solana supports post-quantum accounts. |
| `actController` | Find out which multisig or program controls each program-derived address here whose controller is not identified, and check its signers and threshold. |
| `actConfigAuthority` | Remove the multisig's config authority, so that changing its members, threshold or time lock takes a member vote. |
| `actTimeLock` | Set a time lock on the Squads v4 multisig, so that an approved transaction waits on-chain for a set time before it can run. |
| `actTimeLockV4` | This kind of multisig cannot hold a time lock. To add one, move the authority to a multisig that can, such as a Squads v4 multisig with a time lock set. |
| `actDaoRules` | Check the DAO's vote thresholds, council and hold-up time in its governance settings. Scan does not read them. |
| `actProgramState` | Check who holds the admin keys the program keeps in its own state. Scan does not read them. |
| `actRetry` | Scan could not read who controls this, so it suggests no action. Try again in a moment. |
| `helpSolCalm` | Nothing is broken, and nothing needs fixing today. Every standard Solana address is an Ed25519 public key, so every Solana wallet shows this. |
| `helpSolPlan` | There is no way to hide a Solana address's key. The Solana Foundation's timeline (17 December 2026) plans a registry for post-quantum backup keys in December 2026 and post-quantum signatures on mainnet in February 2027. |
| `helpSolWatch` | Meanwhile, {canary}: an on-chain flag on devnet that flips once someone proves Ed25519 keys can be broken. You can also {vault} on {vaultCluster}. |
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
| `covPdaNotIdentified` | Not identified: the program, multisig or DAO behind each program-derived address shown here without a named controller. |
| `covHistory` | Not read: transactions older than this RPC serves, or beyond the latest few of each address. Scan names a controller only when it derives the address from that controller and reads the controller's account, and a post-quantum key only from a transaction the key signed. |
| `covMetadata` | Not checked: a metadata account outside the mint (such as Metaplex) and its update authority, which can change the token's name, symbol and image. |
| `covTokenAccountMint` | Not checked here: the mint's freeze authority and, on Token-2022, its permanent delegate, which can also freeze or move these tokens. Scan the mint to see them. |
| `covExtensionsNotRead` | Not read: this account's Token-2022 extensions, because the RPC returned the account undecoded. |
| `covSpendingLimits` | Not checked: Squads v4 spending limits, which can let named members move set amounts out of a vault without a vote or time lock. |
| `covDaoRules` | Not read: the DAO's vote thresholds, council, hold-up time and who holds its voting power. |
| `covControllerProgram` | Not followed here: who can upgrade the multisig, governance or stake pool program behind a controller shown here. Scan that program to see it. |
| `custodyNotChecked` | Not visible on-chain: how each key shown here is kept and who holds it (a hardware wallet, a custodian, a browser wallet). |
| `codeCheckBound` | Whoever can upgrade the code can also replace every check it makes, post-quantum signature checks included. |
| `ctlrV4Vault` | Vault {index} of Squads v4 multisig |
| `ctlrV3Authority` | Authority {index} of Squads v3 multisig |
| `ctlrCoralSigner` | Signer of Coral multisig |
| `ctlrGovAccount` | This address is an SPL Governance governance account, which signs for itself. |
| `ctlrGovTreasury` | SOL treasury of SPL Governance account |
| `ctlrPoolWithdraw` | Withdraw authority of stake pool |
| `ctlrPqKey` | A native post-quantum key ({scheme}) signs as this address. |
| `ctlrProgram` | Program |
| `ctlrRealm` | Realm |
| `ctlrNotListed` | This program is not in the Realms program list; it prints SPL Governance's instruction log lines. |
| `ctlrApprove` | {m} of the {n} members who can vote must approve. |
| `ctlrApproveAll` | {m} of the {n} members must approve. |
| `ctlrNonVoting` | Members without a vote: {n}. |
| `ctlrMembers` | Members: {kinds}. |
| `ctlrConfigNone` | No config authority: changing the members, threshold or time lock takes a member vote. |
| `ctlrConfigKey` | Config authority: one Ed25519 key, which can change the members, threshold and time lock without a vote. |
| `ctlrConfigPda` | Config authority: a program-derived address, which can change the members, threshold and time lock without a vote. Its controller is not identified. |
| `ctlrConfigBurned` | Config authority: an address no key can sign for. Every change to the members, threshold or time lock needs its signature, so none of them can change. |
| `ctlrShowMembers` | Show the {n} members |
| `ctlrNoVote` | cannot vote |
| `ctlrNoInitiate` | cannot propose |
| `ctlrNoExecute` | cannot execute |
| `ctlrBurned` | No key can sign |
| `ctlrManagerNote` | The manager sets the pool's fees and its staker; the staker moves stake between validators. |
| `ctlrPoolMint` | Its pool token is the mint scanned here. |
| `ctlrPoolMintAuthority` | The pool token's mint authority is this withdraw authority. |
| `ctlrFoundAccount` | Read from this address's own account. |
| `ctlrFoundCard` | Scan derived this address from the account scanned here and read that account. |
| `ctlrFoundKnown` | Found through Qanary's list of known controllers, then confirmed on-chain: this address derives from that account, read just now. |
| `ctlrFoundTx` | Found in transaction {sig}: Scan derived this address from the controller and read the controller's account. |
| `ctlrFoundPqKey` | Found in transaction {sig}: this key signed it, and Scan derived the address from the public key in it. |
| `ctlrScanHint` | If you know which multisig, DAO or stake pool it belongs to, scan that address to see what it signs as. |
| `ctlrScan` | Scan controller |
| `ctlrSignsAs` | Signs as |
| `ctlrRoleVault` | Vault {index} |
| `ctlrRoleAuthority` | Authority {index} |
| `ctlrRoleSelf` | This multisig (authority 0), only for the multisig's own instructions |
| `ctlrRoleSigner` | Signer |
| `ctlrRoleGovernance` | This governance account |
| `ctlrRoleTreasury` | SOL treasury |
| `ctlrRoleWithdraw` | Withdraw authority |
| `kindKey` | 1 Ed25519 key |
| `kindKeys` | {n} Ed25519 keys |
| `kindPda` | 1 program-derived address |
| `kindPdas` | {n} program-derived addresses |
| `kindBurned` | 1 address no key can sign for |
| `kindBurnedMany` | {n} addresses no key can sign for |
| `nidFull` | Controller not identified: this RPC reports its full history and returned no transaction that lists this address. |
| `nidFrom` | Controller not identified: this RPC serves transactions from {date} on, and none of them lists this address. |
| `nidFromSlot` | Controller not identified: this RPC serves transactions from slot {slot} on, and none of them lists this address. |
| `nidNone` | Controller not identified: this RPC returned no transaction that lists this address. |
| `nidNotMatched` | Controller not identified: none of the {n} latest transactions of this address, back to {time}, names a multisig, DAO or stake pool account from which this address is derived. |
| `nidNotMatchedNoTime` | Controller not identified: none of the {n} latest transactions of this address names a multisig, DAO or stake pool account from which this address is derived. |
| `nidNotMatchedOne` | Controller not identified: the latest transaction of this address, from {time}, names no multisig, DAO or stake pool account from which this address is derived. |
| `nidNotMatchedOneNoTime` | Controller not identified: the latest transaction of this address names no multisig, DAO or stake pool account from which this address is derived. |
| `nidNoneRead` | Controller not identified: none of this address's latest transactions was read, because each one failed on-chain or this result's limit of {n} transactions was already used. |
| `nidCalls` | Controller not identified: the lookup used this result's {calls} requests before it could finish. |
| `nidTime` | Controller not identified: the lookup reached this result's time limit of {seconds} seconds. |
| `nidDerivations` | Controller not identified: the lookup reached this result's limit of {n} address derivations. |
| `nidRefused` | Controller not identified: this RPC refused the lookup's account or transaction history reads. |
| `nidFailed` | Controller not identified: the lookup's account or transaction history reads failed. Try again in a moment. |
| `nidNotTried` | Controller not looked up: Scan looks in transaction history for supply and fund authorities only. |
| `nidSkipped` | Controller not looked up: Scan looks in the history of at most {n} addresses per result. |
| `nidCut` | Controller not identified: an account it would need is larger than the {read} bytes Scan reads of it. |
| `nidV4Multisig` | This address is a Squads v4 multisig account, not one of its vaults, and Scan does not identify what can sign as it. Scan it to see its members and the vaults it signs as. |
| `nidV3Multisig` | This address is a Squads v3 multisig account. The Squads v3 program signs as it (authority 0) only to run the multisig's own instructions, never another program's, so Scan names no controller for it. Scan it to see its members and the authorities it signs as. |
| `nidNoCrypto` | Controller not identified: this page cannot derive addresses (no Web Crypto). |
| `nidOnCard` | Controller not looked up: Scan does not look up the controllers on the card of a scanned multisig, DAO or stake pool. Scan this address to look it up. |
| `srcSolana` | Read-only · Solana mainnet |
| `srcSlot` | slot {slot} |
| `srcSlots` | slots {min} to {max} |
| `srcRpc` | RPC: {host} |
| `srcPrices` | prices from Jupiter |
| `srcHoldings` | token balances and prices from Jupiter |
| `srcBalances` | token balances from Jupiter |
| `srcTransaction` | 1 transaction read |
| `srcTransactions` | {n} transactions read |
