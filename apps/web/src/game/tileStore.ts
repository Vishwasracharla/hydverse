import type { MapManifest, TileEntry } from '@hydverse/sim';

const PARALLEL = 6;
const RETRY_MS = 2000;

/** Fetches tile files nearest first and forgets them when they are far away. */
export class TileStore {
  private readonly entries = new Map<string, TileEntry>();
  private readonly buffers = new Map<string, ArrayBuffer>();
  private readonly active = new Set<string>();
  private readonly retryAt = new Map<string, number>();
  private failures = 0;
  private stopped = false;

  constructor(
    private readonly manifest: MapManifest,
    private readonly base: string,
    private readonly onLoad: (tile: TileEntry, buffer: ArrayBuffer) => void,
    private readonly onEvict: (tile: TileEntry) => void,
    private readonly fetcher: (url: string) => Promise<Response> = (url) => fetch(url),
  ) {
    for (const t of manifest.tiles) this.entries.set(`${t.x},${t.z}`, t);
  }

  get size(): number {
    return this.buffers.size;
  }
  /** Tiles being fetched now */
  get fetching(): number {
    return this.active.size;
  }
  get problem(): string | null {
    return this.failures >= 3 ? 'Part of the map cannot be loaded. Check your connection. Retrying…' : null;
  }

  /** Whether the map holds this tile, loaded or not. */
  has(tx: number, tz: number): boolean {
    return this.entries.has(`${tx},${tz}`);
  }

  get(tx: number, tz: number): { tile: TileEntry; buffer: ArrayBuffer } | null {
    const key = `${tx},${tz}`;
    const buffer = this.buffers.get(key);
    return buffer ? { tile: this.entries.get(key)!, buffer } : null;
  }

  private distance(t: TileEntry, x: number, z: number): number {
    const s = this.manifest.tileSize;
    return Math.hypot((t.x + 0.5) * s - x, (t.z + 0.5) * s - z);
  }

  /** Points are where the player is and where they will soon be. */
  update(points: readonly { x: number; z: number }[], keep: number, drop: number, now = performance.now()): void {
    const wanted: [number, string][] = [];
    for (const [key, t] of this.entries) {
      const d = Math.min(...points.map((p) => this.distance(t, p.x, p.z)));
      if (this.buffers.has(key)) {
        if (d > drop) {
          this.buffers.delete(key);
          this.onEvict(t);
        }
      } else if (d < keep && !this.active.has(key) && (this.retryAt.get(key) ?? 0) <= now) {
        wanted.push([d, key]);
      }
    }
    for (const [, key] of wanted.sort((a, b) => a[0] - b[0]).slice(0, Math.max(0, PARALLEL - this.active.size))) {
      // Failures are counted and retried, so the rejection itself needs no handling.
      this.load(key).catch(() => {});
    }
  }

  async load(key: string): Promise<void> {
    const tile = this.entries.get(key);
    if (!tile || this.buffers.has(key) || this.active.has(key)) return;
    this.active.add(key);
    try {
      const response = await this.fetcher(`${this.base}${tile.file}?v=${this.manifest.mapHash.slice(0, 12)}`);
      if (!response.ok) throw new Error(`Map file ${tile.file} is missing (${response.status}).`);
      const buffer = await response.arrayBuffer();
      if (buffer.byteLength !== tile.bytes) throw new Error(`Map file ${tile.file} is incomplete. Reload the page.`);
      if (this.stopped) return;
      this.failures = 0;
      this.retryAt.delete(key);
      this.buffers.set(key, buffer);
      this.onLoad(tile, buffer);
    } catch (error) {
      this.failures++;
      this.retryAt.set(key, performance.now() + RETRY_MS);
      throw error;
    } finally {
      this.active.delete(key);
    }
  }

  /** Loads the tiles around a point and rejects if any fails. */
  async preload(x: number, z: number, radius: number, onStep?: (done: number, total: number) => void): Promise<void> {
    const wanted = [...this.entries].filter(([, t]) => this.distance(t, x, z) < radius);
    let done = 0;
    await Promise.all(wanted.map(([key]) => this.load(key).then(() => onStep?.(++done, wanted.length))));
  }

  dispose(): void {
    this.stopped = true;
    this.buffers.clear();
  }
}
