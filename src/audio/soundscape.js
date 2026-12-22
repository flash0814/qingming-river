// 環境聲場:聽者跟著鏡頭,底床依位置、高度、時辰混合,點音源走 HRTF(最多 32 聲),殘響依所在空間平滑切換。這裡只有環境音;配樂在 music.js,隕石的聲音在 doomsound.js。
//
// 用法
//   const sound = new Soundscape(S);
//   button.onclick = () => sound.start();            // 要在使用者手勢裡呼叫;可重複呼叫
//   S.addTick(dt => sound.update(dt, S.camera, world));
//   sound.hit('hammer', x, y, z);                     // 動作打到的那一幀
//
// world(每幀傳同一個物件即可)
//   hour              時辰 0~24
//   density(x, z)     人群密度 0~1(1 = 橋上摩肩接踵)。不必隨時辰變,這裡會依時辰收放;已經隨時辰變就設 world.hourly = true
//   emitters          固定音源 [{ kind, x, y, z, gain = 1 }],kind 見 EMIT
//   movers()          移動音源 [{ id, kind, x, y, z, speed(公尺/秒), gain }],kind 見 MOVE;腳步、蹄聲、鈴、櫓都由速度自動產生
//   trees             樹的位置 [[x, z], ...](或 [x, z, 高])
//
// hit 的 kind(step、hoof 會依腳下是不是橋板自動換成木頭聲;大小由距離決定,gain 是再乘的倍率)
//   腳步蹄聲  step step_dirt step_wood hoof hoof_wood        工匠  hammer anvil nail chop plane saw whet sweep bellows
//   船與水    oar yuloh pole splash drip                    木與繩 creak crack rope axle yoke
//   人        talk laugh call heave kid chant_lead chant_resp  器物 clink bell bell_camel gong clapper woodfish iron bell_temple
//   鳥獸      rooster hen duck dog donkey horse cow oriole swallow magpie sparrow dove crow wings
// 走動的群眾要不要逐步呼叫 hit 都可以:不叫,近處人群自帶土路與橋板的腳步底床;叫了,底床自動讓位給對得上畫面的那幾步。
//
// 注意:density 每秒會被問約 1500 次,要便宜(查格子,不要逐人算)。emitters 的順序要固定,或給每個 id。
// 除錯:sound.stats(L 是各底床的響度 LUFS、voices 發聲數);試聽頁 gallery.html?show=audio。
import { RIVER, CREEK, MOAT, ROADS, BRIDGE, WALL, deckY, sampleLine, lineDist, smooth, mix, rng } from '../world/layout.js';

const db = v => 10 ** (v / 20), dB = v => 20 * Math.log10(Math.max(v, 1e-7)), clamp = (v, a, b) => v < a ? a : v > b ? b : v, TAU = Math.PI * 2;
const VOICES = 32, SPARE = 6, MONO = -3.8, DOWN = 2.2, LEAD = 0.046, SECT = 6, SOUND = 343, TARGET = -20;

// ───────── 一次音:[切片, 1 公尺處音量 dB, 最近距離, 音量起伏 dB, 音高起伏, 同類上限, 推遠的衰減指數] ─────────
const SHOT = {
  step_dirt: ['step_dirt', -19, 1.5, 4, 0.10, 8, 1.0], step_wood: ['step_wood', -13, 1.5, 4, 0.08, 9, 1.0], hoof: ['hoof', -9, 2, 3, 0.07, 8, 0.95], hoof_wood: ['hoof_wood', -4, 2, 3, 0.07, 8, 0.95],
  hammer: ['hammer', 1, 3, 2.5, 0.025, 5, 0.9], anvil: ['anvil', -2, 3, 2, 0.02, 3, 0.9], nail: ['nail', -2, 2, 3, 0.07, 5, 0.9], chop: ['chop', -4, 2, 2.5, 0.06, 4, 0.9], plane: ['plane', -10, 2, 2, 0.06, 3, 0.95], saw: ['saw', -8, 2, 2, 0.04, 3, 0.95], whet: ['whet', -14, 2, 2, 0.05, 3, 0.95], sweep: ['sweep', -16, 2, 2.5, 0.08, 3, 0.95], bellows: ['bellows', -13, 2, 2, 0.05, 2, 0.95],
  oar: ['oar', -14, 3, 3, 0.09, 5, 0.9], yuloh: ['yuloh', -13, 3, 2.5, 0.06, 5, 0.88], pole: ['pole', -13, 3, 2.5, 0.07, 4, 0.9], splash: ['splash', -6, 3, 4, 0.14, 4, 0.9], drip: ['drip', -23, 1.5, 5, 0.2, 4, 1.0],
  creak: ['creak', -9, 2.5, 4, 0.13, 6, 0.92], crack: ['crack', -9, 2.5, 5, 0.16, 5, 0.92], rope: ['rope', -14, 2.5, 4, 0.1, 4, 0.95], axle: ['axle', -9, 2.5, 3, 0.08, 4, 0.92], yoke: ['yoke', -16, 2, 3, 0.08, 5, 0.95],
  rooster: ['rooster', 4, 8, 2, 0.05, 2, 0.8], dog: ['dog', 2, 6, 3, 0.07, 2, 0.8], donkey: ['donkey', 2, 7, 2, 0.05, 1, 0.8], horse: ['horse', 1, 6, 2, 0.05, 1, 0.8], cow: ['cow', 1, 7, 2, 0.06, 2, 0.8], duck: ['duck', -4, 4, 3, 0.07, 2, 0.85], hen: ['hen', -8, 3, 3, 0.08, 2, 0.9],
  oriole: ['oriole', -2, 4, 3, 0.05, 3, 0.85], swallow: ['swallow', -7, 4, 3, 0.05, 3, 0.85], magpie: ['magpie', -5, 6, 2, 0.05, 2, 0.8], sparrow: ['sparrow', -8, 3, 3, 0.07, 3, 0.88], dove: ['dove', -4, 5, 2, 0.04, 2, 0.82], crow: ['crow', 1, 8, 3, 0.07, 5, 0.78], wings: ['wings', -10, 3, 3, 0.1, 2, 0.9],
  bell_camel: ['bell_camel', -5, 3, 2.5, 0.012, 4, 0.88], bell: ['bell', -13, 2.5, 3, 0.012, 5, 0.9], gong: ['gong', 3, 8, 1, 0.01, 1, 0.75], clapper: ['clapper', 7, 8, 1.5, 0.01, 3, 0.76], woodfish: ['woodfish', -6, 6, 1.5, 0.01, 3, 0.8], iron: ['iron', 0, 6, 2, 0.01, 3, 0.8], bell_temple: ['bell_temple', 2, 20, 1, 0, 1, 0.7], clink: ['clink', -17, 2, 5, 0.12, 4, 1.0],
  talk: ['talk', -7, 2.5, 6, 0.07, 5, 0.95], laugh: ['laugh', -4, 3, 3, 0.06, 2, 0.9], call: ['call', -3, 7, 2.5, 0.05, 2, 0.8], chant_lead: ['chant_lead', -10, 10, 1.5, 0.04, 2, 0.8], chant_resp: ['chant_resp', -8, 12, 1.5, 0.03, 2, 0.8], heave: ['heave', -1, 5, 3, 0.07, 3, 0.85], kid: ['kid', -4, 4, 3, 0.06, 3, 0.88],
};
const ALIAS = { step: 'step_dirt', footstep: 'step_dirt', hoof_dirt: 'hoof', row: 'oar', scull: 'yuloh', plop: 'splash', knock: 'nail', mallet: 'nail', thud: 'chop', cleaver: 'chop', whetstone: 'whet', broom: 'sweep', bark: 'dog', moo: 'cow', bray: 'donkey', neigh: 'horse', quack: 'duck', cluck: 'hen', caw: 'crow', jingle: 'bell', shout: 'heave', vendor: 'call' };

