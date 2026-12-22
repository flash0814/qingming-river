// 照原畫一幕一幕編排:沿路走的隊伍、河上的船、碼頭卸糧、說書圈、橋上轎馬相爭……
import * as THREE from 'three/webgpu';
import { rng } from '../world/layout.js';
import { Site } from '../world/house.js';
import { V3 } from '../world/kit.js';
import * as BT from '../world/boats.js';
import * as CT from '../world/carts.js';

const { min, max, abs, sin, cos, PI, hypot, atan2, sqrt } = Math, clamp = (x, a, b) => max(a, min(b, x)), wrap = a => atan2(sin(a), cos(a)), sm = (a, b, x) => { const t = clamp((x - a) / (b - a), 0, 1); return t * t * (3 - 2 * t); }, mix = (a, b, t) => a + (b - a) * t;
const _q = {}, _q2 = {}, _p = V3(), _p2 = V3(), _P = {}, _M = new THREE.Matrix4(), _F = new THREE.Frustum(), _S = new THREE.Sphere();

export class Director {
  constructor(S, life) { Object.assign(this, { S, life, people: life.people, nav: life.nav, routes: life.routes, carry: life.carry, beasts: life.beasts }); this.r = rng(515); this.trains = []; this.ropes = []; this.vessels = []; this.still = []; this.day = 1; this.t = 0; }
  pick(a) { return a[Math.floor(this.r() * a.length)]; }
  // 鏡頭看不看得到這一帶
  seen(x, y, z, r = 6, far = 240) { const c = this.S.camera; if (hypot(x - c.position.x, z - c.position.z) > far) return false; _F.setFromProjectionMatrix(_M.multiplyMatrices(c.projectionMatrix, c.matrixWorldInverse), THREE.WebGPUCoordinateSystem, true); return _F.intersectsSphere(_S.set(_p2.set(x, y, z), r)); }
  man(kind, clip, { opt = {}, hold = [], rate = null, x = 0, z = 0, y = null, yaw = 0 } = {}) { const f = this.people.add(kind, x, y ?? 0, z, yaw, opt); if (!f) return null; f.play(clip, { fade: 0, rate: rate ?? 0.85 + this.r() * 0.3 }); for (const h of [hold].flat()) typeof h === 'string' ? this.carry.give(f, h) : this.carry.give(f, h[0], h[1]); f.set(x, y ?? this.nav.y(x, z), z, yaw); return f; }
  // 站定的一群:[[kind, clip, x, z, yaw, opts]]
  group(list, o = {}) { for (const [k, c, x, z, yaw, q = {}] of list) { const f = this.man(k, c, { x, z, yaw, ...q }); if (!f) continue; if (q.h !== undefined) { const seat = f.info().seat ?? 0; f.set(x, (q.y ?? this.nav.y(x, z)) + q.h - seat * f.s, z, yaw); } this.still.push({ f, need: q.need ?? this.r() * 0.8, alt: q.alt, next: 4 + this.r() * 14, ...o }); } }
  // 兩端會動的繩
  rope(a, b, { sag = 0.2, radius = 0.011, far = 70, n = 14, shadow = false } = {}) { const o = { rope: new BT.DynamicRope(this.S, { n, radius, seg: 5, shadow }), a, b, sag, far, on: true }; this.ropes.push(o); return o; }
  // 手的位置(世界座標),給牽繩用
  hand(f, s = 'R', out = V3()) {
    const m = f.c.model, it = f.c.items[f.i], c = it.a.c, b = m.boneIndex['hand.' + s], k = ((c.start + min(c.count - 1, Math.floor(it.a.t))) * m.nb + b) * 8, A = m.anim, g = (this.gb ??= new Map()).get(m.name + s) ?? (() => { const v = V3().setFromMatrixPosition(m.bones[b].bind).lerp(V3().setFromMatrixPosition(m.bones[m.boneIndex['f1.' + s]].bind), 0.8); this.gb.set(m.name + s, v); return v; })();
    _qt.set(A[k], A[k + 1], A[k + 2], A[k + 3]).normalize(); out.copy(g).applyQuaternion(_qt); out.x += A[k + 4]; out.y += A[k + 5]; out.z += A[k + 6]; out.multiplyScalar(it.scale); const cs = cos(f.yaw), sn = sin(f.yaw), x = out.x * cs + out.z * sn, z = -out.x * sn + out.z * cs; return out.set(f.x + x, f.y + out.y, f.z + z);
  }

