/** Runs keyed jobs a few at a time. A job asked for again while it runs, runs once more afterwards. */
const PARALLEL = 3;

export class Jobs {
  private readonly timers = new Map<string, { id: ReturnType<typeof setTimeout>; since: number }>();
  private readonly queue = new Set<string>();
  private readonly running = new Set<string>();
  private closed = false;

  constructor(
    /** Must not reject. */
    private readonly work: (key: string) => Promise<void>,
    private readonly onChange: () => void,
  ) {}

  get busy(): boolean {
    return this.timers.size + this.queue.size + this.running.size > 0;
  }

  /** Run `key` once nothing has asked for it for `delay` ms, at most `maxWait` ms after the first. */
  poke(key: string, delay = 0, maxWait = delay): void {
    if (this.closed) return;
    const timer = this.timers.get(key);
    const since = timer?.since ?? Date.now();
    clearTimeout(timer?.id);
    const wait = Math.max(0, Math.min(delay, since + maxWait - Date.now()));
    this.timers.set(key, { since, id: setTimeout(() => this.start(key), wait) });
    this.onChange();
  }

  /** Start everything that waits. */
  flush(): void {
    for (const [key, timer] of [...this.timers]) {
      clearTimeout(timer.id);
      this.start(key);
    }
  }

  close(): void {
    this.closed = true;
    for (const timer of this.timers.values()) clearTimeout(timer.id);
    this.timers.clear();
    this.queue.clear();
  }

  private start(key: string): void {
    this.timers.delete(key);
    this.queue.add(key);
    this.pump();
  }

  private pump(): void {
    for (const key of [...this.queue]) {
      if (this.running.size >= PARALLEL) return;
      if (this.running.has(key)) continue;
      this.queue.delete(key);
      this.running.add(key);
      void this.work(key).finally(() => {
        this.running.delete(key);
        if (!this.closed) this.pump();
        this.onChange();
      });
    }
  }
}
