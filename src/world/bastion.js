// 城台與城牆:實心的大塊土石。平常只有幾片平滑的外皮;被砸之後多一個坑(bite):外皮沿著磚縫缺掉一塊塊,露出裡面一層層的夯土。
// 坑都是往上敞開的,所以剩下的部分永遠是一張高度圖(top),碎片落得上去、鏡頭與人也查得到。損毀會累積,restore 復原。
//   const job = bastion.plan(bite); while (!job.next().done);   // 墜落途中分幀先算好
//   bastion.apply();                                             // 撞擊那一刻換上
import * as THREE from 'three/webgpu';
import { positionGeometry } from 'three/tsl';
import { Geo, V3 } from './kit.js';
import { WALL, sampleLine, fbm, noise2, rng } from './layout.js';
import { clipOf } from '../core/shade.js';
import { depthMaterial } from '../core/shadow.js';
import { LAYER } from '../core/materials.js';

const { min, max, abs, sin, cos, hypot, atan2, sqrt, floor, ceil, round, PI } = Math, clamp = (x, a, b) => max(a, min(b, x)), mix = (a, b, t) => a + (b - a) * t, TAU = PI * 2;
const h1 = (a, b = 0) => { const s = sin(a * 127.1 + b * 311.7) * 43758.5453; return s - floor(s); };
export const GATE = { H: 9.2, Lb: 30, Lt: 26.5, Db: 17, Dt: 13.6, gw: 3.0, gh: 6.5, gt: 2.05, y: 3.02 };   // 城台尺寸(公尺);y 是台基所在的地面
const G = GATE, X = y => (G.Lb + (G.Lt - G.Lb) * y / G.H) / 2, Z = y => (G.Db + (G.Dt - G.Db) * y / G.H) / 2, GX = y => G.gw - (G.gw - G.gt) * max(0, (y - 4.4) / (G.gh - 4.4)) - 0.10 * min(1, y / 4.4);
const CX = WALL.gateX, CZ = WALL.gateZ, gx = z => CZ - z, wx = (lx, lz) => [CX + lz, CZ - lx], C = 0.5, X0 = -186, Z0 = -262, NX = 120, NZ = 972;   // 高度圖:0.5 公尺一格;gx:世界 z → 城台的橫向座標

