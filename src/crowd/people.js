// 人:三副骨架(男、女、孩童)、服色、身分。Folk 是一個人的把手。
import { loadSkin, SkinnedCrowd } from './skin.js';
import { rng } from '../world/layout.js';

// 天然染料的顏色(線性 RGB)
export const DYE = {
  hemp: [0.46, 0.41, 0.32], hemp2: [0.36, 0.32, 0.25], straw: [0.42, 0.34, 0.20], white: [0.58, 0.55, 0.48], brown: [0.19, 0.13, 0.085], tan: [0.29, 0.21, 0.13], ochre: [0.36, 0.25, 0.12], russet: [0.24, 0.115, 0.07], grey: [0.23, 0.22, 0.20], ash: [0.155, 0.15, 0.145], ink: [0.042, 0.040, 0.040],
  indigo: [0.050, 0.070, 0.110], blue: [0.105, 0.155, 0.225], sky: [0.23, 0.30, 0.36], olive: [0.155, 0.165, 0.090], pine: [0.070, 0.110, 0.080], plum: [0.20, 0.085, 0.095], pink: [0.46, 0.27, 0.24], jade: [0.26, 0.34, 0.25], gold: [0.44, 0.33, 0.14], red: [0.36, 0.075, 0.045], purple: [0.13, 0.075, 0.15],
};
const D = DYE, WORK = [D.hemp, D.hemp, D.hemp2, D.hemp2, D.straw, D.tan, D.brown, D.grey, D.ash, D.blue, D.indigo, D.olive, D.ochre], TOWN = [D.brown, D.tan, D.grey, D.ash, D.indigo, D.blue, D.olive, D.ochre, D.hemp, D.russet, D.pine, D.sky], LOW = [D.hemp, D.hemp2, D.white, D.grey, D.ash, D.brown], CAP = [D.ink, D.ink, D.ash, D.indigo, D.brown], EDGE = [D.ink, D.indigo, D.brown, D.white, D.ash], LADY = [D.pink, D.jade, D.gold, D.sky, D.white, D.plum, D.hemp, D.russet, D.olive], SKIRT = [D.white, D.hemp, D.plum, D.jade, D.blue, D.tan, D.sky];
const SKIN = { fair: [0.545, 0.375, 0.270], mid: [0.470, 0.300, 0.200], tan: [0.385, 0.225, 0.140], dark: [0.300, 0.165, 0.100] };

// 身分 → 可用的變體(重複代表較常見)與膚色
export const KIND = {
  porter: { m: 'male', v: ['porter', 'porter', 'laborer', 'boatman'], c: WORK, s: ['tan', 'dark', 'tan'] },
  boatman: { m: 'male', v: ['boatman', 'boatman', 'laborer', 'porter'], c: WORK, s: ['tan', 'dark'] },
  farmer: { m: 'male', v: ['farmer', 'farmer', 'laborer', 'traveler'], c: WORK, s: ['tan', 'dark'] },
  townsman: { m: 'male', v: ['townsman', 'townsman', 'townsman', 'merchant', 'porter', 'elder', 'traveler', 'scholar', 'clerk'], c: TOWN, s: ['mid', 'mid', 'tan', 'fair'] },
  keeper: { m: 'male', v: ['townsman', 'porter', 'merchant', 'townsman'], c: TOWN, s: ['mid', 'mid', 'tan'] },
  gentry: { m: 'male', v: ['scholar', 'merchant', 'clerk', 'scholar'], c: [D.white, D.hemp, D.ash, D.indigo, D.brown, D.sky, D.purple, D.pine], s: ['fair', 'mid'] },
  official: { m: 'male', v: ['clerk'], c: [D.pine, D.indigo, D.purple, D.red], s: ['fair', 'mid'] }, guard: { m: 'male', v: ['guard'], c: [D.russet, D.brown, D.ash], s: ['tan', 'mid'] }, monk: { m: 'male', v: ['monk'], c: [D.ochre, D.brown, D.ash], s: ['mid'] }, elder: { m: 'male', v: ['elder'], c: TOWN, s: ['mid', 'tan'] }, traveler: { m: 'male', v: ['traveler'], c: TOWN, s: ['tan', 'mid'] },
  woman: { m: 'female', v: ['maid', 'matron', 'maid', 'lady'], c: LADY, s: ['fair', 'fair', 'mid'] }, lady: { m: 'female', v: ['lady'], c: LADY, s: ['fair'] }, rider: { m: 'female', v: ['rider'], c: LADY, s: ['fair'] }, child: { m: 'child', v: ['boy', 'boy', 'girl'], c: [D.red, D.gold, D.jade, D.hemp, D.blue, D.pink, D.ochre], s: ['fair', 'mid'] },
};
const pick = (r, a) => a[Math.floor(r() * a.length)], jit = (r, c, k = 0.12) => { const v = 1 + (r() - 0.5) * 2 * k; return c.map((x, i) => x * v * (1 + (r() - 0.5) * 0.06)); };

