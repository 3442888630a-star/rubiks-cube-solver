import fs from 'node:fs';
import path from 'node:path';
import { performance } from 'node:perf_hooks';

// ============================================================================
// 1. 常量与魔方基础定义（Kociemba 顺序: U, R, F, D, L, B）
// ============================================================================

const MOVE_NAMES = [
  'U', 'U2', "U'",
  'R', 'R2', "R'",
  'F', 'F2', "F'",
  'D', 'D2', "D'",
  'L', 'L2', "L'",
  'B', 'B2', "B'",
] as const;

// Phase 2 允许的 10 个转动: U, U2, U', R2, F2, D, D2, D', L2, B2
const P2_MOVES = [0, 1, 2, 4, 7, 9, 10, 11, 13, 16];
const P2_MOVE_AXIS = [0, 0, 0, 1, 2, 3, 3, 3, 4, 5];

// 非 G1 的 8 个转动（Phase-1 最后一步必为其中之一）: R, R', F, F', L, L', B, B'
const NON_G1_MOVES = [3, 5, 6, 8, 12, 14, 15, 17];
const NON_G1_AXIS = [1, 1, 2, 2, 4, 4, 5, 5];

const CORNER_FACELETS: number[][] = [
  [8, 9, 20],   // 0: URF
  [6, 18, 38],  // 1: UFL
  [0, 36, 47],  // 2: ULB
  [2, 45, 11],  // 3: UBR
  [29, 26, 15], // 4: DFR
  [27, 44, 24], // 5: DLF
  [33, 53, 42], // 6: DBL
  [35, 17, 51], // 7: DRB
];

const CORNER_COLORS: number[][] = [
  [0, 1, 2],
  [0, 2, 4],
  [0, 4, 5],
  [0, 5, 1],
  [3, 2, 1],
  [3, 4, 2],
  [3, 5, 4],
  [3, 1, 5],
];

const EDGE_FACELETS: number[][] = [
  [5, 10],  // 0: UR
  [7, 19],  // 1: UF
  [3, 37],  // 2: UL
  [1, 46],  // 3: UB
  [32, 16], // 4: DR
  [28, 25], // 5: DF
  [30, 43], // 6: DL
  [34, 52], // 7: DB
  [23, 12], // 8: FR
  [21, 41], // 9: FL
  [50, 39], // 10: BL
  [48, 14], // 11: BR
];

const EDGE_COLORS: number[][] = [
  [0, 1], [0, 2], [0, 4], [0, 5],
  [3, 1], [3, 2], [3, 4], [3, 5],
  [2, 1], [2, 4], [5, 4], [5, 1],
];

interface CubieCube {
  cp: Uint8Array;
  co: Uint8Array;
  ep: Uint8Array;
  eo: Uint8Array;
}

function createSolvedCube(): CubieCube {
  return {
    cp: new Uint8Array([0, 1, 2, 3, 4, 5, 6, 7]),
    co: new Uint8Array(8),
    ep: new Uint8Array([0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11]),
    eo: new Uint8Array(12),
  };
}

function cloneCube(c: CubieCube): CubieCube {
  return {
    cp: new Uint8Array(c.cp),
    co: new Uint8Array(c.co),
    ep: new Uint8Array(c.ep),
    eo: new Uint8Array(c.eo),
  };
}

function cubesEqual(a: CubieCube, b: CubieCube): boolean {
  for (let i = 0; i < 8; i++) {
    if (a.cp[i] !== b.cp[i] || a.co[i] !== b.co[i]) return false;
  }
  for (let i = 0; i < 12; i++) {
    if (a.ep[i] !== b.ep[i] || a.eo[i] !== b.eo[i]) return false;
  }
  return true;
}

function multiplyCube(a: CubieCube, b: CubieCube): CubieCube {
  const cp = new Uint8Array(8);
  const co = new Uint8Array(8);
  const ep = new Uint8Array(12);
  const eo = new Uint8Array(12);
  for (let i = 0; i < 8; i++) {
    cp[i] = a.cp[b.cp[i]];
    co[i] = (a.co[b.cp[i]] + b.co[i]) % 3;
  }
  for (let i = 0; i < 12; i++) {
    ep[i] = a.ep[b.ep[i]];
    eo[i] = a.eo[b.ep[i]] ^ b.eo[i];
  }
  return { cp, co, ep, eo };
}

function invertCube(c: CubieCube): CubieCube {
  const cp = new Uint8Array(8);
  const co = new Uint8Array(8);
  const ep = new Uint8Array(12);
  const eo = new Uint8Array(12);
  for (let i = 0; i < 8; i++) cp[c.cp[i]] = i;
  for (let i = 0; i < 8; i++) {
    const ori = c.co[cp[i]];
    co[i] = ori === 0 ? 0 : 3 - ori;
  }
  for (let i = 0; i < 12; i++) ep[c.ep[i]] = i;
  for (let i = 0; i < 12; i++) eo[i] = c.eo[ep[i]];
  return { cp, co, ep, eo };
}

function isSolved(c: CubieCube): boolean {
  for (let i = 0; i < 8; i++) {
    if (c.cp[i] !== i || c.co[i] !== 0) return false;
  }
  for (let i = 0; i < 12; i++) {
    if (c.ep[i] !== i || c.eo[i] !== 0) return false;
  }
  return true;
}

const BASIC_MOVES: CubieCube[] = [
  // U
  {
    cp: new Uint8Array([3, 0, 1, 2, 4, 5, 6, 7]),
    co: new Uint8Array([0, 0, 0, 0, 0, 0, 0, 0]),
    ep: new Uint8Array([3, 0, 1, 2, 4, 5, 6, 7, 8, 9, 10, 11]),
    eo: new Uint8Array([0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0]),
  },
  // R
  {
    cp: new Uint8Array([4, 1, 2, 0, 7, 5, 6, 3]),
    co: new Uint8Array([2, 0, 0, 1, 1, 0, 0, 2]),
    ep: new Uint8Array([8, 1, 2, 3, 11, 5, 6, 7, 4, 9, 10, 0]),
    eo: new Uint8Array([0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0]),
  },
  // F
  {
    cp: new Uint8Array([1, 5, 2, 3, 0, 4, 6, 7]),
    co: new Uint8Array([1, 2, 0, 0, 2, 1, 0, 0]),
    ep: new Uint8Array([0, 9, 2, 3, 4, 8, 6, 7, 1, 5, 10, 11]),
    eo: new Uint8Array([0, 1, 0, 0, 0, 1, 0, 0, 1, 1, 0, 0]),
  },
  // D
  {
    cp: new Uint8Array([0, 1, 2, 3, 5, 6, 7, 4]),
    co: new Uint8Array([0, 0, 0, 0, 0, 0, 0, 0]),
    ep: new Uint8Array([0, 1, 2, 3, 5, 6, 7, 4, 8, 9, 10, 11]),
    eo: new Uint8Array([0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0]),
  },
  // L
  {
    cp: new Uint8Array([0, 2, 6, 3, 4, 1, 5, 7]),
    co: new Uint8Array([0, 1, 2, 0, 0, 2, 1, 0]),
    ep: new Uint8Array([0, 1, 10, 3, 4, 5, 9, 7, 8, 2, 6, 11]),
    eo: new Uint8Array([0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0]),
  },
  // B
  {
    cp: new Uint8Array([0, 1, 3, 7, 4, 5, 2, 6]),
    co: new Uint8Array([0, 0, 1, 2, 0, 0, 2, 1]),
    ep: new Uint8Array([0, 1, 2, 11, 4, 5, 6, 10, 8, 9, 3, 7]),
    eo: new Uint8Array([0, 0, 0, 1, 0, 0, 0, 1, 0, 0, 1, 1]),
  },
];

