// The site states evidence levels in the same words as the authority engine, which Watch sends in its alerts. This
// file sits outside src/lib/authority so that Watch's test run never loads copy.ts, and it is .mjs so that tsc needs
// no declarations for the engine.
import { describe, expect, it } from 'vitest';
import { EVIDENCE_TEXT } from './lib/authority/evidence.mjs';
import { t } from './copy.ts';

describe('evidence words', () => {
  it('match the authority engine word for word', () => {
    expect(t('evVerified')).toBe(EVIDENCE_TEXT.verified);
    expect(t('evInferred')).toBe(EVIDENCE_TEXT.inferred);
    expect(t('evNotIdentified')).toBe(EVIDENCE_TEXT.not_identified);
    expect(t('evNotRead')).toBe(EVIDENCE_TEXT.not_read);
    expect(Object.keys(EVIDENCE_TEXT).sort()).toEqual(['inferred', 'not_identified', 'not_read', 'verified']);
  });

  it('name an unidentified controller in the engine word', () => {
    expect(t('evController', { level: EVIDENCE_TEXT.not_identified })).toBe('controller not identified');
  });
});
