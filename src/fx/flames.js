// 火舌:四簇火在一塊格子裡即時模擬(不重播、不循環),每一處火拿其中一簇,轉個方向、放大縮小擺上去,沿視線一步步累加出有厚度的火。
// 顏色由溫度決定:根部與芯子亮黃近白,往外橘,尖端暗紅,再化成黑煙。
//   flames.list = [{ x, y, z, w, h, yaw, id, k, lx, lz }];  flames.update(dt);
import * as THREE from 'three/webgpu';
import { attribute, varying, texture, sampler, texture3D, uniform, vec4, wgslFn, positionGeometry, cameraViewMatrix, cameraProjectionMatrix, screenCoordinate } from 'three/tsl';
import { FT, uCamPos, uTime, wIGN } from '../core/frame.js';
import { wWorld } from '../core/pipeline.js';
import { K, wSurgeAt } from './state.js';
import { surgeArgs } from './sprites.js';
import { Fluid } from './fluid.js';

const CAP = 128, TX = 48, TY = 80;
// 每簇火的底:寬火堆、兩三堆併在一起、一長條、小火把。吹得一陣一陣的,火舌才會分開、斷開
const MASK = /* wgsl */`
fn mask(q: vec2f, k: f32, t: f32) -> f32 { var m = 0.0; if (k < 0.5) { m = smoothstep(0.31, 0.20, length(q)); } else if (k < 1.5) { m = max(smoothstep(0.17, 0.10, length(q - vec2f(0.15, 0.08))), max(smoothstep(0.19, 0.11, length(q + vec2f(0.14, 0.10))), smoothstep(0.12, 0.07, length(q - vec2f(-0.05, 0.22))))); } else if (k < 2.5) { m = smoothstep(0.40, 0.33, abs(q.x)) * smoothstep(0.15, 0.07, abs(q.y)); } else { m = smoothstep(0.17, 0.09, length(q)); }
  let f = vn(vec3f(q * 9.0 + k * 7.3, t * 1.5)) * 0.65 + vn(vec3f(q * 19.0 - k * 3.1, t * 3.1)) * 0.35; return m * smoothstep(0.36, 0.60, f); }`;
const HEAD = 'let id = floor(p / u.tile.xyz); let q2 = c.xz / u.tile.xz - 0.5; let m2 = mask(q2, id.x + id.z * 2.0, u.a.x);';
const SCALAR = /* wgsl */`${HEAD}
  let T = s.x; s.x = T - dt * (u.a.w * (0.30 + 1.1 * T * T)); s.y = s.y * exp(-dt * 1.1) + dt * 2.6 * smoothstep(0.05, 0.22, T) * smoothstep(0.50, 0.26, T);
  if (c.y < 4.0) { s.x = max(s.x, m2 * smoothstep(4.0, 1.5, c.y)); }
  let e = max(abs(q2.x), abs(q2.y)); s = s * smoothstep(0.50, 0.46, e) * smoothstep(1.0, 0.90, c.y / u.tile.y);`;
const FORCE = /* wgsl */`${HEAD}
  v.y += s.x * u.a.y * dt; let w1 = vn(c * 0.13 + id * 9.0 + vec3f(0.0, u.a.x * -1.3, 0.0)) - 0.5; let w2 = vn(c.zyx * 0.13 + id * 5.0 + vec3f(40.0, u.a.x * -1.3, 0.0)) - 0.5; v.x += w1 * 9.0 * dt; v.z += w2 * 9.0 * dt;
  if (c.y < 4.0) { v.y = max(v.y, m2 * 1.4); } v *= exp(-dt * 0.25);`;

// 溫度 → 光。芯子近白,外緣橘,尖端暗紅
export const wHeat = wgslFn(/* wgsl */`fn qHeat(t: f32) -> vec3f { let a = smoothstep(0.03, 0.30, t); let b = smoothstep(0.26, 0.58, t); let c = smoothstep(0.55, 0.95, t); return mix(mix(vec3f(0.55, 0.070, 0.006) * a, vec3f(1.0, 0.30, 0.040), b), vec3f(1.0, 0.66, 0.26), c) * (a * 0.35 + b * 1.35 + c * 3.4); }`);

