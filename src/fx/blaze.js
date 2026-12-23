// 火沿著木頭燒:把落點四周的木料(柱、樑、板壁、草頂、蓆棚)記進一格格的圖,火從一格傳到旁邊,往上最快、順風也快;
// 燒過的地方變焦黑、邊緣還紅著(貼圖 charTex,材質查得到)。樑架燒得差不多了,屋頂就塌。只燒中彈的與緊鄰的,不會燒掉整座城。
// 平常半公尺一格;範圍大(等級高、隕石雨)就把格子放大成 1、1.5、2…公尺,格數不變,所以多大的場面都一樣快。
//   blaze.place(c, y0, reach); blaze.scan(c, R, then);  blaze.spark(x, y, z, r, n);  blaze.update(dt);  blaze.douse(x, y, z, r);  blaze.reset();
import { charTex, charU } from '../core/shade.js';
import { LAYER } from '../core/materials.js';

const { width: NX, height: NY, depth: NZ } = charTex.value.image, BX = 16, BY = 11, CAP = 2200, { min, max, abs, sin, cos, sqrt, hypot, floor, ceil, round, random, exp } = Math, R = (a = 1, b) => b === undefined ? random() * a : a + random() * (b - a), sm = (a, b, x) => { const t = max(0, min(1, (x - a) / (b - a))); return t * t * (3 - 2 * t); };   // BX、BY:分塊上傳,一塊 16×11×16 格
const WIND = [0.86, -0.50], TICK = 0.2, hash = k => { const s = sin(k * 12.9898) * 43758.5453; return s - floor(s); };

