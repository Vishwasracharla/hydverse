import { STAGES, type Progress, type Stage } from '../game/loading';

/** Loading, with a drawn view of a cable bridge over a lake. The bar shows only what the loading code reports. */
export function Loading({ progress, place, failure }: { progress: Progress | null; place: string | null; failure: string | null }) {
  const stage: Stage = progress?.stage ?? 'map', percent = Math.round((progress?.whole ?? 0) * 100);
  return (
    <main className="loading">
      <Scene />
      <div className="loading-text">
        <h1>HYDverse</h1>
        {failure ? (
          <div className="loading-failed">
            <p role="alert">{failure}</p>
            <button type="button" className="primary" onClick={() => window.location.reload()}>Reload the page</button>
          </div>
        ) : (
          <div className="loading-state">
            <p className="loading-place">{place ?? 'Hyderabad'}</p>
            <p className="loading-stage" role="status">{STAGES[stage].text}</p>
            <p className="loading-count">{progress && progress.total > 0 ? `${progress.done} of ${progress.total}` : ''}</p>
            <p className="loading-percent">{percent}<span>%</span></p>
            <div className="bar" role="progressbar" aria-label="Loading" aria-valuemin={0} aria-valuemax={100} aria-valuenow={percent}>
              <span style={{ transform: `scaleX(${percent / 100})` }} />
            </div>
          </div>
        )}
      </div>
    </main>
  );
}

const DECK = 520;
const cables = (x: number, top: number) => [-1, 1].flatMap((side) => Array.from({ length: 11 }, (_, i) => `M${x} ${top + i * 9}L${x + side * (54 + i * 27)} ${DECK}`)).join('');
const TOWERS = [[70, 60, 150], [138, 44, 108], [236, 70, 190], [320, 38, 124], [880, 48, 116], [948, 76, 214], [1040, 52, 160], [1122, 40, 96], [1190, 84, 176], [1290, 50, 120]] as const;

/** An original drawing, not a survey of the real bridge. */
function Scene() {
  return (
    <svg className="loading-scene" viewBox="0 0 1366 768" preserveAspectRatio="xMidYMax slice" aria-hidden="true">
      <rect width="1366" height="768" fill="#e8c795" />
      <circle cx="905" cy="318" r="92" fill="#f8e6c0" />
      <g fill="#d3ab78">{TOWERS.map(([x, w, h]) => <rect key={x} x={x} y={DECK - h} width={w} height={h} />)}</g>
      <path d="M0 520V478q70-34 150-8 60-50 150-10 70-22 120 20 60 20 110 40zM1366 520v-70q-60-40-130-4-80-38-160 10-60-14-116 26-40 14-80 38z" fill="#b98c5c" />
      <rect y={DECK} width="1366" height="248" fill="#1b2a2e" />
      <path d="M770 566h262M815 592h180M850 618h108" stroke="#e8c795" strokeWidth="3" opacity="0.5" />
      <g stroke="#2a3436" strokeWidth="1.6" fill="none"><path d={cables(478, 214)} /><path d={cables(1000, 214)} /></g>
      <g fill="#1a2225">
        <path d="M471 196h14l5 410h-24zM993 196h14l5 410h-24z" />
        <path d="M0 515h1366v11H0z" />
      </g>
    </svg>
  );
}
