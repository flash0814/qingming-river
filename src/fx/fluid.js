// 即時的立體流體:在顯示卡上解一塊格子裡的氣流,火舌與濃煙都從這裡來。直接用 WebGPU 的運算著色器,結果是 three 的 3D 貼圖,材質拿來取樣。
// 每一步:順著氣流搬(MacCormack,少一點糊)→ 浮力、漩渦、風、火源 → 讓氣流不擠不散(壓力,紅黑鬆弛)。
//   const f = new Fluid(renderer, { n: [96, 80, 96], tile: [48, 80, 48], h: 0.05, iters: 7, force, source, scalar });
//   f.step(enc, dt, { a, b, c, d, e, s });   f.sca、f.vel 是 three 的貼圖(sca:熱、煙、白汽…;vel:公尺/秒)
import * as THREE from 'three/webgpu';

const COMMON = /* wgsl */`
struct U { n: vec4f, tile: vec4f, a: vec4f, b: vec4f, c: vec4f, d: vec4f, e: vec4f, s: vec4f };   // n 格數、秒;tile 一塊的格數、格寬(公尺);a 時間、浮力、漩渦、冷卻;b 風、黏性;c 原點;d、e 衝擊波;s 其他
@group(0) @binding(0) var<uniform> u: U;
fn h3(p: vec3f) -> f32 { var q = fract(p * 0.1031); q += dot(q, q.zyx + 31.32); return fract((q.x + q.y) * q.z); }
fn vn(p: vec3f) -> f32 { let i = floor(p); let f = fract(p); let w = f * f * (3.0 - 2.0 * f); return mix(mix(mix(h3(i), h3(i + vec3f(1.0, 0.0, 0.0)), w.x), mix(h3(i + vec3f(0.0, 1.0, 0.0)), h3(i + vec3f(1.0, 1.0, 0.0)), w.x), w.y), mix(mix(h3(i + vec3f(0.0, 0.0, 1.0)), h3(i + vec3f(1.0, 0.0, 1.0)), w.x), mix(h3(i + vec3f(0.0, 1.0, 1.0)), h3(i + vec3f(1.0, 1.0, 1.0)), w.x), w.y), w.z); }
fn lo(p: vec3f) -> vec3f { return floor(p / u.tile.xyz) * u.tile.xyz; }
`;
const G = '@compute @workgroup_size(4, 4, 4) fn main(@builtin(global_invocation_id) g: vec3u)', TEX = (i, n) => `@group(0) @binding(${i}) var ${n}: texture_3d<f32>;`, OUT = (i, n, f = 'rgba16float', a = 'write') => `@group(0) @binding(${i}) var ${n}: texture_storage_3d<${f}, ${a}>;`, SMP = i => `@group(0) @binding(${i}) var smp: sampler;`;

// 速度存在格子的左、下、前三個面上;格子中央的速度要往後半格取
const CENTER = `fn Vc(p: vec3f, a: vec3f, b: vec3f) -> vec3f { return vec3f(textureSampleLevel(vel, smp, clamp(p + vec3f(0.5, 0.0, 0.0), a, b) / u.n.xyz, 0.0).x, textureSampleLevel(vel, smp, clamp(p + vec3f(0.0, 0.5, 0.0), a, b) / u.n.xyz, 0.0).y, textureSampleLevel(vel, smp, clamp(p + vec3f(0.0, 0.0, 0.5), a, b) / u.n.xyz, 0.0).z); }`;