const THREE_OF = r => r() < 0.5 ? 2 : 3;
// ───────── 固定音源:loop = [循環檔, 1 公尺處音量 dB, 最近距離];seq(狀態, 發聲, 亂數, 環境) 回傳幾秒後再叫 ─────────
const EMIT = {
  // 鐵匠:兩人輪流打一輪,收尾在砧上輕點,歇手時拉風箱
  smith: { loop: ['fire', -19, 2.5], day: true, seq(s, p, r) { if (!s.n) { if (s.b > 0) { s.b--; p('bellows', 0); return 1.02 + r() * 0.12; } s.n = 5 + (r() * 7 | 0); s.b = THREE_OF(r) + (r() * 3 | 0); return 0.4 + r() * 1.4; } s.n--; p('hammer', s.n & 1 ? 0 : -4.5, 0, s.n & 1 ? 1 : 1.045); if (!s.n) { p('anvil', -11, 0.42); p('anvil', -15, 0.62); return 1.1; } return 0.45 + r() * 0.05; } },
  // 木匠、修車鋪:敲、鋸、刨輪著來
  carpenter: { day: true, seq(s, p, r) { if (!s.n) { s.m = ['nail', 'saw', 'plane', 'nail'][r() * 4 | 0]; s.n = { nail: 3 + r() * 5, saw: 9 + r() * 8, plane: 3 + r() * 5 }[s.m] | 0; return 1.5 + r() * 4; } s.n--; if (s.m === 'nail') { p('nail', r() * -4); return 0.36 + r() * 0.1; } if (s.m === 'saw') { p('saw', s.n & 1 ? 0 : -3, 0, s.n & 1 ? 1 : 0.92); return 0.44 + r() * 0.04; } p('plane', 0); return 0.95 + r() * 0.35; } },
  fire: { loop: ['fire', -13, 1.5] }, stove: { loop: ['fire', -16, 1.5], seq(s, p, r) { p('clink', -3); return 5 + r() * 12; } }, lamp: { loop: ['fire', -34, 1], night: true },
  fry: { loop: ['fry', -15, 1.5], seq(s, p, r) { if (!s.n) { s.n = 2 + (r() * 4 | 0); return 2 + r() * 6; } s.n--; p('clink', 0, 0, 0.8); return 0.22 + r() * 0.12; } },
  // 井:轆轤一圈一圈放、桶落水、再絞上來
  well: { day: true, seq(s, p, r) { s.k = (s.k ?? (r() * 20 | 0)) + 1; const k = s.k % 26; if (k < 6) { p('axle', -4, 0, 1.1); return 0.8; } if (k === 6) { p('splash', -6, 0, 0.8); return 1.8; } if (k < 17) { p('axle', 0, 0, 0.86 + r() * 0.05); if (r() < 0.5) p('drip', 2, 0.3); return 1.05 + r() * 0.1; } if (k === 17) { p('splash', -11, 0.3, 1.2); return 1.5; } if (k < 21) { p('drip', 3); return 0.5 + r() * 0.8; } return 2.5 + r() * 4; } },
  butcher: { day: true, seq(s, p, r) { if (!s.n) { s.w = !s.w && r() < 0.35; s.n = s.w ? 4 + (r() * 4 | 0) : 3 + (r() * 7 | 0); return 2.5 + r() * 7; } s.n--; if (s.w) { p('whet', 0); return 0.62 + r() * 0.1; } p('chop', r() * -4); return 0.34 + r() * 0.26; } },
  whet: { day: true, seq(s, p, r) { if (!s.n) { s.n = 7 + (r() * 8 | 0); return 3 + r() * 6; } s.n--; p('whet', 0); return 0.74 + r() * 0.12; } },
  sweep: { day: true, seq(s, p, r) { if (!s.n) { s.n = 6 + (r() * 8 | 0); return 3 + r() * 8; } s.n--; p('sweep', 0); return 0.95 + r() * 0.3; } },
  tavern: { loop: ['walla_in', -7, 4], inside: true, crowd: true, seq(s, p, r) { p(r() < 0.1 ? 'laugh' : 'clink', 2 - r() * 6); return 0.9 + r() * 3.5; } },
  tea: { loop: ['walla_in', -13, 3], crowd: true, seq(s, p, r) { p('clink', r() * -6); return 1.5 + r() * 5; } },
  kids: { loop: ['kids', -10, 3], day: true, seq(s, p, r) { p('kid', 0); return 2 + r() * 7; } },
  dock: { loop: ['dock', -6, 5], day: true, seq(s, p, r) { if (r() < 0.45) p('heave', -2); else p(r() < 0.5 ? 'crack' : 'rope', 0); return 1.6 + r() * 4; } },
  // 說書:一個人的聲調,偶爾一聲醒木,聽眾笑
  storyteller: { crowd: true, seq(s, p, r) { s.k = (s.k ?? 0) + 1; if (s.k % 9 === 0) { p('clapper', -18, 0, 0.8); return 1.3; } if (s.k % 9 === 5 && r() < 0.6) { p('laugh', 0); return 1.6; } p('talk', 5, 0, 0.93); return 1.7 + r() * 0.8; } },
  vendor: { crowd: true, day: true, first: 12, seq(s, p, r) { if (r() < 0.75) p('call', -2, 0, s.v ??= 0.94 + r() * 0.1); return 6 + r() * 13; } },
  // 一陣騷動:船要撞橋了,岸上橋上此起彼落地喊
  commotion: { crowd: true, seq(s, p, r) { const q = r(); p(q < 0.42 ? 'heave' : q < 0.62 ? 'call' : q < 0.72 ? 'kid' : 'talk', 3 + r() * 3, 0, 1 + r() * 0.12); return 0.35 + r() * 0.9; } },
  hens: { day: true, seq(s, p, r) { p('hen', 0); return 1.2 + r() * 5; } }, ducks: { day: true, seq(s, p, r) { p('duck', r() * -5); return 5 + r() * 16; } }, dog: { first: 25, seq(s, p, r) { p('dog', 0); return 14 + r() * 45; } },
  cow: { first: 40, seq(s, p, r) { p('cow', r() * -5); return 18 + r() * 50; } }, donkey: { first: 90, seq(s, p, r) { p('donkey', r() * -4); return 45 + r() * 90; } }, horse: { seq(s, p, r) { if (r() < 0.2) p('horse', -2); else p('hoof', -3); return 4 + r() * 14; } },
  // 泊著的船:水拍船身、木頭吱嘎、纜繩吃力
  boat: { loop: ['lap', -18, 2.5], seq(s, p, r) { p(r() < 0.5 ? 'creak' : r() < 0.55 ? 'crack' : 'rope', r() * -6, 0, 0.8 + r() * 0.2); return 2.2 + r() * 6; } },
  flag: { wind: true, seq(s, p, r, e) { p('sweep', -8 + 9 * e.gust, 0, 0.6 + r() * 0.2); return (0.5 + r() * 1.3) / (0.4 + e.gust); } }, bamboo: { wind: true, seq(s, p, r, e) { p(r() < 0.5 ? 'creak' : 'crack', -8 + 8 * e.gust, 0, 1.1 + r() * 0.3); return (2.5 + r() * 6) / (0.4 + e.gust); } },
  chime: { wind: true, seq(s, p, r, e) { p('bell', -9 + 8 * e.gust, 0, s.v ??= 0.8 + r() * 0.3); return (0.7 + r() * 3) / (0.25 + e.gust * e.gust * 2); } },
  frogs: { loop: ['frogs', -7, 5], night: true }, brook: { loop: ['brook', -13, 3] }, lap: { loop: ['lap', -16, 2.5] },
  temple: { seq(s, p, r, e) { const h = e.hour; if ((h > 4.6 && h < 5.6) || (h > 18 && h < 18.8)) { p('bell_temple', 0); return 11 + r() * 2; } p('woodfish', 0); return h > 5 && h < 20 ? 0.95 : 6; } },
};
// ───────── 移動音源:stride = 走一步幾公尺,feet = 每步的聲音 ─────────
const MOVE = {
  ox_cart: { loop: ['cart', -8, 3], v: 0.9, stride: 0.62, feet: 'hoof', fdb: -5, rate: 0.8, bell: ['bell', 7, -4, 0.62] }, barrow: { loop: ['barrow', -11, 2.5], v: 1.0, stride: 0.6, feet: 'step', fdb: 0 },
  donkey: { stride: 0.42, feet: 'hoof', fdb: -4, rate: 1.12, bell: ['bell', 3, -2, 1], call: ['donkey', 160] }, horse: { stride: 0.5, feet: 'hoof', fdb: 0, call: ['horse', 220] }, ox: { stride: 0.6, feet: 'hoof', fdb: -5, rate: 0.8, bell: ['bell', 8, -4, 0.6], call: ['cow', 140] },
  camel: { stride: 0.85, feet: 'step_dirt', fdb: 2, rate: 0.72, bell: ['bell_camel', 2, 0, 1] }, sedan: { stride: 0.36, feet: 'step', fdb: 0, yoke: 2 }, porter: { stride: 0.6, feet: 'step', fdb: 0, yoke: 1 }, walker: { stride: 0.66, feet: 'step', fdb: 0 }, kid: { stride: 0.45, feet: 'step', fdb: -4, rate: 1.2, call: ['kid', 14] }, dog: { stride: 0.4, feet: 'step', fdb: -10, rate: 1.5, call: ['dog', 60] },
  // 船:搖櫓、撐篙、拉縴、划槳
  boat: { loop: ['lap', -20, 3], cyc: ['yuloh', 2.55, 0] }, boat_pole: { loop: ['lap', -20, 3], cyc: ['pole', 6.2, 0] }, boat_oar: { loop: ['lap', -20, 3], cyc: ['oar', 2.7, 0] }, boat_tow: { loop: ['lap', -19, 3], cyc: ['rope', 4.4, 0], creak: true }, boat_big: { loop: ['lap', -17, 4], cyc: ['yuloh', 2.75, 2], creak: true, crew: true },
  // 櫓聲由畫面觸發(每次擺到底叫 hit('yuloh')),這裡只有水聲;放桅過橋的船是篙聲與船身吱嘎
  boat_s: { loop: ['lap', -20, 3] }, boat_big_s: { loop: ['lap', -17, 4], creak: true, crew: true }, boat_drama: { loop: ['lap', -17, 4], cyc: ['pole', 3.1, 1], creak: true, crew: true },
  // 縴夫:遠處才聽得到號子(走近了只剩腳步與喘息般的短喝)
  trackers: { stride: 0.55, feet: 'step', fdb: 3, chant: true },
};
for (const [a, b] of [['cart', 'ox_cart'], ['oxcart', 'ox_cart'], ['wheelbarrow', 'barrow'], ['mule', 'donkey'], ['donkey_cart', 'ox_cart'], ['boat_yuloh', 'boat'], ['boat_row', 'boat_oar'], ['ferry', 'boat'], ['grain_boat', 'boat_big'], ['person', 'walker']]) MOVE[a] = MOVE[b];
for (const [a, b] of [['blacksmith', 'smith'], ['cartwright', 'carpenter'], ['inn', 'tavern'], ['restaurant', 'tavern'], ['teahouse', 'tea'], ['children', 'kids'], ['wharf', 'dock'], ['moored', 'boat'], ['ox', 'cow'], ['stable', 'horse'], ['hen', 'hens'], ['duck', 'ducks'], ['lantern', 'lamp'], ['furnace', 'fire'], ['cookfire', 'stove'], ['hawker', 'vendor'], ['broom', 'sweep'], ['whetstone', 'whet'], ['frog', 'frogs'], ['stream', 'brook'], ['banner', 'flag'], ['eave_bell', 'chime'], ['shouting', 'commotion'], ['market', 'vendor']]) EMIT[a] = EMIT[b];

// ───────── 殘響空間:rt = 125/500/2k/6k 赫茲的殘響秒數;taps = 早期反射 [毫秒, 增益, 左右] ─────────
const ROOMS = {
  bridge: { enc: true, rt: [0.75, 0.95, 0.8, 0.42], len: 1.1, pre: 6, late: 0.75, wet: 0.7, taps: [[9, .5, -.7], [13, .45, .8], [22, .5, .1], [33, .55, -.2], [41, .3, .6], [55, .42, .25], [66, .3, -.5], [88, .27, .2], [121, .18, -.2], [154, .11, .2]] },
  gate: { enc: true, rt: [2.6, 2.1, 1.25, 0.6], len: 2.5, pre: 4, late: 1, wet: 0.95, tilt: 4.5, taps: [[7, .6, -.9], [8.5, .6, .9], [15, .45, .5], [17, .42, -.5], [24, .4, 0], [31, .3, .7], [38, .3, -.7], [52, .25, .1]] },
  street: { rt: [0.5, 0.55, 0.45, 0.25], len: 0.8, pre: 14, late: 0.5, wet: 0.36, taps: [[17, .5, -.8], [23, .45, .8], [34, .3, -.4], [41, .28, .5], [58, .2, -.7], [73, .15, .7]] },
  open: { rt: [0.9, 1.3, 1.0, 0.45], len: 1.7, pre: 45, late: 1, slow: 0.16, wet: 0.17, dull: true, taps: [[96, .10, -.8], [143, .08, .7], [205, .06, -.3]] },
};

