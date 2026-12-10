// pnpm play-shots: the living town in Chrome on the real GPU. Lays out a small town (a T of roads
// and a lake) with 60009's builds, lets it run, and writes screenshots and a video of cars on the
// roads, a boat out on the water, the helicopter flying, and driving and flying by hand, to
// artifacts/play/. For looking, not timing. A throwaway profile: nothing touches a real save.
import { spawnSync } from "node:child_process";
import { mkdirSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { chromium, type Page } from "playwright-core";
import { createServer } from "vite";
import { CHROME_ARGS, repoRoot, webRoot } from "./shared.ts";

const outDir = join(repoRoot, "artifacts/play");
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
  rmSync(outDir, { recursive: true, force: true });
  mkdirSync(outDir, { recursive: true });
  const server = await createServer({ root: webRoot, logLevel: "warn", server: { port: 5198, strictPort: false } });
  await server.listen();
  const baseUrl = server.resolvedUrls?.local[0];
  if (baseUrl === undefined) throw new Error("Vite did not report a local URL");
  const browser = await chromium.launch({ channel: "chrome", headless: false, args: CHROME_ARGS });
  try {
    const context = await browser.newContext({ viewport: VIEW, deviceScaleFactor: 2 });
    const page = await context.newPage();
    // A video from Chrome's screencast frames, put together with ffmpeg if it is installed.
    const cdp = await context.newCDPSession(page);
    const clip: { data: string; at: number }[] = [];
    let recording = false;
    cdp.on("Page.screencastFrame", (frame: { data: string; sessionId: number; metadata: { timestamp?: number } }) => {
      if (recording) clip.push({ data: frame.data, at: frame.metadata.timestamp ?? Date.now() / 1000 });
      void cdp.send("Page.screencastFrameAck", { sessionId: frame.sessionId }).catch(() => undefined);
    });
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
      for (const [k, v] of Object.entries({ number: "60009", theme: "City", name: "Helicopter Arrest", price: "20" }))
        await add.locator(`input[name="${k}"]`).fill(v);
      await add.locator('button[type="submit"]').click();
    }
    const stages = drawer.locator(".set select");
    for (let i = 0; i < (await stages.count()); i++) await stages.nth(i).selectOption("complete");
    // Each set checked complete makes the front page: photograph the first, then cheer them away.
    await page.locator(".front").first().waitFor();
    await page.waitForTimeout(700);
    await page.screenshot({ path: join(outDir, "0-grand-opening.png") });
    while ((await page.locator(".front button").count()) > 0) await page.locator(".front button").first().click();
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

    const shot = async (name: string) => {
      await frames(page, 4);
      await page.screenshot({ path: join(outDir, `${name}.png`) });
    };
    const agents = () => page.evaluate(() => window.__game?.agents() ?? []);
    await page.evaluate(() => window.__game?.lookAt(0, 0, 330, 30, 42));
    await shot("1-start");
    await cdp.send("Page.startScreencast", {
      format: "jpeg",
      quality: 85,
      maxWidth: VIEW.width,
      maxHeight: VIEW.height,
    });
    recording = true;
    // Everything goes out within a few seconds of a tap.
    await page.evaluate(() => {
      const g = window.__game;
      for (const a of g?.agents() ?? []) g?.tap(a.build);
    });
    for (const t of [3, 8, 14]) {
      await page.waitForTimeout(t === 3 ? 3000 : t === 8 ? 5000 : 6000);
      await shot(`2-after-${t}s`);
      console.log(
        `${t}s: ${(await agents()).map((a) => `${a.build} ${a.mode} (${a.x.toFixed(0)},${a.z.toFixed(0)},${a.y.toFixed(0)})`).join("; ")}`,
      );
    }
    // Close on the helicopter while it flies.
    const heli = (await agents()).find((a) => a.kind === "aircraft");
    if (heli) {
      await page.evaluate(([x, z]) => window.__game?.lookAt(x - 192, z - 128, 90, 30, 30), [heli.x, heli.z] as const);
      await shot("3-helicopter");
    }
    // Driving by hand: the first car, W for three seconds then a turn.
    const car = (await agents()).find((a) => a.kind === "car");
    if (car) {
      await page.evaluate((b) => window.__game?.drive(b), car.build);
      await page.waitForTimeout(2000);
      await shot("4-driving-still");
      await page.keyboard.down("w");
      await page.waitForTimeout(2500);
      await shot("4-driving");
      // From the seat (V), then back to the view from behind.
      await page.keyboard.press("v");
      await page.waitForTimeout(800);
      await shot("4a-driving-seat");
      await page.keyboard.press("v");
      await page.keyboard.down("a");
      await page.waitForTimeout(1500);
      await page.keyboard.up("a");
      await page.keyboard.up("w");
      await shot("4b-driving-turned");
      // Into the park: the first tree (or person) it hits comes apart, lies a while, and builds itself again.
      // The car parked nearest the park, from home.
      await page.keyboard.press("Escape");
      await page.waitForTimeout(300);
      const target = { x: 90, z: 205 };
      const cars = (await agents()).filter((a) => a.kind === "car");
      const near = cars.sort((p, q) => Math.hypot(p.x - 90, p.z - 205) - Math.hypot(q.x - 90, q.z - 205))[0] ?? car;
      await page.evaluate((b) => window.__game?.drive(b), near.build);
      await page.waitForTimeout(1500);
      // Braking hard from speed: the tyres slide and leave marks.
      await page.keyboard.down("w");
      await page.waitForTimeout(2500);
      await page.keyboard.up("w");
      await page.keyboard.down("s");
      let slid = 0;
      for (let i = 0; i < 7; i++) {
        await page.waitForTimeout(100);
        if ((await agents()).find((a) => a.build === near.build)?.skid) slid++;
      }
      await page.keyboard.up("s");
      console.log(`skid: sliding in ${slid} of 7 looks`);
      await shot("4c-skid-marks");
      // They hold a couple of seconds, then fade out.
      await page.waitForTimeout(5000);
      await shot("4c2-skid-faded");

      let hitAt: number | undefined;
      const before = new Set(await page.evaluate(() => window.__game?.knocked() ?? []));
      await page.keyboard.down("w");
      for (let i = 0; i < 300 && hitAt === undefined; i++) {
        const me = (await agents()).find((a) => a.build === near.build);
        if (me === undefined) break;
        const want = Math.atan2(target.x - me.x, target.z - me.z);
        const off = Math.atan2(Math.sin(want - me.heading), Math.cos(want - me.heading));
        if (off > 0.08) await page.keyboard.down("a");
        else await page.keyboard.up("a");
        if (off < -0.08) await page.keyboard.down("d");
        else await page.keyboard.up("d");
        await page.waitForTimeout(50);
        const down = (await page.evaluate(() => window.__game?.knocked() ?? [])).filter((k) => !before.has(k)).length;
        const person = (await agents()).some((a) => a.knocked !== undefined);
        if (down > 0 || person) {
          hitAt = Date.now();
        }
      }
      for (const k of ["w", "a", "d"]) await page.keyboard.up(k);
      console.log(hitAt === undefined ? "crash: nothing hit" : "crash: knocked something over");
      if (hitAt !== undefined) {
        const spot = (await page.evaluate(() => window.__game?.knocked() ?? [])).find((k) => !before.has(k));
        // Braking on the grass: churned earth, not rubber.
        await page.keyboard.down("w");
        await page.waitForTimeout(600);
        await page.keyboard.up("w");
        await page.keyboard.down("s");
        await page.waitForTimeout(500);
        await page.keyboard.up("s");
        await shot("4d-crash-chase");
        await page.keyboard.press("v");
        await page.waitForTimeout(500);
        await shot("4e-seat-in-park");
        await page.keyboard.press("v");
        // Close up on what it knocked over: in pieces, then coming back together.
        await page.keyboard.press("Escape");
        const [kx = 0, kz = 0] = (spot ?? "0,0").split(",").map(Number);
        await page.evaluate(([x, z]) => window.__game?.lookAt(x - 192, z - 128, 45, 30, 30), [kx, kz] as const);
        await page.waitForTimeout(400);
        await shot("4f-crash-pieces");
        await page.waitForTimeout(Math.max(0, hitAt + 14_200 - Date.now()));
        await shot("4g-crash-rebuilding");
        await page.waitForTimeout(1200);
        await shot("4h-crash-whole");
      }
      await page.keyboard.press("Escape");
    }
    // Flying by hand: up, then forward (it leans into its speed).
    const h2 = (await agents()).find((a) => a.kind === "aircraft");
    if (h2) {
      await page.evaluate((b) => window.__game?.drive(b), h2.build);
      await page.keyboard.down("e");
      await page.waitForTimeout(3000);
      await page.keyboard.up("e");
      await page.keyboard.down("w");
      await page.waitForTimeout(2500);
      await shot("5-flying");
      await page.keyboard.up("w");
      await page.keyboard.press("Escape");
    }
    // Doors and flaps: the house, close up, shut and then with every hinge tapped once.
    const house = await page.evaluate(() => {
      const g = window.__game;
      const p = Object.values(g?.state().placements ?? {}).find((x) => x.build.endsWith("-b3m1"));
      return p === undefined ? undefined : { build: p.build, at: g?.centreOf(p.id) };
    });
    if (house?.at) {
      await page.evaluate((c) => window.__game?.lookAt(c.x, c.z, 75, 25, 30), house.at);
      await shot("6a-house-shut");
      await page.evaluate((b) => {
        for (let m = 0; m < 14; m++) window.__game?.tap(b, m);
      }, house.build);
      await page.waitForTimeout(800);
      await shot("6b-house-opened");
    }
    // The parked car's doors.
    const parkedCar = (await agents()).find((a) => a.kind === "car" && a.mode === "home");
    if (parkedCar) {
      await page.evaluate(([x, z]) => window.__game?.lookAt(x - 192, z - 128, 40, 300, 35), [
        parkedCar.x,
        parkedCar.z,
      ] as const);
      await page.evaluate((b) => {
        window.__game?.tap(b, 0);
        window.__game?.tap(b, 1);
      }, parkedCar.build);
      await page.waitForTimeout(800);
      await shot("6c-car-doors");
    }
    // Frame times with everything moving (for looking, not a budget): the overview and a street.
    const fps = async (label: string) => {
      const r = await page.evaluate(async () => {
        const times: number[] = [];
        let last = performance.now();
        const end = last + 3000;
        while (performance.now() < end) {
          await new Promise((resolve) => requestAnimationFrame(resolve));
          const now = performance.now();
          times.push(now - last);
          last = now;
        }
        times.sort((a, b) => a - b);
        return {
          avg: 1000 / (times.reduce((a, b) => a + b, 0) / times.length),
          p95: times[Math.floor(times.length * 0.95)],
        };
      });
      console.log(`${label}: ${r.avg.toFixed(0)} fps, p95 ${r.p95?.toFixed(1)} ms`);
    };
    recording = false;
    await cdp.send("Page.stopScreencast");
    await page.evaluate(() => window.__game?.lookAt(0, 0, 330, 30, 42));
    await fps("overview");
    await page.evaluate(() => window.__game?.lookAt(-20, 16, 60, 30, 25));
    await fps("street");
    if (process.env["PROFILE"] === "1") {
      await cdp.send("Profiler.enable");
      await cdp.send("Profiler.start");
      await page.waitForTimeout(3000);
      const { profile } = (await cdp.send("Profiler.stop")) as {
        profile: {
          nodes: { id: number; callFrame: { functionName: string; url: string; lineNumber: number } }[];
          samples: number[];
          timeDeltas: number[];
        };
      };
      const byId = new Map(profile.nodes.map((n) => [n.id, n]));
      const self = new Map<string, number>();
      profile.samples.forEach((id, i) => {
        const n = byId.get(id);
        if (n === undefined) return;
        const key = `${n.callFrame.functionName || "(anon)"} ${n.callFrame.url.split("/").pop()}:${n.callFrame.lineNumber}`;
        self.set(key, (self.get(key) ?? 0) + (profile.timeDeltas[i] ?? 0));
      });
      for (const [k, v] of [...self].sort((a, b) => b[1] - a[1]).slice(0, 25))
        console.log(`${(v / 1000).toFixed(0)} ms  ${k}`);
    }
    await cdp.send("Page.startScreencast", {
      format: "jpeg",
      quality: 85,
      maxWidth: VIEW.width,
      maxHeight: VIEW.height,
    });
    recording = true;

    // A chase: tap a car that is out again; the helicopter goes after it.
    const runner = (await agents()).find((a) => a.kind === "car" && a.mode === "out");
    if (runner) {
      await page.evaluate((b) => window.__game?.tap(b), runner.build);
      await page.waitForTimeout(9000);
      const now = (await agents()).find((a) => a.build === runner.build);
      if (now) {
        await page.evaluate(([x, z]) => window.__game?.lookAt(x - 192, z - 128, 110, 30, 38), [now.x, now.z] as const);
        await shot("8c-chase");
      }
    }

    // People: the set's figures walking the pavements; one stops and waves when tapped.
    const walker = (await agents()).find((a) => a.kind === "person" && a.speed > 0.5);
    console.log(`people out: ${(await agents()).filter((a) => a.kind === "person").length}`);
    if (walker) {
      await page.evaluate(([x, z]) => window.__game?.lookAt(x - 192, z - 128, 26, 30, 28), [
        walker.x,
        walker.z,
      ] as const);
      await shot("8a-walking");
      await page.evaluate((b) => window.__game?.tap(b), walker.build);
      await page.waitForTimeout(500);
      await shot("8b-waving");
    }
    // Someone indoors on an errand: tap their building and out they come, waving.
    let indoors: { build: string; placement: string } | undefined;
    for (let i = 0; i < 60 && indoors === undefined; i++) {
      await page.waitForTimeout(1000);
      indoors = await page.evaluate(() => {
        const g = window.__game;
        const t = g?.state();
        const who = g?.agents().find((a) => a.kind === "person" && (a as { hidden?: boolean }).hidden);
        if (!t || !who) return undefined;
        const p = Object.values(t.placements).find((q) => {
          const b = t.builds[q.build];
          if (!b) return false;
          // Either way round (the page's view of a placement has no turn).
          const n = Math.max(b.footprint.width, b.footprint.depth);
          return who.x >= q.x - 1 && who.x <= q.x + n + 1 && who.z >= q.z - 1 && who.z <= q.z + n + 1;
        });
        return p === undefined ? undefined : { build: p.build, placement: p.id };
      });
    }
    if (indoors) {
      const at = await page.evaluate((id) => window.__game?.centreOf(id), indoors.placement);
      if (at) await page.evaluate((c) => window.__game?.lookAt(c.x, c.z, 70, 20, 30), at);
      await page.evaluate((b) => window.__game?.tap(b), indoors.build);
      await page.waitForTimeout(600);
      await shot("8e-out-to-wave");
    } else console.log("nobody went indoors to tap out");

    // Someone on a stroll in the park, standing on the grass among the trees.
    let stroller: { x: number; z: number } | undefined;
    for (let i = 0; i < 90 && stroller === undefined; i++) {
      await page.waitForTimeout(1000);
      stroller = await page.evaluate(() => {
        const a = window.__game
          ?.agents()
          .find((v) => v.kind === "person" && v.speed === 0 && Math.hypot(v.x - 90, v.z - 205) < 30);
        return a === undefined ? undefined : { x: a.x, z: a.z };
      });
    }
    if (stroller) {
      const s = stroller;
      await page.evaluate((v) => {
        const t = window.__game?.state();
        if (!t) return;
        return window.__game?.lookAt((-t.plates.width * 32) / 2 + v.x, (-t.plates.depth * 32) / 2 + v.z, 45, 30, 30);
      }, s);
      await shot("8f-park-stroll");
    } else console.log("nobody strolled in the park");

    // A grand opening at the house: the town's people gather outside it.
    const opened = await page.evaluate(() => {
      const g = window.__game;
      const p = Object.values(g?.state().placements ?? {}).find((x) => x.build.endsWith("-b3m1"));
      if (p === undefined) return undefined;
      g?.celebrate(p.build);
      return g?.centreOf(p.id);
    });
    if (opened) {
      await page.evaluate((c) => window.__game?.lookAt(c.x, c.z + 10, 110, -60, 30), opened);
      await page.waitForTimeout(100_000);
      await shot("8d-grand-opening-crowd");
    }
    // Evening: lamps and windows lit.
    await page.evaluate(() => window.__game?.setEvening(true));
    await page.evaluate(() => window.__game?.lookAt(40, 10, 150, 25, 32));
    await page.waitForTimeout(2500);
    await shot("9a-evening");
    const house2 = await page.evaluate(() => {
      const g = window.__game;
      const p = Object.values(g?.state().placements ?? {}).find((x) => x.build.endsWith("-b3m1"));
      return p === undefined ? undefined : g?.centreOf(p.id);
    });
    if (house2) {
      await page.evaluate((c) => window.__game?.lookAt(c.x, c.z, 70, 25, 22), house2);
      await shot("9b-evening-house");
    }
    // Later in the evening: most people home and indoors, the vehicles parked.
    await page.evaluate(() => window.__game?.lookAt(40, 10, 220, 25, 38));
    await page.waitForTimeout(100_000);
    await shot("9c-evening-later");
    console.log(
      `evening, later: ${(await agents()).filter((a) => a.kind === "person" && !(a as { hidden?: boolean }).hidden).length} people out, ${(await agents()).filter((a) => a.kind !== "person" && a.mode !== "home").length} vehicles out`,
    );
    await page.evaluate(() => window.__game?.setEvening(false));
    await page.evaluate(() => window.__game?.lookAt(0, 0, 330, 30, 42));
    await page.waitForTimeout(4000);

    // The Ground tools with the real mouse: a curved road (drag its ends, pull the bend, click),
    // a stroke of water, and the zones shown while zoning.
    await page.evaluate(() => document.querySelector<HTMLStyleElement>("style[data-hide]")?.remove());
    await page.evaluate(() => window.__game?.lookAt(-90, 60, 160, 20, 55));
    await frames(page, 20);
    await page.getByRole("button", { name: "Ground", exact: true }).click();
    const roadsBefore = await page.evaluate(() => Object.keys(window.__game?.state().roads?.edges ?? {}).length);
    await page.getByRole("button", { name: "Curved road" }).click();
    // On open grass in the middle of the screen, wherever the camera is.
    const a = { x: 600, y: 760 };
    const b = { x: 1150, y: 800 };
    const c = { x: 880, y: 620 };
    if (a && b && c) {
      await page.mouse.move(a.x, a.y);
      await page.mouse.down();
      await page.mouse.move(b.x, b.y, { steps: 8 });
      await page.mouse.up();
      await page.mouse.move(c.x, c.y, { steps: 8 });
      await shot("7a-drawing-curve");
      await page.mouse.down();
      await page.mouse.up();
    }
    const roadsAfter = await page.evaluate(() => Object.keys(window.__game?.state().roads?.edges ?? {}).length);
    console.log(
      `curved road by mouse: ${roadsBefore} -> ${roadsAfter} roads; ${await page.locator(".toast").textContent()}`,
    );
    await page.getByRole("button", { name: "Water", exact: true }).click();
    const w0 = { x: 650, y: 860 };
    const w1 = { x: 900, y: 880 };
    if (w0 && w1) {
      await page.mouse.move(w0.x, w0.y);
      await page.mouse.down();
      await page.mouse.move(w1.x, w1.y, { steps: 10 });
      await page.mouse.up();
    }
    // Undo takes the water back, then the road.
    await page.getByRole("button", { name: "Undo", exact: true }).click();
    await page.getByRole("button", { name: "Undo", exact: true }).click();
    const roadsUndone = await page.evaluate(() => Object.keys(window.__game?.state().roads?.edges ?? {}).length);
    console.log(`after two undos: ${roadsUndone} roads (was ${roadsBefore})`);
    await page.getByRole("button", { name: "Park", exact: true }).click();
    await frames(page, 10);
    await shot("7b-tools-and-zones");
    await page.getByRole("button", { name: "Done" }).click();
    console.log(errors.length === 0 ? "no page errors" : `page errors:\n${errors.join("\n")}`);
    if (errors.length > 0) process.exitCode = 1;
    recording = false;
    await cdp.send("Page.stopScreencast");
    await context.close();
    writeVideo(clip, join(outDir, "living-town.mp4"));
  } finally {
    await browser.close();
    await server.close();
  }
  console.log(`screenshots and video in ${outDir}`);
}

