// 空氣裡的東西:炊煙與蒸氣、漂浮的柳絮、揚塵。畫在合成之後、抗鋸齒之前的透明層。
import * as THREE from 'three/webgpu';
import { attribute, varying, vec2, vec3, vec4, float, texture, sampler, wgslFn, positionGeometry, cameraProjectionMatrix, cameraViewMatrix, uniform, screenCoordinate } from 'three/tsl';
import { FT, uTime, uWind, uCamPos, wFbm2, wCommon, wNoise2 } from '../core/frame.js';
import { env, wSkyRad, wIrr, visTex } from '../core/shade.js';
import { shadowAt } from '../core/shadow.js';

const mat = (name, clip, frag) => { const m = new THREE.NodeMaterial(); m.name = name; m.lights = m.fog = false; m.transparent = true; m.depthWrite = false; m.side = THREE.DoubleSide; m.vertexNode = clip; m.fragmentNode = frag; return m; };
const quadGeo = (n, attrs) => { const g = new THREE.InstancedBufferGeometry(); g.setAttribute('position', new THREE.Float32BufferAttribute([-1, -1, 0, 1, -1, 0, 1, 1, 0, -1, 1, 0], 3)); g.setIndex([0, 1, 2, 0, 2, 3]); for (const k in attrs) g.setAttribute(k, new THREE.InstancedBufferAttribute(attrs[k][0], attrs[k][1])); g.instanceCount = n; return g; };

// 煙:每個煙囪 12 團,從出生到消散循環。x:源點 xyz + 強度;y:相位、大小、速度、種類(0 炊煙 1 蒸氣)
const wPuff = wgslFn(/* wgsl */`
fn qPuff(s: vec4f, k: vec4f, t: f32, w: vec4f) -> vec4f {
  let life = mix(24.0, 3.6, k.w); let a = fract(t / life * k.z + k.x); let h = mix(17.0, 1.7, k.w) * (1.0 - exp(-a * 1.8)) * 1.18;
  let dr = pow(a, 1.35) * mix(24.0, 0.8, k.w) * w.z; let sw = (qNoise2(vec2f(k.x * 40.0 + a * 2.2, t * 0.07 + s.x)) - 0.5) * a * mix(3.4, 0.35, k.w);
  return vec4f(s.xyz + vec3f(w.x * dr - w.y * sw, h, w.y * dr + w.x * sw), mix(0.34, 0.12, k.w) + a * mix(4.2, 0.40, k.w) * k.y);
}`, [wNoise2]);
const wPuffCol = wgslFn(/* wgsl */`
fn qPuffCol(F: texture_2d<f32>, q: vec2f, k: vec4f, s: f32, t: f32, sh: f32, vd: vec3f, on: f32) -> vec4f {
  let life = mix(24.0, 3.6, k.w); let a = fract(t / life * k.z + k.x); let r = length(q); let n = qFbm2(q * 1.25 + vec2f(k.x * 71.0, -t * 0.10 * k.z + k.x * 13.0), 4);
  let d = smoothstep(1.0, 0.15, r + (n - 0.5) * 1.15); let al = d * smoothstep(0.0, 0.08, a) * pow(1.0 - a, 1.5) * mix(0.36 * on, 0.30, k.w) * s;
  let L = textureLoad(F, vec2i(0, 0), 0).xyz; let E = textureLoad(F, vec2i(1, 0), 0).rgb; let amb = qIrr(F, vec3f(0.0, 1.0, 0.0)); let fw = pow(clamp(dot(vd, L), 0.0, 1.0), 6.0);
  let c = mix(vec3f(0.62, 0.62, 0.64), vec3f(0.88), k.w) * (amb * 0.85 + E * sh * (0.085 + 0.30 * fw)); return vec4f(c * al, al);
}`, [wFbm2, wIrr]);

