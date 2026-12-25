import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { describe, it } from 'node:test';
import { fileURLToPath } from 'node:url';
import { LOADER_UPGRADEABLE } from '../../app/src/lib/authority/constants.mjs';
import { addressBytes, findProgramAddress } from '../../app/src/lib/authority/keys.mjs';
import { buildExample, EXAMPLE_OUTPUT, parseMessage } from '../scripts/build-example.mjs';
import { APP_OUTPUT, buildFollowList, followCounts, followList, MODULE_OUTPUT, multisigOf, readSource, SOURCES } from '../scripts/build-follow-list.mjs';
import { buildProtocolUse, INPUTS, moduleText, OUTPUT, protocolUse } from '../scripts/build-protocol-use.mjs';
import { problemsIn } from '../scripts/check-imports.mjs';
import { moduleTextProblems, textProblems } from '../scripts/check-text.mjs';
import { scanSource } from '../scripts/js-source.mjs';
import { DEFAULT_LIMITS } from '../src/config.mjs';
import { POOL_PROGRAMS } from '../src/detectors.mjs';
import { FOLLOW_LIST } from '../src/followList.mjs';
import { PROTOCOL_USE } from '../src/protocolUse.mjs';
import { blockNetwork } from './helpers/fake-fetch.mjs';

blockNetwork();

const WATCH = fileURLToPath(new URL('..', import.meta.url));

describe('js-source', () => {
  it('blanks comments and strings but keeps the code around them', () => {
    const source = "const a = 'Buffer'; // process\n/* require('x') */ const b = `x ${process} y`;";
    const { code, strings } = scanSource(source);
    assert.doesNotMatch(code, /Buffer|require/);
    assert.match(code, /\$\{process\}/, 'code inside a template expression stays code');
    assert.equal(code.length, source.length);
    assert.deepEqual(
      strings.map((s) => [s.kind, s.value]),
      [
        ['quote', 'Buffer'],
        ['template', 'x ${...} y'],
      ],
    );
  });

  it('tells regex literals from division, and reads nested templates', () => {
    const source = "const r = /'[\"]/g; const d = a / b / c; const t = `a${`b${'c'}`}d`; const s = \"e\";";
    const { strings } = scanSource(source);
    assert.deepEqual(strings.map((s) => s.value).sort(), ['a${...}d', 'b${...}', 'c', 'e'].sort());
  });

  it('finds static, re-export, side-effect and dynamic specifiers', () => {
    const source = "import a from './a.mjs';\nexport { b } from \"../b.mjs\";\nimport './c.mjs';\nconst d = await import('./d.mjs');\nconst e = 'from';";
    assert.deepEqual(
      scanSource(source).specifiers.map((s) => [s.value, s.dynamic]),
      [
        ['./a.mjs', false],
        ['../b.mjs', false],
        ['./c.mjs', false],
        ['./d.mjs', true],
      ],
    );
  });
});

describe('check-imports', () => {
  it('flags Node-only code, packages, node: imports, URLs, missing extensions and dynamic imports', () => {
    const bad = {
      "import { x } from 'node:crypto';": /not a relative import/,
      "import { y } from '@solana/kit';": /not a relative import/,
      "import z from 'https://cdn.example/z.mjs';": /not a relative import/,
      "import w from './w.js';": /must name a \.mjs file/,
      "const m = await import('./m.mjs');": /dynamic import/,
      'const b = Buffer.from(s);': /Buffer/,
      'if (process.env.X) {}': /process/,
      "const r = require('r');": /require/,
      'console.log(__dirname);': /__dirname/,
      "eval('1');": /eval/,
      "const f = new Function('return 1');": /new Function/,
    };
    for (const [source, pattern] of Object.entries(bad)) {
      const { problems } = problemsIn('x.mjs', source);
      assert.equal(problems.length, 1, source);
      assert.match(problems[0], pattern, source);
    }
  });

  it('passes comments and strings that mention them, and relative .mjs imports', () => {
    const source = "// Buffer and process are not used\nimport { a } from '../a.mjs';\nconst s = 'process the Buffer';\n/** require() */";
    assert.deepEqual(problemsIn('x.mjs', source), { problems: [], imports: ['../a.mjs'] });
  });

  it('passes on the Worker sources and everything they import', () => {
    const out = execFileSync(process.execPath, ['scripts/check-imports.mjs'], { cwd: WATCH, encoding: 'utf8' });
    assert.match(out, /check-imports: \d+ module\(s\)/);
  });
});

