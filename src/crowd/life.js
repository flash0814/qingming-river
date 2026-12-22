// 編排:路網、行人、店客、牲口、船與各幕情節,以及給聲場用的描述。
import { People } from './people.js';
import { Nav, buildRoutes, bridgeSL } from './nav.js';
import { Walkers } from './walkers.js';
import { Carry } from './carry.js';
import { Beasts } from './beasts.js';
import { Director } from './scenes.js';
import { stage, BLOCKS, EMITTERS } from './story.js';
import { Foley } from './foley.js';
import { rng } from '../world/layout.js';

// 挑、扛、頂、提:[機率, 東西, 走路動作]。clip 為 null 就照平常走,只是手上或背上多一件
const LOAD = {
  porter: [[0.20, 'poleBaskets', 'pole'], [0.06, 'poleBuckets', 'pole'], [0.08, 'poleWood', 'pole'], [0.08, 'poleFood', 'pole'], [0.07, 'sackShoulder', 'sack'], [0.07, 'trayHead', 'headload'], [0.12, 'bundleBack', null], [0.05, 'boxHand', null], [0.04, 'bucketHand', null]],
  farmer: [[0.28, 'poleBaskets', 'pole'], [0.18, 'poleWood', 'pole'], [0.16, 'bundleBack', null]], traveler: [[0.6, 'bundleBack', null]], monk: [[0.5, 'monkPack', null]], woman: [[0.24, 'basketArm', null]], townsman: [[0.05, 'boxHand', null], [0.05, 'umbrellaShut', null], [0.05, 'basketArm', null], [0.04, 'balloonGourd', null]], child: [[0.16, 'pinwheel', null]], elder: [[0.10, 'balloonGourd', null]],
};

export async function createLife(S, { onStep = () => {} } = {}) {
  const people = new People(S), beasts = new Beasts(S); await Promise.all([people.load(), beasts.load(['donkey', 'horse', 'ox', 'camel', 'pig', 'dog', 'sheep', 'hen', 'rooster', 'goose'])]); await onStep();
  const trunks = (S.plants?.trunks ?? []).map(([x, z, r]) => [x, z, Math.max(0.3, r * 0.8)]), nav = new Nav(S, [...trunks, ...BLOCKS]), routes = buildRoutes(), W = new Walkers(S, people, nav, routes), carry = (W.carry = new Carry(S, people)), r = rng(4242), M = routes.main, sx = x => M.near(x, x > 112 ? 4 : x > 12 ? -22 : 24);
  const life = { people, beasts, nav, routes, W, carry, movers: [], emitters: EMITTERS }, pick = a => a[Math.floor(r() * a.length)], D = (life.director = new Director(S, life)); S.life = life; stage(D); await onStep();
  // ── 行人:各段的密度照原畫 ──
  const zones = [['main', sx(-300), sx(-168), 78], ['main', sx(-168), sx(-118), 40], ['main', sx(-118), sx(-60), 66], ['main', sx(-62), sx(-8), 92], ['main', sx(-12), sx(12), 32], ['main', sx(10), sx(112), 96], ['main', sx(112), sx(228), 18], ['west', 4, 90, 36], ['cross', 40, 220, 44], ['south', 4, 70, 16], ['levee', 4, 70, 9], ['south2', 4, 70, 10], ['field2', 5, 60, 4], ['field1', 4, 60, 5]], night = [];
  const load = kind => { let q = r(); for (const [p, name, clip] of LOAD[kind] ?? []) if ((q -= p) < 0) return clip ? { load: { clip, speed: 1.12, halt: clip === 'pole', hold: f => carry.give(f, name) } } : { hold: name }; return {}; };
  for (const [route, a, b, n] of zones) {
    const rural = route.startsWith('field') || (route === 'main' && a > sx(110)), city = route === 'cross' || (route === 'main' && b < sx(-160)); for (let i = 0; i < n; i++) {
      const q = r(), kind = rural ? pick(['farmer', 'farmer', 'traveler', 'porter', 'elder', 'woman']) : q < 0.40 ? 'townsman' : q < 0.62 ? 'porter' : q < 0.76 ? 'woman' : q < (city ? 0.92 : 0.84) ? 'gentry' : q < 0.95 ? 'elder' : q < 0.98 ? 'traveler' : 'monk', s = a + (b - a) * r(), dir = r() < 0.5 ? 1 : -1, span = 24 + r() * 60, o = W.add({ route, s, dir, kind, range: [Math.max(1, Math.max(a, s - span)), Math.min(routes[route].L - 1, Math.min(b, s + span))], ...load(kind) }); if (!o) continue;
      if (o.need < 0.12 && !o.load && !rural) { carry.give(o.f, 'lanternHand', { clip: 'lead' }); o.lamp = o.f.held.at(-1); if (o.lamp?.type === 'lanternHand') { o.f.c.show(o.lamp, false); night.push(o); } }
      if (r() < 0.26 && kind !== 'porter') { const k2 = kind === 'woman' ? pick(['woman', 'child', 'townsman']) : kind === 'gentry' ? pick(['gentry', 'porter', 'gentry']) : pick(['townsman', 'woman', 'child', 'townsman']); const f = W.add({ route, s, dir, kind: k2, lead: o, off: [0.2 + r() * 0.5, (r() < 0.5 ? -1 : 1) * (0.62 + r() * 0.2)], speed: o.v, hold: k2 === 'child' && r() < 0.3 ? 'pinwheel' : null }); if (f) f.need = o.need; } } }
  // ── 定點的人 ──
  W.station(S.town.spots, t => t.kind.startsWith('rail') ? 0.92 : t.kind === 'keeper' || t.kind === 'work' ? 0.95 : t.guard || t.monk ? 1 : 0.62);
  S.log('人', people.count, '行人', W.w.length, '定點', W.fixed.length, '牲畜', beasts.list.length, '船', D.vessels.length, '隊伍', D.trains.length, 'nav', nav.ms.toFixed(0) + 'ms');

  let dark = null; life.update = (dt, time) => {
    const h = S.day.hour, n = h > 18.4 || h < 5.4; if (n !== dark) { dark = n; for (const o of night) { o.f.c.show(o.lamp, n); o.day ??= o.gait; o.gait = n ? 'lead' : o.day; if (o.state === 'go') o.f.walk(o.gait, o.v); } }
    D.update(dt, time, h); W.update(dt, time, h); people.update(dt, S.camera); beasts.update(dt, S.camera);
  }; S.addTick(life.update); life.world = soundWorld(S, life); const foley = new Foley(S, life); S.addTick(() => foley.update()); return life;
}

