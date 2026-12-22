// 路上的行人:沿路線走、彼此讓路、繞過攤位、偶爾停下來看看聊聊;還有各處定點的人(喝茶、看攤、倚欄)。
import { rng } from '../world/layout.js';

const NONE = [], pick = (r, a) => a[Math.floor(r() * a.length)];
// 身分 → 走路動作 [名稱, 自然速度, 權重];停步時的動作
const GAIT = {
  townsman: [['walk', 1.0, 3], ['walk2', 1.05, 3], ['walk3', 1.15, 2], ['stroll', 0.8, 1], ['walk_fold', 0.75, 1], ['walk_fan', 0.9, 0.6], ['walk_umbrella', 0.95, 0.25]], porter: [['walk2', 1.1, 2], ['walk3', 1.2, 2], ['brisk', 1.5, 1]], farmer: [['walk', 0.95, 2], ['walk2', 1.05, 2]], gentry: [['stroll', 0.75, 3], ['walk_fold', 0.7, 2], ['heavy', 0.6, 1], ['walk_fan', 0.85, 1]], elder: [['walk_staff', 0.7, 3], ['old', 0.55, 1]], woman: [['walk', 0.9, 2], ['walk2', 0.9, 2], ['walk_fold', 0.75, 2], ['walk_umbrella', 0.8, 0.6]], child: [['walk', 1.0, 1], ['run', 2.2, 1]], monk: [['walk_fold', 0.8, 1], ['walk', 0.9, 1]], guard: [['walk4', 1.2, 1]], official: [['walk4', 1.1, 1], ['stroll', 0.8, 1]], traveler: [['walk', 1.0, 1], ['walk_staff', 0.95, 1], ['walk3', 1.15, 1]], keeper: [['walk', 1, 1]], boatman: [['walk2', 1.1, 1]], lady: [['walk_fold', 0.7, 1], ['walk', 0.8, 1]],
};
const PAUSE = { default: ['stand', 'stand2', 'stand_fold', 'talk', 'talk2'], porter: ['stand', 'stand2', 'squat'], gentry: ['stand_behind', 'stand_fan', 'stand_fold', 'talk'], elder: ['stand_staff', 'talk2'], woman: ['stand', 'stand_fold', 'talk', 'talk2'], child: ['stand', 'wave', 'point'], monk: ['stand_fold'] };
const PROP = { walk_staff: ['cane'], walk_fan: ['fanFold', 'fanRound'], walk_umbrella: ['umbrellaOpen'] }, HALT = { walk_staff: 'stand_staff', walk_fan: 'stand_fan', pole: 'stand_pole', lead: 'stand_lead' };
const wpick = (r, L) => { let s = 0; for (const x of L) s += x[2]; s *= r(); for (const x of L) if ((s -= x[2]) <= 0) return x; return L[0]; };

export class Walkers {
  constructor(S, people, nav, routes) { Object.assign(this, { S, people, nav, routes }); this.r = rng(77); this.w = []; this.fixed = []; this.hash = new Map(); this.obst = []; this.lastHour = -1; }

