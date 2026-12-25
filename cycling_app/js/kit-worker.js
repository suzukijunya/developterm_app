// 街の建物の細部(窓枠・ベランダ・室外機・塀など)のうち、今の場所から見える建物の分だけを選ぶワーカー。
// 街には細部が数十万個あるが、道から見えるのは、その数% だけ(ほとんどは、手前の建物のうしろに隠れている)。
// 見えない物を描かなければ、絵は同じまま、描く仕事が大きく減る。計算は、画面とは別の所(ここ)でやるので、画面は止まらない。
//
// 決め方: 自分のまわりを細い角度(BINS 本)に分け、近い建物から順に「この高さまでは、壁でふさがっている」線を作っていく。
// ある建物の細部を全部囲む箱が、それより手前の壁の線より下にあれば、その建物の細部は見えない。
// 見える物をまちがって消さないように、いつも「見える」側へ倒す: 箱は大きめ・ふさがる角度はせまめ・数歩先の場所からも見て、どこかから見えれば見える。
//
// 受け取る:
//   { t: "kit", id, a }   細部の並び(1つ ST 個の数。plateau-worker.js の inst と同じ)。建物ごと・部品ごとに並べ直して返す
//   { t: "wall", id, a }  壁の上の辺の並び(plateau-worker.js の occ)
//   { t: "on", id, v, y } 場面に入った(v = 1)・消えた(v = 0)。y: 高さのずれ(m)
//   { t: "del", id }      片づけた
//   { t: "see", eye, sun, shops }  見える建物を選ぶ。eye: 見る場所 [x, y, z, …] / sun: 影の範囲(無ければ null) / shops: 建物を消している店の敷地 [x, z, 半径, …]
// 返す:
//   { t: "kit", id, a, g }  並べ直した a と、建物ごとの [始まり, 数, …]
//   { t: "see", v, s }      v: 見える建物 / s: 見えないが、影の範囲に入っている建物。どちらも [id, 建物の番号, …] を近い順に
"use strict";
const ST = 15;
const BINS = 8192, KB = BINS / (Math.PI * 2), MASK = BINS - 1; // 角度の細かさ(1本 0.044度 = 100m先で 8cm。4K の画面で約2点)
const FAR = 450; // これより遠い建物は、うしろを隠す物に数えない(m)
const NB = 800, BW = 2; // 近い順に並べる入れ物の数と幅(m)
const CAP = 200000; // 一度に出す部品の数の上限。ふだんは数万個まで。街を読みこんだ直後(隠す建物がまだそろわない間)だけ、遠い建物から後回しになる
const cs = new Float32Array(BINS), sn = new Float32Array(BINS), H = new Float32Array(BINS), D = new Float32Array(BINS);
for (let k = 0; k < BINS; k++) (cs[k] = Math.cos((k + 0.5) / KB)), (sn[k] = Math.sin((k + 0.5) / KB));
const headC = new Int32Array(NB), headO = new Int32Array(NB);

const kits = new Map(), walls = new Map(); // id → { on, y, … }
let dirty = true;
// 場面にある建物をひと続きにした表(出入りがあったときだけ作り直す)
let nC = 0, box = null, cSrc = null, cGi = null, cN = null, cd = null, cNext = null, vis = null; // 細部を囲む箱 [x0, x1, z0, z1, y0, y1]
let nO = 0, ob = null, oNext = null, E = null; // 壁: [中心x, 中心z, 半径, 辺の始まり, 辺の数] と、辺 [x0, y0, z0, x1, y1, z1]

self.onmessage = (e) => {
  const d = e.data;
  if (d.t === "kit") {
    const r = sort(d.a);
    kits.set(d.id, { on: 0, y: 0, n: r.g.length / 2, box: r.box, cnt: r.g.filter((v, i) => i & 1) });
    self.postMessage({ t: "kit", id: d.id, a: r.a, g: r.g }, [r.a.buffer, r.g.buffer]);
  } else if (d.t === "wall") walls.set(d.id, { on: 0, y: 0, a: d.a });
  else if (d.t === "on") {
    const s = kits.get(d.id) || walls.get(d.id);
    if (s) (s.on = d.v), (s.y = d.y || 0), (dirty = true);
  } else if (d.t === "del") {
    if (kits.delete(d.id) || walls.delete(d.id)) dirty = true;
  } else if (d.t === "see") see(d);
};

