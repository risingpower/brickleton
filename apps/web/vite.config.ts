// Local-only services for the game, on the dev server:
// - /local-data/bake/ and /local-data/catalogue/: the git-ignored data/bake/ (baked meshes of the
//   user's own builds) and data/catalogue/ (set names from Rebrickable's CSVs), read-only.
// - /local-api/brickeconomy/values: set values from BrickEconomy with the user's own key, read
//   from .env (BRICKECONOMY_API_KEY) on this machine and never sent to the browser. The daily
//   budget is kept in data/brickeconomy-budget.json so reloading never spends more than allowed.
// - /local-api/set-image/<set number>: Rebrickable's picture of a set (its URL from the local
//   catalogue), fetched once and kept in the git-ignored data/set-images/, so crates can show
//   what is inside. Only Rebrickable's image host is ever fetched.
// - /local-data/parts/ and /local-data/ldconfig: the part cache (data/cache/parts/) and LDraw's colour table, for
//   the Build screen, read-only.
// - /local-data/import/: what pnpm import-reader wrote (data/import/), read-only: a set's booklet steps and the
//   booklet pages beside them, for building a set step by step. GET /local-api/booklets lists the sets that have steps.
// - POST /local-api/free-build: a model made on the Build screen. Checked as an assembly, written to
//   data/assemblies/free/<key>.assembly.json and baked (pnpm bake free <key>). Only the game's own pages.
// - POST /local-api/standin/<set number>: runs pnpm standin for the set (its generated stand-in,
//   from the local Rebrickable data and part cache), one at a time. Only the game's own pages.
// - POST /local-api/set-parts/<set number>: runs pnpm set-parts for the set (its own parts, for the Build screen's
//   tray), in the same queue; /local-data/sets/ serves what it wrote (data/sets/<set>.parts.json), read-only.
// - /local-api/reader/: booklet-reader's checker, running on this machine, for live hints on a model nobody
//   has built yet. GET status and session (the checker's steps for a model) only read. POST snaps and hints ask it
//   where the part in hand goes; the checker keeps each answer in its own data/ folder, so these are passed on only
//   when .env says BRICKLETON_READER_HINTS=on. BRICKLETON_READER_URL (default http://localhost:8770) must be on this
//   machine.
import { spawn } from "node:child_process";
import { createReadStream, existsSync, mkdirSync, readdirSync, readFileSync, statSync, writeFileSync } from "node:fs";
import type { IncomingMessage, ServerResponse } from "node:http";
import { join, normalize, resolve, sep } from "node:path";
import {
  type Budget,
  chooseSetsToValue,
  createBrickEconomyClient,
  FRESH_BUDGET,
  type SetValue,
  spend,
  type ValueCandidate,
  withUsage,
} from "@brickleton/adapters";
import { type Assembly, type BuildRig, carryRig, parseAssembly } from "@brickleton/core";
import { defineConfig, loadEnv, type Plugin } from "vite";

const repoRoot = resolve(import.meta.dirname, "../..");
const dataRoot = join(repoRoot, "data");
const bakeRoot = join(dataRoot, "bake");
const budgetPath = join(dataRoot, "brickeconomy-budget.json");
const setImageRoot = join(dataRoot, "set-images");

/** Files under `root`, read-only, never outside it. */
const serveFrom =
  (root: string) =>
  (req: IncomingMessage, res: ServerResponse, next: () => void): void => {
    const path = normalize(join(root, decodeURIComponent((req.url ?? "").split("?")[0] ?? "")));
    if (req.method !== "GET" || !path.startsWith(root + sep) || !existsSync(path) || !statSync(path).isFile()) {
      next();
      return;
    }
    res.setHeader(
      "Content-Type",
      path.endsWith(".json") ? "application/json" : path.endsWith(".png") ? "image/png" : "application/octet-stream",
    );
    // Load time is measured from the files, so the browser must not cache them.
    res.setHeader("Cache-Control", "no-store");
    res.setHeader("Content-Length", statSync(path).size);
    createReadStream(path).pipe(res);
  };

