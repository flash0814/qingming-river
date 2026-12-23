// 坑挖到水邊。
// 小坑,或直接砸在河裡、橋上的:連得到河、溪、護城河的低處,幾秒就灌滿。
// 陸上的大坑(半徑八公尺以上):坑緣拱成一道土堤,河水先擋在外面,坑底的熔岩紋與一階階的坑壁看得清楚;十秒左右河水沖垮最薄的那一段,
// 順著沖出來的溝流下坑壁,水面才慢慢漲,全部四十五到七十秒滿。漲過還紅著的地方冒白煙,淹到的火熄掉,擱在坑底的木頭浮起來。離河太遠的坑一直是乾的。
//   const w = yield* flood.plan(x, z, 找多遠, 坑半徑);   flood.start(w, 秒);   flood.update(dt);   flood.clear();
import * as THREE from 'three/webgpu';
import { attribute, varying, wgslFn, positionGeometry, normalGeometry } from 'three/tsl';
import { MAP } from '../world/layout.js';
import { lit, clipOf } from '../core/shade.js';
import { uTime, wFbm2 } from '../core/frame.js';
import { fx } from './state.js';

const W = 1280, H = 800, CELL = 0.3125, { min, max, floor, ceil, abs, hypot, round, sqrt, sin, cos, random } = Math, clamp = (x, a, b) => max(a, min(b, x)), mix = (a, b, t) => a + (b - a) * t, sm = (a, b, x) => { const t = clamp((x - a) / (b - a), 0, 1); return t * t * (3 - 2 * t); };
const DRY = 10, WALLED = 12, LOW = 0.05, NEAR4 = [1, -1, W, -W], TOP = -0.02;   // DRY:先乾幾秒;WALLED:坑與河之間的岸厚過幾公尺就沖不垮;LOW:比這低就算坑裡;TOP:滿的時候水面多高
const X = k => MAP.x0 + (k % W + 0.5) / 2, Z = k => MAP.z0 + (floor(k / W) + 0.5) / 2, at = (x, z) => floor((z - MAP.z0) * 2) * W + floor((x - MAP.x0) * 2);

// 從缺口流下來的水:泥水裡一道道白沫往下捲。st:[離河幾公尺, 左右 -1~1, 多陡, 半寬]
const wRill = wgslFn(/* wgsl */`
fn qRill(P: vec3f, n0: vec3f, T0: vec3f, st: vec4f, t: f32) -> mat3x3f {
  let q0 = vec2f(st.x, st.y * st.w); let wa = vec2f(qFbm2(q0 * vec2f(0.35, 0.8) - vec2f(t * 0.8, 0.0), 3), qFbm2(q0 * vec2f(0.30, 0.7) + vec2f(7.0 - t * 0.7, 3.0), 3)) - 0.5; let a = q0 * vec2f(0.95, 1.7) - vec2f(t * 3.4, 0.0) + wa * vec2f(1.2, 2.6); let b = q0 * vec2f(0.34, 2.1) - vec2f(t * 1.25, -5.0) + wa * vec2f(0.6, 3.2);
  let h = qFbm2(a, 5); let s = qFbm2(b, 4); let e = 0.14; let dx = qFbm2(a + vec2f(e, 0.0), 4) - qFbm2(a - vec2f(e, 0.0), 4); let dy = qFbm2(a + vec2f(0.0, e), 4) - qFbm2(a - vec2f(0.0, e), 4);
  let sl = smoothstep(0.03, 0.55, st.z); let f = clamp(smoothstep(0.60 - 0.07 * sl, 0.84, s * 0.52 + h * 0.62) * (0.15 + 0.85 * sl) * (0.65 + 0.7 * h), 0.0, 1.0);
  let n = normalize(n0); let T = normalize(T0); let B = cross(T, n); return mat3x3f(mix(vec3f(0.138, 0.116, 0.060) * (0.70 + 0.6 * h), vec3f(0.50, 0.47, 0.40), f), normalize(n - T * dx * 1.6 - B * dy * 1.6), vec3f(mix(0.14, 0.60, f), 1.0, 0.0));
}`, [wFbm2]);