const LIMITER = `registerProcessor('qm-limit', class extends AudioWorkletProcessor {
  constructor(o) { super(); const p = o.processorOptions; this.c = p.ceil; this.n = Math.round(sampleRate * 0.004); this.b = [new Float32Array(this.n), new Float32Array(this.n)]; this.k = new Float32Array(this.n).fill(1); this.i = 0; this.g = 1; this.s = 1; this.r = Math.exp(-1 / (sampleRate * 0.14)); this.a = 1 - Math.exp(-1 / (this.n * 0.28)); this.m = 0; }
  process(ins, outs) {
    const I = ins[0], O = outs[0], L = I[0], R = I[1] || I[0], n = this.n; if (!L) { return true; }
    for (let j = 0; j < O[0].length; j++) {
      const l = L[j], r = R[j], p = Math.max(Math.abs(l), Math.abs(r)), t = p > this.c ? this.c / p : 1; this.k[this.i] = t;
      if (t <= this.m || this.q === this.i || this.m === 0) { if (t <= this.m || this.m === 0) { this.m = t; this.q = this.i; } else { let q = 0, v = 2; for (let e = 0; e < n; e++) if (this.k[e] <= v) { v = this.k[e]; q = e; } this.m = v; this.q = q; } }
      this.g = this.m < this.g ? this.m : 1 - (1 - this.g) * this.r > this.m ? this.m : 1 - (1 - this.g) * this.r; this.s += (this.g - this.s) * this.a;
      const x = this.b[0][this.i], y = this.b[1][this.i]; this.b[0][this.i] = l; this.b[1][this.i] = r; this.i = (this.i + 1) % n;
      let u = x * this.s, w = y * this.s; const z = Math.max(Math.abs(u), Math.abs(w)); if (z > this.c) { u *= this.c / z; w *= this.c / z; } O[0][j] = u; if (O[1]) O[1][j] = w;
    } return true;
  } });`;

// 空氣吸收與地物散射:距離越遠高頻越少
const airCut = d => clamp(21000 / (1 + (d / 58) ** 1.25), 650, 20000);
const HOURS = [[0, .10], [3, .04], [4.6, .07], [5.6, .28], [6.8, .72], [8, 1], [16.5, 1], [18, .82], [19.2, .55], [20.5, .36], [22, .20], [24, .10]];
const curve = (T, x) => { for (let i = 1; i < T.length; i++) if (x <= T[i][0]) return mix(T[i - 1][1], T[i][1], (x - T[i - 1][0]) / (T[i][0] - T[i - 1][0])); return T[T.length - 1][1]; };
// 打更:一更一慢一快、二更連兩下、三更一慢兩快、四更一慢三快、五更一慢四快
const WATCH = [[0, 1.1], [0, .5], [0, 1.1, 1.55], [0, 1.1, 1.5, 1.9], [0, 1.1, 1.45, 1.8, 2.15]];

export class Soundscape {
  // opt.context:離線算繪時傳 OfflineAudioContext;opt.base:素材目錄;opt.seed:亂數種子
  constructor(S = {}, opt = {}) {
    this.S = S; this.opt = opt; this.base = opt.base ?? './assets/audio/'; this.r = rng(opt.seed ?? 20260405); this.buf = {}; this.on = false; this.volume = 1; this.muted = false; this.focus = 1; this.state = new Map(); this.loops = new Map(); this.slots = []; this.w = {}; this.acc = 1; this.t = 0; this.stats = { voices: 0, peak: 0, shots: 0, drop: 0, zone: {}, L: {} };
    this.river = sampleLine(RIVER, 4); this.creek = sampleLine(CREEK, 4); this.moat = sampleLine(MOAT, 4); this.streets = ROADS.filter(q => q.kind !== 'path').map(q => sampleLine(q.pts, 6)); this.streetPts = this.streets.flat().filter(p => Math.abs(p[0]) < 240 && Math.abs(p[1]) < 130);
    this.L = { x: 0, y: 5, z: 0, e: new Float64Array(16), h: 3, zoom: 1 };
  }

  // ───────── 啟動 ─────────
  async start() {
    if (this.starting) { if (this.ctx.state === 'suspended' && !this.off) await this.ctx.resume(); return this.starting; } return (this.starting = this._start());
  }
  async _start() {
    const c = this.ctx = this.opt.context ?? new AudioContext({ latencyHint: 'balanced', sampleRate: 48000 }); this.off = !(c instanceof (globalThis.AudioContext ?? class {})); const G = (v = 1) => { const g = c.createGain(); g.gain.value = v; return g; }; this.G = G;
    if (!this.off) c.resume();
    const [json] = await Promise.all([fetch(this.base + 'audio.json').then(r => r.json()), this._limiter()]); this.files = json.files; this.cuts = {}; for (const [f, m] of Object.entries(json.files)) for (const [k, v] of Object.entries(m.cuts ?? {})) this.cuts[k] = { file: f, list: v, last: -1 };
    // 匯流:乾聲 + 殘響 → 低切 → 黏合壓縮 → 限幅 → 音量
    this.bus = G(); this.duck = G(1); this.muffle = c.createBiquadFilter(); this.muffle.type = 'lowpass'; this.muffle.frequency.value = 20000; this.muffle.Q.value = 0.3; this.bgmDuck = G(1); this.adapt = G(1);   // duck、muffle:隕石時環境音讓開、耳朵悶住;bgmDuck:有配樂時讓一點
     const hp = c.createBiquadFilter(); hp.type = 'highpass'; hp.frequency.value = 32; hp.Q.value = 0.6; const air = c.createBiquadFilter(); air.type = 'highshelf'; air.frequency.value = 3600; air.gain.value = 1.8; const glue = c.createDynamicsCompressor(); glue.threshold.value = -11; glue.ratio.value = 1.8; glue.knee.value = 10; glue.attack.value = 0.03; glue.release.value = 0.35; const trim = G(db(0.6)); this.master = G(0);   // trim:抵掉瀏覽器壓縮器自帶的補償增益
    this.bus.connect(this.muffle).connect(this.duck).connect(this.bgmDuck).connect(this.adapt).connect(hp).connect(air).connect(glue).connect(trim); (this.limit ? trim.connect(this.limit) : trim).connect(this.master).connect(c.destination);
    this.rev = {}; this.revIn = G(1); this.revEnc = G(1); for (const [k, q] of Object.entries(ROOMS)) { const v = c.createConvolver(); v.normalize = false; v.buffer = (this._irs ??= {})[k] = this._ir(q, k); const g = G(0), direct = G(q.wet); g.connect(v); direct.connect(v); (q.enc ? this.revEnc : this.revIn).connect(g); v.connect(this.bus); this.rev[k] = { g, direct, w: 0 }; }
    for (let i = 0; i < VOICES + SPARE; i++) this.slots.push(this._slot());
    // 底床:立體聲,一段一段隨機接續,聽不出循環;人群分六個方位
    const st = (n, o) => new Bed(this, n, o); this.bedLp = {}; this.beds = {}; const bed = (k, file) => { const f = c.createBiquadFilter(); f.type = 'lowpass'; f.frequency.value = 18000; f.Q.value = 0.4; const g = G(0); f.connect(g).connect(this.bus); const send = G(0); g.connect(send).connect(k === 'far' ? this.revIn : this.revEnc); this.beds[k] = { b: st(file, f), f, g, send, L: -120 }; };
    bed('river', 'bed_river'); bed('wind', 'bed_wind'); bed('dawn', 'bed_dawn'); bed('field', 'bed_field'); bed('night', 'bed_night'); bed('inside', 'walla_in'); bed('far', 'walla_hi');
    this.sect = []; for (let i = 0; i < SECT; i++) { const p = this._panner(), f = c.createBiquadFilter(); f.type = 'lowpass'; f.Q.value = 0.4; const g = G(0), send = G(0); f.connect(g); g.connect(p).connect(this.bus); g.connect(send).connect(this.revIn); const enc = G(0.35); g.connect(enc).connect(this.revEnc); const lay = {}; for (const n of ['walla_lo', 'walla_mid', 'walla_hi', ...(i & 1 ? [] : ['feet'])]) { const q = G(0); q.connect(f); lay[n] = { g: q, b: st(n, q) }; } this.sect.push({ p, f, g, send, lay, a: (i + 0.5) / SECT * TAU, d: 30, L: -120 }); }
    // 載入:先底床與人聲,其餘背景解碼;離線時等全部
    const order = Object.keys(this.files).sort((a, b) => pri(a) - pri(b)), first = order.filter(k => pri(k) === 0), rest = order.filter(k => pri(k) !== 0); this.ready = Promise.all(first.map(k => this._load(k))).then(() => Promise.all(rest.map(k => this._load(k)))); await (this.off ? this.ready : Promise.all(first.map(k => this._loading[k])));
    this.on = true; this._fade(this.off ? 0.01 : 1.2); if (!this.off) this._watchFocus();
  }
  async _limiter() {
    try { const u = URL.createObjectURL(new Blob([LIMITER], { type: 'text/javascript' })); await this.ctx.audioWorklet.addModule(u); URL.revokeObjectURL(u); this.limit = new AudioWorkletNode(this.ctx, 'qm-limit', { numberOfInputs: 1, numberOfOutputs: 1, outputChannelCount: [2], processorOptions: { ceil: db(-1.5) } }); }
    catch { const l = this.limit = this.ctx.createDynamicsCompressor(); l.threshold.value = -9; l.knee.value = 3; l.ratio.value = 20; l.attack.value = 0.001; l.release.value = 0.12; }
  }
  // 解碼。低頻為主的檔用 24 千赫解,省一半記憶體;循環頭 20 毫秒改接自循環尾之後,接點完全連續
  _load(k) {
    this._loading ??= {}; return this._loading[k] ??= (async () => {
      const m = this.files[k], raw = await (await fetch(this.base + m.file)).arrayBuffer(), dec = m.half ? new OfflineAudioContext(m.ch, 1, 24000) : this.ctx, b = await dec.decodeAudioData(raw);
      if (m.loop) { const R = b.sampleRate, a = Math.round(m.loop[0] * R), z = Math.round(m.loop[1] * R), n = Math.min(Math.round(0.02 * R), b.length - z); for (let c = 0; c < b.numberOfChannels; c++) { const d = b.getChannelData(c); for (let i = 0; i < n; i++) d[a + i] = mix(d[z + i], d[a + i], i / n); } }
      this.buf[k] = b;
    })();
  }
  _panner() { const p = this.ctx.createPanner(); p.panningModel = 'HRTF'; p.distanceModel = 'inverse'; p.refDistance = 1; p.rolloffFactor = 0; p.positionZ.value = -1; return p; }
  _slot() {
    const c = this.ctx, lp = c.createBiquadFilter(), g = this.G(0), w = this.G(0), e = this.G(0), z = this.G(0), p = this._panner(); lp.type = 'lowpass'; lp.Q.value = 0.4; lp.channelCount = 1; lp.channelCountMode = 'explicit'; lp.connect(g); g.connect(p).connect(this.bus); g.connect(w).connect(this.revIn); g.connect(e).connect(this.revEnc); g.connect(z); return { lp, g, w, e, z, p, zone: null, v: null, free: 0 };
  }
  // 脈衝響應:早期反射 + 分頻衰減的散射尾巴。正規化成「人聲頻帶進多大、出多大」,ROOMS.wet 才有一致的意義
  _ir(q, name) {
    const c = this.ctx, R = c.sampleRate, n = Math.round(q.len * R), b = c.createBuffer(2, n, R), r = rng(name.length * 7919 + name.charCodeAt(0)), bands = [[90, 250, q.rt[0], q.tilt ? db(q.tilt) : 1], [250, 1000, q.rt[1], 1], [1000, 3500, q.rt[2], q.dull ? 0.5 : 0.85], [3500, 9000, q.rt[3], q.dull ? 0.12 : 0.5]].map(([a, z, t, g], i) => [a, z, t, g * Math.sqrt(1200 / (z - a)), [0.15, 0.5, 0.3, 0.05][i] * (R / 2) / (z - a)]); let E = 0; const out = [new Float32Array(n), new Float32Array(n)];
    for (let ch = 0; ch < 2; ch++) {
      const o = out[ch];
      for (const [lo, hi, rt, amp, mass] of bands) { // 二階帶通雜訊 × 指數衰減
        const w0 = TAU * Math.sqrt(lo * hi) / R, bw = Math.sqrt(hi / lo) - Math.sqrt(lo / hi), al = Math.sin(w0) * bw / 2, a0 = 1 + al, b0 = al / a0, a1 = -2 * Math.cos(w0) / a0, a2 = (1 - al) / a0; let x1 = 0, x2 = 0, y1 = 0, y2 = 0; const k = Math.exp(-6.91 / (rt * R)); let e = 1; const pre = Math.round(q.pre / 1000 * R), at = (q.slow ?? 0.012) * R;
        for (let i = pre; i < n; i++) { const x = (r() + r() + r() - 1.5) * 1.2, y = b0 * (x - x2) - a1 * y1 - a2 * y2; x2 = x1; x1 = x; y2 = y1; y1 = y; const j = i - pre; const v = y * e * amp * q.late * (j < at ? j / at : 1) * 0.5; o[i] += v; E += v * v * mass; e *= k; }
      }
      let lp = 0; const T = new Float32Array(n); for (const [ms, g, pan] of q.taps) { const i = Math.round((ms + (r() - 0.5) * 0.6) / 1000 * R), a = g * Math.sqrt(0.5 * (1 + (ch ? pan : -pan) * 0.85)) * (r() < 0.35 ? -1 : 1); for (let j = 0; j < 40 && i + j < n; j++) T[i + j] += a * Math.exp(-j / 5) * (0.6 + 0.4 * r()) * 0.6; }
      for (let i = 0; i < n; i++) { lp += (T[i] - lp) * (q.dull ? 0.25 : 0.55); o[i] += lp; E += lp * lp * 1.6; if (i > n * 0.85) o[i] *= (n - i) / (n * 0.15); }
    }
    const k = 1 / Math.sqrt(E / 2); for (let ch = 0; ch < 2; ch++) { const d = b.getChannelData(ch); for (let i = 0; i < n; i++) d[i] = out[ch][i] * k; } return b;
  }

