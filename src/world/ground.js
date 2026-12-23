// 地形:依平面圖算出高度圖與地表權重,再切成可視錐剔除的網格。
import * as THREE from 'three/webgpu';
import { varying, vec2, vec3, vec4, float, texture, sampler, wgslFn, positionGeometry } from 'three/tsl';
import { MAP, STREET, RIVER, CREEK, MOAT, ROADS, PLAZAS, BRIDGE, WALL, FIELDS, deckY, sampleLine, lineDist, smooth, mix, noise2, fbm, farBank } from './layout.js';
import { lit, clipOf, scarTex } from '../core/shade.js';
import { depthMaterial } from '../core/shadow.js';
import { mats, wLayerC, wLayerN, LAYER } from '../core/materials.js';
import { wFbm2, uCamPos } from '../core/frame.js';

const W = 2048, D = 1280, CS = 4, CW = W / CS, CD = D / CS;   // 0.3125 m 一格;距離場用 1.25 m
const sx = MAP.w / W, sz = MAP.d / D;

export function buildGroundMaps() {
  const cw = CW + 1, cd = CD + 1, N = cw * cd;
  const F = Object.fromEntries(['river', 'creek', 'moat', 'road', 'path', 'tx', 'tz', 'lat', 'wallD', 'plaza', 'field', 'fu', 'fk'].map(k => [k, new Float32Array(N)]));
  const riv = sampleLine(RIVER, 2.5), crk = sampleLine(CREEK, 3), mo = sampleLine(MOAT, 6), wl = sampleLine(WALL.pts.map(p => [...p, 0]), 6);
  const roads = ROADS.map(r => ({ ...r, line: sampleLine(r.pts.map(p => [p[0], p[1], r.w]), 3), bb: r.pts.reduce((b, p) => [Math.min(b[0], p[0] - 22), Math.min(b[1], p[1] - 22), Math.max(b[2], p[0] + 22), Math.max(b[3], p[1] + 22)], [1e9, 1e9, -1e9, -1e9]) }));
  for (let j = 0; j < cd; j++) for (let i = 0; i < cw; i++) {
    const k = j * cw + i, x = MAP.x0 + i * CS * sx, z = MAP.z0 + j * CS * sz;
    F.river[k] = lineDist(riv, x, z)[0]; F.creek[k] = x > 90 ? lineDist(crk, x, z)[0] : 60; F.moat[k] = x < -60 ? lineDist(mo, x, z)[0] : 60;
    F.wallD[k] = x < -90 ? lineDist(wl, x, z)[2] : 60;
    let rd = 30, pd = 30, best = 1e9, tx = 1, tz = 0, lat = 0;
    for (const r of roads) {
      if (x < r.bb[0] || z < r.bb[1] || x > r.bb[2] || z > r.bb[3]) continue;
      const q = lineDist(r.line, x, z); if (r.kind === 'path') pd = Math.min(pd, q[0]); else rd = Math.min(rd, q[0]);
      if (q[0] < best) { best = q[0]; lat = q[2]; const i2 = Math.min(r.line.length - 1, Math.round(q[1] / 3)); tx = r.line[i2][3]; tz = r.line[i2][4]; }
    }
    F.road[k] = rd; F.path[k] = pd; F.tx[k] = tx; F.tz[k] = tz; F.lat[k] = Math.max(-8, Math.min(8, lat));
    let pl = 30; for (const [px, pz, rx, rz, a] of PLAZAS) { const dx = x - px, dz = z - pz, c = Math.cos(a), s = Math.sin(a), u = (dx * c + dz * s) / rx, v = (-dx * s + dz * c) / rz; pl = Math.min(pl, (Math.hypot(u, v) - 1) * Math.min(rx, rz)); }
    F.plaza[k] = pl;
    let fw = 0, fu = 0, fk = 0; for (const [fx, fz, w, d, a, kind] of FIELDS) { const dx = x - fx, dz = z - fz, c = Math.cos(a), s = Math.sin(a), u = dx * c + dz * s, v = -dx * s + dz * c, e = Math.min(w / 2 - Math.abs(u), d / 2 - Math.abs(v)); if (e > -2) { const q = smooth(-0.5, 1.2, e); if (q > fw) { fw = q; fu = kind === 1 ? u : v; fk = kind; } } }
    F.field[k] = fw; F.fu[k] = fu; F.fk[k] = fk;
  }
  const H = new Float32Array(W * D), splat = new Uint8Array(W * D * 4), aux = new Uint8Array(W * D * 4), mist = new Uint8Array(CW * CD);
  const B = BRIDGE;
  for (let j = 0; j < D; j++) {
    const z = MAP.z0 + (j + 0.5) * sz, cj = Math.min(CD - 1, (j + 0.5) / CS | 0), fy = (j + 0.5) / CS - cj;
    for (let i = 0; i < W; i++) {
      const x = MAP.x0 + (i + 0.5) * sx, ci = Math.min(CW - 1, (i + 0.5) / CS | 0), fx = (i + 0.5) / CS - ci, k = cj * cw + ci;
      const w0 = (1 - fx) * (1 - fy), w1 = fx * (1 - fy), w2 = (1 - fx) * fy, w3 = fx * fy;
      const G = a => a[k] * w0 + a[k + 1] * w1 + a[k + cw] * w2 + a[k + cw + 1] * w3;
      const n1 = fbm(x * 0.11 + 7, z * 0.11, 3), n2 = noise2(x * 0.9, z * 0.9), n3 = noise2(x * 2.7 + 9, z * 2.7);
      const dr = G(F.river), dc = G(F.creek), dm = G(F.moat), rd = G(F.road), pd = G(F.path), pl = G(F.plaza), wd = G(F.wallD), fw = G(F.field);
      const inCity = smooth(4, 12, wd), east = smooth(108, 135, x);
      // 基準地面
      const road = smooth(0.8, -0.8, Math.min(rd, pl) + (n1 - 0.5) * 1.6 + (n2 - 0.5) * 0.5), path = smooth(0.6, -0.5, pd + (n1 - 0.5) * 1.2 + (n2 - 0.5) * 0.4);
      const flat = Math.max(road, path * 0.7);
      let base = mix(STREET, 2.35, east) + inCity * 0.35;
      base += (1 - flat) * ((fbm(x * 0.03, z * 0.03, 3) - 0.5) * mix(0.7, 1.5, east) * (1 - inCity) + (n1 - 0.5) * 0.30 + (n2 - 0.5) * 0.05);
      base -= road * 0.06 + path * 0.05;
      // 田壟
      if (fw > 0.01) base += fw * (0.02 + 0.055 * Math.sin(G(F.fu) * 7.2)) - 0.03 * fw;
      // 河岸
      const wharf = smooth(24, 32, x) * smooth(116, 106, x) * smooth(16, 4, z - 12), nearBr = Math.abs((x - B.x) * -B.uz + (z - B.z) * B.ux);
      const er = (n1 - 0.5) * 2.6 + (n2 - 0.5) * 0.55, bw = mix(5.6, 3.6, wharf);
      const cut = (d, w, depth, dw) => d > w + 3 ? null : d < 0 ? -0.22 - depth * smooth(0, dw, -d) : mix(-0.22, base, Math.pow(smooth(0, 1, d / w), 0.8) * 0.75 + 0.25 * Math.min(1, d / w));
      let h = base;
      const g1 = cut(dr + er * (1 - smooth(9, 5, nearBr)), bw, 2.5, 7), g2 = cut(dc + er * 0.8, 3.6, 1.0, 3), g3 = cut(dm + er * 0.7, 4.4, 2.2, 5);
      if (g1 !== null) h = Math.min(h, g1); if (g2 !== null) h = Math.min(h, g2); if (g3 !== null) h = Math.min(h, g3);
      // 橋頭引道與橋台
      const s = (x - B.x) * B.ux + (z - B.z) * B.uz, l = nearBr, as = Math.abs(s);
      if (as > 8 && as < 22 && l < 9) { const top = deckY(as) - 0.14, side = smooth(6.6, 4.35, l + (n2 - 0.5) * 0.5), fr = smooth(B.half - 0.02, B.half + 0.3, as); h = Math.max(h, mix(h, top, side * fr)); }
      // 橋下拉縴走道
      if (l < 6 && as > 7.6 && as < B.half + 0.15) h = Math.max(h, mix(h, 1.15, smooth(7.6, 7.75, as) * smooth(6, 5.4, l)));
      const q = j * W + i, o = q * 4; H[q] = h;
      const bank = 1 - smooth(0.6, bw + 1.5, Math.min(dr, dc, dm) + er * 0.6), wet = 1 - smooth(-0.1, 0.75, h + (n1 - 0.5) * 0.4);
      const veg = smooth(0.32, 0.66, fbm(x * 0.07 + 31, z * 0.07, 3) * 0.75 + n3 * 0.12 + 0.13 + east * 0.10 - inCity * 0.12);
      const grass = (1 - road) * (1 - path * 0.9) * (1 - wet) * mix(veg, veg * 0.75 + 0.1, bank) * (1 - fw * 0.75);
      const mud = Math.max(bank * 0.55 * (1 - road), (1 - road) * 0.15, road * smooth(0.62, 0.80, fbm(x * 0.16 + 70, z * 0.16, 2)) * 0.8);
      splat[o] = 255 * Math.max(road, path * 0.85); splat[o + 1] = 255 * grass; splat[o + 2] = 255 * Math.min(1, Math.max(mud, wet)); splat[o + 3] = 255 * fw * (1 - flat);
      aux[o] = 127.5 + 127.5 * G(F.tx); aux[o + 1] = 127.5 + 127.5 * G(F.tz); aux[o + 2] = 127.5 + 15.9 * G(F.lat); aux[o + 3] = 80 * Math.round(F.fk[k]);
    }
  }
  for (let j = 0; j < CD; j++) for (let i = 0; i < CW; i++) {
    const k = j * cw + i, x = MAP.x0 + i * CS * sx, z = MAP.z0 + j * CS * sz, d = Math.min(F.river[k], F.creek[k] + 4, F.moat[k] + 5);
    const east = smooth(105, 160, x), m = Math.max(d < 0 ? 1 : Math.exp(-d / 9), east * 0.75 * (0.4 + 0.6 * fbm(x * 0.02, z * 0.02, 2)), smooth(-60, -150, z) * 0.45, smooth(60, 120, z) * 0.4);
    const e = Math.min(i, CW - 1 - i, j, CD - 1 - j) / 24; mist[j * CW + i] = 255 * m * Math.min(1, e);
  }
  return { H, splat, aux, mist, F, cw, cd };
}

