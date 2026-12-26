import { useEffect, useRef, useState } from 'react';
import type { Probe } from '../game/game';
import { LONG_MS } from '../game/frameLog';

const POLL_MS = 250;
const TOP_MS = 80;

interface Heap { usedJSHeapSize: number; jsHeapSizeLimit: number }
/** Only Chromium browsers tell a page how much memory it uses. */
const heap = () => (performance as unknown as { memory?: Heap }).memory;
const mb = (bytes: number) => Math.round(bytes / 1048576);

function graph(canvas: HTMLCanvasElement, times: number[]): void {
  const g = canvas.getContext('2d')!, { width: w, height: h } = canvas;
  g.clearRect(0, 0, w, h);
  const y = (ms: number) => h - (Math.min(TOP_MS, ms) / TOP_MS) * h;
  const recent = times.slice(-w);
  recent.forEach((ms, i) => {
    g.fillStyle = ms > LONG_MS ? '#ff7d5c' : ms > 34 ? '#f0a04b' : '#9fb8b0';
    g.fillRect(w - recent.length + i, y(ms), 1, h);
  });
  // 60 and 30 frames a second
  g.fillStyle = 'rgb(255 255 255 / 0.45)';
  for (const ms of [16.7, 33.3]) g.fillRect(0, Math.round(y(ms)), w, 1);
}

/** Measurements for whoever works on the game. Nothing here is collected while it is closed, except frame times. */
export function DevPanel({ read, renderer }: { read: () => Probe | null; renderer: string }) {
  const canvas = useRef<HTMLCanvasElement>(null);
  const [probe, setProbe] = useState<Probe | null>(null);
  useEffect(() => {
    const poll = () => {
      const next = read();
      // The list of long frames is live, so keep a copy.
      setProbe(next && { ...next, long: next.long.slice(0, 4) });
      if (next && canvas.current) graph(canvas.current, next.times);
    };
    poll();
    const timer = setInterval(poll, POLL_MS);
    return () => clearInterval(timer);
  }, [read]);
  const memory = heap(), p = probe, now = performance.now();
  const rows: [string, string | number][] = p ? [
    ['Draw calls', p.drawCalls], ['Triangles', p.triangles.toLocaleString('en')],
    ['Textures', p.textures], ['Geometries', p.geometries],
    ['Tiles loaded', p.tiles], ['Tiles waiting', p.tilesWaiting],
    ['Zones loaded', p.zones], ['Zones preparing', p.zonesPreparing],
    ['Active chunks', p.activeChunks], ['Programs', p.programs],
    ['Resolution', `${p.internal.width}×${p.internal.height}`], ['JS memory', memory ? `${mb(memory.usedJSHeapSize)} MB` : 'not given'],
  ] : [];
  return (
    <aside className="plate dev" aria-label="Developer panel">
      <div className="dev-fps">
        <p><strong className="fps">{p?.fps.toFixed(0) ?? '–'} FPS</strong><span>now</span></p>
        <p><strong>{p?.medianFps.toFixed(0) ?? '–'}</strong><span>median</span></p>
        <p><strong>{p?.lowFps.toFixed(0) ?? '–'}</strong><span>1% low</span></p>
      </div>
      <canvas ref={canvas} width={316} height={36} aria-label="Frame times. The lines mark 60 and 30 frames a second." role="img" />
      <dl>{rows.map(([k, v]) => <div key={k}><dt>{k}</dt><dd>{v}</dd></div>)}</dl>
      <h2>Frames over {LONG_MS} ms</h2>
      {p?.long.length ? (
        <div className="dev-long">{p.long.map((l) => <p key={l.at}><b>{l.ms.toFixed(0)} ms</b> <span>{l.cause}</span> <i>{Math.round((now - l.at) / 1000)} s ago</i></p>)}</div>
      ) : <p className="detail">None since the game started.</p>}
      <p className="detail renderer">{renderer}</p>
    </aside>
  );
}
