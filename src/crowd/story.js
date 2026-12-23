// 各幕的內容與位置。引擎在 scenes.js。
import { rng, BRIDGE, deckY } from '../world/layout.js';
import { Site } from '../world/house.js';
import { V3 } from '../world/kit.js';
import { bridgeXZ, Loop } from './nav.js';
import * as CT from '../world/carts.js';
import { Train, Ship, walkman, beast, cart, tie } from './scenes.js';

const { min, max, abs, sin, cos, PI, hypot, atan2 } = Math, clamp = (x, a, b) => max(a, min(b, x)), sm = (a, b, x) => { const t = clamp((x - a) / (b - a), 0, 1); return t * t * (3 - 2 * t); }, mix = (a, b, t) => a + (b - a) * t, BR = atan2(BRIDGE.ux, BRIDGE.uz);   // 沿橋軸往東北走的方位
// 行人要避開的定點:[x, z, 半徑],在建路網之前就要知道
export const BLOCKS = [[-207.4, 17.8, 2.4], [-174.6, 16.6, 1.8], [...bridgeXZ(2.9, -2.05), 1.0], [...bridgeXZ(-1.9, -2.05), 1.1], [-142.6, 15.6, 1.4]];
export const EMITTERS = [];
const emit = (kind, x, y, z, gain = 1) => { const e = { kind, x, y, z, gain, id: EMITTERS.length }; EMITTERS.push(e); return e; };

export function stage(D) {
  const { S, r, routes, nav } = D, R = routes.river, sb = R.near(0, 0), pick = a => D.pick(a); D.scenes = [];
  river(D, sb); wharf(D, sb); caravans(D); city(D); bridge(D); farm(D);
}

