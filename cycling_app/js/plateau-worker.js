// PLATEAU(国交省の3D都市モデル)の建物タイル(3D Tiles の b3dm)を、シティデュエルの座標に直すワーカー。
// 重い計算(Draco の展開・座標変換・走る道に重なる建物の除外)を、画面を止めずにここでやる。
// 入力: { type: "init", route: { xy, lat0, lon0, kx, kz }, clear }  /  { type: "tile", id, buf, key }  /  { type: "load", id, key, kind }
//   key つきの結果は端末に保存し、次からは load で読むだけにする(下の SHAPE_VER を参照)
//   { type: "osm", id, part: { pos, idx, bid } }: PLATEAU の無い所の、地図(OSM)の建物(アプリ座標の箱)。写真のない建物と同じ作り方(外壁の模様・細部の部品)で返す
// 出力: { id, groups: [{ kind: "t"(写真)/"c"(色つき)/"p"(色なし), img(写真の番号), pos, nor, uv, col }], images: [{ strips, w, h | bitmap | bytes, mime }], names, n, skipped }
//   foot: 建物の輪郭(凸包)。画面側で、戸建ての前のブロック塀・門を道の形に合わせて置くのに使う(下の build の foot を参照)
//   cut: 走る道に重なって外した建物の輪郭(凸包)。画面側で、地面の航空写真に写ったその建物の屋根を、舗装に見せるのに使う
//   near: 走る線から clear より近い建物(形は残してある)。画面側で、道の面にかからず走る線から離れているかを道の形で調べ、
//         少し下げれば建てられる物は下げ、だめな物だけ形と細部を取り除く。[中心x, 中心z(=頂点の anc), 点の数 n, x0, z0, … ] を続ける
//   inst: 建物の細部(窓枠・ベランダ・室外機など)の部品の置き方。1つぶん15個の数(下の KIT_* を参照)
//   occ: 壁の上の辺(下の occOf を参照)。画面側で、建物のうしろに隠れて見えない細部を描かないようにするのに使う
//   壁の写真つきの版(LOD2/3/4)は、写真をそのまま貼る(大きすぎる写真は texMax の幅に縮める)

importScripts("vendor/draco/draco_wasm_wrapper.js");

// (地図の建物だけを作るワーカーでは要らないので、初めて使うときに読む)
let dracoP = null;
const dracoGet = () =>
  dracoP ||
  (dracoP = fetch("vendor/draco/draco_decoder.wasm")
    .then((r) => r.arrayBuffer())
    .then((wasmBinary) => new Promise((res) => DracoDecoderModule({ wasmBinary, onModuleLoaded: (m) => res({ m }) }))));
// ↑ モジュール自体が then を持つので、そのまま返すと Promise が待ち続ける。{ m } に包んだまま使う

let R = null; // 走るルート { xy, lat0, lon0, kx, kz, grid }

// 壁の上の辺を書き出す。建物ごとに [中心x, 足もとy, 中心z(= 頂点の anc), 辺の数 n, (x0, y0, z0, x1, y1, z1) × n] を続ける。
// 建物は、足もとから この辺まで壁でふさがっているので、うしろの物を隠す(js/kit-worker.js が使う)。
// 辺の向きは、外から見て右 → 左(壁の表がどちらかわかるように)。形そのものから作るので、保存した形にも使える(保存の形式は変わらない)
function occOf(groups) {
  const by = new Map();
  let total = 0;
  for (const g of groups) {
    const { pos: P, anc: A } = g, n = P.length / 9;
    let ax = NaN, az = NaN, e = null;
    for (let t = 0; t < n; t++) {
      const o = t * 9, x0 = P[o], y0 = P[o + 1], z0 = P[o + 2], x1 = P[o + 3], y1 = P[o + 4], z1 = P[o + 5], x2 = P[o + 6], y2 = P[o + 7], z2 = P[o + 8];
      const ux = x1 - x0, uy = y1 - y0, uz = z1 - z0, vx = x2 - x0, vy = y2 - y0, vz = z2 - z0;
      const nx = uy * vz - uz * vy, ny = uz * vx - ux * vz, nz = ux * vy - uy * vx, L = Math.hypot(nx, ny, nz);
      if (L < 1e-4 || Math.abs(ny) > L * 0.2) continue; // 屋根・床
      const lo = Math.min(y0, y1, y2), hi = Math.max(y0, y1, y2);
      // 地面から立つ壁か、背の高い壁だけ(軒先の板のような、下があいている物は数えない)
      if (lo > A[o + 1] + 1 && hi - lo < 2.5) continue;
      if (A[o] !== ax || A[o + 2] !== az) {
        (ax = A[o]), (az = A[o + 2]);
        const k = ax + "," + az;
        e = by.get(k);
        if (!e) by.set(k, (e = { x: ax, y: A[o + 1], z: az, up: [], low: new Set() }));
      }
      for (let q = 0; q < 3; q++) {
        const i = o + q * 3, j = o + ((q + 1) % 3) * 3, dx = P[j] - P[i], dz = P[j + 2] - P[i + 2], side = (dx * nz - dz * nx) / L;
        // 上の辺は、外から見て右から左へ進む。となりの三角形が同じ辺を下の辺に使っていれば、壁の中の線(四角の対角線)なので、いらない
        if (side < -0.03) e.up.push(i, j, g);
        else if (side > 0.03) e.low.add(key(P, j, i));
      }
    }
  }
  for (const e of by.values()) {
    const U = e.up, l = [];
    for (let i = 0; i < U.length; i += 3) if (!e.low.has(key(U[i + 2].pos, U[i], U[i + 1]))) l.push(U[i], U[i + 1], U[i + 2]);
    (e.up = l), (e.low = null), (total += l.length ? 4 + l.length * 2 : 0);
  }
  const out = new Float32Array(total);
  let w = 0;
  for (const e of by.values()) {
    if (!e.up.length) continue;
    (out[w++] = e.x), (out[w++] = e.y), (out[w++] = e.z), (out[w++] = e.up.length / 3);
    for (let i = 0; i < e.up.length; i += 3) for (const v of [e.up[i], e.up[i + 1]]) for (let c = 0; c < 3; c++) out[w++] = e.up[i + 2].pos[v + c];
  }
  return out;
  // 2つの点をつなぐ辺の名札(cm の細かさ)
  function key(P, i, j) {
    let a = 17, b = 29;
    for (const v of [i, j])
      for (let c = 0; c < 3; c++) {
        const q = Math.round(P[v + c] * 100) | 0;
        a = Math.imul(a ^ q, 16777619);
        b = Math.imul(b + q, 2654435761 | 0) ^ (b >>> 13);
      }
    return (a >>> 6) * 67108864 + (b >>> 6);
  }
}
// 壁の上のふちの高さを、頂点ごとに書き出す(建物の足もとから・cm)。上のふちから垂れる雨だれのあとを描くのに使う(city.js の facMat)。
// 0 = わからない(屋根・上のふちが斜めの壁)。32768 を足した値 = 上に軒が出ている壁(雨が流れない)。形そのものから作るので、保存した形にも使える(保存の形式は変わらない)
function topOf(groups) {
  const by = new Map(), tr = [];
  const each = (fn) => {
    for (const g of groups) {
      if (g.kind !== "p") continue;
      const { pos: P, anc: A, uv: U } = g, n = P.length / 9;
      let ax = NaN, az = NaN, e = null;
      for (let t = 0; t < n; t++) {
        const o = t * 9, ux = P[o + 3] - P[o], uy = P[o + 4] - P[o + 1], uz = P[o + 5] - P[o + 2], vx = P[o + 6] - P[o], vy = P[o + 7] - P[o + 1], vz = P[o + 8] - P[o + 2];
        if (A[o] !== ax || A[o + 2] !== az) {
          (ax = A[o]), (az = A[o + 2]);
          const k = ax + "," + az;
          e = by.get(k);
          if (!e) by.set(k, (e = { roof: false, w: [] }));
        }
        let nx = uy * vz - uz * vy, nz = ux * vy - uy * vx;
        const ny = uz * vx - ux * vz, l = Math.hypot(nx, nz);
        // 傾いた屋根のある建物は、軒が出ているので、壁の上のふちに雨が流れない
        if (Math.abs(ny) > l * 0.2 || l < 1e-6) {
          if (U[t * 6 + 1] < -104 && U[t * 6 + 1] > -106) e.roof = true;
          continue;
        }
        (nx /= l), (nz /= l);
        const d = (P[o] - ax) * nx + (P[o + 2] - az) * nz;
        let w = null;
        for (const q of e.w) if (Math.abs(q.d - d) < 0.12 && q.nx * nx + q.nz * nz > 0.999) { w = q; break; }
        if (!w) e.w.push((w = { nx, nz, d, y: -1e9, x: 0, z: 0, two: false }));
        fn(g, t, P, w, e, A[o + 1]);
      }
    }
  };
  // 1回目: 壁の面ごとに、いちばん高い所と、そこが横の辺になっているか(2点あるか)
  each((g, t, P, w) => {
    for (let o = t * 9; o < t * 9 + 9; o += 3) {
      const y = P[o + 1];
      if (y > w.y + 0.05) (w.y = y), (w.x = P[o]), (w.z = P[o + 2]), (w.two = false);
      else if (y > w.y - 0.05 && Math.hypot(P[o] - w.x, P[o + 2] - w.z) > 0.4) w.two = true;
    }
  });
  for (const g of groups) if (g.kind === "p") tr.push((g.top = new Uint16Array(g.pos.length / 3)).buffer);
  each((g, t, P, w, e, y0) => {
    const h = w.two ? Math.max(1, Math.min(32767, Math.round((w.y - y0) * 100))) + (e.roof ? 32768 : 0) : 0;
    g.top[t * 3] = g.top[t * 3 + 1] = g.top[t * 3 + 2] = h;
  });
  return tr;
}
// 走る線からこの距離(m)までの建物は、壁の写真を使わない。PLATEAU の壁の写真は航空写真から作ったもので、1m に 4〜9点しかない。
// 道から見ると黒と白のにじみにしか見えないので、写真のない建物と同じ、くっきりした外壁の絵と、窓・ベランダの部品で作る。
// 壁の色は、その写真から読み取る(photoColors)。前は 90m より遠い建物は写真のままで、遠くのビルだけ、ぼけてのっぺりして見えた
const CRISP_FAR = 2000;
// 走る線(地図の道の中心)からこれより近い建物は「near」。建てるか・下げるか・外すかは、本当の道の形を見て画面側で決める(m)
let CLEAR = 3.5;
let TEXMAX = 4096;
let STRIP = 0; // 0 でなければ、大きな写真を、この高さ(点)の帯に切って渡す
let TERRAIN = false;

// ---------- 組み立てた形の保存(IndexedDB) ----------
// 2回目からは、ここで保存した形を読むだけにして、展開と組み立てを飛ばす。読み書きはワーカーの中でやる(画面を止めない)。
// 保存するのは PLATEAU から自前で組み立てた結果だけ。
// ★ 出力の形式や作り方(建物・道の形に関わる所)を変えたら、SHAPE_VER を上げる。古い版の保存は使われず、消される。
const SHAPE_VER = 8; // 8: オフィスを3種類に・遠くの建物も くっきりした壁に / 5: 走る道に重なって外した建物の輪郭(cut)を出すようにした / 6: 走る線に近い建物を near として残す / 7: すぐ近く(1.5m未満)の物も near に入れる
const SHAPE_MAX = 600 * 1048576; // 上限(約600MB)。超えたら、使っていない古い順に消す
const Shapes = (() => {
  const PRE = "s" + SHAPE_VER + ":";
  let dbp = null;
  // data: キー → 形 / meta: キー → { t: 最後に使った時刻, size: バイト数 }
  function open() {
    if (dbp) return dbp;
    dbp = new Promise((res) => {
      try {
        const rq = indexedDB.open("cycling_city_shapes", 1);
        rq.onupgradeneeded = () => (rq.result.createObjectStore("data"), rq.result.createObjectStore("meta"));
        rq.onsuccess = () => res(rq.result);
        rq.onerror = rq.onblocked = () => res(null);
        setTimeout(() => res(null), 4000); // 返事が来ない端末では、保存なしで進む
      } catch (e) {
        res(null);
      }
    });
    return dbp;
  }
  // 読み書きの終わりを待つ(返事が来ないときも、8秒であきらめて先へ進む)
  const done = (tx) => new Promise((res) => ((tx.oncomplete = () => res(true)), (tx.onerror = tx.onabort = () => res(false)), setTimeout(() => res(false), 8000)));
  async function get(key) {
    const d = await open();
    if (!d || !key) return null;
    try {
      const tx = d.transaction(["data", "meta"], "readwrite");
      const rq = tx.objectStore("data").get(PRE + key);
      rq.onsuccess = () => {
        // 使った時刻を新しくする(古い順に消すため)
        if (rq.result) tx.objectStore("meta").put({ t: Date.now(), size: rq.result.size || 0 }, PRE + key);
      };
      if (!(await done(tx))) return null;
      return rq.result || null;
    } catch (e) {
      return null;
    }
  }
  // 呼んだ時点で中身が写し取られる(このあと配列を画面側へ渡してしまってよい)。先に ready() を待っておくこと
  let db0 = null;
  const ready = async () => (db0 = await open());
  function put(key, rec) {
    if (!db0 || !key) return;
    try {
      const tx = db0.transaction(["data", "meta"], "readwrite");
      tx.objectStore("data").put(rec, PRE + key);
      tx.objectStore("meta").put({ t: Date.now(), size: rec.size || 0 }, PRE + key);
      done(tx).then((ok) => trim(ok ? SHAPE_MAX : 0));
    } catch (e) {}
  }
  // 古い版の保存と、上限を超えたぶん(古い順)を消す。max=0: 書けなかった(容量不足)ので、古い方から4分の1を消す
  let trimming = false;
  async function trim(max) {
    if (trimming || !db0) return;
    trimming = true;
    try {
      const tx = db0.transaction("meta");
      const ks = tx.objectStore("meta").getAllKeys(), vs = tx.objectStore("meta").getAll();
      await done(tx);
      const all = (ks.result || []).map((k, i) => ({ k, t: (vs.result[i] || {}).t || 0, size: (vs.result[i] || {}).size || 0 }));
      const kill = all.filter((e) => !String(e.k).startsWith(PRE));
      const live = all.filter((e) => String(e.k).startsWith(PRE)).sort((a, b) => a.t - b.t);
      let total = live.reduce((a, e) => a + e.size, 0);
      const lim = max || total * 0.75;
      while (live.length > 1 && total > lim) (total -= live[0].size), kill.push(live.shift());
      if (kill.length) {
        const tw = db0.transaction(["data", "meta"], "readwrite");
        for (const e of kill) tw.objectStore("data").delete(e.k), tw.objectStore("meta").delete(e.k);
        await done(tw);
      }
    } catch (e) {}
    trimming = false;
  }
  return { get, put, ready };
})();