  update(dt, time, hour) {
    const L = this.life, day = L.W.presence(hour).street; this.day = day; this.t = time; const ob = [], mv = []; for (const T of this.trains) T.update(dt, time, ob, mv); for (const s of this.scenes ?? []) s(dt, time, hour, ob, mv);
    for (const v of this.vessels) v.tick?.(dt, time, mv); const c = this.S.camera.position; for (const o of this.ropes) { const near = o.on !== false; if (!near) { o.rope.visible(false); continue; } const A = typeof o.a === 'function' ? o.a(_a) : o.a, B = A && (typeof o.b === 'function' ? o.b(_b) : o.b), v = A && B && hypot(A.x - c.x, A.y - c.y, A.z - c.z) < o.far; o.rope.visible(!!v); if (v) o.rope.set(A, B, typeof o.sag === 'function' ? o.sag() : o.sag); }
    for (const s of this.still) { const g = s.need > day + 0.05; if (g !== !!s.gone) { s.gone = g; s.f.hide(g); } if (s.alt && !g) { s.next -= dt; if (s.next < 0) { s.next = 6 + this.r() * 16; s.f.play(this.pick(s.alt), { fade: 0.6, rate: 0.85 + this.r() * 0.3 }); } } }
    this.prev = ob; L.W.setObst(ob); L.movers.length = 0; for (const m of mv) L.movers.push(m);
  }
}
const _qt = new THREE.Quaternion(), _a = V3(), _b = V3(); let ID = 1;