export class Bastion {
  constructor(S) { this.S = S; this.P = []; this.bites = []; this.T0 = new Float32Array(NX * NZ).fill(-1e3); this.T = this.T0.slice(); this.next = null; this.#gate(); for (const k of [-1, 1]) this.#wall(k); }

  // ───── 外皮 ─────
  // f(u, v) 給世界座標;W、H 是攤平的公尺數;nu、nv 平常的分格;bw、bh 破掉時一塊磚有多大;dep 缺口露出的厚度
  #panel(set, f, W, H, nu, nv, lay, tint, vary, { flip = false, bw = 0.62, bh = 0.30, dep = 0.55, fine = null } = {}) { const r = rng(this.P.length * 31 + 7), g = new Geo(1); g.r = r; g.mat(lay, tint, vary); this.P.push({ set, f, W, H, nu, nv, lay, col: [...g.col], tile: g.tile, ou: r() * 5, ov: r() * 5, flip, bw, bh, dep, fine }); }
  #gate() {
    const at = (lx, y, lz) => { const [x, z] = wx(lx, lz); return V3(x, G.y + y, z); }, B = [1.22, 1.10, 0.94];
    for (const e of [1, -1]) { const w = (xa, xb, ya, yb, nx, ny) => this.#panel('gate', (u, v) => { const y = ya + (yb - ya) * v, a = xa(y), b = xb(y); return at((a + (b - a) * u) * e, y, Z(y) * e); }, abs(xb(0) - xa(0)), yb - ya, nx, ny, 'brick', B, 0.03); w(y => -X(y), y => -GX(y), 0, G.gh, 14, 10); w(y => GX(y), y => X(y), 0, G.gh, 14, 10); w(y => -X(y), y => X(y), G.gh, G.H, 26, 4); }
    for (const k of [-1, 1]) this.#panel('gate', (u, v) => { const y = v * G.H; return at(k * X(y), y, Z(y) * (1 - 2 * u) * k); }, G.Db, G.H, 10, 8, 'brick', [1.18, 1.06, 0.92], 0.03);
    const zl = G.Db / 2 + 0.2; for (const k of [-1, 1]) this.#panel('gate', (u, v) => { const y = v * G.gh; return at(k * (GX(y) + 0.02), y, (u - 0.5) * 2 * zl * k); }, 2 * zl, G.gh, 14, 8, 'rammed', [0.80, 0.76, 0.72], 0.08);
    this.#panel('gate', (u, v) => at((u - 0.5) * (G.Lt + 0.3), G.H + 0.12, (0.5 - v) * (G.Dt + 0.3)), G.Lt + 0.3, G.Dt + 0.3, 8, 4, 'brick', [1.02, 0.98, 0.92], 0.08, { bw: 0.55, bh: 0.55 });
    this.#raster((x, z) => { const lx = abs(gx(z)), lz = abs(x - CX), y = min(G.H + 0.12, (G.Lb / 2 - lx) / ((G.Lb - G.Lt) / 2) * G.H, (G.Db / 2 - lz) / ((G.Db - G.Dt) / 2) * G.H); return y > 0 ? G.y + y : -1e3; }, CX - 10, CX + 10, CZ - 17, CZ + 17);
  }
  // 兩側的夯土牆:牆頭不平。每 36 公尺一段,砸到哪段只換哪段
  #wall(side) {
    const L = sampleLine(WALL.pts.map(p => [...p, 0]), 3).filter(p => side < 0 ? p[1] < CZ - 11.5 : p[1] > CZ + 11.5), h = WALL.h - 0.25, hw = WALL.half, memo = new Map();
    const at = (i, k) => { const j = clamp(i, 0, L.length - 1) | 0, id = j * 16 + k; let q = memo.get(id); if (!q) { const p = L[j], o = [[-hw, 0], [-hw * 0.82, 0.32], [-hw * 0.64, 0.68], [-hw * 0.50, 1.0], [0, 1.03], [hw * 0.50, 1.0], [hw * 0.64, 0.68], [hw * 0.82, 0.32], [hw, 0]][k], n = fbm(p[0] * 0.23 + k * 3.1, p[1] * 0.23, 3) - 0.5, n2 = noise2(p[1] * 0.7, k * 5.3) - 0.5, w = 1 + (o[1] > 0 && o[1] < 1 ? 0.10 * n2 : 0); memo.set(id, q = V3(p[0] - p[4] * (o[0] * w + n), 2.3 + o[1] * (h + n * 0.9) + (o[1] === 0 ? -1.6 : 0), p[1] + p[3] * (o[0] * w + n))); } return q; };
    for (let a = 0; a < L.length - 1; a += 12) { const n = min(12, L.length - 1 - a); this.#panel(`wall${side}_${a}`, (u, v) => { const i = a + u * n, k = v * 8, k0 = min(7, floor(k)), t = k - k0, i0 = floor(i + 1e-6), fi = i - i0, p = at(i0, k0).clone().lerp(at(i0, k0 + 1), t); return fi < 1e-4 ? p : p.lerp(at(i0 + 1, k0).clone().lerp(at(i0 + 1, k0 + 1), t), fi); }, n * 3, 27, n, 24, 'rammed', [0.95, 0.92, 0.87], 0.02, { flip: true, bw: 0.6, bh: 0.56, dep: 0.35, fine: true });
      // 把這一段的頂面印到高度圖:沿牆細走,橫向內插
      for (let u = 0; u < n * 8; u++) for (let v = 0; v < 90; v++) { const p = this.P.at(-1).f(min(1, u / (n * 8 - 1)), v / 89), i = floor((p.x - X0) / C), j = floor((p.z - Z0) / C); if (i >= 0 && j >= 0 && i < NX && j < NZ) this.T0[j * NX + i] = max(this.T0[j * NX + i], p.y); } }
    this.#fill();
  }
  #raster(f, x0, x1, z0, z1) { for (let j = max(0, floor((z0 - Z0) / C)); j < min(NZ, (z1 - Z0) / C); j++) for (let i = max(0, floor((x0 - X0) / C)); i < min(NX, (x1 - X0) / C); i++) { const v = f(X0 + (i + 0.5) * C, Z0 + (j + 0.5) * C); if (v > this.T0[j * NX + i]) this.T0[j * NX + i] = v; } }
  // 補掉漏印的格子
  #fill() { const A = this.T0; for (let j = 1; j < NZ - 1; j++) for (let i = 1; i < NX - 1; i++) { const k = j * NX + i; if (A[k] > -900) continue; let s = 0, n = 0; for (const q of [k - 1, k + 1, k - NX, k + NX]) if (A[q] > -900) { s += A[q]; n++; } if (n > 2) A[k] = s / n; } this.T.set(A); }

