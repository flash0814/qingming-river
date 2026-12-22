// 瓦頂。近看是逐片的仰瓦與筒瓦(實例化),遠看換成帶瓦紋的曲面。兩者用同一套格號取色,切換時不跳色。
import * as THREE from 'three/webgpu';
import { varying, attribute, vec2, vec3, vec4, float, wgslFn, positionGeometry, normalGeometry, positionWorld } from 'three/tsl';
import { lit, clipOf } from '../core/shade.js';
import { depthMaterial } from '../core/shadow.js';
import { wCommon, wFbm2 } from '../core/frame.js';
import { V3 } from './kit.js';

export const TW = 0.235, TL = 0.27;       // 一列瓦寬、一片瓦露出長度

const wTileCol = wgslFn(/* wgsl */`
fn qTileCol(cell: vec2f, P: vec3f, up: f32) -> vec4f {
  let h = qHash21(cell + 3.7); let h2 = qHash21(cell.yx * 1.7 + 11.3);
  var c = mix(vec3f(0.112, 0.103, 0.093), vec3f(0.185, 0.165, 0.142), h); c = mix(c, vec3f(0.185, 0.128, 0.092), step(0.90, h2) * 0.7);
  let n = qFbm2(P.xz * 0.55 + P.y * 0.3, 4); let m = qFbm2(P.xz * 3.1 + P.y, 3);
  c *= 0.72 + 0.56 * n; c = mix(c, vec3f(0.115, 0.125, 0.055), smoothstep(0.55, 0.78, n * 0.6 + m * 0.5) * 0.55); c = mix(c, vec3f(0.33, 0.31, 0.27), smoothstep(0.62, 0.8, m) * 0.28 * up);
  return vec4f(c, 0.80 - 0.12 * h2);
}`, [wCommon, wFbm2]);

function tileGeometry() {
  const P = [], N = [], K = [], I = []; const add = (x, y, z, n, k) => { P.push(x, y, z); N.push(...n); K.push(k); return P.length / 3 - 1; };
  const z0 = -TL * 0.5 - 0.02, z1 = TL * 0.5 + 0.012, lip = 0.020;
  const strip = (pts, k) => { // pts:[x, y, nx, ny]
    const a = pts.map(p => add(p[0], p[1], z0, [p[2], p[3], 0.05], k * 0.86)), b = pts.map(p => add(p[0], p[1] + lip, z1, [p[2], p[3], 0.05], k));
    for (let i = 0; i < pts.length - 1; i++) I.push(a[i], b[i], b[i + 1], a[i], b[i + 1], a[i + 1]);
    const c = pts.map(p => add(p[0], p[1] + lip, z1, [0, 0, 1], k * 0.75)), d = pts.map(p => add(p[0], p[1] - 0.012, z1, [0, 0, 1], k * 0.35));
    for (let i = 0; i < pts.length - 1; i++) I.push(c[i], d[i], d[i + 1], c[i], d[i + 1], c[i + 1]);
  };
  const w = TW / 2; strip([[-w, 0.030, 0.42, 0.9], [-w * 0.4, 0.004, 0.16, 0.98], [w * 0.4, 0.004, -0.16, 0.98], [w, 0.030, -0.42, 0.9]], 0.62);
  const r = 0.066, cx = w; // 筒瓦蓋在兩列仰瓦的縫上
  const arc = [-1.35, -0.62, 0, 0.62, 1.35].map(a => [cx + r * Math.sin(a), 0.018 + r * 0.95 * Math.cos(a), Math.sin(a), Math.cos(a)]); strip(arc, 1.0);
  const e = add(cx, 0.018 + lip, z1 + 0.002, [0, 0, 1], 0.55), f = arc.map(p => add(p[0], p[1] + lip, z1 + 0.002, [0, 0, 1], 0.8)); for (let i = 0; i < f.length - 1; i++) I.push(e, f[i + 1], f[i]);
  const g = new THREE.InstancedBufferGeometry(); g.setAttribute('position', new THREE.Float32BufferAttribute(P, 3)); g.setAttribute('normal', new THREE.Float32BufferAttribute(N, 3)); g.setAttribute('ka', new THREE.Float32BufferAttribute(K, 1)); g.setIndex(I); return g;
}

const wQRot = wgslFn(/* wgsl */`fn qQRot(q: vec4f, v: vec3f) -> vec3f { return v + 2.0 * cross(q.xyz, cross(q.xyz, v) + q.w * v); }`);

