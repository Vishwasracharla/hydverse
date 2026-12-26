import { cleanLook } from '@hydverse/protocol';
import { parseUrl, type GraphicsSettings } from './settings';

/** Choices about sound and the display, kept in this browser. */
export interface Prefs {
  /** Loudness from 0 to 1 */
  engine: number;
  surroundings: number;
  voice: number;
  showFps: boolean;
  /** Turns the small map with the vehicle instead of keeping north up */
  mapTurns: boolean;
  /** Shows the main keys for a few seconds at the start */
  hints: boolean;
  /** Moves on to the next time of day every four minutes */
  dayPasses: boolean;
  /** Which of LOOKS the player wears */
  look: number;
}
export const DEFAULT_PREFS: Prefs = { engine: 0.8, surroundings: 0.8, voice: 1, showFps: false, mapTurns: false, hints: true, dayPasses: false, look: 0 };

const PREFS = 'hydverse.prefs';
const GRAPHICS = 'hydverse.graphics';

export function parsePrefs(text: string | null): Prefs {
  const out = { ...DEFAULT_PREFS };
  try {
    const saved = JSON.parse(text ?? '{}') as Record<string, unknown> | null;
    for (const key of ['engine', 'surroundings', 'voice'] as const) {
      const v = saved?.[key];
      if (typeof v === 'number' && v >= 0 && v <= 1) out[key] = v;
    }
    for (const key of ['showFps', 'mapTurns', 'hints', 'dayPasses'] as const) {
      const v = saved?.[key];
      if (typeof v === 'boolean') out[key] = v;
    }
    out.look = cleanLook(saved?.look);
  } catch { /* damaged data: use the defaults */ }
  return out;
}

const read = (key: string): string | null => {
  try {
    return localStorage.getItem(key);
  } catch {
    return null;
  }
};
const write = (key: string, value: unknown): void => {
  try {
    localStorage.setItem(key, JSON.stringify(value));
  } catch { /* private browsing: choices last for this visit */ }
};

export const loadPrefs = (): Prefs => parsePrefs(read(PREFS));
export const savePrefs = (prefs: Prefs): void => write(PREFS, prefs);
export const saveGraphics = (settings: GraphicsSettings): void => write(GRAPHICS, settings);

/** Saved graphics, unless the address names any graphics option or asks for a benchmark. Then only the address counts. */
export function startGraphics(search: string, saved: string | null = read(GRAPHICS)): GraphicsSettings {
  const q = new URLSearchParams(search), { settings } = parseUrl(search);
  if (!saved || ['quality', 'time', 'weather', 'traffic', 'resolution', 'scale', 'distance', 'materials', 'bench'].some((k) => q.has(k))) return settings;
  try {
    const s = JSON.parse(saved) as Partial<GraphicsSettings>;
    // The address parser already checks every value.
    const known = new URLSearchParams({
      quality: String(s.quality), time: String(s.time), weather: String(s.weather), traffic: String(s.traffic), resolution: String(s.resolution), scale: String(s.renderScale), distance: String(s.drawDistance),
    });
    const next = parseUrl(known.toString()).settings;
    return { ...next, adaptive: typeof s.adaptive === 'boolean' ? s.adaptive : next.adaptive };
  } catch {
    return settings;
  }
}
