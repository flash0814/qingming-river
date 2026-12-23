// 城門樓的木構:第一次要被砸到時,把整棟拆成一根根柱、一朵朵斗栱、一片片瓦,原地擺好、看起來跟原來一樣。
// 之後每一擊:爆心附近的直接炸飛;底下的城台或柱子沒了、撐不住的整片垮下來;柱子剩不到一半,整座樓往缺口那邊倒。損毀會累積,全部可以復原。
//   yield* keep.prepare();  keep.hit(c, k);  keep.update(dt);  keep.restore();
import * as THREE from 'three/webgpu';
import { LAYER, TILE } from '../core/materials.js';
import { rng } from '../world/layout.js';
import { GATE } from '../world/bastion.js';
import { WALL } from '../world/layout.js';
import { pieces, twin } from './city.js';
import { S0, Shards } from './rubble.js';
import { mulq } from './wreck.js';

const { min, max, abs, sin, cos, hypot, ceil, floor, round, sqrt, exp, PI } = Math, clamp = (x, a, b) => max(a, min(b, x));
const CAP = 10200;   // 最多幾件(構件三千多、瓦六千)
const YM = GATE.y + GATE.H + 0.1, Y2 = 14.0, Y3 = 17.35;   // 城台面、樓板、柱頂的高度:底下是平座,中間是柱與門窗,上面是斗栱與屋頂

export class Keep {
  constructor(S, ruin) { this.S = S; this.ruin = ruin; ruin.keep = this; this.on = false; this.falls = []; this.r = rng(77); this.cell = S.town.cells.find(c => c.solo); this.power = 0; }
  get live() { return this.on; }
  // 進場前先留好位子:剛體排在最尾端,復原也不收回
  open() { this.i0 = this.ruin.rub.reserve(CAP); this.np = 0; }