self.onmessage = async (e) => {
  const d = e.data;
  if (d.type === "init") {
    R = d.route;
    CLEAR = d.clear || 3.5;
    TEXMAX = d.texMax || 4096;
    STRIP = d.strip || 0;
    TERRAIN = !!d.terrain;
    R.grid = new Map();
    const xy = R.xy;
    for (let i = 0; i < xy.length - 1; i++) {
      const a = xy[i], b = xy[i + 1];
      const x0 = Math.floor((Math.min(a[0], b[0]) - CLEAR) / 50), x1 = Math.floor((Math.max(a[0], b[0]) + CLEAR) / 50);
      const z0 = Math.floor((Math.min(a[1], b[1]) - CLEAR) / 50), z1 = Math.floor((Math.max(a[1], b[1]) + CLEAR) / 50);
      for (let x = x0; x <= x1; x++)
        for (let z = z0; z <= z1; z++) {
          const k = x + ":" + z;
          if (!R.grid.has(k)) R.grid.set(k, []);
          R.grid.get(k).push(i);
        }
    }
    return;
  }
  if (d.type === "load") {
    // 保存してある形を読む(なければ miss)。kind: "tile"(建物)/"mvt"(道)
    try {
      const rec = await Shapes.get(d.key);
      if (!rec) return self.postMessage({ id: d.id, miss: true });
      const tr = [];
      if (d.kind === "mvt") {
        for (const p of rec.polys) for (const r of p.rings) tr.push(r.buffer);
        return self.postMessage({ id: d.id, polys: rec.polys, saved: true }, tr);
      }
      // 写真は、もとの画像のバイト列から、1回目と同じ手順で絵にする
      const out = rec.out;
      out.images = [];
      for (const im of rec.raws) out.images.push(await toBitmap(im.raw, im.mime));
      out.id = d.id;
      out.saved = true;
      for (const g of out.groups) tr.push(g.pos.buffer, g.nor.buffer, g.uv.buffer, g.col.buffer, g.anc.buffer);
      tr.push((out.occ = occOf(out.groups)).buffer, ...topOf(out.groups));
      if (out.inst) tr.push(out.inst.buffer);
      if (out.foot) tr.push(out.foot.buffer);
      if (out.cut) tr.push(out.cut.buffer);
      if (out.near) tr.push(out.near.buffer);
      for (const im of out.images) tr.push(...(im.strips || [im.bitmap || im.bytes]));
      self.postMessage(out, tr);
    } catch (err) {
      self.postMessage({ id: d.id, miss: true });
    }
    return;
  }
  if (d.type === "mvt") {
    // 道路のベクトルタイル(PLATEAU の交通モデル)→ アプリ座標の多角形
    try {
      const polys = [];
      for (const it of d.bufs) readRoads(it.buf, it.lod, d.z, d.x, d.y, polys);
      const tr = [];
      let size = 0;
      for (const p of polys) for (const r of p.rings) tr.push(r.buffer), (size += r.byteLength);
      if (d.key && (await Shapes.ready())) Shapes.put(d.key, { polys, size });
      self.postMessage({ id: d.id, polys }, tr);
    } catch (err) {
      self.postMessage({ id: d.id, error: String((err && err.message) || err) });
    }
    return;
  }
  if (d.type === "osm") {
    // 地図の建物: もうアプリ座標(y は本当の高さ)なので、座標の変換はしない。保存もしない(地図のデータから毎回すぐ作れる)
    try {
      const out = await build([d.part], null, {}, true);
      const tr = [];
      for (const g of out.groups) tr.push(g.pos.buffer, g.nor.buffer, g.uv.buffer, g.col.buffer, g.anc.buffer);
      const occ = occOf(out.groups);
      tr.push(out.inst.buffer, out.foot.buffer, occ.buffer, ...topOf(out.groups));
      self.postMessage({ id: d.id, groups: out.groups, inst: out.inst, foot: out.foot, occ }, tr);
    } catch (err) {
      self.postMessage({ id: d.id, error: String((err && err.message) || err) });
    }
    return;
  }
  if (d.type === "tile") {
    try {
      const out = await tile(d.buf);
      const tr = [];
      let size = 0;
      for (const g of out.groups) tr.push(g.pos.buffer, g.nor.buffer, g.uv.buffer, g.col.buffer, g.anc.buffer), (size += g.pos.byteLength + g.nor.byteLength + g.uv.byteLength + g.col.byteLength + g.anc.byteLength);
      if (out.inst) tr.push(out.inst.buffer), (size += out.inst.byteLength);
      if (out.foot) tr.push(out.foot.buffer), (size += out.foot.byteLength);
      if (out.cut) tr.push(out.cut.buffer), (size += out.cut.byteLength);
      if (out.near) tr.push(out.near.buffer), (size += out.near.byteLength);
      // 保存: 形と、写真のもとの画像(縮める前のバイト列)。配列を画面側へ渡す前に写し取らせる
      const raws = out.raws;
      delete out.raws;
      if (d.key && (await Shapes.ready())) {
        for (const im of raws) size += im.raw.byteLength;
        const images = out.images;
        delete out.images;
        Shapes.put(d.key, { out, raws, size });
        out.images = images;
      }
      out.id = d.id;
      tr.push((out.occ = occOf(out.groups)).buffer, ...topOf(out.groups));
      for (const im of out.images) tr.push(...(im.strips || [im.bitmap || im.bytes]));
      self.postMessage(out, tr);
    } catch (err) {
      self.postMessage({ id: d.id, error: String((err && err.message) || err) });
    }
  }
};

// ---------- b3dm を読む ----------
async function tile(buf) {
  const dv = new DataView(buf);
  const u8 = new Uint8Array(buf);
  const td = new TextDecoder();
  if (td.decode(u8.subarray(0, 4)) !== "b3dm") throw new Error("not b3dm");
  const ftj = dv.getUint32(12, true), ftb = dv.getUint32(16, true), btj = dv.getUint32(20, true), btb = dv.getUint32(24, true);
  let p = 28;
  const ft = ftj ? JSON.parse(td.decode(u8.subarray(p, p + ftj))) : {};
  p += ftj + ftb;
  const bt = btj ? JSON.parse(td.decode(u8.subarray(p, p + btj))) : {};
  p += btj + btb;
  // glb
  const glb = p;
  const jsonLen = dv.getUint32(glb + 12, true);
  const gj = JSON.parse(td.decode(u8.subarray(glb + 20, glb + 20 + jsonLen)));
  const binStart = glb + 20 + jsonLen + 8;
  const center = (gj.extensions && gj.extensions.CESIUM_RTC && gj.extensions.CESIUM_RTC.center) || ft.RTC_CENTER || [0, 0, 0];
  const draco = (await dracoGet()).m;

  const parts = [];
  for (const mesh of gj.meshes || [])
    for (const prim of mesh.primitives || []) {
      const ext = prim.extensions && prim.extensions.KHR_draco_mesh_compression;
      if (!ext) continue;
      const bv = gj.bufferViews[ext.bufferView];
      const arr = new Int8Array(buf, binStart + (bv.byteOffset || 0), bv.byteLength);
      const comps = (name) => {
        const a = gj.accessors[prim.attributes[name]];
        return a ? { SCALAR: 1, VEC2: 2, VEC3: 3, VEC4: 4 }[a.type] || 3 : 3;
      };
      const part = decode(draco, arr, ext.attributes, comps);
      // 材質: 写真(baseColorTexture)があれば、その写真の番号
      const mat = (gj.materials || [])[prim.material] || {};
      const pbr = mat.pbrMetallicRoughness || {};
      const tex = pbr.baseColorTexture ? (gj.textures || [])[pbr.baseColorTexture.index] : null;
      const img = tex ? (tex.source != null ? tex.source : tex.extensions && tex.extensions.EXT_texture_webp ? tex.extensions.EXT_texture_webp.source : null) : null;
      part.img = img != null && part.tex ? img : null;
      part.factor = pbr.baseColorFactor || [1, 1, 1, 1];
      parts.push(part);
    }
  const imgBytes = (i) => {
    const im = (gj.images || [])[i];
    if (!im || im.bufferView == null) return null;
    const bv = gj.bufferViews[im.bufferView];
    return { im, bytes: buf.slice(binStart + (bv.byteOffset || 0), binStart + (bv.byteOffset || 0) + bv.byteLength) };
  };
  // 写真 i の色の数字(小さく縮めた絵)。壁の色を読み取るのに使う
  const pixels = async (i) => {
    const q = imgBytes(i);
    if (!q || typeof OffscreenCanvas !== "function") return null;
    try {
      const mime = q.im.mimeType || "image/jpeg", sz = imgSize(q.bytes, mime) || [1024, 1024], k = Math.min(1, 1024 / Math.max(sz[0], sz[1]));
      const w = Math.max(1, Math.round(sz[0] * k)), h = Math.max(1, Math.round(sz[1] * k));
      const bm = await createImageBitmap(new Blob([q.bytes], { type: mime }), { resizeWidth: w, resizeHeight: h, resizeQuality: "medium" });
      const c = new OffscreenCanvas(w, h), x = c.getContext("2d", { willReadFrequently: true });
      x.drawImage(bm, 0, 0);
      bm.close();
      return { w, h, d: x.getImageData(0, 0, w, h).data };
    } catch (e) {
      return null;
    }
  };
  const out = await build(parts, center, bt, false, pixels);
  // 写真を取り出して(必要なら縮めて)画像にする。どの壁にも使わなかった写真は、取り出さない
  out.images = [];
  out.raws = []; // 保存用: 写真のもとのバイト列
  const remap = new Map();
  for (const i of new Set(out.groups.filter((g) => g.kind === "t").map((g) => g.img))) {
    const q = imgBytes(i);
    if (!q) continue;
    const { im, bytes } = q;
    remap.set(i, out.images.length);
    out.images.push(await toBitmap(bytes, im.mimeType || "image/jpeg"));
    out.raws.push({ raw: bytes, mime: im.mimeType || "image/jpeg" });
  }
  for (const g of out.groups) if (g.kind === "t") g.img = remap.has(g.img) ? remap.get(g.img) : -1;
  out.groups = out.groups.filter((g) => g.kind !== "t" || g.img >= 0);
  return out;
}

// 写真の大きさ(WebP/PNG/JPEG の頭から読む)。わからなければ null
function imgSize(b, mime) {
  const u = new Uint8Array(b), dv = new DataView(b);
  try {
    if (/webp/.test(mime)) {
      const tag = String.fromCharCode(u[12], u[13], u[14], u[15]);
      if (tag === "VP8 ") return [dv.getUint16(26, true) & 0x3fff, dv.getUint16(28, true) & 0x3fff];
      if (tag === "VP8L") {
        const v = dv.getUint32(21, true);
        return [(v & 0x3fff) + 1, ((v >> 14) & 0x3fff) + 1];
      }
      if (tag === "VP8X") return [(u[24] | (u[25] << 8) | (u[26] << 16)) + 1, (u[27] | (u[28] << 8) | (u[29] << 16)) + 1];
    }
    if (/png/.test(mime)) return [dv.getUint32(16), dv.getUint32(20)];
    if (/jpe?g/.test(mime))
      for (let p = 2; p < u.length - 9; ) {
        if (u[p] !== 0xff) break;
        const m = u[p + 1], len = dv.getUint16(p + 2);
        if (m >= 0xc0 && m <= 0xc3) return [dv.getUint16(p + 7), dv.getUint16(p + 5)];
        p += 2 + len;
      }
  } catch (e) {}
  return null;
}
async function toBitmap(bytes, mime) {
  if (typeof createImageBitmap !== "function") return { bytes, mime };
  try {
    const blob = new Blob([bytes], { type: mime });
    const sz = imgSize(bytes, mime);
    const k = sz ? Math.min(1, TEXMAX / Math.max(sz[0], sz[1])) : 1;
    const opt = k < 1 ? { resizeWidth: Math.round(sz[0] * k), resizeHeight: Math.round(sz[1] * k), resizeQuality: "high" } : {};
    let bm = await createImageBitmap(blob, opt);
    if (bm.width > TEXMAX || bm.height > TEXMAX) {
      const k2 = TEXMAX / Math.max(bm.width, bm.height);
      const small = await createImageBitmap(bm, { resizeWidth: Math.round(bm.width * k2), resizeHeight: Math.round(bm.height * k2), resizeQuality: "high" });
      bm.close();
      bm = small;
    }
    // 大きな写真(4096×4096 で 64MB)は、横長の帯に切って渡す。画面側が、何コマかに分けて描画の装置へ送れるように
    if (STRIP && bm.width * bm.height > 1 << 20) {
      const strips = [], w = bm.width, h = bm.height;
      for (let y = 0; y < h; y += STRIP) strips.push(await createImageBitmap(bm, 0, y, w, Math.min(STRIP, h - y)));
      bm.close();
      return { strips, w, h };
    }
    return { bitmap: bm };
  } catch (e) {
    return { bytes, mime };
  }
}

function decode(draco, arr, ids, comps) {
  const dec = new draco.Decoder();
  const mesh = new draco.Mesh();
  const db = new draco.DecoderBuffer();
  db.Init(arr, arr.byteLength);
  const st = dec.DecodeBufferToMesh(db, mesh);
  draco.destroy(db);
  if (!st.ok() || mesh.ptr === 0) throw new Error("draco: " + st.error_msg());
  const attr = (id, comps) => {
    const a = dec.GetAttributeByUniqueId(mesh, id);
    const n = mesh.num_points() * comps, bytes = n * 4;
    const ptr = draco._malloc(bytes);
    dec.GetAttributeDataArrayForAllPoints(mesh, a, draco.DT_FLOAT32, bytes, ptr);
    const out = new Float32Array(draco.HEAPF32.buffer, ptr, n).slice();
    draco._free(ptr);
    return out;
  };
  const pos = attr(ids.POSITION, 3);
  const bid = ids._BATCHID != null ? attr(ids._BATCHID, 1) : new Float32Array(mesh.num_points());
  const tex = ids.TEXCOORD_0 != null ? attr(ids.TEXCOORD_0, 2) : null;
  const cn = ids.COLOR_0 != null ? comps("COLOR_0") : 0;
  const color = cn ? attr(ids.COLOR_0, cn) : null;
  const nIdx = mesh.num_faces() * 3, bytes = nIdx * 4;
  const ptr = draco._malloc(bytes);
  dec.GetTrianglesUInt32Array(mesh, bytes, ptr);
  const idx = new Uint32Array(draco.HEAPF32.buffer, ptr, nIdx).slice();
  draco._free(ptr);
  draco.destroy(mesh);
  draco.destroy(dec);
  return { pos, bid, idx, tex, color, cn };
}

// ---------- 座標: 地心座標(ECEF)→ アプリの平面(x=東, z=南, y=上) ----------
const A = 6378137, F = 1 / 298.257222101, E2 = F * (2 - F); // GRS80(JGD2011)
function geodetic(x, y, z) {
  const b = A * (1 - F), ep2 = (A * A - b * b) / (b * b);
  const pp = Math.hypot(x, y), th = Math.atan2(z * A, pp * b);
  const lon = Math.atan2(y, x);
  const lat = Math.atan2(z + ep2 * b * Math.sin(th) ** 3, pp - E2 * A * Math.cos(th) ** 3);
  const h = pp / Math.cos(lat) - A / Math.sqrt(1 - E2 * Math.sin(lat) ** 2);
  return { lat, lon, h };
}

