// 宋式房屋產生器。區域座標:X 沿開間、+Z 是正面、Y 向上,原點在基地中心的地面。
// 每棟房收成一個 Site:木作牆面(main)、細件(fine,遠看不畫)、瓦、布、道具、座位、燈、炊煙。
import * as THREE from 'three/webgpu';
import { Geo, V3 } from './kit.js';
import { slope, TL } from './roofs.js';
import { rng } from './layout.js';

export class Site {
  constructor(seed = 1) { this.main = new Geo(seed); this.fine = new Geo(seed + 7); this.rnd = rng(seed * 13 + 5); this.tiles = []; this.lo = { p: [], n: [], uv: [], i: [] }; this.cloths = []; this.props = []; this.lights = []; this.spots = []; this.smokes = []; this.ridges = []; this.M = new THREE.Matrix4(); this.stack = []; this.seed = seed; }
  push(m) { this.stack.push(this.M.clone()); this.M.multiply(m); this.main.push(m); this.fine.push(m); return this; }
  at(x, y, z, ry = 0) { return this.push(new THREE.Matrix4().makeRotationY(ry).setPosition(x, y, z)); }
  pop() { this.M = this.stack.pop(); this.main.pop(); this.fine.pop(); return this; }
  p(x, y, z) { return V3(x, y, z).applyMatrix4(this.M); }
  yaw() { const e = this.M.elements; return Math.atan2(e[8], e[10]); }
  // 道具(在 props.js 登記的名字)
  prop(name, x, y, z, ry = 0, s = 1, tint = 1) { const q = this.p(x, y, z); this.props.push([name, q.x, q.y, q.z, this.yaw() + ry, s, tint]); return this; }
  light(x, y, z, k = 1) { this.lights.push([this.p(x, y, z), k]); return this; }
  // 給人站或坐的位置。kind:sit、stand、keeper、drink、eat、look…;h 是座面高
  spot(kind, x, y, z, ry = 0, extra = {}) { const q = this.p(x, y, z); this.spots.push({ kind, x: q.x, y: q.y, z: q.z, ry: this.yaw() + ry, ...extra }); return this; }
  smoke(x, y, z, k = 1) { this.smokes.push([this.p(x, y, z), k]); return this; }
  cloth(f, nu, nv, o = {}) { this.cloths.push([f, nu, nv, { ...o, M: this.M.clone() }]); return this; }
  slope(o) { const M = this.M.clone(); return slope(this, { ...o, pos: (a, t) => o.pos(a, t).applyMatrix4(M), seed: (o.seed ?? 0) + this.seed % 97 }); }
}

const T = { col: ['timber', [0.92, 0.80, 0.70]], beam: ['timber', [0.86, 0.76, 0.66]], dark: ['timber', [0.55, 0.47, 0.41]], light: ['timber', [1.25, 1.12, 0.95]], red: ['timber', [1.15, 0.52, 0.38]] };

// 屋坡剖面:t 0 屋脊 → 1 簷口;k 是反曲程度
const prof = (t, k = 0.24) => (1 - t) - k * t * (1 - t);

// 疊瓦屋脊:沿折線堆幾層瓦條,上覆筒瓦
export function ridge(s, pts, { w = 0.20, h = 0.26, layers = 4, cap = true } = {}) {
  const g = s.main; for (let i = 0; i < pts.length - 1; i++) { const a = pts[i], b = pts[i + 1]; g.mat('plaster', [0.40, 0.37, 0.33], 0.12); for (let k = 0; k < layers; k++) { const y = h * (k + 0.5) / layers, ww = w * (k % 2 ? 0.82 : 1); g.beam(V3(a.x, a.y + y, a.z), V3(b.x, b.y + y, b.z), ww, h / layers * 0.92, { bevel: 0.006, ext: 0.005 }); } if (cap) { g.mat('plaster', [0.34, 0.32, 0.29], 0.1); g.pole(V3(a.x, a.y + h, a.z), V3(b.x, b.y + h, b.z), w * 0.36, w * 0.36, { seg: 8, caps: true }); } }
  return s;
}

