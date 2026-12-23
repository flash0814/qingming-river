// 撞擊那一刻看得到的:火球、蕈狀雲、煙塵、土石、水柱、火星,以及火球照出來的光。破壞、起火、運鏡在 doom.js。
//   const b = new Burst(S, doom); b.hit(h); b.update(dt); b.clear();
// h 是 doom.js 的一顆:c 落點、s 尺寸(見 scale.js)、k 同場內的輕重、q = s√k 長度倍率、u 速度倍率、w 時間倍率、main、n、ring 它的塵牆
// 兩種畫法:小的(等級 1、2)用一顆顆貼圖粒子(sprites.js),近看最細;大的(等級 3 以上,以及隕石雨的主隕石)用連續的立體雲(mushroom.js),貼圖粒子只補往外噴的火舌與土柱。
import * as THREE from 'three/webgpu';
import { fx, waveR, WAVE_A } from './state.js';

const { sin, cos, min, max, exp, sqrt, PI, random } = Math, V = (x = 0, y = 0, z = 0) => new THREE.Vector3(x, y, z), clamp = (x, a, b) => max(a, min(b, x)), sm = (a, b, x) => { const t = clamp((x - a) / (b - a), 0, 1); return t * t * (3 - 2 * t); }, mix = (a, b, t) => a + (b - a) * t, R = (a = 1, b) => b === undefined ? random() * a : a + random() * (b - a), S1 = () => random() * 2 - 1, TAU = PI * 2, tone = (c, k) => [c[0] * k, c[1] * k, c[2] * k];
const BIG = 1.9;   // 尺寸超過這個就用立體雲(等級 2 是 1.68,等級 3 是 2.28)
const N = (n, f) => { n = Math.round(n); for (let i = 0; i < n; i++) f(i / n * TAU + R(TAU / n), i); };

