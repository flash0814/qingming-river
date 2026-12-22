// 汴河上的船:漕船、客船、虹橋下放桅的大船、拱篷小船、舢舨,以及動態的麻繩。
// 區域座標:船頭朝 +Z、Y 向上、水線 y = 0。建造函式回傳 { site, parts, L, B, draft, spots, ... },交給 Vessel 擺進水裡。
// spots:[{ kind, pos 腳底, yaw, group, inside 在艙內, seat 0 是席地而坐, side 1 右舷 −1 左舷 }];kind:scull 搖櫓、pole 撐篙、haul 拉索、catch 舉手接桅、
// shout 招手呼喊、helm 掌舵、cook、look、stand、sit。moor 是繫纜點,tow 是縴繩在桅上的繫點(都是船座標,用 Vessel.world 換成世界)。
// 船殼是放樣曲面,一道道船板各有自己的色、微翹與凹縫;s 沿船長(0 船尾 → 1 船頭),t 沿船身斷面(0 舷緣 → 1 船底中線)。
import * as THREE from 'three/webgpu';
import { attribute, varying, vec3, uniform, wgslFn, positionGeometry } from 'three/tsl';
import { Geo, V3 } from './kit.js';
import { Site } from './house.js';
import { rng, noise2, smooth } from './layout.js';
import { frame, uTime, uWind, uCamPos, wFbm2, wNoise2 } from '../core/frame.js';
import { lit, clipOf } from '../core/shade.js';
import { depthMaterial } from '../core/shadow.js';
import { swell, fx } from '../fx/state.js';

const TAU = Math.PI * 2, UP = V3(0, 1, 0), FWD = V3(0, 0, 1), SIDE = V3(1, 0, 0);
const lerp = (a, b, t) => a + (b - a) * t, clamp = (x, a = 0, b = 1) => Math.max(a, Math.min(b, x)), pw = (x, p) => x > 0 ? Math.pow(x, p) : 0, arr = (n, f) => Array.from({ length: n }, (_, i) => f(i));

// 木、繩、蓆、布的色調
export const W = {
  hull: ['timber', [1.46, 1.22, 0.95], 0.15], hullRed: ['timber', [1.46, 1.07, 0.80], 0.14], cap: ['timber', [1.66, 1.44, 1.14], 0.07], beam: ['timber', [1.22, 1.02, 0.82], 0.10], dark: ['timber', [0.66, 0.55, 0.46], 0.10],
  deck: ['timber', [1.42, 1.25, 1.02], 0.16], vault: ['timber', [1.36, 1.17, 0.94], 0.17], wall: ['timber', [1.34, 1.08, 0.84], 0.13], grey: ['timber', [1.18, 1.12, 1.04], 0.15], nail: ['timber', [0.30, 0.24, 0.20], 0.12],
  rope: ['thatch', [1.42, 1.20, 0.92], 0.10], ropeOld: ['thatch', [1.10, 0.92, 0.72], 0.12], mat: ['mat', [0.70, 0.54, 0.43], 0.10], matDark: ['mat', [0.38, 0.30, 0.25], 0.10], bamboo: ['bamboo', [1.00, 0.82, 0.62], 0.12], straw: ['thatch', [1.08, 0.86, 0.60], 0.10], inside: ['planks', [1.05, 0.80, 0.58], 0.10],
};

// ── 掃掠與放樣 ──
// 沿折線掃出的倒角方料(護木、弧樑):w 沿 up × 切線,h 沿 up
export function bar(g, pts, w, h, { up = UP, bevel = 0.012, caps = true, k = null } = {}) {
  g.shade(); const n = pts.length, a = w / 2, b = h / 2, c = Math.min(bevel, a * 0.7, b * 0.7), ou = g.r() * 5, id = [], U = typeof up === 'function' ? up : () => up; let ov = g.r() * 4;
  const S = [[a, c - b, 1, 0], [a, b - c, 1, 0], [a - c, b, 0, 1], [c - a, b, 0, 1], [-a, b - c, -1, 0], [-a, c - b, -1, 0], [c - a, -b, 0, -1], [a - c, -b, 0, -1]], per = [0, h, h, h + w, h + w, 2 * h + w, 2 * h + w, 2 * h + 2 * w, 2 * h + 2 * w];
  for (let j = 0; j < n; j++) {
    const p = pts[j], d = V3().subVectors(pts[Math.min(n - 1, j + 1)], pts[Math.max(0, j - 1)]).normalize(), x = V3().crossVectors(U(j / (n - 1)), d).normalize(), y = V3().crossVectors(d, x), kk = k ? k(j / (n - 1)) : 1; if (j) ov += p.distanceTo(pts[j - 1]);
    const f = ([sx, sy, nx, ny], i) => g.v(p.x + x.x * sx + y.x * sy, p.y + x.y * sx + y.y * sy, p.z + x.z * sx + y.z * sy, x.x * nx + y.x * ny, x.y * nx + y.y * ny, x.z * nx + y.z * ny, ou + per[i], ov, kk);
    if (caps && (j === 0 || j === n - 1)) { const s = j ? 1 : -1, e = S.map(q => g.v(p.x + x.x * q[0] + y.x * q[1], p.y + x.y * q[0] + y.y * q[1], p.z + x.z * q[0] + y.z * q[1], d.x * s, d.y * s, d.z * s, ou + q[0], ov + q[1], kk * 0.82)); for (let i = 1; i < 7; i++) if (j) g.t(e[0], e[i], e[i + 1]); else g.t(e[0], e[i + 1], e[i]); }
    for (let i = 0; i < 9; i++) id.push(f(S[i % 8], i));
  }
  for (let j = 0; j < n - 1; j++) for (let i = 0; i < 8; i++) { const p = j * 9 + i; g.q(id[p], id[p + 1], id[p + 10], id[p + 9]); } return g;
}
// 麻繩:纖維斜繞。r 可為數字或 t => 半徑
export function cord(g, pts, r = 0.018, { seg = 5, tw = 1.0, k = 1 } = {}) {
  g.shade(); const n = pts.length, S = seg + 1, id = [], ou = g.r() * 3; let x = null, L = g.r() * 2; const R = typeof r === 'function' ? r : () => r;
  for (let j = 0; j < n; j++) {
    const d = V3().subVectors(pts[Math.min(n - 1, j + 1)], pts[Math.max(0, j - 1)]).normalize(); if (!x) x = V3().crossVectors(Math.abs(d.y) > 0.9 ? SIDE : UP, d).normalize(); else x.addScaledVector(d, -x.dot(d)).normalize();
    const y = V3().crossVectors(d, x), q = R(j / (n - 1)), p = pts[j]; if (j) L += p.distanceTo(pts[j - 1]);
    for (let i = 0; i <= seg; i++) { const a = i / seg * TAU, c = Math.cos(a), s = Math.sin(a), nx = x.x * c + y.x * s, ny = x.y * c + y.y * s, nz = x.z * c + y.z * s; id.push(g.v(p.x + nx * q, p.y + ny * q, p.z + nz * q, nx, ny, nz, ou + i / seg * 0.20 + L * tw, L, k)); }
  }
  for (let j = 0; j < n - 1; j++) for (let i = 0; i < seg; i++) { const a = j * S + i; g.q(id[a], id[a + 1], id[a + S + 1], id[a + S]); } return g;
}
// 兩點間下垂的麻繩
export const hang = (g, p, q, sag = 0.2, r = 0.018, n = 8, o = {}) => cord(g, arr(n + 1, i => { const t = i / n, v = V3().lerpVectors(p, q, t); v.y -= sag * 4 * t * (1 - t); return v; }), r, { seg: 4, ...o });
// 繞在桿上的繩箍:p→q 之間密繞 n 圈
export function lash(g, p, q, r, n = 5, rr = 0.016, seg = 8) {
  g.shade(); const d = V3().subVectors(q, p), len = d.length(); d.normalize(); const x = V3().crossVectors(Math.abs(d.y) > 0.9 ? SIDE : UP, d).normalize(), y = V3().crossVectors(d, x), S = seg + 1, id = [], m = n * 2, ou = g.r() * 3;
  for (let j = 0; j <= m; j++) { const o = j & 1, q2 = r + (o ? rr : -0.002), t = j / m * len, sl = j === 0 ? -0.8 : j === m ? 0.8 : 0; for (let i = 0; i <= seg; i++) { const a = i / seg * TAU, c = Math.cos(a), s = Math.sin(a), nx = x.x * c + y.x * s + d.x * sl, ny = x.y * c + y.y * s + d.y * sl, nz = x.z * c + y.z * s + d.z * sl, w = (Math.sin(a * 2 + j) * 0.003); id.push(g.v(p.x + d.x * (t + w) + (x.x * c + y.x * s) * q2, p.y + d.y * (t + w) + (x.y * c + y.y * s) * q2, p.z + d.z * (t + w) + (x.z * c + y.z * s) * q2, nx, ny, nz, ou + t * 1.2, a * 0.3, o ? 1.05 : 0.45)); } }
  for (let j = 0; j < m; j++) for (let i = 0; i < seg; i++) { const a = j * S + i; g.q(id[a], id[a + 1], id[a + S + 1], id[a + S]); } return g;
}
// 甲板在 z 處的法線
const slopeUp = (y, z) => V3(0, 1, -(y(z + 0.2) - y(z - 0.2)) / 0.4).normalize();
// 盤成一圈圈的繩。up:盤面法線
export function coil(g, c, R = 0.34, turns = 5, r = 0.02, { up = UP, seg = 4, m = 13, flat = 0.5 } = {}) {
  const x = V3().crossVectors(Math.abs(up.y) > 0.9 ? SIDE : UP, up).normalize(), y = V3().crossVectors(up, x), N = turns * m, a0 = g.r() * TAU, pts = [];
  for (let i = 0; i <= N; i++) { const t = i / m, a = a0 + i / m * TAU, lay = Math.floor(t), q = R * (1 - flat * ((lay * 0.37) % 1)) + 0.03 * Math.sin(a * 2.3 + lay * 2), h = r + lay * r * 0.85 + 0.012 * Math.sin(a * 3 + lay); pts.push(V3().copy(c).addScaledVector(x, Math.cos(a) * q).addScaledVector(y, Math.sin(a) * q * 0.94).addScaledVector(up, h)); }
  return cord(g, pts, r, { seg });
}
// 一圈圈斷面點連成的表面(閉合斷面);法線以差分求。uvS:[周長倍率, 長度倍率]
export function loft(g, rings, { flip = false, uvS = [1, 1], k = null, cap = false } = {}) {
  g.shade(); const n = rings.length, m = rings[0].length, S = m + 1, id = [], ou = g.r() * 4; let L = g.r() * 3; const at = (j, i) => rings[clamp(j, 0, n - 1)][(i + m) % m]; let per = 0; for (const R of rings) R.forEach((p, i) => { per += p.distanceTo(R[(i + 1) % m]); }); per /= n;
  for (let j = 0; j < n; j++) { if (j) L += at(j, 0).distanceTo(at(j - 1, 0)); for (let i = 0; i <= m; i++) { const u = per * i / m, p = at(j, i), N = V3().crossVectors(V3().subVectors(at(j, i + 1), at(j, i - 1)), V3().subVectors(at(j + 1, i), at(j - 1, i))).normalize().multiplyScalar(flip ? -1 : 1); id.push(g.v(p.x, p.y, p.z, N.x, N.y, N.z, ou + u * uvS[0], L * uvS[1], k ? k(j / (n - 1), i / m) : 1)); } }
  for (let j = 0; j < n - 1; j++) for (let i = 0; i < m; i++) { const a = j * S + i; if (flip) g.q(id[a], id[a + S], id[a + S + 1], id[a + 1]); else g.q(id[a], id[a + 1], id[a + S + 1], id[a + S]); }
  if (cap) for (const e of [0, n - 1]) { const R = rings[e], c = R.reduce((s, p) => s.add(p), V3()).divideScalar(m), d = V3().subVectors(rings[e ? n - 1 : 0][0], rings[e ? n - 2 : 1][0]), nn = V3().crossVectors(V3().subVectors(R[1], R[0]), V3().subVectors(c, R[0])).normalize(); if (nn.dot(d) < 0) nn.negate(); const o = g.v(c.x, c.y, c.z, nn.x, nn.y, nn.z, ou, L), q = R.map(p => g.v(p.x, p.y, p.z, nn.x, nn.y, nn.z, ou + p.x - c.x, L + p.y - c.y + p.z - c.z, 0.9)), w = V3().crossVectors(V3().subVectors(R[0], c), V3().subVectors(R[1], c)).dot(nn) > 0; for (let i = 0; i < m; i++) { const a = q[i], b = q[(i + 1) % m]; if (w) g.t(o, a, b); else g.t(o, b, a); } }
  return g;
}

// ── 船板 ──
// 在曲面 F(s, t) 上鋪一道道木板:每道再接成幾塊,每塊有自己的色差、微翹與四邊凹縫。out:正面在 ∂s × ∂t 的哪一側
// edges:板縫的 t;from/to(t):板頭的 s;holes:[{ s0, s1, k0, k1 }] 開口;deep:低於這個高度就省略凹縫;nails:{ g, step, inset, y } 釘列
export function planking(g, F, { edges, n = 40, len = 10, out = 1, butt = [4, 7], from = () => 0, to = () => 1, holes = [], d = 0.016, e = 0.011, flat = 0.6, warp = 0.045, lift = 0.004, deep = -1e9, wear = null, nails = null, us: usc = 1.9, vs: vsc = 0.6, ao = null, k0 = 0, k1 = edges.length - 1 }) {
  const N = (s, t) => { const a = F(clamp(s + 0.004), t).sub(F(clamp(s - 0.004), t)), b = F(s, clamp(t + 0.006)).sub(F(s, clamp(t - 0.006))); return a.cross(b).normalize().multiplyScalar(out); };
  const plank = (t0, t1, u0, u1) => {
    const age = g.r(); g.shade(age < 0.07 ? 1.24 : age > 0.90 ? 0.78 : 1); const a0 = from(t0), a1 = from(t1), b0 = to(t0), b1 = to(t1), m = Math.max(1, Math.ceil((u1 - u0) * n)), tl = (g.r() - 0.5) * warp, lf = (g.r() - 0.5) * 2 * lift, ou = g.r() * 5, eu = Math.min(0.2 / m, e / len), id = []; let L = g.r() * 3, last = null, wet = true;
    const us = [u0, u0 + eu, ...arr(m - 1, i => lerp(u0, u1, (i + 1) / m)), u1 - eu, u1];
    us.forEach((u, i) => {
      const end = i === 0 || i === us.length - 1, p = F(lerp(a0, b0, u), t0), q = F(lerp(a1, b1, u), t1), np = N(lerp(a0, b0, u), t0), nq = N(lerp(a1, b1, u), t1), w = p.distanceTo(q), c = Math.min(0.25, e / Math.max(w, 1e-3)), mid = V3().lerpVectors(p, q, 0.5); if (last) L += mid.distanceTo(last); last = mid; if (mid.y > deep) wet = false;
      const nf = V3().addVectors(np, nq).normalize(), dir = V3().subVectors(q, p).divideScalar(w || 1), row = [];
      for (const [x, dp, kk] of [[0, -d, 0.28], [c, lf, 0.80], [0.5, lf + 0.002, 1.07], [1 - c, lf, 0.74], [1, -d, 0.28]]) { const P = V3().lerpVectors(p, q, x), nn = V3().lerpVectors(np, nq, x).lerp(nf, flat).addScaledVector(dir, tl).normalize(), h = end ? -d : dp; P.addScaledVector(nn, h); row.push(g.v(P.x, P.y, P.z, nn.x, nn.y, nn.z, ou + x * w * usc, L * vsc, (end ? 0.30 : kk) * (wear ? wear(P) : 1))); }
      id.push(row);
    });
    for (let i = 0; i < id.length - 1; i++) { const a = id[i], b = id[i + 1], Q = (j, l) => { if (out > 0) g.q(a[j], b[j], b[l], a[l]); else g.q(a[j], a[l], b[l], b[j]); }; if (wet) Q(1, 3); else for (let j = 0; j < 4; j++) Q(j, j + 1); }
    if (nails && !wet) {
      const G = nails.g, st = nails.step ?? 0.3, sz = nails.size ?? 0.024, ln = (u1 - u0) * len, cnt = Math.floor((ln - 0.1) / st);
      for (const [t, sgn] of [[t0, 1], [t1, -1]]) for (let i = 0; i <= cnt; i++) {
        const u = u0 + (0.07 + (i + (sgn > 0 ? 0 : 0.5)) * st + (G.r() - 0.5) * 0.05) / len; if (u > u1 - 0.05 / len || G.r() < 0.05) continue; const s = lerp(lerp(a0, b0, u), lerp(a1, b1, u), sgn > 0 ? 0 : 1), p = F(s, t), o = F(s, t0 + t1 - t), w = p.distanceTo(o), ins = Math.min(0.3 * w, nails.inset ?? 0.05); if (p.y < (nails.y ?? -1e9)) continue;
        const nn = N(s, t), al = F(clamp(s + 0.002), t).sub(F(clamp(s - 0.002), t)).normalize(), dir = V3().crossVectors(nn, al); if (dir.dot(o.sub(p)) < 0) { dir.negate(); al.negate(); } p.addScaledVector(dir, ins).addScaledVector(nn, lf + 0.0035); G.shade(); const h = sz * (0.8 + G.r() * 0.5), q = 0.0075, V = (x, y) => G.v(p.x + al.x * x + dir.x * y, p.y + al.y * x + dir.y * y, p.z + al.z * x + dir.z * y, nn.x, nn.y, nn.z, x, y); G.q(V(-h, -q), V(h, -q), V(h, q), V(-h, q));
      }
    }
  };
  const ao0 = g.col[3]; for (let k = k0; k < k1; k++) {
    if (ao) g.col[3] = ao((edges[k] + edges[k + 1]) / 2); let segs = [[0, 1]]; for (const h of holes) if (k >= h.k0 && k < h.k1) segs = segs.flatMap(([a, b]) => h.s1 <= a || h.s0 >= b ? [[a, b]] : [[a, h.s0], [h.s1, b]].filter(q => q[1] - q[0] > 0.004));
    for (const [a, b] of segs) { let u = a, first = true; while (u < b - 1e-4) { let l = g.rnd(butt[0], butt[1]) / len; if (first) l *= 0.35 + g.r() * 0.65; first = false; let v = u + l; if (b - v < 1.4 / len) v = b; plank(edges[k], edges[k + 1], u, v); u = v; } }
  }
  g.col[3] = ao0; return g;
}
// 讓板縫在 s 處等寬:回傳 n + 1 個 t
export function even(F, s, n, t0 = 0, t1 = 1) { const M = 120, P = arr(M + 1, i => F(s, lerp(t0, t1, i / M))), A = [0]; for (let i = 1; i <= M; i++) A.push(A[i - 1] + P[i].distanceTo(P[i - 1])); return arr(n + 1, k => { const a = A[M] * k / n; let i = 1; while (i < M && A[i] < a) i++; return lerp(t0, t1, (i - 1 + (a - A[i - 1]) / Math.max(1e-9, A[i] - A[i - 1])) / M); }); }

