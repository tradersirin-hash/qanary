import { useEffect, useRef } from 'react';

const RISE_MS = 550;

/** A whole number that counts up once when it first comes into view. The markup holds the number itself, so a screen
 *  reader, a crawler and a visitor who prefers less motion get it at once. */
export function CountUp({ value }: { value: number }) {
  const el = useRef<HTMLSpanElement>(null);
  useEffect(() => {
    const node = el.current;
    if (!node || !('IntersectionObserver' in window) || matchMedia('(prefers-reduced-motion: reduce)').matches) return;
    let frame = 0;
    const seen = new IntersectionObserver(([entry]) => {
      if (!entry.isIntersecting) return;
      seen.disconnect();
      const start = performance.now();
      const run = (now: number) => {
        const part = Math.min(1, Math.max(0, now - start) / RISE_MS);
        node.textContent = String(Math.round(value * (1 - (1 - part) ** 3)));
        if (part < 1) frame = requestAnimationFrame(run);
      };
      frame = requestAnimationFrame(run);
    });
    seen.observe(node);
    return () => {
      seen.disconnect();
      cancelAnimationFrame(frame);
      node.textContent = String(value);
    };
  }, [value]);
  return <span ref={el}>{value}</span>;
}
