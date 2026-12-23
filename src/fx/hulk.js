// 船骸:船從落點斷成兩截。兩截各自被炸翹、彈開,斷口先進水、船頭船尾揚起,最後歪著擱在河床上;
// 中間那一段、掀掉的篷、折斷的桅與櫓交給 ruin.js 當碎片飛。兩截共用原本的頂點,只換索引,不多佔記憶體。
//   const list = yield* hulk.cut(c, world);   // 墜落途中先切好,回傳要當碎片的構件(world:把網格換成世界座標的幾何,分幀做)
//   hulk.launch(c, power); hulk.update(dt); hulk.hide();
import * as THREE from 'three/webgpu';
import { staticMaterial } from '../core/materials.js';
import { Geo, V3 } from '../world/kit.js';
import { W as WOOD, bar } from '../world/boats.js';
import { pieces, twin } from './city.js';

const { min, max, abs, sin, cos, hypot, ceil, sqrt, random } = Math, clamp = (x, a, b) => max(a, min(b, x)), R = (a = 1, b) => b === undefined ? random() * a : a + random() * (b - a), sm = (a, b, x) => { const t = clamp((x - a) / (b - a), 0, 1); return t * t * (3 - 2 * t); };
const _q = new THREE.Quaternion(), _e = new THREE.Euler(0, 0, 0, 'YXZ'), _M = new THREE.Matrix4(), _T = new THREE.Matrix4(), _v = V3(), N = 7;