  build() {
    const { S } = this, dm = this.dm = depthMaterial(clipOf(positionGeometry), { side: THREE.DoubleSide }); this.M = {}; for (const set of new Set(this.P.map(p => p.set))) { const g = new Geo(1, 2048); for (const p of this.P) if (p.set === set) this.#skin(g, p, []); this.M[set] = { whole: this.#mesh(g), bits: null }; } return this;
  }
  #mesh(g) { const geo = g.geometry(); geo.boundingBox ?? geo.computeBoundingBox(); const a = new THREE.Mesh(geo, this.S.town.mat), b = new THREE.Mesh(geo, this.dm); for (const o of [a, b]) o.matrixAutoUpdate = false; this.S.scene.add(a); this.S.casters.add(b); return { a, b, geo, show(v) { a.visible = b.visible = v; }, free: () => { this.S.scene.remove(a); this.S.casters.remove(b); geo.dispose(); } }; }

  // 四個點補一片,朝 n 那一面
  #flat(g, I, Q, n) { const a = V3().subVectors(Q[1], Q[0]), b = V3().subVectors(Q[3], Q[0]); if (a.cross(b).dot(n) > 0) g.q(I[0], I[1], I[2], I[3]); else g.q(I[0], I[3], I[2], I[1]); }
  // 一片外皮。沒有坑就用原本的粗格;有坑就細分成一塊塊磚,坑裡的不畫,坑口補上磚的厚度
  #skin(g, p, bites, out = null) {
    Object.assign(g, { layer: LAYER[p.lay], tile: p.tile }); g.col = [...p.col]; const cut = bites.length > 0, nu = cut ? max(p.nu, round(p.W / p.bw)) : p.nu, nv = cut ? max(p.nv, round(p.H / p.bh)) : p.nv, S = nu + 1, P = new Array(S * (nv + 1)); for (let j = 0; j <= nv; j++) for (let i = 0; i <= nu; i++) P[j * S + i] = p.f(i / nu, j / nv);
    const at = (i, j) => P[clamp(j, 0, nv) * S + clamp(i, 0, nu)], nrm = (i, j) => V3().crossVectors(V3().subVectors(at(i + 1, j), at(i - 1, j)), V3().subVectors(at(i, j + 1), at(i, j - 1))).normalize().multiplyScalar(p.flip ? -1 : 1), id = new Int32Array(P.length).fill(-1), N = new Array(P.length);
    const vert = (i, j) => { const k = j * S + i; if (id[k] < 0) { const n = N[k] = nrm(i, j), q = P[k]; id[k] = g.v(q.x, q.y, q.z, n.x, n.y, n.z, p.ou + i / nu * p.W, p.ov + j / nv * p.H); } return id[k]; };
    const face = (a, b, c, d) => p.flip ? g.q(a, d, c, b) : g.q(a, b, c, d); if (!cut) { for (let j = 0; j < nv; j++) for (let i = 0; i < nu; i++) face(vert(i, j), vert(i + 1, j), vert(i + 1, j + 1), vert(i, j + 1)); return; }
    const gone = new Uint8Array(nu * nv), seed = p.ou * 91; for (let j = 0; j < nv; j++) { const sh = (j & 1) * 0.5; for (let i = 0; i < nu; i++) { const a = P[j * S + i], c = P[(j + 1) * S + i + 1], x = (a.x + c.x) / 2, y = (a.y + c.y) / 2, z = (a.z + c.z) / 2, J = 0.45 * (h1(floor(i / 2 + sh) + seed, j) - 0.35); for (const b of bites) if (inBite(b, x, y, z, J)) { gone[j * nu + i] = 1; if (out && b.fresh && h1(i + seed, j * 3.1) < 0.45) out.push([x, y, z, p.lay]); break; } } }
    for (let j = 0; j < nv; j++) for (let i = 0; i < nu; i++) { if (gone[j * nu + i]) continue; face(vert(i, j), vert(i + 1, j), vert(i + 1, j + 1), vert(i, j + 1));
      for (const [di, dj, i0, j0, i1, j1] of [[1, 0, i + 1, j, i + 1, j + 1], [-1, 0, i, j + 1, i, j], [0, 1, i + 1, j + 1, i, j + 1], [0, -1, i, j, i + 1, j]]) { const u = i + di, v = j + dj; if (u < 0 || v < 0 || u >= nu || v >= nv || !gone[v * nu + u]) continue; vert(i0, j0); vert(i1, j1); const a = P[j0 * S + i0], b = P[j1 * S + i1], na = N[j0 * S + i0], nb = N[j1 * S + i1], d = p.dep * (0.7 + 0.8 * h1(i * 1.7 + seed, j * 2.3)), c = V3().copy(b).addScaledVector(nb, -d), e = V3().copy(a).addScaledVector(na, -d), n = V3().crossVectors(V3().subVectors(b, a), na).normalize(), mid = V3().subVectors(P[v * S + u], P[j * S + i]); if (n.dot(mid) < 0) n.negate(); const k = 0.62 + 0.4 * h1(i + seed, j), L = a.distanceTo(b), s = (q, u2, v2, kk) => g.v(q.x, q.y, q.z, n.x, n.y, n.z, p.ou + u2 + i * 0.37, p.ov + v2 + j * 0.61, kk), A = s(a, 0, 0, k), B = s(b, L, 0, k), D = s(c, L, d, k * 0.6), E = s(e, 0, d, k * 0.6); this.#flat(g, [A, B, D, E], [a, b, c, e], n); } }
  }

  // ───── 坑 ─────
  // 現在的頂面:沒有土石的地方是很小的數
  top(x, z) { const i = floor((x - X0) / C), j = floor((z - Z0) / C); return i < 0 || j < 0 || i >= NX || j >= NZ ? -1e3 : this.T[j * NX + i]; }
  top0(x, z) { const i = floor((x - X0) / C), j = floor((z - Z0) / C); return i < 0 || j < 0 || i >= NX || j >= NZ ? -1e3 : this.T0[j * NX + i]; }
  // 雙線性的頂面;沒有土石的地方是很小的數
  height(x, z) { const u = (x - X0) / C - 0.5, v = (z - Z0) / C - 0.5, i = floor(u), j = floor(v); if (i < 0 || j < 0 || i >= NX - 1 || j >= NZ - 1) return -1e3; const f = u - i, g = v - j, k = j * NX + i, T = this.T, q = t => max(t, 0); if (T[k] < 0 && T[k + 1] < 0 && T[k + NX] < 0 && T[k + NX + 1] < 0) return -1e3; return (q(T[k]) * (1 - f) + q(T[k + 1]) * f) * (1 - g) + (q(T[k + NX]) * (1 - f) + q(T[k + NX + 1]) * f) * g; }
  // 連同還沒落地的那幾顆也算進去,之後那裡剩多高
  aimY(x, z) { let t = this.top(x, z); for (const b of this.queue ?? []) t = min(t, max(0, pitY(b, hypot(x - b.x, z - b.z), atan2(z - b.z, x - b.x)))); return t; }
  on(x, z, m = 0) { if (x < X0 - m || x > X0 + NX * C + m) return false; for (const [a, b] of m ? [[0, 0], [m, 0], [-m, 0], [0, m], [0, -m]] : [[0, 0]]) if (this.top0(x + a, z + b) > 4) return true; return false; }
  isGate(x, z, m = 0) { return abs(gx(z)) < G.Lb / 2 + m && abs(x - CX) < G.Db / 2 + m; }

  // 下一批坑(同一場可以好幾個)。先算好新的網格,apply 才換上;回傳被炸掉的磚的位置,給碎片用
  *plan(list) {
    for (const b of list) { b.seed ??= Math.random() * 99; b.s ??= 0.34; b.fresh = true; } const all = [...this.bites, ...(this.queue ?? []), ...list], out = [], sets = {}; for (const [set, m] of Object.entries(this.M)) {
      const Q = all.filter(b => { const s = m.whole.geo.boundingSphere; return hypot(b.x - s.center.x, b.z - s.center.z) < s.radius + b.r * 1.6; }); if (!Q.some(b => b.fresh)) continue; const g = new Geo(1, 8192); for (const p of this.P) if (p.set === set) { this.#skin(g, p, Q, out); yield; }
      const w = new Geo(1, 8192); for (const b of all) if (Q.includes(b)) { yield* this.#pit(w, b, all, set); yield; } g.add(w); yield; const nw = sets[set] = this.#mesh(g); nw.show(false); yield; yield* this.#warm(nw.geo); }
    for (const b of list) yield* this.#cut(b); this.queue = [...(this.queue ?? []), ...list]; for (const b of list) b.fresh = false; return { list, sets, out };
  }
  // 頂點先一樣樣送上顯示卡,換上的那一格就不必等
  *#warm(g) { const be = this.S.renderer.backend; for (const a of Object.values(g.attributes)) { be.createAttribute(a); yield; } be.createIndexAttribute(g.index); yield; }
  apply(job) {
    for (const b of job.list) { this.bites.push(b); const { at, y } = b.low; for (let i = 0; i < at.length; i++) if (y[i] < this.T[at[i]]) this.T[at[i]] = y[i]; b.low = null; } this.queue = (this.queue ?? []).filter(b => !job.list.includes(b)); for (const set in job.sets) { const m = this.M[set]; m.bits?.free(); m.bits = job.sets[set]; m.bits.show(true); m.whole.show(false); } this.dirty = true; this.S.doom?.ruin.rub.sendFort();
  }
  restore() { for (const m of Object.values(this.M)) { m.bits?.free(); m.bits = null; m.whole.show(true); } this.bites = []; this.queue = []; if (this.dirty) { this.T.set(this.T0); this.S.doom?.ruin.rub.sendFort(); } this.dirty = false; }
  // 坑裡每一格剩多高,先算好
  *#cut(b) { const R = b.r * 1.3 + b.s * 12, at = [], ys = []; let n = 0; for (let j = max(0, floor((b.z - R - Z0) / C)); j < min(NZ, (b.z + R - Z0) / C); j++) { for (let i = max(0, floor((b.x - R - X0) / C)); i < min(NX, (b.x + R - X0) / C); i++) { const k = j * NX + i; if (this.T0[k] < -900) continue; const x = X0 + (i + 0.5) * C - b.x, z = Z0 + (j + 0.5) * C - b.z, r = hypot(x, z); if (r > R) continue; const y = r < b.r * 0.6 && b.y - b.d * 0.7 < 0 ? 0 : pitY(b, r, atan2(z, x)); if (y < this.T0[k]) { at.push(k); ys.push(y); } n++; } if (n > 1600) { n = 0; yield; } } b.low = { at, y: ys }; }

  // 坑壁:沿圓周與深度鋪一圈,一層層夯土有深有淺;只留在土石裡面、又不在別的坑裡的那些
  // 很大的坑挖穿到地底下:只鋪露得出來的那一段,每一圈隔三十幾公分,切面才不會破
  *#pit(g, b, all, set) {
    const nt = round(TAU * b.r / (b.r > 16 ? 0.5 : 0.36)), top = this.#roof(b) + 0.4, deep = b.y - b.d < 0.9, y0 = 1.5, nb = deep ? max(2, ceil((b.y - y0) / 0.36)) : 13, na = max(1, ceil((top - b.y) / 0.30)), nv = nb + na, S = nt + 1, P = [], bb = this.M[set].whole.geo.boundingBox, mine = q => set === 'gate' ? this.isGate(q.x, q.z, 0.3) : !this.isGate(q.x, q.z, -0.6) && q.z >= bb.min.z && q.z < bb.max.z + 0.01;   // 每一段牆只鋪自己那一段
    // 沒有牆的方位不必算
    const live = new Uint8Array(nt + 1); for (let i = 0; i < nt; i++) { const a = i / nt * TAU, c = cos(a), q = sin(a); for (let k = 0.55; k < 1.5 && !live[i]; k += min(0.12, 1.6 / b.r)) if (this.top0(b.x + c * b.r * k, b.z + q * b.r * k) > 2) live[i] = 1; } for (let i = 0, L = live.slice(); i < nt; i++) if (L[(i + 1) % nt] || L[(i + nt - 1) % nt]) live[i] = 1; live[nt] = live[0]; if (b.r < 10) live.fill(1);
    for (let j = 0; j <= nv; j++) { if (j % 4 === 3) yield; for (let i = 0; i <= nt; i++) { if (!live[i]) { P.push(FAR); continue; } const a = i % nt / nt * TAU, y = j <= nb ? (deep ? y0 + (b.y - y0) * j / nb : b.y - b.d * cos(j / nb * PI / 2)) : b.y + (top - b.y) * (j - nb) / na, R = pitR(b, y, a) - 0.10 + (j < 2 ? 0 : 0.24 * (h1(floor(a * b.r / 0.9) + b.seed, floor(y / 0.42)) - 0.5) + 0.10 * (h1(floor(y / 0.14) + b.seed) - 0.5)); P.push(V3(b.x + cos(a) * R, y, b.z + sin(a) * R)); } }
    const ok = c => { const t = this.top0(c.x, c.z); if (t < 4 || c.y > t + 0.12 || c.y < 1.8 || !mine(c)) return false; if (this.isGate(c.x, c.z)) { const y = c.y - G.y, lx = abs(gx(c.z)); if (y < G.gh + 0.05 && lx < GX(max(0, y)) - 0.05) return false; } for (const o of all) if (o !== b && inBite(o, c.x, c.y, c.z, -0.22)) return false; return true; };
    const at = (i, j) => P[clamp(j, 0, nv) * S + (i + nt) % nt], id = new Int32Array(P.length).fill(-1), lay = [LAYER.rammed, LAYER.brick], tile = [3.2, 2.2]; const vert = (i, j, brick) => { const k = j * S + i, q = P[k]; const n = V3().crossVectors(V3().subVectors(at(i, j + 1), at(i, j - 1)), V3().subVectors(at(i + 1, j), at(i - 1, j))).normalize().negate(), st = h1(floor(q.y / 0.14) + b.seed), m = brick ? 0.62 + 0.42 * h1(floor(i / 2), floor(q.y / 0.12)) : 0.74 + 0.34 * st; g.layer = lay[brick]; g.tile = tile[brick]; const base = brick ? [1.05, 0.88, 0.74] : [0.98, 0.88, 0.76]; g.col = [128 * base[0], 128 * base[1], 128 * base[2], 235]; return g.v(q.x, q.y, q.z, n.x, n.y, n.z, i / nt * TAU * b.r, q.y, m * (0.72 + 0.28 * clamp((q.y - 3) / 6, 0, 1))); };
    const c = V3(); for (let j = 0; j < nv; j++) for (let i = 0; i < nt; i++) { if (i === 0 && j % 6 === 5) yield; if (!live[i] || !live[i + 1]) continue; const A = P[j * S + i], B = P[j * S + i + 1], D = P[(j + 1) * S + i], E = P[(j + 1) * S + i + 1]; c.copy(A).add(B).add(D).add(E).multiplyScalar(0.25); if (!ok(c)) continue; const k = this.isGate(c.x, c.z) && min(X(c.y - G.y) - abs(gx(c.z)), Z(c.y - G.y) - abs(c.x - CX), G.H - (c.y - G.y)) < 0.9 + 0.4 * h1(i * 0.7, j) ? 1 : 0; g.q(vert(i, j, k), vert(i + 1, j, k), vert(i + 1, j + 1, k), vert(i, j + 1, k)); }   // 面朝坑裡
  }
  #roof(b) { let t = b.y; for (let a = 0; a < 16; a++) for (const r of [0, 0.5, 1, 1.4]) t = max(t, this.top0(b.x + cos(a / 16 * TAU) * b.r * r, b.z + sin(a / 16 * TAU) * b.r * r)); return t; }
}

const FAR = V3(0, -99, 0);
// 坑在高度 y、方位 a 的半徑:下半是碗,上半往外敞開;起伏讓它不像個圓。坑大了要多一層細的起伏,不然切面太平滑
const lump = (b, y, a) => 1 + (b.r > 12 ? 1.5 / b.r * (noise2(cos(a) * b.r * 0.55 + b.seed, sin(a) * b.r * 0.55 + y * 0.5) - 0.5) * 2 + 0.6 / b.r * (noise2(cos(a) * b.r * 1.7 + b.seed, sin(a) * b.r * 1.7 + y * 1.3) - 0.5) * 2 : 0) + 0.20 * (noise2(cos(a) * 1.7 + b.seed, sin(a) * 1.7 + y * 0.10) - 0.5) * 2 + 0.09 * (noise2(cos(a) * 5.1 + b.seed, sin(a) * 5.1 + y * 0.45) - 0.5) * 2;
export const pitR = (b, y, a) => (y >= b.y ? b.r + (y - b.y) * b.s : b.r * sqrt(max(0, 1 - ((b.y - y) / b.d) ** 2))) * lump(b, y, a);
const pitY = (b, r, a) => { let y = r < b.r ? b.y - b.d * sqrt(1 - (r / b.r) ** 2) : b.y + (r - b.r) / b.s; for (let i = 0; i < 2; i++) { const q = r / lump(b, y, a); y = q < b.r ? b.y - b.d * sqrt(1 - (q / b.r) ** 2) : b.y + (q - b.r) / b.s; } return y; };
export const inBite = (b, x, y, z, m = 0) => { if (y < b.y - b.d) return false; const dx = x - b.x, dz = z - b.z, r = hypot(dx, dz); if (r > b.r * 1.35 + b.s * 12) return false; return r < pitR(b, y, atan2(dz, dx)) + m; };
