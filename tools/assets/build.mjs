// Downloads the models, textures and skies listed in assets.json and writes game-ready copies to apps/web/public/assets.
// Needs `toktx` from KTX-Software (set TOKTX to its path) and installed Chrome. Usage: pnpm assets:build [id ...]
import { execFile } from 'node:child_process';
import { existsSync } from 'node:fs';
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { promisify } from 'node:util';
import { Document, NodeIO } from '@gltf-transform/core';
import { ALL_EXTENSIONS, EXTMeshoptCompression, KHRTextureBasisu } from '@gltf-transform/extensions';
import { dedup, dequantize, joinPrimitives, metalRough, prune, quantize, reorder, simplify, transformPrimitive, weld } from '@gltf-transform/functions';
import { MeshoptDecoder, MeshoptEncoder, MeshoptSimplifier } from 'meshoptimizer';
import sharp from 'sharp';
import { copyDecoder } from './decoder.mjs';

const here = path.dirname(fileURLToPath(import.meta.url));
const cache = path.join(here, '.cache');
const out = path.resolve(here, '../../apps/web/public/assets');
const TOKTX = process.env.TOKTX ?? 'toktx';
const run = promisify(execFile);
const list = JSON.parse(await readFile(path.join(here, 'assets.json'), 'utf8'));
const wanted = process.argv.slice(2);
const chosen = (id) => !wanted.length || wanted.includes(id);
const missing = [];

async function fetchTo(url, file) {
  if (existsSync(file)) return file;
  await mkdir(path.dirname(file), { recursive: true });
  const r = await fetch(url, { headers: { 'User-Agent': 'asset-fetch/1.0' } });
  if (!r.ok) throw new Error(`${r.status} for ${url}`);
  await writeFile(file, Buffer.from(await r.arrayBuffer()));
  return file;
}
const haven = async (id) => JSON.parse(await readFile(await fetchTo(`https://api.polyhaven.com/files/${id}`, path.join(cache, id, 'files.json')), 'utf8'));

async function sourceOf(id, spec) {
  if (spec.download) return fetchTo(spec.download, path.join(cache, id, `${id}.glb`));
  const { gltf } = (await haven(spec.asset)).gltf['1k'];
  for (const [name, f] of Object.entries(gltf.include)) await fetchTo(f.url, path.join(cache, spec.asset, name));
  return fetchTo(gltf.url, path.join(cache, spec.asset, `${spec.asset}.gltf`));
}

const temp = await mkdtemp(path.join(os.tmpdir(), 'assets-'));
let serial = 0;
/** GPU-compressed copy. Normal maps keep more detail than colour. */
async function ktx(image, { size, kind }) {
  const base = path.join(temp, String(serial++));
  const meta = await sharp(image).metadata();
  const fit = (v) => Math.max(4, Math.min(size, 2 ** Math.round(Math.log2(v))));
  await sharp(image).resize(fit(meta.width), fit(meta.height), { fit: 'fill' }).png().toFile(`${base}.png`);
  const encode = kind === 'normal' ? ['--encode', 'uastc', '--uastc_quality', '1', '--uastc_rdo_l', '1.5', '--zcmp', '18'] : ['--encode', 'etc1s', '--clevel', '2', '--qlevel', '190'];
  await run(TOKTX, ['--t2', '--genmipmap', '--assign_oetf', kind === 'colour' ? 'srgb' : 'linear', '--assign_primaries', kind === 'colour' ? 'bt709' : 'none', ...encode, `${base}.ktx2`, `${base}.png`]);
  return readFile(`${base}.ktx2`);
}

/** Spreads leaf colour into the clear pixels, so edges do not turn dark at a distance. */
async function bleed(dataUrl) {
  const { data, info } = await sharp(Buffer.from(dataUrl.split(',')[1], 'base64')).ensureAlpha().raw().toBuffer({ resolveWithObject: true });
  const sum = [0, 0, 0];
  let n = 0;
  for (let i = 0; i < data.length; i += 4) if (data[i + 3] > 200) { sum[0] += data[i]; sum[1] += data[i + 1]; sum[2] += data[i + 2]; n++; }
  for (let i = 0; i < data.length; i += 4) {
    const a = data[i + 3] / 255;
    for (let k = 0; k < 3; k++) data[i + k] = a > 0.02 ? Math.min(255, data[i + k]) * (a > 0.5 ? 1 : a) + (a > 0.5 ? 0 : (1 - a) * sum[k] / n) : sum[k] / n;
  }
  return sharp(data, { raw: info }).png().toBuffer();
}

