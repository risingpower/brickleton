import { describe, expect, it } from "vitest";
import { Answers } from "../src/game/answers.ts";

const later = <T>() => {
  let resolve: (value: T) => void = () => {};
  const promise = new Promise<T>((r) => {
    resolve = r;
  });
  return { promise, resolve };
};
const settle = () => new Promise((r) => setTimeout(r, 0));

describe("answers worked out off the main thread", () => {
  it("asks once, reads as pending meanwhile, then keeps the answer", async () => {
    const answers = new Answers<number[]>();
    const reply = later<number[] | undefined>();
    let asked = 0;
    let readied = 0;
    const get = () =>
      answers.get(
        "a",
        () => {
          asked++;
          return reply.promise;
        },
        () => readied++,
      );
    expect(get()).toBeUndefined();
    expect(get()).toBeUndefined();
    expect(answers.pending()).toBe(true);
    reply.resolve([1, 2]);
    await settle();
    expect(get()).toEqual([1, 2]);
    expect(asked).toBe(1);
    expect(readied).toBe(1);
    expect(answers.pending()).toBe(false);
  });

  it("forgets a question whose working out was dropped, so it is asked again (found by review)", async () => {
    // Hold part A (a search starts), pick part B (A's search is stopped), pick A again: A must be searched again,
    // not shown as fitting nowhere.
    const answers = new Answers<number[]>();
    const first = later<number[] | undefined>();
    let asked = 0;
    const ask = (reply: Promise<number[] | undefined>) => () => {
      asked++;
      return reply;
    };
    expect(answers.get("A", ask(first.promise), () => {})).toBeUndefined();
    first.resolve(undefined);
    await settle();
    expect(answers.pending()).toBe(false);
    const second = later<number[] | undefined>();
    expect(answers.get("A", ask(second.promise), () => {})).toBeUndefined();
    second.resolve([7]);
    await settle();
    expect(answers.get("A", ask(Promise.resolve([0])), () => {})).toEqual([7]);
    expect(asked).toBe(2);
  });

  it("keeps an empty answer that really is empty", async () => {
    const answers = new Answers<number[]>();
    answers.get(
      "a",
      () => Promise.resolve([]),
      () => {},
    );
    await settle();
    let asked = false;
    expect(
      answers.get(
        "a",
        () => {
          asked = true;
          return Promise.resolve([1]);
        },
        () => {},
      ),
    ).toEqual([]);
    expect(asked).toBe(false);
  });

  it("drops an answer that arrives after it was cleared", async () => {
    const answers = new Answers<number[]>();
    const reply = later<number[] | undefined>();
    answers.get(
      "a",
      () => reply.promise,
      () => {},
    );
    answers.clear();
    reply.resolve([1]);
    await settle();
    expect(answers.pending()).toBe(false);
    expect(
      answers.get(
        "a",
        () => new Promise(() => {}),
        () => {},
      ),
    ).toBeUndefined();
  });
});
