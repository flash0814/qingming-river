// 濃煙:火場上空六十幾公尺見方的一塊空氣,整塊即時模擬。火把熱與煙灰送進去,自己翻捲著升起、被風吹斜、散開;
// 太陽從煙的外側照、裡面自己擋暗,底部被火光映紅;煙的影子也落在地面與屋頂上。衝擊波掃過會把它推散。
//   plume.place(c);  plume.source(x, y, z, r, heat, soot, white);  plume.gust(x, z, k);  plume.update(dt);
import * as THREE from 'three/webgpu';
import { texture, sampler, texture3D, uniform, uv, screenCoordinate, wgslFn } from 'three/tsl';
import { frame, FT, uCamPos, uWind, wIGN } from '../core/frame.js';
import { mrtOut, wIrr, plumeTex, plumeU } from '../core/shade.js';
import { wShadow } from '../core/shadow.js';
import { wWorld, quad } from '../core/pipeline.js';
import { K, fx, waveR, WAVE_A } from './state.js';
import { Fluid, tex3, gpuOf } from './fluid.js';

const NX = 112, NY = 96, NZ = 112, H = 0.6, SX = 48, SY = 26, SZ = 48, SH = 26, LX = 56, LY = 48, LZ = 56, SIZE = [NX * H, NY * H, NZ * H], ML = 16, LOAD = 150;   // LOAD:全部火源加起來最多送多少煙; 模擬 0.6 公尺一格;火源圖 SX×SY×SZ 只管底下 26 公尺;光照體積粗一倍

const SCALAR = /* wgsl */`
  let sq = vec3f(p.x / u.n.x, p.y * u.tile.w / ${SH}.0, p.z / u.n.z); if (sq.y < 1.0) { let q8 = textureSampleLevel(srcT, smp, sq, 0.0) * 9.0; s += vec4f(q8.x, q8.y, q8.z, 0.0) * dt; }
  s.x = s.x * exp(-dt * (u.a.w + 0.10 * s.x)); let fd = exp(-dt * u.s.x * (1.0 + 1.6 * smoothstep(0.45, 1.0, c.y / u.tile.y))); s.y *= fd; s.z *= fd * exp(-dt * 0.12);
  let e = max(abs(p.x / u.n.x - 0.5), abs(p.z / u.n.z - 0.5)); s *= smoothstep(0.500, 0.455, e) * smoothstep(1.0, 0.86, p.y / u.n.y); s = min(s, vec4f(6.0));`;
const FORCE = /* wgsl */`
  let wp = u.c.xyz + p * u.tile.w; let hy = p.y * u.tile.w; let sm = s.y + s.z; v.y += (s.x * u.a.y - sm * 0.10) * dt;
  let W = u.b.xyz * (0.25 + 0.75 * smoothstep(1.0, 26.0, hy)); let rl = 1.0 - exp(-dt * mix(0.55, 0.20, clamp(s.x * 0.8, 0.0, 1.0))); v = vec3f(mix(v.x, W.x, rl), v.y * (1.0 - rl * 0.35), mix(v.z, W.z, rl));
  // 熱的地方多一點亂流,柱子才會扭、會分股
  let n1 = vn(vec3f(wp.x * 0.23, wp.y * 0.17 - u.a.x * 0.55, wp.z * 0.23)) - 0.5; let n2 = vn(vec3f(wp.z * 0.23 + 31.0, wp.y * 0.17 - u.a.x * 0.55, wp.x * 0.23 + 7.0)) - 0.5; let hot = clamp(s.x * 1.4 + sm * 0.25, 0.0, 1.0); v.x += n1 * hot * 11.0 * dt; v.z += n2 * hot * 11.0 * dt;
  // 衝擊波:一圈往外推
  if (u.e.x > 0.0) { let d = wp - u.d.xyz; let r = max(length(d), 0.5); let g = (r - u.d.w) / u.e.y; v += d / r * (u.e.x * exp(-g * g)); }`;

