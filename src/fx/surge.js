// 衝擊波:以落點為中心、一整圈貼地外衝的塵牆。不是一顆顆粒子,是連續的立體密度場,在半解析度的畫面上沿視線一步步累加出來。
// 塵牆的位置照 state.js 的 waveR(剛開始極快,越遠越慢);前緣翻捲往上再往後,內側被爆炸的火光照紅,外側吃太陽與天光。
// 累加的結果在四個距離各存一份,火球、煙、火星畫的時候查「自己前面擋了多少塵」,前後關係才對。
import * as THREE from 'three/webgpu';
import { texture, sampler, texture3D, uniform, uv, screenCoordinate, positionGeometry, vec4, wgslFn } from 'three/tsl';
import { frame, FT, uCamPos, wIGN } from '../core/frame.js';
import { mrtOut, wIrr } from '../core/shade.js';
import { wShadow } from '../core/shadow.js';
import { wWorld, quad } from '../core/pipeline.js';
import { K, WAVE_A, waveR, fx, wFire } from './state.js';
import { Mushroom } from './mushroom.js';

const { min, max, exp, log2, random } = Math, MAXR = 12, RIM = 512, RN = 'textureLoad(F, vec2i(' + K.RINGN + ', 0), 0)';

// 一圈塵牆在某一點的密度。d 離圓心的水平向量、r 其長度、y 離地高、w 前緣的參差。回傳 [密度(每公尺), 在前緣後方幾公尺, 相對高度, 雜訊];在輪廓外就回 [0, 0, 那裡的牆頂高, 0]
// 每圈四格:a [中心, 半徑] q [牆高, 牆厚, 濃度, 種子] m [翻捲的相位 log2(半徑/8), 徑向拉長, 侵蝕(越大越破碎), 火光];第四格是 [顏色, 內側的餘火]
const wRing = wgslFn(/* wgsl */`
fn qRing(nt: texture_3d<f32>, ns: sampler, a: vec4f, q: vec4f, m: vec4f, u: vec2f, r: f32, y: f32, w: vec3f, fine: f32) -> vec4f {
  let R = a.w; let H = q.x; let W = q.y; let s = R * (1.0 + w.x * 0.10 + w.y * 0.09 + w.z * 0.045) - r; if (s <= 0.0) { return vec4f(0.0); }
  // 剖面:鼓起的前緣,往後漸低漸薄
  let ln = H * 0.62; let x = min(s / ln, 1.0); let nose = sqrt(max(1.0 - (1.0 - x) * (1.0 - x), 0.0)); let top = H * (0.95 + w.y * 0.60 + w.x * 0.30 + w.z * 0.25) * nose * mix(1.0, 0.26, smoothstep(ln, W * 1.05, s)) + 0.04; let hh = y / top;
  if (hh > 1.06) { return vec4f(0.0, 0.0, top * 1.06, 0.0); } let ev = (1.0 - smoothstep(0.20, 1.12, hh)) * (1.0 - smoothstep(W * 0.38, W * 1.10, s)) * smoothstep(-0.15, 0.40 * H + 0.3, s); if (ev < 0.06) { return vec4f(0.0, 0.0, y, 0.0); }
  // 雜訊鋪在「沿圓周、離前緣多遠、多高」的座標上,跟著塵牆一起走;半徑每大一倍換一組,交替淡接
  let th = atan2(u.y, u.x) * 0.15915494 + 0.5; let fa = fract(m.x); let fb = fract(m.x + 0.5); let na = 4.0 * exp2(floor(m.x)); let nb = 6.0 * exp2(floor(m.x + 0.5)); let wa = 1.0 - abs(2.0 * fa - 1.0);
  let cr = vec2f(ln, H * 0.48); let e = vec2f(s, y) - cr; let ro = 3.6 * exp(-dot(e, e) / (H * H * 1.1)); let of0 = vec3f(0.0, w.x * 2.1 + q.w, w.x * 1.3); var n = 0.0;
  if (fine > 0.5 || wa >= 0.5) { let al = (fa - 0.5) * ro; let c = cos(al); let k = sin(al); let z = 6.2831853 * R / na; let g = vec2f(e.x * c - e.y * k, e.x * k + e.y * c) + cr; let v = textureSampleLevel(nt, ns, vec3f(th * na, g.x / (z * m.y), g.y / z) + of0, 0.0).rg; n += select(1.0, wa, fine > 0.5) * mix(v.r, v.g, 0.34); }
  if (fine > 0.5 || wa < 0.5) { let al = (fb - 0.5) * ro; let c = cos(al); let k = sin(al); let z = 6.2831853 * R / nb; let g = vec2f(e.x * c - e.y * k, e.x * k + e.y * c) + cr; let v = textureSampleLevel(nt, ns, vec3f(th * nb + 0.37, g.x / (z * m.y), g.y / z + 0.41) + of0, 0.0).rg; n += select(1.0, 1.0 - wa, fine > 0.5) * mix(v.r, v.g, 0.34); }
  if (fine > 0.5) { n = clamp((n - 0.5) / sqrt(wa * wa + (1.0 - wa) * (1.0 - wa)) + 0.5, 0.0, 1.0); }
  return vec4f(smoothstep(0.0, 0.15, ev - (1.0 - n) * m.z) * q.z, s, hh, n);
}`);

