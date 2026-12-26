// Makes the walking people from the Microsoft Rocketbox library (MIT): node tools/assets/people.mjs
// Writes people.json, people.bin and one picture per person to apps/web/public/assets/people.
import { existsSync } from 'node:fs';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import http from 'node:http';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { chromium } from '@playwright/test';
import { MeshoptEncoder, MeshoptSimplifier } from 'meshoptimizer';
import sharp from 'sharp';

const here = path.dirname(fileURLToPath(import.meta.url)), cache = path.join(here, '.cache'), out = path.resolve(here, '../../apps/web/public/assets/people');
const SOURCE = 'https://raw.githubusercontent.com/microsoft/Microsoft-Rocketbox/master/Assets/';
const PEOPLE = {
  shirt: ['Professions/Wood_Male_01', 'm110', 'm'], hoodie: ['Adults/Male_Adult_17', 'm0', 'm'], office: ['Professions/Business_Male_06', 'm0', 'm'], blue: ['Adults/Male_Adult_08', 'm0', 'm'],
  kurta: ['Adults/Male_Adult_15', 'm204', 'm'], cardigan: ['Adults/Female_Adult_09', 'f009', 'f'], scarf: ['Adults/Female_Adult_06', 'f202', 'f'], abaya: ['Adults/Female_Adult_10', 'f201', 'f'],
};
const moves = (s) => ({
  idle: { file: `${s}_idle_breathe_01`, fps: 6 }, look: { file: 'm_idle_neutral_01', fps: 8 }, talk: { file: 'm_gestic_talk_neutral_01', fps: 10, seconds: 8 },
  walk: { file: `${s}_walk_neutral_01`, fps: 24 }, run: { file: 'm_run_neutral', fps: 30 }, sit: { file: 'm_sit_chair_breathe_01', fps: 4, seconds: 6 }, wave: { file: 'm_wave_01', fps: 12 },
  // Hands on a wheel, and on handlebars with the feet on the pegs: metres to the side, up and forward from the hips
  drive: { file: 'm_sit_chair_breathe_01', fps: 1, still: true, hands: [0.17, 0.34, 0.4] }, ride: { file: 'm_sit_chair_breathe_01', fps: 1, still: true, hands: [0.3, 0.3, 0.52], feet: [0.17, -0.42, 0.12] },
});
const three = path.join(here, 'node_modules/three');
const server = http.createServer(async (q, s) => {
  const url = decodeURIComponent(q.url.split('?')[0]);
  const file = url === '/' ? path.join(here, 'people.html') : url.startsWith('/three/') ? path.join(three, url.slice(7)) : path.join(cache, path.normalize(url.slice(7)));
  try { const body = await readFile(file); s.setHeader('content-type', file.endsWith('.js') ? 'text/javascript' : file.endsWith('.html') ? 'text/html' : 'application/octet-stream'); s.end(body); } catch { s.statusCode = 404; s.end(); }
});
await new Promise((r) => server.listen(0, '127.0.0.1', r));
const box = path.join(cache, 'rocketbox');
await mkdir(box, { recursive: true });
await mkdir(out, { recursive: true });
async function need(name, url) {
  if (existsSync(path.join(box, name))) return;
  const r = await fetch(SOURCE + url, { headers: { 'User-Agent': 'asset-fetch/1.0' } });
  if (!r.ok) throw new Error(`${r.status} for ${url}`);
  await writeFile(path.join(box, name), Buffer.from(await r.arrayBuffer()));
}
for (const s of ['m', 'f']) for (const { file } of Object.values(moves(s))) await need(`${file}.max.fbx`, `Animations/all_animations_max_motextr_${/walk|run/.test(file) ? 'xy' : 'static'}/${file}.max.fbx`);
await Promise.all([MeshoptEncoder.ready, MeshoptSimplifier.ready]);
const browser = await chromium.launch({ channel: 'chrome' });
const page = await browser.newPage();
page.on('pageerror', (e) => console.error(e.message));
await page.goto(`http://127.0.0.1:${server.address().port}/`);
await page.waitForFunction(() => window.ready);