// raw: parts の頂点が、もうアプリの座標(地図の建物)
async function build(parts, center, bt, raw, pixels) {
  const { lat, lon, h: hc } = raw ? { lat: 0, lon: 0, h: 0 } : geodetic(center[0], center[1], center[2]);
  const sl = Math.sin(lat), cl = Math.cos(lat), so = Math.sin(lon), co = Math.cos(lon);
  const N = A / Math.sqrt(1 - E2 * sl * sl), M = (A * (1 - E2)) / Math.pow(1 - E2 * sl * sl, 1.5);
  const D = Math.PI / 180;
  const latD = lat / D, lonD = lon / D;
  // アプリの地図(project)と同じ縮尺に合わせる
  const cx = (lonD - R.lon0) * R.kx, cz = -(latD - R.lat0) * R.kz;
  const sx = R.kx / (N * cl * D), sz = R.kz / (M * D);
  const names = bt["gml:name"] || [], usage = bt["bldg:usage"] || [];

  // 1) 全頂点をアプリ座標へ。建物(バッチ)ごとに一番低い所をそろえる(地面の起伏はならす)
  let total = 0;
  for (const pt of parts) total += pt.pos.length / 3;
  const P = new Float32Array(total * 3), B = new Int32Array(total);
  let o = 0;
  for (const pt of parts) {
    const q = pt.pos;
    if (raw) {
      P.set(q, o * 3);
      for (let i = 0; i < q.length; i += 3) B[o++] = pt.bid[i / 3] | 0;
      continue;
    }
    for (let i = 0; i < q.length; i += 3) {
      // glTF は y が上 → 3D Tiles は z が上: (x, y, z) → (x, -z, y)
      const dx = q[i], dy = -q[i + 2], dz = q[i + 1];
      const e = -so * dx + co * dy;
      const n = -sl * co * dx - sl * so * dy + cl * dz;
      const u = cl * co * dx + cl * so * dy + sl * dz;
      P[o * 3] = cx + e * sx;
      P[o * 3 + 1] = u;
      P[o * 3 + 2] = cz - n * sz;
      B[o] = pt.bid[i / 3] | 0;
      o++;
    }
  }
  let maxB = 0;
  for (let i = 0; i < B.length; i++) if (B[i] > maxB) maxB = B[i];
  const NB = maxB + 1;
  const minY = new Float32Array(NB).fill(1e9), maxY = new Float32Array(NB).fill(-1e9);
  const bx0 = new Float32Array(NB).fill(1e9), bx1 = new Float32Array(NB).fill(-1e9), bz0 = new Float32Array(NB).fill(1e9), bz1 = new Float32Array(NB).fill(-1e9);
  for (let i = 0; i < total; i++) {
    const b = B[i], x = P[i * 3], y = P[i * 3 + 1], z = P[i * 3 + 2];
    if (y < minY[b]) minY[b] = y;
    if (y > maxY[b]) maxY[b] = y;
    if (x < bx0[b]) bx0[b] = x;
    if (x > bx1[b]) bx1[b] = x;
    if (z < bz0[b]) bz0[b] = z;
    if (z > bz1[b]) bz1[b] = z;
  }
  // 2) 走る線に近い建物(near)に印をつける。形は残し、建てるか・少し下げて建てるか・外すかは、画面側が道の形を見て決める
  //    (前はここで CLEAR より近いものを全部外していたので、細い道では道ぞいの最初の列の家が、道の外にあっても建たなかった)
  const pts = Array.from({ length: NB }, () => []);
  for (let i = 0; i < total; i++) pts[B[i]].push(P[i * 3], P[i * 3 + 2]);
  const skip = new Uint8Array(NB), near = new Uint8Array(NB);
  let skipped = 0;
  for (let b = 0; b < NB; b++) {
    if (!pts[b].length) continue;
    const d = routeDist(pts[b], bx0[b], bx1[b], bz0[b], bz1[b]);
    if (d < CLEAR) near[b] = 1;
  }
  // 走る線から CRISP_FAR m 以内の建物(crisp)は、壁の写真・無地の色を使わず、写真のない建物と同じ外壁の絵と部品で作る
  const crisp = new Uint8Array(NB);
  if (parts.some((pt) => pt.img != null || pt.color))
    for (let b = 0; b < NB; b++) if (pts[b].length && nearRoute(hull(pts[b]), bx0[b], bx1[b], bz0[b], bz1[b], CRISP_FAR)) crisp[b] = 1;
  const paint = await photoColors(parts, B, P, crisp, pixels); // 写真から読み取った壁の色
  // 3) 三角形ごとに書き出す。写真つきは写真の座標、色つきはその色、色なしは壁に窓の模様・屋根は暗い色
  const groups = new Map();
  const G = (key, kind, img, n) => {
    let g = groups.get(key);
    if (!g) groups.set(key, (g = { kind, img, cap: 0, w: 0, parts: [] }));
    g.cap += n;
    return g;
  };
  // 写真のない建物は、外壁の種類(0=戸建て 1=マンション 2=オフィス・商業)ごとに分ける
  const storeys = bt["bldg:storeysAboveGround"] || [];
  const style = new Uint8Array(NB);
  for (let b = 0; b < NB; b++) {
    const us = String(usage[b] || ""), h = maxY[b] - minY[b], st = +storeys[b] || 0;
    // 0=戸建て 1=マンション 2=オフィス(全面ガラス) 3=タワーマンション 4=商業ビル(店の入ったビル) 5=戸建て(黒い外壁) 6=オフィス(横長の窓の帯) 7=オフィス(柱と四角い窓)
    const hk = hash(b * 53 + Math.round(bx0[b] * 3)), house = hk < 0.22 ? 5 : 0;
    // オフィスの外壁は3種類。高いビルほど、全面ガラスが多い
    const ok = hash(b * 2377 + Math.round(bz0[b] * 3)), off = ok < (h >= 45 ? 0.6 : h >= 20 ? 0.42 : 0.24) ? 2 : ok < (h >= 45 ? 0.78 : h >= 20 ? 0.72 : 0.62) ? 6 : 7;
    if (/共同住宅/.test(us)) style[b] = h >= 45 || st >= 15 ? 3 : h >= 7 || st >= 3 ? 1 : house;
    else if (/商業|宿泊|娯楽|商業系複合/.test(us)) style[b] = h >= 45 ? off : h >= 7 ? 4 : house;
    else if (/業務|官公庁|文教|医療|運輸/.test(us)) style[b] = h >= 9 ? off : house;
    else if (/住宅/.test(us)) style[b] = h >= 45 ? 3 : h >= 12 ? 1 : house;
    else style[b] = h >= 45 ? 3 : h >= 22 ? (hk < 0.5 ? off : 4) : h >= 11 ? (hk < 0.75 ? 1 : 4) : house;
  }
  // 地図の建物(raw: 平らな箱をのばした形)だけ: ほかの建物の中にすっぽり隠れる物は作らない(見た目は変わらない)
  // ・となりの建物の中に入る建物(建物の輪郭と、その中の「部分」が重なって二重にある所など)
  // ・くっついて建つ建物の境の壁と、そこに付く部品(hidBox)
  // PLATEAU の建物は屋根の形があって「箱の高さ=壁の高さ」とは限らないので、調べない
  let hidPt = null;
  if (raw) {
    // 足もとの辺(下の2点が地面にある壁の三角形)= 建物の輪郭
    const EDG = Array.from({ length: NB }, () => []);
    let b0 = 0;
    for (const pt of parts) {
      const ix = pt.idx;
      for (let t = 0; t < ix.length; t += 3) {
        const b = B[b0 + ix[t]], lo = [];
        for (let j = 0; j < 3; j++) if (P[(b0 + ix[t + j]) * 3 + 1] < minY[b] + 0.05) lo.push(b0 + ix[t + j]);
        if (lo.length === 2) EDG[b].push(P[lo[0] * 3], P[lo[0] * 3 + 2], P[lo[1] * 3], P[lo[1] * 3 + 2]);
      }
      b0 += pt.pos.length / 3;
    }
    const CELL = 20, grid = new Map(), ck = (x, z) => Math.floor(x / CELL) * 100003 + Math.floor(z / CELL);
    for (let b = 0; b < NB; b++) {
      if (skip[b] || EDG[b].length < 12) continue;
      for (let i = Math.floor(bx0[b] / CELL); i <= Math.floor(bx1[b] / CELL); i++)
        for (let j = Math.floor(bz0[b] / CELL); j <= Math.floor(bz1[b] / CELL); j++) {
          const k = i * 100003 + j;
          let l = grid.get(k);
          if (!l) grid.set(k, (l = []));
          l.push(b);
        }
    }
    // 点が建物 a の輪郭の中か(横に線を引いて、輪郭を何回またぐか)
    const inside = (a, x, z) => {
      if (x <= bx0[a] || x >= bx1[a] || z <= bz0[a] || z >= bz1[a]) return false;
      const e = EDG[a];
      let c = false;
      for (let i = 0; i < e.length; i += 4) if (e[i + 1] > z !== e[i + 3] > z && x < e[i] + ((z - e[i + 1]) * (e[i + 2] - e[i])) / (e[i + 3] - e[i + 1])) c = !c;
      return c;
    };
    // 点 (x, z) が、どれかの建物(not 以外。高さ y0〜y1 をすっかり覆う)の中にあるか
    hidPt = (x, z, y0, y1, not) => {
      for (const a of grid.get(ck(x, z)) || []) if (a !== not && !skip[a] && minY[a] <= y0 + 0.01 && maxY[a] >= y1 - 0.01 && inside(a, x, z)) return true;
      return false;
    };
    // q = [x, z, ...] の点が全部、同じ1つの建物(not 以外。高さ y0〜y1 をすっかり覆う)の中にあるか
    const inOne = (q, y0, y1, not) => {
      let c = (grid.get(ck(q[0], q[1])) || []).filter((a) => a !== not && !skip[a] && minY[a] <= y0 + 0.01 && maxY[a] >= y1 - 0.01 && inside(a, q[0], q[1]));
      for (let i = 2; i < q.length && c.length; i += 2) c = c.filter((a) => inside(a, q[i], q[i + 1]));
      return c.length > 0;
    };
    // ほかの建物にすっぽり入る建物は建てない(同じ形が2つあるときは、片方だけ残す)。
    // 寄棟の屋根をのせるかもしれない小さな家は、屋根(軒の出 0.5m・高さ 2.6m まで)も入るときだけ
    for (let b = 0; b < NB; b++) {
      if (skip[b] || EDG[b].length < 12) continue;
      const h = maxY[b] - minY[b], st = style[b];
      const hs = (st === 0 || st === 5) && h >= 2.6 && h <= 10.5 && bx1[b] - bx0[b] <= 24 && bz1[b] - bz0[b] <= 24;
      const grow = hs ? 0.6 : -0.05, cx = (bx0[b] + bx1[b]) / 2, cz = (bz0[b] + bz1[b]) / 2, e = EDG[b], q = [];
      for (let i = 0; i < e.length; i += 2) {
        const dx = e[i] - cx, dz = e[i + 1] - cz, d = Math.hypot(dx, dz) || 1;
        q.push(e[i] + (dx / d) * grow, e[i + 1] + (dz / d) * grow);
      }
      // 同じ形の家が2つ重なるとき(どちらにも同じ屋根がのる)は、片方だけ
      const same = (a) => a !== b && !skip[a] && (style[a] === 0 || style[a] === 5) && Math.abs(bx0[a] - bx0[b]) + Math.abs(bx1[a] - bx1[b]) + Math.abs(bz0[a] - bz0[b]) + Math.abs(bz1[a] - bz1[b]) < 0.05 && Math.abs(minY[a] - minY[b]) + Math.abs(maxY[a] - maxY[b]) < 0.05 && EDG[a].length === EDG[b].length;
      if ((hs && (grid.get(ck(cx, cz)) || []).some(same)) || inOne(q, minY[b], maxY[b] + (hs ? 2.7 : 0), b)) (skip[b] = 1), skipped++;
    }
  }
  // 部品(put の場所・向き・大きさ)が、建物の中にすっぽり隠れるか(となりどうしの建物にまたがってもよい)。
  // 部品の形(画面側の KIT_*: 横 ±0.5・高さ -0.5〜1・奥行き 0〜1。階段は横 ±1.5・高さ 4・奥行き 1.1)の広がりを、15cm 大きめに見て、横は 1m・奥行きは 0.25m ごとの点を調べる(建物のすき間に出ている物は残す)。
  // 前の点から調べる(ふつうの壁の部品は、最初の点ですぐに「見える」とわかる)
  const hidBox = (kit, x, y, z, nx, nz, sx, sy, sz) => {
    const st = kit === KIT_STAIR, M = 0.15;
    const X1 = (st ? 1.5 : 0.5) * sx + M, Y0 = y + (st ? -0.2 : -0.5) * sy - M, Y1 = y + (st ? 4 : 1) * sy + M, Z0 = -M, Z1 = (st ? 1.1 : 1) * sz + M;
    const na = Math.ceil((2 * X1) / 1), nd = Math.ceil((Z1 - Z0) / 0.25);
    for (let j = nd; j >= 0; j--) {
      const d = Z0 + ((Z1 - Z0) * j) / nd;
      for (let i = 0; i <= na; i++) {
        const a = -X1 + (2 * X1 * i) / na;
        if (!hidPt(x + nz * a + nx * d, z - nx * a + nz * d, Y0, Y1, -1)) return false;
      }
    }
    return true;
  };
  const PG = [];
  {
    const cnt = new Float64Array(FW.length); // 外壁の種類ごとの、頂点の数
    let b0 = 0;
    for (const pt of parts) {
      const ix = pt.idx;
      pt.g = pt.img != null ? G("t" + pt.img, "t", pt.img, ix.length) : pt.color ? G("c", "c", null, ix.length) : null;
      for (let t = 0; t < ix.length; t += 3) {
        const b = B[b0 + ix[t]];
        if (!skip[b] && (!pt.g || crisp[b])) cnt[style[b]] += 3;
      }
      b0 += pt.pos.length / 3;
    }
    // (屋根を足すぶん、少し多めに場所を取る)
    for (let k = 0; k < FW.length; k++) if (cnt[k]) (PG[k] = G("p" + k, "p", null, cnt[k] * 8)), (PG[k].style = k);
  }
  // anc: その頂点が属する建物の「中心x・足もとy・中心z」。近づくと建物ごとに立ち上がる動きに使う
  for (const g of groups.values()) Object.assign(g, { pos: new Float32Array(g.cap * 3), nor: new Int8Array(g.cap * 3), uv: new Float32Array(g.cap * 2), col: new Uint8Array(g.cap * 3), anc: new Float32Array(g.cap * 3) });
  // 戸建ての屋根: 箱のまま(屋根が平ら)の小さな家には、寄棟(よせむね)の屋根をのせる
  const house = new Uint8Array(NB), hx = new Float32Array(NB * 8); // 軸x, 軸z, 中心x, 中心z, 棟の半分の長さ, 屋根の高さ, 壁の高さ, 家の幅の半分
  const slopeB = new Uint8Array(NB); // 傾いた屋根がある建物(屋上の物は置かない)
  {
    const slope = slopeB, other = new Uint8Array(NB), top = Array.from({ length: NB }, () => null);
    let b0 = 0;
    for (const pt of parts) {
      const ix = pt.idx, plain = pt.img == null && !pt.color;
      for (let t = 0; t < ix.length; t += 3) {
        const ia = b0 + ix[t], ib = b0 + ix[t + 1], ic = b0 + ix[t + 2], b = B[ia];
        if (skip[b]) continue;
        if (!plain && !crisp[b]) { other[b] = 1; continue; }
        if (style[b] !== 0 && style[b] !== 5) continue;
        const ux = P[ib * 3] - P[ia * 3], uy = P[ib * 3 + 1] - P[ia * 3 + 1], uz = P[ib * 3 + 2] - P[ia * 3 + 2];
        const vx = P[ic * 3] - P[ia * 3], vy = P[ic * 3 + 1] - P[ia * 3 + 1], vz = P[ic * 3 + 2] - P[ia * 3 + 2];
        const nx = uy * vz - uz * vy, ny = uz * vx - ux * vz, nz = ux * vy - uy * vx, L = Math.hypot(nx, ny, nz) || 1;
        const a = Math.abs(ny / L);
        if (a <= 0.55) continue;
        if (a < 0.97) { slope[b] = 1; continue; }
        for (const i of [ia, ib, ic]) if (P[i * 3 + 1] >= maxY[b] - 0.05) (top[b] || (top[b] = [])).push(P[i * 3], P[i * 3 + 2]);
      }
      b0 += pt.pos.length / 3;
    }
    for (let b = 0; b < NB; b++) {
      const q = top[b], h = maxY[b] - minY[b];
      if (!q || q.length < 6 || slope[b] || other[b] || h < 2.6 || h > 10.5 || bx1[b] - bx0[b] > 24 || bz1[b] - bz0[b] > 24) continue;
      // 屋根の点の広がりから、家の長い向き(棟の向き)を出す
      let mx = 0, mz = 0;
      const n = q.length / 2;
      for (let i = 0; i < q.length; i += 2) (mx += q[i]), (mz += q[i + 1]);
      (mx /= n), (mz /= n);
      let sxx = 0, szz = 0, sxz = 0;
      for (let i = 0; i < q.length; i += 2) {
        const dx = q[i] - mx, dz = q[i + 1] - mz;
        (sxx += dx * dx), (szz += dz * dz), (sxz += dx * dz);
      }
      const ang = 0.5 * Math.atan2(2 * sxz, sxx - szz);
      let ax = Math.cos(ang), az = Math.sin(ang);
      let a0 = 1e9, a1 = -1e9, p0 = 1e9, p1 = -1e9;
      for (let i = 0; i < q.length; i += 2) {
        const dx = q[i] - mx, dz = q[i + 1] - mz, a = dx * ax + dz * az, pp = -dx * az + dz * ax;
        if (a < a0) a0 = a;
        if (a > a1) a1 = a;
        if (pp < p0) p0 = pp;
        if (pp > p1) p1 = pp;
      }
      let hl = (a1 - a0) / 2, hw = (p1 - p0) / 2;
      const ca = (a0 + a1) / 2, cp = (p0 + p1) / 2;
      const cxb = mx + ax * ca - az * cp, czb = mz + az * ca + ax * cp;
      if (hw > hl) [ax, az, hl, hw] = [-az, ax, hw, hl];
      if (hw < 1.2) continue;
      house[b] = 1;
      hx.set([ax, az, cxb, czb, Math.max(0, hl - hw), Math.min(2.6, Math.max(0.9, hw * 0.55)), h, hw], b * 8);
    }
  }
  // ---- 細部(本当の形として足す): 窓枠・水切り・面格子・玄関の庇・室外機・ベランダ・外廊下と鉄骨階段・店の看板とテント・屋上の機械 ----
  // 壁の三角形のうち、下の2点が地面にあるものから「建物の足もとの辺」と外向きがわかる。その辺にそって部品を置く。
  // 形そのものは画面側の部品(KIT_*)を使い回す(インスタンス描画)。ここでは「どの部品を・どこに・どの向き・大きさ・色で」だけを書き出す。
  // 窓枠は、外壁の絵の窓の位置(u = 壁にそった距離 / FW, v = 高さ / FH)から計算して、絵の窓にぴったり重ねる
  // 壁の割り付け: 1階の店(6mごと)・玄関・窓を、壁の端から割り付ける(前は街の座標のまま貼っていたので、壁の端で店や窓が途中で切れていた)。
  // s: 壁にそった位置(= -x*nz + z*nx)。s0〜s1 が壁、y0〜y1 が高さ、sh: 絵の位置のずらし、h: 壁ごとの乱数。
  // 商業ビル・オフィス: n: 店の数、m0: s0 から最初の店まで。店が1つも入らない短い壁(n = 0)は、1階も上の階と同じ窓の壁にする。plain: 窓も入らない細い壁
  const WALLS = new Array(NB);
  const wallAt = (b, nx, nz, d) => {
    for (const w of WALLS[b] || []) if (Math.abs(w.d - d) < 0.05 && w.nx * nx + w.nz * nz > 0.9995) return w;
    return null;
  };
  {
    let b0 = 0;
    for (const pt of parts) {
      const ix = pt.idx;
      for (let t = 0; t < ix.length; t += 3) {
        const V = [b0 + ix[t], b0 + ix[t + 1], b0 + ix[t + 2]], b = B[V[0]];
        if (skip[b] || (pt.g && !crisp[b])) continue;
        const [p, q, r] = V.map((i) => [P[i * 3], P[i * 3 + 1], P[i * 3 + 2]]);
        const ux = q[0] - p[0], uy = q[1] - p[1], uz = q[2] - p[2], vx = r[0] - p[0], vy = r[1] - p[1], vz = r[2] - p[2];
        let nx = uy * vz - uz * vy, nz = ux * vy - uy * vx;
        const ny = uz * vx - ux * vz, l = Math.hypot(nx, nz);
        if (l < 1e-6 || Math.abs(ny) > l * 0.2) continue;
        (nx /= l), (nz /= l);
        const d = p[0] * nx + p[2] * nz;
        let w = wallAt(b, nx, nz, d);
        if (!w) (WALLS[b] || (WALLS[b] = [])).push((w = { nx, nz, d, s0: 1e9, s1: -1e9, y0: 1e9, y1: -1e9 }));
        for (const o of [p, q, r]) {
          const s = -o[0] * nz + o[2] * nx;
          if (s < w.s0) w.s0 = s;
          if (s > w.s1) w.s1 = s;
          if (o[1] < w.y0) w.y0 = o[1];
          if (o[1] > w.y1) w.y1 = o[1];
        }
      }
      b0 += pt.pos.length / 3;
    }
    // 家・マンション: 壁の端で切りたくない所 [左, 右](m)。K: 上の階の窓(FW ごとにくり返す)、G: 1階の玄関・窓・室外機(GR ごとにくり返す)
    const K = { 0: [[0.88, 3.0], [4.05, 5.68]], 5: [[0.77, 1.58], [2.95, 5.68]], 1: [[0.24, 3.47], [3.78, 7.04]], 3: [[0.26, 1.88], [1.98, 3.54], [3.64, 5.2], [5.3, 6.94]] }, G = { 0: [], 5: [], 1: [[8.35, 12.85]], 3: [[7.4, 14.2], [0.45, 3.15], [3.75, 6.45], [14.85, 17.55], [18.15, 20.85]] }, GR = { 0: 21, 5: 21, 1: 21.6, 3: 21.6 };
    for (let n = 0; n < 3; n++) {
      const x0 = n * 7, a = [[x0 + [1.0, 4.6, 2.9][n] - 0.25, 1.4], [x0 + [3.4, 1.0, 5.0][n] - 0.12, 1.84], [x0 + [5.6, 3.0, 0.6][n] - 0.04, 0.88]].map(([p, q]) => [p, p + q]);
      G[0].push(...a);
      G[5].push([x0 + [0.45, 4.05, 2.35][n], x0 + [2.45, 6.05, 4.35][n]], ...a.slice(1));
      if (n !== 1) for (const dx of [0.8, 4.4]) G[1].push([n * 7.2 + dx - 0.1, n * 7.2 + dx + 2.6]);
    }
    const cutAt = (I, W, p) => {
      p -= Math.floor(p / W) * W;
      for (const [a, z] of I) if (p > a && p < z) return 1;
      return 0;
    };
    // 壁の中に、まるごと入る数
    const inside = (I, W, p, q) => {
      let n = 0;
      for (const [a, z] of I) n += Math.max(0, Math.floor((q - z) / W) - Math.ceil((p - a) / W) + 1);
      return n;
    };
    for (let b = 0; b < NB; b++)
      for (const w of WALLS[b] || []) {
        if (!isOff(style[b]) && style[b] !== 4) {
          // 絵を 0.25m ずつずらして、壁の端で切れる窓や玄関がいちばん少ない所をさがす(同じなら、まるごと入る数が多い所。あとは壁ごとの乱数)
          const st = style[b], L = w.s1 - w.s0, H = w.y1 - w.y0, r = hash(b * 61 + Math.round(w.nx * 9) * 7 + Math.round(w.nz * 9) * 131 + Math.round(L)), fl = Math.min(4, Math.max(0, Math.floor((H - 3.4) / (FH[st] / 2) + 0.4)));
          let best = 1e9, N = GR[st] * 4, k0 = Math.floor(r * N);
          w.sh = 0;
          if (L > 0.5)
            for (let j = 0; j < N; j++) {
              const p = ((k0 + j) % N) / 4, q = p + L;
              let c = 1.5 * (cutAt(G[st], GR[st], p) + cutAt(G[st], GR[st], q)) + fl * (cutAt(K[st], FW[st], p) + cutAt(K[st], FW[st], q));
              if (c > best) continue;
              c -= 0.1 * Math.min(4, inside(G[st], GR[st], p, q)) + 0.06 * fl * Math.min(4, inside(K[st], FW[st], p, q)) + 0.05 * hash(k0 + j);
              if (c < best) (best = c), (w.sh = p - w.s0);
            }
          continue;
        }
        const L = w.s1 - w.s0, n = Math.floor((L - 0.3) / 6), h = (w.h = hash(b * 61 + Math.round(w.nx * 9) * 7 + Math.round(w.nz * 9) * 131 + Math.round(L)));
        w.n = Math.max(0, n);
        if (w.n) {
          // あまりが小さければ両はしに分け、大きければ片側に寄せて、上の階への入口にする
          const m = L - 6 * n;
          w.m0 = m < 1.3 ? m / 2 : h < 0.5 ? 0.15 : m - 0.15;
          w.sh = 6 * Math.floor(h * 97.3 % 4) - (w.s0 + w.m0);
        } else {
          const p = style[b] === 4 ? 2 : style[b] === 7 ? 3 : 1.5, k = Math.max(1, Math.floor((L - 0.1) / p));
          w.sh = -(w.s0 + (L - p * k) / 2);
          w.plain = (style[b] === 4 && L < 1.72) || (style[b] === 7 && L < 2.6) || (style[b] === 6 && L < 1.4);
        }
      }
  }
  const INST = [];
  const roofDone = new Uint8Array(NB);
  // 屋上に物を置ける建物の、平らな屋根の三角形 [x, z, x, z, x, z, 足もとからの高さ, ...]。
  // 屋上の機械室・室外機・タンクは、この上にのる所にだけ置く(前は建物の中心からの距離だけで置いていて、細い建物や L 字の建物では、屋根の外の空中に室外機が浮いていた)
  const FLAT = new Array(NB);
  {
    let b0 = 0;
    for (const pt of parts) {
      const ix = pt.idx;
      for (let t = 0; t < ix.length; t += 3) {
        const i = (b0 + ix[t]) * 3, j = (b0 + ix[t + 1]) * 3, k = (b0 + ix[t + 2]) * 3, b = B[b0 + ix[t]];
        if (skip[b] || style[b] < 1 || style[b] === 5 || maxY[b] - minY[b] < 9) continue;
        const lo = Math.min(P[i + 1], P[j + 1], P[k + 1]);
        if (Math.max(P[i + 1], P[j + 1], P[k + 1]) - lo > 0.06 || lo < minY[b] + 5) continue;
        (FLAT[b] || (FLAT[b] = [])).push(P[i], P[i + 2], P[j], P[j + 2], P[k], P[k + 2], lo - minY[b]);
      }
      b0 += pt.pos.length / 3;
    }
  }
  const onRoof = (b, h, x, z) => {
    const q = FLAT[b];
    if (q)
      for (let i = 0; i < q.length; i += 7) {
        if (Math.abs(q[i + 6] - h) > 0.4) continue;
        const a = (q[i + 2] - q[i]) * (z - q[i + 1]) - (q[i + 3] - q[i + 1]) * (x - q[i]), c = (q[i + 4] - q[i + 2]) * (z - q[i + 3]) - (q[i + 5] - q[i + 3]) * (x - q[i + 2]), d = (q[i] - q[i + 4]) * (z - q[i + 5]) - (q[i + 1] - q[i + 5]) * (x - q[i + 4]);
        if ((a >= 0 && c >= 0 && d >= 0) || (a <= 0 && c <= 0 && d <= 0)) return true;
      }
    return false;
  };
  let exA = [0, 0, 0];
  // 置く: 部品・場所(x, y, z。y は本当の高さ)・外向き(nx, nz)・大きさ・色(0〜255)・fl(1=写真の街でも消さない)
  const put = (kit, x, y, z, nx, nz, sx, sy, sz, c, fl = 0) => (hidPt && hidBox(kit, x, y, z, nx, nz, sx, sy, sz)) || INST.push(kit, x, y, z, Math.atan2(nx, nz), sx, sy, sz, c[0] / 255, c[1] / 255, c[2] / 255, exA[0], exA[1], exA[2], fl);
  // 絵の模様(1枚の幅 W m)の中の横の位置 off(m)が、この辺のどこ(辺の中心からの距離 t)に来るか。辺の中に収まるものを全部
  const along = (E, W, off, half, fn) => {
    const sm = -E.mx * E.nz + E.mz * E.nx + (E.sh || 0), sg = -E.ex * E.nz + E.ez * E.nx, hl = E.L / 2 - half - 0.1;
    if (hl <= 0 || Math.abs(sg) < 0.5) return;
    const k0 = Math.floor((sm - E.L / 2) / W) - 1, k1 = Math.ceil((sm + E.L / 2) / W) + 1;
    for (let k = k0; k <= k1; k++) {
      const t = (k * W + off - sm) / sg;
      if (t >= -hl && t <= hl) fn(t, k);
    }
  };
  // 絵の窓(1枚に2階ぶん。上の階が y=0〜128px)の高さ。1階(3.2mまで)は別の絵なので除く
  // low: 1階も同じ絵の壁(店の無い短い壁)
  const rows = (st, y0p, y1p, hB, fn, low) => {
    const F = FH[st];
    for (let j = 0; j * F < hB; j++)
      for (const fy of [128, 0]) {
        const yb = j * F + F * (1 - (fy + y1p) / 256), yt = j * F + F * (1 - (fy + y0p) / 256);
        if (yb >= (low ? 0.3 : 3.3) && yt <= hB - 0.35) fn(yb, yt, j * 2 + (fy ? 0 : 1));
      }
  };
  // 外壁の絵の窓: [左px, 右px, 上px, 下px, 部品]
  const WINS = { 0: [[34, 108, 38, 92, KIT_WIN2], [150, 206, 38, 92, KIT_WIN2]], 5: [[30, 56, 30, 100, KIT_WIN1], [110, 206, 44, 78, KIT_WIN3]], 1: [[14, 114, 20, 90, KIT_WIN2], [142, 242, 20, 90, KIT_WIN2]], 4: [[14, 72, 34, 84, KIT_WIN2], [99, 157, 34, 84, KIT_WIN2], [184, 242, 34, 84, KIT_WIN2]], 7: [[19.2, 108.8, 35.4, 96, KIT_WIN2], [147.2, 236.8, 35.4, 96, KIT_WIN2]] };
  const FRAME = [[238, 238, 234], [178, 182, 186], [82, 68, 58], [46, 46, 48]], METAL = [[72, 78, 86], [186, 190, 194], [124, 128, 132], [98, 84, 70], [46, 48, 52], [204, 207, 210]];
  // 文字の入った看板(絵は city.js の signSheet)。色のかわりに、絵の番号を渡す(2つ目の数 510 が印。ふつうの色は 255 まで)
  const BAND = (k) => [k * 255, 510, 0], PLATE = (k) => [k * 255, 510, 255], NAMEP = (h) => [h * 255, 510, 765], pick = (L, r) => L[Math.floor(r * L.length)];
  const UPPER = [8, 9, 10, 11, 12, 13, 15, 16, 17, 24, 26, 27, 28, 29, 30, 31, 34, 35, 0, 18, 6]; // 上の階に入る店・事務所
  // 1階の店: [看板の番号, 正面と中の種類(city.js の shopSheet)]
  const STREET = [[0, 0], [1, 0], [2, 4], [3, 4], [4, 1], [5, 1], [6, 5], [7, 2], [7, 2], [8, 11], [9, 6], [11, 3], [14, 6], [14, 6], [15, 11], [16, 11], [18, 0], [19, 4], [20, 4], [21, 4], [22, 8], [23, 7], [25, 8], [26, 3], [32, 8], [33, 8]];
  // 正面の縦の枠(左からの m。絵の枠と同じ場所)と、その色
  const BARS = [[3.06, 4.17, 5.24], [1.74, 3.52, 4.76], [1.43, 2.8, 4.17], [1.95, 3.88, 5.0], [1.82, 2.8, 3.78], [1.4, 2.8, 4.2], [2.15, 3.37], [0.08, 5.52], [2.46, 3.76], [2.8], [1.4, 2.8, 4.2], [2.69, 3.41, 4.13]];
  const BARC = [[66, 46, 33], [38, 58, 48], [196, 200, 203], [232, 228, 219], [96, 66, 40], [30, 32, 36], [160, 166, 170], [70, 89, 74], [206, 213, 218], [138, 142, 145], [44, 47, 51], [226, 230, 230]];
  const CANC = [[96, 98, 102], [212, 210, 204], [122, 88, 64], [58, 82, 66], [140, 48, 42], [50, 66, 94], [186, 180, 168]]; // 1階の庇
  // hB: 建物の高さ、hE: この壁の高さ(傾いた屋根の建物では、軒の高さまでの壁がある。窓などは壁の高さまで)
  function extras(b, st, ax, az, bx, bz, nx, nz, y0, hR, ei, hs, hE) {
    const L = Math.hypot(bx - ax, bz - az), hB = Math.min(hR, hE);
    // 低すぎる壁には、窓・玄関・室外機・店の看板などを付けない(屋根より上に、窓や管だけが浮いてしまう)
    if (L < 1.2 || hB < (st === 0 || st === 5 ? LOW_H : 3.3)) return;
    const ex = (bx - ax) / L, ez = (bz - az) / L, nl = Math.hypot(nx, nz) || 1;
    nx /= nl;
    nz /= nl;
    const mx = (ax + bx) / 2, mz = (az + bz) / 2, hk = hash(b * 131 + ei * 17 + Math.round(ax));
    const bk = hash(b * 977 + Math.round(bx0[b] * 7)), bk2 = hash(b * 389 + 11); // 建物ごとの選び(どの辺でも同じ)
    const wa = wallAt(b, nx, nz, mx * nx + mz * nz), wl = isOff(st) || st === 4 ? wa : null;
    const E = { mx, mz, ex, ez, nx, nz, L, sh: wa ? wa.sh : 0 };
    exA = [(bx0[b] + bx1[b]) / 2, y0, (bz0[b] + bz1[b]) / 2];
    // P: 辺の中心から t・壁から外へ d・高さ y(足もとから)に置く。B: 壁から d0〜d1、高さ ya〜yb の箱(長さ len)
    const P = (kit, t, d, y, sx, sy, sz, c, fl) => put(kit, mx + ex * t + nx * d, y0 + y, mz + ez * t + nz * d, nx, nz, sx, sy, sz, c, fl);
    const B = (kit, t, len, d0, d1, ya, yb, c, fl) => P(kit, t, d0, ya, len, yb - ya, d1 - d0, c, fl);
    const house = st === 0 || st === 5;
    // 庇(厚み・水切りつき)と、下で支える腕(長さ len を、およそ step mごとに)。d: 出、ya〜yb: 板の下と上
    const CAN = (t, len, d, ya, yb, c, step, fl) => {
      B(KIT_CANOPY, t, len, 0, d, ya, yb, c, fl);
      if (!step) return;
      const nb = Math.max(2, Math.round(len / step) + 1), bc = c.map((v) => v * 0.86), bh = Math.min(0.42, 0.18 + d * 0.22);
      for (let i = 0; i < nb; i++) B(KIT_BRK, t + (-0.5 + 0.1 / len + (i * (1 - 0.2 / len)) / (nb - 1)) * len, 0.05, 0, d * 0.62, ya - bh, ya, bc, fl);
    };
    const fc = st === 5 ? [34, 34, 36] : st === 1 ? (bk < 0.6 ? [178, 182, 186] : [112, 96, 80]) : st === 4 ? [186, 188, 190] : st === 7 ? METAL[Math.floor(hash(b * 311 + 29) * METAL.length)] : FRAME[Math.floor(bk * 4)];
    // 上の階の窓: 枠・水切り・中桟。戸建ては、シャッターボックスや戸袋、小さな窓の面格子
    const W = WINS[st];
    if (W && L >= 1.6) {
      const shut = house && bk2 > 0.5, tob = st === 0 && bk2 > 0.25 && bk2 <= 0.5;
      for (const [x0p, x1p, y0p, y1p, kit] of W) {
        const w = ((x1p - x0p) / 256) * FW[st];
        along(E, FW[st], ((x0p + x1p) / 512) * FW[st], w / 2 + 0.08, (t) =>
          rows(st, y0p, y1p, hB, (yb, yt) => {
            const h = yt - yb;
            P(kit, t, 0, (yb + yt) / 2, w, h, 1, fc);
            if (shut && w > 1) B(KIT_BOX, t, w + 0.16, 0, 0.2, yt + 0.06, yt + 0.32, fc);
            else if (tob && w > 1.2) {
              const off = w * 0.75 + 0.08;
              for (const sgn of [1, -1]) if (Math.abs(t + sgn * off) + w * 0.25 < L / 2 - 0.1) { B(KIT_BOX, t + sgn * off, w * 0.5, 0, 0.13, yb - 0.06, yt + 0.06, [216, 208, 192]); break; }
            }
            if (st === 0 && x0p === 150 && hk < 0.6) B(KIT_BARS, t, w + 0.06, 0.07, 0.1, yb - 0.03, yt + 0.03, [206, 206, 202]);
          }, wl && !wl.n)
        );
      }
      // 窓と窓の間の壁: 浴室・トイレ・階段の小さな窓(面格子つき・くもりガラス)か、換気フード。
      // 横の壁(道に対して斜め・横向きの面)も同じように作り込む(大きな無地の面が残らないように)
      const gap = { 0: 129, 5: 83, 1: 128, 4: null }[st];
      if (gap != null) {
        const gx = (gap / 256) * FW[st], sw = st === 1 ? 0 : 0.46;
        along(E, FW[st], gx, Math.max(sw, 0.2) / 2 + 0.05, (t, k) =>
          rows(st, W[0][2], W[0][3], hB, (yb, yt, j) => {
            const r = hash(b * 53 + k * 7 + j * 13 + ei);
            if (sw && r < 0.55) {
              const y1 = yt - 0.05, y0 = Math.max(yb, y1 - 0.72);
              B(KIT_GBOX, t, sw, 0, 0.012, y0, y1, [196, 206, 212]);
              P(KIT_WIN1, t, 0, (y0 + y1) / 2, sw, y1 - y0, 1, fc);
              B(KIT_BARS, t, sw + 0.06, 0.07, 0.1, y0 - 0.03, y1 + 0.03, [206, 206, 202]); // 面格子
            } else if (r < 0.85) P(KIT_VENT, t, 0, yt - 0.28, 0.2, 0.2, 0.13, [230, 230, 226]); // 換気フード
          })
        );
      }
    }
    // 1階(外壁の1階の絵と同じ並び)
    if (house) {
      const cc = bk < 0.5 ? [86, 88, 92] : [226, 224, 218], dc = FRAME[Math.floor(bk2 * 4)];
      for (let n = 0; n < 3; n++) {
        const x0 = n * 7;
        along(E, 21, x0 + [1.0, 4.6, 2.9][n] + 0.45, 0.7, (t) => {
          P(KIT_DOOR, t, 0, 0, 0.9, 2.1, 1, dc);
          CAN(t, 1.4, 0.66, 2.22, 2.32, cc, 1.2); // 玄関の庇(腕で支える)
          B(KIT_EBOX, t + 0.47, 0.12, 0.06, 0.16, 1.72, 1.92, [255, 232, 184]); // 玄関の灯り
        });
        along(E, 21, x0 + [3.4, 1.0, 5.0][n] + 0.8, 0.9, (t) => {
          P(KIT_WIN2, t, 0, 1.55, 1.6, 1.1, 1, fc);
          if (n !== 1) B(KIT_BARS, t, 1.66, 0.07, 0.1, 0.97, 2.13, [214, 214, 210]); // 面格子
        });
        along(E, 21, x0 + [5.6, 3.0, 0.6][n] + 0.4, 0.45, (t) => {
          P(KIT_AC, t, 0, 0, 1, 1, 1, [238, 238, 234]);
          B(KIT_BOX, t + 0.31, 0.08, 0, 0.08, 0.5, 2.6, [232, 232, 228]); // 配管の化粧カバー
        });
        if (n === 0) {
          along(E, 21, x0 + 0.45 + 0.16, 0.2, (t) => B(KIT_BOX, t, 0.34, 0, 0.12, 0.98, 1.44, [156, 47, 42])); // 郵便受け
          along(E, 21, x0 + 6.6 + 0.12, 0.15, (t) => B(KIT_BOX, t, 0.26, 0, 0.1, 0.5, 1.4, [204, 204, 200])); // メーター
        }
      }
      // 1階の換気フード・小さな窓(玄関・窓・室外機のすき間に)
      for (let n = 0; n < 3; n++) {
        const x0 = n * 7;
        along(E, 21, x0 + [3.0, 6.3, 2.65][n], 0.15, (t) => P(KIT_VENT, t, 0, 2.38, 0.2, 0.2, 0.13, [230, 230, 226]));
        if (n !== 1)
          along(E, 21, x0 + [2.3, 0, 2.0][n], 0.3, (t) => {
            B(KIT_GBOX, t, 0.42, 0, 0.012, 1.45, 2.05, [196, 206, 212]);
            P(KIT_WIN1, t, 0, 1.75, 0.42, 0.6, 1, fc);
            B(KIT_BARS, t, 0.48, 0.07, 0.1, 1.42, 2.08, [206, 206, 202]);
          });
      }
      // 基礎(コンクリートの帯)と土台の水切り、2階の床の高さの帯(胴差しの水切り)。大きな壁を上下に区切る
      const wc = colors[b] || pal(b);
      // 1階の絵の玄関と室外機の前はあける(辺の端で部品を置かなかった所も、絵には描いてあるので)
      const gaps = [];
      for (let n = 0; n < 3; n++) {
        along(E, 21, n * 7 + [1.0, 4.6, 2.9][n] + 0.45, -0.5, (t) => gaps.push([t - 0.56, t + 0.56]));
        along(E, 21, n * 7 + [5.6, 3.0, 0.6][n] + 0.4, -0.5, (t) => gaps.push([t - 0.48, t + 0.48]));
      }
      gaps.sort((a, c) => a[0] - c[0]);
      let s0 = -L / 2 + 0.01;
      for (const [g0, g1] of [...gaps, [L / 2 - 0.01, L]]) {
        const s1 = Math.min(L / 2 - 0.01, g0);
        if (s1 - s0 > 0.1) {
          B(KIT_BOX, (s0 + s1) / 2, s1 - s0, 0, 0.015, 0, 0.4, [150, 150, 146]);
          B(KIT_BOX, (s0 + s1) / 2, s1 - s0, 0, 0.035, 0.4, 0.44, [72, 72, 74]);
        }
        s0 = Math.max(s0, g1);
      }
      if (hB > 4.2) B(KIT_BOX, 0, L - 0.02, 0, 0.04, 2.98, 3.06, bk < 0.5 ? wc.map((v) => v * 0.78) : [214, 212, 206]);
      // 雨どい(たて): 辺の端に(長い辺は両端)。足もとは地面の排水口へ曲がる
      if (hB > 3) {
        const pc = bk2 < 0.5 ? [226, 226, 222] : [74, 64, 56];
        for (const sg of hk < 0.55 ? [1, -1] : [-1]) {
          if (sg === -1 && L < 8 && hk < 0.55) continue;
          const tp = sg * (L / 2 - 0.22);
          B(KIT_BOX, tp, 0.08, 0.03, 0.11, 0.12, hB - 0.22, pc);
          B(KIT_BOX, tp, 0.12, 0.03, 0.2, 0, 0.12, pc);
          for (const y of [1.2, 2.6, 4.0]) if (y < hB - 0.5) B(KIT_BOX, tp, 0.1, 0, 0.12, y, y + 0.04, pc); // 留め金物
          if (hs) B(KIT_BOX, tp, 0.08, 0.03, 0.56, hB - 0.3, hB - 0.22, pc);
        }
      }
    } else if (st === 1) {
      for (let n = 0; n < 3; n++) {
        const x0 = n * 7.2;
        if (n === 1)
          along(E, 21.6, x0 + 2.6, 1.75, (t) => {
            CAN(t, 3.5, 1.5, 2.72, 2.9, [92, 94, 98], 0); // 入口の庇
            for (const o of [-0.9, 0.9]) B(KIT_EBOX, t + o, 0.32, 0.6, 0.92, 2.69, 2.72, [255, 236, 204]);
            B(KIT_BOX, t, 0.06, 0, 0.05, 0, 2.4, [58, 61, 64]);
            B(KIT_EBOX, t + 2.15, 0.9, 0, 0.03, 1.46, 1.685, NAMEP(hash(b * 11 + 7))); // 館名板(絵は shopSheet の中)
          });
        else
          for (const dx of [0.8, 4.4]) {
            along(E, 21.6, x0 + dx + 0.425, 0.6, (t) => {
              P(KIT_DOOR, t, 0, 0, 0.85, 2.0, 1, [150, 150, 146]);
              B(KIT_BOX, t, 1.1, 0, 0.55, 2.12, 2.2, [204, 204, 200]);
            });
            along(E, 21.6, x0 + dx + 1.85, 0.65, (t) => {
              P(KIT_WIN2, t, 0, 1.5, 1.16, 0.88, 1, fc);
              B(KIT_BARS, t, 1.2, 0.07, 0.1, 1.04, 1.96, [214, 214, 210]);
            });
          }
      }
    } else if (st === 3) {
      along(E, 21.6, 7.2 + 3.6, 3.45, (t) => {
        CAN(t, 6.8, 3.2, 2.9, 3.18, [52, 54, 58], 0); // 車寄せの庇
        for (const o of [-2.9, 2.9]) B(KIT_BOX, t + o, 0.24, 2.8, 3.04, 0, 2.9, [74, 76, 80]);
        for (const o of [-2.2, 0, 2.2]) B(KIT_EBOX, t + o, 0.6, 1.2, 1.8, 2.86, 2.9, [255, 232, 190]);
        for (const m of [1.8, 3.0, 4.2, 5.4]) B(KIT_BOX, t + m + 0.025 - 3.6, 0.06, 0, 0.07, 0, 2.9, [42, 45, 48]);
      });
    } else if (wl) {
      // 商業ビル・オフィスの1階(割り付けは WALLS)
      const raw = -mx * nz + mz * nx, rt = ex * nz - ez * nx > 0 ? 1 : -1, TS = (q) => (raw - q) * rt; // 壁にそった位置 → 辺の中心からの距離。rt: 外から見て右が、辺の向きなら 1
      const D = 0.3; // 柱と看板の出。店の正面の板は、その奥にある
      const wc = (colors[b] || pal(b)).map((v, i) => v * [0.84, 0.815, 0.77][i]), pc = st === 4 && bk2 < 0.6 ? wc : pick([[88, 90, 94], [178, 175, 168], [132, 124, 114], [204, 203, 198], [70, 66, 62]], hash(b * 37 + 1));
      // 辺の中(両はしは、角の柱になるよう少し外まで)に、sa〜sb の箱を置く
      const seg = (sa, sb, d0, d1, ya, yb, c) => {
        const a = Math.max(sa, raw - L / 2 - D + 0.02), z = Math.min(sb, raw + L / 2 + D - 0.02);
        if (z - a > 0.03) B(KIT_BOX, TS((a + z) / 2), z - a, d0, d1, ya, yb, c);
      };
      if (wl.n) {
        const e0 = wl.s0 + wl.m0, e1 = e0 + 6 * wl.n, g0 = wl.m0, g1 = wl.s1 - e1, trim = pc.map((v) => v * 0.55);
        for (let i = 0; i < wl.n; i++) {
          const t = TS(e0 + 6 * i + 3), r = hash(b * 53 + i * 19 + Math.round(wl.h * 9999)), r2 = (r * 131.7) % 1;
          if (i) seg(e0 + 6 * i - 0.2, e0 + 6 * i + 0.2, 0, D, 0, 3.2, pc); // 店と店の間の柱
          if (Math.abs(t) > L / 2 - 2.9) continue;
          const lob = isOff(st) && r2 < 0.3, [k, kd] = pick(STREET, r), kind = lob ? 10 : r2 > 0.9 ? 9 : kd, X = (m) => t + (m - 2.8) * rt;
          B(KIT_FRONT, t, 5.6, 0, 0.04, 0, 2.5, [kind * 255, 510, ((r * 17.9) % 1) * 255]);
          for (const m of BARS[kind]) B(KIT_BOX, X(m), 0.065, 0.04, 0.1, 0, 2.48, BARC[kind]);
          B(KIT_BOX, t, 5.6, 0, D + 0.02, 2.46, 2.52, trim); // 看板の下と上の枠
          B(KIT_BOX, t, 5.6, 0, D + 0.02, 3.14, 3.2, trim);
          if (lob) B(KIT_BOX, t, 5.6, 0, D - 0.04, 2.52, 3.14, pc);
          else B(KIT_EBOX, t, 5.6, 0, D - 0.02, 2.52, 3.14, BAND(k)); // 店の看板
          if (kind === 0) P(KIT_LAMP, X(2.98), D + 0.02, 1.72, 0.42, 0.62, 0.42, [214, 48, 36]); // 提灯
          if (kind === 1 || kind === 7 || (kind === 8 && r2 < 0.35)) P(KIT_AWN, t, D, 2.08, 5.6, 0.42, 0.85, pick([[47, 106, 60], [168, 44, 34], [44, 78, 128], [122, 84, 52]], (r * 7.7) % 1));
        }
        // 両はし: 角の柱か、上の階への入口(引っこんだ扉・段・灯り・案内板)
        for (const [m, za, zb] of [[g0, wl.s0 - D, e0 + 0.2], [g1, e1 - 0.2, wl.s1 + D]]) {
          if (m < 1.3) seg(za, zb, 0, D, 0, 3.2, pc);
          else {
            const w = Math.min(1.5, m - 0.5), c = (za + zb) / 2, tc = TS(c);
            seg(za, c - w / 2, 0, D, 0, 3.2, pc);
            seg(c + w / 2, zb, 0, D, 0, 3.2, pc);
            if (Math.abs(tc) < L / 2 - w / 2) {
              B(KIT_BOX, tc, w, 0, D, 2.24, 3.2, pc);
              B(KIT_GBOX, tc, w, 0, 0.05, 0.02, 2.24, [66, 74, 80]);
              P(KIT_DOOR, tc, 0.05, 0.02, w - 0.12, 2.16, 1, [64, 66, 70]);
              B(KIT_BOX, tc, w + 0.3, 0, D + 0.24, 0, 0.1, [164, 162, 156]);
              B(KIT_EBOX, tc, 0.4, D, D + 0.1, 2.4, 2.5, [255, 236, 204]);
              // 案内板: 扉の横の壁が広いほうに
              const q = c + w / 2 + 0.62;
              if (m > 3 && Math.abs(TS(q)) < L / 2 - 0.5) B(KIT_EBOX, TS(q), 0.84, D, D + 0.05, 1.05, 1.96, [hash(b * 5 + 3) * 255, 510, 510]);
            }
          }
          // 上の階: はしの、窓が途中で切れる所を柱でかくす
          const z = m % 2;
          if (st === 4 && z > 0.3 && hB > 3.6) za < e0 - 0.1 && za < wl.s0 ? seg(wl.s0, wl.s0 + z, 0, 0.09, 3.2, hB - 0.06, wc) : seg(wl.s1 - z, wl.s1, 0, 0.09, 3.2, hB - 0.06, wc);
        }
        // 庇
        if (st === 4 && hk < 0.55 && L > 6 * wl.n) CAN(TS((e0 + e1) / 2), 6 * wl.n, 0.95 + D, 3.2, 3.36, pick(CANC, (hk * 1.8) % 1), 0);
      }
      if (st === 4) {
        // 裏・横の壁: 室外機(1階は地面、上の階は壁の台)と、たての管。店の並ぶ壁では、上の階に少しだけ
        const nw = Math.floor((L - 0.1) / 2);
        for (let q = 0; q < nw; q++)
          for (let f = wl.n ? 1 : 0; f * 3.5 + 2 < hB; f++) {
            const r = hash(b * 83 + q * 11 + f * 7 + ei);
            if (r > (wl.n ? 0.07 : 0.3)) continue;
            const t = (q + 0.5 - nw / 2) * 2 + (wl.n ? TS((wl.s0 + wl.s1) / 2) : 0), y = f ? f * 3.5 + 0.36 : 0;
            if (Math.abs(t) > L / 2 - 0.5) continue;
            P(KIT_AC, t, 0.02, y, 1, 1, 1, [222, 222, 216]);
            if (f) B(KIT_BOX, t, 0.86, 0, 0.36, y - 0.05, y, [120, 122, 124]);
          }
        if (!wl.n && L > 2) B(KIT_BOX, (hk < 0.5 ? 1 : -1) * (L / 2 - 0.14), 0.09, 0.03, 0.12, 0, hB - 0.25, [198, 198, 192]);
      }
      // オフィスの外壁の出っ張り。建物ごとに作りが違う(前は、どのビルも同じ、灰色の方立てと白い帯だった)
      if (isOff(st) && hB > 4.5) {
        const va = hash(b * 701 + 3), fh = FH[st] / 2, y1 = wl.n ? 3.2 : 0.36, mc = METAL[Math.floor(hash(b * 311 + 29) * METAL.length)];
        if (st === 2) {
          // 全面ガラス: 細い方立てと階の帯 / 深い縦のフィン / 横のひさし / 出っ張りなし(ガラスだけ)
          if (va < 0.64) for (let q = 0; q < 4; q++) along(E, 6, 0.75 + 1.5 * q, 0.06, (t) => B(KIT_BOX, t, va < 0.38 ? 0.09 : 0.06, 0, va < 0.38 ? 0.14 : 0.32, y1, hB - 0.12, mc));
          if (va < 0.38 || (va > 0.64 && va < 0.86)) for (let f = 1; f * fh + 1 < hB; f++) va < 0.38 ? B(KIT_BOX, 0, L - 0.04, 0, 0.09, f * fh + 0.86, f * fh + 0.96, mc) : B(KIT_BOX6, 0, L + 0.1, 0, 0.46, f * fh + 0.02, f * fh + 0.16, mc);
        } else {
          const piers = va < 0.45, w0 = 0.95, w1 = st === 6 ? 2.9 : 2.75, tc = (colors[b] || pal(b)).map((v) => v * 0.845); // 壁と同じ色(絵の地の色 #d9d7d3 を掛ける)
          if (st === 6) {
            // 横長の窓の帯: 窓台と、上の枠(深いひさしの建物も)
            for (let f = 1; f * fh + w1 < hB - 0.3; f++) {
              B(KIT_BOX, 0, L - 0.04, 0, 0.1, f * fh + w0 - 0.07, f * fh + w0, mc);
              B(KIT_BOX, 0, L - 0.04, 0, va > 0.8 ? 0.4 : 0.06, f * fh + w1, f * fh + w1 + 0.07, mc);
            }
          } else if (!piers) for (let f = 1; f * fh + 0.3 < hB; f++) B(KIT_BOX, 0, L - 0.04, 0, 0.07, f * fh - 0.1, f * fh + 0.12, tc.map((v) => Math.min(255, v * 1.12))); // 階のさかいの帯
          // 外に出た柱
          if (piers) {
            along(E, st === 6 ? 6 : 3, 0, 0.3, (t) => B(KIT_BOX, t, st === 6 ? 0.7 : 0.58, 0, 0.2, y1, hB - 0.05, tc));
            for (const o of [-1, 1]) if (L > 2) B(KIT_BOX, o * (L / 2 - 0.2), 0.44, 0, 0.2, y1, hB - 0.05, tc);
          }
        }
      }
    }
    if (st === 1 || st === 3) {
      // マンション: 南向きの長い辺と、ほかの辺の一部にベランダ。タワーマンションは長い辺ぜんぶ
      const fh = FH[st] / 2, on = st === 3 ? L >= 6 : L >= 5 && (nz > 0.35 || hk < 0.3);
      // 低いアパートの北側は、外廊下と鉄骨の階段
      const corr = st === 1 && !on && nz < -0.35 && L >= 7 && hB <= 12.5;
      if (on) {
        const len = L - 0.8, slab = st === 3 ? [226, 226, 222] : [220, 218, 212];
        const rk = st === 3 ? 3 : bk < 0.45 ? 0 : bk < 0.75 ? 1 : 2; // 0=アルミの縦格子 1=パネル 2=くもりガラス 3=ガラス
        const rc = rk === 0 ? (bk2 < 0.5 ? [176, 180, 184] : [96, 86, 76]) : rk === 1 ? [188, 192, 196] : rk === 2 ? [200, 214, 222] : [150, 190, 214];
        for (let f = 1; f * fh < hB - 1.2; f++) {
          const y = f * fh;
          CAN(0, len, 1.15, y - 0.16, y, slab, 0);
          if (rk === 0) B(KIT_BARS, 0, len, 1.1, 1.14, y, y + 1.0, rc);
          else B(rk === 1 ? KIT_BOX : KIT_GBOX, 0, len, 1.09, 1.14, y + 0.08, y + 1.0, rc);
          B(KIT_BOX, 0, len + 0.02, 1.06, 1.18, y + 1.0, y + 1.07, st === 3 ? [70, 74, 80] : [214, 214, 210]); // 笠木
          if (st === 1) {
            // となりの家とのしきり板(外壁の絵の住戸の境目に)と、ベランダの室外機
            for (const px of [4, 129]) along(E, 7.2, (px / 256) * 7.2, 0.05, (t) => B(KIT_BOX, t, 0.05, 0, 1.08, y, y + 1.9, [236, 236, 232]));
            for (const px of [108, 236]) along(E, 7.2, (px / 256) * 7.2, 0.45, (t) => P(KIT_AC, t, 0.02, y, 1, 1, 1, [232, 232, 228]));
          }
        }
        if (st === 3) along(E, 7.2, 0.11, 0.15, (t) => B(KIT_BOX, t, 0.24, 0, 1.2, 3.2, hB - 0.2, [112, 116, 122])); // 柱(ベランダの仕切り)
      } else if (!corr && L >= 2.5) {
        // ベランダの無い面(横の壁・裏): 階ごとの帯(打ち継ぎ・水切り)で区切る
        for (let f = 1; f * fh < hB - 1.2; f++) B(KIT_BOX, 0, L - 0.04, 0, 0.04, f * fh - 0.08, f * fh + 0.02, st === 3 ? [170, 172, 176] : [204, 202, 196]);
      } else if (corr) {
        const sg = nz * ex - nx * ez > 0 ? 1 : -1, tS = -sg * (L / 2 - 1.6);
        const c0 = sg > 0 ? -L / 2 + 3.2 : -L / 2 + 0.3, c1 = sg > 0 ? L / 2 - 0.3 : L / 2 - 3.2, tc = (c0 + c1) / 2, lc = c1 - c0;
        const wallC = colors[b] || pal(b), sc = [[64, 66, 70], [120, 84, 64], [214, 208, 196]][Math.floor(bk2 * 3)];
        for (let f = 1; f * fh < hB - 1.2; f++) {
          const y = f * fh;
          B(KIT_BOX6, tc, lc, 0, 1.25, y - 0.18, y, [212, 210, 204]);
          B(KIT_BOX, tc, lc, 1.1, 1.25, y, y + 1.1, wallC); // 腰壁
          B(KIT_BOX, tc, lc + 0.02, 1.08, 1.27, y + 1.1, y + 1.16, [196, 196, 192]);
          for (let t = c0 + 0.9; t < c1 - 0.6; t += 3.6) {
            P(KIT_DOOR, t, 0, y, 0.85, 2.0, 1, [150, 152, 156]);
            B(KIT_BOX, t, 0.85, 0, 0.035, y, y + 2.0, [118, 124, 132]); // 玄関のドア
            B(KIT_EBOX, t + 1.0, 0.24, 0.45, 0.7, y + fh - 0.22, y + fh - 0.18, [255, 240, 214]); // 廊下の灯り
          }
          P(KIT_STAIR, tS, 0, y - fh, 1, fh / 2.9, 1, sc);
        }
      }
    } else if (st === 4) {
      // 商業ビル: 壁からつき出たそで看板(夜は光る)
      if (L >= 5 && hB > 7 && hk < 0.75) {
        const t = (hash(b * 7 + ei) - 0.5) * (L - 2), top = Math.min(hB - 0.5, 4 + hash(b + ei * 3) * 9);
        B(KIT_EBOX, t, 0.22, 0.05, 1.0, 3.9, Math.max(5.8, top), PLATE(Math.floor(hash(b * 3 + ei * 5) * 255)));
        B(KIT_BOX, t, 0.06, 0, 0.06, 3.8, Math.max(5.7, top + 0.1), [70, 72, 76]);
      }
      // 階のさかいの看板: 窓と窓の間に、約6mごと。看板の多い建物と、ほとんど無い建物がある
      const ns = Math.max(1, Math.floor(L / 6)), few = bk2 < 0.4;
      if (L >= 3)
        for (let f = 1; f * 3.5 + 1 < hB; f++)
          for (let q = 0; q < ns; q++) {
            const r = hash(b * 71 + ei * 29 + f * 13 + q * 5);
            if (r < (few ? 0.1 : 0.5)) B(KIT_EBOX, ((q + 0.5) / ns - 0.5) * L, Math.min(5.2, L / ns - 0.7), 0, 0.13, f * 3.5 + 0.15, f * 3.5 + 0.76, BAND(pick(UPPER, (r * 97.3) % 1)));
          }
    } else if (isOff(st)) {
      // オフィス: 入口の庇(長い辺の一部)
      if (L >= 10 && hk < 0.5) CAN(0, Math.min(8, L * 0.4), 1.6, 3.3, 3.5, [70, 74, 80], 0);
    } else if (hB >= 5 && L >= 5 && hk < 0.3) {
      // 戸建て: 2階の小さなベランダ(アルミの手すり か 壁)
      const t = (hash(b * 5 + ei) - 0.5) * (L - 3.6), c = st === 5 ? [58, 60, 64] : [238, 236, 230];
      CAN(t, 3.0, 0.95, 2.75, 2.88, c, 1.4);
      // ベランダの床の排水(たての細い管)
      B(KIT_BOX, t + 1.38, 0.06, 0.62, 0.68, 0.1, 2.75, st === 5 ? [50, 50, 52] : [214, 214, 210]);
      if (bk2 < 0.5) {
        B(KIT_BARS, t, 3.0, 0.9, 0.94, 2.88, 3.9, st === 5 ? [40, 40, 42] : [186, 190, 194]);
        B(KIT_BOX, t, 3.04, 0.88, 0.97, 3.9, 3.96, st === 5 ? [40, 40, 42] : [186, 190, 194]);
      } else {
        // 壁のベランダ: 腰壁と、上の笠木・前の目地
        B(KIT_BOX, t, 3.0, 0.88, 0.95, 2.88, 3.95, c);
        B(KIT_BOX, t, 3.04, 0.86, 0.98, 3.95, 4.0, st === 5 ? [40, 40, 42] : [196, 196, 192]);
        B(KIT_BOX, t, 3.0, 0.95, 0.96, 3.35, 3.37, c.map((v) => v * 0.8));
      }
    }
    // 屋上のふち(笠木)。平らな屋根の建物だけ
    if (!hs && !slopeB[b] && hB >= 2.6) B(KIT_BOX, 0, L + 0.04, -0.22, 0.03, hB - 0.04, hB + (house ? 0.1 : 0.16), house ? [200, 198, 194] : [188, 188, 184], 1);
    // 屋上の手すり(ふちの少し内側)。人が上がれる屋上の建物だけ
    if (!house && !slopeB[b] && hB >= 9 && L > 2 && hE >= hR - 0.3 && hash(b * 47 + 1) < (st === 3 ? 0.9 : 0.42)) B(KIT_BARS, 0, L - 0.9, -0.5, -0.46, hB + 0.1, hB + 1.15, hash(b * 59) < 0.6 ? [198, 200, 202] : [92, 94, 98], 1);
    // 屋上(平らな屋根の建物に1回だけ): 機械室と、室外機のならび、給水タンク、屋上の看板
    if (!roofDone[b] && !house && hR >= 9 && !slopeB[b] && hE >= hR - 0.3) {
      roofDone[b] = 1;
      const cx = exA[0], cz = exA[2], top = y0 + hB, w = Math.min(bx1[b] - bx0[b], bz1[b] - bz0[b]);
      // fit: 中心から横 a・外へ d の所を中心に、横 ±ha・奥行き ±hd の四角が、まるごと屋根の上にのるか。
      // まん中に機械室がのらない建物(L 字など)は、のる所をまん中に近い方からさがす。どこにものらなければ、何も置かない
      let ca = 0, cd = 0, room = false;
      const fit = (a, d, ha, hd) => {
        for (const [i, j] of [[0, 0], [-1, -1], [1, -1], [-1, 1], [1, 1], [0, -1], [0, 1], [-1, 0], [1, 0]]) if (!onRoof(b, hB, cx + ex * (ca + a + i * ha) + nx * (cd + d + j * hd), cz + ez * (ca + a + i * ha) + nz * (cd + d + j * hd))) return false;
        return true;
      };
      for (let r = 0; r <= 12 && !room; r += 1.5)
        for (let k = 0; k < (r ? 8 : 1) && !room; k++) {
          (ca = Math.cos((k * Math.PI) / 4) * r), (cd = Math.sin((k * Math.PI) / 4) * r);
          room = fit(0, 0, 1.95, 1.85);
        }
      const R = (kit, a, d, y, sx, sy, sz, c) => put(kit, cx + ex * (ca + a) + nx * (cd + d), top + y, cz + ez * (ca + a) + nz * (cd + d), nx, nz, sx, sy, sz, c, 1);
      if (w > 7 && room) {
        R(KIT_BOX6, 0, -1.6, 0, 3.4, 2.7, 3.2, [206, 204, 198]);
        R(KIT_BOX6, 0, -1.7, 2.7, 3.6, 0.1, 3.4, [180, 178, 172]);
        R(KIT_DOOR, 0.6, 1.6, 0, 0.8, 1.9, 1, [150, 152, 156]);
        R(KIT_BOX, 0.6, 1.6, 0, 0.8, 1.9, 0.03, [128, 132, 138]);
        for (let k = 0; k < Math.min(5, Math.floor(w / 3)); k++) if (fit(-3.4 - k * 1.1, 0, 0.5, 0.35)) R(KIT_AC, -3.4 - k * 1.1, -0.15, 0, 1, 1, 1, [214, 216, 218]);
        if (st !== 3 && hash(b * 19) < 0.5 && fit(3.2, 0, 1.0, 1.0)) {
          for (const [a, d] of [[2.5, -0.7], [3.9, -0.7], [2.5, 0.7], [3.9, 0.7]]) R(KIT_BOX6, a, d - 0.05, 0, 0.1, 0.8, 0.1, [120, 120, 118]);
          R(KIT_BOX6, 3.2, -0.9, 0.8, 1.8, 1.8, 1.8, [226, 226, 222]); // 給水タンク
          R(KIT_BOX6, 3.2, -0.95, 2.6, 1.9, 0.08, 1.9, [206, 206, 202]);
        }
        if (hB > 24 && hash(b * 23) < 0.6) R(KIT_BOX6, 1.1, -0.6, 2.8, 0.07, 3 + hash(b * 29) * 4, 0.07, [196, 198, 200]); // アンテナ(避雷針)
        // オフィス・タワー: 機械を囲む目隠し(横の板を、すき間をあけて積む・たての細い棒・金属の板 の3種類)。遠くからも、屋上の形が見える
        if ((isOff(st) || st === 3) && w > 11 && hash(b * 31 + 5) < 0.7) {
          let x0 = 1e9, x1 = -1e9, z0 = 1e9, z1 = -1e9;
          for (let i = 0, q = FLAT[b]; i < q.length; i += 7)
            if (Math.abs(q[i + 6] - hB) < 0.4)
              for (let j = 0; j < 6; j += 2) {
                const a = (q[i + j] - cx) * ex + (q[i + j + 1] - cz) * ez - ca, d = (q[i + j] - cx) * nx + (q[i + j + 1] - cz) * nz - cd;
                (x0 = Math.min(x0, a)), (x1 = Math.max(x1, a)), (z0 = Math.min(z0, d)), (z1 = Math.max(z1, d));
              }
          const A = Math.min(-x0, x1), Dz = Math.min(-z0, z1);
          for (let k = 0.8; k > 0.4; k -= 0.1) {
            const ha = Math.min(A * k, 14), hd = Math.min(Dz * k, 12);
            if (ha < 3.6 || hd < 3) break;
            if (!fit(0, 0, ha, hd)) continue;
            const c = pick([[172, 176, 180], [146, 150, 154], [190, 184, 172], [104, 108, 112], [98, 86, 76], [200, 202, 202], [160, 166, 170]], hash(b * 41)), n = hB > 40 ? 5 : 4;
            const ty = hash(b * 43 + 3), kit = ty < 0.5 || ty > 0.78 ? KIT_BOX6 : KIT_BARS, rows = ty < 0.5 ? n : 1, rh = ty < 0.5 ? 0.58 : n * 0.72 - 0.14;
            for (const s of [-1, 1]) {
              for (let i = 0; i < rows; i++) {
                R(kit, 0, s * hd - 0.04, 0.5 + i * 0.72, 2 * ha, rh, 0.08, c);
                put(kit, cx + ex * (ca + s * ha - 0.04) + nx * cd, top + 0.5 + i * 0.72, cz + ez * (ca + s * ha - 0.04) + nz * cd, ex, ez, 2 * hd, rh, 0.08, c, 1);
              }
              // 金属の板: 継ぎ目の細い柱(約2.4mごと)
              if (ty > 0.78) for (let i = 1, m = Math.round((2 * ha) / 2.4); i < m; i++) R(KIT_BOX6, -ha + (2 * ha * i) / m, s * hd - 0.06, 0.45, 0.06, rh + 0.1, 0.12, c.map((v) => v * 0.82));
              for (const t of [-1, 1]) R(KIT_BOX6, t * ha, s * hd - 0.08, 0, 0.16, 0.5 + n * 0.72, 0.16, c);
            }
            break;
          }
        }
        // 60m 以上の建物: 屋上のすみの赤い灯り(飛行機のための航空障害灯)
        if (hR >= 60) for (const [i, j] of [[-1, -1], [1, -1], [-1, 1], [1, 1]]) for (let k = 1; k > 0.3; k -= 0.1) {
          const a = i * 0.46 * k * (bx1[b] - bx0[b]), d = j * 0.46 * k * (bz1[b] - bz0[b]);
          if (!onRoof(b, hB, cx + a, cz + d)) continue;
          put(KIT_BOX6, cx + a, top, cz + d, nx, nz, 0.12, 1.1, 0.12, [150, 152, 154], 1);
          put(KIT_EBOX, cx + a, top + 1.1, cz + d, nx, nz, 0.34, 0.4, 0.34, [255, 34, 22], 1);
          break;
        }
        if (st === 4 && bk < 0.4 && L >= 6) {
          // 屋上の看板(光る板と、鉄骨の脚)
          const sw = Math.min(L - 1.5, 6);
          for (const o of [-sw / 2 + 0.3, sw / 2 - 0.3]) B(KIT_BOX, o, 0.12, -0.9, -0.78, hB, hB + 1.0, [90, 92, 96], 1);
          B(KIT_EBOX, 0, sw, -0.9, -0.75, hB + 1.0, hB + 2.8, BAND(pick(UPPER, bk2)), 1);
        }
      }
    }
  }
  let base = 0;
  // 外壁の色(写真のない建物)。東京の住宅地に多い色から選ぶ
  const WALL = [
    [[246, 244, 238], [236, 228, 212], [222, 218, 210], [204, 190, 170], [168, 150, 128], [232, 232, 228], [190, 192, 194]],
    [[244, 242, 236], [232, 222, 204], [214, 208, 198], [196, 172, 150], [226, 226, 222]],
    [[206, 216, 226], [192, 202, 212], [222, 226, 230], [176, 190, 204]],
    [[236, 236, 232], [214, 216, 220], [196, 190, 182], [226, 220, 210]],
    [[244, 240, 232], [232, 222, 206], [216, 210, 202], [240, 232, 214], [206, 196, 184]],
    [[250, 250, 250], [236, 236, 240], [244, 240, 234]],
    // オフィス(6・7): タイル・石・金属の板
    [[222, 216, 204], [196, 182, 162], [160, 134, 112], [134, 102, 84], [206, 208, 210], [168, 172, 176], [238, 236, 230], [118, 120, 124], [180, 162, 140]],
    [[226, 220, 208], [202, 188, 168], [168, 140, 116], [144, 108, 88], [210, 210, 208], [176, 174, 170], [240, 238, 232], [130, 126, 122], [186, 168, 146]],
  ];
  const ROOF = [[78, 80, 86], [96, 74, 62], [62, 72, 88], [120, 118, 114], [140, 92, 70]];
  const pal = (b) => {
    const hh = hash(b * 7919 + Math.round(P[0] * 3));
    const list = WALL[style[b]];
    return list[Math.floor(hh * list.length)];
  };
  const colors = new Array(NB);
  for (const [b, c] of paint) if (style[b] !== 5) colors[b] = c; // (黒い外壁の家は、絵のほうが黒い)
  for (const pt of parts) {
    const ix = pt.idx;
    for (let t = 0; t < ix.length; t += 3) {
      const ia = base + ix[t], ib = base + ix[t + 1], ic = base + ix[t + 2];
      const b = B[ia];
      if (skip[b]) continue;
      const g = pt.g && !crisp[b] ? pt.g : PG[style[b]];
      const { pos, nor, uv, col, anc } = g;
      let w = g.w;
      const ancX = (bx0[b] + bx1[b]) / 2, ancY = TERRAIN ? minY[b] : 0, ancZ = (bz0[b] + bz1[b]) / 2;
      const ax = P[ia * 3], ay = P[ia * 3 + 1] - minY[b], az = P[ia * 3 + 2];
      const bx = P[ib * 3], by = P[ib * 3 + 1] - minY[b], bz = P[ib * 3 + 2];
      const qx = P[ic * 3], qy = P[ic * 3 + 1] - minY[b], qz = P[ic * 3 + 2];
      // 面の向き
      const ux = bx - ax, uy = by - ay, uz = bz - az, vx = qx - ax, vy = qy - ay, vz = qz - az;
      let nx = uy * vz - uz * vy, ny = uz * vx - ux * vz, nz = ux * vy - uy * vx;
      const L = Math.hypot(nx, ny, nz) || 1;
      nx /= L;
      ny /= L;
      nz /= L;
      const c = g.kind === "p" ? colors[b] || (colors[b] = pal(b)) : null;
      const roof = Math.abs(ny) > 0.55;
      const hs = house[b] && g.kind === "p", wallH = hx[b * 8 + 6];
      // 屋根をのせる家: もとの平らな屋根は出さない
      if (hs && roof && ay >= wallH - 0.05 && by >= wallH - 0.05 && qy >= wallH - 0.05) continue;
      // 屋根: 傾いた屋根は瓦・金属の色、平らな屋根はコンクリートの色
      const rc = roof && g.kind === "p" ? (ny < 0.97 ? ROOF[Math.floor(hash(b * 31 + 7) * ROOF.length)] : [150, 150, 146]) : null;
      const vi = [ix[t], ix[t + 1], ix[t + 2]];
      const V = [ax, ay, az, bx, by, bz, qx, qy, qz];
      // 地図の建物の壁で、となりの建物の中に入ってしまう所(くっついて建つ家の境の壁)は描かない。部品(extras)は下で1つずつ調べる
      let inW = false, wl = null;
      if (g.kind === "p" && !roof) {
        const l = Math.hypot(nx, nz);
        if (l > 0.98) wl = wallAt(b, nx / l, nz / l, (ax * nx + az * nz) / l);
      }
      if (hidPt && !roof && g.kind === "p") {
        // 縦の三角形の、いちばん離れた2点(壁の両はし)を、少し内へ・少し外へずらして調べる
        let i0 = 0, i1 = 1, dm = -1;
        for (const [p0, p1] of [[0, 1], [0, 2], [1, 2]]) {
          const d = Math.hypot(V[p1 * 3] - V[p0 * 3], V[p1 * 3 + 2] - V[p0 * 3 + 2]);
          if (d > dm) (dm = d), (i0 = p0), (i1 = p1);
        }
        if (dm > 0.2) {
          // 壁の外 5cm の点を、はしから 5cm 内側まで 1m ごとに
          const hl = Math.hypot(nx, nz) || 1, ox = (nx / hl) * 0.05, oz = (nz / hl) * 0.05;
          const ex = (V[i1 * 3] - V[i0 * 3]) / dm, ez = (V[i1 * 3 + 2] - V[i0 * 3 + 2]) / dm;
          const y0 = Math.min(ay, by, qy) + minY[b], y1 = Math.max(ay, by, qy) + minY[b], n = Math.ceil(dm);
          inW = true;
          for (let k = 0; k <= n && inW; k++) {
            const u = 0.05 + ((dm - 0.1) * k) / n;
            inW = hidPt(V[i0 * 3] + ex * u + ox, V[i0 * 3 + 2] + ez * u + oz, y0, y1, b);
          }
        }
      }
      if (!inW) for (let j = 0; j < 3; j++) {
        const X = V[j * 3], Y = V[j * 3 + 1], Z = V[j * 3 + 2];
        pos[w * 3] = X;
        pos[w * 3 + 1] = Y + (TERRAIN ? minY[b] : 0); // 坂のあるとき: 建物の足もとの本当の高さのまま
        pos[w * 3 + 2] = Z;
        anc[w * 3] = ancX;
        anc[w * 3 + 1] = ancY;
        anc[w * 3 + 2] = ancZ;
        nor[w * 3] = Math.round(nx * 127);
        nor[w * 3 + 1] = Math.round(ny * 127);
        nor[w * 3 + 2] = Math.round(nz * 127);
        const v = vi[j];
        if (g.kind === "t") {
          uv[w * 2] = pt.tex[v * 2];
          uv[w * 2 + 1] = pt.tex[v * 2 + 1];
          col[w * 3] = col[w * 3 + 1] = col[w * 3 + 2] = 255;
        } else if (g.kind === "c") {
          const f = pt.factor, cn = pt.cn;
          for (let q = 0; q < 3; q++) col[w * 3 + q] = Math.max(0, Math.min(255, Math.round(pt.color[v * cn + q] * f[q] * 255)));
        } else {
          const st = style[b];
          // 傾いた屋根は、瓦・スレート・金属の模様(画面側で描く。uv.y=-105 が印、uv.x=種類)
          // ※ 壁の uv.x は街の座標から出すので負にもなる。印は、壁では負にならない uv.y の方に付ける
          if (roof && ny < 0.97) (uv[w * 2] = roofKind(b)), (uv[w * 2 + 1] = -105);
          else if (roof) (uv[w * 2] = RUV[st][0]), (uv[w * 2 + 1] = RUV[st][1]);
          else if (maxY[b] - minY[b] < LOW_H) (uv[w * 2] = 0), (uv[w * 2 + 1] = -101); // 台のような低い物: 玄関や窓の絵は貼らず、色だけ
          else {
            // 壁にそって横に進む距離で、外壁の模様(窓・ベランダ)を貼る
            uv[w * 2] = (-X * nz + Z * nx + (wl ? wl.sh : 0)) / FW[st];
            uv[w * 2 + 1] = Y / FH[st] + (wl && wl.n === 0 ? (wl.plain ? 128 : 64) : 0); // 64: 1階も上の階と同じ絵にする印(絵は1ごとにくり返すので、ずれない)。128: 窓のない壁
          }
          // 地面に近いほど少し暗く(影のたまり)
          const ao = roof ? 1 : 0.74 + 0.26 * Math.min(1, Y / 4);
          const cc = rc || c;
          col[w * 3] = cc[0] * ao;
          col[w * 3 + 1] = cc[1] * ao;
          col[w * 3 + 2] = cc[2] * ao;
        }
        w++;
      }
      // 寄棟の屋根: 壁の上の辺から、棟(むね)へ向かう面を張る
      if (hs && !roof) {
        const T = [];
        for (let j = 0; j < 3; j++) if (V[j * 3 + 1] >= wallH - 0.05) T.push(j);
        if (T.length === 2) {
          const o8 = b * 8, rx = hx[o8], rz = hx[o8 + 1], ccx = hx[o8 + 2], ccz = hx[o8 + 3], rl = hx[o8 + 4], rh = hx[o8 + 5], hw = hx[o8 + 7];
          // 軒の出(OV): 屋根を壁の外へのばす。同じ傾きのまま、軒先は壁の上より少し低い
          const OV = 0.5, yW = wallH + (TERRAIN ? minY[b] : 0), yA = yW - (OV * rh) / Math.max(1, hw), yR = yW + rh;
          const ridge = (X, Z) => {
            const sg = Math.max(-rl, Math.min(rl, (X - ccx) * rx + (Z - ccz) * rz));
            return [ccx + rx * sg, ccz + rz * sg];
          };
          // 角の点を、棟の向きとその直角の向きに、それぞれ外へ OV ずらす(となりの辺と同じ点になるので、すき間ができない)
          const ext = (X, Z) => {
            const dx = X - ccx, dz = Z - ccz;
            let a = dx * rx + dz * rz, q = -dx * rz + dz * rx;
            a += Math.sign(a) * OV;
            q += Math.sign(q) * OV;
            return [ccx + rx * a - rz * q, ccz + rz * a + rx * q];
          };
          const A0 = [V[T[0] * 3], V[T[0] * 3 + 2]], B0 = [V[T[1] * 3], V[T[1] * 3 + 2]];
          const A = ext(A0[0], A0[1]), Bq = ext(B0[0], B0[1]);
          const ra = ridge(A0[0], A0[1]), rb = ridge(B0[0], B0[1]);
          const rcol = ROOF[Math.floor(hash(b * 31 + 7) * ROOF.length)], rk = roofKind(b);
          // 1枚の三角形を書く。want: 面を向けたい向き(逆なら点の順を入れかえる)
          const face = (P1, P2, P3, want, c, u0, u1, shade) => {
            const ex = P2[0] - P1[0], ey = P2[1] - P1[1], ez = P2[2] - P1[2], fx = P3[0] - P1[0], fy = P3[1] - P1[1], fz = P3[2] - P1[2];
            let mx = ey * fz - ez * fy, my = ez * fx - ex * fz, mz = ex * fy - ey * fx;
            const ml = Math.hypot(mx, my, mz);
            if (ml < 1e-4) return;
            let pp = [P1, P2, P3];
            if (mx * want[0] + my * want[1] + mz * want[2] < 0) (pp = [P1, P3, P2]), (mx = -mx), (my = -my), (mz = -mz);
            for (let j = 0; j < 3; j++) {
              pos[w * 3] = pp[j][0];
              pos[w * 3 + 1] = pp[j][1];
              pos[w * 3 + 2] = pp[j][2];
              anc[w * 3] = ancX;
              anc[w * 3 + 1] = ancY;
              anc[w * 3 + 2] = ancZ;
              nor[w * 3] = Math.round((mx / ml) * 127);
              nor[w * 3 + 1] = Math.round((my / ml) * 127);
              nor[w * 3 + 2] = Math.round((mz / ml) * 127);
              uv[w * 2] = u0;
              uv[w * 2 + 1] = u1;
              const sh = shade ? (pp[j][1] > yA + 0.01 ? 1.08 : 0.9) : 1;
              col[w * 3] = Math.min(255, c[0] * sh);
              col[w * 3 + 1] = Math.min(255, c[1] * sh);
              col[w * 3 + 2] = Math.min(255, c[2] * sh);
              w++;
            }
          };
          const P3 = (p, y) => [p[0], y, p[1]];
          const UP = [0, 1, 0], DN = [0, -1, 0], OUT = [nx, 0, nz];
          // 屋根の面(瓦などの模様は画面側で描く)。棟に近いほど少し明るく
          face(P3(A, yA), P3(Bq, yA), P3(ra, yR), UP, rcol, rk, -105, true);
          face(P3(Bq, yA), P3(rb, yR), P3(ra, yR), UP, rcol, rk, -105, true);
          // 軒裏(下から見える面)と、鼻隠し(軒先のたての板)
          const so = bk3(b) < 0.5 ? [228, 226, 220] : [150, 128, 104], fa = bk3(b) < 0.7 ? [236, 234, 230] : [60, 58, 56];
          face(P3(A0, yW), P3(B0, yW), P3(Bq, yA), DN, so, 0, -101, false);
          face(P3(A0, yW), P3(Bq, yA), P3(A, yA), DN, so, 0, -101, false);
          face(P3(A, yA), P3(Bq, yA), P3(Bq, yA - 0.16), OUT, fa, 0, -101, false);
          face(P3(A, yA), P3(Bq, yA - 0.16), P3(A, yA - 0.16), OUT, fa, 0, -101, false);
          // 軒どい(軒先にそった、横の雨どい)
          const gl = Math.hypot(Bq[0] - A[0], Bq[1] - A[1]);
          if (gl > 1) {
            exA = [ancX, ancY, ancZ];
            put(KIT_BOX, (A[0] + Bq[0]) / 2, yA - 0.24, (A[1] + Bq[1]) / 2, nx, nz, gl + 0.04, 0.13, 0.12, bk3(b) < 0.6 ? [226, 226, 222] : [76, 66, 58]);
          }
        }
      }
      // 足もとの辺(下の2点が地面にある壁の三角形)から、出っ張りを足す
      if (g.kind === "p" && !roof) {
        const lo = [];
        for (let j = 0; j < 3; j++) if (V[j * 3 + 1] < 0.35) lo.push(j);
        if (lo.length === 2) extras(b, style[b], V[lo[0] * 3], V[lo[0] * 3 + 2], V[lo[1] * 3], V[lo[1] * 3 + 2], nx, nz, ancY, hs ? wallH : maxY[b] - minY[b], t, hs, Math.max(V[1], V[4], V[7]));
      }
      g.w = w;
    }
    base += pt.pos.length / 3;
  }
  const lm = [];
  for (let b = 0; b < NB; b++) if (names[b] && !skip[b] && pts[b].length) lm.push({ name: String(names[b]), x: (bx0[b] + bx1[b]) / 2, z: (bz0[b] + bz1[b]) / 2, h: maxY[b] - minY[b] });
  const out = [];
  for (const g of groups.values()) {
    const E = null;
    if (!g.w) continue;
    // 出っ張りのぶんを、後ろにつなげる
    const cat = (T, a, n, extra) => {
      const o = new T(n + (extra ? extra.length : 0));
      o.set(a.subarray(0, n));
      if (extra) o.set(extra, n);
      return o;
    };
    out.push({ kind: g.kind, img: g.img, style: g.style, pos: cat(Float32Array, g.pos, g.w * 3, E && E.pos), nor: cat(Int8Array, g.nor, g.w * 3, E && E.nor), uv: cat(Float32Array, g.uv, g.w * 2, E && E.uv), col: cat(Uint8Array, g.col, g.w * 3, E && E.col), anc: cat(Float32Array, g.anc, g.w * 3, E && E.anc) });
  }
  // 地面の高さ合わせ用: 建物の足もと(楕円体高 = hc + minY)と場所を、いくつか返す
  const feet = [];
  for (let b = 0; b < NB && feet.length < 80; b += Math.max(1, Math.floor(NB / 80))) if (pts[b].length && !skip[b]) feet.push([(bx0[b] + bx1[b]) / 2, (bz0[b] + bz1[b]) / 2, hc + minY[b]]);
  // 建物の輪郭(凸包): [種類(1=戸建て 0=ほか), 足もとy, 選びの値, 点の数 n, x0, z0, … ] を建物ごとに続ける。
  // 戸建ての前の塀・門扉は、道の形(画面側にしかない)を見て置くので、ここでは輪郭だけ渡す
  const FT = [];
  for (let b = 0; b < NB; b++) {
    if (skip[b] || near[b] || !pts[b].length) continue; // near は画面側で外すことがあるので、塀・門は置かない
    const h = hull(pts[b]);
    if (h.length < 3) continue;
    const w = bx1[b] - bx0[b], d = bz1[b] - bz0[b], hh = maxY[b] - minY[b];
    const yard = (style[b] === 0 || style[b] === 5) && hh >= 2.6 && hh < 10.5 && w >= 3 && d >= 3 && w < 22 && d < 22 && w * d < 260 ? 1 : 0;
    FT.push(yard, TERRAIN ? minY[b] : 0, hash(b * 271 + Math.round(bx0[b] * 5)), h.length);
    for (const q of h) FT.push(q[0], q[1]);
  }
  // 走る道に重なって外した建物の輪郭(凸包): [点の数 n, x0, z0, … ] を建物ごとに続ける。
  // 建物は建てないが、地面の航空写真にはその屋根が写っている(道ぞいに、屋根の絵が地面にべったり貼られて見える)。
  // 画面側で、この輪郭の所の写真を、舗装(コンクリート)に置きかえる
  // near の建物も入れる(建てるときは建物の下になって見えない。外すときは舗装に見える)
  const CUT = [], NEAR = [];
  for (let b = 0; b < NB; b++) {
    if (!(skip[b] || near[b]) || !pts[b].length) continue;
    const h = hull(pts[b]);
    if (h.length < 3) continue;
    CUT.push(h.length);
    for (const q of h) CUT.push(q[0], q[1]);
    // near: 頂点の anc と同じ式の中心(画面側で、この値の頂点・細部を取り除く)
    if (near[b]) {
      NEAR.push((bx0[b] + bx1[b]) / 2, (bz0[b] + bz1[b]) / 2, h.length);
      for (const q of h) NEAR.push(q[0], q[1]);
    }
  }
  return { groups: out, inst: new Float32Array(INST), foot: new Float32Array(FT), cut: new Float32Array(CUT), near: new Float32Array(NEAR), names: lm, n: NB - skipped, skipped, hc, feet, terrain: TERRAIN };
}