const MOVE_CUBES: CubieCube[] = [];
for (let f = 0; f < 6; f++) {
  const m1 = BASIC_MOVES[f];
  const m2 = multiplyCube(m1, m1);
  const m3 = multiplyCube(m2, m1);
  MOVE_CUBES.push(m1, m2, m3);
}

// ============================================================================
// 2. 面块转换、3 轴旋转与 D4h 16 重对称群
// ============================================================================

interface CubeRotation {
  faceMap: number[];
  invFaceMap: number[];
  faceletPerm: Uint8Array;
}

function buildFaceletPermFromFaceMap(faceMap: number[]): Uint8Array {
  const perm = new Uint8Array(54);
  for (let f = 0; f < 6; f++) {
    perm[faceMap[f] * 9 + 4] = f * 9 + 4;
  }
  for (let i = 0; i < 8; i++) {
    const mc = CORNER_COLORS[i].map((c) => faceMap[c]);
    for (let j = 0; j < 8; j++) {
      const tc = CORNER_COLORS[j];
      for (let k = 0; k < 3; k++) {
        if (tc[0] === mc[k] && tc[1] === mc[(k + 1) % 3] && tc[2] === mc[(k + 2) % 3]) {
          perm[CORNER_FACELETS[j][0]] = CORNER_FACELETS[i][k];
          perm[CORNER_FACELETS[j][1]] = CORNER_FACELETS[i][(k + 1) % 3];
          perm[CORNER_FACELETS[j][2]] = CORNER_FACELETS[i][(k + 2) % 3];
        }
      }
    }
  }
  for (let i = 0; i < 12; i++) {
    const mc0 = faceMap[EDGE_COLORS[i][0]];
    const mc1 = faceMap[EDGE_COLORS[i][1]];
    for (let j = 0; j < 12; j++) {
      const tc = EDGE_COLORS[j];
      if (tc[0] === mc0 && tc[1] === mc1) {
        perm[EDGE_FACELETS[j][0]] = EDGE_FACELETS[i][0];
        perm[EDGE_FACELETS[j][1]] = EDGE_FACELETS[i][1];
      } else if (tc[0] === mc1 && tc[1] === mc0) {
        perm[EDGE_FACELETS[j][0]] = EDGE_FACELETS[i][1];
        perm[EDGE_FACELETS[j][1]] = EDGE_FACELETS[i][0];
      }
    }
  }
  return perm;
}

function makeRotation(faceMap: number[]): CubeRotation {
  const invFaceMap = new Array(6);
  for (let i = 0; i < 6; i++) invFaceMap[faceMap[i]] = i;
  return {
    faceMap,
    invFaceMap,
    faceletPerm: buildFaceletPermFromFaceMap(faceMap),
  };
}

// 3 个独立轴向的旋转（U-D, R-L->U-D, F-B->U-D）
const AXIS_ROTATIONS: CubeRotation[] = [
  makeRotation([0, 1, 2, 3, 4, 5]), // Identity (U-D)
  makeRotation([1, 2, 0, 4, 5, 3]), // URF3 (R-L -> U-D)
  makeRotation([2, 0, 1, 5, 3, 4]), // URF3^2 (F-B -> U-D)
];

// D4h 对称生成元（保持 G1 子群不变）
const SYM_ROT_U4 = makeRotation([0, 2, 4, 3, 5, 1]); // 绕 U-D 轴旋转 90°
const SYM_ROT_F2 = makeRotation([3, 4, 2, 0, 1, 5]); // 绕 F-B 轴旋转 180°
const LR_CP = [1, 0, 3, 2, 5, 4, 7, 6];              // L-R 镜像角块置换
const LR_EP = [2, 1, 0, 3, 6, 5, 4, 7, 9, 8, 11, 10];// L-R 镜像棱块置换

function rotateFacelets(f: Uint8Array, rot: CubeRotation): Uint8Array {
  const out = new Uint8Array(54);
  const { faceMap, faceletPerm } = rot;
  for (let i = 0; i < 54; i++) {
    out[i] = faceMap[f[faceletPerm[i]]];
  }
  return out;
}

function unrotateMove(move: number, rot: CubeRotation): number {
  const face = (move / 3) | 0;
  const pow = move % 3;
  return rot.invFaceMap[face] * 3 + pow;
}

function cubieToFacelets(c: CubieCube): Uint8Array {
  const f = new Uint8Array(54);
  for (let face = 0; face < 6; face++) {
    f[face * 9 + 4] = face;
  }
  for (let i = 0; i < 8; i++) {
    const p = c.cp[i];
    const o = c.co[i];
    f[CORNER_FACELETS[i][o]] = CORNER_COLORS[p][0];
    f[CORNER_FACELETS[i][(o + 1) % 3]] = CORNER_COLORS[p][1];
    f[CORNER_FACELETS[i][(o + 2) % 3]] = CORNER_COLORS[p][2];
  }
  for (let i = 0; i < 12; i++) {
    const p = c.ep[i];
    const o = c.eo[i];
    f[EDGE_FACELETS[i][o]] = EDGE_COLORS[p][0];
    f[EDGE_FACELETS[i][o ^ 1]] = EDGE_COLORS[p][1];
  }
  return f;
}

function faceletsToCubie(f: Uint8Array): CubieCube {
  const cp = new Uint8Array(8);
  const co = new Uint8Array(8);
  const ep = new Uint8Array(12);
  const eo = new Uint8Array(12);

  for (let i = 0; i < 8; i++) {
    let ori = 0;
    for (; ori < 3; ori++) {
      const col = f[CORNER_FACELETS[i][ori]];
      if (col === 0 || col === 3) break;
    }
    const col1 = f[CORNER_FACELETS[i][(ori + 1) % 3]];
    const col2 = f[CORNER_FACELETS[i][(ori + 2) % 3]];
    for (let j = 0; j < 8; j++) {
      if (col1 === CORNER_COLORS[j][1] && col2 === CORNER_COLORS[j][2]) {
        cp[i] = j;
        co[i] = ori % 3;
        break;
      }
    }
  }

  for (let i = 0; i < 12; i++) {
    const c0 = f[EDGE_FACELETS[i][0]];
    const c1 = f[EDGE_FACELETS[i][1]];
    for (let j = 0; j < 12; j++) {
      if (c0 === EDGE_COLORS[j][0] && c1 === EDGE_COLORS[j][1]) {
        ep[i] = j;
        eo[i] = 0;
        break;
      }
      if (c0 === EDGE_COLORS[j][1] && c1 === EDGE_COLORS[j][0]) {
        ep[i] = j;
        eo[i] = 1;
        break;
      }
    }
  }
  return { cp, co, ep, eo };
}

function conjByRotation(c: CubieCube, rot: CubeRotation): CubieCube {
  return faceletsToCubie(rotateFacelets(cubieToFacelets(c), rot));
}

function conjByLR2(c: CubieCube): CubieCube {
  const cp = new Uint8Array(8);
  const co = new Uint8Array(8);
  const ep = new Uint8Array(12);
  const eo = new Uint8Array(12);
  for (let i = 0; i < 8; i++) {
    const src = LR_CP[i];
    cp[i] = LR_CP[c.cp[src]];
    const ori = c.co[src];
    co[i] = ori === 0 ? 0 : 3 - ori;
  }
  for (let i = 0; i < 12; i++) {
    const src = LR_EP[i];
    ep[i] = LR_EP[c.ep[src]];
    eo[i] = c.eo[src];
  }
  return { cp, co, ep, eo };
}

