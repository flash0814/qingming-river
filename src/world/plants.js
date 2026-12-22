// 草木:老柳、垂柳、寒林、灌木、竹、桃、蘆葦、菜畦與草地,全部由程式長出來。
// 粗幹用距離場融合再取網格,細枝是朝鏡頭的窄帶,葉是小菱片;遠一點換成拍下來的枝束貼片,再遠是整株的看板。
// 各級都出自同一副骨架,切換時用抖動淡入淡出,交給時間性抗鋸齒化開。
import * as THREE from 'three/webgpu';
import { attribute, storage, varying, vec2, vec3, vec4, float, uint, mix, texture, sampler, wgslFn, positionGeometry, screenCoordinate, uniform, outputStruct, uv } from 'three/tsl';
import { lit, clipOf } from '../core/shade.js';
import { depthMaterial } from '../core/shadow.js';
import { mats, wLayerC, wLayerN, wBump, LAYER } from '../core/materials.js';
import { frame, FT, uTime, uWind, uCamPos, uFrame, wIGN, wNoise2, wFbm2, wNoise3 } from '../core/frame.js';
import { wShock } from '../fx/state.js';
import { MAP, RIVER, CREEK, MOAT, WALL, FIELDS, sampleLine, noise2, rng, farBank } from './layout.js';

// ── 向量與雜訊 ──
const PI = Math.PI, TAU = PI * 2, { min, max, abs, sin, cos, sqrt, floor, round, pow, hypot, atan2 } = Math;
const clamp = (x, a = 0, b = 1) => x < a ? a : x > b ? b : x, mixf = (a, b, t) => a + (b - a) * t, sstep = (a, b, x) => { const t = clamp((x - a) / (b - a)); return t * t * (3 - 2 * t); };
const add = (a, b, s = 1) => [a[0] + b[0] * s, a[1] + b[1] * s, a[2] + b[2] * s], sub = (a, b) => [a[0] - b[0], a[1] - b[1], a[2] - b[2]], mul = (a, s) => [a[0] * s, a[1] * s, a[2] * s];
const dot = (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2], cross = (a, b) => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]], len = a => hypot(a[0], a[1], a[2]);
const nrm = a => { const l = len(a) || 1; return [a[0] / l, a[1] / l, a[2] / l]; }, lerp = (a, b, t) => a.map((v, i) => v + (b[i] - v) * t);
const spin = (v, k, a) => { const c = cos(a), s = sin(a), d = dot(k, v) * (1 - c), x = cross(k, v); return [v[0] * c + x[0] * s + k[0] * d, v[1] * c + x[1] * s + k[1] * d, v[2] * c + x[2] * s + k[2] * d]; };
const perp = (d, a = 0) => { const u = nrm(cross(abs(d[1]) > 0.92 ? [1, 0, 0] : [0, 1, 0], d)); return a ? spin(u, d, a) : u; };
const dirAE = (az, el) => [cos(az) * cos(el), sin(el), sin(az) * cos(el)];
const NT = new Float32Array(8192); { const r = rng(9137); for (let i = 0; i < 8192; i++) NT[i] = r(); }
const nh = (x, y, z) => NT[(Math.imul(x, 73856093) ^ Math.imul(y, 19349663) ^ Math.imul(z, 83492791)) & 8191];
function n3(x, y, z) { const i = floor(x), j = floor(y), k = floor(z); x -= i; y -= j; z -= k; x *= x * (3 - 2 * x); y *= y * (3 - 2 * y); z *= z * (3 - 2 * z); const a = nh(i, j, k), b = nh(i + 1, j, k), c = nh(i, j + 1, k), d = nh(i + 1, j + 1, k), e = nh(i, j, k + 1), f = nh(i + 1, j, k + 1), g = nh(i, j + 1, k + 1), h = nh(i + 1, j + 1, k + 1), p = a + (b - a) * x, q = c + (d - c) * x, r = e + (f - e) * x, s = g + (h - g) * x, u = p + (q - p) * y; return u + (r + (s - r) * y - u) * z; }

// Catmull-Rom 內插控制點 [x, y, z, r],約每 step 公尺一點
function smoothPath(P, step) {
  const out = [], n = P.length; for (let i = 0; i < n - 1; i++) { const a = P[max(0, i - 1)], b = P[i], c = P[i + 1], d = P[min(n - 1, i + 2)], m = max(1, round(hypot(c[0] - b[0], c[1] - b[1], c[2] - b[2]) / step)); for (let k = 0; k < m; k++) { const t = k / m, t2 = t * t, t3 = t2 * t; out.push(b.map((v, q) => 0.5 * (2 * v + (c[q] - a[q]) * t + (2 * a[q] - 5 * v + 4 * c[q] - d[q]) * t2 + (3 * v - a[q] - 3 * c[q] + d[q]) * t3))); } } out.push(P[n - 1].slice()); for (const p of out) p[3] = max(p[3], 0.001); return out;
}
// 沿折線的平行移動座標架
function frames(q) { const n = q.length, U = [], V = [], T = []; let u = null; for (let i = 0; i < n; i++) { const t = nrm(sub(q[min(n - 1, i + 1)], q[max(0, i - 1)])); u = u ? nrm(add(u, t, -dot(u, t))) : perp(t); T.push(t); U.push(u); V.push(cross(t, u)); } return { T, U, V }; }

// ── 頂點緩衝 ──
// position f32×3、uv f32×2、normal i8×4(窄帶:切線 + 左右號)、color u8×4(開根號後的反照率或倍率 + 遮蔽)
// a0:種類 /255、擺動相位、擺幅(公尺)、葉抖;a1:窄帶半徑 √(r/0.25) 或樹瘤量、保留
export const KIND = { BARK: 0, TWIG: 1, LEAF: 2, CARD: 3, STEM: 4 };
class Buf {
  constructor(cap = 2048) { this.n = this.m = 0; this.cap = cap; this.icap = cap * 6; this.P = new Float32Array(cap * 3); this.T = new Float32Array(cap * 2); this.N = new Int8Array(cap * 4); this.C = new Uint8Array(cap * 4); this.A = new Uint8Array(cap * 4); this.B = new Uint8Array(cap * 4); this.I = new Uint32Array(this.icap); }
  need(v, i) { const g = (a, n) => { const b = new a.constructor(n); b.set(a); return b; }; if (this.n + v > this.cap) { const c = this.cap = max(this.cap * 2, this.n + v); this.P = g(this.P, c * 3); this.T = g(this.T, c * 2); for (const k of 'NCAB') this[k] = g(this[k], c * 4); } if (this.m + i > this.icap) { this.icap = max(this.icap * 2, this.m + i); this.I = g(this.I, this.icap); } }
  v(p, n, w, u, v, c, ao, kind, ph, sw, fl, r = 0) {
    if (this.n >= this.cap) this.need(1024, 0); const i = this.n++, q = i * 4; this.P[i * 3] = p[0]; this.P[i * 3 + 1] = p[1]; this.P[i * 3 + 2] = p[2]; this.T[i * 2] = u; this.T[i * 2 + 1] = v; this.N[q] = n[0] * 127; this.N[q + 1] = n[1] * 127; this.N[q + 2] = n[2] * 127; this.N[q + 3] = w * 127;
    this.C[q] = clamp(c[0] * 255, 0, 255); this.C[q + 1] = clamp(c[1] * 255, 0, 255); this.C[q + 2] = clamp(c[2] * 255, 0, 255); this.C[q + 3] = clamp(ao) * 255; this.A[q] = kind; this.A[q + 1] = (ph - floor(ph)) * 255; this.A[q + 2] = clamp(sw) * 255; this.A[q + 3] = clamp(fl) * 255; this.B[q] = clamp(r) * 255; return i;
  }
  t(a, b, c) { if (this.m + 3 > this.icap) this.need(0, 3072); this.I[this.m++] = a; this.I[this.m++] = b; this.I[this.m++] = c; }
  q(a, b, c, d) { this.t(a, b, c); this.t(a, c, d); }
  // 併入另一份,座標架 X Y Z(已含縮放)、原點 o;擺幅由 s0 線性換到 s1;葉的法線往樹冠外側彎
  add(g, o, X, Y, Z, { s0 = 0, s1 = 0, ph = 0, tint = [1, 1, 1], ao = 1, crown = null, bend = 0.5, rs = 1 } = {}) {
    this.need(g.n, g.m); const b = this.n, ix = 1 / (len(X) || 1), k = sqrt(rs);
    for (let i = 0; i < g.n; i++) {
      const p = i * 3, q = i * 4, d = b + i, x = g.P[p], y = g.P[p + 1], z = g.P[p + 2], px = o[0] + X[0] * x + Y[0] * y + Z[0] * z, py = o[1] + X[1] * x + Y[1] * y + Z[1] * z, pz = o[2] + X[2] * x + Y[2] * y + Z[2] * z; this.P[d * 3] = px; this.P[d * 3 + 1] = py; this.P[d * 3 + 2] = pz; this.T[d * 2] = g.T[i * 2]; this.T[d * 2 + 1] = g.T[i * 2 + 1];
      const a = g.N[q] * ix / 127, e = g.N[q + 1] * ix / 127, f = g.N[q + 2] * ix / 127; let nx = X[0] * a + Y[0] * e + Z[0] * f, ny = X[1] * a + Y[1] * e + Z[1] * f, nz = X[2] * a + Y[2] * e + Z[2] * f; const kd = g.A[q];
      if (crown && (kd === 2 || kd === 3)) { let cx = px - crown[0], cy = py - crown[1], cz = pz - crown[2]; const l = hypot(cx, cy, cz) || 1; cx /= l; cy /= l; cz /= l; const s = nx * cx + ny * cy + nz * cz < 0 ? -1 : 1; nx = nx * s * (1 - bend) + cx * bend; ny = ny * s * (1 - bend) + cy * bend; nz = nz * s * (1 - bend) + cz * bend; const m = hypot(nx, ny, nz) || 1; nx /= m; ny /= m; nz /= m; }
      const D = d * 4; this.N[D] = nx * 127; this.N[D + 1] = ny * 127; this.N[D + 2] = nz * 127; this.N[D + 3] = g.N[q + 3]; for (let c = 0; c < 3; c++) this.C[D + c] = min(255, g.C[q + c] * tint[c]); this.C[D + 3] = g.C[q + 3] * ao; this.A[D] = kd; this.A[D + 1] = (g.A[q + 1] + ph * 255) & 255; this.A[D + 2] = clamp(s0 + (s1 - s0) * g.A[q + 2] / 255) * 255; this.A[D + 3] = g.A[q + 3]; this.B[D] = min(255, g.B[q] * k); this.B[D + 1] = g.B[q + 1]; this.B[D + 2] = g.B[q + 2]; this.B[D + 3] = g.B[q + 3];
    }
    for (let i = 0; i < g.m; i++) this.I[this.m + i] = g.I[i] + b; this.n += g.n; this.m += g.m; return this;
  }
  geometry() {
    const g = new THREE.BufferGeometry(), n = this.n, A = (k, a, s, N) => g.setAttribute(k, new THREE.BufferAttribute(a.slice(0, n * s), s, N)); A('position', this.P, 3, false); A('uv', this.T, 2, false); A('normal', this.N, 4, true); A('color', this.C, 4, true); A('a0', this.A, 4, true); A('a1', this.B, 4, true);
    g.setIndex(new THREE.BufferAttribute(n < 65536 ? Uint16Array.from(this.I.subarray(0, this.m)) : this.I.slice(0, this.m), 1)); g.computeBoundingSphere(); g.computeBoundingBox(); return g;
  }
}

// ── 木質:枝幹(圓錐段鏈)與樹瘤(球)的平滑聯集,加上扭轉的溝脊,用 surface nets 取網格 ──
const BT = 1.2;                    // 樹皮貼圖一次重複的公尺數
class Wood {
  constructor(seed) { this.r = rng(seed); this.ch = []; this.balls = []; this.cuts = []; }
  // pts:[[x, y, z, r], ...];tw 扭轉(弧度/公尺)、lobe 粗稜幅度(半徑比)、gr 溝深(公尺)、gn 溝數、k 融合半徑、sw 擺幅 [根, 梢]、ph 相位
  chain(pts, o = {}) {
    const q = smoothPath(pts, o.step ?? 0.2), F = frames(q), n = q.length, L = [0]; let a = 0; for (let i = 1; i < n; i++) L.push(L[i - 1] + len(sub(q[i], q[i - 1]))); for (const p of q) a += p[3] / n;
    const rep = max(1, round(TAU * a / BT)), V = [0]; for (let i = 1; i < n; i++) V.push(V[i - 1] + (L[i] - L[i - 1]) * rep / (TAU * max(0.03, (q[i][3] + q[i - 1][3]) / 2)));
    const c = { q, F, L, V, rep, len: L[n - 1], rmax: max(...q.map(p => p[3])), tw: 0, lobe: 0.05, ln: 3, gr: 0, gn: 5, k: 0.10, sw: [0, 0], ph: 0, f: this.r() * 50, tint: [1, 1, 1], ...o }; this.ch.push(c); return c;
  }
  ball(p, r, k = 0.1) { this.balls.push([p[0], p[1], p[2], r, k]); return this; }
  cut(p, r, k = 0.06) { this.cuts.push([p[0], p[1], p[2], r, k]); return this; }
  // 一團樹瘤:主球外包小球
  burl(p, out, R, n = 7) { this.ball(p, R * 0.90, R * 0.40); for (let i = 0; i < n * 3; i++) { const d = nrm(add(add(mul(out, 0.60), perp(out, i * 2.4 + this.r()), 1.25 * sqrt((i + this.r()) / (n * 3))), [0, (this.r() - 0.5) * 0.4, 0])); this.ball(add(p, d, R * (0.78 + this.r() * 0.24)), R * (0.17 + this.r() * 0.20), R * 0.07); } return this; }

  mesh(g, h, { rmin = 0, col = [0.5, 0.5, 0.5], fine = true } = {}) {
    const CH = this.ch.filter(c => c.rmax >= rmin), SG = []; if (!CH.length) return this; CH.forEach((c, ci) => { for (let i = 0; i < c.q.length - 1; i++) { const a = c.q[i], b = c.q[i + 1], e = sub(b, a); if (max(a[3], b[3]) < h * 0.5) continue; SG.push([a[0], a[1], a[2], e[0], e[1], e[2], 1 / (dot(e, e) || 1e-9), a[3], b[3] - a[3], c.k, ...c.F.U[i], ...c.F.V[i], c.L[i], c.L[i + 1] - c.L[i], ci, i]); } });
    const K = 20, nS = SG.length, S = new Float64Array(nS * K); SG.forEach((s, i) => S.set(s, i * K)); const BL = this.balls, CT = this.cuts;
    let lo = [1e9, 1e9, 1e9], hi = [-1e9, -1e9, -1e9]; const grow = (p, r) => { for (let a = 0; a < 3; a++) { lo[a] = min(lo[a], p[a] - r); hi[a] = max(hi[a], p[a] + r); } }; for (const c of CH) for (const p of c.q) grow(p, p[3] * 1.35 + 0.15); for (const b of BL) grow(b, b[3] + 0.12);
    const bs = 8, H = h * bs, nb = [0, 1, 2].map(a => Math.ceil((hi[a] - lo[a]) / H) + 1), bin = new Array(nb[0] * nb[1] * nb[2]), put = (x0, y0, z0, x1, y1, z1, r, k, ball) => {
      const a = [min(x0, x1), min(y0, y1), min(z0, z1)].map((v, i) => max(0, floor((v - r - lo[i]) / H))), b = [max(x0, x1), max(y0, y1), max(z0, z1)].map((v, i) => min(nb[i] - 1, floor((v + r - lo[i]) / H))); for (let z = a[2]; z <= b[2]; z++) for (let y = a[1]; y <= b[1]; y++) for (let x = a[0]; x <= b[0]; x++) (bin[(z * nb[1] + y) * nb[0] + x] ??= [[], []])[ball].push(k); };
    SG.forEach((s, i) => put(s[0], s[1], s[2], s[0] + s[3], s[1] + s[4], s[2] + s[5], max(s[7], s[7] + s[8]) * 1.3 + s[9] + 0.12, i, 0)); BL.forEach((b, i) => { const r = b[3] + b[4] + 0.12; put(b[0], b[1], b[2], b[0], b[1], b[2], r, i, 1); });

    // 距離場。順便記下最近的段 eS 與樹瘤量 eB
    let eS = 0, eB = 0;
    const ev = (x, y, z) => {
      const bx = floor((x - lo[0]) / H), by = floor((y - lo[1]) / H), bz = floor((z - lo[2]) / H); if (bx < 0 || by < 0 || bz < 0 || bx >= nb[0] || by >= nb[1] || bz >= nb[2]) return 0.5; const B = bin[(bz * nb[1] + by) * nb[0] + bx]; if (!B) return 0.5;
      let d = 1e3, best = 1e3, eT = 0, wx = 0, wy = 0, wz = 0; const L = B[0];
      for (let n = 0; n < L.length; n++) { const s = L[n] * K, px = x - S[s], py = y - S[s + 1], pz = z - S[s + 2]; let t = (px * S[s + 3] + py * S[s + 4] + pz * S[s + 5]) * S[s + 6]; t = t < 0 ? 0 : t > 1 ? 1 : t; const qx = px - S[s + 3] * t, qy = py - S[s + 4] * t, qz = pz - S[s + 5] * t, l = sqrt(qx * qx + qy * qy + qz * qz) - S[s + 7] - S[s + 8] * t; if (l < best) { best = l; eS = L[n]; eT = t; wx = qx; wy = qy; wz = qz; } const k = S[s + 9], m = k - abs(d - l); d = d < l ? d : l; if (m > 0) d -= m * m * 0.25 / k; }
      eB = 0;
      if (best < 0.45 && best > -0.6) { // 扭轉的稜與裂溝
        const s = eS * K, c = CH[S[s + 18]], r = S[s + 7] + S[s + 8] * eT, sl = S[s + 16] + S[s + 17] * eT, th = atan2(wx * S[s + 13] + wy * S[s + 14] + wz * S[s + 15], wx * S[s + 10] + wy * S[s + 11] + wz * S[s + 12]), f = c.f, a = th + c.tw * sl + 0.55 * (n3(sl * 0.9 + f, 1.7, f) - 0.5), sc = r < 0.35 ? r / 0.35 : 1;
        let D = r * c.lobe * (0.62 * sin(c.ln * a + f) + 0.38 * sin((c.ln + 1) * a + f * 2 - sl * 0.7));
        if (c.gr > 0) { const u = a * c.gn / TAU + 0.42 * (n3(sl * 1.6, f, 3.3) - 0.5) + f, id = floor(u), fx = u - id - 0.5; D -= c.gr * sc * clamp(1.7 * n3((((id % c.gn) + c.gn) % c.gn) * 5.1 + 0.5, sl * 0.7 + f, 9.1) - 0.25, 0, 1.2) * Math.exp(-fx * fx * 55); }
        if (fine) { const q = r * 6.5 + 1, w = n3(cos(a) * q + f, sin(a) * q, sl * 1.9) - 0.5; D += 0.050 * sc * (0.5 - abs(w) * 2.4) + 0.05 * sc * (n3(x * 3.1 + f, y * 2.3, z * 3.1) - 0.5); }
        d -= D;
      }
      const M = B[1]; if (M.length) { let e = 1e3; for (let n = 0; n < M.length; n++) { const b = BL[M[n]], px = x - b[0], py = y - b[1], pz = z - b[2], l = sqrt(px * px + py * py + pz * pz) - b[3], k = b[4], m = k - abs(e - l); e = e < l ? e : l; if (m > 0) e -= m * m * 0.25 / k; }
        if (e < 0.4) { const w = abs(n3(x * 8.5, y * 8.5, z * 8.5) - 0.5) * 2, v = abs(n3(x * 17 + 7, y * 17, z * 17) - 0.5) * 2; e -= 0.050 * w + (fine ? 0.034 * v : 0) - 0.025; } const k = 0.09, m = k - abs(d - e); eB = clamp(0.5 + (d - e) / 0.12); d = d < e ? d : e; if (m > 0) d -= m * m * 0.25 / k; }
      for (let n = 0; n < CT.length; n++) { const b = CT[n], l = b[3] - hypot(x - b[0], y - b[1], z - b[2]), k = b[4], m = k - abs(d - l); d = d > l ? d : l; if (m > 0) d += m * m * 0.25 / k; }
      return d;
    };
    const X = nb[0] * bs + 1, Y = nb[1] * bs + 1, Z = nb[2] * bs + 1, D = new Float32Array(X * Y * Z).fill(0.5), act = [];
    for (let bz = 0; bz < nb[2]; bz++) for (let by = 0; by < nb[1]; by++) for (let bx = 0; bx < nb[0]; bx++) { if (!bin[(bz * nb[1] + by) * nb[0] + bx]) continue; const x0 = lo[0] + bx * H, y0 = lo[1] + by * H, z0 = lo[2] + bz * H, hh = H / 4, lim = hh * 1.9 + 0.10; let any = 0; for (let q = 0; q < 8; q++) { const qx = q & 1, qy = q >> 1 & 1, qz = q >> 2, dc = ev(x0 + hh * (1 + 2 * qx), y0 + hh * (1 + 2 * qy), z0 + hh * (1 + 2 * qz)), skip = abs(dc) > lim; if (!skip) any = 1; for (let k = qz * 4; k < qz * 4 + 4; k++) for (let j = qy * 4; j < qy * 4 + 4; j++) { let i0 = ((bz * bs + k) * Y + by * bs + j) * X + bx * bs + qx * 4; for (let i = qx * 4; i < qx * 4 + 4; i++, i0++) D[i0] = skip ? dc : ev(x0 + i * h, y0 + j * h, z0 + k * h); } } act.push(bx, by, bz, any); }
    // 每個跨面的格子一個頂點,沿梯度貼回表面
    const vid = new Int32Array(X * Y * Z).fill(-1), VP = [], VN = [], VS = [], VB = [], VA = [], off = [0, 1, X, X + 1, X * Y, X * Y + 1, X * Y + X, X * Y + X + 1], ED = [0, 1, 2, 3, 4, 5, 6, 7, 0, 2, 1, 3, 4, 6, 5, 7, 0, 4, 1, 5, 2, 6, 3, 7], eps = fine ? 0.016 : h * 0.4;
    const cells = f => { for (let a = 0; a < act.length; a += 4) if (act[a + 3]) for (let k = 0; k < bs; k++) for (let j = 0; j < bs; j++) for (let i = 0; i < bs; i++) f(act[a] * bs + i, act[a + 1] * bs + j, act[a + 2] * bs + k); };
    cells((i, j, k) => {
      if (i >= X - 1 || j >= Y - 1 || k >= Z - 1) return; const o = (k * Y + j) * X + i; let m = 0; for (let c = 0; c < 8; c++) if (D[o + off[c]] < 0) m |= 1 << c; if (m === 0 || m === 255) return;
      let x = 0, y = 0, z = 0, n = 0; for (let e = 0; e < 24; e += 2) { const a = ED[e], b = ED[e + 1]; if (((m >> a) & 1) === ((m >> b) & 1)) continue; const u = D[o + off[a]], v = D[o + off[b]], t = u / (u - v); x += (a & 1) + ((b & 1) - (a & 1)) * t; y += ((a >> 1) & 1) + (((b >> 1) & 1) - ((a >> 1) & 1)) * t; z += (a >> 2) + ((b >> 2) - (a >> 2)) * t; n++; }
      x = lo[0] + (i + x / n) * h; y = lo[1] + (j + y / n) * h; z = lo[2] + (k + z / n) * h;
      for (let it = 0; it < (fine ? 1 : 2); it++) { const d = ev(x, y, z), e = h * 0.3; let nx = ev(x + e, y, z) - d, ny = ev(x, y + e, z) - d, nz = ev(x, y, z + e) - d; const l = hypot(nx, ny, nz) || 1, s = clamp(d * 0.85, -h * 0.5, h * 0.5) / l; x -= nx * s; y -= ny * s; z -= nz * s; }
      let nx = ev(x + eps, y, z) - ev(x - eps, y, z), ny = ev(x, y + eps, z) - ev(x, y - eps, z), nz = ev(x, y, z + eps) - ev(x, y, z - eps); const l = hypot(nx, ny, nz) || 1; nx /= l; ny /= l; nz /= l;
      let oc = 0; for (const [d, w] of [[0.06, 0.6], [0.16, 0.42], [0.38, 0.26]]) oc += max(0, d - ev(x + nx * d, y + ny * d, z + nz * d)) / d * w; ev(x, y, z); vid[o] = VP.length / 3; VP.push(x, y, z); VN.push(nx, ny, nz); VS.push(eS); VB.push(eB); VA.push(clamp(1 - oc * 1.15, 0.12, 1));
    });
    // 展貼圖座標:依最近的枝幹繞角與長度,跨縫的頂點複製一份
    const near = (p, ci) => { let b = 1e9, bi = 0, bt = 0; for (let i = 0; i < nS; i++) { const s = i * K; if (S[s + 18] !== ci) continue; const x = p[0] - S[s], y = p[1] - S[s + 1], z = p[2] - S[s + 2], t = clamp((x * S[s + 3] + y * S[s + 4] + z * S[s + 5]) * S[s + 6]), d = hypot(x - S[s + 3] * t, y - S[s + 4] * t, z - S[s + 5] * t); if (d < b) { b = d; bi = i; bt = t; } } return [bi, bt]; };
    const coord = (v, ci) => { const p = [VP[v * 3], VP[v * 3 + 1], VP[v * 3 + 2]], [si, t0] = near(p, ci), c = CH[ci], q = c.q, F = c.F, N = q.length - 1; let x = S[si * K + 19] + t0, i = 0, f = 0, w = null, ex = 0; // 牛頓法找垂足:切線連續內插,折角處才不會拉花
      for (let it = 0; it < 4; it++) { i = min(N - 1, floor(x)); f = x - i; const a = q[i], b = q[i + 1], T = F.T[i], U = F.T[i + 1]; w = [p[0] - a[0] - (b[0] - a[0]) * f, p[1] - a[1] - (b[1] - a[1]) * f, p[2] - a[2] - (b[2] - a[2]) * f]; if (it < 3) x = clamp(x + (w[0] * (T[0] + (U[0] - T[0]) * f) + w[1] * (T[1] + (U[1] - T[1]) * f) + w[2] * (T[2] + (U[2] - T[2]) * f)) / (c.L[i + 1] - c.L[i]) * 0.8, 0, N); }
      if (x >= N) ex = max(0, dot(w, F.T[N])); else if (x <= 0) ex = min(0, dot(w, F.T[0])); const u = lerp(F.U[i], F.U[i + 1], f), e = lerp(F.V[i], F.V[i + 1], f); return [atan2(dot(w, e), dot(w, u)) / TAU, c.V[i] + (c.V[i + 1] - c.V[i]) * (f + ex / (c.L[i + 1] - c.L[i])), (c.L[i] + (c.L[i + 1] - c.L[i]) * f) / c.len]; };
    const uvc = new Map(), out = new Map(), get = (v, ci) => { const k = v * 64 + ci; let q = uvc.get(k); if (!q) uvc.set(k, q = coord(v, ci)); return q; }, vtx = (v, ci, sh) => { const k = (v * 64 + ci) * 4 + sh + 1; let q = out.get(k); if (q !== undefined) return q; const [u, w, s] = get(v, ci), c = CH[ci], V = 0.92 + 0.16 * n3(VP[v * 3] * 1.3, VP[v * 3 + 1] * 1.3, VP[v * 3 + 2] * 1.3); q = g.v([VP[v * 3], VP[v * 3 + 1], VP[v * 3 + 2]], [VN[v * 3], VN[v * 3 + 1], VN[v * 3 + 2]], 0, (u + sh) * c.rep, w, [col[0] * V * c.tint[0], col[1] * V * c.tint[1], col[2] * V * c.tint[2]], VA[v], KIND.BARK, c.ph, c.sw[0] + (c.sw[1] - c.sw[0]) * pow(s, 1.5), 0, VB[v]); out.set(k, q); return q; };
    const tri = (a, b, c) => { const ca = S[VS[a] * K + 18], cb = S[VS[b] * K + 18], cc = S[VS[c] * K + 18], ci = cb === cc ? cb : ca, u = get(a, ci)[0], sh = v => max(-1, min(1, round(u - get(v, ci)[0]))); g.t(vtx(a, ci, 0), vtx(b, ci, sh(b)), vtx(c, ci, sh(c))); };
    const quad = (a, b, c, d, fl) => { if (a < 0 || b < 0 || c < 0 || d < 0) return; if (fl) { const t = b; b = d; d = t; } const w = (p, q) => (VP[p * 3] - VP[q * 3]) ** 2 + (VP[p * 3 + 1] - VP[q * 3 + 1]) ** 2 + (VP[p * 3 + 2] - VP[q * 3 + 2]) ** 2; if (w(a, c) < w(b, d)) { tri(a, b, c); tri(a, c, d); } else { tri(b, c, d); tri(b, d, a); } };
    cells((i, j, k) => { if (!i || !j || !k || i >= X - 1 || j >= Y - 1 || k >= Z - 1) return; const o = (k * Y + j) * X + i, s = D[o] < 0; if (s !== D[o + 1] < 0) quad(vid[o - X - X * Y], vid[o - X * Y], vid[o], vid[o - X], !s); if (s !== D[o + X] < 0) quad(vid[o - 1 - X * Y], vid[o - 1], vid[o], vid[o - X * Y], !s); if (s !== D[o + X * Y] < 0) quad(vid[o - 1 - X], vid[o - X], vid[o], vid[o - 1], !s); });
    return this;
  }
}

