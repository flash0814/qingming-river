// 大量骨架角色(人與獸)。動作在 GPU 上算:每隻每骨一個世界矩陣,各種細度的網格與手上的道具都讀同一份。
// 資料格式見 pipeline/blender/qmskin.py。
import * as THREE from 'three/webgpu';
import { attribute, storage, instanceIndex, varying, vec3, vec4, float, int, texture, sampler, wgslFn, positionGeometry, normalGeometry, uint, uniform, select } from 'three/tsl';
import { lit, clipOf } from '../core/shade.js';
import { depthMaterial } from '../core/shadow.js';
import { mats, wLayerC, wLayerN, wBump, LAYER } from '../core/materials.js';
import { wFbm2, wNoise2, uCamPos } from '../core/frame.js';

export async function loadSkin(url) {
  const [h, buf] = await Promise.all([fetch(url + '.json').then(r => r.json()), fetch(url + '.bin').then(r => r.arrayBuffer())]);
  const nb = h.bones.length, half = new Uint16Array(buf, h.anim, h.frames * nb * 8), anim = globalThis.Float16Array ? Float32Array.from(new Float16Array(buf, h.anim, half.length)) : Float32Array.from(half, THREE.DataUtils.fromHalfFloat);
  const F16 = globalThis.Float16Array, variants = {};
  for (const m of h.meshes) {
    const n = m.verts, g = new THREE.BufferGeometry(), P = new Float32Array(n * 3), q = new Uint16Array(buf, m.pos, n * 4); for (let i = 0; i < n; i++) for (let k = 0; k < 3; k++) P[i * 3 + k] = m.lo[k] + q[i * 4 + k] / 65535 * m.sc[k];
    const uvh = new Uint16Array(buf, m.uv, n * 2), N = new Int8Array(buf, m.nrm, n * 4), R = new Uint8Array(n * 4); for (let i = 0; i < n; i++) R[i * 4] = N[i * 4 + 3];
    g.setAttribute('position', new THREE.BufferAttribute(P, 3)); g.setAttribute('normal', new THREE.BufferAttribute(N, 4, true)); g.setAttribute('uv', new THREE.BufferAttribute(F16 ? new F16(buf, m.uv, n * 2) : Float32Array.from(uvh, THREE.DataUtils.fromHalfFloat), 2));
    g.setAttribute('color', new THREE.BufferAttribute(new Uint8Array(buf, m.color, n * 4), 4, true)); g.setAttribute('region', new THREE.BufferAttribute(R, 4, true)); g.setAttribute('joints', new THREE.BufferAttribute(new Uint8Array(buf, m.joints, n * 4), 4, true)); g.setAttribute('weights', new THREE.BufferAttribute(new Uint8Array(buf, m.weights, n * 4), 4, true));
    { const hb = h.bones.find(b => b.name === 'head'), hy = hb ? hb.bind[13] : 9, U = g.attributes.uv.array, E = []; for (let i = 0; i < n; i++) if (R[i * 4] === 7 && P[i * 3 + 1] > hy + 0.02) E.push(i); if (E.length > 6) for (const sg of [1, -1]) { const L = E.filter(i => P[i * 3] * sg > 0); if (!L.length) continue; const lo = [9, 9, 9], hi = [-9, -9, -9]; for (const i of L) for (let k = 0; k < 3; k++) { lo[k] = Math.min(lo[k], P[i * 3 + k]); hi[k] = Math.max(hi[k], P[i * 3 + k]); } const cx = (lo[0] + hi[0]) / 2, cy = (lo[1] + hi[1]) / 2, r = Math.max(hi[0] - lo[0], hi[1] - lo[1]) / 2; for (const i of L) { U[i * 2] = 20 + (P[i * 3] - cx) / r; U[i * 2 + 1] = 20 + (P[i * 3 + 1] - cy) / r; } } }
    g.setIndex(new THREE.BufferAttribute(m.i32 ? new Uint32Array(buf, m.index, m.tris * 3) : new Uint16Array(buf, m.index, m.tris * 3), 1)); (variants[m.variant] ??= [])[m.lod] = g;
  }
  return { name: h.name, bones: h.bones.map(b => ({ ...b, bind: new THREE.Matrix4().fromArray(b.bind) })), boneIndex: Object.fromEntries(h.bones.map((b, i) => [b.name, i])), nb, anim, frames: h.frames, clips: Object.fromEntries(h.clips.map(c => [c.name, c])), variants, meta: h.meta ?? {} };
}

