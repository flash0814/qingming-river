// 蕈狀雲:大等級的火球與煙不用一張張貼圖拼,是一整團連續的立體密度場,沿視線累加出來,放多大都不會糊。
// 形狀由幾條公式決定:環(帽子)加頂蓋、煙柱、貼地的塵裙,融成一體;表面的團塊是雜訊,鋪在「繞著環翻捲」的座標上,所以會真的往上翻、從外緣捲下去。
// 芯子白熱,團塊凸出來的地方先冷成黑殼,縫裡還透著紅。落水的同一套公式改成白色水柱。大等級另有一瞬間的凝結雲(白色半球罩)。
//   const m = new Mushroom(S, surge); m.add({ x, y, z, q, w, lv, soil, wet, main, short }); m.update(dt);
// 長度都除以 q、時間都除以 w,所以各等級走同一條時間軸(見 #shape());加大的等級更高、團塊更細。
import * as THREE from 'three/webgpu';
import { texture, sampler, texture3D, uniform, uv, screenCoordinate, wgslFn } from 'three/tsl';
import { FT, uCamPos, wIGN } from '../core/frame.js';
import { mrtOut, wIrr } from '../core/shade.js';
import { wWorld, quad } from '../core/pipeline.js';
import { K, fx, waveR, wFire } from './state.js';

const { min, max, exp, hypot, random } = Math, sm = (a, b, x) => { const t = max(0, min(1, (x - a) / (b - a))); return t * t * (3 - 2 * t); }, mix = (a, b, t) => a + (b - a) * t;
export const MAXC = 18; const W = 12, NEAR = 7;   // MAXC:同時最多幾團;NEAR:一條視線最多算幾團

// 一團十二格:0 [中心, 尺度 q] 1 [環半徑 M, 環粗 b, 環高 Y, 柱半徑] 2 [翻捲角, 柱子上升量, 熱度, 濃度] 3 [飄移 x, z, 侵蝕, 團塊頻率] 4 [柱腳:1 外張、-1 收細, 柱子還剩幾成, 柱子熱度, 塵裙熱度]
// 5 [煙色, 種子] 6 [塵色, 邊緣多軟] 7 [罩子半徑, 罩子濃度, 罩子破洞, 整團歪扭多少] 8 [塵裙半徑, 塵裙粗, 團塊多鼓, 縫裡的餘燼] 9 [水 1, 柱子紋理拉多長, 柱腳的火, 塵裙還剩多濃] 10 [往下風處拉開幾倍, 噴出去的最快多快, 噴了幾秒, 還剩多濃] 11 [團塊算到第幾層, 煙柱底下已經散掉多高, 0, 0]
// 大形狀:回傳 [離表面多遠(負的在裡面), 屬於柱子或塵裙的比例, 屬於塵裙的比例]。m 是第 1 格、g 第 4 格、k 第 8 格
const wMac = wgslFn(/* wgsl */`
fn qMac(P: vec3f, m: vec4f, g: vec4f, k: vec4f) -> vec3f {
  let r = length(P.xz); let v = vec2f(r - m.x, P.y - m.z); let dT = length(v) - m.y;
  let e = vec2f(m.x + 0.62 * m.y, select(0.42, 1.22, v.y > 0.0) * m.y); let k0 = length(vec2f(r, v.y) / e); let k1 = length(vec2f(r, v.y) / (e * e)); let dE = k0 * (k0 - 1.0) / max(k1, 1e-4);
  let h1 = max(0.35 * m.y - abs(dT - dE), 0.0) / (0.35 * m.y); let dC = min(dT, dE) - h1 * h1 * 0.0875 * m.y;
  let y = max(P.y, 0.0); let fl = m.w * (0.84 + 0.75 * smoothstep(0.50, 1.05, y / max(m.z, 0.5)) + 1.5 * max(g.x, 0.0) * exp(-y / (0.50 * m.w + 0.4)) + 0.60 * min(g.x, 0.0) * exp(-y / 11.0)); var dS = max((r - fl) * 0.86, P.y - m.z);
  let dK = length(vec2f((r - k.x) * 0.62, P.y - 0.25 * k.y)) - k.y; let hs = max(1.6 - abs(dS - dK), 0.0) / 1.6; let sk = smoothstep(-0.8, 0.8, dS - dK); dS = min(dS, dK) - hs * hs * 0.4;
  let q = 0.30 * m.y; let h2 = max(q - abs(dC - dS), 0.0) / q; return vec3f(min(dC, dS) - h2 * h2 * q * 0.25, smoothstep(-0.16, 0.20, (dC - dS) / m.y), sk);
}`);
// 團塊:三層雜訊,回傳 [大團, 細捲],都是 0~1,越大越凸。帽子、塵裙各自繞著自己的環翻捲,頂心與柱子另用自己的座標,交界淡接。ro 是 [翻捲角, 上升量, 頻率, 種子];fine 0 只要大團、1 兩層、2 三層
const wTap = wgslFn(/* wgsl */`
fn qTap(nt: texture_3d<f32>, ns: sampler, q: vec3f, fine: f32) -> vec2f {
  let n = textureSampleLevel(nt, ns, q, 0.0).r; if (fine < 0.5) { return vec2f(n, 0.5); } let c = textureSampleLevel(nt, ns, q * 3.13 + 0.31 + (n - 0.5) * 0.11, 0.0).rg; var f = c.x * 0.66 + c.y * 0.34;
  if (fine > 1.5) { let d = textureSampleLevel(nt, ns, q * 9.3 + 0.17 + (c.x - 0.5) * 0.16, 0.0).rg; f = f * 0.70 + (d.x * 0.6 + d.y * 0.4) * 0.30; } return vec2f(n, f);
}`);
const wLump = wgslFn(/* wgsl */`
fn qLump(nt: texture_3d<f32>, ns: sampler, P: vec3f, m: vec4f, k: vec4f, ro: vec4f, c: vec3f, sy: f32, fine: f32) -> vec2f {
  var o = vec2f(0.0); let r = length(P.xz); let u = P.xz / max(r, 1e-3); let ws = c.y;
  if (ws < 0.985) { let v = vec2f(r - m.x, P.y - m.z) / m.y; let ax = smoothstep(0.22, 0.78, r / (m.x + 0.45 * m.y));
    if (ax > 0.015) { let a = atan2(v.y, v.x) + ro.x; let h = min(length(v), 1.0 + 0.5 * max(length(v) - 1.0, 0.0)); let R = 0.55 + max(m.x / m.y, 0.65) + h * cos(a); o += (1.0 - ws) * ax * qTap(nt, ns, vec3f(u.x * R, h * sin(a), u.y * R) * ro.z + ro.w, fine); }
    if (ax < 0.985) { let q = qTap(nt, ns, vec3f(P.x / m.y, v.y * 0.9 + 3.0 - ro.x * 0.22, P.z / m.y) * ro.z * 1.75 + ro.w * 1.7, fine); o += (1.0 - ws) * (1.0 - ax) * vec2f(mix(0.42, q.x, 0.62), q.y); } }
  if (ws > 0.015 && c.z < 0.985) { let t = P.y * 0.05 + ro.x * 0.35; let e = cos(t); let s = sin(t); o += ws * (1.0 - c.z) * qTap(nt, ns, vec3f(e * P.x - s * P.z, (P.y - ro.y) * sy, s * P.x + e * P.z) * (ro.z * 0.24) + ro.w * 2.3, fine); }
  if (ws > 0.015 && c.z > 0.015) { let v = vec2f((r - k.x) * 0.62, P.y - 0.25 * k.y) / max(k.y, 0.3); let a = atan2(v.y, v.x) + ro.x * 1.3; let h = length(v); let R = 6.2 + h * cos(a); o += ws * c.z * qTap(nt, ns, vec3f(u.x * R, h * sin(a), u.y * R) * ro.z * 0.9 + ro.w * 3.1, fine); }
  return o;
}`, [wTap]);

