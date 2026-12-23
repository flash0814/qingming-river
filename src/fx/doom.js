// 天降隕石:選點、運鏡、墜落、衝擊波、破壞、多點起火、復原。整段照一條時間軸走,主隕石在第 HIT 秒撞擊(五顆以內是 6.8 秒)。
//   const doom = new Doom(S); await doom.load(); doom.strike([x, z], 顆數, 等級); doom.restore();
// 一次 1~30 顆、等級 1~10(怎麼放大、怎麼排時間見 scale.js)。全部從同一個方向筆直落下;主隕石砸在指定的地方、最後一個落地,其餘一顆接一顆砸在它四周。
import * as THREE from 'three/webgpu';
import { fx, waveT, WAVE_A } from './state.js';
import { FALL, LVMAX, NMAX, reach, score, sizeOf } from './scale.js';
import { Burst } from './burst.js';
import { Ruin } from './ruin.js';
import { Hulk } from './hulk.js';
import { Keep } from './keep.js';
import { Flames } from './flames.js';
import { Plume } from './plume.js';
import { Blaze } from './blaze.js';
import { GATE } from '../world/bastion.js';
import { Sprites } from './sprites.js';
import { Sparks } from './sparks.js';
import { Surge } from './surge.js';
import { Reticle } from './reticle.js';
import { BoltShadow, Meteor } from './bolt.js';
import { Panic } from './panic.js';
import { Brigade } from './brigade.js';
import { bridgeSL } from '../crowd/nav.js';
import { env, visTex } from '../core/shade.js';
import { LAYER } from '../core/materials.js';
import { RIVER, WALL, sampleLine } from '../world/layout.js';
import { CLOUD, uBlast, uFlare } from '../world/sky.js';

const { sin, cos, min, max, exp, sqrt, abs, PI, hypot, atan2, random } = Math, V = (x = 0, y = 0, z = 0) => new THREE.Vector3(x, y, z), clamp = (x, a, b) => max(a, min(b, x)), sm = (a, b, x) => { const t = clamp((x - a) / (b - a), 0, 1); return t * t * (3 - 2 * t); }, mix = (a, b, t) => a + (b - a) * t, R = (a = 1, b) => b === undefined ? random() * a : a + random() * (b - a), S1 = () => random() * 2 - 1, TAU = PI * 2, floor = Math.floor, ease = t => t * t * t * (t * (t * 6 - 15) + 10);
const SECT = [[0], [0, 1], [0, 2, 1], [0, 2, 1, 3]], NEAR = [15, 29];   // 五顆以內——SECT:先後落在哪個方位扇區(左右錯開);NEAR:離主落點多遠(公尺)
// 撞擊那一刻的時間感:先凝住一瞬,慢慢鼓起來,再放開。回傳世界時間的倍率
const SLOW = t => t < 0.09 ? 0.05 : t < 0.60 ? 0.20 : t < 0.98 ? mix(0.20, 1, ((t - 0.60) / 0.38) ** 1.7) : 1, realAt = (w, z = 1) => { let t = 0; while (w > 0 && t < 9) { w -= SLOW(t / z) / 240; t += 1 / 240; } return t; };   // realAt:世界時間 w 秒是撞擊後實際幾秒;z 慢動作拉長幾倍(等級越高越長)
const CUT = 2.25, RIDE = 1.55, RUN = 2.75, AFTER = 7.1, FREE = 15;   // 鏡頭:街上看天 → 貼著隕石一起往下飛(RIDE 秒) → 全景看它砸下來 → 人群迎面奔逃 → 繞著火場 → 交還(後三個數字是撞擊後幾秒;等級越高,火球越大越慢,看久一點)
// 會落在哪一帶:都在原畫的焦點附近。[中心 x, z, 半徑 x, z, 權重];river 的 x 是沿河離橋幾公尺
const ZONES = [[-27, 32, 19, 8, 2.6], [-38, 26, 7, 5, 2.4], [48, -23, 30, 6, 2.4], [84, -3, 16, 6, 1.6], [-79, 24, 16, 9, 2.2], [-118, 25, 13, 7, 1.4], [-196, 20, 22, 9, 1.6], [2, 24, 7, 7, 1.2], [-58, 6, 9, 12, 1.0], [0, 0, 2, 2, 0.8]], RIVERZ = [[-46, -15, 1.7], [15, 62, 2.4]];

// 城牆與城門樓:鏡頭不能站在裡面,也不能隔著它看。炸掉多少就空出多少
let BAS = null, KEEP = null;
const wallX = z => { const P = WALL.pts; for (let i = 1; i < P.length; i++) if (z <= P[i][1]) { const t = (z - P[i - 1][1]) / (P[i][1] - P[i - 1][1]); return P[i - 1][0] + (P[i][0] - P[i - 1][0]) * clamp(t, 0, 1); } return P.at(-1)[0]; };
const inWall = (x, y, z, m = 2.6) => { if (!BAS || x < -188 || x > -126) return false; for (const [a, b] of [[0, 0], [m, 0], [-m, 0], [0, m], [0, -m]]) if (y < BAS.height(x + a, z + b) + 1.4) return true; return abs(z - WALL.gateZ) < 13 && abs(x - WALL.gateX) < 8.5 && y > 11 && y < 24 && KEEP.left > 0.35; };
const wallHit = (A, B) => { if (min(abs(A.x - wallX(A.z)), abs(B.x - wallX(B.z))) > 90) return false; for (let i = 0; i <= 24; i++) { const t = i / 24; if (hypot(B.x - A.x, B.z - A.z) * (1 - t) > 10 && inWall(A.x + (B.x - A.x) * t, A.y + (B.y - A.y) * t, A.z + (B.z - A.z) * t, 0.6)) return true; } return false; };

// 在哪艘船的艙裡或甲板上;煙往下風飄,鏡頭站在下風處會被蓋住(1 正下風、-1 正上風)
const aboard = (S, x, y, z, m = 1.6) => S.life.director.vessels.some(o => { if (o.hid || o.gone || y > (o.b.L > 15 ? 7 : 3.5)) return false; const { pos, yaw } = o.v, dx = x - pos.x, dz = z - pos.z, s = sin(yaw), c = cos(yaw); return abs(dx * s + dz * c) < o.b.L / 2 + m && abs(dx * c - dz * s) < o.b.B / 2 + m; }), lee = a => (sin(a) * 0.86 - cos(a) * 0.50) / 0.995, LEE = Math.atan2(-0.50, 0.86);
// 頭上看得到幾成的天(進場時烘好的體積貼圖):棚子、屋簷底下很低,鏡頭不要站那裡
const skyAt = (x, y, z) => { const t = visTex.value?.image; if (!t?.data || !env.visOn.value) return 1; const { width: W, height: H, depth: D, data } = t, a = env.visMin.value, b = env.visSize.value, q = (v, m, s, n) => clamp(Math.floor((v - m) / s * n), 0, n - 1); return data[((q(z, a.z, b.z, D) * H + q(y, a.y, b.y, H)) * W + q(x, a.x, b.x, W)) * 4 + 3] / 255; };
// 虹橋也會擋視線:橋面、欄杆與上頭的人
const bridgeHit = (S, A, B) => { for (let i = 1; i < 20; i++) { const t = i / 20, x = A.x + (B.x - A.x) * t, z = A.z + (B.z - A.z) * t, [s, l] = bridgeSL(x, z); if (abs(l) > 4.6 || abs(s) > 15) continue; const y = A.y + (B.y - A.y) * t; if (y < S.life.nav.y(x, z) + 2.2) return true; } return false; };