export class Air {
  constructor(S) { this.S = S; }
  build({ fluff = 1600 } = {}) {
    const S = this.S, src = S.town.smokes, N = 18, A = [], B = []; this.uCook = uniform(1); for (const [p, k, st] of src) for (let i = 0; i < N; i++) { A.push(p.x, p.y, p.z, k); B.push(i / N + Math.random() * 0.03, 0.8 + Math.random() * 0.5, 0.9 + Math.random() * 0.2, st || k < 0.45 ? 1 : 0); }
    if (A.length) {
      const g = quadGeo(A.length / 4, { iS: [new Float32Array(A), 4], iK: [new Float32Array(B), 4] }), s = attribute('iS', 'vec4'), k = attribute('iK', 'vec4'), P = wPuff({ s, k, t: uTime, w: uWind }), q = positionGeometry.xy, vp = cameraViewMatrix.mul(vec4(P.xyz, 1)), clip = cameraProjectionMatrix.mul(vec4(vp.xy.add(q.mul(P.w)), vp.z, 1));
      const C = varying(P.xyz), sh = shadowAt(env.shadow, C, vec3(0, 1, 0), screenCoordinate.xy, 0); const m = mat('smoke', clip, wPuffCol({ F: FT, q: varying(q), k: varying(k), s: varying(s.w), t: uTime, sh, vd: C.sub(uCamPos).normalize(), on: this.uCook })); m.blending = THREE.CustomBlending; m.blendSrc = THREE.OneFactor; m.blendDst = THREE.OneMinusSrcAlphaFactor; const o = new THREE.Mesh(g, m); o.frustumCulled = false; S.overlay.add(o); this.smoke = o;
    }
    // 柳絮:鏡頭四周 44×18×44 公尺的盒子裡循環飄
    const R = new Float32Array(fluff * 4); for (let i = 0; i < R.length; i++) R[i] = Math.random(); const g = quadGeo(fluff, { iR: [R, 4] }), r = attribute('iR', 'vec4');
    const wF = wgslFn(/* wgsl */`
fn qFluff(r: vec4f, t: f32, w: vec4f, c: vec3f) -> vec4f {
  let B = vec3f(44.0, 18.0, 44.0); let v = vec3f(w.x * w.z * 1.5, -0.10 + 0.10 * r.w, w.y * w.z * 1.5); let wob = vec3f(sin(t * 0.7 + r.x * 40.0), sin(t * 0.53 + r.y * 31.0) * 0.8, cos(t * 0.61 + r.z * 27.0)) * 0.55;
  let q = r.xyz * B + v * t + wob; let p = c + (fract((q - c) / B + 0.5) - 0.5) * B; return vec4f(p, 0.010 + 0.012 * r.w);
}`), P = wF({ r, t: uTime, w: uWind, c: uCamPos }), q = positionGeometry.xy, vp = cameraViewMatrix.mul(vec4(P.xyz, 1)), clip = cameraProjectionMatrix.mul(vec4(vp.xy.add(q.mul(P.w)), vp.z, 1)), C = varying(P.xyz); this.uFluff = uniform(1);
    const wFC = wgslFn(/* wgsl */`
fn qFluffCol(F: texture_2d<f32>, q: vec2f, P: vec3f, cam: vec3f, sh: f32, k: f32) -> vec4f {
  let d = distance(P, cam); let a = smoothstep(1.0, 0.2, length(q)) * smoothstep(23.0, 12.0, d) * smoothstep(1.2, 3.4, d) * smoothstep(0.0, 0.4, P.y) * k * 0.75; let L = textureLoad(F, vec2i(0, 0), 0).xyz; let E = textureLoad(F, vec2i(1, 0), 0).rgb; let fw = pow(clamp(dot(normalize(P - cam), L), 0.0, 1.0), 4.0);
  let c = vec3f(0.80, 0.79, 0.74) * (qIrr(F, vec3f(0.0, 1.0, 0.0)) * 0.8 + E * sh * (0.13 + 0.8 * fw)); return vec4f(c * a, a);
}`, [wIrr]), m = mat('fluff', clip, wFC({ F: FT, q: varying(q), P: C, cam: uCamPos, sh: shadowAt(env.shadow, C, vec3(0, 1, 0), screenCoordinate.xy, 0), k: this.uFluff })); m.blending = THREE.CustomBlending; m.blendSrc = THREE.OneFactor; m.blendDst = THREE.OneMinusSrcAlphaFactor; const o = new THREE.Mesh(g, m); o.frustumCulled = false; S.overlay.add(o); this.fluff = o; return this;
  }
  // 三餐前後炊煙最盛
  update(hour) { this.uFluff.value = hour > 6 && hour < 18.5 ? 1 : 0.25; const g = (c, w) => Math.exp(-(((hour - c) / w) ** 2)); this.uCook.value = 0.30 + 0.85 * Math.min(1, g(6.9, 1.1) + g(11.6, 0.9) + g(17.8, 1.2)); }
}