/** Screencast frames to an mp4, each frame held until the next one came. */
function writeVideo(clip: readonly { data: string; at: number }[], file: string): void {
  if (clip.length < 2) return;
  const dir = join(outDir, "frames");
  mkdirSync(dir, { recursive: true });
  const lines: string[] = [];
  clip.forEach((f, i) => {
    const name = `f${String(i).padStart(5, "0")}.jpg`;
    writeFileSync(join(dir, name), Buffer.from(f.data, "base64"));
    const next = clip[i + 1];
    lines.push(`file '${name}'`, `duration ${Math.max(0.01, (next?.at ?? f.at + 0.04) - f.at).toFixed(3)}`);
  });
  writeFileSync(join(dir, "list.txt"), `${lines.join("\n")}\n`);
  const run = spawnSync(
    "ffmpeg",
    [
      "-y",
      "-loglevel",
      "error",
      "-f",
      "concat",
      "-i",
      "list.txt",
      "-vf",
      "fps=30,scale=1600:-2",
      "-pix_fmt",
      "yuv420p",
      file,
    ],
    { cwd: dir, encoding: "utf8" },
  );
  if (run.error !== undefined) console.log("no ffmpeg: video skipped");
  else if (run.status !== 0) console.log(`ffmpeg failed: ${run.stderr}`);
  else console.log(`video: ${file} (${clip.length} frames)`);
  rmSync(dir, { recursive: true, force: true });
}

await main();
