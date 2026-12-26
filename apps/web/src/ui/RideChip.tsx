import type { MapView } from '../game/game';
import type { OnlineRoom } from '../game/online';

/** Where the group is heading, how far it is, and who has arrived. */
export function RideChip({ online, view }: { online: OnlineRoom; view: () => MapView | null }) {
  const { state: { ride }, roster, welcome } = online;
  if (!ride) return null;
  const me = view();
  const metres = me ? Math.hypot(ride.x - me.x, ride.z - me.z) : 0;
  const here = roster.filter((r) => !r.away);
  const waiting = here.filter((r) => !ride.arrived.includes(r.id));
  const status = waiting.length === 0
    ? (online.isHost ? 'Everyone is here. Open the map to choose the next stop.' : 'Everyone is here.')
    : ride.arrived.includes(welcome.id)
      ? `You are here. Waiting for ${waiting.map((r) => r.name).join(', ')}.`
      : `${metres < 1000 ? `${Math.round(metres / 10) * 10} m` : `${(metres / 1000).toFixed(1)} km`} in a straight line · ${here.length - waiting.length} of ${here.length} there`;
  return <div className="chip ride"><strong>Ride to {ride.name}</strong><span>{status}</span></div>;
}
