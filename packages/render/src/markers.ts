import {
  BoxGeometry,
  CanvasTexture,
  Color,
  CylinderGeometry,
  DoubleSide,
  Group,
  InstancedMesh,
  Matrix4,
  MeshPhysicalMaterial,
  type Object3D,
  PlaneGeometry,
  Quaternion,
  RepeatWrapping,
  SRGBColorSpace,
  Vector3,
} from "three";

// What a lot shows besides (or instead of) its build, in the stage language: construction
// tape round the lot and a "build in progress" sign while a set is not checked yet (its build shown
// see-through), a sealed crate for a set with no build to show, a sign while it is for sale or sold.

export type LotMarkerKind = "crate" | "in-progress" | "for-sale" | "sold" | "missing";

export interface LotMarker {
  readonly kind: LotMarkerKind;
  /** The lot's footprint in world studs: corner (x, z), width along x, depth along z. */
  readonly x: number;
  readonly z: number;
  readonly width: number;
  readonly depth: number;
  /** For "missing": how many pieces are still to find. */
  readonly count?: number;
  /** For "crate": what is inside, printed on its sides: the set's picture (a URL), number and name. */
  readonly label?: CrateLabel;
}

export interface CrateLabel {
  readonly title: string;
  readonly caption: string;
  readonly image?: string;
}

export interface LotMarkers {
  readonly root: Object3D;
  set(markers: readonly LotMarker[]): void;
}

function signTexture(text: string, background: string, ink: string): CanvasTexture {
  const canvas = document.createElement("canvas");
  canvas.width = 256;
  canvas.height = 128;
  const c = canvas.getContext("2d");
  if (c) {
    c.fillStyle = background;
    c.fillRect(0, 0, 256, 128);
    c.strokeStyle = ink;
    c.lineWidth = 8;
    c.strokeRect(10, 10, 236, 108);
    c.fillStyle = ink;
    c.textAlign = "center";
    c.textBaseline = "middle";
    // One or two lines ("\n"), as large as fits inside the border.
    const lines = text.split("\n");
    let size = lines.length > 1 ? 44 : 54;
    const font = () => `700 ${size}px 'Barlow Condensed', 'Arial Narrow', sans-serif`;
    c.font = font();
    while (size > 20 && Math.max(...lines.map((l) => c.measureText(l).width)) > 216) {
      size -= 2;
      c.font = font();
    }
    lines.forEach((line, i) => {
      c.fillText(line, 128, 68 + (i - (lines.length - 1) / 2) * size * 0.95);
    });
  }
  const texture = new CanvasTexture(canvas);
  texture.colorSpace = SRGBColorSpace;
  texture.anisotropy = 8;
  return texture;
}

/**
 * A crate's printed side: the set's picture above its number and name, on white card. Text is drawn
 * at once; the picture is drawn in when it arrives (or never, if there is none).
 */
function labelTexture(label: CrateLabel): CanvasTexture {
  const canvas = document.createElement("canvas");
  canvas.width = 512;
  canvas.height = 384;
  const texture = new CanvasTexture(canvas);
  texture.colorSpace = SRGBColorSpace;
  texture.anisotropy = 8;
  const c = canvas.getContext("2d");
  if (c === null) return texture;
  const draw = (picture?: HTMLImageElement) => {
    c.fillStyle = "#fbfaf6";
    c.fillRect(0, 0, 512, 384);
    c.strokeStyle = "#1e2329";
    c.lineWidth = 6;
    c.strokeRect(8, 8, 496, 368);
    const box = { x: 24, y: 24, w: 464, h: 264 };
    if (picture !== undefined && picture.naturalWidth > 0) {
      const scale = Math.min(box.w / picture.naturalWidth, box.h / picture.naturalHeight);
      const w = picture.naturalWidth * scale;
      const h = picture.naturalHeight * scale;
      c.drawImage(picture, box.x + (box.w - w) / 2, box.y + (box.h - h) / 2, w, h);
    } else {
      c.fillStyle = "#e9e4d8";
      c.fillRect(box.x, box.y, box.w, box.h);
      c.fillStyle = "#8a8172";
      c.textAlign = "center";
      c.textBaseline = "middle";
      c.font = "700 120px 'Barlow Condensed', 'Arial Narrow', sans-serif";
      c.fillText("?", 256, box.y + box.h / 2);
    }
    c.fillStyle = "#1e2329";
    c.textAlign = "left";
    c.textBaseline = "alphabetic";
    let size = 44;
    const fit = (text: string, weight: number, max: number) => {
      size = max;
      c.font = `${weight} ${size}px 'Barlow Condensed', 'Arial Narrow', sans-serif`;
      while (size > 16 && c.measureText(text).width > 464) {
        size -= 2;
        c.font = `${weight} ${size}px 'Barlow Condensed', 'Arial Narrow', sans-serif`;
      }
    };
    fit(label.title, 700, 44);
    c.fillText(label.title, 24, 334);
    fit(label.caption, 500, 30);
    c.fillText(label.caption, 24, 366);
    texture.needsUpdate = true;
  };
  draw();
  if (label.image !== undefined) {
    const picture = new Image();
    picture.onload = () => draw(picture);
    picture.src = label.image;
  }
  return texture;
}

