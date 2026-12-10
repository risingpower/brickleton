import { describe, expect, it } from "vitest";
import {
  asOneStep,
  type BookletModel,
  type BookletStep,
  parseBookletSteps,
  STEPS_FORMAT,
  STEPS_VERSION,
  type StepPart,
  stepNeeds,
  stillToPlace,
  subBuilds,
} from "../src/index.ts";

const step: BookletStep = {
  id: "b1p2s1",
  number: 1,
  sub: false,
  page: "bk1_p002.png",
  at: [0.1, 0.5],
  parts: [
    { ldraw: "3001", colour: 4, qty: 2 },
    { ldraw: "3023", colour: 15, qty: 1 },
  ],
  unknown: 0,
  maybe: [],
};
const file = { format: STEPS_FORMAT, version: STEPS_VERSION, set: "60000-1", models: [{ key: "b1m1", steps: [step] }] };

describe("booklet steps", () => {
  it("reads a steps file", () => {
    const read = parseBookletSteps(JSON.parse(JSON.stringify(file)));
    expect(read.ok).toBe(true);
    if (read.ok) expect(read.steps.models[0]?.steps[0]).toEqual(step);
  });

  it("says what is wrong with a bad one", () => {
    const broken = {
      ...file,
      models: [{ key: "b1m1", steps: [{ ...step, page: "../secret.png", parts: [{ qty: 0 }] }] }],
    };
    const read = parseBookletSteps(broken);
    expect(read.ok).toBe(false);
    if (!read.ok) {
      expect(read.errors).toContain("$.models[0].steps[0].page: not a file name or null");
      expect(read.errors).toContain("$.models[0].steps[0].parts[0].qty: not a positive count");
    }
    expect(parseBookletSteps({ ...file, version: 3 }).ok).toBe(false);
  });

  it("still reads version 1, which had no candidates", () => {
    const { maybe: _, ...v1Step } = step;
    const read = parseBookletSteps({ ...file, version: 1, models: [{ key: "b1m1", steps: [v1Step] }] });
    expect(read.ok).toBe(true);
    if (read.ok) {
      expect(read.steps.version).toBe(STEPS_VERSION);
      expect(read.steps.models[0]?.steps[0]).toEqual(step);
    }
  });

  it("counts a placed candidate against the pieces the reader couldn't identify", () => {
    const unread: BookletStep = {
      ...step,
      unknown: 1,
      maybe: [
        { ldraw: "4515", colour: 0, qty: 2 },
        { ldraw: "3005", colour: 4, qty: 1 },
      ],
    };
    expect(stepNeeds(unread, [])).toEqual({ left: step.parts, unknown: 1, maybe: unread.maybe });
    // A listed part is the step's own, not a candidate; another colour is neither.
    expect(stepNeeds(unread, [{ ldraw: "4515", colour: 1 }]).unknown).toBe(1);
    // The candidate fills the unidentified piece, and then no more are offered.
    expect(
      stepNeeds(unread, [
        { ldraw: "3001", colour: 4 },
        { ldraw: "4515", colour: 0 },
      ]),
    ).toEqual({ left: [{ ldraw: "3001", colour: 4, qty: 1 }, step.parts[1]], unknown: 0, maybe: [] });
    // A listed part placed more often than asked doesn't count as the unidentified one unless it's a candidate.
    const listedToo: BookletStep = { ...unread, maybe: [{ ldraw: "3001", colour: 4, qty: 1 }] };
    expect(stepNeeds(listedToo, [{ ldraw: "3001", colour: 4 }]).unknown).toBe(1);
    expect(
      stepNeeds(listedToo, [
        { ldraw: "3001", colour: 4 },
        { ldraw: "3001", colour: 4 },
        { ldraw: "3001", colour: 4 },
      ]).unknown,
    ).toBe(0);
  });

  it("puts what a known build has on the step first among the candidates", () => {
    const unread: BookletStep = { ...step, unknown: 1, maybe: [{ ldraw: "4515", colour: 0, qty: 2 }] };
    const known = [
      { ldraw: "3001", colour: 4 },
      { ldraw: "3001", colour: 4 },
      { ldraw: "3023", colour: 15 },
      { ldraw: "60219", colour: 0 },
    ];
    expect(stepNeeds(unread, [], known).maybe).toEqual([
      { ldraw: "60219", colour: 0, qty: 1 },
      { ldraw: "4515", colour: 0, qty: 2 },
    ]);
    expect(stepNeeds(unread, [{ ldraw: "60219", colour: 0 }], known)).toMatchObject({ unknown: 0, maybe: [] });
  });

  it("counts what is placed against what the step asks for", () => {
    expect(stillToPlace(step, [])).toEqual(step.parts);
    expect(stillToPlace(step, [{ ldraw: "3001", colour: 4 }])).toEqual([
      { ldraw: "3001", colour: 4, qty: 1 },
      { ldraw: "3023", colour: 15, qty: 1 },
    ]);
    // Another colour, or a part the step doesn't ask for, takes nothing off.
    expect(
      stillToPlace(step, [
        { ldraw: "3001", colour: 1 },
        { ldraw: "3005", colour: 4 },
      ]),
    ).toEqual(step.parts);
    expect(
      stillToPlace(step, [
        { ldraw: "3001", colour: 4 },
        { ldraw: "3001", colour: 4 },
        { ldraw: "3001", colour: 4 },
        { ldraw: "3023", colour: 15 },
      ]),
    ).toEqual([]);
  });
});

