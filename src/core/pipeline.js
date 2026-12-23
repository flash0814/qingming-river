// 畫面流程:陰影 → 倒影 → 主畫面(MRT)→ 環境遮蔽 → 體積霧 → 合成 → 透明物 → 時間性抗鋸齒 → 光暈 → 調色輸出。
import * as THREE from 'three/webgpu';
import { Fn, vec2, vec4, float, texture, sampler, uniform, uv, screenCoordinate, wgslFn } from 'three/tsl';
import { frame, SLOT, FT, uTime, uFrame, uCamPos, uVP, uPrevVP, wIGN, wNoise3, wFbm2, wPall } from './frame.js';
import { env, wSkyRad } from './shade.js';
import { wShadow } from './shadow.js';
import { wGlow, wWarp } from '../fx/state.js';

const HF = THREE.HalfFloatType, F32 = THREE.FloatType, U8 = THREE.UnsignedByteType;
const halton = (i, b) => { let f = 1, r = 0; while (i > 0) { f /= b; r += f * (i % b); i = Math.floor(i / b); } return r; };

export const wWorld = wgslFn(/* wgsl */`
fn qWorld(uv: vec2f, z: f32, inv: mat4x4f) -> vec3f { let h = inv * vec4f(uv.x * 2.0 - 1.0, 1.0 - uv.y * 2.0, z, 1.0); return h.xyz / h.w; }`);
export const wUnoct = wgslFn(/* wgsl */`
fn qUnoct(e: vec2f) -> vec3f {
  let f = e * 2.0 - 1.0; var n = vec3f(f, 1.0 - abs(f.x) - abs(f.y)); let t = clamp(-n.z, 0.0, 1.0);
  n.x += select(t, -t, n.x >= 0.0); n.y += select(t, -t, n.y >= 0.0); return normalize(n);
}`);

const wGTAO = wgslFn(/* wgsl */`
fn qGTAO(dt: texture_depth_2d, nt: texture_2d<f32>, uv0: vec2f, px: vec2f, inv: mat4x4f, cam: vec3f, right: vec3f, up: vec3f, projK: f32, radius: f32, fi: f32) -> f32 {
  let dim = vec2f(textureDimensions(dt)); let uv = (floor(uv0 * dim) + 0.5) / dim;   // 對齊像素中心,深度與位置才是同一點
  let z = textureLoad(dt, vec2i(uv * dim), 0);
  if (z <= 0.0) { return 1.0; }
  let P = qWorld(uv, z, inv); let toC = cam - P; let dist = length(toC); let V = toC / dist;
  let N = qUnoct(textureLoad(nt, vec2i(uv * dim), 0).xy);
  let rad = radius * (1.0 + dist * 0.012);
  let rPix = clamp(rad * projK / dist, 4.0, 160.0);
  let n1 = qIGN(px, fi); let n2 = fract(n1 * 11.37 + fi * 0.618);
  var vis = 0.0;
  for (var s = 0; s < 2; s++) {
    let phi = (f32(s) + n1) * 1.5707963; let ds = vec2f(cos(phi), sin(phi));
    let D = right * ds.x + up * ds.y; let Dp = normalize(D - V * dot(D, V));
    let ax = cross(Dp, V); let pn = N - ax * dot(N, ax); let ln = max(length(pn), 1e-4);
    let cosN = clamp(dot(pn, V) / ln, -1.0, 1.0); let gam = sign(dot(Dp, pn)) * acos(cosN); let sg = sin(gam);
    for (var k = 0; k < 2; k++) {
      let sd = f32(k) * 2.0 - 1.0; let low = cos(clamp(gam + sd * 1.5707963, -3.14159, 3.14159)); var hc = low;
      for (var j = 0; j < 5; j++) {
        let t = (f32(j) + n2) / 5.0; let o = max(t * t * rPix, f32(j) + 1.0);
        let u = (floor((uv + sd * vec2f(ds.x, -ds.y) * o / dim) * dim) + 0.5) / dim;
        if (any(u < vec2f(0.0)) || any(u > vec2f(1.0))) { break; }
        let zz = textureLoad(dt, vec2i(u * dim), 0);
        if (zz <= 0.0) { continue; }
        let d = qWorld(u, zz, inv) - P; let l = length(d);
        let w = clamp(1.6 - 1.6 * l / rad, 0.0, 1.0);
        hc = max(hc, mix(low, dot(d, V) / max(l, 1e-4), w));
      }
      let h = sd * acos(clamp(hc, -1.0, 1.0)); let hh = gam + clamp(h - gam, -1.5707963, 1.5707963);
      vis += ln * 0.25 * (cosN + 2.0 * hh * sg - cos(2.0 * hh - gam));
    }
  }
  return clamp(vis * 0.5, 0.0, 1.0);
}`, [wWorld, wUnoct, wIGN]);

// 遮蔽的空間降噪:五乘五,只跟同一個面上的鄰居平均
const wBlurAO = wgslFn(/* wgsl */`
fn qBlurAO(t: texture_2d<f32>, dt: texture_depth_2d, nt: texture_2d<f32>, uv: vec2f) -> f32 {
  let hd = vec2f(textureDimensions(t)); let dim = vec2f(textureDimensions(dt)); let ip = vec2i(uv * hd); let lim = vec2i(hd) - 1; let sc = dim / hd; let z = max(textureLoad(dt, vec2i((vec2f(ip) + 0.5) * sc), 0), 1e-7); let n = qUnoct(textureLoad(nt, vec2i((vec2f(ip) + 0.5) * sc), 0).xy); var a = 0.0; var w = 0.0;
  let zx = max(textureLoad(dt, vec2i((vec2f(min(ip + vec2i(1, 0), lim)) + 0.5) * sc), 0), 1e-7); let zy = max(textureLoad(dt, vec2i((vec2f(min(ip + vec2i(0, 1), lim)) + 0.5) * sc), 0), 1e-7); let gx = clamp((zx - z) / z, -0.02, 0.02); let gy = clamp((zy - z) / z, -0.02, 0.02);
  for (var y = -2; y <= 2; y++) { for (var x = -2; x <= 2; x++) { let q = clamp(ip + vec2i(x, y), vec2i(0), lim); let p = vec2i((vec2f(q) + 0.5) * sc); let zz = max(textureLoad(dt, p, 0), 1e-7); let e = abs((zz - z) / z - gx * f32(x) - gy * f32(y)); let m = max(dot(n, qUnoct(textureLoad(nt, p, 0).xy)), 0.0); let k = exp(-e * 70.0) * m * m * m + 1e-4; a += textureLoad(t, q, 0).r * k; w += k; } }
  return a / w;
}`, [wUnoct]);