/** Yellow and black construction tape, diagonal stripes, repeating along its length. */
function tapeTexture(): CanvasTexture {
  const canvas = document.createElement("canvas");
  canvas.width = 64;
  canvas.height = 16;
  const c = canvas.getContext("2d");
  if (c) {
    c.fillStyle = "#f2c82f";
    c.fillRect(0, 0, 64, 16);
    c.fillStyle = "#1e2329";
    for (let x = -16; x < 64; x += 16) {
      c.beginPath();
      c.moveTo(x, 16);
      c.lineTo(x + 8, 16);
      c.lineTo(x + 16, 0);
      c.lineTo(x + 8, 0);
      c.fill();
    }
  }
  const texture = new CanvasTexture(canvas);
  texture.colorSpace = SRGBColorSpace;
  texture.wrapS = RepeatWrapping;
  texture.anisotropy = 8;
  return texture;
}

export interface Box {
  readonly x0: number;
  readonly z0: number;
  readonly x1: number;
  readonly z1: number;
}
const box = (x0: number, z0: number, x1: number, z1: number): Box => ({ x0, z0, x1, z1 });
const hits = (a: Box, b: Box) => a.x0 < b.x1 && b.x0 < a.x1 && a.z0 < b.z1 && b.z0 < a.z1;

/** Where a lot's sign may stand, best first: its centre, which way it faces (turn about y) and the ground it takes. */
function signSpots(lot: LotMarker): SignSpot[] {
  const along = (from: number, length: number) => [
    from + Math.min(4, length / 2),
    from + length / 2,
    from + Math.max(length / 2, length - 4),
  ];
  const front = lot.z + lot.depth + 1.2;
  const back = lot.z - 1.2;
  const left = lot.x - 1.2;
  const right = lot.x + lot.width + 1.2;
  return [
    ...along(lot.x, lot.width).map((x) => ({
      x,
      z: front,
      turn: 0,
      area: box(x - 3.2, front - 0.8, x + 3.2, front + 0.8),
    })),
    ...along(lot.z, lot.depth).map((z) => ({
      x: left,
      z,
      turn: -Math.PI / 2,
      area: box(left - 0.8, z - 3.2, left + 0.8, z + 3.2),
    })),
    ...along(lot.z, lot.depth).map((z) => ({
      x: right,
      z,
      turn: Math.PI / 2,
      area: box(right - 0.8, z - 3.2, right + 0.8, z + 3.2),
    })),
    ...along(lot.x, lot.width).map((x) => ({
      x,
      z: back,
      turn: Math.PI,
      area: box(x - 3.2, back - 0.8, x + 3.2, back + 0.8),
    })),
  ];
}

export interface SignSpot {
  /** Centre of the sign on the ground, world studs. */
  readonly x: number;
  readonly z: number;
  /** Which way its face points: turns about y, 0 facing +z. */
  readonly turn: number;
  readonly area: Box;
}

/**
 * Where each lot's sign stands (by index; crates have none). Each goes just outside its lot where it
 * clears every other lot's tape and every sign already up: in front (past the largest z) first, then
 * the sides, then behind. Lots side by side would otherwise stack their signs in one spot; a lot with
 * no clear spot shows no sign.
 */
export function placeSigns(markers: readonly LotMarker[]): (SignSpot | undefined)[] {
  const keepOut = markers.map((k) => box(k.x - 0.8, k.z - 0.8, k.x + k.width + 0.8, k.z + k.depth + 0.8));
  const up: Box[] = [];
  return markers.map((lot, own) => {
    if (lot.kind === "crate") return undefined;
    const spot = signSpots(lot).find(
      (p) => ![...keepOut.filter((_, k) => k !== own), ...up].some((b) => hits(b, p.area)),
    );
    if (spot !== undefined) up.push(spot.area);
    return spot;
  });
}

/** How tall a crate this wide and deep stands, studs: tall enough for its printed sides to read. */
const crateHeight = (w: number, d: number) => Math.min(12, Math.max(4, Math.min(w, d) * 0.6));