// 給 GPU 的動作:位移換成關節位置(尾端附上各骨的綁定位置)。兩格或兩個動作之間內插關節位置,手腳才不會被拉長
function jointAnim(m) {
  const { anim: A, nb, frames } = m, o = new Float32Array(A.length + nb * 4), J = m.bones.map(b => [12, 13, 14].map(k => b.bind.elements[k])); o.set(A); m.joint = J;
  for (let i = 0; i < frames * nb; i++) { const k = i * 8, n = Math.hypot(A[k], A[k + 1], A[k + 2], A[k + 3]) || 1, x = A[k] / n, y = A[k + 1] / n, z = A[k + 2] / n, w = A[k + 3] / n, [a, b, c] = J[i % nb], p = y * c - z * b + w * a, q = z * a - x * c + w * b, r = x * b - y * a + w * c; o[k + 4] += a + 2 * (y * r - z * q); o[k + 5] += b + 2 * (z * p - x * r); o[k + 6] += c + 2 * (x * q - y * p); }
  J.forEach((v, i) => o.set(v, A.length + i * 4)); return o;
}
const wPose = wgslFn(/* wgsl */`
fn qPose(id: u32, S: ptr<storage, array<vec4<f32>>, read>, A: ptr<storage, array<vec4<f32>>, read>, O: ptr<storage, array<vec4<f32>>, read_write>, V: ptr<storage, array<vec4<f32>>, read_write>, nb: u32, nj: u32) -> void {
  let i = id / nb; let b = id % nb; let s = i * 4u; let s0 = (*S)[s]; let s1 = (*S)[s + 1u]; let s2 = (*S)[s + 2u]; let s3 = (*S)[s + 3u]; let o = id * 3u;
  if (s2.w <= 0.0) { return; }
  let a0 = (u32(s1.x) * nb + b) * 2u; let a1 = (u32(s1.y) * nb + b) * 2u; let qa0 = (*A)[a0]; let qa1 = (*A)[a1];
  var q = mix(qa0, qa1 * select(-1.0, 1.0, dot(qa0, qa1) >= 0.0), s1.z); var t = mix((*A)[a0 + 1u].xyz, (*A)[a1 + 1u].xyz, s1.z); q = normalize(q);
  if (s1.w > 0.001) {
    let b0 = (u32(s2.x) * nb + b) * 2u; let b1 = (u32(s2.y) * nb + b) * 2u; let qb0 = (*A)[b0]; let qb1 = (*A)[b1];
    let qb = normalize(mix(qb0, qb1 * select(-1.0, 1.0, dot(qb0, qb1) >= 0.0), s2.z)); let tb = mix((*A)[b0 + 1u].xyz, (*A)[b1 + 1u].xyz, s2.z);
    q = normalize(mix(q, qb * select(-1.0, 1.0, dot(q, qb) >= 0.0), s1.w)); t = mix(t, tb, s1.w);
  }
  let bj = (*A)[nj + b].xyz; t -= bj + 2.0 * cross(q.xyz, cross(q.xyz, bj) + q.w * bj);
  let x = q.x; let y = q.y; let z = q.z; let w = q.w;
  let r0 = vec3f(1.0 - 2.0 * (y * y + z * z), 2.0 * (x * y - w * z), 2.0 * (x * z + w * y)); let r1 = vec3f(2.0 * (x * y + w * z), 1.0 - 2.0 * (x * x + z * z), 2.0 * (y * z - w * x)); let r2 = vec3f(2.0 * (x * z - w * y), 2.0 * (y * z + w * x), 1.0 - 2.0 * (x * x + y * y));
  // 根:偏航、俯仰、側傾、縮放
  let cy = cos(s0.w); let sy = sin(s0.w); let cp = cos(s3.x); let sp = sin(s3.x); let cr = cos(s3.y); let sr = sin(s3.y); let k = s2.w;
  let R0 = vec3f(cy * cr + sy * sp * sr, -cy * sr + sy * sp * cr, sy * cp) * k; let R1 = vec3f(cp * sr, cp * cr, -sp) * k; let R2 = vec3f(-sy * cr + cy * sp * sr, sy * sr + cy * sp * cr, cy * cp) * k;
  let c0 = vec3f(r0.x, r1.x, r2.x); let c1 = vec3f(r0.y, r1.y, r2.y); let c2 = vec3f(r0.z, r1.z, r2.z);
  let m0 = vec4f(dot(R0, c0), dot(R0, c1), dot(R0, c2), dot(R0, t) + s0.x); let m1 = vec4f(dot(R1, c0), dot(R1, c1), dot(R1, c2), dot(R1, t) + s0.y); let m2 = vec4f(dot(R2, c0), dot(R2, c1), dot(R2, c2), dot(R2, t) + s0.z);
  if (s3.w > 0.5) { (*V)[o] = m0; (*V)[o + 1u] = m1; (*V)[o + 2u] = m2; } else { (*V)[o] = (*O)[o]; (*V)[o + 1u] = (*O)[o + 1u]; (*V)[o + 2u] = (*O)[o + 2u]; }
  (*O)[o] = m0; (*O)[o + 1u] = m1; (*O)[o + 2u] = m2;
}`);
const wSkin = wgslFn(/* wgsl */`
fn qSkin(M: ptr<storage, array<vec4<f32>>, read>, base: u32, j: vec4f, w: vec4f, p: vec4f) -> vec3f {
  var r = vec3f(0.0);
  for (var i = 0; i < 4; i++) { if (w[i] > 0.0) { let k = base + u32(j[i] * 255.0 + 0.5) * 3u; r += w[i] * vec3f(dot((*M)[k], p), dot((*M)[k + 1u], p), dot((*M)[k + 2u], p)); } }
  return r;
}`);
// 袍裙包住腿:裙襬的頂點沿著離身軸的方向,至少退到腿(大腿、小腿、腳跟)外面,像布披在腿上
const wDrape = wgslFn(/* wgsl */`
fn qDrape(M: ptr<storage, array<vec4<f32>>, read>, base: u32, j: vec4f, w: vec4f, P: vec3f, bi: vec4f, hp: vec3f, th: vec3f, kn: vec3f, an: vec3f, hs: f32, cam: vec3f, lap: f32) -> vec3f {
  var sk = 0.0; for (var i = 0; i < 4; i++) { let b = j[i] * 255.0 + 0.5; if (b >= bi.x && b < bi.x + 12.0) { sk += w[i]; } }
  if (sk < 0.03 || distance(P, cam) > 70.0) { return P; }
  let O = vec3f(dot((*M)[base], vec4f(hp, 1.0)), dot((*M)[base + 1u], vec4f(hp, 1.0)), dot((*M)[base + 2u], vec4f(hp, 1.0)));
  if (lap > 0.5) { let xl = abs(dot(P - O, normalize(vec3f((*M)[base].x, (*M)[base + 1u].x, (*M)[base + 2u].x)))) / hs; return vec3f(P.x, max(P.y, mix(O.y - 0.40 * hs, P.y, smoothstep(0.10, 0.22, xl))), P.z); }   // 騎乘的長袍:中央下襬收進牲口肚子裡
  let r = P.xz - O.xz; let rl = max(length(r), 1e-3); let d = r / rl; let R = 0.19 * hs; var need = 0.0;
  for (var s = 0; s < 2; s++) {
    let g = f32(1 - 2 * s); let m = vec3f(g, 1.0, 1.0); let kt = base + u32(select(bi.z, bi.y, s == 0)) * 3u; let H = vec4f(th * m, 1.0); let K = vec4f(kn * m, 1.0); let A = vec4f(an * m, 1.0); let E = vec4f((an + vec3f(0.0, -0.045, -0.075) * hs) * m, 1.0);
    let h = vec3f(dot((*M)[kt], H), dot((*M)[kt + 1u], H), dot((*M)[kt + 2u], H)); let k = vec3f(dot((*M)[kt + 3u], K), dot((*M)[kt + 4u], K), dot((*M)[kt + 5u], K)); let a = vec3f(dot((*M)[kt + 6u], A), dot((*M)[kt + 7u], A), dot((*M)[kt + 8u], A)); let e = vec3f(dot((*M)[kt + 6u], E), dot((*M)[kt + 7u], E), dot((*M)[kt + 8u], E));
    let st = smoothstep(0.10, 0.24, (h.y - k.y) / hs); if (st <= 0.0) { continue; }
    let q1 = mix(h, k, clamp((h.y - P.y) / max(h.y - k.y, 0.02), 0.0, 1.0)); let q2 = mix(k, a, clamp((k.y - P.y) / max(k.y - a.y, 0.03), 0.0, 1.0)); let q3 = mix(a, e, clamp((a.y - P.y) / max(a.y - e.y, 0.03), 0.0, 1.0));
    let W = vec3f(smoothstep(-0.02, 0.10, (h.y - P.y) / hs), smoothstep(-0.03, 0.06, (k.y - P.y) / hs), smoothstep(-0.03, 0.05, (a.y - P.y) / hs)) * st; let rr = vec3f(0.096, 0.100, 0.104) * hs;
    let c1 = q1.xz - O.xz; let c2 = q2.xz - O.xz; let c3 = q3.xz - O.xz;
    let p1 = c1.x * d.y - c1.y * d.x; let p2 = c2.x * d.y - c2.y * d.x; let p3 = c3.x * d.y - c3.y * d.x;
    let t1 = R * R - p1 * p1; let t2 = R * R - p2 * p2; let t3 = R * R - p3 * p3;
    if (t1 > 0.0) { need = max(need, mix(rl * 0.8, dot(c1, d) + sqrt(t1) - (R - rr.x), W.x)); } if (t2 > 0.0) { need = max(need, mix(rl * 0.8, dot(c2, d) + sqrt(t2) - (R - rr.y), W.y)); } if (t3 > 0.0) { need = max(need, mix(rl * 0.8, dot(c3, d) + sqrt(t3) - (R - rr.z), W.z)); }
  }
  need += 0.05 * rl + bi.w * hs; let q = clamp(0.5 + 0.5 * (need - rl) / (0.05 * hs), 0.0, 1.0); let nr = mix(rl, need, q) + 0.05 * hs * q * (1.0 - q); return vec3f(O.x + d.x * mix(rl, nr, smoothstep(0.03, 0.45, sk)), P.y, O.z + d.y * mix(rl, nr, smoothstep(0.03, 0.45, sk)));
}`);
const wOne = wgslFn(/* wgsl */`fn qBone(M: ptr<storage, array<vec4<f32>>, read>, k: u32, p: vec4f) -> vec3f { return vec3f(dot((*M)[k], p), dot((*M)[k + 1u], p), dot((*M)[k + 2u], p)); }`);
const wQR3 = wgslFn(/* wgsl */`fn qQR3(q: vec4f, v: vec3f) -> vec3f { return v + 2.0 * cross(q.xyz, cross(q.xyz, v) + q.w * v); }`);

