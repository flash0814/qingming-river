// 大型粒子:火球、濃煙、塵浪、火舌、水柱。貼的是流體模擬算好的序列圖集(六向打光),由太陽、天光與附近的火光即時打亮。
// 數量不多(一兩千顆,五顆一起砸時四千多),在 CPU 上算運動並由遠到近排序,畫在合成之後的透明層。
import * as THREE from 'three/webgpu';
import { attribute, varying, texture, sampler, uniform, vec2, vec3, vec4, float, wgslFn, positionGeometry, cameraViewMatrix, cameraProjectionMatrix, screenCoordinate } from 'three/tsl';
import { FT, uCamPos } from '../core/frame.js';
import { env, wIrr } from '../core/shade.js';
import { shadowAt } from '../core/shadow.js';
import { K, fx, wFire } from './state.js';

const { sin, cos, min, max, exp, sqrt, abs, PI } = Math, CAP = 5200, TAU = PI * 2;
export const KIND = { blast: 0, smoke: 1, dust: 2, flame: 3, spray: 4 };
// 每種:貼圖層(打光 a、打光 b)、立著還是正對鏡頭、原點在格子裡的高度
const LAY = { blast: [0, 1], smoke: [2, 3], dust: [4, 5], flame: [8, 8], spray: [6, 7] };