function applyD4hSym(c: CubieCube, s: number): CubieCube {
  let cur = c;
  const u4 = s >>> 2;
  for (let k = 0; k < u4; k++) cur = conjByRotation(cur, SYM_ROT_U4);
  if (s & 2) cur = conjByRotation(cur, SYM_ROT_F2);
  if (s & 1) cur = conjByLR2(cur);
  return cur;
}

function parseFaceletString(str: string): Uint8Array {
  const clean = str.trim().replace(/\s+/g, '');
  if (clean.length !== 54) {
    throw new Error(`Invalid cube string length: ${clean.length}`);
  }
  const centerToColor = new Map<string, number>();
  for (let i = 0; i < 6; i++) {
    centerToColor.set(clean[i * 9 + 4], i);
  }
  const f = new Uint8Array(54);
  for (let i = 0; i < 54; i++) {
    const c = centerToColor.get(clean[i]);
    if (c === undefined) throw new Error(`Unknown color '${clean[i]}' at ${i}`);
    f[i] = c;
  }
  return f;
}

// ============================================================================
// 3. 坐标系编码与解码
// ============================================================================

const N_TWIST = 2187;         // 3^7
const N_FLIP = 2048;          // 2^11
const N_SLICE = 495;          // C(12, 4)
const N_FLIPSLICE = N_SLICE * N_FLIP; // 1,013,760
const N_FS_CLASS = 64430;     // FlipSlice 在 D4h 16 重对称下的等价类数
const N_SLICE_SORTED = 11880; // 12*11*10*9
const N_CP = 40320;           // 8!
const N_UDEP = 40320;         // 8!
const N_SLICEP = 24;          // 4!
const N_MASK = 70;            // C(8, 4)

const CNK: number[][] = Array.from({ length: 13 }, () => new Array(13).fill(0));
for (let n = 0; n <= 12; n++) {
  CNK[n][0] = 1;
  for (let k = 1; k <= n; k++) {
    CNK[n][k] = CNK[n - 1][k - 1] + CNK[n - 1][k];
  }
}

function getTwist(co: Uint8Array): number {
  let ret = 0;
  for (let i = 0; i < 7; i++) ret = ret * 3 + co[i];
  return ret;
}

function setTwist(co: Uint8Array, twist: number): void {
  let parity = 0;
  for (let i = 6; i >= 0; i--) {
    const v = twist % 3;
    co[i] = v;
    parity += v;
    twist = (twist / 3) | 0;
  }
  co[7] = (3 - (parity % 3)) % 3;
}

function getFlip(eo: Uint8Array): number {
  let ret = 0;
  for (let i = 0; i < 11; i++) ret = (ret << 1) | eo[i];
  return ret;
}

function setFlip(eo: Uint8Array, flip: number): void {
  let parity = 0;
  for (let i = 10; i >= 0; i--) {
    const v = flip & 1;
    eo[i] = v;
    parity ^= v;
    flip >>= 1;
  }
  eo[11] = parity;
}

function getSlice(ep: Uint8Array): number {
  let a = 0;
  let x = 0;
  for (let j = 11; j >= 0; j--) {
    if (ep[j] >= 8) {
      a += CNK[11 - j][x + 1];
      x++;
    }
  }
  return a;
}

function setSlice(ep: Uint8Array, slice: number): void {
  ep.fill(0);
  let x = 4;
  for (let j = 0; j < 12; j++) {
    if (slice >= CNK[11 - j][x]) {
      slice -= CNK[11 - j][x];
      ep[j] = 8 + (4 - x);
      x--;
    }
  }
  let e = 0;
  for (let j = 0; j < 12; j++) {
    if (ep[j] === 0) ep[j] = e++;
  }
}

function getPermCoord(arr: Uint8Array, offset: number, len: number): number {
  let idx = 0;
  for (let i = len - 1; i > 0; i--) {
    let s = 0;
    for (let j = i - 1; j >= 0; j--) {
      if (arr[offset + j] > arr[offset + i]) s++;
    }
    idx = (idx + s) * i;
  }
  return idx;
}

function setPermCoord(
  arr: Uint8Array,
  arrOffset: number,
  valOffset: number,
  len: number,
  idx: number
): void {
  const vals: number[] = [];
  for (let i = 0; i < len; i++) vals.push(valOffset + i);
  const factors = new Uint8Array(len);
  for (let i = 1; i < len; i++) {
    factors[i] = idx % (i + 1);
    idx = (idx / (i + 1)) | 0;
  }
  for (let i = len - 1; i >= 0; i--) {
    const pos = i - factors[i];
    arr[arrOffset + i] = vals[pos];
    vals.splice(pos, 1);
  }
}

const tmpSlice4 = new Uint8Array(4);
function getSliceSorted(ep: Uint8Array): number {
  let a = 0;
  let x = 0;
  for (let j = 11; j >= 0; j--) {
    if (ep[j] >= 8) {
      a += CNK[11 - j][x + 1];
      x++;
    }
  }
  let k = 0;
  for (let j = 0; j < 12; j++) {
    if (ep[j] >= 8) tmpSlice4[k++] = ep[j];
  }
  return a * 24 + getPermCoord(tmpSlice4, 0, 4);
}

function setSliceSorted(ep: Uint8Array, ss: number): void {
  let slice = (ss / 24) | 0;
  const perm = ss - slice * 24;
  setPermCoord(tmpSlice4, 0, 8, 4, perm);
  ep.fill(0);
  let x = 4;
  let k = 0;
  for (let j = 0; j < 12; j++) {
    if (slice >= CNK[11 - j][x]) {
      slice -= CNK[11 - j][x];
      ep[j] = tmpSlice4[k++];
      x--;
    }
  }
  let e = 0;
  for (let j = 0; j < 12; j++) {
    if (ep[j] === 0) ep[j] = e++;
  }
}

function getComb4of8(arr: Uint8Array): number {
  let a = 0;
  let x = 0;
  for (let j = 7; j >= 0; j--) {
    if (arr[j] >= 4) {
      a += CNK[7 - j][x + 1];
      x++;
    }
  }
  return a;
}

// ============================================================================
// 4. Move Tables、对称约简表与强剪枝表构建
// ============================================================================

const twistMove = new Uint16Array(N_TWIST * 18);
const flipMove = new Uint16Array(N_FLIP * 18);
const sliceMove = new Uint16Array(N_SLICE * 18);
const sliceSortedMove = new Uint16Array(N_SLICE_SORTED * 18);
const cpMove18 = new Uint16Array(N_CP * 18);
const cpMove10 = new Uint16Array(N_CP * 10);
const udepMove = new Uint16Array(N_UDEP * 10);
const slicepMove = new Uint16Array(N_SLICEP * 10);

const uEdgeMaskOfUdep = new Uint8Array(N_UDEP);
const uCornerMaskOfCp = new Uint8Array(N_CP);
const uEdgeMaskMove = new Uint16Array(N_MASK * 10);
const uCornerMaskMove = new Uint16Array(N_MASK * 10);

// D4h 对称表与 FlipSlice × Twist 4-bit 紧缩剪枝表（~70.45 MB）
const invSym = new Uint8Array(16);
const twistSym = new Uint16Array(N_TWIST * 16);
const flipPureSym = new Uint16Array(N_FLIP * 16);
const sliceSym = new Uint16Array(N_SLICE * 16);
const sliceFlipXor = new Uint16Array(N_SLICE * 16);

const fsRawToClassSym = new Uint32Array(N_FLIPSLICE);
const fsClassToRaw = new Int32Array(N_FS_CLASS);
const fsClassSelfSym = new Uint16Array(N_FS_CLASS);
const fsTwistPrun = new Uint8Array(Math.ceil((N_FS_CLASS * N_TWIST) / 2));