// ── 隊伍的成員 ──
// 走路的人。at:在隊首後方幾公尺;lat:相對隊伍中線,走向的右邊為正
export const walkman = (D, kind, clip, { at = 0, lat = 0, stop = 'stand', opt = {}, hold = [], yaw = 0 } = {}) => { const f = D.man(kind, clip, { opt, hold }); if (!f) return null; return { at, lat, f, lead: clip === 'lead' && !hold.length, r: 0.3, go: v => v ? f.walk(clip, v, { fade: 0.35 }) : f.play(stop, { fade: 0.4 }), put: (x, z, a) => f.set(x, D.nav.y(x, z), z, a + yaw), hide: h => f.hide(h) }; };
// 牲口,可以有人騎
export const beast = (D, kind, variant, { at = 0, lat = 0, coat = null, scale = null, rider = null, ride = {}, sound = kind } = {}) => {
  const b = D.beasts.add(kind, { variant, coat, scale }); if (!b) return null; const A = b.meta.anchors?.[b.variant], sa = { p: V3(), q: new THREE.Quaternion() }, RD = kind === 'donkey' ? 'ride2' : 'ride', f = rider && A?.seat ? D.man(rider, RD, ride) : null, id = 'b' + ID++, o = { at, lat, b, f, r: { donkey: 0.55, horse: 0.75, ox: 0.8, camel: 1.0, pig: 0.4, dog: 0.3, sheep: 0.4 }[kind] ?? 0.4, id, h: { horse: 1.3, camel: 1.6, ox: 1.1, donkey: 0.9 }[kind] ?? 0.5, sound };
  o.go = v => { v ? b.walk(v, { fade: 0.35 }) : b.play('stand', { fade: 0.5 }); if (f) f.play(RD, { rate: v ? 1 : 0.15 }); }; o.put = (x, z, a) => { b.stand(D.nav, x, z, a); if (f) { const q = b.at('seat', sa); f.set(q.p.x, q.p.y, q.p.z, q.yaw, q.pitch * 0.6, q.roll * 0.6); } }; o.hide = h => { b.hide(h); f?.hide(h); }; return o;
};
// 車、轎:連同拉的牲口與推拉抬坐的人
export const cart = (D, built, { at = 0, lat = 0, men = {}, coats = {}, kind = 'ox_cart', load = null } = {}) => {
  const c = new CT.Cart(D.S, built, { ground: (x, z) => D.nav.y(x, z), seed: D.r() * 900 }), L = [], id = 'c' + ID++; built.hitch.forEach((h, i) => { const b = D.beasts.add(h.kind, { variant: h.kind === 'donkey' ? 'harness' : i ? 'yoke' : 'bare', coat: coats[h.kind], scale: 1 }); if (b) L.push([b, i]); });
  const CL = { carry: ['bearer', 'bearer'], drive: ['bearer', 'stand_lead'], push: ['push', 'stand'], pull: ['pull', 'stand'], lead: ['lead', 'stand_lead'], walk: ['walk2', 'stand'], sit: ['sit_talk', 'sit_talk'] }, G = built.grips.filter(g => !(g.inside && !men.inside)).map(g => { const [k, o = {}] = men[g.kind] ?? (g.kind === 'sit' ? ['townsman'] : ['porter']); const f = D.man(k, g.kind === 'sit' ? (g.seat ? 'sit' : 'sit_ground') : CL[g.kind][0], o); return f && { g, f, clip: CL[g.kind] }; }).filter(Boolean);
  const len = (built.hitch.at(-1)?.pos.z ?? 1.2) + 1.2, o = { at, lat, c, r: 1.1, id, h: 1.2, sound: kind, big: true, len, front: len };
  o.go = v => { for (const [b] of L) v ? b.pull(v, { fade: 0.4 }) : b.play('stand', { fade: 0.5 }); for (const { f, g, clip } of G) if (g.kind !== 'sit') v ? f.walk(clip[0], v, { fade: 0.35 }) : g.kind === 'carry' || g.kind === 'drive' ? f.play(clip[0], { rate: 0.02 }) : f.play(clip[1], { fade: 0.4 }); };
  o.put = (x, z, a, dt, t, ahead) => { c.pos.x = x; c.pos.z = z; c.yaw = a; c.bend = built.hitch.length ? clamp(wrap(ahead - a), -0.7, 0.7) : 0; c.update(dt, t); for (const [b, i] of L) { const q = c.team[i]; b.stand(D.nav, q.x, q.z, q.yaw); } for (const { g, f } of G) { c.place(g, _P); f.set(_P.x, _P.y, _P.z, _P.yaw, _P.pitch, _P.roll); } }; o.hide = h => { c.visible(!h); for (const [b] of L) b.hide(h); for (const { f } of G) f.hide(h); };
  o.obst = ob => { const s = sin(c.yaw), k = cos(c.yaw); ob.push({ x: c.pos.x, z: c.pos.z, r: 1.15, o: o.T }); if (built.hitch.length) for (const [b] of L) ob.push({ x: b.x, z: b.z, r: 0.75, o: o.T }); else ob.push({ x: c.pos.x + s * 1.5, z: c.pos.z + k * 1.5, r: 0.7, o: o.T }, { x: c.pos.x - s * 1.5, z: c.pos.z - k * 1.5, r: 0.7, o: o.T }); }; return o;
};

// 牽繩:人的手 → 牲口的籠頭;或前一頭的臀後 → 後一頭的籠頭
export function tie(D, from, to) { if (!from || !to?.b) return; const h = { p: V3(), q: new THREE.Quaternion() }, g = { p: V3(), q: new THREE.Quaternion() }; D.rope(out => from.hid || to.hid ? null : from.b ? out.copy(from.b.at('rear', g).p) : D.hand(from.f, 'R', out), out => out.copy(to.b.at('lead', h).p), { sag: from.b ? 0.16 : 0.10, radius: 0.008, far: 48, n: 12 }); }