const wFlame = wgslFn(/* wgsl */`
fn qFlame(F: texture_2d<f32>, vt: texture_3d<f32>, vs: sampler, nt: texture_3d<f32>, ns: sampler, dt: texture_depth_2d, px: vec2f, P: vec3f, cam: vec3f, inv: mat4x4f, A: vec4f, B: vec4f, C: vec4f, time: f32, g0: texture_2d<f32>, g1: texture_2d<f32>, g2: texture_2d<f32>, g3: texture_2d<f32>, gs: sampler, Z: vec4f) -> vec4f {
  let dir = normalize(P - cam); let dim = vec2f(textureDimensions(dt)); let z = textureLoad(dt, vec2i(px), 0); var tm = 1e5; if (z > 0.0) { tm = distance(qWorld(px / dim, z, inv), cam); }
  // 換到這簇火自己的座標:底面中心在原點,寬 A.w、高 B.x,往 C.zw 傾
  let c = cos(B.y); let s = sin(B.y); let o0 = cam - A.xyz; let o1 = vec3f(o0.x - C.z * o0.y, o0.y, o0.z - C.w * o0.y); let d1 = vec3f(dir.x - C.z * dir.y, dir.y, dir.z - C.w * dir.y); let o = vec3f(c * o1.x - s * o1.z, o1.y, s * o1.x + c * o1.z) / vec3f(A.w, B.x, A.w); let d = vec3f(c * d1.x - s * d1.z, d1.y, s * d1.x + c * d1.z) / vec3f(A.w, B.x, A.w);
  let iv = 1.0 / select(d, vec3f(1e-6), abs(d) < vec3f(1e-6)); let a = (vec3f(-0.5, 0.0, -0.5) - o) * iv; let b = (vec3f(0.5, 1.0, 0.5) - o) * iv; let lo = min(a, b); let hi = max(a, b); let t0 = max(max(lo.x, max(lo.y, lo.z)), 0.25); let t1 = min(min(hi.x, min(hi.y, hi.z)), tm); if (t1 <= t0) { discard; }
  let id = floor(C.x + 0.5); let tile = vec3f(id % 2.0, 0.0, floor(id / 2.0)) * vec3f(0.5, 1.0, 0.5); let n = i32(clamp((t1 - t0) / A.w * 26.0, 5.0, 26.0)); let ds = (t1 - t0) / f32(n); let j = qIGN(px, textureLoad(F, vec2i(2, 0), 0).w); var L = vec3f(0.0); var T = 1.0; var far = 0.0; var wt = 0.0; let gain = textureLoad(F, vec2i(${K.GLOW}, 0), 0).w;
  for (var i = 0; i < n; i++) {
    let t = t0 + ds * (f32(i) + j); let q = o + d * t; let wp = cam + dir * t; let w = textureSampleLevel(nt, ns, vec3f(wp.x, wp.y - time * 2.2, wp.z) * 0.42 / max(A.w * 0.38, 0.5) + B.z, 0.0).rg - 0.5; let e = vec3f(clamp(q.x + 0.5 + w.x * 0.050, 0.012, 0.988) * 0.5, clamp(q.y + w.y * 0.030, 0.008, 0.99), clamp(q.z + 0.5 - w.y * 0.050, 0.012, 0.988) * 0.5) + tile;
    let v = textureSampleLevel(vt, vs, e, 0.0); let h = clamp(v.x * (1.0 + 0.55 * w.x), 0.0, 1.0) * smoothstep(0.005, 0.085, q.y + w.x * 0.10 - dot(q.xz, q.xz) * 0.10); if (h + v.y < 0.02) { continue; } let k = ds / A.w; let sm = 1.0 - exp(-(v.y * 2.6 + h * 1.5) * k); L += T * qHeat(h) * k; T *= 1.0 - sm; wt += h * k; far += t * h * k; if (T < 0.05) { break; }
  }
  let dd = select(t0, far / max(wt, 1e-4), wt > 1e-4); let gd = qSurgeAt(F, g0, g1, g2, g3, gs, px / dim, dd, Z); let near = smoothstep(0.3, 1.6, dd); let al = (1.0 - T) * 0.85 * near * C.y; return vec4f((L * (C.y * 92.0 * gain) * near + vec3f(0.006, 0.0052, 0.0045) * al) * gd.a + gd.rgb * al, al);
}`, [wWorld, wIGN, wHeat, wSurgeAt]);