// 船殼外形。half 最大半寬、yg 舷緣高、yb 船底高、tum 舷緣內收、flat 平底比例、mid 最寬處的高度比例;rs、rb 首尾斜出
export class Hull {
  constructor(o) { Object.assign(this, { tum: () => 0.94, flat: 0.55, mid: () => 0.5, rs: 1.6, rb: 2.4, p: 0.88 }, o); this.z0 = -this.L / 2; }
  s(z) { return clamp((z - this.z0) / this.L); }
  gx(z) { const s = this.s(z); return this.half(s) * this.tum(s); }   // 舷緣半寬
  gy(z) { return this.yg(this.s(z)); }
  pt(sg, s, t, off = 0) {
    const b = this.half(s), yg = this.yg(s), yb = this.yb(s), ym = lerp(yb, yg, this.mid(s)), bg = b * this.tum(s), bf = b * this.flat, l1 = Math.hypot(b - bg, yg - ym), l2 = 1.5708 * Math.sqrt(((b - bf) ** 2 + (ym - yb) ** 2) / 2), a = t * (l1 + l2 + bf); let x, y;
    if (a < l1) { const q = a / l1; x = bg + (b - bg) * (1 - (1 - q) ** 2); y = lerp(yg, ym, q); } else if (a < l1 + l2) { const q = (a - l1) / l2 * 1.5708; x = bf + (b - bf) * Math.pow(Math.max(0, Math.cos(q)), this.p); y = ym - (ym - yb) * Math.pow(Math.sin(q), this.p); } else { x = bf * (1 - (a - l1 - l2) / bf); y = yb; }
    if (off) x += off * Math.min(1, x / 0.3); const h = (yg - y) / Math.max(0.05, yg - yb); return V3(sg * x, y, lerp(this.z0 + this.L * s, this.z0 + this.rs + (this.L - this.rs - this.rb) * s, h));
  }
  // 斷面在 x 處的船底高(給首尾封板)
  low(s, x) { const b = this.half(s), yg = this.yg(s), yb = this.yb(s), ym = lerp(yb, yg, this.mid(s)), bf = b * this.flat, q = Math.abs(x); if (q <= bf) return yb; const c = Math.pow(clamp((q - bf) / (b - bf)), 1 / this.p); return ym - (ym - yb) * Math.pow(Math.sqrt(Math.max(0, 1 - c * c)), this.p); }
  zAt(s, y) { const yg = this.yg(s), h = clamp((yg - y) / Math.max(0.05, yg - this.yb(s))); return lerp(this.z0 + this.L * s, this.z0 + this.rs + (this.L - this.rs - this.rb) * s, h); }
}
Object.assign(Hull.prototype, {
  // 高度 y、位置 z 處的船內半寬(首尾斜出,所以跟舷緣的 s 不同);船外回傳 0
  hw(z, y) { let a = 0, b = 1; if (this.zAt(1, y) < z || this.zAt(0, y) > z) return 0; for (let i = 0; i < 18; i++) { const m = (a + b) / 2; if (this.zAt(m, y) < z) a = m; else b = m; } return y < this.yb(a) ? 0 : this.xAt(a, y); },
  // 位置 z 處的船底高
  by(z) { return this.yb(clamp((z - this.z0 - this.rs) / (this.L - this.rs - this.rb))); },
  girth(s) { const b = this.half(s), yg = this.yg(s), yb = this.yb(s), ym = lerp(yb, yg, this.mid(s)), bf = b * this.flat; return Math.hypot(b - b * this.tum(s), yg - ym) + 1.5708 * Math.sqrt(((b - bf) ** 2 + (ym - yb) ** 2) / 2) + bf; },
  // 斷面在高度 y 處的半寬
  xAt(s, y) { const b = this.half(s), yg = this.yg(s), yb = this.yb(s), ym = lerp(yb, yg, this.mid(s)), bg = b * this.tum(s), bf = b * this.flat; if (y >= ym) { const q = clamp((yg - y) / (yg - ym)); return bg + (b - bg) * (1 - (1 - q) ** 2); } const S = Math.pow(clamp((ym - y) / (ym - yb)), 1 / this.p); return bf + (b - bf) * Math.pow(Math.sqrt(Math.max(0, 1 - S * S)), this.p); },
});

// 殼、舷緣、護木、樑頭、首尾封板。tr:尾封板所在的 s;wing:兩舷在尾封板之後往上收成弧口的 t 範圍;drop:甲板低於舷緣多少
function shell(st, H, { tint = W.hull, strakes = 18, tr = 0.07, wing = 0.44, drop = 0.28, deckY = z => H.gy(z) - drop, cap = [0.30, 0.085], head = 0.95, wales = [0.062], ends = [0.03, 0.985], trTop = 0.5, headOut = 0.17, capIn = 0.12, seed = 0, nails = true, nailStep = 0.30, n = 30, k = 1, deep = -0.32 } = {}) {
  const g = st.main, f = st.fine, E = even((s, t) => H.pt(1, s, t), 0.45, strakes), from = t => tr * smooth(0, wing, t), wear = p => 0.80 + 0.34 * noise2(p.z * 1.7 + seed, p.y * 0.45 + p.x * 0.2 + 9);
  const td = arr(41, i => { const s = i / 40; let t = 0.02; while (t < 0.96) { const p = H.pt(1, s, t); if (p.y < deckY(p.z) - 0.10 * k) break; t += 0.02; } return t; }), tD = s => { const x = s * 40, i = Math.min(39, Math.floor(x)); return lerp(td[i], td[i + 1], x - i); };
  f.mat(...W.nail);
  for (const sg of [1, -1]) {
    g.mat(...tint); planking(g, (s, t) => H.pt(sg, s, t), { edges: E, n, len: H.L, out: sg, from, deep, wear, d: 0.016 * Math.sqrt(k), nails: nails ? { g: f, step: nailStep, y: 0.05 } : null });
    g.mat(tint[0], tint[1].map(v => v * 0.80), 0.12); planking(g, (s, t) => H.pt(sg, s, t * tD(s), -0.06 * k), { edges: [0, 0.5, 1], n: Math.round(n * 0.8), len: H.L, out: -sg, deep: -9, from: () => tr });
    planking(g, (s, t) => H.pt(sg, s, t, -0.06 * k), { edges: k > 0.8 ? [0, wing / 3, wing / 1.5, wing, wing + 0.22] : [0, wing, wing + 0.2], n: 5, len: tr * H.L, out: -sg, from, to: () => tr + 0.055 });
    g.mat(...W.cap); bar(g, arr(12, i => { const t = wing * i / 11; return H.pt(sg, from(t), t, -0.03 * k); }).filter((_, i) => k > 0.8 || i % 2 === 1 || i === 0), 0.13 * k, 0.11 * k, { up: V3(sg, 0, 0) });
    bar(g, arr(n + 4, i => { const s = i / (n + 3), p = H.pt(sg, s, 0); p.x += sg * (cap[0] / 2 - capIn) * Math.min(1, H.half(s)); p.y += cap[1] / 2 - 0.01; return p; }), cap[0], cap[1], { bevel: 0.014 });
    for (const t of wales) { const G = H.girth(0.45); g.mat(...W.cap); bar(g, arr(n + 2, i => { const s = lerp(0.004, 0.996, i / (n + 1)); return H.pt(sg, s, t * G / H.girth(s), 0.045 * k); }), 0.10 * k, 0.13 * k, { bevel: 0.022 * k }); }
    if (!head) continue; g.mat(...W.beam); const a = H.z0 + H.L * ends[0], b = H.z0 + H.L * ends[1], m = Math.round((b - a) / head); for (let i = 0; i <= m; i++) { const z = lerp(a, b, (i + 0.5) / (m + 1)), s = H.s(z), p = H.pt(sg, s, (cap[1] + 0.07 * k) / H.girth(s), 0), dx = (H.gx(z + 0.1) - H.gx(z - 0.1)) / 0.2, o = V3(sg, 0, -dx).normalize(); g.beam(V3().copy(p).addScaledVector(o, -0.05), V3().copy(p).addScaledVector(o, headOut + g.r() * 0.03), (0.17 + g.r() * 0.03) * k, 0.12 * k, { bevel: 0.018 * k }); }
  }
  // 船頭封板:橫板
  const yg = H.yg(1), yb = H.yb(1), nb = Math.max(2, Math.round((yg - yb) / (0.24 * Math.sqrt(k)))); g.mat(...tint); planking(g, (s, t) => { const y = lerp(yg, yb, t), x = H.xAt(1, y); return V3(lerp(-x, x, s), y, H.zAt(1, y)); }, { edges: arr(nb + 1, i => i / nb), n: 5, len: 2 * H.half(1), out: -1, butt: [9, 9], wear, nails: nails ? { g: f, step: 0.3 } : null });
  g.mat(tint[0], tint[1].map(v => v * 0.8), 0.12); planking(g, (s, t) => { const y = lerp(yg, yb, t), x = H.xAt(1, y); return V3(lerp(-x, x, s), y, H.zAt(1, y) - 0.07 * k); }, { edges: [0, 0.5, 1], n: 2, len: 2 * H.half(1), out: 1, butt: [9, 9] }); g.mat(...tint);
  // 船尾封板:直板,上半開口讓舵柱進來
  const b = H.half(tr) * 0.985, yt = lerp(H.yb(tr), H.yg(tr), trTop), nt = Math.round(2 * b / 0.26); planking(g, (s, t) => { const x = lerp(-b, b, t), y = lerp(yt, Math.min(yt - 0.1, H.low(tr, x)), s); return V3(x, y, H.zAt(tr, y)); }, { edges: arr(nt + 1, i => i / nt), n: 3, len: 1.8, out: -1, butt: [9, 9], wear, nails: nails ? { g: f, step: 0.32, y: 0.05 } : null });
  g.mat(...W.beam); g.beam(V3(-b, yt + 0.06, H.zAt(tr, yt) - 0.02), V3(b, yt + 0.06, H.zAt(tr, yt) - 0.02), 0.20 * k, 0.18 * k, { bevel: 0.02 });
  { const s2 = tr + 0.05, y2 = H.yg(s2) - drop, y1 = H.yb(s2), ao = g.col[3]; g.mat(...W.inside); g.col[3] = 120; g.sheet((u, v) => { const y = lerp(y1, y2, v), x = H.xAt(s2, y) * 0.99; return V3(lerp(-x, x, u), y, H.zAt(s2, y)); }, 6, 6, { uvS: [2 * H.half(s2), y2 - y1], flip: true }); g.col[3] = ao; }
  return { E, zt: H.zAt(tr, yt), yt };
}
// 橫鋪的甲板,一塊塊
function deck(g, H, z0, z1, { drop = 0.28, inset = 0.07, w = 0.25, y = null, half = null, ao = null } = {}) {
  const n = Math.max(1, Math.round((z1 - z0) / w)), Y = y ?? (z => H.gy(z) - drop), X = half ?? (z => H.hw(z, Y(z)) - inset); let a = 0, b = n; while (a < n && X(lerp(z0, z1, a / n)) < 0.15) a++; while (b > a && X(lerp(z0, z1, b / n)) < 0.15) b--;
  planking(g, (s, t) => { const z = lerp(z0, z1, t), x = X(z); return V3(lerp(-x, x, s), Y(z), z); }, { edges: arr(n + 1, i => i / n), n: 2, len: 4, out: -1, butt: [99, 99], d: 0.03, e: 0.007, lift: 0.005, warp: 0.03, us: 1.5, ao: ao && (t => ao(lerp(z0, z1, t))), k0: a, k1: b });
  g.shade(); for (const [k, e] of [[a, -1], [b, 1]]) { const z = lerp(z0, z1, k / n), x = X(z); if (x > 0.2) g.box(0, Y(z) - 0.045, z + e * 0.01, 2 * x, 0.075, 0.06, { bevel: 0.008 }); }
}

// ── 船上的零件 ──
// 拱形斷面:t 0 右舷腳 → 0.5 頂 → 1 左舷腳
const archPt = (w, h, t, ex = 0.80, ey = 0.84) => { const a = Math.PI * clamp(t), c = Math.cos(a), s = Math.max(0, Math.sin(a)); return [w * Math.sign(c) * Math.pow(Math.abs(c), ex), h * Math.pow(s, ey)]; };
const archY = (w, h, x, ex = 0.80, ey = 0.84) => { const c = Math.pow(clamp(Math.abs(x) / w), 1 / ex); return h * Math.pow(Math.sqrt(Math.max(0, 1 - c * c)), ey); };
// 沿船長的拱面:w、y0、h 都是 z 的函式
const vaultF = (z0, z1, w, y0, h) => (s, t) => { const z = lerp(z0, z1, s), [x, y] = archPt(w(z), h(z), t); return V3(x, y0(z) + y, z); };
// 圓料的簡寫
const stick = (g, p, q, r0, r1 = r0, seg = 6, o = {}) => g.pole(p, q, r0, r1, { seg, ...o });