const wFog = wgslFn(/* wgsl */`
fn qFog(F: texture_2d<f32>, dt: texture_depth_2d, sm: texture_depth_2d, sc: sampler_comparison, sky: texture_2d<f32>, ss: sampler, mm: texture_2d<f32>, ms: sampler, uv: vec2f, px: vec2f, inv: mat4x4f, cam: vec3f, mn: vec2f, sz: vec2f) -> vec4f {
  let dim = vec2f(textureDimensions(dt));
  let z = textureLoad(dt, vec2i(uv * dim), 0);
  let far = qWorld(uv, 0.00002, inv); let dir = normalize(far - cam);
  var tmax = 1400.0; if (z > 0.0) { tmax = distance(qWorld(uv, z, inv), cam); }
  let L = textureLoad(F, vec2i(0,0), 0); let E = textureLoad(F, vec2i(1,0), 0).rgb; let fp = textureLoad(F, vec2i(20,0), 0); let fi = textureLoad(F, vec2i(2,0), 0).w;
  let wd = textureLoad(F, vec2i(21,0), 0);
  let c = dot(dir, L.xyz);
  let ph = 0.75 * 0.0796 * (1.0 - 0.5776) / pow(1.0 + 0.5776 - 1.52 * c, 1.5) + 0.25 * 0.0796 * (1.0 - 0.04) / pow(1.04 + 0.4 * c, 1.5);
  let amb = mix(qPall(qSkyRad(sky, ss, normalize(vec3f(dir.x, max(dir.y, 0.03), dir.z))), textureLoad(F, vec2i(24,0), 0).z), textureLoad(F, vec2i(25,0), 0).rgb, 0.35);
  let N = 26; let k = 3.2; let nz = qIGN(px, fi);
  var T = 1.0; var S = vec3f(0.0); var t0 = 0.0;
  let tm = min(tmax, 1400.0);
  for (var i = 0; i < N; i++) {
    let x1 = f32(i + 1) / f32(N); let t1 = tm * (exp(k * x1) - 1.0) / (exp(k) - 1.0); let dtt = t1 - t0;
    let t = t0 + dtt * nz; let p = cam + dir * t; t0 = t1;
    let h = max(p.y - fp.z, 0.0);
    var den = fp.x * exp(-h * fp.y);
    if (fp.w > 0.0 && p.y < 16.0) {
      let m = textureSampleLevel(mm, ms, (p.xz - mn) / sz, 0.0).r;
      if (m > 0.003) {
        let q = p * vec3f(0.075, 0.16, 0.075) - vec3f(wd.x, -0.12, wd.y) * L.w * 0.055;
        let n3 = qNoise3(q) * 0.62 + qNoise3(q * 2.7 + 9.1) * 0.38;
        den += fp.w * m * exp(-max(p.y, 0.0) * 0.42) * smoothstep(0.36, 0.78, n3);
      }
    }
    var sh = 1.0;
    if (t < 420.0) { sh = qShadow(F, sm, sc, p, L.xyz, px, 0.0); }
    let a = exp(-den * dtt);
    let src = E * sh * ph + amb;
    S += T * (1.0 - a) * src; T *= a;
    if (T < 0.004) { break; }
  }
  return vec4f(S + qGlow(F, cam, dir, tmax), T);
}`, [wWorld, wIGN, wNoise3, wSkyRad, wShadow, wGlow, wPall]);

const wEdge = wgslFn(/* wgsl */`
fn qEdge(dt: texture_depth_2d, nt: texture_2d<f32>, ip: vec2i, dim: vec2f, r: f32, uv: vec2f) -> f32 {
  let z = max(textureLoad(dt, ip, 0), 1e-6); let n = qUnoct(textureLoad(nt, ip, 0).xy); var e = 0.0; var en = 0.0;
  let o = array<vec2f, 4>(vec2f(1.0, 0.0), vec2f(0.0, 1.0), vec2f(0.71, 0.71), vec2f(-0.71, 0.71)); let lim = vec2i(dim) - 1;
  for (var i = 0; i < 4; i++) { let a = clamp(ip + vec2i(round(o[i] * r)), vec2i(0), lim); let b = clamp(ip - vec2i(round(o[i] * r)), vec2i(0), lim); let za = max(textureLoad(dt, a, 0), 1e-6); let zb = max(textureLoad(dt, b, 0), 1e-6);
    e = max(e, abs(za + zb - 2.0 * z) / z); en = max(en, 1.0 - dot(qUnoct(textureLoad(nt, a, 0).xy), qUnoct(textureLoad(nt, b, 0).xy))); }
  let fade = clamp(z * 900.0, 0.0, 1.0); return clamp(smoothstep(0.02, 0.10, e) + smoothstep(0.25, 0.9, en) * 0.75 * fade, 0.0, 1.0) * mix(0.45, 1.0, fade);
}`, [wUnoct]);

