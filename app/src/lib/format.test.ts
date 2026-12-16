import { describe, expect, it } from 'vitest';
import { amount, bigintText, decimalText, durationText, exactUnits, longDate, utcMinute } from './format';

describe('exactUnits', () => {
  it('writes a raw amount in units exactly, with no rounding', () => {
    expect(exactUnits(4n, 9)).toBe('0.000000004');
    expect(exactUnits(2_500_000_000n, 6)).toBe('2500');
    expect(exactUnits(100_004n, 5)).toBe('1.00004');
    expect(exactUnits(18_446_744_073_709_551_615n, 6)).toBe('18446744073709.551615');
    expect(exactUnits(0n, 6)).toBe('0');
    expect(exactUnits(123n, 0)).toBe('123');
  });

  it('keeps what amount() rounds away', () => {
    expect(amount(4e-9)).toBe('0');
    expect(amount(1.00004)).toBe('1');
  });
});

describe('decimalText', () => {
  it('groups the integer part and leaves the fraction as it is', () => {
    expect(decimalText('0.000000004')).toBe('0.000000004');
    expect(decimalText('1000000')).toBe('1,000,000');
    expect(decimalText('1.00004')).toBe('1.00004');
    expect(decimalText('18446744073709.551615')).toBe('18,446,744,073,709.551615');
  });

  it('leaves anything that is not a plain decimal unchanged', () => {
    expect(decimalText('1e-9')).toBe('1e-9');
    expect(decimalText('')).toBe('');
  });
});

describe('longDate', () => {
  it('writes the UTC date in words, from a date or a time', () => {
    expect(longDate('2026-11-07')).toBe('7 November 2026');
    expect(longDate('2026-12-15T22:05:44.864Z')).toBe('15 December 2026');
    expect(longDate('2026-12-31T23:59:59.999Z')).toBe('31 December 2026');
  });
});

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

describe('durationText', () => {
  it('writes a time lock in at most two units, with the exact seconds when they leave a remainder out', () => {
    const PINNED: [number, string][] = [
      [0, '0 s'], [45, '45 s'], [90, '1 min 30 s'], [3600, '1 h'], [3661, '1 h 1 min (3,661 s)'], [43200, '12 h'], [86400, '24 h'],
      [90000, '25 h'], [172800, '2 d'], [183600, '2 d 3 h'], [183660, '2 d 3 h (183,660 s)'], [604800, '7 d'],
    ];
    for (const [seconds, text] of PINNED) expect(durationText(seconds), String(seconds)).toBe(text);
  });

  it('keeps hours below 48 h and never drops seconds silently', () => {
    expect(durationText(172799)).toBe('47 h 59 min (172,799 s)');
    expect(durationText(3601)).toBe('1 h (3,601 s)');
    expect(durationText(4_294_967_295)).toBe('49710 d 6 h (4,294,967,295 s)');
  });
});
