// 地標:虹橋、城門樓與城牆、彩樓歡門。
import * as THREE from 'three/webgpu';
import { V3 } from './kit.js';
import { Site, T, rail, roofHip, roofGable, frame, plinth, board, banner, prof, ridge } from './house.js';
import { BRIDGE, deckY } from './layout.js';

const RED = ['timber', [1.22, 0.60, 0.44]], RED2 = ['timber', [1.05, 0.50, 0.37]], WOOD = ['timber', [1.0, 0.88, 0.74]], OLD = ['timber', [0.72, 0.62, 0.53]];

// ── 虹橋 ──
// 區域座標:X 沿橋軸(西南 → 東北)、Z 橋寬,+Z 是上游來船的那一面;y = 0 水面
export function rainbowBridge() {
  const s = new Site(101), g = s.main, f = s.fine, W = BRIDGE.width, HW = W / 2, a0 = 9.35, y0 = 1.25, top = 6.72, R = (a0 * a0 + (top - y0) ** 2) / (2 * (top - y0)), cy = top - R, A = Math.asin(a0 / R), pt = (t, r, z = 0) => V3(r * Math.sin(t), cy + r * Math.cos(t), z);
  // 貫木:三折與四折兩組拱骨交錯,五道橫木穿壓其間
  const n = 21; for (let i = 0; i < n; i++) { const z = -HW + 0.28 + (W - 0.56) * i / (n - 1), J = i % 2 ? [-1, -0.5, 0, 0.5, 1] : [-1, -1 / 3, 1 / 3, 1], r = R - (i % 2 ? 0.30 : 0.44); g.mat('timber', [1.0, 0.86, 0.72], 0.16); for (let k = 0; k < J.length - 1; k++) { const p = pt(J[k] * A, r + 0.05, z), q = pt(J[k + 1] * A, r + 0.05, z), d = V3().subVectors(q, p).normalize(); g.pole(p.addScaledVector(d, -0.22), q.addScaledVector(d, 0.22), 0.170, 0.160, { seg: 9, wob: 0.25 }); } }
  for (const [t, r] of [[-0.5, 0.80], [-1 / 3, 0.10], [0, 0.80], [1 / 3, 0.10], [0.5, 0.80], [-0.72, 0.72], [0.72, 0.72]]) { g.mat('timber', [0.92, 0.78, 0.65], 0.1); const p = pt(t * A, R - r); g.pole(V3(p.x, p.y, -HW - 0.34), V3(p.x, p.y, HW + 0.34), 0.165, 0.160, { seg: 10 }); }
  // 兩側的弧形拱帶:外寬帶與內窄帶,接縫有鐵箍,正中有鐵牌
  for (const e of [-1, 1]) {
    const z = e * (HW + 0.10), N = 22; for (const [r, h, th, m, m0, m1] of [[R - 0.05, 0.46, 0.20, RED, -1.0, 1.0], [R - 0.52, 0.34, 0.16, RED2, -0.98, 0.98]]) { for (let i = 0; i < N; i++) { const t0 = (m0 + (m1 - m0) * i / N) * A, t1 = (m0 + (m1 - m0) * (i + 1) / N) * A; if (i % 4 === 0) g.mat(...m); g.shade(); g.beam(pt(t0, r, z), pt(t1, r, z), th, h, { bevel: 0.018, ext: 0.012 }); } }
    g.mat('timber', [0.30, 0.27, 0.25], 0.04); for (const k of [-0.82, -0.55, -0.28, 0.28, 0.55, 0.82]) { const p = pt(k * A, R - 0.05, z + e * 0.012); s.main.push(new THREE.Matrix4().makeRotationZ(-k * A).setPosition(p)); g.box(0, 0, 0, 0.09, 0.50, 0.225, { bevel: 0.004 }); g.pop(); }
    g.mat('timber', [0.45, 0.38, 0.32]); const c = pt(0, R - 0.30, z + e * 0.12); g.box(c.x, c.y, c.z, 0.70, 0.42, 0.05); g.mat('timber', [1.1, 0.95, 0.72]); g.box(c.x, c.y, c.z + e * 0.02, 0.56, 0.30, 0.03); for (const q of [-1, 1]) g.beam(V3(c.x - 0.25, c.y - 0.12 * q, c.z + e * 0.045), V3(c.x + 0.25, c.y + 0.12 * q, c.z + e * 0.045), 0.02, 0.03, { bevel: 0.003 });
    // 封邊板:順著橋面
    const M = 26; for (let i = 0; i < M; i++) { const x0 = -BRIDGE.end + 2 * BRIDGE.end * i / M, x1 = -BRIDGE.end + 2 * BRIDGE.end * (i + 1) / M; if (i % 3 === 0) g.mat(...WOOD); g.shade(); g.beam(V3(x0, deckY(x0) - 0.17, z), V3(x1, deckY(x1) - 0.17, z), 0.14, 0.27, { ext: 0.01 }); }
    // 拱背與橋面之間的填板
    g.mat('timber', [0.82, 0.70, 0.60], 0.12); for (let i = 0; i < 40; i++) { const x = -a0 + 0.2 + (2 * a0 - 0.4) * i / 39, lo = cy + Math.sqrt(Math.max(0, (R + 0.12) ** 2 - x * x)), hi = deckY(x) - 0.28; if (hi - lo > 0.10) g.box(x, (lo + hi) / 2, z - e * 0.05, 0.47, hi - lo, 0.05, { bevel: 0.006, axis: 1 }); }
  }
  // 橋面板、防滑橫條、縱樑
  const L = BRIDGE.end + 0.2; for (let x = -L; x < L; x += 0.262) { const y = deckY(x), a = Math.atan2(deckY(x + 0.05) - deckY(x - 0.05), 0.1), worn = 0.92 + 0.10 * s.rnd(); g.mat('timber', [1.10 * worn, 1.0 * worn, 0.88 * worn], 0.10); g.push(new THREE.Matrix4().makeRotationZ(a).setPosition(x, y - 0.035, (s.rnd() - 0.5) * 0.05)); g.box(0, 0, 0, 0.252, 0.075, W + 0.1 + s.rnd() * 0.10, { bevel: 0.010, axis: 2 }); g.pop(); }
  f.mat('timber', [0.9, 0.8, 0.68]); for (let x = -15.5; x < 15.6; x += 0.78) if (Math.abs(x) > 2.2) { const a = Math.atan2(deckY(x + 0.05) - deckY(x - 0.05), 0.1); f.push(new THREE.Matrix4().makeRotationZ(a).setPosition(x, deckY(x) + 0.018, 0)); f.box(0, 0, 0, 0.055, 0.036, 4.2, { axis: 2 }); f.pop(); }
  g.mat(...OLD); for (let k = 0; k < 7; k++) { const z = -HW + 0.5 + (W - 1) * k / 6; for (let i = 0; i < 16; i++) { const x0 = -9.6 + 19.2 * i / 16, x1 = -9.6 + 19.2 * (i + 1) / 16; g.beam(V3(x0, deckY(x0) - 0.22, z), V3(x1, deckY(x1) - 0.22, z), 0.18, 0.24, { ext: 0.02 }); } }
  // 勾欄:望柱、三道橫木,外側斜撐
  for (const e of [-1, 1]) {
    const z = e * (HW - 0.02), P = 24, X = i => -16.4 + 32.8 * i / P; for (let i = 0; i <= P; i++) { const x = X(i), y = deckY(x); g.mat(...RED2); g.box(x, y + 0.56, z, 0.115, 1.22, 0.115, { bevel: 0.014 }); g.mat('timber', [0.7, 0.42, 0.34]); g.lathe([[0.07, 0], [0.085, 0.05], [0.06, 0.12], [0.012, 0.17]], { seg: 8, x, y: y + 1.17, z }); if (i % 2 === 0) { g.mat(...RED2); g.beam(V3(x, y + 0.80, z + e * 0.04), V3(x, y - 0.14, z + e * 0.62), 0.07, 0.085); g.beam(V3(x, y - 0.10, z - e * 0.2), V3(x, y - 0.10, z + e * 0.72), 0.09, 0.09); } }
    for (let i = 0; i < P; i++) { const x0 = X(i), x1 = X(i + 1), Y = (x, k) => deckY(x) + k; g.mat(...RED); g.shade(); g.beam(V3(x0, Y(x0, 1.03), z), V3(x1, Y(x1, 1.03), z), 0.075, 0.095, { ext: 0.01 }); for (const k of [0.66, 0.36, 0.10]) g.beam(V3(x0, Y(x0, k), z), V3(x1, Y(x1, k), z), 0.045, k === 0.10 ? 0.12 : 0.06); f.mat(...RED2); for (let j = 1; j < 5; j++) { const x = x0 + (x1 - x0) * j / 5; f.beam(V3(x, Y(x, 0.10), z), V3(x, Y(x, 0.66), z), 0.03, 0.03, { bevel: 0.004 }); } }
  }
  // 橋台:石基、木櫃,底下有拉縴走道
  for (const e of [-1, 1]) {
    const x0 = 9.32, hw = HW + 0.42, H = x => deckY(x) - 0.30; g.mat('brick', [1.05, 0.98, 0.88], 0.05);
    const q = (x, y, z) => V3(e * x, y, z), Q = (a, b, c, d) => e > 0 ? g.quad(a, d, c, b, {}) : g.quad(a, b, c, d, {}); for (let i = 0; i < 8; i++) { const z0 = -hw + 2 * hw * i / 8, z1 = z0 + 2 * hw / 8; for (const [ya, yb] of [[-2.6, 0.6], [0.6, 2.6], [2.6, H(x0)]]) Q(q(x0, ya, z0), q(x0, ya, z1), q(x0, yb, z1), q(x0, yb, z0)); }
    for (const sd of [-1, 1]) for (let i = 0; i < 7; i++) { const a = x0 + i * 1.05, b = a + 1.05, A1 = [q(a, -2.6, sd * hw), q(b, -2.6, sd * hw), q(b, H(b), sd * hw), q(a, H(a), sd * hw)]; if (sd * e > 0) g.quad(A1[0], A1[1], A1[2], A1[3], {}); else g.quad(A1[1], A1[0], A1[3], A1[2], {}); }
    for (const y of [0.55, 1.9, 3.2, 4.35]) { g.mat(...WOOD); g.beam(V3(e * (x0 - 0.05), y, -hw - 0.1), V3(e * (x0 - 0.05), y, hw + 0.1), 0.20, 0.24, { ext: 0.1 }); for (const sd of [-1, 1]) g.beam(V3(e * (x0 - 0.1), y, sd * (hw + 0.05)), V3(e * (x0 + 4.2 + (4.35 - y) * 0.8), y, sd * (hw + 0.05)), 0.18, 0.22); }
    for (let i = 0; i <= 10; i++) { g.mat('timber', [0.88, 0.76, 0.64], 0.12); const z = -hw - 0.1 + (2 * hw + 0.2) * i / 10; g.pole(V3(e * (x0 - 0.22), -2.6, z), V3(e * (x0 - 0.16), 4.55, z), 0.125, 0.115, { seg: 9, wob: 0.3 }); }
    // 走道:一塊塊木板,臨水一側有矮欄
    for (let z = -7.4; z < 7.4; z += 0.29) { g.mat('timber', [1.0, 0.9, 0.78], 0.14); g.box(e * 8.42, 1.22 + (s.rnd() - 0.5) * 0.012, z, 1.55, 0.06, 0.275, { bevel: 0.008, axis: 0 }); } g.mat(...OLD); g.box(e * 7.70, 1.05, 0, 0.18, 0.34, 15); g.box(e * 9.05, 1.10, 0, 0.16, 0.22, 15); for (let z = -7.2; z <= 7.3; z += 1.6) { g.mat('timber', [0.8, 0.7, 0.6], 0.12); g.pole(V3(e * 7.70, -2.7, z), V3(e * 7.70, 2.02, z), 0.085, 0.075, { seg: 8, wob: 0.4 }); } for (const y of [1.95, 1.62]) { g.mat(...WOOD); g.beam(V3(e * 7.70, y, -7.3), V3(e * 7.70, y, 7.3), 0.055, 0.075); }
  }
  // 站在欄邊往下看的人(東面看船的最多)
  for (const e of [1, -1]) for (let x = -9.2; x < 9.3; x += e > 0 ? 0.56 : 1.15) { if (s.rnd() < (e > 0 ? 0.06 : 0.35)) continue; const xx = x + (s.rnd() - 0.5) * 0.2; s.spot(s.rnd() < (e > 0 ? 0.22 : 0.08) ? 'rail_point' : 'rail', xx, deckY(xx), e * (HW - 0.55 + 0.02 * s.rnd()), e > 0 ? 0 : Math.PI, { bridge: 1 }); }
  for (let x = -5; x <= 5; x += 1.7) for (const e of [-1]) s.spot('look', e * 8.3, 1.25, x, -e * Math.PI / 2, { tow: 1 });
  return s;
}

