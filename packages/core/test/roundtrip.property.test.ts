// The round-trip properties behind "LDraw is import and export only, and loses nothing":
// 1. export(import(x)) holds the same content as x, for random LDraw documents written in random styles.
// 2. A random assembly without an LDraw document comes back with the same parts.
// 3. Edits to parts inside repeated submodels come back where they were put.
import fc from "fast-check";
import { describe, expect, it } from "vitest";
import {
  type Assembly,
  compose,
  exportLDraw,
  IDENTITY,
  importLDraw,
  importLDrawText,
  parseAssembly,
  parseLDraw,
  type Transform,
} from "../src/index.ts";

const RUNS = 200;

const number = fc.oneof(
  fc.integer({ min: -400, max: 400 }),
  fc.double({ noNaN: true, noDefaultInfinity: true, min: -1e6, max: 1e6 }),
  fc.constantFrom(-0, 0.5, 1e-9, -1e21),
);
const transform = fc.array(number, { minLength: 12, maxLength: 12 }).map((values) => values as unknown as Transform);
const rotations: readonly Transform[] = [
  [0, 0, 0, 1, 0, 0, 0, 1, 0, 0, 0, 1],
  [0, 0, 0, 0, 0, 1, 0, 1, 0, -1, 0, 0],
  [0, 0, 0, -1, 0, 0, 0, 1, 0, 0, 0, -1],
  [0, 0, 0, 1, 0, 0, 0, -1, 0, 0, 0, -1],
];
const rigid = fc
  .tuple(fc.constantFrom(...rotations), fc.integer({ min: -200, max: 200 }), fc.integer({ min: -200, max: 200 }))
  .map(([[, , , ...m], x, y]): Transform => [x, y, 0, ...m] as unknown as Transform);
const colour = fc.oneof(fc.constantFrom(16, 0, 4, 15, 24, 72), fc.integer({ min: 0x2000000, max: 0x2ffffff }));
const partName = fc.constantFrom("3001.dat", "3001.DAT", "s\\3001s01.dat", "3069b.dat", "foo bar.dat", "4865a.dat");
const metaText = fc.oneof(
  fc.constantFrom("0 STEP", "0 ROTSTEP 0 90 0 ABS", "0 BFC CERTIFY CCW", "0 BFC INVERTNEXT", "0 Author: Someone", "0"),
  fc
    .string({ minLength: 1, maxLength: 20 })
    .map((s) => `0 // ${s.replace(/[\r\n]/g, " ").trim()}`)
    .filter((s) => !/^0\s+(FILE|NOFILE|!DATA)/i.test(s)),
);
const geomText = fc.constantFrom(
  "2 24 0 0 0 1 1 1",
  "3 16 0 0 0 1 0 0 0 1 0",
  "4 4 0 0 0 1 0 0 1 1 0 0 1 0",
  "5 24 0 0 0 1 1 1 2 2 2 3 3 3",
);

interface GenLine {
  readonly kind: "meta" | "geom" | "part" | "sub";
  readonly text?: string;
  readonly colour?: number;
  readonly transform?: Transform;
  readonly name?: string;
  readonly target?: number;
}

/** A random document: file i may only reference files after it, so there are no cycles. */
const documentSpec = fc.record({
  mpd: fc.boolean(),
  nofile: fc.boolean(),
  data: fc.boolean(),
  files: fc.array(
    fc.array(
      fc.oneof(
        { weight: 2, arbitrary: metaText.map((text): GenLine => ({ kind: "meta", text })) },
        { weight: 1, arbitrary: geomText.map((text): GenLine => ({ kind: "geom", text })) },
        {
          weight: 4,
          arbitrary: fc
            .record({ colour, transform, name: partName })
            .map((line): GenLine => ({ kind: "part", ...line })),
        },
        {
          weight: 2,
          arbitrary: fc
            .record({ colour, transform, target: fc.nat(4) })
            .map((line): GenLine => ({ kind: "sub", ...line })),
        },
      ),
      { maxLength: 8 },
    ),
    { minLength: 1, maxLength: 4 },
  ),
});

/** Writes a number in one of the spellings LDraw files use in practice; all parse back to the same value. */
function spell(n: number, style: number): string {
  if (Object.is(n, -0)) return style % 2 ? "-0" : "-0.000";
  if (Number.isInteger(n) && Math.abs(n) < 1e6 && style % 3 === 0) return `${n}.000`;
  if (style % 5 === 0) return n.toExponential();
  return String(n);
}

