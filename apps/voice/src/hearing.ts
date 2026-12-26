import { VOICE_ENTER, VOICE_EXIT } from '@hydverse/protocol';

export interface Place { x: number; y: number; z: number }

/** Decides who may hear whom, from server positions only. Anyone without a position hears and is heard by nobody. */
export class Hearing {
  private readonly heard = new Map<string, Set<string>>();
  /** Listener to the people they chose not to hear */
  private readonly muted = new Map<string, Set<string>>();
  /** Works in both directions */
  private readonly blocked = new Map<string, Set<string>>();
  private places: ReadonlyMap<string, Place> = new Map();

  constructor(private readonly onChange: (listener: string, speaker: string, allowed: boolean) => void) {}

  allowed(listener: string, speaker: string): boolean {
    return this.heard.get(listener)?.has(speaker) ?? false;
  }

  update(places: ReadonlyMap<string, Place>): void {
    this.places = places;
    for (const [listener, speakers] of this.heard) {
      for (const speaker of [...speakers]) if (!this.should(listener, speaker, VOICE_EXIT)) this.set(listener, speaker, false);
    }
    for (const listener of places.keys()) {
      for (const speaker of places.keys()) {
        if (!this.allowed(listener, speaker) && this.should(listener, speaker, VOICE_ENTER, true)) this.set(listener, speaker, true);
      }
    }
  }

  /** Takes effect at once, without waiting for the next position update. */
  mute(listener: string, speaker: string, on: boolean): void {
    this.mark(this.muted, listener, speaker, on);
  }
  block(by: string, other: string, on: boolean): void {
    this.mark(this.blocked, by, other, on);
  }

  /** Forgets someone who left for good. */
  forget(id: string): void {
    for (const choices of [this.muted, this.blocked]) {
      choices.delete(id);
      for (const set of choices.values()) set.delete(id);
    }
  }

  private mark(choices: Map<string, Set<string>>, from: string, to: string, on: boolean): void {
    if (from === to) return;
    const set = choices.get(from) ?? new Set();
    if (on) set.add(to);
    else set.delete(to);
    choices.set(from, set);
    this.update(this.places);
  }

  private should(listener: string, speaker: string, range: number, inclusive = false): boolean {
    if (listener === speaker) return false;
    const a = this.places.get(listener);
    const b = this.places.get(speaker);
    if (!a || !b) return false;
    if (this.muted.get(listener)?.has(speaker) || this.blocked.get(listener)?.has(speaker) || this.blocked.get(speaker)?.has(listener)) return false;
    const d = Math.hypot(a.x - b.x, a.y - b.y, a.z - b.z);
    // A broken position gives NaN, which fails both comparisons.
    return inclusive ? d <= range : d < range;
  }

  private set(listener: string, speaker: string, on: boolean): void {
    let speakers = this.heard.get(listener);
    if (!speakers) this.heard.set(listener, (speakers = new Set()));
    if (on) speakers.add(speaker);
    else speakers.delete(speaker);
    this.onChange(listener, speaker, on);
  }
}
