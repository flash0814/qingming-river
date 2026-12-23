// 每幀共用的常數。著色器用一張小貼圖讀(FT),TSL 節點用 uniform 讀。
import * as THREE from 'three/webgpu';
import { uniform, texture, wgslFn } from 'three/tsl';

export const N = 512;
const data = new Float32Array(N * 4);
const tex = new THREE.DataTexture(data, N, 1, THREE.RGBAFormat, THREE.FloatType);
tex.minFilter = tex.magFilter = THREE.NearestFilter;
tex.generateMipmaps = false;

// 欄位索引(也寫在 WGSL 的 K_* 裡)
export const SLOT = { SUN: 0, SUNCOL: 1, CAM: 2, SH: 3, BOUNCE: 12, CASC: 13, LX: 17, LY: 18, LZ: 19, FOG: 20, WIND: 21, RES: 22, MISC: 23, NIGHT: 24, FOGCOL: 25, BOATN: 31, BOAT: 32 };   // BOAT 起每船兩格:[x, z, 朝向 x, 朝向 z]、[半長, 半寬, 速度, 相位]

export const frame = {
  data, tex,
  time: 0, dt: 1 / 60, index: 0,
  sunDir: new THREE.Vector3(0.5, 0.6, 0.6).normalize(),
  camPos: new THREE.Vector3(),
  set(slot, x, y, z, w) { const i = slot * 4; data[i] = x; data[i + 1] = y; data[i + 2] = z; if (w !== undefined) data[i + 3] = w; },
  setMat(slot, m) { data.set(m.elements, slot * 4); },
  commit() { tex.needsUpdate = true; },
};

export const FT = texture(tex);
export const uTime = uniform(0);
export const uFrame = uniform(0);
export const uCamPos = uniform(new THREE.Vector3());
export const uVP = uniform(new THREE.Matrix4());      // 未抖動的本幀 view-projection
export const uPrevVP = uniform(new THREE.Matrix4());  // 上一幀的
export const uWind = uniform(new THREE.Vector4(1, 0, 0.5, 0)); // 方向 xz、強度、相位
export const uNight = uniform(0);

// 共用的 WGSL 小函式
export const wCommon = wgslFn(/* wgsl */`
fn qHash21(p: vec2f) -> f32 {
  var p3 = fract(vec3f(p.xyx) * 0.1031);
  p3 += dot(p3, p3.yzx + 33.33);
  return fract((p3.x + p3.y) * p3.z);
}`);
export const wIGN = wgslFn(/* wgsl */`
fn qIGN(p: vec2f, f: f32) -> f32 {
  let q = p + 5.588238 * vec2f(f % 64.0);
  return fract(52.9829189 * fract(dot(q, vec2f(0.06711056, 0.00583715))));
}`);
export const wHash3 = wgslFn(/* wgsl */`
fn qHash33(p: vec3f) -> vec3f {
  var p3 = fract(p * vec3f(0.1031, 0.1030, 0.0973));
  p3 += dot(p3, p3.yxz + 33.33);
  return fract((p3.xxy + p3.yxx) * p3.zyx);
}`);
export const wNoise2 = wgslFn(/* wgsl */`
fn qNoise2(p: vec2f) -> f32 {
  let i = floor(p); let f = fract(p); let u = f * f * f * (f * (f * 6.0 - 15.0) + 10.0);
  let a = qHash21(i); let b = qHash21(i + vec2f(1.0, 0.0)); let c = qHash21(i + vec2f(0.0, 1.0)); let d = qHash21(i + vec2f(1.0, 1.0));
  return mix(mix(a, b, u.x), mix(c, d, u.x), u.y);
}`, [wCommon]);
export const wFbm2 = wgslFn(/* wgsl */`
fn qFbm2(p0: vec2f, oct: i32) -> f32 {
  var p = p0; var a = 0.5; var s = 0.0; var n = 0.0;
  for (var i = 0; i < oct; i++) { s += a * qNoise2(p); n += a; p = mat2x2f(1.6, 1.2, -1.2, 1.6) * p + 17.3; a *= 0.5; }
  return s / n;
}`, [wNoise2]);
// 塵埃遮日時的天色:k 0~1,轉成濁黃的灰。k 放在 SLOT.NIGHT 的第三個數(見 daylight.js 的 veil)
export const wPall = wgslFn(/* wgsl */`fn qPall(c: vec3f, k: f32) -> vec3f { return mix(c, dot(c, vec3f(0.3, 0.5, 0.2)) * vec3f(0.80, 0.55, 0.30), min(k * 1.05, 0.95)); }`);
export const wNoise3 = wgslFn(/* wgsl */`
fn qNoise3(p: vec3f) -> f32 {
  let i = floor(p); let f = fract(p); let u = f * f * (3.0 - 2.0 * f);
  let n = i.xy + i.z * vec2f(37.0, 17.0);
  let a = mix(mix(qHash21(n), qHash21(n + vec2f(1.0, 0.0)), u.x), mix(qHash21(n + vec2f(0.0, 1.0)), qHash21(n + vec2f(1.0, 1.0)), u.x), u.y);
  let m = n + vec2f(37.0, 17.0);
  let b = mix(mix(qHash21(m), qHash21(m + vec2f(1.0, 0.0)), u.x), mix(qHash21(m + vec2f(0.0, 1.0)), qHash21(m + vec2f(1.0, 1.0)), u.x), u.y);
  return mix(a, b, u.z);
}`, [wCommon]);