export class TileRoofs {
  constructor() {
    this.base = tileGeometry();
    const m = this.mat = new THREE.NodeMaterial(); m.name = 'tiles'; m.lights = m.fog = false;
    const a = attribute('iA', 'vec4'), q = attribute('iQ', 'vec4'), c = attribute('iC', 'vec2');
    const wp = a.xyz.add(wQRot({ q, v: positionGeometry })); m.vertexNode = clipOf(wp);
    const P = varying(wp), n = varying(wQRot({ q, v: normalGeometry })), cell = varying(c).setInterpolation('flat'), k = varying(attribute('ka', 'float').mul(a.w.mul(0.0).add(1)));
    const col = wTileCol({ cell, P, up: n.y }).toVar();
    m.fragmentNode = lit({ wp, albedo: col.xyz.mul(k.mul(0.75).add(0.25)), rough: col.w, normal: n, ao: k.mul(0.7).add(0.3) });
    this.depth = depthMaterial(clipOf(wp), { side: THREE.DoubleSide });
  }
  // 炸飛的瓦:n 片,位置與朝向每幀由外面寫。回傳 { mesh, caster, A, Q, A0, Q0, C }(A 的 w 為 0 就看不見)
  debris(n) {
    const m = new THREE.NodeMaterial(); m.name = 'tilesFly'; m.lights = m.fog = false; m.side = THREE.DoubleSide; const at = (k, t = 'vec4') => attribute(k, t), a = at('iA'), q = at('iQ'), a0 = at('iA0'), q0 = at('iQ0'), wp = a.xyz.add(wQRot({ q, v: positionGeometry }).mul(a.w)), pv = a0.xyz.add(wQRot({ q: q0, v: positionGeometry }).mul(a0.w)); m.vertexNode = clipOf(wp);
    const nn = varying(wQRot({ q, v: normalGeometry })), cell = varying(at('iC', 'vec2')).setInterpolation('flat'), k = varying(attribute('ka', 'float')), col = wTileCol({ cell, P: varying(positionGeometry).add(varying(cell).xyx), up: nn.y }).toVar(); m.fragmentNode = lit({ wp, prev: pv, albedo: col.xyz.mul(k.mul(0.75).add(0.25)), rough: col.w, normal: nn, ao: k.mul(0.7).add(0.3), flip: true, burn: false });
    const g = new THREE.InstancedBufferGeometry(); for (const s of ['position', 'normal', 'ka']) g.setAttribute(s, this.base.getAttribute(s)); g.setIndex(this.base.index); const o = {}; for (const [s, w] of [['A', 4], ['Q', 4], ['A0', 4], ['Q0', 4], ['C', 2]]) { const b = o[s] = new THREE.InstancedBufferAttribute(new Float32Array(n * w), w); b.setUsage(THREE.DynamicDrawUsage); g.setAttribute('i' + s, b); } g.instanceCount = n;
    const mk = q => { const e = new THREE.Mesh(g, q); e.matrixAutoUpdate = false; e.frustumCulled = false; return e; }; o.mesh = mk(m); o.caster = mk(depthMaterial(clipOf(wp), { side: THREE.DoubleSide })); o.caster.layers.set(3); return o;
  }
  // list:[[Vector3 位置, Quaternion, 列號, 排號]...];回傳 { mesh, caster }
  build(list) {
    const n = list.length, A = new Float32Array(n * 4), Q = new Float32Array(n * 4), C = new Float32Array(n * 2); const box = new THREE.Box3();
    list.forEach(([p, q, c, r], i) => { A.set([p.x, p.y, p.z, 1], i * 4); Q.set([q.x, q.y, q.z, q.w], i * 4); C.set([c, r], i * 2); box.expandByPoint(p); });
    const g = new THREE.InstancedBufferGeometry(); for (const k of ['position', 'normal', 'ka']) g.setAttribute(k, this.base.getAttribute(k)); g.setIndex(this.base.index);
    g.setAttribute('iA', new THREE.InstancedBufferAttribute(A, 4)); g.setAttribute('iQ', new THREE.InstancedBufferAttribute(Q, 4)); g.setAttribute('iC', new THREE.InstancedBufferAttribute(C, 2)); g.instanceCount = n;
    g.boundingSphere = box.getBoundingSphere(new THREE.Sphere()); g.boundingSphere.radius += 0.5;
    const mk = m => { const o = new THREE.Mesh(g, m); o.matrixAutoUpdate = false; return o; }; return { mesh: mk(this.mat), caster: mk(this.depth), center: g.boundingSphere.center, radius: g.boundingSphere.radius, count: n };
  }
}

