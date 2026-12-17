import { lazy, Suspense, useEffect, useState } from 'react';

const QanaryCanary = lazy(() => import('./QanaryCanary').then((m) => ({ default: m.QanaryCanary })));

/** The canary beside the scan form. Its code loads and draws once the page is idle, so it never delays the first paint or
 *  the form; .q-art keeps its space until then. It moves faster while a parent has `data-scanning`. */
export function CanaryArt() {
  const [idle, setIdle] = useState(false);
  useEffect(() => {
    if (!('requestIdleCallback' in window)) {
      const timer = setTimeout(() => setIdle(true), 200);
      return () => clearTimeout(timer);
    }
    const id = requestIdleCallback(() => setIdle(true), { timeout: 1500 });
    return () => cancelIdleCallback(id);
  }, []);
  return (
    <div className="q-art">
      {idle && (
        <Suspense fallback={null}>
          <QanaryCanary />
        </Suspense>
      )}
    </div>
  );
}

/** The finished drawing for the share card: the one on the page when there is one, or one drawn off screen. */
export async function canaryPicture(): Promise<{ draw: (c: CanvasRenderingContext2D, x: number, y: number, w: number, h: number) => void; release: () => void }> {
  const shown = document.querySelector<HTMLElement>('.qanary-art[data-ready]');
  let host = shown;
  let unmount = () => {};
  if (!host) {
    host = document.createElement('div');
    const { mountCanary } = await import('./canary.js');
    const ready = new Promise((resolve) => host!.addEventListener('qanary:ready', resolve, { once: true }));
    unmount = mountCanary(host);
    if (!('ready' in host.dataset)) await ready;
  }
  const layers = [...host.querySelectorAll('canvas')];
  return { draw: (c, x, y, w, h) => layers.forEach((layer) => c.drawImage(layer, x, y, w, h)), release: unmount };
}