// 兩坡頂。L 柱間總長、D 進深、y 簷檁高、rise 舉高、over 出簷、go 山面出際
export function roofGable(s, { L, D, y, rise, over = 0.95, go = 0.6, kind = 'tile', k = 0.24, sag = 0.10, back = true, seed = 0, gable = 'plaster', rafters = true }) {
  const g = s.main, f = s.fine, HX = L / 2 + go, HZ = D / 2 + over, yt = y + rise * 1.06 + 0.30, H = rise * (HZ / (D / 2));
  const Y = t => yt - H * (1 - prof(t, k)), lift = x => sag * Math.pow(Math.abs(x) / HX, 2.4), len = Math.hypot(HZ, H) * 1.02;
  const pt = (sd, a, t) => V3(sd * a, Y(t) + lift(a), sd * HZ * t);
  const sides = back ? [1, -1] : [1];
  if (kind === 'tile') sides.forEach((sd, i) => s.slope({ pos: (a, t) => pt(sd, a, t), range: () => [-HX, HX], len, seed: seed + i * 31 }));
  else thatch(s, { pos: pt, HX, HZ, len, sides });
  // 望板
  g.mat('planks', [0.62, 0.55, 0.50], 0.05); for (const sd of sides) g.sheet((u, v) => { const p = pt(sd, (u * 2 - 1) * (HX - 0.03), v * 0.985); p.y -= kind === 'tile' ? 0.055 : 0.02; return p; }, 6, 6, { uvS: [L, len] });
  // 椽、連簷、檁、搏風板
  if (rafters) { f.mat(...T.beam); for (const sd of sides) { const n = Math.round(2 * HX / 0.30); for (let i = 0; i <= n; i++) { const a = -HX + 0.05 + (2 * HX - 0.1) * i / n, p = pt(sd, a, 0.60), q = pt(sd, a, 0.965); p.y -= 0.12; q.y -= 0.115; f.pole(p, q, 0.036, 0.032, { seg: 5 }); } } }
  g.mat(...T.beam); for (const sd of sides) { const a = pt(sd, -HX, 0.985), b = pt(sd, HX, 0.985), m = pt(sd, 0, 0.985); for (const q of [a, b, m]) q.y -= 0.055; g.beam(a, m, 0.05, 0.075); g.beam(m, b, 0.05, 0.075); }
  for (const t of [0, 0.42, D / 2 / HZ]) for (const sd of t === 0 ? [1] : sides) { const n = 4; for (let i = 0; i < n; i++) { const a = pt(sd, -HX + 0.06 + (2 * HX - 0.12) * i / n, t), b = pt(sd, -HX + 0.06 + (2 * HX - 0.12) * (i + 1) / n, t); a.y -= 0.20; b.y -= 0.20; g.pole(a, b, 0.085, 0.085, { seg: 7, caps: i === 0 || i === n - 1 }); } }
  g.mat('timber', [0.66, 0.57, 0.49]); for (const e of [-1, 1]) for (const sd of sides) for (let j = 0; j < 4; j++) { const a = pt(sd, e * (HX + 0.02), j / 4), b = pt(sd, e * (HX + 0.02), (j + 1) / 4); a.y -= 0.10; b.y -= 0.10; a.x = b.x = e * (HX + 0.02); g.beam(a, b, 0.045, 0.24, { ext: 0.01 }); }
  if (kind === 'tile') {
    for (const e of [-1, 1]) { s.fine.mat('timber', [0.6, 0.5, 0.42]); s.fine.sheet((u, v) => V3(e * (HX + 0.05), yt + lift(HX) - 0.18 - v * 0.46, (u - 0.5) * 0.30 * Math.sin(Math.min(1, v * 1.25 + 0.12) * 3.1)), 4, 5, { thick: 0.03 }); }  // 懸魚
    const R = [], n = 6; for (let i = 0; i <= n; i++) { const a = -HX + 2 * HX * i / n; R.push(V3(a, yt + lift(a) - 0.01, 0)); } ridge(s, R, { h: 0.24 }); s.ridges.push(R.slice(1, -1).map(p => s.p(p.x, p.y + 0.31, 0)));
    for (const e of [-1, 1]) { g.mat('plaster', [0.36, 0.33, 0.30]); g.box(e * (HX - 0.02), yt + lift(HX) + 0.26, 0, 0.13, 0.30, 0.20, { bevel: 0.04 }); for (const sd of sides) { const V = []; for (let j = 0; j <= 4; j++) { const p = pt(sd, e * (HX - 0.12), 0.03 + j / 4 * 0.93); p.x = e * (HX - 0.12); p.y += 0.055; V.push(p); } ridge(s, V, { w: 0.15, h: 0.09, layers: 1 }); } }
  }
  if (gable) gableEnd(s, { L, D, y, rise, Y: z => Y(Math.abs(z) / HZ), kind: gable, sides });
  return { pt, HX, HZ, Y, yt, len };
}

