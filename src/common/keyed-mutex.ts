/**
 * One-at-a-time per key, in this process: `run('sub_123', fn)` waits for any
 * earlier run on the same key to finish first. Different keys run in
 * parallel. For work that calls out (Stripe, Proxmox) and so can't hold a
 * database lock while it waits. Only safe because virtman runs one instance.
 */
export class KeyedMutex {
  private readonly tails = new Map<string, Promise<unknown>>();

  run<T>(key: string, fn: () => Promise<T>): Promise<T> {
    const before = this.tails.get(key) ?? Promise.resolve();
    const run = before.then(fn);
    const tail = run.catch(() => undefined);
    this.tails.set(key, tail);
    // The last one out removes the key, so the map doesn't grow forever.
    void tail.then(() => {
      if (this.tails.get(key) === tail) this.tails.delete(key);
    });
    return run;
  }

  /** Keys with a run going or waiting. */
  get size(): number {
    return this.tails.size;
  }
}
