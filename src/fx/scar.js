// 焦痕圖:一張蓋住整張地圖的貼圖,每一處焦痕、每一個坑蓋一次章就留在上面,多少處都一樣快。
// 每格四個數:焦的程度(離中心多近,0~1.7)、餘燼幾秒時全冷、餘燼多旺、翻出來的土有多厚。細紋由材質的雜訊補(state.js 的 qBurn、ground.js)。
//   scar.burn({ x, y, z, R, cool, type, seed });   scar.pit({ x, z, r, s, seed, rays });   scar.tick(dt);   scar.clear();
import { scarTex, scarU } from '../core/shade.js';
import { MAP } from '../world/layout.js';

const W = 1600, H = 1000, C = 0.4, { min, max, floor, ceil } = Math;
const CODE = /* wgsl */`
struct Q { c: vec4f, k: vec4f, o: vec4u, ray: array<vec4f, 64> };   // 中心 xz、半徑、種子;種類(0 地、1 屋、2 坑)、全冷的時刻、現在、多大(0~1);左上角、寬高;坑緣各方位的射線
@group(0) @binding(0) var<uniform> q: Q; @group(0) @binding(1) var a: texture_2d<f32>; @group(0) @binding(2) var o: texture_storage_2d<rgba16float, write>;
fn h21(p: vec2f) -> f32 { var p3 = fract(vec3f(p.xyx) * 0.1031); p3 += dot(p3, p3.yzx + 33.33); return fract((p3.x + p3.y) * p3.z); }
fn n2(p: vec2f) -> f32 { let i = floor(p); let f = fract(p); let u = f * f * f * (f * (f * 6.0 - 15.0) + 10.0); return mix(mix(h21(i), h21(i + vec2f(1.0, 0.0)), u.x), mix(h21(i + vec2f(0.0, 1.0)), h21(i + vec2f(1.0, 1.0)), u.x), u.y); }
fn fb(p0: vec2f) -> f32 { var p = p0; var s = 0.0; var w = 0.5; for (var i = 0; i < 4; i++) { s += w * n2(p); p = mat2x2f(1.6, 1.2, -1.2, 1.6) * p + 17.3; w *= 0.5; } return s / 0.9375; }
@compute @workgroup_size(8, 8) fn main(@builtin(global_invocation_id) g: vec3u) {
  if (g.x >= q.o.z || g.y >= q.o.w) { return; } let t = vec2i(g.xy + q.o.xy); let p = (vec2f(t) + 0.5) * ${C} + vec2f(${MAP.x0}.0, ${MAP.z0}.0); let d = p - q.c.xy; let r = length(d) / q.c.z; var v = textureLoad(a, vec2i(g.xy), 0); let ang = atan2(d.y, d.x); let big = q.k.w;
  if (q.k.x < 1.5) {
    if (r < 1.7) { let gr = q.k.x < 0.5; let ray = select(0.0, (n2(vec2f(ang * 5.5 + q.c.w, 1.5)) * 0.65 + n2(vec2f(ang * 17.0, 4.5)) * 0.35 - 0.42) * 0.85, gr); var k = clamp(1.7 - r + ray, 0.0, 1.7) * smoothstep(1.7, 1.5, r);
      // 大的一處不是整片塗黑:坑壁、坑緣露出翻出來的新土,外圍燒過與沒燒過的一塊一塊交錯
      if (big > 0.0) { let pt = fb(p * 0.075 + q.c.w) * 0.6 + fb(p * 0.021 + 5.0) * 0.4; k -= big * smoothstep(0.18, 0.36, r) * (0.18 + 1.05 * smoothstep(0.62, 0.34, pt)) * smoothstep(1.7, 0.9, r); k = max(k, 0.0); } if (fract(q.k.x) > 0.1) { k *= 0.62; } v.x = max(v.x, k);
      // 餘燼:小的跟著半徑淡掉;大坑分成一灘一灘,坑底最旺
      var w = smoothstep(mix(select(0.95, 0.62, gr), 0.50, big), 0.12, r); w = mix(w, w * smoothstep(0.50, 0.70, fb(p * 0.115 + q.c.w) + 0.22 * smoothstep(0.30, 0.05, r)), big); let old = v.z * clamp((v.y - q.k.z) / 80.0, 0.0, 1.0); if (w > old) { v.y = q.k.y; v.z = w; } }
  } else {
    let u = (ang / 6.2831853 + 1.0) * 128.0; let i = u32(floor(u)) % 128u; let e = mix(q.ray[i >> 1u], q.ray[((i + 1u) % 128u) >> 1u], fract(u)); let e0 = select(q.ray[i >> 1u].xy, q.ray[i >> 1u].zw, (i & 1u) == 1u); let e1 = select(q.ray[((i + 1u) % 128u) >> 1u].xy, q.ray[((i + 1u) % 128u) >> 1u].zw, ((i + 1u) & 1u) == 1u); let m = mix(e0, e1, fract(u)); let dd = r / m.y;
    let s = max(smoothstep(1.42, 1.12, dd + (fb(p * 0.9) - 0.5) * 0.35), smoothstep(0.16, 0.55, m.x * 1.15 - (dd - 1.1) * 0.42 + (fb(p * 1.3 + 9.0) - 0.5) * 0.35) * smoothstep(2.9, 2.1, dd)); // 超過 1 的部分記坑有多深(大坑才有):餘燼、裂縫照它放大
    v.w = max(v.w, s + q.k.w * smoothstep(0.95, 0.35, dd)); }
  textureStore(o, t, v);
}`;

