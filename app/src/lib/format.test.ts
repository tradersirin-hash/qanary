import { describe, expect, it } from 'vitest';
import { bigintText, utcMinute } from './format';

describe('utcMinute', () => {
  it('writes the date and time to the minute in UTC', () => {
    expect(utcMinute(Date.UTC(2026, 10, 23, 14, 5, 59))).toBe('2026-11-23 14:05 UTC');
  });

  it('is null for a time no date can hold', () => {
    expect(utcMinute(Number(9223372036854775807n) * 1000)).toBeNull();
    expect(utcMinute(NaN)).toBeNull();
  });

  it('is null for a year this form cannot write', () => {
    expect(utcMinute(Date.UTC(20000, 0, 1))).toBeNull();
    expect(utcMinute(Date.UTC(9999, 11, 31, 23, 59))).toBe('9999-12-31 23:59 UTC');
  });
});

describe('bigintText', () => {
  it('groups thousands', () => {
    expect(bigintText(466443963n)).toBe('466,443,963');
    expect(bigintText(0n)).toBe('0');
  });
});
