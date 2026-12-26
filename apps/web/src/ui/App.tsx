import { useEffect, useRef, useState } from 'react';
import type { BenchmarkResult } from '../game/benchmark';
import { detectCapabilities } from '../game/capabilities';
import { Game, type HudSnapshot } from '../game/game';
import type { World } from '../game/world';
import { BridgeWorld, loadBridge } from '../game/bridgeWorld';
import { SyntheticScene } from '../game/syntheticScene';
import { LOW_PRESET, parseUrl, type GraphicsSettings } from '../game/settings';

const capabilities = detectCapabilities();
const url = parseUrl(window.location.search);

async function loadWorld(): Promise<World> {
  if (url.scene === 'synthetic') return new SyntheticScene();
  const data = await loadBridge();
  return data ? new BridgeWorld(data, url.startMetres) : new SyntheticScene();
}

export function App() {
  const canvas = useRef<HTMLCanvasElement>(null);
  const game = useRef<Game | null>(null);
  const [settings, setSettings] = useState(url.settings);
  const [scene, setScene] = useState<World['id'] | null>(null);
  const [hud, setHud] = useState<HudSnapshot | null>(null);
  const [benchRunning, setBenchRunning] = useState(false);
  const [result, setResult] = useState<BenchmarkResult | null>(null);
  const [failure, setFailure] = useState<string | null>(null);

  const startBenchmark = () => {
    if (!game.current) return;
    setResult(null);
    setBenchRunning(true);
    game.current.startBenchmark(url.plan);
  };

  useEffect(() => {
    const view = canvas.current;
    if (!capabilities.webgl2 || !view) return;
    let cancelled = false;
    const start = async () => {
      const world = await loadWorld();
      if (cancelled) return world.dispose();
      setScene(world.id);
      game.current = new Game(view, world, capabilities, url.settings, {
        onHud: setHud,
        onBenchmark: (r) => {
          setBenchRunning(false);
          setResult(r);
        },
        onContextLost: () => setFailure('The browser lost its connection to the graphics card. Reload the page to continue.'),
      });
      if (url.autoBench) startBenchmark();
    };
    start().catch((error: unknown) => {
      setFailure(`The game could not start: ${error instanceof Error ? error.message : String(error)}`);
    });
    return () => {
      cancelled = true;
      game.current?.dispose();
      game.current = null;
    };
  }, []);

  const change = (patch: Partial<GraphicsSettings>) => {
    const next = { ...settings, ...patch };
    setSettings(next);
    game.current?.applySettings(next);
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

  return (
    <>
      <canvas ref={canvas} aria-label="Driving view" />
      {scene === null && !failure && <p className="synthetic" role="status">Loading map…</p>}
      {scene === 'SYNTHETIC-M0' && (
        <p className="synthetic">
          Synthetic test scene. This is not Hyderabad.{url.scene === 'bridge' && ' Run pnpm map:build to build the real map.'}
        </p>
      )}
      {hud?.place && (
        <p className="place">
          <strong data-testid="road">{hud.place.road}</strong>
          {hud.place.roadEnds && <span>Map ends ahead</span>}
        </p>
      )}
      {scene === 'hyd-bridge' && (
        <p className="credit">
          <a href="https://www.openstreetmap.org/copyright" target="_blank" rel="noreferrer">© OpenStreetMap contributors</a>
          {' · Heights and building facades are estimated'}
        </p>
      )}
      {failure && <p className="alert" role="alert">{failure}</p>}
      {capabilities.software && (
        <p className="alert" role="alert">
          Your browser is drawing without the graphics card, so the game will be slow. Turn on hardware acceleration and restart the browser.
        </p>
      )}

      <aside className="panel" aria-label="Performance and graphics">
        <dl>
          <Stat label="FPS" value={hud?.fps.toFixed(0)} />
          <Stat label="p95 frame" value={hud && `${hud.p95Ms.toFixed(1)} ms`} />
          <Stat label="Draw calls" value={hud?.drawCalls} />
          <Stat label="Triangles" value={hud?.triangles.toLocaleString('en')} />
          <Stat label="Active chunks" value={hud?.activeChunks} />
          <Stat label="Resolution" value={hud && `${hud.internal.width}×${hud.internal.height}`} />
        </dl>
        <fieldset disabled={benchRunning}>
          <legend>Graphics</legend>
          <label>
            Max resolution
            <select value={settings.resolution} onChange={(e) => change({ resolution: e.target.value as GraphicsSettings['resolution'] })}>
              <option value="1280x720">1280×720</option>
              <option value="960x540">960×540</option>
            </select>
          </label>
          <label>
            Render scale {Math.round(settings.renderScale * 100)}%
            <input type="range" min="0.5" max="1" step="0.05" value={settings.renderScale}
              onChange={(e) => change({ renderScale: Number(e.target.value) })} />
          </label>
          <label>
            Draw distance
            <select value={settings.drawDistance} onChange={(e) => change({ drawDistance: Number(e.target.value) as 300 | 600 })}>
              <option value="600">600 m</option>
              <option value="300">300 m</option>
            </select>
          </label>
          <label>
            Materials
            <select value={settings.materials} onChange={(e) => change({ materials: e.target.value as GraphicsSettings['materials'] })}>
              <option value="lit">Lit</option>
              <option value="flat">Flat</option>
            </select>
          </label>
          <button type="button" onClick={() => change(LOW_PRESET)}>Use low preset</button>
        </fieldset>
        {benchRunning ? (
          <button type="button" className="primary" onClick={() => { game.current?.cancelBenchmark(); setBenchRunning(false); }}>
            Cancel benchmark
          </button>
        ) : (
          <button type="button" className="primary" onClick={startBenchmark} disabled={scene === null}>
            Run benchmark ({url.plan.warmupSeconds + url.plan.durationSeconds} s)
          </button>
        )}
        <p className="detail">{capabilities.renderer}</p>
      </aside>

      {hud?.bench && (
        <p className="progress" role="status">
          {hud.bench.phase === 'warm-up' ? 'Warming up' : 'Measuring'}: {Math.ceil(hud.bench.secondsLeft)} s left. Keep this tab visible.
        </p>
      )}
      <div className="speed"><strong data-testid="speed">{(hud?.speedKmh ?? 0).toFixed(0)}</strong> km/h</div>
      <p className="keys">W/S drive and brake · A/D steer · Space handbrake · R reset</p>
      {result && <Results result={result} onClose={() => setResult(null)} />}
    </>
  );
}

function Stat({ label, value }: { label: string; value: string | number | null | undefined }) {
  return <div><dt>{label}</dt><dd>{value ?? '–'}</dd></div>;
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
