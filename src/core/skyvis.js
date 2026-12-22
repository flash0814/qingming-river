// 天光可見度與燈火的體積貼圖。
// 從半球上許多方向把整個世界畫成深度圖,累加出空間中每一格看得到多少天、偏哪個方向;
// 屋內、簷下、橋底、窄巷因此自然變暗,會動的人與船也吃得到。燈火另存一張,入夜後疊上。
import * as THREE from 'three/webgpu';
import { storage, instanceIndex, texture, uniform, wgslFn, uint } from 'three/tsl';
import { env, visTex, lampTex } from './shade.js';

const GX = 400, GY = 18, GZ = 250, MIN = [-320, -2, -240], SIZE = [640, 24, 400], RES = 4096;

const wAcc = wgslFn(/* wgsl */`
fn qAcc(id: u32, A: ptr<storage, array<vec4<f32>>, read_write>, dt: texture_depth_2d, x: vec4f, y: vec4f, z: vec4f, R: vec4f, first: f32) -> void {
  let g = vec3f(f32(id % ${GX}u), f32((id / ${GX}u) % ${GY}u), f32(id / ${GX * GY}u));
  let p = vec3f(${MIN.map(v => v.toFixed(1)).join(', ')}) + (g + 0.5) / vec3f(${GX}.0, ${GY}.0, ${GZ}.0) * vec3f(${SIZE.map(v => v.toFixed(1)).join(', ')});
  let uv = vec2f(dot(p, x.xyz) - x.w, dot(p, y.xyz) - y.w) * R.x; var v = 1.0;
  if (abs(uv.x) < 1.0 && abs(uv.y) < 1.0) { let d = textureLoad(dt, vec2i(vec2f(uv.x * 0.5 + 0.5, 0.5 - uv.y * 0.5) * ${RES}.0), 0); v = step(d, 0.5 + dot(p, z.xyz) * R.y + R.z); }
  let a = select((*A)[id], vec4f(0.0), first > 0.5); (*A)[id] = a + vec4f(z.xyz, 1.0) * v;
}`);

export async function bakeSkyVisibility(S, { dirs = 72 } = {}) {
  const { renderer, casters, ground } = S, t0 = performance.now(), n = GX * GY * GZ, buf = new THREE.StorageBufferAttribute(new Float32Array(n * 4), 4), depth = new THREE.DepthTexture(RES, RES, THREE.FloatType);
  const rt = new THREE.RenderTarget(RES, RES, { depthTexture: depth, type: THREE.UnsignedByteType, format: THREE.RedFormat, generateMipmaps: false }), cam = new THREE.OrthographicCamera(-1, 1, 1, -1, 0, 1); cam.matrixAutoUpdate = false; cam.coordinateSystem = THREE.WebGPUCoordinateSystem; cam._reversedDepth = true;
  const U = { x: uniform(new THREE.Vector4()), y: uniform(new THREE.Vector4()), z: uniform(new THREE.Vector4()), R: uniform(new THREE.Vector4()), first: uniform(1) }, k = wAcc({ id: instanceIndex, A: storage(buf, 'vec4', n), dt: texture(depth), x: U.x, y: U.y, z: U.z, R: U.R, first: U.first }).compute(n);
  const r = 330, range = 900, X = new THREE.Vector3(), Y = new THREE.Vector3(), Z = new THREE.Vector3(), M = new THREE.Matrix4(); S.instancer.bake(true); let used = 0; const ac = renderer.autoClear; renderer.autoClear = true; renderer.setClearColor(0, 0);
  for (let i = 0; i < dirs; i++) {
    const h = (i + 0.5) / dirs, ph = i * 2.399963, st = Math.sqrt(1 - h * h); Z.set(st * Math.cos(ph), h, st * Math.sin(ph)); X.set(0, 1, 0).cross(Z).normalize(); Y.crossVectors(Z, X); const cx = X.dot({ x: 0, y: 0, z: -40 }), cy = Y.dot({ x: 0, y: 0, z: -40 });
    cam.matrixWorld.makeBasis(X, Y, Z).setPosition(new THREE.Vector3().addScaledVector(X, cx).addScaledVector(Y, cy).addScaledVector(Z, range / 2)); cam.matrixWorldInverse.copy(cam.matrixWorld).invert(); cam.left = -r; cam.right = r; cam.top = r; cam.bottom = -r; cam.near = 0; cam.far = range; cam.updateProjectionMatrix();
    cam.layers.enable(2); cam.layers.enable(3); renderer.setRenderTarget(rt); renderer.render(casters, cam); U.x.value.set(X.x, X.y, X.z, cx); U.y.value.set(Y.x, Y.y, Y.z, cy); U.z.value.set(Z.x, Z.y, Z.z, 0); U.R.value.set(1 / r, 1 / range, 0.35 / range, 0); U.first.value = i ? 0 : 1; renderer.compute(k); used++;
  }
  renderer.setRenderTarget(null); renderer.autoClear = ac; S.instancer.bake(false);
  const A = new Float32Array(await renderer.getArrayBufferAsync(buf)), V = new Uint8Array(n * 4), at = (x, y, z) => (z * GY + y) * GX + x;
  for (let z = 0; z < GZ; z++) for (let x = 0; x < GX; x++) {
    const wx = MIN[0] + (x + 0.5) / GX * SIZE[0], wz = MIN[2] + (z + 0.5) / GZ * SIZE[2], gy = Math.max(0, ground.y(wx, wz)); let y0 = Math.ceil((gy + 0.2 - MIN[1]) / SIZE[1] * GY - 0.5); y0 = Math.max(0, Math.min(GY - 1, y0));
    for (let y = 0; y < GY; y++) { const s = at(x, Math.max(y, y0), z) * 4, o = at(x, y, z) * 4, w = A[s + 3]; const q = w > 0 ? 1 / w : 0; V[o] = 127.5 + 127.5 * A[s] * q; V[o + 1] = 127.5 + 127.5 * A[s + 1] * q; V[o + 2] = 127.5 + 127.5 * A[s + 2] * q; V[o + 3] = 255 * Math.min(1, w / used); }
  }
  const t = new THREE.Data3DTexture(V, GX, GY, GZ); t.format = THREE.RGBAFormat; t.type = THREE.UnsignedByteType; t.minFilter = t.magFilter = THREE.LinearFilter; t.wrapS = t.wrapT = t.wrapR = THREE.ClampToEdgeWrapping; t.unpackAlignment = 1; t.needsUpdate = true; visTex.value = t; env.visMin.value.set(...MIN); env.visSize.value.set(...SIZE); env.visOn.value = 1;
  bakeLamps(S, A, used); depth.dispose(); rt.dispose(); return performance.now() - t0;
}