// 細部の部品の番号(city.js の KIT と同じ並び)。1つぶんの書き出し: [部品, x, y, z, 向き, 大きさx, y, z, 色r, g, b, 建物の中心x, 足もとy, 中心z, fl]
const KIT_BOX = 0, KIT_GBOX = 1, KIT_EBOX = 2, KIT_BARS = 3, KIT_AWN = 4, KIT_WIN1 = 5, KIT_WIN2 = 6, KIT_WIN3 = 7, KIT_DOOR = 8, KIT_AC = 9, KIT_STAIR = 10, KIT_BOX6 = 11, KIT_CANOPY = 14, KIT_BRK = 15, KIT_VENT = 16, KIT_FRONT = 17, KIT_LAMP = 18;
// 傾いた屋根の種類(0=瓦 1=スレート 2=金属のたてはぜ)と、建物ごとの色の選び
const roofKind = (b) => { const h = hash(b * 57 + 3); return h < 0.4 ? 0 : h < 0.8 ? 1 : 2; };
const bk3 = (b) => hash(b * 613 + 5);
// 外壁の模様1枚ぶんの大きさ(m)と、屋根に使う模様の中の無地の場所
const FW = [7, 7.2, 6, 7.2, 6, 7, 6, 6], FH = [6.4, 5.8, 8, 6, 7, 6.4, 7.4, 7.6];
const isOff = (st) => st === 2 || st > 5; // オフィス(3種類)
const LOW_H = 2.35; // これより低い建物(物置の台・地下の入口など)には、玄関も窓も入らない(m)
const RUV = [[0.02, 0.98], [0.015, 0.5], [0.5, 0.07], [0.015, 0.5], [0.02, 0.98], [0.02, 0.98], [0.5, 0.02], [0.02, 0.98]];