// ── 斗栱:一朵。原點在柱頭,+Z 朝外 ──
export function dougong(g, x, y, z, ry, k = 1, tiers = 2, mat = RED) {
  g.at(x, y, z, ry, k); const b = (X, Y, Z, w, h, d) => g.box(X, Y, Z, w, h, d, { bevel: 0.012 }); g.mat('timber', [1.0, 0.92, 0.70], 0.08); b(0, 0.10, 0, 0.36, 0.20, 0.36); g.mat(...mat);
  b(0, 0.29, 0, 0.98, 0.16, 0.13); for (const sx of [-0.42, 0, 0.42]) { b(sx, 0.43, 0, 0.19, 0.12, 0.19); } b(0, 0.57, 0, 1.36, 0.15, 0.12); for (const sx of [-0.60, 0, 0.60]) b(sx, 0.70, 0, 0.18, 0.11, 0.18);
  for (let t = 1; t <= tiers; t++) { const Z = 0.34 * t, Y = 0.29 + 0.27 * (t - 1); g.mat(...mat); b(0, Y, Z / 2, 0.13, 0.17, Z + 0.30); g.mat('timber', [1.0, 0.92, 0.70], 0.08); b(0, Y + 0.14, Z, 0.20, 0.12, 0.20); g.mat(...mat); b(0, Y + 0.28, Z, 0.92, 0.14, 0.12); for (const sx of [-0.40, 0.40]) b(sx, Y + 0.41, Z, 0.17, 0.11, 0.17); }
  g.mat(...mat); g.beam(V3(0, 0.70, 0.1), V3(0, 0.44, 0.34 * tiers + 0.42), 0.12, 0.15); g.pop(); return g;
}