// Phase 2 四张剪枝表
const slicepCpPrun = new Uint8Array(N_SLICEP * N_CP);
const slicepUdepPrun = new Uint8Array(N_SLICEP * N_UDEP);
const uEdgeMaskCpPrun = new Uint8Array(N_MASK * N_CP);
const uCornerMaskUdepPrun = new Uint8Array(N_MASK * N_UDEP);

function getFsTwistPrun(idx: number): number {
  return (fsTwistPrun[idx >>> 1] >>> ((idx & 1) << 2)) & 15;
}

function setFsTwistPrun(idx: number, val: number): void {
  const b = idx >>> 1;
  if (idx & 1) {
    fsTwistPrun[b] = (fsTwistPrun[b] & 0x0f) | (val << 4);
  } else {
    fsTwistPrun[b] = (fsTwistPrun[b] & 0xf0) | val;
  }
}

function buildSymmetryAndP1Prun(): void {
  // 1. 计算 16 个 D4h 对称元的逆元
  let testCube = createSolvedCube();
  for (const m of [0, 3, 7, 11, 14]) {
    testCube = multiplyCube(testCube, MOVE_CUBES[m]);
  }
  for (let s = 0; s < 16; s++) {
    const img = applyD4hSym(testCube, s);
    let found = -1;
    for (let s2 = 0; s2 < 16; s2++) {
      if (cubesEqual(applyD4hSym(img, s2), testCube)) {
        found = s2;
        break;
      }
    }
    if (found === -1) throw new Error(`Failed to find inverse for sym ${s}`);
    invSym[s] = found;
  }

  // 2. twist 在 3 个生成元下的作用 -> 组合出全部 16 对称
  const tU4 = new Uint16Array(N_TWIST);
  const tF2 = new Uint16Array(N_TWIST);
  const tLR2 = new Uint16Array(N_TWIST);
  const c = createSolvedCube();
  for (let t = 0; t < N_TWIST; t++) {
    setTwist(c.co, t);
    tU4[t] = getTwist(conjByRotation(c, SYM_ROT_U4).co);
    tF2[t] = getTwist(conjByRotation(c, SYM_ROT_F2).co);
    tLR2[t] = getTwist(conjByLR2(c).co);
  }
  for (let t = 0; t < N_TWIST; t++) {
    for (let s = 0; s < 16; s++) {
      let cur = t;
      const u4 = s >>> 2;
      for (let k = 0; k < u4; k++) cur = tU4[cur];
      if (s & 2) cur = tF2[cur];
      if (s & 1) cur = tLR2[cur];
      twistSym[(t << 4) | s] = cur;
    }
  }

  // 3. flip（在 slice=0 处）在 3 个生成元下的纯置换作用
  const fU4 = new Uint16Array(N_FLIP);
  const fF2 = new Uint16Array(N_FLIP);
  const fLR2 = new Uint16Array(N_FLIP);
  const cf = createSolvedCube();
  for (let fl = 0; fl < N_FLIP; fl++) {
    setFlip(cf.eo, fl);
    fU4[fl] = getFlip(conjByRotation(cf, SYM_ROT_U4).eo);
    fF2[fl] = getFlip(conjByRotation(cf, SYM_ROT_F2).eo);
    fLR2[fl] = getFlip(conjByLR2(cf).eo);
  }
  for (let fl = 0; fl < N_FLIP; fl++) {
    for (let s = 0; s < 16; s++) {
      let cur = fl;
      const u4 = s >>> 2;
      for (let k = 0; k < u4; k++) cur = fU4[cur];
      if (s & 2) cur = fF2[cur];
      if (s & 1) cur = fLR2[cur];
      flipPureSym[(fl << 4) | s] = cur;
    }
  }

  // 4. slice 与 slice 引发的 flip XOR 掩码
  const slU4 = new Uint16Array(N_SLICE);
  const slF2 = new Uint16Array(N_SLICE);
  const slLR2 = new Uint16Array(N_SLICE);
  const slXorU4 = new Uint16Array(N_SLICE);
  const slXorF2 = new Uint16Array(N_SLICE);
  const slXorLR2 = new Uint16Array(N_SLICE);
  const cs = createSolvedCube();
  for (let sl = 0; sl < N_SLICE; sl++) {
    setSlice(cs.ep, sl);
    const cu = conjByRotation(cs, SYM_ROT_U4);
    const cf2 = conjByRotation(cs, SYM_ROT_F2);
    const clr = conjByLR2(cs);
    slU4[sl] = getSlice(cu.ep);
    slXorU4[sl] = getFlip(cu.eo);
    slF2[sl] = getSlice(cf2.ep);
    slXorF2[sl] = getFlip(cf2.eo);
    slLR2[sl] = getSlice(clr.ep);
    slXorLR2[sl] = getFlip(clr.eo);
  }
  for (let sl = 0; sl < N_SLICE; sl++) {
    for (let s = 0; s < 16; s++) {
      let curSl = sl;
      let curFl = 0;
      const u4 = s >>> 2;
      for (let k = 0; k < u4; k++) {
        curFl = fU4[curFl] ^ slXorU4[curSl];
        curSl = slU4[curSl];
      }
      if (s & 2) {
        curFl = fF2[curFl] ^ slXorF2[curSl];
        curSl = slF2[curSl];
      }
      if (s & 1) {
        curFl = fLR2[curFl] ^ slXorLR2[curSl];
        curSl = slLR2[curSl];
      }
      sliceSym[(sl << 4) | s] = curSl;
      sliceFlipXor[(sl << 4) | s] = curFl;
    }
  }

  // 启动自检：验证对称坐标变换与直接 CubieCube 共轭完全一致
  {
    const sl0 = getSlice(testCube.ep);
    const fl0 = getFlip(testCube.eo);
    const tw0 = getTwist(testCube.co);
    for (let s = 0; s < 16; s++) {
      const img = applyD4hSym(testCube, s);
      const sl1 = sliceSym[(sl0 << 4) | s];
      const fl1 = flipPureSym[(fl0 << 4) | s] ^ sliceFlipXor[(sl0 << 4) | s];
      const tw1 = twistSym[(tw0 << 4) | s];
      if (sl1 !== getSlice(img.ep) || fl1 !== getFlip(img.eo) || tw1 !== getTwist(img.co)) {
        throw new Error(`Symmetry self-check failed at sym=${s}`);
      }
    }
  }

  // 5. 构建 FlipSlice 的 64,430 个对称等价类
  fsRawToClassSym.fill(0xffffffff);
  let numClasses = 0;
  for (let raw = 0; raw < N_FLIPSLICE; raw++) {
    if (fsRawToClassSym[raw] !== 0xffffffff) continue;
    const cls = numClasses++;
    fsClassToRaw[cls] = raw;
    const sl = raw >>> 11;
    const fl = raw & 2047;
    const slBase = sl << 4;
    const flBase = fl << 4;
    let selfSym = 0;
    for (let s = 0; s < 16; s++) {
      const nsl = sliceSym[slBase | s];
      const nfl = flipPureSym[flBase | s] ^ sliceFlipXor[slBase | s];
      const raw2 = (nsl << 11) | nfl;
      if (raw2 === raw) {
        selfSym |= 1 << s;
      }
      if (fsRawToClassSym[raw2] === 0xffffffff) {
        // 存储 invSym[s]：将 raw2 映射回代表元 raw 所需的对称元
        fsRawToClassSym[raw2] = (cls << 4) | invSym[s];
      }
    }
    fsClassSelfSym[cls] = selfSym;
  }
  if (numClasses !== N_FS_CLASS) {
    throw new Error(`Unexpected FlipSlice class count: ${numClasses}`);
  }

  // 6. 前向 BFS 填充 FlipSlice × Twist 至精确深度 8（其余 93.9% 状态置为下界 9）
  fsTwistPrun.fill(0x99);
  const queue = new Int32Array(1_200_000);
  let head = 0;
  let tail = 0;
  setFsTwistPrun(0, 0);
  queue[tail++] = 0;

  while (head < tail) {
    const idx = queue[head++];
    const d = getFsTwistPrun(idx);
    const nd = d + 1;
    const cIdx = (idx / N_TWIST) | 0;
    const t = idx - cIdx * N_TWIST;
    const raw = fsClassToRaw[cIdx];
    const sl = raw >>> 11;
    const fl = raw & 2047;

    const baseSl = sl * 18;
    const baseFl = fl * 18;
    const baseT = t * 18;

    for (let m = 0; m < 18; m++) {
      const nsl = sliceMove[baseSl + m];
      const nfl = flipMove[baseFl + m];
      const nt = twistMove[baseT + m];
      const packed = fsRawToClassSym[(nsl << 11) | nfl];
      const nc = packed >>> 4;
      const sInv = packed & 15;
      const nct = twistSym[(nt << 4) | sInv];
      const nIdx = nc * N_TWIST + nct;

      if (getFsTwistPrun(nIdx) === 9) {
        setFsTwistPrun(nIdx, nd);
        if (nd < 8) queue[tail++] = nIdx;
        const selfSym = fsClassSelfSym[nc];
        if (selfSym !== 1) {
          const nctBase = nct << 4;
          for (let h = 1; h < 16; h++) {
            if ((selfSym & (1 << h)) !== 0) {
              const ht = twistSym[nctBase | h];
              const hIdx = nc * N_TWIST + ht;
              if (getFsTwistPrun(hIdx) === 9) {
                setFsTwistPrun(hIdx, nd);
                if (nd < 8) queue[tail++] = hIdx;
              }
            }
          }
        }
      }
    }
  }
}