// 噴出去的水束與土幕:照拋體走。這一點的東西當初往哪個方向、多快噴出來,把重力扣回去就知道;雜訊鋪在「方向」上,同一束永遠是同一束,會扇開、彎著落下。
// 回傳 [濃度, 還差多遠才碰得到, 明暗, 離前端多近]。J 是第 10 格,wet 1 是水(中間最高,外圍一圈斜的),0 是土(斜斜掀起的一圈)
const wJet = wgslFn(/* wgsl */`
fn qJet(nt: texture_3d<f32>, ns: sampler, P: vec3f, J: vec4f, sd: f32, wet: f32) -> vec4f {
  let tv = 2.0 * (1.0 - exp(-0.5 * J.z)); let Q = P + vec3f(0.0, 4.0 * J.z * J.z, 0.0); let r = max(length(Q), 1e-3); let u = Q / r; let v = r / max(tv, 0.03); let e1 = (u.y - 0.64) / 0.21; let pr = select(exp(-e1 * e1), max(0.30 + 0.70 * smoothstep(0.45, 0.97, u.y), 0.74 * exp(-pow((u.y - 0.62) / 0.14, 2.0))), wet > 0.5); let vm = J.x * pr;
  // 還沒碰到的時候跨多大步:一束束很尖,要看轉多少角度才碰得到,不能只看沿半徑還有多遠,不然會跳過旁邊那一束
  if (v > vm || pr < 0.06) { let off = select(max(abs(u.y - 0.64) - 0.36, 0.0) * r * 0.7, 0.0, wet > 0.5); return vec4f(0.0, max(max(r - J.x * tv, off) * 0.85, 0.030 * r), 0.0, 0.0); }
  let a = textureSampleLevel(nt, ns, u * 1.55 + sd, 0.0).r; let b = textureSampleLevel(nt, ns, u * vec3f(5.3, 2.6, 5.3) + sd * 2.0 + v * 0.004, 0.0).rg; let c = textureSampleLevel(nt, ns, u * vec3f(14.0, 5.0, 14.0) + v * 0.018, 0.0).rg; let n = a * 0.50 + b.x * 0.34 + b.y * 0.16; let rc = vm * (select(0.34, 0.20, wet > 0.5) + 0.86 * n * n + 0.10 * (c.x - 0.5)); let x = (rc - v) / vm; if (x <= 0.0) { return vec4f(0.0, clamp(-x * vm * tv * 0.20, 0.014 * r + 0.12, 0.045 * r + 0.12), 0.0, 0.0); }
  return vec4f(smoothstep(0.0, 0.16, x) * (0.35 + 1.1 * c.x * c.x + 0.5 * b.x) * J.w, 0.019 * r + 0.12, 0.42 + 0.45 * b.x + 0.35 * c.x, smoothstep(0.35, 0.0, x));
}`);