// 蓆篷:幾張蓆疊蓋在拱面上,外頭壓竹篾,兩端木弧樑。F(s, t);len 篷長、arc 弧長
export function matRoof(st, F, { len, arc, tone = W.mat, n = null, t0 = 0, t1 = 1, nv = 14, ribs = 0.62, laths = [0.05, 0.2, 0.36, 0.5, 0.64, 0.8, 0.95], ends = [true, true], endW = 0.06, endH = 0.15, bow = 20, under = true, sag = 0.014, patch = 2 } = {}) {
  const g = st.main, f = st.fine, m = n ?? Math.max(2, Math.round(len / 1.45)), N = (s, t) => V3().crossVectors(F(s, Math.min(1, t + 0.01)).sub(F(s, Math.max(0, t - 0.01))), F(Math.min(1, s + 0.01), t).sub(F(Math.max(0, s - 0.01), t))).normalize();
  for (let i = 0; i < m; i++) {
    const kk = 0.80 + g.r() * 0.36; g.mat(tone[0], tone[1].map(v => v * kk), tone[2]); const a = i ? i / m - 0.035 : 0.012, b = i < m - 1 ? (i + 1) / m + 0.02 : 0.988, lift = 0.012 + 0.016 * (i & 1), e0 = (g.r() - 0.5) * 0.02, e1 = (g.r() - 0.5) * 0.02, ph = g.r() * 6;
    g.sheet((u, v) => { const s = lerp(a, b, u), t = lerp(t0 + e0 * (1 - v), t1 + e1 * v, v), p = F(clamp(s), t); return p.addScaledVector(N(clamp(s), clamp(t)), lift - sag * Math.sin(u * 3.1416) * (0.6 + 0.4 * Math.sin(v * 9 + ph)) + 0.006 * Math.sin(v * 23 + ph)); }, 3, nv, { uvS: [len / m * 0.5, arc * (t1 - t0) * 0.5], thick: 0.016, flip: true });
  }
  for (let i = 0; i < patch; i++) { const s0 = 0.15 + 0.7 * g.r(), t0b = 0.15 + 0.7 * g.r(), a = (g.r() - 0.5) * 0.7, w = 0.9 + g.r() * 0.7, h = 0.8 + g.r() * 0.5, k = 0.72 + g.r() * 0.6, ca = Math.cos(a), sa = Math.sin(a); g.mat(tone[0], tone[1].map(v => v * k), tone[2]); g.sheet((u, v) => { const x = (u - 0.5) * w, y = (v - 0.5) * h, s = clamp(s0 + (x * ca - y * sa) / len, 0.02, 0.98), t = clamp(t0b + (x * sa + y * ca) / arc, 0.02, 0.98); return F(s, t).addScaledVector(N(s, t), 0.050 + 0.012 * Math.sin(x * 5 + i) * Math.sin(y * 4)); }, 3, 5, { uvS: [w * 0.5, h * 0.5], thick: 0.014, flip: true }); }
  if (under) { const c = g.col[3]; g.mat(...W.matDark); g.col[3] = 150; g.sheet((u, v) => { const t = lerp(t0, t1, v), p = F(u, t); return p.addScaledVector(N(u, t), -0.05); }, 2, 10, { uvS: [len * 0.6, arc * 0.6] }); g.col[3] = c; }
  f.mat(...W.bamboo); const nr = Math.round(len / ribs); for (let i = 0; i <= nr; i++) f.tube(arr(11, j => { const s = clamp(i / nr, 0.012, 0.988), t = lerp(t0, t1, j / 10); return F(s, t).addScaledVector(N(s, t), 0.045); }), 0.013, { seg: 4 });
  for (const t of laths) if (t >= t0 && t <= t1) f.tube(arr(6, j => { const s = j / 5; return F(s, t).addScaledVector(N(s, t), 0.062); }), 0.014, { seg: 4 });
  ends.forEach((e, i) => { if (!e) return; g.mat(...W.cap); bar(g, arr(bow + 1, j => { const t = lerp(t0, t1, j / bow); return F(i, t).addScaledVector(N(i, t), 0.012); }), endW, endH, { up: FWD, bevel: 0.012 }); });
  return st;
}
// 拱端封板:直板,上緣順著拱。door:[x0, x1, 高] 留門
function bulkhead(g, z, w, y0, h, { out = 1, door = null, tint = W.wall, top = 1 } = {}) {
  const n = Math.max(3, Math.round(2 * w / 0.26)); g.mat(...tint); for (let i = 0; i < n; i++) { const x0 = lerp(-w, w, i / n) + 0.004, x1 = lerp(-w, w, (i + 1) / n) - 0.004, mid = (x0 + x1) / 2, lo = door && mid > door[0] && mid < door[1] ? door[2] : 0, a = archY(w, h, x0) * top, b = archY(w, h, x1) * top; if (Math.max(a, b) <= lo + 0.03) continue; g.shade(); const P = (x, y) => V3(x, y0 + y, z), A = P(x0, lo), Bq = P(x1, lo), C = P(x1, Math.max(lo + 0.01, b)), D = P(x0, Math.max(lo + 0.01, a)); if (out > 0) g.quad(A, Bq, C, D); else g.quad(Bq, A, D, C); }
  if (door) { g.mat(...W.beam); for (const x of [door[0], door[1]]) g.box(x, y0 + door[2] / 2, z + out * 0.02, 0.08, door[2], 0.09); g.box((door[0] + door[1]) / 2, y0 + door[2], z + out * 0.02, door[1] - door[0] + 0.16, 0.09, 0.09); }
}
// 麻袋:軟扁的長枕形,一頭紮口。中心在底面
export function sack(g, x, y, z, { l = 0.85, w = 0.46, h = 0.27, ry = 0, tint = null, tilt = 0, m = 10, n = 9 } = {}) {
  g.at(x, y, z, ry); if (tilt) g.rot(tilt, 0, 0); g.mat('hessian', tint ?? [1.02, 0.94, 0.80], 0.14); const a = g.r() * 6, E = (c, e) => Math.sign(c) * Math.pow(Math.abs(c), e);
  loft(g, arr(n, j => { const v = 0.5 - 0.5 * Math.cos(Math.PI * lerp(0.05, 0.95, j / (n - 1))), c = Math.pow(Math.max(0.02, 1 - Math.pow(Math.abs(2 * v - 1), 2.6)), 0.5), zz = (v - 0.5) * l; return arr(m, i => { const q = i / m * TAU, sx = E(Math.cos(q), 0.85) * w / 2 * c, sy = E(Math.sin(q), 0.9) * h / 2 * (0.35 + 0.65 * c); return V3(sx * (1 + 0.05 * Math.sin(q * 3 + a + v * 5)), Math.max(0.004, h * 0.48 + sy + 0.012 * Math.sin(v * 11 + q * 2 + a)), zz); }); }), { cap: true });
  g.mat(...W.rope); lash(g, V3(0, h * 0.47, l * 0.455), V3(0, h * 0.47, l * 0.50), w * 0.13, 1, 0.012, 6); g.mat('hessian', [0.95, 0.88, 0.75], 0.1); g.pole(V3(0, h * 0.47, l * 0.49), V3(0, h * 0.52, l * 0.56), w * 0.10, w * 0.17, { seg: 6 }); return g.pop();
}
// 竹簍:粗編,有蓋或裝滿
export function basket(g, x, y, z, { r = 0.32, h = 0.42, tint = 1, lid = true, belly = 1.12, seg = 14 } = {}) {
  g.at(x, y, z, g.r() * 6); g.mat('mat', [0.98 * tint, 0.90 * tint, 0.76 * tint], 0.12); const R = r; g.lathe([[R * 0.72, 0], [R * 0.95, h * 0.25], [R * belly, h * 0.6], [R * 0.98, h * 0.92], [R, h]], { seg }); if (!lid) g.lathe([[R * 0.70, h * 0.6], [R * 0.90, h * 0.8], [R * 0.95, h]], { seg, inner: true });
  if (lid) g.lathe([[R * 1.05, h - 0.02], [R * 1.05, h + 0.02], [R * 0.7, h + 0.09], [R * 0.2, h + 0.125], [0.004, h + 0.13]], { seg }); g.mat(...W.bamboo); g.tube(arr(seg + 1, i => V3(Math.cos(i / seg * TAU) * R * 1.02, h - 0.01, Math.sin(i / seg * TAU) * R * 1.02)), 0.016, { seg: 4 }); return g.pop();
}
// 木桶、盆:箍桶
export function tub(g, x, y, z, { r = 0.26, h = 0.34, taper = 0.86, water = false, seg = 14, tint = W.wall } = {}) {
  g.at(x, y, z, g.r() * 6); g.mat(...tint); g.lathe([[r * taper, 0], [r, h]], { seg }); g.lathe([[r * taper - 0.02, 0.05], [r - 0.022, h]], { seg, inner: true }); g.lathe([[r - 0.022, h], [r, h]], { seg, inner: true }); g.mat(water ? 'plaster' : tint[0], water ? [0.16, 0.18, 0.15] : tint[1].map(v => v * 0.5), 0); g.lathe([[r * 0.93, water ? h * 0.8 : 0.05], [0.004, (water ? h * 0.8 : 0.05) + 0.001]], { seg });
  g.mat(...W.bamboo); for (const k of [0.18, 0.72]) { const q = lerp(r * taper, r, k) + 0.004; g.tube(arr(seg + 1, i => V3(Math.cos(i / seg * TAU) * q, h * k, Math.sin(i / seg * TAU) * q)), 0.011, { seg: 4 }); } return g.pop();
}
// 蓑衣上頭壓著斗笠,晾在篷頂
export function cape(g, x, y, z, { r = 0.42, h = 0.55, ry = 0, up = null } = {}) {
  if (up) { const X = V3().crossVectors(up, FWD).normalize(); g.push(new THREE.Matrix4().makeBasis(X, up, V3().crossVectors(X, up)).setPosition(x, y, z)); } else g.at(x, y, z, ry); const m = 18, a = g.r() * 6; for (let l = 0; l < 3; l++) { g.mat(...W.straw); const y0 = h * (0.92 - l * 0.24), y1 = l === 2 ? 0.0 : y0 - h * 0.46; g.lathe(arr(4, j => { const t = 1 - j / 3; return [r * (0.30 + 0.24 * l + 0.34 * t) + 0.012 * l, lerp(y0, y1, t)]; }), { seg: m }); }
  g.mat(...W.straw); for (let i = 0; i < 26; i++) { const q = i / 26 * TAU + a, R = r * 1.10; g.t(g.v(Math.cos(q + 0.09) * R, 0.05, Math.sin(q + 0.09) * R, Math.cos(q), 0.2, Math.sin(q), i, 0), g.v(Math.cos(q + 0.02 * Math.sin(i * 9)) * (R + 0.03), -0.09 - 0.04 * Math.sin(i * 7), Math.sin(q) * (R + 0.03), Math.cos(q), 0.2, Math.sin(q), i + 0.05, 0.2, 0.8), g.v(Math.cos(q - 0.09) * R, 0.05, Math.sin(q - 0.09) * R, Math.cos(q), 0.2, Math.sin(q), i + 0.1, 0)); }
  hat(g, 0.03, h * 0.80, 0.02, r * 0.62); return g.pop();
}
export function hat(g, x, y, z, r = 0.27) { g.at(x, y, z, g.r() * 6); g.mat('mat', [1.02, 0.92, 0.72], 0.14); g.lathe([[r, 0], [r * 0.98, 0.012], [r * 0.42, r * 0.30], [r * 0.30, r * 0.52], [0.02, r * 0.60]], { seg: 14 }); return g.pop(); }
// 捲起的蓆
export function matRoll(g, p, q, r = 0.11) { g.mat(...W.mat); stick(g, p, q, r, r * 0.97, 9); g.mat(...W.rope); const d = V3().subVectors(q, p).normalize(); for (const k of [0.22, 0.78]) { const c = V3().lerpVectors(p, q, k); lash(g, c, c.clone().addScaledVector(d, 0.05), r, 2, 0.012, 8); } return g; }
// 絞盤:橫軸繞繩,兩頭插扳棍
export function windlass(g, f, w, { r = 0.13, spokes = 4, wound = 0.7 } = {}) {
  g.mat(...W.beam); for (const e of [-1, 1]) { g.beam(V3(e * w / 2, -0.05, 0.20), V3(e * w / 2, 0.66, 0.03), 0.09, 0.13); g.beam(V3(e * w / 2, -0.05, -0.20), V3(e * w / 2, 0.66, -0.03), 0.09, 0.13); }
  g.mat(...W.wall); stick(g, V3(-w / 2 - 0.16, 0.52, 0), V3(w / 2 + 0.16, 0.52, 0), r, r, 10); g.mat(...W.rope); lash(g, V3(-w * wound / 2, 0.52, 0), V3(w * wound / 2, 0.52, 0), r, Math.round(w * wound / 0.055), 0.024, 9); lash(g, V3(-w * wound * 0.3, 0.52, 0), V3(w * wound * 0.22, 0.52, 0), r + 0.035, Math.round(w * wound * 0.5 / 0.055), 0.024, 9);
  g.mat(...W.beam); for (const e of [-1, 1]) for (let i = 0; i < spokes; i++) { const a = i / spokes * Math.PI + e * 0.3, x = e * (w * wound / 2 + 0.05 + 0.02 * i); stick(g, V3(x, 0.52 + Math.cos(a) * 0.46, Math.sin(a) * 0.46), V3(x, 0.52 - Math.cos(a) * 0.46, -Math.sin(a) * 0.46), 0.024, 0.024, 5); } return g;
}
// 繫纜樁
export function bollard(g, x, y, z, h = 0.42, r = 0.085) { g.mat(...W.beam); g.pole(V3(x, y - 0.1, z), V3(x, y + h, z), r, r * 0.92, { seg: 9 }); g.pole(V3(x, y + h, z), V3(x, y + h + 0.07, z), r * 1.35, r * 1.2, { seg: 9 }); g.mat(...W.rope); return lash(g, V3(x, y + 0.08, z), V3(x, y + 0.08 + h * 0.45, z), r, 4, 0.02, 9); }
// 人字桅。原點在桅腳軸、直立朝 +Y;half 兩腳半距。回傳繫索點高
export function bipod(g, f, { h = 10.5, half = 1.2, r = 0.10, rungs = true } = {}) {
  const yj = h * 0.82; g.mat(...W.cap); for (const e of [-1, 1]) { g.pole(V3(e * half, -0.25, 0), V3(e * 0.085, yj, 0), r, r * 0.62, { seg: 9, rings: 5, wob: 0.12 }); g.mat(...W.nail); stick(g, V3(e * (half + 0.16), 0, 0), V3(e * (half - 0.16), 0, 0), 0.03, 0.03, 6); g.mat(...W.cap); }
  g.pole(V3(0, h * 0.72, 0.09), V3(0, h, 0.03), r * 0.66, r * 0.42, { seg: 8 }); g.mat(...W.rope); for (const [a, b, n] of [[0.735, 0.775, 6], [0.80, 0.85, 8], [0.90, 0.915, 3], [0.955, 0.965, 2]]) lash(g, V3(0, h * a, 0.045), V3(0, h * b, 0.045), h * a < yj ? r * 1.32 : r * 0.62, n, 0.018, 9);
  for (const e of [-1, 1]) for (let i = 1; i < 7; i++) { const k = i / 7.4, y = lerp(0, yj, k), x = e * lerp(half, 0.085, k); lash(g, V3(x, y, 0), V3(x - e * 0.012, y + 0.12, 0), r * (1 - 0.36 * k), 3, 0.014, 8); }
  if (rungs) { f.mat(...W.beam); for (let i = 0; i < 11; i++) { const k = 0.18 + i * 0.066, y = lerp(0, yj, k), x = lerp(half, 0.085, k) + 0.12; stick(f, V3(-x, y, 0.05), V3(x, y + (f.r() - 0.5) * 0.06, 0.05), 0.024, 0.022, 5); } }
  g.mat(...W.dark); g.box(0, h * 0.885, 0.07, 0.10, 0.20, 0.13, { bevel: 0.03 }); g.pole(V3(-0.13, h * 0.93, 0.03), V3(0.13, h * 0.93, 0.03), 0.018, 0.018, { seg: 5 }); g.pole(V3(0, h, 0.03), V3(0, h + 0.05, 0.03), 0.065, 0.05, { seg: 8 }); return { stay: h * 0.83, tow: h * 0.90 };
}
// 大櫓。原點在櫓臍(支點),+Z 往外(葉),−Z 往內(柄)。hp:支點離水面高
export function sculler(g, { hp = 2.7, out = 7, inn = 3.6, lift = 0.14, wide = 0.40 } = {}) {
  const N = 28, slope = (l, b) => { const a = smooth(-0.4, 1.6, l), c = smooth(out * 0.58, out * 0.98, l), t = smooth(out - 0.35, out, l); return lerp(lift, b, a) * (1 - 0.72 * c) - t * 0.55; }, run = b => { const P = []; let y = 0, z = 0; const dl = 0.05; const up = [], dn = []; for (let l = 0; l > -inn - 1e-6; l -= dl) { up.push([y, z, l]); const s = slope(l, b); y += Math.sin(s) * dl; z -= Math.cos(s) * dl; } y = z = 0; for (let l = 0; l < out + 1e-6; l += dl) { dn.push([y, z, l]); const s = slope(l, b); y -= Math.sin(s) * dl; z += Math.cos(s) * dl; } return [...up.reverse(), ...dn.slice(1)]; };
  let a = 0, b = 1.2; for (let i = 0; i < 30; i++) { const m = (a + b) / 2, P = run(m), y = P[P.length - 8][0]; if (y > -hp - 0.22) a = m; else b = m; } const P = run((a + b) / 2), M = P.length - 1, at = k => P[Math.round(k * M)], tan = k => { const p = at(Math.max(0, k - 0.02)), q = at(Math.min(1, k + 0.02)); return V3(0, q[0] - p[0], q[1] - p[1]).normalize(); };
  g.mat(...W.cap); loft(g, arr(N + 1, i => { const k = i / N, p = at(k), l = p[2], d = tan(k), up = V3().crossVectors(d, SIDE).normalize(), e = smooth(out * 0.10, out * 0.30, l), kr = Math.min(1, out / 6), w = lerp((0.050 + 0.016 * smooth(-inn, 0.3, l)) * lerp(0.75, 1, kr), wide / 2 * (0.55 + 0.45 * smooth(out * 0.25, out * 0.72, l)) * (1 - 0.30 * smooth(out - 0.5, out, l)), e), th = lerp((0.050 + 0.022 * smooth(-inn, 0.3, l)) * lerp(0.75, 1, kr), lerp(0.036, 0.013, smooth(out * 0.25, out, l)) * kr, e); return arr(10, j => { const q = j / 10 * TAU, c = Math.cos(q), s = Math.sin(q); return V3(0, p[0], p[1]).addScaledVector(SIDE, Math.sign(c) * Math.pow(Math.abs(c), lerp(1, 0.8, e)) * w).addScaledVector(up, s * th); }); }), { cap: true, uvS: [1.4, 0.7] });
  g.mat(...W.rope); for (const [l, n] of out > 5 ? [[-inn + 0.10, 3], [-0.5, 3], [0.55, 8], [1.05, 5]] : [[-inn + 0.06, 2], [out * 0.09, 4], [out * 0.17, 3]]) { const i = P.findIndex(q => q[2] >= l), p = P[i], q = P[Math.min(M, i + Math.round(n * 0.036 / 0.05) + 1)]; lash(g, V3(0, p[0], p[1]), V3(0, q[0], q[1]), (l < -1 ? 0.060 : 0.074) * lerp(0.75, 1, Math.min(1, out / 6)), n, 0.013, 8); }
  g.mat(...W.dark); g.box(0, -0.10, 0, 0.13, 0.09, 0.26, { bevel: 0.02 });   // 櫓墊,坐在櫓臍上
  // 柄上各處離支點的位置與高
  const grip = d => { const q = P.find(p => p[2] >= -d); return { y: q[0], z: q[1] }; }; const q = at(0.90); return { grip, axis: V3(0, q[0], q[1]).normalize() };   // axis:支點到葉的方向,翻葉繞著它
}
// 平衡舵。原點在舵柱軸、水線;葉往 −Z(船尾)拖。top:葉頂前緣高、deck:舵柱露出甲板的高度
export function rudder(g, f, { top = 0.5, deckY = 3, len = 2.5, tiller = 2.2, tint = W.hull, nb = 6 } = {}) {
  const A = V3(0, top, 0.46), Bq = V3(0, top - 0.62, -len + 0.25), C = V3(0, top - 1.28, -len), D = V3(0, top - 1.72, 0.52), F = x => (s, t) => { const p = V3().lerpVectors(A, Bq, s), q = V3().lerpVectors(D, C, s); return p.lerp(q, t).setX(x * (0.055 - 0.02 * s)); };
  for (const e of [1, -1]) { g.mat(...tint); f.mat(...W.nail); planking(g, F(e), { edges: arr(nb + 1, i => i / nb), n: nb > 4 ? 3 : 1, len, out: -e, butt: [9, 9], nails: { g: f, step: 0.26 } }); }
  g.mat(...W.beam); bar(g, [A, Bq], 0.13, 0.10); bar(g, [Bq, C], 0.11, 0.09, { up: SIDE }); bar(g, [D, C], 0.12, 0.09); for (const s of [0.36, 0.72]) { const p = V3().lerpVectors(A, Bq, s), q = V3().lerpVectors(D, C, s); g.beam(p, q, 0.17, 0.07); }
  g.mat(...W.cap); g.pole(V3(0, top - 1.8, 0), V3(0, deckY + 1.05, 0), 0.125, 0.105, { seg: nb > 4 ? 10 : 8, rings: 2 }); g.mat(...W.nail); for (const y of [top - 0.12, top - 0.7]) g.pole(V3(0, y, 0), V3(0, y + 0.07, 0), 0.14, 0.14, { seg: nb > 4 ? 10 : 8 }); g.mat(...W.rope); if (nb > 4) lash(g, V3(0, top + 0.25, 0), V3(0, top + 0.62, 0), 0.12, 7, 0.02, 9); lash(g, V3(0, deckY + 0.15, 0), V3(0, deckY + 0.35, 0), 0.11, 4, 0.02, 9);
  if (tiller) { g.mat(...W.beam); g.beam(V3(0, deckY + 0.82, -0.25), V3(0, deckY + 0.98, tiller), 0.09, 0.11, { bevel: 0.03 }); } return g;
}

// ── 共用的船面 ──
const tilt = (p, a, ry = 0) => new THREE.Matrix4().makeRotationY(ry).setPosition(p).multiply(new THREE.Matrix4().makeRotationX(-a));   // 立著的東西往船尾倒 a
// 兩舷走道:沿船長的板
function sideDeck(g, H, z0, z1, { wd = 0.5, drop = 0.28, inset = 0.08, n = 2 } = {}) {
  for (const sg of [1, -1]) planking(g, (s, t) => { const z = lerp(z0, z1, s); return V3(sg * (H.gx(z) - inset - wd * t), H.gy(z) - drop, z); }, { edges: arr(n + 1, i => i / n), n: Math.round((z1 - z0) / 0.9), len: z1 - z0, out: -sg, d: 0.02 });
}
// 立桅的放射狀桅索。top:桅上繫點;pts:甲板繫點
function stays(c, top, pts, r = 0.016) { pts.forEach((p, i) => { const b = top.clone(); b.y -= (i % 4) * 0.11; const L = p.distanceTo(b); (c.ropes ??= []).push({ a: p, b, len: L * (1.0004 + 0.0012 * c.r()), r, floor: -9, keep: true }); }); }
// 頭樑:橫壓在兩舷上的大木
function headBeam(g, H, z, { up = 0.12, over = 0.42, w = 0.26, h = 0.23, tint = W.cap } = {}) { g.mat(...tint); const x = H.gx(z) + over, y = H.gy(z) + up; g.beam(V3(-x, y, z), V3(x, y, z), w, h, { bevel: 0.035 }); return V3(0, y + h / 2, z); }
// 掛一支大櫓。post:頭樑頂面的支點;deckAt(z):甲板高;near:第一根橫柄離支點多遠(船頭斜出,甲板收得早,要大一點)。櫓柄上綁幾根橫柄,人站在橫柄前後、面對面握著左右推拉(對應動作 'scull':手高約一公尺、左右各 HAND 公尺)
// spots 的 face:1 面向櫓葉、−1 面向船內;bar:所握橫柄離支點的距離;grip:手握處(靜止時的船座標)
const HAND = 0.27, REACH = 0.43;
function addScull(ctx, name, post, yaw, deckAt, { out = 7, near = 1.12, inn = near + 2, men = 8, wide = 0.40 } = {}) {
  const c = Math.cos(yaw), s = Math.sin(yaw), pivot = V3(post.x, Math.max(post.y + 0.07, deckAt(post.z - 0.6 * c) + 0.93), post.z), lift = Math.atan((deckAt(post.z - inn * c) + 0.93 - pivot.y) / inn), geo = new Geo(ctx.seed * 7 + ctx.parts.length + 11), o = sculler(geo, { hp: pivot.y, out, inn, wide, lift });
  const w = (x, z) => [pivot.x + x * c + z * s, pivot.z - x * s + z * c], bars = men >= 8 ? [[near, 4], [near + 1.40, 4]] : men >= 6 ? [[near, 4], [near + 1.35, 2]] : [[inn - 0.22, men]]; ctx.parts.push({ name, geo }); ctx.sculls.push({ name, pivot, yaw, inn, out, axis: o.axis });
  for (const [d, n] of bars) {
    const q = o.grip(d), y = q.y + 0.085, hw = n > 1 ? 0.60 : 0.34; geo.mat(...W.cap); geo.pole(V3(-hw, y, q.z), V3(hw, y, q.z), 0.025, 0.023, { seg: 7 }); geo.mat(...W.rope); lash(geo, V3(-0.055, y, q.z), V3(0.055, y, q.z), 0.027, 3, 0.012, 7); lash(geo, V3(0, q.y, q.z - 0.05), V3(0, q.y, q.z + 0.05), 0.062, 3, 0.012, 8);
    const P = n === 4 ? [[0.34, 1], [-0.34, 1], [0.36, -1], [-0.32, -1]] : n === 2 ? [[0.33, 1], [-0.33, 1]] : [[0, 1]]; for (const [x, e] of P) { const [px, pz] = w(x, q.z - e * REACH), [gx, gz] = w(x, q.z); ctx.spots.push({ kind: 'scull', pos: V3(px, deckAt(pz), pz), yaw: yaw + (e > 0 ? 0 : Math.PI), group: name, face: e, side: Math.sign(x) || 1, bar: d, grip: V3(gx, pivot.y + y, gz) }); }
  }
  // 櫓臍:頭樑上的短柱,頂著圓頭
  const g = ctx.g; g.mat(...W.beam); g.pole(V3(pivot.x, post.y - 0.06, pivot.z), V3(pivot.x, pivot.y - 0.13, pivot.z), 0.062, 0.050, { seg: 9 }); g.mat(...W.nail); g.pole(V3(pivot.x, pivot.y - 0.14, pivot.z), V3(pivot.x, pivot.y - 0.06, pivot.z), 0.030, 0.024, { seg: 7 }); return pivot;
}
const context = (seed, k) => { const st = new Site(seed * 3 + k), ctx = { seed, st, g: st.main, f: st.fine, r: rng(seed * 97 + k), parts: [], sculls: [], spots: [] }; ctx.put = (kind, x, y, z, yaw = 0, group = null, o = {}) => { ctx.spots.push({ kind, pos: V3(x, y, z), yaw, group, ...o }); return ctx; }; return ctx; };
// 水線切過船殼的前後與最寬
const waterline = H => { let z0 = 1e9, z1 = -1e9, B = 0; for (let i = 0; i <= 120; i++) { const z = lerp(-H.L / 2, H.L / 2, i / 120), x = H.hw(z, 0); if (x > 0.05) { z0 = Math.min(z0, z); z1 = Math.max(z1, z); B = Math.max(B, 2 * x); } } return { z0, z1, B }; };
const done = (c, H, o) => ({ water: waterline(H), ropes: c.ropes ?? null, site: c.st, parts: c.parts, spots: c.spots, sculls: c.sculls, L: H.L, B: 2 * H.half(0.5), hull: H, ...o });

