import { Component, lazy, Suspense, useEffect, useState, type ReactNode } from 'react';

const QanaryCanary = lazy(() => import('./QanaryCanary').then((m) => ({ default: m.QanaryCanary })));

/** Leaves the space of a decoration empty when it cannot load or draw. Without it React would take the whole page down. */
class Optional extends Component<{ children: ReactNode }, { failed: boolean }> {
  state = { failed: false };
  static getDerivedStateFromError() {
    return { failed: true };
  }
  render() {
    return this.state.failed ? null : this.props.children;
  }
}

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
        <Optional>
          <Suspense fallback={null}>
            <QanaryCanary />
          </Suspense>
        </Optional>
      )}
    </div>
  );
}

/** How long the share card waits for a drawing of its own before it goes without one. */
const DRAWING_MS = 6000;

/** The finished drawing for the share card: the one on the page when there is one, or one drawn off screen. Fails when
 *  there is none. */
export async function canaryPicture(): Promise<{ draw: (c: CanvasRenderingContext2D, x: number, y: number, w: number, h: number) => void; release: () => void }> {
  const shown = document.querySelector<HTMLElement>('.qanary-art[data-ready]');
  let host = shown;
  let unmount = () => {};
  if (!host) {
    host = document.createElement('div');
    const { mountCanary } = await import('./canary.js');
    const ready = new Promise((resolve) => host!.addEventListener('qanary:ready', resolve, { once: true }));
    unmount = mountCanary(host);
    if (!('ready' in host.dataset)) await Promise.race([ready, new Promise((resolve) => setTimeout(resolve, DRAWING_MS))]);
    if (!('ready' in host.dataset)) {
      unmount();
      throw new Error('the canary was not drawn');
    }
  }
  const layers = [...host.querySelectorAll('canvas')];
  return { draw: (c, x, y, w, h) => layers.forEach((layer) => c.drawImage(layer, x, y, w, h)), release: unmount };
}
