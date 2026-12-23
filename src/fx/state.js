// 災難場面的共用狀態:動態光、燒焦的範圍、衝擊波,放進每幀常數貼圖,所有材質都讀得到。
// 平時三樣都是零,著色器讀一格就離開,不影響平常的速度。
import * as THREE from 'three/webgpu';
import { texture, samplerComparison, uniform, wgslFn } from 'three/tsl';
import { frame, wNoise3, wNoise2, wIGN } from '../core/frame.js';

// 欄位:HEAD [光數, 燒焦數, 有影的強光 0/1, 衝擊波數];LIGHT 每盞兩格 [位置, 範圍][顏色, 光源半徑²];BURN 每處兩格 [中心, 半徑][秒數, 餘溫 0~1, 種類(0 地、1 屋), 種子]
// BOLT [位置, 半徑²][顏色, 陰影格寬] 加四格矩陣;SHOCK 每道兩格 [中心, 秒數][強度, 半徑係數, 次方, 1/次方];RING 每圈塵牆四格(見 surge.js)
export const K = { HEAD: 160, LIGHT: 161, BOLT: 217, WAVE: 232, GLOW: 240, BURN: 256, SHOCK: 300, RINGN: 319, RING: 320 }, MAXL = 16, MAXB = 20, MAXS = 8, MAXW = 6;

// 衝擊波走多遠:半徑 = A × 秒^POW。剛開始極快,越遠越慢;塵牆、折射、草木、人群、音效都照這條算
export const POW = 0.46, WAVE_A = 60, waveR = (A, t) => t > 0 ? A * t ** POW : 0, waveT = (A, r) => (Math.max(0, r) / A) ** (1 / POW);

export const fx = {
  surge: { tex: null, Z: uniform(new THREE.Vector4(10, 20, 30, 1e4)) },   // 塵牆(surge.js):四個距離各累加到多少
  lights: [], burns: [], shocks: [], waves: [], bolt: null, dust: 0, expo: 0.16, gain: 1,   // dust:空氣裡的塵(火光的光暈靠它)
  // 每幀一次,寫進常數貼圖。燈照重要性(亮度除以到鏡頭的距離)取前幾盞
  commit(cam, dt) {
    const G = this.gain;   // 火光照畫面的曝光縮放:夜裡曝光高,同樣的火不必那麼亮
    const L = this.lights; if (L.length > MAXL) { for (const l of L) l.k = (l.r + l.g + l.b) / (400 + (l.x - cam.x) ** 2 + (l.y - cam.y) ** 2 + (l.z - cam.z) ** 2); L.sort((a, b) => b.k - a.k); }
    const n = Math.min(MAXL, L.length); for (let i = 0; i < n; i++) { const l = L[i]; frame.set(K.LIGHT + i * 2, l.x, l.y, l.z, l.range); frame.set(K.LIGHT + i * 2 + 1, l.r * G, l.g * G, l.b * G, l.size * l.size); }
    // 剛燒開的逐處算,攤開之後蓋進焦痕圖(scar.js),不佔名額;城樓高處的留著,太多了才把最舊的蓋下去
    if (this.scar) { this.scar.tick(dt); let n = 0; for (const b of this.burns) if (!b.baked) { n++; if (b.age > 0.21 && this.scar.fits(b)) { this.scar.burn(b); b.baked = true; } } for (const b of this.burns) if (n > MAXB - 4 && !b.baked && b.age > 0.21) { this.scar.burn(b); b.baked = true; n--; } }
    const B = this.burns.filter(b => !b.baked), m = Math.min(MAXB, B.length); for (let i = 0; i < m; i++) { const b = B[B.length - m + i]; frame.set(K.BURN + i * 2, b.x, b.y, b.z, b.R * Math.min(1, b.age * 5 + 0.05)); frame.set(K.BURN + i * 2 + 1, b.age, b.heat * Math.min(1, b.age * 0.6), b.type, b.seed); }
    const S = this.shocks, q = Math.min(MAXS, S.length); for (let i = 0; i < q; i++) { const s = S[S.length - q + i]; frame.set(K.SHOCK + i * 2, s.x, s.y, s.z, s.age); frame.set(K.SHOCK + i * 2 + 1, s.k, s.A, POW, 1 / POW); }
    const W = this.waves, w = Math.min(MAXW, W.length); for (let i = 0; i < w; i++) { const o = W[i]; frame.set(K.WAVE + i, o.x, o.z, o.age, o.k); } frame.set(K.GLOW, w, 0.0005 + this.dust * 0.0016, 0.26 / this.expo, G);
    const b = this.bolt; frame.set(K.HEAD, n, m, b ? 1 : 0, q); if (b) { frame.set(K.BOLT, b.x, b.y, b.z, b.size * b.size); frame.set(K.BOLT + 1, b.r * G, b.g * G, b.b * G, b.shadow ? 1 : 0); }
  },
};

