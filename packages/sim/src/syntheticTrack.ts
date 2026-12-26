/** SYNTHETIC TEST DATA. An invented loop for benchmarking. It does not represent any Hyderabad road. */
export interface TrackPoint {
  x: number;
  z: number;
  /** Unit direction of travel */
  dx: number;
  dz: number;
}

export const ROAD_WIDTH = 12;
export const LANE_OFFSET = 3;
const SAMPLES = 720;

function position(i: number): { x: number; z: number } {
  const t = (i / SAMPLES) * Math.PI * 2;
  const r = 270 + 35 * Math.sin(3 * t) + 18 * Math.sin(5 * t);
  return { x: Math.cos(t) * r, z: Math.sin(t) * r };
}

export const TRACK: readonly TrackPoint[] = Array.from({ length: SAMPLES }, (_, i) => {
  const p = position(i);
  const a = position(i - 1);
  const b = position(i + 1);
  const len = Math.hypot(b.x - a.x, b.z - a.z);
  return { ...p, dx: (b.x - a.x) / len, dz: (b.z - a.z) / len };
});

export function trackPoint(i: number): TrackPoint {
  return TRACK[((i % SAMPLES) + SAMPLES) % SAMPLES]!;
}

export function nearestTrack(x: number, z: number): { index: number; distance: number } {
  let index = 0;
  let best = Infinity;
  for (let i = 0; i < SAMPLES; i++) {
    const p = TRACK[i]!;
    const d = (p.x - x) ** 2 + (p.z - z) ** 2;
    if (d < best) {
      best = d;
      index = i;
    }
  }
  return { index, distance: Math.sqrt(best) };
}

/** Centre of the left lane, since traffic keeps left. */
export function leftLane(i: number): { x: number; z: number; heading: number } {
  const p = trackPoint(i);
  return {
    x: p.x + p.dz * LANE_OFFSET,
    z: p.z - p.dx * LANE_OFFSET,
    heading: Math.atan2(p.dx, -p.dz),
  };
}

/** The left lane as an evenly spaced route for the benchmark driver. */
export function syntheticRoute(spacing = 3): [number, number, number][] {
  const lane = TRACK.map((_, i) => leftLane(i));
  const out: [number, number, number][] = [];
  let carry = 0;
  lane.forEach((a, i) => {
    const b = lane[(i + 1) % lane.length]!;
    const length = Math.hypot(b.x - a.x, b.z - a.z);
    for (; carry < length; carry += spacing) {
      const t = carry / length;
      out.push([a.x + (b.x - a.x) * t, 0, a.z + (b.z - a.z) * t]);
    }
    carry -= length;
  });
  return out;
}
