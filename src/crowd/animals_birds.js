// 空中的鳥:燕子掠河、鴿群與麻雀群繞屋頂再落回屋脊、遠處的鳶,還有停在屋脊與樹上偶爾起飛的小鳥。
// 與 birds.js(整群在 GPU 上繞圈的遠鳥)可以並存:這裡管近看得到的、會停會飛的。
// 幾何在這裡用程式做(身體 + 兩節翅 + 尾 + 腳),拍翅、收翅、轉頭都在頂點著色器裡;路徑在 CPU 上算,每隻六個 vec4。
//   const birds = new Birds(S, { swallows: 14, kites: 2, flocks: [{ kind:'pigeon', n:22, center:[x,y,z], radius:26, roost:[[x,y,z,yaw],…] }], perches: [{ x, y, z, yaw, kind }] });
//   S.addTick((dt, t) => birds.update(dt, t));   birds.addPerches([…]);   birds.startle(x, z, r);   birds.onEvent = (名稱, x, y, z) => …
import * as THREE from 'three/webgpu';
import { attribute, storage, varying, vec4, float, uniform, wgslFn, positionGeometry, normalGeometry } from 'three/tsl';
import { lit, clipOf } from '../core/shade.js';
import { depthMaterial } from '../core/shadow.js';
import { wNoise3 } from '../core/frame.js';
import { RIVER, sampleLine, rng } from '../world/layout.js';

const V = (x = 0, y = 0, z = 0) => new THREE.Vector3(x, y, z), TAU = Math.PI * 2, clamp = (x, a = 0, b = 1) => Math.max(a, Math.min(b, x)), sm = (a, b, x) => { const t = clamp((x - a) / (b - a)); return t * t * (3 - 2 * t); }, lerp = (a, b, t) => a + (b - a) * t, ip = (x, X, Y) => { let i = 0; while (i < X.length - 2 && x > X[i + 1]) i++; return lerp(Y[i], Y[i + 1], clamp((x - X[i]) / (X[i + 1] - X[i]))); };
const C = h => { const c = new THREE.Color(h); return [c.r, c.g, c.b]; };

// ── 種類 ── 公尺。body:[z, y, 半寬, 半高];wing:翼根、腕距、半翼長、弦長與前緣(沿展長的站點);lie:停棲時身體仰角
const KIND = {
  swallow: { body: [[-.062, .002, .004, .004], [-.045, .001, .010, .009], [-.018, 0, .0155, .0145], [.012, .001, .0165, .0160], [.036, .004, .0135, .0135], [.050, .007, .0100, .0100]], head: [[0, .010, .057], [.0118, .0112, .0135]], beak: [.010, .0030], leg: .012, lie: 52, hip: [-.006, -.010],
    wing: { root: [.011, .007, .026], L1: .060, L: .160, dih: .10, ch: [.046, .040, .034, .026, .016, .003], le: [0, .010, .012, -.002, -.030, -.068], fold: .098 }, tail: { L: [.030, .085], w: .017, fork: 1 }, top: '#1b2438', low: '#cfc4b0', throat: '#7a3520', wingC: '#1d2536', hz: 7.5, amp: .72, v: 10, glide: .55, far: 190 },
  sparrow: { body: [[-.040, .002, .005, .005], [-.028, 0, .014, .013], [-.006, -.001, .0205, .0200], [.016, 0, .0200, .0195], [.032, .004, .0150, .0150]], head: [[0, .012, .042], [.0130, .0128, .0142]], beak: [.0095, .0042], leg: .017, lie: 38, hip: [-.004, -.014],
    wing: { root: [.014, .008, .018], L1: .044, L: .108, dih: .08, ch: [.046, .046, .044, .040, .030, .010], le: [0, .006, .006, 0, -.010, -.028], fold: .062 }, tail: { L: [.050, .052], w: .014, fork: 0 }, top: '#6e5238', low: '#a8977f', throat: '#2c2320', wingC: '#5d4632', hz: 14, amp: .80, v: 8, glide: .30, far: 110 },
  pigeon: { body: [[-.090, .004, .012, .010], [-.062, 0, .030, .026], [-.015, -.002, .046, .043], [.035, 0, .046, .046], [.072, .010, .034, .036], [.092, .020, .024, .026]], head: [[0, .034, .106], [.0185, .0195, .0225]], beak: [.017, .0050], leg: .040, lie: 24, hip: [-.008, -.030],
    wing: { root: [.032, .018, .048], L1: .125, L: .320, dih: .12, ch: [.118, .118, .112, .100, .074, .020], le: [0, .016, .018, .002, -.036, -.092], fold: .165 }, tail: { L: [.110, .108], w: .034, fork: 0 }, top: '#767b84', low: '#8b8e96', throat: '#3c5a52', wingC: '#a3a6ab', bars: 1, hz: 5.6, amp: .78, v: 12, glide: .35, far: 320 },
  magpie: { body: [[-.074, .004, .010, .010], [-.050, 0, .025, .023], [-.010, -.002, .037, .035], [.030, 0, .036, .035], [.060, .008, .026, .026]], head: [[0, .022, .080], [.0190, .0190, .0230]], beak: [.028, .0065], leg: .045, lie: 34, hip: [-.006, -.024],
    wing: { root: [.026, .014, .038], L1: .100, L: .260, dih: .10, ch: [.108, .110, .108, .102, .084, .034], le: [0, .010, .010, -.002, -.022, -.060], fold: .115 }, tail: { L: [.235, .120], w: .022, fork: 0 }, top: '#14171c', low: '#cfcabf', throat: '#101216', wingC: '#1a2430', white: 1, hz: 4.6, amp: .74, v: 9, glide: .45, far: 260 },
  kite: { body: [[-.170, .004, .022, .020], [-.110, 0, .052, .046], [-.030, -.002, .070, .064], [.060, 0, .064, .060], [.120, .012, .044, .042]], head: [[0, .022, .165], [.033, .032, .044]], beak: [.030, .011], leg: .05, lie: 50, hip: [-.02, -.05],
    wing: { root: [.045, .020, .085], L1: .300, L: .760, dih: .07, ch: [.210, .215, .205, .195, .175, .105], le: [0, .040, .048, .020, -.040, -.120], fold: .36, fingers: 1 }, tail: { L: [.235, .280], w: .055, fork: .35 }, top: '#4c3a2b', low: '#5d4936', throat: '#7a6854', wingC: '#46352a', under: '#8d7c66', hz: 2.2, amp: .46, v: 9, glide: 1, far: 900 },
};