const wGround = () => wgslFn(/* wgsl */`
fn qGround(tc: texture_2d_array<f32>, tn: texture_2d_array<f32>, s: sampler, hm: texture_2d<f32>, hs: sampler, sp: texture_2d<f32>, ax: texture_2d<f32>, sr: texture_2d<f32>, P: vec3f, mn: vec2f, sz: vec2f, cam: vec3f) -> mat3x3f {
  let uv = (P.xz - mn) / sz; let dx = dpdx(P.xz); let dy = dpdy(P.xz);
  let e = 0.45; let i = 1.0 / sz;
  let hx = textureSampleLevel(hm, hs, uv + vec2f(e, 0.0) * i, 0.0).r - textureSampleLevel(hm, hs, uv - vec2f(e, 0.0) * i, 0.0).r;
  let hz = textureSampleLevel(hm, hs, uv + vec2f(0.0, e) * i, 0.0).r - textureSampleLevel(hm, hs, uv - vec2f(0.0, e) * i, 0.0).r;
  let inside = step(max(abs(uv.x - 0.5), abs(uv.y - 0.5)), 0.498);
  let n = normalize(vec3f(-hx, 2.0 * e, -hz) * vec3f(inside, 1.0, inside));
  let wob = (vec2f(qFbm2(P.xz * 1.7, 2), qFbm2(P.xz * 1.7 + 40.0, 2)) - 0.5) * 0.9;
  var w = textureSampleLevel(sp, hs, uv + wob * i, 0.0); let a = textureSampleLevel(ax, hs, uv, 0.0);
  let far = 1.0 - inside; let fn1 = qFbm2(P.xz * 0.012, 4); w = mix(w, vec4f(0.0, smoothstep(0.3, 0.6, fn1), 0.1, smoothstep(0.55, 0.6, qFbm2(P.xz * 0.006 + 5.0, 2))), far);
  let macro1 = qFbm2(P.xz * 0.055, 4); let macro2 = qFbm2(P.xz * 0.45 + 11.0, 3);
  // 底:落葉泥地
  var uvA = P.xz / 2.8; var c = qLayerC(tc, s, uvA, ${LAYER.mudLeaf}, dx / 2.8, dy / 2.8); var q = qLayerN(tn, s, uvA, ${LAYER.mudLeaf}, dx / 2.8, dy / 2.8);
  var hgt = dot(c, vec3f(0.33));
  // 草
  let uvG = P.xz / 2.4 + 0.37; let cg = qLayerC(tc, s, uvG, ${LAYER.grass}, dx / 2.4, dy / 2.4) * mix(vec3f(0.95, 1.0, 0.62), vec3f(1.25, 1.12, 0.92), macro2); let qg = qLayerN(tn, s, uvG, ${LAYER.grass}, dx / 2.4, dy / 2.4);
  let kg = smoothstep(0.25, 0.75, w.g + (dot(cg, vec3f(0.33)) - 0.18) * 1.4 + (macro2 - 0.5) * 0.5); c = mix(c, cg, kg); q = mix(q, qg, kg);
  // 田
  if (w.a > 0.02) {
    let uvF = P.xz / 2.0; let cf = qLayerC(tc, s, uvF, ${LAYER.mudDry}, dx / 2.0, dy / 2.0) * vec3f(0.80, 0.76, 0.70); let qf = qLayerN(tn, s, uvF, ${LAYER.mudDry}, dx / 2.0, dy / 2.0);
    let kind = a.a * 3.19; let ridge = smoothstep(0.0, 0.05, hx * hx + hz * hz + 0.012);
    let crop = select(vec3f(0.215, 0.225, 0.062), vec3f(0.150, 0.185, 0.050), kind > 0.5); let g = smoothstep(0.42, 0.62, qFbm2(P.xz * vec2f(3.1, 3.1), 2) * 0.5 + macro1 * 0.25 + 0.17 + 0.10 * sign(1.5 - kind));
    let cc = mix(cf, crop * (0.6 + 0.8 * qFbm2(P.xz * 9.0, 2)), g * step(kind, 1.6)); c = mix(c, cc, w.a); q = mix(q, qf, w.a);
  }
  // 路:踩實的乾土,沿路向的車轍
  let td = normalize(a.xy * 2.0 - 1.0 + vec2f(1e-4, 0.0)); let lat = (a.z - 0.5) * 16.0 + (macro2 - 0.5) * 0.7; let al = dot(P.xz, td);
  let uvR = P.xz / 2.6; var cr = qLayerC(tc, s, uvR, ${LAYER.mudDry}, dx / 2.6, dy / 2.6); var qr = qLayerN(tn, s, uvR, ${LAYER.mudDry}, dx / 2.6, dy / 2.6);
  let rotP = vec2f(dot(P.xz, td), dot(P.xz, vec2f(-td.y, td.x))); let rx = vec2f(dot(dx, td), dot(dx, vec2f(-td.y, td.x))); let ry = vec2f(dot(dy, td), dot(dy, vec2f(-td.y, td.x)));
  let ct = qLayerC(tc, s, rotP.yx / 3.0, ${LAYER.tracks}, rx.yx / 3.0, ry.yx / 3.0); let qt = qLayerN(tn, s, rotP.yx / 3.0, ${LAYER.tracks}, rx.yx / 3.0, ry.yx / 3.0);
  let kt = smoothstep(0.35, 0.7, macro2 + 0.12); cr = mix(cr, ct, kt * 0.75); qr = vec3f(mix(qr.xy * 0.75, qt.xy, kt * 0.75), mix(qr.z, qt.z, kt * 0.75));
  let wig = qFbm2(vec2f(al * 0.06, 3.0), 2) * 1.6; let ln = abs(fract((lat + wig) / 1.9) - 0.5) * 1.9; let rut = exp(-pow((ln - 0.42) / 0.085, 2.0)) * smoothstep(0.30, 0.62, qFbm2(vec2f(al * 0.12, lat * 0.6 + 7.0), 3)) * (1.0 - far);
  cr *= (1.0 - 0.30 * rut) * (0.82 + 0.36 * macro1);
  let kr = smoothstep(0.35, 0.65, w.r + (macro2 - 0.5) * 0.35); c = mix(c, cr, kr); q = mix(q, qr, kr);
  // 隕石翻出來的土:坑壁看得到一層層的色帶,往外是一道道放射狀的浮土
  let so = min(textureSampleLevel(sr, hs, uv, 0.0).a, 1.0) * inside; var ks = 0.0;
  if (so > 0.01) {
    let a1 = qFbm2(P.xz * 0.33 + 3.0, 4); let a2 = qFbm2(P.xz * 1.9 + 7.0, 3); let steep = smoothstep(0.10, 0.42, 1.0 - n.y); let yy = P.y + (a1 - 0.5) * 1.1; let bd = qFbm2(vec2f(yy * 1.55, a1 * 1.3 + 4.0), 3); let ct2 = qLayerC(tc, s, P.xz / 3.1 + 0.2, ${LAYER.mudDry}, dx / 3.1, dy / 3.1); let qt2 = qLayerN(tn, s, P.xz / 3.1 + 0.2, ${LAYER.mudDry}, dx / 3.1, dy / 3.1); let tx = dot(ct2, vec3f(0.33)) / 0.27;
    var e2 = mix(vec3f(0.118, 0.082, 0.050), vec3f(0.262, 0.190, 0.112), smoothstep(0.30, 0.72, a1 * 0.6 + a2 * 0.4)); e2 = mix(e2, mix(vec3f(0.098, 0.070, 0.047), vec3f(0.330, 0.245, 0.148), smoothstep(0.36, 0.62, bd)), steep * 0.85); e2 = mix(e2, vec3f(0.165, 0.150, 0.135), smoothstep(0.60, 0.74, a2) * 0.45);
    ks = smoothstep(0.22, 0.70, so + (a2 - 0.5) * 0.55 + (tx - 1.0) * 0.22); c = mix(c, e2 * (0.35 + 0.65 * tx), ks); q = mix(q, vec3f(qt2.xy * 1.5, 0.96), ks); }
  // 濕泥、水窪
  let wet = smoothstep(0.35, 0.95, w.b + (macro2 - 0.5) * 0.4); let sub = (1.0 - smoothstep(-0.12, 0.25, P.y + (macro2 - 0.5) * 0.25)) * (1.0 - 0.9 * ks);
  let puddle = (1.0 - ks) * kr * smoothstep(0.70, 0.86, w.b * 0.62 + macro2 * 0.34 + rut * 0.18);
  c *= mix(1.0, 0.56, wet * 0.75) * mix(1.0, 0.5, max(sub, puddle)); var r = mix(q.z, 0.55, wet * 0.6); r = mix(r, 0.10, puddle); r = mix(r, 0.30, sub);
  c *= 0.84 + 0.34 * macro1;
  let bump = mix(1.0, 0.08, puddle) * mix(1.0, 0.45, smoothstep(20.0, 140.0, distance(P, cam)));
  let mx = q.x * bump; let my = q.y * bump;
  let N = normalize(n + vec3f(mx, 0.0, -my) * vec3f(1.0, 0.0, 1.0) + vec3f(-td.y, 0.0, td.x) * 0.0);
  return mat3x3f(c, N, vec3f(clamp(r, 0.05, 1.0), 1.0, puddle));
}`, [wLayerC(), wLayerN, wFbm2]);

