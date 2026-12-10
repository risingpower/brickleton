// `import-reader library`: brings the LDraw parts library and the LDCad shadow library from
// booklet-reader's data/ into Brickleton's data/, so nothing else ever touches the other repo.
// Idempotent: an unchanged source is not copied or unpacked again, and an existing copy is only
// replaced once a fresh one has been unpacked beside it.

import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import {
  closeSync,
  copyFileSync,
  existsSync,
  mkdirSync,
  openSync,
  readdirSync,
  readFileSync,
  readSync,
  renameSync,
  rmSync,
  statSync,
  utimesSync,
  writeFileSync,
} from "node:fs";
import { join, resolve } from "node:path";

interface Stamp {
  readonly size: number;
  readonly mtimeMs: number;
  readonly sha256: string;
}

function hashFile(path: string): string {
  const hash = createHash("sha256");
  const fd = openSync(path, "r");
  try {
    const buffer = Buffer.alloc(1 << 20);
    for (let n = readSync(fd, buffer); n > 0; n = readSync(fd, buffer)) hash.update(buffer.subarray(0, n));
  } finally {
    closeSync(fd);
  }
  return hash.digest("hex");
}

function readStamp(path: string): Stamp | undefined {
  if (!existsSync(path)) return undefined;
  try {
    const value: unknown = JSON.parse(readFileSync(path, "utf8"));
    if (typeof value !== "object" || value === null) return undefined;
    const { size, mtimeMs, sha256 } = value as { size?: unknown; mtimeMs?: unknown; sha256?: unknown };
    if (typeof size !== "number" || typeof mtimeMs !== "number" || typeof sha256 !== "string") return undefined;
    return { size, mtimeMs, sha256 };
  } catch {
    return undefined;
  }
}

export interface LibraryOptions {
  readonly readerRoot: string;
  /** Brickleton data directory. */
  readonly out: string;
  readonly log?: (line: string) => void;
}

export function importLibrary(options: LibraryOptions): void {
  const log = options.log ?? ((line: string) => console.log(line));
  const sourceData = join(resolve(options.readerRoot), "data");
  importLDraw(join(sourceData, "ldraw", "complete.zip"), join(options.out, "ldraw"), log);
  const copied = syncTree(join(sourceData, "shadow"), join(options.out, "shadow"));
  log(`shadow library: ${copied.copied} files copied, ${copied.same} already up to date`);
  const extra = applyShadowExtra(
    join(resolve(options.readerRoot), "reader", "ldraw", "shadow_extra"),
    join(sourceData, "shadow"),
    join(options.out, "shadow"),
  );
  log(`shadow supplement: ${extra.added} parts added, ${extra.extended} parts extended`);
}

/**
 * The reader's own hand-written shadow files (reader/ldraw/shadow_extra), as reader/ldraw/shadow.py uses them: a file
 * under parts/ stands in for a part the LDCad library has no file for; one under add/parts/ adds to the library's
 * file for that part. Written into the copy, from the sources each time, so running it again changes nothing.
 */
export function applyShadowExtra(
  extraRoot: string,
  librarySource: string,
  dest: string,
): { added: number; extended: number } {
  let added = 0;
  let extended = 0;
  const files = (dir: string): string[] =>
    existsSync(dir)
      ? readdirSync(dir)
          .filter((f) => f.toLowerCase().endsWith(".dat"))
          .sort()
      : [];
  mkdirSync(join(dest, "parts"), { recursive: true });
  for (const file of files(join(extraRoot, "parts"))) {
    if (existsSync(join(librarySource, "parts", file))) continue; // the library has it: the library's is used
    writeFileSync(join(dest, "parts", file), readFileSync(join(extraRoot, "parts", file)));
    added += 1;
  }
  for (const file of files(join(extraRoot, "add", "parts"))) {
    const base = join(librarySource, "parts", file);
    const own = readFileSync(join(extraRoot, "add", "parts", file), "utf8");
    const from = existsSync(base) ? readFileSync(base, "utf8") : "";
    const target = join(dest, "parts", file);
    if (existsSync(target)) rmSync(target, { force: true }); // the copy may be read-only
    writeFileSync(target, `${from}${from === "" || from.endsWith("\n") ? "" : "\n"}${own}`);
    extended += 1;
  }
  return { added, extended };
}

