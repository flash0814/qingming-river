// 水:即時波面(可拼接的多向波疊加)、平面倒影、隨深淺變化的濁水、岸邊與尾流泡沫。
import * as THREE from 'three/webgpu';
import { varying, vec2, vec3, vec4, float, texture, sampler, wgslFn, positionGeometry, attribute, uniform, uv, screenCoordinate } from 'three/tsl';
import { RIVER, RIVER_OUT, CREEK, MOAT, sampleLine, rng } from './layout.js';
import { FT, uTime, uCamPos, wFbm2, wNoise2, frame, SLOT } from '../core/frame.js';
import { env, clipOf, velocityOf, wIrr, wSkyRad, mrtOut, oct4 } from '../core/shade.js';
import { shadowAt } from '../core/shadow.js';
import { wSwell, K } from '../fx/state.js';

const L = 7.3, NW = 44;
function wavesWGSL() {
  const r = rng(77), W = [];
  while (W.length < NW) {
    const k = Math.pow(r(), 1.5) * 34 + 1.6, a = (r() + r() + r() - 1.5) * 2.5, kx = Math.round(k * Math.cos(a)), kz = Math.round(k * Math.sin(a)), n = Math.hypot(kx, kz); if (n < 1) continue;
    const kk = n * 2 * Math.PI / L, om = Math.sqrt(9.81 * kk + 0.000074 * kk ** 3), per = 2 * Math.PI / 40; // 40 秒循環
    W.push([kx, kz, Math.round(om / per) * per, r() * 6.283, 0.030 / Math.pow(n, 1.05)]);
  }
  return `array<vec4f, ${NW}>(${W.map(w => `vec4f(${w[0]}.0,${w[1]}.0,${w[2].toFixed(4)},${w[3].toFixed(4)})`).join(',')});\n var A = array<f32, ${NW}>(${W.map(w => w[4].toFixed(5)).join(',')})`;
}
const wWaves = wgslFn(/* wgsl */`
fn qWaves(uv: vec2f, t: f32) -> vec4f {
  var W = ${wavesWGSL()};
  var s = vec2f(0.0); var h = 0.0; var v = 0.0;
  for (var i = 0; i < ${NW}; i++) { let w = W[i]; let p = 6.2831853 * dot(w.xy, uv) - w.z * t + w.w; let a = A[i] * 0.16; h += a * sin(p); let g = a * cos(p) * 6.2831853 / ${L.toFixed(1)}; s += w.xy * g; }
  return vec4f(s, h, dot(s, s));
}`);