// 山面:平樑、蜀柱、叉手與填牆
function gableEnd(s, { L, D, y, Y, kind, sides }) {
  const g = s.main, zb = sides.length > 1 ? -D / 2 : 0, top = z => Y(z) - 0.20;
  for (const e of [-1, 1]) {
    const x = e * L / 2; if (kind !== 'open') { g.mat(kind, kind === 'plaster' ? [1.04, 1.0, 0.92] : 1); g.sheet((u, v) => { const z = zb + (D / 2 - zb) * u; return V3(x - e * 0.02, y - 0.12 + (Math.max(0.0, top(z) - y + 0.12)) * v, z * (e > 0 ? -1 : 1) + (e > 0 ? D / 2 + zb : 0)); }, 8, 3, { uvS: [D, 1.5], two: true, flip: false }); }
    g.mat(...T.beam); g.beam(V3(x, y - 0.06, -D / 2), V3(x, y - 0.06, D / 2), 0.15, 0.24); g.beam(V3(x + e * 0.02, y + (top(0) - y) * 0.52, -D * 0.23), V3(x + e * 0.02, y + (top(0) - y) * 0.52, D * 0.23), 0.12, 0.17);
    g.mat(...T.col); g.beam(V3(x + e * 0.02, y + (top(0) - y) * 0.52, 0), V3(x + e * 0.02, top(0) + 0.02, 0), 0.13, 0.13); for (const q of [-1, 1]) { g.beam(V3(x + e * 0.03, y + (top(0) - y) * 0.55, q * D * 0.17), V3(x + e * 0.03, top(0) - 0.05, q * 0.06), 0.08, 0.10); g.beam(V3(x + e * 0.02, y, q * D * 0.23), V3(x + e * 0.02, y + (top(0) - y) * 0.52, q * D * 0.23), 0.11, 0.11); }
  }
}

