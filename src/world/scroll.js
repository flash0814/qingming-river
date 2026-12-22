// 照原畫把每一棟房、每一個攤擺進世界。座標換算見 docs/WORLD.md。
import { Site, stall, board, banner } from './house.js';
import { V3 } from './kit.js';
import { rainbowBridge, cityGate, huanmen } from './landmarks.js';
import { Bastion } from './bastion.js';
import { eatery, shop, dwelling, shed, fence, storeyHouse, waterPavilion, officeGate, templeGate, flatBridge, plankBridge, pagoda, filler, put } from './buildings.js';
import { WALL, BRIDGE, CREEK_BRIDGE, deckY, rng } from './layout.js';

const PI = Math.PI, N = PI, S0 = 0, E = PI / 2, W = -PI / 2;   // 正面朝向:N 朝北、S0 朝南、E 朝東、W 朝西

// 橋面上的小攤:一領蓆棚或一把傘、一張案、地上一塊蓆,深不過一公尺半
function deckStall(s, kind) {
  const r = s.rnd, H = 0.71, um = r() < 0.45; if (um) s.prop(r() < 0.5 ? 'umbrellaOil' : 'umbrellaCloth', -0.2, 0, -0.45, r() * 6, 0.86); else stall(s, { w: 2.2, d: 1.45, h: 2.1, tilt: 0.26 });
  const top = { fruit: ['fruitTray', 'fruitPlum', 'melons'], shoe: ['shoesRow', 'clothFold'], tool: ['toolRow', 'toolRow'], rope: ['ropeCoil', 'sieve'], food: ['trayFood', 'bowlStack', 'teaSet'], cake: ['bunTray', 'cakes', 'trayZong'] }[kind], g = { fruit: ['basketVeg', 'basketRound'], shoe: ['chest', 'basketHand'], tool: ['crate', 'basketHand'], rope: ['ropeCoil', 'basketSquare'], food: ['stoveKettle', 'bucket'], cake: ['basketCake', 'foodBox'] }[kind];
  s.prop('trestle', 0, 0, 0.02, 0, 0.92); top.forEach((n, i) => s.prop(n, (i - (top.length - 1) / 2) * 0.56, H * 0.92, 0.02, (r() - 0.5) * 0.4, 0.86)); g.forEach((n, i) => s.prop(n, (i ? 1 : -1) * 0.95, 0, -0.28 - r() * 0.15, r() * 6, 0.85)); if (kind === 'tool') s.prop('toolMat', 0.1, 0.01, 0.62, 0, 0.72);
  s.spot('keeper', -0.15, 0, -0.52, 0).spot('buyer', 0.3 + r() * 0.3, 0, 0.98, PI).spot('buyer', -0.6 + r() * 0.2, 0, 1.02, PI + 0.2);
}

