import type { Spawn } from './gameSim';
import type { RoutePoint } from './mapData';
import type { VehicleKind } from './vehicle';

/** Shared vehicles in a room, parked in line along the left edge of the road. */
export const ROOM_VEHICLES: readonly VehicleKind[] = ['car', 'bike', 'car', 'bike'];
const FIRST_METRES = 24;
/** Room to steer out past the vehicle in front */
const GAP_METRES = 9;

function beside(route: readonly RoutePoint[], metres: number, left: number): Spawn {
  const i = Math.floor(metres / 3);
  const [ax, ay, az] = route[i % route.length]!;
  const [bx, by, bz] = route[(i + 1) % route.length]!;
  const t = metres / 3 - i;
  const [x, y, z] = [ax + (bx - ax) * t, ay + (by - ay) * t, az + (bz - az) * t];
  const heading = Math.atan2(bx - ax, -(bz - az));
  return { x: x - Math.cos(heading) * left, y, z: z - Math.sin(heading) * left, heading };
}

/** The first vehicle is at the front of the line. */
export const parkedVehicle = (route: readonly RoutePoint[], index: number): Spawn =>
  beside(route, FIRST_METRES + (ROOM_VEHICLES.length - 1 - index) * GAP_METRES, 3.4);
/** Players arrive standing along the side of the first car, close enough to get in. */
export const arrival = (route: readonly RoutePoint[], index: number): Spawn =>
  beside(route, FIRST_METRES + (ROOM_VEHICLES.length - 1) * GAP_METRES + 1.5 - (index % 8) * 1.4, 1.8);