const MARCH = /* wgsl */`
fn qSurge(F: texture_2d<f32>, dt: texture_depth_2d, sm: texture_depth_2d, sc: sampler_comparison, nt: texture_3d<f32>, ns: sampler, hm: texture_2d<f32>, hs: sampler, rt: texture_2d<f32>, rs: sampler, mn: vec2f, sz: vec2f, uv: vec2f, px: vec2f, inv: mat4x4f, cam: vec3f, Z: vec4f) -> mat4x4f {
  let e0 = vec4f(0.0, 0.0, 0.0, 1.0); var O = array<vec4f, 4>(e0, e0, e0, e0); let nr = i32(${RN}.x); if (nr == 0) { return mat4x4f(e0, e0, e0, e0); }
  let z = textureLoad(dt, vec2i(uv * vec2f(textureDimensions(dt))), 0); let dir = normalize(qWorld(uv, 0.00002, inv) - cam); var tm = 900.0; if (z > 0.0) { tm = min(tm, distance(qWorld(uv, z, inv), cam)); }
  // 只留視線穿得過的那幾圈(由舊到新);順便收下每處爆炸的火光
  var A: array<vec4f, ${MAXR}>; var B: array<vec4f, ${MAXR}>; var M: array<vec4f, ${MAXR}>; var C: array<vec4f, ${MAXR}>; var L0: array<vec4f, ${MAXR}>; var n = 0; var nl = 0; var t = 1e5; let hd = max(length(dir.xz), 1e-4); let dh = dir.xz / hd; var tEnd = 0.0;
  for (var j = 0; j < nr; j++) {
    let b = ${K.RING} + j * 4; let a = textureLoad(F, vec2i(b, 0), 0); let q = textureLoad(F, vec2i(b + 1, 0), 0); let m = textureLoad(F, vec2i(b + 2, 0), 0); if (m.w > 0.0) { L0[nl] = vec4f(a.x, a.y + 5.0, a.z, m.w); nl++; }
    let o = cam.xz - a.xz; let Ro = a.w * 1.13 + 0.6; let qb = dot(o, dh); let h = qb * qb - dot(o, o) + Ro * Ro; if (h <= 0.0) { continue; } let t1 = (-qb + sqrt(h)) / hd; if (t1 <= 0.0) { continue; } let t0 = max((-qb - sqrt(h)) / hd, 0.0); if (t0 > tm) { continue; }
    let lid = a.y + 2.5 + q.x * 1.6; if (cam.y + dir.y * select(t0, min(t1, tm), dir.y < 0.0) > lid) { continue; } A[n] = a; B[n] = q; M[n] = m; C[n] = textureLoad(F, vec2i(b + 3, 0), 0); n++; t = min(t, t0); tEnd = max(tEnd, t1);
  }
  if (n == 0) { return mat4x4f(e0, e0, e0, e0); } tm = min(tm, tEnd); t = max(t, 0.15);
  let L = textureLoad(F, vec2i(0, 0), 0).xyz; let E = textureLoad(F, vec2i(1, 0), 0).rgb; let fi = textureLoad(F, vec2i(2, 0), 0).w; let up = qIrr(F, vec3f(0.0, 1.0, 0.0)); let sd = qIrr(F, -dir * vec3f(1.0, 0.2, 1.0)); let gain = textureLoad(F, vec2i(${K.GLOW}, 0), 0).w;
  let cs = dot(dir, L); let ph = 0.78 + 1.5 * pow(clamp(0.5 + 0.5 * cs, 0.0, 1.0), 7.0); let nz = qIGN(px, fi); var k = 0; var T = 1.0; var S = vec3f(0.0); var hop = 1.0; var stp = 0.0; var em = 0; var sh = -1.0; var ts0 = 0.0;
  // zz:在塵裡走多大步,跟著身處那一圈的牆高放大(大等級的牆又高又厚,紋理也跟著大,不必走得一樣碎);等級 1 都是 1
  for (var i = 0; i < 120; i++) {
    while (k < 3 && t >= Z[k]) { O[k] = vec4f(S, T); k++; } if (t > tm || T < 0.02) { break; } let p = cam + dir * t;
    let gy = max(textureSampleLevel(hm, hs, (p.xz - mn) / sz, 0.0).r, 0.0); let y = p.y - gy; let ds = (0.17 + t * 0.0095) * (0.75 + 0.5 * fract(nz + f32(i) * 0.618034)); var zz = 3.4; var gap = 1e5; var busy = false; var D = 0.0; var G = vec3f(0.0);
    for (var j = 0; j < n; j++) {
      // 先看離這一圈還有多遠:外框、被後來的衝擊波吹開的地方、前緣、牆尾、牆頂,空的就只記距離
      let a = A[j]; let q = B[j]; let d = p.xz - a.xz; let r = length(d); let far = max(r - a.w * 1.12, a.w * 0.88 - q.y * 1.10 - r); if (far > 0.0) { gap = min(gap, far + 0.05); continue; } if (y > q.x * 1.55 || y < -1.5) { gap = min(gap, (y - q.x * 1.55) * 0.8 + 0.05); continue; }
      let nr = max(11.0, q.x * 0.9); var fade = mix(mix(0.22, 0.07, smoothstep(14.0, 45.0, nr)), 1.0, smoothstep(1.0, nr, t)); var blown = 0.0; for (var g = j + 1; g < n; g++) { let b = A[g]; let l = distance(p.xz, b.xz); blown = max(blown, b.w * 0.71 - l); fade *= smoothstep(b.w * 0.70, b.w * 1.02, l); } if (blown > 0.0) { gap = min(gap, blown + 0.1); continue; }
      let u = d / max(r, 0.05); let rim = textureSampleLevel(rt, rs, vec2f(atan2(u.y, u.x) * 0.15915494 + 0.5, (floor(q.w) + 0.5) / ${MAXR}.0), 0.0).rgb; let s0 = a.w * (1.0 + dot(rim, vec3f(0.10, 0.09, 0.045))) - r; if (s0 <= 0.0) { gap = min(gap, 0.06 - s0 * 0.8); continue; } if (s0 > q.y * 1.09) { gap = min(gap, s0 - q.y * 1.09 + 0.06); continue; }
      let m = M[j]; let w = qRing(nt, ns, a, q, m, u, r, y, rim, 1.0); if (w.y <= 0.0) { gap = min(gap, max((y - w.z) * 0.62, 0.0) + 0.06); continue; } busy = true; zz = min(zz, max(q.x / 14.0, 1.0)); let den = w.x * fade; if (den < 0.002) { continue; } if (hop > 0.5) { D = 1.0; break; }
      if (sh < 0.0 || (i & 1) == 0) { sh = qShadow(F, sm, sc, p, L, px, 0.0); ts0 = 0.0; if (sh > 0.01) { let h = q.x * 0.17 + 0.3; for (var e = 0; e < 2; e++) { let l = h * select(1.0, 4.2, e == 1); let v = p + L * l - vec3f(a.x, gy, a.z); let vr = length(v.xz); ts0 += qRing(nt, ns, a, q, m, v.xz / max(vr, 0.05), vr, v.y, rim, 0.0).x * h * select(2.2, 5.6, e == 1); } } }   // 朝太陽探兩步,算前面還有多少塵
      let c = C[j]; let hh = clamp(w.z, 0.0, 1.0); var l = E * (sh * ph * (0.74 * exp(-ts0 * 0.95) + 0.26 * exp(-ts0 * 0.22))); l += (up * (0.22 + 0.78 * hh * hh) * 0.50 + sd * 0.24 * (0.4 + 0.6 * hh)) * (0.30 + 0.95 * w.w);
      // 每處爆炸的火光:從內側照過來,被塵牆自己擋掉一部分
      for (var g = 0; g < nl; g++) { let b = L0[g]; let v = b.xyz - p; let r2 = dot(v, v); let own = select(0.5, exp(-q.z * max(q.y * 0.75 - w.y, 0.0) * 0.42), distance(b.xz, a.xz) < 0.1); l += vec3f(1.0, 0.46, 0.15) * (b.w * gain * own * (0.6 + 1.5 * pow(clamp(0.5 + 0.5 * dot(dir, v) / sqrt(r2), 0.0, 1.0), 4.0)) / (r2 + 26.0)); }
      G += den * (c.rgb * 0.3183 * l * (0.62 + 0.62 * w.w) + qFire(clamp(c.w * smoothstep(q.y * 0.05, q.y * 0.6, w.y) * (0.35 + 1.0 * w.w) * (1.1 - 0.5 * hh), 0.0, 1.0)) * (120.0 * gain)); D += den;
    }
    // 空的地方一步跨過去;碰到塵就退回上一步,改小步走
    if (D > 0.002) { em = 0; if (hop > 0.5) { hop = 0.0; t -= stp * 0.9; continue; } let al = 1.0 - exp(-D * ds * zz); S += T * al * G / D; T *= 1.0 - al; t += ds * zz; }
    else if (!busy) { stp = max(gap, ds * 2.4); t += stp; hop = 1.0; } else { em++; if (em > 3) { hop = 1.0; } stp = ds * zz * select(1.0, 2.4, hop > 0.5); t += stp; }
  }
  while (k < 4) { O[k] = vec4f(S, T); k++; } return mat4x4f(O[0], O[1], O[2], O[3]);
}`, USES = [wRing, wWorld, wIGN, wIrr, wShadow, wFire];

