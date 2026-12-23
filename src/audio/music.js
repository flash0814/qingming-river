// 配樂:日夜兩曲。入夜打暮鼓、天亮敲晨鐘:前一曲先退(聲音變悶、變小),鐘鼓過場,下一曲再慢慢進來。
// 一曲奏完留一段只有環境音的空白才重來,聽久不膩。與環境音走同一個限幅與總音量,時間都看音訊時鐘。
const db = v => 10 ** (v / 20), LEVEL = { day: -5.5, night: -5.5, dusk: -5, dawn: -6, doom: -5, omen: -5 }, UNDER = -2.5, OMEN = 8.2;   // 相對檔案本身(-18 LUFS 上下)的音量,對著環境音配過;有配樂時環境音讓 2.5 分貝。OMEN:前奏的第幾秒接上 doom 的開頭
export const isNight = (h, now) => now ? h >= 18.75 || h < 5.55 : h >= 18.95 || h < 5.35;   // 兩個門檻錯開,在交界來回不會一直換曲

export class Music {
  constructor(S, base = './assets/music/') { this.S = S; this.base = base; this.on = true; this.t = {}; this.q = []; this.mode = null; this.hold = 0; this.say = null; }
  // 一首曲子的來源:平常邊讀邊放,不占記憶體;離線錄片時整首解碼,才能逐格對時
  async #source(k) {
    const c = this.ctx, url = this.base + k + '.mp3'; if (this.S.sound.off) { const b = await c.decodeAudioData(await (await fetch(url)).arrayBuffer()), node = c.createGain(); let s = null; const stop = () => { try { s?.stop(); } catch {} s = null; }; return { node, play: from => { stop(); s = c.createBufferSource(); s.buffer = b; s.connect(node); s.start(0, from); }, pause: stop, resume() {} }; }
    const el = new Audio(url); el.preload = 'auto'; return { el, node: c.createMediaElementSource(el), play: from => { if (Math.abs(el.currentTime - from) > 0.15) el.currentTime = from; el.playbackRate = 1; if (c.state === 'running') el.play().catch(() => {}); }, pause: () => el.pause(), rewind: () => { el.currentTime = 0; }, resume: () => el.play().catch(() => {}) };
  }
  async start() {
    if (this.started) return; this.started = true; const A = this.S.sound; await A.start(); const c = this.ctx = A.ctx, G = v => { const g = c.createGain(); g.gain.value = v; return g; }; this.lp = c.createBiquadFilter(); this.lp.type = 'lowpass'; this.lp.frequency.value = 20000; this.lp.Q.value = 0.3; this.bus = G(this.on ? 1 : 0); this.lp.connect(this.bus); this.bus.connect(A.limit ?? A.master);
    for (const k of ['day', 'night', 'dusk', 'dawn', 'doom', 'omen']) { const s = await this.#source(k), g = G(0), tune = k === 'day' || k === 'night'; s.node.connect(g).connect(tune ? this.lp : this.bus); const t = this.t[k] = { k, s, g }; s.el?.addEventListener('ended', () => { t.play = false; if (k === 'doom') s.rewind(); if (tune && k === this.mode) this.#later(9 + Math.random() * 9, () => { if (this.mode === k && !this.hold && !t.play) this.#play(t, 3); }); }); }
    if (!A.off) c.addEventListener('statechange', () => { for (const k in this.t) { const t = this.t[k]; if (!t.play) continue; if (c.state === 'running') t.s.resume(); else t.s.pause(); } });   // 離線算的時候一格一停,不能跟著停
    this.mode = isNight(this.S.day.hour, false) ? 'night' : 'day'; this.#later(this.wait ?? 1.8, () => { if (!this.hold) this.#play(this.t[this.mode], 5, this.from ?? 0); });
  }
  #later(sec, f, tag) { if (tag) this.q = this.q.filter(e => e[2] !== tag); this.q.push([this.ctx.currentTime + sec, f, tag]); }
  #ramp(p, v, s) { const t = this.ctx.currentTime; p.cancelScheduledValues(t); p.setValueAtTime(p.value, t); p.linearRampToValueAtTime(v, t + s); }
  // doom 停下來就先倒回開頭(#stop、ended):跳轉要重新解碼,臨時才跳會晚零點幾秒出聲
  #play(t, fade, from = 0) { t.n = (t.n ?? 0) + 1; t.play = true; t.s.play(from); t.g.gain.cancelScheduledValues(0); t.g.gain.value = 0; this.#ramp(t.g.gain, db(LEVEL[t.k]), fade); }
  #stop(t, fade) { if (!t.play) return; this.#ramp(t.g.gain, 0, fade); t.play = false; const n = t.n = (t.n ?? 0) + 1; setTimeout(() => { if (t.n === n) { t.s.pause(); if (t.k === 'doom') t.s.rewind?.(); } }, this.S.sound.off ? 1e6 : fade * 1000 + 80); }

  // 換場。quick:時辰走得很快時縮短
  #turn(to, quick) {
    const k = quick ? 0.55 : 1, from = this.mode, cue = to === 'night' ? 'dusk' : 'dawn'; this.mode = to; this.say?.(to === 'night' ? '暮鼓 · 入夜' : '晨鐘 · 天明'); if (this.hold) return; this.q = []; for (const c of ['dusk', 'dawn', to]) this.#stop(this.t[c], 1); this.#stop(this.t[from], 4.5 * k); this.#ramp(this.lp.frequency, 420, 4.2 * k);
    this.#later(2.3 * k, () => this.#play(this.t[cue], 0.05)); this.#later((to === 'night' ? 7.6 : 6.8) * k, () => { const f = this.lp.frequency, t = this.ctx.currentTime; f.cancelScheduledValues(t); f.setValueAtTime(900, t); f.linearRampToValueAtTime(20000, t + 5 * k); this.#play(this.t[to], 4.5 * k); });
  }
  // 每幀。rate:時辰流轉幾倍
  update(rate = 0) { try { this.#step(rate); } catch (e) { if (!this.bad) console.warn('配樂', e); this.bad = true; } }   // 聲音出錯不能拖住畫面
  #step(rate) { if (!this.ctx || !this.mode) return; const t = this.ctx.currentTime; for (let i = 0; i < this.q.length; i++) if (t >= this.q[i][0]) { const [, f] = this.q.splice(i--, 1)[0]; f(); } const n = isNight(this.S.day.hour, this.mode === 'night') ? 'night' : 'day'; if (n !== this.mode) this.#turn(n, rate > 700); const u = this.on && !this.hold && this.t[this.mode]?.play ? 1 : 0; if (u !== this.u) { this.u = u; this.#ramp(this.S.sound.bgmDuck.gain, u ? db(UNDER) : 1, u ? 4 : 2.5); } }
  setOn(v) { this.on = v; if (this.bus) this.#ramp(this.bus.gain, v ? 1 : 0, v ? 1.6 : 0.7); }

  // 隕石:配樂讓開,換成災難的那一段(第 6.8 秒對準撞擊;late:晚了幾秒才叫,就從那裡放起);鏡頭交還後過一陣子才慢慢回來
  doom(late = 0) { if (!this.ctx) return; this.hold++; this.q = []; for (const k of ['day', 'night', 'dusk', 'dawn']) this.#stop(this.t[k], 0.9); this.#play(this.t.doom, 0.05, late); }
  // 隕石雨的前奏,鋪 sec 秒再接 doom():從尾巴往回數,要多長就從哪裡切進來
  omen(sec) { if (!this.ctx) return; this.hold++; this.q = []; for (const k of ['day', 'night', 'dusk', 'dawn']) this.#stop(this.t[k], Math.min(2.5, sec)); this.#play(this.t.omen, Math.min(1.2, sec * 0.5), Math.max(0, OMEN - sec)); }
  // 災難配樂現在該播到第幾秒(null:不用再對)。播放器開始得慢、畫面卡頓都會錯開,差一點就微調速度追上,音高不變;鼓點才會落在撞擊上
  sync(want) { const e = this.t.doom?.s.el; if (!e) return; const d = want === null ? 0 : e.currentTime - want, on = Math.abs(d) > (e.playbackRate === 1 ? 0.045 : 0.015), k = on ? Math.max(0.86, Math.min(1.16, 1 - d * 1.6)) : 1; if (k === 1 ? e.playbackRate !== 1 : Math.abs(k - e.playbackRate) > 0.012) e.playbackRate = k; }
  // 重擊落下前後讓一讓:t(音訊時鐘)那一刻壓低 down 分貝,停 hold 秒,再用 back 秒慢慢回來
  dip(t, down, back, hold = 0.17) { for (const k of ['doom', 'omen']) { const m = this.t[k]; if (!m?.play) continue; const p = m.g.gain, v = db(LEVEL[k]), n = Math.max(t, this.ctx.currentTime); p.setTargetAtTime(v * db(down), n, 0.018); p.setTargetAtTime(v, n + hold, back); } }
  calm(after = 24) { if (!this.ctx || !this.hold) return; this.#later(after, () => { this.hold = 0; this.lp.frequency.cancelScheduledValues(0); this.lp.frequency.value = 20000; this.#stop(this.t.doom, 3); this.#play(this.t[this.mode], 9); }, 'calm'); }
}
