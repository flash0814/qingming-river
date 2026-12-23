// 墜落的隕石看得到的一切:石頭、弓形震波、電漿殼、火尾、留在天上的煙柱、剝落的碎塊、火星、凝結環、鏡頭眩光。
// 火與煙是真的體積:以飛行方向為軸,沿視線一步步累加。每一樣東西是一列參數,放在同一張小貼圖裡,各畫一次就畫完全部;落地之後煙柱還留在天上,跟著風慢慢散。
//   const c = new Comets(S); const o = c.add({ end, dir, R, v, … }); c.update(dt); c.prime(); c.clear();
import * as THREE from 'three/webgpu';
import { attribute, varying, uniform, texture, sampler, texture3D, float, int, vec2, vec4, wgslFn, instanceIndex, positionGeometry, normalGeometry, cameraViewMatrix, cameraProjectionMatrix, screenCoordinate } from 'three/tsl';
import { FT, uCamPos, uTime, wIGN } from '../core/frame.js';
import { lit, clipOf, wIrr } from '../core/shade.js';
import { wWorld } from '../core/pipeline.js';
import { rng } from '../world/layout.js';
import { K } from './state.js';
import { surgeArgs, wVeil } from './sprites.js';

const { sin, cos, min, max, exp, sqrt, PI, hypot, acos, random } = Math, V = (x = 0, y = 0, z = 0) => new THREE.Vector3(x, y, z), clamp = (x, a, b) => max(a, min(b, x)), sm = (a, b, x) => { const t = clamp((x - a) / (b - a), 0, 1); return t * t * (3 - 2 * t); }, mix = (a, b, t) => a + (b - a) * t, TAU = PI * 2;
const CAP = 224, ROCK = 128, FLARE = 96, EMIT = 48, RING = 48, PER = 170, COL = 8, R1 = CAP, R2 = R1 + ROCK, R3 = R2 + FLARE, R4 = R3 + EMIT, ROW = R4 + RING;   // 參數貼圖:每列八格,依序是火與煙、石頭、眩光、噴火星的、環
const flat = n => varying(n).setInterpolation(THREE.InterpolationSamplingType.FLAT);

// ───── 形狀 ─────
// 長度都以石頭半徑 R 為單位,x 是沿來路往回幾個半徑(0 在石頭中心,負的在前面)
const wRs = wgslFn(/* wgsl */`fn qRs(x0: f32) -> f32 { let x = max(x0, 0.0); return 0.90 + 1.15 * (1.0 - exp(-x / 9.0)) + 1.15 * pow(x / 60.0, 0.74); }`);   // 煙柱的半徑
const wEnv = wgslFn(/* wgsl */`fn qEnv(x: f32, g: f32) -> f32 { if (x < 1.6) { let u = (x - 1.6) / 3.15; return 2.25 * sqrt(max(1.0 - u * u, 0.0)); } return 1.13 * qRs(x) * g + 1.02 * exp((1.6 - x) / 7.0); }`, [wRs]);   // 全部東西的外框
// 雜訊貼圖沿自己的三個軸每隔一段就重複,直直一條煙看起來會像一串珠子;座標先轉一個角度再取
const wSkew = wgslFn(/* wgsl */`fn qSkew(p: vec3f) -> vec3f { return mat3x3f(0.745002, 0.521171, 0.416357, 0.512600, -0.846698, 0.142633, 0.426865, 0.107162, -0.897944) * p; }`);
// 被風吹歪、扭開:只跟沿線的位置有關,回傳垂直於軸的位移(公尺)。R:越大的隕石彎得越長越緩,不然看起來像折斷
const wDrift = wgslFn(/* wgsl */`fn qDrift(s0: f32, w: vec4f, sd: f32, R: f32) -> vec2f { let s = s0 * pow(2.5 / R, 0.85); let k = 0.35 + 0.65 * smoothstep(0.0, 500.0, s); return w.xy * k + vec2f(sin(s * 0.021 + sd * 9.0) + 0.55 * sin(s * 0.052 + sd * 23.0), cos(s * 0.018 + sd * 15.0) + 0.55 * sin(s * 0.047 + sd * 31.0)) * w.z; }`);

// 塵與蕈狀雲都在底下:鏡頭跟它都比雲頂(top)高時,中間不會有東西擋著
const wHigh = wgslFn(/* wgsl */`fn qHigh(g: vec4f, y: f32, top: f32) -> vec4f { return mix(g, vec4f(0.0, 0.0, 0.0, 1.0), smoothstep(top, top + 80.0, y)); }`);

const wHull = wgslFn(/* wgsl */`
fn qHull(C: texture_2d<f32>, id: f32, p: vec3f, cam: vec3f) -> vec3f {
  let j = i32(id + 0.5); let a = textureLoad(C, vec2i(0, j), 0); let b = textureLoad(C, vec2i(1, j), 0); let c = textureLoad(C, vec2i(2, j), 0); let d = textureLoad(C, vec2i(3, j), 0); let w = textureLoad(C, vec2i(5, j), 0);
  let e2 = cross(b.xyz, c.xyz); let Rh = a.w; let rim = select(0.0, 1.0, p.z > 0.001 && p.z < 0.999);
  // 落地後煙柱會被吹彎,外殼不跟著彎:用一根直的錐管把彎曲整段包住。它一定要是凸的,不然順著看過去會疊到自己,同一個像素畫兩次,疊到的邊就是一道硬邊
  if (d.z > 0.0) {
    let R0 = textureLoad(C, vec2i(7, j), 0).x; let u = clamp((p.z - 0.04) / 0.92, 0.0, 1.0); let f = u * sqrt(u); let l = mix(-c.w, b.w, f); let n = max((c.w + b.w) * pow(2.5 / R0, 0.85) / 500.0, 0.01);
    let pad = length(w.xy) * 0.65 * (max(1.0 - 1.0 / n, 0.0) + 0.1) + w.z * 2.2; let r = (qEnv(l / Rh, w.w) * Rh + pad) * 1.02 * rim; let dr = w.xy * mix(0.35, 0.35 + 0.65 * smoothstep(0.0, 1.0, n), f);
    return a.xyz + b.xyz * l + c.xyz * (p.x * r + dr.x) + e2 * (p.y * r + dr.y);
  }
  let l0 = 2.2 * Rh; var l = 0.0; if (p.z < 0.24) { l = mix(-1.95 * Rh, l0, p.z / 0.24); } else { l = mix(l0, b.w, pow(max((p.z - 0.24) / 0.76, 0.0), 2.6)); }
  let x = l / Rh; let r = select(qEnv(x, w.w) * 1.10, 2.75 * sqrt(max(1.0 - (x - 1.6) * (x - 1.6) / 14.4, 0.05)), x < 1.6) * Rh * rim; return a.xyz + b.xyz * l + c.xyz * (p.x * r) + e2 * (p.y * r);
}`, [wEnv]);

// 電漿的顏色(1 = 畫面上的亮):暗紅、橘、黃、白熱
const wPlasma = wgslFn(/* wgsl */`fn qPlasma(t: f32) -> vec3f { var c = vec3f(0.75, 0.050, 0.004) * (0.9 * smoothstep(0.02, 0.28, t)); c = mix(c, vec3f(1.0, 0.18, 0.016) * 4.0, smoothstep(0.24, 0.54, t)); c = mix(c, vec3f(1.0, 0.41, 0.070) * 8.6, smoothstep(0.52, 0.84, t)); c = mix(c, vec3f(1.0, 0.66, 0.30) * 16.0, smoothstep(0.80, 1.02, t)); return mix(c, vec3f(1.0, 0.86, 0.68) * 44.0, smoothstep(0.98, 1.28, t)); }`);

