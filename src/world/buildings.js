// 原畫裡各類房屋的產生器。回傳 Site(正面 +Z)與基地大小 foot。擺放在 scroll.js。
import * as THREE from 'three/webgpu';
import { V3 } from './kit.js';
import { Site, T, PANEL, frame, roofGable, roofHip, plinth, canopy, board, banner, rail, ridge } from './house.js';
import { dougong, huanmen } from './landmarks.js';
import * as P from './props.js';

const RED = ['timber', [1.22, 0.60, 0.44]], pick = (r, a) => a[Math.floor(r() * a.length)];
// 擺放碼用「可用的寬深」說話,道具組合用自己的參數,這裡對起來
const COUNTER = [['clothBolts', 'clothFold', 'clothBolts', 'clothFold'], ['jarSmall', 'wineBottles', 'jarSmall', 'wineEwer'], ['cakes', 'trayFood', 'bowlStack', 'cakes'], ['incenseGoods', 'incenseBurner', 'scrolls'], ['basketRound', 'sieve', 'basketHand', 'basketRound'], ['fruitTray', 'fruitPlum', 'melons'], ['books', 'scrolls', 'deskSet', 'paperGoods'], ['shoesRow', 'shoesRow']];
const ADAPT = {
  toolStock: (s, r) => { s.prop('counter', 0, 0, 0.5); s.prop('clothBolts', -0.3, 0.946, 0.48, 0.1, 0.95); s.prop('clothFold', 0.45, 0.946, 0.5, -0.1, 0.95); s.prop('shelfCloth', 0, 0, -1.2); s.prop('chest', 1.1, 0, -0.6, 0.2, 0.9); s.spot('keeper', 0.1, 0, -0.1, 0).spot('buyer', -0.4, 0, 1.25, Math.PI); },
  foodTables: (s, r, { w = 4.1, d = 2, x = 0, z = 0, ...o } = {}) => { const cols = Math.max(1, Math.floor(w / 1.95)), rows = Math.max(1, Math.floor(d / 1.75)); s.at(x, 0, z); P.foodTables(s, r, { cols, rows, gapX: Math.min(2.5, Math.max(1.95, w / cols)), gapZ: Math.min(2.3, Math.max(1.8, d / rows)), square: !!o.fine, tea: !!o.tea }); s.pop(); },
  teaStall: (s, r, o = {}) => o.indoor ? P.kitchen(s, r) : P.teaStall(s, r, o),
  counterGoods: (s, r, { w = 2.6 } = {}) => { const L = pick(r, COUNTER), n = Math.max(1, Math.floor(w / 0.72)); for (let i = 0; i < n; i++) if (r() < 0.86) s.prop(L[i % L.length], (i - (n - 1) / 2) * w / n + (r() - 0.5) * 0.08, 0.935, 0.12, (r() - 0.5) * 0.3, 0.9); },
};
export const put = (name, s, o) => { const f = ADAPT[name] ?? P[name]; if (f) return f(s, s.rnd, o); if (!put.miss?.has(name)) { (put.miss ??= new Set()).add(name); console.log('props 還沒有', name); } };