// 有影子的強光(墜落中的隕石、剛炸開的火球)的陰影圖
export const BOLT_SIZE = 2048;
const depth = new THREE.DepthTexture(BOLT_SIZE, BOLT_SIZE, THREE.FloatType); depth.compareFunction = THREE.GreaterEqualCompare; depth.minFilter = depth.magFilter = THREE.LinearFilter; export const boltDepth = depth;
export const boltNodes = () => ({ sm: texture(depth), sc: samplerComparison(depth) });

// 一盞光打在表面上。l 朝光、n 法線、v 朝鏡頭
const wPoint = wgslFn(/* wgsl */`
fn qPoint(A: vec3f, R: f32, M: f32, T: f32, n: vec3f, v: vec3f, l: vec3f) -> vec3f {
  let nl = dot(n, l); let h = normalize(l + v); let nh = clamp(dot(n, h), 0.0, 1.0); let vh = clamp(dot(v, h), 0.0, 1.0); let nv = max(dot(n, v), 0.05); let c = clamp(nl, 0.0, 1.0);
  let a = max(R * R, 0.02); let a2 = a * a; let d = a2 / (3.14159 * pow(nh * nh * (a2 - 1.0) + 1.0, 2.0) + 1e-6); let f0 = mix(vec3f(0.04), A, M); let f9 = max(vec3f(clamp(1.25 * (1.0 - R) + 0.05, 0.0, 1.0)), f0); let fr = f0 + (f9 - f0) * pow(1.0 - vh, 5.0);
  return A * (1.0 - M) * 0.3183 * (c + T * clamp(-nl * 0.8 + 0.2, 0.0, 1.0)) + fr * d * c * 0.25 / max(mix(c * nv, 0.5 * (c + nv), a), 0.05);
}`);

export const wFxLit = wgslFn(/* wgsl */`
fn qFxLit(F: texture_2d<f32>, sm: texture_depth_2d, sc: sampler_comparison, P: vec3f, n: vec3f, v: vec3f, A: vec3f, R: f32, M: f32, T: f32, px: vec2f) -> vec3f {
  let H = textureLoad(F, vec2i(${K.HEAD}, 0), 0); var o = vec3f(0.0); let c = i32(H.x);
  for (var i = 0; i < c; i++) {
    let a = textureLoad(F, vec2i(${K.LIGHT} + i * 2, 0), 0); let d = a.xyz - P; let r2 = dot(d, d); if (r2 > a.w * a.w) { continue; }
    let b = textureLoad(F, vec2i(${K.LIGHT + 1} + i * 2, 0), 0); let w = 1.0 - r2 / (a.w * a.w); o += qPoint(A, max(R, 0.35), M, T, n, v, d / sqrt(max(r2, 1e-4))) * b.rgb * (w * w / (r2 + b.w));
  }
  if (H.z > 0.5) {
    let a = textureLoad(F, vec2i(${K.BOLT}, 0), 0); let b = textureLoad(F, vec2i(${K.BOLT + 1}, 0), 0); let d = a.xyz - P; let r2 = dot(d, d); let l = d / sqrt(r2); var s = 1.0;
    if (b.w > 0.5) {
      let m0 = textureLoad(F, vec2i(${K.BOLT + 2}, 0), 0); let m1 = textureLoad(F, vec2i(${K.BOLT + 3}, 0), 0); let m2 = textureLoad(F, vec2i(${K.BOLT + 4}, 0), 0); let m3 = textureLoad(F, vec2i(${K.BOLT + 5}, 0), 0);
      let p = P + n * 0.10 + l * 0.12; let q = m0 * p.x + m1 * p.y + m2 * p.z + m3; let u = vec2f(q.x, -q.y) / q.w * 0.5 + 0.5;
      if (q.w > 0.0 && all(u > vec2f(0.002)) && all(u < vec2f(0.998))) { let nz = qIGN(px, textureLoad(F, vec2i(2, 0), 0).w) * 6.2831853; s = 0.0; for (var k = 0; k < 8; k++) { let r = sqrt((f32(k) + 0.5) / 8.0) * 1.9 / ${BOLT_SIZE}.0; let t = nz + f32(k) * 2.3999632; s += textureSampleCompareLevel(sm, sc, u + r * vec2f(cos(t), sin(t)), q.z / q.w); } s *= 0.125; }
    }
    if (s > 0.0) { o += qPoint(A, R, M, T, n, v, l) * b.rgb * (s / (r2 + a.w)); }
  }
  return o;
}`, [wPoint, wIGN]);

