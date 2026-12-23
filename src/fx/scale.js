// 隕石的等級與場次:多大、威力多遠、幾顆怎麼排時間。介面、準圈、聲音、災難場面都查這裡。
// 等級 lv 1~10,尺寸 s = lv^0.75:10 級的坑、火球、全毀範圍是 1 級的 5.6 倍,能量約 180 倍。
// 重力一樣,東西越大看起來越慢:長度 ×s、速度 ×√s、時間 ×√s(阻力 ÷√s)、光源強度 ×s²。照這個放大才會顯得巨大,不會像湊近看小爆炸。
export const LVMAX = 10, NMAX = 30, FALL = 6.8;   // FALL:一顆從出現到落地幾秒
const { min, max, sqrt, random } = Math, R = (a, b) => a + random() * (b - a), sm = (a, b, x) => { const t = max(0, min(1, (x - a) / (b - a))); return t * t * (3 - 2 * t); }, mix = (a, b, t) => a + (b - a) * t;

export const sizeOf = lv => max(1, min(LVMAX, lv)) ** 0.75;
// 主隕石打在平地上的各種半徑(公尺):crater 坑、wreck 全毀、gust 道具被掀飛;spread:其他幾顆散在多遠以內
export const reach = (n = 1, lv = 1) => { const s = sizeOf(lv); return { s, crater: 5.4 * s, wreck: 9 * s, gust: 27 * s, spread: n < 2 ? 0 : min(190, 29 * max(1, sqrt(n / 5)) * s ** 0.8) }; };

// 五顆以內:主隕石之前兩秒內一顆接一顆,一顆比一顆重,最後停半拍
const BEAT = [[], [0.66], [1.18, 0.62], [1.58, 1.08, 0.62], [1.90, 1.47, 1.04, 0.62]], FORCE = [[], [0.74], [0.62, 0.76], [0.58, 0.68, 0.78], [0.55, 0.62, 0.70, 0.78]];
// 這一場的節拍:hit 主隕石第幾秒落地;beat 其餘各比它早幾秒(由先到後);force 各多重(主隕石是 1)
export function score(n) {
  if (n <= 5) return { hit: FALL, beat: BEAT[n - 1], force: FORCE[n - 1] };
  // 六顆以上是一整片隕石雨:先零星幾顆,越來越密,停半拍,最後才是最重的主隕石
  const m = n - 1, dur = 2.6 + (n - 5) * 0.29, rest = 0.95, g = [0]; for (let i = 1; i < m; i++) g.push(g[i - 1] + mix(2.0, 0.75, sm(0, 0.4, i / m)) * R(0.7, 1.3)); const k = (dur - rest) / g.at(-1);
  return { hit: 4.6 + dur, beat: g.map(a => dur - a * k), force: g.map((_, i) => mix(0.52, 0.78, i / m) * R(0.9, 1.1)) };
}
