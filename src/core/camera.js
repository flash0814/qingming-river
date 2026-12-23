// 鏡頭:環繞、步行、畫卷、跟隨、導覽五種,彼此之間平滑過渡。
import * as THREE from 'three/webgpu';

const V = (x, y, z) => new THREE.Vector3(x, y, z), clamp = (x, a, b) => Math.max(a, Math.min(b, x)), damp = (a, b, k, dt) => a + (b - a) * (1 - Math.exp(-k * dt)), ease = t => t * t * t * (t * (t * 6 - 15) + 10), wrap = a => Math.atan2(Math.sin(a), Math.cos(a));
export const SCROLL = { elev: 32 * Math.PI / 180, dist: 170 };
// 畫卷視角下,每個橫向位置看向的縱深
export const scrollZ = x => { const P = [[-330, 25], [-160, 24], [-120, 18], [-85, 14], [-50, 8], [-28, 7], [2, 2], [30, 6], [60, 4], [100, 4], [130, 4], [170, 4], [230, 2]]; for (let i = 0; i < P.length - 1; i++) if (x <= P[i + 1][0]) { const t = clamp((x - P[i][0]) / (P[i + 1][0] - P[i][0]), 0, 1); return P[i][1] + (P[i + 1][1] - P[i][1]) * t; } return 2; };

const polar = p => { const d = p.pos.clone().sub(p.tgt), L = Math.max(0.05, d.length()); return { yaw: Math.atan2(d.x, d.z), pitch: Math.asin(clamp(d.y / L, -1, 1)), dist: L, w: 2 * L * Math.tan(p.fov * Math.PI / 360) }; };
// 兩個鏡位之間:目標走直線,距離與取景寬度走等比,方位取近的一側;hop 讓長途中間拉高
function blend(a, b, k, hop = 0) {
  const A = polar(a), B = polar(b), T = a.tgt.clone().lerp(b.tgt, k), h = Math.sin(Math.PI * k), e = (x, y) => Math.exp(Math.log(x) + (Math.log(y) - Math.log(x)) * k), yaw = A.yaw + wrap(B.yaw - A.yaw) * k, kp = B.pitch < A.pitch ? k ** 2.4 : 1 - (1 - k) ** 2.4, pitch = clamp(A.pitch + (B.pitch - A.pitch) * kp + h * hop * 0.34, -1.2, 1.5), d = e(A.dist, B.dist) + h * hop * 34, w = e(A.w, B.w) * (1 + h * hop * 34 / Math.max(A.dist, B.dist)), c = Math.cos(pitch);
  return { P: V(T.x + Math.sin(yaw) * c * d, T.y + Math.sin(pitch) * d, T.z + Math.cos(yaw) * c * d), T, F: 2 * Math.atan(w / 2 / d) * 180 / Math.PI };
}

export class Rig {
  constructor(S, canvas) {
    this.S = S; this.el = canvas; this.mode = 'orbit'; this.t = V(0, 4, 0); this.yaw = 0.95; this.pitch = 0.12; this.dist = 40; this.fov = 40; this.lift = 0; this.g = { t: this.t.clone(), yaw: this.yaw, pitch: this.pitch, dist: this.dist, fov: this.fov }; this.keys = new Set(); this.pt = new Map(); this.fly = null; this.follow = null; this.idle = 0; this.on = {}; this.walk = { x: 0, z: 0, yaw: 0, pitch: 0, v: 0, bob: 0 }; this.sc = { x: 0, w: 46, gx: 0, gw: 46 }; this.shake = V(0, 0, 0); this.enabled = true; this.#bind();
  }
  emit(k, ...a) { this.on[k]?.(...a); }
  floor(x, z) { const n = this.S.life?.nav; return Math.max(0.05, n ? n.y(x, z) : this.S.ground.y(x, z)); }
  // 房屋當成盒子:從看的點往鏡頭走,碰到第一面牆的距離(看的點自己在屋裡的那棟不算)
  #walls() { return (this.boxes ??= this.S.town.solids.filter(s => s.w > 4.5 && s.d > 3.4 && s.w * s.d < 420).map(s => ({ ...s, c: Math.cos(s.ry), n: Math.sin(s.ry), y: this.S.ground.y(s.x, s.z) - 0.5, h: s.w > 14 ? 9.5 : 6.4 }))); }
  hit(T, P) {
    const dx = P.x - T.x, dy = P.y - T.y, dz = P.z - T.z, L = Math.hypot(dx, dy, dz); let best = L; for (const b of this.#walls()) {
      const ox = T.x - b.x, oz = T.z - b.z; if (Math.hypot(ox, oz) > L + b.w) continue; const lx = ox * b.c - oz * b.n, lz = ox * b.n + oz * b.c, ex = dx * b.c - dz * b.n, ez = dx * b.n + dz * b.c; let t0 = 0, t1 = 1, ok = true;
      for (const [o, d, lo, hi] of [[lx, ex, -b.w / 2 - 0.4, b.w / 2 + 0.4], [T.y, dy, b.y, b.y + b.h], [lz, ez, -b.d / 2 - 0.4, b.d / 2 + 0.4]]) { if (Math.abs(d) < 1e-6) { if (o < lo || o > hi) { ok = false; break; } continue; } let a = (lo - o) / d, q = (hi - o) / d; if (a > q) [a, q] = [q, a]; t0 = Math.max(t0, a); t1 = Math.min(t1, q); if (t0 > t1) { ok = false; break; } } if (ok && t0 > 1e-4) best = Math.min(best, t0 * L); }
    return best;
  }
  // 目前鏡頭的位置與看的點
  pose() { return { pos: this.S.view.pos.clone(), tgt: this.S.view.tgt.clone(), fov: this.S.view.fov }; }

