import { useEffect, useState } from 'react';

const SHOWN_MS = 3200;
let show: (text: string) => void = () => {};

/** Says in one line what a press just did, when nothing next to the button can. */
export const toast = (text: string) => show(text);

export function Toaster() {
  const [message, setMessage] = useState({ text: '', n: 0 });
  useEffect(() => {
    show = (text) => setMessage((m) => ({ text, n: m.n + 1 }));
    return () => {
      show = () => {};
    };
  }, []);
  useEffect(() => {
    if (!message.text) return;
    const timer = setTimeout(() => setMessage((m) => ({ ...m, text: '' })), SHOWN_MS);
    return () => clearTimeout(timer);
  }, [message]);
  return (
    <div role="status">
      {message.text && (
        <div key={message.n} className="q-toast">
          {message.text}
        </div>
      )}
    </div>
  );
}
