// 光照。所有不透明材質都經過 lit():直射光、環境光分開輸出,後製才能只對環境光加遮蔽。
// 輸出四張:0 直射 + 自發光、1 法線與粗糙度、2 速度、3 環境光。
import * as THREE from 'three/webgpu';
import { Fn, vec2, vec3, vec4, float, texture, sampler, texture3D, wgslFn, varying, outputStruct, screenCoordinate, cameraProjectionMatrix, cameraViewMatrix, uniform, frontFacing, mat4 } from 'three/tsl';
import { FT, uVP, uPrevVP, uCamPos, uNight, uTime } from './frame.js';
import { shadowAt } from './shadow.js';
import { wFxLit, wBurn, boltNodes } from '../fx/state.js';

export const env = {
  shadow: null,          // SunShadow
  sky: null,             // 天空表貼圖
  vis: null,             // 天光可見度體積(3D 貼圖,rgb = 方向 ×0.5+0.5,a = 平均可見度)
  visMin: uniform(new THREE.Vector3(-320, -2, -240)),
  visSize: uniform(new THREE.Vector3(640, 48, 400)),
  visOn: uniform(0),
};

const wSkyUV = wgslFn(/* wgsl */`
fn qSkyUV(d: vec3f) -> vec2f {
  let el = asin(clamp(d.y, -1.0, 1.0)) / 1.5707963;
  return vec2f(fract(atan2(d.z, d.x) / 6.2831853 + 1.0), sign(el) * sqrt(abs(el)) * 0.5 + 0.5);
}`);
export const wSkyRad = wgslFn(/* wgsl */`
fn qSkyRad(sky: texture_2d<f32>, ss: sampler, d: vec3f) -> vec3f { return textureSampleLevel(sky, ss, qSkyUV(d), 0.0).rgb; }`, [wSkyUV]);

export const wIrr = wgslFn(/* wgsl */`
fn qIrr(F: texture_2d<f32>, n: vec3f) -> vec3f {
  let c0 = textureLoad(F, vec2i(3,0), 0).rgb; let c1 = textureLoad(F, vec2i(4,0), 0).rgb; let c2 = textureLoad(F, vec2i(5,0), 0).rgb;
  let c3 = textureLoad(F, vec2i(6,0), 0).rgb; let c4 = textureLoad(F, vec2i(7,0), 0).rgb; let c5 = textureLoad(F, vec2i(8,0), 0).rgb;
  let c6 = textureLoad(F, vec2i(9,0), 0).rgb; let c7 = textureLoad(F, vec2i(10,0), 0).rgb; let c8 = textureLoad(F, vec2i(11,0), 0).rgb;
  let e = c0 * 0.282095 + 0.488603 * (c1 * n.y + c2 * n.z + c3 * n.x)
    + 1.092548 * (c4 * n.x * n.y + c5 * n.y * n.z + c7 * n.x * n.z) + c6 * 0.315392 * (3.0 * n.z * n.z - 1.0) + c8 * 0.546274 * (n.x * n.x - n.y * n.y);
  return max(e, vec3f(0.0));
}`);

