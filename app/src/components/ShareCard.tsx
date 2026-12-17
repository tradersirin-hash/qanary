import { useEffect, useRef, useState } from 'react';
import { canaryPicture } from '../canary/CanaryArt';
import { t } from '../copy';
import { bigintText, longDate } from '../lib/format';
import { SITE_URL } from '../lib/links';
import { addressHash } from '../lib/scanLink';
import type { SolanaReport } from '../lib/solana';
import { Close, Copy, Download, Share } from './icons';
import { cardFacts, reportTitle } from './report';

const SIZE = { width: 1200, height: 630 };
const GOLD = '#ffda43';
const SANS = '"Geist", system-ui, sans-serif';
const MONO = '"Geist Mono", ui-monospace, monospace';
// The logo, in the 64-unit box of icons.tsx.
const LOGO = ['M46.5 48.5A24 24 0 1 1 53.5 36.5L46 29.5A16 16 0 1 0 37 45.5Z', 'M41 42.5L61 49L45.5 34.5A16 16 0 0 1 41 42.5Z', 'M38 22.5a3 3 0 1 1-6 0 3 3 0 0 1 6 0Z'];

const readOf = (report: SolanaReport) => ({ date: longDate(new Date(report.read.at).toISOString()), slot: bigintText(report.read.slots.max) });

/** The card in words: what it shows, and a link that reads the program again. */
export const cardText = (report: SolanaReport): string =>
  [reportTitle(report), report.address, ...cardFacts(report).map(([label, value]) => `${t(label)}: ${value}`), t('cardRead', readOf(report)), `${SITE_URL}/${addressHash(report.address)}`].join('\n');

/** The words of `title` in lines no wider than `width`, in the largest size that needs no more than three. */
function titleLines(c: CanvasRenderingContext2D, title: string, width: number): { size: number; lines: string[] } {
  for (let size = 58; ; size -= 2) {
    c.font = `600 ${size}px ${SANS}`;
    const lines = [''];
    for (const word of title.split(' ')) {
      const next = `${lines[lines.length - 1]} ${word}`.trim();
      if (c.measureText(next).width > width) lines.push(word);
      else lines[lines.length - 1] = next;
    }
    if (lines.length * size <= 155 || size <= 24) return { size, lines };
  }
}

async function drawCard(canvas: HTMLCanvasElement, report: SolanaReport) {
  const c = canvas.getContext('2d');
  if (!c) throw new Error('no 2d context');
  // The page may not have used these weights yet; without them the text falls back to a system font.
  await Promise.all([`600 40px ${SANS}`, `500 22px ${MONO}`].map((font) => document.fonts.load(font))).catch(() => {});
  // The facts are the card; without the bird it is still worth saving.
  const canary = await canaryPicture().catch(() => null);
  const { date, slot } = readOf(report);
  const write = (text: string, x: number, y: number, font: string, color: string) => {
    c.font = font;
    c.fillStyle = color;
    c.fillText(text, x, y);
  };
  c.fillStyle = '#0b0c10';
  c.fillRect(0, 0, SIZE.width, SIZE.height);
  c.save();
  c.beginPath();
  c.rect(703, 0, 497, 442);
  c.clip();
  // The canvases carry their own near-black; only what is lighter than the card goes on, and the branch fades out at the edges.
  c.globalCompositeOperation = 'lighten';
  canary?.draw(c, 703, 10, 559, 446);
  c.restore();
  canary?.release();
  for (const [x0, y0, x1, y1] of [[703, 0, 800, 0], [0, 442, 0, 396]] as const) {
    const fade = c.createLinearGradient(x0, y0, x1, y1);
    fade.addColorStop(0, '#0b0c10');
    fade.addColorStop(1, '#0b0c1000');
    c.fillStyle = fade;
    c.fillRect(703, 0, 497, 444);
  }
  c.save();
  c.translate(57, 36);
  c.scale(0.95, 0.95);
  c.fillStyle = GOLD;
  for (const path of LOGO) c.fill(new Path2D(path));
  c.restore();
  write('Qanary', 127, 80, `600 40px ${SANS}`, '#f5f5f5');
  write(t('cardHead', { date }).toUpperCase(), 62, 151, `500 22px ${MONO}`, GOLD);
  const { size, lines } = titleLines(c, reportTitle(report), 710);
  lines.forEach((line, i) => write(line, 60, 226 + i * (size + 6), `600 ${size}px ${SANS}`, '#f5f5f5'));
  write(report.address, 62, 403, `400 22px ${MONO}`, '#b2b2ba');
  c.fillStyle = '#303136';
  c.fillRect(62, 444, 1076, 1);
  const facts = cardFacts(report);
  const step = 1076 / facts.length;
  facts.forEach(([label, value], i) => {
    const x = 62 + i * step;
    write(t(label).toUpperCase(), x, 504, `500 21px ${MONO}`, '#b2b2ba');
    let px = 33;
    do c.font = `600 ${px}px ${SANS}`;
    while (c.measureText(value).width > step - 24 && --px > 18);
    write(value, x, 552, c.font, GOLD);
  });
  write(t('cardFoot', { slot }), 62, 604, `400 19px ${SANS}`, '#b2b2ba');
}

