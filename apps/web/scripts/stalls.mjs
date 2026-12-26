// Finds long frames in the built game and says what the main thread was doing. Usage: node scripts/stalls.mjs [query] [seconds] [screenshot-at-second]
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { chromium } from '@playwright/test';
import { preview } from 'vite';

const web = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const [query = 'route=corridor&quality=high', seconds = '35', shot = '0'] = process.argv.slice(2);
const server = await preview({ root: web, preview: { host: '127.0.0.1', port: 0 } });
const browser = await chromium.launch({ channel: 'chrome', headless: false, args: ['--start-maximized'] });
try {
  const page = await (await browser.newContext({ viewport: null })).newPage();
  await page.addInitScript(() => {
    const s = (window.stalls = { frames: [], tasks: [], gl: [] });
    let last = null;
    const tick = (t) => {
      if (last !== null && t - last > 90) s.frames.push([Math.round(last), Math.round(t - last)]);
      last = t;
      requestAnimationFrame(tick);
    };
    requestAnimationFrame(tick);
    new PerformanceObserver((l) => l.getEntries().forEach((e) => e.duration > 90 && s.tasks.push([Math.round(e.startTime), Math.round(e.duration)]))).observe({ entryTypes: ['longtask'] });
    const P = WebGL2RenderingContext.prototype;
    for (const name of ['getProgramParameter', 'getShaderParameter', 'getProgramInfoLog', 'linkProgram', 'compileShader', 'texImage2D', 'texSubImage2D', 'texStorage2D', 'generateMipmap', 'bufferData', 'drawElements', 'drawArrays', 'drawElementsInstanced', 'drawArraysInstanced', 'readPixels', 'finish', 'clientWaitSync', 'getUniformLocation', 'getActiveUniform', 'clear', 'getError']) {
      const f = P[name];
      if (!f) continue;
      P[name] = function (...a) {
        const t = performance.now();
        const r = f.apply(this, a);
        const d = performance.now() - t;
        if (d > 30) s.gl.push([Math.round(t), name, Math.round(d)]);
        return r;
      };
    }
  });
  const cdp = await page.context().newCDPSession(page);
  await cdp.send('Profiler.enable');
  await cdp.send('Profiler.setSamplingInterval', { interval: 2000 });
  await cdp.send('Profiler.start');
  const { port } = server.httpServer.address();
  await page.goto(`http://127.0.0.1:${port}/?bench=1&warmup=2&duration=300&${query}`);
  if (Number(shot)) {
    await page.waitForTimeout(Number(shot) * 1000);
    const from = await page.evaluate(() => performance.now());
    await page.screenshot({ path: '/dev/null', type: 'png' }).catch(() => {});
    console.log('screenshot', Math.round(from), 'took', Math.round(await page.evaluate(() => performance.now()) - from));
  }
  await page.waitForTimeout((Number(seconds) - Number(shot)) * 1000);
  const ended = await page.evaluate(() => performance.now());
  const { profile } = await cdp.send('Profiler.stop');
  const { frames, tasks, gl } = await page.evaluate(() => window.stalls);
  console.log('long frames [start, ms]', JSON.stringify(frames));
  console.log('long tasks  [start, ms]', JSON.stringify(tasks));
  console.log('slow GL     [start, call, ms]', JSON.stringify(gl.slice(0, 80)));
  // The profile ends when it is stopped, which ties its clock to the page's.
  const offset = profile.endTime / 1000 - ended;
  const node = new Map(profile.nodes.map((n) => [n.id, n]));
  const parent = new Map(profile.nodes.flatMap((n) => (n.children ?? []).map((c) => [c, n.id])));
  const label = (n) => `${n.callFrame.functionName || '(anonymous)'}@${n.callFrame.url.split('/').pop()}:${n.callFrame.lineNumber + 1}:${n.callFrame.columnNumber}`;
  for (const [from, ms] of tasks) {
    const total = new Map();
    let at = profile.startTime / 1000 - offset;
    profile.samples.forEach((id, i) => {
      const d = profile.timeDeltas[i] / 1000;
      at += d;
      if (at < from || at > from + ms) return;
      const seen = new Set();
      for (let k = id; k; k = parent.get(k)) {
        const name = label(node.get(k));
        if (!seen.has(name)) total.set(name, (total.get(name) ?? 0) + d);
        seen.add(name);
      }
    });
    console.log(`\n${from} ms, ${ms} ms long:`, [...total].sort((x, y) => y[1] - x[1]).slice(0, 14).map(([n, t]) => `${Math.round(t)} ${n}`).join('\n  '));
  }
} finally {
  await browser.close();
  await server.close();
}
