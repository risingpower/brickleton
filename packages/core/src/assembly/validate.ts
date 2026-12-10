import { resolveSourcePath } from "../ldraw/document.ts";
import { partIdCounter } from "./ids.ts";
import {
  ASSEMBLY_FORMAT,
  ASSEMBLY_VERSION,
  type Assembly,
  type ConnectionKind,
  type LDrawDocument,
  type Transform,
} from "./types.ts";

export type ParseResult =
  | { readonly ok: true; readonly assembly: Assembly }
  | { readonly ok: false; readonly errors: string[] };

const CONNECTION_KINDS: ReadonlySet<ConnectionKind> = new Set(["stud", "axle", "pin", "clip", "hinge", "other"]);
/** Lower case, forward slashes, no surrounding space, no ".dat" (LDraw names may hold spaces). */
const LDRAW_ID = /^(?!.*\.dat$)[^\sA-Z\\](?:[^A-Z\\]*[^\sA-Z\\])?$/;

type Json = Record<string, unknown>;
/** A checked object, read by known property name. */
type Fields<K extends string> = { readonly [P in K]?: unknown };

function isObject(value: unknown): value is Json {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function isTransform(value: unknown): value is Transform {
  return Array.isArray(value) && value.length === 12 && value.every((n) => typeof n === "number" && Number.isFinite(n));
}

function isColour(value: unknown): value is number {
  return typeof value === "number" && Number.isSafeInteger(value) && value >= 0;
}

/**
 * Checks untrusted JSON against assembly schema v0, including the rules JSON Schema cannot
 * express (unique IDs, references, the ID allocator, LDraw source paths).
 */
export function parseAssembly(input: unknown): ParseResult {
  const errors: string[] = [];
  const fail = (path: string, message: string): void => {
    errors.push(`${path}: ${message}`);
  };
  const fields = <K extends string>(value: Json, path: string, allowed: readonly K[]): Fields<K> => {
    for (const key of Object.keys(value))
      if (!(allowed as readonly string[]).includes(key)) fail(path, `unknown property "${key}"`);
    return value as Fields<K>;
  };

  if (!isObject(input)) return { ok: false, errors: ["$: not an object"] };
  const root = fields(input, "$", [
    "format",
    "version",
    "id",
    "name",
    "parts",
    "connections",
    "tags",
    "state",
    "nextPartId",
    "ldraw",
    "provenance",
  ]);
  if (root.format !== ASSEMBLY_FORMAT) fail("$.format", `must be "${ASSEMBLY_FORMAT}"`);
  if (root.version !== ASSEMBLY_VERSION) fail("$.version", `must be ${ASSEMBLY_VERSION}`);
  if (typeof root.id !== "string" || root.id === "") fail("$.id", "must be a non-empty string");
  if (typeof root.name !== "string") fail("$.name", "must be a string");

  const nextPartId = root.nextPartId;
  if (typeof nextPartId !== "number" || !Number.isSafeInteger(nextPartId) || nextPartId < 0) {
    fail("$.nextPartId", "must be a non-negative integer");
  }

  const ldraw = root.ldraw;
  if (ldraw !== undefined) checkDocument(ldraw, fail, fields);

  const ids = new Set<string>();
  const sources = new Set<string>();
  const parts = root.parts;
  if (!Array.isArray(parts)) fail("$.parts", "must be an array");
  else {
    parts.forEach((part: unknown, index) => {
      const path = `$.parts[${index}]`;
      if (!isObject(part)) {
        fail(path, "not an object");
        return;
      }
      const p = fields(part, path, ["id", "ldraw", "colour", "transform", "step", "source"]);
      const id = p.id;
      if (typeof id !== "string") fail(`${path}.id`, "must be a string");
      else {
        const counter = partIdCounter(id);
        if (counter === undefined) fail(`${path}.id`, `"${id}" is not a stable part ID`);
        else if (typeof nextPartId === "number" && counter >= nextPartId) {
          fail(`${path}.id`, `"${id}" is not below nextPartId`);
        }
        if (ids.has(id)) fail(`${path}.id`, `duplicate "${id}"`);
        ids.add(id);
      }
      if (typeof p.ldraw !== "string" || !LDRAW_ID.test(p.ldraw)) {
        fail(`${path}.ldraw`, "must be a lower-case LDraw ID without .dat");
      }
      if (!isColour(p.colour)) fail(`${path}.colour`, "must be a non-negative integer");
      if (!isTransform(p.transform)) fail(`${path}.transform`, "must be 12 finite numbers");
      if (p.step !== undefined && typeof p.step !== "string") fail(`${path}.step`, "must be a string");
      const source = p.source;
      if (source !== undefined) {
        if (!isObject(source)) {
          fail(`${path}.source`, "not an object");
          return;
        }
        const src = fields(source, `${path}.source`, ["path"]);
        const sourcePath = src.path;
        if (
          !Array.isArray(sourcePath) ||
          sourcePath.length === 0 ||
          !sourcePath.every((n) => typeof n === "number" && Number.isSafeInteger(n) && n >= 0)
        ) {
          fail(`${path}.source.path`, "must be a non-empty array of line indices");
        } else if (!isObject(ldraw)) {
          fail(`${path}.source`, "needs an ldraw document");
        } else if (errors.length === 0 && !resolveSourcePath(ldraw as unknown as LDrawDocument, sourcePath)) {
          fail(`${path}.source.path`, "does not lead to a part line");
        } else {
          const key = sourcePath.join("/");
          if (sources.has(key)) fail(`${path}.source.path`, "is shared with another part");
          sources.add(key);
        }
      }
    });
  }

  const connections = root.connections;
  if (!Array.isArray(connections)) fail("$.connections", "must be an array");
  else {
    connections.forEach((connection: unknown, index) => {
      const path = `$.connections[${index}]`;
      if (!isObject(connection)) {
        fail(path, "not an object");
        return;
      }
      const { a, b, kind } = fields(connection, path, ["a", "b", "kind"]);
      if (typeof a !== "string" || !ids.has(a)) fail(`${path}.a`, "must name a part");
      if (typeof b !== "string" || !ids.has(b)) fail(`${path}.b`, "must name a part");
      if (a === b) fail(path, "connects a part to itself");
      if (typeof kind !== "string" || !CONNECTION_KINDS.has(kind as ConnectionKind)) fail(`${path}.kind`, "unknown");
    });
  }

  const tags = root.tags;
  if (!Array.isArray(tags) || !tags.every((tag) => typeof tag === "string" && tag !== "")) {
    fail("$.tags", "must be an array of non-empty strings");
  } else if (new Set(tags).size !== tags.length) fail("$.tags", "has duplicates");

  const state = root.state;
  if (!isObject(state)) fail("$.state", "must be an object");
  else {
    const st = fields(state, "$.state", ["parts"]);
    const partStates = st.parts;
    if (!isObject(partStates)) fail("$.state.parts", "must be an object");
    else {
      for (const [id, partState] of Object.entries(partStates)) {
        const path = `$.state.parts.${id}`;
        if (!ids.has(id)) fail(path, "names no part");
        if (!isObject(partState)) {
          fail(path, "not an object");
          continue;
        }
        const ps = fields(partState, path, ["missing", "damaged"]);
        if (ps.missing !== undefined && ps.missing !== true) fail(`${path}.missing`, "must be true");
        const damaged = ps.damaged;
        if (damaged !== undefined && (typeof damaged !== "number" || !(damaged >= 0 && damaged <= 1))) {
          fail(`${path}.damaged`, "must be between 0 and 1");
        }
      }
    }
  }

  const provenance = root.provenance;
  if (provenance !== undefined) {
    if (!isObject(provenance)) fail("$.provenance", "not an object");
    else {
      const pv = fields(provenance, "$.provenance", ["importer", "source", "sha256", "note"]);
      for (const key of ["importer", "source"] as const) {
        if (typeof pv[key] !== "string") fail(`$.provenance.${key}`, "must be a string");
      }
      for (const key of ["sha256", "note"] as const) {
        if (pv[key] !== undefined && typeof pv[key] !== "string") {
          fail(`$.provenance.${key}`, "must be a string");
        }
      }
    }
  }

  return errors.length === 0 ? { ok: true, assembly: input as unknown as Assembly } : { ok: false, errors };
}

function checkDocument(
  value: unknown,
  fail: (path: string, message: string) => void,
  fields: <K extends string>(value: Json, path: string, allowed: readonly K[]) => Fields<K>,
): void {
  if (!isObject(value)) {
    fail("$.ldraw", "not an object");
    return;
  }
  const doc = fields(value, "$.ldraw", ["mpd", "preamble", "files"]);
  if (typeof doc.mpd !== "boolean") fail("$.ldraw.mpd", "must be a boolean");
  const preamble = doc.preamble;
  if (preamble !== undefined && (!Array.isArray(preamble) || !preamble.every((line) => typeof line === "string"))) {
    fail("$.ldraw.preamble", "must be an array of strings");
  }
  const files = doc.files;
  if (!Array.isArray(files) || files.length === 0) {
    fail("$.ldraw.files", "must be a non-empty array");
    return;
  }
  files.forEach((file: unknown, fileIndex) => {
    const path = `$.ldraw.files[${fileIndex}]`;
    if (!isObject(file)) {
      fail(path, "not an object");
      return;
    }
    const f = fields(file, path, ["name", "kind", "nofile", "lines"]);
    if (typeof f.name !== "string") fail(`${path}.name`, "must be a string");
    if (f.kind !== undefined && f.kind !== "data") fail(`${path}.kind`, 'must be "data"');
    if (f.nofile !== undefined && f.nofile !== true) fail(`${path}.nofile`, "must be true");
    const lines = f.lines;
    if (!Array.isArray(lines)) {
      fail(`${path}.lines`, "must be an array");
      return;
    }
    lines.forEach((line: unknown, lineIndex) => {
      const linePath = `${path}.lines[${lineIndex}]`;
      if (!isObject(line)) {
        fail(linePath, "not an object");
        return;
      }
      const l = fields(line, linePath, ["kind", "text", "name", "colour", "transform"]);
      const kind = l.kind;
      if (kind === "meta" || kind === "geom") {
        if (l.name !== undefined || l.colour !== undefined || l.transform !== undefined)
          fail(linePath, "has type 1 fields");
        if (typeof l.text !== "string") fail(`${linePath}.text`, "must be a string");
      } else if (kind === "part" || kind === "sub") {
        if (l.text !== undefined) fail(linePath, "has a text field");
        if (typeof l.name !== "string" || l.name === "") fail(`${linePath}.name`, "must be non-empty");
        if (!isColour(l.colour)) fail(`${linePath}.colour`, "must be a non-negative integer");
        if (!isTransform(l.transform)) fail(`${linePath}.transform`, "must be 12 finite numbers");
      } else fail(`${linePath}.kind`, "unknown line kind");
    });
  });
}
