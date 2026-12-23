// 一棟房子挨了一顆會怎樣。由近到遠:整棟炸碎 → 柱子齊腰折倒、屋頂整片蓋下來 → 歪著、迎風面的屋頂掀掉 → 只掉一片片瓦。
// 房子切成三公尺左右的大塊(一片屋頂、一面牆、一間的柱樑):靠近爆心的打散成一根根、一片片,外圍的整塊飛出去;沒有炸到的照原樣留著。
//   yield* wreck.house(job, H);     // 墜落途中算好:誰會飛、誰會倒,都登記成 rubble.js 的剛體
//   wreck.strip(job, H);            // 只掉瓦
import * as THREE from 'three/webgpu';
import { LAYER, TILE } from '../core/materials.js';
import { noise2 } from '../world/layout.js';
import { BAR, SHEET, SLAB } from './city.js';
import { HID, Twin } from './rubble.js';

const { min, max, abs, sqrt, floor, ceil, hypot, sin, cos, round, PI } = Math, clamp = (x, a, b) => max(a, min(b, x)), mix = (a, b, t) => a + (b - a) * t, sm = (a, b, x) => { const t = clamp((x - a) / (b - a), 0, 1); return t * t * (3 - 2 * t); };
const hash = (a, b = 0, c = 0) => { let n = Math.imul(a, 374761393) + Math.imul(b, 668265263) + Math.imul(c, 1440662683) | 0; n = Math.imul(n ^ n >>> 13, 1274126177); return ((n ^ n >>> 16) >>> 0) / 4294967296; };
const KEYS = Object.keys(LAYER);

// ───── 小工具 ─────
// 對稱矩陣的三個主軸(雅可比法)。回傳 [長軸, 中軸, 短軸] 列向量
export function axes(c) {
  const a = [c[0], c[1], c[2], c[1], c[3], c[4], c[2], c[4], c[5]], v = [1, 0, 0, 0, 1, 0, 0, 0, 1];
  for (let n = 0; n < 6; n++) { let off = 0; for (const [p, q] of PQ) {
    const d = a[p * 3 + q]; if (abs(d) < 1e-9) continue; off += abs(d); const t0 = (a[q * 3 + q] - a[p * 3 + p]) / (2 * d), t = (t0 < 0 ? -1 : 1) / (abs(t0) + sqrt(t0 * t0 + 1)), co = 1 / sqrt(t * t + 1), s = t * co;
    for (let k = 0; k < 3; k++) { const x = a[k * 3 + p], y = a[k * 3 + q]; a[k * 3 + p] = co * x - s * y; a[k * 3 + q] = s * x + co * y; } for (let k = 0; k < 3; k++) { const x = a[p * 3 + k], y = a[q * 3 + k]; a[p * 3 + k] = co * x - s * y; a[q * 3 + k] = s * x + co * y; } for (let k = 0; k < 3; k++) { const x = v[k * 3 + p], y = v[k * 3 + q]; v[k * 3 + p] = co * x - s * y; v[k * 3 + q] = s * x + co * y; }
  } if (off < 1e-7) break; }
  const o = [0, 1, 2].sort((i, j) => a[j * 4] - a[i * 4]), A = o.map(i => [v[i], v[3 + i], v[6 + i]]), [X, Y] = A; A[2] = [X[1] * Y[2] - X[2] * Y[1], X[2] * Y[0] - X[0] * Y[2], X[0] * Y[1] - X[1] * Y[0]]; return A;
}
const PQ = [[0, 1], [0, 2], [1, 2]];
// 三個軸(列向量、右手)→ 四元數
export const quat = ([X, Y, Z]) => { const m00 = X[0], m10 = X[1], m20 = X[2], m01 = Y[0], m11 = Y[1], m21 = Y[2], m02 = Z[0], m12 = Z[1], m22 = Z[2], t = m00 + m11 + m22; if (t > 0) { const s = 0.5 / sqrt(t + 1); return [(m21 - m12) * s, (m02 - m20) * s, (m10 - m01) * s, 0.25 / s]; } if (m00 > m11 && m00 > m22) { const s = 2 * sqrt(max(1e-9, 1 + m00 - m11 - m22)); return [0.25 * s, (m01 + m10) / s, (m02 + m20) / s, (m21 - m12) / s]; } if (m11 > m22) { const s = 2 * sqrt(max(1e-9, 1 + m11 - m00 - m22)); return [(m01 + m10) / s, 0.25 * s, (m12 + m21) / s, (m02 - m20) / s]; } const s = 2 * sqrt(max(1e-9, 1 + m22 - m00 - m11)); return [(m02 + m20) / s, (m12 + m21) / s, 0.25 * s, (m10 - m01) / s]; };
// 一群點的外框:中心、半長(長到短)、三軸
export function frame(P) {
  const n = P.length / 3; let x = 0, y = 0, z = 0; for (let i = 0; i < n; i++) { x += P[i * 3]; y += P[i * 3 + 1]; z += P[i * 3 + 2]; } x /= n; y /= n; z /= n; const c = [0, 0, 0, 0, 0, 0]; for (let i = 0; i < n; i++) { const a = P[i * 3] - x, b = P[i * 3 + 1] - y, d = P[i * 3 + 2] - z; c[0] += a * a; c[1] += a * b; c[2] += a * d; c[3] += b * b; c[4] += b * d; c[5] += d * d; }
  const X = axes(c), lo = [1e9, 1e9, 1e9], hi = [-1e9, -1e9, -1e9]; for (let i = 0; i < n; i++) { const a = P[i * 3] - x, b = P[i * 3 + 1] - y, d = P[i * 3 + 2] - z; for (let k = 0; k < 3; k++) { const t = a * X[k][0] + b * X[k][1] + d * X[k][2]; if (t < lo[k]) lo[k] = t; if (t > hi[k]) hi[k] = t; } }
  let h = [0, 1, 2].map(k => max(0.01, (hi[k] - lo[k]) / 2)); const o = [x, y, z]; for (let k = 0; k < 3; k++) { const m = (hi[k] + lo[k]) / 2; for (let j = 0; j < 3; j++) o[j] += X[k][j] * m; } if (h[1] < h[2]) { h = [h[0], h[2], h[1]]; const Y = X[1]; X[1] = X[2]; X[2] = [-Y[0], -Y[1], -Y[2]]; } if (h[0] < h[1]) { h = [h[1], h[0], h[2]]; const Y = X[0]; X[0] = X[1]; X[1] = [-Y[0], -Y[1], -Y[2]]; } return { c: o, h, X };
}