// 四面披檐:二層以下的一圈腰檐
export function skirtRoof(s, { L, D, y, over = 1.25, drop = 0.62, sides = 'fblr' }) {
  const g = s.main, HX = L / 2, HZ = D / 2, len = Math.hypot(over, drop), F = (sd, a, t) => V3(sd * a, y - drop * t - 0.10 * t * (1 - t), sd * (HZ + over * t)), S = (sd, a, t) => V3(sd * (HX + over * t), y - drop * t - 0.10 * t * (1 - t), -sd * a);
  for (const [k, sd] of [['f', 1], ['b', -1]]) if (sides.includes(k)) { s.slope({ pos: (a, t) => F(sd, a, t), range: t => [-(HX + over * t), HX + over * t], len, seed: 70 + sd }); g.mat('planks', [0.62, 0.55, 0.50], 0.05); g.sheet((u, v) => F(sd, (u * 2 - 1) * (HX + over * v), v).add(V3(0, -0.05, 0)), 6, 3, { uvS: [L, len] }); }
  for (const [k, sd] of [['r', 1], ['l', -1]]) if (sides.includes(k)) { s.slope({ pos: (a, t) => S(sd, a, t), range: t => [-(HZ + over * t), HZ + over * t], len, seed: 80 + sd }); g.mat('planks', [0.62, 0.55, 0.50], 0.05); g.sheet((u, v) => S(sd, (u * 2 - 1) * (HZ + over * v), v).add(V3(0, -0.05, 0)), 5, 3, { uvS: [D, len] }); }
  for (const a of [-1, 1]) for (const b of [-1, 1]) if ((b > 0 ? sides.includes('f') : sides.includes('b')) && (a > 0 ? sides.includes('r') : sides.includes('l'))) ridge(s, [0, 0.5, 1].map(t => V3(a * (HX + over * t), y - drop * t + 0.05, b * (HZ + over * t))), { w: 0.14, h: 0.10, layers: 1 });
  g.mat(...T.beam); for (const b of [-1, 1]) { g.beam(V3(-HX - over, y - drop - 0.07, b * (HZ + over - 0.03)), V3(HX + over, y - drop - 0.07, b * (HZ + over - 0.03)), 0.05, 0.08); } for (const a of [-1, 1]) g.beam(V3(a * (HX + over - 0.03), y - drop - 0.07, -HZ - over), V3(a * (HX + over - 0.03), y - drop - 0.07, HZ + over), 0.05, 0.08); return s;
}

// 食肆茶坊:前面敞開,擺滿桌凳
export function eatery(seed, { n = 3, bw = 3.1, D = 6.4, h = 3.0, roof = 'tile', back = 'plaster', side = null, awn = null, sign = null, flag = null, rise = null, food = 'foodTables', kitchen = true } = {}) {
  const s = new Site(seed), r = s.rnd, L = n * bw, ph = 0.16; plinth(s, L, D, ph, { pad: 0.3, mat: r() < 0.5 ? 'rammed' : 'brick' }); s.at(0, ph, 0);
  frame(s, { n, bw, D, h, front: 'open', back: Array.isArray(back) ? back : Array.from({ length: n }, () => back === 'mix' ? pick(r, ['plaster', 'lattice', 'blind']) : back), side: side ?? [pick(r, ['plaster', 'open', 'blind']), pick(r, ['plaster', 'open', 'boards'])] }); roofGable(s, { L, D, y: h, rise: rise ?? D * 0.29, kind: roof, seed });
  for (let i = 0; i < n; i++) if (r() < 0.45) { s.at(-L / 2 + i * bw + 0.1, 0, D / 2 + 0.02); PANEL.blind(s, bw - 0.2, h - 0.5); s.pop(); }
  put(food, s, { w: L - (kitchen ? bw : 0.8) - 0.4, d: D - 1.4, x: kitchen ? -bw / 2 : 0, z: 0.2 }); if (kitchen) { s.at(L / 2 - bw / 2, 0, -D / 2 + 1.6); put('teaStall', s, { indoor: true }); s.pop(); s.smoke(L / 2 - bw / 2, h + D * 0.29 + 0.9, -0.6, 0.8); }
  if (awn) { const w = awn.w ?? L; canopy(s, { L: w, x: awn.x ?? 0, z: D / 2 + 0.05, y: h - 0.28, depth: awn.d ?? 2.4, kind: awn.kind ?? 'mat', n: Math.max(1, Math.round(w / 3.2)) }); s.at(awn.x ?? 0, -ph, D / 2 + (awn.d ?? 2.4) / 2 + 0.2); put('foodTables', s, { w: w - 0.5, d: (awn.d ?? 2.4) - 0.5 }); s.pop(); }
  if (sign) board(s, sign, -L / 2 + 0.55, h * 0.60, D / 2 + 0.24, { w: 0.44, h: Math.min(1.7, 0.45 * (sign.length > 5 ? 3.6 : 2.9)) }); if (flag) banner(s, L / 2 - 0.2, h - 0.15, D / 2 + 0.3, { sign: flag, pole: 2.7, h: 1.7, w: 0.62 }); for (let i = 0; i < n; i++) if (r() < 0.6) { s.prop('lanternPaper', -L / 2 + (i + 0.5) * bw, h - 0.62, D / 2 - 0.25); s.light(-L / 2 + (i + 0.5) * bw, h - 0.85, D / 2 - 0.25, 0.8); } s.light(0, h - 0.7, 0, 0.7); s.pop(); s.foot = [L + 0.8, D + 0.8]; return s;
}