// 畫意不一定整片一起變:ir = (中心 uv, 已經變成真實的半徑, 邊緣多軟),半徑小於 -5 就是整片(平常)。邊界參差,像水彩滲進絹裡
const wInkAt = wgslFn(/* wgsl */`
fn qInkAt(ink: f32, uv: vec2f, asp: f32, ir: vec4f) -> f32 {
  if (ir.z < -5.0 || ink < 0.002) { return ink; }
  let p = uv * vec2f(asp, 1.0); let n = qFbm2(p * 4.2, 5) - 0.5; let f = qFbm2(p * 24.0 + 7.0, 3) - 0.5;
  return ink * smoothstep(ir.z - ir.w, ir.z + ir.w * 0.3, length((uv - ir.xy) * vec2f(asp, 1.0)) + n * 0.55 + f * 0.09);
}`, [wFbm2]);

const wComposite = wgslFn(/* wgsl */`
fn qComposite(F: texture_2d<f32>, sky: texture_2d<f32>, ss: sampler, cam: vec3f, nt: texture_2d<f32>, ink0: f32, ir: vec4f, inv: mat4x4f, ex: f32, tm: f32, c0: texture_2d<f32>, c3: texture_2d<f32>, dt: texture_depth_2d, ao: texture_2d<f32>, fg: texture_2d<f32>, uv: vec2f, aoK: f32, dbg: f32) -> vec4f {
  let dim = vec2f(textureDimensions(dt)); let ip = vec2i(uv * dim);
  let z = textureLoad(dt, ip, 0);
  let hd = vec2f(textureDimensions(ao)); let q = uv * hd - 0.5; let b = floor(q); let f = q - b;
  var a = 0.0; var fo = vec4f(0.0); var wa = 0.0;
  for (var j = 0; j < 2; j++) { for (var i = 0; i < 2; i++) {
    let o = clamp(b + vec2f(f32(i), f32(j)), vec2f(0.0), hd - 1.0);
    let zz = textureLoad(dt, vec2i((o + 0.5) / hd * dim), 0);
    let bw = select(1.0 - f.x, f.x, i == 1) * select(1.0 - f.y, f.y, j == 1);
    let dz = abs(zz - z) / max(max(z, zz), 1e-7);
    let w = (bw + 0.002) * exp(-dz * 60.0) + 1e-5;
    a += textureLoad(ao, vec2i(o), 0).r * w; fo += textureLoad(fg, vec2i(o), 0) * w; wa += w;
  } }
  a /= wa; fo /= wa;
  let am = textureLoad(c3, ip, 0).rgb; let d = textureLoad(c0, ip, 0).rgb;
  let aa = pow(clamp(a, 0.0, 1.0), aoK);
  var col = d * mix(1.0, aa, 0.25) + am * aa;
  if (dbg > 0.5 && dbg < 1.5) { return vec4f(vec3f(aa) * 10.0, 1.0); }
  if (dbg > 1.5 && dbg < 2.5) { return vec4f(am, 1.0); }
  if (dbg > 2.5 && dbg < 3.5) { return vec4f(d, 1.0); }
  // 極遠的地面融進地平線的天色
  if (z > 0.0 && z < 0.0004) { let v = qWorld(uv, z, inv) - cam; let l = length(v); let hz = qPall(qSkyRad(sky, ss, normalize(vec3f(v.x / l, max(v.y / l, 0.012), v.z / l))), textureLoad(F, vec2i(24, 0), 0).z); let kf = smoothstep(500.0, 1900.0, l); if (kf > 0.99) { col = hz; } else { col = mix(col, hz, kf); } }
  col = col * fo.a + fo.rgb;
  let ink = qInkAt(ink0, uv, f32(textureDimensions(dt).x) / f32(textureDimensions(dt).y), ir);
  if (ink > 0.002) {
    // 國畫不畫投影:以環境光為主,直射只留一點體積感;水面留白,勾幾道水紋
    var ic = (am * aa * 2.3 + d * 0.24); let W = qWorld(uv, max(z, 0.00001), inv); let nr = textureLoad(nt, ip, 0); let nn = qUnoct(nr.xy);
    if (z > 0.0 && nr.z < 0.075 && nn.y > 0.99 && W.y < 0.3) {
      let q = W.xz; let w1 = qNoise3(vec3f(q * vec2f(0.22, 0.55), tm * 0.12)); let w2 = qNoise3(vec3f(q * vec2f(0.9, 2.1) + 7.0, tm * 0.2)); let ph = q.y * 2.1 + q.x * 0.35 + w1 * 6.0 + w2 * 1.1; let wd = fwidth(ph) * 0.8 + 0.05; let ln = smoothstep(wd, 0.0, abs(fract(ph) - 0.5)) * smoothstep(0.36, 0.62, w2) * smoothstep(1.4, 0.25, fwidth(ph) * 1.6);
      ic = vec3f(0.60, 0.55, 0.44) * (1.0 - 0.60 * ln) / max(ex, 1e-5) * 0.85; }
    col = mix(col, ic * mix(0.6, 1.0, fo.a) + fo.rgb * 0.35, ink);
    let e = qEdge(dt, nt, ip, dim, max(1.0, dim.y / 1100.0), uv); let br = 0.55 + 0.45 * qNoise3(vec3f(uv * dim * 0.035, 1.0)); col *= 1.0 - 0.93 * e * br * ink * mix(0.35, 1.0, fo.a); }
  return vec4f(max(col, vec3f(0.0)), select(1.0, 0.0, z <= 0.0));   // 天空那一塊透明度留 0:之後疊上去的火與煙會把它填滿,畫意模式才分得出哪裡是空天
}`, [wEdge, wNoise3, wWorld, wUnoct, wSkyRad, wInkAt, wPall]);