// 火與煙一列八格:[頭, 看起來的半徑][軸, 煙尾多長][側向, 離落點多遠][火多亮, 流過多遠, 落地幾秒, 種子][煙多濃, 多碎, 幾秒散掉, 速度][被風吹走的 x、y, 扭開幾公尺, 鼓大幾倍][火尾多長, 步距倍率, 煙多淡(超過 1 的部分是落地後散掉的進度), 被爆心吹開多遠][真的半徑, 紋理多細, 畫意, 離鏡頭多近就淡掉]
const wComet = wgslFn(/* wgsl */`
fn qComet(C: texture_2d<f32>, id: f32, F: texture_2d<f32>, dt: texture_depth_2d, nt: texture_3d<f32>, ns: sampler, px: vec2f, P: vec3f, cam: vec3f, inv: mat4x4f, pk: f32, g0: texture_2d<f32>, g1: texture_2d<f32>, g2: texture_2d<f32>, g3: texture_2d<f32>, gs: sampler, Z: vec4f, top: f32, fg: texture_2d<f32>, hot: vec4f, hr: f32) -> vec4f {
  let j = i32(id + 0.5); let a = textureLoad(C, vec2i(0, j), 0); let b = textureLoad(C, vec2i(1, j), 0); let c = textureLoad(C, vec2i(2, j), 0); let d = textureLoad(C, vec2i(3, j), 0); let e = textureLoad(C, vec2i(4, j), 0); let w = textureLoad(C, vec2i(5, j), 0); let k = textureLoad(C, vec2i(6, j), 0);
  let H = a.xyz; let e7 = textureLoad(C, vec2i(7, j), 0); let R0 = e7.x; let fq = e7.y; let ik = e7.z; let A = b.xyz; let lm = b.w; let e1 = c.xyz; let e2 = cross(A, e1); let sh = c.w; let fire = d.x; let fl = d.y; let tl = d.z; let sd = vec3f(d.w, fract(d.w * 7.13), fract(d.w * 3.71));
  let dim = vec2f(textureDimensions(dt)); let z = textureLoad(dt, vec2i(px), 0); let len = distance(P, cam); let dir = (P - cam) / len; var t1 = len; if (z > 0.0) { t1 = min(t1, distance(qWorld(px / dim, z, inv), cam)); }
  let o = cam - H; let O = vec3f(dot(o, A), dot(o, e1), dot(o, e2)); let D = vec3f(dot(dir, A), dot(dir, e1), dot(dir, e2)); let Rh = a.w; let U = 6.06 * textureLoad(F, vec2i(${K.GLOW}, 0), 0).w; let nz = qIGN(px, textureLoad(F, vec2i(2, 0), 0).w);
  var S = vec3f(0.0); var T = 1.0; var far = 0.0; var wt = 0.0;
  // 弓形震波:罩在石頭前面的一層殼,一層薄而利、一層厚而柔。穿過殼的路越長越亮,所以邊緣自然亮成一道弧;往後漸淡,厚薄閃動。前半片在最前面,後半片等累加到那裡再加
  var tb = 1e9; var Sb = vec3f(0.0);
  if (tl <= 0.0 && fire > 0.01) {
    let Q = O / Rh - vec3f(0.12, 0.0, 0.0); let qb = dot(Q, D); let qq = max(dot(Q, Q) - qb * qb, 0.0); let ro = 1.47; let ie = ro - sqrt(qq);
    if (ie > -0.5 && qb < 0.0) { let hq = sqrt(max(ro * ro - qq, 0.0)); let thin = hq - sqrt(max(1.985 - qq, 0.0)); let wide = hq - sqrt(max(1.30 - qq, 0.0)); let so = smoothstep(0.0, 0.13, ie); let halo = 0.30 * exp(-abs(ie) * 7.0) * smoothstep(-0.48, -0.10, ie); for (var i = 0; i < 2; i++) {
      let th = -qb + hq * select(-1.0, 1.0, i == 1); if (th <= 0.05 || th * Rh > t1) { continue; } let nm = normalize(Q + D * th); let ct = -nm.x; let fd = smoothstep(-0.05, 0.72, ct) * exp((ct - 1.0) * 1.15); if (fd < 0.002) { continue; } let p = nm * ro;
      let v = textureSampleLevel(nt, ns, vec3f((p.x - fl * 0.7) * 0.10, p.yz * 0.17) + sd, 0.0).rg; let v2 = textureSampleLevel(nt, ns, vec3f((p.x - fl) * 0.24, p.yz * 0.66) + sd.yzx, 0.0).r; let fk = 0.25 + 1.15 * smoothstep(0.22, 0.88, v.r) + 0.75 * smoothstep(0.50, 0.95, v2);
      let col = (mix(vec3f(0.42, 0.50, 1.55), vec3f(1.0, 0.93, 0.92), smoothstep(0.45, 0.98, ct)) * (thin * so * 20.0 * fk) + mix(vec3f(0.36, 0.26, 1.10), vec3f(1.0, 0.76, 0.66), smoothstep(0.35, 0.95, ct)) * (wide * so * 3.0 * fk + halo * 5.0 * (0.85 + 0.3 * v.r))) * (fd * fire * U * (1.0 - 0.97 * ik)); if (i == 0) { S += col; } else { tb = th * Rh; Sb = col; }
    } }
  }
  // 夾在前後兩個端面之間
  let bent = tl > 0.0; var t0 = 0.15; let lo = select(-1.5 * Rh, -sh, bent); if (abs(D.x) > 1e-5) { let ta = (lo - O.x) / D.x; let tz = (lm - O.x) / D.x; t0 = max(t0, min(ta, tz)); t1 = min(t1, max(ta, tz)); } else if (O.x < lo || O.x > lm) { t1 = -1.0; }
  // 一步步逼近外框,省掉外面的空白。飛行中是直的,用牛頓法;落地後是彎的,牛頓法會一腳跨過整段煙,所以每步只走「還差多遠 ÷ 這個距離最快能變多快」,一定不會跨過頭
  var t = t0; var adv = 0.7;
  if (bent) {
    adv = 1.0 / (length(D.yz) + abs(D.x) * (0.18 + pow(2.5 / R0, 0.85) * (0.002 * length(w.xy) + 0.067 * w.z)));
    for (var i = 0; i < 9; i++) { if (t >= t1) { break; } let p = O + D * t; let g = length(p.yz - qDrift(sh + p.x, w, d.w, R0)) - Rh * qEnv(max(p.x / Rh, 1.6), w.w); if (g < 0.02 * Rh) { break; } t += g * adv; }
  } else {
    let hs = 0.08 * R0; for (var i = 0; i < 7; i++) {
      if (t >= t1) { break; } let p = O + D * t; let g = length(p.yz) - Rh * qEnv(max(p.x / Rh, 1.6), w.w); if (g < 0.02 * Rh) { break; }
      let p2 = p + D * hs; let v = (g - length(p2.yz) + Rh * qEnv(max(p2.x / Rh, 1.6), w.w)) / hs; if (v < 1e-3) { t = 1e9; break; } t += g / v;
    }
  }
  if (t < t1) {
    let L = textureLoad(F, vec2i(0, 0), 0).xyz; let E = textureLoad(F, vec2i(1, 0), 0).rgb; let up = qIrr(F, vec3f(0.0, 1.0, 0.0)); let dn = qIrr(F, vec3f(0.0, -1.0, 0.0)); let sde = qIrr(F, -dir * vec3f(1.0, 0.2, 1.0)); let ph = 0.75 + 1.7 * pow(clamp(0.5 + 0.5 * dot(dir, L), 0.0, 1.0), 8.0);
    let Ll = vec3f(dot(L, A), dot(L, e1), dot(L, e2)); let Lr = max(length(Ll.yz), 0.12); let l2 = Ll.yz / Lr; let Ls = qSkew(Ll) * 0.040; let P0 = 7.5 * R0 / fq; let on = textureLoad(F, vec2i(${K.HEAD}, 0), 0).z; let ba = textureLoad(F, vec2i(${K.BOLT}, 0), 0); let bb = textureLoad(F, vec2i(${K.BOLT + 1}, 0), 0); let other = on > 0.5 && (tl > 0.0 || distance(ba.xyz, H) > R0 * 2.0);
    // 落地後從頭頂往下散(ds 是進度)。淡出照畫面上的角度分配,不照公尺:最遠的一千多公尺在畫面上只剩一小截,照公尺淡會像樹樁一樣突然收掉
    let ds = clamp(k.z - 1.0, 0.0, 1.0); let turn = smoothstep(0.0, 0.22, ds); let Lt = max(lm + min(sh, 0.0), 1.0); let sv = sh + O.x; let rv = max(length(O.yz), 0.04 * Lt); let h0 = atan(-sv / rv); let h1 = max(atan((Lt - sv) / rv) - h0, 1e-3);
    // 煙的步子大,每一步都錯開一點(見下面的 fract),不然會看到一圈圈等高線
    var st = 0.0; var was = false; let Re = Rh; var xl = 0.0;
    for (var i = 0; i < 100; i++) {
      if (t >= t1 || T < 0.015) { break; } let p = O + D * (t + st * select(0.0, fract(nz + f32(i) * 0.618034) - 0.5, bent || xl > 14.0)); var q = p.yz; if (bent) { q -= qDrift(sh + p.x, w, d.w, R0); } let x = p.x / Re; xl = x; let r = length(q) / Re; let ev = qEnv(x, w.w);
      st = Re * k.y * clamp(0.080 + 0.030 * max(x, 0.0), 0.080, 0.115 * ev); st = max(st, (t1 - t) / f32(101 - i)) * select(1.0, 0.35 + 0.65 * nz, i == 0);
      if (r > ev) { if (was && !bent) { break; } t += max(st, (r - ev) * Re * adv); continue; } was = true; var den = 0.0; var G = vec3f(0.0); let lod = log2(max(t * 1.3 / pk, st * select(0.22, 0.34, bent)) * 128.0);   // 一個像素(或一步)比雜訊的格子還大時,取比較糊的那一層
      // 火:貼著石頭的殼、中間的亮芯,往後拉長、撕開;沒有火的縫裡是黑煙
      if (fire > 0.005 && x < k.x * 3.4) {
        let nl = textureSampleLevel(nt, ns, qSkew(vec3f((x - fl * 0.8) * 0.030, q / Re * 0.115)) + sd.yzx, 0.0).r; let lk = mix(1.0, 0.42 + 1.16 * nl, smoothstep(-1.0, 7.0, x)); let rf = lk * select(0.32 + 1.42 * exp((1.2 - x) / k.x), 1.74 * sqrt(max(1.0 - (x - 1.2) * (x - 1.2) / 6.6, 0.0)), x < 1.2);
        if (r < max(rf * 1.8 + 0.15, qRs(x) * 1.4)) {
          let n1 = textureSampleLevel(nt, ns, qSkew(vec3f((x - fl) * 0.072, q / Re * 0.27)) * fq + sd, max(lod - log2(Re * 3.7 / fq), 0.0)).rg; let n2 = textureSampleLevel(nt, ns, qSkew(vec3f((x - fl * 1.3) * 0.26 + n1.r * 0.16, q / Re * 0.86 + n1.g * 0.11)) * fq + sd.zxy, max(lod - log2(Re * 1.16 / fq), 0.0)).rg; var n3 = 0.5; let l3 = lod - log2(Re * 0.40 / fq); if (l3 < 2.6) { n3 = textureSampleLevel(nt, ns, qSkew(vec3f((x - fl * 1.6) * 0.62 + n2.r * 0.20, q / Re * 2.5 + n2.g * 0.16)) * fq + sd.yxz, max(l3, 0.0)).g; } let n = n1.r * 0.52 + n2.g * 0.36 + n3 * 0.12; let tu = smoothstep(-1.2, 3.5, x); let fi = 1.0 - abs(2.0 * n2.r - 1.0); let fi2 = 1.0 - abs(2.0 * n1.g - 1.0);
          let m = 1.0 - r / rf; let q0 = m + (n - 0.5) * mix(0.22, 1.75, tu) - 0.42 * smoothstep(3.0, k.x * 2.2, x) - 0.45 * smoothstep(k.x * 1.2, k.x * 3.2, x); var f = smoothstep(0.0, 0.22, q0) * smoothstep(ev, ev * 0.86, r);
          f *= 1.0 - 0.94 * smoothstep(5.2, 1.6, x) * smoothstep(-0.3, 0.6, x) * smoothstep(1.16, 0.78, r + (n1.g - 0.5) * 0.5);   // 石頭背後是空的
          let co = smoothstep(1.8, 6.0, x) * exp(-max(x - 5.0, 0.0) / (k.x * 1.3)) * exp(-r * r * (3.4 + 5.0 * n2.r)); f = max(f, co);
          if (f > 0.003) { let tp = (0.44 * exp(-(x + 1.38) / 1.5) + 0.70 * exp(-(x + 1.38) / (k.x * 2.3)) + 0.08) * (0.66 + 0.46 * clamp(q0 * 1.3, 0.0, 1.0)) + (0.50 * (fi - 0.52) + 0.36 * (fi2 - 0.5) + 0.34 * (n - 0.5) + 0.26 * (n3 - 0.5)) * max(tu, 0.62 * smoothstep(0.4, -0.4, x)) + 0.46 * co + 0.06 * smoothstep(-0.2, -1.0, x); let sg = f * mix(1.35, 0.80, smoothstep(-0.8, 1.2, x)) * (1.0 - 0.48 * smoothstep(-0.1, 0.8, x) * smoothstep(4.6, 2.0, x)) * (0.12 + 0.88 * smoothstep(0.16, 0.58, tp)) * smoothstep(k.x * 3.4, k.x * 1.5, x) * (1.0 - 0.45 * ik * smoothstep(2.0, 0.0, x)) / Re; G += qPlasma(mix(tp, min(0.20 + 0.36 * tp, 0.60), ik)) * (U * fire * sg * (1.0 - 0.45 * ik)); den += sg; if (ik > 0.01) { den += ik * 5.0 * smoothstep(0.13, 0.03, abs(q0 - 0.10)) * step(co, 0.3) / Re; } }
          let bk = smoothstep(0.02, 0.34, 0.85 * (1.0 - r / (qRs(x) * mix(1.05, 0.62 + 0.80 * nl, smoothstep(30.0, 14.0, x)))) + (0.50 - n) * 1.55 - 0.12) * smoothstep(2.0, 9.0, x) * smoothstep(40.0, 14.0, x) * min(e.x, 1.6) * 1.05; if (bk > 0.004) { let sg = bk / Re; G += (vec3f(0.050, 0.043, 0.038) * 0.3183 * (E * 0.55 + up * 0.5) * (0.5 + n) + vec3f(1.0, 0.24, 0.030) * (U * fire * 4.4 * exp(-x / (k.x * 1.25)) * (0.012 + 1.7 * pow(max(fi2, 0.0), 5.0) * n2.r))) * sg; den += sg; }
        }
      }
      // 煙:往後越濃、越淡色;雜訊固定在世界座標,不會跟著隕石游動
      let sb = (sh + p.x) / R0; let an = q.x / max(r * Re, 1e-3); let rs = qRs(x) * w.w * (0.90 + smoothstep(8.0, 40.0, x) * (0.10 * sin(sb * 0.37 + d.w * 40.0 + an * 1.3) + 0.08 * sin(sb * 0.153 + d.w * 17.0) + 0.07 * sin(sb * 0.83 + an * 2.1 + d.w * 9.0))); let rn = r / rs;
      if (e.x > 0.01 && x > 7.0 && rn < 1.0) {
        let s = sh + p.x; let W = qSkew(vec3f(s, q)) / P0 + sd; let lw = max(lod - log2(P0), 0.0); let nA = textureSampleLevel(nt, ns, W, lw).rg; let nD = textureSampleLevel(nt, ns, W * 3.7 + nA.r * 0.09, lw + 1.9).rg; let n = nA.r * 0.64 + nD.g * 0.36; let age = p.x / e.w; var en = smoothstep(0.12, 0.96, (p.x + min(sh, 0.0)) / Lt); if (bent) { en = mix(en, smoothstep(0.55 - 0.35 * ds, 1.02 - 0.12 * ds, (atan((s - sv) / rv) - h0) / h1), turn); } let ft = smoothstep(0.55, 1.35, (s + 0.5) / max(k.w, 0.01)); let er = e.y + 1.7 * smoothstep(0.25 * e.z, e.z, age) + 0.9 * en + 0.7 * (1.0 - ft); let cv = smoothstep(0.0, 0.20, 1.10 * (1.0 - rn * rn) - (1.0 - n) * er) * smoothstep(8.0, 34.0, x) * ft * (1.0 - en) * (1.0 - en);
        if (cv > 0.004) {
          let sg = cv * e.x / ((1.0 + min(x, 300.0) * 0.004) * rs * Re); let qn = q / (rs * Re); let bq = dot(qn, l2); let od = (sqrt(max(bq * bq + 1.0 - rn * rn, 0.0)) - bq) / Lr * e.x * 0.42; let nl = textureSampleLevel(nt, ns, W + Ls, lw).r; let bump = clamp(1.0 + (nA.r - nl) * 3.4, 0.20, 2.1) * (0.40 + 1.2 * n); let ny = (e1.y * q.x + e2.y * q.y) / max(r * Re, 1e-3) * rn;
          var l = E * ph * (0.80 * exp(-od) + 0.20 * exp(-od * 0.22)) * bump + (mix(dn, up, 0.5 + 0.5 * ny) * 0.55 + sde * 0.30) * (0.35 + 0.9 * n); if (other) { let v = ba.xyz - (cam + dir * t); l += bb.rgb * (0.5 / (dot(v, v) + ba.w)); }
          if (hot.w > 0.0 && bent) { let v = hot.xyz - (cam + dir * t); let v2 = dot(v, v); let nv = (dot(e1, v) * q.x + dot(e2, v) * q.y) / max(r * Re * sqrt(v2), 1e-3) * rn; l += vec3f(1.0, 0.44, 0.13) * (turn * U * hot.w / (0.5 * hr + v2) * (0.5 + 0.5 * nv) * (0.4 + 0.9 * n)); }   // 蕈狀雲還燙的時候,朝它那一面映著橘光
          let al = mix(vec3f(0.105, 0.090, 0.079), vec3f(0.40, 0.36, 0.32), min(k.z, 1.0) * smoothstep(8.0, 62.0, x)); G += (al * 0.3183 * l + vec3f(1.0, 0.25, 0.03) * (U * fire * 5.5 * exp(-x / (k.x * 1.35)) * (0.008 + 1.6 * pow(max(1.0 - n, 0.0), 5.0)) * mix(1.0, 0.25, rn))) * sg; den += sg;
        }
      }
      if (tb < t) { S += T * Sb; tb = 1e9; }
      if (den > 0.0) { let al = (1.0 - exp(-den * st)) * smoothstep(e7.w * 0.12, e7.w, t); let g = T * al; S += g * G / den; far += g * t; wt += g; T *= 1.0 - al; } t += st;
    }
  }
  if (tb < 1e8) { S += T * Sb; } let al = 1.0 - T; if (al < 0.002 && max(S.r, S.b) < 0.001 * U) { discard; }
  let fd = select(length(o), far / max(wt, 1e-5), wt > 1e-3);
  // 留在天上的煙柱在幾百公尺外,要跟景物一樣隔著一層霧(同塵牆的算法),不然夜裡會黑成一塊
  if (bent && ik < 0.99) { let hd = vec2f(textureDimensions(fg)); let fo = textureLoad(fg, vec2i(clamp(px / dim * hd, vec2f(0.0), hd - 1.0)), 0); var Df = 1400.0; if (z > 0.0) { Df = clamp(distance(qWorld(px / dim, z, inv), cam), 1.0, 1400.0); } let fv = pow(clamp(fo.a, 1e-3, 1.0), min(fd / Df, 1.0)); S = mix(S, S * fv + fo.rgb * ((1.0 - fv) / max(1.0 - fo.a, 1e-3) * al), smoothstep(1.0, 1.22, k.z) * (1.0 - ik)); }
  let gd = qHigh(qVeil(F, g0, g1, g2, g3, gs, px / dim, fd, Z), min(cam.y, cam.y + dir.y * fd), top); return vec4f(S * gd.a + gd.rgb * al, al);
}`, [wEnv, wRs, wDrift, wSkew, wPlasma, wWorld, wIGN, wIrr, wVeil, wHigh]);

