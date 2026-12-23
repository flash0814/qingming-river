// 細碎的粒子:火星、土石塊、水滴、飄升的餘燼、衝擊波掃出去的砂。沒有狀態,任何時刻的位置都在頂點著色器裡用公式算,幾萬顆也不花 CPU。
// 火星分輕重:輕的一噴出來就被空氣擋住,接著隨熱氣與亂流飄轉、忽明忽暗;只有少數重的熔渣會照彈道落下。
import * as THREE from 'three/webgpu';
import { attribute, varying, uniform, storage, vec2, vec3, vec4, wgslFn, positionGeometry, cameraViewMatrix, cameraProjectionMatrix, screenCoordinate } from 'three/tsl';
import { FT, uCamPos, uTime, N as FN } from '../core/frame.js';
import { env, wIrr } from '../core/shade.js';
import { shadowAt } from '../core/shadow.js';
import { surgeArgs, wVeil } from './sprites.js';
import { K, POW, wFire } from './state.js';

const MAXB = 160, PER = 900, Q4 = 4;
export const SPARK = { fire: 0, dirt: 1, water: 2, ember: 3, sand: 4 };

// 亂流:位置相近的一起飄,各自再帶一點相位
const wTurb = wgslFn(/* wgsl */`
fn qTurb(p: vec3f, t: f32, h: f32) -> vec3f { return vec3f(sin(p.y * 0.61 + t * 1.35 + h) + 0.55 * sin(p.z * 1.37 - t * 2.3 + h * 2.0) + 0.3 * sin(p.x * 2.9 + t * 4.1), 0.75 * sin(p.z * 0.53 - t * 1.15 + h) + 0.45 * sin(p.x * 1.51 + t * 2.6 + h), sin(p.x * 0.57 + t * 1.2 - h) + 0.55 * sin(p.y * 1.43 + t * 2.0 + h * 1.7) + 0.3 * sin(p.z * 3.1 - t * 3.7)); }`);
// 一顆在 age 秒時的位置。a0 [噴口, 開始時刻] a1 [種類, 初速, 噴口半徑, 壽命] a2 [地面高, 種類各自的參數, 顆數, 仰角下限] z 尺度:長度 ×z、時間 ×√z,同一條公式放大(砂照衝擊波走,不放大)
const wPath = wgslFn(/* wgsl */`
fn qPath(a0: vec4f, a1: vec4f, a2: vec4f, R: vec4f, S: vec4f, age: f32) -> vec3f {
  let ty = a1.x; let o = a0.xyz + vec3f(cos(S.w * 6.2831853), 0.15, sin(S.w * 6.2831853)) * a1.z * sqrt(S.y); var th = R.x * 6.2831853; let wind = vec3f(0.86, 0.0, -0.5);
  if (ty > 3.5) {   // 砂:跟著衝擊波的前緣貼地飛,有的衝在前面
    let f = 0.62 + 0.66 * S.x; let r = a1.y * f * pow(age, ${POW}); let el = 0.015 + 0.20 * R.y * R.y; return a0.xyz + vec3f(cos(th) * r, 0.25 + 0.5 * R.w + r * el - 3.2 * age * age, sin(th) * r); }
  if (ty > 2.5) {   // 餘燼:從火場慢慢升起,繞著熱氣打轉
    let up = 1.4 + 2.8 * S.x; let b = o + vec3f(0.0, up * age, 0.0) + wind * age * (0.35 + 0.5 * S.x) * (0.5 + age * 0.25); return b + qTurb(b, age, R.x * 9.0) * min(age * 0.55, 1.5) * (0.45 + 0.5 * R.y); }
  if (ty > 1.5) {   // 水
    let aim = a2.y > 5.0; if (aim) { th = 1.5707963 - (a2.y - 10.0) + (R.x - 0.5) * 0.55; } let el = select(asin(clamp(mix(a2.w, 1.0, R.y), -1.0, 1.0)), 0.42 + (R.y - 0.5) * 0.42, aim); let v = vec3f(cos(th) * cos(el), sin(el), sin(th) * cos(el)) * a1.y * (0.10 + 0.90 * pow(S.x, 0.9)); let k = 0.42; let vt = vec3f(0.0, -9.81 / k, 0.0); return o + vt * age + (v - vt) / k * (1.0 - exp(-k * age)); }
  // 往外噴的方向有疏有密,像一道道噴流
  let sd = a0.x * 1.7 + a0.z * 0.9; th += 0.30 * sin(th * 3.0 + sd) + 0.16 * sin(th * 8.0 + sd * 2.3); let jet = 0.72 + 0.34 * (0.5 + 0.5 * sin(th * 5.0 + sd * 1.3)) + 0.22 * sin(th * 13.0 + sd);
  if (ty > 0.5) {   // 土石:a2.y 是仰角上限的正弦(0 = 到天頂)
    let el = asin(clamp(mix(a2.w, select(1.0, a2.y, a2.y > 0.0), R.y), -1.0, 1.0)); let v = vec3f(cos(th) * cos(el), sin(el), sin(th) * cos(el)) * a1.y * (0.14 + 0.86 * pow(S.x, 0.8)) * jet; let k = mix(1.15, 0.32, S.z); let vt = vec3f(0.0, -9.81 / k, 0.0); return o + vt * age + (v - vt) / k * (1.0 - exp(-k * age)); }
  // 火星:氣浪推出去,立刻被空氣擋住;接著繞著火柱盤旋上升,隨風與亂流飄散。少數重的熔渣不受熱氣托,慢慢沉
  let el = asin(clamp(mix(a2.w, 1.0, R.y), -1.0, 1.0)); let heavy = S.z > 0.94; let k = select(mix(2.8, 8.0, R.w), mix(1.5, 2.6, R.w), heavy); let v = vec3f(cos(th) * cos(el), sin(el), sin(th) * cos(el)) * a1.y * (0.12 + 0.88 * pow(S.x, 1.35)) * jet * select(1.0, 0.75, heavy); let b = o + v / k * (1.0 - exp(-k * age)); let q = age - (1.0 - exp(-1.1 * age)) / 1.1;
  if (heavy) { let c = b - vec3f(0.0, q * (2.4 + 2.2 * S.y), 0.0) + wind * q * 0.5; return c + qTurb(c * 0.6, age, R.x * 20.0) * min(q * 0.35, 0.8); }
  var h = b.xz - a0.xz; let r2 = dot(h, h); let hot = exp(-r2 / 85.0); let an = (0.5 + 1.5 * S.w) * hot * q * 0.75; let pull = 1.0 - 0.30 * hot * min(q * 0.35, 1.0); h = vec2f(h.x * cos(an) - h.y * sin(an), h.x * sin(an) + h.y * cos(an)) * pull;
  let c = vec3f(a0.x + h.x, b.y + q * (hot * (2.6 + 5.4 * S.w) - 0.12 - 0.55 * S.y), a0.z + h.y) + wind * q * (0.7 + 1.3 * S.w); let z = min(q * 0.85, 2.4) * (0.35 + 0.85 * S.y);
  return c + qTurb(c * 0.42, age * 0.8, R.x * 2.2) * z + qTurb(c * 1.3, age * 1.5, R.x * 14.0) * z * 0.22 + vec3f(sin(age * 15.0 + R.x * 60.0), cos(age * 11.0 + R.y * 50.0), sin(age * 17.0 + R.z * 40.0)) * 0.03 * min(age * 3.0, 1.0);
}`, [wTurb]);