// ───── 圖集 ─────
// 三張 jpg(右左上、下背正、不透明與自發光)併成兩層 RGBA:[右 左 上 不透明][下 背 正 自發光]
async function atlas(base, size, onStep) {
  const D = 9, data = new Uint8Array(size * size * 4 * D), t = new THREE.DataArrayTexture(data, size, size, D); t.format = THREE.RGBAFormat; t.type = THREE.UnsignedByteType; t.minFilter = THREE.LinearMipmapLinearFilter; t.magFilter = THREE.LinearFilter; t.generateMipmaps = true; t.anisotropy = 2; let info = {}; try { info = await (await fetch(base + 'fx.json')).json(); } catch {}
  const px = async f => { const b = await createImageBitmap(await (await fetch(base + f)).blob(), { colorSpaceConversion: 'none', premultiplyAlpha: 'none', resizeWidth: size, resizeHeight: size, resizeQuality: 'high' }), c = new OffscreenCanvas(size, size), g = c.getContext('2d', { willReadFrequently: true }); g.drawImage(b, 0, 0); b.close(); return g.getImageData(0, 0, size, size).data; };
  const n = size * size, rest = () => new Promise(r => setTimeout(r, 0));
  for (const k in LAY) {
    const [la, lb] = LAY[k], A = data.subarray(la * n * 4, (la + 1) * n * 4), B = data.subarray(lb * n * 4, (lb + 1) * n * 4); await rest();
    const file = q => info[k]?.files?.find(f => f.includes(`_${q}.`)) ?? `${k}_${q}.jpg`; try { const C = await px(file('c')); await rest(); if (k === 'flame') { for (let i = 0; i < n * 4; i += 4) { A[i] = A[i + 1] = A[i + 2] = C[i + 1]; A[i + 3] = C[i]; } } else { const a = await px(file('a')); await rest(); const b = await px(file('b')); await rest(); for (let i = 0; i < n * 4; i += 4) { A[i] = a[i]; A[i + 1] = a[i + 1]; A[i + 2] = a[i + 2]; A[i + 3] = C[i]; B[i] = b[i]; B[i + 1] = b[i + 1]; B[i + 2] = b[i + 2]; B[i + 3] = C[i + 1]; } if (k === 'spray') white(A, B, a, C, size); } }
    catch (e) { console.log('圖集暫缺', k); stand(k, A, B, size); }
    onStep?.();
  }
  t.needsUpdate = true; return { tex: t, info };
}
// 水柱:模擬只算到逆光的亮,順光看會是黑的;補上白水的漫射,夾一縷縷往上竄的明暗
function white(A, B, a, C, size) {
  const W = 256, T = new Float32Array(W * W), h = (x, y) => { const s = sin(x * 127.1 + y * 311.7) * 43758.5; return s - Math.floor(s); }, N = (x, y, m) => { const i = Math.floor(x), j = Math.floor(y), u = x - i, v = y - j, p = u * u * (3 - 2 * u), q = v * v * (3 - 2 * v), g = (e, f) => h((i + e) % m, (j + f) % 8 + m); return (g(0, 0) * (1 - p) + g(1, 0) * p) * (1 - q) + (g(0, 1) * (1 - p) + g(1, 1) * p) * q; }; for (let y = 0; y < W; y++) for (let x = 0; x < W; x++) T[y * W + x] = 0.55 + 0.42 * N(x / W * 14, y / W * 8, 14) + 0.34 * N(x / W * 37, y / W * 8, 37);
  const c = size / 8; for (let y = 0; y < size; y++) { const q = y / c | 0, ty = ((y % c) / c * W | 0); for (let x = 0; x < size; x++) { const i = (y * size + x) * 4, v = C[i]; if (!v) continue; const f = q * 8 + (x / c | 0), k = T[((ty + f * 11) & 255) * W + ((x % c) / c * W | 0)]; A[i] = min(255, (30 + 0.22 * v) * k + a[i] * 2); A[i + 1] = min(255, (30 + 0.22 * v) * k + a[i + 1] * 2); A[i + 2] = (46 + 0.27 * v) * k; B[i] = (20 + 0.12 * v) * k; B[i + 2] = (34 + 0.24 * v) * k; } }
}
// 圖集還沒好時頂著用的雜訊團
function stand(k, A, B, size) {
  const c = size / 8, h = (x, y, z) => { const s = sin(x * 127.1 + y * 311.7 + z * 74.7) * 43758.5; return s - Math.floor(s); }, N = (x, y, z) => { const i = Math.floor(x), j = Math.floor(y), l = Math.floor(z), f = x - i, g = y - j, w = z - l, u = f * f * (3 - 2 * f), v = g * g * (3 - 2 * g), m = (a, b, t) => a + (b - a) * t; return m(m(m(h(i, j, l), h(i + 1, j, l), u), m(h(i, j + 1, l), h(i + 1, j + 1, l), u), v), m(m(h(i, j, l + 1), h(i + 1, j, l + 1), u), m(h(i, j + 1, l + 1), h(i + 1, j + 1, l + 1), u), v), w); };
  for (let q = 0; q < 64; q++) { const T = q / 63, ox = (q & 7) * c, oy = (q >> 3) * c; for (let y = 0; y < c; y += 2) for (let x = 0; x < c; x += 2) {
    const u = (x + 1) / c * 2 - 1, v = 1 - (y + 1) / c * 2, up = k === 'flame' || k === 'dust' || k === 'spray', n = N(u * 3 + 5, v * 3 - T * (up ? 9 : 2) + 5, T * 5) * 0.6 + N(u * 7, v * 7 - T * (up ? 18 : 4), T * 9 + 3) * 0.4, r = up ? sqrt(u * u * (k === 'flame' ? 3.5 - v : 1.2) + ((v + 1) / 2) ** 2 * (k === 'flame' ? 0.8 : 1 / max(0.15, T * 1.2) ** 2 * 0.6)) : sqrt(u * u + v * v) / (0.35 + 0.6 * T ** 0.4), a = max(0, min(1, (1 - r + (n - 0.5) * 1.3) * 2.2)) * (k === 'flame' ? 0.5 : 1 - max(0, T - 0.65) / 0.35), e = k === 'flame' ? a * 1.7 : k === 'blast' ? max(0, a * (1.15 - T * 1.7) + (n - 0.5) * 0.6) : 0, l = [0.45 + 0.4 * u, 0.45 - 0.4 * u, 0.5 + 0.4 * v, 0.35 - 0.3 * v, 0.35, 0.6].map(z => max(0, min(1, z * (0.6 + 0.8 * n))) * 255);
    for (let b = 0; b < 2; b++) for (let d = 0; d < 2; d++) { const i = ((oy + y + b) * size + ox + x + d) * 4; if (k === 'flame') { A[i] = A[i + 1] = A[i + 2] = min(255, e * 255); A[i + 3] = a * 255; } else { A[i] = l[0]; A[i + 1] = l[1]; A[i + 2] = l[2]; A[i + 3] = a * 255; B[i] = l[3]; B[i + 1] = l[4]; B[i + 2] = l[5]; B[i + 3] = min(255, e * 255); } } } }
}

