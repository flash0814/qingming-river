// 進場前先把所有著色器在背景平行編好:每種「材質 + 頂點格式」挑一個網格代表,各個畫面階段各編一次。
import * as THREE from 'three/webgpu';

const layout = g => Object.entries(g.attributes).map(([k, a]) => k + a.itemSize + (a.normalized ? 'n' : '') + a.array.constructor.name).sort().join() + (g.index ? g.index.array.constructor.name : '');

export async function warmup(S, onProgress = () => {}) {
  const r = S.renderer, { pipe, shadow, water } = S, t0 = performance.now(), log = [];
  // 只留代表網格可見;關掉視錐剔除,藏著的細度也編得到
  const pick = async (scene, mask, fn) => { const seen = new Set(), save = []; scene.traverse(o => { if (!o.isMesh) return; const k = o.material.uuid + layout(o.geometry) + (o.isInstancedMesh ? 'i' : ''), use = o.layers.mask & mask && !seen.has(k); save.push([o, o.visible, o.frustumCulled]); o.visible = !!use; o.frustumCulled = false; if (use) seen.add(k); }); const up = []; for (const [o] of save) for (let p = o.parent; p && !p.visible; p = p.parent) { up.push(p); p.visible = true; } try { await fn(); } finally { for (const [o, v, f] of save) { o.visible = v; o.frustumCulled = f; } for (const p of up) p.visible = false; } return seen.size; };
  const pass = async (name, rt, scene, cam, mask) => { const t = performance.now(), n = await pick(scene, mask, async () => { r.setRenderTarget(rt); await r.compileAsync(scene, cam); }); log.push(`${name} ${n} 種 ${(performance.now() - t).toFixed(0)}ms`); };
  const main = S.camera.layers.mask, all = 0xffffffff, sc = shadow.cams[0], keep = r.autoClear; r.autoClear = true;
  await pass('主畫面', pipe.g, S.scene, S.camera, main); onProgress(0.45); await pass('陰影', shadow.rt, S.casters, sc, sc.layers.mask); onProgress(0.65); await pass('倒影', water.rt, S.scene, water.cam, water.cam.layers.mask); onProgress(0.8); await pass('透明物', pipe.comp, S.overlay, S.camera, all); if (S.doom) { const b = S.doom.shadow; await pass('強光陰影', b.rt, S.casters, b.cam, b.cam.layers.mask); }
  // 後製的全螢幕方塊
  const Q = [[water.quad, water.waves], [shadow.wipe, shadow.rt], [pipe.qAO, pipe.ao0], [pipe.qBlur, pipe.ao], [pipe.qFog, pipe.fog], [pipe.qComp, pipe.comp], ...pipe.qTAA.map((q, i) => [q, pipe.his[i]]), ...pipe.qDown0.map(q => [q, pipe.bd[0]]), ...pipe.qDown.map((q, i) => [q, pipe.bd[i]]), ...pipe.qUp.map((q, i) => [q, pipe.bu[i]]), ...pipe.qAd.map((q, i) => [q, pipe.adp[i]]), ...pipe.qCoc.map(q => [q, pipe.coc]), [pipe.qBok, pipe.bok], ...pipe.qFinal.map(q => [q, null]), [S.doom?.surge.q, S.doom?.surge.rt], [S.doom?.plume?.q, S.doom?.surge.rt]].filter(([q]) => q), t = performance.now(); for (const [q, rt] of Q) { r.setRenderTarget(rt); await r.compileAsync(q, q.camera); } log.push(`後製 ${Q.length} 個 ${(performance.now() - t).toFixed(0)}ms`);
  r.setRenderTarget(null); r.autoClear = keep; S.doom?.prime(); onProgress(1); S.log('預編著色器', (performance.now() - t0).toFixed(0) + 'ms', log.join(';'));
}
