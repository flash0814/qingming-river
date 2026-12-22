// 隨風的布:酒旗、布幔、傘緣,以及掛著或立著的招牌。頂點帶擺動量,在著色器裡照風飄。
import * as THREE from 'three/webgpu';
import { varying, attribute, vec2, vec3, vec4, float, texture, sampler, wgslFn, positionGeometry, normalGeometry, frontFacing } from 'three/tsl';
import { lit, clipOf } from '../core/shade.js';
import { depthMaterial } from '../core/shadow.js';
import { mats, wLayerC, wLayerN, LAYER, TILE } from '../core/materials.js';
import { FT, uTime, uWind, wNoise2, wFbm2 } from '../core/frame.js';
import { wShock } from '../fx/state.js';
import { V3 } from './kit.js';

export const wWindCloth = wgslFn(/* wgsl */`
fn qWindCloth(p: vec3f, n: vec3f, sway: f32, ph: f32, t: f32, w: vec4f) -> vec3f {
  if (sway <= 0.0) { return p; }
  let d = vec3f(w.x, 0.0, w.y); let g = qNoise2(p.xz * 0.06 - w.xy * t * 0.35) * 0.9 + 0.25;
  let a = t * (2.1 + w.z * 1.6) + ph + dot(p, vec3f(1.1, 2.3, 0.9)) * 1.4;
  let f = sin(a) * 0.55 + sin(a * 1.93 + 1.3) * 0.30 + sin(a * 3.7 + ph) * 0.12;
  let s2 = sway * sway;
  return p + (d * (0.55 * g * dot(d, n) * dot(d, n) + 0.12 * g) + n * f * 0.24 * (0.4 + g)) * w.z * s2 * 0.9 + vec3f(0.0, 0.05 * g * w.z * s2, 0.0);
}`, [wNoise2]);

const wClothSurf = () => wgslFn(/* wgsl */`
fn qCloth(tc: texture_2d_array<f32>, s: sampler, at: texture_2d<f32>, uv: vec2f, sg: vec4f, col: vec3f, pat: f32, sz: vec2f, P: vec3f, ff: f32) -> vec4f {
  let m = uv * sz; let dx = dpdx(m) / 0.5; let dy = dpdy(m) / 0.5; let dux = dpdx(uv); let duy = dpdy(uv);
  let wv = qLayerC(tc, s, m / 0.5, ${LAYER.linen}, dx, dy); let g = clamp(dot(wv, vec3f(0.333)) / 0.62, 0.5, 1.4);
  var c = col; let big = qFbm2(m * 1.3 + col.xy * 37.0, 3);
  if (pat > 0.5 && pat < 1.5) { let q = fract(uv.x * 2.5); c = select(vec3f(0.60, 0.57, 0.49), vec3f(0.052, 0.082, 0.118), q < 0.5); }
  if (pat > 1.5 && pat < 2.5) { let e = min(min(uv.x, 1.0 - uv.x) * sz.x, min(uv.y, 1.0 - uv.y) * sz.y); c = mix(vec3f(0.06, 0.04, 0.03), c, smoothstep(0.018, 0.024, e) * (1.0 - smoothstep(0.045, 0.05, e) * (1.0 - smoothstep(0.055, 0.06, e)))); }
  if (sg.z > sg.x) {
    let a = vec2f(select(1.0 - uv.x, uv.x, ff > 0.5), uv.y); let k = mix(sg.xy, sg.zw, clamp((a - 0.08) / 0.84, vec2f(0.0), vec2f(1.0)));
    let ink = textureSampleGrad(at, s, k, abs(dux) * (sg.zw - sg.xy), abs(duy) * (sg.zw - sg.xy)).r * step(abs(a.x - 0.5), 0.42) * step(abs(a.y - 0.5), 0.42);
    let dark = step(dot(c, vec3f(0.333)), 0.14); c = mix(c, mix(vec3f(0.022, 0.018, 0.015), vec3f(0.62, 0.52, 0.33), dark), smoothstep(0.25, 0.65, ink) * (0.80 + 0.2 * big));
  }
  c *= g * (0.78 + 0.40 * big); return vec4f(c, 0.92);
}`, [wLayerC(), wFbm2]);