function hash(n) {
  let x = (n ^ 0x9e3779b9) >>> 0;
  x = Math.imul(x ^ (x >>> 16), 0x85ebca6b);
  x = Math.imul(x ^ (x >>> 13), 0xc2b2ae35);
  return ((x ^ (x >>> 16)) >>> 0) / 4294967296;
}

// ---------- 道に重なるか ----------
function hull(flat) {
  const p = [];
  for (let i = 0; i < flat.length; i += 2) p.push([flat[i], flat[i + 1]]);
  p.sort((a, b) => a[0] - b[0] || a[1] - b[1]);
  const cr = (o, a, b) => (a[0] - o[0]) * (b[1] - o[1]) - (a[1] - o[1]) * (b[0] - o[0]);
  const lo = [], up = [];
  for (const q of p) {
    while (lo.length >= 2 && cr(lo[lo.length - 2], lo[lo.length - 1], q) <= 0) lo.pop();
    lo.push(q);
  }
  for (let i = p.length - 1; i >= 0; i--) {
    const q = p[i];
    while (up.length >= 2 && cr(up[up.length - 2], up[up.length - 1], q) <= 0) up.pop();
    up.push(q);
  }
  up.pop();
  lo.pop();
  return lo.concat(up);
}
function segDist(a, b, c, d) {
  const pd = (p, q, r) => {
    const vx = r[0] - q[0], vz = r[1] - q[1], L = vx * vx + vz * vz;
    const t = L ? Math.max(0, Math.min(1, ((p[0] - q[0]) * vx + (p[1] - q[1]) * vz) / L)) : 0;
    return Math.hypot(p[0] - q[0] - vx * t, p[1] - q[1] - vz * t);
  };
  const cr = (p, q, r) => (q[0] - p[0]) * (r[1] - p[1]) - (q[1] - p[1]) * (r[0] - p[0]);
  if (cr(a, b, c) * cr(a, b, d) < 0 && cr(c, d, a) * cr(c, d, b) < 0) return 0;
  return Math.min(pd(a, c, d), pd(b, c, d), pd(c, a, b), pd(d, a, b));
}
// 建物の輪郭(凸包)と走る線(道の中心)の距離。線の点が建物の中なら 0。CLEAR より遠い所は調べない(Infinity)
function routeDist(flat, x0, x1, z0, z1) {
  const segs = new Set();
  for (let x = Math.floor((x0 - CLEAR) / 50); x <= Math.floor((x1 + CLEAR) / 50); x++)
    for (let z = Math.floor((z0 - CLEAR) / 50); z <= Math.floor((z1 + CLEAR) / 50); z++) for (const i of R.grid.get(x + ":" + z) || []) segs.add(i);
  if (!segs.size) return Infinity;
  const h = hull(flat);
  if (h.length < 3) return Infinity;
  let best = Infinity;
  for (const i of segs) {
    const a = R.xy[i], b = R.xy[i + 1];
    // 道の点が建物の中
    for (const q of [a, b]) {
      let inside = true;
      for (let j = 0; j < h.length; j++) {
        const p0 = h[j], p1 = h[(j + 1) % h.length];
        if ((p1[0] - p0[0]) * (q[1] - p0[1]) - (p1[1] - p0[1]) * (q[0] - p0[0]) < 0) {
          inside = false;
          break;
        }
      }
      if (inside) return 0;
    }
    for (let j = 0; j < h.length; j++) best = Math.min(best, segDist(a, b, h[j], h[(j + 1) % h.length]));
  }
  return best;
}