// 疊回全解析度:只跟同一個深度的鄰居平均,人與屋的輪廓才不會有一圈霧邊。取周圍 3×3 格(抖動用的雜訊在 3×3 裡剛好抹平),中間重、外圍輕
const wUp = wgslFn(/* wgsl */`
fn qSurgeUp(t: texture_2d<f32>, dt: texture_depth_2d, px: vec2f, fg: texture_2d<f32>, inv: mat4x4f, cam: vec3f, Z: vec4f) -> vec4f {
  let dim = vec2f(textureDimensions(dt)); let hd = vec2f(textureDimensions(t)); let z = textureLoad(dt, vec2i(px), 0); let q = px / dim * hd - 0.5; let b = floor(q + 0.5); let f = q - b; var o = vec4f(0.0); var w = 0.0;
  for (var j = -1; j <= 1; j++) { for (var i = -1; i <= 1; i++) { let e = vec2f(f32(i), f32(j)); let g = max(vec2f(1.5) - abs(e - f), vec2f(0.0)); let c = clamp(b + e, vec2f(0.0), hd - 1.0); let zz = textureLoad(dt, vec2i((c + 0.5) / hd * dim), 0); let k = (g.x * g.y + 0.002) * exp(-abs(zz - z) / max(max(z, zz), 1e-7) * 60.0) + 1e-5; o += textureLoad(t, vec2i(c), 0) * k; w += k; } }
  o /= w; if (o.a > 0.998) { return vec4f(o.rgb, 1.0 - o.a); }
  // 前面隔著的霧氣:霧是照整條視線算好的,這裡按距離折算,遠處的煙才會跟景物一起蒙上塵霾
  let fo = textureLoad(fg, vec2i(clamp(q + 0.5, vec2f(0.0), hd - 1.0)), 0); var D = 1400.0; if (z > 0.0) { D = clamp(distance(qWorld(px / dim, z, inv), cam), 1.0, 1400.0); } let ft = pow(clamp(fo.a, 1e-3, 1.0), min(Z.y / D, 1.0)); return vec4f(o.rgb * ft + fo.rgb * ((1.0 - ft) / max(1.0 - fo.a, 1e-3)) * (1.0 - o.a), 1.0 - o.a);
}`, [wWorld]);