const io = new NodeIO().registerExtensions(ALL_EXTENSIONS).registerDependencies({ 'meshopt.decoder': MeshoptDecoder, 'meshopt.encoder': MeshoptEncoder });
await copyDecoder();
await Promise.all([MeshoptDecoder.ready, MeshoptEncoder.ready, MeshoptSimplifier.ready]);

// Pages for baking foliage
let browser, page, server;
async function baker() {
  if (page) return page;
  const { chromium } = await import('@playwright/test');
  const three = path.dirname(path.dirname(fileURLToPath(import.meta.resolve('three'))));
  server = http.createServer(async (q, s) => {
    const url = decodeURIComponent(q.url.split('?')[0]);
    const file = url === '/' ? path.join(here, 'bake.html') : url === '/signs.html' ? path.join(here, 'signs.html') : url.startsWith('/three/') ? path.join(three, url.slice(7)) : path.join(cache, path.normalize(url.slice(7)));
    try {
      const body = await readFile(file);
      s.setHeader('content-type', file.endsWith('.js') ? 'text/javascript' : file.endsWith('.html') ? 'text/html' : 'application/octet-stream');
      s.end(body);
    } catch { s.statusCode = 404; s.end(); }
  });
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  browser = await chromium.launch({ channel: 'chrome', args: ['--use-angle=vulkan', '--enable-features=Vulkan', '--disable-vulkan-surface', '--ignore-gpu-blocklist'] });
  page = await browser.newPage();
  await page.goto(`http://127.0.0.1:${server.address().port}/`);
  await page.waitForFunction(() => window.ready);
  return page;
}

/** Which named part a mesh joins, for models with moving parts. */
const GROUPS = {
  car(node) {
    for (let n = node; n; n = n.getParentNode?.()) {
      const m = /^Wheel(Front|Rear)([LR])/.exec(n.getName());
      if (m) return /BrakePad/.test(node.getName()) ? `hub${m[1]}${m[2]}` : `wheel${m[1]}${m[2]}`;
    }
    return 'body';
  },
};
/** Cars in the generic pack are told apart by where they stand on the display disc. */
const trafficName = (node) => /^(Compact|Coupe|Hatchback|minivan|Offroad|Sedan|SUV|Pickup|Van|Sport|Muscle|Wagon)\b/i.exec(node.getName())?.[1].toLowerCase();

function bounds(prims) {
  const min = [Infinity, Infinity, Infinity], max = [-Infinity, -Infinity, -Infinity], v = [];
  for (const p of prims) {
    const a = p.getAttribute('POSITION');
    for (let i = 0; i < a.getCount(); i++) a.getElement(i, v).forEach((x, k) => { min[k] = Math.min(min[k], x); max[k] = Math.max(max[k], x); });
  }
  return { min, max };
}
const count = (p) => (p.getIndices()?.getCount() ?? p.getAttribute('POSITION').getCount()) / 3;