// ── 沿路走的一隊 ──
export class Train {
  constructor(D, { route, dir = 1, s = 0, x = null, z = 0, v = 0.9, lat = 1.2, parts, night = false }) {
    // 前面是牽的人、後面是牲口,就繫上牽繩
    const P0 = parts.filter(Boolean); for (let i = 0; i < P0.length - 1; i++) if (P0[i].f && !P0[i].b && P0[i].lead && P0[i + 1].b && !P0[i].tied) { P0[i].tied = true; tie(D, P0[i], P0[i + 1]); }
    this.D = D; this.R = D.routes[route]; this.dir = dir; this.v = v; this.lat = lat; this.parts = parts.filter(Boolean); this.s = x !== null ? this.R.near(x, z) : s; this.cur = v; this.moving = true; this.len = max(...this.parts.map(p => p.at + (p.big ? 2.5 : 0.8))); this.lead = max(0, ...this.parts.map(p => (p.front ?? 0.6) - p.at)); this.night = night; for (const p of this.parts) { p.T = this; p.go(v); p.hid = false; } D.trains.push(this); this.wait = 0;
  }
  update(dt, t, ob, mv) {
    if (this.gone) return;   // 被隕石炸掉了,等復原或平靜之後再回來
    const { D, R, dir } = this, L = R.L, V = this.v * (this.flee ?? 1); let want = V;   // flee:受驚時的速度倍率,0 就停住
    // 走到盡頭:等鏡頭不在兩端才從頭再來;夜裡不出門
    if (dir > 0 ? this.s - this.len > L : this.s + this.len < 0) { const a = R.at(dir > 0 ? 2 : L - 2, _q); if (D.day > 0.35 && !D.seen(a.x, 3, a.z, 8, 130)) this.s = dir > 0 ? 0 : L; else return; }
    if (D.day < 0.22 && !this.night) { if (!this.off) { this.off = true; for (const p of this.parts) { p.hide(true); p.hid = true; } } return; } this.off = false;
    // 前面同向的隊伍慢下來就跟著停
    const h = R.at(this.s + dir * (this.lead + 1.6), _q), hx = h.x - h.tz * dir * this.lat, hz = h.z + h.tx * dir * this.lat, fx = h.tx * dir, fz = h.tz * dir; for (const q of D.prev ?? []) { if (q.o === this || !q.o) continue; const dx = q.x - hx, dz = q.z - hz, d = hypot(dx, dz); if (d < q.r + 1.3 && dx * fx + dz * fz > -0.6 && (q.o.fx ?? fx) * fx + (q.o.fz ?? fz) * fz > 0) { want = min(want, q.o.cur * 0.9 * sm(q.r + 0.2, q.r + 1.3, d)); this.jam = (this.jam ?? 0) + dt; } } if (want === V) this.jam = 0; else if (this.jam > 14) want = V; this.fx = fx; this.fz = fz;
    this.cur += clamp(want - this.cur, -dt * (this.flee === undefined ? 0.9 : 4), dt * (this.flee === undefined ? 0.5 : 2.6)); const mo = this.cur > 0.08; if (mo !== this.moving) { this.moving = mo; for (const p of this.parts) p.go(mo ? V : 0); } this.s += dir * this.cur * dt * (mo ? 1 : 0);
    const c = D.S.camera.position; for (const p of this.parts) {
      const s = this.s - dir * p.at, out = s < 0 || s > L; if (out !== p.hid) { p.hid = out; p.hide(out); } if (out) continue; const q = R.at(s, _q), k = min(1, q.w / 6.6), l = (this.lat + p.lat) * (this.lat ? k : 1), x = q.x - q.tz * dir * l, z = q.z + q.tx * dir * l, a = atan2(q.tx * dir, q.tz * dir); let ah = a; if (p.front) { const e = R.at(s + dir * p.front, _q2); ah = atan2(e.tx * dir, e.tz * dir); } p.put(x, z, a, dt, t, ah); p.x = x; p.z = z; p.y = p.b?.y ?? p.f?.y ?? p.c?.y ?? 3; if (p.obst) p.obst(ob); else if (p.r > 0.32 || p.b) ob.push({ x, z, r: max(p.r, 0.34), o: this }); if (p.sound && hypot(x - c.x, z - c.z) < 150) mv.push(p.m ??= { id: p.id, kind: p.sound, r: p.r * 1.3, h: p.h }), p.m.x = x, p.m.y = p.y, p.m.z = z, p.m.speed = mo ? this.cur : 0;
    }
  }
}