const wTAA = wgslFn(/* wgsl */`
fn qTAA(cur: texture_2d<f32>, his: texture_2d<f32>, hs: sampler, vt: texture_2d<f32>, dt: texture_depth_2d, uv: vec2f, jit: vec2f, reset: f32) -> vec4f {
  let id = vec2f(textureDimensions(cur)); let od = vec2f(textureDimensions(his));
  let p = uv * id; let c0 = vec2i(floor(p));
  var zc = -1.0; var vp = c0; var m1 = vec3f(0.0); var m2 = vec3f(0.0); var col = vec3f(0.0); var ws = 0.0; var mn = vec3f(1e9); var mx = vec3f(-1e9);
  let lim = vec2i(id) - 1;
  for (var y = -1; y <= 1; y++) { for (var x = -1; x <= 1; x++) {
    let q = clamp(c0 + vec2i(x, y), vec2i(0), lim);
    let z = textureLoad(dt, q, 0); if (z > zc) { zc = z; vp = q; }
    var s = max(textureLoad(cur, q, 0).rgb, vec3f(0.0)); s = s / (1.0 + max(s.r, max(s.g, s.b)));
    let yc = vec3f(dot(s, vec3f(0.25, 0.5, 0.25)), dot(s, vec3f(0.5, 0.0, -0.5)), dot(s, vec3f(-0.25, 0.5, -0.25)));
    m1 += yc; m2 += yc * yc; mn = min(mn, yc); mx = max(mx, yc);
    let dd = vec2f(q) + 0.5 - jit - p; let w = exp(-2.29 * dot(dd, dd)); col += yc * w; ws += w;
  } }
  col /= ws;
  let vel = textureLoad(vt, vp, 0).xy * vec2f(0.5, -0.5); let huv = uv - vel;
  if (reset > 0.5 || any(huv < vec2f(0.0)) || any(huv > vec2f(1.0))) {
    let r = vec3f(col.x + col.y - col.z, col.x + col.z, col.x - col.y - col.z);
    return vec4f(max(r / max(1.0 - max(r.r, max(r.g, r.b)), 1e-3), vec3f(0.0)), 1.0);
  }
  // Catmull-Rom 取歷史
  let hp = huv * od; let tc = floor(hp - 0.5) + 0.5; let f = hp - tc;
  let w0 = f * (-0.5 + f * (1.0 - 0.5 * f)); let w1 = 1.0 + f * f * (-2.5 + 1.5 * f); let w2 = f * (0.5 + f * (2.0 - 1.5 * f)); let w3 = f * f * (-0.5 + 0.5 * f);
  let w12 = w1 + w2; let t0 = (tc - 1.0) / od; let t3 = (tc + 2.0) / od; let t12 = (tc + w2 / w12) / od;
  var h = textureSampleLevel(his, hs, vec2f(t12.x, t0.y), 0.0) * w12.x * w0.y + textureSampleLevel(his, hs, vec2f(t0.x, t12.y), 0.0) * w0.x * w12.y
    + textureSampleLevel(his, hs, vec2f(t12.x, t12.y), 0.0) * w12.x * w12.y + textureSampleLevel(his, hs, vec2f(t3.x, t12.y), 0.0) * w3.x * w12.y + textureSampleLevel(his, hs, vec2f(t12.x, t3.y), 0.0) * w12.x * w3.y;
  h = h / (w12.x * w0.y + w0.x * w12.y + w12.x * w12.y + w3.x * w12.y + w12.x * w3.y);
  var hc = max(h.rgb, vec3f(0.0)); hc = hc / (1.0 + max(hc.r, max(hc.g, hc.b)));
  var hy = vec3f(dot(hc, vec3f(0.25, 0.5, 0.25)), dot(hc, vec3f(0.5, 0.0, -0.5)), dot(hc, vec3f(-0.25, 0.5, -0.25)));
  let mv = length(vel * od);
  let mu = m1 / 9.0; let sg = sqrt(max(m2 / 9.0 - mu * mu, vec3f(0.0))); let g = mix(1.6, 0.9, clamp(mv / 12.0, 0.0, 1.0));
  let lo = max(mn, mu - g * sg); let hi = min(mx, mu + g * sg);
  let ce = 0.5 * (lo + hi); let ex = 0.5 * (hi - lo) + 1e-5; let v = hy - ce; let a = abs(v / ex); let ma = max(a.x, max(a.y, a.z));
  if (ma > 1.0) { hy = ce + v / ma; }
  let bl = mix(0.055, 0.16, clamp(mv / 24.0, 0.0, 1.0));
  let o = mix(hy, col, bl);
  let r = vec3f(o.x + o.y - o.z, o.x + o.z, o.x - o.y - o.z);
  return vec4f(max(r / max(1.0 - max(r.r, max(r.g, r.b)), 1e-3), vec3f(0.0)), 1.0);
}`);

const wDown = wgslFn(/* wgsl */`
fn qDown(t: texture_2d<f32>, s: sampler, uv: vec2f, first: f32) -> vec4f {
  let d = 1.0 / vec2f(textureDimensions(t)); var c = vec3f(0.0); var ws = 0.0;
  let o = array<vec3f, 5>(vec3f(0.0, 0.0, 0.5), vec3f(-1.0, -1.0, 0.125), vec3f(1.0, -1.0, 0.125), vec3f(-1.0, 1.0, 0.125), vec3f(1.0, 1.0, 0.125));
  for (var i = 0; i < 5; i++) { var q = o[i]; let x = min(textureSampleLevel(t, s, uv + q.xy * d, 0.0).rgb, vec3f(400.0)); let w = q.z * mix(1.0, 1.0 / (1.0 + 0.25 * max(x.r, max(x.g, x.b))), first); c += x * w; ws += w; }
  return vec4f(c / ws, 1.0);
}`);
const wUp = wgslFn(/* wgsl */`
fn qUp(t: texture_2d<f32>, b: texture_2d<f32>, s: sampler, uv: vec2f, k: f32) -> vec4f {
  let d = 1.0 / vec2f(textureDimensions(b)); var c = vec3f(0.0);
  for (var y = -1; y <= 1; y++) { for (var x = -1; x <= 1; x++) { let w = (2.0 - abs(f32(x))) * (2.0 - abs(f32(y))) / 16.0; c += textureSampleLevel(b, s, uv + vec2f(f32(x), f32(y)) * d, 0.0).rgb * w; } }
  return vec4f(mix(textureSampleLevel(t, s, uv, 0.0).rgb, c, k), 1.0);
}`);