const wSkinSurf = () => _ss ??= wgslFn(/* wgsl */`
fn qSkinSurf(tc: texture_2d_array<f32>, tn: texture_2d_array<f32>, s: sampler, P: vec3f, n0: vec3f, uv: vec2f, vc: vec4f, rc: vec3f, reg: f32, fur: f32, B: vec3f, Bn: vec3f) -> mat3x3f {
  let n = normalize(n0); var c = rc * vc.rgb * 2.0; var N = n; var r = 0.85; var tr = 0.0; var vcA = vc.a;
  let du = dpdx(uv); let dv = dpdy(uv);
  if (fur > 0.5 && reg < 2.5) { let f = qFbm2(uv * vec2f(60.0, 14.0), 3); let g = qFbm2(uv * 5.0, 3); c *= (0.70 + 0.40 * f) * (0.82 + 0.36 * g); r = 0.72; N = normalize(n + (f - 0.5) * 0.25 * cross(n, normalize(vec3f(0.3, 1.0, 0.2)))); }
  else if (reg > 6.5 && uv.x > 15.0) {   // 眼:眼白、虹膜、瞳孔、上瞼的影
    let q = uv - 20.0; let d = length(q); let fw = max(fwidth(d), 0.02); let iris = 1.0 - smoothstep(0.50 - fw, 0.50 + fw, d); let pup = 1.0 - smoothstep(0.22 - fw, 0.22 + fw, d); let st = 0.75 + 0.5 * qNoise2(vec2f(atan2(q.y, q.x) * 7.0, d * 3.0));
    c = vec3f(0.40, 0.355, 0.32) * (1.0 - 0.45 * smoothstep(0.45, 1.0, abs(q.x))); c = mix(c, mix(vec3f(0.062, 0.030, 0.014) * st, vec3f(0.012, 0.007, 0.005), smoothstep(0.38, 0.50, d)), iris); c = mix(c, vec3f(0.004), pup); c *= mix(1.0, 0.45, smoothstep(0.10, 0.75, q.y)); r = 0.20; vcA = 0.45;
  }
  else if (reg < 0.5) {   // 膚:毛孔與膚色不勻;頂點色帶著唇、頰、鼻的紅
    let f = qFbm2(B.xy * 60.0 + B.z * 37.0, 3); let p1 = qNoise2(vec2f(B.x + B.z * 0.7, B.y) * 900.0); let k = 1.0 - smoothstep(0.0004, 0.0016, length(fwidth(B))); let red = vc.rgb / max(dot(vc.rgb, vec3f(0.333)), 0.05); c *= pow(red, vec3f(0.06)); c = mix(vec3f(dot(c, vec3f(0.30, 0.55, 0.15))), c, 0.86); c *= mix(vec3f(1.03, 0.98, 0.95), vec3f(0.95, 0.99, 1.0), f) * (0.95 + 0.10 * f); c *= 1.0 - 0.07 * k * (1.0 - p1); r = mix(0.50, 0.42 + 0.20 * p1, k); tr = 0.225;
    let dP = dpdx(P); let dQ = dpdy(P); let hh = p1 * 0.00022 * k; let gx = dpdx(hh); let gy = dpdy(hh); let R1 = cross(dQ, n); let R2 = cross(n, dP); let dt = dot(dP, R1); N = normalize(abs(dt) * n - sign(dt) * (gx * R1 + gy * R2));
  }                               // 膚
  else if (reg > 3.5 && reg < 4.5) {   // 髮:頭頂的絲往後梳,兩側往髻收
    let sd = smoothstep(0.40, 0.90, abs(normalize(Bn).x)); let q1 = vec2f(B.x * 620.0, B.z * 14.0 + B.y * 9.0); let q2 = vec2f((B.y - B.z * 0.55) * 620.0, B.z * 14.0); let w1 = mix(qNoise2(q1), qNoise2(q2), sd); let w2 = mix(qNoise2(q1 * vec2f(0.3, 0.5) + 5.0), qNoise2(q2 * vec2f(0.3, 0.5) + 5.0), sd); let k = 1.0 - smoothstep(0.0008, 0.004, length(fwidth(B)));
    c *= mix(1.0, 0.45 + 1.15 * w1, k) * (0.65 + 0.75 * w2); let hh = (w1 * 0.0007 + w2 * 0.0016) * k; let dP = dpdx(P); let dQ = dpdy(P); let gx = dpdx(hh); let gy = dpdy(hh); let R1 = cross(dQ, n); let R2 = cross(n, dP); let dt = dot(dP, R1); N = normalize(abs(dt) * n - sign(dt) * (gx * R1 + gy * R2)); r = 0.56;
  }
  else {   // 布:用綁定姿勢的座標從正面與側面投影麻布紋,不靠 uv 就沒有接縫
    let bn = abs(normalize(Bn)); let k = smoothstep(0.35, 0.65, bn.x / (bn.x + bn.z + 1e-4)); let ax = dpdx(B); let ay = dpdy(B); let S = 2.2;
    let a0 = B.xy * S; let b0 = B.zy * S + 0.37; let wa = qLayerC(tc, s, a0, ${LAYER.linen}, ax.xy * S, ay.xy * S); let wb = qLayerC(tc, s, b0, ${LAYER.linen}, ax.zy * S, ay.zy * S);
    let qa = qLayerN(tn, s, a0, ${LAYER.linen}, ax.xy * S, ay.xy * S); let qb = qLayerN(tn, s, b0, ${LAYER.linen}, ax.zy * S, ay.zy * S);
    let g = clamp(dot(mix(wa, wb, k), vec3f(0.333)) / 0.62, 0.55, 1.35); c *= g * (0.80 + 0.40 * qFbm2(vec2f(B.x + B.z, B.y) * 3.0 + reg, 3));
    let dP = dpdx(P); let dQ = dpdy(P); let na = qBump(n, dP, dQ, ax.xy, ay.xy, qa.xy, 0.7); let nb = qBump(n, dP, dQ, ax.zy, ay.zy, qb.xy, 0.7); N = normalize(mix(na, nb, k)); r = 0.90; tr = 0.10;
  }
  return mat3x3f(c, N, vec3f(r, vcA, tr));
}`, [wLayerC(), wLayerN, wBump, wFbm2, wNoise2]);
let _ss = null;

