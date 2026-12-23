// 碎片的剛體,在顯示卡上算:幾萬件一起飛、落地、彈一下、往最平的一面躺下、越堆越高;木頭落水會漂,磚瓦沉下去。處理器只管「什麼時候、往哪裡」。
// 每件一格(B):位置、朝向、上一幀的位置與朝向、支點。頂點記著自己是第幾件,著色器照那一格搬過去,所以不必複製幾何。
//   const i = rub.alloc(n);  rub.put(i, {...});  rub.send();   // 墜落途中先擺好,還看不見
//   rub.fire(第幾場, 爆心…);  rub.step(dt);  rub.clear();
import * as THREE from 'three/webgpu';
import { attribute, storage, varying, float, mix, wgslFn, positionGeometry, normalGeometry } from 'three/tsl';
import { staticMaterial } from '../core/materials.js';
import { lit, clipOf } from '../core/shade.js';
import { depthMaterial } from '../core/shadow.js';
import { wCommon, wFbm2 } from '../core/frame.js';
import { BRIDGE, MAP } from '../world/layout.js';

const { min, max, abs, floor, ceil, hypot, sin, cos, sqrt } = Math;
export const NB = 1 << 17, HID = 1, ID0 = 2;   // 一共幾件;0 號不動、1 號看不見(藏起來的歸這一號)
export const S0 = { DORM: 0, FREE: 1, REST: 2, HELD: 3, GRP: 4, EXT: 5, DEAD: 6 };   // 還沒炸(看不見)、飛、停了、原地擺著、跟著整片動、處理器管、沒了
const NG = 1024, NH = 8, BF = 20, MF = 24, GF = 20, PW = 1280, PH = 800, SLICE = 2048;   // 群組、一幀最多幾顆落地;每件幾個數;堆高圖 0.5 公尺一格