const wWater = wgslFn(/* wgsl */`
fn qWater(F: texture_2d<f32>, wt: texture_2d<f32>, ws: sampler, r0: texture_2d<f32>, r3: texture_2d<f32>, rs: sampler, rz: texture_depth_2d, hm: texture_2d<f32>, hs: sampler, sky: texture_2d<f32>, ss: sampler, wk: texture_2d<f32>, P: vec3f, flow: vec3f, cam: vec3f, rvp: mat4x4f, rinv: mat4x4f, mn: vec2f, sz: vec2f, sh: f32) -> mat4x4f {
  let t = textureLoad(F, vec2i(0,0), 0).w; let Ls = textureLoad(F, vec2i(0,0), 0).xyz; let E = textureLoad(F, vec2i(1,0), 0).rgb; let nightK = textureLoad(F, vec2i(24,0), 0).x;
  let toC = cam - P; let dist = length(toC); let V = toC / dist;
  let dx = dpdx(P.xz); let dy = dpdy(P.xz);
  // 兩相流動貼圖
  let T = 5.0; let f1 = fract(t / T); let f2 = fract(t / T + 0.5); let b = abs(f1 * 2.0 - 1.0); let fl = flow.xy;
  let o1 = fl * (f1 - 0.5) * T; let o2 = fl * (f2 - 0.5) * T; let j1 = floor(t / T) * vec2f(0.37, 0.71); let j2 = floor(t / T + 0.5) * vec2f(0.53, 0.29);
  let g = vec2f(-fl.y, fl.x) / max(length(fl), 0.05); let R = mat2x2f(normalize(fl + vec2f(1e-3, 0.0)).x, normalize(fl + vec2f(1e-3, 0.0)).y, -normalize(fl + vec2f(1e-3, 0.0)).y, normalize(fl + vec2f(1e-3, 0.0)).x);
  let p1 = (P.xz - o1); let p2 = (P.xz - o2);
  let a1 = textureSampleGrad(wt, ws, p1 / 7.3 + j1, dx / 7.3, dy / 7.3); let a2 = textureSampleGrad(wt, ws, p2 / 7.3 + j2, dx / 7.3, dy / 7.3);
  let c1 = textureSampleGrad(wt, ws, (p1.yx * vec2f(1.0, -1.0)) / 2.9 + j1, dx.yx / 2.9, dy.yx / 2.9); let c2 = textureSampleGrad(wt, ws, (p2.yx * vec2f(1.0, -1.0)) / 2.9 + j2, dx.yx / 2.9, dy.yx / 2.9);
  let wv0 = mix(a1, a2, b); let wc = mix(c1, c2, b);
  let rr = mat2x2f(0.809, 0.588, -0.588, 0.809); let e1 = textureSampleGrad(wt, ws, rr * p1 / 11.9 + j2, rr * dx / 11.9, rr * dy / 11.9); let e2 = textureSampleGrad(wt, ws, rr * p2 / 11.9 + j1, rr * dx / 11.9, rr * dy / 11.9); let ev = mix(e1, e2, b);
  let sel = smoothstep(0.30, 0.70, qFbm2(P.xz * 0.11 + 9.0, 3)); let wv = mix(wv0, vec4f(transpose(rr) * ev.xy, ev.zw), sel);
  let gust = 0.55 + 0.9 * qFbm2(P.xz * 0.045 - fl * t * 0.02 + vec2f(t * 0.02, 0.0), 3);
  let swirl = (qNoise2((P.xz - fl * t * 0.6) * 0.42) - 0.5) * 2.0;
  let wake = textureSampleLevel(wk, hs, (P.xz - mn) / sz, 0.0);
  var s = (wv.xy + vec2f(-wc.y, wc.x) * 0.55) * gust + vec2f(swirl, -swirl) * 0.018 + (wake.xy * 2.0 - 1.0) * step(0.001, wake.w) * 0.9;
  // 船:貼著船舷的碎沫、船首推開的人字浪
  var bf = 0.0; let bn = i32(textureLoad(F, vec2i(31, 0), 0).x);
  for (var i = 0; i < bn; i++) {
    let b0 = textureLoad(F, vec2i(32 + i * 2, 0), 0); let dd = P.xz - b0.xy; if (dot(dd, dd) > 3600.0) { continue; } let b1 = textureLoad(F, vec2i(33 + i * 2, 0), 0);
    let l = dot(dd, b0.zw); let sd = vec2f(-b0.w, b0.z); let a = dot(dd, sd); let sp = abs(b1.z); let u = clamp(l / b1.x, -1.0, 1.0); let hb = b1.y * sqrt(max(1.0 - pow(abs(u), 3.2), 0.0)); let over = max(abs(l) - b1.x, 0.0); let ds = length(vec2f(max(abs(a) - hb, 0.0), over));
    let nz = qNoise2((P.xz - fl * t * 0.4) * 1.9 + b1.w) * 0.7 + 0.3 * qNoise2(P.xz * 5.1 - vec2f(t * 0.6, 0.0)); bf += exp(-ds * mix(5.5, 2.2, clamp(sp, 0.0, 1.0))) * (0.16 + 0.75 * sp) * smoothstep(0.30, 0.75, nz);
    if (sp > 0.03) { let back = (b1.x - l * sign(b1.z)); if (back > 0.0) { let w = hb * 0.0 + b1.y * 0.55 + back * 0.36; let k = exp(-pow((abs(a) - w) / (0.35 + back * 0.05), 2.0)) * exp(-back * 0.035) * sp; let ph = (abs(a) - w) * 3.2; s += (sd * sign(a) * 0.8 - b0.zw * sign(b1.z) * 0.5) * k * cos(ph) * 0.55; bf += k * 0.35 * smoothstep(0.45, 0.8, nz); let mid = exp(-pow(a / (b1.y * 0.9), 2.0)) * smoothstep(0.0, 2.0, back - 2.0 * b1.x) * exp(-(back - 2.0 * b1.x) * 0.10); bf += mid * sp * 0.6 * smoothstep(0.4, 0.8, nz); s += vec2f(nz - 0.5, qNoise2(P.zx * 2.3 + t) - 0.5) * mid * sp * 0.5; } }
    s += normalize(dd + 1e-3) * exp(-ds * 1.1) * sin(ds * 7.0 - t * 2.4 + b1.w) * 0.035;
  }
  let edge = flow.z; s *= mix(0.35, 1.0, smoothstep(0.0, 2.2, edge)); let sw = qSwell(F, P.xz); s += sw.xy; bf += sw.z;
  let sv = max((wv.w + wc.w * 0.3) * gust * gust - dot(s, s), 0.0);
  let N = normalize(vec3f(-s.x, 1.0, -s.y));
  let nv = clamp(dot(N, V), 0.02, 1.0);
  // 遠處波面平均後的菲涅耳
  let fr = 0.02 + 0.98 * pow(1.0 - max(nv, 0.06 + 0.9 * sqrt(sv)), 5.0) ;
  // 倒影
  let q = rvp * vec4f(P, 1.0); var ruv = vec2f(q.x, -q.y) / q.w * 0.5 + 0.5;
  let vr = normalize(vec3f(V.x, 0.0, V.z) + vec3f(1e-4, 0.0, 0.0));
  let along = dot(s, vr.xz); let across = dot(s, vec2f(-vr.z, vr.x));
  let amp = clamp(3.2 / dist, 0.008, 0.42);
  ruv += vec2f(across * 0.55, along * 1.5) * amp;
  let cl = clamp(ruv, vec2f(0.002), vec2f(0.998)); let lod = 0.0;
  let st = vec2f(0.0, clamp(0.012 * (0.4 + 2.0 * sqrt(sv)), 0.0, 0.03));
  var rc = vec3f(0.0);
  for (var i = 0; i < 4; i++) { let uu = clamp(cl + st * (f32(i) - 1.5), vec2f(0.002), vec2f(0.998)); rc += textureSampleLevel(r0, rs, uu, lod).rgb + textureSampleLevel(r3, rs, uu, lod).rgb; }
  rc *= 0.25;
  let zr = textureLoad(rz, vec2i(cl * vec2f(textureDimensions(rz))), 0);
  let Rv = reflect(-V, N); let skyc = qSkyRad(sky, ss, normalize(vec3f(Rv.x, max(Rv.y, 0.02), Rv.z)));
  var refl = skyc;
  if (zr > 0.0) { let h4 = rinv * vec4f(cl.x * 2.0 - 1.0, 1.0 - cl.y * 2.0, zr, 1.0); let rp = h4.xyz / h4.w; let fd = distance(rp, vec3f(cam.x, -cam.y, cam.z)); let fg = textureLoad(F, vec2i(20,0), 0); let tr = exp(-fg.x * fd * 0.8); refl = mix(qSkyRad(sky, ss, normalize(vec3f(-V.x, 0.05, -V.z))), rc, tr); }
  // 濁水
  let hu = (P.xz - mn) / sz; let gh = select(textureSampleLevel(hm, hs, hu, 0.0).r, -clamp(flow.z * 0.22, 0.0, 1.7), any(hu < vec2f(0.0)) || any(hu > vec2f(1.0))); let dep = max(-gh, 0.0);
  let silt = qFbm2((P.xz - fl * t * 0.8) * 0.16, 3);
  let body = mix(vec3f(0.088, 0.086, 0.046), vec3f(0.150, 0.122, 0.066), silt);
  let bed = vec3f(0.17, 0.125, 0.072);
  let k = 1.0 - exp(-dep * 2.6 / max(V.y, 0.25)); let alb = mix(bed * 0.6, body, clamp(k, 0.0, 1.0));
  let nl = max(Ls.y, 0.0); let irr = qIrr(F, vec3f(0.0, 1.0, 0.0));
  let bk = textureLoad(F, vec2i(12,0), 0).w;
  let glow = pow(clamp(dot(-V, Ls) * 0.5 + 0.5, 0.0, 1.0), 3.0) * 0.25 + 0.85;
  var dcol = alb * E * sh * nl * 0.3183 * 1.15 * glow * (1.0 - fr); var acol = alb * irr * bk * (1.0 - fr);
  // 泡沫:岸邊、橋墩、尾流
  let fo = qFbm2((P.xz - fl * t * 0.9) * 2.6 + swirl, 4); let ln = 0.5 + 0.5 * sin(dep * 26.0 - t * 1.1 + fo * 5.0);
  let foam = clamp(smoothstep(0.56, 0.80, fo * (0.70 + 0.5 * exp(-dep * 5.0) + wake.z * 0.75)) * (exp(-dep * 4.2) * 0.35 * ln + wake.z * 0.95) + clamp(bf, 0.0, 1.0) * 0.85, 0.0, 1.0) * step(0.0, edge + 3.5);
  dcol = mix(dcol, vec3f(0.55, 0.53, 0.46) * E * sh * nl * 0.3183, foam * 0.75); acol = mix(acol, vec3f(0.55, 0.53, 0.46) * irr * bk, foam * 0.75);
  acol += refl * fr * (1.0 - foam * 0.7);
  // 陽光碎光
  let H = normalize(Ls + V); let nh = clamp(dot(N, H), 0.0, 1.0); let al = 0.0052 + sv * 0.7 + 0.0004 * dist; let al2 = clamp(al * al * 8.0 + 0.00006, 0.00006, 0.09);
  let D = al2 / (3.14159 * pow(nh * nh * (al2 - 1.0) + 1.0, 2.0)); let fh = 0.02 + 0.98 * pow(1.0 - clamp(dot(V, H), 0.0, 1.0), 5.0);
  dcol += E * sh * min(D * fh * 0.25 / max(nv, 0.12), 60.0) * step(0.0, Ls.y) * smoothstep(0.0, 0.05, Ls.y);
  // 火光、隕石映在水上
  let nf = i32(textureLoad(F, vec2i(${K.HEAD}, 0), 0).x); for (var i = 0; i < nf; i++) { let a = textureLoad(F, vec2i(${K.LIGHT} + i * 2, 0), 0); let b = textureLoad(F, vec2i(${K.LIGHT + 1} + i * 2, 0), 0); let d = a.xyz - P; let r2 = dot(d, d); let w = max(1.0 - r2 / (a.w * a.w * 9.0), 0.0); if (w <= 0.0) { continue; } let l = d / sqrt(r2); let q = max(dot(Rv, l), 0.0); acol += b.rgb * (w * w / (r2 + b.w)) * (pow(q, 60.0) * 1.3 + pow(q, 9.0) * 0.10 + alb * max(l.y, 0.0) * 0.3); }
  if (textureLoad(F, vec2i(${K.HEAD}, 0), 0).z > 0.5) { let a = textureLoad(F, vec2i(${K.BOLT}, 0), 0); let b = textureLoad(F, vec2i(${K.BOLT + 1}, 0), 0); let d = a.xyz - P; let r2 = dot(d, d); let l = d / sqrt(r2); let q = max(dot(Rv, l), 0.0); acol += b.rgb / (r2 + a.w) * (pow(q, 90.0) * 2.0 + pow(q, 12.0) * 0.12 + alb * max(l.y, 0.0) * 0.3); }
  return mat4x4f(vec4f(dcol, 1.0), vec4f(acol, 1.0), vec4f(N, foam), vec4f(0.0));
}`, [wFbm2, wNoise2, wIrr, wSkyRad, wSwell]);