const wMarch = wgslFn(/* wgsl */`
fn qMushroom(F: texture_2d<f32>, C: texture_2d<f32>, nc: f32, dt: texture_depth_2d, nt: texture_3d<f32>, ns: sampler, p0: texture_2d<f32>, p1: texture_2d<f32>, p2: texture_2d<f32>, p3: texture_2d<f32>, uv: vec2f, px: vec2f, inv: mat4x4f, cam: vec3f, Z: vec4f) -> mat4x4f {
  let e0 = vec4f(0.0, 0.0, 0.0, 1.0); var B = array<vec4f, 4>(e0, e0, e0, e0); let z = textureLoad(dt, vec2i(uv * vec2f(textureDimensions(dt))), 0); let dir = normalize(qWorld(uv, 0.00002, inv) - cam); var tm = 5000.0; if (z > 0.0) { tm = distance(qWorld(uv, z, inv), cam); }
  // 先挑出這條視線碰得到的幾團,各記下進出的距離;凝結雲是薄殼,直接算交點
  var I: array<i32, ${NEAR}>; var V: array<vec2f, ${NEAR}>; var A: array<vec4f, ${NEAR}>; var M: array<vec4f, ${NEAR}>; var n = 0; var t = 1e5; var tE = 0.0; var X = array<vec4f, 6>(e0, e0, e0, e0, e0, e0); var nx = 0;
  for (var i = 0; i < i32(nc + 0.5); i++) {
    let a = textureLoad(C, vec2i(0, i), 0); let m = textureLoad(C, vec2i(1, i), 0); let w = textureLoad(C, vec2i(3, i), 0); let g = textureLoad(C, vec2i(4, i), 0); let dm = textureLoad(C, vec2i(7, i), 0); let kk = textureLoad(C, vec2i(8, i), 0); let jj = textureLoad(C, vec2i(10, i), 0);
    if (dm.y > 0.003 && nx < 5) { let o = cam - a.xyz; let b = dot(o, dir); let d2 = max(dot(o, o) - b * b, 0.0); let qc = normalize(o - dir * b); let wn = textureSampleLevel(nt, ns, qc * 0.42 + a.x * 0.031, 0.0).r * 0.7 + textureSampleLevel(nt, ns, qc * 1.35 + 0.2, 0.0).r * 0.3 - 0.5; let R = dm.x * a.w * (1.0 + 0.24 * wn); if (d2 < R * R) { let q = sqrt(R * R - d2); let pl = (q - sqrt(max(R * R * 0.76 - d2, 0.0))) / (R * 0.128); for (var j = 0; j < 2; j++) { let s = -b + q * select(1.0, -1.0, j == 0); if (s > 0.5 && s < tm && o.y + dir.y * s > -2.0) { X[nx] = vec4f(s, f32(i), min(pl, 3.0), 0.0); nx++; } } } }
    if (n >= ${NEAR}) { continue; } var lo = 1e5; var hi = -1.0; { let st = jj.x; let R0 = m.x + m.y * 1.36 + dm.w * 1.6; let R = R0 * (1.0 + 0.61 * st) * a.w; let o = cam - a.xyz - vec3f(w.x + 0.8645 * R0 * st * 0.39, m.z, w.y - 0.5026 * R0 * st * 0.39) * a.w; let b = dot(o, dir); let h = b * b - dot(o, o) + R * R; if (h > 0.0) { lo = max(-b - sqrt(h), 0.0); hi = -b + sqrt(h); } }
    if (jj.w > 0.003) { let R = jj.y * 2.0 * (1.0 - exp(-0.5 * jj.z)) * 1.02 * a.w; let o = cam - a.xyz + vec3f(0.0, 4.0 * jj.z * jj.z * a.w, 0.0); let b = dot(o, dir); let h = b * b - dot(o, o) + R * R; if (h > 0.0) { let q = sqrt(h); var s0 = max(-b - q, 0.0); var s1 = -b + q; let gy = (-1.0 - (cam.y - a.y)) / select(dir.y, 1e-5, abs(dir.y) < 1e-5); if (cam.y - a.y > -1.0) { if (dir.y < 0.0) { s1 = min(s1, gy); } } if (s1 > s0) { lo = min(lo, s0); hi = max(hi, s1); } } }
    let hd = max(dot(dir.xz, dir.xz), 1e-6); let iy = 1.0 / select(dir.y, 1e-5, abs(dir.y) < 1e-5);
    for (var j = 0; j < 2; j++) { if (select(g.y, kk.y, j == 1) < 0.02) { continue; } let R = select(m.w * 2.9 + 0.6 * length(w.xy) + dm.w * 1.2, kk.x + kk.y * 2.6, j == 1) * a.w; let o = cam - a.xyz - vec3f(w.x, 0.0, w.y) * select(0.4, 0.0, j == 1) * a.w; let b = dot(o.xz, dir.xz) / hd; let h = b * b - (dot(o.xz, o.xz) - R * R) / hd; if (h <= 0.0) { continue; } var s0 = -b - sqrt(h); var s1 = -b + sqrt(h); let y0 = (-2.0 - o.y) * iy; let y1 = (select(m.z, kk.y * 1.8, j == 1) * a.w - o.y) * iy; s0 = max(max(s0, min(y0, y1)), 0.0); s1 = min(s1, max(y0, y1)); if (s1 > s0) { lo = min(lo, s0); hi = max(hi, s1); } }
    hi = min(hi, tm); if (hi <= lo) { continue; } I[n] = i; V[n] = vec2f(lo, hi); A[n] = a; M[n] = m; n++; t = min(t, lo); tE = max(tE, hi);
  }
  var S = vec3f(0.0); var T = 1.0; var k = 0;
  if (n + nx > 0) {
    let L = textureLoad(F, vec2i(0, 0), 0).xyz; let E = textureLoad(F, vec2i(1, 0), 0).rgb; let fi = textureLoad(F, vec2i(2, 0), 0).w; let up = qIrr(F, vec3f(0.0, 1.0, 0.0)); let sd = qIrr(F, normalize(vec3f(-dir.x, 0.25, -dir.z))); let gain = textureLoad(F, vec2i(${K.GLOW}, 0), 0).w; let cs = dot(dir, L); let ph = 0.80 + 1.3 * pow(clamp(0.5 + 0.5 * cs, 0.0, 1.0), 7.0); let nz = qIGN(px, fi);
    for (var j = 0; j < nx; j++) { tE = max(tE, X[j].x + 0.02); t = min(t, X[j].x); } t = max(t, 0.1); var lit = vec3f(0.0); var lj = -1; var ls = -9; var first = true;
    for (var i = 0; i < 150; i++) {   /* 走得越久步子越大,保證走得到後面;步數用完會直接看穿到天空 */
      while (k < 3 && t >= Z[k]) { B[k] = vec4f(S, T); k++; } if (t > tE || T < 0.012) { break; }
      // 凝結雲的殼:薄薄一層水氣,有厚有薄,先從稀的地方破開
      var nxt = 1e5; for (var j = 0; j < nx; j++) { if (X[j].w > 0.5) { continue; } if (t < X[j].x - 0.01) { nxt = min(nxt, X[j].x); continue; } X[j].w = 1.0; let r = i32(X[j].y + 0.5); let a = textureLoad(C, vec2i(0, r), 0); let d = textureLoad(C, vec2i(7, r), 0); let h = textureLoad(C, vec2i(2, r), 0).z; let q = normalize(cam + dir * X[j].x - a.xyz); let n1 = textureSampleLevel(nt, ns, q * vec3f(0.50, 1.10, 0.50) + a.x * 0.013, 0.0).r; let n2 = textureSampleLevel(nt, ns, q * vec3f(1.7, 4.4, 1.7) + 0.4 + n1 * 0.12, 0.0).rg; let nn = n1 * 0.62 + (n2.x * 0.6 + n2.y * 0.4) * 0.38; let al = 1.0 - exp(-d.y * X[j].z * 1.7 * smoothstep(d.z - 0.10, d.z + 0.42, nn) * smoothstep(-0.02, 0.15, q.y));
        let sn = dot(q, L) * select(1.0, -1.0, dot(q, dir) > 0.0); S += T * al * (0.30 * (E * ph * (0.40 + 0.30 * sn + 0.55 * nn) + up * 0.7 + sd * 0.5) + vec3f(1.0, 0.72, 0.45) * (h * h * 2.6 * gain)); T *= 1.0 - al; }
      let p = cam + dir * t; var gap = 1e5; var D = 0.0; var G = vec3f(0.0); var st = 1e5;
      for (var j = 0; j < n; j++) {
        if (t > V[j].y) { continue; } if (t < V[j].x - 1e-3) { gap = min(gap, V[j].x - t + 0.01); continue; } let a = A[j]; let m = M[j]; let r = I[j]; let w = textureLoad(C, vec2i(3, r), 0); let g = textureLoad(C, vec2i(4, r), 0); let kk = textureLoad(C, vec2i(8, r), 0); let h = textureLoad(C, vec2i(2, r), 0); let nin = textureLoad(C, vec2i(9, r), 0); let jt = textureLoad(C, vec2i(10, r), 0);
        if (jt.w > 0.003) { let P0 = (p - a.xyz) / a.w; let sc = textureLoad(C, vec2i(5, r), 0); let ds = textureLoad(C, vec2i(6, r), 0); let q = qJet(nt, ns, P0, vec4f(jt.y, 0.0, jt.z, jt.w), sc.w, nin.x); if (q.x > 1e-3 && P0.y > -0.3) { let den = q.x * (0.05 + 0.95 * smoothstep(2.0 * a.w, 20.0 * a.w, t)) / a.w; st = min(st, max(q.y * a.w, 0.3)); let sn = 0.62 + 0.38 * dot(normalize(P0 + vec3f(0.0, 0.5, 0.0)), L); let hv = textureLoad(C, vec2i(2, r), 0).z; let v = P0 - vec3f(0.0, m.z, 0.0);
          G += den * (mix(ds.rgb * 0.42, vec3f(0.86, 0.89, 0.90), nin.x) * (0.3183 * (E * ph * sn * mix(0.55, 1.05, nin.x) + up * mix(0.75, 1.0, nin.x) + sd * 0.55) * q.z + vec3f(1.0, 0.45, 0.14) * (hv * hv * 30.0 * gain * q.z / (1.0 + dot(v, v) * 0.030)))); D += den; } else { gap = min(gap, max(q.y, 0.02) * a.w); } }
        let wa = textureLoad(C, vec2i(7, r), 0).w; let str = jt.x; var P = (p - a.xyz) / a.w; { let y = clamp(P.y / m.z, 0.0, 1.3); let wb = m.w * 0.20 * smoothstep(0.0, 0.35, y) * smoothstep(1.0, 0.6, y); P -= vec3f(w.x * y * y + wb * sin(P.y * 0.33 - h.y * 0.10 + a.x), 0.0, w.y * y * y + wb * cos(P.y * 0.27 - h.y * 0.08 + a.z)); let q0 = P * 0.17 + a.x; if (str > 0.01) { let wd = vec2f(0.8645, -0.5026); let pw = dot(P.xz, wd); let f = str * select(0.22, 1.0, pw > 0.0) * smoothstep(0.45, 0.95, y); let e = wd * (pw * f / (1.0 + f)); P -= vec3f(e.x, 0.0, e.y); } P += wa * smoothstep(0.1, 0.9, y) * (sin(q0.yzx + vec3f(0.0, 1.7, 3.1)) * vec3f(1.0, 0.55, 1.0) + 0.55 * sin(q0.zxy * 2.3 + vec3f(2.0, 0.5, 4.4)) * vec3f(1.0, 0.7, 1.0)); }
        let c = qMac(P, m, g, kk); let am = kk.z * mix(m.y * mix(1.0, 0.50, c.y), kk.y * 1.25, c.y * c.z); let far = c.x - am * 0.66; if (far > 0.0) { gap = min(gap, (far * 0.86 + 0.02 * m.y) * a.w); continue; }
        let sc = textureLoad(C, vec2i(5, r), 0); let ds = textureLoad(C, vec2i(6, r), 0); let ro = vec4f(h.x, h.y, w.w, sc.w); let u = qLump(nt, ns, P, m, kk, ro, c, nin.y, select(1.0, textureLoad(C, vec2i(11, r), 0).x, t < 90.0 * a.w)); let lf = textureLoad(C, vec2i(11, r), 0).y; let nn = 1.0 - (1.0 - u.x) * (1.0 - u.x); let d = c.x - am * (nn - 0.55) - am * 0.34 * (u.y - 0.5) + w.z * m.y * (0.35 + 0.9 * (1.0 - u.x)) * mix(1.0, 0.30, c.y); let ss = m.y * a.w;
        if (d > 0.0) { gap = min(gap, max(d * 0.55, 0.012 * m.y) * a.w); continue; } let den = smoothstep(0.0, ds.w * mix(m.y, min(m.y, m.w * 0.9), c.y), -d) * h.w * mix(1.0, mix(g.y, nin.w * (0.04 + 0.96 * smoothstep(1.5 * a.w, 17.0 * a.w, t)), c.z), c.y) * select(1.0, mix(1.0, smoothstep(0.35 * lf, 1.15 * lf, P.y + (u.x - 0.5) * 0.7 * lf), c.y), lf > 0.05) / a.w; if (den < 1e-4) { gap = min(gap, 0.02 * ss); continue; } st = min(st, max(0.022, min(-d / m.y * 0.35, 0.075)) * ss);
        // 光:朝太陽探四步,前兩步帶團塊(自己的凹凸),後兩步只看大形狀(帽子的影子落在柱子上)
        if (lj != j || i - ls > 1) { var ts = 0.0; for (var e = 0; e < 2; e++) { let l = select(0.13, 0.42, e == 1) * m.y; let q = P + L * l; let c2 = qMac(q, m, g, kk); var d2 = c2.x; if (c2.x < am) { let v = qLump(nt, ns, q, m, kk, ro, c2, nin.y, 0.0).x; d2 -= am * (1.0 - (1.0 - v) * (1.0 - v) - 0.55); } ts += smoothstep(-0.02 * m.y, 0.13 * m.y, -d2) * select(0.42, 0.75, e == 1); } ts += 0.8 * smoothstep(-0.12 * m.y, 0.45 * m.y, -qMac(P + L * (1.15 * m.y), m, g, kk).x) + 1.3 * smoothstep(-0.30 * m.y, 0.60 * m.y, -qMac(P + L * (2.6 * m.y), m, g, kk).x);
          let vy = (P.y - m.z) / m.y; let sk = mix(clamp(0.50 + 0.45 * vy, 0.10, 1.0), 0.50 + 0.3 * c.z, c.y); ts *= clamp(h.w * 0.238, 0.16, 1.0) * mix(1.0, 0.35, nin.x); lit = E * ph * (0.84 * exp(-ts * 2.6) + 0.16 * exp(-ts * 0.8)) + up * sk * 0.60 + sd * (0.22 + 0.14 * sk); lj = j; ls = i; }
        // 熱:芯子與縫裡最燙;凸出的團塊先冷成黑殼
        let v = (P - vec3f(0.0, m.z, 0.0)) / m.y; let hump = nn * 0.60 + u.y * 0.40; let cr = 1.0 - hump; let dp = clamp(-d / (0.55 * m.y), 0.0, 1.0); let und = clamp(0.35 - v.y * 0.60, 0.0, 1.0) * smoothstep(1.35, 0.55, length(P.xz) / (m.x + m.y)); let y = P.y / m.z;
        let hh = mix(h.z * (0.84 + 0.46 * und), mix(g.z * (0.30 + 0.95 * smoothstep(0.30, 1.0, y)) + nin.z * exp(-max(P.y, 0.0) * 0.42), g.w, c.z), c.y); let fc = smoothstep(0.44, 0.86, 1.0 - u.y) * (1.0 - 0.6 * c.y); let e = max(clamp(hh * (0.31 + 0.99 * cr + 0.36 * dp + 0.50 * fc * hump) - max(1.0 - hh, 0.0) * 0.62 * hump * (1.0 - 0.7 * fc), 0.0, 1.0), smoothstep(0.50, 0.84, cr + 0.12 * dp + 0.10 * und) * kk.w * (1.0 - 0.75 * c.y));
        let dust = clamp(c.y * smoothstep(1.05, 0.10, y + 0.25 * (hump - 0.5)) + c.y * c.z + smoothstep(3.5, 0.0, P.y), 0.0, 1.0); let al = mix(sc.rgb, ds.rgb, dust) * (0.55 + 0.9 * hump); let ao = (0.22 + 1.05 * hump) * (0.62 + 0.76 * u.y);
        // 火球自己照在柱子、塵裙、黑殼的縫上
        let v2 = dot(v, v); let fl = h.z * h.z * mix((cr * 0.55 + 0.35) * 0.55, hump * hump * 1.9 * (0.25 + 0.75 * clamp(hump + 0.4 * u.y - 0.25, 0.0, 1.0)), c.y) / (0.45 + v2); G += den * (al * 0.3183 * lit * ao + al * vec3f(1.0, 0.44, 0.13) * (fl * 34.0 * gain) + qFire(e) * ((105.0 + 260.0 * max(hh - 1.12, 0.0)) * gain)); D += den;
      }
      var s = min(gap, st); if (D > 0.0) { s = st; let al = 1.0 - exp(-D * s); S += T * al * G / D; T *= 1.0 - al; } if (first) { s *= 0.4 + 0.6 * nz; first = false; } else { s *= 0.82 + 0.36 * fract(nz + f32(i) * 0.618034); } s = max(s, 0.02 + t * 0.0009) * (1.0 + 0.05 * max(f32(i) - 36.0, 0.0)); t = select(t + s, min(t + s, nxt), nxt < 9e4);
    }
  }
  while (k < 4) { B[k] = vec4f(S, T); k++; }
  // 跟塵牆疊在一起:每一段各自的光與透過率交錯著算
  if (textureLoad(F, vec2i(${K.RINGN}, 0), 0).x > 0.5) {
    var Pr = array<vec4f, 4>(textureLoad(p0, vec2i(px), 0), textureLoad(p1, vec2i(px), 0), textureLoad(p2, vec2i(px), 0), textureLoad(p3, vec2i(px), 0)); var pa = e0; var pb = e0; var s = vec3f(0.0); var r = 1.0;
    for (var i = 0; i < 4; i++) { let a = Pr[i]; let c = B[i]; let ca = (a.rgb - pa.rgb) / max(pa.a, 1e-3); let ta = clamp(a.a / max(pa.a, 1e-3), 0.0, 1.0); let cb = (c.rgb - pb.rgb) / max(pb.a, 1e-3); let tb = clamp(c.a / max(pb.a, 1e-3), 0.0, 1.0); s += r * (ca * (1.0 + tb) * 0.5 + cb * (1.0 + ta) * 0.5); r *= ta * tb; pa = a; pb = c; B[i] = vec4f(s, r); }
  }
  return mat4x4f(B[0], B[1], B[2], B[3]);
}`, [wWorld, wIGN, wIrr, wFire, wMac, wLump, wJet]);