const WGSL = /* wgsl */`
struct B { p: vec4f, q: vec4f, p0: vec4f, q0: vec4f, o: vec4f };                    // 位置+看不看得見、朝向、上一幀、支點+明暗
struct M { v: vec4f, w: vec4f, h: vec4f, x: vec4f, c: vec4f, m: vec4f };            // 速度+狀態、轉速+阻力、半長+會不會浮、外框的朝向、原位+群組×4+角色、[晚幾秒, 靜止幾秒, 彈性, 第幾場]
struct G { q: vec4f, a: vec4f, t: vec4f, x: vec4f, v: vec4f };                      // 整片的轉動、支點+種類、位移+撐多高、軸+角度、速度+角速度
struct H { c: vec4f, k: vec4f };                                                    // 爆心+半徑;威力、坑半徑、第幾場
struct U { n: vec4u, t: vec4f, cam: vec4f, deck: vec4f, fired: array<vec4u, 2>, hit: array<H, ${NH}>, pond: array<vec4f, 4> };   // n:件數、這一幀幾顆、地形剛變過;t:秒、總秒數、有沒有哪個坑正在進水;pond:各個坑此刻的水位
@group(0) @binding(0) var<uniform> u: U;
@group(0) @binding(1) var<storage, read_write> bs: array<B>;
@group(0) @binding(2) var<storage, read_write> ms: array<M>;
@group(0) @binding(3) var<storage, read> gs: array<G>;
@group(0) @binding(4) var<storage, read_write> pile: array<atomic<i32>>;
@group(0) @binding(5) var hm: texture_2d<f32>;
@group(0) @binding(6) var smp: sampler;
@group(0) @binding(7) var wt: texture_2d<f32>;
@group(0) @binding(8) var ft: texture_2d<f32>;
fn qm(a: vec4f, b: vec4f) -> vec4f { return vec4f(a.w * b.xyz + b.w * a.xyz + cross(a.xyz, b.xyz), a.w * b.w - dot(a.xyz, b.xyz)); }
fn qr(q: vec4f, v: vec3f) -> vec3f { return v + 2.0 * cross(q.xyz, cross(q.xyz, v) + q.w * v); }
fn aa(a: vec3f, t: f32) -> vec4f { return vec4f(a * sin(t * 0.5), cos(t * 0.5)); }
fn rnd(i: u32, k: u32) -> f32 { var x = i * 747796405u + k * 2891336453u + 1u; x = ((x >> ((x >> 28u) + 4u)) ^ x) * 277803737u; x = (x >> 22u) ^ x; return f32(x) / 4294967295.0; }
const MN = vec2f(${MAP.x0.toFixed(1)}, ${MAP.z0.toFixed(1)}); const SZ = vec2f(${MAP.w.toFixed(1)}, ${MAP.d.toFixed(1)});
fn soil(p: vec2f) -> f32 { return textureSampleLevel(hm, smp, (p - MN) / SZ, 0.0).r; }
// 城台與城牆剩下的頂面:半公尺一格
fn fort(p: vec2f) -> f32 { let q = (p - vec2f(-186.0, -262.0)) * 2.0 - 0.5; let i = vec2i(floor(q)); let d = vec2i(textureDimensions(ft)); if (any(i < vec2i(0)) || any(i >= d - 1)) { return -1e3; } let f = q - floor(q); let a = textureLoad(ft, i, 0).r; let b = textureLoad(ft, i + vec2i(1, 0), 0).r; let c = textureLoad(ft, i + vec2i(0, 1), 0).r; let e = textureLoad(ft, i + vec2i(1, 1), 0).r; if (max(max(a, b), max(c, e)) < 0.0) { return -1e3; } return mix(mix(max(a, 0.0), max(b, 0.0), f.x), mix(max(c, 0.0), max(e, 0.0), f.x), f.y); }
// 腳下多高:地、城台、虹橋還在的橋面
fn floorAt(p: vec3f) -> f32 {
  var g = soil(p.xz); if (p.x < -126.0 && p.x > -186.0) { g = max(g, fort(p.xz)); }
  if (abs(p.x) < 18.0 && abs(p.z) < 18.0) { let s = p.x * ${BRIDGE.ux} + p.z * ${BRIDGE.uz}; let l = p.z * ${BRIDGE.ux} - p.x * ${BRIDGE.uz}; if (abs(l) < 4.2 && abs(s) < 17.1 && (s < u.deck.x || s > u.deck.y)) { let d = ${BRIDGE.y0} + ${BRIDGE.rise} * 0.5 * (1.0 + cos(3.14159265 * min(1.0, abs(s) / ${BRIDGE.end}.0))); if (p.y > d - 0.7) { g = max(g, d); } } } return g; }
// 這裡的水面多高:河、溪、護城河是 0;灌水的坑各有各的水位;沒水是 -1000
fn water(p: vec2f) -> f32 { let c = i32(textureLoad(wt, vec2i((p - MN) * 2.0), 0).r * 255.0 + 0.5); if (c > 127) { return 0.0; } if (c == 0) { return -1e3; } return u.pond[c >> 2u][c & 3]; }
fn cell(p: vec2f) -> i32 { let c = vec2i(floor((p - MN) * 2.0)); if (any(c < vec2i(3)) || any(c >= vec2i(${PW - 3}, ${PH - 3}))) { return -1; } return c.y * ${PW} + c.x; }
@compute @workgroup_size(64) fn main(@builtin(global_invocation_id) id: vec3u) {
  let i = id.x; if (i < ${ID0}u || i >= u.n.x) { return; } var s = ms[i]; var b = bs[i]; var st = i32(s.v.w + 0.5); let dt = u.t.x; let jid = u32(s.m.w + 0.5);
  if (st == ${S0.DEAD}) { return; } b.p0 = b.p; b.q0 = b.q; let gr = i32(s.c.w + 0.5); let role = gr & 3; let gid = gr >> 2;
  // 還沒炸:等那一顆落地
  if (st == ${S0.DORM}) { if ((u.fired[jid >> 7u][(jid >> 5u) & 3u] & (1u << (jid & 31u))) == 0u) { return; } st = select(${S0.FREE}, ${S0.GRP}, gr > 0); b.p.w = 1.0; b.p0 = b.p; }
  // 後來落地的把先前的碎片再掀起來;坑裡的多半化成灰
  for (var k = 0u; k < u.n.y; k++) { let h = u.hit[k]; if (u32(h.k.z + 0.5) == jid || st == ${S0.HELD} || st == ${S0.EXT}) { continue; } let d = b.p.xyz - h.c.xyz + vec3f(0.0, h.c.w * 0.25, 0.0); let r = length(d.xz); if (r > h.c.w * (0.85 + 0.3 * rnd(i, 11u))) { continue; } if (r < h.k.y * 0.7 && rnd(i, 12u) < 0.55) { b.p.w = 0.0; b.p0.w = 0.0; s.v.w = ${S0.DEAD}.0; ms[i] = s; bs[i] = b; return; }
    let vol = 8.0 * s.h.x * s.h.y * s.h.z; let f = (24.0 - 15.0 * r / h.c.w) * h.k.x * (0.5 + 0.8 * rnd(i, 13u)) / (1.0 + 0.35 * min(3.0, vol * 6.0)); let e = normalize(d + vec3f(0.0, 0.2, 0.0)); s.v = vec4f(e * f + vec3f(0.0, 2.5 * rnd(i, 14u), 0.0), 0.0); s.w = vec4f((vec3f(rnd(i, 15u), rnd(i, 16u), rnd(i, 17u)) - 0.5) * 14.0 / (0.35 + s.h.x), 0.12 + 0.2 * rnd(i, 18u)); s.m.x = 0.0; s.m.y = 0.0; st = ${S0.FREE}; }
  if (st == ${S0.REST}) {
    if (u.n.z > 0u) { let bq = qm(b.q, s.x); let hh = abs(qr(bq, vec3f(1.0, 0.0, 0.0)).y) * s.h.x + abs(qr(bq, vec3f(0.0, 1.0, 0.0)).y) * s.h.y + abs(qr(bq, vec3f(0.0, 0.0, 1.0)).y) * s.h.z; let g = floorAt(b.p.xyz); let lo = b.p.y - hh; if (lo > g + 0.5 && b.p.y > 0.12) { st = ${S0.FREE}; s.m.y = 0.0; s.v = vec4f(0.0); } else if (lo < g - 0.35 * hh) { b.p.y = g + hh * 0.75; } }
    // 坑裡進水了:擱在坑底的木頭跟著浮上來
    if (u.t.z > 0.5 && s.h.w > 0.5) { let lv = water(b.p.xz); if (lv > b.p.y + 0.05 && lv < -0.001 && soil(b.p.xz) < lv - 0.15) { st = ${S0.FREE}; s.m.y = 0.0; s.v = vec4f(0.0); } }
    s.v.w = f32(st); ms[i] = s; bs[i] = b; return; }
  if (st == ${S0.HELD} || st == ${S0.EXT}) { if (st == ${S0.HELD}) { bs[i] = b; } return; }
  if (s.m.x > 0.0) { s.m.x -= dt; s.v.w = f32(st); ms[i] = s; bs[i] = b; return; }
  // 整片一起動。角色 1 站在自己腳邊往外倒(柱、牆),角色 2 整塊跟著(屋頂、樓上);碰到底或歪得夠多就鬆脫
  if (st == ${S0.GRP}) {
    let g = gs[gid]; let kd = i32(g.a.w + 0.5); let k = rnd(i, 1u); var vel = g.v.xyz; var om = g.x.xyz * g.v.w; var loose = false;
    if (role == 1) { let ft0 = vec3f(s.c.x, g.a.y, s.c.z); let q = aa(g.x.xyz, g.x.w * (0.94 + 0.12 * k)); let r = qr(q, s.c.xyz - ft0); b.p = vec4f(ft0 + r, 1.0); b.q = q; vel = cross(om, r); }
    else { let r = qr(g.q, s.c.xyz - g.a.xyz); b.p = vec4f(g.a.xyz + r + g.t.xyz, 1.0); b.q = g.q; vel += cross(om, r); }
    if (kd == 0) { bs[i] = b; s.v.w = ${S0.REST}.0; s.m.y = 9.0; ms[i] = s; return; }
    if (kd > 1) { let bq = qm(b.q, s.x); let hh = abs(qr(bq, vec3f(1.0, 0.0, 0.0)).y) * s.h.x + abs(qr(bq, vec3f(0.0, 1.0, 0.0)).y) * s.h.y + abs(qr(bq, vec3f(0.0, 0.0, 1.0)).y) * s.h.z; loose = b.p.y - max(hh * 0.6, 0.1) < floorAt(b.p.xyz) + 0.1; if (kd == 2) { loose = loose || g.x.w > 0.42 + 0.5 * k || g.t.y < -2.6 - 2.0 * k; } else { loose = loose || g.t.y < -g.t.w - 3.5 * k; } }
    if (!loose) { s.v.w = ${S0.GRP}.0; ms[i] = s; bs[i] = b; return; }
    s.v = vec4f(vel * 0.9 + (vec3f(rnd(i, 2u), 0.5, rnd(i, 3u)) - 0.5) * 2.4, 0.0); s.w = vec4f((vec3f(rnd(i, 4u), rnd(i, 5u), rnd(i, 6u)) - 0.5) * 4.8 / (0.35 + s.h.x), 0.12 + 0.2 * k); st = ${S0.FREE}; s.m.y = 0.0; }
  // 自由飛
  var v = s.v.xyz * exp(-s.w.w * dt); v.y -= 9.81 * dt; let sp = length(v); if (sp > 130.0) { v *= 130.0 / sp; } var p = b.p.xyz + v * dt; var w = s.w.xyz; var q = b.q; q = normalize(q + vec4f(w * q.w + cross(w, q.xyz), -dot(w, q.xyz)) * (0.5 * dt)); let bq = qm(q, s.x); let g = floorAt(p); var n = vec3f(0.0, 1.0, 0.0); let e = clamp(s.h.x * 0.8, 0.5, 2.2);
  if (p.y < g + s.h.x + 1.5 && abs(soil(p.xz) - g) < 0.05) { n = normalize(vec3f(soil(p.xz - vec2f(e, 0.0)) - soil(p.xz + vec2f(e, 0.0)), 2.0 * e, soil(p.xz - vec2f(0.0, e)) - soil(p.xz + vec2f(0.0, e)))); }
  let a0 = qr(bq, vec3f(1.0, 0.0, 0.0)); let a1 = qr(bq, vec3f(0.0, 1.0, 0.0)); let a2 = qr(bq, vec3f(0.0, 0.0, 1.0)); let hh = abs(dot(a0, n)) * s.h.x + abs(dot(a1, n)) * s.h.y + abs(dot(a2, n)) * s.h.z; let thin = select(a1, a2, s.h.z <= s.h.y); var rest = false; let lv = water(p.xz); let wet = g < lv - 0.15;
  if (wet && p.y - hh < lv) {
    if (s.h.w > 0.5) { let t = lv + 0.03 + min(0.08, hh * 0.4) + 0.012 * sin(f32(i) * 3.1 + p.x); v.y += ((t - p.y) * 30.0 + 9.81) * dt; v.y *= exp(-5.0 * dt); v.x *= exp(-1.4 * dt); v.z *= exp(-1.4 * dt); w *= exp(-vec3f(3.0, 1.5, 3.0) * dt); w += cross(thin, vec3f(0.0, 1.0, 0.0)) * (14.0 * dt * select(1.0, -1.0, thin.y < 0.0)); s.m.y += dt; if (s.m.y > 9.0 && (u.t.z < 0.5 || lv > -0.001)) { rest = true; } }
    else { v *= vec3f(0.9, 0.92, 0.9); if (p.y < g + hh * 0.5 || (p.y < lv - 3.2 && lv > -0.001)) { rest = true; } }
  } else {
    let ci = cell(p.xz); var pl = 0.0; if (ci >= 0) { pl = f32(atomicLoad(&pile[ci])) * 0.001; } let fl = g + pl + hh / max(n.y, 0.5);
    // 城台與城牆的陡坡站不住:往低的那邊滑;陷進牆裡的推出來
    var held = true; if (p.y < fl && g > soil(p.xz) + 0.3 && p.x < -126.0) { let ex = fort(p.xz + vec2f(0.5, 0.0)) - fort(p.xz - vec2f(0.5, 0.0)); let ez = fort(p.xz + vec2f(0.0, 0.5)) - fort(p.xz - vec2f(0.0, 0.5)); let cx = clamp(ex, -30.0, 30.0); let cz = clamp(ez, -30.0, 30.0); let el = length(vec2f(cx, cz)); if (el > 0.9) { let k = min(1.0, el - 0.9) * 16.0 * dt / el; v.x -= cx * k; v.z -= cz * k; s.m.y = 0.0; if (p.y < g - 1.2) { p.x -= cx / el * 0.14; p.z -= cz / el * 0.14; held = false; } } }
    if (p.y < fl && held) {
      let sl = smoothstep(0.86, 0.62, n.y); let s2 = hypot2(v.xz); p.y += min(fl - p.y, max(0.02, 3.0 * dt)); p.y = max(p.y, g + hh * 0.5);
      if (v.y < 0.0) { let j = min(6.0, s2 * 0.5 + abs(v.y)) * 0.5; v = vec3f(v.x * 0.62, -v.y * s.m.z, v.z * 0.62); w = vec3f(w.x * 0.45 + (rnd(i, u.n.w) - 0.5) * j, w.y * 0.6, w.z * 0.45 + (rnd(i, u.n.w + 7u) - 0.5) * j); }
      w += cross(thin, n) * (26.0 * dt * select(1.0, -1.0, dot(thin, n) < 0.0)); let f = exp(-7.0 * (1.0 - 0.85 * sl) * dt); v.x *= f; v.z *= f; v.x += n.x * 9.81 * sl * dt; v.z += n.z * 9.81 * sl * dt; w *= exp(-vec3f(5.0, 6.0, 5.0) * dt); s.m.y += dt * (1.0 - 0.9 * sl);
      if ((s.m.y > 0.5 && dot(v, v) < 0.12 && w.x * w.x + w.z * w.z < 0.5 && abs(dot(thin, n)) > 0.9) || s.m.y > 3.2) { rest = true; if (ci >= 0) { let top = i32(clamp((p.y + hh - g) * 0.6, 0.0, 1.5) * 1000.0); let rr = i32(min(3.0, floor(s.h.x * 2.0))); let r1 = i32(min(3.0, floor(s.h.y * 2.0))); let ax = normalize(a0.xz + vec2f(1e-4, 0.0)); for (var y = -r1; y <= r1; y++) { for (var x = -rr; x <= rr; x++) { let c = cell(p.xz + (ax * f32(x) + vec2f(-ax.y, ax.x) * f32(y)) * 0.5); if (c >= 0) { atomicMax(&pile[c], top); } } } } }
    } }
  // 運鏡時別貼到鏡頭上
  if (u.cam.w > 0.5) { let d = p - u.cam.xyz; let r = length(d); let er = 1.5 + s.h.x * 1.3; if (r < er) { p = u.cam.xyz + d * (er / (r + 1e-3)); p.y = max(p.y, g); v.x += d.x * 6.0; v.z += d.z * 6.0; } }
  if (rest) { v = vec3f(0.0); w = vec3f(0.0); st = ${S0.REST}; }
  b.p = vec4f(p, 1.0); b.q = q; s.v = vec4f(v, f32(st)); s.w = vec4f(w, s.w.w); ms[i] = s; bs[i] = b;
}
fn hypot2(v: vec2f) -> f32 { return sqrt(dot(v, v)); }`;