function buildBfsPrun(
  table: Uint8Array,
  n2: number,
  nMoves: number,
  move1: Uint16Array,
  move2: Uint16Array,
  queue: Int32Array
): void {
  table.fill(255);
  let head = 0;
  let tail = 0;
  table[0] = 0;
  queue[tail++] = 0;

  while (head < tail) {
    const idx = queue[head++];
    const d = table[idx] + 1;
    const c1 = (idx / n2) | 0;
    const c2 = idx - c1 * n2;
    const base1 = c1 * nMoves;
    const base2 = c2 * nMoves;
    for (let m = 0; m < nMoves; m++) {
      const nIdx = move1[base1 + m] * n2 + move2[base2 + m];
      if (table[nIdx] === 255) {
        table[nIdx] = d;
        queue[tail++] = nIdx;
      }
    }
  }
}

function buildTables(): void {
  const c = createSolvedCube();

  for (let i = 0; i < N_TWIST; i++) {
    setTwist(c.co, i);
    for (let m = 0; m < 18; m++) {
      twistMove[i * 18 + m] = getTwist(multiplyCube(c, MOVE_CUBES[m]).co);
    }
  }

  for (let i = 0; i < N_FLIP; i++) {
    setFlip(c.eo, i);
    for (let m = 0; m < 18; m++) {
      flipMove[i * 18 + m] = getFlip(multiplyCube(c, MOVE_CUBES[m]).eo);
    }
  }

  for (let i = 0; i < N_SLICE; i++) {
    setSlice(c.ep, i);
    for (let m = 0; m < 18; m++) {
      sliceMove[i * 18 + m] = getSlice(multiplyCube(c, MOVE_CUBES[m]).ep);
    }
  }

  const tmpEp12 = new Uint8Array(12);
  for (let i = 0; i < N_SLICE_SORTED; i++) {
    setSliceSorted(c.ep, i);
    for (let m = 0; m < 18; m++) {
      const mep = MOVE_CUBES[m].ep;
      for (let k = 0; k < 12; k++) tmpEp12[k] = c.ep[mep[k]];
      sliceSortedMove[i * 18 + m] = getSliceSorted(tmpEp12);
    }
  }

  const tmpCp = new Uint8Array(8);
  const cornerMaskSeen = new Uint8Array(N_MASK);
  for (let i = 0; i < N_CP; i++) {
    setPermCoord(c.cp, 0, 0, 8, i);
    const cm = getComb4of8(c.cp);
    uCornerMaskOfCp[i] = cm;
    const needMaskMove = cornerMaskSeen[cm] === 0;
    if (needMaskMove) cornerMaskSeen[cm] = 1;

    for (let m = 0; m < 18; m++) {
      const mcp = MOVE_CUBES[m].cp;
      for (let k = 0; k < 8; k++) tmpCp[k] = c.cp[mcp[k]];
      cpMove18[i * 18 + m] = getPermCoord(tmpCp, 0, 8);
    }
    for (let j = 0; j < 10; j++) {
      const p2m = P2_MOVES[j];
      cpMove10[i * 10 + j] = cpMove18[i * 18 + p2m];
      if (needMaskMove) {
        const mcp = MOVE_CUBES[p2m].cp;
        for (let k = 0; k < 8; k++) tmpCp[k] = c.cp[mcp[k]];
        uCornerMaskMove[cm * 10 + j] = getComb4of8(tmpCp);
      }
    }
  }

  const tmpEp8 = new Uint8Array(8);
  const edgeMaskSeen = new Uint8Array(N_MASK);
  for (let i = 0; i < N_UDEP; i++) {
    setPermCoord(c.ep, 0, 0, 8, i);
    const em = getComb4of8(c.ep);
    uEdgeMaskOfUdep[i] = em;
    const needMaskMove = edgeMaskSeen[em] === 0;
    if (needMaskMove) edgeMaskSeen[em] = 1;

    for (let j = 0; j < 10; j++) {
      const mep = MOVE_CUBES[P2_MOVES[j]].ep;
      for (let k = 0; k < 8; k++) tmpEp8[k] = c.ep[mep[k]];
      udepMove[i * 10 + j] = getPermCoord(tmpEp8, 0, 8);
      if (needMaskMove) {
        uEdgeMaskMove[em * 10 + j] = getComb4of8(tmpEp8);
      }
    }
  }

  const tmpSp = new Uint8Array(12);
  for (let i = 0; i < N_SLICEP; i++) {
    setPermCoord(c.ep, 8, 8, 4, i);
    for (let j = 0; j < 10; j++) {
      const mep = MOVE_CUBES[P2_MOVES[j]].ep;
      for (let k = 8; k < 12; k++) tmpSp[k] = c.ep[mep[k]];
      slicepMove[i * 10 + j] = getPermCoord(tmpSp, 8, 4);
    }
  }

  // 构建 Phase 1 对称联合剪枝表
  buildSymmetryAndP1Prun();

  // 构建 Phase 2 四张剪枝表
  const p2Queue = new Int32Array(N_MASK * N_CP);
  buildBfsPrun(slicepCpPrun, N_CP, 10, slicepMove, cpMove10, p2Queue);
  buildBfsPrun(slicepUdepPrun, N_UDEP, 10, slicepMove, udepMove, p2Queue);
  buildBfsPrun(uEdgeMaskCpPrun, N_CP, 10, uEdgeMaskMove, cpMove10, p2Queue);
  buildBfsPrun(uCornerMaskUdepPrun, N_UDEP, 10, uCornerMaskMove, udepMove, p2Queue);
}

