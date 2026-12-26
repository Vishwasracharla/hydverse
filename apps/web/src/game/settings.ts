import type { TrafficLevel } from '@hydverse/sim';
import type { QualityName } from '../visual/quality';

export const TIMES = { dawn: 'Early morning', morning: 'Morning', noon: 'Midday', afternoon: 'Golden hour', sunset: 'Sunset', dusk: 'Blue hour', night: 'Night', midnight: 'Midnight' } as const;
export type TimeOfDay = keyof typeof TIMES;
export const WEATHERS = { clear: 'Clear', cloudy: 'Partly cloudy', overcast: 'Overcast', rain: 'Light rain', storm: 'Heavy rain', mist: 'Mist' } as const;
export type Weather = keyof typeof WEATHERS;

export interface GraphicsSettings {
  /** Shadows, planting and model detail */
  quality: QualityName;
  time: TimeOfDay;
  weather: Weather;
  /** Lowers the drawing size for a while when frames take too long */
  adaptive: boolean;
  /** Internal resolution ceiling. */
  resolution: '1920x1080' | '1280x720' | '960x540';
  /** 0.5 to 1, applied after the ceiling. */
  renderScale: number;
  /** Metres around the car in which scenery tiles are drawn. */
  drawDistance: 300 | 600 | 900;
  /** 'lit' is the realistic look. 'basic' and 'flat' draw plain colours, for tests and machines without a graphics card. */
  materials: 'lit' | 'basic' | 'flat';
  /** Other vehicles on the road when playing alone */
  traffic: TrafficLevel;
}

const COMMON = { time: 'afternoon', weather: 'clear', adaptive: true, renderScale: 1, materials: 'lit', traffic: 'light' } as const;
export const PRESETS: Record<QualityName, GraphicsSettings> = {
  low: { ...COMMON, quality: 'low', resolution: '960x540', drawDistance: 300 },
  medium: { ...COMMON, quality: 'medium', resolution: '1280x720', drawDistance: 600 },
  high: { ...COMMON, quality: 'high', resolution: '1920x1080', drawDistance: 900 },
};

export interface BenchPlan {
  warmupSeconds: number;
  durationSeconds: number;
  /** Off unless the address asks for it, so results can be compared */
  traffic?: TrafficLevel;
}
export const STANDARD_BENCH: BenchPlan = { warmupSeconds: 15, durationSeconds: 90, traffic: 'off' };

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
  const one = <T extends string>(key: string, allowed: readonly T[], fallback: T): T => allowed.find((a) => a === q.get(key)) ?? fallback;
  const traffic = (fallback: TrafficLevel) => one('traffic', ['off', 'light', 'normal'], fallback);
  const preset = PRESETS[one('quality', ['low', 'medium', 'high'], 'medium')];
  return {
    scene: q.get('scene') === 'synthetic' ? 'synthetic' : 'bridge',
    vehicle: q.get('vehicle') === 'bike' ? 'bike' : 'car',
    join: q.get('join'),
    debug: q.has('debug'),
    route: q.get('route') ?? 'loop',
    startMetres: start >= 0 && start < 100000 ? start : 0,
    settings: {
      ...preset,
      time: one('time', Object.keys(TIMES) as TimeOfDay[], preset.time),
      weather: one('weather', Object.keys(WEATHERS) as Weather[], preset.weather),
      resolution: one('resolution', ['1920x1080', '1280x720', '960x540'], preset.resolution),
      renderScale: scale >= 0.5 && scale <= 1 ? scale : 1,
      drawDistance: ([300, 600, 900] as const).find((d) => String(d) === q.get('distance')) ?? preset.drawDistance,
      materials: one('materials', ['lit', 'basic', 'flat'], 'lit'),
      traffic: traffic(q.has('bench') ? 'off' : preset.traffic),
    },
    autoBench: q.has('bench'),
    plan: {
      warmupSeconds: seconds('warmup', STANDARD_BENCH.warmupSeconds),
      durationSeconds: seconds('duration', STANDARD_BENCH.durationSeconds),
      traffic: traffic('off'),
    },
  };
}
