// Fails when anything the Worker can load would not run on Cloudflare Workers without nodejs_compat, or would pull
// in a package. It starts from src/index.mjs and every other module in src/, follows relative imports (into the
// authority engine and app/scripts/watchdog-logic.mjs), and checks each file it reaches:
// - every specifier is relative, ends in .mjs and resolves to a file inside the repository (no bare packages, no
//   node:*, no URLs), and no import() is dynamic;
// - the code (comments and strings aside) uses no Buffer, process, require, __dirname, __filename, eval or
//   new Function.
// Usage: node scripts/check-imports.mjs [entry.mjs ...]   (exit 1 with one line per problem)

import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs';
import { dirname, join, relative, resolve, sep } from 'node:path';
import { fileURLToPath } from 'node:url';
import { scanSource } from './js-source.mjs';

const WATCH = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const REPO = resolve(WATCH, '..');

export const FORBIDDEN = [
  [/\bBuffer\b/, 'Buffer (Node only; use Uint8Array)'],
  [/\bprocess\b/, 'process (Node only; read env bindings instead)'],
  [/\brequire\s*\(/, 'require() (CommonJS)'],
  [/\b__dirname\b|\b__filename\b/, '__dirname or __filename (CommonJS)'],
  [/\beval\s*\(/, 'eval (refused by Workers)'],
  [/\bnew\s+Function\s*\(/, 'new Function (refused by Workers)'],
];

/** Problems in one module's text, as strings; `file` names it in each message. */
export function problemsIn(file, source) {
  const problems = [];
  const { code, specifiers } = scanSource(source);
  const lines = code.split('\n');
  lines.forEach((text, k) => {
    for (const [pattern, what] of FORBIDDEN) if (pattern.test(text)) problems.push(`${file}:${k + 1}: ${what}`);
  });
  for (const spec of specifiers) {
    if (spec.dynamic) problems.push(`${file}:${spec.line}: dynamic import() of ${spec.value}`);
    else if (!/^\.\.?\//.test(spec.value)) problems.push(`${file}:${spec.line}: '${spec.value}' is not a relative import (no packages, node:* or URLs)`);
    else if (!spec.value.endsWith('.mjs')) problems.push(`${file}:${spec.line}: '${spec.value}' must name a .mjs file`);
  }
  return { problems, imports: specifiers.filter((s) => !s.dynamic && /^\.\.?\/.*\.mjs$/.test(s.value)).map((s) => s.value) };
}

function srcModules(dir) {
  return readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
    const path = join(dir, entry.name);
    if (entry.isDirectory()) return srcModules(path);
    return entry.name.endsWith('.mjs') ? [path] : [];
  });
}

/** Walks every module reachable from `entries` and returns all problems found. */
export function checkImports(entries) {
  const problems = [];
  const seen = new Set();
  const queue = [...entries];
  while (queue.length) {
    const file = queue.shift();
    if (seen.has(file)) continue;
    seen.add(file);
    const name = relative(REPO, file).split(sep).join('/');
    const found = problemsIn(name, readFileSync(file, 'utf8'));
    problems.push(...found.problems);
    for (const spec of found.imports) {
      const target = resolve(dirname(file), spec);
      const inside = target.startsWith(REPO + sep) && !target.split(sep).includes('node_modules');
      if (!inside) problems.push(`${name}: '${spec}' resolves outside the repository's sources`);
      else if (!existsSync(target) || !statSync(target).isFile()) problems.push(`${name}: '${spec}' does not exist`);
      else queue.push(target);
    }
  }
  return { problems, files: [...seen].map((f) => relative(REPO, f).split(sep).join('/')) };
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const args = process.argv.slice(2).map((a) => resolve(a));
  const src = join(WATCH, 'src');
  const index = join(src, 'index.mjs');
  const entries = args.length ? args : [...(existsSync(index) ? [index] : []), ...(existsSync(src) ? srcModules(src) : [])];
  const { problems, files } = checkImports(entries);
  if (problems.length) {
    for (const p of problems) console.error(p);
    console.error(`check-imports: ${problems.length} problem(s) in ${files.length} module(s)`);
    process.exit(1);
  }
  console.log(`check-imports: ${files.length} module(s) use Web APIs and relative .mjs imports`);
}
