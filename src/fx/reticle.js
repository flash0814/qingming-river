// 選落點時投在地上的準圈:內圈是火球大小,外圈虛線是其他幾顆會散開的範圍。照深度貼在地面、屋頂、河面上。
import * as THREE from 'three/webgpu';
import { texture, uniform, screenCoordinate, positionGeometry, vec4, wgslFn } from 'three/tsl';
import { uCamPos, uTime } from '../core/frame.js';
import { wWorld, wUnoct } from '../core/pipeline.js';

const wRet = wgslFn(/* wgsl */`
fn qRet(dt: texture_depth_2d, nt: texture_2d<f32>, px: vec2f, inv: mat4x4f, cam: vec3f, C: vec4f, R: vec4f, ex: f32, t: f32) -> vec4f {
  let dim = vec2f(textureDimensions(dt)); let z = textureLoad(dt, vec2i(px), 0); if (z <= 0.0 || R.w < 0.003) { return vec4f(0.0); } let P = qWorld(px / dim, z, inv); let v = P.xz - C.xz; let d = length(v); if (d > max(R.x, R.y) * 1.1 + 2.0 || abs(P.y - C.y) > 26.0) { return vec4f(0.0); }
  let w = max(distance(P, cam) * 1.5 / dim.y, 0.02); let an = atan2(v.y, v.x) * 0.15915494 + 0.5; let pu = 0.5 + 0.5 * sin(t * 4.2); let line = 0.10 + w;
  // 內圈:實線加四道朝內的短劃,一圈往內收的光
  var a = smoothstep(line + w, line - w * 0.4, abs(d - R.x)); let q = fract(an * 4.0 - t * 0.05) - 0.5; a = max(a, smoothstep(line * 1.3 + w, line * 1.3 - w * 0.4, abs(q) / 4.0 * 6.2831853 * d) * step(R.x * 0.72, d) * step(d, R.x * 1.0)); let c = fract(-t * 0.55); a = max(a, 0.55 * smoothstep(0.5 + w, 0.0, abs(d - R.x * (1.0 - fract(t * 0.55)))) * fract(t * 0.55)); a = max(a, smoothstep(0.42 + w, 0.30, d));
  let glow = 0.16 * smoothstep(R.x, 0.0, d) * (0.6 + 0.4 * pu);
  // 外圈:虛線
  var o = 0.0; if (R.y > R.x + 1.0) { o = 0.75 * smoothstep(line + w, line - w * 0.4, abs(d - R.y)) * smoothstep(0.32, 0.26, abs(fract(an * 36.0 + t * 0.12) - 0.5)); }
  let k = clamp(max(a, o) + glow, 0.0, 1.0) * R.w * smoothstep(0.35, 0.75, qUnoct(textureLoad(nt, vec2i(px), 0).xy).y);   // 只畫在朝上的面,牆與橋側才不會拉出直條
  let col = mix(vec3f(1.0, 0.10, 0.02), vec3f(1.0, 0.34, 0.06), clamp(a * 0.5 + pu * 0.4, 0.0, 1.0)); return vec4f(col * k * 1.25 / max(ex, 1e-4), k * 0.94);
}`, [wWorld, wUnoct]);

export class Reticle {
  constructor(S) { this.S = S; this.C = uniform(new THREE.Vector4()); this.R = uniform(new THREE.Vector4(10, 0, 0, 0)); this.k = 0; this.at = null; const m = new THREE.NodeMaterial(); m.name = 'reticle'; m.lights = m.fog = false; m.transparent = true; m.depthTest = m.depthWrite = false; m.vertexNode = vec4(positionGeometry.xy, 0, 1); m.fragmentNode = wRet({ dt: texture(S.pipe.depth), nt: texture(S.pipe.g.textures[1]), px: screenCoordinate.xy, inv: S.pipe.u.inv, cam: uCamPos, C: this.C, R: this.R, ex: S.pipe.u.ex, t: uTime }); m.blending = THREE.CustomBlending; m.blendSrc = THREE.OneFactor; m.blendDst = THREE.OneMinusSrcAlphaFactor; const o = this.o = new THREE.Mesh(new THREE.PlaneGeometry(2, 2), m); o.frustumCulled = false; o.renderOrder = 6; o.visible = false; S.overlay.add(o); }
  // p:落點(null 就收起來);r 內圈、far 外圈半徑(0 = 只有一顆)
  show(p, r = 10, far = 0) { this.at = p; if (p) { this.C.value.set(p.x, p.y, p.z, 0); this.R.value.x = r; this.R.value.y = far; } }
  update(dt) { this.k += ((this.at ? 1 : 0) - this.k) * Math.min(1, dt * 14); this.R.value.w = this.k; this.o.visible = this.k > 0.01; }
}
