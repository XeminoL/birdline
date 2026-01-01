import { spawn } from 'node:child_process';
import { mkdtempSync, mkdirSync, rmSync, readFileSync, writeFileSync, existsSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

const EDGE = 'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe';
const PORT = 8093;
const DEBUG_PORT = 9233;
const RESULT_TIMEOUT = 10 * 60 * 1000;
const ROOT = fileURLToPath(new URL('../', import.meta.url));
const SHOT = new URL('../field/cache/check.png', import.meta.url);
const FRAMES = new URL('../field/cache/turn/', import.meta.url);
const TURN_FRAMES = 48;
const TURN_STEP_PX = 4;

const pause = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

async function connect() {
  for (let i = 0; i < 50; i++) {
    try {
      const targets = await (await fetch(`http://127.0.0.1:${DEBUG_PORT}/json`)).json();
      const page = targets.find((t) => t.type === 'page');
      if (page) return page.webSocketDebuggerUrl;
    } catch {}
    await pause(200);
  }
  throw new Error('Edge did not open a debugging port');
}

function client(url) {
  const socket = new WebSocket(url);
  let next = 1;
  const waiting = new Map();
  socket.onmessage = ({ data }) => {
    const message = JSON.parse(data);
    if (message.id && waiting.has(message.id)) {
      waiting.get(message.id)(message);
      waiting.delete(message.id);
    }
  };
  const ready = new Promise((resolve) => (socket.onopen = resolve));
  const send = (method, params = {}) =>
    new Promise((resolve, reject) => {
      const id = next++;
      waiting.set(id, (m) => (m.error ? reject(new Error(m.error.message)) : resolve(m.result)));
      socket.send(JSON.stringify({ id, method, params }));
    });
  const evaluate = async (expression) => (await send('Runtime.evaluate', { expression, awaitPromise: true, returnByValue: true })).result.value;
  return { ready, send, evaluate, close: () => socket.close() };
}

async function turn(cdp) {
  rmSync(FRAMES, { recursive: true, force: true });
  mkdirSync(FRAMES, { recursive: true });
  const box = await cdp.evaluate(`(() => { const c = document.getElementById('court'); c.scrollIntoView(); const r = c.getBoundingClientRect(); return [r.left + r.width / 2, r.top + r.height / 2]; })()`);
  const grab = async (i) => {
    const data = await cdp.evaluate(`document.getElementById('court').toDataURL('image/png')`);
    writeFileSync(new URL(`${String(i).padStart(3, '0')}.png`, FRAMES), Buffer.from(data.split(',')[1], 'base64'));
  };
  let [x, y] = box;
  await cdp.send('Input.dispatchMouseEvent', { type: 'mousePressed', x, y, button: 'left', clickCount: 1 });
  for (let i = 0; i < TURN_FRAMES; i++) {
    await grab(i);
    x += TURN_STEP_PX * (i < TURN_FRAMES / 2 ? 1 : -1);
    await cdp.send('Input.dispatchMouseEvent', { type: 'mouseMoved', x, y, button: 'left', buttons: 1 });
    await pause(40);
  }
  await cdp.send('Input.dispatchMouseEvent', { type: 'mouseReleased', x, y, button: 'left', clickCount: 1 });
  console.log(`turn      ${TURN_FRAMES} frames in field/cache/turn`);
}

async function main() {
  const name = process.argv[2] ?? 'match132';
  const sample = name === 'sample';
  const entry = sample ? JSON.parse(readFileSync(new URL('../field/sample.json', import.meta.url), 'utf8')) : JSON.parse(readFileSync(new URL('../field/clips.json', import.meta.url), 'utf8')).find((c) => c.clip === name);
  const video = sample ? join(ROOT, 'site', 'sample', 'rally.mp4') : join(ROOT, 'field', 'cache', name, 'video.mp4');
  if (!existsSync(video)) throw new Error(`run python field/prepare.py ${name} first`);
  const server = spawn(process.execPath, [join(ROOT, 'start.mjs')], { env: { ...process.env, PORT: String(PORT) }, stdio: 'ignore' });
  const profile = mkdtempSync(join(tmpdir(), 'birdline-edge-'));
  const edge = spawn(EDGE, ['--headless=new', `--remote-debugging-port=${DEBUG_PORT}`, `--user-data-dir=${profile}`, '--autoplay-policy=no-user-gesture-required', '--window-size=1280,1600', 'about:blank'], { stdio: 'ignore' });
  try {
    const cdp = client(await connect());
    await cdp.ready;
    await cdp.send('Page.enable');
    await cdp.send('DOM.enable');
    await cdp.send('Page.navigate', { url: `http://127.0.0.1:${PORT}/` });
    await pause(1500);
    if (sample) await cdp.evaluate(`document.getElementById('sample').click()`);
    else {
      const { root } = await cdp.send('DOM.getDocument');
      const { nodeId } = await cdp.send('DOM.querySelector', { nodeId: root.nodeId, selector: '#file' });
      await cdp.send('DOM.setFileInputFiles', { nodeId, files: [video] });
    }
    for (let i = 0; i < 50 && (await cdp.evaluate('document.body.dataset.step')) !== 'corners'; i++) await pause(200);
    const box = await cdp.evaluate(`(() => { const c = document.getElementById('taps'); c.scrollIntoView(); const r = c.getBoundingClientRect(); return [r.left, r.top, r.width / c.width, r.height / c.height]; })()`);
    for (const [u, v] of entry.corners) {
      const x = box[0] + u * box[2];
      const y = box[1] + v * box[3];
      await cdp.send('Input.dispatchMouseEvent', { type: 'mousePressed', x, y, button: 'left', clickCount: 1 });
      await cdp.send('Input.dispatchMouseEvent', { type: 'mouseReleased', x, y, button: 'left', clickCount: 1 });
      await pause(150);
    }
    const hint = await cdp.evaluate(`document.getElementById('tap-hint').textContent`);
    const started = Date.now();
    await cdp.evaluate(`document.getElementById('go').click()`);
    while ((await cdp.evaluate('document.body.dataset.step')) !== 'result') {
      if (Date.now() - started > RESULT_TIMEOUT) throw new Error('no result in time');
      await pause(1000);
    }
    const seconds = (Date.now() - started) / 1000;
    const verdict = await cdp.evaluate(`[document.getElementById('verdict').textContent, document.getElementById('verdict-line').textContent, [...document.querySelectorAll('#facts li')].map((li) => li.textContent)]`);
    await pause(800);
    const shot = await cdp.send('Page.captureScreenshot', { format: 'png', captureBeyondViewport: true });
    writeFileSync(SHOT, Buffer.from(shot.data, 'base64'));
    console.log(`clip      ${name}`);
    console.log(`corners   ${hint}`);
    console.log(`seconds   ${seconds.toFixed(1)}`);
    console.log(`call      ${verdict[0]}: ${verdict[1]}`);
    for (const fact of verdict[2]) console.log(`          ${fact}`);
    if (process.argv.includes('--turn')) await turn(cdp);
    cdp.close();
  } finally {
    edge.kill();
    server.kill();
    for (let i = 0; i < 30; i++) {
      try {
        rmSync(profile, { recursive: true, force: true });
        break;
      } catch {
        await pause(1000);
      }
    }
  }
}

main().catch((error) => {
  console.error(error.message);
  process.exitCode = 1;
});