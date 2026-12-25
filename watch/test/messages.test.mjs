import assert from 'node:assert/strict';
import { readFileSync, writeFileSync } from 'node:fs';
import { describe, it } from 'node:test';
import { textProblems } from '../scripts/check-text.mjs';
import { FOLLOW_LIST } from '../src/followList.mjs';
import * as m from '../src/messages.mjs';
import { PROTOCOL_USE } from '../src/protocolUse.mjs';
import { blockNetwork } from './helpers/fake-fetch.mjs';
import { A, EVENTS, renderAll } from './helpers/samples.mjs';
import { addr } from './helpers/world.mjs';

blockNetwork();

const SNAPSHOT = new URL('./fixtures/messages.snapshot.txt', import.meta.url);
const lf = (s) => s.replace(/\r\n/g, '\n');
const rendered = renderAll();
const snapshotText = () => Object.entries(rendered).map(([name, text]) => `=== ${name}\n${text}\n`).join('\n');

const EVIDENCE = /\((?:verified on-chain|inferred from history|not identified|not read)(?:[ :,;][^()]*(?:\([^()]*\)[^()]*)*)?\)\.?$/;

/** Every text that names `protocol`. */
function namedTexts(protocol) {
  const t = m.FOLLOW_TEXT;
  return [
    t.guide({ date: '17 December 2026', protocols: [{ ...protocol, addresses: 1, followed: false }] }, { total: 0, limit: 100 }),
    t.following(protocol, { read: { subjects: [A.program], rows: [], edges: [{}], left: [], slot: 1 }, stored: { multisigs: 0, programs: 0, roles: 0, dropped: 0, total: 1 }, shared: 0, limit: 100 }),
    t.noRoom(protocol, { missing: 1, total: 100, limit: 100 }),
    t.readFailed(protocol),
    t.nothing(protocol),
    t.stopped(protocol, { removed: 1, stayed: 0, total: 0 }, 100),
    t.notFollowing(protocol),
    t.watchedToo(A.program, [protocol]),
    t.stillFollowed(A.program, [protocol], false),
    t.stillFollowed(A.program, [protocol], true),
    m.listReply({ watches: [], followed: [], protocols: [{ ...protocol, addresses: 1, differ: 0 }], total: 1, limit: 100 }),
    m.listReply({ watches: [], followed: [], protocol }),
  ];
}

