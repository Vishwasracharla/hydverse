import * as THREE from 'three';

/** The steps of loading, in order. Shares are a rough part of the whole wait. */
export const STAGES = {
  map: { text: 'Reading the map', share: 0.08 },
  ground: { text: 'Laying out roads and ground', share: 0.17 },
  scenery: { text: 'Loading vehicles, trees and materials', share: 0.35 },
  streets: { text: 'Building the streets', share: 0.12 },
  graphics: { text: 'Preparing graphics', share: 0.23 },
  picture: { text: 'Drawing the first view', share: 0.05 },
} as const;
export type Stage = keyof typeof STAGES;
const ORDER = Object.keys(STAGES) as Stage[];

export interface Progress {
  stage: Stage;
  /** Whole loading, 0 to 1. Never goes down. */
  whole: number;
  /** Items finished and known in this stage. Zero when the stage cannot count. */
  done: number;
  total: number;
}

/** Turns what the loading code reports into one figure. Nothing here moves by itself. */
export class LoadReport {
  private whole = 0;

  constructor(private readonly onChange: (p: Progress) => void) {}

  at(stage: Stage, done = 0, total = 0): void {
    let before = 0;
    for (const s of ORDER.slice(0, ORDER.indexOf(stage))) before += STAGES[s].share;
    // More files can turn up while a stage runs, so the figure waits instead of going back.
    this.whole = Math.max(this.whole, before + (total ? STAGES[stage].share * Math.min(1, done / total) : 0));
    this.onChange({ stage, whole: this.whole, done, total });
  }

  /** Counts model, texture and sky files through the loaders' shared record. Returns a function that stops. */
  watchFiles(): () => void {
    const m = THREE.DefaultLoadingManager, { onStart, onProgress, onLoad } = m;
    let quiet: ReturnType<typeof setTimeout> | undefined, base = 0, last = 0;
    m.onStart = () => clearTimeout(quiet);
    m.onProgress = (_url, done, total) => {
      // The record keeps counting from earlier loads on this page.
      if (!last) base = done - 1;
      last = done;
      this.at('scenery', done - base, total - base);
    };
    // The files are in. What follows is building the streets from them.
    m.onLoad = () => { quiet = setTimeout(() => this.at('streets'), 150); };
    return () => {
      clearTimeout(quiet);
      Object.assign(m, { onStart, onProgress, onLoad });
    };
  }
}

/** Lets the page draw the newest progress before work that holds it up. */
export const breathe = () => new Promise<void>((r) => setTimeout(r, 25));