export class Mushroom {
  // surge:塵牆。noise 是它載的立體雜訊;塵牆先畫在 rtB,這裡疊上去,再交給濃煙或直接當結果
  constructor(S, surge) {
    this.S = S; this.L = []; this.wash = null; this.data = new Float32Array(W * MAXC * 4); const t = this.tex = new THREE.DataTexture(this.data, W, MAXC, THREE.RGBAFormat, THREE.FloatType); t.minFilter = t.magFilter = THREE.NearestFilter; t.generateMipmaps = false; this.un = uniform(0);
    const { pipe } = S, U = pipe.u, nt = texture3D(surge.noise), rt = surge.rtB; this.q = quad('mushroom', mrtOut(() => { const M = wMarch({ F: FT, C: texture(t), nc: this.un, dt: texture(pipe.depth), nt, ns: sampler(nt), p0: texture(rt.textures[0]), p1: texture(rt.textures[1]), p2: texture(rt.textures[2]), p3: texture(rt.textures[3]), uv: uv(), px: screenCoordinate.xy, inv: U.inv, cam: uCamPos, Z: fx.surge.Z }).toVar(); return [0, 1, 2, 3].map(i => M.element(i)); }));
  }
  get on() { return this.L.length > 0; }
  get top() { return this.L.reduce((a, b) => !a || b.q * (1 - b.t / b.end) > a.q * (1 - a.t / a.end) ? b : a, null); }   // 目前最主要的一團
  // 一次爆炸。q 尺度(公尺)、w 時間倍率、lv 0~1 多大的等級(越大越高、越細、有凝結雲)、soil 塵土的顏色、wet 落水、main 主隕石、short 壽命短(隕石雨)
  add({ x, y, z, q, w, lv = 0, soil = [0.6, 0.5, 0.37], wet = false, main = true, short = false }) { if (this.L.length >= MAXC) this.L.sort((a, b) => a.main - b.main || b.t / b.end - a.t / a.end).shift(); const o = { x, y, z, q, w, lv, soil, wet, main, t: 0, end: short ? wet ? 4.6 : 4.2 : wet ? 7 : 26, short, seed: random(), fade: 1, gone: 0, V: new Float32Array(W * 4) }; this.L.push(o); return o; }
  // 給濃煙的光照體積:每團大概多大、在哪裡,好在地面與煙上投下影子
  shade() { return this.L.filter(o => !o.wet && o.V[5] > 0).map(o => { const V = o.V, q = o.q, k = 0.55 * (V[11] / 4.2); return { x: o.x + V[12] * q, y: o.y, z: o.z + V[13] * q, k, R: (V[4] + V[5]) * q, h: V[5] * 1.05 * q, Y: V[6] * q, r: V[7] * q }; }).sort((a, b) => b.R * b.k - a.R * a.k); }
  // 主衝擊波掃過:把先前的雲推散。擋在鏡頭與主落點之間的不等衝擊波,趁白閃半秒內淡掉(照真實時間,慢動作裡也一樣),主隕石那一下才看得見
  blow(x, z, A) { this.wash = { x, z, A, t: 0, L: this.L.slice() }; const c = this.S.camera.position, dx = x - c.x, dz = z - c.z, l2 = dx * dx + dz * dz; for (const o of this.L) { const u = max(0, min(1, ((o.x - c.x) * dx + (o.z - c.z) * dz) / l2)); if (u < 0.92 && hypot(c.x + dx * u - o.x, c.z + dz * u - o.z) < 22 * o.q) o.gone = 2; } }
  // 這一刻的形狀。t 是除過時間倍率的秒數
  #shape(o) {
    const { lv, wet, short, V, q } = o, t = o.t, k = t / o.end, g1 = 1 - exp(-((t / 0.085) ** 0.75)), hf = 1 + 0.42 * lv, up = (a, b) => sm(a, b, t), out = 1 - sm(0.55, 1, k), wind = t < 9 ? 0.055 * t * t : 4.455 + 0.99 * (t - 9);
    let Rf, fM, Y, rs, H, Hs, foot, stem, kr, kb, kd, D, soft, er, str = 0, jet, roll = 3.3 * (1 - exp(-t * 0.55)) + 0.20 * t, rise, c;
    if (!wet) {
      // 火球撐開 → 離地、捲成環 → 帽子越攤越寬,熱度一路降;柱腳先外張,塵土散掉之後收成一根細煙柱,露出底下的坑。
      // 後期:雲頂被高空的風往下風處拉開、散成一片,越來越大、越來越淡,顏色從焦黑轉成灰褐,最後透明;煙柱一直連著
      const late = up(5, 18); Rf = 1.4 + 8.4 * g1 + 7.0 * (1 - exp(-t * 0.5)) + 13 * (1 - exp(-max(0, t - 3) * 0.075)); fM = 0.08 + 0.60 * (1 - exp(-t * 0.72)) + 0.05 * late; Y = 1.4 + 27 * hf * (1 - exp(-t * 0.40 / hf ** 0.5)) * sm(0, 0.6, t + 0.25) + 6 * lv * (1 - exp(-t * 0.12)); rs = 1.1 + 3.2 * (1 - exp(-t * 0.8)) + 1.6 * late; H = 0.98 * exp(-t * 0.30) + 0.62 * exp(-t * 4.5); Hs = 1.05 * exp(-t * 0.60);
      foot = 1 - 2 * up(2.4, 5.2); stem = mix(1, 0.55, up(6, 14)); kr = 3 + 10.5 * (1 - exp(-t * 1.6)) + 0.6 * t; kb = (0.6 + 1.9 * g1) * (1 - 0.45 * up(2.0, 5.4)); kd = 1 - up(2.0, 5.4); rise = Y * 1.35 + 1.6 * max(0, t - 4); D = 4.2 * mix(1, 0.17, up(5, 17)) * out; soft = mix(0.06, 0.24, up(0.6, 7)) + 0.75 * late; er = 0.10 * late; str = 1.9 * up(5, 22);
      const g = up(4.5, 13); c = [0.135, 0.115, 0.102].map((v, i) => mix(v, [0.40, 0.355, 0.31][i], g)); jet = [34, 2.2 / (1 + 0.7 * t) * up(0, 0.05) * (1 - up(1.6, 3.4)) * (short ? 0.6 : 1)];   // 土幕:坑裡的土斜斜往外掀,前端參差
    } else {
      // 落水:水束從落點往四面八方噴上去、彎著落下(見 wJet);底下水面炸成一堆白沫,外圍一堵水牆往外推
      Rf = 2.0 + 6.5 * g1 + 2.0 * (1 - exp(-t * 0.8)); fM = 0.50; Y = 0.4 - 3.5 * up(1.8, 5); rs = 0.5; H = 1.15 * exp(-t * 7); Hs = 0; foot = 0; stem = 0; rise = 0; roll *= 0.6;
      kr = 3 + 14 * (1 - exp(-t * 0.85)) + 1.2 * t; kb = (0.8 + 2.5 * g1) * (1 - 0.55 * up(0.7, 3.6)); kd = 1 - up(1.4, 3.8); D = 3.2 * (1 - up(3.0, 6)); soft = 0.22 + 0.4 * up(1.5, 5); er = 0.7 * up(3, 6.5); c = [0.86, 0.88, 0.88]; jet = [38 * hf ** 0.4, 2.6 / (1 + 0.55 * t) * up(0, 0.06) * (1 - up(3.0, 4.8))];
    }
    const M = Rf * fM, b = Rf * (1 - fM), f1 = max(0, o.fade); D *= f1; jet[1] *= f1;
    V.set([o.x, o.y, o.z, q, M, b, Y, rs, roll, rise, H, D, 0.86 * wind, -0.50 * wind, er, 0.30 * (1 + 0.25 * lv), foot, stem, Hs, 0.50 * exp(-t * 2.2), ...c, o.seed, ...(wet ? [0.74, 0.79, 0.79] : o.soil.map(v => v * 0.62)), soft]);
    // 凝結雲:衝擊波後面壓力驟降,水氣一瞬間凝成白罩,一出現就開始破
    const d = wet || short ? 0 : sm(0.16, 0.9, lv); V.set([9 + 17 * (1 - exp(-t * 2.2)), d * f1 * 0.95 * up(0.07, 0.17) * (1 - up(0.34, 0.62)), mix(0.12, 0.92, up(0.08, 0.60)), 0.25 + 1.9 * up(2.5, 13), kr, kd > 0.01 ? kb : 0, wet ? 0.5 : 0.62, wet ? 0 : 0.66 * exp(-t * 0.105) * up(1.2, 3.2) * (1 - up(10, 16)), wet ? 1 : 0, wet ? 0.24 : 0.66, wet ? 0 : 0.95 * up(0.6, 1.6) * exp(-t * 0.10), kd, str, jet[0], t, jet[1], short ? 1 : 2, wet ? 0 : 22 * up(4.2, 9.5), 0, 0], 28);
  }
  update(dt) {
    // 主衝擊波掃到誰,誰就被往外推、很快散掉;太多團時最舊的先退場(不會突然消失)
    const W0 = this.wash; if (W0) { W0.t += dt; const R = waveR(W0.A, W0.t) * 0.9; for (const o of W0.L) { const dx = o.x - W0.x, dz = o.z - W0.z, d = hypot(dx, dz); if (d < R) { o.gone ||= 1; const v = 9 * o.q * dt / o.w * exp(-W0.t / o.w) / max(d, 1); o.x += dx * v; o.z += dz * v; } } if (W0.t > 3 * (W0.L[0]?.w ?? 1)) this.wash = null; }
    this.L.sort((a, b) => a.t / a.end - b.t / b.end); const real = dt / max(0.05, this.S.slow ?? 1); this.L.forEach((o, i) => { if (o.gone) o.fade -= o.gone > 1 ? real / 0.5 : dt / (1.5 * o.w); o.t += dt / o.w * (o.gone ? 3.2 : 1) * (i > MAXC - 6 && !o.main ? 1 + 0.5 * (i - MAXC + 6) : 1); }); if (this.L.some(o => o.t >= o.end || o.fade <= 0)) this.L = this.L.filter(o => o.t < o.end && o.fade > 0); let i = 0; for (const o of this.L) { this.#shape(o); this.data.set(o.V, i++ * W * 4); } this.un.value = i; if (i) this.tex.needsUpdate = true;
  }
  clear() { this.L = []; this.wash = null; this.un.value = 0; }
}