const STOCK = ['incenseShop', 'wineShop', 'paperShop', 'herbShop', 'bowShop', 'grainSacks', 'toolStock'];
// 店鋪:一間櫃檯、其餘板門或直櫺窗。goods:店裡的貨(props 的組合名)
export function shop(seed, { n = 3, bw = 3.1, D = 6, h = 3.05, goods, sign = null, flag = null, front = null, awn = true, roof = 'tile', tint = T.col } = {}) {
  const s = new Site(seed), r = s.rnd, L = n * bw, ph = 0.24; plinth(s, L, D, ph); s.at(0, ph, 0); const F = front ?? Array.from({ length: n }, (_, i) => i === Math.floor(n / 2) ? 'door' : pick(r, ['counter', 'counter', 'lattice', 'open']));
  frame(s, { n, bw, D, h, front: F, back: Array.from({ length: n }, () => pick(r, ['plaster', 'plaster', 'lattice'])), side: ['plaster', pick(r, ['plaster', 'boards'])], tint }); roofGable(s, { L, D, y: h, rise: D * 0.30, kind: roof, seed });
  F.forEach((f, i) => { const x = -L / 2 + (i + 0.5) * bw; if (f === 'counter') { s.at(x, 0, D / 2); put('counterGoods', s, { w: bw - 0.4 }); s.pop(); s.spot('keeper', x, 0, D / 2 - 0.75, 0); } if (awn && f !== 'lattice') canopy(s, { L: bw - 0.1, x, z: D / 2 + 0.06, y: h - 0.30, depth: 1.5, drop: 0.42, kind: r() < 0.6 ? 'mat' : 'reed', n: 1 }); }); if (goods) { s.at(0, 0, -0.4); put(goods, s, { w: L - 0.8, d: D - 1.6 }); s.pop(); } else if (goods === undefined) { let last = ''; F.forEach((f, i) => { if (f !== 'open') return; let k = pick(r, STOCK); if (k === last) k = pick(r, STOCK); last = k; s.at(-L / 2 + (i + 0.5) * bw, 0, -0.5); put(k, s, {}); s.pop(); }); for (const e of [-1, 1]) if (r() < 0.6) { s.at(e * (L / 2 - 1.5), 0, -D / 2 + 0.55); put('marketClutter', s, { w: 2.2 }); s.pop(); } }
  if (sign) { const w = sign.length > 5 ? 0.46 : 0.42; s.at(-L / 2 + bw + 0.0, -ph, D / 2 + 1.15); board(s, sign, 0, 1.75, 0, { w, h: 2.35, post: true, ry: 0.0 }); s.pop(); } if (flag) banner(s, L / 2 - 0.3, h - 0.1, D / 2 + 0.3, { sign: flag, pole: 2.6, h: 1.6, w: 0.6 }); s.prop('lanternPaper', 0, h - 0.62, D / 2 + 0.55); s.light(0, h - 0.85, D / 2 + 0.55, 0.8); s.light(0, h - 0.8, 0, 0.6); s.pop(); s.foot = [L + 1, D + 1]; return s;
}

