import type { DriveInput } from '@hydverse/sim';

/** Physical key codes, so WASD keeps its shape on other layouts. */
export class KeyboardInput {
  private readonly held = new Set<string>();
  private readonly abort = new AbortController();

  constructor(onReset: () => void) {
    const { signal } = this.abort;
    window.addEventListener('keydown', (e) => {
      const el = e.target;
      if (e.ctrlKey || e.metaKey || e.altKey) return;
      // Leave Space and arrows to focused controls.
      if (el instanceof HTMLElement && el.closest('input, select, button, textarea, a')) return;
      if (e.code === 'Space' || e.code.startsWith('Arrow')) e.preventDefault();
      if (e.code === 'KeyR' && !e.repeat) onReset();
      this.held.add(e.code);
    }, { signal });
    window.addEventListener('keyup', (e) => this.held.delete(e.code), { signal });
    window.addEventListener('blur', () => this.held.clear(), { signal });
    document.addEventListener('visibilitychange', () => this.held.clear(), { signal });
  }

  read(): DriveInput {
    const axis = (plus: string[], minus: string[]) =>
      Number(plus.some((k) => this.held.has(k))) - Number(minus.some((k) => this.held.has(k)));
    return {
      throttle: axis(['KeyW', 'ArrowUp'], ['KeyS', 'ArrowDown']),
      steer: axis(['KeyD', 'ArrowRight'], ['KeyA', 'ArrowLeft']),
      handbrake: this.held.has('Space'),
    };
  }

  dispose(): void {
    this.abort.abort();
  }
}
