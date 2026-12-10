// pnpm actors-diff <record|replay>: the same frozen crowd drawn twice, for proving a change to how the town draws
// its moving things leaves the picture as it was. Lays out fire-shots' town, lets it run, holds a grand opening,
// then holds every actor still. "record" photographs the crowd by day and by evening and keeps the poses in
// artifacts/actors-diff/poses.json; "replay" draws those very poses and photographs them again, and compares the
// two sets of pictures pixel by pixel. Headless; a throwaway profile.
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { chromium, type Page } from "playwright-core";
import { createServer } from "vite";
import { CHROME_ARGS, repoRoot, webRoot } from "./shared.ts";

const outDir = join(repoRoot, "artifacts/actors-diff");
const mode = process.argv[2] === "replay" ? "replay" : "record";
const VIEW = { width: 1600, height: 900 };

async function frames(page: Page, n = 20): Promise<void> {
  await page.evaluate(async (count) => {
    for (let i = 0; i < count; i++) await new Promise((resolve) => requestAnimationFrame(resolve));
  }, n);
}

/**
 * The city on top of the first town (384 by 256 studs: a main road across at z 144, a road north
 * off it at x 176, a pond in the north-east): a curved road west, an east road above the pond's
 * shore, a lake with a beach in the south-east, a park and a little square.
 */
const ROADS: readonly [{ x: number; z: number }, { x: number; z: number }, { x: number; z: number } | undefined][] = [
  [
    { x: 70, z: 144 },
    { x: 44, z: 36 },
    { x: 18, z: 112 },
  ],
  [{ x: 176, z: 104 }, { x: 380, z: 104 }, undefined],
  [
    { x: 250, z: 144 },
    { x: 330, z: 252 },
    { x: 250, z: 230 },
  ],
];

/** Where each build goes: model key, the middle it aims for (town studs), and the turns to try. */
const PLAN: readonly [string, number, number, readonly number[]][] = [
  ["b3m1", 320, 72, [2, 0, 1, 3]],
  ["b2m1", 110, 60, [0, 1, 2, 3]],
  ["b1m4", 340, 26, [0, 1]],
  ["b1m4", 300, 210, [1, 0]],
  ["b1m3", 176, 60, [1, 3]],
  ["b1m3", 120, 144, [0, 2]],
  ["b1m2", 214, 182, [0]],
];

