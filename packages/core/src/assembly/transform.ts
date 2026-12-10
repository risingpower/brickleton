import type { Transform } from "./types.ts";

// LDraw transforms map a point p to M p + t, with M = [[a b c] [d e f] [g h i]] and t = (x y z).

export const IDENTITY: Transform = [0, 0, 0, 1, 0, 0, 0, 1, 0, 0, 0, 1];

/** The transform that applies `inner` first, then `outer`. */
export function compose(outer: Transform, inner: Transform): Transform {
  const [ox, oy, oz, oa, ob, oc, od, oe, of, og, oh, oi] = outer;
  const [ix, iy, iz, ia, ib, ic, id, ie, iF, ig, ih, ii] = inner;
  return [
    oa * ix + ob * iy + oc * iz + ox,
    od * ix + oe * iy + of * iz + oy,
    og * ix + oh * iy + oi * iz + oz,
    oa * ia + ob * id + oc * ig,
    oa * ib + ob * ie + oc * ih,
    oa * ic + ob * iF + oc * ii,
    od * ia + oe * id + of * ig,
    od * ib + oe * ie + of * ih,
    od * ic + oe * iF + of * ii,
    og * ia + oh * id + oi * ig,
    og * ib + oh * ie + oi * ih,
    og * ic + oh * iF + oi * ii,
  ];
}

export function determinant(t: Transform): number {
  const [, , , a, b, c, d, e, f, g, h, i] = t;
  return a * (e * i - f * h) - b * (d * i - f * g) + c * (d * h - e * g);
}

/** The inverse transform. Throws on a singular matrix (LDraw allows them, e.g. flattened stickers). */
export function invert(t: Transform): Transform {
  const [x, y, z, a, b, c, d, e, f, g, h, i] = t;
  const det = determinant(t);
  if (det === 0) throw new RangeError("Cannot invert a singular LDraw transform");
  const ra = (e * i - f * h) / det;
  const rb = (c * h - b * i) / det;
  const rc = (b * f - c * e) / det;
  const rd = (f * g - d * i) / det;
  const re = (a * i - c * g) / det;
  const rf = (c * d - a * f) / det;
  const rg = (d * h - e * g) / det;
  const rh = (b * g - a * h) / det;
  const ri = (a * e - b * d) / det;
  return [
    -(ra * x + rb * y + rc * z),
    -(rd * x + re * y + rf * z),
    -(rg * x + rh * y + ri * z),
    ra,
    rb,
    rc,
    rd,
    re,
    rf,
    rg,
    rh,
    ri,
  ];
}

/** Exact equality, element by element (distinguishes 0 and -0, so a round trip is bit-exact). */
export function sameTransform(p: Transform, q: Transform): boolean {
  return p.every((value, index) => Object.is(value, q[index]));
}

/**
 * LDraw transform from a 4x4 row-major matrix whose last column is the translation
 * ([m00 m01 m02 tx  m10 m11 m12 ty  m20 m21 m22 tz  0 0 0 1]).
 */
export function fromRowMajor4x4(m: readonly number[]): Transform {
  if (m.length !== 16) throw new RangeError(`Expected 16 numbers, got ${m.length}`);
  const at = (index: number): number => {
    const value = m[index];
    if (value === undefined || !Number.isFinite(value)) throw new RangeError(`Matrix entry ${index} is not finite`);
    return value;
  };
  if (at(12) !== 0 || at(13) !== 0 || at(14) !== 0 || at(15) !== 1) {
    throw new RangeError("Matrix bottom row must be 0 0 0 1");
  }
  return [at(3), at(7), at(11), at(0), at(1), at(2), at(4), at(5), at(6), at(8), at(9), at(10)];
}

/** `local` placed inside `parent`; the main model (no parent) keeps `local` exactly, including -0. */
export function place(parent: Transform | undefined, local: Transform): Transform {
  return parent ? compose(parent, local) : local;
}

/** The local transform that places `world` inside `parent`. */
export function localIn(parent: Transform | undefined, world: Transform): Transform {
  return parent ? compose(invert(parent), world) : world;
}