const SRC = {
  // 往回追:這一格的空氣剛才在哪裡
  advect: () => `${COMMON}${SMP(1)}${TEX(2, 'vel')}${TEX(3, 'sca')}${OUT(4, 'vo')}${OUT(5, 'so')}${CENTER}
${G} { let p = vec3f(g) + 0.5; let k = u.n.w / u.tile.w; let l = lo(p); let a = l + 0.5; let b = l + u.tile.xyz - 0.5; let v0 = Vc(p, a, b); let m = clamp(p - 0.5 * k * v0, a, b); let q0 = p - k * Vc(m, a, b); let q = clamp(q0, a, b); let o = max(max(abs(q0.x - q.x), abs(q0.z - q.z)), max(q0.y - q.y, 0.0)); let inn = 1.0 - clamp(o, 0.0, 1.0);
  textureStore(vo, g, mix(vec4f(u.b.xyz, 0.0), textureSampleLevel(vel, smp, q / u.n.xyz, 0.0), inn)); textureStore(so, g, textureSampleLevel(sca, smp, q / u.n.xyz, 0.0) * inn); }`,
  // 再往前追回來,差多少就補一半;夾在原本八格的範圍裡才不會跳。最後冷卻、加火源
  mac: o => `${COMMON}${SMP(1)}${TEX(2, 'vel')}${TEX(3, 'sca')}${TEX(4, 'fwd')}${OUT(5, 'so')}${CENTER}${o.extra ?? ''}
${G} { let p = vec3f(g) + 0.5; let k = u.n.w / u.tile.w; let l = lo(p); let a = l + 0.5; let b = l + u.tile.xyz - 0.5; let v = Vc(p, a, b); let f = textureLoad(fwd, g, 0); let back = textureSampleLevel(fwd, smp, clamp(p + k * v, a, b) / u.n.xyz, 0.0); var s = f + 0.5 * (textureLoad(sca, g, 0) - back);
  let q = clamp(p - k * v, a, b) - 0.5; let i = vec3i(floor(q)); let hi = vec3i(b); var mn = vec4f(1e9); var mx = vec4f(-1e9); for (var j = 0; j < 8; j++) { let c = textureLoad(sca, min(i + vec3i(j & 1, (j >> 1) & 1, j >> 2), hi), 0); mn = min(mn, c); mx = max(mx, c); } s = clamp(s, mn, mx); let dt = u.n.w; let c = p - l;
  ${o.scalar}
  textureStore(so, g, max(s, vec4f(0.0))); }`,
  curl: () => `${COMMON}${TEX(1, 'vel')}${OUT(2, 'co')}
fn V(g: vec3i) -> vec3f { return textureLoad(vel, clamp(g, vec3i(0), vec3i(u.n.xyz) - 1), 0).xyz; }
${G} { let i = vec3i(g); let x = V(i + vec3i(1, 0, 0)) - V(i - vec3i(1, 0, 0)); let y = V(i + vec3i(0, 1, 0)) - V(i - vec3i(0, 1, 0)); let z = V(i + vec3i(0, 0, 1)) - V(i - vec3i(0, 0, 1)); let w = 0.5 * vec3f(y.z - z.y, z.x - x.z, x.y - y.x); textureStore(co, g, vec4f(w, length(w))); }`,
  // 浮力、漩渦補強、風與火源的推力
  force: o => `${COMMON}${TEX(1, 'vel')}${TEX(2, 'sca')}${TEX(3, 'cur')}${OUT(4, 'vo')}${o.extra2 ?? ''}
fn C(g: vec3i) -> f32 { return textureLoad(cur, clamp(g, vec3i(0), vec3i(u.n.xyz) - 1), 0).w; }
${G} { let i = vec3i(g); let p = vec3f(g) + 0.5; let l = lo(p); let c = p - l; let dt = u.n.w; var v = textureLoad(vel, g, 0).xyz; let s = textureLoad(sca, g, 0); let w = textureLoad(cur, g, 0).xyz;
  let e = vec3f(C(i + vec3i(1, 0, 0)) - C(i - vec3i(1, 0, 0)), C(i + vec3i(0, 1, 0)) - C(i - vec3i(0, 1, 0)), C(i + vec3i(0, 0, 1)) - C(i - vec3i(0, 0, 1))); v += cross(e / (length(e) + 1e-4), w) * (u.a.z * dt);
  { let h = vec3i(l + u.tile.xyz) - 1; let k = vec3i(l); let a6 = textureLoad(vel, min(i + vec3i(1, 0, 0), h), 0).xyz + textureLoad(vel, max(i - vec3i(1, 0, 0), k), 0).xyz + textureLoad(vel, min(i + vec3i(0, 1, 0), h), 0).xyz + textureLoad(vel, max(i - vec3i(0, 1, 0), k), 0).xyz + textureLoad(vel, min(i + vec3i(0, 0, 1), h), 0).xyz + textureLoad(vel, max(i - vec3i(0, 0, 1), k), 0).xyz; v = mix(v, a6 / 6.0, u.b.w); }   // 一點黏性,壓掉一格一格交錯的假紋
  ${o.force}
  if (g.y == 0u) { v.y = max(v.y, 0.0); } textureStore(vo, g, vec4f(v, 0.0)); }`,
  div: o => `${COMMON}${TEX(1, 'vel')}${TEX(2, 'sca')}${OUT(3, 'dv', 'r32float')}
${G} { let i = vec3i(g); let l = vec3i(lo(vec3f(g) + 0.5)); let h = l + vec3i(u.tile.xyz) - 1; let c = textureLoad(vel, g, 0).xyz; let E = textureLoad(vel, min(i + vec3i(1, 0, 0), h), 0).x; let N = textureLoad(vel, min(i + vec3i(0, 1, 0), h), 0).y; let F = textureLoad(vel, min(i + vec3i(0, 0, 1), h), 0).z; let S = select(c.y, 0.0, i.y == 0);
  let s = textureLoad(sca, g, 0); textureStore(dv, g, vec4f(E - c.x + N - S + F - c.z - (${o.expand ?? '0.0'}), 0.0, 0.0, 0.0)); }`,
  sor: q => `${COMMON}${TEX(1, 'dv')}${OUT(2, 'pr', 'r32float', 'read_write')}
@compute @workgroup_size(4, 4, 4) fn main(@builtin(global_invocation_id) k: vec3u) { let g = vec3u(k.x * 2u + ((k.y + k.z + ${q}u) & 1u), k.y, k.z); let i = vec3i(g); let l = vec3i(lo(vec3f(g) + 0.5)); let h = l + vec3i(u.tile.xyz) - 1; let c = textureLoad(pr, i).x; var s = 0.0;
  if (i.x < h.x) { s += textureLoad(pr, i + vec3i(1, 0, 0)).x; } if (i.x > l.x) { s += textureLoad(pr, i - vec3i(1, 0, 0)).x; } if (i.z < h.z) { s += textureLoad(pr, i + vec3i(0, 0, 1)).x; } if (i.z > l.z) { s += textureLoad(pr, i - vec3i(0, 0, 1)).x; } if (i.y < h.y) { s += textureLoad(pr, i + vec3i(0, 1, 0)).x; } if (i.y > l.y) { s += textureLoad(pr, i - vec3i(0, 1, 0)).x; } else { s += c; }
  textureStore(pr, i, vec4f(mix(c, (s - textureLoad(dv, i, 0).x) / 6.0, 1.62), 0.0, 0.0, 0.0)); }`,
  proj: () => `${COMMON}${TEX(1, 'vel')}${OUT(2, 'pr', 'r32float', 'read')}${OUT(3, 'vo')}
fn Q(i: vec3i, l: vec3i, h: vec3i, c: f32) -> f32 { if (i.y < l.y) { return c; } if (any(i < l) || any(i > h)) { return 0.0; } return textureLoad(pr, i).x; }
${G} { let i = vec3i(g); let l = vec3i(lo(vec3f(g) + 0.5)); let h = l + vec3i(u.tile.xyz) - 1; let c = textureLoad(pr, i).x; var v = textureLoad(vel, g, 0).xyz - vec3f(c - Q(i - vec3i(1, 0, 0), l, h, c), c - Q(i - vec3i(0, 1, 0), l, h, c), c - Q(i - vec3i(0, 0, 1), l, h, c)); if (i.y == 0) { v.y = max(v.y, 0.0); } textureStore(vo, g, vec4f(clamp(v, vec3f(-40.0), vec3f(40.0)), 0.0)); }`,
};

