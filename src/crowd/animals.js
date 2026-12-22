// 牲畜與家禽:驢、馬、黃牛、駱駝、豬、狗、羊、雞、鵝。骨架動作用 SkinnedCrowd,毛皮用自己的著色器。
// 資料由 pipeline/blender/animals.py 產生。
import * as THREE from 'three/webgpu';
import { attribute, storage, varying, vec4, float, texture, sampler, wgslFn, positionGeometry, normalGeometry, uint, uniform, screenCoordinate } from 'three/tsl';
import { lit, clipOf } from '../core/shade.js';
import { mats, wLayerC, wLayerN, wBump, LAYER } from '../core/materials.js';
import { wFbm2, wNoise2, wNoise3, wIGN, uCamPos, uFrame } from '../core/frame.js';
import { SkinnedCrowd, loadSkin } from './skin.js';
import { rng } from '../world/layout.js';

const wSkinA = wgslFn(/* wgsl */`
fn qSkinA(M: ptr<storage, array<vec4<f32>>, read>, base: u32, j: vec4f, w: vec4f, p: vec4f) -> vec3f {
  var r = vec3f(0.0);
  for (var i = 0; i < 4; i++) { if (w[i] > 0.0) { let k = base + u32(j[i] * 255.0 + 0.5) * 3u; r += w[i] * vec3f(dot((*M)[k], p), dot((*M)[k + 1u], p), dot((*M)[k + 2u], p)); } }
  return r;
}`);

// 沿毛流把立體雜訊抹成絲:沒有貼圖接縫。q 已乘上每公尺根數,F 毛流方向
const wLIC = wgslFn(/* wgsl */`
fn qLIC(q: vec3f, F: vec3f, n: i32) -> f32 { var s = 0.0; for (var i = 0; i < n; i++) { s += qNoise3(q + F * (f32(i) - f32(n - 1) * 0.5)); } return clamp((s / f32(n) - 0.5) * sqrt(f32(n)) + 0.5, 0.0, 1.0); }`, [wNoise3]);

