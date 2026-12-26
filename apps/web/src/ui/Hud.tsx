import { useEffect, useRef } from 'react';
import type { Dash, Prompt } from '../game/game';
import { keyLabel, type Bindings } from '../game/input';

/** Runs work before each drawn frame, outside React, so moving parts cost no re-render. */
export function useEachFrame(work: () => void): void {
  const latest = useRef(work);
  latest.current = work;
  useEffect(() => {
    let id = 0;
    const loop = () => {
      latest.current();
      id = requestAnimationFrame(loop);
    };
    loop();
    return () => cancelAnimationFrame(id);
  }, []);
}

const SIZE = 176;
const MID = SIZE / 2;
const RADIUS = 76;
/** The arc opens downwards, where the gear sits. */
const SWEEP = 250;
const RED_FROM = 0.86;
const point = (part: number, r: number) => {
  const a = ((part * SWEEP - SWEEP / 2) * Math.PI) / 180;
  return [MID + Math.sin(a) * r, MID - Math.cos(a) * r] as const;
};
const arc = (from: number, to: number, r = RADIUS) => {
  const [ax, ay] = point(from, r), [bx, by] = point(to, r);
  return `M${ax.toFixed(2)} ${ay.toFixed(2)}A${r} ${r} 0 ${(to - from) * SWEEP > 180 ? 1 : 0} 1 ${bx.toFixed(2)} ${by.toFixed(2)}`;
};

/** Speed, engine speed and gear. On foot only the speed shows. */
export function Dial({ read, foot, redline }: { read: () => Dash | null; foot: boolean; redline: number }) {
  const speed = useRef<HTMLElement>(null), gear = useRef<HTMLSpanElement>(null), fill = useRef<SVGPathElement>(null);
  const shown = useRef({ speed: '', gear: '', revs: -1 });
  useEachFrame(() => {
    const d = read(), last = shown.current;
    if (!d || !speed.current || !gear.current || !fill.current) return;
    const text = d.speedKmh.toFixed(0);
    if (text !== last.speed) speed.current.textContent = last.speed = text;
    if (d.gear !== last.gear) gear.current.textContent = last.gear = d.gear;
    const revs = Math.min(1, d.revs ?? 0);
    if (Math.abs(revs - last.revs) < 0.002) return;
    last.revs = revs;
    fill.current.style.strokeDashoffset = String(100 - revs * 100);
    fill.current.classList.toggle('high', revs > RED_FROM);
  });
  const thousands = redline / 1000;
  return (
    <div className={`dial${foot ? ' foot' : ''}`}>
      <svg viewBox={`0 0 ${SIZE} ${SIZE}`} aria-hidden="true">
        <path className="track" d={arc(0, 1)} />
        <path className="red" d={arc(RED_FROM, 1)} />
        <path ref={fill} className="revs" d={arc(0, 1)} pathLength="100" />
        {!foot && Array.from({ length: thousands + 1 }, (_, i) => {
          const [ax, ay] = point(i / thousands, RADIUS - 8), [bx, by] = point(i / thousands, RADIUS - 13);
          return <line key={i} x1={ax} y1={ay} x2={bx} y2={by} />;
        })}
      </svg>
      <p className="speed"><strong ref={speed} data-testid="speed">0</strong><span>km/h</span></p>
      <p className="gear"><span className="unseen">Gear </span><span ref={gear}>N</span></p>
    </div>
  );
}

/** What the player can do here, placed over the vehicle it is about. */
export function Prompts({ prompts, spot }: { prompts: Prompt[]; spot: () => { x: number; y: number } | null }) {
  const box = useRef<HTMLDivElement>(null);
  useEachFrame(() => {
    const el = box.current;
    if (!el) return;
    const at = spot() ?? { x: 0.5, y: 0.62 };
    const { clientWidth: w, clientHeight: h } = document.documentElement, half = el.offsetWidth / 2 + 12;
    // Kept clear of the top bar, and of the map, dial and credit below.
    const x = Math.min(w - half, Math.max(half, at.x * w)), y = Math.min(h - 236, Math.max(130, at.y * h - 10));
    el.style.transform = `translate(${x.toFixed(1)}px, ${y.toFixed(1)}px) translate(-50%, -100%)`;
  });
  return (
    <div className="prompts" ref={box} role="status">
      {prompts.map((p) => <p className="plate" key={p.text}><kbd>{p.key}</kbd> <span>{p.text}</span></p>)}
    </div>
  );
}

/** The main keys. Shown for a moment at the start, and with every key when the player asks. */
export function KeyHints({ bindings, all, foot }: { bindings: Bindings; all: boolean; foot: boolean }) {
  const key = (a: keyof Bindings) => keyLabel(bindings[a]);
  const move = (['forward', 'left', 'back', 'right'] as const).map(key).join(' ');
  const first: [string, string][] = [
    [move, foot ? 'walk' : 'steer and brake'], [key('space'), foot ? 'jump' : 'handbrake'], [key('interact'), 'enter or leave'], [key('map'), 'map'], [key('help'), all ? 'close' : 'all keys'],
  ];
  const rest: [string, string][] = [
    [key('ride'), 'passenger seat'], [key('sprint'), 'run'], [key('recover'), 'back to the road'], [key('camera'), 'change view'], [key('talk'), 'talk in a room'], [key('voice'), 'whisper, talk or shout'], [key('horn'), 'horn'],
    [key('photo'), 'photo mode'], [key('hide'), 'hide the display'], ['Esc', 'menu'], ['F3', 'developer panel'],
  ];
  return (
    <ul className={`plate hints${all ? ' all' : ''}`} aria-label="Keys">
      {(all ? [...first, ...rest] : first).map(([k, text]) => <li key={text}><kbd>{k}</kbd> <span>{text}</span></li>)}
    </ul>
  );
}
