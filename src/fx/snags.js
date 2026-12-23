// 被吹斷、燒焦、葉子剝光的樹。原本那一株收起來,換成同一株的樹幹:近的連根飛走,遠一點的攔腰折斷、樹身朝外倒,再遠的光著身子站著。
// 樹幹沿用 plants.js 的網格,只挑出樹皮那些三角形;斷口在著色器裡切,一株可以切成樁子與樹身兩截,各跟各的剛體(rubble.js)。
//   snags.plan(job, i, d);   snags.show(job);   snags.update();   snags.clear();
import * as THREE from 'three/webgpu';
import { attribute, texture, sampler, varying, vec3, vec4, float, positionGeometry, normalGeometry, uv, wgslFn, storage, frontFacing } from 'three/tsl';
import { mats, wLayerC, wLayerN, wBump, LAYER } from '../core/materials.js';
import { lit, clipOf } from '../core/shade.js';
import { depthMaterial } from '../core/shadow.js';
import { wNoise3 } from '../core/frame.js';

const { min, max, sin, cos, sqrt, hypot, PI } = Math, CAP = 900;
const wRot = wgslFn(/* wgsl */`fn qSngRot(q: vec4f, v: vec3f) -> vec3f { return v + 2.0 * cross(q.xyz, cross(q.xyz, v) + q.w * v); }`);
// 切口參差;燒焦的皮有裂紋,斷面(背面)是淺色的新木
const wBark = () => wgslFn(/* wgsl */`
fn qSnag(tc: texture_2d_array<f32>, tn: texture_2d_array<f32>, ts: sampler, P: vec3f, L: vec3f, n0: vec3f, uv: vec2f, col: vec4f, cut: vec4f, back: f32) -> mat3x3f {
  let j = (qNoise3(vec3f(L.x * 9.0, 1.7, L.z * 9.0) + cut.w * 31.0) - 0.5) * 0.75 + (qNoise3(vec3f(L.x * 27.0, 4.1, L.z * 27.0)) - 0.5) * 0.35; if (L.y < cut.x + j * step(0.01, cut.x) || L.y > cut.y + j) { discard; }
  let dPx = dpdx(P); let dPy = dpdy(P); let du = dpdx(uv); let dv = dpdy(uv); let c = qLayerC(tc, ts, uv, ${LAYER.bark2}, du, dv); let q = qLayerN(tn, ts, uv, ${LAYER.bark2}, du, dv); var N = qBump(normalize(n0), dPx, dPy, du, dv, q.xy, 1.35);
  let k = smoothstep(0.30, 0.62, qNoise3(L * vec3f(2.6, 0.8, 2.6) + cut.w * 17.0) * 0.6 + qNoise3(L * 6.1) * 0.4 + cut.z - 0.5); let cr = smoothstep(0.10, 0.0, abs(qNoise3(L * vec3f(13.0, 5.0, 13.0)) - 0.5)); var a = c * col.rgb * col.rgb * 4.0 * mix(0.5, 1.0, col.a); a = mix(a, vec3f(0.020, 0.017, 0.015) * (0.7 + 2.2 * cr), k * 0.95); if (back > 0.5) { a = mix(vec3f(0.36, 0.25, 0.14), vec3f(0.06, 0.045, 0.03), qNoise3(L * vec3f(22.0, 2.0, 22.0))); }
  return mat3x3f(a, N, vec3f(mix(q.z, 0.93, k), mix(0.45, 1.0, col.a), 0.0));
}`, [wLayerC(), wLayerN, wBump, wNoise3]);

