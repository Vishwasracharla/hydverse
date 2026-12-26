import { IDLE, type PlayerInput } from '@hydverse/sim';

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
  voice: 'Whisper, talk or shout',
  horn: 'Horn',
  camera: 'Change camera',
  photo: 'Photo mode',
  hide: 'Hide the display',
  help: 'Show keys',
} as const;
export type Action = keyof typeof ACTIONS;
export type Bindings = Record<Action, string>;

export const DEFAULT_BINDINGS: Bindings = {
  forward: 'KeyW', back: 'KeyS', left: 'KeyA', right: 'KeyD', sprint: 'ShiftLeft', space: 'Space',
  interact: 'KeyE', ride: 'KeyF', recover: 'KeyR', map: 'KeyM', talk: 'KeyV', voice: 'KeyB', horn: 'KeyN', camera: 'KeyC',
  photo: 'KeyP', hide: 'KeyG', help: 'KeyH',
};
/** Added after keys could first be saved, so a saved choice may already use their usual key. */
const LATER: readonly Action[] = ['voice', 'horn', 'photo', 'hide', 'help'];
const SPARE = ['KeyP', 'KeyG', 'KeyH', 'KeyJ', 'KeyK', 'KeyL', 'KeyU', 'KeyO', 'KeyI', 'KeyY', 'KeyN', 'KeyB', 'KeyT', 'KeyX', 'KeyZ'];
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
    for (const a of LATER) {
      const taken = (code: string) => (Object.keys(merged) as Action[]).some((b) => b !== a && merged[b] === code);
      if (typeof saved[a] !== 'string' && taken(merged[a])) merged[a] = SPARE.find((c) => !taken(c)) ?? merged[a];
    }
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
  /** Photo mode: the keys move the camera, and dragging turns it. */
  photo = false;
  private readonly held = new Set<string>();
  private readonly pressed = new Set<Action>();
  private readonly abort = new AbortController();
  private readonly talk: (down: boolean) => void;
  private freeing = false;
  private talkKey: string | null = null;

  constructor(canvas: HTMLCanvasElement, on: {
    look(dx: number, dy: number): void; camera(): void; menu(): void; talk(down: boolean): void; voice(): void; zoom(by: number): void;
    /** Keys that open or change something on the display */
    show(what: 'map' | 'photo' | 'hide' | 'help'): void;
  }) {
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
      if (!action) {
        this.held.add(e.code);
        return;
      }
      e.preventDefault();
      this.held.add(e.code);
      if (e.repeat) return;
      if (action === 'map' || action === 'photo' || action === 'hide' || action === 'help') on.show(action);
      else if (action === 'camera') on.camera();
      else if (action === 'voice') on.voice();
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
      if (!this.paused && !this.photo) void Promise.resolve(canvas.requestPointerLock?.()).catch(() => {});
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
      if (document.pointerLockElement === canvas || (dragging && this.photo)) on.look(e.movementX, e.movementY);
    }, { signal });
    let dragging = false;
    canvas.addEventListener('pointerdown', () => { dragging = true; }, { signal });
    for (const end of ['pointerup', 'pointercancel', 'blur'] as const) window.addEventListener(end, () => { dragging = false; }, { signal });
    canvas.addEventListener('wheel', (e) => {
      if (!this.photo) return;
      e.preventDefault();
      on.zoom(Math.sign(e.deltaY));
    }, { signal, passive: false });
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

  /** Which way the photo camera is asked to go. E and Q also work for up and down. */
  photoMove(): { forward: number; right: number; up: number; fast: boolean } {
    const down = (a: Action) => Number(this.holds(a));
    return {
      forward: down('forward') - down('back'), right: down('right') - down('left'),
      up: Number(this.held.has('KeyE') || this.holds('space')) - Number(this.held.has('KeyQ')), fast: this.holds('sprint'),
    };
  }

  /** Reads one step. Single presses are handed out once. */
  read(yaw: number): PlayerInput {
    if (this.photo) {
      this.pressed.clear();
      return { ...IDLE, yaw };
    }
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