// 沿矩形四邊排斗栱
function bracketRing(g, L, D, y, n, m, k, tiers) { for (let i = 0; i <= n; i++) { const x = -L / 2 + L * i / n; dougong(g, x, y, D / 2, 0, k, tiers); dougong(g, x, y, -D / 2, Math.PI, k, tiers); } for (let i = 0; i <= m; i++) { const z = -D / 2 + D * i / m; dougong(g, L / 2, y, z, Math.PI / 2, k, tiers); dougong(g, -L / 2, y, z, -Math.PI / 2, k, tiers); } for (const a of [-1, 1]) for (const b of [-1, 1]) dougong(g, a * L / 2, y, b * D / 2, Math.atan2(a, b), k * 1.05, tiers); }

// 繞一圈的平座欄杆
function ringRail(s, L, D, y, o = {}) { const P = [[-L / 2, D / 2], [L / 2, D / 2], [L / 2, -D / 2], [-L / 2, -D / 2]]; const gap = o.gap; for (let i = 0; i < 4; i++) { const a = P[i], b = P[(i + 1) % 4]; if (gap && gap.side === i) { const L2 = Math.hypot(b[0] - a[0], b[1] - a[1]), u = [(b[0] - a[0]) / L2, (b[1] - a[1]) / L2], c = L2 / 2, h = gap.w / 2; rail(s, V3(a[0], y, a[1]), V3(a[0] + u[0] * (c - h), y, a[1] + u[1] * (c - h)), { h: 0.95, tint: RED, post: 1.8 }); rail(s, V3(a[0] + u[0] * (c + h), y, a[1] + u[1] * (c + h)), V3(b[0], y, b[1]), { h: 0.95, tint: RED, post: 1.8 }); } else rail(s, V3(a[0], y, a[1]), V3(b[0], y, b[1]), { h: 0.95, tint: RED, post: 1.8 }); } }