  #bind() {
    const el = this.el, P = this.pt; let moved = 0, down = null, pinch = null; const st = () => { this.idle = 0; this.emit('input'); };
    el.addEventListener('contextmenu', e => e.preventDefault());
    el.addEventListener('pointerdown', e => { if (!this.enabled) return; st(); el.setPointerCapture?.(e.pointerId); P.set(e.pointerId, { x: e.clientX, y: e.clientY, b: e.button }); moved = 0; down = { x: e.clientX, y: e.clientY, t: performance.now(), b: e.button }; if (this.mode === 'tour') this.setMode('orbit'); });
    el.addEventListener('pointermove', e => { const p = P.get(e.pointerId); if (!p || !this.enabled) return; const dx = e.clientX - p.x, dy = e.clientY - p.y; p.x = e.clientX; p.y = e.clientY; moved += Math.abs(dx) + Math.abs(dy); st(); if (P.size === 2) { const [a, b] = [...P.values()], d = Math.hypot(a.x - b.x, a.y - b.y); if (pinch) { this.zoom(Math.log(pinch / d) * 1.1); this.pan(dx * 0.5, dy * 0.5); } pinch = d; } else if (moved > 3) { if (p.b === 2 || p.b === 1 || e.shiftKey) this.pan(dx, dy); else this.rotate(dx, dy); } });
    const up = e => { const p = P.get(e.pointerId); P.delete(e.pointerId); pinch = null; if (p && down && moved < 5 && performance.now() - down.t < 400 && e.type === 'pointerup' && down.b === 0) this.emit('click', e.clientX, e.clientY); }; el.addEventListener('pointerup', up); el.addEventListener('pointercancel', up);
    el.addEventListener('dblclick', e => { if (this.mode !== 'orbit' || !this.enabled || this.on.dbl?.(e.clientX, e.clientY)) return; const h = this.ground(e.clientX, e.clientY); if (h) { this.fly = null; this.follow = null; this.lift = 0; this.g.t.copy(h); this.g.dist = Math.max(6, this.g.dist * 0.45); } });
    el.addEventListener('wheel', e => { e.preventDefault(); if (!this.enabled) return; st(); if (this.mode === 'tour') this.setMode('orbit'); this.zoom(clamp(e.deltaY * (e.deltaMode ? 30 : 1), -240, 240) * 0.0013, e.clientX, e.clientY); }, { passive: false });
    addEventListener('keydown', e => { if (e.target.closest?.('input,textarea') || e.metaKey || e.ctrlKey || e.altKey) return; this.keys.add(e.code); if (/^(Arrow|Space|Key[WASDQE])/.test(e.code)) { st(); if (/^(Arrow|Space)/.test(e.code)) e.preventDefault(); } this.emit('key', e); }); addEventListener('keyup', e => this.keys.delete(e.code)); addEventListener('blur', () => this.keys.clear());
  }
  ray(x, y) { const r = this.el.getBoundingClientRect(), c = this.S.camera, d = V((x - r.left) / r.width * 2 - 1, 1 - (y - r.top) / r.height * 2, 0.5).applyMatrix4(c.projectionMatrixInverse).applyMatrix4(c.matrixWorld).sub(c.position).normalize(); return { o: c.position.clone(), d }; }
  // 射線打到地面(或橋面)的點
  ground(x, y) { const { o, d } = this.ray(x, y); let t = 0.5; for (let i = 0; i < 260; i++) { const p = o.clone().addScaledVector(d, t), h = p.y - this.floor(p.x, p.z); if (h < 0.05) return p; t += Math.max(0.25, h * 0.55); if (t > 1500) break; } return null; }

  rotate(dx, dy) { const k = 0.0042; if (this.mode === 'walk') { this.walk.gyaw = (this.walk.gyaw ?? this.walk.yaw) + dx * 0.0032; this.walk.gpitch = clamp((this.walk.gpitch ?? this.walk.pitch) + dy * 0.0028, -1.2, 1.1); } else if (this.mode === 'scroll') { this.sc.gx = clamp(this.sc.gx - dx * this.sc.w / this.el.clientWidth * 1.15, -300, 232); } else { this.fly = null; this.g.yaw -= dx * k; this.g.pitch = clamp(this.g.pitch + dy * k * 0.85, -0.32, 1.5); } }
  pan(dx, dy) { if (this.mode === 'walk' || this.mode === 'scroll') return this.rotate(dx, dy); this.fly = null; this.follow = null; this.lift *= 0.97; const k = this.g.dist * 1.25 * Math.tan(this.fov * Math.PI / 360) / this.el.clientHeight * 1.6, c = Math.cos(this.yaw), s = Math.sin(this.yaw); this.g.t.x += (-dx * c - dy * s) * k; this.g.t.z += (dx * s - dy * c) * k; this.#bound(); }
  zoom(a, x, y) {
    if (this.mode === 'scroll') { this.sc.gw = clamp(this.sc.gw * Math.exp(a), 9, 120); return; } if (this.mode === 'walk') { this.g.fov = clamp((this.wfov ?? 58) * Math.exp(a * 0.6), 16, 72); this.wfov = this.g.fov; return; } this.fly = null; const d0 = this.g.dist, d1 = this.g.dist = clamp(d0 * Math.exp(a), 0.9, 420);
    if (a < 0 && x !== undefined && !this.follow) { const h = this.ground(x, y); if (h) { const k = (1 - d1 / d0) * 0.85; this.lift *= 1 - k; this.g.t.lerp(h.setY(h.y + clamp(d1 * 0.10, 1.0, 4)), k); this.#bound(); } }
  }
  #bound() { this.g.t.x = clamp(this.g.t.x, -315, 260); this.g.t.z = clamp(this.g.t.z, -215, 165); }

  setMode(m, o = {}) {
    if (m === this.mode && !o.force) return; const S = this.S, p = this.pose(), prev = this.mode; this.mode = m; this.fly = null; if (m !== 'orbit') this.follow = null;
    if (m === 'walk') { const n = S.life.nav; let x = clamp(p.tgt.x, -300, 225), z = p.tgt.z; for (let r = 0, a = 0; n.clear(x, z) < 0.7 && r < 40; r += 0.25, a += 2.4) { x = p.tgt.x + Math.cos(a) * r; z = p.tgt.z + Math.sin(a) * r; } const d = p.tgt.clone().sub(p.pos); this.walk = { x, z, yaw: Math.atan2(d.x, d.z), pitch: 0, v: 0, bob: 0, y: n.y(x, z) }; this.wfov = 58; this.trans = { p, t: 0, d: 1.6 }; }
    else if (m === 'scroll') { this.sc.x = this.sc.gx = clamp(o.x ?? p.tgt.x, -300, 232); this.sc.w = this.sc.gw = o.w ?? 46; this.trans = o.cut ? null : { p, t: 0, d: 2.2 }; }
    else if (m === 'orbit') { this.#fromPose(p); this.trans = null; } else if (m === 'tour') { this.tour = { i: -1, t: 1e9 }; } this.emit('mode', m, prev);
  }
  #fromPose(p) { const d = p.pos.clone().sub(p.tgt); let L = d.length(); const T = p.tgt.clone(); if (L > (p.fov < 24 ? 200 : 420)) { const k = 90 / L; d.multiplyScalar(k); L *= k; T.copy(p.pos).sub(d); } this.t.copy(T); this.dist = L; this.yaw = Math.atan2(d.x, d.z); this.pitch = Math.asin(clamp(d.y / L, -1, 1)); this.fov = p.fov < 24 ? 40 : p.fov; this.lift = 0; Object.assign(this.g, { yaw: this.yaw, pitch: this.pitch, dist: this.dist, fov: 40 }); this.g.t.copy(T); }
  // 飛到機位。v:{ pos:[..], tgt:[..], fov, keep }。keep:注視點留在原來的高度(城樓上、半空中),不自動降到地面,使用者一平移才慢慢降
  goto(v, dur = 3.4) { if (this.mode !== 'orbit') { const p = this.pose(); this.mode = 'orbit'; this.trans = null; this.#fromPose(p); this.emit('mode', 'orbit'); } this.follow = null; const a = this.pose(), b = { pos: V(...v.pos), tgt: V(...v.tgt), fov: v.fov ?? 40 }, D = a.pos.distanceTo(b.pos); this.fly = { a, b, t: 0, keep: v.keep, d: dur < 0.1 ? dur : dur * clamp(0.6 + D / 260, 0.6, 1.7), h: a.fov < 24 ? 0 : clamp((D - 25) / 120, 0, 1) }; }
  gotoX(x) { if (this.mode === 'scroll') { this.sc.gx = clamp(x, -300, 232); return; } const z = scrollZ(x); this.goto({ pos: [x + 6, 26, z + 46], tgt: [x, 3.5, z], fov: 42 }); }
  track(o, dist = 5) { if (this.mode !== 'orbit') { const p = this.pose(); this.mode = 'orbit'; this.trans = null; this.#fromPose(p); this.emit('mode', 'orbit'); } this.fly = null; this.follow = o; this.g.dist = Math.min(this.g.dist, dist); this.g.pitch = clamp(this.g.pitch, 0.04, 0.42); }

  update(dt) {
    const S = this.S, v = S.view; this.idle += dt; const K = this.keys, ax = (K.has('KeyD') || K.has('ArrowRight') ? 1 : 0) - (K.has('KeyA') || K.has('ArrowLeft') ? 1 : 0), ay = (K.has('KeyW') || K.has('ArrowUp') ? 1 : 0) - (K.has('KeyS') || K.has('ArrowDown') ? 1 : 0), run = K.has('ShiftLeft') || K.has('ShiftRight'); let P, T, F;
    if (this.mode === 'walk') {
      const w = this.walk, n = S.life.nav; if (w.gyaw !== undefined) { w.yaw = damp(w.yaw, w.gyaw, 14, dt); w.pitch = damp(w.pitch, w.gpitch ?? 0, 14, dt); } const sp = (run ? 4.2 : 1.65) * (ax || ay ? 1 : 0); w.v = damp(w.v, sp, 6, dt); const l = Math.hypot(ax, ay) || 1; if (ax || ay) { w.dx = ax / l; w.dy = ay / l; } const s = Math.sin(w.yaw), c = Math.cos(w.yaw), mx = (s * (w.dy ?? 0) - c * (w.dx ?? 0)) * w.v * dt, mz = (c * (w.dy ?? 0) + s * (w.dx ?? 0)) * w.v * dt; const ok = (x, z) => n.clear(x, z) > 0.28; if (ok(w.x + mx, w.z + mz)) { w.x += mx; w.z += mz; } else if (ok(w.x + mx, w.z)) w.x += mx; else if (ok(w.x, w.z + mz)) w.z += mz; w.x = clamp(w.x, -318, 236); w.y = damp(w.y, n.y(w.x, w.z), 10, dt); w.bob += w.v * dt * 4.1; const y = w.y + 1.58 + Math.sin(w.bob) * 0.022 * Math.min(1, w.v), cp = Math.cos(w.pitch); P = V(w.x, y, w.z); T = V(w.x + s * cp * 10, y - Math.sin(w.pitch) * 10, w.z + c * cp * 10); F = this.fov = damp(this.fov, this.wfov, 8, dt);
    } else if (this.mode === 'scroll') {
      const q = this.sc; q.gx = clamp(q.gx + ax * dt * q.w * 0.5, -300, 232); q.gw = clamp(q.gw * Math.exp(-ay * dt * 0.8), 9, 120); q.x = damp(q.x, q.gx, 5, dt); q.w = damp(q.w, q.gw, 6, dt); const z = scrollZ(q.x), D = SCROLL.dist, as = S.camera.aspect; T = V(q.x, 2.4, z); P = V(q.x, 2.4 + Math.sin(SCROLL.elev) * D, z + Math.cos(SCROLL.elev) * D); F = 2 * Math.atan(q.w / as / 2 / D) * 180 / Math.PI;
    } else if (this.mode === 'tour') { const r = this.#tour(dt); P = r.P; T = r.T; F = r.F; }
    else if (this.fly) { const f = this.fly; f.t += dt / f.d; const r = blend(f.a, f.b, ease(Math.min(1, f.t)), f.h); P = r.P; T = r.T; F = r.F; P.y = Math.max(P.y, this.floor(P.x, P.z) + 0.5); if (f.t >= 1) { this.fly = null; this.#fromPose({ pos: P, tgt: T, fov: F }); this.fov = this.g.fov = F; if (f.keep) this.lift = Math.max(0, this.g.t.y - this.floor(this.g.t.x, this.g.t.z) - clamp(this.g.dist * 0.10, 1.25, 4.5)); } }
    else {
      const g = this.g; if (ax || ay) { this.follow = null; this.lift = damp(this.lift, 0, 1.5, dt); const k = (run ? 1.6 : 0.7) * clamp(g.dist, 6, 160) * dt, c = Math.cos(this.yaw), s = Math.sin(this.yaw); g.t.x += (ax * c - ay * s) * k; g.t.z += (-ax * s - ay * c) * k; this.#bound(); } if (K.has('KeyQ')) g.yaw += dt * 0.9; if (K.has('KeyE')) g.yaw -= dt * 0.9;
      if (this.follow) { const o = this.follow; const f = clamp((this.dist - 1.3) / 2.4, 0, 1), hh = o.h ?? 1.25; g.t.set(o.x, o.y + (o.c && o.s ? hh + (1.53 * o.s * (o.c.model.meta.height / 1.68) - hh) * (1 - f) : hh), o.z); } else g.t.y = damp(g.t.y, this.floor(g.t.x, g.t.z) + clamp(g.dist * 0.10, 1.25, 4.5) + this.lift, 3, dt);
      const k = this.follow ? 12 : 7; this.t.set(damp(this.t.x, g.t.x, k, dt), damp(this.t.y, g.t.y, k, dt), damp(this.t.z, g.t.z, k, dt)); this.yaw = damp(this.yaw, g.yaw, 9, dt); this.pitch = damp(this.pitch, g.pitch, 9, dt); this.dist = damp(this.dist, g.dist, 7, dt); this.fov = damp(this.fov, g.fov, 5, dt);
      const cp = Math.cos(this.pitch); T = this.t.clone(); P = V(T.x + Math.sin(this.yaw) * cp * this.dist, T.y + Math.sin(this.pitch) * this.dist, T.z + Math.cos(this.yaw) * cp * this.dist); if (this.dist < 46) { const h = this.hit(T, P), k = Math.max(0.12, Math.min(1, (h - 0.35) / this.dist)); this.wk = k < (this.wk ?? 1) ? damp(this.wk ?? 1, k, 16, dt) : damp(this.wk ?? 1, k, 2.2, dt); if (this.wk < 0.999) P.sub(T).multiplyScalar(this.wk).add(T); } else this.wk = 1; const fl = Math.max(this.floor(P.x, P.z), 0) + 0.38; if (P.y < fl) P.y = fl; F = this.fov;
    }
    if (this.trans) { const q = this.trans; q.t += dt / q.d; const k = ease(Math.min(1, q.t)); { const r = blend(q.p, { pos: P, tgt: T, fov: F }, k); P = r.P; T = r.T; F = r.F; } if (q.t >= 1) this.trans = null; }
    // 直式畫面:放寬垂直視角,左右才看得夠
    if (this.mode !== 'scroll' && S.camera.aspect < 1.1) { F = 2 * Math.atan(Math.min(0.72, Math.tan(F * Math.PI / 360) * 1.1 / S.camera.aspect)) * 180 / Math.PI; }
    v.pos.copy(P); v.tgt.copy(T); v.fov = F; this.focus = this.mode === 'orbit' && !this.fly && this.dist < 9 ? P.distanceTo(T) : 0; return this;
  }
  #tour(dt) {
    const L = this.shots, q = this.tour; q.t += dt; if (q.i < 0 || q.t > L[q.i].dur) { q.i = (q.i + 1) % L.length; q.t = 0; this.emit('shot', L[q.i], q.i); } const s = L[q.i], k = q.t / s.dur, e = k * 0.72 + ease(k) * 0.28, l = (a, b) => V(...a).lerp(V(...(b ?? a)), e); if (!q.near && s.dur - q.t < 0.8) { q.near = true; this.emit('cut'); } if (q.t < 0.5) q.near = false; let P = l(s.pos[0], s.pos[1]), T = l(s.tgt[0], s.tgt[1]); if (s.track) { const o = s.track(this.S); if (o) { P.add(V(o.x, o.y, o.z)); T.add(V(o.x, o.y, o.z)); } } return { P, T, F: s.fov[0] + ((s.fov[1] ?? s.fov[0]) - s.fov[0]) * e };
  }
}