// ── 漕船 ──
// load 0 空 → 1 滿,決定吃水;mast 'up' | 'down' | 'none';sculls 0 停泊(船尾是拱篷艙)、1 船尾一支櫓、2 首尾各一支
export function cargoShip({ seed = 1, load = 0.4, mast = 'down', sculls = 0 } = {}) {
  const c = context(seed, 1), { st, g, f, r, put, spots } = c, L = 22.8 + r() * 2.8, B = L * 0.258, draft = 0.72 + 0.93 * load, fb = 3.12 - draft, open = sculls > 0;
  const H = new Hull({ L, tum: () => 0.90, mid: () => 0.44, rs: 1.3, rb: 2.2, flat: 0.5, half: s => B / 2 * (1 - 0.35 * pw((0.42 - s) / 0.42, 2.6) - 0.56 * pw((s - 0.58) / 0.42, 2.3)), yg: s => fb + 1.32 * pw((0.48 - s) / 0.48, 2) + 0.95 * pw((s - 0.48) / 0.52, 2.2), yb: s => -draft + draft * 0.88 * pw((0.26 - s) / 0.26, 1.7) + (draft + fb + 0.20) * pw((s - 0.70) / 0.30, 1.6) });
  const dy = z => H.gy(z) - 0.28 - 0.18 * smooth(0.3, 0.5, Math.abs(z) / L), sh = shell(st, H, { seed, strakes: 17, n: 29, deckY: dy });
  // 甲板
  const roof = (a, b) => z => 255 - 120 * smooth(a - 0.5, a + 0.7, z) * smooth(b + 0.5, b - 0.7, z);
  g.mat(...W.deck); deck(g, H, -0.494 * L, -0.255 * L, { y: dy, ao: roof((open ? -0.335 : -0.6) * L, -0.1 * L) }); deck(g, H, 0.19 * L, 0.49 * L, { y: dy, ao: roof(0, (open && sculls > 1 ? 0.285 : 0.315) * L) }); sideDeck(g, H, -0.26 * L, 0.195 * L);
  // 拱頂貨艙
  const z0 = -0.27 * L, z1 = 0.20 * L, vw = z => H.gx(z) - 0.62, vh = z => 1.98 - 0.12 * pw(Math.abs(z) / (0.27 * L), 2), F = vaultF(z0, z1, vw, dy, vh), E = even(F, 0.5, 18), len = z1 - z0;
  const hatches = [[1, 0.58, 0.77, 1, 5], [1, 0.12, 0.27, 1, 4], [-1, 0.40, 0.58, 1, 5], [-1, 0.80, 0.93, 1, 4]].map(([sg, a, b, k0, k1]) => sg > 0 ? { sg, s0: a, s1: b, k0, k1 } : { sg, s0: a, s1: b, k0: 18 - k1, k1: 18 - k0 });
  g.mat(...W.vault); f.mat(...W.nail); planking(g, F, { edges: E, n: 15, len, out: -1, holes: hatches, butt: [3.5, 6], nails: { g: f, step: 0.32 }, wear: p => 0.82 + 0.30 * noise2(p.z * 1.3 + seed * 3, p.x * 1.1) });
  g.mat(...W.inside); g.col[3] = 105; g.sheet((u, v) => { const t = lerp(-0.08, 1.08, v), p = F(u, clamp(t)), q = V3(0, dy(p.z) + 0.6, p.z); p.lerp(q, 0.05); p.y -= 0.4 * (Math.max(0, -t) + Math.max(0, t - 1)) / 0.08; return p; }, 8, 16, { uvS: [len, 6.6] }); g.sheet((u, v) => { const z = lerp(z0, z1, v); return V3(lerp(-1, 1, u) * vw(z), dy(z) - 0.12, z); }, 2, 8, { uvS: [4, len], flip: true }); g.col[3] = 255;
  for (const h of hatches) {
    const ti = h.sg > 0 ? E[h.k0] : E[h.k1], to = h.sg > 0 ? E[h.k1] : E[h.k0], P = (s, t, o = 0) => { const p = F(s, t); p.x += h.sg * o; return p; }; g.mat(...W.cap);
    for (const s of [h.s0, h.s1]) bar(g, arr(6, i => P(s, lerp(ti, to, i / 5), 0.012)), 0.085, 0.10, { up: FWD }); bar(g, [P(h.s0 - 0.01, to, 0.02), P(h.s1 + 0.01, to, 0.02)], 0.11, 0.09); bar(g, [P(h.s0 - 0.01, ti, 0.02), P(h.s1 + 0.01, ti, 0.02)], 0.12, 0.08);
    const a = P(h.s0, to, 0.03), b = P(h.s1, to, 0.03), w = a.distanceTo(b), ang = 0.12 + r() * 0.35, X = V3(h.sg * Math.cos(ang), -Math.sin(ang), 0), Z = V3(0, 0, h.sg), m = new THREE.Matrix4().makeBasis(X, V3().crossVectors(Z, X), Z).setPosition((a.x + b.x) / 2, a.y + 0.05, (a.z + b.z) / 2);
    g.push(m); g.mat(...W.wall); for (let i = 0; i < 4; i++) g.box(0.11 + i * 0.205, 0, 0, 0.197, 0.034, w + 0.14, { bevel: 0.005 }); g.mat(...W.beam); for (const q of [-0.36, 0.36]) g.box(0.41, -0.036, w * q, 0.82, 0.04, 0.07, { bevel: 0.006 }); g.pop();
    f.mat(...W.beam); for (const q of [0.12, 0.88]) { const e = V3().lerpVectors(a, b, q).addScaledVector(X, 0.74), k = V3().lerpVectors(P(h.s0, ti, 0.05), P(h.s1, ti, 0.05), q); stick(f, k, e, 0.018, 0.016, 5); }
    for (let i = 0; i < 4; i++) { const s = lerp(h.s0, h.s1, 0.28 + 0.44 * (i % 2)), z = lerp(z0, z1, s), lay = i >> 1; sack(g, h.sg * (vw(z) - 0.52 - 0.12 * lay), dy(z) - 0.12 + lay * 0.25, z, { ry: (r() - 0.5) * 0.4, l: 0.82 }); }
  }
  bulkhead(g, z0 - 0.01, vw(z0), dy(z0), vh(z0), { out: -1, door: [-0.45, 0.45, 1.45] }); bulkhead(g, z1 + 0.01, vw(z1), dy(z1), vh(z1), { out: 1, door: [-0.5, 0.35, 1.4] }); g.mat(...W.cap); for (const [s, e] of [[0, -1], [1, 1]]) bar(g, arr(17, i => { const p = F(s, i / 16); p.z += e * 0.03; return p; }), 0.08, 0.13, { up: FWD });
  // 前篷:架在艙拱前端,往船頭微揚
  const a0 = 0.115 * L, a1 = (open && sculls > 1 ? 0.285 : 0.315) * L, FA = vaultF(a0, a1, z => H.gx(Math.min(z, 0.24 * L)) - 0.52, dy, z => 2.14 + 0.34 * smooth(a0, a1, z)); matRoof(st, FA, { len: a1 - a0, arc: 6.9, tone: r() < 0.5 ? W.mat : W.matDark });
  // 船尾:停泊的收成拱篷艙罩住舵樓,搖櫓的讓出整片尾甲板
  const b0 = (open ? -0.335 : -0.497) * L, b1 = -0.235 * L, FB = vaultF(b0, b1, z => H.gx(z) - (open ? 0.30 : 0.02), z => H.gy(z) + 0.02, z => (open ? 1.62 : 1.52) + 0.12 * smooth(b1, b0, z)); matRoof(st, FB, { len: b1 - b0, arc: 6.4, tone: r() < 0.6 ? W.matDark : W.mat, endH: 0.19, endW: 0.075 });
  const sb = headBeam(g, H, -L / 2 + 0.16), bb = headBeam(g, H, L / 2 - 0.16, { over: 0.5 });
  if (!open) { g.mat(...W.beam); for (const e of [-1, 1]) { const z = b0 + 0.1, x = e * (H.gx(z) * 0.52); g.beam(V3(x, dy(z), z), V3(x, H.gy(z) + 1.38, z), 0.09, 0.09); } g.beam(V3(-H.gx(b0) + 0.05, H.gy(b0) + 0.72, b0 + 0.1), V3(H.gx(b0) - 0.05, H.gy(b0) + 0.72, b0 + 0.1), 0.07, 0.09); }
  // 舵
  const rz = sh.zt - 0.60, rud = new Geo(seed * 5 + 2); rudder(rud, f, { len: 2.8, top: 0.98 - 0.84 * load, deckY: dy(rz), tiller: open ? 0 : 2.1 }); c.parts.push({ name: 'rudder', geo: rud }); c.rudder = V3(0, 0, rz); g.mat(...W.beam); for (const e of [-1, 1]) g.beam(V3(-H.gx(rz) + 0.1, dy(rz) - 0.18, rz + e * 0.24), V3(H.gx(rz) - 0.1, dy(rz) - 0.18, rz + e * 0.24), 0.16, 0.20);
  // 桅
  const mz = 0.075 * L, mh = 0.455 * L, my = dy(mz) + archY(vw(mz), vh(mz), 1.12) + 0.10; let tow = null;
  if (mast !== 'none') {
    const up = mast === 'up', a = up ? 0.035 : 1.505, M = tilt(V3(0, my, mz), a); g.mat(...W.beam); for (const e of [-1, 1]) { g.box(e * 1.12, my - 0.03, mz, 0.28, 0.27, 0.34, { bevel: 0.03 }); }
    g.push(M); f.push(M); const q = bipod(g, f, { h: mh, half: 1.12 }); g.pop(); f.pop(); const top = V3(0, q.stay, 0.04).applyMatrix4(M); tow = V3(0, q.tow, 0.1).applyMatrix4(M);
    if (up) { const R = (z, e, k = 1) => V3(e * H.gx(z) * k, H.gy(z) + 0.05, z); stays(c, top, [1, -1].flatMap(e => [...arr(4, i => R(lerp(0.27, 0.465, i / 3) * L, e, 0.96)), ...arr(9, i => R(lerp(-0.02, -0.46, i / 8) * L, e)), R(0.12 * L, e)])); }
    else {
      g.mat(...W.rope); const mp = z => { const k = (mz - z) / (mh * Math.sin(a)); return V3(0, my + k * mh * Math.cos(a) - 0.02, z); };
      for (const e of [1, -1]) for (let i = 0; i < 9; i++) { let s0 = clamp(0.02 + i * 0.088 + r() * 0.05), s1 = clamp(s0 + (r() - 0.45) * 0.22, 0.01, 0.99); for (const h of hatches) if (h.sg === e && s1 > h.s0 - 0.02 && s1 < h.s1 + 0.02) s1 = s1 < (h.s0 + h.s1) / 2 ? h.s0 - 0.03 : h.s1 + 0.03; const tp = e > 0 ? t => lerp(0.485, 0.012, t) : t => lerp(0.515, 0.988, t), w = r() * 6; if (arr(9, j => [lerp(s0, s1, j / 8), tp(j / 8)]).some(([a, t]) => hatches.some(h => a > h.s0 - 0.03 && a < h.s1 + 0.03 && t > E[h.k0] - 0.03 && t < E[h.k1] + 0.03))) continue; const pts = arr(9, j => { const t = j / 8, s = lerp(s0, s1, t) + 0.012 * Math.sin(t * 7 + w), p = F(clamp(s), tp(t)); p.x += e * 0.035 * Math.sin(Math.min(1, t * 1.6) * 1.57); p.y += 0.04; return p; }), q0 = mp(pts[0].z); q0.y += 0.05; const z = pts[8].z; cord(g, [q0, ...pts, V3(e * (H.gx(z) - 0.05), H.gy(z) + 0.10, z), V3(e * (H.gx(z) + 0.12), H.gy(z) + 0.02, z)], 0.017, { seg: 4 }); }
      for (let i = 0; i < 5; i++) { const zA = lerp(z0 + 0.4, mz - 1.4, r()), zB = zA - 1.2 - r() * 1.4, x = (i % 2 ? 1 : -1) * (0.1 + 0.1 * r()); hang(g, mp(zA).add(V3(x, 0.10, 0)), mp(zB).add(V3(x, 0.10, 0)), 0.16 + 0.1 * r(), 0.018, 7); }
      const cz = -0.215 * L, cy = mp(cz).y; g.mat(...W.beam); for (const e of [-1, 1]) g.beam(V3(e * 0.62, dy(cz) + archY(vw(cz), vh(cz), 0.62) - 0.03, cz), V3(-e * 0.16, cy + 0.12, cz), 0.07, 0.09);
    }
  }
  // 艙拱上搭的補蓆與壓繩
  { const N = (a, t) => { const p = F(a, t); return V3(p.x, p.y - dy(p.z) - 0.3, 0).normalize(); }; for (let i = 0; i < 2 + (r() * 2 | 0); i++) { const sc = lerp(0.2, 0.8, r()), tc = mast === 'none' ? 0.3 + 0.4 * r() : r() < 0.5 ? 0.30 : 0.70, w = 1.5 + r() * 0.9, h = 1.2 + r() * 0.6, a = (r() - 0.5) * 0.4, k = 0.7 + r() * 0.7, ca = Math.cos(a), sa = Math.sin(a); if (hatches.some(q => Math.abs(sc - (q.s0 + q.s1) / 2) < 0.16 && (q.sg > 0) === (tc < 0.5) && Math.abs(tc - 0.5) > 0.1)) continue; g.mat(W.mat[0], W.mat[1].map(v => v * k), 0.05); g.sheet((u, v) => { const x = (u - 0.5) * w, y = (v - 0.5) * h, a2 = clamp(sc + (x * ca - y * sa) / len, 0.02, 0.98), t = clamp(tc + (x * sa + y * ca) / 6.6, 0.03, 0.97); return F(a2, t).addScaledVector(N(a2, t), 0.035 + 0.012 * Math.sin(x * 5) * Math.sin(y * 4)); }, 4, 6, { uvS: [w * 0.5, h * 0.5], thick: 0.014, flip: true }); }
    if (mast !== 'down') { g.mat(...W.rope); for (let i = 0; i < 6; i++) { const a = clamp(0.06 + i * 0.17 + r() * 0.05); if (hatches.some(q => a > q.s0 - 0.03 && a < q.s1 + 0.03)) continue; cord(g, arr(17, j => { const t = lerp(0.01, 0.99, j / 16), a2 = clamp(a + 0.01 * Math.sin(j)); return F(a2, t).addScaledVector(N(a2, t), 0.022); }), 0.016, { seg: 4 }); } g.mat(...W.bamboo); for (let i = 0; i < 4; i++) { const x = -0.15 + i * 0.085, a = lerp(0.12, 0.18, r()), b = lerp(0.72, 0.84, r()); g.tube(arr(5, j => { const p = F(lerp(a, b, j / 4), 0.5); return V3(x, p.y + 0.05 + 0.03 * (i & 1), p.z); }), 0.026, { seg: 5 }); } } }
  g.mat(...W.ropeOld); for (const [a, t] of [[0.36, 0.26], [0.42, 0.25], [0.47, 0.27], [0.66, 0.74], [0.71, 0.75]]) { if (hatches.some(h => a > h.s0 - 0.04 && a < h.s1 + 0.04 && (h.sg > 0) === (t < 0.5))) continue; const p = F(a, t), q = F(a, t + 0.02), n = V3().subVectors(q, p).cross(FWD).normalize(); if (n.x * p.x < 0) n.negate(); coil(g, p.addScaledVector(n, 0.02), 0.20 + r() * 0.05, 4, 0.017, { up: n, m: 11, flat: 0.25 }); }
  // 船頭:絞盤、繫樁、木石碇、繩堆
  if (sculls < 2) { const z = 0.375 * L; g.at(0, dy(z) + 0.02, z); f.at(0, 0, 0); windlass(g, f, Math.min(2.2, H.gx(z) * 1.3)); g.pop(); f.pop(); coil(g.mat(...W.rope), V3(-0.55, dy(0.42 * L) + 0.012, 0.42 * L), 0.34, 5, 0.022, { up: slopeUp(dy, 0.42 * L) }); }
  for (const e of [-1, 1]) bollard(g, e * H.gx(0.455 * L) * 0.72, dy(0.455 * L), 0.455 * L);
  { const z = 0.425 * L, x = H.gx(z) * 0.55, y = dy(z); g.at(x, y + 0.10, z, 0.5); g.mat(...W.dark); g.beam(V3(0, 0, -0.65), V3(0, 0.05, 0.60), 0.09, 0.10, { bevel: 0.02 }); for (const e of [-1, 1]) g.beam(V3(0, 0.04, 0.55), V3(e * 0.36, 0.10, 0.12), 0.07, 0.07); g.mat('rammed', [0.62, 0.62, 0.60]); g.box(0, 0.10, -0.32, 0.30, 0.16, 0.36, { bevel: 0.04 }); g.mat(...W.rope); lash(g, V3(0, 0.03, -0.18), V3(0, 0.03, -0.06), 0.09, 3, 0.018); g.pop(); }
  // 篷頂雜物:繩堆、蓑衣斗笠、跳板、竹篙
  g.mat(...W.ropeOld); { const p = FA(0.62, 0.54); coil(g, p.add(V3(0, 0.05, 0)), 0.55, 6, 0.024, { up: V3(-0.1, 1, -0.05).normalize() }); g.mat(...W.rope); const q = FA(0.30, 0.44); coil(g, q.add(V3(0, 0.06, 0)), 0.40, 5, 0.020, { up: V3(0.14, 1, 0).normalize() }); }
  if (r() < 0.75) { const s = 0.5, t = r() < 0.5 ? 0.33 : 0.67, nm = (a, b) => { const p = FB(a, b), n = FB(a, b + 0.03).sub(p).cross(FB(a + 0.05, b).sub(p)).normalize(); if (n.y < 0) n.negate(); return n.lerp(UP, 0.35).normalize(); }, p = FB(s, t), t2 = t + (t < 0.5 ? 0.06 : -0.06), q = FB(0.22, t2); cape(g, p.x, p.y - 0.02, p.z, { up: nm(s, t), r: 0.40 }); cape(g, q.x, q.y - 0.02, q.z, { up: nm(0.22, t2), r: 0.36, h: 0.48 }); }
  { const e = r() < 0.5 ? 1 : -1, zc = (z0 + z1) / 2 - 0.8, x = e * 0.72; g.push(new THREE.Matrix4().makeTranslation(x, dy(zc) + archY(vw(zc), vh(zc), x) + 0.07, zc).multiply(new THREE.Matrix4().makeRotationZ(-e * 0.13))); g.mat(...W.grey); for (const q of [-0.12, 0.12]) g.box(q, 0, 0, 0.235, 0.05, 4.6, { bevel: 0.008 }); g.mat(...W.beam); for (let i = 0; i < 9; i++) g.box(0, 0.04, -2.05 + i * 0.51, 0.46, 0.035, 0.05, { bevel: 0.006 }); g.pop(); }
  g.mat(...W.bamboo); for (let i = 0; i < 3; i++) { const e = i < 2 ? 1 : -1, x = z => e * (H.gx(z) - 0.60 + 0.05 * i); g.tube(arr(5, j => { const z = lerp(-0.20, 0.10, j / 4) * L; return V3(x(z), dy(z) + 0.07 + 0.03 * i, z); }), 0.022, { seg: 5 }); }
  // 尾甲板:泥爐、水桶、籃
  const kz = open ? b1 - 0.6 : -0.36 * L, kx = -H.gx(kz) * 0.55; stove(g, kx, dy(kz), kz); tub(g, kx - 0.1, dy(kz - 0.7), kz - 0.7, { water: true }); basket(g, -kx * 1.1, dy(kz), kz + 0.1, { r: 0.24, h: 0.32, lid: false });
  // 站位
  put('stand', 0.6, dy(0.34 * L), 0.335 * L, 0.3).put('look', -0.7, dy(0.44 * L), 0.44 * L, -0.2).put('sit', 0.4, dy(0.22 * L) + 0.02, 0.23 * L, 0.2, null, { seat: 0 }).put('cook', kx + 0.62, dy(kz), kz, -1.57); if (!open) put('helm', 0.32, dy(rz + 1.9), rz + 1.9, 0);
  { const z = -0.06 * L; put('sit', -0.75, dy(z) + archY(vw(z), vh(z), 0.75), z, -1.4, null, { seat: 0 }); put('stand', 0.5, dy(z1 * 0.4) + archY(vw(0), vh(0), 0.5), z1 * 0.4, 0.4); } for (const e of [1, -1]) { put('pole', e * (H.gx(0.10 * L) - 0.33), dy(0.10 * L), 0.10 * L, Math.PI, null, { side: e }); put('pole', e * (H.gx(-0.12 * L) - 0.33), dy(-0.12 * L), -0.12 * L, Math.PI, null, { side: e }); }
  if (open) { addScull(c, 'scull0', sb, Math.PI, dy); if (sculls > 1) addScull(c, 'scull1', bb, 0, dy, { near: 1.78 }); }
  return done(c, H, { draft, tow, rudder: c.rudder, moor: [V3(0.7, dy(0.455 * L) + 0.3, 0.455 * L), V3(-H.gx(-0.42 * L), H.gy(-0.42 * L), -0.42 * L)] });
}
// 泥爐與鍋
export function stove(g, x, y, z) { g.at(x, y, z); g.mat('clay', [0.80, 0.70, 0.60], 0.08); g.lathe([[0.24, 0], [0.27, 0.12], [0.25, 0.36], [0.20, 0.40]], { seg: 12 }); g.mat('plaster', [0.16, 0.15, 0.14], 0); g.box(0, 0.12, 0.235, 0.16, 0.14, 0.07, { bevel: 0.01 }); g.lathe([[0.05, 0.36], [0.20, 0.40], [0.27, 0.50], [0.28, 0.51]], { seg: 14 }); g.lathe([[0.05, 0.40], [0.20, 0.43], [0.265, 0.51]], { seg: 14, inner: true }); g.mat(...W.beam); g.lathe([[0.26, 0.49], [0.25, 0.53], [0.03, 0.56]], { seg: 14 }); g.box(0, 0.57, 0, 0.16, 0.03, 0.03); return g.pop(); }