// 民居。thatch 茅舍、tile 瓦房;yard 籬笆小院
export function dwelling(seed, { n = 3, bw = 2.9, D = 5.2, h = 2.7, roof = 'tile', wall = null, yard = false, porch = false, chimney = true } = {}) {
  const s = new Site(seed), r = s.rnd, L = n * bw, w = wall ?? (roof === 'thatch' ? 'clay' : 'plaster'); plinth(s, L, D, 0.18, { mat: 'rammed', pad: 0.3 }); s.at(0, 0.18, 0);
  frame(s, { n, bw, D, h, front: Array.from({ length: n }, (_, i) => i === (n >> 1) ? 'door' : r() < 0.7 ? 'lattice' : w), back: Array.from({ length: n }, () => r() < 0.3 ? 'lattice' : w), side: [w, w], r: 0.105 }); roofGable(s, { L, D, y: h, rise: D * (roof === 'thatch' ? 0.40 : 0.29), kind: roof, gable: w, seed, over: roof === 'thatch' ? 0.8 : 0.9 });
  if (porch) canopy(s, { L: L * 0.7, z: D / 2 + 0.05, y: h - 0.25, depth: 1.9, kind: 'mat', n: 2 }); if (chimney) { const x = L * 0.30; s.main.mat('clay', [0.72, 0.68, 0.62]); s.main.box(x, h + D * 0.30, -D * 0.22, 0.38, 1.1, 0.38, { axis: 1 }); s.smoke(x, h + D * 0.30 + 0.7, -D * 0.22, 1); } s.pop();
  if (yard) { const a = L / 2 + 2.6, b = D / 2 + 5.2, c = -D / 2; fence(s, [[-a, c], [-a, b], [-1.3, b]]); fence(s, [[1.3, b], [a, b], [a, c]]); s.at(-L * 0.3, 0, b - 1.6); put('marketClutter', s, { w: 2.6, rural: true }); s.pop(); s.at(L * 0.32, 0, D / 2 + 1.7); put('woodPile', s, {}); s.pop(); } s.light(0, 1.7, 0, 0.6); s.foot = [L + 0.8, D + 0.8]; return s;
}

// 編枝籬笆
export function fence(s, pts, { h = 1.15 } = {}) {
  const g = s.main, f = s.fine, r = s.rnd; for (let k = 0; k < pts.length - 1; k++) { const [x0, z0] = pts[k], [x1, z1] = pts[k + 1], L = Math.hypot(x1 - x0, z1 - z0), n = Math.max(2, Math.round(L / 0.85)); for (let i = 0; i <= n; i++) { const t = i / n, x = x0 + (x1 - x0) * t, z = z0 + (z1 - z0) * t; g.mat('bark2', [0.9, 0.85, 0.8], 0.14); g.pole(V3(x, -0.4, z), V3(x + (r() - 0.5) * 0.08, h + r() * 0.18, z + (r() - 0.5) * 0.08), 0.034, 0.026, { seg: 6 }); }
    const ux = (x1 - x0) / L, uz = (z1 - z0) / L; for (let y = 0.10; y < h; y += 0.125) { const m = Math.round(L / 0.42), pp = []; for (let i = 0; i <= m; i++) { const t = i / m * L, o = 0.030 * Math.sin(i * Math.PI * 0.5 + y * 40); pp.push(V3(x0 + ux * t - uz * o, y + (r() - 0.5) * 0.05, z0 + uz * t + ux * o)); } f.mat('bark2', [1.0, 0.9, 0.78], 0.18); f.tube(pp, 0.017 + r() * 0.007, { seg: 4 }); } g.mat('reed', [0.62, 0.55, 0.45], 0.06); g.sheet((u, v) => V3(x0 + (x1 - x0) * u, 0.05 + v * (h - 0.12) + 0.03 * Math.sin(u * L * 9) * v, z0 + (z1 - z0) * u), Math.max(2, Math.round(L)), 2, { uvS: [L, h], two: true }); } return s;
}

// 牛棚、草料棚:三面敞、草頂
export function shed(seed, { n = 2, bw = 3, D = 4.2, h = 2.5 } = {}) { const s = new Site(seed), L = n * bw; frame(s, { n, bw, D, h, front: 'open', back: 'boards', side: ['boards', 'open'], r: 0.09 }); roofGable(s, { L, D, y: h, rise: D * 0.36, kind: 'thatch', gable: 'open', rafters: false }); s.at(-L * 0.3, 0, -D * 0.2); put('marketClutter', s, { w: 2, rural: true }); s.pop(); s.foot = [L, D]; return s; }