// 光照體積:朝太陽看穿多少煙、頭上多少煙、附近的火光照進來多少;w 是這一帶有沒有煙(空的就一大步跨過去)
const LIGHT = /* wgsl */`
struct Q { o: vec4f, L: vec4f, n: vec4f, l: array<vec4f, ${ML * 2}> };
@group(0) @binding(0) var<uniform> q: Q; @group(0) @binding(1) var smp: sampler; @group(0) @binding(2) var sca: texture_3d<f32>; @group(0) @binding(3) var out: texture_storage_3d<rgba16float, write>;
const S = vec3f(${SIZE.map(v => v.toFixed(2)).join(', ')});
fn D(p: vec3f) -> f32 { let c = textureSampleLevel(sca, smp, p / S, 0.0); return c.y + c.z; }
@compute @workgroup_size(4, 4, 4) fn main(@builtin(global_invocation_id) g: vec3u) {
  let p = (vec3f(g) + 0.5) / vec3f(${LX}.0, ${LY}.0, ${LZ}.0) * S; var a = 0.0; for (var i = 0; i < 20; i++) { let t = 1.0 + f32(i) * 1.7 + f32(i * i) * 0.045; let c = p + q.L.xyz * t; if (any(c < vec3f(0.0)) || any(c > S)) { break; } a += D(c) * (1.7 + f32(i) * 0.09); }
  var b = 0.0; for (var i = 0; i < 9; i++) { let y = p.y + 1.2 + f32(i) * 2.6; if (y > S.y) { break; } b += D(vec3f(p.x, y, p.z)) * 2.6; }
  var f = 0.0; let n = i32(q.n.x); for (var i = 0; i < n; i++) { let l = q.l[i * 2]; let d = l.xyz - p; let r = length(d); let R = q.l[i * 2 + 1].x; if (r > R) { continue; } var t = 0.0; for (var j = 0; j < 3; j++) { t += D(p + d * (0.15 + 0.3 * f32(j))); } let w = 1.0 - r * r / (R * R); f += l.w * w * w / (r * r + 2.2) * exp(-t * r * 0.055); }
  let h = vec3f(0.9); var m = 0.0; for (var j = 0; j < 8; j++) { m = max(m, D(p + (vec3f(f32(j & 1), f32((j >> 1) & 1), f32(j >> 2)) * 2.0 - 1.0) * h)); } m = max(m, D(p));
  textureStore(out, g, vec4f(exp(-a * q.L.w), exp(-b * q.L.w * 0.55), f, m)); }`;

