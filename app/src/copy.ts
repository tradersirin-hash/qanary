import type { Cluster } from './lib/cluster';
import { CANARY_CLUSTER, VAULT_CLUSTER } from './lib/constants';

// Sentences about the Vault or the Bounty name the cluster each runs on through slots ({cluster}, {sol}, {wallet},
// {tag}) that tOn() fills. Sentences about both programs at once are picked by deployment().
const copy = {
  tagline: 'The quantum canary for Solana',

  // nav + hero
  navLabel: 'Pages',
  navScan: 'Scan',
  navAtlas: 'Atlas',
  navReadiness: 'Readiness',
  navHow: 'How it works',
  navVault: 'Vault',
  navBounty: 'Bounty',
  navQday: 'PQ migration',
  navWatch: 'Watch',
  navWeekly: 'Weekly',
  navRoadmap: 'Roadmap',
  navDevelopers: 'Developers',
  navMore: 'More',
  navMenu: 'Menu',
  homeLabel: 'Qanary home',
  skipToContent: 'Skip to content',
  pageSuffix: 'Qanary',
  pageTitleHome: 'Qanary · The quantum canary for Solana',
  pageTitleQday: 'Solana PQ migration status',
  notFoundEyebrow: 'Error 404',
  notFoundTitle: 'Page not found',
  notFoundSub: 'There is no page at this address. The scanner, vault and canary are one click away.',
  notFoundLink: 'Back to the scanner',
  heroLive: 'Live: Scan on mainnet · Vault and Bounty on devnet',
  heroLiveBounty: 'Live: Scan and Bounty on mainnet · Vault on devnet',
  heroLiveVault: 'Live: Scan and Vault on mainnet · Bounty on devnet',
  heroLiveAll: 'Live: Scan, Vault and Bounty on mainnet',
  heroTag: 'Quantum security for Solana',
  heroTitleLead: 'Know who controls',
  heroTitleEm: 'your assets.',
  heroSub: 'Trace who can upgrade programs, mint tokens or freeze accounts. See which keys could face future quantum risks.',
  addressLabel: 'Solana or EVM address',
  placeholder: 'Wallet, token mint or program',
  scan: 'Scan',
  scanning: 'Scanning…',
  scanCancel: 'Cancel',
  scanNew: 'New scan',
  scanTrust: 'Read-only. No wallet, no signature, nothing sent on-chain.',
  scanDone: 'Scan complete.',
  scanningCaption: 'Reading public chain data: the key, balances and on-chain authorities…',
  scanningControllers: 'Looking up the controllers of program-derived addresses: their accounts and recent transactions…',
  retry: 'Try again',
  tryLabel: 'Try:',
  exJupiter: 'Jupiter program',
  exWsolMint: 'Wrapped SOL mint',
  exAtaProgram: 'Associated Token Account program',
  evmHint: 'EVM (0x…) addresses get a basic key check.',
  invalid: 'That is not a valid Solana or EVM address. Names like name.eth or name.sol are not supported: paste the raw address.',
  networkError: 'Could not reach the network. Public RPCs sometimes rate-limit; trying again usually works.',
  share: 'Copy link',
  copied: 'Link copied',
  copyFailed: 'Copy failed: copy the address bar instead',

  // the counts under the hero, from data/atlas.json
  overviewTitle: 'Protocol overview',
  overviewLink: 'Explore Atlas',
  overviewWeekly: 'What changed: Qanary Weekly {n}',
  overviewShared: 'Shared programs',
  overviewRead: 'Atlas read on {date}',

  // a scan report's head and panels
  repSolana: 'Scan report · Solana mainnet',
  repEvm: 'Scan report · EVM',
  repReadAt: 'Read {time}',
  repEvidence: 'On-chain evidence',
  repController: 'Controller',
  repApprovals: 'Approvals needed',
  repVoting: 'Voting members',
  repMembers: 'Total members',
  repMarks: 'The lit marks show how many must approve. They are not votes.',
  repMigration: 'See migration data',
  repAtlas: 'Listed in the Atlas under',
  // The quantum axis in two or three words; the line under it says what was read.
  repEd25519: 'Ed25519 sufficient',
  repNoKey: 'No key',
  repNoMainKey: 'No supply or fund key',
  repUndetermined: 'Not determined',

  // share card: one program, its facts and the day they were read
  cardShare: 'Share card',
  cardTitle: 'Share this read',
  cardNote: 'Only this public program and what was read from the chain appear on the card. Nothing is posted for you.',
  cardHead: 'Program · read {date}',
  cardControl: 'Control',
  cardApprovals: 'Approvals',
  cardSignatures: 'Signatures',
  cardOneKey: '1 key',
  cardConfigKey: '{n} of {total}, one key can change this',
  cardRead: 'Read from Solana mainnet on {date}, slot {slot}',
  cardFoot: 'qanary.xyz  /  Solana mainnet, slot {slot}  /  Facts only, no rating',
  cardCopy: 'Copy text',
  cardCopied: 'Text copied.',
  cardCopyFailed: 'The browser did not allow copying. Select the text here:',
  cardDownload: 'Download PNG',
  cardFailed: 'This browser could not draw the image. Use Copy text instead.',
  close: 'Close',

  // Watch page (/watch): the list kept in this browser
  listEyebrow: 'Qanary Watch · closed beta',
  listTitle: 'Know when control changes',
  listSub:
    'Qanary Watch is a Telegram bot. About once a minute it reads the programs, tokens and multisigs you follow, and it sends a message when a program is upgraded, its authority moves to another key, or its multisig changes.',
  botRequest: 'Request access',
  botStepsTitle: 'How it works',
  botStatus: 'Closed beta',
  botStep1: 'Request access',
  botStep1Body: 'Open the bot and press Start. Then send /request with the name of your team or protocol. The answer comes in the same chat. Until then the bot follows nothing for you.',
  botStep2: 'Choose what to follow',
  botStep2Body: 'A whole protocol from its entry in the Atlas, or one program from a scan report or from your saved programs below. One chat can follow {limit} addresses.',
  botStep3: 'Read what changed',
  botStep3Body: 'A message for each change, with the state before and after it and the evidence for it. On Mondays the bot sums up the week, also when nothing changed.',
  botList: 'Show what the bot follows for me',
  botListNote: 'The bot keeps a list of its own, and this page cannot see it. /list in Telegram shows it.',
  botSampleAlert: 'An alert',
  botSampleWeekly: 'The summary on Mondays',
  botSampleNote: 'Two messages as the bot writes them. The addresses, the changes and the dates are made up.',
  listSaved: 'Saved programs',
  listCount: '{n} / {max}',
  listNote:
    'This list stays in this browser. It sends no alerts. Follow in Telegram opens the bot with the address of that one program. For a program of the Atlas, the row also says what changed between the two reads of {before} and {after}.',
  listAdd: 'Add from Atlas',
  listEmptyTitle: 'Start with a program',
  listEmptyBody: 'Choose Save on a scan report or in the Atlas. Or begin with one of these, which several protocols rely on.',
  listUnlisted: 'Not in the Atlas, so there is no earlier read to compare it with. Open it in Scan to read it now.',
  listWatch: 'Save',
  listWatching: 'Saved',
  listWatchAll: 'Save all {n}',
  listUnwatchAll: 'Remove all {n}',
  listAdded: 'Saved in this browser. Alerts come from the Telegram bot.',
  listAddedSession: 'Saved until this page is closed. Alerts come from the Telegram bot.',
  listRemoved: 'Removed from your saved programs',
  listFull: 'You can save {max} programs, and these do not all fit. Nothing was added.',
  botGroup: 'For a group: the commands',
  botHow: 'Add @QanaryWatchBot to the group. Once the group has access, an admin of it sends one command per program:',
  botCopy: 'Copy command',
  botCopied: 'Command copied',

  // the Atlas map and the list of changes by program
  mapProtocol: 'Protocol',
  mapHint: 'Choose a protocol and a program to see who else uses it.',
  mapConnections: 'Program connections',
  mapLinked: '{n} linked',
  mapNoPeers: 'No other listed protocol',
  mapControl: 'Upgrade control',
  mapFoot: 'Connections come from the Atlas list. A shared program does not imply shared ownership or a security issue.',
  mapReport: 'View report',
  mapAlso: 'also used by {names}',
  histTitle: 'Program history',
  histNote: 'One multisig can control several programs. A change that was reversed between the two reads does not show.',
  histAll: 'All programs',
  histRedeployed: 'Redeployed',
  histAuthority: 'Authority changed',
  histSigners: 'Signer changes',
  histDidRedeploy: 'Program redeployed',
  histDidAuthority: 'Upgrade authority changed',
  histDidSigners: 'Signers: {added} added, {removed} removed',
  histDidSignersSome: 'Signers changed',
  histDidSettings: 'Multisig settings changed',
  histUnknownSigners: 'Signer changes not determined',
  histNothing: 'No change recorded',
  histNew: 'Not in the earlier read',
  histMore: 'Show all {n}',

  // "What changed" on the Readiness page: counts only, the names are in the Atlas
  chgTitle: 'What changed?',
  chgSub: '{before} to {after}. {programs} programs are in both reads.',
  chgRedeployed: 'Programs redeployed',
  chgAuthorities: 'Authority changes',
  chgSigners: 'Multisigs with signer changes',
  chgShared: 'Keys on several multisigs',
  chgPanel: 'Changes between the two reads',
  chgLink: 'See each program in the Atlas',
  chgNote: 'Counts only. The Atlas lists the changes by program. A change that was reversed between the two reads does not show.',
  barCounts: '{yes} yes · {no} no · {unknown} not determined',
  barCountsNa: '{yes} yes · {no} no · {unknown} not determined · {na} without a key',

  // the dashboard at the top of /qday
  dashMix: 'Signature mix',
  dashPrograms: 'Programs',
  dashKeys: 'Keys',
  dashMemberKeys: 'Member keys',
  dashEd: 'Ed25519 sufficient',
  dashUnknown: 'Not determined',
  dashNoKey: 'No upgrade key',
  dashPqNeeded: 'PQ signer required',
  dashKeyEd: 'Ed25519',
  dashKeyPq: 'Post-quantum accounts',
  dashKeyOther: 'Other addresses',
  dashMixNote: 'Ed25519 sufficient means that these keys can approve an upgrade without a post-quantum signer. Several approvals may still be needed.',
  dashKeysNote: 'Distinct keys of the multisigs behind these programs, members without a vote included.',
  dashMilestones: 'Migration milestones',
  dashKnown: 'Keys identified',
  dashAdded: 'PQ signer added',
  dashRemoved: 'Ed25519 keys removed',
  dashPlans: 'Published plans',
  dashFound: '{n} found',
  dashPlansBody: 'Public pages were searched for {n} of {total} protocols, {date}. Only a dated plan of the team for its Solana upgrade keys counts.',
  dashPlansNote: 'No plan found does not prove that there is none. Social channels were not searched in full.',
  dashHistory: 'Measurement history',
  dashHistoryPq: 'Multisigs with a PQ member',
  dashHistoryGrew: 'The list of programs grew between these reads, so the totals differ.',
  dashHistoryOne: 'There is one measurement so far. Changes of authorities and signers are counted on the Readiness page.',

  // stats strip
  statusStripLabel: 'Status',
  statCanary: 'Canary',
  statAlive: 'Alive',
  statTripped: 'Tripped',
  statDrained: 'Drained',
  statNotInit: 'Not initialized',
  statNotDeployed: 'Not deployed',
  statUnreachable: 'Unreachable',
  statPool: 'Bounty pool',
  statRecord: 'Largest elliptic-curve key broken on a quantum computer',
  statOdds: 'Expert odds of a key-breaking quantum computer within 10 years',
  liveCluster: 'Live · {cluster}',
  liveMainnet: 'Live · mainnet, read-only',

  // how it works
  howEyebrow: 'How it works',
  howTitle: 'See it, protect it, watch for it',
  howSub:
    'Scan shows what is exposed today. Vault keeps funds behind post-quantum signatures. Bounty gives everyone the same public signal if elliptic-curve keys fall.',
  howScanTitle: 'Qanary Scan',
  howScanTag: 'See the exposure',
  howScanBody:
    'Paste any Solana or EVM address. See whether its key is public and the value behind it. On Solana it also reads upgrade, mint, freeze and other token authorities, down to SPL multisig signers. Admin keys a program keeps in its own state are not read. No wallet needed.',
  howScanLink: 'Scan an address',
  howVaultTitle: 'Qanary Vault',
  howVaultTag: 'Protect the funds',
  howVaultBody:
    'Keep {sol} behind LM-OTS hash-based signatures (RFC 8554, NIST SP 800-208). One 24-word phrase; a fresh one-time key signs each action in your browser, and your wallet only pays fees.',
  howVaultLink: 'Try the vault',
  howBountyTitle: 'Qanary Bounty',
  howBountyTag: 'Watch for the break',
  howBountyBody:
    'A SOL bounty sits behind an Ed25519 key nobody holds. Claiming it flips a public flag; vaults read it and close their classical wallet path.',
  howBountyBodySplit:
    'A SOL bounty sits behind an Ed25519 key nobody holds. Claiming it flips a public flag that any program on {bounty} can read. The Vault follows the canary on {vault}.',
  howBountyLink: 'Check the canary',
  programLabel: 'Program',
  howNote: 'The canary is a signal an attacker chooses to send, not a detector.',
  testsNote:
    'Backed by {n} Rust tests, including a signature made by this browser client and verified by the on-chain program. Unaudited.',
  vaultEyebrow: 'Protect',
  bountyEyebrow: 'Signal',
  qdayEyebrow: 'Status',

  // How we know (the evidence words, explained from docs/scan.md section 6)
  knowTitle: 'How we know',
  knowSub: 'Every authority row on a Scan result says how it was read, in one of these words. Watch uses the same words in its alerts.',
  knowVerified:
    "Scan read the field in the account data of the result and decoded it: the key kind, a multisig's threshold and signers, or no authority.",
  knowControllerVerified:
    "Scan read the controller's account, checked the program that owns it and its layout, and either the address is that account or Scan derived the address from it exactly. A transaction that names both only tells Scan where to look; it is never the evidence.",
  knowNotIdentified:
    'The address is verified to have no private key, but Scan did not identify the program, multisig or DAO that controls it. A line under the row says why.',
  knowNotRead: 'The field was missing or malformed in the read, so Scan claims nothing about it. Its row says "Not read", never "None".',
  knowInferred: "Watch's word for a controller found in transaction history and not confirmed. Scan does not use it.",
  knowCensus:
    "The census follows the same rule: a controller counts as confirmed only when its address is re-derived from the controller's account. Any other controller is marked as inferred.",
  knowNoPq:
    'No result says a key is post-quantum. Some programs check post-quantum signatures, and Scan does not decode their accounts. A multisig of Ed25519 keys is not post-quantum either.',
  knowDocLink: 'Every label and line of a Scan result, explained',

  // Readiness census (docs/readiness/2026-11.md, aggregates only; readinessDoc.test.ts keeps the numbers equal)
  censusEyebrow: 'Readiness census',
  censusTitle: 'Solana quantum readiness, November 2026',
  censusSub:
    'Who can change the {programs} programs that hold or move user funds for the {protocols} largest Solana DeFi protocols, and who can mint or freeze {tokens} large Solana tokens. Read from Solana mainnet on {readAt}, slot {slot}.',
  censusSummaryTitle: 'Summary',
  censusOf: '{n} of {total}',
  censusStatPrograms: 'Programs',
  censusStatProtocols: 'Protocols',
  censusStatTokens: 'Tokens',
  censusStatMultisigs: 'Multisigs',
  censusFootUpgradeable: 'can be upgraded',
  censusFootNoTimeLock: 'depend on at least one program that can be upgraded with no time lock',
  censusFootMint: 'have a mint authority ({value})',
  censusFootSingleKey: 'can be minted by a single Ed25519 key on its own ({value})',
  censusFootMultisigs: 'Squads and Coral multisigs found; every member is a plain Ed25519 key',
  censusMintNote:
    'The {single} tokens that one Ed25519 key can mint on its own: {direct} have a single key as mint authority, and {multisig} use an SPL Token multisig with a threshold of 1 that lists at least one plain key.',
  censusScope:
    "The protocols' listed Solana TVL adds up to {tvl}, with some overlap. The tokens' full supply comes to {value} at the prices read in the same run.",
  censusContext:
    "None of this is a flaw under today's threat model. Upgradeable programs, multisigs and issuer-controlled mints are normal practice, and no quantum computer that can break Ed25519 exists. This report maps which keys such a machine would target, so that a migration can be planned before it is urgent. It publishes aggregates only and does not rate any single protocol or token.",
  censusEvidence:
    "A controller behind a program-derived address counts as confirmed only when its address is re-derived from the controller's account; the others are marked as inferred. See {link}.",
  censusLimitsTitle: 'Limits',
  censusLimitSnapshot:
    'A snapshot: every figure describes the chain at slot {slot}. Authorities, members, thresholds and time locks can change at any time after the read.',
  censusLimitCoverage:
    "{protocols} protocols and {tokens} tokens, not all of Solana. The census reads who can replace a program's code, not the admin keys a program keeps in its own state.",
  censusLimitTvl: 'The TVL columns are a sum of listings, not distinct value: some value is counted twice.',
  censusLimitInferred:
    'Some program-derived controllers were inferred from transactions or from the program that owns the address, not confirmed by derivation. The report lists each case.',
  censusLimitTiming:
    'The census shows which kinds of keys sign. It does not estimate when or whether a quantum computer that can break Ed25519 will exist.',
  censusReportTitle: 'Report and hash',
  censusReportLink: 'Read the full report: selection, method, sources and limits',
  censusHashLabel: 'SHA-256 of the private per-address output',
  censusHashNote:
    'The full per-address output of this run is kept privately. The Atlas and its data files publish part of it: who could upgrade each program in November 2026, the settings of the multisig behind it (approvals, members, time lock, config authority), whether the program was redeployed since, and, without token names, the controller accounts behind some token authorities. The hash of the full output is published so it can be shown later to be unchanged.',
  censusHashLink: 'See the hash line in the report',
  censusRerun:
    'The script and its inputs are in the repository, so anyone can re-run the census. A re-run differs where the chain has changed since slot {slot}.',

  // One protocol's page (/protocol/jupiter): the facts of its Atlas entry under an address of its own
  protocolEyebrow: 'Protocol',
  protocolTitle: '{protocol}: who can upgrade its programs',
  protocolSub: 'The programs {protocol} runs or relies on: who can upgrade each one, which other protocols share it and what changed between our reads. Read from Solana mainnet on {read}.',
  protocolByOthers: 'run by another team',
  protocolControllers: 'upgrade controllers behind them',
  protocolChanges: 'changes recorded since {since}',
  protocolChangesNew: 'changes: this is the first read',
  protocolUpgradesTitle: 'Who can upgrade the programs',
  protocolUpgradesSub: 'Programs under one heading have the same upgrade controller. Open in Scan reads a program again, live from the chain.',
  protocolMapTitle: 'Dependency map',
  protocolMapSub: 'Choose a program to see which other listed protocols run or use it. A protocol on the right opens its own page.',
  protocolSharedTitle: 'Shared with other protocols',
  protocolRunsIt: 'Run by {protocol}.',
  protocolRunBy: 'Run by {protocol}.',
  protocolRunByNone: 'Run by none of the listed protocols.',
  protocolHistoryTitle: 'What changed',
  protocolHistorySub: 'A change is not a security problem by itself: teams redeploy programs and rotate signers as part of normal work.',
  protocolHistoryNew: 'Qanary read these programs for the first time on {read}. The next read adds what changed since then.',
  protocolPeriod: '{from} to {to}',
  protocolFollowTitle: 'Get each change in Telegram',
  protocolIndependent: 'Qanary made this page from public data: accounts on Solana mainnet, and the documentation and repositories named in the Atlas list. It is not a page of {protocol}.',
  protocolInAtlas: 'This entry in the Atlas',
  protocolWrong: 'Report something missing or wrong',
  protocolPage: 'Open its own page',
  protocolReport: 'All programs of {protocol}',

  // One change on a program, on a protocol's page and in Qanary Weekly
  recordAuthority: 'Before: {before}. Now: {now}.',
  recordAlso: 'Also used by {protocols}.',
  recordUsedBy: 'Used by {protocols}.', // when none of the listed protocols runs it
  recordSigners: 'Signers changed',
  recordMultisig: 'Multisig behind {n} of the listed programs',
  recordMultisigOne: 'The multisig behind it',

  // Qanary Weekly (/weekly and one address per issue); the dated news stand in data/weekly.json
  weeklyName: 'Qanary Weekly',
  weeklyTitle: 'Solana Security Monitor',
  weeklyEyebrow: 'Qanary Weekly · Issue {n} · {date}',
  weeklyIssueTitle: 'Qanary Weekly {n}, {date}',
  weeklyIssue: 'Issue {n}',
  weeklySub: 'What changed between {from} and {to} on the programs that {protocols} large DeFi protocols on Solana run or rely on: their code, the keys that can upgrade them and the signers behind those keys.',
  weeklyFollow: 'Open the bot in Telegram',
  weeklyRedeployed: 'of {n} programs redeployed',
  weeklyAuthorities: 'with a new upgrade authority',
  weeklySigners: 'of {n} multisigs with new or removed signers',
  weeklyFar: 'changes that reach more than one protocol',
  weeklyNotice: 'A change is not a security problem by itself. Teams redeploy programs and rotate signers as part of normal work. This page says what changed and who can change it, and rates nothing.',
  weeklySharedTitle: 'Changes that reach more than one protocol',
  weeklySharedSub: 'These programs are used by protocols whose teams do not run them.',
  weeklyControlTitle: 'Who can upgrade: new authorities and signers',
  weeklyControlSub: 'An upgrade authority can replace the code of a program. Where it is a multisig, its signers decide together.',
  weeklyProgramsTitle: 'Redeployed programs',
  weeklyProgramsSub: 'By the team that runs them, with the date of the last deploy.',
  weeklyNoTeam: 'Run by none of the listed protocols',
  weeklyNew: '{n} more programs are new in this read and have no earlier one to compare with.',
  weeklyPqTitle: 'Post-quantum signers',
  weeklyPqSub: 'Which multisigs that can upgrade the listed programs have a member that signs with a post-quantum key, read from the chain after the Atlas read this issue ends at.',
  weeklyPqWith: 'of {n} multisigs with a post-quantum member',
  weeklyPqNotDetermined: 'not determined: a member is an address of unknown kind',
  weeklyPqReads: 'Read on {now}, compared with the read on {before}.',
  weeklyPqReadOnce: 'Read on {now}. There is no earlier read of post-quantum members to compare with.',
  weeklyPqAdded: 'Got a post-quantum member',
  weeklyPqRemoved: 'No longer has a post-quantum member',
  weeklyPqEntered: 'New in the list, with a post-quantum member',
  weeklyPqLeft: 'Left the list, with a post-quantum member before',
  weeklyPqNotShown: 'Has or had a post-quantum member, not shown to have changed on the chain',
  weeklyPqNoChange: 'No multisig got or lost a post-quantum member in this period.',
  weeklyPqNoneYet: 'No multisig has a post-quantum member in this read.',
  weeklyPqMethod: 'The method changed since the earlier read, so a difference between the two reads is not shown as a change on the chain.',
  weeklyPqReviewedNone: 'No post-quantum account program has been reviewed yet. Until one is, no member can count as post-quantum: a multisig with such a member shows as not determined at best.',
  weeklyPqReviewed: 'Counted with {n} reviewed post-quantum account programs.',
  weeklyPqHow: 'How post-quantum members are read',
  weeklyQuantumTitle: 'Quantum migration news',
  weeklyQuantumSub: "What was published in this period on Solana's move to post-quantum signatures.",
  weeklyQuantumNone: 'Nothing new was found in the sources we follow.',
  weeklyQuantumLink: 'PQ migration status',
  weeklyHowTitle: 'How this issue was made',
  weeklyHowRead: 'Two reads of the same list of programs, on {from} at slot {fromSlot} and on {to} at slot {toSlot}, compared with each other. Each program opens in Scan, which reads it live.',
  weeklyHowOnce: 'A program that was redeployed several times counts once, with its last date. A change that was reversed between the two reads does not show.',
  weeklyHowCoverage: 'The list has {protocols} protocols and {programs} programs, not all of Solana. The admin keys a program keeps in its own state are not read.',
  weeklyMethod: 'Method',
  weeklyAllTitle: 'All issues',

  // Atlas (/atlas, data/atlas.json): facts read from the chain, with no rating; every figure and name is a slot
  atlasEyebrow: 'Atlas',
  atlasTitle: 'Shared control on Solana',
  atlasSub:
    'Which programs several Solana protocols rely on, who can change them, and how many signer keys sit on more than one of the multisigs behind them. {protocols} protocols and {programs} programs, read from Solana mainnet on {readAt}, slot {slot}.',
  atlasReadAt: '{date} at {time} UTC',
  atlasStatKeys: 'Signer keys',
  atlasFootAnother: 'rely on a program that another team runs',
  atlasFootShared: 'are used by more than one of these protocols',
  atlasFootKeys: 'sit on more than one multisig, {within} of them only on multisigs of one protocol',
  atlasFootRedeployed: 'in both reads were redeployed since {since}',
  atlasContext:
    "Sharing a program or a signer is normal practice and not a flaw. Who can change each program is read from the chain. Which protocol runs or uses which program comes from Qanary's December list, with a source for each entry. This page does not rate any protocol, program or multisig.",
  // Who can upgrade a program: its kind, who must approve, and the time lock
  atlasWho: 'Who can upgrade it',
  atlasWhoMany: 'Who can upgrade them',
  atlasTypeDao: 'DAO (SPL Governance)',
  atlasTypeProgram: 'Another program',
  atlasTypeKey: 'One Ed25519 key',
  atlasTypeNone: 'Nobody',
  atlasInferred: 'inferred, not confirmed',
  atlasInferredNote: 'This program signed for the upgrade authority in past transactions. Nothing read confirms that it controls the authority.',
  atlasApprove: '{m} of {n} must approve',
  atlasApproveDao: 'A proposal must pass',
  atlasApproveKey: 'This key signs alone',
  atlasApproveNone: 'No key can upgrade the code',
  atlasApproveUnknown: 'Approvals not determined',
  atlasNonVoting: '{n} members cannot vote',
  atlasNonVotingOne: '1 member cannot vote',
  atlasLock: '{duration} time lock',
  atlasLockNone: 'No time lock',
  atlasLockNoneType: 'No time lock: this kind of multisig cannot hold one',
  atlasLockUnknown: 'Time lock not determined',
  atlasConfigKey: 'One more Ed25519 key, its config authority, can change the members, threshold and time lock without a vote of its members.',
  atlasConfigDao:
    "A DAO (SPL Governance) is its config authority: a proposal that passes there can change the members, threshold and time lock, with no vote of the multisig's members.",
  atlasConfigMultisig:
    "Another multisig is its config authority: an approved transaction there can change the members, threshold and time lock, with no vote of this multisig's members.",
  atlasConfigPda:
    'A program-derived address, its config authority, can change the members, threshold and time lock without a vote of its members. Who controls that address was not determined.',
  atlasConfigBurned: 'No key can sign for its config authority, so its members, threshold and time lock cannot change.',
  // {program}: atlasSharedProgram, or atlasSharedProgramOf when another protocol runs it and its name does not tell.
  atlasKeysShared: '{k} of its {n} signer keys also sit on the multisig behind {program}.',
  atlasKeyShared: '1 of its {n} signer keys also sits on the multisig behind {program}.',
  atlasSharedProgram: 'the {program}',
  atlasSharedProgramOf: "{protocol}'s {program}",
  atlasAlsoControls: 'It can also upgrade {n} more of the listed programs.',
  atlasDeployed: 'Last deployed {date}',
  atlasDeployedSlot: 'Last deployed at slot {slot}',
  // 1. Programs several protocols rely on
  atlasSharedTitle: 'Programs several protocols rely on',
  atlasSharedSub:
    'Each card follows one program to the multisig that can upgrade it and to the protocols that run or use it. "Check on chain now" reads the program again in your browser and compares its upgrade authority, last deploy, approvals, number of members, signer keys, time lock and config authority with the card. It can say that the signer keys changed, not which ones.',
  atlasRely: '{n} protocols rely on it',
  atlasRunsIt: 'runs it',
  atlasNoRunner: 'None of these protocols runs the program.',
  atlasOpenScan: 'Open in Scan',
  atlasOpenScanLabel: 'Open in Scan: {program}',
  atlasCheck: 'Check on chain now',
  atlasCheckAgain: 'Check again',
  atlasChecking: 'Checking…',
  atlasCheckSame: 'Everything compared here still matches this card',
  atlasCheckDiffers: 'Changed since this card was made',
  atlasCheckPartial: 'What was read still matches this card. The multisig could not be read just now, so the rest was not compared.',
  atlasCheckFailed: 'Could not read this program from the chain just now. Public RPCs sometimes rate-limit; trying again usually works.',
  atlasCheckAt: 'Read at slot {slot}, {time}',
  atlasCheckDiff: '{now} now, {before} on this card',
  atlasCheckKeysSame: 'the same {n} keys',
  atlasCheckKeySame: 'the same key',
  atlasCheckKeysOther: 'a different set of {n}', // in atlasCheckDiff: "10 now, a different set of 10 on this card"
  atlasCheckKeysNone: 'not compared, since this card shows no multisig',
  atlasCheckDeploy: 'Last deployed',
  atlasCheckSlot: 'slot {slot}',
  atlasApprovals: 'Approvals',
  atlasCheckConfig: 'Config authority',
  atlasConfigIsKey: 'one Ed25519 key',
  atlasConfigIsPda: 'a program-derived address',
  atlasConfigIsBurned: 'no key can sign for it',
  atlasNoValue: 'none',
  // 2. Look up a protocol
  atlasLookupTitle: 'Look up a protocol',
  atlasLookupSub: 'The {protocols} protocols in alphabetical order. Open one to see its programs, who can upgrade them and what changed since {since}.',
  atlasFilter: 'Filter by protocol, program name or program address',
  atlasFilterCount: '{n} of {total} protocols shown',
  atlasFilterNone: 'No protocol on this page matches. {scan} reads any Solana program.',
  atlasPrograms: '{n} programs',
  atlasProgram: '1 program',
  atlasByAnother: '1 run by another team',
  atlasByOthers: '{n} run by other teams',
  atlasOwn: 'Own program',
  atlasUses: 'Run by another team',
  atlasRedeployedSince: 'Redeployed since {since}',
  atlasNotRedeployedSince: 'Not redeployed since {since}',
  atlasNewAuthority: 'New upgrade authority since {since}',
  atlasSameAuthority: 'Same upgrade authority as on {since}',
  atlasSignersSame: 'Same signers as on {since}',
  atlasSignersChanged: 'Signers changed since {since}',
  atlasSignersChangedBy: 'Signers changed since {since}: {added} added, {removed} removed',
  atlasSignersUnknown: 'Whether the signers changed since {since} was not determined',
  // The Follow button of an entry and what it covers, and what holds for all of them (above the list), shown only when
  // WATCH_BOT (lib/links.ts) names the bot
  atlasFollow: 'Follow in Telegram',
  atlasFollowName: ': {protocol}', // for screen readers, after atlasFollow
  // {what}: the parts that are not 0, such as "12 programs, 1 stake pool and 6 controlling multisigs"
  atlasFollowWhat:
    'Qanary Watch, a Telegram bot, follows {what} for this entry. It sends a message when a program is upgraded, or when an authority or the signers of a multisig change.',
  atlasFollowPool: '1 stake pool',
  atlasFollowPools: '{n} stake pools',
  atlasFollowMultisig: '1 controlling multisig',
  atlasFollowMultisigs: '{n} controlling multisigs',
  atlasFollowPoolNote:
    'A stake pool is an account through which many holders stake their SOL together. This page lists programs, not pools: after you follow, /list\u00a0{slug} in the bot shows each pool, the addresses that can manage it and any multisig known behind them.',
  atlasFollowLeftOut: 'A program that no key can upgrade is left out.',
  atlasFollowNote:
    'The entry of a protocol has a button that opens Qanary Watch, a Telegram bot, to follow it. One chat can follow {limit} addresses. An address that several protocols share counts once, and the multisigs behind the addresses do not count. Where no multisig is known behind an address, the bot still reports when its authority changes.',
  // 3. What changed
  atlasChangesTitle: 'What changed since {since}',
  atlasChangesPrograms: 'Programs redeployed: {n} of the {total} in both reads. Each one is marked under its protocol above.',
  atlasChangesAuthorities: 'Programs with a new upgrade authority: {n}.',
  atlasChangesSigners: 'Multisigs with changed signers: {n}.',
  atlasChangesUnknown: 'Multisigs whose signer changes were not determined: {n}.',
  atlasChangeAuthority: 'Upgrade authority of the {program}, before: {before}. Now: {after}.',
  atlasChangeMultisig: 'Multisig behind the {program}.',
  atlasChangeSigners: 'Signers added: {added}, removed: {removed}.',
  atlasChangeSignersSome: 'Its signers changed.',
  atlasChangeMembers: 'Members: {before} before, {now} now.',
  atlasChangeApprovals: 'Approvals needed: {before} before, {now} now.',
  atlasChangeApprovalsSame: 'Approvals needed: {now}, as before.',
  atlasChangeLock: 'Time lock: {before} before, {now} now.',
  atlasChangeConfig: 'Its config authority changed.',
  atlasWeekly: 'The same changes in Qanary Weekly, with the migration news',
  // 4. Post-quantum status of these keys
  atlasKeysTitle: 'Post-quantum status of these keys',
  atlasKeysRead: 'Signer keys read',
  atlasKeysReadNote: 'Every member of the multisigs that can upgrade a listed program, with or without a vote, each key counted once.',
  atlasKeysEd: 'Of them Ed25519 keys',
  atlasKeysEdNote: 'The kind of key Solana wallets use. A large enough quantum computer could derive its private key; no such machine exists today.',
  atlasKeysPq: 'Post-quantum signers found',
  atlasKeysPqNone: 'None',
  atlasKeysPqNoneNote: 'Every signer key read is an Ed25519 key.',
  atlasKeysPqUnknown: 'Not determined',
  atlasKeysPqUnknownNote: 'Signers that are not Ed25519 keys: {n}. This read does not tell what stands behind an address that has no private key of its own.',
  atlasRegistry: 'PQ Key Registry',
  atlasRegistryStatus: 'A demo',
  atlasRegistryNote:
    'A program meant to let a wallet register post-quantum keys. It is unaudited, with no mainnet program address yet (checked {date}). A program-derived address, a multisig vault included, cannot register there. The members of a multisig can, each for their own key.',
  atlasRegistryLink: 'Its repository',
  atlasRegistryVsProtection:
    'A registration and enforced protection are different things. Registering records a commitment to post-quantum keys; the wallet still signs with Ed25519 until the network itself asks for those keys.',
  atlasKeysMore: 'For the wider picture, see the {link}.',
  // 5. Limits
  atlasLimitSnapshot:
    'A snapshot: the facts describe the chain at or just after slot {slot}. The signer keys were read again at or after slot {membersSlot}. Authorities, signers and time locks can change at any time.',
  atlasLimitCoverage: '{protocols} DeFi protocols: the largest by Solana TVL on DefiLlama for which an official source names the programs, without centralized exchanges. A protocol stays on the list when it gets smaller. Not all of Solana.',
  atlasLimitRelies: '"Relies on" means the programs in Qanary\'s December list that hold or move a protocol\'s funds, not every integration or oracle.',
  atlasLimitState: 'The admin keys a program keeps in its own state are not read.',
  atlasLimitKeys:
    'The same key on two multisigs shows one key, not who holds it. One person may hold several keys, and one team may run several multisigs.',
  atlasLimitInferred: 'Some controllers are inferred from transactions, not confirmed by derivation. They are marked.',
  atlasLimitRedeployed: '"Redeployed" means that the program\'s deploy slot moved. Extending its account moves the slot too, so a redeploy does not prove that the code changed.',
  atlasRelated: 'Related work: {link} lists governance and dependencies for more protocols.',
  atlasMethodLink: 'Method, fields and how to rerun it',
  atlasScriptLink: 'The script that builds this data',

  // verdicts
  vExposed: 'Quantum-exposed',
  vNotSeen: 'Not seen exposed',
  vPda: 'No private key',
  vProgramControlled: 'Program-controlled',
  vNoAuthority: 'No authority left',
  vNoCriticalAuthority: 'No supply or fund authority',
  vContract: 'Contract',
  vImmutable: 'No upgrade key',
  vClosed: 'Closed',
  vBuiltin: 'Built-in',
  vUnknown: 'Unknown',

  // results
  walletTitle: 'Solana wallet',
  walletExposedBody:
    'This address is an Ed25519 public key. It is public by design, so a quantum computer that solves the elliptic-curve discrete log could derive its private key and move everything below. No transaction is needed to expose it: the address is the key.',
  walletPdaBody:
    'This address is off the Ed25519 curve, so no private key exists for it. The program or signers that control it decide what can move.',
  walletEmpty: 'Nothing is held here right now, but the key is still public. Anything sent here later inherits the same exposure.',
  walletPdaEmpty: 'Nothing is held here right now.',
  atStake: 'Value behind this key',
  atAddress: 'Value at this address',
  atLeast: 'at least',
  pricesPartial: 'Some tokens could not be priced, so the total is a lower bound.',
  pricesFailed: 'Some prices could not be loaded right now, so the total is a lower bound. Try again in a moment.',
  pricesUnavailable: 'Prices could not be loaded right now, so no USD total is shown. Try again in a moment.',
  symbolsUnavailable: 'Token names and verification could not be loaded right now, so the tokens below are unchecked and may include spam.',
  moreTokens: '+{n} more tokens',
  priceNA: 'no price',
  unverified: 'Unverified',
  tokensUnavailable: 'Token balances could not be loaded right now, so only SOL is counted and the total is a lower bound. Try again in a moment.',
  bridgeVault: 'This key is public forever. See the alternative:',
  bridgeVaultLink: 'a vault behind post-quantum signatures, live on {cluster}',
  helpTitle: 'What can I do?',
  helpRecord: 'No quantum computer can derive the private key from this public key yet: the largest elliptic-curve key broken on one so far has {bits} bits, and this key has {target}.',
  helpSolCalm:
    'Nothing is broken, and nothing needs fixing today. Every standard Solana address is an Ed25519 public key, so every Solana wallet shows this.',
  helpSolPlan:
    "There is no way to hide a Solana address's key. The Solana Foundation's timeline (17 December 2026) plans a registry for post-quantum backup keys in December 2026 and post-quantum signatures on mainnet in February 2027.",
  helpSolWatch:
    'Meanwhile, {canary}: an on-chain flag on devnet that flips once someone proves Ed25519 keys can be broken. You can also {vault} on {vaultCluster}.',
  helpSolWatchLive:
    'Meanwhile, {canary}: an on-chain flag on mainnet that flips once someone proves Ed25519 keys can be broken. You can also {vault} on {vaultCluster}.',
  helpCanaryLink: 'watch the canary',
  helpVaultLink: 'try the post-quantum vault',
  helpEvmCalm: 'Nothing is urgent today.',
  helpEvmWhy:
    'An EVM address keeps its public key hidden until the key signs something: a transaction, an EIP-7702 delegation, or a message such as a permit. This key already has.',
  helpEvmMove:
    'To act early, move funds to a fresh address that has never signed anything, on any chain. Its key stays hidden until that address signs something.',

  programTitle: 'Solana program',
  upgradeAuthority: 'Upgrade authority',
  upgradeExposed:
    'One Ed25519 key can replace this program. A quantum attacker who derives it can rewrite the code and everything it controls.',
  upgradePda: 'Upgrades go through a program-derived address, which has no private key. Whatever controls that address can replace this program.',
  upgradeNone: 'No upgrade authority: no key can upgrade the code.',
  programClosed: 'This program has been closed and can no longer run.',
  programBuiltin: 'Built into the validator. It changes only through a network-wide feature upgrade.',
  upgradeUnknown: 'Could not determine who controls this program.',

  mintTitle: 'Token mint',
  mintBody:
    "These keys can mint supply, freeze holders or, for a permanent delegate, move anyone's balance. Ed25519 keys here, alone or in a multisig, could be taken over by a quantum attacker.",
  tokenAccountTitle: 'Token account',
  tokenAccountBody: 'These keys can move tokens out of this account, a delegate only up to its allowance:',
  tokenFrozen: "Frozen: the token program refuses transfers out of this account until the mint's freeze authority thaws it.",
  stakeTitle: 'Stake account',
  stakeBody: 'The withdrawer key can take the staked SOL out; the staker key can only delegate or deactivate it.',
  voteTitle: 'Vote account',
  voteBody: "The withdrawer key controls this validator's vote account balance.",
  nonceTitle: 'Durable nonce account',
  nonceBody: 'Only the nonce authority can withdraw from this account.',
  programDataTitle: 'Program data account',
  programDataBody: "This account stores a program's code. Its upgrade authority can replace that code.",
  bufferTitle: 'Program buffer',
  bufferBody: 'A staging account for a program upgrade. Its authority can deploy it.',
  multisigTitle: 'Token multisig',
  multisigBody:
    'An SPL Token multisig. Where it is a mint or token account authority, the token program requires signatures from its signers below and ignores a signature from this address itself, so the signers are what to check.',
  scanOwner: 'Scan owner',
  scanMint: 'Scan mint',

  rowOwner: 'Owner',
  rowDelegate: 'Delegate',
  rowCloseAuthority: 'Close authority',
  rowMintAuthority: 'Mint authority',
  rowFreezeAuthority: 'Freeze authority',
  rowPermanentDelegate: 'Permanent delegate',
  rowTransferHook: 'Transfer hook authority',
  rowPause: 'Pause authority',
  rowCloseMint: 'Close mint authority',
  rowFeeConfig: 'Transfer fee authority',
  rowFeeWithdraw: 'Withheld fee authority',
  rowConfidential: 'Confidential transfer authority',
  rowInterest: 'Interest rate authority',
  rowScaledUi: 'UI multiplier authority',
  rowMetadataUpdate: 'Metadata update authority',
  rowMetadataPointer: 'Metadata pointer authority',
  rowWithdrawer: 'Withdrawer',
  rowStaker: 'Staker',
  rowCustodian: 'Lockup custodian',
  rowVoter: 'Authorized voter',
  rowNonceAuthority: 'Nonce authority',
  rowUpgradeAuthority: 'Upgrade authority',
  rowBufferAuthority: 'Buffer authority',
  rowSigners: 'Signers',
  rowExtensions: 'Token-2022 extensions',
  rowMembers: 'Members',
  rowGovernance: 'Governance',
  rowWithdrawAuthority: 'Withdraw authority',
  rowManager: 'Manager',

  // Scanned controllers: a Squads v4 or v3 multisig, a Coral multisig, an SPL Governance account or a stake pool.
  squadsV4Title: 'Squads v4 multisig',
  squadsV4Body: 'A Squads v4 multisig. The Squads program signs as its vaults, listed below, when the members approve a transaction.',
  squadsV3Title: 'Squads v3 multisig',
  squadsV3Body:
    "A Squads v3 multisig. When the members approve a transaction, the Squads program signs as one of its authorities, listed below. It signs as this address (authority 0) only to run the multisig's own instructions, such as a change of members.",
  coralTitle: 'Coral multisig',
  coralBody: 'A Coral multisig. Its program signs as the signer address below when the owners approve a transaction.',
  governanceTitle: 'SPL Governance account',
  governanceBody:
    'An SPL Governance governance account. Its program signs as this account, and as its SOL treasury below, when a proposal passes and is executed.',
  stakePoolTitle: 'Stake pool',
  stakePoolBody:
    "A stake pool. Its program signs as the withdraw authority below, which holds the pool's stake and mints its pool token, under the pool's rules.",

  accountTitle: 'Program-owned account',
  accountBody: "A program owns this account, so that program's code decides who can change or move what it holds. Below is who can upgrade that code.",
  ownerProgram: 'Owner program',
  ownerUpgrade: "Owner program's upgrade authority",
  notChecked: 'Not checked: admin, config, pause or fee keys stored in program state. This card shows only who can upgrade the code.',

  authExposed: 'Ed25519 key · quantum-exposed',
  authPda: 'Program-derived, check its controller',
  authMultisigExposed: '{m}-of-{n} multisig · quantum-exposed signers',
  authMultisigPda: '{m}-of-{n} multisig, check its signers',
  authV4: 'Squads v4 · {m}-of-{n}',
  authV4Locked: 'Squads v4 · time-locked {m}-of-{n}',
  authV3: 'Squads v3 · {m}-of-{n}',
  authCoral: 'Coral · {m}-of-{n}',
  authDao: 'DAO · SPL Governance',
  authStakePool: 'Stake pool program',
  multisigSigners: 'Any {m} of these {n} signers can act:',
  authNone: 'None',
  todayKey:
    'Not exploitable today: no quantum computer can derive an Ed25519 private key yet. The largest elliptic-curve key broken on one so far has {bits} bits; Ed25519 keys have {target}.',
  todayMultisig:
    'Not exploitable today: a quantum attacker would have to derive enough signer keys to meet the multisig threshold, and no quantum computer can derive even one Ed25519 key yet. The largest elliptic-curve key broken on one so far has {bits} bits; Ed25519 keys have {target}.',

  // Solana result: who controls it (the header label), its quantum exposure, and how each authority was read.
  ctlSingleKey: 'Single-key controlled',
  ctlMultisig: '{m}-of-{n} multisig',
  ctlTimeLocked: 'Time-locked {m}-of-{n} multisig',
  ctlDao: 'DAO-controlled',
  ctlRevoked: 'Authority revoked or never set',
  ctlNotIdentified: 'Not identified',
  axisControl: 'Who controls it',
  axisQuantum: 'Quantum exposure',
  axisToday: 'Today',
  axisTimeLock: 'Time lock',
  axisControlRow: '{row}: {label}',
  qKey: 'Ed25519 key: quantum-exposed. Its address is its public key.',
  qMultisigOne: 'Ed25519 signer keys: quantum-exposed. One of them can meet the threshold alone.',
  qMultisig: 'Ed25519 signer keys: quantum-exposed. Meeting the threshold takes {k} of them.',
  qMultisigPda:
    "Its Ed25519 signers cannot meet the threshold alone; the others are program-derived addresses with no private key, and their programs' own checks decide.",
  qPda: "No private key: the controlling program's own checks decide.",
  qNone: 'No key holds this authority, so no key is quantum-exposed here.',
  qOtherRows: 'No supply or fund authority holds a key. The rows below show the kind of every other key.',
  qNotRead: 'Not determined: Scan could not read who controls this.',
  qOwnerKey: 'Its owner program can be upgraded by one Ed25519 key: quantum-exposed.',
  qOwnerMembers:
    'Its owner program is upgraded through a multisig: proposing, approving and executing an upgrade takes {k} of its Ed25519 member keys, which are quantum-exposed.',
  qOwnerDao:
    'Its owner program is upgraded through a DAO: the governance program carries out proposals that pass. Who can vote, and with which keys, is not read.',
  qOwnerPda: "Its owner program is upgraded through a program-derived address: no private key; that program's own checks decide.",
  qOwnerNone: 'No key can upgrade its owner program.',
  qOwnerNotRead: 'Not determined: Scan could not read who can upgrade its owner program.',
  qMembersOne: 'Ed25519 member keys: quantum-exposed. One of them can propose, approve and execute a transaction alone.',
  qMembers: 'Ed25519 member keys: quantum-exposed. Proposing, approving and executing a transaction takes {k} of them.',
  qMembersPda:
    "Its Ed25519 members cannot propose, approve and execute a transaction on their own; the other members it needs are program-derived addresses, whose programs' own checks decide, or addresses no key can sign for.",
  qConfigKey: "One Ed25519 key, the multisig's config authority, can change its members, threshold and time lock without a vote: quantum-exposed.",
  qConfigPda:
    'Its config authority, a program-derived address whose controller is not identified, can change its members, threshold and time lock without a vote.',
  qDao: 'No private key holds it: the governance program carries out proposals that pass. Who can vote, and with which keys, is not read.',
  // A controller's time lock (R12, R48).
  tlWaits: 'An approved transaction waits {duration} before it can run.',
  tlNone: 'None: an approved transaction can run at once.',
  tlConfig: '{duration}, which the config authority can change without a vote.',
  tlConfigNone: 'None, and the config authority can set one or change the members without a vote.',
  tlNoneType: 'None: this kind of multisig cannot hold a time lock.',
  tlNotRead: "Not read: the DAO's hold-up time.",
  // The evidence words of the authority engine (authority/evidence.mjs EVIDENCE_TEXT), which Watch uses too.
  evVerified: 'verified on-chain',
  evInferred: 'inferred from history',
  evNotIdentified: 'not identified',
  evNotRead: 'not read',
  evController: 'controller {level}',
  authNotRead: 'Not read',
  setsVerdict: 'Sets the verdict',

  // Solana result: what to do today. The priority is carried by these words alone, never by a colour.
  actTitle: 'What to do today',
  prioStep: 'Nothing is urgent. One change can be made today.',
  prioPlan: 'Nothing this scan read needs fixing today. Worth planning ahead.',
  prioNone: 'Nothing to do today for the keys this scan reads.',
  // The same two priorities when a controller was not identified: the scan then cannot say that nothing needs changing.
  prioStepPartial: 'One change can be made today. Scan did not identify every controller here, so there may be more to change.',
  prioPlanPartial: 'Scan did not identify every controller here, so it cannot tell whether anything needs changing today.',
  actForController: 'If you control it:',
  actForUser: 'If you hold or use it:',
  actUser: 'Nothing is needed from you today. This scan shows who can change it.',
  actUserPartial: 'This scan shows which addresses can change it, but not who controls every one of them.',
  actMultisig:
    'Move an authority that one key holds to a multisig, so that no single key can use it alone. A multisig of Ed25519 keys is not post-quantum: each signer key stays quantum-exposed.',
  actThreshold:
    'Raise the threshold, or remove a signer listed more than once, so that at least two different keys must sign. The signers stay Ed25519 keys, which are quantum-exposed.',
  actMigrationOrder:
    'Write down every key that controls this, starting with the ones on this scan, and the order you would move them in once Solana supports post-quantum accounts.',
  actController:
    'Find out which multisig or program controls each program-derived address here whose controller is not identified, and check its signers and threshold.',
  actConfigAuthority: "Remove the multisig's config authority, so that changing its members, threshold or time lock takes a member vote.",
  actTimeLock: 'Set a time lock on the Squads v4 multisig, so that an approved transaction waits on-chain for a set time before it can run.',
  actTimeLockV4:
    'This kind of multisig cannot hold a time lock. To add one, move the authority to a multisig that can, such as a Squads v4 multisig with a time lock set.',
  actDaoRules: "Check the DAO's vote thresholds, council and hold-up time in its governance settings. Scan does not read them.",
  actProgramState: 'Check who holds the admin keys the program keeps in its own state. Scan does not read them.',
  actRetry: 'Scan could not read who controls this, so it suggests no action. Try again in a moment.',

  // Solana result: the value behind the authorities. A fact line, never a score.
  valSupplyTitle: 'Supply these authorities act on',
  valBalanceTitle: 'Balance in this account',
  valTokens: '{amount} tokens',
  valSupplyNote: 'Full supply times the Jupiter price, not what could be sold.',
  valBalanceNote: 'Balance times the Jupiter price.',
  valAllowance: 'This delegate can move up to {amount} tokens.',
  valAllowanceUsd: 'This delegate can move up to {amount} tokens ({usd} at the Jupiter price).',
  valAllowanceOver: "This delegate's allowance is {amount} tokens, more than this account holds, so it can move the whole balance.",
  valAllowanceOverUsd:
    "This delegate's allowance is {amount} tokens, more than this account holds, so it can move the whole balance ({usd} at the Jupiter price).",
  valNoPrice: 'Jupiter has no price for this token, so no USD value is shown.',
  valPriceFailed: 'The price could not be loaded right now, so no USD value is shown. Try again in a moment.',
  valNotComputed:
    'This token scales its displayed amounts (a UI multiplier or accrued interest), and this read did not compute them, so no amount or value is shown.',

  // Solana result: a stake account's lockup.
  lockupUntil: "Locked until {date}. Until then, a withdrawal also needs the lockup custodian's signature.",
  lockupUntilEpoch: "Locked until epoch {epoch}; this read is in epoch {current}. Until then, a withdrawal also needs the lockup custodian's signature.",
  lockupUntilBoth:
    "Locked until {date} and epoch {epoch}; this read is in epoch {current}. Until both have passed, a withdrawal also needs the lockup custodian's signature.",
  lockupEnded: 'No lockup in force: it ended {date}.',
  lockupEndedEpoch: 'No lockup in force: it ended at epoch {epoch}.',
  lockupEndedBoth: 'No lockup in force: it ended {date} and at epoch {epoch}.',
  unixTime: 'unix time {n}',

  // Solana result: what it does not cover.
  covTitle: 'Not covered by this result',
  covPdaNotIdentified: 'Not identified: the program, multisig or DAO behind each program-derived address shown here without a named controller.',
  covHistory:
    "Not read: transactions older than this RPC serves, or beyond the latest few of each address. Scan names a controller only when it derives the address from that controller and reads the controller's account.",
  covExtensionsNotRead: "Not read: this account's Token-2022 extensions, because the RPC returned the account undecoded.",
  covSpendingLimits: 'Not checked: Squads v4 spending limits, which can let named members move set amounts out of a vault without a vote or time lock.',
  covDaoRules: "Not read: the DAO's vote thresholds, council, hold-up time and who holds its voting power.",
  covControllerProgram:
    'Not followed here: who can upgrade the multisig, governance or stake pool program behind a controller shown here. Scan that program to see it.',
  covMetadata:
    "Not checked: a metadata account outside the mint (such as Metaplex) and its update authority, which can change the token's name, symbol and image.",
  covTokenAccountMint:
    "Not checked here: the mint's freeze authority and, on Token-2022, its permanent delegate, which can also freeze or move these tokens. Scan the mint to see them.",
  custodyNotChecked:
    'Not visible on-chain: how each key shown here is kept and who holds it (a hardware wallet, a custodian, a browser wallet).',
  codeCheckBound: 'Whoever can upgrade the code can also replace every check it makes, post-quantum signature checks included.',

  // Solana result: the controller behind a program-derived address, as the lookup found it.
  ctlrV4Vault: 'Vault {index} of Squads v4 multisig',
  ctlrV3Authority: 'Authority {index} of Squads v3 multisig',
  ctlrCoralSigner: 'Signer of Coral multisig',
  ctlrGovAccount: 'This address is an SPL Governance governance account, which signs for itself.',
  ctlrGovTreasury: 'SOL treasury of SPL Governance account',
  ctlrPoolWithdraw: 'Withdraw authority of stake pool',
  ctlrProgram: 'Program',
  ctlrRealm: 'Realm',
  ctlrNotListed: "This program is not in the Realms program list; it prints SPL Governance's instruction log lines.",
  ctlrApprove: '{m} of the {n} members who can vote must approve.',
  ctlrApproveAll: '{m} of the {n} members must approve.',
  ctlrNonVoting: 'Members without a vote: {n}.',
  ctlrMembers: 'Members: {kinds}.',
  ctlrConfigNone: 'No config authority: changing the members, threshold or time lock takes a member vote.',
  ctlrConfigKey: 'Config authority: one Ed25519 key, which can change the members, threshold and time lock without a vote.',
  ctlrConfigPda:
    'Config authority: a program-derived address, which can change the members, threshold and time lock without a vote. Its controller is not identified.',
  ctlrConfigBurned:
    'Config authority: an address no key can sign for. Every change to the members, threshold or time lock needs its signature, so none of them can change.',
  ctlrShowMembers: 'Show the {n} members',
  ctlrNoVote: 'cannot vote',
  ctlrNoInitiate: 'cannot propose',
  ctlrNoExecute: 'cannot execute',
  ctlrBurned: 'No key can sign',
  ctlrManagerNote: "The manager sets the pool's fees and its staker; the staker moves stake between validators.",
  ctlrPoolMint: 'Its pool token is the mint scanned here.',
  ctlrPoolMintAuthority: "The pool token's mint authority is this withdraw authority.",
  ctlrFoundAccount: "Read from this address's own account.",
  ctlrFoundCard: 'Scan derived this address from the account scanned here and read that account.',
  ctlrFoundKnown:
    "Found through Qanary's list of known controllers, then confirmed on-chain: this address derives from that account, read just now.",
  ctlrFoundTx: "Found in transaction {sig}: Scan derived this address from the controller and read the controller's account.",
  ctlrScanHint: 'If you know which multisig, DAO or stake pool it belongs to, scan that address to see what it signs as.',
  ctlrScan: 'Scan controller',
  ctlrSignsAs: 'Signs as',
  ctlrRoleVault: 'Vault {index}',
  ctlrRoleAuthority: 'Authority {index}',
  ctlrRoleSelf: "This multisig (authority 0), only for the multisig's own instructions",
  ctlrRoleSigner: 'Signer',
  ctlrRoleGovernance: 'This governance account',
  ctlrRoleTreasury: 'SOL treasury',
  ctlrRoleWithdraw: 'Withdraw authority',
  kindKey: '1 Ed25519 key',
  kindKeys: '{n} Ed25519 keys',
  kindPda: '1 program-derived address',
  kindPdas: '{n} program-derived addresses',
  kindBurned: '1 address no key can sign for',
  kindBurnedMany: '{n} addresses no key can sign for',
  // Why a controller is not identified, or was not looked up.
  nidFull: 'Controller not identified: this RPC reports its full history and returned no transaction that lists this address.',
  nidFrom: 'Controller not identified: this RPC serves transactions from {date} on, and none of them lists this address.',
  nidFromSlot: 'Controller not identified: this RPC serves transactions from slot {slot} on, and none of them lists this address.',
  nidNone: 'Controller not identified: this RPC returned no transaction that lists this address.',
  nidNotMatched:
    'Controller not identified: none of the {n} latest transactions of this address, back to {time}, names a multisig, DAO or stake pool account from which this address is derived.',
  nidNotMatchedNoTime:
    'Controller not identified: none of the {n} latest transactions of this address names a multisig, DAO or stake pool account from which this address is derived.',
  nidNotMatchedOne:
    'Controller not identified: the latest transaction of this address, from {time}, names no multisig, DAO or stake pool account from which this address is derived.',
  nidNotMatchedOneNoTime:
    'Controller not identified: the latest transaction of this address names no multisig, DAO or stake pool account from which this address is derived.',
  nidNoneRead:
    "Controller not identified: none of this address's latest transactions was read, because each one failed on-chain or this result's limit of {n} transactions was already used.",
  nidCalls: "Controller not identified: the lookup used this result's {calls} requests before it could finish.",
  nidTime: "Controller not identified: the lookup reached this result's time limit of {seconds} seconds.",
  nidDerivations: "Controller not identified: the lookup reached this result's limit of {n} address derivations.",
  nidRefused: "Controller not identified: this RPC refused the lookup's account or transaction history reads.",
  nidFailed: "Controller not identified: the lookup's account or transaction history reads failed. Try again in a moment.",
  nidNotTried: 'Controller not looked up: Scan looks in transaction history for supply and fund authorities only.',
  nidSkipped: 'Controller not looked up: Scan looks in the history of at most {n} addresses per result.',
  nidCut: 'Controller not identified: an account it would need is larger than the {read} bytes Scan reads of it.',
  nidV4Multisig:
    'This address is a Squads v4 multisig account, not one of its vaults, and Scan does not identify what can sign as it. Scan it to see its members and the vaults it signs as.',
  nidV3Multisig:
    "This address is a Squads v3 multisig account. The Squads v3 program signs as it (authority 0) only to run the multisig's own instructions, never another program's, so Scan names no controller for it. Scan it to see its members and the authorities it signs as.",
  nidNoCrypto: 'Controller not identified: this page cannot derive addresses (no Web Crypto).',
  nidOnCard:
    'Controller not looked up: Scan does not look up the controllers on the card of a scanned multisig, DAO or stake pool. Scan this address to look it up.',

  evmTitle: 'EVM address',
  evmExposedBody:
    'This key has signed transactions, so its public key is on-chain. It is the same key on every EVM chain, so funds on all of them share the same exposure.',
  evmNotSeenBody:
    'No outgoing transaction on the chains checked here. If this key has ever signed anything else (a transaction on another chain, a multisig approval, a permit or a login), its public key is already exposed.',
  evmUnknownBody: 'Some chains could not be reached, so exposure could not be ruled out. Try again in a moment.',
  evmContractBody:
    'This is a contract. No private key sits behind it; its owner or admin keys decide what it can do, and this basic check does not read them.',
  evmNativeNote: 'Basic check: native balance, nonce and code only. ERC-20 tokens behind the same key share the same exposure.',
  colChain: 'Chain',
  colNonce: 'Nonce',
  colBalance: 'Balance',
  colStatus: 'Status',
  rpcError: 'unreachable',

  // results + shared
  // The Solana source line, in parts joined with ' · '. The RPC is named by its host only, never its URL or key.
  srcSolana: 'Read-only · Solana mainnet',
  srcSlot: 'slot {slot}',
  srcSlots: 'slots {min} to {max}',
  srcRpc: 'RPC: {host}',
  srcPrices: 'prices from Jupiter',
  srcHoldings: 'token balances and prices from Jupiter',
  srcBalances: 'token balances from Jupiter',
  srcTransaction: '1 transaction read',
  srcTransactions: '{n} transactions read',
  srcEvm: 'Read-only · {chains}',
  evmTableCaption: 'Exposure and native balance per EVM chain',
  copyAddress: 'Copy address',
  copiedAddress: 'Address copied',
  addrLinkLabel: '{value}, view on {host} (opens in a new tab)',
  sourceLabel: 'Source: {host} (opens in a new tab)',
  details: 'Details',

  // Solana post-quantum migration status (/qday). Every entry's date and source are in data/qday.ts, with the day of the last check.
  qdayTitle: 'Solana post-quantum migration status',
  qdaySub:
    'Where the move to post-quantum signatures stands on Solana and other chains: what Qanary reads from the chain, then dated entries with links to their sources. Last checked {date}.',
  bits: 'bits',
  // The part read from the chain. Its figures are in data/pq.json, those of migPlan in data/pq-plans.json, and the rules of both in
  // docs/pq-migration.md.
  migTitle: 'Upgrade keys of {programs} DeFi programs',
  migSub:
    'These are the {programs} programs behind {protocols} large DeFi protocols, the same list as the {atlas}. Ed25519 is the kind of key Solana wallets use today, so an Ed25519 key here is the normal case and not a flaw. A large enough quantum computer could derive its private key; no such machine exists today.',
  migWho: 'Who can approve an upgrade',
  migEd: 'Ed25519 keys',
  migEdFoot: 'programs that Ed25519 keys can upgrade with no other signer',
  migUnknown: 'Not determined',
  migUnknownFoot: 'a DAO or another program signs',
  migNoKey: 'No key',
  migNoKeyFoot: 'nobody can upgrade the program',
  migPqFoot: '{n} of {total} multisig member keys',
  migSteps: 'Steps of a move to post-quantum keys',
  migStepsNote: 'Each step is answered on its own. A team can take them in another order or skip one.',
  migYes: 'Yes for {n} of {total} programs',
  migNo: 'No for {n} of {total} programs',
  migKnown: 'Keys known',
  migKnownAbout: 'The address of every key that can approve an upgrade is known.',
  migKnownNote: 'Not determined: {unknown}, where a DAO, another program or an address of unknown kind signs. Does not apply: {none}, which nobody can upgrade.',
  migPlan: 'Plan published',
  migPlanAbout: 'The team has published a dated plan for moving these keys.',
  migPlanValue: 'None found',
  migPlanNote:
    'Searched: {n} of {total} protocols. This row counts protocols, not programs. A plan may exist that this search did not find. A plan for wallets, for a whole company or for the network does not count as one.',
  migPlanOpen: 'Proposals by a team that are still open for discussion, and so not counted as a plan: {n}.',
  migPlanEarlier: 'Earlier searches: {list}.', // from the second search on
  migPlanEarlierNone: '{date}, found for none of {searched} protocols',
  migPlanEarlierFound: '{date}, found for {n} of {searched} protocols',
  migBackup: 'Backup key on record',
  migBackupAbout: 'A post-quantum key is registered next to the Ed25519 key.',
  migBackupValue: 'Not available yet',
  migBackupNote:
    'The PQ Key Registry has no program address yet, so there is no record to read. A record is not a key in use: Solana does not check it today, and the Ed25519 key still signs alone.',
  migAdded: 'Post-quantum signer added',
  migAddedAbout: 'A post-quantum key can approve an upgrade.',
  migAddedNote: 'Not determined: {unknown}. Does not apply: {none}.', // after atlasKeysPqNoneNote or migAddedOther
  migAddedOther: 'Of the {total} signer keys read, {ed} are Ed25519 keys and none is a known post-quantum account.', // while some are of unknown kind
  migRemoved: 'Ed25519 keys removed',
  migRemovedAbout: 'Ed25519 keys can no longer upgrade the program on their own.',
  migRemovedNote: 'Ed25519 keys can upgrade these programs with no other signer. Not determined: {unknown}. Does not apply: {none}.',
  migNetwork: 'The network',
  migStop: 'Network stops accepting Ed25519',
  migStopAbout: 'Validators refuse Ed25519 signatures.',
  migStopValue: 'No date',
  migStopNote:
    "The PQ Key Registry's specification names no date and has no switch on the chain for this. It describes a halt of the network, a new validator version and a restart. Anza calls a halt the worst case and expects a planned change to be smoother.",
  migRead: 'Read from the chain',
  migReadAt: '{date}, slot {slot}',
  migStated: 'Stated by the source',
  migSearched: 'Public pages searched', // for a row whose answer comes from a search, with its day
  migCheckedAt: 'checked {date}',
  migLimitBehind:
    'A key behind a DAO or another program is not seen. In {n} of the {total} multisigs, an address without a private key can change the members and the threshold without a vote, and this read does not show who signs for it.',
  migLimitHolder: 'It shows keys, not who holds them.',
  migLimitSnapshot:
    'A snapshot: the multisigs and their signer keys were read on {date} at slot {slot}, the upgrade authorities on {atlasDate} at slot {atlasSlot}. One transaction can change any of them.',
  migRelated: 'Related work: {blueshift} checks Solana addresses, {pqtracker} follows 41 chains (read {date}), and {defillama} compares chains in a table.',
  migSourcesTitle: 'Plans and news, by source',
  migSourcesSub: 'What others state, as dated entries. Each has a link to the page it comes from.',
  pqSolanaTitle: 'Solana',
  pqTimeline:
    'Solana Foundation update: the target for post-quantum signatures on mainnet, starting with ML-DSA-44, moves from March to February 2027. A post-quantum finality signal for consensus (SIMD-0772) has the same target. The registry for backup keys and a public test cluster are planned for December 2026, and Quantumglow stays at the end of 2027. The timeline lists the Squads post-quantum multisig as live on mainnet. It does not name upgrade authorities.',
  pqRegistryCode:
    'The PQ Key Registry as of this date: its code is public, and its README calls it a demo. Nothing has been audited, and it has no fixed program address yet. A program-derived address, a multisig vault included, cannot register there. The members of a multisig can, each for their own key.',
  pqUpdateDecember:
    'Solana Foundation update: post-quantum signing is used for swaps, transfers and app upgrades on devnet. The target at the time was 31 March 2027.',
  pqWorkingGroup:
    'The Solana Foundation announced a Post-Quantum Working Group of developers, cryptographers, wallet teams, infrastructure providers and institutions, to test implementations and coordinate the migration.',
  pqSimd759:
    'SIMD-0759 (a Solana Improvement Document), opened on this date and still at the Idea stage, proposes letting transaction signers, including the fee payer, sign with ML-DSA-44, a post-quantum signature scheme. It does not migrate existing Ed25519 accounts: holders would move funds to new addresses. It does not name upgrade authorities.',
  pqSimd772:
    'SIMD-0772, opened on this date as a draft, proposes a second finality signal for consensus: validators would also sign finalized blocks with ML-DSA-44 keys. It covers consensus, not accounts or upgrade authorities.',
  pqSquadsTest:
    'The founder of Squads reports a test on mainnet: a multisig transaction that needs two of three signers was approved by an ML-DSA-44 key and a Falcon-512 key.',
  pqSquads:
    'Squads, a Solana multisig provider, says Falcon-512 signing works on Solana mainnet and plans a broader production rollout of post-quantum signing in the first quarter of 2027.',
  pqRecoveryKeys:
    'Solana Foundation plan at the time: core developers targeted 31 March 2027 for holders to register post-quantum recovery keys for their accounts on mainnet, under one or more of Falcon-512, ML-DSA-44 and SLH-DSA-128s, and the end of 2027 for hash-based signatures in consensus (Quantumglow).',
  pqSeedProof:
    'The Solana Foundation says that owners whose keys come from a seed could still prove ownership after a break of Ed25519, with a proof named Ed25519-PoKoS. Keys imported without a seed get a separate path, with the details to follow. The post does not say how the network would use such a proof.',
  pqPlan:
    "Solana Foundation plan at the time: no immediate change to Solana's cryptography, with Falcon, a post-quantum signature scheme, under evaluation. If the threat became real, new wallets would move first, then existing ones.",
  pqAnza:
    'Anza puts the chance of a quantum computer that breaks 256-bit elliptic-curve keys within 5 years at 3–5%. Its migration design is written for wallets and does not name upgrade authorities or multisigs.',
  pqAnzaRegistry:
    'Anza: a planned native program, the PQ Key Registry, would let a wallet link its Ed25519 key to post-quantum keys derived from its existing seed phrase, so the network could switch schemes without funds moving.',
  pqSimd461: 'SIMD-0461, which proposed letting programs verify Falcon signatures, was closed without being merged. Its author paused the work until there is more demand.',
  pqGapTitle: 'What these plans cover',
  pqGap:
    "As of these dates, the plans by the Solana Foundation, Anza and Squads cover wallets, the accounts holders control, consensus and multisig signing. None names upgrade authorities, the keys that can replace a program's code. The PQ Key Registry's specification expects that validators, once changed, would let a registered key sign for every authority its wallet holds. A program-derived address, such as a multisig vault, would stay under its program. The update of 14 December reports app upgrades signed with post-quantum keys on devnet, and does not say how upgrade authorities on mainnet would move. Blueshift's roadmap does name them: it proposes to revoke an upgrade key or to move it to a post-quantum key. The top of this page shows which kinds of keys can approve upgrades today.",
  pqOtherTitle: 'Other chains',
  pqBitcoin: 'Bitcoin: BIP-360, a post-quantum proposal, is still a draft, at version 0.13.0.',
  pqEthereum:
    'Ethereum: as of December 2026, its post-quantum roadmap targets the first half of 2027 for post-quantum transactions on mainnet, a target and not a fixed date.',
  pqAlgorand: 'Algorand: Falcon accounts have been live on mainnet since August 2026.',
  pqHardwareTitle: 'Quantum computers',
  pqRecord:
    'The largest elliptic-curve key broken on a quantum computer so far has {bits} bits, a toy size next to the {target} bits of an Ed25519 key (Project Eleven Q-Day Prize).',
  pqOdds:
    '{value}: the chance of a cryptographically relevant quantum computer within 10 years, according to a Global Risk Institute expert survey.',
  pqNoDate: 'Qanary gives no date for such a machine.',

  // errors
  errCancelled: 'Canceled in your wallet. Nothing was sent.',
  errFunds: 'Your wallet needs more devnet SOL for this and the fee. Use Get devnet SOL.',
  errFundsSol: 'Your wallet needs more SOL for this and the fee.',
  errProgram: 'The program rejected this transaction. Nothing moved.',
  walletCancelledAfterSign:
    'Canceled in your wallet, but one-time key #{n} had already signed this request. To keep that key safe, Qanary can only re-send this exact request until it lands.',

  // wallet
  connectWallet: 'Connect wallet',
  walletsTitle: '{tag} wallets',
  walletsTitleSplit: 'Wallets',
  walletsHint: 'Only needed for the {cluster} Vault and Bounty. Scanning works without a wallet.',
  walletsHintSplit: 'Only needed for the Vault ({vault}) and the Bounty ({bounty}). Scanning works without a wallet.',
  connecting: 'Connecting…',
  noWallet: 'No Solana wallet found. Install Phantom, Solflare or Backpack, then reload.',
  disconnect: 'Disconnect',
  devnetBannerTitle: 'Devnet demo · unaudited',
  devnetBanner: "Unaudited research code on devnet: never send real funds. Set your wallet's network to devnet before you sign.",
  vaultCanarySplit: 'This vault follows the canary on {vault}, not the one on the Bounty page.',
  mainnetBannerTitle: 'Mainnet · unaudited',
  mainnetBanner:
    "Unaudited research code holding real SOL: deposit only amounts you can afford to lose. Set your wallet's network to mainnet before you sign.",
  getDevnetSol: 'Get devnet SOL',
  airdropOk: 'Requested 1 devnet SOL. It usually arrives within a few seconds.',
  airdropFailed: 'The devnet airdrop is rate-limited right now. Get devnet SOL from the web faucet instead.',
  faucetOpen: 'Open faucet.solana.com',
  faucetOr: 'or use faucet.solana.com',
  faucetGet: 'Get devnet SOL at faucet.solana.com',
  opensNewTab: '(opens in a new tab)',
  viewTx: 'View on Solana Explorer ({cluster})',

  // vault
  vaultSectionTitle: 'Qanary Vault',
  vaultSectionSub:
    'Custody behind hash-based post-quantum signatures (LM-OTS, NIST SP 800-208). Every action uses a fresh one-time key; the vault address never changes.',
  vaultStep1: 'Create a vault and write down its 24-word phrase, the only key.',
  vaultStep2: 'Deposit {sol} from your wallet.',
  vaultStep3: 'Withdraw with a post-quantum signature made in this browser. Your wallet only pays the fee.',
  createVault: 'Create a vault',
  openVault: 'Open a vault',
  needWalletToCreate: "Connect a {wallet} first. It pays the vault's rent and fees; it never holds the vault key.",
  openNoWallet: 'Opening works without a wallet. Deposits and withdrawals need one to pay fees.',
  phraseTitle: 'Write down your recovery phrase',
  phraseWarn:
    "These 24 words are the only key to this vault. Anyone with them controls it; lose them and the funds are gone. Qanary keeps them only in this page's memory and never saves or sends them. Write them down offline, in order.",
  phraseSaved: 'I wrote down all 24 words, in order',
  quizTitle: 'Check your copy',
  quizBody: 'The words are hidden now. Type these ones from what you wrote down: the phrase is the only way back into the vault.',
  quizWord: 'Word #{n}',
  quizShowAgain: 'Show the words again',
  allowWallet: 'Also let my connected wallet withdraw while the canary lives (optional, less safe)',
  allowWalletRisk:
    "Convenient, but until someone trips the canary this path is only as safe as your wallet's Ed25519 key. An attacker who breaks that key does not have to trip the canary first.",
  vaultExisted: 'This vault already existed with your key; it is now open.',
  foreignOwner: 'Wallet access on this vault belongs to a different wallet. Remove it with a post-quantum signature before depositing.',
  oneDevice:
    "Before signing, the app checks this browser (across tabs) and every vault transaction since the current one-time key took over for a request that key already signed. Two devices signing different requests at the same moment, before either lands, would still weaken it: use one device at a time.",
  keySignedElsewhere:
    'Another device already put a different request signed by one-time key #{n} on-chain. To keep the key safe, the request signed in this browser will never be sent: only the on-chain request can be sent with this key now.',
  pendingUnreadable:
    "This browser's record of what one-time key #{n} signed cannot be read, so Qanary signs nothing more with that key here: a different request could weaken it. If you sent a request with key #{n}, wait for it to land.",
  historyUnreadable:
    "Could not read the vault's full history on {cluster}, so one-time key #{n} signed nothing: it must first be checked for a request signed on another device. Try again in a moment.",
  historyTooLong:
    'The vault has {max} or more transactions since one-time key #{n} took over, too many to check here for a request signed on another device. To keep the key safe, nothing was signed.',
  badAmount: 'Enter a positive SOL amount, like 0.5, with at most 9 decimals.',
  badBalance: 'That is more than the vault can spend.',
  badDestination: 'Enter a valid wallet address (not the vault, a program or a sysvar).',
  badRent: 'A brand-new destination needs at least the rent-exempt minimum (about 0.00065 SOL).',
  pendingLanded: 'The pending request for key #{n} already landed.',
  confirmCreate: 'Create vault on {cluster}',
  phraseLabel: 'Recovery phrase',
  wordCount: '{count}/24 words',
  chainCaption: 'LMOTS_SHA256_N24_W8 · 26 hash chains · 652-byte signature',
  phrasePlaceholder: 'Enter your 24-word recovery phrase',
  invalidPhrase: 'That is not a valid recovery phrase.',
  noVaultFound: 'No vault exists for this phrase on {cluster}. Check the words, or create a new vault.',
  keyMismatch:
    'This phrase opens a vault whose current key does not match. Do not sign anything; check that you are on {cluster} and the words are in order.',
  open: 'Open',
  vaultAddress: 'Vault address',
  balance: 'Spendable',
  spendableHint: 'Excludes the {rent} SOL rent reserve.',
  keysUsed: 'Post-quantum signatures used',
  nextKey: 'Next one-time key: #{n}',
  classicalOwner: 'Wallet access',
  ownerNone: 'Off: only post-quantum signatures can move funds',
  ownerYours: 'On: your wallet {owner} (Ed25519; closes if the canary trips)',
  ownerForeign: '{owner}: a different wallet',
  ownerOn: 'On: {owner}',
  ownerClosed: 'Closed by the canary',
  trippedNotice:
    'The canary has tripped. Wallet withdrawals are closed for every Qanary vault; post-quantum withdrawals still work.',
  depositAmount: 'Deposit amount (SOL)',
  deposit: 'Deposit',
  max: 'Max',
  maxDepositLabel: 'Max: your wallet balance minus {reserve} SOL kept for fees',
  maxWithdrawLabel: 'Max: the full spendable balance',
  badDeposit: 'That is more than your wallet can deposit: it needs to keep {reserve} SOL for network fees.',
  destination: 'Send to',
  destinationPlaceholder: 'Your connected wallet',
  destinationHint: 'Leave empty to withdraw to your connected wallet.',
  withdrawAmount: 'Withdraw amount (SOL)',
  withdrawPq: 'Withdraw with post-quantum signature',
  withdrawWallet: 'Withdraw with wallet',
  pqHint: 'Signed in this browser with one-time key #{n} (LM-OTS, takes about a second). Your wallet only pays the fee.',
  amountSol: 'Amount (SOL)',
  removeWallet: 'Turn off wallet access (uses one post-quantum signature)',
  pendingTitle: 'One-time key #{n} is waiting on a request',
  pendingBody: 'It already signed: {summary}.',
  pendingExplain:
    'This one-time key already signed this exact request. For safety it can only send this request; it cannot sign a different one.',
  pendingCreateNote:
    'This happens when an earlier create was canceled in the wallet. Re-sending creates the vault with this exact request; no new signature is made.',
  pendingOtherWallet: 'This is not the wallet connected now; wallet access will go to the address above.',
  summaryWithdraw: 'withdraw {amount} SOL to {destination}',
  summaryOwnerOff: 'turn off wallet access',
  summaryOwnerOn: 'turn on wallet access for {owner}',
  resend: 'Re-send this request',
  checkVault: 'Check the vault on Solana Explorer',
  closeVault: 'Cancel',
  vaultNotLoaded: 'The vault could not be read from {cluster} yet. Public RPC nodes can lag a few seconds behind.',
  vaultStillMissing: 'The vault still could not be read. Wait a few seconds, then reload again.',
  reloadVault: 'Reload vault',
  connectFirst: 'Connect a {wallet} first. It pays the network fees.',
  stepCheck: 'Checking the request',
  stepSign: 'Signing with one-time key #{n} in your browser',
  stepKeys: 'Generating your vault keys',
  stepSignAccess: 'Signing wallet access with one-time key #0',
  stepApprove: 'Approve the network fee in {wallet}',
  stepApproveTx: 'Approve in {wallet}',
  stepConfirm: 'Confirming on {cluster}',
  createdOk: 'Vault created on {cluster}. Next: deposit some {sol}.',
  depositOk: 'Deposited {amount} SOL into the vault.',
  withdrawPqOk: 'Withdrew {amount} SOL with post-quantum signature #{n}. Key #{next} is now active.',
  withdrawWalletOk: 'Withdrew {amount} SOL through wallet access (Ed25519 path).',
  removeWalletOk: 'Wallet access is off. Only post-quantum signatures can move funds now.',
  accessOnOk: 'Wallet access is on for {owner} until the canary trips.',
  yourWallet: 'your wallet',

  // canary
  canarySectionTitle: 'Qanary Bounty: the canary',
  canarySectionSub:
    'A SOL bounty sits behind an Ed25519 key that nobody holds the private key for. Only someone who can break elliptic-curve keys can claim it, and claiming it flips a public flag that vaults, and any Solana program, can read.',
  canarySectionSubSplit:
    'A SOL bounty sits behind an Ed25519 key that nobody holds the private key for. Only someone who can break elliptic-curve keys can claim it, and claiming it flips a public flag that any program on {bounty} can read. Qanary Vault follows the canary on {vault}.',
  canaryLoading: 'Reading the canary on {cluster}…',
  canaryAlive: 'Alive: nobody has claimed the bounty or tripped the flag',
  canaryTripped: 'Tripped: someone signed with the canary key. Treat Ed25519 keys as broken.',
  canaryDrained: 'Drained: the honeypot fell below its baseline, so someone signed with the canary key. The flag is not tripped yet.',
  trippedByClaim: 'First tripped at slot {slot} by a bounty claim, paid to',
  trippedByHoneypot: 'First tripped at slot {slot}, when the honeypot fell below its baseline.',
  canaryRpcError: 'Could not reach {cluster} to read the canary. Retrying every 30 seconds.',
  canaryNotInitialized: 'The bounty program is live on {cluster}, but the canary has not been initialized yet.',
  canaryNotDeployed: 'The bounty program was not found on {cluster}.',
  canaryMainnetTitle: 'Real SOL on mainnet',
  canaryMainnetBody:
    "The bounty pool and the honeypot hold real mainnet SOL. As deployed, the program has no withdraw: only a valid signature by the canary key can move either. A claim takes the pool; a drop in the honeypot trips the flag. The program is unaudited, and until its upgrades are frozen, its deployer key could change the code that guards the pool. Set your wallet's network to mainnet before you sign.",
  retryNow: 'Retry now',
  lastChecked: 'Last checked {time} · rechecks every 30 s',
  signalTitle: 'A signal, not a detector',
  signalBody: 'The attacker chooses to send it. It cannot stop the first attacker, and a silent attacker never trips it.',
  verifySummary: 'How do we know nobody has the key?',
  verifyBody: 'The canary key is a curve point made by hashing a public sentence, so no private key was ever generated for it:',
  verifyFormula: '8 · decompress(SHA-256("Qanary canary v1: nobody knows the private key of this point" ‖ 0x01))',
  verifyHow:
    'Re-derive it with onchain/scripts/canary_key.py (Python standard library only) or the curve25519-dalek test in onchain/programs/qanary_bounty/tests/test_canary_key.rs.',
  viewScript: 'View the script',
  initCanary: 'Initialize the canary',
  bountyPool: 'Bounty pool',
  honeypot: 'Honeypot balance',
  canaryKey: 'Canary key',
  fundBounty: 'Add to the bounty',
  fundHoneypot: 'Add to the honeypot',
  runWatchdog: 'Run watchdog check',
  hintBounty: 'Paid to whoever first signs with the canary key.',
  hintHoneypot: 'Plain SOL at the canary key. If it ever leaves, anyone can run the watchdog to trip the flag.',
  hintWatchdog: 'Costs only the fee. Trips the flag if the honeypot balance dropped.',
  drainedTitle: 'Anyone can trip the flag now',
  drainedBody:
    'The honeypot holds {balance} SOL, below its recorded baseline of {baseline} SOL, and only a signature by the canary key can move that SOL. Run the watchdog check: it costs only the fee, and the program then trips the flag on-chain. Until someone does, programs that read the flag still see the canary as alive.',
  fundBountyOk: 'Added {amount} SOL to the bounty.',
  fundHoneypotOk: 'Added {amount} SOL to the honeypot.',
  watchdogOk: 'Watchdog ran: the honeypot is intact and the canary is alive.',
  watchdogTripped: 'Watchdog tripped the canary: the honeypot balance dropped.',
  canaryInitOk: 'Canary initialized on {cluster}.',

  // Roadmap page: the plan, and funding and independence
  modelEyebrow: 'Roadmap',
  modelTitle: 'Plan and funding',
  modelSub:
    'Everything Qanary runs is free and open source. Below is what runs today, what runs as a closed beta, and what is paused. No launch dates are promised.',
  phaseLive: 'Live',
  phaseBeta: 'Closed beta',
  phaseDevnet: 'Devnet',
  phasePaused: 'Paused',
  roadScanTitle: 'Qanary Scan',
  roadScanBody:
    'Paste any Solana program, token or wallet. Since version 2, each result leads with who can change it and how strong that control is, then which of those keys are Ed25519 keys and how each fact was read. Admin keys a program keeps in its own state are not read. Free, with no wallet and no sign-up.',
  roadAtlasTitle: 'Qanary Atlas',
  roadAtlasBody:
    'Names {protocols} large DeFi protocols and the programs they run or share, and rates none of them. Who can upgrade each program was read from the chain on {date}. For the same programs, the PQ migration page counts which kinds of keys can approve an upgrade. Those counts name no protocol.',
  roadCensusTitle: 'Readiness census',
  roadCensusBody:
    "Who can change the programs behind Solana's largest DeFi protocols, and who can mint or freeze large tokens, in aggregates only, from an open script anyone can re-run. The first edition is from November 2026; the plan is a new edition every quarter.",
  roadWatchTitle: 'Qanary Watch',
  roadWatchBody:
    'Telegram alerts for the programs and tokens a team depends on but does not run: an upgrade, an authority handed to another key, or a multisig that changes its members or threshold. Each alert states what changed and how it was read. It runs as a closed beta: a team asks the bot for access.',
  roadCanaryTitle: 'Qanary Bounty (the canary)',
  roadCanaryBody:
    'A SOL bounty behind an Ed25519 key nobody holds. Claiming it flips a public on-chain flag that any program can read. It runs on devnet and moves to mainnet only if a grant pays for it.',
  roadCanaryBodyMainnet:
    'A SOL bounty behind an Ed25519 key nobody holds. Claiming it flips a public on-chain flag that any program can read. Live on mainnet and unaudited.',
  roadVaultTitle: 'Qanary Vault',
  roadVaultBody:
    'SOL behind hash-based one-time signatures (LM-OTS), opened with one 24-word phrase. It stays a devnet demo, and research is paused until an audit is funded.',
  roadVaultBodyMainnet:
    'SOL behind hash-based one-time signatures (LM-OTS), opened with one 24-word phrase. Live on mainnet and unaudited: use only amounts you can afford to lose. New work is paused until an audit is funded.',
  fundingTitle: 'Funding and independence',
  fundingFree: 'Free and open source: the code is Apache-2.0, and Scan, the Atlas, the census, the canary and the vault demo are free to use.',
  fundingPrizes: 'So far Qanary has been funded by small prizes.',
  fundingGrants: 'Qanary is applying for grants.',
  fundingNoPaid: 'No paid tiers are offered, and nothing here is for sale.',
  fundingAggregates: 'The census publishes aggregates only and does not rate any single protocol or token.',
  fundingTokenTitle: 'Tokens',
  tokenNote:
    'Qanary does not sell a token. Holding any token that uses the Qanary name, $QANARY included, gives no claim on Qanary, its code or any revenue.',

  // footer
  limitsTitle: 'Honest limits',
  limit1: 'Qanary does not make Solana or any token quantum-proof. The vault protects only the funds it holds.',
  limit2: 'No quantum computer can break 256-bit elliptic-curve keys today. The public record is a {bits}-bit key (April 2026).',
  limit3:
    'The canary is a signal an attacker chooses to send, not a detector. It cannot stop the first attacker, and a silent attacker never trips it.',
  limit4:
    'Both programs run on devnet, are unaudited, and can still be upgraded by a classical (Ed25519) deployer key. Never use real funds.',
  limit4Mainnet:
    'Both programs run on mainnet, are unaudited, and can still be upgraded by a classical (Ed25519) deployer key. Use only amounts you can afford to lose.',
  limit4Split:
    'The {mainnet} runs on mainnet and the {devnet} on devnet only. Both are unaudited and can still be upgraded by a classical (Ed25519) deployer key. On mainnet, use only amounts you can afford to lose; on devnet, never use real funds.',
  limit6:
    "The scanner is read-only, but lookups go to third-party public RPC endpoints and Jupiter's price API, which can see which addresses you check. The address goes into this page's link after # (#a=), so the link can be shared, and browsers never send that part to this site. Each completed scan also sends one empty request to this site to count scans per day: it carries no scanned address and sets no cookie, but like any request, the host's logs briefly keep its time, IP address and browser.",
  programsTitle: 'Programs · {cluster}',
  programsTitleSplit: 'Programs',
  programOn: '{program} · {cluster}',
  vaultProgram: 'Vault program',
  bountyProgram: 'Bounty program',
  standardsTitle: 'Standards',
  stdRfc: 'RFC 8554 · Leighton-Micali signatures',
  stdSp: 'NIST SP 800-208 · Stateful hash-based signatures',
  stdIr: 'NIST IR 8547 · Transition to post-quantum cryptography (draft)',
  sourceCode: 'Source code',
  xProfile: 'Qanary on X',
  telegram: 'Qanary on Telegram',
  footerBar: 'Unaudited research code · devnet only · never send real funds',
  footerBarMainnet: 'Unaudited research code · mainnet · use only amounts you can afford to lose',
  footerBarSplit: 'Unaudited research code · {mainnet} on mainnet · {devnet} on devnet only · use only amounts you can afford to lose',
  builtFor: 'Built for the Colosseum hackathon',

  // developers
  devEyebrow: 'Developers',
  devTitle: 'Build on the Atlas',
  devSub:
    'The Atlas is one public JSON file: who can upgrade {programs} programs of {protocols} Solana protocols, read on chain on {date}. Put a badge on your site, show the facts in a wallet or an explorer, and check them against the chain. No API key and no sign-up.',
  devGuide: 'Developer guide',
  devFileLink: 'atlas.json',
  devJumpLabel: 'On this page',
  devBadgeTitle: 'Qanary Badge',
  devBadgeSub:
    "One fact and its date, for a README or a web page: who can upgrade the protocol's programs, as the Atlas read them, linked to the protocol's page here. It states a fact: it never calls a protocol verified, safe or certified, and it rates nothing.",
  devProtocol: 'Protocol',
  devDesign: 'Design',
  devDesignShield: 'Shield',
  devDesignShieldUse: 'README',
  devDesignCard: 'Card',
  devDesignCardUse: 'Web page',
  devTheme: 'Theme',
  devThemeAuto: 'Auto',
  devThemeLight: 'Light',
  devThemeDark: 'Dark',
  devOnLight: 'On a light page',
  devOnDark: 'On a dark page',
  devPreviewLink: 'Opens the page of {protocol} on Qanary',
  devSays: 'What it says',
  devCountsOwn: "It counts {protocol}'s {programs}. Not counted: {others}, which {protocol} relies on.",
  devCountsUses: '{protocol} runs no program of its own: the badge counts the {programs} it relies on, and names {them}.',
  devInferredNote:
    'Marked as inferred: a controller that signed for the upgrade authority in past transactions, which nothing read confirms.',
  devRead: 'Read on {date}, {days}. The badge writes "as of" before the date, so it stays true until the next read.',
  devNarrow: 'On a web page up to {width} px wide, the HTML shows the compact shield:',
  devToday: 'today',
  devDaysAgo: '{n} days ago',
  devDayAgo: '1 day ago',
  devMarkdown: 'Markdown',
  devHtml: 'HTML',
  devCopy: 'Copy',
  devCopied: 'Copied',
  devCopyFailed: 'Copy failed: select the code instead',
  devCopyLabel: 'Copy the {what} code',
  devHintAuto:
    "Auto: in a GitHub README the HTML follows GitHub's own light or dark theme, and on a web page the reader's system theme. The Markdown follows the reader's system theme.",
  devHintFixed: 'This code always shows the {theme} badge.',
  devHintNarrow:
    'On a web page up to {width} px wide, the HTML shows the compact shield. A README on github.com switches too; the GitHub mobile app is not tried yet. Without the switch the one-line shield is scaled down. Markdown cannot switch.',
  devRuleDatedTitle: 'Dated',
  devRuleDated:
    'Every badge says "as of" and the date of the read it comes from. Each new read of the Atlas writes the files again, so the same address shows the newest read.',
  devRuleLinksTitle: 'Stable links',
  devRuleLinks:
    'The address of a badge never changes. A protocol that leaves the Atlas keeps a neutral badge there, and its page says it is no longer listed.',
  devRuleFactsTitle: 'Facts only',
  devRuleFacts:
    "No score, no verdict and no colour that means good or bad: the yellow is Qanary's mark. An inferred controller is called inferred, and the alternative text holds no number or date, so it never goes out of date.",
  devIntTitle: 'In a wallet or an explorer',
  devIntSub:
    "The same entry, shown where people meet a program: before they sign, and on the program's page. The frames are generic, not any company's product, and their words come from describe.ts in the developer guide.",
  devIntExamples: 'Examples',
  devIntAny: 'Any program in the Atlas',
  devIntWallet: 'In a wallet, before signing',
  devIntExplorer: "In an explorer, on the program's page",
  devWalletName: 'Wallet',
  devWalletConfirm: 'Confirm transaction',
  devWalletFrom: 'Requested by {app}',
  devWalletFromApp: 'Requested by an app',
  devWalletProgram: 'Program',
  devWalletBlock: 'Who can change this program',
  devWalletMore: 'See the details on Qanary',
  devWalletCancel: 'Cancel',
  devWalletOk: 'Confirm',
  devExplorerPrograms: 'Programs',
  devExplorerTabTx: 'Transactions',
  devExplorerTabAccounts: 'Accounts',
  devExplorerTabControl: 'Upgrade control',
  devExplorerData: 'Data: Qanary',
  devExplorerOpen: 'Open in Qanary',
  devExplorerWatch: 'Watch in Telegram',
  devExplorerFollow: 'Follow all of {protocol}',
  devExplorerScope: 'Watch: a Telegram message when the program is redeployed or its upgrade authority changes.',
  devExplorerScopeFollow:
    "Follow: every program in {protocol}'s Atlas entry that a key can upgrade, any listed stake pools, and the multisigs behind them.",
  devExplorerBeta: 'Qanary Watch is in closed beta.',
  devExplorerNone: 'No one can upgrade this program, so there is nothing to watch.',
  devDocsTitle: 'Documentation',
  devDocsSub:
    'The essentials, in short. The developer guide on GitHub has every field, a wallet and an explorer example, and a walk-through with SanctumSpl from the file to the chain.',
  devQuickTitle: 'Quick start',
  devQuickSub: 'TypeScript with no dependencies: it loads the file and prints who can upgrade one program. Run it with Node 22.18 or newer.',
  devFileTitle: 'The file',
  devFileUrl: 'Address',
  devFileFormat: 'Format',
  devFileFormatValue: 'JSON, {kb} kB. GitHub serves it as text/plain.',
  devFileCache: 'Caching',
  devFileCacheValue: 'An ETag and max-age=300: send If-None-Match, and an unchanged file comes back as a 304 with no body.',
  devFileCors: 'Browsers',
  devFileCorsValue: 'Access-Control-Allow-Origin: *, so a page on any site can read it.',
  devFileRead: 'This read',
  devFileReadValue: '{date}, slot {slot}',
  devFieldsTitle: 'The fields that matter',
  devFieldProtocols: '{field}: each protocol, its slug, and its programs, each one {own} (its team runs it) or {uses} (it relies on it).',
  devFieldPrograms: '{field}: the program, its upgrade authority, and {control}: the kind of controller, how many of how many must approve, and the time lock.',
  devFieldKind: '{field}: squads_v4, squads_v3, coral, governance, program, key or none.',
  devFieldLock: '{field}: 0 is no time lock. Null is not determined, or a kind that cannot hold one: never read null as none.',
  devFieldEvidence: '{field}: derived, read from accounts, or inferred, seen signing in past transactions and not confirmed.',
  devFieldRead: '{field} and {slot}: when the read was made. Show the date with every fact.',
  devShowTitle: 'Showing it',
  devShow1: 'State what was read: who can upgrade, how many must approve, and how long an approved change waits.',
  devShow2: 'Show the date of the read beside every fact, and link to the page it comes from.',
  devShow3: 'Unknown is not none: say "not determined".',
  devShow4: 'Call an inferred controller inferred.',
  devShow5: 'A program the Atlas does not have gets no line and no warning: the Atlas covers {protocols} protocols, not all of Solana.',
  devShow6: 'No score, no traffic-light colour and no verdict.',
  devVerifyTitle: 'Checking it against the chain',
  devVerify:
    "The guide's verify.ts compares an entry with the chain in up to three getAccountInfo calls: the program, its ProgramData account (upgrade authority, last deploy) and, for a Squads v4 or v3 multisig, the multisig (threshold, members, signer fingerprint, and the time lock of a v4). It does not check that the upgrade authority derives from the multisig, does not decode Coral or SPL Governance accounts, and cannot confirm a controlling program: it lists what it left out. A difference means that the chain changed or that the account needs a closer look, not that anything is wrong. Keep a private RPC endpoint's address out of logs: it often holds the API key.",
  devLimitsTitle: 'Limits',
  devLimits:
    '{protocols} protocols and {programs} programs, not all of Solana. Each read is a snapshot, and its date says when it was made. A fact here says who can change the code, not whether anyone will: it is not an audit.',
  devLicenseTitle: 'License',
  devLicense:
    'Apache-2.0, the file and the examples included. Qanary asks, without making it a condition, that an interface which shows these facts names the source and its date and links to the page they come from: "Source: Qanary Atlas, read {date}".',
  devRetiredEyebrow: 'Atlas',
  devRetiredTitle: '{protocol} is no longer in the Atlas',
  devRetiredSub:
    'The Atlas read on {date} does not list {protocol}. A badge that links here now says it is not in the current Atlas. The Atlas page lists the protocols it covers.',
  devRetiredLink: 'Open the Atlas',
};