  // ───────── 音量、靜音、失焦 ─────────
  setVolume(v) { this.volume = clamp(v, 0, 1.5); this._fade(0.15); }
  setMuted(b) { this.muted = !!b; this._fade(0.25); }
  _fade(tc) { if (!this.master) return; const t = this.ctx.currentTime, v = this.on && !this.muted ? this.volume * this.volume * this.focus : 0; this.master.gain.cancelScheduledValues(t); this.master.gain.setTargetAtTime(v, t, tc / 3); }
  _watchFocus() {
    const set = on => { if (this.focus === +on) return; this.focus = +on; clearTimeout(this.sleep); if (on) { this.ctx.resume(); this._fade(0.9); } else { this._fade(0.7); this.sleep = setTimeout(() => this.ctx?.suspend(), 1500); } };
    const f = () => set(!document.hidden && document.hasFocus()); this._ev = [[document, 'visibilitychange', f], [window, 'blur', f], [window, 'focus', f]]; for (const [o, e, g] of this._ev) o.addEventListener(e, g); if (this.opt.ignoreFocus) this._ev.splice(0).forEach(([o, e, g]) => o.removeEventListener(e, g));
  }
  dispose() {
    this.on = false; clearTimeout(this.sleep); for (const [o, e, g] of this._ev ?? []) o.removeEventListener(e, g); for (const s of this.slots) try { s.v?.src.stop(); } catch {} for (const b of [...Object.values(this.beds ?? {}).map(q => q.b), ...(this.sect ?? []).flatMap(q => Object.values(q.lay).map(l => l.b))]) b.stop(); if (this.ctx && !this.off && !this.opt.context) this.ctx.close(); this.buf = {}; this.slots = []; this.state.clear(); this.loops.clear();
  }

  // ───────── 每幀 ─────────
  update(dt, camera, world = {}) {
    if (!this.on || (this.ctx.state === 'suspended' && !this.off)) return; const c = this.ctx, t = this.now = c.currentTime, L = this.L; this.world = world; dt = Math.min(dt, 0.25); this.t += dt;
    const px = L.x, py = L.y, pz = L.z, e = camera.matrixWorldInverse.elements; for (let i = 0; i < 16; i++) L.e[i] = e[i]; const p = camera.matrixWorld?.elements; if (p) { L.x = p[12]; L.y = p[13]; L.z = p[14]; } else { L.x = camera.position.x; L.y = camera.position.y; L.z = camera.position.z; }
    const v = dt > 0 ? Math.hypot(L.x - px, L.y - py, L.z - pz) / dt : 0; L.v = v > 250 || L.v === undefined ? 0 : L.v + (v - L.v) * Math.min(1, dt / 0.5);   // 每秒超過 250 公尺當成跳接,不算風速
    L.zoom = camera.fov ? clamp(Math.tan(camera.fov * Math.PI / 360) / 0.3443, 0.35, 1.25) : 1;     // 鏡頭拉長焦,前方的聲音也跟著拉近
    this.hour = world.hour ?? this.S.day?.hour ?? 9.5; this.gust = this._gust(this.S.time ?? this.t); this.acc += dt; if (this.acc >= 0.09) { this._mix(world, this.acc); this.acc = 0; }
    this.steps = (this.steps ?? 0) * Math.exp(-dt / 1.5); this._emitters(world, dt); this._events(world, dt); this._voices(t);
  }
  _gust(t) { const d = this.S.frame?.data, w = d ? d[21 * 4 + 2] : 0; return clamp(((w || 0.55 + 0.25 * Math.sin(t * 0.13) + 0.12 * Math.sin(t * 0.37)) - 0.2) / 0.7 + 0.10 * Math.sin(t * 1.7) * Math.sin(t * 0.61), 0, 1.15); }
  _gy(x, z) { return this.S.ground?.y?.(x, z) ?? (this.opt.ground ? this.opt.ground(x, z) : lineDist(this.river, x, z)[0] < 0 ? -1.5 : 2.8); }
  // 橋上與橋下
  _deck(x, y, z) { const s = x * BRIDGE.ux + z * BRIDGE.uz, q = -x * BRIDGE.uz + z * BRIDGE.ux; return Math.abs(s) < BRIDGE.end && Math.abs(q) < BRIDGE.width / 2 + 0.6 ? y - deckY(s) : null; }