// ============================================================================
// 5. 转动序列彻底化简与实测验证
// ============================================================================

function invertMove(m: number): number {
  const face = (m / 3) | 0;
  const pow = m % 3;
  return face * 3 + (2 - pow);
}

function simplifyMoves(moves: number[]): number[] {
  let cur = moves.slice();
  let changed = true;
  while (changed) {
    changed = false;
    const res: number[] = [];
    for (let i = 0; i < cur.length; i++) {
      const m = cur[i];
      if (res.length > 0) {
        const prev = res[res.length - 1];
        const fPrev = (prev / 3) | 0;
        const fCur = (m / 3) | 0;
        if (fPrev === fCur) {
          const sum = ((prev % 3) + 1 + (m % 3) + 1) % 4;
          res.pop();
          if (sum !== 0) res.push(fCur * 3 + (sum - 1));
          changed = true;
          continue;
        }
        // 处理对立面相邻时的规范顺序与合并（如 U D U' -> D）
        if (res.length >= 2 && fPrev % 3 === fCur % 3) {
          const prev2 = res[res.length - 2];
          const fPrev2 = (prev2 / 3) | 0;
          if (fPrev2 === fCur) {
            const sum = ((prev2 % 3) + 1 + (m % 3) + 1) % 4;
            res.splice(res.length - 2, 1);
            if (sum !== 0) res.push(fCur * 3 + (sum - 1));
            changed = true;
            continue;
          }
        }
      }
      res.push(m);
    }
    cur = res;
  }
  return cur;
}

function verifySolution(origCube: CubieCube, moves: number[]): boolean {
  let c = cloneCube(origCube);
  for (let i = 0; i < moves.length; i++) {
    c = multiplyCube(c, MOVE_CUBES[moves[i]]);
  }
  return isSolved(c);
}

// ============================================================================
// 6. 完全确定性的 6 子群可续搜 Two-Phase 求解器
// ============================================================================

// 预生成全部 243 个合法的两步前缀 (m0, m1)，用于 d1 >= 13 的无重复续搜切分
const PREFIX2_M0 = new Uint8Array(243);
const PREFIX2_M1 = new Uint8Array(243);
(() => {
  let k = 0;
  for (let m0 = 0; m0 < 18; m0++) {
    const ax0 = (m0 / 3) | 0;
    for (let m1 = 0; m1 < 18; m1++) {
      const ax1 = (m1 / 3) | 0;
      if (ax1 === ax0) continue;
      if (ax0 >= 3 && ax1 === ax0 - 3) continue;
      PREFIX2_M0[k] = m0;
      PREFIX2_M1[k] = m1;
      k++;
    }
  }
})();

interface OrientationTask {
  rot: CubeRotation;
  inv: boolean;
  cube: CubieCube;
  twist: number;
  flip: number;
  slice: number;
  sliceSorted: number;
  cp: number;
  h0: number;
}

function lookupP1Prun(slice: number, flip: number, twist: number): number {
  const packed = fsRawToClassSym[(slice << 11) | flip];
  const cIdx = packed >>> 4;
  const sInv = packed & 15;
  const ct = twistSym[(twist << 4) | sInv];
  const pIdx = cIdx * N_TWIST + ct;
  return (fsTwistPrun[pIdx >>> 1] >>> ((pIdx & 1) << 2)) & 15;
}

// 全局紧急挂钟刹车状态（正常确定性预算下永不触发）
let emergencyBrake = false;
let emergencyDeadlineMs = 0;
let emergencyCheckCounter = 0;

function checkEmergencyBrake(): boolean {
  if ((++emergencyCheckCounter & 65535) === 0) {
    if (performance.now() >= emergencyDeadlineMs) {
      emergencyBrake = true;
    }
  }
  return emergencyBrake;
}

class DeterministicCubeSolver {
  readonly index: number;
  readonly id: string;
  readonly outPath: string;
  readonly origCube: CubieCube;
  readonly tasks: OrientationTask[];

  bestMoves: number[] | null = null;
  bestLen = 999;
  workSpent = 0;

  // 确定性续搜游标：d1 -> branchIdx -> taskIdx
  // d1 <= 11: branchIdx 仅取 0（整树作为原子单元）
  // d1 === 12: branchIdx 取 0..17（按首步 m0 切分为 18 个原子子树）
  // d1 >= 13: branchIdx 取 0..242（按前两步 (m0, m1) 切分为 243 个原子子树）
  curD1 = 0;
  curBranchIdx = 0;
  curTaskIdx = 0;
  exhausted = false;

  private readonly p1Moves = new Int8Array(32);
  private readonly p2Moves = new Int8Array(32);
  private readonly tmpEp = new Uint8Array(12);

  constructor(index: number, id: string, facelets: Uint8Array, outPath: string) {
    this.index = index;
    this.id = id;
    this.outPath = outPath;
    this.origCube = faceletsToCubie(facelets);
    this.tasks = [];

    if (isSolved(this.origCube)) {
      this.bestMoves = [];
      this.bestLen = 0;
      this.exhausted = true;
      this.writeSolutionToDisk();
      return;
    }

    // 6 个数学独立子群（3 轴向 × 正/逆态）
    for (let r = 0; r < AXIS_ROTATIONS.length; r++) {
      const rot = AXIS_ROTATIONS[r];
      const rf = r === 0 ? facelets : rotateFacelets(facelets, rot);
      const cNorm = faceletsToCubie(rf);
      const cInv = invertCube(cNorm);
      for (const [inv, cube] of [
        [false, cNorm],
        [true, cInv],
      ] as const) {
        const twist = getTwist(cube.co);
        const flip = getFlip(cube.eo);
        const slice = getSlice(cube.ep);
        this.tasks.push({
          rot,
          inv,
          cube,
          twist,
          flip,
          slice,
          sliceSorted: getSliceSorted(cube.ep),
          cp: getPermCoord(cube.cp, 0, 8),
          h0: lookupP1Prun(slice, flip, twist),
        });
      }
    }
  }

  private writeSolutionToDisk(): void {
    if (this.bestMoves === null) return;
    const str = this.bestMoves.map((m) => MOVE_NAMES[m]).join(' ');
    fs.mkdirSync(path.dirname(this.outPath), { recursive: true });
    fs.writeFileSync(this.outPath, str + '\n', 'utf8');
  }

  private recordSolution(task: OrientationTask, d1: number, d2: number): void {
    const raw: number[] = [];
    if (task.inv) {
      for (let i = d2 - 1; i >= 0; i--) raw.push(unrotateMove(invertMove(this.p2Moves[i]), task.rot));
      for (let i = d1 - 1; i >= 0; i--) raw.push(unrotateMove(invertMove(this.p1Moves[i]), task.rot));
    } else {
      for (let i = 0; i < d1; i++) raw.push(unrotateMove(this.p1Moves[i], task.rot));
      for (let i = 0; i < d2; i++) raw.push(unrotateMove(this.p2Moves[i], task.rot));
    }
    const simplified = simplifyMoves(raw);
    if (simplified.length < this.bestLen && verifySolution(this.origCube, simplified)) {
      this.bestLen = simplified.length;
      this.bestMoves = simplified;
      this.writeSolutionToDisk();
    }
  }