export function buildScroll(S) {
  const { town, ground } = S, at = (site, x, z, ry = 0, o = {}) => town.place(site, x, z, ry, { foot: site.foot, ...o }), combo = (name, seed, x, z, ry = 0, o = {}, foot = [2.4, 2]) => { const s = new Site(seed), q = put(name, s, o); return at(s, x, z, ry, { foot: q?.w ? [Math.max(foot[0], q.w - 0.4), Math.max(foot[1], q.d - 0.8)] : foot }); };

  // ── C 虹橋與橋頭 ──
  const bry = Math.atan2(-BRIDGE.uz, BRIDGE.ux); at(rainbowBridge(), 0, 0, bry, { y: 0 });
  // 橋面兩側的攤:沿橋軸 s、橫向 l
  const onDeck = (seed, s, l, kind) => { const st = new Site(seed), x = BRIDGE.ux * s - BRIDGE.uz * l, z = BRIDGE.uz * s + BRIDGE.ux * l; deckStall(st, kind); at(st, x, z, bry + (l > 0 ? PI : 0), { y: deckY(s) + 0.02, foot: [2.3, 1.5] }); };
  [[11.8, -2.75, 'fruit'], [13.6, 2.75, 'shoe'], [-11.2, -2.75, 'tool'], [-13.6, 2.75, 'rope'], [-8.2, -2.75, 'food'], [8.4, -2.75, 'cake'], [15.2, -2.75, 'tool'], [-14.6, -2.75, 'fruit'], [-10.2, 2.75, 'cake']].forEach(([s, l, n], i) => onDeck(400 + i, s, l, n));
  for (const s of [-16.8, 16.8]) for (const l of [-4.9, 4.9]) { const x = BRIDGE.ux * s - BRIDGE.uz * l, z = BRIDGE.uz * s + BRIDGE.ux * l; S.instancer.has('windPole') && S.instancer.add('windPole', x, ground.y(x, z), z, 1.2 + l); }
  // 橋西南廣場
  const plaza = [[-13.5, 31.5, 2.7, 'toolStall'], [-9.6, 27.5, 2.9, 'foodTables'], [-19.0, 36.4, PI, 'shoeStall'], [-27.8, 18.2, 0.7, 'produceStall'], [-23.8, 14.6, 0.5, 'produceStall'], [-31.6, 22.4, 1.0, 'teaStall'], [-8.4, 21.8, -2.0, 'flowerStall']];
  plaza.forEach(([x, z, ry, n], i) => { const s = new Site(420 + i); if (n === 'foodTables') { s.prop('umbrellaOil', 0, 0, -0.95); put(n, s, { w: 2.2, d: 1.9 }); } else put(n, s, {}); at(s, x, z, ry, { foot: [3, 2.2] }); });
  // 十千腳店:彩樓、門屋、後面兩層的正廳
  at(huanmen({ w: 8.4, d: 3.8, h: 3.6, tiers: 2, seed: 4, sign: 'shiqian' }), -36.2, 29.8, 0.42, { foot: [9, 5] }); { const s = new Site(440); s.at(0, 0, 0); for (const [n, x, z] of [['lampBoxShiqian', -1.6, 3.0], ['lampBoxShiqian', 1.6, 3.0], ['chazi', -3.2, 3.2], ['chazi', 3.2, 3.2]]) s.prop(n, x, 0, z); s.light(-1.6, 1.4, 3.1, 0.9); s.light(1.6, 1.4, 3.1, 0.9); banner(s, 4.3, 5.4, 1.4, { sign: 'xinjiu', pole: 5.2, w: 1.5, h: 2.6, ry: 0.5 }); s.pop(); at(s, -36.2, 29.8, 0.42, { foot: [1, 1] }); }
  at(storeyHouse(441, { n: 5, bw: 3.1, D: 7.8, h1: 3.4, h2: 3.0 }), -44.0, 19.4, 0.36); at(shop(442, { n: 3, D: 5.2, front: ['lattice', 'open', 'lattice'], awn: false }), -48.6, 30.2, 0.36 + E);
  // 南岸臨河鋪
  at(eatery(450, { n: 4, bw: 3.0, D: 6.4, back: 'mix', flag: 'jiu', awn: { d: 2.4, kind: 'mat' } }), 6.4, 32.0, N + 0.10); at(eatery(451, { n: 4, bw: 3.1, D: 6.8, back: 'mix', sign: 'mian' }), 21.4, 36.6, N - 0.36); at(shop(452, { n: 3, D: 5.6, flag: 'jiu' }), -6.0, 41.4, N + 0.5); at(dwelling(453, { n: 3 }), 12.6, 45.0, N + 0.05, {}); at(dwelling(454, { n: 3 }), 33.0, 46.6, N - 0.34, {}); at(shed(455), 1.6, 47.5, 0.3);
  combo('foodTables', 456, 0.2, 24.6, 0.6, { w: 3, d: 2 }, [3, 2]); { const s = new Site(457); s.prop('umbrellaOil', 0, 0, -0.98); put('foodTables', s, { w: 2.3, d: 2 }); at(s, 13.4, 27.0, 0, { foot: [2.8, 2.4] }); }

  // ── B 碼頭 ──
  // 街北一排,門朝南
  at(eatery(500, { n: 3, D: 6.2, awn: { d: 2.4 }, flag: 'jiu' }), 21.5, -32.2, S0 + 0.05); at(shop(501, { n: 3, goods: 'incenseShop' }), 32.8, -31.4); at(eatery(502, { n: 4, bw: 2.9, D: 6.6, back: 'mix', awn: { d: 2.2, kind: 'reed' }, sign: 'cha' }), 45.2, -31.8); at(shop(503, { n: 3, goods: 'herbShop', sign: 'yaopu' }), 57.4, -31.2);
  at(huanmen({ w: 6.2, d: 2.8, h: 3.2, tiers: 1, seed: 9, sign: 'xiaojiu' }), 69.0, -28.2, 0, { foot: [7, 3.5] }); at(storeyHouse(504, { n: 3, bw: 3.2, D: 6.6, front: ['lattice', 'open', 'lattice'] }), 69.0, -35.4); { const s = new Site(505); banner(s, 0, 4.6, 0, { sign: 'jiu', pole: 3.4, w: 1.0, h: 2.0 }); at(s, 72.4, -27.0, 0.2, { foot: [0.5, 0.5] }); }
  at(eatery(506, { n: 3, D: 6.0, awn: { d: 2.4 } }), 80.4, -31.0); at(shop(507, { n: 3, bw: 3.2, goods: 'paperShop', sign: 'zhima', front: ['counter', 'open', 'counter'] }), 92.8, -29.4, 0.04); at(eatery(508, { n: 3, bw: 3.0, D: 5.8, roof: 'thatch', awn: { d: 2.0 } }), 104.6, -27.6, 0.18);
  // 街與河之間
  at(eatery(520, { n: 4, bw: 3.1, D: 7.0, back: 'open', side: ['open', 'open'], awn: { d: 2.6, kind: 'mat' }, flag: 'jiu', food: 'foodTables' }), 97.4, -7.2, N + 0.28); { const s = new Site(521); s.prop('umbrellaOil', 0, 0, -0.98); put('foodTables', s, { w: 2.3, d: 2 }); at(s, 90.6, -2.2, 0.2, { foot: [2.8, 2.4] }); }
  combo('grainSacks', 522, 85.6, -5.6, 0.3, { n: 26 }, [5, 3]); combo('grainSacks', 523, 80.2, -7.0, -0.4, { n: 14 }, [3.4, 2.4]);
  at(shop(524, { n: 3, bw: 3.3, D: 6.6, front: ['open', 'door', 'counter'], awn: false }), 72.2, -11.6, N); at(dwelling(525, { n: 4, bw: 3.2, D: 6.4, wall: 'plaster', chimney: false }), 59.6, -11.4, N, {}); at(waterPavilion(526, { n: 3, bw: 3.3, D: 5.4 }), 46.0, -6.6, S0, { y: 3.05 }); at(shop(527, { n: 3, D: 5.4, awn: false }), 45.6, -13.8, N); at(eatery(528, { n: 3, D: 5.8, back: 'open' }), 33.0, -12.6, N);
  { const s = new Site(529); put('produceStall', s, {}); at(s, 21.8, -15.0, 0.4, { foot: [2.8, 2.4] }); } combo('produceStall', 530, 26.8, -27.6, 0.1, {}, [3, 2]);
  // 街北第二排與田邊人家
  [[27, -44, 0.1], [40, -45, -0.05], [64, -47, 0.05], [84, -45, 0], [100, -42, 0.15]].forEach(([x, z, r], i) => at(filler(540 + i), x, z, r));

  // ── A 郊野 ──
  at(eatery(600, { n: 3, bw: 3.0, D: 5.6, roof: 'thatch', awn: { d: 2.4 }, flag: 'jiu', side: ['open', 'open'] }), 119.2, -19.4, 0.5); at(dwelling(601, { n: 3, roof: 'thatch', wall: 'clay' }), 127.4, -14.4, 0.35); at(shed(602), 119.4, -26.6, 0.6); { const s = new Site(603); s.prop('roller', 0, 0, 0, 0.4); s.prop('roller', 1.3, 0, 0.5, 1.2); s.prop('millstone', -2.2, 0, -0.8); at(s, 130.6, -7.0, 0.2, { foot: [3, 2] }); }
  at(dwelling(604, { n: 3, D: 5.6, yard: true }), 131.5, 17.4, N - 0.2, {}); at(dwelling(605, { n: 3, D: 5.0 }), 143.0, 17.0, N + 0.1, {}); { const s = new Site(606); fence(s, [[-6, 0], [-3, 2.4], [1.5, 2.9], [6, 1.6]]); put('wellHead', s, { rural: true }); at(s, 137.4, 27.0, 0.1, { foot: [1, 1] }); }
  at(dwelling(610, { n: 3, roof: 'thatch', wall: 'clay', yard: true, porch: true }), 176.0, -8.6, 0.12); at(dwelling(611, { n: 3, D: 5, roof: 'tile', wall: 'clay' }), 184.4, -17.2, -0.1); at(dwelling(612, { n: 2, roof: 'thatch', wall: 'clay' }), 189.0, -5.4, 0.35); at(shed(613, { n: 3 }), 168.4, -17.0, 0.5); combo('woodPile', 614, 183.0, -4.4, 0.4); { const s = new Site(615); s.prop('roller', 0, 0, 0, 1.2); s.prop('hay', -3, 0, -1); s.prop('hay', -5.4, 0, 0.6, 1, 0.8); at(s, 178.6, 1.6, 0, { foot: [2, 2] }); }
  at(dwelling(616, { n: 3, roof: 'thatch', wall: 'clay', yard: true }), 156.4, -33.0, 0.3); at(dwelling(617, { n: 2, roof: 'thatch', wall: 'clay' }), 214.6, -30.4, -0.3); at(dwelling(618, { n: 3, roof: 'thatch', wall: 'clay' }), 172.0, 46.0, N - 0.4, {}); { const b = CREEK_BRIDGE; at(plankBridge({ L: b.half * 2, W: b.w * 2, y: b.y - 0.08, rise: b.rise }), b.x, b.z, Math.atan2(-b.uz, b.ux), { y: 0 }); }

  // ── D 河灣 ──
  // 西岸茶肆,一面臨河、一面臨街
  at(eatery(700, { n: 4, bw: 3.0, D: 7.0, back: 'open', sign: 'cha', awn: { d: 2.2, kind: 'reed' } }), -63.4, 13.6, E - 0.10); at(eatery(701, { n: 3, D: 6.4, back: 'open' }), -63.8, -3.8, W + PI); at(shop(702, { n: 3, D: 6 }), -64.8, -18.0, W); at(dwelling(703, { n: 3 }), -66.2, -31.4, W, {}); at(dwelling(704, { n: 3, D: 5.6 }), -67.4, -46.0, W, {}); at(filler(705), -68.0, -61.0, W);
  // 西街西側,門朝東
  at(eatery(710, { n: 4, bw: 3.1, D: 7.4, back: 'mix', side: ['open', 'plaster'], awn: { d: 2.2, kind: 'mat' }, sign: 'cha', flag: 'cha' }), -85.0, 16.4, S0 + 0.08); at(shop(711, { n: 3, D: 6 }), -83.2, 0.6, E); at(shop(712, { n: 3, D: 6 }), -83.0, -13.4, E); at(eatery(713, { n: 3, awn: { d: 2 } }), -83.0, -27.4, E); at(filler(714), -84.0, -42.0, E); at(filler(715), -85.0, -56.0, E); at(filler(716), -86.0, -71.0, E); at(filler(717), -69.0, -76.0, W);
  // 十字路口
  combo('wheelwright', 720, -66.8, 24.6, -0.5, {}, [4.4, 3]); at(shop(721, { n: 3, D: 5.6, front: ['open', 'open', 'door'], awn: false }), -61.0, 27.6, 0.36); at(eatery(722, { n: 3, D: 6.2, awn: { d: 2.2 }, flag: 'jiu' }), -64.6, 47.0, N + 0.32); at(shop(723, { n: 4, bw: 3.0, D: 6.4, sign: 'kedian' }), -80.4, 43.4, N + 0.16); at(eatery(724, { n: 3, D: 6.2, back: 'mix' }), -47.4, 52.4, N + 0.35); at(shop(725, { n: 3, D: 5.8 }), -31.0, 49.4, N + 0.55); at(filler(726), -56.6, 60.0, 0.3); at(filler(727), -73.0, 58.0, 0.1); at(filler(728), -40, 65, 0.4);

  // ── E 柳道 ──
  { const s = new Site(730); put('fortuneBooth', s, {}); for (const [n, x] of [['shenke', -1.2], ['kanming', 0], ['jueyi', 1.2]]) board(s, n, x, 1.75, 1.3, { w: 0.34, h: 0.95 }); at(s, -95.4, 15.8, 0.1, { foot: [4, 3] }); }
  at(officeGate(731), -107.4, 7.2, 0.02, {}); at(storeyHouse(732, { n: 5, bw: 3.2, D: 7.4, red: true, hip: true, h1: 3.8 }), -107.4, -9.2, 0.02); at(templeGate(733), -121.0, -22.0, 0.18); at(filler(734), -93.0, -2.0, 0); at(shop(735, { n: 3, D: 6, sign: 'xiaojiu' }), -94.4, 38.4, N + 0.06); at(eatery(736, { n: 4, D: 6.6, awn: { d: 2.2 } }), -110.0, 38.0, N); at(dwelling(737, { n: 3, yard: false }), -100.6, 53.4, 0.06, {}); at(filler(738), -114.0, 54.0, 0); combo('flowerStall', 739, -117.4, 15.6, 0.5, {}, [2.6, 2]); { const s = new Site(740); put('produceStall', s, {}); at(s, -114.0, 16.4, 0.1, { foot: [2.8, 2.4] }); } { const s = new Site(741); s.prop('umbrellaCloth', 0, 0, -0.98); put('foodTables', s, { w: 2.3, d: 2 }); at(s, -119.6, 31.6, N, { foot: [2.8, 2.4] }); }

  // ── F 城門 ──
  at(flatBridge(), -131.0, 24, 0, { y: 0 }); at(cityGate(), WALL.gateX, WALL.gateZ, E, { y: 3.02, foot: [1, 1], solo: 'gate' }); S.bastion = new Bastion(S).build(); town.solids.push({ x: WALL.gateX, z: WALL.gateZ - 9.5, ry: 0, w: 18, d: 13 }, { x: WALL.gateX, z: WALL.gateZ + 9.5, ry: 0, w: 18, d: 13 });
  { const s = new Site(750); s.prop('umbrellaClothTilt', 0, 0, -0.5, 0.2); s.prop('stoolSquare', 0, 0, 0.1); s.prop('chest', 0.95, 0, -0.35, 0.3, 0.9); s.prop('basinClay', 0.95, 0.46, -0.35); s.prop('bucket', 1.25, 0, 0.25); s.prop('benchLong', -1.3, 0, 0.2, PI / 2); at(s, -142.6, 15.6, 0.4, { foot: [2.4, 2] }); }

  // ── G 城內 ──
  at(shop(800, { n: 3, bw: 3.2, D: 6.6, sign: 'shui', front: ['open', 'open', 'lattice'], awn: false, goods: 'grainSacks' }), -174.6, 11.6); at(shop(801, { n: 3, bw: 2.9, D: 6, front: ['open', 'open', 'counter'], goods: 'bowShop', awn: false }), -185.0, 11.8); { const s = new Site(802); put('wineShop', s, { w: 3 }); at(s, -179.6, 16.8, 0, { foot: [2.4, 1.6] }); }
  // 孫羊正店:三層彩樓歡門,後有高樓
  at(huanmen({ w: 10.2, d: 4.2, h: 4.0, tiers: 3, flowers: true, seed: 8, sign: 'zhengdian' }), -195.6, 13.4, 0, { foot: [11, 5] }); { const s = new Site(803); for (const x of [-4.4, -1.6, 1.6, 4.4]) s.prop('lanternGardenia', x, 3.35, 2.6); for (const x of [-3.4, 3.4]) { s.prop(x < 0 ? 'lampBoxZheng' : 'lampBoxXiang', x, 0, 3.4); s.light(x, 1.4, 3.6, 1); s.prop('chazi', x * 1.32, 0, 3.8); } for (const x of [-4.4, -1.6, 1.6, 4.4]) s.light(x, 3.0, 2.8, 0.9); board(s, 'xianglao', -5.4, 2.0, 2.6, { w: 0.5, h: 1.5 }); board(s, 'sunyang', 5.4, 2.0, 2.6, { w: 0.5, h: 1.7 }); banner(s, 5.6, 6.2, 2.0, { sign: 'sunyang', pole: 5.6, w: 1.5, h: 3.0 }); at(s, -195.6, 13.4, 0, { foot: [1, 1] }); }
  at(storeyHouse(804, { n: 5, bw: 3.5, D: 9, h1: 4.0, h2: 3.5, red: true, hip: true }), -195.6, 2.4, 0); at(storeyHouse(805, { n: 3, bw: 3.2, D: 7, red: true }), -181.6, -3.6, 0);
  // 街角肉鋪與說書
  at(shop(806, { n: 2, bw: 3.2, D: 6.4, front: ['open', 'open'], goods: 'meatShop', sign: 'jinliu', awn: false }), -205.6 + 0.0, 12.0 + 40.0 * 0, 0, {});
  at(storeyHouse(810, { n: 3, bw: 3.2, D: 7, sign: 'liujia' }), -223.6, 9.6, 0); { const s = new Site(811); put('incenseShop', s, { w: 4 }); at(s, -223.6, 15.6, 0, { foot: [4, 1.6] }); } at(shop(812, { n: 3, D: 6, sign: 'luojin' }), -205.8, -4.6, W, {}); at(shop(813, { n: 3, D: 6, sign: 'yangjia', goods: 'herbShop' }), -220.8, -6.0, E, {}); at(filler(814), -206.4, -20, W); at(filler(815), -221.4, -22, E); at(filler(816), -206.6, -36, W); at(filler(817), -221.6, -38, E);
  combo('wellHead', 820, -234.4, 15.4, 0, {}, [4.6, 4]); at(shop(821, { n: 4, bw: 3.1, D: 7, front: ['lattice', 'open', 'open', 'lattice'], goods: 'herbShop', awn: false, sign: 'jixiang' }), -245.4, 11.2, 0); { const s = new Site(822); board(s, 'zhao', 0, 3.15, 0, { w: 2.6, h: 0.62, tint: [0.42, 0.34, 0.22] }); board(s, 'lizhong', 5.4, 1.75, 1.2, { w: 0.46, h: 2.4, post: true }); at(s, -245.4, 15.2, 0, { foot: [1, 1] }); }
  // 街南
  at(shop(830, { n: 4, D: 6.4 }), -176.0, 37.8, N); at(dwelling(831, { n: 4, D: 6, chimney: false }), -190.6, 38.4, N, {}); at(storeyHouse(832, { n: 4, bw: 3.0, D: 7, sign: 'jiuzhu' }), -203.0, 39.2, N); at(shop(833, { n: 3, D: 6, flag: 'jiu' }), -223.2, 37.6, N); { const s = new Site(834); board(s, 'jie', 1.2, 1.7, 1.5, { w: 0.5, h: 0.6 }); put('fortuneBooth', s, {}); at(s, -232.4, 33.2, N, { foot: [3.4, 2.8] }); } at(eatery(835, { n: 4, D: 6.6, awn: { d: 2 } }), -245.0, 38.6, N); at(shop(836, { n: 3, D: 6 }), -260.4, 37.6, N); at(shop(837, { n: 3, D: 6 }), -261.4, 11.2, 0); at(shop(838, { n: 4, D: 6 }), -277, 11.2, 0); at(eatery(839, { n: 4, D: 6.4 }), -277, 38.4, N);
  // 城內其餘街坊
  const r = rng(9), free = (x, z) => S.town.solids.every(s => Math.hypot(s.x - x, s.z - z) > (Math.max(s.w, s.d) + 11) / 2) && ground.field('road', x, z) > 5.5 && ground.field('path', x, z) > 4 && ground.field('river', x, z) > 9 && ground.field('moat', x, z) > 12;
  for (let z = -100; z < 120; z += 12.4) for (let x = -306; x < -172; x += 14.6) { const a = x + (r() - 0.5) * 3, b = z + (r() - 0.5) * 2.4; if (Math.abs(b - 24) < 22 || r() < 0.12 || ground.field('wallD', a, b) < 21 || !free(a, b)) continue; at(filler(900 + Math.floor(r() * 9000)), a, b, (r() < 0.72 ? (b < 24 ? 0 : PI) : (r() < 0.5 ? E : W)) + (r() - 0.5) * 0.05); }
  // 城外零星人家
  for (const [x, z, ry] of [[-34, 78, 0.2], [-22, 92, -0.3], [-64, 74, 0.1], [-88, 76, 0], [-96, -36, 0.1], [-101, -58, 0], [-58, -100, 0.4], [4, -52, 0.2], [14, -96, 0], [46, -84, 0.1], [76, -96, 0.2], [124, -76, 0.1], [140, -118, 0], [184, -78, 0.2], [226, -70, 0], [232, 16, 0.4], [216, 78, 0.2], [96, 88, 0.3], [70, 92, 0.1], [36, 92, 0], [146, -160, 0.1], [90, -150, 0]]) if (free(x, z)) at(r() < 0.55 ? dwelling(1500 + Math.floor(r() * 5000), { n: 3, roof: 'thatch', wall: 'clay' }) : filler(1500 + Math.floor(r() * 5000)), x, z, ry);
  at(pagoda(), -262, -205, 0.2, { y: 3 });
  return { };
}