// 建物の輪郭(凸包 h)が、走る線から r m以内にあるか
function nearRoute(h, x0, x1, z0, z1, r) {
  if (h.length < 3) return false;
  const done = new Set();
  for (let x = Math.floor((x0 - r) / 50); x <= Math.floor((x1 + r) / 50); x++)
    for (let z = Math.floor((z0 - r) / 50); z <= Math.floor((z1 + r) / 50); z++)
      for (const i of R.grid.get(x + ":" + z) || []) {
        if (done.has(i)) continue;
        done.add(i);
        for (let j = 0; j < h.length; j++) if (segDist(R.xy[i], R.xy[i + 1], h[j], h[(j + 1) % h.length]) < r) return true;
      }
  return false;
}
// 壁の写真から、建物ごとの壁の色を読み取る。写真には窓・影・木も写っているので、明るい方の点(壁に日が当たっている所)の色を使う。
// 色つきの無地の建物は、その色(真っ白・灰色は「色なし」の印なので使わない)
async function photoColors(parts, B, P, crisp, pixels) {
  const out = new Map(), smp = new Map(), pix = new Map();
  let b0 = 0;
  for (const pt of parts) {
    const ix = pt.idx;
    if (pt.img != null || pt.color)
      for (let t = 0; t < ix.length; t += 3) {
        const v = [ix[t], ix[t + 1], ix[t + 2]], b = B[b0 + v[0]];
        if (!crisp[b]) continue;
        const [i, j, k] = v.map((q) => (b0 + q) * 3);
        const ux = P[j] - P[i], uy = P[j + 1] - P[i + 1], uz = P[j + 2] - P[i + 2], vx = P[k] - P[i], vy = P[k + 1] - P[i + 1], vz = P[k + 2] - P[i + 2];
        const nx = uy * vz - uz * vy, ny = uz * vx - ux * vz, nz = ux * vy - uy * vx, L = Math.hypot(nx, ny, nz);
        if (L < 1 || Math.abs(ny) > L * 0.3) continue; // 屋根・床・とても小さい面
        if (pt.img == null) {
          const c = [0, 1, 2].map((q) => Math.min(255, pt.color[v[0] * pt.cn + q] * pt.factor[q] * 255));
          if (Math.max(...c) - Math.min(...c) > 12) out.set(b, c);
          continue;
        }
        if (!pix.has(pt.img)) pix.set(pt.img, await pixels(pt.img));
        const im = pix.get(pt.img);
        if (!im) continue;
        let l = smp.get(b);
        if (!l) smp.set(b, (l = []));
        // 面の広さに合わせて、面の中の点をならべて読む
        const n = Math.max(1, Math.min(8, Math.round(Math.sqrt(L / 2) / 1.5)));
        for (let p = 0; p < n; p++)
          for (let q = 0; q < n - p; q++) {
            const f = (p + 0.34) / n, g = (q + 0.34) / n, h = 1 - f - g;
            const x = Math.floor((pt.tex[v[0] * 2] * h + pt.tex[v[1] * 2] * f + pt.tex[v[2] * 2] * g) * im.w), y = Math.floor((pt.tex[v[0] * 2 + 1] * h + pt.tex[v[1] * 2 + 1] * f + pt.tex[v[2] * 2 + 1] * g) * im.h);
            const o = (Math.max(0, Math.min(im.h - 1, y)) * im.w + Math.max(0, Math.min(im.w - 1, x))) * 4;
            l.push([im.d[o], im.d[o + 1], im.d[o + 2]]);
          }
      }
    b0 += pt.pos.length / 3;
  }
  for (const [b, l] of smp) {
    if (l.length < 6) continue;
    const lum = (c) => c[0] * 0.3 + c[1] * 0.59 + c[2] * 0.11;
    l.sort((p, q) => lum(p) - lum(q));
    const s = l.slice(Math.floor(l.length * 0.6), Math.max(Math.floor(l.length * 0.6) + 1, Math.floor(l.length * 0.92))), c = [0, 0, 0];
    for (const v of s) for (let q = 0; q < 3; q++) c[q] += v[q] / s.length;
    // 写真は空から撮ったもので、道に面した壁は日かげが多く、暗く青く写っている。明るさを起こし、青みは半分に弱める(茶・赤のレンガ色は残す)。
    // 真っ黒にしか写っていない壁は、色がわからないので使わない
    const y = lum(c);
    if (y < 22) continue;
    const y1 = 255 * Math.pow(y / 255, 0.42), k = (y1 / y) * (c[2] > c[0] ? 0.4 : 0.8);
    out.set(b, c.map((v) => Math.max(40, Math.min(250, y1 + (v - y) * k))));
  }
  return out;
}