// ───── 石頭 ─────
const wRockV = wgslFn(/* wgsl */`fn qRockV(C: texture_2d<f32>, id: f32, p: vec4f, k: i32) -> vec3f { let j = i32(id + 0.5) + ${CAP}; return vec3f(dot(textureLoad(C, vec2i(k, j), 0), p), dot(textureLoad(C, vec2i(k + 1, j), 0), p), dot(textureLoad(C, vec2i(k + 2, j), 0), p)); }`);
// 表面:焦黑的殼、熔開的裂縫、迎風面燒到白熱。回傳 [顏色][法線][自發光]
const wRock = wgslFn(/* wgsl */`
fn qRock(C: texture_2d<f32>, id: f32, F: texture_2d<f32>, nt: texture_3d<f32>, ns: sampler, L: vec3f, n0: vec3f, time: f32) -> mat3x3f {
  let j = i32(id + 0.5) + ${CAP}; let g = textureLoad(C, vec2i(6, j), 0); let m = textureLoad(C, vec2i(7, j), 0); let U = 6.06 * textureLoad(F, vec2i(${K.GLOW}, 0), 0).w; let s = L * 0.21 * m.z + m.x; let h = 0.012;
  let c0 = textureSampleLevel(nt, ns, s, 0.0).rg; let d0 = textureSampleLevel(nt, ns, s * 3.3, 0.0).rg; let q = vec3f(textureSampleLevel(nt, ns, s + vec3f(h, 0.0, 0.0), 0.0).r, textureSampleLevel(nt, ns, s + vec3f(0.0, h, 0.0), 0.0).r, textureSampleLevel(nt, ns, s + vec3f(0.0, 0.0, h), 0.0).r) - c0.r; let q2 = vec3f(textureSampleLevel(nt, ns, s * 3.3 + vec3f(h, 0.0, 0.0), 0.0).r, textureSampleLevel(nt, ns, s * 3.3 + vec3f(0.0, h, 0.0), 0.0).r, textureSampleLevel(nt, ns, s * 3.3 + vec3f(0.0, 0.0, h), 0.0).r) - d0.r;
  let r0 = textureLoad(C, vec2i(0, j), 0).xyz; let r1 = textureLoad(C, vec2i(1, j), 0).xyz; let r2 = textureLoad(C, vec2i(2, j), 0).xyz; let gl = q * 5.0 + q2 * 3.0; let N = normalize(normalize(n0) - vec3f(dot(r0, gl), dot(r1, gl), dot(r2, gl)) / m.y * 0.55);
  // 裂縫:細胞的邊界,寬窄不一
  var f1 = 9.0; var f2 = 9.0; let u = L * 1.9 * m.z + m.x * 17.0 + (c0.g - 0.5) * 0.5; let iu = floor(u); let fu = fract(u); for (var z = -1; z <= 1; z++) { for (var y = -1; y <= 1; y++) { for (var x = -1; x <= 1; x++) { let o = vec3f(f32(x), f32(y), f32(z)); let e = o + qHash33(iu + o + 11.0) - fu; let l = dot(e, e); if (l < f1) { f2 = f1; f1 = l; } else if (l < f2) { f2 = l; } } } }
  let ck = sqrt(f2) - sqrt(f1); let wd = 0.05 + 0.13 * c0.r * c0.r; let cr = smoothstep(wd, wd * 0.15, ck); let ha = smoothstep(0.42, 0.0, ck); let fr = clamp(dot(N, g.xyz) * 0.62 + 0.46, 0.0, 1.0); let pul = 0.82 + 0.18 * sin(time * 9.0 + c0.r * 30.0);
  let hot = g.w * fr * fr * (0.55 + 0.75 * d0.g); let e = vec3f(1.0, 0.33, 0.055) * (cr * (3.5 + 7.0 * fr) * pul) + vec3f(1.0, 0.13, 0.012) * (ha * ha * 0.55) + mix(vec3f(1.0, 0.22, 0.03) * 1.6, vec3f(1.0, 0.68, 0.36) * 17.0, smoothstep(0.30, 1.0, hot)) * smoothstep(0.08, 0.52, hot);
  return mat3x3f(vec3f(0.050, 0.043, 0.039) * (0.45 + 1.1 * d0.r), N, e * U * g.w);
}`, [wgslFn(/* wgsl */`fn qHash33(p: vec3f) -> vec3f { var p3 = fract(p * vec3f(0.1031, 0.1030, 0.0973)); p3 += dot(p3, p3.yxz + 33.33); return fract((p3.xxy + p3.yxx) * p3.zyx); }`)]);