describe('build-protocol-use', () => {
  const REPO = new URL('../../', import.meta.url);
  const text = (path) => readFileSync(new URL(path, REPO), 'utf8').replace(/\r\n/g, '\n');
  const inputs = JSON.parse(text(INPUTS));

  it('the committed module is what the script writes from the census list', () => {
    assert.equal(text(OUTPUT), buildProtocolUse(), 'run node watch/scripts/build-protocol-use.mjs');
    assert.deepEqual(PROTOCOL_USE, protocolUse(inputs));
    assert.ok(Object.isFrozen(PROTOCOL_USE) && Object.isFrozen(PROTOCOL_USE.programs));
  });

  it('counts each protocol of the list once per program, as a second count from the list gives', () => {
    const { date, protocols, programs } = PROTOCOL_USE;
    assert.deepEqual([date, protocols, Object.keys(programs).length], ['17 December 2026', 50, 110]);
    for (const [id, n] of Object.entries(programs)) {
      const users = inputs.programs.filter((p) => [p.program_ids, p.uses_programs].some((list) => list?.some((x) => x.id === id)));
      assert.equal(n, users.length, id);
    }
    const named = new Set(inputs.programs.flatMap((p) => [...(p.program_ids ?? []), ...(p.uses_programs ?? [])].map((x) => x.id)));
    assert.deepEqual(new Set(Object.keys(programs)), named, 'every program of the list, and no other');
    assert.equal(programs.SPoo1Ku8WFXoNDMHPsrGSTSG1Y47rzgn41SLUNakuHy, 12);
  });

  it('writes no protocol name into the module', () => {
    const { strings, code } = scanSource(text(OUTPUT));
    assert.deepEqual(strings.map((s) => s.value).filter((s) => !Object.hasOwn(PROTOCOL_USE.programs, s)), ['17 December 2026']);
    for (const { protocol, defillama_slug: slug } of inputs.programs) for (const name of [protocol, slug]) assert.equal(code.includes(name), false, name);
  });

  it('counts a protocol once when its entry names a program twice, sorts the ids, and refuses a list it cannot date or count', () => {
    const [a, b] = ['SPoo1Ku8WFXoNDMHPsrGSTSG1Y47rzgn41SLUNakuHy', 'KvauGMspG5k6rtzrqqn7WNn3oZdyKqLKwK2XWQ8FLjd'];
    const entry = (protocol, own, uses, at = '2027-02-03T01:00:00Z') => ({ protocol, tvl_read_at: at, program_ids: own.map((id) => ({ id })), uses_programs: uses.map((id) => ({ id })) });
    const list = (...programs) => ({ programs });
    assert.deepEqual(protocolUse(list(entry('one', [a, b], [a]), entry('two', [], [a], '2027-02-03T23:00:00Z'))), { date: '3 February 2027', protocols: 2, programs: { [b]: 1, [a]: 2 } });
    assert.match(moduleText({ date: '3 February 2027', protocols: 2, programs: { [b]: 1, [a]: 2 } }), new RegExp(`\\n    '${b}': 1,\\n    '${a}': 2,\\n  }\\),\\n}\\);\\n$`));
    assert.throws(() => protocolUse(list(entry('one', [a], []), entry('two', [a], [], '2027-02-04T00:00:00Z'))), /no single read date/);
    assert.throws(() => protocolUse(list(entry('one', [a], [], undefined), entry('one', [b], []))), /names a protocol twice/);
    assert.throws(() => protocolUse(list(entry('one', ['not an id'], []))), /not a program id/);
    assert.throws(() => protocolUse(list()), /empty/);
  });
});

describe('build-example', () => {
  it('the committed sample messages are what the templates give now', () => {
    const committed = readFileSync(new URL(`../../${EXAMPLE_OUTPUT}`, import.meta.url), 'utf8').replace(/\r\n/g, '\n');
    assert.equal(committed, buildExample(), 'run node watch/scripts/build-example.mjs');
  });

  it('keeps every word of a message, and refuses a tag the page does not show', () => {
    assert.deepEqual(parseMessage('<b>A &amp; B</b>: <code>x</code> &lt;1&gt;\nend'), [[{ text: 'A & B', as: 'b' }, { text: ': ' }, { text: 'x', as: 'code' }, { text: ' <1>' }], [{ text: 'end' }]]);
    assert.throws(() => parseMessage('see <a href="https://qanary.xyz">this</a>'), /a tag the page does not show/);
  });
});

