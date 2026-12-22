// 火沿著木頭燒:把落點四周的木料(柱、樑、板壁、草頂、蓆棚)記進半公尺一格的圖,火從一格傳到旁邊,往上最快、順風也快;
// 燒過的地方變焦黑、邊緣還紅著(貼圖 charTex,材質查得到)。樑架燒得差不多了,屋頂就塌。只燒中彈的與緊鄰的,不會燒掉整座城。
//   blaze.place(c); blaze.scan(c, R);  blaze.spark(x, y, z, r, n);  blaze.update(dt);  blaze.douse(x, y, z, r);  blaze.reset();
import { charTex, charU } from '../core/shade.js';
import { LAYER } from '../core/materials.js';

const NX = 128, NY = 46, NZ = 128, C = 0.5, { min, max, abs, sin, cos, sqrt, hypot, floor, ceil, round, random, exp } = Math, R = (a = 1, b) => b === undefined ? random() * a : a + random() * (b - a), sm = (a, b, x) => { const t = max(0, min(1, (x - a) / (b - a))); return t * t * (3 - 2 * t); };
const WIND = [0.86, -0.50], TICK = 0.2, hash = k => { const s = sin(k * 12.9898) * 43758.5453; return s - floor(s); };

export class Blaze {
  constructor(S, doom) {
    this.S = S; this.doom = doom; const n = NX * NY * NZ; this.fuel = new Uint8Array(n); this.st = new Uint8Array(n); this.home = new Uint8Array(n); this.char = new Uint8Array(n * 2); this.o = null; this.live = []; this.homes = [null]; this.P = new Map(); this.jobs = []; this.acc = 0; this.dirty = null; this.seen = new Set();
    this.slow = new Set(['timber', 'studded', 'planks', 'planksGrey', 'bark', 'bark2'].map(k => LAYER[k])); this.fast = new Set(['thatch', 'reed', 'bamboo', 'mat', 'hessian', 'linen'].map(k => LAYER[k])); charU.size.value.set(NX * C, NY * C, NZ * C, 0);
  }
  get on() { return this.o !== null; }
  // 這一帶的地圖以落點為中心。離原來的太遠才搬
  place(c, y0) { if (this.o && hypot(c.x - this.o[0] - NX * C / 2, c.z - this.o[2] - NZ * C / 2) < 20) return; this.#wipe(); this.o = [round((c.x - NX * C / 2) / C) * C, y0 - 0.75, round((c.z - NZ * C / 2) / C) * C]; charU.org.value.set(...this.o, 0); charU.size.value.w = 1; this.dirty = [0, 0, 0, NX, NY, NZ]; }
  #wipe() { this.fuel.fill(0); this.st.fill(0); this.home.fill(0); this.char.fill(0); this.live = []; this.homes = [null]; this.P.clear(); this.jobs = []; this.seen.clear(); }
  at(x, y, z) { const o = this.o, i = floor((x - o[0]) / C), j = floor((y - o[1]) / C), k = floor((z - o[2]) / C); return i < 0 || j < 0 || k < 0 || i >= NX || j >= NY || k >= NZ ? -1 : (k * NY + j) * NX + i; }
  pos(q) { const i = q % NX, j = floor(q / NX) % NY, k = floor(q / (NX * NY)); return [this.o[0] + (i + 0.5) * C, this.o[1] + (j + 0.5) * C, this.o[2] + (k + 0.5) * C]; }

  // ───── 哪裡有木頭 ─────
  // 撞擊之後才掃(炸飛的已經不在了),分幾幀做完;做完再把附近點著
  scan(c, rad, then) { this.jobs.push(this.#scan(c, rad, then)); }
  *#scan(c, rad, then) {
    const T = this.S.town, near = T.solids.filter(s => hypot(s.x - c.x, s.z - c.z) < rad + max(s.w, s.d) * 0.6 && s.w * s.d > 8 && s.w * s.d < 420), ids = near.map(s => { let id = this.homes.findIndex(h => h?.s === s); if (id < 0) { id = this.homes.length; this.homes.push({ s, c: cos(s.ry), q: sin(s.ry), g: this.S.ground.y(s.x, s.z), all: 0, hot: 0, t0: 0, done: false }); } return id; }), home = (x, z) => { for (const id of ids) { const h = this.homes[id], dx = x - h.s.x, dz = z - h.s.z; if (abs(dx * h.c - dz * h.q) < h.s.w / 2 + 1.1 && abs(dx * h.q + dz * h.c) < h.s.d / 2 + 1.1) return id; } return 0; };
    const put = (x, y, z, a, fast) => { const q = this.at(x, y, z); if (q < 0 || this.st[q]) return; const f = this.fuel[q]; if (!f) { const h = this.home[q] = home(x, z); if (h && y > this.homes[h].g + 2.1) this.homes[h].all++; } this.fuel[q] = min(127, f + a * 60 + 1) | (fast || f & 128 ? 128 : 0); };
    for (const G of T.cells) { if (G.solo || hypot(G.c.x - c.x, G.c.z - c.z) > G.r + rad) continue; for (const part of ['main', 'fine']) { const g = G[part]?.geometry; if (!g) continue; const I = g.index.array, P = g.attributes.position.array, M = g.attributes.mat.array; let work = 0; for (let t = 0; t < I.length; t += 3) {
      if (++work > 9000) { work = 0; yield; } const a = I[t] * 3, b = I[t + 1] * 3; if (a === b) continue; const x = P[a], z = P[a + 2]; if (abs(x - c.x) > rad || abs(z - c.z) > rad) continue; const l = M[I[t] * 4], fast = this.fast.has(l); if (!fast && !this.slow.has(l)) continue; const d = I[t + 2] * 3, ux = P[b] - x, uy = P[b + 1] - P[a + 1], uz = P[b + 2] - z, vx = P[d] - x, vy = P[d + 1] - P[a + 1], vz = P[d + 2] - z, ar = 0.5 * hypot(uy * vz - uz * vy, uz * vx - ux * vz, ux * vy - uy * vx), n = min(24, max(1, ceil(max(hypot(ux, uy, uz), hypot(vx, vy, vz)) / 0.55))); work += 5 + n * n * 4;
      for (let i = 0; i < n; i++) for (let j = 0; j < n - i; j++) { const u = (i + 0.33) / n, v = (j + 0.33) / n; put(x + ux * u + vx * v, P[a + 1] + uy * u + vy * v, z + uz * u + vz * v, ar * 2 / (n * n), fast); } } yield; } }
    // 還沒垮的城樓
    const K = this.doom.keep; if (K?.live) { let n = 0; for (const b of K.B) { if (b.st || b.lay < 0 || !(this.slow.has(b.lay) || this.fast.has(b.lay))) continue; const m = max(...b.h), ax = b.h.indexOf(m), k = ceil(m / 0.5); for (let i = -k; i <= k; i++) { const p = [...b.p]; p[ax] += m * i / k; put(p[0], p[1], p[2], 0.25, false); } if (++n % 400 === 0) yield; } }
    then?.();
  }

  // 這些地方的木頭沒了(炸飛、垮掉):火也跟著沒有
  purge(gone, r = null) { if (!this.o) return; this.live = this.live.filter(o => { const p = this.pos(o.q); if (!gone(...p, o.q)) return true; this.st[o.q] = 0; this.fuel[o.q] = 0; this.char[o.q * 2 + 1] = 0; return false; }); if (r) { const [x, y, z, R] = r, n = ceil(R / C), a = floor((x - this.o[0]) / C), b = floor((y - this.o[1]) / C), c = floor((z - this.o[2]) / C); for (let k = max(0, c - n); k <= min(NZ - 1, c + n); k++) for (let j = max(0, b - n); j <= min(NY - 1, b + n); j++) for (let i = max(0, a - n); i <= min(NX - 1, a + n); i++) { const q = (k * NY + j) * NX + i; if (this.fuel[q] && gone(...this.pos(q), q)) this.fuel[q] = 0; } } }
  // ───── 點火、蔓延 ─────
  #light(q, D = null) { if (!this.fuel[q] || this.st[q] || this.live.length > 1500) return false; this.st[q] = 1; const f = this.fuel[q], fast = f > 127, h = this.home[q]; this.live.push({ q, i: q % NX, j: floor(q / NX) % NY, k: floor(q / (NX * NY)), t: R(-0.4, 0), D: D ?? (fast ? R(9, 17) : R(20, 42)), fast, m: 0.45 + min(1, (f & 127) / 60) * 0.55, h: 0 }); if (h && !this.homes[h].t0) this.homes[h].t0 = this.S.time; return true; }
  // 在一點附近挑幾格木頭點著
  spark(x, y, z, r, n) { if (!this.o) return 0; let hit = 0; for (let i = 0; i < n * 14 && hit < n; i++) { const a = R(6.283), d = r * sqrt(random()), q = this.at(x + cos(a) * d, y + R(-0.8, 1.6) * min(2.2, 0.5 + r * 0.5), z + sin(a) * d); if (q >= 0 && this.#light(q)) hit++; } return hit; }
  #tick(dt) {
    const c = this.doom.c, fuel = this.fuel, st = this.st, W = [NX, NX * NY], L = this.live, lim = this.lim ?? 15; let x0 = 1e9, y0 = 1e9, z0 = 1e9, x1 = -1, y1 = -1, z1 = -1;     for (let a = 0; a < L.length; a++) { const o = L[a]; o.t += dt; if (o.t > o.D + 7) { st[o.q] = 2; this.char[o.q * 2 + 1] = 0; L[a--] = L[L.length - 1]; L.pop(); continue; } o.h = sm(0, o.fast ? 1.6 : 3.0, o.t) * sm(o.D + 2, o.D * 0.62, o.t); const v = o.q * 2; this.char[v] = max(this.char[v], 255 * sm(0.2, 5.5, o.t)); this.char[v + 1] = 255 * max(o.h * 0.75, sm(o.D + 7, o.D * 0.8, o.t) * 0.8 * sm(1, 5, o.t)); x0 = min(x0, o.i); x1 = max(x1, o.i); y0 = min(y0, o.j); y1 = max(y1, o.j); z0 = min(z0, o.k); z1 = max(z1, o.k);
      const h = this.home[o.q]; if (h && o.t > 5 && !o.c) { o.c = true; const H = this.homes[h]; if (this.o[1] + o.j * C > H.g + 2.1) H.hot++; }
      if (o.h < 0.45 || o.t < 1) continue; for (let n = 0; n < 4; n++) { const di = floor(R(3)) - 1, dk = floor(R(3)) - 1, dj = random() < 0.62 ? floor(R(3)) : -1, i = o.i + di, j = o.j + dj, k = o.k + dk; if (i < 0 || j < 0 || k < 0 || i >= NX || j >= NY || k >= NZ) continue; const q = k * W[1] + j * W[0] + i, f = fuel[q]; if (!f || st[q]) continue; const p = (dj > 0 ? 0.42 : dj === 0 ? 0.20 : 0.05) * (f > 127 ? 1.9 : 0.8) * (1 + 0.45 * (di * WIND[0] + dk * WIND[1])) * o.h * dt / 0.2 * 0.62; if (random() > p) continue; if (this.zones.every(z => hypot(this.o[0] + i * C - z.x, this.o[2] + k * C - z.z) > z.r)) continue; this.#light(q); } }
    if (x1 >= 0) this.#mark(x0, y0, z0, x1 + 1, y1 + 1, z1 + 1); this.#homes();
  }
  zones = [];   // 火最遠燒到哪裡:每個落點一圈
  #mark(...b) { const d = this.dirty; if (!d) this.dirty = b; else for (let i = 0; i < 3; i++) { d[i] = min(d[i], b[i]); d[i + 3] = max(d[i + 3], b[i + 3]); } }
  // 屋架燒透了就塌:中彈的那棟早一點,旁邊的晚一點
  #homes() { for (let id = 1; id < this.homes.length; id++) { const h = this.homes[id]; if (h.done || !h.t0 || h.all < 12) continue; if (h.gate ??= this.S.bastion.isGate(h.s.x, h.s.z, 2)) if (!(this.doom.siege > 1.7)) continue;   // 城樓:一顆只燒掉一部分,挨到第二顆以後才會燒垮
      const age = this.S.time - h.t0, k = h.hot / h.all; if ((age > 9 && k > 0.34) || (age > 24 && k > 0.24)) { h.done = true; this.doom.topple(h); this.#sink(id); } } }
  // 塌下來之後:高處的火跟著掉到地上,瓦礫堆裡繼續悶燒
  #sink(id) {
    const h = this.homes[id], B = this.S.bastion, gate = B.isGate(h.s.x, h.s.z, 2), y = gate ? 12 : h.g; this.live = this.live.filter(o => { if (this.home[o.q] !== id || this.o[1] + o.j * C < y + 1.6) return true; this.st[o.q] = 2; this.char[o.q * 2 + 1] = 0; return false; }); for (let q = 0; q < this.fuel.length; q++) if (this.home[q] === id && this.o[1] + (floor(q / NX) % NY) * C > y + 1.6) this.fuel[q] = 0;
    for (let n = 0; n < h.s.w * h.s.d * 1.1; n++) { const u = R(-0.5, 0.5) * h.s.w, v = R(-0.5, 0.5) * h.s.d, x = h.s.x + u * h.c + v * h.q, z = h.s.z - u * h.q + v * h.c, q = this.at(x, max(h.g, B.height(x, z)) + R(0.15, 1.1), z); if (q < 0) continue; this.fuel[q] = 90; this.st[q] = 0; this.home[q] = 0; if (random() < 0.42) this.#light(q, R(24, 48)); } }

  // 潑水:這一圈的火熄掉大半,濕了就不再燒
  douse(x, y, z, r) { let n = 0; for (const o of this.live) { const p = this.pos(o.q); if (hypot(p[0] - x, (p[1] - y) * 0.6, p[2] - z) < r) { o.t = max(o.t, o.D + 1.5); n++; } } return n; }
  // 火在哪幾處冒出來:一公尺半一塊,合成一簇;位置與大小慢慢變,不會跳
  #group(dt) {
    const M = new Map(); for (const o of this.live) { if (o.h < 0.06) continue; const i = floor(o.i / 3), j = floor(o.j / 4), k = floor(o.k / 3), id = (k * 64 + j) * 64 + i; let g = M.get(id); if (!g) M.set(id, g = { w: 0, x: 0, y: 0, z: 0, lo: 1e9, n: 0 }); const w = o.h * o.m * (o.fast ? 1.25 : 1); g.w += w; g.x += o.i * w; g.y += o.j * w; g.z += o.k * w; g.lo = min(g.lo, o.j); g.n++; }
    const P = this.P, e = 1 - exp(-dt * 2.6); for (const [id, g] of M) { const x = this.o[0] + (g.x / g.w + 0.5) * C, y = this.o[1] + (g.lo * 0.5 + g.y / g.w * 0.5) * C, z = this.o[2] + (g.z / g.w + 0.5) * C; let p = P.get(id); if (!p) P.set(id, p = { x, y, z, w: 0, r: hash(id), r2: hash(id + 7.7) }); p.x += (x - p.x) * e; p.y += (y - p.y) * e; p.z += (z - p.z) * e; p.goal = g.w; } for (const [id, p] of P) { if (!M.has(id)) p.goal = 0; p.w += (p.goal - p.w) * e; if (p.w < 0.03 && !p.goal) P.delete(id); }
  }

  update(dt) {
    if (!this.o || dt <= 0) return; const t0 = performance.now(); while (this.jobs.length && performance.now() - t0 < 1.8) if (this.jobs[0].next().done) this.jobs.shift(); this.acc += dt; if (this.acc >= TICK) { this.#tick(this.acc); this.acc = 0; } this.#group(dt); this.#upload();
  }
  #upload() { const d = this.dirty, tex = this.S.renderer.backend.get(charTex.value)?.texture; if (!d || !tex) return; this.dirty = null; const [x, y, z, X, Y, Z] = d, w = X - x, h = Y - y, n = Z - z, B = new Uint8Array(w * h * n * 2); for (let k = 0; k < n; k++) for (let j = 0; j < h; j++) { const s = (((k + z) * NY + j + y) * NX + x) * 2; B.set(this.char.subarray(s, s + w * 2), (k * h + j) * w * 2); } this.S.renderer.backend.device.queue.writeTexture({ texture: tex, origin: [x, y, z] }, B, { bytesPerRow: w * 2, rowsPerImage: h }, [w, h, n]); }
  reset() { this.#wipe(); this.zones = []; if (this.o) { this.dirty = [0, 0, 0, NX, NY, NZ]; this.#upload(); } this.o = null; charU.size.value.w = 0; }
}