// 兩層酒樓
export function storeyHouse(seed, { n = 5, bw = 3.0, D = 7.6, h1 = 3.3, h2 = 3.0, red = false, front = null, hip = false, sign = null } = {}) {
  const s = new Site(seed), r = s.rnd, L = n * bw, tint = red ? RED : T.col, ph = 0.4; plinth(s, L, D, ph); s.at(0, ph, 0); frame(s, { n, bw, D, h: h1, front: front ?? Array.from({ length: n }, (_, i) => i === (n >> 1) ? 'open' : pick(r, ['lattice', 'counter', 'door'])), back: 'plaster', side: ['plaster', 'lattice'], tint, r: 0.15 }); skirtRoof(s, { L: L + 0.2, D: D + 0.2, y: h1 + 0.62, over: 1.35, drop: 0.70 });
  const y2 = h1 + 0.72, bL = L + 1.7, bD = D + 1.7; s.main.mat('timber', [1.05, 0.92, 0.76]); s.main.box(0, y2 - 0.07, 0, bL, 0.16, bD, { axis: 0 }); const c = [[-bL / 2, bD / 2], [bL / 2, bD / 2], [bL / 2, -bD / 2], [-bL / 2, -bD / 2]]; for (let i = 0; i < 4; i++) { const a = c[i], b = c[(i + 1) % 4]; rail(s, V3(a[0], y2, a[1]), V3(b[0], y2, b[1]), { h: 0.92, tint: red ? RED : T.beam }); }
  s.at(0, y2, 0); frame(s, { n, bw, D, h: h2, front: Array.from({ length: n }, (_, i) => r() < 0.55 ? 'open' : 'lattice'), back: Array.from({ length: n }, () => r() < 0.4 ? 'open' : 'lattice'), side: ['lattice', 'open'], tint, r: 0.13 }); put('foodTables', s, { w: L - 1.4, d: D - 1.8, fine: true }); s.light(-L * 0.25, h2 - 0.6, 0, 0.9); s.light(L * 0.25, h2 - 0.6, 0, 0.9); if (hip) roofHip(s, { L, D, y: h2, rise: D * 0.30, over: 1.2, gab: 0.42 }); else roofGable(s, { L, D, y: h2, rise: D * 0.29, seed, over: 1.0, go: 0.75 }); s.pop();
  put('foodTables', s, { w: L - 1.4, d: D - 2, fine: true }); s.light(0, h1 - 0.7, 0, 0.9); for (let i = 0; i < n; i++) { const x = -L / 2 + (i + 0.5) * bw; if (red || r() < 0.5) { s.prop(red ? 'lanternGardenia' : 'lanternPaper', x, h1 - 0.35, D / 2 + 1.1); s.light(x, h1 - 0.6, D / 2 + 1.1, 0.7); } } if (sign) board(s, sign, -L / 2 + 0.2, 1.8, D / 2 + 0.3, { w: 0.5, h: 2.1 }); s.pop(); s.foot = [L + 1.4, D + 1.4]; return s;
}

// 臨河水閣:後半架在木樁上,三面勾欄
export function waterPavilion(seed, { n = 3, bw = 3.2, D = 5.6, h = 2.9, drop = 3.4 } = {}) {
  const s = new Site(seed), g = s.main, L = n * bw; g.mat('timber', [0.95, 0.82, 0.70], 0.12); for (let i = 0; i < L / 0.28 + 4; i++) g.box(-L / 2 - 0.5 + i * 0.28, -0.05, 0, 0.27, 0.07, D + 1.2, { axis: 2, bevel: 0.008 }); for (const z of [-D / 2 - 0.4, 0, D / 2 + 0.4]) { g.mat(...T.beam); g.beam(V3(-L / 2 - 0.6, -0.22, z), V3(L / 2 + 0.6, -0.22, z), 0.2, 0.26); for (let i = 0; i <= n * 2; i++) { g.mat('timber', [0.72, 0.62, 0.54], 0.12); g.pole(V3(-L / 2 + i * bw / 2, -drop - 1.2, z), V3(-L / 2 + i * bw / 2, -0.3, z), 0.13, 0.12, { seg: 9, wob: 0.4 }); } } for (let i = 0; i < n * 2; i++) { g.mat(...T.dark); const x = -L / 2 + i * bw / 2; g.beam(V3(x, -drop * 0.8, D / 2 + 0.4), V3(x + bw / 2, -0.5, D / 2 + 0.4), 0.08, 0.10); }
  frame(s, { n, bw, D, h, front: 'open', back: ['door', 'plaster', 'lattice'].slice(0, n).concat(Array(Math.max(0, n - 3)).fill('plaster')), side: ['open', 'open'] }); rail(s, V3(-L / 2 - 0.45, 0, D / 2 + 0.5), V3(L / 2 + 0.45, 0, D / 2 + 0.5), { h: 0.85 }); for (const e of [-1, 1]) rail(s, V3(e * (L / 2 + 0.45), 0, D / 2 + 0.5), V3(e * (L / 2 + 0.45), 0, -D / 2), { h: 0.85 }); roofGable(s, { L, D, y: h, rise: D * 0.30, seed, over: 1.1, gable: 'open' }); put('foodTables', s, { w: L - 0.6, d: D - 1.0, fine: true }); s.light(0, h - 0.7, 0, 0.8); s.foot = [L + 1, D + 1]; return s;
}

