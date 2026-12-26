import type { PlayerInput } from '@hydverse/sim';

export const ACTIONS = {
  forward: 'Forward / accelerate',
  back: 'Back / brake',
  left: 'Left',
  right: 'Right',
  sprint: 'Sprint',
  space: 'Jump / handbrake',
  interact: 'Drive / get out',
  ride: 'Ride as passenger',
  recover: 'Return to road',
  map: 'Map',
  talk: 'Talk',
  camera: 'Change camera',
} as const;
export type Action = keyof typeof ACTIONS;
export type Bindings = Record<Action, string>;

export const DEFAULT_BINDINGS: Bindings = {
  forward: 'KeyW', back: 'KeyS', left: 'KeyA', right: 'KeyD', sprint: 'ShiftLeft', space: 'Space',
  interact: 'KeyE', ride: 'KeyF', recover: 'KeyR', map: 'KeyM', talk: 'KeyV', camera: 'KeyC',
};
/** Always work as well as the chosen keys. */
const ALTERNATES: Record<string, Action> = { ArrowUp: 'forward', ArrowDown: 'back', ArrowLeft: 'left', ArrowRight: 'right', ShiftRight: 'sprint' };
const RESERVED = new Set(['Escape', 'Tab', ...Object.keys(ALTERNATES)]);
const STORAGE = 'hydverse.keys';

/** Gives an action a new key. A key already in use swaps, so no action is left without one. */
export function rebind(bindings: Bindings, action: Action, code: string): Bindings | null {
  if (RESERVED.has(code)) return null;
  const next = { ...bindings, [action]: code };
  for (const other of Object.keys(bindings) as Action[]) if (other !== action && bindings[other] === code) next[other] = bindings[action];
  return next;
}

export function parseBindings(text: string | null): Bindings {
  try {
    const saved = JSON.parse(text ?? '{}') as Partial<Record<string, unknown>>;
    const merged = { ...DEFAULT_BINDINGS };
    for (const a of Object.keys(ACTIONS) as Action[]) if (typeof saved[a] === 'string') merged[a] = saved[a];
    const usable = new Set(Object.values(merged)).size === Object.keys(merged).length && !Object.values(merged).some((c) => RESERVED.has(c));
    return usable ? merged : { ...DEFAULT_BINDINGS };
  } catch {
    return { ...DEFAULT_BINDINGS };
  }
}

export function loadBindings(): Bindings {
  try {
    return parseBindings(localStorage.getItem(STORAGE));
  } catch {
    return { ...DEFAULT_BINDINGS };
  }
}
export function saveBindings(bindings: Bindings): void {
  try {
    localStorage.setItem(STORAGE, JSON.stringify(bindings));
  } catch { /* private browsing: keys last for this visit */ }
}

export function keyLabel(code: string): string {
  return code.replace(/^Key|^Digit/, '').replace(/^Shift(Left|Right)$/, '$1 Shift').replace(/([a-z])([A-Z])/g, '$1 $2');
}

/** Physical key codes, so WASD keeps its shape on other keyboard layouts. */
export class Input {
  bindings = loadBindings();
  /** Set while a menu is open. */
  paused = false;
  private readonly held = new Set<string>();
  private readonly pressed = new Set<Action>();
  private readonly abort = new AbortController();
  private readonly talk: (down: boolean) => void;
  private freeing = false;
  private talkKey: string | null = null;

  constructor(canvas: HTMLCanvasElement, on: { look(dx: number, dy: number): void; map(): void; camera(): void; menu(): void; talk(down: boolean): void }) {
    const { signal } = this.abort;
    const clear = () => {
      this.held.clear();
      this.pressed.clear();
      this.stopTalking();
    };
    this.talk = on.talk;
    window.addEventListener('keydown', (e) => {
      if (e.ctrlKey || e.metaKey || e.altKey || this.paused) return;
      if (e.target instanceof HTMLElement) {
        if (e.target.closest('input, select, textarea, dialog')) return;
        // A focused button only needs the keys that press it.
        if (e.target.closest('button, a') && (e.code === 'Space' || e.code === 'Enter')) return;
      }
      if (e.code === 'Escape') {
        // Otherwise the same press closes the dialog it opens.
        e.preventDefault();
        return on.menu();
      }
      const action = this.actionFor(e.code);
      if (!action) return;
      e.preventDefault();
      this.held.add(e.code);
      if (e.repeat) return;
      if (action === 'map') on.map();
      else if (action === 'camera') on.camera();
      else if (action === 'talk') {
        this.talkKey = e.code;
        on.talk(true);
      }
      else this.pressed.add(action);
    }, { signal });
    window.addEventListener('keyup', (e) => {
      this.held.delete(e.code);
      if (e.code === this.talkKey) this.stopTalking();
    }, { signal });
    window.addEventListener('blur', clear, { signal });
    document.addEventListener('visibilitychange', clear, { signal });
    canvas.addEventListener('click', () => {
      // Refused by some browsers straight after Escape. The game works without it.
      if (!this.paused) void Promise.resolve(canvas.requestPointerLock?.()).catch(() => {});
    }, { signal });
    document.addEventListener('pointerlockchange', () => {
      if (document.pointerLockElement) return;
      if (this.freeing) {
        this.freeing = false;
        return;
      }
      clear();
      // The browser takes Escape for itself while the pointer is locked.
      if (!this.paused && document.hasFocus()) on.menu();
    }, { signal });
    document.addEventListener('mousemove', (e) => {
      if (document.pointerLockElement === canvas) on.look(e.movementX, e.movementY);
    }, { signal });
  }

  /** Sent straight away rather than once a frame, because frames stop in a hidden tab. */
  private stopTalking(): void {
    if (this.talkKey === null) return;
    this.talkKey = null;
    this.talk(false);
  }

  private actionFor(code: string): Action | undefined {
    return (Object.keys(this.bindings) as Action[]).find((a) => this.bindings[a] === code) ?? ALTERNATES[code];
  }

  /** Shows the cursor without treating it as a request for the menu. */
  freeCursor(): void {
    if (!document.pointerLockElement) return;
    this.freeing = true;
    document.exitPointerLock();
  }

  pause(paused: boolean): void {
    this.paused = paused;
    this.held.clear();
    this.pressed.clear();
    this.stopTalking();
    if (paused && document.pointerLockElement) document.exitPointerLock();
    // Closing a panel puts focus back on its button, where Space would open it again instead of braking.
    if (!paused && document.activeElement instanceof HTMLButtonElement) document.activeElement.blur();
  }

  holds(action: Action): boolean {
    return [...this.held].some((c) => this.actionFor(c) === action);
  }

  /** Reads one step. Single presses are handed out once. */
  read(yaw: number): PlayerInput {
    const down = new Set([...this.held].map((c) => this.actionFor(c)));
    const once = (a: Action) => this.pressed.delete(a);
    return {
      forward: Number(down.has('forward')) - Number(down.has('back')),
      turn: Number(down.has('right')) - Number(down.has('left')),
      space: down.has('space'),
      sprint: down.has('sprint'),
      yaw,
      interact: once('interact'),
      ride: once('ride'),
      recover: once('recover'),
    };
  }

  dispose(): void {
    this.stopTalking();
    this.abort.abort();
    if (document.pointerLockElement) document.exitPointerLock();
  }
}