// 毛皮與鞍具。uv:公尺,v 沿毛流;區 1 且 u < 0 是毛束。B:綁定姿勢座標(大塊明暗與花紋用,沒有接縫)
// sty:(毛型 0 短毛 1 長毛 2 羊毛 3 羽、每公尺根數、光澤、花紋種類);rc.w:花紋強度
const wAnimal = () => _wa ??= wgslFn(/* wgsl */`
fn qAnimal(tc: texture_2d_array<f32>, tn: texture_2d_array<f32>, s: sampler, P: vec3f, n0: vec3f, uv: vec2f, vc: vec4f, rc: vec4f, r1: vec4f, reg: f32, B: vec3f, cam: vec3f, sd: f32, sty: vec4f, H: f32, px: vec2f, fi: f32) -> mat3x3f {
  let n = normalize(n0); let V = normalize(cam - P); let nv = clamp(dot(n, V), 0.0, 1.0);
  let dPx = dpdx(P); let dPy = dpdy(P); let du = dpdx(uv); let dv = dpdy(uv); let fw = max(length(du), length(dv));
  let a0 = cross(dPy, n); let b0 = cross(n, dPx); var T = a0 * du.x + b0 * dv.x; T = T * inverseSqrt(max(dot(T, T), 1e-20));
  let dBx = dpdx(B); let dBy = dpdy(B); let sg = select(-1.0, 1.0, du.x * dv.y - dv.x * du.y >= 0.0); var F = (dBy * du.x - dBx * dv.x) * sg; F = F * inverseSqrt(max(dot(F, F), 1e-20)); var K = (dBx * dv.y - dBy * du.y) * sg; K = K * inverseSqrt(max(dot(K, K), 1e-20)); let pxm = max(length(dBx), length(dBy));
  let g = qNoise3(B * 4.3 + sd * 17.0); let g2 = qNoise3(B * 13.0 + sd * 31.0);
  var c = rc.rgb * vc.rgb * 2.0; var N = n; var r = 0.8; var tr = 0.0; var ao = vc.a;
  let fowl = sty.x > 2.5 && sty.x < 3.5;
  if (reg < 1.5 || (fowl && reg > 3.5 && reg < 5.5)) {
    // 驢的口鼻、眼圈、肚腹是灰白的,不隨毛色變
    if (sty.w > 0.5 && sty.w < 1.5 && reg < 0.5) { c = mix(c, vec3f(0.44, 0.395, 0.335) * (0.75 + 0.25 * vc.g), clamp(vc.g * 2.0 - 1.0, 0.0, 1.0) * 0.80); }
    // 花紋
    if (sty.w > 0.5 && sty.w < 1.5 && rc.w > 0.0 && reg < 0.5) {          // 驢的背線與肩十字
      let w = 0.013 * (0.8 + 0.5 * g2); var m = (1.0 - smoothstep(w, w * 1.7, abs(B.x))) * smoothstep(0.80 * H, 0.90 * H, B.y) * smoothstep(0.34 * H, 0.26 * H, B.z);
      let zc = 0.205 * H + (H - B.y) * 0.30; let wy = 0.012 * smoothstep(0.68 * H, 0.95 * H, B.y);
      m = max(m, (1.0 - smoothstep(wy, wy * 1.7 + 0.002, abs(B.z - zc))) * smoothstep(0.68 * H, 0.76 * H, B.y) * step(0.0, B.z) * smoothstep(0.42 * H, 0.36 * H, B.z)); c *= 1.0 - 0.62 * m * rc.w * (0.55 + 0.6 * g2);
    }
    if (sty.w > 1.5 && rc.w > 0.0 && !fowl) {                                        // 花斑:換成區 1 的顏色
      let q = qNoise3(B * 3.1 / H + sd * 71.0) * 0.7 + qNoise3(B * 7.7 / H + sd * 13.0) * 0.3; let e = 0.012 + fw * 4.0; c = mix(c, r1.rgb * vc.rgb * 2.0, smoothstep(0.70 - 0.42 * rc.w - e, 0.70 - 0.42 * rc.w + e, q + (g2 - 0.5) * 0.05));
    }
    if (uv.x < 0.0 && !fowl) {                                          // 毛束:切成一絲絲
      let su = -uv.x; let hid = floor(su * 900.0); let h = qHash21(vec2f(hid, 3.0 + floor(sd * 9.0))); let h2 = qHash21(vec2f(floor(su * 310.0), 7.0)); let nr = 1.0 - smoothstep(0.35, 1.2, fw * 900.0);
      let tip = uv.y; let cv = mix(smoothstep(0.0, 0.055, tip) * 0.96, smoothstep(h * 0.05 + h2 * 0.035, h * 0.05 + h2 * 0.035 + 0.006, tip), nr) * mix(1.0, step(0.10, h), nr * smoothstep(0.16, 0.05, tip));
      if (cv < qIGN(px, fi) * 0.98 + 0.01) { discard; }
      let v2 = qNoise2(vec2f(su * 700.0, uv.y * 9.0)); c *= mix(1.0, 0.62 + 0.76 * v2, nr) * (0.78 + 0.44 * h2); N = normalize(n + T * (v2 - 0.5) * 1.1 * nr); N = normalize(N + V * max(0.0, 0.42 - dot(N, V))); r = mix(0.74, 0.56, nr); tr = 0.25;
    } else if (sty.x < 1.5 || (sty.x < 2.5 && reg > 0.5)) {                 // 短毛、長毛:兩層毛絲,近了才算細的(羊的臉與腿也是)
      let f1 = select(sty.y, 460.0, sty.x > 1.5); let f2 = f1 * 0.30; let k1 = 1.0 - smoothstep(0.35, 1.0, pxm * f1); let k2 = 1.0 - smoothstep(0.35, 1.0, pxm * f2); let lg = select(sty.x, 0.0, sty.x > 1.5); var sh = 0.0;
      if (k2 > 0.01) { let q = B * f2 + vec3f(g2, g, g2) * lg * 2.0; let v = qLIC(q, F, 4 + i32(lg * 3.0)); let w = qLIC(q + K * 0.5, F, 4 + i32(lg * 3.0)); c *= 1.0 + (v - 0.5) * mix(0.30, 0.80, lg) * k2; sh += (w - v) * mix(0.42, 1.0, lg) * k2; r += (v - 0.5) * 0.10; ao *= 1.0 - (0.5 - v) * mix(0.15, 0.5, lg) * k2; }
      { let v = qLIC(B * f2 * 0.30 + 3.7, F, 3); c *= 1.0 + (v - 0.5) * mix(0.17, 0.34, lg); r += (v - 0.5) * 0.12; }
      if (k1 > 0.01) { let q = B * f1; let v = qLIC(q, F, 6); let w = qLIC(q + K * 0.5, F, 6); c *= 1.0 + (v - 0.5) * 0.62 * k1; sh += (w - v) * 0.46 * k1; }
      N = normalize(n - T * sh); r = clamp(r - sty.z, 0.3, 0.95); c *= (0.88 + 0.24 * g) * (0.94 + 0.12 * g2);
    } else if (sty.x < 2.5) {                                               // 羊毛:細捲,毛團之間有深溝
      let q = B * 74.0 + vec3f(g2, g, g2) * 1.6; let a = qNoise3(q); let cr = smoothstep(0.0, 0.34, abs(a - 0.5) * 2.0); let k1 = 1.0 - smoothstep(0.0025, 0.009, pxm); var f = 0.5; var gr = vec3f(0.0);
      if (k1 > 0.01) { let h = B * 260.0 + a * 5.0; f = qNoise3(h); gr = vec3f(qNoise3(h + vec3f(0.5, 0.0, 0.0)), qNoise3(h + vec3f(0.0, 0.5, 0.0)), qNoise3(h + vec3f(0.0, 0.0, 0.5))) - f; }
      c *= mix(0.80, 1.05, cr) * (0.86 + 0.24 * g) * (0.90 + 0.20 * g2) * (1.0 + (f - 0.5) * 0.42 * k1); N = normalize(n - (gr - n * dot(gr, n)) * 0.85 * k1); r = 0.94; ao *= mix(0.72, 1.0, cr) * (1.0 + (f - 0.5) * 0.35 * k1); tr = 0.14;
    } else if (uv.x > 7.5) {                                                // 翅與尾的長羽:羽軸、斜斜的羽枝、黑羽的綠光
      let x = uv.x - 8.5; let kb = 1.0 - smoothstep(0.0006, 0.0024, max(abs(du.y), abs(dv.y))); let bb = qNoise2(vec2f((uv.y + abs(x) * 0.022) * 820.0, 5.0 + step(0.0, x) * 9.0)); let dk = 1.0 - smoothstep(0.008, 0.024, dot(c, vec3f(0.33)));
      c *= (1.0 + (bb - 0.5) * 0.45 * kb) * (1.0 - 0.22 * smoothstep(0.28, 0.50, abs(x))) * (1.0 + 0.5 * smoothstep(0.055, 0.025, abs(x))); c += vec3f(0.002, 0.012, 0.008) * dk * smoothstep(0.35, 0.95, nv) * (0.4 + g2); N = normalize(n + T * (x * 0.55 + (bb - 0.5) * 0.25 * kb)); r = 0.46;
    } else {                                                                // 體羽:像瓦片一樣疊著,前面的蓋住後面的;頸與腹是細軟的短羽。sty.z 羽片的對比,sty.w 頸的高度
      let soft = clamp(smoothstep(sty.w, sty.w * 1.12, B.y) + smoothstep(-0.05, -0.75, n.y) * 0.85, 0.0, 1.0) * step(reg, 3.5); let q0 = uv * vec2f(sty.y, sty.y * 1.35);
      let q = q0 + (vec2f(qNoise2(q0 * 0.43 + 3.0), qNoise2(q0 * 0.43 + 17.0)) - 0.5) * 1.0; let r0 = floor(q.y); let k1 = (1.0 - smoothstep(0.25, 0.8, fw * sty.y * 1.35)) * sty.z * (1.0 - soft); let o1 = 0.5 * (r0 - 2.0 * floor(r0 * 0.5)); let o0 = 0.5 - o1; let kb = 1.0 - smoothstep(0.0008, 0.0026, fw);
      let xu = q.x + o0; let xd = q.x + o1; var x = fract(xu) - 0.5; var id = vec2f(floor(xu), r0 - 1.0); let yu = q.y - r0 + 1.0; let bb = qNoise2(vec2f(uv.x * 1500.0 + abs(x) * 50.0, uv.y * 210.0 - abs(x) * 24.0)); let tu = 1.94 - 2.1 * x * x - 0.34 * qHash21(id + 5.0) + (bb - 0.5) * 0.26 * kb; var y = yu * 0.5; var d = tu - yu; var sh = 0.0;
      if (d < 0.0) { sh = exp(d * 4.0); x = fract(xd) - 0.5; id = vec2f(floor(xd), r0); y = (q.y - r0) * 0.5; d = 1.0; }
      let h = qHash21(id + 3.0); let ks = 1.0 - smoothstep(0.35, 1.0, pxm * 330.0); var st = 0.5; var s2 = 0.5; if (ks > 0.01) { let w = B * 330.0; st = qLIC(w, F, 5); s2 = qLIC(w + K * 0.5, F, 5); }
      if (rc.w > 0.0 && reg < 0.5) { c = mix(c, r1.rgb * vc.rgb * 2.0, rc.w * 1.5 * smoothstep(0.40, 0.62, y) * smoothstep(0.44, 0.10, abs(x)) * smoothstep(0.20, 0.50, h) * (1.0 - 0.75 * soft) * (1.0 - smoothstep(0.25, 0.8, fw * sty.y * 1.35))); }
      c *= 1.0 + k1 * ((h - 0.5) * 0.26 - 0.40 * sh - 0.12 * smoothstep(0.16, 0.0, d) + 0.12 * smoothstep(0.06, 0.0, abs(x)) * step(d, 0.99)) + kb * (bb - 0.5) * 0.18 * (1.0 - soft) + (st - 0.5) * mix(0.16, 0.42, soft) * ks;
      ao *= 1.0 - 0.38 * sh * k1; N = normalize(n + T * (x * 0.46 * k1 - (s2 - st) * mix(0.20, 0.75, soft) * ks)); r = 0.60 + 0.10 * h + 0.14 * soft; c *= 0.90 + 0.20 * g;
    }
    // 塵土與輪廓絨光
    let dust = select(smoothstep(0.34 * H, 0.0, B.y) * 0.34 * (0.5 + g2), 0.0, fowl); c = mix(c, vec3f(0.27, 0.205, 0.135) * (0.6 + 0.8 * dot(c, vec3f(0.33)) + 0.2), dust * step(reg, 0.5) + dust * 0.4 * step(0.5, reg));
    let rim = pow(1.0 - clamp(dot(N, V), 0.0, 1.0), 3.0); c *= 1.0 + 0.55 * rim * (1.0 - 0.5 * step(0.5, reg)); tr = max(tr, 0.10);
  } else if (reg < 2.5) {                                                   // 蹄、角
    let q = qNoise2(vec2f(atan2(n.x, n.z) * 14.0, B.y * 30.0)); let w = qNoise2(vec2f(3.0, B.y * 420.0)); c *= (0.70 + 0.55 * q) * (0.90 + 0.2 * w * (1.0 - smoothstep(0.0008, 0.003, fw))); r = 0.50; let dust = smoothstep(0.07, 0.0, B.y) * 0.5; c = mix(c, vec3f(0.24, 0.185, 0.12), dust); r = mix(r, 0.9, dust);
  } else if (fowl && reg < 3.5) {                                           // 冠與肉垂
    let q = qNoise3(B * 900.0); c *= 0.80 + 0.40 * q; N = normalize(n + (vec3f(q, qNoise3(B * 900.0 + 7.0), q) - 0.5) * 0.35); r = 0.48; tr = 0.55;
  } else if (reg < 3.5) {                                                   // 布
    let t = uv * 2.4; let w = qLayerC(tc, s, t, ${LAYER.linen}, du * 2.4, dv * 2.4); let q = qLayerN(tn, s, t, ${LAYER.linen}, du * 2.4, dv * 2.4); c *= clamp(dot(w, vec3f(0.333)) / 0.62, 0.5, 1.4) * (0.72 + 0.5 * qFbm2(uv * 4.0 + sd * 9.0, 3)); N = qBump(n, dPx, dPy, du, dv, q.xy, 0.8); r = 0.92; tr = 0.06;
  } else if (reg < 4.5) {                                                   // 皮繩
    let f = qFbm2(uv * vec2f(150.0, 26.0), 2); let q = qNoise2(uv * vec2f(420.0, 420.0)); c *= (0.62 + 0.6 * f) * (0.9 + 0.2 * q); r = 0.50 + 0.2 * f;
  } else if (reg < 5.5) {                                                   // 貨物:由 uv 的正負選料
    let u2 = abs(uv);
    if (uv.x >= 0.0 && uv.y >= 0.0) { let t = u2 * 3.4; let w = qLayerC(tc, s, t, ${LAYER.hessian}, du * 3.4, dv * 3.4); let q = qLayerN(tn, s, t, ${LAYER.hessian}, du * 3.4, dv * 3.4); c *= mix(1.0, clamp(dot(w, vec3f(0.333)) / 0.36, 0.45, 1.6), 0.6) * (0.70 + 0.55 * qFbm2(uv * 5.0 + sd * 5.0, 3)); N = qBump(n, dPx, dPy, du, dv, q.xy, 0.7); r = 0.93; }
    else if (uv.x < 0.0 && uv.y >= 0.0) {                                   // 編簍
      let q = u2 * vec2f(26.0, 44.0); let cell = floor(q); let f = fract(q) - 0.5; let odd = fract((cell.x + cell.y) * 0.5) * 2.0; let k = 1.0 - smoothstep(0.25, 0.8, fw * 44.0); let w = mix(sqrt(max(1.0 - f.y * f.y * 3.4, 0.0)) * (0.62 + 0.38 * cos(f.x * 3.14)), sqrt(max(1.0 - f.x * f.x * 3.4, 0.0)) * (0.62 + 0.38 * cos(f.y * 3.14)), step(0.5, odd));
      c *= mix(0.62, 0.22 + 0.90 * w, k) * (0.70 + 0.6 * qHash21(cell + select(vec2f(0.0, 51.0), vec2f(17.0, 0.0), odd > 0.5))) * (0.8 + 0.4 * g2); var b = a0 * du.y + b0 * dv.y; b = b * inverseSqrt(max(dot(b, b), 1e-20)); N = normalize(n + (T * f.x * select(0.3, 1.0, odd > 0.5) + b * f.y * select(1.0, 0.3, odd > 0.5)) * 1.2 * k); r = 0.72; ao *= mix(0.8, 0.45 + 0.6 * w, k);
    } else if (uv.x >= 0.0) { let t = u2 * 1.2; let w = qLayerC(tc, s, t, ${LAYER.mat}, du * 1.2, dv * 1.2); let q = qLayerN(tn, s, t, ${LAYER.mat}, du * 1.2, dv * 1.2); c *= clamp(dot(w, vec3f(0.333)) / 0.34, 0.4, 1.7) * (0.75 + 0.5 * g); N = qBump(n, dPx, dPy, abs(du), abs(dv), q.xy, 1.0); r = 0.85; }
    else { let f = qFbm2(u2 * vec2f(130.0, 30.0), 3); c *= 0.45 + 1.1 * f; r = 0.62; N = normalize(n + (f - 0.5) * 0.9 * T); }  // 炭
  } else if (reg < 6.5) {                                                   // 眼:映著天光
    let R = reflect(-V, n); let sk = smoothstep(0.06, 0.34, R.y) * (1.0 - smoothstep(0.55, 0.90, R.y)); c = c * (0.65 + 0.7 * nv) + vec3f(0.46, 0.53, 0.60) * sk * 0.15 + vec3f(0.85) * smoothstep(0.972, 0.992, dot(R, normalize(vec3f(R.x * 0.55, 0.42, R.z * 0.55) + vec3f(0.25, 0.0, 0.20)))); r = 0.12;
  }
  else {                                                                    // 木(v ≥ 0)與鐵(v < 0)
    if (uv.y >= 0.0) { let t = uv * 0.9; let w = qLayerC(tc, s, t, ${LAYER.timber}, du * 0.9, dv * 0.9); let q = qLayerN(tn, s, t, ${LAYER.timber}, du * 0.9, dv * 0.9); c *= clamp(dot(w, vec3f(0.333)) / 0.15, 0.35, 1.9); N = qBump(n, dPx, dPy, du, dv, q.xy, 0.9); r = 0.60; }
    else { let f = qFbm2(uv * 60.0, 3); c *= 0.6 + 0.8 * f; r = 0.30 + 0.35 * f; tr = -0.9; }
  }
  return mat3x3f(max(c, vec3f(0.0)), N, vec3f(clamp(r, 0.04, 1.0), clamp(ao, 0.0, 1.0), tr));
}`, [wLayerC(), wLayerN, wBump, wFbm2, wNoise2, wNoise3, wIGN, wLIC]);
let _wa = null;