function readBody(req: IncomingMessage): Promise<string> {
  return new Promise((ok, fail) => {
    let text = "";
    req.on("data", (chunk: Buffer) => {
      text += chunk.toString("utf8");
      if (text.length > 1_000_000) fail(new Error("request too large"));
    });
    req.on("end", () => ok(text));
    req.on("error", fail);
  });
}

function json(res: ServerResponse, status: number, body: unknown): void {
  res.statusCode = status;
  res.setHeader("Content-Type", "application/json");
  res.end(JSON.stringify(body));
}

function loadBudget(): Budget {
  try {
    return JSON.parse(readFileSync(budgetPath, "utf8")) as Budget;
  } catch {
    return FRESH_BUDGET;
  }
}

/** Only the game's own pages may spend the budget: a POST from any other origin is refused. */
function sameOrigin(req: IncomingMessage): boolean {
  const origin = req.headers.origin;
  if (origin === undefined) return false;
  try {
    return new URL(origin).host === req.headers.host;
  } catch {
    return false;
  }
}

/** One request at a time, so two refreshes can never spend the same budget twice. */
let queue: Promise<void> = Promise.resolve();

function brickEconomy(apiKey: string | undefined) {
  return (req: IncomingMessage, res: ServerResponse, next: () => void): Promise<void> => {
    if (req.url?.split("?")[0] !== "/values") {
      next();
      return Promise.resolve();
    }
    const run = queue.then(() => valuesRequest(apiKey, req, res));
    queue = run.catch(() => undefined);
    return run;
  };
}

async function valuesRequest(apiKey: string | undefined, req: IncomingMessage, res: ServerResponse): Promise<void> {
  if (req.method !== "POST") return json(res, 405, { error: "POST only" });
  if (!sameOrigin(req)) return json(res, 403, { error: "only the game's own pages may ask for values" });
  if (!apiKey) {
    return json(res, 200, {
      configured: false,
      values: [],
      errors: ["No BrickEconomy key: put BRICKECONOMY_API_KEY=… in .env at the repo root and restart."],
    });
  }
  try {
    const { candidates } = JSON.parse(await readBody(req)) as { candidates: ValueCandidate[] };
    const client = createBrickEconomyClient({ apiKey, fetch: (url, init) => fetch(url, init) });
    // BrickEconomy's own count (free to ask) wins over ours if it is higher, e.g. calls made elsewhere.
    let budget = withUsage(loadBudget(), await client.usage(), Date.now());
    writeFileSync(budgetPath, `${JSON.stringify(budget)}\n`);
    const chosen = chooseSetsToValue(candidates, budget, Date.now());
    const values: SetValue[] = [];
    const errors: string[] = [];
    for (const c of chosen) {
      // Re-read before each call: the file is the one count of what has been spent.
      budget = loadBudget();
      if (chooseSetsToValue([c], budget, Date.now()).length === 0) {
        errors.push("BrickEconomy budget for today (or this minute) is used up");
        break;
      }
      budget = spend(budget, 1, Date.now());
      writeFileSync(budgetPath, `${JSON.stringify(budget)}\n`);
      try {
        values.push(await client.setValue(c.setNumber));
      } catch (error) {
        errors.push(error instanceof Error ? error.message : String(error));
        // Out of calls or refused: stop rather than spend more.
        if (/daily limit|refused/.test(String(error))) break;
      }
    }
    json(res, 200, { configured: true, values, errors, budget, skipped: candidates.length - chosen.length });
  } catch (error) {
    json(res, 400, { error: error instanceof Error ? error.message : String(error) });
  }
}

/** Set number -> picture URL, from the local catalogue (read on first use). */
let setImages: Map<string, string> | undefined;
const imageTypes: Readonly<Record<string, string>> = { jpg: "image/jpeg", jpeg: "image/jpeg", png: "image/png" };

