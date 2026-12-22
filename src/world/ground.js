// 地形:依平面圖算出高度圖與地表權重,再切成可視錐剔除的網格。
import * as THREE from 'three/webgpu';
import { varying, vec2, vec3, vec4, float, texture, sampler, wgslFn, positionGeometry } from 'three/tsl';
import { MAP, STREET, RIVER, CREEK, MOAT, ROADS, PLAZAS, BRIDGE, WALL, FIELDS, deckY, sampleLine, lineDist, smooth, mix, noise2, fbm, farBank } from './layout.js';
import { lit, clipOf } from '../core/shade.js';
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
fn qGround(tc: texture_2d_array<f32>, tn: texture_2d_array<f32>, s: sampler, hm: texture_2d<f32>, hs: sampler, sp: texture_2d<f32>, ax: texture_2d<f32>, P: vec3f, mn: vec2f, sz: vec2f, cam: vec3f) -> mat3x3f {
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
  // 濕泥、水窪
  let wet = smoothstep(0.35, 0.95, w.b + (macro2 - 0.5) * 0.4); let sub = 1.0 - smoothstep(-0.12, 0.25, P.y + (macro2 - 0.5) * 0.25);
  let puddle = kr * smoothstep(0.70, 0.86, w.b * 0.62 + macro2 * 0.34 + rut * 0.18);
  c *= mix(1.0, 0.56, wet * 0.75) * mix(1.0, 0.5, max(sub, puddle)); var r = mix(q.z, 0.55, wet * 0.6); r = mix(r, 0.10, puddle); r = mix(r, 0.30, sub);
  c *= 0.84 + 0.34 * macro1;
  let bump = mix(1.0, 0.08, puddle) * mix(1.0, 0.45, smoothstep(20.0, 140.0, distance(P, cam)));
  let mx = q.x * bump; let my = q.y * bump;
  let N = normalize(n + vec3f(mx, 0.0, -my) * vec3f(1.0, 0.0, 1.0) + vec3f(-td.y, 0.0, td.x) * 0.0);
  return mat3x3f(c, N, vec3f(clamp(r, 0.05, 1.0), 1.0, puddle));
}`, [wLayerC(), wLayerN, wFbm2]);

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
  // 挖坑:f(x, z, 原高) → 新高;s(x, z, 原權重 [路, 草, 濕, 田]) → 新權重。回傳復原函式
  dent(cx, cz, r, f, s) {
    const M = this.maps, H = M.H, hf = this.heightTex.image.data, i0 = Math.max(0, Math.floor((cx - r - MAP.x0) / sx - 0.5)), i1 = Math.min(W - 1, Math.ceil((cx + r - MAP.x0) / sx - 0.5)), j0 = Math.max(0, Math.floor((cz - r - MAP.z0) / sz - 0.5)), j1 = Math.min(D - 1, Math.ceil((cz + r - MAP.z0) / sz - 0.5)), w = i1 - i0 + 1, h = j1 - j0 + 1, h0 = new Float32Array(w * h), s0 = new Uint8Array(w * h * 4), q = [0, 0, 0, 0];
    for (let j = 0; j < h; j++) for (let i = 0; i < w; i++) { const k = (j + j0) * W + i + i0, o = j * w + i, x = MAP.x0 + (i + i0 + 0.5) * sx, z = MAP.z0 + (j + j0 + 0.5) * sz; h0[o] = H[k]; H[k] = f(x, z, H[k]); hf[k] = THREE.DataUtils.toHalfFloat(H[k]); for (let c = 0; c < 4; c++) q[c] = s0[o * 4 + c] = M.splat[k * 4 + c]; s(x, z, q); for (let c = 0; c < 4; c++) M.splat[k * 4 + c] = q[c]; }
    const show = () => { this.heightTex.needsUpdate = true; this.splatTex.needsUpdate = true; for (const t of this.tiles) { if (t.x0 > cx + r || t.x0 + t.T < cx - r || t.z0 > cz + r || t.z0 + t.T < cz - r) continue; const p = t.g.attributes.position, A = p.array, N = t.n + 1; for (let v = 0; v < N * N; v++) { const x = A[v * 3], z = A[v * 3 + 2]; if (Math.abs(x - cx) < r && Math.abs(z - cz) < r) A[v * 3 + 1] = this.y(x, z); } p.needsUpdate = true; } }; show();
    return () => { for (let j = 0; j < h; j++) for (let i = 0; i < w; i++) { const k = (j + j0) * W + i + i0, o = j * w + i; H[k] = h0[o]; hf[k] = THREE.DataUtils.toHalfFloat(H[k]); for (let c = 0; c < 4; c++) M.splat[k * 4 + c] = s0[o * 4 + c]; } show(); };
  }
  field(name, x, z) { const { F, cw } = this.maps, i = Math.max(0, Math.min(CW - 1, Math.round((x - MAP.x0) / (CS * sx)))), j = Math.max(0, Math.min(CD - 1, Math.round((z - MAP.z0) / (CS * sz)))); return F[name][j * cw + i]; }
  splatAt(c, x, z) { const i = Math.max(0, Math.min(W - 1, (x - MAP.x0) / sx | 0)), j = Math.max(0, Math.min(D - 1, (z - MAP.z0) / sz | 0)); return this.maps.splat[(j * W + i) * 4 + c] / 255; }

  build(scene, casters) {
    const m = new THREE.NodeMaterial(); m.name = 'ground'; m.lights = false; m.fog = false;
    const wp = positionGeometry; m.vertexNode = clipOf(wp); const P = varying(wp);
    const g = wGround()({ tc: texture(mats.c), tn: texture(mats.n), s: sampler(mats.c), hm: texture(this.heightTex), hs: sampler(this.heightTex), sp: texture(this.splatTex), ax: texture(this.auxTex), P, mn: vec2(this.min.x, this.min.y), sz: vec2(this.size.x, this.size.y), cam: uCamPos }).toVar();
    m.fragmentNode = lit({ wp, albedo: g.element(0), normal: g.element(1), rough: g.element(2).x, ao: g.element(2).y });
    const dm = depthMaterial(clipOf(wp), { side: THREE.FrontSide });
    const T = 80, F = this.maps.F, cw = this.maps.cw;
    for (let tz = 0; tz < MAP.d / T; tz++) for (let tx = 0; tx < MAP.w / T; tx++) {
      const x0 = MAP.x0 + tx * T, z0 = MAP.z0 + tz * T; let near = 1e9;
      for (let j = 0; j <= 20; j++) for (let i = 0; i <= 20; i++) { const k = Math.min(CD, Math.round((z0 + j * 4 - MAP.z0) / (CS * sz))) * cw + Math.min(CW, Math.round((x0 + i * 4 - MAP.x0) / (CS * sx))); near = Math.min(near, Math.abs(F.river[k]), Math.abs(F.creek[k]) + 4, Math.abs(F.moat[k]), Math.max(0, F.road[k]) + 6, F.path[k] + 14); }
      const n = near < 9 ? 160 : near < 30 ? 80 : 40;
      const mesh = new THREE.Mesh(this.#tile(x0, z0, T, n), m); mesh.matrixAutoUpdate = false; scene.add(mesh); (this.tiles ??= []).push({ g: mesh.geometry, x0, z0, T, n });
      if (near < 14) { const c = new THREE.Mesh(mesh.geometry, dm); c.matrixAutoUpdate = false; casters.add(c); }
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