// 廡殿(gab = 0)或歇山(gab > 0,山花起點的 t)
export function roofHip(s, { L, D, y, rise, over = 1.1, gab = 0.42, k = 0.30, lift = 0.32, seed = 0, ridgeK = 1 }) {
  const g = s.main, f = s.fine, HX = L / 2 + over, HZ = D / 2 + over, yt = y + rise * HZ / (D / 2) * 0.98 + 0.30, H = yt - (y + 0.16 - over * 0.42);
  const Lr = gab ? HX - HZ * gab : HX - HZ;                                 // 正脊半長
  const Y = t => yt - H * (1 - prof(t, k)), cor = (u, t) => lift * Math.pow(Math.abs(u), 5) * t * t;
  const wide = t => gab ? (t < gab ? Lr : Lr + (HX - Lr) * (t - gab) / (1 - gab)) : Lr + (HX - Lr) * t, len = Math.hypot(HZ, H) * 1.02;
  const F = (sd, a, t) => V3(sd * a, Y(t) + cor(a / (wide(t) || 1) * (wide(t) / HX), t) + 0.10 * Math.pow(Math.abs(a) / HX, 2), sd * HZ * t);
  const S = (sd, a, t) => { const tt = gab ? gab + (1 - gab) * t : t; return V3(sd * wide(tt), Y(tt) + cor(a / HZ, tt) + 0.10 * Math.pow(wide(tt) / HX, 2), -sd * a); };
  for (const sd of [1, -1]) { s.slope({ pos: (a, t) => F(sd, a, t), range: t => [-wide(t), wide(t)], len, seed: seed + sd }); s.slope({ pos: (a, t) => S(sd, a, t), range: t => { const z = HZ * (gab ? gab + (1 - gab) * t : t); return [-z, z]; }, len: len * (gab ? 1 - gab : 1), seed: seed + 50 + sd }); }
  g.mat('planks', [0.62, 0.55, 0.50], 0.05); for (const sd of [1, -1]) { g.sheet((u, v) => { const p = F(sd, (u * 2 - 1) * wide(v * 0.985), v * 0.985); p.y -= 0.055; return p; }, 10, 7, { uvS: [L, len] }); g.sheet((u, v) => { const t = v * 0.985, z = HZ * (gab ? gab + (1 - gab) * t : t), p = S(sd, (u * 2 - 1) * z, t); p.y -= 0.055; return p; }, 8, 6, { uvS: [D, len] }); }
  // 翼角椽
  f.mat(...T.red); const raf = (P, W, n, edge) => { for (let i = 0; i <= n; i++) { const a = (i / n * 2 - 1) * W, t0 = Math.max(0.64, edge(Math.abs(a) + 0.06)); if (t0 > 0.95) continue; const p = P(a, t0), q = P(a, 0.972); p.y -= 0.12; q.y -= 0.11; f.pole(p, q, 0.042, 0.038, { seg: 5 }); } };
  const inv = (a, l) => { let t = 0; while (t < 1 && l(t) < a) t += 0.02; return t; };
  for (const sd of [1, -1]) { raf((a, t) => F(sd, a, t), HX - 0.04, Math.round(2 * HX / 0.27), a => inv(a, wide)); raf((a, t) => S(sd, a, gab ? (t - gab) / (1 - gab) : t), HZ - 0.04, Math.round(2 * HZ / 0.27), a => inv(a, t => HZ * t)); }
  g.mat(...T.beam); for (const sd of [1, -1]) for (let i = 0; i < 10; i++) { const e = (P, W, a, b) => { const p = P((a * 2 - 1) * W, 0.985), q = P((b * 2 - 1) * W, 0.985); p.y -= 0.05; q.y -= 0.05; g.beam(p, q, 0.055, 0.085, { ext: 0.01 }); }; e((a, t) => F(sd, a, t), HX, i / 10, (i + 1) / 10); e((a, t) => S(sd, a, t), HZ, i / 10, (i + 1) / 10); }
  const R = []; for (let i = 0; i <= 6; i++) { const a = -Lr + 2 * Lr * i / 6; R.push(V3(a, F(1, a, 0).y - 0.02, 0)); } ridge(s, R, { w: 0.30 * ridgeK, h: 0.42 * ridgeK, layers: 5 });
  for (const e of [-1, 1]) { // 鴟尾
    g.mat('plaster', [0.36, 0.34, 0.30], 0.05); const x = e * (Lr - 0.05), y0 = F(1, Lr, 0).y; g.sheet((u, v) => { const a = v * 1.9, r = 0.62 * ridgeK * (1 - 0.35 * v), w = 0.17 * ridgeK * (1 - 0.75 * v); return V3(x - e * (r * Math.sin(a) * 0.62 - 0.18), y0 + 0.05 + r * (1.18 - Math.cos(a)) * 0.95, 0).add(V3(e * Math.cos(u * 6.283) * 0.20 * ridgeK * (1 - 0.7 * v), Math.cos(u * 6.283) * 0.08, Math.sin(u * 6.283) * w)); }, 10, 9, { uvS: [1.2, 1.4], flip: e < 0 });
    for (const sd of [1, -1]) { const V = []; for (let j = 0; j <= 7; j++) { const t = (gab || 0.0) + (1 - (gab || 0)) * j / 7 * 0.985, p = F(sd, sd * e * wide(t), t); p.y += 0.04; V.push(p); } ridge(s, V, { w: 0.19 * ridgeK, h: 0.20 * ridgeK, layers: 2 }); g.mat('plaster', [0.36, 0.33, 0.30]); const q = V[6]; g.box(q.x, q.y + 0.30 * ridgeK, q.z, 0.16, 0.26, 0.16, { bevel: 0.05 }); if (gab) { const W = []; for (let j = 0; j <= 4; j++) { const p = F(sd, sd * e * (Lr - 0.1), gab * j / 4); p.y += 0.04; W.push(p); } ridge(s, W, { w: 0.16 * ridgeK, h: 0.14 * ridgeK, layers: 1 }); } }
    if (gab) { const zb = HZ * gab, xg = e * (Lr - 0.45); g.mat('plaster', [1.0, 0.96, 0.88]); g.sheet((u, v) => { const z = (u * 2 - 1) * zb; return V3(xg, Y(gab) + 0.05 + Math.max(0, Y(Math.abs(z) / HZ) - 0.1 - Y(gab)) * v, z * (e > 0 ? -1 : 1)); }, 8, 2, { uvS: [zb * 2, 1.5], two: true }); g.mat('timber', [0.66, 0.57, 0.49]); for (const sd of [1, -1]) g.beam(V3(e * (Lr + 0.02), Y(0) - 0.1, 0), V3(e * (Lr + 0.02), Y(gab) - 0.06, sd * zb), 0.045, 0.26); }
  }
  return { HX, HZ, Y, yt, F, S };
}

