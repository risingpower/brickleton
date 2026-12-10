import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { applyShadowExtra } from "../src/library.ts";

const temps: string[] = [];
afterEach(() => {
  for (const dir of temps.splice(0)) rmSync(dir, { recursive: true, force: true });
});

describe("the reader's shadow supplement", () => {
  it("stands in where the library has no file, adds where it has one, and is the same run twice", () => {
    const root = mkdtempSync(join(tmpdir(), "shadow-extra-"));
    temps.push(root);
    const extra = join(root, "extra");
    const library = join(root, "library");
    const dest = join(root, "dest");
    mkdirSync(join(extra, "add", "parts"), { recursive: true });
    mkdirSync(join(extra, "parts"), { recursive: true });
    mkdirSync(join(library, "parts"), { recursive: true });
    mkdirSync(join(dest, "parts"), { recursive: true });
    writeFileSync(join(extra, "parts", "new.dat"), "0 new\n");
    writeFileSync(join(extra, "parts", "had.dat"), "0 ours\n");
    writeFileSync(join(library, "parts", "had.dat"), "0 library\n");
    writeFileSync(join(dest, "parts", "had.dat"), "0 library\n");
    writeFileSync(join(extra, "add", "parts", "more.dat"), "0 added\n");
    writeFileSync(join(library, "parts", "more.dat"), "0 base");
    writeFileSync(join(dest, "parts", "more.dat"), "0 base");

    for (let run = 0; run < 2; run++) {
      expect(applyShadowExtra(extra, library, dest)).toEqual({ added: 1, extended: 1 });
      expect(readFileSync(join(dest, "parts", "new.dat"), "utf8")).toBe("0 new\n");
      expect(readFileSync(join(dest, "parts", "had.dat"), "utf8")).toBe("0 library\n");
      expect(readFileSync(join(dest, "parts", "more.dat"), "utf8")).toBe("0 base\n0 added\n");
    }
  });
});
