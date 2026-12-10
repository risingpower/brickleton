import { MOUSE, Plane, Raycaster, Vector2, Vector3 } from "three";
import { OrbitControls } from "three/addons/controls/OrbitControls.js";
import type { Viewport } from "./viewport.ts";

export interface CityControls {
  /** The point the camera looks at, on the ground. */
  target(): { x: number; y: number; z: number };
  /** Look at a point from the current direction and distance. */
  lookAt(x: number, z: number): void;
  /** Look at a point from the current direction, from `distance` studs (clamped to the zoom limits). */
  frame(x: number, z: number, distance: number): void;
  /** Slide the view along the ground: `right` and `forward` studs as the camera faces. */
  pan(right: number, forward: number): void;
  /** Camera distance from the point it looks at, studs. */
  distance(): number;
  /** Keep the target within this half-extent of the origin (studs). */
  setBounds(halfX: number, halfZ: number): void;
  /** Turn mouse panning and turning off (while a build is being dragged) or back on. */
  setEnabled(enabled: boolean): void;
  /**
   * A chase view: the camera eases towards a spot `distance` behind (x, y, z) along `heading`
   * (direction of travel, from +z towards +x) and `height` above it, looking at it.
   */
  follow(x: number, y: number, z: number, heading: number, distance: number, height: number, dt: number): void;
  /**
   * A view from the seat: the eye at (x, y, z) moved `back` studs against `heading`, looking ahead
   * along it. Called every frame while it lasts; the town view's tilt limit comes back after.
   */
  ride(x: number, y: number, z: number, heading: number, back: number, dt: number): void;
  dispose(): void;
}

/**
 * City-builder camera: left drag pans along the ground, right drag turns and tilts, the wheel
 * zooms. Damped, never under the ground, never so far the town is a speck.
 */
export function createCityControls(viewport: Viewport, element: HTMLElement): CityControls {
  const controls = new OrbitControls(viewport.camera, element);
  controls.mouseButtons = { LEFT: MOUSE.PAN, MIDDLE: MOUSE.DOLLY, RIGHT: MOUSE.ROTATE };
  controls.screenSpacePanning = false;
  controls.enableDamping = true;
  controls.dampingFactor = 0.1;
  controls.minDistance = 12;
  controls.maxDistance = 900;
  controls.minPolarAngle = 0.15;
  controls.maxPolarAngle = 1.35;
  controls.zoomToCursor = true;
  const bounds = { x: 200, z: 200 };
  const direction = new Vector3();
  const clamped = new Vector3();
  const TILT = controls.maxPolarAngle;
  const FOV = viewport.camera.fov;
  let riding = false;
  viewport.onBeforeFrame(() => {
    // Looking down the road needs a level view (the town's never quite gets there), and a wide
    // one, as from a seat; the town's narrow lens comes back after.
    controls.maxPolarAngle = riding ? Math.PI / 2 : TILT;
    const fov = riding ? 62 : FOV;
    if (viewport.camera.fov !== fov) {
      viewport.camera.fov = fov;
      viewport.camera.updateProjectionMatrix();
    }
    riding = false;
    // Keep the target over the town, moving the camera with it so the view angle stays the same.
    clamped.set(
      Math.min(bounds.x, Math.max(-bounds.x, controls.target.x)),
      // Height is kept: a chase view looks at a helicopter in the air.
      controls.target.y,
      Math.min(bounds.z, Math.max(-bounds.z, controls.target.z)),
    );
    viewport.camera.position.add(clamped).sub(controls.target);
    controls.target.copy(clamped);
    controls.update();
  });
  return {
    target: () => ({ x: controls.target.x, y: controls.target.y, z: controls.target.z }),
    lookAt(x, z) {
      direction.copy(viewport.camera.position).sub(controls.target);
      controls.target.set(x, 0, z);
      viewport.camera.position.copy(controls.target).add(direction);
    },
    frame(x, z, distance) {
      const d = Math.min(controls.maxDistance, Math.max(controls.minDistance, distance));
      direction.copy(viewport.camera.position).sub(controls.target).setLength(d);
      controls.target.set(x, 0, z);
      viewport.camera.position.copy(controls.target).add(direction);
    },
    pan(right, forward) {
      // The camera's facing, flattened onto the ground.
      direction.copy(controls.target).sub(viewport.camera.position).setY(0);
      if (direction.lengthSq() < 1e-9) return;
      direction.normalize();
      const side = new Vector3(-direction.z, 0, direction.x);
      const move = side.multiplyScalar(right).addScaledVector(direction, forward);
      controls.target.add(move);
      viewport.camera.position.add(move);
    },
    distance: () => viewport.camera.position.distanceTo(controls.target),
    setBounds(halfX, halfZ) {
      bounds.x = halfX;
      bounds.z = halfZ;
    },
    setEnabled(enabled) {
      controls.enabled = enabled;
    },
    follow(x, y, z, heading, distance, height, dt) {
      const ease = Math.min(1, dt * 4);
      const want = new Vector3(x - Math.sin(heading) * distance, y + height, z - Math.cos(heading) * distance);
      viewport.camera.position.lerp(want, ease);
      controls.target.lerp(new Vector3(x, y, z), Math.min(1, dt * 10));
    },
    ride(x, y, z, heading, back, dt) {
      riding = true;
      const ease = Math.min(1, dt * 12);
      const ahead = 40;
      const sx = Math.sin(heading);
      const sz = Math.cos(heading);
      viewport.camera.position.lerp(new Vector3(x - sx * back, y, z - sz * back), ease);
      controls.target.lerp(new Vector3(x + sx * ahead, y - 6, z + sz * ahead), ease);
    },
    dispose: () => controls.dispose(),
  };
}

const ground = new Plane(new Vector3(0, 1, 0), 0);
const groundRay = new Raycaster();

/** Where the ray under a screen point (normalised device coordinates) meets the ground, if it does. */
export function groundAt(viewport: Viewport, ndcX: number, ndcY: number): { x: number; z: number } | undefined {
  groundRay.setFromCamera(new Vector2(ndcX, ndcY), viewport.camera);
  const hit = groundRay.ray.intersectPlane(ground, new Vector3());
  return hit === null ? undefined : { x: hit.x, z: hit.z };
}
