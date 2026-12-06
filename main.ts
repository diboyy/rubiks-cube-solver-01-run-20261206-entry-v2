// Rubik's Cube solver v2 — Kociemba two-phase, written from scratch,
// run on THREE axes (UD, RL, FB) with the shortest solution kept.
// Reads $MAKEFUN_INPUT_DIR/<id>/cube.txt (54-letter Kociemba facelets),
// writes $MAKEFUN_OUTPUT_DIR/<id>/solution.txt for i001..i010.
// Deterministic: fixed node budgets only, no clock / random / env variation
// in the search. One run, whole set, fixed work per cube.
// Why three axes: the two-phase G1 subgroup is tied to the U/D axis, and a
// scramble that is awkward for one axis is often easy for another; the
// minimum over axes beats any single axis (practice set: mean 19.6 moves
// on UD alone, 19.1 over three axes). Each axis gets a fixed 1,250,000
// phase-1 node budget — level 11-12 enumeration is what finds the good
// prefixes, deeper levels are starved at any affordable budget, so the
// budget is spent on axis diversity instead of depth.
import { mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

// ---------------------------------------------------------------- faces/moves
const FACES = 'URFDLB';
const MOVE_NAME = (m: number): string => FACES[(m / 3) | 0] + ['', '2', "'"][m % 3];
// The six basic face turns (cubie permutations + orientation deltas).
const BASIC_CP = [
  [3, 0, 1, 2, 4, 5, 6, 7],
  [4, 1, 2, 0, 7, 5, 6, 3],
  [1, 5, 2, 3, 0, 4, 6, 7],
  [0, 1, 2, 3, 5, 6, 7, 4],
  [0, 2, 6, 3, 4, 1, 5, 7],
  [0, 1, 3, 7, 4, 5, 2, 6],
];
const BASIC_CO = [
  [0, 0, 0, 0, 0, 0, 0, 0],
  [2, 0, 0, 1, 1, 0, 0, 2],
  [1, 2, 0, 0, 2, 1, 0, 0],
  [0, 0, 0, 0, 0, 0, 0, 0],
  [0, 1, 2, 0, 0, 2, 1, 0],
  [0, 0, 1, 2, 0, 0, 2, 1],
];
const BASIC_EP = [
  [3, 0, 1, 2, 4, 5, 6, 7, 8, 9, 10, 11],
  [8, 1, 2, 3, 11, 5, 6, 7, 4, 9, 10, 0],
  [0, 9, 2, 3, 4, 8, 6, 7, 1, 5, 10, 11],
  [0, 1, 2, 3, 5, 6, 7, 4, 8, 9, 10, 11],
  [0, 1, 10, 3, 4, 5, 9, 7, 8, 2, 6, 11],
  [0, 1, 2, 11, 4, 5, 6, 10, 8, 9, 3, 7],
];
const BASIC_EO = [
  [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0],
  [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0],
  [0, 1, 0, 0, 0, 1, 0, 0, 1, 1, 0, 0],
  [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0],
  [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0],
  [0, 0, 0, 1, 0, 0, 0, 1, 0, 0, 1, 1],
];

// Phase-2 moves: U/D any power, R/L/F/B half only (move numbers in the 18-set).
const P2_MOVES = [0, 1, 2, 9, 10, 11, 4, 13, 7, 16];

// ------------------------------------------------------------- combinatorics
const FACT = [1, 1, 2, 6, 24, 120, 720, 5040, 40320];
const POW3 = [1, 3, 9, 27, 81, 243, 729, 2187];
const POW2 = [1, 2, 4, 8, 16, 32, 64, 128, 256, 512, 1024, 2048];
// C[n][k]
const CNK: number[][] = [];
for (let n = 0; n <= 12; n++) {
  CNK.push([]);
  for (let k = 0; k <= 12; k++) CNK[n].push(0);
  CNK[n][0] = 1;
  for (let k = 1; k <= n; k++) CNK[n][k] = CNK[n - 1][k - 1] + CNK[n - 1][k];
}

// Permutation rank (factorial number system) for an array holding 0..n-1.
function permRank(p: number[], n: number): number {
  let r = 0;
  for (let i = 0; i < n; i++) {
    let c = 0;
    for (let j = i + 1; j < n; j++) if (p[j] < p[i]) c++;
    r += c * FACT[n - 1 - i];
  }
  return r;
}
function permUnrank(r: number, n: number, out: number[]): void {
  const avail: number[] = [];
  for (let i = 0; i < n; i++) avail.push(i);
  for (let i = 0; i < n; i++) {
    const f = FACT[n - 1 - i];
    const q = (r / f) | 0;
    r -= q * f;
    out[i] = avail[q];
    avail.splice(q, 1);
  }
}

// Slice coordinate: rank of the 4 positions (of 12) holding slice edges.
// Combinatorial number system: sorted positions a0<a1<a2<a3 ->
// rank = C(a0,1)+C(a1,2)+C(a2,3)+C(a3,4).
function sliceRank(ep: number[]): number {
  const pos: number[] = [];
  for (let i = 0; i < 12; i++) if (ep[i] >= 8) pos.push(i);
  return CNK[pos[0]][1] + CNK[pos[1]][2] + CNK[pos[2]][3] + CNK[pos[3]][4];
}
function sliceUnrank(rank: number, out: number[]): void {
  // out: ep array, slice edges (8..11) placed at the decoded positions.
  for (let i = 0; i < 12; i++) out[i] = i < 8 ? i : 8 + (i - 8);
  let rem = rank;
  const pos: number[] = [0, 0, 0, 0];
  for (let k = 3; k >= 0; k--) {
    let a = k;
    while (a + 1 <= 11 && CNK[a + 1][k + 1] <= rem) a++;
    pos[k] = a;
    rem -= CNK[a][k + 1];
  }
  // place slice edges 8..11 at pos[0..3], other edges fill the rest in order
  const rest: number[] = [];
  for (let i = 0; i < 8; i++) rest.push(i);
  const ep: number[] = new Array(12);
  let si = 0;
  let ri = 0;
  for (let i = 0; i < 12; i++) {
    if (si < 4 && pos[si] === i) { ep[i] = 8 + si; si++; }
    else { ep[i] = rest[ri]; ri++; }
  }
  for (let i = 0; i < 12; i++) out[i] = ep[i];
}

// ------------------------------------------------------------ cubie mechanics
// Apply move m (0..17) to cubie arrays in place, using scratch arrays.
const TMP_CP = new Array(8);
const TMP_CO = new Array(8);
const TMP_EP = new Array(12);
const TMP_EO = new Array(12);
function applyMove(cp: number[], co: number[], ep: number[], eo: number[], m: number): void {
  const f = (m / 3) | 0;
  const reps = (m % 3) + 1;
  const bcp = BASIC_CP[f];
  const bco = BASIC_CO[f];
  const bep = BASIC_EP[f];
  const beo = BASIC_EO[f];
  for (let r = 0; r < reps; r++) {
    for (let i = 0; i < 8; i++) { TMP_CP[i] = cp[bcp[i]]; TMP_CO[i] = (co[bcp[i]] + bco[i]) % 3; }
    for (let i = 0; i < 12; i++) { TMP_EP[i] = ep[bep[i]]; TMP_EO[i] = (eo[bep[i]] + beo[i]) % 2; }
    for (let i = 0; i < 8; i++) { cp[i] = TMP_CP[i]; co[i] = TMP_CO[i]; }
    for (let i = 0; i < 12; i++) { ep[i] = TMP_EP[i]; eo[i] = TMP_EO[i]; }
  }
}

// Coordinate encode/decode.
function twistOf(co: number[]): number {
  let t = 0;
  for (let i = 0; i < 7; i++) t += co[i] * POW3[6 - i];
  return t;
}
function twistDecode(t: number, co: number[]): void {
  let s = 0;
  for (let i = 0; i < 7; i++) { co[i] = (t / POW3[6 - i]) | 0; t -= co[i] * POW3[6 - i]; s += co[i]; }
  co[7] = (3 - (s % 3)) % 3;
}
function flipOf(eo: number[]): number {
  let t = 0;
  for (let i = 0; i < 11; i++) t += eo[i] * POW2[10 - i];
  return t;
}
function flipDecode(t: number, eo: number[]): void {
  let s = 0;
  for (let i = 0; i < 11; i++) { eo[i] = (t >> (10 - i)) & 1; s += eo[i]; }
  eo[11] = s % 2;
}

// ------------------------------------------------------------ facelet parsing
const FL = (face: string, n: number): number => 9 * FACES.indexOf(face) + n - 1;
const CORNER_FACELET = [
  [FL('U', 9), FL('R', 1), FL('F', 3)], [FL('U', 7), FL('F', 1), FL('L', 3)],
  [FL('U', 1), FL('L', 1), FL('B', 3)], [FL('U', 3), FL('B', 1), FL('R', 3)],
  [FL('D', 3), FL('F', 9), FL('R', 7)], [FL('D', 1), FL('L', 9), FL('F', 7)],
  [FL('D', 7), FL('B', 9), FL('L', 7)], [FL('D', 9), FL('R', 9), FL('B', 7)],
];
const EDGE_FACELET = [
  [FL('U', 6), FL('R', 2)], [FL('U', 8), FL('F', 2)], [FL('U', 4), FL('L', 2)], [FL('U', 2), FL('B', 2)],
  [FL('D', 6), FL('R', 8)], [FL('D', 2), FL('F', 8)], [FL('D', 4), FL('L', 8)], [FL('D', 8), FL('B', 8)],
  [FL('F', 6), FL('R', 4)], [FL('F', 4), FL('L', 6)], [FL('B', 6), FL('L', 4)], [FL('B', 4), FL('R', 6)],
];
const CORNER_COLOR = ['URF', 'UFL', 'ULB', 'UBR', 'DFR', 'DLF', 'DBL', 'DRB'];
const EDGE_COLOR = ['UR', 'UF', 'UL', 'UB', 'DR', 'DF', 'DL', 'DB', 'FR', 'FL', 'BL', 'BR'];

function parseFacelets(s: string): { cp: number[]; co: number[]; ep: number[]; eo: number[] } | null {
  if (!/^[URFDLB]{54}$/.test(s)) return null;
  const cp = [0, 1, 2, 3, 4, 5, 6, 7];
  const co = [0, 0, 0, 0, 0, 0, 0, 0];
  const ep = [0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11];
  const eo = [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0];
  const seenC = new Set<number>();
  for (let i = 0; i < 8; i++) {
    let ori = 0;
    while (ori < 3 && s[CORNER_FACELET[i][ori]] !== 'U' && s[CORNER_FACELET[i][ori]] !== 'D') ori++;
    if (ori === 3) return null;
    const c1 = s[CORNER_FACELET[i][(ori + 1) % 3]];
    const c2 = s[CORNER_FACELET[i][(ori + 2) % 3]];
    const j = CORNER_COLOR.findIndex((cc) => cc[0] === s[CORNER_FACELET[i][ori]] && cc[1] === c1 && cc[2] === c2);
    if (j < 0 || seenC.has(j)) return null;
    seenC.add(j);
    cp[i] = j;
    co[i] = ori;
  }
  const seenE = new Set<number>();
  for (let i = 0; i < 12; i++) {
    const a = s[EDGE_FACELET[i][0]];
    const b = s[EDGE_FACELET[i][1]];
    let j = EDGE_COLOR.findIndex((ec) => ec[0] === a && ec[1] === b);
    let o = 0;
    if (j < 0) {
      j = EDGE_COLOR.findIndex((ec) => ec[0] === b && ec[1] === a);
      o = 1;
    }
    if (j < 0 || seenE.has(j)) return null;
    seenE.add(j);
    ep[i] = j;
    eo[i] = o;
  }
  return { cp, co, ep, eo };
}

// ------------------------------------------------------------- move tables
function buildMoveTables(): {
  tw: Uint16Array; fl: Uint16Array; sl: Uint16Array;
  cp: Uint16Array; ep: Uint16Array; sp: Uint8Array;
} {
  const tw = new Uint16Array(18 * 2187);
  const fl = new Uint16Array(18 * 2048);
  const sl = new Uint16Array(18 * 495);
  const cp = new Uint16Array(10 * 40320);
  const ep = new Uint16Array(10 * 40320);
  const sp = new Uint8Array(10 * 24);
  const cCp = [0, 1, 2, 3, 4, 5, 6, 7];
  const cCo = [0, 0, 0, 0, 0, 0, 0, 0];
  const cEp = [0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11];
  const cEo = [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0];
  const reset = (): void => {
    for (let i = 0; i < 8; i++) { cCp[i] = i; cCo[i] = 0; }
    for (let i = 0; i < 12; i++) { cEp[i] = i; cEo[i] = 0; }
  };
  for (let m = 0; m < 18; m++) {
    for (let t = 0; t < 2187; t++) { reset(); twistDecode(t, cCo); applyMove(cCp, cCo, cEp, cEo, m); tw[m * 2187 + t] = twistOf(cCo); }
    for (let t = 0; t < 2048; t++) { reset(); flipDecode(t, cEo); applyMove(cCp, cCo, cEp, cEo, m); fl[m * 2048 + t] = flipOf(cEo); }
    for (let t = 0; t < 495; t++) { reset(); sliceUnrank(t, cEp); applyMove(cCp, cCo, cEp, cEo, m); sl[m * 495 + t] = sliceRank(cEp); }
  }
  for (let j = 0; j < 10; j++) {
    const m = P2_MOVES[j];
    for (let t = 0; t < 40320; t++) { reset(); permUnrank(t, 8, cCp); applyMove(cCp, cCo, cEp, cEo, m); cp[j * 40320 + t] = permRank(cCp, 8); }
    for (let t = 0; t < 40320; t++) {
      reset();
      const ud: number[] = [0, 0, 0, 0, 0, 0, 0, 0];
      permUnrank(t, 8, ud);
      for (let i = 0; i < 8; i++) cEp[i] = ud[i];
      applyMove(cCp, cCo, cEp, cEo, m);
      ep[j * 40320 + t] = permRank(cEp.slice(0, 8), 8);
    }
    for (let t = 0; t < 24; t++) {
      reset();
      const s4: number[] = [0, 0, 0, 0];
      permUnrank(t, 4, s4);
      for (let i = 0; i < 4; i++) cEp[8 + i] = 8 + s4[i];
      applyMove(cCp, cCo, cEp, cEo, m);
      const tail = [cEp[8] - 8, cEp[9] - 8, cEp[10] - 8, cEp[11] - 8];
      sp[j * 24 + t] = permRank(tail, 4);
    }
  }
  return { tw, fl, sl, cp, ep, sp };
}

// Slice coordinate of the SOLVED cube under this ranking: the slice edges
// (FR, FL, BL, BR) sit at positions 8,9,10,11, and
// C(8,1)+C(9,2)+C(10,3)+C(11,4) = 8+36+120+330 = 494. Rank 0 is the
// slice edges at positions {0,1,2,3} — NOT solved. G1 means slice == 494,
// and the slice pruning tables are BFS'd from 494, not 0.
const SLICE_SOLVED = 494;

// ---------------------------------------------------------- pruning tables
// BFS depths from a start state over a move table with `nm` moves.
function bfsPrune(size: number, nm: number, mv: { [k: number]: number } | Uint16Array | Uint8Array, start = 0): Uint8Array {
  const d = new Uint8Array(size);
  d.fill(255);
  d[start] = 0;
  const q = new Int32Array(size);
  let qh = 0;
  let qt = 1;
  q[0] = start;
  while (qh < qt) {
    const s = q[qh++];
    const nd = d[s] + 1;
    for (let m = 0; m < nm; m++) {
      const ns = mv[m * size + s];
      if (d[ns] === 255) { d[ns] = nd; q[qt++] = ns; }
    }
  }
  return d;
}
// BFS over a combined (a,b) state, index a*sizeB+b, from (startA, startB).
function bfsPrune2(sizeA: number, sizeB: number, nm: number, mvA: Uint16Array | Uint8Array, mvB: Uint16Array | Uint8Array, startA = 0, startB = 0): Uint8Array {
  const size = sizeA * sizeB;
  const d = new Uint8Array(size);
  d.fill(255);
  const start = startA * sizeB + startB;
  d[start] = 0;
  const q = new Int32Array(size);
  let qh = 0;
  let qt = 1;
  q[0] = start;
  while (qh < qt) {
    const s = q[qh++];
    const nd = d[s] + 1;
    const a = (s / sizeB) | 0;
    const b = s - a * sizeB;
    for (let m = 0; m < nm; m++) {
      const ns = mvA[m * sizeA + a] * sizeB + mvB[m * sizeB + b];
      if (d[ns] === 255) { d[ns] = nd; q[qt++] = ns; }
    }
  }
  return d;
}

const MT = buildMoveTables();
const TW_P = bfsPrune(2187, 18, MT.tw);
const FL_P = bfsPrune(2048, 18, MT.fl);
const SL_P = bfsPrune(495, 18, MT.sl, SLICE_SOLVED);
const FLSL_P = bfsPrune2(2048, 495, 18, MT.fl, MT.sl, 0, SLICE_SOLVED);
const TWSL_P = bfsPrune2(2187, 495, 18, MT.tw, MT.sl, 0, SLICE_SOLVED);
const CP_P = bfsPrune(40320, 10, MT.cp);
const EP_P = bfsPrune(40320, 10, MT.ep);
const SP_P = bfsPrune(24, 10, MT.sp);
const CPSL_P = bfsPrune2(40320, 24, 10, MT.cp, MT.sp);
const EPSL_P = bfsPrune2(40320, 24, 10, MT.ep, MT.sp);

function h1(t: number, f: number, s: number): number {
  let h = TW_P[t];
  if (FL_P[f] > h) h = FL_P[f];
  if (SL_P[s] > h) h = SL_P[s];
  const c = FLSL_P[f * 495 + s];
  if (c > h) h = c;
  const d = TWSL_P[t * 495 + s];
  if (d > h) h = d;
  return h;
}
function h2(c: number, e: number, s: number): number {
  let h = CP_P[c];
  if (EP_P[e] > h) h = EP_P[e];
  if (SP_P[s] > h) h = SP_P[s];
  const a = CPSL_P[c * 24 + s];
  if (a > h) h = a;
  const b = EPSL_P[e * 24 + s];
  if (b > h) h = b;
  return h;
}

// Opposite face of f (0..5): U<->D, R<->L, F<->B.
function isOpposite(a: number, b: number): boolean {
  return (a + 3) % 6 === b;
}


// ------------------------------------------------------------ axis rotations
// A whole-cube rotation is a permutation of the 54 facelets, each facelet
// identified by (3D position, face normal). Rotating the cube so another
// axis pair becomes U/D gives the two-phase search a different G1 subgroup;
// the shortest solution over the three axes wins. The rotated cube is
// re-expressed with its colours relabelled by pi so the standard parser
// (U/D orientation reference) reads it in the rotated frame, and the
// solution moves are mapped back through piInv.
function faceletPN(i: number): [[number, number, number], [number, number, number]] {
  const face = (i / 9) | 0, p = i % 9, r = (p / 3) | 0, c = p % 3;
  switch (face) {
    case 0: return [[c - 1, 1, r - 1], [0, 1, 0]];
    case 1: return [[1, 1 - r, 1 - c], [1, 0, 0]];
    case 2: return [[c - 1, 1 - r, 1], [0, 0, 1]];
    case 3: return [[c - 1, -1, 1 - r], [0, -1, 0]];
    case 4: return [[-1, 1 - r, c - 1], [-1, 0, 0]];
    default: return [[1 - c, 1 - r, -1], [0, 0, -1]];
  }
}
function indexFromPN(pos: [number, number, number], nrm: [number, number, number]): number {
  const [x, y, z] = pos;
  let face = -1, r = 0, c = 0;
  if (nrm[1] === 1) { face = 0; c = x + 1; r = z + 1; }
  else if (nrm[0] === 1) { face = 1; r = 1 - y; c = 1 - z; }
  else if (nrm[2] === 1) { face = 2; c = x + 1; r = 1 - y; }
  else if (nrm[1] === -1) { face = 3; c = x + 1; r = 1 - z; }
  else if (nrm[0] === -1) { face = 4; r = 1 - y; c = z + 1; }
  else { face = 5; c = 1 - x; r = 1 - y; }
  return face * 9 + r * 3 + c;
}
function rotPerm(rot: (x: number, y: number, z: number) => [number, number, number]): number[] {
  const perm: number[] = new Array(54);
  for (let i = 0; i < 54; i++) {
    const [p, n] = faceletPN(i);
    perm[i] = indexFromPN(rot(p[0], p[1], p[2]), rot(n[0], n[1], n[2]));
  }
  return perm;
}
const ROTZ = rotPerm((x, y, z) => [-y, x, z]);
const ROTXINV = rotPerm((x, y, z) => [x, z, -y]);
const AXES: { perm: number[]; pi: number[]; piInv: number[] }[] = [
  { perm: [...Array(54).keys()], pi: [0, 1, 2, 3, 4, 5], piInv: [0, 1, 2, 3, 4, 5] },
  { perm: ROTZ, pi: [4, 0, 2, 1, 3, 5], piInv: [1, 3, 2, 4, 0, 5] },
  { perm: ROTXINV, pi: [5, 1, 0, 2, 4, 3], piInv: [2, 1, 3, 5, 4, 0] },
];
function reframeFacelets(s: string, ax: { perm: number[]; pi: number[] }): string {
  const out = new Array(54);
  for (let i = 0; i < 54; i++) out[ax.perm[i]] = FACES[ax.pi[FACES.indexOf(s[i])]];
  return out.join('');
}
function remapMoves(moves: number[], piInv: number[]): number[] {
  return moves.map((m) => piInv[(m / 3) | 0] * 3 + (m % 3));
}

// -------------------------------------------------------------- per-cube search
// Node budgets (deterministic work caps, never the clock).
const P1_NODES = 1250000;
const P2_NODES_TOTAL = 10000000;
const P2_CALL_NODES = 250000;
const MAX_D1 = 13;

function solveCube(start: { cp: number[]; co: number[]; ep: number[]; eo: number[] }): number[] {
  const t0 = twistOf(start.co);
  const f0 = flipOf(start.eo);
  const s0 = sliceRank(start.ep);
  let best = 99;
  let bestSeq: number[] = [];
  let p1Nodes = 0;
  let p2NodesTotal = 0;
  const p2Cache = new Map<number, number>();

  // Phase-2 search from a G1 state: IDA* (iterative deepening from the
  // heuristic up to `limit`), so the first solution found is minimal for
  // that prefix. A failure cache (state -> largest remaining depth proven
  // unsolvable) is shared across all depths and all phase-2 calls of this
  // cube: it is sound because the heuristic is admissible, and it makes the
  // repeated failing-depth proofs of IDA* cheap. Budget aborts are never
  // cached.
  const failCache = new Map<number, number>();
  const FAIL_CACHE_MAX = 2000000;
  function phase2(c0: number, e0: number, s0p: number, limit: number, budget: number): number[] | null {
    const budgetEnd = p2NodesTotal + budget;
    const seq: number[] = [];
    const candBuf: Int32Array[] = [];
    for (let d = 0; d <= 40; d++) candBuf.push(new Int32Array(10));
    function dfs(c: number, e: number, s: number, depth: number, maxD: number, prevFace: number): boolean {
      if (++p2NodesTotal > budgetEnd) return false;
      // Solved at any depth <= maxD counts: return the (short) prefix.
      if (c === 0 && e === 0 && s === 0) return true;
      const rem = maxD - depth;
      // The cache key MUST include prevFace: which moves are legal next
      // depends on it (same-face and opposite-face pruning), so a state
      // proven unsolvable with one previous face may be solvable with
      // another. Keying on the state alone prunes genuine solutions.
      const key = (((c * 40320 + e) * 24 + s) * 7) + (prevFace + 1);
      const cached = failCache.get(key);
      if (cached !== undefined && cached >= rem) return false;
      // h2(c,e,s) > rem, short-circuited: singles first, combined after.
      if (CP_P[c] > rem || EP_P[e] > rem || SP_P[s] > rem || CPSL_P[c * 24 + s] > rem || EPSL_P[e * 24 + s] > rem) {
        if (failCache.size < FAIL_CACHE_MAX) {
          const prev = failCache.get(key);
          if (prev === undefined || prev < rem) failCache.set(key, rem);
        }
        return false;
      }
      if (depth === maxD) {
        if (c === 0 && e === 0 && s === 0) return true;
        if (failCache.size < FAIL_CACHE_MAX) failCache.set(key, rem);
        return false;
      }
      // Order candidate moves by child heuristic (ascending), allocation-free:
      // pack (childH * 16 + j) into this depth's buffer and insertion-sort it.
      const cand = candBuf[depth];
      let nc = 0;
      for (let j = 0; j < 10; j++) {
        const mv = P2_MOVES[j];
        const face = (mv / 3) | 0;
        if (face === prevFace) continue;
        if (prevFace >= 0 && isOpposite(face, prevFace) && face < prevFace) continue;
        const ch = h2(MT.cp[j * 40320 + c], MT.ep[j * 40320 + e], MT.sp[j * 24 + s]);
        cand[nc++] = ch * 16 + j;
      }
      for (let a = 1; a < nc; a++) {
        const v = cand[a];
        let b = a - 1;
        while (b >= 0 && cand[b] > v) { cand[b + 1] = cand[b]; b--; }
        cand[b + 1] = v;
      }
      for (let a = 0; a < nc; a++) {
        const j = cand[a] & 15;
        const mv = P2_MOVES[j];
        seq.push(mv);
        if (dfs(MT.cp[j * 40320 + c], MT.ep[j * 40320 + e], MT.sp[j * 24 + s], depth + 1, maxD, (mv / 3) | 0)) return true;
        seq.pop();
        if (p2NodesTotal > budgetEnd) return false;
      }
      // Fully explored with no solution and no budget abort: cache the failure.
      if (failCache.size < FAIL_CACHE_MAX) {
        const prev = failCache.get(key);
        if (prev === undefined || prev < rem) failCache.set(key, rem);
      }
      return false;
    }
    if (h2(c0, e0, s0p) > limit) return null;
    for (let d = h2(c0, e0, s0p); d <= limit; d++) {
      seq.length = 0;
      if (dfs(c0, e0, s0p, 0, d, -1)) return seq.slice();
      if (p2NodesTotal > budgetEnd) return null;
    }
    return null;
  }

  // Per depth level: enumerate ALL G1 prefixes of that exact depth, rank
  // them by their phase-2 lower bound, and spend phase-2 nodes on the most
  // promising ones first (a per-level phase-2 cap keeps deeper levels from
  // starving). Calling phase 2 in arrival order wastes the budget on
  // mediocre prefixes before the good ones are even enumerated.
  // (An earlier level-13 skip was measured with the broken slice
  // heuristic; with the corrected tables level 13 is affordable again.)
  const LEVEL_P2 = 2000000;
  interface Cand { seq: number[]; c: number; e: number; s: number; hh: number; key: number }
  function runLevel(targetD: number): void {
    const cands: Cand[] = [];
    const seen = new Set<number>();
    const p1seq: number[] = [];
    function dfs1(t: number, f: number, s: number, depth: number, prevFace: number): void {
      if (best <= 16) return;
      if (p1Nodes >= P1_NODES) return;
      p1Nodes++;
      if (depth === targetD) {
        if (t === 0 && f === 0 && s === SLICE_SOLVED) {
          const cp = start.cp.slice();
          const co = start.co.slice();
          const ep = start.ep.slice();
          const eo = start.eo.slice();
          for (const mv of p1seq) applyMove(cp, co, ep, eo, mv);
          const c = permRank(cp, 8);
          const e = permRank(ep.slice(0, 8), 8);
          const spv = permRank([ep[8] - 8, ep[9] - 8, ep[10] - 8, ep[11] - 8], 4);
          const hh = h2(c, e, spv);
          if (depth + hh < best) {
            const key = (c * 40320 + e) * 24 + spv;
            if (!seen.has(key)) {
              seen.add(key);
              cands.push({ seq: p1seq.slice(), c, e, s: spv, hh, key });
            }
          }
        }
        return;
      }
      const rem = targetD - depth;
      // h1(t,f,s) > rem, short-circuited like the move-loop check below.
      if (TW_P[t] > rem || FL_P[f] > rem || SL_P[s] > rem || FLSL_P[f * 495 + s] > rem || TWSL_P[t * 495 + s] > rem) return;
      for (let m = 0; m < 18; m++) {
        const face = (m / 3) | 0;
        if (face === prevFace) continue;
        if (prevFace >= 0 && isOpposite(face, prevFace) && face < prevFace) continue;
        const nt = MT.tw[m * 2187 + t];
        const nf = MT.fl[m * 2048 + f];
        const ns = MT.sl[m * 495 + s];
        // Same pruning as h1(child) > rem-1, but the single-coordinate
        // tables are checked first so the combined lookups are skipped
        // whenever they already prune.
        if (TW_P[nt] > rem - 1 || FL_P[nf] > rem - 1 || SL_P[ns] > rem - 1) continue;
        if (FLSL_P[nf * 495 + ns] > rem - 1 || TWSL_P[nt * 495 + ns] > rem - 1) continue;
        p1seq.push(m);
        dfs1(nt, nf, ns, depth + 1, face);
        p1seq.pop();
        if (best <= 16 || p1Nodes >= P1_NODES) return;
      }
    }
    dfs1(t0, f0, s0, 0, -1);
    // Best (smallest lower bound on the total) first.
    cands.sort((a, b) => a.hh - b.hh);
    let levelSpent = 0;
    for (const cd of cands) {
      if (best <= 16 || levelSpent >= LEVEL_P2 || p2NodesTotal >= P2_NODES_TOTAL) break;
      if (cd.hh + targetD >= best) continue;
      const cached = p2Cache.get(cd.key);
      if (cached !== undefined && targetD + cached >= best) continue;
      const before = p2NodesTotal;
      // Cap the first-call limit: phase-2 distances over 16 do not occur
      // for these prefixes, and an uncapped limit (best starts at 99)
      // would send the DFS wandering to absurd depths.
      const lim = Math.min(best - 1 - targetD, 16);
      const r = phase2(cd.c, cd.e, cd.s, lim, Math.min(P2_CALL_NODES, P2_NODES_TOTAL - p2NodesTotal));
      levelSpent += p2NodesTotal - before;
      if (r !== null) {
        p2Cache.set(cd.key, r.length);
        if (targetD + r.length < best) {
          best = targetD + r.length;
          bestSeq = cd.seq.concat(r);
        }
      }
    }
  }

  // Iterative deepening over the phase-1 depth: shallow prefixes first.
  for (let d1 = h1(t0, f0, s0); d1 <= MAX_D1; d1++) {
    runLevel(d1);
    if (best <= 16 || p1Nodes >= P1_NODES || p2NodesTotal >= P2_NODES_TOTAL) break;
  }
  return bestSeq;
}

const IN = process.env.MAKEFUN_INPUT_DIR ?? '/input';
const OUT = process.env.MAKEFUN_OUTPUT_DIR ?? '/output';
for (const id of readdirSync(IN).sort()) {
  const raw = readFileSync(join(IN, id, 'cube.txt'), 'utf8').trim();
  const parsed = parseFacelets(raw);
  let moves: number[] = [];
  if (parsed !== null) {
    let bestLen = 99;
    for (const ax of AXES) {
      const reframed = reframeFacelets(raw, ax);
      const pr = parseFacelets(reframed);
      if (pr === null) continue;
      const m = solveCube(pr);
      if (m.length > 0 && m.length < bestLen) { bestLen = m.length; moves = remapMoves(m, ax.piInv); }
    }
  }
  mkdirSync(join(OUT, id), { recursive: true });
  writeFileSync(join(OUT, id, 'solution.txt'), moves.map(MOVE_NAME).join(' ') + '\n');
}