// ── 城門樓 ──
// 區域座標:+Z 是城外(東),X 沿城牆;y = 0 地面。門道寬約 5.8 公尺,上窄下寬的木過樑式
export function cityGate() {
  const s = new Site(202), g = s.main, f = s.fine, H = 9.2, Lb = 30, Lt = 26.5, Db = 17, Dt = 13.6, gw = 3.0, gh = 6.5, gt = 2.05;
  const X = (y, k) => k * (Lb + (Lt - Lb) * y / H) / 2, Z = (y, k) => k * (Db + (Dt - Db) * y / H) / 2, GX = y => gw - (gw - gt) * Math.max(0, (y - 4.4) / (gh - 4.4)) - 0.10 * Math.min(1, y / 4.4);
  // 城台的磚面與夯土在 bastion.js(實心、會被砸出坑),這裡是包角與門額
  for (const e of [1, -1]) {
    // 包磚的角與門邊
    g.mat('rammed', [1.05, 1.0, 0.94], 0.05); for (const k of [-1, 1]) { for (let i = 0; i < 9; i++) { const y = i * H / 9, y1 = (i + 1) * H / 9; g.beam(V3(X(y, k) - k * 0.55, y, Z(y, e) - e * 0.42), V3(X(y1, k) - k * 0.55, y1, Z(y1, e) - e * 0.42), 1.25, 1.05, { bevel: 0.01, ext: 0.01 }); } for (let i = 0; i < 7; i++) { const y = i * gh / 7, y1 = (i + 1) * gh / 7; g.beam(V3(k * (GX(y) + 0.62), y, Z(y, e) - e * 0.40), V3(k * (GX(y1) + 0.62), y1, Z(y1, e) - e * 0.40), 1.15, 0.98, { bevel: 0.01, ext: 0.01 }); } }
    // 門額:一排直櫺的木框
    const zf = Z(gh + 0.6, e) + e * 0.30; g.mat(...RED); for (const y of [gh - 0.02, gh + 1.12]) g.box(0, y, zf, 2 * gt + 1.6, 0.20, 0.30); for (const k of [-1, 1]) g.box(k * (gt + 0.75), gh + 0.55, zf, 0.20, 1.30, 0.30); g.mat('timber', [0.95, 0.85, 0.66]); for (let i = 0; i < 17; i++) g.box(-gt - 0.6 + (2 * gt + 1.2) * i / 16, gh + 0.55, zf, 0.09, 1.0, 0.10, { bevel: 0.01 }); g.mat('planks', [0.4, 0.35, 0.3]); g.box(0, gh + 0.55, zf - e * 0.18, 2 * gt + 1.4, 1.1, 0.06, { axis: 0 });
  }
  // 門道內:排叉柱、過樑、天花
  const zl = Db / 2 + 0.2;   for (let i = 0; i <= 20; i++) { const z = -zl + 0.3 + (2 * zl - 0.6) * i / 20; g.mat('timber', [0.98, 0.66, 0.52], 0.10); for (const k of [-1, 1]) { g.beam(V3(k * (GX(0) - 0.10), 0, z), V3(k * (GX(4.4) - 0.10), 4.4, z), 0.24, 0.24); g.beam(V3(k * (GX(4.4) - 0.10), 4.35, z), V3(k * (gt - 0.06), gh - 0.1, z), 0.24, 0.24); } g.box(0, gh - 0.14, z, 2 * gt, 0.26, 0.24); } g.mat('planks', [0.5, 0.44, 0.38]); g.box(0, gh + 0.02, 0, 2 * gt + 0.2, 0.06, 2 * zl, { axis: 2 });
  // 門扇
  for (const k of [-1, 1]) { s.at(k * (gw - 0.35), 0, -1.2, k > 0 ? Math.PI * 0.5 + 0.12 : Math.PI * 0.5 - 0.12); g.mat('studded', [1.0, 0.70, 0.55], 0.06); g.box(0, 2.15, 0, 2.5, 4.3, 0.14, { axis: 1 }); s.pop(); }
  // 城台面的欄杆
  ringRail(s, Lt - 0.3, Dt - 0.3, H + 0.12, { gap: { side: 2, w: 2.6 } });
  // 平座:矮柱、斗栱、樓板、欄杆
  const y1 = H + 0.12, L1 = 18.4, D1 = 8.6; g.mat('planks', [0.55, 0.42, 0.34]); g.box(0, y1 + 0.55, 0, L1 - 0.5, 1.1, D1 - 0.5, { axis: 1 }); g.mat(...RED); for (let i = 0; i <= 10; i++) for (const e of [-1, 1]) g.box(-L1 / 2 + L1 * i / 10, y1 + 0.35, e * D1 / 2, 0.24, 0.7, 0.24); for (let i = 1; i < 5; i++) for (const e of [-1, 1]) g.box(e * L1 / 2, y1 + 0.35, -D1 / 2 + D1 * i / 5, 0.24, 0.7, 0.24); for (const e of [-1, 1]) { g.box(0, y1 + 0.72, e * D1 / 2, L1 + 0.3, 0.20, 0.22); g.box(e * L1 / 2, y1 + 0.72, 0, 0.22, 0.20, D1 + 0.3); }
  bracketRing(g, L1, D1, y1 + 0.80, 10, 4, 0.86, 2); const y2 = y1 + 1.72, L2 = L1 + 2.3, D2 = D1 + 2.3; g.mat('timber', [1.1, 0.95, 0.74]); g.box(0, y2 - 0.06, 0, L2, 0.14, D2, { axis: 0 }); for (let i = 0; i < 70; i++) { g.shade(); for (const e of [-1, 1]) g.box(-L2 / 2 + L2 * (i + 0.5) / 70, y2 - 0.14, e * (D2 / 2 + 0.01), 0.20, 0.10, 0.10, { bevel: 0.01 }); } ringRail(s, L2 - 0.2, D2 - 0.2, y2, { gap: { side: 2, w: 2.2 } });
  // 樓身:五間三進,直櫺窗
  s.at(0, y2, 0); const h = 3.35; frame(s, { n: 5, bw: 3.4, D: 7.4, h, front: ['lattice', 'lattice', 'door', 'lattice', 'lattice'], back: ['lattice', 'lattice', 'door', 'lattice', 'lattice'], side: ['lattice', 'lattice'], tint: RED, r: 0.17 }); g.mat(...RED); for (const e of [-1, 1]) { g.box(0, h + 0.10, e * 3.7, 17.6, 0.18, 0.34); g.box(e * 8.5, h + 0.10, 0, 0.34, 0.18, 7.9); }
  bracketRing(g, 17, 7.4, h + 0.18, 10, 4, 1.0, 3); roofHip(s, { L: 17, D: 7.4, y: h + 1.50, rise: 3.0, over: 2.45, gab: 0, k: 0.36, lift: 0.62, ridgeK: 1.35 });
  g.mat(...RED2); s.at(0, 0, 0); g.lathe([[0.02, 0.62], [0.42, 0.62], [0.50, 0.95], [0.50, 1.25], [0.42, 1.55], [0.02, 1.55]], { seg: 20, x: 0, y: 0.2, z: -1.0 }); s.pop(); s.spot('stand_fold', 1.6, 0.05, 3.2, 0.2); s.pop();
  // 樓前木梯與城內馬道(南側)
  const step = (a, b, n, w) => { for (let i = 0; i < n; i++) { const p = V3().lerpVectors(a, b, (i + 0.5) / n); g.mat('timber', [1.05, 0.9, 0.76], 0.1); g.box(p.x, p.y, p.z, w, 0.07, Math.abs(b.z - a.z) / n + 0.05, { axis: 0 }); g.box(p.x, p.y - 0.10, p.z + Math.abs(b.z - a.z) / n / 2, w, 0.16, 0.04, { axis: 0 }); } }; step(V3(0, y1 + 0.1, -Dt / 2 + 0.6), V3(0, y2 - 0.05, -D2 / 2 + 0.1), 9, 1.9); for (const k of [-1, 1]) rail(s, V3(k * 1.0, y1 + 0.05, -Dt / 2 + 0.5), V3(k * 1.0, y2, -D2 / 2 + 0.1), { h: 0.85, tint: RED, post: 1.2 });
  const ra = V3(-Lt / 2 - 13, 0.05, -Dt / 2 - 2.3), rb = V3(-2.5, H + 0.1, -Dt / 2 - 2.3), N = 34; for (let i = 0; i < N; i++) { const t0 = i / N, t1 = (i + 1) / N, p = V3().lerpVectors(ra, rb, t0), q = V3().lerpVectors(ra, rb, t1); g.mat('brick', [1.0, 0.95, 0.88], 0.04); g.box((p.x + q.x) / 2, p.y - 0.8, p.z, q.x - p.x + 0.02, 1.9, 3.6, { bevel: 0.015, axis: 1 }); if (p.y > 1.2) { g.mat('rammed', [0.95, 0.92, 0.88]); g.box((p.x + q.x) / 2, (p.y - 1.6) / 2, p.z, q.x - p.x + 0.02, p.y - 1.5, 3.5, { bevel: 0.015, axis: 1 }); } } for (const k of [-1.75, 1.75]) rail(s, V3(ra.x + 2, 1.0 + ra.y - 0.35, ra.z + k), V3(rb.x, rb.y, rb.z + k), { h: 0.9, tint: RED, post: 1.7 }); g.mat('brick', [1.02, 0.98, 0.92]); g.box(0.2, H + 0.04, -Dt / 2 - 2.1, 6, 0.16, 4.4, { axis: 0 }); g.mat('rammed'); g.box(0.2, H / 2, -Dt / 2 - 2.1, 5.8, H, 4.2, { bevel: 0.015, axis: 1 });
  return s;
}