export class Surge {
  constructor(S) {
    this.S = S; this.L = []; const t = this.rim = new THREE.DataTexture(new Uint16Array(RIM * MAXR * 4), RIM, MAXR, THREE.RGBAFormat, THREE.HalfFloatType); t.minFilter = t.magFilter = THREE.LinearFilter; t.wrapS = THREE.RepeatWrapping; t.needsUpdate = true; this.rows = 0;
  }
  // 前緣的參差:沿圓周的三層起伏(大彎、突出的瓣、一道道噴流),每圈擲一次,存成一列
  #edge(row) {
    const A = this.rim.image.data, f = THREE.DataUtils.toHalfFloat, wave = n => { const v = Array.from({ length: n }, random); return x => { const p = x * n, i = Math.floor(p), u = p - i, s = u * u * (3 - 2 * u); return v[i % n] * (1 - s) + v[(i + 1) % n] * s - 0.5; }; }, w = [[wave(5), wave(9)], [wave(13), wave(23)], [wave(47), wave(89)]]; for (let i = 0; i < RIM; i++) { const x = i / RIM, o = (row * RIM + i) * 4; w.forEach(([a, b], k) => { A[o + k] = f(max(-0.5, min(0.5, a(x) * 0.95 + b(x) * 0.5))); }); } this.rim.needsUpdate = true; }
  async load(base = './assets/doom/fx/') {
    const { pipe, ground: G, shadow } = this.S, N = 128, t = new THREE.Data3DTexture(new Uint8Array(await (await fetch(base + 'billow.bin')).arrayBuffer()), N, N, N); t.format = THREE.RGFormat; t.type = THREE.UnsignedByteType; t.minFilter = t.magFilter = THREE.LinearFilter; t.wrapS = t.wrapT = t.wrapR = THREE.RepeatWrapping; t.unpackAlignment = 1; t.needsUpdate = true; this.noise = t;
    const rt = this.rt = new THREE.RenderTarget(4, 4, { count: 4, depthBuffer: false, type: THREE.HalfFloatType, generateMipmaps: false }); rt.textures.forEach(x => { x.minFilter = x.magFilter = THREE.LinearFilter; }); fx.surge.tex = rt.textures; const [ra, rb] = [0, 1].map(() => { const r = new THREE.RenderTarget(4, 4, { count: 4, depthBuffer: false, type: THREE.HalfFloatType, generateMipmaps: false }); r.textures.forEach(x => { x.minFilter = x.magFilter = THREE.NearestFilter; }); return r; }); this.rtA = ra; this.rtB = rb;   // 一道疊一道:塵牆 → rtB → 蕈狀雲(mushroom.js)→ rtA → 濃煙(plume.js)→ rt,少了哪一道就直接畫到下一站
    const U = pipe.u, nt = texture3D(t), hm = texture(G.heightTex), dt = texture(pipe.depth);
    this.make = (mod = x => x) => { const march = wgslFn(mod(MARCH), USES); return quad('surge', mrtOut(() => { const M = march({ F: FT, dt, sm: shadow.nodes.sm, sc: shadow.nodes.sc, nt, ns: sampler(nt), hm, hs: sampler(hm), rt: texture(this.rim), rs: sampler(this.rim), mn: uniform(G.min), sz: uniform(G.size), uv: uv(), px: screenCoordinate.xy, inv: U.inv, cam: uCamPos, Z: fx.surge.Z }).toVar(); return [0, 1, 2, 3].map(i => M.element(i)); })); }; this.q = this.make();   // make(改寫):量速度時拆開看各部分
    const m = new THREE.NodeMaterial(); m.name = 'surge'; m.lights = m.fog = false; m.transparent = true; m.depthTest = m.depthWrite = false; m.vertexNode = vec4(positionGeometry.xy, 0, 1); m.fragmentNode = wUp({ t: texture(rt.textures[3]), dt, px: screenCoordinate.xy, fg: texture(pipe.fog.texture), inv: U.inv, cam: uCamPos, Z: fx.surge.Z }); m.blending = THREE.CustomBlending; m.blendSrc = THREE.OneFactor; m.blendDst = THREE.OneMinusSrcAlphaFactor;
    const o = this.o = new THREE.Mesh(new THREE.PlaneGeometry(2, 2), m); o.frustumCulled = false; o.renderOrder = 1; o.visible = false; this.S.overlay.add(o); this.cloud = new Mushroom(this.S, this); pipe.halves.push(rt, ra, rb); if (pipe.iw) for (const t of [rt, ra, rb]) t.setSize(pipe.iw >> 1, pipe.ih >> 1); pipe.afterFog.push(draw => { const p = this.plume?.on, c = this.cloud.on; if (this.L.length) draw(this.q, c ? rb : p ? ra : rt); if (c) draw(this.cloud.q, p ? ra : rt); if (p) draw(this.plume.q, rt); }); return this;
  }
  // 一次撞擊:k 威力(主隕石 1);s 等級的尺寸倍率(見 scale.js);A 半徑係數;color 砂土的顏色;wet 打在水上(白色水霧)
  // 隕石雨(六顆以上)的小塵牆矮一點、薄一點、散得快:一秒好幾顆,留著只會糊成一片;真的太多圈時最舊的加速退場,不會突然消失
  add({ x, y, z, k = 1, s = 1, A = WAVE_A * k ** 0.6 * s ** 0.77, color = [0.62, 0.50, 0.36], wet = false }) { if (this.L.length >= MAXR) this.L.shift(); const D = this.S.doom, lean = D?.n > 5 && !D.hit ? 1 : 0; const o = { x, y, z, k, s, wet, lean, color: wet ? [0.90, 0.93, 0.93] : color, A, end: 3.5 * k ** 0.5 * s ** 0.5 * (lean ? 0.55 : 1), age: 0, seed: (this.rows = (this.rows + 1) % MAXR) + 0.05 + random() * 0.9, R: 0, fire: 0 }; this.#edge(Math.floor(o.seed)); this.L.push(o); return o; }
  update(dt) {
    const L = this.L; L.forEach((o, i) => { o.age += dt * (i < L.length - MAXR + 4 ? 2.2 : 1); }); if (L.some(o => o.age > o.end)) this.L = L.filter(o => o.age <= o.end); let j = 0; for (const o of this.L) {
      const a = o.age, s = o.s, b = a / s ** 0.5, R = o.R = max(3 * s, waveR(o.A, a)), r = R / s, H = min(13.5, 2.0 + 0.205 * r) * o.k ** 0.5 * s * (o.lean ? 0.62 : 1), W = (3 + 0.34 * r) * s, hot = exp(-((b / 0.16) ** 1.5)), i = K.RING + j++ * 4, fade = exp(-((a / (o.end * 0.68)) ** 2)) * min(1, (o.end - a) / (o.end * 0.35)), q = (o.wet ? 0.6 : 1) * (o.lean ? 0.55 : 1);
      frame.set(i, o.x, o.y, o.z, R); frame.set(i + 1, H * (o.wet ? 1.25 : 1), W, q * 3.4 / s * (8 / max(8, r)) ** 0.95 * fade, o.seed); frame.set(i + 2, max(-1.5, log2(r / 8)), 1.1 + 3.4 * exp(-b * 3.5), 0.74 + 0.34 * min(1, b / 2.2), o.fire); frame.set(i + 3, ...o.color, o.wet ? hot * 0.4 : hot);
    }
    const P = this.plume, C = this.cloud; C?.update(dt); const c = this.S.camera.position, on = !!P?.on || !!C?.on; frame.set(K.RINGN, this.L.length, on ? 1 : 0, C?.on ? 1 : 0, 0); if (this.o) this.o.visible = this.L.length > 0 || on;   // 後三格:濃煙或蕈狀雲有沒有、蕈狀雲有沒有
    // 四層各切在多遠:有大火球時貼著它的前緣、中段、後緣切;不然以最近一圈塵牆或火場為準
    const z = fx.surge.Z.value, m = C?.top, r = this.L.at(-1); if (m && m.t < 4.5) { const q = (m.V[4] + m.V[5]) * m.q, d = Math.hypot(m.x + m.V[12] * m.q - c.x, m.y + m.V[6] * m.q - c.y, m.z + m.V[13] * m.q - c.z); z.set(max(1, d - q * 1.15), max(2, d - q * 0.40), max(3, d + q * 1.1), 1e4); }
    else if (r) { const q = r.s, d = Math.hypot(r.x - c.x, r.y - c.y, r.z - c.z); z.set(max(1, d - 13 * q), max(2, d), max(3, d + 14 * q), 1e4); } else if (P?.on) { const [x, y, k] = P.center, q = P.s, d = Math.hypot(x - c.x, (y - c.y) * 0.5, k - c.z); z.set(max(1, d - 16 * q), max(2, d - 2 * q), max(3, d + 14 * q), 1e4); }
  }
  // 進場前先真的畫一次:這個著色器很大,驅動程式第一次畫才編好,不先畫的話撞擊那一格會停頓兩百多毫秒
  prime() { this.add({ x: 0, y: -400, z: 0, k: 0.01 }); this.cloud.add({ x: 0, y: -400, z: 0, q: 1, w: 1 }); this.S.tick(1 / 60); this.clear(); }
  clear() { this.L = []; this.cloud?.clear(); frame.set(K.RINGN, 0, 0, 0, 0); if (this.o) this.o.visible = false; }
}