// 網格四邊的頂點號碼(裙邊照這個順序排在後面)
const EDGE = N => [i => i, i => (N - 1) * N + i, i => i * N, i => i * N + N - 1];

export class Ground {
  constructor() {
    const t0 = performance.now(), M = this.maps = buildGroundMaps();
    this.min = new THREE.Vector2(MAP.x0, MAP.z0); this.size = new THREE.Vector2(MAP.w, MAP.d);
    const half = new Uint16Array(W * D); for (let i = 0; i < W * D; i++) half[i] = THREE.DataUtils.toHalfFloat(M.H[i]);
    const mk = (d, w, h, f, t) => { const x = new THREE.DataTexture(d, w, h, f, t); x.minFilter = x.magFilter = THREE.LinearFilter; x.wrapS = x.wrapT = THREE.ClampToEdgeWrapping; x.generateMipmaps = false; x.needsUpdate = true; return x; };
    this.heightTex = mk(half, W, D, THREE.RedFormat, THREE.HalfFloatType); this.splatTex = mk(M.splat, W, D, THREE.RGBAFormat, THREE.UnsignedByteType);
    this.auxTex = mk(M.aux, W, D, THREE.RGBAFormat, THREE.UnsignedByteType); this.mistTex = mk(M.mist, CW, CD, THREE.RedFormat, THREE.UnsignedByteType);
    this.mist = { tex: this.mistTex, min: this.min, size: this.size };
    this.buildMs = performance.now() - t0;
  }