// ── 幾何 ── 每點:飛行位置、停棲位置、兩組法線、(展長比例, 部位, 弦, 0)、顏色(開根號存)
function build(k, q) {
  const P = [], F = [], N = [], G = [], W = [], K = [], I = [], h = [0, k.hip[1], k.hip[0]], a = k.lie * Math.PI / 180, ca = Math.cos(a), sa = Math.sin(a), up = p => [p[0], (p[1] - h[1]) * ca + (p[2] - h[2]) * sa + k.leg, -(p[1] - h[1]) * sa + (p[2] - h[2]) * ca], dir = n => [n[0], n[1] * ca + n[2] * sa, -n[1] * sa + n[2] * ca], nm = n => { const l = Math.hypot(...n) || 1; return n.map(v => v / l); };
  const top = C(k.top), low = C(k.low), thr = C(k.throat), wc = C(k.wingC), mix = (A, B, t) => A.map((v, i) => v + (B[i] - v) * t);
  const v = (p, f, n, g, w, c, ao = 1) => { P.push(...p); F.push(...f); N.push(...nm(n)); G.push(...nm(g)); W.push(...w); K.push(...c.map(x => Math.sqrt(clamp(x))), ao); return P.length / 3 - 1; };
  const quad = (A, S, m, n, flip = false) => { for (let j = 0; j < m; j++) for (let i = 0; i < n; i++) { const p = A + j * S + i, t = flip ? [p, p + S, p + S + 1, p, p + S + 1, p + 1] : [p, p + 1, p + S + 1, p, p + S + 1, p + S]; I.push(...t); } };
  const seg = [9, 5][q], S = seg + 1;
  // 身體
  const bs = q ? k.body.filter((_, i) => i % 2 === 0 || i === k.body.length - 1) : k.body; let A = P.length / 3; bs.forEach(([z, y, rx, ry], j) => { const dz = (bs[Math.min(bs.length - 1, j + 1)][0] - bs[Math.max(0, j - 1)][0]) || 1, dr = (bs[Math.min(bs.length - 1, j + 1)][3] - bs[Math.max(0, j - 1)][3]) / dz; for (let i = 0; i <= seg; i++) { const t = i / seg * TAU, x = Math.sin(t), c = Math.cos(t), p = [x * rx, y + c * ry, z], n = [x, c, -dr]; const u = sm(-.25, .35, c + (k.white ? .25 * (z > .0 ? -1 : 1) : 0)); let col = mix(low, top, u); const zb = bs[bs.length - 1][0], zl = zb - bs[0][0]; if (z > zb - zl * .42 && c < .3) col = mix(col, thr, k.white ? 1 : .8 * sm(.4, -.3, c) * sm(zb - zl * .42, zb - zl * .12, z)); v(p, up(p), n, dir(n), [0, 0, 0, 0], col, .75 + .25 * sm(-1, .2, c)); } });
  const [hc, hr] = k.head, neck = up([0, hc[1] - hr[1] * .4, hc[2] - hr[2] * .5]), rel = p => [neck[0] + p[0] - hc[0], neck[1] + p[1] - hc[1] + hr[1] * .75, neck[2] + p[2] - hc[2] + hr[2] * .35];
  for (let i = 0; i <= seg; i++) { const t = i / seg * TAU, n = [Math.sin(t), Math.cos(t), .2], p = [n[0] * hr[0] * .82, hc[1] + n[1] * hr[1] * .82, hc[2] - hr[2] * .25]; v(p, rel(p), n, n, [0, 0, 0, 0], mix(thr, top, sm(-.1, .4, n[1]))); } quad(A, S, bs.length, seg, true);   // 頸:身體最後一圈收進頭裡
  // 頭與喙
  A = P.length / 3; const hm = [5, 3][q]; for (let j = 0; j <= hm; j++) { const b = (j / hm) * Math.PI; for (let i = 0; i <= seg; i++) { const t = i / seg * TAU, n = [Math.sin(b) * Math.sin(t), Math.sin(b) * Math.cos(t), Math.cos(b)], p = [hc[0] + n[0] * hr[0], hc[1] + n[1] * hr[1], hc[2] + n[2] * hr[2]]; let col = mix(n[2] > .1 && n[1] < .1 ? thr : k.white ? top : mix(low, top, .55), top, sm(-.1, .3, n[1])); if (q === 0 && j === 2 && Math.abs(Math.abs(n[0]) - .80) < .22 && n[1] > .05) col = [.004, .004, .004]; v(p, rel(p), n, n, [0, 2, 0, 0], col); } } quad(A, S, hm, seg, false);
  A = P.length / 3; const bk = [.045, .038, .03], b0 = hc[2] + hr[2] * .82, [bl, br] = k.beak, bn = q ? 3 : 5; for (let j = 0; j < 2; j++) for (let i = 0; i <= bn; i++) { const t = i / bn * TAU, r = br * (1 - j * .92), p = [Math.sin(t) * r, hc[1] - hr[1] * .12 - j * bl * (k.wing.fingers ? .5 : .12) + Math.cos(t) * r, b0 + j * bl], n = [Math.sin(t), Math.cos(t), .3]; v(p, rel(p), n, n, [0, 2, 0, 0], k.kindBeak ?? bk); } quad(A, bn + 1, 1, bn, true);
  // 翅:一片曲面,前緣厚(法線前傾)。停棲時收在身側、翅尖交在尾根上
  const w = k.wing, ns = [9, 3][q], nc = [3, 1][q], X6 = [0, .2, .4, .6, .8, 1]; for (const e of [1, -1]) for (const under of [0, 1]) { A = P.length / 3; for (let j = 0; j <= ns; j++) { const s = j / ns, ch = ip(s, X6, w.ch), le = ip(s, X6, w.le); for (let i = 0; i <= nc; i++) { const c = i / nc, fing = w.fingers && q === 0 && s > .78 && i === nc && j % 2 ? .55 : 1, p = [e * (w.root[0] + s * w.L), w.root[1] + .10 * ch * Math.sin(Math.min(1, c * 1.6) * 2.2) * (1 - s * .6) - under * .0015, w.root[2] + le - c * ch * fing], n = under ? [0, -1, 0] : [0, 1, .5 * (1 - c) - .25 * c];
    const t = s, hgt = (.95 - 1.55 * c) * ip(t, [0, .25, .6, 1], [.55, .62, .34, .05]) * k.body[2][3], z = w.root[2] + .012 * w.L / .16 * .5 - t * w.fold - c * .012, by = ip(-z, k.body.map(b => -b[0]).reverse(), k.body.map(b => b[1]).reverse()), bx = ip(-z, k.body.map(b => -b[0]).reverse(), k.body.map(b => b[2]).reverse()), py = by + hgt + t * k.body[2][3] * .55, f = [e * (bx * Math.sqrt(Math.max(.08, 1 - (hgt / (k.body[2][3] * 1.25)) ** 2)) * 1.10 + .012 * w.L - under * .001), py, z], g = [e, .35 + .5 * t, 0];
    let col = under ? (k.under ? C(k.under) : mix(wc, low, .45)) : mix(wc, top, .35 * (1 - c)); if (k.bars && !under && c > .45 && s < .7) col = mix(col, [.012, .013, .016], (i === nc || (q === 0 && i === 2 && s < .5)) ? .75 : 0); if (k.white && s < .40 && !under) col = mix(col, C('#cfcabf'), .95 * sm(.40, .22, s) * sm(.9, .5, c)); if (k.white && s > .55) col = mix(col, C('#c9c6bd'), .75 * sm(.2, .6, c)); if (k.under && under && s > .55 && s < .82) col = mix(col, [.55, .50, .42], .7); if (!under && c > .8 && !k.white) col = mix(col, [.01, .01, .012], .35);
    v(p, up(f), n, dir(g), [e * s, 1, c, under], col, under ? .85 : 1); } } quad(A, nc + 1, ns, nc, (e > 0) !== !!under); }
  // 尾
  const T = k.tail, z0 = k.body[0][0] + .012, nt = [6, 2][q]; for (const under of [0, 1]) { A = P.length / 3; for (let j = 0; j < 2; j++) for (let i = 0; i <= nt; i++) { const u = i / nt * 2 - 1, L = lerp(T.L[0], T.L[1], T.fork ? Math.abs(u) ** 1.6 : Math.abs(u)), x = u * T.w * (j ? 1.9 : .45), p = [x, k.body[0][1] - under * .001, z0 - j * L], f = [u * T.w * (j ? .75 : .42), p[1], p[2]], n = [u * .2, under ? -1 : 1, 0]; const col = under ? mix(wc, low, k.white ? 0 : .4) : mix(top, [.012, .012, .016], j * (k.bars ? .7 : .25)); v(p, up(f), n, dir(n), [0, 3, u, under], col); } quad(A, nt + 1, 1, nt, !!under); }
  // 腳:飛的時候縮在肚下
  if (q === 0) for (const e of [1, -1]) { const x = e * k.body[2][2] * .38, r = k.leg * .055 + .0006, col = C(k.bars ? '#8a3a30' : '#3a2c24'), hp = [x, h[1] + .004, h[2]]; for (const d of [[1, 0], [0, 1]]) { A = P.length / 3; for (let j = 0; j < 2; j++) for (const o of [-1, 1]) v(hp, [x + d[0] * o * r, j * (k.leg + .006), d[1] * o * r], [d[1], 0, d[0]], [d[1], 0, d[0]], [0, 4, 0, 0], col, .8); quad(A, 2, 1, 1); } A = P.length / 3; const t = k.leg * .55; for (const [dx, dz] of [[-.3, 1], [0, 1.15], [.3, 1], [0, -.7]]) { const B = P.length / 3; for (const [ax, az] of [[-r, 0], [r, 0], [dx * t, dz * t]]) v(hp, [x + ax, .0012, az], [0, 1, 0], [0, 1, 0], [0, 4, 0, 0], col, .8); I.push(B, B + 1, B + 2); } }
  const g = new THREE.BufferGeometry(), f32 = (A, n) => new THREE.BufferAttribute(new Float32Array(A), n); g.setAttribute('position', f32(P, 3)); g.setAttribute('normal', f32(N, 3)); g.setAttribute('bFold', f32(F, 3)); g.setAttribute('bFoldN', f32(G, 3)); g.setAttribute('bPart', f32(W, 4)); g.setAttribute('color', f32(K, 4)); g.setIndex(I); return { g, neck, tris: I.length / 3 };
}