export class Flames {
  // noise:128³ 的雜訊貼圖(surge 載的那張),拿來補格子以下的細碎
  constructor(S, noise) {
    const R = S.renderer; this.S = S; this.list = []; this.t = 0; this.f = new Fluid(R, { n: [TX * 2, TY, TX * 2], tile: [TX, TY, TX], h: 0.052, iters: 6, extra: MASK, extra2: MASK, scalar: SCALAR, force: FORCE, expand: '0.055 * smoothstep(0.35, 0.95, s.x)' });
    const g = this.g = new THREE.InstancedBufferGeometry(), b = new THREE.BoxGeometry(1, 1, 1); g.setAttribute('position', b.attributes.position); g.setIndex(b.index); this.at = {}; for (const k of ['A', 'B', 'C']) { const a = this.at[k] = new THREE.InstancedBufferAttribute(new Float32Array(CAP * 4), 4); a.setUsage(THREE.DynamicDrawUsage); g.setAttribute('i' + k, a); } g.instanceCount = 0;   // A:[底面中心, 寬] B:[高, 轉角, 雜訊位移, 0] C:[哪一簇, 強度, 傾斜 x, 傾斜 z]
    const at = k => attribute('i' + k, 'vec4'), A = at('A'), B = at('B'), C = at('C'), m = new THREE.NodeMaterial(); m.name = 'flames'; m.lights = m.fog = false; m.transparent = true; m.depthTest = m.depthWrite = false; m.side = THREE.BackSide;   // 只畫背面:鏡頭鑽進火裡也還看得到
    const W = wgslFn(/* wgsl */`fn qBoxP(p: vec3f, A: vec4f, B: vec4f, C: vec4f) -> vec3f { let q = vec3f(p.x * A.w, (p.y + 0.5) * B.x, p.z * A.w); let c = cos(B.y); let s = sin(B.y); return A.xyz + vec3f(c * q.x + s * q.z + C.z * q.y, q.y, -s * q.x + c * q.z + C.w * q.y); }`)({ p: positionGeometry, A, B, C }), P = varying(W); m.vertexNode = cameraProjectionMatrix.mul(cameraViewMatrix).mul(vec4(W, 1)); const vt = texture3D(this.f.sca), nt = texture3D(noise), U = S.pipe.u;
    m.fragmentNode = wFlame({ F: FT, vt, vs: sampler(vt), nt, ns: sampler(nt), dt: texture(S.pipe.depth), px: screenCoordinate.xy, P, cam: uCamPos, inv: U.inv, A: varying(A), B: varying(B), C: varying(C), time: uTime, ...surgeArgs() }); m.blending = THREE.CustomBlending; m.blendSrc = THREE.OneFactor; m.blendDst = THREE.OneMinusSrcAlphaFactor;
    const o = this.o = new THREE.Mesh(g, m); o.frustumCulled = false; o.renderOrder = 4; o.visible = false; S.overlay.add(o);
  }
  update(dt) {
    const L = this.list, n = Math.min(CAP, L.length), c = this.S.camera.position; this.o.visible = n > 0; this.g.instanceCount = n; if (!n) return; if (L.length > 1) { for (const f of L) f.d = (f.x - c.x) ** 2 + (f.y + f.h * 0.5 - c.y) ** 2 + (f.z - c.z) ** 2; L.sort((a, b) => b.d - a.d); }
    const { A, B, C } = this.at; for (let i = 0; i < n; i++) { const f = L[L.length - n + i], j = i * 4; A.array.set([f.x, f.y, f.z, f.w], j); B.array.set([f.h, f.yaw, f.id * 0.37 + f.yaw, 0], j); C.array.set([f.id, f.k, f.lx, f.lz], j); } for (const a of [A, B, C]) { a.clearUpdateRanges(); a.addUpdateRange(0, n * 4); a.needsUpdate = true; }
    if (dt <= 0) return; dt = Math.min(dt, 1 / 40); this.t += dt; const dev = this.f.dev, e = dev.createCommandEncoder(); this.f.step(e, dt, { a: [this.t, 17, 13, 1.35], b: [0, 0, 0, 0.09] }); dev.queue.submit([e.finish()]);
  }
}