// ── 河 ──
function river(D, sb) {
  const { S, routes } = D, R = routes.river, at = (x, z) => R.near(x, z), q = {}, half = s => R.at(s, q).w / 2;
  const berth = (fn, o, s, side, extra = 0, k = {}) => { const B = { cargoShip: 6.36, passengerShip: 5.34, smallBoat: 2.75, skiff: 1.3 }[fn], off = side * (half(s) - B / 2 - (fn === 'skiff' ? 0.5 : 1.5) - extra); const v = new Ship(D, fn, o, { s, off, side, sound: null, ...k }); emit('boat', v.v.pos.x, 0.4, v.v.pos.z, 0.8); return v; };
  // 北岸由東往西、橋後東岸、橋後西岸
  D.grain = berth('cargoShip', { seed: 11, load: 0.25, mast: 'down' }, at(83, 24), 1, 0.3, { crew: { n: 4 } });
  berth('cargoShip', { seed: 12, load: 0.7, mast: 'none' }, at(104, 44), 1, 0.4, { crew: { n: 3 }, rev: true });
  berth('passengerShip', { seed: 13, mast: 'up' }, at(56, 14.4), 1, 0.2, { crew: { n: 5 } }); berth('passengerShip', { seed: 14, mast: 'down' }, at(61, 15.6), 1, 5.9, { crew: { n: 8 }, tie: false });
  berth('passengerShip', { seed: 15, mast: 'none' }, at(30.5, 11.8), 1, 0.3, { crew: { n: 5 } });
  berth('passengerShip', { seed: 16, mast: 'down' }, sb + 31, 1, 0.3, { crew: { n: 6 } }); berth('cargoShip', { seed: 17, load: 0.55, mast: 'none' }, sb + 60, 1, 0.2, { crew: { n: 3 } });
  berth('passengerShip', { seed: 18, mast: 'down' }, sb + 27, -1, 0.3, { crew: { n: 6 }, rev: true }); berth('cargoShip', { seed: 19, load: 0.4, mast: 'none' }, sb + 56, -1, 0.2, { crew: { n: 4 }, rev: true }); berth('smallBoat', { seed: 20, load: 0.5, laundry: true }, sb + 77, -1, 0.1, { crew: { n: 3 } }); berth('smallBoat', { seed: 21, load: 0.3 }, sb + 92, -1, 0, { crew: { n: 2 }, rev: true });
  // 南岸的篷船與舢舨
  berth('smallBoat', { seed: 22, load: 0.4, laundry: true }, at(39, 13), -1, 0.6, { crew: { n: 3 } }); berth('skiff', { seed: 23 }, at(28, 11.2), -1, 0.6, { crew: { n: 1 } }); berth('smallBoat', { seed: 24, load: 0.6 }, at(56, 14), -1, 0.4, { crew: { n: 3 }, rev: true }); berth('cargoShip', { seed: 25, load: 0.6, mast: 'none' }, at(116, 60), -1, 0.4, { crew: { n: 3 } });

  // 放桅過橋的大船:靠近 → 橋前掙扎 → 放平桅杆鑽過去 → 往上游 → 看不見時從下游再來
  const big = new Ship(D, 'dramaShip', { seed: 7 }, { s: sb - 21, state: 'sail', crew: {}, sound: 'boat_drama' }), shout = emit('commotion', 8, 4, 5, 0); let T = 72;
  const sc = new Ship(D, 'cargoShip', { seed: 31, load: 0.8, mast: 'none', sculls: 2 }, { s: sb + 262, off: -3, rev: true, state: 'sail', crew: { skip: ['pole'] }, sound: 'boat_big_s' }); sc.run = sb - 62;   // 橋後一段兩岸都泊著船,只夠一條大船走中線;兩條大船在更上游的寬處錯身
  D.big = big; D.scenes.push((dt, t) => {
    if (T < 440) T += dam(D, big) ? 0 : dt; else { const a = R.at(sb - 66, q); if (sc.run < sb - 92 && !D.seen(big.v.pos.x, 4, big.v.pos.z, 14) && !D.seen(a.x, 4, a.z, 14)) T = 0; }
    const w1 = sin(t * 0.21) * 0.7 + sin(t * 0.13 + 2) * 0.5, hold = sm(38, 54, T) * (1 - sm(206, 216, T)), u0 = max(0, T - 210), s = min(sb + 250, sb - 66 + 45 * sm(0, 54, T) + 1.05 * (u0 < 12 ? u0 * u0 / 24 : u0 - 6)), off = 0.35 * w1 * hold + 3.9 * sm(sb + 80, sb + 100, s), skew = hold * (0.15 + 0.045 * sin(t * 0.17 + 1)) * 1;
    big.at(s + hold * w1 * 0.55, off, skew); big.spd = hold > 0.5 ? 0.15 : 0.95; big.v.mastAngle = 0.12 + 0.76 * sm(18, 52, T) + 0.05 * hold * sin(t * 0.4) + 0.62 * sm(198, 214, T) - 1.38 * sm(272, 330, T); big.v.helm = 0.3 * hold * sin(t * 0.3); big.v.state = 'sail'; shout.x = big.v.pos.x; shout.z = big.v.pos.z; shout.gain = hold * D.day; big.hide(D.day < 0.2);
    // 搖櫓的載貨船往下游走
    if (sc.run < sb - 185) { if (T > 188 && T < 330 && !D.seen(sc.v.pos.x, 3, sc.v.pos.z, 14)) sc.run = sb + 262 - (T - 188); } else sc.run -= dam(D, sc) ? 0 : dt; const u = sc.run; sc.at(max(u, sb - 186), -3.9 * sm(sb + 82, sb + 100, u) + 0.4 * sm(sb - 20, sb - 40, u)); sc.spd = 1.0; sc.hide(D.day < 0.2 || u < sb - 185);
  });
  // 縴夫拉船:五個人沿南岸的河堤走
  const tow = new Ship(D, 'passengerShip', { seed: 41, mast: 'up' }, { s: sb - 150, off: -7.4, state: 'sail', crew: { skip: ['scull'], n: 9 }, sound: 'boat_tow' }), LV = routes.levee, men = Array.from({ length: 5 }, (_, i) => D.man('boatman', 'haul', { opt: i === 2 ? { variant: 'laborer' } : {} })).filter(Boolean), map = []; for (let s = sb - 200; s <= sb; s += 1) { const p = R.at(s, q); map.push(LV.near(p.x + p.tz * 14, p.z - p.tx * 14)); } for (let k = 0; k < 3; k++) for (let i = 2; i < map.length - 2; i++) map[i] = (map[i - 2] + map[i - 1] + map[i] + map[i + 1] + map[i + 2]) / 5;
  const lev = s => { const u = clamp(s - (sb - 200), 0, map.length - 1.001), i = u | 0; return mix(map[i], map[i + 1], u - i); }, V = 0.46, tm = { id: 'tow', kind: 'trackers', r: 1.2, h: 1 }; let ts = sb - 96, rest = 0, haul = true; const knot = V3(), P = V3(), tp = V3();
  D.rope(out => tow.gone ? null : tow.v.world(tow.b.tow, out), () => knot, { sag: () => haul ? 1.3 : 4.2, radius: 0.016, far: 240, n: 40, shadow: true }); men.forEach(f => D.rope(() => tow.gone ? null : knot, out => out.set(f.x + sin(f.yaw) * -0.12, f.y + 1.28 * f.s, f.z - cos(f.yaw) * 0.12), { sag: 0.10, radius: 0.009, far: 80, n: 10 }));
  D.scenes.push((dt, t, h, ob, mv) => {
    const go = ts < sb - 46 && !dam(D, tow); if (go) ts += V * dt; else { rest += dt; const a = R.at(sb - 150, q); if (rest > 45 && !D.seen(tow.v.pos.x, 4, tow.v.pos.z, 14) && !D.seen(a.x, 4, a.z, 14)) { ts = sb - 150; rest = 0; } } if (go !== haul) { haul = go; men.forEach((f, i) => go ? f.walk('haul', V) : f.play(['stand', 'squat', 'sit_ground', 'stand2', 'squat'][i], { fade: 1 })); }
    tow.at(ts, -7.4, go ? 0.05 : 0); tow.spd = go ? V : 0; tow.v.helm = go ? -0.12 : 0; const l0 = max(2, lev(ts) - 27); men.forEach((f, i) => { const p = LV.at(max(0.5, l0 - i * 1.35), q), o = (i % 2 ? 0.35 : -0.25); f.set(p.x - p.tz * o, nav(D, p.x, p.z), p.z + p.tx * o, atan2(-p.tx, -p.tz)); }); if (men[0]) { const p = LV.at(l0 + 2.4, q); knot.set(p.x, nav(D, p.x, p.z) + 1.25, p.z); tm.x = men[2].x; tm.y = men[2].y; tm.z = men[2].z; tm.speed = go ? V : 0; mv.push(tm); } const off = D.day < 0.2; tow.hide(off); for (const f of men) f.hide(off);
  }); men.forEach(f => f.walk('haul', V, { fade: 0 }));
  // 河灣裡兩條搖櫓的小船繞圈來回,一條舢舨撐篙
  const ring = [[102, -9.2], [174, -9.2], [186, 0], [174, 9.2], [102, 9.2], [90, 0]].map(([a, o]) => { const p = R.at(sb + a, q); return [p.x - p.tz * o, p.z + p.tx * o]; }); const loop = new Loop(ring, 4), C = loop.L;
  const small = [['smallBoat', { seed: 51, scull: true, load: 0.5 }, 0.05, 0.74], ['smallBoat', { seed: 52, scull: true, load: 0.3 }, 0.40, 0.74], ['skiff', { seed: 53, scull: true }, 0.72, 0.74]].map(([fn, o, u, v]) => { const b = new Ship(D, fn, o, { s: sb + 100, state: 'sail', crew: { n: 4 }, sound: 'boat_s' }); b.u = u * C; b.vv = v; return b; });
  D.scenes.push(dt => { for (const b of small) {
    // 大船靠近時,還沒橫過河心的小船先停,已經在河心的趕快划開
    const c = R.at(R.near(b.v.pos.x, b.v.pos.z), q), o = abs((b.v.pos.x - c.x) * -c.tz + (b.v.pos.z - c.z) * c.tx), nx = loop.at(b.u + 9, _w), c2 = R.at(R.near(nx.x, nx.z), q), o2 = abs((nx.x - c2.x) * -c2.tz + (nx.z - c2.z) * c2.tx), d = min(...[big, sc].filter(v => !v.hid).map(v => hypot(b.v.pos.x - v.v.pos.x, b.v.pos.z - v.v.pos.z)), 999), gap = min(...small.filter(v => v !== b).map(v => ((v.u - b.u) % C + C) % C)), press = small.some(v => v !== b && v.flee && ((b.u - v.u) % C + C) % C < 26);   // 後面那條正要讓開大船,前面的也得跟著走
    b.flee = d < 52 && o < 7.4; const k = dam(D, b) ? 0 : min(d < 52 ? (b.flee || press ? 1.7 : o2 < 7.4 ? 0 : 1) : press ? 1.7 : 1, gap < 14 ? 0 : gap < 26 ? (b.flee ? 1 : 0.45) : 1.7); b.k = (b.k ?? 1) + (k - (b.k ?? 1)) * min(1, dt * 0.8); b.u = (b.u + b.vv * b.k * dt) % C; const p = loop.at(b.u, q); b.v.pos.x = p.x; b.v.pos.z = p.z; b.v.yaw = atan2(p.tx, p.tz); b.spd = b.vv * b.k; b.hide(D.day < 0.12); } });
  D.scenes.push(() => S.water.setBoats(D.vessels.filter(v => !v.hid && !v.gone).map(v => v.v.wake)));
}
const nav = (D, x, z) => D.nav.y(x, z), _w = {};
// 隕石坑的坑緣把河道堵住了(D.dams 由 fx/doom.js 給):船頭前面是土堤就停下來
const dam = (D, o) => { if (!D.dams?.length || o.gone) return false; const { pos, yaw } = o.v, l = o.b.L / 2 + 2.5, x = pos.x + sin(yaw) * l, z = pos.z + cos(yaw) * l; return D.dams.some(c => hypot(c.x - x, c.z - z) < c.r * 1.3) && D.S.ground.y(x, z) > -1; };

