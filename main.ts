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
]         ;

const MOVE_AXIS = new Uint8Array([
  0, 0, 0, 1, 1, 1, 2, 2, 2, 3, 3, 3, 4, 4, 4, 5, 5, 5,
]);

const IS_HALF_TURN = new Uint8Array([
  0, 1, 0, 0, 1, 0, 0, 1, 0, 0, 1, 0, 0, 1, 0, 0, 1, 0,
]);

// Phase 2 允许的 10 个转动: U, U2, U', R2, F2, D, D2, D', L2, B2
const P2_MOVES = [0, 1, 2, 4, 7, 9, 10, 11, 13, 16];
const P2_MOVE_AXIS = [0, 0, 0, 1, 2, 3, 3, 3, 4, 5];

// 非 G1 的 8 个转动: R, R', F, F', L, L', B, B'
const NON_G1_MOVES = new Uint8Array([3, 5, 6, 8, 12, 14, 15, 17]);

// 预计算每个 lastAxis (-1..5) 允许的下一步转动集合
const NEXT_MOVES               = [];
const NEXT_NON_G1_MOVES               = [];
const NEXT_QT_MOVES               = [];
const NEXT_HT_MOVES               = [];
const PREV_B_MOVES               = [];
const PREV_B0_MOVES               = [];

for (let la = -1; la <= 5; la++) {
  const all           = [];
  const qt           = [];
  const ht           = [];
  for (let m = 0; m < 18; m++) {
    const ax = MOVE_AXIS[m];
    if (ax === la) continue;
    if (la >= 3 && ax === la - 3) continue;
    all.push(m);
    if (IS_HALF_TURN[m]) ht.push(m);
    else qt.push(m);
  }
  NEXT_MOVES.push(new Uint8Array(all));
  NEXT_QT_MOVES.push(new Uint8Array(qt));
  NEXT_HT_MOVES.push(new Uint8Array(ht));

  const ng1           = [];
  for (let k = 0; k < NON_G1_MOVES.length; k++) {
    const m = NON_G1_MOVES[k];
    const ax = MOVE_AXIS[m];
    if (ax === la) continue;
    if (la >= 3 && ax === la - 3) continue;
    ng1.push(m);
  }
  NEXT_NON_G1_MOVES.push(new Uint8Array(ng1));

  // 反向构造 B 时，给定后继轴 na = la，前置的转动 m 需满足规范顺序（无 D->U, L->R, B->F）
  const prevB           = [];
  for (let m = 0; m < 18; m++) {
    const ax = MOVE_AXIS[m];
    if (ax === la) continue;
    if (la >= 0 && ax >= 3 && la === ax - 3) continue;
    prevB.push(m);
  }
  PREV_B_MOVES.push(new Uint8Array(prevB));
}

for (let nextMove = 0; nextMove < 18; nextMove++) {
  const na = MOVE_AXIS[nextMove];
  const isHalfTurn = nextMove % 3 === 1;
  const list           = [];
  for (let k = 0; k < NON_G1_MOVES.length; k++) {
    const m = NON_G1_MOVES[k];
    const ax = MOVE_AXIS[m];
    if (ax === na) continue;
    if (ax >= 3 && na === ax - 3) continue;
    // 若 b1 是 b0 对立面半转，则 b1 可吸收进 G1 块，已在 b-1 覆盖
    if (isHalfTurn && ax % 3 === na % 3) continue;
    list.push(m);
  }
  PREV_B0_MOVES.push(new Uint8Array(list));
}

const CORNER_FACELETS             = [
  [8, 9, 20],   // 0: URF
  [6, 18, 38],  // 1: UFL
  [0, 36, 47],  // 2: ULB
  [2, 45, 11],  // 3: UBR
  [29, 26, 15], // 4: DFR
  [27, 44, 24], // 5: DLF
  [33, 53, 42], // 6: DBL
  [35, 17, 51], // 7: DRB
];

const CORNER_COLORS             = [
  [0, 1, 2],
  [0, 2, 4],
  [0, 4, 5],
  [0, 5, 1],
  [3, 2, 1],
  [3, 4, 2],
  [3, 5, 4],
  [3, 1, 5],
];

