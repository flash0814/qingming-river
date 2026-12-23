// 潛火隊:塵埃落定後,一隊人提著水桶趕來,一桶一桶把火潑熄。汴京真有這樣專管救火的隊伍。
// 人從圍觀的群眾裡挑(驚慌名單裡的 st 改成 'aid' 就歸這裡管),照「到最近的火有多遠」的流場走。
import { solve, N, RAD } from './panic.js';

const { sin, cos, min, max, hypot, atan2, random, sqrt } = Math, R = (a = 1, b) => b === undefined ? random() * a : a + random() * (b - a), wrap = a => atan2(sin(a), cos(a)), TEAM = 12;

export class Brigade {
  constructor(S, doom) { this.S = S; this.doom = doom; this.L = []; this.job = null; this.A = null; this.next = 0; }
  // 進場前先發一只桶(藏著),讓掛件與著色器先備好
  prepare() { const f = this.S.life.people.list.find(f => f.c.model.name === 'male'); if (f) this.#pail(f, false); }
  #pail(f, on) { if (!f.pail) { const n = f.held.length; try { this.S.life.director.carry.give(f, 'bucketHand', { clip: 'bucket_run' }); } catch { return; } if (f.held.length === n) return; f.pail = f.held.pop(); } f.c.show(f.pail, on); }

  // 召集:離鏡頭看得到的那一側最近的十來個壯丁
  muster() {
    const { doom } = this, c = doom.c, v = this.S.view.pos, a0 = atan2(v.x - c.x, v.z - c.z) + (random() < 0.5 ? 0.7 : -0.7), far = 40 * doom.Z, mx = c.x + sin(a0) * far, mz = c.z + cos(a0) * far; if (this.L.length || !doom.fires.length) return;
    const P = doom.panic.L.filter(a => !a.stuck && a.f.kind !== 'child' && !a.old && !a.w && !a.robe && (a.st === 'slow' || a.st === 'watch' || a.st === 'run') && hypot(a.x - c.x, a.z - c.z) > 18).sort((a, b) => hypot(a.x - mx, a.z - mz) - hypot(b.x - mx, b.z - mz)).slice(0, TEAM); if (P.length < 3) return;
    for (const a of P) { a.st = 'aid'; a.aid = 'go'; a.t = 0; a.v ||= 0; a.sp = R(3.0, 3.9); this.#run(a, true); this.L.push(a); } this.next = 0; doom.emit('brigade', P.length);
  }
  #run(a, full) { const f = a.f; this.#pail(f, true); const k = f.has('bucket_run') ? 'bucket_run' : 'run'; f.act(k, { rate: a.sp / max(0.4, f.info(k).speed * f.s), fade: 0.3 }); a.full = full; }

  // 每隔幾秒重算一次「到最近的火」的流場,分幾幀算完再換上
  *#field() {
    const P = this.doom.panic, cost = P.cost.slice(), S0 = [], F = new Float32Array(N * N), gx = new Float32Array(N * N), gz = new Float32Array(N * N), { x0, z0, g } = P; for (const o of this.doom.fires) { if (o.k !== undefined && o.t > 3 && o.k < 0.1) continue; const big = o.size > 1.9, r0 = o.size * 0.8 + 1.7, r1 = r0 + (big ? 3.6 : 1.7), v0 = max(0, 2.4 - o.size) * 9, w = Math.ceil(r1 / g), ci = Math.round((o.x - x0) / g), cj = Math.round((o.z - z0) / g); for (let j = -w; j <= w; j++) for (let i = -w; i <= w; i++) { const u = ci + i, v = cj + j, d = hypot(i, j) * g; if (u < 0 || v < 0 || u >= N || v >= N || d > r1) continue; const k = v * N + u; if (cost[k] < 0) continue; if (d < r0) cost[k] += 14; else if (cost[k] < (big ? 4.6 : 3.4)) S0.push([k, v0 + (cost[k] > 3.4 ? 3 : 0)]); } } yield;   // 小火的起始代價高:先救大火
    if (!S0.length) return null; yield* solve(cost, S0.filter(s => cost[s[0]] < 14), F, gx, gz, 5000); return { F, gx, gz };
  }
  #at(x, z) { const P = this.doom.panic, i = Math.round((x - P.x0) / P.g), j = Math.round((z - P.z0) / P.g); if (i < 1 || j < 1 || i >= N - 1 || j >= N - 1) return -1; return j * N + i; }

  // 潑出去的水:一片水珠朝火飛,火小一圈,冒出白汽
  #splash(a, o) {
    const { doom } = this, { sp, sk } = doom, d = atan2(o.x - a.x, o.z - a.z), x = a.x + sin(d) * 0.7, z = a.z + cos(d) * 0.7; sk.burst('water', x, a.y + 1.35, z, { v: 7.5, r: 0.12, life: 1.3, n: 260, ground: a.y - 0.05, low: 0, aim: d });
    doom.later.push([0.45, () => { if (o.wood) doom.blaze.douse(o.x, o.y, o.z, 2.8); o.size *= o.size > 2 ? 0.80 : 0.68; if (o.size < 0.75) o.t = max(o.t, o.dur * 0.86); if (doom.plume?.has(o.x, o.y, o.z)) doom.puffs.push({ x: o.x, y: o.y + 0.8, z: o.z, r: 1.3, t: 0, T: 1.5, heat: 1.6, soot: 0, white: 4.5 }); else for (let i = 0; i < 4; i++) sp.add('smoke', o.x + R(-0.7, 0.7), o.y + 0.5, o.z + R(-0.7, 0.7), { vx: R(-0.5, 0.5), vy: R(1.6, 2.8), vz: R(-0.5, 0.5), size: 0.5, grow: R(1.6, 2.7), life: R(2.2, 3.8), from: 6, color: [0.86, 0.86, 0.84], alpha: 0.5, lift: 0.8, wind: 0.6, spin: R(-0.3, 0.3) }); doom.emit('douse', o.x, o.y, o.z); }]);
  }