// 給聲場:人群密度(八公尺一格)、固定音源、移動音源、樹
function soundWorld(S, life) {
  const C = 8, NX = 82, NZ = 52, X0 = -328, Z0 = -248, a = new Float32Array(NX * NZ), b = new Float32Array(NX * NZ), E = [...EMITTERS], add = (kind, x, y, z, gain = 1) => E.push({ kind, x, y, z, gain, id: E.length }), CR = { wheel: 'carpenter', plane: 'carpenter', butcher: 'butcher', draw: 'well', cook: 'fry', buns: 'stove', tea: 'stove', chop: 'carpenter' }; let k = 0;
  for (const t of S.town.spots) { if (CR[t.craft] && !E.some(e => e.kind === CR[t.craft] && Math.hypot(e.x - t.x, e.z - t.z) < 7)) add(CR[t.craft], t.x, t.y + 0.9, t.z, t.craft === 'cook' ? 0.6 : 0.9); else if (t.kind === 'keeper' && k++ % 6 === 0) add('vendor', t.x, t.y + 1.5, t.z, 0.8); }
  for (const [x, z, g] of [[-44, 19.4, 1], [-195.6, 2.4, 1], [69, -35.4, 0.9], [-223.6, 9.6, 0.8], [-203, 39.2, 0.8], [21.4, 36.6, 0.6], [45.2, -31.8, 0.6]]) add('tavern', x, 5, z, g); for (const [x, z] of [[6.4, 32], [97.4, -7.2], [-63.4, 13.6], [-85, 16.4], [80.4, -31], [33, -12.6], [-64.6, 47], [-110, 38], [116.6, -17.8]]) add('tea', x, 4, z, 0.8);
  add('temple', -121, 5, -22, 1); add('chime', -157, 13, 24, 1); add('chime', -262, 30, -205, 1); for (const t of S.plants?.trees ?? []) if (t.kind === 'bamboo') add('bamboo', t.x, t.y + 3, t.z, 0.8); for (const [x, z] of [[-34.6, 32], [69, -27], [-195, 16], [21.5, -28], [-85, 21]]) add('flag', x, 6, z, 0.7); for (const [x, z] of [[204, 8], [188, 46], [-130, 62], [-128, -44], [150, 92]]) add('frogs', x, 1, z, 0.9); add('brook', 205.6, 0.6, -1, 1); add('kids', 137, 4, 24, 0.5); add('dog', -92, 3.5, 44, 0.8); add('dog', 30, 3.5, 46, 0.8); add('hens', -36, 3, 74, 0.7);
  let next = 0; const W = { hour: 8, hourly: true, emitters: E, movers: () => life.movers, trees: (S.plants?.trees ?? []).map(t => [t.x, t.z, t.h]), density: (x, z) => { const i = Math.floor((x - X0) / C), j = Math.floor((z - Z0) / C); return i < 0 || j < 0 || i >= NX || j >= NZ ? 0 : b[j * NX + i]; },
    tick(dt) { W.hour = S.day.hour; next -= dt; if (next > 0) return; next = 0.6; a.fill(0); for (const f of life.people.list) { if (f.c.items[f.i].hide) continue; const i = Math.floor((f.x - X0) / C), j = Math.floor((f.z - Z0) / C); if (i > 0 && j > 0 && i < NX - 1 && j < NZ - 1) a[j * NX + i]++; } for (let j = 1; j < NZ - 1; j++) for (let i = 1; i < NX - 1; i++) { const q = j * NX + i; b[q] = Math.min(1, (a[q] * 0.4 + (a[q - 1] + a[q + 1] + a[q - NX] + a[q + NX]) * 0.11 + (a[q - NX - 1] + a[q - NX + 1] + a[q + NX - 1] + a[q + NX + 1]) * 0.04) / 9); } } };
  return W;
}