// ── 客船 ──
// 一間側牆。區域:X 沿船長 0→w、Y 向上 0→h、Z 朝外。kind:board 直板、lattice 櫺窗、open 敞窗(看得到艙內)、door 門、shade 垂蓆
function bay(g, f, w, h, kind, r) {
  const n = Math.max(2, Math.round(w / 0.92)), pw2 = w / n, sill = 0.60, head = h - 0.20;
  g.mat(...W.beam); g.box(w / 2, h - 0.07, 0, w, 0.13, 0.13); g.box(w / 2, 0.045, 0, w, 0.09, 0.12); for (let i = 1; i < n; i++) g.box(i * pw2, h / 2, 0.01, 0.075, h - 0.2, 0.095, { bevel: 0.01 });
  for (let i = 0; i < n; i++) {
    const x0 = i ? i * pw2 + 0.035 : -0.03, x1 = i < n - 1 ? (i + 1) * pw2 - 0.035 : w + 0.03, xm = (x0 + x1) / 2, ww = x1 - x0, k = kind === 'open' && i === n - 1 && n > 2 ? 'lattice' : kind;
    if (k === 'board') { g.mat(...W.wall); const m = 4; for (let j = 0; j < m; j++) g.box(x0 + (j + 0.5) * ww / m, h / 2, (r() - 0.5) * 0.018, ww / m - 0.009, h - 0.2, 0.030, { bevel: 0 }); f.mat(...W.beam); f.box(xm, h * 0.34, 0.024, ww, 0.05, 0.022, { bevel: 0.004 }); f.box(xm, h * 0.80, 0.024, ww, 0.05, 0.022, { bevel: 0.004 }); continue; }
    if (k === 'door' && i === (n >> 1)) { g.mat(...W.dark); g.box(xm, head, 0.01, ww, 0.08, 0.10); if (r() < 0.7) { g.mat('linen', [0.62, 0.66, 0.60], 0.1); const c = 0.45 + 0.3 * r(); g.sheet((u, v) => V3(x0 + ww * c * u, head - 0.03 - v * (head - 0.20), -0.03 + 0.030 * Math.sin(u * 21) * (0.3 + v)), 14, 5, { uvS: [ww * c * 1.6, head], two: true }); } continue; }
    // 下半裙板:凸起的長圓飾
    g.mat(...W.wall); g.box(xm, sill / 2 + 0.04, -0.005, ww, sill - 0.08, 0.026, { bevel: 0 }); g.mat(...W.beam); g.box(xm, sill, 0.005, ww, 0.065, 0.10, { bevel: 0.01 }); f.mat(W.wall[0], W.wall[1].map(v => v * 1.12), 0.08); for (let j = 0; j < 2; j++) f.box(x0 + (j + 0.5) * ww / 2, sill / 2 + 0.05, 0.016, ww / 2 - 0.10, sill - 0.24, 0.030, { bevel: 0.05, axis: 1 }); f.mat(...W.beam); f.box(xm, sill / 2 + 0.04, 0.012, 0.03, sill - 0.1, 0.028, { bevel: 0.004 });
    if (k === 'lattice') {
      g.mat('linen', [0.86, 0.78, 0.60], 0.06); g.quad(V3(x0, sill, -0.02), V3(x1, sill, -0.02), V3(x1, head, -0.02), V3(x0, head, -0.02)); g.quad(V3(x1, sill, -0.024), V3(x0, sill, -0.024), V3(x0, head, -0.024), V3(x1, head, -0.024)); g.mat(...W.beam); g.box(xm, head - 0.01, 0, ww, 0.05, 0.06, { bevel: 0.006 }); f.mat(...W.beam); for (const x of [x0 + 0.014, x1 - 0.014]) f.box(x, (sill + head) / 2, 0.002, 0.03, head - sill, 0.034, { bevel: 0 }); const grid = r() < 0.5, m = grid ? 7 : 9;
      for (let j = 1; j < m; j++) f.box(x0 + j * ww / m, (sill + head) / 2, 0.0, 0.020, head - sill, 0.026, { bevel: 0 }); for (let j = 1; j < (grid ? 7 : 3); j++) f.box(xm, lerp(sill, head, j / (grid ? 7 : 3)), 0.004, ww, 0.020, 0.024, { bevel: 0 });
    } else if (k === 'shade') { g.mat(...W.matDark); const L = (head - sill) * (0.45 + 0.5 * r()); g.sheet((u, v) => V3(x0 + ww * u, head - L * v, 0.05 + 0.02 * Math.sin(v * 3)), 2, 4, { uvS: [ww * 0.5, L * 0.5], two: true }); g.mat(...W.bamboo); stick(g, V3(x0, head - L, 0.06), V3(x1, head - L, 0.06), 0.035, 0.035, 7); }
    else if (r() < 0.55) { const a = 0.6 + r() * 0.7, L = 0.62; g.push(new THREE.Matrix4().makeTranslation(xm, head, 0.05).multiply(new THREE.Matrix4().makeRotationX(-a))); g.mat(...W.wall); g.box(0, -L / 2, 0, ww, L, 0.022, { bevel: 0.004, axis: 1 }); f.push(g.M.clone().premultiply(f.M.clone().invert())); f.mat(...W.beam); for (const q of [-0.05, -L + 0.05]) f.box(0, q, 0.016, ww, 0.05, 0.02, { bevel: 0.004 }); f.pop(); g.pop(); f.mat(...W.bamboo); stick(f, V3(x0 + 0.08, sill + 0.02, 0.06), V3(x0 + 0.08, head - Math.cos(a) * L + 0.02, 0.05 + Math.sin(a) * L), 0.011, 0.011, 5); }
  }
}
// 側牆上的披檐:彎竹條小篷
function eave(g, f, w, h, { out = 0.62, drop = 0.36, tone = ['bamboo', [0.46, 0.37, 0.31], 0.16] } = {}) {
  const P = (u, v, o = 0) => V3(w * u, h + 0.10 + o - drop * (1 - Math.cos(v * 1.45)), 0.02 + out * Math.sin(v * 1.45)); g.mat(...tone); g.sheet((u, v) => P(u, v), 1, 8, { uvS: [w * 0.9, out], thick: 0.022, flip: true }); f.mat(...W.beam); const n = Math.round(w / 0.32); for (let i = 0; i <= n; i++) f.tube(arr(7, j => P(clamp(i / n, 0.01, 0.99), j / 6, 0.022)), 0.013, { seg: 4 }); g.mat(...W.beam); g.beam(P(0, 1), P(1, 1), 0.05, 0.05); g.beam(P(0, 0, 0.02), P(1, 0, 0.02), 0.06, 0.05);
}
// 望柱:柱頭雕成雲頭,外面有圓眼
function mainPost(g, x, y0, y1, z, sg) { g.mat(...W.cap); g.box(x, (y0 + y1) / 2, z, 0.17, y1 - y0, 0.18, { bevel: 0.02 }); g.box(x, y1 + 0.13, z, 0.12, 0.30, 0.25, { bevel: 0.055 }); g.pole(V3(x, y1 + 0.27, z), V3(x, y1 + 0.36, z), 0.055, 0.02, { seg: 6 }); g.mat(...W.nail); g.pole(V3(x + sg * 0.055, y1 + 0.13, z), V3(x + sg * 0.066, y1 + 0.13, z), 0.045, 0.045, { seg: 8 }); g.mat(...W.rope); lash(g, V3(x, y1 - 0.14, z), V3(x, y1 - 0.05, z), 0.115, 2, 0.02, 7); }

// 客船與放桅大船共用的船身:低舷、外挑走道、五間艙室、平頂、首尾弧篷
function galley(c, { L, bays, eaves, load = 0.4, roofMats = 20, foreRoof = true, sternRoof = true, sculls = 0, rails = 2 }) {
  const { st, g, f, r, put, seed } = c, B = L * 0.205, draft = 0.62 + 0.30 * load, fb = 2.12 - draft;
  const H = new Hull({ L, tum: () => 0.95, mid: () => 0.56, rs: 2.0, rb: 2.6, flat: 0.56, half: s => B / 2 * (1 - 0.30 * pw((0.40 - s) / 0.40, 2.4) - 0.50 * pw((s - 0.62) / 0.38, 2.2)), yg: s => fb + 1.22 * pw((0.46 - s) / 0.46, 2.1) + 0.86 * pw((s - 0.46) / 0.54, 2.1), yb: s => -draft + draft * 0.95 * pw((0.28 - s) / 0.28, 1.7) + (draft + fb + 0.22) * pw((s - 0.68) / 0.32, 1.7) });
  const dk = z => H.gy(z) - 0.10 - 0.12 * smooth(0.36, 0.5, Math.abs(z) / L), sh = shell(st, H, { deckY: dk, tint: W.hullRed, seed, strakes: 13, n: 24, deep: -0.22, cap: [0.60, 0.07], capIn: 0.34, headOut: 0.30, drop: 0.12, tr: 0.075, wales: [0.12], trTop: 0.56 });
  const zA = -0.345 * L, zF = 0.325 * L, wx = z => H.gx(z) - 0.20, fy = z => H.gy(z) + 0.04, ry = z => fb + 1.99 + 0.66 * (H.gy(z) - fb);
  const roof = (a, b) => z => 255 - 120 * smooth(a - 0.5, a + 0.7, z) * smooth(b + 0.5, b - 0.7, z);
  g.mat(...W.deck); deck(g, H, -0.495 * L, zA + 0.1, { y: dk, inset: 0.05, ao: sternRoof ? roof(-0.52 * L, 0) : null }); deck(g, H, zF - 0.1, 0.49 * L, { y: dk, inset: 0.05, ao: foreRoof ? roof(0, 0.452 * L) : null });
  // 艙內地板、天花、隔板
  const ao = g.col[3]; g.mat(...W.deck); g.col[3] = 105; g.sheet((u, v) => { const z = lerp(zA, zF, v); return V3(lerp(-1, 1, u) * wx(z), fy(z), z); }, 2, 14, { uvS: [B, zF - zA], flip: true }); g.mat(...W.inside); g.col[3] = 130; g.sheet((u, v) => { const z = lerp(zA, zF, v); return V3(lerp(-1, 1, u) * (wx(z) + 0.04), ry(z) - 0.02, z); }, 2, 14, { uvS: [B, zF - zA] });
  const N = bays[0].length, zp = arr(N + 1, i => lerp(zA, zF, i / N));
  for (let i = 0; i <= N; i++) { const z = zp[i], w = wx(z), end = i === 0 || i === N, y0 = fy(z), h = ry(z) - y0; g.mat(...W.wall); g.col[3] = end ? 255 : 150; for (const [a, b] of [[-w, -0.42], [0.42, w]]) for (let j = 0; j < 5; j++) { const x0 = lerp(a, b, j / 5), x1 = lerp(a, b, (j + 1) / 5); g.box((x0 + x1) / 2, y0 + h / 2, z, x1 - x0 - 0.006, h, 0.028, { bevel: end ? 0.004 : 0, axis: 1 }); } g.box(0, y0 + h - 0.12, z, 0.9, 0.24, 0.03, { bevel: 0 }); g.mat(...W.beam); for (const e of [-1, 1]) g.box(e * 0.43, y0 + h / 2, z, 0.07, h, 0.07, { bevel: 0.008 }); }
  g.col[3] = ao; g.mat(...W.beam); for (const [z, e] of [[zA, -1], [zF, 1]]) g.box(0, (dk(z) + fy(z)) / 2, z + e * 0.03, 2 * wx(z) + 0.1, fy(z) - dk(z) + 0.12, 0.05, { bevel: 0.01 });
  // 側牆與披檐
  for (const [k, sg] of [[0, 1], [1, -1]]) {
    for (let i = 0; i <= N; i++) mainPost(g, sg * (wx(zp[i]) + 0.03), H.gy(zp[i]) - 0.02, ry(zp[i]) + 0.44, zp[i], sg);
    for (let i = 0; i < N; i++) {
      const z0 = sg > 0 ? zp[i + 1] : zp[i], z1 = sg > 0 ? zp[i] : zp[i + 1], a = V3(sg * wx(z0), fy(z0), z0), b = V3(sg * wx(z1), fy(z1), z1), X = V3().subVectors(b, a), w = X.length() - 0.18, h = (ry(z0) - fy(z0) + ry(z1) - fy(z1)) / 2, y = V3(0, ((ry(z0) - fy(z0)) * 0.5 + (ry(z1) - fy(z1)) * 0.5) / h, 0); X.normalize(); const Z = V3().crossVectors(X, UP).normalize(), m = new THREE.Matrix4().makeBasis(X, y, Z).setPosition(a.addScaledVector(X, 0.09));
      g.push(m); f.push(m); bay(g, f, w, h, bays[k][i], r); if (eaves[k][i]) eave(g, f, w, h); g.pop(); f.pop();
      // 艙內擺設(細件,遠了不畫):榻、矮几、箱籠
      if (bays[k][i] === 'open' || bays[k][i] === 'cook') { const zc = (z0 + z1) / 2, y0 = fy(zc), x = sg * (wx(zc) - 0.62); f.col[3] = 170; if (r() < 0.6) { put('sit', x, y0 + 0.25, zc + 0.25, sg * 1.2, null, { inside: true, seat: 0 }); f.mat(...W.wall); f.box(x, y0 + 0.20, zc + 0.5, 0.95, 0.08, 1.7, { bevel: 0.01 }); for (const q of [-0.7, 0.7]) f.box(x, y0 + 0.09, zc + 0.5 + q, 0.85, 0.18, 0.08, { bevel: 0 }); f.mat('linen', [0.42, 0.50, 0.58], 0.15); sheetRoll(f, x, y0 + 0.24, zc + 1.15, 0.8, 0.11); f.mat(...W.mat); f.box(x, y0 + 0.25, zc + 0.4, 0.9, 0.02, 1.5, { bevel: 0 }); } else { for (const e of [-1, 1]) put('sit', x, y0 + 0.095, zc + e * 0.74, e > 0 ? Math.PI : 0, null, { inside: true, seat: 0 }); table(f, x, y0, zc, r); f.mat(...W.straw); for (const q of [-0.72, 0.72]) f.lathe([[0.19, 0], [0.20, 0.05], [0.18, 0.09], [0.01, 0.095]], { seg: 10, x, y: y0, z: zc + q }); } f.mat('timber', [0.95, 0.52, 0.36], 0.12); f.box(x + sg * 0.1, y0 + 0.17, zc - 1.05, 0.5, 0.34, 0.66, { bevel: 0.012 }); f.mat(...W.dark); f.box(x + sg * 0.1, y0 + 0.35, zc - 1.05, 0.53, 0.035, 0.69, { bevel: 0.008 }); jar(f, x - sg * 0.35, y0, zc - 1.25, 0.13); { const zq = sg > 0 ? z0 : z1, d = Math.sign(zc - zq); const T2 = [[0.95, 0.90, 0.80], [0.42, 0.50, 0.60], [0.70, 0.52, 0.42]][r() * 3 | 0], q0 = ry(zq) - 0.42; f.mat('linen', T2, 0.06); f.sheet((u, v) => V3(sg * (0.62 + 0.62 * u + 0.03 * Math.sin(v * 5)), q0 - v * 0.95, zq + d * (0.06 + 0.028 * Math.sin(u * 17 + v))), 9, 4, { uvS: [0.7, 1], two: true }); } f.col[3] = ao; }
    }
    const pr = arr(19, i => lerp(zA - 0.15, zF + 0.15, i / 18)); g.mat(...W.cap); bar(g, pr.map(z => V3(sg * (wx(z) + 0.02), ry(z) + 0.05, z)), 0.15, 0.13, { bevel: 0.02 }); for (let q = 0; q < rails; q++) bar(g, pr.map(z => V3(sg * (wx(z) + 0.03), ry(z) + 0.24 + q * 0.20, z)), 0.055, 0.07, { bevel: 0.012 });
  }
  // 平頂:微拱,疊鋪蓆片
  const R = (x, z, o = 0) => V3(x, ry(z) + 0.10 + o + 0.20 * (1 - pw(Math.abs(x) / wx(z), 2)), z), RF = (s, t) => { const z = lerp(zA - 0.12, zF + 0.12, s); return R(lerp(1, -1, t) * (wx(z) - 0.06), z); }; g.mat(W.mat[0], [0.42, 0.35, 0.30], 0.05); g.sheet((u, v) => RF(u, v), 12, 6, { uvS: [(zF - zA) * 0.5, 2.6], flip: true });
  const nz = Math.max(1, Math.round(roofMats / 2)); if (roofMats) for (let i = 0; i < nz; i++) for (const e of [-1, 1]) { const kk = 0.34 + r() * 0.56, w = (zF - zA) / nz * (1.06 + 0.1 * r()), zc = lerp(zA, zF, (i + 0.5) / nz) + (r() - 0.5) * 0.2, a = (r() - 0.5) * 0.10, lift = 0.03 + 0.022 * ((i + (e > 0 ? 1 : 0)) & 1), W2 = wx(zc) * 1.03; g.mat('mat', [0.88 * kk, 0.68 * kk, 0.53 * kk], 0.06); g.sheet((u, v) => { const x = e * (W2 - 0.12) * (1 - u) - e * 0.10 * u, z = zc + (v - 0.5) * w + a * x; return R(clamp(x, -wx(z) + 0.08, wx(z) - 0.08), z, lift + 0.010 * Math.sin(z * 4 + x * 3)); }, 5, 3, { uvS: [W2 * 0.55, w * 0.55], thick: 0.014, flip: e > 0 ? false : true }); }
  // 首尾弧篷
  const xf = wx(zF), xa = wx(zA), z2 = 0.452 * L, z3 = -0.485 * L; let FF = null, FS = null;
  if (foreRoof) { FF = vaultF(zF - 0.1, z2, z => lerp(xf + 0.12, xf * 0.86, smooth(zF, z2, z)), z => ry(zF) + 0.02 + 0.12 * smooth(zF, z2, z), () => 0.74); matRoof(st, FF, { len: z2 - zF + 0.1, arc: xf * 2.5, tone: W.matDark, nv: 10, endH: 0.17, patch: 1 }); g.mat(...W.cap); for (const e of [-1, 1]) { const x = e * (xf * 0.86 - 0.12), z = z2 - 0.14; g.beam(V3(x, dk(z) - 0.05, z), V3(x, ry(zF) + 0.40, z), 0.11, 0.11, { bevel: 0.015 }); g.beam(V3(x, ry(zF) + 0.06, z), V3(e * (xf - 0.02), ry(zF) + 0.05, zF), 0.07, 0.10); } }
  if (sternRoof) { FS = vaultF(z3, zA + 0.1, z => xa + 0.10 + 0.10 * smooth(zA, z3, z), z => ry(zA) + 0.02 + 0.22 * smooth(zA, z3, z), () => 0.80); matRoof(st, FS, { len: zA + 0.1 - z3, arc: xa * 2.5, tone: W.matDark, nv: 10, endH: 0.21, endW: 0.08, patch: 1 }); g.mat(...W.cap); for (const e of [-1, 1]) for (const z of [z3 + 0.18]) { const x = e * (H.gx(z) - 0.06); g.beam(V3(x, dk(z), z), V3(x, FS(0.05, 0.5).y - 0.80 + archY(xa + 0.2, 0.80, x) - 0.06, z), 0.12, 0.12, { bevel: 0.015 }); g.beam(V3(x, ry(zA) + 0.05, z), V3(e * xa, ry(zA) - 0.02, zA), 0.07, 0.10); for (const k of [0.45, 0.85]) g.beam(V3(e * H.gx(z), H.gy(z) + k, z), V3(e * (wx(zA) + 0.02), H.gy(zA) + k, zA), 0.05, 0.06); } g.mat(...W.beam); for (const k of [0.40, 0.72]) g.beam(V3(-H.gx(z3) + 0.05, H.gy(z3) + k, z3 + 0.18), V3(H.gx(z3) - 0.05, H.gy(z3) + k, z3 + 0.18), 0.05, 0.06); }
  const sb = headBeam(g, H, -L / 2 + 0.16, { over: 0.34 }), bb = headBeam(g, H, L / 2 - 0.16, { over: 0.46 });
  // 舵
  const rz = sh.zt - 0.62, rud = new Geo(seed * 5 + 2); rudder(rud, f, { len: 2.5, top: 0.72 - 0.25 * load, deckY: dk(rz), tiller: sculls ? 0 : 1.9, tint: W.hullRed }); c.parts.push({ name: 'rudder', geo: rud }); c.rudder = V3(0, 0, rz); g.mat(...W.beam); for (const e of [-1, 1]) g.beam(V3(-H.gx(rz) + 0.1, dk(rz) - 0.16, rz + e * 0.24), V3(H.gx(rz) - 0.1, dk(rz) - 0.16, rz + e * 0.24), 0.16, 0.18);
  for (const e of [-1, 1]) bollard(g, e * H.gx(0.462 * L) * 0.66, dk(0.462 * L), 0.462 * L);
  return { H, draft, fb, zA, zF, zp, wx, fy, ry, dk, R, FF, FS, sb, bb, rz, sh, B };
}
const sheetRoll = (g, x, y, z, w, r) => { g.pole(V3(x - w / 2, y + r, z), V3(x + w / 2, y + r, z), r, r * 0.95, { seg: 9 }); };
// 陶罈,口上紮布
export function jar(g, x, y, z, r = 0.14, tint = [0.42, 0.33, 0.27]) { g.mat('plaster', tint, 0.08); g.lathe([[r * 0.62, 0], [r * 0.95, r * 0.8], [r, r * 1.35], [r * 0.72, r * 2.0], [r * 0.52, r * 2.12], [r * 0.60, r * 2.25]], { seg: 12, x, y, z }); g.mat('linen', [0.75, 0.42, 0.32], 0.1); g.lathe([[r * 0.66, r * 2.14], [r * 0.62, r * 2.28], [0.01, r * 2.42]], { seg: 10, x, y, z }); return g; }
// 矮几,上頭幾只碗
export function table(g, x, y, z, r, { w = 0.62, l = 0.9, h = 0.34 } = {}) { g.mat(...W.wall); g.box(x, y + h, z, w, 0.04, l, { bevel: 0.008 }); for (const a of [-1, 1]) for (const b of [-1, 1]) g.box(x + a * (w / 2 - 0.06), y + h / 2, z + b * (l / 2 - 0.07), 0.045, h, 0.045, { bevel: 0 }); for (let i = 0; i < 3; i++) bowl(g, x + (r() - 0.5) * w * 0.6, y + h + 0.02, z + (i - 1) * 0.24); }
export function bowl(g, x, y, z, r = 0.062) { g.mat('plaster', [0.92, 0.95, 0.88], 0.06); g.lathe([[r * 0.45, 0], [r * 0.5, 0.012], [r * 0.9, r * 0.6], [r, r * 0.95]], { seg: 9, x, y, z }); g.lathe([[0.004, 0.02], [r * 0.8, r * 0.6], [r, r * 0.95]], { seg: 9, x, y, z, inner: true }); }

