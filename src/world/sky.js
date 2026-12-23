// 天空穹頂:大氣輻射表 + 太陽、月亮、星星 + 隨風飄的薄雲。
import * as THREE from 'three/webgpu';
import { varying, vec3, vec4, texture, sampler, wgslFn, positionGeometry, cameraProjectionMatrix, cameraViewMatrix, uniform } from 'three/tsl';
import { FT, uVP, uPrevVP, wFbm2, wHash3, wPall } from '../core/frame.js';
import { env, wSkyRad, mrtOut } from '../core/shade.js';

const wSky = wgslFn(/* wgsl */`
fn qSkyDome(F: texture_2d<f32>, sky: texture_2d<f32>, ss: sampler, dir: vec3f, cover: f32, B: vec4f, G: vec4f) -> vec3f {
  let d = normalize(dir); let S = textureLoad(F, vec2i(0,0), 0); let E = textureLoad(F, vec2i(1,0), 0); let ng = textureLoad(F, vec2i(24,0), 0);
  let base = qSkyRad(sky, ss, normalize(vec3f(d.x, max(d.y, 0.012), d.z))); var c = base; let mu = dot(d, S.xyz); let up = max(d.y, 0.0);
  // 日輪(夜裡為月)
  let ang = acos(clamp(mu, -1.0, 1.0)); let disc = 1.0 - smoothstep(0.0052, 0.0064, ang); let halo = exp(-ang * 26.0) * 0.55 + exp(-ang * 7.0) * 0.06;
  c += E.rgb * (disc * mix(90.0, 34.0, ng.x) + halo * mix(0.55, 0.35, ng.x));
  // 星
  if (ng.x > 0.02 && d.y > 0.0) {
    let q = d * 210.0; let id = floor(q); let h = qHash33(id); let o = fract(q) - 0.5 - (h - 0.5) * 0.6; let r = length(o - d * dot(o, d));
    c += vec3f(0.9, 0.95, 1.1) * step(0.985, h.x) * smoothstep(0.13, 0.0, r) * (0.4 + 0.6 * sin(S.w * (1.0 + h.y * 3.0) + h.z * 40.0)) * 0.06 * h.y * h.y * ng.x * smoothstep(0.02, 0.30, d.y);
  }
  // 兩層雲:低處的碎積雲、高處的捲絲雲
  if (d.y > 0.004) {
    let wind = vec2f(S.w * 0.006, S.w * 0.0022);
    var p = d.xz / (d.y + 0.10); var hole = 0.0; var rim = 0.0; var hot = 0.0;
    // 大隕石的衝擊波衝到雲層:雲從正上方被推開成一個洞,推出去的擠成一圈亮邊;雲底被火球映紅
    if (B.w > 0.001) { let v = p - B.xy; let r = max(length(v), 1e-3); let x = (r - B.z) / (0.06 + B.z * 0.16); rim = exp(-x * x) * B.w; hole = B.w * smoothstep(B.z * 1.04, B.z * 0.62, r); p -= v / r * (min(r, B.z) * 0.62 * exp(-0.7 * r * r / max(B.z * B.z, 0.01)) * B.w); }
    if (G.z > 0.0001) { let v = d.xz / (d.y + 0.10) - G.xy; hot = G.z * (exp(-dot(v, v) / (G.w * G.w)) + 0.22 * exp(-length(v) / (G.w * 1.6))); }
    let q = p * 0.85 + wind + 3.0; let wp = q + 0.55 * (vec2f(qFbm2(q * 1.3 + 7.0, 4), qFbm2(q * 1.3 + 31.0, 4)) - 0.5);
    let n = qFbm2(wp * 1.15, 6); let den = clamp(smoothstep(1.0 - cover, 1.0 - cover + 0.34, n + rim * 0.20) * (1.0 - hole * 0.94) + rim * 0.34 * smoothstep(0.30, 0.62, n), 0.0, 1.0);
    let ld = normalize(S.xz + vec2f(1e-3, 0.0)) * 0.13; let n2 = qFbm2((wp + ld) * 1.15, 4); let lit = clamp(0.62 + (n - n2) * 3.4, 0.12, 1.25);
    let amb = qSkyRad(sky, ss, vec3f(0.0, 1.0, 0.0)) * 0.8 + base * 0.55;
    let silver = pow(clamp(mu, 0.0, 1.0), 9.0) * (1.0 - den) * 1.6;
    let cc = amb + E.rgb * (0.115 * lit * (1.0 - 0.42 * den) + 0.10 * silver) + vec3f(1.0, 0.42, 0.13) * (hot * (0.45 + 0.75 * lit));
    let fade = smoothstep(0.004, 0.20, d.y); c = mix(c, mix(base * 1.02, cc, fade), den * 0.88 * fade);
    let ci = qFbm2(vec2f(p.x * 0.35 + p.y * 0.12, p.y * 1.5) + wind * 0.6 + 60.0, 5); c += (E.rgb * 0.045 + base * 0.20) * smoothstep(0.50, 0.86, ci) * fade * (1.0 - den) * (1.0 - hole * 0.85); c += vec3f(1.0, 0.36, 0.10) * (hot * 0.10 * fade);
  }
  if (ng.z > 0.001) { c = qPall(c, ng.z); }
  return c;
}`, [wSkyRad, wFbm2, wHash3, wPall]);

export const uCover = uniform(0.46), uBlast = uniform(new THREE.Vector4()), uFlare = uniform(new THREE.Vector4(0, 0, 0, 1)), CLOUD = 620;   // uBlast [雲洞中心, 半徑, 多明顯]、uFlare [映紅的中心, 亮度, 多寬],都以雲的高度 CLOUD 公尺為單位
export function buildSky(scene) {
  const m = new THREE.NodeMaterial(); m.name = 'sky'; m.lights = m.fog = false; m.side = THREE.BackSide; m.depthWrite = false;
  const d = positionGeometry, V = cameraViewMatrix; const clip = cameraProjectionMatrix.mul(vec4(V.mul(vec4(d, 0)).xyz, 1));
  m.vertexNode = vec4(clip.xy, 0, clip.w);          // 反向深度:0 = 最遠
  m.depthFunc = THREE.LessEqualDepth;
  const D = varying(d);
  m.fragmentNode = mrtOut(() => {
    const c = wSky({ F: FT, sky: texture(env.sky), ss: sampler(env.sky), dir: D, cover: uCover, B: uBlast, G: uFlare });
    const a = varying(uVP.mul(vec4(d.mul(3000), 0))), b = varying(uPrevVP.mul(vec4(d.mul(3000), 0)));
    return [vec4(c, 1), vec4(0.5, 0.5, 1, 1), vec4(a.xy.div(a.w).sub(b.xy.div(b.w)), 0, 1), vec4(0, 0, 0, 1)];
  });
  const mesh = new THREE.Mesh(new THREE.SphereGeometry(1, 48, 32), m); mesh.frustumCulled = false; mesh.renderOrder = 100; scene.add(mesh); return mesh;
}