describe('templates', () => {
  it('match the snapshot (WATCH_UPDATE_SNAPSHOTS=1 rewrites it)', () => {
    if (process.env.WATCH_UPDATE_SNAPSHOTS === '1') writeFileSync(SNAPSHOT, snapshotText());
    assert.equal(snapshotText(), lf(readFileSync(SNAPSHOT, 'utf8')));
  });

  it('hold no rating words, claims or emoji', () => {
    for (const [name, text] of Object.entries(rendered)) {
      // The runbook draft is the founder's own text; check-text's allowlist covers its two fixed phrases.
      assert.deepEqual(textProblems(name, text.replace(/<[^>]+>/g, ' ')), [], name);
    }
  });

  it('fit one Telegram message and close every tag on the line that opens it', () => {
    for (const [name, text] of Object.entries(rendered)) {
      assert.ok(text.length <= m.MAX_MESSAGE, name);
      const lines = name.startsWith('canary.draft') ? [text] : text.split('\n');
      for (const line of lines) {
        for (const tag of ['b', 'code', 'pre']) {
          const opened = line.split(`<${tag}>`).length - 1;
          const closed = line.split(`</${tag}>`).length - 1;
          assert.equal(opened, closed, `${name}: <${tag}> in ${line}`);
        }
        assert.doesNotMatch(line.replace(/<\/?(?:b|code|pre)>/g, ''), /<|>/, `${name}: a raw < or > in ${line}`);
      }
    }
  });

  it('end every alert with the read slot and the Scan link of its subject', () => {
    for (const [name, [event]] of Object.entries(EVENTS)) {
      if (event.type.startsWith('canary_')) continue;
      const lines = rendered[`event.${name}`].split('\n');
      assert.equal(lines.at(-2), `Read at slot ${event.slot} (finalized).`, name);
      assert.equal(lines.at(-1), `Scan: https://qanary.xyz/#a=${event.subject}`, name);
    }
  });

  it('end every fact line of an alert with its evidence level', () => {
    const notFacts = /^(<b>|Program: |Mint: |Multisig: |Stake pool: |Account: |You follow |(?:This|That) address is on |What signs for .*: (?:it|each one) can be |Read at slot |Scan: |Watch now reads |Watch does not follow |A finalized |A retracted |An alert does not check |Controller of .*: not identified\. If you know)/;
    let recreated = 0;
    for (const [name, [event]] of Object.entries(EVENTS)) {
      if (event.type.startsWith('canary_')) continue;
      for (const line of rendered[`event.${name}`].split('\n')) {
        if (notFacts.test(line)) continue;
        assert.match(line, EVIDENCE, `${name}: ${line}`);
      }
      if (event.type.endsWith('_recreated')) recreated++;
    }
    assert.equal(recreated, 6, 'the re-created mint and program samples are checked too');
  });

  it('count the protocols of the dated census list in a program alert about a listed program, and nowhere else', () => {
    const listed = 'SPoo1Ku8WFXoNDMHPsrGSTSG1Y47rzgn41SLUNakuHy';
    const line = "12 of the 50 protocols in Qanary's census list of 17 December 2026 use this program (a fixed list, not on-chain data).";
    assert.equal(m.protocolUseLine(listed), line);
    let programs = 0;
    for (const [name, [event, recipient]] of Object.entries(EVENTS)) {
      if (event.type.startsWith('canary_')) continue;
      assert.doesNotMatch(rendered[`event.${name}`], /census/, `${name}: a program the list does not name gets no line, not a zero`);
      const lines = m.renderEvent({ ...event, subject: listed }, recipient).split('\n');
      if (!lines[1].startsWith('Program: ')) {
        assert.equal(lines.some((l) => /census/.test(l)), false, name);
        continue;
      }
      programs++;
      assert.deepEqual(lines.filter((l) => /census/.test(l)), [line], name);
      assert.equal(lines.indexOf(line), lines.length - 3 - Boolean(recipient?.via) - Boolean(recipient?.lists), `${name}: after the facts read on-chain`);
    }
    assert.ok(programs >= 10, 'every kind of program alert is checked');
    for (const none of ['toString', '', A.program]) assert.equal(m.protocolUseLine(none), null, none);
    for (const [id, n] of Object.entries(PROTOCOL_USE.programs)) assert.match(m.protocolUseLine(id), new RegExp(`^${n} of the 50 protocols in .* ${n === 1 ? 'uses' : 'use'} this program \\(`));
  });

  it('say "not read" only to the admin and in /list or /canary, never in an alert', () => {
    for (const [name, text] of Object.entries(rendered)) {
      if (!name.startsWith('event.') || name === 'event.canaryMissing') continue;
      assert.doesNotMatch(text, /not read/, name);
    }
  });

  it('send canary messages to the bounty page and the devnet explorer, never to Scan, and say devnet and unaudited', () => {
    for (const [name, text] of Object.entries(rendered)) {
      if (!name.startsWith('event.canary') && !name.startsWith('canary.')) continue;
      assert.doesNotMatch(text, /qanary\.xyz\/#a=/, name);
      assert.match(text, /devnet/, name);
      if (!name.startsWith('canary.draft')) assert.match(text, /Unaudited research on devnet\. https:\/\/qanary\.xyz\/bounty/, name);
      if (name.startsWith('event.')) assert.match(text, /^Explorer: https:\/\/explorer\.solana\.com\/(address|tx)\/[1-9A-HJ-NP-Za-km-z]+\?cluster=devnet$/m, name);
    }
  });

  it('add the admin extras of a drained canary to the admin copy only', () => {
    assert.match(rendered['event.canaryDrainedAdmin'], /Send check_honeypot from \/bounty now/);
    assert.doesNotMatch(rendered['event.canaryDrainedSubscriber'], /Send check_honeypot/);
  });

  it('say through which program a chat follows a multisig', () => {
    assert.match(rendered['event.squadsViaProgram'], new RegExp(`^You follow this multisig through program <code>${A.program}</code>\\.$`, 'm'));
    assert.match(rendered['event.squadsViaStakePool'], new RegExp(`^You follow this multisig through stake pool <code>${A.pool}</code>\\.$`, 'm'));
  });

  it('say on how many followed lists an address is, for the address itself and for what a multisig is followed through', () => {
    const line = (name) => rendered[`event.${name}`].split('\n').filter((l) => /address is on /.test(l));
    assert.deepEqual(line('redeployedListed'), ['This address is on a list you follow.']);
    assert.deepEqual(line('stakePoolListed'), ['This address is on 2 lists you follow.']);
    assert.deepEqual(line('squadsViaListedProgram'), ['That address is on a list you follow.']);
    assert.deepEqual(line('squadsViaListedStakePool'), ['That address is on 3 lists you follow.']);
    const all = rendered['event.squadsViaListedProgram'].split('\n');
    assert.match(all[all.indexOf(line('squadsViaListedProgram')[0]) - 1], /^You follow this multisig through program /, 'right after the line it speaks of');
    for (const [name, [, recipient]] of Object.entries(EVENTS)) if (!recipient?.lists) assert.deepEqual(line(name), [], name);
  });

  it('name no followed protocol in an alert or a notice: names appear in the answers to commands', () => {
    const names = Object.entries(FOLLOW_LIST.protocols).flatMap(([slug, p]) => [slug, p.name]);
    for (const [name, text] of Object.entries(rendered)) {
      if (!/^(?:event|admin|canary)\./.test(name)) continue;
      for (const n of names) assert.doesNotMatch(text, new RegExp(`(?<![\\w.-])${n.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}(?![\\w-])`, 'i'), `${name}: ${n}`);
    }
  });

  it('the list of every protocol, all of them followed, fits one message', () => {
    const protocols = Object.entries(FOLLOW_LIST.protocols).map(([slug, p]) => ({ slug, name: p.name, addresses: p.programs.length + p.pools.length, followed: true }));
    const { slug, name, multisigs } = FOLLOW_LIST.tracker;
    const text = m.FOLLOW_TEXT.guide({ date: FOLLOW_LIST.date, protocols, tracker: { slug, name, addresses: multisigs.length, followed: true } }, { total: 100, limit: 100 });
    assert.ok(text.length <= m.MAX_MESSAGE, `${text.length} characters`);
    for (const p of protocols) assert.ok(text.includes(`<code>/follow ${p.slug}</code>`), p.slug);
  });

  it('write "stake deposit authority" in full wherever a deposit authority is named, and say what is not followed in a pool', () => {
    for (const [name, text] of Object.entries(rendered)) {
      assert.deepEqual(text.match(/(?<!stake )(?<!SOL )deposit authority/gi), null, name);
      assert.doesNotMatch(text, /no (?:manager|staker|stake deposit authority)/i, name);
    }
    for (const name of ['baseline.stakePoolDefault', 'baseline.stakePoolVault', 'help']) assert.match(rendered[name], /Watch does not follow the SOL deposit authority, the SOL withdraw authority, the manager fee account, the fees, the balances or the validators of a pool\./, name);
  });

  it('escape every dynamic value', () => {
    const hostile = '<i>x</i>&"';
    const texts = [
      m.renderEvent({ type: 'program_status_changed', subject: A.program, slot: 1, status: ['deployed', hostile] }),
      m.refusalReply(hostile, A.program),
      m.refusalReply({ code: 'immutable_program', loader: hostile }, A.program),
      m.canaryDailyLine({ date: hostile, cluster: 'devnet', balance: 1, baseline: 1, deploySlot: 1 }),
      m.canaryAlert({ type: 'canary_unconfirmed', cluster: 'devnet', slot: 1, primary: hostile, confirm: 'alive' }),
      m.listReply({ watches: [{ subject: A.program, kind: 'program_v4', fp: 'x', slot: 1 }], followed: [], total: 1, limit: 100 }, () => ({ status: hostile, deploySlot: 1, authority: null })),
      ...namedTexts({ slug: 'proto-a', name: hostile }),
    ];
    for (const text of texts) {
      assert.doesNotMatch(text, /<i>|"/, text);
      assert.match(text, /&lt;i&gt;x&lt;\/i&gt;&amp;&quot;/, text);
    }
  });

  it('exist for every event type Watch makes, and hasTemplate names those and no others', () => {
    const sampled = new Set(Object.values(EVENTS).map(([event]) => event.type));
    for (const type of [...Object.keys(m.TITLES), ...sampled]) assert.equal(m.hasTemplate(type), true, type);
    assert.deepEqual(Object.keys(m.TITLES).filter((type) => !sampled.has(type)), [], 'every title is rendered in a sample');
    for (const type of ['program_painted', 'canary_painted', 'toString', '', undefined]) assert.equal(m.hasTemplate(type), false, String(type));
  });

  it('refuse an event type without a template', () => {
    for (const type of ['program_painted', 'canary_painted']) assert.throws(() => m.renderEvent({ type, subject: A.program, slot: 1 }), /no template/);
    assert.throws(() => m.baselineReply({ address: A.program, kind: 'stake' }, {}), /no baseline template/);
  });

  it('format lamports as SOL without float errors', () => {
    assert.equal(m.formatSol(0), '0');
    assert.equal(m.formatSol(5000), '0.000005');
    assert.equal(m.formatSol('1500000000'), '1.5');
    assert.equal(m.formatSol(18446744073709551615n), '18446744073.709551615');
    assert.equal(m.formatSol(-1), '-0.000000001');
  });
});

describe('the canary draft', () => {
  /** The post template of docs/canary-runbook.md section 4 and its "what was observed" texts. */
  function runbook() {
    const doc = lf(readFileSync(new URL('../../docs/canary-runbook.md', import.meta.url), 'utf8'));
    const section = doc.slice(doc.indexOf('## 4. Communicate'), doc.indexOf('## 5.'));
    const template = section.match(/```text\n([\s\S]*?)\n```/)[1];
    const quoted = (label) => [...section.matchAll(new RegExp(`^- \`${label}\`: (.*)$`, 'gm'))][0][1].match(/"([^"]+)"/g).map((q) => q.slice(1, -1));
    return { template, tripped: quoted('tripped'), signed: quoted('signed') };
  }

  const fill = (template, { observed, link, slot, signed }) =>
    template
      .replace('<cluster>', 'devnet')
      .replace('<what was observed>', observed)
      .replace('<explorer link>', link)
      .replace('<slot>', String(slot))
      .replace(/<signed only: ([^>]*)>/, signed ? ' $1' : '');

  it('is the runbook text, filled in, for each status', () => {
    const r = runbook();
    const link = 'https://explorer.solana.com/tx/abc?cluster=devnet';
    assert.equal(m.canaryDraftText({ status: 'tripped', claimer: A.claimer, transactionLink: link, slot: 7 }), fill(r.template, { observed: r.tripped[0], link, slot: 7, signed: false }));
    assert.equal(m.canaryDraftText({ status: 'tripped', claimer: null, transactionLink: link, slot: 7 }), fill(r.template, { observed: r.tripped[1], link, slot: 7, signed: false }));
    assert.equal(m.canaryDraftText({ status: 'signed', transactionLink: link, slot: 8 }), fill(r.template, { observed: r.signed[0], link, slot: 8, signed: true }));
    assert.equal(m.canaryDraftText({ status: 'tripped', slot: 9 }), fill(r.template, { observed: r.tripped[1], link: '<explorer link>', slot: 9, signed: false }));
  });

  it('goes to the admin as a draft that Watch never posts, escaped inside <pre>', () => {
    const draft = rendered['canary.draftSigned'];
    assert.match(draft, /^<b>Draft for the channel and X: canary signed \(devnet\)<\/b>\nWatch has not posted this and will not\./);
    assert.match(draft, /<pre>Qanary canary \(devnet\): the canary key signed a transaction\./);
    assert.match(draft, /Record: &lt;issue link&gt;<\/pre>$/);
    assert.match(draft, new RegExp(`Transaction: https://explorer\\.solana\\.com/tx/${A.signature}\\?cluster=devnet, slot 420000400\\.`));
  });
});

describe('/list in parts', () => {
  it('keeps the heading of the followed multisigs with the first of them', () => {
    const pool = (i) => ({ subject: addr(`part-pool-${i}`), kind: 'stake_pool', fp: 'x', slot: 400000000 });
    const multisig = (i) => ({ subject: addr(`part-multisig-${i}`), kind: 'squads_v4', fp: 'x', slot: 400000000, via: addr('part-pool-0') });
    const facts = (row) => (row.kind === 'stake_pool' ? { manager: A.key1, staker: A.key2, stakeDepositAuthority: A.config } : { threshold: 2, members: 5, timeLockSeconds: 0, configAuthority: null });
    let split = 0;
    for (let watches = 1; watches <= 20; watches++) {
      for (const followed of [8, 16, 24, 40]) {
        const list = { watches: Array.from({ length: watches }, (_, i) => pool(i)), followed: Array.from({ length: followed }, (_, i) => multisig(i)), total: watches, limit: 100 };
        const parts = [m.listReply(list, facts)];
        while (/Send \/list \d+ for the next part/.test(parts.at(-1))) parts.push(m.listReply(list, facts, undefined, parts.length + 1));
        if (parts.length > 1) split++;
        for (const text of parts) assert.doesNotMatch(text, /stake pool<\/b>\n\n/, `${watches} pools, ${followed} multisigs`);
        assert.equal(parts.join('\n').split('<b>Followed through a watched program, mint or stake pool</b>\nSquads v4 multisig').length, 2);
      }
    }
    assert.ok(split > 40, `${split} lists in parts`);
  });
});

describe('digest', () => {
  it('packs blocks into as few messages as fit, never splitting one that fits', () => {
    const block = (i) => `<b>Block ${i}</b>\n${'x'.repeat(480)}\nRead at slot ${i} (finalized).`;
    const blocks = Array.from({ length: 30 }, (_, i) => block(i));
    const out = m.digest(blocks);
    assert.ok(out.length > 1);
    for (const text of out) assert.ok(text.length <= m.MAX_MESSAGE);
    for (const b of blocks) assert.equal(out.filter((t) => t.includes(b)).length, 1, 'each block whole, in one message');
    assert.deepEqual(out.join('\n\n'), blocks.join('\n\n'));
  });

  it('splits a block longer than a message at line breaks, and cuts a line longer than a message', () => {
    const lines = Array.from({ length: 200 }, (_, i) => `line ${i} <code>${'a'.repeat(40)}</code>`);
    const out = m.digest([lines.join('\n')]);
    for (const text of out) {
      assert.ok(text.length <= m.MAX_MESSAGE);
      assert.equal(text.split('<code>').length, text.split('</code>').length);
    }
    assert.deepEqual(out.join('\n').split('\n'), lines);

    const huge = `<b>${'&amp;'.repeat(1000)}</b>`;
    const cut = m.digest([huge]);
    assert.ok(cut.length >= 2);
    for (const text of cut) {
      assert.ok(text.length <= m.MAX_MESSAGE);
      assert.doesNotMatch(text, /<b>|<\/b>/);
      assert.match(text, /^(?:&amp;)+$/, 'no entity is cut in half');
    }
  });

  it('never ends a message with the title of a block that it splits', () => {
    const title = '<b>Title</b>';
    const block = [title, ...Array.from({ length: 12 }, (_, i) => `line ${i} ${'x'.repeat(30)}`)].join('\n');
    for (let room = 1; room < 80; room++) {
      const first = 'y'.repeat(200 - room);
      const out = m.digest([first, block], 200);
      assert.ok(out.every((text) => text.length <= 200 && !text.endsWith(title)), `${room} characters left for the block`);
      assert.deepEqual(out.join('\n').split('\n').filter(Boolean), [first, ...block.split('\n')]);
    }
    assert.deepEqual(m.digest([`${title}\n${'z'.repeat(200)}`], 200), [title, 'z'.repeat(200)], 'unless the line after it needs a message of its own');
  });

  it('returns nothing for nothing', () => {
    assert.deepEqual(m.digest([]), []);
  });
});
