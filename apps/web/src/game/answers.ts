// Answers worked out off the main thread, kept by question. A question still being worked out reads as pending (no
// answer yet, and it isn't asked twice). A question whose working out was stopped before it answered (the worker was
// dropped) is forgotten, not kept as an empty answer, so the next time it's wanted it is asked again.

const PENDING = Symbol("pending");

export class Answers<T> {
  readonly #kept = new Map<string, T | typeof PENDING>();

  /**
   * The answer to `key`, or undefined while it is being worked out. When nothing is known yet `ask` is called; its
   * promise gives the answer, or undefined if the question was dropped. `ready` is called when an answer arrives.
   */
  get(key: string, ask: () => Promise<T | undefined>, ready: () => void): T | undefined {
    const had = this.#kept.get(key);
    if (had === PENDING) return undefined;
    if (had !== undefined) return had;
    this.#kept.set(key, PENDING);
    void ask().then((answer) => {
      // Cleared while it was being worked out: the answer is for a question nobody is asking now.
      if (this.#kept.get(key) !== PENDING) return;
      if (answer === undefined) {
        this.#kept.delete(key);
        return;
      }
      this.#kept.set(key, answer);
      ready();
    });
    return undefined;
  }

  /** Whether any question is still being worked out. */
  pending(): boolean {
    for (const v of this.#kept.values()) if (v === PENDING) return true;
    return false;
  }

  clear(): void {
    this.#kept.clear();
  }
}
