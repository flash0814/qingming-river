// 飛鳥。遠的(鴿群、鴉群、雁陣)整群在 GPU 上算;近的(掠水的燕、停屋脊的鴿與雀、枝頭的喜鵲)見 animals_birds.js,落腳處在這裡給。
import * as THREE from 'three/webgpu';
import { attribute, varying, float, wgslFn, positionGeometry } from 'three/tsl';
import { uTime, uCamPos } from '../core/frame.js';
import { lit, clipOf } from '../core/shade.js';
import { rng } from '../world/layout.js';

// 一隻鳥:身體、尾、兩片各兩節的翅。x 橫向、z 朝前。翼展 1
function birdGeo() {
  const P = [], N = [], C = [], I = [], tri = (a, b, c, k) => { const o = P.length / 3, n = new THREE.Vector3().crossVectors(new THREE.Vector3().fromArray(b).sub(new THREE.Vector3().fromArray(a)), new THREE.Vector3().fromArray(c).sub(new THREE.Vector3().fromArray(a))).normalize(); for (const v of [a, b, c]) { P.push(...v); N.push(n.x, n.y, n.z); C.push(k); } I.push(o, o + 1, o + 2); };
  const ring = (z, r, y = 0) => [0, 1, 2, 3, 4].map(i => [Math.cos(i / 5 * 6.283) * r, y + Math.sin(i / 5 * 6.283) * r * 0.9, z]), R = [ring(0.24, 0.008, 0.02), ring(0.17, 0.032, 0.015), ring(0.06, 0.050), ring(-0.10, 0.036), ring(-0.20, 0.010)]; for (let j = 0; j < 4; j++) for (let i = 0; i < 5; i++) { const a = R[j][i], b = R[j][(i + 1) % 5], c = R[j + 1][i], d = R[j + 1][(i + 1) % 5]; tri(a, c, b, 0); tri(b, c, d, 0); }
  tri([-0.02, 0.005, -0.16], [0.055, 0.005, -0.34], [-0.055, 0.005, -0.34], 0); for (const s of [-1, 1]) { const q = (a, b, c, d, k) => { tri(a, b, c, k); tri(a, c, d, k); }; q([0.03 * s, 0.02, 0.12], [0.03 * s, 0.01, -0.08], [0.24 * s, 0.02, -0.06], [0.24 * s, 0.035, 0.13], s); q([0.24 * s, 0.035, 0.13], [0.24 * s, 0.02, -0.06], [0.50 * s, 0.02, -0.02], [0.44 * s, 0.03, 0.08], s); }
  const g = new THREE.InstancedBufferGeometry(); g.setAttribute('position', new THREE.Float32BufferAttribute(P, 3)); g.setAttribute('normal', new THREE.Float32BufferAttribute(N, 3)); g.setAttribute('wing', new THREE.Float32BufferAttribute(C, 1)); g.setIndex(I); return g;
}
// F0:群心 xyz、繞行半徑;F1:高度起伏、公尺/秒、翼展、拍翅頻率;F2:個體偏移 xyz、相位;F3:顏色、種類(0 盤旋 1 直線掠過)
const wBird = wgslFn(/* wgsl */`
fn qBird(p: vec3f, wing: f32, A: vec4f, B: vec4f, D: vec4f, K: vec4f, t: f32, mode: f32, cam: vec3f) -> mat3x3f {
  let sp = B.y / max(A.w, 1.0); let u = t * sp + D.w * 0.09; var c = vec3f(0.0); var h = vec3f(0.0);
  if (K.w < 0.5) { let e = 0.62 + 0.38 * sin(t * 0.021 + A.x); c = A.xyz + vec3f(cos(u) * A.w, sin(u * 2.3 + A.z) * B.x, sin(u) * A.w * e); let v = u + 0.02; h = A.xyz + vec3f(cos(v) * A.w, sin(v * 2.3 + A.z) * B.x, sin(v) * A.w * e) - c; }
  else { let L = 520.0; let s = fract(t * B.y / L + A.w * 0.37) * L - L * 0.5; let d = normalize(vec3f(B.x, 0.0, 1.0)); c = A.xyz + d * s; h = d; }
  let f = normalize(h); let r = normalize(cross(vec3f(0.0, 1.0, 0.0), f)); let wob = vec3f(sin(t * 0.9 + D.w * 7.0), sin(t * 1.3 + D.w * 11.0) * 0.6, cos(t * 0.8 + D.w * 5.0)) * 0.6 * step(K.w, 0.5);
  c += r * (D.x + wob.x) + vec3f(0.0, D.y + wob.y, 0.0) + f * (D.z + wob.z);
  let ph = t * B.w * 6.2831 + D.w * 40.0; let gl = smoothstep(0.35, 0.75, sin(t * 0.55 + D.w * 13.0) * 0.5 + 0.5) * step(K.w, 0.5); let a = mix(0.75 * sin(ph) + 0.12, 0.16, gl) ; let ax = abs(p.x);
  var q = p; if (abs(wing) > 0.5) { let i = min(ax, 0.24); let o = max(ax - 0.24, 0.0); let a2 = a * 1.0 + mix(0.55 * sin(ph - 0.9), -0.05, gl); q = vec3f(sign(p.x) * (cos(a) * i + cos(a2) * o), p.y + sin(a) * i + sin(a2) * o, p.z - 0.10 * o); } q.y += -0.03 * sin(ph) * (1.0 - gl);
  let bank = clamp(-0.5 * step(K.w, 0.5) * B.y / 9.0, -0.6, 0.0); let up = normalize(vec3f(0.0, 1.0, 0.0) + r * bank); let rr = normalize(cross(up, f));
  let n = select(vec3f(0.0, 1.0, 0.0), normalize(vec3f(-sign(p.x) * sin(a), cos(a), 0.0)), abs(wing) > 0.5);
  let near = smoothstep(30.0, 60.0, distance(c, cam) / B.z);   // 這裡的鳥做得簡單,只給遠看;飛近鏡頭就收掉
  return mat3x3f(c + (rr * q.x + up * q.y + f * q.z) * B.z * near, rr * n.x + up * n.y + f * n.z, vec3f(0.0));
}`);