// ── 彩樓歡門 ──
// 紮縛的木架門樓:下層開門、出簷,上層層層收分,頂上一叢叢束木尖架。flowers:繫彩帛花球(正店)
export function huanmen({ w = 7.4, d = 3.4, h = 3.4, tiers = 2, flowers = false, seed = 5, sign = 'shiqian' } = {}) {
  const s = new Site(300 + seed), g = s.main, f = s.fine, r = s.rnd, pole = (a, b, R = 0.045, G = f) => G.pole(a, b, R, R * 0.86, { seg: 6, wob: 0.4 }), W = ['timber', [1.08, 0.92, 0.74], 0.14];
  // 下層
  const cx = [-w / 2, -w * 0.19, w * 0.19, w / 2]; for (const x of cx) for (const z of [-d / 2, d / 2]) { g.mat(...(flowers ? RED : W)); g.pole(V3(x, 0, z), V3(x, h + 0.2, z), 0.13, 0.115, { seg: 11, wob: 0.15 }); g.mat('timber', [0.6, 0.5, 0.42]); g.box(x, 0.05, z, 0.42, 0.16, 0.42, { bevel: 0.03 }); } g.mat(...(flowers ? RED : W)); for (const z of [-d / 2, d / 2]) for (const y of [h - 0.3, h + 0.05]) g.beam(V3(-w / 2 - 0.3, y, z), V3(w / 2 + 0.3, y, z), 0.12, 0.17); for (const x of cx) g.beam(V3(x, h + 0.02, -d / 2 - 0.3), V3(x, h + 0.02, d / 2 + 0.3), 0.12, 0.16);
  // 一圈斜出的席簷,簷口朱帶、垂帛
  const o = 1.05, yy = h + 0.72, P = [[-w / 2, d / 2], [w / 2, d / 2], [w / 2, -d / 2], [-w / 2, -d / 2]], Q = P.map(([x, z]) => [x + Math.sign(x) * o, z + Math.sign(z) * o]); for (let i = 0; i < 4; i++) { const a = P[i], b = P[(i + 1) % 4], c = Q[i], e = Q[(i + 1) % 4], lip = (u, v) => V3(a[0] + (b[0] - a[0]) * u, yy, a[1] + (b[1] - a[1]) * u).lerp(V3(c[0] + (e[0] - c[0]) * u, h - 0.02 + 0.22 * Math.pow(Math.abs(u * 2 - 1), 4), c[1] + (e[1] - c[1]) * u), v); g.mat('reed', [0.86, 0.80, 0.70], 0.08); g.sheet((u, v) => lip(u, v), 14, 5, { uvS: [w, 1.3], thick: 0.05, flip: true }); g.mat('hessian', [1.5, 0.42, 0.24], 0.03); g.sheet((u, v) => lip(u, 1).add(V3(0, 0.04 - v * 0.20, 0)).add(V3((c[0] - a[0]) * 0.03, 0, (c[1] - a[1]) * 0.03)), 14, 1, { uvS: [w, 0.2], two: true });
    s.cloth((u, v) => lip(u, 0.98).add(V3(0, -0.14 - v * 0.52, 0)), 26, 5, { color: flowers ? [0.40, 0.10, 0.06] : [0.42, 0.38, 0.28], size: [i % 2 ? d + 2 : w + 2, 0.52], sway: (u, v) => v * 0.35 }); }
  // 上層的格架
  let y = yy + 0.02, ww = w * 0.98, dd = d * 0.98; for (let t = 0; t < tiers; t++) { const H = t ? 1.25 : 1.45, nx = Math.round(ww / 0.62), nz = Math.round(dd / 0.62); f.mat(...W); for (let i = 0; i <= nx; i++) for (const z of [-dd / 2, dd / 2]) { const x = -ww / 2 + ww * i / nx; pole(V3(x, y - 0.1, z), V3(x, y + H + (i % 2 ? 0 : 0.18), z), i % 3 ? 0.028 : 0.045, i % 3 ? f : g); } for (let i = 0; i <= nz; i++) for (const x of [-ww / 2, ww / 2]) { const z = -dd / 2 + dd * i / nz; pole(V3(x, y - 0.1, z), V3(x, y + H, z), 0.028); }
    for (const k of [0.04, 0.42, 0.78, H]) { const G = k === H || k === 0.04 ? g : f; G.mat(...W); for (const z of [-dd / 2, dd / 2]) pole(V3(-ww / 2 - 0.3, y + k, z), V3(ww / 2 + 0.3, y + k, z), 0.034, G); for (const x of [-ww / 2, ww / 2]) pole(V3(x, y + k, -dd / 2 - 0.3), V3(x, y + k, dd / 2 + 0.3), 0.034, G); }
    if (!t) { g.mat('bamboo', [0.95, 0.8, 0.6]); for (let i = 0; i < 8; i++) { const x0 = -ww / 2 + ww * i / 8, x1 = x0 + ww / 8, z = dd / 2 + 0.045; for (const q of [0, 1]) { f.mat(...(flowers ? RED : W)); f.beam(V3(x0, y + (q ? 0.42 : 0.04), z), V3(x1, y + (q ? 0.04 : 0.42), z), 0.03, 0.035); } f.beam(V3((x0 + x1) / 2, y + 0.04, z), V3((x0 + x1) / 2, y + 0.42, z), 0.03, 0.03); } }
    for (let i = 0; i < 6; i++) { f.mat(...W); const x = -ww / 2 + ww * (i + 0.5) / 6; pole(V3(x - 0.4, y, dd / 2), V3(x + 0.4, y + H, dd / 2), 0.022); } y += H; ww *= 0.97; dd *= 0.97; }
  // 束木尖架:一根主桿,四面斜撐層層箍縛
  const spire = (x, z, H, b) => { g.mat(...W); g.pole(V3(x, y - 0.9, z), V3(x, y + H, z), 0.050, 0.022, { seg: 7, wob: 0.5 }); f.mat(...W); for (const [a, c] of [[1, 1], [1, -1], [-1, 1], [-1, -1]]) pole(V3(x + a * b, y - 0.1, z + c * b), V3(x, y + H * 0.88, z), 0.024); const n = Math.round(H / 0.26); for (let i = 1; i < n; i++) { const k = i / n, q = b * (1 - k / 0.88) + 0.03; if (q < 0.03) break; for (const [a, c, e, h2] of [[1, 1, 1, -1], [1, -1, -1, -1], [-1, -1, -1, 1], [-1, 1, 1, 1]]) pole(V3(x + a * q, y + H * k, z + c * q), V3(x + e * q, y + H * k, z + h2 * q), 0.017); }
    if (flowers) for (let i = 0; i < 4; i++) { const k = i / 4, c = [[1.5, 0.34, 0.24], [0.62, 0.86, 0.50], [1.45, 0.95, 0.42], [1.4, 0.55, 0.42]][(i + (x * 3 | 0) + 9) % 4]; s.main.mat('hessian', c, 0.12); for (let j = 0; j < 6; j++) { const a = j * 1.047 + i, q = b * (1 - k) + 0.10; s.main.lathe([[0, -0.09], [0.075, -0.05], [0.095, 0.01], [0.06, 0.07], [0, 0.09]], { seg: 7, x: x + Math.cos(a) * q, y: y + H * (0.10 + k * 0.72), z: z + Math.sin(a) * q }); } } };
  const ns = Math.max(3, Math.round(w / 1.5)); for (let i = 0; i < ns; i++) { const x = -ww * 0.42 + ww * 0.84 * i / (ns - 1), m = 1 - Math.abs(i / (ns - 1) * 2 - 1); spire(x, dd * 0.42, 1.7 + 1.5 * m + r() * 0.4, 0.40); if (i % 2 === 0) spire(x + 0.3, -dd * 0.40, 1.5 + 1.2 * m + r() * 0.4, 0.36); }
  for (const a of [-1, 1]) for (const c of [-1, 1]) { g.mat(...W); g.pole(V3(a * ww / 2, y - 1.4, c * dd / 2), V3(a * ww / 2 + a * 0.12, y + 3.4 + r(), c * dd / 2), 0.062, 0.030, { seg: 7, wob: 0.5 }); for (let k = 0; k < 3; k++) { f.mat(...W); pole(V3(a * ww / 2, y - 0.2, c * (dd / 2 - k * 0.35)), V3(a * (ww / 2 + 0.95), y + 0.75, c * (dd / 2 + 0.6 - k * 0.45)), 0.022); } }
  if (sign) for (const a of [-1, 1]) board(s, sign, a * w * 0.345, h * 0.60, d / 2 + 0.22, { w: 0.46, h: 1.65 }); s.light(0, h - 0.6, d / 2 - 0.4, 1.2); return s;
}
