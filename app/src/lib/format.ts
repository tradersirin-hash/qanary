export function usd(value: number): string {
  return new Intl.NumberFormat('en-US', {
    style: 'currency',
    currency: 'USD',
    maximumFractionDigits: value >= 100 ? 0 : 2,
  }).format(value);
}

export function amount(value: number): string {
  return new Intl.NumberFormat('en-US', { maximumFractionDigits: value >= 1 ? 4 : 8 }).format(value);
}

/** Exact SOL from lamports (9 decimals, trailing zeros trimmed), with no rounding: 1 lamport is "0.000000001". */
export function exactSol(lamportsValue: bigint): string {
  const s = lamportsValue.toString().padStart(10, '0');
  const frac = s.slice(-9).replace(/0+$/, '');
  return frac ? `${s.slice(0, -9)}.${frac}` : s.slice(0, -9);
}

/** A raw integer amount in units of `decimals` (a non-negative integer), trailing zeros trimmed, with no rounding:
 *  4 at 9 decimals is "0.000000004". */
export function exactUnits(raw: bigint, decimals: number): string {
  if (decimals === 0) return raw.toString();
  const s = raw.toString().padStart(decimals + 1, '0');
  const frac = s.slice(-decimals).replace(/0+$/, '');
  return frac ? `${s.slice(0, -decimals)}.${frac}` : s.slice(0, -decimals);
}

/** A decimal string with thousands separators in its integer part. The fraction is kept as it is, never rounded, so a
 *  tiny amount never reads as 0. Anything that is not a plain decimal is returned unchanged. */
export function decimalText(s: string): string {
  const m = /^(\d+)(\.\d+)?$/.exec(s);
  return m ? `${BigInt(m[1]).toLocaleString('en-US')}${m[2] ?? ''}` : s;
}

export function short(addr: string): string {
  return addr.length > 12 ? `${addr.slice(0, 4)}…${addr.slice(-4)}` : addr;
}

/** "2026-11-23 14:05 UTC"; null when `ms` is not a date this form can write: not representable (e.g. a lockup at
 *  i64::MAX seconds) or outside the years 0000 to 9999. */
export function utcMinute(ms: number): string | null {
  const d = new Date(ms);
  if (Number.isNaN(d.getTime())) return null;
  const iso = d.toISOString();
  return /^\d{4}-/.test(iso) ? `${iso.slice(0, 16).replace('T', ' ')} UTC` : null;
}

/** An ISO date or time as a UTC date in words: "7 November 2026". */
export const longDate = (iso: string): string =>
  new Intl.DateTimeFormat('en-GB', { day: 'numeric', month: 'long', year: 'numeric', timeZone: 'UTC' }).format(new Date(iso));

/** A slot or epoch with thousands separators: 466,443,963. */
export const bigintText = (n: bigint): string => n.toLocaleString('en-US');

/** A duration in d, h, min and s, as a time lock is stated: hours are the largest unit below 48 h, at most two units
 *  are given (the largest and the next one, when it is not 0), and the exact seconds follow in parentheses when those
 *  two units leave a remainder out. 3661 is "1 h 1 min (3,661 s)", 86400 "24 h", 183600 "2 d 3 h". */
export function durationText(seconds: number): string {
  const total = Math.max(0, Math.floor(seconds));
  const units: [number, string][] = [[60, 'min'], [1, 's']];
  units.unshift([3600, 'h']);
  if (total >= 48 * 3600) units.unshift([86400, 'd']);
  const lead = units.findIndex(([size]) => total >= size);
  if (lead === -1) return '0 s';
  const parts: string[] = [];
  let rest = total;
  for (const [size, name] of units.slice(lead, lead + 2)) {
    const n = Math.floor(rest / size);
    rest -= n * size;
    if (n > 0) parts.push(`${n} ${name}`);
  }
  const text = parts.join(' ');
  return rest > 0 ? `${text} (${total.toLocaleString('en-US')} s)` : text;
}
