// 材質貼圖陣列與共用的靜態材質。頂點帶:色調(rgb)+ 遮蔽(a)、材質層號。
import * as THREE from 'three/webgpu';
import { Fn, attribute, varying, vec2, vec3, vec4, float, int, texture, sampler, wgslFn, positionGeometry, normalGeometry, uv, If, Discard, screenCoordinate, modelWorldMatrix, cameraProjectionMatrix, cameraViewMatrix, uniform } from 'three/tsl';
import { lit, clipOf } from './shade.js';
import { depthMaterial } from './shadow.js';
import { wFbm2, wIGN, FT, uTime, uNight } from './frame.js';

// 各層的目標平均色(sRGB)與預設每次重複的公尺數
const TARGET = {
  timber: ['#7d6a55', 1.6], studded: ['#6a5c4c', 2.0], planks: ['#6f5d4b', 2.0], planksGrey: ['#7a7167', 1.8], thatch: ['#8d7c5f', 1.6], reed: ['#9a8760', 2.0],
  mudDry: ['#a08a68', 2.6], mudLeaf: ['#8f7f5c', 2.8], tracks: ['#94805f', 3.0], grass: ['#7c7a47', 2.4], clay: ['#ab926d', 2.2], plasterOld: ['#c6bba8', 2.6], plaster: ['#cdc4b2', 3.0],
  bark: ['#5f5246', 1.4], bark2: ['#776a5b', 1.2], hessian: ['#ad9871', 0.6], linen: ['#d2ccbd', 0.5], bamboo: ['#a48c5d', 1.0], brick: ['#807a72', 2.2], rammed: ['#a9936d', 3.2], mat: ['#b09a6d', 0.9],
};
export const LAYER = {};
export const TILE = {};
export const mats = { c: null, n: null };
let wgslTint = '';

export async function loadMaterials(base, onProgress = () => {}) {
  const list = await (await fetch(`${base}/layers.json`)).json(), S = 1024, D = list.length;
  const C = new Uint8Array(S * S * 4 * D), N = new Uint8Array(S * S * 4 * D); let done = 0;
  const one = async (url, dst, off) => {
    const bmp = await createImageBitmap(await (await fetch(url)).blob(), { colorSpaceConversion: 'none', premultiplyAlpha: 'none' });
    const cv = new OffscreenCanvas(S, S), g = cv.getContext('2d', { willReadFrequently: true }); g.drawImage(bmp, 0, 0, S, S); bmp.close();
    dst.set(g.getImageData(0, 0, S, S).data, off); onProgress(++done / (2 * D));
  };
  await Promise.all(list.flatMap((l, i) => { LAYER[l.name] = i; TILE[l.name] = TARGET[l.name][1]; return [one(`${base}/${l.name}_c.jpg`, C, i * S * S * 4), one(`${base}/${l.name}_n.jpg`, N, i * S * S * 4)]; }));
  const mk = (data, srgb) => {
    const t = new THREE.DataArrayTexture(data, S, S, D); t.format = THREE.RGBAFormat; t.type = THREE.UnsignedByteType; t.colorSpace = srgb ? THREE.SRGBColorSpace : THREE.NoColorSpace;
    t.wrapS = t.wrapT = THREE.RepeatWrapping; t.minFilter = THREE.LinearMipmapLinearFilter; t.magFilter = THREE.LinearFilter; t.generateMipmaps = true; t.anisotropy = 8; t.needsUpdate = true; return t;
  };
  mats.c = mk(C, true); mats.n = mk(N, false);
  const lin = v => v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4;
  wgslTint = list.map(l => { const t = new THREE.Color(TARGET[l.name][0]); return `vec3f(${[t.r, t.g, t.b].map((c, i) => (c / lin(l.mean[i] / 255)).toFixed(4)).join(',')})`; }).join(', ');
  wgslTint = `array<vec3f, ${D}>(${wgslTint})`;
}

// 取一層材質:顏色已調到目標平均色
export const wLayerC = () => _lc ??= wgslFn(/* wgsl */`
fn qLayerC(t: texture_2d_array<f32>, s: sampler, uv: vec2f, l: i32, dx: vec2f, dy: vec2f) -> vec3f {
  var tint = ${wgslTint};
  return textureSampleGrad(t, s, uv, l, dx, dy).rgb * tint[l];
}`);
let _lc = null;
export const wLayerN = wgslFn(/* wgsl */`
fn qLayerN(t: texture_2d_array<f32>, s: sampler, uv: vec2f, l: i32, dx: vec2f, dy: vec2f) -> vec3f { let q = textureSampleGrad(t, s, uv, l, dx, dy).rgb; return vec3f(q.xy * 2.0 - 1.0, q.z); }`);

// 由位置與 uv 的導數建切線座標,把貼圖法線轉到世界
export const wBump = wgslFn(/* wgsl */`
fn qBump(n: vec3f, dPx: vec3f, dPy: vec3f, du: vec2f, dv: vec2f, m: vec2f, k: f32) -> vec3f {
  let a = cross(dPy, n); let b = cross(n, dPx);
  let T = a * du.x + b * dv.x; let B = a * du.y + b * dv.y;
  let inv = inverseSqrt(max(max(dot(T, T), dot(B, B)), 1e-20));
  let z = sqrt(max(1.0 - dot(m, m), 0.05));
  return normalize((T * m.x + B * m.y) * inv * k + n * z);
}`);