// ── 枝、葉 ──
// 圓管。pts:[[x, y, z, r], ...];sw 擺幅 [根, 梢] 或 沿長度比例的函式
function tube(g, pts, seg, { sw = [0, 0], ph = 0, col = [0.5, 0.5, 0.5], ao = 1, kind = KIND.BARK, v0 = 0, flare = 0 } = {}) {
  const F = frames(pts), n = pts.length, S = seg + 1; let L = 0, V = v0, T = 0; for (let i = 1; i < n; i++) T += len(sub(pts[i], pts[i - 1])); let o = 0;
  for (let i = 0; i < n; i++) {
    const p = pts[i], r = p[3] * (1 + flare * max(0, 1 - L / (p[3] * 3 + 0.02))); if (i) { const d = len(sub(p, pts[i - 1])); L += d; V += d / (TAU * max(0.02, (p[3] + pts[i - 1][3]) / 2)); } const t = L / (T || 1), s = typeof sw === 'function' ? sw(t) : sw[0] + (sw[1] - sw[0]) * pow(t, 1.5), sl = i && i < n - 1 ? (pts[i - 1][3] - pts[i + 1][3]) / (len(sub(pts[i + 1], pts[i - 1])) || 1) : 0;
    for (let k = 0; k <= seg; k++) { const a = k / seg * TAU, c = cos(a), e = sin(a), q = [F.U[i][0] * c + F.V[i][0] * e, F.U[i][1] * c + F.V[i][1] * e, F.U[i][2] * c + F.V[i][2] * e], id = g.v(add(p, q, r), nrm(add(q, F.T[i], sl)), 0, k / seg, V, col, i ? ao : ao * 0.6, kind, ph, s, 0); if (!i && !k) o = id; }
  }
  for (let i = 0; i < n - 1; i++) for (let k = 0; k < seg; k++) { const a = o + i * S + k; g.q(a, a + 1, a + S + 1, a + S); }
}
// 朝鏡頭的窄帶,細枝用
function ribbon(g, pts, { sw = [0, 0], ph = 0, col, col1 = col, ao = 1, fl = 0 } = {}) {
  const n = pts.length; let o = 0; for (let i = 0; i < n; i++) { const p = pts[i], t = i / (n - 1), T = nrm(sub(pts[min(n - 1, i + 1)], pts[max(0, i - 1)])), s = typeof sw === 'function' ? sw(t) : sw[0] + (sw[1] - sw[0]) * pow(t, 1.5), c = lerp(col, col1, t), r = sqrt(p[3] / 0.25), a = g.v(p, T, -1, -1, t, c, ao, KIND.TWIG, ph, s, fl, r); g.v(p, T, 1, 1, t, c, ao, KIND.TWIG, ph, s, fl, r); if (!i) o = a; else g.q(a - 2, a - 1, a + 1, a); } return o;
}
// 一片葉:兩個三角形,沿中肋對折。d 葉尖方向、m 葉面法線
function leaf(g, p, d, m, L, W, c, { ph = 0, sw = 0, fl = 1, ao = 1, fold = 0.35, wide = 0.42, droop = 0 } = {}) {
  const s = cross(d, m), a = add(p, d, L * wide), e = add(add(p, d, L), m, -L * droop), u = W * 0.5, n0 = nrm(add(m, s, -fold)), n1 = nrm(add(m, s, fold)), h = u * fold;
  const i = g.v(p, m, 0, 0, 0, c, ao * 0.85, KIND.LEAF, ph, sw, fl * 0.4), j = g.v(add(add(a, s, -u), m, h), n1, 0, -1, wide, c, ao, KIND.LEAF, ph, sw, fl), k = g.v(e, m, 0, 0, 1, c, ao, KIND.LEAF, ph, sw, fl), l = g.v(add(add(a, s, u), m, h), n0, 0, 1, wide, c, ao, KIND.LEAF, ph, sw, fl); g.t(i, j, k); g.t(i, k, l);
}
// 省一半的葉:一個三角形,面積與上面相同
function sliver(g, p, d, m, L, W, c, { ph = 0, sw = 0, fl = 1, ao = 1, wide = 0.42 } = {}) { const s = cross(d, m), i = g.v(p, m, 0, 0, 0, c, ao * 0.85, KIND.LEAF, ph, sw, fl * 0.4), j = g.v(add(p, d, L), m, 0, 0, 1, c, ao, KIND.LEAF, ph, sw, fl), k = g.v(add(add(p, d, L * wide), s, W), nrm(add(m, s, 0.3)), 0, 1, wide, c, ao, KIND.LEAF, ph, sw, fl); g.t(i, j, k); }
// 從 p 沿 d 長出去的一段枝:up 往上(正)或往下彎的量,wob 每節偏折
function grow(r, p, d, L, n, r0, r1, { up = 0, wob = 0, toward = null, tk = 0, pw = 1 } = {}) {
  const q = [[...p, r0]], ds = [d]; let c = p, e = d; for (let i = 1; i <= n; i++) { if (wob) e = nrm(add(spin(e, perp(e, r() * TAU), (r() - 0.3) * wob), [0, 0, 0])); e = nrm(add(add(e, [0, 1, 0], up / n), toward ?? [0, 0, 0], tk / n)); c = add(c, e, L / n); q.push([...c, r0 + (r1 - r0) * pow(i / n, pw)]); ds.push(e); } q.dirs = ds; return q;
}
const at = (q, t) => { const x = clamp(t) * (q.length - 1), i = min(q.length - 2, floor(x)), f = x - i; return { p: lerp(q[i], q[i + 1], f), d: nrm(q.dirs ? lerp(q.dirs[i], q.dirs[i + 1], f) : sub(q[i + 1], q[i])) }; };
const lin = (r, g, b) => [sqrt(r), sqrt(g), sqrt(b)];                                                     // 線性反照率 → 存進頂點的值
const vary = (r, c, a, b = a * 0.5) => { const k = 1 + (r() - 0.5) * 2 * a, w = (r() - 0.5) * 2 * b; return [c[0] * k * (1 + w), c[1] * k, c[2] * k * (1 - w)]; };

// ── 枝束:樹冠的單位,沿 +Y 長、大致攤在 XY 平面。近看用整份幾何,遠看用它的照片。擺幅與相位只看區域位置,枝與葉才不會脫開 ──
const COL = { willow: lin(0.40, 0.46, 0.075), willow2: lin(0.54, 0.51, 0.11), whip: lin(0.170, 0.120, 0.045), whip2: lin(0.27, 0.23, 0.070), bare: lin(0.105, 0.080, 0.058), bare2: lin(0.16, 0.120, 0.088), bud: lin(0.33, 0.30, 0.10), elm: lin(0.36, 0.42, 0.13), rbud: lin(0.24, 0.085, 0.055), shrub: lin(0.24, 0.32, 0.075), bamboo: lin(0.105, 0.19, 0.045), bamboo2: lin(0.26, 0.29, 0.10), peach: lin(0.80, 0.47, 0.50), peach2: lin(0.86, 0.70, 0.70), pbud: lin(0.62, 0.16, 0.22), reed: lin(0.43, 0.335, 0.185), reed2: lin(0.30, 0.215, 0.110), sprout: lin(0.20, 0.31, 0.07) };
const SPRAY = {
  // 柳梢:一根主枝帶幾根順著長的長條,葉在兩側互生
  willow(g, r, { L = 1.35, n = 8, gap = 0.046, spread = 1.15 } = {}) {
    const whip = (p, d, l, r0, toward) => {
      const q = grow(r, p, d, l, 4, r0, 0.0012, { toward, tk: 0.55, wob: 0.10 }); ribbon(g, q, { col: vary(r, COL.whip, 0.12), col1: vary(r, COL.whip2, 0.12), fl: 0.06 });
      let side = r() < 0.5 ? 1 : -1; const roll = r() * TAU; for (let s = 0.04 + r() * 0.04; s < 1; s += gap / l * (0.7 + r() * 0.6)) { side = -side; const a = at(q, s), o = perp(a.d, roll + (r() - 0.5) * 1.5 + (side > 0 ? 0 : PI)), d = nrm(add(mul(a.d, 0.80), o, 0.60)), m = nrm(add(cross(cross(a.d, o), d), [0, 0, 1], 0.25)), e = 0.55 + 0.45 * sin(PI * min(1, s * 1.2 + 0.14)), z = (0.052 + 0.036 * r()) * e, c = vary(r, r() < 0.22 ? COL.willow2 : COL.willow, 0.16, 0.05); (r() < 0.3 ? leaf : sliver)(g, a.p, d, m, z, z * 0.25, c, { fl: 0.6 + 0.4 * r(), ao: 0.74 + 0.26 * s }); }
      return q;
    };
    const ax = whip([0, 0, 0], nrm([(r() - 0.5) * 0.12, 1, (r() - 0.5) * 0.12]), L, 0.0052, null); let sd = r() < 0.5 ? 1 : -1;
    for (let i = 0; i < n; i++) { sd = -sd; const s = 0.03 + 0.56 * (i + r() * 0.6) / n, a = at(ax, s), an = (0.24 + 0.26 * r()) * spread * sd, d = nrm(spin(spin(a.d, [0, 0, 1], an), [0, 1, 0], (r() - 0.5) * 1.0)); whip(a.p, d, L * (1 - s) * (0.66 + 0.34 * r()), 0.0036, a.d); }
  },
  // 垂柳的一簾:長條往下,越到梢葉越小
  weep(g, r, { L = 2.3, n = 8, gap = 0.112 } = {}) {
    for (let i = 0; i < n; i++) {
      const x = (i + 0.5 + (r() - 0.5) * 0.7) / n - 0.5, l = L * (0.62 + 0.38 * r()), q = grow(r, [x * 0.16, 0, (r() - 0.5) * 0.10], nrm([x * 0.55, 1, (r() - 0.5) * 0.3]), l, 7, 0.0042, 0.0011, { toward: [0, 1, 0], tk: 1.6, wob: 0.05 }); ribbon(g, q, { col: vary(r, COL.whip2, 0.1), col1: vary(r, COL.willow, 0.1), fl: 0.04 });
      let side = 1; const roll = r() * TAU; for (let s = 0.03 + r() * 0.05; s < 1; s += gap / l * (0.7 + r() * 0.6)) { side = -side; const a = at(q, s), o = perp(a.d, roll + (r() - 0.5) * 1.5 + (side > 0 ? 0 : PI)), d = nrm(add(mul(a.d, 0.88), o, 0.48)), m = nrm(add(cross(cross(a.d, o), d), [0, 0, 1], 0.3)), z = (0.072 + 0.044 * r()) * (1.05 - 0.40 * s); (r() < 0.2 ? leaf : sliver)(g, a.p, d, m, z, z * 0.20, vary(r, r() < 0.3 ? COL.willow2 : COL.willow, 0.15, 0.05), { fl: 0.6 + 0.4 * r(), ao: 0.75 + 0.25 * s }); }
    }
  },
  // 寒林的枯枝:之字形,短枝互生,梢上再分叉;claw:梢往下勾成蟹爪,spur:短刺往上;bud:芽;elm:榆錢
  bare(g, r, { L = 1.0, claw = 0, spur = 0, bud = 0, elm = 0, dense = 1 } = {}) {
    const twig = (p, d, l, r0, lv, side) => {
      const n = lv ? (lv > 1 ? 2 : 3) : 7; let e = d, c = p, z = side; const q = [[...p, r0]], ds = [d]; for (let i = 1; i <= n; i++) { z = -z; e = nrm(spin(e, [0, 0, 1], z * (0.20 + 0.22 * r()) * (lv ? 0.7 : 1))); e = nrm(add(e, [0, -claw * (lv ? 0.55 : 0.15) * i / n + spur * (lv ? 0.35 : 0), (r() - 0.5) * 0.25])); c = add(c, e, l / n * (0.8 + 0.4 * r())); q.push([...c, r0 * (1 - 0.68 * i / n)]); ds.push(e); } q.dirs = ds;
      ribbon(g, q, { col: vary(r, COL.bare, 0.12), col1: vary(r, COL.bare2, 0.15), fl: 0.02 });
      if (lv < 2) { let s0 = 1; for (let i = 1; i <= n; i++) { s0 = -s0; const reps = lv ? (r() < 0.8 ? 1 : 0) : dense > 1 && r() < 0.6 ? 2 : 1; for (let u = 0; u < reps; u++) { const a = at(q, (i - (u ? 0.5 : 0) - 0.15) / n), an = s0 * (u ? -1 : 1) * (0.70 + 0.45 * r()), dd = nrm(add(spin(spin(a.d, [0, 0, 1], an), [0, 1, 0], (r() - 0.5) * 1.6), [0, spur * 0.5, 0])); twig(a.p, dd, l * (lv ? 0.42 : 0.40) * (1.1 - 0.5 * i / n) * (0.7 + 0.6 * r()), r0 * (0.62 - 0.12 * i / n), lv + 1, s0); } } }
      if (bud) for (let i = 1; i <= n; i++) if (r() < bud) { const a = at(q, (i - r() * 0.8) / n), o = perp(a.d, r() * TAU), z1 = 0.014 + 0.010 * r(); sliver(g, a.p, nrm(add(a.d, o, 0.7)), o, z1, z1 * 0.6, vary(r, COL.rbud, 0.2), { fl: 0.1 }); }
      if (elm) for (let i = 1; i <= n; i++) if (r() < elm) { const a = at(q, (i - r() * 0.8) / n); for (let u = 0; u < 3; u++) { const o = perp(a.d, r() * TAU), z1 = 0.026 + 0.015 * r(); sliver(g, add(a.p, o, 0.004), nrm(add(o, a.d, 0.4 + r() * 0.6)), nrm(add(cross(a.d, o), a.d, 0.5)), z1, z1 * 0.8, vary(r, r() < 0.4 ? COL.bud : COL.elm, 0.18), { fl: 0.5, wide: 0.55 }); } }
    };
    twig([0, 0, 0], [0, 1, 0], L, 0.0095, 0, r() < 0.5 ? 1 : -1);
  },
  // 灌木:細條帶小葉
  shrub(g, r, { L = 0.85, n = 7 } = {}) {
    const stem = (p, d, l, r0) => { const q = grow(r, p, d, l, 4, r0, 0.0010, { up: 0.3, wob: 0.22 }); ribbon(g, q, { col: vary(r, COL.whip, 0.15), fl: 0.05 }); let side = 1; for (let s = 0.08; s < 1; s += 0.040 / l * (0.7 + 0.6 * r())) { side = -side; const a = at(q, s), o = perp(a.d, r() * TAU), d = nrm(add(mul(a.d, 0.5), o, 0.85)), z = 0.028 + 0.024 * r(); (r() < 0.4 ? leaf : sliver)(g, a.p, d, nrm(add(cross(cross(a.d, o), d), [0, 0, 1], 0.3)), z, z * 0.42, vary(r, r() < 0.2 ? COL.willow : COL.shrub, 0.2, 0.06), { fl: 0.7, ao: 0.7 + 0.3 * s }); } return q; };
    const ax = stem([0, 0, 0], [0, 1, 0], L, 0.0055); for (let i = 0; i < n; i++) { const s = 0.05 + 0.65 * i / n, a = at(ax, s), d = nrm(spin(spin(a.d, [0, 0, 1], (i % 2 ? 1 : -1) * (0.45 + 0.35 * r())), [0, 1, 0], (r() - 0.5) * 1.6)); stem(a.p, d, L * (1 - s) * (0.55 + 0.35 * r()), 0.0036); }
  },
  // 荊棘:密而亂的細枝,葉少
  bramble(g, r, { L = 0.8 } = {}) {
    for (let i = 0; i < 9; i++) { const l = L * (0.6 + 0.4 * r()), q = grow(r, [(r() - 0.5) * 0.08, 0, (r() - 0.5) * 0.08], nrm([(r() - 0.5) * 0.9, 1, (r() - 0.5) * 0.7]), l, 5, 0.0038, 0.0010, { wob: 0.42, up: -0.25 }); ribbon(g, q, { col: vary(r, COL.bare2, 0.2), col1: vary(r, COL.whip, 0.2), fl: 0.03 }); for (let k = 0; k < 6; k++) { const a = at(q, 0.2 + 0.8 * r()), d = nrm(add(a.d, perp(a.d, r() * TAU), 0.9)), w = grow(r, a.p, d, 0.10 + 0.14 * r(), 2, 0.0020, 0.0008, { wob: 0.4 }); ribbon(g, w, { col: vary(r, COL.bare2, 0.2) }); if (r() < 0.6) { const z = 0.020 + 0.020 * r(); sliver(g, w[2].slice(0, 3), d, perp(d, r() * TAU), z, z * 0.5, vary(r, r() < 0.4 ? COL.reed2 : COL.shrub, 0.25), { fl: 0.6 }); } } }
  },
  // 竹葉:一節三五片成「个」字,略下垂
  bamboo(g, r, { L = 0.75 } = {}) {
    const ax = grow(r, [0, 0, 0], [0, 1, 0], L, 5, 0.0032, 0.0010, { wob: 0.18 }), tuft = (p, d, k) => { for (let i = 0; i < k; i++) { const an = (i - (k - 1) / 2) * (0.42 + 0.1 * r()), e = nrm(add(spin(spin(d, [0, 0, 1], an), [0, 1, 0], (r() - 0.5) * 1.1), [0, 0, (r() - 0.5) * 0.4])), z = 0.095 + 0.07 * r(); leaf(g, p, e, nrm(add(perp(e, r() * 0.8), [0, 0, 1], 1.4)), z, z * 0.145, vary(r, r() < 0.12 ? COL.bamboo2 : COL.bamboo, 0.22, 0.08), { fl: 0.8, wide: 0.30, droop: 0.16, ao: 0.7 + 0.3 * r() }); } };
    ribbon(g, ax, { col: COL.bamboo2, fl: 0.03 }); tuft(ax[5].slice(0, 3), [0, 1, 0], 4); for (let i = 0; i < 9; i++) { const a = at(ax, 0.12 + 0.82 * i / 9), sd = i % 2 ? 1 : -1, d = nrm(spin(spin(a.d, [0, 0, 1], sd * (0.7 + 0.4 * r())), [0, 1, 0], (r() - 0.5) * 1.2)), w = grow(r, a.p, d, 0.10 + 0.14 * r(), 2, 0.0018, 0.0009, { wob: 0.15 }); ribbon(g, w, { col: COL.bamboo2 }); tuft(w[2].slice(0, 3), w.dirs[2], 3 + (r() * 3 | 0)); }
  },
  // 桃花:枝上貼著開,五瓣,間有花苞與新葉
  peach(g, r, { L = 0.85 } = {}) {
    const flower = (p, m, z) => { const a0 = r() * TAU, c = vary(r, r() < 0.45 ? COL.peach2 : COL.peach, 0.08, 0.04); for (let i = 0; i < 5; i++) { const d = nrm(add(perp(m, a0 + i * TAU / 5), m, 0.28 + 0.2 * r())); leaf(g, p, d, nrm(add(m, d, -0.2)), z, z * 0.92, c, { fl: 0.35, wide: 0.62, fold: 0.12 }); } sliver(g, add(p, m, 0.002), perp(m, a0), m, z * 0.3, z * 0.3, COL.pbud, { wide: 0.5 }); };
    const tw = (p, d, l, r0, k) => { const q = grow(r, p, d, l, 4, r0, 0.0014, { wob: 0.28, up: 0.15 }); ribbon(g, q, { col: lin(0.11, 0.055, 0.045), col1: lin(0.17, 0.075, 0.055) }); for (let s = 0.12; s < 1; s += 0.050 / l * (0.6 + 0.9 * r())) { const a = at(q, s), m = nrm(add(add(perp(a.d, r() * TAU), a.d, 0.25), [0, 0.2, 0.25])), e = add(a.p, m, 0.008); if (r() < 0.70) flower(e, m, 0.0180 + 0.0060 * r()); else if (r() < 0.6) sliver(g, e, nrm(add(m, a.d, 0.6)), perp(m), 0.015, 0.014, COL.pbud, { wide: 0.6 }); else { const z = 0.024 + 0.014 * r(); leaf(g, e, nrm(add(a.d, m, 0.8)), m, z, z * 0.26, vary(r, COL.elm, 0.15), { fl: 0.7 }); } } if (k) for (let i = 0; i < k; i++) { const s = 0.12 + 0.6 * i / k, a = at(q, s); tw(a.p, nrm(spin(spin(a.d, [0, 0, 1], (i % 2 ? 1 : -1) * (0.45 + 0.4 * r())), [0, 1, 0], (r() - 0.5) * 1.4)), l * (0.42 + 0.25 * r()), r0 * 0.6, 0); } };
    tw([0, 0, 0], [0, 1, 0], L, 0.0065, 6);
  },
  // 蘆葦:去年的枯稈、殘穗與垂下的枯葉,腳邊冒新芽
  reed(g, r, { L = 2.0, n = 11 } = {}) {
    for (let i = 0; i < n; i++) {
      const l = L * (0.55 + 0.45 * r()), x = (r() - 0.5) * 0.84, q = grow(r, [x, -0.05, (r() - 0.5) * 0.40], nrm([x * 0.05 + (r() - 0.5) * 0.15, 1, (r() - 0.5) * 0.18]), l, 6, 0.0050, 0.0020, { wob: 0.05 }), cc = vary(r, r() < 0.4 ? COL.reed2 : COL.reed, 0.20); ribbon(g, q, { col: mul(cc, 0.86), col1: cc, fl: 0.03 });
      for (let k = 0; k < 4; k++) { const s = 0.22 + 0.64 * r(), a = at(q, s), o = perp(a.d, r() * TAU), z = 0.20 + 0.24 * r(), w = grow(r, a.p, nrm(add(a.d, o, 0.55)), z, 3, 0.0060, 0.0009, { up: -1.5 }); ribbon(g, w, { col: vary(r, COL.reed, 0.2), col1: vary(r, COL.reed2, 0.2), fl: 0.25 }); }
      if (r() < 0.62) for (let k = 0; k < 9; k++) { const e = at(q, 0.86 + 0.14 * k / 9), w = grow(r, e.p, nrm(add(e.d, perp(e.d, k * 2.4), 0.28)), 0.10 + 0.08 * r(), 2, 0.0065, 0.0018, { up: -0.5, toward: [1, 0, 0], tk: 0.4 }); ribbon(g, w, { col: vary(r, lin(0.42, 0.34, 0.25), 0.15), fl: 0.35 }); }
    }
    for (let i = 0; i < 14; i++) { const x = (r() - 0.5) * 0.86, z = 0.22 + 0.46 * r(), w = grow(r, [x, -0.03, (r() - 0.5) * 0.40], nrm([x * 0.5 + (r() - 0.5) * 0.3, 1, (r() - 0.5) * 0.4]), z, 3, 0.0080, 0.0012, { up: -0.35 }); ribbon(g, w, { col: vary(r, COL.sprout, 0.15), col1: vary(r, COL.shrub, 0.15), fl: 0.2 }); }
  },
};
// 枝束內的擺幅(0 根 → 1 梢)與相位差
const localSway = (k, x, y, h) => [clamp(y / h), 0.10 * x / h + (k === 'weep' ? 0.34 : 0.06) * clamp(y / h)];

