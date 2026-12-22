// 大氣散射:依太陽位置算出天空輻射、陽光顏色與環境光(球諧係數)。
// 做法照 Hillaire 2020 的單次散射加多次散射近似,在 CPU 算成查表,太陽移動時才重算。
import * as THREE from 'three/webgpu';

const RG = 6360, RT = 6460;                 // km
const HR = 8, HM = 1.2;
const BR = [5.802e-3, 13.558e-3, 33.1e-3];  // Rayleigh 散射 /km
const BO = [0.650e-3, 1.881e-3, 0.085e-3];  // 臭氧吸收 /km
const BMS = 3.996e-3, BMA = 0.44e-3;        // 氣膠散射、吸收 /km

const TW = 64, TH = 24;  // 透射率表
const MW = 24, MH = 12;  // 多次散射表
export const SKY_W = 192, SKY_H = 96;

const clamp = (x, a, b) => x < a ? a : x > b ? b : x;

export class Atmosphere {
  constructor({ haze = 3.2, groundAlbedo = [0.30, 0.26, 0.20] } = {}) {
    this.haze = haze;
    this.groundAlbedo = groundAlbedo;
    this.trans = new Float32Array(TW * TH * 3);
    this.ms = new Float32Array(MW * MH * 3);
    this.sky = new Float32Array(SKY_W * SKY_H * 4);
    this.half = new Uint16Array(SKY_W * SKY_H * 4);
    this.texture = new THREE.DataTexture(this.half, SKY_W, SKY_H, THREE.RGBAFormat, THREE.HalfFloatType);
    this.texture.wrapS = THREE.RepeatWrapping;
    this.texture.wrapT = THREE.ClampToEdgeWrapping;
    this.texture.minFilter = this.texture.magFilter = THREE.LinearFilter;
    this.texture.generateMipmaps = false;
    this.sun = new THREE.Color();
    this.sh = Array.from({ length: 9 }, () => new THREE.Vector3());
    this.horizon = new THREE.Color();
    this.zenith = new THREE.Color();
    this.#buildTransmittance();
    this.#buildMultiScatter();
  }