// 燒焦與餘燼:[顏色, 粗糙][自發光, 焦的程度]
export const wBurn = wgslFn(/* wgsl */`
fn qBurn(F: texture_2d<f32>, P: vec3f, A0: vec3f, R: f32, ct: texture_3d<f32>, cs: sampler, O: vec4f, D: vec4f, sc: texture_2d<f32>, ss: sampler, W: vec4f) -> mat4x4f {
  let H = textureLoad(F, vec2i(${K.HEAD}, 0), 0); let c = i32(H.y); var k = 0.0; var e = 0.0; var A = A0; if (c == 0 && D.w < 0.5 && W.x < 0.5) { return mat4x4f(vec4f(A, R), vec4f(0.0), vec4f(0.0), vec4f(0.0)); }
  for (var i = 0; i < c; i++) {
    let a = textureLoad(F, vec2i(${K.BURN} + i * 2, 0), 0); let d = P - a.xyz; let b = textureLoad(F, vec2i(${K.BURN + 1} + i * 2, 0), 0); let g = b.z < 0.5; let r = select(length(d), length(vec3f(d.x, d.y * 0.6, d.z)), g) / a.w; if (r > 1.7) { continue; }
    let n = qNoise3(P * 0.8 + b.w) * 0.55 + qNoise3(P * 2.9 + b.w) * 0.30 + qNoise3(P * 9.0) * 0.15; let ang = atan2(d.z, d.x); let ray = select(0.0, (qNoise2(vec2f(ang * 5.5 + b.w, 1.5)) * 0.65 + qNoise2(vec2f(ang * 17.0, 4.5)) * 0.35 - 0.42) * 0.85, g);
    let q = smoothstep(1.12, 0.42, r + (n - 0.5) * 0.75 - ray); k = max(k, q);
    let cr = qNoise3(P * 3.7 + 11.0); let vein = smoothstep(0.075, 0.0, abs(cr - 0.5)) * smoothstep(0.35, 0.65, qNoise3(P * 1.3 + 5.0)); let hot = b.y * smoothstep(select(0.95, 0.62, g), 0.12, r) * (0.7 + 0.3 * sin(b.x * 5.0 + n * 40.0)); e = max(e, hot * (vein * 1.0 + 0.9 * smoothstep(0.66, 0.80, qNoise3(P * 6.3))));
  }
  // 焦痕圖:離中心多近、餘燼還剩幾成。外面一圈草葉先烤黃
  if (W.x > 0.5) { let s = textureSampleLevel(sc, ss, (P.xz + vec2f(320.0, 240.0)) / vec2f(640.0, 400.0), 0.0); if (s.x > 0.004) {
    let n = qNoise3(P * 0.8 + 7.0) * 0.55 + qNoise3(P * 2.9 + 7.0) * 0.30 + qNoise3(P * 9.0) * 0.15; let r = 1.7 - s.x + max(P.y - 9.0, 0.0) * 0.05; let q = smoothstep(1.12, 0.42, r + (n - 0.5) * 0.75); k = max(k, q);
    let dry = smoothstep(1.62, 0.98, r + (n - 0.5) * 0.5) * smoothstep(0.55, 0.32, A.b / max(A.g, 1e-3)); if (dry > 0.0) { let l = dot(A, vec3f(0.3, 0.6, 0.1)); A = mix(A, l * mix(vec3f(1.62, 1.08, 0.46), vec3f(0.62, 0.42, 0.24), smoothstep(1.25, 0.85, r + (n - 0.5) * 0.4)), dry * 0.88); }
    let h = clamp((s.y - W.y) / 80.0, 0.0, 1.0); if (h > 0.0) { let cr = qNoise3(P * 3.7 + 11.0); let vein = smoothstep(0.075, 0.0, abs(cr - 0.5)) * smoothstep(0.35, 0.65, qNoise3(P * 1.3 + 5.0)); let hot = s.z * h * min(1.0, (1.0 - h) * 48.0) * (0.7 + 0.3 * sin(h * 400.0 + n * 40.0)); var g = vein + 0.9 * smoothstep(0.66, 0.80, qNoise3(P * 6.3));
      // 大坑:底下是一道道大裂縫,燙的地方聚成一灘一灘,細碎的火星少
      let dp = clamp(s.w - 1.0, 0.0, 1.0); if (dp > 0.0) { let w = P.xz + (vec2f(qNoise2(P.xz * 0.35), qNoise2(P.xz * 0.35 + 19.0)) - 0.5) * 3.2; let c1 = abs(qNoise2(w * 0.42) - 0.5); let c2 = abs(qNoise2(w * 1.15 + 7.0) - 0.5); let pool = smoothstep(0.42, 0.72, qNoise2(w * 0.13 + 3.0) * 0.7 + qNoise2(w * 0.5) * 0.3); g = mix(g, (smoothstep(0.045, 0.0, c1) * 1.5 + smoothstep(0.035, 0.0, c2) * 0.6) * (0.25 + 1.0 * pool) + g * 0.35 * pool, dp); } e = max(e, hot * g); } } }
  // 火沿著木頭燒過的地方
  if (D.w > 0.5) { let q = (P - O.xyz) / D.xyz; if (all(q > vec3f(0.0)) && all(q < vec3f(1.0))) { if (textureSampleLevel(ct, cs, q, 0.0).r > 0.004) { let v = textureSampleLevel(ct, cs, q + (vec3f(qNoise3(P * 1.3), qNoise3(P * 1.3 + 17.0), qNoise3(P * 1.3 + 31.0)) - 0.5) * max(1.5, O.w * 1.7) / D.xyz, 0.0).rg; let n = qNoise3(P * 2.3 + 3.0) * 0.6 + qNoise3(P * 7.1) * 0.4; let q2 = smoothstep(0.30, 0.62, v.x + (n - 0.5) * 0.55); k = max(k, q2); let cr = qNoise3(P * 4.9 + 11.0); let vein = smoothstep(0.10, 0.0, abs(cr - 0.5)); let rim = q2 * (1.0 - q2) * 4.0; e = max(e, v.y * (vein * smoothstep(0.35, 0.7, qNoise3(P * 1.9 + 5.0)) + 0.55 * rim + 0.7 * smoothstep(0.64, 0.80, qNoise3(P * 8.3))) * (0.7 + 0.3 * sin(D.w + n * 40.0 + textureLoad(F, vec2i(0, 0), 0).w * 6.0)) * 0.8); } } }
  return mat4x4f(vec4f(mix(A, vec3f(0.017, 0.0145, 0.0125) * (0.6 + 0.9 * qNoise3(P * 5.0)), k * 0.94), mix(R, 0.94, k)), vec4f(vec3f(1.0, 0.20, 0.028) * e * 16.0 * textureLoad(F, vec2i(${K.GLOW}, 0), 0).w, k), vec4f(0.0), vec4f(0.0));
}`, [wNoise3, wNoise2]);