// mast 'up'(背縴) | 'down' | 'none'
export function passengerShip({ seed = 1, load = 0.4, mast = 'down', sculls = 0 } = {}) {
  const c = context(seed, 2), { st, g, f, r, put } = c, L = 25 + r() * 2.6, kinds = ['open', 'lattice', 'board', 'open', 'board', 'lattice', 'shade'], pick = () => kinds[r() * kinds.length | 0];
  const bays = [[pick(), 'open', 'door', 'lattice', 'board'], ['board', pick(), 'open', 'door', 'lattice']], eaves = [[r() < 0.6, true, true, true, r() < 0.5], [r() < 0.6, true, r() < 0.7, true, false]];
  const G = galley(c, { L, bays, eaves, load, sculls, sternRoof: !sculls, roofMats: 18 }), { H, zA, zF, zp, wx, fy, ry, dk, R, rz } = G;
  // 桅
  const mz = 0.10 * L, mh = 0.42 * L, my = R(1.05, mz).y + 0.14; let tow = null; if (mast !== 'none') {
    const up = mast === 'up', a = up ? 0.03 : 1.545, M = tilt(V3(0, my, mz), a); g.mat(...W.beam); for (const e of [-1, 1]) g.box(e * 1.05, my - 0.08, mz, 0.26, 0.36, 0.30, { bevel: 0.03 }); g.push(M); f.push(M); const q = bipod(g, f, { h: mh, half: 1.05, r: 0.092 }); g.pop(); f.pop(); const top = V3(0, q.stay, 0.04).applyMatrix4(M); tow = V3(0, q.tow, 0.1).applyMatrix4(M);
    if (up) stays(c, top, [1, -1].flatMap(e => [...arr(3, i => { const z = lerp(0.18, 0.31, i / 2) * L; return V3(e * wx(z), ry(z) + 0.12, z); }), ...arr(8, i => { const z = lerp(0.03, -0.335, i / 7) * L; return V3(e * (wx(z) + 0.02), ry(z) + 0.12, z); })]));
    else { g.mat(...W.rope); for (let i = 0; i < 6; i++) { const z = lerp(mz - 1, mz - mh + 1.2, r()), y = my + 0.14 + (mz - z) * Math.cos(a), x = (r() - 0.5) * 0.5, e = i % 2 ? 1 : -1; hang(g, V3(x, y, z), V3(x + e * (0.3 + r() * 0.5), y - 0.10, z - 0.8 - r()), 0.10, 0.017, 6); } coil(g, V3(0.2, R(0.2, mz - 2.4).y + 0.22, mz - 2.4), 0.30, 4, 0.02); g.mat(...W.beam); for (const z of [mz - mh * 0.45, mz - mh * 0.86]) g.box(0, R(0, z).y + 0.10, z, 1.1, 0.16, 0.12, { bevel: 0.02 }); }
  }
  // 艙頂:簍、蓑衣、蓆棚、晾板、繩、絞盤
  const top = (x, z) => R(x, z, 0.05); { const z = 0.265 * L; g.at(0, top(0, z).y - 0.02, z); windlass(g, f, 1.5); g.pop(); }
  for (let i = 0; i < 3; i++) { const p = top(1.25 + 0.2 * r(), [-0.045, -0.085, -0.185][i] * L); cape(g, p.x, p.y - 0.03, p.z, { r: 0.40 + r() * 0.06, h: 0.5 }); } for (let i = 0; i < 4; i++) { const p = top(-1.2 - 0.25 * (i & 1), (0.19 - i * 0.036) * L); basket(g, p.x, p.y - 0.02, p.z, { r: 0.26 + r() * 0.08, h: 0.34 + r() * 0.12, lid: r() < 0.6 }); }
  for (let i = 0; i < 4; i++) { const p = top(1.5, (0.215 - i * 0.034) * L); g.at(p.x, p.y + 0.16, p.z, 1.57 + (r() - 0.5) * 0.3); g.rot(0.35 + r() * 0.12, 0, 0); g.mat(...W.grey); g.box(0, 0, 0, 0.62, 0.035, 1.05, { bevel: 0.006 }); g.box(0, 0.03, 0.3, 0.62, 0.03, 0.06, { bevel: 0.004 }); g.pop(); }
  { const z0 = -0.30 * L, z1 = -0.235 * L, F = vaultF(z0, z1, () => 0.72, z => top(0.4, z).y - 0.05, () => 0.86); matRoof(st, F, { len: z1 - z0, arc: 2.6, n: 2, nv: 9, ribs: 0.5, laths: [0.2, 0.5, 0.8], ends: [true, true], endW: 0.04, endH: 0.06, patch: 0 }); g.mat(...W.straw); g.box(0, top(0, (z0 + z1) / 2).y + 0.02, (z0 + z1) / 2, 1.2, 0.10, 1.4, { bevel: 0.04 }); }
  matRoll(g, top(-0.9, -0.10 * L).add(V3(0, 0.10, 0)), top(-1.0, -0.17 * L).add(V3(0, 0.10, 0)), 0.11); matRoll(g, top(-1.15, -0.105 * L).add(V3(0, 0.10, 0)), top(-1.25, -0.165 * L).add(V3(0, 0.10, 0)), 0.10); g.mat(...W.ropeOld); if (G.FF) coil(g, G.FF(0.5, 0.5).add(V3(0, 0.06, 0)), 0.46, 5, 0.022); if (G.FS) coil(g, G.FS(0.4, 0.45).add(V3(0, 0.07, 0)), 0.42, 5, 0.022, { up: V3(0.08, 1, 0).normalize() });
  // 梯:走道上艙頂
  { const z = zp[3] - 0.5, x = -(wx(z) + 0.40), y0 = H.gy(z) + 0.05, y1 = ry(z) + 0.75; g.mat(...W.cap); for (const e of [-1, 1]) g.beam(V3(x, y0, z + e * 0.19), V3(x + 0.34, y1, z + e * 0.17), 0.045, 0.07); for (let i = 1; i < 9; i++) { const k = i / 9; stick(g, V3(x + 0.34 * k, lerp(y0, y1, k), z - 0.18), V3(x + 0.34 * k, lerp(y0, y1, k), z + 0.18), 0.018, 0.018, 5); } }
  // 首尾甲板
  { const z = 0.405 * L; if (sculls < 2) coil(g.mat(...W.rope), V3(0.5, dk(z) + 0.012, z), 0.32, 5, 0.021, { up: slopeUp(dk, z) }); tub(g, -0.8, dk(z), z - 0.4, { water: true, r: 0.24 }); const s = -0.405 * L; stove(g, -0.85, dk(s), s); basket(g, 0.95, dk(s), s - 0.2, { r: 0.24, h: 0.3, lid: false }); } g.mat(...W.bamboo); for (let i = 0; i < 2; i++) g.tube(arr(5, j => { const z = lerp(-0.22, 0.02, j / 4) * L; return V3(H.gx(z) + 0.02 + 0.05 * i, H.gy(z) + 0.10, z); }), 0.021, { seg: 5 });
  // 站位
  for (const [k, sg] of [[0, 1], [1, -1]]) bays[k].forEach((b, i) => { const z = (zp[i] + zp[i + 1]) / 2; if (b === 'open') { put('look', sg * (wx(z) - 0.30), fy(z), z - 0.8, sg * 1.57, null, { inside: true }); } });
  // 走道上的人站在沒有撐窗的那幾間外面
  const walk = (kind, e, i, d, yaw) => { const z = (zp[i] + zp[i + 1]) / 2 + d; put(kind, e * (H.gx(z) + 0.04), H.gy(z) + 0.05, z, yaw, null, { side: e }); }; walk('stand', 1, 3, -0.8, 1.57); walk('pole', 1, 4, 0.3, Math.PI); walk('pole', 1, 3, 0.9, Math.PI); walk('pole', -1, 4, 0, Math.PI); walk('pole', -1, 0, 0, Math.PI);
  { const a = top(0.3, 0.02 * L), b = top(-0.4, 0.22 * L), d = top(0.9, -0.24 * L); put('stand', a.x, a.y, a.z, 0.3).put('sit', b.x, b.y, b.z, -0.5, null, { seat: 0 }).put('stand', d.x, d.y, d.z, 1.2); } put('look', 0.4, dk(0.43 * L), 0.43 * L, 0.2).put('stand', -0.5, dk(0.37 * L), 0.37 * L, -0.3).put('cook', -0.25, dk(-0.405 * L), -0.405 * L, -1.57); if (!sculls) put('helm', 0.3, dk(rz + 1.7), rz + 1.7, 0);
  if (sculls) { addScull(c, 'scull0', G.sb, Math.PI, dk, { out: 6.4 }); if (sculls > 1) addScull(c, 'scull1', G.bb, 0, dk, { out: 6.4, near: 1.45, men: 6 }); }
  return done(c, H, { draft: G.draft, tow, rudder: c.rudder, moor: [V3(0.6, dk(0.462 * L) + 0.3, 0.462 * L), V3(-H.gx(-0.44 * L), H.gy(-0.44 * L), -0.44 * L)] });
}

// ── 虹橋下放桅的大船 ──
// 桅是獨立零件 'mast',桅索由 Vessel 的 Rigging 依桅角即時算鬆緊;angle 0 直立 → 1.5 放平,預設放倒到一半
export function dramaShip({ seed = 7, load = 0.45, angle = 0.86 } = {}) {
  const c = context(seed, 3), { st, g, f, r, put } = c, L = 25.6, bays = [['board', 'open', 'shade', 'board', 'open'], ['open', 'board', 'open', 'shade', 'board']], eaves = [[false, true, true, false, true], [true, false, true, true, false]];
  const G = galley(c, { L, bays, eaves, load, roofMats: 20, foreRoof: false, sternRoof: false, rails: 1 }), { H, zA, zF, zp, wx, fy, ry, dk, R, rz } = G, top = (x, z, o = 0.05) => R(x, z, o);
  // 首尾只留弧樑與一截蓆篷,人站得開
  const FF = vaultF(zF - 0.1, 0.392 * L, z => wx(zF) + 0.08, z => ry(zF) + 0.02, () => 0.66); matRoof(st, FF, { len: 0.067 * L + 0.1, arc: wx(zF) * 2.45, tone: W.matDark, n: 1, nv: 10, endH: 0.20, endW: 0.08, patch: 1 }); const FS = vaultF(-0.43 * L, zA + 0.1, z => wx(zA) + 0.12, z => ry(zA) + 0.02 + 0.14 * smooth(zA, -0.43 * L, z), () => 0.72); matRoof(st, FS, { len: 0.085 * L + 0.1, arc: wx(zA) * 2.45, tone: W.matDark, n: 2, nv: 10, endH: 0.21, endW: 0.08, patch: 1 });
  g.mat(...W.cap); for (const [z, y, x] of [[0.388 * L, ry(zF), wx(zF) * 0.92], [-0.426 * L, ry(zA) + 0.12, wx(zA) * 0.96]]) for (const e of [-1, 1]) g.beam(V3(e * x, dk(z), z), V3(e * x, y + 0.26, z), 0.12, 0.12, { bevel: 0.015 });
  // 桅:座在艙頂的桅夾裡
  const mz = 0.045 * L, half = 1.10, my = R(half, mz).y + 0.42, mh = 11.2, geo = new Geo(seed * 11 + 4), q = bipod(geo, geo, { h: mh, half, r: 0.105 }); c.parts.push({ name: 'mast', geo }); g.mat(...W.beam); for (const e of [-1, 1]) for (const k of [-0.17, 0.17]) g.box(e * half + k, my - 0.12, mz, 0.075, 0.95, 0.32, { bevel: 0.02 }); g.beam(V3(-half - 0.45, my - 0.44, mz), V3(half + 0.45, my - 0.44, mz), 0.36, 0.20, { bevel: 0.03 });
  const st0 = V3(0, q.stay, 0.04), E = (z, e) => V3(e * (wx(z) + 0.03), ry(z) + 0.14, z), ropes = [], add = (a, b, k = 1.015, o = {}) => ropes.push({ a, b, len: 0, k, r: 0.019, floor: R(0, a.z).y - 0.02, ...o });
  for (const e of [1, -1]) { for (let i = 0; i < 4; i++) add(E(lerp(0.13, 0.315, i / 3) * L, e), st0.clone().add(V3(0, -0.10 * i, 0))); for (let i = 0; i < 7; i++) add(E(lerp(0.0, -0.335, i / 6) * L, e), st0.clone().add(V3(0, 0.06 - 0.09 * i, 0)), 1.012 + 0.006 * (i % 3)); }
  // 兩條牽桅的大繩:一條往船頭給人拉著,一條在船尾接應
  const hz = mz + 4.2; add(V3(-0.35, top(0, hz).y + 1.02, hz), V3(0, q.tow, 0.1), 0, { r: 0.024, keep: true }); add(V3(0.35, top(0, hz - 0.3).y + 0.98, hz - 0.3), V3(0, q.tow - 0.4, 0.1), 0, { r: 0.022, keep: true }); add(V3(0.5, top(0.5, zA + 1).y + 0.2, zA + 1), V3(0, q.tow - 0.2, -0.05), 1.0, { r: 0.021 });
  const up0 = tilt(V3(0, my, mz), 0.02); for (const p of ropes) if (p.k) p.len = p.a.distanceTo(p.b.clone().applyMatrix4(up0)) * p.k;
  // 船旁綁的浮木:竹束
  for (const e of [1, -1]) { const zs = [-0.29, 0.02, 0.27]; for (let k = 0; k < 2; k++) { const z0 = zs[k] * L + 0.1, z1 = zs[k + 1] * L - 0.1, x = z => e * (H.xAt(H.s(z), 0.12) + 0.26); g.mat('bamboo', [0.92, 0.78, 0.60], 0.10); const P = arr(9, i => { const z = lerp(z0, z1, i / 8); return V3(x(z), 0.13 + 0.02 * Math.sin(z), z); }); loft(g, P.map((p, i) => { const q2 = 0.24 * (i === 0 || i === 8 ? 0.8 : 1); return arr(12, j => { const a = j / 12 * TAU, w = q2 * (1 + 0.05 * Math.sin(a * 6)); return V3(p.x + Math.cos(a) * w * 0.9, p.y + Math.sin(a) * w, p.z); }); }), { cap: true }); g.mat(...W.rope); for (const t of [0.12, 0.5, 0.88]) { const z = lerp(z0, z1, t), p = V3(x(z), 0.13, z); lash(g, V3(p.x, p.y, z - 0.07), V3(p.x, p.y, z + 0.07), 0.245, 3, 0.022, 11); hang(g, V3(p.x + e * 0.02, 0.36, z), V3(e * (H.gx(z) + 0.27), H.gy(z) + 0.02, z + 0.1), 0.02, 0.02, 3); } } }
  // 船頭:大絞盤、粗頭樑繞纜、繩堆;艙頂的繩堆與捲蓆
  { const z = 0.435 * L; g.at(0, dk(z), z); windlass(g, f, Math.min(2.4, H.gx(z) * 1.35), { r: 0.17, spokes: 3, wound: 0.8 }); g.pop(); g.mat(...W.rope); const y = H.gy(L / 2 - 0.16) + 0.12; for (const e of [-1, 1]) lash(g, V3(e * 0.62, y, L / 2 - 0.16), V3(e * 0.95, y, L / 2 - 0.16), 0.165, 6, 0.024, 9); coil(g, V3(-0.6, dk(0.40 * L) + 0.012, 0.40 * L), 0.38, 6, 0.024, { up: slopeUp(dk, 0.40 * L) }); }
  g.mat(...W.ropeOld); for (const [x, z, q2] of [[0.7, mz - 1.3, 0.42], [-0.8, mz - 2.0, 0.36], [-0.5, mz + 1.5, 0.46]]) coil(g, top(x, z), q2, 6, 0.022); g.mat(...W.rope); for (let i = 0; i < 7; i++) { const z = lerp(mz + 3, zA + 1.5, i / 6), e = i % 2 ? 1 : -1, P = arr(12, j => { const t = j / 11, zz = z - 1.6 * t + 0.35 * Math.sin(t * 6 + i), x = e * (0.3 + 1.3 * Math.sin(t * 2.6 + i)); return top(clamp(x, -wx(zz) + 0.1, wx(zz) - 0.1), zz, 0.075); }); cord(g, P, 0.018, { seg: 4 }); }
  matRoll(g, top(1.5, zA + 1.2).add(V3(0, 0.10, 0)), top(1.45, zA + 3.0).add(V3(0, 0.10, 0)), 0.12); { const p = top(-1.4, zA + 2.0); cape(g, p.x, p.y - 0.03, p.z, { r: 0.40, h: 0.5 }); const b = top(-1.35, zF - 1.0); basket(g, b.x, b.y - 0.02, b.z, { r: 0.28, h: 0.38 }); }
  // 垂過船側的繩
  for (const e of [1, -1]) for (let i = 0; i < 6; i++) { const z = lerp(-0.26, 0.24, (i + 0.4 * r()) / 6) * L, p = E(z, e); p.x += e * 0.07; const w = 0.5 + r() * 0.9; hang(g, p, V3(p.x + e * 0.02, p.y - 0.02, z - w), 0.35 + r() * 0.5, 0.017, 8); }
  { const s = -0.44 * L; stove(g, -0.8, dk(s), s); tub(g, 0.95, dk(s), s, { water: true, r: 0.24 }); }
  // 站位:船頭撐篙、舷邊用力、艙頂指揮、船尾接桅、窗裡看熱鬧的婦孺
  for (const [x, z, yaw] of [[-0.75, 0.47, -0.5], [0.70, 0.468, 0.6], [0.1, 0.455, 0.1]]) put('pole', x, dk(z * L), z * L, yaw, 'bow'); for (const [e, z] of [[1, 0.36], [1, 0.155], [1, 0.09], [-1, 0.36], [-1, 0.26], [-1, 0.12], [1, -0.28], [-1, -0.144]]) put('pole', e * (H.gx(z * L) + 0.05), H.gy(z * L) + 0.05, z * L, e * 0.5, 'side', { side: e }); put('haul', H.gx(-0.01 * L) + 0.05, H.gy(-0.01 * L) + 0.05, -0.01 * L, 0.2);
  for (const [x, z, k, yaw, grp] of [[-0.35, hz + 0.25, 'haul', Math.PI, 'fore'], [-0.42, hz + 1.05, 'haul', Math.PI, 'fore'], [0.35, hz - 0.1, 'haul', Math.PI, 'fore'], [0.45, hz + 0.8, 'haul', Math.PI, 'fore'], [-0.9, zF - 0.5, 'shout', 0.2, null], [0.8, zF - 0.4, 'shout', -0.3, null], [1.5, mz + 1.2, 'look', 0.8, null], [-1.5, mz + 0.4, 'stand', -0.4, null], [0.4, mz - 4.6, 'catch', 0, 'aft'], [-0.5, mz - 5.2, 'catch', 0.1, 'aft'], [0.1, mz - 6.2, 'catch', 0, 'aft'], [-1.1, mz - 7.0, 'haul', 0.2, 'aft'], [1.2, mz - 6.6, 'haul', -0.2, 'aft'], [0.7, zA + 0.7, 'stand', 0.1, null]]) { const p = top(x, z, 0.055); put(k, x, p.y, z, yaw, grp); }
  for (const [k, sg] of [[0, 1], [1, -1]]) bays[k].forEach((b, i) => { if (b !== 'open') return; const z = (zp[i] + zp[i + 1]) / 2; put('look', sg * (wx(z) - 0.30), fy(z), z - 0.9, sg * 1.4, null, { inside: true }); put('look', sg * (wx(z) - 0.32), fy(z), z + 0.1, sg * 1.7, null, { inside: true, child: true }); }); put('helm', 0.3, dk(rz + 1.7), rz + 1.7, 0);
  return done(c, H, { draft: G.draft, tow: null, rudder: c.rudder, ropes, mast: { pivot: V3(0, my, mz), angle, h: mh }, moor: [V3(0.6, dk(0.462 * L) + 0.3, 0.462 * L), V3(-H.gx(-0.44 * L), H.gy(-0.44 * L), -0.44 * L)] });
}

