// 炸毀:墜落途中先算好「誰會飛、誰會倒」,撞擊那一刻一起放開;全部可以復原。
//   房子怎麼壞看 wreck.js,整座城的構件清單在 city.js,碎片的剛體在顯示卡上算(rubble.js)。這裡管一場的先後、道具、火把、樹與船板。
//   const job = ruin.plan(c, R);           // 產生器:墜落途中分幾幀先算好
//   ruin.fire(job, power, ships);          // 撞擊那一刻;ships:真的被砸中的船。回傳可以當火把的碎片編號
//   ruin.gust(c, A, r0, r1, power);        // 衝擊波掃過:沿路的傘、桌凳、籮筐等前緣到了才掀飛
//   ruin.update(dt); ruin.restore();
import * as THREE from 'three/webgpu';
import { LAYER } from '../core/materials.js';
import { rng } from '../world/layout.js';
import { fx, waveT } from './state.js';
import { Scar } from './scar.js';
import { Flood } from './flood.js';
import { Daylit } from './daylit.js';
import { Snags } from './snags.js';
import { Hulk } from './hulk.js';
import { City, twin } from './city.js';
import { NB, HID, Rubble, Shards, pair } from './rubble.js';
import { Wreck, axes, frame, quat, stick, box, lump } from './wreck.js';

const NEXT = 96, LOOSE = 3300, PILE = 128, PC = 0.5;   // NEXT:火把(處理器自己算,火焰要黏得住);LOOSE:道具
const FIXED = /^(shelf|medicine|well|millstone|windPole|stove|woodPile|bricks|logs|lumber|anvil|lampBox|counter|roller|wheel)/;   // 太重或固定住的,衝擊波掀不動
const { min, max, abs, sqrt, floor, ceil, hypot, sin, cos, PI } = Math, clamp = (x, a, b) => max(a, min(b, x)), mix = (a, b, t) => a + (b - a) * t, sm = (a, b, x) => { const t = clamp((x - a) / (b - a), 0, 1); return t * t * (3 - 2 * t); };
const ICO = (() => { const g = (1 + sqrt(5)) / 2, l = hypot(1, g), v = [[-1, g, 0], [1, g, 0], [-1, -g, 0], [1, -g, 0], [0, -1, g], [0, 1, g], [0, -1, -g], [0, 1, -g], [g, 0, -1], [g, 0, 1], [-g, 0, -1], [-g, 0, 1]].map(p => p.map(x => x / l)); return [v, [[0, 11, 5], [0, 5, 1], [0, 1, 7], [0, 7, 10], [0, 10, 11], [1, 5, 9], [5, 11, 4], [11, 10, 2], [10, 7, 6], [7, 1, 8], [3, 9, 4], [3, 4, 2], [3, 2, 6], [3, 6, 8], [3, 8, 9], [4, 9, 5], [2, 4, 11], [6, 2, 10], [8, 6, 7], [9, 8, 1]]]; })();
const finer = I => { const V = I[0].map(p => [...p]), F = [], M = new Map(), mid = (a, b) => { const k = a < b ? a * 999 + b : b * 999 + a; if (!M.has(k)) { const p = [0, 1, 2].map(i => V[a][i] + V[b][i]), l = hypot(...p); M.set(k, V.push(p.map(x => x / l)) - 1); } return M.get(k); }; for (const [a, b, c] of I[1]) { const x = mid(a, b), y = mid(b, c), z = mid(c, a); F.push([a, x, z], [b, y, x], [c, z, y], [x, y, z]); } return [V, F]; }, ICO2 = finer(ICO), ICO3 = finer(ICO2);
const FLOAT = () => new Set(['timber', 'studded', 'planks', 'planksGrey', 'thatch', 'reed', 'bamboo', 'mat', 'bark', 'bark2'].map(k => LAYER[k]));