const wRot = wgslFn(/* wgsl */`fn qRubRot(q: vec4f, v: vec3f) -> vec3f { return v + 2.0 * cross(q.xyz, cross(q.xyz, v) + q.w * v); }`);
// 瓦的顏色、遠看的瓦面:跟 world/roofs.js 同一套式子,差在花色跟著瓦走、不跟著世界座標走
const wTileC = wgslFn(/* wgsl */`
fn qTileC2(cell: vec2f, P: vec3f, up: f32) -> vec4f {
  let h = qHash21(cell + 3.7); let h2 = qHash21(cell.yx * 1.7 + 11.3);
  var c = mix(vec3f(0.112, 0.103, 0.093), vec3f(0.185, 0.165, 0.142), h); c = mix(c, vec3f(0.185, 0.128, 0.092), step(0.90, h2) * 0.7);
  let n = qFbm2(P.xz * 0.55 + P.y * 0.3, 4); let m = qFbm2(P.xz * 3.1 + P.y, 3);
  c *= 0.72 + 0.56 * n; c = mix(c, vec3f(0.115, 0.125, 0.055), smoothstep(0.55, 0.78, n * 0.6 + m * 0.5) * 0.55); c = mix(c, vec3f(0.33, 0.31, 0.27), smoothstep(0.62, 0.8, m) * 0.28 * up);
  return vec4f(c, 0.80 - 0.12 * h2);
}`, [wCommon, wFbm2]);
const wTileL = wgslFn(/* wgsl */`
fn qTileL2(uv: vec2f, n0: vec3f, P: vec3f, L: vec3f) -> mat3x3f {
  let dPx = dpdx(P); let dPy = dpdy(P); let du = dpdx(uv); let dv = dpdy(uv); let n = normalize(n0);
  let a = cross(dPy, n); let b = cross(n, dPx); let T0 = a * du.x + b * dv.x; let B0 = a * du.y + b * dv.y; let inv = inverseSqrt(max(max(dot(T0, T0), dot(B0, B0)), 1e-20));
  let cell = floor(uv); let f = uv - cell; let w = max(fwidth(uv.x), fwidth(uv.y)); let fade = 1.0 - smoothstep(0.30, 1.1, w);
  let cx = min(f.x, 1.0 - f.x); let cov = 1.0 - smoothstep(0.235, 0.29, cx);
  let sx = select(-1.0, 1.0, f.x < 0.5); let slope = mix((0.5 - f.x) * -0.9, sx * min(cx / 0.28, 1.0) * 1.5, cov);
  let N = normalize(n + (T0 * slope * 0.75 - B0 * 0.10) * inv * fade);
  let st = smoothstep(0.90, 1.0, f.y); let k = mix(1.0, mix(0.50 + 0.25 * cx, 1.0, cov) * (1.0 - 0.45 * st), fade); let k2 = mix(0.74, k, fade);
  let c = qTileC2(cell, L, n.y); return mat3x3f(c.rgb * (0.25 + 0.75 * k2), N, vec3f(c.w, 0.3 + 0.7 * k2, 0.0));
}`, [wTileC]);