  // ───── 拆成構件 ─────
  *prepare() {
    if (this.B) return; const { S, ruin: R, cell: C } = this; this.B = []; this.G = new Shards(R.rub).begin(); const small = []; yield;
    for (const kind of ['main', 'fine']) {
      const geo = C[kind].geometry, { L, of } = pieces(geo), I = geo.index.array, T = L.map(() => []); for (let t = 0; t < of.length; t++) if (of[t] >= 0) T[of[t]].push(t); yield; const M = geo.attributes.mat.array; let n = 0;
      for (let k = 0; k < L.length; k++) {
        const q = L[k], e = [q.x1 - q.x0, q.y1 - q.y0, q.z1 - q.z0], size = hypot(...e), o = { geo, q, T: T[k], e, size, lay: M[I[q.t0 * 3] * 4], c: [(q.x0 + q.x1) / 2, (q.y0 + q.y1) / 2, (q.z0 + q.z1) / 2] }; if (++n % 300 === 0) yield;
        const box = size > 1.3 && q.n < 60 && this.#upright(o), thick = box && min(...e) > 0.5, plate = box && !thick && [...e].sort((a, b) => b - a)[1] > 1.3; if (size < 2.3 && !(kind === 'main' && o.lay === LAYER.rammed)) small.push(o); else if (thick && max(...e) > 1.7) this.#crate(o); else if (q.n >= 60 && size > 3) this.#patches(o); else if (plate) this.#floor(o); else if (box && size > 4.2) this.#cutBeam(o); else this.#join([o]);
      } yield;
    }
    // 小件靠在一起的併成一塊:一朵斗栱、一扇格子窗、一段欄杆
    small.sort((a, b) => b.size - a.size); const H = new Map(), K = (x, y, z) => `${floor(x / 1.4)},${floor(y / 1.4)},${floor(z / 1.4)}`; let n = 0; const groups = []; for (const o of small) {
      if (++n % 200 === 0) yield; const { q } = o; let g = null; for (let a = -1; a <= 1 && !g; a++) for (let b = -1; b <= 1 && !g; b++) for (let c = -1; c <= 1 && !g; c++) for (const p of H.get(K(o.c[0] + a * 1.4, o.c[1] + b * 1.4, o.c[2] + c * 1.4)) ?? []) { if (q.x0 > p.x1 + 0.03 || q.x1 < p.x0 - 0.03 || q.y0 > p.y1 + 0.03 || q.y1 < p.y0 - 0.03 || q.z0 > p.z1 + 0.03 || q.z1 < p.z0 - 0.03) continue; if (max(p.x1, q.x1) - min(p.x0, q.x0) > 2.5 || max(p.y1, q.y1) - min(p.y0, q.y0) > 1.9 || max(p.z1, q.z1) - min(p.z0, q.z0) > 2.5) continue; g = p; break; }
      if (g) { g.L.push(o); g.x0 = min(g.x0, q.x0); g.x1 = max(g.x1, q.x1); g.y0 = min(g.y0, q.y0); g.y1 = max(g.y1, q.y1); g.z0 = min(g.z0, q.z0); g.z1 = max(g.z1, q.z1); } else { g = { x0: q.x0, x1: q.x1, y0: q.y0, y1: q.y1, z0: q.z0, z1: q.z1, L: [o] }; groups.push(g); const k = K(...o.c); (H.get(k) ?? H.set(k, []).get(k)).push(g); } }
    for (const g of groups) { this.#join(g.L); if (++n % 60 === 0) yield; }
    // 瓦:沿用原本的實例,多一個「第幾件」
    const hi = C.L[0].hi[0], g0 = hi.geometry, cnt = min(g0.instanceCount, CAP - this.np), g = new THREE.InstancedBufferGeometry(), id = new Uint32Array(cnt); for (const k of ['position', 'normal', 'ka', 'iA', 'iQ', 'iC']) g.setAttribute(k, g0.getAttribute(k)); g.setIndex(g0.index); const A = g0.attributes.iA.array, Q = g0.attributes.iQ.array; for (let t = 0; t < cnt; t++) { const i = id[t] = this.i0 + this.np++, q = [Q[t * 4], Q[t * 4 + 1], Q[t * 4 + 2], Q[t * 4 + 3]]; this.B.push({ i, tile: true, p: [A[t * 4], A[t * 4 + 1], A[t * 4 + 2]], x: turn(q), h: [0.15, 0.12, 0.03], h0: [0.12, 0.03, 0.15], lay: -1, lv: 3 }); if (t % 900 === 0) yield; } g.setAttribute('iP', new THREE.InstancedBufferAttribute(id, 1)); g.instanceCount = cnt; const mk = (m, sc, l) => { const o = new THREE.Mesh(g, m); o.frustumCulled = false; o.matrixAutoUpdate = false; if (l) o.layers.set(l); o.visible = false; sc.add(o); return o; };
    this.tm = [mk(R.rub.tile, S.scene), mk(R.rub.tileDep, S.casters, 3)]; yield; this.m = this.G.commit(); this.G = null; this.m.main.visible = this.m.cast.visible = false; yield;
    // 每件在哪一層;柱子另外記下來
    for (const b of this.B) { b.lv ??= b.p[1] < YM ? 0 : b.p[1] < Y2 ? 1 : b.p[1] < Y3 ? 2 : 3; b.st = 0; b.post = b.lv === 2 && b.h0[1] > 1.1 && b.h0[0] < 0.4 && b.h0[2] < 0.4; } this.posts = this.B.filter(b => b.post); this.#rest(); this.#solid(); yield;
  }
  // 是不是擺正的方料:表面積跟外框差不多(斜的樑、椽、扶手就小很多)
  #upright({ geo, e, T }) { const P = geo.attributes.position.array, I = geo.index.array; let A = 0; for (const t of T) { const a = I[t * 3] * 3, b = I[t * 3 + 1] * 3, c = I[t * 3 + 2] * 3, ux = P[b] - P[a], uy = P[b + 1] - P[a + 1], uz = P[b + 2] - P[a + 2], vx = P[c] - P[a], vy = P[c + 1] - P[a + 1], vz = P[c + 2] - P[a + 2]; A += hypot(uy * vz - uz * vy, uz * vx - ux * vz, ux * vy - uy * vx) / 2; } return A > 1.6 * (e[0] * e[1] + e[1] * e[2] + e[2] * e[0]); }
  // 沒有人碰過的樣子:全部放回原位
  #rest() { const { rub } = this.ruin; for (const b of this.B) { b.st = 0; rub.put(b.i, { c: b.p, h: b.h, x: b.x, st: S0.HELD, wood: this.ruin.wood.has(b.lay) }); } rub.send(); }
  // 每根柱子原本撐多少:之後拿來比還剩幾成
  #solid() { for (const b of this.B) if (b.lv === 3) b.s0 = this.#bear(b); }
  #bear(b) { let s = 0; for (const p of this.posts) if (p.st === 0) s += max(0, 1 - hypot(p.p[0] - b.p[0], p.p[2] - b.p[2]) / 5.2); return s; }

  // 登記一件。h0 是三個方向的半長(判斷柱子用),h、x 照長到短排好給剛體
  #reg(c, h0, lay) { const i = this.i0 + this.np++, S = [0, 1, 2].sort((a, b) => h0[b] - h0[a]), h = S.map(k => max(0.02, h0[k])); this.B.push({ i, p: c, h, h0, x: ORD[S.join('')], lay }); return i; }
  // 幾個構件(原樣)合成一件
  #join(L) {
    const G = this.G; let nv = 0, x0 = 1e9, y0 = 1e9, z0 = 1e9, x1 = -1e9, y1 = -1e9, z1 = -1e9; for (const { q, T } of L) { nv += T.length * 3; x0 = min(x0, q.x0); x1 = max(x1, q.x1); y0 = min(y0, q.y0); y1 = max(y1, q.y1); z0 = min(z0, q.z0); z1 = max(z1, q.z1); } if (this.np >= CAP - 6300) return; G.need(nv, nv); const c = [(x0 + x1) / 2, (y0 + y1) / 2, (z0 + z1) / 2], pid = this.#reg(c, [(x1 - x0) / 2, (y1 - y0) / 2, (z1 - z0) / 2], L[0].lay);
    for (const { geo, T } of L) { const id = new Map(), src = geo.index.array, g = geo.attributes, P = g.position.array, N = g.normal.array, U = g.uv.array, C = g.color.array, M = g.mat.array; for (const t of T) for (let j = 0; j < 3; j++) { const v = src[t * 3 + j]; let k = id.get(v); if (k === undefined) id.set(v, k = G.v(P[v * 3], P[v * 3 + 1], P[v * 3 + 2], N[v * 4] / 127, N[v * 4 + 1] / 127, N[v * 4 + 2] / 127, U[v * 2], U[v * 2 + 1], C[v * 4], C[v * 4 + 1], C[v * 4 + 2], C[v * 4 + 3], M[v * 4], pid)); G.I[G.ni++] = k; } }
  }
  // 長樑、屋脊:切成幾段,接在一起時看不出來。切面沿最長的那一軸
  #cutBeam(o) {
    const { geo, q, e, lay } = o, ax = e.indexOf(max(...e)), n = ceil(e[ax] / 3.1), v = geo.index.array[q.t0 * 3] * 4, col = [0, 1, 2].map(k => geo.attributes.color.array[v + k]); for (let i = 0; i < n; i++) { const h = e.map(x => x / 2), c = [...o.c]; h[ax] /= n; c[ax] += e[ax] * ((i + 0.5) / n - 0.5); this.#board(c, h, lay, col, ax, i * e[ax] / n); }
  }
  // 一塊方料(軸向),木紋沿 ax
  #board(c, h, lay, col, ax, off = 0) {
    const G = this.G; if (this.np >= CAP - 6300) return; const pid = this.#reg(c, [...h], lay), tile = TILE[Object.keys(LAYER)[lay]] ?? 1.5, ou = (c[0] * 3.1 + c[1] * 1.7) % 5; G.need(24, 36);
    for (let d = 0; d < 3; d++) for (const s of [-1, 1]) { const u = (d + 1) % 3, w = (d + 2) % 3, o0 = G.nv, N = [0, 0, 0]; N[d] = s; for (const [a, b] of [[-1, -1], [1, -1], [1, 1], [-1, 1]]) { const p = [0, 0, 0]; p[d] = s * h[d]; p[u] = a * h[u]; p[w] = b * h[w]; const al = d === ax ? p[u] : p[ax], ac = d === ax ? p[w] : p[3 - d - ax]; G.v(c[0] + p[0], c[1] + p[1], c[2] + p[2], N[0], N[1], N[2], ac / tile + ou, (al + off) / tile, col[0], col[1], col[2], 235, lay, pid); } if (s > 0) G.q(o0, o0 + 1, o0 + 2, o0 + 3); else G.q(o0, o0 + 3, o0 + 2, o0 + 1); }
  }
  // 樓板、天花:鋪成一條條長板
  #floor(o) { const { geo, q, e, lay } = o, S = [0, 1, 2].sort((a, b) => e[b] - e[a]), [a, b, t] = S, v = geo.index.array[q.t0 * 3] * 4, col = [0, 1, 2].map(k => geo.attributes.color.array[v + k]), na = max(1, ceil(e[a] / 2.7)), nb = max(1, ceil(e[b] / 0.62)); for (let i = 0; i < na; i++) for (let j = 0; j < nb; j++) { const c = [...o.c], h = [0, 0, 0]; h[a] = e[a] / na / 2; h[b] = e[b] / nb / 2; h[t] = max(0.02, e[t] / 2); c[a] += e[a] * ((i + 0.5) / na - 0.5); c[b] += e[b] * ((j + 0.5) / nb - 0.5); this.#board(c, h, lay, col.map(x => x * (0.9 + 0.2 * this.r())), a, i * e[a] / na); } }
  // 實心的大木箱(平座裡的樓芯):只留外面一層板
  #crate(o) { const { e } = o, mk = (d, s) => { const E = [...e], c = [...o.c]; E[d] = 0.07; c[d] += s * (e[d] / 2 - 0.035); this.#floor({ ...o, e: E, c }); }; if (o.lay === LAYER.rammed || o.lay === LAYER.brick) return this.#rocks(o); mk(1, 1); for (const s of [-1, 1]) { mk(0, s); mk(2, s); } }
  // 夯土、磚砌的實心大塊:裂成犬牙交錯的石頭。相鄰兩塊共用歪掉的角,外面那幾面還是平的,沒炸開之前看起來是整片
  #rocks({ geo, q, e, c, lay }) {
    const { G, r } = this, n = e.map(x => max(1, round(x / 1.7))), v0 = geo.index.array[q.t0 * 3] * 4, col = [0, 1, 2].map(k => geo.attributes.color.array[v0 + k]), tile = TILE[Object.keys(LAYER)[lay]] ?? 1.5, M = new Map(), at = (...w) => { const id = (w[0] * 64 + w[1]) * 64 + w[2]; if (!M.has(id)) M.set(id, w.map((x, a) => c[a] + e[a] * ((x + (x > 0 && x < n[a] ? (r() - 0.5) * 0.66 : 0)) / n[a] - 0.5))); return M.get(id); };
    for (let i = 0; i < n[0]; i++) for (let j = 0; j < n[1]; j++) for (let k = 0; k < n[2]; k++) {
      if (this.np >= CAP - 6300) return; const V = [0, 1, 2, 3, 4, 5, 6, 7].map(b => at(i + (b & 1), j + (b >> 1 & 1), k + (b >> 2 & 1))), lo = [0, 1, 2].map(a => min(...V.map(p => p[a]))), hi = [0, 1, 2].map(a => max(...V.map(p => p[a]))), m = lo.map((x, a) => (x + hi[a]) / 2), pid = this.#reg(m, lo.map((x, a) => (hi[a] - x) * 0.42), lay), t = 0.88 + 0.22 * r(); G.need(24, 36);
      for (let d = 0; d < 3; d++) for (const s of [0, 1]) { const u = (d + 1) % 3, w = (d + 2) % 3, Q = [[0, 0], [1, 0], [1, 1], [0, 1]].map(([a, b]) => V[s << d | a << u | b << w]), A = Q[2].map((x, a) => x - Q[0][a]), B = Q[3].map((x, a) => x - Q[1][a]), N = [A[1] * B[2] - A[2] * B[1], A[2] * B[0] - A[0] * B[2], A[0] * B[1] - A[1] * B[0]], l = (s ? 1 : -1) / (hypot(...N) || 1), o0 = G.nv; for (const p of Q) G.v(p[0], p[1], p[2], N[0] * l, N[1] * l, N[2] * l, (d === 1 ? p[0] : p[2 - d]) / tile, (d === 1 ? p[2] : p[1]) / tile, col[0] * t, col[1] * t, col[2] * t, 235, lay, pid); if (s) G.q(o0, o0 + 1, o0 + 2, o0 + 3); else G.q(o0, o0 + 3, o0 + 2, o0 + 1); }
    }
  }
  // 彎的大片(屋面底下的望板、屋脊):照原來的格子分成幾片
  #patches(o) { const { geo, T, q } = o, P = geo.attributes.position.array, I = geo.index.array, G = new Map(), L = 1.9; for (let k = 0; k < T.length; k++) { const t = T[k], u = twin(I, t, T[k + 1]), v = [I[t * 3], u ? I[u * 3 + 1] : I[t * 3 + 1], I[t * 3 + 2]], m = [0, 1, 2].map(a => (P[v[0] * 3 + a] + (u ? P[v[2] * 3 + a] : (P[v[1] * 3 + a] + P[v[2] * 3 + a]) / 2)) / 2), id = floor((m[0] - q.x0) / L) + ',' + floor((m[2] - q.z0) / L) + ',' + floor((m[1] - q.y0) / 3); const g = G.get(id) ?? G.set(id, { T: [], q: { x0: 1e9, y0: 1e9, z0: 1e9, x1: -1e9, y1: -1e9, z1: -1e9 } }).get(id); for (const s of u ? [t, u] : [t]) { g.T.push(s); for (let j = 0; j < 3; j++) { const p = I[s * 3 + j] * 3, w = g.q; w.x0 = min(w.x0, P[p]); w.x1 = max(w.x1, P[p]); w.y0 = min(w.y0, P[p + 1]); w.y1 = max(w.y1, P[p + 1]); w.z0 = min(w.z0, P[p + 2]); w.z1 = max(w.z1, P[p + 2]); } } if (u) k++; } for (const g of G.values()) this.#join([{ geo, T: g.T, q: g.q, lay: o.lay }]); }

  // 換上拆開的版本
  #swap() { if (this.on) return; const { cell: C, S } = this; this.on = true; C.off = true; for (const k of ['main', 'fine', 'lo']) if (C[k]) C[k].visible = false; for (const O of C.L) for (const o of [...O.hi, ...O.lo]) o.visible = false; for (const c of S.town.castCells) if (c.solo) { c.off = true; c.o.visible = false; } this.#show(true); }
  #show(v) { for (const o of [this.m?.main, this.m?.cast, ...(this.tm ?? [])]) if (o) o.visible = v; }

  // ───── 撞擊 ─────
  // c:爆心(實際高度);k 威力;all:整座夷平。回傳可以當火種的構件
  hit(c, k, all = false) {
    this.#swap(); const { ruin: R, S, r } = this, Q = S.bastion, rub = R.rub, z = S.doom?.hits.find(h => h.c.x === c.x && h.c.z === c.z)?.s ?? 1, rad = 6.0 * sqrt(k) * z ** 0.9, out = []; let gone = 0; this.power += k;
    for (const b of this.B) { if (b.st) continue; const x = b.p[0] - c.x, y = (b.p[1] - c.y) * 0.8, z = b.p[2] - c.z, d = hypot(x, y, z), j = 0.82 + 0.36 * r(); if (d < rad * j || (b.lv === 0 && b.p[1] > 3.2 && d < rad * 2 && this.#hang(b, 1.4))) { const o = this.#throw(b, c, rad, k, sqrt(z)); if (b.lay >= 0 && b.h[0] > 0.5 && b.h[0] < 2.4 && R.wood.has(b.lay)) out.push([b.i, o]); } }
    rub.send(); this.#check(c, k, all); rub.till = max(rub.till, rub.t + 18); return R.lit(out);
  }
  #throw(b, c, rad, k, fast = 1) { const { ruin: R, r } = this, dx = b.p[0] - c.x, dy = b.p[1] - c.y + 1.5, dz = b.p[2] - c.z, d = max(1.2, hypot(dx, dy, dz)), vol = b.h[0] * b.h[1] * b.h[2] * 8, s = (25 - 14 * min(1, d / rad)) * (0.45 + 0.7 * r()) * (0.6 + 0.4 * k) / (1 + 0.35 * min(3, vol * 4)) * (r() < 0.4 ? 0.5 : 1) * fast, sp = 8 / (0.35 + b.h[0]), w = () => (r() - 0.5) * 2 * sp; b.st = 2; const o = { c: b.p, h: b.h, x: b.x, st: S0.FREE, wood: R.wood.has(b.lay), v: [dx / d * s + (r() - 0.5) * 3, dy / d * s * 1.1 + 2.5 * r(), dz / d * s + (r() - 0.5) * 3], w: [w(), w(), w()], drag: b.tile ? 0.15 + 0.2 * r() : 0.1 + 0.2 * r(), e: 0.12 + 0.2 * r() }; R.rub.put(b.i, o); return o; }
  // 誰還撐得住:平座看底下的城台,樓身看平座,屋頂看柱子
  #check(c, k, all = false, hold = 0.2) {
    const Q = this.S.bastion, on = (b, m) => { let n = 0; for (const [a, e] of [[0, 0], [m, 0], [-m, 0], [0, m], [0, -m]]) if (Q.top(b.p[0] + a, b.p[2] + e) > YM - 1.3) n++; return n >= 3; }, fall = []; for (const b of this.B) { if (b.st || b.lv === 3) continue; if (b.lv === 0) { if (b.p[1] > 4 && ((all && b.p[1] > 5 && hold < 1) || this.#hang(b))) fall.push(b); } else if (all || !on(b, b.lv === 1 ? 1.0 : 1.4)) fall.push(b); } for (const b of fall) b.st = 1;
    const alive = this.posts.filter(p => p.st === 0).length / max(1, this.posts.length), down = all || alive < 0.45; for (const b of this.B) { if (b.st) continue; if (b.lv === 3 && (down || this.#bear(b) < b.s0 * 0.45)) { b.st = 1; fall.push(b); } else if (down && b.lv > 1) { b.st = 1; fall.push(b); } } if (!fall.length) return; let tops = 0; for (const b of fall) if (b.lv > 1) tops++;
    // 整片一起垮:往缺口(或被炸掉最多的那邊)傾倒,底下先掉、上面跟著倒
    let x = 0, y = 0, z = 0; for (const b of fall) { x += b.p[0]; y += b.p[1]; z += b.p[2]; } x /= fall.length; y /= fall.length; z /= fall.length; const big = tops > 900; let dx = c.x - x, dz = c.z - z, l = hypot(dx, dz); if (l < 1.5) { const v = this.S.view.pos; dx = v.x - x; dz = (v.z - z) * 0.3; l = hypot(dx, dz) || 1; } dx /= l; dz /= l; const low = min(...fall.map(b => b.p[1] - b.h[1])), piv = big ? [x + dx * 3.6, max(low, YM), z + dz * 3.6] : [x, y, z];
    // 狀態由處理器積分,每一件各自跟著走、碰到底才鬆脫,是顯示卡的事
    const { rub } = this.ruin, g = rub.group({ kind: big ? 2 : 3, piv, he: 1.2, ax: [dz, 0, -dx] }); if (!g) return; for (const b of fall) rub.put(b.i, { c: b.p, h: b.h, x: b.x, st: S0.GRP, g: g.id, role: 2, wood: this.ruin.wood.has(b.lay), e: 0.12 + 0.2 * this.r() }); rub.send(); g.live = true; const f = { g, x, y, z, big, hold: all ? hold : big ? 1.5 + 0.6 * this.r() : 0, t: 0, tilt: (this.r() - 0.5) * 0.3, dir: [dx, dz], smp: fall.filter((_, i) => i % 14 === 0).map(b => [...b.p, b.h[1]]) }; this.falls.push(f); this.onFall?.({ x, y, z, big, n: fall.length, dx, dz });
  }
  // 燒透了:剩下的整座倒下來
  fell(c) { if (this.live) this.#check(c, 1, true, 1.1); }
  // 還在原位的構件佔了哪些格(blaze.js 用:沒有木頭的地方火就熄)
  *spots() { for (const b of this.B) { if (b.st || b.lay < 0) continue; const m = b.h[0], ax = b.h0.indexOf(max(...b.h0)), k = ceil(m / 0.5); for (let i = -k; i <= k; i++) { const p = [...b.p]; p[ax] += m * i / k; yield p; } } }
  // 門洞裡的木構:上面的城台沒了就跟著掉
  // 包角貼在城台的外緣,往裡面挪一點看背後的土石還在不在
  #hang(b, m = -0.3) { const Q = this.S.bastion, x = WALL.gateX + (b.p[0] - WALL.gateX) * 0.86, z = WALL.gateZ + (b.p[2] - WALL.gateZ) * 0.92, t0 = Q.top0(x, z); return t0 > 5 && Q.top(x, z) < min(t0 - 1.2, b.p[1] - m); }

  // ───── 每幀 ─────
  // 整片一起垮:先晃幾秒,然後像鐘擺一樣倒(整座)或直直往下掉(一部分)
  update(dt) { if (!this.falls.length || dt <= 0) return; const { rub } = this.ruin; this.falls = this.falls.filter(f => rub.slide(f, min(dt, 0.034), this.onCrash)); }

  // 還站著的比例
  get left() { if (!this.live) return 1; let n = 0, m = 0; for (const b of this.B) if (b.lv > 1) { m++; if (!b.st) n++; } return n / m; }
  restore() { this.falls = []; this.power = 0; if (!this.on) return; const { cell: C, S } = this; this.on = false; C.off = false; C.f = C.any = null; for (const k of ['main', 'fine', 'lo']) if (C[k]) C[k].visible = true; for (const O of C.L) O.near = null; for (const c of S.town.castCells) if (c.solo) { c.off = false; c.o.visible = true; } this.#show(false); this.#rest(); }
}
// 三個方向照長短重排之後的朝向(六種排法都是整數的旋轉)
const ORD = (() => { const o = {}, r = Math.SQRT1_2; Object.assign(o, { '012': [0, 0, 0, 1], '102': [0, 0, r, r], '021': [r, 0, 0, r], '210': [0, r, 0, r], '120': [0.5, 0.5, 0.5, 0.5], '201': [-0.5, -0.5, -0.5, 0.5] }); return o; })();
const turn = q => mulq(q, ORD['201']);   // 瓦的長邊沿自己的 Z、厚度沿 Y
