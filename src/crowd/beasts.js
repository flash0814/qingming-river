// 牲畜:依種類載入骨架與毛色,給編排用的把手。
import { loadSkin } from './skin.js';
import { AnimalCrowd, pickCoat } from './animals.js';
import { rng } from '../world/layout.js';

const CAP = { donkey: 60, horse: 20, ox: 24, camel: 12, pig: 16, dog: 16, sheep: 18, hen: 32, rooster: 6, goose: 20 }, BODY = { donkey: 0.36, horse: 0.50, ox: 0.50, camel: 0.62, pig: 0.32, dog: 0.17, sheep: 0.23 };

export class Beasts {
  constructor(S) { this.S = S; this.herd = {}; this.list = []; this.r = rng(909); }
  async load(kinds) { await Promise.all(kinds.map(async k => { try { const m = await loadSkin('./assets/animals/' + k); this.herd[k] = new AnimalCrowd(this.S, m, { capacity: CAP[k] ?? 16 }); } catch (e) { console.log('缺牲畜', k, e.message); } })); return this; }
  has(k) { return !!this.herd[k]; }
  // coat 指定毛色名(見 animals.js 的 COATS),不給就隨機
  add(kind, { variant = null, x = 0, y = 0, z = 0, yaw = 0, scale = null, coat = null } = {}) {
    const c = this.herd[kind]; if (!c || c.n >= c.capacity) return null; const r = this.r, V = Object.keys(c.model.variants), v = variant && V.includes(variant) ? variant : V.includes('bare') ? 'bare' : V[0], p = pickCoat(kind, r, { variant: v, name: coat }), s = scale ?? 0.94 + r() * 0.12, i = c.spawn({ variant: v, x, y, z, yaw, scale: s, colors: p, pattern: p.pattern }), b = new Beast(this, c, i, kind, v, s); b.play('stand'); this.list.push(b); return b;
  }
  update(dt, cam) { for (const k in this.herd) this.herd[k].update(dt, cam); }
}

export class Beast {
  constructor(B, c, i, kind, variant, s) { Object.assign(this, { B, c, i, kind, variant, s }); this.x = this.y = this.z = this.yaw = 0; this.half = BODY[kind] ?? 0.2; this.r0 = B.r; }
  has(n) { return n in this.c.model.clips; }
  play(n, o) { if (!this.has(n)) n = this.has('stand') ? 'stand' : Object.keys(this.c.model.clips)[0]; this.clip = n; this.c.play(this.i, n, { phase: this.r0(), ...o }); return this; }
  // 以 v 公尺/秒走;快到一定程度換成小跑、奔跑
  walk(v, o) { const C = this.c.model.clips, n = ['walk', 'trot', 'gallop', 'run'].filter(k => C[k]).sort((a, b) => Math.abs(Math.log(C[a].speed * this.s / v)) - Math.abs(Math.log(C[b].speed * this.s / v)))[0] ?? 'walk'; return this.play(n, { rate: v / Math.max(0.1, C[n].speed * this.s), ...o }); }
  set(x, y, z, yaw, pitch = 0) { this.x = x; this.y = y; this.z = z; this.yaw = yaw; this.c.move(this.i, x, y, z, yaw, pitch); return this; }
  // 拉車:有專門的步伐就用
  pull(v, o) { const c = this.c.model.clips.pull; return c ? this.play('pull', { rate: v / (c.speed * this.s), ...o }) : this.walk(v, o); }
  // 站在地形上:前後腳各取一點算俯仰
  stand(nav, x, z, yaw) { const h = this.half * this.s, sx = Math.sin(yaw), cz = Math.cos(yaw), a = nav.y(x + sx * h, z + cz * h), b = nav.y(x - sx * h, z - cz * h); return this.set(x, (a + b) / 2, z, yaw, -Math.atan2(a - b, 2 * h)); }
  // 身上的一點(seat、lead、rear…),跟著步伐起伏。回傳 { p, yaw, pitch, roll }
  at(what, out) { return this.c.at(this.i, what, out); }
  get meta() { return this.c.model.meta; }
  hide(h = true) { this.c.items[this.i].hide = h; return this; }
}