// 細部を、建物ごと → 部品ごとの順に並べ直し、建物ごとの囲む箱を出す
function sort(a) {
  const n = Math.floor(a.length / ST), key = new Map(), gi = new Int32Array(n), ord = new Array(n);
  for (let i = 0; i < n; i++) {
    const o = i * ST, k = Math.round(a[o + 11] * 32) * 67108864 + Math.round(a[o + 13] * 32); // 建物の中心(anc)が同じ物 = 同じ建物
    let g = key.get(k);
    if (g == null) key.set(k, (g = key.size));
    gi[i] = g;
    ord[i] = i;
  }
  const G = key.size, cnt = new Uint32Array(G + 1), g = new Uint32Array(G * 2), out = new Float32Array(n * ST), box = new Float32Array(G * 6);
  for (let i = 0; i < n; i++) cnt[gi[i] + 1]++;
  for (let j = 0; j < G; j++) (g[j * 2] = cnt[j]), (g[j * 2 + 1] = cnt[j + 1]), (cnt[j + 1] += cnt[j]);
  ord.sort((p, q) => gi[p] - gi[q] || a[p * ST] - a[q * ST] || p - q);
  for (let j = 0; j < G; j++) (box[j * 6] = box[j * 6 + 2] = box[j * 6 + 4] = 1e9), (box[j * 6 + 1] = box[j * 6 + 3] = box[j * 6 + 5] = -1e9);
  for (let i = 0; i < n; i++) {
    const o = ord[i] * ST, b = gi[ord[i]] * 6;
    out.set(a.subarray(o, o + ST), i * ST);
    // 部品の形は、横 -0.5〜0.5・高さ -0.5〜1・奥行き 0〜1(に大きさを掛けた物)。大きさで伸びないずらし(kofs)の分は、足しておく
    const x = a[o + 1], y = a[o + 2], z = a[o + 3], c = Math.cos(a[o + 4]), s = Math.sin(a[o + 4]), hx = Math.abs(a[o + 5]) / 2 + 0.25, hy = Math.abs(a[o + 6]), sz = a[o + 7] + 0.25;
    for (let q = 0; q < 4; q++) {
      const u = q & 1 ? hx : -hx, w = q & 2 ? sz : -0.25, px = x + c * u + s * w, pz = z - s * u + c * w;
      if (px < box[b]) box[b] = px;
      if (px > box[b + 1]) box[b + 1] = px;
      if (pz < box[b + 2]) box[b + 2] = pz;
      if (pz > box[b + 3]) box[b + 3] = pz;
    }
    if (y - hy / 2 - 0.3 < box[b + 4]) box[b + 4] = y - hy / 2 - 0.3;
    if (y + hy + 0.35 > box[b + 5]) box[b + 5] = y + hy + 0.35;
  }
  return { a: out, g, box };
}

// 場面にある物の表を作り直す
function table() {
  dirty = false;
  nC = 0;
  for (const s of kits.values()) if (s.on) nC += s.n;
  if (!box || box.length < nC * 6) {
    const c = Math.ceil(nC * 1.3) + 64;
    (box = new Float32Array(c * 6)), (cSrc = new Int32Array(c)), (cGi = new Int32Array(c)), (cN = new Int32Array(c)), (cd = new Float32Array(c)), (cNext = new Int32Array(c)), (vis = new Uint8Array(c));
  }
  let i = 0;
  for (const [id, s] of kits) {
    if (!s.on) continue;
    box.set(s.box, i * 6);
    for (let g = 0; g < s.n; g++, i++) (cSrc[i] = id), (cGi[i] = g), (cN[i] = s.cnt[g]), (box[i * 6 + 4] += s.y), (box[i * 6 + 5] += s.y);
  }
  // 壁
  let ne = 0;
  nO = 0;
  for (const s of walls.values()) if (s.on) for (let o = 0; o < s.a.length; o += 4 + s.a[o + 3] * 6) nO++, (ne += s.a[o + 3]);
  if (!ob || ob.length < nO * 5) (ob = new Float32Array(Math.ceil(nO * 1.3 + 64) * 5)), (oNext = new Int32Array(Math.ceil(nO * 1.3 + 64)));
  if (!E || E.length < ne * 6) E = new Float32Array(Math.ceil(ne * 1.3 + 64) * 6);
  let j = 0, w = 0;
  for (const s of walls.values()) {
    if (!s.on) continue;
    const a = s.a;
    for (let o = 0; o < a.length; ) {
      const n = a[o + 3], e0 = w / 6, cx = a[o], cz = a[o + 2];
      let r = 0;
      for (let k = 0, p = o + 4; k < n; k++, p += 6) {
        (E[w++] = a[p]), (E[w++] = a[p + 1] + s.y), (E[w++] = a[p + 2]), (E[w++] = a[p + 3]), (E[w++] = a[p + 4] + s.y), (E[w++] = a[p + 5]);
        r = Math.max(r, Math.hypot(a[p] - cx, a[p + 2] - cz), Math.hypot(a[p + 3] - cx, a[p + 5] - cz));
      }
      (ob[j * 5] = cx), (ob[j * 5 + 1] = cz), (ob[j * 5 + 2] = r), (ob[j * 5 + 3] = e0), (ob[j * 5 + 4] = n);
      j++;
      o += 4 + n * 6;
    }
  }
}

