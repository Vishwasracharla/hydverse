import { mkdirSync, writeFileSync } from 'node:fs';
import { expect } from 'vitest';
import { FIXED_DT, GameSim, IDLE, RouteDriver, type PlayerInput, type VehicleKind } from '../../src';
import { loadMap } from './map';

/** Drives a closed route, then parks, gets out, walks, gets back in and recovers. Repeats for each lap. */
export async function driveLaps(kind: VehicleKind, laps: number, route = 'loop'): Promise<void> {
  const { manifest, provider, roads } = loadMap();
  const sim = await GameSim.create(provider, roads);
  const loop = manifest.routes[route]!;
  const lapLength = loop.length * 3;
  const driver = new RouteDriver(loop, true);
  const spawn = driver.spawn();
  const v = sim.addVehicle('v', kind, spawn);
  const p = sim.addPlayer('p', spawn);
  sim.seat(p, v, 'driver');
  const step = (seconds: number, input: Partial<PlayerInput> = {}) => {
    for (let i = 0; i < seconds * 60; i++) sim.step(new Map([['p', { ...IDLE, ...input, interact: i === 0 && !!input.interact, recover: i === 0 && !!input.recover }]]));
  };
  step(1);
  const replay: number[][] = [];
  const report: { lap: number; seconds: number; worstLineError: number; airborneSteps: number; offRoadSteps: number; peakTiles: number }[] = [];
  for (let lap = 1; lap <= laps; lap++) {
    const start = driver.travelled;
    let [airborne, offRoad, steps, peak] = [0, 0, 0, 0];
    driver.worstError = 0;
    while (driver.travelled - start < lapLength && steps < 60 * 900) {
      const t = v.body.translation();
      const drive = driver.drive({ x: t.x, z: t.z, heading: v.heading, speed: v.speed });
      sim.step(new Map([['p', IDLE]]), { vehicle: v, input: drive });
      if (v.wheelsDown < 2) airborne++;
      if (!roads.nearest(t.x, v.baseY, t.z)?.onRoad) offRoad++;
      if (steps % 6 === 0 && lap === 1) replay.push([t.x, t.y, t.z, v.heading, v.speed].map((n) => Math.round(n * 100) / 100));
      peak = Math.max(peak, sim.loadedTiles);
      steps++;
    }
    report.push({ lap, seconds: Math.round(steps * FIXED_DT), worstLineError: driver.worstError, airborneSteps: airborne, offRoadSteps: offRoad, peakTiles: peak });
    expect(driver.travelled - start, 'finished the lap').toBeGreaterThanOrEqual(lapLength);
    expect(driver.worstError).toBeLessThan(2.6); // The scripted driver does not allow for slopes when it brakes.
    expect(airborne).toBe(0);
    expect(offRoad).toBe(0);

    step(4, { space: true });
    expect(Math.abs(v.speed)).toBeLessThan(0.3);
    step(0.5, { interact: true });
    expect(p.seat, 'got out').toBeNull();
    const out = { ...p.body.translation() };
    step(1.2, { forward: 1, yaw: v.heading + Math.PI });
    const walked = p.body.translation();
    expect(Math.hypot(walked.x - out.x, walked.z - out.z)).toBeGreaterThan(1.5);
    step(1.2, { forward: 1, yaw: v.heading });
    expect(sim.vehicleInReach(p, 'driver')).toBe(v);
    step(0.2, { interact: true });
    expect(p.seat?.name).toBe('driver');
    step(0.8, { recover: true });
    expect(v.wheelsDown).toBe(4);
    driver.resume(v.body.translation().x, v.body.translation().z);
    expect(sim.world.colliders.len(), 'colliders do not build up').toBeLessThan(5 * 25 + 10);
  }
  if (laps > 1) {
    const out = new URL('../../../../artifacts/replay/', import.meta.url);
    mkdirSync(out, { recursive: true });
    writeFileSync(new URL(`${route === 'loop' ? 'bridge-loop' : route}-${kind}.json`, out), JSON.stringify({ mapHash: manifest.mapHash, kind, hz: 10, columns: ['x', 'y', 'z', 'heading', 'speed'], report, frames: replay }));
    console.log(route, kind, JSON.stringify(report));
  }
  sim.dispose();
}
