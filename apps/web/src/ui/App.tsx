import { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react';
import type { BenchmarkResult } from '../game/benchmark';
import { BridgeWorld, loadBridge } from '../game/bridgeWorld';
import { detectCapabilities } from '../game/capabilities';
import { Game, type HudSnapshot } from '../game/game';
import { keyLabel, loadBindings, saveBindings, type Bindings } from '../game/input';
import { LoadReport, type Progress } from '../game/loading';
import { OnlineRoom, savedRoom, type Entry } from '../game/online';
import { placeAt, type Start } from '../game/places';
import { loadPrefs, saveGraphics, savePrefs, startGraphics } from '../game/prefs';
import { TIMES, parseUrl, type GraphicsSettings } from '../game/settings';
import { SyntheticScene } from '../game/syntheticScene';
import type { World } from '../game/world';
import { DevPanel } from './DevPanel';
import { Friends } from './Friends';
import { Dial, KeyHints, Prompts } from './Hud';
import { Loading } from './Loading';
import { MapCanvas } from './MapCanvas';
import { Photo } from './Photo';
import { Places } from './Places';
import { GoalChip, RideChip, type Goal } from './RideChip';
import { Settings, Stat } from './Settings';
import { VoiceChip } from './VoiceChip';

const capabilities = detectCapabilities();
const url = parseUrl(window.location.search);
const HINT_MS = 9000;

/** Keeps the address shareable and safe to reload. */
function showCode(code: string | null) {
  const next = new URL(window.location.href);
  if (code) next.searchParams.set('join', code);
  else next.searchParams.delete('join');
  window.history.replaceState(null, '', next);
}

function showStart(start: Start) {
  const next = new URL(window.location.href);
  next.searchParams.set('route', start.route);
  next.searchParams.set('start', String(start.metres));
  next.searchParams.set('vehicle', start.vehicle);
  window.history.replaceState(null, '', next);
}

async function loadWorld(start: Start): Promise<World> {
  if (url.scene === 'synthetic') return new SyntheticScene();
  const data = await loadBridge();
  return data ? new BridgeWorld(data, start.metres, start.route) : new SyntheticScene();
}

export function App() {
  const canvas = useRef<HTMLCanvasElement>(null);
  const game = useRef<Game | null>(null);
  const [world, setWorld] = useState<World | null>(null);
  const [progress, setProgress] = useState<Progress | null>(null);
  /** A new object starts a new game. */
  const [start, setStart] = useState<Start>({ route: url.route, metres: url.startMetres, vehicle: url.vehicle });
  const [settings, setSettings] = useState(() => startGraphics(window.location.search));
  const [bindings, setBindings] = useState(loadBindings);
  const [prefs, setPrefs] = useState(loadPrefs);
  const [hud, setHud] = useState<HudSnapshot | null>(null);
  const [panel, setPanel] = useState<'settings' | 'map' | 'friends' | 'places' | null>(url.join ? 'friends' : null);
  const [goal, setGoal] = useState<Goal | null>(null);
  const [photo, setPhoto] = useState(false);
  const [fov, setFov] = useState(58);
  const [hidden, setHidden] = useState(false);
  const [hints, setHints] = useState<'first' | 'all' | null>(null);
  const [tip, setTip] = useState<string | null>(null);
  const [dev, setDev] = useState(url.debug);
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
    leavePhoto();
    setBenchRunning(true);
    game.current.startBenchmark(url.plan);
  };
  const leavePhoto = () => {
    game.current?.setPhoto(false);
    photoRef.current = false;
    setPhoto(false);
  };
  /** Keys that belong to the display. Called by the game, so it reads the newest state through references. */
  const onShow = (what: 'map' | 'photo' | 'hide' | 'help') => {
    if (what === 'photo') {
      if (photoRef.current) return leavePhoto();
      if (!game.current || benchRef.current) return;
      setFov(game.current.setPhoto(true));
      photoRef.current = true;
      setPhoto(true);
      setPanel(null);
    } else if (photoRef.current) return;
    else if (what === 'map') setPanel((p) => (p === 'map' ? null : 'map'));
    else if (what === 'help') setHints((h) => (h === 'all' ? null : 'all'));
    else setHidden((h) => !h);
  };
  const photoRef = useRef(false);
  const benchRef = useRef(false);
  benchRef.current = benchRunning;

  useEffect(() => {
    const view = canvas.current;
    if (!capabilities.webgl2 || !view) return;
    let cancelled = false;
    const report = new LoadReport((p) => { if (!cancelled) setProgress(p); });
    const begin = async () => {
      report.at('map');
      // Rooms always use the server's own route.
      const loaded = await loadWorld(online ? { ...start, route: 'loop', metres: 0 } : start);
      const created = await Game.create(view, loaded, capabilities, settings, start.vehicle, {
        onHud: setHud,
        onBenchmark: (r) => {
          setBenchRunning(false);
          setResult(r);
        },
        onContextLost: () => setFailure('The browser lost its connection to the graphics card. Reload the page to continue.'),
        onMenu: () => (photoRef.current ? leavePhoto() : setPanel((p) => (p === 'map' ? null : 'settings'))),
        onShow,
        onZoom: setFov,
      }, online, report);
      if (cancelled) return created.dispose();
      game.current = created;
      created.setBindings(loadBindings());
      created.applySettings(settings);
      created.setVolumes(prefs);
      created.setLook(prefs.look);
      created.input.pause(pausedRef.current);
      setWorld(loaded);
      if (prefs.hints && !url.autoBench) setHints('first');
      if (url.debug) Object.assign(window, { hydverse: created.debug });
      if (url.autoBench && !online) startBenchmark();
    };
    begin().catch((error: unknown) => {
      if (!cancelled) setFailure(`The game could not start: ${error instanceof Error ? error.message : String(error)}`);
    });
    return () => {
      cancelled = true;
      game.current?.dispose();
      game.current = null;
      setWorld(null);
      setHud(null);
      setProgress(null);
      setHints(null);
      setGoal(null);
      photoRef.current = false;
      setPhoto(false);
    };
    // Entering or leaving a room, or choosing another place, starts a new game on a new canvas.
  }, [online, start]);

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

  useEffect(() => {
    if (hints !== 'first') return;
    const timer = setTimeout(() => setHints(null), HINT_MS);
    return () => clearTimeout(timer);
  }, [hints]);
  // The way back is told once each time, because nothing else on screen can say it.
  useEffect(() => {
    if (!hidden) return setTip(null);
    setTip(`Press ${keyLabel(bindings.hide)} to bring the display back.`);
    const timer = setTimeout(() => setTip(null), 3000);
    return () => clearTimeout(timer);
  }, [hidden, bindings.hide]);
  // Works in every menu, so it does not go through the game's own keys.
  useEffect(() => {
    const key = (e: KeyboardEvent) => {
      if (e.code !== 'F3' || e.ctrlKey || e.altKey || e.metaKey) return;
      e.preventDefault();
      if (!e.repeat) setDev((on) => !on);
    };
    window.addEventListener('keydown', key);
    return () => window.removeEventListener('keydown', key);
  }, []);
  useEffect(() => {
    game.current?.setVolumes(prefs);
    game.current?.setLook(prefs.look);
    online?.voice?.setVolume(prefs.voice);
  }, [prefs, online]);

  const menuOpen = panel === 'settings' || panel === 'friends' || panel === 'places' || result !== null;
  const pausedRef = useRef(menuOpen);
  pausedRef.current = menuOpen;
  // Before the screen updates, so a key pressed as a panel closes is not lost.
  useLayoutEffect(() => game.current?.input.pause(menuOpen), [menuOpen]);
  const mapView = useCallback(() => game.current?.mapView() ?? null, []);
  const dash = useCallback(() => game.current?.dash() ?? null, []);
  const promptSpot = useCallback(() => game.current?.promptSpot() ?? null, []);
  const probe = useCallback(() => game.current?.probe() ?? null, []);

  const changeSettings = (next: GraphicsSettings) => {
    setSettings(next);
    saveGraphics(next);
    game.current?.applySettings(next);
  };
  const host = !!online?.roster.find((r) => r.id === online.welcome.id)?.host, shared = online?.state.sky;
  useEffect(() => {
    if (host) online?.setSky({ time: settings.time, weather: settings.weather });
  }, [host, online, settings.time, settings.weather]);
  // Guests see the host's sky. It is not saved as their own choice.
  useEffect(() => {
    if (!online || host || !shared) return;
    setSettings((mine) => {
      if (mine.time === shared.time && mine.weather === shared.weather) return mine;
      const next = { ...mine, ...shared };
      game.current?.applySettings(next);
      return next;
    });
  }, [online, host, shared]);
  // One full day takes 32 minutes.
  useEffect(() => {
    if (!prefs.dayPasses || (online && !host)) return;
    const timer = setInterval(() => setSettings((now) => {
      const all = Object.keys(TIMES) as GraphicsSettings['time'][], next = { ...now, time: all[(all.indexOf(now.time) + 1) % all.length]! };
      game.current?.applySettings(next);
      return next;
    }), 240_000);
    return () => clearInterval(timer);
  }, [prefs.dayPasses, online, host]);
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
  const foot = hud?.mode === 'foot';
  const clear = hidden || photo;
  const ride = online ? online.state.ride : goal;
  /** Only the host chooses for a room. A player alone chooses for themselves. */
  const pick = (at: { x: number; z: number }) => {
    if (online) return online.setRide(at);
    const road = world?.roads.snap(at.x, at.z, 120);
    if (road) setGoal({ x: road.x, z: road.z, name: road.name ?? 'the chosen place' });
  };
  const meet = world?.meetingPoint;
  return (
    <>
      <canvas key={`${online?.welcome.code ?? 'solo'}-${start.route}-${start.metres}-${start.vehicle}`} ref={canvas} className="view" aria-label="Game view" />
      {!world && <Loading progress={progress} place={online ? 'Your room' : url.scene === 'synthetic' ? 'Test scene' : placeAt(start)?.name ?? null} failure={failure} />}

      <div className="top-left">
        {synthetic && (
          <p className="plate synthetic">
            Synthetic test scene. This is not Hyderabad.{url.scene === 'bridge' && ' Run pnpm map:build to build the real map.'}
          </p>
        )}
        {hud && world && !clear && (
          <p className={`plate place${hud.road === 'Off road' || hud.road === 'Unnamed road' ? ' plain' : ''}`}>
            <strong data-testid="road">{hud.road}</strong>
            {hud.roadEnds && <span>Map ends ahead</span>}
          </p>
        )}
        {world && (failure ?? hud?.problem) && <p className="plate alert" role="alert">{failure ?? hud?.problem}</p>}
        {capabilities.software && !clear && !dev && (
          <p className="plate alert" role="alert">
            Your browser is drawing without the graphics card, so the game will be slow. Turn on hardware acceleration and restart the browser.
          </p>
        )}
        {dev && world && !photo && <DevPanel read={probe} renderer={capabilities.renderer} />}
      </div>

      {!clear && (
        <div className="top-right">
          {prefs.showFps && !dev && <span className="plate fps">{hud?.fps.toFixed(0) ?? '–'} FPS</span>}
          {benchRunning ? (
            <button type="button" className="primary" onClick={() => { game.current?.cancelBenchmark(); setBenchRunning(false); }}>Cancel benchmark</button>
          ) : (
            <>
              <button type="button" className="quiet" disabled={!world} onClick={() => setPanel('friends')}>
                {online ? `Room (${online.roster.filter((r) => !r.away).length})` : 'Play with friends'}
              </button>
              <button type="button" className="quiet" disabled={!world} onClick={() => setPanel('places')}>Places</button>
              <button type="button" className="quiet" disabled={!world} onClick={() => setPanel('settings')}>Settings</button>
            </>
          )}
        </div>
      )}

      <div className="top-middle">
        {!clear && online?.state.ride && <RideChip online={online} view={mapView} />}
        {!clear && !online && goal && <GoalChip goal={goal} view={mapView} />}
        {hud?.bench && (
          <p className="plate count" role="status">
            {hud.bench.phase === 'warm-up' ? 'Warming up' : 'Measuring'}: {Math.ceil(hud.bench.secondsLeft)} s left. Keep this tab visible.
          </p>
        )}
        {online?.reconnecting && <p className="plate alert" role="alert">Connection lost. Reconnecting…</p>}
        {hud?.loading && !online?.reconnecting && <p className="plate" role="status">Loading road…</p>}
        {hud?.notice && <p className="plate" role="status">{hud.notice}</p>}
        {tip && !photo && <p className="plate" role="status">{tip}</p>}
      </div>

      {!clear && panel !== 'map' && hud && hud.prompts.length > 0 && <Prompts prompts={hud.prompts} spot={promptSpot} />}

      {world && !clear && panel !== 'map' && (
        <>
          <div className="bottom-left">
            <MapCanvas world={world} view={mapView} full={false} ride={ride} turns={prefs.mapTurns} />
            {online && <VoiceChip online={online} talkKey={keyLabel(bindings.talk)} voiceKey={keyLabel(bindings.voice)} />}
          </div>
          {hints && !benchRunning && !menuOpen && <KeyHints bindings={bindings} all={hints === 'all'} foot={foot} />}
        </>
      )}
      {world && !clear && panel !== 'map' && <Dial read={dash} foot={foot} redline={hud?.mode === 'bike' ? 10000 : 7000} />}

      {world?.id === 'hyd-bridge' && (
        <p className="credit">
          <a href="https://www.openstreetmap.org/copyright" target="_blank" rel="noreferrer">© OpenStreetMap contributors</a>
          {', Overture Maps Foundation · Partly estimated · '}
          <a href="/privacy.html" target="_blank" rel="noreferrer">Privacy and credits</a>
        </p>
      )}

      {world && panel === 'map' && !photo && (
        <div className="map-panel">
          <MapCanvas world={world} view={mapView} full ride={ride} onPick={!online || online.isHost ? pick : undefined} />
          <div className="map-foot">
            <ul>
              {meet && <li><i style={{ background: '#f0a04b' }}>M</i>Meeting point</li>}
              <li><i style={{ background: '#e9e4d6' }}>C</i>Car</li>
              <li><i style={{ background: '#e9e4d6' }}>B</i>Motorbike</li>
              {online && <li><i style={{ background: '#7cc4f5' }} />Friends</li>}
              <li><i style={{ background: '#f07a4b' }}>D</i>{online ? 'Next stop' : 'Your destination'}</li>
              <li><i className="line" />Metro</li>
              <li><i className="end" />Map ends</li>
            </ul>
            {(!online || online.isHost) && (
              <p className="actions">
                <span>{online ? 'Click a road to choose where everyone rides next.' : 'Click a road to set your destination.'}</span>
                {online && meet && <button type="button" onClick={() => online.setRide(meet)}>Ride to {meet.name}</button>}
                {online?.state.ride && <button type="button" onClick={() => online.setRide(null)}>End ride</button>}
                {!online && goal && <button type="button" onClick={() => setGoal(null)}>Clear destination</button>}
              </p>
            )}
            <button type="button" onClick={() => setPanel(null)}>Hide map ({keyLabel(bindings.map)})</button>
          </div>
        </div>
      )}
      {photo && (
        <Photo
          fov={fov} online={online !== null} photoKey={keyLabel(bindings.photo)} onClose={leavePhoto}
          onFov={(v) => game.current?.setPhotoFov(v)} take={() => game.current?.picture() ?? Promise.resolve(null)}
        />
      )}
      {panel === 'settings' && (
        <Settings
          settings={settings} bindings={bindings} prefs={prefs} online={online !== null} guest={online !== null && !host}
          benchSeconds={url.plan.warmupSeconds + url.plan.durationSeconds}
          onSettings={changeSettings} onBindings={changeBindings} onBenchmark={startBenchmark}
          onPrefs={(next) => { setPrefs(next); savePrefs(next); }}
          onReset={() => game.current?.reset()} onClose={() => setPanel((p) => (p === 'settings' ? null : p))}
        />
      )}
      {panel === 'places' && world && (
        <Places
          world={world} routes={world instanceof BridgeWorld ? world.routes : {}} start={start} online={online !== null}
          onStart={(next) => { showStart(next); setPanel(null); setStart(next); }}
          onClose={() => setPanel((p) => (p === 'places' ? null : p))}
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