// 遠看用的瓦面材質:uv 以瓦格為單位
const wTileLo = wgslFn(/* wgsl */`
fn qTileLo(uv: vec2f, n0: vec3f, P: vec3f) -> mat3x3f {
  let dPx = dpdx(P); let dPy = dpdy(P); let du = dpdx(uv); let dv = dpdy(uv); let n = normalize(n0);
  let a = cross(dPy, n); let b = cross(n, dPx); let T0 = a * du.x + b * dv.x; let B0 = a * du.y + b * dv.y; let inv = inverseSqrt(max(max(dot(T0, T0), dot(B0, B0)), 1e-20));
  let cell = floor(uv); let f = uv - cell; let w = max(fwidth(uv.x), fwidth(uv.y)); let fade = 1.0 - smoothstep(0.30, 1.1, w);
  let cx = min(f.x, 1.0 - f.x); let cov = 1.0 - smoothstep(0.235, 0.29, cx);      // 筒瓦在格線上
  let sx = select(-1.0, 1.0, f.x < 0.5); let slope = mix((0.5 - f.x) * -0.9, sx * min(cx / 0.28, 1.0) * 1.5, cov);
  let N = normalize(n + (T0 * slope * 0.75 - B0 * 0.10) * inv * fade);
  let st = smoothstep(0.90, 1.0, f.y); let k = mix(1.0, mix(0.50 + 0.25 * cx, 1.0, cov) * (1.0 - 0.45 * st), fade); let k2 = mix(0.74, k, fade);
  let c = qTileCol(cell, P, n.y); return mat3x3f(c.rgb * (0.25 + 0.75 * k2), N, vec3f(c.w, 0.3 + 0.7 * k2, 0.0));
}`, [wTileCol]);
export function tileLoMaterial() {
  const m = new THREE.NodeMaterial(); m.name = 'tileLo'; m.lights = m.fog = false; m.side = THREE.DoubleSide;
  const wp = positionGeometry; m.vertexNode = clipOf(wp); const P = varying(wp), n = varying(normalGeometry), t = varying(attribute('uv', 'vec2'));
  const s = wTileLo({ uv: t, n0: n, P }).toVar(); m.fragmentNode = lit({ wp, albedo: s.element(0), normal: s.element(1), rough: s.element(2).x, ao: s.element(2).y });
  m.userData.depth = depthMaterial(clipOf(wp), { side: THREE.DoubleSide }); return m;
}

// 一片坡面。pos(a, t):a 沿簷方向公尺、t 0 屋脊 → 1 簷口;range(t) → [a0, a1];len 坡長
// out.tiles 收瓦片實例(區域座標),out.lo 收遠看曲面的三角網
export function slope(out, { pos, range, len, seed = 0, miss = 0.0015, t0 = 0, nu = null }) {
  const steps = Math.max(2, Math.round(len / TL)), r = out.rnd; const m = new THREE.Matrix4(), e = 0.02;
  for (let j = 0; j < steps; j++) {
    const t = t0 + (1 - t0) * (j + 0.5) / steps, [a0, a1] = range(t); const c0 = Math.ceil(a0 / TW), c1 = Math.floor(a1 / TW);
    for (let c = c0; c < c1; c++) {
      if (r() < miss) continue; const a = (c + 0.5) * TW, p = pos(a, t), dn = pos(a, Math.min(1.02, t + e)).sub(pos(a, t - e)).normalize(), x = pos(a + 0.05, t).sub(pos(a - 0.05, t)).normalize(), y = V3().crossVectors(dn, x).normalize(); x.crossVectors(y, dn);
      if (y.y < 0) { y.negate(); x.negate(); }
      const jx = (r() - 0.5) * 0.05, jz = (r() - 0.5) * 0.045; dn.addScaledVector(x, jz).addScaledVector(y, jx * 0.6).normalize(); x.crossVectors(y, dn).normalize(); y.crossVectors(dn, x);
      const q = new THREE.Quaternion().setFromRotationMatrix(m.makeBasis(x, y, dn)); p.addScaledVector(y, 0.012 + (r() - 0.5) * 0.010); out.tiles.push([p, q, c + seed * 131, j + seed * 17]);
    }
  }
  const [b0, b1] = range(1), NU = nu ?? Math.max(4, Math.ceil((b1 - b0) / 1.1)), NV = 7, L = out.lo, o = L.p.length / 3;
  for (let j = 0; j <= NV; j++) { const t = t0 + (1 - t0) * j / NV, [a0, a1] = range(t); for (let i = 0; i <= NU; i++) { const a = a0 + (a1 - a0) * i / NU, p = pos(a, t), dn = pos(a, t + e).sub(pos(a, t - e)), x = pos(a + 0.1, t).sub(pos(a - 0.1, t)), n = V3().crossVectors(dn, x).normalize(); if (n.y < 0) n.negate(); p.addScaledVector(n, 0.035); L.p.push(p.x, p.y, p.z); L.n.push(n.x, n.y, n.z); L.uv.push(a / TW + seed * 131, (j / NV) * steps + seed * 17); } }
  for (let j = 0; j < NV; j++) for (let i = 0; i < NU; i++) { const a = o + j * (NU + 1) + i; L.i.push(a, a + NU + 1, a + 1, a + 1, a + NU + 1, a + NU + 2); }
}
