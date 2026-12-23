// 整座城的構件清單:合併過的靜物裡,每一根柱、每一塊板從第幾個三角形到第幾個、多大、是哪一棟的。
// 要炸掉一件,就把索引裡那一段在顯示卡上填零;飛出去的那一件不必複製幾何,另開一份索引、共用原本的頂點(Twin),每個頂點記著自己屬於哪個剛體。
// 記憶體裡的索引從頭到尾不動,所以復原只是把原來的索引再送一次。
//   yield* city.ready(cell);  city.cut(清單, part, k);  city.run(city.pack(清單));  city.flush(毫秒上限);  city.restore();
import * as THREE from 'three/webgpu';
import { LAYER } from '../core/materials.js';
import { BRIDGE, CREEK_BRIDGE } from '../world/layout.js';

const { min, max, abs, floor, hypot, sin, cos, round } = Math, ZERO = new Uint32Array(3 << 16);
export const SHEET = 1, BAR = 2, SLAB = 3;   // 太大、要先切開才像樣的:一整片(望板、草頂)、長料(樑、檁)、厚實的(台基、牆)

// 兩個相鄰的三角形是不是同一塊四邊形(建模時一定連著寫):是就回傳後一個的編號。切的時候不拆開,碎片才不會是三角形
export const twin = (I, t, u) => u === t + 1 && I[t * 3] === I[u * 3] && I[t * 3 + 2] === I[u * 3 + 1] ? u : 0;
// 一塊網格裡相連的構件:每個三角形屬於哪一件,每件的範圍(船、城樓用;街屋走下面的清單)
export function pieces(geo) {
  const I = geo.index.array, P = geo.attributes.position.array, n = P.length / 3, T = I.length / 3, par = new Int32Array(n); for (let i = 0; i < n; i++) par[i] = i; const find = a => { while (par[a] !== a) { par[a] = par[par[a]]; a = par[a]; } return a; };
  for (let i = 0; i < I.length; i += 3) { const x = I[i], y = I[i + 1], z = I[i + 2]; if (x === y) continue; const a = find(x), b = find(y); if (a !== b) par[b] = a; const c = find(z), d = find(a); if (c !== d) par[c] = d; }
  const id = new Int32Array(n).fill(-1), of = new Int32Array(T).fill(-1), L = []; for (let t = 0; t < T; t++) { const x = I[t * 3]; if (x === I[t * 3 + 1]) continue; const r = find(x); let k = id[r]; if (k < 0) { k = id[r] = L.length; L.push({ n: 0, t0: t, t1: t, x0: 1e9, y0: 1e9, z0: 1e9, x1: -1e9, y1: -1e9, z1: -1e9 }); } of[t] = k; const q = L[k]; q.n++; q.t1 = t; for (let e = 0; e < 3; e++) { const p = I[t * 3 + e] * 3, X = P[p], Y = P[p + 1], Z = P[p + 2]; if (X < q.x0) q.x0 = X; if (X > q.x1) q.x1 = X; if (Y < q.y0) q.y0 = Y; if (Y > q.y1) q.y1 = Y; if (Z < q.z0) q.z0 = Z; if (Z > q.z1) q.z1 = Z; } }
  return { L, of };
}

// 一塊合併網格的構件。x y z 中心(世界);a b h 半長(那棟房子的方向:橫、高、深);t0 t1 三角形、v0 v1 頂點的起訖;c 投影用的那份從第幾個三角形起
class Part {
  constructor(cell, kind, geo, cast) { Object.assign(this, { cell, kind, geo, cast, n: 0, tw: null }); }
  room(n) { const F = () => new Float32Array(n), U = () => new Uint32Array(n); for (const k of ['x', 'y', 'z', 'a', 'b', 'h']) this[k] = F(); for (const k of ['t0', 't1', 'v0', 'v1', 'c']) this[k] = U(); this.lay = new Uint8Array(n); this.big = new Uint8Array(n); this.hid = new Uint16Array(n); this.st = new Uint8Array(n); this.n = n; }   // st:0 還在原位、1 已經被哪一顆預定了
}

