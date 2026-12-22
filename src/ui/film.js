// 短片頁:手機、開不了 3D 的瀏覽器、顯示卡中途撐不住時,在長卷裡放短片。獨立一頁,不用到 3D 的任何東西。
// 短片的頭尾都是畫意的同一格,海報也是那一格,所以按下去是畫自己動起來,播完又靜下來。
const TEXT = {
  phone: ['用電腦打開同一個網址，就能走進畫裡自己逛。', '電腦請用 Chrome 或 Edge。'],
  film: ['這是短片版。', '想自己走進畫裡逛，要回到 3D 版。', '回到 3D 版'],
  gpu: ['這個瀏覽器開不了 3D 版，先看短片。', '換成電腦上新版的 Chrome 或 Edge，就能走進畫裡。已經是了的話，到瀏覽器設定打開「使用圖形加速功能」。'],
  lost: ['顯示卡撐不住，畫面停了。', '重新整理可以再試一次，把瀏覽器視窗縮小會輕鬆一點。', '重新整理'],
  error: ['載入時出了問題。', '重新整理再試一次。', '重新整理'],
};

export function film(kind, detail = '') {
  const el = document.createElement('div'), [a, b, act] = TEXT[kind], $ = s => el.querySelector(s); for (const q of ['#intro', '#ui', '#slow']) document.querySelector(q)?.remove();
  el.id = 'intro'; el.className = 'film'; el.innerHTML = `<div id="scroll"><div class="pic"><video playsinline preload="none" poster="./assets/film.jpg" src="./assets/film.mp4"></video><button id="play"><svg viewBox="0 0 24 24" aria-hidden="true"><path d="M7 4v16l13-8z"/></svg><span>播放短片</span></button></div><i></i><i></i></div>
  <div id="card"><h1>清明上河圖</h1><p></p><small></small><button id="again"></button></div>`;
  $('p').textContent = a; $('small').textContent = b + (kind === 'error' && detail ? `（${String(detail).slice(0, 160)}）` : ''); const again = $('#again'); again.hidden = !act; again.textContent = act ?? ''; again.onclick = () => (kind === 'film' ? location.assign('./') : location.reload());
  document.body.append(el); setTimeout(() => el.classList.add('on'), 60);
  const v = $('video'), go = $('#play'); go.onclick = () => { go.hidden = true; v.controls = true; v.play().catch(() => {}); }; v.onended = () => { v.controls = false; v.load(); go.hidden = false; };
}