export class Blaze {
  constructor(S, doom) {
    this.S = S; this.doom = doom; const n = NX * NY * NZ; this.C = 0.5; this.fuel = new Uint8Array(n); this.st = new Uint8Array(n); this.home = new Uint16Array(n); this.char = charTex.value.image.data; this.o = null; this.live = []; this.homes = [null]; this.P = new Map(); this.jobs = []; this.acc = 0; this.dirty = new Set(); this.wood = new Map(); this.hid = new Map(); this.used = false;
    this.slow = new Set(['timber', 'studded', 'planks', 'planksGrey', 'bark', 'bark2'].map(k => LAYER[k])); this.fast = new Set(['thatch', 'reed', 'bamboo', 'mat', 'hessian', 'linen'].map(k => LAYER[k]));
  }
  get on() { return this.o !== null; }
  // 這一帶的地圖以落點為中心,涵蓋半徑 reach。離原來的太遠、或原來的格子太細罩不住,才搬
  place(c, y0, reach = 32) { const C = max(0.5, ceil(reach / (NX * 0.5) * 2 - 0.12) / 2); if (this.o && C <= this.C && hypot(c.x - this.o[0] - NX * this.C / 2, c.z - this.o[2] - NZ * this.C / 2) + reach * 0.8 < NX * this.C / 2 + 8) return; this.#wipe(); this.C = C; this.o = [round((c.x - NX * C / 2) / C) * C, y0 - 0.75, round((c.z - NZ * C / 2) / C) * C]; charU.org.value.set(...this.o, C); charU.size.value.set(NX * C, NY * C, NZ * C, 1); }
  #wipe() { if (this.used) { this.fuel.fill(0); this.st.fill(0); this.home.fill(0); this.char.fill(0); for (let k = 0; k < NZ; k += BX) for (let j = 0; j < NY; j += BY) for (let i = 0; i < NX; i += BX) this.dirty.add(((k / BX) * (NY / BY) + j / BY) * (NX / BX) + i / BX); this.#upload(); } this.used = false; this.live = []; this.homes = [null]; this.P.clear(); this.jobs = []; this.wood.clear(); this.hid.clear(); }
  at(x, y, z) { const o = this.o, C = this.C, i = floor((x - o[0]) / C), j = floor((y - o[1]) / C), k = floor((z - o[2]) / C); return i < 0 || j < 0 || k < 0 || i >= NX || j >= NY || k >= NZ ? -1 : (k * NY + j) * NX + i; }
  pos(q) { const C = this.C, i = q % NX, j = floor(q / NX) % NY, k = floor(q / (NX * NY)); return [this.o[0] + (i + 0.5) * C, this.o[1] + (j + 0.5) * C, this.o[2] + (k + 0.5) * C]; }

  // ───── 哪裡有木頭 ─────
  // 撞擊之後才掃(炸飛的已經不在了),分幾幀做完;做完再把附近點著。掃過又沒再挨打的房子不重掃
  scan(c, rad, then) { this.jobs.push(this.#scan(c, rad, then)); }
  *#scan(c, rad, then) {
    const { city } = this.doom.ruin, L = []; for (const q of city.byCell.values()) { if (q.C.solo || hypot(q.C.c.x - c.x, q.C.c.z - c.z) > q.C.r + rad) continue; yield* city.ready(q.C); for (const h of q.L) { const d = hypot(h.x - c.x, h.z - c.z) - hypot(h.w, h.d) / 2; if (d < rad) L.push([d, h, q]); } } L.sort((a, b) => a[0] - b[0]);
    for (const [, h, q] of L) { const w = this.wood.get(h.id); if (w && w.ver === (h.ver ?? 0)) continue; if (!this.o) return; this.#house(h, q, w); yield; }
    // 還沒垮的城樓
    const K = this.doom.keep; if (K?.live) { let n = 0; for (const b of K.B) { if (b.st || b.lay < 0 || !(this.slow.has(b.lay) || this.fast.has(b.lay))) continue; const m = b.h[0], ax = b.h0.indexOf(max(...b.h0)), k = ceil(m / this.C); for (let i = -k; i <= k; i++) { const p = [...b.p]; p[ax] += m * i / k; this.#put(p[0], p[1], p[2], 0.25, false, 0); } if (++n % 600 === 0) yield; } }
    then?.();
  }
  // 一棟房子還剩哪些木頭:照構件的外框撒點。歪掉、垮掉的照倒下之後的位置
  #house(h, q, old) {
    const C = this.C, g = this.S.ground.y(h.x, h.z), rk = h.rack, th = rk?.th ?? 0, flat = th > 0.9; if (old) { for (const v of old.L) if (this.st[v] !== 2) { this.fuel[v] = 0; this.home[v] = 0; } const gone = new Set(old.L); this.live = this.live.filter(o => { if (!gone.has(o.q)) return true; this.st[o.q] = 0; return false; }); } const L = []; this.wood.set(h.id, { ver: h.ver ?? 0, L });
    let id = this.hid.get(h.id) ?? 0; if (!id && h.foot && h.w * h.d > 8 && h.w * h.d < 420) { id = this.homes.length; this.hid.set(h.id, id); this.homes.push({ s: h.foot, c: h.c, q: h.s, g, all: 0, hot: 0, t0: 0, done: flat }); } const hm = id ? this.homes[id] : null; if (hm) { hm.all = hm.hot = 0; if (flat) hm.done = true; }
    const sn = sin(th), cs = cos(th), he = rk?.he ?? 0, put = (x, y, z, a, fast, moved) => { if (moved && rk) { const H = y - h.y; if (H > 0) { const e = min(H, he); x += rk.dir[0] * sn * e; z += rk.dir[1] * sn * e; y -= (1 - cs) * e; } } const v = this.#put(x, y, z, a, fast, id); if (v >= 0) { L.push(v); if (hm && y > g + 2.1) hm.all++; } };
    for (const p of q.parts) { const r = h.r[p.kind]; if (!r) continue; for (let k = r[0]; k < r[1]; k++) { if (p.st[k] === 1) continue; const l = p.lay[k], fast = this.fast.has(l); if (!fast && !this.slow.has(l)) continue; const a = p.a[k], b = p.b[k], d = p.h[k], nu = max(1, ceil(2 * a / C)), nv = max(1, ceil(2 * b / C)), nw = max(1, ceil(2 * d / C)), sheet = p.big[k] === 1, ar = 4 * (a * b + b * d + a * d) / (nu * nv * nw), mv = p.st[k] === 2;
      if (sheet) { const I = p.geo.index.array, V = p.geo.attributes.position.array; for (let t = p.t0[k]; t <= p.t1[k]; t += 2) { const i = I[t * 3] * 3, j = I[t * 3 + 2] * 3; for (const f of C < 0.8 ? [0.2, 0.5, 0.8] : [0.5]) put(V[i] + (V[j] - V[i]) * f, V[i + 1] + (V[j + 1] - V[i + 1]) * f, V[i + 2] + (V[j + 2] - V[i + 2]) * f, 0.3, fast, mv); } continue; }
      for (let i = 0; i < nu; i++) for (let j = 0; j < nv; j++) for (let e = 0; e < nw; e++) { const u = a * ((i + 0.5) / nu * 2 - 1), w = d * ((e + 0.5) / nw * 2 - 1); put(p.x[k] + u * h.c + w * h.s, p.y[k] + b * ((j + 0.5) / nv * 2 - 1), p.z[k] - u * h.s + w * h.c, ar, fast, mv); } } }
  }
  // 回傳新登記的格號(本來就有的回 -1)
  #put(x, y, z, a, fast, id) { const q = this.at(x, y, z); if (q < 0 || this.st[q]) return -1; const f = this.fuel[q]; this.used = true; this.fuel[q] = min(127, (f & 127) + a * 60 + 1) | (fast || f & 128 ? 128 : 0); if (f) return -1; this.home[q] = id; return q; }

  // 這些地方的木頭沒了(炸飛、垮掉):火也跟著沒有
  purge(gone, r = null) { if (!this.o) return; const { C, o: O, fuel } = this; this.live = this.live.filter(o => { const p = this.pos(o.q); if (!gone(...p, o.q)) return true; this.st[o.q] = 0; fuel[o.q] = 0; this.char[o.q * 2 + 1] = 0; this.#mark(o.q); return false; }); if (r) { const [x, y, z, R] = r, n = ceil(R / C), a = floor((x - O[0]) / C), b = floor((y - O[1]) / C), c = floor((z - O[2]) / C); for (let k = max(0, c - n); k <= min(NZ - 1, c + n); k++) for (let j = max(0, b - n); j <= min(NY - 1, b + n); j++) for (let i = max(0, a - n), q = (k * NY + j) * NX + i, e = min(NX - 1, a + n); i <= e; i++, q++) if (fuel[q] && gone(O[0] + (i + 0.5) * C, O[1] + (j + 0.5) * C, O[2] + (k + 0.5) * C, q)) fuel[q] = 0; } }
  // ───── 點火、蔓延 ─────
  #light(q, D = null) { if (!this.fuel[q] || this.st[q] || this.live.length > CAP) return false; this.st[q] = 1; const f = this.fuel[q], fast = f > 127, h = this.home[q], z = (this.C * 2) ** 0.4; this.live.push({ q, i: q % NX, j: floor(q / NX) % NY, k: floor(q / (NX * NY)), t: R(-0.4, 0), D: D ?? (fast ? R(9, 17) : R(20, 42)) * z, fast, m: 0.45 + min(1, (f & 127) / 60) * 0.55, h: 0 }); if (h && !this.homes[h].t0) this.homes[h].t0 = this.S.time; return true; }
  // 在一點附近挑幾格木頭點著
  spark(x, y, z, r, n) { if (!this.o) return 0; let hit = 0; for (let i = 0; i < n * 14 && hit < n; i++) { const a = R(6.283), d = r * sqrt(random()), q = this.at(x + cos(a) * d, y + R(-0.8, 1.6) * min(2.2, 0.5 + r * 0.5), z + sin(a) * d); if (q >= 0 && this.#light(q)) hit++; } return hit; }
  #tick(dt) {
    const { fuel, st, char, live: L, C, o: O } = this, W = NX * NY, slow = 0.5 / C; for (let a = 0; a < L.length; a++) { const o = L[a], v = o.q * 2; o.t += dt; if (o.t > o.D + 7) { st[o.q] = 2; char[v + 1] = 0; this.#mark(o.q); L[a--] = L[L.length - 1]; L.pop(); continue; } o.h = sm(0, o.fast ? 1.6 : 3.0, o.t) * sm(o.D + 2, o.D * 0.62, o.t); const c0 = char[v], c1 = char[v + 1]; char[v] = max(c0, 255 * sm(0.2, 5.5, o.t)); char[v + 1] = 255 * max(o.h * 0.75, sm(o.D + 7, o.D * 0.8, o.t) * 0.8 * sm(1, 5, o.t)); if (char[v] !== c0 || abs(char[v + 1] - c1) > 2) this.#mark(o.q); else char[v + 1] = c1;
      const h = this.home[o.q]; if (h && o.t > 5 && !o.c) { o.c = true; const H = this.homes[h]; if (O[1] + o.j * C > H.g + 2.1) H.hot++; }
      if (o.h < 0.45 || o.t < 1) continue; for (let n = 0; n < 4; n++) { const di = floor(R(3)) - 1, dk = floor(R(3)) - 1, dj = random() < 0.62 ? floor(R(3)) : -1, i = o.i + di, j = o.j + dj, k = o.k + dk; if (i < 0 || j < 0 || k < 0 || i >= NX || j >= NY || k >= NZ) continue; const q = k * W + j * NX + i, f = fuel[q]; if (!f || st[q]) continue; const p = (dj > 0 ? 0.42 : dj === 0 ? 0.20 : 0.05) * (f > 127 ? 1.9 : 0.8) * (1 + 0.45 * (di * WIND[0] + dk * WIND[1])) * o.h * dt / 0.2 * 0.62 * slow; if (random() > p) continue; if (this.zones.every(z => hypot(O[0] + i * C - z.x, O[2] + k * C - z.z) > z.r)) continue; this.#light(q); } }
    this.#homes();
  }
  zones = [];   // 火最遠燒到哪裡:每個落點一圈
  #mark(q) { const i = q % NX, j = floor(q / NX) % NY, k = floor(q / (NX * NY)); this.dirty.add((floor(k / BX) * (NY / BY) + floor(j / BY)) * (NX / BX) + floor(i / BX)); }
  // 屋架燒透了就塌:中彈的那棟早一點,旁邊的晚一點
  #homes() { let n = 0; for (let id = 1; id < this.homes.length; id++) { const h = this.homes[id]; if (h.done || !h.t0 || h.all < 12 * (0.5 / this.C) ** 2) continue; if (h.gate ??= this.S.bastion.isGate(h.s.x, h.s.z, 2)) if (!(this.doom.siege > 1.7)) continue;   // 城樓:一顆只燒掉一部分,挨到第二顆以後才會燒垮
      const age = this.S.time - h.t0, k = h.hot / h.all; if (((age > 9 && k > 0.34) || (age > 24 && k > 0.24)) && n++ < 1) { h.done = true; this.doom.topple(h); this.#sink(id); } } }
  // 塌下來之後:高處的火跟著掉到地上,瓦礫堆裡繼續悶燒
  #sink(id) {
    const h = this.homes[id], { C, o: O } = this, B = this.S.bastion, gate = B.isGate(h.s.x, h.s.z, 2), y = gate ? 12 : h.g; this.live = this.live.filter(o => { if (this.home[o.q] !== id || O[1] + o.j * C < y + 1.6) return true; this.st[o.q] = 2; this.char[o.q * 2 + 1] = 0; this.#mark(o.q); return false; }); const r = ceil((h.s.w + h.s.d) / C), ci = floor((h.s.x - O[0]) / C), ck = floor((h.s.z - O[2]) / C), j0 = max(0, floor((y + 1.6 - O[1]) / C)); for (let k = max(0, ck - r); k <= min(NZ - 1, ck + r); k++) for (let j = j0; j < NY; j++) for (let i = max(0, ci - r); i <= min(NX - 1, ci + r); i++) { const q = (k * NY + j) * NX + i; if (this.home[q] === id) this.fuel[q] = 0; }
    for (let n = 0; n < h.s.w * h.s.d * 1.1 * (0.5 / C) ** 1.5; n++) { const u = R(-0.5, 0.5) * h.s.w, v = R(-0.5, 0.5) * h.s.d, x = h.s.x + u * h.c + v * h.q, z = h.s.z - u * h.q + v * h.c, q = this.at(x, max(h.g, B.height(x, z)) + R(0.15, 1.1), z); if (q < 0) continue; this.fuel[q] = 90; this.st[q] = 0; this.home[q] = 0; if (random() < 0.42) this.#light(q, R(24, 48)); } }

  // 潑水:這一圈的火熄掉大半,濕了就不再燒
  douse(x, y, z, r) { let n = 0; r = max(r, this.C * 1.2); for (const o of this.live) { const p = this.pos(o.q); if (hypot(p[0] - x, (p[1] - y) * 0.6, p[2] - z) < r) { o.t = max(o.t, o.D + 1.5); n++; } } return n; }
  // 火在哪幾處冒出來:一公尺半左右一塊,合成一簇;位置與大小慢慢變,不會跳
  #group(dt) {
    const C = this.C, gx = max(1, round(1.5 / C)), gy = max(1, round(2 / C)), kw = (C * 2) ** 2, M = new Map(); for (const o of this.live) { if (o.h < 0.06) continue; const id = (floor(o.k / gx) * 64 + floor(o.j / gy)) * 256 + floor(o.i / gx); let g = M.get(id); if (!g) M.set(id, g = { w: 0, x: 0, y: 0, z: 0, lo: 1e9, n: 0 }); const w = o.h * o.m * (o.fast ? 1.25 : 1); g.w += w; g.x += o.i * w; g.y += o.j * w; g.z += o.k * w; g.lo = min(g.lo, o.j); g.n++; }
    const P = this.P, e = 1 - exp(-dt * 2.6); for (const [id, g] of M) { const x = this.o[0] + (g.x / g.w + 0.5) * C, y = this.o[1] + (g.lo * 0.5 + g.y / g.w * 0.5) * C + min(0.25, C / 2), z = this.o[2] + (g.z / g.w + 0.5) * C; let p = P.get(id); if (!p) { const r = hash(id), r2 = hash(id + 7.7), j = (C - 0.5) * 0.4; P.set(id, p = { x, y, z, w: 0, r, r2, jx: (r - 0.5) * j, jz: (r2 - 0.5) * j }); } p.x += (x + p.jx - p.x) * e; p.y += (y - p.y) * e; p.z += (z + p.jz - p.z) * e; p.goal = g.w * kw; } for (const [id, p] of P) { if (!M.has(id)) p.goal = 0; p.w += (p.goal - p.w) * e; if (p.w < 0.03 && !p.goal) P.delete(id); }
  }

  update(dt) {
    if (!this.o || dt <= 0) return; const t0 = performance.now(); while (this.jobs.length && performance.now() - t0 < 2) if (this.jobs[0].next().done) this.jobs.shift(); this.acc += dt; if (this.acc >= TICK) { this.#tick(this.acc); this.acc = 0; } this.#group(dt); this.#upload(60);
  }
  // 只送有變的那幾塊,一幀最多 n 塊
  #upload(n = 1e9) { const be = this.S.renderer.backend, tex = be.get(charTex.value)?.texture; if (!tex || !this.dirty.size) return; for (const b of this.dirty) { if (n-- <= 0) break; this.dirty.delete(b); const i = b % (NX / BX), j = floor(b / (NX / BX)) % (NY / BY), k = floor(b / (NX / BX * (NY / BY))); be.device.queue.writeTexture({ texture: tex, origin: [i * BX, j * BY, k * BX] }, this.char, { offset: ((k * BX * NY + j * BY) * NX + i * BX) * 2, bytesPerRow: NX * 2, rowsPerImage: NY }, [BX, BY, BX]); } }
  reset() { this.#wipe(); this.zones = []; this.o = null; charU.size.value.w = 0; }
}