// ── 小船 ──
// 晾著的布:一段路徑 path(v 公尺) → { p, n } 往下垂,z0、z1 是兩邊
export function washing(g, path, z0, z1, h, tint) { const w = Math.abs(z1 - z0), a = g.r() * 6, m = Math.round(4 + w * 7); g.mat('linen', tint, 0.06); g.sheet((u, v) => { const d = v * h * (0.95 + 0.07 * Math.sin(u * 5 + a)), { p, n, free } = path(lerp(z0, z1, u + 0.03 * Math.sin(v * 3 + a) * v), d); return p.addScaledVector(n, (0.030 * Math.sin(u * w * 19 + a) + 0.016 * Math.sin(u * w * 41)) * (0.15 + 0.85 * free) + 0.02); }, m, 5, { uvS: [w, h], two: true }); }
// 拱篷小船:漁家、渡客。scull:船尾一支小櫓
export function smallBoat({ seed = 1, load = 0.4, laundry = true, scull = false, tone = null } = {}) {
  const c = context(seed, 4), { st, g, f, r, put } = c, L = 9.6 + r() * 2, B = L * 0.242, draft = 0.28 + 0.12 * load, fb = 0.98 - draft;
  const H = new Hull({ L, tum: () => 0.98, mid: () => 0.62, rs: 0.95, rb: 1.25, flat: 0.62, p: 0.84, half: s => B / 2 * (1 - 0.34 * pw((0.42 - s) / 0.42, 2.2) - 0.44 * pw((s - 0.56) / 0.44, 2.1)), yg: s => fb + 0.50 * pw((0.46 - s) / 0.46, 2) + 0.62 * pw((s - 0.46) / 0.54, 2), yb: s => -draft + (draft + 0.24) * pw((0.30 - s) / 0.30, 1.6) + (draft + fb + 0.22) * pw((s - 0.66) / 0.34, 1.6) });
  const sh = shell(st, H, { seed, strakes: 7, n: 11, nailStep: 0.42, k: 0.55, tr: 0.10, wing: 0.40, drop: 0.14, cap: [0.16, 0.05], capIn: 0.07, head: 0, wales: [0.05], deep: -0.2, trTop: 0.72 }), dk = z => H.gy(z) - 0.12 - 0.05 * smooth(0.3, 0.5, Math.abs(z) / L), z0 = -0.20 * L, z1 = 0.20 * L, fl = Math.max(0.14, fb - 0.42);
  g.mat(...W.deck); deck(g, H, z1, 0.485 * L, { y: dk, w: 0.29, inset: 0.05, ao: z => 255 - 90 * smooth(z1 + 0.9, z1, z) }); deck(g, H, -0.485 * L, z0, { y: dk, w: 0.29, inset: 0.05, ao: z => 255 - 90 * smooth(z0 - 0.6, z0, z) }); deck(g, H, z0, z1, { y: () => fl, w: 0.40, inset: 0.05, ao: () => 125 }); g.mat(...W.dark); for (const [z, e] of [[z0, 1], [z1, -1]]) g.box(0, (dk(z) + fl) / 2 - 0.02, z, 2 * H.gx(z) - 0.12, dk(z) - fl + 0.02, 0.03, { bevel: 0 });
  // 艙側內壁
  g.mat(...W.inside); const ao = g.col[3]; g.col[3] = 170; for (const e of [1, -1]) g.sheet((u, v) => { const z = lerp(z0, z1, u), y = lerp(H.gy(z) - 0.10, fl - 0.05, v); return V3(e * (H.gx(z) - 0.05), y, z); }, 6, 1, { uvS: [z1 - z0, 0.5], flip: e > 0 }); g.col[3] = ao;
  const hv = 1.30, F = vaultF(z0 - 0.15, z1 + 0.35, z => H.gx(z) + 0.04, z => H.gy(z) + 0.02, z => hv + 0.10 * smooth(0, z1, Math.abs(z))); matRoof(st, F, { len: z1 - z0 + 0.5, arc: 3.9, tone: tone ?? (r() < 0.5 ? W.mat : W.matDark), t0: 0.10, t1: 0.90, nv: 12, bow: 12, ribs: 0.7, laths: [0.12, 0.32, 0.5, 0.68, 0.88], endH: 0.11, endW: 0.05, patch: 1 });
  g.mat(...W.beam); for (const z of [z0 - 0.08, (z0 + z1) / 2, z1 + 0.28]) for (const e of [-1, 1]) { const p = F((z - z0 + 0.15) / (z1 - z0 + 0.5), e > 0 ? 0.13 : 0.87); g.beam(V3(e * (H.gx(z) - 0.02), H.gy(z) - 0.1, z), V3(p.x, p.y, z), 0.055, 0.055); }
  // 首尾橫樑與繞繩的小樁
  for (const e of [-1, 1]) { const z = e * (L / 2 - 0.12), y = H.gy(z) + 0.05, x = H.gx(z) + 0.10; g.mat(...W.cap); g.beam(V3(-x, y, z), V3(x, y, z), 0.12, 0.10, { bevel: 0.02 }); g.mat(...W.beam); for (const q of [-0.6, 0, 0.6]) stick(g, V3(q * x, y, z), V3(q * x, y + 0.17, z), 0.026, 0.022, 6); g.mat(...W.rope); cord(g, arr(13, i => V3(lerp(-0.72, 0.72, i / 12) * x, y + 0.085 + 0.02 * Math.sin(i * 2.1), z + 0.035 * Math.sin(i * 1.9))), 0.015, { seg: 4 }); }
  // 晾衣
  if (laundry) { // 搭在篷面上,過了篷腳就自由下垂
    const side = r() < 0.5 ? 1 : -1, tints = [[1.0, 0.95, 0.86], [0.52, 0.56, 0.60], [0.95, 0.88, 0.74], [0.62, 0.48, 0.38], [0.86, 0.86, 0.80]], at = (z, t) => F((z - z0 + 0.15) / (z1 - z0 + 0.5), side > 0 ? t : 1 - t), tb = 0.10;
    const path = (z, d) => { const t = 0.30 - d / 3.9, p = at(z, Math.max(tb, t)), q = at(z, Math.max(tb, t) - 0.02), n = V3().subVectors(q, p).cross(V3(0, 0, side)).normalize().negate(); if (n.x * side < 0) n.negate(); const over = Math.max(0, tb - t) * 3.9; p.addScaledVector(n, 0.055); p.y -= over; return { p, n: over > 0 ? V3(side, 0, 0) : n, free: clamp(over / 0.3) }; };
    let z = z0 + 0.15; for (let i = 0; i < 6 && z < z1 - 0.3; i++) { const w = 0.40 + r() * 0.5; washing(g, path, z, z + w, 0.95 + r() * 0.55, tints[(i + seed) % 5]); z += w + 0.05 + r() * 0.12; } }
  // 舵、竹竿、灶與家什
  const rz = sh.zt - 0.30, rud = new Geo(seed * 5 + 2); if (!scull) { rud.push(new THREE.Matrix4().makeScale(0.5, 0.5, 0.5)); const f2 = new Geo(1); f2.push(rud.M.clone()); rudder(rud, f2, { top: 0.55, deckY: 2 * dk(rz) - 0.2, len: 2.3, tiller: 2.4, nb: 3 }); rud.pop(); c.parts.push({ name: 'rudder', geo: rud }); c.rudder = V3(0, 0, rz); }
  g.mat(...W.bamboo); stick(g, V3(-H.gx(z1) + 0.12, dk(z1) - 0.05, z1 + 0.5), V3(-H.gx(z1) - 0.05, dk(z1) + 3.6, z1 + 1.15), 0.034, 0.014, 6); g.tube(arr(5, i => { const z = lerp(-0.34, 0.12, i / 4) * L; return V3(H.gx(z) + 0.05, H.gy(z) + 0.07, z); }), 0.02, { seg: 5 });
  { const z = z0 - 0.75; stove(g, -0.42, dk(z), z); tub(g, 0.45, dk(z), z - 0.1, { r: 0.20, h: 0.26, water: true }); const q = z1 + 0.9; basket(g, 0.5, dk(q), q, { r: 0.22, h: 0.26, lid: r() < 0.5, seg: 11 }); coil(g.mat(...W.rope), V3(-0.35, dk(q + 0.7) + 0.01, q + 0.7), 0.24, 3, 0.016, { m: 11, up: slopeUp(dk, q + 0.7) }); g.mat(...W.mat); g.box(0.1, fl + 0.02, 0.1 * L, 1.1, 0.02, 1.5, { bevel: 0 }); g.mat('linen', [0.48, 0.52, 0.56], 0.1); sheetRoll(g, 0.1, fl + 0.03, 0.1 * L + 0.75, 0.9, 0.10); sack(g, -0.5, fl, -0.10 * L, { l: 0.7 }); }
  put('cook', 0.05, dk(z0 - 0.75), z0 - 0.75, -1.57).put('sit', 0.3, fl, 0.02 * L, 0.4, null, { inside: true, seat: 0 }).put('sit', -0.1, dk(z1 + 1.0), z1 + 1.0, 0.5, null, { seat: 0 }).put('stand', -0.42, dk(0.33 * L), 0.33 * L, -0.3).put('pole', 0.30, dk(0.42 * L), 0.42 * L, 2.6, null, { side: 1 }); if (!scull) put('helm', 0.42, dk(rz + 0.45), rz + 0.45, -0.3);
  if (scull) { const z = -L / 2 + 0.12; addScull(c, 'scull0', V3(0, H.gy(z) + 0.10, z), Math.PI, dk, { inn: 1.7, out: 4.0, men: 2, wide: 0.26 }); }
  return done(c, H, { draft, tow: V3(0, H.gy(0.48 * L) + 0.12, 0.485 * L), rudder: c.rudder, moor: [V3(0, H.gy(L / 2 - 0.12) + 0.15, L / 2 - 0.12), V3(0, H.gy(-L / 2 + 0.12) + 0.15, -L / 2 + 0.12)] });
}
// 舢舨
export function skiff({ seed = 1, scull = false } = {}) {
  const c = context(seed, 5), { st, g, f, r, put } = c, L = 4.3 + r() * 0.8, B = 1.28, draft = 0.13, fb = 0.36;
  const H = new Hull({ L, tum: () => 1, mid: () => 0.85, rs: 0.45, rb: 0.75, flat: 0.70, p: 0.86, half: s => B / 2 * (1 - 0.32 * pw((0.45 - s) / 0.45, 2) - 0.50 * pw((s - 0.50) / 0.50, 2)), yg: s => fb + 0.16 * pw((0.45 - s) / 0.45, 2) + 0.28 * pw((s - 0.45) / 0.55, 2), yb: s => -draft + (draft + 0.12) * pw((0.32 - s) / 0.32, 1.6) + (draft + 0.40) * pw((s - 0.62) / 0.38, 1.6) });
  shell(st, H, { seed, strakes: 5, n: 10, k: 0.32, tr: 0.05, wing: 0.30, drop: 0.30, cap: [0.075, 0.035], capIn: 0.03, head: 0, wales: [], deep: -0.12, trTop: 0.92 });
  g.mat(...W.deck); const fl = 0.075; deck(g, H, -0.40 * L, 0.36 * L, { y: z => Math.max(fl, H.by(z) + 0.05), w: 0.17, inset: 0.04 }); const e0 = z => H.gy(z) - 0.05; deck(g, H, 0.33 * L, 0.485 * L, { y: e0, w: 0.15, inset: 0.03 }); deck(g, H, -0.485 * L, -0.38 * L, { y: e0, w: 0.15, inset: 0.03 }); g.mat(...W.beam);
  for (const s of [0.24, 0.42, 0.60, 0.76]) for (const e of [1, -1]) bar(g, arr(5, i => H.pt(e, s, i / 4 * 0.42, -0.035)), 0.035, 0.045, { up: FWD, bevel: 0.006 }); g.mat(...W.wall); for (const z of [-0.13 * L, 0.16 * L]) g.box(0, H.gy(z) - 0.07, z, 2 * H.gx(z) - 0.06, 0.035, 0.22, { bevel: 0.008 });
  g.mat(...W.cap); for (const e of [-1, 1]) { const z = e * (L / 2 - 0.06), x = H.gx(z) + 0.05; g.beam(V3(-x, H.gy(z) + 0.025, z), V3(x, H.gy(z) + 0.025, z), 0.09, 0.06, { bevel: 0.012 }); }
  g.mat(...W.bamboo); stick(g, V3(0.38, H.gy(0) + 0.05, -0.40 * L), V3(0.30, H.gy(0) + 0.10, 0.52 * L), 0.020, 0.016, 6); if (r() < 0.8) basket(g, -0.12, fl, 0.05 * L, { r: 0.17, h: 0.24, lid: r() < 0.4, seg: 11 }); coil(g.mat(...W.rope), V3(0.1, e0(0.40 * L) + 0.008, 0.40 * L), 0.15, 3, 0.012, { m: 10, up: slopeUp(e0, 0.40 * L) }); if (r() < 0.5) tub(g, 0.2, fl, -0.02 * L, { r: 0.16, h: 0.2, seg: 11 });
  put(scull ? 'stand' : 'pole', 0, fl, -0.27 * L, 0.2, null, { side: 1 }).put('sit', 0, fl, 0.02 * L, Math.PI, null, { seat: 0 }); if (scull) { c.spots.shift(); const z = -L / 2 + 0.06; addScull(c, 'scull0', V3(0, H.gy(z) + 0.055, z), Math.PI, () => fl, { inn: 1.15, out: 2.6, men: 1, wide: 0.19 }); }
  return done(c, H, { draft, tow: V3(0, H.gy(0.48 * L) + 0.05, 0.48 * L), moor: [V3(0, H.gy(L / 2 - 0.06) + 0.06, L / 2 - 0.06), V3(0, H.gy(-L / 2 + 0.06) + 0.06, -L / 2 + 0.06)] });
}