export class Snags {
  constructor(S, rub) {
    this.S = S; this.rub = rub; this.K = new Map(); this.n = 0; const B = storage(rub.buf, 'vec4', rub.buf.count).toReadOnly(), id = attribute('iP', 'uint').mul(5), P = B.element(id), Q = B.element(id.add(1)), P0 = B.element(id.add(2)), Q0 = B.element(id.add(3)), O = B.element(id.add(4)), a = attribute('iA', 'vec4'), q = attribute('iQ', 'vec4'), at = positionGeometry, L = a.xyz.add(wRot({ q, v: at }).mul(a.w)), wp = P.xyz.add(wRot({ q: Q, v: L.sub(O.xyz) }).mul(P.w)), pv = P0.xyz.add(wRot({ q: Q0, v: L.sub(O.xyz) }).mul(P0.w));
    const m = this.mat = new THREE.NodeMaterial(); m.name = 'snag'; m.lights = m.fog = false; m.side = THREE.DoubleSide; m.vertexNode = clipOf(wp); const cut = varying(attribute('iC', 'vec4')), s = wBark()({ tc: texture(mats.c), tn: texture(mats.n), ts: sampler(mats.c), P: varying(wp), L: varying(at), n0: varying(wRot({ q: Q, v: wRot({ q, v: normalGeometry }) })), uv: varying(uv()), col: varying(attribute('color', 'vec4')), cut, back: float(1).sub(float(frontFacing)) }).toVar(); m.fragmentNode = lit({ wp, prev: pv, albedo: s.element(0), normal: s.element(1), rough: s.element(2).x, ao: s.element(2).y, flip: true });
    const cv = wgslFn(/* wgsl */`fn qSnagM(L: vec3f, cut: vec4f) -> vec4f { if (L.y < cut.x || L.y > cut.y) { discard; } return vec4f(1.0); }`); this.dep = depthMaterial(clipOf(wp), { side: THREE.DoubleSide, mask: cv({ L: varying(at), cut }) });
  }
  // 一種樹的樹幹:近看用中等細度,遠看與投影用最粗的
  #kind(K) {
    let k = this.K.get(K.id); if (k) return k; const { S } = this, bark = g => { const A = g.attributes.a0, s = A.itemSize, f = A.normalized ? 1 : 255, I = g.index.array, out = []; for (let i = 0; i < I.length; i += 3) if (A.array[I[i] * s] * f < 0.5) out.push(I[i], I[i + 1], I[i + 2]); return out.length ? new THREE.BufferAttribute(Uint32Array.from(out), 1) : null; }, mk = g0 => { const ix = bark(g0); if (!ix) return null; const g = new THREE.InstancedBufferGeometry(); for (const n of ['position', 'normal', 'uv', 'color']) g.setAttribute(n, g0.attributes[n]); g.setIndex(ix); for (const [n, w, T] of [['iA', 4, Float32Array], ['iQ', 4, Float32Array], ['iC', 4, Float32Array], ['iP', 1, Uint32Array]]) { const a = new THREE.InstancedBufferAttribute(new T(64 * w), w); a.setUsage(THREE.DynamicDrawUsage); g.setAttribute(n, a); } g.instanceCount = 0; return g; }, mesh = (g, m, sc) => { const o = new THREE.Mesh(g, m); o.frustumCulled = false; o.matrixAutoUpdate = false; o.visible = false; sc.add(o); return o; };
    const g1 = mk(K.geo[1]), g2 = mk(K.geo[2]) ?? g1; k = { K, L: [], g: [g1, g2, g2 && mk(K.geo[2]) || mk(K.geo[1])], top: K.top }; if (!g1) { this.K.set(K.id, k); return k; } k.o = [mesh(k.g[0], this.mat, S.scene), k.g[1] === g1 ? null : mesh(k.g[1], this.mat, S.scene), mesh(k.g[2], this.dep, S.casters)]; this.K.set(K.id, k); return k;
  }
  // 第 i 株離爆心 d:回傳要不要收起原本那株。job.throw 之外自己登記剛體
  plan(job, i, d) {
    const F = this.S.flora, o = F.list[i], K = o.K, { R, c, L, s } = job, r = this.r ??= job.r, rub = this.rub, q = d / R; if (this.n > CAP) return false; const k = this.#kind(K); if (!k.o) return q < 1.6; const H = K.top * o.s, a = Math.atan2(o.x - c.x, o.z - c.z) + (r() - 0.5) * 0.7, dx = sin(a), dz = cos(a), base = [o.x, o.y, o.z], A = [o.x, o.y, o.z, o.s], Q = [o.q.x, o.q.y, o.q.z, o.q.w], char = q < 1.1 ? 0.72 : q < 1.7 ? 0.60 : 0.42, up = [0, 0, Math.SQRT1_2, Math.SQRT1_2]; let list = job.snags ??= [];
    const add = (id, y0, y1) => { list.push([k, { A, Q, C: [y0 / o.s, y1 / o.s, char, r()], id }]); this.n++; }, fall = (y0, y1, v, w, delay) => { const id = rub.alloc(1); if (!id) return; const l = (y1 - y0) / 2; rub.put(id, { c: [base[0], base[1] + y0 + l, base[2]], h: [l, 0.16 * H * 0.5, 0.14 * H * 0.5], x: up, v, w, drag: 0.12 + 0.1 * r(), wood: true, e: 0.12, j: job.j, delay }); add(id, y0, y1); };
    const pw = sqrt(s), spin = w => [dz * w, (r() - 0.5) * w * 0.6, -dx * w], delay = job.reach(o.x, o.z); if (q < 0.55 && r() < 0.35 + 0.4 * (0.55 - q)) return true;   // 爆心底下的多半化成灰
    if (q < 0.95) { const f = (8 + 13 * r()) * pw * (1.25 - q) * 0.62; fall(0, H, [dx * f, (4 + 6 * r()) * pw * (1.15 - q), dz * f], spin(1.2 + 2.6 * r()), delay); return true; }
    if (q < 1.55 && r() < 1.35 - 0.62 * q) { const y = r() < 0.4 ? 0.25 + 0.6 * r() : H * (0.14 + 0.24 * r()), f = (2.2 + 3 * r()) * pw ** 0.6 * (1.9 - q); add(0, -9, y); fall(y, H + 1, [dx * f, 0.8 * r(), dz * f], spin(0.9 + 1.1 * r()), delay); return true; }
    if (q < 2.2 && r() < 1.28 - 0.42 * q) { if (r() < 0.28) { const y = H * (0.38 + 0.25 * r()); add(0, -9, y); fall(y, H + 1, [dx * 2.4, 0.4, dz * 2.4], spin(0.8 + r()), delay); } else add(0, -9, H + 9); return true; } return false;
  }
  show(job) { for (const [k, e] of job.snags ?? []) k.L.push(e); this.key = null; }
  // 近的用細的,遠的用粗的;鏡頭移動才重排
  update() {
    if (!this.n) return; const p = this.S.camera.position, f = this.S.camera.fov; if (this.key && this.key.distanceToSquared(p) < 9 && this.fov === f) return; (this.key ??= new THREE.Vector3()).copy(p); this.fov = f; const zoom = Math.tan(f * PI / 360) / Math.tan(19 * PI / 180);
    for (const k of this.K.values()) { if (!k.o) continue; const B = [[], [], k.L]; for (const e of k.L) B[k.o[1] && hypot(e.A[0] - p.x, e.A[1] - p.y, e.A[2] - p.z) * zoom > 75 ? 1 : 0].push(e); k.g.forEach((g, i) => { const L = B[i], o = k.o[i]; if (!o || (i === 1 && !k.o[1])) return; const n = L.length; o.visible = n > 0; g.instanceCount = n; if (!n) return; if (g.attributes.iP.count < n) for (const [a, w, T] of [['iA', 4, Float32Array], ['iQ', 4, Float32Array], ['iC', 4, Float32Array], ['iP', 1, Uint32Array]]) { g.attributes[a].dispose?.(); const t = new THREE.InstancedBufferAttribute(new T(n * 2 * w), w); t.setUsage(THREE.DynamicDrawUsage); g.setAttribute(a, t); } const { iA, iQ, iC, iP } = g.attributes; L.forEach((e, j) => { iA.array.set(e.A, j * 4); iQ.array.set(e.Q, j * 4); iC.array.set(e.C, j * 4); iP.array[j] = e.id; }); for (const a of [iA, iQ, iC, iP]) a.needsUpdate = true; }); }
  }
  clear() { this.n = 0; this.key = null; for (const k of this.K.values()) { k.L.length = 0; if (k.o) k.g.forEach((g, i) => { g.instanceCount = 0; if (k.o[i]) k.o[i].visible = false; }); } }
}