// 茅草頂:三層疊草,邊緣參差
export function thatch(s, { pos, HX, HZ, len, sides }) {
  const g = s.main, r = s.rnd; g.mat('thatch', [1.12, 1.05, 0.92], 0.06);
  for (const sd of sides) for (let l = 0; l < 4; l++) {
    const t0 = l * 0.235, t1 = Math.min(1.06, t0 + 0.36), jag = Array.from({ length: 65 }, () => r() * 0.030 + 0.012 * Math.sin(r() * 9)), th = 0.10 + 0.02 * (3 - l);
    g.sheet((u, v) => { const j = jag[Math.round(u * 64)], t = t0 + (t1 + j * (v > 0.8 ? 1 : 0) - t0) * v, a = (u * 2 - 1) * (HX + 0.05), p = pos(sd, a, Math.min(1.1, t)); if (t > 1) p.y -= (t - 1) * 0.6; p.y += 0.05 + th * v * 0.9 + 0.035 * Math.sin(a * 2.3 + l) + jag[(Math.round(u * 64) * 7 + l * 5) % 65] * 1.3; return p; }, 64, 5, { uvS: [2 * HX, len * (t1 - t0)], k: (u, v) => 0.75 + 0.35 * v, flip: true });
    // 草簷斷面
    g.sheet((u, v) => { const j = jag[Math.round(u * 64)], a = (u * 2 - 1) * (HX + 0.05), p = pos(sd, a, Math.min(1.1, t1 + j)); if (t1 > 1) p.y -= (t1 - 1) * 0.6; p.y += 0.05 + th * 0.9 * (1 - v) - 0.10 * v * (l === 3 ? 1.2 : 0.4) + 0.035 * Math.sin(a * 2.3 + l) + jag[(Math.round(u * 64) * 7 + l * 5) % 65] * 1.3 * (1 - v); p.z -= sd * v * 0.10; return p; }, 64, 1, { uvS: [2 * HX, 0.2], k: () => 0.55, two: true });
  }
  g.mat('thatch', [0.95, 0.88, 0.76]); const n = 10; for (let i = 0; i < n; i++) { const a = -HX - 0.05 + (2 * HX + 0.1) * i / n, b = a + (2 * HX + 0.1) / n + 0.05; g.pole(pos(1, a, 0).add(V3(0, 0.12, 0)), pos(1, b, 0).add(V3(0, 0.12 + r() * 0.03, 0)), 0.17, 0.16, { seg: 9 }); }
  s.fine.mat('bamboo', 0.8); for (const sd of sides) for (const t of [0.10, 0.52]) for (let i = 0; i < 6; i++) s.fine.pole(pos(sd, (i / 6 * 2 - 1) * HX, t).add(V3(0, 0.24, 0)), pos(sd, ((i + 1) / 6 * 2 - 1) * HX, t).add(V3(0, 0.24, 0)), 0.018, 0.018, { seg: 5, caps: false });
}