// 有稜有角的石頭:先切出大平面,再敲出一個個指印般的淺坑
function rockGeo(seed, d) {
  const g = new THREE.IcosahedronGeometry(1, d), A = g.attributes.position, r = rng(seed), rv = () => V(r() - 0.5, r() - 0.5, r() - 0.5).normalize(), cut = Array.from({ length: 13 }, () => [rv(), 0.70 + 0.24 * r()]), pit = Array.from({ length: 26 }, () => [rv(), 0.20 + 0.32 * r() ** 2, 0.05 + 0.08 * r()]), v = V(), n = new Float32Array(A.count * 3);
  const at = u => { let l = 1; for (const [m, c] of cut) { const q = u.dot(m); if (q > 0.05) l = min(l, c / q); } for (const [m, w, h] of pit) { const q = sqrt(max(0, 2 - 2 * u.dot(m))) / w; if (q < 1.3) l += h * (q < 1 ? -(1 - q * q) : 0.25 * sm(1.3, 1, q)); } l *= 1 + 0.035 * sin(u.x * 11 + seed) * sin(u.y * 9) * sin(u.z * 13) + 0.012 * sin(u.x * 31) * sin(u.y * 27 + seed) * sin(u.z * 29); return l * (1 + 0.16 * u.y * u.x); };
  const t1 = V(), t2 = V(), a = V(), b = V(), e = 0.02; for (let i = 0; i < A.count; i++) { v.fromBufferAttribute(A, i).normalize(); t1.set(v.y, -v.x, 0); if (t1.lengthSq() < 1e-3) t1.set(0, v.z, -v.y); t1.normalize(); t2.crossVectors(v, t1); const l = at(v); a.copy(v).addScaledVector(t1, e).normalize(); a.multiplyScalar(at(a)); b.copy(v).addScaledVector(t2, e).normalize(); b.multiplyScalar(at(b)); v.multiplyScalar(l); A.setXYZ(i, v.x, v.y, v.z); a.sub(v); b.sub(v); a.cross(b); if (a.dot(v) < 0) a.negate(); a.normalize(); n.set([a.x, a.y, a.z], i * 3); }
  const o = new THREE.InstancedBufferGeometry(); o.setAttribute('position', A); o.setAttribute('normal', new THREE.BufferAttribute(n, 3)); return o;
}

// ───── 眩光 ─────
// 每片一列:[光源, 半徑][種類, 亮度, 半高(佔畫面高), 種子][顏色, 寬高比或位置][中心多亮:離得近時收掉,免得蓋住石頭]。種類:0 光暈、1 橫向光條、2 鏡片裡的鬼影、3 照亮雲與天
const wFlareV = wgslFn(/* wgsl */`
fn qFlareV(C: texture_2d<f32>, id: f32, F: texture_2d<f32>, dt: texture_depth_2d, q: vec2f, cam: vec3f, vp: mat4x4f, inv: mat4x4f, pk: f32, t0: texture_2d<f32>, t1: texture_2d<f32>, t2: texture_2d<f32>, t3: texture_2d<f32>, s: sampler, Z: vec4f, top: f32) -> mat4x4f {
  let j = i32(id + 0.5) + ${R2}; let a = textureLoad(C, vec2i(0, j), 0); let b = textureLoad(C, vec2i(1, j), 0); let c = textureLoad(C, vec2i(2, j), 0); let h = vp * vec4f(a.xyz, 1.0); let off = mat4x4f(vec4f(3.0, 3.0, 0.0, 1.0), vec4f(0.0), vec4f(0.0), vec4f(0.0)); if (h.w < 0.2) { return off; }
  let n = h.xy / h.w; let dim = vec2f(textureDimensions(dt)); let d = distance(a.xyz, cam); let u0 = vec2f(n.x * 0.5 + 0.5, 0.5 - n.y * 0.5); let rp = clamp(a.w * pk / d * 0.9, 2.0, 60.0); var v = 0.0;
  for (var i = 0; i < 14; i++) { let r = sqrt((f32(i) + 0.5) / 14.0) * rp; let g = u0 * dim + r * vec2f(cos(f32(i) * 2.4), sin(f32(i) * 2.4)); if (any(g < vec2f(0.0)) || any(g >= dim)) { v += 1.0; continue; } let z = textureLoad(dt, vec2i(g), 0); if (z <= 0.0 || distance(qWorld(g / dim, z, inv), cam) > d - a.w * 2.6) { v += 1.0; } }
  let out = max(abs(n.x), abs(n.y)); v = v / 14.0 * b.y * qHigh(qVeil(F, t0, t1, t2, t3, s, clamp(u0, vec2f(0.0), vec2f(1.0)), d, Z), min(cam.y, a.y), top).a * smoothstep(1.9, 1.0, out); if (v < 0.002) { return off; }
  var ce = n; var sz = vec2f(b.z * dim.y / dim.x, b.z); if (b.x > 0.5 && b.x < 1.5) { sz.x = b.z * c.w; } if (b.x > 1.5 && b.x < 2.5) { ce = n * c.w; v *= smoothstep(1.2, 0.3, out); } return mat4x4f(vec4f(ce + q * sz, 0.0, 1.0), vec4f(q, b.x, v), vec4f(c.rgb, b.w), textureLoad(C, vec2i(3, j), 0));
}`, [wWorld, wVeil, wHigh]);
const wFlareF = wgslFn(/* wgsl */`
fn qFlareF(F: texture_2d<f32>, dt: texture_depth_2d, px: vec2f, q: vec4f, c: vec4f, m: vec4f, time: f32) -> vec4f {
  let U = 6.06 * textureLoad(F, vec2i(${K.GLOW}, 0), 0).w; let r = length(q.xy); let fl = 0.90 + 0.10 * sin(time * 53.0 + c.w * 9.0) * sin(time * 31.0);
  if (q.z < 0.5) { if (r > 1.0) { discard; } let e = (1.0 - r) * (1.0 - r); let an = atan2(q.y, q.x); let ray = 0.5 + 0.5 * sin(an * 9.0 + c.w * 40.0) * sin(an * 23.0 - c.w * 17.0); let g = 1.7 * m.x * m.x * exp(-r * 17.0) + (0.20 + 0.11 * ray) * exp(-r * 5.2) * (0.45 + 0.55 * m.x) + 0.060 * e; return vec4f(mix(c.rgb, c.rgb * vec3f(1.0, 0.62, 0.36), smoothstep(0.0, 0.55, r)) * (g * e * q.w * fl * U), 0.0); }
  if (q.z < 1.5) { let x = abs(q.x); let y = abs(q.y); let a = pow(max(1.0 - x, 0.0), 2.6); let g = a * (exp(-y * y * 150.0) * 1.0 + exp(-y * 6.0) * 0.12) * smoothstep(1.0, 0.7, y); return vec4f(mix(c.rgb, vec3f(0.30, 0.48, 1.15), smoothstep(0.02, 0.45, x)) * (g * q.w * fl * U), 0.0); }
  if (q.z < 2.5) { if (r > 1.0) { discard; } return vec4f(c.rgb * ((0.25 + 0.75 * smoothstep(0.55, 0.97, r)) * smoothstep(1.0, 0.94, r) * q.w * U), 0.0); }
  if (r > 1.0 || textureLoad(dt, vec2i(px), 0) > 0.0) { discard; } let e = 1.0 - r; return vec4f(c.rgb * (e * e * q.w * fl * (0.35 + 1.9 * exp(-r * 4.5))), 0.0);
}`);