export class Wreck {
  constructor(ruin) { this.R = ruin; this.S = ruin.S; this.soft = new Set(['thatch', 'reed', 'mat', 'linen', 'hessian'].map(k => LAYER[k])); this.wood = new Set(['timber', 'studded', 'planks', 'planksGrey', 'thatch', 'reed', 'bamboo', 'mat', 'bark', 'bark2'].map(k => LAYER[k])); this.stone = new Set(['brick', 'rammed', 'clay', 'plaster'].map(k => LAYER[k])); this.tiles = new Map(); }
  twin(p) { return p.tw ?? new Twin(this.R.rub, p); }

  // ───── 會壞成怎樣 ─────
  // 切塊的格子:屋頂沿屋脊三公尺多一段、前後坡分開;牆與柱一間一塊。邊界微微扭著走,裂開才不是直線
  #grid(H) { const r = k => hash(H.id, k, 77), hz = max(1, H.d / 2), nz = max(1, round(hz / 3.4)); const G = H.grid ??= { gx: 2.9 + 0.7 * r(1), gz: hz / nz + 0.01, gy: 2.7, ox: r(2) * 3, oz: r(3) * 3, s: r(4) * 9, eave: H.eave < 1e8 ? H.eave - 0.12 : H.y + max(2.3, (H.top - H.y) * 0.62) }; return G; }
  #cell(job, H, M, x, y, z) {
    const G = H.grid, dx = x - H.x, dz = z - H.z, u = dx * H.c - dz * H.s, w = dx * H.s + dz * H.c, roof = y > G.eave, j = 0.32 * sin(u * 1.9 + w * 1.3 + G.s) + 0.16 * sin(w * 4.1 - u * 2.7 + G.s * 3), iu = floor((u + j + G.ox) / G.gx), iw = roof ? (w > 0 ? floor((w + j * 0.6) / G.gz) : -1 - floor((-w + j * 0.6) / G.gz)) : floor((w + j + G.oz) / G.gx), iy = roof ? 31 : clamp(floor((y - H.y) / G.gy), 0, 30), key = (iu + 128) | (iw + 128) << 8 | iy << 16; let c = M.get(key); if (c) return c;
    const cu = (iu + 0.5) * G.gx - G.ox, cw = roof ? (iw >= 0 ? iw + 0.5 : iw + 0.5) * G.gz : (iw + 0.5) * G.gx - G.oz, X = H.x + cu * H.c + cw * H.s, Z = H.z - cu * H.s + cw * H.c, Y = roof ? min(H.top, max(y, G.eave + 0.6)) : H.y + (iy + 0.5) * G.gy, h1 = hash(H.id * 31 + iu, iw, iy), h2 = hash(H.id * 17 + iu, iw + 9, iy + job.j * 3), q = job.dist(X, Y, Z);
    c = { roof, u: cu, w: cw, x: X, y: Y, z: Z, q, h1, h2, fly: q < 0.84 + 0.27 * h1, shat: q < job.shat + 0.34 * h2, ref: null, wind: false }; M.set(key, c); return c;
  }

  *house(job, H) {
    const { city, rub } = this.R, Q = city.byCell.get(H.cell), [main, fine] = [Q.parts.find(p => p.kind === 'main'), Q.parts.find(p => p.kind === 'fine')], { c, R, L, s } = job, r = this.R.r, G = this.#grid(H), M = new Map(), base = H.y + 0.34, tall = H.top - H.y > 14, small = H.w * H.d < 13 || !H.foot;
    if (H.span) return yield* this.#span(job, H, main, fine);
    const dx = c.x - H.x, dz = c.z - H.z, lx = dx * H.c - dz * H.s, lz = dx * H.s + dz * H.c, ll = hypot(lx, lz) || 1, ex = max(0, abs(lx) - H.w / 2), ez = max(0, abs(lz) - H.d / 2), rho = (hypot(ex, ez) + 0.30 * min(H.w, H.d, 9)) / R + (hash(H.id, job.j, 5) - 0.5) * 0.16;
    // 柱子斷掉幾成:撐不撐得住看這個
    let all = 0, lost = 0; if (main && H.r.main) for (let k = H.r.main[0]; k < H.r.main[1]; k++) { if (main.b[k] < 0.9 || main.a[k] > 0.35 || main.h[k] > 0.35 || main.y[k] > G.eave) continue; all++; if (main.st[k] || this.#cell(job, H, M, main.x[k], main.y[k], main.z[k]).fly) lost++; } const gone = all ? lost / all : rho < 0.95 ? 1 : 0;
    // 由近到遠的四道界線,等級越高過渡帶越寬
    const a1 = mix(0.92, 1.10, L), a2 = mix(1.08, 1.42, L), a3 = mix(1.32, 1.85, L), a4 = mix(1.75, 2.75, L); let th = 0; if (!H.rack && !small && !tall) { if (gone > 0.52) th = mix(64, 87, r()); else if (rho < a1 && L > 0.12) th = mix(58, 87, r()); else if (rho < a2) th = mix(46, 13, (rho - a1) / (a2 - a1)) * mix(0.7, 1.15, r()) * mix(0.3, 1, L); else if (rho < a3) th = mix(11, 1.5, (rho - a2) / (a3 - a2)) * mix(0.5, 1.3, r()) * mix(0.35, 1, L); if (gone > 0.18) th = max(th, mix(16, 44, r())); if (gone > 0 && th < 1.5) th = 0; } else if (tall && gone > 0.3) th = 80;
    const pr = th > 50 ? 0.10 : rho < a3 ? mix(0.62, 0.0, clamp((rho - a1) / (a3 - a1), 0, 1)) * mix(0.35, 1, L) : 0, ps = clamp((a4 - rho) / (a4 - a1), 0, 1) * mix(0.55, 1, L), side = (u, w) => (w > 0 ? lz : -lz) / ll * 0.75 + (u > 0 ? lx : -lx) / ll * 0.35;   // side:這片坡面朝不朝著爆心
    const blow = small && H.foot && rho < a2 && rho > 0; const roofGo = c2 => { if (c2.seen) return; c2.seen = true; if (blow && !c2.fly) { c2.fly = c2.wind = true; c2.shat = c2.h2 < 0.5; return; } if (!c2.fly && c2.roof && !H.rack) { const f = side(c2.u, c2.w); if (c2.h1 < pr * (0.35 + 0.75 * (f * 0.5 + 0.5))) { c2.fly = c2.wind = true; c2.shat = c2.h2 < 0.25; } } }, strip = (x, y, z) => { if (ps <= 0) return false; const ax = x - H.x, az = z - H.z, u = ax * H.c - az * H.s, w = ax * H.s + az * H.c, f = side(u, w) * 0.5 + 0.5, n = noise2(u * 0.62 + G.s * 3, w * 0.62 + G.s) * 0.72 + noise2(u * 2.3, w * 2.3 + G.s) * 0.28; return n < 0.18 + 0.62 * ps * (0.30 + 0.85 * f) - 0.16 * (1 - ps); };
    // 站不住的整棟往外倒:柱與牆繞著自己的腳轉,屋頂跟著柱頭平移、蓋下來
    let g = null; if (th > 0) { const ang = Math.atan2(H.x - c.x, H.z - c.z) + (r() - 0.5) * 0.5, sx = sin(ang), sz = cos(ang), tilt = th * (0.05 + 0.12 * r()) * (r() < 0.5 ? -1 : 1) * PI / 180; g = rub.group({ kind: 1, piv: [H.x, H.y + 0.1, H.z], he: clamp(G.eave - H.y, 1.8, 5.2), ax: [sz, 0, -sx], dir: [sx, sz], th: th * PI / 180, tilt, H, job, delay: job.reach(H.x, H.z), heavy: th > 50 }); if (g) { job.groups.push(g); H.rack = g; } }
    const topY = H.y + 0.80 * (G.eave - H.y), refs = [], tasks = [], ref = (o) => { const e = { P: [], id: 0, v: 0, lay: 0, soft: false, wood: 0, n: 0, ...o }; refs.push(e); return e; };
    const flyRef = (c2, solo = false) => solo || c2.shat ? ref({ c2, fly: true, solo: true }) : c2.ref ??= ref({ c2, fly: true }), top = { ref: null }, rackRef = (c2, isTop) => isTop ? (g.th < 0.62 ? (top.ref ??= ref({ g, role: 2, c2 })) : c2.ref ??= ref({ g, role: 2, c2 })) : c2.low ??= ref({ g, role: 1, c2 }), note = (e, p, k) => { e.lay = p.lay[k]; e.n++; if (this.soft.has(p.lay[k])) e.sf = (e.sf ?? 0) + 1; if (this.wood.has(p.lay[k])) e.wood++; };
    const pts = (e, p, k, m = 14) => { const V = p.geo.attributes.position.array, a = p.v0[k], b = p.v1[k], st = max(1, floor((b - a + 1) / m)); for (let v = a; v <= b; v += st) e.P.push(V[v * 3], V[v * 3 + 1], V[v * 3 + 2]); };
    // 先把每一件歸到哪一塊
    let work = 0; for (const p of [main, fine]) { const rg = p && H.r[p.kind]; if (!rg) continue; for (let k = rg[0]; k < rg[1]; k++) {
      if (++work % 260 === 0) yield; if (p.st[k]) continue; const y = p.y[k], b = p.b[k], sz2 = max(p.a[k], b, p.h[k]) * 2, big = p.big[k];
      if (big === SLAB && p.a[k] > 1.1 && p.h[k] > 1.1 && y + b < H.y + 1.0 && this.stone.has(p.lay[k])) { this.#plinth(job, H, p, k, tasks, ref); continue; }   // 台基:只有坑裡的那一角被掀起來
      const c2 = this.#cell(job, H, M, p.x[k], y, p.z[k]); roofGo(c2); const isTop = g && (y - b > topY || c2.roof || y > G.eave - 0.35);
      if (big === SHEET) { this.#sheet(job, H, M, p, k, { roofGo, flyRef, rackRef, g, topY, tasks, G, note }); continue; }
      const long = big === BAR && sz2 > 3.7; if (!c2.fly && !(long && this.#ends(job, H, M, p, k, roofGo))) { if (g && y + b > base) { const e = rackRef(c2, isTop); pts(e, p, k, 8); note(e, p, k); tasks.push([0, p, k, e]); } continue; }
      if (c2.fly && sz2 < 0.34 && c2.q < 0.5 && r() < 0.6 * job.L) { job.kill(p, k); continue; }   // 小件化成灰
      // 立柱齊腰斷:留一截樁子
      if (big === BAR && (long || c2.shat)) { this.#bar(job, H, M, p, k, c2, { roofGo, flyRef, rackRef, g, topY, tasks, note, base }); continue; }
      if (big === SLAB && c2.shat) { this.#slab(job, H, p, k, c2, { flyRef, tasks, note }); continue; }
      const e = flyRef(c2); pts(e, p, k, c2.shat ? 24 : 10); note(e, p, k); tasks.push([0, p, k, e]); } }
    // 瓦:跟著自己那一塊;炸散的一片片飛;掀掉的那幾片也飛
    const O = H.O, hi = O.hi[0] ?? H.hi, tl = hi && H.y < 1e3 ? this.#tiles(H, hi) : null; let strips = 0; if (tl) { const A = hi.geometry.attributes.iA.array, D = tl.plan, n = tl.n; for (let i = 0; i < n; i++) {
      if (D[i]) continue; if (++work % 900 === 0) yield; const x = A[i * 4], y = A[i * 4 + 1], z = A[i * 4 + 2], c2 = this.#cell(job, H, M, x, y, z); roofGo(c2); let e = null; if (c2.fly) { if (c2.shat || (hash(i, H.id) < 0.10 + 0.25 * (1 - c2.q))) e = this.#loose(job, i, tl, A, c2, null); else e = flyRef(c2); } else if (strip(x, y, z)) { strips++; e = this.#loose(job, i, tl, A, c2, g); } else if (g) e = rackRef(c2, true);
      if (!e) continue; if (e.P) { if (e.P.length < 240 && (i & 7) === 0) e.P.push(x, y, z); e.n += 0.1; e.tl = true; } tasks.push([3, tl, i, e]); } }
    // 登記剛體,再寫頂點
    for (const e of refs) { if (++work % 90 === 0) yield; this.#body(job, H, e, g); } let w2 = 0; for (const q of tasks) { if (++w2 % 500 === 0) yield; const [t, a, b, e] = q; if (t === 0) { job.kill(a, b); if (e.role) a.st[b] = 2; if (e.id) this.twin(a).add(b, e.id), job.twins.add(a.tw); } else if (t === 3) { const id = a.plan[b] = e.id || HID; let U = job.tiles.get(a); if (!U) job.tiles.set(a, U = []); U.push(b, id); } else if (t === 1) this.#putSheet(job, q); else if (t === 2) this.#putStick(job, q); else if (t === 4) this.#putPanel(job, q); else if (t === 5) this.#putBox(job, q); }
    if (tasks.length || strips) this.#far(job, H, tl, Q.lo);
    H.hurt = max(H.hurt ?? 0, gone, th / 90, ps * 0.2); H.open = max(H.open ?? 0, gone > 0.5 || th > 50 ? 1 : pr > 0.2 ? 0.5 : 0); return tasks.length;
  }
  // 橋:炸到的那一段飛出去;拱斷了就撐不住,剩下的橋身一段段掉進河裡。橋台、插在水裡的樁留著
  *#span(job, H, main, fine) {
    const { rub, city } = this.R, r = this.R.r, M = new Map(), arch = H.span === 'arch', L0 = arch ? 9.7 : H.w / 2 + 1, gx = arch ? 2.6 : 2.2, gw = H.d / (arch ? 3 : 2) + 0.01, seed = hash(job.j, 3) * 9, refs = [], tasks = [], ref = o => { const e = { P: [], id: 0, lay: 0, wood: 0, n: 0, ...o }; refs.push(e); return e; }, loc = (x, z) => { const dx = x - H.x, dz = z - H.z; return [dx * H.c - dz * H.s, dx * H.s + dz * H.c]; };
    const cell = (x, y, z) => { const [u, w] = loc(x, z), iu = floor((u + 0.4 * sin(w * 1.7 + seed)) / gx), iw = floor((w + H.d / 2) / gw), k = (iu + 64) << 8 | (iw + 8); let c = M.get(k); if (!c) { const q = job.dist(x, max(y, job.c.y - 1), z), h1 = hash(iu, iw, job.j), h2 = hash(iw, iu, job.j + 7); c = { q, h1, h2, u: (iu + 0.5) * gx, fly: q < 0.86 + 0.24 * h1, shat: q < job.shat + 0.30 * h2, ref: null, low: null }; M.set(k, c); } return c; };
    const all = []; let cut = 0, n = 0; for (const p of [main, fine]) { const rg = p && H.r[p.kind]; if (rg) for (let k = rg[0]; k < rg[1]; k++) { if (p.st[k]) continue; const c2 = cell(p.x[k], p.y[k], p.z[k]), pile = p.b[k] > 1.1 && p.y[k] - p.b[k] < -1, body = abs(c2.u) < L0; if (body && !pile) { n++; if (c2.fly) cut++; } all.push([p, k, c2, pile, body]); } } if (!all.length || !cut) return 0; yield;
    const fall = cut > n * 0.10, g = fall && rub.group({ kind: 3, piv: [H.x, H.y + 4, H.z], he: 0.1, ax: [H.c, 0, -H.s] }), o = { roofGo() {}, flyRef: (c2, solo) => solo || c2.shat ? ref({ c2, fly: true, solo: true }) : c2.ref ??= ref({ c2, fly: true }), rackRef: c2 => c2.low ??= ref({ g, role: 2, c2 }), g: null, topY: 1e9, tasks, base: 1e9, note: (e, p, k) => { e.lay = p.lay[k]; e.n++; if (this.wood.has(p.lay[k])) e.wood++; } }, pts = (e, p, k, m) => { const V = p.geo.attributes.position.array, st = max(1, floor((p.v1[k] - p.v0[k] + 1) / m)); for (let v = p.v0[k]; v <= p.v1[k]; v += st) e.P.push(V[v * 3], V[v * 3 + 1], V[v * 3 + 2]); };
    let work = 0, s0 = 1e3, s1 = -1e3; for (const [p, k, c2, pile, body] of all) { if (++work % 200 === 0) yield; if (c2.fly) { s0 = min(s0, c2.u - gx / 2); s1 = max(s1, c2.u + gx / 2); if (p.big[k] === BAR && (c2.shat || p.a[k] > 1.9)) { this.#beam(job, p, k, c2, o); continue; } const e = o.flyRef(c2); pts(e, p, k, c2.shat ? 24 : 10); o.note(e, p, k); tasks.push([0, p, k, e]); } else if (fall && body && !pile) { const e = o.rackRef(c2); pts(e, p, k, 8); o.note(e, p, k); tasks.push([0, p, k, e]); } }
    for (const e of refs) { if (++work % 90 === 0) yield; if (!e.P.length) { e.id = HID; continue; } const F = e.F ?? frame(e.P), id = e.id = rub.alloc(1); if (!id) { e.id = HID; continue; } const wood = e.wood > e.n * 0.4, x = quat(F.X); if (e.fly) job.throw(id, { c: F.c, h: F.h, x, wood, lay: e.lay, slab: !e.solo, tint: mix(0.45, 1, clamp(e.c2.q, 0, 1)) }); else rub.put(id, { c: F.c, h: F.h, x, wood, j: job.j, g: g.id, role: 2, delay: 0.12 + abs(abs(e.c2.u) - L0) * 0.03, drag: 0.2 }); }
    for (const q of tasks) { if (++work % 400 === 0) yield; const [t, a, b, e] = q; if (t === 0) { job.kill(a, b); if (e.id) this.twin(a).add(b, e.id), job.twins.add(a.tw); } else this.#putStick(job, q); }
    if (g) { g.slide = { g, big: false, hold: 0.35, t: 0, tilt: (r() - 0.5) * 0.16, smp: refs.filter(e => !e.fly && e.P.length).map(e => [e.P[0], e.P[1], e.P[2], 0.3]) }; job.groups.push(g); s0 = min(s0, -L0); s1 = max(s1, L0); } if (arch) job.hole = [s0, s1]; return tasks.length;
  }
  // 橋的長料:照段鋸開,都跟著飛
  #beam(job, p, k, c2, o) { const r = this.R.r, V = p.geo.attributes.position.array, P = []; for (let v = p.v0[k], st = max(1, floor((p.v1[k] - v + 1) / 40)); v <= p.v1[k]; v += st) P.push(V[v * 3], V[v * 3 + 1], V[v * 3 + 2]); const { c, h, X } = frame(P), q0 = p.geo.index.array[p.t0[k] * 3], C = p.geo.attributes.color.array, col = [C[q0 * 4], C[q0 * 4 + 1], C[q0 * 4 + 2]]; let t = -h[0]; while (t < h[0] - 0.05) { let l = c2.shat ? 0.9 + 1.7 * r() : 2.2 + 1.6 * r(); if (h[0] - t - l < 0.6) l = h[0] - t; const m = t + l / 2, O = [0, 1, 2].map(i => c[i] + X[0][i] * m), hh = [l / 2, h[1], h[2]], e = o.flyRef(c2, true); e.F = { c: O, h: hh, X }; e.P.push(...O); o.note(e, p, k); o.tasks.push([2, p, k, e, O, X, hh, p.lay[k], col, m]); t += l; } }
  // 長料的兩頭有沒有伸進會飛的那幾塊
  #ends(job, H, M, p, k, roofGo) { const l = p.a[k] > p.h[k] ? [p.a[k] - 0.5, 0] : [0, p.h[k] - 0.5]; if (p.b[k] > max(p.a[k], p.h[k])) return false; for (const e of [-1, 1]) { const u = l[0] * e, w = l[1] * e, c = this.#cell(job, H, M, p.x[k] + u * H.c + w * H.s, p.y[k], p.z[k] - u * H.s + w * H.c); roofGo(c); if (c.fly) return true; } return false; }

  // ───── 登記 ─────
  #body(job, H, e, g) {
    const { rub } = this.R, r = this.R.r; if (!e.P.length) { e.id = HID; return; } if (job.left <= 0 && e.fly) { e.id = HID; return; } const F = e.F ?? frame(e.P), { c, h, X } = F, id = e.id = rub.alloc(1); if (!id) { e.id = HID; return; } job.left--; const wood = e.wood > e.n * 0.4 || e.wd, x = quat(X); if (e.tl && h[2] < 0.12) h[2] = 0.12;
    if (!e.fly) { rub.put(id, { c, h, x, wood, j: job.j, g: g.id, role: e.role, delay: g.delay, drag: 0.15, tint: 1 }); return; }
    job.throw(id, { c, h, x, wood, soft: (e.sf ?? 0) > e.n * 0.6, lay: e.lay, wind: e.c2?.wind, slab: !e.solo && e.tl, tint: e.solo ? mix(0.34, 0.85, clamp(e.c2.q, 0, 1)) + 0.25 * (r() - 0.4) : mix(0.62, 0.95, clamp(e.c2.q, 0, 1)) });
  }
  #loose(job, i, tl, A, c2, g) { const r = this.R.r, { rub } = this.R; if (job.loose <= 0 || r() > job.pt || !(job.left > 0)) return { id: HID }; const id = rub.alloc(1); if (!id) return { id: HID }; job.loose--; job.left--; const Q = tl.hi.geometry.attributes.iQ.array; job.throw(id, { c: [A[i * 4], A[i * 4 + 1], A[i * 4 + 2]], h: [0.15, 0.12, 0.03], x: mulq([Q[i * 4], Q[i * 4 + 1], Q[i * 4 + 2], Q[i * 4 + 3]], TILEQ), wood: false, tile: true, weak: !c2.fly, tint: 1 }); return { id }; }
  // 一棟房子的瓦:位置沿用原本的實例,多一個「跟著哪一件」
  #tiles(H, hi) {
    let t = this.tiles.get(H.id); if (t) { if (!t.on) this.#take(H, t); return t; } const { S } = this, { rub } = this.R, g0 = hi.geometry, n = g0.instanceCount, g = new THREE.InstancedBufferGeometry(); for (const k of ['position', 'normal', 'ka', 'iA', 'iQ', 'iC']) g.setAttribute(k, g0.getAttribute(k)); g.setIndex(g0.index); const pid = new THREE.InstancedBufferAttribute(new Uint32Array(n), 1); g.setAttribute('iP', pid); g.instanceCount = n; const mk = (m, sc, l) => { const o = new THREE.Mesh(g, m); o.frustumCulled = false; o.matrixAutoUpdate = false; if (l) o.layers.set(l); o.visible = false; sc.add(o); return o; };
    t = { H, hi, g, n, pid, main: mk(rub.tile, S.scene), cast: mk(rub.tileDep, S.casters, 3), plan: new Uint32Array(n), on: false }; this.tiles.set(H.id, t); this.#take(H, t); return t; }
  // 接手這一棟的瓦:墜落途中就換上,編號全是 0(不動),看起來跟原本一樣;撞擊那一刻只要改編號。遠看的瓦面也一起接手
  #take(H, t) { const O = H.O, { city } = this.R, q = city.byCell.get(H.cell), lo = q.lo, rg = H.r.lo; t.on = t.live = true; H.hi = t.hi; t.cell = q; t.keep = [O.hi, O.lo]; for (const o of [...O.hi, ...O.lo]) o.visible = false; O.hi = []; O.lo = []; if (!rg || !lo) { this.R.lod.x = 1e9; return; } const I = lo.geo.index.array, L = [], cut = []; for (let k = rg[0]; k < rg[1]; k++) { lo.st[k] = 1; city.cut(cut, lo, k); for (let i = lo.t0[k]; i < lo.t1[k]; i += 2) L.push(I[i * 3], I[i * 3 + 1], I[i * 3 + 2], I[i * 3 + 5], 0); } city.run(city.pack(cut)); this.R.farQ.push([H, this.twin(lo), L]); }

  // ───── 遠看的瓦面 ─────
  // 每一格四個角都跟著同一件才留,裂縫自然空出來;掀掉瓦的地方看得到底下的望板
  #far(job, H, tl, lo) {
    const rg = H.r.lo; if (!rg || !lo || !tl) return; const V = lo.geo.attributes.position.array, I = lo.geo.index.array, tw = this.twin(lo), A = tl.hi.geometry.attributes.iA.array, D = tl.plan, B = new Map(), ky = (x, y, z) => floor(x / 0.75) * 73856093 ^ floor(z / 0.75) * 19349663 ^ floor(y / 1.6) * 83492791; for (let i = 0; i < tl.n; i++) { const k = ky(A[i * 4], A[i * 4 + 1], A[i * 4 + 2]), q = B.get(k); if (q) q.push(i); else B.set(k, [i]); }
    const near = (x, y, z) => { let b = 1e9, at = -1; for (let a = -1; a <= 1; a++) for (let e = -1; e <= 1; e++) for (let f = -1; f <= 1; f++) { const q = B.get(ky(x + a * 0.75, y + f * 1.6, z + e * 0.75)); if (q) for (const i of q) { const d = (A[i * 4] - x) ** 2 + (A[i * 4 + 1] - y) ** 2 + (A[i * 4 + 2] - z) ** 2; if (d < b) { b = d; at = i; } } } return at < 0 ? HID : D[at]; };
    const L = []; for (let k = rg[0]; k < rg[1]; k++) { for (let t = lo.t0[k]; t < lo.t1[k]; t += 2) { const a = I[t * 3], b = I[t * 3 + 1], c = I[t * 3 + 2], d = I[t * 3 + 5], x = (V[a * 3] + V[d * 3]) / 2, y = (V[a * 3 + 1] + V[d * 3 + 1]) / 2, z = (V[a * 3 + 2] + V[d * 3 + 2]) / 2; let p = near(x, y, z); if (p === HID) continue; const e = this.R.isTile(p) ? HID : p; if (e === HID) continue; L.push(a, b, c, d, e); } }
    job.far.push([H, tw, L]);
  }

  // ───── 切開 ─────
  // 一整片(望板、草頂):照原來的格子拆成一塊塊四邊形,各跟各的
  #sheet(job, H, M, p, k, o) {
    const I = p.geo.index.array, V = p.geo.attributes.position.array, Q = [], { G, g } = o; let any = false; for (let t = p.t0[k]; t <= p.t1[k]; t++) { const a = I[t * 3], b = I[t * 3 + 1], c = I[t * 3 + 2], u = t + 1, two = u <= p.t1[k] && I[u * 3] === a && I[u * 3 + 1] === c, d = two ? I[u * 3 + 2] : c, x = (V[a * 3] + V[c * 3]) / 2, y = (V[a * 3 + 1] + V[c * 3 + 1]) / 2, z = (V[a * 3 + 2] + V[c * 3 + 2]) / 2, c2 = this.#cell(job, H, M, x, y, z); o.roofGo(c2); let e = null;
      if (c2.fly) { any = true; if (c2.shat) { const dx = x - H.x, dz = z - H.z, gs = mix(0.85, 1.3, job.L), s = (floor((dx * H.c - dz * H.s) / gs) + 64) * 128 + floor((dx * H.s + dz * H.c) / (gs * 0.8)) + 64; e = (c2.sub ??= new Map()).get(s); if (!e) c2.sub.set(s, e = o.flyRef(c2, true)); if (e.dust === undefined) e.dust = c2.q < 0.5 && this.R.r() < 0.4 * job.L; } else e = o.flyRef(c2); } else if (g) { any = true; e = o.rackRef(c2, true); }
      if (e) { if (e.P.length < 600) e.P.push(V[a * 3], V[a * 3 + 1], V[a * 3 + 2], V[c * 3], V[c * 3 + 1], V[c * 3 + 2]); o.note(e, p, k); } Q.push(a, b, c, d, two ? 1 : 0, e); if (two) t++; } if (any) o.tasks.push([1, p, k, Q]);
  }
  #putSheet(job, [, p, k, Q]) {
    const S = job.sh, A = p.geo.attributes, P = A.position.array, N = A.normal.array, U = A.uv.array, C = A.color.array, W = A.mat.array; job.kill(p, k); let stay = 0; for (let i = 5; i < Q.length; i += 6) if (!Q[i] || Q[i].role) stay++; if (stay > Q.length / 12) p.st[k] = 2; S.need(Q.length / 6 * 4, Q.length); for (let i = 0; i < Q.length; i += 6) { const e = Q[i + 5], id = e ? e.id : 0; if (id === HID || e?.dust) continue; const o = S.nv, m = Q[i + 4] ? 4 : 3; for (let j = 0; j < m; j++) { const v = Q[i + j], q = v * 4; S.v(P[v * 3], P[v * 3 + 1], P[v * 3 + 2], N[q] / 127, N[q + 1] / 127, N[q + 2] / 127, U[v * 2], U[v * 2 + 1], C[q], C[q + 1], C[q + 2], C[q + 3], W[q], id); } if (m === 4) S.q(o, o + 1, o + 2, o + 3); else S.t(o, o + 1, o + 2); }
  }
  // 長料:鋸成幾段,各歸各的那一塊;沒炸到的那幾段留在原處。立柱從腳邊留一截樁子
  #bar(job, H, M, p, k, c0, o) {
    const r = this.R.r, V = p.geo.attributes.position.array, P = []; for (let v = p.v0[k], st = max(1, floor((p.v1[k] - v + 1) / 40)); v <= p.v1[k]; v += st) P.push(V[v * 3], V[v * 3 + 1], V[v * 3 + 2]); const F = frame(P), { c, h, X } = F, up = abs(X[0][1]) > 0.85, L = h[0], q0 = p.geo.index.array[p.t0[k] * 3], C = p.geo.attributes.color.array, col = [C[q0 * 4], C[q0 * 4 + 1], C[q0 * 4 + 2]], lay = p.lay[k], sg = X[0][1] < 0 ? -1 : 1, cutS = []; let t = -L; if (up && c[1] - L < H.y + 0.6 && c0.q > 0.42 && r() < 0.5) { const l = min(L * 1.2, 0.25 + 1.0 * r() * r()); cutS.push([-L, -L + l, true]); t = -L + l; }
    while (t < L - 0.05) { let l = (c0.shat ? (0.55 + 1.0 * r()) * mix(1, 1.7, job.L) : 2.4 + 1.0 * r()) * (h[1] > 0.14 ? 1.15 : 1); if (L - t - l < 0.55) l = L - t; cutS.push([t, t + l, false]); t += l; }
    for (const [a, b, keep] of cutS) { const m = (a + b) / 2 * (up ? sg : 1), O = [0, 1, 2].map(i => c[i] + X[0][i] * m), c2 = keep ? null : this.#cell(job, H, M, O[0], O[1], O[2]); if (c2) o.roofGo(c2); const hh = [(b - a) / 2, h[1], h[2]]; let e = null; if (c2?.fly) { e = o.flyRef(c2, c2.shat); if (e.solo) e.F = { c: O, h: hh, X }; for (const s of [-1, 1]) e.P.push(...[0, 1, 2].map(i => O[i] + X[0][i] * hh[0] * s)); o.note(e, p, k); } else if (!keep && o.g && O[1] > o.base) { e = o.rackRef(c2, O[1] > o.topY); for (const s of [-1, 1]) e.P.push(...[0, 1, 2].map(i => O[i] + X[0][i] * hh[0] * s)); o.note(e, p, k); }
      o.tasks.push([2, p, k, e, O, X, hh, lay, col, m]); }
  }
  #putStick(job, [, p, k, e, O, X, h, lay, col, off]) { job.kill(p, k); const id = e ? e.id : 0; if (id === HID) return; stick(job.sh, this.R.r, O, X, h, lay, col, id, off); }
  // 牆板、厚板:裂成不規則的一片片,厚度是真的
  #slab(job, H, p, k, c2, o) {
    const r = this.R.r, a = [p.a[k], p.b[k], p.h[k]], ax = [[H.c, 0, -H.s], [0, 1, 0], [H.s, 0, H.c]], S = [0, 1, 2].sort((i, j) => a[j] - a[i]), hs = S.map(i => a[i]), X = [ax[S[0]], ax[S[1]]]; X[2] = [X[0][1] * X[1][2] - X[0][2] * X[1][1], X[0][2] * X[1][0] - X[0][0] * X[1][2], X[0][0] * X[1][1] - X[0][1] * X[1][0]]; const c = [p.x[k], p.y[k], p.z[k]], q0 = p.geo.index.array[p.t0[k] * 3], C = p.geo.attributes.color.array, col = [C[q0 * 4], C[q0 * 4 + 1], C[q0 * 4 + 2]], lay = p.lay[k], fine = mix(0.27, 0.42, clamp(c2.q, 0, 1)) * mix(1, 1.9, job.L), n0 = clamp(round(hs[0] / fine), 1, 6), n1 = clamp(round(hs[1] / fine), 1, 5), pt = []; for (let i = 0; i <= n0; i++) for (let j = 0; j <= n1; j++) pt.push([(i / n0 * 2 - 1 + (i > 0 && i < n0 ? (r() - 0.5) * 1.1 / n0 : 0)) * hs[0], (j / n1 * 2 - 1 + (j > 0 && j < n1 ? (r() - 0.5) * 1.1 / n1 : 0)) * hs[1]]);
    const at = (i, j) => pt[i * (n1 + 1) + j]; for (let i = 0; i < n0; i++) for (let j = 0; j < n1; j++) { if (c2.q < 0.5 && r() < 0.3 * job.L) continue; const E = [at(i, j), at(i + 1, j), at(i + 1, j + 1), at(i, j + 1)], e = o.flyRef(c2, true), m = [(E[0][0] + E[1][0] + E[2][0] + E[3][0]) / 4, (E[0][1] + E[1][1] + E[2][1] + E[3][1]) / 4], O = [0, 1, 2].map(a => c[a] + X[0][a] * m[0] + X[1][a] * m[1]), hx = max(...E.map(v => abs(v[0] - m[0]))), hy = max(...E.map(v => abs(v[1] - m[1]))), t = max(0.02, hs[2]); e.F = hx >= hy ? { c: O, h: [hx * 0.85, hy * 0.85, t], X } : { c: O, h: [hy * 0.85, hx * 0.85, t], X: [X[1], X[0].map(v => -v), X[2]] }; e.P.push(...O); o.note(e, p, k); o.tasks.push([4, p, k, e, c, X, E, t, lay, col]); } if (!o.tasks.length || o.tasks.at(-1)[2] !== k) o.tasks.push([4, p, k, null]);
  }
  #putPanel(job, [, p, k, e, c, X, E, t, lay, col]) { job.kill(p, k); if (!e || e.id === HID) return; panel(job.sh, c, X, E, t, lay, col, e.id); }
  // 台基:坑裡的掀成一塊塊,坑外的留著
  #plinth(job, H, p, k, tasks, ref) {
    const { c } = job, a = [p.a[k], p.b[k], p.h[k]], pit = job.pit * 1.06; if (!pit) return; const near = (u, w) => { const x = p.x[k] + u * H.c + w * H.s - c.x, z = p.z[k] - u * H.s + w * H.c - c.z; return hypot(x, z); }; let hit = false; for (let i = -2; i <= 2 && !hit; i++) for (let j = -2; j <= 2; j++) if (near(a[0] * i / 2, a[2] * j / 2) < pit) hit = true; if (!hit && !(abs((c.x - p.x[k]) * H.c - (c.z - p.z[k]) * H.s) < a[0] && abs((c.x - p.x[k]) * H.s + (c.z - p.z[k]) * H.c) < a[2])) return;
    const X = [[H.c, 0, -H.s], [0, 1, 0], [H.s, 0, H.c]], g = 1.35, n0 = max(1, round(a[0] * 2 / g)), n2 = max(1, round(a[2] * 2 / g)), q0 = p.geo.index.array[p.t0[k] * 3], C = p.geo.attributes.color.array, col = [C[q0 * 4], C[q0 * 4 + 1], C[q0 * 4 + 2]]; for (let i = 0; i < n0; i++) for (let j = 0; j < n2; j++) { const u = a[0] * ((i + 0.5) / n0 * 2 - 1), w = a[2] * ((j + 0.5) / n2 * 2 - 1), d = near(u, w), fly = d < pit * (0.92 + 0.12 * hash(i, j, k)), O = [p.x[k] + u * H.c + w * H.s, p.y[k], p.z[k] - u * H.s + w * H.c], h = [a[0] / n0, a[1], a[2] / n2]; let e = null; if (fly) { if (this.R.r() < 0.45) { tasks.push([5, p, k, { id: HID }]); continue; } e = ref({ c2: { q: d / job.R, x: O[0], y: O[1], z: O[2] }, fly: true, solo: true, lay: p.lay[k], n: 1 }); const hh = [h[0] * (0.55 + 0.45 * hash(i, k)), 0.16 + 0.22 * hash(j, k), h[2] * (0.55 + 0.45 * hash(k, j))]; O[1] += a[1] - hh[1]; h[0] = hh[0]; h[1] = hh[1]; h[2] = hh[2]; e.F = frame8(O, X, hh); e.P.push(...O); } tasks.push([5, p, k, e, O, X, h, p.lay[k], col]); }
  }
  #putBox(job, [, p, k, e, O, X, h, lay, col]) { job.kill(p, k); const id = e ? e.id : 0; if (id === HID) return; if (e) lump(job.sh, O, X, h, lay, col, id, this.R.r); else box(job.sh, O, X, h, lay, col, id, this.R.r, 0); }
}
const TILEQ = [-0.5, -0.5, -0.5, 0.5];   // 瓦的長邊沿自己的 Z、厚度沿 Y,外框要長的在前、薄的在後
export const mulq = (a, b) => [a[3] * b[0] + a[0] * b[3] + a[1] * b[2] - a[2] * b[1], a[3] * b[1] - a[0] * b[2] + a[1] * b[3] + a[2] * b[0], a[3] * b[2] + a[0] * b[1] - a[1] * b[0] + a[2] * b[3], a[3] * b[3] - a[0] * b[0] - a[1] * b[1] - a[2] * b[2]];
const frame8 = (c, X, h) => { const S = [0, 1, 2].sort((i, j) => h[j] - h[i]), A = [X[S[0]], X[S[1]]]; A[2] = [A[0][1] * A[1][2] - A[0][2] * A[1][1], A[0][2] * A[1][0] - A[0][0] * A[1][2], A[0][0] * A[1][1] - A[0][1] * A[1][0]]; return { c, h: S.map(i => h[i]), X: A }; };

// ───── 把一塊料寫成三角形(世界座標)─────
const tileOf = lay => TILE[KEYS[lay]] ?? 1.5;
// 木料:木紋沿長向,兩頭劈成長短不一的木刺、露出淺色的新木
export function stick(S, r, o, X, h, lay, col, id, off = 0, split = 0.34) {
  const n = h[1] > 0.10 ? 3 : h[1] > 0.045 ? 2 : 1, tile = tileOf(lay), ou = (o[0] * 3.1 + o[2] * 1.7) % 5, [A, B, C] = X; S.need(n * 24, n * 36); const w = (x, y, z, N, u, v, k, al = 235) => S.v(o[0] + A[0] * x + B[0] * y + C[0] * z, o[1] + A[1] * x + B[1] * y + C[1] * z, o[2] + A[2] * x + B[2] * y + C[2] * z, N[0], N[1], N[2], u, v, col[0] * k, col[1] * k, col[2] * k, al, lay, id), neg = v => [-v[0], -v[1], -v[2]], Bn = neg(B), Cn = neg(C), An = neg(A);
  for (let q = 0; q < n; q++) { const y0 = -h[1] + 2 * h[1] * q / n, y1 = y0 + 2 * h[1] / n, j = min(split, h[0] * 0.4), a = -h[0] + j * r(), b = h[0] - j * r(), z = h[2], f = (p, N, k, uv) => { const i = S.nv; for (const [x, y, zz] of p) w(x, y, zz, N, (uv === 0 ? y : uv === 1 ? zz : zz) / tile + ou, (uv === 2 ? y : x + off) / tile, k); S.q(i, i + 1, i + 2, i + 3); };
    f([[a, y0, z], [b, y0, z], [b, y1, z], [a, y1, z]], C, 1, 0); f([[b, y0, -z], [a, y0, -z], [a, y1, -z], [b, y1, -z]], Cn, 1, 0); if (q === n - 1) f([[a, y1, z], [b, y1, z], [b, y1, -z], [a, y1, -z]], B, 1, 1); if (q === 0) f([[a, y0, -z], [b, y0, -z], [b, y0, z], [a, y0, z]], Bn, 1, 1); f([[b, y0, z], [b, y0, -z], [b, y1, -z], [b, y1, z]], A, 1.6, 2); f([[a, y0, -z], [a, y0, z], [a, y1, z], [a, y1, -z]], An, 1.6, 2); }
}
// 一片厚板:E 是正面四個角(沿 X[0]、X[1] 的座標),t 半厚
export function panel(S, c, X, E, t, lay, col, id) {
  const tile = tileOf(lay), [A, B, C] = X; S.need(24, 36); const w = (e, z, N, k, u, v) => S.v(c[0] + A[0] * e[0] + B[0] * e[1] + C[0] * z, c[1] + A[1] * e[0] + B[1] * e[1] + C[1] * z, c[2] + A[2] * e[0] + B[2] * e[1] + C[2] * z, N[0], N[1], N[2], u / tile, v / tile, col[0] * k, col[1] * k, col[2] * k, 235, lay, id), n = [-C[0], -C[1], -C[2]], ou = (c[0] + c[2]) % 4; let i = S.nv; for (const e of E) w(e, t, C, 1, e[0] + ou, e[1]); S.q(i, i + 1, i + 2, i + 3); i = S.nv; for (const e of E) w(e, -t, n, 1, e[0] + ou, e[1]); S.q(i, i + 3, i + 2, i + 1);
  for (let j = 0; j < 4; j++) { const p = E[j], q = E[(j + 1) & 3], dx = q[0] - p[0], dy = q[1] - p[1], l = hypot(dx, dy) || 1, N = [0, 1, 2].map(a => (A[a] * dy - B[a] * dx) / l); i = S.nv; w(p, t, N, 0.72, 0, t); w(p, -t, N, 0.72, 0, -t); w(q, -t, N, 0.72, l, -t); w(q, t, N, 0.72, l, t); S.q(i, i + 1, i + 2, i + 3); }
}
// 一塊敲下來的夯土或磚石:方料磨掉稜角、每面凹凸不平
export function lump(S, o, X, h, lay, col, id, r, n = 3) {
  const tile = tileOf(lay), P = [], a = r() * 9, b = r() * 9; for (let i = 0; i <= n; i++) for (let j = 0; j <= n; j++) for (let k = 0; k <= n; k++) { const q = [i / n * 2 - 1, j / n * 2 - 1, k / n * 2 - 1], l = hypot(...q) || 1, m = max(abs(q[0]), abs(q[1]), abs(q[2])), s = mix(1, 1.12 * m / l * 1.25, 0.55) * (1 + 0.20 * sin(q[0] * 3.1 + a) * sin(q[2] * 2.7 + b) + 0.12 * sin(q[1] * 5 + a)) * (0.93 + 0.14 * r()), v = q.map((x, d) => x * s * h[d]); P.push([0, 1, 2].map(d => o[d] + X[0][d] * v[0] + X[1][d] * v[1] + X[2][d] * v[2])); } const at = (i, j, k) => P[(i * (n + 1) + j) * (n + 1) + k]; S.need(6 * n * n * 4, 6 * n * n * 6);
  const quad = (A, B, C, D) => { const u = [C[0] - A[0], C[1] - A[1], C[2] - A[2]], v = [D[0] - B[0], D[1] - B[1], D[2] - B[2]], N = [u[1] * v[2] - u[2] * v[1], u[2] * v[0] - u[0] * v[2], u[0] * v[1] - u[1] * v[0]], l = hypot(...N) || 1, k = 0.82 + 0.3 * r(), i = S.nv; for (const p of [A, B, C, D]) S.v(p[0], p[1], p[2], N[0] / l, N[1] / l, N[2] / l, (p[0] + p[1] * 0.6) / tile, (p[2] + p[1] * 0.8) / tile, col[0] * k, col[1] * k, col[2] * k, 230, lay, id); S.q(i, i + 1, i + 2, i + 3); };
  for (let i = 0; i < n; i++) for (let j = 0; j < n; j++) { quad(at(n, i, j), at(n, i + 1, j), at(n, i + 1, j + 1), at(n, i, j + 1)); quad(at(0, i, j), at(0, i, j + 1), at(0, i + 1, j + 1), at(0, i + 1, j)); quad(at(i, n, j), at(i, n, j + 1), at(i + 1, n, j + 1), at(i + 1, n, j)); quad(at(i, 0, j), at(i + 1, 0, j), at(i + 1, 0, j + 1), at(i, 0, j + 1)); quad(at(i, j, n), at(i + 1, j, n), at(i + 1, j + 1, n), at(i, j + 1, n)); quad(at(i, j, 0), at(i, j + 1, 0), at(i + 1, j + 1, 0), at(i + 1, j, 0)); }
}
// 方塊:磚石、台基。jag 把角敲歪
export function box(S, o, X, h, lay, col, id, r, jag = 0) {
  const tile = tileOf(lay), ou = (o[0] * 1.3 + o[2]) % 5, K = []; for (let i = 0; i < 8; i++) K.push([0, 1, 2].map(d => (i >> d & 1 ? 1 : -1) * h[d] * (jag ? 1 - jag * 2 * r() : 1))); S.need(24, 36);
  for (let d = 0; d < 3; d++) for (const s of [-1, 1]) { const u = (d + 1) % 3, w = (d + 2) % 3, i = S.nv, N = X[d].map(v => v * s); for (const [a, b] of [[0, 0], [1, 0], [1, 1], [0, 1]]) { const q = K[(s > 0 ? 1 << d : 0) | a << u | b << w], P = [0, 1, 2].map(j => o[j] + X[0][j] * q[0] + X[1][j] * q[1] + X[2][j] * q[2]), k = d === 1 ? 1 : 0.92; S.v(P[0], P[1], P[2], N[0], N[1], N[2], (q[u] + ou) / tile, (q[w] + ou) / tile, col[0] * k, col[1] * k, col[2] * k, 235, lay, id); } if (s > 0) S.q(i, i + 1, i + 2, i + 3); else S.q(i, i + 3, i + 2, i + 1); }
}