// ── 牆面。局部:X 0→w、Y 0→h,外側 +Z ──
const PANEL = {
  open() {},
  plaster(s, w, h, o) { const g = s.main; g.mat('plaster', o.tint ?? [1.05, 1.0, 0.92], 0.05); g.box(w / 2, h / 2, 0, w, h, 0.10, { bevel: 0, axis: 1 }); g.mat('brick', [0.9, 0.88, 0.85], 0.04); g.box(w / 2, 0.24, 0.012, w, 0.48, 0.12, { bevel: 0.008, axis: 0 }); if (h > 2.2) { g.mat(...T.beam); g.box(w / 2, h * 0.62, 0.03, w, 0.09, 0.09); } },
  clay(s, w, h) { const g = s.main; g.mat('clay', [1.0, 0.97, 0.92], 0.05); g.box(w / 2, h / 2, 0, w, h, 0.16, { bevel: 0, axis: 1 }); },
  boards(s, w, h) { const g = s.main, n = Math.max(2, Math.round(w / 0.24)); g.mat('timber', [0.80, 0.70, 0.60], 0.16); for (let i = 0; i < n; i++) g.box((i + 0.5) * w / n, h / 2, (s.rnd() - 0.5) * 0.008, w / n - 0.006, h, 0.032, { bevel: 0.004 }); g.mat(...T.beam); g.box(w / 2, h * 0.30, 0.035, w, 0.08, 0.05); g.box(w / 2, h * 0.80, 0.035, w, 0.08, 0.05); },
  lattice(s, w, h) { const g = s.main, f = s.fine, sill = Math.min(1.0, h * 0.36), top = Math.min(h - 0.25, sill + 1.35); g.mat('plaster', [1.05, 1.0, 0.92], 0.05); g.box(w / 2, sill / 2, 0, w, sill, 0.10, { bevel: 0, axis: 1 }); if (h - top > 0.06) g.box(w / 2, (top + h) / 2, 0, w, h - top, 0.09, { bevel: 0, axis: 1 }); g.mat(...T.beam); g.box(w / 2, sill, 0.02, w, 0.10, 0.13); g.box(w / 2, top, 0.02, w, 0.10, 0.13); for (const x of [0.05, w - 0.05]) g.box(x, (sill + top) / 2, 0.01, 0.09, top - sill, 0.10); f.mat('timber', [0.86, 0.72, 0.58], 0.12); const n = Math.round((w - 0.2) / 0.105); for (let i = 0; i <= n; i++) f.box(0.1 + (w - 0.2) * i / n, (sill + top) / 2, 0.01, 0.038, top - sill, 0.038, { bevel: 0.005 }); g.mat('planks', [0.16, 0.14, 0.12], 0); g.quad(V3(0, sill, -0.05), V3(w, sill, -0.05), V3(w, top, -0.05), V3(0, top, -0.05)); },
  door(s, w, h) { const g = s.main, f = s.fine, dw = Math.min(1.9, w - 0.3), dh = Math.min(2.25, h - 0.2), x0 = (w - dw) / 2; for (const [a, b] of [[0, x0], [x0 + dw, w]]) if (b - a > 0.05) { g.mat('plaster', [1.05, 1.0, 0.92], 0.05); g.box((a + b) / 2, h / 2, 0, b - a, h, 0.10, { bevel: 0, axis: 1 }); } if (h - dh > 0.05) { g.mat('plaster', [1.05, 1.0, 0.92]); g.box(w / 2, (dh + h) / 2, 0, dw, h - dh, 0.10, { bevel: 0, axis: 1 }); } g.mat(...T.dark); g.box(x0, dh / 2, 0.02, 0.12, dh, 0.16); g.box(x0 + dw, dh / 2, 0.02, 0.12, dh, 0.16); g.box(w / 2, dh, 0.02, dw + 0.24, 0.14, 0.16); g.box(w / 2, 0.06, 0.02, dw, 0.12, 0.14); for (const e of [-1, 1]) { const ang = s.rnd() < 0.6 ? e * (0.9 + s.rnd() * 0.5) : e * 0.04; s.at(w / 2 + e * dw / 2, 0.1, -0.02, e > 0 ? Math.PI + ang : ang); s.main.mat('timber', [0.92, 0.60, 0.44], 0.1); const pw = dw / 2 - 0.03; for (let i = 0; i < 4; i++) s.main.box((i + 0.5) * pw / 4 + 0.02, dh / 2 - 0.08, 0, pw / 4 - 0.004, dh - 0.14, 0.04, { bevel: 0.004 }); f.mat('timber', [0.55, 0.38, 0.30]); for (const y of [0.35, 1.1, 1.8]) f.box(pw / 2, y, 0.03, pw, 0.07, 0.03); s.pop(); } },
  counter(s, w, h) { const g = s.main; g.mat('timber', [0.96, 0.80, 0.64], 0.12); const n = Math.round(w / 0.3); for (let i = 0; i < n; i++) g.box((i + 0.5) * w / n, 0.44, 0, w / n - 0.005, 0.84, 0.03, { bevel: 0.004 }); g.mat(...T.light); g.box(w / 2, 0.90, 0.10, w + 0.06, 0.065, 0.62, { bevel: 0.012 }); g.mat(...T.beam); for (const x of [0.04, w - 0.04]) g.box(x, 0.44, 0.30, 0.06, 0.88, 0.06); },
  blind(s, w, h) { const f = s.fine, L = h * (0.25 + 0.45 * s.rnd()); f.mat('bamboo', [0.95, 0.88, 0.74], 0.1); f.sheet((u, v) => V3(0.06 + (w - 0.12) * u, h - 0.08 - L * v, 0.10 + 0.02 * Math.sin(v * 3)), 2, 5, { uvS: [L, w], two: true }); f.pole(V3(0.04, h - 0.10 - L, 0.12), V3(w - 0.04, h - 0.10 - L, 0.12), 0.055, 0.055, { seg: 8 }); for (const x of [0.2, 0.5, 0.8]) f.rope(V3(w * x, h - 0.05, 0.14), V3(w * x, h - 0.12 - L, 0.17), 0.01, 0.006, 3, 4); },
  rail(s, w) { rail(s, V3(0, 0, 0), V3(w, 0, 0), { h: 0.85 }); },
};
// 勾欄:望柱、尋杖、直櫺
export function rail(s, a, b, { h = 0.9, post = 1.6, tint = T.beam, bars = true } = {}) {
  const g = s.main, f = s.fine, L = a.distanceTo(b), n = Math.max(1, Math.round(L / post)); g.mat(...tint);
  for (let i = 0; i <= n; i++) { const p = V3().lerpVectors(a, b, i / n); g.box(p.x, p.y + h / 2 + 0.03, p.z, 0.085, h + 0.08, 0.085); }
  for (const y of [h, h * 0.56, 0.10]) g.beam(V3(a.x, a.y + y, a.z), V3(b.x, b.y + y, b.z), 0.055, y === h ? 0.075 : 0.05); if (bars) { f.mat(...tint); const m = Math.round(L / 0.16); for (let i = 1; i < m; i++) { const p = V3().lerpVectors(a, b, i / m); f.beam(V3(p.x, p.y + 0.10, p.z), V3(p.x, p.y + h * 0.56, p.z), 0.028, 0.028, { bevel: 0.004 }); } } return s;
}