// ───── 火星 ─────
// 沿途甩出去的:一離開就被空氣擋住,留在後面慢慢暗掉。沒有狀態,位置都用公式算。每列:[頭, 半徑][軸, 速度][側向, 飛了幾秒][落地幾秒, 種子, 亮度, 等級的 √]
const wBitV = wgslFn(/* wgsl */`
fn qBitV(C: texture_2d<f32>, id: f32, q: vec2f, r: vec4f, g: vec4f, cam: vec3f, cv: vec4f, time: f32, pk: f32) -> mat4x4f {
  let j = i32(floor((id + 0.5) / ${PER}.0)) + ${R3}; let a = textureLoad(C, vec2i(0, j), 0); let b = textureLoad(C, vec2i(1, j), 0); let c = textureLoad(C, vec2i(2, j), 0); let d = textureLoad(C, vec2i(3, j), 0); let off = mat4x4f(vec4f(0.0, -9999.0, 0.0, 0.0), vec4f(0.0), vec4f(0.0), vec4f(0.0));
  let slow = g.x > 0.80; let life = (0.22 + 0.75 * r.x * r.x) * d.w * select(1.0, 2.8, slow); let ph = time / life + r.y * 9.0 + d.y; let age = fract(ph) * life; if (age < d.x || age > c.w + 0.6) { return off; } let rr = fract(r.zw + floor(ph) * vec2f(0.7548777, 0.5698403)); let e2 = cross(b.xyz, c.xyz);
  let th = rr.x * 6.2831853; let u = c.xyz * cos(th) + e2 * sin(th); let kd = 2.2 + 5.0 * g.y; let fw = b.w * (0.10 + 0.78 * rr.y) * select(1.0, 0.35, slow); let vr = (2.0 + 26.0 * g.z * g.z * g.z) * d.w; let ex = (1.0 - exp(-kd * age)) / kd; let dc = exp(-kd * age);
  let tu = vec3f(sin(age * 9.0 + r.x * 60.0), cos(age * 7.0 + r.y * 50.0), sin(age * 11.0 + r.z * 40.0)) * min(age, 0.8) * 0.9 * d.w; let p = a.xyz + b.xyz * (b.w * age - fw * ex + a.w * (g.w * 1.8 - 0.9)) + u * (a.w * (0.75 + 0.75 * rr.y) + vr * ex) + tu - vec3f(0.0, 1.5 * age * age, 0.0);
  let vl = (b.xyz * -fw + u * vr) * dc - cv.xyz; let ds = distance(p, cam); let V = (cam - p) / ds; let sv = (vl - V * dot(vl, V)) * (cv.w * d.w); let sl = length(sv); let ax = select(c.xyz, sv / max(sl, 1e-4), sl > 1e-3); let ay = normalize(cross(ax, V)); let sz = (0.018 + 0.060 * g.w * g.w) * (0.45 + 0.42 * d.w * d.w); let w = max(sz, ds * 0.95 / pk); let st = min(sl, ds * 0.16);
  let cov = min(sz / w, 1.0) * smoothstep(0.4, 3.0, ds) * w * 1.6 / (w * 1.6 + st * 0.22); let k = age / life; let tw = 0.65 + 0.35 * sin(age * (40.0 + 30.0 * r.z) + r.w * 50.0);
  return mat4x4f(vec4f(p - ax * st * 0.5 + ax * q.y * (w + st * 0.5) + ay * q.x * w, 0.0), vec4f(q, k, cov * d.z * tw * smoothstep(1.0, 0.6, k)), vec4f(p, 0.0), vec4f(0.0));
}`);
const wBitF = wgslFn(/* wgsl */`fn qBitF(F: texture_2d<f32>, q: vec4f, gd: vec4f) -> vec4f { let a = smoothstep(1.0, 0.0, abs(q.x)) * smoothstep(1.0, 0.45, abs(q.y)); return vec4f(qPlasma(1.16 - 0.78 * q.z) * (a * q.w * 6.06 * 1.35 * textureLoad(F, vec2i(${K.GLOW}, 0), 0).w * gd.a), 0.0); }`, [wPlasma]);

// ───── 環 ─────
// 一圈環狀的霧:白的是空氣裡的水氣被震波擠出來的凝結環(留在原地),藍白的是震波甩掉的一層(跟著往後飛)。每列:[圓心, 半徑][軸, 粗細][側向, 濃度][白 0 / 發光 1, 種子]
const wRingV = wgslFn(/* wgsl */`fn qRingV(C: texture_2d<f32>, id: f32, p: vec3f, m: i32) -> vec3f { let j = i32(id + 0.5) + ${R4}; let a = textureLoad(C, vec2i(0, j), 0); let b = textureLoad(C, vec2i(1, j), 0); let c = textureLoad(C, vec2i(2, j), 0); let u = c.xyz * p.x + cross(b.xyz, c.xyz) * p.y; let th = p.z; let n = u * cos(th) + b.xyz * sin(th); if (m == 1) { return n; } return a.xyz + u * a.w + n * b.w; }`);
const wRingF = wgslFn(/* wgsl */`
fn qRingF(C: texture_2d<f32>, id: f32, F: texture_2d<f32>, nt: texture_3d<f32>, ns: sampler, dt: texture_depth_2d, px: vec2f, P: vec3f, n: vec3f, uv: vec3f, cam: vec3f, inv: mat4x4f, gd: vec4f) -> vec4f {
  let j = i32(id + 0.5) + ${R4}; let a = textureLoad(C, vec2i(0, j), 0); let b = textureLoad(C, vec2i(1, j), 0); let c = textureLoad(C, vec2i(2, j), 0); let d = textureLoad(C, vec2i(3, j), 0); let ds = distance(P, cam); let V = (cam - P) / ds; let nv = clamp(dot(normalize(n), V), 0.0, 1.0);
  let v = textureSampleLevel(nt, ns, (P - a.xyz) / a.w * 0.26 + d.y * 7.0, 0.0).rg; let v2 = textureSampleLevel(nt, ns, vec3f(uv.xy * 0.62, uv.z * 0.05) + d.y * 3.0, 0.0).rg; let dim = vec2f(textureDimensions(dt)); let z = textureLoad(dt, vec2i(px), 0); var so = 1.0; if (z > 0.0) { so = clamp((distance(qWorld(px / dim, z, inv), cam) - ds) / (b.w * 1.5), 0.0, 1.0); }
  let lo = select(0.24, 0.36, d.x > 0.5); let v3 = textureSampleLevel(nt, ns, (P - a.xyz) / a.w * 0.95 + d.y * 5.0, 0.0).g; var al = c.w * nv * nv * so * smoothstep(0.5, 3.0, ds) * clamp(smoothstep(lo, lo + 0.50, select(v.r * 0.50 + v2.g * 0.25 + v3 * 0.25, v.r * 0.75 + v2.r * 0.25, d.x > 0.5)) * 1.5, 0.0, 1.0); { let m = cross(-V, b.xyz); let q = cam - a.xyz; let ml = max(dot(m, m), 1e-5); let gap = abs(dot(q, m)) / sqrt(ml); let tn = dot(cross(b.xyz, q), m) / ml; if (d.x < 0.5 || tn < ds - a.w * 0.2) { al *= smoothstep(d.w * 0.75, d.w * 1.15, gap); } } if (al < 0.003) { discard; } let U = 6.06 * textureLoad(F, vec2i(${K.GLOW}, 0), 0).w; if (d.x > 0.5) { return vec4f(mix(vec3f(0.42, 0.42, 1.35), vec3f(1.0, 0.9, 0.95), v2.r) * (al * 3.0 * U * gd.a), al * 0.10); }
  let L = textureLoad(F, vec2i(0, 0), 0).xyz; let E = textureLoad(F, vec2i(1, 0), 0).rgb; let l = E * (0.35 + 0.65 * clamp(dot(normalize(n), L) * 0.6 + 0.5, 0.0, 1.0)) * (0.8 + 1.4 * pow(clamp(0.5 - 0.5 * dot(V, L), 0.0, 1.0), 6.0)) + qIrr(F, vec3f(0.0, 1.0, 0.0)) * 0.8; al *= 0.55; return vec4f((l * 0.27 + vec3f(1.0, 0.5, 0.2) * (d.z * U)) * al * gd.a + gd.rgb * al, al);
}`, [wWorld, wIrr]);