async function model(id, spec) {
  const file = await sourceOf(id, spec);
  const doc = await io.read(file);
  await doc.transform(metalRough(), dequantize(), dedup());
  const scene = doc.getRoot().listScenes()[0];
  const parts = new Map();
  const drop = spec.drop && new RegExp(spec.drop), leaf = spec.foliage && new RegExp(spec.foliage);
  let first = null;
  const nodes = [];
  scene.traverse((n) => n.getMesh() && nodes.push(n));
  const wheels = [];
  for (const n of nodes) {
    const name = n.getName();
    if (spec.first) { first ??= n; if (n !== first) continue; }
    let group = GROUPS[spec.groups]?.(n) ?? 'body';
    if (spec.groups === 'traffic') {
      group = trafficName(n);
      if (!group) { if (/^Wheel/.test(name)) wheels.push(n); else if (!/disc|circle|plane|cylinder|floor/i.test(name)) console.log('  unused', name); continue; }
    }
    for (const p of n.getMesh().listPrimitives()) {
      const material = p.getMaterial()?.getName() ?? '';
      if (p.getMode() !== 4 || drop?.test(material) || drop?.test(name) || leaf?.test(material)) continue;
      const copy = p.clone();
      for (const s of copy.listSemantics()) {
        copy.setAttribute(s, copy.getAttribute(s).clone());
        if (/TANGENT|COLOR|TEXCOORD_[1-9]|JOINTS|WEIGHTS/.test(s)) copy.setAttribute(s, null);
      }
      if (copy.getIndices()) copy.setIndices(copy.getIndices().clone());
      for (const t of copy.listTargets()) copy.removeTarget(t);
      transformPrimitive(copy, n.getWorldMatrix());
      parts.set(group, [...(parts.get(group) ?? []), copy]);
    }
  }
  if (spec.groups === 'traffic') {
    const centre = (ps) => { const b = bounds(ps); return b.min.map((v, i) => (v + b.max[i]) / 2); };
    const at = [...parts].map(([g, ps]) => [g, centre(ps)]);
    for (const n of wheels) for (const p of n.getMesh().listPrimitives()) {
      const copy = p.clone();
      for (const s of copy.listSemantics()) { copy.setAttribute(s, copy.getAttribute(s).clone()); if (/TANGENT|COLOR|TEXCOORD_[1-9]/.test(s)) copy.setAttribute(s, null); }
      copy.setIndices(copy.getIndices().clone());
      transformPrimitive(copy, n.getWorldMatrix());
      const c = centre([copy]);
      const [g] = at.reduce((a, b) => (Math.hypot(a[1][0] - c[0], a[1][2] - c[2]) < Math.hypot(b[1][0] - c[0], b[1][2] - c[2]) ? a : b));
      parts.get(g).push(copy);
    }
  }
  let foliage = null;
  if (leaf) {
    foliage = await (await baker()).evaluate(([u, s]) => window.bake(u, s), [`/cache/${path.relative(cache, file)}`, spec]);
  }

  // One transform puts the model on the ground, in metres, with its nose to -Z.
  const all = bounds([...parts.values()].flat());
  if (foliage) for (let k = 0; k < 3; k++) { all.min[k] = Math.min(all.min[k], foliage.full[0][k]); all.max[k] = Math.max(all.max[k], foliage.full[1][k]); }
  const size = all.max.map((v, i) => v - all.min[i]);
  const flat = Math.max(size[0], size[2]);
  const scale = spec.scale ?? (spec.height ? spec.height / size[1] : spec.length ? spec.length / flat : spec.width ? spec.width / size[0] : 1);
  const turn = ((spec.turn ?? 0) * Math.PI) / 180, c = Math.cos(turn) * scale, s = Math.sin(turn) * scale;
  const place = (mx, my, mz) => [c, 0, -s, 0, 0, scale, 0, 0, s, 0, c, 0, -(mx * c + mz * s), -my * scale, -(-mx * s + mz * c), 1];
  const matrix = place((all.min[0] + all.max[0]) / 2, all.min[1], (all.min[2] + all.max[2]) / 2);

  for (const n of nodes) n.dispose();
  for (const child of scene.listChildren()) child.dispose();
  for (const a of doc.getRoot().listAnimations()) a.dispose();
  const total = [...parts.values()].flat().reduce((n, p) => n + count(p), 0);
  for (const [name, prims] of parts) {
    let m = matrix;
    if (spec.groups === 'traffic') {
      // Each car turns to face -Z, using its longest direction.
      const pts = [];
      for (const p of prims) { const a = p.getAttribute('POSITION'), v = []; for (let i = 0; i < a.getCount(); i += 7) { a.getElement(i, v); pts.push([v[0], v[2]]); } }
      const mx = pts.reduce((n, p) => n + p[0], 0) / pts.length, mz = pts.reduce((n, p) => n + p[1], 0) / pts.length;
      let xx = 0, xz = 0, zz = 0;
      for (const [x, z] of pts) { xx += (x - mx) ** 2; xz += (x - mx) * (z - mz); zz += (z - mz) ** 2; }
      const a = 0.5 * Math.atan2(2 * xz, xx - zz) + Math.PI / 2, ca = Math.cos(a), sa = Math.sin(a);
      const rot = [ca, 0, -sa, 0, 0, 1, 0, 0, sa, 0, ca, 0, 0, 0, 0, 1];
      for (const p of prims) transformPrimitive(p, rot);
      const b = bounds(prims), k = 1;
      m = [k, 0, 0, 0, 0, k, 0, 0, 0, 0, k, 0, (-(b.min[0] + b.max[0]) / 2) * k, -b.min[1] * k, (-(b.min[2] + b.max[2]) / 2) * k, 1];
    }
    for (const p of prims) transformPrimitive(p, m);
    const node = doc.createNode(name), mesh = doc.createMesh(name);
    if (/^(wheel|hub)/.test(name)) {
      const wheel = bounds(parts.get(name.replace('hub', 'wheel')));
      const mid = wheel.min.map((v, i) => (v + wheel.max[i]) / 2);
      if (name.startsWith('hub')) mid.splice(0, 3, ...node.getTranslation());
      for (const p of prims) transformPrimitive(p, [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, -mid[0], -mid[1], -mid[2], 1]);
      node.setTranslation(mid);
    }
    // One draw per material
    const alike = new Map();
    for (const p of prims) {
      const key = [p.getMaterial()?.getName(), !!p.getIndices(), ...p.listSemantics().sort()].join();
      alike.set(key, [...(alike.get(key) ?? []), p]);
    }
    for (const same of alike.values()) mesh.addPrimitive(same.length > 1 ? joinPrimitives(same) : same[0]);
    scene.addChild(node.setMesh(mesh));
  }
  await doc.transform(prune(), weld());
  if (spec.triangles && total > spec.triangles) {
    // Whole parts share one ratio, so small ones keep their shape.
    await doc.transform(simplify({ simplifier: MeshoptSimplifier, ratio: spec.triangles / total, error: spec.error ?? 0.02 }));
    const left = doc.getRoot().listMeshes().flatMap((m) => m.listPrimitives()).reduce((n, p) => n + count(p), 0);
    if (left > spec.triangles * 1.4) {
      for (const p of doc.getRoot().listMeshes().flatMap((m) => m.listPrimitives())) {
        const index = p.getIndices(), pos = p.getAttribute('POSITION');
        const goal = Math.floor((index.getCount() * spec.triangles) / left / 3) * 3;
        const [next] = MeshoptSimplifier.simplifySloppy(new Uint32Array(index.getArray()), new Float32Array(pos.getArray()), 3, null, goal, 0.2);
        if (next.length) index.setArray(next);
      }
    }
  }
  if (foliage) cards(doc, scene, id, spec, foliage, matrix, await bleed(foliage.atlas), await bleed(foliage.farImage), scale);
  await doc.transform(prune({ keepAttributes: true }));

  // Compressed textures
  const uses = new Map();
  for (const m of doc.getRoot().listMaterials()) {
    m.setExtension('KHR_materials_transmission', null).setExtension('KHR_materials_iridescence', null).setExtension('KHR_materials_volume', null);
    uses.set(m.getBaseColorTexture(), 'colour');
    uses.set(m.getEmissiveTexture(), 'colour');
    uses.set(m.getNormalTexture(), 'normal');
  }
  for (const e of doc.getRoot().listExtensionsUsed()) if (/transmission|iridescence|volume|variants/.test(e.extensionName)) e.dispose();
  await doc.transform(prune({ keepAttributes: true }));
  doc.createExtension(KHRTextureBasisu).setRequired(true);
  await Promise.all(doc.getRoot().listTextures().map(async (t) => {
    const size2 = /-cards|-far/.test(t.getName()) ? 1024 : spec.texture ?? 512;
    t.setImage(await ktx(Buffer.from(t.getImage()), { size: size2, kind: uses.get(t) ?? 'data' })).setMimeType('image/ktx2').setURI('');
  }));
  await doc.transform(reorder({ encoder: MeshoptEncoder }), quantize({ quantizePosition: 14 }));
  doc.createExtension(EXTMeshoptCompression).setRequired(true).setEncoderOptions({ method: EXTMeshoptCompression.EncoderMethod.QUANTIZE });
  await mkdir(path.join(out, 'models'), { recursive: true });
  const bytes = await io.writeBinary(doc);
  await writeFile(path.join(out, 'models', `${id}.glb`), bytes);
  const tris = Object.fromEntries(doc.getRoot().listNodes().filter((n) => n.getMesh()).map((n) => [n.getName(), n.getMesh().listPrimitives().reduce((a, p) => a + count(p), 0)]));
  console.log(id.padEnd(11), `${Math.round(total)} ->`, JSON.stringify(tris), `${Math.round(bytes.length / 1024)} KB`);
}

