// The engine must load unchanged in Node 22, a browser and a Cloudflare Worker (no nodejs_compat), and keep no state
// between runs of an isolate. This reads every engine file (tests aside) and fails on anything that would break that.
import { readdirSync, readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';

const ROOT = new URL('./', import.meta.url);

/** Engine sources, relative to this folder: every .mjs outside the tests, fixtures included. */
function engineFiles(dir = '') {
  return readdirSync(new URL(dir || '.', ROOT), { withFileTypes: true }).flatMap((entry) => {
    const path = `${dir}${entry.name}`;
    if (entry.isDirectory()) return engineFiles(`${path}/`);
    return entry.name.endsWith('.mjs') && !entry.name.endsWith('.test.mjs') ? [path] : [];
  });
}

/** Source text without comments, so that prose may mention what the code must not use. */
const code = (source) => source.replace(/\/\*[\s\S]*?\*\//g, '').replace(/(^|[^:\\])\/\/.*$/gm, '$1');

/** Every module specifier: static imports and re-exports, and dynamic import(). */
const specifiers = (source) => [...source.matchAll(/\bfrom\s+['"]([^'"]+)['"]|\bimport\s*\(\s*['"]([^'"]+)['"]|^\s*import\s+['"]([^'"]+)['"]/gm)].map((m) => m[1] ?? m[2] ?? m[3]);

const RULES = [
  [/\bnode:/, 'a node: import'],
  [/\bBuffer\b/, 'Buffer'],
  [/\bprocess\b/, 'process'],
  [/\brequire\s*\(/, 'require()'],
  [/\b__dirname\b|\b__filename\b/, 'CommonJS paths'],
  [/https?:\/\//, 'a hard-coded URL (endpoints are injected)'],
  [/^(export\s+)?(let|var)\s/m, 'module-level let or var'],
  [/^(export\s+)?(const|let|var)\s+\w+\s*=\s*new\s+(Map|Set|WeakMap|WeakSet|Array)\b/m, 'a module-level collection (state would outlive a run)'],
];

describe('engine neutrality', () => {
  const files = engineFiles();

  it('finds the engine modules', () => {
    for (const name of ['constants.mjs', 'bytes.mjs', 'keys.mjs', 'program.mjs', 'token.mjs', 'squads.mjs', 'coral.mjs', 'governance.mjs', 'stakePool.mjs', 'evidence.mjs', 'rpc.mjs', 'history.mjs', 'classify.mjs', 'index.mjs', 'fixtures/vectors.mjs']) {
      expect(files).toContain(name);
    }
  });

  it.each(files)('%s uses only Web APIs and keeps no module state', (file) => {
    const source = code(readFileSync(new URL(file, ROOT), 'utf8'));
    for (const [pattern, what] of RULES) expect(pattern.test(source), `${file}: ${what}`).toBe(false);
  });

  it.each(files)('%s imports only relative .mjs files', (file) => {
    const source = code(readFileSync(new URL(file, ROOT), 'utf8'));
    for (const spec of specifiers(source)) {
      expect(spec, `${file}: ${spec}`).toMatch(/^\.\.?\//);
      expect(spec, `${file}: ${spec}`).toMatch(/\.mjs$/);
      // Nothing outside this folder, so a Worker bundle never reaches into app/.
      expect(new URL(spec, new URL(file, ROOT)).href.startsWith(ROOT.href), `${file}: ${spec}`).toBe(true);
    }
  });

  it('the checks catch what they are meant to', () => {
    const bad = [
      "import { createHash } from 'node:crypto';",
      'const b = Buffer.from(s, "base64");',
      'if (process.env.X) {}',
      "const x = require('x');",
      "const url = 'https://api.mainnet-beta.solana.com';",
      'let calls = 0;',
      'export let last;',
      'const cache = new Map();',
    ];
    for (const line of bad) expect(RULES.some(([pattern]) => pattern.test(code(line))), line).toBe(true);
    expect(specifiers("import { a } from '@solana/kit';\nexport * from './keys';\nconst m = await import('./x.mjs');")).toEqual(['@solana/kit', './keys', './x.mjs']);
    // Indented code inside a function is not module state; comments are not code.
    for (const line of ['  let o = 0;', '  const cache = new Map();', '// Buffer and process are not used here', '/** node:crypto is replaced */']) {
      expect(RULES.some(([pattern]) => pattern.test(code(line))), line).toBe(false);
    }
  });
});