// 点(原点)から、線分 a-b までの近さの2乗
function near2(ax, az, bx, bz) {
  const dx = bx - ax, dz = bz - az, L = dx * dx + dz * dz || 1e-9, t = Math.max(0, Math.min(1, -(ax * dx + az * dz) / L)), x = ax + dx * t, z = az + dz * t;
  return x * x + z * z;
}

// 場所 (ex, ey, ez) から見える建物に、印(vis)をつける
function look(ex, ey, ez, shops) {
  H.fill(-1e9), D.fill(1e9), headC.fill(-1), headO.fill(-1);
  for (let i = 0; i < nC; i++) {
    if (vis[i]) continue; // ほかの場所からもう見えている
    const o = i * 6, dx = Math.max(box[o] - ex, 0, ex - box[o + 1]), dz = Math.max(box[o + 2] - ez, 0, ez - box[o + 3]), d = Math.sqrt(dx * dx + dz * dz);
    if (d < 5) {
      vis[i] = 1; // すぐそばの建物は、いつも出す
      continue;
    }
    const b = Math.min(NB - 1, Math.floor(d / BW));
    (cd[i] = d), (cNext[i] = headC[b]), (headC[b] = i);
  }
  for (let j = 0; j < nO; j++) {
    const o = j * 5, x = ob[o], z = ob[o + 1], r = ob[o + 2], dc = Math.hypot(x - ex, z - ez);
    if (dc - r > FAR) continue;
    // 店の敷地で消してある建物は、うしろを隠さない
    let off = false;
    for (let s = 0; s < shops.length && !off; s += 3) off = Math.hypot(x - shops[s], z - shops[s + 1]) < shops[s + 2] + 0.5;
    if (off) continue;
    let d = Math.max(0, dc - r);
    if (d < 60) {
      // 近い建物は、いちばん近い壁までの本当の長さで
      let m = 1e9;
      for (let k = 0, p = ob[o + 3] * 6; k < ob[o + 4]; k++, p += 6) m = Math.min(m, near2(E[p] - ex, E[p + 2] - ez, E[p + 3] - ex, E[p + 5] - ez));
      d = Math.sqrt(m);
    }
    const b = Math.min(NB - 1, Math.floor(d / BW));
    (oNext[j] = headO[b]), (headO[b] = j);
  }
  for (let b = 0; b < NB; b++) {
    for (let i = headC[b]; i >= 0; i = cNext[i]) if (open(i, ex, ey, ez)) vis[i] = 1;
    for (let j = headO[b]; j >= 0; j = oNext[j]) for (let k = 0, p = ob[j * 5 + 3] * 6; k < ob[j * 5 + 4]; k++, p += 6) wall(p, ex, ey, ez);
  }
}
// 壁の上の辺 1本を、角度ごとの高さの線に入れる
function wall(p, ex, ey, ez) {
  const ax = E[p] - ex, az = E[p + 2] - ez, dx = E[p + 3] - E[p], dz = E[p + 5] - E[p + 2];
  if (az * dx - ax * dz <= 0) return; // こちらに裏を向けた壁は描かれないので、数えない
  if (near2(ax, az, ax + dx, az + dz) < 0.6) return; // カメラに近すぎる壁は、手前が切れて、向こうが見えることがある
  let t0 = Math.atan2(az, ax), dt = Math.atan2(az + dz, ax + dx) - t0;
  if (dt > Math.PI) dt -= Math.PI * 2;
  else if (dt < -Math.PI) dt += Math.PI * 2;
  if (dt < 0) (t0 += dt), (dt = -dt);
  const y0 = E[p + 1] - ey, dy = E[p + 4] - E[p + 1];
  for (let k = Math.ceil(t0 * KB - 0.5), k1 = Math.floor((t0 + dt) * KB - 0.5); k <= k1; k++) {
    const i = k & MASK, c = cs[i], s = sn[i], q = dz * c - dx * s;
    if (q === 0) continue;
    const u = (ax * s - az * c) / q, d = (ax + u * dx) * c + (az + u * dz) * s, h = (y0 + u * dy) / d;
    if (h > H[i]) (H[i] = h), (D[i] = d);
  }
}
// 箱 i が、手前の壁の線より上に、少しでも出ているか
function open(i, ex, ey, ez) {
  const o = i * 6, x0 = box[o] - ex, x1 = box[o + 1] - ex, z0 = box[o + 2] - ez, z1 = box[o + 3] - ez, d = cd[i], mid = Math.atan2(z0 + z1, x0 + x1);
  let a0 = 9, a1 = -9, far = 0;
  for (let q = 0; q < 4; q++) {
    const x = q & 1 ? x1 : x0, z = q & 2 ? z1 : z0;
    let a = Math.atan2(z, x) - mid;
    if (a > Math.PI) a -= Math.PI * 2;
    else if (a < -Math.PI) a += Math.PI * 2;
    (a0 = Math.min(a0, a)), (a1 = Math.max(a1, a)), (far = Math.max(far, x * x + z * z));
  }
  const top = box[o + 5] + 0.3 - ey, h = (top > 0 ? top / d : top / Math.sqrt(far)) + 0.0015;
  for (let k = Math.floor((mid + a0) * KB - 0.5) - 2, k1 = Math.ceil((mid + a1) * KB - 0.5) + 2; k <= k1; k++) if (!(H[k & MASK] > h && D[k & MASK] < d)) return true;
  return false;
}

