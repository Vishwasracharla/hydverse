/** Allows a number of attempts a minute from each address. Addresses are forgotten once they are quiet, and never logged. */
export class IpLimiter {
  private readonly seen = new Map<string, { left: number; at: number }>();
  constructor(private readonly perMinute: number, private readonly now: () => number = () => performance.now()) {}

  take(address: string): boolean {
    if (this.perMinute === Infinity) return true;
    const now = this.now();
    if (this.seen.size > 5000) for (const [a, s] of this.seen) if (now - s.at > 60_000) this.seen.delete(a);
    const s = this.seen.get(address) ?? { left: this.perMinute, at: now };
    s.left = Math.min(this.perMinute, s.left + ((now - s.at) / 60_000) * this.perMinute);
    s.at = now;
    this.seen.set(address, s);
    if (s.left < 1) return false;
    s.left--;
    return true;
  }
}