// 各種枝束的樣本:[參數, 幾份]。w、h 是貼片涵蓋的公尺數(原點在底邊中央)
const PROTO = { willow: [{}, 5], weep: [{}, 4], bare: [{ claw: 1, bud: 0.35 }, 4], spur: [{ spur: 0.55, bud: 0.25, dense: 1, L: 0.85 }, 3], elm: [{ elm: 0.7, claw: 0.3 }, 3], shrub: [{}, 3], bramble: [{}, 2], bamboo: [{}, 3], peach: [{}, 3], reed: [{}, 2] };
const GEN = { spur: 'bare', elm: 'bare' };
let protos = null;
function makeProtos() {
  const P = {}; let cell = 0; for (const k in PROTO) { const [o, n] = PROTO[k]; P[k] = []; for (let i = 0; i < n; i++) {
    const g = new Buf(1024); SPRAY[GEN[k] ?? k](g, rng(1000 + cell * 77), o); let hy = 0, hx = 0; for (let v = 0; v < g.n; v++) { hy = max(hy, g.P[v * 3 + 1]); hx = max(hx, abs(g.P[v * 3])); }
    const h = max(hy * 1.02, hx * 4 * 1.02), w = h / 2, NB = 6, ext = Array.from({ length: NB }, () => [0, 0]); // 貼片分段的左右界,少畫空白
    for (let v = 0; v < g.n; v++) { const x = g.P[v * 3], y = g.P[v * 3 + 1], b = clamp(floor(y / h * NB), 0, NB - 1), [s, p] = localSway(k, x, y, hy); ext[b][0] = min(ext[b][0], x); ext[b][1] = max(ext[b][1], x); g.A[v * 4 + 1] = (p - floor(p)) * 255; g.A[v * 4 + 2] = s * 255; }
    P[k].push({ k, g, cell: cell++, w, h, top: hy * 1.01, ext }); } } return P;
}

// ── 一株植物的骨架:距離場木質 + 細枝 + 枝束的擺放 ──
class Tree {
  constructor(seed, o = {}) { this.r = rng(seed); this.W = new Wood(seed + 1); this.limbs = []; this.sp = []; this.crown = [0, 5, 0]; this.R = 4; this.perch = []; Object.assign(this, { col: [0.5, 0.5, 0.5], h: [0.06, 0.13, 0.26], keep: 0.72, bend: 0.55, fill: 2, ...o }); }
  limb(q, o = {}) { this.limbs.push({ q, lv: 0, sw: [0, 0.1], ph: 0, ...o }); return q; }
  // 擺一束枝:沿 d 長,roll 繞軸角;s0、s1 擺幅
  hang(kind, p, d, s, { s0 = 0.1, s1 = 0.3, ph = 0, roll = this.r() * TAU, tint = 1, x = null } = {}) { const V = protos[kind], y = nrm(d), X = x ? nrm(add(x, y, -dot(x, y))) : perp(y, roll), Z = cross(X, y), k = 0.90 + 0.2 * this.r(), w = (this.r() - 0.5) * 0.06, t = Array.isArray(tint) ? tint : [tint, tint, tint]; this.sp.push({ pr: V[floor(this.r() * V.length)], p, X, Y: y, Z, s, s0, s1, ph, tint: [t[0] * k * (1 + w), t[1] * k, t[2] * k * (1 - w)] });
    for (let i = 0; i < this.fill; i++) { const d2 = nrm(spin(y, perp(y, this.r() * TAU), 0.18 + 0.30 * this.r())), X2 = perp(d2, this.r() * TAU), k2 = 0.88 + 0.24 * this.r(); this.sp.push({ pr: V[floor(this.r() * V.length)], p, X: X2, Y: d2, Z: cross(X2, d2), s: s * (0.80 + 0.3 * this.r()), s0, s1, ph, tint: t.map(v => v * k2), only: 1 }); } }
  root(n, r, L = 1, bias = null) {
    const R = this.r; for (let i = 0; i < n; i++) {
      const a = (i + R() * 0.7) / n * TAU, d = [cos(a), 0, sin(a)], k = L * (0.55 + 0.75 * R()) * (bias ? 1 + 0.9 * max(0, dot(d, bias)) : 1), w = 0.75 + 0.5 * R(), q = [[d[0] * r * 0.35, 1.0 * r + 0.25 * R(), d[2] * r * 0.35, r * 0.34 * w], [d[0] * r * 0.78, 0.36 * r, d[2] * r * 0.78, r * 0.30 * w]]; let c = [d[0] * r * 1.12, 0.05 + 0.05 * R(), d[2] * r * 1.12], e = d; q.push([...c, r * 0.20 * w]);
      for (let j = 1; j <= 4; j++) { e = nrm(spin(e, [0, 1, 0], (R() - 0.5) * 1.3)); c = add(c, e, 0.27 * k); q.push([c[0], 0.05 - 0.045 * j * j * (0.55 + 0.4 * R()) + (j < 3 ? 0.05 * R() : 0), c[2], r * w * (0.20 - 0.040 * j)]); }
      this.W.chain(q, { k: r * 0.30, lobe: 0.12, gr: 0.02, gn: 3, step: 0.24, root: true });
    }
  }
  // 沿主幹 h 高處、方位 az 的表面點
  side(q, h, az) { let b = 0; for (let i = 0; i < q.length; i++) if (abs(q[i][1] - h) < abs(q[b][1] - h)) b = i; const d = [cos(az), 0, sin(az)]; return { p: add(q[b], d, q[b][3] * 0.98), d }; }

  ao(p) { const c = this.crown, d = hypot(p[0] - c[0], (p[1] - c[1]) * 1.1, p[2] - c[2]) / this.R, up = clamp((p[1] - c[1]) / this.R * 0.5 + 0.5); return clamp(0.42 + 0.50 * sstep(0.15, 0.95, d) + 0.14 * up, 0, 1); }
  // 第 lv 級的網格
  build(lv) {
    const g = new Buf(8192), r = rng(5), H = this.h[lv]; if (this.W.ch.length) this.W.mesh(g, H, { fine: lv === 0, rmin: H * 0.62, col: this.col });
    // 比格子細的枝梢,距離場取不到,接著用圓管(最遠一級用窄帶)畫完
    for (const c of this.W.ch) {
      if (c.root) continue; const n = c.q.length; let k = c.rmax < H * 0.62 ? 0 : c.q.findIndex(p => p[3] < H * 1.05); if (k < 0 || k >= n - 1) continue; k = max(0, k - 1); const L0 = c.L[k] / c.len, sw = t => c.sw[0] + (c.sw[1] - c.sw[0]) * pow(L0 + (1 - L0) * t, 1.5), q = c.q.slice(k).filter((_, i, a) => !lv || i % (lv + 1) === 0 || i === a.length - 1), a = this.ao(q[q.length >> 1]) * 0.95;
      if (lv === 2) ribbon(g, q, { sw, ph: c.ph, col: this.twig ?? COL.bare, ao: a }); else tube(g, q, lv ? 5 : 7, { sw, ph: c.ph, col: this.tubeCol ?? this.col, ao: a, v0: c.V[k] });
    }
    const m = lv ? 2 : 1; for (const { q, lv: k, sw, ph, col, kind, seg } of this.limbs) {
      if (lv === 2 && k > 0) continue; const p = lv ? q.filter((_, i) => i % m === 0 || i === q.length - 1) : q, n = lv === 0 ? (seg ?? (k ? 4 : 6)) : 4, a = this.ao(q[q.length >> 1]) * 0.95;
      if (lv === 2 || (lv === 1 && k > 0) || q[0][3] < 0.007) ribbon(g, p, { sw, ph, col: col ?? this.twig ?? COL.bare, ao: a }); else tube(g, p, n, { sw, ph, col: kind === KIND.STEM ? col : this.tubeCol ?? this.col, ao: a, flare: 0.22, kind: kind ?? KIND.BARK });
    }
    const K = this.keep; for (const s of this.sp) {
      if (lv === 2 && r() > K) continue; const f = lv === 2 ? s.s / sqrt(K) * 0.96 : s.s, a = this.ao(add(s.p, s.Y, s.pr.h * s.s * 0.6)), o = { s0: s.s0, s1: s.s1, ph: s.ph, tint: s.tint, ao: a, crown: this.crown, bend: this.bend, rs: f };
      if (lv === 0 && !s.only) g.add(s.pr.g, s.p, mul(s.X, f), mul(s.Y, f), mul(s.Z, f), o); else card(g, s, f, lv === 2 ? 2 : 3, o);
    }
    return g;
  }
}
// 枝束的貼片:依樣本每段的左右界收窄
function card(g, s, f, rows, { s0, s1, ph, tint, ao, crown, bend }) {
  if (f > s.s) s = { ...s, p: add(s.p, s.Y, -(f - s.s) * s.pr.h * 0.62) };
  const { pr } = s, NB = pr.ext.length, col = tint.map(t => t * 0.5), idx = []; let N = s.Z; const mid = add(s.p, s.Y, pr.h * f * 0.5), c = nrm(sub(mid, crown)); if (dot(N, c) < 0) N = mul(N, -1);
  for (let j = 0; j < rows; j++) {
    const t = j / (rows - 1), b = t * NB, a0 = max(0, floor(b - NB / (rows - 1))), a1 = min(NB - 1, Math.ceil(b + NB / (rows - 1)) - 1); let x0 = 0, x1 = 0; for (let i = a0; i <= a1; i++) { x0 = min(x0, pr.ext[i][0]); x1 = max(x1, pr.ext[i][1]); } x0 = max(-pr.w / 2, x0 * 1.03 - 0.01); x1 = min(pr.w / 2, x1 * 1.03 + 0.01); const y = t * pr.top, bow = 0.05 * f * sin(t * PI);
    for (const x of [x0, x1]) { const p = add(add(add(s.p, s.X, x * f), s.Y, y * f), s.Z, bow), cn = nrm(sub(p, crown)), n = nrm(add(mul(N, 1 - bend), cn, bend)), [ls, lp] = localSway(pr.k, x, y, pr.top); idx.push(g.v(p, n, 0, (pr.cell % 8 + 0.5 + x / pr.w) / 8, (floor(pr.cell / 8) + 1 - y / pr.h) / 4, col, ao, KIND.CARD, ph + lp, s0 + (s1 - s0) * ls, 0.25)); }
    if (j) { const k = idx.length; g.q(idx[k - 4], idx[k - 3], idx[k - 1], idx[k - 2]); }
  }
}

// ── 各種樹 ──
const WCOL = { willow: [0.475, 0.455, 0.425], weep: [0.50, 0.49, 0.47], bare: [0.44, 0.42, 0.40], old: [0.40, 0.375, 0.35], peach: [0.40, 0.33, 0.30] };

// 截頂老柳。trunk、limbs:[[x, y, z, r], ...];burls:[高, 方位, 半徑];heads:{ p, r, n, el, L, dir }
function pollard(seed, o) {
  const T = new Tree(seed, { col: WCOL.willow, twig: COL.whip, tubeCol: [0.50, 0.47, 0.41], h: o.h ?? [0.062, 0.130, 0.28] }), r = T.r, W = T.W, tr = W.chain(o.trunk, { tw: o.tw ?? 0.5, lobe: 0.10, ln: 3, gr: o.gr ?? 0.12, gn: 6, k: 0.22 });
  for (const l of o.limbs ?? []) W.chain(l, { tw: 0.6, lobe: 0.10, gr: 0.07, gn: 4, k: 0.20 }); if (o.roots) T.root(o.roots[0], o.trunk[1][3], o.roots[1] ?? 1, o.roots[2]);
  for (const [h, az, R, n] of o.burls ?? []) { const s = T.side(tr.q, h, az); W.burl(s.p, s.d, R, n ?? 7); } for (const c of o.cuts ?? []) W.cut(c, c[3], 0.08);
  const all = o.heads, cx = all.reduce((a, h) => add(a, h.p, 1 / all.length), [0, 0, 0]); T.crown = [cx[0], cx[1] + 0.9, cx[2]]; T.R = 4.1;
  for (const H of all) {
    const ax = nrm(H.dir ?? [0, 1, 0]), bx = perp(ax), bz = cross(ax, bx), [e0, e1] = H.el ?? [-0.10, 1.35], [L0, L1] = H.L ?? [2.5, 3.4]; W.ball(H.p, H.r * 0.90, H.r * 0.40); if (H.r > 0.28) for (let i = 0; i < 9; i++) { const a = i * TAU / 9 + r() * 0.5, d = nrm(add(add(mul(bx, cos(a)), bz, sin(a)), ax, -0.15 + 0.55 * r())); W.ball(add(H.p, d, H.r * (0.92 + 0.16 * r())), H.r * (0.30 + 0.16 * r()), H.r * 0.12); }
    for (let i = 0; i < H.n; i++) {
      const az = i * 2.39996 + r() * 0.7, el = Math.asin(mixf(sin(e0), sin(e1), (i + 0.5) / H.n)), l = dirAE(az, el), d = nrm(add(add(mul(bx, l[0]), ax, l[1]), bz, l[2])), p0 = add(H.p, d, H.r * 0.72); if (H.r > 0.16 && i % 2) W.ball(p0, H.r * (0.22 + 0.20 * r()), H.r * 0.14);
      const L = mixf(L0, L1, r()) * (1 - 0.12 * abs(sin(el))), ph = r(), r0 = (0.014 + 0.012 * r() * r()) * (H.k ?? 1), q = grow(r, p0, d, L, 8, r0, r0 * 0.40, { up: 0.75 * (1 - max(0, d[1])) * (H.lift ?? 1), wob: 0.13 }), sw = t => 0.20 * pow(t, 1.5); T.limb(q, { sw: [0, 0.20], ph }); if (i % 6 === 0) T.perch.push(at(q, 0.35).p);
      let roll = r() * TAU; const m = r() < 0.45 ? 3 : 2; for (let k = 0; k < m; k++) {
        const s = 0.24 + 0.52 * (k + 0.5 * r()) / m, a = at(q, s), d2 = nrm(spin(a.d, perp(a.d, roll += 2.2 + r()), 0.32 + 0.20 * r())), l2 = L * (0.60 - 0.34 * s) * (0.8 + 0.35 * r()), b = grow(r, a.p, d2, l2, 4, r0 * (1 - 0.60 * s) * 0.74, 0.0055, { up: 0.12, wob: 0.12 }), sb = t => sw(s) + 0.10 * pow(t, 1.5); T.limb(b, { lv: 1, sw: [sw(s), sw(s) + 0.10], ph });
        const tip = at(b, 0.92), md = at(b, 0.42), S = 0.92 + 0.2 * r(); T.hang('willow', tip.p, tip.d, S, { s0: sb(0.92), s1: sb(1) + 0.16, ph }); T.hang('willow', md.p, nrm(spin(md.d, perp(md.d, r() * TAU), 0.40)), S * 0.94, { s0: sb(0.42), s1: sb(0.42) + 0.18, ph });
      }
      const e = at(q, 0.93); T.hang('willow', e.p, e.d, 1.0 + 0.15 * r(), { s0: sw(0.93), s1: 0.36, ph }); const f = at(q, 0.70); if (r() < 0.6) T.hang('willow', f.p, nrm(spin(f.d, perp(f.d, r() * TAU), 0.35)), 0.95, { s0: sw(0.70), s1: 0.30, ph });
    }
  }
  if (o.spike) { const s = o.spike, q = W.chain(s, { lobe: 0.16, gr: 0.09, gn: 4, k: 0.12, tw: 0.3 }), e = s[s.length - 1]; for (let i = 0; i < 3; i++) W.cut(add(e, [(r() - 0.5) * 0.2, 0.06 + 0.1 * r(), (r() - 0.5) * 0.2]), 0.10 + 0.07 * r(), 0.03); T.perch.push([e[0], e[1] - 0.05, e[2]]); }
  return T;
}

// 沒截頂的小柳:細幹上分幾枝,枝束成扇
function fanWillow(seed, { stems, L = [1.7, 2.4], n = 5, k = 1 }) {
  const T = new Tree(seed, { col: WCOL.willow, twig: COL.whip, tubeCol: [0.48, 0.46, 0.40], h: [0.05, 0.10, 0.20] }), r = T.r, W = T.W; let c = [0, 0, 0]; for (const s of stems) c = add(c, s[s.length - 1], 1 / stems.length); T.crown = [c[0], c[1] + 0.6, c[2]]; T.R = 2.9 * k; if (stems[0][0][3] > 0.12) T.root(5, stems[0][1][3], 0.6);
  for (const s of stems) { W.chain(s, { tw: 0.4, lobe: 0.07, gr: 0.03, gn: 4, k: 0.09 }); const e = s[s.length - 1], f = nrm(sub(e, s[s.length - 2])); for (let i = 0; i < n; i++) { const ph = r(), d = nrm(add(spin(perp(f, i * 2.4 + r()), f, 0), f, 0.55 + 0.9 * r())), l = mixf(L[0], L[1], r()), q = grow(r, add(e, f, -0.12 * r()), d, l, 6, e[3] * (0.42 + 0.16 * r()), 0.007, { up: 0.5, wob: 0.16 }); T.limb(q, { sw: [0.01, 0.16], ph }); if (!i) T.perch.push(at(q, 0.4).p);
    for (let j = 0; j < 4; j++) { const s2 = 0.30 + 0.17 * j, a = at(q, s2), d2 = nrm(spin(a.d, perp(a.d, j * 2.2 + r() * 1.2), 0.42 + 0.2 * r())); T.hang('willow', a.p, d2, (0.86 + 0.25 * r()) * k, { s0: 0.03 + 0.12 * s2, s1: 0.28, ph }); } const t = at(q, 0.96); T.hang('willow', t.p, t.d, 1.0 * k, { s0: 0.15, s1: 0.32, ph }); } }
  return T;
}

// 垂柳:大枝上揚,小枝翻過來往下掛
function weeping(seed, { trunk, H, R, n = 7, burls = [] }) {
  const T = new Tree(seed, { col: WCOL.weep, twig: COL.whip, tubeCol: [0.48, 0.46, 0.40], h: [0.068, 0.13, 0.26], bend: 0.6 }), r = T.r, W = T.W, tr = W.chain(trunk, { tw: 0.45, lobe: 0.09, gr: 0.09, gn: 6, k: 0.2 }), e = trunk[trunk.length - 1]; T.root(6, trunk[1][3], 0.9); for (const [h, az, B] of burls) { const s = T.side(tr.q, h, az); W.burl(s.p, s.d, B, 6); } T.crown = [e[0], mixf(e[1], H, 0.45), e[2]]; T.R = R;
  for (let i = 0; i < n; i++) {
    const az = i * 2.39996 + r() * 0.5, up = i / n, el = 0.60 + 0.72 * up, L = (H - e[1]) * (0.74 + 0.16 * up), d = dirAE(az, el), ph0 = r(), b = grow(r, add(e, [0, -0.25 * r(), 0]), d, L, 7, e[3] * (0.44 - 0.12 * up), 0.016, { up: 0.12, wob: 0.13, pw: 0.75 }), sb = t => 0.07 * pow(t, 1.5); W.chain(b, { lobe: 0.04, k: 0.10, sw: [0, 0.07], ph: ph0, step: 0.3 }); T.perch.push(at(b, 0.5).p);
    for (let j = 0; j < 7; j++) { const tip = j > 4, s = tip ? 0.97 : 0.30 + 0.60 * (j + 0.4 * r()) / 5, a = at(b, s), o = perp(a.d, j * 2.4 + r()), out = tip ? [cos(az + (j === 5 ? 0.7 : -0.8 - 1.4 * up)), 0, sin(az + (j === 5 ? 0.7 : -0.8 - 1.4 * up))] : nrm(add([a.d[0], 0, a.d[2]], [o[0], 0, o[2]], 0.9)), l = R * (0.60 - 0.18 * s) * (tip ? 0.55 + 0.6 * r() : 0.78 + 0.4 * r()), ph = ph0 + r() * 0.1, q = grow(r, a.p, nrm([out[0], tip ? 1.05 + 0.5 * r() : 0.62 + 0.45 * r(), out[2]]), l, 8, 0.017, 0.0050, { up: tip ? -2.5 : -1.95, wob: 0.10, toward: out, tk: tip ? 0.5 : 0 }); T.limb(q, { sw: [sb(s), sb(s) + 0.14], ph });
      const m = tip ? 5 : 4, t0 = tip ? 0.05 : 0.26; for (let k = 0; k < m; k++) { const t = t0 + (1 - t0) * (k + 0.4 * r()) / m, c = at(q, t), h = c.p[1] - 0.6, x = nrm([-c.d[2] + (r() - 0.5), 0, c.d[0] + (r() - 0.5)]); T.hang('weep', c.p, nrm([c.d[0] * 0.42 + (r() - 0.5) * 0.15, -1, c.d[2] * 0.42 + (r() - 0.5) * 0.15]), clamp(h / 2.6, 0.45, 1.3) * (0.74 + 0.4 * r()), { s0: sb(s) + 0.14 * pow(t, 1.5), s1: 0.75, ph, x }); } }
  }
  return T;
}