export class Doom {
  constructor(S) {
    this.S = S; this.ruin = new Ruin(S); this.keep = KEEP = new Keep(S, this.ruin); BAS = S.bastion; this.keep.onFall = f => this.#fall(f); this.keep.onCrash = (x, y, z, n, f) => this.#crash(x, y, z, n, f); this.sp = new Sprites(S); this.sk = new Sparks(S); this.surge = new Surge(S); this.shadow = new BoltShadow(S); this.mets = []; this.met = this.slot(0); this.burst = new Burst(S, this); this.HIT = FALL; this.s = this.Z = 1; this.panic = new Panic(S, this); this.team = new Brigade(S, this); this.hits = []; this.fires = []; this.sags = []; this.puffs = []; this.brands = []; this.wood = new Map(); this.craters = []; this.undo = []; this.later = []; this.state = 'idle'; this.trauma = 0; this.flash = 0; this.punch = 0; this.on = {}; S.fx = fx; S.doom = this; this.river = sampleLine(RIVER, 1); let b = 1e9; for (const p of this.river) { const d = hypot(p[0], p[1]); if (d < b) { b = d; this.sb = p[5]; } }
    this.ruin.onHit = (k, x, y, z, v, size) => this.#clatter(k, x, y, z, v, size); S.addTick(dt => this.update(dt)); S.onCamera = dt => this.camera(dt);
  }
  async load() { Hulk.prime(this.S); this.keep.open(); await this.surge.load(); if (!new URLSearchParams(location.search).has('plain') && !/Mobi|Android/i.test(navigator.userAgent) && navigator.gpu?.wgslLanguageFeatures?.has('readonly_and_readwrite_storage_textures')) { this.flames = new Flames(this.S, this.surge.noise); this.plume = new Plume(this.S, this.surge); this.blaze = new Blaze(this.S, this); this.ruin.onCrash = (x, y, z, n, f) => this.#crash(x, y, z, n, f); } await this.sp.load();   // 手機與較舊的瀏覽器沒有即時模擬,火與煙用貼圖頂著
    this.sk.load(); this.team.prepare(); this.ret = new Reticle(this.S); this.S.addTick(dt => this.ret.update(dt)); return this; }
  // 進場前先真的跑一次:塵牆、流體、火舌、濃煙的著色器都很大,驅動程式第一次用到才編好,不先跑的話撞擊那一格會停頓
  prime() { this.S.comets?.prime(); this.surge.prime(); if (this.plume) { this.plume.place({ x: 0, z: 0 }, -90); this.puffs.push({ x: 0, y: -80, z: 0, r: 2, t: 0.5, T: 3, heat: 1, soot: 1, white: 0 }); this.fires.push({ x: 0, y: -80, z: 0, size: 1, dur: 9, t: 3, f: 0, s: 9, seed: 0, r: 0, n: 1 }); this.blaze.place({ x: 0, z: 0 }, 0); for (let i = 0; i < 4; i++) this.S.tick(1 / 30); this.reset(); } }
  emit(k, ...a) { this.on[k]?.(...a); }
  slot(i) { return this.mets[i] ??= new Meteor(this.S, this.sp, 7 + i * 5); }
  get busy() { return this.state !== 'idle'; }
  sky(x, y, z) { return skyAt(x, y, z); }

  // ───── 選落點 ─────
  // 依離目前看的地方遠近加權:多半落在眼前這一帶,不會跑到荒地
  pick() {
    const S = this.S, t = S.view.tgt, W = [], far = (x, z) => hypot(x - t.x, z - t.z), mid = RIVERZ.map(z => this.#river((z[0] + z[1]) / 2)), d0 = min(...ZONES.map(z => far(z[0], z[1])), ...mid.map(p => far(p[0], p[1]))), near = (x, z) => exp(-((max(0, far(x, z) - d0) / 46) ** 2));   // 以離眼前最近的熱鬧處為準
    for (const z of ZONES) W.push([z, z[4] * near(z[0], z[1])]); RIVERZ.forEach((z, i) => W.push([z, z[2] * near(mid[i][0], mid[i][1])]));
    for (let n = 0; n < 40; n++) { let q = random() * W.reduce((s, w) => s + w[1], 0), z = W[0][0]; for (const w of W) if ((q -= w[1]) <= 0) { z = w[0]; break; } let x, y, zz; if (z.length === 3) { const p = this.#river(R(z[0], z[1])), o = S1() * p[2] * 0.22; x = p[0] - p[4] * o; zz = p[1] + p[3] * o; if (n < 30 && S.life.director.vessels.some(v => hypot((v.pos ?? v).x - x, (v.pos ?? v).z - zz) < 9)) continue; } else { x = z[0] + S1() * z[2]; zz = z[1] + S1() * z[3]; } if (this.craters.some(c => hypot(c.x - x, c.z - zz) < (n < 25 ? 11 : 6))) continue; return this.site(x, zz); }
    const z = ZONES.reduce((a, b) => hypot(a[0] - t.x, a[1] - t.z) < hypot(b[0] - t.x, b[1] - t.z) ? a : b); return this.site(z[0] + S1() * z[2], z[1] + S1() * z[3]);
  }
  #river(d) { const s = this.sb + d; return this.river.reduce((a, b) => abs(b[5] - s) < abs(a[5] - s) ? b : a); }
  // 那一點是什麼:水、橋、城門、城牆、屋、地
  site(x, z) { const S = this.S, g = S.ground.y(x, z), n = S.life.nav.y(x, z), [bs, bl] = bridgeSL(x, z); if (n > g + 1.2 && abs(bs) < 17 && abs(bl) < 5) return { x, y: n, z, type: 'bridge' }; { const B = S.bastion, t = B.top(x, z); if (t > g + 1.5) return { x, y: t + (B.isGate(x, z) ? 0.6 : 0.2), z, type: B.isGate(x, z) ? 'gate' : 'wall' }; } if (g < -0.25) return { x, y: 0, z, type: 'water', depth: -g }; const h = S.town.solids.some(s => { if (s.w * s.d < 22) return false; const c = cos(s.ry), q = sin(s.ry), dx = x - s.x, dz = z - s.z; return abs(dx * c - dz * q) < s.w / 2 + 1 && abs(dx * q + dz * c) < s.d / 2 + 1; }); return { x, y: g, z, type: h ? 'house' : 'ground' }; }

  // ───── 開始 ─────
  // at:主隕石砸哪裡(省略就自己挑);n:一共幾顆;lv:等級 1~10
  strike(at = null, n = 1, lv = 1) {
    if (this.busy || this.heal !== undefined) return false; const S = this.S; let c = at ? this.site(at[0], at[1]) : this.pick(); if (c.type === 'gate' && lv < 2 && abs(c.x - WALL.gateX) < 3.6) c = this.site(WALL.gateX + (S.view.pos.x < WALL.gateX ? -3.6 : 3.6), c.z);   // 等級 1 不正中城樓的中心,一顆只毀一部分
    this.c = c; n = this.n = clamp(n | 0, 1, NMAX); lv = this.lv = clamp(+lv || 1, 1, LVMAX); const s = this.s = sizeOf(lv), sc = score(n), far = this.far = reach(n, lv); this.HIT = sc.hit; const z = s ** 0.3; this.RUN = RUN * z; this.AFTER = RUN * z + (AFTER - RUN) * s ** 0.1; this.FREE = FREE * z; this.Z = min(4.7, max(s ** 0.9, n > 5 ? (far.spread * 1.2 + 16 * s) / 51 : 1)); { const o = 0.85 * (s - 1) / 4.6; this.CUT = CUT + (n > 5 ? 0 : o); this.rideAt = n > 5 ? sc.hit - 4.5 + o : this.CUT; }   // 大顆的晚一點再貼上去,飛低了才看得清楚底下的城
    this.state = 'fall'; this.T = 0; this.hit = false; this.freeAt = this.HIT + this.FREE; this.wet = c.type === 'water'; this.shots = this.#frame(c, n); this.street = null; this.ride = this.high = false; this.punch = 0; this.gustAt = undefined;
    this.hits = [{ c, k: 1, t: this.HIT, main: true, met: this.met }]; this.#others(c, n, sc); const { az } = this.shots, el = 0.60 + R(0.10);
    // 全部從同一個方向來,筆直落下;各偏一點點才不會像尺畫的
    this.hits.forEach((h, i) => { const { c: q, k } = h; h.s = s; h.lv = lv; h.q = s * sqrt(k); h.u = sqrt(s * k); h.w = sqrt(s); h.A = WAVE_A * k ** 0.6 * s ** 0.77; const e = V(q.x, q.y + (q.type === 'gate' || q.type === 'wall' ? 0.4 : q.type === 'house' ? 3.4 : q.type === 'bridge' ? 0.6 : -0.6) * k, q.z), o = i ? R(-0.045, 0.045) : 0; h.met.launch(e, { az: az + o, el: el + (i ? R(-0.035, 0.035) : 0), T0: h.t - FALL, T: h.t, R: (i ? 1.15 + 1.35 * k * R(0.9, 1.05) : 2.5) * s, far: 1150 * s ** 0.2, k, s, main: !i, n }); });
    this.hits.sort((a, b) => a.t - b.t); this.hits.forEach((h, i) => { h.i = i; h.n = n; h.job = this.#prepare(h); }); this.ruin.focus(c);
    const rg = S.rig; rg.enabled = false; rg.follow = null; if (rg.mode !== 'orbit') rg.setMode('orbit'); S.rigOff = true; this.team.dismiss(); this.team.on = false; this.panic.begin(c, [c, ...this.hits.filter(h => !h.main).map(h => h.c)], s); this.shotN = -1; this.emit('start', c, this.hits); return true;
  }
  // 墜落途中先把會碎的東西算好(分幀):城台的坑、城樓的構件、房屋、船
  *#prepare(h) {
    const { c, k, s } = h, S = this.S, B = S.bastion, fort = c.type === 'gate' || c.type === 'wall', near = fort || B.on(c.x, c.z, 4.5 * s); let extra = null, stone = null, g = S.ground.y(c.x, c.z); if (B.isGate(c.x, c.z, 7 * s)) { yield* this.keep.prepare(); h.keep = true; }
    if (near) { const gate = B.isGate(c.x, c.z, 1), y = fort ? min(c.y + 0.4, B.aimY(c.x, c.z) + 0.8) : c.y + 1.5, b = { x: c.x, z: c.z, y, r: (gate ? 6.6 : 7.6) * k ** 0.45 * s, d: (gate ? 8.4 : 7.6) * k ** 0.35 * s }; if (gate) this.siege = (this.siege ?? 0) + k * s ** 1.5; h.bite = b; stone = yield* B.plan([b]); extra = this.#bricks(stone.out, b, k);
      // 這一擊之後城台已經撐不住:剩下的整片坍掉
      if (gate && this.siege > 4.5 && !this.razed) { this.razed = true; h.raze = yield* B.plan([-10, 0, 10].map(l => ({ x: WALL.gateX, z: WALL.gateZ - l, y: 4.7, r: 12.5, d: 2.3, s: 0.6 }))); } }
    const job = yield* this.ruin.plan({ x: c.x, y: fort ? g + 1 : c.type === 'bridge' ? c.y - 2 : max(c.y, 0), z: c.z }, (c.type === 'water' ? 5.5 : c.type === 'bridge' ? 8 : 9) * k ** 0.7 * s, c.type === 'ground' ? 190 * k | 0 : c.type === 'house' ? 80 * k | 0 : 0, this.#ships(c, h.q, h.t, 6), extra); job.stone = stone; return job;
  }
  // 從城台炸下來的磚塊與夯土塊
  #bricks(out, b, k) {
    const L = [], n = min(out.length, 300 * k | 0), B = this.S.bastion; for (let i = 0; i < n; i++) { const [x, y, z, lay] = out[(i * out.length / n + R(out.length / n)) | 0] ?? out[0], s = R(0.55, 1.25), q = R(0.6, 1.1), br = lay === 'brick'; L.push({ size: 3 + s, f: 1, brick: [0.34 * s, 0.13 * s * R(0.8, 1.8), 0.22 * s], lay: LAYER[lay], col: (br ? [150, 128, 108] : [128, 112, 94]).map(v => v * q), x, y, z }); }
    for (let i = 0; i < 210 * k; i++) { const a = R(TAU), d = sqrt(random()) * b.r * 0.9, x = b.x + cos(a) * d, z = b.z + sin(a) * d, t = B.top0(x, z); if (t < 4) continue; const q = random() ** 2.4; L.push({ size: 2 + q * 2, f: 1, clod: 0.09 + 0.55 * q, x, y: R(max(3, b.y - b.d * 0.7), t), z }); } return L;
  }
  // 落點附近的船。ahead:先算好船在幾秒後的位置;slack:放寬幾公尺
  #ships(c, r, ahead = 0, slack = 0) { return this.S.life.director.vessels.filter(o => { if (o.hid || o.gone) return false; const { pos, yaw, way } = o.v, s = sin(yaw), q = cos(yaw), L = o.b.L * 0.47, dx = c.x - pos.x - s * way * ahead, dz = c.z - pos.z - q * way * ahead, u = clamp(dx * s + dz * q, -L, L); return hypot(dx - s * u, dz - q * u) - o.b.B / 2 < 5 * r + slack; }); }
  // 陪同的幾顆落在哪:以主落點為圓心亂數散開,彼此隔開,不落在鏡頭與主落點之間,也不砸到鏡頭
  #others(c, n, { beat, force }) {
    const { A, E } = this.shots, HIT = this.HIT, s0 = this.s, Z8 = s0 ** 0.8, ca = atan2(A.x - c.x, A.z - c.z), side = random() < 0.5 ? 1 : -1; if (n > 5) return this.#rain(c, n, beat, force); for (let i = 0; i < n - 1; i++) {
      if (c.type === 'gate') { const l0 = WALL.gateZ - c.z, o = [-11, -5.5, 5.5, 11, 0].map(l => l * Z8 + R(-1.2, 1.2)).filter(l => !this.hits.some(h => abs(WALL.gateZ - h.c.z - l) < 4)).sort((p, q) => abs(q - l0) - abs(p - l0)), l = o[i % 2 ? o.length - 1 : 0] ?? R(-11, 11) * Z8; this.hits.push({ c: this.site(WALL.gateX + R(-3.5, 3.5), WALL.gateZ - l), k: force[i] * R(0.96, 1.04), t: HIT - beat[i] + S1() * 0.035, main: false, met: this.slot(i + 1) }); continue; }
      let best = null; for (let g = 0; g < 40; g++) { const a = ca + side * (n === 2 ? R(0.9, 2.5) : 0.75 + 4.78 * (SECT[n - 2][i] + R(0.15, 0.85)) / (n - 1)), r = mix(NEAR[0], NEAR[1], sqrt(random())) * Z8, x = c.x + sin(a) * r, z = c.z + cos(a) * r, gap = min(...this.hits.map(h => hypot(h.c.x - x, h.c.z - z))), cam = min(hypot(A.x - x, A.z - z), hypot(E.x - x, E.z - z) + 4), old = min(9, ...this.craters.map(q => hypot(q.x - x, q.z - z))), s = (gap < 13 * Z8 ? (gap - 13 * Z8) * 2 / Z8 : 0) + (cam < 21 * Z8 ? (cam - 21 * Z8) / Z8 : 0) + (old - 9) * 0.5 + random(); if (abs(x) > 300 || abs(z) > 200) continue; if (!best || s > best.s) best = { s, x, z }; if (s > 0.4 && g > 6) break; }
      if (best) this.hits.push({ c: this.site(best.x, best.z), k: force[i] * R(0.96, 1.04), t: HIT - beat[i] + S1() * 0.035, main: false, met: this.slot(i + 1) });
    }
  }
  // 隕石雨:先落在遠處,一顆顆逼近主落點;每顆都挑離前面幾顆最遠的空地
  #rain(c, n, beat, force) {
    const { A, E } = this.shots, s = this.s, D = this.far.spread, m = n - 1; for (let i = 0; i < m; i++) { const want = mix(1, 0.32, i / m); let best = null; for (let g = 0; g < 26; g++) { const a = R(TAU), r = D * clamp(want + S1() * 0.34, 0.2, 1.05), x = c.x + sin(a) * r, z = c.z + cos(a) * r; if (x < -300 || x > 300 || z < -215 || z > 140) continue; const gap = min(...this.hits.map(h => hypot(h.c.x - x, h.c.z - z))), cam = min(hypot(A.x - x, A.z - z), hypot(E.x - x, E.z - z) + 6 * s), q = min(gap, 26 * s) + min(0, cam - 22 * s) * 2 + random() * 5 * s; if (!best || q > best.q) best = { q, x, z }; } if (best) this.hits.push({ c: this.site(best.x, best.z), k: force[i], t: this.HIT - beat[i], main: false, met: this.slot(i + 1) }); }
  }

  // ───── 鏡頭 ─────
  // 找一個看得清楚的位置:沒有房子、樹擋著,腳下站得住,看得到落點與那一片天
  #frame(c, n = 1) {
    const S = this.S, rig = S.rig, nav = S.life.nav, trees = S.plants.trees, v = S.view, base = atan2(v.pos.x - c.x, v.pos.z - c.z); let best = null; const s0 = this.s, Z = this.Z, Z8 = Z ** 0.8, T = V(c.x, c.y + 2.5 * s0, c.z), line = (A, B) => { let k = 0; for (const t of trees) { const dx = B.x - A.x, dz = B.z - A.z, L2 = dx * dx + dz * dz, u = clamp(((t.x - A.x) * dx + (t.z - A.z) * dz) / L2, 0, 1), d = hypot(A.x + dx * u - t.x, A.z + dz * u - t.z), r = 1.2 + (t.h ?? 6) * 0.34, y = A.y + (B.y - A.y) * u - S.ground.y(t.x, t.z); if (d < r && y < (t.h ?? 6) * 1.05) k += (1 - d / r) * (y > (t.h ?? 6) * 0.28 ? 1.3 : 0.35) * (1.6 - u); } return k; };
    for (let i = 0; i < 26; i++) for (const d1 of n > 1 ? [42, 51, 60] : [34, 43, 53]) for (const h1 of n > 1 ? [10, 13, 17] : [8, 10.5, 13.5]) { const d = d1 * Z, h = h1 * Z8, a = i / 26 * TAU, x = c.x + sin(a) * d, z = c.z + cos(a) * d, g = max(nav.y(x, z), 0.2), P = V(x, g + h, z); if (abs(x) > 310 || z > 155 || z < (Z > 1.2 ? -232 : -160)) continue; if (inWall(x, g + h, z)) continue; let k = (wallHit(P, T) ? 5 : 0) + 0.85 * max(0, lee(a) + 0.15) + (aboard(S, x, g + h, z) ? 4 : 0); if (c.type !== 'bridge' && bridgeHit(S, P, T)) k += 4; for (const s of [-9, 9]) { const E = V(c.x + cos(a) * s, c.y + 1.4, c.z - sin(a) * s); if (rig.hit(E, P) < P.distanceTo(E) - 0.6) k += 0.8; } const L = P.distanceTo(T), q = rig.hit(T, P); if (q < L - 0.6) k += 3.2 * (1 - q / L) + 1.4; const T2 = V(c.x, c.y + 9, c.z); if (rig.hit(T2, P) < P.distanceTo(T2) - 0.6) k += 1.2; k += line(P, T) * 1.1; for (const t of trees) if (hypot(t.x - x, t.z - z) < 3.4) k += 1.4;  k += 2.2 * sm(0.75, 0.4, skyAt(x, g + h, z)); k += abs(Math.atan2(sin(a - base), cos(a - base))) * 0.22 + abs(d1 - (n > 1 ? 51 : 43)) * 0.012 + abs(h1 - (n > 1 ? 13 : 10.5)) * 0.06 + (S.day.night < 0.3 && dotSun(S, a) < -0.75 ? 0.25 : 0) + random() * 0.25; if (!best || k < best.k) best = { k, a, d, h, P }; }
    const side = random() < 0.5 ? 1 : -1, az = best.a + PI + side * R(1.14, 1.36), from = az, A = best.P, Q = V(c.x, c.y, c.z);   // az:大致從側面筆直砸下來(越側面,好幾顆的軌跡在畫面上越平行),拖尾斜斜劃過天空
    // 看天的鏡頭:落點與鏡位之間的街上,貼近人的高度
    let lo = null; for (let i = 0; i < 40; i++) { const a = best.a + S1() * 0.9, d = R(15, 27) * max(1, s0 * 0.9), x = c.x + sin(a) * d, z = c.z + cos(a) * d, w = nav.clear(x, z); if (w < 0.8 && i < 36) continue; if (inWall(x, 5, z) || aboard(S, x, 2, z)) continue; const g = max(nav.y(x, z), 0.2), P = V(x, g + 1.7, z), up = P.clone().add(V(sin(from) * 30, 24, cos(from) * 30)), k = (rig.hit(P, up) < 36 ? 1.5 : 0) + line(P, up) * 0.8 + (w < 1.5 ? 0.3 : 0) + 2.5 * sm(0.7, 0.35, skyAt(x, g + 1.7, z)) + 2.5 * this.#under(x, z, sin(from), cos(from)) + random() * 0.4; if (!lo || k < lo.k) lo = { k, P }; }
    const end = best.a + side * -0.55, dist = clamp(best.d / Z * 0.74, 24, 40) * Z; let E = V(c.x + sin(end) * dist, 0, c.z + cos(end) * dist); E.y = max(nav.y(E.x, E.z), 0.2) + 6.2 * Z8; if (rig.hit(T, E) < E.distanceTo(T) - 0.6) E = A.clone().lerp(V(c.x, A.y, c.z), 0.2); if (inWall(E.x, E.y, E.z) || wallHit(E, T) || (c.type !== 'bridge' && bridgeHit(S, E, T))) E = A.clone().lerp(V(c.x, A.y, c.z), 0.2); return { a: best.a, from, az, side, lo: (lo ?? { P: V(A.x, max(nav.y(A.x, A.z), 0.2) + 1.7, A.z) }).P, A, E, T: Q };
  }
  // 最後繞去看火場的位置:火燒起來之後再挑一次,別停在火堆旁邊或屋後
  #settle(c) {
    if (this.s > 1.5 || this.n > 5) return this.#perch(c); const S = this.S, sh = this.shots, Z = this.Z, Z8 = Z ** 0.8, { E } = sh, T = V(c.x, c.y + 3.5 * this.s, c.z), a0 = atan2(E.x - c.x, E.z - c.z), many = this.hits.length > 1; let best = null; for (let i = -8; i <= 8; i++) for (const d1 of [26, 32, 39, 47]) for (const h1 of [6.2, 9, 13, 18]) {
      const d = d1 * Z, h = h1 * Z8, a = a0 + i * 0.2, x = c.x + sin(a) * d, z = c.z + cos(a) * d, P = V(x, max(S.life.nav.y(x, z), 0.2) + h, z); if (inWall(P.x, P.y, P.z) || aboard(S, P.x, P.y, P.z)) continue; const G0 = V(c.x, c.y + 0.4, c.z); let k = abs(i) * 0.12 + (many ? 2.2 : 1.1) * max(0, lee(a) + 0.2) + abs(d1 - (many ? 40 : 32)) * 0.02 + abs(h1 - (many ? 13 : 8)) * 0.05 + (S.rig.hit(G0, P) < P.distanceTo(G0) - 0.6 ? 1.1 : 0) + (wallHit(P, T) ? 5 : 0) + 2 * sm(0.75, 0.4, skyAt(P.x, P.y, P.z)); if (S.rig.hit(T, P) < P.distanceTo(T) - 0.6) k += 1.6; if (c.type !== 'bridge' && bridgeHit(S, P, T)) k += 2;
      for (const f of this.fires) { const ex = f.x - x, ez = f.z - z, l = hypot(ex, ez), near = l - f.size * 2.2, ahead = (ex * (c.x - x) + ez * (c.z - z)) / (l * d + 0.1); if (near < 13) k += (13 - near) * 0.35 * (ahead > 0.55 ? 1 : 0.35); } for (const t of S.plants.trees) if (hypot(t.x - x, t.z - z) < 3.2) k += 1.2; if (!best || k < best.k) best = { k, P }; }
    if (best) sh.E = best.P;
  }
  // 大等級、隕石雨的收尾:升到半空,從上風處俯瞰坑與整片災區
  #perch(c) {
    const S = this.S, sh = this.shots, W = max(9.5 * this.s, this.far.spread * 0.8), a0 = atan2(sh.A.x - c.x, sh.A.z - c.z), T = V(c.x, c.y + 1, c.z); let best = null; for (let i = 0; i < 32; i++) for (const r of [1.8, 2.2, 2.7]) for (const el of [0.50, 0.62, 0.74]) {
      const a = i / 32 * TAU, d = W * r + 16, x = c.x + sin(a) * cos(el) * d, z = c.z + cos(a) * cos(el) * d, P = V(x, c.y + sin(el) * d, z); if (abs(x) > 330 || z > 175 || z < -255) continue; const k = 3.2 * max(0, lee(a) + 0.6) + abs(atan2(sin(a - a0), cos(a - a0))) * 0.30 + abs(r - 2.2) * 0.4 + abs(el - 0.62) * 1.2 + (S.day.night < 0.3 && dotSun(S, a) < -0.6 ? 0.35 : 0) + (S.rig.hit(T, P) < P.distanceTo(T) - 1 ? 0.8 : 0); if (!best || k < best.k) best = { k, P }; }
    if (best) { sh.E = best.P; this.high = true; }
  }
  // 頭上或眼前有沒有傘、蓆棚(道具沒算進烘好的天光):0 沒有、1 正在底下。dx、dz 是鏡頭看的方向
  #under(x, z, dx = 0, dz = 0) {
    let k = 0; for (const [n, t] of this.S.instancer.types) { if (!t.n || !/umbrella|matShade/.test(n)) continue; const D = t.data; for (let i = 0; i < t.n; i++) { const o = i * 12; if (!D[o + 3]) continue; const ex = D[o] - x, ez = D[o + 2] - z, d = hypot(ex, ez); if (d < 3) k = 1; else if (d < 7 && ex * dx + ez * dz > 0 && abs(ex * dz - ez * dx) < 2.4) k = max(k, 0.6); } } return k;
  }
  // 街上的鏡頭:挑一個人群正朝這邊跑、背後看得到火的位置,貼近人的高度;大顆的會把樹吹倒,樹會倒下來的地方不站
  #street(c) {
    const S = this.S, nav = S.life.nav, rig = S.rig, L = this.panic.L.filter(a => a.st === 'run' || a.st === 'up' || a.st === 'lie' || a.st === 'cower' || a.st === 'gaze').map(a => [a.x + sin(a.yaw) * a.v * 1.1, a.z + cos(a.yaw) * a.v * 1.1, a.st === 'run' ? 1 : 0.4, sin(a.yaw), cos(a.yaw)]); let best = null; const s0 = this.s, D = max(1, s0 ** 0.95), T = V(c.x, c.y + 7 * s0, c.z);
    for (let i = 0; i < 30; i++) for (const d of [20 * D, 26 * D, 33 * D]) { const a = i / 30 * TAU, x = c.x + sin(a) * d, z = c.z + cos(a) * d; const w0 = nav.clear(x, z); if (w0 < 0.6 || S.ground.y(x, z) < 1.2 || inWall(x, 5, z) || aboard(S, x, 2, z)) continue; const dx = -sin(a), dz = -cos(a), open = (0.5 + 0.5 * sm(0.8, 2.2, w0)) * [2, 4, 6, 8, 10].reduce((s, q) => s * (nav.clear(x + dx * q, z + dz * q) > 0.7 ? 1 : 0.88), 1) * (0.05 + sm(0.42, 0.72, skyAt(x, nav.y(x, z) + 1.7, z))) * (0.3 + 0.7 * sm(0.4, 0.7, skyAt(x + dx * 4, nav.y(x, z) + 1.7, z + dz * 4))) * [-1, 1].reduce((s, q) => s * (0.25 + 0.75 * sm(0.35, 0.65, skyAt(x + dx * 3.2 - dz * q * 2.4, nav.y(x, z) + 1.7, z + dz * 3.2 + dx * q * 2.4))), 1), g = nav.y(x, z), P = V(x, g + 1.62 + 0.55 * sm(1.2, 3, s0), z); let k = 0; for (const [px, pz, w, vx, vz] of L) { const ex = px - x, ez = pz - z, q = ex * dx + ez * dz, l = abs(ex * dz - ez * dx); if (q < 2.5 || q > 22 || l > q * 0.68) continue; k += w * (1 - q / 34) * (0.45 + 0.55 * max(0, -(vx * dx + vz * dz))); } k *= 1 - 0.35 * max(0, lee(a)); if (rig.hit(T, P) < P.distanceTo(T) - 0.6 || wallHit(P, T) || (c.type !== 'bridge' && bridgeHit(S, P, T))) k *= 0.15; for (const t of S.plants.trees) { const ex = t.x - x, ez = t.z - z; if (hypot(ex, ez) < 2.6) k *= 0.6; else if (s0 > 1.5) { const q = ex * dx + ez * dz; if (q > 0 && q < 13 && abs(ex * dz - ez * dx) < 3.5) k *= 0.45; } } k *= open * (1 - 0.92 * this.#under(x, z, dx, dz)); for (const f of this.fires) { const ex = f.x - x, ez = f.z - z, q = ex * dx + ez * dz; if (hypot(ex, ez) < 5 + f.size * 2) k *= 0.3; else if (q > 0 && q < 13 && abs(ex * dz - ez * dx) < 3) k *= 0.5; } for (const h of this.hits) if (!h.main && hypot(h.c.x - x, h.c.z - z) < 9 * s0) k *= 0.3; if (!best || k > best.k) best = { k, P, x: dx, z: dz }; }
    this.crowd = +(best?.k ?? 0).toFixed(2); return best?.k > 1.6 ? best : false;
  }
  camera(dt) {
    const S = this.S, v = S.view; this.trauma = max(0, this.trauma - dt * (this.trauma > 0.6 ? 0.75 : 0.32) / (this.busy ? this.s ** 0.35 : 1)); if (this.state === 'fall' || this.state === 'burst') {
      this.T += dt; const T = this.T, { HIT, CUT, RUN, AFTER, FREE, Z, s } = this, { lo, A, E, T: Q } = this.shots, c = this.c, M = this.#look(T, dt); let P, G, F;
      if (T < CUT) { const k = T / CUT, m = M, d = m.clone().sub(lo).normalize(); P = lo.clone().add(V(0, 0.15 * k, 0)); G = P.clone().addScaledVector(d, 20); G.y -= mix(6.2, 4.6, ease(k)); F = mix(62, 56, k); if (this.shotN < 0) { this.shotN = 0; S.pipe.reset = 2; } }
      else if (T >= this.rideAt && T < this.rideAt + RIDE) {   // 從斜後方追上來,貼著它往下看:前面是整座城
        const e = ease((T - this.rideAt) / RIDE), { R: r, dir: D } = this.met, m = this.met.at((T - this.met.T0) / FALL), side = V(D.z, 0, -D.x).normalize(), up = side.clone().cross(D), around = (g, r2) => side.clone().multiplyScalar(cos(g) * r2 * r).addScaledVector(up, sin(g) * r2 * r); if (!this.ride) {
          // 在隕石周圍試幾個角度,挑視線離其他幾顆的煙尾最遠的
          const L = this.hits.filter(h => !h.main && T >= h.met.T0 && T - h.t < 3).map(h => h.met), clear = g => min(1e4, ...[0.35, 0.7, 1].flatMap(q => { const p = m.clone().add(around(g, 7 * q)).addScaledVector(D, r * 9 * q); return L.map(o => { const v = p.clone().sub(o.end); return v.addScaledVector(o.dir, -v.dot(o.dir)).length() - o.R * 2; }); })), A0 = [0.42, PI - 0.42, 1.05, PI - 1.05, PI / 2]; this.ride = A0.map((g, i) => [g, min(8, clear(g) / r) - i * 0.6 + (cos(g) * this.shots.side > -0.01 ? 20 : 0)]).sort((p, q) => q[1] - p[1])[0][0]; S.pipe.reset = 2; this.emit('cut'); }
        const g = this.ride + (this.ride < PI / 2 ? 1 : -1) * mix(0.26, -0.14, e); P = m.clone().addScaledVector(D, r * mix(17, 6.5, e)).add(around(g, mix(6.6, 7.6, e))); G = m.clone().addScaledVector(D, -r * mix(5, 30, e)); F = mix(54, 70, e); this.trauma = max(this.trauma, 0.30);
      }
      else if (T > HIT + RUN && T < HIT + AFTER && (this.street ??= this.#street(c))) { const s = this.street, t = T - HIT - RUN; if (this.shotN < 2) { this.shotN = 2; S.pipe.reset = 2; this.emit('cut'); } P = s.P.clone(); P.x -= s.x * t * 0.55; P.z -= s.z * t * 0.55; P.y += 0.10 * sin(t * 5.2) * 0.35; G = V(c.x, c.y + mix(5.2, 6.4, ease(t / (AFTER - RUN))) * this.s, c.z); F = 47; }
      else {
        if (T > HIT + AFTER && (this.shotN === 2 || (this.shotN === 1 && (s > 1.5 || this.n > 5)))) { this.shotN = 3; S.pipe.reset = 2; this.#ease(0); this.#settle(c); } if (this.shotN < 1) { this.shotN = 1; S.pipe.reset = 2; this.#ease(this.hits.length); this.emit('cut'); this.ride = false; } if (this.ride) { this.ride = false; S.pipe.reset = 2; this.emit('cut'); } const t = T - CUT, pre = clamp(t / (HIT - CUT), 0, 1), post = max(0, T - HIT); P = A.clone(); P.addScaledVector(V(c.x - A.x, 0, c.z - A.z).normalize(), pre * 1.6 * Z); G = V(c.x, c.y + 5 * Z, c.z); F = this.hits.length > 1 ? 54 : 50; if (!this.hit) { const d0 = G.clone().sub(P), L = d0.length(), d1 = M.clone().sub(P), e0 = Math.asin(d0.y / L), e1 = Math.asin(clamp(d1.y / d1.length(), -1, 1)), a0 = atan2(d0.x, d0.z), da = atan2(sin(atan2(d1.x, d1.z) - a0), cos(atan2(d1.x, d1.z) - a0)), up = max(0, e1 - e0), m = this.hits.length > 1, el = e0 + up * (m ? 0.44 : 0.54), az = a0 + clamp(da, -0.95, 0.95) * (m ? 0.5 : 0.68) * sm(0.02, 0.5, up); F = clamp(up * 57.3 * 1.12 + 20, m ? 54 : 50, m ? 74 : 70); G = P.clone().add(V(sin(az) * cos(el), sin(el), cos(az) * cos(el)).multiplyScalar(L)); }
        // 撞擊後:先被震退,再緩緩繞過去、壓低靠近火場;大顆的先跟著蕈狀雲往上看
        if (post > 0) { let lift = 0; const e = this.shotN === 3 ? mix(0.22, 1, ease(clamp((post - AFTER) / (FREE - AFTER + 1.5) * 0.5 + 0.5, 0, 1)) * 2 - 1) : ease(clamp((post - 2.6) / 9.5 / s ** 0.3, 0, 1)), gt = post - (this.gustAt ?? 9), kick = gt > 0 ? exp(-gt * 1.7) * (1 - exp(-gt * 20)) * 3.4 * Z ** 0.6 : 0, a0 = atan2(A.x - c.x, A.z - c.z), a1 = atan2(E.x - c.x, E.z - c.z), d0 = atan2(sin(a1 - a0), cos(a1 - a0)), da = this.high && this.shotN === 3 ? clamp(d0, -1.1, 1.1) : d0, r0 = hypot(P.x - c.x, P.z - c.z), r1 = hypot(E.x - c.x, E.z - c.z), aa = a1 - da * (1 - e), rr = mix(r0, r1, e) + kick; P.set(c.x + sin(aa) * rr, mix(P.y, E.y, e) + kick * 0.25, c.z + cos(aa) * rr); { const w = sqrt(s); G.y = c.y + (mix(5.0, this.wet ? 7 : 4.2, sm(0, 2.2 * w, post)) + (this.wet ? 4 * sm(0.2, 1.6, post / w) * (1 - sm(3, 6, post / w)) : 3.2 * sm(0.1, 1.2, post / w) * (1 - sm(3.5, 8, post / w)))) * Z; if (s > 1.9) { const up = sm(0.35, 1.5, post / w) * (1 - sm(3.4, 6.5, post / w)); G.y += max(0, this.burst.peak * 0.56 - (G.y - c.y)) * up; lift = 10 * up; } } if (this.high) G.y = mix(G.y, c.y - 0.6 * s, sm(0.2, 0.85, e)); F = mix(this.hits.length > 1 ? 54 : 50, 47, e) + lift; }
      }
      F *= 1 + 0.16 * this.punch; P.y = max(P.y, S.life.nav.y(P.x, P.z) + 0.5); v.pos.copy(P); v.tgt.copy(G); v.fov = S.camera.aspect < 1.1 ? min(84, F * 1.35) : F; S.pipe.focus = 0; if (T > HIT + 2.2) this.emit('soon'); if (T >= this.freeAt) this.release(); if (!this.hit) this.trauma = max(this.trauma, min(0.5, 0.20 * s ** 0.5) * sm(HIT - 0.5 - 0.35 * s, HIT, T));   // 還沒落地,地面先開始震
    }
    // 手持的晃動與震波
    if (this.trauma > 0.001 || this.busy) { const k = this.trauma ** 2, t = this.rt = (this.rt ?? 0) + dt, n = (a, b) => sin(t * a + b) * 0.6 + sin(t * a * 2.17 + b * 3.1) * 0.4, D = v.pos.distanceTo(v.tgt), h = this.busy ? 0.0022 : 0; v.pos.x += n(31, 1) * k * 0.42; v.pos.y += n(37, 2) * k * 0.42; v.pos.z += n(29, 3) * k * 0.42; v.tgt.x += (n(41, 4) * k * 0.045 + n(1.3, 5) * h) * D; v.tgt.y += (n(43, 6) * k * 0.045 + n(1.7, 7) * h) * D; v.tgt.z += (n(39, 8) * k * 0.045 + n(1.1, 9) * h) * D; }
    // 閃光與慢動作:主隕石落地先暗一瞬(光都被吸進去),再整片炸白;陪同的只頓一下
    this.punch = max(0, this.punch - dt * 2.2); if (this.dark > 0) this.dark -= dt; else this.flash = this.flash > 0.002 ? this.flash * exp(-dt * 7.5 / this.s ** 0.45) : 0; const f = S.pipe.u.flash; if (f) f.value = this.dark > 0 ? -0.13 : this.flash;
    { const r = S.pipe.u.radial.value, t = this.hit ? this.T - this.HIT : -1, g = t - (this.gustAt ?? 9); let k = t > 0.05 && t < 2 ? 0.085 * sm(0.05, 0.12, t) * exp(-(t - 0.05) * 3.2 / this.s ** 0.3) : 0; if (g > 0 && g < 1) k = max(k, 0.06 * exp(-g * 5)); if (this.ride) k = 0.03; r.z = k; if (k) { const q = _v.set(this.c.x, this.c.y + 4 * this.s, this.c.z).project(S.camera); r.x = clamp(q.x * 0.5 + 0.5, -0.2, 1.2); r.y = clamp(0.5 - q.y * 0.5, -0.2, 1.2); } }   // 撞擊與掃到鏡頭那一刻的放射模糊
    if (this.slowT !== undefined) { this.slowT += dt; S.slow = SLOW(this.slowT / this.s ** 0.2); if (S.slow >= 1) this.slowT = undefined; } else if (this.stopT > 0) { this.stopT -= dt; S.slow = this.stopT > 0 ? 0.22 : 1; }
    if (this.heal !== undefined) this.#healing(dt);
  }
  // 鏡頭在天上要看哪裡:平常跟著主隕石;隕石雨的前段主隕石還沒出現,先看大家飛來的方向,再平順地移過去
  #look(T, dt) {
    const m = this.met, q = m.at(clamp((T - this.HIT + FALL) / FALL, 0, 1)); if (this.n <= 5) return q; const c = this.c, k = sm(this.HIT - FALL + 1.2, this.HIT - 2.6, T), d = m.at(0).sub(m.at(1)).normalize(), p = V(c.x, c.y, c.z).addScaledVector(d, mix(900, 190 * this.Z, sm(0, this.CUT * 1.6, T))); return p.lerp(q, k);
  }
  // 好幾顆一起砸時先降一點內部解析度(躲在切鏡的那一格),演完再還原
  #ease(n) { const p = this.S.pipe; if (n > 1) { this.sc0 = p.scale; this.sc1 = p.scale = min(p.scale, [1, 0.91, 0.84, 0.78, 0.73, 0.70][min(n, 6) - 1]); } else if (this.sc1 !== undefined) { if (p.scale === this.sc1) p.scale = this.sc0; this.sc1 = undefined; } }
  // 把鏡頭交還給人
  release() { if (this.state !== 'burst') return; const S = this.S, v = S.view; this.#ease(0); this.state = 'idle'; S.rigOff = false; S.rig.enabled = true; S.rig.goto({ pos: v.pos.toArray(), tgt: v.tgt.toArray(), fov: v.fov, keep: true }, 0.05); this.emit('free'); }

  // ───── 每幀(世界時間)─────
  update(dt) {
    const S = this.S, T = this.T ?? 0, H = this.hits; { const t0 = performance.now(); for (const h of H) if (h.job?.next) { while (performance.now() - t0 < 4) { const r = h.job.next(); if (r.done) { h.job = r.value; break; } } if (performance.now() - t0 >= 4) break; } }   // 拆屋的計算分幀做,先落地的先算
    if (this.sags.length) { const t0 = performance.now(), q = this.sags[0]; while (performance.now() - t0 < 2.5) { const r = q.job.next(); if (r.done) { this.sags.shift(); const f = this.ruin.sag(r.value, { house: q.h }); if (f) { this.emit('groan', f.x, f.y, f.z, false); this.later.push([0.9, () => { const { x, z } = q.h.s, y = q.h.g; this.sk.burst('ember', x, y + 2, z, { r: 4.5, life: 5, dur: 3, n: 900 }); this.sk.burst('fire', x, y + 2.5, z, { v: 15, r: 3, life: 3.2, ground: y, low: 0.5 }); this.puffs.push({ x, y: y + 2, z, r: 3.4, t: 0, T: 2.6, heat: 6, soot: 5, white: 0 }); }]); } break; } } }
    fx.lights.length = 0; fx.bolt = null; let head = null; for (const h of H) { if (!h.met.live) continue; if (this.state === 'idle') { h.met.stop(); continue; } if (T < h.met.T0) continue; if (h.met.update(dt, T)) this.#impact(h); else if (!head || h.met.E > head.met.E) head = h; } if (head) { const b = head.met.light(); fx.bolt = b; this.shadow.aim(V(b.x, b.y, b.z), V(head.c.x, head.c.y, head.c.z), 85 * min(3, this.Z)); for (const h of H) if (h !== head && h.met.live && T >= h.met.T0) h.met.glow(fx.lights); } S.comets?.update(dt);
    for (let i = 0; i < this.later.length; i++) { const e = this.later[i]; if ((e[0] -= dt) <= 0) { this.later.splice(i--, 1); e[1](); } }
    this.burst.update(dt); this.#heaven(dt); this.#dim(dt); this.#detour(dt); this.#gusts(); for (const s of fx.shocks) s.age += dt; if (fx.shocks.length) fx.shocks = fx.shocks.filter(s => s.age < 6); for (const w of fx.waves) w.age += dt; if (fx.waves.length) fx.waves = fx.waves.filter(w => w.age < 26); fx.expo = S.day.exposure; fx.gain = min(1.3, 0.165 / fx.expo) * (1 + 0.25 * S.day.night); fx.dust += ((this.fires.length || this.burst.L.length ? 1 : 0) - fx.dust) * min(1, dt * 0.5); for (const b of fx.burns) { b.age += dt; b.heat = max(0, b.heat - dt / b.cool); }
    this.#burning(dt); this.#tails(dt); this.ruin.update(dt); this.panic.update(dt); if (this.hit && !this.team.on && T > this.HIT + this.AFTER + 1.4) { this.team.on = true; this.team.muster(); } this.team.update(dt); this.surge.update(dt); this.sp.update(dt, dt / max(0.35, S.slow)); this.sk.update(); fx.commit(S.camera.position, dt);
  }
  // 路人與車隊不走進大坑:行人走到坑邊就折返,整隊的停在坑外等復原;船遇到堵住河道的坑緣也停(crowd/story.js 的 dam)
  #detour(dt) {
    if (!this.craters.length || (this.look = (this.look ?? 0) - dt) > 0) return; this.look = 0.25; const L = this.craters.filter(c => c.r > 3.5), { W, director: D } = this.S.life, now = this.S.time; D.dams = L; if (!L.length) return;
    const into = (x, z, yaw, m) => L.some(c => { const ex = c.x - x, ez = c.z - z; return hypot(ex, ez) < c.r * 1.15 + m && ex * sin(yaw) + ez * cos(yaw) > 0; });
    for (const o of W.w) if (!o.f.panic && !o.lead && o.x !== undefined && into(o.x, o.z, o.yaw, 1.5) && now - (o.turn ?? -9) > 4) { o.turn = now; o.dir *= -1; }
    for (const T of D.trains) { if (T.off || T.gone || this.panic.trains.some(q => q.T === T)) continue; const p = T.parts[0], hold = p?.x !== undefined && into(p.x, p.z, atan2(T.fx ?? 0, T.fz ?? 0), 5); if (hold !== !!T.held) { T.held = hold; T.flee = hold ? 0 : undefined; T.moving = null; } }
  }
  // 塵埃遮日:能量越大、顆數越多,天色越暗越濁;十秒左右蓋上來,半分鐘後慢慢放晴
  #dim(dt) { const o = this.dusk; if (!o) return; o.t += dt; this.S.day.veil(o.k * sm(1.5, 12, o.t) * (1 - sm(34, 95, o.t))); if (o.t > 96) this.dusk = null; }
  // 天空:主隕石的衝擊波幾秒後衝到雲層,把雲推開一圈,之後慢慢合攏;雲底映著最亮的那團火。小顆的推不動
  #heaven(dt) {
    const v = this.S.camera.position, B = uBlast.value, G = uFlare.value, o = this.cloud; if (o) { o.t += dt; const t = o.t / o.w; B.set((o.x - v.x) / CLOUD, (o.z - v.z) / CLOUD, 0.10 + 1.9 * o.r * (1 - exp(-max(0, t - 0.45) * 0.42)), o.k * sm(0.35, 1.1, t) * exp(-max(0, o.t - 30) / 26)); if (o.t > 130) this.cloud = null; } else B.w = 0;
    let b = null; for (const q of this.burst.L) if (!b || q.I > b.I) b = q; const I = b ? b.I * fx.gain / (CLOUD * CLOUD) * 1.6 : 0; if (b) G.set((b.x - v.x) / CLOUD, (b.z - v.z) / CLOUD, I, 0.55 + 0.16 * b.s); else G.z *= exp(-dt * 4);
  }
  // 衝擊波掃到鏡頭的那一刻:猛推、狠晃
  #gusts() { const v = this.S.view.pos; for (const h of this.hits) { if (!h.ring || h.felt) continue; if (h.ring.R >= hypot(h.c.x - v.x, h.c.z - v.z)) { h.felt = true; const m = h.main; this.trauma = max(this.trauma, m ? 1 : 0.62 * h.k); this.punch = max(this.punch, m ? 1 : 0.35 * h.k); if (m) this.gustAt = this.T - this.HIT; } } }

  // ───── 撞擊 ─────
  #impact(h) {
    const S = this.S, { c, k, s, q, main } = h, y = c.y, wet = c.type === 'water', house = c.type === 'house', br = c.type === 'bridge', fort = c.type === 'gate' || c.type === 'wall', gd = fort ? S.ground.y(c.x, c.z) : y, A = h.A, v = S.view.pos, few = h.n <= 5, N = (n, f) => { n = Math.round(n); for (let i = 0; i < n; i++) f(i / n * TAU + R(TAU / n), i); }; h.done = true;
    if (main) { this.state = 'burst'; this.hit = true; this.slowT = 0; S.slow = SLOW(0); this.dark = 0.045 * s ** 0.6; this.flash = 1; this.trauma = 1; S.pipe.reset = 1; { const E = this.hits.reduce((a, o) => a + (o.k * s) ** 3, 0); this.dusk = { t: 0, k: clamp((Math.log10(E + 1) - 0.52) / 2.15, 0, 0.92) }; } if (s > 1.2) this.cloud = { x: c.x, z: c.z, t: 0, w: sqrt(s), r: s / 5.6, k: min(1, (s - 1.2) / 1.4) }; } else { if (few) { this.stopT = 0.06; S.slow = 0.22; } this.flash = max(this.flash, min(0.7, (few ? 0.40 : 0.07) * k * s ** 0.4)); this.trauma = max(this.trauma, min(1, 0.70 * k * s ** 0.3)); }
    // (隕石雨一秒好幾顆,不能每顆都讓整個畫面閃,只有主隕石整片炸白)
    // 衝擊波:塵牆、折射、草木搖晃、人群、道具都照同一條半徑走
    const yd = br ? y - 0.6 : max(gd, 0), dv = hypot(v.x - c.x, v.z - c.z); h.soil = fort ? [0.62, 0.51, 0.385] : house ? [0.57, 0.50, 0.42] : [0.63, 0.50, 0.355]; h.ring = this.surge.add({ x: c.x, y: yd, z: c.z, k, s, A, wet, color: h.soil }); fx.shocks.push({ x: c.x, y: y + 2, z: c.z, age: 0, k: 1.8 * k * sqrt(s), A }); h.gust = main ? realAt(waveT(A, dv), s ** 0.2) : waveT(A, dv) + 0.045;
    // 拆房子、道具飛散;砸中船就整艘碎開、人落水
    if (h.job?.next) { let r; do r = h.job.next(); while (!r.done); h.job = r.value; } if (h.job?.ready) { const W = this.#ships(c, q), J = h.job; h.stone = J.stone; h.wreck = W.length; for (const o of W) { o.wreck(); this.panic.overboard(o, c); } this.#seed(this.ruin.fire(h.job, (wet ? 0.8 : 1.2) * (0.6 + 0.4 * k) * sqrt(s), W), W.length ? 9 : wet ? 3 : main ? 11 : few ? 4 : 2); for (const u of J.hulks ?? []) if (u.on && W.includes(u.ship)) this.#adrift(u); }
    if (h.bite) this.#breach(h);
    h.job = null; { const M = this.c, g0 = max(0, S.ground.y(M.x, M.z)); this.plume?.place(M, g0, s); this.plume?.gust(c.x, y + 2, c.z, k, s); if (this.blaze) { this.blaze.place(M, g0, max(19 * s, this.far.spread + 14)); if (!fort) { const Q = (wet ? 5 : 8) * k ** 0.7 * s; this.blaze.purge((X, Y, Z) => hypot(X - c.x, (Y - y) * 0.7, Z - c.z) < Q, [c.x, y + 3, c.z, Q * 1.4]); } this.#spread(h, wet); } }
    if (!wet) this.ruin.gust(fort ? { ...c, y: gd } : c, A, 8 * k ** 0.7 * s, 27 * q, (0.6 + 0.4 * k) * s ** 0.35); this.burst.hit(h); if (wet) this.#wave(c.x, c.z, k * s);
    if (wet) { fx.burns.push({ x: c.x, y: 2, z: c.z, R: 9 * q, age: 0, heat: 0.2, cool: 20, type: 1, seed: R(50) }); } else { if (!fort) this.#crater(c, (house ? 4.4 : 5.4) * k ** 0.6 * s); fx.burns.push({ x: c.x, y: gd, z: c.z, R: (fort ? 7 : 11.5) * q, age: 0, heat: 1, cool: 75, type: 0, seed: R(50) }); if (fort) fx.burns.push({ x: c.x, y: y - 1.5, z: c.z, R: 6.2 * q, age: 0, heat: 1, cool: 80, type: 1, seed: R(50) }); if (house || br) fx.burns.push({ x: c.x, y: y + 2.5, z: c.z, R: 13.5 * q, age: 0, heat: 1, cool: 90, type: 1, seed: R(50) }); }
    // 起火:坑裡、坑緣、附近的屋頂;大坑只燒下風處與兩側的坑外,煙才不會蓋住坑
    if (!wet) { const z = sqrt(k * s); N((main ? (house || br ? 6 : 4) : few ? 2 : 1) * min(sqrt(s), 1.6), a => this.later.push([R(0.35, 1.3), () => { if (s > 1.8) a = LEE + S1() * 1.9; const r = (s > 1.8 ? R(6.4, 10) : R(2, 8)) * q, x = c.x + cos(a) * r, z2 = c.z + sin(a) * r; this.ignite(x, this.#floor(x, z2), z2, R(1.7, 3.1) * z, R(75, 120)); }])); if ((few || main) && s < 1.8) this.later.push([0.5, () => this.ignite(c.x, this.#floor(c.x, c.z), c.z, 3.2 * z, 110)]); } this.#roofs(c, (wet || !main ? 1 : 3) * sqrt(s) | 0, s); this.panic.blast(c, wet ? 0.7 * k : k, A, s); this.emit('hit', c, h);
  }
  // 火燒到附近的木料:先掃一遍哪裡還有木頭(炸飛的不算),再從坑邊點起
  #spread(h, wet) {
    const { c, s, q, main } = h, B = this.blaze, y = c.y, more = sqrt(s); if (!wet) B.zones.push({ x: c.x, z: c.z, r: 11 * s + 6.5 * q }); this.puffs.push({ x: c.x, y: y + 2, z: c.z, r: (wet ? 2.5 : 4.6) * q, t: 0, T: (wet ? 2.2 : 3.4) * more, heat: wet ? 3 : 7, soot: wet ? 0.5 : 8, white: wet ? 3.6 : 0 });
    this.later.push([0.3, () => B.scan(c, (wet ? 13 : 19) * s, () => { if (!wet) { B.spark(c.x, y + 1, c.z, 9.5 * q, (main ? 34 : 16) * more | 0); B.spark(c.x, y + 3.5, c.z, 8 * q, (main ? 16 : 6) * more | 0); } for (const [x, y2, z, r, n] of this.brands.splice(0)) { B.zones.push({ x, z, r: 6.5 }); B.spark(x, y2, z, r, n); } })]); }
  // 腳下:地面、橋面,或還剩下的城台
  #floor(x, z) { return max(this.S.life.nav.y(x, z), this.S.bastion.height(x, z)); }
  // 城台、城牆被炸開:換上有坑的樣子,城樓跟著垮,土石堆在坑底與牆腳
  #breach(h) {
    const S = this.S, B = S.bastion, { c, k, bite: b } = h, st = h.stone; if (!st) return; B.apply(st); const N = S.life.nav; this.#mound(b.x, b.z, b.r + 6.5, (B.isGate(b.x, b.z, 1) ? 1.5 : 1.7) * k, 0.55); this.craters.push({ x: b.x, z: b.z, r: b.r }); this.undo.push(N.block(b.x, b.z, b.r * 0.9));
    for (const o of this.fires) if (!o.at && hypot(o.x - b.x, o.z - b.z) < b.r * 1.6) o.y = min(o.y, this.#floor(o.x, o.z));
    if (h.keep) { this.#seed(this.keep.hit({ x: c.x, y: b.y + 0.6, z: c.z }, k), 7); this.panic.fling(a => a.y > 11 && B.isGate(a.x, a.z, 3), c); this.#bare(); }
    if (h.raze) this.later.push([0.75, () => { B.apply(h.raze); this.keep.hit({ x: c.x, y: 9, z: c.z }, 0.5, true); this.#bare(); for (const l of [-9, 0, 9]) this.#mound(WALL.gateX, WALL.gateZ - l, 15, 1.5, 0.8); this.undo.push(N.block(WALL.gateX, WALL.gateZ, 15)); for (const o of this.fires) if (!o.at && abs(o.x - WALL.gateX) < 16 && abs(o.z - WALL.gateZ) < 24) o.y = min(o.y, this.#floor(o.x, o.z)); this.trauma = max(this.trauma, 0.75); for (const l of [-10, 10]) this.surge.add({ x: WALL.gateX, y: S.ground.y(WALL.gateX, WALL.gateZ - l), z: WALL.gateZ - l, k: 0.42, color: [0.62, 0.52, 0.40] }); this.burst.puff(WALL.gateX, 5, WALL.gateZ, 13, 15); this.emit('crash', WALL.gateX, 6, WALL.gateZ, 1.4, true); }]);
  }
  // 土石堆:把地面墊高,凹凸不平。w 平頂佔幾成
  #mound(cx, cz, r, h, w) {
    const n = (x, z) => sin(x * 1.3 + z * 0.9 + cx) * sin(z * 1.7 - x * 0.5) * 0.5 + sin(x * 3.9 + 1) * sin(z * 4.3 + cz) * 0.32 + sin(x * 9.1) * sin(z * 8.3) * 0.18; this.undo.push(this.S.ground.dent(cx, cz, r, (x, z, y) => { const d = hypot(x - cx, z - cz) / r; if (d >= 1) return y; const k = sm(1, w * 0.5, d + n(x, z) * 0.10); return y + h * k * (0.72 + 0.50 * n(x, z)); }, (x, z, q) => { const d = hypot(x - cx, z - cz) / r, k = sm(1.0, 0.72, d + n(x, z) * 0.2); q[0] = mix(q[0], 150, k * 0.8); q[1] *= 1 - k; q[2] = mix(q[2], 20, k); q[3] *= 1 - k; }));
  }
  // 城樓垮下來:先嘎吱作響,砸到底才揚起塵土
  #fall(f) { this.emit('groan', f.x, f.y, f.z, f.big); if (f.big) this.later.push([0.35, () => { this.trauma = max(this.trauma, 0.35); }]); }
  #crash(x, y, z, n, f) { const k = min(1, n / 70); this.trauma = max(this.trauma, 0.25 + 0.5 * k); this.burst.puff(x, y, z, 3 + 4 * k, 2 + 5 * k | 0); if (f.big && !f.boom) { f.boom = true; this.surge.add({ x, y: this.S.ground.y(x, z), z, k: 0.40, color: [0.60, 0.51, 0.40] }); } if (!f.snd) { f.snd = true; this.emit('crash', x, y, z, k, f.big); } }
  // 鄰近的屋頂被火雨點著
  #roofs(c, n, s = 1) { const L = this.S.town.ridges.map(q => q[q.length >> 1]).map(p => [hypot(p.x - c.x, p.z - c.z), p]).filter(([d]) => d > 11 * s && d < (this.blaze ? 19 : 34) * s).sort((a, b) => a[0] - b[0]); for (let i = 0; i < n && L.length; i++) { const [, p] = L.splice(random() * min(5 * s, L.length) | 0, 1)[0]; if (this.blaze) { this.brands.push([p.x + S1() * 2, p.y - 0.8, p.z + S1(), 2.6, 7]); continue; } this.later.push([R(1.2, 5.5), () => { this.ignite(p.x + S1() * 2, p.y - 0.5, p.z + S1(), R(1.8, 2.8), R(70, 110)); fx.burns.push({ x: p.x, y: p.y - 0.5, z: p.z, R: 4.2, age: 0, heat: 1, cool: 80, type: 1, seed: R(50) }); }]); } }
  // 坑本身由 ruin.js 事先算好、撞擊時換上;這裡登記位置(行人、車船要避開)、路網與復原
  #crater(c, r) { const { ground, life } = this.S; this.craters.push({ x: c.x, z: c.z, r }); this.undo.push(() => ground.restore(), life.nav.block(c.x, c.z, c.type === 'bridge' ? 6 : r * 0.95)); }
  // 浪:推船、打岸
  #wave(x, z, k) { fx.waves.push({ x, z, k, age: 0 }); if (fx.waves.length > 6) fx.waves.shift(); this.emit('wave', x, z, k); }

  // ───── 帶火的碎片、火場 ─────
  // 斷成兩截的船:靠斷口的艙面燒起來,火跟著船身搖晃;斷口拍進水裡時濺一圈
  #adrift(u) {
    const H = u.ship.b.hull, v = V(); u.onSlap = (x, z, s) => { this.sk.burst('water', x, 0.1, z, { v: min(17, 6 + s * 3), r: 2.4, life: 3, ground: 0, low: 0.35 }); fx.waves.push({ x, z, k: 0.25, age: 0 }); if (fx.waves.length > 6) fx.waves.shift(); this.emit('slap', x, z, s); };
    u.ends.forEach((o, e) => { for (let i = 0; i < 3; i++) { const z = o.z1 + o.sg * R(0.6, 2.2) * (1 + i * 1.3), x = S1() * 0.55 * H.gx(z), y = H.gy(z) + R(0.1, 1.5); this.later.push([R(0.3, 1.6), () => { if (!u.ends[e]?.M) return; u.at(e, x, y, z, v); const f = this.ignite(v.x, v.y, v.z, R(1.3, 2.3), R(45, 80)); if (f) f.at = q => { if (!u.ends[e]?.M) return; u.at(e, x, y, z, v); q.x = v.x; q.y = v.y; q.z = v.z; }; }]); } });
  }
  // 挑幾塊大的當火把:飛行時拖著煙火,落地後繼續燒
  #seed(L, n) { const w = this.ruin.v; L = L.map(i => [i, hypot(w[i * 3], w[i * 3 + 1], w[i * 3 + 2]) * (0.6 + random())]).sort((a, b) => b[1] - a[1]).slice(0, n); for (const [i] of L) { const w3 = R(1.1, 1.5); for (let q = 0; q < 3; q++) w[i * 3 + q] *= w3; this.ruin.m[i * 4 + 1] = R(0.6, 1.15); const h = { at: (p, o) => { p[o] = this.ruin.p[i * 3]; p[o + 1] = this.ruin.p[i * 3 + 1] - 0.3; p[o + 2] = this.ruin.p[i * 3 + 2]; }, k: 1, a: 1, dead: false }; this.sp.add('flame', 0, 0, 0, { size: R(0.7, 1.2), life: 12, from: R(60), glow: 40, hook: h }); (this.torch ??= []).push({ i, h, z: R(0.30, 0.55), t: 0, a: 0, e: 0 }); } }
  #tails(dt) {
    const { p, v } = this.ruin; for (const o of this.torch ?? []) { const i = o.i * 3; o.t += dt; o.a += dt; const s = hypot(v[i], v[i + 1], v[i + 2]), q = min(1, s / 7); o.h.a = 1 - q; if (s > 1) { const f = 5 * dt * min(1, s / 10); v[i] += sin(o.t * 5.3 + o.i) * f; v[i + 1] += sin(o.t * 4.1 + o.i * 2.3) * f * 0.7; v[i + 2] += cos(o.t * 4.7 + o.i * 1.7) * f; } o.e += s * dt; for (let k = 0; o.e > o.z * 0.42 && k < 9; k++) { o.e -= o.z * 0.42; const u = o.e / (s + 0.01), z = o.z * R(0.7, 1.15) * exp(-o.t * 0.22); this.sp.add('blast', p[i] - v[i] * u, p[i + 1] - v[i + 1] * u, p[i + 2] - v[i + 2] * u, { size: z * R(0.8, 1.3), grow: z * R(1.7, 2.8), life: R(0.26, 0.55), from: R(9, 20), to: 52, glow: 84, color: [0.2, 0.17, 0.15], vx: v[i] * 0.12, vy: v[i + 1] * 0.12 + 0.4, vz: v[i + 2] * 0.12, lift: 1.5, spin: S1() * 3 }); } if (o.a > 0.045 && s > 2) { o.a = 0; const P = this.plume; this.sp.add('smoke', p[i], p[i + 1], p[i + 2], { size: 0.4, grow: P ? R(0.8, 1.4) : R(1.4, 2.4), life: P ? R(0.9, 1.6) : R(1.4, 2.6), from: 6, color: [0.22, 0.2, 0.18], alpha: P ? 0.36 : 0.5, delay: 0.12, lift: 0.5, wind: 0.5, spin: S1() }); } if ((s < 0.05 && o.t > 1) || o.t > 9 * sqrt(this.s)) { o.h.dead = o.done = true; if (p[i + 1] > this.#floor(p[i], p[i + 2]) + 3) continue; if (p[i + 1] > -0.5 && this.S.ground.y(p[i], p[i + 2]) > -0.1) this.ignite(p[i], p[i + 1] - 0.15, p[i + 2], R(0.8, 1.5), R(45, 90), true), this.blaze?.on && this.blaze.spark(p[i], p[i + 1] + 0.3, p[i + 2], 1.4, 2); else if (p[i + 1] > -0.5) this.ignite(p[i], 0.05, p[i + 2], R(0.7, 1.3), R(14, 30), true); } } if (this.torch?.length) this.torch = this.torch.filter(o => !o.done);
  }
  // 一處不靠木料的火:坑裡、地上、船上、漂著的木板。size 大約是火有幾公尺寬;at 讓它跟著東西走
  ignite(x, y, z, size, dur, lite = false) { const F = this.fires.filter(o => !o.wood); if (F.length > 30) { const o = F.reduce((a, b) => a.size < b.size ? a : b); if (o.size > size) return; o.t = o.dur; } const o = { x, y, z, size, dur, t: 0, f: 0, s: R(0.5), seed: R(100), lite, r: random(), n: size > 2.2 ? 3 : size > 1.35 ? 2 : 1 }; this.fires.push(o); this.emit('fire', o); return o; }
  #burning(dt) {
    const { sp, flames: F, plume: P, blaze: B } = this, cam = this.S.camera.position, n = this.fires.length, W = this.S.time * 0.4, lx = 0.86 * (0.13 + 0.05 * sin(W)), lz = -0.50 * (0.13 + 0.05 * sin(W)); P?.begin(); if (F) F.list.length = 0; if (B) { B.update(dt); this.#logs(dt); }
    const add = (x, y, z, s, k, r, id, h = 1) => F.list.push({ x, y: y - 0.12, z, w: s * 2.7, h: s * 4.1 * h, yaw: r * TAU, id, k: min(1, k * 1.6), lx, lz });
    for (const o of this.fires) {
      if (o.wood) { this.#glow(o); continue; } if (o.at) { o.at(o); if (o.y < 0.05) o.t = max(o.t, o.dur * 0.9); } o.t += dt; const k = o.k = sm(0, 2.2, o.t) * sm(o.dur, o.dur * 0.72, o.t); if (o.t >= o.dur) continue; const d = hypot(o.x - cam.x, o.z - cam.z), z = o.size * (0.35 + 0.65 * k), sim = P && P.has(o.x, o.y + 1, o.z);
      if (F) { if (k > 0.02) for (let i = 0; i < o.n; i++) { const a = o.r * TAU + i * 2.2, q = o.n > 1 ? z * 0.5 : 0; add(o.x + cos(a) * q, o.y, o.z + sin(a) * q, z * (o.n > 1 ? 0.78 : 1), k, o.r + i * 0.31, (o.r * 7 + i | 0) % (o.n > 1 ? 2 : 4)); } if (sim) P.source(o.x, o.y + z * 1.5, o.z, z * 0.95, 2.3 * k, 3.4 * k); }
      else { o.f -= dt; if (o.f <= 0 && k > 0.03) { o.f = R(0.22, 0.4) * (d > 90 ? 1.6 : 1); const w = z * 0.75; sp.add('flame', o.x + S1() * w, o.y - 0.1, o.z + S1() * w, { size: z * R(0.65, 1.25), life: R(1.1, 1.9), from: R(62), glow: 36, alpha: 0.95, rot: S1() * 0.25 }); } }
      if (!sim) { o.s -= dt; if (o.s <= 0) { o.s = (o.lite ? 0.9 : 0.42) * R(0.7, 1.3) * (n > 18 ? 1.5 : 1); const far = this.s > 1.5 || this.n > 5, g = far ? R(0.13, 0.22) : R(0.09, 0.17), q = far ? sqrt(max(1, z / 1.4)) : 1; sp.add('smoke', o.x + S1() * z * 0.4, o.y + z * 1.5, o.z + S1() * z * 0.4, { vx: S1() * 0.4, vy: (far ? R(3.0, 4.6) : R(1.6, 2.8)) * q, vz: S1() * 0.4, size: z * R(0.5, 0.8), grow: z * (far ? R(4.0, 6.5) : R(2.6, 4.2)), life: far ? R(10, 17) : R(6, 10), color: [g * 1.08, g, g * 0.95], alpha: (far ? 0.30 : P ? 0.42 : 0.62) * max(0.25, k), drag: far ? 0.12 : 0.25, lift: far ? 0.45 : 0.75, wind: far ? 1.1 : 0.62, spin: S1() * 0.25 }); } }
      this.#glow(o);
    } if (n) this.fires = this.fires.filter(o => o.t < o.dur);
    if (F && B) for (const p of B.P.values()) { const s = 0.40 + 0.25 * sqrt(p.w), k = min(1, p.w * 0.9), id = p.r < 0.28 ? 2 : p.r < 0.55 ? 1 : p.r < 0.85 ? 0 : 3; add(p.x, p.y - 0.15, p.z, s, k, p.r2, id, 0.9 + 0.35 * p.r); if (P?.has(p.x, p.y, p.z)) P.source(p.x, p.y + s * 1.6, p.z, s * 0.9, 1.7 * k, 2.6 * k); }
    // 剛炸開的那幾秒:一大團熱與黑煙往上衝,接成煙柱
    for (const o of this.puffs) { o.t += dt; const q = sm(o.T, 0, o.t) * sm(0, 0.35, o.t); P?.source(o.x, o.y + o.t * 2.2, o.z, o.r, o.heat * q, o.soot * q, o.white * q); } if (this.puffs.length) this.puffs = this.puffs.filter(o => o.t < o.T);
    if (P) { P.lights = this.fires.filter(o => (o.k ?? 0) > 0.05).map(o => ({ x: o.x, y: o.y + o.size, z: o.z, k: 105 * o.size * o.size * o.k, R: 9 + o.size * 8 })).sort((a, b) => b.k - a.k); P.update(dt); } if (F) { if (F.list.length > 120) { for (const f of F.list) f.i = f.w * f.h / (30 + (f.x - cam.x) ** 2 + (f.z - cam.z) ** 2); F.list.sort((a, b) => b.i - a.i); F.list.length = 120; } F.update(dt); }
  }
  // 城樓少了哪些木頭,那裡的火就熄
  #bare() { const B = this.blaze, K = this.keep; if (!B?.on || !K.live) return; const S0 = new Set(); for (const p of K.spots()) S0.add(B.at(...p)); B.purge((x, y, z, q) => y > 4 && this.S.bastion.isGate(x, z, 2) && !S0.has(q), [WALL.gateX, 13, WALL.gateZ, 17]); }
  #glow(o) { const k = o.k ?? 0, fl = 0.82 + 0.13 * sin(o.t * 11 + o.seed) + 0.11 * sin(o.t * 23.7 + o.seed * 3) + 0.06 * sin(o.t * 47), I = 150 * o.size * o.size * k * fl; if (I > 1) fx.lights.push({ x: o.x + 0.2 * sin(o.t * 9), y: o.y + o.size * 1.1, z: o.z + 0.2 * cos(o.t * 8), range: 9 + o.size * 9, r: I, g: I * 0.42, b: I * 0.11, size: 0.5 + o.size * 0.35 }); }
  // 沿木頭燒的火併成幾大處:給光、聲音、潛火隊與鏡頭用
  #logs(dt) {
    const M = this.wood; for (const o of M.values()) o.sum = o.sx = o.sy = o.sz = 0; for (const p of this.blaze.P.values()) { const id = floor(p.x / 5) * 4096 + floor(p.z / 5) + floor(p.y / 7) * 1e8; let o = M.get(id); if (!o) { M.set(id, o = { x: p.x, y: p.y, z: p.z, size: 0.5, dur: 1e9, t: 5, k: 0, seed: R(100), wood: true, sum: 0, sx: 0, sy: 0, sz: 0 }); this.fires.push(o); this.emit('fire', o); } o.sum += p.w; o.sx += p.x * p.w; o.sy += p.y * p.w; o.sz += p.z * p.w; }
    for (const [id, o] of M) { o.t += dt; const e = 1 - exp(-dt * 3); if (o.sum > 0.02) { o.x += (o.sx / o.sum - o.x) * e; o.y += (o.sy / o.sum - o.y) * e; o.z += (o.sz / o.sum - o.z) * e; } o.size += (clamp(0.42 * sqrt(o.sum), 0.5, 3.4) - o.size) * e; o.k += (min(1, o.sum * 0.5) - o.k) * e; if (o.sum <= 0.02 && o.k < 0.03) { o.dur = 0; M.delete(id); } }
  }
  // 燒透的屋架塌下來:一大蓬火星,火跟著落到地上
  topple(h) { if (this.S.bastion.isGate(h.s.x, h.s.z, 2)) { this.keep.fell(this.c); this.#bare(); return; } this.sags.push({ h, job: this.#sagging(h) }); }
  *#sagging(h) { const { s, c, q, g } = h, H = [s.w / 2 + 1.0, s.d / 2 + 1.0], job = yield* this.ruin.plan({ x: s.x, y: g, z: s.z }, hypot(H[0], H[1]) * 0.75, 0, [], null, (x, y, z) => { const dx = x - s.x, dz = z - s.z; if (abs(dx * c - dz * q) > H[0] || abs(dx * q + dz * c) > H[1] || y < g + 1.3) return 0; const k = sin(x * 12.9 + z * 78.2) * 43758.5; return y > g + 2.6 || k - floor(k) < 0.5 ? 2 : 0; }); return job; }
  #clatter(k, x, y, z, v, size) { if (k === 'water') { this.sk.burst('water', x, 0.05, z, { v: min(9, v * 0.6), r: 0.3, life: 1.4, n: 120, ground: 0, low: 0.4 }); } else if (size > 0.5 && v > 5) this.sp.add('dust', x, y - 0.15, z, { size: 0.5, grow: R(1.4, 2.4), life: R(0.9, 1.7), color: [0.5, 0.42, 0.33], alpha: 0.6, rot: S1() }); this.emit('clatter', k, x, y, z, v, size); }

  // ───── 復原 ─────
  // 像重新落筆:整個畫面退回墨線與絹色,再慢慢染回來
  restore() { if (this.busy || this.heal !== undefined || !this.dirty) return false; this.heal = 0; this.ink0 = this.S.pipe.u.ink.value; this.emit('heal'); return true; }
  get dirty() { return this.craters.length > 0 || this.ruin.undo.length > 0 || fx.burns.length > 0; }
  #healing(dt) { const u = this.S.pipe.u.ink, t = (this.heal += dt), k = t < 1 ? sm(0, 0.9, t) : 1 - sm(1.35, 3.4, t); u.value = max(this.ink0, k); if (t >= 1 && !this.swapped) { this.swapped = true; this.reset(); } if (t > 3.5) { u.value = this.ink0; this.heal = undefined; this.swapped = false; this.emit('healed'); } }
  reset() { this.ruin.restore(); for (const f of this.undo.reverse()) f(); this.undo = []; this.craters = []; this.S.life.director.dams = null; for (const f of this.fires) f.dead = true; this.fires = []; this.torch = []; this.puffs = []; this.sags = []; this.brands = []; this.wood.clear(); if (this.flames) { this.flames.list.length = 0; this.flames.o.visible = false; } this.plume?.clear(); this.blaze?.reset(); this.later = []; this.burst.clear(); this.cloud = this.dusk = null; this.S.day.veil(0); uBlast.value.w = uFlare.value.z = 0; this.S.comets?.clear(); for (const h of this.hits) h.met.stop(); this.hits = []; this.slowT = undefined; this.stopT = this.dark = 0; this.S.slow = 1; this.surge.clear(); this.S.bastion.restore(); this.siege = 0; this.razed = false; fx.bolt = null; fx.burns.length = fx.shocks.length = fx.waves.length = 0; fx.dust = 0; this.sp.clear(); this.sk.clear(); this.team.dismiss(); this.panic.reset(); for (const T of this.S.life.director.trains) if (T.held) { T.held = false; T.flee = undefined; T.moving = null; } this.S.pipe.reset = 2; this.emit('reset'); }
}
const _v = new THREE.Vector3();
const dotSun = (S, a) => { const d = S.frame.sunDir, l = hypot(d.x, d.z) || 1; return (sin(a) * d.x + cos(a) * d.z) / l; };
