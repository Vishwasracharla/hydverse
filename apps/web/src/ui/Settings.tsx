import { useEffect, useRef, useState, type ReactNode } from 'react';
import { ACTIONS, DEFAULT_BINDINGS, keyLabel, rebind, type Action, type Bindings } from '../game/input';
import { LOOKS } from '@hydverse/protocol';
import type { Prefs } from '../game/prefs';
import { PRESETS, TIMES, WEATHERS, type GraphicsSettings } from '../game/settings';

export function Stat({ label, value }: { label: string; value: string | number | null | undefined }) {
  return <div><dt>{label}</dt><dd>{value ?? '–'}</dd></div>;
}

const SECTIONS = ['Graphics', 'Sound', 'Controls', 'Gameplay'] as const;

interface Props {
  settings: GraphicsSettings;
  bindings: Bindings;
  prefs: Prefs;
  benchSeconds: number;
  /** Rooms cannot be reset or paused for a benchmark. */
  online: boolean;
  /** In a room that someone else hosts */
  guest: boolean;
  onSettings(next: GraphicsSettings): void;
  onBindings(next: Bindings): void;
  onPrefs(next: Prefs): void;
  onBenchmark(): void;
  onReset(): void;
  onClose(): void;
}

function Section({ name, children }: { name: (typeof SECTIONS)[number]; children: ReactNode }) {
  return <section id={`settings-${name}`} tabIndex={-1} aria-labelledby={`title-${name}`}><h3 id={`title-${name}`}>{name}</h3>{children}</section>;
}

function Volume({ label, value, onChange }: { label: string; value: number; onChange(next: number): void }) {
  return (
    <label>
      {label}
      <span className="slider">
        <input type="range" min="0" max="1" step="0.05" value={value} onChange={(e) => onChange(Number(e.target.value))} />
        <output>{value ? `${Math.round(value * 100)}%` : 'Off'}</output>
      </span>
    </label>
  );
}

export function useFullscreen(): [boolean, () => void] {
  const [on, setOn] = useState(document.fullscreenElement !== null);
  useEffect(() => {
    const changed = () => setOn(document.fullscreenElement !== null);
    document.addEventListener('fullscreenchange', changed);
    return () => document.removeEventListener('fullscreenchange', changed);
  }, []);
  // The browser may refuse. The game then stays in its window.
  return [on, () => void (document.fullscreenElement ? document.exitFullscreen() : document.documentElement.requestFullscreen()).catch(() => {})];
}