  /**
   * 推进一个确定性工作量切片（或在达到 maxTargetD1 时停止）。
   * 返回本切片消耗的确定性 workUnits。
   */
  runDeterministicSlice(workBudget: number, maxTargetD1: number): number {
    if (this.exhausted || emergencyBrake) return 0;

    let sliceWork = 0;
    let p2Work = 0;
    let p2Cap = 0;
    let p2Aborted = false;

    const searchP2 = (
      cp: number,
      udep: number,
      slicep: number,
      depth: number,
      maxDepth: number,
      lastAxis: number,
      isFirstStep: boolean
    ): boolean => {
      const rem = maxDepth - depth;
      if (rem === 0) return cp === 0 && udep === 0 && slicep === 0;

      sliceWork += 2;
      p2Work += 2;
      if (p2Work > p2Cap && this.bestMoves !== null) {
        p2Aborted = true;
        return false;
      }
      if (checkEmergencyBrake()) return false;

      const baseCp = cp * 10;
      const baseUd = udep * 10;
      const baseSp = slicep * 10;

      if (rem === 1) {
        for (let j = 0; j < 10; j++) {
          const axis = P2_MOVE_AXIS[j];
          if (axis === lastAxis) continue;
          if (!isFirstStep && lastAxis >= 3 && axis === lastAxis - 3) continue;
          if (cpMove10[baseCp + j] !== 0) continue;
          if (slicepMove[baseSp + j] !== 0) continue;
          if (udepMove[baseUd + j] !== 0) continue;
          this.p2Moves[depth] = P2_MOVES[j];
          return true;
        }
        return false;
      }

      for (let j = 0; j < 10; j++) {
        const axis = P2_MOVE_AXIS[j];
        if (axis === lastAxis) continue;
        if (!isFirstStep && lastAxis >= 3 && axis === lastAxis - 3) continue;

        const ncp = cpMove10[baseCp + j];
        const nsp = slicepMove[baseSp + j];
        if (slicepCpPrun[nsp * N_CP + ncp] >= rem) continue;

        const nud = udepMove[baseUd + j];
        if (slicepUdepPrun[nsp * N_UDEP + nud] >= rem) continue;
        if (uEdgeMaskCpPrun[uEdgeMaskOfUdep[nud] * N_CP + ncp] >= rem) continue;
        if (uCornerMaskUdepPrun[uCornerMaskOfCp[ncp] * N_UDEP + nud] >= rem) continue;

        this.p2Moves[depth] = P2_MOVES[j];
        if (searchP2(ncp, nud, nsp, depth + 1, maxDepth, axis, false)) {
          return true;
        }
        if (p2Aborted || emergencyBrake) return false;
      }
      return false;
    };

    const onPhase1Leaf = (task: OrientationTask, d1: number, lastAxis: number): void => {
      sliceWork += 2;
      let cp = task.cp;
      let ss = task.sliceSorted;
      for (let i = 0; i < d1; i++) {
        const m = this.p1Moves[i];
        cp = cpMove18[cp * 18 + m];
        ss = sliceSortedMove[ss * 18 + m];
      }
      const slicep = ss;
      const hCp = slicepCpPrun[slicep * N_CP + cp];
      if (d1 + hCp >= this.bestLen) return;

      sliceWork += 4;
      const tmpEp = this.tmpEp;
      tmpEp.set(task.cube.ep);
      for (let i = 0; i < d1; i++) {
        const mep = MOVE_CUBES[this.p1Moves[i]].ep;
        const n0 = tmpEp[mep[0]], n1 = tmpEp[mep[1]], n2 = tmpEp[mep[2]], n3 = tmpEp[mep[3]];
        const n4 = tmpEp[mep[4]], n5 = tmpEp[mep[5]], n6 = tmpEp[mep[6]], n7 = tmpEp[mep[7]];
        const n8 = tmpEp[mep[8]], n9 = tmpEp[mep[9]], n10 = tmpEp[mep[10]], n11 = tmpEp[mep[11]];
        tmpEp[0] = n0; tmpEp[1] = n1; tmpEp[2] = n2; tmpEp[3] = n3;
        tmpEp[4] = n4; tmpEp[5] = n5; tmpEp[6] = n6; tmpEp[7] = n7;
        tmpEp[8] = n8; tmpEp[9] = n9; tmpEp[10] = n10; tmpEp[11] = n11;
      }

      const udep = getPermCoord(tmpEp, 0, 8);
      let h2 = hCp;
      const hUd = slicepUdepPrun[slicep * N_UDEP + udep];
      if (hUd > h2) h2 = hUd;
      const hEc = uEdgeMaskCpPrun[uEdgeMaskOfUdep[udep] * N_CP + cp];
      if (hEc > h2) h2 = hEc;
      const hCu = uCornerMaskUdepPrun[uCornerMaskOfCp[cp] * N_UDEP + udep];
      if (hCu > h2) h2 = hCu;

      if (d1 + h2 >= this.bestLen) return;

      // 确定性 Phase-2 深度上限与单叶工作量上限
      const hardD2Cap = this.bestMoves === null ? 14 : d1 <= 9 ? 12 : 11;
      const maxD2 = Math.min(this.bestLen - 1 - d1, hardD2Cap);
      p2Work = 0;
      p2Cap = this.bestMoves === null ? 4_000_000 : 180_000;
      p2Aborted = false;

      for (let d2 = h2; d2 <= maxD2; d2++) {
        if (d1 + d2 >= this.bestLen) return;
        if (searchP2(cp, udep, slicep, 0, d2, lastAxis, true)) {
          this.recordSolution(task, d1, d2);
          return;
        }
        if (p2Aborted || emergencyBrake) return;
      }
    };

    const searchP1 = (
      task: OrientationTask,
      twist: number,
      flip: number,
      slice: number,
      depth: number,
      maxDepth: number,
      lastAxis: number
    ): void => {
      if (checkEmergencyBrake()) return;

      const rem = maxDepth - depth;
      const baseTwist = twist * 18;
      const baseFlip = flip * 18;
      const baseSlice = slice * 18;

      // 最后一步仅枚举 8 个非 G1 转动，首判 twist===0 极速剪枝
      if (rem === 1) {
        for (let k = 0; k < 8; k++) {
          const axis = NON_G1_AXIS[k];
          if (axis === lastAxis) continue;
          if (lastAxis >= 3 && axis === lastAxis - 3) continue;
          const m = NON_G1_MOVES[k];
          if (twistMove[baseTwist + m] !== 0) continue;
          if (flipMove[baseFlip + m] !== 0) continue;
          if (sliceMove[baseSlice + m] !== 0) continue;

          this.p1Moves[depth] = m;
          onPhase1Leaf(task, maxDepth, axis);
          if (emergencyBrake || maxDepth >= this.bestLen) return;
        }
        return;
      }

      // rem >= 10 时，因剪枝表上界为 9，无需访问 70.5 MB 大表
      if (rem >= 10) {
        for (let m = 0; m < 18; m++) {
          const axis = (m / 3) | 0;
          if (axis === lastAxis) continue;
          if (lastAxis >= 3 && axis === lastAxis - 3) continue;

          const nt = twistMove[baseTwist + m];
          const nf = flipMove[baseFlip + m];
          const ns = sliceMove[baseSlice + m];
          if (nt === 0 && nf === 0 && ns === 0) continue;

          this.p1Moves[depth] = m;
          searchP1(task, nt, nf, ns, depth + 1, maxDepth, axis);
          if (emergencyBrake || maxDepth >= this.bestLen) return;
        }
        return;
      }

      // 2 <= rem <= 9：使用 FlipSlice × Twist 联合剪枝表
      for (let m = 0; m < 18; m++) {
        const axis = (m / 3) | 0;
        if (axis === lastAxis) continue;
        if (lastAxis >= 3 && axis === lastAxis - 3) continue;

        sliceWork++;
        const nt = twistMove[baseTwist + m];
        const nf = flipMove[baseFlip + m];
        const ns = sliceMove[baseSlice + m];

        const packed = fsRawToClassSym[(ns << 11) | nf];
        const cIdx = packed >>> 4;
        const sInv = packed & 15;
        const ct = twistSym[(nt << 4) | sInv];
        const pIdx = cIdx * N_TWIST + ct;
        const prun = (fsTwistPrun[pIdx >>> 1] >>> ((pIdx & 1) << 2)) & 15;
        if (prun >= rem || prun === 0) continue;

        this.p1Moves[depth] = m;
        searchP1(task, nt, nf, ns, depth + 1, maxDepth, axis);
        if (emergencyBrake || maxDepth >= this.bestLen) return;
      }
    };

    const runAtomicUnit = (d1: number, branchIdx: number, taskIdx: number): void => {
      const task = this.tasks[taskIdx];
      if (d1 >= this.bestLen || task.h0 > d1) return;

      if (d1 === 0) {
        if (task.twist === 0 && task.flip === 0 && task.slice === 0) {
          onPhase1Leaf(task, 0, -1);
        }
        return;
      }

      if (d1 <= 11) {
        searchP1(task, task.twist, task.flip, task.slice, 0, d1, -1);
        return;
      }

      if (d1 === 12) {
        const m0 = branchIdx;
        const t1 = twistMove[task.twist * 18 + m0];
        const f1 = flipMove[task.flip * 18 + m0];
        const s1 = sliceMove[task.slice * 18 + m0];
        if (t1 === 0 && f1 === 0 && s1 === 0) return;
        this.p1Moves[0] = m0;
        searchP1(task, t1, f1, s1, 1, 12, (m0 / 3) | 0);
        return;
      }

      // d1 >= 13：按预生成的 243 个 (m0, m1) 前缀展开
      const m0 = PREFIX2_M0[branchIdx];
      const m1 = PREFIX2_M1[branchIdx];
      const t1 = twistMove[task.twist * 18 + m0];
      const f1 = flipMove[task.flip * 18 + m0];
      const s1 = sliceMove[task.slice * 18 + m0];
      if (t1 === 0 && f1 === 0 && s1 === 0) return;
      const t2 = twistMove[t1 * 18 + m1];
      const f2 = flipMove[f1 * 18 + m1];
      const s2 = sliceMove[s1 * 18 + m1];
      if (t2 === 0 && f2 === 0 && s2 === 0) return;
      this.p1Moves[0] = m0;
      this.p1Moves[1] = m1;
      searchP1(task, t2, f2, s2, 2, d1, (m1 / 3) | 0);
    };

    const MAX_OVERALL_D1 = 14;
    const targetCap = Math.min(maxTargetD1, MAX_OVERALL_D1);

    while (this.curD1 <= targetCap && this.curD1 < this.bestLen && !emergencyBrake) {
      const totalBranches = this.curD1 <= 11 ? 1 : this.curD1 === 12 ? 18 : 243;

      while (this.curBranchIdx < totalBranches && !emergencyBrake) {
        while (this.curTaskIdx < 6 && !emergencyBrake) {
          if (this.curD1 >= this.bestLen) break;
          runAtomicUnit(this.curD1, this.curBranchIdx, this.curTaskIdx);
          if (emergencyBrake) break;
          this.curTaskIdx++;

          // 严格在原子单元边界检查确定性预算，确保 100% 可复现
          if (this.bestMoves !== null && sliceWork >= workBudget) {
            if (this.curTaskIdx >= 6) {
              this.curTaskIdx = 0;
              this.curBranchIdx++;
              if (this.curBranchIdx >= totalBranches) {
                this.curBranchIdx = 0;
                this.curD1++;
              }
            }
            this.workSpent += sliceWork;
            return sliceWork;
          }
        }
        if (emergencyBrake || this.curD1 >= this.bestLen) break;
        this.curTaskIdx = 0;
        this.curBranchIdx++;
      }

      if (emergencyBrake) break;
      this.curTaskIdx = 0;
      this.curBranchIdx = 0;
      this.curD1++;
    }

    if (this.curD1 > MAX_OVERALL_D1 || this.curD1 >= this.bestLen) {
      this.exhausted = true;
    }

    this.workSpent += sliceWork;
    return sliceWork;
  }
}