export class Water {
  constructor(renderer, ground, { size = 512 } = {}) {
    this.renderer = renderer; this.ground = ground;
    this.waves = new THREE.RenderTarget(size, size, { type: THREE.HalfFloatType, depthBuffer: false, generateMipmaps: true, minFilter: THREE.LinearMipmapLinearFilter, magFilter: THREE.LinearFilter, wrapS: THREE.RepeatWrapping, wrapT: THREE.RepeatWrapping, anisotropy: 8 });
    const m = new THREE.NodeMaterial(); m.name = 'waves'; m.lights = m.fog = false; m.depthTest = m.depthWrite = false; m.blending = THREE.NoBlending; m.fragmentNode = wWaves({ uv: uv(), t: uTime.mod(40) });
    this.quad = new THREE.QuadMesh(m);
    // 倒影用的 MRT 與主畫面同格式,管線可以共用
    const depth = new THREE.DepthTexture(4, 4, THREE.FloatType); depth.minFilter = depth.magFilter = THREE.NearestFilter;
    const rt = this.rt = new THREE.RenderTarget(4, 4, { count: 4, depthTexture: depth, type: THREE.HalfFloatType, generateMipmaps: false });
    rt.textures.forEach(t => { t.minFilter = t.magFilter = THREE.LinearFilter; }); rt.textures[1].type = THREE.UnsignedByteType; rt.textures[2].format = THREE.RGFormat;
    this.cam = new THREE.PerspectiveCamera(); this.cam.coordinateSystem = THREE.WebGPUCoordinateSystem; this.cam._reversedDepth = true; this.cam.matrixAutoUpdate = false;
    this.uVP = uniform(new THREE.Matrix4()); this.uInv = uniform(new THREE.Matrix4());
    const w0 = new THREE.DataTexture(new Uint8Array([128, 128, 0, 0]), 1, 1); w0.needsUpdate = true; this.wakeTex = w0; this.wake = texture(w0);
    this.group = new THREE.Group(); this.scale = 0.5;
  }

