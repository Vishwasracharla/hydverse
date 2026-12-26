import { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react';
import type { BenchmarkResult } from '../game/benchmark';
import { BridgeWorld, loadBridge } from '../game/bridgeWorld';
import { detectCapabilities } from '../game/capabilities';
import { Game, type HudSnapshot } from '../game/game';
import { keyLabel, loadBindings, saveBindings, type Bindings } from '../game/input';
import { OnlineRoom, savedRoom, type Entry } from '../game/online';
import { parseUrl, type GraphicsSettings } from '../game/settings';
import { SyntheticScene } from '../game/syntheticScene';
import type { World } from '../game/world';
import { Friends } from './Friends';
import { RideChip } from './RideChip';
import { VoiceChip } from './VoiceChip';
import { MapCanvas } from './MapCanvas';
import { Settings, Stat } from './Settings';

const capabilities = detectCapabilities();
const url = parseUrl(window.location.search);

/** Keeps the address shareable and safe to reload. */
function showCode(code: string | null) {
  const next = new URL(window.location.href);
  if (code) next.searchParams.set('join', code);
  else next.searchParams.delete('join');
  window.history.replaceState(null, '', next);
}

async function loadWorld(): Promise<World> {
  if (url.scene === 'synthetic') return new SyntheticScene();
  const data = await loadBridge();
  return data ? new BridgeWorld(data, url.startMetres, url.route) : new SyntheticScene();
}

export function App() {
  const canvas = useRef<HTMLCanvasElement>(null);
  const game = useRef<Game | null>(null);
  const [world, setWorld] = useState<World | null>(null);
  const [settings, setSettings] = useState(url.settings);
  const [bindings, setBindings] = useState(loadBindings);
  const [sound, setSound] = useState(true);
  const [hud, setHud] = useState<HudSnapshot | null>(null);
  const [panel, setPanel] = useState<'settings' | 'map' | 'friends' | null>(url.join ? 'friends' : null);
  const [online, setOnline] = useState<OnlineRoom | null>(null);
  const [entering, setEntering] = useState(false);
  const [entryError, setEntryError] = useState<string | null>(null);
  const [, refresh] = useState(0);
  const [benchRunning, setBenchRunning] = useState(false);
  const [result, setResult] = useState<BenchmarkResult | null>(null);
  const [failure, setFailure] = useState<string | null>(null);

  const startBenchmark = () => {
    if (!game.current) return;
    setResult(null);
    setPanel(null);
    setBenchRunning(true);
    game.current.startBenchmark(url.plan);
  };

  useEffect(() => {
    const view = canvas.current;
    if (!capabilities.webgl2 || !view) return;
    let cancelled = false;
    const start = async () => {
      const loaded = await loadWorld();
      const created = await Game.create(view, loaded, capabilities, url.settings, url.vehicle, {
        onHud: setHud,
        onBenchmark: (r) => {
          setBenchRunning(false);
          setResult(r);
        },
        onContextLost: () => setFailure('The browser lost its connection to the graphics card. Reload the page to continue.'),
        onMenu: () => setPanel((p) => (p === 'map' ? null : 'settings')),
        onMap: () => setPanel((p) => (p === 'map' ? null : 'map')),
      }, online);
      if (cancelled) return created.dispose();
      game.current = created;
      created.setBindings(loadBindings());
      created.applySettings(settings);
      created.setSound(sound);
      created.input.pause(pausedRef.current);
      setWorld(loaded);
      if (url.debug) Object.assign(window, { hydverse: created.debug });
      if (url.autoBench && !online) startBenchmark();
    };
    start().catch((error: unknown) => {
      setFailure(`The game could not start: ${error instanceof Error ? error.message : String(error)}`);
    });
    return () => {
      cancelled = true;
      game.current?.dispose();
      game.current = null;
      setWorld(null);
      setHud(null);
    };
    // Entering or leaving a room starts a new game on a new canvas.
  }, [online]);

  const enter = async (entry: Entry, name: string) => {
    setEntering(true);
    setEntryError(null);
    try {
      const data = await loadBridge();
      if (!data) throw new Error('Rooms need the real map. Run pnpm map:build, then reload.');
      const room = await OnlineRoom.enter(entry, name, data.manifest.mapHash);
      room.onChange = () => refresh((n) => n + 1);
      room.onEnd = (reason) => {
        setOnline(null);
        setEntryError(reason);
        setPanel('friends');
      };
      showCode(room.welcome.code);
      setBenchRunning(false);
      setOnline(room);
      setPanel(entry.kind === 'create' ? 'friends' : null);
    } catch (error) {
      setEntryError(error instanceof Error ? error.message : String(error));
      setPanel('friends');
    } finally {
      setEntering(false);
    }
  };
  const leave = () => {
    online?.leave();
    showCode(null);
    setOnline(null);
    setPanel(null);
  };
  useEffect(() => {
    const token = savedRoom();
    if (token) void enter({ kind: 'resume', token }, '');
  }, []);

  const menuOpen = panel === 'settings' || panel === 'friends' || result !== null;
  const pausedRef = useRef(menuOpen);
  pausedRef.current = menuOpen;
  // Before the screen updates, so a key pressed as a panel closes is not lost.
  useLayoutEffect(() => game.current?.input.pause(menuOpen), [menuOpen]);
  const mapView = useCallback(() => game.current?.mapView() ?? null, []);

  const changeSettings = (next: GraphicsSettings) => {
    setSettings(next);
    game.current?.applySettings(next);
  };
  const changeBindings = (next: Bindings) => {
    setBindings(next);
    saveBindings(next);
    game.current?.setBindings(next);
  };

  if (!capabilities.webgl2) {
    return (
      <main className="blocked" role="alert">
        <h1>HYDverse needs WebGL 2</h1>
        <p>This browser cannot draw the game. Update your browser, or turn on hardware acceleration in its settings and restart it.</p>
        <p className="detail">{capabilities.browser}</p>
      </main>
    );
  }

  const synthetic = world?.id === 'SYNTHETIC-M0';
  const move = [bindings.forward, bindings.left, bindings.back, bindings.right].map(keyLabel).join(' ');
  return (
    <>
      <canvas key={online?.welcome.code ?? 'solo'} ref={canvas} className="view" aria-label="Game view" />
      <div className="top-left">
        {!world && !failure && <p className="chip" role="status">Loading map…</p>}
        {synthetic && (
          <p className="chip synthetic">
            Synthetic test scene. This is not Hyderabad.{url.scene === 'bridge' && ' Run pnpm map:build to build the real map.'}
          </p>
        )}
        {hud && world && (
          <p className="chip place">
            <strong data-testid="road">{hud.road}</strong>
            {hud.roadEnds && <span>Map ends ahead</span>}
          </p>
        )}
        {(failure ?? hud?.problem) && <p className="chip alert" role="alert">{failure ?? hud?.problem}</p>}
        {capabilities.software && (
          <p className="chip alert" role="alert">
            Your browser is drawing without the graphics card, so the game will be slow. Turn on hardware acceleration and restart the browser.
          </p>
        )}
      </div>

      <div className="top-right">
        <span className="chip fps">{hud?.fps.toFixed(0) ?? '–'} FPS</span>
        {benchRunning ? (
          <button type="button" className="primary" onClick={() => { game.current?.cancelBenchmark(); setBenchRunning(false); }}>Cancel benchmark</button>
        ) : (
          <>
            <button type="button" className={online ? undefined : 'primary'} disabled={!world} onClick={() => setPanel('friends')}>
              {online ? `Room (${online.roster.filter((r) => !r.away).length})` : 'Play with friends'}
            </button>
            <button type="button" disabled={!world} onClick={() => setPanel('settings')}>Settings (Esc)</button>
          </>
        )}
      </div>

      {hud?.bench && (
        <p className="chip progress" role="status">
          {hud.bench.phase === 'warm-up' ? 'Warming up' : 'Measuring'}: {Math.ceil(hud.bench.secondsLeft)} s left. Keep this tab visible.
        </p>
      )}
      {online?.reconnecting && <p className="chip progress alert" role="alert">Connection lost. Reconnecting…</p>}
      {hud?.loading && !online?.reconnecting && <p className="chip progress" role="status">Loading road…</p>}
      {(hud?.notice ?? hud?.prompt) && <p className="chip prompt" role="status">{hud?.notice ?? hud?.prompt}</p>}

      {online?.state.ride && <RideChip online={online} view={mapView} />}
      {online && panel !== 'map' && <VoiceChip online={online} talkKey={keyLabel(bindings.talk)} />}

      <div className="bottom-left">
        {world && panel !== 'map' && <MapCanvas world={world} view={mapView} full={false} ride={online?.state.ride} />}
        <p className="chip speed"><strong data-testid="speed">{(hud?.speedKmh ?? 0).toFixed(0)}</strong> km/h</p>
        <p className="chip keys">
          {move} move · {keyLabel(bindings.space)} {hud?.mode === 'foot' ? 'jump' : 'handbrake'} · {keyLabel(bindings.recover)} return to road · {keyLabel(bindings.map)} map · {keyLabel(bindings.camera)} camera
        </p>
      </div>
      {world?.id === 'hyd-bridge' && (
        <p className="credit">
          <a href="https://www.openstreetmap.org/copyright" target="_blank" rel="noreferrer">© OpenStreetMap contributors</a>
          {', Overture Maps Foundation · Many heights and all generated facades are estimates · '}
          <a href="/privacy.html" target="_blank" rel="noreferrer">Privacy and credits</a>
        </p>
      )}

      {world && panel === 'map' && (
        <div className="map-panel">
          <MapCanvas world={world} view={mapView} full ride={online?.state.ride} onPick={online?.isHost ? (at) => online.setRide(at) : undefined} />
          {online?.isHost && (
            <p className="actions">
              <span>Click a road to choose where everyone rides next.</span>
              {world.meetingPoint && <button type="button" onClick={() => online.setRide(world.meetingPoint)}>Ride to {world.meetingPoint.name}</button>}
              {online.state.ride && <button type="button" onClick={() => online.setRide(null)}>End ride</button>}
            </p>
          )}
          <p>M meeting point · C car · B motorbike ·{online && ' blue: friends · D next stop ·'} blue: metro line and stations · yellow: landmarks · orange squares: the map ends here · {keyLabel(bindings.map)} closes the map</p>
        </div>
      )}
      {panel === 'settings' && (
        <Settings
          hud={hud} capabilities={capabilities} settings={settings} bindings={bindings}
          online={online !== null}
          benchSeconds={url.plan.warmupSeconds + url.plan.durationSeconds}
          onSettings={changeSettings} onBindings={changeBindings} onBenchmark={startBenchmark}
          sound={sound} onSound={(on) => { setSound(on); game.current?.setSound(on); }}
          onReset={() => game.current?.reset()} onClose={() => setPanel((p) => (p === 'settings' ? null : p))}
        />
      )}
      {panel === 'friends' && (
        <Friends
          online={online} busy={entering} error={entryError} invited={url.join} build={__BUILD_ID__} talkKey={keyLabel(bindings.talk)}
          onEnter={(entry, name) => void enter(entry, name)} onLeave={leave}
          onClose={() => { setEntryError(null); setPanel((p) => (p === 'friends' ? null : p)); }}
        />
      )}
      {result && <Results result={result} onClose={() => setResult(null)} />}
    </>
  );
}

const VERDICT = {
  pass: 'Target met',
  fail: 'Below target',
  'not-comparable': 'Not a valid laptop result',
};

function Results({ result, onClose }: { result: BenchmarkResult; onClose: () => void }) {
  const dialog = useRef<HTMLDialogElement>(null);
  useEffect(() => dialog.current?.showModal(), []);
  const save = () => {
    const href = URL.createObjectURL(new Blob([JSON.stringify(result, null, 2)], { type: 'application/json' }));
    const a = document.createElement('a');
    a.href = href;
    a.download = `hydverse-bench-${result.finishedAt.replace(/[:.]/g, '-')}.json`;
    a.click();
    setTimeout(() => URL.revokeObjectURL(href), 1000);
  };
  const f = result.frames;
  return (
    <dialog ref={dialog} onClose={onClose} aria-labelledby="result-title">
      <h2 id="result-title">{VERDICT[result.verdict]}</h2>
      {result.notes.map((n) => <p key={n}>{n}</p>)}
      <dl>
        <Stat label="Median FPS (target 30+)" value={f.medianFps.toFixed(1)} />
        <Stat label="p95 frame (target 50 ms or less)" value={`${f.p95Ms.toFixed(1)} ms`} />
        <Stat label="Hitches over 100 ms" value={f.hitchesOver100Ms} />
        <Stat label="Slowest frame" value={`${f.maxMs.toFixed(1)} ms`} />
      </dl>
      <p className="actions">
        <button type="button" className="primary" onClick={save}>Export result</button>
        <button type="button" onClick={() => dialog.current?.close()}>Close</button>
      </p>
      <pre data-testid="result-json" hidden>{JSON.stringify(result)}</pre>
    </dialog>
  );
}