const wMarch = wgslFn(/* wgsl */`
fn qPlume(F: texture_2d<f32>, dt: texture_depth_2d, sm: texture_depth_2d, sc: sampler_comparison, vt: texture_3d<f32>, vs: sampler, lt: texture_3d<f32>, nt: texture_3d<f32>, ns: sampler, p0: texture_2d<f32>, p1: texture_2d<f32>, p2: texture_2d<f32>, p3: texture_2d<f32>, uv: vec2f, px: vec2f, inv: mat4x4f, cam: vec3f, Z: vec4f, O: vec4f, D: vec4f, W: vec4f) -> mat4x4f {
  let e0 = vec4f(0.0, 0.0, 0.0, 1.0); var B = array<vec4f, 4>(e0, e0, e0, e0); let z = textureLoad(dt, vec2i(uv * vec2f(textureDimensions(dt))), 0); let dir = normalize(qWorld(uv, 0.00002, inv) - cam); var tm = 1e4; if (z > 0.0) { tm = distance(qWorld(uv, z, inv), cam); }
  let iv = 1.0 / select(dir, vec3f(1e-6), abs(dir) < vec3f(1e-6)); let a = (O.xyz - cam) * iv; let b = (O.xyz + D.xyz - cam) * iv; let lo = min(a, b); let hi = max(a, b); let t0 = max(max(lo.x, max(lo.y, lo.z)), 0.2); let t1 = min(min(hi.x, min(hi.y, hi.z)), tm); var k = 0; var T = 1.0; var S = vec3f(0.0);
  if (t1 > t0) {
    let L = textureLoad(F, vec2i(0, 0), 0).xyz; let E = textureLoad(F, vec2i(1, 0), 0).rgb; let fi = textureLoad(F, vec2i(2, 0), 0).w; let up = qIrr(F, vec3f(0.0, 1.0, 0.0)); let sd = qIrr(F, -dir * vec3f(1.0, 0.2, 1.0)); let gain = textureLoad(F, vec2i(${K.GLOW}, 0), 0).w; let cs = dot(dir, L); let ph = 0.72 + 1.6 * pow(clamp(0.5 + 0.5 * cs, 0.0, 1.0), 8.0);
    let nz = qIGN(px, fi); var t = t0 + (0.45 + t0 * 0.006) * nz; var sh = 1.0;
    for (var i = 0; i < 110; i++) {
      while (k < 3 && t >= Z[k]) { B[k] = vec4f(S, T); k++; } if (t > t1 || T < 0.015) { break; } let p = cam + dir * t; let q = (p - O.xyz - W.xyz) / D.xyz; let l = textureSampleLevel(lt, vs, q, 0.0); let ds = 0.42 + t * 0.0075; if (l.w < 0.012) { t += ds * 2.6; continue; }
      let c = textureSampleLevel(vt, vs, q, 0.0); var r = c.y + c.z; if (r < 0.006) { t += ds; continue; }
      // 格子以下的細捲:雜訊隨煙往上走,邊緣咬碎、中間保持濃
      let n = textureSampleLevel(nt, ns, vec3f(p.x - O.w * 1.1, p.y - O.w * 3.1, p.z + O.w * 0.7) * 0.085, 0.0).rg; let m = textureSampleLevel(nt, ns, vec3f(p.x - O.w * 1.2, p.y - O.w * 3.4, p.z + O.w * 0.8) * 0.235 + n.x * 0.12, 0.0).rg; let e = mix(n.r * 0.65 + m.g * 0.35, 1.0, clamp(r * 0.26 - 0.1, 0.0, 0.62)); r = r * smoothstep(0.30, 0.66, e + r * 0.12) * 1.5; if (r < 0.004) { t += ds; continue; }
      if ((i & 3) == 0) { sh = qShadow(F, sm, sc, p, L, px, 0.0); } let al = 1.0 - exp(-r * D.w * ds); let w = c.z / (c.y + c.z + 1e-4); let A = mix(vec3f(0.105, 0.093, 0.084) * (0.8 + 1.3 * smoothstep(1.4, 0.15, c.y)), vec3f(0.86, 0.86, 0.84), w);
      // 團塊的明暗:朝太陽那一側偏一點再取一次,迎光的凸面亮、縫裡暗
      let nl = textureSampleLevel(nt, ns, (vec3f(p.x - O.w * 1.1, p.y - O.w * 3.1, p.z + O.w * 0.7) + L * 1.1) * 0.085, 0.0).r; let bump = clamp(1.0 + (n.r - nl) * 2.6, 0.35, 1.8); let cr = (0.34 + 1.15 * (n.r * 0.62 + m.g * 0.38)) * mix(1.0, bump, 0.75);
      let lit = E * (sh * ph * (0.80 * l.x + 0.20 * sqrt(l.x))) + (up * (0.25 + 0.75 * l.y) * 0.62 + sd * 0.30 * (0.35 + 0.65 * l.y)); let G = A * 0.3183 * lit * cr + vec3f(1.0, 0.33, 0.065) * (l.z * gain * cr * mix(0.027, 0.10, w));
      S += T * al * G; T *= 1.0 - al; t += ds;
    }
  }
  while (k < 4) { B[k] = vec4f(S, T); k++; }
  // 跟塵牆疊在一起:每一段各自的光與透過率交錯著算
  if (textureLoad(F, vec2i(${K.RINGN}, 0), 0).x > 0.5) {
    var Pr = array<vec4f, 4>(textureLoad(p0, vec2i(px), 0), textureLoad(p1, vec2i(px), 0), textureLoad(p2, vec2i(px), 0), textureLoad(p3, vec2i(px), 0)); var pa = e0; var pb = e0; var s = vec3f(0.0); var r = 1.0;
    for (var i = 0; i < 4; i++) { let A = Pr[i]; let C = B[i]; let ca = (A.rgb - pa.rgb) / max(pa.a, 1e-3); let ta = clamp(A.a / max(pa.a, 1e-3), 0.0, 1.0); let cb = (C.rgb - pb.rgb) / max(pb.a, 1e-3); let tb = clamp(C.a / max(pb.a, 1e-3), 0.0, 1.0); s += r * (ca * (1.0 + tb) * 0.5 + cb * (1.0 + ta) * 0.5); r *= ta * tb; pa = A; pb = C; B[i] = vec4f(s, r); }
  }
  return mat4x4f(B[0], B[1], B[2], B[3]);
}`, [wWorld, wIGN, wIrr, wShadow]);