  // 混音:離河、樹、人群、高度、時辰 → 各底床音量;空間 → 殘響
  _mix(world, dt) {
    const L = this.L, t = this.now, h0 = this.hour, r = this.r, on = this.stats.L; const set = (p, v, tc = 0.35) => p.setTargetAtTime(v, t, tc);
    const gy = Math.max(0, this._gy(L.x, L.z)), dk = this._deck(L.x, L.y, L.z), onDeck = dk !== null && dk > -0.4, h = L.h = Math.max(0.4, onDeck ? dk : L.y - gy), [rd] = lineDist(this.river, L.x, L.z);
    const night = h0 < 12 ? 1 - smooth(4.7, 6.1, h0) : smooth(18.9, 20.4, h0), dawn = smooth(4.1, 5.2, h0) * (1 - smooth(7.4, 9.6, h0)), dusk = smooth(16.8, 18, h0) * (1 - smooth(19.3, 20.2, h0)), day = 1 - night, chat = this.chat = world.hourly ? 0.35 + 0.65 * Math.min(1, curve(HOURS, h0) * 1.6) : curve(HOURS, h0); this.tod = { night, dawn, dusk, day };
    const north = smooth(-40, -66, L.z) * (1 - smooth(-60, -84, L.x) * smooth(-120, -100, L.z)), south = smooth(46, 74, L.z), inCity = smooth(-146, -160, L.x) * (1 - smooth(75, 110, Math.abs(L.z - 24))), rural = this.rural = Math.max(smooth(96, 134, L.x), Math.max(north, south) * (1 - inCity)), up = smooth(10, 70, h);

    // 空間
    const s = L.x * BRIDGE.ux + L.z * BRIDGE.uz, q = -L.x * BRIDGE.uz + L.z * BRIDGE.ux, zb = this.under = (1 - smooth(BRIDGE.width / 2 + 0.3, BRIDGE.width / 2 + 3.2, Math.abs(q))) * (1 - smooth(BRIDGE.half - 1, BRIDGE.half + 4.5, Math.abs(s))) * (1 - smooth(-1.1, 0.2, L.y - deckY(s)));
    const wx = wallX(L.z), zg = this.inGate = (1 - smooth(WALL.half - 2.5, WALL.half + 5, Math.abs(L.x - wx))) * (1 - smooth(2.6, 6, Math.abs(L.z - WALL.gateZ))) * (1 - smooth(7.5, 10, h));
    let sd = 1e9; for (const l of this.streets) { const d = lineDist(l, L.x, L.z)[0]; if (d < sd) sd = d; } const zs = (1 - smooth(0, 14, sd)) * (1 - smooth(5, 15, h)) * (1 - rural) * (1 - zb) * (1 - zg) * (1 - (onDeck ? 0.75 : 0)) * (1 - 0.6 * smooth(6, -4, rd)), zo = (1 - zb) * (1 - zg) * (1 - 0.6 * zs), W = { bridge: zb, gate: zg, street: zs, open: zo };
    for (const k in W) { const v = W[k] * ROOMS[k].wet; if (Math.abs(v - this.rev[k].w) > 0.002) { set(this.rev[k].g.gain, v, 0.28); this.rev[k].w = v; } } this.stats.zone = W;

    // 水:線音源,離得遠也只慢慢小下去;橋下反射更響
    const T = this.trees(world), D = Math.hypot(Math.max(0, rd), Math.max(0.6, L.y)), river = -33.5 - 12 * Math.log10(Math.max(1, D / 3.5)) + 1.5 * zb - 3 * up;
    const wind = -48 + 6 * smooth(1.5, 9, h) + 11 * smooth(8, 48, h) + 5 * smooth(50, 160, h) + (this.gust - 0.5) * 9 + 8 * smooth(5, 38, L.v) - 7 * zg - 4 * zb, leafy = clamp(T.n / 14, 0, 1), birdy = Math.max(rural, leafy * 0.7) * (1 - 0.75 * up);
    const dawnL = -29 + dB(Math.sqrt(dawn + dusk * 0.12 * leafy)) + dB(0.25 + 0.75 * birdy) - 6 * up - 9 * zg, fieldL = -33 + dB(Math.sqrt(Math.max(1e-6, day * (1 - 0.6 * dawn)))) + dB(0.10 + 0.9 * Math.max(rural, leafy * 0.35)) - 7 * up - 9 * zg, nightL = -28.5 + dB(Math.sqrt(night)) + dB(0.35 + 0.65 * Math.max(rural, leafy * 0.7)) - 8 * up - 8 * zg;

    // 人群:以聽者為心切六個方位、九圈,逐格問密度,照距離平方反比與空氣吸收加總
    const dens = world.density, RG = [1.8, 3.6, 6.5, 11, 18, 29, 46, 74, 118, 185]; let near = 0, tot = 0, far = 0, fx = 0, fz = 0, fd = 0, persons = 0; const wall = this._wallOpen();
    for (const S of this.sect) {
      let I = 0, I0 = 0, dw = 0, De = 0, nr = 0;
      if (dens) for (let i = 1; i < RG.length; i++) {
        const r0 = RG[i - 1], r1 = RG[i], rm = Math.sqrt(r0 * r1), A = (r1 * r1 - r0 * r0) * Math.PI / SECT; let v = 0; for (const o of i > 3 ? [-0.28, 0, 0.28] : [0]) { const x = L.x + Math.cos(S.a + o) * rm, z = L.z + Math.sin(S.a + o) * rm; v += dens(x, z) * wall(x, z); } if (i > 3) v /= 3; if (!(v > 0.002)) continue;
        const R2 = rm * rm + h * h, w = v * A / R2, air = 1 / (1 + rm / 240); const q = i <= 6 ? 1 : i === 7 ? 0.75 : i === 8 ? 0.25 : 0; if (q) { I += w * air * q; dw += w * q * Math.sqrt(R2); De += w * q * v; if (i <= 4) nr += v * A; } I0 += w * air; if (q < 1) { const g = w * air * (1 - q); far += g; fx += Math.cos(S.a) * g; fz += Math.sin(S.a) * g; fd += g * Math.sqrt(R2); }
      }
      persons += nr; near += I; tot += I0; S.I = I; S.dn = I ? De / I : 0; S.d = I ? Math.max(3, dw / I) : 30;
    }
    // 人越多越響,但壓著走(十倍的人只響 5 dB)
    const lev = I => I > 1e-6 ? Math.max(-70, -23 + (10 * Math.log10(I) - 4) * 0.52 + 11 * Math.log10(chat)) : -120; this.persons = persons; this.crowd = tot * chat; let sum = 0;
    for (const S of this.sect) {
      S.sw = (S.sw ?? 0) + ((S.st ?? 0) - (S.sw ?? 0)) * Math.min(1, dt / 1.6); if (!(t < S.sn)) { S.st = (r() - 0.5) * 9; S.sn = t + 2 + r() * 5; } const l = S.L = lev(S.I * SECT) - 7.8 - 7 * zb + S.sw + 3.5 * this._look(Math.cos(S.a), 0, Math.sin(S.a)), x = L.x + Math.cos(S.a) * S.d, z = L.z + Math.sin(S.a) * S.d; S.x = x; S.y = L.y - h + 1.5; S.z = z; set(S.g.gain, l > -75 ? db(l + 23) : 0); set(S.f.frequency, airCut(Math.hypot(S.d, h) * 1.3) * (1 - 0.8 * zb)); set(S.send.gain, clamp((S.d / 14) ** 0.6, 0.35, 1.7) * 0.6); sum += db(l + 23) ** 2;
      const k = S.dn, a = 1 - smooth(0.12, 0.42, k), c = smooth(0.45, 0.85, k), b = Math.max(0, 1 - a - c), f = S.lay; for (const [n, v] of [['walla_lo', a], ['walla_mid', b], ['walla_hi', c]]) f[n].b.level(l > -62 ? Math.sqrt(v) : 0, t); if (f.feet) f.feet.b.level(l > -58 && !onDeck ? 0.55 * smooth(14, 4, h) * smooth(0.05, 0.3, k) * (1 - 0.6 * smooth(3, 24, this.steps ?? 0)) : 0, t);
    }
    const fl = lev(far) - 7 + 9 * up - 5 * zg - 6 * zb, fdist = far ? fd / far : 100;
    // 室內:走進酒肆附近,點音源讓位給寬的立體聲
    let ins = 0; for (const m of world.emitters ?? []) if (EMIT[m.kind]?.inside) { const d = Math.hypot(m.x - L.x, (m.y ?? 3) - L.y, m.z - L.z); ins = Math.max(ins, 1 - smooth(2.5, 9, d)); } this.ins = ins;

    const put = (k, l, cut, send = 0) => { const b = this.beds[k]; b.L = l; const a = l > -66; b.b.level(a ? 1 : 0, t); set(b.g.gain, a ? db(l + 23) : 0); set(b.f.frequency, cut); set(b.send.gain, send); if (a) sum += db(l + 23) ** 2; on[k] = +l.toFixed(1); };
    put('river', river, airCut(D * 1.6), zb * 0.2); put('wind', wind, 3500 + 9000 * smooth(2, 30, h)); put('dawn', dawnL, 15000 - 9000 * up - 8000 * zg, zg * 0.7); put('field', fieldL, 15000 - 9000 * up - 8000 * zg, zg * 0.7); put('night', nightL, 14000 - 8000 * up - 8000 * zg, zg * 0.7); put('inside', -26 + dB(ins * ins) + dB(Math.sqrt(chat)), 9000); put('far', fl, clamp(airCut(fdist * 1.5), 700, 5200), 0.55);
    // 耳朵的適應:整體太靜慢慢放大、太吵慢慢收,對比留一半
    const now = this.now; for (const q of this.slots) if (q.v && q.v.until > now) sum += db(q.v.L + 23) ** 2 * q.v.mass; const Lt = 10 * Math.log10(sum + 1e-9) - 23, ad = clamp((TARGET - 5 * night - Lt) * 0.45, -6, 6); this.stats.total = +Lt.toFixed(1); this.ad = this.ad === undefined ? ad : this.ad + (ad - this.ad) * Math.min(1, dt / 2.2); set(this.adapt.gain, db(this.ad), 0.3); on.adapt = +this.ad.toFixed(1); on.crowd = +lev(near).toFixed(1); on.persons = Math.round(persons);
    for (const b of Object.values(this.beds)) b.b.tick(t); for (const S of this.sect) for (const k in S.lay) S.lay[k].b.tick(t); this._ambient(world, h, rd);
  }
  // 單位方向與視線的接近程度 0~1
  _look(x, y, z) { const e = this.L.e; return smooth(0.55, 0.95, -(e[2] * x + e[6] * y + e[10] * z)); }
  // 城牆擋聲:線穿過牆就悶掉,只有穿過門洞的漏得出來
  _wallOpen() { const L = this.L, a = L.x - wallX(L.z), lo = L.y < WALL.h + 5; return (x, z) => { const b = x - wallX(z); if (!lo || a * b > 0) return 1; const u = a / (a - b), zc = L.z + (z - L.z) * u; return Math.abs(zc - WALL.gateZ) < 3.6 ? 0.7 : 0.05; }; }
  trees(world) {
    const T = world.trees; if (T && (this._tr !== T || this._tn !== T.length)) { this._tr = T; this._tn = T.length; this.grid = new Map(); for (const q of T) { const x = q[0] ?? q.x, z = q[1] ?? q.z, k = Math.floor(x / 20) * 1000 + Math.floor(z / 20); (this.grid.get(k) ?? this.grid.set(k, []).get(k)).push([x, z, q[2] ?? 6]); } }
    const L = this.L, near = []; if (this.grid) for (let i = -3; i <= 3; i++) for (let j = -3; j <= 3; j++) { const g = this.grid.get((Math.floor(L.x / 20) + i) * 1000 + Math.floor(L.z / 20) + j); if (g) for (const q of g) { const d = Math.hypot(q[0] - L.x, q[1] - L.z); if (d < 70) near.push([d, q]); } } let n = 0; for (const [d] of near) n += 1 / (1 + (d / 22) ** 2); return (this.nearTrees = { list: near, n });
  }

