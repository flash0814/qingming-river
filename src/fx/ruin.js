// 炸毀:把合併過的靜物拆回一根根構件。範圍內的從原處抽掉,變成會飛、會彈、會落地堆起來的碎片;全部可以復原。
//   const job = ruin.plan(c, R);           // 產生器:墜落途中分幾幀先算好
//   ruin.fire(job, power, ships);          // 撞擊那一刻;ships:真的被砸中的船
//   ruin.gust(c, A, r0, r1, power);        // 衝擊波掃過:沿路的傘、桌凳、籮筐等前緣到了才掀飛
//   ruin.update(dt); ruin.restore();
import * as THREE from 'three/webgpu';
import { attribute, storage, vec3, wgslFn } from 'three/tsl';
import { staticMaterial, LAYER, TILE } from '../core/materials.js';
import { rng } from '../world/layout.js';
import { waveT } from './state.js';
import { Hulk } from './hulk.js';

const POOLS = 10, PMAX = 1000, VMAX = 62000, IMAX = 150000, TILES = 1100, LOOSE = 1600, PILE = 128, PC = 0.5, KMAX = 3600, KTILE = 6200, NC = POOLS * PMAX + KMAX, NT = POOLS * TILES + KTILE;   // KMAX、KTILE:城樓的構件與瓦(keep.js);NC、NT:構件、瓦的總數
const FIXED = /^(shelf|medicine|well|millstone|windPole|stove|woodPile|bricks|logs|lumber|anvil|lampBox|counter|roller|wheel)/;   // 太重或固定住的,衝擊波掀不動
const { min, max, abs, sqrt, floor, ceil, hypot, sin, cos } = Math;
const wRot = wgslFn(/* wgsl */`fn qRuinRot(q: vec4f, v: vec3f) -> vec3f { return v + 2.0 * cross(q.xyz, cross(q.xyz, v) + q.w * v); }`);
const ICO = (() => { const g = (1 + sqrt(5)) / 2, l = hypot(1, g), v = [[-1, g, 0], [1, g, 0], [-1, -g, 0], [1, -g, 0], [0, -1, g], [0, 1, g], [0, -1, -g], [0, 1, -g], [g, 0, -1], [g, 0, 1], [-g, 0, -1], [-g, 0, 1]].map(p => p.map(x => x / l)); return [v, [[0, 11, 5], [0, 5, 1], [0, 1, 7], [0, 7, 10], [0, 10, 11], [1, 5, 9], [5, 11, 4], [11, 10, 2], [10, 7, 6], [7, 1, 8], [3, 9, 4], [3, 4, 2], [3, 2, 6], [3, 6, 8], [3, 8, 9], [4, 9, 5], [2, 4, 11], [6, 2, 10], [8, 6, 7], [9, 8, 1]]]; })();
const ICO2 = (() => { const V = ICO[0].map(p => [...p]), F = [], M = new Map(), mid = (a, b) => { const k = a < b ? a * 99 + b : b * 99 + a; if (!M.has(k)) { const p = [0, 1, 2].map(i => V[a][i] + V[b][i]), l = hypot(...p); M.set(k, V.push(p.map(x => x / l)) - 1); } return M.get(k); }; for (const [a, b, c] of ICO[1]) { const x = mid(a, b), y = mid(b, c), z = mid(c, a); F.push([a, x, z], [b, y, x], [c, z, y], [x, y, z]); } return [V, F]; })();
const hash = (x, y, z) => { const s = sin(x * 12.9898 + y * 78.233 + z * 37.719) * 43758.5453; return s - floor(s); };
const FLOAT = () => new Set(['timber', 'studded', 'planks', 'planksGrey', 'thatch', 'reed', 'bamboo', 'mat', 'bark', 'bark2'].map(k => LAYER[k]));

// 對稱矩陣的三個主軸(雅可比法)。回傳 [長軸, 中軸, 短軸] 列向量
export function axes(c) {
  const a = [c[0], c[1], c[2], c[1], c[3], c[4], c[2], c[4], c[5]], v = [1, 0, 0, 0, 1, 0, 0, 0, 1];
  for (let n = 0; n < 8; n++) for (const [p, q] of [[0, 1], [0, 2], [1, 2]]) {
    const d = a[p * 3 + q]; if (abs(d) < 1e-9) continue; const t0 = (a[q * 3 + q] - a[p * 3 + p]) / (2 * d), t = (t0 < 0 ? -1 : 1) / (abs(t0) + sqrt(t0 * t0 + 1)), co = 1 / sqrt(t * t + 1), s = t * co;
    for (let k = 0; k < 3; k++) { const x = a[k * 3 + p], y = a[k * 3 + q]; a[k * 3 + p] = co * x - s * y; a[k * 3 + q] = s * x + co * y; } for (let k = 0; k < 3; k++) { const x = a[p * 3 + k], y = a[q * 3 + k]; a[p * 3 + k] = co * x - s * y; a[q * 3 + k] = s * x + co * y; } for (let k = 0; k < 3; k++) { const x = v[k * 3 + p], y = v[k * 3 + q]; v[k * 3 + p] = co * x - s * y; v[k * 3 + q] = s * x + co * y; }
  }
  const o = [0, 1, 2].sort((i, j) => a[j * 4] - a[i * 4]), A = o.map(i => [v[i], v[3 + i], v[6 + i]]), [X, Y] = A; A[2] = [X[1] * Y[2] - X[2] * Y[1], X[2] * Y[0] - X[0] * Y[2], X[0] * Y[1] - X[1] * Y[0]]; return A;
}

// 兩個相鄰的三角形是不是同一塊四邊形(建模時一定連著寫):是就回傳後一個的編號。切的時候不拆開,碎片才不會是三角形
export const twin = (I, t, u) => u === t + 1 && I[t * 3] === I[u * 3] && I[t * 3 + 2] === I[u * 3 + 1] ? u : 0;
// 一塊合併網格裡的相連構件:每個三角形屬於哪一件,每件的範圍
export function pieces(geo) {
  const I = geo.index.array, P = geo.attributes.position.array, n = P.length / 3, T = I.length / 3, par = new Int32Array(n); for (let i = 0; i < n; i++) par[i] = i; const find = a => { while (par[a] !== a) { par[a] = par[par[a]]; a = par[a]; } return a; };
  for (let i = 0; i < I.length; i += 3) { const x = I[i], y = I[i + 1], z = I[i + 2]; if (x === y) continue; const a = find(x), b = find(y); if (a !== b) par[b] = a; const c = find(z), d = find(a); if (c !== d) par[c] = d; }
  const id = new Int32Array(n).fill(-1), of = new Int32Array(T).fill(-1), L = []; for (let t = 0; t < T; t++) { const x = I[t * 3]; if (x === I[t * 3 + 1]) continue; const r = find(x); let k = id[r]; if (k < 0) { k = id[r] = L.length; L.push({ n: 0, t0: t, t1: t, x0: 1e9, y0: 1e9, z0: 1e9, x1: -1e9, y1: -1e9, z1: -1e9 }); } of[t] = k; const q = L[k]; q.n++; q.t1 = t; for (let e = 0; e < 3; e++) { const p = I[t * 3 + e] * 3, X = P[p], Y = P[p + 1], Z = P[p + 2]; if (X < q.x0) q.x0 = X; if (X > q.x1) q.x1 = X; if (Y < q.y0) q.y0 = Y; if (Y > q.y1) q.y1 = Y; if (Z < q.z0) q.z0 = Z; if (Z > q.z1) q.z1 = Z; } }
  return { L, of };
}

// 一整片構件一起垮。f:{ L 構件, piv 支點, ax 轉軸, big 整座傾倒(否則往下掉), hold 先晃幾秒, tilt }。碰到底、或歪得夠多就一件件鬆脫,交給剛體
const _sq = new THREE.Quaternion(), _sa = new THREE.Vector3(), _sv = new THREE.Vector3(), _sw = new THREE.Vector3();
export function slump(R, f, dt, crash) {
  const { S } = R, r = R.r, B = S.bastion, G = S.ground, [px, py, pz] = f.piv, late = max(0, f.t - f.hold); f.t += dt; if (f.t < f.hold) { f.a = 0.012 * sin(f.t * 9) * Math.exp(-f.t * 1.2) + (f.big ? 0.045 : 0.012) * (f.t / f.hold) ** 2; f.wa = f.big ? 0.09 * f.t / f.hold : 0; } else if (f.big) { f.wa += (9.81 / 5.6) * sin(f.a + 0.05) * dt; f.a += f.wa * dt; if (late > 0.7) f.vy += 3.4 * dt; f.dy -= f.vy * dt; } else { f.vy += 9.81 * dt; f.dy -= f.vy * dt; f.wa += f.tilt * dt * 2; f.a += f.wa * dt; }
  _sq.setFromAxisAngle(_sa.set(...f.ax).normalize(), f.a); const keep = [], e = _sq; let hit = 0, sx = 0, sy = 0, sz = 0; for (const b of f.L) {
    _sv.set(b.p[0] - px, b.p[1] - py, b.p[2] - pz).applyQuaternion(e); const x = px + _sv.x, y = py + _sv.y + f.dy, z = pz + _sv.z, i3 = b.i * 3, i4 = b.i * 4, q = b.q; R.p[i3] = x; R.p[i3 + 1] = y; R.p[i3 + 2] = z; R.q[i4] = e.w * q[0] + e.x * q[3] + e.y * q[2] - e.z * q[1]; R.q[i4 + 1] = e.w * q[1] - e.x * q[2] + e.y * q[3] + e.z * q[0]; R.q[i4 + 2] = e.w * q[2] + e.x * q[1] - e.y * q[0] + e.z * q[3]; R.q[i4 + 3] = e.w * q[3] - e.x * q[0] - e.y * q[1] - e.z * q[2]; b.k ??= r();
    const g = max(G.y(x, z), B ? B.height(x, z) : -1e3), low = f.t > f.hold && y - max(b.h[1] * 0.6, 0.1) < g + 0.1, loose = low || (f.big ? f.a > 0.42 + 0.5 * b.k || f.dy < -2.6 - 2 * b.k : f.dy < -(f.drop ?? 1.2) - 3.5 * b.k); if (!loose) { R.write(b.i, false); keep.push(b); continue; }
    if (low) { hit++; sx += x; sy += g; sz += z; } b.st = 2; _sw.set(...f.ax).normalize().multiplyScalar(f.wa).cross(_sv); R.body(b.i, { ...b, p: [x, y, z], q: [R.q[i4], R.q[i4 + 1], R.q[i4 + 2], R.q[i4 + 3]] }, _sw.x * 0.9 + (r() - 0.5) * 2.4, (_sw.y - f.vy) * 0.9, _sw.z * 0.9 + (r() - 0.5) * 2.4, 2.4 / (0.35 + max(b.h[0], b.h[1])), 0.12 + 0.2 * r()); }
  f.L = keep; if (hit > 5) crash?.(sx / hit, sy / hit, sz / hit, hit, f); R.dD = true; return keep.length > 0;
}