// 官廳大門:烏頭門式的三間門屋,連著土牆
export function officeGate(seed, { wing = 11 } = {}) {
  const s = new Site(seed), g = s.main, n = 3, bw = 3.0, D = 4.4, h = 3.5, L = n * bw; plinth(s, L, D, 0.36); s.at(0, 0.36, 0); frame(s, { n, bw, D, h, front: ['boards', 'open', 'boards'], back: ['plaster', 'open', 'plaster'], side: ['plaster', 'plaster'], tint: RED, r: 0.16 }); for (const e of [-1, 1]) { s.at(e * (bw / 2 - 0.12), 0, 0, e > 0 ? Math.PI - 1.25 : 1.25); g.mat('studded', [1.25, 0.62, 0.46], 0.05); g.box(bw * 0.24, 1.35, 0, bw * 0.46, 2.7, 0.09, { axis: 1 }); s.pop(); } for (let i = 0; i <= n; i++) dougong(g, -L / 2 + i * bw, h - 0.05, D / 2, 0, 0.72, 1); roofGable(s, { L, D, y: h + 0.35, rise: 1.5, seed, over: 1.15, go: 0.8 }); s.pop();
  for (const e of [-1, 1]) { g.mat('clay', [1.0, 0.95, 0.88], 0.04); g.box(e * (L / 2 + wing / 2), 1.05, -0.6, wing, 2.7, 0.55, { axis: 1, bevel: 0.03 }); s.slope({ pos: (a, t) => V3(e * (L / 2 + wing / 2) + a, 2.72 - 0.22 * t, -0.6 + 0.62 * t), range: () => [-wing / 2, wing / 2], len: 0.62, seed: 9 }); s.slope({ pos: (a, t) => V3(e * (L / 2 + wing / 2) - a, 2.72 - 0.22 * t, -0.6 - 0.62 * t), range: () => [-wing / 2, wing / 2], len: 0.62, seed: 12 }); ridge(s, [V3(e * L / 2 + e * 0.1, 2.72, -0.6), V3(e * (L / 2 + wing), 2.72, -0.6)], { h: 0.14, layers: 2 }); }
  for (const [k, x] of [['squat', -2.7], ['sit_ground', -3.9], ['squat', 2.6], ['sit_ground', 3.7], ['squat', 4.7], ['stand_staff', -1.5]]) s.spot(k, x, 0, D / 2 + 1.1, (s.rnd() - 0.5) * 1.2, { guard: 1 }); s.light(0, 2.6, 1.2, 0.8); s.foot = [L + 2 * wing, D + 0.6]; return s;
}

// 寺門:三間朱門、兩側金剛、門釘
export function templeGate(seed) {
  const s = new Site(seed), g = s.main, n = 3, bw = 3.5, D = 5, h = 3.9, L = n * bw; plinth(s, L, D, 0.6); s.at(0, 0.6, 0); frame(s, { n, bw, D, h, front: ['open', 'open', 'open'], back: ['plaster', 'open', 'plaster'], side: ['plaster', 'plaster'], tint: RED, r: 0.18 }); for (const e of [-1, 1]) { s.at(e * bw, 0, -0.6); g.mat('clay', [1.05, 0.85, 0.6]); g.lathe([[0.75, 0], [0.8, 0.35], [0.55, 0.45], [0.42, 1.1], [0.55, 1.7], [0.42, 2.15], [0.16, 2.3], [0.22, 2.5], [0.20, 2.72], [0.05, 2.85]], { seg: 14 }); for (const a of [-1, 1]) g.tube([V3(a * 0.45, 1.95, 0), V3(a * 0.85, 1.7, 0.3), V3(a * 0.7, 2.3 + a * 0.3, 0.55)], 0.12, { seg: 8, caps: true }); s.pop(); s.main.mat('studded', [1.35, 0.58, 0.40]); s.main.box(e * bw * 0.27, 1.5, -D / 2 + 0.1, bw * 0.46, 3.0, 0.10, { axis: 1 }); } for (let i = 0; i <= n * 2; i++) for (const e of [1, -1]) dougong(g, -L / 2 + i * bw / 2, h - 0.05, e * D / 2, e > 0 ? 0 : Math.PI, 0.85, 2); roofHip(s, { L, D, y: h + 0.75, rise: 1.9, over: 1.9, gab: 0.40, lift: 0.42, ridgeK: 1.1 }); s.pop(); s.spot('stand_fold', 2.4, 0.6, 3.6, -0.5, { monk: 1 }); s.foot = [L + 1.2, D + 1.2]; return s;
}

