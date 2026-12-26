import { useEffect, useRef, useState } from 'react';
import { PLACES, type Place, type Start } from '../game/places';
import type { World } from '../game/world';
import { baseMap } from './MapCanvas';

/** A piece of the real road map around a starting place. */
function Spot({ world, at }: { world: World; at: readonly [number, number, number] }) {
  const ref = useRef<HTMLCanvasElement>(null);
  useEffect(() => {
    const canvas = ref.current!, g = canvas.getContext('2d')!, base = baseMap(world);
    const { minX, maxX, minZ } = world.provider.bounds, k = base.width / (maxX - minX);
    const [w, h] = [canvas.width, canvas.height], across = 1100, tall = (across * h) / w;
    g.fillStyle = '#1b2429';
    g.fillRect(0, 0, w, h);
    g.drawImage(base, (at[0] - across / 2 - minX) * k, (at[2] - tall / 2 - minZ) * k, across * k, tall * k, 0, 0, w, h);
    g.beginPath();
    g.arc(w / 2, h / 2, 10, 0, Math.PI * 2);
    g.fillStyle = '#f0a04b';
    g.strokeStyle = '#11181a';
    g.lineWidth = 4;
    g.stroke();
    g.fill();
  }, [world, at]);
  return <canvas ref={ref} width={440} height={176} aria-hidden="true" />;
}

interface Props {
  world: World;
  routes: Record<string, readonly (readonly [number, number, number])[]>;
  start: Start;
  online: boolean;
  onStart(start: Start): void;
  onClose(): void;
}

export function Places({ world, routes, start, online, onStart, onClose }: Props) {
  const dialog = useRef<HTMLDialogElement>(null);
  const [vehicle, setVehicle] = useState(start.vehicle);
  useEffect(() => dialog.current?.showModal(), []);
  // A map built without a route cannot start there.
  const open = PLACES.filter((p) => routes[p.route]);
  const spot = (p: Place) => routes[p.route]![Math.round(p.metres / 3) % routes[p.route]!.length]!;
  const go = (p: Place) => {
    dialog.current?.close();
    onStart({ route: p.route, metres: p.metres, vehicle });
  };
  return (
    <dialog ref={dialog} className="places" onClose={onClose} aria-labelledby="places-title">
      <header>
        <h2 id="places-title">Where to start</h2>
        <button type="button" onClick={() => dialog.current?.close()}>Close</button>
      </header>
      {online ? <p>Everyone in a room starts together by the lake. Leave the room to start somewhere else.</p> : open.length === 0 ? <p>This scene has only one place to start.</p> : (
        <>
          <fieldset className="choice">
            <legend>Vehicle</legend>
            {(['car', 'bike'] as const).map((v) => (
              <label key={v}><input type="radio" name="vehicle" checked={vehicle === v} onChange={() => setVehicle(v)} />{v === 'car' ? 'Car' : 'Motorbike'}</label>
            ))}
          </fieldset>
          <ul>
            {open.map((p) => (
              <li key={p.id}>
                <button type="button" onClick={() => go(p)} aria-describedby={`about-${p.id}`}>
                  <Spot world={world} at={spot(p)} />
                  <strong>{p.name}</strong>
                  <span id={`about-${p.id}`}>{p.about}</span>
                </button>
              </li>
            ))}
          </ul>
        </>
      )}
    </dialog>
  );
}