  #sigma(h, o) {
    const r = Math.exp(-h / HR), m = Math.exp(-h / HM) * this.haze, z = Math.max(0, 1 - Math.abs(h - 25) / 15);
    for (let c = 0; c < 3; c++) { o[c] = BR[c] * r; o[c + 4] = BR[c] * r + (BMS + BMA) * m + BO[c] * z; }
    o[3] = BMS * m;
    return o;
  }

  #buildTransmittance() {
    const s = new Float32Array(7);
    for (let y = 0; y < TH; y++) for (let x = 0; x < TW; x++) {
      const h = 0.001 + (y / (TH - 1)) ** 2 * (RT - RG - 0.01), r = RG + h;
      const muH = -Math.sqrt(Math.max(0, 1 - (RG / r) ** 2));
      const mu = muH + (1 - muH) * (x / (TW - 1)) ** 2;
      const len = -r * mu + Math.sqrt(Math.max(0, r * r * (mu * mu - 1) + RT * RT));
      let a = 0, b = 0, c = 0; const N = 40;
      for (let i = 0; i < N; i++) {
        const t = ((i + 0.5) / N) ** 2 * len, dt = len * ((((i + 1) / N) ** 2) - ((i / N) ** 2));
        const hh = Math.sqrt(r * r + t * t + 2 * r * mu * t) - RG;
        this.#sigma(Math.max(0, hh), s); a += s[4] * dt; b += s[5] * dt; c += s[6] * dt;
      }
      const k = (y * TW + x) * 3;
      this.trans[k] = Math.exp(-a); this.trans[k + 1] = Math.exp(-b); this.trans[k + 2] = Math.exp(-c);
    }
  }

  // 高度 h(km)、天頂角餘弦 mu 往大氣頂的透射率;被地平線擋住時平滑收到 0
  #T(h, mu, o) {
    const r = RG + h, muH = -Math.sqrt(Math.max(0, 1 - (RG / r) ** 2));
    const vis = clamp((mu - muH + 0.006) / 0.012, 0, 1);
    if (vis <= 0) { o[0] = o[1] = o[2] = 0; return o; }
    const x = Math.sqrt(clamp((mu - muH) / (1 - muH), 0, 1)) * (TW - 1), y = Math.sqrt(clamp(h / (RT - RG - 0.01), 0, 1)) * (TH - 1);
    const x0 = Math.min(TW - 2, x | 0), y0 = Math.min(TH - 2, y | 0), fx = x - x0, fy = y - y0;
    const a = (y0 * TW + x0) * 3, b = a + 3, c = a + TW * 3, d = c + 3, t = this.trans;
    for (let i = 0; i < 3; i++) o[i] = vis * ((t[a + i] * (1 - fx) + t[b + i] * fx) * (1 - fy) + (t[c + i] * (1 - fx) + t[d + i] * fx) * fy);
    return o;
  }

  #buildMultiScatter() {
    const s = new Float32Array(7), T = new Float32Array(3);
    for (let y = 0; y < MH; y++) for (let x = 0; x < MW; x++) {
      const muS = -0.3 + 1.3 * x / (MW - 1), h = 0.01 + (y / (MH - 1)) ** 2 * 60, r = RG + h;
      const L = [0, 0, 0], F = [0, 0, 0]; const ND = 8;
      const sx = Math.sqrt(Math.max(0, 1 - muS * muS));
      for (let i = 0; i < ND; i++) for (let j = 0; j < ND; j++) {
        const ct = 1 - 2 * (i + 0.5) / ND, st = Math.sqrt(1 - ct * ct), ph = 2 * Math.PI * (j + 0.5) / ND;
        const dx = st * Math.cos(ph);
        const disc = r * r * (ct * ct - 1) + RG * RG;
        const hitG = ct < 0 && disc > 0;
        const len = hitG ? -r * ct - Math.sqrt(disc) : -r * ct + Math.sqrt(Math.max(0, r * r * (ct * ct - 1) + RT * RT));
        const N = 16; let t0 = 1, t1 = 1, t2 = 1;
        for (let k = 0; k < N; k++) {
          const t = len * (k + 0.5) / N, dt = len / N;
          const px = dx * t, py = r + ct * t, pz = st * Math.sin(ph) * t, pr = Math.hypot(px, py, pz), ph2 = Math.max(0, pr - RG);
          this.#sigma(ph2, s); const mu2 = (px * sx + py * muS) / pr; this.#T(ph2, mu2, T);
          const tr = [t0, t1, t2];
          for (let c = 0; c < 3; c++) {
            const sc = s[c] + s[3], ex = Math.max(1e-6, s[c + 4]), a = Math.exp(-ex * dt), w = tr[c] * (1 - a) / ex;
            L[c] += w * sc * T[c] / (4 * Math.PI); F[c] += w * sc;
          }
          t0 *= Math.exp(-s[4] * dt); t1 *= Math.exp(-s[5] * dt); t2 *= Math.exp(-s[6] * dt);
        }
        if (hitG) { this.#T(0.001, muS, T); const tr = [t0, t1, t2]; for (let c = 0; c < 3; c++) L[c] += tr[c] * T[c] * Math.max(0, muS) * this.groundAlbedo[c] / Math.PI; }
      }
      const k = (y * MW + x) * 3, n = ND * ND;
      for (let c = 0; c < 3; c++) this.ms[k + c] = (L[c] / n) / (1 - Math.min(0.97, F[c] / n));
    }
  }

  #M(h, muS, c) {
    const x = clamp((muS + 0.3) / 1.3, 0, 1) * (MW - 1), y = Math.sqrt(clamp((h - 0.01) / 60, 0, 1)) * (MH - 1);
    const x0 = Math.min(MW - 2, x | 0), y0 = Math.min(MH - 2, y | 0), fx = x - x0, fy = y - y0, a = (y0 * MW + x0) * 3 + c, m = this.ms;
    return (m[a] * (1 - fx) + m[a + 3] * fx) * (1 - fy) + (m[a + MW * 3] * (1 - fx) + m[a + MW * 3 + 3] * fx) * fy;
  }

  // dir:單位向量;sun:指向太陽;E:大氣頂照度
  #radiance(dx, dy, dz, sun, E, out) {
    const h0 = 0.05, r = RG + h0, mu = dy;
    const cosT = dx * sun.x + dy * sun.y + dz * sun.z;
    const pR = 3 / (16 * Math.PI) * (1 + cosT * cosT);
    const g = 0.78, g2 = g * g;
    const pM = 3 / (8 * Math.PI) * ((1 - g2) * (1 + cosT * cosT)) / ((2 + g2) * Math.pow(1 + g2 - 2 * g * cosT, 1.5));
    const disc = r * r * (mu * mu - 1) + RG * RG, hitG = mu < 0 && disc > 0;
    const len = hitG ? -r * mu - Math.sqrt(disc) : -r * mu + Math.sqrt(Math.max(0, r * r * (mu * mu - 1) + RT * RT));
    const N = 28, s = this._s ??= new Float32Array(7), T = this._t ??= new Float32Array(3);
    let t0 = 1, t1 = 1, t2 = 1, L0 = 0, L1 = 0, L2 = 0;
    for (let k = 0; k < N; k++) {
      const a = (k / N) ** 2 * len, b = ((k + 1) / N) ** 2 * len, t = (a + b) / 2, dt = b - a;
      const px = dx * t, py = r + dy * t, pz = dz * t, pr = Math.hypot(px, py, pz), h = Math.max(0, pr - RG);
      this.#sigma(h, s); const muS = (px * sun.x + py * sun.y + pz * sun.z) / pr; this.#T(h, muS, T);
      const e0 = Math.exp(-s[4] * dt), e1 = Math.exp(-s[5] * dt), e2 = Math.exp(-s[6] * dt);
      L0 += t0 * (1 - e0) / s[4] * ((s[0] * pR + s[3] * pM) * T[0] + (s[0] + s[3]) * this.#M(h, muS, 0));
      L1 += t1 * (1 - e1) / s[5] * ((s[1] * pR + s[3] * pM) * T[1] + (s[1] + s[3]) * this.#M(h, muS, 1));
      L2 += t2 * (1 - e2) / s[6] * ((s[2] * pR + s[3] * pM) * T[2] + (s[2] + s[3]) * this.#M(h, muS, 2));
      t0 *= e0; t1 *= e1; t2 *= e2;
    }
    if (hitG) {
      this.#T(0.001, sun.y, T); const q = Math.max(0, sun.y) / Math.PI;
      L0 += t0 * T[0] * q * this.groundAlbedo[0]; L1 += t1 * T[1] * q * this.groundAlbedo[1]; L2 += t2 * T[2] * q * this.groundAlbedo[2];
    }
    out[0] = L0 * E; out[1] = L1 * E; out[2] = L2 * E;
  }

  // 更新整張天空表。night:加上的夜空底光(線性 RGB)
  update(sunDir, E = 20, night = [0, 0, 0]) {
    const rad = new Float32Array(3), T = new Float32Array(3);
    this.#T(0.05, sunDir.y, T);
    this.sun.setRGB(T[0] * E, T[1] * E, T[2] * E);
    const az = Math.atan2(sunDir.z, sunDir.x);
    const horiz = Math.hypot(sunDir.x, sunDir.z) || 1e-6;
    const S = { x: horiz, y: sunDir.y, z: 0 };
    // 對太陽方位角左右對稱,先算半邊
    const HW = SKY_W / 2, tmp = this._tmp ??= new Float32Array((HW + 1) * SKY_H * 3);
    for (let y = 0; y < SKY_H; y++) {
      const v = (y + 0.5) / SKY_H * 2 - 1, el = Math.sign(v) * v * v * Math.PI / 2, ce = Math.cos(el), se = Math.sin(el);
      for (let x = 0; x <= HW; x++) {
        const a = x / HW * Math.PI;
        this.#radiance(ce * Math.cos(a), se, ce * Math.sin(a), S, E, rad);
        tmp.set(rad, (y * (HW + 1) + x) * 3);
      }
    }
    const sh = new Float64Array(27), hor = [0, 0, 0]; let nh = 0;
    const toHalf = THREE.DataUtils.toHalfFloat;
    for (let y = 0; y < SKY_H; y++) {
      const v = (y + 0.5) / SKY_H * 2 - 1, el = Math.sign(v) * v * v * Math.PI / 2, ce = Math.cos(el), se = Math.sin(el);
      const dEl = Math.PI * Math.abs(v) * 2 / SKY_H, w = ce * dEl * (2 * Math.PI / SKY_W);
      for (let x = 0; x < SKY_W; x++) {
        const phi = (x + 0.5) / SKY_W * 2 * Math.PI;
        let rel = Math.abs(((phi - az) % (2 * Math.PI) + 3 * Math.PI) % (2 * Math.PI) - Math.PI);
        const fx = rel / Math.PI * HW, x0 = Math.min(HW - 1, fx | 0), f = fx - x0, i0 = (y * (HW + 1) + x0) * 3, k = (y * SKY_W + x) * 4;
        const up = clamp(se * 4 + 0.6, 0.15, 1);
        const c = [0, 1, 2].map(i => tmp[i0 + i] * (1 - f) + tmp[i0 + 3 + i] * f + night[i] * up);
        this.sky[k] = c[0]; this.sky[k + 1] = c[1]; this.sky[k + 2] = c[2]; this.sky[k + 3] = 1;
        for (let i = 0; i < 4; i++) this.half[k + i] = toHalf(this.sky[k + i]);
        if (se > 0) {
          const X = ce * Math.cos(phi), Y = se, Z = ce * Math.sin(phi);
          const b = [0.282095, 0.488603 * Y, 0.488603 * Z, 0.488603 * X, 1.092548 * X * Y, 1.092548 * Y * Z, 0.315392 * (3 * Z * Z - 1), 1.092548 * X * Z, 0.546274 * (X * X - Y * Y)];
          for (let j = 0; j < 9; j++) for (let i = 0; i < 3; i++) sh[j * 3 + i] += c[i] * b[j] * w;
        }
        if (se > 0.01 && se < 0.12) { for (let i = 0; i < 3; i++) hor[i] += c[i]; nh++; }
      }
    }
    // 與餘弦核摺積,直接給出輻照度 / π
    const A = [1, 2 / 3, 2 / 3, 2 / 3, 1 / 4, 1 / 4, 1 / 4, 1 / 4, 1 / 4];
    for (let j = 0; j < 9; j++) this.sh[j].set(sh[j * 3], sh[j * 3 + 1], sh[j * 3 + 2]).multiplyScalar(A[j]);
    this.horizon.setRGB(hor[0] / nh, hor[1] / nh, hor[2] / nh);
    const kz = ((SKY_H - 1) * SKY_W) * 4; this.zenith.setRGB(this.sky[kz], this.sky[kz + 1], this.sky[kz + 2]);
    // 水平面的天光照度(供曝光估算)
    this.skyE = [0, 1, 2].map(i => Math.PI * (this.sh[0].getComponent(i) * 0.282095 + this.sh[1].getComponent(i) * 0.488603));
    this.texture.needsUpdate = true;
  }
}
