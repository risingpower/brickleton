// numpy's default random generator, bit for bit: `np.random.default_rng(seed).random(n)` (SeedSequence, then PCG64
// with the XSL-RR output, then 53-bit doubles). The booklet reader samples part surfaces with it, so placement here
// builds the very same voxels as the reader (fit.ts).
//
// 128-bit numbers are 8 limbs of 16 bits, least significant first, so every product fits in a double exactly.

type U128 = number[];

const INIT_A = 0x43b0d7e5;
const MULT_A = 0x931e8875;
const INIT_B = 0x8b51f9dd;
const MULT_B = 0x58f38ded;
const MIX_MULT_L = 0xca01f9dd;
const MIX_MULT_R = 0x4973f715;
const POOL_SIZE = 4;

const mul32 = (a: number, b: number): number => Math.imul(a, b) >>> 0;

/** numpy's SeedSequence(seed).generate_state(n32) for a seed below 2^32. */
function seedState(seed: number, n32: number): number[] {
  let hashConst = INIT_A;
  const hashmix = (value: number): number => {
    let v = (value ^ hashConst) >>> 0;
    hashConst = mul32(hashConst, MULT_A);
    v = mul32(v, hashConst);
    return (v ^ (v >>> 16)) >>> 0;
  };
  const mix = (x: number, y: number): number => {
    const r = (mul32(MIX_MULT_L, x) - mul32(MIX_MULT_R, y)) >>> 0;
    return (r ^ (r >>> 16)) >>> 0;
  };
  const entropy = [seed >>> 0];
  const pool: number[] = [];
  for (let i = 0; i < POOL_SIZE; i++) pool.push(hashmix(entropy[i] ?? 0));
  for (let src = 0; src < POOL_SIZE; src++)
    for (let dst = 0; dst < POOL_SIZE; dst++) if (src !== dst) pool[dst] = mix(pool[dst] ?? 0, hashmix(pool[src] ?? 0));
  let h = INIT_B;
  const out: number[] = [];
  for (let i = 0; i < n32; i++) {
    let v = ((pool[i % POOL_SIZE] ?? 0) ^ h) >>> 0;
    h = mul32(h, MULT_B);
    v = mul32(v, h);
    out.push((v ^ (v >>> 16)) >>> 0);
  }
  return out;
}

/** Two 32-bit words (low first) as 16-bit limbs. */
const limbs = (words: readonly number[]): U128 => words.flatMap((w) => [w & 0xffff, (w >>> 16) & 0xffff]);

/** a * b mod 2^128 into `out` (which may not be a or b). */
function mulModInto(a: ArrayLike<number>, b: ArrayLike<number>, out: Float64Array): void {
  out.fill(0);
  for (let i = 0; i < 8; i++) {
    const ai = a[i] ?? 0;
    if (ai === 0) continue;
    let carry = 0;
    for (let j = 0; i + j < 8; j++) {
      const v = (out[i + j] ?? 0) + ai * (b[j] ?? 0) + carry;
      carry = Math.floor(v / 65536);
      out[i + j] = v - carry * 65536;
    }
  }
}

/** a + b mod 2^128 into `out` (which may be a). */
function addModInto(a: ArrayLike<number>, b: ArrayLike<number>, out: Float64Array): void {
  let carry = 0;
  for (let i = 0; i < 8; i++) {
    const v = (a[i] ?? 0) + (b[i] ?? 0) + carry;
    out[i] = v & 0xffff;
    carry = v >>> 16;
  }
}

// PCG_DEFAULT_MULTIPLIER_128 = 0x2360ED051FC65DA44385DF649FCCF645
const MULTIPLIER = limbs([0x9fccf645, 0x4385df64, 0x1fc65da4, 0x2360ed05]);

/** numpy's Generator(PCG64(SeedSequence(seed))). */
export class NumpyRandom {
  private readonly state = new Float64Array(8);
  private readonly product = new Float64Array(8);
  private readonly inc: U128;

  constructor(seed: number) {
    // generate_state(4, uint64): 8 words, read as little-endian uint64 pairs; initstate = v0 << 64 | v1.
    const w = seedState(seed, 8);
    const initstate = limbs([w[2] ?? 0, w[3] ?? 0, w[0] ?? 0, w[1] ?? 0]);
    const initseq = limbs([w[6] ?? 0, w[7] ?? 0, w[4] ?? 0, w[5] ?? 0]);
    // inc = initseq << 1 | 1
    const inc: number[] = [];
    let carry = 1;
    for (const l of initseq) {
      const v = l * 2 + carry;
      inc.push(v & 0xffff);
      carry = v >>> 16;
    }
    this.inc = inc;
    this.step();
    addModInto(this.state, initstate, this.state);
    this.step();
  }

  private step(): void {
    mulModInto(this.state, MULTIPLIER, this.product);
    addModInto(this.product, this.inc, this.state);
  }

  /** A double in [0, 1), as numpy's `random()`. */
  random(): number {
    this.step();
    const s = this.state;
    const word = (i: number): number => ((s[i] ?? 0) | ((s[i + 1] ?? 0) << 16)) >>> 0;
    // The next uint64 (XSL-RR) as high and low 32 bits.
    let hi = (word(6) ^ word(2)) >>> 0;
    let lo = (word(4) ^ word(0)) >>> 0;
    const rot = (s[7] ?? 0) >>> 10; // state >> 122
    if (rot >= 32) [hi, lo] = [lo, hi];
    const r = rot % 32;
    if (r > 0) [hi, lo] = [((hi >>> r) | (lo << (32 - r))) >>> 0, ((lo >>> r) | (hi << (32 - r))) >>> 0];
    // (x >> 11) * 2^-53
    return ((hi >>> 11) * 4294967296 + ((hi & 0x7ff) * 2097152 + (lo >>> 11))) / 9007199254740992;
  }
}

/** numpy's `default_rng(0).random(n)`, the same every time, so worked out once and kept (it only ever grows). */
let seedZero = new Float64Array(0);
let seedZeroNext: NumpyRandom | undefined;
export function seedZeroRandom(n: number): Float64Array {
  if (n > seedZero.length) {
    const grown = new Float64Array(Math.max(n, seedZero.length * 2));
    grown.set(seedZero);
    seedZeroNext ??= new NumpyRandom(0);
    for (let i = seedZero.length; i < grown.length; i++) grown[i] = seedZeroNext.random();
    seedZero = grown;
  }
  return seedZero.subarray(0, n);
}