export class Plume {
  constructor(S, surge) {
    const R = S.renderer, dev = R.backend.device, srcG = this.srcG = dev.createTexture({ size: [SX, SY, SZ], dimension: '3d', format: 'rgba8unorm', usage: GPUTextureUsage.TEXTURE_BINDING | GPUTextureUsage.COPY_DST }), bind = '@group(0) @binding(6) var srcT: texture_3d<f32>;'; this.S = S; this.dev = dev; this.on = false; this.t = 0; this.acc = 0; this.life = 0; this.src = new Float32Array(SX * SY * SZ * 4); this.s8 = new Uint8Array(SX * SY * SZ * 4); this.gusts = []; this.lights = []; this.load = 0; this.thin = 1; this.o = [0, 0, 0];
    this.f = new Fluid(R, { n: [NX, NY, NZ], h: H, iters: 7, extra: bind, bind: [srcG.createView({ dimension: '3d' })], scalar: SCALAR, force: FORCE, expand: '0.012 * clamp(s.x, 0.0, 2.0)' }); this.lit = tex3(R, LX, LY, LZ); plumeTex.value = this.lit;
    // 光照的運算
    const m = dev.createShaderModule({ code: LIGHT }), p = this.lp = dev.createComputePipeline({ layout: 'auto', compute: { module: m, entryPoint: 'main' } }); this.lu = dev.createBuffer({ size: 48 + ML * 32, usage: GPUBufferUsage.UNIFORM | GPUBufferUsage.COPY_DST }); this.ld = new Float32Array(12 + ML * 8); this.lb = dev.createBindGroup({ layout: p.getBindGroupLayout(0), entries: [{ binding: 0, resource: { buffer: this.lu } }, { binding: 1, resource: dev.createSampler({ magFilter: 'linear', minFilter: 'linear' }) }, { binding: 2, resource: this.f.V.s0 }, { binding: 3, resource: gpuOf(R, this.lit).createView({ dimension: '3d' }) }] });
    // 沿視線累加
    const { pipe, shadow } = S, U = pipe.u, vt = texture3D(this.f.sca), nt = texture3D(surge.noise), rt = surge.rtA; this.O = uniform(new THREE.Vector4()); this.W = uniform(new THREE.Vector4()); this.D = uniform(new THREE.Vector4(...SIZE, 0.40));
    this.q = quad('plume', mrtOut(() => { const M = wMarch({ F: FT, dt: texture(pipe.depth), sm: shadow.nodes.sm, sc: shadow.nodes.sc, vt, vs: sampler(vt), lt: texture3D(this.lit), nt, ns: sampler(nt), p0: texture(rt.textures[0]), p1: texture(rt.textures[1]), p2: texture(rt.textures[2]), p3: texture(rt.textures[3]), uv: uv(), px: screenCoordinate.xy, inv: U.inv, cam: uCamPos, Z: fx.surge.Z, O: this.O, D: this.D, W: this.W }).toVar(); return [0, 1, 2, 3].map(i => M.element(i)); })); surge.plume = this;
  }
  // 罩住哪一帶:以火場為中心,往下風處偏一點,底面貼地。離原來的太遠才搬(搬了舊煙就清掉)
  place(c, y0) { const w = uWind.value, x = c.x + w.x * 7, z = c.z + w.y * 7, far = Math.hypot(x - this.o[0] - SIZE[0] / 2, z - this.o[2] - SIZE[2] / 2) > 24; if (this.on && !far) return; this.o = [x - SIZE[0] / 2, y0 - 0.4, z - SIZE[2] / 2]; this.wipe = true; this.src.fill(0); }
  has(x, y, z, m = 3) { const o = this.o; return x > o[0] + m && x < o[0] + SIZE[0] - m && z > o[2] + m && z < o[2] + SIZE[2] - m && y > o[1] - 2 && y < o[1] + SH - 3; }
  get center() { return [this.o[0] + SIZE[0] / 2, this.o[1] + 8, this.o[2] + SIZE[2] / 2]; }
  // 這一刻有一處火(或汽、塵)往裡送。r 多寬;heat 熱、soot 黑煙、white 白汽,都是每秒的量
  source(x, y, z, r, heat, soot, white = 0) {
    const o = this.o, cx = SIZE[0] / SX, cy = SH / SY, u = (x - o[0]) / cx - 0.5, v = (y - o[1]) / cy - 0.5, w = (z - o[2]) / cx - 0.5, k = Math.max(0.75, r / cx), n = Math.ceil(k * 1.6), A = this.src; let s = 0; const L = []; for (let c = Math.floor(w) - n + 1; c <= Math.floor(w) + n; c++) for (let b = Math.floor(v); b <= Math.floor(v) + 1; b++) for (let a = Math.floor(u) - n + 1; a <= Math.floor(u) + n; a++) { if (a < 0 || b < 0 || c < 0 || a >= SX || b >= SY || c >= SZ) continue; const g = Math.exp(-((a - u) ** 2 + (c - w) ** 2) / (k * k)) * Math.max(0, 1 - Math.abs(b - v)); if (g < 0.02) continue; L.push(((c * SY + b) * SX + a) * 4, g); s += g; } if (!s) return; const q = Math.min(1.5, r * r / (k * k * 1.6)); for (let i = 0; i < L.length; i += 2) { const j = L[i], g = L[i + 1] * q; A[j] += heat * g; A[j + 1] += soot * g; A[j + 2] += white * g; } this.fed = 14; this.load += soot * r * r; }
  // 衝擊波掃過去
  gust(x, y, z, k) { this.gusts.push({ x, y, z, A: WAVE_A * k ** 0.6, k, t: 0 }); if (this.gusts.length > 4) this.gusts.shift(); }
  // 每幀先清掉火源,由外面重新送一次
  begin() { if (this.on || this.fed > 0) this.src.fill(0); this.load = 0; }
  update(dt) {
    this.fed = Math.max(0, (this.fed ?? 0) - dt); const on = this.fed > 0; for (const g of this.gusts) g.t += dt; this.gusts = this.gusts.filter(g => g.t < 0.9); if (!on) { if (this.on) { this.on = false; plumeU.size.value.w = 0; frame.set(K.RINGN, frame.data[K.RINGN * 4], 0, 0, 0); } return; }
    if (!this.on) { this.on = true; this.wipe = true; } this.acc += dt; this.fade = Math.min(1, this.fed / 5); const w = uWind.value; if (this.acc > (this.S.doom?.surge.L.length > 2 ? 1 / 22 : 1 / 34) || this.wipe) {
      const h = Math.min(this.acc, 1 / 20), dev = this.dev, e = dev.createCommandEncoder(); this.acc = 0; this.t += h; if (this.wipe) { this.wipe = false; this.f.clear(e); } const A = this.src, B = this.s8, want = Math.min(1, LOAD * (1 - 0.36 * this.S.day.night) / Math.max(1, this.load)); this.thin += (want - this.thin) * Math.min(1, h * 2.5); for (let i = 0; i < A.length; i += 4) { B[i] = Math.min(255, A[i] / 9 * 255); B[i + 1] = Math.min(255, A[i + 1] * this.thin / 9 * 255); B[i + 2] = Math.min(255, A[i + 2] / 9 * 255); } dev.queue.writeTexture({ texture: this.srcG }, B, { bytesPerRow: SX * 4, rowsPerImage: SY }, [SX, SY, SZ]);
      const g = this.gusts.at(-1), v = 1.1 + 1.5 * w.z; this.f.step(e, h, { a: [this.t, 8.6, 5.5, 0.16], b: [w.x * v, 0, w.y * v, 0.02], c: [...this.o, 0], d: g ? [g.x, g.y, g.z, waveR(g.A, g.t)] : [0, 0, 0, 0], e: g ? [15 * g.k * Math.exp(-g.t * 3.2), 3.2, 0, 0] : [0, 1, 0, 0], s: [0.030 + 0.25 * (1 - this.fade), 0, 0, 0] });
      const L = this.lights, D = this.ld, s = frame.sunDir, n = Math.min(ML, L.length); D.set([...this.o, 0, s.x, s.y, s.z, this.D.value.w, n, 0, 0, 0]); for (let i = 0; i < n; i++) { const l = L[i]; D.set([l.x - this.o[0], l.y - this.o[1], l.z - this.o[2], l.k, l.R, 0, 0, 0], 12 + i * 8); } dev.queue.writeBuffer(this.lu, 0, D); const c = e.beginComputePass(); c.setPipeline(this.lp); c.setBindGroup(0, this.lb); c.dispatchWorkgroups(LX / 4, LY / 4, LZ / 4); c.end(); dev.queue.submit([e.finish()]); }
    this.O.value.set(...this.o, this.t + this.acc); this.W.value.set(w.x * 1.2 * this.acc, 3.0 * this.acc, w.y * 1.2 * this.acc, 0); plumeU.org.value.set(...this.o, 0); plumeU.size.value.set(...SIZE, this.fade); frame.set(K.RINGN, frame.data[K.RINGN * 4], 1, 0, 0);
  }
  clear() { this.fed = 0; this.gusts = []; this.on = false; this.src.fill(0); plumeU.size.value.w = 0; frame.set(K.RINGN, frame.data[K.RINGN * 4], 0, 0, 0); }
}