// 護城河平橋:沿 X 跨越;木樁、厚板、兩側勾欄
export function flatBridge({ L = 19, W = 9.4, y = 2.95 } = {}) {
  const s = new Site(77), g = s.main; for (let i = 0; i < L / 0.30; i++) { const w = 0.9 + 0.2 * s.rnd(); g.mat('timber', [1.05 * w, 0.95 * w, 0.82 * w], 0.08); const x = -L / 2 + (i + 0.5) * 0.30; g.box(x, y + 0.35 * (1 - (2 * x / L) ** 2), 0, 0.285, 0.10, W, { axis: 2, bevel: 0.01 }); } for (const x of [-5.2, 0, 5.2]) { g.mat('timber', [0.75, 0.65, 0.56], 0.1); g.box(x, y - 0.24, 0, 0.36, 0.36, W + 0.9, { axis: 2 }); for (let i = 0; i < 6; i++) { const z = -W / 2 + 0.5 + (W - 1) * i / 5; g.pole(V3(x, -2.6, z), V3(x, y - 0.4, z), 0.16, 0.15, { seg: 10, wob: 0.3 }); } for (const e of [-1, 1]) g.beam(V3(x, 0.6, e * W / 2), V3(x, y - 0.5, e * (W / 2 + 0.35)), 0.14, 0.16); } for (const e of [-1, 1]) { const z = e * (W / 2 - 0.12), n = 8; g.mat('timber', [0.8, 0.7, 0.6]); g.beam(V3(-L / 2, y - 0.05, z), V3(L / 2, y - 0.05, z), 0.22, 0.30); for (let i = 0; i < n; i++) { const Y = x => y + 0.05 + 0.35 * (1 - (2 * x / L) ** 2), x0 = -L / 2 + i * L / n, x1 = x0 + L / n; rail(s, V3(x0, Y(x0), z), V3(x1, Y(x1), z), { h: 0.92, post: 3, tint: ['timber', [1.1, 0.66, 0.50]] }); } for (let x = -L / 2 + 1.2; x < L / 2 - 1; x += 0.95) if (s.rnd() < 0.62) s.spot(s.rnd() < 0.2 ? 'rail_point' : 'rail', x, y + 0.05 + 0.35 * (1 - (2 * x / L) ** 2), z - e * 0.42, e > 0 ? 0 : Math.PI); }
  s.foot = [L, W]; return s;
}