const wDirect = wgslFn(/* wgsl */`
fn qDirect(F: texture_2d<f32>, albedo: vec3f, rough: f32, metal: f32, n: vec3f, v: vec3f, trans: f32, sh: f32) -> vec3f {
  let L = textureLoad(F, vec2i(0,0), 0).xyz; let E = textureLoad(F, vec2i(1,0), 0).rgb;
  let nl = dot(n, L); let nv = max(dot(n, v), 0.02); let h = normalize(L + v);
  let nh = clamp(dot(n, h), 0.0, 1.0); let vh = clamp(dot(v, h), 0.0, 1.0); let l = clamp(nl, 0.0, 1.0);
  let a = max(rough * rough, 0.0025); let a2 = a * a;
  let d = a2 / (3.14159 * pow(nh * nh * (a2 - 1.0) + 1.0, 2.0) + 1e-6);
  let vis = 0.5 / max(mix(2.0 * l * nv, l + nv, a), 0.02);
  let f0 = mix(vec3f(0.04), albedo, metal); let f90 = max(vec3f(clamp(1.25 * (1.0 - rough) + 0.05, 0.0, 1.0)), f0); let fr = f0 + (f90 - f0) * pow(1.0 - vh, 5.0);   // 越粗的面掠射反光越弱,逆光的土路才不會白得像積雪
  // 粗糙漫射(布、土、木)比蘭伯特平一點
  let fd = 1.0 + 0.5 * rough * pow(1.0 - l, 5.0) + 0.35 * rough * pow(1.0 - nv, 5.0) - 0.12 * rough;
  let dif = albedo * (1.0 - metal) * 0.3183099 * fd;
  let back = trans * albedo * 0.3183099 * (clamp(-nl * 0.85 + 0.15, 0.0, 1.0) + 0.5 * pow(clamp(dot(-v, L), 0.0, 1.0), 6.0));
  // 皮膚(trans 0.225):明暗交界往暗面透一點紅
  var dl = vec3f(l); if (trans > 0.221 && trans < 0.229) { let w = vec3f(0.38, 0.16, 0.09); dl = pow(clamp((vec3f(nl) + w) / (1.0 + w), vec3f(0.0), vec3f(1.0)), 1.0 + w); }
  return E * sh * (dif * dl + fr * d * vis * l + back);
}`);

const wAmbient = wgslFn(/* wgsl */`
fn qAmbient(F: texture_2d<f32>, sky: texture_2d<f32>, ss: sampler, albedo: vec3f, rough: f32, metal: f32, n: vec3f, v: vec3f, ao: f32, vis: vec4f, trans: f32) -> vec3f {
  let bounce = textureLoad(F, vec2i(12,0), 0);
  // vis.xyz:平均未遮方向(長度表示集中度),vis.w:可見度
  let nb = normalize(mix(n, normalize(vis.xyz + n * 0.001), clamp((1.0 - vis.w) * 0.7, 0.0, 0.7)));
  var irr = qIrr(F, nb) * vis.w;
  irr += bounce.rgb * (0.5 - 0.5 * n.y) * (0.35 + 0.65 * vis.w);
  irr += bounce.rgb * (1.0 - vis.w) * 0.22;
  if (trans > 0.0) { irr = mix(irr, (irr + qIrr(F, -n) * vis.w) * 0.8, trans * 0.6); }
  let nv = max(dot(n, v), 0.02);
  let r = reflect(-v, n); let f0 = mix(vec3f(0.04), albedo, metal);
  let fr = f0 + (max(vec3f(0.7 * (1.0 - rough)), f0) - f0) * pow(1.0 - nv, 5.0);
  let spS = qSkyRad(sky, ss, normalize(vec3f(r.x, abs(r.y) * 0.98 + 0.02, r.z)));
  let up = smoothstep(-0.25, 0.25, r.y);
  let spec = mix(mix(bounce.rgb * 0.5, spS, up), irr, rough * rough);
  let so = clamp(pow(nv + vis.w * ao, exp2(-16.0 * rough - 1.0)) - 1.0 + vis.w * ao, 0.0, 1.0);
  return irr * albedo * (1.0 - metal) * ao * bounce.w + spec * fr * so * bounce.w;
}`, [wIrr, wSkyRad]);

const wVis = wgslFn(/* wgsl */`
fn qVis(t: texture_3d<f32>, s: sampler, p: vec3f, n: vec3f, mn: vec3f, sz: vec3f, on: f32) -> vec4f {
  if (on < 0.5) { return vec4f(0.0, 1.0, 0.0, 1.0); }
  let q = (p + n * 0.75 - mn) / sz;
  let o = textureSampleLevel(t, s, clamp(q, vec3f(0.001), vec3f(0.999)), 0.0);
  let d = o.xyz * 2.0 - 1.0;
  // 以方向可見度估計沿法線半球的可見比例
  let vis = clamp(o.w * (1.0 + 1.1 * dot(d, n)), 0.0, 1.0);
  let e = max(max(abs(q.x - 0.5), abs(q.y - 0.5)), abs(q.z - 0.5));
  return mix(vec4f(d, vis), vec4f(0.0, 1.0, 0.0, 1.0), smoothstep(0.46, 0.5, e));
}`);