// ============================================================================
// 7. 主入口：完全确定性多轮自适应调度 + 紧急挂钟刹车
// ============================================================================

function main(): void {
  const startTime = performance.now();
  // 紧急刹车阈值：57.5 秒（正常确定性总预算 ~25–42 秒内结束，不会触发此刹车）
  emergencyDeadlineMs = startTime + 57_500;

  const inputDir = process.env.MAKEFUN_INPUT_DIR || '/input';
  const outputDir = process.env.MAKEFUN_OUTPUT_DIR || '/output';

  buildTables();

  const solvers: DeterministicCubeSolver[] = [];
  for (let i = 1; i <= 10; i++) {
    const id = `i${String(i).padStart(3, '0')}`;
    const inPath = path.join(inputDir, id, 'cube.txt');
    if (!fs.existsSync(inPath)) continue;
    const rawStr = fs.readFileSync(inPath, 'utf8');
    const facelets = parseFaceletString(rawStr);
    const outPath = path.join(outputDir, id, 'solution.txt');
    solvers.push(new DeterministicCubeSolver(i, id, facelets, outPath));
  }

  // 全局确定性工作量总预算（严格按 workUnits 计数，与挂钟时间完全解耦）
  const GLOBAL_WORK_BUDGET = 210_000_000;
  let globalWorkUsed = 0;

  // 第 1 轮：全部 10 题完整穷尽 d1 = 0..11（约 12M 工作单元，~2 秒内全部验证落盘）
  for (let i = 0; i < solvers.length && !emergencyBrake; i++) {
    globalWorkUsed += solvers[i].runDeterministicSlice(8_000_000, 11);
  }

  // 第 2 轮：对所有仍 >15 步的题目完整穷尽 d1 = 12（约 65M 工作单元，~10 秒）
  for (let i = 0; i < solvers.length && !emergencyBrake; i++) {
    if (solvers[i].exhausted || solvers[i].bestLen <= 15) continue;
    if (globalWorkUsed >= GLOBAL_WORK_BUDGET) break;
    globalWorkUsed += solvers[i].runDeterministicSlice(16_000_000, 12);
  }

  // 第 3+ 轮：确定性弱题倾斜回访，将剩余 ~130M 工作单元集中压向最弱题的 d1 = 13..14
  while (globalWorkUsed < GLOBAL_WORK_BUDGET && !emergencyBrake) {
    let target: DeterministicCubeSolver | null = null;
    let bestPriority = -1e15;

    for (let i = 0; i < solvers.length; i++) {
      const s = solvers[i];
      if (s.exhausted || s.bestLen <= 14) continue;
      // 步数越长优先级越高，按已消耗确定性工作量对数衰减，彻底避免单题饿死其他弱题
      const priority = s.bestLen * 1000 - Math.floor(Math.log2(1 + s.workSpent / 4_000_000) * 900);
      if (
        priority > bestPriority ||
        (priority === bestPriority &&
          target !== null &&
          (s.workSpent < target.workSpent ||
            (s.workSpent === target.workSpent && s.index < target.index)))
      ) {
        bestPriority = priority;
        target = s;
      }
    }

    if (target === null) break;

    const remainingBudget = GLOBAL_WORK_BUDGET - globalWorkUsed;
    const sliceBudget = Math.min(4_000_000, remainingBudget);
    const spent = target.runDeterministicSlice(sliceBudget, 14);
    globalWorkUsed += spent;
    if (spent === 0) break;
  }
}

main();