// 寒林的大枝:之字形,一節一岔;粗的進距離場,細的是圓管,末端掛枯枝束
function bough(T, p, d, L, r0, lv, o, ph, sw0 = 0) {
  const r = T.r, n = max(3, round(L / 0.5)), q = [[...p, r0]], ds = [d], r1 = r0 * 0.42; let e = d, c = p, z = r() < 0.5 ? 1 : -1; const ax = perp(d, r() * TAU);
  for (let i = 1; i <= n; i++) { z = -z; e = nrm(spin(e, nrm(add(ax, e, -dot(ax, e))), z * (o.zig ?? 0.3) * (0.5 + r()))); e = nrm(add([e[0], e[1] * (1 - (o.flat ?? 0.3) * (lv ? 0.8 : 0.35)), e[2]], [0, 1, 0], (o.up ?? 0.2) / n)); c = add(c, e, L / n * (0.8 + 0.4 * r())); q.push([...c, r0 + (r1 - r0) * i / n]); ds.push(e); } q.dirs = ds;
  const sw1 = sw0 + 0.015 * L * (lv + 1), swa = t => sw0 + (sw1 - sw0) * pow(t, 1.5); if (r0 > 0.042) T.W.chain(q, { lobe: 0.10, gr: r0 > 0.10 ? 0.03 : 0, gn: 4, k: r0 * 0.9, tw: 0.5, sw: [sw0, sw1], ph, step: 0.25 }); else T.limb(q, { lv: r0 > 0.02 ? 0 : 1, sw: [sw0, sw1], ph }); if (r0 > 0.03 && r() < 0.5) T.perch.push(at(q, 0.6).p);
  let roll = r() * TAU; const hang = (a, dd, s, t) => T.hang(o.spray, a, dd, s * (o.ss ?? 1), { s0: swa(t), s1: swa(t) + 0.07, ph });
  for (let i = 1; i <= n; i++) { const t = (i - 0.1) / n, a = at(q, t); roll += 2.4 + r() * 0.8; const dd = nrm(add(spin(a.d, perp(a.d, roll), (o.ang ?? 0.85) * (0.8 + 0.4 * r())), [0, 1, 0], o.rise ?? 0.15));
    if (lv < o.lv && i < n && t > (lv ? 0.15 : o.t0 ?? 0.3)) bough(T, a.p, dd, L * (o.ratio ?? 0.55) * (1.15 - 0.5 * t) * (0.75 + 0.5 * r()), q[i][3] * 0.66, lv + 1, o, ph + r() * 0.06, swa(t)); else if (lv && t > 0.25) hang(a.p, dd, 0.70 + 0.35 * r(), t); }
  const t = at(q, 0.97); hang(t.p, t.d, 0.95 + 0.2 * r(), 1); if (lv < o.lv) hang(at(q, 0.8).p, nrm(spin(t.d, perp(t.d, r() * TAU), 0.6)), 0.8, 0.8);
}
// 寒林。trunks:每根主幹;tops:從幹上長的大枝 [幹號, 位置 t, 方位, 仰角, 長, 粗]
function bareTree(seed, { trunks, tops, o, crown, R, knots = [], roots = [5, 0.7], stub = null, col = WCOL.bare }) {
  const T = new Tree(seed, { col, twig: COL.bare, tubeCol: mul(col, 0.92), h: [0.056, 0.11, 0.2], bend: 0.45, crown, R, fill: o.fill ?? 2 }), r = T.r, W = T.W, C = trunks.map(t => W.chain(t, { tw: 0.35, lobe: 0.09, gr: 0.045, gn: 5, k: 0.14, step: 0.25 })); if (roots) T.root(roots[0], trunks[0][1][3], roots[1]);
  for (const [i, h, az, R2] of knots) { const s = T.side(C[i].q, h, az); W.ball(s.p, R2, 0.08); W.cut(add(s.p, s.d, R2 * 0.95), R2 * 0.5, 0.03); } if (stub) { W.chain(stub, { lobe: 0.16, gr: 0.05, gn: 4, k: 0.1 }); const e = stub[stub.length - 1]; for (let i = 0; i < 3; i++) W.cut(add(e, [(r() - 0.5) * 0.16, 0.05 + 0.08 * r(), (r() - 0.5) * 0.16]), 0.08 + 0.05 * r(), 0.02); }
  for (const [i, t, az, el, L, k] of tops) { const a = at(C[i].q, t); bough(T, a.p, dirAE(az, el), L, k, 0, o, r()); } return T;
}

function shrubTree(seed, kind) {
  const T = new Tree(seed, { twig: COL.whip, keep: 0.5, bend: 0.6 }), r = T.r; T.W.ch.length = 0;
  if (kind === 'shrub') { T.crown = [0, 0.6, 0]; T.R = 1.3; for (let i = 0; i < 12; i++) { const az = i * 2.4 + r(), d = dirAE(az, 0.75 + 0.65 * r()), ph = r(), L = 0.9 + 0.7 * r(), q = grow(r, [cos(az) * 0.12 * r(), -0.12, sin(az) * 0.12 * r()], d, L, 5, 0.011 + 0.006 * r(), 0.004, { up: 0.25, wob: 0.25 }); T.limb(q, { sw: [0, 0.10], ph, seg: 4 }); for (let k = 0; k < 4; k++) { const t = 0.30 + 0.225 * k, a = at(q, t); T.hang('shrub', a.p, nrm(spin(a.d, perp(a.d, k * 2.4 + r()), k === 3 ? 0.1 : 0.55)), 0.72 + 0.35 * r(), { s0: 0.10 * t, s1: 0.20, ph }); } } }
  else { T.crown = [0, 0.2, 0]; T.R = 0.95; for (let i = 0; i < 26; i++) { const az = i * 2.4 + r(), el = 0.35 + 1.1 * r(), rr = 0.38 * sqrt(r()); T.hang('bramble', [cos(az) * rr, -0.06, sin(az) * rr], dirAE(az, el), 0.8 + 0.6 * r(), { s0: 0, s1: 0.10, ph: r() }); } }
  return T;
}
function bambooTree(seed) {
  const T = new Tree(seed, { twig: COL.bamboo2, bend: 0.45 }), r = T.r; T.crown = [0, 2.8, 0]; T.R = 2.6;
  for (let i = 0; i < 17; i++) { const az = i * 2.4, rr = 0.95 * sqrt((i + 0.5) / 17), H = 4.0 + 2.0 * r(), ph = r(), p = [cos(az) * rr, -0.1, sin(az) * rr], n = 14, q = grow(r, p, nrm([cos(az) * 0.10 + (r() - 0.5) * 0.08, 1, sin(az) * 0.10 + (r() - 0.5) * 0.08]), H, n, 0.024, 0.005, { up: -0.10, toward: [cos(az), -0.3, sin(az)], tk: 0.42 }), nodes = []; for (let k = 0; k < q.length; k++) { const a = q[k]; if (k && k < n) nodes.push([a[0], a[1] - 0.02, a[2], a[3]], [a[0], a[1], a[2], a[3] * 1.16], [a[0], a[1] + 0.02, a[2], a[3]]); else nodes.push(a); }
    const c = vary(r, r() < 0.25 ? COL.bamboo2 : lin(0.13, 0.20, 0.06), 0.15); T.limb(nodes, { sw: [0, 0.30], ph, col: c, kind: KIND.STEM, seg: 6 }); for (let k = 3; k <= n; k++) { const t = k / n, a = at(q, t), out = perp(a.d, k * 2.6 + r()); for (let u = 0; u < (k > 5 ? 2 : 1); u++) T.hang('bamboo', a.p, nrm(add(mul(out, u ? -1 : 1), [0, 1, 0], 0.30 + 0.5 * r() + (k === n ? 1.5 : 0))), 0.75 + 0.45 * r(), { s0: 0.30 * pow(t, 1.5), s1: 0.30 * pow(t, 1.5) + 0.12, ph }); } }
  return T;
}
function peachTree(seed) {
  const T = new Tree(seed, { col: WCOL.peach, twig: lin(0.12, 0.06, 0.05), h: [0.036, 0.08, 0.16], bend: 0.5 }), r = T.r, W = T.W; T.crown = [0.1, 2.2, 0]; T.R = 2.2; W.chain([[0, -0.3, 0, 0.17], [0.02, 0.15, 0, 0.135], [0.14, 0.55, 0.03, 0.12], [0.10, 0.95, 0.05, 0.13]], { tw: 0.8, lobe: 0.10, gr: 0.03, gn: 4, k: 0.08 }); T.root(5, 0.135, 0.45); W.ball([0.22, 0.6, 0.06], 0.07, 0.05);
  for (let i = 0; i < 5; i++) { const az = i * TAU / 5 + r() * 0.5, ph = r(), b = grow(r, [0.10, 0.88, 0.05], dirAE(az, 0.62 + 0.3 * r()), 1.5 + 0.5 * r(), 5, 0.062, 0.024, { up: 0.35, wob: 0.42 }); W.chain(b, { lobe: 0.09, k: 0.05, sw: [0, 0.04], ph, step: 0.2 }); T.perch.push(at(b, 0.7).p); for (let j = 0; j < 5; j++) { const t = 0.30 + 0.70 * j / 5, a = at(b, t), d = nrm(add(spin(a.d, perp(a.d, j * 2.4 + r()), 0.75), [0, 1, 0], 0.3)), q = grow(r, a.p, d, 0.75 + 0.4 * r(), 4, 0.016, 0.006, { wob: 0.35, up: 0.2 }); T.limb(q, { lv: 1, sw: [0.03 * t, 0.07], ph }); for (let k = 0; k < 3; k++) { const s = 0.35 + 0.31 * k, c = at(q, s); T.hang('peach', c.p, nrm(spin(c.d, perp(c.d, k * 2.4 + r()), k === 2 ? 0.1 : 0.6)), 0.85 + 0.3 * r(), { s0: 0.03 * t + 0.04 * s, s1: 0.13, ph }); } } const e = at(b, 0.98); T.hang('peach', e.p, e.d, 1.0, { s0: 0.04, s1: 0.13, ph }); }
  return T;
}
function reedClump(seed) { const T = new Tree(seed, { twig: COL.reed, keep: 0.5, bend: 0.3 }), r = T.r; T.crown = [0, 0.4, 0]; T.R = 1.7; for (let i = 0; i < 9; i++) { const a = i * 2.4 + r(), rr = 0.80 * sqrt((i + 0.3) / 9); T.hang('reed', [cos(a) * rr, 0, sin(a) * rr], nrm([cos(a) * 0.05, 1, sin(a) * 0.05]), 0.78 + 0.34 * r(), { s0: 0, s1: 0.32, ph: r() * 0.3 }); } return T; }

// 對照原畫的六株老柳(s02 柳林四株、s10 卦攤旁的大柳、s07 橋南帶斷樁的一株),兩種小柳、兩種垂柳、四種寒林
const SPECIES = {
  willowA: () => pollard(11, { trunk: [[0, -0.5, 0, 0.72], [0.02, 0.25, 0, 0.58], [-0.10, 1.1, 0.03, 0.47], [-0.13, 2.0, 0, 0.44], [-0.05, 3.0, 0.02, 0.41], [0, 3.9, 0, 0.44]], tw: 0.55, roots: [7, 1.15, [1, 0, 0.2]], burls: [[1.40, 3.0, 0.42, 9], [1.75, 2.6, 0.26, 6], [1.50, 0.10, 0.32, 7], [1.15, 0.45, 0.22, 5], [2.75, 0.1, 0.24, 6], [0.95, 1.7, 0.20, 5]], heads: [{ p: [0, 4.12, 0], r: 0.50, n: 25, el: [-0.12, 1.4], L: [2.6, 3.5] }] }),
  willowB: () => pollard(23, { trunk: [[0.55, -0.5, 0, 0.60], [0.42, 0.2, 0, 0.48], [0.12, 1.0, 0.05, 0.44], [-0.02, 1.8, 0.06, 0.52], [0.10, 2.6, 0, 0.42], [-0.02, 3.3, -0.04, 0.38], [-0.12, 3.9, 0, 0.42]], tw: 0.9, gr: 0.15, roots: [6, 1.0, [1, 0, 0]], burls: [[1.60, 0.2, 0.46, 9], [1.25, 0.6, 0.30, 7], [1.35, 2.8, 0.38, 8], [1.95, 1.5, 0.32, 7], [1.70, 4.4, 0.30, 6], [2.75, 0.3, 0.27, 6]], heads: [{ p: [-0.14, 4.08, 0], r: 0.48, n: 25, el: [-0.18, 1.4], L: [2.6, 3.5] }] }),
  willowC: () => pollard(37, { trunk: [[0.85, -0.5, 0.05, 0.58], [0.70, 0.2, 0.05, 0.48], [0.38, 1.2, 0, 0.43], [0.08, 2.2, 0, 0.42], [-0.18, 3.2, 0, 0.44], [-0.28, 3.7, 0, 0.46]], tw: 1.15, gr: 0.17, roots: [6, 0.9, [0.7, 0, 0.7]], burls: [[2.9, 0.2, 0.22, 6], [3.3, 2.9, 0.30, 7], [1.7, 1.2, 0.15, 5]], cuts: [[0.62, 1.05, 0.40, 0.20], [0.56, 1.35, 0.42, 0.13]], heads: [{ p: [-0.30, 3.92, 0], r: 0.46, n: 19, el: [-0.05, 1.4], L: [2.6, 3.4] }, { p: [-0.72, 3.35, 0.1], r: 0.24, n: 7, el: [0.2, 1.2], dir: [-1, 0.35, 0.2], L: [1.7, 2.4], k: 0.75 }] }),
  willowD: () => pollard(41, { trunk: [[-0.5, -0.5, 0, 0.56], [-0.38, 0.2, 0, 0.47], [0.10, 1.0, 0.03, 0.42], [0.55, 1.75, 0.03, 0.42]], limbs: [[[0.50, 1.6, 0.02, 0.36], [0.48, 2.3, 0.06, 0.27], [0.36, 2.95, 0.08, 0.25]], [[0.55, 1.7, 0, 0.38], [1.10, 2.4, -0.05, 0.31], [1.62, 3.05, -0.05, 0.30], [1.80, 3.45, -0.05, 0.29]], [[0.50, 2.2, 0.02, 0.18], [0.10, 2.42, 0.10, 0.15], [-0.12, 2.62, 0.14, 0.15]]], tw: 0.6, roots: [6, 0.8, [-1, 0, 0]], burls: [[1.25, 0.1, 0.18, 5], [0.95, 2.7, 0.15, 5]], heads: [{ p: [0.34, 3.12, 0.08], r: 0.30, n: 10, el: [0.05, 1.4], L: [2.3, 3.0], k: 0.85 }, { p: [-0.18, 2.72, 0.16], r: 0.20, n: 6, el: [0.2, 1.2], dir: [-0.8, 0.6, 0.2], L: [1.6, 2.3], k: 0.7 }, { p: [1.84, 3.62, -0.05], r: 0.37, n: 19, el: [-0.15, 1.4], dir: [0.25, 1, 0], L: [2.5, 3.3] }] }),
  willowE: () => pollard(59, { h: [0.066, 0.140, 0.30], trunk: [[-0.35, -0.5, 0, 0.72], [-0.32, 0.35, 0, 0.60], [-0.10, 1.4, 0.04, 0.50], [0.22, 2.5, 0.02, 0.50], [0.18, 3.5, 0, 0.50], [-0.18, 4.4, 0, 0.50]], limbs: [[[0.25, 3.0, 0.03, 0.40], [0.85, 3.35, 0.10, 0.32], [1.15, 3.60, 0.12, 0.30]]], tw: 0.5, gr: 0.16, roots: [6, 0.9], burls: [[0.55, 2.9, 0.48, 10], [1.25, 2.6, 0.40, 9], [0.45, 1.3, 0.36, 7], [1.9, 0.2, 0.28, 6], [2.9, 2.9, 0.26, 6], [3.9, 1.6, 0.28, 6]], heads: [{ p: [-0.32, 4.62, 0], r: 0.50, n: 19, el: [0, 1.4], dir: [-0.35, 1, 0], L: [2.6, 3.5] }, { p: [1.32, 3.72, 0.14], r: 0.34, n: 12, el: [-0.1, 1.3], dir: [0.8, 0.8, 0.1], L: [2.3, 3.1] }] }),
  willowF: () => pollard(67, { trunk: [[0.12, -0.5, 0, 0.60], [0.10, 0.3, 0, 0.50], [0, 1.4, 0.03, 0.46], [-0.02, 2.6, 0, 0.45], [0.02, 3.8, 0, 0.42], [0.05, 4.4, 0, 0.36]], spike: [[0, 4.2, 0, 0.26], [-0.32, 4.9, 0.02, 0.17], [-0.68, 5.6, 0.02, 0.12], [-0.88, 6.0, 0.02, 0.06]], limbs: [[[0.10, 4.1, 0, 0.24], [0.52, 4.55, 0.05, 0.16], [0.62, 5.3, 0.06, 0.12]], [[0.12, 3.8, 0, 0.22], [0.62, 4.0, 0.10, 0.15], [1.05, 4.4, 0.16, 0.12]]], tw: 0.35, gr: 0.15, roots: [6, 0.9], burls: [[3.6, 2.9, 0.26, 6], [2.9, 0.3, 0.18, 5], [3.95, 0.9, 0.24, 6]], heads: [{ p: [0.62, 5.4, 0.06], r: 0.15, n: 9, el: [0.25, 1.35], L: [2.4, 3.2], lift: 0.6 }, { p: [1.10, 4.48, 0.17], r: 0.15, n: 9, el: [-0.05, 1.2], dir: [0.5, 1, 0.1], L: [2.2, 3.0] }] }),
  fanA: () => fanWillow(71, { stems: [[[0, -0.35, 0, 0.21], [0, 0.3, 0, 0.17], [0.10, 1.2, 0, 0.145], [0.02, 1.9, 0.02, 0.14], [-0.25, 2.6, 0.05, 0.10]], [[0.05, 1.6, 0, 0.12], [0.45, 2.2, -0.05, 0.10], [0.68, 2.8, -0.10, 0.085]], [[0.02, 1.75, 0, 0.11], [0.08, 2.3, 0.35, 0.09], [0.05, 2.9, 0.55, 0.08]]] }),
  fanB: () => fanWillow(83, { k: 0.95, n: 4, L: [1.5, 2.2], stems: [[[0, -0.3, 0, 0.12], [-0.12, 0.5, 0.05, 0.095], [-0.42, 1.4, 0.10, 0.07]], [[0.10, -0.3, 0.05, 0.12], [0.22, 0.5, 0.10, 0.10], [0.50, 1.5, 0.28, 0.075]], [[0.02, -0.3, -0.10, 0.11], [0.05, 0.6, -0.25, 0.09], [0.10, 1.7, -0.55, 0.07]], [[-0.02, -0.3, 0.08, 0.10], [-0.05, 0.7, 0.35, 0.08], [-0.12, 1.5, 0.72, 0.06]]] }),
  weepA: () => weeping(97, { trunk: [[0.10, -0.5, 0, 0.60], [0.08, 0.3, 0, 0.47], [-0.08, 1.4, 0, 0.40], [-0.05, 2.6, 0.04, 0.37], [0.05, 3.5, 0, 0.38]], H: 9.2, R: 4.4, n: 8, burls: [[2.9, 0.3, 0.26], [1.6, 2.7, 0.18]] }),
  weepB: () => weeping(103, { trunk: [[-0.35, -0.5, 0, 0.42], [-0.28, 0.2, 0, 0.33], [0.05, 1.2, 0, 0.28], [0.45, 2.2, 0.03, 0.26], [0.62, 2.7, 0.03, 0.26]], H: 7.0, R: 3.7, n: 7, burls: [[1.8, 2.8, 0.14]] }),
  bareA: () => bareTree(107, { trunks: [[[0, -0.4, 0, 0.27], [0.02, 0.5, 0, 0.20], [0.14, 2.2, 0.02, 0.175], [-0.02, 4.2, 0.05, 0.155], [0.12, 6.0, 0, 0.13], [0.02, 7.4, -0.03, 0.10]]], tops: [[0, 0.99, 0.4, 1.0, 2.2, 0.085], [0, 0.97, 2.6, 0.62, 2.6, 0.088], [0, 0.93, 4.6, 0.55, 2.4, 0.080], [0, 0.88, 0.9, 0.42, 2.3, 0.074], [0, 0.78, 3.4, 0.50, 1.9, 0.060], [0, 0.62, 5.6, 0.45, 1.2, 0.045]], o: { zig: 0.30, up: 0.10, flat: 0.42, lv: 2, ratio: 0.56, spray: 'bare', ss: 0.95 }, crown: [0, 7.6, 0], R: 3.2, knots: [[0, 3.1, 1.0, 0.09]] }),
  bareB: () => bareTree(113, { trunks: [[[0, -0.4, 0, 0.30], [-0.06, 0.5, 0, 0.22], [-0.45, 2.2, 0, 0.165], [-0.55, 4.0, 0.05, 0.14], [-0.95, 5.8, 0, 0.11]], [[0.10, -0.3, 0.02, 0.22], [0.22, 0.6, 0.02, 0.18], [0.62, 2.0, 0.10, 0.145], [0.85, 3.6, 0.05, 0.125], [1.25, 5.0, 0.12, 0.095]]], tops: [[0, 0.99, 2.7, 0.85, 2.3, 0.085], [0, 0.96, 1.2, 0.8, 2.2, 0.078], [0, 0.88, 4.3, 0.55, 2.2, 0.074], [0, 0.72, 3.0, 0.45, 1.7, 0.056], [1, 0.99, 0.3, 0.85, 2.1, 0.076], [1, 0.95, 5.2, 0.6, 2.1, 0.070], [1, 0.82, 1.6, 0.5, 1.8, 0.058]], o: { zig: 0.32, up: 0.12, flat: 0.38, lv: 2, ratio: 0.55, spray: 'elm', ss: 0.95 }, crown: [0.1, 6.2, 0], R: 3.4, knots: [[0, 1.9, 2.6, 0.08]] }),
  bareC: () => bareTree(127, { trunks: [[[0.10, -0.4, 0, 0.40], [0.12, 0.4, 0, 0.29], [0.02, 1.3, 0.02, 0.25], [-0.30, 2.1, 0.02, 0.23], [-0.85, 2.9, 0, 0.18], [-1.25, 3.7, 0, 0.13]]], stub: [[0, 1.5, 0.02, 0.18], [0.10, 2.1, 0.03, 0.15], [0.02, 2.75, 0.04, 0.10]], tops: [[0, 0.99, 2.7, 0.75, 2.0, 0.095], [0, 0.95, 3.6, 0.35, 2.6, 0.090], [0, 0.72, 0.25, 0.85, 3.0, 0.125], [0, 0.84, 1.6, 0.55, 2.2, 0.085], [0, 0.62, 5.2, 0.60, 2.2, 0.080], [0, 0.90, 4.6, 0.50, 2.1, 0.075]], o: { zig: 0.42, up: 0.15, flat: 0.34, lv: 2, ratio: 0.56, spray: 'bare', ss: 1.0, t0: 0.22 }, crown: [-0.3, 3.9, 0], R: 3.8, roots: [7, 1.0], knots: [[0, 1.15, 0.6, 0.12]] }),
  bareD: () => bareTree(131, { col: WCOL.old, trunks: [[[-0.05, -0.4, 0, 0.42], [-0.12, 0.5, 0, 0.31], [-0.42, 1.7, 0.02, 0.22], [-0.95, 3.1, 0.05, 0.185], [-1.10, 4.5, 0.02, 0.15], [-1.60, 5.6, 0, 0.11]], [[0.12, -0.3, 0.05, 0.32], [0.20, 0.8, 0.06, 0.22], [0.22, 2.2, 0.15, 0.18], [0.48, 3.4, 0.15, 0.155], [0.25, 4.8, 0.10, 0.11]], [[0.25, -0.3, -0.05, 0.30], [0.45, 0.8, -0.08, 0.20], [0.68, 2.2, -0.22, 0.17], [1.35, 3.2, -0.20, 0.145], [2.20, 3.8, -0.15, 0.10]]], tops: [[0, 0.99, 2.6, 0.75, 2.0, 0.085], [0, 0.94, 0.9, 0.9, 1.8, 0.078], [0, 0.70, 4.2, 0.55, 1.7, 0.062], [1, 0.99, 1.4, 1.0, 1.9, 0.080], [1, 0.90, 3.6, 0.7, 1.7, 0.066], [2, 0.99, 0.2, 0.40, 2.2, 0.085], [2, 0.90, 5.4, 0.65, 1.8, 0.070], [2, 0.76, 1.2, 0.8, 1.6, 0.060]], o: { zig: 0.46, up: 0.30, flat: 0.20, lv: 2, ratio: 0.52, spray: 'spur', ss: 0.95, rise: 0.35, fill: 1 }, crown: [0.2, 5.0, 0], R: 3.7, roots: [7, 1.0], knots: [[0, 1.0, 1.8, 0.15], [0, 2.6, 2.4, 0.11], [2, 1.0, 0.9, 0.16], [1, 1.9, 1.5, 0.10]] }),
  shrubA: () => shrubTree(137, 'shrub'), shrubB: () => shrubTree(139, 'bramble'), bamboo: () => bambooTree(149), peach: () => peachTree(151), reed: () => reedClump(157),
};
export const SPECIES_NAMES = Object.keys(SPECIES);
export function buildSpecies(name) { protos ??= makeProtos(); return SPECIES[name](); }
export const getProtos = () => protos ??= makeProtos();

