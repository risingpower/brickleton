// Save-format contract tests: every assembly fixture in tests/fixtures/assemblies/ (and every
// assembly in the local data/assemblies/, when present) must pass both the JSON Schema and
// core's parseAssembly, and must survive an LDraw round trip.
import { existsSync, readdirSync, readFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { Ajv2020 } from "ajv/dist/2020.js";
import { describe, expect, it } from "vitest";
import { exportLDraw, importLDrawText, parseAssembly, parseLDraw } from "../../packages/core/src/index.ts";
import { dataRoot, describeWithLocalData } from "../helpers/local-data.ts";

const fixtures = resolve(import.meta.dirname, "../fixtures/assemblies");
const schema: unknown = JSON.parse(
  readFileSync(resolve(import.meta.dirname, "../../packages/core/schema/assembly-v0.schema.json"), "utf8"),
);
const validateSchema = new Ajv2020({ allErrors: true }).compile(schema as object);

function checkAssemblyFile(path: string): void {
  const json: unknown = JSON.parse(readFileSync(path, "utf8"));
  const schemaOk = validateSchema(json);
  expect(validateSchema.errors ?? []).toEqual([]);
  expect(schemaOk).toBe(true);
  const parsed = parseAssembly(json);
  expect(parsed.ok ? [] : parsed.errors).toEqual([]);
  if (!parsed.ok) return;
  const { assembly } = parsed;
  if (assembly.ldraw) {
    // Imported from LDraw: the export holds the same content as the document it came from.
    const text = exportLDraw(assembly);
    expect(parseLDraw(text, assembly.ldraw.files[0]?.name)).toEqual(assembly.ldraw);
  } else {
    const again = importLDrawText(exportLDraw(assembly), { id: assembly.id });
    expect(again.parts.map(({ ldraw, colour, transform }) => ({ ldraw, colour, transform }))).toEqual(
      assembly.parts.map(({ ldraw, colour, transform }) => ({ ldraw, colour, transform })),
    );
  }
}

describe("assembly fixtures", () => {
  const files = readdirSync(fixtures);

  it("holds only the README and JSON assemblies", () => {
    expect(files.filter((file) => file !== "README.md" && !file.endsWith(".json"))).toEqual([]);
  });

  for (const file of files.filter((name) => name.endsWith(".json"))) {
    it(`${file} is a valid v0 assembly that survives an LDraw round trip`, () => {
      checkAssemblyFile(join(fixtures, file));
    });
  }
});

describe("JSON Schema and parseAssembly agree", () => {
  const valid: unknown = JSON.parse(readFileSync(join(fixtures, "two-bricks.json"), "utf8"));
  const cases: Record<string, (assembly: Record<string, unknown>) => unknown> = {
    "wrong format": (a) => ({ ...a, format: "ldraw" }),
    "wrong version": (a) => ({ ...a, version: 1 }),
    "missing parts": ({ parts: _parts, ...rest }) => rest,
    "unknown property": (a) => ({ ...a, extra: 1 }),
    "bad part ID": (a) => ({ ...a, parts: [], connections: [], state: { parts: {} }, nextPartId: 0, tags: ["x", "x"] }),
    "non-integer colour": (a) => ({
      ...a,
      parts: [{ id: "p0", ldraw: "3001", colour: 1.5, transform: [0, 0, 0, 1, 0, 0, 0, 1, 0, 0, 0, 1] }],
      connections: [],
      state: { parts: {} },
    }),
    "LDraw ID with .dat": (a) => ({
      ...a,
      parts: [{ id: "p0", ldraw: "3001.dat", colour: 4, transform: [0, 0, 0, 1, 0, 0, 0, 1, 0, 0, 0, 1] }],
      connections: [],
      state: { parts: {} },
    }),
    "damage over 1": (a) => ({ ...a, state: { parts: { p1: { damaged: 1.5 } } } }),
    "unknown connection kind": (a) => ({ ...a, connections: [{ a: "p0", b: "p1", kind: "glue" }] }),
  };

  it("on the valid fixture", () => {
    expect(validateSchema(valid)).toBe(true);
    expect(parseAssembly(valid).ok).toBe(true);
  });

  for (const [name, mutate] of Object.entries(cases)) {
    it(`both reject ${name}`, () => {
      const broken = mutate(valid as Record<string, unknown>);
      expect(validateSchema(broken)).toBe(false);
      expect(parseAssembly(broken).ok).toBe(false);
    });
  }
});

describeWithLocalData("local assemblies in data/assemblies", ["assemblies"], () => {
  // The body is still collected when the suite is skipped, so it must not assume the directory exists.
  const root = join(dataRoot, "assemblies");
  for (const set of existsSync(root) ? readdirSync(root) : []) {
    const dir = join(root, set);
    for (const file of readdirSync(dir).filter((name) => name.endsWith(".assembly.json"))) {
      it(`${set}/${file} is a valid v0 assembly that survives an LDraw round trip`, () => {
        checkAssemblyFile(join(dir, file));
      });
    }
  }
});