// 衝擊波掃過時的推擠:波前到的那一刻猛推,接著回彈、衰減。amp:這個點多容易被推(公尺)
export const wShock = wgslFn(/* wgsl */`
fn qShock(F: texture_2d<f32>, p: vec3f, amp: f32, back: f32) -> vec3f {
  let c = i32(textureLoad(F, vec2i(${K.HEAD}, 0), 0).w); var o = vec3f(0.0); if (c == 0) { return o; }
  for (var i = 0; i < c; i++) {
    let a = textureLoad(F, vec2i(${K.SHOCK} + i * 2, 0), 0); let b = textureLoad(F, vec2i(${K.SHOCK + 1} + i * 2, 0), 0); let d = p - a.xyz; let r = max(length(d.xz), 0.5); let t = a.w - back - pow(r / b.y, b.w); if (t < 0.0) { continue; }
    let e = (1.0 - exp(-t * 26.0)) * exp(-t * 1.9) * cos(min(t * 5.2, 40.0)) ; let z = max(b.x / 1.8, 1.0); o += vec3f(d.x / r, -0.12, d.z / r) * (e * min(b.x, 1.8 + 0.35 * (z - 1.0)) * amp / (1.0 + r * r / (1400.0 * z * z)));
  }
  return o;
}`);

// 火的顏色:e 0~1 由暗紅、橘、黃到白熱
export const wFire = wgslFn(/* wgsl */`fn qFire(e: f32) -> vec3f { var c = mix(vec3f(0.72, 0.125, 0.016), vec3f(1.0, 0.31, 0.050), smoothstep(0.12, 0.45, e)); c = mix(c, vec3f(1.0, 0.56, 0.17), smoothstep(0.45, 0.78, e)); c = mix(c, vec3f(1.0, 0.86, 0.60), smoothstep(0.78, 1.0, e)); return c * e * e; }`);
// 透明的東西查自己前面隔了多少塵:[塵自己的光, 穿透率],d = 離鏡頭多遠
export const wSurgeAt = wgslFn(/* wgsl */`
fn qSurgeAt(F: texture_2d<f32>, t0: texture_2d<f32>, t1: texture_2d<f32>, t2: texture_2d<f32>, t3: texture_2d<f32>, s: sampler, uv: vec2f, d: f32, Z: vec4f) -> vec4f {
  let e = vec4f(0.0, 0.0, 0.0, 1.0); let on = textureLoad(F, vec2i(${K.RINGN}, 0), 0); if (on.x + on.y < 0.5) { return e; } let a = textureSampleLevel(t0, s, uv, 0.0); if (d < Z.x) { return mix(e, a, smoothstep(Z.x * 0.3, Z.x, d)); }
  let b = textureSampleLevel(t1, s, uv, 0.0); if (d < Z.y) { return mix(a, b, (d - Z.x) / (Z.y - Z.x)); } let c = textureSampleLevel(t2, s, uv, 0.0); if (d < Z.z) { return mix(b, c, (d - Z.y) / (Z.z - Z.y)); } return mix(c, textureSampleLevel(t3, s, uv, 0.0), clamp((d - Z.z) / 45.0, 0.0, 1.0));
}`);

