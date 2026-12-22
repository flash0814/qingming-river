// 行走的依據:哪裡能走、離障礙多遠、地面(含橋面)多高,以及沿路的路線。
import { ROADS, BRIDGE, CREEK_BRIDGE as CB, RIVER, deckY, sampleLine } from '../world/layout.js';

const X0 = -336, Z0 = -240, C = 0.5, W = 1160, D = 830;   // 0.5 公尺一格
export const bridgeSL = (x, z) => [x * BRIDGE.ux + z * BRIDGE.uz, -x * BRIDGE.uz + z * BRIDGE.ux];  // 沿橋軸、橫向(+ 為上游東側)
export const bridgeXZ = (s, l) => [BRIDGE.ux * s - BRIDGE.uz * l, BRIDGE.uz * s + BRIDGE.ux * l];
const FLAT = { x: -131, z: 24, L: 19, W: 9.4, y: 2.95 };
const onFlat = (x, z) => Math.abs(x - FLAT.x) < FLAT.L / 2 && Math.abs(z - FLAT.z) < FLAT.W / 2 - 0.35;

export class Nav {
  constructor(S, extra = []) {
    this.g = S.ground; const B = new Uint8Array(W * D), t0 = performance.now();
    for (let j = 0; j < D; j++) for (let i = 0; i < W; i++) { const x = X0 + (i + 0.5) * C, z = Z0 + (j + 0.5) * C; if (this.g.y(x, z) < 1.75) B[j * W + i] = 1; }
    const rect = (x, z, ry, w, d, v, pad = 0.15) => { const c = Math.cos(ry), s = Math.sin(ry), r = Math.hypot(w, d) / 2 + 1; for (let j = Math.max(0, (z - r - Z0) / C | 0); j < Math.min(D, (z + r - Z0) / C + 1); j++) for (let i = Math.max(0, (x - r - X0) / C | 0); i < Math.min(W, (x + r - X0) / C + 1); i++) { const dx = X0 + (i + 0.5) * C - x, dz = Z0 + (j + 0.5) * C - z; if (Math.abs(dx * c - dz * s) < w / 2 + pad && Math.abs(dx * s + dz * c) < d / 2 + pad) B[j * W + i] = v; } };
    // 橋面可走,欄杆外不可走;橋上的攤位在 solids 裡,最後才標
    const a = Math.atan2(-BRIDGE.uz, BRIDGE.ux); rect(0, 0, a, 38, 9.6, 1, 0); rect(0, 0, a, 38, 7.1, 0, 0); rect(FLAT.x, FLAT.z, 0, FLAT.L + 3, FLAT.W + 0.6, 1, 0); rect(FLAT.x, FLAT.z, 0, FLAT.L + 3, FLAT.W - 1.6, 0, 0);
    { const a = Math.atan2(-CB.uz, CB.ux); rect(CB.x, CB.z, a, CB.half * 2, CB.w * 2 + 1.2, 1, 0); rect(CB.x, CB.z, a, CB.half * 2 + 1.5, CB.w * 2 - 0.2, 0, 0); }
    for (const s of S.town.solids) rect(s.x, s.z, s.ry, s.w, s.d, 1); for (const [x, z, r] of extra) rect(x, z, 0, r * 2, r * 2, 1, 0);
    // 倒角距離轉換
    const F = this.f = new Float32Array(W * D), big = 12; for (let i = 0; i < W * D; i++) F[i] = B[i] ? 0 : big; for (let j = 1; j < D - 1; j++) for (let i = 1; i < W - 1; i++) { const k = j * W + i; if (F[k]) F[k] = Math.min(F[k], F[k - 1] + 1, F[k - W] + 1, F[k - W - 1] + 1.414, F[k - W + 1] + 1.414); } for (let j = D - 2; j > 0; j--) for (let i = W - 2; i > 0; i--) { const k = j * W + i; if (F[k]) F[k] = Math.min(F[k], F[k + 1] + 1, F[k + W] + 1, F[k + W + 1] + 1.414, F[k + W - 1] + 1.414); }
    for (let i = 0; i < W * D; i++) F[i] *= C; this.ms = performance.now() - t0;
  }
  // 圈起一塊不能走。回傳復原函式
  block(x, z, r) { const m = Math.ceil((r + 6.5) / C), ci = Math.round((x - X0) / C), cj = Math.round((z - Z0) / C), F = this.f, old = []; for (let j = Math.max(0, cj - m); j <= Math.min(D - 1, cj + m); j++) for (let i = Math.max(0, ci - m); i <= Math.min(W - 1, ci + m); i++) { const k = j * W + i, d = Math.max(0, Math.hypot(X0 + (i + 0.5) * C - x, Z0 + (j + 0.5) * C - z) - r); if (d < F[k]) { old.push(k, F[k]); F[k] = d; } } return () => { for (let i = 0; i < old.length; i += 2) F[old[i]] = old[i + 1]; }; }
  // 離最近障礙的公尺數(最多約 6)
  clear(x, z) { const u = (x - X0) / C - 0.5, v = (z - Z0) / C - 0.5; if (u < 0 || v < 0 || u >= W - 1 || v >= D - 1) return 3; const i = u | 0, j = v | 0, a = u - i, b = v - j, k = j * W + i, F = this.f; return (F[k] * (1 - a) + F[k + 1] * a) * (1 - b) + (F[k + W] * (1 - a) + F[k + W + 1] * a) * b; }
  // 腳下的高度
  y(x, z) { if (x > 196 && x < 215) { const dx = x - CB.x, dz = z - CB.z, t = dx * CB.ux + dz * CB.uz, u = -dx * CB.uz + dz * CB.ux; if (Math.abs(t) < CB.half && Math.abs(u) < CB.w + 0.2) return Math.max(CB.y + CB.rise * (1 - (t / CB.half) ** 2), this.g.y(x, z)); } const [s, l] = bridgeSL(x, z); if (Math.abs(l) < 4.2 && Math.abs(s) < 17.1) return Math.max(deckY(s) + 0.01, this.g.y(x, z)); if (onFlat(x, z)) { const t = 2 * (x - FLAT.x) / FLAT.L; return Math.max(FLAT.y + 0.05 + 0.35 * (1 - t * t), this.g.y(x, z)); } return this.g.y(x, z); }
}