/** Leaf cards around the crown, and two crossed pictures for distant trees. */
function cards(doc, scene, id, spec, f, matrix, atlas, far, scale) {
  const buffer = doc.getRoot().listBuffers()[0];
  const at = ([x, y, z]) => [matrix[0] * x + matrix[8] * z + matrix[12], matrix[5] * y + matrix[13], matrix[2] * x + matrix[10] * z + matrix[14]];
  let seed = 7;
  const random = () => ((seed = (seed * 16807) % 2147483647) / 2147483647);
  const low = at(f.box[0]), high = at(f.box[1]);
  const heart = low.map((v, i) => (v + high[i]) / 2);
  heart[1] = low[1] + (high[1] - low[1]) * 0.25;
  const build = (name, quads, image, alpha) => {
    const P = [], N = [], U = [], I = [];
    for (const { c, a, b, uv, normal } of quads) {
      const base = P.length / 3;
      for (const [u, v] of [[-1, -1], [1, -1], [1, 1], [-1, 1]]) {
        const p = c.map((x, i) => x + a[i] * u + b[i] * v);
        P.push(...p);
        N.push(...(normal ?? unit(p.map((x, i) => x - heart[i]))));
        U.push(uv[0] + ((u + 1) / 2) * uv[2], uv[1] + ((1 - v) / 2) * uv[3]);
      }
      I.push(base, base + 1, base + 2, base, base + 2, base + 3);
    }
    const accessor = (type, array) => doc.createAccessor().setType(type).setArray(array).setBuffer(buffer);
    const texture = doc.createTexture(`${id}-${name}`).setImage(image).setMimeType('image/png');
    const material = doc.createMaterial(`${name}`).setBaseColorTexture(texture).setAlphaMode('MASK').setAlphaCutoff(alpha).setDoubleSided(true).setRoughnessFactor(0.85).setMetallicFactor(0);
    const p = doc.createPrimitive().setAttribute('POSITION', accessor('VEC3', new Float32Array(P))).setAttribute('NORMAL', accessor('VEC3', new Float32Array(N)))
      .setAttribute('TEXCOORD_0', accessor('VEC2', new Float32Array(U))).setIndices(accessor('SCALAR', new Uint32Array(I))).setMaterial(material);
    scene.addChild(doc.createNode(name).setMesh(doc.createMesh(name).addPrimitive(p)));
  };
  const unit = (v) => { const l = Math.hypot(...v) || 1; return v.map((x) => x / l); };
  const cross = (a, b) => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
  const quads = [];
  for (const { c, w } of f.cells) {
    const p = at(c), r = f.reach * scale * w * 1.12;
    const turn = random() * Math.PI;
    for (let k = 0; k < spec.cards; k++) {
      const yaw = turn + (k * Math.PI) / spec.cards, tilt = (random() - 0.5) * 1.1;
      const a = [Math.cos(yaw), 0, Math.sin(yaw)];
      const n = unit([-Math.sin(yaw) * Math.cos(tilt), Math.sin(tilt), Math.cos(yaw) * Math.cos(tilt)]);
      const b = cross(n, a), pick = Math.floor(random() * 4);
      quads.push({ c: p.map((v) => v + (random() - 0.5) * r * 0.5), a: a.map((v) => v * r), b: b.map((v) => v * r), uv: [(pick % 2) * 0.5, (pick >> 1) * 0.5, 0.5, 0.5] });
    }
  }
  build('cards', quads, atlas, 0.42);
  const m = at(f.far.middle), r = f.far.r * scale;
  build('far', [
    { c: m, a: [r, 0, 0], b: [0, r, 0], uv: [0, 0, 0.5, 1] },
    { c: m, a: [0, 0, -r], b: [0, r, 0], uv: [0.5, 0, 0.5, 1] },
  ], far, 0.4);
}