// ── 碼頭卸糧 ──
function wharf(D, sb) {
  const { S, routes } = D, g = D.grain, v = g.v, q = {}, side = 1, W = (x, y, z) => v.world(V3(x, y, z), V3()), deck = 1.80, X = -2.5;   // 船的右舷(區域 −X)朝北岸
  const N = V3(); { const p = routes.river.at(g.s, q); N.set(-p.tz * side, 0, p.tx * side); } const plank = z => { const a = W(-3.05, deck + 0.16, z), b = a.clone().addScaledVector(N, 6.4); b.y = nav(D, b.x, b.z) + 0.07; const st = new Site(700 + Math.round(z * 10)); st.main.mat('timber', [0.95, 0.80, 0.64], 0.12); const c = a.clone().add(b).multiplyScalar(0.5), d = b.clone().sub(a), y = atan2(d.x, d.z), L = d.length(); for (const o of [-0.2, 0.2]) { st.main.beam(V3(o, a.y - c.y, -hypot(d.x, d.z) / 2 - 0.35), V3(o, b.y - c.y, hypot(d.x, d.z) / 2 + 0.3), 0.38, 0.075); } for (let i = 1; i < 11; i++) { const u = i / 11; st.main.mat('timber', [0.8, 0.66, 0.52], 0.1); st.main.box(0, mix(a.y, b.y, u) - c.y + 0.055, (u - 0.5) * hypot(d.x, d.z), 0.74, 0.04, 0.05); } S.town.place(st, c.x, c.z, y, { y: c.y }); return [a, b, L]; };
  const [a1, b1] = plank(2.3), [a2, b2] = plank(-2.7), stack = V3(85.2, 0, -3.0), stack2 = V3(82.4, 0, -4.6), G = (x, z) => V3(x, nav(D, x, z), z);
  // 一圈:岸上糧堆 → 上船的跳板 → 舷邊走道扛起一袋 → 下船的跳板 → 糧堆
  const pts = [G(stack.x, stack.z), G(mix(stack.x, b1.x, 0.5) + 0.8, mix(stack.z, b1.z, 0.5)), b1, a1.clone().setY(a1.y + 0.06), W(X, deck, 1.6), W(X, deck, -0.2), W(X, deck, -2.0), a2.clone().setY(a2.y + 0.06), b2, G(mix(stack2.x, b2.x, 0.45) - 0.6, mix(stack2.z, b2.z, 0.45)), G(stack2.x, stack2.z)], cum = [0]; for (let i = 1; i <= pts.length; i++) cum.push(cum[i - 1] + pts[i % pts.length].distanceTo(pts[i - 1])); const L = cum[pts.length], up = (cum[5] + cum[4]) / 2, down = cum[10] - 0.3;
  const P = (s, o) => { s = ((s % L) + L) % L; let i = 0; while (cum[i + 1] < s) i++; const t = (s - cum[i]) / (cum[i + 1] - cum[i]); return o.lerpVectors(pts[i], pts[(i + 1) % pts.length], t); }, n = 9, C = Array.from({ length: n }, (_, i) => { const f = D.man('porter', 'walk2'); if (!f) return null; D.carry.give(f, 'sackShoulder'); f.on = null; f.u = i * L / n; f.need = i / n; return f; }).filter(Boolean), a = V3(), b = V3(), m = { id: 'dockmen', kind: 'porter', x: b1.x, y: 2.5, z: b1.z, speed: 0.95, r: 1, h: 1 };
  D.scenes.push((dt, t, h, ob, mv) => { const v0 = 0.95; for (const f of C) { f.u = (f.u + v0 * dt) % L; const on = f.u > up && f.u < down; if (on !== f.on) { f.on = on; f.walk(on ? 'sack' : 'walk2', v0); f.drop(on); } P(f.u, a); P(f.u + 0.55, b); let y = a.y; if (f.u < cum[2] - 0.4 || f.u > cum[8] + 0.4) y = nav(D, a.x, a.z); const w = atan2(b.x - a.x, b.z - a.z); f.yw = f.yw === undefined ? w : f.yw + atan2(sin(w - f.yw), cos(w - f.yw)) * min(1, dt * 5); f.set(a.x, y, a.z, f.yw); f.hide(D.day < 0.35 + f.need * 0.3); } if (D.day > 0.4) mv.push(m); });
  const [ox, oz] = [86.8, -5.0]; D.group([['townsman', 'sit_talk', ox - 2.0, oz + 0.5, 0.9, { h: 0.42 }], ['boatman', 'talk', ox - 0.4, oz + 2.6, -2.4, { alt: ['talk', 'point', 'stand', 'look'] }], ['porter', 'squat', 81.0, -6.2, 0.6], ['porter', 'drink', 80.4, -5.2, 1.2, { h: 0.42 }], ['townsman', 'write', 88.2, -3.4, -1.9, { hold: ['book'], alt: ['write', 'point', 'stand'] }]]); emit('dock', b1.x, 2.5, b1.z, 1);
}