  // 雙線性取地面高
  y(x, z) {
    let u = (x - MAP.x0) / sx - 0.5, v = (z - MAP.z0) / sz - 0.5; if (u < -0.51 || v < -0.51 || u > W - 0.49 || v > D - 0.49) return 2.4; u = Math.max(0, Math.min(W - 1.001, u)); v = Math.max(0, Math.min(D - 1.001, v));
    const i = u | 0, j = v | 0, f = u - i, g = v - j, k = j * W + i, H = this.maps.H;
    return (H[k] * (1 - f) + H[k + 1] * f) * (1 - g) + (H[k + W] * (1 - f) + H[k + W + 1] * f) * g;
  }
  // 某一份高度圖上的高度(雙線性)
  at(H, x, z) { let u = (x - MAP.x0) / sx - 0.5, v = (z - MAP.z0) / sz - 0.5; u = u < 0 ? 0 : u > W - 1.001 ? W - 1.001 : u; v = v < 0 ? 0 : v > D - 1.001 ? D - 1.001 : v; const i = u | 0, j = v | 0, f = u - i, g = v - j, k = j * W + i; return (H[k] * (1 - f) + H[k + 1] * f) * (1 - g) + (H[k + W] * (1 - f) + H[k + W + 1] * f) * g; }
  ver = 0;   // 有沒有別人直接動過(dent):動過的話,先算好的半精度就不能照抄
  // 動過的範圍、原本的樣子:第一次動之前整份留底,復原就是抄回來
  #save() { const M = this.maps; if (!this.H0) { this.H0 = M.H.slice(); this.S0 = M.splat.slice(); this.h0 = this.heightTex.image.data.slice(); this.Hn = M.H.slice(); this.box = null; } if (!this.box) { this.Hn.set(M.H); this.box = [1e9, 1e9, -1, -1]; } }
  #range(cx, cz, r) { return [Math.max(0, Math.floor((cx - r - MAP.x0) / sx - 0.5)), Math.max(0, Math.floor((cz - r - MAP.z0) / sz - 0.5)), Math.min(W - 1, Math.ceil((cx + r - MAP.x0) / sx - 0.5)), Math.min(D - 1, Math.ceil((cz + r - MAP.z0) / sz - 0.5))]; }
  // 只送動過的那一塊
  #send(i0, j0, i1, j1) { const be = this.S?.renderer.backend, w = i1 - i0 + 1, h = j1 - j0 + 1, put = (t, a, n) => { const g = be?.get(t).texture; if (g) be.device.queue.writeTexture({ texture: g, origin: [i0, j0] }, a, { offset: (j0 * W + i0) * n, bytesPerRow: W * n, rowsPerImage: h }, [w, h]); else t.needsUpdate = true; }; put(this.heightTex, this.heightTex.image.data, 2); put(this.splatTex, this.maps.splat, 4); const b = this.box; b[0] = Math.min(b[0], i0); b[1] = Math.min(b[1], j0); b[2] = Math.max(b[2], i1); b[3] = Math.max(b[3], j1); }
  // 一片地形網格:平常的頂點間隔半公尺到兩公尺,被挖到的一律換成半公尺
  *#fine(t) {
    if (t.f) return; if (t.n >= 160) { t.f = t.g; return; } const n = 160, N = n + 1, pos = new Float32Array((N * N + 4 * N) * 3), like = this.tiles.find(q => q.n === 160); let p = 0; for (let j = 0; j < N; j++) { for (let i = 0; i < N; i++) { const x = t.x0 + i * t.T / n, z = t.z0 + j * t.T / n; pos[p++] = x; pos[p++] = this.y(x, z); pos[p++] = z; } if ((j & 31) === 31) yield; } for (const get of EDGE(N)) for (let i = 0; i < N; i++) { const s = get(i) * 3; pos[p++] = pos[s]; pos[p++] = pos[s + 1] - 0.5; pos[p++] = pos[s + 2]; } const g = new THREE.BufferGeometry(); g.setAttribute('position', new THREE.BufferAttribute(pos, 3)); g.setIndex(new THREE.BufferAttribute(like.g.index.array, 1)); g.boundingSphere = t.g.boundingSphere.clone(); g.boundingSphere.radius += 12; t.f = g; }
  #use(t) { if (t.on) return; t.on = true; t.mesh.geometry = t.f; if (t.cast) t.cast.geometry = t.f; t.mesh.geometry.boundingSphere.radius += t.f === t.g ? 12 : 0; if (!t.cast) { const c = t.cast2 ??= new THREE.Mesh(t.f, this.dm); c.matrixAutoUpdate = false; this.casters.add(c); } this.#note(t); }
  #note(t) { if (t.keep) return; const A = t.f.attributes.position.array, k = t.keep = new Float32Array(A.length / 3); for (let i = 0; i < k.length; i++) k[i] = A[i * 3 + 1]; }
  // 頂點的新高度:四周的裙邊跟著降
  #lift(t, H, cx, cz, r) { const A = t.f.attributes.position.array, N = 161, y = new Float32Array(A.length / 3); for (let v = 0; v < N * N; v++) { const x = A[v * 3], z = A[v * 3 + 2]; y[v] = Math.abs(x - cx) < r && Math.abs(z - cz) < r ? this.at(H, x, z) : NaN; } let v = N * N; for (const get of EDGE(N)) for (let i = 0; i < N; i++) y[v++] = y[get(i)] - 0.5; return y; }
  #drop(t, y) { this.#use(t); const p = t.f.attributes.position, A = p.array; for (let v = 0; v < y.length; v++) if (y[v] === y[v]) A[v * 3 + 1] = y[v]; const be = this.S?.renderer.backend, b = be?.get(p).buffer; if (b) be.device.queue.writeBuffer(b, 0, A); }
  #over(cx, cz, r) { return this.tiles.filter(t => t.x0 < cx + r && t.x0 + t.T > cx - r && t.z0 < cz + r && t.z0 + t.T > cz - r); }

  // 直接改一塊:f(x, z, 原高) → 新高;s(x, z, 原權重 [路, 草, 濕, 田]) → 新權重。回傳復原函式(整份一起復原)
  dent(cx, cz, r, f, s) {
    if (this.dug?.x === cx && this.dug.z === cz) return () => this.restore();   // 這一顆的坑已經照算好的換上了
    this.#save(); this.ver++; const M = this.maps, H = M.H, Hn = this.Hn, hf = this.heightTex.image.data, [i0, j0, i1, j1] = this.#range(cx, cz, r), q = [0, 0, 0, 0]; for (let j = j0; j <= j1; j++) for (let i = i0; i <= i1; i++) { const k = j * W + i, x = MAP.x0 + (i + 0.5) * sx, z = MAP.z0 + (j + 0.5) * sz, y = f(x, z, H[k]); if (y !== H[k]) { Hn[k] += y - H[k]; H[k] = y; hf[k] = THREE.DataUtils.toHalfFloat(y); } for (let c = 0; c < 4; c++) q[c] = M.splat[k * 4 + c]; s(x, z, q); for (let c = 0; c < 4; c++) M.splat[k * 4 + c] = q[c]; }
    this.#send(i0, j0, i1, j1); for (const t of this.#over(cx, cz, r)) { for (const _ of this.#fine(t)); this.#drop(t, this.#lift(t, H, cx, cz, r)); } return () => this.restore();
  }
  // 隕石坑:墜落途中分幀算好,撞擊那一刻 dig 才換上。先落地的坑先算,後面的疊在前面算好的樣子上
  // { x, z, r 半徑, d 深, s 尺寸, seed };等級低的是一個圓碟;三級以上有掀起的坑緣、放射狀的土堆、階梯狀的坑壁,很大的中央再隆起來
  // heap:{ r, h } 城台、城牆塌下來的土石堆,跟坑一起算。wet(x, z):那裡是不是河——給了的話,坑伸進河裡的那一側收小一點,坑緣一定拱出水面,像一道土堤把河水擋在外面
  *plan({ x: cx, z: cz, r, d: dp, s = 1, seed = 0, heap = null, wet = null }) {
    this.#save(); const big = smooth(1.15, 2.1, s), huge = smooth(3.4, 4.8, s), R0 = dp ? r * mix(2.6, 2.95, big) : 0, R = Math.max(R0, heap?.r ?? 0), H = this.Hn, [i0, j0, i1, j1] = this.#range(cx, cz, R), w = i1 - i0 + 1, h = j1 - j0 + 1, dh = new Float32Array(w * h), mk = new Uint8Array(w * h), NA = 512, tb = [0, 1, 2, 3].map(() => new Float32Array(NA + 1)), { hypot, cos, sin, exp, min, max, abs, atan2, PI, sqrt, floor } = Math;
    // 各方位:坑緣伸縮、坑緣高低、射線、哪一段坑壁垮成階梯
    for (let i = 0; i <= NA; i++) { const a = i % NA / NA * PI * 2, c = cos(a), q = sin(a), N = (k, o) => noise2(c * k + seed + o, q * k + seed * 0.7 + o * 1.7); tb[0][i] = 1 + 0.17 * (N(1.4, 3) - 0.5) + 0.10 * (N(4.1, 9) - 0.5) + 0.05 * (N(11, 5) - 0.5); tb[1][i] = 0.62 + 0.55 * N(2.3, 21) + 0.35 * (N(8.5, 33) - 0.5); const y = N(4.6, 41) * 0.6 + N(12.5, 55) * 0.4; tb[2][i] = smooth(0.42, 0.78, y); tb[3][i] = smooth(0.25, 0.6, N(1.9, 63)); } yield;
    let dam = null; if (wet) { const q = new Float32Array(NA).fill(1), m = new Uint8Array(NA); let any = false; for (let i = 0; i < NA; i++) { const a = i / NA * PI * 2, c = cos(a), z = sin(a), top = r * 1.05 * tb[0][i]; for (let l = 1; l < top * 1.18; l += 0.5) if (wet(cx + c * l, cz + z * l)) { q[i] = min(1, max(0.70, (l + 1.5) / top)); m[i] = 1; any = true; break; } } yield;
      if (any) { let p = q; for (let n = 0; n < 3; n++) { const o = new Float32Array(NA); for (let i = 0; i < NA; i++) { let v = 0; for (let j = -10; j <= 10; j++) v += p[(i + j + NA) % NA]; o[i] = v / 21; } p = o; } dam = new Float32Array(NA + 1); for (let i = 0; i <= NA; i++) { const k = i % NA, a = k / NA * PI * 2; tb[0][i] *= p[k]; let near = false; for (let j = -9; j <= 9 && !near; j++) near = m[(k + j + NA) % NA] === 1; dam[i] = near ? 0.42 + 0.95 * noise2(cos(a) * 3.1 + seed, sin(a) * 3.1 + 7) ** 1.6 : -9; } } yield; }
    let ref = 0, nr = 0; for (let i = 0; i < 72; i++) { const a = i / 72 * PI * 2, y = this.at(H, cx + cos(a) * r * 1.12, cz + sin(a) * r * 1.12); if (y > 0.5) { ref += y; nr++; } } ref = nr ? ref / nr : 2.4; const m = 2 + 2.2 * big, ff = 0.26 + 0.10 * huge, n = (x, z) => sin(x * 1.9 + z * 0.7) * sin(z * 2.3 - x * 0.6) * 0.5 + sin(x * 4.7 + 1) * sin(z * 5.1) * 0.25, k1 = 2.2 / r, k2 = 7 / r;
    for (let j = 0; j < h; j++) { for (let i = 0; i < w; i++) {
      const k = (j + j0) * W + i + i0, x = MAP.x0 + (i + i0 + 0.5) * sx, z = MAP.z0 + (j + j0 + 0.5) * sz, dx = x - cx, dz = z - cz, l = hypot(dx, dz), d0 = l / r; if (l > R) continue; const y = H[k], a = atan2(dz, dx), e = n(x, z); let o = y;
      if (heap && l < heap.r) { const q = l / heap.r, e2 = sin(x * 1.3 + z * 0.9 + cx) * sin(z * 1.7 - x * 0.5) * 0.5 + sin(x * 3.9 + 1) * sin(z * 4.3 + cz) * 0.32 + sin(x * 9.1) * sin(z * 8.3) * 0.18, t = smooth(1, 0.27, q + e2 * 0.10); o += heap.h * t * (0.72 + 0.50 * e2); mk[j * w + i] = 255 * smooth(1.0, 0.72, q + e2 * 0.2); } if (l > R0) { dh[j * w + i] = o - y; continue; }
      if (big < 1) { const ray = 0.6 + 0.6 * sin(a * 7 + 1.3) * sin(a * 3 + cx); let q = 0; if (d0 < 1) q -= dp * (1 - d0 * d0) ** 1.15 * (1 + 0.18 * e); q += dp * 0.30 * exp(-(((d0 - 1.10) / 0.24) ** 2)) * (0.7 + 0.5 * ray) + 0.10 * exp(-d0 * 1.1) * e; if (d0 > 1.2) q += 0.10 * max(0, ray) * exp(-(d0 - 1.2) * 2.2); o += q; }
      if (big > 0) {
        const u = (a / (PI * 2) + 1) % 1 * NA, ia = u | 0, fa = u - ia, T = t => t[ia] * (1 - fa) + t[ia + 1] * fa, d = d0 / T(tb[0]), rough = noise2(x * k2 + seed, z * k2) - 0.5, f2 = noise2(x * 0.9 + 3, z * 0.9 + seed) - 0.5; let B = 0; if (d < 1) { const t = max(0, (d - ff) / (1 - ff)), c = t ** 1.75, q = t * m + 0.8 * (noise2(x * k1 * 1.7 + 9, z * k1 * 1.7 + seed) - 0.5), b = floor(q), g = q - b, st = min(1, max(0, (b + smooth(0.50, 0.98, g)) / m)) ** 1.55; B = -dp * (1 - mix(c, st, 0.62 * T(tb[3]) * smooth(0, 0.12, t))); if (huge > 0) B += huge * dp * (0.46 * exp(-((d / 0.13) ** 2)) * (1 + 0.9 * rough) + 0.10 * exp(-(((d - 0.24) / 0.07) ** 2)) * (0.6 + rough)); }
        const hr = dp * 0.27 * T(tb[1]), E = d < 1.04 ? exp(-(((d - 1.04) / mix(0.13, 0.085, huge)) ** 2)) : (d / 1.04) ** -3.3 * smooth(R0 / r, 2.0, d0), ry = T(tb[2]), ej = d > 0.98 ? dp * 0.085 * ry * smooth(0.98, 1.25, d) * smooth(2.85, 1.4, d0) * (0.6 + 0.8 * (rough + 0.5)) : 0, lum = (d < 1.7 ? dp * 0.075 * rough * smooth(1.7, 1.0, d) : 0) + (0.16 * f2 + 0.05 * e) * smooth(2.4, 1.0, d);
        o = mix(o, y + (heap ? o - y : 0) + hr * E * (1 + 0.7 * rough) + ej + lum + min(0, (ref - y) * smooth(1.04, 0.86, d) + B), big); if (dam) { const c = T(dam); if (c > -4) o = max(o, c + 0.5 * rough - abs(d - 1.05) * r * T(tb[0]) * 0.5); } }
      dh[j * w + i] = o - y; mk[j * w + i] = max(mk[j * w + i], 255 * smooth(mix(2.3, 1.95, big), mix(1.3, 1.05, big), d0 + e * 0.3 - big * 0.35 * tb[2][((a / (PI * 2) + 1) % 1 * NA) | 0]));
    } if (((j + 1) * w) % 9000 < w) yield; }
    const hf = new Uint16Array(w * h), half = THREE.DataUtils.toHalfFloat; for (let j = 0; j < h; j++) { const k = (j + j0) * W + i0, o = j * w; for (let i = 0; i < w; i++) hf[o + i] = half(H[k + i] += dh[o + i]); if (((j + 1) * w) % 60000 < w) yield; } yield;
    const L = []; for (const t of this.#over(cx, cz, R)) { yield* this.#fine(t); this.#note(t); yield; L.push([t, this.#lift(t, H, cx, cz, R)]); yield; }
    const rays = new Float32Array(256); for (let i = 0; i < 128; i++) { rays[i * 2] = tb[2][i * 4]; rays[i * 2 + 1] = tb[0][i * 4]; } return { x: cx, z: cz, r, R, seed, rays, big, i0, j0, w, h, dh, mk, hf, ver: this.ver, L, bottom: ref - dp };
  }
  // 換上算好的坑
  dig(o) {
    const M = this.maps, H = M.H, S = M.splat, hf = this.heightTex.image.data, { i0, j0, w, h, dh, mk } = o, half = THREE.DataUtils.toHalfFloat, same = o.ver === this.ver; for (let j = 0; j < h; j++) { let k = (j + j0) * W + i0, q = j * w; if (same) hf.set(o.hf.subarray(q, q + w), k); for (let i = 0; i < w; i++, k++, q++) { if (dh[q]) { H[k] += dh[q]; if (!same) hf[k] = half(H[k]); } const m = mk[q] / 255; if (m) { const s = k * 4; S[s] *= 1 - 0.75 * m; S[s + 1] *= 1 - m; S[s + 2] += (70 - S[s + 2]) * m; S[s + 3] *= 1 - m; } } }
    this.#send(i0, j0, i0 + w - 1, j0 + h - 1); for (const [t, y] of o.L) this.#drop(t, y); this.dug = o; o.L = o.dh = o.mk = o.hf = null; return () => this.restore();
  }
  // 被水慢慢沖出來的溝:cut(x, z) → 沖完之後最高剩多少。墜落後分幀算好差多少,之後 wash(o, k) 沖到幾成(0~1)就換到幾成
  *gully(cx, cz, r, cut) {
    this.#save(); const H = this.maps.H, [i0, j0, i1, j1] = this.#range(cx, cz, r), w = i1 - i0 + 1, h = j1 - j0 + 1, dh = new Float32Array(w * h); for (let j = 0; j < h; j++) { for (let i = 0; i < w; i++) { const y = H[(j + j0) * W + i + i0], c = cut(MAP.x0 + (i + i0 + 0.5) * sx, MAP.z0 + (j + j0 + 0.5) * sz, y); if (c < y) dh[j * w + i] = c - y; } if (j % 10 === 9) yield; }
    const L = this.#over(cx, cz, r); for (const t of L) { yield* this.#fine(t); this.#note(t); yield; } return { x: cx, z: cz, r, i0, j0, w, h, dh, L, k: 0 };
  }
  wash(o, k) {
    const { H, splat: S } = this.maps, hf = this.heightTex.image.data, { i0, j0, w, h, dh } = o, e = k - o.k, half = THREE.DataUtils.toHalfFloat; if (e <= 0) return; o.k = k; this.ver++; for (let j = 0, q = 0; j < h; j++) for (let i = 0; i < w; i++, q++) { const d = dh[q]; if (!d) continue; const n = (j + j0) * W + i + i0; H[n] += d * e; this.Hn[n] += d * e; hf[n] = half(H[n]); const m = Math.min(1, -d * 2.5) * e; S[n * 4] *= 1 - m; S[n * 4 + 1] *= 1 - m; S[n * 4 + 2] += (90 - S[n * 4 + 2]) * m; S[n * 4 + 3] *= 1 - m; } this.#send(i0, j0, i0 + w - 1, j0 + h - 1);
    const be = this.S?.renderer.backend, N = 161; for (const t of o.L) { this.#use(t); const p = t.f.attributes.position, A = p.array, st = t.T / 160, a0 = Math.max(0, Math.ceil((o.x - o.r - t.x0) / st)), a1 = Math.min(160, Math.floor((o.x + o.r - t.x0) / st)), b0 = Math.max(0, Math.ceil((o.z - o.r - t.z0) / st)), b1 = Math.min(160, Math.floor((o.z + o.r - t.z0) / st)); if (a1 < a0 || b1 < b0) continue; for (let b = b0; b <= b1; b++) for (let a = a0; a <= a1; a++) { const v = (b * N + a) * 3; A[v + 1] = this.at(H, A[v], A[v + 2]); } const g = be?.get(p).buffer; let v = N * N; for (const get of EDGE(N)) for (let i = 0; i < N; i++, v++) A[v * 3 + 1] = A[get(i) * 3 + 1] - 0.5; if (g) { be.device.queue.writeBuffer(g, b0 * N * 12, A, b0 * N * 3, (b1 - b0 + 1) * N * 3); be.device.queue.writeBuffer(g, N * N * 12, A, N * N * 3, 4 * N * 3); } }
  }
  restore() {
    const b = this.box; this.dug = null; if (!b || b[2] < 0) return; const M = this.maps, hf = this.heightTex.image.data; for (let j = b[1]; j <= b[3]; j++) { const a = j * W + b[0], e = j * W + b[2] + 1; M.H.set(this.H0.subarray(a, e), a); hf.set(this.h0.subarray(a, e), a); M.splat.set(this.S0.subarray(a * 4, e * 4), a * 4); } this.#send(...b); this.box = null;
    for (const t of this.tiles) if (t.on) { t.on = false; const A = t.f.attributes.position.array; for (let i = 0; i < t.keep.length; i++) A[i * 3 + 1] = t.keep[i]; const be = this.S?.renderer.backend, g = be?.get(t.f.attributes.position).buffer; if (g) be.device.queue.writeBuffer(g, 0, A); t.keep = null; t.mesh.geometry = t.g; if (t.cast) t.cast.geometry = t.g; if (t.cast2) this.casters.remove(t.cast2); if (t.f === t.g) t.g.boundingSphere.radius -= 12; } else t.keep = null;
  }
  field(name, x, z) { const { F, cw } = this.maps, i = Math.max(0, Math.min(CW - 1, Math.round((x - MAP.x0) / (CS * sx)))), j = Math.max(0, Math.min(CD - 1, Math.round((z - MAP.z0) / (CS * sz)))); return F[name][j * cw + i]; }
  splatAt(c, x, z) { const i = Math.max(0, Math.min(W - 1, (x - MAP.x0) / sx | 0)), j = Math.max(0, Math.min(D - 1, (z - MAP.z0) / sz | 0)); return this.maps.splat[(j * W + i) * 4 + c] / 255; }

  build(scene, casters) {
    const m = new THREE.NodeMaterial(); m.name = 'ground'; m.lights = false; m.fog = false;
    const wp = positionGeometry; m.vertexNode = clipOf(wp); const P = varying(wp);
    const g = wGround()({ tc: texture(mats.c), tn: texture(mats.n), s: sampler(mats.c), hm: texture(this.heightTex), hs: sampler(this.heightTex), sp: texture(this.splatTex), ax: texture(this.auxTex), sr: scarTex, P, mn: vec2(this.min.x, this.min.y), sz: vec2(this.size.x, this.size.y), cam: uCamPos }).toVar();
    m.fragmentNode = lit({ wp, albedo: g.element(0), normal: g.element(1), rough: g.element(2).x, ao: g.element(2).y });
    const dm = this.dm = depthMaterial(clipOf(wp), { side: THREE.FrontSide }); this.casters = casters;
    const T = 80, F = this.maps.F, cw = this.maps.cw;
    for (let tz = 0; tz < MAP.d / T; tz++) for (let tx = 0; tx < MAP.w / T; tx++) {
      const x0 = MAP.x0 + tx * T, z0 = MAP.z0 + tz * T; let near = 1e9;
      for (let j = 0; j <= 20; j++) for (let i = 0; i <= 20; i++) { const k = Math.min(CD, Math.round((z0 + j * 4 - MAP.z0) / (CS * sz))) * cw + Math.min(CW, Math.round((x0 + i * 4 - MAP.x0) / (CS * sx))); near = Math.min(near, Math.abs(F.river[k]), Math.abs(F.creek[k]) + 4, Math.abs(F.moat[k]), Math.max(0, F.road[k]) + 6, F.path[k] + 14); }
      const n = near < 9 ? 160 : near < 30 ? 80 : 40;
      const mesh = new THREE.Mesh(this.#tile(x0, z0, T, n), m); mesh.matrixAutoUpdate = false; scene.add(mesh); const t = { g: mesh.geometry, mesh, x0, z0, T, n }; (this.tiles ??= []).push(t);
      if (near < 14) { const c = t.cast = new THREE.Mesh(mesh.geometry, dm); c.matrixAutoUpdate = false; casters.add(c); }
    }
    // 地圖外的平野:八十公尺一格,靠近河道與地圖邊就四分,河岸才彎得順;貼著地圖的頂點往裡伸五公尺並壓低,接縫不露空
    const X1 = MAP.x0 + MAP.w, Z1 = MAP.z0 + MAP.d, pos = [], idx = [], cl = (v, a, b) => Math.max(a, Math.min(b, v));
    const vert = (x, z) => { const ex = this.y(cl(x, MAP.x0 + 1, X1 - 1), cl(z, MAP.z0 + 1, Z1 - 1)), d = Math.hypot(Math.max(MAP.x0 - x, 0, x - X1), Math.max(MAP.z0 - z, 0, z - Z1)), h = mix(ex, 2.5 + 0.7 * (noise2(x * 0.006 + 9, z * 0.006) - 0.5), smooth(0, 70, d)), y = Math.min(h, mix(-1.7, 2.6, smooth(-7, 5.5, farBank(x, z)))); if (d > 0) pos.push(x, y, z); else pos.push(cl(x, MAP.x0 + 5, X1 - 5), y - 0.22, cl(z, MAP.z0 + 5, Z1 - 5)); };
    const cell = (x, z, w) => {
      const cx = x + w / 2, cz = z + w / 2, near = Math.hypot(Math.max(MAP.x0 - cx, 0, cx - X1), Math.max(MAP.z0 - cz, 0, cz - Z1)); if (cx > MAP.x0 && cx < X1 && cz > MAP.z0 && cz < Z1) return;
      const fb = Math.abs(farBank(cx, cz)), fine = near < 420 ? 5 : near < 1100 ? 10 : 20; if ((w > fine && fb < w * 0.8 + 7) || (w > 10 && near < w * 0.75)) { const h = w / 2; for (const [a, b] of [[0, 0], [h, 0], [0, h], [h, h]]) cell(x + a, z + b, h); return; }
      const o = pos.length / 3, C = [[x, z], [x + w, z], [x + w, z + w], [x, z + w]]; for (const [a, b] of C) vert(a, b); idx.push(o, o + 2, o + 1, o, o + 3, o + 2); for (let i = 0; i < 4; i++) { pos.push(pos[(o + i) * 3], pos[(o + i) * 3 + 1] - 1.2, pos[(o + i) * 3 + 2]); } for (let i = 0; i < 4; i++) { const j = (i + 1) % 4; idx.push(o + i, o + j, o + 4 + i, o + j, o + 4 + j, o + 4 + i); }
    };
    for (let z = MAP.z0 - 42 * 80; z < Z1 + 42 * 80; z += 80) for (let x = MAP.x0 - 42 * 80; x < X1 + 42 * 80; x += 80) cell(x, z, 80);
    const og = new THREE.BufferGeometry(); og.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3)); og.setIndex(idx); og.computeBoundingSphere();
    const om = new THREE.Mesh(og, m); om.frustumCulled = false; scene.add(om);
  }

  #tile(x0, z0, T, n) {
    const N = n + 1, pos = new Float32Array((N * N + 4 * N) * 3), idx = []; let p = 0;
    for (let j = 0; j < N; j++) for (let i = 0; i < N; i++) { const x = x0 + i * T / n, z = z0 + j * T / n; pos[p++] = x; pos[p++] = this.y(x, z); pos[p++] = z; }
    for (let j = 0; j < n; j++) for (let i = 0; i < n; i++) { const a = j * N + i; if ((i + j) & 1) idx.push(a, a + N, a + 1, a + 1, a + N, a + N + 1); else idx.push(a, a + N, a + N + 1, a, a + N + 1, a + 1); }
    // 裙邊遮住不同細度之間的縫
    const skirt = (get, flip) => { const o = p / 3; for (let i = 0; i < N; i++) { const s = get(i) * 3; pos[p++] = pos[s]; pos[p++] = pos[s + 1] - 0.5; pos[p++] = pos[s + 2]; } for (let i = 0; i < n; i++) { const a = get(i), b = get(i + 1), c = o + i, d = o + i + 1; if (flip) idx.push(a, b, c, b, d, c); else idx.push(a, c, b, b, c, d); } };
    skirt(i => i, true); skirt(i => (N - 1) * N + i, false); skirt(i => i * N, false); skirt(i => i * N + N - 1, true);
    const g = new THREE.BufferGeometry(); g.setAttribute('position', new THREE.BufferAttribute(pos, 3)); g.setIndex(new THREE.BufferAttribute(N * N + 4 * N > 65535 ? new Uint32Array(idx) : new Uint16Array(idx), 1)); g.computeBoundingSphere(); return g;
  }
}