  build(scene) {
    const G = this.ground, m = new THREE.NodeMaterial(); m.name = 'water'; m.lights = m.fog = false;
    const wp = positionGeometry; m.vertexNode = clipOf(wp); const P = varying(wp), flow = varying(attribute('flow', 'vec3'));
    m.fragmentNode = mrtOut(() => {
      const sh = shadowAt(env.shadow, P, vec3(0, 1, 0), screenCoordinate.xy, 1);
      const r = wWater({ F: FT, wt: texture(this.waves.texture), ws: sampler(this.waves.texture), r0: texture(this.rt.textures[0]), r3: texture(this.rt.textures[3]), rs: sampler(this.rt.textures[0]), rz: texture(this.rt.depthTexture), hm: texture(G.heightTex), hs: sampler(G.heightTex), sky: texture(env.sky), ss: sampler(env.sky), wk: this.wake, P, flow, cam: uCamPos, rvp: this.uVP, rinv: this.uInv, mn: vec2(G.min.x, G.min.y), sz: vec2(G.size.x, G.size.y), sh }).toVar();
      return [r.element(0), oct4(vec3(0, 1, 0), 0.05), vec4(velocityOf(wp, wp), 0, 1), r.element(1)];
    });
    const strip = (pts, speed, y, pad, skip = 0, step = 3) => {
      const l = sampleLine(pts, step).filter(p => p[5] >= skip), C = 14, pos = [], fl = [], idx = [];
      l.forEach((p, i) => { const hw = p[2] / 2 + pad; for (let c = 0; c <= C; c++) { const u = c / C * 2 - 1, uu = Math.sign(u) * Math.pow(Math.abs(u), 0.8), o = uu * hw, e = hw - pad - Math.abs(o), v = speed * (18 / Math.max(12, p[2])) * (0.25 + 0.75 * Math.max(0, 1 - Math.pow(Math.abs(o) / (p[2] / 2 + 1), 3))); pos.push(p[0] - p[4] * o, y, p[1] + p[3] * o); fl.push(-p[3] * v, -p[4] * v, e); } if (i) for (let c = 0; c < C; c++) { const a = (i - 1) * (C + 1) + c, b = a + C + 1; idx.push(a, a + 1, b, a + 1, b + 1, b); } });
      const g = new THREE.BufferGeometry(); g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3)); g.setAttribute('flow', new THREE.Float32BufferAttribute(fl, 3)); g.setIndex(idx); g.computeBoundingSphere();
      const mesh = new THREE.Mesh(g, m); mesh.matrixAutoUpdate = false; m.side = THREE.DoubleSide; this.group.add(mesh);
    };
    strip(RIVER, 1.0, 0, 5); for (const L of RIVER_OUT) strip(L, 1.0, 0, 5, Math.hypot(L[1][0] - L[0][0], L[1][1] - L[0][1]) - 2, 9); strip(CREEK, 0.35, -0.012, 3.5); strip(MOAT, 0.12, -0.008, 4);
    scene.add(this.group); this.probe = [RIVER, CREEK, MOAT, ...RIVER_OUT].flatMap((l, i) => sampleLine(l, i > 2 ? 60 : 14).map(p => [p[0], p[1], i > 2 ? 60 : p[2] / 2 + 10])); this.fr = new THREE.Frustum(); this.fm = new THREE.Matrix4(); this.sp = new THREE.Sphere(); this.lp = new THREE.Vector3(1e9, 0, 0); this.lf = new THREE.Vector3(); this.n = 0;
  }

  // boats:[{ x, z, yaw, L, B, speed, phase }]
  setBoats(list) { const n = Math.min(46, list.length); frame.set(SLOT.BOATN, n, 0, 0, 0); for (let i = 0; i < n; i++) { const b = list[i]; frame.set(SLOT.BOAT + i * 2, b.x, b.z, Math.sin(b.yaw), Math.cos(b.yaw)); frame.set(SLOT.BOAT + i * 2 + 1, b.L / 2, b.B / 2, b.speed ?? 0, b.phase ?? i * 1.7); } }

  setSize(w, h) { const a = Math.max(8, Math.round(w * this.scale)), b = Math.max(8, Math.round(h * this.scale)); if (this.rt.width !== a || this.rt.height !== b) this.rt.setSize(a, b); }

  render(scene, main) {
    const r = this.renderer, cp = main.position, fw = main.getWorldDirection(new THREE.Vector3()); r.setRenderTarget(this.waves); this.quad.render(r);
    // 看不到水就不畫;看得到也隔幀畫(取樣用的是畫的當下的矩陣,所以不會滑動)
    this.fr.setFromProjectionMatrix(this.fm.multiplyMatrices(main.projectionMatrix, main.matrixWorldInverse), THREE.WebGPUCoordinateSystem, true); let see = false; for (const p of this.probe) { this.sp.center.set(p[0], 0, p[1]); this.sp.radius = p[2]; if (this.fr.intersectsSphere(this.sp)) { see = true; break; } } this.group.visible = see; if (!see) { this.n = 0; return; }
    const cut = this.lp.distanceToSquared(cp) > 9 || this.lf.dot(fw) < 0.99; this.lp.copy(cp); this.lf.copy(fw); if (!cut && this.n++ > 2 && this.n & 1) return;
    // 以水面(y=0)鏡射的虛擬鏡頭
    const c = this.cam, e = main.matrixWorld.elements, V = THREE.Vector3;
    const pos = new V(e[12], -e[13], e[14]), z = new V(e[8], -e[9], e[10]), upR = new V(e[4], -e[5], e[6]);
    const x = new V().crossVectors(upR, z).normalize(), y = new V().crossVectors(z, x);
    c.matrixWorld.makeBasis(x, y, z).setPosition(pos); c.matrixWorldInverse.copy(c.matrixWorld).invert();
    c.fov = main.fov; c.aspect = main.aspect; c.near = main.near; c.far = main.far; c.zoom = main.zoom; c.updateProjectionMatrix();
    // 斜切近平面,去掉水面以下(反向深度:clip.z = clip.w − k·dot(C, v))
    const n = new V(0, 1, 0).transformDirection(c.matrixWorldInverse), p0 = new V(pos.x, 0.0, pos.z).applyMatrix4(c.matrixWorldInverse), d = -n.dot(p0), P = c.projectionMatrix.elements;
    const th = 1 / P[5], tw = 1 / P[0]; let mx = 1e-4; for (const sx of [-1, 1]) for (const sy of [-1, 1]) mx = Math.max(mx, n.x * sx * tw + n.y * sy * th - n.z);
    const k = 0.999 / mx; P[2] = -k * n.x; P[6] = -k * n.y; P[10] = -1 - k * n.z; P[14] = -k * (d + 0.02);
    c.projectionMatrixInverse.copy(c.projectionMatrix).invert();
    this.uVP.value.multiplyMatrices(c.projectionMatrix, c.matrixWorldInverse); this.uInv.value.copy(this.uVP.value).invert();
    this.group.visible = false; r.setRenderTarget(this.rt); r.render(scene, c); this.group.visible = true;
  }
}
