// 隕石:一條直線怎麼飛、多亮,以及它照亮大地、拖著影子掃過街屋的強光(爆炸的火球也用同一盞)。看得到的石頭、火與煙在 comet.js。
import * as THREE from 'three/webgpu';
import { frame } from '../core/frame.js';
import { K, BOLT_SIZE, boltDepth } from './state.js';
import { Comets } from './comet.js';

const { sin, cos, min, max } = Math, V = (x = 0, y = 0, z = 0) => new THREE.Vector3(x, y, z), sm = (a, b, x) => { const t = max(0, min(1, (x - a) / (b - a))); return t * t * (3 - 2 * t); };

// 強光的陰影:從光源朝場地拍一張深度
export class BoltShadow {
  constructor(S) {
    this.S = S; this.rt = new THREE.RenderTarget(BOLT_SIZE, BOLT_SIZE, { depthTexture: boltDepth, type: THREE.UnsignedByteType, format: THREE.RedFormat, generateMipmaps: false }); const c = this.cam = new THREE.PerspectiveCamera(60, 1, 1, 4000); c.coordinateSystem = THREE.WebGPUCoordinateSystem; c._reversedDepth = true; c.matrixAutoUpdate = false; c.layers.enable(2); this.m = new THREE.Matrix4(); this.on = false;
    S.pipe.beforeMain.unshift(r => this.render(r)); this.warm = true;
  }
  // from 光源、to 照向、radius 要涵蓋多大一塊
  aim(from, to, radius, wide = null) { const c = this.cam, d = from.distanceTo(to); c.fov = wide ?? THREE.MathUtils.clamp(2 * Math.atan(radius / d) * 180 / Math.PI, 2, 130); c.near = Math.max(0.6, d - radius * 2.2); if (wide) c.near = 0.8; c.far = d + radius * 3; c.position.copy(from); c.up.set(0, 1, 0); if (Math.abs(to.y - from.y) > d * 0.985) c.up.set(0, 0, 1); c.lookAt(to); c.updateMatrix(); c.matrixWorld.copy(c.matrix); c.matrixWorldInverse.copy(c.matrixWorld).invert(); c.updateProjectionMatrix(); this.m.multiplyMatrices(c.projectionMatrix, c.matrixWorldInverse); frame.setMat(K.BOLT + 2, this.m); this.on = true; }
  render(r) { if (!this.on) return; this.on = false; const ac = r.autoClear; r.autoClear = true; r.setClearColor(0x000000, 0); r.setRenderTarget(this.rt); r.render(this.S.casters, this.cam); r.setRenderTarget(null); r.autoClear = ac; }
}

export class Meteor {
  constructor(S) { this.S = S; S.comets ??= new Comets(S); this.pos = V(); this.dir = V(0, 1, 0); this.live = false; this.E = 0; this.R = 2.5; this.T0 = 0; this.T = 1; this.lit = [0, 1e3, 1]; }
  // end 落點;az、el 從哪個方位、多高的仰角來;T0 第幾秒出現、T 第幾秒落地;R 半徑;far 起點多遠。全程等速直線
  launch(end, { az, el, T0 = 0, T, R = 2.5, far = 1150, k = 1, s = 1, main = true, n = 1 }) {
    this.stop(); this.end = end.clone(); this.dir.set(sin(az) * cos(el), sin(el), cos(az) * cos(el)); Object.assign(this, { T0, T, R, far, k, s, main, n, t: T0, live: true, E: 0 }); this.pos.copy(this.at(0)); this.c = this.S.comets.add({ end, dir: this.dir, R, v: far / (T - T0), sh: far, T: T - T0, s, k, main, n }); return this;
  }
  at(u) { return this.end.clone().addScaledVector(this.dir, this.far * (1 - u)); }   // dir:從落點往天上
  // T:這一場開始後幾秒。落地回傳 true
  update(dt, T) {
    if (!this.live) return false; const { c, s } = this, u = min(1, (T - this.T0) / (this.T - this.T0)), P = this.pos.copy(this.at(u)), left = this.T - T; this.t = T;
    const there = this.T0 < 0.02; c.on = true; c.sh = this.far * (1 - u); c.age = T - this.T0; c.born = there ? 1 : sm(0, 1.3, c.age); c.fire = there ? 1 : sm(0, 0.9, c.age);   // 一開場就在天上的已經拖著尾巴;後來才出現的從一點亮光慢慢變大
    // 照在地上多亮:一路像第二顆太陽,最後半秒才猛然變亮。等級高的不是更白,是照得更廣(離地最近時當成 20 公尺 × s)
    const E = this.E = 1.4 + 7 * u ** 3 + 78 * sm(0.62, 0, left) ** 2.2, fl = 1 + 0.10 * sin(T * 47) + 0.07 * sin(T * 83), d2 = max((20 * s) ** 2, P.distanceToSquared(this.end)); this.lit = [E * d2 * fl * (1 + 0.5 * (c.pulse ?? 0)), Math.sqrt(d2), fl];
    if (u >= 1) { this.S.comets.land(c); this.c = null; this.live = false; return true; } return false;
  }
  // 最亮的那顆用有影子的強光;其餘接近地面時各自照亮附近
  light() { const P = this.pos, k = this.lit[0]; return { x: P.x, y: P.y, z: P.z, r: k, g: k * 0.72, b: k * 0.42, size: 4 * this.s, shadow: true }; }
  glow(L) { const P = this.pos, q = this.R / 2.5, k = 5200 * q ** 2 * this.lit[2]; if (this.lit[1] < 140 * q) L.push({ x: P.x, y: P.y, z: P.z, range: 120 * q, r: k, g: k * 0.6, b: k * 0.28, size: 3 * q }); }
  stop() { this.live = false; if (this.c) this.S.comets.drop(this.c); this.c = null; }   // 還沒落地就喊停:整顆拿掉
}
