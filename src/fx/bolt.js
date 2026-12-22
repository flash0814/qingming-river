// 隕石:燒紅的石頭、火尾與煙尾,以及它照亮大地、拖著影子掃過街屋的強光(爆炸的火球也用同一盞)。
import * as THREE from 'three/webgpu';
import { varying, vec3, vec4, float, uniform, wgslFn, positionGeometry, normalGeometry, modelWorldMatrix } from 'three/tsl';
import { frame, wNoise3, uTime } from '../core/frame.js';
import { lit, clipOf } from '../core/shade.js';
import { rng } from '../world/layout.js';
import { fx, K, BOLT_SIZE, boltDepth } from './state.js';

const V = (x = 0, y = 0, z = 0) => new THREE.Vector3(x, y, z);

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

const wRock = wgslFn(/* wgsl */`
fn qRock(L: vec3f, n: vec3f, t: f32, heat: f32, front: vec3f) -> mat3x3f {
  let a = qNoise3(L * 1.7 + 3.0); let b = qNoise3(L * 4.9 + 9.0); let c = qNoise3(L * 13.0); let cr = smoothstep(0.11, 0.0, abs(a - 0.5)) + 0.7 * smoothstep(0.09, 0.0, abs(b - 0.5)); let f = clamp(dot(normalize(n), front) * 0.5 + 0.55, 0.0, 1.0);
  let h = clamp(heat * (cr * 0.9 + f * f * (0.55 + 0.6 * b)), 0.0, 1.6); return mat3x3f(vec3f(0.045, 0.038, 0.034) * (0.5 + c), vec3f(1.0, 0.33 * h, 0.07 * h * h) * h * h * (90.0 + 40.0 * sin(t * 31.0 + a * 20.0)), vec3f(0.9, 1.0, 0.0));
}`, [wNoise3]);

function rockGeo(seed, d = 4) {
  const g = new THREE.IcosahedronGeometry(1, d), P = g.attributes.position, r = rng(seed), k = Array.from({ length: 14 }, () => [V(r() - 0.5, r() - 0.5, r() - 0.5).normalize(), 0.72 + 0.24 * r()]), v = V(); for (let i = 0; i < P.count; i++) { v.fromBufferAttribute(P, i).normalize(); let l = 1; for (const [n, c] of k) { const q = v.dot(n); if (q > 0.05) l = Math.min(l, c / q); } l *= 1 + 0.05 * Math.sin(v.x * 11 + seed) * Math.sin(v.y * 9) * Math.sin(v.z * 13); v.multiplyScalar(l * (1 + 0.15 * v.y * v.x)); P.setXYZ(i, v.x, v.y, v.z); } g.deleteAttribute('uv'); g.computeVertexNormals(); return g;
}

