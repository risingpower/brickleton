// Core's connection matcher on real connectors from the local LDraw and shadow libraries (data/).
import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { expect, it } from "vitest";
import { dataRoot, describeWithLocalData } from "../../../tests/helpers/local-data.ts";
import { type ConnectorSpec, computeConnections, type Part } from "../../core/src/index.ts";
import { createConverter, type FileReader } from "../src/index.ts";

function dirReader(root: string): FileReader {
  return (path) => {
    const full = join(root, path);
    return existsSync(full) ? readFileSync(full, "utf8") : undefined;
  };
}

describeWithLocalData(
  "connections on real parts",
  ["ldraw/ldraw/parts/3003.dat", "ldraw/ldraw/parts/3001.dat", "ldraw/ldraw/LDConfig.ldr", "shadow/p/stud.dat"],
  () => {
    const ldraw = join(dataRoot, "ldraw/ldraw");
    const converter = createConverter(
      (path) => dirReader(ldraw)(path === "ldconfig.ldr" ? "LDConfig.ldr" : path),
      dirReader(join(dataRoot, "shadow")),
    );
    const lookup = (id: string): readonly ConnectorSpec[] | undefined => converter.convert(id)?.mesh?.connectors;
    const at = (id: string, ldrawId: string, x: number, y: number, z: number): Part => ({
      id,
      ldraw: ldrawId,
      colour: 4,
      transform: [x, y, z, 1, 0, 0, 0, 1, 0, 0, 0, 1],
    });

    it("joins a 2x2 brick on a 2x4 brick, on stud or offset by a whole stud", () => {
      for (const x of [0, 20, -20]) {
        expect(computeConnections([at("p0", "3001", 0, 0, 0), at("p1", "3003", x, -24, 0)], lookup)).toEqual([
          { a: "p0", b: "p1", kind: "stud" },
        ]);
      }
    });

    it("does not join off-grid, floating or side-by-side bricks", () => {
      for (const [x, y] of [
        [10, -24],
        [0, -40],
        [60, 0],
      ] as const) {
        expect(computeConnections([at("p0", "3001", 0, 0, 0), at("p1", "3003", x, y, 0)], lookup)).toEqual([]);
      }
    });
  },
);