export class Birds {
  constructor(S) {
    const r = rng(33), A = [], B = [], D = [], K = [], flock = (n, c, R, amp, v, span, flap, spread, col, mode = 0) => { for (let i = 0; i < n; i++) { const a = r() * 6.28, d = Math.sqrt(r()); A.push(...c, R * (mode ? 1 : 0.9 + r() * 0.2)); B.push(amp, v, span * (0.92 + r() * 0.16), flap * (0.9 + r() * 0.2)); if (mode === 2) { const k = Math.ceil(i / 2), s = i % 2 ? 1 : -1; D.push(s * k * 1.25 + r() * 0.3, -k * 0.1, -k * 1.35 + r() * 0.3, r()); } else D.push(Math.cos(a) * d * spread, (r() - 0.5) * spread * 0.6, Math.sin(a) * d * spread, r()); K.push(...col, mode ? 1 : 0); } };
    flock(26, [-10, 24, 4], 46, 4, 9.5, 0.62, 4.6, 6.5, [0.23, 0.24, 0.26]);   // 鴿
    flock(22, [190, 21, -10], 52, 4, 6.5, 0.95, 2.6, 13, [0.022, 0.022, 0.026]);   // 鴉
    flock(15, [40, 122, -40], 1, 0.35, 11, 1.5, 2.2, 0, [0.20, 0.17, 0.14], 2); flock(11, [-90, 138, 20], 2.1, -0.5, 10.5, 1.5, 2.2, 0, [0.20, 0.17, 0.14], 2);   // 雁
    const g = birdGeo(), n = A.length / 4; for (const [k, a] of [['bA', A], ['bB', B], ['bD', D], ['bK', K]]) g.setAttribute(k, new THREE.InstancedBufferAttribute(new Float32Array(a), 4)); g.instanceCount = n;
    const at = k => attribute(k, 'vec4'), W = attribute('wing', 'float'), call = t => wBird({ p: positionGeometry, wing: W, A: at('bA'), B: at('bB'), D: at('bD'), K: at('bK'), t, mode: float(0), cam: uCamPos }), M = call(uTime).toVar(), Q = call(uTime.sub(1 / 60)), wp = M.element(0), m = new THREE.NodeMaterial(); m.name = 'birds'; m.lights = m.fog = false; m.side = THREE.DoubleSide; m.vertexNode = clipOf(wp);
    m.fragmentNode = lit({ wp, burn: false, prev: Q.element(0), albedo: varying(at('bK').xyz), normal: varying(M.element(1)), rough: float(0.8), trans: float(0.25), flip: true }); const o = (this.o = new THREE.Mesh(g, m)); o.frustumCulled = false; o.matrixAutoUpdate = false; S.scene.add(o);
  }
  update(hour) { this.o.visible = hour > 5.2 && hour < 19.2; }
}