// 眼睛的適應:整個畫面的平均亮度(對數),隨時間慢慢追上
const wAdapt = wgslFn(/* wgsl */`
fn qAdapt(b: texture_2d<f32>, s: sampler, prev: texture_2d<f32>, ex: f32, k: f32) -> vec4f {
  var a = 0.0; var w = 0.0; for (var y = 0; y < 8; y++) { for (var x = 0; x < 12; x++) { let u = (vec2f(f32(x), f32(y)) + 0.5) / vec2f(12.0, 8.0); let l = dot(textureSampleLevel(b, s, u, 0.0).rgb, vec3f(0.2126, 0.7152, 0.0722)) * ex; let g = 1.0 - 1.1 * dot(u - 0.5, u - 0.5); a += log2(max(l, 0.0004)) * g; w += g; } }
  return vec4f(mix(textureLoad(prev, vec2i(0), 0).r, a / w, k), 0.0, 0.0, 1.0);
}`);
// 景深:先算半解析度的顏色與模糊圈,再繞圈收集;前後景各自有度,清楚的東西不會糊到背景裡
const wCoc = wgslFn(/* wgsl */`
fn qCoc(t: texture_2d<f32>, s: sampler, dt: texture_depth_2d, uv: vec2f, inv: mat4x4f, cam: vec3f, fd: f32, A: f32) -> vec4f {
  let dim = vec2f(textureDimensions(dt)); let z = max(textureLoad(dt, vec2i(uv * dim), 0), 0.00002); let d = distance(qWorld(uv, z, inv), cam);
  let c0 = A * (1.0 / fd - 1.0 / max(d, 0.05)); let c = clamp(sign(c0) * max(abs(c0) - 0.9, 0.0), -10.0, 10.0); return vec4f(min(textureSampleLevel(t, s, uv, 0.0).rgb, vec3f(300.0)), c);
}`, [wWorld]);
const wBokeh = wgslFn(/* wgsl */`
fn qBokeh(t: texture_2d<f32>, s: sampler, uv: vec2f, px: vec2f, fi: f32) -> vec4f {
  let d = 1.0 / vec2f(textureDimensions(t)); let c = textureSampleLevel(t, s, uv, 0.0); let a0 = 0.7; var col = c.rgb; var w = 1.0; var mc = abs(c.a);
  for (var i = 0; i < 24; i++) { let r = sqrt((f32(i) + 0.5) / 24.0) * 8.0; let a = a0 + f32(i) * 2.3999632; let q = textureSampleLevel(t, s, uv + vec2f(cos(a), sin(a)) * r * d, 0.0); var k = abs(q.a); if (q.a > c.a) { k = min(k, abs(c.a) * 1.6); } let g = smoothstep(r - 1.2, r + 0.6, k); let hl = 1.0 + 0.25 * max(q.r, max(q.g, q.b)); let m = g / hl; col += q.rgb * m; w += m; if (q.a < 0.0) { mc = max(mc, abs(q.a) * g); } }
  return vec4f(col / w, mc);
}`, [wIGN]);

