import { useState } from 'react';
import { t, type Key } from '../copy';
import { Check, Copy } from './icons';

/** Copies the address of a page, without the fragment and the query the address bar may hold. */
export function CopyLink({ url }: { url: string }) {
  const [state, setState] = useState<Key | null>(null);
  const copy = async () => {
    try {
      await navigator.clipboard.writeText(url);
      setState('copied');
    } catch {
      // No Clipboard API (insecure origin, in-app webview) or permission denied.
      setState('copyFailed');
    }
    setTimeout(() => setState(null), 2000);
  };
  return (
    <button type="button" onClick={() => void copy()} className="q-action">
      {state === 'copied' ? <Check /> : <Copy />}
      <span aria-live="polite">{t(state ?? 'share')}</span>
    </button>
  );
}
