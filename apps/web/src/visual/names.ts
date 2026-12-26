import type { Footprint } from './buildings';
import type { Station } from './landmarks';

export interface NamePlace { uv: readonly [number, number, number, number]; /** Width divided by height */ aspect: number }

const W = 2048, COLUMNS = 2, ROWS = 36, ROW = 56;

/**
 * Plain name boards from the names in the map source. They are set in one neutral type.
 * They are not copies of any company's logo.
 */
export function nameSheet(buildings: readonly Footprint[], stations: readonly Station[]): { place(id: string): NamePlace | null; bitmap(): ImageBitmap | null } {
  const area = (r: readonly (readonly [number, number])[]) => Math.abs(r.reduce((a, [x, z], i) => { const [p, q] = r[(i + 1) % r.length]!; return a + x * q - p * z; }, 0));
  const seen = new Set<string>();
  const wanted: { id: string; text: string; tone: string; ink?: string }[] = [
    ...stations.map((s) => ({ id: `station:${s.name}`, text: [s.name, s.te].filter(Boolean).join('  '), tone: '#0d3b66' })),
    ...buildings.filter((b) => b.landmark === 'inorbit-mall').flatMap((b) => [{ id: `${b.id}:pylon`, text: 'Inorbit', tone: '#1d418f', ink: '#f2c230' }, { id: b.id, text: [b.name, b.te].filter(Boolean).join('  '), tone: '#20262c' }]),
    ...buildings.filter((b) => b.name && !b.landmark && !seen.has(b.id) && seen.add(b.id)).sort((a, b) => area(b.ring) - area(a.ring))
      .map((b) => ({ id: b.id, text: [b.name, b.te].filter(Boolean).join('  '), tone: ['#1d2b36', '#4a1f1a', '#12403a', '#26324f'][b.seed % 4]! })),
  ].slice(0, COLUMNS * ROWS);
  if (!wanted.length) return { place: () => null, bitmap: () => null };
  // As tall as the names need, so a zone with few names costs little memory.
  const rows = Math.ceil(wanted.length / COLUMNS), H = Math.min(2048, 2 ** Math.ceil(Math.log2(rows * ROW)));
  const canvas = new OffscreenCanvas(W, H);
  const g = canvas.getContext('2d')!;
  const [cw, ch] = [W / COLUMNS, ROW];
  const places = new Map<string, NamePlace>();
  g.textBaseline = 'middle';
  wanted.forEach(({ id, text, tone, ink }, i) => {
    const [x, y] = [(i % COLUMNS) * cw, Math.floor(i / COLUMNS) * ch];
    g.font = '600 36px "Noto Sans", "Noto Sans Telugu", "Segoe UI", "Nirmala UI", sans-serif';
    const width = Math.min(cw - 4, g.measureText(text).width + 36);
    g.fillStyle = tone;
    g.fillRect(x, y, width, ch - 2);
    g.fillStyle = ink ?? '#f6f3ea';
    g.fillText(text, x + 18, y + ch / 2, width - 36);
    places.set(id, { uv: [(x + 1) / W, (y + ch - 3) / H, (x + width - 1) / W, (y + 1) / H], aspect: width / (ch - 2) });
  });
  return { place: (id) => places.get(id) ?? null, bitmap: () => canvas.transferToImageBitmap() };
}