// ---------- 道路(PLATEAU 交通モデルの MVT) ----------
// 種類 f: 0=車道 1=交差点 2=歩道 3=島・植樹帯 4=道路の面(LOD1。歩道と車道の区別なし)
function roadKind(lod, layer, fn) {
  if (lod === 1) return 4;
  fn = String(fn || "");
  if (layer === "AuxiliaryTrafficArea") return /路肩|停車/.test(fn) ? 0 : 3;
  if (/交差/.test(fn)) return 1;
  if (/歩道|自転車|歩行者/.test(fn)) return 2;
  if (/島|植樹|中央帯|分離帯/.test(fn)) return 3;
  return 0;
}
function readRoads(buf, lod, z, tx, ty, out) {
  let u8 = new Uint8Array(buf);
  const td = new TextDecoder();
  let pos = 0;
  const varint = () => {
    let r = 0, sh = 0, b;
    do {
      b = u8[pos++];
      r += (b & 0x7f) * 2 ** sh;
      sh += 7;
    } while (b & 0x80);
    return r;
  };
  const each = (end, fn) => {
    while (pos < end) {
      const tag = varint(), f = tag >>> 3, w = tag & 7;
      if (w === 0) fn(f, w, varint());
      else if (w === 2) {
        const len = varint(), st = pos;
        fn(f, w, st, st + len);
        pos = st + len;
      } else if (w === 5) (fn(f, w, pos), (pos += 4));
      else if (w === 1) (fn(f, w, pos), (pos += 8));
      else return;
    }
  };
  const n = 2 ** z;
  const lonOf = (v) => (v / n) * 360 - 180;
  const latOf = (v) => (Math.atan(Math.sinh(Math.PI * (1 - (2 * v) / n))) * 180) / Math.PI;
  each(u8.length, (f, w, a, b) => {
    if (f !== 3 || w !== 2) return;
    const save = pos;
    pos = a;
    let name = "", extent = 4096;
    const keys = [], vals = [], feats = [];
    each(b, (f2, w2, a2, b2) => {
      if (f2 === 1) name = td.decode(u8.subarray(a2, b2));
      else if (f2 === 2) feats.push([a2, b2]);
      else if (f2 === 3) keys.push(td.decode(u8.subarray(a2, b2)));
      else if (f2 === 4) {
        const sv = pos;
        pos = a2;
        let v = null;
        each(b2, (f3, w3, a3, b3) => {
          if (f3 === 1) v = td.decode(u8.subarray(a3, b3));
        });
        vals.push(v);
        pos = sv;
      } else if (f2 === 5) extent = a2;
    });
    for (const [fa, fb] of feats) {
      pos = fa;
      let type = 0, tags = null, geom = null;
      each(fb, (f3, w3, a3, b3) => {
        if (f3 === 3) type = a3;
        else if (f3 === 2) tags = [a3, b3];
        else if (f3 === 4) geom = [a3, b3];
      });
      if (type !== 3 || !geom) continue;
      let fn = "";
      if (tags) {
        pos = tags[0];
        while (pos < tags[1]) {
          const k = keys[varint()], v = vals[varint()];
          if (k === "tran_function") fn = v;
        }
      }
      const kind = roadKind(lod, name, fn);
      pos = geom[0];
      let cx = 0, cy = 0, cur = null, poly = null;
      const rings = [];
      while (pos < geom[1]) {
        const cmd = varint(), id = cmd & 7, cnt = cmd >>> 3;
        if (id === 7) {
          if (cur && cur.length >= 6) rings.push(cur);
          cur = null;
          continue;
        }
        for (let i = 0; i < cnt; i++) {
          const dx = varint(), dy = varint();
          cx += dx & 1 ? -(dx + 1) / 2 : dx / 2;
          cy += dy & 1 ? -(dy + 1) / 2 : dy / 2;
          if (id === 1) {
            if (cur && cur.length >= 6) rings.push(cur);
            cur = [];
          }
          const lon = lonOf(tx + cx / extent), lat = latOf(ty + cy / extent);
          cur.push((lon - R.lon0) * R.kx, -(lat - R.lat0) * R.kz);
        }
      }
      if (cur && cur.length >= 6) rings.push(cur);
      // 外側の輪(時計回り)ごとに、続く穴をまとめる
      for (const r of rings) {
        let area = 0;
        for (let i = 0; i < r.length; i += 2) {
          const j = (i + 2) % r.length;
          area += r[i] * r[j + 1] - r[j] * r[i + 1];
        }
        // MVT は y が下向き。アプリの z も南向きなので、外側の輪は面積がプラス
        if (area > 0 || !poly) out.push((poly = { f: kind, lod, rings: [new Float32Array(r)] }));
        else poly.rings.push(new Float32Array(r));
      }
    }
    pos = save;
  });
}