// ───── 著色 ─────
// 透明的東西查自己前面隔了多少塵、煙與火:[前面那些的光, 穿透率],d 離鏡頭多遠。四層之間:平常照距離平均;有蕈狀雲時照指數走(火球是不透明的,一進去就該看不見裡面的東西)
export const wVeil = wgslFn(/* wgsl */`
fn qVeil(F: texture_2d<f32>, t0: texture_2d<f32>, t1: texture_2d<f32>, t2: texture_2d<f32>, t3: texture_2d<f32>, s: sampler, uv: vec2f, d: f32, Z: vec4f) -> vec4f {
  let e = vec4f(0.0, 0.0, 0.0, 1.0); let on = textureLoad(F, vec2i(${K.RINGN}, 0), 0); if (on.x + on.y < 0.5) { return e; } var a = textureSampleLevel(t0, s, uv, 0.0); if (d < Z.x) { return mix(e, a, smoothstep(Z.x * 0.3, Z.x, d)); }
  var b = textureSampleLevel(t1, s, uv, 0.0); var f = (d - Z.x) / (Z.y - Z.x); if (d >= Z.y) { a = b; b = textureSampleLevel(t2, s, uv, 0.0); f = (d - Z.y) / (Z.z - Z.y); if (d >= Z.z) { a = b; b = textureSampleLevel(t3, s, uv, 0.0); f = clamp((d - Z.z) / max(45.0, (Z.z - Z.y) * 1.5), 0.0, 1.0); } }
  if (on.z < 0.5) { return mix(a, b, f); } let r = clamp(b.a / max(a.a, 1e-4), 1e-3, 1.0); let t = pow(r, f); return vec4f(mix(a.rgb, b.rgb, select(f, (1.0 - t) / (1.0 - r), r < 0.98)), a.a * t);
}`);
const wSprV = wgslFn(/* wgsl */`
fn qSprV(F: texture_2d<f32>, q: vec2f, A: vec4f, B: vec4f, D: vec4f, cam: vec3f, vr: vec3f, vu: vec3f, G: vec4f) -> mat4x4f {
  // D.xyz 有方向時沿著它拉長(火尾),否則立著(D.w = 1)或正對鏡頭(D.w = 0)
  let toC = normalize(cam - A.xyz); var r = vr; var u = vu; let c = cos(B.x); let s = sin(B.x); var p = q; var ax = 1.0;
  if (dot(D.xyz, D.xyz) > 0.01) { u = normalize(D.xyz); r = normalize(cross(u, toC)); ax = length(D.xyz); p.y += 0.8; } else if (D.w > 0.5) { u = normalize(vec3f(0.0, 1.0, 0.0) + r * s * 0.35); r = normalize(cross(u, toC)); p.y += 0.94; } else { let r2 = r * c + u * s; u = u * c - r * s; r = r2; }
  let f = normalize(cross(r, u)); let P = A.xyz + (r * p.x * G.x + u * p.y * ax) * A.w;
  let L = textureLoad(F, vec2i(0, 0), 0).xyz; let l = vec3f(dot(L, r) * G.x, dot(L, u), dot(L, f));
  // 附近的火光:合成一個方向與顏色
  let C = A.xyz + u * p.y * A.w * 0.5; let H = textureLoad(F, vec2i(${K.HEAD}, 0), 0); var col = vec3f(0.0); var dir = vec3f(0.0); let n = i32(H.x);
  for (var i = 0; i < n; i++) { let a = textureLoad(F, vec2i(${K.LIGHT} + i * 2, 0), 0); let b = textureLoad(F, vec2i(${K.LIGHT + 1} + i * 2, 0), 0); let d = a.xyz - C; let r2 = dot(d, d); let w = max(1.0 - r2 / (a.w * a.w), 0.0); let e = b.rgb * (w * w / (r2 + b.w + A.w * A.w * 0.35)); col += e; dir += normalize(d + vec3f(1e-3)) * (e.r + e.g); }
  if (H.z > 0.5) { let a = textureLoad(F, vec2i(${K.BOLT}, 0), 0); let b = textureLoad(F, vec2i(${K.BOLT + 1}, 0), 0); let d = a.xyz - C; let r2 = dot(d, d); let e = b.rgb / (r2 + a.w + A.w * A.w * 0.5); col += e; dir += normalize(d + vec3f(1e-3)) * (e.r + e.g); }
  let m = max(length(dir), 1e-5); let dl = dir / m;
  return mat4x4f(vec4f(P, 0.0), vec4f(l, 0.0), vec4f(dot(dl, r) * G.x, dot(dl, u), dot(dl, f), 0.0), vec4f(col, 0.0));
}`);
const wSix = wgslFn(/* wgsl */`fn qSix(l: vec3f, a: vec3f, b: vec3f) -> f32 { let w = l * l; return w.x * select(a.y, a.x, l.x > 0.0) + w.y * select(b.x, a.z, l.y > 0.0) + w.z * select(b.y, b.z, l.z > 0.0); }`);
const wSprF = wgslFn(/* wgsl */`
fn qSprF(F: texture_2d<f32>, t: texture_2d_array<f32>, s: sampler, dt: texture_depth_2d, uv: vec2f, B: vec4f, C: vec4f, E: vec4f, l: vec3f, fl: vec3f, fc: vec3f, P: vec3f, cam: vec3f, inv: mat4x4f, px: vec2f, sh: f32, up: vec3f, dn: vec3f, sd: vec3f, g0: texture_2d<f32>, g1: texture_2d<f32>, g2: texture_2d<f32>, g3: texture_2d<f32>, gs: sampler, Z: vec4f) -> vec4f {
  let fr = clamp(B.y, 0.0, 62.999); let i0 = floor(fr); let k = fr - i0; let i1 = i0 + 1.0; let g = clamp(uv, vec2f(0.012), vec2f(0.988));
  let u0 = (vec2f(i0 % 8.0, floor(i0 / 8.0)) + g) / 8.0; let u1 = (vec2f(i1 % 8.0, floor(i1 / 8.0)) + g) / 8.0; let dx = dpdx(uv) / 8.0; let dy = dpdy(uv) / 8.0; let la = i32(E.x + 0.5); let lb = i32(E.y + 0.5);
  let a = mix(textureSampleGrad(t, s, u0, la, dx, dy), textureSampleGrad(t, s, u1, la, dx, dy), k); var al = a.a; var em = 0.0; var lit = vec3f(0.0); if (al < 0.006) { discard; }   // 空白的角落不必往下算
  // 貼近地面、牆面、鏡頭處淡掉;大團的煙塵當成有厚度,站在裡面的人會半隱半現
  let dim = vec2f(textureDimensions(dt)); let z = textureLoad(dt, vec2i(px), 0); let d = distance(P, cam); var soft = 1.0;
  if (z > 0.0) { let n = vec2f(px.x / dim.x * 2.0 - 1.0, 1.0 - px.y / dim.y * 2.0); let h = inv * vec4f(n, z, 1.0); soft = clamp((distance(h.xyz / h.w, cam) - d) / E.z + select(0.42 * smoothstep(0.5, 3.0, E.z), 0.0, la == lb || la == 6), 0.0, 1.0); } soft *= smoothstep(E.w * 0.10, E.w * 0.55 + 0.4, d);
  if (la == lb) { em = a.r; lit = vec3f(0.06) * up; }
  else {
    let b = mix(textureSampleGrad(t, s, u0, lb, dx, dy), textureSampleGrad(t, s, u1, lb, dx, dy), k); em = b.a; let S = textureLoad(F, vec2i(1, 0), 0).rgb;
    let av = (a.r + a.g + b.g + b.b) * 0.25; lit = C.rgb * 0.3183 * (S * sh * qSix(l, a.rgb, b.rgb) * 2.1 + (up * a.b * 0.55 + dn * b.r * 0.35 + sd * av * 0.55) + fc * qSix(fl, a.rgb, b.rgb) * 1.1);
  }
  em *= smoothstep(0.02, 0.32, al);   // 圖集把自發光往外擴了一圈,免得縮小時有黑邊;這裡照不透明度收回來
  al = clamp(al * B.w, 0.0, 1.0) * soft; let gd = qVeil(F, g0, g1, g2, g3, gs, px / dim, d, Z); return vec4f((lit * al + qFire(clamp(em, 0.0, 1.0)) * C.w * B.w * soft) * gd.a + gd.rgb * al, al);
}`, [wSix, wFire, wVeil]);

