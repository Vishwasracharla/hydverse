import { useEffect, useRef, useState } from 'react';
import type { Capabilities } from '../game/capabilities';
import type { HudSnapshot } from '../game/game';
import { ACTIONS, DEFAULT_BINDINGS, keyLabel, rebind, type Action, type Bindings } from '../game/input';
import { PRESETS, TIMES, WEATHERS, type GraphicsSettings } from '../game/settings';

export function Stat({ label, value }: { label: string; value: string | number | null | undefined }) {
  return <div><dt>{label}</dt><dd>{value ?? '–'}</dd></div>;
}

interface Props {
  hud: HudSnapshot | null;
  capabilities: Capabilities;
  settings: GraphicsSettings;
  bindings: Bindings;
  benchSeconds: number;
  /** Rooms cannot be reset or paused for a benchmark. */
  online: boolean;
  onSettings(next: GraphicsSettings): void;
  onBindings(next: Bindings): void;
  sound: boolean;
  onSound(on: boolean): void;
  onBenchmark(): void;
  onReset(): void;
  onClose(): void;
}

export function Settings(p: Props) {
  const dialog = useRef<HTMLDialogElement>(null);
  const [waiting, setWaiting] = useState<Action | null>(null);
  const [message, setMessage] = useState('');
  useEffect(() => dialog.current?.showModal(), []);

  useEffect(() => {
    if (!waiting) return;
    const listen = (e: KeyboardEvent) => {
      e.preventDefault();
      e.stopPropagation();
      setWaiting(null);
      if (e.code === 'Escape') return;
      const next = rebind(p.bindings, waiting, e.code);
      if (!next) return setMessage(`${keyLabel(e.code)} is reserved. Choose another key.`);
      const swapped = (Object.keys(ACTIONS) as Action[]).find((a) => a !== waiting && next[a] !== p.bindings[a]);
      setMessage(swapped ? `${ACTIONS[swapped]} is now ${keyLabel(next[swapped])}.` : '');
      p.onBindings(next);
    };
    window.addEventListener('keydown', listen, { capture: true });
    return () => window.removeEventListener('keydown', listen, { capture: true });
  }, [waiting, p]);

  const change = (patch: Partial<GraphicsSettings>) => p.onSettings({ ...p.settings, ...patch });
  const { hud, settings } = p;
  return (
    <dialog ref={dialog} className="settings" onClose={p.onClose} aria-labelledby="settings-title">
      <header>
        <h2 id="settings-title">Settings</h2>
        <button type="button" className="primary" onClick={() => dialog.current?.close()}>Back to game</button>
      </header>
      <div className="columns">
        <section>
          <h3>Controls</h3>
          <ul className="keys-list">
            {(Object.keys(ACTIONS) as Action[]).map((a) => (
              <li key={a}>
                <span>{ACTIONS[a]}</span>
                <button type="button" aria-label={`Change key for ${ACTIONS[a]}, now ${keyLabel(p.bindings[a])}`} onClick={() => setWaiting(a)}>
                  {waiting === a ? 'Press a key…' : keyLabel(p.bindings[a])}
                </button>
              </li>
            ))}
          </ul>
          <p className="detail" role="status">{message || 'Arrow keys also steer. Click the game to look around with the mouse.'}</p>
          <button type="button" onClick={() => { setMessage(''); p.onBindings({ ...DEFAULT_BINDINGS }); }}>Reset keys</button>
        </section>
        <section>
          <h3>Graphics</h3>
          <label>
            Quality
            <select value={settings.quality} onChange={(e) => p.onSettings({ ...PRESETS[e.target.value as GraphicsSettings['quality']], time: settings.time, weather: settings.weather, materials: settings.materials, traffic: settings.traffic })}>
              <option value="low">Low</option>
              <option value="medium">Medium</option>
              <option value="high">High</option>
            </select>
          </label>
          <label>
            Time of day
            <select value={settings.time} onChange={(e) => change({ time: e.target.value as GraphicsSettings['time'] })}>
              {Object.entries(TIMES).map(([id, name]) => <option key={id} value={id}>{name}</option>)}
            </select>
          </label>
          <label>
            Weather
            <select value={settings.weather} onChange={(e) => change({ weather: e.target.value as GraphicsSettings['weather'] })}>
              {Object.entries(WEATHERS).map(([id, name]) => <option key={id} value={id}>{name}</option>)}
            </select>
          </label>
          <label>
            Max resolution
            <select value={settings.resolution} onChange={(e) => change({ resolution: e.target.value as GraphicsSettings['resolution'] })}>
              <option value="1920x1080">1920×1080</option>
              <option value="1280x720">1280×720</option>
              <option value="960x540">960×540</option>
            </select>
          </label>
          <label>
            Render scale {Math.round(settings.renderScale * 100)}%
            <input type="range" min="0.5" max="1" step="0.05" value={settings.renderScale} onChange={(e) => change({ renderScale: Number(e.target.value) })} />
          </label>
          <label>
            Draw distance
            <select value={settings.drawDistance} onChange={(e) => change({ drawDistance: Number(e.target.value) as GraphicsSettings['drawDistance'] })}>
              <option value="900">900 m</option>
              <option value="600">600 m</option>
              <option value="300">300 m</option>
            </select>
          </label>
          <label>
            Traffic{p.online && ' (off in rooms)'}
            <select disabled={p.online} value={p.online ? 'off' : settings.traffic} onChange={(e) => change({ traffic: e.target.value as GraphicsSettings['traffic'] })}>
              <option value="off">Off</option>
              <option value="light">Light</option>
              <option value="normal">Normal</option>
            </select>
          </label>
          <label>
            Adjust resolution to stay smooth
            <input type="checkbox" checked={settings.adaptive} onChange={(e) => change({ adaptive: e.target.checked })} />
          </label>
          <label>
            Vehicle sound
            <input type="checkbox" checked={p.sound} onChange={(e) => p.onSound(e.target.checked)} />
          </label>
          <h3>Performance</h3>
          <dl>
            <Stat label="FPS" value={hud?.fps.toFixed(0)} />
            <Stat label="p95 frame" value={hud && `${hud.p95Ms.toFixed(1)} ms`} />
            <Stat label="Draw calls" value={hud?.drawCalls} />
            <Stat label="Triangles" value={hud?.triangles.toLocaleString('en')} />
            <Stat label="Active chunks" value={hud?.activeChunks} />
            <Stat label="Resolution" value={hud && `${hud.internal.width}×${hud.internal.height}`} />
          </dl>
          <p className="detail">{p.capabilities.renderer}</p>
          {!p.online && <button type="button" onClick={() => { dialog.current?.close(); p.onBenchmark(); }}>Run benchmark ({p.benchSeconds} s)</button>}
        </section>
      </div>
      {!p.online && <button type="button" onClick={() => { p.onReset(); dialog.current?.close(); }}>Restart at the bridge approach</button>}
    </dialog>
  );
}
