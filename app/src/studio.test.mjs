import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';

const cssSource = readFileSync(new URL('./studio.css', import.meta.url), 'utf8').replace(/\r\n/g, '\n');

describe('the design layer', () => {
  it('names every class of its own with q-, so it reaches no other markup', () => {
    const classes = new Set([...cssSource.replace(/\/\*[\s\S]*?\*\/|url\([^)]*\)/g, '').matchAll(/\.([a-zA-Z][\w-]*)/g)].map((m) => m[1]));
    expect([...classes].filter((c) => !c.startsWith('q-'))).toEqual(['ml-auto']);
  });

  it('holds its animations still for a visitor who prefers less motion', () => {
    const reduced = cssSource.slice(cssSource.indexOf('@media (prefers-reduced-motion: reduce)'));
    const animated = [...cssSource.slice(0, cssSource.indexOf('@media (prefers-reduced-motion: reduce)')).matchAll(/\n {2}([^{}]+) \{[^{}]*\banimation:/g)].flatMap((m) => m[1].replace(/\/\*[\s\S]*?\*\//g, '').split(',').map((s) => s.trim()));
    expect(animated.length).toBeGreaterThan(5);
    for (const selector of animated) expect(reduced, selector).toContain(selector);
  });
});