export const surgeArgs = short => { const t = fx.surge.tex.map(x => texture(x)), k = short ? 't' : 'g'; return { [k + 0]: t[0], [k + 1]: t[1], [k + 2]: t[2], [k + 3]: t[3], [short ? 's' : 'gs']: sampler(fx.surge.tex[0]), Z: fx.surge.Z }; };   // 查塵牆要的貼圖

export class Sprites {
  constructor(S) {
    this.S = S; this.n = 0; const F = k => new Float32Array(CAP * k); this.p = F(3); this.v = F(3); this.s = F(4); this.t = F(4); this.c = F(4); this.o = F(4); this.d = F(4); this.k = new Uint8Array(CAP); this.gen = new Uint8Array(CAP); this.now = 0; this.wash = null; this.hook = new Array(CAP); this.ax = new Array(CAP);
    // s:[起始大小, 結束大小, 轉角, 轉速]  t:[已過, 壽命, 起格, 迄格]  c:[顏色, 自發光]  o:[不透明, 阻力, 浮力, 受風]  d:[拉長方向, 立著]
    const g = this.g = new THREE.InstancedBufferGeometry(); g.setAttribute('position', new THREE.Float32BufferAttribute([-1, -1, 0, 1, -1, 0, 1, 1, 0, -1, 1, 0], 3)); g.setIndex([0, 1, 2, 0, 2, 3]); this.at = {}; for (const [k, w] of [['A', 4], ['B', 4], ['C', 4], ['D', 4], ['E', 4], ['G', 4]]) { const a = this.at[k] = new THREE.InstancedBufferAttribute(F(w), w); a.setUsage(THREE.DynamicDrawUsage); g.setAttribute('i' + k, a); } g.instanceCount = 0;
    this.key = new Float32Array(CAP); this.ord = Array.from({ length: CAP }, (_, i) => i); this.wind = [0.9, -0.5];
  }
  // 圖集載好之後才建材質
  async load(base = './assets/doom/fx/') {
    const S = this.S, size = /Mobi|Android/i.test(navigator.userAgent) ? 1024 : 2048, { tex, info } = await atlas(base, size); this.info = info; const at = k => attribute('i' + k, 'vec4'), A = at('A'), B = at('B'), C = at('C'), D = at('D'), E = at('E'), G = at('G'), U = S.pipe.u, q = positionGeometry.xy;
    const V = wSprV({ F: FT, q, A, B, D, cam: uCamPos, vr: U.right, vu: U.up, G }).toVar(), P = V.element(0).xyz, m = new THREE.NodeMaterial(); m.name = 'sprites'; m.lights = m.fog = false; m.transparent = true; m.depthWrite = false; m.side = THREE.DoubleSide; m.vertexNode = cameraProjectionMatrix.mul(cameraViewMatrix).mul(vec4(P, 1)); m.blending = THREE.CustomBlending; m.blendSrc = THREE.OneFactor; m.blendDst = THREE.OneMinusSrcAlphaFactor;
    const irr = n => varying(wIrr({ F: FT, n })), Pv = varying(P); m.fragmentNode = wSprF({ F: FT, t: texture(tex), s: sampler(tex), dt: texture(S.pipe.depth), uv: varying(vec3(q.x.mul(0.5).add(0.5), q.y.mul(-0.5).add(0.5), 0)).xy, B: varying(B), C: varying(C), E: varying(E), l: varying(V.element(1).xyz), fl: varying(V.element(2).xyz), fc: varying(V.element(3).xyz), P: Pv, cam: uCamPos, inv: U.inv, px: screenCoordinate.xy, sh: varying(shadowAt(env.shadow, A.xyz.add(vec3(0, A.w.mul(D.w).mul(0.7), 0)), vec3(0, 1, 0), vec2(0, 0), 0)), up: irr(vec3(0, 1, 0)), dn: irr(vec3(0, -1, 0)), sd: irr(vec3(1, 0, 0)), ...surgeArgs() });
    const o = this.o3 = new THREE.Mesh(this.g, m); o.frustumCulled = false; o.renderOrder = 3; S.overlay.add(o); this.ready = true; return this;
  }