export class Ruin {
  constructor(S) {
    this.S = S; this.r = rng(99); this.edits = []; this.undo = []; this.slot = 0; this.onHit = null; this.wood = FLOAT(); this.sail = new Set(['mat', 'thatch', 'reed', 'linen', 'hessian'].map(k => LAYER[k])); this.queue = []; this.flung = new Set(); this.hulks = new Set(); this.slumps = [];
    // 所有剛體一起存:0~ 構件、之後瓦、之後道具與樹
    const N = this.N = NC + NT + LOOSE, F = k => new Float32Array(N * k); this.wait = F(1); this.p = F(3); this.v = F(3); this.q = F(4); this.w = F(3); this.h = F(3); this.m = F(4);   // m:[彈性, 空氣阻力, 會不會浮, 靜止的秒數]
    this.act = new Int32Array(N); this.na = 0; this.kind = new Uint8Array(N); this.ref = new Array(N); this.pile = new Float32Array(PILE * PILE); this.pc = [0, 0];
    const n = NC, D = this.D = new Float32Array(n * 16), buf = this.buf = new THREE.StorageBufferAttribute(D, 4), st = storage(buf, 'vec4', n * 4).toReadOnly(), id = attribute('pid', 'uint').mul(4), A = st.element(id), Q = st.element(id.add(1)), A0 = st.element(id.add(2)), Q0 = st.element(id.add(3));
    const mat = this.mat = staticMaterial(S.ground, { doubleSide: true, moving: true, xf: { pos: p => A.xyz.add(wRot({ q: Q, v: p.mul(A.w) })), nrm: v => wRot({ q: Q, v }), tint: vec3(1), prev: p => A0.xyz.add(wRot({ q: Q0, v: p.mul(A0.w) })) } }); mat.name = 'ruin';
    this.pools = Array.from({ length: POOLS }, (_, i) => this.pool(i, i * PMAX, PMAX, VMAX, IMAX, TILES));
  }
  get tileBase() { return NC; }
  // i 第幾池、base 構件從第幾號起、pm/vm/im 構件/頂點/索引的上限、nt 瓦的片數
  pool(i, base, pm, vm, im, nt) {
    const { S, mat } = this, g = new THREE.BufferGeometry(), U = new (globalThis.Float16Array ?? Float32Array)(vm * 2); g.setAttribute('position', new THREE.BufferAttribute(new Float32Array(vm * 3), 3)); g.setAttribute('normal', new THREE.BufferAttribute(new Int8Array(vm * 4), 4, true)); g.setAttribute('uv', new THREE.BufferAttribute(U, 2)); g.setAttribute('color', new THREE.BufferAttribute(new Uint8Array(vm * 4), 4, true)); g.setAttribute('mat', new THREE.BufferAttribute(new Uint8Array(vm * 4), 4, true)); g.setAttribute('pid', new THREE.BufferAttribute(new Uint32Array(vm), 1)); g.setIndex(new THREE.BufferAttribute(new Uint32Array(im), 1)); g.setDrawRange(0, 0);
    const mk = (m, sc, l) => { const o = new THREE.Mesh(g, m); o.frustumCulled = false; o.matrixAutoUpdate = false; o.visible = false; if (l) o.layers.set(l); sc.add(o); return o; }, tiles = S.town.roofs.debris(nt); tiles.mesh.visible = tiles.caster.visible = false; S.scene.add(tiles.mesh); S.casters.add(tiles.caster);
    return { i, base, pm, vm, im, g, main: mk(mat, S.scene), cast: mk(mat.userData.depth, S.casters, 2), tiles, nv: 0, ni: 0, np: 0, nt: 0 };
  }