const wStatic = () => _ws ??= wgslFn(/* wgsl */`
fn qStatic(tc: texture_2d_array<f32>, tn: texture_2d_array<f32>, s: sampler, hm: texture_2d<f32>, hs: sampler, P: vec3f, n0: vec3f, uv: vec2f, col: vec4f, lay: i32, mn: vec2f, sz: vec2f, L: vec3f) -> mat3x3f {
  let dPx = dpdx(P); let dPy = dpdy(P); let du = dpdx(uv); let dv = dpdy(uv);
  let n = normalize(n0);
  // 大片的磚與夯土:兩組隨機錯位的取樣交替混合,看不出重複
  var cr = vec3f(0.0); var q = vec3f(0.0); let wallish = lay == ${LAYER.brick} || lay == ${LAYER.rammed};
  if (wallish) { let nk = qFbm2(uv * 0.21 + 3.0, 2) * 9.0; let i0 = floor(nk); let w = smoothstep(0.3, 0.7, fract(nk)); let ua = uv + fract(sin(vec2f(3.0, 7.0) * i0) * 43.7); let ub = uv + fract(sin(vec2f(3.0, 7.0) * (i0 + 1.0)) * 43.7); cr = mix(qLayerC(tc, s, ua, lay, du, dv), qLayerC(tc, s, ub, lay, du, dv), w); q = mix(qLayerN(tn, s, ua, lay, du, dv), qLayerN(tn, s, ub, lay, du, dv), w);
    let st = qFbm2(vec2f((L.x + L.z) * 0.9, L.y * 0.11), 3); let pa = qFbm2(L.xz * 0.12 + L.y * vec2f(0.17, 0.05) + 20.0, 3); cr *= mix(0.72, 1.16, smoothstep(0.30, 0.68, st)) * mix(0.82, 1.14, pa); cr = mix(cr, cr * vec3f(0.80, 0.92, 0.66), smoothstep(0.52, 0.74, pa) * 0.45); }
  else { cr = qLayerC(tc, s, uv, lay, du, dv); q = qLayerN(tn, s, uv, lay, du, dv); }
  var c = cr * col.rgb * 2.0;
  var N = qBump(n, dPx, dPy, du, dv, q.xy, 1.0);
  var r = q.z;
  // 大尺度明暗與水漬
  let big = qFbm2(L.xz * 0.35 + L.y * vec2f(0.21, 0.13), 3); c *= 0.80 + 0.40 * big;
  // 靠近地面的泥污
  let g = textureSampleLevel(hm, hs, (P.xz - mn) / sz, 0.0).r; let h = P.y - g;
  let dirt = (1.0 - smoothstep(0.02, 0.55 + 0.5 * big, h)) * 0.62;
  c = mix(c, vec3f(0.235, 0.175, 0.112) * (0.7 + 0.6 * big), dirt * smoothstep(-0.4, 0.0, h)); r = mix(r, 0.95, dirt);
  // 泡過水的部分變暗變亮滑
  let wet = 1.0 - smoothstep(0.05, 0.55 + 0.3 * big, P.y); c *= mix(1.0, 0.42, wet); r = mix(r, 0.35, wet * 0.8);
  // 朝上的面積灰、褪色
  let up = clamp(N.y, 0.0, 1.0); c = mix(c, c * 0.72 + vec3f(0.10, 0.092, 0.075), up * up * 0.30);
  return mat3x3f(c, N, vec3f(clamp(r, 0.05, 1.0), col.a, wet));
}`, [wLayerC(), wLayerN, wBump, wFbm2]);
let _ws = null;

// 會動的物件把上一幀矩陣放在 userData.prevM(見 town.movable),抗鋸齒才不會拖影
const uPrevModel = uniform(new THREE.Matrix4()).onObjectUpdate(({ object }, self) => self.value.copy(object.userData.prevM ?? object.matrixWorld));

// xf:實例變換(見 instancer.js);省略時頂點已是世界座標。moving:船與車,污漬跟著物件走
export function staticMaterial(ground, { doubleSide = false, trans = 0, glow = null, xf = null, moving = false } = {}) {
  const m = new THREE.NodeMaterial(); m.name = 'static'; m.lights = false; m.fog = false; m.side = doubleSide ? THREE.DoubleSide : THREE.FrontSide;
  const wp = xf ? xf.pos(positionGeometry) : modelWorldMatrix.mul(vec4(positionGeometry, 1)).xyz, wn = xf ? xf.nrm(normalGeometry) : modelWorldMatrix.mul(vec4(normalGeometry, 0)).xyz;
  m.vertexNode = clipOf(wp);
  const c0 = attribute('color', 'vec4'), P = varying(wp), n = varying(wn), tuv = varying(uv()), col = varying(xf ? vec4(c0.xyz.mul(xf.tint), c0.w) : c0), lay = varying(attribute('mat', 'vec4').x.mul(255));
  const surf = wStatic()({ tc: texture(mats.c), tn: texture(mats.n), s: sampler(mats.c), hm: texture(ground.heightTex), hs: sampler(ground.heightTex), P, n0: n, uv: tuv, col, lay: int(lay.add(0.5)), mn: vec2(ground.min.x, ground.min.y), sz: vec2(ground.size.x, ground.size.y), L: moving ? varying(positionGeometry) : P }).toVar();
  m.fragmentNode = lit({ wp, prev: xf ? (xf.prev ? xf.prev(positionGeometry) : null) : uPrevModel.mul(vec4(positionGeometry, 1)).xyz, albedo: surf.element(0), normal: surf.element(1), rough: surf.element(2).x, ao: surf.element(2).y, trans: float(trans), flip: doubleSide, emissive: glow ? glow(surf) : null });
  m.userData.depth = depthMaterial(clipOf(wp), { side: THREE.DoubleSide });
  return m;
}