// 區域變形。w:(展長比例, 部位, 弦, 下面);sh:翼根與腕距;s2:(半翼長, 上反角, 停棲頸高, 頸前後);a:(拍翅相位, 幅度, 收翅 0~1, 轉頭);hp:低頭;m:0 位置 1 法線
const wBird = wgslFn(/* wgsl */`
fn qBird(p: vec3f, pf: vec3f, w: vec4f, sh: vec4f, s2: vec4f, a: vec4f, hp: f32, m: f32) -> vec3f {
  var q = p; var f = pf; let part = w.y;
  if (part > 0.5 && part < 1.5) {
    let e = select(1.0, sign(w.x), abs(w.x) > 0.0001); let ax = abs(w.x) * s2.x; let up = cos(a.x); let t1 = s2.y + a.y * sin(a.x); let t2 = t1 + a.y * 0.62 * sin(a.x - 0.95) - 0.10 * (0.3 + a.y); let c1 = cos(t1); let n1 = sin(t1); let c2 = cos(t2); let n2 = sin(t2);
    if (m > 0.5) { let c = select(c2, c1, ax <= sh.w); let n = select(n2, n1, ax <= sh.w); q = vec3f(p.x * c - p.y * n * e, p.x * n * e + p.y * c, p.z - a.y * 0.3 * up); }
    else {
      let z = p.z - sh.z; let y = p.y - sh.y - z * a.y * 0.34 * up * abs(w.x); let bend = max(0.0, up) * a.y; var x2 = ax; var o = vec2f(0.0); var c = c1; var n = n1;
      if (ax > sh.w) { x2 = (ax - sh.w) * (1.0 - 0.22 * bend); o = vec2f(c1, n1) * sh.w; c = c2; n = n2; }
      q = vec3f(e * (sh.x + o.x + x2 * c - y * n), sh.y + o.y + x2 * n + y * c, p.z - max(0.0, ax - sh.w) * 0.35 * bend);
    }
  }
  if (part > 1.5 && part < 2.5) { let cy = cos(a.w); let sy = sin(a.w); let cp = cos(hp); let sp = sin(hp); var r = pf; if (m < 0.5) { r -= vec3f(0.0, s2.z, s2.w); } r = vec3f(r.x, r.y * cp - r.z * sp, r.y * sp + r.z * cp); r = vec3f(r.x * cy + r.z * sy, r.y, -r.x * sy + r.z * cy); if (m < 0.5) { r += vec3f(0.0, s2.z, s2.w); } f = r; }
  let k = smoothstep(0.0, 1.0, a.z); return mix(q, f, k);
}`);
const wQ = wgslFn(/* wgsl */`fn qBQ(q: vec4f, v: vec3f) -> vec3f { return v + 2.0 * cross(q.xyz, cross(q.xyz, v) + q.w * v); }`);
const wSurf = wgslFn(/* wgsl */`
fn qBirdSurf(c0: vec4f, tint: vec3f, w: vec4f, L: vec3f, sc: f32) -> vec4f {
  var c = c0.rgb * c0.rgb * tint; let n = qNoise3(L * vec3f(420.0, 420.0, 90.0) / sc); let b = qNoise3(L * 60.0 / sc); c *= 0.78 + 0.30 * n + 0.16 * b;
  if (w.y > 0.5 && w.y < 1.5) { let s = fract(abs(w.x) * 13.0); c *= 1.0 - 0.22 * smoothstep(0.30, 0.95, w.z) * smoothstep(0.75, 0.98, s); }
  return vec4f(c, select(0.05, 0.42, (w.y > 0.5 && w.y < 1.5) || (w.y > 2.5 && w.y < 3.5)));
}`, [wNoise3]);

