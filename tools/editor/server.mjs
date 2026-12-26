// Local editor for single-building corrections. It listens on this computer only and never changes downloaded map data.
import { createServer } from 'node:http';
import { readFile, readdir, rename, writeFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import path from 'node:path';

const HERE = path.dirname(fileURLToPath(import.meta.url)), ROOT = path.resolve(HERE, '../..');
const MAP = process.env.MAP ?? 'hyd-bridge', PORT = Number(process.env.PORT ?? 5195);
const built = path.join(ROOT, 'apps/web/public/maps', MAP), source = path.join(ROOT, 'maps', MAP);
const files = { buildings: path.join(source, 'buildings.json'), flags: path.join(source, 'flags.json') };
const json = async (file, fallback) => {
  try {
    return JSON.parse(await readFile(file, 'utf8'));
  } catch (error) {
    if (error.code === 'ENOENT' && fallback !== undefined) return fallback;
    throw error;
  }
};

const styles = await json(path.join(ROOT, 'apps/web/src/visual/styles.json'));
const FACADES = ['grid', 'fins', 'cores', 'ribbon', 'sheer', 'box'];
const manifest = await json(path.join(built, 'manifest.json')).catch(() => {
  console.error('Build the map first: pnpm map:build');
  process.exit(1);
});

async function city() {
  const buildings = [];
  for (const name of (await readdir(built)).filter((f) => f.startsWith('dress-'))) {
    for (const b of (await json(path.join(built, name))).buildings) buildings.push({ id: b.id, ring: b.ring, h: b.h, kind: b.kind, name: b.name ?? null, from: b.from, landmark: b.landmark ?? null });
  }
  const roads = await json(path.join(built, 'graph.json'));
  const { files: photos = [] } = await json(path.join(ROOT, 'maps/west-hyderabad/.cache/photos.json'), {});
  // Close enough for listing photographs near a building: metres from the origin, turned by the grid's angle to true north.
  const { lon, lat } = manifest.origin, turn = ((lon - 81) * Math.PI) / 180 * Math.sin((lat * Math.PI) / 180);
  const local = (p) => {
    const e = (p.lon - lon) * 111320 * Math.cos((lat * Math.PI) / 180), n = (p.lat - lat) * 110680;
    return [Math.round(e * Math.cos(turn) + n * Math.sin(turn)), Math.round(e * Math.sin(turn) - n * Math.cos(turn))];
  };
  return {
    origin: manifest.origin, kinds: Object.keys(styles), facades: FACADES, buildings,
    roads: roads.edges.map((e) => ({ way: e.way, name: e.name, class: e.class, width: e.width, oneway: e.oneway, points: e.points.map((p) => [p[0], p[2]]) })),
    photos: photos.map((p) => ({ title: p.title.replace(/^File:/, ''), licence: p.licence, author: p.author, taken: p.taken, at: local(p), sort: sortOf(p.title) })),
    corrections: await json(files.buildings, { buildings: {} }), flags: await json(files.flags, { flags: [] }),
  };
}

/** A first guess from the title alone. A person decides what a photograph shows. */
function sortOf(title) {
  const t = title.toLowerCase();
  for (const [word, sort] of [['flyover|bridge', 'flyover'], ['metro|station', 'station'], ['junction|circle|cross', 'junction'], ['interior|inside|food|dish|biryani', 'inside'], ['tree|flower|plant|bird|garden|park', 'nature'], ['road|street|view', 'street'], ['tower|building|mall|hotel|hospital|office|campus|school|college', 'building']]) if (new RegExp(`\\b(${word})`).test(t)) return sort;
  return 'unsorted';
}

const text = (v, max) => (typeof v === 'string' && v.trim() ? v.trim().slice(0, max) : undefined);
const within = (v, low, high) => (typeof v === 'number' && v >= low && v <= high ? v : undefined);
/** Keeps only fields the map build understands. */
function clean(fix) {
  const colour = (v) => (/^#[0-9a-f]{6}$/i.test(v ?? '') ? v : undefined), one = (v, all) => (all.includes(v) ? v : undefined);
  const references = (Array.isArray(fix.references) ? fix.references : []).slice(0, 12).flatMap((r) => (text(r?.title, 300) && /^https:\/\//.test(r?.url ?? '') ? [{ title: text(r.title, 300), url: r.url.slice(0, 600), author: text(r.author, 160) ?? 'not stated', license: text(r.license, 60) ?? 'not stated' }] : []));
  const out = {
    kind: one(fix.kind, Object.keys(styles)), height: within(fix.height, 2, 400), floors: Number.isInteger(fix.floors) ? within(fix.floors, 1, 100) : undefined,
    wall: colour(fix.wall), glass: colour(fix.glass), facade: one(fix.facade, FACADES), why: text(fix.why, 400), heightFrom: text(fix.heightFrom, 400), references: references.length ? references : undefined,
  };
  return Object.fromEntries(Object.entries(out).filter(([, v]) => v !== undefined));
}
async function save(file, data) {
  await writeFile(`${file}.new`, `${JSON.stringify(data, null, 2)}\n`);
  await rename(`${file}.new`, file);
}

const hosts = new Set([`localhost:${PORT}`, `127.0.0.1:${PORT}`]);
createServer(async (request, response) => {
  const reply = (code, body, type = 'application/json') => {
    response.writeHead(code, { 'content-type': `${type}; charset=utf-8`, 'cache-control': 'no-store', 'x-content-type-options': 'nosniff', 'referrer-policy': 'no-referrer' });
    response.end(typeof body === 'string' || Buffer.isBuffer(body) ? body : JSON.stringify(body));
  };
  try {
    // Other websites open in the browser must not be able to reach the files through this address.
    if (!hosts.has(request.headers.host ?? '')) return reply(403, { error: 'Wrong address' });
    const { pathname } = new URL(request.url, 'http://localhost');
    if (request.method === 'GET' && pathname === '/') return reply(200, await readFile(path.join(HERE, 'index.html')), 'text/html');
    if (request.method === 'GET' && pathname === '/api/city') return reply(200, await city());
    if (request.method === 'PUT' && pathname === '/api/corrections') {
      if (!hosts.has((request.headers.origin ?? '').replace(/^http:\/\//, '')) || request.headers['content-type'] !== 'application/json') return reply(403, { error: 'Refused' });
      let body = '';
      for await (const part of request) if ((body += part).length > 5e6) return reply(413, { error: 'Too large' });
      const data = JSON.parse(body), id = /^(way|relation)\/\d+$|^(google|microsoft)\/[\w-]+$/;
      const before = await json(files.buildings, { buildings: {} });
      const buildings = Object.fromEntries(Object.entries(data.buildings ?? {}).filter(([k]) => id.test(k)).map(([k, v]) => [k, clean(v)]).filter(([, v]) => Object.keys(v).length));
      const flags = (data.flags ?? []).slice(0, 5000).flatMap((f) => (text(f?.note, 400) && Number.isFinite(f.x) && Number.isFinite(f.z) ? [{ x: Math.round(f.x * 10) / 10, z: Math.round(f.z * 10) / 10, note: text(f.note, 400) }] : []));
      await save(files.buildings, { ...before, buildings });
      await save(files.flags, { note: 'Places a person marked as wrong. The map build does not read this file.', flags });
      return reply(200, { saved: Object.keys(buildings).length, flags: flags.length });
    }
    reply(404, { error: 'Not found' });
  } catch (error) {
    console.error(error);
    reply(500, { error: 'The editor failed. See its terminal.' });
  }
}).listen(PORT, '127.0.0.1', () => console.log(`City editor: http://localhost:${PORT}`));
