// Draws the images of the link cards in public/: the Atlas, each protocol's page and each issue of Qanary Weekly.
// Run from app/ after atlas.mjs, history.mjs or a new issue has written new data:  node scripts/og-card.mjs
// It draws the images that are missing or whose words have changed, and leaves the others.
//
// --all             draw every image again, after a change to the layout
// --html <folder>   write the HTML of the cards it would draw instead of the PNGs, to work on the layout in a browser
// --browser <file>  a Chromium browser other than Microsoft Edge in its usual place on Windows
//
// The words come from src/pageCards.ts, which also makes the alt text. The browser runs headless with an
// empty profile in the temp folder and loads Geist from Google Fonts, as the site does; the script stops when a font
// did not load. It stores the alt text in each PNG (a tEXt chunk, "Description"), and src/pageCards.test.mjs fails when
// that is not the alt text of the current data. Needs Node 22.18 or newer, which loads the .ts file as it is.
import { spawn } from 'node:child_process';
import { mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { parseArgs } from 'node:util';
import { crc32 } from 'node:zlib';
import { CARD_SIZE, PAGE_CARDS } from '../src/pageCards.ts';

const EDGE = 'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe';
const PUBLIC = new URL('../public/', import.meta.url);
const MARK = new URL('../public/qanary.svg', import.meta.url);

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

/** The card as a page of CARD_SIZE, in the style of public/og.png. The lowest 90 pixels stay empty: X prints the page
 *  title over their left part, in a dark label. `flat`: without the soft light and the grid, which take 120 kB in a PNG; there is
 *  one such image per protocol. */
const FLAT = `.glow { background: none; border-left: 14px solid #ffda43; }
  .grid { display: none; }
  header { color: #ffda43; }
  .url { color: #c6cbd3 !important; }`;
export function imageHtml({ name, figure, line, url }, markSvg, flat = false) {
  // A count is short. A name is set smaller and may take two lines: "Forward Industries SOL (fwdSOL)".
  const size = /^\d/.test(figure) ? 224 : figure.length <= 8 ? 190 : figure.length <= 12 ? 150 : 104;
  return `<!doctype html>
<html lang="en">
<meta charset="utf-8">
<title>${name}</title>
<link href="https://fonts.googleapis.com/css2?family=Geist:wght@400..700&family=Geist+Mono:wght@400..600&display=block" rel="stylesheet">
<style>
  * { margin: 0; box-sizing: border-box; }
  body { position: relative; width: ${CARD_SIZE.width}px; height: ${CARD_SIZE.height}px; overflow: hidden; background: #0b0d10; color: #f2f3f5; font-family: "Geist"; }
  .glow, .grid { position: absolute; inset: 0; }
  .glow { background: radial-gradient(circle 620px at 22% 42%, rgb(255 255 255 / 0.1), transparent); }
  .grid {
    background: linear-gradient(to right, rgb(255 255 255 / 0.035) 1px, transparent 1px), linear-gradient(to bottom, rgb(255 255 255 / 0.035) 1px, transparent 1px);
    background-size: 48px 48px;
    mask-image: radial-gradient(circle 800px at 22% 42%, black, transparent);
  }
  header { position: absolute; left: 72px; right: 80px; top: 48px; display: flex; align-items: center; gap: 18px; font-size: 48px; font-weight: 600; letter-spacing: -0.03em; }
  header svg { width: 76px; height: 76px; }
  ${flat ? FLAT : ''}
  .url { margin-left: auto; font: 500 30px "Geist Mono"; letter-spacing: 0; color: #a1a9b5; }
  h1 { position: absolute; left: 70px; right: 60px; top: 158px; height: 224px; display: flex; align-items: center; font-size: ${size}px; font-weight: 700; line-height: 1; letter-spacing: -0.045em; text-wrap: balance; }
  p { position: absolute; left: 80px; width: 1040px; top: 395px; font-size: 58px; line-height: 1.14; letter-spacing: -0.028em; color: #c6cbd3; text-wrap: balance; }
</style>
<div class="glow"></div>
<div class="grid"></div>
<header>${markSvg}<span>${name}</span><span class="url">${url}</span></header>
<h1>${figure}</h1>
<p>${line}</p>
</html>
`;
}

/** Draws each card in one headless Chromium browser at CARD_SIZE and hands its PNG's bytes to `save`. */
async function renderPngs(cards, save, browser = EDGE) {
  const dir = mkdtempSync(join(tmpdir(), 'qanary-card-'));
  const child = spawn(browser, ['--headless=new', '--remote-debugging-port=0', `--user-data-dir=${join(dir, 'profile')}`, '--no-first-run', '--no-default-browser-check', '--disable-extensions', '--disable-sync', '--disable-lcd-text', 'about:blank'], { stdio: 'ignore' });
  const gone = new Promise((resolve) => child.once('exit', resolve));
  const failed = new Promise((_, reject) => child.once('error', reject));
  try {
    const { send, close } = await Promise.race([devtools(join(dir, 'profile', 'DevToolsActivePort')), failed]);
    const { targetId } = await send('Target.createTarget', { url: 'about:blank' });
    const { sessionId } = await send('Target.attachToTarget', { targetId, flatten: true });
    const run = async (expression) => {
      const { result, exceptionDetails } = await send('Runtime.evaluate', { expression, awaitPromise: true, returnByValue: true }, sessionId);
      if (exceptionDetails) throw new Error(exceptionDetails.exception?.description ?? exceptionDetails.text);
      return result.value;
    };
    await send('Emulation.setDeviceMetricsOverride', { ...CARD_SIZE, deviceScaleFactor: 1, mobile: false }, sessionId);
    for (const [k, card] of cards.entries()) {
      const page = join(dir, `card-${k}.html`);
      writeFileSync(page, card.html);
      await send('Page.navigate', { url: pathToFileURL(page).href }, sessionId);
      for (let i = 0; !(await run(`location.href.endsWith('/card-${k}.html') && document.readyState === 'complete'`)); i++) {
        if (i === 100) throw new Error('The card did not load in 10 seconds.');
        await sleep(100);
      }
      const missing = await run(`document.fonts.ready.then((all) => ['Geist', 'Geist Mono'].filter((f) => ![...all].some((x) => x.family.replace(/"/g, '') === f && x.status === 'loaded')))`);
      if (missing.length) throw new Error(`${missing.join(' and ')} did not load from Google Fonts.`);
      const { data } = await send('Page.captureScreenshot', { format: 'png' }, sessionId);
      save(card, Buffer.from(data, 'base64'));
    }
    await send('Browser.close').catch(() => {});
    close();
    await Promise.race([gone, sleep(5000)]);
  } finally {
    child.kill();
    // The browser can hold its profile for a moment after it has closed, and longer on a busy computer. The images are saved by
    // then, so a folder that stays is no reason to stop.
    try {
      rmSync(dir, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 });
    } catch (e) {
      console.error(`The temporary folder ${dir} could not be deleted: ${e.message}`);
    }
  }
}

