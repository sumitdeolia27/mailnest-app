interface Waiting { cost: number; start(): void }

/**
 * Keeps requests inside Gmail's per-user quota of 6,000 units a minute, and a few at a time.
 * Opening a message is urgent: it goes ahead of background loading.
 */
export class QuotaLimiter {
  private units: number;
  private updated = Date.now();
  private running = 0;
  private timer: ReturnType<typeof setTimeout> | null = null;
  private readonly urgent: Waiting[] = [];
  private readonly normal: Waiting[] = [];

  // A full burst plus a minute of refill is exactly the quota.
  constructor(private readonly burst = 2400, private readonly perSecond = 60, private readonly atOnce = 5) {
    this.units = burst;
  }

  run<T>(cost: number, urgent: boolean, task: () => Promise<T>): Promise<T> {
    return new Promise<T>((resolve, reject) => {
      const start = () => {
        task().then(resolve, reject).finally(() => { this.running -= 1; this.pump(); });
      };
      (urgent ? this.urgent : this.normal).push({ cost, start });
      this.pump();
    });
  }

  private pump(): void {
    const now = Date.now();
    this.units = Math.min(this.burst, this.units + ((now - this.updated) / 1000) * this.perSecond);
    this.updated = now;
    for (;;) {
      const queue = this.urgent.length ? this.urgent : this.normal;
      const next = queue[0];
      if (!next || this.running >= this.atOnce + (queue === this.urgent ? 1 : 0)) return;
      if (this.units < next.cost) {
        this.timer ??= setTimeout(() => { this.timer = null; this.pump(); }, Math.ceil(((next.cost - this.units) / this.perSecond) * 1000));
        return;
      }
      queue.shift();
      this.units -= next.cost;
      this.running += 1;
      next.start();
    }
  }
}