const flat = n => varying(n).setInterpolation(THREE.InterpolationSamplingType.FLAT);   // 區號不能內插,否則交界會冒出別的材質
const DEF = [[0.46, 0.29, 0.19], [0.42, 0.37, 0.28], [0.36, 0.32, 0.25], [0.10, 0.09, 0.08], [0.022, 0.018, 0.016], [0.12, 0.09, 0.06], [0.30, 0.22, 0.12], [0.5, 0.5, 0.5]];

export class SkinnedCrowd {
  // lodFar:各細度的最遠距離;fur:獸毛材質
  constructor({ renderer, scene, casters, model, capacity = 64, lodFar = [14, 36, 90, 260], shadowFar = 120, fur = false }) {
    Object.assign(this, { renderer, scene, casters, model, capacity, lodFar, shadowFar }); const nb = model.nb, cap = capacity;
    this.n = 0; this.state = new Float32Array(cap * 16); this.colors = new Float32Array(cap * 32); this.items = []; this.time = 0;
    const SB = (a, k = 4) => new THREE.StorageBufferAttribute(a, k); this.bState = SB(this.state); this.bAnim = SB(jointAnim(model)); this.bOut = SB(new Float32Array(cap * nb * 12)); this.bPrev = SB(new Float32Array(cap * nb * 12)); this.bCol = SB(this.colors);
    const st = (b, n) => storage(b, 'vec4', n); this.kernel = wPose({ id: instanceIndex, S: st(this.bState, cap * 4).toReadOnly(), A: st(this.bAnim, this.bAnim.count).toReadOnly(), O: st(this.bOut, cap * nb * 3), V: st(this.bPrev, cap * nb * 3), nb: uniform(nb, 'uint'), nj: uniform(model.frames * nb * 2, 'uint') }).compute(cap * nb);
    this.nOut = storage(this.bOut, 'vec4', cap * nb * 3).toReadOnly(); this.nPrev = storage(this.bPrev, 'vec4', cap * nb * 3).toReadOnly();
    const id = attribute('iId', 'uint'), base = id.mul(nb * 3), J = attribute('joints', 'vec4'), W = attribute('weights', 'vec4'), p4 = vec4(positionGeometry, 1), wp0 = wSkin({ M: this.nOut, base, j: J, w: W, p: p4 }), pv0 = wSkin({ M: this.nPrev, base, j: J, w: W, p: p4 }), wn = wSkin({ M: this.nOut, base, j: J, w: W, p: vec4(normalGeometry, 0) });
    const rg = attribute('region', 'vec4').x.mul(255), lay = select(rg.greaterThan(5.5).and(rg.lessThan(6.5)), 0.040, select(rg.greaterThan(0.5).and(rg.lessThan(1.5)), 0.022, 0));   // 外層的布退得多一點:裙 < 上衣 < 腰帶
    const B = model.boneIndex, robe = B['sk.FL.1'] !== undefined && !fur, at = n => vec3(...[12, 13, 14].map(k => model.bones[B[n]].bind.elements[k])), drape = (M, P) => robe ? wDrape({ M, base, j: J, w: W, P, bi: vec4(B['sk.FL.1'], B['thigh.L'], B['thigh.R'], lay), hp: at('hips'), th: at('thigh.L'), kn: at('shin.L'), an: at('foot.L'), hs: float(model.bones[B['thigh.L']].bind.elements[13] / 0.88), cam: uCamPos, lap: storage(this.bState, 'vec4', cap * 4).toReadOnly().element(id.mul(4).add(3)).z }) : P, wp = drape(this.nOut, wp0), pv = drape(this.nPrev, pv0);
    const m = this.mat = new THREE.NodeMaterial(); m.name = 'skin-' + model.name; m.lights = m.fog = false; m.vertexNode = clipOf(wp);
    const reg = attribute('region', 'vec4').x.mul(255), rc = storage(this.bCol, 'vec4', cap * 8).toReadOnly().element(id.mul(8).add(uint(reg.add(0.5))));
    const s = wSkinSurf()({ tc: texture(mats.c), tn: texture(mats.n), s: sampler(mats.c), P: varying(wp), n0: varying(wn), uv: varying(attribute('uv', 'vec2')), vc: varying(attribute('color', 'vec4')), rc: flat(rc.xyz), reg: flat(reg), fur: float(fur ? 1 : 0), B: varying(positionGeometry), Bn: varying(normalGeometry) }).toVar();
    m.fragmentNode = lit({ wp, prev: pv, albedo: s.element(0), normal: s.element(1), rough: s.element(2).x, ao: s.element(2).y, trans: s.element(2).z, burn: false }); this.dmat = depthMaterial(clipOf(wp), { side: THREE.DoubleSide });
    this.parts = {}; for (const v in model.variants) this.parts[v] = model.variants[v].map(g => ({ main: this.#mesh(g, m, scene), cast: this.#mesh(g, this.dmat, casters) }));
    this.att = new Map(); this.fr = new THREE.Frustum(); this._m = new THREE.Matrix4(); this.dist = new Float32Array(cap);
  }
  #mesh(geo, mat, scene, cap = this.capacity) { const g = new THREE.InstancedBufferGeometry(); for (const a in geo.attributes) g.setAttribute(a, geo.attributes[a]); g.setIndex(geo.index); const ids = new THREE.InstancedBufferAttribute(new Uint32Array(cap), 1); ids.setUsage(THREE.DynamicDrawUsage); g.setAttribute('iId', ids); g.instanceCount = 0; const o = new THREE.Mesh(g, mat); o.frustumCulled = false; o.matrixAutoUpdate = false; o.visible = false; if (scene === this.casters) o.layers.set(2); scene.add(o); return { o, g, ids, c: 0 }; }

  // colors:{區號: [r,g,b](線性)}。回傳編號
  spawn({ variant, x = 0, y = 0, z = 0, yaw = 0, scale = 1, colors = {}, clip = null, phase = Math.random(), rate = 1 }) {
    if (this.n >= this.capacity) throw new Error(this.model.name + ' 超過容量'); if (!this.parts[variant]) throw new Error(this.model.name + ' 沒有變體 ' + variant); const i = this.n++;
    this.items.push({ variant, x, y, z, yaw, pitch: 0, roll: 0, scale, a: null, b: null, fade: 0, fadeT: 0, fresh: 2, hide: false }); for (let k = 0; k < 8; k++) this.colors.set([...(colors[k] ?? DEF[k]), 1], (i * 8 + k) * 4); this.bCol.needsUpdate = true; if (clip) this.play(i, clip, { phase, rate, fade: 0 }); return i;
  }
  color(i, k, c) { this.colors.set(c, (i * 8 + k) * 4); this.bCol.needsUpdate = true; }
  // 播動作;fade 秒數內從目前動作融過去;rate 播放倍率
  play(i, clip, { phase = null, rate = 1, fade = 0.3 } = {}) { const c = this.model.clips[clip]; if (!c) throw new Error(this.model.name + ' 沒有動作 ' + clip); const o = this.items[i]; if (o.a && o.a.c === c) { o.a.rate = rate; return; } if (o.a && fade > 0) { o.b = o.a; o.fade = fade; o.fadeT = 0; } else o.b = null; o.a = { c, t: (phase ?? (o.b && o.b.c.loop && c.loop ? o.b.t / o.b.c.count : 0)) * c.count, rate }; }
  move(i, x, y, z, yaw, pitch = 0, roll = 0) { const o = this.items[i]; if (Math.abs(o.x - x) + Math.abs(o.z - z) > 3) o.fresh = 2; o.x = x; o.y = y; o.z = z; o.yaw = yaw; o.pitch = pitch; o.roll = roll; }

  // 掛在骨頭上的道具。mk(xf) → 材質(見 materials.js 的 staticMaterial);offset:Matrix4,模型綁定姿勢下的座標
  attachType(name, geo, mk, { far = 80, capacity = 256, shadow = true } = {}) { this.att.set(name, { name, geo, mk, far, capacity, shadow, list: [], data: new Float32Array(capacity * 12) }); return this; }
  attach(name, i, bone, offset, tint = 1) { const t = this.att.get(name), b = typeof bone === 'string' ? this.model.boneIndex[bone] : bone; if (!t) throw new Error('沒有掛件 ' + name); if (b === undefined) throw new Error('沒有骨頭 ' + bone); const k = t.list.length; if (k >= t.capacity) throw new Error(name + ' 掛件超過容量'); const p = new THREE.Vector3(), q = new THREE.Quaternion(), s = new THREE.Vector3(); offset.decompose(p, q, s); t.data.set([p.x, p.y, p.z, s.x, q.x, q.y, q.z, q.w, ...(Array.isArray(tint) ? tint : [tint, tint, tint]), (i * this.model.nb + b) * 3], k * 12); t.list.push({ i, on: true }); if (t.buf) t.buf.needsUpdate = true; return { type: name, k }; }
  show(h, on) { this.att.get(h.type).list[h.k].on = on; }
  #buildAtt(t) {
    t.buf = new THREE.StorageBufferAttribute(t.data, 4); const D = storage(t.buf, 'vec4', t.capacity * 3).toReadOnly(), id = attribute('iId', 'uint').mul(3), A = D.element(id), Q = D.element(id.add(1)), C = D.element(id.add(2)), k = uint(C.w.add(0.5));
    const loc = p => A.xyz.add(wQR3({ q: Q, v: p.mul(A.w) })); const xf = { pos: p => wOne({ M: this.nOut, k, p: vec4(loc(p), 1) }), prev: p => wOne({ M: this.nPrev, k, p: vec4(loc(p), 1) }), nrm: v => wOne({ M: this.nOut, k, p: vec4(wQR3({ q: Q, v }), 0) }), tint: C.xyz };
    const m = t.mk(xf); t.main = this.#mesh(t.geo, m, this.scene, t.capacity); t.cast = t.shadow ? this.#mesh(t.geo, m.userData.depth, this.casters, t.capacity) : null;
  }

  update(dt, camera, lodScale = 1) {
    const S = this.state, cam = camera.position, zoom = Math.tan(camera.fov * Math.PI / 360) / Math.tan(38 * Math.PI / 360) / lodScale; this.fr.setFromProjectionMatrix(this._m.multiplyMatrices(camera.projectionMatrix, camera.matrixWorldInverse), THREE.WebGPUCoordinateSystem, true); const pl = this.fr.planes, R = (this.model.meta.radius ?? 1.3);
    for (const v in this.parts) for (const p of this.parts[v]) { p.main.c = 0; p.cast.c = 0; }
    const step = (k, s, o) => { const c = k.c; k.t += dt * c.fps * k.rate; if (c.loop) k.t = ((k.t % c.count) + c.count) % c.count; else k.t = Math.min(k.t, c.count - 1.001); const f = Math.floor(k.t), g = c.loop ? (f + 1) % c.count : Math.min(c.count - 1, f + 1); S[s + o] = c.start + f; S[s + o + 1] = c.start + g; S[s + o + 2] = k.t - f; };
    for (let i = 0; i < this.n; i++) {
      const o = this.items[i], s = i * 16; S[s] = o.x; S[s + 1] = o.y; S[s + 2] = o.z; S[s + 3] = o.yaw; if (o.a) step(o.a, s, 4); S[s + 7] = 0; if (o.b) { step(o.b, s, 8); o.fadeT += dt; const w = 1 - Math.min(1, o.fadeT / o.fade); S[s + 7] = w * w * (3 - 2 * w); if (w <= 0) o.b = null; } S[s + 11] = o.hide ? 0 : o.scale; S[s + 12] = o.pitch; S[s + 13] = o.roll; S[s + 14] = o.a?.c.name.startsWith('ride') ? 1 : 0; S[s + 15] = o.fresh > 0 ? 1 : 0; if (o.fresh > 0) o.fresh--;
      const d = Math.hypot(o.x - cam.x, o.y + 1 - cam.y, o.z - cam.z); this.dist[i] = d * zoom; if (o.hide) continue; const P = this.parts[o.variant], r = R * o.scale; let l = 0; while (l < P.length - 1 && d * zoom > this.lodFar[l]) l++; if (d * zoom > this.lodFar[this.lodFar.length - 1]) continue;
      if (d < this.shadowFar) { const q = P[Math.min(P.length - 1, l + (l > 0 ? 1 : 0))].cast; q.ids.array[q.c++] = i; }
      let vis = true; for (let q = 0; q < 6; q++) if (pl[q].normal.x * o.x + pl[q].normal.y * (o.y + r * 0.7) + pl[q].normal.z * o.z + pl[q].constant < -r) { vis = false; break; } o.vis = vis; if (vis) { const q = P[l].main; q.ids.array[q.c++] = i; }
    }
    const flush = s => { s.o.visible = s.c > 0; s.g.instanceCount = s.c; if (s.c) s.ids.needsUpdate = true; }; for (const v in this.parts) for (const p of this.parts[v]) { flush(p.main); flush(p.cast); }
    for (const t of this.att.values()) { if (!t.list.length) continue; if (!t.main) this.#buildAtt(t); t.main.c = 0; if (t.cast) t.cast.c = 0; for (let k = 0; k < t.list.length; k++) { const a = t.list[k], o = this.items[a.i]; if (!a.on || o.hide || this.dist[a.i] > t.far) continue; if (t.cast && this.dist[a.i] < Math.min(t.far, this.shadowFar)) t.cast.ids.array[t.cast.c++] = k; if (o.vis) t.main.ids.array[t.main.c++] = k; } flush(t.main); if (t.cast) flush(t.cast); }
    this.bState.needsUpdate = true; this.renderer.compute(this.kernel);
  }
}
