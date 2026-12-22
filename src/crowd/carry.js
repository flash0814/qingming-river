// 手上、肩上、頭上的東西。先照指定的動作算出那隻手(或肩、頭)當時的姿勢,把道具擺成該有的方向,再綁在骨頭上跟著動。
import * as THREE from 'three/webgpu';
import { CARRY, attachCarry } from '../world/props.js';
import { Geo } from '../world/kit.js';
import { staticMaterial } from '../core/materials.js';

const V = (x = 0, y = 0, z = 0) => new THREE.Vector3(x, y, z), E = (x = 0, y = 0, z = 0) => new THREE.Quaternion().setFromEuler(new THREE.Euler(x, y, z, 'YXZ')), ONE = V(1, 1, 1);
// 動作某一幀,骨頭把綁定座標帶到哪裡
function boneAt(model, clip, f, bone) { const c = model.clips[clip], b = model.boneIndex[bone], k = ((c.start + ((Math.round(f) % c.count) + c.count) % c.count) * model.nb + b) * 8, A = model.anim; return new THREE.Matrix4().compose(V(A[k + 4], A[k + 5], A[k + 6]), new THREE.Quaternion(A[k], A[k + 1], A[k + 2], A[k + 3]).normalize(), ONE); }
const bindPos = (m, b) => V().setFromMatrixPosition(m.bones[m.boneIndex[b]].bind);
// 握點:手腕到指節的中間,往掌心側移一點
function gripBind(m, s) { const h = bindPos(m, 'hand.' + s), f = bindPos(m, 'f1.' + s), g = bindPos(m, 'f2.' + s); return h.lerp(f, 0.82).lerp(g, 0.28); }

// 每樣東西:clip 對位用的動作;bone 綁在哪;at(model, clip) → { p, q } 道具原點在模型空間的位置與朝向
const pose = {
  hand: (s, q = E(), d = V()) => (m, c) => { const n = m.clips[c].count, p = V(), g = gripBind(m, s); for (let i = 0; i < 8; i++) p.add(g.clone().applyMatrix4(boneAt(m, c, i * n / 8, 'hand.' + s))); const mid = boneAt(m, c, 0, 'hand.' + s); return { p: g.clone().applyMatrix4(mid).add(d), q, f: 0 }; },
  pole: (m, c) => { const b = bindPos(m, 'uparm.R'), M = boneAt(m, c, 0, 'chest'), p = V(b.x * 0.62, b.y + 0.085 * m.meta.height / 1.68, b.z + 0.01).applyMatrix4(M); return { p, q: E(), f: 0 }; },
  back: (m, c) => { const b = bindPos(m, 'chest'), k = m.meta.height / 1.68, M = boneAt(m, c, 0, 'chest'); return { p: V(0, b.y + 0.12 * k, b.z - 0.115 * k).applyMatrix4(M), q: new THREE.Quaternion().setFromRotationMatrix(M), f: 0 }; },
  head: (m, c) => { const M = boneAt(m, c, 0, 'head'); return { p: V(0, m.meta.height + 0.012, bindPos(m, 'head').z).applyMatrix4(M), q: E(), f: 0 }; },
  hips: (m, c) => { const b = bindPos(m, 'hips'); return { p: V(-0.15, b.y + 0.08, b.z + 0.10), q: E(), f: 0 }; },
};
export const HOLD = {
  poleBaskets: ['pole', 'chest', pose.pole], poleBuckets: ['pole', 'chest', pose.pole], poleWood: ['pole', 'chest', pose.pole], poleFood: ['pole', 'chest', pose.pole], sackShoulder: ['sack', 'chest', (m, c) => { const r = pose.pole(m, c); r.p.y += 0.02; r.p.x += 0.02; return r; }],
  bundleBack: ['walk', 'chest', pose.back], monkPack: ['walk', 'chest', pose.back], trayHead: ['headload', 'head', pose.head], balloonGourd: ['walk', 'hips', pose.hips],
  basketArm: ['walk', 'hand.L', pose.hand('L')], boxHand: ['walk', 'hand.R', pose.hand('R')], bucketHand: ['walk', 'hand.R', pose.hand('R')], lanternHand: ['lead', 'hand.R', pose.hand('R')], standArm: ['walk', 'hand.L', pose.hand('L', E(), V(0, 0.36, -0.05))],
  fanFold: ['walk_fan', 'hand.R', pose.hand('R', E(-0.5, 0.5, 0))], fanRound: ['walk_fan', 'hand.R', pose.hand('R', E(-0.35, 0.5, 0))], umbrellaOpen: ['walk_umbrella', 'hand.R', pose.hand('R', E(0.10, 0, 0.06))], umbrellaShut: ['walk', 'hand.R', pose.hand('R')], cane: ['walk_staff', 'hand.R', pose.hand('R')], poleLong: ['walk_staff', 'hand.R', pose.hand('R')], stickShort: ['stand_staff', 'hand.R', pose.hand('R')],
  // 撐船的長篙:沿兩手的連線,從右手往水裡斜插
  puntPole: ['punt', 'hand.R', (m, c) => { const a = gripBind(m, 'R').applyMatrix4(boneAt(m, c, 0, 'hand.R')), b = gripBind(m, 'L').applyMatrix4(boneAt(m, c, 0, 'hand.L')); return { p: a.clone().lerp(b, 0.5).addScaledVector(a.clone().sub(b).normalize(), -0.9), q: new THREE.Quaternion().setFromUnitVectors(V(0, 1, 0), a.clone().sub(b).normalize()), f: 0 }; }],
  whip: ['lead', 'hand.R', pose.hand('R', E(-0.6, 0, 0))], rein: ['lead', 'hand.R', pose.hand('R')], bowlHand: ['tray', 'hand.R', pose.hand('R', E(), V(0, 0.03, 0))], cup: ['drink', 'hand.R', pose.hand('R', E(), V(0, 0.02, 0))], book: ['stand_fold', 'hand.R', pose.hand('R', E(-0.5, 0, 0), V(0.05, 0.02, 0.05))], pinwheel: ['walk', 'hand.R', pose.hand('R', E(0.4, 0, 0))],
  hammer: ['hammer', 'hand.R', pose.hand('R', E(0.5, 0, 0))], mallet: ['hammer', 'hand.R', pose.hand('R', E(0.5, 0, 0))], axe: ['chop', 'hand.R', pose.hand('R', E(0.6, 0, 0))], cleaver: ['cut', 'hand.R', pose.hand('R', E(1.2, 0, 0))], saw: ['saw', 'hand.R', pose.hand('R', E(0.2, 0, 0))], broomHand: ['sweep', 'hand.R', pose.hand('R', E(-0.35, 0, 0))], ladle: ['knead', 'hand.R', pose.hand('R', E(-0.3, 0, 0))], bowHand: ['stand_fan', 'hand.R', pose.hand('R')],
};
// 五公尺多的竹篙,原點在握處
function puntPole(S, crowd, capacity) { const g = new Geo(5); g.mat('bamboo', [0.92, 0.80, 0.58], 0.1); g.pole(V(0, -3.3, 0), V(0.02, 2.5, 0.01), 0.030, 0.021, { seg: 7, wob: 0.5 }); crowd.attachType('puntPole', g.geometry(), xf => staticMaterial(S.ground, { xf }), { far: 130, capacity }); }
const CLIP = { tray: ['tray', 'walk'], pole: ['pole', 'walk'], sack: ['sack', 'walk'], lead: ['lead', 'walk'] };