// ── 路上的隊伍 ──
function caravans(D) {
  const M = (k, c, o) => walkman(D, k, c, o), B = (k, v, o) => beast(D, k, v, o), C = (fn, o, q) => cart(D, CT[fn](o), q);
  // 馱炭的驢隊:一個孩子在前頭牽,一個大人在後頭趕
  for (const [x, z, n, dir, v] of [[196, 0, 5, -1, 0.92], [-120, 24, 4, 1, 0.9]]) { const p = [M('child', 'walk', { at: 0, lat: 0.2, stop: 'look', opt: { variant: 'boy' } })]; for (let i = 0; i < n; i++) p.push(B('donkey', 'pack', { at: 1.9 + i * 2.0, lat: (i % 2 ? 0.22 : -0.18) })); p.push(M('farmer', 'lead', { at: 2.4 + n * 2.0, lat: -0.25, stop: 'stand_lead', hold: ['whip'] })); for (let i = 0; i < n; i++) tie(D, p[i], p[i + 1]); new Train(D, { route: 'main', dir, x, z, v, parts: p }); }
  // 掃墓回來的一家:轎頂插滿柳枝,後頭騎馬的、挑擔的
  new Train(D, { route: 'main', dir: -1, x: 146, z: 6, v: 0.95, lat: 1.0, parts: [M('porter', 'pole', { at: -1.2, lat: 0.2, stop: 'stand_pole', hold: ['poleFood'] }), M('porter', 'walk2', { at: 1.0, lat: -0.7, hold: ['stickShort'] }), C('sedan', { seed: 61, style: 'willow', bearers: 2 }, { at: 4.2, kind: 'sedan' }), M('woman', 'walk', { at: 4.6, lat: 1.25, stop: 'stand_fold', opt: { variant: 'maid' } }), M('porter', 'lead', { at: 8.2, lat: 0.62, stop: 'stand_lead' }), B('horse', 'saddle', { at: 9.6, rider: 'gentry' }), M('porter', 'pole', { at: 12.6, lat: 0.1, stop: 'stand_pole', hold: ['poleBaskets'] }), M('porter', 'walk3', { at: 14.2, lat: -0.4, hold: ['bundleBack'] })] });
  // 駱駝隊出城門
  { const p = [M('traveler', 'lead', { at: 0, lat: 0.3, stop: 'stand_lead' })]; for (let i = 0; i < 4; i++) p.push(B('camel', i === 3 ? 'bare' : 'load', { at: 2.9 + i * 3.6, lat: i % 2 ? 0.15 : -0.12 })); p.push(M('traveler', 'walk_staff', { at: 17.6, lat: -0.5, stop: 'stand_staff', hold: ['cane'] })); for (let i = 0; i < 4; i++) tie(D, p[i], p[i + 1]); new Train(D, { route: 'citySouth', dir: 1, x: -151, z: 24, v: 0.95, lat: 0.9, parts: p }); }
  // 牛車、驢車、酒桶車
  new Train(D, { route: 'cityPlaza', dir: -1, x: -66, z: 36, v: 0.72, lat: 1.5, parts: [C('oxCart', { seed: 71 }, { at: 0 })] }); new Train(D, { route: 'cityPlaza', dir: -1, x: -46, z: 41, v: 0.72, lat: 1.5, parts: [C('oxCart', { seed: 72 }, { at: 0 })] });
  new Train(D, { route: 'cityNorth', dir: 1, x: -104, z: 25, v: 0.86, lat: 1.5, parts: [C('freightCart', { seed: 73, cargo: 'sacks', team: 4 }, { at: 0 })] }); new Train(D, { route: 'cityNorth', dir: -1, x: -72, z: -38, v: 0.8, lat: 1.4, parts: [C('matCart', { seed: 74 }, { at: 0 })] }); new Train(D, { route: 'cityPlaza', dir: 1, x: -196, z: 24, v: 0.84, lat: 1.5, parts: [C('barrelCart', { seed: 75 }, { at: 0 })] }); new Train(D, { route: 'citySouth', dir: -1, x: -96, z: 66, v: 0.8, lat: 1.4, parts: [C('freightCart', { seed: 76, cargo: 'grain', team: 2 }, { at: 0 })] });
  // 獨輪車
  new Train(D, { route: 'main', dir: -1, x: 62, z: -23, v: 0.9, lat: 1.0, parts: [C('wheelbarrow', { seed: 77, load: 'cloth' }, { at: 0, kind: 'barrow' })] }); new Train(D, { route: 'main', dir: 1, x: -58, z: 38, v: 0.92, lat: 1.0, parts: [C('wheelbarrow', { seed: 78, load: 'sacks', donkey: false }, { at: 0, kind: 'barrow' })] }); new Train(D, { route: 'main', dir: 1, x: -236, z: 24, v: 0.9, lat: 1.3, parts: [C('wheelbarrow', { seed: 79, load: 'goods', donkey: false, puller: false }, { at: 0, kind: 'barrow' })] });
  // 轎子
  new Train(D, { route: 'main', dir: -1, x: -92, z: 26, v: 1.0, lat: 1.1, parts: [C('sedan', { seed: 81 }, { at: 0, kind: 'sedan' }), M('porter', 'walk2', { at: 3.0, lat: 0.5, hold: ['boxHand'] })] }); new Train(D, { route: 'main', dir: 1, x: -228, z: 24, v: 1.0, lat: 1.2, parts: [C('sedan', { seed: 82, bearers: 4 }, { at: 0, kind: 'sedan' }), M('woman', 'walk', { at: 0.4, lat: 1.2, opt: { variant: 'maid' } })] }); new Train(D, { route: 'main', dir: 1, x: 18, z: -20, v: 0.98, lat: 1.0, parts: [C('sedan', { seed: 83 }, { at: 0, kind: 'sedan' })] });
  // 官人出行:前導、馬、傘、椅
  new Train(D, { route: 'main', dir: 1, x: -262, z: 24, v: 0.92, lat: 0.6, parts: [M('guard', 'walk4', { at: 0, lat: -0.8, hold: ['stickShort'] }), M('guard', 'walk4', { at: 0.3, lat: 0.9, hold: ['stickShort'] }), M('porter', 'lead', { at: 2.4, lat: 0.6, stop: 'stand_lead' }), B('horse', 'saddle', { at: 3.8, rider: 'official' }), M('porter', 'walk_umbrella', { at: 5.9, lat: -0.7, hold: ['umbrellaOpen'] }), M('porter', 'walk2', { at: 6.6, lat: 0.7, hold: ['standArm'] }), M('townsman', 'walk3', { at: 7.8, lat: -0.2, hold: ['bundleBack'] })] });
  // 騎驢的文士與書僮;戴帷帽騎驢的婦人
  new Train(D, { route: 'main', dir: 1, x: 36, z: -23, v: 0.9, lat: 1.1, parts: [B('donkey', 'saddle', { at: 0, rider: 'gentry', ride: { opt: { variant: 'scholar' } } }), M('porter', 'pole', { at: 2.6, lat: 0.3, stop: 'stand_pole', hold: ['poleBaskets'] })] }); new Train(D, { route: 'main', dir: -1, x: 98, z: -20, v: 0.88, lat: 1.1, parts: [M('porter', 'lead', { at: 0, lat: 0.4, stop: 'stand_lead' }), B('donkey', 'saddle', { at: 1.7, rider: 'rider' }), M('woman', 'walk', { at: 3.4, lat: -0.3, opt: { variant: 'maid' } })] }); new Train(D, { route: 'main', dir: -1, x: -174, z: 24, v: 0.95, lat: 1.2, parts: [M('porter', 'lead', { at: 0, lat: 0.5, stop: 'stand_lead' }), B('horse', 'saddle', { at: 1.6, rider: 'gentry' })] });
  // 馱貨的驢、趕豬進城、趕羊、街上的狗
  new Train(D, { route: 'main', dir: -1, x: -20, z: 27, v: 0.88, lat: 1.2, parts: [M('porter', 'lead', { at: 0, lat: 0.4, stop: 'stand_lead' }), B('donkey', 'sacks', { at: 1.8 }), B('donkey', 'sacks', { at: 3.9, lat: 0.2 })] }); new Train(D, { route: 'main', dir: 1, x: 8, z: -11, v: 0.86, lat: 0.9, parts: [B('donkey', 'sacks', { at: 0 }), M('porter', 'walk2', { at: 1.7, lat: -0.4, hold: ['whip'] })] });
  { const p = [], r = D.r; for (let i = 0; i < 6; i++) p.push(B('pig', null, { at: 0.4 + i * 0.75 + r() * 0.4, lat: (r() - 0.5) * 1.5, sound: null })); p.push(M('farmer', 'walk_staff', { at: 5.8, lat: 0.2, stop: 'stand_staff', hold: ['poleLong'] })); new Train(D, { route: 'citySouth', dir: -1, x: -92, z: 92, v: 0.72, lat: 1.0, parts: p }); } { const p = [], r = D.r; for (let i = 0; i < 7; i++) p.push(B('sheep', null, { at: 0.4 + i * 0.7 + r() * 0.4, lat: (r() - 0.5) * 1.6, sound: null })); p.push(M('farmer', 'walk_staff', { at: 6.4, lat: 0, stop: 'stand_staff', hold: ['poleLong'] })); new Train(D, { route: 'streetField', dir: -1, x: 80, z: -84, v: 0.7, lat: 0.2, parts: p }); }
  for (const [route, x, z, dir] of [['main', -84, 27, 1], ['main', 74, -22, -1], ['cross', -213, 40, -1], ['main', -188, 24, 1], ['west', -72, -10, 1], ['main', 168, 7, -1]]) new Train(D, { route, dir, x, z, v: 1.0, lat: 2.3, parts: [B('dog', null, { sound: 'dog' })] });
}