function importLDraw(sourceZip: string, destDir: string, log: (line: string) => void): void {
  const source = statSync(sourceZip);
  const stampPath = join(destDir, "complete.zip.stamp.json");
  const destZip = join(destDir, "complete.zip");
  const unpacked = join(destDir, "ldraw", "LDConfig.ldr");
  const stamp = readStamp(stampPath);
  if (stamp !== undefined && stamp.size === source.size && stamp.mtimeMs === source.mtimeMs && existsSync(unpacked)) {
    log("LDraw library: up to date (stamp matches), skipped");
    return;
  }

  mkdirSync(destDir, { recursive: true });
  const sha256 = hashFile(sourceZip);
  const zipSame = existsSync(destZip) && statSync(destZip).size === source.size && hashFile(destZip) === sha256;
  if (!zipSame) {
    const tmp = `${destZip}.tmp`;
    copyFileSync(sourceZip, tmp);
    renameSync(tmp, destZip);
    log(`LDraw library: copied complete.zip (${source.size} bytes)`);
  }
  const unpackedFrom = stamp?.sha256;
  if (!existsSync(unpacked) || !zipSame || (unpackedFrom !== undefined && unpackedFrom !== sha256)) {
    const staging = join(destDir, ".unzip-tmp");
    rmSync(staging, { recursive: true, force: true });
    mkdirSync(staging);
    execFileSync("unzip", ["-q", destZip, "-d", staging], { stdio: "inherit" });
    if (!existsSync(join(staging, "ldraw", "LDConfig.ldr"))) {
      throw new Error("complete.zip did not unpack to ldraw/LDConfig.ldr");
    }
    const live = join(destDir, "ldraw");
    const old = join(destDir, ".ldraw-old");
    rmSync(old, { recursive: true, force: true });
    if (existsSync(live)) renameSync(live, old);
    renameSync(join(staging, "ldraw"), live);
    rmSync(old, { recursive: true, force: true });
    rmSync(staging, { recursive: true, force: true });
    log("LDraw library: unpacked to ldraw/");
  } else {
    log("LDraw library: existing copy matches the source, recorded its stamp");
  }
  const next: Stamp = { size: source.size, mtimeMs: source.mtimeMs, sha256 };
  writeFileSync(stampPath, `${JSON.stringify(next, null, 2)}\n`);
}

/** Copies every file (outside .git) whose size or mtime differs; keeps the source mtimes. */
function syncTree(from: string, to: string): { copied: number; same: number } {
  let copied = 0;
  let same = 0;
  const walk = (src: string, dst: string): void => {
    mkdirSync(dst, { recursive: true });
    for (const entry of readdirSync(src, { withFileTypes: true })) {
      if (entry.name === ".git") continue; // the library's own history is not part of the library
      const s = join(src, entry.name);
      const d = join(dst, entry.name);
      if (entry.isDirectory()) walk(s, d);
      else if (entry.isFile()) {
        const st = statSync(s);
        const dt = existsSync(d) ? statSync(d) : undefined;
        if (dt !== undefined && dt.size === st.size && Math.abs(dt.mtimeMs - st.mtimeMs) < 1) {
          same += 1;
          continue;
        }
        if (dt !== undefined) rmSync(d, { force: true }); // the existing copy may be read-only
        copyFileSync(s, d);
        utimesSync(d, st.atimeMs / 1000, st.mtimeMs / 1000);
        copied += 1;
      }
    }
  };
  walk(from, to);
  return { copied, same };
}