export class Carry {
  constructor(S, people) { this.S = S; this.people = people; this.off = new Map(); this.reg = new Set(); this.cap = { poleBaskets: 90, poleBuckets: 50, poleWood: 50, poleFood: 50, sackShoulder: 60, bundleBack: 90, basketArm: 90, cane: 90, umbrellaOpen: 50, fanRound: 60, fanFold: 60, whip: 40, poleLong: 60, hammer: 60, mallet: 40, cleaver: 40, ladle: 60, lanternHand: 90 }; }
  // 讓 folk 拿著 name;clip 省略時用該物的標準動作
  give(folk, name, { clip = null, tint = 1, turn = 0, lift = 0 } = {}) {
    const h = HOLD[name]; if (!h) throw new Error('沒有拿法 ' + name); const c = folk.c, m = c.model, k0 = m.name + '|' + name; let use = clip ?? h[0]; if (!m.clips[use]) use = (CLIP[use] ?? ['walk']).find(n => m.clips[n]) ?? 'stand';
    if (!this.reg.has(k0)) { if (name === 'puntPole') puntPole(this.S, c, 60); else attachCarry(this.S, c, [name], { lod: 0, capacity: this.cap[name] ?? 40 }); this.reg.add(k0); }
    const key = `${k0}|${use}|${turn}|${lift}`; let O = this.off.get(key); if (!O) { const r = h[2](m, use), D = new THREE.Matrix4().compose(r.p.add(V(0, lift, 0)), turn ? r.q.clone().premultiply(E(0, turn, 0)) : r.q, ONE); O = boneAt(m, use, r.f, h[1]).invert().multiply(D); this.off.set(key, O); }
    if (c.att.get(name).list.length >= (this.cap[name] ?? 40)) return folk; return folk.hold(name, h[1], O, tint);
  }
}
export const CARRY_NAMES = Object.keys(CARRY);