const EDGE_FACELETS             = [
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

const EDGE_COLORS             = [
  [0, 1], [0, 2], [0, 4], [0, 5],
  [3, 1], [3, 2], [3, 4], [3, 5],
  [2, 1], [2, 4], [5, 4], [5, 1],
];

                     
                 
                 
                 
                 
 

function createSolvedCube()            {
  return {
    cp: new Uint8Array([0, 1, 2, 3, 4, 5, 6, 7]),
    co: new Uint8Array(8),
    ep: new Uint8Array([0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11]),
    eo: new Uint8Array(12),
  };
}

function cloneCube(c           )            {
  return {
    cp: new Uint8Array(c.cp),
    co: new Uint8Array(c.co),
    ep: new Uint8Array(c.ep),
    eo: new Uint8Array(c.eo),
  };
}

function cubesEqual(a           , b           )          {
  for (let i = 0; i < 8; i++) {
    if (a.cp[i] !== b.cp[i] || a.co[i] !== b.co[i]) return false;
  }
  for (let i = 0; i < 12; i++) {
    if (a.ep[i] !== b.ep[i] || a.eo[i] !== b.eo[i]) return false;
  }
  return true;
}

function multiplyCube(a           , b           )            {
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

function leftMultiplyMoveInto(moveIdx        , src           , dst           )       {
  const m = MOVE_CUBES[moveIdx];
  const mcp = m.cp;
  const mco = m.co;
  const mep = m.ep;
  const meo = m.eo;
  const scp = src.cp;
  const sco = src.co;
  const sep = src.ep;
  const seo = src.eo;
  const dcp = dst.cp;
  const dco = dst.co;
  const dep = dst.ep;
  const deo = dst.eo;

  for (let i = 0; i < 8; i++) {
    const p = scp[i];
    dcp[i] = mcp[p];
    let o = mco[p] + sco[i];
    if (o >= 3) o -= 3;
    dco[i] = o;
  }
  for (let i = 0; i < 12; i++) {
    const p = sep[i];
    dep[i] = mep[p];
    deo[i] = meo[p] ^ seo[i];
  }
}

function invertCube(c           )            {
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

function isSolved(c           )          {
  for (let i = 0; i < 8; i++) {
    if (c.cp[i] !== i || c.co[i] !== 0) return false;
  }
  for (let i = 0; i < 12; i++) {
    if (c.ep[i] !== i || c.eo[i] !== 0) return false;
  }
  return true;
}

const BASIC_MOVES              = [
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

const MOVE_CUBES              = [];
for (let f = 0; f < 6; f++) {
  const m1 = BASIC_MOVES[f];
  const m2 = multiplyCube(m1, m1);
  const m3 = multiplyCube(m2, m1);
  MOVE_CUBES.push(m1, m2, m3);
}

// ============================================================================
// 2. 三轴（UD / RL / FB）同构映射与 D4h 16 重对称群
// ============================================================================

                        
                    
                       
                          
 

function buildFaceletPermFromFaceMap(faceMap          )             {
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

function makeRotation(faceMap          )               {
  const invFaceMap = new Array(6);
  for (let i = 0; i < 6; i++) invFaceMap[faceMap[i]] = i;
  return {
    faceMap,
    invFaceMap,
    faceletPerm: buildFaceletPermFromFaceMap(faceMap),
  };
}

// 3 个独立子群轴向：UD 轴、RL 轴、FB 轴
const AXIS_ROTATIONS                 = [
  makeRotation([0, 1, 2, 3, 4, 5]), // 0: UD
  makeRotation([1, 2, 0, 4, 5, 3]), // 1: URF3 (原 FB->UD, UD->RL, RL->FB)
  makeRotation([2, 0, 1, 5, 3, 4]), // 2: URF3^2 (原 RL->UD, FB->RL, UD->FB)
];

// 原坐标系中的转动 m 在 AXIS_ROTATIONS[1] / [2] 共轭下的转动编号
const ROT1_MOVE = new Uint8Array(18);
const ROT2_MOVE = new Uint8Array(18);
for (let m = 0; m < 18; m++) {
  const f = MOVE_AXIS[m];
  const p = m % 3;
  ROT1_MOVE[m] = AXIS_ROTATIONS[1].faceMap[f] * 3 + p;
  ROT2_MOVE[m] = AXIS_ROTATIONS[2].faceMap[f] * 3 + p;
}

// D4h 对称生成元（保持 G1(UD) 不变）
const SYM_ROT_U4 = makeRotation([0, 2, 4, 3, 5, 1]);
const SYM_ROT_F2 = makeRotation([3, 4, 2, 0, 1, 5]);
const LR_CP = [1, 0, 3, 2, 5, 4, 7, 6];
const LR_EP = [2, 1, 0, 3, 6, 5, 4, 7, 9, 8, 11, 10];

function rotateFaceletsInto(f            , rot              , out            )       {
  const { faceMap, faceletPerm } = rot;
  for (let i = 0; i < 54; i++) {
    out[i] = faceMap[f[faceletPerm[i]]];
  }
}

function rotateFacelets(f            , rot              )             {
  const out = new Uint8Array(54);
  rotateFaceletsInto(f, rot, out);
  return out;
}

function unrotateMove(move        , rot              )         {
  const face = (move / 3) | 0;
  const pow = move % 3;
  return rot.invFaceMap[face] * 3 + pow;
}

function cubieToFaceletsInto(c           , f            )       {
  for (let face = 0; face < 6; face++) {
    f[face * 9 + 4] = face;
  }
  const cp = c.cp;
  const co = c.co;
  for (let i = 0; i < 8; i++) {
    const p = cp[i];
    const o = co[i];
    const cf = CORNER_FACELETS[i];
    const cc = CORNER_COLORS[p];
    f[cf[o]] = cc[0];
    f[cf[o === 2 ? 0 : o + 1]] = cc[1];
    f[cf[o === 0 ? 2 : o - 1]] = cc[2];
  }
  const ep = c.ep;
  const eo = c.eo;
  for (let i = 0; i < 12; i++) {
    const p = ep[i];
    const o = eo[i];
    const ef = EDGE_FACELETS[i];
    const ec = EDGE_COLORS[p];
    f[ef[o]] = ec[0];
    f[ef[o ^ 1]] = ec[1];
  }
}

function cubieToFacelets(c           )             {
  const f = new Uint8Array(54);
  cubieToFaceletsInto(c, f);
  return f;
}

// 快速 (c0, c1) -> (edgeId << 1) | edgeOri 查找表（用于零分配提取旋转轴坐标）
const EDGE_COLOR_LOOKUP = new Int8Array(36).fill(-1);
for (let j = 0; j < 12; j++) {
  const c0 = EDGE_COLORS[j][0];
  const c1 = EDGE_COLORS[j][1];
  EDGE_COLOR_LOOKUP[c0 * 6 + c1] = j << 1;
  EDGE_COLOR_LOOKUP[c1 * 6 + c0] = (j << 1) | 1;
}

function faceletsToCubie(f            )            {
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
    const packed = EDGE_COLOR_LOOKUP[f[EDGE_FACELETS[i][0]] * 6 + f[EDGE_FACELETS[i][1]]];
    ep[i] = packed >>> 1;
    eo[i] = packed & 1;
  }
  return { cp, co, ep, eo };
}

function conjByRotation(c           , rot              )            {
  return faceletsToCubie(rotateFacelets(cubieToFacelets(c), rot));
}

function conjByLR2(c           )            {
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

function applyD4hSym(c           , s        )            {
  let cur = c;
  const u4 = s >>> 2;
  for (let k = 0; k < u4; k++) cur = conjByRotation(cur, SYM_ROT_U4);
  if (s & 2) cur = conjByRotation(cur, SYM_ROT_F2);
  if (s & 1) cur = conjByLR2(cur);
  return cur;
}

function parseFaceletString(str        )             {
  const clean = str.trim().replace(/\s+/g, '');
  if (clean.length !== 54) {
    throw new Error(`Invalid cube string length: ${clean.length}`);
  }
  const centerToColor = new Map                ();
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

const CNK             = Array.from({ length: 13 }, () => new Array(13).fill(0));
for (let n = 0; n <= 12; n++) {
  CNK[n][0] = 1;
  for (let k = 1; k <= n; k++) {
    CNK[n][k] = CNK[n - 1][k - 1] + CNK[n - 1][k];
  }
}

function getTwist(co            )         {
  let ret = 0;
  for (let i = 0; i < 7; i++) ret = ret * 3 + co[i];
  return ret;
}

function setTwist(co            , twist        )       {
  let parity = 0;
  for (let i = 6; i >= 0; i--) {
    const v = twist % 3;
    co[i] = v;
    parity += v;
    twist = (twist / 3) | 0;
  }
  co[7] = (3 - (parity % 3)) % 3;
}

function getFlip(eo            )         {
  let ret = 0;
  for (let i = 0; i < 11; i++) ret = (ret << 1) | eo[i];
  return ret;
}

function setFlip(eo            , flip        )       {
  let parity = 0;
  for (let i = 10; i >= 0; i--) {
    const v = flip & 1;
    eo[i] = v;
    parity ^= v;
    flip >>= 1;
  }
  eo[11] = parity;
}

function getSlice(ep            )         {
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

function setSlice(ep            , slice        )       {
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

function getPermCoord(arr            , offset        , len        )         {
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
  arr            ,
  arrOffset        ,
  valOffset        ,
  len        ,
  idx        
)       {
  const vals           = [];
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
function getSliceSorted(ep            )         {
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

function setSliceSorted(ep            , ss        )       {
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

function getComb4of8(arr            )         {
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
// 4. Move Tables、对称表、精确 0..10 Phase-1 表与精确 0..11 全角块表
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

// D4h 对称表与 FlipSlice × Twist 4-bit 紧缩剪枝表（精确 0..9、其余下界 10，70.45 MB）
const invSym = new Uint8Array(16);
const symMult = new Uint8Array(256);
const moveSym = new Uint8Array(16 * 18);
const twistSym = new Uint16Array(N_TWIST * 16);
const flipPureSym = new Uint16Array(N_FLIP * 16);
const sliceSym = new Uint16Array(N_SLICE * 16);
const sliceFlipXor = new Uint16Array(N_SLICE * 16);

const fsRawToClassSym = new Uint32Array(N_FLIPSLICE);
const fsClassToRaw = new Int32Array(N_FS_CLASS);
const fsClassSelfSym = new Uint16Array(N_FS_CLASS);
const fsClassMove = new Uint32Array(N_FS_CLASS * 18);
const classMinNonZeroPrun = new Uint8Array(N_FS_CLASS);
const classMinPrun = new Uint8Array(N_FS_CLASS);
const fsTwistPrun = new Uint8Array(Math.ceil((N_FS_CLASS * N_TWIST) / 2));

// 全角块精确剪枝表（D4h 16 重对称约简，精确 0..11，~2.9 MB）
const cpRawToClassSym = new Uint32Array(N_CP);
let cornerPrun = new Uint8Array(0);

// Phase 2 四张剪枝表
const slicepCpPrun = new Uint8Array(N_SLICEP * N_CP);
const slicepUdepPrun = new Uint8Array(N_SLICEP * N_UDEP);
const uEdgeMaskCpPrun = new Uint8Array(N_MASK * N_CP);
const uCornerMaskUdepPrun = new Uint8Array(N_MASK * N_UDEP);

function getFsTwistPrun(idx        )         {
  return (fsTwistPrun[idx >>> 1] >>> ((idx & 1) << 2)) & 15;
}

function setFsTwistPrun(idx        , val        )       {
  const b = idx >>> 1;
  if (idx & 1) {
    fsTwistPrun[b] = (fsTwistPrun[b] & 0x0f) | (val << 4);
  } else {
    fsTwistPrun[b] = (fsTwistPrun[b] & 0xf0) | val;
  }
}

function getCornerPrun(cp        , twist        )         {
  const pack = cpRawToClassSym[cp];
  const idx = (pack >>> 4) * N_TWIST + twistSym[(twist << 4) | (pack & 15)];
  return (cornerPrun[idx >>> 1] >>> ((idx & 1) << 2)) & 15;
}

// 零分配提取给定 CubieCube 在指定轴向旋转后的 Phase-1 对称坐标 (cIdx, sym, ct)
const scratchF1 = new Uint8Array(54);
const scratchF2 = new Uint8Array(54);
const scratchRotOut = new Int32Array(3);

function extractRotatedP1Coords(c           , rot              )       {
  cubieToFaceletsInto(c, scratchF1);
  rotateFaceletsInto(scratchF1, rot, scratchF2);
  const f = scratchF2;

  let twist = 0;
  for (let i = 0; i < 7; i++) {
    const cf = CORNER_FACELETS[i];
    const c0 = f[cf[0]];
    if (c0 === 0 || c0 === 3) {
      twist = twist * 3;
    } else {
      const c1 = f[cf[1]];
      twist = twist * 3 + (c1 === 0 || c1 === 3 ? 1 : 2);
    }
  }

  let flip = 0;
  let slice = 0;
  let x = 0;
  for (let j = 11; j >= 0; j--) {
    const ef = EDGE_FACELETS[j];
    const packed = EDGE_COLOR_LOOKUP[f[ef[0]] * 6 + f[ef[1]]];
    if ((packed >>> 1) >= 8) {
      slice += CNK[11 - j][x + 1];
      x++;
    }
    if (j < 11) {
      flip |= (packed & 1) << (10 - j);
    }
  }

  const packedFs = fsRawToClassSym[(slice << 11) | flip];
  const cIdx = packedFs >>> 4;
  const sym = packedFs & 15;
  scratchRotOut[0] = cIdx;
  scratchRotOut[1] = sym;
  scratchRotOut[2] = twistSym[(twist << 4) | sym];
}

function buildCornerPrun(testCube           )       {
  // 1. 计算 CP 在 3 个 D4h 生成元下的作用 -> 组合出全部 16 对称
  const cpU4 = new Uint16Array(N_CP);
  const cpF2 = new Uint16Array(N_CP);
  const cpLR2 = new Uint16Array(N_CP);

  // 预计算 U4 / F2 对角块槽位与编号的置换映射
  const u4Map = new Uint8Array(8);
  const f2Map = new Uint8Array(8);
  {
    const base = createSolvedCube();
    const cu = conjByRotation(base, SYM_ROT_U4); // identity, 改为直接按颜色映射角块槽位
    void cu;
    const mapByFaceMap = (fm          )             => {
      const mp = new Uint8Array(8);
      for (let i = 0; i < 8; i++) {
        const s0 = fm[CORNER_COLORS[i][0]];
        const s1 = fm[CORNER_COLORS[i][1]];
        const s2 = fm[CORNER_COLORS[i][2]];
        for (let j = 0; j < 8; j++) {
          const tc = CORNER_COLORS[j];
          if (
            (tc[0] === s0 || tc[0] === s1 || tc[0] === s2) &&
            (tc[1] === s0 || tc[1] === s1 || tc[1] === s2) &&
            (tc[2] === s0 || tc[2] === s1 || tc[2] === s2)
          ) {
            mp[i] = j;
            break;
          }
        }
      }
      return mp;
    };
    u4Map.set(mapByFaceMap(SYM_ROT_U4.faceMap));
    f2Map.set(mapByFaceMap(SYM_ROT_F2.faceMap));
  }
  const u4Inv = new Uint8Array(8);
  const f2Inv = new Uint8Array(8);
  for (let i = 0; i < 8; i++) {
    u4Inv[u4Map[i]] = i;
    f2Inv[f2Map[i]] = i;
  }

  const tmpArr = new Uint8Array(8);
  const outArr = new Uint8Array(8);
  for (let i = 0; i < N_CP; i++) {
    setPermCoord(tmpArr, 0, 0, 8, i);
    for (let k = 0; k < 8; k++) outArr[k] = u4Map[tmpArr[u4Inv[k]]];
    cpU4[i] = getPermCoord(outArr, 0, 8);
    for (let k = 0; k < 8; k++) outArr[k] = f2Map[tmpArr[f2Inv[k]]];
    cpF2[i] = getPermCoord(outArr, 0, 8);
    for (let k = 0; k < 8; k++) outArr[k] = LR_CP[tmpArr[LR_CP[k]]];
    cpLR2[i] = getPermCoord(outArr, 0, 8);
  }

  // 启动自检：核对 cpU4/cpF2/cpLR2 与直接 CubieCube 共轭 100% 一致
  {
    const cp0 = getPermCoord(testCube.cp, 0, 8);
    for (let s = 0; s < 16; s++) {
      let cur = cp0;
      const u4 = s >>> 2;
      for (let k = 0; k < u4; k++) cur = cpU4[cur];
      if (s & 2) cur = cpF2[cur];
      if (s & 1) cur = cpLR2[cur];
      const exp = getPermCoord(applyD4hSym(testCube, s).cp, 0, 8);
      if (cur !== exp) throw new Error(`cpSym self-check failed at s=${s}`);
    }
  }

  // 2. 构建 CP 在 D4h 下的对称等价类（2,768 类）
  cpRawToClassSym.fill(0xffffffff);
  const cpClassToRawList           = [];
  const cpClassSelfSymList           = [];

  for (let raw = 0; raw < N_CP; raw++) {
    if (cpRawToClassSym[raw] !== 0xffffffff) continue;
    const cls = cpClassToRawList.length;
    cpClassToRawList.push(raw);
    let selfSym = 0;
    for (let s = 0; s < 16; s++) {
      let cur = raw;
      const u4 = s >>> 2;
      for (let k = 0; k < u4; k++) cur = cpU4[cur];
      if (s & 2) cur = cpF2[cur];
      if (s & 1) cur = cpLR2[cur];
      if (cur === raw) selfSym |= 1 << s;
      if (cpRawToClassSym[cur] === 0xffffffff) {
        cpRawToClassSym[cur] = (cls << 4) | invSym[s];
      }
    }
    cpClassSelfSymList.push(selfSym);
  }

  const nCpClass = cpClassToRawList.length;
  const cpClassSelfSym = new Uint16Array(cpClassSelfSymList);
  const cpClassMove = new Uint32Array(nCpClass * 18);
  for (let cls = 0; cls < nCpClass; cls++) {
    const rawBase = cpClassToRawList[cls] * 18;
    const outBase = cls * 18;
    for (let m = 0; m < 18; m++) {
      cpClassMove[outBase + m] = cpRawToClassSym[cpMove18[rawBase + m]];
    }
  }

  // 3. 构建精确 0..11 全角块剪枝表：前向 BFS 填 0..8 + 两轮极速反向扫描填 9..11
  const totalStates = nCpClass * N_TWIST;
  cornerPrun = new Uint8Array(Math.ceil(totalStates / 2));
  cornerPrun.fill(0xff); // 15 = 未访问

  const getC = (idx        )         => (cornerPrun[idx >>> 1] >>> ((idx & 1) << 2)) & 15;
  const setC = (idx        , val        )       => {
    const b = idx >>> 1;
    if (idx & 1) cornerPrun[b] = (cornerPrun[b] & 0x0f) | (val << 4);
    else cornerPrun[b] = (cornerPrun[b] & 0xf0) | val;
  };

  // 前向 BFS 展开 d = 0..7（~80 万状态入队），填满全部精确 0..8
  const qCap = 1_100_000;
  const queue = new Int32Array(qCap);
  let head = 0;
  let tail = 0;
  setC(0, 0);
  queue[tail++] = 0;

  while (head < tail) {
    const idx = queue[head++];
    const d = getC(idx);
    const nd = d + 1;
    const cls = (idx / N_TWIST) | 0;
    const t = idx - cls * N_TWIST;
    const baseCp = cls * 18;
    const baseT = t * 18;

    for (let m = 0; m < 18; m++) {
      const packed = cpClassMove[baseCp + m];
      const nc = packed >>> 4;
      const ds = packed & 15;
      const nct = twistSym[(twistMove[baseT + m] << 4) | ds];
      const nIdx = nc * N_TWIST + nct;
      if (getC(nIdx) === 15) {
        setC(nIdx, nd);
        if (nd < 8) {
          if (tail >= qCap) throw new Error('Corner BFS queue overflow');
          queue[tail++] = nIdx;
        }
        const selfSym = cpClassSelfSym[nc];
        if (selfSym !== 1) {
          const nctBase = nct << 4;
          for (let h = 1; h < 16; h++) {
            if ((selfSym & (1 << h)) !== 0) {
              const hIdx = nc * N_TWIST + twistSym[nctBase | h];
              if (getC(hIdx) === 15) {
                setC(hIdx, nd);
                if (nd < 8) {
                  if (tail >= qCap) throw new Error('Corner BFS queue overflow');
                  queue[tail++] = hIdx;
                }
              }
            }
          }
        }
      }
    }
  }

  // 两轮反向扫描：targetPrev = 8 填精确 9，targetPrev = 9 填精确 10，剩余 15 置精确 11
  const ncBaseArr = new Int32Array(18);
  const dsArr = new Uint8Array(18);
  for (let targetPrev = 8; targetPrev <= 9; targetPrev++) {
    const fillVal = targetPrev + 1;
    for (let cls = 0; cls < nCpClass; cls++) {
      const baseCp = cls * 18;
      for (let m = 0; m < 18; m++) {
        const packed = cpClassMove[baseCp + m];
        ncBaseArr[m] = (packed >>> 4) * N_TWIST;
        dsArr[m] = packed & 15;
      }
      const rowBase = cls * N_TWIST;
      for (let t = 0; t < N_TWIST; t++) {
        const idx = rowBase + t;
        if (getC(idx) !== 15) continue;
        const baseT = t * 18;
        for (let m = 0; m < 18; m++) {
          const nct = twistSym[(twistMove[baseT + m] << 4) | dsArr[m]];
          if (getC(ncBaseArr[m] + nct) === targetPrev) {
            setC(idx, fillVal);
            break;
          }
        }
      }
    }
  }
  for (let idx = 0; idx < totalStates; idx++) {
    if (getC(idx) === 15) setC(idx, 11);
  }

  // 自检：验证 cornerPrun 可采纳性与 1-步三角不等式
  {
    let cur = createSolvedCube();
    const walk = [3, 0, 6, 13, 17, 1, 12, 8, 4, 15, 2, 9];
    for (let step = 0; step < walk.length; step++) {
      const dPrev = getCornerPrun(getPermCoord(cur.cp, 0, 8), getTwist(cur.co));
      cur = multiplyCube(cur, MOVE_CUBES[walk[step]]);
      const dNext = getCornerPrun(getPermCoord(cur.cp, 0, 8), getTwist(cur.co));
      if (dNext > step + 1 || Math.abs(dNext - dPrev) > 1) {
        throw new Error(`Corner prun self-check failed at step ${step + 1}`);
      }
    }
  }
}

function buildSymmetryAndP1Prun()       {
  // 1. 构造具有平凡稳定子的测试态，推导 invSym、symMult、moveSym 与自检 ROT_MOVE
  let testCube = createSolvedCube();
  for (const m of [0, 3, 7, 11, 14, 15]) {
    testCube = multiplyCube(testCube, MOVE_CUBES[m]);
  }
  for (let m = 0; m < 18; m++) {
    const lhs1 = conjByRotation(multiplyCube(testCube, MOVE_CUBES[m]), AXIS_ROTATIONS[1]);
    const rhs1 = multiplyCube(conjByRotation(testCube, AXIS_ROTATIONS[1]), MOVE_CUBES[ROT1_MOVE[m]]);
    if (!cubesEqual(lhs1, rhs1)) throw new Error(`ROT1_MOVE self-check failed m=${m}`);
    const lhs2 = conjByRotation(multiplyCube(testCube, MOVE_CUBES[m]), AXIS_ROTATIONS[2]);
    const rhs2 = multiplyCube(conjByRotation(testCube, AXIS_ROTATIONS[2]), MOVE_CUBES[ROT2_MOVE[m]]);
    if (!cubesEqual(lhs2, rhs2)) throw new Error(`ROT2_MOVE self-check failed m=${m}`);
  }

  const symImages              = [];
  for (let s = 0; s < 16; s++) {
    symImages.push(applyD4hSym(testCube, s));
  }
  for (let s1 = 0; s1 < 16; s1++) {
    for (let s2 = 0; s2 < 16; s2++) {
      const comp = applyD4hSym(symImages[s1], s2);
      let found = -1;
      for (let s3 = 0; s3 < 16; s3++) {
        if (cubesEqual(comp, symImages[s3])) {
          found = s3;
          break;
        }
      }
      if (found === -1) throw new Error(`symMult lookup failed at (${s1}, ${s2})`);
      symMult[(s1 << 4) | s2] = found;
      if (found === 0) invSym[s1] = s2;
    }
  }

  for (let s = 0; s < 16; s++) {
    for (let m = 0; m < 18; m++) {
      const img = applyD4hSym(MOVE_CUBES[m], s);
      let found = -1;
      for (let m2 = 0; m2 < 18; m2++) {
        if (cubesEqual(img, MOVE_CUBES[m2])) {
          found = m2;
          break;
        }
      }
      if (found === -1) throw new Error(`moveSym lookup failed at (${s}, ${m})`);
      moveSym[s * 18 + m] = found;
    }
  }

  // 2. twist 在 16 对称下的作用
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

  // 3. flip 在 16 对称下的纯置换作用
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
      if (raw2 === raw) selfSym |= 1 << s;
      if (fsRawToClassSym[raw2] === 0xffffffff) {
        fsRawToClassSym[raw2] = (cls << 4) | invSym[s];
      }
    }
    fsClassSelfSym[cls] = selfSym;
  }
  if (numClasses !== N_FS_CLASS) {
    throw new Error(`Unexpected FlipSlice class count: ${numClasses}`);
  }

  // 6. 构建连续缓存行转移表 fsClassMove (64,430 * 18)
  for (let cls = 0; cls < N_FS_CLASS; cls++) {
    const raw = fsClassToRaw[cls];
    const slBase = (raw >>> 11) * 18;
    const flBase = (raw & 2047) * 18;
    const outBase = cls * 18;
    for (let m = 0; m < 18; m++) {
      const nsl = sliceMove[slBase + m];
      const nfl = flipMove[flBase + m];
      fsClassMove[outBase + m] = fsRawToClassSym[(nsl << 11) | nfl];
    }
  }

  // 7. 无溢出前向 BFS 填精确 0..8（初始值 10 = 0xaa），再用无队列 8 -> 9 前向扫描填精确 9
  fsTwistPrun.fill(0xaa);
  classMinNonZeroPrun.fill(10);
  const QUEUE_CAP = 3_200_000;
  const queue = new Int32Array(QUEUE_CAP);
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
    const baseFs = cIdx * 18;
    const baseT = t * 18;

    for (let m = 0; m < 18; m++) {
      const packed = fsClassMove[baseFs + m];
      const nc = packed >>> 4;
      const ds = packed & 15;
      const nct = twistSym[(twistMove[baseT + m] << 4) | ds];
      const nIdx = nc * N_TWIST + nct;

      if (getFsTwistPrun(nIdx) === 10) {
        setFsTwistPrun(nIdx, nd);
        if (nd < classMinNonZeroPrun[nc]) classMinNonZeroPrun[nc] = nd;
        if (nd < 8) {
          if (tail >= QUEUE_CAP) throw new Error('P1 BFS queue overflow');
          queue[tail++] = nIdx;
        }
        const selfSym = fsClassSelfSym[nc];
        if (selfSym !== 1) {
          const nctBase = nct << 4;
          for (let h = 1; h < 16; h++) {
            if ((selfSym & (1 << h)) !== 0) {
              const hIdx = nc * N_TWIST + twistSym[nctBase | h];
              if (getFsTwistPrun(hIdx) === 10) {
                setFsTwistPrun(hIdx, nd);
                if (nd < 8) {
                  if (tail >= QUEUE_CAP) throw new Error('P1 BFS queue overflow');
                  queue[tail++] = hIdx;
                }
              }
            }
          }
        }
      }
    }
  }

  // 无队列前向扫描 d = 8 -> 9（仅展开 14.5M 个 d=8 状态，较反向扫描快 5.6 倍，零额外内存）
  const ncArr = new Int32Array(18);
  const ncBaseArr = new Int32Array(18);
  const dsArr = new Uint8Array(18);
  const ssArr = new Uint16Array(18);
  const tList = new Uint16Array(N_TWIST);

  for (let cls = 0; cls < N_FS_CLASS; cls++) {
    if (classMinNonZeroPrun[cls] > 8 && cls !== 0) continue;
    const baseFs = cls * 18;
    for (let m = 0; m < 18; m++) {
      const packed = fsClassMove[baseFs + m];
      const nc = packed >>> 4;
      ncArr[m] = nc;
      ncBaseArr[m] = nc * N_TWIST;
      dsArr[m] = packed & 15;
      ssArr[m] = fsClassSelfSym[nc];
    }

    const rowBase = cls * N_TWIST;
    let tCount = 0;
    for (let t = 0; t < N_TWIST; t++) {
      const idx = rowBase + t;
      if (((fsTwistPrun[idx >>> 1] >>> ((idx & 1) << 2)) & 15) === 8) {
        tList[tCount++] = t;
      }
    }
    if (tCount === 0) continue;

    for (let m = 0; m < 18; m++) {
      const nc = ncArr[m];
      const nb = ncBaseArr[m];
      const ds = dsArr[m];
      const selfSym = ssArr[m];
      let touched = false;
      if (selfSym === 1) {
        for (let k = 0; k < tCount; k++) {
          const nct = twistSym[(twistMove[tList[k] * 18 + m] << 4) | ds];
          const nIdx = nb + nct;
          const b = nIdx >>> 1;
          const v = fsTwistPrun[b];
          if (nIdx & 1) {
            if ((v >>> 4) === 10) {
              fsTwistPrun[b] = (v & 0x0f) | 0x90;
              touched = true;
            }
          } else {
            if ((v & 0x0f) === 10) {
              fsTwistPrun[b] = (v & 0xf0) | 9;
              touched = true;
            }
          }
        }
      } else {
        for (let k = 0; k < tCount; k++) {
          const nct = twistSym[(twistMove[tList[k] * 18 + m] << 4) | ds];
          const nIdx = nb + nct;
          const b = nIdx >>> 1;
          const v = fsTwistPrun[b];
          if (nIdx & 1) {
            if ((v >>> 4) !== 10) continue;
            fsTwistPrun[b] = (v & 0x0f) | 0x90;
          } else {
            if ((v & 0x0f) !== 10) continue;
            fsTwistPrun[b] = (v & 0xf0) | 9;
          }
          touched = true;
          const nctBase = nct << 4;
          for (let h = 1; h < 16; h++) {
            if ((selfSym & (1 << h)) !== 0) {
              const hIdx = nb + twistSym[nctBase | h];
              const hb = hIdx >>> 1;
              const hv = fsTwistPrun[hb];
              if (hIdx & 1) {
                if ((hv >>> 4) === 10) fsTwistPrun[hb] = (hv & 0x0f) | 0x90;
              } else {
                if ((hv & 0x0f) === 10) fsTwistPrun[hb] = (hv & 0xf0) | 9;
              }
            }
          }
        }
      }
      if (touched && 9 < classMinNonZeroPrun[nc]) classMinNonZeroPrun[nc] = 9;
    }
  }

  classMinPrun.set(classMinNonZeroPrun);
  classMinPrun[0] = 0;

  // 自检：验证 0..10 P1 剪枝表可采纳性与 extractRotatedP1Coords 正确性
  {
    let cur = createSolvedCube();
    const walk = [3, 0, 6, 13, 17, 1, 12, 8, 4, 15, 2, 9];
    for (let step = 0; step < walk.length; step++) {
      cur = multiplyCube(cur, MOVE_CUBES[walk[step]]);
      const p = fsRawToClassSym[(getSlice(cur.ep) << 11) | getFlip(cur.eo)];
      const d = getFsTwistPrun((p >>> 4) * N_TWIST + twistSym[(getTwist(cur.co) << 4) | (p & 15)]);
      if (d > step + 1) throw new Error(`P1 0..10 prun self-check failed at step ${step + 1}`);
    }
    for (let k = 1; k <= 2; k++) {
      extractRotatedP1Coords(testCube, AXIS_ROTATIONS[k]);
      const rotC = conjByRotation(testCube, AXIS_ROTATIONS[k]);
      const p = fsRawToClassSym[(getSlice(rotC.ep) << 11) | getFlip(rotC.eo)];
      const expC = p >>> 4;
      const expS = p & 15;
      const expCt = twistSym[(getTwist(rotC.co) << 4) | expS];
      if (
        scratchRotOut[0] !== expC ||
        scratchRotOut[1] !== expS ||
        scratchRotOut[2] !== expCt
      ) {
        throw new Error(`extractRotatedP1Coords self-check failed k=${k}`);
      }
    }
  }

  // 8. 构建精确 0..11 全角块剪枝表
  buildCornerPrun(testCube);
}

function buildBfsPrun(
  table            ,
  n2        ,
  nMoves        ,
  move1             ,
  move2             ,
  queue            
)       {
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

function buildTables()       {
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

  buildSymmetryAndP1Prun();

  const p2Queue = new Int32Array(N_MASK * N_CP);
  buildBfsPrun(slicepCpPrun, N_CP, 10, slicepMove, cpMove10, p2Queue);
  buildBfsPrun(slicepUdepPrun, N_UDEP, 10, slicepMove, udepMove, p2Queue);
  buildBfsPrun(uEdgeMaskCpPrun, N_CP, 10, uEdgeMaskMove, cpMove10, p2Queue);
  buildBfsPrun(uCornerMaskUdepPrun, N_UDEP, 10, uCornerMaskMove, udepMove, p2Queue);
}

// ============================================================================
// 5. 转动序列彻底化简与实测验证
// ============================================================================

function invertMove(m        )         {
  const face = (m / 3) | 0;
  const pow = m % 3;
  return face * 3 + (2 - pow);
}

function simplifyMoves(moves          )           {
  let cur = moves.slice();
  let changed = true;
  while (changed) {
    changed = false;
    const res           = [];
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

function verifySolution(origCube           , moves          )          {
  let c = cloneCube(origCube);
  for (let i = 0; i < moves.length; i++) {
    c = multiplyCube(c, MOVE_CUBES[moves[i]]);
  }
  return isSolved(c);
}

// ============================================================================
// 6. 确定性双引擎求解器：
//    引擎 1：跨轴+全角块联合剪枝的 G1-Sandwich (b = 0..6 交错轮询)
//    引擎 2：半转受限直搜 IDA* 补盲 (ht = 0, 1, 2)
// ============================================================================

const PREFIX2_M0 = new Uint8Array(243);
const PREFIX2_M1 = new Uint8Array(243);
(() => {
  let k = 0;
  for (let m0 = 0; m0 < 18; m0++) {
    const ax0 = MOVE_AXIS[m0];
    for (let m1 = 0; m1 < 18; m1++) {
      const ax1 = MOVE_AXIS[m1];
      if (ax1 === ax0) continue;
      if (ax0 >= 3 && ax1 === ax0 - 3) continue;
      PREFIX2_M0[k] = m0;
      PREFIX2_M1[k] = m1;
      k++;
    }
  }
})();

const B2_M0           = [];
const B2_M1           = [];
for (let b1 = 0; b1 < 18; b1++) {
  const b0List = PREV_B0_MOVES[b1];
  for (let i = 0; i < b0List.length; i++) {
    B2_M0.push(b0List[i]);
    B2_M1.push(b1);
  }
}
const N_B2 = B2_M0.length;

                        
                    
               
                  
               
              
             
                 
                
               
                 
                
               
                
                      
             
             
 

                        
            
            
            
                      
                   
                  
                
 

function makeCursor(K        , b        )               {
  const a = K - b;
  let totalChunks = 1;
  if (b === 0) {
    totalChunks = a <= 11 ? 1 : a === 12 ? 18 : 243;
  } else if (b === 1) {
    totalChunks = a >= 12 ? 8 * 18 : 8;
  } else if (b === 2) {
    totalChunks = N_B2;
  } else if (b === 3) {
    totalChunks = a >= 10 ? 243 : 18;
  } else {
    // b === 4, 5, 6：按末尾两步 (b_{b-2}, b_{b-1}) 切分为 243 个均匀细粒度分块
    totalChunks = 243;
  }
  return { K, b, a, totalChunks, chunkIdx: 0, taskIdx: 0, done: false, workSpent: 0 };
}

// 全局紧急挂钟刹车（57.0 秒兜底，正常确定性流程永不触发）
let emergencyBrake = false;
let emergencyDeadlineMs = 0;
let emergencyCheckCounter = 0;

function checkEmergencyBrake()          {
  if ((++emergencyCheckCounter & 65535) === 0) {
    if (performance.now() >= emergencyDeadlineMs) {
      emergencyBrake = true;
    }
  }
  return emergencyBrake;
}

class DeterministicDualEngineSolver {
           index        ;
           id        ;
           outPath        ;
           origCube           ;
           tasks                ;

  bestMoves                  = null;
  bestLen = 999;
  workSpent = 0;

  // 引擎 1 状态：
  // 1) baseCursors: K = 0..12, b = 0（阶段 1 全 10 题快速保底）
  // 2) k12SandCursors: K = 12, b = 1..5（仅弱题被选中时快速补齐）
  // 3) poolK13: K = 13, b = 0..6 细粒度交错轮询
  // 4) poolK14: K = 14, b = 0..6 细粒度交错轮询
                   baseCursors                ;
          baseIdx = 0;
                   k12SandCursors                ;
          k12SandIdx = 0;
                   poolK13                ;
          rr13 = 0;
                   poolK14                ;
          rr14 = 0;

  // 引擎 2 状态：半转受限直搜 IDA*（仅对跑穿 K = 13 的弱题按确定性比例穿插激活）
          directTargetLen = 0;
          directHt = 0;      // 依次搜索 ht = 0, 1, 2
          directChunk = 0;   // 0..242
          directDone = false;
          deepTick = 0;
          k13Work = 0;

  // 原魔方的 3 轴 + 角块初始坐标（供引擎 2 直搜复用）
                   origCp        ;
                   origTwist        ;
                   origC0        ;
                   origS0        ;
                   origCt0        ;
                   origC1        ;
                   origS1        ;
                   origCt1        ;
                   origC2        ;
                   origS2        ;
                   origCt2        ;

  finishedBase = false;
  finishedK13 = false;
  exhausted = false;

                   p1Moves = new Int8Array(32);
                   p2Moves = new Int8Array(32);
                   bMoves = new Int8Array(8);
                   directMoves = new Int8Array(32);
                   tmpEp = new Uint8Array(12);
                   bStack             ;

  constructor(index        , id        , facelets            , outPath        ) {
    this.index = index;
    this.id = id;
    this.outPath = outPath;
    this.origCube = faceletsToCubie(facelets);
    this.tasks = [];
    this.bStack = Array.from({ length: 8 }, () => createSolvedCube());

    this.baseCursors = [];
    for (let d1 = 0; d1 <= 12; d1++) this.baseCursors.push(makeCursor(d1, 0));
    this.k12SandCursors = [1, 2, 3, 4, 5].map((b) => makeCursor(12, b));
    this.poolK13 = [3, 4, 2, 1, 5, 0, 6].map((b) => makeCursor(13, b));
    this.poolK14 = [4, 5, 2, 1, 3, 6, 0].map((b) => makeCursor(14, b));

    // 原魔方直搜初始坐标
    this.origCp = getPermCoord(this.origCube.cp, 0, 8);
    this.origTwist = getTwist(this.origCube.co);
    const p0 = fsRawToClassSym[(getSlice(this.origCube.ep) << 11) | getFlip(this.origCube.eo)];
    this.origC0 = p0 >>> 4;
    this.origS0 = p0 & 15;
    this.origCt0 = twistSym[(this.origTwist << 4) | this.origS0];
    extractRotatedP1Coords(this.origCube, AXIS_ROTATIONS[1]);
    this.origC1 = scratchRotOut[0];
    this.origS1 = scratchRotOut[1];
    this.origCt1 = scratchRotOut[2];
    extractRotatedP1Coords(this.origCube, AXIS_ROTATIONS[2]);
    this.origC2 = scratchRotOut[0];
    this.origS2 = scratchRotOut[1];
    this.origCt2 = scratchRotOut[2];

    if (isSolved(this.origCube)) {
      this.bestMoves = [];
      this.bestLen = 0;
      this.finishedBase = true;
      this.finishedK13 = true;
      this.exhausted = true;
      this.writeSolutionToDisk();
      return;
    }

    // 6 个真正独立的子群视角：UD / RL / FB 三轴 × 正/逆态
    for (let r = 0; r < AXIS_ROTATIONS.length; r++) {
      const rot = AXIS_ROTATIONS[r];
      const rf = r === 0 ? facelets : rotateFacelets(facelets, rot);
      const cNorm = faceletsToCubie(rf);
      const cInv = invertCube(cNorm);
      for (const [inv, cube] of [
        [false, cNorm],
        [true, cInv],
      ]         ) {
        const twist = getTwist(cube.co);
        const flip = getFlip(cube.eo);
        const slice = getSlice(cube.ep);
        const packed = fsRawToClassSym[(slice << 11) | flip];
        const cIdx = packed >>> 4;
        const sym = packed & 15;
        const ct = twistSym[(twist << 4) | sym];

        extractRotatedP1Coords(cube, AXIS_ROTATIONS[1]);
        const cIdxRL = scratchRotOut[0];
        const symRL = scratchRotOut[1];
        const ctRL = scratchRotOut[2];

        extractRotatedP1Coords(cube, AXIS_ROTATIONS[2]);
        const cIdxFB = scratchRotOut[0];
        const symFB = scratchRotOut[1];
        const ctFB = scratchRotOut[2];

        this.tasks.push({
          rot,
          inv,
          cube,
          cIdx,
          sym,
          ct,
          cIdxRL,
          symRL,
          ctRL,
          cIdxFB,
          symFB,
          ctFB,
          twist,
          sliceSorted: getSliceSorted(cube.ep),
          cp: getPermCoord(cube.cp, 0, 8),
          h0: getFsTwistPrun(cIdx * N_TWIST + ct),
        });
      }
    }
  }

          writeSolutionToDisk()       {
    if (this.bestMoves === null) return;
    const str = this.bestMoves.map((m) => MOVE_NAMES[m]).join(' ');
    fs.mkdirSync(path.dirname(this.outPath), { recursive: true });
    fs.writeFileSync(this.outPath, str + '\n', 'utf8');
  }

          updateBest(raw          )       {
    const simplified = simplifyMoves(raw);
    if (simplified.length < this.bestLen && verifySolution(this.origCube, simplified)) {
      this.bestLen = simplified.length;
      this.bestMoves = simplified;
      this.writeSolutionToDisk();
    }
  }

          recordSandwichSolution(task              , a        , d2        , b        )       {
    const raw           = [];
    if (task.inv) {
      for (let i = b - 1; i >= 0; i--) raw.push(unrotateMove(invertMove(this.bMoves[i]), task.rot));
      for (let i = d2 - 1; i >= 0; i--) raw.push(unrotateMove(invertMove(this.p2Moves[i]), task.rot));
      for (let i = a - 1; i >= 0; i--) raw.push(unrotateMove(invertMove(this.p1Moves[i]), task.rot));
    } else {
      for (let i = 0; i < a; i++) raw.push(unrotateMove(this.p1Moves[i], task.rot));
      for (let i = 0; i < d2; i++) raw.push(unrotateMove(this.p2Moves[i], task.rot));
      for (let i = 0; i < b; i++) raw.push(unrotateMove(this.bMoves[i], task.rot));
    }
    this.updateBest(raw);
  }

          pickFromPool(pool                , rr        )                                                  {
    let best = null;
    let bestIdx = -1;
    for (let k = 0; k < pool.length; k++) {
      const cur = pool[k];
      if (cur.K >= this.bestLen) cur.done = true;
      if (cur.done) continue;
      if (best === null || cur.workSpent < best.workSpent) {
        best = cur;
        bestIdx = k;
      }
    }
    return { cursor: best, nextRr: bestIdx >= 0 ? (bestIdx + 1) % pool.length : rr };
  }

  /**
   * 推进一个确定性工作量切片；onlyBase = true 时仅运行 Stage 1（K = 0..12, b = 0）。
   */
  runDeterministicSlice(workBudget        , onlyBase = false)         {
    if (this.exhausted || emergencyBrake) return 0;

    let sliceWork = 0;
    let p2Work = 0;
    let p2Cap = 0;
    let p2Aborted = false;

    // 当前 B 节点基准态与懒加载跨轴+角块坐标
    let curBaseCube            = this.origCube;
    let curBaseCp = -1;
    let curBaseSs = -1;
    let curBaseTwist = 0;
    let curBaseCIdxRL = 0;
    let curBaseSymRL = 0;
    let curBaseCtRL = 0;
    let curBaseCIdxFB = 0;
    let curBaseSymFB = 0;
    let curBaseCtFB = 0;
    let curBaseJointReady = false;
    let curB = 0;

    const ensureBaseJointReady = ()       => {
      if (curBaseJointReady) return;
      if (curBaseCp === -1) {
        curBaseCp = getPermCoord(curBaseCube.cp, 0, 8);
        curBaseSs = getSliceSorted(curBaseCube.ep);
      }
      curBaseTwist = getTwist(curBaseCube.co);
      extractRotatedP1Coords(curBaseCube, AXIS_ROTATIONS[1]);
      curBaseCIdxRL = scratchRotOut[0];
      curBaseSymRL = scratchRotOut[1];
      curBaseCtRL = scratchRotOut[2];
      extractRotatedP1Coords(curBaseCube, AXIS_ROTATIONS[2]);
      curBaseCIdxFB = scratchRotOut[0];
      curBaseSymFB = scratchRotOut[1];
      curBaseCtFB = scratchRotOut[2];
      curBaseJointReady = true;
    };

    const searchP2 = (
      cp        ,
      udep        ,
      slicep        ,
      depth        ,
      maxDepth        ,
      lastAxis        ,
      isFirstStep         
    )          => {
      const rem = maxDepth - depth;
      if (rem === 0) return cp === 0 && udep === 0 && slicep === 0;

      sliceWork += 4;
      p2Work += 4;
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

    const onPhase1Leaf = (task              , a        , lastAxis        )       => {
      const K = a + curB;
      if (K >= this.bestLen) return;

      sliceWork += 4;
      if (curBaseCp === -1) {
        curBaseCp = getPermCoord(curBaseCube.cp, 0, 8);
        curBaseSs = getSliceSorted(curBaseCube.ep);
      }

      let cp = curBaseCp;
      let ss = curBaseSs;
      for (let i = 0; i < a; i++) {
        const m = this.p1Moves[i];
        cp = cpMove18[cp * 18 + m];
        ss = sliceSortedMove[ss * 18 + m];
      }
      const slicep = ss;
      const hCp = slicepCpPrun[slicep * N_CP + cp];
      if (K + hCp >= this.bestLen) return;

      sliceWork += 8;
      const tmpEp = this.tmpEp;
      tmpEp.set(curBaseCube.ep);
      for (let i = 0; i < a; i++) {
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

      if (K + h2 >= this.bestLen) return;

      const hardD2Cap = this.bestMoves === null ? 15 : K <= 9 ? 13 : 12;
      const maxD2 = Math.min(this.bestLen - 1 - K, hardD2Cap);
      p2Work = 0;
      p2Cap = this.bestMoves === null ? 8_000_000 : K <= 10 ? 1_600_000 : 800_000;
      p2Aborted = false;

      for (let d2 = h2; d2 <= maxD2; d2++) {
        if (K + d2 >= this.bestLen) return;
        if (searchP2(cp, udep, slicep, 0, d2, lastAxis, true)) {
          this.recordSandwichSolution(task, a, d2, curB);
          return;
        }
        if (p2Aborted || emergencyBrake) return;
      }
    };

    // 联合剪枝版 searchP1：在 childRemTotal <= 9 时同步启用全角块 + RL + FB 总步数可采纳剪枝
    const searchP1Joint = (
      task              ,
      cIdx        ,
      s        ,
      ct        ,
      cp        ,
      tw        ,
      cRL        ,
      sRL        ,
      ctRL        ,
      cFB        ,
      sFB        ,
      ctFB        ,
      depth        ,
      maxDepth        ,
      lastAxis        
    )       => {
      if (checkEmergencyBrake()) return;

      const rem1 = maxDepth - depth;
      const baseFs = cIdx * 18;
      const baseCt = ct * 18;
      const baseMs = s * 18;

      if (rem1 === 1) {
        const moves = NEXT_NON_G1_MOVES[lastAxis + 1];
        sliceWork += 4;
        for (let i = 0; i < moves.length; i++) {
          const m = moves[i];
          const mp = moveSym[baseMs + m];
          if (twistMove[baseCt + mp] !== 0) continue;
          if ((fsClassMove[baseFs + mp] >>> 4) !== 0) continue;

          this.p1Moves[depth] = m;
          onPhase1Leaf(task, maxDepth, MOVE_AXIS[m]);
          if (emergencyBrake || maxDepth + curB >= this.bestLen) return;
        }
        return;
      }

      let childRemTotal = this.bestLen - 1 - curB - depth - 1;
      if (childRemTotal < rem1 - 1) return;

      const moves = NEXT_MOVES[lastAxis + 1];
      const baseSm = s << 4;
      const baseCp = cp * 18;
      const baseTw = tw * 18;
      const baseFsRL = cRL * 18;
      const baseCtRL = ctRL * 18;
      const baseMsRL = sRL * 18;
      const baseSmRL = sRL << 4;
      const baseFsFB = cFB * 18;
      const baseCtFB = ctFB * 18;
      const baseMsFB = sFB * 18;
      const baseSmFB = sFB << 4;

      for (let i = 0; i < moves.length; i++) {
        sliceWork++;
        const m = moves[i];
        const mp = moveSym[baseMs + m];
        const packed = fsClassMove[baseFs + mp];
        const nc = packed >>> 4;
        if (classMinNonZeroPrun[nc] >= rem1) continue;

        sliceWork += 3;
        const ds = packed & 15;
        const nct = twistSym[(twistMove[baseCt + mp] << 4) | ds];
        const pIdx = nc * N_TWIST + nct;
        const prun = (fsTwistPrun[pIdx >>> 1] >>> ((pIdx & 1) << 2)) & 15;
        if (prun >= rem1 || prun === 0) continue;

        // 1) 全角块总步数可采纳剪枝（2.9 MB L3 常驻表）
        sliceWork += 2;
        const ncp = cpMove18[baseCp + m];
        const ntw = twistMove[baseTw + m];
        const cpPack = cpRawToClassSym[ncp];
        const cprIdx = (cpPack >>> 4) * N_TWIST + twistSym[(ntw << 4) | (cpPack & 15)];
        const hCorner = (cornerPrun[cprIdx >>> 1] >>> ((cprIdx & 1) << 2)) & 15;
        if (hCorner > childRemTotal) continue;

        // 2) RL 跨轴总步数可采纳剪枝（允许 prunRL === 0）
        const mRL = ROT1_MOVE[m];
        const mpRL = moveSym[baseMsRL + mRL];
        const packRL = fsClassMove[baseFsRL + mpRL];
        const ncRL = packRL >>> 4;
        if (classMinPrun[ncRL] > childRemTotal) continue;

        sliceWork += 3;
        const dsRL = packRL & 15;
        const nctRL = twistSym[(twistMove[baseCtRL + mpRL] << 4) | dsRL];
        const pIdxRL = ncRL * N_TWIST + nctRL;
        const prunRL = (fsTwistPrun[pIdxRL >>> 1] >>> ((pIdxRL & 1) << 2)) & 15;
        if (prunRL > childRemTotal) continue;

        // 3) FB 跨轴总步数可采纳剪枝（允许 prunFB === 0）
        const mFB = ROT2_MOVE[m];
        const mpFB = moveSym[baseMsFB + mFB];
        const packFB = fsClassMove[baseFsFB + mpFB];
        const ncFB = packFB >>> 4;
        if (classMinPrun[ncFB] > childRemTotal) continue;

        sliceWork += 3;
        const dsFB = packFB & 15;
        const nctFB = twistSym[(twistMove[baseCtFB + mpFB] << 4) | dsFB];
        const pIdxFB = ncFB * N_TWIST + nctFB;
        const prunFB = (fsTwistPrun[pIdxFB >>> 1] >>> ((pIdxFB & 1) << 2)) & 15;
        if (prunFB > childRemTotal) continue;

        this.p1Moves[depth] = m;
        searchP1Joint(
          task,
          nc,
          symMult[baseSm | ds],
          nct,
          ncp,
          ntw,
          ncRL,
          symMult[baseSmRL | dsRL],
          nctRL,
          ncFB,
          symMult[baseSmFB | dsFB],
          nctFB,
          depth + 1,
          maxDepth,
          MOVE_AXIS[m]
        );
        if (emergencyBrake || maxDepth + curB >= this.bestLen) return;
        childRemTotal = this.bestLen - 1 - curB - depth - 1;
      }
    };

    const searchP1 = (
      task              ,
      cIdx        ,
      s        ,
      ct        ,
      depth        ,
      maxDepth        ,
      lastAxis        
    )       => {
      if (checkEmergencyBrake()) return;

      const rem1 = maxDepth - depth;
      const baseFs = cIdx * 18;
      const baseCt = ct * 18;
      const baseMs = s * 18;

      if (rem1 === 1) {
        const moves = NEXT_NON_G1_MOVES[lastAxis + 1];
        sliceWork += 4;
        for (let i = 0; i < moves.length; i++) {
          const m = moves[i];
          const mp = moveSym[baseMs + m];
          if (twistMove[baseCt + mp] !== 0) continue;
          if ((fsClassMove[baseFs + mp] >>> 4) !== 0) continue;

          this.p1Moves[depth] = m;
          onPhase1Leaf(task, maxDepth, MOVE_AXIS[m]);
          if (emergencyBrake || maxDepth + curB >= this.bestLen) return;
        }
        return;
      }

      // 懒激活跨轴 + 全角块联合剪枝：当子节点 rem_total <= 9（即当前 rem_total <= 10）时无缝切换
      const remTotal = this.bestLen - 1 - curB - depth;
      if (remTotal <= 10) {
        ensureBaseJointReady();
        let cp = curBaseCp;
        let tw = curBaseTwist;
        let cRL = curBaseCIdxRL;
        let sRL = curBaseSymRL;
        let ctRL = curBaseCtRL;
        let cFB = curBaseCIdxFB;
        let sFB = curBaseSymFB;
        let ctFB = curBaseCtFB;
        for (let i = 0; i < depth; i++) {
          const pm = this.p1Moves[i];
          cp = cpMove18[cp * 18 + pm];
          tw = twistMove[tw * 18 + pm];

          const mRL = ROT1_MOVE[pm];
          const mpRL = moveSym[sRL * 18 + mRL];
          const pRL = fsClassMove[cRL * 18 + mpRL];
          const dsRL = pRL & 15;
          ctRL = twistSym[(twistMove[ctRL * 18 + mpRL] << 4) | dsRL];
          cRL = pRL >>> 4;
          sRL = symMult[(sRL << 4) | dsRL];

          const mFB = ROT2_MOVE[pm];
          const mpFB = moveSym[sFB * 18 + mFB];
          const pFB = fsClassMove[cFB * 18 + mpFB];
          const dsFB = pFB & 15;
          ctFB = twistSym[(twistMove[ctFB * 18 + mpFB] << 4) | dsFB];
          cFB = pFB >>> 4;
          sFB = symMult[(sFB << 4) | dsFB];
        }
        searchP1Joint(
          task,
          cIdx,
          s,
          ct,
          cp,
          tw,
          cRL,
          sRL,
          ctRL,
          cFB,
          sFB,
          ctFB,
          depth,
          maxDepth,
          lastAxis
        );
        return;
      }

      const moves = NEXT_MOVES[lastAxis + 1];
      const baseSm = s << 4;

      // 精确 0..10 剪枝表上界为 10，故仅 rem1 >= 11 时免查大表
      if (rem1 >= 11) {
        for (let i = 0; i < moves.length; i++) {
          sliceWork++;
          const m = moves[i];
          const mp = moveSym[baseMs + m];
          const packed = fsClassMove[baseFs + mp];
          const nc = packed >>> 4;
          const ds = packed & 15;
          const nct = twistSym[(twistMove[baseCt + mp] << 4) | ds];
          if (nc === 0 && nct === 0) continue;

          this.p1Moves[depth] = m;
          searchP1(task, nc, symMult[baseSm | ds], nct, depth + 1, maxDepth, MOVE_AXIS[m]);
          if (emergencyBrake || maxDepth + curB >= this.bestLen) return;
        }
        return;
      }

      // 2 <= rem1 <= 10：先查 64 KB classMinNonZeroPrun 过滤，再查 70.5 MB 精确 0..10 表
      for (let i = 0; i < moves.length; i++) {
        sliceWork++;
        const m = moves[i];
        const mp = moveSym[baseMs + m];
        const packed = fsClassMove[baseFs + mp];
        const nc = packed >>> 4;
        if (classMinNonZeroPrun[nc] >= rem1) continue;

        sliceWork += 3;
        const ds = packed & 15;
        const nct = twistSym[(twistMove[baseCt + mp] << 4) | ds];
        const pIdx = nc * N_TWIST + nct;
        const prun = (fsTwistPrun[pIdx >>> 1] >>> ((pIdx & 1) << 2)) & 15;
        if (prun >= rem1 || prun === 0) continue;

        this.p1Moves[depth] = m;
        searchP1(task, nc, symMult[baseSm | ds], nct, depth + 1, maxDepth, MOVE_AXIS[m]);
        if (emergencyBrake || maxDepth + curB >= this.bestLen) return;
      }
    };

    const searchFromBLeafReady = (
      task              ,
      cubeB           ,
      cIdx        ,
      sym        ,
      ct        ,
      a        ,
      forcedM0        
    )       => {
      if (a + curB >= this.bestLen || emergencyBrake) return;

      curBaseCube = cubeB;
      curBaseCp = -1;
      curBaseSs = -1;
      curBaseJointReady = false;

      if (a === 0) {
        if (cIdx === 0 && ct === 0) onPhase1Leaf(task, 0, -1);
        return;
      }

      if (forcedM0 >= 0) {
        const mp0 = moveSym[sym * 18 + forcedM0];
        const p1 = fsClassMove[cIdx * 18 + mp0];
        const c1 = p1 >>> 4;
        const ds1 = p1 & 15;
        const ct1 = twistSym[(twistMove[ct * 18 + mp0] << 4) | ds1];
        if (c1 === 0 && ct1 === 0) return;
        const s1 = symMult[(sym << 4) | ds1];
        this.p1Moves[0] = forcedM0;
        searchP1(task, c1, s1, ct1, 1, a, MOVE_AXIS[forcedM0]);
        return;
      }

      searchP1(task, cIdx, sym, ct, 0, a, -1);
    };

    const searchFromBLeaf = (
      task              ,
      cubeB           ,
      a        ,
      forcedM0        
    )       => {
      if (a + curB >= this.bestLen || emergencyBrake) return;
      sliceWork += 6;
      const twist = getTwist(cubeB.co);
      const flip = getFlip(cubeB.eo);
      const slice = getSlice(cubeB.ep);
      const packed = fsRawToClassSym[(slice << 11) | flip];
      const cIdx = packed >>> 4;
      const sym = packed & 15;
      const ct = twistSym[(twist << 4) | sym];
      if (a <= 9 && getFsTwistPrun(cIdx * N_TWIST + ct) > a) return;
      searchFromBLeafReady(task, cubeB, cIdx, sym, ct, a, forcedM0);
    };

    // 递归构造 B 的剩余前缀；remB === 1 且 a <= 9 时内联零写过滤，淘汰 88%–98% 无效 B 叶
    const expandBPrefix = (
      task              ,
      remB        ,
      stackDepth        ,
      nextMove        ,
      a        
    )       => {
      if (a + curB >= this.bestLen || emergencyBrake) return;

      const src = this.bStack[stackDepth];
      const dst = this.bStack[stackDepth + 1];

      if (remB === 1) {
        const b0List = nextMove >= 0 ? PREV_B0_MOVES[nextMove] : NON_G1_MOVES;
        if (a <= 9) {
          const scp = src.cp;
          const sco = src.co;
          const sep = src.ep;
          const seo = src.eo;
          for (let i = 0; i < b0List.length; i++) {
            sliceWork += 6;
            const m = b0List[i];
            const mc = MOVE_CUBES[m];
            const mco = mc.co;
            const mep = mc.ep;
            const meo = mc.eo;

            let fl = 0;
            for (let k = 0; k < 11; k++) {
              fl = (fl << 1) | (meo[sep[k]] ^ seo[k]);
            }
            let sl = 0;
            let x = 0;
            for (let j = 11; j >= 0; j--) {
              if (mep[sep[j]] >= 8) {
                sl += CNK[11 - j][x + 1];
                x++;
              }
            }
            const packed = fsRawToClassSym[(sl << 11) | fl];
            const cIdx = packed >>> 4;
            if (classMinPrun[cIdx] > a) continue;
            let tw = 0;
            for (let k = 0; k < 7; k++) {
              let o = mco[scp[k]] + sco[k];
              if (o >= 3) o -= 3;
              tw = tw * 3 + o;
            }
            const sym = packed & 15;
            const ct = twistSym[(tw << 4) | sym];
            if (getFsTwistPrun(cIdx * N_TWIST + ct) > a) continue;

            sliceWork += 10;
            this.bMoves[0] = m;
            leftMultiplyMoveInto(m, src, dst);
            searchFromBLeafReady(task, dst, cIdx, sym, ct, a, -1);
            if (a + curB >= this.bestLen || emergencyBrake) return;
          }
          return;
        }

        for (let i = 0; i < b0List.length; i++) {
          const m = b0List[i];
          this.bMoves[0] = m;
          leftMultiplyMoveInto(m, src, dst);
          searchFromBLeaf(task, dst, a, -1);
          if (a + curB >= this.bestLen || emergencyBrake) return;
        }
        return;
      }

      const nextAxis = nextMove >= 0 ? MOVE_AXIS[nextMove] : -1;
      const list = PREV_B_MOVES[nextAxis + 1];
      for (let i = 0; i < list.length; i++) {
        const m = list[i];
        this.bMoves[remB - 1] = m;
        leftMultiplyMoveInto(m, src, dst);
        expandBPrefix(task, remB - 1, stackDepth + 1, m, a);
        if (a + curB >= this.bestLen || emergencyBrake) return;
      }
    };

    const runCursorChunk = (cursor              )       => {
      const { K, b, a, chunkIdx, taskIdx } = cursor;
      const task = this.tasks[taskIdx];
      if (K >= this.bestLen) return;

      curB = b;

      if (b === 0) {
        if (task.h0 > a) return;
        curBaseCube = task.cube;
        curBaseCp = task.cp;
        curBaseSs = task.sliceSorted;
        curBaseTwist = task.twist;
        curBaseCIdxRL = task.cIdxRL;
        curBaseSymRL = task.symRL;
        curBaseCtRL = task.ctRL;
        curBaseCIdxFB = task.cIdxFB;
        curBaseSymFB = task.symFB;
        curBaseCtFB = task.ctFB;
        curBaseJointReady = true;

        if (a === 0) {
          if (task.cIdx === 0 && task.ct === 0) onPhase1Leaf(task, 0, -1);
          return;
        }
        if (a <= 11) {
          searchP1(task, task.cIdx, task.sym, task.ct, 0, a, -1);
          return;
        }
        if (a === 12) {
          const m0 = chunkIdx;
          const mp0 = moveSym[task.sym * 18 + m0];
          const p1 = fsClassMove[task.cIdx * 18 + mp0];
          const c1 = p1 >>> 4;
          const ds1 = p1 & 15;
          const ct1 = twistSym[(twistMove[task.ct * 18 + mp0] << 4) | ds1];
          if (c1 === 0 && ct1 === 0) return;
          const s1 = symMult[(task.sym << 4) | ds1];
          this.p1Moves[0] = m0;
          searchP1(task, c1, s1, ct1, 1, 12, MOVE_AXIS[m0]);
          return;
        }

        const m0 = PREFIX2_M0[chunkIdx];
        const m1 = PREFIX2_M1[chunkIdx];
        const mp0 = moveSym[task.sym * 18 + m0];
        const p1 = fsClassMove[task.cIdx * 18 + mp0];
        const c1 = p1 >>> 4;
        const ds1 = p1 & 15;
        const ct1 = twistSym[(twistMove[task.ct * 18 + mp0] << 4) | ds1];
        if (c1 === 0 && ct1 === 0) return;
        const s1 = symMult[(task.sym << 4) | ds1];

        const mp1 = moveSym[s1 * 18 + m1];
        const p2 = fsClassMove[c1 * 18 + mp1];
        const c2 = p2 >>> 4;
        const ds2 = p2 & 15;
        const ct2 = twistSym[(twistMove[ct1 * 18 + mp1] << 4) | ds2];
        if (c2 === 0 && ct2 === 0) return;
        const s2 = symMult[(s1 << 4) | ds2];

        this.p1Moves[0] = m0;
        this.p1Moves[1] = m1;
        searchP1(task, c2, s2, ct2, 2, a, MOVE_AXIS[m1]);
        return;
      }

      if (b === 1) {
        const bIdx = a >= 12 ? (chunkIdx / 18) | 0 : chunkIdx;
        const forcedM0 = a >= 12 ? chunkIdx % 18 : -1;
        const m = NON_G1_MOVES[bIdx];
        this.bMoves[0] = m;
        leftMultiplyMoveInto(m, task.cube, this.bStack[1]);
        searchFromBLeaf(task, this.bStack[1], a, forcedM0);
        return;
      }

      if (b === 2) {
        const m0 = B2_M0[chunkIdx];
        const m1 = B2_M1[chunkIdx];
        this.bMoves[0] = m0;
        this.bMoves[1] = m1;
        leftMultiplyMoveInto(m1, task.cube, this.bStack[1]);
        leftMultiplyMoveInto(m0, this.bStack[1], this.bStack[2]);
        searchFromBLeaf(task, this.bStack[2], a, -1);
        return;
      }

      if (b === 3 && a < 10) {
        const m2 = chunkIdx;
        this.bMoves[2] = m2;
        leftMultiplyMoveInto(m2, task.cube, this.bStack[1]);
        expandBPrefix(task, 2, 1, m2, a);
        return;
      }

      // b === 3 (a >= 10), b === 4, b === 5, b === 6：按 (b_{b-2}, b_{b-1}) 243 分块展开
      const mPrev = PREFIX2_M0[chunkIdx];
      const mLast = PREFIX2_M1[chunkIdx];
      this.bMoves[b - 1] = mLast;
      this.bMoves[b - 2] = mPrev;
      leftMultiplyMoveInto(mLast, task.cube, this.bStack[1]);
      leftMultiplyMoveInto(mPrev, this.bStack[1], this.bStack[2]);
      expandBPrefix(task, b - 2, 2, mPrev, a);
    };

    const advanceCursor = (cursor              )       => {
      cursor.taskIdx++;
      if (cursor.taskIdx >= 6) {
        cursor.taskIdx = 0;
        cursor.chunkIdx++;
        if (cursor.chunkIdx >= cursor.totalChunks) {
          cursor.done = true;
        }
      }
      if (cursor.K >= this.bestLen) {
        cursor.done = true;
      }
    };

    // 引擎 2：半转受限直搜 IDA*（精确半转数 ht = 0, 1, 2，三轴 0..10 + 全角块 0..11 联合剪枝）
    const searchDirect = (
      cp        ,
      tw        ,
      c0        ,
      s0        ,
      ct0        ,
      c1        ,
      s1        ,
      ct1        ,
      c2        ,
      s2        ,
      ct2        ,
      depth        ,
      maxDepth        ,
      remHt        ,
      lastAxis        
    )          => {
      if (checkEmergencyBrake()) return false;

      const rem = maxDepth - depth;
      if (rem === 0) {
        if (
          cp === 0 &&
          tw === 0 &&
          c0 === 0 &&
          ct0 === 0 &&
          c1 === 0 &&
          ct1 === 0 &&
          c2 === 0 &&
          ct2 === 0
        ) {
          const seq           = [];
          for (let i = 0; i < maxDepth; i++) seq.push(this.directMoves[i]);
          if (verifySolution(this.origCube, seq)) {
            this.updateBest(seq);
            return true;
          }
        }
        return false;
      }

      const childRem = rem - 1;
      const moves =
        remHt === 0
          ? NEXT_QT_MOVES[lastAxis + 1]
          : remHt === rem
            ? NEXT_HT_MOVES[lastAxis + 1]
            : NEXT_MOVES[lastAxis + 1];

      const baseCp = cp * 18;
      const baseTw = tw * 18;
      const baseFs0 = c0 * 18;
      const baseCt0 = ct0 * 18;
      const baseMs0 = s0 * 18;
      const baseSm0 = s0 << 4;
      const baseFs1 = c1 * 18;
      const baseCt1 = ct1 * 18;
      const baseMs1 = s1 * 18;
      const baseSm1 = s1 << 4;
      const baseFs2 = c2 * 18;
      const baseCt2 = ct2 * 18;
      const baseMs2 = s2 * 18;
      const baseSm2 = s2 << 4;

      for (let i = 0; i < moves.length; i++) {
        const m = moves[i];
        const ncp = cpMove18[baseCp + m];
        const ntw = twistMove[baseTw + m];

        if (childRem <= 10) {
          sliceWork += 2;
          const cpPack = cpRawToClassSym[ncp];
          const cprIdx = (cpPack >>> 4) * N_TWIST + twistSym[(ntw << 4) | (cpPack & 15)];
          if (((cornerPrun[cprIdx >>> 1] >>> ((cprIdx & 1) << 2)) & 15) > childRem) continue;
        } else {
          sliceWork++;
        }

        const mp0 = moveSym[baseMs0 + m];
        const p0 = fsClassMove[baseFs0 + mp0];
        const nc0 = p0 >>> 4;
        if (childRem <= 9 && classMinPrun[nc0] > childRem) continue;
        const ds0 = p0 & 15;
        const nct0 = twistSym[(twistMove[baseCt0 + mp0] << 4) | ds0];
        if (childRem <= 9) {
          sliceWork += 3;
          const idx0 = nc0 * N_TWIST + nct0;
          if (((fsTwistPrun[idx0 >>> 1] >>> ((idx0 & 1) << 2)) & 15) > childRem) continue;
        }

        const m1 = ROT1_MOVE[m];
        const mp1 = moveSym[baseMs1 + m1];
        const p1 = fsClassMove[baseFs1 + mp1];
        const nc1 = p1 >>> 4;
        if (childRem <= 9 && classMinPrun[nc1] > childRem) continue;
        const ds1 = p1 & 15;
        const nct1 = twistSym[(twistMove[baseCt1 + mp1] << 4) | ds1];
        if (childRem <= 9) {
          sliceWork += 3;
          const idx1 = nc1 * N_TWIST + nct1;
          if (((fsTwistPrun[idx1 >>> 1] >>> ((idx1 & 1) << 2)) & 15) > childRem) continue;
        }

        const m2 = ROT2_MOVE[m];
        const mp2 = moveSym[baseMs2 + m2];
        const p2 = fsClassMove[baseFs2 + mp2];
        const nc2 = p2 >>> 4;
        if (childRem <= 9 && classMinPrun[nc2] > childRem) continue;
        const ds2 = p2 & 15;
        const nct2 = twistSym[(twistMove[baseCt2 + mp2] << 4) | ds2];
        if (childRem <= 9) {
          sliceWork += 3;
          const idx2 = nc2 * N_TWIST + nct2;
          if (((fsTwistPrun[idx2 >>> 1] >>> ((idx2 & 1) << 2)) & 15) > childRem) continue;
        }

        this.directMoves[depth] = m;
        if (
          searchDirect(
            ncp,
            ntw,
            nc0,
            symMult[baseSm0 | ds0],
            nct0,
            nc1,
            symMult[baseSm1 | ds1],
            nct1,
            nc2,
            symMult[baseSm2 | ds2],
            nct2,
            depth + 1,
            maxDepth,
            remHt - IS_HALF_TURN[m],
            MOVE_AXIS[m]
          )
        ) {
          return true;
        }
        if (emergencyBrake || maxDepth >= this.bestLen) return false;
      }
      return false;
    };

    const runDirectChunk = ()       => {
      const targetLen = this.bestLen - 1;
      if (targetLen < 2) {
        this.directDone = true;
        return;
      }
      // 若 bestLen 缩小，重置直搜进度到新目标深度
      if (this.directTargetLen !== targetLen) {
        this.directTargetLen = targetLen;
        this.directHt = 0;
        this.directChunk = 0;
        this.directDone = false;
      }
      if (this.directHt > 2) {
        this.directDone = true;
        return;
      }

      const chunkIdx = this.directChunk++;
      if (this.directChunk >= 243) {
        this.directChunk = 0;
        this.directHt++;
        if (this.directHt > 2) this.directDone = true;
      }

      const m0 = PREFIX2_M0[chunkIdx];
      const m1 = PREFIX2_M1[chunkIdx];
      const usedHt = IS_HALF_TURN[m0] + IS_HALF_TURN[m1];
      const curHt = this.directChunk === 0 ? this.directHt - 1 : this.directHt;
      if (usedHt > curHt) return;

      const cp1 = cpMove18[this.origCp * 18 + m0];
      const tw1 = twistMove[this.origTwist * 18 + m0];
      const cp2 = cpMove18[cp1 * 18 + m1];
      const tw2 = twistMove[tw1 * 18 + m1];

      const mp0a = moveSym[this.origS0 * 18 + m0];
      const p0a = fsClassMove[this.origC0 * 18 + mp0a];
      const c0a = p0a >>> 4;
      const ds0a = p0a & 15;
      const ct0a = twistSym[(twistMove[this.origCt0 * 18 + mp0a] << 4) | ds0a];
      const s0a = symMult[(this.origS0 << 4) | ds0a];
      const mp0b = moveSym[s0a * 18 + m1];
      const p0b = fsClassMove[c0a * 18 + mp0b];
      const c0b = p0b >>> 4;
      const ds0b = p0b & 15;
      const ct0b = twistSym[(twistMove[ct0a * 18 + mp0b] << 4) | ds0b];
      const s0b = symMult[(s0a << 4) | ds0b];

      const m1a = ROT1_MOVE[m0];
      const mp1a = moveSym[this.origS1 * 18 + m1a];
      const p1a = fsClassMove[this.origC1 * 18 + mp1a];
      const c1a = p1a >>> 4;
      const ds1a = p1a & 15;
      const ct1a = twistSym[(twistMove[this.origCt1 * 18 + mp1a] << 4) | ds1a];
      const s1a = symMult[(this.origS1 << 4) | ds1a];
      const m1b = ROT1_MOVE[m1];
      const mp1b = moveSym[s1a * 18 + m1b];
      const p1b = fsClassMove[c1a * 18 + mp1b];
      const c1b = p1b >>> 4;
      const ds1b = p1b & 15;
      const ct1b = twistSym[(twistMove[ct1a * 18 + mp1b] << 4) | ds1b];
      const s1b = symMult[(s1a << 4) | ds1b];

      const m2a = ROT2_MOVE[m0];
      const mp2a = moveSym[this.origS2 * 18 + m2a];
      const p2a = fsClassMove[this.origC2 * 18 + mp2a];
      const c2a = p2a >>> 4;
      const ds2a = p2a & 15;
      const ct2a = twistSym[(twistMove[this.origCt2 * 18 + mp2a] << 4) | ds2a];
      const s2a = symMult[(this.origS2 << 4) | ds2a];
      const m2b = ROT2_MOVE[m1];
      const mp2b = moveSym[s2a * 18 + m2b];
      const p2b = fsClassMove[c2a * 18 + mp2b];
      const c2b = p2b >>> 4;
      const ds2b = p2b & 15;
      const ct2b = twistSym[(twistMove[ct2a * 18 + mp2b] << 4) | ds2b];
      const s2b = symMult[(s2a << 4) | ds2b];

      this.directMoves[0] = m0;
      this.directMoves[1] = m1;
      searchDirect(
        cp2,
        tw2,
        c0b,
        s0b,
        ct0b,
        c1b,
        s1b,
        ct1b,
        c2b,
        s2b,
        ct2b,
        2,
        targetLen,
        curHt - usedHt,
        MOVE_AXIS[m1]
      );
    };

    // 主调度推进循环（严格在原子分块边界按整型 workUnits 切分）
    while (!emergencyBrake) {
      // 1) 阶段 1：K = 0..12, b = 0 快速保底
      if (this.baseIdx < this.baseCursors.length) {
        const cur = this.baseCursors[this.baseIdx];
        if (cur.done || cur.K >= this.bestLen) {
          cur.done = true;
          this.baseIdx++;
          if (this.baseIdx >= this.baseCursors.length) this.finishedBase = true;
          continue;
        }
        runCursorChunk(cur);
        if (emergencyBrake) break;
        advanceCursor(cur);
        if (cur.done) {
          this.baseIdx++;
          if (this.baseIdx >= this.baseCursors.length) this.finishedBase = true;
        }
        if (this.bestMoves !== null && sliceWork >= workBudget) break;
        continue;
      }
      this.finishedBase = true;
      if (onlyBase) break;

      // 2) 仅对被优先选中的弱题补齐 K = 12, b = 1..5（快速，~0.3s）
      if (this.k12SandIdx < this.k12SandCursors.length) {
        const cur = this.k12SandCursors[this.k12SandIdx];
        if (cur.done || cur.K >= this.bestLen) {
          cur.done = true;
          this.k12SandIdx++;
          continue;
        }
        runCursorChunk(cur);
        if (emergencyBrake) break;
        advanceCursor(cur);
        if (cur.done) this.k12SandIdx++;
        if (this.bestMoves !== null && sliceWork >= workBudget) break;
        continue;
      }

      // 3) K = 13 前期优先；推进超过 120M work 后，按确定性 1:2 比例与 K = 14 交错推进
      //    这样 K = 13 有解时早期即可命中；K = 13 无解时不被尾部拖慢，立即启动高性价比 K = 14
      const pick13 = !this.finishedK13
        ? this.pickFromPool(this.poolK13, this.rr13)
        : { cursor: null, nextRr: this.rr13 };
      if (!this.finishedK13 && pick13.cursor === null) {
        this.finishedK13 = true;
      }
      const pick14 = this.pickFromPool(this.poolK14, this.rr14);
      const hasK13 = pick13.cursor !== null;
      const hasK14 = pick14.cursor !== null;

      if (hasK13 || hasK14) {
        let runK13Now = hasK13;
        if (hasK13 && hasK14 && this.k13Work >= 75_000_000) {
          // 1:2 确定性交错：每 3 步跑 1 步 K=13、2 步 K=14
          runK13Now = (this.deepTick % 3 === 0);
          this.deepTick++;
        }
        if (runK13Now && pick13.cursor !== null) {
          const wBefore = sliceWork;
          this.rr13 = pick13.nextRr;
          runCursorChunk(pick13.cursor);
          const dw = sliceWork - wBefore;
          pick13.cursor.workSpent += dw;
          this.k13Work += dw;
          if (emergencyBrake) break;
          advanceCursor(pick13.cursor);
        } else if (pick14.cursor !== null) {
          const wBefore = sliceWork;
          this.rr14 = pick14.nextRr;
          runCursorChunk(pick14.cursor);
          pick14.cursor.workSpent += sliceWork - wBefore;
          if (emergencyBrake) break;
          advanceCursor(pick14.cursor);
        }
        if (this.bestMoves !== null && sliceWork >= workBudget) break;
        continue;
      }

      // 4) K = 13 与 K = 14 均穷尽后，再启动半转受限直搜补盲
      const hasDirect = !this.directDone && this.bestLen <= 18 && this.bestLen >= 16;
      if (!hasDirect) {
        this.exhausted = true;
        break;
      }
      runDirectChunk();

      if (emergencyBrake) break;
      if (this.bestMoves !== null && sliceWork >= workBudget) break;
    }

    this.workSpent += sliceWork;
    return sliceWork;
  }
}

// ============================================================================
// 7. 主入口：完全确定性弱题倾斜调度 + 57 秒紧急挂钟刹车
// ============================================================================

function main()       {
  const startTime = performance.now();
  // 紧急挂钟刹车：57.0 秒（正常确定性预算目标 35–42 秒内完成，永不触发）
  emergencyDeadlineMs = startTime + 57_000;

  const inputDir = process.env.MAKEFUN_INPUT_DIR || '/input';
  const outputDir = process.env.MAKEFUN_OUTPUT_DIR || '/output';

  buildTables();

  const solvers                                  = [];
  for (let i = 1; i <= 10; i++) {
    const id = `i${String(i).padStart(3, '0')}`;
    const inPath = path.join(inputDir, id, 'cube.txt');
    if (!fs.existsSync(inPath)) continue;
    const rawStr = fs.readFileSync(inPath, 'utf8');
    const facelets = parseFaceletString(rawStr);
    const outPath = path.join(outputDir, id, 'solution.txt');
    solvers.push(new DeterministicDualEngineSolver(i, id, facelets, outPath));
  }

  // 全局确定性工作量总预算（严格按整型 workUnits 控制，与挂钟时间彻底解耦）
  const GLOBAL_WORK_BUDGET = 1_250_000_000;
  let globalWorkUsed = 0;

  // 阶段 1：全 10 题跑 K = 0..12, b = 0 快速保底落盘
  for (let i = 0; i < solvers.length && !emergencyBrake; i++) {
    while (!solvers[i].finishedBase && !solvers[i].exhausted && !emergencyBrake) {
      globalWorkUsed += solvers[i].runDeterministicSlice(40_000_000, true);
    }
  }

  // 阶段 1.5：对所有尚未达到 <=15 步的题给予统一的轻量确定性预算（35M work），
  // 快速完成 K = 12 (b = 1..5) 与极早期 K = 13 探测，摘取 16->15 / 19->16 等低垂果实
  for (let i = 0; i < solvers.length && !emergencyBrake; i++) {
    const s = solvers[i];
    const targetWork = s.workSpent + 32_000_000;
    while (
      s.bestLen >= 16 &&
      s.workSpent < targetWork &&
      !s.exhausted &&
      !emergencyBrake &&
      globalWorkUsed < GLOBAL_WORK_BUDGET
    ) {
      const spent = s.runDeterministicSlice(8_000_000, false);
      globalWorkUsed += spent;
      if (spent === 0) break;
    }
  }

  // 阶段 2+：严格弱题优先的完全确定性调度
  // 规则：
  // 1) 未跑穿 K = 13 的弱题（bestLen >= 18）绝对优先，绝不被已达较短步数的题抢预算；
  // 2) 同档内按 bestLen 降序、workSpent 升序轮询；
  // 3) 跑穿 K = 13 后，高 bestLen 弱题继续优先获得 K = 14 (b = 0..6) 与 ht = 0..2 直搜配额。
  while (globalWorkUsed < GLOBAL_WORK_BUDGET && !emergencyBrake) {
    let target                                       = null;

    // 优先档 A：所有 bestLen >= 18 且尚未跑穿 K = 13 的弱题
    for (let i = 0; i < solvers.length; i++) {
      const s = solvers[i];
      if (s.exhausted || s.bestLen < 18 || s.finishedK13) continue;
      if (
        target === null ||
        s.bestLen > target.bestLen ||
        (s.bestLen === target.bestLen &&
          (s.workSpent < target.workSpent ||
            (s.workSpent === target.workSpent && s.index < target.index)))
      ) {
        target = s;
      }
    }

    // 优先档 B：综合 bestLen 与确定性衰减挑选下一题（18 步弱题仍强压 17 步题）
    if (target === null) {
      let bestPriority = -1e15;
      for (let i = 0; i < solvers.length; i++) {
        const s = solvers[i];
        if (s.exhausted || s.bestLen <= 14) continue;
        const k13Bonus = s.finishedK13 ? 0 : 25_000;
        const decay = Math.floor(Math.log2(1 + s.workSpent / 80_000_000) * 18_000);
        const priority = s.bestLen * 100_000 + k13Bonus - decay;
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
    }

    if (target === null) break;

    const remainingBudget = GLOBAL_WORK_BUDGET - globalWorkUsed;
    const sliceBudget = Math.min(18_000_000, remainingBudget);
    const spent = target.runDeterministicSlice(sliceBudget, false);
    globalWorkUsed += spent;
    if (spent === 0) break;
  }
}

main();