async function texture(id, spec) {
  const files = await haven(spec.asset);
  await mkdir(path.join(out, 'textures'), { recursive: true });
  for (const [key, suffix, kind] of [['Diffuse', 'colour', 'colour'], ['nor_gl', 'normal', 'normal'], ['arm', 'arm', 'data']]) {
    const image = await fetchTo(files[key]['1k'].jpg.url, path.join(cache, spec.asset, `${suffix}.jpg`));
    await writeFile(path.join(out, 'textures', `${id}-${suffix}.ktx2`), await ktx(image, { size: spec.size, kind }));
  }
  console.log(id, 'texture');
}

/** Reads a Radiance picture and finds the sun in it. */
function sunIn(buffer) {
  const head = buffer.indexOf('\n\n') + 2, end = buffer.indexOf('\n', head);
  const [, h, w] = /-Y (\d+) \+X (\d+)/.exec(buffer.toString('latin1', head, end)).map(Number);
  let i = end + 1, best = [-1, 0, 0];
  for (let y = 0; y < h; y++) {
    const row = new Uint8Array(w * 4);
    i += 4;
    for (let k = 0; k < 4; k++) for (let x = 0; x < w;) {
      const n = buffer[i++];
      if (n > 128) { row.fill(buffer[i++], 0, 0); const v = buffer[i - 1]; for (let j = 0; j < n - 128; j++) row[x++ * 4 + k] = v; }
      else for (let j = 0; j < n; j++) row[x++ * 4 + k] = buffer[i++];
    }
    for (let x = 0; x < w; x++) {
      const v = (row[x * 4] + row[x * 4 + 1] + row[x * 4 + 2]) * 2 ** (row[x * 4 + 3] - 136);
      if (v > best[0]) best = [v, x / w, y / h];
    }
  }
  return { u: best[1], v: best[2], peak: Math.round(best[0]) };
}