// 燈火:每盞燈把照度寫進周圍的格子,屋裡的燈(附近看不到天)溢出得少
function bakeLamps(S, A, used) {
  const L = new Float32Array(GX * GY * GZ * 3), c = [1.0, 0.52, 0.20], R = 8.5; for (const [p, k] of S.town.lights) {
    const gx = (p.x - MIN[0]) / SIZE[0] * GX, gy = (p.y - MIN[1]) / SIZE[1] * GY, gz = (p.z - MIN[2]) / SIZE[2] * GZ, rx = R / SIZE[0] * GX, ry = R / SIZE[1] * GY, rz = R / SIZE[2] * GZ, q0 = ((Math.min(GZ - 1, Math.max(0, gz | 0)) * GY + Math.min(GY - 1, Math.max(0, gy | 0))) * GX + Math.min(GX - 1, Math.max(0, gx | 0))) * 4, inside = 1 - Math.min(1, A[q0 + 3] / used * 1.6);
    for (let z = Math.max(0, gz - rz | 0); z < Math.min(GZ, gz + rz + 1); z++) for (let y = Math.max(0, gy - ry | 0); y < Math.min(GY, gy + ry + 1); y++) for (let x = Math.max(0, gx - rx | 0); x < Math.min(GX, gx + rx + 1); x++) { const dx = (x + 0.5 - gx) / GX * SIZE[0], dy = (y + 0.5 - gy) / GY * SIZE[1], dz = (z + 0.5 - gz) / GZ * SIZE[2], d2 = dx * dx + dy * dy + dz * dz; if (d2 > R * R) continue; const w = Math.pow(1 - d2 / (R * R), 2) / (0.9 + d2), o = ((z * GY + y) * GX + x), open = A[o * 4 + 3] / used, e = k * w * (1 - inside * 0.75 * Math.min(1, open * 1.5)); for (let i = 0; i < 3; i++) L[o * 3 + i] += e * c[i]; }
  }
  const H = new Uint16Array(GX * GY * GZ * 4), f = THREE.DataUtils.toHalfFloat; for (let i = 0; i < GX * GY * GZ; i++) { if (L[i * 3] > 0) { H[i * 4] = f(L[i * 3]); H[i * 4 + 1] = f(L[i * 3 + 1]); H[i * 4 + 2] = f(L[i * 3 + 2]); } }
  const t = new THREE.Data3DTexture(H, GX, GY, GZ); t.format = THREE.RGBAFormat; t.type = THREE.HalfFloatType; t.minFilter = t.magFilter = THREE.LinearFilter; t.unpackAlignment = 1; t.needsUpdate = true; lampTex.value = t;
}