// ── 船 ──
const CREW = { pole: 'punt', haul: 'rope', look: 'look', cook: 'squat', helm: 'stand_pole', catch: 'wave' };
export class Ship {
  constructor(D, fn, o, { s, off = 0, rev = false, state = 'moored', side = 0, crew = {}, sound = null, tie = true, skew = 0 }) {
    const b = this.b = BT[fn](o), R = (this.R = D.routes.river), q = R.at(s, _q), x = q.x - q.tz * off, z = q.z + q.tx * off, yaw = atan2(q.tx, q.tz) + (rev ? PI : 0) + skew; this.D = D; this.v = new BT.Vessel(D.S, b, { x, z, yaw, state, seed: D.r() * 900 }); this.men = []; this.s = s; this.off = off; this.sound = sound; this.id = 's' + ID++; this.rev = rev; D.vessels.push(this);
    const { n = 99, skip = state === 'moored' ? ['pole', 'scull', 'haul', 'catch', 'shout'] : [], kind = 'boatman' } = crew; let k = 0; for (const p of b.spots) { if (skip.includes(p.kind) || k >= n) continue; k++; const clip = p.kind === 'scull' ? 'scull' : p.kind === 'sit' ? (p.seat ? 'sit' : 'sit_ground') : p.kind === 'shout' ? D.pick(['wave', 'point', 'argue']) : p.kind === 'stand' ? D.pick(['stand', 'stand2', 'stand_fold', 'look', 'talk']) : CREW[p.kind] ?? 'stand', f = D.man(p.kind === 'stand' || p.kind === 'sit' || p.kind === 'look' ? D.pick(['boatman', 'townsman', 'boatman', 'porter']) : kind, clip, { hold: p.kind === 'pole' ? ['puntPole'] : [] }); if (!f) break; if (p.kind === 'scull') f.play('scull', { fade: 0, rate: 1, phase: this.v.strokePhase?.(p) ?? 0 }), f.c.items[f.i].a.t = (this.v.strokePhase?.(p) ?? 0) * f.info().count; this.men.push([p, f]); }
    if (state === 'moored' && side && tie) for (const m of b.moor ?? []) { const e = this.bank(this.v.world(m, V3()), side); D.rope(out => this.hid || this.gone ? null : this.v.world(m, out), e, { sag: 0.45, radius: 0.02, far: 110, n: 20 }); }
    this.place();
  }
  // 往岸上找繫纜的地方,打一根木樁
  bank(p, side) { const D = this.D, q = this.R.at(this.R.near(p.x, p.z), _q), nx = -q.tz * side, nz = q.tx * side, c = V3(p.x, 0, p.z); for (let i = 0; i < 30; i++) { c.x += nx * 0.5; c.z += nz * 0.5; if (D.S.ground.y(c.x, c.z) > 1.5) break; } const g = D.S.ground.y(c.x, c.z), st = new Site(Math.floor(D.r() * 9999)); st.main.mat('timber', [0.7, 0.58, 0.48], 0.1); st.main.pole(V3(0, -0.6, 0), V3(0.05, 0.62, 0.03), 0.075, 0.066, { seg: 8 }); D.S.town.place(st, c.x, c.z, D.r() * 6, { y: g }); c.y = g + 0.42; return c; }
  at(s, off, skew = 0) { const q = this.R.at(s, _q), v = this.v; this.s = s; this.off = off; v.pos.x = q.x - q.tz * off; v.pos.z = q.z + q.tx * off; v.yaw = atan2(q.tx, q.tz) + (this.rev ? PI : 0) + skew; }
  place() { for (const [p, f] of this.men) { this.v.place(p, _P); f.set(_P.x, _P.y, _P.z, _P.yaw, _P.pitch, _P.roll); } }
  // 被隕石砸碎:船身收掉(碎片由 ruin.js 接手),mend 還原
  wreck() { this.gone = true; this.v.visible(false); }
  mend() { if (this.gone) { this.gone = false; this.v.visible(!this.hid); } }
  hide(h) { if (this.hid === h) return; this.hid = h; this.v.visible(!h && !this.gone); for (const [, f] of this.men) f.hide(h); }
  tick(dt, t, mv) {
    if (this.hid || this.gone) return; const p0 = this.v.phase; this.v.update(dt, t); this.place();
    // 櫓每擺到一側出一聲
    if (this.b.sculls?.length && this.v.power > 0.5 && Math.floor(p0 / PI) !== Math.floor(this.v.phase / PI)) this.D.S.sound?.hit('yuloh', this.v.pos.x, 0.6, this.v.pos.z, this.b.L > 20 ? 1.2 : 0.8);
    if (this.sound) { const m = (this.m ??= { id: this.id, kind: this.sound, r: 3.5, h: 1.6 }); m.x = this.v.pos.x; m.y = 0.4; m.z = this.v.pos.z; m.speed = this.spd ?? 0; mv.push(m); } }
}
