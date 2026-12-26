import type { MapView } from '../game/game';
import type { OnlineRoom } from '../game/online';

const distance = (metres: number) => (metres < 1000 ? `${Math.round(metres / 10) * 10} m` : `${(metres / 1000).toFixed(1)} km`);
const between = (me: MapView | null, to: { x: number; z: number }) => (me ? Math.hypot(to.x - me.x, to.z - me.z) : 0);

/** Where the group is heading, how far it is, and who has arrived. */
export function RideChip({ online, view }: { online: OnlineRoom; view: () => MapView | null }) {
  const { state: { ride }, roster, welcome } = online;
  if (!ride) return null;
  const metres = between(view(), ride);
  const here = roster.filter((r) => !r.away);
  const waiting = here.filter((r) => !ride.arrived.includes(r.id));
  const status = waiting.length === 0
    ? (online.isHost ? 'Everyone is here. Open the map to choose the next stop.' : 'Everyone is here.')
    : ride.arrived.includes(welcome.id)
      ? `You are here. Waiting for ${waiting.map((r) => r.name).join(', ')}.`
      : `${distance(metres)} in a straight line · ${here.length - waiting.length} of ${here.length} there`;
  return <div className="plate ride"><strong>Ride to {ride.name}</strong><span>{status}</span></div>;
}

export interface Goal { x: number; z: number; name: string }
const ARRIVED = 25;

/** The place a player driving alone chose on the map. */
export function GoalChip({ goal, view }: { goal: Goal; view: () => MapView | null }) {
  const metres = between(view(), goal);
  return (
    <div className="plate ride">
      <strong>{metres < ARRIVED ? `You are at ${goal.name}` : `To ${goal.name}`}</strong>
      <span>{metres < ARRIVED ? 'Open the map to choose another place.' : `${distance(metres)} in a straight line`}</span>
    </div>
  );
}