export class Cloth {
  constructor() { this.p = []; this.n = []; this.uv = []; this.c = []; this.sg = []; this.x = []; this.i = []; this.signs = {}; }
  async load(base) { this.signs = await (await fetch(`${base}/signs.json`)).json(); const b = await createImageBitmap(await (await fetch(`${base}/signs.png`)).blob(), { colorSpaceConversion: 'none' }); const t = this.tex = new THREE.Texture(b); t.generateMipmaps = true; t.minFilter = THREE.LinearMipmapLinearFilter; t.anisotropy = 8; t.flipY = false; t.needsUpdate = true; }
  // f(u,v)→Vector3(區域);M:放置矩陣;sway(u,v):擺動量;sign:招牌代號;pat:0 素 1 直條 2 框
  sheet(f, nu, nv, { M = null, color = [0.6, 0.57, 0.49], sway = null, sign = null, pat = 0, size = [1, 1], phase = Math.random() * 6 } = {}) {
    const o = this.p.length / 3, S = nu + 1, sg = sign ? this.signs[sign] : null, nm = M ? new THREE.Matrix3().setFromMatrix4(M) : null;
    for (let j = 0; j <= nv; j++) for (let i = 0; i <= nu; i++) { const u = i / nu, v = j / nv, p = f(u, v), a = f(Math.min(1, u + 0.02), v).sub(f(Math.max(0, u - 0.02), v)), b = f(u, Math.min(1, v + 0.02)).sub(f(u, Math.max(0, v - 0.02))), n = V3().crossVectors(b, a).normalize(); if (M) { p.applyMatrix4(M); n.applyMatrix3(nm).normalize(); } this.p.push(p.x, p.y, p.z); this.n.push(n.x, n.y, n.z); this.uv.push(u, v); this.c.push(...color); this.sg.push(...(sg ? sg.slice(0, 4) : [0, 0, 0, 0])); this.x.push(sway ? sway(u, v) : 0, phase, pat, size[0], size[1]); }
    for (let j = 0; j < nv; j++) for (let i = 0; i < nu; i++) { const a = o + j * S + i; this.i.push(a, a + S, a + 1, a + 1, a + S, a + S + 1); }
  }
  build(scene, casters) {
    const g = new THREE.BufferGeometry(), A = (n, d, k) => g.setAttribute(n, new THREE.Float32BufferAttribute(d, k)); A('position', this.p, 3); A('normal', this.n, 3); A('uv', this.uv, 2); A('tint', this.c, 3); A('sg', this.sg, 4);
    const x = this.x, n = x.length / 5, a = new Float32Array(n * 3), b = new Float32Array(n * 2); for (let k = 0; k < n; k++) { a.set([x[k * 5], x[k * 5 + 1], x[k * 5 + 2]], k * 3); b.set([x[k * 5 + 3], x[k * 5 + 4]], k * 2); } A('sw', a, 3); A('sz', b, 2); g.setIndex(this.i);
    const m = new THREE.NodeMaterial(); m.name = 'cloth'; m.lights = m.fog = false; m.side = THREE.DoubleSide; const sw = attribute('sw', 'vec3');
    const mk = t => wWindCloth({ p: positionGeometry, n: normalGeometry, sway: sw.x, ph: sw.y, t, w: uWind }), sk = back => wShock({ F: FT, p: positionGeometry, amp: sw.x.mul(1.1), back }); const wp = mk(uTime).add(sk(float(0))), pv = mk(uTime.sub(1 / 60)).add(sk(float(1 / 60))); m.vertexNode = clipOf(wp);
    const P = varying(wp), N = varying(normalGeometry); const s = wClothSurf()({ tc: texture(mats.c), s: sampler(mats.c), at: texture(this.tex), uv: varying(attribute('uv', 'vec2')), sg: varying(attribute('sg', 'vec4')), col: varying(attribute('tint', 'vec3')), pat: varying(sw.z), sz: varying(attribute('sz', 'vec2')), P, ff: float(frontFacing) }).toVar();
    m.fragmentNode = lit({ wp, prev: pv, albedo: s.xyz, normal: N, rough: s.w, trans: float(0.55), flip: true });
    const o = new THREE.Mesh(g, m); o.frustumCulled = false; o.matrixAutoUpdate = false; scene.add(o); this.mesh = o; const c = new THREE.Mesh(g, depthMaterial(clipOf(wp))); c.frustumCulled = false; c.matrixAutoUpdate = false; casters.add(c); return o;
  }
}