export class Burst {
  constructor(S, doom) { this.S = S; this.doom = doom; this.L = []; }   // L:還在發光的火球
  hit(h) {
    const { S, doom } = this, { sp } = doom, { c, k, s, main } = h, y = c.y, wet = c.type === 'water', rain = h.n > 5, big = s > BIG || (rain && main && !wet);
    this.L.push({ t: 0, x: c.x, y: y + 3 * s, z: c.z, k: (wet ? 0.55 : 1) * k, s, w: h.w, ring: h.ring }); if (main && h.n > 1) { sp.blow(c.x, c.z, t => waveR(h.A, t)); doom.surge.cloud.blow(c.x, c.z, h.A); }   // 主隕石的衝擊波把前幾顆留下的黑煙掃開
    if (big) this.#huge(h, rain, wet); else if (wet) this.#splash(h, rain); else this.#blast(h, rain); this.#grit(h, rain, wet);
  }
  // 小的火球:白熱的核心一瞬間就熄,火團高速往外炸開再被空氣擋住,接著捲成蕈狀往上翻。隕石雨一秒好幾顆,煙只留一點,火光才看得清楚
  #blast(h, rain) {
    const { doom } = this, { sp } = doom, { c, k, s, q, u, w } = h, y = c.y, more = sqrt(s), yd = this.#yd(h), lean = rain ? 0.62 : 1, gone = rain ? 0.72 : 1;
    N(3 * more, () => sp.add('blast', c.x + S1() * s, y + 2.5 * s + S1() * s, c.z + S1() * s, { size: 5 * q, grow: 17 * q, life: 0.40 * w, from: 4, to: 22, glow: 300, spin: S1() / w }));
    N(20 * sqrt(k) * more * lean, a => { const e = R(0.05, 1.15), v = R(36, 78) * u; sp.add('blast', c.x + cos(a) * 1.5 * s, y + 1.2 * s, c.z + sin(a) * 1.5 * s, { vx: cos(a) * cos(e) * v, vy: sin(e) * v * 0.9, vz: sin(a) * cos(e) * v, size: R(2.6, 4.2) * q, grow: R(9, 13) * q, life: R(1.9, 3.1) * w * gone, from: 3, to: 56, glow: 100, color: [0.21, 0.175, 0.15], drag: 7 / w, lift: 5, spin: S1() * 0.7 / w }); });
    this.#cloud(h, lean, gone); if (rain) { N(3 * k * more, (a, i) => sp.add('smoke', c.x + cos(a) * R(4) * s, y + R(2, 7) * s, c.z + sin(a) * R(4) * s, { vx: cos(a) * R(2) * u, vy: R(6, 13) * u, vz: sin(a) * R(2) * u, size: R(3, 5) * q, grow: R(8, 12) * q, life: R(3.5, 5.5) * w, from: 8, color: tone([0.24, 0.212, 0.19], R(0.75, 1.4)), alpha: 0.6, drag: 0.5 / w, lift: 1.4, wind: 1.2, spin: S1() * 0.25 / w, delay: (1.2 + i * 0.12) * w })); return; }
    N((doom.plume ? 9 : 26) * k * more, (a, i) => sp.add('smoke', c.x + cos(a) * R(5) * s, y + R(1, 7) * s, c.z + sin(a) * R(5) * s, { vx: cos(a) * R(3) * u, vy: R(3, 11) * u, vz: sin(a) * R(3) * u, size: R(4, 7) * q, grow: R(12, 19) * q, life: R(9, 16) * w, from: 7, color: tone([0.24, 0.212, 0.19], R(0.75, 1.4)), alpha: 0.85, drag: 0.55 / w, lift: 1.0, wind: 0.75, spin: S1() * 0.25 / w, delay: (1.5 + i * 0.09) * w }));
    // 塵牆過後,坑邊留著一層薄塵慢慢散
    N(12 * k * more, a => { const r = R(5, 19) * q; sp.add('smoke', c.x + cos(a) * r, yd + R(1, 2.5) * s, c.z + sin(a) * r, { vx: cos(a) * R(1.5, 4) * u, vy: R(0.2, 0.8) * u, vz: sin(a) * R(1.5, 4) * u, size: R(8, 11) * q, grow: R(13, 18) * q, life: R(7, 11) * w, from: 14, color: h.soil.map(v => v * 0.82), alpha: 0.30, drag: 0.5 / w, lift: 0.1, wind: 0.5, spin: S1() * 0.12 / w, delay: R(0.5, 1.5) * w }); });
  }
  // 蕈狀雲(貼圖粒子版):一圈往外翻的火環,邊升邊翻,底下拖著一根煙柱
  #cloud(h, lean = 1, gone = 1) {
    const { sp } = this.doom, { c, k, s, q, u, w } = h, y = c.y, z = sqrt(k), more = s ** 0.35 * lean, n = Math.round((13 * z + 2) * more), rings = lean < 1 ? 2 : 3; for (let j = 0; j < rings; j++) for (let i = 0; i < n; i++) {
      const th = (i + R(0.8) + j * 0.33) / n * TAU, p0 = j / rings * TAU + S1() * 0.5, m = R(0.88, 1.14), hk = { k: 1, a: 1, dead: false, at: (o, a, t) => { t = max(0, t) / w; const g = 1 - exp(-t * 0.85), M = (1.6 + 7.2 * g) * q * m, b = (1.4 + 3.7 * g) * q, f = p0 - 3.4 * (1 - exp(-t * 0.55)), Y = y + (2.2 + 27 * k * m * (1 - exp(-t * 0.40)) * sm(0, 0.6, t + 0.25)) * s, d = 0.5 * t * t * 0.12 * s; o[a] = c.x + cos(th) * (M + b * cos(f)) + 0.9 * d; o[a + 1] = Y + b * sin(f) * 0.85; o[a + 2] = c.z + sin(th) * (M + b * cos(f)) - 0.5 * d; } };
      sp.add('blast', c.x, y, c.z, { size: 3.4 * q, grow: R(8.5, 12.5) * q, life: R(4.6, 6.6) * w * gone, from: 7, to: 62, glow: 88, color: tone([0.19, 0.162, 0.142], R(0.85, 1.25)), spin: S1() * 0.35 / w, hook: hk, delay: 0.02 });
    }
    const e = 6 * k * more; for (let i = 0; i < e; i++) { const m = R(0.9, 1.12), a = i / e * TAU, hk = { k: 1, a: 1, dead: false, at: (o, j, t) => { t = max(0, t) / w; const Y = y + (3 + 29.5 * k * m * (1 - exp(-t * 0.40)) * sm(0, 0.6, t + 0.25)) * s, d = 0.06 * t * t * s; o[j] = c.x + cos(a) * 2.4 * q + 0.9 * d; o[j + 1] = Y; o[j + 2] = c.z + sin(a) * 2.4 * q - 0.5 * d; } }; sp.add('blast', c.x, y, c.z, { size: 4 * q, grow: R(10, 13.5) * q, life: R(4.6, 6.2) * w * gone, from: 7, to: 62, glow: 88, color: tone([0.19, 0.162, 0.142], R(0.85, 1.25)), spin: S1() * 0.3 / w, hook: hk, delay: 0.03 }); }
    for (let i = 0; i < 9 * k * more; i++) sp.add(i & 1 ? 'smoke' : 'blast', c.x + S1() * 1.6 * q, y + 1, c.z + S1() * 1.6 * q, { vy: R(7, 19) * u, vx: S1() * u, vz: S1() * u, size: 3 * q, grow: R(6, 9) * q, life: R(5, 8) * w * gone, from: 6, to: 62, glow: i & 1 ? 0 : 70, color: tone([0.2, 0.17, 0.15], R(0.85, 1.3)), drag: 0.75 / w, lift: 1.6, wind: 0.3, spin: S1() * 0.4 / w, delay: (0.12 + i * 0.09) * w });
  }
  // 大的:立體的火球、蕈狀雲、塵裙、凝結雲(落水是水柱與水牆)交給 mushroom.js;這裡補一圈往外噴、被空氣擋住的火舌(正對鏡頭的不放,會擋在火球前面),之後坑裡的火柱接著冒煙
  #huge(h, rain, wet) {
    const { doom } = this, { sp } = doom, { c, k, s, u, w, main } = h, y = c.y, g = rain ? main ? 1.25 : 0.66 : 1, q = h.q * g, more = sqrt(s), lv = clamp((h.lv - 1) / 9, 0, 1); h.cloud = doom.surge.cloud.add({ x: c.x, y: this.#yd(h), z: c.z, q, w: w * sqrt(g), lv: rain && main ? max(lv, 0.35) : lv, soil: h.soil, wet, main, short: rain && !main }); if (wet) return this.#splash(h, rain, true);
    const cam = doom.S.camera.position, face = Math.atan2(cam.z - c.z, cam.x - c.x); N((rain && !main ? 6 : 13) * more ** 0.7, a => { if (cos(a - face) > 0.45) return; const e = R(0.05, 0.75), v = R(48, 92) * u * g; sp.add('blast', c.x + cos(a) * 3 * s, y + 1.4 * s, c.z + sin(a) * 3 * s, { vx: cos(a) * cos(e) * v, vy: sin(e) * v * 0.9, vz: sin(a) * cos(e) * v, size: R(1.2, 2.0) * q, grow: R(3.6, 6.0) * q, life: R(0.40, 0.75) * w, from: 3, to: 34, glow: 120, color: [0.21, 0.175, 0.15], drag: 6.5 / w, lift: 4, spin: S1() * 0.8 / w }); });
    if (main && doom.plume) { const big = s > 1.5; doom.plume.vent({ x: c.x, y: y + 1.5 * s, z: c.z, r: (big ? 1.3 : 2.6) * q, wait: 2.4 * w, T: (big ? 9 : 34) * w, heat: 3.6, soot: big ? 2.6 : 3.6 }); if (big) doom.plume.part(c.x, c.z, 5.6 * q, w); }
  }
  // 落水:中間的水柱,外圍一整圈水霧由衝擊波帶出去,接著是蒸氣
  #splash(h, rain, big = false) {
    const { doom } = this, { sp, sk } = doom, { c, k, s, q, u, w, main } = h, more = sqrt(s), lean = rain ? 0.6 : 1;
    if (!big) N(7 * k * more * lean, (a, i) => sp.add('spray', c.x + cos(a) * R(2.5) * s, 0, c.z + sin(a) * R(2.5) * s, { size: (9 + i * 1.2) * q, grow: (19 + i * 2.6) * q, life: R(4.4, 5.8) * w * (rain ? 0.7 : 1), color: [0.92, 0.93, 0.90], alpha: 1, drag: 1 / w, rot: S1() * 0.25 })); N((big ? 0 : 6) * k * more, a => sp.add('blast', c.x + cos(a) * 2 * s, 2 * s, c.z + sin(a) * 2 * s, { vx: cos(a) * 20 * u, vy: R(12, 30) * u, vz: sin(a) * 20 * u, size: 3 * q, grow: R(7, 10) * q, life: R(0.5, 1.0) * w, from: 5, to: 50, glow: 90, color: [0.62, 0.62, 0.62], drag: 5 / w, lift: 4 }));
    N((big ? 6 : doom.plume ? 14 : 30) * k * more * (rain ? 0.35 : 1), (a, i) => sp.add('smoke', c.x + cos(a) * R(7) * s, R(0.5, 4) * s, c.z + sin(a) * R(7) * s, { vx: cos(a) * R(3) * u, vy: R(1.5, 5) * u, vz: sin(a) * R(3) * u, size: R(4.5, 7.5) * q, grow: R(12, 18) * q, life: R(9, 15) * w * (rain ? 0.5 : 1), from: 12, color: [0.95, 0.95, 0.93], alpha: rain ? 0.36 : 0.5, drag: 0.5 / w, lift: 0.9, wind: 0.6, spin: S1() * 0.2 / w, delay: (0.9 + i * 0.22) * w })); for (const v of main ? [31, 24, 17] : [24, 16]) sk.burst('water', c.x, 0.2, c.z, { v: v * u, r: 3 * s, life: 6 * w, ground: 0, low: v > 28 ? 0.72 : 0.35, z: s }); sk.burst('water', c.x, 0.2, c.z, { v: 34 * u, r: 5 * s, life: 3.2 * w, ground: 0, low: 0.06, z: s });
  }
  // 砂石:砂緊貼地面跟著前緣掃出去;快的土石低角度射出;慢的成一圈斜斜噴起的土幕。火星最後
  #grit(h, rain, wet) {
    const { S, doom } = this, { sk } = doom, { c, k, s, q, u, w, main } = h, y = c.y, z = s, fort = c.type === 'gate' || c.type === 'wall', gd = fort ? S.ground.y(c.x, c.z) : y, yd = this.#yd(h), gy = wet ? -0.2 : gd, few = !rain || main, big = s > BIG;
    if (!wet) {
      for (let i = 0; i < (main ? 4 : few ? 2 : 1); i++) sk.burst('sand', c.x, yd, c.z, { v: h.A, life: R(0.75, 1.15) * w, ground: yd - 0.3, delay: i * 0.012, z }); sk.burst('dirt', c.x, y + 0.6 * s, c.z, { v: 62 * u, r: 2 * s, life: 4.5 * w, ground: gy, low: 0.03, high: 0.34, z }); if (main) sk.burst('dirt', c.x, y + 0.6 * s, c.z, { v: 44 * u, r: 2.5 * s, life: 5 * w, ground: gy, low: 0.05, high: 0.45, z }); if (few) sk.burst('dirt', c.x, y + 0.5 * s, c.z, { v: 32 * u, r: 2.5 * s, life: 5.5 * w, ground: gy, low: 0.60, high: 0.86, z });
      if (main && big) for (const [v, lo, hi] of [[54, 0.30, 0.62], [40, 0.66, 0.92], [70, 0.10, 0.40]]) sk.burst('dirt', c.x, y + 0.6 * s, c.z, { v: v * u, r: 3 * s, life: 5.5 * w, ground: gy, low: lo, high: hi, z }); }
    for (let i = 0; i < (main ? 3 : 1); i++) sk.burst('fire', c.x, y + 1.2 * s, c.z, { v: (92 - i * 22) * u, r: (2.5 + i * 2.2) * q, life: 6.5 * w, ground: gy, low: 0.02 + i * 0.1, dur: (0.05 + i * 0.45) * w, z }); if (main && big && !wet) for (let i = 0; i < 2; i++) sk.burst('fire', c.x, y + 4 * s, c.z, { v: (70 - i * 25) * u, r: 6 * q, life: 7 * w, ground: gy, low: 0.2, dur: (0.5 + i * 0.9) * w, z }); if (!wet) sk.burst('ember', c.x, y + 0.6, c.z, { r: 10 * q, life: 5.5, dur: rain && !main ? 28 : 95, n: (rain && !main ? 300 : 620) * k | 0 });
  }
  // 腳下的地:橋面往下一點,城台上的算到牆腳
  #yd(h) { const { c } = h; return c.type === 'bridge' ? c.y - 0.6 : max(c.type === 'gate' || c.type === 'wall' ? this.S.ground.y(c.x, c.z) : c.y, 0); }
  // 垮塌、滾落揚起的塵土
  puff(x, y, z, r, n) { for (let i = 0; i < n; i++) { const a = R(TAU), d = sqrt(random()) * r; this.doom.sp.add('smoke', x + cos(a) * d, y + R(0.3, 2.2), z + sin(a) * d, { vx: cos(a) * R(1.5, 5), vy: R(0.6, 2.8), vz: sin(a) * R(1.5, 5), size: R(2, 3.4), grow: R(6, 11), life: R(3.2, 6.5), from: 8, color: tone([0.60, 0.51, 0.40], R(0.8, 1.15)), alpha: 0.5, drag: 0.8, lift: 0.25, wind: 0.5, spin: S1() * 0.25, delay: R(0.35) }); } }

  // 火球的光:最亮的那一團用有影子的強光,其餘各自照亮附近
  update(dt) {
    if (!this.L.length) return; const { S, doom } = this, cam = S.camera.position; let top = null; for (const b of this.L) { b.t += dt / max(0.3, S.slow); const t = b.t / b.w; b.Y = b.y + 14 * b.k * b.s * (1 - exp(-t * 0.7)); b.I = b.ring && doom.dark > 0 && b.k >= 1 ? 0 : b.k * b.s * b.s * 7.6e4 * (min(1, t / 0.03) * exp(-t * 2.3) + 0.12 * exp(-t * 0.65) * (0.8 + 0.2 * sin(t * 23) * sin(t * 37))); if (b.ring) b.ring.fire = b.I * 0.55; if (t < 7 && (!top || b.I > top.I)) top = b; } this.L = this.L.filter(b => b.t < 7 * b.w); if (!top) return;
    for (const b of this.L) { const t = b.t / b.w, h = b === top ? 0.3 : 0.75, g = mix(0.80, 0.42, sm(0, 0.8, t)), l = mix(0.62, 0.13, sm(0, 0.8, t)); fx.lights.push({ x: b.x, y: b.Y, z: b.z, range: 95 * b.s, r: b.I * h, g: b.I * g * h, b: b.I * l * h, size: 6 * b.s }); if (b !== top || (fx.bolt && b.I / (500 * b.s * b.s) < doom.hits.reduce((m, q) => q.met.live ? max(m, q.met.E) : m, 0))) continue; const sh = t < 2.6; fx.bolt = { x: b.x, y: b.Y, z: b.z, r: b.I, g: b.I * g, b: b.I * l, size: 16 * b.s, shadow: sh }; if (sh) doom.shadow.aim(V(b.x, b.Y, b.z), V(mix(b.x, cam.x, 0.55), max(0, b.y - 3 * b.s), mix(b.z, cam.z, 0.55)), 60 * b.s, 128); }
  }
  get peak() { const c = this.doom.surge.cloud?.top; return c && !c.wet ? (c.V[6] + c.V[5]) * c.q : 0; }   // 蕈狀雲頂現在離地多高(公尺),給運鏡抬頭用;沒有就是 0
  clear() { this.L = []; }
}
