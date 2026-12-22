// 幾何零件庫。把木料、瓦、草、布、繩這些零件寫進可成長的頂點陣列。
// 頂點:position(f32×3)、normal(i8×4)、uv(f32×2,已除以材質重複公尺數)、color(u8×4,rgb 128 = 1 倍,a = 遮蔽)、mat(u8,材質層)。
// 座標慣例:每個零件都在目前的變換(this.M)下以公尺表示;木紋沿貼圖 V,也就是構件長邊。
import * as THREE from 'three/webgpu';
import { LAYER, TILE } from '../core/materials.js';
import { rng } from './layout.js';

const V3 = (x = 0, y = 0, z = 0) => new THREE.Vector3(x, y, z);

export class Geo {
  constructor(seed = 1, cap = 4096) {
    this.nv = 0; this.ni = 0; this.cap = cap; this.icap = cap * 3;
    this.P = new Float32Array(cap * 3); this.N = new Int8Array(cap * 4); this.UV = new Float32Array(cap * 2); this.C = new Uint8Array(cap * 4); this.L = new Uint8Array(cap); this.I = new Uint32Array(this.icap);
    this.M = new THREE.Matrix4(); this.stack = []; this.r = rng(seed);
    this.layer = 0; this.tile = 1; this.col = [128, 128, 128, 255]; this.base = [1, 1, 1]; this.vary = 0.08;
  }

  // ── 狀態 ──
  // 換材質。tint:rgb 倍率(可為數字);vary:每個零件的明暗隨機幅度
  mat(name, tint = 1, vary = 0.08) { this.layer = LAYER[name]; if (this.layer === undefined) throw new Error('沒有材質 ' + name); this.tile = TILE[name]; this.base = Array.isArray(tint) ? tint : [tint, tint, tint]; this.vary = vary; this.shade(); return this; }
  shade(k = 1) { const v = k * (1 + (this.r() - 0.5) * 2 * this.vary), w = (this.r() - 0.5) * this.vary * 0.4; this.col[0] = Math.max(0, Math.min(255, 128 * this.base[0] * (v + w))); this.col[1] = Math.max(0, Math.min(255, 128 * this.base[1] * v)); this.col[2] = Math.max(0, Math.min(255, 128 * this.base[2] * (v - w))); return this; }
  push(m) { this.stack.push(this.M.clone()); if (m) this.M.multiply(m); return this; }
  pop() { this.M = this.stack.pop(); return this; }
  // 位移 + 繞 Y 旋轉 + 縮放
  at(x, y, z, ry = 0, s = 1) { return this.push(new THREE.Matrix4().makeRotationY(ry).setPosition(x, y, z).multiply(new THREE.Matrix4().makeScale(s, s, s))); }
  rot(ax, ay, az) { this.M.multiply(new THREE.Matrix4().makeRotationFromEuler(new THREE.Euler(ax, ay, az, 'YXZ'))); return this; }
  rnd(a = 1, b) { return b === undefined ? this.r() * a : a + this.r() * (b - a); }