const oct = wgslFn(/* wgsl */`
fn qOct(n: vec3f) -> vec2f {
  let p = n.xy / (abs(n.x) + abs(n.y) + abs(n.z));
  return select((1.0 - abs(p.yx)) * select(vec2f(-1.0), vec2f(1.0), p >= vec2f(0.0)), p, n.z >= 0.0) * 0.5 + 0.5;
}`);

export const oct4 = (n, r) => vec4(oct(n), r, 1);
export const clipOf = wp => cameraProjectionMatrix.mul(cameraViewMatrix).mul(vec4(wp, 1));

const _dummy3d = (() => { const t = new THREE.Data3DTexture(new Uint8Array([128, 255, 128, 255]), 1, 1, 1); t.format = THREE.RGBAFormat; t.type = THREE.UnsignedByteType; t.minFilter = t.magFilter = THREE.LinearFilter; t.needsUpdate = true; return t; })();
export const visTex = texture3D(_dummy3d);
const _dark3d = (() => { const t = new THREE.Data3DTexture(new Uint8Array(4), 1, 1, 1); t.format = THREE.RGBAFormat; t.type = THREE.UnsignedByteType; t.minFilter = t.magFilter = THREE.LinearFilter; t.needsUpdate = true; return t; })();
export const lampTex = texture3D(_dark3d);
// 燒過的痕跡(fx/blaze.js):半公尺一格(場面大就放大),r 焦的程度、g 還紅著的程度。平常是空的。charU.org 的 w 是一格幾公尺
export const charTex = texture3D((() => { const t = new THREE.Data3DTexture(new Uint8Array(224 * 44 * 224 * 2), 224, 44, 224); t.format = THREE.RGFormat; t.type = THREE.UnsignedByteType; t.minFilter = t.magFilter = THREE.LinearFilter; t.unpackAlignment = 1; t.needsUpdate = true; return t; })()), charU = { org: uniform(new THREE.Vector4()), size: uniform(new THREE.Vector4(1, 1, 1, 0)) };
// 焦痕圖(fx/scar.js):整張地圖一張,0.4 公尺一格。scarU:[有沒有, 現在第幾秒, 0, 0]
export const scarTex = texture((() => { const t = new THREE.StorageTexture(1600, 1000); t.format = THREE.RGBAFormat; t.type = THREE.HalfFloatType; t.minFilter = t.magFilter = THREE.LinearFilter; t.generateMipmaps = false; return t; })()), scarU = uniform(new THREE.Vector4());
// 濃煙的影子:從這一點朝太陽走,進到煙的範圍時,前面還有多少煙擋著(fx/plume.js 每一步算好存成體積)
export const plumeTex = texture3D(_dummy3d), plumeU = { org: uniform(new THREE.Vector4()), size: uniform(new THREE.Vector4(1, 1, 1, 0)) };
const wPlumeSun = wgslFn(/* wgsl */`
fn qPlumeSun(t: texture_3d<f32>, s: sampler, P: vec3f, F: texture_2d<f32>, O: vec4f, D: vec4f) -> f32 {
  if (D.w < 0.01) { return 1.0; } let L = textureLoad(F, vec2i(0, 0), 0).xyz; let q = P - O.xyz; let iv = 1.0 / select(L, vec3f(1e-5), abs(L) < vec3f(1e-5)); let a = -q * iv; let b = (D.xyz - q) * iv; let lo = min(a, b); let hi = max(a, b); let t0 = max(max(lo.x, max(lo.y, lo.z)), 0.0); let t1 = min(hi.x, min(hi.y, hi.z)); if (t1 <= t0) { return 1.0; }
  return mix(1.0, textureSampleLevel(t, s, (q + L * (t0 + 0.9)) / D.xyz, 0.0).x, D.w);
}`);
const wLamp = wgslFn(/* wgsl */`
fn qLamp(t: texture_3d<f32>, s: sampler, p: vec3f, n: vec3f, mn: vec3f, sz: vec3f, k: f32, tm: f32) -> vec3f {
  if (k < 0.01) { return vec3f(0.0); }
  let e = textureSampleLevel(t, s, (p + n * 0.8 - mn) / sz, 0.0).rgb; return e * k * (0.94 + 0.06 * sin(tm * 9.0 + p.x * 1.7) * sin(tm * 5.3 + p.z));
}`);

