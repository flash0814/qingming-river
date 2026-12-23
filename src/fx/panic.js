// 驚慌的人群:先抬頭、指天,接著沿街奔逃;靠近的被氣浪掀翻、趴一會兒再爬起來跑;逃遠了停下來回頭看,平靜之後才回到原來的位置。
// 控制權用 Folk.panic 換手:1 = 位置與動作都由這裡管,2 = 只管動作(船上、樓上的人走不開)。
import { waveT } from './state.js';

const { sin, cos, min, max, abs, sqrt, exp, hypot, atan2, PI, floor, random } = Math, R = (a = 1, b) => b === undefined ? random() * a : a + random() * (b - a), wrap = a => atan2(sin(a), cos(a)), pick = a => a[floor(random() * a.length)];
export const RAD = 88, N = RAD * 2 + 1; const SAFE = 64;   // 流場:N×N 格,平常一公尺一格(this.g);等級高、顆數多時格子放大,罩住更遠的人

// 流場:從 seeds(格號,或 [格號, 起始代價])往外算每一格最省力的路(桶式佇列的最短路),再求下坡的方向。cost 小於零的格子不能走;every 給分幀用
export function* solve(cost, seeds, F, gx, gz, every = 1e9) {
  F.fill(1e9); const B = [[]], put = (k, v) => { F[k] = v; const b = floor(v * 2); (B[b] ??= []).push(k); }; let c = 0; for (const s of seeds) { const k = s[0] ?? s, v = s[1] ?? 0; if (v < F[k]) put(k, v); }
  for (let b = 0; b < B.length; b++) { const Q = B[b]; if (!Q) continue; for (let q = 0; q < Q.length; q++) { if (++c % every === 0) yield; const k = Q[q], v = F[k]; if (floor(v * 2) < b) continue; const i = k % N, j = (k - i) / N; for (let e = -1; e <= 1; e++) for (let a = -1; a <= 1; a++) { if (!a && !e) continue; const u = i + a, w = j + e; if (u < 0 || w < 0 || u >= N || w >= N) continue; const m = w * N + u; if (cost[m] < 0) continue; const t = v + cost[m] * (a && e ? 1.414 : 1); if (t < F[m] - 1e-3) put(m, t); } } }
  for (let j = 1; j < N - 1; j++) { if (every < 1e8 && j % 40 === 0) yield; for (let i = 1; i < N - 1; i++) { const k = j * N + i; let x = 0, z = 0; if (F[k] < 1e8) for (let e = -1; e <= 1; e++) for (let a = -1; a <= 1; a++) { const m = (j + e) * N + i + a; if ((!a && !e) || F[m] > 1e8) continue; const w = max(0, F[k] - F[m]) ** 2 / (a * a + e * e); x += a * w; z += e * w; } const l = hypot(x, z); gx[k] = l ? x / l : 0; gz[k] = l ? z / l : 0; } }
}

export class Panic {
  constructor(S, doom) { this.S = S; this.doom = doom; this.L = []; this.f = new Float32Array(N * N); this.gx = new Float32Array(N * N); this.gz = new Float32Array(N * N); this.hash = new Map(); this.t = 0; this.last = -1e9; this.near = 0; this.g = 1; this.s = 1; this.trains = []; this.lost = []; this.turned = []; }