async function setImage(req: IncomingMessage, res: ServerResponse): Promise<void> {
  const number = decodeURIComponent((req.url ?? "").split("?")[0]?.slice(1) ?? "");
  if (req.method !== "GET" || !/^[0-9A-Za-z]+(-[0-9]+)?$/.test(number))
    return json(res, 400, { error: "bad set number" });
  if (setImages === undefined) {
    try {
      const catalogue = JSON.parse(readFileSync(join(dataRoot, "catalogue", "sets.json"), "utf8")) as Record<
        string,
        { image?: string }
      >;
      setImages = new Map(Object.entries(catalogue).flatMap(([n, s]) => (s.image ? [[n, s.image] as const] : [])));
    } catch {
      return json(res, 404, { error: "no catalogue: run pnpm catalogue on Rebrickable's downloads" });
    }
  }
  const url = setImages.get(number);
  const ext = url?.split(".").pop()?.toLowerCase() ?? "";
  const type = imageTypes[ext];
  if (url === undefined || type === undefined || new URL(url).host !== "cdn.rebrickable.com") {
    // Not an error: many sets have no picture, and the crate then shows a question mark.
    res.statusCode = 204;
    res.end();
    return;
  }
  const path = join(setImageRoot, `${number}.${ext}`);
  if (!existsSync(path)) {
    const got = await fetch(url).catch(() => undefined);
    if (got === undefined || !got.ok) return json(res, 502, { error: `Rebrickable did not send ${number}'s picture` });
    mkdirSync(setImageRoot, { recursive: true });
    writeFileSync(path, Buffer.from(await got.arrayBuffer()));
  }
  res.setHeader("Content-Type", type);
  res.setHeader("Content-Length", statSync(path).size);
  createReadStream(path).pipe(res);
}

/** One stand-in or set's parts at a time: each run may rewrite the part cache index (and a stand-in, its bake). */
let standinQueue: Promise<void> = Promise.resolve();

/**
 * POST <set number>: runs a tool on a set from the local Rebrickable data and part cache (pnpm standin or pnpm
 * set-parts), one at a time, and answers with the JSON line it prints last.
 */
const setTool =
  (script: string, what: string, name: string) =>
  (req: IncomingMessage, res: ServerResponse): void => {
    const number = decodeURIComponent((req.url ?? "").split("?")[0]?.slice(1) ?? "");
    const refused =
      req.method !== "POST"
        ? "POST only"
        : !sameOrigin(req)
          ? `only the game's own pages may make ${what}`
          : !/^[0-9A-Za-z]+-[0-9]+$/.test(number)
            ? "bad set number"
            : undefined;
    if (refused !== undefined) {
      json(res, 400, { error: refused });
      return;
    }
    const run = standinQueue.then(
      () =>
        new Promise<void>((done) => {
          const child = spawn(process.execPath, [join(repoRoot, script), number], { cwd: repoRoot });
          let out = "";
          let err = "";
          child.stdout.on("data", (chunk: Buffer) => {
            out += chunk.toString("utf8");
          });
          child.stderr.on("data", (chunk: Buffer) => {
            err += chunk.toString("utf8");
          });
          child.on("close", (code) => {
            const last = out.trim().split("\n").at(-1) ?? "";
            if (code === 0) json(res, 200, { ok: true, ...(JSON.parse(last) as object) });
            else json(res, 200, { ok: false, error: err.trim().split("\n").at(-1) || `pnpm ${name} ${number} failed` });
            done();
          });
        }),
    );
    standinQueue = run.catch(() => undefined);
  };
const standIn = setTool("tools/standin/src/cli.ts", "stand-ins", "standin");
const setParts = setTool("tools/standin/src/set-parts.ts", "parts lists", "set-parts");

/** One free build baked at a time: each rewrites the free builds' manifest. */
let freeQueue: Promise<void> = Promise.resolve();
const FREE_KEY = /^free-\d{4}-\d{2}-\d{2}-\d{6}$/;