  update(dt) {
    if (!this.L.length) return; const { doom, S } = this, P = doom.panic, nav = S.life.nav, G = S.ground; if (this.job) { const t0 = performance.now(); while (performance.now() - t0 < 1.6) { const r = this.job.next(); if (r.done) { if (r.value) this.A = r.value; this.job = null; this.next = 5; break; } } } else if ((this.next -= dt) <= 0 && doom.fires.length) this.job = this.#field();
    if (!doom.fires.length) { this.dismiss(); return; } if (!this.A) { /* 第一張流場還沒好:先往落點跑 */ }
    for (const a of this.L) {
      const f = a.f; a.t += dt; if (a.aid === 'throw') { a.yaw += wrap(a.face - a.yaw) * min(1, dt * 9); f.put(a.x, a.y, a.z, a.yaw); if (!a.out && a.t > 0.95) { a.out = true; a.full = false; if (a.fire) this.#splash(a, a.fire); } if (a.t > 1.65) { a.aid = 'back'; a.t = 0; a.far = R(2.2, 4.6); a.v = 1; this.#run(a, false); } continue; }
      if (a.aid === 'fill') { if (a.t > a.far) { a.aid = 'go'; a.t = 0; this.#run(a, true); } f.put(a.x, a.y, a.z, a.yaw); continue; }
      let dx, dz, d = 9; const k = this.#at(a.x, a.z), go = a.aid === 'go'; if (go) { if (this.A && k >= 0 && this.A.F[k] < 1e8) { dx = this.A.gx[k]; dz = this.A.gz[k]; d = this.A.F[k]; } else { const l = hypot(doom.c.x - a.x, doom.c.z - a.z) || 1; dx = (doom.c.x - a.x) / l; dz = (doom.c.z - a.z) / l; } } else { dx = k >= 0 ? P.gx[k] : 0; dz = k >= 0 ? P.gz[k] : 0; if (a.t > a.far) { a.aid = 'fill'; a.t = 0; a.far = R(0.5, 1.3); f.act(f.has('stand_fold') ? 'stand' : 'stand', { fade: 0.35 }); continue; } }
      if (go) { let o = null, b = 1e9; for (const q of doom.fires) { const e = hypot(q.x - a.x, q.z - a.z) - q.size * 0.8; if (e < b && q.k !== 0) { b = e; o = q; } } if (o && (b < 2.3 || (b < (o.size > 1.9 ? 5.4 : 3.5) && !dx && !dz))) { a.aid = 'throw'; a.t = 0; a.out = false; a.fire = o; a.face = atan2(o.x - a.x, o.z - a.z); f.act(f.has('douse') ? 'douse' : 'wave', { rate: 1, fade: 0.18, phase: 0 }); continue; } }
      for (const b of this.L) if (b !== a) { const ex = a.x - b.x, ez = a.z - b.z, q = ex * ex + ez * ez; if (q < 1 && q > 1e-5) { const l = sqrt(q); dx += ex / l * (1 - l) * 1.4; dz += ez / l * (1 - l) * 1.4; } }
      if (nav.clear(a.x + dx * 0.6, a.z + dz * 0.6) < 0.35) { dx += (nav.clear(a.x + 0.7, a.z) - nav.clear(a.x - 0.7, a.z)) * 0.9; dz += (nav.clear(a.x, a.z + 0.7) - nav.clear(a.x, a.z - 0.7)) * 0.9; }
      const tn = wrap(atan2(dx, dz) - a.yaw); a.yaw += tn * min(1, dt * 6); a.v += (a.sp * (1 - 0.5 * min(1, Math.abs(tn))) - a.v) * min(1, dt * 3); const nx = a.x + sin(a.yaw) * a.v * dt, nz = a.z + cos(a.yaw) * a.v * dt; if (G.y(nx, nz) > 0.9 || nav.y(nx, nz) - G.y(nx, nz) > 0.8) { a.x = nx; a.z = nz; } else a.yaw += Math.PI * dt * 2; a.y += (nav.y(a.x, a.z) - a.y) * min(1, dt * 13); f.put(a.x, a.y, a.z, a.yaw);
    }
  }
  // 火熄了(或又有隕石):放下桶,回到人群裡
  dismiss() { for (const a of this.L) { if (a.f.pail) a.f.c.show(a.f.pail, false); if (a.st === 'aid') { a.st = 'watch'; a.t = R(1, 4); a.f.act(random() < 0.5 ? 'look' : 'stand', { fade: 0.5 }); } } this.L = []; this.job = this.A = null; }
}
