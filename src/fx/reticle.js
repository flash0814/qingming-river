// 選落點時投在地上的準圈:內圈是這個等級會全毀的範圍,裡面深一點的那塊是坑;外圈虛線是其他幾顆會散開到多遠。照深度貼在朝上的面:地面、屋頂、河面。範圍靠邊界那條線和往內收的光圈表示,底色只有淡淡一層,牆面與房子不染色。
// 半徑從 9 公尺到三百多公尺用同一套:線寬隨內圈變粗,但在畫面上至少三個像素;依「一個像素落在地上有多寬」算,線上再立起不到一公尺的亮邊,貼著地面斜看也不會斷。
import * as THREE from 'three/webgpu';
import { texture, uniform, screenCoordinate, positionGeometry, vec4, wgslFn } from 'three/tsl';
import { uCamPos, uTime } from '../core/frame.js';
import { wWorld, wUnoct } from '../core/pipeline.js';

const NH = 256;   // 繞一圈量幾個點的高度
const wRet = wgslFn(/* wgsl */`
fn qRet(dt: texture_depth_2d, nt: texture_2d<f32>, ht: texture_2d<f32>, px: vec2f, inv: mat4x4f, cam: vec3f, C: vec4f, R: vec4f, ex: f32, t: f32) -> vec4f {
  if (R.w < 0.003) { return vec4f(0.0); } let dim = vec2f(textureDimensions(dt)); let z = textureLoad(dt, vec2i(px), 0); let two = R.y > R.x * 1.02; let k0 = R.x / 9.0; let pu = 0.5 + 0.5 * sin(t * 4.2); var k = 0.0; var o = 0.0; var fill = 0.0; var dark = 0.0; var up = 0.0; var far = 1e5;
  if (z > 0.0) {
    let P = qWorld(px / dim, z, inv); let v = P.xz - C.xz; let d = length(v); let V = P - cam; far = length(V);
    if (d < max(R.x, R.y) * 1.05 + 3.0 && abs(P.y - C.y) < max(26.0, R.y * 0.3)) {
      // 隔壁像素的視線落在同一個面上的哪裡:沿半徑、沿圓周各跨多寬
      let n0 = qUnoct(textureLoad(nt, vec2i(px), 0).xy); let n = select(n0, vec3f(0.0, 1.0, 0.0), n0.y > 0.93); let e = v / max(d, 1e-3); let f = vec2f(-e.y, e.x); let h = abs(dot(V, n)); let a = qWorld((px + vec2f(1.0, 0.0)) / dim, z, inv) - cam; let b = qWorld((px + vec2f(0.0, 1.0)) / dim, z, inv) - cam;
      let A = (a * h / max(abs(dot(a, n)), 1e-4) - V).xz; let B = (b * h / max(abs(dot(b, n)), 1e-4) - V).xz; let w = clamp(length(vec2f(dot(A, e), dot(B, e))), 0.004, R.x * 0.2); let s = clamp(length(vec2f(dot(A, f), dot(B, f))), 0.004, R.x * 0.2);
      let fat = 1.8 * max(1.0, dim.y / 1000.0); let base = 0.10 * pow(k0, 0.4); let line = max(base, w * fat); let side = max(base, s * fat); let an = atan2(v.y, v.x) * 0.15915494 + 0.5; let di = abs(d - R.x);
      // 內圈:實線、四道朝內的短劃、一圈往內收的光、圓心
      k = 1.0 - smoothstep(line - w * 0.7, line + w * 0.7, di); let q = abs(fract(an * 4.0 - t * 0.05) - 0.5) * 1.5707963 * d; k = max(k, (1.0 - smoothstep(side - s * 0.7, side + s * 0.7, q)) * step(R.x - 2.3 * pow(k0, 0.7), d) * step(d, R.x));
      let u = fract(t * 0.5 * pow(k0, -0.3)); let r = d - R.x * (1.0 - u); k = max(k, smoothstep(0.0, 0.12, u) * (1.0 - smoothstep(0.88, 1.0, u)) * max(0.85 * (1.0 - smoothstep(line * 0.8 - w * 0.7, line * 0.8 + w * 0.7, abs(r))), 0.16 * step(0.0, r) * pow(clamp(1.0 - r / (R.x * 0.10), 0.0, 1.0), 2.0))); k = max(k, 1.0 - smoothstep(-w * 0.7, w * 0.7, d - max(R.x * 0.036, w * 3.0)));
      // 底色:裡面六成是坑,深一點
      fill = (0.017 + 0.034 * (1.0 - smoothstep(R.x * 0.57, R.x * 0.61 + w, d))) * (0.75 + 0.25 * pu) * step(d, R.x);
      // 外圈:R.z 段虛線,遠到分不開時融成淡淡的實線
      let dr = abs(d - R.y); if (two) { let g = clamp(s * R.z / (6.2831853 * R.y), 0.002, 0.5); o = (1.0 - smoothstep(line - w * 0.7, line + w * 0.7, dr)) * mix(1.0 - smoothstep(0.29 - g, 0.29 + g, abs(fract(an * R.z + t * 0.12) - 0.5)), 0.5, smoothstep(0.25, 0.5, g)); }
      // 線的兩側壓暗一道,亮的沙地、暗的屋瓦上都看得清
      dark = 0.5 * max(1.0 - smoothstep(line, line * 2.6 + w, di), o * 0.8); up = smoothstep(0.35, 0.75, n0.y);
    }
  }
  // 線上立起的亮邊:視線穿過圈子這個圓筒的兩點,離那裡的地面(ht)不到一公尺就淡完
  var veil = 0.0; let D = normalize(qWorld(px / dim, 0.002, inv) - cam); let c0 = cam.xz - C.xz; let qa = max(dot(D.xz, D.xz), 1e-6); let qb = dot(c0, D.xz);
  for (var i = 0; i < 2; i++) { if (i == 1 && !two) { break; } let r = select(R.x, R.y, i == 1); let q = qb * qb - qa * (dot(c0, c0) - r * r); if (q <= 0.0) { continue; } let sq = sqrt(q); let H = 0.35 + 0.012 * R.x;
    for (var j = 0; j < 2; j++) { let tt = (select(-sq, sq, j == 1) - qb) / qa; if (tt < 0.5 || tt > far) { continue; } let Q = cam + D * tt; let l = Q.xz - C.xz; let an = atan2(l.y, l.x) * 0.15915494 + 0.5; let m = f32(textureDimensions(ht).x); let i0 = i32(an * m); let y = (Q.y - mix(textureLoad(ht, vec2i(i0 % i32(m), i), 0).x, textureLoad(ht, vec2i((i0 + 1) % i32(m), i), 0).x, fract(an * m))) / H; if (y < -1.0 || y > 1.0) { continue; } var g = pow(1.0 - abs(y), 1.8) * min(r * sqrt(qa) / sq, 2.5) * smoothstep(0.5, 8.0, tt); if (i == 1) { g *= 0.7 * (1.0 - smoothstep(0.27, 0.31, abs(fract(an * R.z + t * 0.12) - 0.5))); } veil += g; } }
  let c = max(k, o) * up; let tint = fill * up * (1.0 - c); let g = min(veil * 0.5, 0.75) * (0.85 + 0.15 * pu); let col = mix(vec3f(1.0, 0.10, 0.02), vec3f(1.0, 0.36, 0.07), clamp(k * 0.5 + o * 0.6 + pu * 0.4, 0.0, 1.0)); return vec4f(((col * c + vec3f(0.62, 0.10, 0.03) * tint) * (1.0 - g) + vec3f(1.0, 0.24, 0.05) * g) * R.w * 1.3 / max(ex, 1e-4), (1.0 - (1.0 - max(c * 0.94, dark * up)) * (1.0 - tint) * (1.0 - g * 0.8)) * R.w);
}`, [wWorld, wUnoct]);