describe('build-follow-list', () => {
  const REPO = new URL('../../', import.meta.url);
  const text = (path) => readFileSync(new URL(path, REPO), 'utf8').replace(/\r\n/g, '\n');
  const sources = () => Object.fromEntries(Object.keys(SOURCES).map((name) => [name, readSource(name)]));
  const { inputs, atlas, pools } = sources();
  const addresses = (p) => [...p.programs, ...p.pools];

  it('the committed module and follow.json are what the script writes from its sources', async () => {
    const built = await buildFollowList();
    for (const path of [MODULE_OUTPUT, APP_OUTPUT]) assert.equal(text(path), built[path], 'run node watch/scripts/build-follow-list.mjs');
    assert.deepEqual(FOLLOW_LIST, await followList(sources()));
    for (const part of [FOLLOW_LIST, FOLLOW_LIST.protocols, FOLLOW_LIST.tracker, FOLLOW_LIST.programData, FOLLOW_LIST.multisigs]) assert.ok(Object.isFrozen(part));
  });

  it('holds the protocols of the Atlas, sorted by name, and the day of the census list', () => {
    const slugs = Object.keys(FOLLOW_LIST.protocols);
    assert.deepEqual([FOLLOW_LIST.date, slugs.length], [PROTOCOL_USE.date, 50]);
    assert.deepEqual(slugs, atlas.protocols.map((p) => p.slug));
    for (const { slug, name } of atlas.protocols) assert.equal(FOLLOW_LIST.protocols[slug].name, name);
  });

  it('lists each program of the Atlas that something can upgrade, once per protocol, and each stake pool of the census list', () => {
    const fixed = atlas.programs.filter((p) => p.control.kind === 'none').map((p) => p.id);
    assert.ok(fixed.length > 0);
    for (const { slug, programs } of atlas.protocols) {
      assert.deepEqual(FOLLOW_LIST.protocols[slug].programs, programs.map((p) => p.id).filter((id) => !fixed.includes(id)).sort(), slug);
    }
    for (const p of inputs.programs) {
      const listed = (p.uses_programs ?? []).filter((u) => POOL_PROGRAMS.has(u.id)).flatMap((u) => u.accounts ?? []);
      const { pools: followed } = Object.values(FOLLOW_LIST.protocols).find(({ name }) => name === p.protocol);
      assert.deepEqual(followed, listed.map((a) => a.address).sort(), p.protocol);
      for (const pool of followed) assert.ok(pools.pools[pool], pool);
    }
    assert.equal(new Set(Object.values(FOLLOW_LIST.protocols).flatMap(addresses)).size, 131);
  });

  it('holds the ProgramData address of every listed program, and the addresses every multisig signs with', async () => {
    assert.deepEqual(Object.keys(FOLLOW_LIST.programData), [...new Set(Object.values(FOLLOW_LIST.protocols).flatMap((p) => p.programs))].sort());
    for (const [id, programData] of Object.entries(FOLLOW_LIST.programData)) assert.equal((await findProgramAddress([addressBytes(id)], LOADER_UPGRADEABLE))[0], programData);
    const count = { squads_v4: 4, squads_v3: 5, coral_multisig: 1 };
    for (const [multisig, { kind, signers }] of Object.entries(FOLLOW_LIST.multisigs)) {
      assert.equal(signers.length, count[kind], multisig);
      for (const s of signers) assert.deepEqual(await multisigOf(multisig, s), { kind, signers });
    }
  });

  it('lists the multisigs of the key tracker under their kinds, with the day keys.json was read', () => {
    const { keys } = sources();
    const { slug, name, date, multisigs } = FOLLOW_LIST.tracker;
    assert.deepEqual([slug, name], ['key-tracker', 'Key tracker']);
    assert.equal(new Date(`${date} UTC`).toISOString().slice(0, 10), keys.read_at.slice(0, 10));
    assert.deepEqual(multisigs, keys.multisigs.map((m) => m.address).sort());
    assert.ok(multisigs.length > 0 && multisigs.length <= DEFAULT_LIMITS.maxWatchesPerChat);
    for (const { address, type } of keys.multisigs) assert.equal(FOLLOW_LIST.multisigs[address].kind, type === 'coral' ? 'coral_multisig' : type);
  });

  it('knows every multisig of the Atlas, and the kind the Atlas gives it', () => {
    const kinds = { squads_v4: 'squads_v4', squads_v3: 'squads_v3', coral: 'coral_multisig' };
    for (const { authority, control } of atlas.programs.filter((p) => kinds[p.control.kind])) {
      const { kind, signers } = FOLLOW_LIST.multisigs[control.group];
      assert.equal(kind, kinds[control.kind]);
      assert.ok(signers.includes(authority));
    }
    for (const { type, address } of atlas.groups) assert.equal(Object.hasOwn(FOLLOW_LIST.multisigs, address), type !== 'governance', address);
  });

  it('gives the site the counts and the limit of the Worker, and no address or name', () => {
    const counts = JSON.parse(text(APP_OUTPUT));
    assert.equal(counts.addresses_per_chat, DEFAULT_LIMITS.maxWatchesPerChat);
    assert.deepEqual(counts.key_tracker, { multisigs: FOLLOW_LIST.tracker.multisigs.length });
    assert.deepEqual(Object.keys(counts.protocols), Object.keys(FOLLOW_LIST.protocols));
    const groups = (slug) => atlas.protocols.find((p) => p.slug === slug).programs.map(({ id }) => atlas.programs.find((p) => p.id === id).control);
    for (const [slug, { programs, pools: n, multisigs }] of Object.entries(counts.protocols)) {
      assert.deepEqual([programs, n], [FOLLOW_LIST.protocols[slug].programs.length, FOLLOW_LIST.protocols[slug].pools.length]);
      const behindPrograms = new Set(groups(slug).filter((c) => c.group && c.kind !== 'governance').map((c) => c.group)).size;
      if (n === 0) assert.equal(multisigs, behindPrograms, slug);
      else assert.ok(multisigs >= behindPrograms, slug);
    }
    assert.deepEqual(followCounts(FOLLOW_LIST, sources(), 7).addresses_per_chat, 7);
  });

  it('refuses sources that do not fit together', async () => {
    const changed = (edit) => {
      const s = structuredClone(sources());
      edit(s);
      return followList(s);
    };
    await assert.rejects(changed((s) => s.atlas.protocols.pop()), /not hold the same protocols/);
    await assert.rejects(changed((s) => (s.atlas.protocols[0].slug = 'another-name')), /not hold the same protocols/);
    const [pool] = Object.keys(pools.pools);
    await assert.rejects(changed((s) => delete s.pools.pools[pool]), new RegExp(`${pool} was not read: run node watch/scripts/read-pools\\.mjs`));
    await assert.rejects(changed((s) => (s.keys.multisigs[0].type = 'another')), /of a type Watch does not follow: another/);
    const [authority, multisig] = Object.entries(pools.controllers)[0];
    await assert.rejects(changed((s) => (s.pools.controllers[authority] = pool)), new RegExp(`${pool} does not sign with ${authority}`));
    const without = await changed((s) => {
      delete s.pools.controllers[authority];
      s.keys.multisigs = s.keys.multisigs.filter((m) => m.address !== multisig);
    });
    assert.equal(Object.hasOwn(without.multisigs, multisig), false);
  });
});