export function Settings(p: Props) {
  const dialog = useRef<HTMLDialogElement>(null), body = useRef<HTMLDivElement>(null);
  const [waiting, setWaiting] = useState<Action | null>(null);
  const [message, setMessage] = useState('');
  const [section, setSection] = useState<(typeof SECTIONS)[number]>('Graphics');
  const [full, toggleFull] = useFullscreen();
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

  /** Marks the section at the top of the list, or the last one once the end is reached. */
  const scrolled = () => {
    const el = body.current!;
    const at = [...el.querySelectorAll('section')].map((s) => s.offsetTop - el.offsetTop - el.scrollTop);
    const end = el.scrollTop + el.clientHeight > el.scrollHeight - 4;
    setSection(SECTIONS[end ? SECTIONS.length - 1 : Math.max(0, at.filter((y) => y < 60).length - 1)]!);
  };
  const show = (name: string) => {
    const target = document.getElementById(`settings-${name}`)!;
    target.scrollIntoView({ block: 'start' });
    target.focus({ preventScroll: true });
  };

  const change = (patch: Partial<GraphicsSettings>) => p.onSettings({ ...p.settings, ...patch });
  const prefer = (patch: Partial<Prefs>) => p.onPrefs({ ...p.prefs, ...patch });
  const { settings, prefs } = p;
  return (
    <dialog ref={dialog} className="settings" onClose={p.onClose} aria-labelledby="settings-title">
      <header>
        <h2 id="settings-title">Settings</h2>
        <button type="button" onClick={toggleFull}>{full ? 'Leave full screen' : 'Full screen'}</button>
        <button type="button" className="primary" onClick={() => dialog.current?.close()}>Back to game</button>
      </header>
      <nav aria-label="Sections">
        {SECTIONS.map((s) => <button type="button" key={s} aria-current={section === s ? 'true' : undefined} onClick={() => show(s)}>{s}</button>)}
      </nav>
      <div className="settings-body" ref={body} onScroll={scrolled}>
        <Section name="Graphics">
          <label>
            Quality
            <select value={settings.quality} onChange={(e) => p.onSettings({ ...settings, ...PRESETS[e.target.value as GraphicsSettings['quality']], time: settings.time, weather: settings.weather, materials: settings.materials, traffic: settings.traffic })}>
              <option value="low">Low</option>
              <option value="medium">Medium</option>
              <option value="high">High</option>
            </select>
          </label>
          <label>
            Time of day
            <select disabled={p.guest} value={settings.time} onChange={(e) => change({ time: e.target.value as GraphicsSettings['time'] })}>
              {Object.entries(TIMES).map(([id, name]) => <option key={id} value={id}>{name}</option>)}
            </select>
          </label>
          <label>
            Weather{p.guest && ' (the host chooses)'}
            <select disabled={p.guest} value={settings.weather} onChange={(e) => change({ weather: e.target.value as GraphicsSettings['weather'] })}>
              {Object.entries(WEATHERS).map(([id, name]) => <option key={id} value={id}>{name}</option>)}
            </select>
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
            Max resolution
            <select value={settings.resolution} onChange={(e) => change({ resolution: e.target.value as GraphicsSettings['resolution'] })}>
              <option value="1920x1080">1920×1080</option>
              <option value="1280x720">1280×720</option>
              <option value="960x540">960×540</option>
            </select>
          </label>
          <label>
            Render scale
            <span className="slider">
              <input type="range" min="0.5" max="1" step="0.05" value={settings.renderScale} onChange={(e) => change({ renderScale: Number(e.target.value) })} />
              <output>{Math.round(settings.renderScale * 100)}%</output>
            </span>
          </label>
          <label>
            Lower the resolution when the game slows down
            <input type="checkbox" checked={settings.adaptive} onChange={(e) => change({ adaptive: e.target.checked })} />
          </label>
        </Section>
        <Section name="Sound">
          <Volume label="Engine" value={prefs.engine} onChange={(engine) => prefer({ engine })} />
          <Volume label="Road and wind" value={prefs.surroundings} onChange={(surroundings) => prefer({ surroundings })} />
          <Volume label="Friends’ voices" value={prefs.voice} onChange={(voice) => prefer({ voice })} />
          <p className="detail">Your microphone is under Room, once you are playing with friends.</p>
        </Section>
        <Section name="Controls">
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
          <p className="actions"><button type="button" onClick={() => { setMessage(''); p.onBindings({ ...DEFAULT_BINDINGS }); }}>Reset keys</button></p>
        </Section>
        <Section name="Gameplay">
          <label>
            Let the day pass, 32 minutes from dawn to dawn
            <input type="checkbox" disabled={p.guest} checked={prefs.dayPasses} onChange={(e) => prefer({ dayPasses: e.target.checked })} />
          </label>
          <label>
            Your character{p.online && ' (friends see a change when you next join)'}
            <select value={prefs.look} onChange={(e) => prefer({ look: Number(e.target.value) })}>
              {LOOKS.map((name, i) => <option key={name} value={i}>{name}</option>)}
            </select>
          </label>
          <label>
            Turn the small map with the vehicle
            <input type="checkbox" checked={prefs.mapTurns} onChange={(e) => prefer({ mapTurns: e.target.checked })} />
          </label>
          <label>
            Show the main keys at the start
            <input type="checkbox" checked={prefs.hints} onChange={(e) => prefer({ hints: e.target.checked })} />
          </label>
          <label>
            Show frames per second
            <input type="checkbox" checked={prefs.showFps} onChange={(e) => prefer({ showFps: e.target.checked })} />
          </label>
          {!p.online && (
            <p className="actions">
              <button type="button" onClick={() => { p.onReset(); dialog.current?.close(); }}>Go back to where I started</button>
              <button type="button" onClick={() => { dialog.current?.close(); p.onBenchmark(); }}>Run benchmark ({p.benchSeconds} s)</button>
            </p>
          )}
        </Section>
      </div>
    </dialog>
  );
}