export class Reticle {
  constructor(S) { this.S = S; this.C = uniform(new THREE.Vector4()); this.R = uniform(new THREE.Vector4(9, 9, 46, 0)); this.k = 0; this.at = null; this.r = this.far = 9; const h = this.h = new THREE.DataTexture(new Float32Array(NH * 2), NH, 2, THREE.RedFormat, THREE.FloatType); const m = new THREE.NodeMaterial(); m.name = 'reticle'; m.lights = m.fog = false; m.transparent = true; m.depthTest = m.depthWrite = false; m.vertexNode = vec4(positionGeometry.xy, 0, 1); m.fragmentNode = wRet({ dt: texture(S.pipe.depth), nt: texture(S.pipe.g.textures[1]), ht: texture(h), px: screenCoordinate.xy, inv: S.pipe.u.inv, cam: uCamPos, C: this.C, R: this.R, ex: S.pipe.u.ex, t: uTime }); m.blending = THREE.CustomBlending; m.blendSrc = THREE.OneFactor; m.blendDst = THREE.OneMinusSrcAlphaFactor; const o = this.o = new THREE.Mesh(new THREE.PlaneGeometry(2, 2), m); o.frustumCulled = false; o.renderOrder = 6; o.visible = false; S.overlay.add(o); }
  // p:落點(null 就收起來);r 全毀半徑、far 散布半徑(0 = 只有一顆)
  show(p, r = 9, far = 0) { this.at = p; if (!p) return; const R = this.R.value; this.C.value.set(p.x, p.y, p.z, 0); this.r = r; this.far = far || r; if (this.k < 0.01) { R.x = r; R.y = this.far; } R.z = Math.round(7.4 * Math.sqrt(this.far)); }
  // 調大小、顆數時圈子跟著撐開或收回
  update(dt) { const R = this.R.value, e = 1 - Math.exp(-dt * 14); this.k += ((this.at ? 1 : 0) - this.k) * e; R.x += (this.r - R.x) * e; R.y += (this.far - R.y) * e; R.w = this.k; if (!(this.o.visible = this.k > 0.01)) return;
    const C = this.C.value, H = this.h.image.data, nav = this.S.life.nav; for (let i = 0; i < NH; i++) { const a = (i / NH - 0.5) * Math.PI * 2, c = Math.cos(a), s = Math.sin(a); H[i] = Math.max(0, nav.y(C.x + c * R.x, C.z + s * R.x)); H[NH + i] = Math.max(0, nav.y(C.x + c * R.y, C.z + s * R.y)); } this.h.needsUpdate = true; }   // 兩圈經過的地方各多高:亮邊要貼著地面、橋面、水面
}