  // ───── 開始 ─────
  // hits:這一場的所有落點(第一個是主落點);s:等級的尺寸倍率
  begin(c, hits = [c], s = 1) {
    const S = this.S, life = S.life, D = life.director, W = life.W, g0 = this.g = min(2.6, max(1, (44 * s + 26) / RAD, (max(...hits.map(h => hypot(h.x - c.x, h.z - c.z))) + 30 * s ** 0.8) / RAD)); this.s = s; this.c = c; this.t = 0; this.last = 0; this.from = this.doom.shots.from; for (const a of this.L) a.due = null; this.#field(c, hits);
    const boat = new Set(D.vessels.flatMap(v => v.men?.map(m => m.f ?? m[1] ?? m) ?? [])), rec = new Map(); for (const o of W.w) rec.set(o.f, ['w', o]); for (const o of W.fixed) rec.set(o.f, ['f', o]); for (const o of D.still) rec.set(o.f, ['s', o]); const have = new Set(this.L.map(a => a.f));
    for (const f of life.people.list) {
      if (have.has(f) || f.c.items[f.i].hide || f.clip?.startsWith('ride')) continue; const d = hypot(f.x - c.x, f.z - c.z); if (d > (RAD - 3) * g0) continue; const [k, o] = rec.get(f) ?? ['t', null], g = life.nav.y(f.x, f.z), up = f.y > g + 2.2, stuck = boat.has(f) || up || (S.ground.y(f.x, f.z) < 0.6 && f.y < g + 0.6 && g < 1.4), old = f.kind === 'elder', kid = f.kind === 'child', w = f.c.model.name === 'female';
      this.L.push({ f, k, o, ship: boat.has(f) ? D.vessels.find(v => v.men?.some(m => (m.f ?? m[1] ?? m) === f)) : null, x: f.x, y: f.y, z: f.z, yaw: f.yaw, home: [f.x, f.y, f.z, f.yaw], clip0: f.clip, st: 'calm', t: 0, wait: (d < 26 ? R(1.5, 4.0) : R(1.9, 5.5)), sp: (old ? 2.5 : kid ? 2.9 : w ? 3.1 : 3.8) * R(0.86, 1.22), v: 0, stuck, brave: random(), old, w, robe: /scholar|merchant|clerk|elder|monk|lady|matron|maid/.test(f.variant), d });
    }
    // 隊伍:往外走的加速跑開,往落點走的停下來,牽趕的人丟下牲口就跑
    for (const T of D.trains) { if (T.off) continue; const p = T.parts[0]; if (p.x === undefined || hypot(p.x - c.x, p.z - c.z) > 80 * g0) continue; const out = (p.x - c.x) * (T.fx ?? 0) + (p.z - c.z) * (T.fz ?? 0) > 0, cart = T.parts.some(q => q.big); this.trains.push({ T, wait: R(2.6, 5), flee: out ? (cart ? 1.9 : 2.6) : 0 }); }
  }
  // 每一格到安全處要跑多遠:先往外算,靠近落點的地方很貴,水裡不能走,屋裡可以穿出來但慢
  #field(c, hits) {
    const { nav } = this.S.life, G = this.S.ground, n = N * N, q = this.g, s2 = this.s ** 2, cost = new Float32Array(n), base = this.cost = new Float32Array(n), H = [], x0 = this.x0 = Math.round(c.x) - RAD * q, z0 = this.z0 = Math.round(c.z) - RAD * q, L = hits.map(h => [h.x, h.z, h === c ? 16 : 11, 1 / ((h === c ? 225 : 130) * s2)]); for (let j = 0; j < N; j++) for (let i = 0; i < N; i++) { const x = x0 + i * q, z = z0 + j * q, k = j * N + i, g = G.y(x, z), y = nav.y(x, z), d = hypot(x - c.x, z - c.z); if (g < 1.5 && y - g < 0.8) { cost[k] = base[k] = -1; continue; } const w = nav.clear(x, z); let v = base[k] = w < 0.3 ? 4.5 : 1 + 2 * max(0, 1 - w / 1.3); for (const h of L) { const e = ((x - h[0]) ** 2 + (z - h[1]) ** 2) * h[3]; if (e < 5) v += h[2] * exp(-e); } cost[k] = v; if (d >= SAFE * q && w > 0.5) H.push(k); }
    for (const _ of solve(cost, H, this.f, this.gx, this.gz));
  }
  #flow(x, z) { const i = Math.round((x - this.x0) / this.g), j = Math.round((z - this.z0) / this.g); if (i < 1 || j < 1 || i >= N - 1 || j >= N - 1) return null; const k = j * N + i; return this.gx[k] || this.gz[k] ? [this.gx[k], this.gz[k], this.f[k]] : null; }

  // ───── 爆炸 ─────
  // A:衝擊波的半徑係數;s:等級的尺寸倍率。貼近的當下就飛出去,其餘的等前緣掃到才倒
  blast(q, k, A, s = 1) {
    // 車隊、牲口:火球裡的就此消失;單騎的掉頭狂奔
    for (const T of this.S.life.director.trains) { if (T.off || T.gone) continue; let d = 1e9; for (const p of T.parts) if (p.x !== undefined && !p.hid) d = min(d, hypot(p.x - q.x, p.z - q.z)); if (d < (k > 0.6 || s > 1.5 ? 13 * k * s : 3.2)) { T.gone = true; for (const p of T.parts) { p.hide(true); p.hid = true; } this.lost.push(T); } else if (k > 0.6 && d < 45 * s && T.flee === 0 && T.parts.length === 1 && !T.parts[0].big) { this.turned.push([T, T.dir, T.lat]); T.dir *= -1; T.lat *= -1; T.flee = 2.8; T.moving = null; } }
    this.last = this.t; const near = this.S.near; near?.startle(q.x, q.z, (40 + 90 * k) * sqrt(s)); for (const a of this.L) { const d = hypot(a.x - q.x, a.z - q.z), w = waveT(A, d); if (w < 0.02) this.#shove(a, q, k, s); else if (d < 62 * s) (a.due ??= []).push([this.t + w, q, k, s]); }
  }
  // 前緣掃到一個人:近的掀飛,中間的吹倒,遠一點的抱頭蹲下或拔腿就跑
  #shove(a, q, k, z) {
    const dx = a.x - q.x, dz = a.z - q.z, d = hypot(dx, dz), r0 = 12.5 * k * z, r1 = 25 * k * z, r2 = 40 * k * z, f = min(1.9, sqrt(z)), long = min(3, z); if (d < r0 + (a.stuck && a.y > q.y + 2.5 ? -3 : 0)) { if (a.st === 'air') return; const s = (15 - 9 * d / r0) * (0.7 + 0.3 * k) * R(0.8, 1.2) * f; this.#toss(a, dx, dz, s, R(3.4, 7) * (1.25 - 0.6 * d / r0) * (0.55 + 0.45 * k) * f, (d < r0 * 0.55 ? R(6, 19) : random() < 0.3 ? R(6, 15) : R(1.4, 5)) * long); }
    else if (a.st === 'air' || a.st === 'lie' || a.st === 'up') return;
    else if (d < r1 && !a.stuck && random() < 0.72 - 0.35 * (d - r0) / (r1 - r0)) this.#toss(a, dx, dz, (8.5 - 4.5 * (d - r0) / (r1 - r0)) * R(0.75, 1.2) * f, R(1.5, 3.3) * f, random() < 0.2 ? R(4, 10) : R(0.7, 3.2));
    else if (d < r2) { if (!a.f.panic) this.#take(a, a.stuck ? 2 : 1); if (random() < (d < r1 ? 0.7 : 0.4)) { a.st = 'cower'; a.t = random() < 0.25 ? R(6, 15) : R(0.8, 4); a.v = 0; this.#act(a, 'cower', R(0.9, 1.3), 0.16); } else if (a.st !== 'run') this.#run(a); }
    else if (a.st === 'gaze' || (a.st === 'calm' && a.f.panic)) a.t = min(a.t, R(0.1, 1.0)); else if (a.st === 'watch' && d < 60 * z) this.#run(a);
  }
  // 腳下的東西沒了:符合條件的人都拋出去
  fling(ok, q) { for (const a of this.L) { if (a.st === 'calm') { a.x = a.f.x; a.y = a.f.y; a.z = a.f.z; } if (a.st !== 'air' && ok(a)) this.#toss(a, a.x - q.x, a.z - q.z, R(3, 9), R(2, 6), R(4, 16)); } }
  // 船碎了:船上的人全部拋出去
  overboard(ship, q) { for (const a of this.L) if (a.ship === ship && a.st !== 'air') this.#toss(a, a.x - q.x, a.z - q.z, R(5, 11), R(4, 8), R(1.4, 5)); }
  #toss(a, dx, dz, s, up, long) { if (!a.f.panic || a.f.panic === 2) this.#take(a, 1); const u = max(0.6, hypot(dx, dz)); a.st = 'air'; a.vx = dx / u * s; a.vz = dz / u * s; a.vy = up; a.yaw = atan2(a.vx, a.vz); a.t = 0; a.stuck = false; a.long = long; this.#act(a, 'blown', R(0.9, 1.3), 0.12); }

  // ───── 換手 ─────
  #take(a, m) { const f = a.f; a.x = f.x; a.z = f.z; a.y = f.y; a.yaw = f.yaw; f.panic = m; if (f.held.length) { a.held = f.held.map(h => h.on !== false); f.drop(false); } }
  #act(a, clip, rate = 1, fade = 0.25) { const f = a.f; if (!f.has(clip)) clip = clip.startsWith('panic') ? (f.has('run') ? 'run' : 'walk') : 'stand'; f.act(clip, { rate, fade }); }
  #run(a) { const f = a.f, q = random(), c = a.brave < 0.12 && a.old ? 'old' : a.robe && q < 0.36 ? 'panic4' : q < 0.52 ? 'panic1' : q < 0.72 ? 'panic2' : q < 0.84 ? 'panic3' : q < 0.93 ? 'run' : 'run2', clip = f.has(c) ? c : f.has('run') ? 'run' : 'walk', k = f.info(clip); a.st = 'run'; a.t = 0; a.clip = clip; this.#act(a, clip, a.sp / max(0.4, k.speed * f.s), 0.28); a.wob = R(6.28); }

  // ───── 每幀 ─────
  // film:街景鏡頭開著時,人會自然讓開鏡頭,免得臉貼上來
  update(dt) {
    if (!this.L.length && !this.trains.length) return; this.t += dt; const S = this.S, nav = S.life.nav, G = S.ground, cam = S.camera.position, H = this.hash, t = this.t; H.clear(); let near = 0, cx = 0, cz = 0; const key = (x, z) => floor(x / 1.3) * 8192 + floor(z / 1.3); for (const a of this.L) if (a.st === 'run') { const k = key(a.x, a.z), b = H.get(k); if (b) b.push(a); else H.set(k, [a]); }
    const calm = t - this.last > 78 && !this.doom.busy, film = this.doom.shotN === 2 && this.doom.busy;
    for (const a of this.L) {
      const f = a.f; if (film && a.st !== 'air' && a.st !== 'calm' && f.panic === 1) { const ex = a.x - cam.x, ez = a.z - cam.z, d = hypot(ex, ez); if (d < 3.4) { const p = (3.4 - d) * (d < 1.6 ? 5 : 2.4) * dt / (d || 1); a.x += ex * p; a.z += ez * p; } }
      if (a.due) { const D = a.due; a.due = null; for (const e of D) if (t >= e[0]) this.#shove(a, e[1], e[2], e[3]); else (a.due ??= []).push(e); } if (a.st === 'calm') { if ((a.wait -= dt) > 0) { a.x = f.x; a.z = f.z; continue; } this.#take(a, a.stuck ? 2 : 1); a.st = 'gaze'; a.t = random() < 0.58 ? max(0.4, this.doom.HIT - t) + (a.d / 105) + R(0.15, 1.3) : a.d > 46 ? R(2.5, 5) : R(0.8, 2.2); a.face = this.from + R(-0.3, 0.3); this.#act(a, random() < 0.34 ? 'gaze_point' : 'gaze', R(0.8, 1.2), 0.35); continue; }
      if (a.st === 'gaze') { a.yaw += wrap(a.face - a.yaw) * min(1, dt * 5); if (f.panic === 1) f.put(a.x, a.y, a.z, a.yaw); if ((a.t -= dt) < 0) { if (a.stuck) { a.st = 'cower'; a.t = R(6, 16); this.#act(a, 'cower', R(0.85, 1.15), 0.4); } else this.#run(a); } }
      else if (a.st === 'air') { a.t += dt; a.vy -= 9.81 * dt; a.x += a.vx * dt; a.z += a.vz * dt; a.y += a.vy * dt; const g = nav.y(a.x, a.z), wet = G.y(a.x, a.z) < -0.2 && g < 0.2; f.put(a.x, a.y, a.z, a.yaw, -0.25 + min(1.1, a.t * 0.8), 0.2 * sin(a.t * 5)); if (a.vy < 0 && a.y <= (wet ? -0.5 : g)) { a.y = wet ? -0.62 : g; if (wet) { this.doom.sk.burst('water', a.x, 0.1, a.z, { v: 6, r: 0.5, life: 1.2, n: 160, ground: 0, low: 0.4 }); a.st = 'swim'; a.t = R(6, 14); this.#act(a, 'panic2', 0.7, 0.2); } else { a.st = 'lie'; a.t = a.long; this.#act(a, 'lie', 1, 0.16); } } }
      else if (a.st === 'lie') { const e = exp(-dt * 5.5); a.vx *= e; a.vz *= e; const nx = a.x + a.vx * dt, nz = a.z + a.vz * dt; if (G.y(nx, nz) > 0.4) { a.x = nx; a.z = nz; } a.y += (nav.y(a.x, a.z) - a.y) * min(1, dt * 14); f.put(a.x, a.y, a.z, a.yaw); if ((a.t -= dt) < 0) { a.st = 'up'; a.t = f.info('getup') ? 1.95 / 1.1 : 0.4; f.act('getup', { rate: 1.1, fade: 0.2, phase: 0 }); } }
      else if (a.st === 'up') { f.put(a.x, a.y, a.z, a.yaw); if ((a.t -= dt) < 0) { a.sp *= R(0.72, 1); this.#run(a); } }
      else if (a.st === 'cower') { if (f.panic === 1) { a.y = nav.y(a.x, a.z); f.put(a.x, a.y, a.z, a.yaw); } if ((a.t -= dt) < 0) { if (a.stuck) { a.st = 'watch'; a.t = R(4, 10); this.#act(a, pick(['gaze', 'gaze_point', 'cower', 'look']), 1, 0.5); } else this.#run(a); } }
      else if (a.st === 'swim') { a.y = -0.66 + 0.06 * sin(t * 3 + a.brave * 9); f.put(a.x, a.y, a.z, a.yaw, 0.5); a.t -= dt; }
      else if (a.st === 'run') {
        const fl = this.#flow(a.x, a.z), dc = hypot(a.x - this.c.x, a.z - this.c.z); let dx = fl ? fl[0] : (a.x - this.c.x) / (dc || 1), dz = fl ? fl[1] : (a.z - this.c.z) / (dc || 1); const w = 0.28 * sin(t * 1.3 + a.wob); { const x = dx; dx += -dz * w; dz += x * w; }
        // 彼此推擠
        let near2 = 0; const kx = floor(a.x / 1.3), kz = floor(a.z / 1.3); for (let i = -1; i <= 1; i++) for (let j = -1; j <= 1; j++) { const L = H.get((kx + i) * 8192 + kz + j); if (L) for (const b of L) { if (b === a) continue; const ex = a.x - b.x, ez = a.z - b.z, d2 = ex * ex + ez * ez; if (d2 > 0.9 || d2 < 1e-6) continue; const d = sqrt(d2), p = (0.95 - d) * 1.5; dx += ex / d * p; dz += ez / d * p; near2++; } }
        if (this.doom.shotN === 2) { const ex = a.x - cam.x, ez = a.z - cam.z, d = hypot(ex, ez); if (d < 2.6) { const p = (2.6 - d) * 1.1 / (d || 1); dx += ex * p; dz += ez * p; } } const c = nav.clear(a.x + dx * 0.6, a.z + dz * 0.6); if (c < 0.35) { const sx = nav.clear(a.x + 0.7, a.z) - nav.clear(a.x - 0.7, a.z), sz = nav.clear(a.x, a.z + 0.7) - nav.clear(a.x, a.z - 0.7); dx += sx * 0.9; dz += sz * 0.9; }
        const want = atan2(dx, dz), tn = wrap(want - a.yaw); a.yaw += tn * min(1, dt * 6.5); const far = fl ? fl[2] < 1 : dc > SAFE * this.g, goal = a.sp * (1 - 0.45 * min(1, abs(tn))) * (near2 > 3 ? 0.75 : 1); a.v += (goal - a.v) * min(1, dt * 3.2); const nx = a.x + sin(a.yaw) * a.v * dt, nz = a.z + cos(a.yaw) * a.v * dt; if (G.y(nx, nz) > 0.9 || nav.y(nx, nz) - G.y(nx, nz) > 0.8) { a.x = nx; a.z = nz; } else { a.yaw += PI * dt * 2; }
        a.y += (nav.y(a.x, a.z) - a.y) * min(1, dt * 13); f.put(a.x, a.y, a.z, a.yaw); a.t += dt; if (far && a.t > 1.5 && t - this.last > a.brave * 4) { a.st = 'slow'; a.t = R(1.5, 4); f.act(f.has('walk2') ? 'walk2' : 'walk', { rate: 1.3, fade: 0.4 }); }
        const e = hypot(a.x - cam.x, a.z - cam.z); if (e < 55) { near++; cx += a.x; cz += a.z; }
      } else if (a.st === 'slow') { a.v += (1.3 - a.v) * min(1, dt * 2); const nx = a.x + sin(a.yaw) * a.v * dt, nz = a.z + cos(a.yaw) * a.v * dt; if (nav.clear(nx, nz) > 0.35) { a.x = nx; a.z = nz; } a.y += (nav.y(a.x, a.z) - a.y) * min(1, dt * 12); f.put(a.x, a.y, a.z, a.yaw); if ((a.t -= dt) < 0) { a.st = 'watch'; a.t = R(4, 11); this.#act(a, pick(['gaze_point', 'gaze', 'look', 'stand', 'cower', 'talk', 'point']), 1, 0.5); } }
      else if (a.st === 'watch') { if (f.panic === 1) { a.yaw += wrap(atan2(this.c.x - a.x, this.c.z - a.z) - a.yaw) * min(1, dt * 2.2); f.put(a.x, a.y, a.z, a.yaw); } if ((a.t -= dt) < 0) { a.t = R(5, 14); if (calm) this.#home(a); else this.#act(a, pick(['gaze_point', 'look', 'stand', 'stand2', 'talk', 'talk2', 'point']), 1, 0.7); } }
      if (a.st === 'swim' && a.t < 0 && calm && !a.ship?.gone) this.#home(a);
    }
    this.L = this.L.filter(a => a.st !== 'done'); this.near += (near - this.near) * min(1, dt * 3); if (near) { this.cx = cx / near; this.cz = cz / near; }
    for (const q of this.trains) { if (q.on) continue; if ((q.wait -= dt) < 0) { q.on = true; q.T.flee = q.flee; q.T.moving = null; } } if (calm && this.trains.length) { for (const q of this.trains) { q.T.flee = undefined; q.T.moving = null; } this.trains = []; for (const T of this.lost) { T.gone = false; T.s = T.dir > 0 ? 0 : T.R.L; } this.lost = []; this.turned = []; }
  }
  // 平靜之後回去。走路的就近接回路線;定點的等鏡頭沒看著再歸位;原地被毀了就不回去
  #home(a) {
    if (a.ship?.gone) { a.t = 9; return; } const D = this.S.life.director, [x, y, z] = a.home; if (a.k === 'w' && !a.o.lead) { const o = a.o, s = o.R.near(a.x, a.z), p = o.R.at(s); if (hypot(p.x - a.x, p.z - a.z) < 7) { o.s = s; o.lat = o.want = (a.x - p.x) * -p.tz + (a.z - p.z) * p.tx; o.x = a.x; o.z = a.z; o.y = a.y; o.yaw = a.yaw; if (o.range) { const h = (o.range[1] - o.range[0]) / 2; o.range = [max(1, s - h), min(o.R.L - 1, s + h)]; } this.#free(a); o.state = 'go'; o.f.walk(o.gait, o.v); return; } }
    if (this.doom.craters.some(c => hypot(c.x - x, c.z - z) < c.r + 7)) return; if (D.seen(a.x, a.y + 1, a.z, 1.5, 200) || D.seen(x, y + 1, z, 1.5, 200)) return; this.#free(a);
  }
  #free(a) { const f = a.f; f.panic = 0; f.put(...a.home); if (a.held) f.drop(true); if (a.k !== 'w') f.act(a.clip0 ?? 'stand', { fade: 0 }); a.st = 'done'; }
  reset() { for (const T of this.lost) T.gone = false; for (const [T, dir, lat] of this.turned) { T.dir = dir; T.lat = lat; } this.lost = []; this.turned = []; for (const a of this.L) { this.#free(a); if (a.k === 'w') { a.o.first = true; a.o.y = a.home[1]; if (a.o.state === 'go') a.o.f.walk(a.o.gait, a.o.v); } } this.L = []; for (const q of this.trains) { q.T.flee = undefined; q.T.moving = null; } this.trains = []; this.near = 0; }
}