function see(q) {
  const t0 = performance.now();
  if (dirty) table();
  vis.fill(0, 0, nC);
  for (let k = 0; k < q.eye.length; k += 3) look(q.eye[k], q.eye[k + 1], q.eye[k + 2], q.shops || []);
  // 影の範囲(太陽から見た箱)に入る建物は、見えなくても、影は見えることがある
  const li = [[], []], S = q.sun, ex = q.eye[0], ez = q.eye[2];
  for (let i = 0; i < nC; i++) {
    const o = i * 6;
    let k = vis[i] ? 0 : 1;
    if (k) {
      if (!S) continue;
      const x = (box[o] + box[o + 1]) / 2 - S.c[0], z = (box[o + 2] + box[o + 3]) / 2 - S.c[2], y = (box[o + 4] + box[o + 5]) / 2 - S.c[1];
      const r = Math.hypot(box[o + 1] - box[o], box[o + 3] - box[o + 2], box[o + 5] - box[o + 4]) / 2 + S.m, l = x * S.l[0] + y * S.l[1] + z * S.l[2];
      if (Math.abs(x * S.a[0] + y * S.a[1] + z * S.a[2]) > S.r + r || Math.abs(x * S.b[0] + y * S.b[1] + z * S.b[2]) > S.r + r || l > 200 + r || l < -300 - r) continue;
    }
    cd[i] = Math.hypot(Math.max(box[o] - ex, 0, ex - box[o + 1]), Math.max(box[o + 2] - ez, 0, ez - box[o + 3]));
    li[k].push(i);
  }
  const [v, s] = li.map((l) => {
    const out = [];
    let n = 0;
    l.sort((a, b) => cd[a] - cd[b]);
    for (const i of l) if ((n += cN[i]) < CAP || n === cN[i]) out.push(cSrc[i], cGi[i]);
    return out;
  });
  const V = Uint32Array.from(v), W = Uint32Array.from(s);
  self.postMessage({ t: "see", v: V, s: W, n: q.n, ms: performance.now() - t0, all: nC, walls: nO }, [V.buffer, W.buffer]);
}