  #grow(v, i) {
    if (this.nv + v > this.cap) { const c = this.cap = Math.max(this.cap * 2, this.nv + v); const g = (a, n) => { const b = new a.constructor(c * n); b.set(a); return b; }; this.P = g(this.P, 3); this.N = g(this.N, 4); this.UV = g(this.UV, 2); this.C = g(this.C, 4); this.L = g(this.L, 1); }
    if (this.ni + i > this.icap) { this.icap = Math.max(this.icap * 2, this.ni + i); const b = new Uint32Array(this.icap); b.set(this.I); this.I = b; }
  }
  // 單一頂點(區域座標);k 是明暗倍率
  v(x, y, z, nx, ny, nz, u, w, k = 1) {
    if (this.nv >= this.cap) this.#grow(1024, 0);
    const e = this.M.elements, i = this.nv++, p = i * 3, q = i * 4;
    this.P[p] = e[0] * x + e[4] * y + e[8] * z + e[12]; this.P[p + 1] = e[1] * x + e[5] * y + e[9] * z + e[13]; this.P[p + 2] = e[2] * x + e[6] * y + e[10] * z + e[14];
    let a = e[0] * nx + e[4] * ny + e[8] * nz, b = e[1] * nx + e[5] * ny + e[9] * nz, c = e[2] * nx + e[6] * ny + e[10] * nz; const l = 127 / (Math.hypot(a, b, c) || 1);
    this.N[q] = a * l; this.N[q + 1] = b * l; this.N[q + 2] = c * l;
    this.UV[i * 2] = u / this.tile; this.UV[i * 2 + 1] = w / this.tile;
    this.C[q] = Math.min(255, this.col[0] * k); this.C[q + 1] = Math.min(255, this.col[1] * k); this.C[q + 2] = Math.min(255, this.col[2] * k); this.C[q + 3] = this.col[3];
    this.L[i] = this.layer; return i;
  }
  t(a, b, c) { if (this.ni + 3 > this.icap) this.#grow(0, 3072); this.I[this.ni++] = a; this.I[this.ni++] = b; this.I[this.ni++] = c; return this; }
  q(a, b, c, d) { return this.t(a, b, c).t(a, c, d); }   // 逆時針 a b c d

  // ── 基本形 ──
  // 四邊形(逆時針);uv 以 a 為原點、a→b 為 U、a→d 為 V
  quad(a, b, c, d, { grain = 0, k = 1, off = true } = {}) {
    const e1 = V3().subVectors(b, a), e2 = V3().subVectors(d, a), n = V3().crossVectors(e1, e2).normalize(), w = e1.length(), h = e2.length(), ou = off ? this.r() * 7 : 0, ov = off ? this.r() * 7 : 0;
    const f = (p, u, v) => grain ? this.v(p.x, p.y, p.z, n.x, n.y, n.z, ou + v, ov + u, k) : this.v(p.x, p.y, p.z, n.x, n.y, n.z, ou + u, ov + v, k);
    const h2 = V3().subVectors(c, b).length(); return this.q(f(a, 0, 0), f(b, w, 0), f(c, w, h2), f(d, 0, h));
  }
  // 倒角方料。中心 (x,y,z)、尺寸 (sx,sy,sz);bevel 倒角;axis 木紋方向(預設最長邊)
  box(x, y, z, sx, sy, sz, { bevel = 0.012, axis = null, skip = '' } = {}) {
    this.shade(); const hx = sx / 2, hy = sy / 2, hz = sz / 2, b = Math.min(bevel, hx * 0.8, hy * 0.8, hz * 0.8), ax = axis ?? (sx >= sy && sx >= sz ? 0 : sy >= sz ? 1 : 2);
    const ou = this.r() * 9, ov = this.r() * 9, id = new Array(24); let n = 0;
    // 六面,每面四頂點;同一角的三個頂點之間補倒角
    const face = (d, s) => {
      const u = d === 0 ? 2 : 0, v = d === 1 ? 2 : 1, H = [hx, hy, hz];
      for (let k = 0; k < 4; k++) {
        const su = k === 0 || k === 3 ? -1 : 1, sv = k < 2 ? -1 : 1, p = [0, 0, 0]; p[d] = s * H[d]; p[u] = su * (H[u] - b); p[v] = sv * (H[v] - b);
        const nn = [0, 0, 0]; nn[d] = s; const along = d === ax ? p[v] : p[ax], across = d === ax ? p[u] : p[3 - d - ax];
        id[n++] = this.v(x + p[0], y + p[1], z + p[2], nn[0], nn[1], nn[2], ou + across + d * 0.7, ov + along + s * 0.3);
      }
      const o = n - 4; const flip = (d === 0 ? s < 0 : d === 1 ? s < 0 : s > 0) ; if (skip.includes('xyz'[d] + (s > 0 ? '+' : '-'))) return; if (flip) this.q(id[o], id[o + 1], id[o + 2], id[o + 3]); else this.q(id[o], id[o + 3], id[o + 2], id[o + 1]);
    };
    face(0, -1); face(0, 1); face(1, -1); face(1, 1); face(2, -1); face(2, 1);
    if (b < 0.002) return this;
    const E = (a, c, d, e, f) => f ? this.q(id[a], id[c], id[d], id[e]) : this.q(id[a], id[e], id[d], id[c]);
    // 面內頂點序:(-u,-v)(+u,-v)(+u,+v)(-u,+v);x 面 u=z v=y,y 面 u=x v=z,z 面 u=x v=y
    const X = (s, zz, yy) => (s > 0 ? 4 : 0) + (yy < 0 ? (zz < 0 ? 0 : 1) : (zz < 0 ? 3 : 2)), Y = (s, xx, zz) => (s > 0 ? 12 : 8) + (zz < 0 ? (xx < 0 ? 0 : 1) : (xx < 0 ? 3 : 2)), Z = (s, xx, yy) => (s > 0 ? 20 : 16) + (yy < 0 ? (xx < 0 ? 0 : 1) : (xx < 0 ? 3 : 2));
    for (const a of [-1, 1]) for (const c of [-1, 1]) {
      E(X(a, -1, c), X(a, 1, c), Y(c, a, 1), Y(c, a, -1), a * c < 0);   // 沿 z 的稜
      E(X(a, c, -1), X(a, c, 1), Z(c, a, 1), Z(c, a, -1), a * c > 0);   // 沿 y
      E(Y(a, -1, c), Y(a, 1, c), Z(c, 1, a), Z(c, -1, a), a * c < 0);   // 沿 x
      for (const d of [-1, 1]) { const p = [X(a, d, c), Y(c, a, d), Z(d, a, c)]; if (a * c * d > 0) this.t(id[p[0]], id[p[1]], id[p[2]]); else this.t(id[p[0]], id[p[2]], id[p[1]]); }
    }
    return this;
  }
  // 兩點之間的方料:寬 w(水平)、高 h
  beam(p, q, w, h, { bevel = 0.012, roll = 0, ext = 0, skip = '' } = {}) {
    const d = V3().subVectors(q, p), L = d.length(); if (L < 1e-4) return this; d.divideScalar(L);
    const up = Math.abs(d.y) > 0.98 ? V3(1, 0, 0) : V3(0, 1, 0), x = V3().crossVectors(up, d).normalize(), y = V3().crossVectors(d, x);
    const m = new THREE.Matrix4().makeBasis(x, y, d).setPosition((p.x + q.x) / 2, (p.y + q.y) / 2, (p.z + q.z) / 2); if (roll) m.multiply(new THREE.Matrix4().makeRotationZ(roll));
    this.push(m); this.box(0, 0, 0, w, h, L + ext * 2, { bevel, axis: 2, skip }); return this.pop();
  }
  // 圓料,可兩端不同粗;wob 讓天然木稍微彎曲
  pole(p, q, r0, r1 = r0, { seg = 8, caps = true, wob = 0, rings = 1 } = {}) {
    if (wob) rings = Math.max(rings, 4); this.shade(); const d = V3().subVectors(q, p), L = d.length(); if (L < 1e-5) return this; d.divideScalar(L);
    const up = Math.abs(d.y) > 0.95 ? V3(1, 0, 0) : V3(0, 1, 0), x = V3().crossVectors(up, d).normalize(), y = V3().crossVectors(d, x), ou = this.r() * 9, ov = this.r() * 9, a0 = this.r() * 6.28, a1 = this.r() * 6.28;
    const id = []; for (let j = 0; j <= rings; j++) { const t = j / rings, r = r0 + (r1 - r0) * t, bx = wob * Math.sin(t * 3.1416 + a0 * 0.2) * Math.cos(a0) * L * 0.02, by = wob * Math.sin(t * 5.1 + a1) * L * 0.008; for (let i = 0; i <= seg; i++) { const a = i / seg * Math.PI * 2, c = Math.cos(a), s = Math.sin(a), rx = r * c + bx, ry = r * s + by, nx = x.x * c + y.x * s, ny = x.y * c + y.y * s, nz = x.z * c + y.z * s; id.push(this.v(p.x + d.x * L * t + x.x * rx + y.x * ry, p.y + d.y * L * t + x.y * rx + y.y * ry, p.z + d.z * L * t + x.z * rx + y.z * ry, nx, ny, nz, ou + a * Math.max(r0, 0.03), ov + L * t)); } }
    const S = seg + 1; for (let j = 0; j < rings; j++) for (let i = 0; i < seg; i++) { const a = j * S + i; this.q(id[a], id[a + 1], id[a + S + 1], id[a + S]); }
    if (caps) for (const e of [0, 1]) { const r = e ? r1 : r0, P = e ? q : p, s2 = e ? 1 : -1, c = this.v(P.x, P.y, P.z, d.x * s2, d.y * s2, d.z * s2, ou, ov, 0.9), f = []; for (let i = 0; i < seg; i++) { const a = i / seg * Math.PI * 2, X = r * Math.cos(a), Y = r * Math.sin(a); f.push(this.v(P.x + x.x * X + y.x * Y, P.y + x.y * X + y.y * Y, P.z + x.z * X + y.z * Y, d.x * s2, d.y * s2, d.z * s2, ou + X, ov + Y, 0.9)); } for (let i = 0; i < seg; i++) { const a = f[i], b = f[(i + 1) % seg]; if (e) this.t(c, a, b); else this.t(c, b, a); } }
    return this;
  }
  // 沿折線的圓管(繩、竹箍、樹枝)。r 可為數字或 t => 半徑
  tube(pts, r, { seg = 6, caps = false } = {}) {
    this.shade(); const n = pts.length, R = typeof r === 'function' ? r : () => r; let x = null, L = 0; const id = [], S = seg + 1, ou = this.r() * 5;
    for (let j = 0; j < n; j++) {
      const d = V3().subVectors(pts[Math.min(n - 1, j + 1)], pts[Math.max(0, j - 1)]).normalize(); if (!x) x = V3().crossVectors(Math.abs(d.y) > 0.9 ? V3(1, 0, 0) : V3(0, 1, 0), d).normalize(); else x.addScaledVector(d, -x.dot(d)).normalize();
      const y = V3().crossVectors(d, x), rr = R(j / (n - 1)); if (j) L += pts[j].distanceTo(pts[j - 1]);
      for (let i = 0; i <= seg; i++) { const a = i / seg * Math.PI * 2, c = Math.cos(a), s = Math.sin(a), nx = x.x * c + y.x * s, ny = x.y * c + y.y * s, nz = x.z * c + y.z * s; id.push(this.v(pts[j].x + nx * rr, pts[j].y + ny * rr, pts[j].z + nz * rr, nx, ny, nz, ou + a * Math.max(0.02, rr), L)); }
    }
    for (let j = 0; j < n - 1; j++) for (let i = 0; i < seg; i++) { const a = j * S + i; this.q(id[a], id[a + 1], id[a + S + 1], id[a + S]); }
    if (caps) for (const e of [0, n - 1]) { const c = V3().subVectors(pts[e], pts[e ? n - 2 : 1]).normalize(), o = this.v(pts[e].x, pts[e].y, pts[e].z, c.x, c.y, c.z, 0, 0); for (let i = 0; i < seg; i++) { const a = id[e * S + i], b = id[e * S + i + 1]; if (e) this.t(o, a, b); else this.t(o, b, a); } }
    return this;
  }
  // 兩點之間下垂的繩
  rope(p, q, sag = 0.3, r = 0.015, n = 12, seg = 5) { const a = []; for (let i = 0; i <= n; i++) { const t = i / n; a.push(V3().lerpVectors(p, q, t).add(V3(0, -sag * 4 * t * (1 - t), 0))); } return this.tube(a, r, { seg }); }
  // 旋轉體。profile:[[半徑, 高], ...] 由下往上;外側朝外
  lathe(profile, { seg = 16, x = 0, y = 0, z = 0, inner = false, arc = 6.28318 } = {}) {
    this.shade(); const n = profile.length, S = seg + 1, id = [], ou = this.r() * 5; let L = 0;
    for (let j = 0; j < n; j++) { const a = profile[Math.max(0, j - 1)], b = profile[Math.min(n - 1, j + 1)]; let tr = b[0] - a[0], ty = b[1] - a[1]; const l = Math.hypot(tr, ty) || 1; let nr = ty / l, ny = -tr / l; if (inner) { nr = -nr; ny = -ny; } if (j) L += Math.hypot(profile[j][0] - profile[j - 1][0], profile[j][1] - profile[j - 1][1]); for (let i = 0; i <= seg; i++) { const t = i / seg * arc, c = Math.cos(t), s = Math.sin(t); id.push(this.v(x + profile[j][0] * c, y + profile[j][1], z + profile[j][0] * s, nr * c, ny, nr * s, ou + t * Math.max(0.05, profile[j][0]), L)); } }
    for (let j = 0; j < n - 1; j++) for (let i = 0; i < seg; i++) { const a = j * S + i; if (inner) this.q(id[a], id[a + 1], id[a + S + 1], id[a + S]); else this.q(id[a], id[a + S], id[a + S + 1], id[a + 1]); }
    return this;
  }
  // 參數曲面 f(u,v)→Vector3,法線以差分求;two 時補背面。uvS:貼圖公尺數 [U長, V長]
  sheet(f, nu, nv, { uvS = [1, 1], two = false, thick = 0, flip = false, k = null } = {}) {
    this.shade(); const P = [], S = nu + 1, ou = this.r() * 5, ov = this.r() * 5; for (let j = 0; j <= nv; j++) for (let i = 0; i <= nu; i++) P.push(f(i / nu, j / nv));
    const at = (i, j) => P[Math.max(0, Math.min(nv, j)) * S + Math.max(0, Math.min(nu, i))], nn = P.map((_, q) => { const i = q % S, j = q / S | 0; return V3().crossVectors(V3().subVectors(at(i + 1, j), at(i - 1, j)), V3().subVectors(at(i, j + 1), at(i, j - 1))).normalize().multiplyScalar(flip ? -1 : 1); });
    const side = (s, off) => { const id = P.map((p, q) => { const n = nn[q], i = q % S, j = q / S | 0; return this.v(p.x + n.x * off, p.y + n.y * off, p.z + n.z * off, n.x * s, n.y * s, n.z * s, ou + i / nu * uvS[0], ov + j / nv * uvS[1], k ? k(i / nu, j / nv) : 1); }); for (let j = 0; j < nv; j++) for (let i = 0; i < nu; i++) { const a = j * S + i; if ((s > 0) !== flip) this.q(id[a], id[a + 1], id[a + S + 1], id[a + S]); else this.q(id[a], id[a + S], id[a + S + 1], id[a + 1]); } return id; };
    const A = side(1, thick / 2); if (two || thick) { const B = side(-1, -thick / 2); if (thick > 0.004) { const rim = []; for (let i = 0; i < nu; i++) rim.push([i, i + 1]); for (let j = 0; j < nv; j++) rim.push([j * S + nu, (j + 1) * S + nu]); for (let i = nu; i > 0; i--) rim.push([nv * S + i, nv * S + i - 1]); for (let j = nv; j > 0; j--) rim.push([j * S, (j - 1) * S]); for (const [a, b] of rim) if (!flip) this.q(A[a], B[a], B[b], A[b]); else this.q(A[a], A[b], B[b], B[a]); } }
    return this;
  }

  // 併入另一個 Geo(可帶變換)
  add(o, m = null) {
    const n0 = this.nv; this.#grow(o.nv, o.ni); const T = m ? this.M.clone().multiply(m) : this.M, e = T.elements;
    for (let i = 0; i < o.nv; i++) { const p = i * 3, x = o.P[p], y = o.P[p + 1], z = o.P[p + 2], d = (n0 + i) * 3; this.P[d] = e[0] * x + e[4] * y + e[8] * z + e[12]; this.P[d + 1] = e[1] * x + e[5] * y + e[9] * z + e[13]; this.P[d + 2] = e[2] * x + e[6] * y + e[10] * z + e[14]; const q = i * 4, a = o.N[q], b = o.N[q + 1], c = o.N[q + 2], X = e[0] * a + e[4] * b + e[8] * c, Y = e[1] * a + e[5] * b + e[9] * c, Z = e[2] * a + e[6] * b + e[10] * c, l = 127 / (Math.hypot(X, Y, Z) || 1), dq = (n0 + i) * 4; this.N[dq] = X * l; this.N[dq + 1] = Y * l; this.N[dq + 2] = Z * l; }
    this.UV.set(o.UV.subarray(0, o.nv * 2), n0 * 2); this.C.set(o.C.subarray(0, o.nv * 4), n0 * 4); this.L.set(o.L.subarray(0, o.nv), n0); for (let i = 0; i < o.ni; i++) this.I[this.ni + i] = o.I[i] + n0; this.nv += o.nv; this.ni += o.ni; return this;
  }

  // 輸出 three 幾何
  geometry() {
    // 半精度 uv 用原生 Float16Array;three 的 Float16BufferAttribute 上傳時會被誤展成 32 位整數
    const g = new THREE.BufferGeometry(), n = this.nv, h = new (globalThis.Float16Array ?? Float32Array)(n * 2); for (let i = 0; i < n * 2; i++) h[i] = this.UV[i] % 64;
    const L4 = new Uint8Array(n * 4); for (let i = 0; i < n; i++) L4[i * 4] = this.L[i];
    g.setAttribute('position', new THREE.BufferAttribute(this.P.slice(0, n * 3), 3)); g.setAttribute('normal', new THREE.BufferAttribute(this.N.slice(0, n * 4), 4, true)); g.setAttribute('uv', new THREE.BufferAttribute(h, 2)); g.setAttribute('color', new THREE.BufferAttribute(this.C.slice(0, n * 4), 4, true)); g.setAttribute('mat', new THREE.BufferAttribute(L4, 4, true));
    g.setIndex(new THREE.BufferAttribute(n < 65536 ? Uint16Array.from(this.I.subarray(0, this.ni)) : this.I.slice(0, this.ni), 1)); g.computeBoundingSphere(); g.computeBoundingBox(); return g;
  }
}
export { V3 };
