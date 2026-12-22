// 進入點:載入 → 長卷展開 → 入畫。?shot=1 給截圖工具用(加 ui=1 才載入介面)。
// 手機與沒有 WebGPU 的瀏覽器不載 3D,改放短片;?film 強制看短片,?phone 讓手機也進 3D(試機用)。
import { preload } from './core/load.js';

const Q = new URLSearchParams(location.search), shot = Q.has('shot'), withUI = !shot || Q.has('ui'), $ = s => document.querySelector(s), rest = (ms = 16) => new Promise(r => setTimeout(r, ms));
const UA = navigator.userAgent, phone = /Mobi|Android|iPhone|iPad/i.test(UA) || (/Macintosh/.test(UA) && navigator.maxTouchPoints > 1), film = async (why, e) => { for (let k = 0; k < 5; k++) try { const f = await import('./ui/film.js' + (k ? '?' + k : '')); window.__film = why; return f.film(why, e); } catch { await rest(400 * 2 ** k); } retry(); };   // import 失敗過的網址不會重抓,換個尾巴再試
const say = t => { const m = $('#msg'); if (m) m.textContent = t; }; if (!withUI) for (const s of ['#intro', '#ui', '#fade']) $(s).remove();
// 長卷展開多少:下載與布置各占一半
let work = 0, down = 0, mb = -1; const at = k => { work = k; $('#scroll')?.style.setProperty('--w', 6 + 82 * (0.04 + 0.48 * down + 0.48 * work) + 'vw'); };
const step = withUI ? async (k, t) => { at(k); if (t) say(t); await rest(); } : async () => {};
const loaded = (n, all) => { down = Math.min(1, n / all); const m = Math.floor(n / 1e6), d = $('#dl'); if (!d || (m === mb && down < 1)) return; mb = m; at(work); d.textContent = `已下載 ${m} / ${Math.floor(all / 1e6)} MB`; d.classList.toggle('done', down === 1); };

async function build() {
  await step(0, '正在展卷'); await preload(loaded); const { createStage } = await import('./stage.js'), S = await createStage($('#view'), { onProgress: (n, k) => at(0.36 * k) }), t0 = performance.now(); await step(0.4, '架橋、起城樓、蓋街屋');
  const PR = await import('./world/props.js'), { buildScroll } = await import('./world/scroll.js'); PR.registerProps?.(S); buildScroll(S); S.log('世界', (performance.now() - t0).toFixed(0) + 'ms', S.town.sites.length + ' 棟'); await step(0.5, '種柳樹、鋪草地');
  const { plantAll } = await import('./world/plants.js'); S.plants = plantAll(S); await step(0.58, '人、牲口、船都就位');
  const { createLife } = await import('./crowd/life.js'); await createLife(S); await step(0.68, '點上炊煙'); S.finish();
  const { Air } = await import('./world/air.js'), air = new Air(S).build(); S.air = air; const { Birds, roosting } = await import('./crowd/birds.js'), birds = new Birds(S), near = S.near = await roosting(S); S.addTick((dt, t) => { air.update(S.day.hour); birds.update(S.day.hour); if (S.day.hour < 5 || S.day.hour > 19.4) for (const f of near.flocks) if (!f.up) f.next = near.t + 20; near.update(dt, t); });
  const { Soundscape } = await import('./audio/soundscape.js'); S.sound = new Soundscape(S); S.addTick(dt => { S.life.world.tick(dt); S.sound.update(dt, S.camera, S.life.world); });
  const { Doom } = await import('./fx/doom.js'), doom = new Doom(S); await doom.load(); S.log('隕石素材');
  const { bakeSkyVisibility } = await import('./core/skyvis.js'); S.log('天光可見度', (await bakeSkyVisibility(S)).toFixed(0) + 'ms'); await step(0.8, '調好天光');
  if (!Q.has('cold')) { const { warmup } = await import('./core/warmup.js'); S.tick(1 / 60, false); await warmup(S, k => at(0.8 + 0.19 * k)); }
  if (S.bad.length > 2 && !Q.has('phone')) throw new Error('WebGPU 著色器編不過:' + S.bad[0]); return S;
}

async function interface_(S) {
  const { Music } = await import('./audio/music.js'), { DoomSound } = await import('./audio/doomsound.js'); S.music = new Music(S); const ds = new DoomSound(S, S.doom); S.addTick(() => ds.update()); S.doomSound = ds;
  const { Rig } = await import('./core/camera.js'), { createUI } = await import('./ui/ui.js'), { PLACES } = await import('./ui/places.js'), rig = (S.rig = new Rig(S, $('#view'))), ui = (S.ui = createUI(S, rig)), intro = $('#intro'), bridge = PLACES.find(p => p.id === 'bridge');
  rig.enabled = false; S.onLost = () => film('lost');
  S.enter = async (quick = Q.has('skip')) => {
    if (S.entered) return; S.entered = true; S.sound?.start?.(); S.music.start(); setTimeout(() => ds.load(), 1200);
    if (quick) { intro.remove(); rig.enabled = true; rig.goto(bridge, 0.01); ui.setHour(bridge.hour); ui.show(); return; }
    // 原畫的這一段:橫向 36.6 公尺,中心在虹橋旁
    ui.setHour(9.4); ui.setInk(1, 0); rig.setMode('scroll', { x: 2, w: 36.6 * Math.min(1, innerWidth / innerHeight / (3000 / 1738)), cut: true, force: true }); intro.classList.add('open'); await rest(2500); intro.classList.add('gone'); await rest(2300);
    ui.setInk(0, 6.5); rig.goto(bridge, 9); await rest(6200); rig.enabled = true; ui.go(bridge, true); await rest(2600); intro.remove(); ui.show();
  };
  S.start(); if (shot) S.rigOff = false; for (let i = 0; i < 12; i++) { if (shot) S.tick(1 / 60); await rest(24); } down = 1; at(1); say(S.bad.length && Q.has('phone') ? S.bad[0].slice(0, 300) : '北宋 張擇端'); $('#dl')?.remove(); intro.classList.add('ready'); $('#enter')?.focus({ preventScroll: true });
  $('#enter')?.addEventListener('click', () => S.enter()); if (Q.has('skip') && !shot) S.enter();
}

const why = shot ? null : Q.has('film') ? 'film' : Q.has('phone') ? null : phone ? 'phone' : navigator.gpu ? null : 'gpu';
if (why) film(why); else try { const S = await build(); if (withUI) await interface_(S); else S.start(); sessionStorage.removeItem('retry'); } catch (e) {
  const m = String(e?.message ?? e), gpu = /WebGPU|adapter/i.test(m); console.error(e);
  if (!gpu && /fetch|import|module|network|load failed|\b(429|5\d\d)\b/i.test(m) && retry()) await new Promise(() => {});   // 檔案沒抓齊:等重新載入
  window.__failed = true; if (withUI) film(gpu ? 'gpu' : 'error', m);
}
