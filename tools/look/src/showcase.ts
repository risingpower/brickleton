// pnpm showcase: a short, smooth video of the living town for sharing. Lays out the play-shots
// city, lets it settle, then records Chrome's screencast at 1x while the camera orbits slowly:
// traffic and people, a police chase, a grand opening's crowd, evening falling. Writes artifacts/play/showcase.mp4 (needs
// ffmpeg). A throwaway profile: nothing touches a real save.
import { spawnSync } from "node:child_process";
import { mkdirSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { chromium } from "playwright-core";
import { createServer } from "vite";
import { CHROME_ARGS, repoRoot, webRoot } from "./shared.ts";

const outDir = join(repoRoot, "artifacts/play");
const VIEW = { width: 1600, height: 900 };

async function main(): Promise<void> {
  mkdirSync(outDir, { recursive: true });
  const server = await createServer({ root: webRoot, logLevel: "warn", server: { port: 5199, strictPort: false } });
  await server.listen();
  const baseUrl = server.resolvedUrls?.local[0];
  if (baseUrl === undefined) throw new Error("Vite did not report a local URL");
  const browser = await chromium.launch({ channel: "chrome", headless: false, args: CHROME_ARGS });
  try {
    const context = await browser.newContext({ viewport: VIEW, deviceScaleFactor: 1 });
    const page = await context.newPage();
    await page.goto(baseUrl);
    await page.waitForFunction(() => window.__game?.ready === true, null, { timeout: 60_000 });
    await page.evaluate(() => window.__game?.reset());
    // The grand-opening front page would cover the clicks this script makes.
    await page.addStyleTag({ content: ".front, .confetti { display:none !important; }" });

    // The city, its sets bought and checked, its builds out (as play-shots lays it out).
    await page.evaluate(() => {
      const g = window.__game;
      if (!g) throw new Error("no game");
      g.buildRoad({ x: 70, z: 144 }, { x: 44, z: 36 }, { x: 18, z: 112 });
      g.buildRoad({ x: 176, z: 104 }, { x: 380, z: 104 });
      g.buildRoad({ x: 250, z: 144 }, { x: 330, z: 252 }, { x: 250, z: 230 });
      const width = g.state().plates.width * 8;
      const tiles = (test: (x: number, z: number) => boolean): number[] => {
        const list: number[] = [];
        for (let tz = 0; tz < g.state().plates.depth * 8; tz++)
          for (let tx = 0; tx < width; tx++) if (test(tx * 4 + 2, tz * 4 + 2)) list.push(tz * width + tx);
        return list;
      };
      const lake = (x: number, z: number) => Math.hypot((x - 330) / 1.3, z - 205) < 30;
      g.paintTiles(
        tiles((x, z) => !lake(x, z) && Math.hypot((x - 330) / 1.3, z - 205) < 36),
        "sand",
      );
      g.paintTiles(tiles(lake), "water");
      g.paintTiles(
        tiles((x, z) => Math.hypot(x - 90, z - 205) < 34),
        undefined,
        "park",
      );
      g.paintTiles(
        tiles((x, z) => x >= 196 && x < 236 && z >= 166 && z < 198),
        "paving",
      );
    });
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
    await drawer.locator("header button").click();
    await page.waitForTimeout(300);
    await page.evaluate(() => {
      const g = window.__game;
      if (!g) throw new Error("no game");
      const t = g.state();
      const corner = { x: (-t.plates.width * 32) / 2, z: (-t.plates.depth * 32) / 2 };
      const plan: [string, number, number, number[]][] = [
        ["b3m1", 320, 72, [2, 0, 1, 3]],
        ["b2m1", 110, 60, [0, 1, 2, 3]],
        ["b1m4", 340, 26, [0, 1]],
        ["b1m4", 300, 210, [1, 0]],
        ["b1m3", 176, 60, [1, 3]],
        ["b1m3", 120, 144, [0, 2]],
      ];
      const used = new Set<string>();
      for (const [key, tx, tz, turns] of plan) {
        const b = Object.values(g.state().builds).find((x) => !used.has(x.id) && x.model === key);
        if (!b) continue;
        used.add(b.id);
        let done = false;
        for (const t2 of turns) {
          if (done) break;
          g.cancel();
          g.startPlacing(b.id);
          for (let i = 0; i < t2; i++) g.turn();
          for (let r = 0; r <= 40 && !done; r += 2)
            for (let dx = -r; dx <= r && !done; dx += 2)
              for (let dz = -r; dz <= r && !done; dz += 2) {
                if (Math.max(Math.abs(dx), Math.abs(dz)) !== r) continue;
                g.hover(corner.x + tx + dx, corner.z + tz + dz);
                done = g.commit().ok;
              }
        }
        if (!done) g.cancel();
      }
      g.select(undefined);
      for (const a of g.agents()) if (a.kind !== "person") g.tap(a.build);
      // A grand opening at the house: the crowd gathers while the clip goes on.
      const house = Object.values(g.state().placements).find((p) => p.build.endsWith("-b3m1"));
      if (house) g.celebrate(house.build);
    });
    await page.evaluate(() => {
      const style = document.createElement("style");
      style.textContent = ".hud.storage, .hud.brand, .hud.toolbar, .hud.selection, .toast { display:none !important; }";
      document.head.append(style);
    });
    await page.waitForTimeout(12000); // traffic out, people walking

    const cdp = await context.newCDPSession(page);
    const clip: { data: string; at: number }[] = [];
    // Frames are kept only while recording; a pause is cut out of the clip.
    let recording = true;
    cdp.on("Page.screencastFrame", (frame: { data: string; sessionId: number; metadata: { timestamp?: number } }) => {
      if (recording) clip.push({ data: frame.data, at: frame.metadata.timestamp ?? Date.now() / 1000 });
      void cdp.send("Page.screencastFrameAck", { sessionId: frame.sessionId }).catch(() => undefined);
    });
    await cdp.send("Page.startScreencast", {
      format: "jpeg",
      quality: 88,
      maxWidth: VIEW.width,
      maxHeight: VIEW.height,
    });
    /** The camera eases round the town for `seconds`, from one view to another (degrees, studs). */
    const orbit = (
      seconds: number,
      from: [number, number, number, number, number],
      to: [number, number, number, number, number],
    ) =>
      page.evaluate(
        async ([s, a, b]) => {
          const start = performance.now();
          for (;;) {
            const t = Math.min(1, (performance.now() - start) / (s * 1000));
            const e = t * t * (3 - 2 * t);
            const mix = (i: number) => (a[i] ?? 0) + ((b[i] ?? 0) - (a[i] ?? 0)) * e;
            await window.__game?.lookAt(mix(0), mix(1), mix(2), mix(3), mix(4));
            if (t >= 1) break;
          }
        },
        [seconds, from, to] as const,
      );
    // Kept on the sunny side (the sun is behind the camera between about -40 and 80 degrees), so the
    // glossy ground never glares white.
    await orbit(8, [0, 0, 300, -30, 45], [0, 0, 260, 60, 38]);
    // A chase: a car that is out, tapped again.
    await page.evaluate(() => {
      const g = window.__game;
      const car = g?.agents().find((a) => a.kind === "car" && a.mode === "out");
      if (car) g?.tap(car.build);
    });
    await orbit(10, [0, 0, 260, 60, 38], [-20, 10, 170, 10, 30]);
    // The crowd at the grand opening, once it has gathered (the wait is cut).
    const house = await page.evaluate(() => {
      const g = window.__game;
      const p = Object.values(g?.state().placements ?? {}).find((x) => x.build.endsWith("-b3m1"));
      return p === undefined ? undefined : g?.centreOf(p.id);
    });
    let from: [number, number, number, number, number] = [-20, 10, 170, 10, 30];
    if (house) {
      recording = false;
      await page.waitForTimeout(55_000);
      await orbit(0.2, from, [house.x, house.z + 10, 110, -60, 30]);
      recording = true;
      from = [house.x, house.z + 10, 95, 0, 28];
      await orbit(8, [house.x, house.z + 10, 110, -60, 30], from);
    }
    await page.evaluate(() => window.__game?.setEvening(true));
    await orbit(10, from, [0, 0, 280, -40, 42]);
    await cdp.send("Page.stopScreencast");
    writeVideo(clip, join(outDir, "showcase.mp4"));
  } finally {
    await browser.close();
    await server.close();
  }
}

function writeVideo(clip: readonly { data: string; at: number }[], file: string): void {
  const dir = join(outDir, "showcase-frames");
  rmSync(dir, { recursive: true, force: true });
  mkdirSync(dir, { recursive: true });
  const lines: string[] = [];
  clip.forEach((f, i) => {
    const name = `f${String(i).padStart(5, "0")}.jpg`;
    writeFileSync(join(dir, name), Buffer.from(f.data, "base64"));
    const next = clip[i + 1];
    // A frame held longer than a tenth of a second is a cut (a pause in recording).
    const held = Math.min(0.1, (next?.at ?? f.at + 0.033) - f.at);
    lines.push(`file '${name}'`, `duration ${Math.max(0.005, held).toFixed(3)}`);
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
  rmSync(dir, { recursive: true, force: true });
  if (run.error !== undefined) console.log("no ffmpeg: video skipped");
  else if (run.status !== 0) console.log(`ffmpeg failed: ${run.stderr}`);
  else console.log(`video: ${file} (${clip.length} frames)`);
}

await main();
