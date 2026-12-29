// 街の建物の細部(窓枠・ベランダ・室外機・塀など)のうち、今の場所から見える分だけを選ぶワーカー。
// 街には細部が数十万個あるが、道から見えるのは、その数% だけ(手前の建物のうしろや、建物の裏側の壁にある物は見えない)。
// 見えない物を描かなければ、絵は同じまま、描く仕事が大きく減る。計算は、画面とは別の所(ここ)でやるので、画面は止まらない。
//
// 分け方: 細部を「升」に分ける。升 = 同じ建物の、同じ側の壁(外向きが近い物)の、壁にそって CW m ごと。出し入れは升ごとにする。
// 決め方: 自分のまわりを細い角度(BINS 本)に分け、近い所から順に「この高さまでは、壁でふさがっている」線を作っていく。
// 升の細部を全部囲む箱が、それより手前の壁の線より下にあれば、その升の細部は見えない。建物の裏側の壁は、その建物の表の壁に隠れる。
// 升は十数万あるので、先に壁ごとの大きな箱で調べ、見えるかもしれない壁だけ、升ごとに調べる。
// 見える物をまちがって消さないように、いつも「見える」側へ倒す: 箱は少し大きめ・ふさがる角度はせまめ・数歩先の場所からも見て、どこかから見えれば見える。
//
// 受け取る:
//   { t: "geo", b }       部品の形の端(いちばん先に1回)。種類ごとに [x0, x1, y0, y1, z0, z1(大きさを掛ける分), x0, x1, y0, y1, z0, z1(大きさで伸びないずらし m)]
//   { t: "kit", id, a }   細部の並び(1つ ST 個の数。plateau-worker.js の inst と同じ)。升ごと・部品の種類ごとに並べ直して返す
//   { t: "wall", id, a }  壁の上の辺の並び(plateau-worker.js の occ)
//   { t: "on", id, v, y } 場面に入った(v = 1)・消えた(v = 0)。y: 高さのずれ(m)
//   { t: "del", id }      片づけた
//   { t: "see", eye, sun, shops }  見える升を選ぶ。eye: 見る場所 [x, y, z, …] / sun: 影の範囲(無ければ null) / shops: 建物を消している店の敷地 [x, z, 半径, …]
// 返す:
//   { t: "kit", id, a, g }  並べ直した a と、升ごとの [始まり, 数, …]
//   { t: "see", v, s }      v: 見える升 / s: 見えないが、影の範囲に入っている升。どちらも [id, 升の番号, …] を近い順に
"use strict";
const ST = 15;
const BINS = 8192, KB = BINS / (Math.PI * 2), MASK = BINS - 1; // 角度の細かさ(1本 0.044度 = 100m先で 8cm。4K の画面で約2点)
const FAR = 450; // これより遠い建物は、うしろを隠す物に数えない(m)
const NB = 800, BW = 2; // 近い順に並べる入れ物の数と幅(m)
const CW = 5; // 升の、壁にそった長さ(m)
const TOP = 0.1, TILT = 0.0006; // 隠れているとみなすときの余裕: 高さ(m)と、角度(遠い所で効く。100m先で 6cm)
const CAP = 200000; // 一度に出す部品の数の上限。ふだんは数万個まで。街を読みこんだ直後(隠す建物がまだそろわない間)だけ、遠い建物から後回しになる
const cs = new Float32Array(BINS), sn = new Float32Array(BINS), H = new Float32Array(BINS), D = new Float32Array(BINS);
for (let k = 0; k < BINS; k++) (cs[k] = Math.cos((k + 0.5) / KB)), (sn[k] = Math.sin((k + 0.5) / KB));
const headC = new Int32Array(NB), headW = new Int32Array(NB), headO = new Int32Array(NB);

let EXT = null; // 部品の形の端("geo" で受け取る)
const kits = new Map(), walls = new Map(); // id → { on, y, … }
let dirty = true;
// 場面にある建物をひと続きにした表(出入りがあったときだけ作り直す)
// 箱 = [cos, sin(壁の向き), 横の始まり, 終わり, 奥行きの始まり, 終わり(壁の向きに回した座標), 下, 上]
let nC = 0, box = null, cSrc = null, cGi = null, cN = null, cd = null, cNext = null, vis = null; // 升
let nW = 0, wbox = null, w0 = null, wN = null, wd = null, wNext = null, full = null; // 壁ごとの大きな箱と、その中の升(w0 番から wN 個)
let nO = 0, ob = null, oNext = null, E = null; // 壁: [中心x, 中心z, 半径, 辺の始まり, 辺の数] と、辺 [x0, y0, z0, x1, y1, z1]