async function freeBuild(req: IncomingMessage, res: ServerResponse): Promise<void> {
  if (req.method !== "POST") return json(res, 400, { error: "POST only" });
  if (!sameOrigin(req)) return json(res, 400, { error: "only the game's own pages may save builds" });
  const parsed = parseAssembly(JSON.parse(await readBody(req)) as unknown);
  if (!parsed.ok) return json(res, 400, { error: `not a build: ${parsed.errors.slice(0, 3).join("; ")}` });
  const assembly = parsed.assembly;
  const key = assembly.id;
  if (!FREE_KEY.test(key)) return json(res, 400, { error: "a free build's id is free-YYYY-MM-DD-HHMMSS" });
  if (assembly.parts.length === 0) return json(res, 400, { error: "a build needs a part" });
  const dir = join(dataRoot, "assemblies", "free");
  mkdirSync(dir, { recursive: true });
  writeFileSync(join(dir, `${key}.assembly.json`), `${JSON.stringify(assembly, null, 2)}\n`);
  // Built from a booklet: what moves on it (wheels, rotors, doors) is the reader's rig for that model, carried over.
  const rigged = carriedRig(assembly);
  if (rigged !== undefined) writeFileSync(join(dir, `${key}.rig.json`), `${JSON.stringify(rigged, null, 2)}\n`);
  const run = freeQueue.then(
    () =>
      new Promise<void>((done) => {
        const child = spawn(process.execPath, [join(repoRoot, "tools/bake/src/cli.ts"), "free", key], {
          cwd: repoRoot,
        });
        let err = "";
        child.stderr.on("data", (chunk: Buffer) => {
          err += chunk.toString("utf8");
        });
        child.on("close", (code) => {
          if (code === 0) json(res, 200, { ok: true, key });
          else json(res, 200, { ok: false, error: err.trim().split("\n").at(-1) || `pnpm bake free ${key} failed` });
          done();
        });
      }),
  );
  freeQueue = run.catch(() => undefined);
  await run;
}

/** The rig of the model a build was built from step by step (its booklet: tag), carried onto the build, if there is one. */
function carriedRig(assembly: Assembly): BuildRig | undefined {
  const from = assembly.tags.find((t) => t.startsWith("booklet:"))?.slice("booklet:".length);
  const [set, model] = from?.split("/") ?? [];
  if (set === undefined || model === undefined || !/^[0-9-]+$/.test(set) || !/^b\d+m\d+$/.test(model)) return undefined;
  const known = join(dataRoot, "assemblies", set, `${model}.assembly.json`);
  const rigFile = join(dataRoot, "assemblies", set, `${model}.rig.json`);
  if (!existsSync(known) || !existsSync(rigFile)) return undefined;
  const twin = parseAssembly(JSON.parse(readFileSync(known, "utf8")) as unknown);
  if (!twin.ok) return undefined;
  const rig = JSON.parse(readFileSync(rigFile, "utf8")) as BuildRig;
  return carryRig(rig, twin.assembly.parts, assembly.parts, `${set}/${model}`);
}

/** The sets whose booklet steps pnpm import-reader has written, by folder under data/import/. */
function booklets(req: IncomingMessage, res: ServerResponse): void {
  if (req.method !== "GET") {
    json(res, 405, { error: "GET only" });
    return;
  }
  const root = join(dataRoot, "import");
  const sets = existsSync(root)
    ? readdirSync(root)
        .filter((dir) => /^[0-9]+(-[0-9]+)?$/.test(dir) && existsSync(join(root, dir, "steps.json")))
        .sort()
    : [];
  json(res, 200, { sets });
}

/** booklet-reader's checker on this machine, from .env: where it is, and whether live hints may ask it (they write). */
interface ReaderLink {
  readonly url: string | undefined;
  readonly live: boolean;
}

export function readerLink(env: Readonly<Record<string, string | undefined>>): ReaderLink {
  const raw = env["BRICKLETON_READER_URL"] ?? "http://localhost:8770";
  let url: string | undefined;
  try {
    const u = new URL(raw);
    url = ["localhost", "127.0.0.1", "[::1]"].includes(u.hostname) ? u.origin : undefined;
  } catch {
    url = undefined;
  }
  return { url, live: env["BRICKLETON_READER_HINTS"] === "on" };
}

async function askReader(url: string, path: string, init: RequestInit, ms: number): Promise<Response> {
  return fetch(`${url}${path}`, { ...init, signal: AbortSignal.timeout(ms) });
}