describe("pieces built apart", () => {
  const s = (id: string, sub: boolean, parts: StepPart[] = [], unknown = 0, maybe: StepPart[] = []): BookletStep => ({
    ...step,
    id,
    sub,
    parts,
    unknown,
    maybe,
  });
  const brick: StepPart = { ldraw: "3001", colour: 4, qty: 2 };
  const plate: StepPart = { ldraw: "3023", colour: 1, qty: 1 };

  it("finds each callout's smaller steps, with the step beside them where the reader listed the piece there", () => {
    const model: BookletModel = {
      key: "b1m1",
      steps: [
        s("1", false, [plate]),
        // The callout's steps list nothing: the reader listed the piece's parts on step 2.
        s("2", false, [brick]),
        s("2.1", true),
        { ...s("2.2", true), number: 2 },
        s("3", false, [plate]),
        // Nothing anywhere: no piece.
        s("4", false),
        s("4.1", true),
        // The callout's steps list their own parts: step 5's go on the model, the piece is the callout.
        s("5", false, [plate]),
        s("5.1", true, [], 1),
        { ...s("5.2", true, [brick]), number: 2 },
      ],
    };
    expect(subBuilds(model)).toEqual([
      [1, 2, 3],
      [8, 9],
    ]);
    // A callout before anything is on the model is the model, not a piece built apart from it.
    expect(subBuilds({ key: "b1m1", steps: [s("1.1", true, [brick]), s("1", false)] })).toEqual([]);
    expect(subBuilds({ key: "b1m1", steps: [s("1", false, [brick]), s("1.1", true), s("1.2", true)] })).toEqual([]);
  });

  it("starts another piece where a callout's steps count from 1 again", () => {
    const n = (step: BookletStep, number: number): BookletStep => ({ ...step, number });
    const model: BookletModel = {
      key: "b1m1",
      steps: [
        s("1", false, [plate]),
        n(s("1.1", true, [brick]), 1),
        n(s("1.2", true, [brick]), 2),
        n(s("2.1", true, [plate]), 1),
        n(s("2.2", true, [plate]), 2),
      ],
    };
    expect(subBuilds(model)).toEqual([
      [1, 2],
      [3, 4],
    ]);
  });

  it("reads a piece as one step: its steps' parts added up, its candidates the most any step offers", () => {
    const model: BookletModel = {
      key: "b1m1",
      steps: [
        s("2", false, [brick, plate], 1, [{ ...plate, colour: 2 }]),
        s("2.1", true, [brick], 0, []),
        s("2.2", true, [], 1, [{ ...plate, colour: 2, qty: 3 }]),
      ],
    };
    const one = asOneStep(model, [0, 1, 2]);
    expect(one?.id).toBe("2");
    expect(one?.parts).toEqual([{ ...brick, qty: 4 }, plate]);
    expect(one?.unknown).toBe(2);
    expect(one?.maybe).toEqual([{ ...plate, colour: 2, qty: 3 }]);
    expect(asOneStep(model, [])).toBeUndefined();
  });
});