async function main(): Promise<void> {
  mkdirSync(outDir, { recursive: true });
  const server = await createServer({ root: webRoot, logLevel: "warn", server: { port: 5196, strictPort: false } });
  await server.listen();
  const baseUrl = server.resolvedUrls?.local[0];
  if (baseUrl === undefined) throw new Error("Vite did not report a local URL");
  const browser = await chromium.launch({ channel: "chrome", headless: true, args: CHROME_ARGS });
  try {
    const context = await browser.newContext({ viewport: VIEW, deviceScaleFactor: 2 });
    const page = await context.newPage();
    const errors: string[] = [];
    page.on("pageerror", (error) => errors.push(error.message));
    page.on("console", (message) => {
      if (message.type() === "error") errors.push(message.text());
    });
    await page.goto(baseUrl);
    await page.waitForFunction(() => window.__game?.ready === true || window.__lookError !== undefined, null, {
      timeout: 60_000,
    });
    await page.evaluate(() => window.__game?.reset());

    // The city: roads, a lake and its beach, a park and a square.
    const made = await page.evaluate((roads) => {
      const g = window.__game;
      if (!g) throw new Error("no game");
      const out = roads.map(([from, to, bend]) => g.buildRoad(from, to, bend).ok);
      const width = g.state().plates.width * 8;
      const tiles = (test: (x: number, z: number) => boolean): number[] => {
        const list: number[] = [];
        for (let tz = 0; tz < g.state().plates.depth * 8; tz++)
          for (let tx = 0; tx < width; tx++) if (test(tx * 4 + 2, tz * 4 + 2)) list.push(tz * width + tx);
        return list;
      };
      const lake = (x: number, z: number) => Math.hypot((x - 330) / 1.3, z - 205) < 30;
      const beach = (x: number, z: number) => !lake(x, z) && Math.hypot((x - 330) / 1.3, z - 205) < 36;
      out.push(g.paintTiles(tiles(beach), "sand").ok, g.paintTiles(tiles(lake), "water").ok);
      out.push(
        g.paintTiles(
          tiles((x, z) => Math.hypot(x - 90, z - 205) < 34),
          undefined,
          "park",
        ).ok,
      );
      out.push(
        g.paintTiles(
          tiles((x, z) => x >= 196 && x < 236 && z >= 166 && z < 198),
          "paving",
        ).ok,
      );
      return out;
    }, ROADS);
    console.log(`city: ${JSON.stringify(made)}`);
    await page.evaluate(() => window.__game?.openTreasurer());
    const drawer = page.locator(".treasurer");
    const add = drawer.locator("form").filter({ has: page.locator('input[name="number"]') });
    for (let i = 0; i < 2; i++) {
      for (const [k, v] of Object.entries({ number: "60009", theme: "City", name: "Fire Rescue", price: "20" }))
        await add.locator(`input[name="${k}"]`).fill(v);
      await add.locator('button[type="submit"]').click();
    }
    const stages = drawer.locator(".set select");
    for (let i = 0; i < (await stages.count()); i++) await stages.nth(i).selectOption("complete");
    // Each set checked complete makes the front page: photograph the first, then cheer them away.
    await page.locator(".front").first().waitFor();
    await page.waitForTimeout(700);
    // The newest front page lies on top of the others, so cheer from the top down.
    while ((await page.locator(".front button").count()) > 0) await page.locator(".front button").last().click();
    await drawer.locator("header button").click();
    await page.waitForTimeout(300);

    const placed = await page.evaluate((plan) => {
      const g = window.__game;
      if (!g) throw new Error("no game");
      const t = g.state();
      const corner = { x: (-t.plates.width * 32) / 2, z: (-t.plates.depth * 32) / 2 };
      const used = new Set<string>();
      const out: string[] = [];
      for (const [key, tx, tz, turns] of plan) {
        const b = Object.values(g.state().builds).find((x) => !used.has(x.id) && x.model === key);
        if (!b) continue;
        used.add(b.id);
        let done = false;
        for (const t of turns) {
          if (done) break;
          g.cancel();
          g.startPlacing(b.id);
          for (let i = 0; i < t; i++) g.turn();
          for (let r = 0; r <= 40 && !done; r += 2) {
            for (let dx = -r; dx <= r && !done; dx += 2) {
              for (let dz = -r; dz <= r && !done; dz += 2) {
                if (Math.max(Math.abs(dx), Math.abs(dz)) !== r) continue;
                g.hover(corner.x + tx + dx, corner.z + tz + dz);
                done = g.commit().ok;
              }
            }
          }
        }
        if (!done) g.cancel();
        out.push(`${b.id}: ${done ? "placed" : "no room"}`);
      }
      g.select(undefined);
      return out;
    }, PLAN);
    console.log(placed.join("\n"));
    await page.evaluate(() => {
      const style = document.createElement("style");
      style.dataset["hide"] = "";
      style.textContent = ".hud.storage, .hud.brand, .toast { display:none !important; }";
      document.head.append(style);
    });

    const shot = async (name: string): Promise<{ drawCalls: number; triangles: number } | undefined> => {
      await frames(page, 6);
      await page.screenshot({ path: join(outDir, `${mode}-${name}.png`) });
      return page.evaluate(() => window.__game?.frameStats());
    };
    const house = await page.evaluate(() => {
      const g = window.__game;
      const p = Object.values(g?.state().placements ?? {}).find((x) => x.build.endsWith("-b3m1"));
      return p === undefined ? undefined : { build: p.build, centre: g?.centreOf(p.id) };
    });
    if (house?.centre === undefined) throw new Error("no house for the opening");
    const posesFile = join(outDir, "poses.json");
    let frozen: { id: string; x: number; z: number }[] = [];
    if (mode === "record") {
      // Let the town get going, then a grand opening: a crowd gathers.
      await page.waitForTimeout(12_000);
      await page.evaluate((build) => window.__game?.celebrate(build), house.build);
      await page.waitForTimeout(14_000);
      const poses = await page.evaluate(() => window.__game?.freeze());
      writeFileSync(posesFile, JSON.stringify(poses));
      frozen = (poses ?? []) as { id: string; x: number; z: number }[];
      console.log(`frozen ${poses?.length ?? 0} actors`);
    } else {
      if (!existsSync(posesFile)) throw new Error("run record first");
      frozen = JSON.parse(readFileSync(posesFile, "utf8")) as { id: string; x: number; z: number }[];
      await page.evaluate((p) => window.__game?.freeze(p), frozen);
    }
    // Look at the people: the middle of everyone out walking.
    const people = frozen.filter((a) => a.id.includes("-person-"));
    if (people.length === 0) throw new Error("nobody out walking");
    const c = {
      x: people.reduce((s, a) => s + a.x, 0) / people.length,
      z: people.reduce((s, a) => s + a.z, 0) / people.length,
    };
    const report: string[] = [];
    await page.evaluate((p) => window.__game?.lookAt(p.x, p.z, 120, -50, 50), c);
    await page.waitForTimeout(1500);
    report.push(`crowd: ${JSON.stringify(await shot("1-crowd"))}`);
    await page.evaluate(() => window.__game?.lookAt(0, 0, 560, -45, 55));
    await page.waitForTimeout(1500);
    report.push(`town: ${JSON.stringify(await shot("2-town"))}`);
    await page.evaluate(() => window.__game?.setEvening(true));
    await page.evaluate((p) => window.__game?.lookAt(p.x, p.z, 120, -50, 50), c);
    await page.waitForTimeout(4000);
    report.push(`evening: ${JSON.stringify(await shot("3-evening"))}`);
    if (mode === "replay") {
      // A tap still finds the person drawn there: click one, let the town go, and they stop to wave.
      await page.evaluate((p) => window.__game?.lookAt(p.x, p.z, 120, -50, 50), c);
      await page.waitForTimeout(1500);
      // Morning, and the town as it is now (the recorded poses were another run's), held still while the tap is
      // aimed. Last, so the pictures above were all of the recorded poses.
      await page.evaluate(() => window.__game?.setEvening(false));
      await page.evaluate(() => window.__game?.freeze(null));
      await page.waitForTimeout(20_000);
      const live = (await page.evaluate(() => window.__game?.freeze())) as { id: string; x: number; z: number }[];
      const walker = await page.evaluate((list) => {
        const walking = new Set(
          (window.__game?.agents() ?? []).filter((a) => a.kind === "person" && a.speed > 0.5).map((a) => a.build),
        );
        return list.find((a) => walking.has(a.id));
      }, live);
      if (walker === undefined) throw new Error("nobody walking to tap");
      await page.evaluate((p) => window.__game?.lookAt(p.x, p.z, 60, -50, 50), walker);
      await page.waitForTimeout(1500);
      const at = await page.evaluate((p) => window.__game?.screenOf(p.x, p.z), walker);
      const target = at === undefined ? undefined : { id: walker.id, x: at.x, y: at.y };
      if (target === undefined) throw new Error("no person on screen to tap");
      let waved = false;
      for (const lift of [14, 20, 8, 26]) {
        await page.mouse.click(target.x, target.y - lift);
        await page.evaluate(() => window.__game?.freeze(null));
        await page.waitForTimeout(500);
        const speed = await page.evaluate(
          (id) => window.__game?.agents().find((a) => a.build === id)?.speed,
          target.id,
        );
        if (speed !== undefined && Math.abs(speed) < 0.1) {
          waved = true;
          break;
        }
        await page.evaluate((p) => window.__game?.freeze(p), live);
      }
      report.push(`tap on ${target.id}: ${waved ? "stopped to wave" : "NOT picked"}`);
    }
    console.log(report.join("\n"));
    if (errors.length > 0) console.log(`page errors:\n${errors.join("\n")}`);
  } finally {
    await browser.close();
    await server.close();
  }
}

main().catch((error: unknown) => {
  console.error(error);
  process.exit(1);
});
