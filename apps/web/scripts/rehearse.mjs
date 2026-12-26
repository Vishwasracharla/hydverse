// Runs the real deployment in a private Docker network on this computer and plays in it.
// Usage: pnpm rehearse <release> [older release to roll back to]
import { execFile, execFileSync } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { chromium } from '@playwright/test';

const [release, older] = process.argv.slice(2);
if (!release) throw new Error('Name the release to test, such as the one deploy/build.sh printed.');
const deploy = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../../deploy');
const BOX = 'hydverse-rehearsal';
const DOMAIN = 'ride.internal';
const docker = (...args) => execFileSync('docker', args, { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] }).trim();
const secret = randomBytes(32).toString('hex');
let address = '';
let relayAddress = '';
const compose = (tag, ...args) => execFileSync('docker', [
  'compose', '-p', BOX, '-f', `${deploy}/compose.yaml`, '-f', `${deploy}/rehearsal.yaml`, ...args,
], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'], env: { ...process.env, RELEASE: tag, DOMAIN, PUBLIC_ADDRESS: address, TURN_SECRET: secret, TURN_ADDRESS: relayAddress } });
const wait = (ms) => new Promise((r) => setTimeout(r, ms));
const until = async (what, test, ms = 30_000) => {
  const end = Date.now() + ms;
  for (;;) {
    const value = await test();
    if (value) return value;
    if (Date.now() > end) throw new Error(`Timed out: ${what}`);
    await wait(150);
  }
};
const check = (what, ok, detail = '') => {
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${what}${detail && `  ${detail}`}`);
  if (!ok) process.exitCode = 1;
};
const inside = (code) => docker('exec', `${BOX}-game-1`, 'node', '-e', code);
const health = () => {
  try {
    return JSON.parse(inside("fetch('http://127.0.0.1:2567/health').then((r) => r.text()).then(console.log)"));
  } catch {
    return null;
  }
};

docker('run', '-d', '--rm', '--name', BOX, 'node:24.24.0-bookworm-slim', 'sleep', '900');
let browser;
const faults = [];
const failed = [];
try {
  address = docker('inspect', '-f', '{{range .NetworkSettings.Networks}}{{.IPAddress}}{{end}}', BOX);
  compose(release, 'up', '-d', 'relay');
  relayAddress = docker('inspect', '-f', '{{range .NetworkSettings.Networks}}{{.IPAddress}}{{end}}', `${BOX}-relay-1`);
  compose(release, 'up', '-d', 'game', 'web');
  const h = await until('the game starts', health);
  check('Release runs with voice', h.build === release && h.voice, JSON.stringify(h));

  browser = await chromium.launch({
    args: ['--use-fake-device-for-media-stream', '--use-fake-ui-for-media-stream', `--host-resolver-rules=MAP ${DOMAIN} ${address}`],
  });
  const enter = async (name, query) => {
    const page = await (await browser.newContext({ ignoreHTTPSErrors: true, viewport: { width: 900, height: 600 } })).newPage();
    page.on('requestfailed', (r) => failed.push(`${r.url().split('?')[0]} ${r.failure()?.errorText}`));
    page.on('pageerror', (e) => faults.push(e.message));
    page.on('console', (m) => /Content Security|Refused to/.test(m.text()) && faults.push(m.text()));
    // Counts the candidate types in use, to prove the relay carries the sound.
    await page.addInitScript(() => {
      window.peers = [];
      const Real = window.RTCPeerConnection;
      window.RTCPeerConnection = class extends Real { constructor(...a) { super(...a); window.peers.push(this); } };
    });
    // Chrome drops downloads while Docker is still adding network interfaces, so load again if the page is incomplete.
    await until('the site opens', async () => {
      try {
        await page.goto(`https://${DOMAIN}/?debug&distance=300&scale=0.5${query}`);
        await page.getByRole('button', { name: /Play with friends|Join room/ }).first().waitFor({ timeout: 12_000 });
        return true;
      } catch {
        return false;
      }
    }, 45_000);
    return page;
  };
  const a = await enter('Asha', '');
  await a.getByRole('button', { name: 'Play with friends' }).click({ timeout: 40_000 });
  await a.getByLabel('Your name').fill('Asha');
  await a.getByRole('button', { name: 'Create a private room' }).click();
  const link = await a.getByLabel('Invite link').inputValue({ timeout: 20_000 });
  check('Invite link uses the public address', link.startsWith(`https://${DOMAIN}/?join=`));
  const b = await enter('Ravi', `&relay&join=${link.split('=')[1]}`);
  await b.getByLabel('Your name').fill('Ravi');
  await b.getByRole('button', { name: 'Join room' }).click();
  await a.getByRole('dialog').getByRole('button', { name: 'Turn on microphone' }).click();
  await a.getByRole('button', { name: 'Back to game' }).click();
  await a.getByText('Hold V to talk').waitFor({ timeout: 20_000 });
  await a.keyboard.down('KeyV');
  const audio = (page) => page.evaluate(async () => {
    let bytes = 0;
    const kinds = new Set();
    for (const p of window.peers) {
      const all = [...(await p.getStats()).values()];
      bytes += all.filter((s) => s.type === 'inbound-rtp').reduce((n, s) => n + s.bytesReceived, 0);
      for (const pair of all.filter((s) => s.type === 'candidate-pair' && s.nominated)) kinds.add(all.find((s) => s.id === pair.localCandidateId)?.candidateType);
    }
    return { bytes, kinds: [...kinds] };
  });
  const heard = await until('sound arrives', async () => { const r = await audio(b); return r.bytes > 5000 && r; }, 40_000);
  check('Voice works through the relay alone', heard.kinds.join() === 'relay', JSON.stringify(heard));
  await a.keyboard.up('KeyV');

  const status = (p, options) => a.evaluate(([u, o]) => fetch(u, o).then((r) => r.status), [p, options]);
  check('Operator figures are not public', (await status('/stats')) === 404);
  const from = `fetch('http://127.0.0.1:2567/matchmake/create/bridge',{method:'POST',body:'{}',headers:{origin:'https://other.example'}}).then((r)=>console.log(r.status))`;
  check('Other sites are refused', inside(from) === '403');
  check('No page faults or blocked content', faults.length === 0, faults.join(' | ').slice(0, 300));

  // A planned restart, to the older release when one is given.
  const next = older ?? release;
  const began = Date.now();
  const stopping = change(next, older ? ['up', '-d', 'game'] : ['restart', 'game']);
  await b.getByText(/server restarts in 20 seconds/).waitFor({ timeout: 15_000 }).then(() => check('Players are warned before a restart', true), () => check('Players are warned before a restart', false));
  await stopping;
  await b.getByRole('dialog').getByRole('alert').filter({ hasText: 'The server restarted' }).waitFor({ timeout: 45_000 });
  const back = await until('the game returns', health, 45_000);
  check(older ? 'Rollback runs the older release' : 'The game returns after a restart', back.build === next, `${Math.round((Date.now() - began) / 1000)} s`);
  const logs = compose(release, 'logs', '--no-color');
  check('Logs hold no names, codes or secrets', !/Asha|Ravi/.test(logs) && !logs.includes(link.split('=')[1]) && !logs.includes(secret));
} catch (error) {
  check(error.message, false);
  if (failed.length) console.log(failed.join('\n'));
  const pages = browser?.contexts().flatMap((c) => c.pages()) ?? [];
  for (const [i, page] of pages.entries()) await page.screenshot({ path: `${deploy}/../artifacts/rehearsal-${i}.png`, timeout: 10_000 }).catch(() => {});
} finally {
  await browser?.close();
  if (process.exitCode) console.log(compose(release, 'logs', '--no-color', '--tail', '40'));
  compose(release, 'down', '-v', '-t', '1');
  docker('rm', '-f', BOX);
}

/** Does not block, so the browser can be watched during the change. */
function change(tag, args) {
  return new Promise((resolve, reject) => execFile('docker', [
    'compose', '-p', BOX, '-f', `${deploy}/compose.yaml`, '-f', `${deploy}/rehearsal.yaml`, ...args,
  ], { env: { ...process.env, RELEASE: tag, DOMAIN, PUBLIC_ADDRESS: address, TURN_SECRET: secret, TURN_ADDRESS: relayAddress } }, (e) => (e ? reject(e) : resolve())));
}