self.onmessage = (e) => {
  const d = e.data;
  if (d.t === "geo") EXT = d.b;
  else if (d.t === "kit") {
    const r = sort(d.a);
    kits.set(d.id, { on: 0, y: 0, n: r.g.length / 2, box: r.box, cnt: r.g.filter((v, i) => i & 1), nw: r.wc.length / 2, wbox: r.wbox, wc: r.wc });
    self.postMessage({ t: "kit", id: d.id, a: r.a, g: r.g }, [r.a.buffer, r.g.buffer]);
  } else if (d.t === "wall") walls.set(d.id, { on: 0, y: 0, a: d.a });
  else if (d.t === "on") {
    const s = kits.get(d.id) || walls.get(d.id);
    if (s) (s.on = d.v), (s.y = d.y || 0), (dirty = true);
  } else if (d.t === "del") {
    if (kits.delete(d.id) || walls.delete(d.id)) dirty = true;
  } else if (d.t === "see") see(d);
};

// 細部を、升ごと → 部品の種類ごとの順に並べ直し、升ごと・壁ごとの囲む箱を出す
function sort(a) {
  const n = Math.floor(a.length / ST), W = new Map(), C = new Map(), gi = new Int32Array(n), ord = new Array(n);
  const face = [], cw = []; // 壁ごとの [cos, sin, 横の位置の基準] / 升 → 壁
  for (let i = 0; i < n; i++) {
    const o = i * ST, r = a[o + 4], e = a[o] * 12;
    // 建物の中心(anc)が同じ物 = 同じ建物。その中で、外向きが近い物(45度きざみ)= 同じ側の壁
    const k = (Math.round(a[o + 11] * 32) * 67108864 + Math.round(a[o + 13] * 32)) * 8 + (Math.round((r * 4) / Math.PI) & 7);
    let w = W.get(k);
    if (w == null) {
      const c = Math.cos(r), s = Math.sin(r);
      W.set(k, (w = face.length)), face.push([c, s, a[o + 1] * c - a[o + 3] * s]);
    }
    // 升より長い物(屋上のふち・長いベランダ)は、それだけの升にする(ほかの升が長くならないように)
    const f = face[w], u = (a[o + 1] * f[0] - a[o + 3] * f[1] - f[2]) / CW, q = w * 64 + (Math.abs(a[o + 5]) * (EXT[e + 1] - EXT[e]) > CW ? 63 : Math.max(0, Math.min(62, Math.floor(u) + 31)));
    let g = C.get(q);
    if (g == null) C.set(q, (g = cw.length)), cw.push(w);
    (gi[i] = g), (ord[i] = i);
  }
  // 同じ壁の升が続くように、番号をつけ直す
  const G = cw.length, nw = face.length, wc = new Uint32Array(nw * 2), at = new Uint32Array(nw), re = new Int32Array(G);
  for (const w of cw) wc[w * 2 + 1]++;
  for (let w = 1; w < nw; w++) wc[w * 2] = at[w] = wc[w * 2 - 2] + wc[w * 2 - 1];
  for (let j = 0; j < G; j++) re[j] = at[cw[j]]++;
  const cnt = new Uint32Array(G + 1), g = new Uint32Array(G * 2), out = new Float32Array(n * ST), box = new Float32Array(G * 8), wbox = new Float32Array(nw * 8);
  for (let i = 0; i < n; i++) (gi[i] = re[gi[i]]), cnt[gi[i] + 1]++;
  for (let j = 0; j < G; j++) (g[j * 2] = cnt[j]), (g[j * 2 + 1] = cnt[j + 1]), (cnt[j + 1] += cnt[j]);
  ord.sort((p, q) => gi[p] - gi[q] || a[p * ST] - a[q * ST] || p - q);
  for (let w = 0; w < nw; w++) {
    const b = [face[w][0], face[w][1], 1e9, -1e9, 1e9, -1e9, 1e9, -1e9];
    wbox.set(b, w * 8);
    for (let j = wc[w * 2], j1 = j + wc[w * 2 + 1]; j < j1; j++) box.set(b, j * 8);
  }
  for (let i = 0; i < n; i++) {
    const o = ord[i] * ST, b = gi[ord[i]] * 8, C = box[b], S = box[b + 1], e = a[o] * 12;
    out.set(a.subarray(o, o + ST), i * ST);
    // 部品の形の端(大きさを掛けた分 + 伸びないずらし)を、箱に入れる
    const x = a[o + 1], y = a[o + 2], z = a[o + 3], c = Math.cos(a[o + 4]), s = Math.sin(a[o + 4]), sx = Math.abs(a[o + 5]), sy = Math.abs(a[o + 6]), sz = Math.abs(a[o + 7]);
    const x0 = EXT[e] * sx + EXT[e + 6], x1 = EXT[e + 1] * sx + EXT[e + 7], z0 = EXT[e + 4] * sz + EXT[e + 10], z1 = EXT[e + 5] * sz + EXT[e + 11];
    for (let q = 0; q < 4; q++) {
      const u = q & 1 ? x1 : x0, w = q & 2 ? z1 : z0, px = x + c * u + s * w, pz = z - s * u + c * w, U = px * C - pz * S, V = px * S + pz * C;
      if (U < box[b + 2]) box[b + 2] = U;
      if (U > box[b + 3]) box[b + 3] = U;
      if (V < box[b + 4]) box[b + 4] = V;
      if (V > box[b + 5]) box[b + 5] = V;
    }
    box[b + 6] = Math.min(box[b + 6], y + EXT[e + 2] * sy + EXT[e + 8]);
    box[b + 7] = Math.max(box[b + 7], y + EXT[e + 3] * sy + EXT[e + 9]);
  }
  for (let w = 0; w < nw; w++)
    for (let j = wc[w * 2], j1 = j + wc[w * 2 + 1], b = w * 8; j < j1; j++)
      for (let q = 2; q < 8; q += 2) (wbox[b + q] = Math.min(wbox[b + q], box[j * 8 + q])), (wbox[b + q + 1] = Math.max(wbox[b + q + 1], box[j * 8 + q + 1]));
  return { a: out, g, box, wbox, wc };
}

