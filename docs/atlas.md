# The Atlas: method, fields and how to rerun it

The [Atlas page](https://qanary.xyz/atlas) shows which programs several Solana protocols rely on, who can change those programs, and how many signer keys sit on more than one of the multisigs behind them. This document says how each fact is read and what each field of the data means. It holds no figures: those are on the page, and they change with every read.

Sharing a program or a signer is normal practice and not a flaw. The Atlas shows facts read from the chain. It does not rate any protocol, program or multisig.

## Where the data comes from

Everything on the page comes from one file, `app/src/data/atlas.json`. `app/scripts/atlas.mjs` writes it from three inputs:

- **The census list**, `docs/readiness/inputs-2026-11.json`: the protocols, the programs each one runs (`program_ids`) and the programs of other teams that hold or move its funds (`uses_programs`), each with its role and a source.
- **The read the page shows**: the output of `app/scripts/readiness.mjs` for that list. The script reads each program's upgrade authority and looks for the controller behind it.
- **An earlier read**: an output of the same script for the same list, to say what changed since.

All reads are read-only requests to public Solana RPC endpoints. No transaction is built or sent.

## Method

1. **Programs and protocols.** A protocol relies on a program when the census list has it under that protocol, as its own or as another team's. A program is shared when more than one protocol of the list has it. Most labels are the start of the role in the list; a few are written by hand and are listed in the script.
2. **Who can upgrade a program.** The upgrade authority is read from the program's own account. Most authorities are program-derived addresses, which have no private key. Their controller counts as `derived` when the address derives again from a multisig or governance account that was read. When only past transactions show which program signed for the address, the controller is `inferred`, and the page marks it "inferred, not confirmed".
3. **Approvals and time lock.** The script reads every multisig and governance account again. It stops without writing anything when an account no longer derives the authority, or when its threshold, members, time lock or config authority differ from the read it was given.
4. **Signer keys.** The members of those multisigs are compared in memory. The file holds counts and the number of keys two multisigs have in common. It names no signer key.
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
| `signer_key_spread` | How many signer keys sit on one multisig, on two, and so on (`groups`, `keys`) |
| `protocols` | One entry per protocol, in alphabetical order |
| `programs` | One entry per program |
| `groups` | One entry per multisig or governance account that can upgrade a listed program |

**A protocol**

| Field | Meaning |
|---|---|
| `name`, `slug`, `category` | From the census list. The slug is the id of its entry on the page, so `/atlas#<slug>` opens it. The page does not show the category, which describes one product of a protocol and not all of it |
| `programs` | `id` and `relation`: `own` when the protocol's team runs the program, `uses` when another team does |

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
| `time_lock_seconds` | 0: a Squads v4 multisig without a time lock. Null: Squads v3 and Coral cannot hold one; for `governance` and `program` it was not determined, which is not the same as none |
| `config_authority_kind` | The kind of an address that can change a Squads v4 multisig without a vote: `single_key`, `pda`, or `burned` when no key can sign for it. Null without one |
| `evidence` | `derived` or `inferred`. Null for `key` and `none`, where the program's own account holds the whole answer |

**A group** has the same counts, and:

| Field | Meaning |
|---|---|
| `address`, `type` | The account and its kind |
| `ed25519_keys` | How many of its members are Ed25519 keys |
| `programs` | The listed programs it can upgrade |
| `shared_keys` | The other groups that hold some of the same signer keys, with the number of `keys` |
| `before` | Its counts in the earlier read; null when it controlled no listed program then |
| `signers_changed`, `signers_added`, `signers_removed` | Whether its signer keys changed since, and by how many; null when not determined |

## "Check on chain now"

The button on a card runs Scan's read of that program in your browser, against the RPC the site uses, and compares the upgrade authority, the approvals, the number of members and the time lock with the snapshot. It shows the slot and time of the read. It does not compare which keys sign, because the file names none: a multisig that replaced one signer with another still matches.

## How to rerun it

From `app/`, with Node 22 and the dependencies installed:

```bash
# 1. Read the programs again. This uses public RPC endpoints and pauses between requests.
node scripts/readiness.mjs --in ../docs/readiness/inputs-2026-11.json --out <now.json>

# 2. Build the page's data from that read and an earlier one of the same list.
node scripts/atlas.mjs --inputs ../docs/readiness/inputs-2026-11.json --results <now.json> --before <earlier.json>

# 3. Check that the rows, the counts and the totals agree.
npm test
```

Keep the outputs of `readiness.mjs` outside the repository: you need the latest one as `--before` for the next read. If `atlas.mjs` stops because a multisig differs from the results, it changed between the two steps; run `readiness.mjs` again.

## Limits

- It is a snapshot. Authorities, signers and time locks can change at any time.
- It covers the protocols of the census list, not all of Solana, and the programs that hold or move their funds, not every integration or oracle.
- The admin keys a program keeps in its own state are not read.
- The same key on two multisigs shows one key, not who holds it. One person may hold several keys, and one team may run several multisigs.
- A signer key is any member of a multisig, with or without the permission to vote.
- Extending a program's account moves its deploy slot too, so "redeployed" does not prove that the code changed.
- An inferred controller signed for the authority in past transactions. Nothing read confirms that it controls the authority.

Related work: [solgov.xyz](https://solgov.xyz) lists governance and dependencies for more protocols.