// 一層的柱樑與牆。front/back:每間一種牆面;side:左右山牆
export function frame(s, { n, bw, D, y = 0, h, front, back = 'plaster', side = 'plaster', mid = 0, tint = T.col, r = 0.125, doorX }) {
  const g = s.main, L = n * bw, F = Array.isArray(front) ? front : Array(n).fill(front), B = Array.isArray(back) ? back : Array(n).fill(back), S = Array.isArray(side) ? side : [side, side];
  for (const z of mid ? [D / 2, mid, -D / 2] : [D / 2, -D / 2]) for (let i = 0; i <= n; i++) { const x = -L / 2 + i * bw; g.mat(...tint); g.pole(V3(x, y, z), V3(x, y + h, z), r * 1.04, r * 0.92, { seg: 12, caps: false, wob: 0.15 }); if (y < 0.7) { g.mat('rammed', [0.75, 0.74, 0.72]); g.box(x, y + 0.02, z, 0.42, 0.12, 0.42, { bevel: 0.03 }); } }
  g.mat(...T.beam); for (const z of [D / 2, -D / 2]) { g.beam(V3(-L / 2 - 0.12, y + h - 0.14, z), V3(L / 2 + 0.12, y + h - 0.14, z), 0.13, 0.24); g.beam(V3(-L / 2, y + h - 0.46, z), V3(L / 2, y + h - 0.46, z), 0.08, 0.12); } for (let i = 0; i <= n; i++) { const x = -L / 2 + i * bw; g.beam(V3(x, y + h - 0.02, -D / 2 - 0.1), V3(x, y + h - 0.02, D / 2 + 0.1), 0.15, 0.26); }
  const pan = (k, w, hh) => PANEL[k](s, w, hh, {}); const e = 0.10;
  for (let i = 0; i < n; i++) { s.at(-L / 2 + i * bw + e, y, D / 2); pan(F[i], bw - 2 * e, h - 0.52); s.pop(); s.at(L / 2 - i * bw - e, y, -D / 2, Math.PI); pan(B[i], bw - 2 * e, h - 0.52); s.pop(); }
  const m = Math.max(1, Math.round(D / 3.2)); for (const [k, sd] of [[0, -1], [1, 1]]) for (let i = 0; i < m; i++) { const w = D / m; s.at(sd * L / 2, y, sd > 0 ? D / 2 - i * w - e : -D / 2 + i * w + e, sd * Math.PI / 2); pan(S[k], w - 2 * e, h - 0.30); s.pop(); if (i) { g.mat(...tint); g.pole(V3(sd * L / 2, y, D / 2 - i * w), V3(sd * L / 2, y + h, D / 2 - i * w), r * 0.9, r * 0.85, { seg: 10, caps: false }); } }
  return { L };
}

// 台基:往下多埋一截,地不平也不露空
export function plinth(s, L, D, h = 0.25, { mat = 'brick', pad = 0.45, deep = 1.6 } = {}) { const g = s.main; g.mat(mat, mat === 'brick' ? [0.95, 0.93, 0.90] : 1, 0.04); g.box(0, (h - deep) / 2, 0, L + pad * 2, h + deep, D + pad * 2, { bevel: 0.03, axis: 0 }); return s; }