// ── 路徑:三次 Hermite,每點帶時間與速度 ──
class Path {
  constructor(t, p, v) { this.t = t; this.p = p; this.v = v; }
  get end() { return this.t[this.t.length - 1]; }
  at(t, P, D, A) { const T = this.t; let i = 0; while (i < T.length - 2 && t > T[i + 1]) i++; const h = T[i + 1] - T[i], s = clamp((t - T[i]) / h), a = this.p[i], b = this.p[i + 1], m = this.v[i], n = this.v[i + 1], s2 = s * s, s3 = s2 * s; for (const c of ['x', 'y', 'z']) { P[c] = (2 * s3 - 3 * s2 + 1) * a[c] + (s3 - 2 * s2 + s) * h * m[c] + (-2 * s3 + 3 * s2) * b[c] + (s3 - s2) * h * n[c]; D[c] = ((6 * s2 - 6 * s) * (a[c] - b[c]) / h + (3 * s2 - 4 * s + 1) * m[c] + (3 * s2 - 2 * s) * n[c]); A[c] = ((12 * s - 6) * (a[c] - b[c]) / (h * h) + ((6 * s - 4) * m[c] + (6 * s - 2) * n[c]) / h); } return i; }
  // 經過一串點,中間速度取兩側方向,時間由距離與速率定
  static through(t0, pts, v0, v1, speed) { const n = pts.length, t = [t0], v = []; for (let i = 1; i < n; i++) t.push(t[i - 1] + Math.max(0.35, pts[i].distanceTo(pts[i - 1]) * 1.06 / (typeof speed === 'function' ? speed((i - 0.5) / (n - 1)) : speed))); for (let i = 0; i < n; i++) v.push(i === 0 ? v0.clone() : i === n - 1 ? v1.clone() : pts[i + 1].clone().sub(pts[i - 1]).divideScalar(t[i + 1] - t[i - 1])); return new Path(t, pts, v); }
}

const M6 = 24, _p = V(), _d = V(), _a = V(), _x = V(), _y = V(), _z = V(), _m = new THREE.Matrix4(), _q = new THREE.Quaternion(), _q2 = new THREE.Quaternion(), Zp = V(0, 0, 1);

export class Birds {
  constructor(S, { swallows = 14, kites = 2, flocks = [], perches = [], river = RIVER, kiteAt = [[70, 62, -110, 46], [-60, 74, 90, 58]], seed = 77, capacity = {} } = {}) {
    this.S = S; this.r = rng(seed); this.t = 0; this.birds = []; this.perches = []; this.flocks = []; this.onEvent = null; this.kinds = {}; this.cap = { swallow: 40, sparrow: 120, pigeon: 80, magpie: 24, kite: 6, ...capacity }; this.fr = new THREE.Frustum(); this.last = V();
    this.river = sampleLine(river, 2).filter(p => p[1] > -150 && p[1] < 70);
    for (let i = 0; i < swallows; i++) this.#swallow(i); for (let i = 0; i < kites; i++) this.#kite(kiteAt[i % kiteAt.length], i); for (const f of flocks) this.addFlock(f); this.addPerches(perches);
  }