// 種類與預設容量。毛型、光澤、各細度的距離寫在資料檔的 meta(style、lodFar),由 pipeline/blender/animals.py 的 LOOK 決定
export const KINDS = { donkey: 48, horse: 20, ox: 20, camel: 12, pig: 20, dog: 16, sheep: 24, hen: 32, rooster: 8, goose: 24 };

// ── 毛色 ── 每種一串 [權重, 名字, {區號: sRGB}, 花紋強度];取用時換成線性
const lin = (h, k = 0) => { const c = new THREE.Color(h), l = 0.2126 * c.r + 0.7152 * c.g + 0.0722 * c.b; return [c.r + (l - c.r) * k, c.g + (l - c.g) * k, c.b + (l - c.b) * k]; };
const RAW = {
  donkey: [[4, '灰褐', { 0: '#84766a', 1: '#2c2521', 2: '#4a423b' }, 0.9], [3, '深褐', { 0: '#5d4c40', 1: '#1f1916', 2: '#3b332e' }, 0.55], [2, '青灰', { 0: '#746e69', 1: '#26221f', 2: '#46413c' }, 0.8], [2, '烏', { 0: '#3c322c', 1: '#171311', 2: '#302a26' }, 0.2], [1, '沙黃', { 0: '#97805f', 1: '#4a3a2a', 2: '#554a3e' }, 1]],
  horse: [[3, '棗騮', { 0: '#6f4731', 1: '#17120f', 2: '#35302b' }], [3, '黃驃', { 0: '#a99170', 1: '#1c1613', 2: '#463e36' }], [2, '栗', { 0: '#774d35', 1: '#5f3c28', 2: '#4c4239' }], [2, '白', { 0: '#c3baa9', 1: '#575049', 2: '#6a6156' }], [2, '烏騅', { 0: '#332b27', 1: '#110e0d', 2: '#2b2724' }], [1, '青驄', { 0: '#8d8983', 1: '#2a2725', 2: '#45403b' }, 0.18]],
  ox: [[5, '黃', { 0: '#98724a', 1: '#46342a', 2: '#5a4c3e' }], [3, '赤', { 0: '#7f5538', 1: '#36281f', 2: '#4a3d33' }], [2, '淡黃', { 0: '#ab8c66', 1: '#574537', 2: '#6a5b4a' }], [2, '褐', { 0: '#5c4535', 1: '#241b17', 2: '#3a312a' }], [1, '花', { 0: '#bfb097', 1: '#6b482f', 2: '#5a4c3e' }, 0.55]],
  camel: [[3, '沙棕', { 0: '#97795a', 1: '#46342a', 2: '#3c332c' }], [2, '深棕', { 0: '#7c6048', 1: '#33271f', 2: '#352d27' }], [1, '淡', { 0: '#aa9170', 1: '#614a37', 2: '#463c33' }]],
  pig: [[4, '黑', { 0: '#38322e', 1: '#171412', 2: '#4a433c' }], [3, '灰褐', { 0: '#5b4f46', 1: '#211c19', 2: '#544b43' }], [2, '花', { 0: '#b8a28c', 1: '#2b2624', 2: '#5a5047' }, 0.55]],
  dog: [[4, '黃', { 0: '#b1854f', 1: '#4a3524', 2: '#2b2522' }], [2, '黑', { 0: '#2b2624', 1: '#1a1615', 2: '#211d1b' }], [2, '黃白', { 0: '#c4b49a', 1: '#8d6236', 2: '#352d28' }, 0.5], [1, '灰', { 0: '#7d7264', 1: '#3a332d', 2: '#2b2623' }]],
  sheep: [[5, '白', { 0: '#cfc3ab', 1: '#c4b59c', 2: '#4a423a' }], [2, '黑頭', { 0: '#cabda4', 1: '#2f2925', 2: '#2b2724' }], [1, '褐', { 0: '#8f7a61', 1: '#4d3b2d', 2: '#3a322c' }]],
  hen: [[4, '麻', { 0: '#86603e', 1: '#43301f', 2: '#a98a45', 3: '#a5301f' }, 0.55], [3, '黃', { 0: '#b58548', 1: '#5b3f25', 2: '#b8923f', 3: '#a83021' }], [2, '黑', { 0: '#2a2423', 1: '#141213', 2: '#5a5148', 3: '#952a1f' }], [2, '白', { 0: '#cfc5b0', 1: '#b9ad97', 2: '#b8923f', 3: '#ab3324' }]],
  rooster: [[3, '紅', { 0: '#41251a', 1: '#14191a', 2: '#b08a3e', 3: '#ad2c1c', 4: '#7a3118', 5: '#b8692a' }], [1, '烏', { 0: '#1f1c1f', 1: '#12171a', 2: '#4f4a44', 3: '#a32a1c', 4: '#241d1f', 5: '#5a3a22' }], [1, '金', { 0: '#6d3f1f', 1: '#1d2020', 2: '#b8923f', 3: '#b03020', 4: '#8a4a1f', 5: '#cf9440' }]],
  goose: [[4, '白', { 0: '#d8d2c4', 1: '#cfc8b8', 2: '#c98434' }], [3, '灰', { 0: '#94877a', 1: '#5b4d42', 2: '#4a3f37' }]],
};
const EYE = lin('#3a2416'), EYES = { camel: '#2c1c12', goose: '#3d5566', hen: '#b0672a', rooster: '#c0722c', sheep: '#8a6a35', dog: '#4a2c18' };
const DYES = ['#7b392b', '#3b4a59', '#8a6a3f', '#5a4a3e', '#6b3f34', '#49543f', '#9a8768'], LEATHER = ['#4a3324', '#3a2820', '#5a4030'], ROPE = ['#9b8056', '#8a7048', '#a88f66'], WOOD = ['#7d5c3e', '#6a4b34', '#8a6a48'], LACQUER = ['#3a2820', '#5e3025', '#2b211c'], SACK = ['#a98c60', '#9a7c54', '#b59a6d'];
const COLORS = Object.fromEntries(Object.entries(RAW).map(([k, l]) => [k, l.map(([w, name, c, p = 0]) => ({ w, name, pattern: p, ...Object.fromEntries(Object.entries(c).map(([r, h]) => [r, lin(h, r < 2 ? 0.16 : 0)])), 6: EYES[k] ? lin(EYES[k]) : EYE }))]));
export const COATS = COLORS;
const pickOf = (a, r) => a[Math.min(a.length - 1, Math.floor(r() * a.length))];
// 隨機挑一身:毛色加鞍具顏色(依變體);回傳可直接給 spawn 的 colors。name 指定毛色名
export function pickCoat(kind, r = Math.random, { variant = '', name = null } = {}) {
  const L = COLORS[kind]; let q = r() * L.reduce((s, c) => s + c.w, 0), c = L[0]; for (const e of L) { if (name ? e.name === name : (q -= e.w) <= 0) { c = e; break; } }
  const v = 0.86 + 0.28 * r(), t = (r() - 0.5) * 0.10, o = { pattern: c.pattern * (0.6 + 0.6 * r()) }; for (const k in c) if (k >= '0' && k <= '7') { const m = k < '2' || k === '4' || k === '5' ? v : 1; o[k] = [c[k][0] * m * (1 + t), c[k][1] * m, c[k][2] * m * (1 - t)]; }
  if (['donkey', 'horse', 'ox', 'camel'].includes(kind)) { const saddle = variant === 'saddle'; o[3] = lin(pickOf(DYES, r)); o[4] = lin(pickOf(saddle ? LEATHER : ROPE, r)); o[5] = lin(kind === 'horse' ? '#a5301f' : pickOf(SACK, r)); o[7] = lin(pickOf(kind === 'horse' ? LACQUER : WOOD, r)); }
  return o;
}