const wFinal = wgslFn(/* wgsl */`
fn qFinal(F: texture_2d<f32>, inv: mat4x4f, cam: vec3f, rt: vec3f, up: vec3f, tm: f32, t: texture_2d<f32>, b: texture_2d<f32>, s: sampler, uv0: vec2f, px: vec2f, ex: f32, bk: f32, fi: f32, sat: f32, con: f32, warm: f32, sharp: f32, dt: texture_depth_2d, soft: texture_2d<f32>, ink0: f32, ir: vec4f, dof: texture_2d<f32>, dk: f32, adp: texture_2d<f32>, ak: vec2f, fl: f32, rb: vec4f, cm: texture_2d<f32>, gn: f32) -> vec4f {
  let wd = qWorld(uv0, 0.00002, inv) - cam; let wz = textureLoad(dt, vec2i(uv0 * vec2f(textureDimensions(dt))), 0); let uv = clamp(qWarp(F, uv0, normalize(wd), select(2000.0, distance(qWorld(uv0, max(wz, 0.00001), inv), cam), wz > 0.0), cam, rt, up, tm), vec2f(0.001), vec2f(0.999));
  let d = 1.0 / vec2f(textureDimensions(t));
  var c = textureSampleLevel(t, s, uv, 0.0).rgb;
  let n = textureSampleLevel(t, s, uv + vec2f(0.0, -d.y), 0.0).rgb; let e = textureSampleLevel(t, s, uv + vec2f(d.x, 0.0), 0.0).rgb;
  let w = textureSampleLevel(t, s, uv + vec2f(-d.x, 0.0), 0.0).rgb; let q = textureSampleLevel(t, s, uv + vec2f(0.0, d.y), 0.0).rgb;
  let mn = min(c, min(min(n, e), min(w, q))); let mx = max(c, max(max(n, e), max(w, q)));
  let am = clamp(min(mn, 1.0 / max(ex, 1e-6) - mx) / max(mx, vec3f(1e-5)), vec3f(0.0), vec3f(1.0)); let wt = -sqrt(max(am, vec3f(0.0))) * sharp * 0.2;
  c = max((c + (n + e + w + q) * wt) / (1.0 + 4.0 * wt), vec3f(0.0));
  // 衝擊的那一下:以爆心為中心往外拉的模糊,中間清楚、越外圍越長
  if (rb.z > 0.0005) { let v = (uv - rb.xy) * rb.z; let jz = qIGN(px, fi); var cc = c; var ws = 1.0; for (var i = 0; i < 20; i++) { let k = (f32(i) + jz) / 20.0; let g = 1.0 - k * 0.55; cc += textureSampleLevel(t, s, uv - v * k, 0.0).rgb * g; ws += g; } c = mix(c, cc / ws, smoothstep(0.03, 0.24, length((uv - rb.xy) * vec2f(1.5, 1.0)))); }
  if (dk > 0.0) { let q2 = textureSampleLevel(dof, s, uv, 0.0); c = mix(c, q2.rgb, smoothstep(0.35, 1.5, q2.a) * dk); }
  c = mix(c, textureSampleLevel(b, s, uv, 0.0).rgb, bk) * ex * clamp(exp2((ak.x - textureLoad(adp, vec2i(0), 0).r) * ak.y), 0.82, 2.1);
  c = c * (1.0 + fl * 5.0) + vec3f(1.0, 0.86, 0.66) * fl * fl * 3.0;   // 爆炸的閃光
  let r2 = dot(uv - 0.5, uv - 0.5); c *= 1.0 - 0.55 * r2;
  c *= mix(vec3f(1.0), vec3f(1.06, 1.0, 0.90), warm);
  // AgX
  let M = mat3x3f(0.842479062253094, 0.0423282422610123, 0.0423756549057051, 0.0784335999999992, 0.878468636469772, 0.0784336, 0.0792237451477643, 0.0791661274605434, 0.879142973793104);
  var v = clamp(log2(max(M * c, vec3f(1e-10))), vec3f(-12.47393), vec3f(4.026069)); v = (v + 12.47393) / 16.5;
  let v2 = v * v; let v4 = v2 * v2;
  v = 15.5 * v4 * v2 - 40.14 * v4 * v + 31.96 * v4 - 6.868 * v2 * v + 0.4298 * v2 + 0.1191 * v - 0.00232;
  let lu = dot(v, vec3f(0.2126, 0.7152, 0.0722));
  v = pow(max(v, vec3f(0.0)), vec3f(con)); let l2 = dot(v, vec3f(0.2126, 0.7152, 0.0722));
  v = max(l2 + (v - l2) * sat, vec3f(0.0));
  let Mi = mat3x3f(1.19687900512017, -0.0528968517574562, -0.0529716355144438, -0.0980208811401368, 1.15190312990417, -0.0980434501171241, -0.0990297440797205, -0.0989611768448433, 1.15107367264116);
  v = clamp(Mi * v, vec3f(0.0), vec3f(1.0));
  // 分離色調:暗部偏青綠、亮部偏絹黃
  let l3 = dot(v, vec3f(0.2126, 0.7152, 0.0722));
  v = v * mix(vec3f(0.965, 1.005, 1.02), vec3f(1.02, 1.0, 0.955), smoothstep(0.05, 0.75, l3));
  let ink = qInkAt(ink0, uv, f32(textureDimensions(t).x) / f32(textureDimensions(t).y), ir);
  if (ink > 0.002) {
    let q = uv * vec2f(textureDimensions(t)) ; let far = f32(textureLoad(dt, vec2i(uv * vec2f(textureDimensions(dt))), 0) <= 0.0) * (1.0 - clamp(textureLoad(cm, vec2i(uv * vec2f(textureDimensions(cm))), 0).a * 1.7, 0.0, 1.0));
    let so = textureSampleLevel(soft, s, uv, 0.0).rgb * ex; let sl = clamp(log2(dot(so, vec3f(0.2126, 0.7152, 0.0722)) + 0.02) * 0.16 + 0.74, 0.0, 1.0);
    let lm = dot(v, vec3f(0.2126, 0.7152, 0.0722)); let l = mix(lm, sl, 0.45);
    let weave = 0.965 + 0.035 * sin(q.x * 1.9) * sin(q.y * 1.7) + 0.03 * (qNoise3(vec3f(q * vec2f(0.9, 0.04), 2.0)) - 0.5) + 0.03 * (qNoise3(vec3f(q * vec2f(0.04, 0.9), 5.0)) - 0.5); let stain = qFbm2(uv * vec2f(3.2, 2.0), 5);
    let silk = vec3f(0.735, 0.615, 0.425) * weave * (0.86 + 0.26 * stain);
    let ch = (v - lm) / max(lm, 0.08); let wash = silk * mix(0.24, 1.08, smoothstep(0.03, 0.60, l)) * (1.0 + clamp(ch, vec3f(-0.6), vec3f(0.9)) * 0.42);
    let sky = silk * (0.99 + 0.05 * (l - 0.6)); v = mix(v, clamp(mix(wash, sky, far * 0.92), vec3f(0.0), vec3f(1.0)), ink); if (ir.z > -5.0) { v *= 1.0 - 1.1 * ink * (ink0 - ink) / max(ink0 * ink0, 0.01); }   /* 水彩乾掉的邊 */
  }
  let g = qIGN(px + 17.0, fi) + qIGN(px.yx + 41.0, fi + 13.0) - 1.0;
  v += g * mix(0.014, 0.006, l3) * gn;
  return vec4f(clamp(v, vec3f(0.0), vec3f(1.0)), 1.0);
}`, [wIGN, wNoise3, wFbm2, wWorld, wWarp, wInkAt]);

export function quad(name, node) {
  const m = new THREE.NodeMaterial(); m.name = name; m.fragmentNode = node; m.depthTest = m.depthWrite = false; m.fog = false; m.lights = false; m.blending = THREE.NoBlending;
  const q = new THREE.QuadMesh(m); q.name = name; return q;
}
const rtOf = (o = {}) => { const t = new THREE.RenderTarget(4, 4, { depthBuffer: false, type: HF, generateMipmaps: false, ...o }); t.texture.minFilter = t.texture.magFilter = THREE.LinearFilter; return t; };