export const tex3 = (R, w, h, d, { linear = true } = {}) => { const t = new THREE.Storage3DTexture(w, h, d); t.format = THREE.RGBAFormat; t.type = THREE.HalfFloatType; t.minFilter = t.magFilter = linear ? THREE.LinearFilter : THREE.NearestFilter; t.generateMipmaps = false; R.initTexture(t); return t; };
export const gpuOf = (R, t) => R.backend.get(t).texture;

export class Fluid {
  constructor(R, o) {
    const dev = this.dev = R.backend.device, [x, y, z] = this.n = o.n; this.R = R; this.tile = o.tile ?? o.n; this.h = o.h; this.iters = o.iters ?? 7; this.vel = tex3(R, x, y, z); this.sca = tex3(R, x, y, z); const mk = format => dev.createTexture({ size: [x, y, z], dimension: '3d', format, usage: GPUTextureUsage.STORAGE_BINDING | GPUTextureUsage.TEXTURE_BINDING | GPUTextureUsage.COPY_SRC | GPUTextureUsage.COPY_DST });
    const T = this.T = { v0: gpuOf(R, this.vel), s0: gpuOf(R, this.sca), v1: mk('rgba16float'), v2: mk('rgba16float'), s1: mk('rgba16float'), s2: mk('rgba16float'), cu: mk('rgba16float'), dv: mk('r32float'), pr: mk('r32float') }, V = Object.fromEntries(Object.entries(T).map(([k, t]) => [k, t.createView({ dimension: '3d' })])); this.V = V;
    this.ub = dev.createBuffer({ size: 128, usage: GPUBufferUsage.UNIFORM | GPUBufferUsage.COPY_DST }); this.ud = new Float32Array(32); const smp = dev.createSampler({ magFilter: 'linear', minFilter: 'linear' }), ub = { buffer: this.ub };
    const pass = (code, B, div = 1) => { const m = dev.createShaderModule({ code }); const p = dev.createComputePipeline({ layout: 'auto', compute: { module: m, entryPoint: 'main' } }); return { p, b: dev.createBindGroup({ layout: p.getBindGroupLayout(0), entries: B.map((r, binding) => ({ binding, resource: r })) }), w: [Math.ceil(x / div / 4), Math.ceil(y / 4), Math.ceil(z / 4)] }; };
    const ex = o.bind ?? [], ex2 = o.bind2 ?? []; this.P = [
      pass(SRC.advect(), [ub, smp, V.v0, V.s0, V.v1, V.s1]), pass(SRC.mac(o), [ub, smp, V.v0, V.s0, V.s1, V.s2, ...ex]), pass(SRC.curl(), [ub, V.v1, V.cu].map(q => q)), pass(SRC.force(o), [ub, V.v1, V.s2, V.cu, V.v2, ...ex2]), pass(SRC.div(o), [ub, V.v2, V.s2, V.dv])]; this.S = [0, 1].map(q => pass(SRC.sor(q), [ub, V.dv, V.pr], 2)); this.E = pass(SRC.proj(), [ub, V.v2, V.pr, V.v0]); this.fresh = true;
  }
  // 一步。enc:指令編碼器;p:各組參數(見 COMMON 的 U)
  step(enc, dt, p = {}) {
    const d = this.ud, { n, tile } = this; d.set([...n, dt, ...tile, this.h]); for (const [k, o] of [['a', 8], ['b', 12], ['c', 16], ['d', 20], ['e', 24], ['s', 28]]) if (p[k]) d.set(p[k], o); this.dev.queue.writeBuffer(this.ub, 0, d);
    if (this.fresh) { this.clear(enc); this.fresh = false; } const c = enc.beginComputePass(), run = q => { c.setPipeline(q.p); c.setBindGroup(0, q.b); c.dispatchWorkgroups(...q.w); }; for (const q of this.P) run(q); for (let i = 0; i < this.iters; i++) { run(this.S[0]); run(this.S[1]); } run(this.E); c.end(); enc.copyTextureToTexture({ texture: this.T.s2 }, { texture: this.T.s0 }, this.n);
  }
  // 清空。貼圖剛建好本來就是零,之後要重來才需要
  clear(enc) { if (this.fresh) return; const [x, y, z] = this.n, zero = (this.zero ??= this.dev.createBuffer({ size: Math.ceil(x * 8 / 256) * 256 * y * z, usage: GPUBufferUsage.COPY_SRC })), b = Math.ceil(x * 8 / 256) * 256; for (const k of ['v0', 's0']) enc.copyBufferToTexture({ buffer: zero, bytesPerRow: b, rowsPerImage: y }, { texture: this.T[k] }, this.n); const b4 = Math.ceil(x * 4 / 256) * 256; enc.copyBufferToTexture({ buffer: zero, bytesPerRow: b4, rowsPerImage: y }, { texture: this.T.pr }, this.n); }
}
