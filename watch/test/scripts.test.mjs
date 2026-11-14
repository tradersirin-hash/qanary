import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { describe, it } from 'node:test';
import { fileURLToPath } from 'node:url';
import { problemsIn } from '../scripts/check-imports.mjs';
import { moduleTextProblems, textProblems } from '../scripts/check-text.mjs';
import { scanSource } from '../scripts/js-source.mjs';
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