// 雜訊的遠近層級:three 不會替 3D 貼圖做,自己一層層平均好再送上去
function mips(R, src) {
  const L = [src.image]; for (let n = src.image.width; n > 4; n >>= 1) { const a = L.at(-1).data, h = n >> 1, d = new Uint8Array(h ** 3 * 2), X = 2, Y = n * 2, Z = n * n * 2; for (let z = 0, o = 0; z < h; z++) for (let y = 0; y < h; y++) for (let x = 0; x < h; x++) for (let c = 0; c < 2; c++) { const i = z * 2 * Z + y * 2 * Y + x * 2 * X + c; d[o++] = (a[i] + a[i + X] + a[i + Y] + a[i + X + Y] + a[i + Z] + a[i + X + Z] + a[i + Y + Z] + a[i + X + Y + Z] + 4) >> 3; } L.push({ data: d, width: h, height: h, depth: h }); }
  const t = new THREE.Data3DTexture(L[0].data, L[0].width, L[0].height, L[0].depth); t.format = THREE.RGFormat; t.type = THREE.UnsignedByteType; t.minFilter = THREE.LinearMipmapLinearFilter; t.magFilter = THREE.LinearFilter; t.wrapS = t.wrapT = t.wrapR = THREE.RepeatWrapping; t.unpackAlignment = 1; t.mipmaps = L; t.needsUpdate = true; R.initTexture(t); const g = R.backend.get(t).texture; L.forEach((m, i) => { if (i) R.backend.device.queue.writeTexture({ texture: g, mipLevel: i }, m.data, { bytesPerRow: m.width * 2, rowsPerImage: m.height }, [m.width, m.height, m.depth]); }); return t;
}

export class Comets {
  constructor(S) { this.S = S; S.comets = this; this.L = []; this.D = new Float32Array(ROW * COL * 4); const t = this.tex = new THREE.DataTexture(this.D, COL, ROW, THREE.RGBAFormat, THREE.FloatType); t.minFilter = t.magFilter = THREE.NearestFilter; t.generateMipmaps = false; t.needsUpdate = true; }

  // 塵牆的雜訊載好之後才建得起來;第一次 update 時自動補上
  build() {
    const S = this.S, B = S.doom?.surge.noise; if (this.ready || !B) return; this.ready = true; const N = mips(S.renderer, B); const C = texture(this.tex), id = float(instanceIndex), nt = texture3D(N), U = S.pipe.u, cam = uCamPos, top = this.uTop = uniform(90);
    // 外殼:一根兩頭收尖的管子,只畫背面,鏡頭鑽進去也看得到
    { const M = 30, Q = 16, p = [], I = []; for (let i = 0; i <= M; i++) for (let j = 0; j < Q; j++) p.push(cos(j / Q * TAU), sin(j / Q * TAU), i / M); for (let i = 0; i < M; i++) for (let j = 0; j < Q; j++) { const a = i * Q + j, b = i * Q + (j + 1) % Q; I.push(a, b, a + Q, b, b + Q, a + Q); } const g = this.g = new THREE.InstancedBufferGeometry(); g.setAttribute('position', new THREE.Float32BufferAttribute(p, 3)); g.setIndex(I); g.instanceCount = 0;
      const W = wHull({ C, id, p: positionGeometry, cam }), m = new THREE.NodeMaterial(); m.name = 'comet'; m.lights = m.fog = false; m.transparent = true; m.depthTest = m.depthWrite = false; m.side = THREE.BackSide; m.vertexNode = cameraProjectionMatrix.mul(cameraViewMatrix).mul(vec4(W, 1)); m.fragmentNode = wComet({ C, id: flat(id), F: FT, dt: texture(S.pipe.depth), nt, ns: sampler(nt), px: screenCoordinate.xy, P: varying(W), cam, inv: U.inv, pk: U.projK, top, fg: texture(S.pipe.fog.texture), hot: this.uHot = uniform(new THREE.Vector4()), hr: this.uHotR = uniform(1), ...surgeArgs() }); m.blending = THREE.CustomBlending; m.blendSrc = THREE.OneFactor; m.blendDst = THREE.OneMinusSrcAlphaFactor; const o = this.o = new THREE.Mesh(g, m); o.frustumCulled = false; o.renderOrder = 2; o.visible = false; S.overlay.add(o); }
    const quad = (n, blend) => { const g = new THREE.InstancedBufferGeometry(); g.setAttribute('position', new THREE.Float32BufferAttribute([-1, -1, 0, 1, -1, 0, 1, 1, 0, -1, 1, 0], 3)); g.setIndex([0, 1, 2, 0, 2, 3]); g.instanceCount = 0; const m = new THREE.NodeMaterial(); m.name = n; m.lights = m.fog = false; m.transparent = true; m.depthTest = m.depthWrite = false; m.side = THREE.DoubleSide; m.blending = THREE.CustomBlending; m.blendSrc = blend; m.blendDst = THREE.OneFactor; return [g, m]; }, show = (g, m, order) => { const o = new THREE.Mesh(g, m); o.frustumCulled = false; o.renderOrder = order; o.visible = false; S.overlay.add(o); return o; }, dt = texture(S.pipe.depth), vp = cameraProjectionMatrix.mul(cameraViewMatrix), far = P => { const c = vp.mul(vec4(P, 1)).toVar(); return varying(wHigh({ g: wVeil({ F: FT, ...surgeArgs(true), uv: vec2(c.x.div(c.w).mul(0.5).add(0.5), c.y.div(c.w).mul(-0.5).add(0.5)), d: P.distance(cam) }), y: P.y.min(cam.y), top })); };
    // 眩光:照亮天空的那片先畫(墊在煙的底下),其餘疊在最上面
    { const mk = (n, blend, order) => { const [g, m] = quad(n, blend), M = wFlareV({ C, id: float(instanceIndex).add(n === 'skylit' ? FLARE - 8 : 0), F: FT, dt, q: positionGeometry.xy, cam, vp, inv: U.inv, pk: U.projK, top, ...surgeArgs(true) }).toVar(); m.vertexNode = M.element(0); m.fragmentNode = wFlareF({ F: FT, dt, px: screenCoordinate.xy, q: varying(M.element(1)), c: varying(M.element(2)), m: varying(M.element(3)), time: uTime }); return show(g, m, order); }; this.sky = mk('skylit', THREE.DstColorFactor, 0.5); this.flare = mk('flare', THREE.OneFactor, 7); }
    // 火星
    { const [g, m] = quad('bits', THREE.OneFactor), n = EMIT * PER, A = new Float32Array(n * 4), B = new Float32Array(n * 4); for (let i = 0; i < n * 4; i++) { A[i] = random(); B[i] = random(); } g.setAttribute('iR', new THREE.InstancedBufferAttribute(A, 4)); g.setAttribute('iG', new THREE.InstancedBufferAttribute(B, 4)); this.uV = uniform(new THREE.Vector4()); const M = wBitV({ C, id, q: positionGeometry.xy, r: attribute('iR', 'vec4'), g: attribute('iG', 'vec4'), cam, cv: this.uV, time: uTime, pk: U.projK }).toVar(); m.depthTest = true; m.vertexNode = vp.mul(vec4(M.element(0).xyz, 1)); m.fragmentNode = wBitF({ F: FT, q: varying(M.element(1)), gd: far(M.element(2).xyz) }); this.bits = show(g, m, 4); }
    // 環
    { const g = new THREE.InstancedBufferGeometry(), a = 96, b = 12, p = [], I = []; for (let i = 0; i <= a; i++) for (let j = 0; j <= b; j++) p.push(cos(i / a * TAU), sin(i / a * TAU), j / b * TAU); for (let i = 0; i < a; i++) for (let j = 0; j < b; j++) { const q = i * (b + 1) + j; I.push(q, q + b + 1, q + 1, q + 1, q + b + 1, q + b + 2); } g.setAttribute('position', new THREE.Float32BufferAttribute(p, 3)); g.setIndex(I); g.instanceCount = 0; const m = new THREE.NodeMaterial(); m.name = 'rings'; m.lights = m.fog = false; m.transparent = true; m.depthTest = m.depthWrite = false; m.side = THREE.DoubleSide; m.blending = THREE.CustomBlending; m.blendSrc = THREE.OneFactor; m.blendDst = THREE.OneMinusSrcAlphaFactor;
      const W = wRingV({ C, id, p: positionGeometry, m: int(0) }), n = wRingV({ C, id, p: positionGeometry, m: int(1) }); m.vertexNode = vp.mul(vec4(W, 1)); m.fragmentNode = wRingF({ C, id: flat(id), F: FT, nt, ns: sampler(nt), dt, px: screenCoordinate.xy, P: varying(W), n: varying(n), uv: varying(positionGeometry), cam, inv: U.inv, gd: far(W) }); this.rings = show(g, m, 2.5); }
    { const m = new THREE.NodeMaterial(); m.name = 'meteor'; m.lights = m.fog = false; const rid = attribute('iId', 'float'), p = vec4(positionGeometry, 1), wp = wRockV({ C, id: rid, p, k: int(0) }), n = wRockV({ C, id: rid, p: vec4(normalGeometry, 0), k: int(0) }), s = wRock({ C, id: flat(rid), F: FT, nt, ns: sampler(nt), L: varying(positionGeometry), n0: varying(n), time: uTime }).toVar(); m.vertexNode = clipOf(wp); m.fragmentNode = lit({ wp, prev: wRockV({ C, id: rid, p, k: int(3) }), albedo: s.element(0), rough: float(0.82), normal: s.element(1), emissive: s.element(2), burn: false }); this.rocks = [26, 5].map((d, i) => { const g = rockGeo(7 + i * 5, d), o = new THREE.Mesh(g, m), L = i ? ROCK - 32 : 32, I = new Float32Array(L); for (let j = 0; j < L; j++) I[j] = i * 32 + j; g.setAttribute('iId', new THREE.InstancedBufferAttribute(I, 1)); g.instanceCount = 0; o.frustumCulled = false; o.visible = false; S.scene.add(o); return o; }); }
  }