// ── 著色 ──
// 風分三層:樹幹微彎(高度平方)、枝條擺(擺幅與相位在頂點上)、葉抖。陣風場與旗幔同一條式子,風過時一起動
const wSway = wgslFn(/* wgsl */`
fn qSway(p: vec3f, o: vec3f, h: f32, sw: f32, ph: f32, fl: f32, sd: f32, t: f32, w: vec4f) -> vec3f {
  let d = vec3f(w.x, 0.0, w.y); let c = vec3f(-w.y, 0.0, w.x);
  let g0 = 0.25 + 0.9 * qNoise2(o.xz * 0.06 - w.xy * t * 0.35); let g = 0.25 + 0.9 * qNoise2(p.xz * 0.06 - w.xy * t * 0.35);
  let a = w.z * h * h * 0.0011; let u = ph * 6.2831853 + sd * 6.2831853; let b = sw * w.z;
  var q = d * (a * g0 * (0.55 + 0.30 * sin(t * 0.85 + sd * 6.28) + 0.12 * sin(t * 1.9 + sd * 17.0))) + c * (a * 0.35 * g0 * sin(t * 0.7 + sd * 9.0));
  q += d * (b * (0.60 * g + (0.12 + 0.30 * g) * sin(t * 1.55 + u))) + c * (b * (0.08 + 0.26 * g) * sin(t * 1.27 + u * 2.0 + 1.3)) + vec3f(0.0, b * ((0.05 + 0.15 * g) * sin(t * 1.83 + u + 0.7) - 0.08 * g), 0.0);
  let f = fl * w.z * (0.25 + g) * 0.013;
  return q + f * vec3f(sin(t * 8.3 + p.x * 9.0 + u * 7.0), 0.7 * sin(t * 7.1 + p.z * 11.0 + u * 5.0), sin(t * 9.7 + p.y * 8.0 + u * 3.0));
}`, [wNoise2]);
const wPRot = wgslFn(/* wgsl */`fn qPRot(q: vec4f, v: vec3f) -> vec3f { return v + 2.0 * cross(q.xyz, cross(q.xyz, v) + q.w * v); }`);
// D:每株三格(位置+縮放、四元數、色調+種子)。id 低 20 位是株號,高 12 位是淡入(1~2047)或淡出(2048~4095)
// cam.w = 1 透視(xyz 鏡頭位置、k 單位距離的像素寬),0 平行光(xyz 朝光方向、k 像素寬)。細枝不到一個像素就撐寬,用覆蓋率補回來
const wPlantV = wgslFn(/* wgsl */`
fn qPlantV(F: texture_2d<f32>, D: ptr<storage, array<vec4<f32>>, read>, id: u32, p: vec3f, nr: vec4f, a0: vec4f, a1: vec4f, t: f32, dt: f32, w: vec4f, cam: vec4f, k: f32) -> mat4x4f {
  let i = (id & 0xfffffu) * 3u; let A = (*D)[i]; let Q = (*D)[i + 1u]; let C = (*D)[i + 2u];
  let fb = id >> 20u; var fade = 2.0; if (fb > 0u) { if (fb < 2048u) { fade = f32(fb) / 2047.0; } else { fade = -f32(fb - 2047u) / 2048.0; } }
  let r = qPRot(Q, p) * A.w; let b = A.xyz + r; let sd = fract(C.w); let h = max(r.y, 0.0); let kind = a0.x * 255.0;
  let am = h * h * 0.0065 + a0.z * A.w * 1.7 + a0.w * 0.10; let s1 = qSway(b, A.xyz, h, a0.z * A.w, a0.y, a0.w, sd, t, w) + qShock(F, b, am, 0.0); let s0 = qSway(b, A.xyz, h, a0.z * A.w, a0.y, a0.w, sd, t - dt, w) + qShock(F, b, am, dt);
  var n = qPRot(Q, nr.xyz); var cov = 1.0; var e = vec3f(0.0);
  if (kind > 0.5 && kind < 1.5) {
    var V = cam.xyz; var px = k; if (cam.w > 0.5) { let q = cam.xyz - b - s1; let l = length(q); V = q / l; px = k * l; }
    var sv = cross(n, V); sv = sv / max(length(sv), 1e-4); let rr = a1.x * a1.x * 0.25 * A.w; let r2 = max(rr, px * 0.55); cov = pow(rr / r2, 0.72); e = sv * r2 * sign(nr.w); n = sv;
  }
  return mat4x4f(vec4f(b + s1 + e, cov), vec4f(b + s0 + e, fade), vec4f(n, sd), vec4f(C.xyz, kind));
}`, [wSway, wPRot, wShock]);

// 表面。kd:種類、覆蓋率、淡入淡出、樹瘤量;cap > 0.5 時不做隨機捨棄(拍貼片用)
const wPlantF = () => _pf ??= wgslFn(/* wgsl */`
fn qPlantF(tc: texture_2d_array<f32>, tn: texture_2d_array<f32>, ts: sampler, ac: texture_2d<f32>, an: texture_2d<f32>, asp: sampler, hm: texture_2d<f32>, hs: sampler, P: vec3f, lp: vec3f, n0: vec4f, uv: vec2f, col: vec4f, tint: vec3f, kd: vec4f, dc: f32, V: vec3f, px: vec2f, fi: f32, mn: vec2f, sz: vec2f, cap: f32) -> mat4x4f {
  let dPx = dpdx(P); let dPy = dpdy(P); let du = dpdx(uv); let dv = dpdy(uv); let nz = qIGN(px, fi); let k = i32(kd.x + 0.5);
  var c = col.rgb * col.rgb * tint; var N = normalize(n0.xyz); var a = 1.0; var r = 0.8; var ao = col.a; var tr = 0.0;
  if (k == 0) {
    c *= 4.0; let cb = qLayerC(tc, ts, uv, ${LAYER.bark2}, du, dv); let qb = qLayerN(tn, ts, uv, ${LAYER.bark2}, du, dv); let N1 = qBump(N, dPx, dPy, du, dv, qb.xy, 1.35); var cc = cb; r = qb.z; var N2 = N1;
    let b = smoothstep(0.15, 0.75, kd.w); if (b > 0.004) { // 樹瘤:三向投影的疙瘩皮
      let q = lp / 1.1; let dx = dpdx(lp) / 1.1; let dy = dpdy(lp) / 1.1; var w = pow(abs(N), vec3f(4.0)); w /= w.x + w.y + w.z;
      let c3 = qLayerC(tc, ts, q.zy, ${LAYER.bark}, dx.zy, dy.zy) * w.x + qLayerC(tc, ts, q.xz, ${LAYER.bark}, dx.xz, dy.xz) * w.y + qLayerC(tc, ts, q.xy, ${LAYER.bark}, dx.xy, dy.xy) * w.z;
      let m0 = qLayerN(tn, ts, q.zy, ${LAYER.bark}, dx.zy, dy.zy); let m1 = qLayerN(tn, ts, q.xz, ${LAYER.bark}, dx.xz, dy.xz); let m2 = qLayerN(tn, ts, q.xy, ${LAYER.bark}, dx.xy, dy.xy);
      cc = mix(cc, c3 * 1.25, b); r = mix(r, 0.85, b); N2 = normalize(mix(N1, N + (vec3f(0.0, m0.y, m0.x) * w.x + vec3f(m1.x, 0.0, m1.y) * w.y + vec3f(m2.x, m2.y, 0.0) * w.z) * 1.2, b));
    }
    N = N2; let big = qNoise3(lp * 1.7 + 3.0); let sm = qNoise3(lp * 6.3 + 9.0); c *= cc * (0.72 + 0.50 * big) * mix(0.42, 1.0, smoothstep(0.1, 0.8, ao));
    // 青苔(背陰、近根、朝上)、灰白的舊皮、根腳的泥
    let g = P.y - textureSampleLevel(hm, hs, (P.xz - mn) / sz, 0.0).r; let mo = smoothstep(0.50, 0.80, big * 0.45 + sm * 0.30 + 0.22 * (0.5 - 0.5 * N.z) + 0.16 * N.y + 0.20 * exp(-max(g, 0.0) * 1.1)); c = mix(c, vec3f(0.085, 0.100, 0.030) * (0.35 + 0.5 * sm + 3.2 * dot(cc, vec3f(0.333))), mo * 0.62);
    c = mix(c, vec3f(0.26, 0.24, 0.20), smoothstep(0.62, 0.86, sm) * smoothstep(0.35, 0.7, big) * 0.35 * ao); let dirt = 1.0 - smoothstep(0.0, 0.40 + 0.4 * big, g); c = mix(c, vec3f(0.17, 0.125, 0.080) * (0.7 + 0.6 * sm), dirt * 0.65); r = mix(r, 0.95, max(dirt, mo * 0.6));
  } else if (k == 1) { let x = uv.x; N = normalize(N * x + V * sqrt(max(1.0 - x * x, 0.05))); r = 0.85; tr = 0.12; }
  else if (k == 2) { c *= 0.86 + 0.20 * abs(uv.x) + 0.10 * uv.y; r = 0.74; tr = 0.85; }
  else if (k == 3) { let s = textureSampleGrad(ac, asp, uv, du, dv); let m = textureSampleGrad(an, asp, uv, du, dv); a = s.a; let ia = 1.0 / max(a, 0.004); let ml = 0.5 * log2(max(dot(du, du), dot(dv, dv)) * 4194304.0 + 1e-9); a = min(a * (1.35 + 1.15 * smoothstep(1.2, 4.2, ml)), 1.0); let e = s.rgb * ia; let q = m.rgb * ia; c *= 4.0 * e * e; N = qBump(N, dPx, dPy, du, -dv, (q.xy * 2.0 - 1.0) * 0.75, 1.0); tr = q.z * 0.85; r = 0.92; a *= smoothstep(0.05, 0.26, abs(dot(normalize(cross(dPx, dPy)), V))); }
  else { let q = sin(lp.y * 31.0); c *= 0.80 + 0.35 * qNoise3(lp * vec3f(14.0, 3.0, 14.0)); r = 0.42; tr = 0.10; }
  a *= kd.y; if (k > 0) { a *= smoothstep(0.30, 1.20, dc); } // 貼到鏡頭上的枝葉淡掉
  if (cap < 0.5) { let f = kd.z; if (f >= 0.0) { if (nz >= a * min(f, 1.0)) { discard; } } else if (1.0 - nz >= a * (1.0 + f)) { discard; } }
  // 薄葉與貼片兩面共用一個法線,背向鏡頭時扳回來,才不會冒出掠角反光
  if (k > 0) { let d = dot(N, V); if (d < 0.12) { N = normalize(N + V * (0.12 - d)); } }
  return mat4x4f(vec4f(c, r), vec4f(N, ao), vec4f(tr, a, select(step(dc, 13.0), step(dc, 50.0), k == 0), 0.0), vec4f(0.0));
}`, [wLayerC(), wLayerN, wBump, wIGN, wNoise3]);
let _pf = null;
const wPlantMask = wgslFn(/* wgsl */`
fn qPlantMask(ac: texture_2d<f32>, asp: sampler, uv: vec2f, kd: vec4f, px: vec2f) -> vec4f {
  let du = dpdx(uv); let dv = dpdy(uv); var a = kd.y; if (kd.x > 2.5 && kd.x < 3.5) { a *= min(textureSampleGrad(ac, asp, uv, du, dv).a * 1.6, 1.0); }
  if (qIGN(px, 0.0) >= a) { discard; } return vec4f(1.0);
}`, [wIGN]);

const uDt = uniform(1 / 60), uSun = uniform(frame.sunDir), uCap = uniform(new THREE.Vector4(0, 0, 1, 1)), uCapK = uniform(0.0002), uZero = uniform(new THREE.Vector4(1, 0, 0, 0));
const rt2 = (w, h, o = {}) => { const t = new THREE.RenderTarget(w, h, { count: 2, type: THREE.UnsignedByteType, format: THREE.RGBAFormat, colorSpace: THREE.NoColorSpace, generateMipmaps: true, minFilter: THREE.LinearMipmapLinearFilter, magFilter: THREE.LinearFilter, ...o }); return t; };
const wLevel = wgslFn(/* wgsl */`fn qLevel(t: texture_2d<f32>, s: sampler, uv: vec2f, l: f32) -> vec4f { return textureSampleLevel(t, s, uv, l); }`);

// ── 看板:半球八面體取向,每株 N×N 個方向的照片 ──
const IN = 8, IP = 96, ICOL = 4;       // 每邊方向數、每張像素、圖集每列幾株
const wFrame = wgslFn(/* wgsl */`
fn qFrame(ij: vec2f) -> mat3x3f {
  let e = ij / ${(IN - 1).toFixed(1)} * 2.0 - 1.0; let p = vec2f(e.x + e.y, e.x - e.y) * 0.5; let f = normalize(vec3f(p.x, 1.0 - abs(p.x) - abs(p.y), p.y));
  var r = cross(vec3f(0.0, 1.0, 0.0), f); let l = length(r); if (l < 0.02) { r = vec3f(1.0, 0.0, 0.0); } else { r = r / l; } return mat3x3f(r, cross(f, r), f);
}`);
const wImpCapV = wgslFn(/* wgsl */`
fn qImpCapV(P: vec3f, F: mat3x3f, cell: vec2f, dim: vec4f) -> vec4f {
  let q = P - vec3f(0.0, dim.y, 0.0); let x = dot(q, F[0]) / dim.x * 0.48; let y = dot(q, F[1]) / dim.x * 0.48; return vec4f((cell.x + 0.5 + x) * 0.5 - 1.0, 1.0 - (cell.y + 0.5 - y) * 0.5, 0.5 + 0.48 * dot(q, F[2]) / dim.x, 1.0);
}`);
const wImpV = wgslFn(/* wgsl */`
fn qImpV(D: ptr<storage, array<vec4<f32>>, read>, id: u32, base: u32, q: vec2f, t: f32, dt: f32, w: vec4f, cam: vec4f, k: f32) -> mat4x4f {
  let i = (id & 0xfffffu) * 3u; let A = (*D)[i]; let Q = (*D)[i + 1u]; let C = (*D)[i + 2u]; let lay = floor(C.w); let G = (*D)[base + u32(lay + 0.5)]; let sd = C.w - lay;
  let fb = id >> 20u; var fade = 2.0; if (fb > 0u) { if (fb < 2048u) { fade = f32(fb) / 2047.0; } else { fade = -f32(fb - 2047u) / 2048.0; } }
  let c = A.xyz + qPRot(Q, vec3f(0.0, G.y, 0.0)) * A.w; var v = cam.xyz; var px = k; if (cam.w > 0.5) { v = cam.xyz - c; let l = length(v); v = v / l; px = k * l; }
  var r = cross(vec3f(0.0, 1.0, 0.0), v); r = r / max(length(r), 1e-3); let u = cross(v, r); let R = G.x * A.w; let b = c + (r * q.x + u * q.y) * R; let h = max(b.y - A.y, 0.0);
  let s1 = qSway(b, A.xyz, h, 0.10 * smoothstep(0.2, 1.0, h / (R * 1.6)), 0.0, 0.0, sd, t, w); let s0 = qSway(b, A.xyz, h, 0.10 * smoothstep(0.2, 1.0, h / (R * 1.6)), 0.0, 0.0, sd, t - dt, w);
  let vl = qPRot(vec4f(-Q.xyz, Q.w), v);
  return mat4x4f(vec4f(b + s1, fade), vec4f(b + s0, lay), vec4f(vl, log2(max(px / (2.0 * R / 0.96) * ${IP.toFixed(1)}, 0.001))), vec4f(C.xyz, R));
}`, [wSway, wPRot]);
const wImpF = wgslFn(/* wgsl */`
fn qImpF(ic: texture_2d<f32>, inn: texture_2d<f32>, s: sampler, iq: vec4f, q: vec2f, vl0: vec4f, lay: f32, tint: vec3f, fade: f32, px: vec2f, fi: f32) -> mat4x4f {
  let nz = qIGN(px, fi); let n1 = fract(nz * 7.31 + 0.137); let n2 = fract(nz * 17.93 + 0.61); let v = normalize(vl0.xyz); let vh = normalize(vec3f(v.x, max(v.y, 0.0), v.z));
  let o = vh.xz / (abs(vh.x) + vh.y + abs(vh.z)); let g = (vec2f(o.x + o.y, o.x - o.y) * 0.5 + 0.5) * ${(IN - 1).toFixed(1)}; let ij = clamp(floor(g + vec2f(n1, n2)), vec2f(0.0), vec2f(${(IN - 1).toFixed(1)})); let F = qFrame(ij);
  var r = cross(vec3f(0.0, 1.0, 0.0), v); r = r / max(length(r), 1e-3); let u = cross(v, r); let pl = r * q.x + u * q.y; let pf = pl - v * (dot(pl, F[2]) / max(dot(v, F[2]), 0.2));
  let e = vec2f(0.5 + 0.48 * dot(pf, F[0]), 0.5 - 0.48 * dot(pf, F[1])); if (any(e < vec2f(0.004)) || any(e > vec2f(0.996))) { discard; }
  let org = vec2f(lay % ${ICOL.toFixed(1)}, floor(lay / ${ICOL.toFixed(1)})) * ${IN.toFixed(1)}; let uv = (org + ij + e) * ${IP.toFixed(1)} / vec2f(textureDimensions(ic)); let l = clamp(vl0.w, 0.0, 4.0);
  let a4 = textureSampleLevel(ic, s, uv, l); let m4 = textureSampleLevel(inn, s, uv, l); let a = clamp(a4.a * (1.05 + 0.55 * smoothstep(0.0, 2.0, l)), 0.0, 1.0);
  if (fade >= 0.0) { if (nz >= a * min(fade, 1.0)) { discard; } } else if (1.0 - nz >= a * (1.0 + fade)) { discard; }
  let ia = 1.0 / max(a4.a, 0.004); let c = a4.rgb * ia; let m = m4.rgb * ia; let nn = clamp(m.xy * 2.0 - 1.0, vec2f(-0.98), vec2f(0.98)); let nl = F[0] * nn.x + F[1] * nn.y + F[2] * sqrt(max(1.0 - dot(nn, nn), 0.02));
  return mat4x4f(vec4f(c * c * tint, 0.92), vec4f(normalize(qPRot(iq, nl)), 1.0), vec4f(m.z * 0.85, 0.0, 0.0, 0.0), vec4f(0.0));
}`, [wIGN, wFrame, wPRot]);

// 以樹軸上一點為心的最小外接球(不算地面以下)
function bound(g) { const P = g.attributes.position.array; let b = [0, 1e9]; for (let c = 0.05; c < 0.8; c += 0.05) { const y = g.boundingBox.max.y * c; let m = 0; for (let i = 0; i < P.length; i += 3) if (P[i + 1] > -0.05) m = max(m, P[i] * P[i] + (P[i + 1] - y) ** 2 + P[i + 2] * P[i + 2]); if (m < b[1]) b = [y, m]; } return [b[0], sqrt(b[1])]; }
// ── 植物群:每個視角(主畫面、倒影、四層陰影、烘天光)各自剔除、挑細度 ──
const VIEWS = ['main', 'refl', 's0', 's1', 's2', 's3', 'bake'];
export class Flora {
  // far:細度 0、1、2 的最遠距離(公尺,38° 視角)。quality 調小就整批提早換粗的;on = false 整批不畫
  constructor(S, { far = [13, 42, 170] } = {}) { this.S = S; this.far = far; this.kinds = new Map(); this.list = []; this.quality = 1; this.on = true; this.uPix = uniform(0.001); this.uPixR = uniform(0.002); this.uPixS = [0, 1, 2, 3, 4].map(() => uniform(0.02)); this.layers = 0; this.stat = {}; this.fr = new THREE.Frustum(); this.m = new THREE.Matrix4(); }

