// 下載:進場前要用的檔案一開始就平行抓,邊抓邊報進度。之後程式照常 fetch,拿到的就是抓好的那一份;清單以外的照舊直接抓。
// 清單是 assets/files.json(素材的大小、程式檔名),由 tools/files.mjs 產生。
const wait = ms => new Promise(r => setTimeout(r, ms));

export async function preload(onProgress = () => {}) {
  const raw = window.fetch.bind(window), at = p => new URL('assets/' + p, document.baseURI).href, got = new Map(); let list;
  try { list = await (await raw(at('files.json'))).json(); } catch { return; }
  const total = Object.values(list.files).reduce((a, b) => a + b, 0); let sum = 0; const add = n => { sum += n; onProgress(sum, total); };
  const one = async (p, size) => {
    for (let k = 0; ; k++) {
      let n = 0; try {
        const r = await raw(at(p), { priority: /^(tex|signs)/.test(p) ? 'high' : 'low' }); if (!r.ok) throw new Error(`${p} ${r.status}`);
        const rd = r.body.getReader(), parts = []; for (;;) { const { done, value } = await rd.read(); if (done) break; parts.push(value); const m = Math.min(value.length, size - n); n += m; add(m); }
        add(size - n); return new Blob(parts, { type: r.headers.get('content-type') ?? '' });
      } catch (e) { add(-n); if (k > 3) throw e; await wait(500 * 2 ** k); }   // 斷線或被限流:等一下再抓,最多五次
    }
  };
  for (const [p, size] of Object.entries(list.files)) { const q = one(p, size); q.catch(() => {}); got.set(at(p), q); }
  for (const p of list.js) { const l = document.createElement('link'); l.rel = 'modulepreload'; l.href = new URL(p, document.baseURI).href; document.head.append(l); }
  window.fetch = async (u, o) => { const k = new URL(u?.url ?? u, document.baseURI).href, q = got.get(k); if (!q) return raw(u, o); got.delete(k); try { return new Response(await q); } catch { return raw(u, o); } };
}