// 近處會停會飛的鳥。落腳點取自屋脊與樹枝
export async function roosting(S) {
  const { Birds: Near } = await import('./animals_birds.js'), r = rng(5), mid = L => L[L.length >> 1], along = (x, z, n, rad = 26) => { const L = S.town.ridges.filter(q => Math.hypot(mid(q).x - x, mid(q).z - z) < rad).sort((a, b) => Math.hypot(mid(a).x - x, mid(a).z - z) - Math.hypot(mid(b).x - x, mid(b).z - z)).slice(0, 4), out = []; if (!L.length) return null; for (let i = 0; i < n; i++) { const q = L[i % L.length], t = ((Math.floor(i / L.length) + 0.2 + 0.6 * r()) / Math.ceil(n / L.length)) * (q.length - 1), k = Math.min(q.length - 2, Math.floor(t)), a = q[k], b = q[k + 1], p = a.clone().lerp(b, t - k); out.push([p.x, p.y, p.z, Math.atan2(b.x - a.x, b.z - a.z) + (r() < 0.5 ? 1 : -1) * Math.PI / 2]); } return out; };
  const flocks = [['pigeon', 20, [-36, 18, 24], 24, 5, -44, 19, 28], ['pigeon', 14, [-196, 20, 14], 22, 4, -195, 3, 20], ['sparrow', 20, [45, 9, -25], 10, 2, 45, -31, 28], ['sparrow', 18, [-80, 9, 22], 10, 2, -84, 16, 26], ['sparrow', 14, [178, 8, -2], 10, 2, 180, -9, 20]].map(([kind, n, center, radius, height, x, z, m]) => ({ kind, n, center, radius, height, roost: along(x, z, m) })).filter(f => f.roost && f.roost.length > f.n);
  const near = (x, z, d, n) => (S.plants?.perch ?? []).filter(p => Math.hypot(p[0] - x, p[2] - z) < d).sort((a, b) => b[1] - a[1]).slice(0, n * 5).filter((_, i) => i % 5 === 0), perches = [[134, 8, 16, 2], [-92, 20, 14, 2], [86, -4, 18, 1], [16, 26, 14, 1], [196, 2, 18, 2], [-230, 13, 12, 1]].flatMap(([x, z, d, n]) => near(x, z, d, n)).map(p => ({ x: p[0], y: p[1], z: p[2], kind: 'magpie' }));
  const B = new Near(S, { swallows: 16, kites: 2, flocks, perches: [...perches, ...(along(8, 33, 6) ?? []).map(p => ({ x: p[0], y: p[1], z: p[2], yaw: p[3], kind: 'sparrow' }))] }); B.onEvent = (name, x, y, z) => S.sound?.hit('wings', x, y, z, name === 'flock' ? 1.6 : 0.6); return B;
}