async function sky(id, spec) {
  const files = await haven(spec.asset);
  await mkdir(path.join(out, 'skies'), { recursive: true });
  const hdr = await readFile(await fetchTo(files.hdri['1k'].hdr.url, path.join(cache, spec.asset, 'sky.hdr')));
  await writeFile(path.join(out, 'skies', `${id}.hdr`), hdr);
  const image = await fetchTo(files.tonemapped.url, path.join(cache, spec.asset, 'sky.jpg'));
  // Only the part above the horizon is ever seen.
  const top = await sharp(image, { limitInputPixels: false }).resize(4096, 2048).extract({ left: 0, top: 0, width: 4096, height: 1088 }).toBuffer();
  await sharp(top).jpeg({ quality: 86 }).toFile(path.join(out, 'skies', `${id}.jpg`));
  const { data } = await sharp(top).extract({ left: 0, top: 985, width: 4096, height: 24 }).resize(1, 1).raw().toBuffer({ resolveWithObject: true });
  console.log(id, 'sky');
  return { ...sunIn(hdr), horizon: [...data] };
}

const jobs = [
  ...Object.entries(list.models).map(([id, s]) => [id, () => model(id, s)]),
  ...Object.entries(list.textures).map(([id, s]) => [id, () => texture(id, s)]),
];
for (const [id, job] of jobs) {
  if (!chosen(id)) continue;
  try { await job(); } catch (e) { missing.push({ id, reason: e.message }); console.error(`${id} FAILED: ${e.stack}`); }
}
if (chosen('signs')) {
  const sheet = (await baker(), await browser.newPage());
  await sheet.goto(`http://127.0.0.1:${server.address().port}/signs.html`);
  await sheet.waitForFunction(() => window.ready);
  const png = Buffer.from((await sheet.evaluate(() => window.draw())).split(',')[1], 'base64');
  await writeFile(path.join(out, 'textures', 'signs.ktx2'), await ktx(png, { size: 2048, kind: 'colour' }));
  await sharp(png).resize(1024).png().toFile(path.join(cache, 'signs.png'));
  console.log('signs');
}
const skyFile = path.join(out, 'skies', 'skies.json');
const skies = existsSync(skyFile) ? JSON.parse(await readFile(skyFile, 'utf8')) : {};
for (const [id, s] of Object.entries(list.skies)) if (chosen(id)) skies[id] = await sky(id, s);
await mkdir(path.dirname(skyFile), { recursive: true });
await writeFile(skyFile, JSON.stringify(skies, null, 2));

const rows = ['models', 'textures', 'skies'].flatMap((kind) => Object.entries(list[kind]).map(([id, s]) => ({ kind, id, name: s.name ?? s.asset, category: s.category, author: s.author, license: s.license, page: s.page, changes: kind === 'models' ? 'Scaled, simplified, regrouped and compressed' : 'Resized and compressed' })));
// The people come from people.mjs and carry their own licence text.
rows.push({"kind": "people", "id": "people", "name": "Microsoft Rocketbox Avatar Library, 8 characters", "category": "People", "author": "Microsoft Corporation", "license": "MIT", "page": "https://github.com/microsoft/Microsoft-Rocketbox", "changes": "Simplified to three levels of detail, regrouped and compressed; movements resampled", "licenseFile": "people/LICENSE.txt"});
await writeFile(path.join(out, 'licences.json'), JSON.stringify({ assets: rows, missing }, null, 2));
await browser?.close();
server?.close();
await rm(temp, { recursive: true });
if (missing.length) { console.error('Missing assets:', missing); process.exitCode = 1; }