  // ───── 事先算好 ─────
  // c:{ x, y, z } 爆心(地面);R:完全炸開的半徑
  // sag(x, y, z):燒塌用,由外面決定哪裡會掉(回傳 2),道具與樹不動。soil:另外從地裡炸出幾塊土石;ships:可能被砸中的船(船會動,碎片記著算的當下船在哪,撞擊時再補上差距)
  *plan(c, R, soil = 0, ships = [], extra = null, sag = null) {
    const S = this.S, T = S.town, pool = this.pools[this.slot % POOLS], job = { c, R, pool, edits: [], tiles: [], bodies: [], hide: [] }, near = (q, r) => hypot(q.x - c.x, q.z - c.z) < r + R * 1.7; this.slot++; pool.nv = pool.ni = pool.np = pool.nt = 0; const cand = [];
    // 0 不動、1 炸飛、2 失去支撐而塌
    const fate = sag ?? ((x, y, z) => { const d = sqrt((x - c.x) ** 2 + ((y - c.y - 0.6) * 0.72) ** 2 + (z - c.z) ** 2), k = hash(x, y, z); if (d < R * (0.80 + 0.34 * k)) return 1; return y - c.y > 2.2 && d < R * (1.0 + 0.55 * k * k + 0.12) ? 2 : 0; });
    const cut = (geo, make) => {
      const { L, of } = pieces(geo), I = geo.index.array, P = geo.attributes.position.array, dead = [];
      for (let k = 0; k < L.length; k++) {
        const q = L[k], cx = (q.x0 + q.x1) / 2, cy = (q.y0 + q.y1) / 2, cz = (q.z0 + q.z1) / 2, ex = max(0, abs(c.x - cx) - (q.x1 - q.x0) / 2), ez = max(0, abs(c.z - cz) - (q.z1 - q.z0) / 2); if (hypot(ex, ez) > R * 1.7) continue; const size = hypot(q.x1 - q.x0, q.y1 - q.y0, q.z1 - q.z0);
        const each = f => { for (let t = q.t0; t <= q.t1; t++) if (of[t] === k) f(t); };
        if (size > 5.5 && q.n > 90) { let acc = 0, mate = -1, mf = 0; each(t => { if (t === mate) { mate = -1; if (mf) dead.push(t); return; } const a = I[t * 3] * 3, b = I[t * 3 + 1] * 3, d = I[t * 3 + 2] * 3, x = (P[a] + P[b] + P[d]) / 3, y = (P[a + 1] + P[b + 1] + P[d + 1]) / 3, z = (P[a + 2] + P[b + 2] + P[d + 2]) / 3, u = t + 1, two = u <= q.t1 && of[u] === k && (I[u * 3] === I[t * 3] || I[u * 3] === I[t * 3 + 2]) && I[u * 3 + 1] !== I[u * 3], o = two ? I[u * 3 + 2] * 3 : a, f = two ? fate((x * 3 + P[o]) / 4, (y * 3 + P[o + 1]) / 4, (z * 3 + P[o + 2]) / 4) : fate(x, y, z); if (two) { mate = u; mf = f; } if (!f) return; dead.push(t); if (!make) return; const ux = P[b] - P[a], uy = P[b + 1] - P[a + 1], uz = P[b + 2] - P[a + 2], vx = P[d] - P[a], vy = P[d + 1] - P[a + 1], vz = P[d + 2] - P[a + 2]; acc += 0.5 * hypot(uy * vz - uz * vy, uz * vx - ux * vz, ux * vy - uy * vx); if (acc > 0.42) { acc = 0; cand.push({ size: 0.9, f, chip: true, geo, vi: a / 3, x, y, z }); } }); continue; }
        let f = fate(cx, cy, cz); if (!sag && !f && size > 6 && hypot(ex, ez) < R * 0.72 && abs(cy - c.y) < R) f = 1; if (!f) continue; each(t => dead.push(t)); if (make) cand.push({ size, f, geo, q, k, of, x: cx, y: cy, z: cz });
      }
      if (dead.length) job.edits.push({ geo, dead });
    };
    for (const C of T.cells) { if (C.solo || !near(C.c, C.r)) continue; for (const k of ['main', 'fine']) if (C[k]) { cut(C[k].geometry, true); yield; } if (C.lo) { cut(C.lo.geometry, false); } for (const O of C.L) { if (!near(O, O.r)) continue; for (const o of O.lo) cut(o.geometry, false);
      for (const o of O.hi) { const A = o.geometry.attributes.iA, Q = o.geometry.attributes.iQ, Z = o.geometry.attributes.iC, hit = []; for (let i = 0; i < A.count; i++) { const f = A.array[i * 4 + 1] < -500 ? 0 : fate(A.array[i * 4], A.array[i * 4 + 1], A.array[i * 4 + 2]); if (f) hit.push([i, f]); } if (hit.length) job.tiles.push({ A, Q, Z, hit }); } } yield; }
    for (const C of T.castCells) if (!C.solo && near(C.c, C.r)) { cut(C.o.geometry, false); yield; }
    if (S.cloth.mesh && !sag) { const g = S.cloth.mesh.geometry, I = g.index.array, P = g.attributes.position.array, dead = []; for (let t = 0; t < I.length / 3; t++) { const a = I[t * 3]; if (a === I[t * 3 + 1]) continue; if (hypot(P[a * 3] - c.x, P[a * 3 + 2] - c.z) < R * 1.12) dead.push(t); } if (dead.length) job.edits.push({ geo: g, dead }); } yield;
    job.hulks = []; for (const s of ships) { const h = s.hulk ??= new Hulk(S, s); h.soft = l => this.sail.has(l); const L = yield* h.cut(c, o => this.#world(o)); job.hulks.push(h); for (const e of L) cand.push({ ...e, size: e.size + 0.2, f: 1, ship: s, M: h.M0 }); yield; }
    for (let i = 0; i < soil; i++) { const a = this.r() * 6.283, d = sqrt(this.r()) * R * 0.45, k = this.r() ** 2.2; cand.push({ size: 1.2 + k, f: 1, clod: 0.05 + 0.27 * k, x: c.x + cos(a) * d, y: c.y + 0.2 + this.r() * 0.6, z: c.z + sin(a) * d }); }
    if (extra) for (const e of extra) cand.push(e);
    // 大件優先;放不下的小件就當作化成灰
    cand.sort((a, b) => b.size - a.size); let k = 0; for (const e of cand) { const n0 = job.bodies.length; this.#build(job, e); if (e.ship) for (let i = n0; i < job.bodies.length; i++) { job.bodies[i].ship = e.ship; job.bodies[i].M = e.M; } if (++k % 120 === 0) yield; if (pool.np > PMAX - 14 || pool.nv > VMAX - 900) break; } yield;
    const all = job.tiles.flatMap((t, j) => t.hit.map(([i, f]) => [j, i, f])), step = max(1, all.length / TILES); for (let a = 0; a < all.length && pool.nt < TILES; a += step) { const [j, i, f] = all[floor(a)], t = job.tiles[j]; job.bodies.push({ tile: pool.nt++, f, p: [...t.A.array.subarray(i * 4, i * 4 + 3)], q: [...t.Q.array.subarray(i * 4, i * 4 + 4)], h: [0.12, 0.03, 0.15], cell: [t.Z.array[i * 2], t.Z.array[i * 2 + 1]] }); }
    // 道具:連同原來的實例一起飛
    if (!sag) for (const t of S.instancer.types.values()) { if (!t.n) continue; const D = t.data; for (let i = 0; i < t.n; i++) { const o = i * 12, s = D[o + 3]; if (!s) continue; const d = hypot(D[o] - c.x, D[o + 2] - c.z); if (d > R * (1.0 + 0.35 * hash(D[o], 1, D[o + 2])) || abs(D[o + 1] - c.y) > R) continue; job.bodies.push({ ...this.#prop(t, o), f: 1 }); } } yield;
    // 樹:近的連根拔起,遠一點的倒
    const F = S.flora; job.trees = []; if (F?.X && !sag) for (let i = 0; i < F.n; i++) { const o = F.list[i], d = hypot(o.x - c.x, o.z - c.z); if (d < R * 2.3 && F.st.value.array[i * 12 + 3] > 0) job.trees.push({ i, d, o }); }
    for (const G of new Set([pool.g.attributes.position, pool.g.attributes.normal, pool.g.attributes.uv, pool.g.attributes.color, pool.g.attributes.mat, pool.g.attributes.pid, pool.g.index])) G.needsUpdate = true; job.ready = true; return job;
  }

  // 會動的物件此刻在世界座標裡的幾何(只有拆構件要用的欄位)
  #world(o) { const g = o.geometry.attributes, S0 = g.position.array, S1 = g.normal.array, n = S0.length / 3, P = new Float32Array(n * 3), N = new Int8Array(n * 4), e = o.matrixWorld.elements; for (let i = 0; i < n; i++) { const x = S0[i * 3], y = S0[i * 3 + 1], z = S0[i * 3 + 2], a = S1[i * 4], b = S1[i * 4 + 1], c = S1[i * 4 + 2]; for (let k = 0; k < 3; k++) { P[i * 3 + k] = e[k] * x + e[4 + k] * y + e[8 + k] * z + e[12 + k]; N[i * 4 + k] = max(-127, min(127, e[k] * a + e[4 + k] * b + e[8 + k] * c)); } } return { index: o.geometry.index, attributes: { ...g, position: { array: P }, normal: { array: N } } }; }
  #prop(t, o) { if (!t.bb) { const g = t.lods[0].geo; g.computeBoundingBox(); t.bb = g.boundingBox; } const D = t.data, s = D[o + 3], b = t.bb, cm = [(b.min.x + b.max.x) / 2 * s, (b.min.y + b.max.y) / 2 * s, (b.min.z + b.max.z) / 2 * s], q = [...D.subarray(o + 4, o + 8)], e = rot(q, cm); return { prop: t, i: o, p: [D[o] + e[0], D[o + 1] + e[1], D[o + 2] + e[2]], q, h: [(b.max.x - b.min.x) / 2 * s, (b.max.y - b.min.y) / 2 * s, (b.max.z - b.min.z) / 2 * s], cm }; }
  // 道具離開原位:記住原來的擺法,同一件不重複登記。回傳剛體編號
  #loose(b) { const pn = this.pn ?? 0, key = b.prop.id0 ??= ++this.ids || (this.ids = 1), k = key * 65536 + b.i; if (pn >= LOOSE || this.flung.has(k)) return -1; this.flung.add(k); this.pn = pn + 1; const i = NC + NT + pn, D = b.prop.data, old = D.slice(b.i, b.i + 8); this.kind[i] = 2; this.ref[i] = b; this.undo.push(() => { D.set(old, b.i); b.prop.buf.needsUpdate = true; }); return i; }
  body(i, b, vx, vy, vz, spin, drag, wait = 0) { const r = this.r; this.p.set(b.p, i * 3); this.q.set(b.q, i * 4); this.h.set(b.h, i * 3); this.v[i * 3] = vx; this.v[i * 3 + 1] = vy; this.v[i * 3 + 2] = vz; for (let q = 0; q < 3; q++) this.w[i * 3 + q] = (r() - 0.5) * 2 * spin; this.m[i * 4] = 0.12 + 0.22 * r(); this.m[i * 4 + 1] = drag; this.m[i * 4 + 2] = b.prop || this.wood.has(b.lay) ? 1 : 0; this.m[i * 4 + 3] = 0; this.wait[i] = wait; this.act[this.na++] = i; if (!wait) this.write(i, true); }
  gust(c, A, r0, r1, power = 1) {
    const L = [], r = this.r; for (const [name, t] of this.S.instancer.types) { if (!t.n || FIXED.test(name)) continue; const D = t.data; for (let i = 0; i < t.n; i++) { const o = i * 12, d = hypot(D[o] - c.x, D[o + 2] - c.z); if (!D[o + 3] || d < r0 || d > r1 || abs(D[o + 1] - c.y) > 3.5) continue; L.push([d, t, o, name]); } }
    for (const [d, t, o, name] of L) {
      const b = this.#prop(t, o), k = 1 - (d - r0) / (r1 - r0), vol = b.h[0] * b.h[1] * b.h[2] * 8, sail = /umbrella|matShade/.test(name); if (r() > 0.35 + k * 0.9) continue; const i = this.#loose(b); if (i < 0) continue;
      const a = Math.atan2(b.p[0] - c.x, b.p[2] - c.z) + (r() - 0.5) * 0.5, s = (4 + 13 * k) * power * (0.65 + 0.7 * r()) * (sail ? 1.25 : 1 / (1 + min(2, vol) * 0.9)); this.body(i, b, sin(a) * s, (1.6 + 3.8 * r() * (0.4 + k)) * (sail ? 1.5 : 1), cos(a) * s, (sail ? 3.5 : 7) * (0.5 + k), sail ? 0.8 : 0.25 + 0.2 * r(), max(1e-3, waveT(A, d)));
    }
  }

  // 一件構件 → 碎片幾何。小件照原樣,長的大的折成幾段
  #build(job, e) {
    const G = job.pool, g = G.g, A = g.attributes, P = A.position.array, N = A.normal.array, U = A.uv.array, C = A.color.array, M = A.mat.array, D = A.pid.array, I = g.index.array; if (e.clod) return this.#clod(job, e); if (e.tris) return this.saw(job, e); const sp = e.geo?.attributes, SP = sp?.position.array, SC = sp?.color.array, SM = sp?.mat.array, r = this.r, base = G.base, dark = 0.30 + 0.62 * r() ** 0.7;
    const box = (o, ax, h, lay, col, burst) => {   // o 中心、ax 三軸、h 半長
      if (G.np >= G.pm || G.nv + 24 > G.vm || G.ni + 36 > G.im) return; const pid = base + G.np++, tile = TILE[Object.keys(LAYER)[lay]] ?? 1.5, ou = r() * 7, ov = r() * 7, jag = [0, 1, 2, 3].map(() => [r() * min(0.14, h[0] * 0.3), r() * min(0.14, h[0] * 0.3)]);
      for (let d = 0; d < 3; d++) for (const s of [-1, 1]) { const u = (d + 1) % 3, w = (d + 2) % 3, o0 = G.nv; for (const [a, b] of [[-1, -1], [1, -1], [1, 1], [-1, 1]]) { const c = [0, 0, 0]; c[d] = s * h[d]; c[u] = a * h[u]; c[w] = b * h[w]; const j = jag[(c[1] > 0 ? 1 : 0) + (c[2] > 0 ? 2 : 0)]; c[0] += c[0] > 0 ? -j[0] : j[1]; const i = G.nv++; P[i * 3] = c[0]; P[i * 3 + 1] = c[1]; P[i * 3 + 2] = c[2]; N[i * 4] = d === 0 ? 127 * s : 0; N[i * 4 + 1] = d === 1 ? 127 * s : 0; N[i * 4 + 2] = d === 2 ? 127 * s : 0; const al = d === 0 ? c[1] : c[0], ac = d === 0 ? c[2] : d === 1 ? c[2] : c[1]; U[i * 2] = (ac + ou) / tile; U[i * 2 + 1] = (al + ov) / tile; for (let q = 0; q < 3; q++) C[i * 4 + q] = min(255, col[q] * dark * (d === 0 ? 1.25 : 1)); C[i * 4 + 3] = 235; M[i * 4] = lay; D[i] = pid; } const f = s > 0 ? [0, 1, 2, 0, 2, 3] : [0, 2, 1, 0, 3, 2]; for (const q of f) I[G.ni++] = o0 + q; }
      job.bodies.push({ pid, f: e.f, p: o, q: quat(ax), h: [...h], lay });
    };
    if (e.brick) { const a = r() * 6.28, b = (r() - 0.5) * 0.5, c = cos(a), s = sin(a); box([e.x, e.y, e.z], [[c, b, s], [-b * c, 1, -b * s], [-s, 0, c]].map(v => { const l = hypot(...v); return v.map(x => x / l); }), e.brick, e.lay, e.col); return; }
    if (e.chip) { const a = r() * 6.28, c = cos(a), s = sin(a), i = e.vi; box([e.x, e.y, e.z], [[c, 0, s], [0, 1, 0], [-s, 0, c]].map((v, k, A2) => k === 1 ? [0, 1, 0] : v), [0.22 + r() * 0.42, 0.03 + r() * 0.07, 0.16 + r() * 0.26], SM[i * 4], [SC[i * 4], SC[i * 4 + 1], SC[i * 4 + 2]]); return; }
    const SI = e.geo.index.array, seen = new Map(), vs = [], tr = []; for (let t = e.q.t0; t <= e.q.t1; t++) if (e.of[t] === e.k) for (let j = 0; j < 3; j++) { const v = SI[t * 3 + j]; let k = seen.get(v); if (k === undefined) { k = vs.length; seen.set(v, k); vs.push(v); } tr.push(k); }
    const m = [0, 0, 0], cv = [0, 0, 0, 0, 0, 0]; for (const v of vs) for (let k = 0; k < 3; k++) m[k] += SP[v * 3 + k] / vs.length; for (const v of vs) { const x = SP[v * 3] - m[0], y = SP[v * 3 + 1] - m[1], z = SP[v * 3 + 2] - m[2]; cv[0] += x * x; cv[1] += x * y; cv[2] += x * z; cv[3] += y * y; cv[4] += y * z; cv[5] += z * z; }
    const X = axes(cv), lo = [1e9, 1e9, 1e9], hi = [-1e9, -1e9, -1e9]; for (const v of vs) { const x = SP[v * 3] - m[0], y = SP[v * 3 + 1] - m[1], z = SP[v * 3 + 2] - m[2]; for (let k = 0; k < 3; k++) { const d = x * X[k][0] + y * X[k][1] + z * X[k][2]; if (d < lo[k]) lo[k] = d; if (d > hi[k]) hi[k] = d; } }
    const h = [0, 1, 2].map(k => max(0.008, (hi[k] - lo[k]) / 2)), o = [0, 1, 2].map(a => m[a] + X.reduce((s, q, k) => s + q[a] * (hi[k] + lo[k]) / 2, 0)), v0 = vs[0], lay = SM[v0 * 4];
    const n0 = h[0] > 1.35 ? ceil(h[0] / 0.85 * (0.8 + 0.5 * r())) : 1, n1 = h[1] > 0.62 ? ceil(h[1] / 0.42) : 1, n2 = h[2] > 0.7 ? ceil(h[2] / 0.5) : 1;
    if (n0 * n1 * n2 > 1) { let k = 0; const col = [SC[v0 * 4], SC[v0 * 4 + 1], SC[v0 * 4 + 2]]; for (let a = 0; a < n0; a++) for (let b = 0; b < n1; b++) for (let c = 0; c < n2; c++) { if (++k > 40) return; const t = [(a + 0.5) / n0 * 2 - 1, (b + 0.5) / n1 * 2 - 1, (c + 0.5) / n2 * 2 - 1], e2 = [h[0] / n0, h[1] / n1, h[2] / n2]; box([0, 1, 2].map(q => o[q] + X[0][q] * t[0] * h[0] + X[1][q] * t[1] * h[1] + X[2][q] * t[2] * h[2]), X, e2.map((q, j) => q * (j ? 0.96 : 1)), lay, col.map(q => q * (0.85 + 0.3 * r()))); } return; }
    if (G.np >= G.pm || G.nv + vs.length > G.vm || G.ni + tr.length > G.im) return; const pid = base + G.np++, o0 = G.nv, SN = sp.normal.array, SU = sp.uv.array;
    for (const v of vs) { const i = G.nv++, x = SP[v * 3] - o[0], y = SP[v * 3 + 1] - o[1], z = SP[v * 3 + 2] - o[2], a = SN[v * 4], b = SN[v * 4 + 1], c = SN[v * 4 + 2]; for (let k = 0; k < 3; k++) { P[i * 3 + k] = x * X[k][0] + y * X[k][1] + z * X[k][2]; N[i * 4 + k] = a * X[k][0] + b * X[k][1] + c * X[k][2]; C[i * 4 + k] = SC[v * 4 + k] * dark; } C[i * 4 + 3] = SC[v * 4 + 3]; U[i * 2] = SU[v * 2]; U[i * 2 + 1] = SU[v * 2 + 1]; M[i * 4] = SM[v * 4]; D[i] = pid; }
    for (const t of tr) I[G.ni++] = o0 + t; job.bodies.push({ pid, f: e.f, p: o, q: quat(X), h, lay });
  }

  // 船的構件:照它真正的形狀鋸成幾段。彎的船板切出來還是薄薄一片、順著弧度;斷口參差,露出淺色的新木
  saw(job, e) {
    const sp = e.geo.attributes, SP = sp.position.array, SN = sp.normal.array, r = this.r, T = e.tris, n = T.length / 3, m = [0, 0, 0], cv = [0, 0, 0, 0, 0, 0], U = [...new Set(T)]; for (const v of U) for (let k = 0; k < 3; k++) m[k] += SP[v * 3 + k] / U.length; for (const v of U) { const x = SP[v * 3] - m[0], y = SP[v * 3 + 1] - m[1], z = SP[v * 3 + 2] - m[2]; cv[0] += x * x; cv[1] += x * y; cv[2] += x * z; cv[3] += y * y; cv[4] += y * z; cv[5] += z * z; }
    const X = axes(cv), lo = [1e9, 1e9, 1e9], hi = [-1e9, -1e9, -1e9]; for (const v of U) for (let k = 0; k < 3; k++) { const d = (SP[v * 3] - m[0]) * X[k][0] + (SP[v * 3 + 1] - m[1]) * X[k][1] + (SP[v * 3 + 2] - m[2]) * X[k][2]; if (d < lo[k]) lo[k] = d; if (d > hi[k]) hi[k] = d; }
    // 薄片(船板、甲板、篷)要補背面和厚度;方料、圓桿本來就是封閉的
    const sum = [0, 0, 0]; let area = 0, span = 0; for (let t = 0; t < n; t++) { const [a, b, c] = [T[t * 3] * 3, T[t * 3 + 1] * 3, T[t * 3 + 2] * 3], ux = SP[b] - SP[a], uy = SP[b + 1] - SP[a + 1], uz = SP[b + 2] - SP[a + 2], vx = SP[c] - SP[a], vy = SP[c + 1] - SP[a + 1], vz = SP[c + 2] - SP[a + 2], q = 0.5 * hypot(uy * vz - uz * vy, uz * vx - ux * vz, ux * vy - uy * vx); area += q; for (let k = 0; k < 3; k++) sum[k] += SN[a + k] * q / 127; const ta = SP[a] * X[0][0] + SP[a + 1] * X[0][1] + SP[a + 2] * X[0][2], tb = SP[b] * X[0][0] + SP[b + 1] * X[0][1] + SP[b + 2] * X[0][2], tc = SP[c] * X[0][0] + SP[c + 1] * X[0][1] + SP[c + 2] * X[0][2]; span = max(span, max(ta, tb, tc) - min(ta, tb, tc)); }
    const coarse = area / n > 0.16, flat = hypot(...sum) > area * 0.35, len = hi[0] - lo[0], wid = hi[1] - lo[1], big = e.torn ? 4.5 : e.long ?? (e.soft ? 2.6 : 1.7), dark = e.torn ? 0.85 + 0.2 * r() : 0.55 + 0.55 * r() ** 0.7;
    if (coarse && flat && !e.soft) { const w = 0.20 + 0.12 * r(), k = max(1, Math.round(wid / w)), g = max(1, area / (len * wid)) ** -1; for (let i = 0; i < k; i++) { if (area < len * wid * 0.7 && r() > area / (len * wid) + 0.15) continue; const a = lo[1] + wid * i / k; this.#planks(job, { ...e, th: 0.03 }, m, X, [lo[0], a, -0.02], [hi[0], a + wid / k * 0.94, 0.02], dark * (0.85 + 0.3 * r())); } return; }
    if (len < big * 1.35 && wid < 1.5 || span > len * 0.6 && !flat) { if (len < big * 1.35 || !flat && len < 2.2) return this.slab(job, e, T, flat, dark); return this.#planks(job, e, m, X, lo, hi, dark); }
    // 沿長向(太寬的也沿寬向)挑幾個斷點,三角形照重心分堆
    const cut = (a, b, l) => { const C = []; for (let x = a + l * (0.55 + 0.75 * r()); x < b - l * 0.4; x += l * (0.55 + 0.9 * r())) C.push(x); return C; }, A = cut(lo[0], hi[0], big), B = wid > 1.5 ? cut(lo[1], hi[1], e.torn ? 3.5 : e.soft ? 1.6 : 0.34) : [], G = new Map(), at = (C, x) => { let i = 0; while (i < C.length && x > C[i]) i++; return i; };
    for (let t = 0; t < n; t++) { const u = t + 1 < n ? twin(T, t, t + 1) : 0, x = [0, 1, 2].map(k => (u ? (SP[T[t * 3] * 3 + k] + SP[T[t * 3 + 2] * 3 + k]) / 2 : (SP[T[t * 3] * 3 + k] + SP[T[t * 3 + 1] * 3 + k] + SP[T[t * 3 + 2] * 3 + k]) / 3) - m[k]), i = at(A, x[0] * X[0][0] + x[1] * X[0][1] + x[2] * X[0][2]), j = at(B, x[0] * X[1][0] + x[1] * X[1][1] + x[2] * X[1][2]), k = i * 64 + j; let L = G.get(k); if (!L) G.set(k, L = []); L.push(T[t * 3], T[t * 3 + 1], T[t * 3 + 2]); if (u) { L.push(T[u * 3], T[u * 3 + 1], T[u * 3 + 2]); t++; } }
    for (const L of G.values()) this.slab(job, e, L, flat, dark * (0.9 + 0.2 * r()));
  }
  // 筆直的長料:鋸成幾根,兩頭劈裂
  #planks(job, e, m, X, lo, hi, dark) {
    const G = job.pool, r = this.r, sp = e.geo.attributes, v0 = e.tris[0], lay = sp.mat.array[v0 * 4], col = [0, 1, 2].map(k => sp.color.array[v0 * 4 + k] * dark), H = [0, 1, 2].map(k => max(0.012, (hi[k] - lo[k]) / 2)), o = [0, 1, 2].map(a => m[a] + X.reduce((s, q, k) => s + q[a] * (hi[k] + lo[k]) / 2, 0)); let t = -H[0]; while (t < H[0] - 0.1) { let l = (1.1 + 1.5 * r()) * (e.long ? 1.5 : 1); if (H[0] - t - l < 0.5) l = H[0] - t; const c = t + l / 2; this.stick(job, e, [0, 1, 2].map(k => o[k] + X[0][k] * c), X, [l / 2, H[1], H[2]], lay, col); t += l; }
  }
  // 一根方料,端面劈成幾道長短不一的木刺
  stick(job, e, o, X, h, lay, col) {
    const G = job.pool, A = G.g.attributes, P = A.position.array, N = A.normal.array, U = A.uv.array, C = A.color.array, M = A.mat.array, D = A.pid.array, I = G.g.index.array, r = this.r, n = max(2, min(5, ceil(h[1] / 0.05))); if (G.np >= G.pm || G.nv + n * 24 > G.vm || G.ni + n * 36 > G.im) return; const pid = G.base + G.np++, tile = TILE[Object.keys(LAYER)[lay]] ?? 1.5, ou = r() * 7;
    for (let q = 0; q < n; q++) { const y0 = -h[1] + 2 * h[1] * q / n, y1 = y0 + 2 * h[1] / n, j = min(0.30, h[0] * 0.35), a = -h[0] + j * r(), b = h[0] - j * r(), z = h[2], F = [[[a, y0, z], [b, y0, z], [b, y1, z], [a, y1, z], [0, 0, 1]], [[b, y0, -z], [a, y0, -z], [a, y1, -z], [b, y1, -z], [0, 0, -1]], [[a, y1, z], [b, y1, z], [b, y1, -z], [a, y1, -z], [0, 1, 0]], [[a, y0, -z], [b, y0, -z], [b, y0, z], [a, y0, z], [0, -1, 0]], [[b, y0, z], [b, y0, -z], [b, y1, -z], [b, y1, z], [1, 0, 0]], [[a, y0, -z], [a, y0, z], [a, y1, z], [a, y1, -z], [-1, 0, 0]]];
      F.forEach((f, w) => { const o0 = G.nv, k = w > 3 ? 1.55 : 1; for (let i = 0; i < 4; i++) { const v = G.nv++, p = f[i]; for (let d = 0; d < 3; d++) { P[v * 3 + d] = p[d]; N[v * 4 + d] = f[4][d] * 127; C[v * 4 + d] = min(255, col[d] * k); } C[v * 4 + 3] = 235; U[v * 2] = (w < 2 ? p[1] : p[2]) / tile + ou; U[v * 2 + 1] = (w > 3 ? p[1] : p[0]) / tile; M[v * 4] = lay; D[v] = pid; } for (const i of [0, 1, 2, 0, 2, 3]) I[G.ni++] = o0 + i; }); }
    job.bodies.push({ pid, f: e.f, p: o, q: quat(X), h: [...h], lay });
  }
  // 一片真的板:原來那幾個三角形當正面,往裡複製一份當背面,邊緣補上厚度
  slab(job, e, T, flat, dark) {
    const G = job.pool, A = G.g.attributes, P = A.position.array, N = A.normal.array, U = A.uv.array, C = A.color.array, M = A.mat.array, D = A.pid.array, I = G.g.index.array, r = this.r, sp = e.geo.attributes, SP = sp.position.array, SN = sp.normal.array, SU = sp.uv.array, SC = sp.color.array, SM = sp.mat.array, id = new Map(), vs = [], tr = []; for (const v of T) { let k = id.get(v); if (k === undefined) { id.set(v, k = vs.length); vs.push(v); } tr.push(k); }
    const n = vs.length, rim = [], th = flat ? (e.soft ? 0.03 : 0.055) : 0; if (flat) { const E = new Map(); for (let t = 0; t < tr.length; t += 3) for (let j = 0; j < 3; j++) { const a = tr[t + j], b = tr[t + (j + 1) % 3], k = a < b ? a * 65536 + b : b * 65536 + a; E.set(k, E.has(k) ? null : [a, b]); } for (const q of E.values()) if (q) rim.push(q); } if (G.np >= G.pm || G.nv + n * 2 + rim.length * 4 > G.vm || G.ni + tr.length * 2 + rim.length * 6 > G.im) return;
    const Q = vs.map(v => [SP[v * 3], SP[v * 3 + 1], SP[v * 3 + 2]]), W = vs.map(v => { const x = SN[v * 4], y = SN[v * 4 + 1], z = SN[v * 4 + 2], l = hypot(x, y, z) || 1; return [x / l, y / l, z / l]; }), m = [0, 0, 0], cv = [0, 0, 0, 0, 0, 0]; for (const q of Q) for (let k = 0; k < 3; k++) m[k] += q[k] / n; for (const q of Q) { const x = q[0] - m[0], y = q[1] - m[1], z = q[2] - m[2]; cv[0] += x * x; cv[1] += x * y; cv[2] += x * z; cv[3] += y * y; cv[4] += y * z; cv[5] += z * z; } const X = axes(cv), S = (q, k) => (q[0] - m[0]) * X[k][0] + (q[1] - m[1]) * X[k][1] + (q[2] - m[2]) * X[k][2];
    // 斷口的點沿長向亂推,劈成木刺
    if (flat && !e.soft) { let a = 1e9, b = -1e9; for (const q of Q) { const t = S(q, 0); a = min(a, t); b = max(b, t); } const l = b - a, on = new Set(rim.flat()); if (l > 0.5) for (const i of on) { const t = S(Q[i], 0), end = t < a + l * 0.1 ? -1 : t > b - l * 0.1 ? 1 : 0; if (end) { const d = end * (r() * 0.42 - 0.18) * min(1, l * 0.5); for (let k = 0; k < 3; k++) Q[i][k] += X[0][k] * d; } } }
    const B = Q.map((q, i) => [q[0] - W[i][0] * th, q[1] - W[i][1] * th, q[2] - W[i][2] * th]), lo = [1e9, 1e9, 1e9], hi = [-1e9, -1e9, -1e9]; for (const q of th ? [...Q, ...B] : Q) for (let k = 0; k < 3; k++) { const d = S(q, k); if (d < lo[k]) lo[k] = d; if (d > hi[k]) hi[k] = d; } const c = [0, 1, 2].map(k => (lo[k] + hi[k]) / 2), h = [0, 1, 2].map(k => max(0.012, (hi[k] - lo[k]) / 2)), o = [0, 1, 2].map(a => m[a] + X[0][a] * c[0] + X[1][a] * c[1] + X[2][a] * c[2]), pid = G.base + G.np++, o0 = G.nv;
    const put = (q, w, sg, v, k, a) => { const i = G.nv++; for (let d = 0; d < 3; d++) { P[i * 3 + d] = S(q, d) - c[d]; N[i * 4 + d] = sg * 127 * (w[0] * X[d][0] + w[1] * X[d][1] + w[2] * X[d][2]); C[i * 4 + d] = min(255, SC[v * 4 + d] * k); } C[i * 4 + 3] = a; U[i * 2] = SU[v * 2]; U[i * 2 + 1] = SU[v * 2 + 1]; M[i * 4] = SM[v * 4]; D[i] = pid; return i; };
    for (let i = 0; i < n; i++) put(Q[i], W[i], 1, vs[i], dark, SC[vs[i] * 4 + 3]); for (const t of tr) I[G.ni++] = o0 + t; if (th) { const b0 = G.nv; for (let i = 0; i < n; i++) put(B[i], W[i], -1, vs[i], dark * 1.12, 225); for (let t = 0; t < tr.length; t += 3) { I[G.ni++] = b0 + tr[t]; I[G.ni++] = b0 + tr[t + 2]; I[G.ni++] = b0 + tr[t + 1]; }
      for (const [a, b] of rim) { const u = [0, 1, 2].map(k => Q[b][k] - Q[a][k]), w = W[a], s = [u[1] * w[2] - u[2] * w[1], u[2] * w[0] - u[0] * w[2], u[0] * w[1] - u[1] * w[0]], l = hypot(...s) || 1, k = [s[0] / l, s[1] / l, s[2] / l], i = put(Q[a], k, 1, vs[a], dark * 1.6, 235); put(Q[b], k, 1, vs[b], dark * 1.6, 235); put(B[b], k, 1, vs[b], dark * 1.5, 235); put(B[a], k, 1, vs[a], dark * 1.5, 235); for (const j of [0, 2, 1, 0, 3, 2]) I[G.ni++] = i + j; } }
    job.bodies.push({ pid, f: e.f, p: o, q: quat(X), h, lay: SM[vs[0] * 4], torn: e.torn, thin: true });
  }

  // 土塊:捏歪的二十面體,每面一個法線
  #clod(job, e) {
    const G = job.pool, A = G.g.attributes, P = A.position.array, N = A.normal.array, U = A.uv.array, C = A.color.array, M = A.mat.array, D = A.pid.array, I = G.g.index.array, r = this.r, s = e.clod, h = [s, s * (0.6 + 0.35 * r()), s * (0.5 + 0.4 * r())]; if (G.np >= G.pm || G.nv + 240 > G.vm || G.ni + 240 > G.im) return; const pid = G.base + G.np++, S2 = s > 0.15 ? ICO2 : ICO, lay = LAYER.rammed ?? 0, k = 0.30 + 0.55 * r(), wet = r() < 0.3 ? 0.55 : 1, o1 = r() * 9, o2 = r() * 9, W = S2[0].map(p => { const l = 0.70 + 0.30 * r() + 0.20 * sin(p[0] * 2.6 + o1) * sin(p[1] * 2.9 + o2) + 0.10 * sin(p[2] * 5.3 + o1); return [p[0] * h[0] * l, p[1] * h[1] * l, p[2] * h[2] * l]; });
    for (const t of S2[1]) { const [a, b, c] = t.map(i => W[i]), u = [b[0] - a[0], b[1] - a[1], b[2] - a[2]], v = [c[0] - a[0], c[1] - a[1], c[2] - a[2]], n = [u[1] * v[2] - u[2] * v[1], u[2] * v[0] - u[0] * v[2], u[0] * v[1] - u[1] * v[0]], l = 127 / (hypot(...n) || 1), q = k * wet * (0.85 + 0.3 * r()); for (const p of [a, b, c]) { const i = G.nv++; for (let q = 0; q < 3; q++) { P[i * 3 + q] = p[q]; N[i * 4 + q] = n[q] * l; } U[i * 2] = p[0] + p[1]; U[i * 2 + 1] = p[2] - p[1]; C[i * 4] = 118 * q; C[i * 4 + 1] = 100 * q; C[i * 4 + 2] = 82 * q; C[i * 4 + 3] = 230; M[i * 4] = lay; D[i] = pid; I[G.ni++] = i; } }
    const a = r() * 6.28; job.bodies.push({ pid, f: 1, p: [e.x, e.y, e.z], q: [0, sin(a), 0, cos(a)], h: h.map(x => x * 0.85), lay, clod: true });
  }

  // 這一場堆在哪裡:瓦礫堆高的格子以主落點為中心
  focus(c) { if (hypot(c.x - this.pc[0], c.z - this.pc[1]) > 8) { this.pile.fill(0); this.pc = [c.x, c.z]; } }

  // ───── 撞擊 ─────
  // power 1 = 主隕石。回傳可以當火種的碎片編號
  fire(job, power = 1, ships = []) {
    const S = this.S, { c, R, pool: G } = job, r = this.r, tb = NC + G.i * TILES, L = G.tiles; this.#open(job); const seeds = [], move = new Map(ships.map(s => [s, null])); for (const h of job.hulks ?? []) if (move.has(h.ship)) { h.launch(c, power); this.hulks.add(h); } for (const s of ships) this.undo.push(() => s.mend());
    for (const b of job.bodies) {
      if (b.ship) { if (!move.has(b.ship)) continue; let D = move.get(b.ship); if (!D) move.set(b.ship, D = _m2.copy(b.M).invert().premultiply(b.ship.v.matrix).clone()); _x.fromArray(b.p).applyMatrix4(D); b.p = [_x.x, _x.y, _x.z]; _q.setFromRotationMatrix(D); _q2.fromArray(b.q).premultiply(_q); b.q = [_q2.x, _q2.y, _q2.z, _q2.w]; }
      let i; if (b.pid !== undefined) { i = b.pid; this.kind[i] = 0; } else if (b.tile !== undefined) { i = tb + b.tile; this.kind[i] = 1; this.ref[i] = [L, b.tile]; L.C.array.set(b.cell, b.tile * 2); } else { i = this.#loose(b); if (i < 0) continue; }
      const dx = b.p[0] - c.x, dy = b.p[1] - c.y + 0.35 * R, dz = b.p[2] - c.z, d = max(1.2, hypot(dx, dy, dz)), k = min(1, d / R), big = max(b.h[0], b.h[1]), vol = b.h[0] * b.h[1] * b.h[2] * 8, soft = b.lay === LAYER.thatch || b.lay === LAYER.reed || b.lay === LAYER.mat;
      let s = b.f === 1 ? (26 - 15 * k) / (1 + max(0, d - R) / 14) * power * (0.55 + 0.75 * r()) / (1 + 0.35 * min(3, vol * 6)) : 1.2 * r(); if (b.f === 1 && r() < 0.10) s *= 1.55; if (b.ship && r() < 0.55) s *= 0.22 + 0.4 * r(); const u = b.f === 1 ? 0.35 + 0.75 * r() : 0; let vx = dx / d * s + (r() - 0.5) * 3, vy = dy / d * s * (0.9 + u) + (b.f === 1 ? 2.5 * r() : 0), vz = dz / d * s + (r() - 0.5) * 3; if (b.clod) { const a = Math.atan2(dx, dz) + (r() - 0.5) * 1.6, low = r() < 0.62, e = low ? 0.06 + 0.42 * r() : 0.5 + 0.9 * r(), q = (low ? 14 + 40 * r() ** 1.3 : 6 + 28 * r() ** 1.8) * power / (1 + 0.5 * min(1.5, vol * 9)); vx = sin(a) * cos(e) * q; vy = sin(e) * q; vz = cos(a) * cos(e) * q; } if (b.torn) { vx *= 0.55; vz *= 0.55; vy = max(vy * 0.6, 7 + 7 * r()) * power; }   // 多半貼著地面高速射出
      this.body(i, b, vx, vy, vz, (b.f === 1 ? 9 : 1.6) / (0.35 + big), b.torn ? 0.75 : soft ? 1.1 : (b.thin ? 0.28 : 0.10) + 0.25 * r()); if (b.pid !== undefined && b.f === 1 && big > 0.35 && this.wood.has(b.lay)) seeds.push(i);
    }
    this.#show(job); this.#trees(job, power); return seeds;
  }
  // 燒透的屋架:換成拆開的構件,整片往下沉再散開
  sag(job, o) {
    this.#open(job); const L = [], { pool: G } = job, tb = NC + G.i * TILES; for (const b of job.bodies) { let i; if (b.pid !== undefined) { i = b.pid; this.kind[i] = 0; } else if (b.tile !== undefined) { i = tb + b.tile; this.kind[i] = 1; this.ref[i] = [G.tiles, b.tile]; G.tiles.C.array.set(b.cell, b.tile * 2); } else continue; this.p.set(b.p, i * 3); this.q.set(b.q, i * 4); this.h.set(b.h, i * 3); this.write(i, true); L.push({ ...b, i }); } if (!L.length) return null;
    let x = 0, y = 0, z = 0; for (const b of L) { x += b.p[0] / L.length; y += b.p[1] / L.length; z += b.p[2] / L.length; } const a = this.r() * 6.28, f = { L, t: 0, a: 0, wa: 0, vy: 0, dy: 0, ax: [cos(a), 0, sin(a)], piv: [x, y, z], big: false, hold: 0.8, drop: 0.5, tilt: 0.10 + 0.25 * this.r(), x, y, z, ...o }; this.slumps.push(f); this.#show(job); return f;
  }
  // 把這一場要拆的從原處抽掉
  #open(job) {
    const G = job.pool; if (G.used) this.#clear(G); G.used = true;
    // 索引分批上傳(每幀兩塊),躲在火光裡看不出來
    for (const e of job.edits) { const I = e.geo.index.array, old = new Uint32Array(e.dead.length * 3); e.dead.forEach((t, k) => { for (let j = 0; j < 3; j++) { old[k * 3 + j] = I[t * 3 + j]; I[t * 3 + j] = 0; } }); this.queue.push(e.geo.index); this.undo.push(() => { e.dead.forEach((t, k) => { for (let j = 0; j < 3; j++) I[t * 3 + j] = old[k * 3 + j]; }); e.geo.index.needsUpdate = true; }); }
    for (const t of job.tiles) { const A = t.A.array, y0 = t.hit.map(([i]) => A[i * 4 + 1]); for (const [i] of t.hit) A[i * 4 + 1] = -999; this.queue.push(t.A); this.undo.push(() => { t.hit.forEach(([i], k) => { A[i * 4 + 1] = y0[k]; }); t.A.needsUpdate = true; }); }
    const D = this.D; for (let i = G.i * PMAX; i < (G.i + 1) * PMAX; i++) D[i * 16 + 3] = D[i * 16 + 11] = 0; const L = G.tiles; L.A.array.fill(0); L.A0.array.fill(0);
  }
  #show(job) { const G = job.pool, L = G.tiles; G.g.setDrawRange(0, G.ni); G.main.visible = G.cast.visible = true; L.mesh.visible = L.caster.visible = job.bodies.some(b => b.tile !== undefined); L.C.needsUpdate = true; this.#flush(); }
  #trees(job, power) {
    const F = this.S.flora, { c, R } = job; if (!F?.X) return; const A = F.st.value.array; this.fall ??= []; for (const { i, d, o } of job.trees) {
      const k = i * 12, old = A.slice(k, k + 8), X = F.X.slice(i * 5, i * 5 + 5), a = Math.atan2(o.x - c.x, o.z - c.z) + (this.r() - 0.5) * 0.5; if (d > R * 1.15 && this.r() < (d / R - 1.15) * 0.75) continue; this.undo.push(() => { A.set(old, k); F.X.set(X, i * 5); F.st.value.needsUpdate = true; });
      const fly = d < R * 0.95; this.fall.push({ i, k, q0: old.slice(4, 8), ax: cos(a), az: -sin(a), a: 0, w: (fly ? 2.6 : 1.5) * power * (1.2 - 0.3 * d / R), max: 1.35 + this.r() * 0.18, t: 0, x: o.x, y: o.y, z: o.z, vx: fly ? sin(a) * 13 * (1.25 - d / R) : 0, vz: fly ? cos(a) * 13 * (1.25 - d / R) : 0, vy: fly ? 9 : 0, wait: d / 90 }); }
  }

  // ───── 每幀 ─────
  update(dt) {
    for (let k = 0; k < 2 && this.queue.length; k++) this.queue.shift().needsUpdate = true; if (this.fall?.length) this.#topple(dt); for (const h of this.hulks) h.update(dt); this.keep?.update(dt); if (this.slumps.length && dt > 0) this.slumps = this.slumps.filter(f => slump(this, f, min(dt, 0.034), this.onCrash)); if (!this.na && !this.dD || dt <= 0) return; dt = min(dt, 0.034); const { p, v, q, w, h, m, act, kind } = this, G = this.S.ground, B = this.S.bastion, nav = this.S.life?.nav, film = this.S.rigOff && this.S.doom?.busy, cam = this.S.camera.position; let n = 0, hits = 0;
    for (let a = 0; a < this.na; a++) {
      const i = act[a], i3 = i * 3, i4 = i * 4; if (this.wait[i] > 0) { this.wait[i] -= dt; act[n++] = i; continue; } let x = p[i3], y = p[i3 + 1], z = p[i3 + 2], vx = v[i3], vy = v[i3 + 1], vz = v[i3 + 2]; const dr = Math.exp(-m[i4 + 1] * dt); vx *= dr; vz *= dr; vy = vy * dr - 9.81 * dt; x += vx * dt; y += vy * dt; z += vz * dt;
      let wx = w[i3], wy = w[i3 + 1], wz = w[i3 + 2], qx = q[i4], qy = q[i4 + 1], qz = q[i4 + 2], qw = q[i4 + 3]; const hd = dt * 0.5; const nx = qx + hd * (wx * qw + wy * qz - wz * qy), ny = qy + hd * (wy * qw + wz * qx - wx * qz), nz = qz + hd * (wz * qw + wx * qy - wy * qx), nw = qw - hd * (wx * qx + wy * qy + wz * qz), ql = 1 / sqrt(nx * nx + ny * ny + nz * nz + nw * nw); qx = nx * ql; qy = ny * ql; qz = nz * ql; qw = nw * ql;
      // 三個軸在世界的高度分量,以及這個姿勢的半高
      const a0 = 2 * (qx * qy + qw * qz), a1 = 1 - 2 * (qx * qx + qz * qz), a2 = 2 * (qy * qz - qw * qx), hh = abs(a0) * h[i3] + abs(a1) * h[i3 + 1] + abs(a2) * h[i3 + 2]; let gy = G.y(x, z), rest = false, bh = -1e3; if (B && x < -128 && x > -186) { bh = B.height(x, z); if (bh > gy) gy = bh; } if (nav && abs(x) < 18 && abs(z) < 18) { const d = nav.y(x, z); if (y > d - 0.7) gy = d; }
      if (gy < -0.15 && y - hh < 0) {   // 落水:木頭浮著漂,磚瓦沉下去
        if (vy < -5 && hits < 3 && y > -0.6) { hits++; this.onHit?.('water', x, 0, z, -vy, max(h[i3], h[i3 + 1])); } if (m[i4 + 2]) { const t = 0.03 + min(0.08, hh * 0.4) + 0.012 * sin(i * 3.1 + x); vy += (t - y) * 30 * dt; vy *= Math.exp(-5 * dt); vx *= Math.exp(-1.4 * dt); vz *= Math.exp(-1.4 * dt); wx *= Math.exp(-3 * dt); wy *= Math.exp(-1.5 * dt); wz *= Math.exp(-3 * dt); { const k = h[i3 + 2] <= h[i3 + 1] ? 2 : 1, ay = k === 2 ? a2 : a1, axx = k === 2 ? 2 * (qx * qz + qw * qy) : 2 * (qx * qy - qw * qz), azz = k === 2 ? 1 - 2 * (qx * qx + qy * qy) : 2 * (qy * qz + qw * qx), sg = ay < 0 ? -1 : 1, K = 14 * dt; wx += -azz * sg * K; wz += axx * sg * K; } m[i4 + 3] += dt; if (m[i4 + 3] > 9) rest = true; } else { vx *= 0.9; vz *= 0.9; vy *= 0.92; if (y < gy - 0.3 || y < -1.6) { y = -9; rest = true; } }
      } else {
        const cx = floor((x - this.pc[0]) / PC + PILE / 2), cz = floor((z - this.pc[1]) / PC + PILE / 2), ins = cx > 0 && cz > 0 && cx < PILE - 1 && cz < PILE - 1, pi = cz * PILE + cx, fl = gy + (ins ? this.pile[pi] : 0) + hh;
        if (y < fl) {
          if (bh === gy) { const ex = B.height(x + 0.5, z) - B.height(x - 0.5, z), ez = B.height(x, z + 0.5) - B.height(x, z - 0.5), el = hypot(ex, ez); if (el > 0.9) { const k = min(1, el - 0.9) * 16 * dt / el; vx -= ex * k; vz -= ez * k; m[i4 + 3] = 0; if (y < gy - 1.2) { p[i3] = x - ex / el * 0.14; p[i3 + 1] = y; p[i3 + 2] = z - ez / el * 0.14; v[i3] = vx; v[i3 + 1] = vy; v[i3 + 2] = vz; this.write(i, false); act[n++] = i; continue; } } }
          const s = hypot(vx, vz); y += min(fl - y, max(0.02, 3 * dt)); if (y < gy + hh * 0.5) y = gy + hh * 0.5; if (vy < 0) { if (vy < -3.5 && hits < 3) { hits++; this.onHit?.(kind[i] === 1 ? 'tile' : 'wood', x, y, z, -vy, max(h[i3], h[i3 + 1])); } const e = m[i4]; vy = -vy * e; vx *= 0.62; vz *= 0.62; const j = min(6, s * 0.5 + abs(vy)) * 0.5; wx = wx * 0.45 + (this.r() - 0.5) * j; wy *= 0.6; wz = wz * 0.45 + (this.r() - 0.5) * j; }
          // 往最平的一面躺下
          const k = h[i3 + 2] <= h[i3 + 1] ? 2 : 1, ay = k === 2 ? a2 : a1, axx = k === 2 ? 2 * (qx * qz + qw * qy) : 2 * (qx * qy - qw * qz), azz = k === 2 ? 1 - 2 * (qx * qx + qy * qy) : 2 * (qy * qz + qw * qx), sg = ay < 0 ? -1 : 1, K = 26 * dt; wx += -azz * sg * K; wz += axx * sg * K; const f = Math.exp(-7 * dt); vx *= f; vz *= f; wx *= Math.exp(-5 * dt); wy *= Math.exp(-6 * dt); wz *= Math.exp(-5 * dt); m[i4 + 3] += dt;
          if (m[i4 + 3] > 0.5 && vx * vx + vy * vy + vz * vz < 0.12 && wx * wx + wz * wz < 0.5 && abs(ay) > 0.9 || m[i4 + 3] > 3.2) { rest = true; if (ins) { const top = y + hh - gy, rr = min(2, floor(h[i3] / PC)); for (let b = -rr; b <= rr; b++) for (let c = -rr; c <= rr; c++) { const o = pi + b * PILE + c; if (o > 0 && o < PILE * PILE) this.pile[o] = min(1.5, max(this.pile[o], top * 0.6)); } } }
        }
      }
      if (film) { const ex = x - cam.x, ey = y - cam.y, ez = z - cam.z, e2 = ex * ex + ey * ey + ez * ez, er = 1.5 + h[i3] * 1.3; if (e2 < er * er) { const e = er / (sqrt(e2) + 1e-3); x = cam.x + ex * e; y = max(gy, cam.y + ey * e); z = cam.z + ez * e; vx += ex * 6; vz += ez * 6; } }
      p[i3] = x; p[i3 + 1] = y; p[i3 + 2] = z; v[i3] = vx; v[i3 + 1] = vy; v[i3 + 2] = vz; w[i3] = wx; w[i3 + 1] = wy; w[i3 + 2] = wz; q[i4] = qx; q[i4 + 1] = qy; q[i4 + 2] = qz; q[i4 + 3] = qw; this.write(i, false); if (rest) { v[i3] = v[i3 + 1] = v[i3 + 2] = 0; (this.settle ??= []).push(i); } else act[n++] = i;
    }
    this.na = n; this.#flush();
  }
  // 停下來的那一幀之後再寫一次,讓「上一幀」等於現在,抗鋸齒才不會拖影
  write(i, fresh) {
    const { p, q } = this, k = this.kind[i], i3 = i * 3, i4 = i * 4; if (k === 0) { const D = this.D, o = i * 16; if (fresh) { D[o + 8] = p[i3]; D[o + 9] = p[i3 + 1]; D[o + 10] = p[i3 + 2]; D[o + 12] = q[i4]; D[o + 13] = q[i4 + 1]; D[o + 14] = q[i4 + 2]; D[o + 15] = q[i4 + 3]; } else for (let j = 0; j < 8; j++) D[o + 8 + j] = D[o + j]; D[o] = p[i3]; D[o + 1] = p[i3 + 1]; D[o + 2] = p[i3 + 2]; D[o + 3] = D[o + 11] = 1; D[o + 4] = q[i4]; D[o + 5] = q[i4 + 1]; D[o + 6] = q[i4 + 2]; D[o + 7] = q[i4 + 3]; this.dD = true; }
    else if (k === 1) { const [L, t] = this.ref[i], A = L.A.array, Q = L.Q.array, B = L.A0.array, E = L.Q0.array, o = t * 4; for (let j = 0; j < 4; j++) { B[o + j] = fresh ? (j < 3 ? p[i3 + j] : 1) : A[o + j]; E[o + j] = fresh ? q[i4 + j] : Q[o + j]; } A[o] = p[i3]; A[o + 1] = p[i3 + 1]; A[o + 2] = p[i3 + 2]; A[o + 3] = B[o + 3] = 1; for (let j = 0; j < 4; j++) Q[o + j] = q[i4 + j]; (this.dT ??= new Set()).add(L); }
    else { const b = this.ref[i], D = b.prop.data, qq = [q[i4], q[i4 + 1], q[i4 + 2], q[i4 + 3]], e = rot(qq, b.cm); D[b.i] = p[i3] - e[0]; D[b.i + 1] = p[i3 + 1] - e[1]; D[b.i + 2] = p[i3 + 2] - e[2]; D.set(qq, b.i + 4); (this.dP ??= new Set()).add(b.prop); }
  }
  #flush() {
    if (this.settle?.length) { for (const i of this.settle) this.write(i, true); this.settle.length = 0; }
    if (this.dD) { this.buf.clearUpdateRanges(); for (const G of this.keep?.G ? [...this.pools, this.keep.G] : this.pools) if (G.used) this.buf.addUpdateRange(G.base * 16, G.np * 16); this.buf.needsUpdate = true; this.dD = false; }   // 只上傳用到的那幾池
    if (this.dT) { for (const L of this.dT) for (const k of ['A', 'Q', 'A0', 'Q0']) L[k].needsUpdate = true; this.dT.clear(); } if (this.dP?.size) { for (const t of this.dP) t.buf.needsUpdate = true; this.dP.clear(); this.S.instancer.last.set(1e9, 0, 0); }
  }
  #topple(dt) {
    const F = this.S.flora, A = F.st.value.array; for (const f of this.fall) { if ((f.wait -= dt) > 0) continue; if (f.vy !== 0 || f.vx) { f.vy -= 9.81 * dt; f.x += f.vx * dt; f.y += f.vy * dt; f.z += f.vz * dt; const g = this.S.ground.y(f.x, f.z); if (f.y < g && f.vy < 0) { f.y = g; f.vy = 0; f.vx = f.vz = 0; } A[f.k] = f.x; A[f.k + 1] = f.y; A[f.k + 2] = f.z; } f.w += Math.sin(f.a + 0.10) * 3.4 * dt; f.a += f.w * dt; if (f.a > f.max) { f.a = f.max; f.w *= -0.16; f.t++; if (f.t === 1) this.onHit?.('tree', f.x + -f.az * 3, f.y + 0.3, f.z + f.ax * 3, 7, 2.5); }
      const s = sin(f.a / 2), c = cos(f.a / 2), B = f.q0, x = f.ax * s, z = f.az * s; A[f.k + 4] = c * B[0] + x * B[3] - z * B[1]; A[f.k + 5] = c * B[1] - x * B[2] + z * B[0]; A[f.k + 6] = c * B[2] + x * B[1] + z * B[3]; A[f.k + 7] = c * B[3] - x * B[0] - z * B[2]; F.X[f.i * 5] = f.x; F.X[f.i * 5 + 2] = f.z; F.X[f.i * 5 + 3] = Math.max(F.X[f.i * 5 + 3], 7); }
    this.fall = this.fall.filter(f => f.t < 3 || f.vy !== 0); F.st.value.needsUpdate = true; for (const s of F.sets) if (s.key) s.key[0] = NaN;
  }

  #clear(G) { let n = 0; const lo = G.i * PMAX, t0 = NC + G.i * TILES; for (let a = 0; a < this.na; a++) { const i = this.act[a]; if (!(i >= lo && i < lo + PMAX) && !(i >= t0 && i < t0 + TILES)) this.act[n++] = i; } this.na = n; G.main.visible = G.cast.visible = G.tiles.mesh.visible = G.tiles.caster.visible = false; G.used = false; }
  restore() { this.queue.length = 0; for (let k = this.undo.length - 1; k >= 0; k--) this.undo[k](); this.undo.length = 0; for (const h of this.hulks) h.hide(); this.hulks.clear(); this.slumps = []; this.keep?.restore(); this.na = 0; this.pn = 0; this.flung.clear(); this.fall = []; this.pile.fill(0); for (const G of this.pools) this.#clear(G); this.S.instancer.last.set(1e9, 0, 0); for (const s of this.S.flora?.sets ?? []) if (s.key) s.key[0] = NaN; }
}

const rot = (q, v) => { const [x, y, z, w] = q, tx = 2 * (y * v[2] - z * v[1]), ty = 2 * (z * v[0] - x * v[2]), tz = 2 * (x * v[1] - y * v[0]); return [v[0] + w * tx + y * tz - z * ty, v[1] + w * ty + z * tx - x * tz, v[2] + w * tz + x * ty - y * tx]; };
const _m = new THREE.Matrix4(), _m2 = new THREE.Matrix4(), _q = new THREE.Quaternion(), _q2 = new THREE.Quaternion(), _x = new THREE.Vector3(), _y = new THREE.Vector3(), _z = new THREE.Vector3();
const quat = A => { _q.setFromRotationMatrix(_m.makeBasis(_x.fromArray(A[0]), _y.fromArray(A[1]), _z.fromArray(A[2]))); return [_q.x, _q.y, _q.z, _q.w]; };