export class Meteor {
  constructor(S, sprites, seed = 7) {
    this.S = S; this.sp = sprites; const pm = uniform(new THREE.Matrix4()), fr = this.uF = uniform(V(0, -1, 0)), ht = this.uH = uniform(1), m = new THREE.NodeMaterial(); this.uP = pm; m.name = 'meteor'; m.lights = m.fog = false; const wp = modelWorldMatrix.mul(vec4(positionGeometry, 1)).xyz; m.vertexNode = clipOf(wp); const s = wRock({ L: varying(positionGeometry), n: varying(modelWorldMatrix.mul(vec4(normalGeometry, 0)).xyz), t: uTime, heat: ht, front: fr }).toVar();
    m.fragmentNode = lit({ wp, prev: pm.mul(vec4(positionGeometry, 1)).xyz, albedo: s.element(0), rough: float(0.9), normal: varying(modelWorldMatrix.mul(vec4(normalGeometry, 0)).xyz), emissive: s.element(1), burn: false }); const o = this.o = new THREE.Mesh(rockGeo(seed), m); o.matrixAutoUpdate = false; o.frustumCulled = false; o.visible = false; S.scene.add(o); this.q = new THREE.Quaternion(); this.e = 0; this.pos = V(); this.dir = V(0, 1, 0); this.last = V(); this.live = false; this.E = 0;
  }
  // end 落點;az、el 最後進場的方位與仰角;sw 起點的方位多偏多少;T 秒後到;R 半徑;far 起點多遠
  launch(end, az, el, sw, T, R = 2.4, far = 1150) { this.end = end.clone(); this.az = az; this.el = el; this.sw = sw; this.T = T; this.dir.copy(this.at(0)).sub(this.at(0.02)).normalize(); this.t = 0; this.R = R; this.far = far; this.live = true; this.gone = 0; this.o.visible = true; this.last.copy(this.at(0)); this.puff = 0; this.head = { at: (p, i) => { p[i] = this.pos.x; p[i + 1] = this.pos.y; p[i + 2] = this.pos.z; }, k: 1, a: 1, dead: false }; const s = this.sp;
    // 頭部的光團、弓形震波與三段火尾
    for (let i = 0; i < 3; i++) s.add('blast', 0, 0, 0, { size: R * (3.0 + i * 1.1), life: 60, from: 9 + i * 3, to: 9.5 + i * 3, glow: 130, alpha: 0.9, spin: 2.2 * (i - 1), hook: this.head }); this.tail = []; for (const [l, w, g, a] of [[4.5, 1.9, 120, 0.95], [8, 2.4, 80, 0.8], [13, 3.0, 40, 0.5]]) for (let q = 0; q < 2; q++) { const ax = [0, 1, 0]; this.tail.push([ax, l / w]); s.add('flame', 0, 0, 0, { size: R * w, life: 60, from: q * 31, glow: g, alpha: a, axis: ax, live: true, hook: this.head }); } return this; }
  at(u) { const k = 1 - u, d = this.far * k * (1 + 0.6 * u), a = this.az + this.sw * k, e = this.el + 0.13 * k, c = Math.cos(e) * d; return V(this.end.x + Math.sin(a) * c, this.end.y + Math.sin(e) * d, this.end.z + Math.cos(a) * c); }
  // T:這一場開始後幾秒。落地回傳 true
  update(dt, T) {
    if (!this.live) return false; this.t = T; const u = Math.min(1, this.t / this.T), P = this.at(u), { o, S, R } = this; this.dir.copy(this.at(Math.max(0, u - 0.012))).sub(this.at(Math.max(0.012, u))).normalize(); for (const x of this.tail) { x[0][0] = this.dir.x * x[1]; x[0][1] = this.dir.y * x[1]; x[0][2] = this.dir.z * x[1]; } this.uP.value.copy(o.matrixWorld); this.q.multiply(new THREE.Quaternion().setFromEuler(new THREE.Euler(dt * 1.7, dt * 2.3, dt * 0.9))); o.matrix.compose(P, this.q, V(R, R, R)); o.matrixWorld.copy(o.matrix); this.uF.value.copy(this.dir).negate(); this.uH.value = 0.75 + 0.5 * u; this.pos.copy(P); const cam = S.camera.position, dc = P.distanceTo(cam); this.head.k = Math.max(1, dc * 0.0034);
    // 拖尾:沿途撒拉長的火舌與濃煙,前後疊住接成一條;火先熄、煙留在天上
    const L = this.last.distanceTo(P); this.puff += L; const step = Math.max(3.5, Math.min(11, dc * 0.022)) * (R < 2.3 ? 1.2 : 1), D = this.dir, r = () => Math.random() - 0.5; for (let k = 0; this.puff > step && k < 22; k++) {
      this.puff -= step; const q = V().copy(P).addScaledVector(D, this.puff + R), z = R * (1.5 + 0.9 * Math.random()) + dc * 0.0055, m = 0.75 + 0.4 * Math.random(); this.sp.add('smoke', q.x + r() * R * 2, q.y + r() * R * 2, q.z + r() * R * 2, { size: z, grow: z * (2.6 + Math.random()), life: 10 + 5 * Math.random(), from: 8, to: 60, vx: r() * 4, vy: r() * 3, vz: r() * 4, color: [0.34 * m, 0.30 * m, 0.27 * m], alpha: 0.9, wind: 0.5, drag: 0.4, lift: 0.15, spin: r() * 0.4 });
      for (let e = 0; e < 2; e++) { const w = e * step * 0.5; this.sp.add('blast', q.x + D.x * w + r() * R * 0.8, q.y + D.y * w + r() * R * 0.8, q.z + D.z * w + r() * R * 0.8, { size: z * (0.55 + 0.25 * Math.random()), grow: z * (1.1 + 0.5 * Math.random()), life: 0.7 + 0.9 * Math.random(), from: 6 + 6 * Math.random(), to: 50, color: [0.24, 0.20, 0.18], glow: 78, alpha: 0.95, vx: r() * 3, vy: r() * 3, vz: r() * 3, spin: r() * 1.4 }); }
    } this.last.copy(P);
    // 越近越亮:地面的照度從月光升到壓過太陽
    const E = this.E = (1.6 + 95 * u ** 3.8) * (R / 2.5) ** 2, fl = 1 + 0.10 * Math.sin(this.t * 47) + 0.07 * Math.sin(this.t * 83), d2 = Math.max(400, P.distanceToSquared(this.end)); this.lit = [E * d2 * fl, Math.sqrt(d2), fl];
    if (u >= 1) { this.stop(); return true; } return false;
  }
  // 最亮的那顆用有影子的強光;其餘接近地面時各自照亮附近
  light() { const P = this.pos, k = this.lit[0]; return { x: P.x, y: P.y, z: P.z, r: k, g: k * 0.72, b: k * 0.42, size: 4, shadow: true }; }
  glow(L) { const P = this.pos, k = 5200 * (this.R / 2.5) ** 2 * this.lit[2]; if (this.lit[1] < 140) L.push({ x: P.x, y: P.y, z: P.z, range: 120, r: k, g: k * 0.6, b: k * 0.28, size: 3 }); }
  stop() { this.live = false; this.o.visible = false; if (this.head) this.head.dead = true; }
}
