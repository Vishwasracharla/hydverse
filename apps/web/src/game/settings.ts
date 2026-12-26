export interface GraphicsSettings {
  /** Internal resolution ceiling. */
  resolution: '1280x720' | '960x540';
  /** 0.5 to 1, applied after the ceiling. */
  renderScale: number;
  /** Metres around the car in which scenery tiles are drawn. */
  drawDistance: 300 | 600;
  materials: 'lit' | 'flat';
}

export const LOW_PRESET: GraphicsSettings = {
  resolution: '1280x720',
  renderScale: 1,
  drawDistance: 600,
  materials: 'lit',
};

export interface BenchPlan {
  warmupSeconds: number;
  durationSeconds: number;
}
export const STANDARD_BENCH: BenchPlan = { warmupSeconds: 15, durationSeconds: 90 };

/** Drawing buffer size: pixel ratio capped at 1, fitted inside the ceiling, aspect preserved. */
export function internalSize(cssWidth: number, cssHeight: number, dpr: number, s: GraphicsSettings) {
  const [maxW, maxH] = s.resolution.split('x').map(Number) as [number, number];
  const ratio = Math.min(1, dpr);
  const w = cssWidth * ratio;
  const h = cssHeight * ratio;
  const fit = Math.min(1, maxW / w, maxH / h) * s.renderScale;
  return { width: Math.max(1, Math.floor(w * fit)), height: Math.max(1, Math.floor(h * fit)) };
}

/** URL options let the bench script vary one setting at a time. */
export interface UrlOptions {
  scene: 'bridge' | 'synthetic';
  /** Where the bridge drive starts, in metres along the loop. */
  startMetres: number;
  /** A named test route in the map */
  route: string;
  vehicle: 'car' | 'bike';
  /** Room code from an invite link */
  join: string | null;
  /** Exposes a memory probe on window for the streaming test. */
  debug: boolean;
  settings: GraphicsSettings;
  autoBench: boolean;
  plan: BenchPlan;
}

export function parseUrl(search: string): UrlOptions {
  const q = new URLSearchParams(search);
  const seconds = (key: string, fallback: number) => {
    const v = Number(q.get(key) ?? fallback);
    return Number.isFinite(v) && v > 0 && v <= 600 ? v : fallback;
  };
  const scale = Number(q.get('scale') ?? 1);
  const start = Number(q.get('start') ?? 0);
  return {
    scene: q.get('scene') === 'synthetic' ? 'synthetic' : 'bridge',
    vehicle: q.get('vehicle') === 'bike' ? 'bike' : 'car',
    join: q.get('join'),
    debug: q.has('debug'),
    route: q.get('route') ?? 'loop',
    startMetres: start >= 0 && start < 100000 ? start : 0,
    settings: {
      resolution: q.get('resolution') === '960x540' ? '960x540' : '1280x720',
      renderScale: scale >= 0.5 && scale <= 1 ? scale : 1,
      drawDistance: q.get('distance') === '300' ? 300 : 600,
      materials: q.get('materials') === 'flat' ? 'flat' : 'lit',
    },
    autoBench: q.has('bench'),
    plan: {
      warmupSeconds: seconds('warmup', STANDARD_BENCH.warmupSeconds),
      durationSeconds: seconds('duration', STANDARD_BENCH.durationSeconds),
    },
  };
}