export type Key = keyof typeof copy;
/** Every copy key, in source order. */
export const KEYS = Object.keys(copy) as Key[];

export function t(key: Key, vars?: Record<string, string | number>): string {
  let s = copy[key];
  if (vars) for (const [k, v] of Object.entries(vars)) s = s.replaceAll(`{${k}}`, String(v));
  return s;
}

const CLUSTER_WORDS: Record<Cluster, { cluster: string; sol: string; wallet: string; tag: string }> = {
  devnet: { cluster: 'devnet', sol: 'devnet SOL', wallet: 'devnet wallet', tag: 'Devnet' },
  mainnet: { cluster: 'mainnet', sol: 'SOL', wallet: 'wallet', tag: 'Mainnet' },
};

/** t() for a sentence about a program on `cluster`: fills its {cluster}, {sol}, {wallet} and {tag} slots. */
export function tOn(cluster: Cluster, key: Key, vars?: Record<string, string | number>): string {
  return t(key, { ...CLUSTER_WORDS[cluster], ...vars });
}

/** The short cluster label on wallet and status tags. */
export const clusterTag = (cluster: Cluster) => CLUSTER_WORDS[cluster].tag;

/** Sentences about both programs at once, for the bounty (`canary`) and vault clusters. */
export function deployment(canary: Cluster, vault: Cluster) {
  const both = canary === vault ? canary : null;
  // Split across clusters: the program on each.
  const split = { mainnet: t(canary === 'mainnet' ? 'navBounty' : 'navVault'), devnet: t(canary === 'devnet' ? 'navBounty' : 'navVault') };
  // The cluster of each. The vault program reads the canary on its own cluster, so split it never reads the Bounty's.
  const where = { bounty: CLUSTER_WORDS[canary].cluster, vault: CLUSTER_WORDS[vault].cluster };
  return {
    heroLive: t(both === 'devnet' ? 'heroLive' : both === 'mainnet' ? 'heroLiveAll' : canary === 'mainnet' ? 'heroLiveBounty' : 'heroLiveVault'),
    walletsTitle: both ? tOn(both, 'walletsTitle') : t('walletsTitleSplit'),
    walletsHint: both ? tOn(both, 'walletsHint') : t('walletsHintSplit', where),
    howBountyBody: t(both ? 'howBountyBody' : 'howBountyBodySplit', where),
    canarySectionSub: t(both ? 'canarySectionSub' : 'canarySectionSubSplit', where),
    // Names only the vault's own cluster, so a mainnet vault's banner never says devnet.
    vaultCanary: both ? '' : t('vaultCanarySplit', where),
    limit4: both === 'devnet' ? t('limit4') : both === 'mainnet' ? t('limit4Mainnet') : t('limit4Split', split),
    programsTitle: both ? tOn(both, 'programsTitle') : t('programsTitleSplit'),
    footerBar: both === 'devnet' ? t('footerBar') : both === 'mainnet' ? t('footerBarMainnet') : t('footerBarSplit', split),
  };
}

/** deployment() for the clusters this build runs on. */
export const DEPLOYMENT = deployment(CANARY_CLUSTER, VAULT_CLUSTER);