export class Hulk {
  static mat(S) { return (Hulk.m ??= staticMaterial(S.ground, { doubleSide: true, moving: true })); }   // 看得到船殼裡面
  // 進場前放一塊藏著的小木片,讓著色器先編好
  static prime(S) { const g = new Geo(3); g.mat(...WOOD.beam); g.box(0, -60, 0, 0.1, 0.1, 0.1); const o = new Hulk(S, null).mesh(g.geometry()); for (const m of [o.a, o.b]) m.visible = false; }
  constructor(S, ship) { this.S = S; this.ship = ship; this.ends = []; this.on = false; this.buf = new Map(); }
  mesh(geo) { const m = Hulk.mat(this.S), mk = (mat, sc) => { const o = new THREE.Mesh(geo, mat); o.matrixAutoUpdate = false; o.frustumCulled = false; o.userData.prevM = new THREE.Matrix4(); sc.add(o); return o; }; return { a: mk(m, this.S.scene), b: mk(m.userData.depth, this.S.casters) }; }
  // 同一份頂點、另一組三角形。索引緩衝開到跟原本一樣大,下次再被砸就重寫,不重配
  #part(end, key, geo, tris, L) {
    const id = end + key; let p = this.buf.get(id); if (!p) { const g = new THREE.BufferGeometry(); for (const k in geo.attributes) g.setAttribute(k, geo.attributes[k]); g.setIndex(new THREE.BufferAttribute(new Uint32Array(geo.index.array.length), 1)); p = { g, ...this.mesh(g) }; this.buf.set(id, p); } const I = p.g.index; I.array.set(tris); I.needsUpdate = true; p.g.setDrawRange(0, tris.length); p.L = L; p.a.visible = p.b.visible = false; return p;
  }

  // smash:整艘粉碎,不留船身;size:這一顆多大(越大翻得越厲害)
  *cut(c, world, smash = false, size = 1) {
    const s = this.ship, b = s.b, v = s.v, H = b.hull, M = this.M0 = v.matrix.clone(), p = _v.set(c.x, 0, c.z).applyMatrix4(_M.copy(M).invert()), L = b.L, big = L > 7 && !smash; this.zc = clamp(p.z, -L * 0.26, L * 0.26); const zc = this.zc, w0 = this.w0 = big ? clamp(L * 0.125, 1.1, 3.3) : 99, deck = H.gy(zc), out = []; this.ends = [];
    const sets = [], add = (part, geo, tris, o) => out.push({ geo, tris, ...o });
    for (const o of v.h.parts) {
      const g = o.a.geometry, I = g.index.array, P = g.attributes.position.array, { L: C, of } = pieces(g), wg = yield* world(o.a); yield; const named = o.name !== '', keep = [[], []], T = C.map(() => []); for (let t = 0; t < of.length; t++) if (of[t] >= 0) T[of[t]].push(t); yield;
      // 舵留在船尾那一截;桅與櫓整支當碎片
      if (named) { const st = o.name === 'rudder' && big; if (st) { keep[0] = [...I]; sets.push([o.name, g, keep, v.local[o.name].clone()]); } else C.forEach((q, k) => add(o, wg, T[k].flatMap(t => [I[t * 3], I[t * 3 + 1], I[t * 3 + 2]]), { size: hypot(q.x1 - q.x0, q.y1 - q.y0, q.z1 - q.z0), long: o.name === 'mast' ? 3.4 : 2.6 })); continue; }
      let n = 0; for (let k = 0; k < C.length; k++) {
        const q = C[k], cz = (q.z0 + q.z1) / 2, cy = (q.y0 + q.y1) / 2, size = hypot(q.x1 - q.x0, q.y1 - q.y0, q.z1 - q.z0), lay = g.attributes.mat.array[I[q.t0 * 3] * 4], top = q.y0 > deck + 0.5, soft = this.soft?.(lay), jag = R(-0.5, 0.5) * min(1.6, w0 * 0.6), w = w0 * (top ? 1.45 : 0.82 + 0.25 * sm(-0.6, deck, cy)) + jag, d = cz - zc; if (++n % 600 === 0) yield;
        // 靠近落點的篷整片掀掉;小件看中心,長件從斷口鋸開
        const torn = big && soft && size > 1.6 && size < 9 && abs(d) < w0 + 6 && random() < 0.62, whole = size < 1.3 || torn, mid = []; if (whole) { if (torn || abs(d) < w) { if (size > (smash ? 0.3 : 0.12)) add(o, wg, T[k].flatMap(t => [I[t * 3], I[t * 3 + 1], I[t * 3 + 2]]), { size: size + (torn ? 8 : 0), torn, soft }); } else { const K = keep[d < 0 ? 0 : 1]; for (const t of T[k]) K.push(I[t * 3], I[t * 3 + 1], I[t * 3 + 2]); } continue; }
        for (let i = 0; i < T[k].length; i++) { const t = T[k][i], x = I[t * 3], y = I[t * 3 + 1], z = I[t * 3 + 2], u = twin(I, t, T[k][i + 1]), a = u ? I[u * 3 + 2] : x, e = u ? (P[x * 3 + 2] + P[y * 3 + 2] + P[z * 3 + 2] + P[a * 3 + 2]) / 4 - zc : (P[x * 3 + 2] + P[y * 3 + 2] + P[z * 3 + 2]) / 3 - zc, K = abs(e) < w ? mid : keep[e < 0 ? 0 : 1]; K.push(x, y, z); if (u) { K.push(x, z, a); i++; } } if (mid.length) add(o, wg, mid, { size: min(size, w * 2), soft });
      }
      if (big) sets.push([o.fine ? 'fine' : 'main', g, keep, null]); yield;
    }
    if (!big) { this.on = false; return out; }
    for (const e of [0, 1]) {
      const sg = e ? 1 : -1, tip = sg * L / 2, z1 = zc + sg * w0 * 0.75, zh = (z1 + tip) / 2, parts = sets.filter(q => q[2][e].length).map(([k, g, K, Lm]) => this.#part(e, k, g, K[e], Lm)); parts.push(this.#ribs(e, sg, z1)); const S0 = []; for (let i = 0; i < N; i++) { const z = z1 + (tip - z1) * (i + 0.5) / N; S0.push({ z, yk: H.by(clamp(z, -L / 2 + 0.5, L / 2 - 0.5)), h: 1 }); } this.ends.push({ e, sg, zh, len: abs(tip - z1), z1, tip, parts, S0 }); yield;
    }
    return out;
  }
  // 斷口露出來的肋骨與折斷的樑
  #ribs(e, sg, z1) {
    const id = e + 'ribs'; const old = this.buf.get(id); if (old) { for (const o of [old.a, old.b]) o.parent?.remove(o); old.g.dispose(); } const H = this.ship.b.hull, g = new Geo(Math.floor(R(1e6))), k = clamp(H.L / 25, 0.45, 1); g.mat(...WOOD.beam);
    for (let j = 0; j < 4; j++) { const z = z1 + sg * (j * 0.62 * k + 0.1), s = H.s(z), cutT = [R(0.0, 0.2), R(0.0, 0.2)], pts = []; for (let i = 14; i >= 0; i--) { const t = i / 14; if (t > (j ? 0 : cutT[0])) pts.push(H.pt(-1, s, t, -0.11 * k)); } for (let i = 1; i <= 14; i++) { const t = i / 14; if (t > (j ? 0 : cutT[1])) pts.push(H.pt(1, s, t, -0.11 * k)); } pts.sort((a, b) => a.x - b.x); g.shade(R(0.7, 1.05)); bar(g, pts, 0.11 * k, 0.15 * k, { up: t => V3(0.001, 1, 0) }); }
    for (let j = 0; j < 9; j++) { const z = z1 + sg * R(0.2, 1.6) * k, s = H.s(z), x = R(-0.8, 0.8) * H.gx(z), y = R(0.15, 0.9) * (H.gy(z) - H.yb(s)) + H.yb(s), l = R(0.5, 1.7) * k; g.mat(...(j % 3 ? WOOD.hull : WOOD.deck)); g.beam(V3(x, y, z), V3(x + R(-0.25, 0.25), y + R(-0.35, 0.35), z - sg * l), R(0.10, 0.24), R(0.03, 0.06)); }
    const p = { g: g.geometry() }; Object.assign(p, this.mesh(p.g)); p.a.visible = p.b.visible = false; p.L = null; this.buf.set(id, p); return p;
  }

  // 撞擊:照船此刻的位置與姿勢接手。斷口那一端先被炸得翹起來,再重重落回水裡
  launch(c, power, size = 1) {
    if (!this.ends.length) return; const over = min(4.6, 1 + (size - 1) * 1.3), M = this.ship.v.matrix, p = V3(), q = new THREE.Quaternion(), s = V3(); M.decompose(p, q, s); _e.setFromQuaternion(q, 'YXZ'); this.on = true; this.t = 0; const k = 0.6 + 0.4 * power;
    for (const o of this.ends) { const G = V3(0, 0, o.zh).applyMatrix4(M); Object.assign(o, { x: G.x, y: G.y, z: G.z, yaw: _e.y, pitch: _e.x, roll: _e.z, vx: sin(_e.y) * o.sg * R(2.2, 3.4) * k, vz: cos(_e.y) * o.sg * R(2.2, 3.4) * k, vy: R(1.0, 1.7) * k, wp: o.sg * R(0.26, 0.38) * k * 10 / o.len, wy: R(-0.16, 0.16), wr: R(0.10, 0.24) * (random() < 0.5 ? -1 : 1), list: R(0.10, 0.22) * over * (random() < 0.5 ? -1 : 1), fill: 1 / R(8.5, 12), fresh: true, slap: false }); o.wr = Math.sign(o.list) * abs(o.wr); for (const m of o.parts) m.a.visible = m.b.visible = true; } this.#pose();
  }
  #pose() { for (const o of this.ends) { _q.setFromEuler(_e.set(o.pitch, o.yaw, o.roll, 'YXZ')); o.M ??= new THREE.Matrix4(); o.M.makeRotationFromQuaternion(_q).setPosition(o.x, o.y, o.z).multiply(_T.makeTranslation(0, 0, -o.zh)); for (const m of o.parts) { if (m.L) _M.multiplyMatrices(o.M, m.L); else _M.copy(o.M); for (const u of [m.a, m.b]) { u.userData.prevM.copy(o.fresh ? _M : u.matrixWorld); u.matrix.copy(_M); u.matrixWorld.copy(_M); } } o.fresh = false; } }
  // 船骸上的一點(船座標)→ 世界。給火苗跟著走
  at(e, x, y, z, out) { return out.set(x, y, z).applyMatrix4(this.ends[e].M); }

  // 浮力沿船身取七點:進了水的那幾點浮不起來,碰到河床就撐住
  update(dt) {
    if (!this.on || dt <= 0) return; this.t += dt; const g = 9.81, G = this.S.ground, U = this.S.doom?.ruin.rub, dry = U?.wetOn, dr = max(0.4, this.ship.b.draft ?? 0.8), n = max(1, ceil(dt / 0.012)), h = dt / n;
    for (const o of this.ends) {
      if (o.still) continue; for (let i = 0; i < n; i++) {
        const cp = cos(o.pitch), sp = sin(o.pitch), cy = cos(o.yaw), sy = sin(o.yaw); let F = 0, Q = 0, wet = 0, bed = 0; for (let j = 0; j < N; j++) {
          const s = o.S0[j], l = s.z - o.zh, y = o.y - l * sp + s.yk * cp, far = abs(s.z - o.z1) / o.len, fl = sm(0, 1, (this.t * o.fill - far * 0.55) / 0.45), dep = clamp((dry ? min(0, max(-9, U.level(o.x + sy * l * cp, o.z + cy * l * cp))) : 0) - y, 0, 3.2); let f = g * dep / dr * (1 - 0.95 * fl) - g; if (dep > 0) wet += 1 / N; const by = G.y(o.x + sy * l * cp, o.z + cy * l * cp) - 0.35, vy = o.vy - o.wp * l * cp; if (y < by) { f += (by - y) * 60 - vy * 7; bed += 1 / N; } if (dep > 0) f -= vy * (1.3 + 0.8 * abs(vy)); F += f / N; Q -= f * l * cp / N; }
        o.vy += F * h; o.wp += Q / (o.len * o.len / 12 * 1.35) * h; const lean = o.list * sm(0.1, 0.9, this.t * o.fill); o.wr += ((lean - o.roll) * 1.6 - o.wr * 1.1) * h; const k = Math.exp(-(0.35 + 0.6 * wet + 5 * bed) * h); o.vx *= k; o.vz *= k; o.wy *= k; o.wp *= Math.exp(-0.5 * wet * h);
        o.x += o.vx * h; o.z += o.vz * h; o.y += o.vy * h; o.pitch += o.wp * h; o.yaw += o.wy * h; o.roll += o.wr * h; o.wet = wet; o.bed = bed; }
      // 斷口拍回水面:濺一圈水
      const l = o.z1 - o.zh, yb = o.y - l * sin(o.pitch); if (!o.slap && this.t > 0.5 && yb < 0.2 && o.vy - o.wp * l < -0.8) { o.slap = true; this.onSlap?.(o.x + sin(o.yaw) * l, o.z + cos(o.yaw) * l, abs(o.vy - o.wp * l)); }
      if (this.t > 26 && abs(o.vy) + abs(o.wp) + hypot(o.vx, o.vz) < 0.02) o.still = true;
    }
    this.#pose();
  }
  hide() { this.on = false; for (const o of this.ends) { o.still = false; for (const m of o.parts) m.a.visible = m.b.visible = false; } }
}