const plastic = (colour: string, roughness = 0.35) =>
  new MeshPhysicalMaterial({ color: new Color(colour), roughness, metalness: 0, clearcoat: 0.2 });

export function createLotMarkers(): LotMarkers {
  const root = new Group();
  root.name = "lot-markers";
  const unit = new BoxGeometry(1, 1, 1).translate(0, 0.5, 0);
  const cardboard = new MeshPhysicalMaterial({ color: new Color("#c49a6c"), roughness: 0.85, metalness: 0 });
  const tape = new MeshPhysicalMaterial({ color: new Color("#a87b4c"), roughness: 0.4, metalness: 0 });
  const post = plastic("#f2f3f2");
  const post3 = new CylinderGeometry(0.3, 0.3, 1, 12).translate(0, 0.5, 0);
  const board = new BoxGeometry(6, 3, 0.3);
  // The board's front face (+z) carries the words; its other faces are plain.
  const faces = (text: string, background: string, ink: string) => {
    const side = plastic(background);
    const front = new MeshPhysicalMaterial({ map: signTexture(text, background, ink), roughness: 0.4, metalness: 0 });
    return [side, side, side, side, front, front];
  };
  const forSale = faces("FOR SALE", "#f7f7f4", "#0f7b6c");
  const inProgress = faces("BUILD IN\nPROGRESS", "#f2c82f", "#1e2329");
  // Tape: one stripe texture per run length would be wasteful, so each run is a unit box whose
  // texture repeats once per 4 studs, set from the run's length on its own material (kept by length).
  const tapeBase = tapeTexture();
  const tapeMaterials = new Map<number, MeshPhysicalMaterial>();
  const tapeFor = (length: number) => {
    const repeats = Math.max(1, Math.round(length / 4));
    let m = tapeMaterials.get(repeats);
    if (m === undefined) {
      const map = tapeBase.clone();
      map.repeat.set(repeats, 1);
      map.needsUpdate = true;
      m = new MeshPhysicalMaterial({ map, roughness: 0.5, metalness: 0, side: DoubleSide });
      tapeMaterials.set(repeats, m);
    }
    return m;
  };
  const cone = plastic("#e07a1f");
  const coneGeometry = new CylinderGeometry(0.15, 0.7, 2.6, 16).translate(0, 1.3, 0);
  const sold = faces("SOLD", "#e07a1f", "#ffffff");
  // Construction orange, with the count of pieces to find; one material per count, kept.
  const missingFaces = new Map<number, MeshPhysicalMaterial[]>();
  const missingFor = (count: number) => {
    let m = missingFaces.get(count);
    if (m === undefined) {
      m = faces(`${count} TO FIND`, "#e07a1f", "#ffffff");
      missingFaces.set(count, m);
    }
    return m;
  };
  // Printed sides, one material per label, kept so a set's picture loads once.
  const sideGeometry = new PlaneGeometry(1, 1);
  const labels = new Map<string, MeshPhysicalMaterial>();
  const labelFor = (label: CrateLabel) => {
    const key = JSON.stringify(label);
    let material = labels.get(key);
    if (material === undefined) {
      material = new MeshPhysicalMaterial({ map: labelTexture(label), roughness: 0.6, metalness: 0 });
      labels.set(key, material);
    }
    return material;
  };
  let meshes: InstancedMesh[] = [];

  return {
    root,
    set(markers) {
      for (const mesh of meshes) {
        root.remove(mesh);
        mesh.dispose();
      }
      meshes = [];
      const m = new Matrix4();
      const add = (mesh: InstancedMesh) => {
        mesh.castShadow = true;
        mesh.receiveShadow = true;
        root.add(mesh);
        meshes.push(mesh);
      };

      const crates = markers.filter((k) => k.kind === "crate");
      if (crates.length > 0) {
        const boxes = new InstancedMesh(unit, cardboard, crates.length);
        const strips = new InstancedMesh(unit, tape, crates.length);
        crates.forEach((c, i) => {
          // A crate a little inside its lot, as tall as 0.6 of its shorter side (4 to 12 studs).
          const w = Math.max(2, c.width - 1);
          const d = Math.max(2, c.depth - 1);
          const h = crateHeight(w, d);
          const centre = new Vector3(c.x + c.width / 2, 0, c.z + c.depth / 2);
          boxes.setMatrixAt(i, m.compose(centre, new Quaternion(), new Vector3(w, h, d)));
          const along = w >= d;
          strips.setMatrixAt(
            i,
            m.compose(
              centre.clone().setY(h - 0.02),
              new Quaternion(),
              new Vector3(along ? w + 0.04 : Math.min(2, w / 4), 0.06, along ? Math.min(2, d / 4) : d + 0.04),
            ),
          );
        });
        add(boxes);
        add(strips);
        // Each labelled crate shows what is inside on all four sides, so one always faces the camera.
        for (const c of crates) {
          if (c.label === undefined) continue;
          const w = Math.max(2, c.width - 1);
          const d = Math.max(2, c.depth - 1);
          const h = crateHeight(w, d);
          const sides = new InstancedMesh(sideGeometry, labelFor(c.label), 4);
          const cx = c.x + c.width / 2;
          const cz = c.z + c.depth / 2;
          const faces = [
            [0, 0, d / 2, w],
            [Math.PI / 2, w / 2, 0, d],
            [Math.PI, 0, -d / 2, w],
            [-Math.PI / 2, -w / 2, 0, d],
          ] as const;
          faces.forEach(([turn, dx, dz, across], k) => {
            const pw = Math.min(across * 0.9, ((h * 0.88) / 3) * 4);
            const out = 0.03;
            sides.setMatrixAt(
              k,
              m.compose(
                new Vector3(cx + dx + Math.sin(turn) * out, h / 2, cz + dz + Math.cos(turn) * out),
                new Quaternion().setFromAxisAngle(new Vector3(0, 1, 0), turn),
                new Vector3(pw, (pw * 3) / 4, 1),
              ),
            );
          });
          add(sides);
          sides.castShadow = false;
        }
      }

      // Construction tape round each lot not checked yet, on posts at its corners, a little outside it.
      const taped = markers.filter((k) => k.kind === "in-progress");
      if (taped.length > 0) {
        const posts = new InstancedMesh(coneGeometry, cone, taped.length * 4);
        taped.forEach((t, i) => {
          const corners = [
            [t.x - 0.8, t.z - 0.8],
            [t.x + t.width + 0.8, t.z - 0.8],
            [t.x + t.width + 0.8, t.z + t.depth + 0.8],
            [t.x - 0.8, t.z + t.depth + 0.8],
          ] as const;
          corners.forEach(([x, z], k) => {
            posts.setMatrixAt(i * 4 + k, m.makeTranslation(x, 0, z));
          });
          // A run of tape between each pair of corners, 2.2 studs up, 0.7 tall.
          corners.forEach(([x0, z0], k) => {
            const [x1, z1] = corners[(k + 1) % 4] ?? corners[0];
            const length = Math.hypot(x1 - x0, z1 - z0);
            const run = new InstancedMesh(unit, tapeFor(length), 1);
            const angle = Math.atan2(-(z1 - z0), x1 - x0);
            run.setMatrixAt(
              0,
              m.compose(
                new Vector3((x0 + x1) / 2, 1.9, (z0 + z1) / 2),
                new Quaternion().setFromAxisAngle(new Vector3(0, 1, 0), angle),
                new Vector3(length, 0.7, 0.04),
              ),
            );
            add(run);
          });
        });
        add(posts);
      }

      const groups: [readonly LotMarker[], MeshPhysicalMaterial[]][] = [
        [taped, inProgress],
        [markers.filter((k) => k.kind === "for-sale"), forSale],
        [markers.filter((k) => k.kind === "sold"), sold],
      ];
      const counts = [...new Set(markers.filter((k) => k.kind === "missing").map((k) => k.count ?? 0))];
      for (const count of counts) {
        groups.push([markers.filter((k) => k.kind === "missing" && (k.count ?? 0) === count), missingFor(count)]);
      }
      const placedSigns = placeSigns(markers);
      const yAxis = new Vector3(0, 1, 0);
      for (const [signs, materials] of groups) {
        const spots = signs.flatMap((s) => placedSigns[markers.indexOf(s)] ?? []);
        if (spots.length === 0) continue;
        const posts = new InstancedMesh(post3, post, spots.length * 2);
        const boards = new InstancedMesh(board, materials, spots.length);
        spots.forEach(({ x, z, turn }, i) => {
          const facing = new Quaternion().setFromAxisAngle(yAxis, turn);
          const at = (sideways: number, out: number, y: number) =>
            new Vector3(sideways, y, out).applyQuaternion(facing).add(new Vector3(x, 0, z));
          posts.setMatrixAt(i * 2, m.compose(at(-2.4, 0, 0), facing, new Vector3(1, 6, 1)));
          posts.setMatrixAt(i * 2 + 1, m.compose(at(2.4, 0, 0), facing, new Vector3(1, 6, 1)));
          boards.setMatrixAt(i, m.compose(at(0, 0.35, 4.8), facing, new Vector3(1, 1, 1)));
        });
        add(posts);
        add(boards);
      }
    },
  };
}