  // 放一顆。end 落點、dir 從落點往天上、R 半徑、v 每秒幾公尺、sh 離落點多遠。回傳的那一筆由 bolt.js 每幀更新 sh(離落點多遠)、age(飛了幾秒)、fire(多亮);on 之前什麼都不畫
  add({ end, dir, R, v, sh, T = 6.8, s = 1, k = 1, main = true, n = 1 }) {
    const few = n <= 5, big = main || few, w = sqrt(s), r = (a, b) => a + random() * (b - a), o = { end: end.clone(), dir: dir.clone(), R, v, sh, s, w, k, main, few, big, many: n > 1, seed: random(), q: new THREE.Quaternion().random(), spin: V(r(-1, 1), r(-1, 1), r(-1, 1)).normalize().multiplyScalar(2.2 / w), M: new THREE.Matrix4(), P: new THREE.Matrix4(), H: V(), A: V(), e1: V(), e2: V(), fire: 0, born: 1, flow: r(0, 40), tl: 0, age: 0, on: false, fly: true, Lf: 9, rings: [], next: 0,
      life: big ? (17 + 5 * s ** 0.3) * (main ? 1 : 0.8) : 1.4, sig: big ? 3.6 : 1.0, er: big ? 0.86 : 1.10, tau: big ? 60 : 3.4, pre: big ? 5 : 2.4 }; o.from = sh; o.top = sh + v * o.pre;
    // 途中剝落的碎塊:什麼時候掉、往哪個方向散、落後多少。前幾塊一開始就已經掉在後面
    o.bits = Array.from({ length: main ? 13 : few ? 6 : 2 }, () => ({ t: T * r(-0.16, 0.9), a: r(0, TAU), r: R * r(0.06, 0.12) * (random() < 0.3 ? 1.9 : 1), side: R * r(0.7, 2.4) / w, lag: R * r(1.6, 6.5) / w, life: r(1.3, 3.0) * w, seed: random(), q: new THREE.Quaternion().random(), spin: V(r(-1, 1), r(-1, 1), r(-1, 1)).multiplyScalar(7 / w), M: new THREE.Matrix4(), P: new THREE.Matrix4(), H: V(), A: V() }));
    // 凝結環:落地前幾秒經過的那幾處,越低越明顯
    o.vapor = (big ? [2.5, 1.55, 0.95, 0.52, 0.24] : []).map((t, i) => ({ s: v * t * r(0.85, 1.1), k: 0.35 + 0.16 * i, seed: random() })); this.L.push(o); return o;
  }
  land(o) { o.fly = false; }   // 落地:石頭與火沒了,煙柱留著慢慢散
  drop(o) { this.L = this.L.filter(q => q !== o); }   // 中途取消:整顆拿掉