// ── 城內 ──
function city(D) {
  const { S } = D, r = D.r, list = [], [cx, cz] = [-207.4, 17.8];
  // 說書人圈:裡圈孩子與坐地的,外圈站著的;一位長髯先生在中間比劃
  list.push(['elder', 'argue', cx, cz - 0.2, 0.2, { need: 0.1, alt: ['argue', 'talk2', 'argue2', 'point', 'talk'], hold: ['fanFold'] }]); for (let i = 0; i < 9; i++) { const a = -0.4 + i * 0.52, k = pick2(r, ['townsman', 'townsman', 'gentry', 'porter', 'woman', 'elder']); list.push([k, pick2(r, ['stand', 'stand_fold', 'stand2']), cx + sin(a - 1.9) * 2.0, cz + cos(a - 1.9) * 2.0, a - 1.9 + PI, { need: 0.15 + r() * 0.5, alt: ['stand', 'stand_fold', 'stand2', 'laugh'] }]); } for (let i = 0; i < 7; i++) { const a = 0.1 + i * 0.6; list.push([pick2(r, ['townsman', 'porter', 'traveler', 'gentry', 'monk']), 'stand', cx + sin(a - 1.7) * 2.75, cz + cos(a - 1.7) * 2.75, a - 1.7 + PI, { need: 0.25 + r() * 0.6, alt: ['stand', 'stand_fold', 'stand2', 'laugh'] }]); } for (const a of [-1.2, -0.5, 0.35, 1.1]) list.push(['child', 'stand', cx + sin(a) * 1.35, cz + cos(a) * 1.35, a + PI, { need: 0.3, alt: ['stand', 'point'] }]); emit('storyteller', cx, 4.4, cz, 1);
  // 稅所前為了幾包貨爭起來
  const [tx, tz] = [-174.6, 16.6]; for (const [x, z, a] of [[-0.5, -0.3, 0.2], [0.5, 0.1, 1.4], [-0.1, 0.9, 0.5]]) S.instancer.add('bale', tx + x, nav(D, tx + x, tz + z), tz + z, a, 1); S.instancer.add('balePile', tx + 1.9, nav(D, tx + 1.9, tz - 1.2), tz - 1.2, 0.3, 1); list.push(['official', 'argue', tx - 1.4, tz + 0.6, 1.6, { alt: ['argue', 'point', 'talk'] }], ['porter', 'argue2', tx + 1.5, tz + 0.9, -1.8, { alt: ['argue2', 'argue', 'wave'] }], ['porter', 'point', tx + 0.6, tz + 1.8, -2.6, { alt: ['point', 'argue2', 'talk2'] }], ['townsman', 'write', tx - 1.7, tz - 0.6, 1.2, { hold: ['book'], alt: ['write', 'look'] }]);
  // 剃頭修面:客人坐著,師傅站在後頭
  { const c = cos(0.4), s = sin(0.4), at = (x, z) => [-142.6 + x * c + z * s, 15.6 - x * s + z * c]; const [ax, az] = at(0, 0.1), [bx, bz] = at(-0.05, -0.42); list.push(['townsman', 'sit', ax, az, 0.4, { h: 0.441 }], ['porter', 'cut', bx, bz, 0.4, {}]); }
  // 街角乞兒、問路的、寒暄的
  list.push(['child', 'wave', -201.2, 20.6, 0.4, {}], ['gentry', 'stand_fan', -200.7, 21.7, -2.7, { hold: ['fanFold'] }], ['monk', 'talk', -231.0, 20.4, 0.9, { alt: ['talk', 'stand_fold'] }], ['gentry', 'talk2', -229.9, 21.1, -2.2, { alt: ['talk2', 'stand_behind'] }], ['monk', 'stand_fold', -230.2, 19.7, -0.6, { hold: ['monkPack'] }], ['lady', 'talk', -238.6, 17.6, 0.5, { alt: ['talk', 'stand_fold'] }], ['woman', 'talk2', -237.6, 18.6, -2.4, { alt: ['talk2', 'stand_fold'] }], ['child', 'stand', -238.9, 18.9, 1.6, {}]);
  D.group(list);
}
const pick2 = (r, a) => a[Math.floor(r() * a.length)];

