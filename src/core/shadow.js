// 太陽(夜裡是月亮)的四層陰影。四層共用方向與深度範圍,只差涵蓋大小,放在同一張 2×2 圖集。
// 產生陰影的物件放在獨立的 casters 場景,用只寫深度的材質。
import * as THREE from 'three/webgpu';
import { texture, samplerComparison, wgslFn, vec4, positionGeometry } from 'three/tsl';
import { frame, SLOT, FT, wIGN } from './frame.js';

export class SunShadow {
  constructor(renderer, { tile = 2048 } = {}) {
    this.renderer = renderer;
    this.tile = tile;
    this.casters = new THREE.Scene();
    this.casters.matrixWorldAutoUpdate = true;
    const depth = new THREE.DepthTexture(tile * 2, tile * 2, THREE.FloatType);
    depth.compareFunction = THREE.GreaterEqualCompare;
    depth.minFilter = depth.magFilter = THREE.LinearFilter;
    this.depth = depth;
    this.rt = new THREE.RenderTarget(tile * 2, tile * 2, { depthTexture: depth, type: THREE.UnsignedByteType, format: THREE.RedFormat, generateMipmaps: false });
    this.cams = [0, 1, 2, 3].map(() => { const c = new THREE.OrthographicCamera(-1, 1, 1, -1, 0, 1); c.matrixAutoUpdate = false; c.coordinateSystem = THREE.WebGPUCoordinateSystem; c._reversedDepth = true; return c; });
    this.x = new THREE.Vector3(); this.y = new THREE.Vector3(); this.z = new THREE.Vector3();
    this.range = 700;
    this.radii = [0, 0, 0, 0];
    this.n = 0; this.dir = new THREE.Vector3(0, 1, 0); this.lp = new THREE.Vector3(1e9, 0, 0); this.lf = new THREE.Vector3(); this.todo = [0, 1, 2, 3];
    // 分層:0 房屋地形樹船,四層都投;2 人畜與中型道具,不進最遠層;3 小件,只進近兩層
    this.cams.forEach((c, i) => { if (i < 3) c.layers.enable(2); if (i < 2) c.layers.enable(3); });
    // 圖集裡只清一格
    const cm = new THREE.NodeMaterial(); cm.name = 'clearTile'; cm.vertexNode = vec4(positionGeometry.xy, 0, 1); cm.fragmentNode = vec4(0); cm.colorWrite = false; cm.depthFunc = THREE.AlwaysDepth; cm.lights = cm.fog = false; this.wipe = new THREE.QuadMesh(cm);
  }

  // camera:主鏡頭;near:畫面裡最近的東西大約多遠
  update(camera, dir, near = 1) {
    // 日光方向動得慢:每六幀才換一次方向,換的那幀四層全畫;鏡頭跳動也全畫
    const { x, y, z, tile } = this, n = this.n++, f = camera.getWorldDirection(new THREE.Vector3()); let all = n < 4 || this.lp.distanceToSquared(camera.position) > 36 || this.lf.dot(f) < 0.985; this.lp.copy(camera.position); this.lf.copy(f); if (this.dir.distanceToSquared(dir) > 1e-9 && (all || n % 6 === 0)) { this.dir.copy(dir); all = true; }
    this.todo = all ? [0, 1, 2, 3] : [0, n & 1 ? 1 : n & 2 ? 3 : 2];
    z.copy(this.dir).normalize();
    x.set(0, 1, 0).cross(z).normalize(); y.crossVectors(z, x);
    const th = Math.tan(THREE.MathUtils.degToRad(camera.getEffectiveFOV() / 2)), tw = th * camera.aspect, k = Math.hypot(th, tw);
    const far = 620, n0 = Math.max(0.3, near * 0.8);
    const s = [n0, 0, 0, 0, far];
    for (let i = 1; i < 4; i++) { const p = i / 4; s[i] = THREE.MathUtils.lerp(n0 + (far - n0) * p, (n0 + 3) * Math.pow(far / (n0 + 3), p), 0.97); }
    const c = new THREE.Vector3(), R = this.range;
    const rot = new THREE.Matrix4().makeBasis(x, y, z);
    for (const i of this.todo) {
      const a = i ? s[i] * 0.9 : 0.05, b = s[i + 1];
      // 視錐切片的外接球
      let d = (a + b) / 2 * (1 + k * k); let r;
      if (d > b) { d = b; r = b * k; } else r = Math.hypot(b - d, b * k);
      r = Math.ceil(r * 8) / 8;
      this.radii[i] = r;
      c.copy(camera.position).addScaledVector(f, d);
      const tx = 2 * r / tile;
      const cx = Math.round(c.dot(x) / tx) * tx, cy = Math.round(c.dot(y) / tx) * tx;
      const cam = this.cams[i];
      cam.position.set(0, 0, 0).addScaledVector(x, cx).addScaledVector(y, cy).addScaledVector(z, R / 2);
      cam.matrixWorld.copy(rot).setPosition(cam.position); cam.matrixWorldInverse.copy(cam.matrixWorld).invert();
      cam.left = -r; cam.right = r; cam.top = r; cam.bottom = -r; cam.near = 0; cam.far = R;
      cam.updateProjectionMatrix();
      frame.set(SLOT.CASC + i, -cx / r, -cy / r, 1 / r, tx);
    }
    frame.set(SLOT.LX, x.x, x.y, x.z, R); frame.set(SLOT.LY, y.x, y.y, y.z, 1 / (2 * tile)); frame.set(SLOT.LZ, z.x, z.y, z.z, tile);
  }