const chunks = [], people = [];
let size = 0;
const add = (typed) => { const b = Buffer.from(typed.buffer, typed.byteOffset, typed.byteLength), at = size; const pad = (4 - (b.length % 4)) % 4; chunks.push(b, Buffer.alloc(pad)); size += b.length + pad; return at; };
let shared;
for (const [id, [folder, , sex]] of Object.entries(PEOPLE)) {
  const file = folder.split('/')[1];
  await need(`${file}.fbx`, `Avatars/${folder}/Export/${file}.fbx`);
  const d = await page.evaluate(([f, c]) => window.person(f, c), [file, moves(sex)]);
  const bytes = (k) => Buffer.from(d[k], 'base64'), f32 = (k) => { const b = bytes(k); return new Float32Array(b.buffer.slice(b.byteOffset, b.byteOffset + b.length)); };
  const pos = f32('position'), nor = f32('normal'), uv = f32('uv'), joint = bytes('joint'), weight = bytes('weight');
  // Join corners that are the same, then make two simpler copies for people further away.
  const seen = new Map(), index = new Uint32Array(d.n), keep = [];
  for (let i = 0; i < d.n; i++) {
    const key = [...pos.subarray(i * 3, i * 3 + 3), ...uv.subarray(i * 2, i * 2 + 2), ...[0, 1, 2].map((k) => Math.round(nor[i * 3 + k] * 20))].map((v) => Math.round(v * 8192)).join();
    if (!seen.has(key)) { seen.set(key, keep.length); keep.push(i); }
    index[i] = seen.get(key);
  }
  const n = keep.length, p32 = Float32Array.from(keep.flatMap((i) => [...pos.subarray(i * 3, i * 3 + 3)]));
  const P = new Int16Array(n * 4), N = new Int8Array(n * 4), U = new Uint16Array(n * 2), J = new Uint8Array(n * 4), W = new Uint8Array(n * 4);
  keep.forEach((i, o) => {
    for (let k = 0; k < 3; k++) { P[o * 4 + k] = Math.round(pos[i * 3 + k] * 12000); N[o * 4 + k] = Math.round(nor[i * 3 + k] * 127); }
    for (let k = 0; k < 2; k++) U[o * 2 + k] = Math.round(uv[i * 2 + k] * 65535);
    for (let k = 0; k < 4; k++) { J[o * 4 + k] = joint[i * 4 + k]; W[o * 4 + k] = weight[i * 4 + k]; }
  });
  const levels = [index, ...[2400, 700].map((t) => MeshoptSimplifier.simplifySloppy && t < 900 ? MeshoptSimplifier.simplify(index, p32, 3, t * 3, 0.08, ['Permissive'])[0] : MeshoptSimplifier.simplify(index, p32, 3, t * 3, 0.04)[0])];
  const frames = f32('frames');
  const half = new Uint16Array(frames.length);
  for (let i = 0; i < frames.length; i++) half[i] = toHalf(frames[i]);
  people.push({ id, name: file, sex, vertices: n, position: add(P), normal: add(N), uv: add(U), joint: add(J), weight: add(W), levels: levels.map((l) => ({ at: add(Uint16Array.from(l)), count: l.length })), frames: add(half), clips: d.table });
  shared ??= { bones: d.bones };
  if (n > 65535) throw new Error('too many corners');
  await sharp(Buffer.from(d.picture.split(',')[1], 'base64')).webp({ quality: 84, alphaQuality: 80 }).toFile(path.join(out, `${id}.webp`));
  console.log(id, n, levels.map((l) => l.length / 3), JSON.stringify(d.table.walk), Object.values(d.table).reduce((s, c) => s + c.count, 0));
}
function toHalf(v) {
  const f = new Float32Array([v]), x = new Uint32Array(f.buffer)[0], s = (x >>> 16) & 0x8000, e = ((x >>> 23) & 255) - 112, m = x & 0x7fffff;
  if (e <= 0) return e < -10 ? s : s | (((m | 0x800000) >> (1 - e)) + 0x1000 >> 13);
  return s | (Math.min(30, e) << 10) | (m >> 13);
}
await writeFile(path.join(out, 'people.bin'), Buffer.concat(chunks));
await writeFile(path.join(out, 'people.json'), JSON.stringify({ license: 'MIT, Microsoft Rocketbox Avatar Library, Copyright (c) Microsoft Corporation', page: 'https://github.com/microsoft/Microsoft-Rocketbox', scale: 1 / 12000, ...shared, people }));
await browser.close();
server.close();
console.log((size / 1e6).toFixed(1), 'MB');