const wSpkV = wgslFn(/* wgsl */`
fn qSpkV(F: texture_2d<f32>, B: ptr<storage, array<vec4<f32>>, read>, id: u32, q: vec2f, R: vec4f, R2: vec4f, t: f32, sh: f32, cam: vec3f, vr: vec3f, vu: vec3f) -> mat4x4f {
  let b = id / ${PER}u; let a0 = (*B)[b * ${Q4}u]; var a1 = (*B)[b * ${Q4}u + 1u]; let a2 = (*B)[b * ${Q4}u + 2u]; let zz = max((*B)[b * ${Q4}u + 3u].x, 1.0); let ty = a1.x; let off = mat4x4f(vec4f(0.0, -999.0, 0.0, 0.0), vec4f(0.0), vec4f(0.0), vec4f(0.0));
  if (f32(id % ${PER}u) >= a2.z) { return off; } var age = t - a0.w; let fire = ty < 0.5; let dirt = ty > 0.5 && ty < 1.5; let water = ty > 1.5 && ty < 2.5; let ember = ty > 2.5 && ty < 3.5; let sand = ty > 3.5; var life = a1.w * select(0.45 + 0.55 * R.w, 0.22 + 0.78 * R2.y * R2.y, fire); if (age < 0.0) { return off; }
  if (ember) { if (age > a2.y) { return off; } let k = (age + R.z * life) / life; age = fract(k) * life; if (floor(k) < 1.0 && R.z * life > t - a0.w + age) { return off; } } if (age > life) { return off; }
  if (fire) { age -= R.z * R.z * a2.y; if (age < 0.0) { return off; } }   // 火星:陸續噴出
  let dt = min(sh, age); let zt = select(sqrt(zz), 1.0, sand); let zl = select(zz, 1.0, sand); let b1 = vec4f(a1.x, a1.y * zt / zl, a1.z / zl, a1.w); var p = a0.xyz + (qPath(a0, b1, a2, R, R2, age / zt) - a0.xyz) * zl; let p1 = a0.xyz + (qPath(a0, b1, a2, R, R2, (age - dt) / zt) - a0.xyz) * zl; var v = p - p1;   // 快門這段時間走過的一段,畫成一道
  var sz = 0.020 + 0.034 * R2.z; if (dirt) { sz = 0.018 + 0.13 * pow(R2.z, 3.0); } if (water) { sz = 0.03 + 0.11 * R2.z * R2.z; } if (ember) { sz = 0.014 + 0.024 * R2.z; } if (sand) { sz = 0.030 + 0.12 * R2.z * R2.z; } if (fire && R2.z > 0.94) { sz = 0.040; } sz *= pow(zz, 0.75);
  var hit = 0.0; let gy = a2.x; if (!ember && p.y < gy + sz * 0.6) { if (water || sand) { return off; } p.y = gy + sz * 0.6; v = vec3f(0.0); hit = 1.0; }
  let d = distance(p, cam); let w = min(max(sz, d * 0.00055), d * 0.011); var cov = min(sz / w, 1.0) * smoothstep(0.3, 1.6, d); let V = normalize(cam - p); let vs = v - V * dot(v, V); let sl = length(vs); let st = min(sl, select(2.4, 0.5, dirt) * zz); let ax = select(vu, vs / max(sl, 1e-4), st > 0.004); let ay = normalize(cross(ax, V)); if (dirt || sand) { cov *= (w * 1.4) / (w * 1.4 + st * select(0.6, 0.16, sand)); }
  let ro = R.z * 20.0 + age * (6.0 * R2.w - 3.0) * (1.0 - hit); var c = q; if (dirt && st < w) { c = vec2f(q.x * cos(ro) - q.y * sin(ro), q.x * sin(ro) + q.y * cos(ro)); }
  var fl = 0.0; if (dirt || water || sand) { let nl = i32(textureLoad(F, vec2i(${K.HEAD}, 0), 0).x); for (var i = 0; i < nl; i++) { let a = textureLoad(F, vec2i(${K.LIGHT} + i * 2, 0), 0); let e = a.xyz - p; let r2 = dot(e, e); let k = max(1.0 - r2 / (a.w * a.w), 0.0); fl += textureLoad(F, vec2i(${K.LIGHT + 1} + i * 2, 0), 0).r * k * k / (r2 + 2.0); } }
  return mat4x4f(vec4f(p - ax * st * 0.5 + ax * c.y * (w + st * 0.5) + ay * c.x * w, 0.0), vec4f(q, age / life, cov), vec4f(ty, R2.z, R.w, age), vec4f(p, fl));
}`, [wPath]);
const wSpkF = wgslFn(/* wgsl */`
fn qSpkF(F: texture_2d<f32>, q: vec4f, k: vec4f, sh: f32, up0: vec3f, vL: f32, fl: f32, gd: vec4f) -> vec4f {
  let warm = vec3f(1.0, 0.47, 0.15) * fl; let up = mix(up0, vec3f(dot(up0, vec3f(0.3, 0.5, 0.2))), 0.55);
  let r = length(q.xy); let ty = k.x; let S = textureLoad(F, vec2i(1, 0), 0).rgb; let gain = textureLoad(F, vec2i(${K.GLOW}, 0), 0).w; let age = k.w;
  if (ty < 0.5) { let hv = step(0.94, k.y); let tw = mix(0.45 + 0.55 * sin(age * (19.0 + 23.0 * k.z) + k.y * 90.0) * sin(age * 7.3 + k.z * 50.0), 0.85, hv); let e = clamp(1.02 - q.z * 0.80 - 0.10 * (1.0 - tw), 0.0, 1.0); let a = smoothstep(1.0, 0.0, r) * smoothstep(1.0, 0.55, abs(q.y)); return vec4f(qFire(e) * a * q.w * (0.35 + 0.65 * tw) * mix(66.0, 120.0, hv) * gain * smoothstep(1.0, 0.75, q.z) * gd.a, 0.0); }
  if (ty > 2.5 && ty < 3.5) { let tw = 0.55 + 0.45 * sin(age * (14.0 + 17.0 * k.z) + k.y * 80.0) * sin(age * 5.7 + k.z * 40.0); let a = smoothstep(1.0, 0.1, r) * smoothstep(0.0, 0.08, q.z) * (1.0 - q.z); return vec4f(qFire(0.62 + 0.25 * k.y - 0.30 * q.z) * a * q.w * 74.0 * gain * tw * gd.a, 0.0); }
  if (ty > 3.5) { let a = smoothstep(1.0, 0.15, abs(q.x)) * smoothstep(1.0, 0.3, abs(q.y)) * q.w * smoothstep(0.0, 0.03, q.z) * (1.0 - smoothstep(0.35, 1.0, q.z)) * 0.62; return vec4f((vec3f(0.44, 0.34, 0.235) * (0.75 + 0.5 * k.y) * (S * sh * (0.30 + 0.25 * vL) + up * 0.9 + warm * 0.42) * gd.a + gd.rgb) * a, a); }
  if (ty < 1.5) { let an = atan2(q.y, q.x); let e = r * (1.12 + 0.24 * sin(an * 2.0 + k.y * 47.0) + 0.16 * sin(an * 5.0 + k.y * 131.0) + 0.10 * sin(an * 9.0 + k.z * 60.0)); if (e > 0.92) { discard; } let c = vec3f(0.062, 0.045, 0.030) * (0.7 + 0.8 * k.y) * (0.6 + 0.4 * (q.y * 0.5 + 0.5)); let a = q.w * (1.0 - smoothstep(0.85, 1.0, q.z)); return vec4f((c * (S * sh * 0.42 + up + warm * 0.30) * gd.a + gd.rgb) * a, a); }
  let a = smoothstep(1.0, 0.25, r) * q.w * (1.0 - smoothstep(0.7, 1.0, q.z)) * 0.55; return vec4f((vec3f(0.62, 0.66, 0.66) * (up * 0.42 + S * sh * (0.05 + 0.32 * vL) + warm * 0.13) * gd.a + gd.rgb * 0.55) * a, a * 0.55);
}`, [wFire]);