  // 一般行人。range:[s0, s1] 只在這段來回;load:搬東西的動作與掛件
  add({ route, s, dir = 1, kind = 'townsman', lat = null, range = null, load = null, speed = null, lead = null, off = null, opt = {}, through = false, hold = null }) {
    const r = this.r, R = this.routes[route], p = R.at(s), W = Math.max(0.4, p.w / 2 - 0.55), L = lat ?? (dir > 0 ? 1 : -1) * (0.15 + 0.85 * r()) * W * (r() < 0.85 ? 1 : -1), f = this.people.add(kind, 0, 0, 0, 0, opt); if (!f) return null;
    const g = load ? [load.clip, load.speed ?? 1.05] : wpick(r, GAIT[kind] ?? GAIT.townsman), v = (speed ?? g[1]) * (0.88 + r() * 0.24); const o = { f, R, s, dir, lat: L, want: L, v, gait: g[0], range, state: 'go', t: r() * 30 + 8, lead, off, load, through, cur: v, kind, yaw: 0, first: true, need: r() }; if (load?.hold) load.hold(f, r); else if (this.carry && PROP[g[0]]) { const q = pick(r, PROP[g[0]]); if (q) this.carry.give(f, q); } if (hold) this.carry?.give(f, hold); f.walk(g[0], v, { fade: 0 }); this.w.push(o); this.#place(o, 0); return o;
  }
  #place(o, dt) {
    const p = o.R.at(o.s, this._p ??= {}), W = Math.max(0.35, p.w / 2 - 0.4), d = o.dir, nx = -p.tz, nz = p.tx; o.want = Math.max(-W, Math.min(W, o.want)); let x = p.x + nx * o.lat, z = p.z + nz * o.lat;
    // 前方一步有障礙就往空的一側挪
    if (dt >= 0) { const ax = x + p.tx * d * 0.9, az = z + p.tz * d * 0.9, c = this.nav.clear(ax, az); let push = 0; if (c < 0.62) { const a = this.nav.clear(ax + nx * 0.6, az + nz * 0.6), b = this.nav.clear(ax - nx * 0.6, az - nz * 0.6); push = (a > b ? 1 : -1) * (0.62 - c) * 4.5; o.want += push * Math.max(dt, 0.02) * 1.4; } o.lat += (o.want - o.lat) * Math.min(1, dt * 0.9) + push * dt; }
    const y = this.nav.y(x, z), hx = p.tx * d * o.cur + nx * (o.want - o.lat) * 0.5, hz = p.tz * d * o.cur + nz * (o.want - o.lat) * 0.5, yaw = o.cur > 0.05 ? Math.atan2(hx, hz) : o.yaw; if (o.first) { o.yaw = yaw; o.first = false; } else { let e = Math.atan2(Math.sin(yaw - o.yaw), Math.cos(yaw - o.yaw)); o.yaw += e * Math.min(1, dt * (o.state === 'go' ? 4 : 1.6)); } o.x = x; o.z = z; o.f.set(x, o.y = o.y === undefined ? y : o.y + (y - o.y) * Math.min(1, dt * 12 + 0.05), z, o.yaw);
  }

  #inStall(x, z, m = 0.45) { for (const s of this.S.town.solids) { if (s.w > 4 || Math.abs(s.x - x) > 4 || Math.abs(s.z - z) > 4) continue; const c = Math.cos(s.ry), q = Math.sin(s.ry), dx = x - s.x, dz = z - s.z; if (Math.abs(dx * c - dz * q) < s.w / 2 + m && Math.abs(dx * q + dz * c) < s.d / 2 + m) return true; } return false; }
  // 定點的人。spots 來自房屋與攤位
  station(spots, prob = () => 0.8) {
    const r = this.r; for (const t of spots) {
      const k = t.kind; if (r() > prob(t)) continue; if (k.startsWith('rail') && this.#inStall(t.x, t.z)) continue; let kind = t.monk ? 'monk' : t.guard ? 'guard' : pick(r, ['townsman', 'townsman', 'porter', 'townsman', 'gentry', 'woman']), clip, opt = {};
      if (['sit', 'eat', 'drink'].includes(k)) { if (k !== 'sit' && r() < 0.25) kind = 'porter'; clip = pick(r, k === 'drink' ? ['drink', 'sit_talk', 'drink', 'sit_think'] : k === 'eat' ? ['sit_talk', 'drink', 'sit_talk'] : ['sit', 'sit_talk', 'sit_think', 'sit_fold', 'drink']); if (kind === 'woman') clip = 'sit'; }
      else if (k === 'keeper') { kind = r() < 0.18 ? 'woman' : 'keeper'; clip = pick(r, ['stand', 'talk', 'point', 'stand_fold', 'knead', 'stand2']); } else if (k === 'buyer') { kind = pick(r, ['townsman', 'woman', 'porter', 'gentry', 'elder']); clip = pick(r, ['look', 'talk', 'talk2', 'stand', 'stand_behind']); }
      else if (k === 'work') { kind = 'porter'; clip = { hammer: 'hammer', smith: 'hammer', saw: 'saw', chop: 'chop', cut: 'cut', knead: 'knead', wash: 'knead', sweep: 'sweep', write: 'write', coil: 'coil', cook: 'knead', plane: 'knead', draw: 'rope', carve: 'cut' }[t.job] ?? 'knead'; } else if (k === 'rail' || k === 'rail_point') { clip = k; if (r() < 0.12) kind = 'child'; } else if (k === 'look') clip = pick(r, ['look', 'stand', 'point']); else clip = k;
      const CR = { wheel: 'hammer', butcher: 'cut', chop: 'chop', cook: 'knead', plane: 'saw', draw: 'rope', bowdraw: 'stand_fan', wine: 'knead', herbs: 'knead', paper: 'write', tea: 'knead', buns: 'knead', greet: 'talk2' }; if (t.craft && CR[t.craft] && (k === 'work' || r() < 0.7)) clip = CR[t.craft]; if (t.craft === 'porter' || t.craft === 'waterCarrier') { kind = 'porter'; clip = pick(r, ['stand', 'look', 'squat', 'talk']); } if (t.act === 'overseer' || t.act === 'doctor' || t.act === 'fortune') { kind = t.act === 'overseer' ? 'townsman' : 'gentry'; clip = 'sit_talk'; } if (t.squat) clip = 'squat';
      const P = this.people, f = P.add(kind, t.x, t.y, t.z, t.ry + (r() - 0.5) * (k === 'sit' || k === 'eat' ? 0.25 : 0.4), opt); if (!f) continue; if (kind === 'child' && clip.startsWith('rail')) { clip = 'point'; }
      f.play(clip, { rate: 0.85 + r() * 0.3, fade: 0 }); const seat = f.info().seat; f.set(t.x, seat !== undefined && t.h !== undefined ? t.y + t.h - seat * f.s : t.y, t.z, f.yaw); this.fixed.push({ f, need: r(), t, job: t.craft, alt: !(k === 'work' || t.squat) && ['stand', 'look', 'talk', 'talk2', 'sit', 'sit_talk', 'drink', 'rail', 'rail_point', 'stand_fold', 'point'].includes(clip), clip, next: 6 + r() * 40, seat });
    }
  }

  update(dt, time, hour) {
    const r = this.r, H = this.hash; H.clear(); const key = (x, z) => ((x + 400) / 1.6 | 0) * 4096 + ((z + 300) / 1.6 | 0); for (const o of this.w) if (!o.gone) { const k = key(o.x, o.z), a = H.get(k); if (a) a.push(o); else H.set(k, [o]); }
    if (Math.abs(hour - this.lastHour) > 0.05) { this.lastHour = hour; const q = this.presence(hour); for (const o of this.w) { const g = o.need > q.street; if (g !== !!o.gone) { o.gone = g; o.f.hide(g); } } for (const o of this.fixed) { const g = o.need > (o.t.kind === 'sit' || o.t.kind === 'drink' || o.t.kind === 'eat' ? q.inn : q.street); if (g !== !!o.gone) { o.gone = g; o.f.hide(g); } } }
    for (const o of this.w) {
      if (o.gone) continue;
      if (o.lead) { const l = o.lead; o.s = l.s - l.dir * o.off[0]; o.want = l.lat + o.off[1]; o.cur = l.cur; if (l.state !== o.state) { o.state = l.state; if (o.state === 'go') o.f.walk(o.gait, o.v); else o.f.play(HALT[o.gait] ?? pick(r, ['talk', 'talk2', 'stand_fold', 'stand2'])); } if (o.state === 'stop') { let e = Math.atan2(l.x - o.x, l.z - o.z) - o.yaw; e = Math.atan2(Math.sin(e), Math.cos(e)); o.yaw += e * Math.min(1, dt * 1.5); o.f.set(o.x, o.y, o.z, o.yaw); } else this.#place(o, dt); continue; }
      o.t -= dt; if (o.state === 'stop') { if (o.t <= 0) { o.state = 'go'; o.t = 14 + r() * 45; o.f.walk(o.gait, o.v); } else { o.cur = 0; if (o.face !== undefined) { let e = Math.atan2(Math.sin(o.face - o.yaw), Math.cos(o.face - o.yaw)); o.yaw += e * Math.min(1, dt * 1.6); } o.f.set(o.x, o.y, o.z, o.yaw); continue; } }
      else if (o.t <= 0 && (!o.load || o.load.halt) && !o.through && o.gait !== 'walk_umbrella') { o.state = 'stop'; o.t = 4 + r() * 12; o.face = o.yaw + (o.lat > 0 ? 1 : -1) * o.dir * -(0.6 + r() * 0.9); o.f.play(HALT[o.gait] ?? pick(r, PAUSE[o.kind] ?? PAUSE.default)); continue; }
      // 前方有人就放慢、往旁邊讓
      let slow = 1; const p = o.R.at(o.s, this._q ??= {}), fx = p.tx * o.dir, fz = p.tz * o.dir; for (let a = -1; a <= 1; a++) for (let b = -1; b <= 1; b++) { const L = H.get(key(o.x + a * 1.6, o.z + b * 1.6)); if (L) for (const q of L) { if (q === o || q.lead === o) continue; const dx = q.x - o.x, dz = q.z - o.z, d2 = dx * dx + dz * dz; if (d2 > 2.6 || d2 < 1e-4) continue; const d = Math.sqrt(d2), ah = (dx * fx + dz * fz) / d; if (ah < 0.1) continue; const side = -(dx * -fz + dz * fx) / d, k = (1.6 - d) * ah; o.want += (side >= 0 ? 1 : -1) * o.dir * k * dt * 1.6 * (d < 1 ? 1.6 : 1); if (d < 0.75 && ah > 0.75) slow = Math.min(slow, 0.35); } }
      for (const q of this.near(o.x, o.z)) { const dx = q.x - o.x, dz = q.z - o.z, d = Math.hypot(dx, dz), R = q.r + 0.55; if (d > R + 1.4) continue; const ah = (dx * fx + dz * fz) / (d || 1), side = -(dx * -fz + dz * fx); o.want += (side >= 0 ? 1 : -1) * o.dir * Math.max(0, R + 1.2 - d) * dt * 2.6; if (d < R && ah > 0.6) slow = Math.min(slow, 0.25); }
      o.cur += (o.v * slow - o.cur) * Math.min(1, dt * 3); o.s += o.dir * o.cur * dt; const lo = o.range ? o.range[0] : 1, hi = o.range ? o.range[1] : o.R.L - 1; if (o.s < lo || o.s > hi) { o.s = Math.max(lo, Math.min(hi, o.s)); if (o.through) { o.s = o.dir > 0 ? lo : hi; o.y = undefined; o.first = true; } else { o.dir *= -1; o.want = -o.lat; } } this.#place(o, dt);
    }
    // 定點的人偶爾換個動作
    for (const o of this.fixed) { if (o.gone || !o.alt) continue; o.next -= dt; if (o.next > 0) continue; o.next = 10 + r() * 45; const k = o.t.kind; let c = o.clip; if (k === 'sit' || k === 'drink' || k === 'eat') c = pick(r, ['sit', 'sit_talk', 'drink', 'sit_think', 'sit_fold']); else if (k === 'rail' || k === 'rail_point') c = r() < 0.75 ? 'rail' : 'rail_point'; else if (k === 'keeper') c = pick(r, ['stand', 'stand2', 'talk', 'talk2', 'stand_fold', 'point']); else if (k === 'buyer' || k === 'look') c = pick(r, ['stand', 'look', 'talk', 'talk2', 'stand_fold', 'point']); if (!o.f.has(c)) continue; o.f.play(c, { fade: 0.7, rate: 0.85 + r() * 0.3 }); const seat = o.f.info().seat; if (seat !== undefined && o.t.h !== undefined) o.f.set(o.t.x, o.t.y + o.t.h - seat * o.f.s, o.t.z, o.f.yaw); }
  }
  // 移動的障礙(車、牲口)每幀重排進 6 公尺的格子
  setObst(list) { this.obst = list; const G = (this.og ??= new Map()); G.clear(); for (const q of list) for (let a = -1; a <= 1; a++) for (let b = -1; b <= 1; b++) { const k = (Math.floor(q.x / 6) + a) * 4096 + Math.floor(q.z / 6) + b, L = G.get(k); if (L) L.push(q); else G.set(k, [q]); } }
  near(x, z) { return this.og?.get(Math.floor(x / 6) * 4096 + Math.floor(z / 6)) ?? NONE; }
  // 各時辰街上與店裡有多少人
  presence(h) { const s = (a, b, x) => { const t = Math.max(0, Math.min(1, (x - a) / (b - a))); return t * t * (3 - 2 * t); }, day = s(4.4, 7.4, h) * (1 - s(19.4, 23.6, h)); return { street: 0.06 + 0.94 * day, inn: 0.08 + 0.92 * Math.max(day * (0.6 + 0.4 * s(8, 10, h)), s(16, 18, h) * (1 - s(22, 24.4, h))) }; }
}
