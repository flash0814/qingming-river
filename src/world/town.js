// 把每個 Site 擺進世界:建網格、依距離切換細件與瓦的細度,並收集道具、布、燈、人的位置、炊煙。
import * as THREE from 'three/webgpu';
import { staticMaterial } from '../core/materials.js';
import { positionGeometry } from 'three/tsl';
import { TileRoofs, tileLoMaterial } from './roofs.js';
import { clipOf } from '../core/shade.js';
import { depthMaterial } from '../core/shadow.js';

export class Town {
  constructor(scene, casters, ground, instancer, cloth) {
    Object.assign(this, { scene, casters, ground, instancer, cloth }); this.sites = []; this.lights = []; this.spots = []; this.smokes = []; this.ridges = []; this.stats = { tri: 0, tiles: 0 };
    this.mat = staticMaterial(ground); this.roofs = new TileRoofs(); this.lo = tileLoMaterial(); this.solids = []; this.castQ = [];
  }
  // y 省略時取基地四角與中心最高的地面。foot:[寬, 深] 供人群避開。solo:自成一塊、不跟別棟合併(城樓)
  place(site, x, z, ry = 0, { y = null, foot = null, solo = null } = {}) {
    const c = Math.cos(ry), s = Math.sin(ry); if (y === null) { const [w, d] = foot ?? [6, 5]; y = -1e9; for (const [a, b] of [[0, 0], [1, 1], [1, -1], [-1, 1], [-1, -1]]) { const lx = a * w / 2, lz = b * d / 2; y = Math.max(y, this.ground.y(x + lx * c + lz * s, z - lx * s + lz * c)); } }
    const M = new THREE.Matrix4().makeRotationY(ry).setPosition(x, y, z), q = new THREE.Quaternion().setFromRotationMatrix(M), v = new THREE.Vector3(); if (foot) this.solids.push({ x, z, ry, w: foot[0], d: foot[1] });
    const O = { x, y, z, solo, main: [], fine: [], hi: [], lo: [], r: 8 };
    const mesh = (g, m, list, cast = true) => { if (!g.ni) return; const geo = g.geometry(), o = new THREE.Mesh(geo, m); o.matrixAutoUpdate = false; o.matrix.copy(M); o.matrixWorld.copy(M); this.scene.add(o); list.push(o); O.r = Math.max(O.r, geo.boundingSphere.radius); this.stats.tri += g.ni / 3; if (list === O.fine) o.layers.set(1); if (cast) this.castQ.push({ g: geo, M, fine: list === O.fine, x, z, solo }); };
    mesh(site.main, this.mat, O.main); mesh(site.fine, this.mat, O.fine);
    if (site.tiles.length) { const t = this.roofs.build(site.tiles.map(([p, r, a, b]) => [p.clone().applyMatrix4(M), r.clone().premultiply(q), a, b])); this.scene.add(t.mesh); O.hi.push(t.mesh); this.stats.tiles += t.count; }
    if (site.lo.i.length) { const L = site.lo, P = new Float32Array(L.p), N = new Float32Array(L.n); for (let i = 0; i < P.length; i += 3) { v.set(P[i], P[i + 1], P[i + 2]).applyMatrix4(M); P[i] = v.x; P[i + 1] = v.y; P[i + 2] = v.z; v.set(N[i], N[i + 1], N[i + 2]).applyQuaternion(q); N[i] = v.x; N[i + 1] = v.y; N[i + 2] = v.z; } const g = new THREE.BufferGeometry(); g.setAttribute('position', new THREE.BufferAttribute(P, 3)); g.setAttribute('normal', new THREE.BufferAttribute(N, 3)); g.setAttribute('uv', new THREE.Float32BufferAttribute(L.uv, 2)); g.setIndex(L.i); g.computeBoundingSphere(); const o = new THREE.Mesh(g, this.lo); o.matrixAutoUpdate = false; this.scene.add(o); O.lo.push(o); this.castQ.push({ g, M: null, fine: false, x, z, solo }); }
    for (const [f, nu, nv, o] of site.cloths) this.cloth.sheet(f, nu, nv, { ...o, M: M.clone().multiply(o.M) });
    const w = p => p.clone().applyMatrix4(M); for (const [n, a, b, d, r, k, t] of site.props) { if (!this.instancer.has(n)) { if (!(this.miss ??= new Set()).has(n)) { this.miss.add(n); console.log('沒有登記的道具', n); } continue; } v.set(a, b, d).applyMatrix4(M); this.instancer.add(n, v.x, v.y, v.z, r + ry, k, t); }
    for (const [p, k] of site.lights) this.lights.push([w(p), k]); for (const L of site.ridges ?? []) this.ridges.push(L.map(w)); for (const [p, k] of site.smokes) this.smokes.push([w(p), k]); for (const t of site.spots) { v.set(t.x, t.y, t.z).applyMatrix4(M); this.spots.push({ ...t, x: v.x, y: v.y, z: v.z, ry: t.ry + ry }); }
    this.sites.push(O); return O;
  }
  // 靜物按 48 公尺一格合併:主體一塊、細件一塊、遠看的瓦一塊;投影用的幾何另外合併成只有位置的大塊
  finish() {
    const cells = new Map(), key = o => o.solo ?? `${Math.floor(o.x / 48)},${Math.floor(o.z / 48)}`, v = new THREE.Vector3(), nm = new THREE.Matrix3();
    const merge = list => {   // list:[{ g, M }];M 為 null 表示頂點已是世界座標
      const names = Object.keys(list[0].g.attributes), n = list.reduce((k, q) => k + q.g.attributes.position.count, 0), ni = list.reduce((k, q) => k + q.g.index.count, 0), out = new THREE.BufferGeometry(), I = new Uint32Array(ni); let bi = 0, bv = 0; const A = {}; for (const k of names) { const s = list[0].g.attributes[k]; A[k] = new s.array.constructor(n * s.itemSize); }
      for (const { g, M } of list) { const c = g.attributes.position.count; for (const k of names) A[k].set(g.attributes[k].array, bv * g.attributes[k].itemSize); if (M) { const P = A.position; for (let i = bv; i < bv + c; i++) v.fromArray(P, i * 3).applyMatrix4(M).toArray(P, i * 3); if (A.normal) { nm.setFromMatrix4(M); const s = g.attributes.normal, N = A.normal, z = s.itemSize, q = s.normalized ? (N instanceof Int8Array ? 127 : N instanceof Int16Array ? 32767 : 1) : 1; for (let i = bv; i < bv + c; i++) { v.set(N[i * z], N[i * z + 1], N[i * z + 2]).applyMatrix3(nm).normalize(); N[i * z] = v.x * q; N[i * z + 1] = v.y * q; N[i * z + 2] = v.z * q; } } } const ix = g.index.array; for (let i = 0; i < ix.length; i++) I[bi + i] = ix[i] + bv; bv += c; bi += ix.length; }
      for (const k of names) { const s = list[0].g.attributes[k]; out.setAttribute(k, new THREE.BufferAttribute(A[k], s.itemSize, s.normalized)); } out.setIndex(new THREE.BufferAttribute(I, 1)); out.computeBoundingSphere(); return out; };
    for (const O of this.sites) (cells.get(key(O)) ?? cells.set(key(O), []).get(key(O))).push(O); this.cells = [];
    for (const L of cells.values()) {
      const add = (geo, mat, layer) => { const o = new THREE.Mesh(geo, mat); o.matrixAutoUpdate = false; if (layer) o.layers.set(layer); this.scene.add(o); return o; }, take = k => L.flatMap(O => O[k].map(o => ({ g: o.geometry, M: k === 'lo' ? null : o.matrix }))), cell = { L, near: null, on: null, solo: L[0].solo };
      for (const [k, m, layer] of [['main', this.mat, 0], ['fine', this.mat, 1]]) { const list = take(k); if (!list.length) continue; cell[k] = add(merge(list), m, layer); for (const O of L) { for (const o of O[k]) this.scene.remove(o); O[k] = []; } }
      const lo = take('lo'); if (lo.length) cell.lo = add(merge(lo), this.lo, 0); const s = (cell.main ?? cell.lo ?? cell.fine)?.geometry.boundingSphere; cell.c = s?.center ?? new THREE.Vector3(L[0].x, L[0].y, L[0].z); cell.r = s?.radius ?? 10; this.cells.push(cell);
    }
    const cast = new Map(); for (const q of this.castQ) { const k = key(q) + q.fine; (cast.get(k) ?? cast.set(k, []).get(k)).push(q); } const m = depthMaterial(clipOf(positionGeometry), { side: THREE.DoubleSide }); this.castCells = []; const slim = g => { const o = new THREE.BufferGeometry(); o.setAttribute('position', g.attributes.position); o.setIndex(g.index); return o; };
    for (const L of cast.values()) { const g = merge(L.map(q => ({ g: slim(q.g), M: q.M }))), o = new THREE.Mesh(g, m); o.matrixAutoUpdate = false; if (L[0].fine) o.layers.set(3); this.casters.add(o); this.castCells.push({ o, fine: L[0].fine, solo: L[0].solo, c: g.boundingSphere.center, r: g.boundingSphere.radius }); } this.castQ = [];
  }
  // 會移動的 Site(船、車):回傳 { set(Matrix4), visible(bool), parts }。只畫 main 與 fine,瓦、布、道具請直接做進 main。
  // geos 可另外給:[{ name, geo }] 會各自成為可獨立擺動的零件(櫓、車輪),用 set(M, { 名稱: 區域矩陣 })。
  movable(site, geos = []) {
    const mat = (this.matM ??= staticMaterial(this.ground, { moving: true })), all = [], mk = (g, name, fine) => { const geo = g.geometry(), a = new THREE.Mesh(geo, mat), b = new THREE.Mesh(geo, mat.userData.depth); for (const o of [a, b]) { o.matrixAutoUpdate = false; o.userData.prevM = new THREE.Matrix4(); o.userData.fresh = true; } this.scene.add(a); this.casters.add(b); all.push({ a, b, name, fine }); this.stats.tri += g.ni / 3; };
    if (site.main.ni) mk(site.main, ''); if (site.fine.ni) mk(site.fine, '', true); for (const g of geos) mk(g.geo, g.name); const T = new THREE.Matrix4(), W = { x: 0, y: 0, z: 0, near: true };
    const H = { parts: all, set: (M, L = {}) => { W.x = M.elements[12]; W.y = M.elements[13]; W.z = M.elements[14]; for (const p of all) { if (p.name && L[p.name]) T.multiplyMatrices(M, L[p.name]); else T.copy(M); for (const o of [p.a, p.b]) { if (o.userData.fresh) { o.userData.prevM.copy(T); o.userData.fresh = false; } else o.userData.prevM.copy(o.matrixWorld); o.matrix.copy(T); o.matrixWorld.copy(T); } } }, visible: v => { H.off = !v; H.near = null; for (const p of all) { p.a.visible = v; p.b.visible = v; } }, pos: W };
    this.moving ??= []; this.moving.push(H); return H;
  }
  update(camera, k = 1) {
    for (const H of this.moving ?? []) { const d = Math.hypot(H.pos.x - camera.position.x, H.pos.y - camera.position.y, H.pos.z - camera.position.z), near = d < 110; if (near !== H.near) { H.near = near; for (const p of H.parts) if (p.fine) p.a.visible = p.b.visible = near && !H.off; } }
    const zoom = Math.tan(camera.fov * Math.PI / 360) / Math.tan(38 * Math.PI / 360) / k;
    for (const C of this.cells ?? []) {
      if (C.off) continue;   // 換成拆開的版本了(fx/keep.js)
      const dc = Math.max(0, C.c.distanceTo(camera.position) - C.r) * zoom, f = dc < 80; if (C.fine && C.f !== f) { C.f = f; C.fine.visible = f; } let any = false;
      if (dc < 62) for (const O of C.L) { const d = Math.max(0, Math.hypot(O.x - camera.position.x, O.y + 3 - camera.position.y, O.z - camera.position.z) - O.r * 0.7) * zoom, near = d < 62; O.want = near; any ||= near && O.hi.length > 0; } else for (const O of C.L) O.want = false;
      // 這一格沒有要看細瓦的房子就畫合併的那塊,否則逐棟切換
      if (C.lo && C.any !== any) { C.any = any; C.lo.visible = !any; for (const O of C.L) O.near = null; } for (const O of C.L) if (O.near !== O.want) { O.near = O.want; for (const o of O.hi) o.visible = O.want; for (const o of O.lo) o.visible = any && !O.want; }
    } for (const c of this.castCells ?? []) if (c.fine && !c.off) c.o.visible = Math.max(0, c.c.distanceTo(camera.position) - c.r) * zoom < 45;
  }
}