const _q = new THREE.Quaternion(), _r = new THREE.Quaternion(), _e = new THREE.Euler(), _v = new THREE.Vector3(), _w = new THREE.Vector3(), _t = new THREE.Vector3();
export class AnimalCrowd extends SkinnedCrowd {
  // style、lodFar 不給就用資料檔裡的。style:[毛型 0 短毛 1 長毛 2 羊毛 3 羽, 每公尺根數, 光澤, 花紋種類];羽的後兩項是羽片對比與頸的高度
  constructor(S, model, { capacity = 16, style = model.meta.style ?? [0, 480, 0.2, 0], lodFar = model.meta.lodFar ?? [9, 24, 62, 320], shadowFar = 110 } = {}) {
    super({ renderer: S.renderer, scene: S.scene, casters: S.casters, model, capacity, lodFar, shadowFar, fur: true });
    // 隨種類不同的數(骨數、肩高、毛型)一律走 uniform:各種動物產生同一份 WGSL,共用一條管線
    const cap = capacity, id = attribute('iId', 'uint'), base = id.mul(uniform(model.nb * 3, 'uint')), J = attribute('joints', 'vec4'), W = attribute('weights', 'vec4'), p4 = vec4(positionGeometry, 1);
    const wp = wSkinA({ M: this.nOut, base, j: J, w: W, p: p4 }), pv = wSkinA({ M: this.nPrev, base, j: J, w: W, p: p4 }), wn = wSkinA({ M: this.nOut, base, j: J, w: W, p: vec4(normalGeometry, 0) });
    const reg = attribute('region', 'vec4').x.mul(255), col = storage(this.bCol, 'vec4', cap * 8).toReadOnly(), rc = col.element(id.mul(8).add(uint(reg.add(0.5)))), r1 = col.element(id.mul(8).add(1));
    const s = wAnimal()({ tc: texture(mats.c), tn: texture(mats.n), s: sampler(mats.c), P: varying(wp), n0: varying(wn), uv: varying(attribute('uv', 'vec2')), vc: varying(attribute('color', 'vec4')), rc: varying(vec4(rc)), r1: varying(vec4(r1)), reg: varying(reg), B: varying(positionGeometry), cam: uCamPos, sd: varying(float(id).mul(0.61803).fract()), sty: uniform(new THREE.Vector4(...style)), H: uniform(model.meta.height ?? 1), px: screenCoordinate.xy, fi: uFrame }).toVar();
    const m = this.mat, q = s.element(2); m.side = THREE.DoubleSide; m.vertexNode = clipOf(wp); m.fragmentNode = lit({ wp, prev: pv, burn: false, albedo: s.element(0), normal: s.element(1), rough: q.x, ao: q.y, trans: q.z.max(0), metal: q.z.negate().max(0) }); m.needsUpdate = true; this.dmat.vertexNode = clipOf(wp); this.dmat.needsUpdate = true;
    this.onEvent = null;   // (編號, 事件名, 個體) ⇒ 腳步、啄地、打鳴,給音效用;只報 eventFar 公尺內的
    this.eventFar = 30;
  }
  // colors 可直接用 pickCoat(),也可只給幾區,沒給的(鞍、繩、貨…)自己配;pattern(0~1):花紋強度(驢的背線肩十字、馬牛豬狗的花斑)
  spawn(o) { const c = o.colors ?? {}, d = KINDS[this.model.name] ? pickCoat(this.model.name, rng(this.n * 7919 + 13), { variant: o.variant }) : {}, i = super.spawn({ ...o, colors: { ...d, ...c } }); this.colors[i * 32 + 3] = o.pattern ?? c.pattern ?? (c[0] ? 0 : d.pattern) ?? 0; return i; }
  // 骨頭上一點現在的世界位置與朝向。what:錨點名(seat hands footL traceL lead …)或 { bone, p }。out:{ p, q, yaw, pitch, roll },可直接給騎士的 move()
  at(i, what, out = { p: new THREE.Vector3(), q: new THREE.Quaternion() }) {
    const o = this.items[i], M = this.model, A = M.anim, nb = M.nb, a = typeof what === 'string' ? (M.meta.anchors?.[o.variant]?.[what] ?? M.meta.anchors?.all?.[what]) : [...what.p, what.bone]; if (!a) throw new Error(`${M.name} 沒有錨點 ${what}`);
    const b = M.boneIndex[a[3]], J = M.joint[b], jp = (k, q, v) => { q.set(A[k], A[k + 1], A[k + 2], A[k + 3]).normalize(); return v.set(J[0], J[1], J[2]).applyQuaternion(q).add(_t.set(A[k + 4], A[k + 5], A[k + 6])); }, mix = (q, p, q2, p2, t) => { if (q.dot(q2) < 0) q2.set(-q2.x, -q2.y, -q2.z, -q2.w); q.set(q.x + (q2.x - q.x) * t, q.y + (q2.y - q.y) * t, q.z + (q2.z - q.z) * t, q.w + (q2.w - q.w) * t).normalize(); p.lerp(p2, t); };
    // 內插關節位置(與 GPU 一致)
    const get = (k, q, v) => { const c = k.c, f = Math.floor(k.t), g = c.loop ? (f + 1) % c.count : Math.min(c.count - 1, f + 1); jp(((c.start + f) * nb + b) * 8, q, v); jp(((c.start + g) * nb + b) * 8, _r, _v); mix(q, v, _r, _v, k.t - f); };
    const q = out.q, p = out.p; if (o.a) get(o.a, q, p); else { q.identity(); p.set(...J); }
    if (o.b) { const w = 1 - Math.min(1, o.fadeT / o.fade), k = w * w * (3 - 2 * w); if (k > 0) { get(o.b, _q, _w); mix(q, p, _q, _w, k); } }
    p.add(_v.set(a[0] - J[0], a[1] - J[1], a[2] - J[2]).applyQuaternion(q)); _q.setFromEuler(_e.set(o.pitch, o.yaw, o.roll, 'YXZ')); p.multiplyScalar(o.scale).applyQuaternion(_q); p.x += o.x; p.y += o.y; p.z += o.z; q.premultiply(_q); _e.setFromQuaternion(q, 'YXZ'); out.yaw = _e.y; out.pitch = _e.x; out.roll = _e.z; return out;
  }
  update(dt, camera, lodScale = 1) {
    if (this.onEvent) for (const o of this.items) o.t0 = o.a?.t ?? 0;
    super.update(dt, camera, lodScale);
    if (this.onEvent) for (let i = 0; i < this.n; i++) { const o = this.items[i], k = o.a; if (o.hide || !k || !k.c.events.length || this.dist[i] > this.eventFar) continue; const a = o.t0, b = k.t; if (a === b) continue; for (const [f, name] of k.c.events) if (b > a ? f > a && f <= b : f > a || f <= b) this.onEvent(i, name, o); }
  }
}

// 一次備好各種。capacities:{ donkey: 40, … },沒寫的用預設,寫 0 的不載。回傳 { donkey, horse, …, update(dt, camera), pick(kind, 選項) }
export async function createAnimals(S, capacities = {}) {
  const names = Object.keys(KINDS).filter(k => capacities[k] !== 0), out = {}; await Promise.all(names.map(async k => { out[k] = new AnimalCrowd(S, await loadSkin('./assets/animals/' + k), { capacity: capacities[k] ?? KINDS[k] }); }));
  out.pick = pickCoat; out.update = (dt, camera, lodScale = 1) => { for (const k of names) if (out[k].n) out[k].update(dt, camera, lodScale); }; return out;
}