describe('check-text', () => {
  it('flags ratings, claims, machine-generated wording and emoji', () => {
    for (const text of ['a risky change', 'Safe to use', 'unsafe', 'more secure', 'critical bug', 'a weak key', 'strongly held', 'vulnerable', 'exposed keys', 'Warning:', 'alarm', 'a threat', 'urgent', 'broken', 'compromised', 'an attack', 'real-time alerts', 'the first bot', 'the only bot', 'made by AI', 'an LLM', 'artificial intelligence', 'done ✅', 'note ⚠']) {
      assert.ok(textProblems('t', text).length > 0, text);
    }
  });

  it('passes plain facts, words that only contain a banned stem, and the allowlist', () => {
    for (const text of ['an asterisk', 'firstly', 'the onlooker', 'read-only data', 'Said: → slot 5', 'aid', 'claim', 'Treat Ed25519 keys as broken.', 'move funds only with post-quantum signatures']) {
      assert.deepEqual(textProblems('t', text), [], text);
    }
  });

  it('checks string literals, not code or comments', () => {
    const source = "// the first and only safe path\nconst safeCount = 1;\nconst t = 'a risky one';";
    const problems = moduleTextProblems('x.mjs', source);
    assert.equal(problems.length, 1);
    assert.match(problems[0], /x\.mjs:3: "risk"/);
  });

  it('passes on the Worker sources and evidence.mjs', () => {
    const out = execFileSync(process.execPath, ['scripts/check-text.mjs'], { cwd: WATCH, encoding: 'utf8' });
    assert.match(out, /check-text: \d+ file\(s\)/);
  });
});