/** Connects to the browser's DevTools, whose port and path it writes to `portFile` once it is up. */
async function devtools(portFile) {
  let address;
  for (let i = 0; !address; i++) {
    try {
      const [port, path] = readFileSync(portFile, 'utf8').trim().split('\n');
      if (path) address = `ws://127.0.0.1:${port}${path}`;
    } catch {
      // Not written yet.
    }
    if (!address && i === 100) throw new Error('The browser did not start in 10 seconds.');
    if (!address) await sleep(100);
  }
  const ws = new WebSocket(address);
  await new Promise((resolve, reject) => {
    ws.onopen = resolve;
    ws.onerror = () => reject(new Error('Could not connect to the browser.'));
  });
  let last = 0;
  const waiting = new Map();
  ws.onmessage = ({ data }) => {
    const { id, result, error } = JSON.parse(data);
    const call = waiting.get(id);
    waiting.delete(id);
    if (error) call?.reject(new Error(error.message));
    else call?.resolve(result);
  };
  const send = (method, params = {}, sessionId) =>
    new Promise((resolve, reject) => {
      waiting.set(++last, { resolve, reject });
      ws.send(JSON.stringify({ id: last, method, params, sessionId }));
    });
  return { send, close: () => ws.close() };
}

/** The chunks of a PNG, in order: type, data and where each begins. */
function* chunks(png) {
  for (let at = 8; at < png.length; ) {
    const length = png.readUInt32BE(at);
    yield { type: png.toString('latin1', at + 4, at + 8), data: png.subarray(at + 8, at + 8 + length), at };
    at += 12 + length;
  }
}

/** Adds a tEXt chunk after the PNG's header chunk. A tEXt chunk holds Latin-1 only. */
export function withText(png, keyword, text) {
  if (/[^\x20-\x7e\xa0-\xff]/.test(text)) throw new Error(`A PNG tEXt chunk cannot hold "${text}".`);
  const body = Buffer.from(`tEXt${keyword}\0${text}`, 'latin1');
  const chunk = Buffer.alloc(body.length + 8);
  chunk.writeUInt32BE(body.length - 4, 0);
  body.copy(chunk, 4);
  chunk.writeUInt32BE(crc32(body), body.length + 4);
  const [, second] = chunks(png);
  return Buffer.concat([png.subarray(0, second.at), chunk, png.subarray(second.at)]);
}

/** A PNG's size and its tEXt entries. */
export function pngInfo(png) {
  const all = [...chunks(png)];
  const text = all.filter((c) => c.type === 'tEXt').map((c) => c.data.toString('latin1').split('\0'));
  return { width: all[0].data.readUInt32BE(0), height: all[0].data.readUInt32BE(4), text: Object.fromEntries(text) };
}

/** The alt text an image was drawn for; null when there is no image. */
function drawnFor(url) {
  try {
    return pngInfo(readFileSync(url)).text.Description ?? null;
  } catch (e) {
    if (e.code === 'ENOENT') return null;
    throw e;
  }
}

async function main() {
  const { values } = parseArgs({ options: { all: { type: 'boolean' }, html: { type: 'string' }, browser: { type: 'string' } } });
  const mark = readFileSync(MARK, 'utf8');
  // /weekly and the newest issue have one image between them.
  const images = [...new Map(PAGE_CARDS.map((card) => [card.image, card])).values()];
  const cards = images
    .filter(({ image, alt }) => values.all || drawnFor(new URL(image, PUBLIC)) !== alt)
    .map(({ image, alt, words }) => ({ image, alt, html: imageHtml(words, mark, image.startsWith('og/')) }));
  if (values.html) {
    mkdirSync(values.html, { recursive: true });
    for (const { image, html } of cards) writeFileSync(join(values.html, `${image.replace(/\W/g, '-')}.html`), html);
    return;
  }
  if (cards.length > 0) {
    mkdirSync(new URL('og/', PUBLIC), { recursive: true });
    await renderPngs(cards, ({ image, alt }, png) => {
      writeFileSync(new URL(image, PUBLIC), withText(png, 'Description', alt));
      console.log(`${image}: ${alt}`);
    }, values.browser);
  }
  console.log(`${cards.length} of ${images.length} images drawn.`);
}

if (process.argv[1] && realpathSync(process.argv[1]) === fileURLToPath(import.meta.url)) {
  await main().catch((e) => {
    console.error(`Stopped: ${e.message}`);
    process.exitCode = 1;
  });
}