  // 登記一種。far 可個別指定;imp:有沒有整株的看板(沒有的在最後一級的距離淡出);shadow:多遠以外不投影
  define(name, { far = this.far, imp = true, shadow = 1e9 } = {}) {
    if (this.kinds.has(name)) return this.kinds.get(name); const T = buildSpecies(name), geo = [0, 1, 2].map(l => T.build(l).geometry()), [cy, R] = bound(geo[1]), K = { name, T, geo, far, imp, shadow, id: this.kinds.size, layer: imp ? this.layers++ : -1, R: R * 1.03, cy, top: geo[1].boundingBox.max.y, n: 0, tri: geo.map(g => g.index.count / 3) }; this.kinds.set(name, K); return K;
  }
  // 擺一株。tilt、tdir:傾斜角與方向
  add(name, x, y, z, { ry = 0, s = 1, tint = 1, tilt = 0, tdir = 0 } = {}) { const K = this.define(name), q = new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(cos(tdir), 0, sin(tdir)), tilt).multiply(new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(0, 1, 0), ry)), t = Array.isArray(tint) ? tint : [tint, tint, tint]; this.list.push({ K, x, y, z, s, q, t, ry }); K.n++; return this.list.length - 1; }

  #atlas() {
    if (this.atlas) return; const b = this.blank = new THREE.DataTexture(new Uint8Array(4), 1, 1); b.minFilter = b.magFilter = THREE.LinearFilter; b.needsUpdate = true; const { renderer: R } = this.S, P = getProtos(), rt = this.atlas = rt2(2048, 2048, { depthBuffer: false }), tmp = rt2(1024, 2048), sc = new THREE.Scene(), one = this.#store([[0, 0, 0, 1], [0, 0, 0, 1], [1, 1, 1, 0]]), m = this.#capMat(one, vec4(uCap.x, uCap.y, uCap.z, uCap.w)); rt.textures.forEach(t => { t.anisotropy = 4; });
    const blit = this.#blit(tmp), keep = this.#save(); let first = true;
    for (const k in P) for (const p of P[k]) { const g = this.#inst(p.g.geometry(), 1), o = new THREE.Mesh(g, m); g.instanceCount = 1; o.frustumCulled = false; sc.add(o); uCap.value.set(2 / p.w, 2 / p.h, 0, -1); R.setRenderTarget(tmp); R.autoClear = true; R.setClearColor(0, 0); R.render(sc, this.S.camera); sc.remove(o); rt.viewport.set(p.cell % 8 * 256, (p.cell >> 3) * 512, 256, 512); R.setRenderTarget(rt); R.autoClear = first; blit.render(R); first = false; g.dispose(); }
    rt.viewport.set(0, 0, 2048, 2048); this.#restore(keep); tmp.dispose();
  }
  #save() { const R = this.S.renderer, c = new THREE.Color(); R.getClearColor(c); return { rt: R.getRenderTarget(), ac: R.autoClear, c, a: R.getClearAlpha() }; }
  #restore(k) { const R = this.S.renderer; R.setRenderTarget(k.rt); R.autoClear = k.ac; R.setClearColor(k.c, k.a); }
  #store(rows) { const a = new Float32Array(rows.length * 4); rows.forEach((r, i) => a.set(r, i * 4)); return storage(new THREE.StorageBufferAttribute(a, 4), 'vec4', rows.length).toReadOnly(); }
  #inst(geo, n, dyn = true) { const g = new THREE.InstancedBufferGeometry(); for (const a in geo.attributes) g.setAttribute(a, geo.attributes[a]); g.setIndex(geo.index); const ids = new THREE.InstancedBufferAttribute(new Uint32Array(n), 1); if (dyn) ids.setUsage(THREE.DynamicDrawUsage); g.setAttribute('iId', ids); g.instanceCount = 0; return g; }
  #blit(tmp) { const m = new THREE.NodeMaterial(); m.lights = m.fog = false; m.depthTest = m.depthWrite = false; m.blending = THREE.NoBlending; const u = uv(), f = t => wLevel({ t: texture(t), s: sampler(t), uv: u, l: float(2) }); m.fragmentNode = outputStruct(f(tmp.textures[0]), f(tmp.textures[1])); return new THREE.QuadMesh(m); }
  // 表面計算的節點。view(P) → 視線方向;capn:拍枝束時不做隨機捨棄;dist(P) → 到鏡頭的距離(拍照時當作很遠)
  #surf(V, view, capn, dist = () => float(99)) {
    const G = this.S.ground, at4 = n => attribute(n, 'vec4'), ac = this.atlasReady ? this.atlas.textures[0] : this.blank, an = this.atlasReady ? this.atlas.textures[1] : this.blank, wp = V.element(0).xyz, P = varying(wp), a1 = at4('a1');
    return wPlantF()({ tc: texture(mats.c), tn: texture(mats.n), ts: sampler(mats.c), ac: texture(ac), an: texture(an), asp: sampler(ac), hm: texture(G.heightTex), hs: sampler(G.heightTex), P, lp: varying(positionGeometry), n0: varying(V.element(2)), uv: varying(attribute('uv', 'vec2')), col: varying(at4('color')), tint: varying(V.element(3).xyz), kd: varying(vec4(V.element(3).w, V.element(0).w, V.element(1).w, a1.x)), dc: dist(P), V: view(P), px: screenCoordinate.xy, fi: capn ? float(0) : uFrame, mn: vec2(G.min.x, G.min.y), sz: vec2(G.size.x, G.size.y), cap: float(capn ? 1 : 0) }).toVar();
  }
  #vert(st, cam, k, still = false) { const a = (n, t = 'vec4') => attribute(n, t); return wPlantV({ F: FT, D: st, id: a('iId', 'uint'), p: positionGeometry, nr: a('normal'), a0: a('a0'), a1: a('a1'), t: still ? float(0) : uTime, dt: still ? float(0) : uDt, w: still ? uZero : uWind, cam, k }); }
  #capMat(st, map) { // 拍枝束:正交、朝 +Z
    const m = new THREE.NodeMaterial(); m.lights = m.fog = false; m.side = THREE.DoubleSide; const V = this.#vert(st, vec4(0, 0, 1, 0), uCapK, true), p = V.element(0); m.vertexNode = vec4(p.x.mul(map.x).add(map.z), p.y.mul(map.y).add(map.w), p.z.mul(0.12).add(0.5), 1);
    const s = this.#surf(V, () => vec3(0, 0, 1), true), c = s.element(0).xyz.mul(s.element(1).w.mul(0.6).add(0.4)).max(0).sqrt(), n = s.element(1).xyz; m.fragmentNode = outputStruct(vec4(c, 1), vec4(n.x.mul(0.5).add(0.5), n.y.mul(0.5).add(0.5), s.element(2).x.div(0.85), 1)); return m;
  }
  // 整株拍成看板:四趟,每趟 4×4 個方向
  #impostors() {
    const { renderer: R } = this.S, Ks = [...this.kinds.values()].filter(k => k.imp); if (!Ks.length) { this.imp = rt2(4, 4); return; } const W = IN * IP * ICOL, H = IN * IP * Math.ceil(Ks.length / ICOL), rt = this.imp = rt2(W, H, { depthBuffer: false }), tmp = rt2(IP * 16, IP * 16), one = this.#store([[0, 0, 0, 1], [0, 0, 0, 1], [1, 1, 1, 0]]), uO = uniform(new THREE.Vector2()), uD = uniform(new THREE.Vector4()), sc = new THREE.Scene(); rt.textures.forEach(t => { t.anisotropy = 2; });
    const cell = attribute('iCell', 'vec2'), F = wFrame({ ij: cell.add(uO) }), m = new THREE.NodeMaterial(); m.lights = m.fog = false; m.side = THREE.DoubleSide; const f = F.element(2), V = this.#vert(one, vec4(f, 0), uD.z, true); m.vertexNode = wImpCapV({ P: V.element(0).xyz, F, cell, dim: uD });
    const fv = varying(f), s = this.#surf(V, () => fv.normalize(), false), n = s.element(1).xyz, c = s.element(0).xyz.mul(s.element(1).w.mul(0.7).add(0.3)).max(0).sqrt(); m.fragmentNode = outputStruct(vec4(c, 1), vec4(n.dot(varying(F.element(0)).normalize()).mul(0.5).add(0.5), n.dot(varying(F.element(1)).normalize()).mul(0.5).add(0.5), s.element(2).x.div(0.85), 1));
    const blit = this.#blit(tmp), keep = this.#save(); let first = true;
    for (const K of Ks) { const g = this.#inst(K.geo[1], 16), cl = new Float32Array(32); for (let i = 0; i < 16; i++) { cl[i * 2] = i % 4; cl[i * 2 + 1] = i >> 2; } g.setAttribute('iCell', new THREE.InstancedBufferAttribute(cl, 2)); g.instanceCount = 16; const o = new THREE.Mesh(g, m); o.frustumCulled = false; sc.add(o); uD.value.set(K.R, K.cy, 2 * K.R / (IP * 4), 0);
      for (let q = 0; q < 4; q++) { uO.value.set((q & 1) * 4, (q >> 1) * 4); R.setRenderTarget(tmp); R.autoClear = true; R.setClearColor(0, 0); R.render(sc, this.S.camera); rt.viewport.set((K.layer % ICOL) * IN * IP + (q & 1) * 4 * IP, floor(K.layer / ICOL) * IN * IP + (q >> 1) * 4 * IP, 4 * IP, 4 * IP); R.setRenderTarget(rt); R.autoClear = first; blit.render(R); first = false; } sc.remove(o); g.dispose(); }
    rt.viewport.set(0, 0, W, H); this.#restore(keep); tmp.dispose();
  }

  #mats(st, base, only = false) {
    const uBase = uniform(base, 'uint');
    const mk = (pix, q) => { const m = new THREE.NodeMaterial(); m.name = 'plants'; m.lights = m.fog = false; m.side = THREE.DoubleSide; const V = this.#vert(st, vec4(uCamPos, 1), pix), wp = V.element(0).xyz; m.vertexNode = clipOf(wp); const s = this.#surf(V, P => uCamPos.sub(P).normalize(), false, P => P.distance(uCamPos)); m.fragmentNode = lit({ wp, prev: V.element(1).xyz, albedo: s.element(0).xyz, normal: s.element(1).xyz, rough: s.element(0).w, ao: s.element(1).w, trans: s.element(2).x, shadowQ: q ? s.element(2).z : 0 }); return m; };
    const dp = pix => { const V = this.#vert(st, vec4(uSun, 0), pix), ac = this.atlas.textures[0]; return depthMaterial(clipOf(V.element(0).xyz), { side: THREE.DoubleSide, mask: wPlantMask({ ac: texture(ac), asp: sampler(ac), uv: varying(attribute('uv', 'vec2')), kd: varying(vec4(V.element(3).w, V.element(0).w, 0, 0)), px: screenCoordinate.xy }) }); };
    const imp = (pix, cam, depth) => { const V = wImpV({ D: st, id: attribute('iId', 'uint'), base: uBase, q: attribute('position', 'vec3').xy, t: uTime, dt: uDt, w: uWind, cam, k: pix }), wp = V.element(0).xyz, Q = st.element(attribute('iId', 'uint').bitAnd(uint(0xfffff)).mul(3).add(1)), F = wImpF({ ic: texture(this.imp.textures[0]), inn: texture(this.imp.textures[1]), s: sampler(this.imp.textures[0]), iq: varying(Q), q: varying(attribute('position', 'vec3').xy), vl0: varying(V.element(2)), lay: varying(V.element(1).w), tint: varying(V.element(3).xyz), fade: varying(V.element(0).w), px: screenCoordinate.xy, fi: depth ? float(0) : uFrame }).toVar();
      if (depth) return depthMaterial(clipOf(wp), { side: THREE.DoubleSide, mask: F.element(0) }); const m = new THREE.NodeMaterial(); m.name = 'impostor'; m.lights = m.fog = false; m.side = THREE.DoubleSide; m.vertexNode = clipOf(wp); const off = uSun.mul(V.element(3).w); m.fragmentNode = lit({ wp: wp.add(off), prev: V.element(1).xyz.add(off), albedo: F.element(0).xyz, normal: F.element(1).xyz, rough: F.element(0).w, ao: F.element(1).w, trans: F.element(2).x, shadowQ: 0 }); return m; };
    const persp = vec4(uCamPos, 1), sun = vec4(uSun, 0); return { mesh: only ? null : [mk(this.uPix, 1), mk(this.uPixR, 0), ...this.uPixS.map(dp)], imp: [imp(this.uPix, persp), imp(this.uPixR, persp), ...(only ? [] : this.uPixS.map(p => imp(p, sun, true)))] };
  }

  // out:地圖外不必換細度的看板 [{ K, x, y, z, s, ry, t }]
  finish(out = []) {
    const t0 = performance.now(); this.#atlas(); this.atlasReady = true; this.#impostors(); const t1 = performance.now(), L = this.list, n = this.n = L.length, Ks = this.K = [...this.kinds.values()], rows = [];
    for (const o of L) rows.push([o.x, o.y, o.z, o.s], [o.q.x, o.q.y, o.q.z, o.q.w], [...o.t, max(0, o.K.layer) + 0.999 * NT[(rows.length * 7) & 8191]]); const base = rows.length; for (let i = 0; i < max(1, this.layers); i++) { const K = Ks.find(k => k.layer === i); rows.push(K ? [K.R, K.cy, 0, 0] : [1, 1, 0, 0]); }
    this.st = this.#store(rows); this.M = this.#mats(this.st, base); const dims = rows.slice(base); this.X = new Float32Array(n * 5); this.kid = new Uint8Array(n); this.order = Uint32Array.from({ length: n }, (_, i) => i); this.op = new THREE.Vector3(1e9, 0, 0); L.forEach((o, i) => { this.X.set([o.x, o.y + o.K.cy * o.s, o.z, o.K.R * o.s, o.s], i * 5); this.kid[i] = o.K.id; });
    const { scene } = this.S; this.quad = new THREE.BufferGeometry(); this.quad.setAttribute('position', new THREE.Float32BufferAttribute([-1, -1, 0, 1, -1, 0, 1, 1, 0, -1, 1, 0], 3)); this.quad.setIndex([0, 1, 2, 0, 2, 3]);
    if (out.length) { const f = []; out.forEach((o, i) => f.push([o.x, o.y, o.z, o.s], [0, sin(o.ry / 2), 0, cos(o.ry / 2)], [...o.t, o.K.layer + 0.999 * NT[(i * 13) & 8191]])); const b = f.length; f.push(...dims); const M = this.#mats(this.#store(f), b, true), g = this.#inst(this.quad, out.length, false); g.attributes.iId.array.set(out.map((_, i) => i)); g.instanceCount = out.length; this.far0 = [0, 1].map(v => { const o = new THREE.Mesh(g, M.imp[v]); o.name = 'far'; o.renderOrder = 5; o.frustumCulled = false; o.matrixAutoUpdate = false; scene.add(o); return o; }); }
    this.sets = VIEWS.map((v, vi) => ({ meshes: Ks.map(() => [null, null, null]), imp: null, vi }));
    const { casters, camera, water } = this.S, hook = (sc, f) => { const p = sc.onBeforeRender; sc.onBeforeRender = (...a) => { p?.apply(sc, a); f(a[2]); }; };
    hook(scene, cam => { if (cam === camera) this.#show(0, cam); else if (cam === water?.cam) this.#show(1, cam); }); hook(casters, cam => { const i = this.S.shadow.cams.indexOf(cam); this.#show(i < 0 ? 6 : 2 + i, cam); }); let last = null;
    this.S.addTick((dt, t) => { uDt.value = last === null ? 1 / 60 : clamp(t - last, 0, 0.1); last = t; }); this.ms = { bake: t1 - t0, finish: performance.now() - t1 }; return this;
  }
  #mesh(vi, ki, l) { const s = this.sets[vi], K = this.K[ki], sc = vi < 2 ? this.S.scene : this.S.casters, g = l === 3 ? this.#inst(this.quad, this.n) : this.#inst(K.geo[l], K.n), o = new THREE.Mesh(g, (l === 3 ? this.M.imp : this.M.mesh)[vi]); o.name = l === 3 ? 'imp' : `${K.name}${l}`; o.renderOrder = 1 + l; o.frustumCulled = false; o.matrixAutoUpdate = false; o.visible = false; sc.add(o); const m = { o, g, ids: g.attributes.iId, c: 0 }; if (l === 3) s.imp = m; else s.meshes[ki][l] = m; return m; }
  // 為一個視角填好各細度的名單。主畫面在切換帶內兩級都畫,以抖動互補
  #show(vi, cam) {
    const S = this.S, main = S.camera, sets = this.sets, group = vi < 2 ? [0, 1] : [2, 3, 4, 5, 6]; if (this.far0 && vi < 2) this.far0.forEach((o, i) => { o.visible = this.on && i === vi; }); for (const g of group) if (g !== vi) { const s = sets[g]; for (const a of s.meshes) for (const m of a) if (m) m.o.visible = false; if (s.imp) s.imp.o.visible = false; }
    const set = sets[vi], A = cam.matrixWorld.elements, M = main.matrixWorld.elements, last = set.key ??= new Float64Array(36), px = [cam.projectionMatrix.elements[0], main.fov, this.quality, this.on ? S.pipe.ih || 1000 : 0]; let same = true; for (let i = 0; i < 36; i++) { const v = i < 16 ? A[i] : i < 32 ? M[i - 16] : px[i - 32]; if (last[i] !== v) { last[i] = v; same = false; } }
    if (same) { for (const a of set.meshes) for (const m of a) if (m) m.o.visible = m.c > 0; if (set.imp) set.imp.o.visible = set.imp.c > 0; return; }
    for (const a of set.meshes) for (const m of a) if (m) m.c = 0; if (set.imp) set.imp.c = 0; this.fr.setFromProjectionMatrix(this.m.multiplyMatrices(cam.projectionMatrix, cam.matrixWorldInverse), THREE.WebGPUCoordinateSystem, true); const pl = this.fr.planes, X = this.X, kid = this.kid, cx = main.position.x, cy = main.position.y, cz = main.position.z, tan = Math.tan(main.fov * PI / 360), zoom = tan / Math.tan(19 * PI / 180) / this.quality;
    const ih = S.pipe.ih || 1000; let cl = -1; if (vi === 0) this.uPix.value = 2 * tan / ih; else if (vi === 1) this.uPixR.value = 4 * tan / ih; else { const tx = (cam.right - cam.left) / (vi === 6 ? 4096 : S.shadow.tile); this.uPixS[vi - 2].value = tx; cl = tx < 0.012 ? 0 : tx < 0.034 ? 1 : tx < 0.15 ? 2 : 3; }
    if (this.on && this.op.distanceToSquared(main.position) > 9) { this.op.copy(main.position); const D = this.dd ??= new Float32Array(this.n); for (let i = 0; i < this.n; i++) D[i] = (X[i * 5] - cx) ** 2 + (X[i * 5 + 1] - cy) ** 2 + (X[i * 5 + 2] - cz) ** 2; this.order.sort((a, b) => D[a] - D[b]); }
    const put = (ki, l, id) => { const m = (l === 3 ? set.imp : set.meshes[ki][l]) ?? this.#mesh(vi, ki, l); m.ids.array[m.c++] = id; }, B = 0.09;
    for (let j = 0, i; j < (this.on ? this.n : 0); j++) {
      i = this.order[j]; const p = i * 5, x = X[p], y = X[p + 1], z = X[p + 2], R = X[p + 3]; let vis = true; for (let q = 0; q < 6; q++) { const a = pl[q]; if (a.normal.x * x + a.normal.y * y + a.normal.z * z + a.constant < -R) { vis = false; break; } } if (!vis) continue;
      const K = this.K[kid[i]], d = max(0, sqrt((x - cx) ** 2 + (y - cy) ** 2 + (z - cz) ** 2) - R * 0.55), e = d * zoom / X[p + 4], F = K.far;
      if (vi === 6) { put(kid[i], 2, i); continue; } if (cl >= 0) { if (d > K.shadow) continue; let l = cl; if (l < 2 && e > F[1]) l = 2; if (l === 0 && e > F[0]) l = 1; if (l === 3 && !K.imp) l = 2; put(kid[i], l, i); continue; }
      const bias = vi === 1 ? 0.45 : 1; let l = 0; while (l < 3 && e > F[l] * bias * (1 + B)) l++; if (l === 3) { if (K.imp) put(kid[i], 3, i); continue; } const D = F[l] * bias, f = (e - D * (1 - B)) / (2 * B * D);
      if (f <= 0 || vi === 1) put(kid[i], l, i); else { const v = min(2046, max(1, round(f * 2047))); put(kid[i], l, (i | (2048 + v) << 20) >>> 0); if (l < 2 || K.imp) put(kid[i], l + 1, (i | v << 20) >>> 0); }
    }
    let tri = 0, inst = 0; const flush = (m, t) => { if (!m) return; m.o.visible = m.c > 0; m.g.instanceCount = m.c; if (m.c) { m.ids.clearUpdateRanges(); m.ids.addUpdateRange(0, m.c); m.ids.needsUpdate = true; tri += m.c * t; inst += m.c; } }; set.meshes.forEach((a, k) => a.forEach((m, l) => flush(m, this.K[k].tri[l]))); flush(set.imp, 2); this.stat[VIEWS[vi]] = [tri, inst];
  }
}

// ── 貼地的草、野花與菜畦 ──
// 一塊地一個實例,塊裡每一叢的根在頂點著色器裡落到地上:讀高度、讀地表權重決定長不長、依距離稀疏化(按序號逐叢縮沒,不閃跳)
const wCoverV = wgslFn(/* wgsl */`
fn qCoverV(F: texture_2d<f32>, hm: texture_2d<f32>, sp: texture_2d<f32>, mk: texture_2d<f32>, s: sampler, p: vec3f, nr: vec4f, root: vec4f, col: vec4f, T: vec4f, sd: f32, t: f32, dt: f32, w: vec4f, cam: vec3f, mn: vec2f, sz: vec2f, K: vec4f, K2: vec4f) -> mat4x4f {
  let mode = K.x; var q = root.xy; if (mode < 1.5) { q = fract(root.xy + vec2f(sd, fract(sd * 7.13))) * K.y; } else { q = root.xy; }
  let xz = T.xy + vec2f(q.x * T.z - q.y * T.w, q.x * T.w + q.y * T.z); let d = distance(xz, cam.xz); let h1 = qHash21(xz * 17.31); let h2 = qHash21(xz.yx * 23.7 + 5.1); let h3 = fract(root.w * 13.7 + sd * 3.1);
  let uv = (xz - mn) / sz; let W = textureSampleLevel(sp, s, uv, 0.0); let g = textureSampleLevel(hm, s, uv, 0.0).r; let block = textureSampleLevel(mk, s, uv, 0.0).r;
  let m2 = qFbm2(xz * 0.45 + 11.0, 3); let m1 = qNoise2(xz * 0.09 + 3.0); var keep = 0.0; var hgt = 1.0; var tint = vec3f(1.0);
  let dens = clamp(K2.x / max(d, K2.x), 0.0, 1.0); let D = pow(dens, 1.35) * (1.0 - smoothstep(K.z * 0.62, K.z, d)); let grow = clamp((D - root.z) / (0.22 * D + 0.004), 0.0, 1.0);
  if (mode < 0.5) {
    let a = smoothstep(0.08, 0.60, W.g + (m2 - 0.5) * 0.75) * (1.0 - smoothstep(0.12, 0.42, W.r)) * (1.0 - 0.96 * smoothstep(0.1, 0.5, W.a)); keep = step(h1, a); hgt = (0.45 + 0.75 * m2 + 0.85 * m1 * m1) * (0.55 + 0.45 * a) * (0.75 + 0.5 * h2);
    let dry = clamp((0.62 - m2) * 2.2 + (h3 - 0.5) * 0.5 + 0.30 * m1, 0.0, 1.0); tint = mix(vec3f(0.92, 1.06, 0.80), vec3f(1.75, 1.18, 1.35), dry * 0.75);
  } else if (mode < 1.5) {
    let c = qNoise2(xz * 0.16 + K2.z * 31.0) * 0.65 + qNoise2(xz * 0.61 + K2.z * 17.0) * 0.35; keep = step(h1, smoothstep(0.56, 0.74, c)) * step(0.35, W.g) * step(W.r, 0.3) * step(W.a, 0.3); hgt = 0.7 + 0.6 * h2;
  } else { keep = step(0.55, W.a) * step(W.r, 0.3) * step(h1, 0.95); hgt = (0.72 + 0.5 * h2) * (0.80 + 0.4 * m2); tint = mix(vec3f(0.92, 0.95, 0.85), vec3f(1.18, 1.08, 1.05), m2); }
  keep *= step(0.22, g) * step(block, 0.5) * step(max(abs(uv.x - 0.5), abs(uv.y - 0.5)), 0.499); let sw = smoothstep(12.0, 17.0, d); let k = keep * grow * select(1.0, select(sw, 1.0 - sw, K.w > 0.0), K.w != 0.0); if (k < 0.02) { return mat4x4f(vec4f(0.0), vec4f(0.0), vec4f(0.0, 1.0, 0.0, 0.0), vec4f(0.0)); }
  let an = (h2 + h3) * 6.2831853 * select(1.0, 0.25, mode > 1.5); let ca = cos(an); let sa = sin(an); let wide = 1.0 + (min(pow(dens, -0.85), 4.0) - 1.0) * K2.y;
  var l = vec3f((p.x * ca - p.z * sa) * wide, p.y * hgt, (p.x * sa + p.z * ca) * wide) * k; var n = vec3f(nr.x * ca - nr.z * sa, nr.y, nr.x * sa + nr.z * ca);
  let e = 0.45; let gx = textureSampleLevel(hm, s, uv + vec2f(e, 0.0) / sz, 0.0).r - g; let gz = textureSampleLevel(hm, s, uv + vec2f(0.0, e) / sz, 0.0).r - g; let gn = normalize(vec3f(-gx, e, -gz)); l.y -= 0.012; let base = vec3f(xz.x, g + dot(l.xz, vec2f(gx, gz)) / e, xz.y);
  // 風:順風壓低加細浪,尖端動得多
  let yy = l.y * l.y * nr.w; let f0 = qNoise2(xz * 0.06 - w.xy * t * 0.35); let ph = h1 * 6.28 + dot(xz, vec2f(1.7, 2.3)); let wa = w.z * (0.25 + 0.9 * f0); let dir = vec3f(w.x, 0.0, w.y);
  let b1 = yy * wa * (2.2 + 1.3 * sin(t * 2.7 + ph) + 0.5 * sin(t * 6.1 + ph * 2.0)); let b0 = yy * wa * (2.2 + 1.3 * sin((t - dt) * 2.7 + ph) + 0.5 * sin((t - dt) * 6.1 + ph * 2.0)); let o = base + l + qShock(F, base, l.y * 1.1, 0.0);
  let fr = smoothstep(8.0, 30.0, d); return mat4x4f(vec4f(o + dir * b1 - vec3f(0.0, b1 * b1 / max(l.y, 0.02) * 0.4, 0.0), fr), vec4f(o + dir * b0 - vec3f(0.0, b0 * b0 / max(l.y, 0.02) * 0.4, 0.0), 0.0), vec4f(normalize(mix(n, gn, mix(K2.w, 0.92, fr))), 0.0), vec4f(tint, 1.0));
}`, [wFbm2, wNoise2, wShock]);

// 小塊幾何:每叢的頂點帶根的位置與序號(序號小的最後才消失)
class Patch {
  constructor() { this.p = []; this.n = []; this.r = []; this.c = []; this.i = []; }
  v(p, n, sway, root, c, ao) { this.p.push(p[0], p[1], p[2]); this.n.push(n[0] * 127, n[1] * 127, n[2] * 127, sway * 127); this.r.push(...root); this.c.push(clamp(c[0]) * 255, clamp(c[1]) * 255, clamp(c[2]) * 255, clamp(ao) * 255); return this.p.length / 3 - 1; }
  // 一片葉刃:d 傾倒方向、H 高、W 寬、lean 尖端外傾、seg 段數
  blade(root, o, az, H, W, lean, seg, c, c2, { keel = 0.25, sway = 1 } = {}) { const d = [cos(az), 0, sin(az)], s = [-sin(az), 0, cos(az)]; let a = -1, b = -1; for (let j = 0; j <= seg; j++) { const t = j / seg, x = lean * t * t, y = H * (t - 0.18 * lean / H * t * t), p = add(add(o, d, x), [0, y, 0]), w = W * 0.5 * (j === seg ? 0 : (1 - 0.75 * t * t) * (0.75 + 0.5 * min(1, t * 4))), nn = nrm([-d[0] * -1 * 0.7, 0.45 + lean / H * t, -d[2] * -1 * 0.7]), cc = lerp(c, c2, t), ao = 0.30 + 0.70 * pow(t, 0.7); if (j === seg) { const e = this.v(p, nn, sway, root, cc, ao); this.i.push(a, b, e); } else { const e = this.v(add(p, s, -w), nrm(add(nn, s, -keel)), sway, root, cc, ao), f = this.v(add(p, s, w), nrm(add(nn, s, keel)), sway, root, cc, ao); if (j) this.i.push(a, b, f, a, f, e); a = e; b = f; } } }
  // 闊葉:沿弧線往外翻,中肋淺、邊緣起皺。p0、p1 起訖仰角
  broad(root, az, L, W, p0, p1, rows, c, c2, r, { rib = 1.45, sway = 0.25, ruf = 0.16 } = {}) {
    const d = [cos(az), 0, sin(az)], s = [-sin(az), 0, cos(az)]; let c0 = [d[0] * 0.012, 0, d[2] * 0.012], pr = null; for (let j = 0; j <= rows; j++) {
      const t = j / rows, pit = mixf(p0, p1, t), f = add(mul(d, cos(pit)), [0, 1, 0], sin(pit)), up = nrm(cross(s, f)); if (j) c0 = add(c0, f, L / rows); const w = W * 0.5 * pow(sin(PI * (0.10 + 0.80 * pow(t, 0.8))), 0.9), cc = lerp(c, c2, t), ao = 0.35 + 0.65 * pow(t, 0.6), row = [-1, 0, 1].map(k => { const h = (k ? 0.34 : 0) + (k ? (r() - 0.5) * ruf * 2 : 0); return this.v(add(add(c0, s, k * w), up, h * w), nrm(add(up, s, -k * 0.45)), sway, root, k ? cc : mul(lerp(cc, [0.72, 0.76, 0.55], 0.45 * (1 - t)), 1), ao); });
      if (pr) for (let k = 0; k < 2; k++) this.i.push(pr[k], pr[k + 1], row[k + 1], pr[k], row[k + 1], row[k]); pr = row; }
  }
  disc(root, c0, m, R, k, c, c2, cup = 0.2) { const u = perp(m), v = cross(m, u), o = this.v(add(c0, m, -R * cup), m, 1, root, c2, 1), id = []; for (let i = 0; i < k; i++) { const a = i / k * TAU, q = i % 2 ? 0.86 : 1; id.push(this.v(add(add(c0, u, cos(a) * R * q), v, sin(a) * R * q), m, 1, root, c, 1)); } for (let i = 0; i < k; i++) this.i.push(o, id[i], id[(i + 1) % k]); }
  geometry() { const g = new THREE.InstancedBufferGeometry(), A = (k, a, s, N) => g.setAttribute(k, new THREE.BufferAttribute(a, s, N)); A('position', new Float32Array(this.p), 3, false); A('normal', new Int8Array(this.n), 4, true); A('root', new Float32Array(this.r), 4, false); A('color', new Uint8Array(this.c), 4, true); g.setIndex(new THREE.BufferAttribute(this.p.length / 3 < 65536 ? new Uint16Array(this.i) : new Uint32Array(this.i), 1)); g.instanceCount = 0; return g; }
}
const R2 = i => [(0.5 + i * 0.7548776662) % 1, (0.5 + i * 0.5698402910) % 1];
const GCOL = { fresh: lin(0.115, 0.185, 0.030), fresh2: lin(0.215, 0.275, 0.065), dry: lin(0.30, 0.235, 0.105), dry2: lin(0.43, 0.35, 0.18), leek: lin(0.075, 0.150, 0.045), leek2: lin(0.150, 0.240, 0.070), cab: lin(0.090, 0.170, 0.042), cab2: lin(0.200, 0.290, 0.090), dand: lin(0.80, 0.52, 0.02), lilac: lin(0.42, 0.24, 0.60), white: lin(0.72, 0.72, 0.66) };
function grassPatch(n0, seg, blades, seed = 7) { const P = new Patch(), r = rng(seed); for (let i = 0; i < n0; i++) { const root = [...R2(i), i / 900, r()]; for (let k = 0; k < blades; k++) { const dry = r() < 0.24, H = (0.085 + 0.095 * r()) * (dry ? 1.25 : 1), a = r() * TAU, o = [(r() - 0.5) * 0.09, 0, (r() - 0.5) * 0.09], c = vary(r, dry ? GCOL.dry : GCOL.fresh, 0.16); P.blade(root, o, a, H, 0.0060 + 0.0045 * r(), H * (0.25 + 0.75 * r()), seg, c, vary(r, dry ? GCOL.dry2 : GCOL.fresh2, 0.16)); } } return P.geometry(); }
function flowerPatch(kind, seed) {
  const P = new Patch(), r = rng(seed), n = 46; for (let i = 0; i < n; i++) {
    const root = [...R2(i + 11), i / n, r()], leafs = (k, H, W, c, c2, ln) => { for (let j = 0; j < k; j++) P.blade(root, [0, 0, 0], j / k * TAU + r() * 0.5, H * (0.7 + 0.6 * r()), W, ln * (0.8 + 0.5 * r()), 2, vary(r, c, 0.12), vary(r, c2, 0.12), { sway: 0.2 }); }, stem = (H, ln, az) => { P.blade(root, [0, 0, 0], az, H, 0.0042, ln, 2, GCOL.fresh, GCOL.fresh2); return add([cos(az) * ln, H - 0.18 * ln, sin(az) * ln], [0, 0, 0]); };
    if (kind === 0) { leafs(7, 0.035, 0.022, GCOL.fresh, GCOL.fresh2, 0.085); const m = 1 + (r() * 3 | 0); for (let j = 0; j < m; j++) { const az = r() * TAU, e = stem(0.07 + 0.07 * r(), 0.02, az); if (r() < 0.8) { P.disc(root, e, nrm([cos(az) * 0.25, 1, sin(az) * 0.25]), 0.017, 10, GCOL.dand, lin(0.70, 0.36, 0.01)); } else for (const m2 of [[0, 1, 0], [1, 0.2, 0], [0, 0.2, 1]]) P.disc(root, add(e, [0, 0.014, 0]), nrm(m2), 0.017, 8, lin(0.62, 0.62, 0.58), lin(0.45, 0.45, 0.40), 0); } }
    else if (kind === 1) { leafs(5, 0.06, 0.024, GCOL.fresh, GCOL.fresh2, 0.06); for (let j = 0; j < 2; j++) { const az = r() * TAU, H = 0.20 + 0.14 * r(), e = stem(H, 0.03, az); for (let k = 0; k < 6; k++) { const a = r() * TAU, m = nrm([cos(a), 0.6 + r(), sin(a)]); P.disc(root, add(add(e, m, 0.020), [0, -0.013 * k, 0]), m, 0.0135, 8, vary(r, GCOL.lilac, 0.12), lin(0.62, 0.52, 0.66)); } } }
    else { leafs(6, 0.025, 0.014, GCOL.fresh, GCOL.fresh2, 0.06); for (let j = 0; j < 2; j++) { const az = r() * TAU, H = 0.16 + 0.12 * r(), e = stem(H, 0.02, az); for (let k = 0; k < 7; k++) { const a = r() * TAU, m = nrm([cos(a), 0.9, sin(a)]); P.disc(root, add(add(e, m, 0.010), [0, -0.012 * k, 0]), m, 0.0062, 5, GCOL.white, GCOL.white, 0); } } }
  } return P.geometry();
}
const ROW = TAU / 7.2, CL = 3.6;       // 田壟間距(與 ground.js 的壟同相)、一塊菜畦的長
// 0 麥苗、1 青菜與蒜苗、2 油菜花
function cropPatch(kind, lod, seed) {
  const P = new Patch(), r = rng(seed); for (let k = 0; k < 4; k++) {
    if (kind === 0) for (let e = -1; e <= 1; e += 2) { const n = lod ? 20 : 44; for (let i = 0; i < n; i++) { const root = [(i + r() * 0.8) / n * CL, k * ROW + e * 0.135 + (r() - 0.5) * 0.05, 0, r()]; for (let b = 0; b < (lod ? 3 : 6); b++) { const H = 0.17 + 0.13 * r(); P.blade(root, [(r() - 0.5) * 0.05, 0, (r() - 0.5) * 0.04], r() * TAU, H, (lod ? 0.018 : 0.0085) * (0.8 + 0.5 * r()), H * (0.25 + 0.6 * r()), lod ? 1 : 3, vary(r, GCOL.leek, 0.12), vary(r, GCOL.leek2, 0.14)); } } }
    else if (kind === 1 && k === 3) for (let i = 0; i < 26; i++) { const root = [(i + r() * 0.5) / 26 * CL, k * ROW + (r() - 0.5) * 0.09, 0, r()]; for (let b = 0; b < (lod ? 3 : 7); b++) { const H = 0.22 + 0.14 * r(); P.blade(root, [(r() - 0.5) * 0.03, 0, (r() - 0.5) * 0.03], b * 2.4 + r(), H, (lod ? 0.024 : 0.013) * (0.8 + 0.4 * r()), H * (0.2 + 0.5 * r()), lod ? 1 : 3, vary(r, GCOL.fresh, 0.1), vary(r, GCOL.leek2, 0.12)); } }
    else if (kind === 1) for (let i = 0; i < 12; i++) { const root = [(i + 0.5 + (r() - 0.5) * 0.3) / 12 * CL, k * ROW + (r() - 0.5) * 0.07, 0, r()], n = lod ? 6 : 13, z = 0.75 + 0.5 * r(); for (let b = 0; b < n; b++) { const t = b / (n - 1), c = vary(r, lerp(GCOL.cab, GCOL.cab2, t * 0.8), 0.12); P.broad(root, b * 2.4 + r() * 0.4, (0.20 - 0.07 * t) * z * (0.85 + 0.3 * r()), (0.125 - 0.03 * t) * z * (lod ? 1.3 : 1), 0.55 + 0.85 * t, -0.25 + 1.35 * t, lod ? 2 : 4, mul(c, 0.86), c, r); } }
    else for (const e of [-0.14, 0.14]) for (let i = 0; i < 12; i++) { const root = [(i + r()) / 12 * CL, k * ROW + e + (r() - 0.5) * 0.10, 0, r()], H = 0.50 + 0.24 * r(), m = lod ? 2 : 3; for (let j = 0; j < m; j++) { const az = r() * TAU, ln = 0.05 + 0.09 * r(), h = H * (0.8 + 0.25 * r()), top = [cos(az) * ln, h - 0.18 * ln, sin(az) * ln]; P.blade(root, [0, 0, 0], az, h, lod ? 0.016 : 0.009, ln, lod ? 1 : 3, GCOL.fresh, GCOL.leek2, { sway: 0.35 }); if (!lod) for (let u = 0; u < 3; u++) P.blade(root, [top[0] * u * 0.25, h * (0.18 + 0.2 * u), top[2] * u * 0.25], r() * TAU, 0.05, 0.034, 0.10, 2, GCOL.leek2, GCOL.cab2, { sway: 0.35 }); for (let u = 0; u < (lod ? 2 : 9); u++) { const a = u * 2.4 + r(), q = lod ? 0 : 0.032 * sqrt((u + 0.5) / 9); P.disc(root, add(top, [cos(a) * q, 0.012 - (lod ? 0.05 * u : 0.10 * q * 8 * r()), sin(a) * q]), nrm([cos(a) * 0.4, 1, sin(a) * 0.4]), lod ? 0.040 : 0.0125, lod ? 4 : 5, vary(r, lin(0.78, 0.60, 0.035), 0.08), lin(0.66, 0.46, 0.02), 0); } } }
  } return P.geometry();
}

// 跟著鏡頭的草、野花,與田裡的作物。quality 是草的密度倍率;on = false 不畫
export class Grass {
  // solids:房屋基地 {x, z, ry, w, d};avoid:[x, z, r]
  constructor(S, { solids = [], avoid = [], radius = 46, quality = 1 } = {}) {
    this.S = S; const G = S.ground, t0 = performance.now(), W = 1280, D = 800, m = new Uint8Array(W * D), put = (x, z, R, f) => { const kx = W / MAP.w, kz = D / MAP.d; for (let j = max(0, floor((z - R - MAP.z0) * kz)); j <= min(D - 1, (z + R - MAP.z0) * kz); j++) for (let i = max(0, floor((x - R - MAP.x0) * kx)); i <= min(W - 1, (x + R - MAP.x0) * kx); i++) if (f(MAP.x0 + (i + 0.5) / kx - x, MAP.z0 + (j + 0.5) / kz - z)) m[j * W + i] = 255; };
    for (const s of solids) { const c = cos(s.ry), q = sin(s.ry); put(s.x, s.z, hypot(s.w, s.d) / 2 + 0.6, (dx, dz) => abs(dx * c - dz * q) < s.w / 2 + 0.35 && abs(dx * q + dz * c) < s.d / 2 + 0.35); } for (const [x, z, r] of avoid) put(x, z, r, (a, b) => a * a + b * b < r * r);
    const mk = this.mask = new THREE.DataTexture(m, W, D, THREE.RedFormat, THREE.UnsignedByteType); mk.minFilter = mk.magFilter = THREE.LinearFilter; mk.needsUpdate = true; this.TS = 2.5; this.on = true; this.R = radius; this.q = quality; this.layers = []; this.last = new THREE.Vector3(1e9, 0, 0); this.lq = new THREE.Quaternion(); this.fr = new THREE.Frustum(); this.m = new THREE.Matrix4();
    // 草:五級叢數,越遠越少、越寬
    const NT = [900, 450, 225, 112, 56], L = this.gr = NT.map((n, i) => this.#layer(grassPatch(n, [3, 2, 2, 1, 1][i], 5), [0, this.TS, radius, 0], [6.0 * quality, 1, 0, 0.62], 3000)); L.forEach((l, i) => { l.n = NT[i]; });
    this.fl = [0, 1, 2].map(k => this.#layer(flowerPatch(k, 31 + k), [1, 6, 30, 0], [11, 0.12, k, 0.35], 160));
    this.cr = []; FIELDS.forEach(([fx, fz, w, d, a, kind], fi) => { if (kind > 1) return; const crop = fi % 7 === 1 ? 2 : kind, c = cos(a), s = sin(a), [A, B] = kind === 1 ? [d, w] : [w, d]; for (let k = Math.ceil((-B / 2) / ROW / 4 - 1); k * 4 * ROW < B / 2; k++) for (let i = 0; i * CL < A; i++) { const p = -A / 2 + i * CL, q = (k * 4 + 0.25) * ROW, [u, v] = kind === 1 ? [q, p] : [p, q]; const cx = kind === 1 ? q + 1.5 * ROW : p + CL / 2, cz = kind === 1 ? p + CL / 2 : q + 1.5 * ROW; this.cr.push({ kind: crop, x: fx + u * c - v * s, z: fz + u * s + v * c, c: kind === 1 ? -s : c, s: kind === 1 ? c : s, mx: fx + cx * c - cz * s, mz: fz + cx * s + cz * c, sd: nh(i, k, floor(fx)) }); } });
    this.cl = [0, 1, 2].map(k => [0, 1].map(l => this.#layer(cropPatch(k, l, 61 + k * 7 + l), [2, 0, 85, l ? -1 : 1], [200, 0, 0, 0.45], 700)));
    this.ms = performance.now() - t0; S.scene.onBeforeRender = (p => (...a) => { p?.apply(S.scene, a); const on = this.on && a[2] === S.camera; for (const l of this.layers) l.o.visible = on && l.c > 0; })(S.scene.onBeforeRender); S.addTick(() => this.update(S.camera));
  }
  #layer(g, K, K2, cap) {
    const G = this.S.ground, a = (n, t = 'vec4') => attribute(n, t), T = new THREE.InstancedBufferAttribute(new Float32Array(cap * 4), 4), I = new THREE.InstancedBufferAttribute(new Float32Array(cap), 1); T.setUsage(THREE.DynamicDrawUsage); I.setUsage(THREE.DynamicDrawUsage); g.setAttribute('iT', T); g.setAttribute('iS', I);
    const V = wCoverV({ F: FT, hm: texture(G.heightTex), sp: texture(G.splatTex), mk: texture(this.mask), s: sampler(G.heightTex), p: positionGeometry, nr: a('normal'), root: a('root'), col: a('color'), T: a('iT'), sd: a('iS', 'float'), t: uTime, dt: uDt, w: uWind, cam: uCamPos, mn: vec2(G.min.x, G.min.y), sz: vec2(G.size.x, G.size.y), K: uniform(new THREE.Vector4(...K)), K2: uniform(new THREE.Vector4(...K2)) }), wp = V.element(0).xyz;
    const m = new THREE.NodeMaterial(); m.name = 'grass'; m.lights = m.fog = false; m.side = THREE.DoubleSide; m.vertexNode = clipOf(wp); const c = varying(vec4(a('color').xyz.mul(a('color').xyz).mul(V.element(3).xyz), mix(a('color').w, float(0.92), V.element(0).w))), P = varying(wp), N = varying(V.element(2).xyz).normalize(), Vd = uCamPos.sub(P).normalize(); m.fragmentNode = lit({ wp, prev: V.element(1).xyz, albedo: c.xyz.mul(c.w.mul(0.45).add(0.55)), normal: wFace({ N, V: Vd }), rough: float(0.86), ao: c.w.mul(0.65).add(0.35), trans: float(0.55), shadowQ: 0 });
    const o = new THREE.Mesh(g, m); o.frustumCulled = false; o.matrixAutoUpdate = false; o.visible = false; o.renderOrder = -2; this.S.scene.add(o); const l = { o, g, T, I, c: 0, cap, tri: g.index.count / 3 }; this.layers.push(l); return l;
  }
  update(cam) {
    if (this.last.distanceToSquared(cam.position) < 0.0025 && abs(this.lq.dot(cam.quaternion)) > 0.999995 && this.lf === cam.fov) return; this.last.copy(cam.position); this.lq.copy(cam.quaternion); this.lf = cam.fov; for (const l of this.layers) l.c = 0; const { x: cx, y: cy, z: cz } = cam.position, G = this.S.ground, hy = max(0, cy - G.y(cx, cz)), F = this.fr.setFromProjectionMatrix(this.m.multiplyMatrices(cam.projectionMatrix, cam.matrixWorldInverse), THREE.WebGPUCoordinateSystem, true).planes, seen = (x, y, z, r) => { for (let q = 0; q < 6; q++) { const p = F[q]; if (p.normal.x * x + p.normal.y * y + p.normal.z * z + p.constant < -r) return false; } return true; };
    const push = (l, x, z, c, s, sd) => { if (l.c >= l.cap) return; const i = l.c++; l.T.array.set([x, z, c, s], i * 4); l.I.array[i] = sd; }, T = this.TS, R = this.R, near = 6.0 * this.q;
    if (hy < R) { const n = Math.ceil(R / T), ix = floor(cx / T), iz = floor(cz / T); for (let j = -n; j <= n; j++) for (let i = -n; i <= n; i++) { const x = (ix + i) * T, z = (iz + j) * T, mx = x + T / 2, mz = z + T / 2, d = max(0, hypot(mx - cx, mz - cz) - T * 0.71); if (d > R || mx < MAP.x0 || mz < MAP.z0 || mx > MAP.x0 + MAP.w || mz > MAP.z0 + MAP.d) continue; const y = G.y(mx, mz); if (y < 0.1 || !seen(mx, y, mz, 2.2)) continue; if (G.field('road', mx, mz) < -2.5 || G.field('plaza', mx, mz) < -2.5) continue; const need = 900 * pow(min(1, near / max(d, near)), 1.35); let l = 0; while (l < 4 && this.gr[l + 1].n >= need) l++; push(this.gr[l], x, z, 1, 0, nh(ix + i, 3, iz + j)); }
      const n2 = 5, jx = floor(cx / 6), jz = floor(cz / 6); for (let j = -n2; j <= n2; j++) for (let i = -n2; i <= n2; i++) { const x = (jx + i) * 6, z = (jz + j) * 6, d = hypot(x + 3 - cx, z + 3 - cz) - 4.3; if (d > 30 || !seen(x + 3, G.y(x + 3, z + 3), z + 3, 4.5)) continue; for (const l of this.fl) push(l, x, z, 1, 0, nh(jx + i, 9, jz + j)); } }
    for (const c of this.cr) { const d = hypot(c.mx - cx, hy, c.mz - cz); if (d > 85 || !seen(c.mx, G.y(c.mx, c.mz), c.mz, 3)) continue; const [a, b] = this.cl[c.kind]; if (d < 20) push(a, c.x, c.z, c.c, c.s, c.sd); if (d > 9) push(b, c.x, c.z, c.c, c.s, c.sd); }
    for (const l of this.layers) { l.g.instanceCount = l.c; if (l.c) for (const [a, k] of [[l.T, 4], [l.I, 1]]) { a.clearUpdateRanges(); a.addUpdateRange(0, l.c * k); a.needsUpdate = true; } } this.tri = this.layers.reduce((s, l) => s + l.c * l.tri, 0);
  }
}
const wFace = wgslFn(/* wgsl */`fn qFace(N: vec3f, V: vec3f) -> vec3f { let d = dot(N, V); return normalize(N + V * max(0.12 - d, 0.0)); }`);

// ── 種樹 ──
const WL = ['willowA', 'willowB', 'willowC', 'willowD', 'willowE', 'willowF'], WP = ['weepA', 'weepB'], FAN = ['fanA', 'fanB'], BARE = ['bareA', 'bareB', 'bareC', 'bareD'];
const GROUP = { ...Object.fromEntries([...WL, ...WP].map(k => [k, '老柳與垂柳'])), fanA: '小柳', fanB: '小柳', ...Object.fromEntries(BARE.map(k => [k, '寒林'])), shrubA: '灌木', shrubB: '灌木', bamboo: '竹叢', peach: '桃杏', reed: '蘆葦' };
const TRUNK = { willowA: 0.95, willowB: 0.9, willowC: 0.9, willowD: 0.9, willowE: 1.1, willowF: 0.8, weepA: 0.8, weepB: 0.65, fanA: 0.35, fanB: 0.5, bareA: 0.4, bareB: 0.6, bareC: 0.6, bareD: 0.7, peach: 0.35, bamboo: 1.2, shrubA: 0.5, shrubB: 0.7, reed: 0 };

// 對著原畫種的:[種類, x, z, 縮放, 朝向(0 = 照畫裡的樣子)]。x 由原掃描像素換算,城內依街坊的實際位置平移
const HERO = [
  // s00 溪橋兩頭的寒樹
  ['bareC', 209.5, 13.5, 1.05, 0], ['bareA', 214.5, 2.0, 1.05, 0], ['bareD', 217.5, 9.5, 0.95, 0.3], ['bareB', 197.5, 13.0, 1.0, 0], ['bareC', 195.0, 17.5, 0.95, 2.6], ['bareA', 193.5, 10.5, 1.1, 1], ['bareD', 199.0, 21.0, 0.9, 1.4],
  // s01 林間茅舍:霧裡的高柳、壓著屋角的老柳、屋前屋後的寒林
  ['fanA', 197, -17, 1.35, 0], ['fanA', 200.5, -21, 1.25, 1.5], ['fanA', 194.5, -23, 1.3, 3], ['fanA', 203, -27, 1.2, 4], ['willowD', 193.4, -9.5, 0.95, 0], ['bareA', 171.5, -3.5, 1.05, 0], ['bareB', 169.0, -1.5, 1.05, 0.4], ['bareC', 173.6, -1.2, 0.95, 3.1], ['bareA', 180.8, -4.2, 1.1, 2], ['bareB', 182.4, -10.4, 1.0, 1], ['bareA', 177.8, -14.6, 1.15, 4], ['bareD', 187.6, -10.8, 0.9, 5], ['bareA', 164.8, -11.4, 1.0, 5], ['bareB', 173.2, -20.4, 1.05, 2.4], ['bareA', 190.4, -21.5, 1.1, 0.7],
  // s02 老柳林
  ['willowD', 163.6, 20.5, 1.0, 0], ['willowB', 161.6, 27.4, 1.08, 0], ['willowC', 153.6, 22.0, 1.0, 0], ['willowA', 150.6, 27.6, 1.08, 0], ['willowC', 148.0, 21.8, 0.95, 0.4], ['willowD', 146.6, 27.4, 0.92, 3.3], ['willowF', 142.6, 25.2, 0.9, 0.2], ['willowE', 137.6, 22.4, 0.95, 0], ['willowA', 166.0, 32.5, 0.95, 2], ['willowB', 153.0, 34.5, 0.95, 1.4], ['willowA', 146.4, -3.0, 0.82, 1], ['willowC', 140.6, -8.2, 0.80, 2], ['fanA', 143.6, -12.4, 1.1, 0], ['bareA', 160.4, -8.4, 1.0, 0], ['bareB', 163.6, -21.4, 1.0, 2], ['bareA', 157.0, -13.0, 1.05, 3], ['bareC', 152.2, -8.8, 0.9, 0],
  // s03 村口、掃墓歸來的路邊
  ['fanA', 137.2, -11.0, 1.15, 0], ['fanA', 139.2, -16.0, 1.1, 2.2], ['willowC', 122.8, -10.8, 0.85, 0], ['fanA', 124.4, -22.0, 1.1, 1], ['willowA', 113.0, -10.6, 0.80, 0.4], ['willowE', 126.0, 11.4, 1.0, 0.2], ['willowB', 118.6, 34.0, 1.05, 0], ['willowC', 122.4, 41.0, 1.0, 0], ['willowD', 113.2, 22.6, 0.92, 0], ['fanB', 122.6, -34.0, 1.1, 0], ['fanA', 119.6, -37.0, 1.1, 1], ['fanA', 135.0, -29.0, 1.1, 2],
  // s04 碼頭:歪在岸邊的老柳、屋後的枯樹
  ['willowD', 91.6, 4.6, 0.95, Math.PI], ['fanB', 108.6, -12.2, 1.0, 0], ['bareB', 107.4, -33.6, 0.95, 0], ['bareD', 112.0, -31.0, 0.85, 0], ['willowA', 87.0, -34.6, 0.78, 0.5], ['fanA', 74.8, -39.0, 1.1, 0],
  // s06 縴夫上岸處的兩株、s07 橋東南岸的兩株大柳與北岸兩株
  ['willowC', 35.6, -6.4, 0.92, 0.3], ['willowA', 39.4, -7.6, 0.85, 0], ['willowB', 21.4, 28.6, 1.12, 0], ['willowF', 13.8, 32.0, 1.10, 0], ['weepB', 40.0, 31.4, 1.08, 0.3], ['willowC', 26.6, -9.4, 0.88, 0.2], ['fanA', 22.6, -10.6, 1.1, 0],
  // s08、s09 河灣:對岸、酒樓背後與屋前
  ['willowD', -13.0, -37.0, 0.95, 0.5], ['willowA', -17.4, -45.6, 0.9, 2], ['fanB', -2.0, -25.0, 1.1, 0], ['bareD', -53.6, 21.2, 1.05, 0], ['fanA', -37.4, 9.6, 1.25, 0], ['fanA', -33.6, 5.4, 1.2, 2], ['fanB', -50.6, 12.4, 1.1, 1], ['fanA', -52.0, 58.6, 1.1, 0], ['fanB', -40.6, 57.6, 1.1, 1], ['fanA', -36.0, 53.6, 1.1, 3], ['willowA', -57.4, -11.6, 0.88, 0], ['bareB', -58.4, 4.6, 0.95, 0], ['fanA', -58.6, -25.0, 1.15, 0], ['willowC', -59.6, -39.0, 0.9, 1], ['fanB', -60.0, -53.0, 1.1, 0],
  // s10 十字路口的三幹老槐、卦攤旁的大柳
  ['bareD', -68.7, 28.2, 1.0, 0], ['willowE', -92.2, 19.8, 1.10, 0], ['willowC', -76.8, 8.6, 0.85, 0], ['bareB', -77.2, -6.0, 0.95, 1], ['bareD', -77.6, -20.6, 0.85, 2], ['fanB', -87.4, 50.6, 1.1, 0], ['fanA', -76.0, 50.8, 1.1, 1], ['bareB', -91.0, 9.0, 0.95, 0],
  // s11 官廳門前的柳蔭、竹叢
  ['willowB', -112.4, 13.0, 0.98, 0], ['willowC', -115.6, 11.0, 0.95, 0.4], ['willowA', -118.8, 11.6, 0.95, 0], ['willowD', -121.0, 7.2, 0.9, 1], ['bareD', -102.4, 14.6, 0.98, 0], ['fanA', -102.6, 36.6, 1.2, 0], ['bamboo', -104.0, 41.0, 0.9, 0], ['bamboo', -101.6, 43.4, 0.85, 2], ['fanB', -104.6, 47.0, 1.1, 1], ['fanA', -108.6, 46.6, 1.1, 2],
  // s13 城內街邊
  ['willowD', -180.4, 15.6, 0.90, 0], ['fanA', -168.0, 10.0, 1.15, 0], ['fanB', -167.4, 40.6, 1.1, 0], ['fanA', -198.0, 45.8, 1.1, 1], ['fanB', -181.4, 46.0, 1.1, 0], ['fanA', -167.0, -16.0, 1.15, 0], ['willowA', -171.0, -22.0, 0.8, 0],
  // s14、s15 井邊的柳、竹、垂柳、南街屋前
  ['willowD', -229.8, 12.6, 1.0, 0], ['fanA', -211.6, 47.6, 1.15, 0], ['fanB', -214.4, 51.6, 1.1, 2], ['fanA', -233.6, 44.0, 1.15, 0], ['bamboo', -233.4, 2.0, 0.9, 0], ['bamboo', -237.0, 1.0, 0.85, 1], ['bamboo', -230.6, 0.0, 0.8, 2], ['weepA', -254.6, 15.2, 1.0, 0], ['bareD', -252.8, 34.6, 0.92, 0], ['fanA', -250.0, 46.6, 1.2, 0],
  ['peach', 134.0, 10.0, 1.0, 0], ['peach', 146.8, 10.4, 0.95, 2], ['peach', 179.8, -13.0, 1.0, 1], ['peach', 185.6, -10.6, 0.9, 4], ['peach', 153.0, -28.6, 1.0, 0], ['peach', 169.6, 41.0, 1.0, 3], ['peach', -117.6, -13.4, 1.05, 0], ['peach', -122.6, -12.6, 0.95, 2], ['peach', -186.0, -10.0, 1.0, 0], ['peach', 16.6, 41.0, 0.95, 1], ['peach', 121.4, -13.6, 0.9, 0], ['peach', 60.0, -40.4, 1.0, 0],
];
// 寒林的樹叢:[x, z, 半徑, 株數]
const GROVES = [[184, -26, 13, 12], [168, -26, 9, 7], [205, -9, 9, 8], [218, -16, 12, 12], [228, 9, 14, 14], [212, 27, 11, 9], [182, 24, 11, 9], [236, -34, 14, 10], [150, -20, 8, 6], [186, 62, 13, 10], [140, 46, 11, 9], [130, -40, 11, 8], [222, 56, 14, 11], [110, -72, 11, 8], [70, -62, 10, 7], [6, -40, 9, 6], [-10, -58, 10, 7], [40, -86, 10, 7], [-52, 74, 10, 6], [4, 62, 10, 7], [46, 56, 9, 6], [-98, -74, 10, 7], [128, -100, 14, 9], [176, -128, 16, 10], [250, -70, 15, 9], [262, 20, 16, 10], [274, -20, 14, 8], [90, 118, 13, 8], [-20, 120, 14, 8], [-90, 120, 13, 7], [30, -150, 16, 9], [-90, -140, 14, 8]];

// 把全部草木種進世界。在街坊擺好(S.town.solids)之後、S.finish() 前後呼叫都行。
// avoid:[[x, z, 半徑], ...] 不種;grass、far 可關掉草地與地圖外的遠林
// 回傳 counts 各類數量、kinds 各種數量、trees [{ kind, x, y, z, h, r, ry, s }](h 樹高、r 外接球半徑)、
// trunks [[x, z, 半徑], ...](給行人避開)、perch [[x, y, z], ...](可以停鳥的枝頭)、flora、grass
export function plantAll(S, { avoid = [], grass = true, far = true } = {}) {
  const t0 = performance.now(), G = S.ground, F = S.flora = new Flora(S), r = rng(4242), solids = S.town.solids, TR = { far: [14, 52, 230] }, SM = { far: [8, 30, 420], imp: false, shadow: 130 };
  for (const k of ['shrubA', 'shrubB', 'reed']) F.define(k, SM); for (const k of [...WL, ...WP, ...FAN, ...BARE, 'peach', 'bamboo']) F.define(k, TR);
  const wall = sampleLine(WALL.pts.map(p => [...p, 0]), 4), grid = new Map(), key = (x, z) => `${floor(x / 6)},${floor(z / 6)}`, near = (x, z, d) => { const n = Math.ceil(d / 6), i = floor(x / 6), j = floor(z / 6); for (let a = -n; a <= n; a++) for (let b = -n; b <= n; b++) for (const p of grid.get(`${i + a},${j + b}`) ?? []) if (hypot(p[0] - x, p[1] - z) < min(d, d * 0.5 + p[2] * 0.5)) return true; return false; };
  const inside = (x, z) => x > MAP.x0 + 1 && x < MAP.x0 + MAP.w - 1 && z > MAP.z0 + 1 && z < MAP.z0 + MAP.d - 1, trunks = [], trees = [], count = {};
  // 可以落腳:離路、房屋、水、別的樹都夠遠
  const free = (x, z, { rad = 0.6, road = 1.0, house = 0.9, gap = 3, y = 0.9, wallD = 10.4, plaza = 0.3 } = {}) => {
    if (!inside(x, z) || G.y(x, z) < y) return false; if (G.field('road', x, z) < road + rad || G.field('path', x, z) < 0.5 + rad || G.field('plaza', x, z) < plaza) return false; if (abs(G.field('wallD', x, z)) < wallD) return false;
    for (const s of solids) { const dx = x - s.x, dz = z - s.z, R = (s.w + s.d) / 2 + 4; if (abs(dx) > R || abs(dz) > R) continue; const c = cos(s.ry), q = sin(s.ry), m = min(s.w, s.d) > 3 ? house : 0.3; if (abs(dx * c - dz * q) < s.w / 2 + rad + m && abs(dx * q + dz * c) < s.d / 2 + rad + m) return false; }
    for (const [ax, az, ar] of avoid) if (hypot(x - ax, z - az) < ar + rad) return false; return !near(x, z, gap); };
  const put = (k, x, z, { s = 1, ry = r() * TAU, y = null, tilt = 0, gap = 3.2, tint = null } = {}) => { const yy = y ?? G.y(x, z) - 0.04, v = 0.90 + 0.2 * r(), w = (r() - 0.5) * 0.08; F.add(k, x, yy, z, { s, ry, tilt, tdir: r() * TAU, tint: tint ?? [v * (1 + w), v, v * (1 - w)] }); const kk = key(x, z); (grid.get(kk) ?? grid.set(kk, []).get(kk)).push([x, z, gap]); count[k] = (count[k] ?? 0) + 1; const g = GROUP[k], big = g !== '灌木' && g !== '蘆葦'; if (big) { trees.push({ kind: k, x, y: yy, z, h: F.kinds.get(k).top * s, r: F.kinds.get(k).R * s, ry, s }); trunks.push([x, z, TRUNK[k] * s]); } return true; };
  const pick = a => a[r() * a.length | 0], R = (a, b) => a + (b - a) * r();
  // 指定位置被占就往外繞圈找最近的空位
  const snap = (k, x, z, s, ry, reach = 7) => { const rad = TRUNK[k] * s * 0.8; for (let d = 0; d <= reach; d += 0.5) for (let i = 0, n = d ? Math.ceil(d * 5) : 1; i < n; i++) { const a = i / n * TAU + d, u = x + cos(a) * d, v = z + sin(a) * d; if (free(u, v, { rad, gap: k === 'bamboo' || k === 'peach' ? 2.2 : 2.6, road: 0.6, house: 0.5, y: 0.6, plaza: -3 })) return put(k, u, v, { s: s * R(0.97, 1.03), ry: ry + (r() - 0.5) * 0.25, gap: 3 }); } return false; };
  let miss = 0; for (const [k, x, z, s, ry] of HERO) if (!snap(k, x, z, s, ry)) miss++;

  // 水邊:沿中線兩側。碼頭一帶與橋頭不長
  const dock = (x, z) => (x > 24 && x < 116 && z < 26 + (x - 60) * 0.25 && z > -20) || hypot(x, z) < 23 || (abs(z - 24) < 9 && x < -110 && x > -150);
  const along = (line, step, fn) => { const L = sampleLine(line, step); for (const p of L) for (const sd of [-1, 1]) { const off = d => [p[0] - p[4] * sd * (p[2] / 2 + d), p[1] + p[3] * sd * (p[2] / 2 + d)]; fn(off, sd, p); } };
  along(RIVER, 4.6, off => { const [x, z] = off(R(5.5, 11)); if (dock(x, z) || r() > 0.62) return; const q = r(), k = q < 0.60 ? pick(WL) : q < 0.76 ? pick(WP) : q < 0.94 ? pick(FAN) : pick(BARE); if (free(x, z, { gap: 6.2, y: 1.2 })) put(k, x, z, { s: R(0.82, 1.08), gap: 6 }); });
  along(CREEK, 4.2, off => { const [x, z] = off(R(3, 7)); if (r() > 0.55) return; const q = r(), k = q < 0.36 ? pick(WL) : q < 0.46 ? 'weepB' : q < 0.72 ? pick(FAN) : pick(BARE); if (free(x, z, { gap: 4.6, y: 1.0 })) put(k, x, z, { s: R(0.8, 1.05), gap: 4.6 }); });
  // 護城河兩岸:柳蔭夾岸,近城門最密
  along(MOAT, 3.0, (off, sd, p) => { for (let i = 0; i < 2; i++) { const [x, z] = off(R(4.6, sd > 0 ? 9 : 10)), dz = abs(z - 24); if (dz < 9 || r() > (dz < 70 ? 0.72 : 0.42)) continue; const q = r(), k = q < 0.34 ? pick(WL) : q < 0.46 ? pick(WP) : q < 0.94 ? pick(FAN) : pick(BARE); if (free(x, z, { gap: 3.9, y: 1.3, wallD: 9.8 })) put(k, x, z, { s: R(0.85, 1.15), gap: 3.9 }); } });
  // 寒林
  for (const [gx, gz, gr, n0] of GROVES) for (let i = 0, m = 0, n = round(n0 * 0.85); i < n * 6 && m < n; i++) { const a = r() * TAU, d = gr * sqrt(r()), x = gx + cos(a) * d, z = gz + sin(a) * d * 0.8, k = r() < 0.42 ? 'bareA' : r() < 0.5 ? 'bareB' : pick(['bareC', 'bareD', 'fanA']); if (free(x, z, { gap: 2.7, y: 1.6 })) { put(k, x, z, { s: R(0.78, 1.18), gap: 2.7 }); m++; } }
  // 田埂、村舍四周、城內院落
  FIELDS.forEach(([fx, fz, w, d, a]) => { const c = cos(a), s = sin(a), u = w / 2 + 1.6, v = d / 2 + 1.6; for (const [x0, z0, x1, z1] of [[-u, -v, u, -v], [u, -v, u, v], [u, v, -u, v], [-u, v, -u, -v]]) { if (r() < 0.48) continue; const L = hypot(x1 - x0, z1 - z0); for (let t = R(2, 9); t < L; t += R(5, 13)) { const lx = x0 + (x1 - x0) * t / L, lz = z0 + (z1 - z0) * t / L, x = fx + lx * c - lz * s, z = fz + lx * s + lz * c; if (G.field('field', x, z) > 0.4) continue; const q = r(), k = q < 0.36 ? pick(FAN) : q < 0.54 ? pick(BARE) : q < 0.80 ? pick(WL) : 'shrubA'; if (free(x, z, { gap: 4 })) put(k, x, z, { s: R(0.75, 1.0), gap: 4 }); } } });
  for (const s of solids) { if (min(s.w, s.d) < 4.5) continue; const wd = G.field('wallD', s.x, s.z), city = wd > 10, rural = s.x > 114 || abs(s.z) > 66 || (s.z < -40 && s.x > -60); if (r() > (city ? 0.16 : rural ? 0.85 : 0.13)) continue; for (let i = 0, m = 0; i < 10 && m < (rural ? 2 : 1); i++) { const a = r() * TAU, d = max(s.w, s.d) / 2 + R(1.6, 5), x = s.x + cos(a) * d, z = s.z + sin(a) * d, q = r(), k = rural ? (q < 0.42 ? pick(BARE) : q < 0.78 ? pick(FAN) : q < 0.9 ? 'peach' : 'bamboo') : q < 0.6 ? pick(FAN) : q < 0.85 ? pick(['bareB', 'bareD']) : 'bamboo'; if (free(x, z, { gap: 4.4, house: 1.2 })) { put(k, x, z, { s: R(0.8, 1.05), gap: 4.4 }); m++; } } }
  // 城牆頭與牆坡上的雜樹(牆的斷面見 landmarks.js 的 cityWall)
  const wallY = t => { const P = [[0, 1.03], [0.5, 1], [0.64, 0.68], [0.82, 0.32], [1, 0]]; for (let i = 1; i < 5; i++) if (t <= P[i][0]) return 2.3 + mixf(P[i - 1][1], P[i][1], (t - P[i - 1][0]) / (P[i][0] - P[i - 1][0])) * (WALL.h - 0.25) - 0.35; return 2.6; };
  for (const p of wall) { if (abs(p[1] - WALL.gateZ) < 16 || abs(p[1]) > 235) continue; for (let i = 0; i < 3; i++) { if (r() > (abs(p[1] - 24) < 90 ? 0.34 : 0.15)) continue; const o = (r() - 0.5) * (r() < 0.72 ? 0.84 : 1.6) * WALL.half, x = p[0] - p[4] * o + R(-1, 1), z = p[1] + p[3] * o + R(-1.5, 1.5), t = abs(o) / WALL.half; if (near(x, z, 3.4)) continue; const q = r(), k = q < 0.36 ? pick(['bareB', 'bareC', 'bareD']) : q < 0.58 ? pick(FAN) : q < 0.8 ? 'shrubA' : 'shrubB'; put(k, x, z, { s: R(0.62, 0.88), y: wallY(t), gap: 3.4 }); } }
  // 灌木與蘆葦
  let ns = 0; const shrub = (x, z) => { if (ns < 300 && free(x, z, { gap: 1.7, y: 0.45, rad: 0.5, road: 0.5 })) { put(r() < 0.56 ? 'shrubA' : 'shrubB', x, z, { s: R(0.7, 1.25), gap: 1.7 }); ns++; } };
  for (const [L, n, a, b] of [[RIVER, 3.4, 1.6, 7], [CREEK, 3.2, 1.2, 5], [MOAT, 3.8, 1.5, 5]]) along(L, n, off => { const [x, z] = off(R(a, b)); if (!(dock(x, z) && r() < 0.8) && noise2(x * 0.07 + 5, z * 0.07) > 0.42 && r() < 0.75) shrub(x, z); });
  for (const t of trees.slice()) if (t.x > 100 && r() < 0.42) shrub(t.x + R(-4, 4), t.z + R(-4, 4));
  let nr = 0; for (const [L, n, thr] of [[RIVER, 1.9, 0.54], [CREEK, 1.5, 0.40], [MOAT, 2.3, 0.60]]) along(L, n, off => { for (let i = 0; i < 2; i++) { const [x, z] = off(R(-0.6, 4.2)); if (nr >= 560 || !inside(x, z) || (dock(x, z) && !(z > 20 && x > 30)) || noise2(x * 0.045 + 60, z * 0.045) < thr) continue; const y = G.y(x, z); if (y < -0.45 || y > 0.75 || near(x, z, 0.9) || solids.some(s => hypot(s.x - x, s.z - z) < max(s.w, s.d) / 2 + 0.6)) continue; put('reed', x, z, { s: R(0.75, 1.2), y: y - 0.05, gap: 0.9 }); nr++; } });
  const t1 = performance.now(), out = []; let edge = 0; if (far) for (const o of farTrees(S, F, r)) if (o.d < 170) { F.add(o.K.name, o.x, o.y, o.z, { s: o.s, ry: o.ry, tint: o.t }); edge++; } else out.push(o); F.finish(out); const t2 = performance.now(); if (grass) S.grass = new Grass(S, { solids, avoid });
  const groups = {}; for (const k in count) groups[GROUP[k]] = (groups[GROUP[k]] ?? 0) + count[k]; groups['邊外近樹'] = edge; groups['遠林看板'] = out.length;
  const perch = []; for (const t of trees) { const K = F.kinds.get(t.kind); if (!K.T.perch.length || t.kind[0] === 'f') continue; const c = cos(t.ry), s = sin(t.ry); for (const p of K.T.perch) perch.push([t.x + (p[0] * c + p[2] * s) * t.s, t.y + p[1] * t.s, t.z + (-p[0] * s + p[2] * c) * t.s]); }
  S.log('草木', JSON.stringify(groups), `擺放 ${(t1 - t0).toFixed(0)}ms 幾何與圖集 ${(t2 - t1).toFixed(0)}ms 找不到位置 ${miss}`);
  return { counts: groups, kinds: count, trees, trunks, perch, flora: F, grass: S.grass };
}

// 地圖外的遠林:一道道林帶與村落樹叢,由近到遠到 1.5 公里
function farTrees(S, F, r) {
  const G = S.ground, x0 = MAP.x0, x1 = x0 + MAP.w, z0 = MAP.z0, z1 = z0 + MAP.d, out = [], R = (a, b) => a + (b - a) * r(), Y = (x, z) => G.y(clamp(x, x0 + 1, x1 - 1), clamp(z, z0 + 1, z1 - 1)), away = (x, z) => hypot(max(0, x0 - x, x - x1), max(0, z0 - z, z - z1)), L = [...WL.slice(0, 4), ...FAN, ...FAN, ...BARE, ...BARE, 'bareA', 'weepB'];
  const ok = (x, z) => { const d = away(x, z); if (d < 6 || d > 1550) return false; if ((x > x1 && abs(z + 20) < 7) || (x < x0 && abs(z - 24) < 8)) return false; const cx = clamp(x, x0 + 1, x1 - 1), cz = clamp(z, z0 + 1, z1 - 1); return farBank(x, z) > 5 && Y(x, z) > 1.7 && !(d < 90 && (G.field('river', cx, cz) < 9 || G.field('moat', cx, cz) < 7 || G.field('creek', cx, cz) < 5)); };
  const put = (x, z, s, set = L) => { if (!ok(x, z)) return; const k = set[r() * set.length | 0], v = 0.86 + 0.25 * r(); out.push({ K: F.kinds.get(k), d: away(x, z), x, y: Y(x, z) - 0.25, z, s: s * R(0.8, 1.2), ry: r() * TAU, t: [v * 1.02, v, v * 0.98] }); };
  for (let i = 0; i < 330; i++) { const a = r() * TAU, d = 8 + 1500 * pow(r(), 1.45), cx = cos(a), cz = sin(a), t = min(cx > 0 ? x1 / cx : x0 / cx, cz > 0 ? z1 / (cz || 1e-6) : z0 / (cz || -1e-6)) + d, x = cx * t, z = cz * t, b = a + PI / 2 + (r() - 0.5) * 1.3, n = 8 + 22 * r() + d * 0.012, gap = 3.6 + 3.2 * r(), s = 0.95 + d * 0.00022, set = r() < 0.4 ? [...FAN, ...WL.slice(0, 3)] : r() < 0.6 ? BARE : L; for (let k = 0; k < n; k++) { const u = (k - n / 2) * gap; if (r() < 0.12) continue; put(x + cos(b) * u + R(-1.6, 1.6), z + sin(b) * u + R(-1.6, 1.6), s, set); if (r() < 0.25) put(x + cos(b) * u + R(-6, 6), z + sin(b) * u + R(-6, 6), s * 0.9, set); } }
  for (let i = 0; i < 90; i++) { const a = r() * TAU, d = 20 + 1300 * pow(r(), 1.3), cx = cos(a), cz = sin(a), t = min(cx > 0 ? x1 / cx : x0 / cx, cz > 0 ? z1 / (cz || 1e-6) : z0 / (cz || -1e-6)) + d, n = 10 + 16 * r(), q = 10 + 18 * r(); for (let k = 0; k < n; k++) { const b = r() * TAU, e = q * sqrt(r()); put(cx * t + cos(b) * e, cz * t + sin(b) * e, 1.0 + d * 0.00015); } }
  return out;
}
