// 下載:進場前要用的檔案一開始就平行抓,邊抓邊報進度,斷了自動重抓。之後程式照常 fetch,拿到的就是抓好的那一份;清單以外的照舊直接抓。
// 程式檔也先抓進快取再 import:import 失敗沒辦法重試,而剛啟動的 Edge 會中途換憑證檢查,把進行中的連線全部切斷。
// 清單是 assets/files.json(素材的大小、程式檔名),由 tools/files.mjs 產生。
const wait = ms => new Promise(r => setTimeout(r, ms));
const again = async f => { for (let k = 0; ; k++) try { return await f(); } catch (e) { if (k > 4) throw e; await wait(300 * 2 ** k); } };   // 斷線或被限流:等一下再試,最多六次

export async function preload(onProgress = () => {}) {
  const raw = window.fetch.bind(window), at = p => new URL(p, document.baseURI).href, got = new Map(), ask = async (u, o) => { const r = await raw(u, o); if (r.status === 429 || r.status >= 500) throw new Error(`${r.status} ${u}`); return r; };
  const list = await again(async () => (await ask(at('assets/files.json'))).json()), total = Object.values(list.files).reduce((a, b) => a + b, 0); let sum = 0; const add = n => { sum += n; onProgress(sum, total); };
  const one = (p, size) => again(async () => {
    let n = 0; try {
      const r = await ask(at(p), { priority: /^assets\/(tex|signs)/.test(p) ? 'high' : 'low' }); if (!r.ok) throw new Error(`${r.status} ${p}`);
      const rd = r.body.getReader(), parts = []; for (;;) { const { done, value } = await rd.read(); if (done) break; parts.push(value); const m = Math.min(value.length, size - n); n += m; add(m); }
      add(size - n); return new Blob(parts, { type: r.headers.get('content-type') ?? '' });
    } catch (e) { add(-n); throw e; }
  });
  const code = Promise.all(list.js.map(p => again(async () => { const r = await ask(at(p), { priority: 'high' }); if (!r.ok) throw new Error(`${r.status} ${p}`); await r.arrayBuffer(); })));
  for (const [p, size] of Object.entries(list.files)) { const q = one('assets/' + p, size); q.catch(() => {}); got.set(at('assets/' + p), q); }
  window.fetch = async (u, o) => { const k = at(u?.url ?? u), q = got.get(k); if (q) { got.delete(k); try { return new Response(await q); } catch {} } return again(async () => { const r = await ask(u, o); return new Response(await r.blob(), { status: r.status, headers: { 'content-type': r.headers.get('content-type') ?? '' } }); }); };
  await code;
}
