// 時辰:由小時數推出太陽(夜裡是月亮)方向、強度、曝光、霧量,並更新大氣表。
import * as THREE from 'three/webgpu';
import { Atmosphere } from './atmosphere.js';
import { frame, SLOT, uNight } from './frame.js';
import { env } from './shade.js';
import { smooth } from '../world/layout.js';

const LAT = 34.8 * Math.PI / 180, DEC = 5.5 * Math.PI / 180;    // 開封、清明
function solar(h) {
  const H = (h - 12) * Math.PI / 12, y = Math.sin(LAT) * Math.sin(DEC) + Math.cos(LAT) * Math.cos(DEC) * Math.cos(H);
  const e = -Math.cos(DEC) * Math.sin(H), n = Math.sin(DEC) * Math.cos(LAT) - Math.cos(DEC) * Math.sin(LAT) * Math.cos(H);
  return new THREE.Vector3(e, y, -n).normalize();
}

export class Daylight {
  constructor() { this.atm = new Atmosphere({ haze: 1.8 }); env.sky = this.atm.texture; this.hour = -1; this.u = {}; this.fogK = 1; this.pall = 0; }
  // 目標:hour 0~24;mist 0~1 額外霧量
  set(hour, mist = 0.5) {
    if (Math.abs(hour - this.hour) < 1e-4 && mist === this.mistK) return; this.hour = hour; this.mistK = mist;
    const s = solar(hour), night = smooth(0.02, -0.14, s.y);
    let dir = s.clone(), E = 20;
    if (s.y < 0.012) { // 太陽落到地平線下:換成月亮
      const m = solar((hour + 12.6) % 24); m.y = Math.max(0.42, m.y); m.x = m.x * 0.7 + 0.25; dir.copy(m.normalize()); E = 0.085;
    }
    const tw = smooth(-0.16, 0.0, s.y);
    this.atm.update(s, 20, [0.0040 * night, 0.0068 * night, 0.0145 * night].map(v => v + 0.0016 * night));
    const k = s.y < 0.012 ? smooth(0.012, -0.10, s.y) : smooth(0.012, 0.05, s.y), col = s.y < 0.012 ? new THREE.Color(0.62, 0.76, 1.0).multiplyScalar(E * k) : this.atm.sun.clone().multiplyScalar(k);
    frame.sunDir.copy(dir);
    // 地面反射光
    const gA = [0.30, 0.245, 0.17], nl = Math.max(0, dir.y), b = [col.r, col.g, col.b].map((c, i) => gA[i] * (c * nl * 0.75 + this.atm.skyE[i]) / Math.PI);
    const lum = (r, g, bb) => 0.2126 * r + 0.7152 * g + 0.0722 * bb, Eg = lum(col.r, col.g, col.b) * (0.35 + 0.65 * nl) + lum(...this.atm.skyE);
    this.exposure = (2.95 - 0.95 * night) / Math.pow(Eg + 0.012, 0.83); this.night = night; uNight.value = night;
    this.warm = 0.25 + 0.75 * smooth(0.42, 0.05, s.y) * (1 - night) - night * 0.4;
    // 晨霧重、午間淡、入夜微霧
    const dawn = smooth(4.6, 6.0, hour) * smooth(9.0, 6.9, hour), dusk = smooth(16.4, 18.2, hour) * smooth(21, 19, hour);
    const den = 0.00040 + 0.0019 * dawn + 0.0005 * dusk + 0.0005 * night;
    const z = this.atm.horizon; this.base = { sun: [col.r, col.g, col.b], sh: this.atm.sh.map(v => [v.x, v.y, v.z]), b, tw, fog: [den * this.fogK * (0.4 + 1.2 * mist), 0.030, 1.0, (0.020 * dawn + 0.006 * dusk + 0.006 * night + 0.0012) * (0.2 + 1.6 * mist)], far: [z.r, z.g, z.b] }; this.veil(this.pall, true);
  }
  // 塵埃遮日(大隕石之後):k 0~1。日光轉暗轉紅、天光濁黃、霧變濃變褐。k = 0 就是平常
  veil(k, force = false) {
    if (!force && (Math.abs(k - this.pall) < 0.002 && (k > 0 || !this.pall))) return; this.pall = k; const B = this.base, n = this.night, q = k * (1 - 0.5 * n), m = (v, c) => v.map((x, i) => x * (1 + (c[i] - 1) * q));
    frame.set(SLOT.SUNCOL, ...m(B.sun, [0.34, 0.20, 0.09]), n); B.sh.forEach((v, i) => frame.set(SLOT.SH + i, ...m(v, [0.66, 0.50, 0.34]), 0)); frame.set(SLOT.BOUNCE, ...m(B.b, [0.50, 0.36, 0.22]), 1); frame.set(SLOT.FOG, B.fog[0] * (1 + 1.1 * q) + 0.0005 * q, B.fog[1], B.fog[2], B.fog[3]); frame.set(SLOT.FOGCOL, ...m(B.far, [0.60, 0.44, 0.28]), 0); frame.set(SLOT.NIGHT, n, B.tw, q, 0);
  }
}