export class Scar {
  constructor(S) {
    const R = S.renderer, dev = this.dev = R.backend.device; R.initTexture(scarTex.value); this.t = R.backend.get(scarTex.value).texture; this.tmp = dev.createTexture({ size: [W, H], format: 'rgba16float', usage: GPUTextureUsage.TEXTURE_BINDING | GPUTextureUsage.COPY_DST }); this.now = 0; this.on = false; this.S = S;
    const m = dev.createShaderModule({ code: CODE }); this.p = dev.createComputePipeline({ layout: 'auto', compute: { module: m, entryPoint: 'main' } }); this.d = new ArrayBuffer(48 + 1024); this.f = new Float32Array(this.d); this.u = new Uint32Array(this.d); this.burn({ x: 0, z: 0, R: 2, seed: 0, type: 0, heat: 0 }); this.clear();   // 先跑一次,著色器才真的編好
  }
  // 高處的(城樓、城牆上)不蓋在地上:照舊由 state.js 逐處算
  fits(b) { return b.type === 0 || b.R > 16 || b.y < this.S.ground.y(b.x, b.z) + 5.5; }
  burn(b) { const wet = b.cool < 30; this.#stamp(b.x, b.z, b.R, 1.72, [b.x, b.z, b.R, b.seed, b.type + (wet ? 0.2 : 0), this.now + 80 * b.heat, this.now, min(1, max(0, (b.R - 14) / 26))]); }   // 砸進水裡的只燻一點
  // rays:128 個方位,各 [射線多強, 坑緣伸縮]
  pit({ x, z, r, seed, rays }) { this.f.set(rays, 12); this.#stamp(x, z, r, 3.1, [x, z, r, seed, 2, 0, this.now, min(1, max(0, (r - 7) / 12))]); }
  #stamp(x, z, r, k, v) {
    const i0 = max(0, floor((x - r * k - MAP.x0) / C)), i1 = min(W, ceil((x + r * k - MAP.x0) / C)), j0 = max(0, floor((z - r * k - MAP.z0) / C)), j1 = min(H, ceil((z + r * k - MAP.z0) / C)), w = i1 - i0, h = j1 - j0; if (w <= 0 || h <= 0) return; const { dev } = this; this.f.set(v, 0); this.u.set([i0, j0, w, h], 8); const ub = dev.createBuffer({ size: this.d.byteLength, usage: GPUBufferUsage.UNIFORM | GPUBufferUsage.COPY_DST }); dev.queue.writeBuffer(ub, 0, this.d);
    const e = dev.createCommandEncoder(); e.copyTextureToTexture({ texture: this.t, origin: [i0, j0] }, { texture: this.tmp }, [w, h]); const c = e.beginComputePass(); c.setPipeline(this.p); c.setBindGroup(0, dev.createBindGroup({ layout: this.p.getBindGroupLayout(0), entries: [{ binding: 0, resource: { buffer: ub } }, { binding: 1, resource: this.tmp.createView() }, { binding: 2, resource: this.t.createView() }] })); c.dispatchWorkgroups(ceil(w / 8), ceil(h / 8)); c.end(); dev.queue.submit([e.finish()]); this.on = true; scarU.value.x = 1; }
  tick(dt) { this.now += dt; scarU.value.y = this.now; }
  clear() { if (!this.on) return; this.on = false; this.now = 0; scarU.value.set(0, 0, 0, 0); const { dev } = this, b = dev.createBuffer({ size: W * 8 * H, usage: GPUBufferUsage.COPY_SRC }), e = dev.createCommandEncoder(); e.copyBufferToTexture({ buffer: b, bytesPerRow: W * 8, rowsPerImage: H }, { texture: this.t }, [W, H]); dev.queue.submit([e.finish()]); b.destroy(); }
}