// 落水的浪:一圈圈往外推。height 給船(CPU),qSwell 給水面的斜率與泡沫。波速 5.4 公尺/秒。k 大於 1 是大隕石:波長 ×√k、波速 ×k^¼、高度 ×√k,退得慢、傳得遠
const C = 5.4;
export function swell(x, z) { let h = 0; for (const o of fx.waves) { const w = Math.max(1, o.k) ** 0.5, v = w ** 0.5, r = Math.hypot(x - o.x, z - o.z), f = C * v * o.age, q = (r - f) / ((3 + o.age * 0.9) * v); if (q > 3 || q < -7) continue; h += Math.min(o.k, w) * 1.25 * Math.exp(-(q > 0 ? q * q : q * q * 0.12)) * Math.exp(-o.age * 0.17 / v) / (1 + r * 0.035 / w) * Math.sin((f - r) * 0.95 / w); } return h; }
export const wSwell = wgslFn(/* wgsl */`
fn qSwell(F: texture_2d<f32>, p: vec2f) -> vec3f {
  let n = i32(textureLoad(F, vec2i(${K.GLOW}, 0), 0).x); var o = vec3f(0.0); if (n == 0) { return o; }
  for (var i = 0; i < n; i++) { let a = textureLoad(F, vec2i(${K.WAVE} + i, 0), 0); let d = p - a.xy; let r = max(length(d), 0.3); let w = sqrt(max(a.w, 1.0)); let v = sqrt(w); let f = ${C} * v * a.z; let q = (r - f) / ((3.0 + a.z * 0.9) * v); let nz = qNoise2(p * 0.55 / v + a.xy) - 0.5; let e = min(a.w, 1.0 + 0.4 * (w - 1.0)) * exp(-select(q * q * 0.12, q * q, q > 0.0)) * exp(-a.z * 0.17 / v) / (1.0 + r * 0.035 / w); let ph = (f - r) * 0.95 / w + nz * 1.6;
    let c1 = exp(-a.z * 0.24 / v) * smoothstep(13.0 * w * sqrt(min(a.w, 1.0)) + 2.0, 1.5, r + nz * 6.0 * v); o += vec3f(d / r * (-cos(ph) * e * 1.05) + vec2f(qNoise2(p * 1.9 + a.z * 1.7) - 0.5, qNoise2(p.yx * 2.1 - a.z * 1.5) - 0.5) * c1 * 1.4, clamp(e * smoothstep(0.35, 0.95, sin(ph) + nz * 1.2) * 0.9 + c1 * (0.75 + nz), 0.0, 1.0)); }
  return o;
}`, [wNoise2]);