/** The card, its image to save and its text to copy. Nothing is posted: the visitor takes the image where they want. */
function ShareDialog({ report, onClose }: { report: SolanaReport; onClose: () => void }) {
  const dialog = useRef<HTMLDialogElement>(null);
  const canvas = useRef<HTMLCanvasElement>(null);
  const [image, setImage] = useState<string | null>(null);
  const [said, setSaid] = useState('');

  useEffect(() => {
    dialog.current?.showModal();
    let gone = false;
    let url = '';
    void drawCard(canvas.current!, report)
      .then(() => new Promise<Blob | null>((done) => canvas.current?.toBlob(done, 'image/png')))
      .then((blob) => {
        if (gone) return;
        if (!blob) return setSaid(t('cardFailed'));
        setImage((url = URL.createObjectURL(blob)));
      })
      .catch(() => gone || setSaid(t('cardFailed')));
    return () => {
      gone = true;
      if (url) URL.revokeObjectURL(url);
    };
  }, [report]);

  const text = cardText(report);
  const copy = async () => {
    try {
      await navigator.clipboard.writeText(text);
      setSaid(t('cardCopied'));
    } catch {
      // No Clipboard API (insecure origin, in-app webview) or permission denied.
      setSaid(`${t('cardCopyFailed')}\n${text}`);
    }
  };

  return (
    <dialog ref={dialog} onClose={onClose} aria-labelledby="share-title" className="q-dialog">
      <div className="q-panelhead">
        <h2 id="share-title" className="q-h2">
          {t('cardTitle')}
        </h2>
        <button type="button" aria-label={t('close')} onClick={() => dialog.current?.close()} className="q-action q-action-small">
          <Close />
        </button>
      </div>
      <canvas ref={canvas} width={SIZE.width} height={SIZE.height} role="img" aria-label={text} />
      <p className="q-note mt-4">{t('cardNote')}</p>
      <div className="q-actions mt-4">
        <button type="button" onClick={() => void copy()} className="q-action">
          <Copy /> {t('cardCopy')}
        </button>
        <a href={image ?? undefined} download={`qanary-${report.address.slice(0, 6)}.png`} aria-disabled={!image} className="q-action q-action-primary">
          <Download /> {t('cardDownload')}
        </a>
      </div>
      <p role="status" className="q-note mt-3 whitespace-pre-wrap break-words empty:hidden">
        {said}
      </p>
    </dialog>
  );
}

/** Opens the share card of a program's report. */
export function ShareButton({ report }: { report: SolanaReport }) {
  const [open, setOpen] = useState(false);
  return (
    <>
      <button type="button" onClick={() => setOpen(true)} className="q-action q-action-primary">
        <Share /> {t('cardShare')}
      </button>
      {open && <ShareDialog report={report} onClose={() => setOpen(false)} />}
    </>
  );
}