export class Rubble {
  constructor(S) {
    this.S = S; const be = this.be = S.renderer.backend, dev = this.dev = be.device, A = this.A = new Float32Array(NB * BF), st = GPUBufferUsage.STORAGE | GPUBufferUsage.COPY_DST | GPUBufferUsage.COPY_SRC, mk = (size, usage = st) => dev.createBuffer({ size, usage }); A.set([0, 0, 0, 1, 0, 0, 0, 1, 0, 0, 0, 1, 0, 0, 0, 1, 0, 0, 0, 1]); for (let i = 1; i < NB; i++) { A[i * BF + 7] = A[i * BF + 15] = A[i * BF + 19] = 1; }
    this.buf = new THREE.StorageBufferAttribute(A, 4); be.createStorageAttribute(this.buf); this.gb = be.get(this.buf).buffer; this.gm = mk(NB * MF * 4); this.gg = mk(NG * GF * 4); this.gp = mk(PW * PH * 4); this.gu = mk(80 + 32 + NH * 32 + 48, GPUBufferUsage.UNIFORM | GPUBufferUsage.COPY_DST);
    this.W = new Float32Array(SLICE * MF); this.G = new Float32Array(NG * GF); this.ud = new ArrayBuffer(80 + 32 + NH * 32 + 48); this.pond = new Float32Array(16).fill(-1e3); this.rising = false; this.uf = new Float32Array(this.ud); this.ui = new Uint32Array(this.ud); this.hits = []; this.groups = []; this.gfree = []; this.w0 = this.wn = 0; this.top = ID0; this.end = NB; this.t = 0; this.till = 1; this.dirty = 0; this.deck = [1e3, -1e3]; this.tick = 1; this.fired = new Uint32Array(8); this.jobs = 0;
    const n = storage(this.buf, 'vec4', NB * 5).toReadOnly(), at = (name, id = attribute(name, 'uint').mul(5)) => ({ P: n.element(id), Q: n.element(id.add(1)), P0: n.element(id.add(2)), Q0: n.element(id.add(3)), O: n.element(id.add(4)) });
    // 四種外觀:木石布草(頂點共用原本的網格)、一片片的瓦、遠看的瓦面,各配一個投影用的
    const E = at('pid'), mv = (e, p) => e.P.xyz.add(wRot({ q: e.Q, v: p.sub(e.O.xyz) }).mul(e.P.w)), pv = (e, p) => e.P0.xyz.add(wRot({ q: e.Q0, v: p.sub(e.O.xyz) }).mul(e.P0.w));
    this.mat = staticMaterial(S.ground, { doubleSide: true, moving: true, xf: { pos: p => mv(E, p), nrm: v => wRot({ q: E.Q, v }), tint: E.O.w, prev: p => pv(E, p) } }); this.mat.name = 'ruin'; this.dep = this.mat.userData.depth;
    { const m = this.tile = new THREE.NodeMaterial(); m.name = 'ruinTile'; m.lights = m.fog = false; m.side = THREE.DoubleSide; const e = at('iP'), a = attribute('iA', 'vec4'), q = attribute('iQ', 'vec4'), L = a.xyz.add(wRot({ q, v: positionGeometry })), wp = mv(e, L); m.vertexNode = clipOf(wp); const nn = varying(wRot({ q: e.Q, v: wRot({ q, v: normalGeometry }) })), cell = varying(attribute('iC', 'vec2')).setInterpolation('flat'), k = varying(attribute('ka', 'float')), col = wTileC({ cell, P: varying(L), up: nn.y }).toVar(); m.fragmentNode = lit({ wp, prev: pv(e, L), albedo: col.xyz.mul(k.mul(0.75).add(0.25)), rough: col.w, normal: nn, ao: k.mul(0.7).add(0.3), flip: true }); this.tileDep = depthMaterial(clipOf(mix(e.O.xyz, wp, float(attribute('iP', 'uint')).min(1))), { side: THREE.DoubleSide }); }   // 還在原位的瓦不另外投影(跟平常一樣)
    { const m = this.lo = new THREE.NodeMaterial(); m.name = 'ruinLo'; m.lights = m.fog = false; m.side = THREE.DoubleSide; const wp = mv(E, positionGeometry); m.vertexNode = clipOf(wp); const s = wTileL({ uv: varying(attribute('uv', 'vec2')), n0: varying(wRot({ q: E.Q, v: normalGeometry })), P: varying(wp), L: varying(positionGeometry) }).toVar(); m.fragmentNode = lit({ wp, prev: pv(E, positionGeometry), albedo: s.element(0), normal: s.element(1), rough: s.element(2).x, ao: s.element(2).y }); }
    // 水在哪裡(半公尺一格):河、溪、護城河,加上後來灌進坑裡的
    const W = this.wet = new Uint8Array(PW * PH), G = S.ground; for (let j = 0; j < PH; j++) for (let i = 0; i < PW; i++) if (G.y(MAP.x0 + (i + 0.5) / 2, MAP.z0 + (j + 0.5) / 2) < -0.12) W[j * PW + i] = 255; this.wet0 = W.slice(); this.tw = dev.createTexture({ size: [PW, PH], format: 'r8unorm', usage: GPUTextureUsage.TEXTURE_BINDING | GPUTextureUsage.COPY_DST }); this.sendWet();
    this.tf = dev.createTexture({ size: [120, 972], format: 'r32float', usage: GPUTextureUsage.TEXTURE_BINDING | GPUTextureUsage.COPY_DST });
    const md = dev.createShaderModule({ code: WGSL }), lay = dev.createBindGroupLayout({ entries: [[0, { buffer: { type: 'uniform' } }], [1, { buffer: { type: 'storage' } }], [2, { buffer: { type: 'storage' } }], [3, { buffer: { type: 'read-only-storage' } }], [4, { buffer: { type: 'storage' } }], [5, { texture: { sampleType: 'float' } }], [6, { sampler: {} }], [7, { texture: { sampleType: 'unfilterable-float' } }], [8, { texture: { sampleType: 'unfilterable-float' } }]].map(([binding, o]) => ({ binding, visibility: GPUShaderStage.COMPUTE, ...o })) }); this.lay = lay; this.pipe = dev.createComputePipeline({ layout: dev.createPipelineLayout({ bindGroupLayouts: [lay] }), compute: { module: md, entryPoint: 'main' } }); this.smp = dev.createSampler({ magFilter: 'linear', minFilter: 'linear' });
  }
  #bind() { const b = r => ({ buffer: r }), h = this.be.get(this.S.ground.heightTex)?.texture; if (!h) return null; if (this.bgH !== h) { this.bgH = h; this.bg = this.dev.createBindGroup({ layout: this.lay, entries: [b(this.gu), b(this.gb), b(this.gm), b(this.gg), b(this.gp), h.createView(), this.smp, this.tw.createView(), this.tf.createView()].map((resource, binding) => ({ binding, resource })) }); } return this.bg; }
  sendWet(x0 = 0, z0 = 0, w = PW, h = PH) { this.dev.queue.writeTexture({ texture: this.tw, origin: [x0, z0] }, this.wet, { offset: z0 * PW + x0, bytesPerRow: PW, rowsPerImage: PH }, [w, h]); }
  sendFort() { const B = this.S.bastion; if (B) this.dev.queue.writeTexture({ texture: this.tf }, B.T, { bytesPerRow: 480, rowsPerImage: 972 }, [120, 972]); }
  // 這裡的水面多高(沒水是 -1000):255 是河、溪、護城河,1~15 是正在進水的坑
  level(x, z) { const i = floor((x - MAP.x0) * 2), j = floor((z - MAP.z0) * 2); if (i < 0 || j < 0 || i >= PW || j >= PH) return -1e3; const c = this.wet[j * PW + i]; return c > 127 ? 0 : c ? this.pond[c] : -1e3; }
  isWet(x, z) { const y = this.level(x, z); return y > -0.001 || y > -90 && y > this.S.ground.y(x, z) + 0.1; }

