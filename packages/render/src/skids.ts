import { BufferAttribute, BufferGeometry, Color, Mesh, MeshBasicMaterial } from "three";
import type { Viewport } from "./viewport.ts";

/** What a tyre slides on: rubber on the road, churned earth on grass, a furrow in sand; water takes none. */
export type SkidGround = "road" | "grass" | "sand" | "water";

export interface Skids {
  /**
   * Where a vehicle's tyres are this frame (world studs, and what they are on) and whether they
   * slide: a sliding tyre draws a streak from where it was, which fades after a few seconds.
   */
  mark(
    id: string,
    tyres: readonly { readonly x: number; readonly z: number; readonly on: SkidGround }[],
    sliding: boolean,
  ): void;
  /** Forgets a vehicle's tyres (it stopped being driven), so its next streak doesn't join on. */
  forget(id: string): void;
}

/** Streaks kept at once (the oldest go first); a streak holds a while, then fades out, seconds. */
const MAX = 1500;
const HOLD = 2;
const FADE = 2.5;
/** Each ground's mark: colour, how strong, and how wide (studs). */
const LOOK: Readonly<Record<Exclude<SkidGround, "water">, { linear: Color; alpha: number; width: number }>> = {
  // Colours as seen (sRGB); Color keeps them linear, as vertex colours are.
  road: { linear: new Color(0x222326), alpha: 0.6, width: 0.7 },
  grass: { linear: new Color(0x4a3a26), alpha: 0.75, width: 0.9 },
  sand: { linear: new Color(0x9c7d4a), alpha: 0.7, width: 1 },
};
/** Just over the road markings. */
const LIFT = 0.12;

/** Tyre marks on the ground: one mesh, a ring of quads, each fading out with its age. */
export function createSkids(viewport: Viewport): Skids {
  const positions = new Float32Array(MAX * 4 * 3);
  /** When each quad was laid (seconds), and its full strength (0 to 255). */
  const born = new Float64Array(MAX);
  const strength = new Float32Array(MAX);
  const colours = new Float32Array(MAX * 4 * 4);
  const indices = new Uint32Array(MAX * 6);
  for (let q = 0; q < MAX; q++) indices.set([q * 4, q * 4 + 2, q * 4 + 1, q * 4 + 1, q * 4 + 2, q * 4 + 3], q * 6);
  const geometry = new BufferGeometry();
  const position = new BufferAttribute(positions, 3);
  geometry.setAttribute("position", position);
  const colour = new BufferAttribute(colours, 4);
  geometry.setAttribute("color", colour);
  geometry.setIndex(new BufferAttribute(indices, 1));
  const material = new MeshBasicMaterial({ vertexColors: true, transparent: true, depthWrite: false });
  material.polygonOffset = true;
  material.polygonOffsetFactor = -6;
  material.polygonOffsetUnits = -24;
  const mesh = new Mesh(geometry, material);
  mesh.frustumCulled = false;
  mesh.renderOrder = 1;
  viewport.add(mesh);
  viewport.withoutShading(mesh);
  const start = performance.now();
  const now = { value: 0 };
  /** Quads still showing: faded each frame, dropped once gone. */
  const live = new Set<number>();
  viewport.onBeforeFrame(() => {
    now.value = (performance.now() - start) / 1000;
    if (live.size === 0) return;
    for (const q of live) {
      const fade = Math.max(0, Math.min(1, 1 - (now.value - (born[q] ?? 0) - HOLD) / FADE));
      const alpha = (strength[q] ?? 0) * fade;
      for (let v = 0; v < 4; v++) colours[(q * 4 + v) * 4 + 3] = alpha;
      if (alpha === 0) live.delete(q);
    }
    colour.needsUpdate = true;
  });

  let next = 0;
  const last = new Map<string, { x: number; z: number }[]>();
  const streak = (a: { x: number; z: number }, b: { x: number; z: number }, on: SkidGround) => {
    if (on === "water") return;
    const look = LOOK[on];
    const dx = b.x - a.x;
    const dz = b.z - a.z;
    const len = Math.hypot(dx, dz);
    if (len < 1e-3) return;
    const sx = (-dz / len) * (look.width / 2);
    const sz = (dx / len) * (look.width / 2);
    const q = next;
    next = (next + 1) % MAX;
    positions.set(
      [a.x + sx, LIFT, a.z + sz, a.x - sx, LIFT, a.z - sz, b.x + sx, LIFT, b.z + sz, b.x - sx, LIFT, b.z - sz],
      q * 12,
    );
    born[q] = now.value;
    strength[q] = look.alpha;
    for (let v = 0; v < 4; v++) colours.set([look.linear.r, look.linear.g, look.linear.b, look.alpha], (q * 4 + v) * 4);
    live.add(q);
    position.needsUpdate = true;
    colour.needsUpdate = true;
  };

  return {
    mark(id, tyres, sliding) {
      const was = last.get(id);
      if (sliding && was !== undefined && was.length === tyres.length) {
        tyres.forEach((t, i) => {
          const w = was[i];
          if (w !== undefined && Math.hypot(t.x - w.x, t.z - w.z) < 10) streak(w, t, t.on);
        });
      }
      if (sliding)
        last.set(
          id,
          tyres.map((t) => ({ x: t.x, z: t.z })),
        );
      else last.delete(id);
    },
    forget(id) {
      last.delete(id);
    },
  };
}