export class People {
  constructor(S) { this.S = S; this.list = []; this.r = rng(2024); }
  async load(cap = { male: 2400, female: 380, child: 130 }) {
    this.crowd = {}; const { renderer, scene, casters } = this.S; await Promise.all(Object.keys(cap).map(async m => { this.crowd[m] = new SkinnedCrowd({ renderer, scene, casters, model: await loadSkin('./assets/people/' + m), capacity: cap[m], lodFar: [9, 30, 85, 330], shadowFar: 110 }); })); return this;
  }
  // kind 見 KIND;opt.variant、opt.top 可指定。回傳 Folk
  add(kind, x, y, z, yaw = 0, opt = {}) {
    const K = KIND[kind], r = this.r, c = this.crowd[K.m]; if (c.n >= c.capacity) return null; const v = opt.variant ?? pick(r, K.v), robe = ['merchant', 'clerk', 'scholar', 'elder', 'monk'].includes(v), top = jit(r, opt.top ?? pick(r, K.c)), skin = jit(r, SKIN[pick(r, K.s)], 0.08), female = K.m === 'female';
    const colors = { 0: skin, 1: top, 2: jit(r, opt.bottom ?? pick(r, female ? SKIRT : LOW)), 3: female ? (v === 'lady' ? jit(r, pick(r, LADY)) : jit(r, pick(r, [D.ink, D.white, D.brown, D.indigo]))) : (['townsman', 'merchant', 'clerk', 'scholar'].includes(v) ? jit(r, pick(r, [D.ink, D.ink, D.ink, D.ash])) : jit(r, pick(r, CAP))), 4: v === 'elder' ? [0.42, 0.40, 0.37] : v === 'matron' || r() < 0.08 ? [0.10, 0.095, 0.09] : [0.020, 0.017, 0.015], 5: robe || v === 'guard' ? [0.05, 0.045, 0.04] : jit(r, [0.12, 0.09, 0.055]), 6: jit(r, opt.belt ?? pick(r, [D.straw, D.brown, D.ink, D.hemp, D.russet])), 7: jit(r, D.white, 0.06) };
    if (v === 'porter' || v === 'boatman' || v === 'elder' || v === 'matron') colors[3] = jit(r, pick(r, [D.ink, D.ash, D.indigo, D.hemp, D.brown, D.blue])); if (v === 'traveler' || v === 'farmer' || v === 'guard') { colors[3] = jit(r, pick(r, EDGE)); colors[6] = jit(r, [0.40, 0.31, 0.16]); }
    const s = (K.m === 'child' ? 0.86 + r() * 0.28 : 0.945 + r() * 0.10) * (opt.scale ?? 1), i = c.spawn({ variant: v, x, y, z, yaw, scale: s, colors }); const f = new Folk(this, c, i, kind, v, s); f.set(x, y, z, yaw); this.list.push(f); return f;
  }
  update(dt, camera) { for (const m in this.crowd) this.crowd[m].update(dt, camera); }
  get count() { return this.list.length; }
}

export class Folk {
  constructor(P, c, i, kind, variant, s) { this.P = P; this.c = c; this.i = i; this.kind = kind; this.variant = variant; this.s = s; this.x = this.y = this.z = this.yaw = 0; this.clip = null; this.held = []; }
  has(n) { return n in this.c.model.clips; }
  // panic:災難時由 fx/panic.js 接管(1 位置與動作、2 只有動作),原本的編排照跑但不生效;接管的一方用 act()、put()
  play(clip, o) { return this.panic ? this : this.act(clip, o); }
  act(clip, o) { if (!this.has(clip)) clip = this.has('stand') ? 'stand' : Object.keys(this.c.model.clips)[0]; this.clip = clip; this.c.play(this.i, clip, { phase: Math.random(), ...o }); return this; }
  info(clip = this.clip) { return this.c.model.clips[clip]; }
  // 以 v(公尺/秒)前進時的播放倍率
  walk(clip, v, o) { const k = this.info(this.has(clip) ? clip : 'walk'); return this.play(clip, { rate: v / Math.max(0.2, k.speed * this.s), ...o }); }
  set(x, y, z, yaw, pitch = 0, roll = 0) { return this.panic === 1 ? this : this.put(x, y, z, yaw, pitch, roll); }
  put(x, y, z, yaw, pitch = 0, roll = 0) { this.x = x; this.y = y; this.z = z; this.yaw = yaw; this.c.move(this.i, x, y, z, yaw, pitch, roll); return this; }
  hide(h = true) { this.c.items[this.i].hide = h; return this; }
  hold(name, bone, offset, tint = 1) { this.held.push(this.c.attach(name, this.i, bone, offset, tint)); return this; }
  drop(on) { for (const h of this.held) this.c.show(h, on); return this; }
}