export class Ruin {
  constructor(S) {
    this.S = S; this.r = rng(99); this.undo = []; this.onHit = null; this.wood = FLOAT(); this.sail = new Set(['mat', 'thatch', 'reed', 'linen', 'hessian'].map(k => LAYER[k])); this.hulks = new Set(); this.flung = new Set(); this.rub = new Rubble(S); this.city = new City(S); this.wreck = new Wreck(this); S.ground.S = S; fx.scar = this.scar = new Scar(S); this.flood = new Flood(S, this.rub); this.day = new Daylit(S); this.snags = new Snags(S, this.rub); this.soon = []; this.jobs = []; this.racks = []; this.slides = []; this.farQ = []; this.lands = []; this.isT = new Uint8Array(NB); this.felled = new Set(); this.ships = new Set(); this.lod = new THREE.Vector3(1e9, 0, 0);
    // 處理器自己算的剛體:0~ 火把、之後道具
    const N = this.N = NEXT + LOOSE, F = k => new Float32Array(N * k); this.wait = F(1); this.p = F(3); this.v = F(3); this.q = F(4); this.w = F(3); this.h = F(3); this.m = F(4);   // m:[彈性, 空氣阻力, 會不會浮, 靜止的秒數]
    this.act = new Int32Array(N); this.na = 0; this.kind = new Uint8Array(N); this.ref = new Array(N); this.pile = new Float32Array(PILE * PILE); this.pc = [0, 0]; this.pn = this.tn = 0;
    { const g = S.cloth.mesh?.geometry; if (g && !(g.index.array instanceof Uint32Array)) g.setIndex(new THREE.BufferAttribute(Uint32Array.from(g.index.array), 1)); }   // 抽掉三角形時一律當 32 位元算
    this.#prime();
  }
  // 進場時一起編好著色器:每種外觀各放一小塊看不見的,不然第一次用到那一格會停一兩秒
  #prime() {
    const { S, rub } = this, sh = new Shards(rub); this.pool = [sh]; sh.begin(); box(sh, [0, -60, 0], [[1, 0, 0], [0, 1, 0], [0, 0, 1]], [0.1, 0.1, 0.1], LAYER.timber, [99, 99, 99], HID, this.r); const a = sh.commit(), hide = m => { for (const o of m) o.visible = false; }, inst = (g0, keys, mat, dep) => { const g = new THREE.InstancedBufferGeometry(); for (const k of keys) g.setAttribute(k, g0.getAttribute(k)); g.setIndex(g0.index); for (const [k, w, T] of [['iA', 4, Float32Array], ['iQ', 4, Float32Array], ['iC', mat === rub.tile ? 2 : 4, Float32Array], ['iP', 1, Uint32Array]]) g.setAttribute(k, new THREE.InstancedBufferAttribute(new T(w).fill(k === 'iP' ? HID : 0), w)); g.instanceCount = 1; const m = pair(S, g, mat, dep); return [m.main, m.cast]; };
    const l = new THREE.BufferGeometry(), F = (k, n) => l.setAttribute(k, new THREE.BufferAttribute(new Float32Array(3 * n), n)); F('position', 3); F('normal', 3); F('uv', 2); l.setAttribute('pid', new THREE.BufferAttribute(new Uint32Array(3).fill(HID), 1)); l.setIndex(new THREE.BufferAttribute(new Uint32Array([0, 1, 2]), 1)); const b = pair(S, l, rub.lo, rub.dep); hide([a.main, a.cast, b.main, b.cast, ...inst(S.town.roofs.base, ['position', 'normal', 'ka'], rub.tile, rub.tileDep), ...inst(S.flora.kinds.get('willowA').geo[2], ['position', 'normal', 'uv', 'color'], this.snags.mat, this.snags.dep)]); this.flood.prime(); rub.sendFort();
  }
  isTile(id) { return id > HID && this.isT[id] === 1; }

  // ───── 事先算好 ─────
  // c:{ x, y, z } 爆心(地面);R:完全炸開的半徑。soil:另外從地裡炸出幾塊土石;ships:可能被砸中的船(船會動,碎片記著算的當下船在哪,撞擊時再補上差距)
  // extra:城台炸下來的磚塊;sag(x, y, z):燒塌用,只動那一棟
  *plan(c, R, soil = 0, ships = [], extra = null, sag = null) {
    if (sag) return yield* this.#rot(c); const { S, rub, city, r } = this, D = S.doom, h = D?.hits.find(h => !h.done && h.c.x === c.x && h.c.z === c.z), s = h?.s ?? 1, k = h?.k ?? 1, type = h?.c.type ?? (soil > 100 ? 'ground' : 'house'), wet = type === 'water', L = clamp((s - 1) / 2.2, 0, 1), rest = max(1, (D?.hits ?? []).filter(q => !q.done && q.t >= (h?.t ?? 0)).length), power = (wet ? 0.8 : 1.2) * (0.6 + 0.4 * k) * sqrt(s);
    const job = this.#job(c, R, { s, k, L, type, h, power }); job.left = min(3400 * s ** 1.3, rub.room * 0.9 / rest ** 0.75) | 0; job.loose = min(1500 * s ** 1.1, job.left * 0.45) | 0; job.shat = mix(0.72, 0.28, L); const kp = k ** 0.6, [pr, pd] = type === 'house' ? [4.4 * kp * s, 1.3 * kp * s ** 0.8] : wet ? [s > 1.5 ? 4.8 * kp * s : 0, 2.6 * kp * s ** 0.8] : type === 'bridge' ? [max(0, 5 * kp * s - 6), 1.9 * kp * s ** 0.8] : type === 'gate' || type === 'wall' ? [max(0, 4.4 * kp * s - 5), 1.7 * kp * s ** 0.8] : [5.4 * kp * s, 2.0 * kp * s ** 0.8]; job.pit = pr;   // 坑多大、多深:砸在屋上的淺一點;河裡、橋上要夠大才挖得到河床與岸
    const bite = type === 'gate' || type === 'wall' ? h?.bite : null; if (pr > 0 || bite) { const calm = this.flood.slow(c.x, c.z, pr, type); job.dig = yield* S.ground.plan({ x: c.x, z: c.z, r: max(1, pr), d: pr > 0 ? pd : 0, s: pr < 5 ? 1 : s, seed: r() * 50, wet: calm ? (x, z) => this.flood.wetAt(x, z) : null, heap: bite && { r: bite.r + 6.5, h: (type === 'gate' ? 1.5 : 1.7) * k } }); yield; if (pr > 0) job.pond = yield* this.flood.plan(c.x, c.z, pr * 1.3, calm ? pr : 0); yield; }   // calm:陸上靠河的大坑,水慢慢才進來
    // 由近到遠,一棟一棟來
    const far = R * mix(1.75, 2.75, L) + 9, near = [...city.byCell.values()].filter(q => !q.C.solo && hypot(q.C.c.x - c.x, q.C.c.z - c.z) < q.C.r + far), H = []; for (const q of near) { yield* city.ready(q.C); for (const o of q.L) { const d = hypot(o.x - c.x, o.z - c.z) - hypot(o.w, o.d) / 2; if (d < far) H.push([d, o]); } } H.sort((a, b) => a[0] - b[0]);
    // 會散的瓦大約有幾片:超過配額就抽著留,其餘當作碎成粉
    let nt = 0; for (const [d, o] of H) { const g = d < R * 1.1 && (o.O.hi[0] ?? o.hi)?.geometry, A = g && g.attributes.iA.array; if (A) for (let i = 0; i < g.instanceCount; i += 17) if (job.dist(A[i * 4], A[i * 4 + 1], A[i * 4 + 2]) < 0.97) nt += 17; } job.pt = clamp(job.loose / max(1, nt * mix(0.85, 0.6, L)), 0.10, 0.95);
    for (const [, o] of H) { yield* this.wreck.house(job, o); rub.send(); yield; if (this.#split(job, 60000)) yield; }
    job.H = H.map(q => q[1]); yield* this.#cloth(job, H);
    // 船:貼近的整艘粉碎,遠一點的斷成兩截。切好的記在船自己身上:同一場有好幾顆搆得到它,只切一次,誰先砸中誰用
    for (const v of ships) { if (v.gone) continue; const u = v.hulk ??= new Hulk(S, v); if (u.ready) continue; u.soft = l => this.sail.has(l); const p = v.v.pos, a = v.v.yaw, t = clamp((c.x - p.x) * sin(a) + (c.z - p.z) * cos(a), -v.b.L * 0.47, v.b.L * 0.47), d = hypot(c.x - p.x - sin(a) * t, c.z - p.z - cos(a) * t) - v.b.B / 2, list = yield* u.cut(c, o => this.#world(o), s > 1.8 && d < 2.1 * s, s); u.pieces = []; u.ready = true; this.ships.add(v); let n = 0; for (const e of list) { this.saw(job, { ...e, ship: v, M: u.M0 }); if (++n % 40 === 0) yield; } yield; if (this.#split(job, 60000)) yield; }
    // 從地裡炸出來的土石
    const nc = min(1500, soil * mix(1, 1.6, L) * s ** 0.55) | 0; for (let i = 0; i < nc; i++) { const a = r() * 6.283, d = sqrt(r()) * R * 0.45, q = r() ** 2.2; this.#clod(job, (0.05 + 0.27 * q) * s ** 0.55 * (r() < 0.04 * L ? 1.8 : 1), [c.x + cos(a) * d, c.y + 0.2 + r() * 0.6, c.z + sin(a) * d]); if (i % 60 === 59) yield; }
    // 城台炸下來的磚與夯土:等級高的多幾倍、也大塊一點
    if (extra) { let n = 0; const m = max(1, Math.round(s ** 0.9)), big = s ** 0.35, j = (s - 1) * 1.6; for (const e of extra) for (let i = 0; i < m && n < 2400; i++) { const p = [e.x + (r() - 0.5) * j, e.y + (r() - 0.5) * min(3, j), e.z + (r() - 0.5) * j]; if (e.clod) this.#clod(job, e.clod * big * (i ? 0.7 + 0.5 * r() : 1), p); else this.#brick(job, { ...e, x: p[0], y: p[1], z: p[2], brick: e.brick.map(v => v * big * (s > 1.5 ? 0.5 + 0.8 * r() : 1)) }); if (++n % 60 === 0) yield; } } rub.send(); yield; this.#split(job, 1); this.pool.push(job.sh); job.sh = null; yield;
    // 道具:連同原來的實例一起飛
    job.props = []; job.spill = []; const sunk = job.H.filter(o => o.rack?.job === job && o.rack.th > 0.25); let np = 0; for (const t of S.instancer.types.values()) { if (!t.n) continue; const D = t.data; for (let i = 0; i < t.n; i++) { if (++np % 500 === 0) yield; const o = i * 12; if (!D[o + 3]) continue; const d = hypot(D[o] - c.x, D[o + 2] - c.z); if (d < R * (1.0 + 0.35 * hash(D[o], 1, D[o + 2])) && abs(D[o + 1] - c.y) < max(R * 0.8, 9)) job.props.push([t, o]); else this.#inside(job, sunk, t, o); } } yield;
    // 樹:近的連根拔起,遠一點的倒
    const F = S.flora; job.trees = []; if (F?.X) for (let i = 0; i < F.n; i++) { const o = F.list[i], d = hypot(o.x - c.x, o.z - c.z); if (d > R * 2.3 || !(F.st.value.array[i * 12 + 3] > 0) || this.felled.has(i)) continue; if (s < 2) job.trees.push({ i, d, o }); else if (this.snags.plan(job, i, d)) { this.felled.add(i); job.trees.push({ i, d, o, gone: true }); } if (i % 60 === 59) yield; } rub.send(); yield;
    for (const t of job.twins) t.send(); job.cut = city.pack(job.cut); job.ready = true; return job;
  }
  // 草稿夠大了就先切成一塊網格:一次送太多頂點那一格會頓
  #split(job, n) { if (job.sh.nv < n) return false; const m = job.sh.commit(); if (m) job.mesh.push(m); job.sh.begin(); return true; }
  // 一顆的工作單。throw:登記一件會飛的
  #job(c, R, o) {
    const { rub, city, r } = this, job = { c, R, j: rub.job(), left: 1e5, loose: 0, pt: 1, shat: 0.4, pit: 0, L: 0, s: 1, k: 1, power: 1, cut: [], twins: new Set(), tiles: new Map(), far: [], groups: [], wood: [], land: [], mesh: [], nf: 0, ...o }; job.r = r; job.sh = (this.pool.pop() ?? new Shards(rub)).begin(); this.jobs.push(job);
    job.dist = (x, y, z) => sqrt((x - c.x) ** 2 + ((y - c.y - 0.6) * 0.72) ** 2 + (z - c.z) ** 2) / R; job.reach = (x, z) => waveT(o.h?.A ?? 60, hypot(x - c.x, z - c.z)); job.kill = (p, k) => { if (p.st[k]) return; p.st[k] = 1; city.cut(job.cut, p, k); };
    job.throw = (id, b) => {
      const { c: p, h: q } = b, { power: pw, s, L } = job, dx = p[0] - c.x, dy = p[1] - c.y + 0.35 * R * mix(1, 0.6, L), dz = p[2] - c.z, d = max(1.2, hypot(dx, dy, dz)), k = min(1, d / R), big = q[0], vol = q[0] * q[1] * q[2] * 8; let v, spin = 9 / (0.35 + big);
      if (b.tile) this.isT[id] = 1; if (b.clod) { const a = Math.atan2(dx, dz) + (r() - 0.5) * 1.6, low = r() < 0.62, e = low ? 0.06 + 0.42 * r() : 0.5 + 0.9 * r(), f = (low ? 14 + 40 * r() ** 1.3 : 6 + 28 * r() ** 1.8) * pw * mix(1, 0.72, L) / (1 + 0.5 * min(1.5, vol * 9 / s ** 1.6)); v = [sin(a) * cos(e) * f, sin(e) * f, cos(a) * cos(e) * f]; }
      else if (b.wind || b.weak) { const l = hypot(dx, dz) || 1, f = (b.weak ? 2.5 + 6 * r() : 4 + 5 * r()) * s ** 0.4, a = (r() - 0.5) * 0.7, cx = dx / l, cz = dz / l; v = [(cx * cos(a) - cz * sin(a)) * f, (b.weak ? 1.2 + 3.2 * r() : 3 + 4 * r()) * s ** 0.25, (cx * sin(a) + cz * cos(a)) * f]; spin *= 0.6; }
      else if (!b.torn && !b.ship && r() < (k < 0.5 ? 0.14 : 0.24 + 0.40 * (k - 0.5) * 2)) { const l = hypot(dx, dz) || 1, f = (0.6 + 3.2 * r()) * s ** 0.35; v = [dx / l * f + (r() - 0.5) * 2.6, 1.8 * r() * s ** 0.3, dz / l * f + (r() - 0.5) * 2.6]; spin *= 0.45; }   // 沒飛遠的:原地垮下來,堆成瓦礫
      else { let f = (26 - 15 * k) / (1 + max(0, d - R) / 14) * pw * (0.55 + 0.75 * r()) / (1 + 0.35 * min(3, vol * 6)) * mix(1, 0.38 + 0.62 * r(), L); if (r() < 0.10) f *= 1.55; const u = 0.35 + 0.75 * r(); v = [dx / d * f + (r() - 0.5) * 3, dy / d * f * (0.9 + u) + 2.5 * r(), dz / d * f + (r() - 0.5) * 3]; if (b.torn) { v[0] *= 0.55; v[2] *= 0.55; v[1] = max(v[1] * 0.6, 7 + 7 * r()) * pw; } }
      const o = { ...b, j: job.j, v, w: [(r() - 0.5) * 2 * spin, (r() - 0.5) * 2 * spin, (r() - 0.5) * 2 * spin], drag: b.torn ? 0.75 : b.soft ? 1.1 : (b.thin ? 0.28 : 0.10) + 0.25 * r(), e: 0.12 + 0.22 * r(), delay: b.wind || b.weak ? job.reach(p[0], p[2]) : 0 }; rub.put(id, o);
      job.nf++; if (b.wood && big > 0.35 && big < 2.2 && !b.wind) { if (job.wood.length < 90) job.wood.push([id, o]); else if (r() < 90 / job.nf) job.wood[r() * 90 | 0] = [id, o]; } const nl = 60 * s ** 0.5 | 0; if (job.land.length < nl) job.land.push(o); else if (r() < nl / job.nf) job.land[r() * nl | 0] = o; return o;
    }; return job;
  }
  // 招牌、酒旗、布幔:房子沒了就跟著不見
  *#cloth(job, H) { const m = this.S.cloth.mesh; if (!m) return; const { c, R } = job, g = m.geometry, I = g.index.array, P = g.attributes.position.array, bad = H.map(q => q[1]).filter(o => o.open >= 0.5 && o.foot); this.clothDead ??= new Uint8Array(I.length / 3); const L = []; for (let t = 0; t < I.length / 3; t++) { if (t % 6000 === 5999) yield; if (this.clothDead[t]) continue; const a = I[t * 3] * 3, x = P[a], z = P[a + 2]; let dead = hypot(x - c.x, z - c.z) < R * 1.12; if (!dead) for (const o of bad) { const dx = x - o.x, dz = z - o.z; if (abs(dx * o.c - dz * o.s) < o.w / 2 + 1.6 && abs(dx * o.s + dz * o.c) < o.d / 2 + 3) { dead = true; break; } } if (dead) { this.clothDead[t] = 1; const q = L[L.length - 1]; if (q && q.t + q.n === t) q.n++; else L.push({ ix: g.index, t, n: 1 }); } } job.cut.push(...L); }

  // 燒透的屋架:那一棟還在的構件整個垮下來
  *#rot(c) { const H = this.city.H.find(o => o.x === c.x && o.z === c.z && o.foot && o.w > 3), job = this.#job(c, 1e-3, { h: null }); if (!H) { this.pool.push(job.sh); return job; } job.house = H; job.H = [H]; yield* this.city.ready(H.cell); if (!H.rack) { job.dist = () => 9; job.rot = true; yield* this.wreck.house(job, H); } this.rub.send(); this.#split(job, 1); this.pool.push(job.sh); job.sh = null; job.spill = []; if (H.rack) for (const t of this.S.instancer.types.values()) for (let i = 0; i < (t.n ?? 0); i++) this.#inside(job, [H], t, i * 12); yield; for (const t of job.twins) t.send(); job.cut = this.city.pack(job.cut); job.ready = true; return job; }
  sag(job, o) { const H = job.house; if (!H) return null; if (H.rack && !job.groups.length) { const g = H.rack; if (g.th > 0.9) return null; g.th = mix(1.15, 1.5, this.r()); g.heavy = true; g.live = true; g.done = false; this.rub.till = max(this.rub.till, this.rub.t + 6); if (!this.racks.includes(g)) this.racks.push(g); } this.#open(job); if (job.spill?.length) this.soon.push(() => this.#spill(job.spill)); return { x: H.x, y: H.y + 2.5, z: H.z, ...o }; }

  // 會動的物件此刻在世界座標裡的幾何(只有拆構件要用的欄位)
  *#world(o) { const g = o.geometry.attributes, S0 = g.position.array, S1 = g.normal.array, n = S0.length / 3, P = new Float32Array(n * 3), N = new Int8Array(n * 4), e = o.matrixWorld.elements.slice(); for (let i = 0; i < n; i++) { if (i % 12000 === 11999) yield; const x = S0[i * 3], y = S0[i * 3 + 1], z = S0[i * 3 + 2], a = S1[i * 4], b = S1[i * 4 + 1], c = S1[i * 4 + 2]; for (let k = 0; k < 3; k++) { P[i * 3 + k] = e[k] * x + e[4 + k] * y + e[8 + k] * z + e[12 + k]; N[i * 4 + k] = max(-127, min(127, e[k] * a + e[4 + k] * b + e[8 + k] * c)); } } return { index: o.geometry.index, attributes: { ...g, position: { array: P }, normal: { array: N } } }; }

  // ───── 道具與火把(處理器算)─────
  #prop(t, o) { if (!t.bb) { const g = t.lods[0].geo; g.computeBoundingBox(); t.bb = g.boundingBox; } const D = t.data, s = D[o + 3], b = t.bb, cm = [(b.min.x + b.max.x) / 2 * s, (b.min.y + b.max.y) / 2 * s, (b.min.z + b.max.z) / 2 * s], q = [...D.subarray(o + 4, o + 8)], e = rot(q, cm); return { prop: t, i: o, p: [D[o] + e[0], D[o + 1] + e[1], D[o + 2] + e[2]], q, h: [(b.max.x - b.min.x) / 2 * s, (b.max.y - b.min.y) / 2 * s, (b.max.z - b.min.z) / 2 * s], cm }; }
  // 道具離開原位:記住原來的擺法,同一件不重複登記。回傳剛體編號
  #loose(b) { const key = b.prop.id0 ??= ++this.ids || (this.ids = 1), k = key * 65536 + b.i; if (this.pn >= LOOSE || this.flung.has(k)) return -1; this.flung.add(k); const i = NEXT + this.pn++, D = b.prop.data, old = D.slice(b.i, b.i + 8); this.kind[i] = 2; this.ref[i] = b; this.undo.push(() => { D.set(old, b.i); b.prop.buf.needsUpdate = true; }); return i; }
  body(i, b, vx, vy, vz, spin, drag, wait = 0) { const r = this.r; this.p.set(b.p, i * 3); this.q.set(b.q, i * 4); this.h.set(b.h, i * 3); this.v[i * 3] = vx; this.v[i * 3 + 1] = vy; this.v[i * 3 + 2] = vz; for (let q = 0; q < 3; q++) this.w[i * 3 + q] = (r() - 0.5) * 2 * spin; this.m[i * 4] = 0.12 + 0.22 * r(); this.m[i * 4 + 1] = drag; this.m[i * 4 + 2] = b.prop || b.wood ? 1 : 0; this.m[i * 4 + 3] = 0; this.wait[i] = wait; this.act[this.na++] = i; if (!wait) this.write(i, true); }
  gust(c, A, r0, r1, power = 1) {
    const L = [], r = this.r; for (const [name, t] of this.S.instancer.types) { if (!t.n || FIXED.test(name)) continue; const D = t.data; for (let i = 0; i < t.n; i++) { const o = i * 12, d = hypot(D[o] - c.x, D[o + 2] - c.z); if (!D[o + 3] || d < r0 || d > r1 || abs(D[o + 1] - c.y) > 3.5) continue; L.push([d, t, o, name]); } }
    for (const [d, t, o, name] of L) {
      const b = this.#prop(t, o), k = 1 - (d - r0) / (r1 - r0), vol = b.h[0] * b.h[1] * b.h[2] * 8, sail = /umbrella|matShade/.test(name); if (r() > 0.35 + k * 0.9) continue; const i = this.#loose(b); if (i < 0) continue;
      const a = Math.atan2(b.p[0] - c.x, b.p[2] - c.z) + (r() - 0.5) * 0.5, s = (4 + 13 * k) * power * (0.65 + 0.7 * r()) * (sail ? 1.25 : 1 / (1 + min(2, vol) * 0.9)); this.body(i, b, sin(a) * s, (1.6 + 3.8 * r() * (0.4 + k)) * (sail ? 1.5 : 1), cos(a) * s, (sail ? 3.5 : 7) * (0.5 + k), sail ? 0.8 : 0.25 + 0.2 * r(), max(1e-3, waveT(A, d)));
    }
  }

  // ───── 船板、土石 ─────
  // 一件登記成剛體:船的碎片等撞擊那一刻才知道船在哪,先擺著
  #piece(job, e, F, o = {}) { const id = this.rub.alloc(1); if (!id) return HID; const b = { c: F.c, h: F.h, x: quat(F.X), ...o }; if (e.ship) { this.rub.put(id, { ...b, j: 255 }); e.ship.hulk.pieces.push([id, b]); } else job.throw(id, b); return id; }
  // 船的構件:照它真正的形狀鋸成幾段。彎的船板切出來還是薄薄一片、順著弧度;斷口參差,露出淺色的新木
  saw(job, e) {
    const sp = e.geo.attributes, SP = sp.position.array, SN = sp.normal.array, r = this.r, T = e.tris, n = T.length / 3, m = [0, 0, 0], cv = [0, 0, 0, 0, 0, 0], U = [...new Set(T)]; for (const v of U) for (let k = 0; k < 3; k++) m[k] += SP[v * 3 + k] / U.length; for (const v of U) { const x = SP[v * 3] - m[0], y = SP[v * 3 + 1] - m[1], z = SP[v * 3 + 2] - m[2]; cv[0] += x * x; cv[1] += x * y; cv[2] += x * z; cv[3] += y * y; cv[4] += y * z; cv[5] += z * z; }
    const X = axes(cv), lo = [1e9, 1e9, 1e9], hi = [-1e9, -1e9, -1e9]; for (const v of U) for (let k = 0; k < 3; k++) { const d = (SP[v * 3] - m[0]) * X[k][0] + (SP[v * 3 + 1] - m[1]) * X[k][1] + (SP[v * 3 + 2] - m[2]) * X[k][2]; if (d < lo[k]) lo[k] = d; if (d > hi[k]) hi[k] = d; }
    // 薄片(船板、甲板、篷)要補背面和厚度;方料、圓桿本來就是封閉的
    const sum = [0, 0, 0]; let area = 0, span = 0; for (let t = 0; t < n; t++) { const [a, b, c] = [T[t * 3] * 3, T[t * 3 + 1] * 3, T[t * 3 + 2] * 3], ux = SP[b] - SP[a], uy = SP[b + 1] - SP[a + 1], uz = SP[b + 2] - SP[a + 2], vx = SP[c] - SP[a], vy = SP[c + 1] - SP[a + 1], vz = SP[c + 2] - SP[a + 2], q = 0.5 * hypot(uy * vz - uz * vy, uz * vx - ux * vz, ux * vy - uy * vx); area += q; for (let k = 0; k < 3; k++) sum[k] += SN[T[t * 3] * 4 + k] * q / 127; const ta = SP[a] * X[0][0] + SP[a + 1] * X[0][1] + SP[a + 2] * X[0][2], tb = SP[b] * X[0][0] + SP[b + 1] * X[0][1] + SP[b + 2] * X[0][2], tc = SP[c] * X[0][0] + SP[c + 1] * X[0][1] + SP[c + 2] * X[0][2]; span = max(span, max(ta, tb, tc) - min(ta, tb, tc)); }
    const coarse = area / n > 0.16, flat = hypot(...sum) > area * 0.35, len = hi[0] - lo[0], wid = hi[1] - lo[1], big = e.torn ? 4.5 : e.long ?? (e.soft ? 2.6 : 1.7), dark = e.torn ? 0.85 + 0.2 * r() : 0.55 + 0.55 * r() ** 0.7;
    if (coarse && flat && !e.soft) { const w = 0.20 + 0.12 * r(), k = max(1, Math.round(wid / w)); for (let i = 0; i < k; i++) { if (area < len * wid * 0.7 && r() > area / (len * wid) + 0.15) continue; const a = lo[1] + wid * i / k; this.#planks(job, e, m, X, [lo[0], a, -0.02], [hi[0], a + wid / k * 0.94, 0.02], dark * (0.85 + 0.3 * r())); } return; }
    if (len < big * 1.35 && wid < 1.5 || span > len * 0.6 && !flat) { if (len < big * 1.35 || !flat && len < 2.2) return this.slab(job, e, T, flat, dark); return this.#planks(job, e, m, X, lo, hi, dark); }
    // 沿長向(太寬的也沿寬向)挑幾個斷點,三角形照重心分堆
    const cut = (a, b, l) => { const C = []; for (let x = a + l * (0.55 + 0.75 * r()); x < b - l * 0.4; x += l * (0.55 + 0.9 * r())) C.push(x); return C; }, A = cut(lo[0], hi[0], big), B = wid > 1.5 ? cut(lo[1], hi[1], e.torn ? 3.5 : e.soft ? 1.6 : 0.34) : [], G = new Map(), at = (C, x) => { let i = 0; while (i < C.length && x > C[i]) i++; return i; };
    for (let t = 0; t < n; t++) { const u = t + 1 < n ? twin(T, t, t + 1) : 0, x = [0, 1, 2].map(k => (u ? (SP[T[t * 3] * 3 + k] + SP[T[t * 3 + 2] * 3 + k]) / 2 : (SP[T[t * 3] * 3 + k] + SP[T[t * 3 + 1] * 3 + k] + SP[T[t * 3 + 2] * 3 + k]) / 3) - m[k]), i = at(A, x[0] * X[0][0] + x[1] * X[0][1] + x[2] * X[0][2]), j = at(B, x[0] * X[1][0] + x[1] * X[1][1] + x[2] * X[1][2]), k = i * 64 + j; let L = G.get(k); if (!L) G.set(k, L = []); L.push(T[t * 3], T[t * 3 + 1], T[t * 3 + 2]); if (u) { L.push(T[u * 3], T[u * 3 + 1], T[u * 3 + 2]); t++; } }
    for (const L of G.values()) this.slab(job, e, L, flat, dark * (0.9 + 0.2 * r()));
  }
  // 筆直的長料:鋸成幾根,兩頭劈裂
  #planks(job, e, m, X, lo, hi, dark) { const r = this.r, sp = e.geo.attributes, v0 = e.tris[0], lay = sp.mat.array[v0 * 4], col = [0, 1, 2].map(k => sp.color.array[v0 * 4 + k] * dark), H = [0, 1, 2].map(k => max(0.012, (hi[k] - lo[k]) / 2)), o = [0, 1, 2].map(a => m[a] + X.reduce((s, q, k) => s + q[a] * (hi[k] + lo[k]) / 2, 0)); let t = -H[0]; while (t < H[0] - 0.1) { let l = (1.1 + 1.5 * r()) * (e.long ? 1.5 : 1); if (H[0] - t - l < 0.5) l = H[0] - t; const c = t + l / 2, O = [0, 1, 2].map(k => o[k] + X[0][k] * c), h = [l / 2, H[1], H[2]], id = this.#piece(job, e, { c: O, h, X }, { wood: this.wood.has(lay), lay }); if (id !== HID) stick(job.sh, r, O, X, h, lay, col, id, c, 0.30); t += l; } }
  // 一片真的板:原來那幾個三角形當正面,往裡複製一份當背面,邊緣補上厚度
  slab(job, e, T, flat, dark) {
    const S = job.sh, r = this.r, sp = e.geo.attributes, SP = sp.position.array, SN = sp.normal.array, SU = sp.uv.array, SC = sp.color.array, SM = sp.mat.array, id = new Map(), vs = [], tr = []; for (const v of T) { let k = id.get(v); if (k === undefined) { id.set(v, k = vs.length); vs.push(v); } tr.push(k); }
    const n = vs.length, rim = [], th = flat ? (e.soft ? 0.03 : 0.055) : 0; if (flat) { const E = new Map(); for (let t = 0; t < tr.length; t += 3) for (let j = 0; j < 3; j++) { const a = tr[t + j], b = tr[t + (j + 1) % 3], k = a < b ? a * 65536 + b : b * 65536 + a; E.set(k, E.has(k) ? null : [a, b]); } for (const q of E.values()) if (q) rim.push(q); }
    const Q = vs.map(v => [SP[v * 3], SP[v * 3 + 1], SP[v * 3 + 2]]), W = vs.map(v => { const x = SN[v * 4], y = SN[v * 4 + 1], z = SN[v * 4 + 2], l = hypot(x, y, z) || 1; return [x / l, y / l, z / l]; }), F = frame(Q.flat()), X = F.X, S1 = q => (q[0] - F.c[0]) * X[0][0] + (q[1] - F.c[1]) * X[0][1] + (q[2] - F.c[2]) * X[0][2];
    // 斷口的點沿長向亂推,劈成木刺
    if (flat && !e.soft) { const l = F.h[0] * 2, on = new Set(rim.flat()); if (l > 0.5) for (const i of on) { const t = S1(Q[i]), end = t < -l * 0.4 ? -1 : t > l * 0.4 ? 1 : 0; if (end) { const d = end * (r() * 0.42 - 0.18) * min(1, l * 0.5); for (let k = 0; k < 3; k++) Q[i][k] += X[0][k] * d; } } }
    if (th) for (let k = 0; k < 3; k++) F.c[k] -= W[0][k] * th / 2; F.h[2] = max(F.h[2], th / 2 + 0.012); const pid = this.#piece(job, e, F, { wood: this.wood.has(SM[vs[0] * 4]), lay: SM[vs[0] * 4], torn: e.torn, thin: true, soft: e.soft && !e.torn }); if (pid === HID) return; S.need(n * 2 + rim.length * 4, tr.length * 2 + rim.length * 6);
    const put = (q, w, sg, v, k, a) => S.v(q[0], q[1], q[2], sg * w[0], sg * w[1], sg * w[2], SU[v * 2], SU[v * 2 + 1], SC[v * 4] * k, SC[v * 4 + 1] * k, SC[v * 4 + 2] * k, a, SM[v * 4], pid), o0 = S.nv; for (let i = 0; i < n; i++) put(Q[i], W[i], 1, vs[i], dark, SC[vs[i] * 4 + 3]); for (let t = 0; t < tr.length; t += 3) S.t(o0 + tr[t], o0 + tr[t + 1], o0 + tr[t + 2]); if (!th) return;
    const B = Q.map((q, i) => [q[0] - W[i][0] * th, q[1] - W[i][1] * th, q[2] - W[i][2] * th]), b0 = S.nv; for (let i = 0; i < n; i++) put(B[i], W[i], -1, vs[i], dark * 1.12, 225); for (let t = 0; t < tr.length; t += 3) S.t(b0 + tr[t], b0 + tr[t + 2], b0 + tr[t + 1]);
    for (const [a, b] of rim) { const u = [0, 1, 2].map(k => Q[b][k] - Q[a][k]), w = W[a], s = [u[1] * w[2] - u[2] * w[1], u[2] * w[0] - u[0] * w[2], u[0] * w[1] - u[1] * w[0]], l = hypot(...s) || 1, k = [s[0] / l, s[1] / l, s[2] / l], i = put(Q[a], k, 1, vs[a], dark * 1.6, 235); put(Q[b], k, 1, vs[b], dark * 1.6, 235); put(B[b], k, 1, vs[b], dark * 1.5, 235); put(B[a], k, 1, vs[a], dark * 1.5, 235); S.t(i, i + 2, i + 1); S.t(i, i + 3, i + 2); }
  }
  #brick(job, e) { const r = this.r, a = r() * 6.28, b = (r() - 0.5) * 0.5, c = cos(a), s = sin(a), id = this.rub.alloc(1); if (!id) return; let X = [[c, b, s], [-b * c, 1, -b * s]].map(v => { const l = hypot(...v); return v.map(x => x / l); }); X[2] = cross(X[0], X[1]); const h = e.brick, O = [e.x, e.y, e.z]; if (h[0] > 0.45) lump(job.sh, O, X, h, e.lay, e.col, id, r, 2); else box(job.sh, O, X, h, e.lay, e.col, id, r, 0.1); job.throw(id, { c: O, h, x: quat(X), lay: e.lay }); }
  // 土塊:捏歪的二十面體,每面一個法線
  #clod(job, s, O) {
    const S = job.sh, r = this.r, h = [s, s * (0.6 + 0.35 * r()), s * (0.5 + 0.4 * r())], id = this.rub.alloc(1); if (!id) return; const A = s > 0.5 ? ICO3 : s > 0.15 ? ICO2 : ICO, lay = LAYER.rammed ?? 0, k = 0.30 + 0.55 * r(), wet = r() < 0.3 ? 0.55 : 1, o1 = r() * 9, o2 = r() * 9, jag = s > 0.5 ? 0.15 : 0.30, W = A[0].map(p => { const l = 1 - jag + jag * r() + 0.20 * sin(p[0] * 2.6 + o1) * sin(p[1] * 2.9 + o2) + 0.10 * sin(p[2] * 5.3 + o1) - (s > 0.5 ? 0.20 * max(0, sin(p[0] * 4.1 + o2) * sin(p[2] * 3.7 + o1)) : 0); return [O[0] + p[0] * h[0] * l, O[1] + p[1] * h[1] * l, O[2] + p[2] * h[2] * l]; }); S.need(A[1].length * 3, A[1].length * 3);
    for (const t of A[1]) { const [a, b, c] = t.map(i => W[i]), n = cross([b[0] - a[0], b[1] - a[1], b[2] - a[2]], [c[0] - a[0], c[1] - a[1], c[2] - a[2]]), l = 1 / (hypot(...n) || 1), q = k * wet * (0.85 + 0.3 * r()), i = S.nv; for (const p of [a, b, c]) S.v(p[0], p[1], p[2], n[0] * l, n[1] * l, n[2] * l, p[0] + p[1] - O[0], p[2] - p[1] - O[2], 118 * q, 100 * q, 82 * q, 230, lay, id); S.t(i, i + 1, i + 2); } job.throw(id, { c: O, h: h.map(x => x * (s > 0.5 ? 0.62 : 0.85)), lay, clod: true });   // 大塊的陷進土裡一點
  }

  // 這一場堆在哪裡:道具與火把用的瓦礫堆高格子以主落點為中心
  focus(c) { if (hypot(c.x - this.pc[0], c.z - this.pc[1]) > 8) { this.pile.fill(0); this.pc = [c.x, c.z]; } }

  // ───── 撞擊 ─────
  // power 1 = 主隕石。回傳可以當火種的碎片編號
  fire(job, power = 1, ships = []) {
    const { S, r, rub } = this, { c, R } = job, n0 = job.nf; for (const v of ships) { this.undo.push(() => v.mend()); const u = v.hulk; if (!u?.ready) continue; u.ready = false; if (u.ends.length) { u.launch(c, power, job.s); this.hulks.add(u); } const D = _m2.copy(u.M0).invert().premultiply(v.v.matrix); _q.setFromRotationMatrix(D); for (const [id, b] of u.pieces) { _x.fromArray(b.c).applyMatrix4(D); const o = job.throw(id, { ...b, c: [_x.x, _x.y, _x.z] }); if (r() < 0.55) { const k = 0.22 + 0.4 * r(); o.v = o.v.map(v => v * k); } o.p = o.c; o.q = [_q.x, _q.y, _q.z, _q.w]; o.c = b.c; rub.put(id, o); } } if (job.nf > n0) rub.send(); 
    // 撞擊那一格只放開碎片;地形、道具、樹、聲音排在後面幾格做,躲在閃光裡
    const { soon } = this; this.hold = true; if (job.dig) { const o = job.dig; S.ground.dug = o; job.dig = null; soon.push(() => { S.ground.dig(o); rub.dig(o.x, o.z, o.R); }); if (job.pond?.slow) soon.push(() => this.flood.start(job.pond)); if (job.pit > 0) soon.push(() => this.scar.pit({ x: o.x, z: o.z, r: o.r, seed: o.seed, rays: o.rays })); if (job.pond && !job.pond.slow) soon.push(() => this.flood.start(job.pond, wetT(job))); }
    soon.push(() => this.undo.push(this.day.blast(c, R, job.H.filter(h => h.open > 0))));
    this.#open(job); rub.fire(job.j, c, R, power, job.pit, 15 + 6 * sqrt(job.s));
    const seeds = this.lit(job.wood);
    const P = job.props ?? []; for (let i = 0; i < P.length; i += 220) soon.push(() => this.#toss(job, P.slice(i, i + 220), power)); soon.push(() => this.#trees(job, power)); soon.push(() => this.#listen(job)); const Q = job.spill ?? []; for (let i = 0; i < Q.length; i += 220) soon.push(() => this.#spill(Q.slice(i, i + 220))); return seeds;
  }
  // 爆心附近的道具
  #toss(job, L, power) { const { r } = this, { c, R } = job;
    for (const [t, o] of L) { if (!t.data[o + 3]) continue; const b = this.#prop(t, o), i = this.#loose(b); if (i < 0) continue; const dx = b.p[0] - c.x, dy = b.p[1] - c.y + 0.35 * R, dz = b.p[2] - c.z, d = max(1.2, hypot(dx, dy, dz)), k = min(1, d / R), vol = b.h[0] * b.h[1] * b.h[2] * 8, s = (26 - 15 * k) / (1 + max(0, d - R) / 14) * power * (0.55 + 0.75 * r()) / (1 + 0.35 * min(3, vol * 6)) * mix(1, 0.4 + 0.6 * r(), job.L), u = 0.35 + 0.75 * r(); this.body(i, b, dx / d * s + (r() - 0.5) * 3, dy / d * s * (0.9 + u) + 2.5 * r(), dz / d * s + (r() - 0.5) * 3, 9 / (0.35 + max(b.h[0], b.h[1])), 0.10 + 0.25 * r()); } }
  // 樓塌了:樓上的桌椅、樓下的高架子跟著掉下來,不然會懸在半空或戳穿屋頂
  #inside(job, L, t, o) { const D = t.data, x = D[o], y = D[o + 1], z = D[o + 2], tall = (t.bb ?? (this.#prop(t, o), t.bb)).max.y * D[o + 3]; for (const h of L) { const dx = x - h.x, dz = z - h.z; if (y < h.y - 0.5 || y > h.top || abs(dx * h.c - dz * h.s) > h.w / 2 + 0.4 || abs(dx * h.s + dz * h.c) > h.d / 2 + 0.4) continue; if (y > h.y + 1.6 || tall > 1.3 && h.rack.th > 0.9) job.spill.push([t, o, h.rack]); return; } }
  #spill(L) { const { r } = this; for (const [t, o, g] of L) { if (!t.data[o + 3]) continue; const b = this.#prop(t, o), i = this.#loose(b); if (i < 0) continue; const k = 0.6 + 1.8 * r(); this.body(i, b, g.dir[0] * k, 0.3 * r(), g.dir[1] * k, 2.5, 0.2, max(1e-3, g.delay ?? 0) + 0.3 + 0.5 * r()); } }
  // 挑幾根大的木料當火把:這幾件改由處理器算,火焰才黏得住。L:[剛體, 怎麼飛]
  lit(L) { const r = this.r, out = []; for (const [, [id, o]] of L.map(q => [hypot(...q[1].v) * (0.5 + r()), q]).sort((a, b) => b[0] - a[0]).slice(0, 14)) { let i = this.tn < NEXT ? this.tn++ : this.kind.subarray(0, NEXT).findIndex((_, k) => this.v[k * 3] === 0 && this.v[k * 3 + 1] === 0 && !out.includes(k)); if (i < 0) break; const k = min(1, 24 / max(1, o.v[1])); o.v = o.v.map(v => v * k);   // 別飛太高:doom.js 九秒就當它落地
      this.kind[i] = 0; this.ref[i] = { id }; this.rub.ext(id); this.body(i, { p: o.p ?? o.c, q: o.q ?? [0, 0, 0, 1], h: o.h, x: o.x, wood: true }, o.v[0], o.v[1], o.v[2], 9 / (0.35 + o.h[0]), o.drag); out.push(i); } return out; }
  // 換上會動的那一份,原處抽掉
  #open(job) {
    const { city } = this; this.undo.push(() => {}); city.run(job.cut ?? []); { const T = [...job.tiles], put = Q => { for (const [t, L] of Q) { const A = t.pid.array; for (let i = 0; i < L.length; i += 2) A[L[i]] = L[i + 1]; this.#sendPid(t); } }; put(T.slice(0, 14)); for (let i = 14; i < T.length; i += 8) this.soon.push(() => put(T.slice(i, i + 8))); } for (const g of job.groups) { g.live = true; g.a = g.wa = 0; if (g.slide) this.slides.push(g.slide); else this.racks.push(g); } if (job.hole) { const d = this.rub.deck; d[0] = min(d[0], job.hole[0]); d[1] = max(d[1], job.hole[1]); this.hole = true; } this.farQ.push(...job.far); for (const h of job.H ?? []) if (h.id !== undefined && (h.hurt > 0 || h.rack)) h.ver = (h.ver ?? 0) + 1; this.rub.till = max(this.rub.till, this.rub.t + 8); this.rub.fired[job.j >> 5] |= 1 << (job.j & 31); this.lod.x = 1e9; }
  #sendPid(t) { const b = this.S.renderer.backend.get(t.pid).buffer; if (b) this.rub.dev.queue.writeBuffer(b, 0, t.pid.array); }
  // 落地的聲音與揚塵:挑幾十件在處理器上照同一條式子先飛一遍,算出幾秒後、在哪裡、多重
  #listen(job) { const G = this.S.ground, nav = this.S.life?.nav; for (const o of job.land) { let [x, y, z] = o.p ?? o.c, [a, b, c] = o.v, t = o.delay; const dt = 1 / 24, k = Math.exp(-o.drag * dt); for (let i = 0; i < 260; i++) { a *= k; c *= k; b = b * k - 9.81 * dt; x += a * dt; y += b * dt; z += c * dt; t += dt; const g = max(-0.1, abs(x) < 18 && abs(z) < 18 && nav ? nav.y(x, z) : G.y(x, z)); if (y < g + 0.1 && b < 0) { if (b < -3.5) this.lands.push([t, g < 0 && this.rub.isWet(x, z) ? 'water' : o.tile ? 'tile' : 'wood', x, max(0, g), z, -b, o.h[0]]); break; } } } }
  #trees(job, power) {
    const F = this.S.flora, { c, R } = job; if (!F?.X) return; const A = F.st.value.array; this.snags.show(job); this.fall ??= []; for (const { i, d, o, gone } of job.trees) {
      const k = i * 12, old = A.slice(k, k + 8), X = F.X.slice(i * 5, i * 5 + 5); if (gone) { this.undo.push(() => { A.set(old, k); F.X.set(X, i * 5); F.st.value.needsUpdate = true; }); A[k + 1] = -900; A[k + 3] = 0; F.X[i * 5 + 1] = -900; F.X[i * 5 + 3] = 0; continue; } const a = Math.atan2(o.x - c.x, o.z - c.z) + (this.r() - 0.5) * 0.5; if (d > R * 1.15 && this.r() < (d / R - 1.15) * 0.75) continue; this.undo.push(() => { A.set(old, k); F.X.set(X, i * 5); F.st.value.needsUpdate = true; });
      const fly = d < R * 0.95; this.fall.push({ i, k, q0: old.slice(4, 8), ax: cos(a), az: -sin(a), a: 0, w: (fly ? 2.6 : 1.5) * power * (1.2 - 0.3 * d / R), max: 1.35 + this.r() * 0.18, t: 0, x: o.x, y: o.y, z: o.z, vx: fly ? sin(a) * 13 * (1.25 - d / R) : 0, vz: fly ? cos(a) * 13 * (1.25 - d / R) : 0, vy: fly ? 9 : 0, wait: d / 90 }); }
    if (job.trees.length) { F.st.value.needsUpdate = true; for (const s of F.sets) if (s.key) s.key[0] = NaN; }
  }

  // ───── 每幀 ─────
  update(dt) {
    this.city.idle(this.S.doom?.busy ? 0.4 : 0.8); this.city.flush(2.5); if (this.hold) this.hold = false; else { const t0 = performance.now(); let n = 0; while (this.soon.length && (n++ < 1 || performance.now() - t0 < 2.5)) this.soon.shift()(); } this.flood.update(dt); this.#lods(); this.snags.update(); if (this.farQ.length) this.#roofs(); if (this.fall?.length) this.#topple(dt); for (const h of this.hulks) h.update(dt); this.keep?.update(dt); this.#lean(dt); if (this.slides.length && dt > 0) this.slides = this.slides.filter(f => this.rub.slide(f, min(dt, 0.034), this.onCrash)); if (this.lands.length && dt > 0) { let n = 0; this.lands = this.lands.filter(q => { if ((q[0] -= dt) > 0) return true; if (n++ < 4) this.onHit?.(...q.slice(1)); return false; }); } if (dt > 0) { this.#sim(min(dt, 0.034)); this.rub.step(dt); }
  }
  // 整棟往外倒:重的像倒立的鐘擺,越倒越快,砸到地才停;歪一點的晃幾下就定住
  #lean(dt) {
    if (!this.racks.length || dt <= 0) return; dt = min(dt, 0.034); const { rub } = this; for (const g of this.racks) { if (g.off) { if (--g.off === 0) { g.live = false; g.gone = true; rub.gfree.push(g.id); } continue; } if ((g.delay -= dt) > 0) continue; if (g.t0 === undefined) { g.t0 = 0; g.wa = g.heavy ? 0.55 : 0.5 + g.th * 1.6; } g.t0 += dt;
      if (g.heavy) { g.wa += (3.1 * sin(g.a + 0.06) - 0.12 * g.wa) * dt; g.a += g.wa * dt; if (g.a > g.th) { g.a = g.th; if (!g.boom0) { g.boom0 = true; this.onCrash?.(g.H.x + g.dir[0] * 2, g.H.y, g.H.z + g.dir[1] * 2, 50 + g.H.w * 4, g); } g.wa = g.wa > 0.5 ? -g.wa * 0.10 : 0; if (!g.wa) { g.kind = 0; g.off = 4; } } } else { g.wa += ((g.th - g.a) * 26 - g.wa * 5.2) * dt; g.a += g.wa * dt; if (g.t0 > 4) { g.a = g.th; g.live = false; g.done = true; } }
      const k = g.a / max(0.01, g.th), t = g.tilt * k, s = sin(g.a), c = cos(g.a), h = g.he, A = g.ax, q = [A[0] * sin(t / 2), 0, A[2] * sin(t / 2), cos(t / 2)], e = rot(q, [0, h, 0]); g.q = q; g.t = [g.dir[0] * s * h - e[0], -(1 - c) * h + h - e[1], g.dir[1] * s * h - e[2]]; }
    this.racks = this.racks.filter(g => !g.gone && !g.done); }
  #sim(dt) {
    if (!this.na) return; const { p, v, q, w, h, m, act, kind } = this, G = this.S.ground, B = this.S.bastion, nav = this.S.life?.nav, film = this.S.rigOff && this.S.doom?.busy, cam = this.S.camera.position; let n = 0, hits = 0;
    for (let a = 0; a < this.na; a++) {
      const i = act[a], i3 = i * 3, i4 = i * 4; if (this.wait[i] > 0) { this.wait[i] -= dt; act[n++] = i; continue; } let x = p[i3], y = p[i3 + 1], z = p[i3 + 2], vx = v[i3], vy = v[i3 + 1], vz = v[i3 + 2]; const dr = Math.exp(-m[i4 + 1] * dt); vx *= dr; vz *= dr; vy = vy * dr - 9.81 * dt; x += vx * dt; y += vy * dt; z += vz * dt;
      let wx = w[i3], wy = w[i3 + 1], wz = w[i3 + 2], qx = q[i4], qy = q[i4 + 1], qz = q[i4 + 2], qw = q[i4 + 3]; const hd = dt * 0.5; const nx = qx + hd * (wx * qw + wy * qz - wz * qy), ny = qy + hd * (wy * qw + wz * qx - wx * qz), nz = qz + hd * (wz * qw + wx * qy - wy * qx), nw = qw - hd * (wx * qx + wy * qy + wz * qz), ql = 1 / sqrt(nx * nx + ny * ny + nz * nz + nw * nw); qx = nx * ql; qy = ny * ql; qz = nz * ql; qw = nw * ql;
      // 三個軸在世界的高度分量,以及這個姿勢的半高
      const a0 = 2 * (qx * qy + qw * qz), a1 = 1 - 2 * (qx * qx + qz * qz), a2 = 2 * (qy * qz - qw * qx), hh = abs(a0) * h[i3] + abs(a1) * h[i3 + 1] + abs(a2) * h[i3 + 2]; let gy = G.y(x, z), rest = false, bh = -1e3; if (B && x < -128 && x > -186) { bh = B.height(x, z); if (bh > gy) gy = bh; } if (nav && abs(x) < 18 && abs(z) < 18 && !this.hole) { const d = nav.y(x, z); if (y > d - 0.7) gy = d; }
      const lv = gy < -0.15 ? this.rub.level(x, z) : -1e3; if (gy < lv - 0.15 && y - hh < lv) {   // 落水:木頭浮著漂,磚瓦沉下去
        if (vy < -5 && hits < 3 && y > lv - 0.6) { hits++; this.onHit?.('water', x, 0, z, -vy, max(h[i3], h[i3 + 1])); } if (m[i4 + 2]) { const t = lv + 0.03 + min(0.08, hh * 0.4) + 0.012 * sin(i * 3.1 + x); vy += ((t - y) * 30 + 9.81) * dt; vy *= Math.exp(-5 * dt); vx *= Math.exp(-1.4 * dt); vz *= Math.exp(-1.4 * dt); wx *= Math.exp(-3 * dt); wy *= Math.exp(-1.5 * dt); wz *= Math.exp(-3 * dt); { const k = h[i3 + 2] <= h[i3 + 1] ? 2 : 1, ay = k === 2 ? a2 : a1, axx = k === 2 ? 2 * (qx * qz + qw * qy) : 2 * (qx * qy - qw * qz), azz = k === 2 ? 1 - 2 * (qx * qx + qy * qy) : 2 * (qy * qz + qw * qx), sg = ay < 0 ? -1 : 1, K = 14 * dt; wx += -azz * sg * K; wz += axx * sg * K; } m[i4 + 3] += dt; if (m[i4 + 3] > 9) rest = true; } else { vx *= 0.9; vz *= 0.9; vy *= 0.92; if (y < gy - 0.3 || y < lv - 1.6) { y = -9; rest = true; } }
      } else {
        const cx = floor((x - this.pc[0]) / PC + PILE / 2), cz = floor((z - this.pc[1]) / PC + PILE / 2), ins = cx > 0 && cz > 0 && cx < PILE - 1 && cz < PILE - 1, pi = cz * PILE + cx, fl = gy + (ins ? this.pile[pi] : 0) + hh;
        if (y < fl) {
          if (bh === gy) { const ex = B.height(x + 0.5, z) - B.height(x - 0.5, z), ez = B.height(x, z + 0.5) - B.height(x, z - 0.5), el = hypot(ex, ez); if (el > 0.9) { const k = min(1, el - 0.9) * 16 * dt / el; vx -= ex * k; vz -= ez * k; m[i4 + 3] = 0; if (y < gy - 1.2) { p[i3] = x - ex / el * 0.14; p[i3 + 1] = y; p[i3 + 2] = z - ez / el * 0.14; v[i3] = vx; v[i3 + 1] = vy; v[i3 + 2] = vz; this.write(i, false); act[n++] = i; continue; } } }
          const s = hypot(vx, vz); y += min(fl - y, max(0.02, 3 * dt)); if (y < gy + hh * 0.5) y = gy + hh * 0.5; if (vy < 0) { if (vy < -3.5 && hits < 3) { hits++; this.onHit?.('wood', x, y, z, -vy, max(h[i3], h[i3 + 1])); } const e = m[i4]; vy = -vy * e; vx *= 0.62; vz *= 0.62; const j = min(6, s * 0.5 + abs(vy)) * 0.5; wx = wx * 0.45 + (this.r() - 0.5) * j; wy *= 0.6; wz = wz * 0.45 + (this.r() - 0.5) * j; }
          // 往最平的一面躺下
          const k = h[i3 + 2] <= h[i3 + 1] ? 2 : 1, ay = k === 2 ? a2 : a1, axx = k === 2 ? 2 * (qx * qz + qw * qy) : 2 * (qx * qy - qw * qz), azz = k === 2 ? 1 - 2 * (qx * qx + qy * qy) : 2 * (qy * qz + qw * qx), sg = ay < 0 ? -1 : 1, K = 26 * dt; wx += -azz * sg * K; wz += axx * sg * K; const f = Math.exp(-7 * dt); vx *= f; vz *= f; wx *= Math.exp(-5 * dt); wy *= Math.exp(-6 * dt); wz *= Math.exp(-5 * dt); m[i4 + 3] += dt;
          if (m[i4 + 3] > 0.5 && vx * vx + vy * vy + vz * vz < 0.12 && wx * wx + wz * wz < 0.5 && abs(ay) > 0.9 || m[i4 + 3] > 3.2) { rest = true; if (ins) { const top = y + hh - gy, rr = min(2, floor(h[i3] / PC)); for (let b = -rr; b <= rr; b++) for (let c = -rr; c <= rr; c++) { const o = pi + b * PILE + c; if (o > 0 && o < PILE * PILE) this.pile[o] = min(1.5, max(this.pile[o], top * 0.6)); } } }
        }
      }
      if (film) { const ex = x - cam.x, ey = y - cam.y, ez = z - cam.z, e2 = ex * ex + ey * ey + ez * ez, er = 1.5 + h[i3] * 1.3; if (e2 < er * er) { const e = er / (sqrt(e2) + 1e-3); x = cam.x + ex * e; y = max(gy, cam.y + ey * e); z = cam.z + ez * e; vx += ex * 6; vz += ez * 6; } }
      p[i3] = x; p[i3 + 1] = y; p[i3 + 2] = z; v[i3] = vx; v[i3 + 1] = vy; v[i3 + 2] = vz; w[i3] = wx; w[i3 + 1] = wy; w[i3 + 2] = wz; q[i4] = qx; q[i4 + 1] = qy; q[i4 + 2] = qz; q[i4 + 3] = qw; this.write(i, false); if (rest) { v[i3] = v[i3 + 1] = v[i3 + 2] = 0; (this.settle ??= []).push(i); } else act[n++] = i;
    }
    this.na = n; if (this.settle?.length) { for (const i of this.settle) this.write(i, true); this.settle.length = 0; } if (this.dP?.size) { for (const t of this.dP) t.buf.needsUpdate = true; this.dP.clear(); this.S.instancer.last.set(1e9, 0, 0); }
  }
  // fresh:讓「上一幀」等於現在,抗鋸齒才不會拖影
  write(i, fresh) {
    const { p, q } = this, i3 = i * 3, i4 = i * 4; if (this.kind[i] === 0) this.rub.pose(this.ref[i].id, p[i3], p[i3 + 1], p[i3 + 2], q[i4], q[i4 + 1], q[i4 + 2], q[i4 + 3], fresh);
    else { const b = this.ref[i], D = b.prop.data, qq = [q[i4], q[i4 + 1], q[i4 + 2], q[i4 + 3]], e = rot(qq, b.cm); D[b.i] = p[i3] - e[0]; D[b.i + 1] = p[i3 + 1] - e[1]; D[b.i + 2] = p[i3 + 2] - e[2]; D.set(qq, b.i + 4); (this.dP ??= new Set()).add(b.prop); }
  }
  // 遠近:壞掉的房子近看畫一片片瓦,遠看畫瓦面;細件只畫近的
  #lods() { const c = this.S.camera, p = c.position; if (this.lod.distanceToSquared(p) < 1 && this.lodF === c.fov) return; this.lod.copy(p); this.lodF = c.fov; const zoom = Math.tan(c.fov * PI / 360) / Math.tan(38 * PI / 360), near = C => max(0, C.c.distanceTo(p) - C.r) * zoom; for (const q of this.city.byCell.values()) { q.near = near(q.C) < 46; for (const a of q.parts) if (a.tw && a.kind === 'fine') { const on = a.tw.ni > 0; a.tw.main.visible = on && near(q.C) < 100; a.tw.cast.visible = on && near(q.C) < 45; } if (q.lo?.tw) q.lo.tw.main.visible = q.lo.tw.ni > 0 && !q.near; } for (const t of this.wreck.tiles.values()) if (t.live) { t.main.visible = t.cast.visible = t.cell.near; } }
  // 遠看的瓦面換成裂開的樣子(每幀做幾塊)
  #roofs() { const t0 = performance.now(), T = new Set(); while (this.farQ.length && performance.now() - t0 < 1) { const [H, tw, L] = this.farQ.shift(); (tw.sets ??= new Map()).set(H, L); T.add(tw); } for (const tw of T) { tw.ni = tw.sent = 0; for (const L of tw.sets.values()) { const S = new Map(); for (let i = 0; i < L.length; i += 5) for (let j = 0; j < 4; j++) if (!S.has(L[i + j])) { S.set(L[i + j], L[i + 4]); tw.own(L[i + j], L[i + 4]); } for (let i = 0; i < L.length; i += 5) { const e = L[i + 4], [a, b, c, d] = [L[i], L[i + 1], L[i + 2], L[i + 3]]; if (S.get(a) === e && S.get(b) === e && S.get(c) === e && S.get(d) === e) { tw.tri(a, b, c); tw.tri(c, b, d); } } } tw.send(); } this.lod.x = 1e9; }
  #topple(dt) {
    const F = this.S.flora, A = F.st.value.array; for (const f of this.fall) { if ((f.wait -= dt) > 0) continue; if (f.vy !== 0 || f.vx) { f.vy -= 9.81 * dt; f.x += f.vx * dt; f.y += f.vy * dt; f.z += f.vz * dt; const g = this.S.ground.y(f.x, f.z); if (f.y < g && f.vy < 0) { f.y = g; f.vy = 0; f.vx = f.vz = 0; } A[f.k] = f.x; A[f.k + 1] = f.y; A[f.k + 2] = f.z; } f.w += Math.sin(f.a + 0.10) * 3.4 * dt; f.a += f.w * dt; if (f.a > f.max) { f.a = f.max; f.w *= -0.16; f.t++; if (f.t === 1) this.onHit?.('tree', f.x + -f.az * 3, f.y + 0.3, f.z + f.ax * 3, 7, 2.5); }
      const s = sin(f.a / 2), c = cos(f.a / 2), B = f.q0, x = f.ax * s, z = f.az * s; A[f.k + 4] = c * B[0] + x * B[3] - z * B[1]; A[f.k + 5] = c * B[1] - x * B[2] + z * B[0]; A[f.k + 6] = c * B[2] + x * B[1] + z * B[3]; A[f.k + 7] = c * B[3] - x * B[0] - z * B[2]; F.X[f.i * 5] = f.x; F.X[f.i * 5 + 2] = f.z; F.X[f.i * 5 + 3] = Math.max(F.X[f.i * 5 + 3], 7); }
    this.fall = this.fall.filter(f => f.t < 3 || f.vy !== 0); F.st.value.needsUpdate = true; for (const s of F.sets) if (s.key) s.key[0] = NaN;
  }

  // ───── 復原 ─────
  restore() {
    for (let k = this.undo.length - 1; k >= 0; k--) this.undo[k](); this.undo.length = 0; for (const h of this.hulks) h.hide(); this.hulks.clear(); this.keep?.restore(); this.city.restore(); this.clothDead?.fill(0); for (const t of this.wreck.tiles.values()) { t.on = t.live = false; t.pid.array.fill(0); t.plan?.fill(0); t.main.visible = t.cast.visible = false; if (t.keep) { [t.H.O.hi, t.H.O.lo] = t.keep; t.keep = null; } } for (const q of this.city.byCell.values()) { q.C.any = q.C.f = null; for (const O of q.C.L) O.near = null; if (q.lo?.tw) q.lo.tw.sets?.clear(); }
    for (const j of this.jobs) { for (const m of j.mesh) m.free(); if (j.sh) this.pool.push(j.sh); } this.jobs = []; this.racks = []; this.slides = []; this.farQ = []; this.lands = []; this.soon.length = 0; this.flood.clear(); this.snags.clear(); this.felled.clear(); for (const v of this.ships) v.hulk.ready = false; this.ships.clear(); this.na = this.pn = this.tn = 0; this.flung.clear(); this.fall = []; this.pile.fill(0); this.isT.fill(0); this.hole = false; this.rub.clear(); this.scar.clear(); this.S.ground.restore(); this.S.instancer.last.set(1e9, 0, 0); for (const s of this.S.flora?.sets ?? []) if (s.key) s.key[0] = NaN; }
}

const wetT = job => (job.type === 'water' ? 1.6 : 2.6) + job.pit * 0.03;   // 水幾秒灌滿
const hash = (x, y, z) => { const s = sin(x * 12.9898 + y * 78.233 + z * 37.719) * 43758.5453; return s - floor(s); };
const cross = (a, b) => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
const rot = (q, v) => { const [x, y, z, w] = q, tx = 2 * (y * v[2] - z * v[1]), ty = 2 * (z * v[0] - x * v[2]), tz = 2 * (x * v[1] - y * v[0]); return [v[0] + w * tx + y * tz - z * ty, v[1] + w * ty + z * tx - x * tz, v[2] + w * tz + x * ty - y * tx]; };
const _m2 = new THREE.Matrix4(), _q = new THREE.Quaternion(), _x = new THREE.Vector3();