// 鄉間小木橋
// 溪上的木橋:兩根大梁,橫鋪一根根圓木,木樁撐著
export function plankBridge({ L = 9, W = 1.7, y = 1.5, rise = 0.5 } = {}) {
  const s = new Site(88), g = s.main, Y = x => y + rise * (1 - (2 * x / L) ** 2); for (let i = 0; i < L / 0.21; i++) { g.mat('timber', [0.95, 0.84, 0.72], 0.18); const x = -L / 2 + (i + 0.5) * 0.21; g.pole(V3(x, Y(x), -W / 2 - s.rnd() * 0.14), V3(x, Y(x), W / 2 + s.rnd() * 0.14), 0.082, 0.074, { seg: 7 }); }
  for (const e of W > 2.4 ? [-1, 0, 1] : [-1, 1]) { const q = []; for (let i = 0; i <= 8; i++) { const x = -L / 2 + L * i / 8; q.push(V3(x, Y(x) - 0.17, e * W * 0.38)); } g.mat('bark2', 0.9); g.tube(q, 0.125, { seg: 8, caps: true }); }
  for (const x of L > 12 ? [-4.3, -1.5, 1.5, 4.3] : [-2, 2]) { for (const e of [-1, 1]) { g.mat('bark2', 0.85); g.pole(V3(x + 0.15 * e, -2.2, e * W * 0.52), V3(x, Y(x) - 0.2, e * W * 0.38), 0.11, 0.09, { seg: 8, wob: 1 }); } g.mat('bark2', 0.8); g.pole(V3(x, Y(x) - 0.34, -W * 0.5), V3(x, Y(x) - 0.34, W * 0.5), 0.09, 0.085, { seg: 7 }); }
  for (const e of [-1, 1]) { const q = []; for (let i = 0; i <= 8; i++) { const x = -L / 2 + L * i / 8; q.push(V3(x, Y(x) + 0.13, e * (W / 2 - 0.04))); } g.mat('bark2', 0.95); g.tube(q, 0.07, { seg: 7, caps: true }); } return s;
}

// 遠景的琉璃塔(開寶寺塔):八角十三層
export function pagoda({ H = 55, R = 5.6 } = {}) {
  const s = new Site(99), g = s.main, n = 13; let y = 0; for (let i = 0; i < n; i++) { const r = R * (1 - 0.40 * i / n), h = H * 0.86 / n * (1.18 - 0.028 * i), O = q => [0, 1, 2, 3, 4, 5, 6, 7].map(k => { const a = (k + 0.5) * Math.PI / 4; return V3(Math.cos(a) * q, 0, Math.sin(a) * q); }), A = O(r), B = O(r * 1.24); g.mat('brick', [0.92, 0.72, 0.52], 0.04); for (let k = 0; k < 8; k++) { const a = A[k], b = A[(k + 1) % 8], c = B[k], d = B[(k + 1) % 8], V = (p, yy) => V3(p.x, yy, p.z); g.mat('brick', [0.92, 0.72, 0.52], 0.03); g.quad(V(b, y), V(a, y), V(a, y + h * 0.80), V(b, y + h * 0.80)); if (k % 2 === i % 2) { g.mat('planks', [0.2, 0.18, 0.16]); const m = V3().addVectors(a, b).multiplyScalar(0.5 * 1.004); g.box(m.x, y + h * 0.36, m.z, 0.9, h * 0.44, 0.9, { bevel: 0 }); } g.mat('plaster', [0.42, 0.38, 0.30], 0.05); g.quad(V(d, y + h * 0.78), V(c, y + h * 0.78), V(a, y + h), V(b, y + h)); g.quad(V(c, y + h * 0.78), V(d, y + h * 0.78), V(b, y + h * 0.66), V(a, y + h * 0.66)); } y += h; } g.mat('plaster', [0.55, 0.45, 0.28]); g.lathe([[R * 0.62, 0], [R * 0.2, 1.4], [0.5, 1.8], [0.8, 2.6], [0.45, 3.4], [0.6, 4.0], [0.3, 4.6], [0.4, 5.1], [0.05, 6.8]], { seg: 16, y }); return s;
}

// 填補街坊的普通民房(細節少)
export function filler(seed) { const r = () => { seed = (seed * 16807) % 2147483647; return seed / 2147483647; }, n = 2 + Math.floor(r() * 3); const s = new Site(seed % 9999 + 1), bw = 2.8 + r() * 0.5, D = 5 + r() * 1.6, h = 2.7 + r() * 0.5, L = n * bw; plinth(s, L, D, 0.2, { mat: 'rammed' }); s.at(0, 0.2, 0); frame(s, { n, bw, D, h, front: Array.from({ length: n }, (_, i) => i === (n >> 1) ? 'door' : 'lattice'), back: 'plaster', side: 'plaster', r: 0.11 }); roofGable(s, { L, D, y: h, rise: D * 0.29, seed: seed % 97, rafters: false }); if (r() < 0.5) s.smoke(L * 0.3, h + D * 0.3 + 0.5, 0, 0.7); s.pop(); s.light(0, 1.8, 0, 0.5); s.foot = [L + 0.8, D + 0.8]; return s; }
export { huanmen };