export class Pipeline {
  constructor(renderer, { scene, overlay, camera, shadow, mist }) {
    Object.assign(this, { renderer, scene, overlay, camera, shadow });
    this.scale = 1; this.jitter = new THREE.Vector2(); this.reset = 2; this.w = this.h = 0;
    this.u = {
      inv: uniform(new THREE.Matrix4()), right: uniform(new THREE.Vector3()), up: uniform(new THREE.Vector3()), projK: uniform(1), aoR: uniform(1.5), aoK: uniform(1.25),
      jit: uniform(new THREE.Vector2()), reset: uniform(1), ex: uniform(1), bloom: uniform(0.05), sat: uniform(1.34), con: uniform(1.28), warm: uniform(0.35), sharp: uniform(0.45), dbg: uniform(0), grain: uniform(1), ink: uniform(0), inkR: uniform(new THREE.Vector4(0.5, 0.5, -9, 0.2)), dofD: uniform(5), dofA: uniform(10), dofK: uniform(0), flash: uniform(0), radial: uniform(new THREE.Vector4(0.5, 0.5, 0, 0)), adK: uniform(1), adR: uniform(new THREE.Vector2(-2.1, 0.36)),
      mistMin: uniform(mist.min), mistSize: uniform(mist.size),
    };
    const depth = new THREE.DepthTexture(4, 4, F32); depth.minFilter = depth.magFilter = THREE.NearestFilter;
    const g = this.g = new THREE.RenderTarget(4, 4, { count: 4, depthTexture: depth, type: HF, generateMipmaps: false });
    g.textures.forEach((t, i) => { t.minFilter = t.magFilter = i ? THREE.NearestFilter : THREE.LinearFilter; });
    g.textures[1].type = U8; g.textures[2].format = THREE.RGFormat;
    this.ao0 = rtOf({ type: U8, format: THREE.RedFormat }); this.ao = rtOf({ type: U8, format: THREE.RedFormat }); this.fog = rtOf(); // 透明物接著畫在合成結果上,要一份深度的複本當附件(原本那份正被取樣)
    this.depth = depth; this.depthCopy = new THREE.DepthTexture(4, 4, F32); this.depthCopy.minFilter = this.depthCopy.magFilter = THREE.NearestFilter;
    this.comp = rtOf({ depthTexture: this.depthCopy, depthBuffer: true }); this.his = [rtOf(), rtOf()]; this.bd = Array.from({ length: 6 }, () => rtOf()); this.bu = Array.from({ length: 5 }, () => rtOf());
    this.hi = 0;
    const U = this.u, px = screenCoordinate.xy, T = t => texture(t), S = t => sampler(t);
    const [t0, t1, t2, t3] = g.textures;
    this.qAO = quad('ao', vec4(wGTAO({ dt: T(depth), nt: T(t1), uv0: uv(), px, inv: U.inv, cam: uCamPos, right: U.right, up: U.up, projK: U.projK, radius: U.aoR, fi: uFrame }), 0, 0, 1));
    this.qBlur = quad('aoBlur', vec4(wBlurAO({ t: T(this.ao0.texture), dt: T(depth), nt: T(t1), uv: uv() }), 0, 0, 1));
    this.qFog = quad('fog', wFog({ F: FT, dt: T(depth), sm: shadow.nodes.sm, sc: shadow.nodes.sc, sky: T(env.sky), ss: S(env.sky), mm: T(mist.tex), ms: S(mist.tex), uv: uv(), px, inv: U.inv, cam: uCamPos, mn: U.mistMin, sz: U.mistSize }));
    this.qComp = quad('composite', wComposite({ F: FT, sky: T(env.sky), ss: S(env.sky), cam: uCamPos, nt: T(t1), ink0: U.ink, ir: U.inkR, inv: U.inv, ex: U.ex, tm: uTime, c0: T(t0), c3: T(t3), dt: T(depth), ao: T(this.ao.texture), fg: T(this.fog.texture), uv: uv(), aoK: U.aoK, dbg: U.dbg }));
    this.qTAA = this.his.map((_, i) => quad('taa' + i, wTAA({ cur: T(this.comp.texture), his: T(this.his[1 - i].texture), hs: S(this.his[1 - i].texture), vt: T(t2), dt: T(depth), uv: uv(), jit: U.jit, reset: U.reset })));
    this.qDown = this.bd.map((_, i) => i ? quad('bd' + i, wDown({ t: T(this.bd[i - 1].texture), s: S(this.bd[i - 1].texture), uv: uv(), first: 0 })) : null);
    this.qDown0 = this.his.map((h, i) => quad('bd0' + i, wDown({ t: T(h.texture), s: S(h.texture), uv: uv(), first: 1 })));
    this.qUp = this.bu.map((_, i) => { const lower = i === 4 ? this.bd[5] : this.bu[i + 1]; return quad('bu' + i, wUp({ t: T(this.bd[i].texture), b: T(lower.texture), s: S(lower.texture), uv: uv(), k: 0.62 })); });
    this.coc = rtOf(); this.bok = rtOf(); this.qCoc = this.his.map((h, i) => quad('coc' + i, wCoc({ t: T(h.texture), s: S(h.texture), dt: T(depth), uv: uv(), inv: U.inv, cam: uCamPos, fd: U.dofD, A: U.dofA }))); this.qBok = quad('bokeh', wBokeh({ t: T(this.coc.texture), s: S(this.coc.texture), uv: uv(), px, fi: uFrame })); this.focus = 0; this.dofK = 0;
    this.adp = [rtOf(), rtOf()]; this.qAd = this.adp.map((_, i) => quad('adapt' + i, wAdapt({ b: T(this.bd[4].texture), s: S(this.bd[4].texture), prev: T(this.adp[1 - i].texture), ex: U.ex, k: U.adK })));
    this.finalArgs = i => ({ F: FT, inv: U.inv, cam: uCamPos, rt: U.right, up: U.up, tm: uTime, adp: T(this.adp[i].texture), ak: U.adR, fl: U.flash, rb: U.radial, cm: T(this.comp.texture), dof: T(this.bok.texture), dk: U.dofK, t: T(this.his[i].texture), b: T(this.bu[0].texture), s: S(this.his[i].texture), uv0: uv(), px, ex: U.ex, bk: U.bloom, fi: uFrame, sat: U.sat, con: U.con, warm: U.warm, sharp: U.sharp, dt: T(depth), soft: T(this.bd[1].texture), ink0: U.ink, ir: U.inkR, gn: U.grain });
    this.qFinal = this.his.map((_, i) => quad('final' + i, wFinal(this.finalArgs(i))));
    this.beforeMain = []; this.afterFog = []; this.halves = [];   // 掛鉤:主畫面之前、霧之後;halves 跟著半解析度改大小的畫布
  }

