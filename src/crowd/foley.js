// 對得上動作的聲音:近處的人踩下去、錘落下、鋸來回的那一幀才出聲。遠處交給聲場自己的底聲。
const KIND = { step: ['step', 9, 0.75], hammer: ['nail', 34, 1], chop: ['chop', 34, 1], saw: ['saw', 30, 0.9], sweep: ['sweep', 24, 0.9], cut: ['chop', 20, 0.45] };

// 動作捕捉的敲打沒有標記:從右手的軌跡找出落點(錘、斧、刀看最低點;鋸、掃看前後兩端)
function strikes(m, name) {
  const c = m.clips[name], b = m.boneIndex['hand.R'], A = m.anim, g = m.bones[b].bind.elements, n = c.count, Y = [], Z = []; for (let f = 0; f < n; f++) { const k = ((c.start + f) * m.nb + b) * 8, [x, y, z, w] = [A[k], A[k + 1], A[k + 2], A[k + 3]], [px, py, pz] = [g[12], g[13], g[14]], ix = w * px + y * pz - z * py, iy = w * py + z * px - x * pz, iz = w * pz + x * py - y * px, iw = -x * px - y * py - z * pz; Y.push(iy * w + iw * -y + iz * -x - ix * -z + A[k + 5]); Z.push(iz * w + iw * -z + ix * -y - iy * -x + A[k + 6]); }
  const V = name === 'saw' || name === 'sweep' ? Z : Y, lo = Math.min(...V), hi = Math.max(...V), out = [], ends = name === 'saw'; let last = -99; for (let f = 0; f < n; f++) { const a = V[(f - 2 + n) % n], v = V[f], d = V[(f + 2) % n], low = v <= a && v < d && v < lo + (hi - lo) * 0.35, top = ends && v >= a && v > d && v > hi - (hi - lo) * 0.35; if ((low || top) && f - last > 8) { out.push([f, name]); last = f; } } if (out.length > 1 && out[0][0] + n - out[out.length - 1][0] < 9) out.pop(); return out;
}

export class Foley {
  constructor(S, life) { this.S = S; this.crowds = Object.values(life.people.crowd); for (const c of this.crowds) for (const n of ['hammer', 'chop', 'saw', 'sweep', 'cut']) if (c.model.clips[n] && !c.model.clips[n].events?.length) c.model.clips[n].events = strikes(c.model, n); this.near = life.world?.emitters.filter(e => ['carpenter', 'butcher', 'sweep'].includes(e.kind)).map(e => [e, e.gain]) ?? []; }
  update() {
    const s = this.S.sound; if (!s?.on) return; const p = this.S.camera.position; for (const [e, g] of this.near) e.gain = Math.hypot(e.x - p.x, e.z - p.z) < 30 ? 0 : g;   // 走近了就改由動作出聲
    for (const c of this.crowds) for (let i = 0; i < c.n; i++) { const o = c.items[i], a = o.a; if (o.hide || !a || !a.c.events?.length) continue; const f = a.t, q = o.pc === a.c ? o.pf : f; o.pc = a.c; o.pf = f; const dx = o.x - p.x, dz = o.z - p.z, d2 = dx * dx + dz * dz; if (d2 > 1160 || a.rate < 0.2) continue; for (const [e, k] of a.c.events) { const K = KIND[k]; if (!K || d2 > K[1] * K[1]) continue; if (f >= q ? q <= e && f > e : e >= q || e < f) s.hit(K[0], o.x, o.y + (k === 'step' ? 0 : 0.8), o.z, K[2]); } }
  }
}