export const velocityOf = (wp, prev) => {
  const a = varying(uVP.mul(vec4(wp, 1))), b = varying(uPrevVP.mul(vec4(prev, 1)));
  return a.xy.div(a.w).sub(b.xy.div(b.w));
};

// 把一段計算的四個 vec4 結果接到四張輸出。
export const mrtOut = f => { const R = Fn(() => mat4(...f()))().toVar(); return outputStruct(R.element(0), R.element(1), R.element(2), R.element(3)); };

// 組成 MRT 輸出。wp:頂點階段的世界座標節點;其餘在片段階段求值
export function lit({ wp, prev = null, albedo, rough = float(0.8), metal = float(0), normal, ao = float(1), trans = float(0), emissive = null, shadowQ = 1, vis = null, flip = false, burn = true }) {
  const P = varying(wp), px = screenCoordinate.xy;
  return mrtOut(() => {
    const V = uCamPos.sub(P).normalize().toVar();
    let nn = normal; if (flip) nn = nn.mul(float(frontFacing).mul(2).sub(1));
    const N = nn.normalize().toVar();
    const bn = burn ? wBurn({ F: FT, P, A0: vec3(albedo), R: float(rough).clamp(0.04, 1), ct: charTex, cs: sampler(charTex), O: charU.org, D: charU.size, sc: scarTex, ss: sampler(scarTex), W: scarU }).toVar() : null;   // 燒焦、餘燼
    const A = (burn ? bn.element(0).xyz : vec3(albedo)).toVar(), R = (burn ? bn.element(0).w : float(rough).clamp(0.04, 1)).toVar(), M = float(metal).toVar(), T = float(trans).toVar(), O = float(ao).toVar();
    const sh = shadowAt(env.shadow, P, N, px, shadowQ).mul(wPlumeSun({ t: plumeTex, s: sampler(plumeTex), P, F: FT, O: plumeU.org, D: plumeU.size })).toVar();
    const vs = (vis ?? wVis({ t: visTex, s: sampler(visTex), p: P, n: N, mn: env.visMin, sz: env.visSize, on: env.visOn })).toVar();
    let d = wDirect({ F: FT, albedo: A, rough: R, metal: M, n: N, v: V, trans: T, sh });
    d = d.add(A.mul(float(1).sub(M)).mul(wLamp({ t: lampTex, s: sampler(lampTex), p: P, n: N, mn: env.visMin, sz: env.visSize, k: uNight, tm: uTime })).mul(0.55));   // 入夜的燈火
    const bo = boltNodes(); d = d.add(wFxLit({ F: FT, sm: bo.sm, sc: bo.sc, P, n: N, v: V, A, R, M, T, px }));   // 火光、隕石的強光
    if (burn) d = d.add(bn.element(1).xyz);
    if (emissive) d = d.add(emissive);
    const a = wAmbient({ F: FT, sky: texture(env.sky), ss: sampler(env.sky), albedo: A, rough: R, metal: M, n: N, v: V, ao: O, vis: vs, trans: T });
    const vel = velocityOf(wp, prev ?? wp);
    return [vec4(d, 1), vec4(oct(N), R, 1), vec4(vel, 0, 1), vec4(a, 1)];
  });
}
