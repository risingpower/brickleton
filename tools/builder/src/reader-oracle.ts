// node tools/builder/src/reader-oracle.ts <set> <model> [port]: a stand-in for booklet-reader's checker that answers
// the Build screen's live-hint questions (POST /api/snaps and /api/hints) from a known build of the model
// (data/import/<set>/hints.json), as a reader that is always right would. For trying the live-hint path end to end
// (pnpm build-run --reader-oracle) without asking the real reader, which keeps every answer in its own data/ folder.
// GET /api/session is passed on to the real checker when it's running (that only reads), so the steps, mini builds
// and attach steps are its own; else every step is a main step. Writes nothing.
import { readFileSync } from "node:fs";
import { createServer, type IncomingMessage, type ServerResponse } from "node:http";
import { join, resolve } from "node:path";
import {
  anchorOf,
  composePose,
  type FitPart,
  type HintPart,
  matrixOfPose,
  parseBookletHints,
  poseOfMatrix,
  poseOfTransform,
} from "@brickleton/core";

const repoRoot = resolve(import.meta.dirname, "../../..");
const [set = "60009", model = "b1m3", portArg = "8771"] = process.argv.slice(2);
const REAL = process.env["BRICKLETON_REAL_READER_URL"] ?? "http://localhost:8770";
const HINTS = 3; // as many ranks as the checker gives

const read = parseBookletHints(JSON.parse(readFileSync(join(repoRoot, "data/import", set, "hints.json"), "utf8")));
const known: readonly HintPart[] = read.ok ? (read.hints.models.find((m) => m.key === model)?.parts ?? []) : [];
const steps = (
  JSON.parse(readFileSync(join(repoRoot, "data/import", set, "steps.json"), "utf8")) as {
    models: { key: string; steps: { id: string; sub: boolean }[] }[];
  }
).models.find((m) => m.key === model)?.steps;
const order = new Map((steps ?? []).map((s, i) => [s.id, i]));
if (known.length === 0 || steps === undefined) {
  console.error(`no known build or steps for ${set} ${model}`);
  process.exit(1);
}

type Row = readonly [string, number, readonly number[]];
interface Ask {
  readonly step: string;
  readonly history: readonly (readonly [string, readonly Row[]])[];
  readonly unit: readonly Row[];
}

const near = (a: readonly number[], b: readonly number[]): boolean =>
  a.every((v, i) => Math.abs(v - (b[i] ?? 0)) < 0.5);

/** The known build's places for the part asked about, in the asker's frame, best first; none already filled. */
function places(ask: Ask): number[][] {
  const model: FitPart[] = ask.history.flatMap(([, rows]) =>
    rows.flatMap(([ldraw, colour, m]) => {
      const pose = poseOfMatrix(m);
      return pose === undefined ? [] : [{ ldraw, colour, pose }];
    }),
  );
  const [unit] = ask.unit;
  const anchor = anchorOf(known, model);
  if (unit === undefined || anchor === undefined) return [];
  const [ldraw, colour] = unit;
  const at = order.get(ask.step) ?? 0;
  return known
    .map((p, index) => ({ p, index, d: Math.abs((order.get(p.step) ?? Number.POSITIVE_INFINITY) - at) }))
    .filter(({ p }) => p.ldraw === ldraw && p.colour === colour)
    .sort((a, b) => a.d - b.d || a.index - b.index)
    .map(({ p }) => matrixOfPose(composePose(anchor, poseOfTransform(p.transform))))
    .filter((m) => !model.some((q) => q.ldraw === ldraw && q.colour === colour && near(matrixOfPose(q.pose), m)));
}

function send(res: ServerResponse, status: number, body: unknown): void {
  res.statusCode = status;
  res.setHeader("Content-Type", "application/json");
  res.end(JSON.stringify(body));
}

async function body(req: IncomingMessage): Promise<Ask> {
  let text = "";
  for await (const chunk of req) text += String(chunk);
  return JSON.parse(text) as Ask;
}

async function session(res: ServerResponse): Promise<void> {
  const real = await fetch(`${REAL}/api/session?model=${model}`, { signal: AbortSignal.timeout(5000) })
    .then((r) => (r.ok ? (r.json() as Promise<unknown>) : undefined))
    .catch(() => undefined);
  send(
    res,
    200,
    real ?? {
      set,
      model,
      steps: (steps ?? []).map((s) => ({ id: s.id, kind: "main", chain: null, items: [] })),
    },
  );
}

createServer((req, res) => {
  const path = (req.url ?? "").split("?")[0];
  if (req.method === "GET" && path === "/api/models") return send(res, 200, [{ key: model }]);
  if (req.method === "GET" && path === "/api/session") return void session(res);
  if (req.method === "POST" && (path === "/api/snaps" || path === "/api/hints")) {
    return void body(req).then((ask) => {
      const found = places(ask);
      if (path === "/api/snaps")
        return send(res, 200, { cands: found.map((m) => ({ m, loose: false })), first: false });
      return send(res, 200, { hints: Object.fromEntries(found.slice(0, HINTS).map((_, i) => [String(i), i + 1])) });
    });
  }
  send(res, 404, { error: "not here" });
}).listen(Number(portArg), "127.0.0.1", () => console.log(`reader oracle for ${set} ${model} on ${portArg}`));