  update(dt) {
    if (!this.ready) { this.build(); if (!this.ready) return; } const { S, D } = this, cam = S.camera.position, pk = S.pipe.ih * 0.5 / Math.tan(S.camera.fov * PI / 360), slow = max(0.05, S.slow); let nc = 0, nr = 0, nb = 32, nf = 0, ns = 0, ne = 0, ng = 0;
    { const p = this.cam0 ??= cam.clone(), v = _v.subVectors(cam, p).divideScalar(max(dt, 1e-4)); if (v.length() * slow > 1200) v.set(0, 0, 0); p.copy(cam); this.uV.value.set(v.x, v.y, v.z, slow / 50); }   // 鏡頭自己多快:火星拉成的線要算進去
    if (!this.L.length) { if (this.o.visible) this.#hide(); return; }
    { let y = 90; for (const o of S.doom?.surge?.cloud?.L ?? []) y = max(y, (o.y + (o.V[6] + o.V[5]) * o.q * 1.1) || 0); this.uTop.value = y; }   // 蕈狀雲現在多高
    { const m = S.doom?.surge?.cloud?.top, h = this.uHot.value; h.w = 0; if (m) { const { V: a, q } = m, r = 0.8 * (a[4] + a[5]) * q; this.uHotR.value = r * r; h.set(m.x + a[12] * q, m.y + a[6] * q, m.z + a[13] * q, 6.7 * a[10] * r * r * min(1, a[11] / 2) || 0); } }   // 它還多燙、多大,映在煙柱上
    for (const o of this.L) if (!o.fly) { o.tl += dt; o.sh -= o.v * dt; } this.L = this.L.filter(o => o.tl <= o.life); const list = this.L.filter(o => o.on); this.#common(this.L, cam); for (const o of list) this.#axis(o, cam); list.sort((a, b) => b.key - a.key);
    const put = (row, a) => D.set(a, row * COL * 4), mat = (m, q) => { const e = m.elements; for (let c = 0; c < 3; c++) D.set([e[c], e[c + 4], e[c + 8], e[c + 12]], q + c * 4); }, rock = (o, row, H, A, r, fire, seed, fine = 1) => { const j = (R1 + row) * COL * 4; o.P.copy(o.M); o.q.multiply(_q.setFromEuler(_e.set(o.spin.x * dt, o.spin.y * dt, o.spin.z * dt))); o.M.compose(H, o.q, _v.set(r, r, r)); if (!o.seen) { o.seen = true; o.P.copy(o.M); } mat(o.M, j); mat(o.P, j + 12); D.set([-A.x, -A.y, -A.z, fire, seed, r, fine, 0], j + 24); };
    for (const o of list) {
      const { H, A, e1: x, e2: y, tl: g, R, Rv, v, w, s } = o, u = g / o.life; o.flow += dt * 15 / w ** 0.5; let pulse = 0; if (o.fly) for (const b of o.bits) { const t = o.age - b.t; if (t > 0 && t < 1) pulse = max(pulse, exp(-t * 6.5) * b.r / R * 3.2); } o.pulse = pulse; const ink = S.pipe.u.ink.value, vis = o.fly ? this.#seen(H, cam) : 1, fire = o.fire * (1 + 0.55 * pulse), wx = 0.86 * 3.4 * g, wz = -0.50 * 3.4 * g;
      // 碎塊:也是一顆顆小隕石,各拖一道火
      if (o.fly || g < 0.4) for (const b of o.bits) { const t = o.age - b.t, l = t / b.life; if (t < 0 || l > 1 || nc >= CAP - 1) continue; const z = Rv / R, r = b.r * z * (1 - l) ** 0.45, lag = (0.4 * R + b.lag * t ** 1.35) * z, off = (0.75 * R + b.side * t ** 0.8) * z, dl = b.lag * 1.35 * t ** 0.35, dd = b.side * 0.8 * (t + 0.05) ** -0.2, c = cos(b.a), q = sin(b.a), P = b.H, X = b.A, f = min(1.15, fire) * sm(1, 0.72, l) * sm(0.4, 0.1, g); P.copy(H).addScaledVector(A, lag).addScaledVector(x, c * off).addScaledVector(y, q * off); if (P.y < o.end.y || f < 0.01) continue; X.copy(A).multiplyScalar(v - dl).addScaledVector(x, -c * dd).addScaledVector(y, -q * dd).normalize(); const X1 = _a.set(0, 1, 0).cross(X).normalize();
        put(nc++, [P.x, P.y, P.z, r, X.x, X.y, X.z, min(46 * r, (v - dl) * (t + 0.1)), X1.x, X1.y, X1.z, o.sh + lag, f, o.flow * 1.3 + b.seed * 30, 0, b.seed, 0.9 * sm(0, 0.2, t), 0.95, 60, v, 0, 0, 0, 1, 8, 1.7, 0.35, 0, r, 1, ink, S.doom?.ride && !o.main ? 170 * s ** 0.5 : 2.5]); if (o.fly && nb < ROCK && r * pk / P.distanceTo(cam) > 0.8) rock(b, nb++, P, X, r * 0.9, f, b.seed); }
      if (nc < CAP) put(nc++, [H.x, H.y, H.z, Rv, A.x, A.y, A.z, min(v * o.tau, o.top * o.born + (1 - o.born) * (o.from + v * 0.2) - o.sh), x.x, x.y, x.z, o.sh, fire, o.flow, g, o.seed, o.sig * exp(-2.4 * u) * (1 - sm(0.6, 1, u)), o.er + 0.70 * sm(0.12, 1, u), o.tau, v, wx * x.x + wz * x.z, wx * y.x + wz * y.z, 2.0 * R * sm(0, 1, g / 9), 1 + 1.3 * u ** 0.75, o.Lf * min(1.9, (Rv / R) ** 0.7), o.big ? 1 : 1.5, 1 + min(1, u * 1.15), g > 0 ? s * 26 * (1 - exp(-g * 1.6)) : 0, R, s ** 0.28, ink, S.doom?.ride && !o.main ? 170 * s ** 0.5 : 2.5 + R * (0.4 + 2.2 * sm(0, 1.5, g))]);
      if (o.fly && nr < 32) rock(o, nr++, H, A, Rv, min(1.3, fire) * (1 - 0.93 * ink), o.seed, s ** 0.35);
      // 火星
      for (let i = 0, m = o.main ? 4 + min(4, s) : o.few ? 2 : 1; i < m && ne < EMIT; i++) if (o.fly || g < 3 * w) put(R3 + ne++, [H.x, H.y, H.z, R, A.x, A.y, A.z, v, x.x, x.y, x.z, o.age + o.pre * o.born, g, o.seed + i * 0.37, min(1, o.fire) * vis, w, ...Z16]);
      // 眩光:遠近都看得到,越近越大片;夜裡把雲與天也照亮
      if (o.fly && fire > 0.01) { const an = Math.log2(max(1, Rv / H.distanceTo(cam) / 0.0035)), F = fire * vis * (0.90 + 0.10 * sin(o.age * 31) * sin(o.age * 19)), h = clamp(0.26 + 0.085 * an, 0.24, 0.72) * (o.main ? 1 : o.few ? 0.7 : 0.42), I = F * (2.3 + 0.55 * an) * (o.main ? 1 : o.few ? 0.7 : 0.45), X = -1.05 * Rv, G = [H.x + A.x * X, H.y + A.y * X, H.z + A.z * X, Rv], fl = (t, i, z, c, q, m = 0) => { if (nf < FLARE - 8) put(R2 + nf++, [...G, t, i, z, o.seed, ...c, q, m, ...Z16, 0, 0, 0]); }; fl(0, I * (1 - 0.92 * ink), h, [1.0, 0.72, 0.42], 1, 1 / (1 + an * an * 0.35)); fl(1, I * (1.1 - 0.45 * S.day.night) * (1 - ink) / (1 + an * an * 0.22), 0.060 * (1 + an * an * 0.5), [1.0, 0.82, 0.66], (o.main ? 1.15 : 0.5) * (0.7 + 0.1 * an));
        if (o.main) { fl(2, I * 0.012, 0.055, [0.4, 0.9, 0.6], -0.42); fl(2, I * 0.010, 0.10, [0.9, 0.45, 0.25], -0.78); fl(2, I * 0.012, 0.030, [0.5, 0.55, 1.2], 0.45); if (ns < 8) put(R2 + FLARE - 8 + ns++, [...G, 3, F * mix(0.9, 7.0, S.day.night) * (0.6 + 0.14 * an), 1.15, o.seed, 1.0, 0.50, 0.24, 1, ...Z20]); } }
      // 震波甩掉的一圈圈藍白的環
      if (o.fly && o.big && fire > 0.5 && ink < 0.5 && (o.next -= dt) < 0) { o.next = w * (0.16 + 0.34 * random()); o.rings.push({ t: 0, k: 0.5 + 0.5 * random(), seed: random(), v: 7 + 8 * random() }); } for (const q of o.rings) { q.t += dt / w; const l = q.t / 0.30; if (l < 1 && o.fly && ng < RING) { const z = 0.35 + q.v * q.t + 9 * q.t * q.t; put(R4 + ng++, [H.x + A.x * z * Rv, H.y + A.y * z * Rv, H.z + A.z * z * Rv, Rv * (1.56 + 2.6 * q.t), A.x, A.y, A.z, Rv * (0.10 + 0.55 * q.t), x.x, x.y, x.z, q.k * sm(0, 0.12, l) * (1 - l) ** 1.5 * fire, 1, q.seed, 0, Rv * 1.5, ...Z16]); } } if (o.rings.length) o.rings = o.rings.filter(q => q.t < 0.30);
      // 凝結環:震波把空氣裡的水氣擠出來,一圈白霧往外擴,留在原地
      for (const q of o.vapor) { const t = (q.s - o.sh) / v / w, l = t / 1.5; if (t < 0 || l > 1 || ng >= RING) continue; const e = 1 - exp(-t * 2.6), z = q.s - o.sh; put(R4 + ng++, [H.x + A.x * z + wx * 0.5, H.y + A.y * z, H.z + A.z * z + wz * 0.5, R * (1.9 + 7.5 * e), A.x, A.y, A.z, R * (0.35 + 1.5 * e), x.x, x.y, x.z, q.k * sm(0, 0.06, l) * (1 - l) ** 1.3, 0, q.seed, 0.9 * exp(-t * 5), R * 2.2, ...Z16]); }
    }
    this.tex.needsUpdate = true; const set = (o, n) => { o.visible = n > 0; o.geometry.instanceCount = n; }; set(this.o, nc); set(this.rocks[0], nr); set(this.rocks[1], nb - 32); set(this.flare, nf); set(this.sky, ns); set(this.bits, ne * PER); set(this.rings, ng);
  }
  // 這一刻的軸與看起來的大小。正對著飛過來時,真的拖尾會被自己擋住、縮成一點;離得遠的時候讓它斜一點,看得到長長一道。越近越準,落地時就是真的那條線
  #axis(o, cam) {
    const { H, A } = o, h = _h, e = _k; H.copy(o.end).addScaledVector(o.dir, o.sh); h.copy(H).sub(cam); const d = h.length(); h.divideScalar(d); const c = clamp(h.dot(o.dir), -1, 1); A.copy(o.dir);
    if (o.fly && this.tilt && this.S.doom.shotN < 1 && !this.S.doom.ride) A.applyQuaternion(_q.identity().slerp(this.tilt, sm(18, 150, d / o.R) * sm(0.1, 0.7, c)));   // 開頭看天的那一鏡,好幾顆都正對著飛來、幾乎不動,全部照同一個轉法,尾巴才會平行。之後的鏡頭都順著各自在畫面上移動的方向,不然會像側滑、轉彎
    else if (o.fly) { const w = sm(12, 48, d / o.R), f = (acos(c) ** 4 + (0.60 * w) ** 4) ** 0.25; if (w > 0) { this.#side(h, o.dir, e); A.copy(h).multiplyScalar(cos(f)).addScaledVector(e, sin(f)).normalize(); } }
    o.Rv = o.R * (o.fly ? mix(1, max(1, d * (o.main ? 0.034 : o.few ? 0.022 : 0.013) / o.R) ** 0.6, mix(0.5, 1, sm(0, 2.2, o.age))) : 1); o.e1.set(0, 1, 0).cross(A).normalize(); o.e2.crossVectors(A, o.e1); h.copy(cam).sub(H); o.key = h.addScaledVector(A, -h.dot(A)).length();
  }
  // 從視線 h 偏向 d 的那個方向(兩者的平面裡、垂直於 h)
  #side(h, d, e) { e.copy(d).addScaledVector(h, -h.dot(d)); if (e.lengthSq() < 1e-7) e.set(0, 1, 0).addScaledVector(h, -h.y); return e.normalize(); }
  // 一場有好幾顆時共用的轉法:以主隕石那條線、離落點幾百公尺的地方為準,所以一個鏡頭裡不會跳動
  #common(L, cam) {
    const m = L.find(o => o.main && o.many && o.fly); if (!m) { this.tilt = null; return; } const h = _h.copy(m.end).addScaledVector(m.dir, 520 * m.s ** 0.2).sub(cam).normalize(), e = this.#side(h, m.dir, _k), f = acos(clamp(h.dot(m.dir), -1, 1)), f2 = (f ** 4 + 0.55 ** 4) ** 0.25; _a.copy(h).multiplyScalar(cos(f2)).addScaledVector(e, sin(f2)).normalize(); (this.tilt ??= new THREE.Quaternion()).setFromUnitVectors(m.dir, _a);
  }
  // 鏡頭到隕石之間隔著幾團還在翻騰的火球(burst.js 的 L):0 完全擋住、1 看得到
  #seen(H, cam) {
    let v = 1; const dx = H.x - cam.x, dz = H.z - cam.z, l2 = dx * dx + dz * dz; if (l2 < 1) return 1; for (const b of this.S.doom?.burst?.L ?? []) { const t = clamp(((b.x - cam.x) * dx + (b.z - cam.z) * dz) / l2, 0, 1), q = b.s * sqrt(b.k), r = (6 + 11 * (1 - exp(-1.4 * b.t / b.w))) * q, up = cam.y + (H.y - cam.y) * t - ((b.Y ?? b.y) + r); if (t > 0.98 || !(r > 0)) continue; v *= max(sm(0.75 * r, 1.15 * r, hypot(cam.x + dx * t - b.x, cam.z + dz * t - b.z)), sm(-0.3 * r, 0.25 * r, up)); } return v;
  }
  #hide() { for (const q of [this.o, this.sky, this.flare, this.bits, this.rings, ...this.rocks]) q.visible = false; }
  // 進場前先真的畫一次:驅動程式第一次用到才編好,不先畫的話出現那一格會停頓
  prime() { this.build(); if (!this.ready) return; const o = this.add({ end: V(0, -400, 0), dir: V(0.5, 0.7, 0.3).normalize(), R: 0.5, v: 100, sh: 50 }); Object.assign(o, { on: true, fire: 1, age: 3 }); for (let i = 0; i < 3; i++) this.S.tick(1 / 60); this.clear(); }
  clear() { this.L = []; if (this.o) this.#hide(); }
}
const _v = V(), _a = V(), _h = V(), _k = V(), _q = new THREE.Quaternion(), _e = new THREE.Euler(), Z16 = new Array(16).fill(0), Z20 = new Array(20).fill(0);