// 場面にある物の表を作り直す
function table() {
  dirty = false;
  nC = nW = 0;
  for (const s of kits.values()) if (s.on) (nC += s.n), (nW += s.nw);
  if (!box || box.length < nC * 8) {
    const c = Math.ceil(nC * 1.3) + 64;
    (box = new Float32Array(c * 8)), (cSrc = new Int32Array(c)), (cGi = new Int32Array(c)), (cN = new Int32Array(c)), (cd = new Float32Array(c)), (cNext = new Int32Array(c)), (vis = new Uint8Array(c));
  }
  if (!wbox || wbox.length < nW * 8) {
    const c = Math.ceil(nW * 1.3) + 64;
    (wbox = new Float32Array(c * 8)), (w0 = new Int32Array(c)), (wN = new Int32Array(c)), (wd = new Float32Array(c)), (wNext = new Int32Array(c)), (full = new Uint8Array(c));
  }
  let i = 0, m = 0;
  for (const [id, s] of kits) {
    if (!s.on) continue;
    wbox.set(s.wbox, m * 8);
    for (let k = 0; k < s.nw; k++, m++) (w0[m] = i + s.wc[k * 2]), (wN[m] = s.wc[k * 2 + 1]), (wbox[m * 8 + 6] += s.y), (wbox[m * 8 + 7] += s.y);
    box.set(s.box, i * 8);
    for (let g = 0; g < s.n; g++, i++) (cSrc[i] = id), (cGi[i] = g), (cN[i] = s.cnt[g]), (box[i * 8 + 6] += s.y), (box[i * 8 + 7] += s.y);
  }
  // うしろを隠す壁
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

// 場所 (ex, ez) から、表 B の i 番目の箱までの近さ
function dist(B, i, ex, ez) {
  const o = i * 8, c = B[o], s = B[o + 1], u = ex * c - ez * s, v = ex * s + ez * c, du = Math.max(B[o + 2] - u, 0, u - B[o + 3]), dv = Math.max(B[o + 4] - v, 0, v - B[o + 5]);
  return Math.sqrt(du * du + dv * dv);
}
// 場所 (ex, ey, ez) から見える升に、印(vis)をつける
function look(ex, ey, ez, shops) {
  H.fill(-1e9), D.fill(1e9), headC.fill(-1), headW.fill(-1), headO.fill(-1);
  for (let i = 0; i < nW; i++) {
    if (full[i]) continue; // ほかの場所から、もう全部見えている
    const d = dist(wbox, i, ex, ez);
    if (d < 5) {
      vis.fill(1, w0[i], w0[i] + wN[i]), (full[i] = 1); // すぐそばの壁は、いつも出す
      continue;
    }
    const b = Math.min(NB - 1, Math.floor(d / BW));
    (wd[i] = d), (wNext[i] = headW[b]), (headW[b] = i);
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
    for (let i = headW[b]; i >= 0; i = wNext[i]) {
      if (!open(wbox, i, wd[i], ex, ey, ez)) continue;
      // 升は、自分の遠さの番で調べる(同じ建物の手前の壁が、先に線に入るように)
      for (let j = w0[i], j1 = j + wN[i]; j < j1; j++) {
        if (vis[j]) continue;
        const d = dist(box, j, ex, ez), q = Math.max(b, Math.min(NB - 1, Math.floor(d / BW)));
        (cd[j] = d), (cNext[j] = headC[q]), (headC[q] = j);
      }
    }
    for (let i = headC[b]; i >= 0; i = cNext[i]) if (open(box, i, cd[i], ex, ey, ez)) vis[i] = 1;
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
// 表 B の i 番目の箱(いちばん近い所まで d)が、手前の壁の線より上に、少しでも出ているか
function open(B, i, d, ex, ey, ez) {
  const o = i * 8, c = B[o], s = B[o + 1], eu = ex * c - ez * s, ev = ex * s + ez * c, u0 = B[o + 2] - eu, u1 = B[o + 3] - eu, v0 = B[o + 4] - ev, v1 = B[o + 5] - ev;
  const mid = Math.atan2((v0 + v1) * c - (u0 + u1) * s, (u0 + u1) * c + (v0 + v1) * s);
  let a0 = 9, a1 = -9, far = 0;
  for (let q = 0; q < 4; q++) {
    const u = q & 1 ? u1 : u0, v = q & 2 ? v1 : v0;
    let a = Math.atan2(v * c - u * s, u * c + v * s) - mid;
    if (a > Math.PI) a -= Math.PI * 2;
    else if (a < -Math.PI) a += Math.PI * 2;
    (a0 = Math.min(a0, a)), (a1 = Math.max(a1, a)), (far = Math.max(far, u * u + v * v));
  }
  const top = B[o + 7] + TOP - ey, low = top / Math.sqrt(far) + TILT, h = top > 0 ? top / d + TILT : low;
  for (let k = Math.floor((mid + a0) * KB - 0.5) - 2, k1 = Math.ceil((mid + a1) * KB - 0.5) + 2; k <= k1; k++) {
    const j = k & MASK, hj = H[j], dj = D[j];
    if (hj > h && dj < d) continue; // いちばん近い所でくらべても、隠れている
    // この角度で箱に入る所までの長さ t でくらべる(箱の外をかすめる角度は、見えるとみなす)
    const pu = 1 / (cs[j] * c - sn[j] * s), pv = 1 / (cs[j] * s + sn[j] * c), t = Math.max(Math.min(u0 * pu, u1 * pu), Math.min(v0 * pv, v1 * pv)), t1 = Math.min(Math.max(u0 * pu, u1 * pu), Math.max(v0 * pv, v1 * pv));
    if (!(t1 >= t && t >= d && dj < t && hj > (top > 0 ? top / t + TILT : low))) return true;
  }
  return false;
}

function see(q) {
  const t0 = performance.now();
  if (dirty) table();
  vis.fill(0, 0, nC);
  full.fill(0, 0, nW);
  for (let k = 0; k < q.eye.length; k += 3) look(q.eye[k], q.eye[k + 1], q.eye[k + 2], q.shops || []);
  // 影の範囲(太陽から見た箱)に入る壁は、見えなくても、影は見えることがある
  const li = [[], []], S = q.sun, ex = q.eye[0], ez = q.eye[2];
  for (let m = 0; m < nW; m++) {
    const o = m * 8;
    let sh = !!S;
    if (S) {
      const u = (wbox[o + 2] + wbox[o + 3]) / 2, w = (wbox[o + 4] + wbox[o + 5]) / 2, x = u * wbox[o] + w * wbox[o + 1] - S.c[0], z = w * wbox[o] - u * wbox[o + 1] - S.c[2], y = (wbox[o + 6] + wbox[o + 7]) / 2 - S.c[1];
      const r = Math.hypot(wbox[o + 3] - wbox[o + 2], wbox[o + 5] - wbox[o + 4], wbox[o + 7] - wbox[o + 6]) / 2 + S.m, l = x * S.l[0] + y * S.l[1] + z * S.l[2];
      if (Math.abs(x * S.a[0] + y * S.a[1] + z * S.a[2]) > S.r + r || Math.abs(x * S.b[0] + y * S.b[1] + z * S.b[2]) > S.r + r || l > 200 + r || l < -300 - r) sh = false;
    }
    for (let i = w0[m], i1 = i + wN[m]; i < i1; i++) if (vis[i] || sh) (cd[i] = dist(box, i, ex, ez)), li[vis[i] ? 0 : 1].push(i);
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