// ── 虹橋上 ──
function bridge(D) {
  const { S } = D, W = (s, l) => bridgeXZ(s, l), list = [], face = BR;
  // 下橋的轎子與上橋的馬頂上了,兩邊的僕從比手畫腳
  const [sx, sz] = W(2.9, -2.05), [hx, hz] = W(-1.9, -2.05), se = cart(D, CT.sedan({ seed: 91 }), { kind: 'sedan' }), ho = beast(D, 'horse', 'saddle', { rider: 'gentry', ride: { opt: { variant: 'merchant' } } });
  D.scenes.push((dt, t, h, ob, mv) => { const off = D.day < 0.25; if (off !== D.off1) { D.off1 = off; se.hide(off); ho?.hide(off); } if (off) return; const u = 0.22 * sin(t * 0.33) + 0.1 * sin(t * 0.71), v = 0.22 * 0.33 * cos(t * 0.33) + 0.071 * cos(t * 0.71), [a, b] = W(2.9 + u, -2.05); se.put(a, b, face + PI, dt, t, face + PI); if ((se.k = (se.k ?? 0) + dt) > 0.4) { se.k = 0; se.go(abs(v) > 0.03 ? 0.3 : 0); } const [c, d] = W(-1.9 - 0.4 * u, -2.05); ho?.put(c, d, face + 0.12 * sin(t * 0.27)); });
  const P = (s, l) => W(s, l); list.push(['porter', 'argue2', ...P(0.2, -1.55), face + PI + 0.3, { alt: ['argue2', 'wave', 'point'], need: 0.2 }], ['porter', 'wave', ...P(0.35, -2.5), face, { alt: ['wave', 'argue', 'point'], need: 0.2 }], ['porter', 'stand_lead', ...P(-1.0, -1.45), face - 0.4, { need: 0.2 }], ['townsman', 'stand2', ...P(1.2, -0.75), face - 1.4, { need: 0.4, alt: ['stand2', 'point', 'laugh'] }], ['townsman', 'talk', ...P(-0.4, -0.55), face - 1.8, { need: 0.5, alt: ['talk', 'stand2', 'point'] }]); D.group(list);
  // 橋頭廣場追逐的孩子
  const pts = [[-20.4, 20.4], [-15.8, 23.6], [-16.8, 28.6], [-21.8, 31.4], [-26.6, 28.6], [-27.0, 23.4]].map(([x, z]) => { for (let i = 0; i < 40 && D.nav.clear(x, z) < 1.1; i++) { const e = 0.4, gx = D.nav.clear(x + e, z) - D.nav.clear(x - e, z), gz = D.nav.clear(x, z + e) - D.nav.clear(x, z - e), l = hypot(gx, gz) || 1; x += gx / l * 0.15; z += gz / l * 0.15; } return [x, z]; }), loop = new Loop(pts, 2), C = loop.L, kids = [0, 1, 2].map(i => D.man('child', i ? 'run' : 'run2', { hold: i === 0 ? ['pinwheel'] : [] })).filter(Boolean); kids.forEach(f => f.walk(f.clip, 2.15, { fade: 0 })); let u = 0; const q = {}, m = { id: 'kids', kind: 'kid', r: 0.6, h: 0.6 };
  D.scenes.push((dt, t, h, ob, mv) => { u = (u + 2.15 * dt) % C; kids.forEach((f, i) => { const p = loop.at((u - i * 1.5 + C) % C, q), o = 0.35 * sin(t * 0.8 + i * 2); f.set(p.x - p.tz * o, nav(D, p.x, p.z), p.z + p.tx * o, atan2(p.tx, p.tz)); f.hide(D.day < 0.5); if (!i) { m.x = f.x; m.y = f.y; m.z = f.z; m.speed = 2.1; mv.push(m); ob.push({ x: f.x, z: f.z, r: 0.35 }); } }); });
}