  render() {
    const { renderer: r, rt, tile } = this;
    r.setRenderTarget(rt);
    const ac = r.autoClear; r.autoClear = false;
    if (this.todo.length === 4) { r.setClearColor(0x000000, 0); rt.viewport.set(0, 0, tile * 2, tile * 2); rt.scissorTest = false; r.clear(); }
    for (const i of this.todo) {
      rt.viewport.set((i & 1) * tile, (i >> 1) * tile, tile, tile); if (this.todo.length < 4) this.wipe.render(r);
      this.casters.userData.cascade = i;
      r.render(this.casters, this.cams[i]);
    }
    rt.viewport.set(0, 0, tile * 2, tile * 2);
    r.autoClear = ac; r.setRenderTarget(null);
  }

  get nodes() { return this._n ??= { sm: texture(this.depth), sc: samplerComparison(this.depth) }; }
}

// 世界座標的受光比例。px:像素座標(取雜訊);q:0 便宜、1 柔邊隨距離變寬
export const wShadow = wgslFn(/* wgsl */`
fn qShadow(F: texture_2d<f32>, sm: texture_depth_2d, sc: sampler_comparison, wp: vec3f, n: vec3f, px: vec2f, q: f32) -> f32 {
  let ax = textureLoad(F, vec2i(17, 0), 0); let ay = textureLoad(F, vec2i(18, 0), 0); let az = textureLoad(F, vec2i(19, 0), 0);
  let fi = textureLoad(F, vec2i(2, 0), 0).w;
  let ndl = clamp(dot(n, az.xyz), 0.0, 1.0);
  let noise = qIGN(px, fi);
  let a0 = noise * 6.2831853;
  for (var i = 0; i < 4; i++) {
    let c = textureLoad(F, vec2i(13 + i, 0), 0);
    let p = wp + n * c.w * (1.1 + 2.4 * (1.0 - ndl)) + az.xyz * c.w * 1.0;
    let uv = vec2f(dot(p, ax.xyz), dot(p, ay.xyz)) * c.z + c.xy;
    let edge = max(abs(uv.x), abs(uv.y));
    let lim = select(0.985, 0.90 + 0.085 * fract(noise * 7.13), i < 3);
    if (edge > lim) { continue; }
    var z = max(0.5 + (dot(p, az.xyz)) / ax.w, 0.0002);   // 超出範圍的遠處視為受光
    let tileO = vec2f(f32(i & 1), f32(i >> 1));
    let base = (tileO + vec2f(uv.x, -uv.y) * 0.5 + 0.5) * 0.5;
    let lo = (tileO * 0.5) + ay.w * 1.5; let hi = ((tileO + 1.0) * 0.5) - ay.w * 1.5;
    let toUV = c.z * 0.25;
    if (q < 0.5) {
      return textureSampleCompareLevel(sm, sc, clamp(base, lo, hi), z);
    }
    // 找遮擋物的平均距離
    let search = 0.45 * toUV; var bs = 0.0; var bn = 0.0; let nb = select(6, 12, i == 0); let np = select(10, 18, i == 0);
    let dim = az.w * 2.0;
    for (var k = 0; k < nb; k++) {
      let r = sqrt((f32(k) + 0.5) / f32(nb)) * search; let a = a0 + f32(k) * 2.3999632;
      let u = clamp(base + r * vec2f(cos(a), sin(a)), lo, hi);
      let d = textureLoad(sm, vec2i(u * dim), 0);
      if (d > z + 0.00002) { bs += d; bn += 1.0; }
    }
    if (bn < 0.5) { return 1.0; }
    let gap = (bs / bn - z) * ax.w;
    let rad = clamp(gap * 0.014, c.w * 1.1, 0.45) * toUV;
    z += rad / toUV * min(sqrt(max(1.0 - ndl * ndl, 0.0)) / max(ndl, 0.15), 3.0) * 0.55 / ax.w;   // 柔邊越寬、面越斜,偏移越多
    var s = 0.0;
    for (var k = 0; k < np; k++) {
      let r = sqrt((f32(k) + 0.5) / f32(np)) * rad; let a = a0 + f32(k) * 2.3999632;
      s += textureSampleCompareLevel(sm, sc, clamp(base + r * vec2f(cos(a), sin(a)), lo, hi), z);
    }
    return s / f32(np);
  }
  return 1.0;
}`, [wIGN]);

export const shadowAt = (shadow, wp, n, px, q = 1) => wShadow({ F: FT, sm: shadow.nodes.sm, sc: shadow.nodes.sc, wp, n, px, q });

// 只寫深度的材質。position:世界座標節點;mask:透空(可省)
export function depthMaterial(clipNode, { side = THREE.DoubleSide, mask = null } = {}) {
  const m = new THREE.NodeMaterial();
  m.name = 'depth'; m.vertexNode = clipNode; m.side = side; m.colorWrite = false; m.fog = false; m.lights = false;
  m.fragmentNode = mask;
  return m;
}
