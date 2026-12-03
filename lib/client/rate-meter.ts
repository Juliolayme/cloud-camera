/**
 * Sliding-window byte-rate meter. Pure, testable (inject `now`).
 * Used for both recorder data generation rate and upload throughput.
 */
export class RateMeter {
  private samples: { t: number; bytes: number }[] = [];
  private total = 0;

  constructor(
    private windowMs = 10_000,
    private now: () => number = () => Date.now(),
  ) {}

  add(bytes: number): void {
    const t = this.now();
    this.samples.push({ t, bytes });
    this.total += bytes;
    this.prune(t);
  }

  private prune(t: number) {
    const cutoff = t - this.windowMs;
    while (this.samples.length && this.samples[0].t < cutoff) this.samples.shift();
  }

  /** Bytes per second over the window (0 if no samples). */
  bytesPerSecond(): number {
    const t = this.now();
    this.prune(t);
    if (this.samples.length === 0) return 0;
    const span = Math.max(1000, t - this.samples[0].t);
    const sum = this.samples.reduce((n, s) => n + s.bytes, 0);
    return (sum * 1000) / span;
  }

  megabitsPerSecond(): number {
    return (this.bytesPerSecond() * 8) / 1_000_000;
  }

  totalBytes(): number {
    return this.total;
  }

  reset(): void {
    this.samples = [];
    this.total = 0;
  }
}