// ── 會動的繩 ──
// 兩端之間的下垂弧:回傳 [位置, 法線, 切線]。side 是繩所在鉛垂面的法線,管面不會打轉;px 是一個像素的張角,遠處至少留一個多像素粗才不會斷線
const wRope = wgslFn(/* wgsl */`
fn qRope(t: f32, cs: vec2f, A: vec4f, B: vec4f, cam: vec3f, px: f32, tm: f32, w: vec4f) -> mat3x3f {
  let d = B.xyz - A.xyz; let L = max(length(d), 1e-4); let k = 4.0 * t * (1.0 - t); let sag = A.w; let ph = B.x * 1.7 + A.z;
  var S = cross(d, vec3f(0.0, 1.0, 0.0)); if (dot(S, S) < 1e-5 * L * L) { S = vec3f(1.0, 0.0, 0.0); } S = normalize(S);
  let sway = (sin(tm * 1.1 + ph * 0.0 + t * 2.0) * 0.55 + sin(tm * 2.3 + 1.7) * 0.25) * w.z * 0.09 * sag;
  let c = A.xyz + d * t - vec3f(0.0, sag * k, 0.0) + S * sway * k; let T = normalize(d - vec3f(0.0, sag * 4.0 * (1.0 - 2.0 * t), 0.0)); let Y = normalize(cross(T, S)); let n = S * cs.x + Y * cs.y;
  return mat3x3f(c + n * max(B.w, distance(c, cam) * px * 0.80), n, T);
}`);
// 桅索:一端在船上(A,w = 索長)、一端在桅上(B,w = 半徑),桅由 K 轉動。索比兩端距離長就鬆垂,垂到艙頂(F.x)就攤著;
// 桅往後倒時前方的索會不夠長(F.z = 1),那就是已經解開,改從桅頂垂到艙頂
const wStay = wgslFn(/* wgsl */`
fn qStay(t: f32, cs: vec2f, A: vec4f, B: vec4f, F: vec3f, K: mat4x4f, M: mat4x4f, cam: vec3f, px: f32, tm: f32, w: vec4f) -> mat3x3f {
  let b = (K * vec4f(B.xyz, 1.0)).xyz; var a = A.xyz; let L0 = distance(a, b); let rel = F.z * smoothstep(1.0, 1.10, L0 / max(A.w, 0.1));
  a = mix(a, vec3f(mix(b.x, a.x, 0.45), F.x, mix(b.z, a.z, 0.30)), rel); let d = b - a; let L = max(length(d), 1e-4); let slack = max(A.w - L, 0.0) * step(0.1, A.w); let k = 4.0 * t * (1.0 - t); let sag = min(sqrt(0.375 * L * slack), 3.0) + 0.02;
  var S = cross(d, vec3f(0.0, 1.0, 0.0)); if (dot(S, S) < 1e-5 * L * L) { S = vec3f(1.0, 0.0, 0.0); } S = normalize(S);
  let lay = sin(t * 8.0 + F.y) * min(slack, 2.0) * 0.16 + (sin(tm * 1.2 + F.y + t * 3.0) * 0.5 + sin(tm * 2.1 + F.y * 2.0) * 0.3) * w.z * 0.05 * sag;
  var c = a + d * t - vec3f(0.0, sag * k, 0.0) + S * lay * k; var T = d - vec3f(0.0, sag * 4.0 * (1.0 - 2.0 * t), 0.0); let fl = smoothstep(F.x + 0.12, F.x - 0.05, c.y); c.y = mix(c.y, F.x + 0.02, fl); T.y *= 1.0 - fl; T = normalize(T + vec3f(1e-5, 0.0, 0.0));
  let Y = normalize(cross(T, S)); let n = S * cs.x + Y * cs.y; let P = (M * vec4f(c, 1.0)).xyz; let N = (M * vec4f(n, 0.0)).xyz;
  return mat3x3f(P + N * max(B.w, distance(P, cam) * px * 0.80), N, (M * vec4f(T, 0.0)).xyz);
}`);
// 三股絞的麻繩面。u 繞一圈 0→1、l 沿繩公尺
const wRopeSurf = wgslFn(/* wgsl */`
fn qRopeSurf(u: f32, l: f32, n0: vec3f, T0: vec3f, r: f32, col: vec3f, y: f32) -> mat3x3f {
  let n = normalize(n0); let T = normalize(T0); let q = u * 3.0 + l / (r * 11.0); let f = fract(q) - 0.5; let k = 1.0 - smoothstep(0.30, 0.9, fwidth(q));
  let N = normalize(n + (cross(T, n) + T * 0.55) * f * 1.7 * k); let fib = qFbm2(vec2f(q * 5.0, (u * 3.0 - l / (r * 3.0)) * 4.0), 2);
  var c = col * mix(0.80, 0.42 + 0.72 * (1.0 - 4.0 * f * f), k) * (0.72 + 0.56 * fib) * (0.84 + 0.32 * qNoise2(vec2f(l * 0.7, 3.1))); let wet = 1.0 - smoothstep(0.02, 0.40, y); c *= mix(1.0, 0.45, wet);
  return mat3x3f(c, N, vec3f(mix(0.92, 0.45, wet), 1.0, 0.0));
}`, [wFbm2, wNoise2]);
let stage = null; const uPix = uniform(0.0006).onRenderUpdate(() => stage ? 2 * Math.tan(stage.camera.fov * Math.PI / 360) / Math.max(200, stage.pipe.ih || 1000) : 0.0006);
const ROPE = vec3(0.335, 0.232, 0.125), now = u => { if (u.f !== frame.index) for (const [a, b] of u.pair) b.copy(a); return u; }, roll = u => { if (u.f !== frame.index + 1) { for (const [a, b] of u.pair) b.copy(a); u.f = frame.index + 1; } };
const per = (v, get) => uniform(v).onObjectUpdate(({ object }, self) => self.value.copy(get(now(object.userData.u))));
function ropeMat(name, R, P, uv2, len, rad) {
  const m = new THREE.NodeMaterial(); m.name = name; m.lights = m.fog = false; const wp = R.element(0), Q = varying(wp); m.vertexNode = clipOf(wp);
  const s = wRopeSurf({ u: varying(uv2), l: varying(len), n0: varying(R.element(1)), T0: varying(R.element(2)), r: varying(rad), col: ROPE, y: Q.y }).toVar(); m.fragmentNode = lit({ wp, prev: P.element(0), albedo: s.element(0), normal: s.element(1), rough: s.element(2).x }); m.userData.depth = depthMaterial(clipOf(wp)); return m;
}
const tubeGeo = (m, n, seg) => { const pos = [], idx = []; arr(m, () => { const o = pos.length / 3; for (let j = 0; j <= n; j++) for (let i = 0; i <= seg; i++) { const a = i / seg * TAU; pos.push(j / n, Math.cos(a), Math.sin(a)); } for (let j = 0; j < n; j++) for (let i = 0; i < seg; i++) { const a = o + j * (seg + 1) + i, b = a + seg + 1; idx.push(a, a + 1, b + 1, a, b + 1, b); } }); const g = new THREE.BufferGeometry(); g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3)); const u = new Float32Array(pos.length / 3); for (let i = 0; i < u.length; i++) u[i] = (i % (seg + 1)) / seg; g.setAttribute('au', new THREE.BufferAttribute(u, 1)); g.setIndex(idx); return [g, (n + 1) * (seg + 1)]; };
// 同樣分段的繩子合成一批,一次畫完;兩端與垂度逐條放在 instance 屬性裡
class RopeBatch {
  static all = new Map(); static cap = 320;
  static get(S, n, seg, shadow) { const k = `${n},${seg},${shadow}`; if (!RopeBatch.all.has(k)) RopeBatch.all.set(k, new RopeBatch(S, n, seg, shadow)); return RopeBatch.all.get(k); }
  constructor(S, n, seg, shadow) {
    if (!RopeBatch.mat) { const [A, B, C, D] = ['iA', 'iB', 'iC', 'iD'].map(k => attribute(k, 'vec4')), t = positionGeometry.x, cs = positionGeometry.yz; RopeBatch.mat = ropeMat('rope', wRope({ t, cs, A, B, cam: uCamPos, px: uPix, tm: uTime, w: uWind }), wRope({ t, cs, A: C, B: D, cam: uCamPos, px: uPix, tm: uTime.sub(1 / 60), w: uWind }), attribute('au', 'float'), t.mul(A.xyz.distance(B.xyz)), B.w); }
    const src = tubeGeo(1, n, seg)[0], g = this.g = new THREE.InstancedBufferGeometry(); for (const k in src.attributes) g.setAttribute(k, src.attributes[k]); g.setIndex(src.index); this.at = ['iA', 'iB', 'iC', 'iD'].map(k => { const q = new THREE.InstancedBufferAttribute(new Float32Array(RopeBatch.cap * 4), 4); q.setUsage(THREE.DynamicDrawUsage); g.setAttribute(k, q); return q; }); g.instanceCount = 0; this.ropes = [];
    this.parts = [[RopeBatch.mat, S.scene], ...(shadow ? [[RopeBatch.mat.userData.depth, S.casters]] : [])].map(([m, sc]) => { const o = new THREE.Mesh(g, m); o.frustumCulled = false; o.matrixAutoUpdate = false; o.visible = false; sc.add(o); return o; });
  }
  flush() {
    let c = 0; const [A, B, C, D] = this.at.map(q => q.array); for (const r of this.ropes) { if (!r.on || r.fresh) continue; if (r.f !== frame.index) { r.pA.copy(r.A); r.pB.copy(r.B); } const k = c++ * 4; r.A.toArray(A, k); r.B.toArray(B, k); r.pA.toArray(C, k); r.pB.toArray(D, k); }
    this.g.instanceCount = c; for (const o of this.parts) o.visible = c > 0; if (c) for (const q of this.at) q.needsUpdate = true;
  }
}
export const flushRopes = () => RopeBatch.all.forEach(b => b.flush());
// 一條兩端會動的下垂繩(縴繩、纜繩、牽繩)。set(p, q, sag) 每幀給世界座標;sag 是中點下垂的公尺數
export class DynamicRope {
  constructor(S, { n = 28, radius = 0.018, seg = 6, shadow = true } = {}) {
    stage = S; const b = RopeBatch.get(S, n, seg, shadow), V = () => new THREE.Vector4(); if (b.ropes.length >= RopeBatch.cap) throw new Error('繩子超過容量'); this.A = V(); this.B = V(); this.pA = V(); this.pB = V(); this.f = -1; this.radius = radius; this.fresh = true; this.on = true; b.ropes.push(this);
  }
  set(p, q, sag = 0.3) { if (this.f !== frame.index) { this.pA.copy(this.A); this.pB.copy(this.B); this.f = frame.index; } this.A.set(p.x, p.y, p.z, sag); this.B.set(q.x, q.y, q.z, this.radius); if (this.fresh) { this.pA.copy(this.A); this.pB.copy(this.B); this.fresh = false; } return this; }
  visible(v) { if (v && !this.on) this.fresh = true; this.on = v; return this; }
}
let stayM = null;
// 一組跟著桅轉的索,合成一次繪製。list:[{ a 船上點, b 桅上點, len 索長(0 永遠拉直), r 半徑, floor 垂到這個高度就攤著, keep 船上那端始終繫著 }]
class Rigging {
  constructor(S, list) {
    stage = S; if (!stayM) { const M4 = () => new THREE.Matrix4(), K = per(M4(), u => u.K), M = per(M4(), u => u.M), C = per(M4(), u => u.pK), D = per(M4(), u => u.pM), t = positionGeometry.x, cs = positionGeometry.yz, A = attribute('aA', 'vec4'), B = attribute('aB', 'vec4'), F = attribute('aF', 'vec3'); stayM = ropeMat('stays', wStay({ t, cs, A, B, F, K, M, cam: uCamPos, px: uPix, tm: uTime, w: uWind }), wStay({ t, cs, A, B, F, K: C, M: D, cam: uCamPos, px: uPix, tm: uTime.sub(1 / 60), w: uWind }), attribute('au', 'float'), t.mul(A.w.max(3)), B.w); }
    const [g, m] = tubeGeo(list.length, 26, 5), A = new Float32Array(list.length * m * 4), B = new Float32Array(list.length * m * 4), F = new Float32Array(list.length * m * 3); list.forEach((p, i) => { for (let j = 0; j < m; j++) { const k = i * m + j; A.set([p.a.x, p.a.y, p.a.z, p.len], k * 4); B.set([p.b.x, p.b.y, p.b.z, p.r], k * 4); F.set([p.floor, i * 1.9, p.keep ? 0 : 1], k * 3); } }); g.setAttribute('aA', new THREE.BufferAttribute(A, 4)); g.setAttribute('aB', new THREE.BufferAttribute(B, 4)); g.setAttribute('aF', new THREE.BufferAttribute(F, 3)); g.boundingSphere = new THREE.Sphere(V3(0, 5, 0), 22);
    const M4 = () => new THREE.Matrix4(), u = this.u = { K: M4(), M: M4(), pK: M4(), pM: M4(), f: -1 }; u.pair = [[u.K, u.pK], [u.M, u.pM]]; this.fresh = true; for (const [q, sc] of [[stayM, S.scene], [stayM.userData.depth, S.casters]]) { const o = new THREE.Mesh(g, q); o.matrixAutoUpdate = false; o.userData.u = u; sc.add(o); (this.parts ??= []).push(o); }
  }
  set(M, K) { const u = this.u; roll(u); u.M.copy(M); u.K.copy(K); if (this.fresh) { u.pM.copy(M); u.pK.copy(K); this.fresh = false; } for (const o of this.parts) { o.matrix.copy(M); o.matrixWorld.copy(M); } }
  visible(v) { for (const o of this.parts) o.visible = v; }
}

// ── 船在水上的樣子 ──
// built:上面任何一種建造函式的回傳。可隨時改 pos(x、z)、yaw、speed、state、helm、mastAngle;每幀呼叫 update(dt, t)
export class Vessel {
  constructor(S, built, { x = 0, z = 0, yaw = 0, speed = 0, state = null, phase = null, seed = Math.random() * 1000, rate = 1 / 2.6 } = {}) {
    const r = rng(seed * 1000 + 7); Object.assign(this, { S, built, yaw, speed }); this.pos = V3(x, 0, z); this.state = state ?? (speed ? 'sail' : 'moored');   // 'moored' 停泊、'sail' 航行(櫓會搖)
    this.h = S.town.movable(built.site, built.parts); this.matrix = new THREE.Matrix4(); this.a = arr(8, () => r() * TAU); this.w = arr(8, () => 0.9 + r() * 0.2); this.size = clamp(built.L / 25, 0.18, 1.1);
    this.phase = phase ?? r() * TAU; this.rate = rate; this.power = this.state === 'sail' ? 1 : 0;   // phase:搖櫓的相位(弧度,一圈是一來一回);power:0 停 → 1 全力,自動緩入緩出
    this.helm = 0; this.mastAngle = built.mast?.angle ?? 0; this.local = {}; for (const p of built.parts) this.local[p.name] = new THREE.Matrix4(); this.e = new THREE.Euler(0, 0, 0, 'YXZ'); this.q = new THREE.Quaternion(); this.t = 0; this.way = 0; this.lx = x; this.lz = z; if (built.ropes) this.rig = new Rigging(S, built.ropes); this.update(0, 0);
  }
  // 第 i 支櫓此刻的左右擺角與翻葉角
  swing(name) { const i = this.built.sculls.findIndex(s => s.name === name), p = this.phase + i * 1.1; return { yaw: 0.29 * Math.sin(p) * this.power, roll: -0.55 * Math.cos(p) * this.power, phase: p }; }
  update(dt, t = this.t + dt) {
    this.t = t; const { a, w, size, built, local, pos } = this, sail = this.state === 'sail', k = 1 / Math.sqrt(size), D = Math.PI / 180; this.power += (Number(sail) - this.power) * Math.min(1, dt * 0.9); this.phase += dt * this.rate * TAU * (0.25 + 0.75 * this.power);
    if (this.speed) { pos.x += Math.sin(this.yaw) * this.speed * dt; pos.z += Math.cos(this.yaw) * this.speed * dt; }
    if (dt > 0) { const v = ((pos.x - this.lx) * Math.sin(this.yaw) + (pos.z - this.lz) * Math.cos(this.yaw)) / dt; if (Math.abs(v) < 12) this.way += (v - this.way) * Math.min(1, dt * 1.5); this.lx = pos.x; this.lz = pos.z; }   // way:實際往前的速度,公尺/秒
    const s = (i, f) => Math.sin(t * f * w[i] * Math.min(1.7, k) + a[i]), st = built.sculls?.length ? this.power : 0, heave = (0.016 * s(0, 0.92) + 0.010 * s(1, 1.43)) * Math.min(1.6, k), rollA = (0.34 * s(2, 0.74) + 0.18 * s(3, 1.21)) * D * k * k * 0.9 + 0.30 * D * Math.sin(this.phase) * st * k, pitch = (0.14 * s(4, 0.61) + 0.07 * s(5, 1.07)) * D * k * 1.6, yaw = this.yaw + (sail ? 0.10 : 0.28) * D * s(6, 0.19) * k + 0.35 * D * Math.sin(this.phase + 0.6) * st, sx = sail ? 0 : 0.05 * s(7, 0.23), sz = sail ? 0 : 0.07 * s(6, 0.17);
    const c = Math.cos(yaw), n = Math.sin(yaw); let up = 0, fp = 0, fr = 0; if (fx.waves.length) { const hl = built.L * 0.36, hb = built.B * 0.5, h = [swell(pos.x + n * hl, pos.z + c * hl), swell(pos.x - n * hl, pos.z - c * hl), swell(pos.x + c * hb, pos.z - n * hb), swell(pos.x - c * hb, pos.z + n * hb)]; up = (h[0] + h[1] + h[2] + h[3]) / 4; fp = -Math.atan((h[0] - h[1]) / (2 * hl)); fr = -Math.atan((h[2] - h[3]) / (2 * hb)) * 0.55; } this.q.setFromEuler(this.e.set(pitch + fp, yaw, rollA + fr)); this.matrix.makeRotationFromQuaternion(this.q).setPosition(pos.x + sx * c + sz * n, pos.y + heave + up, pos.z - sx * n + sz * c);
    if (local.rudder) local.rudder.makeRotationY(this.helm + 0.035 * s(3, 0.4)).setPosition(built.rudder);
    for (const q of built.sculls ?? []) { const g = this.swing(q.name); local[q.name].makeRotationY(q.yaw + g.yaw).multiply(_r.makeRotationAxis(q.axis, g.roll)).setPosition(q.pivot); }
    if (local.mast) local.mast.makeRotationX(-this.mastAngle).setPosition(built.mast.pivot); this.rig?.set(this.matrix, local.mast ?? _i); this.h.set(this.matrix, local); return this;
  }
  // 船上一點(區域座標)→ 世界
  world(p, out = V3()) { return out.copy(p).applyMatrix4(this.matrix); }
  // 把 spots 裡的一個位置換成世界的站姿:{ x, y, z, yaw, pitch, roll },直接餵給 SkinnedCrowd.move。搖櫓的人除了動作本身的擺手,也跟著柄左右挪步
  place(spot, out = {}) {
    const p = _p.copy(spot.pos); if (spot.kind === 'scull') { const q = this.built.sculls.find(s => s.name === spot.group), g = this.swing(spot.group), x = -spot.bar * Math.sin(g.yaw) + HAND * this.power * Math.sin(g.phase); p.x += x * Math.cos(q.yaw); p.z -= x * Math.sin(q.yaw); }
    this.world(p, _p); _m.makeRotationY(spot.yaw).premultiply(this.matrix); _e.setFromRotationMatrix(_m, 'YXZ'); out.x = p.x; out.y = p.y; out.z = p.z; out.yaw = _e.y; out.pitch = _e.x; out.roll = _e.z; return out;
  }
  // 搖櫓動作此刻該在的相位(0~1)。一個來回 1 / rate 秒,預設跟 'scull' 動作原速一樣,起頭對上之後就會一直同步
  strokePhase(spot) { const p = this.swing(spot.group).phase / TAU + (spot.face > 0 ? 0.5 : 0); return p - Math.floor(p); }
  // 給 water.setBoats:水線的中心、長寬與實際航速
  get wake() { const w = this.built.water, p = this.world(_p.set(0, 0, (w.z0 + w.z1) / 2)); return { x: p.x, z: p.z, yaw: this.yaw, L: w.z1 - w.z0, B: w.B, speed: this.way, phase: this.a[0] }; }
  // 搖櫓人此刻握著的那一點(世界座標)
  grip(spot, out = V3()) { const q = this.built.sculls.find(s => s.name === spot.group), a = -q.yaw, x = spot.grip.x - q.pivot.x, z = spot.grip.z - q.pivot.z; out.set(x * Math.cos(a) + z * Math.sin(a), spot.grip.y - q.pivot.y, -x * Math.sin(a) + z * Math.cos(a)); return out.applyMatrix4(this.local[spot.group]).applyMatrix4(this.matrix); }
  visible(v) { this.h.visible(v); this.rig?.visible(v); return this; }
}
const _p = V3(), _m = new THREE.Matrix4(), _r = new THREE.Matrix4(), _i = new THREE.Matrix4(), _e = new THREE.Euler();
