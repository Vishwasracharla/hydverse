import { useEffect, useRef } from 'react';
import type { Ride } from '@hydverse/protocol';
import type { MapView } from '../game/game';
import type { World } from '../game/world';

/** Largest side of the base drawing in pixels */
const BASE = 4096;
const MAJOR = /^(primary|secondary|tertiary)/;

/** North-up drawing of the same road data the car drives on. */
function drawBase(world: World): HTMLCanvasElement {
  const { minX, maxX, minZ, maxZ } = world.provider.bounds;
  const canvas = document.createElement('canvas');
  const scale = Math.min(0.75, BASE / Math.max(maxX - minX, maxZ - minZ));
  canvas.width = (maxX - minX) * scale;
  canvas.height = (maxZ - minZ) * scale;
  const g = canvas.getContext('2d')!;
  g.fillStyle = '#1b2429';
  g.fillRect(0, 0, canvas.width, canvas.height);
  g.scale(scale, scale);
  g.translate(-minX, -minZ);
  // Only the built area gets a ground colour.
  g.fillStyle = '#26302f';
  const { has, tileSize: s } = world.provider;
  for (let x = minX; x < maxX; x += s) for (let z = minZ; z < maxZ; z += s) if (!has || has(x / s, z / s)) g.fillRect(x, z, s + 1, s + 1);
  g.lineJoin = g.lineCap = 'round';
  g.fillStyle = '#3f7488';
  for (const ring of world.graph.water) {
    g.beginPath();
    for (const [x, z] of ring) g.lineTo(x, z);
    g.fill();
  }
  const stroke = (pick: (e: World['graph']['edges'][number]) => boolean, color: string, extra: number) => {
    g.strokeStyle = color;
    for (const e of world.graph.edges) {
      if (!pick(e)) continue;
      g.lineWidth = e.width + extra;
      g.beginPath();
      for (const [x, , z] of e.points) g.lineTo(x, z);
      g.stroke();
    }
  };
  const under = (e: World['graph']['edges'][number]) => e.points.some((p) => p[1] < -1);
  const high = (e: World['graph']['edges'][number]) => e.points.some((p) => p[1] > 1);
  stroke(under, '#7f9aa3', 0);
  stroke((e) => !high(e) && !under(e) && !MAJOR.test(e.class), '#6d7876', 0);
  stroke((e) => !high(e) && !under(e) && MAJOR.test(e.class), '#a9b2ad', 2);
  stroke(high, '#141b1f', 7);
  stroke(high, '#f0c98b', 1);
  g.strokeStyle = '#7cc4f5';
  g.lineWidth = 5;
  for (const line of world.graph.rail ?? []) {
    g.beginPath();
    for (const [x, z] of line) g.lineTo(x, z);
    g.stroke();
  }
  g.fillStyle = '#e0672f';
  for (const c of world.graph.cuts) g.fillRect(c.x - 7, c.z - 7, 14, 14);
  return canvas;
}

function marker(g: CanvasRenderingContext2D, x: number, y: number, label: string, color: string) {
  g.fillStyle = color;
  g.beginPath();
  g.arc(x, y, 8, 0, Math.PI * 2);
  g.fill();
  g.fillStyle = '#141b1f';
  g.font = '700 11px system-ui, sans-serif';
  g.textAlign = 'center';
  g.textBaseline = 'middle';
  g.fillText(label, x, y + 0.5);
}