export class Route {
  constructor(pts, w) { this.p = sampleLine(pts.map(p => [p[0], p[1], p[2] ?? w]), 1); this.L = this.p[this.p.length - 1][5]; }
  at(s, o = {}) { const P = this.p, n = P.length - 1; s = Math.max(0, Math.min(this.L, s)); let a = Math.min(n - 1, Math.floor(s / this.L * n)); while (a > 0 && P[a][5] > s) a--; while (a < n - 1 && P[a + 1][5] < s) a++; const p = P[a], q = P[a + 1], t = (s - p[5]) / Math.max(1e-6, q[5] - p[5]); o.x = p[0] + (q[0] - p[0]) * t; o.z = p[1] + (q[1] - p[1]) * t; o.w = p[2] + (q[2] - p[2]) * t; o.tx = p[3] + (q[3] - p[3]) * t; o.tz = p[4] + (q[4] - p[4]) * t; return o; }
  // 最接近 (x, z) 的里程
  near(x, z) { let b = 1e18, s = 0; for (const p of this.p) { const d = (p[0] - x) ** 2 + (p[1] - z) ** 2; if (d < b) { b = d; s = p[5]; } } return s; }
}

// 封閉的一圈,首尾平滑相接。at(u) 的 u 會自動繞回
export class Loop {
  constructor(pts, w) { const R = this.R = new Route([pts[pts.length - 1], ...pts, pts[0], pts[1]], w), near = (a, b) => { let d = 1e9, s = 0; for (const p of R.p) if (p[5] >= a && p[5] <= b) { const e = Math.hypot(p[0] - pts[0][0], p[1] - pts[0][1]); if (e < d) { d = e; s = p[5]; } } return s; }; this.s0 = near(0, R.L * 0.4); this.L = near(R.L * 0.55, R.L) - this.s0; }
  at(u, o) { return this.R.at(this.s0 + ((u % this.L) + this.L) % this.L, o); }
}

// 主幹道:城西 → 城門 → 平橋 → 橋頭廣場 → 虹橋 → 北岸街市 → 郊野
const R = ROADS.map(r => r.pts), b = s => bridgeXZ(s, 0);
export function buildRoutes() {
  const W = R[0].slice().reverse();   // 城西 → 橋頭
  return {
    // 車馬走的長線:城內 ↔ 河灣西街、城內 ↔ 城外南路、城內 ↔ 橋南大路、北岸街 ↔ 田間路
    cityNorth: new Route([...W.slice(0, 5), [-84, 27.6], [-75.5, 21], [-73, 6], ...R[2].slice(2)], 7), citySouth: new Route([...W.slice(0, 4), [-106, 26.5], [-99.5, 36], ...R[9].slice(1)], 7), cityPlaza: new Route([...W.slice(0, 8), [-30, 44], ...R[4].slice(1)], 7), streetField: new Route([[14, -19.5], [24, -22.5], [50, -23], [65, -24.6], [71.4, -35], [72, -50], [82, -90], [96, -160], [100, -240]], 5), river: new Route(RIVER, 30),
    main: new Route([...R[0].slice().reverse().map(p => [...p, 8]).slice(0, -1), [...b(-16.5), 6.4], [...b(-9), 5.6], [...b(0), 5.6], [...b(9), 5.6], [...b(16.5), 6.4], ...R[1].slice(1).map(p => [...p, p[0] > 112 ? 4.6 : 6.6])], 7),
    west: new Route(R[2], 5.4), cross: new Route(R[3], 6.2), south: new Route(R[4], 4), levee: new Route(R[10], 2), south2: new Route(R[9], 3.4), field1: new Route(R[5], 2.6), field2: new Route(R[7], 2.4), field3: new Route(R[6], 2.2),
  };
}