  // 一道衝擊波從 (x, z) 掃出去:在它之前就有的火團與煙被推開、吹散。R(秒) 是前緣半徑
  blow(x, z, R) { this.now = (this.now + 1) & 255; this.wash = { x, z, R, t: 0, gen: this.now }; }
  // 放一顆。回傳編號。滿了就隨手挑十幾顆,讓最老的那顆讓位(新的爆炸不能缺一角);都還很新才放棄,回傳 -1
  add(kind, x, y, z, { vx = 0, vy = 0, vz = 0, size = 3, grow = size, rot = Math.random() * TAU, spin = 0, life = 3, from = 0, to = 63, color = [1, 1, 1], glow = 0, alpha = 1, drag = 0.6, lift = 0, wind = 0, axis = null, live = false, hook = null, delay = 0 } = {}) {
    let i = this.n; if (i < CAP) this.n++; else { let m = 0.25; i = -1; for (let j = 0; j < 16; j++) { const r = Math.random() * CAP | 0, q = this.t[r * 4] / this.t[r * 4 + 1]; if (this.k[r] !== 3 && !this.hook[r] && q > m) { m = q; i = r; } } if (i < 0) return -1; } const { p, v, s, t, c, o, d } = this; p[i * 3] = x; p[i * 3 + 1] = y; p[i * 3 + 2] = z; v[i * 3] = vx; v[i * 3 + 1] = vy; v[i * 3 + 2] = vz; s.set([size, grow, rot, spin], i * 4); t.set([-delay, life, from, to], i * 4); c.set([color[0], color[1], color[2], glow], i * 4); o.set([alpha, drag, lift, wind], i * 4); d.set(axis ? [axis[0], axis[1], axis[2], 0] : [0, 0, 0, kind === 'dust' || kind === 'flame' || kind === 'spray' ? 1 : 0], i * 4); this.k[i] = KIND[kind]; this.gen[i] = this.now; this.hook[i] = hook; this.ax[i] = live ? axis : null; return i;
  }
  #move(a, b) { const { p, v, s, t, c, o, d } = this; for (const [A, w] of [[p, 3], [v, 3], [s, 4], [t, 4], [c, 4], [o, 4], [d, 4]]) A.copyWithin(a * w, b * w, b * w + w); this.k[a] = this.k[b]; this.gen[a] = this.gen[b]; this.hook[a] = this.hook[b]; this.ax[a] = this.ax[b]; }