  // ── 對外 ──
  // 繞圈的一群:center 圈心、radius、n;roost 停棲點 [[x,y,z,yaw]…](給了就會落下再飛),home 起始就停著
  addFlock({ kind = 'pigeon', n = 20, center, radius = 26, height = 5, roost = null, home = !!roost, stay = [35, 80], fly = [35, 70] }) {
    const r = this.r, f = { kind, c: V(...center), R: radius, H: height, w: KIND[kind].v * (0.92 + 0.16 * r()) / radius, dir: r() < 0.5 ? 1 : -1, ph: [r() * TAU, r() * TAU, r() * TAU, r() * TAU], roost: roost?.map(p => ({ x: p[0], y: p[1], z: p[2], yaw: p[3] ?? r() * TAU, used: false })) ?? null, stay, fly, b: [], up: !home, next: 0, center: V(...center) };
    f.next = (home ? stay[0] : fly[0]) * (0.3 + r()); for (let i = 0; i < n; i++) { const b = this.#add(kind, { flock: f, lag: r() * 0.55, off: [(r() + r() - 1) * radius * 0.16, (r() - 0.5) * radius * 0.10, (r() + r() - 1) * radius * 0.16], n1: r() * 9 }); f.b.push(b); if (home) this.#sit(b, this.#free(f)); else b.mode = 'flock'; } this.flocks.push(f); return f;
  }
  // 停棲點:給位置,每點放一隻(kind 預設麻雀;kind:null 只當備用落點)
  addPerches(list) { for (const p of list) { const q = { yaw: this.r() * TAU, ...p, used: false }; this.perches.push(q); if (p.kind !== null) { const b = this.#add(p.kind ?? 'sparrow', { solo: true, tame: p.tame }); this.#sit(b, q); } } return this; }
  // 有人、車、船靠近,或一聲響:半徑內停著的全飛
  startle(x, z, radius = 6, y = null) { for (const b of this.birds) if (b.mode === 'sit' && Math.hypot(b.p.x - x, b.p.z - z) < radius && (y === null || Math.abs(b.p.y - y) < radius)) this.#leave(b, 0.05 + this.r() * 0.35); for (const f of this.flocks) if (!f.up && f.b.some(b => Math.hypot(b.p.x - x, b.p.z - z) < radius)) f.next = 0; }

  // ── 個體 ──
  #add(kind, o) {
    const K = this.kinds[kind] ??= this.#kind(kind); if (K.n >= this.cap[kind]) throw new Error(kind + ' 超過容量'); const r = this.r, i = K.n++, v = 0.86 + 0.28 * r(), b = { K, k: K.k, i, p: V(), v: V(0, 0, 1), q: new THREE.Quaternion(), mode: 'none', ph: r() * TAU, amp: 0, fold: 0, yaw: 0, pit: 0, tyaw: 0, tpit: 0, look: r() * 3, scale: 0.94 + 0.12 * r(), bank: 0, fresh: 2, hop: 0, s: r() * 100, ...o }; const pale = kind === 'pigeon' && r() < 0.22 ? [2.1, 1.9, 1.75] : [v * (1 + (r() - 0.5) * 0.1), v, v]; K.data.set([...pale, 0], i * M6 + 12); this.birds.push(b); return b;
  }
  #kind(kind) { const k = KIND[kind], cap = this.cap[kind], data = new Float32Array(cap * M6), g = [0, 1].map(q => build(k, q)); return { kind, k, cap, n: 0, data, g, neck: g[0].neck, parts: null }; }
  #mesh(K) {
    const S = this.S, k = K.k, w = k.wing, st = (K.buf = new THREE.StorageBufferAttribute(K.data, 4)), D = storage(st, 'vec4', K.cap * 6).toReadOnly(), id = attribute('iId', 'uint').mul(6), E = n => D.element(id.add(n)), sh = uniform(new THREE.Vector4(...w.root, w.L1)), s2 = uniform(new THREE.Vector4(w.L, w.dih, K.neck[1], K.neck[2]));
    const f = attribute('bFold', 'vec3'), fn = attribute('bFoldN', 'vec3'), pt = attribute('bPart', 'vec4'), A = E(2), T = E(3), P = E(4), Q1 = E(5), loc = wBird({ p: positionGeometry, pf: f, w: pt, sh, s2, a: A, hp: T.w, m: float(0) }), old = wBird({ p: positionGeometry, pf: f, w: pt, sh, s2, a: vec4(P.w, A.yzw), hp: T.w, m: float(0) }), nl = wBird({ p: normalGeometry, pf: fn, w: pt, sh, s2, a: A, hp: T.w, m: float(1) });
    const wp = E(0).xyz.add(wQ({ q: E(1), v: loc.mul(E(0).w) })), pv = P.xyz.add(wQ({ q: Q1, v: old.mul(E(0).w) })), wn = wQ({ q: E(1), v: nl }), m = new THREE.NodeMaterial(); m.name = 'bird-' + K.kind; m.lights = m.fog = false; m.vertexNode = clipOf(wp);
    const s = wSurf({ c0: varying(attribute('color', 'vec4')), tint: varying(T.xyz), w: varying(pt), L: varying(positionGeometry), sc: float(w.L / 0.16) }).toVar(); m.fragmentNode = lit({ wp, prev: pv, burn: false, albedo: s.xyz, normal: varying(wn), rough: float(0.62), ao: varying(attribute('color', 'vec4').w), trans: s.w }); const dm = depthMaterial(clipOf(wp), { side: THREE.DoubleSide });
    const mk = (geo, mat, sc) => { const g = new THREE.InstancedBufferGeometry(); for (const a in geo.attributes) g.setAttribute(a, geo.attributes[a]); g.setIndex(geo.index); const ids = new THREE.InstancedBufferAttribute(new Uint32Array(K.cap), 1); ids.setUsage(THREE.DynamicDrawUsage); g.setAttribute('iId', ids); g.instanceCount = 0; const o = new THREE.Mesh(g, mat); o.frustumCulled = false; o.matrixAutoUpdate = false; o.visible = false; sc.add(o); return { o, g, ids, c: 0 }; };
    K.parts = K.g.map(g => mk(g.g, m, S.scene)); K.cast = mk(K.g[1].g, dm, S.casters);
  }

  // ── 停棲 ──
  #free(f = null, not = null) { const L = f?.roost ?? this.perches, F = L.filter(p => !p.used && p !== not); return F.length ? F[Math.floor(this.r() * F.length)] : not ?? L[Math.floor(this.r() * L.length)]; }
  #sit(b, p) { b.mode = 'sit'; b.at = p; p.used = true; b.p.set(p.x, p.y, p.z); b.v.set(0, 0, 0); b.fold = 1; b.amp = 0; b.bank = 0; b.hd = p.yaw ?? b.hd ?? 0; b.leave = this.t + (b.flock ? 1e9 : 14 + this.r() * 90); }
  #leave(b, wait = 0) { b.leave = Math.min(b.leave ?? 1e9, this.t + wait); }
  #event(name, p) { this.onEvent?.(name, p.x, p.y, p.z); }
  // 起飛繞一圈再落回來(或落到別的空位)
  #tour(b) {
    const r = this.r, k = b.k, a = b.at, to = r() < 0.55 ? a : this.#free(null, a), R = 7 + r() * 13, h = 3 + r() * 6, e = r() < 0.5 ? 1 : -1, o = r() * TAU, H = k.leg - k.hip[1], P0 = V(a.x, a.y + H, a.z), P1 = V(to.x, to.y + H, to.z), pts = [P0]; for (let i = 1; i <= 4; i++) { const w = o + e * i / 5 * TAU, c = lerp(a.x, to.x, i / 5), d = lerp(a.z, to.z, i / 5); pts.push(V(c + Math.cos(w) * R - Math.cos(o) * R, Math.max(a.y, to.y) + H + h * (0.7 + 0.5 * Math.sin(i * 1.3 + o)), d + Math.sin(w) * R - Math.sin(o) * R)); }
    const ap = P1.clone().sub(pts[4]).setY(0).normalize(); pts.push(P1.clone().addScaledVector(ap, -1.1).add(V(0, 0.30, 0)), P1); a.used = false; to.used = true; const up = pts[1].clone().sub(P0).setY(0).normalize().multiplyScalar(2.2).add(V(0, 2.6, 0)); this.#fly(b, Path.through(this.t, pts, up, ap.clone().multiplyScalar(0.9).add(V(0, -0.35, 0)), u => k.v * (0.62 + 0.38 * Math.sin(u * Math.PI)) * (u > 0.9 ? 0.45 : 1)), () => { b.hd = Math.atan2(ap.x, ap.z); this.#sit(b, { ...to, yaw: undefined }); b.at = to; to.used = true; }); this.#event('takeoff', b.p);
  }
  #fly(b, path, done) { b.mode = 'path'; b.path = path; b.done = done; b.t0 = this.t; }

  // ── 鴿群、雀群 ──
  #flockPos(b, t, out) { const f = b.flock, w = f.w * f.dir, p = f.ph, u = t - b.lag, x = f.c.x + f.R * (0.86 * Math.cos(w * u + p[0]) + 0.30 * Math.cos(w * 2.3 * u + p[1])), z = f.c.z + f.R * (0.70 * Math.sin(w * u + p[0]) + 0.26 * Math.sin(w * 1.7 * u + p[2])), y = f.c.y + f.H * (0.6 * Math.sin(w * 0.61 * u + p[3]) + 0.4 * Math.sin(w * 1.9 * u + p[1])), n = b.n1; return out.set(x + b.off[0] * (1 + 0.45 * Math.sin(u * 0.51 + n)) + 0.5 * Math.sin(u * 1.3 + n * 3), y + b.off[1] * (1 + 0.5 * Math.sin(u * 0.43 + n * 2)) + 0.25 * Math.sin(u * 1.7 + n), z + b.off[2] * (1 + 0.45 * Math.cos(u * 0.47 + n * 4)) + 0.5 * Math.cos(u * 1.1 + n * 2)); }
  #flock(f) {
    const r = this.r, t = this.t; if (!f.roost) { f.up = true; return; } if (t < f.next) return; f.up = !f.up; const [a, b] = f.up ? f.fly : f.stay; f.next = t + a + (b - a) * r();
    if (f.up) { this.#event('flock', f.b[0].p); for (const o of f.b) { const go = r() * 0.7, T = t + go + 3.4 + r() * 1.2, e = this.#flockPos(o, T, V()), e2 = this.#flockPos(o, T + 0.05, V()), H = o.k.leg - o.k.hip[1], P0 = V(o.p.x, o.p.y + H, o.p.z), out = e.clone().sub(P0).setY(0).normalize(); if (o.at) o.at.used = false; const m = P0.clone().addScaledVector(out, 3 + r() * 2).add(V(0, 3 + r() * 2, 0)), sp = e2.sub(e).multiplyScalar(20); o.wait = t + go; this.#fly(o, new Path([t + go, t + go + 0.95, T], [P0, m, e], [out.clone().multiplyScalar(2.5).add(V(0, 3.2, 0)), out.clone().multiplyScalar(6.5).add(V(0, 2.6, 0)), sp]), () => { o.mode = 'flock'; }); } }
    else for (const o of f.b) { const p = this.#free(f), go = r() * 1.6, H = o.k.leg - o.k.hip[1], T0 = t + go, s = this.#flockPos(o, T0, V()), s2 = this.#flockPos(o, T0 + 0.05, V()), P1 = V(p.x, p.y + H, p.z); p.used = true; const ap = P1.clone().sub(s).setY(0); const d = ap.length(); ap.normalize(); const n = P1.clone().addScaledVector(ap, -1.6).add(V(0, 0.5, 0)), T = d * 1.15 / (o.k.v * 0.72); o.hold = T0; this.#fly(o, new Path([T0, T0 + Math.max(1.2, T), T0 + Math.max(1.2, T) + 0.75], [s, n, P1], [s2.sub(s).multiplyScalar(20), ap.clone().multiplyScalar(3.6).add(V(0, -0.8, 0)), ap.clone().multiplyScalar(0.8).add(V(0, -0.4, 0))]), () => { this.#sit(o, p); o.hd = Math.atan2(ap.x, ap.z) + (r() - 0.5) * 1.2; }); }
  }

  // ── 燕子:沿河的走廊挑下一個點,貼水、拉高、折返 ──
  #way(b) { const r = this.r, R = this.river, step = Math.round((9 + r() * 13) / 2) * b.sd; b.s0 += step; if (b.s0 < 4 || b.s0 > R.length - 5) { b.sd *= -1; b.s0 = clamp(b.s0, 4, R.length - 5); } if (r() < 0.14) b.sd *= -1; const q = R[Math.round(b.s0)], w = q[2] / 2, near = Math.hypot(q[0], q[1]) < 24, d = (r() * 2 - 1) * (near ? 5.5 : w - 3.5), low = r() < 0.55, y = near ? 0.6 + r() * 2.4 : low ? 0.35 + r() * 0.8 : r() < 0.8 ? 1.6 + r() * 3.4 : 9 + r() * 7; return V(q[0] - q[4] * d, y, q[1] + q[3] * d); }
  #swallow(i) { const r = this.r, b = this.#add('swallow', { s0: 0, sd: r() < 0.5 ? 1 : -1 }); b.s0 = Math.floor((0.12 + 0.76 * r()) * this.river.length); b.mode = 'swallow'; b.w = [this.#way(b), this.#way(b), this.#way(b), this.#way(b)]; b.wt = [0, 0]; b.t0 = 0; this.#leg(b, 0); b.p.copy(b.w[1]); }
  #leg(b, t) { const [p0, p1, p2, p3] = b.w, L = p1.distanceTo(p2), sp = b.k.v * (0.85 + 0.3 * this.r()), T = Math.max(0.7, L * 1.05 / sp), m = p => p.multiplyScalar(0.5 / T * 0.95); b.path = new Path([t, t + T], [p1, p2], [b.vEnd ?? m(p2.clone().sub(p0)), m(p3.clone().sub(p1))]); b.vEnd = b.path.v[1].clone(); }
  #kite([x, y, z, R], i) { const b = this.#add('kite', { c: V(x, y, z), R, w: (i % 2 ? -1 : 1) * 8.5 / R, o: this.r() * TAU }); b.mode = 'kite'; }

  // ── 每幀 ──
  update(dt, time) {
    const S = this.S, t = (this.t += dt), cam = S.camera, r = this.r, hour = S.day?.hour ?? 10, light = sm(5.0, 6.0, hour) * sm(19.2, 18.4, hour), D = 9.81; if (!(dt > 0)) dt = 1e-3; for (const f of this.flocks) { if (light < 0.3 && f.up && f.roost) f.next = 0; else if (light < 0.3) f.next = Math.max(f.next, t + 5); this.#flock(f); }
    for (const b of this.birds) {
      const K = b.K, k = b.k, o = b.i * M6, B = K.data; B[o + 16] = b.p.x; B[o + 17] = b.p.y; B[o + 18] = b.p.z; B[o + 19] = b.ph; B[o + 20] = b.q.x; B[o + 21] = b.q.y; B[o + 22] = b.q.z; B[o + 23] = b.q.w;
      let fold = 0, amp = 0, flare = 0, show = 1; _a.set(0, 0, 0);
      if (b.mode === 'sit') {
        // 停著:轉頭、低頭、抖尾、小跳
        fold = 1; b.look -= dt; if (b.look < 0) { b.look = 0.25 + r() * r() * 3.2; const w = r(); b.tyaw = w < 0.75 ? (r() - 0.5) * 2.4 : b.tyaw; b.tpit = r() < 0.18 ? 0.9 : (r() - 0.5) * 0.4; if (r() < 0.10 && k.leg < 0.03) { b.hop = 1; b.hd += (r() - 0.5) * 1.6; } } const s = 1 - Math.exp(-dt * 22); b.yaw += (b.tyaw - b.yaw) * s; b.pit += (b.tpit - b.pit) * s; b.hop = Math.max(0, b.hop - dt * 6); const j = Math.sin(b.hop * Math.PI) * k.leg * 1.2; b.p.set(b.at.x, b.at.y + j, b.at.z); b.q.setFromAxisAngle(_y.set(0, 1, 0), b.hd ?? 0); b.v.set(0, 0, 0);
        const cd = Math.hypot(cam.position.x - b.p.x, cam.position.y - b.p.y, cam.position.z - b.p.z); if (!b.flock && light > 0.3 && (t > b.leave || (cd < 1.6 && !b.tame))) { this.#tour(b); fold = 1; }
      } else {
        const f0 = b.mode; if (b.mode === 'flock') { this.#flockPos(b, t, _p); this.#flockPos(b, t - 0.04, _x); this.#flockPos(b, t - 0.08, _y); _d.copy(_p).sub(_x).multiplyScalar(25); _a.copy(_y).sub(_x).sub(_x).add(_p).multiplyScalar(625); }
        else if (b.mode === 'kite') { const w = b.w, u = t * w + b.o, c = b.c, dx = 14 * Math.sin(t * 0.021 + b.o), dz = 14 * Math.cos(t * 0.017 + b.o); _p.set(c.x + dx + b.R * Math.cos(u), c.y + 5 * Math.sin(t * 0.05 + b.o), c.z + dz + b.R * 0.8 * Math.sin(u)); _d.set(-b.R * w * Math.sin(u), 0.25 * Math.cos(t * 0.05 + b.o), b.R * 0.8 * w * Math.cos(u)); _a.set(-b.R * w * w * Math.cos(u), 0, -b.R * 0.8 * w * w * Math.sin(u)); show = sm(0.1, 0.4, light); }
        else if (b.mode === 'swallow') { if (t >= b.path.end) { b.w.shift(); b.w.push(this.#way(b)); this.#leg(b, b.path.end > t - 1 ? b.path.end : t); } b.path.at(t, _p, _d, _a); show = light; }
        else { const hold = t < b.path.t[0]; if (hold && b.hold) { this.#flockPos(b, t, _p); this.#flockPos(b, t - 0.04, _x); _d.copy(_p).sub(_x).multiplyScalar(25); _a.set(0, 0, 0); } else { b.path.at(t, _p, _d, _a); const e = b.path.end - t, s = t - b.path.t[0]; const land = b.path.p[b.path.p.length - 1], sit = b.done && (b.solo || b.hold); if (sit) { flare = sm(0.9, 0.35, e); fold = sm(0.16, 0.0, e); } if (!b.hold) fold = Math.max(fold, sm(0.22, 0.04, s)); if (hold) fold = 1; _p.y -= (k.leg - k.hip[1]) * fold; } }
        const sp = _d.length(); if (sp > 0.05) { _z.copy(_d).divideScalar(sp); if (Math.abs(_z.y) > 0.9) { _z.y = 0.9 * Math.sign(_z.y); _z.normalize(); } } else _z.set(Math.sin(b.hd ?? 0), 0, Math.cos(b.hd ?? 0));
        if (fold > 0.5 || flare > 0) { const h = Math.atan2(_z.x, _z.z); b.hd = fold > 0.95 && b.mode === 'path' && t - b.path.t[0] < 0.05 ? b.hd ?? h : h; const y = _z.y * (1 - Math.max(fold, flare * 0.6)); _z.set(Math.sin(b.hd), y, Math.cos(b.hd)).normalize(); }
        _x.set(0, 1, 0).cross(_z).normalize(); _y.copy(_z).cross(_x); const side = _a.dot(_x), tb = -clamp(Math.atan2(side, D) * 1.05, -1.25, 1.25) * (1 - Math.max(fold, flare)); b.bank += (tb - b.bank) * (1 - Math.exp(-dt * 9)); _q.setFromRotationMatrix(_m.makeBasis(_x, _y, _z)); _q2.setFromAxisAngle(Zp, b.bank); _q.multiply(_q2); if (flare > 0) _q.multiply(_q2.setFromAxisAngle(_x.set(1, 0, 0), -flare * (1 - fold) * 0.85)); const kq = b.fresh > 0 ? 1 : 1 - Math.exp(-dt * 16); b.q.slerp(_q, kq); b.p.copy(_p); b.v.copy(_d);
        // 拍翅:爬升、起降用力拍;平飛時一陣拍一陣滑
        const climb = _d.y / Math.max(1, sp), g = 0.5 + 0.5 * Math.sin(t * (k.glide >= 1 ? 0.35 : 1.7) + b.s * 3) + 0.35 * Math.sin(t * 2.9 + b.s); amp = k.amp * clamp(lerp(1, sm(0.35, 0.75, g), k.glide) + climb * 3.2 + flare * 1.2 + (b.mode === 'path' ? 0.5 : 0), k.glide >= 1 ? 0.03 : 0.07, 1.25); if (b.mode === 'kite') amp = k.amp * (0.03 + 0.9 * sm(0.86, 0.97, 0.5 + 0.5 * Math.sin(t * 0.23 + b.s))); b.yaw += (0 - b.yaw) * 0.2; b.pit += (0 - b.pit) * 0.2;
        if (b.mode === 'path' && t >= b.path.end) { const d = b.done; b.done = null; b.hold = 0; d?.(); fold = b.mode === 'sit' ? 1 : fold; }
      }
      b.amp += (amp * (1 - fold) - b.amp) * (1 - Math.exp(-dt * 10)); b.fold = fold; b.ph = (b.ph + dt * TAU * k.hz * (0.82 + 0.18 * clamp(b.amp / k.amp)) * (fold < 1 ? 1 : 0)) % (TAU * 64); b.show = show;
      B[o] = b.p.x; B[o + 1] = b.p.y; B[o + 2] = b.p.z; B[o + 3] = b.scale * show; B[o + 4] = b.q.x; B[o + 5] = b.q.y; B[o + 6] = b.q.z; B[o + 7] = b.q.w; B[o + 8] = b.ph; B[o + 9] = b.amp; B[o + 10] = fold; B[o + 11] = b.yaw * fold; B[o + 15] = b.pit * fold; if (b.fresh > 0) { b.fresh--; B.copyWithin(o + 16, o, o + 3); B[o + 19] = b.ph; B.copyWithin(o + 20, o + 4, o + 8); }
    }
    this.#cull(cam);
  }
  #cull(cam) {
    this.fr.setFromProjectionMatrix(_m.multiplyMatrices(cam.projectionMatrix, cam.matrixWorldInverse), THREE.WebGPUCoordinateSystem, true); const pl = this.fr.planes, c = cam.position, zoom = Math.tan(cam.fov * Math.PI / 360) / Math.tan(38 * Math.PI / 360); for (const n in this.kinds) { const K = this.kinds[n]; if (!K.parts) this.#mesh(K); K.parts[0].c = K.parts[1].c = K.cast.c = 0; }
    for (const b of this.birds) { if (b.show < 0.02) continue; const K = b.K, R = b.k.wing.L * 1.3, d = Math.hypot(b.p.x - c.x, b.p.y - c.y, b.p.z - c.z) * zoom; if (d > b.k.far) continue; if (d < 60) K.cast.ids.array[K.cast.c++] = b.i; let vis = true; for (let q = 0; q < 6; q++) if (pl[q].normal.x * b.p.x + pl[q].normal.y * b.p.y + pl[q].normal.z * b.p.z + pl[q].constant < -R) { vis = false; break; } if (vis) { const p = K.parts[d < b.k.wing.L * 75 ? 0 : 1]; p.ids.array[p.c++] = b.i; } }
    for (const n in this.kinds) { const K = this.kinds[n]; for (const s of [...K.parts, K.cast]) { s.o.visible = s.c > 0; s.g.instanceCount = s.c; if (s.c) s.ids.needsUpdate = true; } K.buf.needsUpdate = true; }
  }
  get stats() { return Object.fromEntries(Object.values(this.kinds).map(K => [K.kind, { n: K.n, tris: K.g.map(g => g.tris) }])); }
}
