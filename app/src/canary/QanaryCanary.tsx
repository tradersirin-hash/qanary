import { useEffect, useRef } from 'react';
import { mountCanary } from './canary.js';
import './canary.css';

export function QanaryCanary() {
  const host = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (host.current) return mountCanary(host.current);
  }, []);

  return <div ref={host} className="qanary-art" />;
}