  // ───────── 自帶的循環點:岸邊、橋板、柳樹、溪、塘 ─────────
  _ambient(world, h, rd) {
    const L = this.L, A = this.auto = [], add = (key, file, lv, r0, x, y, z, o) => A.push({ key, file, lv, r0, x, y, z, ...o }), near = line => { let b = 1e9, k = 0; for (let i = 0; i < line.length; i++) { const d = (line[i][0] - L.x) ** 2 + (line[i][1] - L.z) ** 2; if (d < b) { b = d; k = i; } } return k; };
    if (rd < 60 && L.y < 45) { const k = near(this.river); for (const [n, o, sd] of this.under > 0.4 ? [['a', 0, 1], ['d', 0, -1]] : [['a', 0, 1], ['b', this.t % 60 < 30 ? -6 : 6, 1]]) { const q = this.river[clamp(k + o, 0, this.river.length - 1)], nx = -q[4], nz = q[3], c = (L.x - q[0]) * nx + (L.z - q[1]) * nz, e = Math.sign(c || 1) * sd * (q[2] / 2 - 0.6); add('lap' + n, 'lap', -17 - (o ? 4 : 0) + 4 * this.under, 2.5, q[0] + nx * e, 0, q[1] + nz * e); } }
    // 橋板上的腳步:在聽者前後左右各一處,另一處在橋的另一頭
    if (Math.abs(L.x) < 90 && world.density) { const ls = L.x * BRIDGE.ux + L.z * BRIDGE.uz; for (const [i, s0, q, g] of [[0, clamp(ls, -7, 7) - 6, 2.6, 0], [1, clamp(ls, -7, 7) + 6, -2.6, 0], [2, ls > 0 ? -11 : 11, 0, -3]]) { const x = s0 * BRIDGE.ux - q * BRIDGE.uz, z = s0 * BRIDGE.uz + q * BRIDGE.ux, d = world.density(x, z) * this.chat; if (d > 0.04) add('deck' + i, 'deck', -8 + g + 7 * Math.log10(d) + 4 * this.under - 6 * smooth(3, 24, this.steps ?? 0), 3, x, deckY(s0), z, { mute: this.under * 0.55 }); } }
    const c = this.creek[near(this.creek)], cd = Math.hypot(c[0] - L.x, c[1] - L.z); if (cd < 90) add('brook', 'brook', -15, 3, c[0], 0.5, c[1]);
    // 柳:附近的樹依方位各挑一叢,音量跟著畫面上的風
    const pick = [null, null, null]; for (const q of this.nearTrees?.list ?? []) { if (q[0] > 45) continue; const k = Math.floor((Math.atan2(q[1][1] - L.z, q[1][0] - L.x) / TAU + 1) * 3) % 3; if (!pick[k] || q[0] < pick[k][0]) pick[k] = q; } pick.forEach((q, i) => q && add('leaf' + i, 'leaves', -39 + 17 * this.gust, 3, q[1][0], this._gy(q[1][0], q[1][1]) + 4.5, q[1][1], { cut: 3500 + 9000 * this.gust }));
    if (this.tod.night > 0.05 || this.tod.dusk > 0.3) { const m = this.moat[near(this.moat)], f = L.x < -60 ? m : c, lv = -4 + dB(Math.sqrt(Math.max(this.tod.night, this.tod.dusk * 0.4))); if (Math.hypot(f[0] - L.x, f[1] - L.z) < 130) add('frogA', 'frogs', lv, 5, f[0], 0.4, f[1]); const k = this.river[clamp(near(this.river) + 7, 0, this.river.length - 1)]; if (Math.hypot(k[0] - L.x, k[1] - L.z) < 110) add('frogB', 'frogs', lv - 5, 5, k[0] - k[4] * (k[2] / 2 + 2), 0.4, k[1] + k[3] * (k[2] / 2 + 2), { rate: 0.94 }); }
  }

  // ───────── 世界給的音源 ─────────
  _emitters(world, dt) {
    const L = this.L, t = this.now, T = this.tod, C = this.cand = []; if (!T) return; for (const a of this.auto ?? []) C.push(a);
    const env = { gust: this.gust, hour: this.hour }; let i = 0;
    for (const m of world.emitters ?? []) {
      const K = EMIT[m.kind], id = 'e' + (m.id ?? i); i++; if (!K) { this._unknown(m.kind); continue; } const y = m.y ?? this._gy(m.x, m.z) + 1, d = Math.hypot(m.x - L.x, y - L.y, m.z - L.z); if (d > 260) continue; let k = dB(m.gain ?? 1); if (K.night) k += dB(Math.sqrt(T.night)); if (K.day) k += dB(1 - T.night); if (K.crowd) k += dB(Math.sqrt(this.chat)) * 0.8; if (k < -40) continue;
      if (K.loop) C.push({ key: id, file: K.loop[0], lv: K.loop[1] + k - (K.inside ? 14 * this.ins : 0), r0: K.loop[2], x: m.x, y, z: m.z });
      if (K.seq && d < 170) { let s = this.state.get(id); if (!s) this.state.set(id, s = { t: t + this.r() * (K.first ?? 3) }); if (s.t < t - 0.6) s.t = t + this.r() * 0.5; while (s.t < t + 0.12) { const at = Math.max(t, s.t); s.t += Math.max(0.05, K.seq(s, (kind, g = 0, after = 0, rate = 1) => this._shot(kind, m.x, y, m.z, g + k, { at: at + after, rate }), this.r, env)); } }
    }
    for (const m of world.movers?.() ?? []) this._mover(m, C, dt);
  }
  _mover(m, C, dt) {
    const K = MOVE[m.kind], L = this.L, t = this.now, r = this.r; if (!K) return this._unknown(m.kind); m.y ??= this._gy(m.x, m.z); const d = Math.hypot(m.x - L.x, m.y - L.y, m.z - L.z); if (d > 240) return; let s = this.state.get('m' + m.id); if (!s) this.state.set('m' + m.id, s = { ph: r(), n: r() * 8 | 0, t: t + r() * 3, c: t + r() * 2, v: 0.96 + r() * 0.08 }); const v = m.speed ?? 0, g = dB(m.gain ?? 1), P = (k, l, o) => this._shot(k, m.x, m.y, m.z, l + g, o);
    if (K.loop) { const q = K.v ? clamp(v / K.v, 0, 1.4) : 1; if (q > 0.06) C.push({ key: 'm' + m.id, file: K.loop[0], lv: K.loop[1] + g + (K.v ? 12 * Math.log10(q) : 0), r0: K.loop[2], x: m.x, y: m.y, z: m.z, rate: s.v * (K.v ? 0.72 + 0.28 * q : 1) }); }
    if (K.stride && v > 0.05 && d < 70) { s.ph += v * dt / K.stride; while (s.ph >= 1) { s.ph -= 1; s.n++; P(K.feet, K.fdb + (s.n & 1 ? 0 : -1.5), { rate: K.rate ?? 1, y: 0 }); if (K.bell && s.n % K.bell[1] === 0) this._shot(K.bell[0], m.x, m.y + 1.3, m.z, K.bell[2] + g, { rate: K.bell[3] * s.v }); if (K.yoke && s.n % K.yoke === 0) this._shot('yoke', m.x, m.y + 1.4, m.z, g, { rate: s.v }); } }
    if (K.cyc && t > s.c) { s.c = t + K.cyc[1] * (0.95 + r() * 0.1) / clamp(v / 0.7, 0.75, 1.3); if (v > 0.08) P(K.cyc[0], K.cyc[2], { rate: s.v }); if (K.crew && r() < 0.35) P('heave', -4); }
    if (K.creak && t > s.t) { s.t = t + 2.5 + r() * 6; P(r() < 0.6 ? 'creak' : 'crack', -r() * 5, { rate: 0.8 }); } if (K.call && t > s.t) { if (s.k) P(K.call[0], 0); s.k = 1; s.t = t + K.call[1] * (0.4 + 1.2 * r()); }
    if (K.chant && t > s.t && v > 0.05) { const f = smooth(22, 48, d); if (f > 0.05) { const q = s.q = (s.q ?? 0) + 1; if (q % 9 < 7) { P('chant_lead', dB(f) - (q % 3 ? 2 : 0), { cut: 2600 }); P('chant_resp', dB(f), { at: t + 1.5 + r() * 0.12, cut: 2200 }); } } else if (r() < 0.6) P('heave', -7); s.t = t + 3.5 + r() * 0.35; }
  }
  _unknown(k) { (this._warned ??= new Set()).has(k) || (this._warned.add(k), console.info('聲場不認得的音源:', k)); }