export class Sparks {
  constructor(S) {
    this.S = S; this.i = 0; const D = this.D = new Float32Array(MAXB * Q4 * 4), n = MAXB * PER, buf = this.buf = new THREE.StorageBufferAttribute(D, 4), st = storage(buf, 'vec4', MAXB * Q4).toReadOnly(), g = this.g = new THREE.InstancedBufferGeometry(), R = new Float32Array(n * 4), R2 = new Float32Array(n * 4), id = new Uint32Array(n); for (let i = 0; i < n * 4; i++) { R[i] = Math.random(); R2[i] = Math.random(); } for (let i = 0; i < n; i++) id[i] = i; for (let i = 0; i < MAXB; i++) D[i * Q4 * 4 + 3] = 1e9;
    g.setAttribute('position', new THREE.Float32BufferAttribute([-1, -1, 0, 1, -1, 0, 1, 1, 0, -1, 1, 0], 3)); g.setIndex([0, 1, 2, 0, 2, 3]); g.setAttribute('iR', new THREE.InstancedBufferAttribute(R, 4)); g.setAttribute('iS', new THREE.InstancedBufferAttribute(R2, 4)); g.setAttribute('iId', new THREE.InstancedBufferAttribute(id, 1)); g.instanceCount = n; this.uS = uniform(0.02); this.until = 0;
  }
  // 塵牆的貼圖備好之後才建材質
  load() {
    const { S, g } = this, st = storage(this.buf, 'vec4', MAXB * Q4).toReadOnly(), U = S.pipe.u, V = wSpkV({ F: FT, B: st, id: attribute('iId', 'uint'), q: positionGeometry.xy, R: attribute('iR', 'vec4'), R2: attribute('iS', 'vec4'), t: uTime, sh: this.uS, cam: uCamPos, vr: U.right, vu: U.up }).toVar(), P = V.element(0).xyz, clip = cameraProjectionMatrix.mul(cameraViewMatrix).mul(vec4(P, 1)).toVar(), m = new THREE.NodeMaterial(); m.name = 'sparks'; m.lights = m.fog = false; m.transparent = true; m.depthWrite = false; m.side = THREE.DoubleSide; m.vertexNode = clip; m.blending = THREE.CustomBlending; m.blendSrc = THREE.OneFactor; m.blendDst = THREE.OneMinusSrcAlphaFactor;
    const C = varying(V.element(3).xyz), L = FT.sample(vec3(0.5 / FN, 0.5, 0).xy).xyz, gd = varying(wVeil({ F: FT, ...surgeArgs(true), uv: vec2(clip.x.div(clip.w).mul(0.5).add(0.5), clip.y.div(clip.w).mul(-0.5).add(0.5)), d: P.distance(uCamPos) })); m.fragmentNode = wSpkF({ F: FT, q: varying(V.element(1)), k: varying(V.element(2)), sh: shadowAt(env.shadow, C, vec3(0, 1, 0), screenCoordinate.xy, 0), up0: varying(wIrr({ F: FT, n: vec3(0, 1, 0) })), vL: varying(C.sub(uCamPos).normalize().dot(L).max(0).pow(6)), fl: varying(V.element(3).w), gd }); const o = this.o = new THREE.Mesh(g, m); o.frustumCulled = false; o.renderOrder = 4; o.visible = false; S.overlay.add(o); return this;
  }
  // 一次噴發。type 見 SPARK;v 初速(砂是衝擊波的半徑係數)、r 噴口半徑、life 壽命、n 顆數(最多 900)、low 最低仰角的正弦
  // z:尺度(大隕石),v、r、life 照樣給實際的值;high:土石的最高仰角正弦;dur:餘燼持續幾秒、火星陸續噴幾秒;aim:水朝哪個方位潑
  burst(type, x, y, z, { v = 20, r = 1, life = 2, n = PER, ground = 0, low = 0.05, high = 0, dur = type === 'ember' ? 30 : 0, aim = null, delay = 0, z: size = 1 } = {}) {
    const i = this.i++ % MAXB, t = this.S.time + delay; this.D.set([x, y, z, t, SPARK[type], v, r, life, ground, type === 'dirt' ? high : type === 'water' ? (aim === null ? 0 : 10 + aim) : dur, Math.min(PER, n), low, size, 0, 0, 0], i * Q4 * 4); this.buf.needsUpdate = true; this.until = Math.max(this.until, t + (type === 'ember' ? dur : life + dur) + 0.2); return i; }
  stop(i) { i *= Q4 * 4; this.D[i + 9] = Math.min(this.D[i + 9], this.S.time - this.D[i + 3] + 0.5); this.buf.needsUpdate = true; }
  update() { if (this.o) this.o.visible = this.S.time < this.until; this.uS.value = 0.021 * Math.max(0.3, this.S.slow); }
  clear() { for (let i = 0; i < MAXB; i++) this.D[i * Q4 * 4 + 3] = 1e9; this.buf.needsUpdate = true; this.until = 0; }
}