// 火光在煙塵裡的光暈:沿視線對點光源積分的解析式
export const wGlow = wgslFn(/* wgsl */`
fn qGlow(F: texture_2d<f32>, cam: vec3f, dir: vec3f, tm: f32) -> vec3f {
  let c = i32(textureLoad(F, vec2i(${K.HEAD}, 0), 0).x); var o = vec3f(0.0); if (c == 0) { return o; } let s = textureLoad(F, vec2i(${K.GLOW}, 0), 0).yz;
  for (var i = 0; i < c; i++) { let a = textureLoad(F, vec2i(${K.LIGHT} + i * 2, 0), 0); let b = textureLoad(F, vec2i(${K.LIGHT + 1} + i * 2, 0), 0); let v = a.xyz - cam; let t0 = dot(v, dir); let h = sqrt(max(dot(v, v) - t0 * t0, b.w + 0.3)); let k = max(1.0 - h / (a.w * 1.2), 0.0); if (k <= 0.0) { continue; } o += b.rgb * (k * k * (atan((tm - t0) / h) + atan(t0 / h)) / h); }
  o *= s.x; return o / (1.0 + max(o.r, max(o.g, o.b)) / s.y);
}`);

// 畫面扭曲:衝擊波的折射環、火上的熱浪
export const wWarp = wgslFn(/* wgsl */`
fn qWarp(F: texture_2d<f32>, uv: vec2f, dir: vec3f, tm: f32, cam: vec3f, rt: vec3f, up: vec3f, t: f32) -> vec2f {
  let H = textureLoad(F, vec2i(${K.HEAD}, 0), 0); var o = vec2f(0.0); var fold = 0.0; let ns = i32(H.w); let nl = i32(H.x); if (ns + nl == 0) { return uv; }
  for (var i = 0; i < ns; i++) { let a = textureLoad(F, vec2i(${K.SHOCK} + i * 2, 0), 0); let b = textureLoad(F, vec2i(${K.SHOCK + 1} + i * 2, 0), 0); let z = max(b.y / 60.0, 1.0); let R = b.y * pow(max(a.w, 0.0), b.z) * 1.12; let Rm = 170.0 * z; if (R > Rm) { continue; } let v = a.xyz - cam; let t0 = dot(v, dir); let h = sqrt(max(dot(v, v) - t0 * t0, 0.01)); let wd = 1.6 + R * 0.055; let x = (h - R) / wd; if (t0 < 1.0 || t0 - R * 0.3 > tm || abs(x) > 3.0) { continue; } let q = (cam + dir * t0 - a.xyz) / h;
    // 位移不能比環在畫面上的寬度還大,否則同一塊景物會被重複取到,拉成一道道紋;大半徑、好幾道同時的時候最容易
    let lim = 0.26 * wd / t0; let am = min(b.x * exp(-a.w * 2.3 / pow(z, 0.65)) * 0.032, lim) * smoothstep(Rm, Rm * 0.55, R); fold += am / lim; o += vec2f(dot(q, rt), -dot(q, up)) * (x * exp(-x * x) * -am); } o /= max(1.0, fold);
  for (var i = 0; i < nl; i++) { let a = textureLoad(F, vec2i(${K.LIGHT} + i * 2, 0), 0); let v = a.xyz - cam; let l = max(length(v.xz), 1.0); let t0 = l / max(length(dir.xz), 0.05); if (t0 > tm + 2.0 || t0 > 120.0) { continue; } let p = cam + dir * t0; let y = p.y - a.y; let w = a.w * 0.075; let m = exp(-dot(p.xz - a.xz, p.xz - a.xz) / (w * w)) * smoothstep(-0.5, 1.0, y) * smoothstep(w * 7.0, w * 1.5, y); if (m > 0.01) { o += (vec2f(qNoise3(vec3f(p.x * 1.7 + p.z, p.y * 1.4 - t * 3.6, t * 0.7)), qNoise3(vec3f(p.x * 1.7 + 9.0, p.y * 1.4 - t * 3.6, p.z * 1.7))) - 0.5) * (m * 0.16 / max(t0, 6.0)); } }
  o *= min(1.0, 0.017 / max(length(o), 1e-5)); let e = min(min(uv.x, 1.0 - uv.x), min(uv.y, 1.0 - uv.y)); return uv + o * smoothstep(0.0, 0.09, e);   // 靠近畫面邊緣收掉,免得拉出橫紋
}`, [wNoise3]);