// 披棚:席棚或瓦棚,自牆外伸
export function canopy(s, { L, z, y, depth = 2.2, drop = 0.55, kind = 'mat', posts = true, x = 0, n = 2 }) {
  const g = s.main, P = (a, t) => V3(x + a, y - drop * t - (kind === 'mat' ? 0.05 * Math.sin(t * 3.14) : 0), z + depth * t);
  if (kind === 'tile') { s.slope({ pos: P, range: () => [-L / 2, L / 2], len: Math.hypot(depth, drop), seed: 11 }); g.mat('planks', [0.6, 0.53, 0.47]); g.sheet((u, v) => P((u - 0.5) * L, v).add(V3(0, -0.05, 0)), 2, 3, { uvS: [L, depth] }); }
  else { const e = s.rnd() * 4; g.mat(kind === 'mat' ? 'mat' : 'reed', [0.95, 0.92, 0.85], 0.12); const m = Math.max(1, Math.round(L / 1.9)); for (let i = 0; i < m; i++) g.sheet((u, v) => P(-L / 2 + (i + u * 1.04) * L / m, v * 1.03).add(V3(0, 0.025 * (i % 2) + 0.03 * Math.sin(u * 3.1 + e + i) * Math.sin(v * 3.1), 0)), 5, 5, { uvS: [L / m, depth], thick: 0.014 }); s.fine.mat('bamboo', 0.85); for (let i = 0; i <= m * 2; i++) s.fine.pole(P(-L / 2 + L * i / (m * 2), 0).add(V3(0, -0.03, 0)), P(-L / 2 + L * i / (m * 2), 1.04).add(V3(0, -0.03, 0)), 0.022, 0.018, { seg: 6 }); }
  g.mat('timber', [0.95, 0.85, 0.72]); g.pole(P(-L / 2 - 0.15, 0.96).add(V3(0, -0.08, 0)), P(L / 2 + 0.15, 0.96).add(V3(0, -0.08, 0)), 0.05, 0.045, { seg: 7, wob: 0.6 });
  if (posts) for (let i = 0; i <= n; i++) { const p = P(-L / 2 + 0.1 + (L - 0.2) * i / n, 0.96); g.pole(V3(p.x, -1.2, p.z + (s.rnd() - 0.5) * 0.1), V3(p.x, p.y - 0.06, p.z), 0.055, 0.045, { seg: 8, wob: 0.7 }); } return s;
}

// 掛牌、豎招、酒旗
export function board(s, sign, x, y, z, { w = 0.42, h = 1.5, ry = 0, tint = [0.55, 0.47, 0.33], pat = 2, post = false } = {}) {
  s.at(x, y, z, ry); s.main.mat(...T.dark); s.main.box(0, 0, -0.03, w + 0.06, h + 0.06, 0.045); for (const e of [1, -1]) s.cloth((u, v) => V3(e * (u - 0.5) * w, (0.5 - v) * h, e > 0 ? 0.004 : -0.062), 1, 1, { color: tint, sign, pat, size: [w, h] });
  if (post) { for (const e of [-1, 1]) s.main.box(e * (w / 2 + 0.05), -h / 2 - 0.2 + 0.1, -0.03, 0.07, h + 0.9, 0.07); s.main.box(0, h / 2 + 0.10, -0.03, w + 0.5, 0.06, 0.14); } return s.pop();
}
export function banner(s, x, y, z, { w = 0.75, h = 1.9, ry = 0, sign = null, pat = 1, pole = 3.2, color = [0.6, 0.57, 0.49] } = {}) {
  s.at(x, y, z, ry); s.main.mat('bamboo', 0.9); s.main.pole(V3(0, -0.1, 0), V3(0, 0.35, pole), 0.035, 0.022, { seg: 7 }); const a = pole - w - 0.12; s.main.pole(V3(0, 0.35 * a / pole, a - 0.05), V3(0, 0.35, pole), 0.012, 0.012, { seg: 5 });
  for (const e of [1]) s.cloth((u, v) => V3(0, 0.35 * (a + u * w) / pole - 0.03 - v * h, a + u * w), 5, 12, { color, pat, sign, size: [w, h], sway: (u, v) => v * 1.0 }); return s.pop();
}
// 席棚攤:四根竹竿撐一面蓆,可斜
export function stall(s, { w = 2.6, d = 2.2, h = 2.3, tilt = 0.25, kind = 'mat', goods = null }) {
  const g = s.main, r = s.rnd; g.mat('bamboo', [0.95, 0.85, 0.7]); const Y = (x, z) => h + tilt * (z / d) * 1 + 0.04 * Math.sin(x * 3); for (const a of [-1, 1]) for (const b of [-1, 1]) g.pole(V3(a * w * 0.44 + (r() - 0.5) * 0.12, -0.3, b * d * 0.42 + (r() - 0.5) * 0.12), V3(a * w * 0.46, Y(0, b * d * 0.44) + 0.08, b * d * 0.44), 0.036, 0.028, { seg: 7, wob: 0.8 }); for (const b of [-1, 0, 1]) g.pole(V3(-w * 0.54, Y(0, b * d * 0.45) - 0.03, b * d * 0.45), V3(w * 0.54, Y(0, b * d * 0.45) - 0.03, b * d * 0.45), 0.024, 0.020, { seg: 6, wob: 0.5 });
  g.mat(kind, [0.96, 0.92, 0.84], 0.12); g.sheet((u, v) => { const x = (u - 0.5) * w * 1.12, z = (v - 0.5) * d * 1.12; return V3(x, Y(x, z) + 0.02 - 0.09 * Math.sin(u * 3.14) * Math.sin(v * 3.14), z); }, 8, 8, { uvS: [w, d], thick: 0.014, flip: true }); return s;
}
export { T, PANEL, prof };
