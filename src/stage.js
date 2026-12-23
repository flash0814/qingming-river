// 舞台:建立渲染器、場景、天光、地形、水、後製與每幀流程。main.js 與 gallery.js 共用。
import * as THREE from 'three/webgpu';
import { frame, uWind } from './core/frame.js';
import { SunShadow } from './core/shadow.js';
import { flushRopes } from './world/boats.js';
import { env } from './core/shade.js';
import { Daylight } from './core/daylight.js';
import { loadMaterials } from './core/materials.js';
import { Pipeline } from './core/pipeline.js';
import { Instancer } from './core/instancer.js';
import { Ground } from './world/ground.js';
import { Water } from './world/water.js';
import { buildSky } from './world/sky.js';
import { Cloth } from './world/cloth.js';
import { Town } from './world/town.js';

export async function createStage(canvas, { onProgress = () => {} } = {}) {
  const T0 = performance.now(), log = (...a) => console.log(`[${((performance.now() - T0) / 1000).toFixed(2)}s]`, ...a);
  const renderer = new THREE.WebGPURenderer({ canvas, antialias: false, reversedDepthBuffer: true, trackTimestamp: true }); await renderer.init();
  if (!renderer.backend.isWebGPUBackend) throw new Error('WebGPU 不可用');
  const bad = []; renderer.backend.device.addEventListener('uncapturederror', e => bad.push(e.error.message));   // 著色器編不過會記在這裡,main.js 據此改放短片
  for (const k in renderer.backend._compatibility) renderer.backend._compatibility[k] = true;   // three.js 在 Android 上不給比較取樣器,但陰影、霧、塵牆的著色器都直接用它,少了就整片全黑
  { const f = renderer.onDeviceLost; renderer.onDeviceLost = i => { f.call(renderer, i); S.dead = true; S.sound?.ctx?.suspend(); S.onLost?.(i); }; }
  renderer.toneMapping = THREE.NoToneMapping; renderer.outputColorSpace = THREE.LinearSRGBColorSpace; renderer.info.autoReset = false; renderer.setPixelRatio(1);
  const scene = new THREE.Scene(), overlay = new THREE.Scene(); const camera = new THREE.PerspectiveCamera(38, 1.6, 0.12, 6000); camera.coordinateSystem = THREE.WebGPUCoordinateSystem; camera._reversedDepth = true; camera.layers.enable(1);   // 第 1 層是細件,倒影不畫
  const day = new Daylight(); day.set(8.2); const shadow = env.shadow = new SunShadow(renderer, { tile: +new URLSearchParams(location.search).get('tile') || (/Mobi|Android/i.test(navigator.userAgent) ? 1536 : 3072) }), casters = shadow.casters;
  await loadMaterials('./assets/tex', k => onProgress('tex', k)); log('textures');
  const ground = new Ground(); ground.build(scene, casters); log('ground');
  const water = new Water(renderer, ground); water.build(scene); buildSky(scene);
  const instancer = new Instancer(scene, casters), cloth = new Cloth(); await cloth.load('./assets'); const town = new Town(scene, casters, ground, instancer, cloth);
  const pipe = new Pipeline(renderer, { scene, overlay, camera, shadow, mist: ground.mist }); pipe.beforeMain.push(() => water.render(scene, camera));
  const view = { pos: new THREE.Vector3(38, 7, 34), tgt: new THREE.Vector3(0, 5, 0), fov: 38 }, ticks = []; let W = 0, H = 0, time = 0;
  const S = {
    THREE, renderer, scene, overlay, camera, day, shadow, casters, ground, water, instancer, cloth, town, pipe, view, frame, log, ticks, bad,
    // fn(dt, time):每幀在算繪之前呼叫
    addTick(f) { ticks.push(f); return S; },
    get time() { return time; },
    // 全部東西都放好之後呼叫一次
    finish() { town.finish(); instancer.finish(); if (cloth.i.length) cloth.build(scene, casters); log('finish', JSON.stringify(town.stats)); },
    // draw = false:只跑邏輯、不畫(預編著色器之前先讓東西各就各位)
    slow: 1, onCamera: null,   // slow:世界時間的倍率(隕石撞擊的慢動作);onCamera(真實秒數):鏡頭算好之後、畫之前,特效可以接手或搖晃
    tick(dt, draw = true) {
      const real = dt; dt *= S.slow;
      const k = Math.min(devicePixelRatio || 1, 3840 / canvas.clientWidth), w = Math.max(2, Math.round(canvas.clientWidth * k)), h = Math.max(2, Math.round(canvas.clientHeight * k)); if (w !== W || h !== H) { W = w; H = h; renderer.setSize(w, h, false); } pipe.setSize(W, H); water.setSize(pipe.iw, pipe.ih); time += dt;
      uWind.value.set(0.86, -0.50, 0.55 + 0.25 * Math.sin(time * 0.13) + 0.12 * Math.sin(time * 0.37), 0); frame.set(21, 0.86, -0.5, uWind.value.z, 0);
      if (S.rig && !S.rigOff) { S.rig.update(real); pipe.focus = S.rig.focus; } try { S.onCamera?.(real); } catch (e) { if (!S.badCam) { S.badCam = true; console.error('鏡頭出錯', e); } }
      camera.position.copy(view.pos); camera.fov = view.fov; camera.aspect = W / H; camera.lookAt(view.tgt); camera.updateProjectionMatrix(); camera.updateMatrixWorld();
      for (const f of ticks) try { f(dt, time); } catch (e) { if (!f.bad) { f.bad = true; console.error('每格更新出錯', e); } }   // 一項出錯只停那一項,畫面照走
      flushRopes(); town.update(camera); instancer.update(camera);
      shadow.update(camera, frame.sunDir, Math.max(1, (camera.position.y - 12) * 0.9)); pipe.u.ex.value = day.exposure; pipe.u.warm.value = day.warm; pipe.u.adR.value.y = 0.36 * (1 - 0.75 * day.night);
      if (!draw) return; pipe.begin(time, dt); frame.dt = real; frame.commit(); pipe.render(); S.info = { ...renderer.info.render }; renderer.info.reset();
    },
  };
  window.__app = S;
  // 截圖工具用:擺鏡頭、跑幾幀再回傳。simulate:先快轉幾秒
  window.__shot = async s => { S.rigOff = !!s.cam; if (s.cam) view.pos.fromArray(s.cam); if (s.tgt) view.tgt.fromArray(s.tgt); if (s.fov) view.fov = s.fov; if (s.hour !== undefined) day.set(s.hour, s.mist ?? 0.5); if (s.dbg !== undefined) pipe.u.dbg.value = s.dbg; pipe.focus = s.focus ?? 0; if (s.focus) { pipe.dofK = 1; pipe.u.dofD.value = s.focus; } if (s.ink !== undefined) pipe.u.ink.value = s.ink; if (s.simulate) for (let t = 0; t < s.simulate; t += 0.1) for (const f of ticks) f(0.1, time += 0.1); pipe.reset = 2; for (let i = 0; i < (s.frames ?? 24); i++) { S.tick(1 / 60); await new Promise(r => setTimeout(r, 0)); } await renderer.backend.device.queue.onSubmittedWorkDone(); return 1; };
  // 顯示卡前面最多排大約 40 毫秒的量(吃力時兩格,輕鬆時放寬到六格):處理器送得比顯示卡快時,越排越多、瀏覽器只好停下來等,畫面就一頓一頓的(tools/test/real.js 量,?queue= 可以指定)
  S.start = () => { const q = new URLSearchParams(location.search); if (!q.has('shot') || q.has('loop')) { let last = performance.now(), n = 0; S.busy = 0; S.queued = 0; const cap = +q.get('queue'); let ms = 16; const loop = t => { if (S.dead) return; requestAnimationFrame(loop); if (S.queued >= (cap || Math.max(2, Math.min(6, Math.round(40 / ms))))) return; ms += (Math.min(100, t - last) - ms) * 0.06; const t0 = performance.now(); S.tick(Math.min(0.05, Math.max(0.001, (t - last) / 1000))); last = t; S.queued++; renderer.backend.device.queue.onSubmittedWorkDone().finally(() => { S.queued--; if (n++ % 4) return; const b = performance.now() - t0; S.busy += (b - S.busy) * (S.busy ? 0.12 : 1); }); }; requestAnimationFrame(loop); } window.__ready = true; log('ready'); };
  return S;
}