/** mini shows 440 m around the player. full shows the whole district. */
export function MapCanvas({ world, view, full, ride = null, onPick }: {
  world: World; view: () => MapView | null; full: boolean; ride?: Ride | null; onPick?: (at: { x: number; z: number }) => void;
}) {
  const ref = useRef<HTMLCanvasElement>(null);
  const stop = useRef(ride);
  stop.current = ride;
  useEffect(() => {
    const canvas = ref.current!;
    const base = drawBase(world);
    const { minX, maxX, minZ, maxZ } = world.provider.bounds;
    const draw = () => {
      const now = view();
      if (!now) return;
      const w = canvas.clientWidth;
      const h = canvas.clientHeight;
      if (canvas.width !== w || canvas.height !== h) {
        canvas.width = w;
        canvas.height = h;
      }
      const g = canvas.getContext('2d')!;
      const scale = full ? Math.min(w / (maxX - minX), h / (maxZ - minZ)) : w / 440;
      const cx = full ? (minX + maxX) / 2 : now.x;
      const cz = full ? (minZ + maxZ) / 2 : now.z;
      const at = (x: number, z: number) => [w / 2 + (x - cx) * scale, h / 2 + (z - cz) * scale] as const;
      g.fillStyle = '#1b2429';
      g.fillRect(0, 0, w, h);
      const [ox, oy] = at(minX, minZ);
      g.drawImage(base, ox, oy, (maxX - minX) * scale, (maxZ - minZ) * scale);
      if (full) {
        g.font = '600 12px system-ui, sans-serif';
        g.textAlign = 'left';
        g.textBaseline = 'middle';
        g.strokeStyle = '#141b1f';
        g.lineWidth = 3;
        const named = [
          ...(world.graph.stations ?? []).map((s) => ({ ...s, color: '#7cc4f5' })),
          ...(world.graph.places ?? []).map((s) => ({ ...s, color: '#f0c98b' })),
        ];
        for (const s of named) {
          const [sx, sy] = at(s.x, s.z);
          g.fillStyle = s.color;
          g.beginPath();
          g.arc(sx, sy, 4, 0, Math.PI * 2);
          g.fill();
          g.strokeText(s.name, sx + 8, sy);
          g.fillStyle = '#e9f4fb';
          g.fillText(s.name, sx + 8, sy);
        }
      }
      const pin = (x: number, z: number, label: string, color: string) => {
        const [px, py] = at(x, z);
        // Things off the minimap sit on its edge, in their direction.
        marker(g, Math.min(w - 10, Math.max(10, px)), Math.min(h - 10, Math.max(10, py)), label, color);
      };
      if (world.meetingPoint) pin(world.meetingPoint.x, world.meetingPoint.z, 'M', '#f0a04b');
      if (stop.current) pin(stop.current.x, stop.current.z, 'D', '#f07a4b');
      for (const v of now.vehicles) if (!v.mine) pin(v.x, v.z, v.kind === 'car' ? 'C' : 'B', '#e9e4d6');
      for (const f of now.friends) pin(f.x, f.z, f.initial, '#7cc4f5');
      const [px, py] = at(now.x, now.z);
      g.save();
      g.translate(px, py);
      g.rotate(now.heading);
      g.fillStyle = '#ffffff';
      g.strokeStyle = '#141b1f';
      g.lineWidth = 2;
      g.beginPath();
      g.moveTo(0, -10);
      g.lineTo(7, 8);
      g.lineTo(0, 4);
      g.lineTo(-7, 8);
      g.closePath();
      g.stroke();
      g.fill();
      g.restore();
    };
    draw();
    const timer = setInterval(draw, full ? 200 : 66);
    return () => clearInterval(timer);
  }, [world, view, full]);
  const pick = (e: React.MouseEvent<HTMLCanvasElement>) => {
    const { minX, maxX, minZ, maxZ } = world.provider.bounds;
    const { clientWidth: w, clientHeight: h } = e.currentTarget;
    const scale = Math.min(w / (maxX - minX), h / (maxZ - minZ));
    onPick!({ x: (minX + maxX) / 2 + (e.nativeEvent.offsetX - w / 2) / scale, z: (minZ + maxZ) / 2 + (e.nativeEvent.offsetY - h / 2) / scale });
  };
  return <canvas ref={ref} onClick={onPick && pick} className={`${full ? 'map-full' : 'map-mini'}${onPick ? ' pickable' : ''}`} aria-label={full ? 'District map, north up' : 'Minimap, north up'} />;
}