function reader(link: ReaderLink) {
  return async (req: IncomingMessage, res: ServerResponse): Promise<void> => {
    const [path = "", query = ""] = (req.url ?? "").split("?");
    if (link.url === undefined) {
      json(res, 200, { live: false, reachable: false, why: "BRICKLETON_READER_URL is not on this machine" });
      return;
    }
    if (req.method === "GET" && path === "/status") {
      const reachable = await askReader(link.url, "/api/models", {}, 1500)
        .then((r) => r.ok)
        .catch(() => false);
      json(res, 200, { live: link.live, reachable });
      return;
    }
    if (req.method === "GET" && path === "/session") {
      const model = new URLSearchParams(query).get("model") ?? "";
      if (!/^b\d+m\d+$/.test(model)) {
        json(res, 400, { error: "model is b<booklet>m<model>" });
        return;
      }
      const r = await askReader(link.url, `/api/session?model=${model}`, {}, 10_000).catch(() => undefined);
      if (r === undefined || !r.ok) {
        json(res, 502, { error: "the booklet reader isn't answering" });
        return;
      }
      json(res, 200, await r.json());
      return;
    }
    if (req.method === "POST" && (path === "/snaps" || path === "/hints")) {
      if (!sameOrigin(req)) {
        json(res, 403, { error: "only the game's own pages" });
        return;
      }
      if (!link.live) {
        json(res, 403, { error: "live hints are off (BRICKLETON_READER_HINTS)", off: true });
        return;
      }
      const body = JSON.parse(await readBody(req)) as Record<string, unknown>;
      if (typeof body["step"] !== "string" || !Array.isArray(body["history"]) || !Array.isArray(body["unit"])) {
        json(res, 400, { error: "a hint request is { step, history, unit }" });
        return;
      }
      const r = await askReader(
        link.url,
        `/api${path}`,
        { method: "POST", body: JSON.stringify(body), headers: { "Content-Type": "application/json" } },
        120_000,
      ).catch(() => undefined);
      if (r === undefined || !r.ok) {
        json(res, 502, { error: "the booklet reader isn't answering" });
        return;
      }
      json(res, 200, await r.json());
      return;
    }
    json(res, 404, { error: "not a reader call" });
  };
}

function localServices(apiKey: string | undefined, link: ReaderLink): Plugin {
  return {
    name: "brickleton-local-services",
    configureServer(server) {
      server.middlewares.use("/local-data/bake/", serveFrom(bakeRoot));
      server.middlewares.use("/local-data/catalogue/", serveFrom(join(dataRoot, "catalogue")));
      server.middlewares.use("/local-data/parts/", serveFrom(join(dataRoot, "cache/parts")));
      server.middlewares.use("/local-data/import/", serveFrom(join(dataRoot, "import")));
      server.middlewares.use("/local-api/booklets", booklets);
      server.middlewares.use("/local-data/ldconfig", (req, res, next) => {
        req.url = "/LDConfig.ldr";
        serveFrom(join(dataRoot, "ldraw/ldraw"))(req, res, next);
      });
      server.middlewares.use("/local-api/free-build", (req, res) => {
        freeBuild(req, res).catch((error: unknown) => json(res, 500, { error: String(error) }));
      });
      server.middlewares.use("/local-api/standin/", standIn);
      server.middlewares.use("/local-data/sets/", serveFrom(join(dataRoot, "sets")));
      server.middlewares.use("/local-api/set-parts/", setParts);
      server.middlewares.use("/local-api/set-image/", (req, res) => {
        setImage(req, res).catch((error: unknown) => json(res, 500, { error: String(error) }));
      });
      server.middlewares.use("/local-api/reader", (req, res) => {
        reader(link)(req, res).catch((error: unknown) => json(res, 500, { error: String(error) }));
      });
      server.middlewares.use("/local-api/brickeconomy/", (req, res, next) => {
        brickEconomy(apiKey)(req, res, next).catch(next);
      });
    },
  };
}

export default defineConfig(({ mode }) => {
  // Every variable from .env at the repo root, read here on the server only (no VITE_ prefix,
  // so none of it reaches the browser).
  const env = loadEnv(mode, repoRoot, "");
  return { plugins: [localServices(env["BRICKECONOMY_API_KEY"], readerLink(env))] };
});