export class City {
  constructor(S) {
    this.S = S; const T = S.town, at = new Map(T.solids.map(s => [s.x + ',' + s.z, s])); this.parts = new Map(); this.todo = []; this.hot = new Set(); this.byCell = new Map();
    // 每一棟的框架。沒有基地資料的(橋、繫船樁)寬深先空著,掃構件時再量
    this.H = T.sites.map((O, id) => { const s = at.get(O.x + ',' + O.z), span = O.x === BRIDGE.x && O.z === BRIDGE.z ? 'arch' : O.x === CREEK_BRIDGE.x && O.z === CREEK_BRIDGE.z ? 'plank' : O.x === -131 && O.z === 24 ? 'flat' : null, b = span === 'arch' ? BRIDGE : CREEK_BRIDGE, ry = s?.ry ?? (span ? Math.atan2(-b.uz, b.ux) : 0); return { span, id, O, x: O.x, z: O.z, y: O.y, ry, c: cos(ry), s: sin(ry), w: s?.w ?? 0, d: s?.d ?? 0, eave: 1e9, top: -1e9, n: 0, solo: O.solo, r: {}, foot: s }; }); const of = new Map(this.H.map(h => [h.O, h]));
    for (const C of T.cells) { this.byCell.set(C, { C, L: C.L.map(O => of.get(O)), parts: [], done: false }); for (const O of C.L) of.get(O).cell = C; }
    this.casts = T.castCells.filter(c => !c.solo); this.queue = [...this.byCell.values()].filter(q => !q.C.solo);
  }
  get gpu() { return this.S.renderer.backend; }
  // 閒著的時候先掃好(每幀一小段),按下隕石時多半已經有了
  idle(ms = 1) { if (!this.queue.length) return; const t0 = performance.now(), it = this.it ??= this.#scan(this.queue[0]); while (performance.now() - t0 < ms) if (it.next().done) { this.queue.shift(); this.it = null; return; } }
  *ready(C) { const q = this.byCell.get(C); if (q.done || q.C.solo) return q; if (this.queue[0] === q && this.it) { yield* this.it; this.queue.shift(); this.it = null; return q; } this.queue = this.queue.filter(o => o !== q || this.it && this.queue[0] === o); yield* this.#scan(q); return q; }

  // ───── 掃構件 ─────
  *#scan(q) {
    if (q.done) return; const { C, L } = q, find = (geo, n) => { const P = geo.attributes.position.array; return this.casts.find(c => { const g = c.o.geometry, A = g.attributes.position.array; return g.index.count === n && A[0] === P[0] && A[1] === P[1] && A[2] === P[2]; }); };
    const lo = C.lo?.geometry, nl = lo?.index.count ?? 0, A = C.main && this.#runs(C.main.geometry); yield; const B = C.fine && this.#runs(C.fine.geometry); yield; const E = lo && this.#runs(lo), cm = A && this.casts.find(c => !c.fine && c.o.geometry.index.count === C.main.geometry.index.count + nl && this.#near(c, C)), cf = B && find(C.fine.geometry, C.fine.geometry.index.count);
    // 投影用的是「主體、瓦面、主體、瓦面…」逐棟接起來的:拿頭一個頂點對一對,就知道每一件排在哪裡
    if (A) { const g = cm?.o.geometry, P = g?.attributes.position.array, I = g?.index.array, PA = C.main.geometry.attributes.position.array, PE = lo?.attributes.position.array; let p = 0, a = 0, b = 0; A.cast = new Uint32Array(A.n).fill(0xffffffff); if (E) E.cast = new Uint32Array(E.n).fill(0xffffffff); while (I && p < I.length / 3) { const v = I[p * 3] * 3, u = a < A.n ? A.v0[a] * 3 : -1, w = E && b < E.n ? E.v0[b] * 3 : -1, eq = (X, i) => i >= 0 && P[v] === X[i] && P[v + 1] === X[i + 1] && P[v + 2] === X[i + 2]; if (eq(PA, u)) { A.cast[a] = p; p += A.t1[a] - A.t0[a] + 1; a++; } else if (eq(PE, w)) { E.cast[b] = p; p += E.t1[b] - E.t0[b] + 1; b++; } else { console.warn('構件對不上投影', p); break; } } }
    if (B && cf) { B.cast = B.t0.slice(0, B.n); } yield;
    for (const [k, R, c] of [['main', A, cm], ['fine', B, cf]]) if (R) { q.parts.push(yield* this.#part(C, k, R, c, L)); } if (E) { const p = this.#lo(C, E, cm, L); q.lo = p; } yield;
    q.done = true;
  }
  #near(c, C) { return hypot(c.c.x - C.c.x, c.c.z - C.c.z) < 12; }
  // 頂點號碼連在一起的一段三角形就是一件(建模時一件一件寫進去)。後面的三角形又指回前面的頂點,就跟前面併成一件
  #runs(geo) {
    const I = geo.index.array, T = I.length / 3, t0 = [], v0 = [], v1 = []; let hi = -1; for (let t = 0; t < T; t++) { const x = I[t * 3], y = I[t * 3 + 1], z = I[t * 3 + 2], a = x < y ? (x < z ? x : z) : (y < z ? y : z), b = x > y ? (x > z ? x : z) : (y > z ? y : z); if (a > hi) { t0.push(t); v0.push(a); v1.push(b); hi = b; } else { while (v0[v0.length - 1] > a) { v0.pop(); t0.pop(); v1.pop(); } if (b > hi) hi = b; v1[v1.length - 1] = hi; } }
    const n = t0.length, t1 = new Uint32Array(n); for (let k = 0; k < n; k++) t1[k] = (k + 1 < n ? t0[k + 1] : T) - 1; return { n, t0: Uint32Array.from(t0), t1, v0: Uint32Array.from(v0), v1: Uint32Array.from(v1) };
  }
  *#part(C, kind, R, cast, L) {
    const geo = kind === 'main' ? C.main.geometry : C.fine.geometry, P = geo.attributes.position.array, M = geo.attributes.mat.array, I = geo.index.array, n = R.n, bb = new Float32Array(n * 6); for (let k = 0; k < n; k++) { let x0 = 1e9, y0 = 1e9, z0 = 1e9, x1 = -1e9, y1 = -1e9, z1 = -1e9; for (let i = R.v0[k] * 3, e = R.v1[k] * 3; i <= e; i += 3) { const x = P[i], y = P[i + 1], z = P[i + 2]; if (x < x0) x0 = x; if (x > x1) x1 = x; if (y < y0) y0 = y; if (y > y1) y1 = y; if (z < z0) z0 = z; if (z > z1) z1 = z; } bb.set([x0, y0, z0, x1, y1, z1], k * 6); } yield;
    // 併起來:沒有倒角的方料寫成六片;圓料的兩個端面各自一片
    const G = []; for (let k = 0; k < n;) { let e = k; if (R.t1[k] - R.t0[k] === 1 && k + 5 < n && this.#box6(P, R, k)) e = k + 5; else { const o = k * 6; while (e + 1 < n && e - k < 2 && R.t1[e + 1] - R.t0[e + 1] < 16 && R.t1[e + 1] - R.t0[e + 1] > 1) { const q = (e + 1) * 6; if (bb[q] < bb[o] - 0.02 || bb[q + 1] < bb[o + 1] - 0.02 || bb[q + 2] < bb[o + 2] - 0.02 || bb[q + 3] > bb[o + 3] + 0.02 || bb[q + 4] > bb[o + 4] + 0.02 || bb[q + 5] > bb[o + 5] + 0.02) break; e++; } } if (R.cast) for (let j = k; j < e; j++) if (R.cast[j + 1] !== R.cast[j] + R.t1[j] - R.t0[j] + 1) { e = j; break; } G.push(k, e); k = e + 1; } yield;
    const m = G.length / 2, p = new Part(C, kind, geo, cast), cx = new Float32Array(m), cz = new Float32Array(m); p.room(m); for (let g = 0; g < m; g++) { const k = G[g * 2], e = G[g * 2 + 1]; let x0 = 1e9, z0 = 1e9, x1 = -1e9, z1 = -1e9; for (let j = k; j <= e; j++) { x0 = min(x0, bb[j * 6]); x1 = max(x1, bb[j * 6 + 3]); z0 = min(z0, bb[j * 6 + 2]); z1 = max(z1, bb[j * 6 + 5]); } cx[g] = (x0 + x1) / 2; cz[g] = (z0 + z1) / 2; p.t0[g] = R.t0[k]; p.t1[g] = R.t1[e]; p.v0[g] = R.v0[k]; p.v1[g] = R.v1[e]; p.c[g] = R.cast ? R.cast[k] : 0xffffffff; p.lay[g] = M[I[R.t0[k] * 3] * 4]; }
    const own = this.#split(cx, cz, L); this.#range(own, L, kind); yield; let c = 0; for (let g = 0; g < m; g++) {
      const h = L[own[g]], { c: co, s: si } = h; let x0 = 1e9, y0 = 1e9, z0 = 1e9, x1 = -1e9, y1 = -1e9, z1 = -1e9; for (let i = p.v0[g] * 3, e = p.v1[g] * 3; i <= e; i += 3) { const dx = P[i] - h.x, dz = P[i + 2] - h.z, y = P[i + 1], x = dx * co - dz * si, z = dx * si + dz * co; if (x < x0) x0 = x; if (x > x1) x1 = x; if (y < y0) y0 = y; if (y > y1) y1 = y; if (z < z0) z0 = z; if (z > z1) z1 = z; }
      const lx = (x0 + x1) / 2, lz = (z0 + z1) / 2, a = (x1 - x0) / 2, b = (y1 - y0) / 2, d = (z1 - z0) / 2, nt = p.t1[g] - p.t0[g] + 1; p.x[g] = h.x + lx * co + lz * si; p.y[g] = (y0 + y1) / 2; p.z[g] = h.z - lx * si + lz * co; p.a[g] = a; p.b[g] = b; p.h[g] = d; p.hid[g] = h.id; h.n++; h.top = max(h.top, y1); if (!h.foot) { h.w = max(h.w, 2 * (abs(lx) + a)); h.d = max(h.d, 2 * (abs(lz) + d)); } if (p.lay[g] === LAYER.thatch && nt > 60) h.eave = min(h.eave, y0 + 0.1); const S = [a, b, d].sort((u, v) => v - u);
      p.big[g] = nt >= 60 && S[1] > 0.55 && S[0] > 1.4 && !this.#round(p.lay[g]) ? SHEET : S[2] > 0.5 && S[1] > 1.2 ? SLAB : S[0] > 1.15 && S[1] < 0.5 ? BAR : S[1] > 0.62 && S[2] < 0.2 && nt <= 48 ? SLAB : 0; if ((c += p.v1[g] - p.v0[g]) > 24000) { c = 0; yield; }
    }
    this.parts.set(geo, p); return p;
  }
  #round(l) { return l === LAYER.bark || l === LAYER.bark2; }
  // 六片兩個三角形的、三組對面的中心重合:是同一塊方料
  #box6(P, R, k) { for (let j = 1; j < 6; j++) if (R.t1[k + j] - R.t0[k + j] !== 1 || R.v0[k + j] !== R.v0[k] + j * 4) return false; const c = j => { const v = R.v0[k + j] * 3, o = [0, 0, 0]; for (let i = 0; i < 4; i++) for (let a = 0; a < 3; a++) o[a] += P[v + i * 3 + a] / 4; return o; }, A = [0, 1, 2, 3, 4, 5].map(c); for (let a = 0; a < 3; a++) { const m = A[0][a] + A[1][a]; if (abs(A[2][a] + A[3][a] - m) > 4e-3 || abs(A[4][a] + A[5][a] - m) > 4e-3) return false; } return true; }
  // 構件照「一棟接一棟」的順序排,所以每件屬於哪一棟是一路往後的:挑總距離最短的切法
  #split(cx, cz, L) {
    const n = cx.length, m = L.length, own = new Uint8Array(n); if (m < 2) return own; let F = new Float64Array(m), N = new Float64Array(m); const B = new Uint8Array(n * m), cost = (i, s) => { const h = L[s], dx = cx[i] - h.x, dz = cz[i] - h.z, u = abs(dx * h.c - dz * h.s) / (max(1, h.w) / 2 + 2.4), v = abs(dx * h.s + dz * h.c) / (max(1, h.d) / 2 + 2.4), e = max(u, v); return min(e * e, 60) + (e > 1.6 ? 4 : 0); };
    for (let i = 0; i < n; i++) { let best = 1e18, bi = 0; for (let s = 0; s < m; s++) { const f = i ? F[s] : 0; if (f < best) { best = f; bi = s; } N[s] = best + cost(i, s); B[i * m + s] = bi; } [F, N] = [N, F]; } let s = 0; for (let k = 1; k < m; k++) if (F[k] < F[s]) s = k; for (let i = n - 1; i >= 0; i--) { own[i] = s; s = B[i * m + s]; } return own;
  }
  #range(own, L, kind) { for (let i = 0; i < own.length; i++) { const r = L[own[i]].r[kind] ??= [i, i]; r[1] = i + 1; } }
  // 遠看的瓦面:每一片坡一件
  #lo(C, R, cast, L) { const geo = C.lo.geometry, P = geo.attributes.position.array, n = R.n, cx = new Float32Array(n), cz = new Float32Array(n), p = new Part(C, 'lo', geo, cast); p.room(n); for (let k = 0; k < n; k++) { let x = 0, z = 0, y = 1e9; const m = R.v1[k] - R.v0[k] + 1; for (let v = R.v0[k]; v <= R.v1[k]; v++) { x += P[v * 3] / m; z += P[v * 3 + 2] / m; y = min(y, P[v * 3 + 1]); } cx[k] = x; cz[k] = z; p.x[k] = x; p.y[k] = y; p.z[k] = z; for (const q of ['t0', 't1', 'v0', 'v1']) p[q][k] = R[q][k]; p.c[k] = R.cast[k]; } const own = this.#split(cx, cz, L); this.#range(own, L, 'lo'); for (let k = 0; k < n; k++) { const h = L[own[k]]; p.hid[k] = h.id; h.eave = min(h.eave, p.y[k]); } this.parts.set(geo, p); return p; }

  // ───── 從原處抽掉 ─────
  // 先記進清單 H(每一顆各有一份),撞擊那一刻才在顯示卡上把那幾段索引填零。投影用的那份一起
  cut(H, p, k) { this.#add(H, p.geo.index, p.t0[k], p.t1[k] - p.t0[k] + 1); if (p.cast && p.c[k] !== 0xffffffff) this.#add(H, p.cast.o.geometry.index, p.c[k], p.t1[k] - p.t0[k] + 1); }
  #add(H, ix, t, n) { const q = H[H.length - 1], o = H[H.length - 2]; for (const e of [q, o]) if (e && e.ix === ix && e.t + e.n === t) { e.n += n; return; } H.push({ ix, t, n }); }
  // 相鄰的併成一段
  pack(H) { H.sort((a, b) => a.ix === b.ix ? a.t - b.t : a.ix.id - b.ix.id); const L = []; for (const q of H) { const o = L[L.length - 1]; if (o && o.ix === q.ix && o.t + o.n >= q.t) o.n = max(o.n, q.t + q.n - o.t); else L.push(q); } return L; }
  run(L) { this.todo.push(...L); }
  // ms:這一幀最多花多久。要填的段數很多時分幾幀,躲在火光裡
  flush(ms = 2.5) { if (!this.todo.length) return; const Q = this.gpu.device.queue, t0 = performance.now(); let i = 0; for (const T = this.todo; i < T.length; i++) { const { ix, t, n } = T[i], b = this.#buf(ix); this.hot.add(ix); for (let a = 0; a < n; a += 65536) Q.writeBuffer(b, (t + a) * 12, ZERO, 0, min(65536, n - a) * 3); if ((i & 63) === 63 && performance.now() - t0 > ms) { i++; break; } } this.todo.splice(0, i); }
  // 遠處的細件還沒畫過,顯示卡上沒有它的索引:先建好,不然之後畫的時候又完整地冒出來
  #buf(ix) { const g = this.gpu; let b = g.get(ix).buffer; if (!b) { g.createIndexAttribute(ix); b = g.get(ix).buffer; } return b; }
  // 原來的索引再送一次;構件全部當作還在
  restore() { const Q = this.gpu.device.queue; this.todo.length = 0; for (const ix of this.hot) { const b = this.gpu.get(ix).buffer; if (b) Q.writeBuffer(b, 0, ix.array); } this.hot.clear(); for (const p of this.parts.values()) { p.st.fill(0); if (p.tw) p.tw.clear(); } for (const h of this.H) { h.rack = null; h.hurt = h.open = h.ver = 0; } }
}
