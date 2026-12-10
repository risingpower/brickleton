// Proves each architecture boundary in biome.json actually bites: every case
// writes a probe file into the governed directory, lints all probes in one Biome
// run, and asserts on the noRestrictedImports / noRestrictedGlobals diagnostics.
import { execFileSync } from "node:child_process";
import { rmSync, writeFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

const root = resolve(import.meta.dirname, "../..");
const BOUNDARY_RULES = new Set([
  "lint/style/noRestrictedImports",
  "lint/style/noRestrictedGlobals",
  "lint/correctness/noNodejsModules",
]);

interface Case {
  readonly name: string;
  readonly dir: string;
  readonly source: string;
  readonly blocked: boolean;
}

const cases: readonly Case[] = [
  { name: "core importing three", dir: "packages/core/src", source: 'import * as T from "three";', blocked: true },
  {
    name: "core importing a three subpath",
    dir: "packages/core/src",
    source: 'import * as T from "three/addons/x.js";',
    blocked: true,
  },
  {
    name: "core importing physics",
    dir: "packages/core/src",
    source: 'import * as R from "@dimforge/rapier3d";',
    blocked: true,
  },
  {
    name: "core importing a workspace package",
    dir: "packages/core/src",
    source: 'import * as R from "@brickleton/render";',
    blocked: true,
  },
  {
    name: "core reaching into another package by path",
    dir: "packages/core/src",
    source: 'import * as R from "../../render/src/index.ts";',
    blocked: true,
  },
  {
    name: "core importing Node builtins",
    dir: "packages/core/src",
    source: 'import * as F from "node:fs";',
    blocked: true,
  },
  {
    name: "core using the DOM",
    dir: "packages/core/src",
    source: "export const w = window.innerWidth;",
    blocked: true,
  },
  {
    name: "core importing its own modules",
    dir: "packages/core/src",
    source: 'import * as R from "./read.ts";',
    blocked: false,
  },
  {
    name: "render importing core's write side",
    dir: "packages/render/src",
    source: 'import * as C from "@brickleton/core";',
    blocked: true,
  },
  {
    name: "render importing another core subpath",
    dir: "packages/render/src",
    source: 'import * as C from "@brickleton/core/events";',
    blocked: true,
  },
  {
    name: "render reaching into core by path",
    dir: "packages/render/src",
    source: 'import * as C from "../../core/src/index.ts";',
    blocked: true,
  },
  {
    name: "render reading core through core/read",
    dir: "packages/render/src",
    source: 'import type { DeepReadonly } from "@brickleton/core/read";',
    blocked: false,
  },
  {
    name: "bake importing from booklet-reader",
    dir: "packages/bake/src",
    source: 'import * as B from "../../../../booklet-reader/reader/x.js";',
    blocked: true,
  },
  {
    name: "web importing from booklet-reader",
    dir: "apps/web/src",
    source: 'import * as B from "../../../../booklet-reader/x.js";',
    blocked: true,
  },
  {
    name: "import-reader importing from booklet-reader",
    dir: "tools/import-reader/src",
    source: 'import * as B from "../../../../booklet-reader/x.js";',
    blocked: false,
  },
];

const probePath = (index: number, testCase: Case): string => join(testCase.dir, `__boundary_probe_${index}.ts`);
const flagged = new Set<string>();

beforeAll(() => {
  cases.forEach((testCase, index) => {
    writeFileSync(join(root, probePath(index, testCase)), `${testCase.source}\nexport {};\n`);
  });
  let output: string;
  try {
    output = execFileSync(
      join(root, "node_modules/.bin/biome"),
      ["lint", "--reporter=json", ...cases.map((testCase, index) => probePath(index, testCase))],
      {
        cwd: root,
        encoding: "utf8",
        stdio: ["ignore", "pipe", "ignore"],
      },
    );
  } catch (error: unknown) {
    // Biome exits non-zero when it finds errors; the report is still on stdout.
    const stdout = typeof error === "object" && error !== null && "stdout" in error ? error.stdout : undefined;
    if (typeof stdout !== "string" || stdout === "") throw error;
    output = stdout;
  }
  const report = JSON.parse(output) as { diagnostics: { category?: string; location?: { path?: string } }[] };
  for (const diagnostic of report.diagnostics) {
    if (diagnostic.category && BOUNDARY_RULES.has(diagnostic.category) && diagnostic.location?.path) {
      flagged.add(diagnostic.location.path);
    }
  }
}, 30_000);

afterAll(() => {
  cases.forEach((testCase, index) => {
    rmSync(join(root, probePath(index, testCase)), { force: true });
  });
});

describe("architecture boundaries fail lint", () => {
  cases.forEach((testCase, index) => {
    it(`${testCase.blocked ? "blocks" : "allows"} ${testCase.name}`, () => {
      expect(flagged.has(probePath(index, testCase))).toBe(testCase.blocked);
    });
  });
});