  // ───────── 隨機事件:鳥獸、近處的人、叫賣、打更 ─────────
  _events(world, dt) {
    const T = this.tod; if (!T) return; const L = this.L, r = this.r, h = L.h, low = 1 - smooth(18, 60, h), t = this.now, tr = this.nearTrees?.list ?? [], P = (per, f) => { if (r() < per * dt / 60) f(); };
    const around = (a, b) => { const q = a + (b - a) * Math.sqrt(r()), w = r() * TAU; return [L.x + Math.cos(w) * q, L.z + Math.sin(w) * q]; }, tree = () => tr[r() * tr.length | 0]?.[1], inTree = (k, g = 0) => { const q = tree(); if (q) this._shot(k, q[0], this._gy(q[0], q[1]) + (q[2] ?? 6) * (0.6 + 0.4 * r()), q[1], g); }, house = (a, b) => { for (let i = 0; i < 12; i++) { const p = this.streetPts[r() * this.streetPts.length | 0], d = Math.hypot(p[0] - L.x, p[1] - L.z); if (d > a && d < b) return [p[0] + (r() - 0.5) * 24, p[1] + (r() - 0.5) * 24]; } return around(a, b); }, fly = (k, g, y, sp, o = {}) => { const [x, z] = around(12, 45), w = r() * TAU; this._shot(k, x, L.y - h + y, z, g, { vx: Math.cos(w) * sp, vz: Math.sin(w) * sp, ...o }); };
    const n = Math.min(1, tr.length / 25), R = this.rural, day = T.day * (1 - T.dusk * 0.5);
    if (n) { P(n * low * (7 * T.dawn + 3.2 * day), () => inTree('oriole')); P(n * low * (4 * T.dawn + 2.6 * day), () => inTree('sparrow')); P(n * low * (2 * T.dawn + 1.0 * day), () => inTree('magpie')); P(n * low * (2.4 * T.dawn + 1.2 * day), () => inTree('dove', -3)); P(n * low * 0.5 * T.day, () => inTree('wings')); }
    P(low * (4 + 5 * smooth(60, 5, Math.abs(L.x))) * day, () => fly('swallow', 0, 5 + r() * 9, 6 + r() * 5));                                     // 燕子低飛過街過河
    P(low * T.dusk * 9, () => { const [x, z] = around(40, 120), w = r() * TAU, m = 2 + (r() * 4 | 0); for (let i = 0; i < m; i++) this._shot('crow', x + r() * 14, L.y - h + 22 + r() * 16, z + r() * 14, -r() * 5, { at: t + i * (0.35 + r() * 0.6), vx: Math.cos(w) * 7, vz: Math.sin(w) * 7 }); }); P(0.5 * day * (0.4 + R), () => { const [x, z] = around(50, 130); this._shot('crow', x, L.y - h + 18, z, -4); });
    const cock = Math.max(smooth(3.6, 4.6, this.hour) * (1 - smooth(6.8, 8.4, this.hour)) * 11, 0.7 * day); P(cock * low, () => { const [x, z] = house(35, 170); this._shot('rooster', x, 4, z, -r() * 4); if (r() < 0.55 * T.dawn) { const [a, b] = house(60, 200); this._shot('rooster', a, 4, b, -4, { at: t + 2.4 + r() * 2.2, rate: 0.92 + r() * 0.14 }); } });
    P((1.1 + 0.7 * T.night) * (1 - 0.6 * smooth(30, 90, h)), () => { const [x, z] = house(30, 170), m = 1 + (r() * 3 | 0); for (let i = 0; i < m; i++) this._shot('dog', x, 3.4, z, -2 - r() * 3, { at: t + i * (0.9 + r() * 0.5), rate: 0.97 }); });
    P(1.2 * R * day * low, () => { const [x, z] = around(30, 120); this._shot('cow', x, 3, z, -4); }); P(0.8 * R * low * T.day, () => { const [x, z] = house(20, 80); this._shot('hen', x, 3.2, z, 0); });
    // 橋身受力的吱嘎(人越多越勤)、橋下滴水、門洞裡的鴿子、河面偶爾一聲水花、遠處人家的敲打
    const bd = Math.hypot(L.x, L.z); if (bd < 32 && world.density) { const k = world.density(0, 0) * (0.3 + 0.7 * this.chat); P(16 * k, () => { const s = (r() - 0.5) * 26, q = (r() - 0.5) * 6, x = s * BRIDGE.ux - q * BRIDGE.uz, z = s * BRIDGE.uz + q * BRIDGE.ux; this._shot(r() < 0.45 ? 'creak' : 'crack', x, deckY(s) - 0.7, z, -5 + 4 * this.under, { rate: 0.75 + r() * 0.2, mute: 0 }); }); }
    if (this.under > 0.3) P(26 * this.under, () => { const [x, z] = around(1, 7); this._shot('drip', x, 0.1, z, 4); }); if (this.inGate > 0.3) P(4 * T.day, () => this._shot(r() < 0.7 ? 'dove' : 'wings', L.x + (r() - 0.5) * 14, L.y - h + 7, WALL.gateZ + (r() - 0.5) * 4, -2));
    P((1.4 + 1.6 * R) * low, () => { const p = this.river[r() * this.river.length | 0], d = Math.hypot(p[0] - L.x, p[1] - L.z); if (d < 70) this._shot(r() < 0.6 ? 'splash' : 'duck', p[0] + (r() - 0.5) * p[2] * 0.7, 0.1, p[1] + (r() - 0.5) * 8, -7); });
    P(2.2 * (1 - R) * day * low, () => { const [x, z] = house(35, 120), k = ['nail', 'nail', 'chop', 'saw', 'hen'][r() * 5 | 0], n = k === 'hen' ? 1 : 3 + (r() * 4 | 0); for (let i = 0; i < n; i++) this._shot(k, x, 3.5, z, -2, { at: t + i * (0.4 + r() * 0.06), rate: 0.95 }); });
    // 近處的人:密度夠的地方冒出一兩句話、一聲笑、小孩、叫賣
    if (world.density && this.persons > 0.5 && h < 26) {
      const k = Math.min(1, this.persons / 30) * this.chat * (1 - smooth(12, 26, h)), spot = (a, b, min = 0.12) => { for (let i = 0; i < 7; i++) { const [x, z] = around(a, b), v = world.density(x, z); if (v > min && r() < 0.25 + v) return [x, z]; } }, say = (kind, a, b, g, o) => { const p = spot(a, b); if (p) { const u = this._deck(p[0], 9, p[1]); this._shot(kind, p[0], (u === null ? this._gy(p[0], p[1]) : 9 - u) + 1.5, p[1], g, o); } };
      P(95 * k, () => say('talk', 2.5, 15, 0)); P(6 * k, () => say('laugh', 4, 20, -1)); P(3.5 * k * (1 - T.night), () => say('kid', 6, 26, -1)); P(9 * k, () => say('clink', 4, 14, 0)); P(4 * k, () => say('heave', 8, 34, -3));
    }
    if (world.density && this.crowd > 0.02 && h < 60) P(4.2 * Math.min(1, this.crowd * 1.4) * (1 - T.night * 0.75) * low, () => { for (let i = 0; i < 10; i++) { const [x, z] = around(18, 95); if (world.density(x, z) > 0.3) { this._shot('call', x, this._gy(x, z) + 1.7, z, -1, { rate: 0.94 + r() * 0.1 }); break; } } });
    this._watch(t); this.stats.t = t;
  }
  // 夜裡打更、五更後僧人沿街敲鐵牌子木魚報曉:沿大街走,邊走邊敲
  _watch(t) {
    const h = this.hour, W = this.wk ??= { u: this.r(), t: t + 1.5 + this.r() * 3, k: 0 }, ng = h >= 19 || h < 5, dawnman = h >= 4.4 && h < 6.6; if (!ng && !dawnman) return; if (t < W.t) return; const L = this.L; if (W.u !== null && !W.p) { let b = null, bd = 1e9; for (const p of this.streetPts) { const d = Math.abs(Math.hypot(p[0] - L.x, p[1] - L.z) - 55); if (d < bd) { bd = d; b = p; } } W.p = [b[0], b[1]]; W.d = [b[3], b[4]]; }
    W.p[0] += W.d[0] * 5; W.p[1] += W.d[1] * 5; const far = Math.hypot(W.p[0] - L.x, W.p[1] - L.z); if (far > 130) { W.p = null; W.t = t + 0.2; return; } const y = this._gy(W.p[0], W.p[1]) + 1.4;
    if (dawnman && h >= 4.8) { for (let i = 0; i < 4; i++) this._shot(W.k & 1 ? 'woodfish' : 'iron', W.p[0], y, W.p[1], W.k & 1 ? 5 : -3, { at: t + i * 0.62 }); W.k++; W.t = t + 4.6 + this.r() * 3; return; }
    const g = Math.floor(((h + 24 - 19) % 24) / 2), pat = WATCH[clamp(g, 0, 4)]; for (const a of pat) this._shot('clapper', W.p[0], y, W.p[1], 0, { at: t + a }); if (W.k++ % 3 === 0) this._shot('gong', W.p[0], y, W.p[1], -2, { at: t + pat[pat.length - 1] + 0.7 }); W.t = t + pat[pat.length - 1] + 5.5 + this.r() * 3;
  }