function writeDocument(spec: Spec, style: number): string {
  const lines: string[] = [];
  const pad = (): string => (style % 4 === 0 ? "   " : " ");
  const names = spec.files.map((_, index) => (index === 0 ? "main.ldr" : `sub ${index}.ldr`));
  const mpd = spec.mpd || spec.files.length > 1;
  spec.files.forEach((file, fileIndex) => {
    if (mpd) lines.push(`0 FILE ${names[fileIndex]}`);
    for (const line of file) {
      if (line.kind === "meta" || line.kind === "geom") lines.push(line.text ?? "");
      else {
        const target = line.kind === "sub" ? fileIndex + 1 + (line.target ?? 0) : -1;
        const name = line.kind === "part" ? line.name : names[target];
        if (name === undefined) continue; // a sub line with no later file to point at
        const c = line.colour ?? 16;
        const colourText = c >= 0x2000000 && style % 2 ? `0x${c.toString(16)}` : String(c);
        lines.push(`${["1", colourText, ...(line.transform ?? []).map((n) => spell(n, style))].join(pad())} ${name}`);
      }
      if (style % 7 === 0) lines.push("");
    }
    if (mpd && spec.nofile) lines.push("0 NOFILE");
  });
  if (mpd && spec.data) lines.push("0 !DATA notes.txt", "0 !: aGVsbG8=");
  return lines.join(style % 3 === 0 ? "\r\n" : "\n");
}

type Spec = {
  mpd: boolean;
  nofile: boolean;
  data: boolean;
  files: GenLine[][];
};

describe("LDraw round trip", () => {
  it("export(import(x)) holds the same content as x", () => {
    fc.assert(
      fc.property(documentSpec, fc.nat(1000), (spec, style) => {
        const text = writeDocument(spec, style);
        const original = parseLDraw(text);
        const assembly = importLDraw(original, { id: "x" });
        expect(parseAssembly(JSON.parse(JSON.stringify(assembly))).ok).toBe(true);
        expect(parseLDraw(exportLDraw(assembly))).toEqual(original);
      }),
      { numRuns: RUNS },
    );
  });

  it("an assembly without an LDraw document comes back with the same parts", () => {
    const ldrawId = fc.constantFrom("3001", "s/3001s01", "3069b", "foo bar", "x.ldr");
    const parts = fc.array(fc.record({ ldraw: ldrawId, colour, transform }), { maxLength: 30 });
    fc.assert(
      fc.property(parts, (generated) => {
        const assembly: Assembly = {
          format: "brickleton.assembly",
          version: 0,
          id: "a",
          name: "A",
          parts: generated.map((part, index) => ({ id: `p${index.toString(36)}`, ...part })),
          connections: [],
          tags: [],
          state: { parts: {} },
          nextPartId: generated.length,
        };
        expect(parseAssembly(JSON.parse(JSON.stringify(assembly))).ok).toBe(true);
        const again = importLDrawText(exportLDraw(assembly), { id: "a" });
        expect(again.parts.map(({ ldraw, colour: c, transform: t }) => ({ ldraw, colour: c, transform: t }))).toEqual(
          generated,
        );
      }),
      { numRuns: RUNS },
    );
  });

  it("edits to parts in repeated submodels come back where they were put", () => {
    // Submodels placed by rigid transforms so the export can always solve for local positions.
    const rigidSpec = documentSpec.chain((spec) =>
      fc.array(rigid, { minLength: 64, maxLength: 64 }).map((pool): Spec => {
        let next = 0;
        const files = spec.files.map((file) =>
          file.map(
            (line): GenLine => (line.kind === "sub" ? { ...line, transform: pool[next++ % 64] ?? IDENTITY } : line),
          ),
        );
        return { ...spec, files };
      }),
    );
    fc.assert(
      fc.property(
        rigidSpec,
        fc.nat(1000),
        fc.array(
          fc.tuple(
            fc.nat(),
            rigid,
            colour.filter((c) => c !== 16),
          ),
          { maxLength: 5 },
        ),
        (spec, style, edits) => {
          const assembly = importLDrawText(writeDocument(spec, style), { id: "x" });
          if (assembly.parts.length === 0) return;
          const parts = [...assembly.parts];
          for (const [which, move, newColour] of edits) {
            const index = which % parts.length;
            const part = parts[index];
            if (part) parts[index] = { ...part, transform: compose(move, part.transform), colour: newColour };
          }
          const again = importLDrawText(exportLDraw({ ...assembly, parts }), { id: "x" });
          expect(again.parts.map((part) => part.ldraw)).toEqual(parts.map((part) => part.ldraw));
          again.parts.forEach((part, index) => {
            const expected = parts[index];
            expect(part.colour).toBe(expected?.colour);
            part.transform.forEach((value, k) => {
              const want = expected?.transform[k] ?? Number.NaN;
              expect(Math.abs(value - want)).toBeLessThanOrEqual(1e-9 * Math.max(1, Math.abs(want)));
            });
          });
        },
      ),
      { numRuns: RUNS },
    );
  });
});