  // ───── 擺好 ─────
  get room() { return this.end - this.top; }
  alloc(n = 1) { if (this.top + n > this.end) return 0; const i = this.top; this.top += n; return i; }
  // 從尾端切一段下來,復原也不收回(城樓用)
  reserve(n) { this.end -= n; return this.end; }
  job() { const j = this.jobs++ & 127;   // 128 以上保留給「還不知道哪一顆」的
     this.fired[j >> 5] &= ~(1 << (j & 31)); return j; }
  // o:{ c 支點(幾何裡的位置,多半就是原位), h 半長(長到短), x 外框的朝向, v, w, drag, wood, j 第幾場, delay, e 彈性, tint, g 群組, role, st, p q 不在原位時給 }
  put(i, o) {
    if (this.wn === SLICE || (this.wn && i !== this.w0 + this.wn)) this.send(); if (!this.wn) this.w0 = i; const k = this.wn++ * MF, W = this.W, A = this.A, a = i * BF, c = o.c, h = o.h, x = o.x ?? QI, v = o.v ?? Z3, w = o.w ?? Z3, p = o.p ?? c, q = o.q ?? QI, al = o.st ? 1 : 0;
    A[a] = A[a + 8] = p[0]; A[a + 1] = A[a + 9] = p[1]; A[a + 2] = A[a + 10] = p[2]; A[a + 3] = A[a + 11] = al; for (let j = 0; j < 4; j++) A[a + 4 + j] = A[a + 12 + j] = q[j]; A[a + 16] = c[0]; A[a + 17] = c[1]; A[a + 18] = c[2]; A[a + 19] = o.tint ?? 1;
    W[k] = v[0]; W[k + 1] = v[1]; W[k + 2] = v[2]; W[k + 3] = o.st ?? 0; W[k + 4] = w[0]; W[k + 5] = w[1]; W[k + 6] = w[2]; W[k + 7] = o.drag ?? 0.2; W[k + 8] = max(0.01, h[0]); W[k + 9] = max(0.01, h[1]); W[k + 10] = max(0.008, h[2]); W[k + 11] = o.wood ? 1 : 0; for (let j = 0; j < 4; j++) W[k + 12 + j] = x[j]; W[k + 16] = c[0]; W[k + 17] = c[1]; W[k + 18] = c[2]; W[k + 19] = o.g ? o.g * 4 + (o.role ?? 0) : 0; W[k + 20] = o.delay ?? 0; W[k + 21] = 0; W[k + 22] = o.e ?? 0.2; W[k + 23] = o.j ?? 255;
  }
  send() { if (!this.wn) return; const Q = this.dev.queue; Q.writeBuffer(this.gb, this.w0 * BF * 4, this.A, this.w0 * BF, this.wn * BF); Q.writeBuffer(this.gm, this.w0 * MF * 4, this.W, 0, this.wn * MF); this.wn = 0; }
  // 交給處理器自己算的那幾件:顯示卡不碰,每幀把位置與朝向送過去。fresh:讓「上一幀」等於現在
  ext(i) { this.dev.queue.writeBuffer(this.gm, i * MF * 4 + 12, EXTF); }
  pose(i, x, y, z, a, b, c, d, fresh) { const A = this.A, o = i * BF; if (!fresh) for (let j = 0; j < 8; j++) A[o + 8 + j] = A[o + j]; A[o] = x; A[o + 1] = y; A[o + 2] = z; A[o + 4] = a; A[o + 5] = b; A[o + 6] = c; A[o + 7] = d; A[o + 3] = A[o + 11] = 1; if (fresh) for (let j = 0; j < 8; j++) A[o + 8 + j] = A[o + j]; this.dev.queue.writeBuffer(this.gb, o * 4, A, o, BF - 4); }
  // 群組:整片一起動的狀態由處理器積分,每幀送一次。1 號起;0 號代表沒有
  group(o) { const i = this.gfree.pop() ?? this.groups.length + 1; if (i >= NG) return null; const g = { id: i, kind: 1, q: [0, 0, 0, 1], piv: [0, 0, 0], t: [0, 0, 0], he: 0, ax: [1, 0, 0], a: 0, v: [0, 0, 0], wa: 0, ...o }; this.groups[i - 1] = g; this.#sendG(g); return g; }
  #sendG(g) { const o = g.id * GF, F = this.G; F.set(g.q, o); F.set(g.piv, o + 4); F[o + 7] = g.kind; F.set(g.t, o + 8); F[o + 11] = g.he; F.set(g.ax, o + 12); F[o + 15] = g.a; F.set(g.v, o + 16); F[o + 19] = g.wa; this.dev.queue.writeBuffer(this.gg, o * 4, F, o, GF); }

  // 整片一起垮的狀態:f:{ g 群組, big 整座傾倒(否則往下掉), hold 先晃幾秒, tilt, smp 抽樣的幾件 [x, y, z, 半高] }。碰到底的夠多就叫 crash
  slide(f, dt, crash) {
    const S = this.S, G = S.ground, B = S.bastion, g = f.g, late = max(0, f.t - f.hold); f.t += dt; if (f.t < f.hold) { g.a = 0.012 * sin(f.t * 9) * Math.exp(-f.t * 1.2) + (f.big ? 0.045 : 0.012) * (f.t / f.hold) ** 2; g.wa = f.big ? 0.09 * f.t / f.hold : 0; } else if (f.big) { g.wa += (9.81 / 5.6) * sin(g.a + 0.05) * dt; g.a += g.wa * dt; if (late > 0.7) g.v[1] -= 3.4 * dt; g.t[1] += g.v[1] * dt; } else { g.v[1] -= 9.81 * dt; g.t[1] += g.v[1] * dt; g.wa += f.tilt * dt * 2; g.a += g.wa * dt; }
    const s = sin(g.a / 2), q = g.q = [g.ax[0] * s, 0, g.ax[2] * s, cos(g.a / 2)]; let hit = 0, x = 0, y = 0, z = 0; if (f.t > f.hold) f.smp = f.smp.filter(p => { const v = spin(q, [p[0] - g.piv[0], p[1] - g.piv[1], p[2] - g.piv[2]]), X = g.piv[0] + v[0], Y = g.piv[1] + v[1] + g.t[1], Z = g.piv[2] + v[2], h = max(G.y(X, Z), B?.height(X, Z) ?? -9); if (Y - max(p[3] * 0.6, 0.1) > h + 0.1) return true; hit++; x += X; y += h; z += Z; return false; }); if (hit) crash?.(x / hit, y / hit, z / hit, hit * 14, f); this.till = max(this.till, this.t + 9); if (f.t > f.hold + 7) { g.live = false; this.gfree.push(g.id); return false; } return true;
  }

  // ───── 撞擊 ─────
  // 這一場的都活過來;爆心附近先前的碎片再掀一次
  fire(j, c = null, R = 0, power = 1, pit = 0, secs = 16) { this.fired[j >> 5] |= 1 << (j & 31); if (c && this.hits.length < NH) this.hits.push([c.x, c.y, c.z, R, power, pit, j, 0]); this.till = max(this.till, this.t + secs); this.dirty = 3; }
  // 地形變了:這一帶原本堆高的不算數,懸空的重新落下
  dig(x, z, r) { const i0 = max(0, floor((x - r - MAP.x0) * 2)), i1 = min(PW, ceil((x + r - MAP.x0) * 2)), j0 = max(0, floor((z - r - MAP.z0) * 2)), j1 = min(PH, ceil((z + r - MAP.z0) * 2)), O = this.zero ??= new Uint32Array(PW); for (let j = j0; j < j1; j++) this.dev.queue.writeBuffer(this.gp, (j * PW + i0) * 4, O, 0, i1 - i0); this.dirty = 4; this.till = max(this.till, this.t + 8); }
  step(dt) {
    const F = this.uf, I = this.ui, S = this.S; for (const g of this.groups) if (g?.live) this.#sendG(g); if (this.t > this.till && !this.hits.length) return; if (this.top <= ID0 && this.end === NB) return; const bg = this.#bind(); if (!bg) return; dt = min(dt, 0.034); this.t += dt; this.tick = (this.tick * 16807) % 2147483647; const film = S.rigOff && S.doom?.busy, c = S.camera.position;
    const n = this.end < NB ? NB : this.top; I[0] = n; I[1] = this.hits.length; I[2] = this.dirty > 0 ? 1 : 0; I[3] = this.tick % 100000 + 20; F[4] = dt; F[5] = this.t; F[8] = c.x; F[9] = c.y; F[10] = c.z; F[11] = film ? 1 : 0; F[12] = this.deck[0]; F[13] = this.deck[1]; I.set(this.fired, 16); F[6] = this.rising ? 1 : 0; this.hits.forEach((h, k) => F.set(h, 24 + k * 8)); F.set(this.pond, 24 + NH * 8); this.dev.queue.writeBuffer(this.gu, 0, this.ud);
    const e = this.dev.createCommandEncoder(), p = e.beginComputePass(); p.setPipeline(this.pipe); p.setBindGroup(0, bg); p.dispatchWorkgroups(ceil(n / 64)); p.end(); this.dev.queue.submit([e.finish()]); this.hits.length = 0; if (this.dirty) this.dirty--; }
  clear() { this.top = ID0; this.wn = 0; this.till = this.t + 0.2; this.hits.length = 0; this.fired.fill(0); this.groups.length = 0; this.gfree.length = 0; this.deck = [1e3, -1e3]; const e = this.dev.createCommandEncoder(); e.clearBuffer(this.gp); e.clearBuffer(this.gm, 0, this.end * MF * 4); this.dev.queue.submit([e.finish()]); this.pond.fill(-1e3); this.rising = false; if (this.wetOn) { this.wet.set(this.wet0); this.sendWet(); this.wetOn = false; } }
}
const spin = (q, v) => { const [x, y, z, w] = q, tx = 2 * (y * v[2] - z * v[1]), ty = 2 * (z * v[0] - x * v[2]), tz = 2 * (x * v[1] - y * v[0]); return [v[0] + w * tx + y * tz - z * ty, v[1] + w * ty + z * tx - x * tz, v[2] + w * tz + x * ty - y * tx]; };
const QI = [0, 0, 0, 1], Z3 = [0, 0, 0], EXTF = new Float32Array([S0.EXT]);

// ───── 幾何 ─────
// 切開的大件、土石、船板:頂點先寫進一份共用的草稿(世界座標),算完才切成剛好大小的網格
const F16 = globalThis.Float16Array ?? Float32Array;
export class Shards {
  constructor(rub) { this.rub = rub; this.cap = 0; this.#grow(1 << 16); this.I = new Uint32Array(3 << 16); this.nv = this.ni = 0; }
  #grow(n) { const c = max(n, this.cap * 2), g = (A, T, k) => { const B = new T(c * k); if (A) B.set(A); return B; }; this.P = g(this.P, Float32Array, 3); this.N = g(this.N, Int8Array, 4); this.U = g(this.U, F16, 2); this.C = g(this.C, Uint8Array, 4); this.M = g(this.M, Uint8Array, 4); this.D = g(this.D, Uint32Array, 1); this.cap = c; }
  begin() { this.nv = this.ni = 0; return this; }
  need(v, i) { if (this.nv + v > this.cap) this.#grow(this.nv + v); if (this.ni + i > this.I.length) { const B = new Uint32Array(max(this.I.length * 2, this.ni + i)); B.set(this.I); this.I = B; } }
  v(x, y, z, nx, ny, nz, u, w, r, g, b, a, lay, pid) { const i = this.nv++, p = i * 3, q = i * 4; this.P[p] = x; this.P[p + 1] = y; this.P[p + 2] = z; this.N[q] = nx * 127; this.N[q + 1] = ny * 127; this.N[q + 2] = nz * 127; this.U[i * 2] = u; this.U[i * 2 + 1] = w; this.C[q] = min(255, r); this.C[q + 1] = min(255, g); this.C[q + 2] = min(255, b); this.C[q + 3] = a; this.M[q] = lay; this.D[i] = pid; return i; }
  t(a, b, c) { const I = this.I; I[this.ni++] = a; I[this.ni++] = b; I[this.ni++] = c; }
  q(a, b, c, d) { this.t(a, b, c); this.t(a, c, d); }
  // 切成網格放進場景。沒有東西就回傳 null。free:three.js 會在共用的材質上掛監聽,一直記著拿掉的網格,所以要把陣列清空,不然每一場漏幾十 MB
  commit() { const { rub, nv, ni } = this, { S } = rub; if (!ni) return null; const g = new THREE.BufferGeometry(), A = (k, a, s, n) => g.setAttribute(k, new THREE.BufferAttribute(a, s, n)); A('position', this.P.slice(0, nv * 3), 3, false); A('normal', this.N.slice(0, nv * 4), 4, true); A('uv', this.U.slice(0, nv * 2), 2, false); A('color', this.C.slice(0, nv * 4), 4, true); A('mat', this.M.slice(0, nv * 4), 4, true); A('pid', this.D.slice(0, nv), 1, false); g.setIndex(new THREE.BufferAttribute(this.I.slice(0, ni), 1)); const m = pair(S, g, rub.mat, rub.dep, 0); m.free = () => { S.scene.remove(m.main); S.casters.remove(m.cast); g.dispose(); for (const a of [g.index, ...Object.values(g.attributes)]) a.array = new a.array.constructor(0); }; m.nv = nv; return m; }
}
export function pair(S, g, mat, dep, layer = 0, castLayer = layer) { const mk = (m, sc, l) => { const o = new THREE.Mesh(g, m); o.frustumCulled = false; o.matrixAutoUpdate = false; if (l) o.layers.set(l); sc.add(o); return o; }; return { g, main: mk(mat, S.scene, layer), cast: mk(dep, S.casters, castLayer) }; }

// 一塊合併網格的「會動的那一份」:頂點共用,多一個「第幾件」,索引只放已經離開原位的三角形
export class Twin {
  constructor(rub, part) {
    const { S } = rub, g0 = part.geo, lo = part.kind === 'lo', fine = part.kind === 'fine', nv = g0.attributes.position.count, mk = () => { const g = new THREE.BufferGeometry(); for (const k of lo ? ['position', 'normal', 'uv'] : ['position', 'normal', 'uv', 'color', 'mat']) g.setAttribute(k, g0.attributes[k]); g.setAttribute('pid', this.pid); g.setIndex(new THREE.BufferAttribute(new Uint32Array(g0.index.count), 1)); g.setDrawRange(0, 0); return g; };
    this.rub = rub; this.part = part; this.pid = new THREE.BufferAttribute(new Uint32Array(nv), 1); const g = this.g = mk(), o = pair(S, g, lo ? rub.lo : rub.mat, rub.dep, fine ? 1 : 0, fine ? 3 : 0); this.main = o.main; this.cast = o.cast; this.fine = fine; this.ni = 0; this.sent = 0; this.a = 1e9; this.b = -1; this.main.visible = this.cast.visible = false; part.tw = this;
  }
  // 第 k 件歸 id 這個剛體
  add(k, id) { const { part: p } = this; this.pid.array.fill(id, p.v0[k], p.v1[k] + 1); this.a = min(this.a, p.v0[k]); this.b = max(this.b, p.v1[k]); const I = p.geo.index.array, a = p.t0[k] * 3, e = p.t1[k] * 3 + 3; this.g.index.array.set(I.subarray(a, e), this.ni); this.ni += e - a; }
  tri(x, y, z) { const I = this.g.index.array; I[this.ni++] = x; I[this.ni++] = y; I[this.ni++] = z; }
  own(v, id) { this.pid.array[v] = id; if (v < this.a) this.a = v; if (v > this.b) this.b = v; }
  send() { const { be, dev } = this.rub, Q = dev.queue, put = (at, a, n) => { const b = be.get(at).buffer; if (b && n > 0) Q.writeBuffer(b, a * 4, at.array, a, n); }; if (this.b >= this.a) put(this.pid, this.a, this.b - this.a + 1); put(this.g.index, this.sent, this.ni - this.sent); this.sent = this.ni; this.a = 1e9; this.b = -1; this.g.setDrawRange(0, this.ni); this.main.visible = this.cast.visible = this.ni > 0; }
  clear() { this.ni = this.sent = 0; this.a = 1e9; this.b = -1; this.g.setDrawRange(0, 0); this.main.visible = this.cast.visible = false; }
}
