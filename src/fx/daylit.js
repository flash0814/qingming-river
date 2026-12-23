// 房子沒了,天光就照得進來:把進場時烘好的「看得到多少天」與「燈火」那兩張立體貼圖,在夷平的範圍改成空曠、熄燈。
//   const b = daylit.open(x, z, r, 1);   // 回傳復原函式
import { env, lampTex, visTex } from '../core/shade.js';

const { min, max, floor, ceil, hypot } = Math, sm = (a, b, x) => { const t = max(0, min(1, (x - a) / (b - a))); return t * t * (3 - 2 * t); };

export class Daylit {
  constructor(S) { this.S = S; }
  // k(x, z) → 這一柱空曠到幾成。r 只是範圍
  open(x, z, r, k, lamps = true) {
    const im = visTex.value?.image; if (!env.visOn.value || !im?.data) return () => {}; const { width: W, height: Y, depth: D, data: V } = im, a = env.visMin.value, b = env.visSize.value, cx = b.x / W, cz = b.z / D, i0 = max(0, floor((x - r - a.x) / cx)), i1 = min(W, ceil((x + r - a.x) / cx)), j0 = max(0, floor((z - r - a.z) / cz)), j1 = min(D, ceil((z + r - a.z) / cz)), w = i1 - i0, d = j1 - j0; if (w <= 0 || d <= 0) return () => {};
    const L = lampTex.value?.image?.data, n = w * Y * d, v0 = new Uint8Array(n * 4), l0 = L ? new Uint16Array(n * 4) : null; let q = 0; for (let j = j0; j < j1; j++) for (let y = 0; y < Y; y++) { const o = ((j * Y + y) * W + i0) * 4; v0.set(V.subarray(o, o + w * 4), q); l0?.set(L.subarray(o, o + w * 4), q); q += w * 4; }
    for (let j = j0; j < j1; j++) for (let i = i0; i < i1; i++) { const e = k(a.x + (i + 0.5) * cx, a.z + (j + 0.5) * cz); if (e <= 0) continue; for (let y = 0; y < Y; y++) { const o = ((j * Y + y) * W + i) * 4, m = V[o + 3], t = max(m, 245 * e), f = max(e * (1 - m / 255), 0); V[o] += (127.5 - V[o]) * f; V[o + 1] += (191 - V[o + 1]) * f; V[o + 2] += (127.5 - V[o + 2]) * f; V[o + 3] = t; if (L && lamps && e > 0.4) L[o] = L[o + 1] = L[o + 2] = 0; } }
    const send = () => { const be = this.S.renderer.backend, put = (t, A, by) => { const g = be.get(t).texture; if (g) be.device.queue.writeTexture({ texture: g, origin: [i0, 0, j0] }, A, { offset: (j0 * Y * W + i0) * by, bytesPerRow: W * by, rowsPerImage: Y }, [w, Y, d]); }; put(visTex.value, V, 4); if (L) put(lampTex.value, L, 8); }; send();
    return () => { let q = 0; for (let j = j0; j < j1; j++) for (let y = 0; y < Y; y++) { const o = ((j * Y + y) * W + i0) * 4; V.set(v0.subarray(q, q + w * 4), o); L?.set(l0.subarray(q, q + w * 4), o); q += w * 4; } send(); };
  }
  // 一顆砸平的一圈,連同垮掉的那幾棟
  blast(c, R, houses) { const r = max(R * 1.2, ...houses.map(h => hypot(h.x - c.x, h.z - c.z) + 8)); return this.open(c.x, c.z, r, (x, z) => { let e = sm(R * 1.15, R * 0.85, hypot(x - c.x, z - c.z)); if (e < 0.9) for (const h of houses) { const dx = x - h.x, dz = z - h.z; if (Math.abs(dx * h.c - dz * h.s) < h.w / 2 + 1 && Math.abs(dx * h.s + dz * h.c) < h.d / 2 + 1) e = max(e, 0.85 * h.open); } return e; }); }
}