export class Flood {
  constructor(S, rub) { this.S = S; this.rub = rub; this.L = []; this.next = null; this.mine = new Set(); this.B = []; this.P = []; this.dry = null; this.since = 0; this.jobs = null;
    const m = this.mat = new THREE.NodeMaterial(); m.name = 'rill'; m.lights = m.fog = false; m.side = THREE.DoubleSide; m.vertexNode = clipOf(positionGeometry); const s = wRill({ P: varying(positionGeometry), n0: varying(normalGeometry), T0: varying(attribute('aT', 'vec3')), st: varying(attribute('aS', 'vec4')), t: uTime }).toVar(); m.fragmentNode = lit({ wp: positionGeometry, albedo: s.element(0), normal: s.element(1), rough: s.element(2).x, burn: false }); }
  // 進場時跟其他材質一起編好
  prime() { const g = new THREE.BufferGeometry(); for (const [k, n] of [['position', 3], ['normal', 3], ['aT', 3], ['aS', 4]]) g.setAttribute(k, new THREE.BufferAttribute(new Float32Array(3 * n), n)); g.setIndex([0, 1, 2]); const o = new THREE.Mesh(g, this.mat); o.frustumCulled = o.matrixAutoUpdate = o.visible = false; this.S.scene.add(o); }

  // ───── 事先看好範圍 ─────
  // 照「砸完之後的地形」算。wetAt:到目前為止算好的樣子裡,那裡是不是水
  wetAt(x, z) { const w = this.next ??= this.rub.wet.slice(), k = at(x, z); return k >= 0 && k < W * H && w[k] > 0; }
  // 離河、溪、護城河的岸多遠
  bank(x, z) { const G = this.S.ground; return min(G.field('river', x, z), G.field('creek', x, z), G.field('moat', x, z)); }
  // 這樣的坑要不要先乾著
  slow(x, z, r, type) { return r > 8 && type !== 'water' && type !== 'bridge' && this.bank(x, z) < r * 1.1 + WALLED; }
  // 水面的網格會伸進岸裡幾公尺(平常埋在土裡看不到),挖開就露出來,所以那幾公尺也算水源
  #edge(x, z) { const G = this.S.ground; return G.field('river', x, z) < 4.9 || G.field('creek', x, z) < 3.4 || G.field('moat', x, z) < 3.9; }
  *plan(x, z, r, pit = 0) {
    const G = this.S.ground, wet = this.next ??= this.rub.wet.slice(); if (pit) { const o = yield* this.#basin(x, z, pit); if (o) return o; }
    const i0 = max(2, floor((x - r - MAP.x0) * 2)), i1 = min(W - 3, ceil((x + r - MAP.x0) * 2)), j0 = max(2, floor((z - r - MAP.z0) * 2)), j1 = min(H - 3, ceil((z + r - MAP.z0) * 2)), low = (i, j) => G.at(G.Hn, MAP.x0 + (i + 0.5) / 2, MAP.z0 + (j + 0.5) / 2) < -0.05, Q = [];
    for (let j = j0; j <= j1; j++) { if ((j - j0) % 24 === 23) yield; for (let i = i0; i <= i1; i++) { const k = j * W + i; if (wet[k] || !(wet[k - 1] || wet[k + 1] || wet[k - W] || wet[k + W] || this.#edge(MAP.x0 + i / 2, MAP.z0 + j / 2)) || !low(i, j)) continue; wet[k] = 255; Q.push(k); } }
    for (let q = 0; q < Q.length && q < 90000; q++) { if (q % 3000 === 2999) yield; const k = Q[q], i = k % W, j = (k - i) / W; for (const [a, b] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) { const u = i + a, v = j + b, m = v * W + u; if (u < 2 || v < 2 || u > W - 3 || v > H - 3 || wet[m] || !low(u, v)) continue; wet[m] = 255; Q.push(m); } }
    return Q.length > 6 ? { Q, x, z, r } : null;
  }
  // 土堤圍住的坑裡有哪幾格。圍不住(堤被別的坑挖斷、一直漏到河裡)就回 null
  *#basin(x, z, r) {
    const G = this.S.ground, wet = this.next, h = k => G.at(G.Hn, X(k), Z(k)); let s = -1, lo = -0.4; for (let a = 0; a < 6.28; a += 0.4) for (let l = 0; l < r * 0.6; l += 1.5) { const k = at(x + cos(a) * l, z + sin(a) * l), y = k > 0 && k < W * H ? h(k) : 9; if (y < lo) { lo = y; s = k; } } if (s < 0) return null; const seen = new Set([s]), Q = [s]; let leak = false;
    for (let q = 0; q < Q.length; q++) { if (q % 2500 === 2499) yield; const k = Q[q]; for (const d of NEAR4) { const m = k + d; if (seen.has(m) || h(m) > LOW) continue; seen.add(m); const l = hypot(X(m) - x, Z(m) - z); if (l > r * 1.5) { if (wet[m]) leak = true; continue; } Q.push(m); } } if (leak || Q.length < 60) return null; for (const k of Q) wet[k] = 0; return { slow: true, Q, x, z, r };
  }

  // ───── 撞擊 ─────
  start(w, secs = 2.6) {
    if (w.slow) return this.#empty(w); const { S } = this, G = S.ground; let lo = 0; const o = this.#sheet(w.Q); for (let v = 0; v < o.pos.length; v += 3) lo = min(lo, G.y(o.pos[v], o.pos[v + 2])); const probe = [w.x, w.z, w.r + 4]; S.water.probe.push(probe); this.L.push({ ...w, g: o.g, m: o.m, probe, t: 0, T: secs, lo, done: false });
  }
  // 一片水面:一公尺一格,蓋住這些格子再往外一圈(多出來的埋在土裡)
  #sheet(Q, cx = 0, cz = 0, turn = 0) {
    const { S } = this, G = S.ground, C = new Set(), V = new Map(), pos = [], flow = [], idx = [], put = (i, j) => { const k = j * 2000 + i; let v = V.get(k); if (v === undefined) { const x = MAP.x0 + i, z = MAP.z0 + j, d = -G.y(x, z), l = hypot(x - cx, z - cz) + 3; V.set(k, v = pos.length / 3); pos.push(x, -0.02, z); flow.push(0.02 - turn * (z - cz) / l, 0.01 + turn * (x - cx) / l, turn ? 1.1 : max(0.05, min(3.2, d * 1.3))); } return v; };
    for (const k of Q) { const i = k % W >> 1, j = floor(k / W) >> 1; for (let a = -1; a <= 1; a++) for (let b = -1; b <= 1; b++) C.add((j + b) * 2000 + i + a); } for (const c of C) { const i = c % 2000, j = floor(c / 2000); idx.push(put(i, j), put(i, j + 1), put(i + 1, j + 1), put(i, j), put(i + 1, j + 1), put(i + 1, j)); }
    const g = new THREE.BufferGeometry(); g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3)); g.setAttribute('flow', new THREE.Float32BufferAttribute(flow, 3)); g.setIndex(idx); return { g, pos, m: this.#add(g) };
  }
  #add(g) { const w = this.S.water.group, m = new THREE.Mesh(g, (this.strips ??= w.children.filter(o => !this.mine.has(o)))[0].material); m.matrixAutoUpdate = m.frustumCulled = false; w.add(m); this.mine.add(m); return m; }
  #drop(m) { this.S.water.group.remove(m); this.mine.delete(m); m.geometry.dispose(); }

  // 坑裡原本是河的那幾格先沒有水,河面的網格也挖掉一塊
  #empty(w) {
    const R = this.rub, D = this.dry ??= new Uint8Array(W * H); this.strips ??= this.S.water.group.children.filter(o => !this.mine.has(o)); for (const k of w.Q) D[k] = 1;
    // 又砸在先前進過水的坑上:那一處的水先流光,連同它一起重算
    for (const [list, key] of [[this.L, 'Q'], [this.P, 'F']]) for (let i = list.length - 1; i >= 0; i--) { const o = list[i]; if (!o[key].some(k => D[k])) continue; w.Q = w.Q.concat(o[key]); this.#drop(o.m); if (o.rill) this.#still(o); if (o.slot) R.pond[o.slot] = -1e3; const P = this.S.water.probe, n = P.indexOf(o.probe); if (n >= 0) P.splice(n, 1); list.splice(i, 1); }
    let i0 = W, i1 = 0, j0 = H, j1 = 0; for (const k of w.Q) { D[k] = 1; R.wet[k] = 0; const i = k % W, j = (k - i) / W; i0 = min(i0, i); i1 = max(i1, i); j0 = min(j0, j); j1 = max(j1, j); } R.wetOn = true; R.sendWet(i0, j0, i1 - i0 + 1, j1 - j0 + 1); this.B.push({ ...w, box: [i0 / 2 + MAP.x0 - 1, j0 / 2 + MAP.z0 - 1, i1 / 2 + MAP.x0 + 1.5, j1 / 2 + MAP.z0 + 1.5] }); this.#cut(); this.since = 0; this.jobs = null;
  }
  // 河面碰到乾坑的三角形切細,只留坑外的;切口藏在土堤底下
  #cut() {
    const D = this.dry, hole = (x, z) => { const k = at(x, z); return D[k] || D[k + 1] || D[k - 1] || D[k + W] || D[k - W]; }, pos = [], flow = []; if (this.patch) { this.#drop(this.patch); this.patch = null; }
    for (const m of this.strips) {
      const g = m.geometry, P = g.attributes.position.array, F = g.attributes.flow.array, ix = g.index, I0 = (this.keep ??= new Map()).get(ix)?.I ?? ix.array.slice(); let hit = false; const I = ix.array; I.set(I0); for (let t = 0; t < I0.length; t += 3) {
        const a = I0[t] * 3, b = I0[t + 1] * 3, c = I0[t + 2] * 3, x0 = min(P[a], P[b], P[c]), x1 = max(P[a], P[b], P[c]), z0 = min(P[a + 2], P[b + 2], P[c + 2]), z1 = max(P[a + 2], P[b + 2], P[c + 2]); if (!this.B.some(q => x1 > q.box[0] && x0 < q.box[2] && z1 > q.box[1] && z0 < q.box[3])) continue; const n = clamp(ceil(max(x1 - x0, z1 - z0) / 0.5), 1, 24), S = []; let cut = 0;
        const p = (i, j) => { const u = i / n, v = j / n, w = 1 - u - v; return [P[a] * w + P[b] * u + P[c] * v, P[a + 1], P[a + 2] * w + P[b + 2] * u + P[c + 2] * v, F[a] * w + F[b] * u + F[c] * v, F[a + 1] * w + F[b + 1] * u + F[c + 1] * v, F[a + 2] * w + F[b + 2] * u + F[c + 2] * v]; };
        for (let i = 0; i < n; i++) for (let j = 0; j < n - i; j++) for (const q of j < n - i - 1 ? [[[i, j], [i + 1, j], [i, j + 1]], [[i + 1, j], [i + 1, j + 1], [i, j + 1]]] : [[[i, j], [i + 1, j], [i, j + 1]]]) { const V = q.map(e => p(...e)); if (hole((V[0][0] + V[1][0] + V[2][0]) / 3, (V[0][2] + V[1][2] + V[2][2]) / 3)) cut++; else S.push(V); }
        if (!cut) continue; hit = true; I[t] = I[t + 1] = I[t + 2] = 0; for (const V of S) for (const v of V) { pos.push(v[0], v[1], v[2]); flow.push(v[3], v[4], v[5]); }
      } if (hit || this.keep.has(ix)) { this.keep.set(ix, { I: I0 }); ix.needsUpdate = true; } }
    if (pos.length) { const g = new THREE.BufferGeometry(); g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3)); g.setAttribute('flow', new THREE.Float32BufferAttribute(flow, 3)); this.patch = this.#add(g); }
  }

  // ───── 河水找到最薄的地方 ─────
  // 全部落完、塵土也落定了才算:這時的地形才是最後的樣子。相通的坑當成一個
  *#settle() {
    const { S, rub: R } = this, G = S.ground, A = G.maps.H, h = k => G.at(A, X(k), Z(k)), seen = new Uint8Array(W * H); let n = 0;
    for (const b of this.B) { if (b.done) continue; b.done = true; for (const k0 of b.Q) {
      if (++n % 4000 === 0) yield; if (seen[k0] || R.wet[k0] > 127 || h(k0) > LOW) continue; const C = [k0]; seen[k0] = 1; let low = k0, lo = h(k0), open = -1; for (let q = 0; q < C.length; q++) { if (q % 1200 === 1199) yield; const k = C[q]; for (const d of NEAR4) { const m = k + d; if (seen[m]) continue; const y = h(m); if (y > LOW) continue; if (R.wet[m] > 127) { open = k; continue; } seen[m] = 1; C.push(m); if (y < lo) { lo = y; low = m; } } } yield;
      if (C.length < 60 || lo > -0.6) continue; const p = yield* this.#breach(C, open, low, lo, b); if (p) { this.P.push(p); yield; } } }
  }
  // 從坑往外找最省力的路到河裡:又薄又低的那一段。回傳一處要進水的坑
  *#breach(C, open, low, lo, b) {
    const { S, rub: R } = this, G = S.ground, A = G.maps.H, h = k => G.at(A, X(k), Z(k)), inside = new Set(C), from = new Map(), cost = new Map(), heap = new Heap(); let end = -1, n = 0; if (open >= 0) { from.set(open, -1); end = open; } else {
      for (const k of C) for (const d of NEAR4) if (!inside.has(k + d)) { from.set(k, -1); cost.set(k, 0); heap.push(0, k, 0); break; } yield;
      while (heap.n) { const [c, k, l] = heap.pop(); if (c > cost.get(k)) continue; if (R.wet[k] > 127 && h(k) < -0.35) { end = k; break; } if (l > WALLED * 2) continue; if (++n % 260 === 0) yield; for (const [i, j, e] of NEAR8) { const m = k + i + j * W; if (inside.has(m)) continue; const y = R.wet[m] > 127 ? 0 : max(0, h(m) + 0.7), q = c + e * (0.3 + y ** 1.4); if (q < (cost.get(m) ?? 1e9)) { cost.set(m, q); from.set(m, k); heap.push(q, m, l + e); } } } } if (end < 0) return null;
    // 路線:河裡 → 缺口 → 順著坑壁往下
    const L = []; for (let k = end; k >= 0; k = from.get(k)) L.push([X(k), Z(k)]); const m0 = L[0], m1 = L[min(L.length - 1, 5)] ?? [X(low), Z(low)], d0 = hypot(m0[0] - m1[0], m0[1] - m1[1]) || 1; for (let i = 1; i <= 5; i++) L.unshift([m0[0] + (m0[0] - m1[0]) / d0 * i * 0.9, m0[1] + (m0[1] - m1[1]) / d0 * i * 0.9]); const nb = L.length, E = [X(low), Z(low)], g = (x, z) => (G.y(x, z) * 2 + G.y(x + 1, z) + G.y(x - 1, z) + G.y(x, z + 1) + G.y(x, z - 1)) / 6;
    let [x, z] = L[nb - 1], dx = 0, dz = 0; for (let i = 0; i < 160 && hypot(E[0] - x, E[1] - z) > 1.2 && G.y(x, z) > lo + 0.3; i++) { const e = 1.4, gx = g(x - e, z) - g(x + e, z), gz = g(x, z - e) - g(x, z + e), gl = hypot(gx, gz) || 1, l = hypot(E[0] - x, E[1] - z), k = min(1, gl * 1.2); let u = gx / gl * k + (E[0] - x) / l * 0.75 + dx * 0.8, v = gz / gl * k + (E[1] - z) / l * 0.75 + dz * 0.8; const q = hypot(u, v) || 1; dx = u / q; dz = v / q; x += dx * 0.6; z += dz * 0.6; L.push([x, z]); if (i % 40 === 39) yield; }
    let P = L; for (let k = 0; k < 5; k++) P = P.map((p, i) => i && i < P.length - 1 ? [(P[i - 1][0] + p[0] * 2 + P[i + 1][0]) / 4, (P[i - 1][1] + p[1] * 2 + P[i + 1][1]) / 4] : p);
    // 溝多深、水多厚;s:離起點幾公尺。溪流在河面的切口前浮出來一點點,蓋住那道邊
    const rk = clamp((b.r - 8) / 22, 0, 1), wide = mix(1.7, 3.2, rk), N = P.length, s = [0], ax = [], ya = [], hw = [], top = []; for (let i = 1; i < N; i++) s.push(s[i - 1] + hypot(P[i][0] - P[i - 1][0], P[i][1] - P[i - 1][1])); const sE = s[nb - 1]; let a = -0.78, need = 0.3; for (let i = 0; i < N; i++) { const y = top[i] = G.y(...P[i]); if (i >= nb - 2) a = min(a - 0.015, max(y - mix(0.42, 0.70, rk) * sm(0, 6, s[N - 1] - s[i] + 1.5), lo - 0.1)); ax.push(a); hw.push(wide * (i < nb ? 1 : mix(1, 0.72, sm(0, 6, s[i] - sE)) * (1 + 0.22 * sin(s[i] * 0.7 + b.x))) ); ya.push(min(mix(-0.05, 0.015, sm(-2.4, -1.4, s[i] - sE)), a + mix(0.80, 0.24, sm(-0.8, 5, s[i] - sE)))); if (i > 4 && i < nb && y > 0) need = max(need, min(0.97, (y + 0.10) / (y - a))); }
    // 沖成溝:先鋪在一張小圖上再交給地形
    const cx = (min(...P.map(p => p[0])) + max(...P.map(p => p[0]))) / 2, cz = (min(...P.map(p => p[1])) + max(...P.map(p => p[1]))) / 2, rr = max(...P.map(p => max(abs(p[0] - cx), abs(p[1] - cz)))) + wide * 2.4, gw = ceil(rr * 2 / CELL) + 2, ox = cx - rr, oz = cz - rr, M = new Float32Array(gw * gw).fill(1e3); for (let i = 0; i < N - 1; i++) for (let q = 0; q < 3; q++) { const t = q / 3, px = mix(P[i][0], P[i + 1][0], t), pz = mix(P[i][1], P[i + 1][1], t), y = mix(ax[i], ax[i + 1], t), w = mix(hw[i], hw[i + 1], t) * (1 + 0.18 * sin(px * 1.9 + pz * 2.3)), e = w * 2.3, c0 = floor((px - ox) / CELL), r0 = floor((pz - oz) / CELL), m = ceil(e / CELL); for (let v = max(0, r0 - m); v <= min(gw - 1, r0 + m); v++) for (let u = max(0, c0 - m); u <= min(gw - 1, c0 + m); u++) { const l = hypot(ox + (u + 0.5) * CELL - px, oz + (v + 0.5) * CELL - pz) / w; if (l < 2.3) M[v * gw + u] = min(M[v * gw + u], y + 0.62 * l * l + 0.10 * l * sin(px * 3.1 + u) * 0.5); } } yield;
    const o = yield* G.gully(cx, cz, rr, (x, z) => { const u = floor((x - ox) / CELL), v = floor((z - oz) / CELL); return u < 0 || v < 0 || u >= gw || v >= gw ? 1e3 : M[v * gw + u]; }); yield;
    // 沖完之後連成一片的低處,就是最後的水面
    const h2 = k => { const x = X(k), z = Z(k), u = floor((x - ox) / CELL), v = floor((z - oz) / CELL), y = h(k); return u < 0 || v < 0 || u >= gw || v >= gw ? y : min(y, M[v * gw + u]); }, F = [low], got = new Set(F); for (let q = 0; q < F.length && q < 60000; q++) { if (q % 900 === 899) yield; for (const d of NEAR4) { const m = F[q] + d; if (got.has(m) || R.wet[m] > 127 || h2(m) > -0.03) continue; got.add(m); F.push(m); } } yield;
    // 缺口那一條的河面也挖掉,由溪流接手
    for (let i = 0; i < N; i++) { if (s[i] < sE - 1.1 || s[i] > sE + 8) continue; const e = hw[i] * 1.5 + 0.5; for (let v = -e; v <= e; v += 0.5) for (let u = -e; u <= e; u += 0.5) if (hypot(u, v) < e && !(i < N - 1 && (u * (P[i + 1][0] - P[i][0]) + v * (P[i + 1][1] - P[i][1])) < 0 && s[i] < sE)) this.dry[at(P[i][0] + u, P[i][1] + v)] = 1; } b.box = [min(b.box[0], cx - rr), min(b.box[1], cz - rr), max(b.box[2], cx + rr), max(b.box[3], cz + rr)]; yield; this.#cut(); yield;
    const slot = [...Array(15)].map((_, i) => i + 1).find(i => R.pond[i] < -900 && !this.P.some(p => p.slot === i)) ?? 0, B = [W, H, 0, 0]; for (const k of F) { if (slot) R.wet[k] = slot; const i = k % W, j = (k - i) / W; B[0] = min(B[0], i); B[1] = min(B[1], j); B[2] = max(B[2], i); B[3] = max(B[3], j); } R.sendWet(B[0], B[1], B[2] - B[0] + 1, B[3] - B[1] + 1); yield; const sh = this.#sheet(F, E[0], E[1], 0.16); for (let i = 1; i < sh.g.attributes.position.array.length; i += 3) sh.g.attributes.position.array[i] = lo - 0.5; yield;
    const probe = [b.x, b.z, b.r + 6]; S.water.probe.push(probe); return { slot, box: B, F, got, x: b.x, z: b.z, r: b.r, E, lo, P, s, ax, ya, hw, need, o, sE, ib: nb, g: sh.g, m: sh.m, rill: this.#rill(P, s, ya, hw), probe, t: 0, age: this.since, wait: DRY - 1.5 - this.since, front: 0, k: 0, y: -1e3, Te: open >= 0 ? 0.5 : clamp(2.2 + (sE - 4) * 0.35, 2.5, 6), full: mix(45, 70, rk), steam: 0, puff: 0, wash: 0, done: false };
  }
  // 溪流的網格:沿著溝一段段,寬度每段七個點
  #rill(P, s, ya, hw) {
    const N = P.length, C = 7, pos = new Float32Array(N * C * 3), nor = new Float32Array(N * C * 3), tan = new Float32Array(N * C * 3), st = new Float32Array(N * C * 4), idx = []; for (let i = 0; i < N; i++) { const a = max(0, i - 1), b = min(N - 1, i + 1), dx = P[b][0] - P[a][0], dz = P[b][1] - P[a][1], dy = ya[b] - ya[a], l = hypot(dx, dz) || 1, q = hypot(l, dy), sl = -dy / l; for (let c = 0; c < C; c++) { const u = c / (C - 1) * 2 - 1, v = i * C + c; pos.set([P[i][0] - dz / l * u * hw[i] * 1.35, -50, P[i][1] + dx / l * u * hw[i] * 1.35], v * 3); nor.set([-dx / l * dy / q, l / q, -dz / l * dy / q], v * 3); tan.set([dx / q, dy / q, dz / q], v * 3); st.set([s[i], u, clamp(sl, 0, 1.2), hw[i]], v * 4); } if (i) for (let c = 0; c < C - 1; c++) { const v = (i - 1) * C + c; idx.push(v, v + 1, v + C, v + 1, v + C + 1, v + C); } }
    const g = new THREE.BufferGeometry(); for (const [k, a, n] of [['position', pos, 3], ['normal', nor, 3], ['aT', tan, 3], ['aS', st, 4]]) g.setAttribute(k, new THREE.BufferAttribute(a, n)); g.setIndex(idx); const m = new THREE.Mesh(g, this.mat); m.matrixAutoUpdate = m.frustumCulled = m.visible = false; this.S.scene.add(m); return { g, m, C };
  }

  // ───── 每幀 ─────
  update(dt) {
    if (dt <= 0) return; if (this.L.length) for (const o of this.L) { if (o.done) continue; o.t += dt; const k = min(1, o.t / o.T), y = o.lo + (TOP - o.lo) * (1 - (1 - k) ** 2), A = o.g.attributes.position; for (let i = 1; i < A.array.length; i += 3) A.array[i] = y; A.needsUpdate = true; if (k >= 1) { o.done = true; const R = this.rub; for (const q of o.Q) R.wet[q] = 255; R.wetOn = true; R.sendWet(); } }
    if (this.B.length) { this.since += dt; if (!this.jobs && this.B.some(b => !b.done) && this.since > DRY - 4.5 && (this.S.doom?.hits ?? []).every(h => h.done)) this.jobs = this.#settle(); if (this.jobs) { const t0 = performance.now(); while (performance.now() - t0 < 1.5) if (this.jobs.next().done) { this.jobs = null; break; } } }
    let up = false; for (const p of this.P) if (!p.done) { this.#pour(p, dt); up ||= !p.done && p.y > -90; } if (up) this.rub.till = max(this.rub.till, this.rub.t + 5); this.rub.rising = up;
  }
  // 一處坑:沖垮 → 水頭往下跑 → 慢慢漲
  #pour(p, dt) {
    const { S, rub: R } = this, G = S.ground, D = S.doom; p.age += dt; if ((p.wait -= dt) > 0) return; p.t += dt;
    if (p.k < 1) { p.k = min(1, (p.t / p.Te) ** 1.5); p.wash += dt; if (p.k >= 1 || p.wash > 0.12) { p.wash = 0; G.wash(p.o, p.k); } if (p.k >= 1) { R.dig(p.P[p.ib - 1][0], p.P[p.ib - 1][1], p.hw[0] * 2 + p.sE / 2); D?.craters?.push({ x: p.P[p.ib >> 1][0], z: p.P[p.ib >> 1][1], r: 3.6 }); const f = S.life?.nav?.block?.(p.P[p.ib >> 1][0], p.P[p.ib >> 1][1], p.hw[0] * 1.6); if (f) D?.undo?.push(f); } }
    if (p.k < p.need) return; const all = p.s[p.s.length - 1]; if (!p.front) { D?.emit?.('slap', p.P[p.ib - 1][0], p.P[p.ib - 1][1], 5); D?.sk?.burst('water', p.P[p.ib - 1][0], p.ya[p.ib - 1], p.P[p.ib - 1][1], { v: 6, r: p.hw[0] * 0.7, life: 1.8, n: 260, ground: p.ya[p.ib - 1] - 0.6, low: 0.35 }); } p.front += dt * (4.2 + 0.03 * p.front); const run = p.front > all;
    // 水位:一開始慢一點,坑底的熔岩紋多留一會兒
    if (run) { p.rise ??= 0; p.span ??= max(18, p.full - p.age); p.rise += dt; const k = min(1, p.rise / p.span); p.y = p.lo + (TOP - p.lo) * k ** 1.12; if (p.slot) R.pond[p.slot] = p.y; const A = p.g.attributes.position; for (let i = 1; i < A.array.length; i += 3) A.array[i] = p.y; A.needsUpdate = true; this.#wet(p, dt, k); if (k >= 1) return this.#full(p); }
    // 溪流:水頭還沒到的地方埋在土裡;坑快滿的時候水勢變小
    const { g, m, C } = p.rill, A = g.attributes.position, amt = min(1, p.front / 6) * (1 - 0.5 * sm(-0.8, -0.1, p.y)); m.visible = true; for (let i = 0; i < p.s.length; i++) for (let c = 0; c < C; c++) { const u = c / (C - 1) * 2 - 1, k = sm(p.front, p.front - 2.4, p.s[i] + u * u * 2.6 + 0.5 * sin(c * 2.3 + i)) * amt, lip = p.s[i] - p.sE; A.array[(i * C + c) * 3 + 1] = p.ya[i] - (1 - k) * (lip < -1.6 ? k < 0.01 ? 1 : 0.06 : 1.1) - (lip < -1.3 ? 0.03 * max(0, sin(c * 1.9 + i * 1.3)) : 0); } A.needsUpdate = true; if ((p.puff2 = (p.puff2 ?? 1) - dt) < 0) { p.puff2 = 2.2 + random() * 1.2; if (run) { let i = p.ib; while (i < p.s.length - 1 && p.ya[i] > p.y) i++; fx.waves.push({ x: p.P[i][0], z: p.P[i][1], k: 0.03, age: 5.5 }); if (fx.waves.length > 6) fx.waves.shift(); } D?.emit?.('slap', p.P[p.ib - 1][0], p.P[p.ib - 1][1], 1.2 + random()); }
  }
  // 漲到還紅著的地方冒白煙;淹到的火熄掉
  #wet(p, dt, k) {
    const { S } = this, D = S.doom; if (!D) return; if (p.steam === 0 || p.steam === 1 && k > 0.22) { D.plume?.vent?.({ x: p.E[0], y: p.y + 0.4, z: p.E[1], r: p.r * (p.steam ? 0.24 : 0.13) + 0.8, T: p.steam ? 13 : 8, heat: 1.2, soot: 0, white: 3 }); p.steam++; }
    if ((p.puff -= dt) < 0) { p.puff = 0.16 + 0.5 * k; if (k < 0.62) for (let n = 0; n < 12; n++) { const q = p.F[random() * p.F.length | 0], x = X(q), z = Z(q), g = S.ground.y(x, z); if (abs(g - p.y) > 0.25) continue; const c = 0.62 + 0.16 * random(); D.sp?.add('smoke', x, p.y + 0.3, z, { vy: 0.9 + random(), size: 0.5 + 0.4 * random(), grow: 1.8 + 1.8 * random(), life: 2.6 + 2.2 * random(), color: [c, c, c * 0.98], alpha: 0.34 * (1 - k), lift: 0.8, wind: 0.5, drag: 0.3, spin: random() - 0.5 }); break; } }
    if ((p.quench = (p.quench ?? 0) - dt) < 0) { p.quench = 0.6; const hit = (x, y, z) => y < p.y + 0.35 && p.got.has(at(x, z)); for (const f of D.fires ?? []) if (!f.wood && hit(f.x, f.y, f.z)) f.t = max(f.t, f.dur * 0.9); const B = D.blaze; if (B?.o) for (const o of B.live) { const q = B.pos(o.q); if (hit(...q)) o.t = max(o.t, o.D + 1.5); } }
  }
  #full(p) { const R = this.rub; p.done = true; for (const k of p.F) R.wet[k] = 255; R.sendWet(p.box[0], p.box[1], p.box[2] - p.box[0] + 1, p.box[3] - p.box[1] + 1); this.#still(p); }
  #still(p) { const { m, g } = p.rill; if (m.parent) { m.parent.remove(m); g.dispose(); } }
  clear() {
    const P = this.S.water.probe, off = q => { const i = P.indexOf(q); if (i >= 0) P.splice(i, 1); }; for (const o of this.L) { this.#drop(o.m); off(o.probe); } for (const p of this.P) { this.#still(p); this.#drop(p.m); off(p.probe); } if (this.patch) this.#drop(this.patch); this.patch = null; for (const [ix, { I }] of this.keep ?? []) { ix.array.set(I); ix.needsUpdate = true; } this.keep = null; this.dry?.fill(0); this.L = []; this.P = []; this.B = []; this.jobs = null; this.next = null; this.since = 0; this.rub.rising = false; }
}
const NEAR8 = [[1, 0, 1], [-1, 0, 1], [0, 1, 1], [0, -1, 1], [1, 1, 1.41], [1, -1, 1.41], [-1, 1, 1.41], [-1, -1, 1.41]];
class Heap {
  a = []; get n() { return this.a.length; }
  push(...e) { const a = this.a; let i = a.push(e) - 1; while (i) { const p = (i - 1) >> 1; if (a[p][0] <= a[i][0]) break; [a[p], a[i]] = [a[i], a[p]]; i = p; } }
  pop() { const a = this.a, r = a[0], e = a.pop(); if (a.length) { a[0] = e; let i = 0; for (;;) { let c = i * 2 + 1; if (c >= a.length) break; if (c + 1 < a.length && a[c + 1][0] < a[c][0]) c++; if (a[i][0] <= a[c][0]) break; [a[i], a[c]] = [a[c], a[i]]; i = c; } } return r; }
}