  update(dt, real = dt) {
    const W = this.wash; if (W) { W.t += dt; W.r = W.R(W.t) * 0.92; if (W.t > 1.6) this.wash = null; }
    const { p, v, s, t, c, o, d, k } = this, cam = this.S.camera.position, [wx, wz] = this.wind; let n = this.n;
    for (let i = 0; i < n; i++) {
      const i4 = i * 4, i3 = i * 3; t[i4] += dt; if (t[i4] >= t[i4 + 1] || this.hook[i]?.dead) { n--; if (i < n) this.#move(i, n); i--; continue; } if (t[i4] < 0) { if (W && this.gen[i] !== W.gen && p[i3 + 1] < 30) t[i4 + 1] = 0; continue; } if (W && this.gen[i] !== W.gen && k[i] !== 3) { const ex = p[i3] - W.x, ez = p[i3 + 2] - W.z, r = sqrt(ex * ex + ez * ez); if (r < W.r && p[i3 + 1] < 34) { o[i4] *= exp(-real * 5.5); const q = 46 * dt * (1 - r / 60) / max(r, 1); if (q > 0) { v[i3] += ex * q; v[i3 + 2] += ez * q; } if (o[i4] < 0.02) t[i4 + 1] = 0; } } const h = this.hook[i]; if (h?.at) { h.at(p, i3, t[i4]); const x = this.ax[i]; if (x) { d[i4] = x[0]; d[i4 + 1] = x[1]; d[i4 + 2] = x[2]; } } else { const e = exp(-o[i4 + 1] * dt); v[i3] = v[i3] * e + wx * o[i4 + 3] * dt; v[i3 + 1] = v[i3 + 1] * e + o[i4 + 2] * dt; v[i3 + 2] = v[i3 + 2] * e + wz * o[i4 + 3] * dt; p[i3] += v[i3] * dt; p[i3 + 1] += v[i3 + 1] * dt; p[i3 + 2] += v[i3 + 2] * dt; } s[i4 + 2] += s[i4 + 3] * dt;
    }
    this.n = n; const O = this.ord, Q = this.key; O.length = 0; for (let i = 0; i < n; i++) { if (t[i * 4] < 0) continue; Q[i] = (p[i * 3] - cam.x) ** 2 + (p[i * 3 + 1] - cam.y) ** 2 + (p[i * 3 + 2] - cam.z) ** 2 + (k[i] === 3 ? -4 : 0); O.push(i); } O.sort((a, b) => Q[b] - Q[a]);
    const gain = min(1.3, 0.165 / max(0.02, this.S.day.exposure)) * (1 - 0.40 * this.S.day.night); const { A, B, C, D, E, G } = this.at, a = A.array, b = B.array, cc = C.array, dd = D.array, e = E.array, g = G.array; for (let j = 0; j < O.length; j++) {
      const i = O[j], i4 = i * 4, j4 = j * 4, T = t[i4] / t[i4 + 1], q = 1 - (1 - T) ** 2.2, z = s[i4] + (s[i4 + 1] - s[i4]) * q, K3 = k[i], L = K3 === 3 ? LAY.flame : K3 === 0 ? LAY.blast : K3 === 1 ? LAY.smoke : K3 === 2 ? LAY.dust : LAY.spray, h = this.hook[i]; a[j4] = p[i * 3]; a[j4 + 1] = p[i * 3 + 1]; a[j4 + 2] = p[i * 3 + 2]; a[j4 + 3] = z * (h?.k ?? 1);
      const fr = K3 === 3 ? (t[i4] * 30 + t[i4 + 2]) % 63 : t[i4 + 2] + (t[i4 + 3] - t[i4 + 2]) * T; b[j4] = s[i4 + 2]; b[j4 + 1] = fr; b[j4 + 2] = K3; b[j4 + 3] = o[i4] * min(1, T * 14) * (K3 === 3 ? min(1, (1 - T) * 6) : min(1, (1 - T) * 4)) * (h?.a ?? 1); cc[j4] = c[i4]; cc[j4 + 1] = c[i4 + 1]; cc[j4 + 2] = c[i4 + 2]; cc[j4 + 3] = c[i4 + 3] * gain * (K3 === 0 ? 1 - 0.75 * T : 1); dd[j4] = d[i4]; dd[j4 + 1] = d[i4 + 1]; dd[j4 + 2] = d[i4 + 2]; dd[j4 + 3] = d[i4 + 3]; e[j4] = L[0]; e[j4 + 1] = L[1]; e[j4 + 2] = max(0.25, z * 0.35); e[j4 + 3] = z; g[j4] = (i * 7 + K3) & 1 ? 1 : -1;
    }
    this.g.instanceCount = O.length; if (this.o3) this.o3.visible = O.length > 0; if (O.length) for (const q in this.at) { const x = this.at[q]; x.clearUpdateRanges(); x.addUpdateRange(0, O.length * 4); x.needsUpdate = true; }
  }
  clear() { this.n = 0; this.g.instanceCount = 0; }
}