// ── 郊野的牲口與家禽 ──
function farm(D) {
  const flock = (kind, n, x, z, R) => {
    const L = [], swim = kind === 'goose'; for (let i = 0; i < n; i++) { const b = D.beasts.add(kind, {}); if (!b) break; const a = D.r() * 6.28, d = R * Math.sqrt(D.r()); L.push({ b, x: x + cos(a) * d, z: z + sin(a) * d, yaw: D.r() * 6.28, t: D.r() * 8, go: false }); } if (!L.length) return;
    const V = { hen: 0.35, rooster: 0.35, goose: 0.36 }[kind] ?? 0.5, idle = ['eat', 'eat', 'stand', 'stand', 'sit', 'lie', 'crow'].filter(c => L[0].b.has(c) && !(kind === 'hen' && c === 'crow')); if (kind === 'rooster') L[0].b.c.onEvent = (i, name, o) => name === 'crow' && D.S.sound?.hit('rooster', o.x, o.y + 0.4, o.z);
    D.scenes.push(dt => { const c = D.S.camera.position; if (hypot(c.x - x, c.z - z) > 170) return; for (const o of L) {
      const wet = swim && D.S.ground.y(o.x, o.z) < -0.14; if (wet !== !!o.wet) { o.wet = wet; wet ? o.b.play('swim') : o.go ? o.b.walk(V) : o.b.play('stand'); }
      if ((o.t -= dt) < 0) { o.go = !o.go && D.r() < 0.6; o.t = o.go ? 1.5 + D.r() * 3 : 4 + D.r() * 10; if (o.go) { const a = D.r() * 6.28, d = R * Math.sqrt(D.r()); o.tx = x + cos(a) * d; o.tz = z + sin(a) * d; if (!wet) o.b.walk(V); } else if (!wet) o.b.play(D.pick(idle), { fade: 0.5 }); }
      if (o.go) { const dx = o.tx - o.x, dz = o.tz - o.z; if (hypot(dx, dz) < 0.25) o.t = 0; else { const w = atan2(dx, dz); o.yaw += atan2(sin(w - o.yaw), cos(w - o.yaw)) * min(1, dt * 3); const nx = o.x + sin(o.yaw) * V * dt, nz = o.z + cos(o.yaw) * V * dt; if (D.nav.clear(nx, nz) > 0.2 || (swim && D.S.ground.y(nx, nz) < 0.9)) { o.x = nx; o.z = nz; } else o.t = 0; } }
      wet ? o.b.set(o.x, 0.012 * sin(D.t * 1.7 + o.x * 3), o.z, o.yaw) : o.b.stand(D.nav, o.x, o.z, o.yaw); } });
  };
  flock('hen', 7, 178.6, -2.4, 3.2); flock('rooster', 1, 180.2, -1.6, 3); flock('hen', 6, 131.0, 22.6, 3); flock('hen', 5, 157.0, -26.4, 3); flock('rooster', 1, 156.0, -27, 3); flock('goose', 7, 199.6, 8.6, 3.4); flock('goose', 5, 143.6, 25.6, 3); flock('hen', 5, -97.6, 47.6, 2.6); flock('ox', 2, 168.6, -11.6, 2.4); flock('ox', 1, 119.2, -23.4, 1.4); flock('dog', 1, 172.4, -2.2, 3); flock('donkey', 2, -57.6, 30.6, 0.8); flock('horse', 2, -103.4, 13.6, 1.0); flock('donkey', 1, 108.6, -16.6, 0.8);
  for (const [k, x, z] of [['hens', 178.6, -2.4], ['hens', 131, 22.6], ['ducks', 199.6, 8.6], ['ducks', 143.6, 25.6], ['cow', 168.6, -11.6], ['dog', 172.4, -2.2], ['donkey', -57.6, 30.6], ['horse', -103.4, 13.6]]) emit(k, x, 3, z, 0.8);
}
