// One part to a PartMesh with three distance versions and its connectors. Pure TS.
//
// Distance versions:
// - lod0: full geometry.
// - lod1: primitives swapped for their p/8/ low-res versions where one of the same file name exists (also for p/48/
//   primitives); `logo` triangles and lines dropped.
// - lod2: lod1 with `stud`, `stud-under` and `logo` dropped.
import { ConnectorCollector } from "./connectors.ts";
import { flattenPart } from "./flatten.ts";
import { Library, parseLdConfig } from "./library.ts";
import { buildMesh, filterSoup } from "./mesh.ts";
import type { Bounds, FileReader, MeshLod, PartMesh } from "./types.ts";

export const CONVERTER_VERSION = "0.1.0";

export interface ConvertResult {
  mesh: PartMesh;
  title: string;
  licence: string | undefined;
  ldrawOrg: string | undefined;
  /** Subfile references that were not found, across all LODs. A part with any is a failed conversion. */
  missing: string[];
  /** Shadow-library problems. */
  warnings: string[];
  /** Parse errors in any file used. */
  parseErrors: string[];
  /** Every library path used by any LOD, sorted. */
  filesUsed: string[];
}

export interface Converter {
  convert(id: string): ConvertResult | undefined;
  library: Library;
}

/**
 * `readLibrary` reads the LDraw library ("parts/...", "p/...", "LDConfig.ldr"); `readShadow` reads the LDCad shadow
 * library by the same relative paths.
 */
export function createConverter(readLibrary: FileReader, readShadow: FileReader): Converter {
  const library = new Library(readLibrary);
  const collector = new ConnectorCollector(library, new Library(readShadow));
  const config = readLibrary("ldconfig.ldr");
  const edgeColours = config === undefined ? new Map<number, number>() : parseLdConfig(config);

  return {
    library,
    convert(id: string): ConvertResult | undefined {
      const root = library.load(`parts/${id.toLowerCase()}.dat`);
      if (root === undefined) return undefined;
      const full = flattenPart(library, root, { lowRes: false, edgeColours });
      const low = flattenPart(library, root, { lowRes: true, edgeColours });
      const lod0 = buildMesh(full);
      const lod1 = buildMesh(filterSoup(low, (f) => f !== "logo"));
      const lod2 = buildMesh(filterSoup(low, (f) => f === "body"));
      const { connectors, warnings } = collector.collect(root);
      const filesUsed = [...new Set([...full.filesUsed, ...low.filesUsed])].sort();
      const parseErrors = filesUsed.flatMap((path) =>
        (library.load(path)?.parsed.errors ?? []).map((error) => `${path} ${error}`),
      );
      return {
        mesh: { id, bounds: boundsOf(lod0), connectors, lods: [lod0, lod1, lod2] },
        title: root.parsed.title,
        licence: root.parsed.licence,
        ldrawOrg: root.parsed.ldrawOrg,
        missing: [...new Set([...full.missing, ...low.missing])].sort(),
        warnings,
        parseErrors,
        filesUsed,
      };
    },
  };
}

export function boundsOf(lod: MeshLod): Bounds {
  if (lod.positions.length === 0) return { min: [0, 0, 0], max: [0, 0, 0] };
  const axis = (k: number): [number, number] => {
    let lo = Infinity;
    let hi = -Infinity;
    for (let i = k; i < lod.positions.length; i += 3) {
      const v = lod.positions[i] ?? 0;
      if (v < lo) lo = v;
      if (v > hi) hi = v;
    }
    return [lo, hi];
  };
  const [x0, x1] = axis(0);
  const [y0, y1] = axis(1);
  const [z0, z1] = axis(2);
  return { min: [x0, y0, z0], max: [x1, y1, z1] };
}