  setSize(w, h) {
    const iw = Math.max(8, Math.round(w * this.scale)), ih = Math.max(8, Math.round(h * this.scale));
    if (w === this.w && h === this.h && iw === this.iw) return;
    Object.assign(this, { w, h, iw, ih });
    this.g.setSize(iw, ih); this.comp.setSize(iw, ih);
    this.ao0.setSize(iw >> 1, ih >> 1); this.ao.setSize(iw >> 1, ih >> 1); this.fog.setSize(iw >> 1, ih >> 1); for (const r of this.halves) r.setSize(iw >> 1, ih >> 1);
    this.his.forEach(r => r.setSize(w, h)); this.coc.setSize(w >> 1, h >> 1); this.bok.setSize(w >> 1, h >> 1);
    this.bd.forEach((r, i) => r.setSize(Math.max(2, w >> (i + 1)), Math.max(2, h >> (i + 1)))); this.bu.forEach((r, i) => r.setSize(Math.max(2, w >> (i + 1)), Math.max(2, h >> (i + 1))));
    this.reset = 2;
  }

  // 每幀開頭:更新鏡頭矩陣、抖動、共用常數
  begin(time, dt) {
    const c = this.camera, U = this.u;
    c.aspect = this.w / this.h; c.updateProjectionMatrix(); c.updateMatrixWorld();
    const n = frame.index++;
    uPrevVP.value.copy(uVP.value); uVP.value.multiplyMatrices(c.projectionMatrix, c.matrixWorldInverse);
    if (n === 0) uPrevVP.value.copy(uVP.value);
    const ph = Math.ceil(8 / (this.scale * this.scale)), j = n % ph + 1;
    this.jitter.set(halton(j, 2) - 0.5, halton(j, 3) - 0.5);
    c.projectionMatrix.elements[8] -= 2 * this.jitter.x / this.iw; c.projectionMatrix.elements[9] += 2 * this.jitter.y / this.ih;
    c.projectionMatrixInverse.copy(c.projectionMatrix).invert();
    U.jit.value.set(this.jitter.x, this.jitter.y);
    U.inv.value.multiplyMatrices(c.matrixWorld, c.projectionMatrixInverse);
    const e = c.matrixWorld.elements; U.right.value.set(e[0], e[1], e[2]); U.up.value.set(e[4], e[5], e[6]);
    U.projK.value = this.ih * 0.5 / Math.tan(THREE.MathUtils.degToRad(c.getEffectiveFOV() / 2));
    frame.time = time; frame.dt = dt; frame.camPos.copy(c.position);
    uTime.value = time; uFrame.value = n % 1024; uCamPos.value.copy(c.position);
    frame.set(SLOT.SUN, frame.sunDir.x, frame.sunDir.y, frame.sunDir.z, time); frame.set(SLOT.CAM, c.position.x, c.position.y, c.position.z, n % 1024); frame.set(SLOT.RES, this.iw, this.ih, 1 / this.iw, 1 / this.ih);
    U.reset.value = this.reset > 0 ? 1 : 0; if (this.reset > 0) this.reset--;
  }

  render() {
    const r = this.renderer, { g, comp } = this, hi = this.hi, U = this.u;
    const draw = (q, rt) => { r.setRenderTarget(rt); q.render(r); };
    r.autoClear = true; r.setClearColor(0x000000, 0);
    this.shadow.render();
    for (const f of this.beforeMain) f(r);
    r.setRenderTarget(g); r.render(this.scene, this.camera);
    draw(this.qAO, this.ao0); draw(this.qBlur, this.ao); draw(this.qFog, this.fog); for (const f of this.afterFog) f(draw);
    r.setRenderTarget(null); r.initRenderTarget?.(comp); r.copyTextureToTexture(this.depth, this.depthCopy); r.autoClear = false;
    draw(this.qComp, comp);
    if (this.overlay.children.length) { r.setRenderTarget(comp); r.render(this.overlay, this.camera); }
    draw(this.qTAA[hi], this.his[hi]);
    draw(this.qDown0[hi], this.bd[0]); for (let i = 1; i < 6; i++) draw(this.qDown[i], this.bd[i]);
    for (let i = 4; i >= 0; i--) draw(this.qUp[i], this.bu[i]);
    U.adK.value = this.reset > 0 || frame.index < 4 ? 1 : 1 - Math.exp(-frame.dt * 1.5); draw(this.qAd[hi], this.adp[hi]);
    // focus:對焦距離(公尺),0 關掉;開關之間漸變
    this.dofK += ((this.focus > 0 ? 1 : 0) - this.dofK) * Math.min(1, frame.dt * 2.5); if (this.focus > 0) U.dofD.value += (this.focus - U.dofD.value) * Math.min(1, frame.dt * 5); U.dofK.value = this.dofK > 0.02 ? this.dofK : 0; U.dofA.value = this.h / 1600 * 13 / 2 * Math.tan(20 * Math.PI / 180) / Math.tan(this.camera.fov * Math.PI / 360); if (U.dofK.value > 0) { draw(this.qCoc[hi], this.coc); draw(this.qBok, this.bok); }
    draw(this.qFinal[hi], null);
    this.hi = 1 - hi;
  }
}
