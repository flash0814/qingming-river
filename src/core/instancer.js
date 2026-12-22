// 大量重複物(道具、樹)的實例化:每種一份變換資料,每幀依距離挑細度、剔除看不到的。
import * as THREE from 'three/webgpu';
import { attribute, storage, vec3, wgslFn } from 'three/tsl';

const wQR = wgslFn(/* wgsl */`fn qQR(q: vec4f, v: vec3f) -> vec3f { return v + 2.0 * cross(q.xyz, cross(q.xyz, v) + q.w * v); }`);

export class Instancer {
  constructor(scene, casters) { this.scene = scene; this.casters = casters; this.types = new Map(); this.fr = new THREE.Frustum(); this.m = new THREE.Matrix4(); this.last = new THREE.Vector3(1e9, 0, 0); this.lastQ = new THREE.Quaternion(); }
  // lods:[{ geo, far, caster(可省) }],由近到遠;material(xf)→ 材質,材質的 userData.depth 是陰影材質
  type(name, { lods, material, shadowFar = 140, radius = null }) { const r = radius ?? Math.max(...lods.map(l => { l.geo.computeBoundingSphere(); return l.geo.boundingSphere.center.length() + l.geo.boundingSphere.radius; })); this.types.set(name, { name, lods, material, shadowFar, r, list: [] }); return this; }
  has(n) { return this.types.has(n); }
  add(name, x, y, z, ry = 0, s = 1, tint = 1, q = null) {
    const t = this.types.get(name); if (!t) throw new Error('沒有道具 ' + name); const Q = q ?? [0, Math.sin(ry / 2), 0, Math.cos(ry / 2)];
    t.list.push(x, y, z, s, Q[0], Q[1], Q[2], Q[3], ...(Array.isArray(tint) ? tint : [tint, tint, tint]), Math.random()); return this;
  }
  addM(name, M, tint = 1) { const p = new THREE.Vector3(), q = new THREE.Quaternion(), s = new THREE.Vector3(); M.decompose(p, q, s); return this.add(name, p.x, p.y, p.z, 0, s.x, tint, [q.x, q.y, q.z, q.w]); }
  finish() {
    for (const t of this.types.values()) {
      const n = t.n = t.list.length / 12; if (!n) continue; const D = t.data = new Float32Array(t.list); t.list = null;
      const buf = t.buf = new THREE.StorageBufferAttribute(D, 4), st = storage(buf, 'vec4', n * 3).toReadOnly(), id = attribute('iId', 'uint').mul(3);
      const A = st.element(id), Q = st.element(id.add(1)), C = st.element(id.add(2)), xf = { pos: p => A.xyz.add(wQR({ q: Q, v: p.mul(A.w) })), nrm: v => wQR({ q: Q, v }), tint: C.xyz, seed: C.w, origin: A.xyz, scale: A.w };
      const mat = t.mat = t.material(xf);
      t.parts = t.lods.map((l, k) => {
        const mk = (geo, m, scene) => { const g = new THREE.InstancedBufferGeometry(); for (const a in geo.attributes) g.setAttribute(a, geo.attributes[a]); g.setIndex(geo.index); const ids = new THREE.InstancedBufferAttribute(new Uint32Array(n), 1); ids.setUsage(THREE.DynamicDrawUsage); g.setAttribute('iId', ids); g.instanceCount = 0; const o = new THREE.Mesh(g, m); o.frustumCulled = false; o.matrixAutoUpdate = false; o.visible = false; if (scene === this.casters && t.shadowFar < 200) o.layers.set(t.shadowFar < 95 ? 3 : 2); scene.add(o); return { o, g, ids, c: 0 }; };
        return { far: l.far ?? 1e9, main: mk(l.geo, Array.isArray(mat) ? mat[k] : mat, this.scene), cast: l.noShadow ? null : mk(l.caster ?? l.geo, (Array.isArray(mat) ? mat[k] : mat).userData.depth, this.casters) };
      });
    }
    this.last.set(1e9, 0, 0); return this;
  }
  // 烘天光可見度時:所有物件都以最省的細度投影
  bake(on) {
    this.last.set(1e9, 0, 0); if (!on) { this.baking = false; return; } this.baking = true;
    for (const t of this.types.values()) { if (!t.n) continue; const P = t.parts; for (const p of P) if (p.cast) { p.cast.c = 0; p.cast.o.visible = false; } let k = P.length - 1; while (k > 0 && !P[k].cast) k--; const s = P[k].cast; if (!s) continue; for (let i = 0; i < t.n; i++) s.ids.array[i] = i; s.c = t.n; s.g.instanceCount = t.n; s.o.visible = true; s.ids.needsUpdate = true; }
  }
  update(camera, lodScale = 1) {
    if (this.last.distanceToSquared(camera.position) < 0.04 && Math.abs(this.lastQ.dot(camera.quaternion)) > 0.99999 && this.lastFov === camera.fov) return; this.last.copy(camera.position); this.lastQ.copy(camera.quaternion); this.lastFov = camera.fov;
    this.fr.setFromProjectionMatrix(this.m.multiplyMatrices(camera.projectionMatrix, camera.matrixWorldInverse), THREE.WebGPUCoordinateSystem, true); const pl = this.fr.planes, cx = camera.position.x, cy = camera.position.y, cz = camera.position.z, zoom = Math.tan(camera.fov * Math.PI / 360) / Math.tan(38 * Math.PI / 360) / lodScale;
    for (const t of this.types.values()) {
      if (!t.n) continue; const D = t.data, P = t.parts; for (const p of P) { p.main.c = 0; if (p.cast) p.cast.c = 0; }
      for (let i = 0; i < t.n; i++) {
        const k = i * 12, x = D[k], y = D[k + 1], z = D[k + 2], r = t.r * D[k + 3], dx = x - cx, dy = y - cy, dz = z - cz, d = Math.sqrt(dx * dx + dy * dy + dz * dz), e = Math.max(0, d - r) * zoom; let l = 0; while (l < P.length && e > P[l].far) l++; if (l === P.length) continue;
        if (P[l].cast && d < t.shadowFar + r) P[l].cast.ids.array[P[l].cast.c++] = i;
        let vis = true; for (let q = 0; q < 6; q++) if (pl[q].normal.x * x + pl[q].normal.y * (y + r * 0.5) + pl[q].normal.z * z + pl[q].constant < -r * 1.5) { vis = false; break; } if (vis) P[l].main.ids.array[P[l].main.c++] = i;
      }
      for (const p of P) for (const s of [p.main, p.cast]) if (s) { s.o.visible = s.c > 0; s.g.instanceCount = s.c; if (s.c) s.ids.needsUpdate = true; }
    }
  }
}