  // ───────── 發聲 ─────────
  hit(kind, x, y, z, gain = 1) { if (!this.on || this.now === undefined || !Number.isFinite(x + y + z)) return; if (kind.startsWith('step')) this.steps = Math.min(40, (this.steps ?? 0) + 1); this._shot(ALIAS[kind] ?? kind, x, y, z, dB(gain), {}); }
  // 1 公尺音量 lv → 聽者處:[音量 dB, 距離, 截止頻率, 濕度]
  _hear(lv, r0, p, x, y, z, o = {}) {
    const L = this.L; let dx = x - L.x, dy = y - L.y, dz = z - L.z, d = Math.sqrt(dx * dx + dy * dy + dz * dz); if (L.zoom < 1 && d > 1) { const e = L.e, f = -(e[2] * x + e[6] * y + e[10] * z + e[14]) / d; if (f > 0.85) d *= mix(1, L.zoom, smooth(0.85, 0.97, f)); }
    let l = lv - 20 * p * Math.log10(Math.max(d, r0)), cut = Math.min(airCut(d), o.cut ?? 20000), occ = o.mute ?? 0;
    if (this._wall ??= null) occ = Math.max(occ, 1 - this._wall(x, z)); if (this.under > 0.3) { const k = this._deck(x, y, z); if (k !== null && k > -0.5 && !o.mute) occ = Math.max(occ, 0.7 * this.under); } if (occ > 0.02) { l -= 11 * occ; cut *= 1 - 0.75 * occ; }
    return [l - d * 0.012 + (d > 3 ? 2.5 * this._look(dx / d, dy / d, dz / d) : 0), d, cut, clamp((d / 12) ** 0.6, 0.28, 3.2)];
  }
  _pos(q, x, y, z) { const e = this.L.e, X = e[0] * x + e[4] * y + e[8] * z + e[12], Y = e[1] * x + e[5] * y + e[9] * z + e[13], Z = e[2] * x + e[6] * y + e[10] * z + e[14], d = Math.sqrt(X * X + Y * Y + Z * Z) || 1; q.positionX.value = X / d; q.positionY.value = Y / d; q.positionZ.value = Z / d; }
  _shot(kind, x, y, z, g = 0, o = {}) {
    if (kind === 'step' || kind === 'step_dirt' || kind === 'hoof') { const k = this._deck(x, y, z); if (k !== null && k > -1 && k < 1.2) kind = kind === 'hoof' ? 'hoof_wood' : 'step_wood'; else if (kind === 'step') kind = 'step_dirt'; }
    const Q = SHOT[kind]; if (!Q) return this._unknown(kind); const cu = this.cuts[Q[0]], b = cu && this.buf[cu.file]; if (!b) return; const r = this.r, lvl = Q[1] + g + (r() - 0.5) * Q[3], [l, d, cut, wet] = this._hear(lvl, Q[2], Q[6], x, y, z, o); if (l < Math.max(-60, (this.stats.total ?? -60) - 21)) return; this.stats.shots++;
    let n = 0, weak = null; for (const s of this.slots) if (s.v && s.v.until > this.now) { if (s.v.kind === kind) { n++; if (!weak || s.v.L < weak.v.L) weak = s; } } if (n >= Q[5]) { if (weak.v.L > l - 1) { this.stats.drop++; return; } this._stop(weak); }
    let i = r() * cu.list.length | 0; if (i === cu.last && cu.list.length > 1) i = (i + 1) % cu.list.length; cu.last = i; const [at, dur, lv] = cu.list[i], s = this._take(l); if (!s) { this.stats.drop++; return; }
    const src = this.ctx.createBufferSource(); src.buffer = b; src.playbackRate.value = (o.rate ?? 1) * (1 + (r() - 0.5) * 2 * Q[4]); // 瀏覽器的 HRTF 換方位要 43 毫秒交叉淡化:先放切片前的一小段靜音讓方位就定位,起音才不會跑到上一個聲音的位置
    const rt = src.playbackRate.value, t0 = Math.max(this.now, o.at ?? 0) + clamp(d / SOUND, LEAD, 0.35); src.start(t0 - LEAD, at - LEAD * rt, dur + LEAD * rt); this._play(s, { kind, src, L: l, lv: lvl, trim: -lv - 23 + 3 + MONO, r0: Q[2], p: Q[6], x, y, z, vx: o.vx ?? 0, vz: o.vz ?? 0, o, until: t0 + dur / rt + 0.05, born: this.now }, l, cut, wet);
  }
  // 找一個空位;滿了就讓最小聲的退場
  _take(l) {
    let act = 0, weak = null, free = null; for (const s of this.slots) { const live = s.v && s.v.until > this.now; if (live) { act++; if (!weak || s.v.L < weak.v.L) weak = s; } else if (s.free <= this.now && (!free || s.free < free.free)) free = s; }
    if (act >= VOICES || !free) { if (!weak || weak.v.L > l - 1.5) return null; this._stop(weak); if (!free) return null; } this.stats.voices = act; if (act > this.stats.peak) this.stats.peak = act; return free;
  }
  _play(s, v, l, cut, wet) {
    const t = this.now; s.v = v; v.src.connect(s.lp); s.lp.frequency.cancelScheduledValues(t); s.lp.frequency.setValueAtTime(cut, t); s.g.gain.cancelScheduledValues(t); if (v.loop) { s.g.gain.setValueAtTime(0, t); s.g.gain.setTargetAtTime(db(l + v.trim + 23), t, 0.18); } else s.g.gain.setValueAtTime(db(l + v.trim + 23), t); s.w.gain.cancelScheduledValues(t); s.w.gain.setValueAtTime(wet, t); this._pos(s.p, v.x, v.y, v.z); v.d = Math.hypot(v.x - this.L.x, v.y - this.L.y, v.z - this.L.z); v.g = l; v.cut = cut; v.wet = v.loop ? 0.7 : 1; v.mass = v.loop ? 1 : clamp((v.until - v.born) / 2.6, 0.12, 0.9);
    // 音源自己在橋下或門洞裡:不管聽者在哪,都帶著那個空間的回聲
    const u = this._deck(v.x, v.y, v.z), zone = Math.abs(v.x - wallX(v.z)) < WALL.half && Math.abs(v.z - WALL.gateZ) < 4 ? 'gate' : u !== null && u < -1.2 && v.y < 4 ? 'bridge' : null; if (zone !== s.zone) { if (s.zone) s.z.disconnect(); if (zone) s.z.connect(this.rev[zone].direct); s.zone = zone; } const into = zone === 'gate' ? this.inGate : zone ? this.under : 0; s.z.gain.setValueAtTime(zone ? 0.8 * v.wet * (1 - into) : 0, t); s.e.gain.cancelScheduledValues(t); s.e.gain.setValueAtTime(v.wet * (zone ? clamp(v.d / 6, 0.35, 1.6) : 0.4), t);
    v.src.onended = () => { v.src.disconnect(); if (s.v === v) s.v = null; };
  }
  _stop(s, tc = 0.014) { const t = this.now, v = s.v; if (!v) return; s.g.gain.cancelScheduledValues(t); s.g.gain.setTargetAtTime(0, t, tc); try { v.src.stop(t + tc * 5); } catch {} s.free = t + tc * 5 + 0.01; s.v = null; if (v.key) this.loops.delete(v.key); }

  // 循環點音源搶位(每 0.1 秒),所有在響的跟著鏡頭更新方位、音量、悶度
  _voices(t) {
    this._wall = this._wallOpen(); const C = this.cand ?? [];
    if (!(t < this.nextV)) {
      this.nextV = t + 0.1; for (const c of C) { c.h = this._hear(c.lv, c.r0, 0.92, c.x, c.y, c.z, c); c.rank = c.h[0] + (this.loops.has(c.key) ? 3 : 0); } const floor = Math.max(-58, (this.stats.total ?? -60) - 20), top = C.filter(c => c.rank > floor && this.buf[c.file]).sort((a, b) => b.rank - a.rank).slice(0, 13), keep = new Set(top.map(c => c.key)); for (const [k, s] of [...this.loops]) if (!keep.has(k)) this._stop(s, 0.16);
      for (const c of top) if (!this.loops.has(c.key)) { const s = this._take(c.h[0]); if (!s) continue; const b = this.buf[c.file], m = this.files[c.file], src = this.ctx.createBufferSource(); src.buffer = b; src.loop = true; src.loopStart = m.loop[0]; src.loopEnd = m.loop[1]; src.playbackRate.value = c.rate ?? 1; src.start(t, m.loop[0] + this.r() * (m.loop[1] - m.loop[0])); this._play(s, { kind: c.file, key: c.key, loop: true, src, L: c.h[0], lv: c.lv, trim: m.ch === 1 ? MONO : DOWN, r0: c.r0, p: 0.92, x: c.x, y: c.y, z: c.z, vx: 0, vz: 0, o: c, until: Infinity, born: t }, c.h[0], c.h[2], c.h[3]); this.loops.set(c.key, s); }
    }
    for (const c of C) { const s = this.loops.get(c.key); if (s?.v) { const v = s.v; v.x = c.x; v.y = c.y; v.z = c.z; v.lv = c.lv; v.o = c; if (c.rate && Math.abs(c.rate - (v.rt ?? 0)) > 0.02) { v.src.playbackRate.setTargetAtTime(c.rate, t, 0.3); v.rt = c.rate; } } }
    let n = 0; const dt = Math.min(0.1, t - (this.lastV ?? t)); this.lastV = t;
    for (const s of this.slots) {
      const v = s.v; if (!v) continue; if (v.until < t) { s.v = null; continue; } n++; if (v.vx || v.vz) { v.x += v.vx * dt; v.z += v.vz * dt; } const [l, , cut, wet] = this._hear(v.lv, v.r0, v.p, v.x, v.y, v.z, v.o); v.L = l; this._pos(s.p, v.x, v.y, v.z);
      if (Math.abs(l - v.g) > 0.25) { s.g.gain.setTargetAtTime(db(l + v.trim + 23), t, v.loop ? 0.12 : 0.05); s.w.gain.setTargetAtTime(wet, t, 0.2); v.g = l; } if (Math.abs(cut / v.cut - 1) > 0.04) { s.lp.frequency.setTargetAtTime(cut, t, 0.1); v.cut = cut; }
    }
    this.stats.voices = n; if (n > this.stats.peak) this.stats.peak = n; for (const S of this.sect) if (S.x !== undefined) this._pos(S.p, S.x, S.y, S.z);
  }
}

// 底床播放器:從循環檔隨機取 9~17 秒一段,前後以等功率接續,永遠不重複同一個順序
const UP = Float32Array.from({ length: 65 }, (_, i) => Math.sin(i / 64 * Math.PI / 2)), DN = Float32Array.from({ length: 65 }, (_, i) => Math.cos(i / 64 * Math.PI / 2));
class Bed {
  constructor(sc, name, out) { this.sc = sc; this.name = name; this.g = sc.G(0); this.g.connect(out); this.v = 0; this.next = 0; this.src = []; this.last = -1; }
  level(v, t) { if (Math.abs(v - this.v) > 0.004 || (v === 0) !== (this.v === 0)) { this.g.gain.setTargetAtTime(v, t, 0.5); this.v = v; if (v > 0) this.idle = 0; else this.idle = t + 4; } }
  tick(t) {
    const S = this.sc, b = S.buf[this.name], c = S.ctx; if (!b || (this.v === 0 && !(t < this.idle)) || this.next > t + 0.5) return; const [a, z] = S.files[this.name].loop, X = 2.2, cold = this.next < t, at = cold ? t : this.next, fi = cold ? 0.25 : X, D = Math.min(z - a - 0.5, 9 + S.r() * 8); let o = a + S.r() * (z - a - D); if (this.last >= 0 && Math.abs(o - this.last) < 4) o = a + (o - a + (z - a - D) / 2) % Math.max(0.1, z - a - D); this.last = o + D;
    const s = c.createBufferSource(), g = S.G(0); s.buffer = b; s.connect(g).connect(this.g); g.gain.setValueCurveAtTime(UP, at, fi); g.gain.setValueCurveAtTime(DN, at + D - X, X); s.start(at, o, D + 0.05); s.onended = () => { g.disconnect(); this.src = this.src.filter(q => q !== s); }; this.src.push(s); this.next = at + D - X;
  }
  stop() { for (const s of this.src) try { s.stop(); } catch {} this.src = []; }
}
const pri = k => /^(bed_|walla_)/.test(k) ? 0 : 1, WX = WALL.pts, wallX = z => { for (let i = 1; i < WX.length; i++) if (z <= WX[i][1]) return mix(WX[i - 1][0], WX[i][0], (z - WX[i - 1][1]) / (WX[i][1] - WX[i - 1][1])); return WX[WX.length - 1][0]; };
export const KINDS = { hit: Object.keys(SHOT), alias: ALIAS, emitters: Object.keys(EMIT), movers: Object.keys(MOVE) };
