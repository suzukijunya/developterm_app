// シティデュエル: 実際の街(OpenStreetMap の建物と道)を3Dで走りながら進めるライディングデュエル。
// 家で遊ぶシミュレーション用(走行の記録は作らない)。ルートは Nav.fetchRoute、街は Overpass API から取り、端末に保存して使い回す。
// 外部に送るのは、ルートの両端の位置と、ルート周辺の緯度経度の範囲だけ。

const City = (() => {
  const T = () => window.THREE;
  const $ = (id) => document.getElementById(id);
  const esc = (s) => String(s == null ? "" : s).replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]);

  // ---------- 場所 ----------
  const STATIONS = [
    { name: "荻窪駅", lat: 35.7046, lon: 139.62 },
    { name: "池袋駅", lat: 35.7295, lon: 139.7109 },
    { name: "新宿駅", lat: 35.6896, lon: 139.7006 },
    { name: "中野駅", lat: 35.7056, lon: 139.6659 },
    { name: "吉祥寺駅", lat: 35.7031, lon: 139.5798 },
  ];
  const LOAD_R = 450, DROP_R = 1500;
  const NEAR = 420; // ルートからこれより遠い建物・道は作らない(m)。数を減らして軽くする
  const CLEAR = 3.5; // 走る線から、これより近い建物は建てない(m)

  let renderer, scene, camera;
  let route = null; // { xy: [[x,z]...], cum: [], length, lat0, lon0, kx, kz }
  let me, rival, routeStrip, ground;
  let tiles = new Map(); // "ix:iy" → { state, group }
  let seen = new Set(); // 作り終えた way の id
  let queue = [];
  let loading = 0, failed = 0, lastErr = "", ahead = null;
  let mats = null;
  let sim = null;
  let running = false;
  let raf = 0;
  let WD = false; // 異世界のコース(js/world.js)を走っているか。走っている間は、地図・建物・写真・車と人・信号は読まない
  // レース: ゴールの線は、道の終わりより runOut m 手前に引く(ゴールした選手が線の上で急に止まらず、その先を流して走れるように。js/race.js の coast・after)。
  // レースでないとき・とても短いコースは 0(= 道の終わりがゴール)
  const RUN_OUT = 70;
  let runOut = 0;
  const goalLen = () => route.length - runOut;

  // ---------- 座標 ----------
  function project(lat, lon) {
    return [(lon - route.lon0) * route.kx, -(lat - route.lat0) * route.kz];
  }
  const gk = (x, z) => x * 65536 + z; // マス目の番号(整数2つ)を、1つの数に(文字にするより速く、使い捨てのメモリも出ない)
  const segM = new Map(); // segsNear が覚えておく一覧
  let segX = NaN, segZ = NaN, segL = null;
  function makeRoute(points) {
    const lat0 = points[0][0], lon0 = points[0][1];
    route = { lat0, lon0, kx: Math.cos((lat0 * Math.PI) / 180) * 111320, kz: 110540 };
    const xy = points.map(([la, lo]) => project(la, lo));
    const cum = [0];
    for (let i = 1; i < xy.length; i++) cum.push(cum[i - 1] + Math.hypot(xy[i][0] - xy[i - 1][0], xy[i][1] - xy[i - 1][1]));
    Object.assign(route, { xy, cum, length: cum[cum.length - 1], points });
    route.sm = SM_R.map((r) => smoothRoute(r)); // 曲がり角を丸めた、走るための線(角の半径ごと)
    // ルートの線を、50mのマス目に入れておく(建物がルートに重なっていないか、すばやく調べるため)
    const grid = new Map();
    segM.clear(), (segX = NaN);
    for (let i = 0; i < xy.length - 1; i++) {
      const a = xy[i], b = xy[i + 1];
      const x0 = Math.floor((Math.min(a[0], b[0]) - CLEAR) / 50), x1 = Math.floor((Math.max(a[0], b[0]) + CLEAR) / 50);
      const z0 = Math.floor((Math.min(a[1], b[1]) - CLEAR) / 50), z1 = Math.floor((Math.max(a[1], b[1]) + CLEAR) / 50);
      for (let x = x0; x <= x1; x++)
        for (let z = z0; z <= z1; z++) {
          const k = gk(x, z);
          if (!grid.has(k)) grid.set(k, []);
          grid.get(k).push(i);
        }
    }
    route.grid = grid;
    // ルートから NEAR m以内のマス(100m角)
    const near = new Set();
    const R = Math.ceil(NEAR / 100);
    for (let d = 0; d <= route.length; d += 60) {
      const p = at(d), cx = Math.floor(p.x / 100), cz = Math.floor(p.z / 100);
      for (let x = -R; x <= R; x++) for (let z = -R; z <= R; z++) if (x * x + z * z <= R * R) near.add(gk(cx + x, cz + z));
    }
    route.near = near;
  }
  const isNear = (p) => route.near.has(gk(Math.floor(p[0] / 100), Math.floor(p[1] / 100)));
  // (x, z) のまわり3×3マス(50m)にある、ルートの線の番号の一覧。同じ所を何度も調べるので、マスごとに覚えておく
  function segsNear(x, z) {
    const cx = Math.floor(x / 50), cz = Math.floor(z / 50);
    if (cx === segX && cz === segZ) return segL;
    const k = gk(cx, cz);
    let l = segM.get(k);
    if (!l) {
      l = [];
      for (let i = cx - 1; i <= cx + 1; i++) for (let j = cz - 1; j <= cz + 1; j++) for (const s of route.grid.get(gk(i, j)) || []) if (!l.includes(s)) l.push(s);
      segM.set(k, l);
    }
    (segX = cx), (segZ = cz);
    return (segL = l);
  }
  // 2本の線分のいちばん近い距離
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
  // 建物(輪郭 pts)が、走るルートに重なるか、すぐ横(clear m以内)にあるか
  function onRoute(pts, clear = CLEAR) {
    let x0 = 1e9, x1 = -1e9, z0 = 1e9, z1 = -1e9;
    for (const p of pts) (x0 = Math.min(x0, p[0])), (x1 = Math.max(x1, p[0])), (z0 = Math.min(z0, p[1])), (z1 = Math.max(z1, p[1]));
    const done = new Set();
    for (let x = Math.floor(x0 / 50); x <= Math.floor(x1 / 50); x++)
      for (let z = Math.floor(z0 / 50); z <= Math.floor(z1 / 50); z++)
        for (const i of route.grid.get(gk(x, z)) || []) {
          if (done.has(i)) continue;
          done.add(i);
          const a = route.xy[i], b = route.xy[i + 1];
          // ルートの点が建物の中にある
          let inside = false;
          for (let j = 0, k = pts.length - 1; j < pts.length; k = j++) {
            const p = pts[j], q = pts[k];
            if (p[1] > a[1] !== q[1] > a[1] && a[0] < ((q[0] - p[0]) * (a[1] - p[1])) / (q[1] - p[1]) + p[0]) inside = !inside;
          }
          if (inside) return true;
          for (let j = 0; j < pts.length; j++) if (segDist(a, b, pts[j], pts[(j + 1) % pts.length]) < clear) return true;
        }
    return false;
  }
  // ---------- 走る線に近い建物(near)を建ててよいか ----------
  // 道の中心から CLEAR より近い建物は、前はすべて外していた。細い道(幅4mほど)では、道の外にある最初の列の家まで外れて、
  // 道ぞいが空き地のように見えていた。そういう建物(plateau-worker.js の near)は、道の形(PLATEAU の道路の面と、測った道幅)が
  // わかる所で、次をすべて満たすときだけ建てる(地図タイルの建物は、道の中心から NEAR_HARD より近ければ、調べずに外す):
  //   1) 輪郭が道路の面(車道・交差点・歩道・島・区別のない道路)にかからない(軒の出の 0.3m は大目に見る)
  //   2) 走る道の端から NEAR_EDGE m 以上外(端の外 0.35m に電柱が立つので、それに当たらない)
  //   3) 自分が実際に走る線から NEAR_RIDE m 以上離れている(前後14mを1mごとに調べる。角で内側を通っても当たらない)
  //   4) すぐ後ろから追うカメラ(乗り手の左 0.45m を通る)からも NEAR_CAM m 以上離れている。
  //      家の2階のベランダは壁から 0.95m、玄関の庇は 0.66m 道へ出る。近すぎると、カメラがその下をかすめ、
  //      ぼやけた壁と庇が画面の左半分をふさぐ
  // 道の形がそろっていない所・測れない所では、前と同じく外す(nearReady)
  const NEAR_HARD = 1.5, NEAR_EDGE = 0.6, NEAR_RIDE = 1.5, NEAR_CAM = 2.0;
  // 上の決まりに少しだけ足りない建物は、道から離れる向きへ、最大 NEAR_PUSH m まで下げて建てる(nearPush)。
  // 細い道(幅3mほど)では、道の外にある家の壁も走る線から1〜2mしかなく、ほとんど外れて、道ぞいが空き地だらけに見えていた(コースに約290棟)
  const NEAR_PUSH = 2.4;
  const nearStat = { ok: 0, push: 0, no: 0, nodata: 0 };
  // 点を走る道(中心線)に投げる: { d: 線からの距離, al: ルート上の位置, lat: 横のずれ(左が正) }。近くに線がなければ null
  function routeProj(x, z) {
    const l = segsNear(x, z), xy = route.xy;
    let bd = 1e18, bs = -1, bt = 0, bl = 0;
    for (let q = 0; q < l.length; q++) {
      const s = l[q], a = xy[s], b = xy[s + 1], ex = b[0] - a[0], ez = b[1] - a[1], L = Math.sqrt(ex * ex + ez * ez);
      if (!L) continue;
      const t = Math.max(0, Math.min(L, ((x - a[0]) * ex + (z - a[1]) * ez) / L)), dx = x - a[0] - (ex * t) / L, dz = z - a[1] - (ez * t) / L, d = Math.sqrt(dx * dx + dz * dz);
      if (d < bd) (bd = d), (bs = s), (bt = t), (bl = ((x - a[0]) * ez - (z - a[1]) * ex) / L);
    }
    return bs < 0 ? null : { d: bd, al: route.cum[bs] + bt, lat: bl };
  }
  // 点と多角形(輪郭 [[x, z], …])の距離。中なら 0
  function polyDist(r, x, z) {
    let inside = false, d = 1e9;
    for (let j = 0, k = r.length - 1; j < r.length; k = j++) {
      const p = r[j], q = r[k];
      if (p[1] > z !== q[1] > z && x < ((q[0] - p[0]) * (z - p[1])) / (q[1] - p[1]) + p[0]) inside = !inside;
      const vx = q[0] - p[0], vz = q[1] - p[1], L = vx * vx + vz * vz, t = L ? Math.max(0, Math.min(1, ((x - p[0]) * vx + (z - p[1]) * vz) / L)) : 0;
      d = Math.min(d, Math.hypot(x - p[0] - vx * t, z - p[1] - vz * t));
    }
    return inside ? 0 : d;
  }
  // 道の形が、この建物を決めるのに足りるだけ読めているか: 1 = そろった、0 = 読みこみ中(待てばそろう)、-1 = そろわない
  // 要る区画: 輪郭の点の区画と、前後 約80m の走る道の、中心線から左右16m(道幅を測る範囲)の区画。
  // 道幅の値は、前後の測った値をならして決まる(ride ±48m、rideAt ±16m、走る線を調べる範囲 ±14m)。
  // 一部の区画だけで決めると、道幅を狭く測って、道にかかる建物を建ててしまう
  function nearReady(r) {
    let res = 1, a0 = 1e9, a1 = -1e9;
    const chk = (x, z) => {
      const st = Roads.stateAt(x, z);
      if (st !== "ok") res = Math.min(res, st === "wait" || st === "load" ? 0 : -1);
    };
    for (const p of r) {
      chk(p[0], p[1]);
      const q = routeProj(p[0], p[1]);
      if (q) (a0 = Math.min(a0, q.al)), (a1 = Math.max(a1, q.al));
    }
    if (!(a1 >= a0)) return -1;
    for (let a = Math.max(0, a0 - 80); a <= Math.min(route.length, a1 + 80) && res >= 0; a += 20) {
      const p = at(a);
      chk(p.x, p.z), chk(p.x + p.tz * 16, p.z - p.tx * 16), chk(p.x - p.tz * 16, p.z + p.tx * 16);
    }
    return res;
  }
  // ready: 道の形がそろっているのを、もう確かめてある
  function nearOK(r, ready) {
    if (!r || r.length < 3) return false;
    let cx = 0, cz = 0, rad = 0;
    for (const p of r) (cx += p[0]), (cz += p[1]);
    (cx /= r.length), (cz /= r.length);
    if (!ready && nearReady(r) < 1) return false;
    for (const p of r) rad = Math.max(rad, Math.hypot(p[0] - cx, p[1] - cz));
    // 調べる点: 輪郭の点・辺の中点と、中心
    const raw = [[cx, cz]];
    for (let j = 0; j < r.length; j++) {
      const p = r[j], q = r[(j + 1) % r.length];
      raw.push(p, [(p[0] + q[0]) / 2, (p[1] + q[1]) / 2]);
    }
    for (const [x, z] of raw) {
      // 1) 道路の面にかからない(軒の出の分、中心へ 0.3m 寄せた所で調べる)
      const dx = cx - x, dz = cz - z, L = Math.hypot(dx, dz), k = L > 0.9 ? 0.3 / L : 0;
      if (Roads.kindAt(x + dx * k, z + dz * k) >= 0) return false;
      // 2) 走る道の端から NEAR_EDGE m 以上外(軒の先で調べる)
      const pr = routeProj(x, z);
      if (!pr || pr.d > CLEAR + 6) continue;
      const w = Roads.ride(pr.al);
      if (!w) return false;
      const hi = w.off + 0.9, lo = w.off + 0.9 - Math.min(w.W, 14); // 道の左端・右端(左が正。交差点で広すぎる幅は14mまで)
      if (pr.lat > lo - NEAR_EDGE && pr.lat < hi + NEAR_EDGE) return false;
    }
    // 3) 自分が走る線から NEAR_RIDE m 以上・4) カメラの通り道から NEAR_CAM m 以上
    const c = routeProj(cx, cz);
    if (!c) return false;
    let seen = 0;
    const reach = Math.max(14, rad + 6);
    for (let a = Math.max(0, c.al - reach); a <= Math.min(route.length, c.al + reach); a += 1) {
      const q = rideAt(a);
      if (!q || !q.r) continue;
      seen++;
      const p = lane(a, q.off);
      if (polyDist(r, p.x, p.z) < NEAR_RIDE) return false;
      const cm = lane(a, q.off + 0.45);
      if (polyDist(r, cm.x, cm.z) < NEAR_CAM) return false;
    }
    return seen > 0;
  }
  // 建てられるようになるまで、輪郭を少しずつ下げてみる。まっすぐ奥へ、だめなら斜め・横へ(角の家は、奥にも道があるため)。
  // 返す値: [dx, dz](下げる量)。最大まで下げてもだめなら null
  function nearPush(r) {
    let cx = 0, cz = 0;
    for (const p of r) (cx += p[0] / r.length), (cz += p[1] / r.length);
    const q = routeProj(cx, cz);
    if (!q) return null;
    const p = at(q.al), sg = q.lat > 0 ? 1 : -1, nx = p.tz * sg, nz = -p.tx * sg; // 道に直角で、道から離れる向き
    for (let s = 0.2; s < NEAR_PUSH + 0.01; s += 0.2)
      for (const a of [0, 0.5, -0.5, 1, -1, 1.5, -1.5]) {
        const c = Math.cos(a) * s, n = Math.sin(a) * s, dx = nx * c - nz * n, dz = nx * n + nz * c;
        if (nearOK(r.map((v) => [v[0] + dx, v[1] + dz]), true)) return [dx, dz];
      }
    return null;
  }
  // PLATEAU の建物の near(ワーカーが残した、走る線に近い建物)のうち、少し下げれば建てられる物は下げ、建てられない物の形と細部を取り除く。
  // 道の形が読みこみ中なら、そろうまで待つ(最大 約15秒。道の形は先読みしてあるので、ふつうはすぐそろう)。そろわなかった建物は、前と同じく外す
  async function nearFilter(d, rest) {
    const nr = d.near, list = [];
    for (let o = 0; o + 2 < nr.length; o += 3 + nr[o + 2] * 2) {
      const r = [];
      for (let j = 0; j < nr[o + 2]; j++) r.push([nr[o + 3 + j * 2], nr[o + 4 + j * 2]]);
      list.push({ ax: nr[o], az: nr[o + 1], r });
    }
    if (!list.length) return;
    for (let k = 0; k < 50 && list.some((b) => nearReady(b.r) === 0); k++) await new Promise((res) => setTimeout(res, 300));
    const bad = new Map(); // 外す建物: 中心x → 中心z の並び(頂点の anc と同じ値)
    const push = new Map(); // 下げる建物: 中心x → [中心z, dx, dz] の並び
    const keep = []; // 建てる建物の輪郭: [種類 0, 足もとy, 選びの値, 点の数 n, x0, z0, … ](foot と同じ形)
    let nb = 0, nd = 0;
    for (const b of list) {
      if (rest.due()) await rest();
      const rd = nearReady(b.r), mv = rd < 1 ? null : nearOK(b.r, true) ? [0, 0] : nearPush(b.r);
      if (mv) {
        keep.push(0, 0, 0, b.r.length);
        for (const p of b.r) keep.push(p[0] + mv[0], p[1] + mv[1]);
        if (mv[0] || mv[1]) {
          const l = push.get(b.ax), e = [b.az, mv[0], mv[1]];
          l ? l.push(e) : push.set(b.ax, [e]);
          nearStat.push++;
        }
        continue;
      }
      rd === 1 ? nb++ : nd++;
      const l = bad.get(b.ax);
      l ? l.push(b.az) : bad.set(b.ax, [b.az]);
    }
    nearStat.ok += list.length - nb - nd;
    nearStat.no += nb;
    nearStat.nodata += nd;
    // 建てる near の家も、塀・門を置く Yard に「ほかの建物」として入れる(種類 0 = 自分の塀は置かない)。
    // 入れないと、うしろの列の家が「前は道まで空いている」と見て、この家を突きぬける塀を道の方へ置く
    if (keep.length) {
      const old = d.foot && d.foot.length ? d.foot : new Float32Array(0), f = new Float32Array(old.length + keep.length);
      f.set(old), f.set(keep, old.length);
      d.foot = f;
    }
    if (push.size) {
      // 下げる: 形の頂点・細部の置き場所・壁の上の辺を、同じだけ動かす(anc = どの建物かの目印は、そのまま)
      let lx = NaN, lz = NaN, lm = null;
      const mvOf = (x, z) => {
        if (x === lx && z === lz) return lm;
        const l = push.get(x);
        (lx = x), (lz = z);
        return (lm = (l && l.find((e) => e[0] === z)) || null);
      };
      for (const g of d.groups) {
        const P = g.pos, A = g.anc, n = A ? A.length : 0;
        for (let i = 0; i < n; i += 9) {
          const m = mvOf(A[i], A[i + 2]);
          if (m) for (let k = i; k < i + 9; k += 3) (P[k] += m[1]), (P[k + 2] += m[2]);
          if (i % 45000 === 0 && rest.due()) await rest();
        }
      }
      const I = d.inst, O = d.occ;
      if (I)
        for (let o = 0; o + KIT_STRIDE <= I.length; o += KIT_STRIDE) {
          const m = mvOf(I[o + 11], I[o + 13]);
          if (m) (I[o + 1] += m[1]), (I[o + 3] += m[2]);
        }
      if (O)
        for (let o = 0; o < O.length; ) {
          const e = o + 4 + O[o + 3] * 6, m = mvOf(O[o], O[o + 2]);
          if (m) for (let k = o + 4; k < e; k += 3) (O[k] += m[1]), (O[k + 2] += m[2]);
          o = e;
        }
    }
    if (!nb && !nd) return;
    const isBad = (x, z) => {
      const l = bad.get(x);
      return !!l && l.indexOf(z) >= 0;
    };
    // 形: 三角形ごと(3頂点とも同じ建物の anc)
    for (const g of d.groups) {
      const anc = g.anc, nv = anc ? anc.length / 3 : 0;
      let w = 0;
      // 残す三角形を、続いている分はまとめて前へ詰める
      const put = (v0, v1) => {
        if (w !== v0) {
          g.pos.copyWithin(w * 3, v0 * 3, v1 * 3);
          g.nor.copyWithin(w * 3, v0 * 3, v1 * 3);
          g.uv.copyWithin(w * 2, v0 * 2, v1 * 2);
          g.col.copyWithin(w * 3, v0 * 3, v1 * 3);
          anc.copyWithin(w * 3, v0 * 3, v1 * 3);
        }
        w += v1 - v0;
      };
      const part = (v0, v1) => {
        let s = -1; // 続きの始まり
        for (let v = v0; v < v1; v += 3) {
          if (isBad(anc[v * 3], anc[v * 3 + 2])) s >= 0 && (put(s, v), (s = -1));
          else if (s < 0) s = v;
        }
        if (s >= 0) put(s, v1);
      };
      for (let v = 0; v < nv; v += 6000) part(v, Math.min(nv, v + 6000)), rest.due() && (await rest());
      if (w < nv) Object.assign(g, { pos: g.pos.slice(0, w * 3), nor: g.nor.slice(0, w * 3), uv: g.uv.slice(0, w * 2), col: g.col.slice(0, w * 3), anc: anc.slice(0, w * 3) });
    }
    // 細部(窓枠・ベランダ・室外機など): 1つぶん KIT_STRIDE 個の数。11・13番目がその建物の中心
    if (d.inst && d.inst.length) {
      const a = d.inst, n = Math.floor(a.length / KIT_STRIDE);
      let w = 0;
      const part = (i0, i1) => {
        for (let i = i0; i < i1; i++) {
          const o = i * KIT_STRIDE;
          if (isBad(a[o + 11], a[o + 13])) continue;
          if (w !== i) a.copyWithin(w * KIT_STRIDE, o, o + KIT_STRIDE);
          w++;
        }
      };
      for (let i = 0; i < n; i += 3000) part(i, Math.min(n, i + 3000)), rest.due() && (await rest());
      if (w < n) d.inst = a.slice(0, w * KIT_STRIDE);
    }
    // 壁の上の辺: 建物ごとに [中心x, 足もとy, 中心z, 辺の数 n, 6個の数 × n]
    if (d.occ && d.occ.length) {
      const a = d.occ;
      let w = 0;
      for (let o = 0; o < a.length; ) {
        const L = 4 + a[o + 3] * 6;
        if (!isBad(a[o], a[o + 2])) w !== o && a.copyWithin(w, o, o + L), (w += L);
        o += L;
      }
      if (w < a.length) d.occ = a.slice(0, w);
    }
  }
  // ルート上の along(m)の位置と向き
  function at(along) {
    const { xy, cum } = route;
    const d = Math.max(0, Math.min(route.length, along));
    let lo = 0, hi = cum.length - 1;
    while (hi - lo > 1) {
      const m = (lo + hi) >> 1;
      if (cum[m] <= d) lo = m;
      else hi = m;
    }
    const f = (d - cum[lo]) / Math.max(1e-6, cum[hi] - cum[lo]);
    const a = xy[lo], b = xy[hi];
    const dx = b[0] - a[0], dz = b[1] - a[1], L = Math.hypot(dx, dz) || 1;
    return { x: a[0] + dx * f, z: a[1] + dz * f, tx: dx / L, tz: dz / L, seg: lo };
  }
  // この先 ahead(m)までに曲がる角度(度)
  function turnAhead(along, ahead = 22) {
    const a = at(along), b = at(along + ahead);
    const dot = Math.max(-1, Math.min(1, a.tx * b.tx + a.tz * b.tz));
    return (Math.acos(dot) * 180) / Math.PI;
  }
  // ---- 曲がり角をなめらかにした、走るための線 ----
  // 地図のルートは折れ線なので、そのまま走ると角で向きも位置もカクッと変わる。
  // 1) 細かいギザギザ(1m未満のずれ)を間引いて、本当の曲がり角だけを残す
  // 2) 角ごとに、円の弧で角を丸める。道の中心で半径 RC。ゆるい折れ目は、片側3m以上かけて曲がる。
  //    角と角が近いときは、まとめるか、間の直線に収まるように小さく丸める。
  //    RC は 6・9・12・16m の4通りを作っておき、走る位置(中心から左へ o m)に合わせて RC ≒ o + 5m の線を混ぜて使う(atS)。
  //    中心から左へずらした線は、左折では内側を小さく(半径 約5m: 左の縁石ぞいに小さく回る)、
  //    右折では外側を大きく(2車線の道で約10m、広い道では15m以上: 交差点の中を大きく回る)回ることになる
  // 3) along(ルートの始点からの距離)はそのまま使えるように、角の前後の along の範囲を弧の上に割り当てる
  //    (弧は折れ線より少し短いので、角の中では少しだけゆっくり進む)
  // 4) 最後に前後3.5mの三角形の重みで位置をならす。弧の入口・出口で曲がり具合が急に変わらず、
  //    少しずつ増えて少しずつ減る(クロソイドのような入り方)。近い角どうし(クランク)も、ひと続きのS字になる
  // 結果は along 0.5m ごとの点(位置・向き・曲がり具合)にしておき、at() で間を補う
  function smoothRoute(RC) {
    const { xy, cum } = route, len = route.length;
    // 1) 間引き(Douglas-Peucker、1m)
    const keep = new Uint8Array(xy.length);
    keep[0] = keep[xy.length - 1] = 1;
    const st = [[0, xy.length - 1]];
    while (st.length) {
      const [a, b] = st.pop();
      const A = xy[a], B = xy[b], dx = B[0] - A[0], dz = B[1] - A[1], L = Math.hypot(dx, dz);
      let best = -1, bd = 1.0;
      for (let i = a + 1; i < b; i++) {
        const px = xy[i][0] - A[0], pz = xy[i][1] - A[1];
        const d = L > 1e-6 ? Math.abs(px * dz - pz * dx) / L : Math.hypot(px, pz);
        if (d > bd) (bd = d), (best = i);
      }
      if (best > 0) (keep[best] = 1), st.push([a, best], [best, b]);
    }
    const V = [], AL = [];
    for (let i = 0; i < xy.length; i++) if (keep[i] && (!V.length || cum[i] - AL[AL.length - 1] > 0.05)) V.push(xy[i]), AL.push(cum[i]);
    if (V.length < 2) V.push(xy[xy.length - 1]), AL.push(len);
    AL[AL.length - 1] = len;
    // 区間ごとの向き・長さ・along 1m あたりの長さ(間引いた分だけ1より少し小さい。角をまとめた所では少し大きいこともある)と、
    // 角ごとの曲がる角度(右が正)・弧の入口までの距離 t(のぞましい長さ)
    let m, D, SL, RHO, TH, TT;
    const geom = () => {
      m = V.length;
      (D = []), (SL = []), (RHO = []), (TH = new Float64Array(m)), (TT = new Float64Array(m));
      for (let j = 0; j < m - 1; j++) {
        const dx = V[j + 1][0] - V[j][0], dz = V[j + 1][1] - V[j][1], L = Math.hypot(dx, dz) || 1e-6;
        D.push([dx / L, dz / L]), SL.push(L), RHO.push(Math.max(0.2, L / Math.max(1e-6, AL[j + 1] - AL[j])));
      }
      for (let j = 1; j < m - 1; j++) {
        const a = D[j - 1], b = D[j];
        const th = Math.atan2(a[0] * b[1] - a[1] * b[0], a[0] * b[0] + a[1] * b[1]);
        if (Math.abs(th) < 0.003) continue;
        TH[j] = Math.sign(th) * Math.min(Math.abs(th), 2.97);
        TT[j] = Math.max(RC * Math.tan(Math.abs(TH[j]) / 2), 3);
      }
    };
    geom();
    // 2) 近すぎる角をまとめる(丸めた弧が重なるほど近い角)
    //    同じ向きに続けて曲がる角(角を2つの点で描いた交差点など)は、前後の道をのばして交わる1つの角にする。
    //    逆向きの角がすぐ続く「ずれた交差点」(左へ数m・すぐ右へ)は、手前から先へ斜めに渡る線にする
    for (let guard = 0; guard < 400; guard++) {
      let done = true;
      for (let j = 1; j + 1 < m - 1; j++) {
        if (!TH[j] || !TH[j + 1] || SL[j] >= TT[j] + TT[j + 1]) continue;
        const a = D[j - 1], c = D[j + 1], cr = a[0] * c[1] - a[1] * c[0];
        if (Math.sign(TH[j]) === Math.sign(TH[j + 1]) && Math.abs(TH[j] + TH[j + 1]) < 2.9 && Math.abs(cr) > 0.05) {
          // V[j] + a·u = V[j+1] − c·w となる点
          const ex = V[j + 1][0] - V[j][0], ez = V[j + 1][1] - V[j][1], u = (ex * c[1] - ez * c[0]) / cr;
          const w = (a[0] * ez - a[1] * ex) / cr; // 交わる点が、2つの角から遠すぎるときはまとめない(Uターンに近い角など)
          if (u < -1 || u > SL[j] + 3 || w < -1 || w > SL[j] + 3) continue;
          const W = [V[j][0] + a[0] * u, V[j][1] + a[1] * u];
          V.splice(j, 2, W), AL.splice(j, 2, (AL[j] + AL[j + 1]) / 2);
        } else if (Math.sign(TH[j]) !== Math.sign(TH[j + 1]) && SL[j] < 10) {
          const e = Math.min(8, SL[j - 1] * 0.45, SL[j + 1] * 0.45);
          const Pp = [V[j][0] - a[0] * e, V[j][1] - a[1] * e], Qp = [V[j + 1][0] + c[0] * e, V[j + 1][1] + c[1] * e];
          V.splice(j, 2, Pp, Qp), AL.splice(j, 2, AL[j] - e / RHO[j - 1], AL[j + 1] + e / RHO[j + 1]);
        } else continue;
        geom();
        done = false;
        break;
      }
      if (done) break;
    }
    // 間の直線に収まるように縮める(両どなりの角で、直線の長さを t の比で分け合う)
    for (let pass = 0; pass < 2; pass++)
      for (let j = 1; j < m - 1; j++) {
        if (!TT[j]) continue;
        const lim = (k, j2) => (SL[k] * TT[j]) / Math.max(1e-6, TT[j] + (j2 > 0 && j2 < m - 1 ? TT[j2] : 0));
        TT[j] = Math.min(TT[j], lim(j - 1, j - 1), lim(j, j + 1));
      }
    // 3) along 0.5m ごとの点にする(前後にのばした分 P も作っておく: 4) でならすときに、端が縮まないように)
    const SD = 0.5, n = Math.max(2, Math.ceil(len / SD) + 1), P = 8, NN = n + 2 * P;
    const X = new Float64Array(NN), Z = new Float64Array(NN);
    const B0 = new Float64Array(m), B1 = new Float64Array(m);
    for (let j = 1; j < m - 1; j++) (B0[j] = AL[j] - TT[j] / RHO[j - 1]), (B1[j] = AL[j] + TT[j] / RHO[j]);
    let j = 0;
    for (let kk = 0; kk < NN; kk++) {
      const a = (kk - P) * SD;
      while (j < m - 2 && a > AL[j + 1]) j++;
      let c = -1;
      if (j + 1 < m - 1 && TT[j + 1] && a > B0[j + 1]) c = j + 1;
      else if (j > 0 && TT[j] && a < B1[j]) c = j;
      if (c < 0) {
        const f = (a - AL[j]) * RHO[j]; // 始点より前・終点より先は、そのまま直線をのばす
        (X[kk] = V[j][0] + D[j][0] * f), (Z[kk] = V[j][1] + D[j][1] * f);
        continue;
      }
      // 角 c の弧の上(along の範囲 [B0, B1] を、弧の長さに比例して割り当てる)
      const th = TH[c], t = TT[c], R = t / Math.tan(Math.abs(th) / 2), d = D[c - 1];
      const u = (a - B0[c]) / (B1[c] - B0[c]), g = th * u;
      // 弧の中心: 入口から、曲がる側(右なら右)へ R
      const sg = Math.sign(th), nx = -d[1] * sg, nz = d[0] * sg; // 曲がる側
      const sx = V[c][0] - d[0] * t, sz = V[c][1] - d[1] * t, cx = sx + nx * R, cz = sz + nz * R;
      // 中心から入口への向き(-n)を、g だけ回す
      const ca = Math.cos(g), sa = Math.sin(g), rx = -nx, rz = -nz;
      (X[kk] = cx + (rx * ca - rz * sa) * R), (Z[kk] = cz + (rx * sa + rz * ca) * R);
    }
    // 4) 位置をならす(幅3.5mの箱で2回 = 前後3.5mの三角形)
    const box = (src) => {
      const r = 3, L = src.length, cs = new Float64Array(L + 1), out = new Float64Array(L);
      for (let i = 0; i < L; i++) cs[i + 1] = cs[i] + src[i];
      for (let i = 0; i < L; i++) {
        const a = Math.max(0, i - r), b = Math.min(L, i + r + 1);
        out[i] = (cs[b] - cs[a]) / (b - a);
      }
      return out;
    };
    const XS = box(box(X)), ZS = box(box(Z));
    const XX = XS.subarray(P, P + n), ZZ = ZS.subarray(P, P + n);
    // 5) 向きと曲がり具合(1/m。右が正)
    const TX = new Float32Array(n), TZ = new Float32Array(n), K0 = new Float64Array(n);
    for (let k = 0; k < n; k++) {
      const dx = XS[k + P + 1] - XS[k + P - 1], dz = ZS[k + P + 1] - ZS[k + P - 1], L = Math.hypot(dx, dz) || 1;
      (TX[k] = dx / L), (TZ[k] = dz / L);
    }
    for (let k = 1; k < n - 1; k++) {
      const ax = TX[k], az = TZ[k], bx = TX[k + 1], bz = TZ[k + 1], ds = Math.hypot(XX[k + 1] - XX[k], ZZ[k + 1] - ZZ[k]) || SD;
      K0[k] = Math.atan2(ax * bz - az * bx, ax * bx + az * bz) / ds;
    }
    const K = Float32Array.from(K0);
    // 6) 角の内側へ寄せる量(innerOff)を決めるための曲がり具合: 前後6.5mでいちばんきつい所(2.5mまではそのまま、その先は離れるほど軽く)。
    //    その場の曲がり具合で決めると、角の入口・出口で寄せる量が少しずつ変わる。半径の小さい角の内側では、ずらした線は
    //    along 1m に0.3mほどしか進まないので、寄せる量が数cm変わるだけでも、動く向きが10度ほど折れる(尖る)。
    //    きつい所の前後2.5mは寄せる量を変えず、変えるのは角を出て線がふつうの速さで進むようになってからにする
    //    KN = 左へ曲がる強さ(左へずれて走るときの内側)、KP = 右へ曲がる強さ
    const KN = new Float32Array(n), KP = new Float32Array(n), WN = 13, WF = 5;
    for (let k = 0; k < n; k++) {
      let a = 0, b = 0;
      for (let d = -WN; d <= WN; d++) {
        const i = k + d;
        if (i < 0 || i >= n) continue;
        const q = K0[i] * Math.min(1, (WN + 1 - Math.abs(d)) / (WN + 1 - WF));
        if (-q > a) a = -q;
        if (q > b) b = q;
      }
      (KN[k] = a), (KP[k] = b);
    }
    // 点と点の間は、向きもそろえた3次の曲線(エルミート)で補い、向きはその曲線の向きそのものにする。
    // 位置を直線で・向きを別に補うと、両方が少しずれて、内側へ大きくずらした線(半径の小さい角の内側)では
    // 0.5mごとに向きがカクカク折れる(ずらした線の動く向きが、点の所で10度以上とぶ)
    function at(along) {
      const u = Math.max(0, Math.min(n - 1.0001, along / SD)), i = Math.floor(u), f = u - i;
      const x0 = XX[i], z0 = ZZ[i], x1 = XX[i + 1], z1 = ZZ[i + 1], L = Math.hypot(x1 - x0, z1 - z0);
      const mx0 = TX[i] * L, mz0 = TZ[i] * L, mx1 = TX[i + 1] * L, mz1 = TZ[i + 1] * L;
      const f2 = f * f, f3 = f2 * f, h00 = 2 * f3 - 3 * f2 + 1, h10 = f3 - 2 * f2 + f, h01 = 3 * f2 - 2 * f3, h11 = f3 - f2;
      const d00 = 6 * f2 - 6 * f, d10 = 3 * f2 - 4 * f + 1, d11 = 3 * f2 - 2 * f;
      let tx = d00 * (x0 - x1) + d10 * mx0 + d11 * mx1, tz = d00 * (z0 - z1) + d10 * mz0 + d11 * mz1, T = Math.hypot(tx, tz);
      if (T < 1e-6) (tx = TX[i] + (TX[i + 1] - TX[i]) * f), (tz = TZ[i] + (TZ[i + 1] - TZ[i]) * f), (T = Math.hypot(tx, tz) || 1);
      return { x: h00 * x0 + h10 * mx0 + h01 * x1 + h11 * mx1, z: h00 * z0 + h10 * mz0 + h01 * z1 + h11 * mz1, tx: tx / T, tz: tz / T, k: K[i] + (K[i + 1] - K[i]) * f, kn: KN[i] + (KN[i + 1] - KN[i]) * f, kp: KP[i] + (KP[i + 1] - KP[i]) * f };
    }
    return { at, K, SD, n };
  }
  // 走るための線の上の along(m)の位置と向き。k = 道の中心の曲がり具合(1/m、右が正)
  // (at() は地図の折れ線のまま。建物・タイル・店などの場所決めはそちらを使い、乗り手・車・人の動きはこちらを使う)
  // off: 中心から左へ何mの所を走るか(角の半径を選ぶのに使う)
  const SM_R = [6, 9, 12, 16];
  function atS(along, off = 0) {
    if (!route.sm) {
      const p = at(along);
      p.k = p.kn = p.kp = 0;
      return p;
    }
    const rc = Math.max(SM_R[0], Math.min(SM_R[SM_R.length - 1], Math.abs(off) + 5));
    let i = 0;
    while (i < SM_R.length - 2 && rc > SM_R[i + 1]) i++;
    const w = (rc - SM_R[i]) / (SM_R[i + 1] - SM_R[i]), a = route.sm[i].at(along);
    if (w <= 0) return a;
    const b = route.sm[i + 1].at(along), mix = (p, q) => p + (q - p) * w;
    const tx = mix(a.tx, b.tx), tz = mix(a.tz, b.tz), L = Math.hypot(tx, tz) || 1;
    return { x: mix(a.x, b.x), z: mix(a.z, b.z), tx: tx / L, tz: tz / L, k: mix(a.k, b.k), kn: mix(a.kn, b.kn), kp: mix(a.kp, b.kp) };
  }
  // 中心から左へ off m の所を走るときの、ずらす量。角の内側では、曲がる半径が小さくなりすぎないように(中心の半径の約30%まで)、
  // 少し外へ寄せる(近い角が続いて小さくしか丸められない所で、その場で回るような動きにしない)。
  // 寄せ始めがカクッとしないように、なめらかに頭打ちにする(x = 内側へのずれ × 曲がり具合 が 0.7 に近づくと、ゆるやかに止まる)
  function innerOff(off, k) {
    const x = -off * k;
    if (x <= 0) return off;
    return off / Math.pow(1 + (x / 0.7) ** 6, 1 / 6);
  }
  // 中心から左へ off m の線の上の位置・向き・曲がり具合(kr: 1/m、右が正)
  // 内側へ寄せる量は、前後でいちばんきつい曲がり具合で決める(kn・kp。寄せる量がゆっくり変わり、線が尖らない)
  function lane(along, off) {
    const c = atS(along, off), o = innerOff(off, off > 0 ? -c.kn : c.kp);
    return { x: c.x + c.tz * o, z: c.z - c.tx * o, tx: c.tx, tz: c.tz, k: c.k, kr: c.k / (1 + o * c.k), o };
  }
  // 実際に走る線(lane)の曲がり方を、前後の点から測る(左右どちらでも正):
  //   ka = along 1m 進むあいだに向きを何ラジアン変えるか(向きを変える速さ = 速さ × ka)
  //   kr = 線そのものの曲がり具合(1/半径)。lane の kr は寄せる量が一定のときの式なので、寄せる量が変わる所では
  //        本当の半径とずれる。測った値と式の値の、きつい方を使う(Uターンに近い角などの、本当の小さな半径)
  // ride = true のときは、前後の点も、その点での走る位置のずれ(rideAt)で置く(off は along の所の値から side を引いたもの)
  const turnOut = { ka: 0, kr: 0 };
  function laneTurn(along, off, ride) {
    let o0 = off, o1 = off;
    if (ride && typeof rideAt === "function") {
      const r = rideAt(along), r0 = rideAt(along - 0.75), r1 = rideAt(along + 0.75), base = r ? r.off : 0;
      (o0 = off + (r0 ? r0.off : 0) - base), (o1 = off + (r1 ? r1.off : 0) - base);
    }
    const a = lane(along - 0.75, o0), b = lane(along, off), c = lane(along + 0.75, o1);
    const ax = b.x - a.x, az = b.z - a.z, bx = c.x - b.x, bz = c.z - b.z;
    const la = Math.hypot(ax, az), lb = Math.hypot(bx, bz);
    const th = la > 1e-4 && lb > 1e-4 ? Math.abs(Math.atan2(ax * bz - az * bx, ax * bx + az * bz)) : 0;
    turnOut.ka = th / 0.75;
    turnOut.kr = Math.max(Math.abs(b.kr), la + lb > 0.05 ? (2 * th) / (la + lb) : Math.abs(b.kr));
    return turnOut;
  }

  // ---------- 端末への保存(IndexedDB) ----------
  let dbp = null;
  function db() {
    if (dbp) return dbp;
    dbp = new Promise((res) => {
      try {
        const rq = indexedDB.open("cycling_city", 1);
        rq.onupgradeneeded = () => rq.result.createObjectStore("tiles");
        rq.onsuccess = () => res(rq.result);
        rq.onerror = () => res(null);
      } catch (e) {
        res(null);
      }
    });
    return dbp;
  }
  async function cacheGet(key) {
    const d = await db();
    if (!d) return null;
    return new Promise((res) => {
      const rq = d.transaction("tiles").objectStore("tiles").get(key);
      rq.onsuccess = () => res(rq.result || null);
      rq.onerror = () => res(null);
    });
  }
  async function cachePut(key, val) {
    const d = await db();
    if (!d) return;
    try {
      d.transaction("tiles", "readwrite").objectStore("tiles").put(val, key);
    } catch (e) {}
  }

  // ---------- 組み立てた形の保存(建物・道) ----------
  // PLATEAU から組み立てた形(頂点の配列)は、ワーカー(plateau-worker.js)が端末(IndexedDB)に保存する。
  // 2回目からは保存を読むだけで、ダウンロード・展開・組み立てを飛ばす。版番号と上限はワーカー側(SHAPE_VER / SHAPE_MAX)。
  // 形は「どの道を走るか」で変わる(座標の原点、走る道に重なる建物の除外)ので、キーにルートの印を入れる。
  // Google のデータ(Googleの3D・ストリートビュー・写真の街)は、ここには一切入れない。
  const Saved = (() => {
    const stat = { bHit: 0, bNew: 0, rHit: 0, rNew: 0 };
    // 文字列の短い印(FNV-1a)
    const hash = (str) => {
      let h = 2166136261;
      for (let i = 0; i < str.length; i++) h = Math.imul(h ^ str.charCodeAt(i), 16777619);
      return (h >>> 0).toString(36);
    };
    let sigR = null, sigP = null;
    // 座標の原点だけの印(道の形はこれだけで決まる)
    const proj = () => sigP || (sigP = hash([route.lat0, route.lon0, route.kx, route.kz].join(",")));
    // ルート全体の印(建物は、走る道に重なるものを外すので)
    const routeSig = () => sigR || (sigR = hash(proj() + ":" + route.xy.map((p) => p[0].toFixed(2) + "," + p[1].toFixed(2)).join(";")));
    function open() {
      return new Promise((res) => {
        try {
          const rq = indexedDB.open("cycling_city_shapes", 1);
          rq.onupgradeneeded = () => (rq.result.createObjectStore("data"), rq.result.createObjectStore("meta"));
          rq.onsuccess = () => res(rq.result);
          rq.onerror = rq.onblocked = () => res(null);
        } catch (e) {
          res(null);
        }
      });
    }
    // 保存してある形の合計(バイト)。わからなければ null
    async function size() {
      const d = await open();
      if (!d) return null;
      return new Promise((res) => {
        try {
          const rq = d.transaction("meta").objectStore("meta").getAll();
          rq.onsuccess = () => (d.close(), res(rq.result.reduce((a, m) => a + ((m && m.size) || 0), 0)));
          rq.onerror = () => (d.close(), res(null));
        } catch (e) {
          res(null);
        }
      });
    }
    // 保存を消す: 組み立てた形と、ダウンロードした元データ(PLATEAU・国土地理院・地図タイル)
    async function clear() {
      const d = await open();
      if (d)
        await new Promise((res) => {
          try {
            const tx = d.transaction(["data", "meta"], "readwrite");
            tx.objectStore("data").clear();
            tx.objectStore("meta").clear();
            tx.oncomplete = tx.onerror = tx.onabort = () => res();
          } catch (e) {
            res();
          }
        }).then(() => d.close());
      try {
        for (const n of ["city-plateau-v1", "city-roads-v1", "city-img-v1"]) await caches.delete(n);
      } catch (e) {}
      try {
        const t = await db();
        if (t) t.transaction("tiles", "readwrite").objectStore("tiles").clear();
      } catch (e) {}
    }
    return { stat, hash, proj, routeSig, size, clear };
  })();

  // ---------- 街のデータ(OpenFreeMap の地図タイル。鍵なし・1枚 約2km四方) ----------
  const ROAD_W = { motorway: 16, trunk: 16, primary: 14, secondary: 11, tertiary: 9, unclassified: 6.5, residential: 6, living_street: 5, service: 4, pedestrian: 5, cycleway: 2.5, footway: 2.2, path: 2, steps: 2, track: 3 };
  const CLASS = { motorway: "motorway", trunk: "trunk", primary: "primary", secondary: "secondary", tertiary: "tertiary", minor: "residential", service: "service", track: "track", path: "footway", busway: "service" };
  const WANT = new Set(["building", "transportation", "transportation_name", "place", "poi", "water", "waterway", "park", "landuse", "landcover"]);
  const AREA = { university: "campus", college: "campus", school: "campus", hospital: "hospital", cemetery: "park", stadium: "park", pitch: "park", playground: "park", railway: "rail", track: "ground" };
  const Z = 14, NT = 2 ** Z;
  const tileX = (lon) => Math.floor(((lon + 180) / 360) * NT);
  const tileY = (lat) => Math.floor(((1 - Math.asinh(Math.tan((lat * Math.PI) / 180)) / Math.PI) / 2) * NT);
  const tileLon = (x) => (x / NT) * 360 - 180;
  const tileLat = (y) => (Math.atan(Math.sinh(Math.PI * (1 - (2 * y) / NT))) * 180) / Math.PI;

  // 地図タイル(Mapbox Vector Tile)を読む。必要な層(building / transportation)だけ取り出す
  async function readTile(buf, x, y) {
    const u8 = new Uint8Array(buf), dv = new DataView(buf);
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
    // 1つのメッセージの中身を、項目ごとに fn(番号, 種類, 始まり, 終わり or 値) で渡す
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
    const dec = new TextDecoder(), str = (a, b) => dec.decode(u8.subarray(a, b));
    const out = { b: [], r: [], n: [], pl: [], poi: [], a: [], w: [], pk: [] }; // w: 川・水路の線 pk: 駐車場の点
    const layers = [], rest = slicer(4, 40);
    let n = 0;
    // 層の場所だけ先に集めて、1つずつ読む
    const at0 = [];
    each(u8.length, (f, w, a, b) => f === 3 && w === 2 && at0.push([a, b]));
    for (const [a, b] of at0) {
      if (rest.due()) await rest();
      pos = a;
      let name = "", extent = 4096;
      const keys = [], vals = [], feats = [];
      each(b, (f2, w2, a2, b2) => {
        if (f2 === 1) name = str(a2, b2);
        else if (f2 === 2) feats.push([a2, b2]);
        else if (f2 === 3) keys.push(str(a2, b2));
        else if (f2 === 4) {
          const sv = pos;
          pos = a2;
          let v = null;
          each(b2, (f3, w3, a3, b3) => {
            if (f3 === 1) v = str(a3, b3);
            else if (f3 === 2) v = dv.getFloat32(a3, true);
            else if (f3 === 3) v = dv.getFloat64(a3, true);
            else if (f3 === 6) v = a3 & 1 ? -(a3 + 1) / 2 : a3 / 2;
            else if (f3 === 7) v = !!a3;
            else v = a3;
          });
          vals.push(v);
          pos = sv;
        } else if (f2 === 5) extent = a2;
      });
      if (WANT.has(name)) layers.push({ name, extent, keys, vals, feats });
    }
    // 図形は1区画に1万個ほどあるので、何コマかに分けて読む
    for (const { name, extent, keys, vals, feats } of layers) {
        const toLL = (px, py) => [+tileLat(y + py / extent).toFixed(6), +tileLon(x + px / extent).toFixed(6)];
        for (const [fa, fb] of feats) {
          if (rest.due()) await rest();
          pos = fa;
          let type = 0, tags = null, geom = null;
          each(fb, (f3, w3, a3, b3) => {
            if (f3 === 3) type = a3;
            else if (f3 === 2) tags = [a3, b3];
            else if (f3 === 4) geom = [a3, b3];
          });
          if (!geom) continue;
          const pr = {};
          if (tags) {
            pos = tags[0];
            while (pos < tags[1]) {
              const k = keys[varint()], v = vals[varint()];
              pr[k] = v;
            }
          }
          // 図形(MoveTo / LineTo / ClosePath)
          pos = geom[0];
          const rings = [];
          let cx = 0, cy = 0, cur = null;
          while (pos < geom[1]) {
            const cmd = varint(), id = cmd & 7, cnt = cmd >>> 3;
            if (id === 7) continue;
            for (let i = 0; i < cnt; i++) {
              const dx = varint(), dy = varint();
              cx += dx & 1 ? -(dx + 1) / 2 : dx / 2;
              cy += dy & 1 ? -(dy + 1) / 2 : dy / 2;
              if (id === 1) rings.push((cur = []));
              cur.push(cx, cy);
            }
          }
          if (name === "building" && type === 3) {
            const h = +pr.render_height || 0;
            for (const rg of rings) {
              if (rg.length < 6) continue;
              let area = 0;
              for (let i = 0; i < rg.length; i += 2) {
                const j = (i + 2) % rg.length;
                area += rg[i] * rg[j + 1] - rg[j] * rg[i + 1];
              }
              if (area <= 0) continue; // 穴(中庭)は省く
              const pts = [];
              for (let i = 0; i < rg.length; i += 2) pts.push(...toLL(rg[i], rg[i + 1]));
              out.b.push([-(++n) - x * 131 - y * 7919 * 4096, Math.min(250, h), pts]);
            }
          } else if (name === "transportation_name" && type === 2 && pr.name && CLASS[pr.class] && pr.class !== "path" && pr.class !== "service" && !/[;;]/.test(pr.name)) {
            // 道の名前(いま走っている道を表示するため)
            for (const rg of rings) {
              const pts = [];
              for (let i = 0; i < rg.length; i += 2) pts.push(...toLL(rg[i], rg[i + 1]));
              out.n.push([String(pr.name), pts]);
            }
          } else if (name === "place" && type === 1 && pr.name && rings[0]) {
            out.pl.push([String(pr.name), String(pr.class || ""), ...toLL(rings[0][0], rings[0][1]), +pr.rank || 99]);
          } else if (name === "poi" && type === 1 && pr.class === "parking" && pr.subclass === "parking" && rings[0] && !pr.name) {
            out.pk.push(toLL(rings[0][0], rings[0][1]));
          } else if (name === "waterway" && type === 2 && pr.brunnel !== "tunnel" && !pr.intermittent && /^(river|canal|stream|drain|ditch)$/.test(pr.class)) {
            for (const rg of rings) {
              if (rg.length < 4) continue;
              const pts = [];
              for (let i = 0; i < rg.length; i += 2) pts.push(...toLL(rg[i], rg[i + 1]));
              out.w.push([String(pr.class), pts, pr.brunnel === "bridge" ? 1 : 0]);
            }
          } else if (name === "poi" && type === 1 && pr.name && rings[0]) {
            if (pr.class === "parking" && pr.subclass === "parking") out.pk.push(toLL(rings[0][0], rings[0][1]));
            out.poi.push([String(pr.name), String(pr.class || ""), String(pr.subclass || ""), ...toLL(rings[0][0], rings[0][1]), +pr.rank || 99]);
          } else if ((name === "water" || name === "park" || name === "landuse" || name === "landcover") && type === 3) {
            const kind = name === "water" ? "water" : name === "park" ? "park" : name === "landcover" ? (pr.class === "grass" || pr.class === "wood" ? "park" : pr.class === "sand" ? "ground" : "") : AREA[pr.class] || "";
            if (!kind) continue;
            // 細かい種類(地面の形を作るため): 層の頭文字 + 種類 + 小分類
            const cls = { water: "w", park: "p", landuse: "lu", landcover: "lc" }[name] + ":" + pr.class + "/" + (pr.subclass || "");
            for (const rg of rings) {
              if (rg.length < 6) continue;
              let area = 0;
              for (let i = 0; i < rg.length; i += 2) {
                const j = (i + 2) % rg.length;
                area += rg[i] * rg[j + 1] - rg[j] * rg[i + 1];
              }
              if (area <= 0) continue;
              const pts = [];
              for (let i = 0; i < rg.length; i += 2) pts.push(...toLL(rg[i], rg[i + 1]));
              out.a.push([kind, pts, cls]);
            }
          } else if (name === "transportation" && type === 2 && (pr.class === "rail" || pr.class === "transit")) {
            if (pr.brunnel === "tunnel") continue;
            // 高さの段: 橋の印があるものだけ高架(印のない layer は、土手や踏切のある地上の線にも付いている)
            const lv = pr.brunnel === "bridge" ? Math.max(1, +pr.layer || 1) : 0;
            for (const rg of rings) {
              if (rg.length < 4) continue;
              const pts = [];
              for (let i = 0; i < rg.length; i += 2) pts.push(...toLL(rg[i], rg[i + 1]));
              out.r.push([-(++n), "rail", pts, 0, lv, 0, String(pr.subclass || pr.class)]);
            }
          } else if (name === "transportation" && type === 2) {
            const kind = pr.class === "path" && pr.subclass === "cycleway" ? "cycleway" : CLASS[pr.class];
            if (!kind) continue;
            for (const rg of rings) {
              if (rg.length < 4) continue;
              const pts = [];
              for (let i = 0; i < rg.length; i += 2) pts.push(...toLL(rg[i], rg[i + 1]));
              // [4] 高さの段(橋=正・トンネル=負。屋内の通路は数えない) [5] 1=一方通行 2=出入口の道(ランプ) 4=掘割(屋根のない、掘り下げた道)
              // トンネルは、段が負と書いてあるものだけ(書いていないものは、建物の下の通り抜けや屋根つきの道が多い)
              // 橋でもトンネルでもないのに段が負の道は、掘割(交差点の下をくぐるアンダーパスの坂など)
              const cut = !pr.brunnel && !pr.indoor && +pr.layer < 0;
              const lv = pr.indoor ? 0 : pr.brunnel === "bridge" ? Math.max(1, +pr.layer || 1) : pr.brunnel === "tunnel" ? Math.min(0, +pr.layer || 0) : cut ? +pr.layer : 0;
              out.r.push([-(++n), kind, pts, pr.brunnel === "tunnel" ? 1 : 0, lv, (pr.oneway ? 1 : 0) | (pr.ramp ? 2 : 0) | (cut ? 4 : 0)]);
            }
          }
        }
    }
    rest.end();
    return out;
  }
  let tmpl = null;
  async function tileUrl(x, y) {
    if (!tmpl) {
      try {
        const c = JSON.parse(localStorage.getItem("city_tiles") || "null");
        if (c && Date.now() - c.t < 3 * 86400000) tmpl = c.u;
      } catch (e) {}
    }
    if (!tmpl) {
      const res = await fetch("https://tiles.openfreemap.org/planet");
      if (!res.ok) throw new Error(res.status);
      tmpl = (await res.json()).tiles[0];
      try {
        localStorage.setItem("city_tiles", JSON.stringify({ t: Date.now(), u: tmpl }));
      } catch (e) {}
    }
    return tmpl.replace("{z}", Z).replace("{x}", x).replace("{y}", y);
  }
  async function fetchTile(ix, iy) {
    const key = `v8:${Z}:${ix}:${iy}`;
    const hit = await cacheGet(key);
    if (hit) return hit;
    try {
      const ctl = new AbortController();
      const to = setTimeout(() => ctl.abort(), 25000);
      let res = await fetch(await tileUrl(ix, iy), { signal: ctl.signal });
      if (res.status === 404 || res.status === 410) {
        // 地図の版が新しくなった: 置き場所を取り直す
        tmpl = null;
        localStorage.removeItem("city_tiles");
        res = await fetch(await tileUrl(ix, iy), { signal: ctl.signal });
      }
      clearTimeout(to);
      if (!res.ok) throw new Error(res.status);
      const data = await readTile(await res.arrayBuffer(), ix, iy);
      cachePut(key, data);
      lastErr = "";
      return data;
    } catch (e) {
      lastErr = e && e.name === "AbortError" ? "時間切れ" : String((e && e.message) || e).slice(0, 40);
      throw e;
    }
  }

  // ---------- 見た目の材料 ----------
  function hash(n) {
    let x = (n ^ 0x9e3779b9) >>> 0;
    x = Math.imul(x ^ (x >>> 16), 0x85ebca6b);
    x = Math.imul(x ^ (x >>> 13), 0xc2b2ae35);
    return ((x ^ (x >>> 16)) >>> 0) / 4294967296;
  }
  // ---------- 看板の絵 ----------
  // 地図に店の情報がない建物(商業ビル・オフィスの1階)に付ける看板。1枚にまとめ、建物・階・店ごとに違うものを選んで貼る(貼るのは部品の材質 kitMat)。
  // 前は、文字のない色の板と白い帯だけで、おもちゃのように見えていた。
  // 実在の店の名前は書かない。店の種類を表す言葉だけ(地図にある実在の店は、Shops がその名前で看板を出す)。
  // 上半分: 横長の看板(4列×9段、1つ 1024×112)。下半分: そで看板の板(16列×4段、1つ 256×256)。番号は左上から(plateau-worker.js の BAND・PLATE が選ぶ)
  let signTex = null;
  function signSheet() {
    if (signTex) return signTex;
    const THREE = T(), K = typeof innerWidth === "number" && innerWidth < 900 ? 0.5 : 1;
    const cv = document.createElement("canvas");
    cv.width = 4096 * K;
    cv.height = 2048 * K;
    const c = cv.getContext("2d");
    c.scale(K, K);
    c.textBaseline = "middle";
    const GO = "'Hiragino Sans','Hiragino Kaku Gothic ProN','Noto Sans JP','Noto Sans CJK JP','Yu Gothic',sans-serif", MI = "'Hiragino Mincho ProN','Yu Mincho','Noto Serif JP','Noto Serif CJK JP',serif";
    // 幅 w に収まる大きさで書く。書いた幅を返す(col が無ければ、測るだけ)
    const text = (t, x, y, w, px, col, f = GO, wt = 900, al = "center") => {
      c.textAlign = al;
      c.font = `${wt} ${px}px ${f}`;
      const m = c.measureText(t).width;
      if (m > w) c.font = `${wt} ${Math.floor((px * w) / m)}px ${f}`;
      if (col) (c.fillStyle = col), c.fillText(t, x, y);
      return Math.min(m, w);
    };
    // 横長の看板: [大きい字, 小さい字, 地の色, 字の色, 形(0=字だけ 1=左に色の枠 2=両はしに色の帯 3=右に色の枠), 差し色, 明朝, 枠の中の字]
    const BANDS = [
      ["居酒屋", "炭火焼・地酒", "#3b2418", "#f3e3bd", 0, "", 1], ["炭火焼鳥", "やきとり", "#17181a", "#ffffff", 1, "#c2281e", 1, "串"], ["ラーメン", "中華そば・つけ麺", "#c02318", "#fff3cf", 2, "#1b1b1b"], ["中華料理", "餃子・定食", "#f0bf2a", "#b3180f", 2, "#b3180f"],
      ["喫茶 COFFEE", "モーニング・軽食", "#4a2f20", "#f1e2c6", 0, "", 1], ["BAKERY", "焼きたてパン", "#f1e6d2", "#6b4326", 1, "#a9683a", 0, "パン"], ["FITNESS GYM", "24時間", "#23262b", "#f4d022", 3, "#f4d022"], ["ドラッグ くすり", "化粧品・日用品", "#d42a1e", "#ffffff", 2, "#ffffff"],
      ["歯科クリニック", "予約制・土日診療", "#fbfcfd", "#1b66b1", 1, "#1b66b1", 0, "歯"], ["個別指導 学習塾", "小・中・高", "#f7d21c", "#123f8c", 3, "#d3261a"], ["カラオケ", "KARAOKE", "#7b1f86", "#ffe14a", 2, "#e23a8c"], ["HAIR SALON", "美容室", "#e9e6e0", "#26282b", 0, ""],
      ["整体・マッサージ", "もみほぐし", "#1f7f46", "#ffffff", 1, "#f2d23a", 0, "整"], ["英会話", "ENGLISH SCHOOL", "#1a4fa3", "#ffffff", 3, "#e23327"], ["不動産", "賃貸・売買・管理", "#fbfbf8", "#12793f", 1, "#12793f", 0, "住"], ["鍼灸整骨院", "各種保険取扱", "#f6faf7", "#0d7a72", 1, "#0d7a72", 0, "＋"],
      ["内科・小児科", "クリニック", "#e4f2ec", "#1d5b4a", 1, "#3f9f7e", 0, "医"], ["司法書士・行政書士", "事務所", "#f7f7f4", "#1c2b52", 0, "", 1], ["焼肉", "ホルモン・冷麺", "#1a1413", "#ff8a2a", 2, "#b3201a", 1], ["寿司", "旬の魚・海鮮丼", "#f6f1e4", "#17335e", 1, "#17335e", 1, "鮨"],
      ["そば・うどん", "手打ち", "#1f3354", "#f7f3e6", 0, "", 1], ["お好み焼", "鉄板焼", "#8f2116", "#ffe9b0", 2, "#e3a51d"], ["クリーニング", "Yシャツ・布団", "#2f8fd0", "#ffffff", 3, "#ffffff"], ["花 FLOWER SHOP", "ギフト・配達", "#f8eef1", "#b23a68", 1, "#4f8a4c", 0, "花"],
      ["メガネ・補聴器", "視力測定", "#fdfdfb", "#c9211c", 3, "#c9211c"], ["買取", "ブランド・貴金属", "#f4cf1f", "#1a1a1a", 1, "#c4161c", 0, "質"], ["NAIL SALON", "ネイル・まつげ", "#f3dfdb", "#7a4a48", 0, ""], ["音楽教室", "ピアノ・ギター", "#fbfaf7", "#5a2d86", 1, "#5a2d86", 0, "♪"],
      ["ダンススタジオ", "バレエ・ヒップホップ", "#2b2440", "#f5e9ff", 3, "#e0529c"], ["皮膚科・形成外科", "クリニック", "#fdf7f8", "#b8446a", 1, "#d9799a", 0, "＋"], ["税理士事務所", "相続・会社設立", "#22355c", "#ffffff", 0, "", 1], ["保険相談", "無料", "#f08a1c", "#ffffff", 3, "#ffffff"],
      ["スマホ修理", "即日対応", "#fafbfc", "#1b6fd0", 3, "#f07a1a"], ["お弁当・お惣菜", "手作り", "#2f7d3a", "#fff2a8", 2, "#f0b92a"], ["書道・そろばん教室", "生徒募集中", "#f3ead6", "#2a211a", 0, "", 1], ["まんが・ネット", "個室・シャワー", "#1c49a0", "#ffe233", 2, "#ffe233"],
    ];
    BANDS.forEach(([m, sub, bg, fg, k, ac, mi, mark], i) => {
      const x = (i % 4) * 1024, y = Math.floor(i / 4) * 112, W = 1024, H = 112, F = mi ? MI : GO, cy = y + 59;
      c.save();
      c.beginPath();
      c.rect(x, y, W, H);
      c.clip();
      c.fillStyle = bg;
      c.fillRect(x, y, W, H);
      let x0 = x + 30, x1 = x + W - 30;
      c.fillStyle = ac || bg;
      if (k === 1) c.fillRect(x, y, 142, H), text(mark, x + 71, cy, 112, 72, bg, F), (x0 = x + 160);
      if (k === 2) c.fillRect(x, y, 44, H), c.fillRect(x + W - 44, y, 44, H), (x0 = x + 60), (x1 = x + W - 60);
      if (k === 3) c.fillRect(x + W - 270, y, 270, H), text(sub, x + W - 135, cy, 236, 46, ac === "#ffffff" || ac === "#f4d022" || ac === "#ffe233" ? bg : "#ffffff", GO, 800), (x1 = x + W - 285);
      if (k === 3) text(m, (x0 + x1) / 2, cy, x1 - x0 - 20, 82, fg, F);
      else {
        // 大きい字と小さい字を、まとめて真ん中に
        const w1 = text(m, 0, 0, (x1 - x0) * 0.66, 82, null, F), w2 = text(sub, 0, 0, (x1 - x0) * 0.3, 38, null, GO, 700), a = (x0 + x1 - w1 - w2 - 34) / 2;
        text(m, a, cy, (x1 - x0) * 0.66, 82, fg, F, 900, "left");
        text(sub, a + w1 + 34, cy + 14, (x1 - x0) * 0.3, 38, fg, GO, 700, "left");
      }
      // 板の継ぎ目と、うすい汚れ(上のふちの下と、下のほう)
      c.fillStyle = "rgba(0,0,0,0.13)";
      for (const q of [341, 683]) c.fillRect(x + q, y, 2, H);
      const g = c.createLinearGradient(0, y, 0, y + H);
      g.addColorStop(0, "rgba(255,255,255,0.10)");
      g.addColorStop(0.5, "rgba(255,255,255,0)");
      g.addColorStop(1, "rgba(40,34,26,0.14)");
      c.fillStyle = g;
      c.fillRect(x, y, W, H);
      c.restore();
    });
    // そで看板の板: 言葉と、色の組(地の色・字の色・下の帯の色)
    const WORDS = "歯科 内科 皮膚科 眼科 耳鼻科 整形外科 小児科 心療内科 整体 鍼灸 接骨院 もみほぐし 美容室 ネイル まつげ エステ 脱毛 ヨガ ダンス ピアノ 学習塾 英会話 書道 そろばん 囲碁 麻雀 カラオケ 居酒屋 焼鳥 焼肉 寿司 そば うどん ラーメン 中華 カレー 喫茶 BAR スナック ワイン 不動産 税理士 司法書士 行政書士 保険 旅行 写真 質 買取 古着 古本 時計 メガネ 薬局 花 弁当 パン ジム 貸会議室 占い ペット 印刷 求人 テナント募集".split(" ");
    const TONE = [["#fcfcfa", "#1b5fae", "#1b5fae"], ["#fcfcfa", "#c4231b", "#c4231b"], ["#fcfcfa", "#1f7a45", "#1f7a45"], ["#fcfcfa", "#22262c", ""], ["#1b4f9c", "#ffffff", ""], ["#c4231b", "#ffffff", "#ffd23a"], ["#1d6b3c", "#ffffff", ""], ["#f3c81f", "#20201e", "#c4231b"], ["#1c1d20", "#f4e6bf", "#a8322a"], ["#f2e6d0", "#5a3520", "#8a5a34"], ["#5d2a80", "#ffffff", "#f0c24a"], ["#e8f0f4", "#24506e", "#2f8fb8"]];
    WORDS.forEach((m, i) => {
      const x = (i % 16) * 256, y = 1024 + Math.floor(i / 16) * 256, last = i === WORDS.length - 1;
      const [bg, fg, ac] = last ? TONE[1] : TONE[Math.floor(hash(i * 13 + 5) * TONE.length)], F = /居酒屋|焼鳥|寿司|そば|うどん|書道|囲碁|書士|税理士/.test(m) && hash(i * 7) < 0.7 ? MI : GO;
      c.save();
      c.beginPath();
      c.rect(x, y, 256, 256);
      c.clip();
      c.fillStyle = bg;
      c.fillRect(x, y, 256, 256);
      const n = m.length, h = ac ? 204 : 256;
      if (ac) (c.fillStyle = ac), c.fillRect(x, y + 204, 256, 52);
      if (ac) text(["2F", "3F", "4F", "5F", "6F", "予約制", "営業中", "年中無休"][Math.floor(hash(i * 31 + 2) * 8)], x + 128, y + 232, 200, 34, parseInt(bg.slice(1, 3), 16) > 200 && ac !== "#ffd23a" ? bg : fg, GO, 800);
      if (last || (n >= 4 && n <= 5 && hash(i * 3 + 1) < 0.6)) {
        const a = last ? 4 : Math.ceil(n / 2);
        text(m.slice(0, a), x + 128, y + h * 0.29, 216, 84, fg, F);
        text(m.slice(a), x + 128, y + h * 0.73, 216, 84, fg, F);
      } else text(m, x + 128, y + h * 0.52, 220, n === 1 ? 150 : 106, fg, F);
      c.strokeStyle = "rgba(0,0,0,0.28)";
      c.lineWidth = 6;
      c.strokeRect(x + 3, y + 3, 250, 250);
      const g = c.createLinearGradient(0, y, 0, y + 256);
      g.addColorStop(0, "rgba(255,255,255,0.08)");
      g.addColorStop(1, "rgba(40,34,26,0.12)");
      c.fillStyle = g;
      c.fillRect(x, y, 256, 256);
      c.restore();
    });
    signTex = new THREE.CanvasTexture(cv);
    signTex.encoding = THREE.sRGBEncoding;
    signTex.anisotropy = 8;
    return signTex;
  }
  // ---------- 店の正面と、ガラスの奥に見える店の中 ----------
  // 商業ビル・オフィスの1階の店。前は、しまの庇や提灯まで平らな色の四角で描いた絵を、壁に貼っていた。
  // 今は、店ごとに正面の板(部品 KIT.FRONT)を付け、ガラスの所には、奥の店の中を 見る向きに合わせて描く(部品の材質 kitMat)。
  // 12種類(番号は plateau-worker.js の SHOP と同じ): 0 居酒屋 1 喫茶・パン 2 薬・日用品 3 美容室 4 食事処 5 ジム 6 不動産・塾 7 花屋 8 受付のある店 9 シャッター(休み) 10 オフィスの玄関 11 医院
  // 絵は 4096×3072 の1枚。右半分が正面(2列×6段、1つ 1024×512 = 5.6×2.5m。ガラスは透明)、
  // 左半分が店の中(12段、1段 256px): 奥の壁(640px = 5.6×2.6m)・横の壁(384px = 奥行き4.5m)・手前の家具と人(1024px = 5.6×1.75m。まわりは透明)
  let shopTex = null;
  function shopSheet() {
    if (shopTex) return shopTex;
    const THREE = T(), K = typeof innerWidth === "number" && innerWidth < 900 ? 0.5 : 1;
    const cv = document.createElement("canvas");
    cv.width = 4096 * K;
    cv.height = 3072 * K;
    const c = cv.getContext("2d");
    c.scale(K, K);
    c.textAlign = "center";
    c.textBaseline = "middle";
    const GO = "'Hiragino Sans','Hiragino Kaku Gothic ProN','Noto Sans JP','Noto Sans CJK JP','Yu Gothic',sans-serif", MI = "'Hiragino Mincho ProN','Yu Mincho','Noto Serif JP','Noto Serif CJK JP',serif";
    let X0 = 0, Y1 = 0, SX = 1, SY = 1, sd = 1;
    const rnd = () => hash(sd++ * 7 + 3), any = (l) => l[Math.floor(rnd() * l.length)];
    // 絵の中の枠 (x, y, w, h) px を、横 W m × 高さ H m として描く。下の道具の x・y は m で、y は床から
    const area = (x, y, w, h, W, H, fn) => {
      c.save();
      c.beginPath();
      c.rect(x, y, w, h);
      c.clip();
      (X0 = x), (Y1 = y + h), (SX = w / W), (SY = h / H);
      fn(W, H);
      c.restore();
    };
    const R = (x, y, w, h, col) => ((c.fillStyle = col), c.fillRect(X0 + x * SX, Y1 - (y + h) * SY, w * SX, h * SY));
    const V = (x, y, w, h, top, bot) => {
      const g = c.createLinearGradient(0, Y1 - (y + h) * SY, 0, Y1 - y * SY);
      g.addColorStop(0, top);
      g.addColorStop(1, bot);
      R(x, y, w, h, g);
    };
    const E = (x, y, rx, ry, col) => ((c.fillStyle = col), c.beginPath(), c.ellipse(X0 + x * SX, Y1 - y * SY, rx * SX, ry * SY, 0, 0, 7), c.fill());
    // 文字: 高さ h m、幅は w m まで
    const X = (t, x, y, h, col, w = 9, f = GO, wt = 800) => {
      c.save();
      c.translate(X0 + x * SX, Y1 - y * SY);
      c.scale(SX / SY, 1);
      let px = h * SY;
      c.font = `${wt} ${px}px ${f}`;
      const m = c.measureText(t).width / SY;
      if (m > w) c.font = `${wt} ${(px * w) / m}px ${f}`;
      c.fillStyle = col;
      c.fillText(t, 0, 0);
      c.restore();
    };
    const lines = (x, y, w, h, n, col, vert, th = 0.008) => {
      for (let i = 1; i < n; i++) vert ? R(x + (w * i) / n - th / 2, y, th, h, col) : R(x, y + (h * i) / n - th / 2, w, th, col);
    };
    const wood = (x, y, w, h, col, step = 0.14, vert = true) => {
      R(x, y, w, h, col);
      const L = vert ? w : h;
      for (let q = 0; q < L; q += step) {
        const a = rnd(), s = Math.min(step, L - q);
        const k = a < 0.5 ? `rgba(0,0,0,${a * 0.2})` : `rgba(255,226,180,${(a - 0.5) * 0.18})`;
        vert ? R(x + q, y, s, h, k) : R(x, y + q, w, s, k);
        vert ? R(x + q, y, 0.009, h, "rgba(0,0,0,0.4)") : R(x, y + q, w, 0.009, "rgba(0,0,0,0.4)");
      }
    };
    // ガラス(透明)。上に、奥まっている分の影
    const pane = (x, y, w, h) => {
      R(x - 0.018, y - 0.018, w + 0.036, h + 0.036, "#15171a");
      c.clearRect(X0 + x * SX, Y1 - (y + h) * SY, w * SX, h * SY);
      V(x, y + h - Math.min(0.4, h), w, Math.min(0.4, h), "rgba(0,0,0,0.5)", "rgba(0,0,0,0)");
      R(x, y, 0.03, h, "rgba(0,0,0,0.22)");
    };
    const handle = (x, y = 0.95, h = 0.36) => (R(x - 0.014, y - 0.01, 0.036, h + 0.02, "rgba(0,0,0,0.35)"), R(x - 0.012, y, 0.024, h, "#d5d8da"));
    // 紙: ふち・影つき
    const paper = (x, y, w, h, col = "#fbfaf5") => (R(x + 0.008, y - 0.01, w, h, "rgba(0,0,0,0.3)"), R(x, y, w, h, col));
    const text = (x, y, w, h, n, col = "#3a3d42") => {
      for (let i = 0; i < n; i++) R(x, y + h - ((i + 0.7) * h) / n, w * (0.55 + rnd() * 0.45), (h / n) * 0.42, col);
    };
    const PACK = ["#d8463a", "#2f6fc4", "#e9b52c", "#3f9f5e", "#f1efe8", "#e2762c", "#7a4aa6", "#d5608f", "#2fa3a8", "#f6e7b2", "#3a3d44", "#b9d3e6"];
    // 棚の商品: 段 n、箱や袋の並び
    const goods = (x, y, w, h, n, wd = 0.11) => {
      for (let i = 0; i < n; i++) {
        const y0 = y + (h * i) / n, sh = h / n;
        R(x, y0, w, sh, "rgba(20,20,24,0.55)");
        for (let q = x + 0.01; q < x + w - wd * 0.6; ) {
          const col = any(PACK), k = 1 + Math.floor(rnd() * 4), hh = sh * (0.5 + rnd() * 0.3), ww = wd * (0.7 + rnd() * 0.6);
          for (let j = 0; j < k && q + ww < x + w; j++, q += ww + 0.006) R(q, y0 + 0.02, ww, hh, col), R(q + ww * 0.15, y0 + 0.02 + hh * 0.45, ww * 0.7, hh * 0.22, "rgba(255,255,255,0.65)");
          q += 0.012;
        }
        R(x, y0, w, 0.022, "#e8e8e4");
        R(x, y0 - 0.004, w, 0.012, "#c23a30");
      }
    };
    const bottles = (x, y, w) => {
      for (let q = x; q < x + w - 0.06; q += 0.09) {
        const col = any(["#1f3a2a", "#4a2c1a", "#17202c", "#2f5a3c", "#6a4420", "#e6e4da"]), h = 0.27 + rnd() * 0.05;
        R(q, y, 0.066, h * 0.66, col);
        R(q + 0.02, y + h * 0.6, 0.026, h * 0.4, col);
        R(q + 0.004, y + 0.04, 0.058, h * 0.32, any(["#f2ecd8", "#d7b45a", "#c9402f", "#ffffff"]));
      }
    };
    // 人: 足もと (x, y)、背の高さ h。sit = 椅子に座る(足は台のうしろ)。back = 後ろ姿
    const person = (x, y, h, top, pants = "#2b2f38", o = {}) => {
      const u = h / 8, hy = y + h - u * 0.62, skin = o.skin || "#e3b491", hair = o.hair || any(["#1d1a19", "#2c211b", "#3a2a20", "#5b4030"]);
      if (!o.sit) {
        R(x - u * 0.62, y, u * 0.52, u * 4, pants);
        R(x + u * 0.1, y, u * 0.52, u * 4, pants);
        R(x - u * 0.68, y, u * 0.62, u * 0.28, "#1a1a1c");
        R(x + u * 0.06, y, u * 0.62, u * 0.28, "#1a1a1c");
      }
      const sy = y + h - u * 1.55;
      R(x - u * 0.26, sy - u * 0.1, u * 0.52, u * 0.6, skin);
      // 肩から腰
      c.fillStyle = top;
      c.beginPath();
      const P = (a, b) => [X0 + (x + a * u) * SX, Y1 - (sy + b * u) * SY];
      c.moveTo(...P(-0.3, 0.05));
      c.quadraticCurveTo(...P(-1.0, 0), ...P(-1.08, -0.7));
      c.lineTo(...P(-1.18, -2.7));
      c.lineTo(...P(-0.82, -2.75));
      c.lineTo(...P(-0.72, -1.1));
      c.lineTo(...P(-0.74, -3.0));
      c.lineTo(...P(0.74, -3.0));
      c.lineTo(...P(0.72, -1.1));
      c.lineTo(...P(0.82, -2.75));
      c.lineTo(...P(1.18, -2.7));
      c.lineTo(...P(1.08, -0.7));
      c.quadraticCurveTo(...P(1.0, 0), ...P(0.3, 0.05));
      c.fill();
      E(x - u * 1.0, sy - u * 2.95, u * 0.2, u * 0.24, skin);
      E(x + u * 1.0, sy - u * 2.95, u * 0.2, u * 0.24, skin);
      if (o.apron) R(x - u * 0.6, sy - u * 3.6, u * 1.2, u * 3.0, o.apron);
      E(x, hy, u * 0.5, u * 0.62, o.back ? hair : skin);
      if (!o.back) E(x, hy + u * 0.3, u * 0.54, u * 0.42, hair), E(x, hy - u * 0.02, u * 0.4, u * 0.36, skin);
      if (o.hat) R(x - u * 0.52, hy + u * 0.3, u * 1.04, u * 0.5, o.hat);
      if (o.long) R(x - u * 0.56, hy - u * 0.9, u * 0.24, u * 1.2, hair), R(x + u * 0.32, hy - u * 0.9, u * 0.24, u * 1.2, hair);
    };
    const plant = (x, y, r, h, pot = "#e8e6e0") => {
      R(x - r * 0.45, y, r * 0.9, h * 0.32, pot);
      for (let i = 0; i < 46; i++) {
        const a = rnd() * 6.28, d = Math.sqrt(rnd());
        E(x + Math.cos(a) * r * d, y + h * 0.66 + Math.sin(a) * h * 0.34 * d, r * 0.16, h * 0.045, any(["#2f5a30", "#3f7a3c", "#5a9a4c", "#274a2a", "#6aa858"]));
      }
    };
    const stool = (x, h = 0.66, col = "#b3261e") => (R(x - 0.02, 0, 0.04, h, "#5d6064"), R(x - 0.15, 0, 0.3, 0.03, "#5d6064"), R(x - 0.17, h, 0.34, 0.07, col));
    const table = (x, w, h, col) => (R(x + 0.06, 0, 0.05, h, "#2c2a28"), R(x + w - 0.11, 0, 0.05, h, "#2c2a28"), R(x, h, w, 0.05, col));

    // ---- 店の正面(5.6m × 2.5m)。縦の枠は、plateau-worker.js の BARS と同じ場所(立体の棒が重なる) ----
    const FR = [
      () => {
        // 居酒屋: 焼いた木の壁、縦格子の窓、引き戸と紺ののれん
        wood(0, 0, 5.6, 2.5, "#50382a");
        R(0.16, 0.7, 2.74, 1.52, "#2b1e16");
        pane(0.24, 0.78, 2.58, 1.36);
        for (let q = 0.24; q < 2.82; q += 0.125) R(q, 0.78, 0.05, 1.36, "#6d4c33"), R(q, 0.78, 0.012, 1.36, "#8a6444");
        R(0.24, 1.42, 2.58, 0.045, "#5b3f2a");
        for (let r = 0; r < 6; r++) for (let q = 0; q < 14; q++) R(0.16 + q * 0.1957, r * 0.11, 0.1957, 0.11, any(["#4d4b48", "#565350", "#474542", "#5d5a56", "#524f4b"]));
        lines(0.16, 0, 2.74, 0.66, 6, "#2f2d2b");
        lines(0.16, 0, 2.74, 0.66, 14, "#2f2d2b", true);
        R(3.06, 0, 2.2, 2.34, "#2b1e16");
        for (const x of [3.12, 4.18]) {
          R(x, 0.03, 1.02, 2.2, "#86603f");
          pane(x + 0.09, 0.62, 0.84, 1.5);
          for (const y of [1.0, 1.38, 1.76]) R(x + 0.09, y, 0.84, 0.025, "#86603f");
          R(x + 0.49, 0.62, 0.025, 1.5, "#86603f");
          R(x + 0.09, 0.12, 0.84, 0.42, "#6d4c31");
        }
        // のれん: 5枚。すそが少しゆれている
        for (let i = 0; i < 5; i++) {
          const x = 3.1 + i * 0.424, h = 0.66 + (i % 2) * 0.02;
          V(x, 2.24 - h, 0.405, h, "#22406f", "#2b4d82");
          R(x + 0.03, 2.24 - h, 0.02, h, "rgba(255,255,255,0.08)");
          R(x + 0.3, 2.24 - h, 0.05, h, "rgba(0,0,0,0.16)");
        }
        R(3.02, 2.23, 2.26, 0.05, "#b08a58");
        E(4.17, 1.92, 0.25, 0.25, "#f1ede2");
        X("酒", 4.17, 1.92, 0.34, "#22406f", 1, MI, 900);
        paper(2.93, 1.02, 0.11, 0.96, "#efe2c0");
        text(2.945, 1.06, 0.08, 0.88, 12);
        paper(5.31, 1.1, 0.22, 0.8, "#efe2c0");
        text(5.33, 1.14, 0.18, 0.72, 9, "#7a2a20");
      },
      () => {
        // 喫茶・パン: 深い緑の木の枠、大きなガラス、植木
        R(0, 0, 5.6, 2.5, "#26392f");
        for (const [x, w] of [[0.2, 1.48], [1.82, 1.58], [4.82, 0.6]]) {
          pane(x, 0.62, w, 1.7);
          R(x, 0.1, w, 0.44, "#30473b");
          R(x + 0.05, 0.15, w - 0.1, 0.34, "#2a4035");
          R(x + 0.05, 0.47, w - 0.1, 0.014, "rgba(255,255,255,0.16)");
        }
        R(3.55, 0, 1.16, 2.4, "#1f3027");
        R(3.6, 0.02, 1.06, 2.32, "#375244");
        pane(3.74, 0.58, 0.78, 1.62);
        R(3.74, 0.14, 0.78, 0.34, "#2f463a");
        handle(3.67, 1.0, 0.3);
        paper(3.94, 1.5, 0.38, 0.17, "#f4ecd8");
        X("OPEN", 4.13, 1.585, 0.12, "#5a3a20", 0.34);
        X("COFFEE & BREAD", 2.61, 2.06, 0.15, "#f3e7c6", 1.4, MI, 700);
        X("自家焙煎・焼きたて", 2.61, 1.9, 0.08, "#f3e7c6", 1.4, GO, 600);
        paper(0.28, 0.72, 0.42, 0.6, "#f2ead6");
        text(0.32, 0.76, 0.34, 0.5, 8);
        R(0.24, 0, 3.12, 0.3, "#7d5c3d");
        lines(0.24, 0, 3.12, 0.3, 3, "rgba(0,0,0,0.3)");
        for (let i = 0; i < 230; i++) E(0.28 + rnd() * 3.04, 0.27 + rnd() * rnd() * 0.42, 0.045, 0.028, any(["#2f5a30", "#3f7a3c", "#5a9a4c", "#274a2a", "#6aa858"]));
        for (let i = 0; i < 46; i++) E(0.3 + rnd() * 3.0, 0.34 + rnd() * 0.24, 0.026, 0.024, any(["#f2f0ea", "#e86a7a", "#f0c23a", "#d9508a"]));
      },
      () => {
        // 薬・日用品: 白い枠の大きなガラス、真ん中に自動ドア、売り出しの貼り紙
        R(0, 0, 5.6, 2.5, "#d6d9db");
        pane(0.08, 0.14, 1.3, 2.28);
        pane(4.22, 0.14, 1.3, 2.28);
        pane(1.5, 0.05, 1.26, 2.2);
        pane(2.84, 0.05, 1.26, 2.2);
        R(1.44, 2.27, 2.72, 0.18, "#9aa0a4");
        X("自動ドア", 2.8, 2.36, 0.09, "#1c3f7a");
        for (const x of [1.5, 2.84]) R(x, 1.1, 1.26, 0.05, "#e23a2e"), R(x, 1.03, 1.26, 0.03, "#ffffff");
        E(2.62, 1.32, 0.075, 0.075, "#1d6fd0");
        E(2.98, 1.32, 0.075, 0.075, "#1d6fd0");
        const sale = (x, y, w, h, bg, fg, a, b) => (paper(x, y, w, h, bg), X(a, x + w / 2, y + h * 0.66, h * 0.36, fg, w * 0.9, GO, 900), X(b, x + w / 2, y + h * 0.26, h * 0.2, fg, w * 0.9));
        sale(0.14, 0.22, 0.58, 0.76, "#ffe61a", "#d3201a", "特価", "今週のお買得");
        sale(0.76, 0.22, 0.56, 0.76, "#e23127", "#ffffff", "5倍", "ポイント");
        sale(0.14, 1.96, 1.18, 0.38, "#ffffff", "#1d6b3c", "化粧品・日用品", "毎日お安く");
        sale(4.28, 0.22, 1.18, 0.5, "#1d7a46", "#ffffff", "処方せん受付", "どこの病院のものでも");
        sale(4.28, 0.8, 0.56, 0.72, "#ffffff", "#d3201a", "洗剤", "298円");
        sale(4.9, 0.8, 0.56, 0.72, "#ffe61a", "#1c3f9a", "お茶", "2L 118円");
        sale(4.28, 1.96, 1.18, 0.38, "#ffe61a", "#d3201a", "お酒・お菓子", "あります");
      },
      () => {
        // 美容室: 白い枠、床までのガラス、細い文字
        R(0, 0, 5.6, 2.5, "#e9e5dd");
        V(0, 0, 5.6, 0.24, "#cfcac0", "#b9b4aa");
        pane(0.22, 0.28, 1.66, 2.0);
        pane(2.02, 0.28, 1.76, 2.0);
        R(3.9, 0, 1.08, 2.36, "#cbc5b9");
        R(3.94, 0.02, 1.0, 2.3, "#f3f0ea");
        pane(4.04, 0.14, 0.8, 2.06);
        handle(4.1, 0.9, 0.5);
        X("HAIR & MAKE", 1.05, 1.96, 0.13, "#ffffff", 1.4, GO, 300);
        X("cut  color  perm", 1.05, 1.8, 0.075, "#ffffff", 1.4, GO, 400);
        paper(5.06, 0.92, 0.42, 1.02, "#2b2a29");
        X("MENU", 5.27, 1.84, 0.075, "#f2ecdd", 0.34);
        text(5.1, 0.98, 0.34, 0.76, 9, "#cfc8b8");
        plant(3.62, 0, 0.26, 1.15);
      },
      () => {
        // 食事処: 木の壁、真ん中に引き戸と赤いのれん、窓の下に見本の棚
        wood(0, 0, 5.6, 2.5, "#8d653c");
        R(0, 0, 5.6, 0.16, "#4b4a48");
        for (const x of [0.2, 3.95]) {
          R(x - 0.06, 0.92, 1.57, 1.32, "#54371f");
          pane(x, 0.98, 1.45, 1.2);
          for (let q = x + 0.24; q < x + 1.4; q += 0.24) R(q, 0.98, 0.028, 1.2, "#7a5432");
          R(x, 1.6, 1.45, 0.028, "#7a5432");
        }
        // 見本の棚
        R(0.14, 0.2, 1.57, 0.66, "#3a2a1c");
        V(0.2, 0.25, 1.45, 0.56, "#fff4d6", "#e9d3a2");
        for (const y of [0.27, 0.53]) {
          R(0.2, y, 1.45, 0.018, "#8a6a40");
          for (let q = 0.32; q < 1.6; q += 0.235) E(q, y + 0.055, 0.1, 0.042, "#fbfaf6"), E(q, y + 0.075, 0.075, 0.034, any(["#c8602a", "#8a4a22", "#d9a441", "#5f8f3a", "#b8342a", "#e8d9a8"]));
        }
        R(3.89, 0.2, 1.57, 0.66, "#7a5432");
        lines(3.89, 0.2, 1.57, 0.66, 6, "rgba(0,0,0,0.3)", true);
        R(1.8, 0, 2.0, 2.36, "#54371f");
        for (const x of [1.86, 2.82]) {
          R(x, 0.03, 0.93, 2.22, "#a37a4a");
          pane(x + 0.08, 0.7, 0.77, 1.44);
          for (const y of [1.06, 1.42, 1.78]) R(x + 0.08, y, 0.77, 0.022, "#a37a4a");
          R(x + 0.08, 0.12, 0.77, 0.5, "#8d653c");
        }
        ["お", "食", "事", "処"].forEach((t, i) => {
          const x = 1.83 + i * 0.488;
          V(x, 1.62, 0.468, 0.64, "#a92218", "#c2301f");
          R(x + 0.36, 1.62, 0.05, 0.64, "rgba(0,0,0,0.14)");
          X(t, x + 0.234, 1.93, 0.32, "#fbf3de", 0.42, MI, 900);
        });
        R(1.76, 2.25, 2.1, 0.045, "#d8b277");
        for (let i = 0; i < 5; i++) paper(5.43, 1.0 + i * 0.22, 0.12, 0.2, i % 2 ? "#fff6d8" : "#ffffff"), text(5.44, 1.01 + i * 0.22, 0.1, 0.18, 3, "#a02a20");
      },
      () => {
        // ジム: 黒い枠、全面のガラス。下のほうは、すりガラスのシート
        R(0, 0, 5.6, 2.5, "#1d1f23");
        for (const x of [0.07, 1.45, 2.85, 4.25]) pane(x, 0.12, 1.28, 2.28);
        for (const x of [0.07, 1.45, 4.25]) V(x, 0.12, 1.28, 0.86, "#b9c4c9", "#a4b0b6");
        X("24H", 0.71, 0.66, 0.36, "#17181b", 1.1, GO, 900);
        X("OPEN", 0.71, 0.32, 0.18, "#17181b", 1.1, GO, 900);
        X("見学・入会", 2.09, 0.68, 0.18, "#17181b", 1.1, GO, 900);
        X("受付中", 2.09, 0.42, 0.22, "#b8860b", 1.1, GO, 900);
        X("筋トレ・ランニング", 4.89, 0.68, 0.13, "#17181b", 1.15, GO, 800);
        X("シャワー完備", 4.89, 0.44, 0.13, "#17181b", 1.15, GO, 800);
        handle(3.95, 0.9, 0.6);
        paper(2.95, 1.25, 0.3, 0.42, "#f4d022");
        text(2.98, 1.29, 0.24, 0.34, 5);
      },
      () => {
        // 不動産・塾: アルミの枠。ガラスに、間取りの紙がならぶ
        R(0, 0, 5.6, 2.5, "#b4b9bd");
        V(0, 0, 5.6, 0.4, "#c6cacd", "#9ca2a6");
        pane(0.1, 0.45, 1.98, 1.94);
        pane(3.44, 0.45, 2.06, 1.94);
        R(2.18, 0, 1.16, 2.4, "#8f959a");
        pane(2.24, 0.06, 1.04, 2.26);
        handle(2.34, 0.9, 0.5);
        R(2.24, 1.12, 1.04, 0.035, "#1d7a46");
        for (const [x0, n] of [[0.16, 7], [3.5, 7]])
          for (let r = 0; r < 4; r++)
            for (let i = 0; i < n; i++) {
              if (rnd() < 0.08) continue;
              const x = x0 + i * 0.275, y = 0.6 + r * 0.4, col = any(["#1d7a46", "#d3301f", "#1b5fae", "#e58a1c"]);
              paper(x, y, 0.235, 0.33);
              R(x, y + 0.27, 0.235, 0.06, col);
              c.strokeStyle = "#4a4f55";
              c.lineWidth = 2;
              c.strokeRect(X0 + (x + 0.03) * SX, Y1 - (y + 0.24) * SY, 0.12 * SX, 0.15 * SY);
              c.strokeRect(X0 + (x + 0.03) * SX, Y1 - (y + 0.17) * SY, 0.07 * SX, 0.08 * SY);
              R(x + 0.165, y + 0.12, 0.055, 0.1, "rgba(60,64,70,0.45)");
              R(x + 0.03, y + 0.03, 0.12, 0.035, "#d3301f");
            }
      },
      () => {
        // 花屋: 間口いっぱいに開いた店先。バケツの花が、段にならぶ
        R(0, 0, 5.6, 2.5, "#46594a");
        c.clearRect(X0 + 0.14 * SX, Y1 - 2.36 * SY, 5.32 * SX, 2.36 * SY);
        V(0.14, 1.9, 5.32, 0.46, "rgba(0,0,0,0.6)", "rgba(0,0,0,0)");
        for (const [x0, w] of [[0.18, 2.1], [3.5, 1.92]]) {
          R(x0, 0, w, 0.5, "#5f4932");
          R(x0, 0, w, 0.24, "#6f573c");
          for (const [y, n, dy] of [[0.5, Math.floor(w / 0.24), 0], [0.24, Math.floor(w / 0.26), 0], [0, Math.floor(w / 0.27), 0]])
            for (let i = 0; i < n; i++) {
              const x = x0 + 0.12 + (i * (w - 0.24)) / Math.max(1, n - 1), col = any([["#e23a4e", "#c4283c"], ["#f2c12e", "#e0a020"], ["#f7f5f0", "#e2ded4"], ["#e88ab0", "#d9608f"], ["#8a5ac2", "#6f42a8"], ["#f0803a", "#d96420"], ["#5f9a4a", "#7ab060"]]);
              for (let j = 0; j < 16; j++) E(x + (rnd() - 0.5) * 0.24, y + 0.27 + rnd() * 0.2, 0.03, 0.016, any(["#2f5a30", "#4a8044", "#3a6a38"]));
              for (let j = 0; j < 15; j++) E(x + (rnd() - 0.5) * 0.22, y + 0.32 + rnd() * 0.17, 0.028, 0.026, any(col));
              V(x - 0.085, y, 0.17, 0.24, "#a4abb0", "#7d858a");
              R(x - 0.085, y + 0.22, 0.17, 0.02, "#c4cacd");
              paper(x - 0.05, y + 0.07, 0.1, 0.08);
            }
        }
        paper(2.36, 0, 0.44, 0.92, "#2c2a28");
        X("花束", 2.58, 0.74, 0.14, "#f6f0e0", 0.38);
        text(2.42, 0.14, 0.32, 0.44, 5, "#d9d2c0");
      },
      () => {
        // 受付のある店(クリーニング・買取・修理・弁当): 白い枠、窓口の台、貼り紙
        R(0, 0, 5.6, 2.5, "#e3e8eb");
        V(0, 0, 5.6, 0.62, "#2f86c4", "#27709f");
        R(0, 0.62, 5.6, 0.05, "#ffffff");
        pane(0.14, 0.76, 2.24, 1.6);
        pane(3.84, 0.76, 1.62, 1.6);
        R(2.52, 0, 1.18, 2.4, "#b7bfc4");
        pane(2.6, 0.06, 1.02, 2.26);
        handle(3.52, 0.9, 0.5);
        const note = (x, y, w, h, bg, fg, a, b) => (paper(x, y, w, h, bg), X(a, x + w / 2, y + h * 0.64, h * 0.3, fg, w * 0.88, GO, 900), X(b, x + w / 2, y + h * 0.26, h * 0.17, fg, w * 0.88));
        note(0.2, 0.84, 0.5, 0.66, "#ffffff", "#d3301f", "営業中", "10時〜19時");
        note(0.76, 0.84, 0.5, 0.66, "#ffe61a", "#1c3f9a", "即日", "お急ぎの方");
        note(3.9, 0.84, 0.46, 0.62, "#ffffff", "#1b6fb0", "受付", "お気軽にどうぞ");
        note(4.96, 1.58, 0.46, 0.62, "#f6a821", "#ffffff", "会員", "募集中");
        R(0.14, 2.06, 2.24, 0.22, "#ffffff");
        X("いらっしゃいませ", 1.26, 2.17, 0.15, "#2478b4", 2);
      },
      () => {
        // シャッターの閉まった店
        R(0, 0, 5.6, 2.5, "#a3a7a9");
        for (let y = 0.06; y < 2.44; y += 0.078) V(0, y, 5.6, 0.078, "#b3b7b9", "#8b8f92"), R(0, y, 5.6, 0.012, "#6d7174");
        R(0, 0, 5.6, 0.07, "#84888b");
        R(2.74, 0, 0.12, 2.5, "#8d9194");
        R(2.74, 0, 0.018, 2.5, "#6b6f72");
        for (const x of [1.3, 4.1]) R(x, 0.6, 0.2, 0.07, "#5c6063"), R(x + 0.02, 0.615, 0.16, 0.02, "#d0d3d5");
        paper(0.92, 1.24, 0.34, 0.46);
        text(0.96, 1.28, 0.26, 0.38, 7);
        for (let i = 0; i < 26; i++) V(rnd() * 5.5, rnd() * 0.5, 0.02 + rnd() * 0.09, 0.4 + rnd() * 1.2, "rgba(84,66,48,0)", "rgba(84,66,48,0.16)");
        V(0, 0, 5.6, 0.5, "rgba(60,54,46,0)", "rgba(60,54,46,0.35)");
      },
      () => {
        // オフィスの玄関: 床から上までのガラスと、細い枠
        R(0, 0, 5.6, 2.5, "#2a2d31");
        for (const x of [0.05, 1.43, 2.83, 4.23]) pane(x, 0.05, 1.32, 2.4);
        for (const x of [1.43, 2.83]) R(x, 1.1, 1.32, 0.03, "rgba(238,240,242,0.85)");
        handle(2.68, 0.7, 0.9);
        handle(2.93, 0.7, 0.9);
      },
      () => {
        // 医院: 白い枠。腰から目の高さまでは、うす緑のすりガラス
        R(0, 0, 5.6, 2.5, "#f0f2f2");
        pane(0.16, 0.3, 2.44, 2.02);
        pane(4.22, 0.3, 1.24, 2.02);
        for (const [x, w] of [[0.16, 2.44], [4.22, 1.24]]) {
          V(x, 0.3, w, 1.36, "#d4e5e3", "#c3d8d6");
          for (let i = 0; i < w * 16; i++) E(x + 0.05 + rnd() * (w - 0.1), 0.36 + rnd() * 1.2, 0.05, 0.018, any(["#a9cbbf", "#b7d6cc", "#e4f0ee"]));
        }
        R(2.72, 0, 1.38, 2.4, "#c9cfd0");
        pane(2.78, 0.05, 0.62, 2.26);
        pane(3.42, 0.05, 0.62, 2.26);
        R(2.78, 1.16, 1.26, 0.035, "#1d8a80");
        paper(0.3, 0.92, 1.0, 0.62);
        X("診療時間", 0.8, 1.45, 0.1, "#1d5b54", 0.9);
        lines(0.34, 0.98, 0.92, 0.38, 4, "#8aa8a4");
        lines(0.34, 0.98, 0.92, 0.38, 7, "#8aa8a4", true);
        for (let r = 0; r < 3; r++) for (let i = 0; i < 7; i++) E(0.405 + i * 0.131, 1.05 + r * 0.095, 0.018, 0.018, i === 6 || (i === 3 && r < 2) ? "#ffffff" : "#1d8a80");
      },
    ];
    const aged = (W, H) => {
      c.globalCompositeOperation = "source-atop";
      V(0, 0, W, 0.5, "rgba(48,40,30,0)", "rgba(48,40,30,0.34)");
      V(0, H - 0.35, W, 0.35, "rgba(0,0,0,0.4)", "rgba(0,0,0,0)");
      for (const [x, w] of [[0, 0.06], [0, 0.14], [W - 0.06, 0.06], [W - 0.14, 0.14]]) R(x, 0, w, H, "rgba(0,0,0,0.13)");
      for (let i = 0; i < 420; i++) R(rnd() * W, rnd() * H, 0.01 + rnd() * 0.12, 0.008 + rnd() * 0.05, rnd() < 0.5 ? "rgba(255,255,255,0.028)" : "rgba(0,0,0,0.035)");
      c.globalCompositeOperation = "source-over";
    };
    FR.forEach((f, i) => ((sd = i * 1000 + 1), area(2048 + (i % 2) * 1024, Math.floor(i / 2) * 512, 1024, 512, 5.6, 2.5, (W, H) => (f(), aged(W, H)))));

    // ---- 店の中 ----
    // [奥の壁, 横の壁, 手前の家具と人]
    const strips = (x, y, w, n) => {
      for (let i = 0; i < n; i++) paper(x + (i * w) / n, y - (i % 3) * 0.02, (w / n) * 0.62, 0.42, any(["#f6ecc8", "#fbf6e6", "#f2dfa8"])), text(x + (i * w) / n + 0.02, y + 0.04, (w / n) * 0.46, 0.34, 5, i % 4 ? "#3a2a20" : "#a5281c");
    };
    const picture = (x, y, w, h, a, b) => (R(x - 0.03, y - 0.03, w + 0.06, h + 0.06, "#4a3a2c"), V(x, y, w, h, a, b));
    const IN = [
      [
        () => (wood(0, 0, 5.6, 2.6, "#7a5638", 0.2), R(0.4, 1.36, 3.4, 0.04, "#4a3222"), bottles(0.44, 1.4, 3.3), R(0.4, 1.78, 3.4, 0.03, "#4a3222"), bottles(0.44, 1.81, 3.3), strips(0.3, 2.14, 3.7, 11), person(1.3, 0.05, 1.7, "#f4f2ec", "", { sit: 1, hat: "#f4f2ec", apron: "#22406f" }), person(2.9, 0.05, 1.64, "#2b3f63", "", { sit: 1 }), wood(0.2, 0, 3.9, 0.98, "#a87a4c", 0.3), R(0.1, 0.98, 4.1, 0.07, "#c79a66"), R(4.4, 0, 0.95, 2.05, "#2c1f16"), V(4.4, 1.35, 0.95, 0.7, "#a92218", "#c2301f")),
        () => (wood(0, 0, 4.5, 2.6, "#6d4b30", 0.2), strips(0.5, 1.75, 2.6, 8), picture(3.4, 1.2, 0.6, 0.85, "#e7c65a", "#b0502a")),
        () => {
          for (const x of [0.35, 3.45]) {
            person(x + 0.35, 0.05, 1.32, any(["#3c4a5e", "#7a2f2a", "#e4e0d6"]), "", { sit: 1, back: 1 });
            person(x + 1.15, 0.05, 1.34, any(["#d9d4c8", "#2f5a4a", "#26282e"]), "", { sit: 1 });
            table(x, 1.55, 0.7, "#b98a58");
            for (const q of [0.3, 0.7, 1.1]) R(x + q, 0.75, 0.07, 0.15, "#e9b52c"), R(x + q, 0.88, 0.07, 0.03, "#fff8e2"), E(x + q + 0.2, 0.77, 0.1, 0.02, "#f4f0e6");
          }
        },
      ],
      [
        () => (R(0, 0, 5.6, 2.6, "#e6dccb"), lines(0, 1.1, 5.6, 1.5, 14, "rgba(0,0,0,0.07)"), R(0.5, 1.55, 1.3, 0.85, "#262523"), X("MENU", 1.15, 2.28, 0.12, "#f2ead6", 1), text(0.58, 1.6, 1.1, 0.56, 7, "#d8cfba"), R(2.1, 1.5, 2.3, 0.05, "#6b4a30"), R(2.1, 1.95, 2.3, 0.05, "#6b4a30"), (() => { for (let q = 2.16; q < 4.3; q += 0.14) E(q, 1.6, 0.05, 0.05, any(["#ffffff", "#c9ddd8", "#e8c9b0", "#5a3a28"])), R(q - 0.04, 2.0, 0.08, 0.16 + rnd() * 0.08, any(["#5a3a28", "#c9a26a", "#2f4a3c", "#e6e0d0"])); })(), person(3.75, 0.05, 1.66, "#f2efe8", "", { sit: 1, apron: "#4a3324" }), person(2.25, 0.05, 1.6, "#f2efe8", "", { sit: 1, apron: "#4a3324", long: 1 }), wood(0.2, 0, 4.4, 1.02, "#8a6440", 0.22), R(0.1, 1.02, 4.6, 0.06, "#e9e2d4"), R(2.6, 1.08, 0.7, 0.42, "#c4c8cb"), R(2.66, 1.14, 0.58, 0.1, "#33363a"), R(0.5, 1.08, 1.5, 0.36, "#f7ecd2"), (() => { for (let q = 0.6; q < 1.95; q += 0.13) E(q, 1.17, 0.055, 0.04, any(["#c98a3c", "#a86a2a", "#e0b468", "#8a5020"])), E(q + 0.05, 1.31, 0.055, 0.04, any(["#c98a3c", "#a86a2a", "#e0b468"])); })(), R(4.85, 0, 0.6, 2.0, "#6b4a30")),
        () => (R(0, 0, 4.5, 2.6, "#dccfb8"), wood(0, 0, 4.5, 0.9, "#8a6440", 0.18), picture(0.7, 1.3, 0.8, 0.6, "#f0d9a0", "#7a9a6a"), picture(2.0, 1.25, 0.55, 0.75, "#d9e4ea", "#7a8aa0"), picture(3.1, 1.3, 0.8, 0.6, "#eac7a8", "#8a4a3a")),
        () => {
          for (const x of [0.5, 2.0, 4.3]) {
            const p = rnd() < 0.75;
            if (p) person(x + 0.14, 0.05, 1.34, any(["#c9b8a0", "#3a5a7a", "#a84a4a", "#f0ece2"]), "", { sit: 1, long: rnd() < 0.5 });
            R(x - 0.1, 0.45, 0.42, 0.04, "#8a6440"), R(x - 0.1, 0.45, 0.04, 0.5, "#8a6440"), R(x - 0.06, 0, 0.03, 0.45, "#4a3324"), R(x + 0.27, 0, 0.03, 0.45, "#4a3324");
            R(x + 0.62, 0, 0.05, 0.7, "#2c2a28"), E(x + 0.645, 0.02, 0.22, 0.03, "#2c2a28"), E(x + 0.645, 0.72, 0.36, 0.035, "#d9c39c"), R(x + 0.55, 0.74, 0.08, 0.09, "#ffffff"), E(x + 0.8, 0.76, 0.1, 0.02, "#ffffff");
          }
          plant(3.7, 0, 0.3, 1.5, "#b98a5a");
        },
      ],
      [
        () => (R(0, 0, 5.6, 2.6, "#e9ebea"), goods(0.1, 0.1, 1.7, 2.0, 5), goods(1.95, 0.1, 1.7, 2.0, 5), goods(3.8, 0.1, 1.7, 2.0, 5), R(0, 2.18, 5.6, 0.36, "#d42a1e"), X("お薬", 0.95, 2.36, 0.22, "#fff"), X("日用品", 2.8, 2.36, 0.22, "#fff"), X("お菓子", 4.65, 2.36, 0.22, "#fff")),
        () => (R(0, 0, 4.5, 2.6, "#e4e7e8"), (() => { for (let i = 0; i < 5; i++) R(0.1 + i * 0.88, 0.05, 0.84, 2.1, "#aeb6ba"), goods(0.14 + i * 0.88, 0.12, 0.76, 1.9, 6, 0.075), R(0.1 + i * 0.88, 0.05, 0.03, 2.1, "#dfe5e8"); })(), R(0, 2.18, 4.5, 0.3, "#1f7fc4"), X("飲みもの", 2.25, 2.33, 0.2, "#fff")),
        () => {
          for (const [x, w] of [[0.15, 1.7], [3.75, 1.7]]) R(x - 0.03, 0, w + 0.06, 1.34, "#f0f0ec"), goods(x, 0.08, w, 1.2, 4, 0.1), R(x - 0.03, 1.3, w + 0.06, 0.06, "#e8c22a");
          person(2.45, 0, 1.68, "#7f9ab8", "#3a3f4a", { back: 1 });
          person(3.3, 0, 1.58, "#c98a9a", "#e2dccf", { long: 1 });
        },
      ],
      [
        () => {
          V(0, 0, 5.6, 2.6, "#f3f0ea", "#e2ddd3");
          for (const x of [0.5, 2.1, 3.7]) R(x - 0.05, 0.75, 1.1, 1.5, "#c9b48e"), V(x, 0.8, 1.0, 1.4, "#cfd9de", "#8f9ea6"), R(x - 0.05, 0.62, 1.1, 0.07, "#8a6a48"), (() => { for (let q = 0; q < 5; q++) R(x + 0.1 + q * 0.12, 0.69, 0.06, 0.14 + rnd() * 0.1, any(["#ffffff", "#2b2b2b", "#d9b8a8", "#8fb0a8"])); })();
        },
        () => (R(0, 0, 4.5, 2.6, "#e9e4da"), R(0.4, 0.3, 1.6, 1.9, "#6b513a"), goods(0.46, 0.36, 1.48, 1.78, 5, 0.09), picture(2.7, 1.1, 1.1, 0.9, "#c9d3d0", "#3f4a4c")),
        () => {
          for (const x of [0.75, 2.35, 4.05]) R(x - 0.05, 0.06, 0.1, 0.4, "#b8bcc0"), E(x, 0.05, 0.3, 0.04, "#b8bcc0"), R(x - 0.32, 0.42, 0.64, 0.16, "#1f2022"), R(x - 0.27, 0.56, 0.54, 0.6, "#26272a"), R(x - 0.36, 0.62, 0.08, 0.1, "#26272a"), R(x + 0.28, 0.62, 0.08, 0.1, "#26272a");
          person(0.75, 0.12, 1.32, "#ece7dc", "", { sit: 1, back: 1, long: 1 });
          person(1.35, 0, 1.68, "#26272b", "#1c1d20");
          person(3.45, 0, 1.6, "#f4f1ea", "#26272b", { long: 1 });
        },
      ],
      [
        () => (wood(0, 0, 5.6, 2.6, "#b58a56", 0.25), V(0.3, 1.55, 3.9, 0.55, "#c9cdd0", "#8f9599"), strips(0.3, 2.14, 5.0, 14), person(1.1, 0.05, 1.68, "#fbfaf6", "", { sit: 1, hat: "#fbfaf6" }), person(3.2, 0.05, 1.66, "#fbfaf6", "", { sit: 1, hat: "#22406f" }), wood(0.1, 0, 4.4, 1.0, "#8a5f36", 0.24), R(0, 1.0, 4.6, 0.07, "#d8b277"), (() => { for (let q = 0.4; q < 4.2; q += 0.36) R(q, 1.07, 0.08, 0.2, any(["#c2301f", "#3a2a20", "#e8e2d2"])), E(q + 0.18, 1.12, 0.1, 0.05, "#f4f0e6"); })(), R(4.8, 0, 0.6, 1.7, "#e9e6de"), text(4.86, 0.8, 0.48, 0.8, 6, "#c2301f")),
        () => (wood(0, 0, 4.5, 2.6, "#a67b48", 0.25), strips(0.4, 1.7, 3.2, 9)),
        () => {
          R(0.1, 0.92, 3.4, 0.08, "#d8b277"), wood(0.14, 0, 3.32, 0.92, "#7a5230", 0.3);
          for (let i = 0; i < 5; i++) {
            const x = 0.45 + i * 0.68;
            stool(x, 0.62);
            if (rnd() < 0.65) person(x, 0.1, 1.42, any(["#3c4a5e", "#e8e4da", "#26282e", "#7a6a50", "#2f5a4a"]), "", { sit: 1, back: 1 });
          }
          table(4.1, 1.2, 0.72, "#c79a66");
          person(4.35, 0.05, 1.32, "#8a3a34", "", { sit: 1, back: 1 });
        },
      ],
      [
        () => (V(0, 0, 5.6, 2.6, "#5d666c", "#3f464b"), (() => { for (const x of [0.15, 1.95, 3.75]) V(x, 0.3, 1.7, 1.75, "#a9b8c0", "#6d7a82"); })(), R(0, 2.12, 5.6, 0.4, "#f4d022"), X("TRAINING AREA", 2.8, 2.32, 0.24, "#1d1f23", 4, GO, 900)),
        () => (R(0, 0, 4.5, 2.6, "#4a5157"), R(0.3, 0.4, 1.7, 1.4, "#24272b"), (() => { for (const y of [0.55, 0.95, 1.35]) for (let q = 0.4; q < 1.9; q += 0.24) E(q + 0.06, y + 0.08, 0.06, 0.1, "#111317"), E(q + 0.16, y + 0.08, 0.05, 0.08, "#2c3036"); })(), V(2.5, 0.8, 1.5, 1.1, "#f4d022", "#d9a916")),
        () => {
          for (const x of [0.5, 1.9, 4.2]) {
            R(x, 0.02, 1.15, 0.16, "#17191c"), R(x + 0.95, 0.16, 0.07, 1.05, "#26292e"), R(x + 0.7, 1.16, 0.42, 0.22, "#26292e"), R(x + 0.76, 1.2, 0.3, 0.13, "#5fc4e8"), R(x + 0.4, 0.92, 0.58, 0.05, "#3a3e44");
          }
          person(0.95, 0.18, 1.52, "#e2572e", "#1c1e22");
          person(4.65, 0.18, 1.5, "#2f8fd0", "#26282e", { long: 1 });
          R(3.2, 0.35, 0.9, 0.1, "#b3261e"), R(3.3, 0, 0.06, 0.35, "#3a3e44"), R(3.94, 0, 0.06, 0.35, "#3a3e44");
        },
      ],
      [
        () => (R(0, 0, 5.6, 2.6, "#eceeec"), R(0.3, 0.3, 2.1, 1.9, "#c9ccca"), (() => { for (let r = 0; r < 4; r++) for (let q = 0.36; q < 2.3; q += 0.085) R(q, 0.36 + r * 0.46, 0.07, 0.34, any(["#1b5fae", "#e8e6de", "#1d7a46", "#3a3d44", "#c23a30"])); })(), R(2.75, 1.2, 1.5, 0.95, "#fbfbf9"), text(2.85, 1.3, 1.3, 0.7, 6, "#4a5a6a"), E(4.85, 2.0, 0.2, 0.2, "#26292e"), E(4.85, 2.0, 0.17, 0.17, "#fbfbf9"), R(4.845, 2.0, 0.012, 0.13, "#26292e"), R(4.5, 0, 0.8, 1.75, "#a9927a")),
        () => (R(0, 0, 4.5, 2.6, "#e2e5e3"), picture(0.6, 1.2, 0.9, 0.65, "#cfe0ea", "#5a8a6a"), R(2.0, 1.1, 1.6, 0.9, "#ffffff"), text(2.1, 1.2, 1.4, 0.7, 7, "#8a959c")),
        () => {
          person(1.35, 0.1, 1.34, "#f4f5f6", "", { sit: 1 });
          person(4.5, 0.1, 1.32, "#2c3a56", "", { sit: 1 });
          for (const x of [0.25, 3.35]) R(x, 0, 1.95, 0.74, "#d9d2c4"), R(x - 0.04, 0.74, 2.03, 0.045, "#f3f0e8"), R(x + 0.25, 0.86, 0.5, 0.32, "#1f2226"), R(x + 0.28, 0.89, 0.44, 0.26, "#8fc0e0"), R(x + 0.47, 0.78, 0.06, 0.1, "#1f2226"), R(x + 1.2, 0.79, 0.4, 0.03, "#ffffff");
          person(2.7, 0, 1.66, "#8a8f98", "#2b2f38", { back: 1 });
        },
      ],
      [
        () => (R(0, 0, 5.6, 2.6, "#c4cdbd"), (() => { for (const y of [0.5, 1.15, 1.8]) { R(0.2, y, 5.2, 0.04, "#7a6248"); for (let q = 0.35; q < 5.3; q += 0.22) { const col = any(["#e23a4e", "#f2c12e", "#f7f5f0", "#e88ab0", "#8a5ac2", "#f0803a"]); R(q - 0.05, y + 0.04, 0.1, 0.14, any(["#e8e4da", "#8a6a4a", "#5d7a8a"])); for (let j = 0; j < 9; j++) E(q + (rnd() - 0.5) * 0.2, y + 0.26 + rnd() * 0.2, 0.035, 0.024, any(["#3a6a38", "#4a8044"])); for (let j = 0; j < 7; j++) E(q + (rnd() - 0.5) * 0.17, y + 0.3 + rnd() * 0.18, 0.03, 0.026, col); } } })()),
        () => (R(0, 0, 4.5, 2.6, "#b9c4b2"), R(0.3, 0, 2.6, 2.1, "#dfe9ea"), (() => { for (let i = 0; i < 150; i++) E(0.4 + rnd() * 2.4, 0.3 + rnd() * 1.5, 0.05, 0.04, any(["#e23a4e", "#f2c12e", "#f7f5f0", "#e88ab0", "#3a6a38", "#4a8044", "#8a5ac2"])); })()),
        () => (person(2.75, 0.02, 1.6, "#7a9a6a", "#3a3f4a", { apron: "#3a4a3c", long: 1 }), wood(1.9, 0, 1.7, 0.86, "#8a6a48", 0.17), R(1.84, 0.86, 1.82, 0.05, "#c79a66"), R(2.0, 0.91, 0.3, 0.22, "#f4e9ee"), E(2.15, 1.18, 0.16, 0.1, "#e88ab0"), plant(0.6, 0, 0.4, 1.6, "#d9d4c8"), plant(4.9, 0, 0.42, 1.7, "#b98a5a"), plant(4.1, 0, 0.26, 1.1, "#e8e6e0")),
      ],
      [
        () => (R(0, 0, 5.6, 2.6, "#e6ecef"), R(0.2, 2.1, 5.2, 0.04, "#8d9599"), (() => { for (let q = 0.3; q < 5.3; q += 0.115) { const h = 0.8 + rnd() * 0.5; R(q, 2.06 - h, 0.1, h, any(["#26282e", "#3c4a5e", "#ffffff", "#c9b8a0", "#7a2f2a", "#dfe6ea", "#5d6a78"])), R(q + 0.012, 2.06 - h, 0.018, h, "rgba(255,255,255,0.35)"); } })(), R(0.2, 0, 5.2, 0.6, "#c4ccd0")),
        () => (R(0, 0, 4.5, 2.6, "#dbe3e7"), R(0.4, 1.0, 1.5, 1.1, "#ffffff"), X("料金表", 1.15, 1.96, 0.16, "#2478b4"), text(0.5, 1.08, 1.3, 0.72, 7, "#4a5a66")),
        () => (person(2.1, 0.02, 1.62, "#2f86c4", "#26282e", { long: 1 }), R(0.3, 0, 4.0, 0.98, "#f1f3f3"), R(0.3, 0.3, 4.0, 0.1, "#2f86c4"), R(0.24, 0.98, 4.12, 0.06, "#c9d1d5"), R(0.9, 1.04, 0.42, 0.3, "#33373c"), R(0.95, 1.1, 0.32, 0.18, "#a9d0e2"), R(3.0, 1.04, 0.6, 0.18, "#f6f4ec"), person(4.8, 0, 1.68, "#6a6f78", "#2b2f38", { back: 1 })),
      ],
      [() => R(0, 0, 5.6, 2.6, "#1a1b1d"), () => R(0, 0, 4.5, 2.6, "#1a1b1d"), () => {}],
      [
        () => (V(0, 0, 5.6, 2.6, "#c4beb3", "#a39c90"), lines(0, 0, 5.6, 2.6, 5, "rgba(0,0,0,0.12)"), lines(0, 0, 5.6, 2.6, 8, "rgba(0,0,0,0.12)", true), (() => { for (const x of [3.3, 4.45]) R(x - 0.06, 0, 1.02, 2.16, "#5d6064"), V(x, 0, 0.44, 2.1, "#d0d4d7", "#9aa0a4"), V(x + 0.46, 0, 0.44, 2.1, "#d0d4d7", "#9aa0a4"), R(x + 0.93, 1.0, 0.05, 0.14, "#e8c27a"); })(), R(0.4, 1.35, 2.2, 0.62, "#2c2f33"), text(0.5, 1.42, 1.6, 0.46, 5, "#cfd4d8")),
        () => (V(0, 0, 4.5, 2.6, "#cfc9be", "#aea79a"), lines(0, 0, 4.5, 2.6, 5, "rgba(0,0,0,0.12)"), picture(1.2, 1.0, 1.6, 1.0, "#d8c49a", "#3a5a6a")),
        () => (person(1.45, 0.1, 1.5, "#26324a", "", { sit: 1, long: 1 }), V(0.5, 0, 1.9, 1.05, "#8a6a48", "#6b5138"), R(0.44, 1.05, 2.02, 0.05, "#e9e6df"), person(3.5, 0, 1.7, "#3a3f4a", "#2b2f38", { back: 1 }), plant(0.2, 0, 0.3, 1.6, "#3a3d42"), plant(5.2, 0, 0.36, 1.7, "#3a3d42")),
      ],
      [
        () => (R(0, 0, 5.6, 2.6, "#f3f5f4"), R(0.5, 0, 2.6, 1.1, "#e2d2b8"), R(0.44, 1.1, 2.72, 0.05, "#ffffff"), R(0.8, 1.6, 2.0, 0.5, "#dcebe8"), X("受付", 1.8, 1.85, 0.24, "#1d8a80"), person(1.4, 0.3, 1.5, "#e9f3f4", "", { sit: 1, long: 1 }), R(0.5, 0, 2.6, 1.06, "#e2d2b8"), R(3.6, 0, 0.9, 2.05, "#c9a878"), X("診察室", 4.05, 2.22, 0.14, "#1d5b54"), R(4.75, 1.2, 0.6, 0.8, "#fbfbf9"), text(4.8, 1.25, 0.5, 0.7, 7, "#5a8a84")),
        () => (R(0, 0, 4.5, 2.6, "#eaf0ee"), R(0, 0.85, 4.5, 0.08, "#c9b28e"), picture(1.6, 1.3, 1.1, 0.7, "#cfe6da", "#6aa088")),
        () => {
          for (const x of [0.4, 3.6]) R(x, 0.36, 1.6, 0.12, "#5fa79c"), R(x, 0.48, 1.6, 0.42, "#6fb8ac"), R(x + 0.08, 0, 0.05, 0.36, "#8a8f92"), R(x + 1.47, 0, 0.05, 0.36, "#8a8f92");
          person(0.85, 0.1, 1.28, "#b9a894", "", { sit: 1 });
          person(4.6, 0.1, 1.24, "#8a9ac0", "", { sit: 1, long: 1 });
          plant(2.6, 0, 0.3, 1.5, "#f4f3ef");
        },
      ],
    ];
    IN.forEach(([bk, side, pr], i) => {
      sd = i * 1000 + 501;
      area(0, i * 256, 640, 256, 5.6, 2.6, bk);
      area(640, i * 256, 384, 256, 4.5, 2.6, side);
      area(1024, i * 256, 1024, 256, 5.6, 1.75, pr);
    });
    shopTex = new THREE.CanvasTexture(cv);
    shopTex.encoding = THREE.sRGBEncoding;
    shopTex.premultiplyAlpha = true; // 透明な所との境に、黒いふちが出ないように
    shopTex.anisotropy = 8;
    return shopTex;
  }
  // 写真のない実物の建物の外壁(0=戸建て 1=マンション 2=オフィス)。昼は窓が光らず、夜は一部の窓が光る
  function facadeMats(tex) {
    const THREE = T();
    const S = 256;
    // mask: ガラスの場所(白)。空を映すのに使う
    let mask = null, kind = 0;
    const RES = 4;
    // ---- 細かい描きこみ(本物の建物らしく見せるための部品) ----
    // 窓: 枠・ガラスの上の影・カーテン・下の水切り(出っ張り)とその影
    const win = (w, x, y, ww, hh, o = {}) => {
      w.fillStyle = o.frame || "#c9c9c4";
      w.fillRect(x - 2.5, y - 2.5, ww + 5, hh + 5);
      glass(w, x, y, ww, hh, o.top || "#93a8ba", o.bot || "#2f3d4b");
      // カーテン(左右)やブラインド
      const sd = x * 7 + y * 13;
      if (o.blind) {
        if (hash(sd) < 0.6) {
          const bh = hh * (0.3 + hash(sd + 1) * 0.6);
          w.fillStyle = "rgba(236,234,226,0.9)";
          w.fillRect(x, y, ww, bh);
          w.fillStyle = "rgba(0,0,0,0.12)";
          for (let q = y; q < y + bh; q += 1.6) w.fillRect(x, q, ww, 0.5);
          if (mask) (mask.fillStyle = "#000"), mask.fillRect(x, y, ww, bh);
        }
      } else if (hash(sd) < 0.75) {
        const cw = ww * (0.14 + hash(sd + 2) * 0.22), col = ["rgba(240,236,226,0.92)", "rgba(226,214,196,0.92)", "rgba(206,218,226,0.92)", "rgba(232,222,226,0.92)"][Math.floor(hash(sd + 3) * 4)];
        for (const cx of hash(sd + 4) < 0.5 ? [x, x + ww - cw] : [x]) {
          w.fillStyle = col;
          w.fillRect(cx, y, cw, hh);
          w.fillStyle = "rgba(0,0,0,0.1)";
          for (let q = cx + 1; q < cx + cw; q += 2.2) w.fillRect(q, y, 0.5, hh);
          if (mask) (mask.fillStyle = "#000"), mask.fillRect(cx, y, cw, hh);
        }
      }
      // ガラスの上と左の影(窓が壁より奥にあるように見せる)
      let gr = w.createLinearGradient(0, y, 0, y + 7);
      gr.addColorStop(0, "rgba(0,0,0,0.5)");
      gr.addColorStop(1, "rgba(0,0,0,0)");
      w.fillStyle = gr;
      w.fillRect(x, y, ww, 7);
      gr = w.createLinearGradient(x, 0, x + 4, 0);
      gr.addColorStop(0, "rgba(0,0,0,0.35)");
      gr.addColorStop(1, "rgba(0,0,0,0)");
      w.fillStyle = gr;
      w.fillRect(x, y, 4, hh);
      // 真ん中の桟
      w.fillStyle = o.frame || "#d6d6d1";
      for (let q = 1; q < (o.panes || 2); q++) w.fillRect(x + (ww * q) / (o.panes || 2) - 0.8, y, 1.6, hh);
      // 水切りと、その下の影・雨だれ
      w.fillStyle = "#e4e4e0";
      w.fillRect(x - 4, y + hh + 2, ww + 8, 2.4);
      w.fillStyle = "rgba(0,0,0,0.22)";
      w.fillRect(x - 4, y + hh + 4.4, ww + 8, 1.6);
      for (let q = 0; q < 5; q++) {
        const sx = x + hash(sd + 20 + q) * ww, sl = 6 + hash(sd + 30 + q) * 16;
        const sg = w.createLinearGradient(0, y + hh + 6, 0, y + hh + 6 + sl);
        sg.addColorStop(0, "rgba(60,58,52,0.16)");
        sg.addColorStop(1, "rgba(60,58,52,0)");
        w.fillStyle = sg;
        w.fillRect(sx, y + hh + 6, 1 + hash(sd + 40 + q) * 1.5, sl);
      }
    };
    // 壁の汚れ・色むら(大きなしみ)と、雨どい
    const grime = (w, n, a = 0.05) => {
      for (let i = 0; i < n; i++) {
        const x = hash(i * 17 + 1) * S, y = hash(i * 23 + 2) * S, r = 14 + hash(i * 29) * 40;
        const g2 = w.createRadialGradient(x, y, 0, x, y, r);
        g2.addColorStop(0, hash(i * 31) < 0.6 ? `rgba(70,64,54,${a})` : `rgba(255,255,255,${a})`);
        g2.addColorStop(1, "rgba(0,0,0,0)");
        w.fillStyle = g2;
        for (const [ox, oy] of [[0, 0], [S, 0], [-S, 0], [0, S], [0, -S]]) w.fillRect(x - r + ox, y - r + oy, r * 2, r * 2);
      }
    };
    const pipe = (w, x) => {
      w.fillStyle = "rgba(0,0,0,0.18)";
      w.fillRect(x + 2.2, 0, 1.4, S);
      w.fillStyle = "#b9bab6";
      w.fillRect(x, 0, 2.4, S);
      w.fillStyle = "#8f908c";
      for (let y = 20; y < S; y += 64) w.fillRect(x - 0.8, y, 4, 1.6);
    };
    const lin = (cv) => {
      const t = new THREE.CanvasTexture(cv);
      t.wrapS = t.wrapT = THREE.RepeatWrapping;
      t.anisotropy = 4;
      return t;
    };
    const mk = (draw) => {
      // 絵は4倍の細かさ(1024px)で描く。描くときの数字は、今までどおり256のマス目のまま
      const a = document.createElement("canvas"), b = document.createElement("canvas"), k = document.createElement("canvas");
      a.width = a.height = k.width = k.height = S * RES;
      b.width = b.height = S;
      const w = a.getContext("2d"), g = b.getContext("2d");
      mask = k.getContext("2d");
      w.scale(RES, RES);
      mask.scale(RES, RES);
      mask.fillStyle = "#000";
      mask.fillRect(0, 0, S, S);
      g.fillStyle = "#000";
      g.fillRect(0, 0, S, S);
      draw(w, g);
      // 窓ガラスには、まわりの景色が本当に映る(下の facMat で、ガラスの所だけ鏡のようにする)
      const mapT = tex(a);
      mapT.anisotropy = 8;
      const m = new THREE.MeshStandardMaterial({ map: mapT, emissiveMap: tex(b), emissive: 0xffffff, emissiveIntensity: 0, vertexColors: true, roughness: 0.92, metalness: 0, envMapIntensity: 1 });
      const gf = groundFloor(kind);
      // cell: 窓の明かりを窓ごとに変えるための、横の窓の区切り(u の小数 × A + B の整数部)
      m.userData.fac = { mask: lin(k), ground: tex(gf.cv), gmask: lin(gf.mk), gw: gf.gw, fw: [7, 7.2, 6, 7.2, 6, 7][kind], st: kind, cell: [[2, 0], [2, 0], [4, 0], [4.361, -0.17], [3, 0], [2, 0.352]][kind] };
      kind++;
      return m;
    };
    const glass = (w, x, y, ww, hh, top, bot) => {
      const gr = w.createLinearGradient(0, y, 0, y + hh);
      gr.addColorStop(0, top);
      gr.addColorStop(1, bot);
      w.fillStyle = gr;
      w.fillRect(x, y, ww, hh);
      if (mask) (mask.fillStyle = "#fff"), mask.fillRect(x, y, ww, hh);
    };
    // 1階の絵(高さ3.2m)。玄関・窓・室外機、マンションの入口と郵便受け。
    // 横幅は 外壁の模様3〜4枚ぶん。st: 0=戸建て 1=マンション 2=店・オフィス
    function groundFloor(st) {
      const GW = [21, 21.6, 24, 21.6, 24, 21][st], W = 2048, Hh = 256, X = W / GW, Y = Hh / 3.2;
      const cv = document.createElement("canvas"), mkc = document.createElement("canvas");
      cv.width = mkc.width = W;
      cv.height = mkc.height = Hh;
      const c = cv.getContext("2d"), k = mkc.getContext("2d");
      k.fillStyle = "#000";
      k.fillRect(0, 0, W, Hh);
      // x・y(地面から)・幅・高さ は m
      const R = (x, y, w, h, col) => ((c.fillStyle = col), c.fillRect(x * X, Hh - (y + h) * Y, w * X, h * Y));
      const G = (x, y, w, h, top = "#8fa6ba", bot = "#2e3c4a") => {
        const gr = c.createLinearGradient(0, Hh - (y + h) * Y, 0, Hh - y * Y);
        gr.addColorStop(0, top);
        gr.addColorStop(1, bot);
        c.fillStyle = gr;
        c.fillRect(x * X, Hh - (y + h) * Y, w * X, h * Y);
        k.fillStyle = "#fff";
        k.fillRect(x * X, Hh - (y + h) * Y, w * X, h * Y);
      };
      // 夜に光る所(看板など)の印: 印の絵の緑
      const SGN = (x, y, w, h) => {
        k.fillStyle = "#0f0";
        k.fillRect(x * X, Hh - (y + h) * Y, w * X, h * Y);
      };
      const lines = (x, y, w, h, step, col, vert) => {
        c.fillStyle = col;
        if (vert) for (let q = x; q < x + w; q += step) c.fillRect(q * X, Hh - (y + h) * Y, 2, h * Y);
        else for (let q = y; q < y + h; q += step) c.fillRect(x * X, Hh - (q + 0.01) * Y, w * X, 2);
      };
      const acUnit = (x) => {
        R(x, 0.05, 0.8, 0.58, "#e4e4e0");
        R(x + 0.05, 0.12, 0.5, 0.44, "#b9bcbd");
        c.strokeStyle = "#8a8d8e";
        c.beginPath();
        c.arc((x + 0.3) * X, Hh - 0.34 * Y, 0.19 * Y, 0, 7);
        c.stroke();
      };
      const door = (x, w, h, col, glassTop) => {
        R(x - 0.06, 0, w + 0.12, h + 0.06, "#cfcfca");
        R(x, 0, w, h, col);
        if (glassTop) G(x + 0.12, h * 0.45, w - 0.24, h * 0.42);
        R(x + w - 0.16, h * 0.45, 0.05, 0.16, "#d8d8d0");
      };
      if (st === 3) {
        // タワーマンション: 石張りの腰、2層ぶんに見える大きなガラスのロビー、車寄せの庇、植え込み
        R(0, 0, GW, 3.2, "#5a5650");
        lines(0, 0, GW, 3.2, 0.6, "rgba(0,0,0,0.18)");
        lines(0, 0, GW, 3.2, 1.2, "rgba(0,0,0,0.14)", true);
        for (let n = 0; n < 3; n++) {
          const x0 = n * 7.2;
          if (n === 1) {
            G(x0 + 0.6, 0, 6.0, 2.9, "#c2d2de", "#33424f");
            for (const mx of [1.8, 3.0, 4.2, 5.4]) R(x0 + mx, 0, 0.05, 2.9, "#2a2d30");
            R(x0 + 2.7, 0, 1.8, 2.3, "rgba(255,240,210,0.35)"); // 明るいロビー
            R(x0 + 0.3, 2.9, 6.6, 0.2, "#2a2d30"); // 庇
            R(x0 + 3.2, 2.45, 0.8, 0.22, "#c9b27a"); // 館名板(文字なし)
            SGN(x0 + 3.2, 2.45, 0.8, 0.22);
          } else {
            G(x0 + 0.5, 0.9, 2.6, 1.7, "#b6c6d4", "#2f3d4a");
            G(x0 + 3.8, 0.9, 2.6, 1.7, "#b6c6d4", "#2f3d4a");
            R(x0 + 0.3, 0, 6.6, 0.55, "#3a4a34"); // 植え込み
            for (let q = 0; q < 26; q++) R(x0 + 0.35 + q * 0.25, 0.5, 0.18, 0.12 + (q % 3) * 0.06, q % 2 ? "#4a6a3c" : "#3c5a34");
          }
        }
      } else if (st === 2 || st === 4) {
        // 商業ビル・オフィス: 店の正面・看板・柱は、部品で付ける(plateau-worker.js)。ここは、部品の付かない所の壁
        R(0, 0, GW, 3.2, st === 4 ? "#d6d0c4" : "#c4c5c2");
        lines(0, 0, GW, 3.2, st === 4 ? 0.1 : 0.8, "rgba(0,0,0,0.1)");
        lines(0, 0, GW, 3.2, st === 4 ? 0.2 : 1.2, "rgba(0,0,0,0.08)", true);
        R(0, 0, GW, 0.35, "#8b8983");
      } else if (st === 0 || st === 5) {
        R(0, 0, GW, 3.2, st === 5 ? "#3a3c40" : "#f4f2ee");
        lines(0, 0, GW, 3.2, 0.2, "rgba(0,0,0,0.05)");
        R(0, 0, GW, 0.32, "#b9b7b2"); // 基礎
        for (let n = 0; n < 3; n++) {
          const x0 = n * 7;
          if (st === 5) R(x0 + [0.5, 4.1, 2.4][n], 0, 1.9, 3.2, "#8a623e"); // 黒い家: 玄関まわりは木の板
          door(x0 + [1.0, 4.6, 2.9][n], 0.9, 2.1, st === 5 ? ["#2a2018", "#1c1c1e", "#3a2a1e"][n] : ["#4a3426", "#27384a", "#5a5c5e"][n], n === 1);
          R(x0 + [1.0, 4.6, 2.9][n] - 0.2, 2.25, 1.3, 0.08, "#8f8d88"); // ひさし
          const wx = [3.4, 1.0, 5.0][n];
          R(wx + x0 - 0.08, 0.92, 1.76, 1.26, "#d6d6d1");
          G(x0 + wx, 1.0, 1.6, 1.1);
          R(x0 + wx + 0.78, 1.0, 0.04, 1.1, "#e9e9e6");
          if (n !== 1) lines(x0 + wx, 1.0, 1.6, 1.1, 0.14, "rgba(240,240,236,0.7)", true); // 面格子
          acUnit(x0 + [5.6, 3.0, 0.6][n]);
          R(x0 + [0.45, 6.1, 2.2][n], 1.0, 0.32, 0.42, "#9c2f2a"); // 郵便受け
          R(x0 + [6.6, 0.3, 6.5][n], 0.5, 0.25, 0.9, "#c9c9c4"); // メーター
        }
      } else if (st === 1) {
        R(0, 0, GW, 3.2, "#e9e7e1");
        R(0, 0, GW, 0.9, "#b7aea2"); // 腰のタイル
        lines(0, 0, GW, 0.9, 0.15, "rgba(0,0,0,0.12)");
        lines(0, 0, GW, 0.9, 0.3, "rgba(0,0,0,0.1)", true);
        R(0, 2.85, GW, 0.35, "#d4d1ca");
        for (let n = 0; n < 3; n++) {
          const x0 = n * 7.2;
          if (n === 1) {
            // 入口: ガラスの自動ドアと集合ポスト
            R(x0 + 1.2, 0, 4.4, 2.9, "#8f8a82");
            G(x0 + 1.5, 0, 2.2, 2.4, "#aebfcd", "#3a4a5a");
            R(x0 + 2.58, 0, 0.05, 2.4, "#3a3d40");
            R(x0 + 1.5, 2.4, 2.2, 0.3, "#2f3236");
            R(x0 + 4.0, 0.8, 1.3, 1.1, "#c9c9c6");
            lines(x0 + 4.0, 0.8, 1.3, 1.1, 0.22, "#8f8f8c");
            lines(x0 + 4.0, 0.8, 1.3, 1.1, 0.26, "#8f8f8c", true);
          } else {
            for (const dx of [0.8, 4.4]) {
              door(x0 + dx, 0.85, 2.0, "#cbb99a", false);
              R(x0 + dx + 0.3, 1.5, 0.25, 0.12, "#f2f2ee");
              R(x0 + dx + 1.2, 1.0, 1.3, 1.0, "#d2d2cd");
              G(x0 + dx + 1.27, 1.06, 1.16, 0.88);
              lines(x0 + dx + 1.27, 1.06, 1.16, 0.88, 0.13, "rgba(235,235,230,0.75)", true);
              R(x0 + dx + 2.7, 0.3, 0.3, 0.8, "#bdbdb8");
            }
          }
        }
      }
      return { cv, mk: mkc, gw: GW };
    }
    const lit = (g, x, y, ww, hh, seed) => {
      if (hash(seed) < 0.1) return; // どの窓が光るかは、建物ごとにシェーダーで決める(ここではほとんどの窓に明かりを描いておく)
      g.fillStyle = hash(seed + 1) < 0.3 ? "#cfe0ff" : "#ffd590";
      g.fillRect(x, y, ww, hh);
    };
    return [
      // 戸建て: 7m×2階(6.4m)。外壁のサイディングと、枠つきの窓
      mk((w, g) => {
        w.fillStyle = "#f4f2ee";
        w.fillRect(0, 0, S, S);
        for (let y = 0; y < S; y += 8) (w.fillStyle = "rgba(0,0,0,0.05)"), w.fillRect(0, y, S, 1);
        // サイディングの継ぎ目(縦)と、階のさかいの帯
        for (let x = 0; x < S; x += 36.5) (w.fillStyle = "rgba(0,0,0,0.07)"), w.fillRect(x, 0, 0.7, S);
        grime(w, 16);
        for (const fy of [0, 128]) {
          w.fillStyle = "rgba(0,0,0,0.1)";
          w.fillRect(0, fy + 125, S, 1.2);
          for (const [x, ww] of [[34, 74], [150, 56]]) {
            win(w, x, fy + 38, ww, 54, { panes: ww > 60 ? 2 : 2 });
            lit(g, x, fy + 38, ww, 54, x * 3 + fy);
          }
          // 換気口
          for (const vx of [18, 128]) {
            w.fillStyle = "#cfcfca";
            w.beginPath();
            w.arc(vx, fy + 24, 3.2, 0, 7);
            w.fill();
            w.fillStyle = "rgba(0,0,0,0.3)";
            w.fillRect(vx - 2.4, fy + 23.4, 4.8, 0.7);
            w.fillRect(vx - 2.4, fy + 25, 4.8, 0.7);
          }
        }
        pipe(w, 244);
      }),
      // マンション: 7.2m×2階(5.8m)。ベランダの手すりと掃き出し窓、住戸の仕切り
      mk((w, g) => {
        w.fillStyle = "#eeece6";
        w.fillRect(0, 0, S, S);
        grime(w, 14, 0.04);
        for (const fy of [0, 128]) {
          // ベランダの奥(暗いへこみ)と、掃き出し窓・室外機・物干し
          w.fillStyle = "rgba(0,0,0,0.16)";
          w.fillRect(8, fy + 4, 116, 110);
          w.fillRect(134, fy + 4, 122, 110);
          win(w, 14, fy + 20, 100, 70, { panes: 2, top: "#9db0c2", bot: "#34424f" });
          win(w, 142, fy + 20, 100, 70, { panes: 2, top: "#9db0c2", bot: "#34424f" });
          lit(g, 14, fy + 20, 100, 70, fy + 11);
          lit(g, 142, fy + 20, 100, 70, fy + 29);
          for (const ax of [98, 226]) {
            w.fillStyle = "#e2e2de";
            w.fillRect(ax, fy + 70, 20, 15);
            w.fillStyle = "#a9acad";
            w.beginPath();
            w.arc(ax + 7, fy + 77.5, 5, 0, 7);
            w.fill();
          }
          w.fillStyle = "#c8c8c4";
          w.fillRect(10, fy + 12, 112, 0.9);
          w.fillRect(136, fy + 12, 112, 0.9);
          // 上の階のベランダの床の影
          let sh = w.createLinearGradient(0, fy, 0, fy + 12);
          sh.addColorStop(0, "rgba(0,0,0,0.45)");
          sh.addColorStop(1, "rgba(0,0,0,0)");
          w.fillStyle = sh;
          w.fillRect(0, fy, S, 12);
          // 手すり(半透明のパネルと、上の笠木・たての柱)
          w.fillStyle = "rgba(150,158,166,0.9)";
          w.fillRect(0, fy + 84, S, 30);
          sh = w.createLinearGradient(0, fy + 84, 0, fy + 114);
          sh.addColorStop(0, "rgba(255,255,255,0.22)");
          sh.addColorStop(1, "rgba(0,0,0,0.12)");
          w.fillStyle = sh;
          w.fillRect(0, fy + 84, S, 30);
          w.fillStyle = "rgba(255,255,255,0.3)";
          for (let x = 4; x < S; x += 9) w.fillRect(x, fy + 86, 0.8, 27);
          w.fillStyle = "#eeeeea";
          w.fillRect(0, fy + 82.5, S, 2.2);
          w.fillStyle = "#dcdad4";
          w.fillRect(0, fy + 114, S, 14);
          w.fillStyle = "rgba(0,0,0,0.25)";
          w.fillRect(0, fy + 126.4, S, 1.6);
          for (let x = 30; x < S; x += 60) {
            const sg = w.createLinearGradient(0, fy + 116, 0, fy + 128);
            sg.addColorStop(0, "rgba(60,58,52,0.2)");
            sg.addColorStop(1, "rgba(60,58,52,0)");
            w.fillStyle = sg;
            w.fillRect(x + hash(x + fy) * 20, fy + 116, 1.6, 12);
          }
          w.fillStyle = "#f6f5f2";
          w.fillRect(0, fy, 8, 128);
          w.fillRect(124, fy, 10, 128);
        }
      }),
      // オフィス・商業: 6m×2階(8m)。ガラスのカーテンウォールと、階ごとの帯
      mk((w, g) => {
        glass(w, 0, 0, S, S, "#9db6cc", "#4a6074");
        for (const fy of [0, 128]) {
          const gr = w.createLinearGradient(0, fy, S, fy + 90);
          gr.addColorStop(0, "rgba(255,255,255,0.22)");
          gr.addColorStop(0.5, "rgba(255,255,255,0)");
          gr.addColorStop(1, "rgba(255,255,255,0.12)");
          w.fillStyle = gr;
          w.fillRect(0, fy, S, 98);
          w.fillStyle = "#c9ccd0";
          w.fillRect(0, fy + 98, S, 30);
          for (let x = 30; x < S; x += 64) {
            // ブラインド(窓ごとに下ろし具合が違う)と、たての方立て・その影
            if (hash(x * 3 + fy) < 0.7) {
              const bh = 20 + hash(x + fy * 7) * 70;
              w.fillStyle = "rgba(232,232,226,0.55)";
              w.fillRect(x - 28, fy + 2, 60, bh);
              w.fillStyle = "rgba(0,0,0,0.08)";
              for (let q = fy + 2; q < fy + 2 + bh; q += 1.8) w.fillRect(x - 28, q, 60, 0.5);
            }
            w.fillStyle = "#4d565f";
            w.fillRect(x, fy, 4, 98);
            w.fillStyle = "rgba(255,255,255,0.35)";
            w.fillRect(x, fy, 0.8, 98);
            w.fillStyle = "rgba(0,0,0,0.25)";
            w.fillRect(x + 4, fy, 2, 98);
            w.fillStyle = "rgba(0,0,0,0.3)";
            w.fillRect(x - 30, fy + 48, 64, 1);
            lit(g, x - 26, fy + 6, 56, 88, x + fy * 5);
          }
          // 階のさかいの帯の影と目地
          w.fillStyle = "rgba(0,0,0,0.3)";
          w.fillRect(0, fy + 98, S, 2);
          w.fillStyle = "rgba(255,255,255,0.25)";
          w.fillRect(0, fy + 126.5, S, 1.5);
          for (let x = 0; x < S; x += 32) (w.fillStyle = "rgba(0,0,0,0.12)"), w.fillRect(x, fy + 100, 0.7, 28);
        }
      }),
      // タワーマンション: 7.2m×2階(6m)。暗い色の外壁、床から天井までのガラス、ガラスの手すりのバルコニー
      mk((w, g) => {
        w.fillStyle = "#6f7378";
        w.fillRect(0, 0, S, S);
        grime(w, 8, 0.03);
        for (const fy of [0, 128]) {
          glass(w, 10, fy + 10, 236, 104, "#a6bccd", "#2e3d4c");
          for (const x of [10, 70, 128, 186]) lit(g, x, fy + 12, 56, 100, x * 5 + fy);
          // カーテンと、室内の影
          for (let q = 0; q < 4; q++) {
            const x = 12 + q * 59;
            if (hash(q * 7 + fy) < 0.6) (w.fillStyle = ["rgba(236,232,222,0.85)", "rgba(210,216,222,0.85)", "rgba(226,214,200,0.85)"][Math.floor(hash(q + fy * 3) * 3)]), w.fillRect(x, fy + 10, 10 + hash(q * 13 + fy) * 18, 104);
          }
          w.fillStyle = "#3a3e44";
          for (const x of [68, 127, 186]) w.fillRect(x, fy + 10, 2.2, 104); // サッシ
          let sh = w.createLinearGradient(0, fy + 10, 0, fy + 24);
          sh.addColorStop(0, "rgba(0,0,0,0.5)");
          sh.addColorStop(1, "rgba(0,0,0,0)");
          w.fillStyle = sh;
          w.fillRect(10, fy + 10, 236, 14);
          // ガラスの手すり(うす青)と、上の笠木
          w.fillStyle = "rgba(170,205,225,0.42)";
          w.fillRect(0, fy + 74, S, 42);
          w.fillStyle = "rgba(255,255,255,0.5)";
          w.fillRect(0, fy + 73, S, 1.6);
          for (let x = 0; x < S; x += 42) (w.fillStyle = "rgba(60,66,72,0.8)"), w.fillRect(x, fy + 74, 1.2, 42);
          // 床の板(白い線)と影
          w.fillStyle = "#e6e6e2";
          w.fillRect(0, fy + 116, S, 9);
          w.fillStyle = "rgba(0,0,0,0.35)";
          w.fillRect(0, fy + 125, S, 3);
          w.fillStyle = "#7a7e84";
          w.fillRect(0, fy, 8, 128); // 柱(屋根の色にも使う)
        }
      }),
      // 商業ビル(雑居ビル): 6m×2階(7m)。タイルの壁、四角い窓、階ごとの看板の帯、そで看板
      mk((w, g) => {
        w.fillStyle = "#d6d0c4";
        w.fillRect(0, 0, S, S);
        for (let y = 0; y < S; y += 4) (w.fillStyle = "rgba(0,0,0,0.06)"), w.fillRect(0, y, S, 0.5);
        for (let x = 0; x < S; x += 8) (w.fillStyle = "rgba(0,0,0,0.045)"), w.fillRect(x, 0, 0.5, S);
        grime(w, 18, 0.06);
        for (const fy of [0, 128]) {
          for (const x of [14, 99, 184]) {
            win(w, x, fy + 34, 58, 50, { panes: 2, blind: true, top: "#9fb4c6", bot: "#33414f" });
            lit(g, x, fy + 34, 58, 50, x * 3 + fy);
          }
          // 階のさかい: タイルの押し縁と、その下の影(看板は、部品で付ける)
          w.fillStyle = "rgba(255,255,255,0.22)";
          w.fillRect(0, fy + 95, S, 1.4);
          w.fillStyle = "rgba(0,0,0,0.2)";
          w.fillRect(0, fy + 96.4, S, 1.2);
        }
      }),
      // 戸建て(黒い外壁の今風の家): 7m×2階(6.4m)。たてのすじの金属の壁と、細長い窓
      mk((w, g) => {
        w.fillStyle = "#3c3e42";
        w.fillRect(0, 0, S, S);
        for (let x = 0; x < S; x += 6) (w.fillStyle = "rgba(255,255,255,0.05)"), w.fillRect(x, 0, 1, S), (w.fillStyle = "rgba(0,0,0,0.18)"), w.fillRect(x + 1, 0, 0.6, S);
        grime(w, 10, 0.04);
        for (const fy of [0, 128]) {
          win(w, 30, fy + 30, 26, 70, { panes: 1, frame: "#1c1d1f" });
          win(w, 110, fy + 44, 96, 34, { panes: 3, frame: "#1c1d1f" });
          lit(g, 30, fy + 30, 26, 70, fy + 1);
          lit(g, 110, fy + 44, 96, 34, fy + 9);
          w.fillStyle = "rgba(0,0,0,0.25)";
          w.fillRect(0, fy + 126, S, 1.4);
        }
        pipe(w, 246);
      }),
    ];
  }

  function buildMats() {
    const THREE = T();
    // 壁: 8×8 個の窓。いくつかは明かりがついている(光る分は別の絵に描く)
    const N = 8, S = 256, c = S / N;
    const wall = document.createElement("canvas"), glow = document.createElement("canvas");
    wall.width = wall.height = glow.width = glow.height = S;
    const w = wall.getContext("2d"), g = glow.getContext("2d");
    w.fillStyle = "#c9ccd2";
    w.fillRect(0, 0, S, S);
    g.fillStyle = "#000";
    g.fillRect(0, 0, S, S);
    for (let i = 0; i < N; i++)
      for (let j = 0; j < N; j++) {
        const lit = hash(i * 31 + j * 17 + 5) < 0.42;
        const x = i * c + c * 0.2, y = j * c + c * 0.22, ww = c * 0.6, hh = c * 0.5;
        w.fillStyle = lit ? "#f2e2b0" : "#232a36";
        w.fillRect(x, y, ww, hh);
        if (lit) {
          g.fillStyle = hash(i * 7 + j * 3) < 0.25 ? "#bcd6ff" : "#ffd98a";
          g.fillRect(x, y, ww, hh);
        }
      }
    const tex = (cv) => {
      const t = new THREE.CanvasTexture(cv);
      t.wrapS = t.wrapT = THREE.RepeatWrapping;
      t.encoding = THREE.sRGBEncoding;
      t.anisotropy = 4;
      return t;
    };
    // 道: 両端の白線と、真ん中の破線
    const rd = document.createElement("canvas");
    rd.width = 64;
    rd.height = 256;
    const r = rd.getContext("2d");
    r.fillStyle = "#2b2e33";
    r.fillRect(0, 0, 64, 256);
    for (let i = 0; i < 500; i++) {
      r.fillStyle = `rgba(255,255,255,${0.02 + hash(i) * 0.04})`;
      r.fillRect(hash(i + 900) * 64, hash(i + 1800) * 256, 1, 1);
    }
    r.fillStyle = "#d8dadd";
    r.fillRect(3, 0, 2, 256);
    r.fillRect(59, 0, 2, 256);
    r.fillStyle = "#e9c84a";
    r.fillRect(31, 0, 2, 128);
    mats = {
      bld: new THREE.MeshLambertMaterial({ map: tex(wall), emissiveMap: tex(glow), emissive: 0xffffff, emissiveIntensity: 0.85, vertexColors: true }),
      road: roadFade(new THREE.MeshLambertMaterial({ map: tex(rd), vertexColors: true })),
      area: Xing.holeMat(new THREE.MeshLambertMaterial({ vertexColors: true, side: THREE.DoubleSide })),
      pcol: new THREE.MeshLambertMaterial({ vertexColors: true }),
      fac: facadeMats(tex),
    };
  }

  // ---------- 1枚ぶんの街を作る ----------
  // 実物の建物: 読み込めたら、建物ごとに地面からばねのように立ち上がる(急にパッと出ない)。
  // anc = 建物の中心x・足もとy・中心z・出はじめる時刻(秒)。頂点シェーダーで高さを 0→1 に伸ばす
  // uG3: Googleの3Dと組み合わせるとき。自分の位置(x,z)と、きれいな建物を立てる範囲(ここまで全部 / ここから先は無し)。w=0 なら使わない
  const popU = { uPopT: { value: 0 }, uG3: { value: null }, uShops: { value: null } };
  // 道・木・電柱など: Googleの3Dと組み合わせるときは、近くだけ描く(遠くは Google の街にまかせる)
  const clipU = { uClip: { value: 1e9 } };
  function clipMat(m) {
    if (!m || !(m.isMeshLambertMaterial || m.isMeshStandardMaterial) || m.onBeforeCompile !== T().Material.prototype.onBeforeCompile) return m;
    m.onBeforeCompile = (sh) => {
      sh.uniforms.uClip = clipU.uClip;
      sh.fragmentShader = "uniform float uClip;\n" + sh.fragmentShader.replace("#include <clipping_planes_fragment>", "if (length(vViewPosition) > uClip) discard;\n#include <clipping_planes_fragment>");
    };
    m.customProgramCacheKey = () => "clip";
    return m;
  }
  function popMat(m, photo) {
    m.onBeforeCompile = (sh) => {
      sh.uniforms.uPopT = popU.uPopT;
      if (!popU.uG3.value) popU.uG3.value = new (T().Vector4)(0, 0, 0, 0);
      sh.uniforms.uG3 = popU.uG3;
      sh.uniforms.uShops = popU.uShops;
      sh.vertexShader = "attribute vec4 anc;\nuniform float uPopT;\nuniform vec4 uG3;\nuniform vec3 uShops[16];\n" + sh.vertexShader.replace("#include <begin_vertex>", `#include <begin_vertex>
        float popT = clamp((uPopT - anc.w) / 0.95, 0.0, 1.0);
        float popK = popT >= 1.0 ? 1.0 : (popT <= 0.0 ? 0.0 : 1.0 - exp(-6.0 * popT) * cos(8.0 * popT));
        // Googleの3Dと組み合わせるとき: 建物ごとに、近くのものだけ立てる
        if (uG3.w > 0.0) popK *= 1.0 - smoothstep(uG3.z, uG3.w, distance(anc.xz, uG3.xy));
        // 店や施設を専用の形で建てた場所では、もとの建物(その敷地に中心があるもの)は出さない
        for (int si = 0; si < 16; si++) if (uShops[si].z > 0.0 && distance(anc.xz, uShops[si].xy) < uShops[si].z) popK = 0.0;
        transformed.y = anc.y + (transformed.y - anc.y) * popK - (1.0 - min(popK, 1.0)) * 1.5;`);
      // 壁の写真は暗く写っていることが多いので、少し明るく起こす。起こすのは写真の色だけで、時間帯の色(夕方・夜に暗くする色)はそのあとに掛ける
      // (前は掛けたあとに起こしていたので、夜に暗くした分が起こしで打ち消され、夜でも白い壁が昼のように明るかった)
      if (photo) sh.fragmentShader = sh.fragmentShader.replace("#include <map_fragment>", "#include <map_fragment>\n vec3 photoBase = pow(max(sampledDiffuseColor.rgb, vec3(0.0)), vec3(0.78)) * 1.12;\n diffuseColor.rgb = photoBase * diffuse;");
    };
    m.customProgramCacheKey = () => "pop4" + (photo ? 1 : 0);
    return m;
  }
  // 実物の建物の壁と屋根の写真(PLATEAU のテクスチャ)。写真は光の当たり方まで写っているので、ライトでは照らさず写真の色のまま。
  // ただし太陽の影だけは落とす: 太陽に背を向けた面と、ほかの建物・木・電柱の影の所を暗くする
  // (前は影がまったく落ちず、どの面も日なたと同じ明るさで、切り絵を立てたように平らに見えた)。
  // 影の地図は自分のまわり160m四方だけなので、ほかの物の影は約60〜95mで、なめらかに消す(太陽に背を向けた面は、遠くでも暗いまま)
  const photoShadeU = { value: 0.42 }; // 影の所を暗くする割合(時間帯で変える。setTime)
  // 地面の、影の所に残る光(空からの光だけになった明るさ。赤・緑・青)。道の面の影と同じ濃さにする(時間帯で変える。setTime)
  const GROUND_SKY = { day: [0.42, 0.48, 0.56], dusk: [0.565, 0.604, 0.727], night: [0.78, 0.8, 0.84] };
  const groundSkyU = { value: GROUND_SKY.day.slice() };
  // 近くの舗装に掛ける色。夕方の道は、低い太陽の色に染まって見える(写真の地面は、うすくしか染めていない)ので、近くだけ道にそろえる
  const GROUND_NEAR = { day: [1, 1, 1], dusk: [0.85, 0.67, 0.64], night: [0.8, 0.84, 0.96] };
  const groundNearU = { value: GROUND_NEAR.day.slice() };
  // 夕方と夜の街灯の光。写真の壁と地面の写真は、ライトで照らさない材質(昼の光まで写真に写っている)なので、
  // 近くの街灯(NLW 本)の位置を材質へ渡して、灯具に近い所だけ、電球色の光で写真の色を見せる(ほかは暗いまま)。
  // 灯具の位置は、カメラの少し先に近い順。遠いものは強さをなめらかに0へ(入れかわりで、ぱっと変わらない)
  // 道・壁・選手・車・人・木など、ライトで照らす材質は、three.js のライトの計算そのものに街灯を足す(lampInit)。
  // 下を通ると、光が体や車体の上を流れて見える。(前は、道の上に光の絵の円い板を置くだけだった。
  // 平らな板なので、道が少しでも盛り上がるとそこでまっすぐ切れ、上を通る選手や車は暗いままだった)
  const NLW = 10;
  // 昼は、この計算をシェーダーに組み込まない(昼の速さを変えないため)。組み込むかどうかの印は、光らない点のライト lights.lamp:
  // 夕方と夜だけ見える物にする → three.js が数えるライトの数(NUM_POINT_LIGHTS)が 1 になり、材質が自動で「街灯あり」に作り直される。
  // (この画面では、本物の点のライトは使わない。使うときは、下の lampInit で消している計算を戻すこと)
  const lampU = { uLampW: { value: null } }; // [0〜NLW-1]: xyz=灯具の位置(街の中)、w=強さ。[NLW].x: 全体の強さ
  const LAMP_GLSL = `uniform vec4 uLampW[${NLW + 1}];
    // 灯具から、この点へ届く光の強さ。dl: 入=灯具までの向き(m) 出=長さを1にした向き。
    // 本物のLEDの街灯と同じで、下だけを照らす(灯具より上の階の壁や窓には、ほとんど届かない)
    float lampAmt(float w, inout vec3 dl) {
      float d2 = dot(dl, dl);
      if (d2 > 900.0) return 0.0; // 30mより遠い灯具は、ほとんど届かないので計算しない(24〜30mで、なめらかに0へ)
      dl *= inversesqrt(d2 + 1e-3);
      return w * (0.03 + 0.97 * smoothstep(-0.05, 0.42, dl.y)) / (1.0 + d2 / 42.0) * (1.0 - smoothstep(600.0, 900.0, d2));
    }
    // 写真の壁と地面(ライトで照らさない材質)で使う: 街灯で見える割合(0〜1)
    float lampLit(vec3 wp, vec3 n) {
      float lit = 0.0;
      for (int i = 0; i < ${NLW}; i++) {
        vec3 dl = uLampW[i].xyz - wp;
        float a = lampAmt(uLampW[i].w, dl);
        lit += a * (0.08 + 0.92 * max(dot(n, dl), 0.0));
      }
      return clamp(lit * 1.7 * uLampW[${NLW}].x, 0.0, 1.0);
    }`;
  // ライトの計算の終わりに足す分。つやのある面では、灯具の小さな映り込みも出る
  // (とても なめらかな面では、点のように強く光ってちらつくので、ここだけ少しざらつかせて、ぼんやりした光にする)
  const LAMP_LIGHT = `#if defined( RE_Direct )
    {
      vec3 lmP = cameraPosition - vViewPosition * mat3(viewMatrix); // この点の、街の中の位置
      vec3 lmS = reflectedLight.directSpecular;
      float lmA = 0.0;
      #ifdef STANDARD
        float lmR = material.roughness;
        material.roughness = max(lmR, 0.3);
        #ifdef USE_CLEARCOAT
          float lmC = material.clearcoatRoughness;
          vec3 lmV = clearcoatSpecular;
          material.clearcoatRoughness = max(lmC, 0.25);
        #endif
      #endif
      for (int i = 0; i < ${NLW}; i++) {
        vec3 dl = uLampW[i].xyz - lmP;
        float a = lampAmt(uLampW[i].w, dl) * uLampW[${NLW}].x;
        if (a < 0.002) continue;
        directLight.direction = mat3(viewMatrix) * dl;
        directLight.color = vec3(1.0, 0.88, 0.7) * (a * 4.4);
        directLight.visible = true;
        RE_Direct(directLight, geometry, material, reflectedLight);
        lmA += a;
      }
      reflectedLight.indirectDiffuse += material.diffuseColor * vec3(1.0, 0.88, 0.7) * (lmA * 0.11);
      // 映り込みは明るさに上限をつける(窓ガラスに映った灯具が、白くとんで大きくにじまないように)
      reflectedLight.directSpecular = lmS + min(reflectedLight.directSpecular - lmS, vec3(0.4));
      #ifdef STANDARD
        material.roughness = lmR;
        #ifdef USE_CLEARCOAT
          material.clearcoatRoughness = lmC;
          clearcoatSpecular = lmV + min(clearcoatSpecular - lmV, vec3(0.6));
        #endif
      #endif
    }
  #endif
  `;
  const lampObjs = new Set(); // 街灯の灯具の点(にじむ光)。区画を作るときに入れる
  let lampAll = [], lampT = 0;
  const lampSel = [];
  // 灯具の位置の入れ物を作り、three.js のライトの計算に街灯を足す。どの材質を描くよりも前に、1回だけ呼ぶ(init3D)
  function lampInit() {
    if (lampU.uLampW.value) return;
    const { ShaderChunk: C, ShaderLib: L, Vector4 } = T();
    lampU.uLampW.value = Array.from({ length: NLW + 1 }, (_, i) => new Vector4(0, i < NLW ? -1e4 : 0, 0, 0));
    // (材質ごとに値の入れ物は写されるが、中の Vector4 は同じ物を指すので、ここの値を変えれば全部に届く)
    for (const k of ["lambert", "phong", "standard", "physical"]) L[k].uniforms.uLampW = { value: lampU.uLampW.value };
    const on = (code) => "#if NUM_POINT_LIGHTS > 0\n" + code + "\n#endif\n";
    C.lights_pars_begin = on(LAMP_GLSL) + C.lights_pars_begin;
    C.lights_fragment_begin = C.lights_fragment_begin.replace("#if ( NUM_POINT_LIGHTS > 0 ) && defined( RE_Direct )", "#if 0"); // 印のライトは、光らせない
    C.lights_fragment_end = on(LAMP_LIGHT) + C.lights_fragment_end;
  }
  function lampsUpdate(real, cam) {
    lampInit();
    const k = WD ? 0 : timeMode === "night" ? 1 : timeMode === "dusk" ? 0.5 : 0, uL = lampU.uLampW.value;
    uL[NLW].x = k;
    if (!k) return;
    // 灯具の位置を集め直す(0.7秒ごと)。街から外れたままの物は、約15秒で名簿から消す
    if ((lampT -= real) <= 0) {
      lampT = 0.7;
      const lp = [];
      for (const o of lampObjs) {
        let q = o, vis = o.visible;
        while (q.parent) (q = q.parent), (vis = vis && q.visible);
        if (q !== scene) {
          if ((o.userData.gone = (o.userData.gone || 0) + 1) > 20) lampObjs.delete(o);
          continue;
        }
        o.userData.gone = 0;
        if (!vis) continue;
        o.updateWorldMatrix(true, false);
        const a = o.geometry.attributes.position.array, e = o.matrixWorld.elements;
        for (let i = 0; i + 2 < a.length; i += 3) lp.push(e[0] * a[i] + e[4] * a[i + 1] + e[8] * a[i + 2] + e[12], e[1] * a[i] + e[5] * a[i + 1] + e[9] * a[i + 2] + e[13], e[2] * a[i] + e[6] * a[i + 1] + e[10] * a[i + 2] + e[14]);
      }
      lampAll = lp;
    }
    const ss = (a, b, x) => {
      const t = Math.min(1, Math.max(0, (x - a) / (b - a)));
      return t * t * (3 - 2 * t);
    };
    const el = cam.matrixWorld.elements, fx = -el[8], fz = -el[10], fl = Math.hypot(fx, fz) || 1;
    const ox = el[12] + (fx / fl) * 18, oz = el[14] + (fz / fl) * 18;
    lampSel.length = 0;
    for (let i = 0; i + 2 < lampAll.length; i += 3) {
      const d = Math.hypot(lampAll[i] - ox, lampAll[i + 2] - oz);
      if (d < 80) lampSel.push(d, i);
    }
    for (let j = 0; j < NLW; j++) {
      let best = -1;
      for (let q = j * 2; q < lampSel.length; q += 2) if (best < 0 || lampSel[q] < lampSel[best]) best = q;
      if (best < 0) {
        uL[j].set(0, -1e4, 0, 0);
        continue;
      }
      const d = lampSel[best], i = lampSel[best + 1];
      (lampSel[best] = lampSel[j * 2]), (lampSel[best + 1] = lampSel[j * 2 + 1]), (lampSel[j * 2] = d), (lampSel[j * 2 + 1] = i);
      uL[j].set(lampAll[i], lampAll[i + 1], lampAll[i + 2], 1 - ss(55, 78, d));
    }
    // NLW 本より多いときは、選んだ中でいちばん遠いあたりを弱めて、次の1本との入れかわりを目立たなくする
    if (lampSel.length > NLW * 2) {
      const dn = lampSel[NLW * 2 - 2];
      let nx = 1e9;
      for (let q = NLW * 2; q < lampSel.length; q += 2) nx = Math.min(nx, lampSel[q]);
      const edge = (dn + nx) / 2;
      for (let j = 0; j < NLW; j++) uL[j].w *= 1 - ss(edge - 10, edge, lampSel[j * 2]);
    }
  }
  // 写真の壁を近くで大きく引きのばす所(写真の1目が画面の約3画素より大きい所)だけ、3次の引きのばしで描く。
  // 写真は 1mあたり約3〜5目と荒く、道ばたの建物は 8〜15m の近さで1目が十数画素に広がる。
  // ふつうの引きのばし(となりの目と直線で混ぜる)では、窓や柱のふちが太くぼやけていた。
  // 3次の引きのばしは、ふちの手前と先を少し強めて混ぜるので、窓や柱のふちがくっきりする(重みは少し強めの -0.75。混ぜて5回、そのまま4回読む)。
  // ただし、混ぜた色は、まわりの4目の色の範囲に収める(収めないと、黒っぽい所の白い柱などのまわりに、黒いふちが出た)。
  // 遠くと、写真の目が画素より細かい所は、前のまま1回だけ読む。WebGL2 だけ(古い WebGL1 では前のまま)
  const PHOTO_SHARP_GLSL = `#if __VERSION__ >= 300
    vec4 photoSharp(vec4 c0) {
      vec2 tsz = vec2(textureSize(map, 0)), tp = vUv * tsz, gx = dFdx(tp), gy = dFdy(tp);
      float k = 1.0 - smoothstep(0.35, 0.8, sqrt(max(dot(gx, gx), dot(gy, gy)))); // 画素あたりの写真の目の数で決める
      if (k <= 0.0) return c0;
      const float A = -0.75;
      vec2 sp = tp - 0.5, f = fract(sp), tc = sp - f + 0.5;
      vec2 w0 = A * f * (1.0 - f) * (1.0 - f), w3 = A * f * f * (1.0 - f), w1 = ((A + 2.0) * f - (A + 3.0)) * f * f + 1.0;
      vec2 w12 = 1.0 - w0 - w3, t12 = (tc + (w12 - w1) / w12) / tsz, t0 = (tc - 1.0) / tsz, t3 = (tc + 2.0) / tsz;
      vec4 c = textureLod(map, vec2(t12.x, t0.y), 0.0) * (w12.x * w0.y) + textureLod(map, vec2(t0.x, t12.y), 0.0) * (w0.x * w12.y)
        + textureLod(map, t12, 0.0) * (w12.x * w12.y) + textureLod(map, vec2(t3.x, t12.y), 0.0) * (w3.x * w12.y) + textureLod(map, vec2(t12.x, t3.y), 0.0) * (w12.x * w3.y);
      float ws = w12.x * (w0.y + w12.y + w3.y) + (w0.x + w3.x) * w12.y;
      ivec2 i0 = ivec2(sp - f), mx = textureSize(map, 0) - 1;
      vec4 q0 = texelFetch(map, clamp(i0, ivec2(0), mx), 0), q1 = texelFetch(map, clamp(i0 + ivec2(1, 0), ivec2(0), mx), 0);
      vec4 q2 = texelFetch(map, clamp(i0 + ivec2(0, 1), ivec2(0), mx), 0), q3 = texelFetch(map, clamp(i0 + ivec2(1, 1), ivec2(0), mx), 0);
      return mix(c0, clamp(c / ws, min(min(q0, q1), min(q2, q3)), max(max(q0, q1), max(q2, q3))), k);
    }
    #endif`;
  function photoWallMat(tx) {
    const THREE = T();
    lampInit();
    const m = popMat(new THREE.MeshLambertMaterial({ map: tx, color: photoTint }), true);
    const pop = m.onBeforeCompile;
    m.onBeforeCompile = (sh, r) => {
      pop(sh, r);
      sh.uniforms.uPhotoShade = photoShadeU;
      Object.assign(sh.uniforms, lampU);
      sh.vertexShader = "varying vec3 vLampP;\nvarying vec3 vLampN;\n" + sh.vertexShader.replace("#include <project_vertex>", "#include <project_vertex>\nvLampP = (modelMatrix * vec4(transformed, 1.0)).xyz;\nvLampN = mat3(modelMatrix) * objectNormal;");
      sh.fragmentShader = ("uniform float uPhotoShade;\nvarying vec3 vLampP;\nvarying vec3 vLampN;\n" + sh.fragmentShader)
        .replace("void main() {", PHOTO_SHARP_GLSL + "\nvoid main() {")
        .replace("vec3 photoBase = pow(", "\n#if __VERSION__ >= 300\n sampledDiffuseColor = photoSharp(sampledDiffuseColor);\n#endif\n vec3 photoBase = pow(")
        .replace("#include <shadowmap_pars_fragment>", "#include <shadowmap_pars_fragment>\n#include <shadowmask_pars_fragment>").replace(
        "vec3 outgoingLight = reflectedLight.directDiffuse + reflectedLight.indirectDiffuse + totalEmissiveRadiance;",
        `float sunLit = 1.0;
        #if NUM_DIR_LIGHTS > 0
          sunLit = smoothstep(-0.04, 0.16, dot(normal, directionalLights[0].direction));
        #endif
        sunLit *= mix(getShadowMask(), 1.0, smoothstep(60.0, 95.0, length(vViewPosition)));
        vec3 outgoingLight = diffuseColor.rgb * (1.0 - uPhotoShade * (1.0 - sunLit));
        // 夕方と夜: 街灯に近い所だけ、写真の色を電球色の光で見せる
        #if NUM_POINT_LIGHTS > 0
          outgoingLight = mix(outgoingLight, photoBase * vec3(1.0, 0.9, 0.74) * 0.6, lampLit(vLampP, normalize(vLampN + vec3(0.0, 1e-4, 0.0))));
        #endif`
      );
    };
    m.customProgramCacheKey = () => "photoWall4";
    return m;
  }
  // 外壁の材質: 1階には専用の絵(入口・店)を貼り、窓ガラスには空を映す(見る角度が浅いほど強く映る)
  // uAmb: 壁と部品が、まわりの景色(映り込みの絵)から受ける光の割合。空からの光(lights.hemi)と同じ物を2回数えていて、日かげの壁が明るすぎた分を減らす
  const facU = { uZen: { value: null }, uHor: { value: null }, uRefl: { value: 1 }, uAmb: { value: 0.4 } };
  // 写真の街(PV)と共有する値: 使っている写真3枚の、撮った場所と向き(p: 世界の座標)・距離の絵(d)・小さくぼかした写真(s)・重み(k)
  // on>0 のコマだけ、建物の細部を写真に合わせる(写真がしっかり貼れる壁の細部は消し、壁の色を写真の色に寄せる)。on は写真全体の出具合
  const pvU = { on: { value: 0 }, m: { value: 0.0026 }, p: [{ value: null }, { value: null }, { value: null }], d: [{ value: null }, { value: null }, { value: null }], s: [{ value: null }, { value: null }, { value: null }], k: { value: null } };
  function pvUinit() {
    const THREE = T();
    if (!pvU.k.value) {
      pvU.k.value = new THREE.Vector3();
      for (const u of pvU.p) u.value = new THREE.Vector4();
    }
  }
  // シェーダーで使う、写真の見え方の計算(PV の写真の重ね方と同じ決まり)。頂点シェーダー用
  const PV_GLSL = `
    uniform float uPvOn; uniform vec4 uPp0; uniform vec4 uPp1; uniform vec4 uPp2; uniform samplerCube uPd0; uniform samplerCube uPd1; uniform samplerCube uPd2;
    uniform sampler2D uPs0; uniform sampler2D uPs1; uniform sampler2D uPs2; uniform vec3 uPk; uniform float uPm;
    #if __VERSION__ >= 300
      #define pvCube texture
    #else
      #define pvCube textureCube
    #endif
    // 写真を撮った場所から、点 p が見えているか(距離の絵とくらべる)。0〜1
    float pvSeen(vec4 c, samplerCube dm, vec3 p, float slack) {
      vec3 v = p - c.xyz;
      float dist = length(v);
      vec4 e = pvCube(dm, v);
      float hitD = (e.r + e.g / 255.0) * 800.0;
      return clamp((hitD + 2.2 + dist * 0.05 + slack - dist) / 1.4, 0.0, 1.0);
    }
    // 壁の細部の場所 p(外向き n)に、写真がどれくらいしっかり貼られるか
    float pvVis(vec4 c, samplerCube dm, vec3 p, vec3 n) {
      vec3 v = p - c.xyz;
      float dist = length(v);
      vec3 d = v / dist;
      float gz = -dot(n, d);
      vec3 vc = p - cameraPosition;
      float dc = length(vc);
      // カメラの近くで写真が引きのばされてぼやける所(写真の1目が画面の高さの約1/330より大きい所)は、写真より部品を見せる。
      // 写真を重ねる側(PV の材質)と同じ決まり。1目の大きさは、撮った場所・カメラから面を見る角度もふくめた平均
      float gc = max(abs(dot(n, vc / dc)), 0.08);
      float scr = uPm * dist / max(dc, 0.3) * sqrt(gc / max(gz, 0.08));
      return pvSeen(c, dm, p, 0.0) * clamp((gz - 0.22) / 0.22, 0.0, 1.0) * clamp((60.0 - dist) / 22.0, 0.0, 1.0) * smoothstep(-0.1, 0.35, dot(vc / dc, d)) * (1.0 - smoothstep(1.0 / 330.0, 1.0 / 150.0, scr));
    }
    float pvVisAll(vec3 p, vec3 n) {
      float v = 0.0;
      if (uPk.x > 0.002) v = max(v, uPk.x * pvVis(uPp0, uPd0, p, n));
      if (uPk.y > 0.002) v = max(v, uPk.y * pvVis(uPp1, uPd1, p, n));
      if (uPk.z > 0.002) v = max(v, uPk.z * pvVis(uPp2, uPd2, p, n));
      return v * uPvOn;
    }
    // 建物の色の見当: 写真を撮った場所から、建物(中心 p)の方向の、ぼかした写真の色。w = 使ってよい度合い
    vec4 pvTone(vec4 c, sampler2D sm, samplerCube dm, vec3 p) {
      vec3 v = p - c.xyz;
      float dist = length(v);
      vec3 d = v / dist;
      float yaw = atan(d.x, -d.z) - c.w;
      vec3 col = texture2D(sm, vec2(yaw / 6.2831853 + 0.5, 0.5 + asin(clamp(d.y, -1.0, 1.0)) / 3.14159265)).rgb;
      // 建物の中心は壁の奥なので、手前の面までの距離が「中心までの距離 - 14m」より近ければ、別の物に隠れている
      float w = clamp((70.0 - dist) / 25.0, 0.0, 1.0) * pvSeen(c, dm, p, 14.0);
      // 空や木の色(青っぽく明るい・緑が強い)は、壁の色として使わない
      float lum = dot(col, vec3(0.3, 0.59, 0.11));
      w *= 1.0 - smoothstep(0.66, 0.82, lum) * step(col.r, col.b);
      w *= 1.0 - smoothstep(0.04, 0.12, col.g - max(col.r, col.b));
      return vec4(col * w, w);
    }
    // 3枚の写真の重みで混ぜた、建物の色の見当(rgb)と、使ってよい度合い(a)
    vec4 pvToneAll(vec3 p) {
      vec4 t = vec4(0.0);
      if (uPk.x > 0.002) t += pvTone(uPp0, uPs0, uPd0, p) * uPk.x;
      if (uPk.y > 0.002) t += pvTone(uPp1, uPs1, uPd1, p) * uPk.y;
      if (uPk.z > 0.002) t += pvTone(uPp2, uPs2, uPd2, p) * uPk.z;
      return t.a > 0.01 ? vec4(t.rgb / t.a, min(1.0, t.a) * uPvOn) : vec4(0.0);
    }
`;
  const pvUniforms = () => ({ uPvOn: pvU.on, uPp0: pvU.p[0], uPp1: pvU.p[1], uPp2: pvU.p[2], uPd0: pvU.d[0], uPd1: pvU.d[1], uPd2: pvU.d[2], uPs0: pvU.s[0], uPs1: pvU.s[1], uPs2: pvU.s[2], uPk: pvU.k, uPm: pvU.m });
  // 模様の線(antialias つき)。x の整数の所に、太さ th(0〜0.5)の線。細かすぎて見分けられない所は、平均の濃さにならす
  const LINE_GLSL = `
    float fLine(float x, float th) {
      float f = fwidth(x);
      float d = abs(fract(x) - 0.5);
      float l = smoothstep(0.5 - th - f, 0.5 - th + f, d);
      return mix(l, th * 2.0, smoothstep(0.25, 0.6, f));
    }
    float fHash(vec2 p) { return fract(sin(dot(p, vec2(12.9898, 78.233))) * 43758.5453); }
    float fNoise(vec2 p) {
      vec2 i = floor(p), f = fract(p);
      f = f * f * (3.0 - 2.0 * f);
      return mix(mix(fHash(i), fHash(i + vec2(1.0, 0.0)), f.x), mix(fHash(i + vec2(0.0, 1.0)), fHash(i + vec2(1.0, 1.0)), f.x), f.y);
    }`;
  function facMat(m) {
    const THREE = T(), f = m.userData.fac;
    if (!facU.uZen.value) (facU.uZen.value = new THREE.Color(0x3f7fd0)), (facU.uHor.value = new THREE.Color(0xd6e4f0));
    pvUinit();
    popMat(m);
    const pop = m.onBeforeCompile;
    m.onBeforeCompile = (sh) => {
      pop(sh);
      Object.assign(sh.uniforms, { uMask: { value: f.mask }, uGround: { value: f.ground }, uGMask: { value: f.gmask }, uGk: { value: f.fw / f.gw }, uFw: { value: f.fw }, uSt: { value: f.st }, uCell: { value: new THREE.Vector2(...f.cell) }, uZen: facU.uZen, uHor: facU.uHor, uRefl: facU.uRefl, uAmb: facU.uAmb }, pvUniforms());
      sh.vertexShader =
        "varying float vFh;\nvarying float vWall;\nvarying vec3 vFw;\nvarying vec3 vFn;\nvarying float vBhV;\nvarying vec4 vTone;\n" +
        PV_GLSL +
        // 壁と屋根の色は、見た目の色(sRGB)で書いてあるので、描く色(リニア)に直す(前はそのまま使っていて、黒い瓦も茶色のタイルも白っぽく見えた)
        sh.vertexShader.replace("#include <color_vertex>", "#include <color_vertex>\n vColor = pow(max(vColor, vec3(0.0)), vec3(2.2));\n // 足もとの陰(0.74〜1)は色の数字にかけてあるので、2.2乗で濃くなりすぎた分を戻す\n if (abs(normal.y) < 0.55) vColor *= pow(0.74 + 0.26 * clamp((position.y - anc.y) / 4.0, 0.0, 1.0), -1.2);").replace(
          "#include <begin_vertex>",
          `vFh = position.y - anc.y;
        vWall = step(abs(normal.y), 0.5);
        vFn = normal;
        vBhV = floor(fract(sin(dot(anc.xz, vec2(12.9898, 78.233))) * 43758.5453) * 256.0) / 256.0; // 建物ごとの番号(0〜1 を 256 段に)
        vFw = (modelMatrix * vec4(position, 1.0)).xyz;
        // 写真の街: 建物ごとの色の見当(使っている写真の重みで混ぜる)
        vTone = uPvOn > 0.001 ? pvToneAll((modelMatrix * vec4(anc.x, anc.y + 4.0, anc.z, 1.0)).xyz) : vec4(0.0);
        #include <begin_vertex>`
        );
      sh.fragmentShader =
        // vBh: 建物ごとの番号。面の中を通って届く値は、画素ごとにごくわずかにずれるので、256 段のいちばん近い段に戻してから使う
        // (前はそのまま乱数の種にしていて、明かりのついた窓と店のガラスが、画素ごとに点いたり消えたりのザラザラになっていた)
        "varying float vFh;\nvarying float vWall;\nvarying vec3 vFw;\nvarying vec3 vFn;\nvarying float vBhV;\n#define vBh (floor(vBhV * 256.0 + 0.5) / 256.0)\nvarying vec4 vTone;\nuniform sampler2D uMask;\nuniform sampler2D uGround;\nuniform sampler2D uGMask;\nuniform float uGk;\nuniform float uFw;\nuniform float uSt;\nuniform vec2 uCell;\nuniform float uRefl;\nuniform float uAmb;\nuniform vec3 uZen;\nuniform vec3 uHor;\n" +
        LINE_GLSL +
        `
    // 傾いた屋根の模様(k: 0=瓦 1=スレート 2=金属のたてはぜ)。p は世界の位置、n は面の向き
    vec3 roofTex(vec3 p, vec3 n, float k) {
      vec2 dn = normalize(n.xz + vec2(1e-4, 0.0));
      float sl = dot(p.xz, dn) / max(n.y, 0.35); // 斜面にそった長さ(軒の方へ増える)
      float tt = dot(p.xz, vec2(-dn.y, dn.x));
      if (k < 0.5) {
        // 瓦: 0.27mごとの段と、0.3mごとの波。段の下に影
        float row = sl / 0.27, wav = tt / 0.3;
        float sh = 0.84 + 0.16 * sin(wav * 6.2831853);
        sh *= 1.0 - 0.38 * fLine(row, 0.07);
        sh *= 0.93 + 0.14 * fHash(floor(vec2(row, wav)));
        return vec3(sh);
      } else if (k < 1.5) {
        // スレート(コロニアル): 0.2mの段、0.91mごとに半分ずらした継ぎ目
        float row = sl / 0.2, col = tt / 0.91 + 0.5 * floor(row);
        float sh = (1.0 - 0.32 * fLine(row, 0.06)) * (1.0 - 0.22 * fLine(col, 0.012));
        sh *= 0.92 + 0.16 * fHash(floor(vec2(row, col)));
        return vec3(sh);
      }
      // 金属のたてはぜ: 0.45mごとの細い山(光る線と影)
      float s = tt / 0.45;
      return vec3((1.0 + 0.18 * fLine(s, 0.03)) * (1.0 - 0.2 * fLine(s + 0.06, 0.03)));
    }
    // 外壁の素材の模様(建物ごとに選ぶ): サイディングの継ぎ目・タイル・ALCの板・打ち放しの穴など
    float wallTex(float xm, float y, float st, float h) {
      float v = floor(h * 3.0);
      if (st < 0.5) {
        if (v < 0.5) return 1.0;
        // 窯業系サイディング: 横の目地(0.455m)と、たての継ぎ目(3.03mごと、段ごとにずらす)
        if (v < 1.5) { float r = y / 0.455; return (1.0 - 0.16 * fLine(r, 0.03)) * (1.0 - 0.13 * fLine(xm / 3.03 + 0.5 * floor(r), 0.005)); }
        // タイル調サイディング(レンガのような並び)
        float r = y / 0.076, c = xm / 0.228 + 0.5 * floor(r);
        return (1.0 - 0.17 * fLine(r, 0.07)) * (1.0 - 0.15 * fLine(c, 0.025)) * (0.95 + 0.1 * fHash(floor(vec2(r, c))));
      } else if (st < 1.5) {
        if (v < 0.5) return 1.0;
        // 45二丁掛けのタイル
        if (v < 1.5) { float r = y / 0.05, c = xm / 0.1 + 0.5 * floor(r); return (1.0 - 0.2 * fLine(r, 0.06)) * (1.0 - 0.14 * fLine(c, 0.03)) * (0.94 + 0.12 * fHash(floor(vec2(r, c)))); }
        // 打ち放しのコンクリート: 型枠の継ぎ目(0.9×1.8m)と、セパの穴
        float gx = xm / 0.9, gy = y / 1.8;
        float joint = (1.0 - 0.12 * fLine(gx, 0.006)) * (1.0 - 0.12 * fLine(gy, 0.006));
        vec2 hp = fract(vec2(xm / 0.45, y / 0.6)) - 0.5;
        float hole = 1.0 - 0.35 * (1.0 - smoothstep(0.03, 0.06, length(hp * vec2(0.45, 0.6))));
        return joint * hole * (0.9 + 0.12 * fNoise(vec2(xm, y) * 1.3));
      } else if (st > 3.5 && st < 4.5) {
        // 商業ビル: ALCの板(たて0.6mごと)
        if (v < 1.5) return 1.0;
        return 1.0 - 0.14 * fLine(xm / 0.6, 0.012);
      }
      return 1.0;
    }
` +
        sh.fragmentShader
          .replace(
            "#include <map_fragment>",
            `#include <map_fragment>
        float facGlass = 0.0;
        vec3 facGF = vec3(0.0);
        #ifdef USE_MAP
          // uv.y が負の大きな値: 印(-105=傾いた屋根 -101=色だけ -102=ガラス)。壁の uv.x は街の座標から出すので負にもなる(印には使えない)
          if (vUv.y < -104.5) {
            // 傾いた屋根: 瓦・スレート・金属の模様
            diffuseColor.rgb = diffuse * roofTex(vFw, vFn, vUv.x);
          } else if (vUv.y < -50.0) {
            // 出っ張り(軒裏・鼻隠しなど): 外壁の絵は貼らず、色だけ。-2 はガラス
            diffuseColor.rgb = diffuse;
            facGlass = vUv.y < -101.5 ? 0.75 : 0.0;
          } else if (vWall > 0.5) {
            facGlass = texture2D(uMask, vUv).r;
            if (vFh < 3.2 && vUv.y < 32.0) {
              vec2 guv = vec2(vUv.x * uGk, clamp(vFh / 3.2, 0.004, 0.996));
              vec3 gc = texture2D(uGround, guv).rgb;
              vec4 gm = texture2D(uGMask, guv);
              diffuseColor.rgb = diffuse * gc;
              facGlass = gm.r;
              // 夜: 1階の店のガラス・入口・看板は光る(区画ごとに、ついている店とそうでない店)
              facGF = gc * gm.g * step(0.22, fHash(vec2(floor(guv.x * 4.0), vBh * 97.0)));
            } else if (vUv.y > 96.0) {
              // 窓の入らない細い壁: 1階の無地の絵をくり返す
              facGlass = 0.0;
              diffuseColor.rgb = diffuse * (vFh < 0.36 ? vec3(0.27, 0.26, 0.245) : texture2D(uGround, vec2(vUv.x * uGk, 0.16 + fract(vFh / 2.6) * 0.8125)).rgb * wallTex(vUv.x * uFw, vFh, uSt, vBh));
            } else {
              // 外壁の素材の模様と、大きな色むら(ガラス以外)
              float wt = wallTex(vUv.x * uFw, vFh, uSt, vBh) * (0.93 + 0.1 * fNoise(vec2(vUv.x * uFw, vFh) * 0.35 + vBh * 50.0));
              diffuseColor.rgb *= mix(wt, 1.0, facGlass);
              if (vUv.y > 32.0 && vFh < 0.36) (facGlass = 0.0), (diffuseColor.rgb = diffuse * vec3(0.27, 0.26, 0.245)); // 店の無い壁の、足もとの基礎
            }
          }
        #endif`
          )
          .replace(
            "#include <emissivemap_fragment>",
            `#include <emissivemap_fragment>
        if (vUv.y < -50.0 || vUv.y > 96.0) totalEmissiveRadiance *= 0.0;
        else if (vWall > 0.5 && vFh < 3.2 && vUv.y < 32.0) totalEmissiveRadiance = facGF * emissive.r * 0.9;
        else {
          // 窓の明かり: 窓ごと・建物ごとに、ついている/消えている・明るさ・色を変える
          vec2 wc = vec2(floor(fract(vUv.x) * uCell.x + uCell.y) + floor(vUv.x) * 7.0, floor(vUv.y * 2.0));
          float r = fHash(wc + vBh * 131.0);
          float on = step(0.4, r);
          float br = 0.35 + 0.6 * fract(r * 17.3);
          vec3 tint = mix(vec3(1.0, 0.8, 0.55), vec3(0.72, 0.82, 0.95), step(0.82, fract(r * 7.1)));
          totalEmissiveRadiance *= on * br * tint;
        }`
          )
          // ガラスの所: つるつるで、鏡に近い(まわりの景色が映る)。色も暗いガラスの色にする
          .replace(
            "#include <metalnessmap_fragment>",
            `#include <metalnessmap_fragment>
        // 写真の街: 写真の色に、壁の色を寄せる(写真が貼られた所と、貼られていない所の色が合うように)
        if (vTone.w > 0.01 && vWall > 0.5 && vUv.y > -50.0) {
          vec3 tgt = pow(vTone.rgb, vec3(2.2)) * 1.1, base = max(vColor * 0.82, vec3(0.012));
          float lt = dot(tgt, vec3(0.3, 0.59, 0.11)), lb = dot(base, vec3(0.3, 0.59, 0.11));
          vec3 cr = clamp((tgt / max(lt, 0.02)) / (base / lb), vec3(0.5), vec3(2.0));
          vec3 k = clamp(lt / lb, 0.3, 12.0) * mix(vec3(1.0), cr, 0.6); // 描く色(2.2乗した色)の比なので、見た目の色の比より広い
          diffuseColor.rgb *= mix(vec3(1.0), k, vTone.w * 0.85);
        }
        // 地面の近くは、はね返りの汚れで少し暗く
        if (vWall > 0.5 && vUv.y > -50.0) diffuseColor.rgb *= 0.8 + 0.2 * smoothstep(0.0, 1.6, vFh);
        roughnessFactor = mix(roughnessFactor, 0.05, facGlass);
        metalnessFactor = mix(metalnessFactor, 0.92 * uRefl, facGlass);
        diffuseColor.rgb = mix(diffuseColor.rgb, vec3(0.52, 0.6, 0.68), facGlass * 0.7);`
          )
          .replace("#include <lights_fragment_maps>", "#include <lights_fragment_maps>\n iblIrradiance *= uAmb;");
    };
    m.customProgramCacheKey = () => "fac10";
    return m;
  }
  // ---------- 建物の細部の部品(窓枠・庇・室外機・手すり・階段など) ----------
  // ワーカー(plateau-worker.js)が書き出した「部品・場所・向き・大きさ・色」から、区画ごと・部品ごとに1つのインスタンス描画にする。
  // 部品の uv.x は面の種類(-1=色だけ -2=ガラス -3=夜に光る -6=縦格子(すき間を抜く) -7=しまのテント -8=ブロックの目地 -9=生け垣の葉 -10=店の正面)、uv.y は部品の中の高さ(0〜1)
  // kofs: 大きさで伸び縮みしない、ずらし(m)。窓の大きさによらず、枠の太さが同じになるように
  // (12, 13 は画面側だけで使う: 戸建ての前のブロック塀・生け垣。下の Yard)
  const KIT = { BOX: 0, GBOX: 1, EBOX: 2, BARS: 3, AWN: 4, WIN1: 5, WIN2: 6, WIN3: 7, DOOR: 8, AC: 9, STAIR: 10, BOX6: 11, BLOCK: 12, HEDGE: 13, CANOPY: 14, BRK: 15, VENT: 16, FRONT: 17, LAMP: 18 };
  const kitU = { uWin: { value: 0 } };
  let kitGeo = null, kitMatL = null;
  function kitGeos() {
    if (kitGeo) return kitGeo;
    const THREE = T();
    // 箱の8つの角(ix + 2*iy + 4*iz)。角は [x, y, z, ずらしx, ずらしy, ずらしz]
    const FACES = [[4, 5, 7, 6], [1, 0, 2, 3], [5, 1, 3, 7], [0, 4, 6, 2], [6, 7, 3, 2], [0, 1, 5, 4]]; // 前・後・右・左・上・下
    const mk = () => ({ p: [], o: [], n: [], u: [], c: [], i: [] });
    const hex = (G, C, col, flag, skip = []) => {
      FACES.forEach((f, fi) => {
        if (skip.includes(fi)) return;
        const q = f.map((k) => C[k]), w = (v) => [v[0] + (v[3] || 0), v[1] + (v[4] || 0), v[2] + (v[5] || 0)];
        const a = w(q[0]), b = w(q[1]), c = w(q[2]);
        const n = new THREE.Vector3(b[0] - a[0], b[1] - a[1], b[2] - a[2]).cross(new THREE.Vector3(c[0] - a[0], c[1] - a[1], c[2] - a[2])).normalize();
        const base = G.p.length / 3;
        for (const v of q) G.p.push(v[0], v[1], v[2]), G.o.push(v[3] || 0, v[4] || 0, v[5] || 0), G.n.push(n.x, n.y, n.z), G.u.push(flag, v[1]), G.c.push(col[0], col[1], col[2]);
        G.i.push(base, base + 1, base + 2, base, base + 2, base + 3);
      });
    };
    // 軸にそった箱。X=[[x0, ずらし0], [x1, ずらし1]]、Y も同じ、Z=[z0, z1]
    const box = (G, X, Y, Z, col, flag, skip) => {
      const C = [];
      for (let k = 0; k < 8; k++) {
        const ix = k & 1, iy = (k >> 1) & 1, iz = k >> 2;
        C.push([X[ix][0], Y[iy][0], Z[iz], X[ix][1], Y[iy][1], 0]);
      }
      hex(G, C, col, flag, skip);
    };
    const W1 = [1, 1, 1];
    // 壁につける箱は、壁側の面を省く(six=true: 屋上に置く物など、6面とも見える箱)
    const unit = (flag, six) => {
      const G = mk();
      box(G, [[-0.5, 0], [0.5, 0]], [[0, 0], [1, 0]], [0, 1], W1, flag, six ? [] : [1]);
      return G;
    };
    // 窓: 開口(大きさ 1×1 を、窓の幅・高さに伸ばす)のまわりの枠・水切り・中桟
    const win = (mull) => {
      // 見えない面(壁側・ほかの枠に隠れる面)は省く。面の番号: 0前 1後 2右 3左 4上 5下
      // 見えない面(壁側・ほかの枠に隠れる面・ほとんど見えない細い端)は省く。面の番号: 0前 1後 2右 3左 4上 5下
      const G = mk(), f = 0.055, fd = 0.07, S = [1, 4, 5];
      box(G, [[-0.5, -f], [0.5, f]], [[0.5, 0], [0.5, f]], [0, fd], W1, -1, [1, 2, 3]);
      box(G, [[-0.5, -f], [0.5, f]], [[-0.5, -f], [-0.5, 0]], [0, fd], W1, -1, [1, 2, 3, 5]);
      box(G, [[-0.5, -f], [-0.5, 0]], [[-0.5, 0], [0.5, 0]], [0, fd], W1, -1, [1, 3, 4, 5]);
      box(G, [[0.5, 0], [0.5, f]], [[-0.5, 0], [0.5, 0]], [0, fd], W1, -1, [1, 2, 4, 5]);
      box(G, [[-0.5, -f - 0.05], [0.5, f + 0.05]], [[-0.5, -f - 0.055], [-0.5, -f + 0.005]], [0, 0.12], [1.12, 1.12, 1.12], -1, [1, 2, 3]); // 水切り
      for (const m of mull) box(G, [[m, -0.02], [m, 0.02]], [[-0.5, 0], [0.5, 0]], [0, 0.04], W1, -1, S);
      // 上の枠の下に、ガラスの奥行きの影(暗い細い板)
      box(G, [[-0.5, 0], [0.5, 0]], [[0.5, -0.07], [0.5, 0]], [0, 0.012], [0.25, 0.25, 0.27], -1, [1, 2, 3, 4, 5]);
      return G;
    };
    const door = () => {
      const G = mk(), f = 0.06, fd = 0.07, S = [1, 4, 5];
      box(G, [[-0.5, -f], [0.5, f]], [[1, 0], [1, f]], [0, fd], W1, -1, [1]);
      box(G, [[-0.5, -f], [-0.5, 0]], [[0, 0], [1, 0]], [0, fd], W1, -1, S);
      box(G, [[0.5, 0], [0.5, f]], [[0, 0], [1, 0]], [0, fd], W1, -1, S);
      box(G, [[0.32, 0], [0.32, 0.035]], [[0.45, 0], [0.45, 0.3]], [0, 0.07], [1.25, 1.25, 1.25], -1, [1, 4, 5]); // 取っ手
      return G;
    };
    const ac = () => {
      const G = mk();
      box(G, [[-0.4, 0], [0.4, 0]], [[0.05, 0], [0.63, 0]], [0.02, 0.3], W1, -1, [1]);
      // ファンの網と、真ん中のモーター(前の面だけ)
      box(G, [[-0.34, 0], [0.08, 0]], [[0.11, 0], [0.57, 0]], [0.3, 0.303], [0.42, 0.43, 0.44], -1, [1, 2, 3, 4, 5]);
      box(G, [[-0.2, 0], [-0.06, 0]], [[0.27, 0], [0.41, 0]], [0.303, 0.306], [0.25, 0.25, 0.26], -1, [1, 2, 3, 4, 5]);
      // 脚(台)
      box(G, [[-0.38, 0], [0.38, 0]], [[0, 0], [0.05, 0]], [0.05, 0.27], [0.5, 0.5, 0.5], -1, [1, 2, 3, 4, 5]);
      return G;
    };
    // テント(店の日よけ): 壁の上(z=0, y=1)から、前(z=1, y=0.3)へ下がる板と、前のたれ
    const awn = () => {
      const G = mk();
      const C = (x, y, z) => [x, y, z];
      const quad = (a, b, c, d) => hex(G, [a, b, d, c, a, b, d, c], W1, -7, [1, 2, 3, 4, 5]);
      // 点は面のまわりの順(表と裏を両方)
      quad(C(-0.5, 0.3, 1), C(0.5, 0.3, 1), C(0.5, 1, 0), C(-0.5, 1, 0));
      quad(C(0.5, 0.3, 1), C(-0.5, 0.3, 1), C(-0.5, 1, 0), C(0.5, 1, 0));
      quad(C(-0.5, 0, 1), C(0.5, 0, 1), C(0.5, 0.3, 1), C(-0.5, 0.3, 1));
      quad(C(0.5, 0, 1), C(-0.5, 0, 1), C(-0.5, 0.3, 1), C(0.5, 0.3, 1));
      for (const x of [-0.5, 0.5]) {
        quad(C(x, 0.3, 1), C(x, 0, 1), C(x, 1, 0), C(x, 1, 0));
        quad(C(x, 0, 1), C(x, 0.3, 1), C(x, 1, 0), C(x, 1, 0));
      }
      return G;
    };
    // 鉄骨の外階段(1階ぶん: 高さ2.9m・長さ3m・幅0.9m)。x=-1.5 から +1.5 へ上る
    const stair = () => {
      const G = mk(), N = 13, H = 2.9, x0 = -1.5, run = 3.0 / N;
      for (let i = 0; i < N - 1; i++) {
        const y = ((i + 1) * H) / N, x = x0 + (i + 0.5) * run;
        box(G, [[x, 0], [x + run + 0.03, 0]], [[y - 0.035, 0], [y, 0]], [0.16, 1.04], [0.92, 0.92, 0.92], -1);
      }
      // ささら(斜めの板)と、外側の手すり
      const slope = (z0, z1, ya, yb, col) => hex(G, [[x0, ya, z0], [1.5, ya + H, z0], [x0, yb, z0], [1.5, yb + H, z0], [x0, ya, z1], [1.5, ya + H, z1], [x0, yb, z1], [1.5, yb + H, z1]], col, -1);
      slope(0.1, 0.15, -0.2, 0.12, W1);
      slope(1.04, 1.09, -0.2, 0.12, W1);
      slope(1.05, 1.1, 0.95, 1.0, W1);
      for (const x of [x0 + 0.1, 0, 1.4]) {
        const yb = ((x - x0) / 3) * H;
        box(G, [[x, 0], [x + 0.04, 0]], [[yb, 0], [yb + 1.0, 0]], [1.05, 1.09], W1, -1);
      }
      for (let k = 1; k < 10; k++) {
        const x = x0 + k * 0.3, yb = ((x - x0) / 3) * H;
        box(G, [[x, 0], [x + 0.02, 0]], [[yb + 0.08, 0], [yb + 0.97, 0]], [1.06, 1.08], W1, -1, [4, 5]);
      }
      return G;
    };
    // 角ごとに、大きさで伸ばす値と、伸ばさないずらし(m)を持つ箱。X/Y/Z = [[v0, ずらし0], [v1, ずらし1]]
    const box3 = (G, X, Y, Z, col, skip) => {
      const C = [];
      for (let k = 0; k < 8; k++) {
        const ix = k & 1, iy = (k >> 1) & 1, iz = k >> 2;
        C.push([X[ix][0], Y[iy][0], Z[iz][0], X[ix][1], Y[iy][1], Z[iz][1]]);
      }
      hex(G, C, col, -1, skip);
    };
    // 庇(ひさし): 厚みのある板(上の面は前へ少し下がって雨を流す)と、前の端の水切り(少したれた細い金物)、
    // 板の下の見切り(壁ぎわの細い縁)。大きさ x=長さ・y=厚み・z=出
    const canopy = () => {
      const G = mk(), C = [];
      for (let k = 0; k < 8; k++) {
        const ix = k & 1, iy = (k >> 1) & 1, iz = k >> 2;
        C.push([ix - 0.5, iy, iz, 0, iy && iz ? -0.025 : 0, 0]);
      }
      hex(G, C, W1, -1, [1]);
      box3(G, [[-0.5, -0.012], [0.5, 0.012]], [[0, -0.045], [1, -0.012]], [[1, -0.012], [1, 0.014]], [0.8, 0.8, 0.82], [1]); // 水切り
      box3(G, [[-0.5, 0], [0.5, 0]], [[0, -0.03], [0, 0]], [[0, 0], [0, 0.03]], [0.86, 0.86, 0.86], [1, 2, 3, 4]); // 壁ぎわの見切り
      return G;
    };
    // 庇・ベランダを下から支える腕(三角の板)。大きさ x=板の厚み・y=高さ・z=出。壁側が高く、先が細い
    const brk = () => {
      const G = mk(), C = [];
      for (let k = 0; k < 8; k++) {
        const ix = k & 1, iy = (k >> 1) & 1, iz = k >> 2;
        C.push([ix - 0.5, iy || iz ? 1 : 0, iz, 0, !iy && iz ? -0.04 : 0, 0]);
      }
      hex(G, C, W1, -1, [1, 4]);
      return G;
    };
    // 換気フード(浴室・台所の換気口のかさ): 上が前へ下がった箱と、下の暗い口
    const vent = () => {
      const G = mk(), C = [];
      for (let k = 0; k < 8; k++) {
        const ix = k & 1, iy = (k >> 1) & 1, iz = k >> 2;
        C.push([ix - 0.5, iy ? (iz ? 0.6 : 1) : 0.08, iz, 0, 0, 0]);
      }
      hex(G, C, W1, -1, [1]);
      box3(G, [[-0.42, 0], [0.42, 0]], [[0, 0], [0.08, 0]], [[0.1, 0], [0.92, 0]], [0.22, 0.22, 0.23], [1, 4]);
      return G;
    };
    // 塀・生け垣: どこにも付かずに立つので、下の面だけ省く
    const free = (flag) => {
      const G = mk();
      box(G, [[-0.5, 0], [0.5, 0]], [[0, 0], [1, 0]], [0, 1], W1, flag, [5]);
      return G;
    };
    // 生け垣: 刈りこんだ形。上の角を丸め、根もとを少しすぼめ、両はしも丸める(前は ただの箱で、緑の四角いかたまりに見えた)。
    // 丸めの大きさは m で決める(kofs: 長さ・高さで伸びない)。法線は、ふつうの大きさ HS の形で求めてから、大きさを掛けて置く
    // (インスタンスの描画は、法線を大きさで割って向きを直すので、伸ばしたあとに この向きになる)
    const hedgeG = () => {
      const G = mk(), R = 0.15, IN = 0.04, HS = [2, 1.1, 0.56];
      // 断面: [y, z(単位), ky, kz(m)]。後ろの根もと → 後ろの面 → 後ろの上の角 → 上(まん中が少しふくらむ)→ 前の上の角 → 前の面 → 前の根もと
      const prof = [[0, 1, 0, -IN], [0.45, 1, 0, 0]];
      for (let k = 0; k <= 4; k++) {
        const a = ((k / 4) * Math.PI) / 2;
        prof.push([1, 1, -R + R * Math.sin(a), -R + R * Math.cos(a)]);
      }
      prof.push([1, 0.5, 0.02, 0]);
      for (let k = 0; k <= 4; k++) {
        const a = Math.PI / 2 + ((k / 4) * Math.PI) / 2;
        prof.push([1, 0, -R + R * Math.sin(a), R + R * Math.cos(a)]);
      }
      prof.push([0.45, 0, 0, 0], [0, 0, 0, IN]);
      // 長さの向きの段: [x(単位), kx(m), 縮める量(m)]。両はしは 7cm 縮めて丸く
      const st = [[-0.5, 0, 0.07], [-0.5, 0.035, 0.025], [-0.5, 0.11, 0], [0.5, -0.11, 0], [0.5, -0.035, 0.025], [0.5, 0, 0.07]];
      const NP = prof.length, NS = st.length;
      const vtx = (s, j) => {
        const [x, kx, sh] = st[s], [y, z, ky, kz] = prof[j];
        return [x, y, z, kx, ky - (y === 1 ? sh : 0), kz + (z === 1 ? -sh : z === 0 ? sh : 0)];
      };
      const meter = (v) => [v[0] * HS[0] + v[3], v[1] * HS[1] + v[4], v[2] * HS[2] + v[5]];
      const C = [0, HS[1] * 0.45, HS[2] / 2];
      const sub = (a, b) => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
      const crs = (a, b) => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
      const dot = (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
      // 側面(段 × 断面の格子。頂点は共有して、なめらかな法線にする)
      const V = [], NM = [];
      for (let s = 0; s < NS; s++) for (let j = 0; j < NP; j++) V.push(vtx(s, j)), NM.push([0, 0, 0]);
      const tri = [];
      const addTri = (a, b, c) => {
        const A = meter(V[a]), B = meter(V[b]), Cc = meter(V[c]);
        let n = crs(sub(B, A), sub(Cc, A));
        const mid = [(A[0] + B[0] + Cc[0]) / 3, (A[1] + B[1] + Cc[1]) / 3, (A[2] + B[2] + Cc[2]) / 3];
        if (dot(n, sub(mid, C)) < 0) ([b, c] = [c, b]), (n = [-n[0], -n[1], -n[2]]);
        tri.push(a, b, c);
        for (const k of [a, b, c]) (NM[k][0] += n[0]), (NM[k][1] += n[1]), (NM[k][2] += n[2]);
      };
      for (let s = 0; s + 1 < NS; s++)
        for (let j = 0; j + 1 < NP; j++) {
          const a = s * NP + j, b = (s + 1) * NP + j, c = (s + 1) * NP + j + 1, d = s * NP + j + 1;
          addTri(a, b, c), addTri(a, c, d);
        }
      const put1 = (v, n) => {
        const nu = [n[0] * HS[0], n[1] * HS[1], n[2] * HS[2]], L = Math.hypot(nu[0], nu[1], nu[2]) || 1;
        G.p.push(v[0], v[1], v[2]), G.o.push(v[3], v[4], v[5]), G.n.push(nu[0] / L, nu[1] / L, nu[2] / L), G.u.push(-9, Math.max(0, Math.min(1, v[1] + v[4] / HS[1]))), G.c.push(1, 1, 1);
      };
      for (let k = 0; k < V.length; k++) {
        const n = NM[k], L = Math.hypot(n[0], n[1], n[2]) || 1;
        put1(V[k], [n[0] / L, n[1] / L, n[2] / L]);
      }
      for (const k of tri) G.i.push(k);
      // 両はしのふた(断面の形。まん中の点から扇に分ける)
      for (const [s, sx] of [[0, -1], [NS - 1, 1]]) {
        const base = G.p.length / 3;
        let cy = 0, cz = 0, cky = 0, ckz = 0;
        for (let j = 0; j < NP; j++) {
          const v = vtx(s, j);
          (cy += v[1] / NP), (cz += v[2] / NP), (cky += v[4] / NP), (ckz += v[5] / NP);
        }
        put1([st[s][0], cy, cz, st[s][1], cky, ckz], [sx, 0, 0]);
        for (let j = 0; j < NP; j++) put1(vtx(s, j), [sx, 0, 0]);
        // 断面の点を一回りする(さいごは、根もとの辺: 前の根もと → 後ろの根もと)
        for (let j = 0; j < NP; j++) {
          const j2 = (j + 1) % NP, A = meter(vtx(s, j)), B = meter(vtx(s, j2)), O = meter([st[s][0], cy, cz, st[s][1], cky, ckz]);
          const n = crs(sub(A, O), sub(B, O));
          n[0] * sx >= 0 ? G.i.push(base, base + 1 + j, base + 1 + j2) : G.i.push(base, base + 1 + j2, base + 1 + j);
        }
      }
      return G;
    };
    // 店の正面の板(前の面だけ)
    const front = () => {
      const G = mk();
      box(G, [[-0.5, 0], [0.5, 0]], [[0, 0], [1, 0]], [0, 1], W1, -10, [1, 2, 3, 4, 5]);
      return G;
    };
    // 提灯: 胴がふくらんだ形。骨のすじで、少しでこぼこ。上と下に黒い輪
    const lamp = () => {
      const G = mk(), N = 14, pr = [[0, 0.24, 0.08], [0.07, 0.24, 0.08]];
      for (let k = 0; k <= 12; k++) {
        const v = k / 12, r = 0.3 + 0.2 * Math.sqrt(Math.sin(Math.PI * (0.04 + v * 0.92)));
        pr.push([0.07 + v * 0.86, r * (k % 2 ? 0.975 : 1), k % 2 ? 0.82 : 1]);
      }
      pr.push([0.93, 0.24, 0.08], [1, 0.24, 0.08]);
      pr.forEach(([y, r, q], j) => {
        for (let i = 0; i <= N; i++) {
          const a = (i / N) * Math.PI * 2;
          G.p.push(Math.sin(a) * r, y, 0.5 + Math.cos(a) * r), G.o.push(0, 0, 0), G.n.push(Math.sin(a), 0, Math.cos(a)), G.u.push(q < 0.1 ? -1 : -3, y), G.c.push(q, q, q);
          if (j && i < N) {
            const p = j * (N + 1) + i, b = p - N - 1;
            G.i.push(b, b + 1, p + 1, b, p + 1, p);
          }
        }
      });
      return G;
    };
    const list = [unit(-1), unit(-2), unit(-3), unit(-6), awn(), win([]), win([0]), win([-1 / 6, 1 / 6]), door(), ac(), stair(), unit(-1, true), free(-8), hedgeG(), canopy(), brk(), vent(), front(), lamp()];
    kitGeo = list.map((G) => {
      const g = new THREE.BufferGeometry();
      g.setIndex(G.i);
      g.setAttribute("position", new THREE.Float32BufferAttribute(G.p, 3));
      g.setAttribute("kofs", new THREE.Float32BufferAttribute(G.o, 3));
      g.setAttribute("normal", new THREE.Float32BufferAttribute(G.n, 3));
      g.setAttribute("uv", new THREE.Float32BufferAttribute(G.u, 2));
      g.setAttribute("color", new THREE.Float32BufferAttribute(G.c, 3));
      return g;
    });
    return kitGeo;
  }
  // 部品の材質(全部品で1つ): 建物と同じように地面から立ち上がり、Googleの3Dの範囲・店の敷地の決まりも同じ。
  // 写真の街では、写真がしっかり貼れる壁の部品を消す(写真の中の本物のベランダや窓と、二重にならないように)
  function kitMat() {
    if (kitMatL) return kitMatL;
    const THREE = T();
    pvUinit();
    if (!popU.uG3.value) popU.uG3.value = new THREE.Vector4(0, 0, 0, 0);
    const m = new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.7, metalness: 0.05 });
    m.onBeforeCompile = (sh) => {
      Object.assign(sh.uniforms, { uPopT: popU.uPopT, uG3: popU.uG3, uShops: popU.uShops, uWin: kitU.uWin, uRefl: facU.uRefl, uAmb: facU.uAmb, uSign: { value: signSheet() }, uShop: { value: shopSheet() } }, pvUniforms());
      sh.vertexShader =
        "attribute vec4 anc;\nattribute vec3 kofs;\nattribute float kfl;\nuniform float uPopT;\nuniform vec4 uG3;\nuniform vec3 uShops[16];\nvarying vec2 vKf;\nvarying vec3 vKw;\nvarying vec3 vKt;\nvarying vec4 vSg;\n" +
        PV_GLSL +
        // 部品の色(instanceColor)も、見た目の色(sRGB)で届く。描く色(リニア)に直してから、部品の中の濃さ(color)を掛ける
        sh.vertexShader.replace("#include <color_vertex>", "vColor = color * pow(max(instanceColor.xyz, vec3(0.0)), vec3(2.2));").replace(
          "#include <project_vertex>",
          `vec3 kX = normalize(instanceMatrix[0].xyz), kY = normalize(instanceMatrix[1].xyz), kZ = normalize(instanceMatrix[2].xyz);
        vec4 kp = instanceMatrix * vec4(transformed, 1.0);
        kp.xyz += kX * kofs.x + kY * kofs.y + kZ * kofs.z;
        float popT = clamp((uPopT - anc.w) / 0.95, 0.0, 1.0);
        float popK = popT >= 1.0 ? 1.0 : (popT <= 0.0 ? 0.0 : 1.0 - exp(-6.0 * popT) * cos(8.0 * popT));
        if (uG3.w > 0.0) popK *= 1.0 - smoothstep(uG3.z, uG3.w, distance(anc.xz, uG3.xy));
        for (int si = 0; si < 16; si++) if (uShops[si].z > 0.0 && distance(anc.xz, uShops[si].xy) < uShops[si].z) popK = 0.0;
        kp.y = anc.y + (kp.y - anc.y) * popK - (1.0 - min(popK, 1.0)) * 1.5;
        // 写真の街: 写真がしっかり貼れる壁の部品は、部品ごとに少しずつ消す(消え方がそろわないように、部品ごとに決めた値とくらべる)
        if (uPvOn > 0.001 && kfl < 0.5) {
          float vis = pvVisAll((modelMatrix * vec4(instanceMatrix[3].xyz + kZ * 0.3, 1.0)).xyz, kZ);
          float rr = fract(sin(dot(instanceMatrix[3].xz, vec2(12.9898, 78.233))) * 43758.5453);
          if (vis > 0.08 + rr * 0.8) kp.y -= 10000.0;
        }
        vKf = uv;
        vKw = (modelMatrix * kp).xyz;
        vKt = kX;
        // 文字の看板: 色の2つ目が1より大きい部品。1つ目=絵の番号、3つ目=0 横長の看板(正面に1枚) / 1 そで看板(両わきに、約1mごとの板を積む) / 2 入口の案内板(正面に、横長の札をならべる)
        // vSg: 絵の中の横・縦の位置、番号、種類(1=そで看板、2以上=横長の看板で、横÷縦 + 1、-1=案内板、-20以下=店の正面)。看板でない部品・枠になる面は 0
        vSg = vec4(0.0);
        if (uv.x < -9.5) {
          vColor = vec3(1.0);
          vSg = vec4(position.x + 0.5, position.y, instanceColor.x, -20.0 - instanceColor.z);
        } else if (instanceColor.y > 1.5) {
          vec3 kS = vec3(length(instanceMatrix[0].xyz), length(instanceMatrix[1].xyz), length(instanceMatrix[2].xyz));
          vColor = vec3(0.085, 0.09, 0.1);
          if (instanceColor.z > 1.5) {
            if (normal.z > 0.5) vSg = vec4(position.x + 0.5, position.y * floor(kS.y / kS.x * 6.5 + 0.5), instanceColor.x, -1.0);
          } else if (instanceColor.z > 0.5) {
            if (abs(normal.x) > 0.5) vSg = vec4(normal.x > 0.0 ? 1.0 - position.z : position.z, position.y * max(1.0, floor(kS.y / 0.95 + 0.5)), instanceColor.x, 1.0);
          } else if (normal.z > 0.5) vSg = vec4(position.x + 0.5, position.y, instanceColor.x, 1.0 + max(1.0, kS.x / kS.y));
        }
        vec4 mvPosition = modelViewMatrix * kp;
        gl_Position = projectionMatrix * mvPosition;`
        );
      sh.fragmentShader =
        "varying vec2 vKf;\nvarying vec3 vKw;\nvarying vec3 vKt;\nvarying vec4 vSg;\nuniform sampler2D uSign;\nuniform sampler2D uShop;\nuniform float uWin;\nuniform float uRefl;\nuniform float uAmb;\n" +
        // 生け垣の葉に使う、なめらかなむら(3D の値ノイズ)。升の番号は 289 で回して、大きな座標でも乱数がくずれないようにする
        "float kH3(vec3 p) { p = mod(p, 289.0); return fract(sin(dot(p, vec3(12.9898, 78.233, 37.719))) * 43758.5453); }\n" +
        "float kVN(vec3 p) { vec3 i = floor(p), f = fract(p); f = f * f * (3.0 - 2.0 * f);\n" +
        "  return mix(mix(mix(kH3(i), kH3(i + vec3(1.0, 0.0, 0.0)), f.x), mix(kH3(i + vec3(0.0, 1.0, 0.0)), kH3(i + vec3(1.0, 1.0, 0.0)), f.x), f.y),\n" +
        "             mix(mix(kH3(i + vec3(0.0, 0.0, 1.0)), kH3(i + vec3(1.0, 0.0, 1.0)), f.x), mix(kH3(i + vec3(0.0, 1.0, 1.0)), kH3(i + vec3(1.0, 1.0, 1.0)), f.x), f.y), f.z); }\n" +
        sh.fragmentShader
          .replace(
            "#include <color_fragment>",
            `#include <color_fragment>
        float kGlass = 0.0, kLeaf = -1.0;
        vec3 kIn = vec3(0.0), kV = vKw - cameraPosition;
        float kDist = length(kV);
        kV /= kDist;
        float kAng = length(fwidth(kV)) * 0.7; // 画面の1点の幅(角度)
        vec2 kDx = dFdx(vSg.xy), kDy = dFdy(vSg.xy);
        if (vKf.x < -9.5) {
          // 店の正面(絵は shopSheet): 枠・扉・貼り紙は正面の絵。ガラスの所は、奥行き4.5mの店の中を、目からの線がどこに当たるかで描く
          float ty = floor(vSg.z + 0.5), sd = -20.0 - vSg.w;
          vec2 cs = vec2(0.25, 1.0 / 6.0), q = clamp(vSg.xy, 0.002, 0.998);
          vec4 fr = textureGrad(uShop, vec2(0.5 + (mod(ty, 2.0) + q.x) * cs.x, 1.0 - (floor(ty * 0.5) + 1.0 - q.y) * cs.y), kDx * cs, kDy * cs);
          kGlass = 1.0 - fr.a;
          diffuseColor.rgb = fr.rgb * 0.9 + kGlass * vec3(0.17, 0.195, 0.21);
          float open = uWin > 0.4 && sd < 0.22 && ty < 9.5 ? 0.05 : 1.0; // 夜は、何軒かに1軒は閉まっている
          kIn = fr.rgb * uWin * 0.16 * open; // 看板の灯りが、正面の壁にも当たる
          if (kGlass > 0.02) {
            float ds = dot(kV, vKt), dn = max(kV.x * vKt.z - kV.z * vKt.x, 0.03);
            vec2 p = vSg.xy * vec2(5.6, 2.5);
            float tb = 4.5 / dn, ts = (ds > 0.0 ? 5.6 - p.x : p.x) / max(abs(ds), 1e-4), tv = (kV.y > 0.0 ? 2.6 - p.y : p.y) / max(abs(kV.y), 1e-4), t = min(tb, min(ts, tv));
            vec3 h = vec3(p + vec2(ds, kV.y) * t, dn * t); // 当たった所: 横・高さ・奥行き(m)
            float px = kAng * (kDist + t) / max(dn, 0.35), dens = float(textureSize(uShop, 0).x) * 0.0279, lod = clamp(log2(px * dens), 0.0, 4.0);
            float v0 = 1.0 - (ty + 1.0) / 12.0, m = 0.003 * exp2(lod);
            bool warm = ty < 1.5 || (ty > 3.5 && ty < 4.5);
            vec3 a;
            if (t == tb) a = textureLod(uShop, vec2(clamp(h.x / 5.6, m * 0.4, 1.0 - m * 0.4) * 0.15625, v0 + clamp(h.y / 2.6, m, 1.0 - m) / 12.0), lod).rgb;
            else if (t == ts) a = textureLod(uShop, vec2(0.15625 + clamp(h.z / 4.5, m * 0.7, 1.0 - m * 0.7) * 0.09375, v0 + clamp(h.y / 2.6, m, 1.0 - m) / 12.0), lod).rgb * 0.8;
            else if (kV.y > 0.0) a = warm ? vec3(0.16, 0.11, 0.08) + 5.0 * (1.0 - smoothstep(0.05, 0.1, length(fract(h.xz / 1.45) - 0.5))) : vec3(0.7) + 3.0 * step(abs(fract(h.z / 1.5) - 0.5), 0.07) * step(abs(fract(h.x / 1.8667) - 0.5), 0.38);
            else {
              float g = warm ? min(abs(fract(h.x / 0.15) - 0.5) * 0.15, 1.0) : min(abs(fract(h.x / 0.45) - 0.5), abs(fract(h.z / 0.45) - 0.5)) * 0.45;
              a = (warm ? vec3(0.27, 0.16, 0.095) : vec3(0.5, 0.5, 0.48)) * (1.0 - 0.3 * (1.0 - smoothstep(0.004, 0.008 + px, g)) * (1.0 - smoothstep(0.02, 0.06, px)));
            }
            a *= 0.6 + 0.4 * exp(-0.3 * h.z);
            // 手前(1.1m奥)の家具と人
            float tp = 1.1 / dn;
            vec2 k = p + vec2(ds, kV.y) * tp;
            if (tp < t && k.y < 1.74) {
              vec4 pr = textureLod(uShop, vec2(0.25 + clamp(k.x / 5.6, m * 0.25, 1.0 - m * 0.25) * 0.25, v0 + clamp(k.y / 1.75, m, 1.0 - m) / 12.0), clamp(log2(kAng * (kDist + tp) / max(dn, 0.35) * dens * 1.5), 0.0, 4.0));
              a = a * (1.0 - pr.a) + pr.rgb * 0.92;
            }
            // 昼は、外の明るさにくらべて暗い
            kIn += a * (warm ? vec3(1.0, 0.72, 0.44) : vec3(1.1, 1.13, 1.15)) * kGlass * mix(0.34, 0.8, clamp(uWin, 0.0, 1.0)) * open;
          }
        } else if (vSg.w < -0.5) {
          // 入口の案内板: 横長の札をならべる
          float n = floor(vSg.y), k = floor(fract(floor(vSg.z * 255.0 + 0.5) * 0.6180340 + n * 0.7548777) * 35.99);
          vec2 q = vec2(vSg.x, vSg.y - n), cs = vec2(0.25, 0.0546875), m = abs(q - 0.5);
          q = clamp((q - 0.5) / vec2(0.95, 0.86) + 0.5, vec2(0.004, 0.04), vec2(0.996, 0.96));
          vec3 sc = 0.9 * textureGrad(uSign, vec2((mod(k, 4.0) + q.x) * cs.x, 1.0 - (floor(k * 0.25) + 1.0 - q.y) * cs.y), kDx * cs, kDy * cs).rgb;
          diffuseColor.rgb = m.x > 0.475 || m.y > 0.43 ? diffuseColor.rgb : sc;
        } else if (vSg.w > 1.5) {
          // 横長の看板。絵の横÷縦(9.14)より細長い板では横を、太い板では縦を、地の色でのばす(字の形は変えない)
          float a = (vSg.w - 1.0) / 9.143, k = floor(vSg.z + 0.5);
          vec2 s = vec2(max(a, 1.0), max(1.0 / a, 1.0)), q = clamp((vSg.xy - 0.5) * s + 0.5, vec2(0.004, 0.04), vec2(0.996, 0.96)), cs = vec2(0.25, 0.0546875);
          diffuseColor.rgb = 0.9 * textureGrad(uSign, vec2((mod(k, 4.0) + q.x) * cs.x, 1.0 - (floor(k * 0.25) + 1.0 - q.y) * cs.y), kDx * s * cs, kDy * s * cs).rgb;
        } else if (vSg.w > 0.5) {
          // そで看板: 約1mごとの板。となりの板と違う絵になるように選ぶ
          float n = floor(vSg.y), k = floor(fract(floor(vSg.z + 0.5) * 0.6180340 + n * 0.7548777) * 63.99);
          vec2 q = vec2(vSg.x, vSg.y - n), cs = vec2(0.0625, 0.125), m = abs(q - 0.5);
          q = clamp((q - 0.5) / vec2(0.93, 0.96) + 0.5, 0.012, 0.988);
          vec3 sc = 0.9 * textureGrad(uSign, vec2((mod(k, 16.0) + q.x) * cs.x, 0.5 - (floor(k * 0.0625) + 1.0 - q.y) * cs.y), kDx * cs, kDy * cs).rgb;
          diffuseColor.rgb = m.x > 0.465 || m.y > 0.48 ? diffuseColor.rgb : sc;
        } else if (vKf.x < -8.5) {
          // 生け垣: 刈りこんだ葉のかたまり。なめらかなむらを、ふくらみ(約30cm)・葉のかたまり(約9cm)・葉(約3cm)の3つの細かさで重ねる。
          // 前は 6cm の升ごとに明るさを変えていて、近くでは ドット絵の四角い升に見えた。
          // 画面の1点より細かいむらは、平ら(0.5)にしていく(遠くで ちらつかないように)
          float kfw = length(fwidth(vKw));
          float big = kVN(vKw * 3.3);
          float clump = mix(kVN(vKw * 11.0 + 7.3), 0.5, smoothstep(0.03, 0.08, kfw));
          float leaf = mix(kVN(vKw * 32.0 + 3.1), 0.5, smoothstep(0.012, 0.03, kfw));
          kLeaf = clump * 0.6 + leaf * 0.4; // 葉の面の高さ(0〜1)
          // 葉のかたまりの間は奥まって暗く、外に出た葉先は少し黄みのある明るい緑。下の方は影で暗く
          diffuseColor.rgb *= mix(0.45, 1.08, smoothstep(0.22, 0.62, kLeaf)) * (0.84 + 0.26 * big) * (0.72 + 0.28 * vKf.y);
          diffuseColor.rgb *= mix(vec3(1.0), vec3(1.12, 1.1, 0.8), smoothstep(0.6, 0.9, kLeaf) * 0.5);
        } else if (vKf.x < -7.5) {
          // ブロック塀: 0.4×0.2m のブロックの目地(段ごとに半分ずらす)。目地が細かすぎる遠くでは消す
          float r = vKw.y / 0.2, c = dot(vKw.xz, normalize(vKt.xz)) / 0.4 + 0.5 * floor(r);
          float jr = abs(fract(r + 0.5) - 0.5), jc = abs(fract(c + 0.5) - 0.5), fw = fwidth(r);
          float j = max(step(jr, 0.06), step(jc, 0.03)) * (1.0 - smoothstep(0.12, 0.4, fw));
          diffuseColor.rgb *= (1.0 - 0.2 * j) * (0.97 + 0.05 * fract(sin(dot(floor(vec2(r, c)), vec2(12.9898, 78.233))) * 43758.5453));
        } else if (vKf.x < -6.5) {
          // しまのテント(0.5mごとに白)
          float s = dot(vKw.xz, normalize(vKt.xz)) / 0.5;
          if (fract(s) > 0.5) diffuseColor.rgb = vec3(0.9, 0.89, 0.86);
        } else if (vKf.x < -5.5) {
          // 縦格子・面格子: 0.11mごとの細い棒(上と下の横の枠は残す)。棒が画面の点より細い遠くでは、まばらに抜いて透けて見せる
          if (vKf.y > 0.05 && vKf.y < 0.94) {
            float s = dot(vKw.xz, normalize(vKt.xz)) / 0.11, fw = fwidth(s);
            float ign = fract(52.9829189 * fract(dot(gl_FragCoord.xy, vec2(0.06711056, 0.00583715))));
            if (fw < 0.4 ? fract(s) > 0.32 : ign > 0.45) discard;
          }
        } else if (vKf.x < -1.5 && vKf.x > -2.5) kGlass = 0.7;
        vec2 kLeafD = vec2(dFdx(kLeaf), dFdy(kLeaf)) * 0.045;`
          )
          .replace(
            "#include <normal_fragment_maps>",
            `#include <normal_fragment_maps>
        // 生け垣: 葉のでこぼこ(高さの差 約4.5cm)で、光の当たり方を変える(高さの変わり方から法線を曲げる)
        vec3 kSx = dFdx(-vViewPosition), kSy = dFdy(-vViewPosition);
        if (kLeaf >= 0.0) {
          vec3 kR1 = cross(kSy, normal), kR2 = cross(normal, kSx);
          float kDet = dot(kSx, kR1) * faceDirection;
          normal = normalize(abs(kDet) * normal - sign(kDet) * (kLeafD.x * kR1 + kLeafD.y * kR2));
        }`
          )
          .replace(
            "#include <metalnessmap_fragment>",
            `#include <metalnessmap_fragment>
        roughnessFactor = mix(roughnessFactor, 0.06, kGlass);
        metalnessFactor = mix(metalnessFactor, 0.9 * uRefl, kGlass);
        diffuseColor.rgb = mix(diffuseColor.rgb, diffuseColor.rgb * vec3(0.55, 0.62, 0.68), kGlass * 0.6);`
          )
          .replace(
            "#include <emissivemap_fragment>",
            `#include <emissivemap_fragment>
        // 夜に光る部品(看板・玄関の灯り・廊下の灯り)
        if (vKf.x < -2.5 && vKf.x > -3.5) totalEmissiveRadiance += diffuseColor.rgb * uWin * (abs(vSg.w) > 0.5 ? 0.8 : 1.4);
        totalEmissiveRadiance += kIn;`
          )
          .replace("#include <lights_fragment_maps>", "#include <lights_fragment_maps>\n iblIrradiance *= uAmb;");
    };
    m.customProgramCacheKey = () => "kit5";
    return (kitMatL = m);
  }
  // ワーカーの書き出し(1つぶん15個の数)を描く。
  // 細部の部品は、街に数十万個ある。前は、区画ごと・部品ごとに分けて全部を描いていて、1コマに描く三角の8割がこれだった。
  // でも、ほとんどは手前の建物のうしろや、建物の裏側の壁にあって見えない。見える分だけを、部品の種類ごとに1つにまとめて描く(見た目は同じ)。
  // どこが見えるかは js/kit-worker.js が、走っている所と、その数歩先から見て、「升」(1つの壁の約5mぶん)ごとに決める。ここでは、決まった升の分を出し入れする。
  // 使い方: 区画などの組に、add(部品の並び)・wall(壁の上の辺)が返す印(Object3D)を入れる。組を隠す・場面からはずすと、部品も一緒に消える
  const KIT_STRIDE = 15, KIT_SHADOW = [false, false, false, false, true, false, false, false, false, false, true, true, true, true, true, false, false, false, false]; // 影を落とすのは、大きな物(床・庇・テント・階段・屋上の物・塀・生け垣)だけ
  const Kit = (() => {
    const F = 24; // 描くときの1つぶん: 置き方の行列16・色3・anc 4・kfl 1
    const KEEP = 2000; // 見えなくなってから、片づけるまで(ミリ秒)。見えたり隠れたりする物を、何度も出し入れしない
    const refs = new Map(); // 番号 → 印の中身
    let w = null, pools = null, seq = 0, ents = [], todo = [], busy = false, asked = -1e9, gap = 100, last = null, need = false;
    const stat = { ms: 0, all: 0, seen: 0, shade: 0, walls: 0, asks: 0 };
    function start() {
      if (w) return w;
      const me = document.querySelector('script[src*="js/city.js"]');
      w = new Worker("js/kit-worker.js" + (me && me.src.includes("?") ? "?" + me.src.split("?")[1] : ""));
      w.onmessage = (e) => {
        const d = e.data, t0 = performance.now();
        if (d.t === "kit") {
          const r = refs.get(d.id), n = d.g.length / 2;
          if (r) Object.assign(r, { a: d.a, g: d.g, vt: new Float64Array(n), st: new Float64Array(n), ev: new Array(n).fill(null), es: new Array(n).fill(null) }), (need = true);
        } else if (d.t === "see") seen(d);
        Perf.busy += performance.now() - t0;
      };
      w.onerror = (e) => (console.error("kit-worker", e.message), (busy = false));
      w.postMessage({ t: "geo", b: ext() });
      return w;
    }
    // 部品の形の端(ワーカーが、部品を囲む箱を作るのに使う)。種類ごとに、大きさを掛ける分の [x0, x1, y0, y1, z0, z1] と、伸びないずらし(kofs)の同じ並び
    function ext() {
      const G = kitGeos(), b = new Float32Array(G.length * 12);
      G.forEach((g, k) => [g.attributes.position.array, g.attributes.kofs.array].forEach((a, q) => {
        for (let d = 0; d < 3; d++) {
          let lo = 1e9, hi = -1e9;
          for (let i = d; i < a.length; i += 3) (lo = Math.min(lo, a[i])), (hi = Math.max(hi, a[i]));
          b.set([lo, hi], k * 12 + q * 6 + d * 2);
        }
      }));
      return b;
    }
    // 部品の種類ごとの描く物。[見える分, 影だけの分(影を落とす部品だけ)]
    function init() {
      const THREE = T();
      pools = kitGeos().map((geo, k) => [0, 1].map((sh) => {
        if (sh && !KIT_SHADOW[k]) return null;
        const m = new THREE.InstancedMesh(geo.clone(), kitMat(), 0), P = { m, A: null, ib: null, cap: 0, n: 0, dead: 0, b: [] };
        fit(P, 512);
        m.getMatrixAt = (i, q) => void q.fromArray(P.A, i * F); // (置き方の行列だけの並びではないので)
        m.castShadow = KIT_SHADOW[k];
        m.receiveShadow = true;
        m.frustumCulled = m.matrixAutoUpdate = false;
        m.userData.kit = true;
        if (sh) {
          // 影だけの分: 影の地図には描き、画面と映り込みには描かない(建物のうしろで見えないが、影は見えることがある)
          let n = 0;
          m.onBeforeRender = () => ((n = m.count), (m.count = 0));
          m.onAfterRender = () => void (m.count = n);
        }
        scene.add(m);
        return P;
      }));
    }
    // 入れ物を cap 個ぶんにする(中身は写す)
    function fit(P, cap) {
      const THREE = T(), A = new Float32Array(cap * F), ib = new THREE.InstancedInterleavedBuffer(A, F), at = (n, o) => new THREE.InterleavedBufferAttribute(ib, n, o);
      if (P.A) A.set(P.A.subarray(0, P.n * F)), P.m.geometry.dispose(); // 前の入れ物は、描画の装置からも片づける
      ib.setUsage(THREE.DynamicDrawUsage);
      Object.assign(P, { A, ib, cap });
      (P.m.instanceMatrix = at(16, 0)), (P.m.instanceColor = at(3, 16));
      P.m.geometry.setAttribute("anc", at(4, 19));
      P.m.geometry.setAttribute("kfl", at(1, 23));
    }
    // i0〜i1 個めを書きかえた(描画の装置へは、書きかえた所だけを送る)
    function touch(P, i0, i1) {
      const u = P.ib.updateRange;
      let a = i0 * F, b = i1 * F;
      if (u.count > 0) (a = Math.min(a, u.offset)), (b = Math.max(b, u.offset + u.count)); // 前の分が、まだ送られていない
      (u.offset = a), (u.count = b - a), (P.ib.needsUpdate = true);
      P.m.count = P.n;
    }
    // 升 g の部品を足す。sh: 影だけの分
    function put(r, g, sh) {
      const { a } = r, i0 = r.g[g * 2], end = i0 + r.g[g * 2 + 1], e = { r, g, sh, dead: false, ps: [] };
      const ax = a[i0 * KIT_STRIDE + 11], az = a[i0 * KIT_STRIDE + 13], hs = Math.sin(ax * 12.9898 + az * 78.233) * 43758.5453, t0 = r.t0 + (hs - Math.floor(hs)) * 0.9; // 立ち上がり始める時刻(壁の popAttr と同じ決め方)
      for (let i = i0; i < end; ) {
        const k = a[i * KIT_STRIDE], P = pools[k][sh];
        let j = i + 1;
        while (j < end && a[j * KIT_STRIDE] === k) j++;
        if (P) {
          const n = j - i, s = P.n;
          if (s + n > P.cap) fit(P, Math.max(P.cap * 2, s + n));
          const A = P.A;
          for (let q = i, o = q * KIT_STRIDE, p = s * F; q < j; q++, o += KIT_STRIDE, p += F) {
            const c = Math.cos(a[o + 4]), d = Math.sin(a[o + 4]), sx = a[o + 5], sz = a[o + 7];
            (A[p] = c * sx), (A[p + 1] = 0), (A[p + 2] = -d * sx), (A[p + 3] = 0);
            (A[p + 4] = 0), (A[p + 5] = a[o + 6]), (A[p + 6] = 0), (A[p + 7] = 0);
            (A[p + 8] = d * sz), (A[p + 9] = 0), (A[p + 10] = c * sz), (A[p + 11] = 0);
            (A[p + 12] = a[o + 1]), (A[p + 13] = a[o + 2] + r.y), (A[p + 14] = a[o + 3]), (A[p + 15] = 1);
            (A[p + 16] = a[o + 8]), (A[p + 17] = a[o + 9]), (A[p + 18] = a[o + 10]);
            (A[p + 19] = a[o + 11]), (A[p + 20] = a[o + 12] + r.y), (A[p + 21] = a[o + 13]), (A[p + 22] = t0);
            A[p + 23] = a[o + 14];
          }
          P.n += n;
          P.b.push({ e, s, n });
          e.ps.push(P, n);
          touch(P, s, P.n);
        }
        i = j;
      }
      (sh ? r.es : r.ev)[g] = e;
      ents.push(e);
    }
    function kill(e) {
      e.dead = true;
      (e.sh ? e.r.es : e.r.ev)[e.g] = null;
      for (let i = 0; i < e.ps.length; i += 2) e.ps[i].dead += e.ps[i + 1];
    }
    // 待っている升を出す。部品は1コマに max 個まで(走っている間は、画面が引っかからない量にする)
    function work(max) {
      let i = 0;
      for (let n = 0; i < todo.length && n < max; i += 3) {
        const r = todo[i], g = todo[i + 1], sh = todo[i + 2];
        if (!r.show || (sh ? r.es : r.ev)[g]) continue;
        n += r.g[g * 2 + 1];
        put(r, g, sh);
      }
      if (i) todo.splice(0, i);
    }
    // 片づけた物の分を、前へ詰める
    function pack(P) {
      let c = 0, j = 0, from = -1;
      for (const b of P.b) {
        if (b.e.dead) continue;
        if (b.s !== c) P.A.copyWithin(c * F, b.s * F, (b.s + b.n) * F), from < 0 && (from = c), (b.s = c);
        c += b.n;
        P.b[j++] = b;
      }
      (P.b.length = j), (P.n = c), (P.dead = 0);
      if (P.cap > 65536 && c * 6 < P.cap) fit(P, Math.max(32768, c * 2)), (P.m.count = c); // 入れ物が大きすぎるときは、小さくする
      else if (from >= 0) touch(P, from, c);
      else P.m.count = c;
    }
    // すぐ消さないといけないとき(隠された・はずされた): 全部の種類をいま詰める
    function packAll() {
      for (const pp of pools) for (const P of pp) if (P && P.dead) pack(P);
      ents = ents.filter((e) => !e.dead);
    }
    // ふだん: 毎コマ1種類ずつ、すき間が増えた物だけを詰める(見えない物が少し残っていても、絵は同じ)
    let turn = 0;
    function tidy() {
      const P = pools[(turn >> 1) % pools.length][turn & 1];
      turn++;
      if (P && P.dead > Math.max(400, P.n * 0.25)) pack(P);
    }
    // 見える升の知らせが来た
    function seen(d) {
      const now = performance.now();
      busy = false;
      gap += (Math.min(1500, now - asked) - gap) * 0.3;
      Object.assign(stat, { ms: d.ms, all: d.all, walls: d.walls, asks: stat.asks + 1 });
      // 新しく見える升は、出す順(近い順)に並べておき、下の work で少しずつ出す
      todo = [];
      for (const [l, sh] of [[d.v, 0], [d.s, 1]])
        for (let i = 0; i < l.length; i += 2) {
          const r = refs.get(l[i]), g = l[i + 1];
          if (!r || !r.g) continue;
          (sh ? r.st : r.vt)[g] = now;
          if (r.show && !(sh ? r.es : r.ev)[g]) todo.push(r, g, sh);
        }
      (stat.seen = d.v.length / 2), (stat.shade = d.s.length / 2);
      for (const r of refs.values()) if (r.on && r.on <= d.n) r.at = now; // この印の分も、見えるかどうかが決まった
      let j = 0;
      for (const e of ents) {
        if (now - (e.sh ? e.r.st : e.r.vt)[e.g] > KEEP) kill(e);
        else ents[j++] = e;
      }
      ents.length = j;
    }
    // 印の置いてある所をたどる: 場面に入っているか・見えているか・高さのずれ
    const place = { inn: false, vis: false, y: 0 };
    function where(o) {
      (place.inn = false), (place.vis = !!o), (place.y = 0);
      for (; o; o = o.parent) {
        if (!o.visible) place.vis = false;
        place.y += o.position.y;
        if (rising.length && rising.some((q) => q.m === o)) place.vis = false; // 立ち上がっている途中(終わってから出す)
        if (o === scene) place.inn = true;
      }
      if (!place.inn) place.vis = false;
      return place;
    }
    // 毎コマ: 隠れた・はずされた印の部品をすぐ消す。見えるようになった印の部品を出す
    function watch(now) {
      let cut = false;
      for (const r of refs.values()) {
        const p = where(r.o), v = p.vis && !!r.g;
        if (p.inn) r.seen = true;
        else if (r.seen || ++r.idle > 12000) {
          free(r); // (場面からはずされた・ずっと使われなかった)
          cut = true;
          continue;
        }
        if (r.wall) continue;
        if (v && r.show && Math.abs(p.y - r.y) > 0.01) {
          // 組の高さが変わった: いったん片づけて、新しい高さで出し直す
          for (const e of ents) if (e.r === r && !e.dead) kill(e);
          (r.show = false), (cut = true);
        }
        if (v === r.show) continue;
        r.show = v;
        if (v) {
          r.y = p.y;
          // 小さな組(塀など)は、すぐ全部出す(前の物と入れかえるとき、すき間ができないように)。大きな組は、近い順に少しずつ
          const l = r.a.length < 4000 * KIT_STRIDE ? null : todo;
          for (let g = 0; g < r.vt.length; g++) {
            const sh = r.vt[g] && now - r.vt[g] < KEEP ? 0 : r.st[g] && now - r.st[g] < KEEP ? 1 : -1;
            if (sh >= 0) l ? l.push(r, g, sh) : put(r, g, sh);
          }
        } else {
          for (const e of ents) if (e.r === r && !e.dead) kill(e);
          cut = true;
        }
      }
      if (cut) packAll();
    }
    function free(r) {
      for (const e of ents) if (e.r === r && !e.dead) kill(e);
      refs.delete(r.id);
      w.postMessage({ t: "del", id: r.id });
    }
    // 毎コマ(カメラの場所が決まったあと)
    function update(me) {
      if (!refs.size) return;
      const now = performance.now(), c = camera.position;
      watch(now);
      if (todo.length) work(riding() ? 2500 : 30000);
      tidy();
      const mv = last ? Math.hypot(c.x - last.x, c.y - last.y, c.z - last.z) : 1e9;
      if (!busy && (need || now - asked > 60 || mv > 1.5)) ask(now, c, mv, me);
      Perf.busy += performance.now() - now;
    }
    function ask(now, c, mv, me) {
      stat.n = (stat.n || 0) + 1;
      for (const r of refs.values()) {
        // 場面に入る前の印も(置く先 par が見えていれば)、先に調べておく。出した瞬間から、部品がそろうように
        const p = where(r.o.parent || r.par);
        let v = p.vis && (r.wall || !!r.g);
        if (r.wall) {
          // 壁は、見せ始めて立ち上がり終わってから、うしろを隠す物に数える(出はじめるのが 0〜0.95秒後。そこから 0.2秒で立つ)
          if (!v || !r.o.visible || !r.o.parent) r.t1 = 0;
          else if (!r.t1) r.t1 = popU.uPopT.value + 1.2;
          v = v && r.t1 > 0 && popU.uPopT.value > r.t1;
        }
        if (v !== !!r.on || (v && Math.abs(p.y - r.wy) > 0.01)) (r.on = v ? stat.n : 0), (r.at = 0), (r.wy = p.y), w.postMessage({ t: "on", id: r.id, v: v ? 1 : 0, y: p.y });
      }
      // 見る場所: 今の所と、このまま進んだ先の2か所(次の知らせが届くまでに進む分)と、映り込みを撮る所(自分のまわり。これも、進んだ先で)
      const eye = [c.x, c.y, c.z], dt = Math.max(16, now - asked);
      let k = 0;
      if (last && mv > 0.05 && mv < 60 && dt < 2000) {
        k = Math.max(100, Math.min(900, gap * 1.3 + 30)) / dt;
        for (const f of [k, k * 2]) eye.push(c.x + (c.x - last.x) * f, c.y + (c.y - last.y) * f, c.z + (c.z - last.z) * f);
      }
      if (Refl.on()) eye.push(me.x + (k && (me.x - last.mx) * k), me.y + 2.3 + (k && (me.y - last.my) * k), me.z + (k && (me.z - last.mz) * k));
      let sun = null;
      if (lights.sun.castShadow) {
        // 影の範囲(太陽から見た四角)。a・b = 横と縦の軸、l = 太陽の向き
        const d = lights.sun.userData.dir || [0, 1, 0], dl = Math.hypot(d[0], d[1], d[2]) || 1, l = [d[0] / dl, d[1] / dl, d[2] / dl], rl = Math.hypot(l[2], l[0]) || 1, a = [l[2] / rl, 0, -l[0] / rl], t = lights.sun.target.position;
        sun = { c: [t.x, t.y, t.z], a, b: [l[1] * a[2], l[2] * a[0] - l[0] * a[2], -l[1] * a[0]], l, r: lights.sun.shadow.camera.right, m: 10 };
      }
      const shops = [];
      for (const v of popU.uShops.value || []) if (v.z > 0) shops.push(v.x, v.y, v.z);
      w.postMessage({ t: "see", n: stat.n, eye, sun, shops });
      (busy = true), (asked = now), (need = false), (last = { x: c.x, y: c.y, z: c.z, mx: me.x, my: me.y, mz: me.z });
    }
    const mark = (r) => {
      const o = new (T().Object3D)();
      r.o = o;
      o.userData.kitRef = r.id;
      refs.set(r.id, r);
      return o;
    };
    return {
      init,
      update,
      // a: 部品の並び(渡したあとは使えなくなる)。now: すぐに出す(立ち上がる動きなし)。par: これから置く先(先に調べておく)
      add(a, now, par) {
        const id = ++seq;
        start().postMessage({ t: "kit", id, a }, [a.buffer]);
        return mark({ id, wall: false, par: par || null, a: null, g: null, show: false, on: 0, at: 0, y: 0, t0: now ? -100 : popU.uPopT.value + 0.05, idle: 0 });
      },
      // a: 壁の上の辺の並び
      wall(a) {
        const id = ++seq;
        start().postMessage({ t: "wall", id, a }, [a.buffer]);
        return mark({ id, wall: true, on: 0, t1: 0, y: 0, idle: 0 });
      },
      // この印の部品が、もう出せるか(並べ終わって、見えるかどうかも決まった)
      ready(o) {
        const r = refs.get(o.userData.kitRef);
        return !r || (!!r.g && (r.at > 0 || !where(o.parent || r.par).vis));
      },
      stat: () => Object.assign({ refs: refs.size, ents: ents.length, drawn: pools ? pools.map((p) => p.map((P) => (P ? P.n : 0))) : null, gap, todo: todo.length / 3 }, stat),
    };
  })();
  // anc の4つ目(出はじめる時刻)を入れる。建物ごとに少しずつずらす
  function popAttr(geo, anc) {
    const n = anc.length / 3, a = new Float32Array(n * 4), t0 = popU.uPopT.value + 0.05;
    for (let i = 0; i < n; i++) {
      const x = anc[i * 3], z = anc[i * 3 + 2];
      a[i * 4] = x;
      a[i * 4 + 1] = anc[i * 3 + 1];
      a[i * 4 + 2] = z;
      const hsh = Math.sin(x * 12.9898 + z * 78.233) * 43758.5453;
      a[i * 4 + 3] = t0 + (hsh - Math.floor(hsh)) * 0.9;
    }
    geo.setAttribute("anc", new (T().BufferAttribute)(a, 4));
  }
  // 街や道を作る仕事は、1コマで使う時間を決めて、何コマかに分けて進める(作っている間に画面が止まらないように)
  // 1コマで使ってよい長さ。60Hz のときの長さを、速い画面では短くする(120Hz なら半分。1コマが 8.3ミリ秒しかないので、同じ長さだとコマ落ちする。
  // コマの数が倍あるので、できあがるまでの時間は同じ)。コマ数がとても少ない端末では、1コマの2割まで(間に合わなくならないように)。
  // 走り出す前は、早く街を出すために短くしない
  // held: スタートの列で、合図が動き出すのを待っている間。だれも走っていないので、街を作る仕事を多めに進めて、早く始める
  const held = () => !!sim && !sim.paused && raceOn() && Race.held();
  const riding = () => !!sim && !sim.paused && !held();
  const share = (ms) => (riding() ? Math.max(ms * Math.min(1, 60 / Rate.hz()), Perf.usual > 30 ? Math.min(100, Perf.usual * 0.2) : 0) : ms);
  // ms: 走っている間に、1コマで使ってよい長さ。load: 走り出す前に、1コマで使ってよい長さ。
  // 走っている間は、ほかの仕事が同じコマで使った分と合わせて 6ms(120Hz なら 3ms)をこえたら、続きを次のコマへ回す。
  // rest() = 使いすぎていたら次のコマまで待つ / rest.due() = 待つときか
  const slicer = (ms, load = ms) => {
    let t0 = performance.now();
    const due = () => {
      const d = performance.now() - t0;
      if (riding()) return d >= share(ms) || Perf.busy + d >= share(6);
      return d >= load || (held() && Perf.busy + d >= 40);
    };
    const rest = async () => {
      if (!due()) return;
      Perf.busy += performance.now() - t0;
      await new Promise((res) => {
        let done = false;
        const go = () => done || ((done = true), res());
        requestAnimationFrame(go);
        setTimeout(go, 80); // 画面が裏にあるときも進める
      });
      t0 = performance.now();
    };
    rest.due = due;
    rest.end = () => ((Perf.busy += performance.now() - t0), (t0 = performance.now())); // 終わったとき: 使った長さを数えに入れる
    return rest;
  };
  // 途中で区切れる仕事(ジェネレーター)を、最後まで進める。grow = 少しずつ / whole = 一度に
  async function grow(g, rest) {
    for (;;) {
      const r = g.next();
      if (r.done) return r.value;
      if (rest.due()) await rest();
    }
  }
  function whole(g) {
    for (;;) {
      const r = g.next();
      if (r.done) return r.value;
    }
  }
  // 大きな絵を、細い帯に分けて描画の装置へ送る道具。1枚まとめて送ると、送り終わるまで画面が止まる(建物の写真は1枚 64MB ある)
  const Rows = {
    // 場所だけを用意したテクスチャ(中身は、あとから send で入れる)
    empty(w, h) {
      const tx = new (T().Texture)({ width: w, height: h });
      tx.isFramebufferTexture = true; // three.js に「絵は無い。場所だけ用意する」と伝える
      tx.needsUpdate = true;
      return tx;
    },
    // src(ImageBitmap か ImageData)を、上から y 行目へ入れる。mip: 最後の帯で、縮めた絵(ミップマップ)も作る
    send(tx, src, y, mip) {
      tx.generateMipmaps = !!mip;
      renderer.copyTextureToTexture({ x: 0, y }, { image: src }, tx);
    },
  };
  // 地図の建物を、PLATEAU と同じワーカー(plateau-worker.js の "osm")で仕上げる。ワーカーは地図の建物だけの別のもの(高さは本当の高さのまま)
  let osmW = null;
  const osmWait = new Map();
  function osmBld(part) {
    if (!osmW) {
      const me = document.querySelector('script[src*="js/city.js"]');
      const v = me && me.src.includes("?") ? "?" + me.src.split("?")[1] : "";
      osmW = new Worker("js/plateau-worker.js" + v);
      osmW.postMessage({ type: "init", route: { xy: route.xy, lat0: route.lat0, lon0: route.lon0, kx: route.kx, kz: route.kz }, clear: CLEAR, terrain: true });
      osmW.onmessage = (e) => {
        const w = osmWait.get(e.data.id);
        osmWait.delete(e.data.id);
        if (w) w(e.data);
      };
      osmW.onerror = () => {
        for (const w of osmWait.values()) w({ error: "worker" });
        osmWait.clear();
      };
    }
    return new Promise((res) => {
      const id = Math.random();
      osmWait.set(id, res);
      osmW.postMessage({ type: "osm", id, part }, [part.pos.buffer, part.idx.buffer, part.bid.buffer]);
    });
  }
  // 地図の建物の塊(rec)を、仕上げた形にする。PLATEAU の実物の建物が来る所(読む区画の中)では、どうせ隠れるので仕上げない
  // (PLATEAU を切ったときや、区画の外・読めなかった所で見えるようになったら、そのときに仕上げる)
  function osmDetailMaybe(rec) {
    if (!rec.raw || rec.busy || rec.dead || !rec.mesh.visible || (plateauOn && Plateau.leafAt(rec.cx, rec.cz))) return;
    rec.busy = true;
    const raw = rec.raw;
    rec.raw = null;
    osmBld(raw).then((d) => {
      rec.busy = false;
      if (rec.dead || !d || d.error || !d.groups) return;
      // 立ち上がる動きは塊ごと(riseIn)なので、anc の時刻は昔にしておく
      for (const g of d.groups) {
        const n = g.anc.length / 3, a4 = new Float32Array(n * 4);
        for (let i = 0; i < n; i++) (a4[i * 4] = g.anc[i * 3]), (a4[i * 4 + 1] = g.anc[i * 3 + 1]), (a4[i * 4 + 2] = g.anc[i * 3 + 2]), (a4[i * 4 + 3] = -100);
        g.anc = a4;
      }
      rec.det = { groups: d.groups };
      // まずはこの塊だけの形で出す(すぐ見える)。あとでタイルの中の塊をまとめて描き直す(osmMerge)
      osmOwn(rec);
      const cg = rec.mesh;
      cg.remove(rec.simple);
      rec.simple.geometry.dispose();
      rec.simple = null;
      if (d.inst && d.inst.length) cg.add(Kit.add(d.inst, true));
      if (d.occ && d.occ.length) cg.add(Kit.wall(d.occ));
      if (d.foot && d.foot.length) Yard.attach(rec.yk, d.foot, cg, true);
      osmMergeLater(rec.tg);
    });
  }
  // 仕上げた形から描く物を作る。外壁は種類ごと・500m のます目ごとに1つ(PLATEAU の写真のない建物と同じ材質)。recs: まとめる塊
  function osmDetMeshes(recs) {
    const THREE = T(), out = [], fac = new Map();
    for (const r of recs) {
      const ck = Math.floor(r.cx / 500) + ":" + Math.floor(r.cz / 500);
      for (const g of r.det.groups) {
        const key = g.style + "|" + ck;
        let l = fac.get(key);
        if (!l) fac.set(key, (l = []));
        l.push(g);
      }
    }
    for (const gs of fac.values()) {
      const cat = (k) => {
        if (gs.length === 1) return gs[0][k];
        let n = 0;
        for (const g of gs) n += g[k].length;
        const a = new gs[0][k].constructor(n);
        n = 0;
        for (const g of gs) a.set(g[k], n), (n += g[k].length);
        return a;
      };
      const geo = new THREE.BufferGeometry();
      geo.setAttribute("position", new THREE.BufferAttribute(cat("pos"), 3));
      geo.setAttribute("normal", new THREE.BufferAttribute(cat("nor"), 3, true));
      geo.setAttribute("uv", new THREE.BufferAttribute(cat("uv"), 2));
      geo.setAttribute("color", new THREE.BufferAttribute(cat("col"), 3, true));
      geo.setAttribute("anc", new THREE.BufferAttribute(cat("anc"), 4));
      geo.computeBoundingSphere();
      const m = CamHit.mark(new THREE.Mesh(geo, mats.fac[gs[0].style] || mats.bld));
      m.castShadow = m.receiveShadow = true;
      out.push(m);
    }
    return out;
  }
  const dropMeshes = (g) => g.traverse((o) => (o.isInstancedMesh && o.dispose(), o.geometry && o.geometry.dispose()));
  // 塊だけの形(まとめた形に入っていない間)。塊の組(rec.mesh)の中に置くので、立ち上がる動き・隠すのも塊ごと
  function osmOwn(rec) {
    if (rec.own || !rec.det) return;
    rec.own = new (T().Group)();
    for (const m of osmDetMeshes([rec])) rec.own.add(m);
    rec.mesh.add(rec.own);
  }
  // タイルの中の仕上がった塊を、まとめて描く(描く回数を減らす。見た目は同じ)。
  // 見えている・立ち上がり終わった塊だけをまとめ、その塊だけの形は捨てる。見える塊が変わったら、すぐまとめ直す
  function osmMergeLater(group) {
    // (塊が続けて仕上がる間は待つ。毎回まとめ直さない)
    if (!group) return;
    clearTimeout(group.userData.mTo);
    group.userData.mTo = setTimeout(() => ((group.userData.mTo = 0), osmMerge(group)), 700);
  }
  function osmMerge(group) {
    const chunks = group.userData.chunks || [];
    if (chunks.some((r) => r.dead)) return;
    const rise = new Set(rising.map((r) => r.m));
    const recs = chunks.filter((r) => r.det && r.mesh.visible && !rise.has(r.mesh) && !r.busy);
    if (chunks.some((r) => r.det && r.mesh.visible && rise.has(r.mesh))) osmMergeLater(group);
    const sig = recs.length > 1 ? recs.map((r) => r.yk).join(",") : "";
    const old = group.userData.merged;
    if ((old ? old.userData.sig : "") === sig) return;
    if (old) group.remove(old), dropMeshes(old), (group.userData.merged = null);
    const inM = new Set(sig ? recs : []);
    // まとめに入らない塊は、その塊だけの形で(見えている物だけ作る)
    for (const r of chunks) {
      if (!r.det) continue;
      if (inM.has(r)) {
        if (r.own) r.mesh.remove(r.own), dropMeshes(r.own), (r.own = null);
      } else if (r.mesh.visible) osmOwn(r);
    }
    if (!sig) return;
    const mg = new (T().Group)();
    for (const m of osmDetMeshes(recs)) mg.add(m);
    mg.userData.sig = sig;
    group.userData.merged = mg;
    group.add(mg);
  }
  async function buildTile(data, ix, iy) {
    const THREE = T();
    const group = new THREE.Group();
    const rest = slicer(5, 40);
    await Curb.addOsm(ix + ":" + iy, data, rest); // 道ばたの物を置くときの「車道の上か」の判定に、この区画の道の線も使う
    // 高架(橋の線)は、桁や橋脚のある形にする。地面の道としては描かない
    let xp = null;
    try {
      xp = Xing.plan(data, ix, iy, false, 0);
      await rest();
      const xm = await Xing.build(xp, rest);
      if (xm) group.add(xm);
    } catch (e) {
      console.error(e);
      xp = null;
    }
    // 建物(250m の塊ごとに別の組にする。実物の建物=PLATEAU が届いた塊は隠す)
    // 形(箱)はここで作り、外壁の模様・寄棟の屋根・窓枠などの細部は、PLATEAU の写真のない建物と同じ作り方(ワーカー)で足す。
    // ワーカーが使えないときだけ、前の簡単な材質(mats.bld)で描く
    {
      const chunks = new Map(), bcut = [];
      group.userData.bcut = bcut;
      let pos, nor, uv, col, wp, wi, wb, nb;
      const chunkOf = (x, z) => {
        const key = Math.floor(x / 250) + ":" + Math.floor(z / 250);
        let ch = chunks.get(key);
        if (!ch) chunks.set(key, (ch = { key, cx: (Math.floor(x / 250) + 0.5) * 250, cz: (Math.floor(z / 250) + 0.5) * 250, pos: [], nor: [], uv: [], col: [], wp: [], wi: [], wb: [], nb: 0, fp: [] }));
        return ch;
      };
      const push = (x, y, z, nx, ny, nz, u, v, c) => {
        pos.push(x, y, z);
        nor.push(nx, ny, nz);
        uv.push(u, v);
        col.push(c[0], c[1], c[2]);
      };
      const PAL = [[0.82, 0.8, 0.76], [0.7, 0.72, 0.76], [0.86, 0.84, 0.8], [0.62, 0.6, 0.6], [0.78, 0.7, 0.62], [0.66, 0.7, 0.72]].map((c) => c.map((v) => v ** 2.2)); // 見た目の色(sRGB)→ 描く色(リニア)
      for (const [id, h0, ll] of data.b) {
        await rest();
        if (!isNear(project(ll[0], ll[1]))) continue;
        const pts = [];
        for (let i = 0; i < ll.length; i += 2) pts.push(project(ll[i], ll[i + 1]));
        if (pts.length > 3 && pts[0][0] === pts[pts.length - 1][0] && pts[0][1] === pts[pts.length - 1][1]) pts.pop();
        if (pts.length < 3) continue;
        // 走る道の上に重なる建物は建てない(建物に当たらないように)。輪郭は取っておいて、地面の写真に写った屋根を舗装に見せる
        // 道の中心から CLEAR より近くても、道の外にあって走る線から離れている家は建てる(nearOK)
        if (onRoute(pts) && (onRoute(pts, NEAR_HARD) || !nearOK(pts))) {
          bcut.push(pts);
          continue;
        }
        let area = 0;
        for (let i = 0; i < pts.length; i++) {
          const a = pts[i], b = pts[(i + 1) % pts.length];
          area += a[0] * b[1] - b[0] * a[1];
        }
        if (Math.abs(area) < 8) continue; // とても小さいものは省く
        if (area < 0) pts.reverse();
        const chq = chunkOf(pts[0][0], pts[0][1]);
        chq.fp.push(pts); // 輪郭(この塊が見えているとき、まわりの地面の写真の屋根を舗装に見せる)
        ({ pos, nor, uv, col, wp, wi, wb } = chq);
        nb = chq.nb++;
        // 地面の高さ: 輪郭のいちばん低い所に建てて、少し埋める(坂で浮かないように)
        let gb = 1e9;
        for (const q of pts) gb = Math.min(gb, H(q[0], q[1]));
        gb -= 0.4;
        const k = hash(id);
        // 高さがわからない建物は、広さから見当をつける(広いほど高め)
        const h = h0 || Math.min(40, 5.5 + k * 5 + Math.sqrt(Math.abs(area) / 2) * 0.22);
        const c = PAL[Math.floor(hash(id + 7) * PAL.length)];
        const cr = [c[0] * 0.33, c[1] * 0.33, c[2] * 0.35];
        let per = hash(id + 3) * 8;
        for (let i = 0; i < pts.length; i++) {
          const a = pts[i], b = pts[(i + 1) % pts.length];
          const dx = b[0] - a[0], dz = b[1] - a[1], L = Math.hypot(dx, dz);
          if (L < 0.05) continue;
          const nx = dz / L, nz = -dx / L;
          const u0 = per / 28, u1 = (per + L) / 28, v1 = h / 25.6;
          per += L;
          push(a[0], gb, a[1], nx, 0, nz, u0, 0, c);
          push(b[0], gb, b[1], nx, 0, nz, u1, 0, c);
          push(b[0], gb + h, b[1], nx, 0, nz, u1, v1, c);
          push(a[0], gb, a[1], nx, 0, nz, u0, 0, c);
          push(b[0], gb + h, b[1], nx, 0, nz, u1, v1, c);
          push(a[0], gb + h, a[1], nx, 0, nz, u0, v1, c);
          // ワーカーへ渡す形: 面の向きは点の順(外向き)で決まる
          const v = wp.length / 3;
          wp.push(a[0], gb, a[1], b[0], gb, b[1], b[0], gb + h, b[1], a[0], gb + h, a[1]);
          wi.push(v, v + 2, v + 1, v, v + 3, v + 2);
          wb.push(nb, nb, nb, nb);
        }
        const tri = THREE.ShapeUtils.triangulateShape(pts.map((p) => new THREE.Vector2(p[0], p[1])), []);
        for (const t of tri) for (const i of [t[0], t[2], t[1]]) push(pts[i][0], gb + h, pts[i][1], 0, 1, 0, 0.004, 0.004, cr);
        const v0 = wp.length / 3;
        for (const q of pts) wp.push(q[0], gb + h, q[1]), wb.push(nb);
        for (const t of tri) {
          const A = pts[t[0]], B = pts[t[1]], Cq = pts[t[2]], up = (B[1] - A[1]) * (Cq[0] - A[0]) - (B[0] - A[0]) * (Cq[1] - A[1]) > 0;
          wi.push(v0 + t[0], up ? v0 + t[1] : v0 + t[2], up ? v0 + t[2] : v0 + t[1]);
        }
      }
      group.userData.chunks = [];
      for (const ch of chunks.values()) {
        if (!ch.pos.length) continue;
        await rest();
        // まずは前の簡単な形(すぐ出せる)。PLATEAU の無い所で見えるようになったら、ワーカーで仕上げた形に取りかえる(osmDetail)
        const cg = new THREE.Group();
        const geo = new THREE.BufferGeometry();
        geo.setAttribute("position", new THREE.Float32BufferAttribute(ch.pos, 3));
        geo.setAttribute("normal", new THREE.Float32BufferAttribute(ch.nor, 3));
        geo.setAttribute("uv", new THREE.Float32BufferAttribute(ch.uv, 2));
        geo.setAttribute("color", new THREE.Float32BufferAttribute(ch.col, 3));
        const m = CamHit.mark(new THREE.Mesh(geo, mats.bld));
        m.castShadow = true;
        cg.add(m);
        cg.visible = !G3.on() && !(plateauOn && Plateau.hasAt(ch.cx, ch.cz));
        group.add(cg);
        const rec = { tg: group, cx: ch.cx, cz: ch.cz, mesh: cg, simple: m, fp: ch.fp, yk: "o:" + ix + ":" + iy + ":" + ch.key, raw: { pos: new Float32Array(ch.wp), idx: new Uint32Array(ch.wi), bid: new Int32Array(ch.wb) } };
        group.userData.chunks.push(rec);
        osmDetailMaybe(rec);
      }
    }
    // 道
    {
      const pos = [], nor = [], uv = [], col = [];
      for (let ri = 0; ri < data.r.length; ri++) {
        const [id, kind, ll, tunnel] = data.r[ri];
        await rest();
        if (tunnel || (xp && xp.elev.has(ri))) continue;
        const rail = kind === "rail";
        const w = rail ? 3.6 : ROAD_W[kind] || 4, big = w >= 9, walk = w <= 3 && !rail;
        const y = rail ? 0.07 : big ? 0.05 : walk ? 0.02 : 0.035;
        const c = rail ? [1.9, 1.5, 1.2] : walk ? [1.5, 1.42, 1.3] : [1, 1, 1];
        const p0 = [];
        for (let i = 0; i < ll.length; i += 2) p0.push(project(ll[i], ll[i + 1]));
        if (!isNear(p0[0]) && !isNear(p0[p0.length - 1])) continue;
        // 坂にそわせるため、10mごとに点を足す
        const p = [p0[0]];
        for (let i = 1; i < p0.length; i++) {
          const a = p0[i - 1], b = p0[i], n = Math.ceil(Math.hypot(b[0] - a[0], b[1] - a[1]) / 10);
          for (let k = 1; k <= n; k++) p.push([a[0] + ((b[0] - a[0]) * k) / n, a[1] + ((b[1] - a[1]) * k) / n]);
        }
        let run = 0;
        const side = (i) => {
          const a = p[Math.max(0, i - 1)], b = p[Math.min(p.length - 1, i + 1)];
          const dx = b[0] - a[0], dz = b[1] - a[1], L = Math.hypot(dx, dz) || 1;
          return [(dz / L) * w * 0.5, (-dx / L) * w * 0.5];
        };
        for (let i = 0; i < p.length - 1; i++) {
          const a = p[i], b = p[i + 1], L = Math.hypot(b[0] - a[0], b[1] - a[1]);
          const sa = side(i), sb = side(i + 1);
          const u0 = big ? 0 : 0.14, u1 = big ? 1 : 0.4;
          const v0 = run / 10, v1 = (run + L) / 10;
          run += L;
          const q = [
            [a[0] - sa[0], a[1] - sa[1], u0, v0], [a[0] + sa[0], a[1] + sa[1], u1, v0], [b[0] + sb[0], b[1] + sb[1], u1, v1],
            [a[0] - sa[0], a[1] - sa[1], u0, v0], [b[0] + sb[0], b[1] + sb[1], u1, v1], [b[0] - sb[0], b[1] - sb[1], u0, v1],
          ];
          // 掘り下げた所(アンダーパス)には描かない。線路だけは、ふたの上をもとの地面の高さで渡る
          const zn = Xing.any() ? Xing.zone((a[0] + b[0]) / 2, (a[1] + b[1]) / 2) : 0;
          if (zn && !(rail && zn === 2)) continue;
          for (const [x, z, u, v] of q) {
            pos.push(x, y + Terrain.h0(x, z), z);
            nor.push(0, 1, 0);
            uv.push(u, v);
            col.push(c[0], c[1], c[2]);
          }
        }
      }
      if (pos.length) {
        const geo = new THREE.BufferGeometry();
        geo.setAttribute("position", new THREE.Float32BufferAttribute(pos, 3));
        geo.setAttribute("normal", new THREE.Float32BufferAttribute(nor, 3));
        geo.setAttribute("uv", new THREE.Float32BufferAttribute(uv, 2));
        geo.setAttribute("color", new THREE.Float32BufferAttribute(col, 3));
        const m = new THREE.Mesh(geo, mats.road);
        m.material.side = THREE.DoubleSide;
        group.add(m);
      }
    }
    // 公園・水面・学校や病院の敷地(地面の色を変える)
    {
      const pos = [], col = [];
      const COL = { water: [0.16, 0.36, 0.62], park: [0.2, 0.42, 0.24], campus: [0.42, 0.38, 0.3], hospital: [0.44, 0.32, 0.34], rail: [0.26, 0.24, 0.24], ground: [0.5, 0.44, 0.34] };
      for (const [kind, ll] of data.a || []) {
        await rest();
        const pts = [];
        for (let i = 0; i < ll.length; i += 2) pts.push(project(ll[i], ll[i + 1]));
        if (pts.length > 3 && pts[0][0] === pts[pts.length - 1][0] && pts[0][1] === pts[pts.length - 1][1]) pts.pop();
        if (pts.length < 3 || !pts.some(isNear)) continue;
        const c = COL[kind] || COL.park, y = kind === "water" ? 0.024 : 0.018;
        const tri = THREE.ShapeUtils.triangulateShape(pts.map((q) => new THREE.Vector2(q[0], q[1])), []);
        for (const t of tri)
          for (const i of t) {
            pos.push(pts[i][0], y + Terrain.h0(pts[i][0], pts[i][1]), pts[i][1]);
            col.push(c[0], c[1], c[2]);
          }
      }
      if (pos.length) {
        const geo = new THREE.BufferGeometry();
        geo.setAttribute("position", new THREE.Float32BufferAttribute(pos, 3));
        geo.setAttribute("color", new THREE.Float32BufferAttribute(col, 3));
        geo.computeVertexNormals();
        group.add(new THREE.Mesh(geo, mats.area));
      }
    }
    // 川・公園・駐車場・線路・校庭の形
    try {
      await Land.build(data, ix, iy, group, xp, rest);
    } catch (e) {
      console.error(e);
    }
    // いまどこを走っているかを出すための名前(道・町)と、目印になる施設
    const info = { names: [], places: [], lms: [] };
    for (const [nm, ll] of data.n || []) {
      if (rest.due()) await rest();
      const pts = [];
      for (let i = 0; i < ll.length; i += 2) pts.push(project(ll[i], ll[i + 1]));
      if (pts.some(isNear)) info.names.push({ name: nm, pts });
    }
    for (const [nm, cls, la, lo] of data.pl || []) {
      const [x, z] = project(la, lo);
      info.places.push({ name: nm, cls, x, z });
    }
    // 店や施設(コンビニ・スーパー・ガソリンスタンド・交番・郵便局・銀行)は、種類ごとの形で道ぞいに建てる
    for (const [nm0, cls, sub, la, lo] of data.poi || []) {
      const kind = Shops.kindOf(cls, sub);
      if (!kind) continue;
      if (rest.due()) await rest();
      const q = project(la, lo), d = routeDist(q);
      if (d > 45) continue;
      const key = kind + ":" + Math.round(q[0] / 12) + ":" + Math.round(q[1] / 12);
      if (Shops.seen.has(key)) continue;
      Shops.seen.add(key);
      await rest();
      try {
        const o = Shops.place(kind, q, d.along, nm0);
        if (o) group.add(o);
      } catch (e) {
        console.error(e);
      }
    }
    const got = new Set();
    for (const [nm0, cls, sub, la, lo, rank] of data.poi || []) {
      await rest();
      const lm = landmark(nm0, cls, sub, rank);
      if (!lm) continue;
      const q = project(la, lo);
      const d = routeDist(q);
      if (d > lm.r || got.has(lm.name)) continue;
      got.add(lm.name);
      // 看板は建物の少し上。画面の上で読める大きさを保ち、近づいたときだけ出す
      const hgt = lm.big ? 24 : 15;
      const sp = signSprite(lm);
      sp.position.set(q[0], hgt + H(q[0], q[1]), q[1]);
      sp.visible = false;
      sp.userData.sign = true;
      group.add(sp);
      const beam = new THREE.Mesh(new THREE.CylinderGeometry(0.4, 0.4, hgt, 6), new THREE.MeshBasicMaterial({ color: lm.color, transparent: true, opacity: 0.6, depthTest: false, fog: false }));
      beam.position.set(q[0], hgt / 2 + H(q[0], q[1]), q[1]);
      beam.visible = false;
      beam.userData.sign = true;
      group.add(beam);
      info.lms.push({ name: lm.name, icon: lm.icon, x: q[0], z: q[1], along: d.along, big: lm.big, sp, beam, hgt, by: H(q[0], q[1]) });
    }
    group.userData.info = info;
    return group;
  }
  // 目印にする施設かどうか。r: ルートからこの距離(m)までなら看板を立てる
  function landmark(name, cls, sub, rank) {
    const L = (icon, color, r, big, nm) => ({ name: nm || name, icon, color, r, big });
    if (cls === "railway" && /station|subway|halt|tram/.test(sub)) return L("🚉", "#3db8ff", 330, true, /駅$/.test(name) ? name : name + "駅");
    if (cls === "college") return L("🎓", "#c79bff", 330, true);
    if (cls === "stadium") return L("🏟️", "#ffd36b", 330, true);
    if (cls === "hospital" && sub === "hospital" && rank <= 4) return L("🏥", "#ff8fa3", 220);
    if (cls === "town_hall" && sub === "townhall") return L("🏛️", "#ffd36b", 220);
    if ((cls === "museum" || cls === "attraction" || cls === "castle") && rank <= 30) return L("🏛️", "#ffd36b", 220);
    if (cls === "park" && rank <= 6) return L("🌳", "#7be08a", 140);
    if (cls === "place_of_worship" && rank <= 4) return L("⛩️", "#ff9a6b", 140);
    if (cls === "school" && sub === "school" && rank <= 6) return L("🏫", "#c79bff", 110);
    if (cls === "library" && sub === "library") return L("📚", "#9ad0ff", 110);
    if (cls === "police" || cls === "fire_station") return L(cls === "police" ? "🚓" : "🚒", "#9ad0ff", 80);
    if (cls === "cinema" || cls === "theatre") return L("🎭", "#ffd36b", 110);
    return null;
  }
  // 点 q からルートまでの距離(近くの線分だけ調べる)。数値として使え、.along にルート上の位置が入る
  function routeDist(q) {
    let best = 1e9, along = 0;
    const cx = Math.floor(q[0] / 50), cz = Math.floor(q[1] / 50), R = 7;
    const done = new Set();
    for (let x = cx - R; x <= cx + R; x++)
      for (let z = cz - R; z <= cz + R; z++)
        for (const i of route.grid.get(gk(x, z)) || []) {
          if (done.has(i)) continue;
          done.add(i);
          const a = route.xy[i], b = route.xy[i + 1];
          const vx = b[0] - a[0], vz = b[1] - a[1], L = vx * vx + vz * vz;
          const t = L ? Math.max(0, Math.min(1, ((q[0] - a[0]) * vx + (q[1] - a[1]) * vz) / L)) : 0;
          const d = Math.hypot(q[0] - a[0] - vx * t, q[1] - a[1] - vz * t);
          if (d < best) (best = d), (along = route.cum[i] + Math.sqrt(L) * t);
        }
    const out = new Number(best);
    out.along = along;
    return out;
  }
  // ---------- 店や施設の形 ----------
  // 看板には、地図にある実在の店の名前を書く。よく知られたチェーン(コンビニ・スーパー・ガソリンスタンド・銀行・郵便局)は、
  // その店の色づかいと、マークを自前で描いた絵にする(js/brands.js。公式の画像は使わない)。交番はそのまま
  const Shops = (() => {
    const seen = new Set(), all = []; // all: [敷地の中心x, z, 半径]
    let M = null;
    // 看板の絵: 名前ごとに1枚だけ作って使い回す(SIGN_MAX 枚まで。あふれたら、もう街に無い店の分から捨てる)。スマホでは半分の細かさ
    const signs = new Map(), tones = new Map(), SIGN_MAX = 72;
    const smallSign = typeof innerWidth === "number" && innerWidth < 900;
    const inScene = (o) => {
      while (o.parent) o = o.parent;
      return !!o.isScene;
    };
    function signMat(type, kind, name, aspect, g) {
      if (typeof Brands === "undefined") return null;
      const THREE = T(), info = Brands.find(kind, name), now = performance.now();
      const keyOf = (br) => type + "|" + kind + "|" + info.id + "|" + info.label + "|" + br + "|" + aspect.toFixed(1);
      let br = info.branch, e = signs.get(keyOf(br));
      if (!e && signs.size >= SIGN_MAX) {
        for (const [k, v] of signs) {
          v.users = v.users.filter(inScene);
          if (!v.users.length && now - v.t > 30000) (v.mat.map.dispose(), v.mat.dispose(), signs.delete(k));
        }
        // まだいっぱいなら、支店名なしの絵(チェーンで1枚)で間に合わせる。それも無理なら、種類だけの看板
        if (signs.size >= SIGN_MAX && br) (br = ""), (e = signs.get(keyOf(br)));
        if (!e && signs.size >= SIGN_MAX + 12) return null;
      }
      if (!e) {
        const t = new THREE.CanvasTexture(Brands.paint(type, kind, name, aspect, { branch: !(br === "" && info.branch), small: smallSign }).canvas);
        t.encoding = THREE.sRGBEncoding;
        t.anisotropy = 8;
        const mat = new THREE.MeshBasicMaterial({ map: t });
        mat.color.setScalar(signK);
        mat.userData.noPv = true;
        mat.userData.brand = true;
        signs.set(keyOf(br), (e = { mat, users: [], t: now }));
      }
      e.t = now;
      e.users.push(g);
      return e.mat;
    }
    // 看板は自分で光って見える(昼も夜も同じ明るさの絵)。夜は、白い地の看板が光のにじみで真っ白にとばないように、少し暗くする
    // (時間帯が変わったときだけ、色の倍率を書きかえる)
    let signK = 1, signTod = "";
    function signTime() {
      if (signTod === timeMode) return;
      signTod = timeMode;
      signK = timeMode === "night" ? 0.62 : timeMode === "dusk" ? 0.74 : 1;
      for (const v of signs.values()) v.mat.color.setScalar(signK);
    }
    // 看板の地の色だけの材質(給油機の帯など)
    function toneMat(kind, name) {
      if (typeof Brands === "undefined") return null;
      const c = Brands.tone(kind, name);
      if (!tones.has(c)) {
        const mt = new (T().MeshLambertMaterial)({ color: c });
        mt.color.convertSRGBToLinear();
        mt.userData.noPv = true;
        tones.set(c, mt);
      }
      return tones.get(c);
    }
    // 自分に近い16か所を、建物を消す場所として渡す
    function update(px, pz) {
      const THREE = T();
      if (!popU.uShops.value) popU.uShops.value = Array.from({ length: 16 }, () => new THREE.Vector3());
      const near = all.map((a) => [a, (a[0] - px) ** 2 + (a[1] - pz) ** 2]).sort((a, b) => a[1] - b[1]).slice(0, 16);
      popU.uShops.value.forEach((v, i) => (near[i] ? v.set(near[i][0][0], near[i][0][1], near[i][0][2]) : v.set(0, 0, 0)));
    }
    function kindOf(cls, sub) {
      if (sub === "convenience") return "conv";
      if (sub === "supermarket") return "super";
      if (cls === "fuel" || sub === "fuel") return "gas";
      if (cls === "police" || sub === "police") return "koban";
      if (cls === "post" || sub === "post_office") return "post";
      if (cls === "bank" || sub === "bank") return "bank";
      return null;
    }
    function mats() {
      if (M) return M;
      const THREE = T();
      const L = (c, o) => new THREE.MeshLambertMaterial(Object.assign({ color: c }, o || {}));
      // 看板の帯: 地の色・線の色・文字
      const sign = (bg, line, text, fg = "#fff", w = 512, h = 96) => {
        const cv = document.createElement("canvas");
        cv.width = w;
        cv.height = h;
        const c = cv.getContext("2d");
        c.fillStyle = bg;
        c.fillRect(0, 0, w, h);
        c.fillStyle = line;
        c.fillRect(0, h * 0.78, w, h * 0.1);
        c.fillStyle = fg;
        c.font = `900 ${Math.round(h * 0.52)}px sans-serif`;
        c.textAlign = "center";
        c.textBaseline = "middle";
        c.fillText(text, w / 2, h * 0.42);
        const t = new THREE.CanvasTexture(cv);
        t.encoding = THREE.sRGBEncoding;
        t.anisotropy = 8;
        return new THREE.MeshBasicMaterial({ map: t });
      };
      // 店の中(棚と明かり)が見えるガラス
      const inside = (() => {
        const cv = document.createElement("canvas");
        cv.width = 512;
        cv.height = 128;
        const c = cv.getContext("2d");
        const g = c.createLinearGradient(0, 0, 0, 128);
        g.addColorStop(0, "#f4f6f2");
        g.addColorStop(1, "#b9c2c4");
        c.fillStyle = g;
        c.fillRect(0, 0, 512, 128);
        for (let x = 0; x < 512; x += 64) {
          c.fillStyle = "#e9e6dc";
          c.fillRect(x + 6, 40, 52, 80);
          for (let r = 0; r < 4; r++) for (let q = 0; q < 6; q++) ((c.fillStyle = ["#d8463a", "#3a7ad0", "#e8b82a", "#49a868", "#f0f0ea", "#8a55b8", "#e07a30"][(q + r * 2 + x) % 7]), c.fillRect(x + 9 + q * 8, 44 + r * 19, 6, 14));
        }
        c.fillStyle = "#fff";
        for (let x = 20; x < 512; x += 90) c.fillRect(x, 8, 56, 6); // 天井の明かり
        c.fillStyle = "rgba(180,205,225,0.28)";
        c.fillRect(0, 0, 512, 128);
        c.fillStyle = "#4a4e52";
        for (let x = 0; x <= 512; x += 128) c.fillRect(x - 2, 0, 4, 128); // サッシ
        const t = new THREE.CanvasTexture(cv);
        t.encoding = THREE.sRGBEncoding;
        t.wrapS = THREE.RepeatWrapping;
        return new THREE.MeshBasicMaterial({ map: t });
      })();
      // 店の壁: ALC の板(幅0.6m・高さ2.4m)の目地、板ごとのわずかな色の差、目地から下へのうすい雨だれ。絵は 4.8m 四方で1枚
      const wall = (() => {
        const N = 1024, px = N / 4.8, cv = document.createElement("canvas");
        cv.width = cv.height = N;
        const c = cv.getContext("2d");
        let sd = 7;
        const rnd = () => (sd = (sd * 16807) % 2147483647) / 2147483647;
        c.fillStyle = "#eeede8";
        c.fillRect(0, 0, N, N);
        for (let i = 0; i < 8; i++)
          for (let j = 0; j < 2; j++) {
            c.fillStyle = `rgba(${rnd() < 0.5 ? "60,58,50" : "90,96,104"},${(0.015 + rnd() * 0.05).toFixed(3)})`;
            c.fillRect(i * 0.6 * px, j * 2.4 * px, 0.6 * px, 2.4 * px);
          }
        for (let i = 0; i < 26000; i++) (c.fillStyle = rnd() < 0.5 ? "rgba(0,0,0,0.035)" : "rgba(255,255,255,0.05)"), c.fillRect(rnd() * N, rnd() * N, 1 + rnd() * 2, 1 + rnd() * 2);
        for (let i = 0; i < 46; i++) {
          const x = rnd() * N, y = (rnd() < 0.5 ? 0 : 0.5) * N, h = (0.25 + rnd() * 0.7) * 2.4 * px, w = 2 + rnd() * 9, g = c.createLinearGradient(0, y, 0, y + h);
          g.addColorStop(0, `rgba(70,66,58,${(0.05 + rnd() * 0.07).toFixed(3)})`);
          g.addColorStop(1, "rgba(70,66,58,0)");
          c.fillStyle = g;
          c.fillRect(x, y, w, Math.min(h, N - y));
        }
        for (let i = 0; i < 8; i++) (c.fillStyle = "rgba(70,68,62,0.42)"), c.fillRect(i * 0.6 * px - 1, 0, 2.4, N), (c.fillStyle = "rgba(255,255,255,0.35)"), c.fillRect(i * 0.6 * px + 1.6, 0, 1.2, N);
        for (let j = 0; j < 2; j++) (c.fillStyle = "rgba(70,68,62,0.5)"), c.fillRect(0, j * 2.4 * px - 1, N, 3), (c.fillStyle = "rgba(255,255,255,0.35)"), c.fillRect(0, j * 2.4 * px + 2, N, 1.2);
        const t = new THREE.CanvasTexture(cv);
        t.encoding = THREE.sRGBEncoding;
        t.wrapS = t.wrapT = THREE.RepeatWrapping;
        t.anisotropy = 8;
        return L(0xffffff, { map: t });
      })();
      M = {
        wall, dark: L(0x3c4046), grey: L(0x9a9da0), white: L(0xfafaf8), asph: L(0x55585c), line: L(0xf2f2ee), red: new THREE.MeshBasicMaterial({ color: 0xff3828 }), gold: L(0xc9a23a), pump: L(0xd8dadc), pipe: L(0xc6c5bf), glass: new THREE.MeshStandardMaterial({ color: 0x7f97aa, metalness: 0.85, roughness: 0.08 }), inside,
        // 種類だけの看板(看板の絵のプログラム js/brands.js が無いとき・絵の枚数がいっぱいのときの代わり)
        conv: sign("#6a4a30", "#f0e0c0", "コンビニ"), poleConv: sign("#6a4a30", "#f0e0c0", "24", "#fff", 128, 128), wood: L(0x7a5a3a), super: sign("#c8362c", "#ffffff", "スーパーマーケット"), gas: sign("#1c8c8a", "#ffffff", "GS  セルフ"), koban: sign("#f4f4f0", "#2c4a8c", "交番  KOBAN", "#1c2c58"), post: sign("#d8402c", "#ffffff", "〒  郵便局"), bank: sign("#1f5f9e", "#d8c070", "銀行  ATM"),
        poleGas: sign("#1c8c8a", "#ffffff", "GS", "#fff", 128, 128), poleSuper: sign("#c8362c", "#ffffff", "P", "#fff", 128, 128), tone: L(0x1c8c8a),
      };
      // 店は地図の点から作った形で、写真(写真の街)には同じ形が写っていない。写真を貼ると、道ばたに浮いた板に
      // まわりの景色が貼りついて見えるので、店には写真を貼らない(作った形のまま見せる)
      for (const k in M) (M[k].userData.noPv = true), M[k].isMeshLambertMaterial && M[k].color.convertSRGBToLinear(); // 色は見た目の色なので、描く色に直す(前は駐車場も壁も白っぽかった)
      return M;
    }
    // 道のどちら側か・道のふちまでの距離から、建てる場所と向きを決める
    function place(kind, q, along, name = "") {
      const THREE = T(), m = mats();
      const p = at(along), r = Roads.ride(along);
      const side = (q[0] - p.x) * p.tz - (q[1] - p.z) * p.tx > 0 ? 1 : -1; // +1 = 進む向きの左
      const W = r ? r.W : 6, left = r ? r.off + 0.9 : 3, edge = (side > 0 ? left : Math.max(1.5, W - left)) + 2.2; // 車道のふち + 歩道
      const nx = p.tz * side, nz = -p.tx * side; // 道から外へ
      const g = new THREE.Group();
      const add = (geo, mat, x, y, z, ry = 0, par = g) => {
        const o = new THREE.Mesh(geo, mat);
        o.position.set(x, y, z);
        o.rotation.y = ry;
        o.castShadow = o.receiveShadow = true;
        par.add(o);
        return o;
      };
      const B = (w, h, d) => new THREE.BoxGeometry(w, h, d);
      const C = (r0, h, n = 10) => new THREE.CylinderGeometry(r0, r0, h, n);
      // 看板の箱: 絵は正面(both なら裏にも)だけに出し、横と上下の面は地の色(絵の左端の色)にする
      const signBox = (w, h, d, mat, x, y, z, ry = 0, both = false) => {
        const geo = B(w, h, d), uv = geo.attributes.uv;
        if (mat.userData.brand) for (let i = 0; i < 24; i++) if (i < 16 || (i >= 20 && !both)) uv.setXY(i, 0.001, 0.5);
        return add(geo, mat, x, y, z, ry);
      };
      // 看板の絵の材質(実在の名前とチェーンの色)。作れないときは、種類だけの看板
      const sgn = (type, aspect, fb) => signMat(type, kind, name, aspect, g) || fb;
      // 店の箱: 正面(+z)にガラス、上に看板の帯。w 幅・d 奥行き・h 高さ・gh ガラスの高さ
      const wallBox = (w, h, d) => {
        // 壁の絵を、1m が同じ大きさになるように貼る(面の順: 左右・上下・前後)。上下の面は、目地のない所の色だけ
        const geo = B(w, h, d), uv = geo.attributes.uv;
        for (let i = 0; i < 24; i++) {
          const f = i >> 2, flat = f === 2 || f === 3;
          uv.setXY(i, flat ? 0.06 : (uv.getX(i) * (f < 2 ? d : w)) / 4.8, flat ? 0.06 : (uv.getY(i) * h) / 4.8);
        }
        return geo;
      };
      // 横の壁: 走って来る向きからは、店の正面より先に大きく見える。前は無地の白い箱だった
      const sides = (w, d, h, gh, lot) => {
        const tn = toneMat(kind, name), flip = Math.sin(p.x * 12.9 + p.z * 78.2) > 0 ? 1 : -1, disc = new THREE.CylinderGeometry(0.27, 0.27, 0.03, 22).rotateZ(Math.PI / 2);
        add(B(w + 0.06, 0.32, d + 0.06), m.grey, 0, 0.16, -lot - d / 2 - 0.03); // 基礎
        for (const sx of [-1, 1]) {
          const x = (w / 2) * sx, at = (u) => -lot - u;
          for (const u of [0.35, d - 0.35]) {
            add(C(0.045, h - 0.2), m.pipe, x + sx * 0.07, (h - 0.2) / 2, at(u)); // 雨どい
            for (const y of [0.8, h * 0.5, h - 0.7]) add(B(0.06, 0.04, 0.13), m.pipe, x + sx * 0.04, y, at(u)); // 止め具
          }
          if (tn) {
            add(B(0.1, 0.85, Math.min(3, d * 0.35)), tn, x + sx * 0.05, 0.85 + gh, at(Math.min(3, d * 0.35) / 2)); // 看板の帯の色が、角をまわって続く
            if (h > 5) add(B(0.05, 0.3, d - 1), tn, x + sx * 0.025, h - 0.55, at(d / 2));
          }
          for (const u of [d * 0.45, d * 0.8]) add(B(0.16, 0.2, 0.26), m.pipe, x + sx * 0.08, h - 0.95, at(u)); // 換気のフード
          if (sx === flip) {
            // 室外機(2〜4台)と、上へのびる配管のカバー
            const n = d > 12 ? 4 : 2;
            for (let k = 0; k < n; k++) {
              const u = d * 0.5 + k * 1.15;
              add(B(0.36, 0.82, 0.95), m.white, x + sx * 0.36, 0.51, at(u));
              add(disc, m.dark, x + sx * 0.55, 0.55, at(u) + 0.12);
              add(B(0.3, 0.1, 0.8), m.grey, x + sx * 0.36, 0.05, at(u));
            }
            add(B(0.08, h - 1.3, 0.12), m.pipe, x + sx * 0.04, (h - 1.3) / 2 + 0.6, at(d * 0.5 - 0.7));
          } else {
            // 裏口: 鉄の戸・枠・取っ手・小さなひさしと明かり
            const u = d * 0.68;
            add(B(0.05, 2.12, 1.02), m.dark, x + sx * 0.02, 1.08, at(u));
            add(B(0.06, 2.02, 0.9), m.pump, x + sx * 0.035, 1.05, at(u));
            add(B(0.06, 0.14, 0.03), m.dark, x + sx * 0.09, 1.05, at(u) + 0.36);
            add(B(0.5, 0.05, 1.2), m.grey, x + sx * 0.25, 2.3, at(u));
            add(B(0.12, 0.1, 0.24), m.white, x + sx * 0.06, 2.52, at(u));
          }
        }
      };
      const shop = (w, d, h, fb, gh = 2.5, lot = 0) => {
        add(wallBox(w, h, d), m.wall, 0, h / 2, -lot - d / 2);
        sides(w, d, h, gh, lot);
        add(B(w + 0.1, 0.25, d + 0.1), m.grey, 0, h + 0.12, -lot - d / 2); // 屋根のふち
        add(new THREE.PlaneGeometry(w - 0.6, gh), m.inside, 0, 0.35 + gh / 2, -lot + 0.02).material.map.repeat.set(Math.max(1, Math.round(w / 7)), 1);
        add(B(w - 0.6, 0.35, 0.08), m.grey, 0, 0.17, -lot + 0.03); // 腰
        signBox(w + 0.3, 0.85, 0.3, sgn("fascia", (w + 0.3) / 0.85, fb), 0, 0.35 + gh + 0.5, -lot + 0.1); // 看板の帯
        add(B(1.9, gh, 0.06), m.glass, w * 0.18, 0.35 + gh / 2, -lot + 0.05); // 自動ドア
        add(B(0.05, gh, 0.08), m.dark, w * 0.18, 0.35 + gh / 2, -lot + 0.07);
        add(B(2.4, 0.03, 1.2), m.dark, w * 0.18, 0.02, -lot + 0.65); // 入口のマット
      };
      // 立て看板: 板の面を、道を走って来る向き(前と後ろ)へ向ける(近づきながら読める)
      const poleSign = (x, z, fb, hgt = 6) => {
        add(C(0.09, hgt), m.grey, x, hgt / 2, z);
        signBox(1.5, 1.5, 0.22, sgn("pole", 1, fb), x, hgt - 0.2, z, Math.PI / 2, true);
      };
      // そで看板(壁から道へ突き出した小さな板)
      const sideSign = (x, y, z, fb) => {
        add(B(0.08, 0.08, 1.1), m.grey, x, y + 0.5, z);
        signBox(0.95, 0.95, 0.14, sgn("pole", 1, fb), x, y, z + 0.1, Math.PI / 2, true);
      };
      const lot = (w, d, n) => {
        // 駐車場: アスファルトと白線・車止め
        add(B(w, 0.04, d), m.asph, 0, 0.02, -d / 2);
        for (let k = 0; k <= n; k++) add(B(0.1, 0.05, d * 0.62), m.line, -w / 2 + 0.6 + (k * (w - 1.2)) / n, 0.03, -d * 0.58);
        for (let k = 0; k < n; k++) add(B(1.4, 0.12, 0.14), m.white, -w / 2 + 0.6 + ((k + 0.5) * (w - 1.2)) / n, 0.08, -d + 0.5);
      };
      let depth = 0;
      if (kind === "conv") {
        // チェーンごとの看板(名前・色・マーク)は signMat が作る。建物の細部も少し変える:
        // セブン-イレブン=平らな庇 / ローソン=丸い柱 / 知らない店=木の帯
        const id = typeof Brands !== "undefined" ? Brands.find(kind, name).id : "other";
        lot(14, 6.5, 4);
        shop(14, 9, 3.6, m.conv, 2.5, 6.5);
        if (id === "seven") add(B(14.6, 0.14, 1.3), m.dark, 0, 2.95, -5.9);
        if (/^lawson/.test(id)) for (const px of [-6.6, 6.6]) add(C(0.16, 3.6), m.white, px, 1.8, -6.3);
        if (id === "other") add(B(14.2, 0.5, 0.2), m.wood, 0, 2.6, -6.38);
        add(B(0.7, 1.0, 0.6), m.dark, -5.2, 0.5, -5.9); // ごみ箱
        add(B(0.7, 1.0, 0.6), m.grey, -4.4, 0.5, -5.9);
        add(B(1.2, 1.6, 0.5), m.white, 5.4, 0.8, -6.1); // のぼり・ATMの案内
        poleSign(6.3, -0.6, m.poleConv);
        depth = 15.5;
      } else if (kind === "super") {
        lot(24, 8, 8);
        shop(24, 16, 7, m.super, 3.2, 8);
        signBox(9, 2.25, 0.14, sgn("board", 4, m.super), -6, 5.75, -7.94); // 壁の大きな看板(店の名前)
        for (const sx of [-1, 1]) signBox(7.2, 1.8, 0.14, sgn("board", 4, m.super), sx * 12.07, 4.7, -13.5, (sx * Math.PI) / 2); // 横の壁にも(走って来る向きから読める)
        add(B(10, 0.25, 3), m.grey, 4, 3.9, -6.6); // 入口の庇
        for (const x of [-0.6, 8.6]) add(C(0.1, 3.9), m.grey, x, 1.95, -5.3);
        for (let k = 0; k < 6; k++) add(B(0.06, 0.9, 1.4), m.grey, -9 + k * 0.7, 0.45, -7.2); // 駐輪場のラック
        for (let k = 0; k < 4; k++) add(B(0.6, 0.9, 0.9), m.pump, 9.5, 0.45, -7.4 + k * 0.0 - k * 0.001, 0); // カート置き場
        poleSign(11, -0.6, m.poleSuper, 7);
        depth = 24;
      } else if (kind === "gas") {
        const tn = toneMat(kind, name) || m.tone;
        add(B(22, 0.04, 14), m.asph, 0, 0.02, -7);
        add(B(16, 0.5, 9), m.white, 0, 5.2, -6); // 大きな屋根(キャノピー)
        signBox(16.1, 0.75, 0.12, sgn("fascia", 16.1 / 0.75, m.gas), 0, 5.2, -1.48); // 屋根のふちの帯(道の側)
        for (const sx of [-1, 1]) signBox(7.32, 0.75, 0.12, sgn("fascia", 8.3 / 0.85, m.gas), sx * 8.05, 5.2, -6, (sx * Math.PI) / 2); // 屋根の両わき(走って来る向きから見える。絵は店の帯と同じもの)
        for (const [x, z] of [[-6, -3], [6, -3], [-6, -9], [6, -9]]) add(C(0.22, 5), m.grey, x, 2.5, z);
        for (const x of [-4, 0, 4]) {
          add(B(2.6, 0.18, 1.1), m.grey, x, 0.09, -6); // 給油機の島
          add(B(0.9, 1.7, 0.6), m.pump, x, 1.0, -6);
          add(B(0.7, 0.45, 0.62), m.dark, x, 1.5, -6);
          add(B(0.92, 0.25, 0.62), tn, x, 1.98, -6);
        }
        shop(8, 5, 3.2, m.gas, 2.2, 12.5);
        poleSign(-10, -0.8, m.poleGas, 7);
        depth = 17.5;
      } else if (kind === "koban") {
        add(wallBox(5, 3.4, 4.5), m.wall, 0, 1.7, -2.25);
        add(B(5.6, 0.22, 5.6), m.grey, 0, 3.5, -2.0); // ひさし
        add(new THREE.PlaneGeometry(2.6, 2.0), m.glass, 0.7, 1.45, 0.02);
        add(B(1.0, 2.2, 0.06), m.dark, -1.5, 1.1, 0.03); // 戸
        add(B(3.6, 0.6, 0.12), m.koban, 0, 3.05, 0.08);
        add(new THREE.SphereGeometry(0.2, 12, 10), m.red, 0, 3.95, 0.6); // 赤い灯
        add(C(0.05, 0.4), m.grey, 0, 3.75, 0.6);
        add(C(0.18, 0.04, 16), m.gold, -1.5, 2.6, 0.06).rotation.x = Math.PI / 2; // 記章(ただの丸)
        add(B(1.6, 1.2, 0.1), m.white, 3.4, 1.3, -0.3); // 掲示板
        for (const x of [2.7, 4.1]) add(C(0.04, 1.9), m.grey, x, 0.95, -0.3);
        depth = 4.5;
      } else {
        const pm = kind === "post";
        shop(pm ? 9 : 11, 8, pm ? 3.8 : 6.5, pm ? m.post : m.bank, 2.4, 0);
        if (typeof Brands !== "undefined") sideSign(pm ? -4.2 : -5.2, pm ? 3.05 : 4.6, 0.6, pm ? m.post : m.bank);
        if (pm) {
          add(B(0.5, 1.1, 0.45), m.red, -3.6, 0.75, 0.9); // ポスト
          add(C(0.06, 0.4), m.grey, -3.6, 0.2, 0.9);
        } else add(B(2.2, 2.3, 0.1), m.dark, -3.8, 1.5, 0.06); // ATMコーナー
        depth = 8;
      }
      bake(g);
      // 正面(道の側のふちと、その前に置いた物)が車道にかかるなら、かからない所まで下げる
      // (道幅の見積もりより広い道・曲がり角・横切る道の上に建てないように)
      // 置く: 正面(+z)を道へ向ける。道のふちから少し下げて、地面の高さに
      g.rotation.y = Math.atan2(-nx, -nz);
      g.userData.shop = kind;
      const site = [0, 0, depth * 0.5 + 3];
      all.push(site);
      const fit = { g, site, p, nx, nz, edge, depth, fw: { conv: 14, super: 24, gas: 22, koban: 5.6, post: 9, bank: 11 }[kind] || 10, cov: false };
      refit(fit);
      if (!fit.cov) fits.push(fit);
      return g;
    }
    // 同じ材質の部品を、1つの形にまとめる(見た目は同じで、描く回数だけが減る。1軒で約50個の部品が、材質の数=約12個になる)
    function bake(g) {
      const THREE = T(), by = new Map(), v = new THREE.Vector3();
      for (const o of g.children) {
        if (!o.isMesh || Array.isArray(o.material) || !o.geometry.index) continue;
        if (!by.has(o.material)) by.set(o.material, []);
        by.get(o.material).push(o);
      }
      for (const [mat, L] of by) {
        if (L.length < 2) continue;
        let nv = 0, ni = 0;
        for (const o of L) (nv += o.geometry.attributes.position.count), (ni += o.geometry.index.count);
        const P = new Float32Array(nv * 3), N = new Float32Array(nv * 3), U = new Float32Array(nv * 2), I = nv < 65536 ? new Uint16Array(ni) : new Uint32Array(ni);
        let a = 0, b = 0;
        for (const o of L) {
          const at = o.geometry.attributes, ix = o.geometry.index, n = at.position.count;
          o.updateMatrix();
          for (let i = 0; i < n; i++) {
            v.fromBufferAttribute(at.position, i).applyMatrix4(o.matrix).toArray(P, (a + i) * 3);
            v.fromBufferAttribute(at.normal, i).transformDirection(o.matrix).toArray(N, (a + i) * 3);
            U[(a + i) * 2] = at.uv.getX(i);
            U[(a + i) * 2 + 1] = at.uv.getY(i);
          }
          for (let i = 0; i < ix.count; i++) I[b + i] = ix.getX(i) + a;
          a += n;
          b += ix.count;
          g.remove(o);
          o.geometry.dispose();
        }
        const geo = new THREE.BufferGeometry();
        geo.setAttribute("position", new THREE.BufferAttribute(P, 3));
        geo.setAttribute("normal", new THREE.BufferAttribute(N, 3));
        geo.setAttribute("uv", new THREE.BufferAttribute(U, 2));
        geo.setIndex(new THREE.BufferAttribute(I, 1));
        const o = new THREE.Mesh(geo, mat);
        o.castShadow = o.receiveShadow = true;
        g.add(o);
      }
    }
    // 正面(道の側のふちと、その前に置いた物)が車道にかかるなら、かからない所まで下げる
    // (道幅の見積もりより広い道・曲がり角・横切る道の上に建てないように)。道の形が届いたら、もう一度調べる
    const fits = [];
    function refit(f) {
      const { g, site, p, nx, nz, edge, depth, fw } = f;
      f.cov = Roads.covered(p.x + nx * edge, p.z + nz * edge);
      const hits = (b) => {
        const fx = p.x + nx * (edge + b - 0.6), fz = p.z + nz * (edge + b - 0.6);
        for (let u = -fw / 2; u <= fw / 2 + 1e-6; u += fw / 4) if (Curb.onCar(fx - nz * u, fz + nx * u, 0.5)) return true;
        return false;
      };
      let back = 0;
      while (back < 6 && hits(back)) back += 0.5;
      if (back >= 6) back = 0; // 下げても車道にかかる(横切る道など)ときは、もとの場所のまま
      const x = p.x + nx * (edge + back), z = p.z + nz * (edge + back);
      g.position.set(x, H(x, z) + 0.05, z);
      site[0] = x + nx * depth * 0.5;
      site[1] = z + nz * depth * 0.5;
    }
    function refitAll() {
      for (let i = fits.length - 1; i >= 0; i--) {
        const f = fits[i];
        if (!f.g.parent) fits.splice(i, 1);
        else if (Roads.covered(f.p.x + f.nx * f.edge, f.p.z + f.nz * f.edge)) (refit(f), fits.splice(i, 1));
      }
    }
    return { kindOf, place, seen, update: (px, pz) => (refitAll(), signTime(), update(px, pz)), _signs: () => signs.size };
  })();

  // 施設の名前の看板(空に浮かべる。建物の向こうでも見える)
  function signSprite(lm) {
    const THREE = T();
    const cv = document.createElement("canvas");
    cv.width = 512;
    cv.height = 128;
    const c = cv.getContext("2d");
    c.font = "700 54px 'Hiragino Sans', 'Noto Sans JP', sans-serif";
    const text = lm.name.length > 14 ? lm.name.slice(0, 13) + "…" : lm.name;
    const w = Math.min(500, c.measureText(text).width + 110);
    const x0 = (512 - w) / 2;
    c.fillStyle = "rgba(6,10,20,0.86)";
    c.fillRect(x0, 14, w, 100);
    c.fillStyle = lm.color;
    c.fillRect(x0, 14, w, 7);
    c.fillRect(x0, 107, w, 7);
    c.textBaseline = "middle";
    c.font = "60px sans-serif";
    c.fillText(lm.icon, x0 + 14, 66);
    c.font = "700 54px 'Hiragino Sans', 'Noto Sans JP', sans-serif";
    c.fillStyle = "#fff";
    c.fillText(text, x0 + 92, 66, w - 104);
    const tex = new THREE.CanvasTexture(cv);
    tex.encoding = THREE.sRGBEncoding;
    const sp = new THREE.Sprite(new THREE.SpriteMaterial({ map: tex, depthTest: false, transparent: true, sizeAttenuation: false, fog: false }));
    const k = lm.big ? 0.34 : 0.25;
    sp.scale.set(k, k / 4, 1);
    sp.renderOrder = 5;
    sp.userData.wf = w / 512; // 絵の中の札の幅(左右の透明な所を除く)。重なりの判定に使う
    return sp;
  }
  // 目印の看板の重なり: 近い施設が2つあると、遠くから見たとき画面の上で札が重なって読めなかった(札は画面の上で同じ大きさで、いつも いちばん手前に描くため)。
  // カメラから遠い札から順に置き、先に置いた札と重なるときは、そのすぐ上へずらす(なめらかに動かす)。
  // 近い札は画面の上で上にあるので、少し押し上げるだけで重ならなくなり、離れていけば そのまま元の所へもどる(遠い札が近い札を飛びこえない)。
  // 3段より上へ行くほど こみあうときは、ずらさずに、うすくする。
  // 札の下の光の柱は、ずらした分だけ上へのばす(どの施設の札か分かるように)
  const SGN = { v: null, L: [], P: [] };
  const SGN_H = 100 / 128, SGN_STEP = 0.9; // 札の高さ(絵の高さに対して)・1段ずらす高さ(絵の高さに対して。札 + すきま)
  function signFx(real) {
    if (!camera) return;
    const L = SGN.L, P = SGN.P;
    L.length = 0;
    for (const t of tiles.values()) {
      const inf = t.state === "ok" && t.group && t.group.userData.info;
      for (const lm of (inf && inf.lms) || []) {
        if (!lm.sp.visible) continue;
        // 同じ施設の札が、となりのタイルにも入っていることがある(地図のタイルのふちの重なり。前は同じ所に何枚も重ねて描いていた)。
        // 1枚だけ残す(残りは、ここで毎コマ隠す。whereAmI が出し直しても、描く前に隠れる)
        let dup = false;
        for (const o of L) if (o.name === lm.name && Math.abs(o.x - lm.x) < 30 && Math.abs(o.z - lm.z) < 30) dup = true;
        if (dup) lm.sp.visible = lm.beam.visible = false;
        else L.push(lm);
      }
    }
    if (!L.length) return;
    const v = SGN.v || (SGN.v = new (T().Vector3)());
    camera.updateMatrixWorld();
    const tv = Math.tan((camera.fov * Math.PI) / 360), asp = camera.aspect || 1;
    // 画面の上の札の四角(-1〜1 の座標。札は画面の上で同じ大きさなので、幅と高さは遠さによらない)
    for (const lm of L) {
      const sp = lm.sp;
      v.copy(sp.position).applyMatrix4(camera.matrixWorldInverse);
      const z = -v.z, u = lm;
      u.dz = z; // 画面の奥行き(lm.z は地図の上の位置なので、上書きしない)
      if (!(z > 0.5)) continue;
      u.sx = v.x / (z * tv * asp);
      u.sy = v.y / (z * tv);
      u.hw = (sp.scale.x * (sp.userData.wf || 1)) / (2 * tv * asp);
      u.hh = (sp.scale.y * SGN_H) / (2 * tv);
      u.st = (sp.scale.y * SGN_STEP) / tv;
      u.gp = (sp.scale.y * (SGN_STEP - SGN_H)) / tv; // 積んだ札と札の すきま(同じ大きさの札なら、ちょうど1段)
    }
    L.sort((a, b) => b.dz - a.dz);
    let np = 0;
    for (const lm of L) {
      if (!(lm.dz > 0.5)) continue;
      let y = lm.sy, hit = true;
      for (let k = 0; k < 5 && hit; k++) {
        hit = false;
        for (let i = 0; i < np; i++) {
          const q = P[i];
          if (Math.abs(lm.sx - q.x) < (lm.hw + q.hw) * 0.98 && Math.abs(y - q.y) < (lm.hh + q.hh) * 0.98) (y = Math.max(y, q.y + q.hh + lm.hh + lm.gp)), (hit = true);
        }
      }
      let n = (y - lm.sy) / lm.st; // ずらす段(札1枚 + すきま = 1段)
      const crowd = hit || n > 3;
      if (crowd) n = 0;
      if (!P[np]) P[np] = {};
      Object.assign(P[np++], { x: lm.sx, y: lm.sy + n * lm.st, hw: lm.hw, hh: lm.hh });
      const sp = lm.sp, ud = sp.userData;
      ud.lift = ud.lift == null ? n : ud.lift + (n - ud.lift) * Math.min(1, real * 8);
      if (Math.abs(ud.lift - n) < 0.002) ud.lift = n;
      sp.center.y = 0.5 - ud.lift * SGN_STEP;
      const op = crowd ? 0.4 : 1;
      if (sp.material.opacity !== op) sp.material.opacity = op;
      // 光の柱: 地面から、ずらした札の高さまで(ずらす高さは、画面の上の高さ × 遠さ)
      const top = lm.hgt + ud.lift * SGN_STEP * sp.scale.y * lm.dz;
      lm.beam.scale.y = top / lm.hgt;
      lm.beam.position.y = lm.by + top / 2;
    }
  }
  // いまいる場所: 区・町名・道の名前・近くの目印
  function whereAmI() {
    if (WD) return nextMark(), void ($("ct-where").textContent = World.where(sim.along)); // 異世界のコース: 地名のかわりに、ワールドと区間の名前
    const p = at(sim.along);
    let city = null, cd = 1e9, town = null, td = 1e9, road = null, rd = 22;
    for (const t of tiles.values()) {
      const inf = t.state === "ok" && t.group && t.group.userData.info;
      if (!inf) continue;
      for (const pl of inf.places) {
        const d = Math.hypot(pl.x - p.x, pl.z - p.z);
        if (pl.cls === "city" || pl.cls === "town") d < cd && ((cd = d), (city = pl.name));
        else if (pl.cls === "neighbourhood" || pl.cls === "quarter") {
          // 丁目のほうを優先(同じくらいの距離なら)
          const dd = pl.cls === "neighbourhood" ? d : d + 250;
          dd < td && ((td = dd), (town = pl.name));
        }
      }
      for (const n of inf.names)
        for (let i = 0; i < n.pts.length - 1; i++) {
          const a = n.pts[i], b = n.pts[i + 1];
          const vx = b[0] - a[0], vz = b[1] - a[1], L = vx * vx + vz * vz;
          const tt = L ? Math.max(0, Math.min(1, ((p.x - a[0]) * vx + (p.z - a[1]) * vz) / L)) : 0;
          const d = Math.hypot(p.x - a[0] - vx * tt, p.z - a[1] - vz * tt);
          if (d < rd) (rd = d), (road = n.name);
        }
      // 目印の近くを通ったら知らせる
      for (const lm of inf.lms) {
        // 看板は、近く(大きな目印は450m、ほかは260m)まで来たら出す
        const near = Math.hypot(lm.x - p.x, lm.z - p.z) < (lm.big ? 450 : 260);
        lm.sp.visible = lm.beam.visible = near;
        if (lm.said || Math.abs(lm.along - sim.along) > 90) continue;
        lm.said = true;
        // となりのタイルにも同じ施設がある(地図のタイルのふちの重なり)ときは、1回だけ知らせる
        const sk = lm.name + "@" + Math.round(lm.along / 10);
        if ((whereAmI.said || (whereAmI.said = new Set())).has(sk)) continue;
        whereAmI.said.add(sk);
        const el = $("ct-near");
        el.textContent = `${lm.icon} ${lm.name} 付近`;
        el.hidden = false;
        clearTimeout(whereAmI.to);
        whereAmI.to = setTimeout(() => (el.hidden = true), 4500 / Math.min(4, sim.speedX));
        if (sim.speedX <= 2) ticker(`${lm.icon} ${lm.name} を通過`, "you");
        if (lm.big) banner(lm.name);
      }
    }
    townBanner(town ? town.replace(/[一二三四五六七八九十]+丁目$/, "") : "");
    nextMark();
    $("ct-where").textContent = city || town || road ? `📍 ${[city, town].filter(Boolean).join(" ")}${road ? " ・ " + road : ""}` : "";
  }

  // いまの位置のまわりの街を用意する(足りない分を順に取りに行く)
  function tileDist(ix, iy, p) {
    const [x0, z0] = project(tileLat(iy), tileLon(ix)), [x1, z1] = project(tileLat(iy + 1), tileLon(ix + 1));
    const dx = Math.max(Math.min(x0, x1) - p.x, 0, p.x - Math.max(x0, x1)), dz = Math.max(Math.min(z0, z1) - p.z, 0, p.z - Math.max(z0, z1));
    return Math.hypot(dx, dz);
  }
  function wantTiles(along) {
    const want = new Map();
    for (const d of [0, 300, 600]) {
      const p = at(along + d);
      const lat = route.lat0 - p.z / route.kz, lon = route.lon0 + p.x / route.kx;
      const cx = tileX(lon), cy = tileY(lat);
      for (let dx = -1; dx <= 1; dx++)
        for (let dy = -1; dy <= 1; dy++) {
          const ix = cx + dx, iy = cy + dy, key = ix + ":" + iy;
          const dist = tileDist(ix, iy, p);
          if (dist < LOAD_R && (!want.has(key) || want.get(key).dist > dist + d)) want.set(key, { ix, iy, dist: dist + d });
        }
    }
    for (const [key, t] of want) if (!tiles.has(key)) (tiles.set(key, { state: "wait", ix: t.ix, iy: t.iy }), queue.push(key));
    queue.sort((a, b) => ((want.get(a) || { dist: 9e9 }).dist) - ((want.get(b) || { dist: 9e9 }).dist));
    // 遠くなった分は片づける
    const p0 = at(along);
    for (const [key, t] of tiles) {
      if (t.state !== "ok") continue;
      if (tileDist(t.ix, t.iy, p0) > DROP_R) {
        scene.remove(t.group);
        for (const rec of t.group.userData.chunks || []) (rec.dead = true), Yard.detach(rec.yk);
        t.group.traverse((o) => (o.isInstancedMesh && o.dispose(), o.geometry && o.geometry.dispose()));
        tiles.delete(key);
        Curb.dropOsm(key);
        Land.touch();
      }
    }
    pump();
  }
  // ---------- 実物の建物(PLATEAU: 国土交通省の3D都市モデル) ----------
  // 区ごとの建物データ(3D Tiles)から、ルートの近くの区画(約500m四方)だけを読み、ワーカーで座標を直して置く。
  // 一度読んだ区画は端末(Cache Storage)に残す。走る道に重なる建物はワーカーが外す。
  let plateauOn = typeof PLATEAU_INDEX !== "undefined" && (() => {
    try {
      const v = localStorage.getItem("city_plateau");
      return v == null ? true : v === "1";
    } catch (e) {
      return true;
    }
  })();
  const Plateau = (() => {
    const IDX = typeof PLATEAU_INDEX !== "undefined" ? PLATEAU_INDEX : [];
    let leaves = null, worker = null, waiting = new Map(), loaded = new Map(), queue = [], busy = 0, nearWait = 0, fails = 0, broken = false, prepared = null;
    const R = () => (innerWidth < 900 ? 230 : 330); // 読む範囲(m)
    let keyBase = ""; // 保存のキーの頭(ルートの印と、ワーカーに渡した設定)
    const covers = (lat, lon) => !broken && IDX.some((c) => lon >= c[4] && lon <= c[6] && lat >= c[5] && lat <= c[7]);
    // (x, z) の場所の実物の建物が、もう出ているか
    function hasAt(x, z) {
      if (!leaves) return false;
      for (const L of leaves) if (x >= L.rect[0] && x <= L.rect[2] && z >= L.rect[1] && z <= L.rect[3]) {
        const t = loaded.get(L.key);
        if (t && t.state === "ok") return true;
      }
      return false;
    }
    async function cached(url, type) {
      try {
        const c = await caches.open("city-plateau-v1");
        const hit = await c.match(url);
        if (hit) return type === "json" ? hit.json() : hit.arrayBuffer();
        const res = await fetch(url);
        if (!res.ok) throw new Error(res.status);
        c.put(url, res.clone()).catch(() => {});
        return type === "json" ? res.json() : res.arrayBuffer();
      } catch (e) {
        if (e && /^\d+$/.test(e.message)) throw e;
        const res = await fetch(url);
        if (!res.ok) throw new Error(res.status);
        return type === "json" ? res.json() : res.arrayBuffer();
      }
    }
    // ルートが通る市区町村の区画を集める
    function prepare() {
      if (prepared) return prepared;
      let la0 = 90, la1 = -90, lo0 = 180, lo1 = -180;
      for (const [la, lo] of route.points) (la0 = Math.min(la0, la)), (la1 = Math.max(la1, la)), (lo0 = Math.min(lo0, lo)), (lo1 = Math.max(lo1, lo));
      const m = 0.006;
      const cities = IDX.filter((c) => c[4] < lo1 + m && c[6] > lo0 - m && c[5] < la1 + m && c[7] > la0 - m);
      const D = 180 / Math.PI;
      prepared = Promise.all(
        cities.map((c) =>
          cached(c[3] + "tileset.json", "json")
            .then((ts) => {
              const out = [];
              const walk = (n) => {
                const r = n.boundingVolume && n.boundingVolume.region;
                if (r) {
                  const w = r[0] * D, so = r[1] * D, e = r[2] * D, no = r[3] * D;
                  if (e < lo0 - m || w > lo1 + m || no < la0 - m || so > la1 + m) return;
                  const uri = n.content && (n.content.uri || n.content.url);
                  if (!(n.children && n.children.length) && uri && /\.b3dm$/.test(uri)) {
                    const a = project(no, w), b = project(so, e);
                    const rect = [Math.min(a[0], b[0]), Math.min(a[1], b[1]), Math.max(a[0], b[0]), Math.max(a[1], b[1])];
                    // ルートから離れた区画は使わない
                    let near = false;
                    for (let x = Math.floor(rect[0] / 100); x <= Math.floor(rect[2] / 100) && !near; x++) for (let z = Math.floor(rect[1] / 100); z <= Math.floor(rect[3] / 100); z++) if (route.near.has(gk(x, z))) (near = true);
                    if (near) out.push({ key: c[0] + "/" + uri, url: c[3] + uri, rect });
                  }
                }
                for (const ch of n.children || []) walk(ch);
              };
              walk(ts.root);
              return out;
            })
            .catch(() => (fails++, []))
        )
      ).then((all) => {
        leaves = all.flat();
        if (cities.length && !leaves.length) broken = true; // 一つも読めなかった: 地図(OSM)の建物に戻す
        return leaves;
      });
      return prepared;
    }
    function startWorker() {
      if (worker) return;
      // ページと同じ版のワーカーを読む(古いものが残らないように)
      const me = document.querySelector('script[src*="js/city.js"]');
      const v = me && me.src.includes("?") ? "?" + me.src.split("?")[1] : "";
      worker = new Worker("js/plateau-worker.js" + v);
      const cfg = { clear: CLEAR, texMax: innerWidth < 900 ? 2048 : 4096, terrain: Terrain.ok() };
      // 形はこの設定でも変わるので、保存のキーに入れる
      keyBase = ["b", Saved.routeSig(), cfg.clear, cfg.texMax, cfg.terrain ? 1 : 0].join("|");
      const strip = renderer.capabilities.isWebGL2 && renderer.copyTextureToTexture ? 128 : 0; // 大きな写真を切る帯の高さ(点)
      worker.postMessage(Object.assign({ type: "init", strip, route: { xy: route.xy, lat0: route.lat0, lon0: route.lon0, kx: route.kx, kz: route.kz } }, cfg));
      worker.onmessage = (e) => {
        const d = e.data, w = waiting.get(d.id);
        waiting.delete(d.id);
        if (w) w(d);
      };
    }
    const rectDist = (r, p) => Math.hypot(Math.max(r[0] - p.x, 0, p.x - r[2]), Math.max(r[1] - p.z, 0, p.z - r[3]));
    function want(along) {
      if (!plateauOn || broken) return clear(), syncPlaceholders();
      if (!leaves) return void prepare().then(() => want(along));
      const need = new Map();
      // 先読み: 早送りのときほど先まで(20秒ぶん。最大3km)
      // Googleの3Dと組み合わせるときは、きれいな建物を遠く(約650m)まで立てるので、先まで読む
      const ahead = Math.min(3000, Math.max(typeof G3 !== "undefined" && G3.on() ? 800 : 500, (sim ? sim.v * sim.speedX : 7) * 20));
      const marks = [0, 250, 500];
      for (let d = 800; d <= ahead; d += 300) marks.push(d);
      for (const d of marks) {
        const p = at(along + d);
        for (const L of leaves) {
          const dist = rectDist(L.rect, p);
          if (dist < R() && (!need.has(L.key) || need.get(L.key) > dist + d)) need.set(L.key, dist + d);
        }
      }
      for (const L of leaves) if (need.has(L.key) && !loaded.has(L.key) && !queue.includes(L)) queue.push(L);
      queue = queue.filter((L) => need.has(L.key) && !loaded.has(L.key));
      queue.sort((a, b) => need.get(a.key) - need.get(b.key));
      // 通り過ぎて遠くなった区画は片づける(この先の区画は残す)
      const p0 = at(along);
      for (const [key, t] of loaded) {
        const L = leaves.find((x) => x.key === key);
        if (t.mesh && L && !need.has(key) && rectDist(L.rect, p0) > (t.texs && t.texs.length ? 600 : 900)) {
          drop(t);
          loaded.delete(key);
        }
      }
      syncPlaceholders();
      pump();
    }
    async function pump() {
      if (busy >= (innerWidth < 900 ? 2 : 3) || !queue.length) return;
      const L = queue.shift();
      if (loaded.has(L.key)) return pump();
      loaded.set(L.key, { state: "load" });
      busy++;
      hudMap();
      try {
        startWorker();
        // 保存してある形があれば、それを読むだけ(ダウンロードも組み立ても飛ばす)
        const skey = keyBase + "|" + L.url;
        const ask = (msg, tr) =>
          new Promise((res) => {
            const id = Math.random();
            waiting.set(id, res);
            worker.postMessage(Object.assign(msg, { id }), tr || []);
          });
        const lt0 = performance.now();
        let d = await ask({ type: "load", kind: "tile", key: skey });
        if (!d || d.miss || d.error || !d.groups) {
          const buf = await cached(L.url, "bin");
          d = await ask({ type: "tile", buf, key: skey }, [buf]);
        }
        if (d.error) throw new Error(d.error);
        d.saved ? Saved.stat.bHit++ : Saved.stat.bNew++;
        Perf.span(d.saved ? "建物を読む(保存)" : "建物を組み立てる", performance.now() - lt0);
        const t = loaded.get(L.key);
        if (t && plateauOn) {
          const THREE = T();
          // 走る線に近い建物(near)のうち、道の面にかかる物・走る線に近すぎる物を取り除く。
          // 道の形を待つ間も、ほかの区画は読み進める(枠を空けておく)
          if (d.near && d.near.length) {
            busy--, nearWait++;
            pump();
            try {
              await nearFilter(d, slicer(4, 40));
            } finally {
              busy++, nearWait--;
            }
          }
          // 写真(壁や屋根のテクスチャ)
          const texs = await Promise.all((d.images || []).map(toTexture));
          const rest = slicer(4, 40);
          // 写真を描画の装置へ送るのは、少しずつ(まとめて送ると、その瞬間に画面が止まる)。大きな写真は帯に分けて、小さな写真は1コマに1枚
          for (const tx of texs) {
            if (!tx || !renderer.initTexture) continue;
            const st = tx.userData.strips;
            if (st) {
              for (let y = 0; st.length && loaded.get(L.key) === t; ) {
                if (rest.due()) await rest();
                const b = st.shift();
                Rows.send(tx, b, y, !st.length);
                y += b.height; // (close したあとは、高さが 0 になる)
                b.close();
              }
              continue;
            }
            try {
              renderer.initTexture(tx);
            } catch (e) {}
            await new Promise((res) => {
              let done = false;
              const go = () => done || ((done = true), res());
              requestAnimationFrame(go);
              setTimeout(go, 80);
            });
          }
          if (loaded.get(L.key) !== t || !plateauOn) {
            for (const tx of texs) freeTex(tx);
            loaded.delete(L.key);
            busy--;
            return pump();
          }
          const mesh = new THREE.Group();
          for (const g of d.groups) {
            if (rest.due()) await rest();
            if (!g.pos || !g.pos.length) continue; // near を取り除いて空になった組
            if (g.kind === "p" && g.style != null) {
              // 写真のない建物: 外壁の種類ごと
              const geo = new THREE.BufferGeometry();
              geo.setAttribute("position", new THREE.BufferAttribute(g.pos, 3));
              geo.setAttribute("normal", new THREE.BufferAttribute(g.nor, 3, true));
              geo.setAttribute("uv", new THREE.BufferAttribute(g.uv, 2));
              geo.setAttribute("color", new THREE.BufferAttribute(g.col, 3, true));
              if (g.anc) popAttr(geo, g.anc);
              geo.computeBoundingSphere();
              const fm = CamHit.mark(new THREE.Mesh(geo, mats.fac[g.style] || mats.bld));
              fm.castShadow = fm.receiveShadow = true;
              mesh.add(fm);
              continue;
            }
            const geo = new THREE.BufferGeometry();
            geo.setAttribute("position", new THREE.BufferAttribute(g.pos, 3));
            geo.setAttribute("normal", new THREE.BufferAttribute(g.nor, 3, true));
            geo.setAttribute("uv", new THREE.BufferAttribute(g.uv, 2));
            geo.setAttribute("color", new THREE.BufferAttribute(g.col, 3, true));
            if (g.anc) popAttr(geo, g.anc);
            geo.computeBoundingSphere();
            let mat = mats.bld;
            if (g.kind === "t") {
              const tx = texs[g.img];
              // 写真は光の当たり方まで写っているので、ライトでは照らさず写真の色のまま見せる(太陽の影だけ落とす。photoWallMat)
              mat = tx ? photoWallMat(tx) : mats.pcol;
            } else if (g.kind === "c") mat = mats.pcol;
            const m = CamHit.mark(new THREE.Mesh(geo, mat));
            m.castShadow = true;
            if (g.kind === "t") (m.userData.photo = true), (m.receiveShadow = true);
            mesh.add(m);
          }
          // 建物の細部(窓枠・ベランダ・室外機・看板など)と、うしろを隠す壁
          if (d.inst && d.inst.length) mesh.add(Kit.add(d.inst, false));
          if (d.occ && d.occ.length) mesh.add(Kit.wall(d.occ));
          rest.end();
          // 少しずつ作っている間に、いらなくなった区画(通り過ぎた・実物の建物を切った)は捨てる
          if (loaded.get(L.key) !== t || !plateauOn) {
            mesh.traverse((o) => (o.isInstancedMesh && o.dispose(), o.geometry && o.geometry.dispose()));
            for (const tx of texs) freeTex(tx);
            loaded.delete(L.key);
            busy--;
            return pump();
          }
          const pt0 = performance.now();
          t.mesh = mesh;
          t.rect = L.rect;
          t.texs = texs.filter(Boolean);
          // 戸建ての前の塀・門(道の形を見て、あとから少しずつ置く)
          if (d.foot && d.foot.length) Yard.attach((t.yk = "p:" + L.key), d.foot, t.mesh, false);
          // 建物の輪郭(地面の航空写真のうち、屋根が写っている所を舗装に見せるため。Land の印の絵に描く)
          t.foot = d.foot || null;
          t.cut = d.cut || null;
          // 坂: 建物の足もとの高さを、標高タイルの地面にそろえる(楕円体高とのずれ=ジオイド高 を中央値で出す)
          if (d.terrain && d.feet && d.feet.length) {
            const diffs = d.feet.map(([x, z, he]) => he - Terrain.abs(x, z)).sort((a, b) => a - b);
            const off = diffs[diffs.length >> 1];
            t.mesh.position.y = d.hc - off - Terrain.base() - 0.3;
          }
          t.state = "ok";
          t.names = d.names;
          Land.touch(L.rect);
          // 形のデータも、1コマに2つずつ見せていく(初めて描くときに装置へ送られるため)
          for (const ch of t.mesh.children) (ch.visible = false), reveal.push(ch);
          scene.add(t.mesh);
          Perf.span("実物の建物を置く", performance.now() - pt0, true);
          syncPlaceholders();
        } else loaded.delete(L.key);
      } catch (e) {
        fails++;
        loaded.set(L.key, { state: "fail" });
      }
      busy--;
      hudMap();
      pump();
      pump();
    }
    // 写真のテクスチャと、もとの絵のメモリを空ける
    function freeTex(tx) {
      if (!tx) return;
      for (const b of tx.userData.strips || []) b.close();
      if (tx.image && tx.image.close) tx.image.close();
      tx.dispose();
    }
    // 写真(帯に切った ImageBitmap・1枚の ImageBitmap・取り出せなかったときは画像のバイト列)からテクスチャを作る
    async function toTexture(im) {
      const THREE = T();
      try {
        let src = im.bitmap;
        if (!src && !im.strips) {
          const url = URL.createObjectURL(new Blob([im.bytes], { type: im.mime }));
          src = await new Promise((res, rej) => {
            const i = new Image();
            i.onload = () => res(i);
            i.onerror = rej;
            i.src = url;
          });
          URL.revokeObjectURL(url);
          const max = innerWidth < 900 ? 2048 : 4096;
          if (src.width > max || src.height > max) {
            const k = max / Math.max(src.width, src.height), cv = document.createElement("canvas");
            cv.width = Math.round(src.width * k);
            cv.height = Math.round(src.height * k);
            cv.getContext("2d").drawImage(src, 0, 0, cv.width, cv.height);
            src = cv;
          }
        }
        const tx = im.strips ? Rows.empty(im.w, im.h) : new THREE.Texture(src);
        if (im.strips) tx.userData.strips = im.strips; // (帯は pump が、少しずつ描画の装置へ送る)
        tx.flipY = false; // glTF の写真の座標は上が0
        tx.encoding = THREE.sRGBEncoding;
        tx.anisotropy = 8;
        tx.wrapS = tx.wrapT = THREE.ClampToEdgeWrapping;
        tx.needsUpdate = true;
        return tx;
      } catch (e) {
        return null;
      }
    }
    function drop(t) {
      if (!t.mesh) return;
      if (t.yk) Yard.detach(t.yk);
      if (t.foot || t.cut) (t.foot = t.cut = null), Land.touch(t.rect);
      scene.remove(t.mesh);
      t.mesh.traverse((o) => {
        if (o.isInstancedMesh) o.dispose();
        if (o.geometry) o.geometry.dispose();
        if (o.material && o.material.map && o.material !== mats.bld) o.material.dispose();
      });
      for (const tx of t.texs || []) freeTex(tx);
    }
    function clear() {
      queue = [];
      for (const [, t] of loaded) drop(t);
      loaded.clear();
    }
    return {
      covers,
      _loaded: () => loaded,
      hasAt,
      // (x, z) が、実物の建物を読む区画の中か(区画の一覧がまだ無いときは、中とみなす)
      leafAt: (x, z) => !broken && (!leaves || leaves.some((L) => x >= L.rect[0] && x <= L.rect[2] && z >= L.rect[1] && z <= L.rect[3])),
      // (x, z) を含む区画の建物が、街に出たか(読まない所・読めなかった所は、待っても出ないので true)
      shown(x, z) {
        if (!plateauOn || broken) return true;
        if (!leaves) return false;
        for (const L of leaves) if (x >= L.rect[0] && x <= L.rect[2] && z >= L.rect[1] && z <= L.rect[3]) {
          const t = loaded.get(L.key);
          if (!t || t.state === "load" || (t.mesh && unseen(t.mesh))) return false;
        }
        return true;
      },
      setVisible: (v) => {
        for (const [, t] of loaded) if (t.mesh) t.mesh.visible = v;
      },
      want,
      clear,
      prepare,
      // 走り出してよいか(ルートの最初の区画が出た/読めない/区画がない)
      ready: () => !plateauOn || broken || (leaves && (!leaves.length || [...loaded.values()].some((t) => t.state !== "load"))),
      left: () => queue.length + busy + nearWait,
      fails: () => fails,
      broken: () => broken,
    };
  })();

  // ---------- 地面の高さと勾配(国土地理院の標高タイル: 5mメッシュ、なければ10mメッシュ) ----------
  // 走り出す前に、ルートのまわりの標高を読んでおく。高さは「出発地点=0」からの差(m)
  // 画像(地面の航空写真・標高)を、端末に保存して使い回す。同じ道を走るときは、2回目から通信しない。
  // 戻り値: 画像に使えるURL(保存してあるものは端末の中のURL)。無い画像だとわかっているものは null。保存できない端末では、もとのURL
  const savedMiss = new Set();
  async function savedImg(url) {
    if (savedMiss.has(url)) return null;
    try {
      const c = await caches.open("city-img-v1");
      let hit = await c.match(url);
      if (!hit) {
        const res = await fetch(url, { mode: "cors" });
        if (res.status === 404) return savedMiss.add(url), c.put(url, new Response("", { status: 200, headers: { "x-miss": "1" } })).catch(() => {}), null;
        if (!res.ok) return url;
        c.put(url, res.clone()).catch(() => {});
        hit = res;
      }
      if (hit.headers.get("x-miss")) return savedMiss.add(url), null;
      return URL.createObjectURL(await hit.blob());
    } catch (e) {
      return url;
    }
  }
  const savedDone = (src) => src && src.startsWith("blob:") && URL.revokeObjectURL(src);
  const Terrain = (() => {
    const Z = 15, NT = 2 ** Z;
    const tiles = new Map(); // "x:y" → Float32Array(256*256) (NaN=なし)
    let base = 0, ok = false;
    const px = (lat, lon) => [((lon + 180) / 360) * NT * 256, ((1 - Math.asinh(Math.tan((lat * Math.PI) / 180)) / Math.PI) / 2) * NT * 256];
    function decode(img) {
      const cv = document.createElement("canvas");
      cv.width = cv.height = 256;
      const c = cv.getContext("2d", { willReadFrequently: true });
      c.drawImage(img, 0, 0);
      const d = c.getImageData(0, 0, 256, 256).data, out = new Float32Array(65536);
      for (let i = 0; i < 65536; i++) {
        const v = d[i * 4] * 65536 + d[i * 4 + 1] * 256 + d[i * 4 + 2];
        out[i] = d[i * 4 + 3] === 0 || v === 8388608 ? NaN : v < 8388608 ? v * 0.01 : (v - 16777216) * 0.01;
      }
      return out;
    }
    const loadImg = async (url) => {
      const src = await savedImg(url);
      if (!src) return null; // 前に「無い」とわかった所
      return new Promise((res) => {
        const im = new Image();
        im.crossOrigin = "anonymous";
        im.onload = () => (savedDone(src), res(im));
        im.onerror = () => (savedDone(src), res(null));
        im.src = src;
      });
    };
    async function loadTile(x, y) {
      let im = await loadImg(`https://cyberjapandata.gsi.go.jp/xyz/dem5a_png/${Z}/${x}/${y}.png`);
      let a = im ? decode(im) : null;
      // 5mメッシュがない所は、10mメッシュ(ズーム14)の4分の1を拡大して使う
      if (!a || a.every((v) => isNaN(v))) {
        const im2 = await loadImg(`https://cyberjapandata.gsi.go.jp/xyz/dem_png/${Z - 1}/${x >> 1}/${y >> 1}.png`);
        if (im2) {
          const b = decode(im2), ox = (x & 1) * 128, oy = (y & 1) * 128;
          a = new Float32Array(65536);
          for (let j = 0; j < 256; j++) for (let i = 0; i < 256; i++) a[j * 256 + i] = b[(oy + (j >> 1)) * 256 + ox + (i >> 1)];
        }
      }
      if (a) tiles.set(x + ":" + y, a), (ltx = NaN);
    }
    // 標高の1点。続けて同じタイルを調べることが多いので、前に使ったタイルを覚えておく
    let ltx = NaN, lty = NaN, lt = null;
    function dot(X, Y) {
      const kx = X >> 8, ky = Y >> 8;
      if (kx !== ltx || ky !== lty) (ltx = kx), (lty = ky), (lt = tiles.get(kx + ":" + ky));
      return lt ? lt[(Y & 255) * 256 + (X & 255)] : NaN;
    }
    function abs(lat, lon) {
      const [fx, fy] = px(lat, lon);
      const sx = fx - 0.5, sy = fy - 0.5;
      const x0 = Math.floor(sx), y0 = Math.floor(sy), tx = sx - x0, ty = sy - y0;
      const a = dot(x0, y0), b = dot(x0 + 1, y0), c = dot(x0, y0 + 1), d = dot(x0 + 1, y0 + 1);
      const r = a * (1 - tx) * (1 - ty) + b * tx * (1 - ty) + c * (1 - tx) * ty + d * tx * ty;
      if (r === r) return r;
      // 値の無い点がある: ある点だけの平均
      const v = [a, b, c, d].filter((q) => !isNaN(q));
      return v.length ? v.reduce((p, q) => p + q, 0) / v.length : NaN;
    }
    // ルートのまわり(地面の網が届く左右900m)の標高タイルを全部読む
    async function prepare() {
      const need = new Set();
      for (let d = 0; d <= route.length; d += 100) {
        const p = at(d);
        for (const [ox, oz] of [[0, 0], [450, 0], [-450, 0], [0, 450], [0, -450], [900, 0], [-900, 0], [0, 900], [0, -900], [640, 640], [-640, 640], [640, -640], [-640, -640]]) {
          const lat = route.lat0 - (p.z + oz) / route.kz, lon = route.lon0 + (p.x + ox) / route.kx;
          const [fx, fy] = px(lat, lon);
          need.add((fx >> 8) + ":" + (fy >> 8));
        }
      }
      const list = [...need];
      for (let i = 0; i < list.length; i += 8) await Promise.all(list.slice(i, i + 8).map((k) => loadTile(...k.split(":").map(Number))));
      const b0 = abs(route.lat0, route.lon0);
      if (!isNaN(b0)) (base = b0), (ok = true);
      buildProfile();
    }
    // 走る線にそった標高(10mごと・前後30mでならす)と勾配
    let prof = null;
    function buildProfile() {
      const n = Math.ceil(route.length / 10) + 1, raw = new Float32Array(n);
      for (let i = 0; i < n; i++) {
        const p = at(i * 10);
        const v = abs(route.lat0 - p.z / route.kz, route.lon0 + p.x / route.kx);
        raw[i] = isNaN(v) ? (i ? raw[i - 1] : 0) : v - base;
      }
      // 橋や水路: 標高のデータは川底の高さなので、道が急に落ちこむ。幅60mまでのくぼみは、前後の高さでならして埋める
      const fill = raw.slice();
      for (let i = 0; i < n; i++) for (const k of [2, 3]) if (i - k >= 0 && i + k < n) fill[i] = Math.max(fill[i], (raw[i - k] + raw[i + k]) / 2);
      prof = new Float32Array(n);
      for (let i = 0; i < n; i++) {
        let sum = 0, k = 0;
        for (let j = Math.max(0, i - 3); j <= Math.min(n - 1, i + 3); j++) (sum += fill[j]), k++;
        prof[i] = sum / k;
      }
      // ルートの点を、48mのマス目に入れておく(近くの点をすぐ探せるように)
      pts = [];
      grid = new Map();
      around.clear();
      acx = NaN;
      for (let i = 0; i < n; i++) {
        const p = at(i * 10);
        pts.push(p.x, p.z);
        const key = Math.floor(p.x / CELL) + ":" + Math.floor(p.z / CELL);
        let a = grid.get(key);
        if (!a) grid.set(key, (a = []));
        a.push(i);
      }
    }
    // ルートのそば(走る道とそのまわり)の高さ。道にそって、なめらかな1本の坂にする。
    // 標高のデータ(約4mの目)をそのまま使うと、細かいでこぼこや川のくぼみで、道の面と自転車の高さがずれて、道に埋もれて見える。
    // 戻り値: [ルートからの距離, 高さ]。45mより遠ければ null
    const CELL = 48;
    let pts = [], grid = null;
    // マスごとの、まわり9マスに入っている点(無ければ null)。マス目は1回しか作らないので、調べたマスは覚えておく
    // (とても多く呼ばれる所なので、名前の文字を9回作って探すのをやめる)
    const around = new Map();
    let acx = NaN, acz = NaN, acl = null;
    function nearPts(cx, cz) {
      if (cx === acx && cz === acz) return acl;
      const key = cx * 65536 + cz;
      let l = around.get(key);
      if (l === undefined) {
        l = [];
        for (let dx = -1; dx <= 1; dx++)
          for (let dz = -1; dz <= 1; dz++) {
            const a = grid.get(cx + dx + ":" + (cz + dz));
            if (a) for (let k = 0; k < a.length; k++) l.push(a[k]);
          }
        around.set(key, l.length ? l : (l = null));
      }
      (acx = cx), (acz = cz), (acl = l);
      return l;
    }
    const seg = [0, 0, 0, 0]; // [距離, 高さ, 道のり, 横の位置(左が正)]
    function corridor(x, z) {
      if (!grid) return null;
      const near = nearPts(Math.floor(x / CELL), Math.floor(z / CELL));
      if (!near) return null;
      let best = 2025, bi = -1;
      for (let k = 0; k < near.length; k++) {
        const i = near[k], d = (pts[i * 2] - x) ** 2 + (pts[i * 2 + 1] - z) ** 2;
        if (d < best) (best = d), (bi = i);
      }
      if (bi < 0) return null;
      // いちばん近い点の前後の線分に下ろして、距離と高さを細かく出す
      let bd = best, bh = prof[bi], ba = bi * 10, bl = 0;
      for (const j of [bi - 1, bi]) {
        if (j < 0 || j + 1 >= prof.length) continue;
        const ax = pts[j * 2], az = pts[j * 2 + 1], ex = pts[j * 2 + 2] - ax, ez = pts[j * 2 + 3] - az, L2 = ex * ex + ez * ez;
        if (L2 < 1e-6) continue;
        const t = Math.max(0, Math.min(1, ((x - ax) * ex + (z - az) * ez) / L2)), d = (ax + ex * t - x) ** 2 + (az + ez * t - z) ** 2;
        if (d <= bd) (bd = d), (bh = prof[j] + (prof[j + 1] - prof[j]) * t), (ba = (j + t) * 10), (bl = ((x - ax) * ez - (z - az) * ex) / Math.sqrt(L2));
      }
      seg[0] = Math.sqrt(bd);
      seg[1] = bh;
      seg[2] = ba;
      seg[3] = bl;
      return seg;
    }
    // 標高がわからない所は、いちばん近いルート上の高さを使う(出発地点の高さにすると、下った先で地面が浮く)
    function nearRoute(x, z) {
      if (!prof) return 0;
      let best = 1e18, bi = 0;
      for (let i = 0; i < prof.length; i += 3) {
        const dx = pts[i * 2] - x, dz = pts[i * 2 + 1] - z, d = dx * dx + dz * dz;
        if (d < best) (best = d), (bi = i);
      }
      return prof[bi];
    }
    // 掘り下げる前の高さ(もとの地面)
    let hc = null;
    function h0(x, z) {
      const c = (hc = corridor(x, z));
      if (!ok) return 0;
      if (c && c[0] <= 14) return c[1]; // 道から14mまでは、道の坂そのまま
      const v = abs(route.lat0 - z / route.kz, route.lon0 + x / route.kx);
      if (!c) return isNaN(v) ? nearRoute(x, z) : v - base;
      if (isNaN(v)) return c[1];
      // 14〜45m: 道の坂から、まわりの地形へなだらかにつなぐ
      const w = 1 - (c[0] - 14) / 31, sm = w * w * (3 - 2 * w);
      return v - base + (c[1] - (v - base)) * sm;
    }
    // 地面の高さ。アンダーパスの区間は、道の幅だけ掘り下げる
    function h(x, z) {
      const v = h0(x, z);
      return hc && hc[0] < 40 && Xing.any() ? v - Xing.dip(hc[2], hc[3]) : v;
    }
    const profAt = (a) => {
      if (!prof) return 0;
      const i = Math.max(0, Math.min(prof.length - 1, a / 10)), i0 = Math.floor(i), i1 = Math.min(prof.length - 1, i0 + 1);
      return prof[i0] + (prof[i1] - prof[i0]) * (i - i0);
    };
    // 勾配(%)。前後20mの高さの差から
    function grade(along) {
      if (!prof) return 0;
      const g = ((profAt(along + 20) - profAt(along - 20)) / 40) * 100;
      // アンダーパスの下り・上りは、前後10mで測る(短い坂なのでならしすぎない)
      return Xing.any() ? g - ((Xing.dip(along + 10, 0) - Xing.dip(along - 10, 0)) / 20) * 100 : g;
    }
    // 標高のデータそのまま(出発地点からの差。無ければ NaN)
    const raw = (x, z) => (ok ? abs(route.lat0 - z / route.kz, route.lon0 + x / route.kx) - base : NaN);
    return { prepare, h, h0, raw, profAt, locate: corridor, abs: (x, z) => (ok ? h(x, z) + base : 0), grade, ok: () => ok, base: () => base };
  })();

  // ---------- 立体交差(高架とアンダーパス) ----------
  // 地図タイルの道・線路には「橋(bridge)」「トンネル(tunnel)」と高さの段(layer)が入っている。
  //   高架: 橋の線にそって、箱桁・橋脚・高欄(鉄道はレールと架線柱)を作る。並んだ線は1つの構造物に束ねる。
  //   アンダーパス: 走るルートがトンネルの区間、または低い橋の下をくぐる所は、道の幅だけ地面を掘り下げ(Terrain.h が引く)、
  //     両脇に擁壁を立てる。上を横切る線路や道は、もとの地面の高さのまま渡す(ふた、または橋)。
  //   ルート自身が橋の区間には、欄干を付ける。
  const Xing = (() => {
    const DEPTH = 5.5, SLOPE = 0.055, GIRD = 1.3, CLR = 4.7, LV = 6, ST = 4, INSET = 1.2;
    let dips = []; // { a0, a1, s0, s1, lo, hi, D, lids: [[a, b]…], arr, mesh }
    const plans = new Map(); // "ix:iy" → その区画の高架の設計
    let group = null, mat = null;
    const HN = 32;
    const holeU = { uHoleA: { value: null }, uHoleB: { value: null }, uHoleN: { value: 0 } };
    function reset() {
      for (const d of dips) if (d.mesh) dispose(d.mesh);
      if (dips.length) (dips = []), rideChanged(-1e9, 1e9);
      plans.clear();
      holeU.uHoleN.value = 0;
    }
    const any = () => dips.length > 0;
    function dipOf(al) {
      for (let k = 0; k < dips.length; k++) if (al > dips[k].s0 && al < dips[k].s1) return dips[k];
      return null;
    }
    // 掘り下げる深さ(m)。lat: ルートの線から左へ何m
    function dip(al, lat) {
      for (let k = 0; k < dips.length; k++) {
        const d = dips[k];
        if (al <= d.s0 || al >= d.s1 || lat < d.lo || lat > d.hi) continue;
        const f = (al - d.s0) / 2, i = Math.floor(f);
        return d.arr[i] + (d.arr[i + 1] - d.arr[i]) * (f - i);
      }
      return 0;
    }
    // その場所: 0=ふつう 1=掘り下げた所(空が見える) 2=掘り下げた所で、上にふたがある
    function zone(x, z) {
      if (!dips.length) return 0;
      const c = Terrain.locate(x, z);
      if (!c || c[0] > 40) return 0;
      const al = c[2], lat = c[3], d = dipOf(al);
      if (!d || lat < d.lo || lat > d.hi || dip(al, lat) < 0.05) return 0;
      for (const [a, b] of d.lids) if (al >= a && al <= b) return 2;
      return 1;
    }
    // 掘り下げる区間を足す(近くの区間とは1つにまとめる)。a0〜a1 がいちばん深い所(地面から D m下)で、その前後が坂
    function addDip(n) {
      const reachM = n.D / SLOPE + 60;
      let c0 = 1e9, c1 = -1e9; // 1つにまとめて消した区間
      let d = { a0: n.a0, a1: n.a1, lo: n.lo, hi: n.hi, D: n.D, lids: n.lid ? [[n.a0, n.a1]] : [], parts: [[n.a0, n.a1, n.D]] };
      for (let k = dips.length - 1; k >= 0; k--) {
        const o = dips[k];
        if (o.s1 < n.a0 - reachM || o.s0 > n.a1 + reachM) continue;
        d = { a0: Math.min(d.a0, o.a0), a1: Math.max(d.a1, o.a1), lo: Math.min(d.lo, o.lo), hi: Math.max(d.hi, o.hi), D: Math.max(d.D, o.D), lids: d.lids.concat(o.lids), parts: d.parts.concat(o.parts) };
        if (o.mesh) dispose(o.mesh);
        (c0 = Math.min(c0, o.s0)), (c1 = Math.max(c1, o.s1));
        dips.splice(k, 1);
      }
      // 近い深い所どうし(80m まで)は、間も深いままつなぐ(間で道が盛り上がらないように)
      d.parts.sort((p, q) => p[0] - q[0]);
      d.parts = d.parts.reduce((r, q) => (r.length && q[0] <= r[r.length - 1][1] + 80 ? ((r[r.length - 1][1] = Math.max(r[r.length - 1][1], q[1])), (r[r.length - 1][2] = Math.max(r[r.length - 1][2], q[2]))) : r.push(q.slice()), r), []);
      // ふたは、重なるものを1つに
      d.lids.sort((p, q) => p[0] - q[0]);
      d.lids = d.lids.reduce((r, l) => (r.length && l[0] <= r[r.length - 1][1] + 6 ? (r[r.length - 1][1] = Math.max(r[r.length - 1][1], l[1])) : r.push(l.slice()), r), []);
      // 底の高さ: 深い所は「両端の地面を結んだ線 − D」。その外は 5.5% の坂で、もとの地面に出会うまで上る
      // (標高のデータにもとから坂や土手が入っている所でも、底はまっすぐな坂になる)
      const PA = Terrain.profAt, LIM = 280;
      const depth = (al) => {
        let v = 0;
        for (const [a, b, D] of d.parts) {
          const pa = PA(a), pb = PA(b), g = PA(al);
          let fl;
          if (al < a) fl = pa - D + (a - al) * SLOPE;
          else if (al > b) fl = pb - D + (al - b) * SLOPE;
          else fl = Math.min(pa + ((pb - pa) * (al - a)) / Math.max(1, b - a), g) - D;
          const out = Math.max(a - al, al - b, 0);
          v = Math.max(v, (g - fl) * Math.max(0, Math.min(1, (LIM - out) / 40)));
        }
        return Math.max(0, v);
      };
      let s0 = d.a0, s1 = d.a1;
      while (s0 > d.a0 - LIM && depth(s0) > 0.01) s0 -= 2;
      while (s1 < d.a1 + LIM && depth(s1) > 0.01) s1 += 2;
      d.s0 = s0 - 12;
      d.s1 = s1 + 12;
      const m = Math.ceil((d.s1 - d.s0) / 2) + 2, raw = new Float32Array(m);
      for (let i = 0; i < m; i++) {
        const al = d.s0 + i * 2;
        raw[i] = al > s0 && al < s1 ? depth(al) : 0;
      }
      // 坂の始まりと底の角を丸める
      d.arr = new Float32Array(m);
      for (let i = 0; i < m; i++) {
        let s = 0, k = 0;
        for (let j = Math.max(0, i - 4); j <= Math.min(m - 1, i + 4); j++) (s += raw[j]), k++;
        d.arr[i] = s / k;
      }
      d.arr[0] = d.arr[m - 1] = d.arr[m - 2] = 0;
      dips.push(d);
      rideChanged(Math.min(c0, d.s0), Math.max(c1, d.s1));
    }
    // 線を、区画の四角で切る(となりの区画と同じ物を二重に作らないため)。cut: 端が区画のふちで切れた
    function clip(ll, la0, la1, lo0, lo1) {
      const out = [];
      let cur = null;
      for (let i = 0; i + 3 < ll.length; i += 2) {
        const ay = ll[i], ax = ll[i + 1], dy = ll[i + 2] - ay, dx = ll[i + 3] - ax;
        let t0 = 0, t1 = 1, ok = true;
        for (const [p, q] of [[-dx, ax - lo0], [dx, lo1 - ax], [-dy, ay - la0], [dy, la1 - ay]]) {
          if (p === 0) {
            if (q < 0) ok = false;
          } else {
            const r = q / p;
            if (p < 0) {
              if (r > t1) ok = false;
              else if (r > t0) t0 = r;
            } else if (r < t0) ok = false;
            else if (r < t1) t1 = r;
          }
        }
        if (!ok) {
          cur = null;
          continue;
        }
        if (!cur || t0 > 0) out.push((cur = { pts: [project(ay + dy * t0, ax + dx * t0)], cut0: t0 > 0 || i > 0, cut1: false }));
        cur.pts.push(project(ay + dy * t1, ax + dx * t1));
        if (t1 < 1) (cur.cut1 = true), (cur = null);
      }
      return out;
    }
    // 線を step mごとの点に直す
    function resample(pts, step) {
      const out = [pts[0]];
      for (let i = 1; i < pts.length; i++) {
        const a = pts[i - 1], b = pts[i], n = Math.max(1, Math.round(Math.hypot(b[0] - a[0], b[1] - a[1]) / step));
        for (let k = 1; k <= n; k++) out.push([a[0] + ((b[0] - a[0]) * k) / n, a[1] + ((b[1] - a[1]) * k) / n]);
      }
      return out;
    }
    const tan = (st, i) => {
      const a = st[Math.max(0, i - 1)], b = st[Math.min(st.length - 1, i + 1)], L = Math.hypot(b[0] - a[0], b[1] - a[1]) || 1;
      return [(b[0] - a[0]) / L, (b[1] - a[1]) / L];
    };
    const grpOf = (kind) => (kind === "rail" ? "rail" : ROAD_W[kind] <= 3 ? "foot" : "road");
    const widthOf = (kind, fl) => (kind === "rail" ? 5.2 : ROAD_W[kind] <= 3 ? 2.8 : fl & 2 ? 6.5 : fl & 1 ? Math.max(5.5, ROAD_W[kind] * 0.5 + 1) : Math.max(6, ROAD_W[kind] * 0.8));
    // ルートがトンネルを通る区間を探して、掘り下げる(far: これより手前はもう街ができているので掘らない)
    function scanTunnels(data, far) {
      const hit = [], hitCut = [], lines = [];
      for (const e of data.r) {
        // 車の通る道だけ(駅の地下通路などは、道の真下を並んで通っているだけのことが多い)
        if (!(e[4] < 0) || e[1] === "motorway" || e[1] === "rail" || e[1] === "service" || !(ROAD_W[e[1]] > 4.5)) continue;
        const ll = e[2], pts = [];
        for (let i = 0; i < ll.length; i += 2) pts.push(project(ll[i], ll[i + 1]));
        if (!isNear(pts[0]) && !isNear(pts[pts.length - 1])) continue;
        const st = resample(pts, 3), rec = [];
        for (let i = 0; i < st.length; i++) {
          const c = Terrain.locate(st[i][0], st[i][1]);
          if (!c || c[0] > 26) continue;
          const al = c[2], lat = c[3], d0 = c[0], t = tan(st, i), p = at(al);
          if (Math.abs(t[0] * p.tx + t[1] * p.tz) < 0.85) continue;
          rec.push([al, lat]);
          if (d0 < 2.5) (e[5] & 4 ? hitCut : hit).push(al);
        }
        if (rec.length) lines.push({ rec, w: widthOf(e[1], e[5]), foot: grpOf(e[1]) === "foot" });
      }
      // トンネルは上にふたをする。掘割は空が見えるまま(上を渡る道は、橋として plan が作る)
      // 掘割は、交差点の下(上を渡る道の橋の下)で線が切れていることが多いので、70m までのすき間はつなぐ
      for (const [hs, lid, gap] of [[hit, true, 12], [hitCut, false, 70]]) {
        hs.sort((a, b) => a - b);
        for (let i = 0; i < hs.length; ) {
          let j = i;
          while (j + 1 < hs.length && hs[j + 1] - hs[j] < gap) j++;
          const a0 = hs[i], a1 = hs[j];
          i = j + 1;
          if (a1 - a0 < 10 || a0 < far) continue;
          let lo = -3.5, hi = 3.5, foot = true;
          for (const l of lines)
            for (const [al, lat] of l.rec)
              if (al >= a0 && al <= a1) (lo = Math.min(lo, lat - l.w / 2 - INSET)), (hi = Math.max(hi, lat + l.w / 2 + INSET)), (foot = foot && l.foot);
          addDip({ a0, a1, lo: Math.max(-18, lo), hi: Math.min(18, hi), D: foot ? 3.6 : DEPTH, lid });
        }
      }
    }
    // ルートの道のおおよその幅(その区画の線から)。[右の端, 左の端](ルートの線から。左が正)
    function roadSpan(data, al) {
      const p = at(al);
      let best = null;
      for (const e of data.r) {
        if (e[4] || e[1] === "rail" || !ROAD_W[e[1]]) continue;
        const ll = e[2];
        for (let i = 0; i + 3 < ll.length; i += 2) {
          const a = project(ll[i], ll[i + 1]), b = project(ll[i + 2], ll[i + 3]);
          if (segDist(a, b, [p.x, p.z], [p.x + p.tx * 0.1, p.z + p.tz * 0.1]) > 3.5) continue;
          const L = Math.hypot(b[0] - a[0], b[1] - a[1]) || 1;
          if (Math.abs(((b[0] - a[0]) * p.tx + (b[1] - a[1]) * p.tz) / L) < 0.85) continue;
          if (!best || ROAD_W[e[1]] > ROAD_W[best[1]]) best = e;
        }
      }
      if (!best) return [-6, 6];
      const w = ROAD_W[best[1]];
      // 一方通行(上下が別の線)なら、反対向きの車道は右にある
      return best[5] & 1 && w >= 9 ? [-(w * 0.75 + 2.5), w * 0.25 + 2.5] : [-(w / 2 + 2.5), w / 2 + 2.5];
    }
    // 1つの区画の高架を設計する(線をつなぐ・束ねる・高さを決める)。dig: 低い橋の下でルートを掘り下げてよいか
    function plan(data, ix, iy, dig, far) {
      const key = ix + ":" + iy;
      if (plans.has(key)) return plans.get(key);
      const P = { elev: new Set(), list: [], own: [] };
      plans.set(key, P);
      if (!data || !data.r) return P;
      const la1 = tileLat(iy), la0 = tileLat(iy + 1), lo0 = tileLon(ix), lo1 = tileLon(ix + 1);
      // 1) 橋の線を集めて、端どうしをつなぐ
      let ch = [];
      const tun = [];
      data.r.forEach((e, idx) => {
        if (e[4] === -1 && !(e[5] & 4) && e[1] !== "motorway") {
          const pts = [];
          for (let i = 0; i < e[2].length; i += 2) pts.push(project(e[2][i], e[2][i + 1]));
          if (isNear(pts[0]) || isNear(pts[pts.length - 1])) tun.push(resample(pts, 3));
        }
        if (!(e[4] > 0)) return;
        for (const c of clip(e[2], la0, la1, lo0, lo1)) {
          if (!c.pts.some(isNear)) continue;
          ch.push({ grp: grpOf(e[1]), kind: e[1], lv: e[4], w: widthOf(e[1], e[5]), pts: c.pts, cut0: c.cut0, cut1: c.cut1, src: [idx] });
        }
      });
      const close = (a, b) => Math.abs(a[0] - b[0]) < 0.8 && Math.abs(a[1] - b[1]) < 0.8;
      for (let again = true; again; ) {
        again = false;
        for (let i = 0; i < ch.length && !again; i++)
          for (let j = 0; j < ch.length && !again; j++) {
            const A = ch[i], B = ch[j];
            if (i === j || A.grp !== B.grp) continue;
            const ae = A.pts[A.pts.length - 1];
            let add = null;
            if (!A.cut1 && !B.cut0 && close(ae, B.pts[0])) add = B.pts.slice(1), (A.cut1 = B.cut1);
            else if (!A.cut1 && !B.cut1 && close(ae, B.pts[B.pts.length - 1])) add = B.pts.slice(0, -1).reverse(), (A.cut1 = B.cut0);
            if (!add && !A.cut0 && !B.cut0 && close(A.pts[0], B.pts[0])) {
              A.pts = B.pts.slice(1).reverse().concat(A.pts);
              A.cut0 = B.cut1;
              add = [];
            }
            if (!add) continue;
            A.pts = A.pts.concat(add);
            A.src = A.src.concat(B.src);
            A.w = Math.max(A.w, B.w);
            A.lv = Math.max(A.lv, B.lv);
            ch.splice(j, 1);
            again = true;
          }
      }
      // 端がほかの橋の線の端に付いているなら、そこは構造物の端ではない
      for (const A of ch)
        for (const B of ch) {
          if (A === B) continue;
          for (const q of [B.pts[0], B.pts[B.pts.length - 1]]) {
            if (close(A.pts[0], q)) A.cut0 = true;
            if (close(A.pts[A.pts.length - 1], q)) A.cut1 = true;
          }
        }
      for (const c of ch) (c.st = resample(c.pts, ST)), (c.len = (c.st.length - 1) * ST);
      ch = ch.filter((c) => c.st.length >= 3);
      // 2) トンネルの道の真上を渡る短い橋は、地面の高さのまま(ふたの上を通す)
      ch = ch.filter((c) => !(c.lv === 1 && c.len < 150 && tun.some((t) => t.some((q) => c.st.some((s) => Math.abs(s[0] - q[0]) < 4 && Math.abs(s[1] - q[1]) < 4)))));
      // 3) 並んで走る線を束ねる(長い線を軸にして、近い線の横の位置を幅に入れる)
      ch.sort((a, b) => b.len - a.len);
      const reach = (c) => (c.grp === "rail" ? 16 : c.grp === "road" ? 20 : 0);
      for (let m = 0; m < ch.length; m++) {
        const A = ch[m], n = A.st.length;
        A.lo = new Float32Array(n);
        A.hi = new Float32Array(n);
        A.tracks = [A.st.map((s, i) => [s[0], s[1], i])];
        const R = reach(A);
        for (let k = ch.length - 1; k > m; k--) {
          const B = ch[k];
          if (!R || B.grp !== A.grp || B.lv !== A.lv) continue;
          const got = [], rest = [];
          let run = null, step = 0, last = 0;
          for (let i = 0; i < B.st.length; i++) {
            const s = B.st[i];
            // 近い軸の点(前の点の近くから探す)
            let bi = -1, bd = R * R;
            const from = step ? Math.max(0, last - 12) : 0, to = step ? Math.min(n - 1, last + 12) : n - 1;
            for (let j = from; j <= to; j++) {
              const d = (A.st[j][0] - s[0]) ** 2 + (A.st[j][1] - s[1]) ** 2;
              if (d < bd) (bd = d), (bi = j);
            }
            const tb = tan(B.st, i), ta = bi >= 0 ? tan(A.st, bi) : null;
            if (bi >= 0 && Math.abs(ta[0] * tb[0] + ta[1] * tb[1]) > 0.9) {
              const lat = (s[0] - A.st[bi][0]) * ta[1] - (s[1] - A.st[bi][1]) * ta[0];
              got.push([s[0], s[1], bi, lat]);
              (last = bi), (step = 1), (run = null);
            } else {
              step = 0;
              if (!run) rest.push((run = []));
              run.push(s);
            }
          }
          if (got.length < 3) continue;
          for (const [, , bi, lat] of got) (A.lo[bi] = Math.min(A.lo[bi], lat - (B.w - A.w) / 2)), (A.hi[bi] = Math.max(A.hi[bi], lat + (B.w - A.w) / 2));
          A.tracks.push(got);
          A.src = A.src.concat(B.src);
          ch.splice(k, 1);
          // 軸からはみ出た残りは、別の構造物として残す
          for (const r of rest) if (r.length >= 6) ch.push({ grp: B.grp, kind: B.kind, lv: B.lv, w: B.w, pts: r, st: r, len: (r.length - 1) * ST, cut0: true, cut1: true, src: [] });
        }
        // 幅の変わり目をなだらかに
        for (const arr of [A.lo, A.hi]) {
          const c = arr.slice(), sg = arr === A.lo ? -1 : 1;
          for (let i = 0; i < n; i++) {
            let v = 0;
            for (let j = Math.max(0, i - 4); j <= Math.min(n - 1, i + 4); j++) v = Math.max(v, sg * c[j] - Math.abs(j - i) * 0.6);
            arr[i] = sg * v;
          }
        }
      }
      // 4) 高さ(桁の上の面)を決める
      for (const A of ch) {
        const n = A.st.length, g = (A.g = new Float32Array(n));
        A.skip = new Uint8Array(n);
        for (let i = 0; i < n; i++) g[i] = Terrain.h0(A.st[i][0], A.st[i][1]);
        // ルートと重なる所・横切る所
        const cross = [];
        let run = [];
        const endRun = () => {
          if (run.length >= 4 && A.grp === "road") P.own.push([Math.min(...run), Math.max(...run), null, A.kind]);
          run = [];
        };
        for (let i = 0; i < n; i++) {
          const c = Terrain.locate(A.st[i][0], A.st[i][1]);
          if (!c || c[0] > 6) {
            endRun();
            continue;
          }
          const al = c[2], d0 = c[0], p = at(al), t = tan(A.st, i), dot = t[0] * p.tx + t[1] * p.tz;
          if (Math.abs(dot) > 0.8) {
            // ルートと同じ向き: ルート自身の橋(欄干だけ付ける)。その上には桁を作らない
            A.skip[i] = 1;
            run.push(al);
          } else {
            endRun();
            if (d0 < ST * 0.75 && (!cross.length || i - cross[cross.length - 1][0] > 3)) cross.push([i, al, Math.sqrt(1 - dot * dot)]);
          }
        }
        endRun();
        A.cross = cross;
        // 歩道の橋の端が走る道の上にある・橋にそってルートが進む: その橋は走る道と同じ高さでつながっている
        const onRide = (i) => {
          const c = Terrain.locate(A.st[i][0], A.st[i][1]);
          return !!c && c[0] < 3.5;
        };
        A.join = A.grp === "foot" && ((!A.cut0 && onRide(0)) || (!A.cut1 && onRide(n - 1)) || A.skip.reduce((a, b) => a + b, 0) >= 2);
      }
      // ルート自身が橋の所で横切る、同じ段の橋(川を渡る歩道の橋など)は、同じ高さで交わっているので、ふつうの道として描く
      const ownAt = (al) => P.own.some(([a, b]) => al > a - 12 && al < b + 12);
      // 走る道をまたがない短い歩道の橋(川ぞいの歩道など)も、ふつうの道として描く(地面の高さで桁や欄干を作ると、道の上の壁になる)
      // 走る道とつながっている短い歩道の橋(join)も同じ(高く作ると、端の壁が走る線の真上に立ち、選手がすり抜けていた)
      ch = ch.filter((A) => !(A.grp !== "rail" && A.lv <= 1 && A.cross.length && A.cross.every(([, al]) => ownAt(al))) && !(A.grp === "foot" && (!A.cross.length || A.join) && A.len < 150));
      for (const A of ch) {
        const n = A.st.length, g = A.g, top = new Float32Array(n), cross = A.cross;
        const gs = (i) => {
          let s = 0, k = 0;
          for (let j = Math.max(0, i - 10); j <= Math.min(n - 1, i + 10); j++) (s += g[j]), k++;
          return s / k;
        };
        // 短い橋は、両端の地面(土手)の高さをそのまま結ぶ。長い高架は、段の数×6m
        const e0 = Terrain.raw(A.st[0][0], A.st[0][1]), e1 = Terrain.raw(A.st[n - 1][0], A.st[n - 1][1]);
        let flat = A.grp !== "foot" && A.len < 150 && !A.cut0 && !A.cut1 && !isNaN(e0) && !isNaN(e1);
        // 掘り下げた道(掘割)の上を渡る短い歩道の橋は、地面の高さのまま(歩道橋のように高く上げない)
        const footFlat = A.grp === "foot" && A.len < 80 && cross.every(([, al]) => dip(al, 0) > 4.6);
        if (footFlat) flat = true;
        // 鉄道の高架の端に地上の線路がつながっているなら、その端は地面から上っていく(3.5% の坂)。
        // (いきなり 7.5m の高さから始まると、地上を走ってきた電車が橋台の壁にぶつかる)
        let rg0 = false, rg1 = false;
        if (A.grp === "rail" && !flat && (!A.cut0 || !A.cut1)) {
          const p0 = A.st[0], p1 = A.st[n - 1];
          for (const e of data.r) {
            if (e[1] !== "rail" || e[3] || e[4] > 0) continue;
            const ll = e[2];
            for (const k of [0, ll.length - 2]) {
              const q = project(ll[k], ll[k + 1]);
              if (!A.cut0 && Math.abs(q[0] - p0[0]) < 1.5 && Math.abs(q[1] - p0[1]) < 1.5) rg0 = true;
              if (!A.cut1 && Math.abs(q[0] - p1[0]) < 1.5 && Math.abs(q[1] - p1[1]) < 1.5) rg1 = true;
            }
          }
        }
        for (let i = 0; i < n; i++) {
          if (footFlat) top[i] = g[i] + 0.4;
          else if (flat) top[i] = Math.max(e0 + ((e1 - e0) * i) / (n - 1), g[i]) + 0.4;
          else if (A.grp === "rail") {
            // 鉄道の高架は、段の数によらずほぼ同じ高さ
            const dEnd = Math.min(rg0 ? i * ST : 1e9, rg1 ? (n - 1 - i) * ST : 1e9);
            const gb = dEnd < 60 ? g[i] + (gs(i) - g[i]) * (dEnd / 60) : gs(i); // 坂の下は、その場の地面に合わせる
            top[i] = gb + Math.min(A.lv >= 3 ? 12 : 7.5, 0.3 + 0.035 * dEnd);
          } else if (A.grp === "foot") {
            // 歩道橋。長いもの(橋のわきの歩道など)は、道の高架と同じく、端が地面から上っていく(いきなり高い所から始まると、端の壁が道の中に立つ)
            const dEnd = A.len < 150 ? 1e9 : Math.min(A.cut0 ? 1e9 : i * ST, A.cut1 ? 1e9 : (n - 1 - i) * ST);
            top[i] = gs(i) + Math.min(5.6, 0.3 + 0.08 * dEnd);
          } else {
            // 道の高架: 端は地面から上っていく
            const dEnd = Math.min(A.cut0 ? 1e9 : i * ST, A.cut1 ? 1e9 : (n - 1 - i) * ST);
            top[i] = gs(i) + Math.min(Math.min(18, LV * A.lv), 0.4 + 0.06 * dEnd);
          }
        }
        for (const [i, al, sin] of cross) {
          const need = Terrain.profAt(al) - dip(al, 0) + (A.grp === "foot" ? 3.8 : CLR) + GIRD + 0.1;
          let def = need - top[i];
          if (def > 1.5 && flat && dig && al > far && al > 40 && al < route.length - 40) {
            // 低い橋(線路や道が地面の高さのまま渡る): ルートのほうを掘り下げてくぐる
            const D = Math.min(DEPTH, def), half = ((A.hi[i] - A.lo[i] + A.w) / 2 + 1) / Math.max(0.5, sin) + 2, [lo, hi] = roadSpan(data, al);
            addDip({ a0: al - half, a1: al + half, lo, hi, D, lid: false });
            def = need - top[i] - dip(al, 0);
          }
          // 掘れない所は、桁のほうを持ち上げてまたぐ
          if (def > 0.05) for (let j = 0; j < n; j++) top[j] = Math.max(top[j], need - (A.grp === "rail" ? 0.03 : A.grp === "foot" ? 0.1 : 0.055) * ST * Math.abs(j - i));
        }
        A.top = top;
        for (const s of A.src) P.elev.add(s);
        P.list.push(A);
      }
      return P;
    }
    // 走り出す前: ルートの通る区画の地図を先に読み、掘り下げる区間を決める(地面や道を作る前に決まっている必要がある)
    async function prepare() {
      reset();
      const keys = [];
      for (let d = 0; d <= route.length; d += 150) {
        const p = at(d), k = tileX(route.lon0 + p.x / route.kx) + ":" + tileY(route.lat0 - p.z / route.kz);
        if (!keys.includes(k)) keys.push(k);
      }
      const t0 = Date.now();
      for (let i = 0; i < Math.min(keys.length, 16) && Date.now() - t0 < 20000; i += 4)
        await Promise.all(
          keys.slice(i, i + 4).map(async (k) => {
            const [ix, iy] = k.split(":").map(Number);
            try {
              learn(await fetchTile(ix, iy), ix, iy, -1);
            } catch (e) {}
          })
        );
    }
    // 読めた区画から、掘り下げる区間を足す(far: これより手前は掘らない)
    function learn(data, ix, iy, far) {
      if (!route || !data || !data.r || plans.has(ix + ":" + iy)) return;
      try {
        scanTunnels(data, far);
        plan(data, ix, iy, true, far);
      } catch (e) {
        console.error(e);
      }
    }
    function material() {
      if (!mat) mat = new (T().MeshLambertMaterial)({ vertexColors: true, side: T().DoubleSide });
      return mat;
    }
    // 形を集める入れ物(頂点の色つき・面ごとの向き)
    function buf() {
      const P = [], C = [];
      const tri = (a, b, c, col, c2, c3) => {
        P.push(a[0], a[1], a[2], b[0], b[1], b[2], c[0], c[1], c[2]);
        C.push(col[0], col[1], col[2], ...(c2 || col), ...(c3 || col));
      };
      // a→b が下の辺、c→d が上の辺(色を上下で変えられる)
      const quad = (a, b, c, d, col, colTop) => (tri(a, b, c, col, col, colTop || col), tri(a, c, d, col, colTop || col, colTop || col));
      // 向き(tx, tz)にそった箱: 中心(x, z)、前後の半分 hl、左右の半分 hw、高さ y0〜y1
      const box = (x, z, tx, tz, hl, hw, y0, y1, col) => {
        const c = [[-1, -1], [1, -1], [1, 1], [-1, 1]].map(([a, b]) => [x + tx * hl * a + tz * hw * b, z + tz * hl * a - tx * hw * b]);
        const dark = [col[0] * 0.8, col[1] * 0.8, col[2] * 0.8];
        for (let i = 0; i < 4; i++) {
          const p = c[i], q = c[(i + 1) % 4];
          quad([p[0], y0, p[1]], [q[0], y0, q[1]], [q[0], y1, q[1]], [p[0], y1, p[1]], dark, col);
        }
        quad([c[0][0], y1, c[0][1]], [c[1][0], y1, c[1][1]], [c[2][0], y1, c[2][1]], [c[3][0], y1, c[3][1]], col);
        // 下の面は下向きに(上の面と同じ順だと上を向いて、下から見えない: アンダーパスの天井の照明が細い線にしか見えなかった)
        quad([c[0][0], y0, c[0][1]], [c[3][0], y0, c[3][1]], [c[2][0], y0, c[2][1]], [c[1][0], y0, c[1][1]], dark);
      };
      const mesh = () => {
        if (!P.length) return null;
        const THREE = T(), geo = new THREE.BufferGeometry();
        geo.setAttribute("position", new THREE.Float32BufferAttribute(P, 3));
        geo.setAttribute("color", new THREE.Float32BufferAttribute(C, 3));
        geo.computeVertexNormals();
        const m = new THREE.Mesh(geo, material());
        m.castShadow = m.receiveShadow = true;
        return m;
      };
      return { tri, quad, box, mesh };
    }
    // 桁やふたの下の暗がり(地面に重ねる半透明の黒)。p0→p1 と q0→q1 の間を横に細かく割り、地面の高さに沿わせる
    let shadeMat = null;
    function shader() {
      const P = [];
      const strip = (p0, p1, q0, q1) => {
        const w = Math.max(Math.hypot(p1[0] - p0[0], p1[1] - p0[1]), Math.hypot(q1[0] - q0[0], q1[1] - q0[1])), m = Math.max(1, Math.ceil(w / 1.5));
        const pt = (a, b, t) => {
          const x = a[0] + (b[0] - a[0]) * t, z = a[1] + (b[1] - a[1]) * t;
          return [x, H(x, z) + 0.09, z];
        };
        for (let k = 0; k < m; k++) {
          const a = pt(p0, p1, k / m), b = pt(p0, p1, (k + 1) / m), c = pt(q0, q1, (k + 1) / m), d = pt(q0, q1, k / m);
          // 擁壁のふちをまたぐ所(高さが急に変わる所)は置かない
          if (Math.max(a[1], b[1], c[1], d[1]) - Math.min(a[1], b[1], c[1], d[1]) > 0.6) continue;
          P.push(...a, ...b, ...c, ...a, ...c, ...d);
        }
      };
      const mesh = () => {
        if (!P.length) return null;
        const THREE = T(), geo = new THREE.BufferGeometry();
        geo.setAttribute("position", new THREE.Float32BufferAttribute(P, 3));
        if (!shadeMat) shadeMat = new THREE.MeshBasicMaterial({ color: 0x000000, transparent: true, opacity: 0.45, depthWrite: false, side: THREE.DoubleSide, forceSinglePass: true, polygonOffset: true, polygonOffsetFactor: -2, polygonOffsetUnits: -4 });
        const m = new THREE.Mesh(geo, shadeMat);
        m.renderOrder = 2;
        return m;
      };
      return { strip, mesh };
    }
    const CONC = [0.7, 0.69, 0.66], CONC2 = [0.6, 0.59, 0.57], UNDER = [0.17, 0.17, 0.18], ASPH = [0.2, 0.2, 0.21], BALLAST = [0.4, 0.36, 0.32], STEEL = [0.3, 0.31, 0.32], PANEL = [0.62, 0.68, 0.67], LID = [0.43, 0.43, 0.44];
    // 区画の高架の形を作る(1つのメッシュにまとめる)
    async function build(P, rest) {
      if (!P.list.length && !P.own.length) return null;
      const B = buf(), SH = shader();
      for (const A of P.list) {
        const n = A.st.length, rail = A.grp === "rail", foot = A.grp === "foot", big = !rail && !foot && A.w >= 8;
        const topCol = rail ? BALLAST : foot ? CONC2 : ASPH, ph = rail ? 1.1 : foot ? 1.1 : 1.0;
        // 断面: [横の位置, 高さ(上の面から)]。左が正
        const sec = (i) => {
          const L = A.hi[i] + A.w / 2, R = A.lo[i] - A.w / 2, W = L - R, ins = Math.min(W * 0.22, 2.4), t = tan(A.st, i), y = A.top[i], s = A.st[i];
          const at2 = (lat, dy) => [s[0] + t[1] * lat, y + dy, s[1] - t[0] * lat];
          return { L, R, W, t, y, at2, ring: [at2(L, 0), at2(R, 0), at2(R, -0.45), at2(R + ins, -GIRD), at2(L - ins, -GIRD), at2(L, -0.45)] };
        };
        let prev = null;
        const cols = [topCol, CONC, CONC2, UNDER, CONC2, CONC];
        for (let i = 0; i < n; i++) {
          if (rest.due()) await rest();
          const S = sec(i);
          if (prev && !A.skip[i] && !A.skip[i - 1]) {
            // 走る道の近くでは、桁の下の地面を暗く
            const c = Terrain.locate(A.st[i][0], A.st[i][1]);
            if (c && c[0] < 30 && S.y - GIRD - H(A.st[i][0], A.st[i][1]) > 2.5) {
              const g2 = (q) => [q[0], q[2]];
              SH.strip(g2(prev.at2(prev.R, 0)), g2(prev.at2(prev.L, 0)), g2(S.at2(S.R, 0)), g2(S.at2(S.L, 0)));
            }
            for (let k = 0; k < 6; k++) {
              const a = prev.ring[k], b = prev.ring[(k + 1) % 6], c = S.ring[(k + 1) % 6], d = S.ring[k];
              B.quad(a, b, c, d, cols[k]);
            }
            // 高欄(広い道は、その上に防音壁)
            for (const [sd, lat0, lat1] of [[1, prev.L, S.L], [-1, prev.R, S.R]]) {
              const a0 = prev.at2(lat0, 0), a1 = S.at2(lat1, 0), b0 = prev.at2(lat0 - sd * 0.25, 0), b1 = S.at2(lat1 - sd * 0.25, 0);
              const up = (p, h) => [p[0], p[1] + h, p[2]];
              B.quad(a0, a1, up(a1, ph), up(a0, ph), CONC);
              B.quad(b0, b1, up(b1, ph), up(b0, ph), CONC2);
              B.quad(up(a0, ph), up(a1, ph), up(b1, ph), up(b0, ph), CONC);
              if (big) B.quad(up(a0, ph), up(a1, ph), up(a1, ph + 1.6), up(a0, ph + 1.6), PANEL);
            }
          }
          const open = !A.skip[i];
          // 端(橋台): 断面をふさぎ、地面まで壁を下ろす
          if (open && ((i === 0 && !A.cut0) || (i === n - 1 && !A.cut1))) {
            for (let k = 1; k < 5; k++) B.tri(S.ring[0], S.ring[k], S.ring[k + 1], CONC2);
            if (S.y - GIRD - A.g[i] > 0.6) B.box(A.st[i][0] + (S.t[1] * (S.L + S.R)) / 2, A.st[i][1] - (S.t[0] * (S.L + S.R)) / 2, S.t[0], S.t[1], 0.8, S.W / 2, A.g[i] - 0.6, S.y - 0.45, CONC2);
          }
          // 橋脚(20mおき。走る道の上と、掘り下げた所には立てない)
          if (open && i % 5 === 2 && i > 0 && i < n - 1) {
            const mid = (S.L + S.R) / 2, x = A.st[i][0] + S.t[1] * mid, z = A.st[i][1] - S.t[0] * mid, gy = Terrain.h0(x, z), under = S.y - GIRD;
            const c = Terrain.locate(x, z), nearRoad = c && c[0] < S.W / 2 + 9;
            if (under - gy > 1.8 && !nearRoad && !zone(x, z)) {
              if (foot || S.W < 7.5) B.box(x, z, S.t[0], S.t[1], foot ? 0.3 : 0.7, foot ? 0.3 : 0.9, gy - 0.6, under, CONC);
              else {
                const two = S.W >= 15;
                B.box(x, z, S.t[0], S.t[1], 0.85, S.W / 2 - 1.2, under - 1.1, under, CONC);
                for (const o of two ? [-S.W * 0.26, S.W * 0.26] : [0]) B.box(x + S.t[1] * o, z - S.t[0] * o, S.t[0], S.t[1], 0.75, two ? 1.0 : 1.3, gy - 0.6, under - 1.1, CONC);
              }
            }
          }
          // 架線柱(約48mおき): 両脇の柱と、上の梁
          if (rail && open && i % 12 === 6) {
            const pl = S.at2(S.L - 0.55, 0), pr = S.at2(S.R + 0.55, 0);
            for (const q of [pl, pr]) B.box(q[0], q[2], S.t[0], S.t[1], 0.12, 0.12, q[1], q[1] + 6.6, STEEL);
            B.box((pl[0] + pr[0]) / 2, (pl[2] + pr[2]) / 2, S.t[0], S.t[1], 0.1, S.W / 2 - 0.55, S.y + 6.0, S.y + 6.3, STEEL);
          }
          prev = S;
        }
        // レール(線ごとに2本)
        if (rail)
          for (const tr of A.tracks)
            for (let k = 1; k < tr.length; k++) {
              if (rest.due()) await rest();
              const a = tr[k - 1], b = tr[k];
              if (A.skip[a[2]] || A.skip[b[2]]) continue;
              const dx = b[0] - a[0], dz = b[1] - a[1], L = Math.hypot(dx, dz);
              if (L < 0.5 || L > ST * 2.5) continue;
              const nx = dz / L, nz = -dx / L, ya = A.top[a[2]], yb = A.top[b[2]];
              for (const o of [-0.53, 0.53]) {
                const p = (q, y, w, h) => [q[0] + nx * (o + w), y + h, q[1] + nz * (o + w)];
                B.quad(p(a, ya, -0.04, 0.16), p(b, yb, -0.04, 0.16), p(b, yb, 0.04, 0.16), p(a, ya, 0.04, 0.16), STEEL);
                B.quad(p(a, ya, -0.04, 0), p(b, yb, -0.04, 0), p(b, yb, -0.04, 0.16), p(a, ya, -0.04, 0.16), UNDER);
                B.quad(p(a, ya, 0.04, 0), p(b, yb, 0.04, 0), p(b, yb, 0.04, 0.16), p(a, ya, 0.04, 0.16), UNDER);
              }
            }
      }
      // ルート自身が橋の区間: 両脇に欄干
      for (const [a0, a1, , kind] of P.own) {
        const half = (ROAD_W[kind] || 6) / 2 + 3.5;
        for (let al = a0; al < a1; al += 2) {
          if (rest.due()) await rest();
          const p = at(al), q = at(Math.min(a1, al + 2));
          const r = Roads.ride(al), L = r ? Math.max(half, r.off + 0.9 + 3.2) : half, R = r ? Math.min(-half, r.off + 0.9 - r.W - 3.2) : -half;
          for (const lat of [L, R]) {
            const ax = p.x + p.tz * lat, az = p.z - p.tx * lat, bx = q.x + q.tz * lat, bz = q.z - q.tx * lat;
            const ya = H(ax, az), yb = H(bx, bz), post = Math.round(al / 2) % 2 === 0;
            B.quad([ax, ya, az], [bx, yb, bz], [bx, yb + 0.35, bz], [ax, ya + 0.35, az], CONC);
            B.quad([ax, ya + 0.98, az], [bx, yb + 0.98, bz], [bx, yb + 1.1, bz], [ax, ya + 1.1, az], STEEL);
            B.quad([ax, ya + 0.62, az], [bx, yb + 0.62, bz], [bx, yb + 0.7, bz], [ax, ya + 0.7, az], STEEL);
            if (post) B.box(ax, az, p.tx, p.tz, 0.06, 0.06, ya + 0.3, ya + 1.1, STEEL);
          }
        }
      }
      return withShade(B.mesh(), SH.mesh());
    }
    const withShade = (m, sh) => (m && sh && m.add(sh), m);
    const dispose = (m) => (m.parent && m.parent.remove(m), m.traverse((o) => o.geometry && o.geometry.dispose()));
    // アンダーパスの形: 底の面・両脇の擁壁・壁の上のふち・上を渡るふた
    function buildDip(d) {
      const B = buf(), SH = shader(), LT = buf(), a0 = Math.max(0, d.s0), a1 = Math.min(route.length, d.s1);
      const wl = d.hi - INSET, wr = d.lo + INSET;
      const SEAM = [0.42, 0.41, 0.39], BEAM = [0.13, 0.13, 0.14], FENCE = [0.55, 0.62, 0.58], LAMP_ON = [1.0, 0.93, 0.78];
      const lidAt = (al) => d.lids.some(([a, b]) => al >= a && al <= b);
      let prev = null;
      for (let al = a0; al <= a1 + 0.01; al += 2) {
        const p = at(al), dep = dip(al, 0), lid = lidAt(al);
        const P = (lat, y) => [p.x + p.tz * lat, y, p.z - p.tx * lat];
        const nat = (lat) => Terrain.h0(p.x + p.tz * lat, p.z - p.tx * lat);
        const yF = Terrain.profAt(al) - dep - 0.03, par = lid ? 0.02 : Math.min(1.0, dep * 2.5);
        const S = { al, lid, dep, fl: P(wl + 0.05, yF), fr: P(wr - 0.05, yF), sides: [] };
        for (const [sd, w, edge] of [[1, wl, d.hi], [-1, wr, d.lo]]) {
          const yN = nat(edge + sd * 0.6), yT = yN + par;
          S.sides.push({ b: P(w, yF - 0.3), t: P(w, yT), t2: P(w + sd * 0.4, yT), o: P(w + sd * 0.4, yN + 0.04), e: P(edge + sd * 0.7, yN + 0.04) });
        }
        S.yL = (S.sides[0].o[1] + S.sides[1].o[1]) / 2;
        if (prev) {
          B.quad(prev.fl, S.fl, S.fr, prev.fr, ASPH);
          const shade = Math.round(al / 4) % 2 ? CONC : [CONC[0] * 0.96, CONC[1] * 0.96, CONC[2] * 0.96];
          for (let k = 0; k < 2; k++) {
            const a = prev.sides[k], b = S.sides[k];
            // 擁壁(下ほど汚れて暗い。ふたの下は日が当たらないので暗く)
            const dk = prev.lid && S.lid ? 0.5 : 1;
            if (Math.max(prev.dep, S.dep) > 0.03) B.quad(a.b, b.b, b.t, a.t, [shade[0] * 0.72 * dk, shade[1] * 0.72 * dk, shade[2] * 0.72 * dk], [shade[0] * dk, shade[1] * dk, shade[2] * dk]);
            B.quad(a.t, b.t, b.t2, a.t2, CONC);
            B.quad(a.o, b.o, b.t2, a.t2, CONC2);
            B.quad(a.o, b.o, b.e, a.e, CONC2);
          }
          // 擁壁の継ぎ目(4mごとの縦の目地)と、地上のふちの転落防止柵(柱2mおき・上と中の横棒)
          const step = Math.round(al / 2);
          for (let k = 0; k < 2; k++) {
            const a = prev.sides[k], b = S.sides[k], sd = k ? -1 : 1;
            if (step % 2 === 0 && Math.max(prev.dep, S.dep) > 0.6) {
              const inw = (q, o) => [q[0] - p.tz * sd * o, q[1], q[2] + p.tx * sd * o];
              B.quad(inw(b.b, 0.01), inw([b.b[0] + p.tx * 0.12, b.b[1], b.b[2] + p.tz * 0.12], 0.01), inw([b.t[0] + p.tx * 0.12, b.t[1], b.t[2] + p.tz * 0.12], 0.01), inw(b.t, 0.01), SEAM);
            }
            if (!(prev.lid && S.lid) && Math.max(prev.dep, S.dep) > 1.2) {
              const ft = (q, y) => [q[0], q[1] + y, q[2]];
              B.box(b.t2[0], b.t2[2], p.tx, p.tz, 0.04, 0.04, b.t2[1], b.t2[1] + 1.2, FENCE);
              for (const y of [1.15, 0.6]) B.quad(ft(a.t2, y - 0.04), ft(b.t2, y - 0.04), ft(b.t2, y + 0.04), ft(a.t2, y + 0.04), FENCE);
              // 金網(うすい面)
              B.quad(ft(a.t2, 0.05), ft(b.t2, 0.05), ft(b.t2, 1.15), ft(a.t2, 1.15), [0.36, 0.42, 0.4]);
            }
          }
          // ふた(上を渡る道や線路の地面): 上の面と、暗い天井
          if (prev.lid && S.lid) {
            // 天井の横の梁(3mおき)と、照明(6mおき。壁ぎわに2列、夜も昼も光る)
            const l = S.sides[0], r = S.sides[1], yC = (l.t[1] + r.t[1]) / 2 - 0.9;
            if (step % 3 === 0) B.box((l.t[0] + r.t[0]) / 2, (l.t[2] + r.t[2]) / 2, p.tx, p.tz, 0.3, (wl - wr) / 2, yC - 0.7, yC, BEAM);
            if (step % 3 === 1)
              for (const [q, sd] of [[l, 1], [r, -1]]) {
                const x = q.t[0] - p.tz * sd * 0.6, z = q.t[2] + p.tx * sd * 0.6;
                // 梁(深さ 0.7m)の下の高さに付ける(天井のすぐ下だと、走る高さからは梁にかくれて見えない)
                LT.box(x, z, p.tx, p.tz, 0.6, 0.09, yC - 0.86, yC - 0.74, LAMP_ON);
                for (const e of [-0.45, 0.45]) B.box(x + p.tx * e, z + p.tz * e, p.tx, p.tz, 0.03, 0.03, yC - 0.74, yC, BEAM); // つり金具
              }
          }
          if (prev.lid && S.lid) {
            const [l0, r0, l1, r1] = [prev.sides[0], prev.sides[1], S.sides[0], S.sides[1]];
            const dn = (q, h) => [q[0], q[1] - h, q[2]];
            B.quad(l0.e, l1.e, r1.e, r0.e, LID);
            B.quad(dn(l0.t, 0.9), dn(l1.t, 0.9), dn(r1.t, 0.9), dn(r0.t, 0.9), UNDER);
            // ふたの下の道は暗く
            const g2 = (q) => [q[0], q[2]];
            SH.strip(g2(prev.fr), g2(prev.fl), g2(S.fr), g2(S.fl));
          }
          // 坑口: ふたの端の壁(上に低い壁)
          if (prev.lid !== S.lid) {
            const E = S.lid ? S : prev, l = E.sides[0], r = E.sides[1];
            B.quad([l.t[0], l.t[1] - 0.9, l.t[2]], [r.t[0], r.t[1] - 0.9, r.t[2]], [r.t[0], r.t[1] + 1.0, r.t[2]], [l.t[0], l.t[1] + 1.0, l.t[2]], CONC2, CONC);
            B.box((l.t[0] + r.t[0]) / 2, (l.t[2] + r.t[2]) / 2, p.tx, p.tz, 0.2, (wl - wr) / 2 + 0.4, E.yL, E.yL + 1.0, CONC);
          }
        }
        prev = S;
      }
      const m = CamHit.mark(withShade(B.mesh(), SH.mesh())), lm = LT.mesh(); // 擁壁(カメラが壁の中に入らないように)
      if (m && lm) {
        lm.material = new (T().MeshBasicMaterial)({ vertexColors: true });
        lm.castShadow = lm.receiveShadow = false;
        m.add(lm);
      }
      return m;
    }
    // 走っている間: 近くのアンダーパスの形を用意し、地面にあける穴(掘り下げた所)をシェーダーへ渡す
    function sync(along) {
      if (!scene) return;
      const THREE = T();
      if (!group) (group = new THREE.Group()), scene.add(group);
      group.visible = !G3.on();
      if (!holeU.uHoleA.value) {
        holeU.uHoleA.value = Array.from({ length: HN }, () => new THREE.Vector4());
        holeU.uHoleB.value = Array.from({ length: HN }, () => new THREE.Vector4());
      }
      const boxes = [];
      for (const d of dips) {
        if (d.s0 > along + 1600 || d.s1 < along - 400) continue;
        if (!d.mesh) {
          d.mesh = buildDip(d);
          if (d.mesh) group.add(d.mesh);
        }
        for (let al = Math.max(0, d.s0); al < Math.min(route.length, d.s1); al += 9) {
          const b = Math.min(d.s1, al + 9), p = at((al + b) / 2);
          if (dip((al + b) / 2, 0) > 0.02 || dip(al, 0) > 0.02 || dip(b, 0) > 0.02) boxes.push([Math.abs((al + b) / 2 - along), p.x, p.z, p.tx, p.tz, (b - al) / 2 + 0.6, d.lo, d.hi]);
        }
      }
      boxes.sort((a, b) => a[0] - b[0]);
      const n = Math.min(HN, boxes.length);
      for (let i = 0; i < n; i++) {
        const b = boxes[i];
        holeU.uHoleA.value[i].set(b[1], b[2], b[3], b[4]);
        holeU.uHoleB.value[i].set(b[5], b[6], b[7], 0);
      }
      holeU.uHoleN.value = G3.on() ? 0 : n;
    }
    // 地面の材料に「掘り下げた所は描かない」を足す(もとの書きかえは残す)
    function holeMat(m) {
      const prev = m.onBeforeCompile, pk = m.customProgramCacheKey;
      m.onBeforeCompile = (sh, r) => {
        prev.call(m, sh, r);
        Object.assign(sh.uniforms, holeU);
        sh.vertexShader = "varying vec2 vHoleW;\n" + sh.vertexShader.replace("#include <project_vertex>", "#include <project_vertex>\nvHoleW = (modelMatrix * vec4(transformed, 1.0)).xz;");
        sh.fragmentShader =
          `varying vec2 vHoleW;\nuniform vec4 uHoleA[${HN}];\nuniform vec4 uHoleB[${HN}];\nuniform int uHoleN;\n` +
          sh.fragmentShader.replace(
            "#include <clipping_planes_fragment>",
            `for (int hi = 0; hi < ${HN}; hi++) {
              if (hi >= uHoleN) break;
              vec2 hd = vHoleW - uHoleA[hi].xy;
              float hl = hd.x * uHoleA[hi].w - hd.y * uHoleA[hi].z;
              if (abs(dot(hd, uHoleA[hi].zw)) < uHoleB[hi].x && hl > uHoleB[hi].y && hl < uHoleB[hi].z) discard;
            }
            #include <clipping_planes_fragment>`
          );
      };
      m.customProgramCacheKey = () => (pk ? pk.call(m) : "") + "|hole";
      m.userData.holed = true;
      return m;
    }
    return { prepare, learn, plan, build, sync, holeMat, any, dip, dipOf, zone, reset, list: () => dips, plans, near: (al) => dips.some((d) => al > d.s0 - 250 && al < d.s1 + 250) };
  })();

  // ---------- 道路(PLATEAU 交通モデル): 実際の道幅・歩道・白線、左側通行の走る位置、電柱と街路樹 ----------
  // 道路の面(車道・交差点・歩道)を地図の区画(z16・約600m四方)ごとに読み、
  //   車道はアスファルト、歩道は縁石の高さ(15cm)の段にして、車道のふちに白線、交差点の入口に横断歩道を引く。
  //   走っている道の幅を左右に測って、ライダーは「車道の左端から約0.9m」を走る(日本の左側通行)。
  //   歩道の車道側にはガードパイプと街路樹、歩道のない道の外側には電柱と電線を立てる。
  const Roads = (() => {
    const IDX = typeof PLATEAU_ROADS !== "undefined" ? PLATEAU_ROADS : [];
    const Z = 16, NT = 2 ** Z, CELL = 20, STEP = 4;
    const tl = new Map(); // "x:y" → { state("wait"/"load"/"data"=形だけ読んだ/"ok"/"fail"), group, rect, polys, pre=先読み }
    const grid = new Map(); // 20m のマス → 多角形の一覧
    const raw = []; // ルートの STEP m ごとの { L, R, cross } (測れたところだけ)
    let queue = [], worker = null, fails = 0, visible = true, paintT = 0;
    const preQ = [], preFail = new Map(); // 先読み(道の形だけ)を待つ区画 / 読めなかった区画 → もう一度読んでよい時刻
    const refurn = new Set(); // 道ばたの物を置き直す区画
    let refurnT = 0; // はじめの1つを足した時刻
    const redo = (key) => (refurn.size || (refurnT = performance.now()), refurn.add(key));
    // 並べた物の位置の表も、GPU から消す
    const toss = (g) => g.traverse((o) => (o.geometry && o.geometry.dispose(), o.isInstancedMesh && o.dispose()));
    let rj = null; // 置き直している途中の仕事 { t 区画, g その時の見た目, gen }
    // 1コマに ms ミリ秒まで進める。できあがったら、前の物と入れかえる
    function refurnStep(ms) {
      if (!rj && !refurn.size) return;
      const t0 = performance.now();
      // これから作る区画が残っている間は待つ(となりができるたびに置き直すと、同じ区画を何度も作り直す)。長くても8秒
      if (!rj && (making || queue.length) && t0 - refurnT < 8000) return;
      do {
        if (!rj) {
          const key = refurn.values().next().value;
          if (key === undefined) break;
          refurn.delete(key);
          const t = tl.get(key);
          if (t && t.state === "ok" && t.group && t.polys) rj = { t, g: t.group, gen: buildTile(t.polys, t.rect, true) };
          continue;
        }
        const r = rj.gen.next();
        if (!r.done) continue;
        const { t, g } = rj, fg = r.value.userData.furn, old = g.userData.furn;
        rj = null;
        if (t.group !== g) {
          toss(fg); // 作っている間に、通り過ぎて片づけられた区画
          continue;
        }
        if (old) g.remove(old), toss(old);
        g.add(fg);
        g.userData.furn = fg;
      } while (performance.now() - t0 < ms);
      Perf.span("道ばたの物を置き直す", performance.now() - t0, true);
    }
    const waiting = new Map();
    const lonOf = (v) => (v / NT) * 360 - 180, latOf = (v) => (Math.atan(Math.sinh(Math.PI * (1 - (2 * v) / NT))) * 180) / Math.PI;
    const tileRect = (x, y) => {
      const a = project(latOf(y), lonOf(x)), b = project(latOf(y + 1), lonOf(x + 1));
      return [Math.min(a[0], b[0]), Math.min(a[1], b[1]), Math.max(a[0], b[0]), Math.max(a[1], b[1])];
    };
    // ---- 多角形の検索 ----
    function addPoly(p) {
      let x0 = 1e9, z0 = 1e9, x1 = -1e9, z1 = -1e9;
      const r = p.rings[0];
      for (let i = 0; i < r.length; i += 2) (x0 = Math.min(x0, r[i])), (x1 = Math.max(x1, r[i])), (z0 = Math.min(z0, r[i + 1])), (z1 = Math.max(z1, r[i + 1]));
      p.box = [x0, z0, x1, z1];
      for (let x = Math.floor(x0 / CELL); x <= Math.floor(x1 / CELL); x++)
        for (let z = Math.floor(z0 / CELL); z <= Math.floor(z1 / CELL); z++) {
          const k = gk(x, z);
          if (!grid.has(k)) grid.set(k, []);
          grid.get(k).push(p);
        }
      kcx = NaN;
    }
    function inPoly(p, x, z) {
      if (x < p.box[0] || x > p.box[2] || z < p.box[1] || z > p.box[3]) return false;
      let c = false;
      for (const r of p.rings)
        for (let i = 0, j = r.length - 2; i < r.length; j = i, i += 2) {
          const xi = r[i], zi = r[i + 1], xj = r[j], zj = r[j + 1];
          if (zi > z !== zj > z && x < ((xj - xi) * (z - zi)) / (zj - zi) + xi) c = !c;
        }
      return c;
    }
    // その場所の種類: 0=車道 1=交差点 2=歩道 3=島 4=道路(区別なし) -1=道路の外
    let kcx = NaN, kcz = NaN, kcl = null; // 前に調べたマスと、その多角形の一覧(続けて同じマスを調べることが多い)
    function kindAt(x, z) {
      const cx = Math.floor(x / CELL), cz = Math.floor(z / CELL);
      if (cx !== kcx || cz !== kcz) (kcx = cx), (kcz = cz), (kcl = grid.get(gk(cx, cz)));
      const list = kcl;
      if (!list) return -1;
      let l1 = false;
      for (const p of list)
        if (inPoly(p, x, z)) {
          if (p.f !== 4) return p.f;
          l1 = true;
        }
      return l1 ? 4 : -1;
    }
    const isCar = (k) => k === 0 || k === 1 || k === 4;
    // (x, z) から (dx, dz) の向きに、車道が続く距離
    function reach(x, z, dx, dz) {
      let t = 0;
      while (t < 16 && isCar(kindAt(x + dx * (t + 0.25), z + dz * (t + 0.25)))) t += 0.25;
      return t;
    }
    // (x, z) から (dx, dz) の向きに t m の間、詳しい形(車道・歩道など)が1つも無く、道路全体の形だけか
    function only4(x, z, dx, dz, t) {
      for (let u = 0.5; u < t; u += 1) if (kindAt(x + dx * u, z + dz * u) !== 4) return false;
      return true;
    }
    // ---- ルートの道幅を測る ----
    function measure(i) {
      const p = at(i * STEP);
      const k = kindAt(p.x, p.z);
      if (!isCar(k)) return (raw[i] = raw[i] || null);
      const lx = p.tz, lz = -p.tx; // 左
      let L = reach(p.x, p.z, lx, lz), R = reach(p.x, p.z, -lx, -lz);
      // 16m 先まで車道が続いた(端が見つからない)所は、広場や大きな交差点のような開けた所。左の端の値は使えない
      const capL = L >= 16;
      // 歩道と車道を分けた詳しい形が無い所は、道路全体(歩道こみ)の形しかない。広い道ならふつう両側に歩道があるので、
      // その分(約3m)を引いて車道の端にする(引かないと、左端から0.9mの走る位置が歩道の上になる)
      if (k === 4 && L + R >= 11 && only4(p.x, p.z, lx, lz, L) && only4(p.x, p.z, -lx, -lz, R)) {
        const sw = Math.min(3.5, (L + R) * 0.14);
        L = Math.max(1.5, L - sw);
        R = Math.max(1.5, R - sw);
      }
      const o = raw[i], cross = k === 1;
      if (o && o.L === L && o.R === R && o.cross === cross && o.capL === capL) return;
      raw[i] = { L, R, cross, capL };
      (chg0 = Math.min(chg0, i)), (chg1 = Math.max(chg1, i));
    }
    let chg0 = 1e9, chg1 = -1; // 測った値が変わった範囲(raw の番号)
    async function measureRect(r, rest) {
      const n = Math.ceil(route.length / STEP);
      for (let i = 0; i <= n; i++) {
        const p = at(i * STEP);
        if (p.x >= r[0] - 20 && p.x <= r[2] + 20 && p.z >= r[1] - 20 && p.z <= r[3] + 20) measure(i), rest.due() && (tell(), await rest());
      }
      tell();
    }
    // 変わった範囲を、走る線を使う計算へ知らせる(覚えておいた古い値を捨てる)
    function tell() {
      if (chg1 >= chg0) rideChanged(chg0 * STEP, chg1 * STEP);
      (chg0 = 1e9), (chg1 = -1);
    }
    // 走る位置: センターラインから左へ何m(交差点の中や測れない所は、前後の値で埋める)
    // 走る位置: 交差点や曲がり角では、横の道のぶんまで「道幅」に入って左端が外へ飛び、角の建物に突っ込んでしまう。
    // 前後24mの中でいちばん内側(道のまん中寄り)の値を使い、道が急に広がる所でも手前の道の端の線を保つ
    // 値は、4mごとに覚えておく。もとの値(測った道幅・掘り下げ)が変わったら、その範囲だけ捨てる(rideChanged → forget)
    const rideMemo = new Map();
    function forget(a0, a1) {
      const k0 = Math.floor(a0 / STEP), k1 = Math.ceil(a1 / STEP);
      for (const k of rideMemo.keys()) if (k >= k0 && k <= k1) rideMemo.delete(k);
    }
    function ride(along) {
      const k = Math.round(along / STEP);
      const hit = rideMemo.get(k);
      if (hit !== undefined) return hit;
      const c = ride1(along);
      let v = c;
      if (c) {
        let off = c.off;
        for (const d of [-24, -16, -8, 8, 16, 24]) {
          const q = ride1(along + d);
          if (q && q.off < off) off = q.off;
        }
        v = { off, W: c.W };
        // アンダーパスの中は、擁壁の内側におさめる
        const d = Xing.any() && Xing.dipOf(along);
        if (d) {
          v.off = Math.max(d.lo + 3.2, Math.min(v.off, d.hi - 2.4));
          v.W = Math.max(2.5, Math.min(v.W, v.off + 0.9 - (d.lo + 1.5)));
        }
      }
      if (rideMemo.size > 50000) rideMemo.clear();
      rideMemo.set(k, v);
      return v;
    }
    // 道の左の端 L・右の端 R(センターラインから左へ何m。測れない所は null)。車・歩く人の通る位置に使う(Traffic)
    function edge(along) {
      const c = ride1(along);
      if (!c) return null;
      let L = c.off + (c.W >= 4.5 ? 0.9 : Math.max(0.6, c.W * 0.22)), R = L - c.W;
      const d = Xing.any() && Xing.dipOf(along);
      if (d) (L = Math.min(L, d.hi - 1.5)), (R = Math.max(R, d.lo + 1.5)); // アンダーパスの中は、擁壁の内側
      return { L, R };
    }
    function ride1(along) {
      const i0 = Math.round(along / STEP);
      for (const w of [3, 6]) {
        const v = [];
        for (let i = i0 - w; i <= i0 + w; i++) {
          const s = raw[i];
          // 左の端が見つからなかった所(capL)は使わない(使うと、走る線が左へ15mほど飛び、建物の裏を通ることがある)
          if (s && !s.cross && !s.capL && s.L + s.R > 2) v.push(s);
        }
        if (v.length) {
          // 中央値で、はみ出した値(バス停の切り込みなど)を外す
          const off = v.map((s) => {
            const W = s.L + s.R;
            return s.L - (W >= 4.5 ? 0.9 : Math.max(0.6, W * 0.22));
          });
          off.sort((a, b) => a - b);
          const W = v.map((s) => s.L + s.R).sort((a, b) => a - b);
          return { off: off[off.length >> 1], W: W[W.length >> 1] };
        }
      }
      return null;
    }
    // ---- メッシュを作る ----
    let M = null, GT = null; // GT: アスファルトの絵・でこぼこ・雲もよう(道の外の地面でも使う。groundTex)
    function mats() {
      if (M) return M;
      const THREE = T();
      const tex = (draw, rep) => {
        const cv = document.createElement("canvas");
        cv.width = cv.height = 256;
        draw(cv.getContext("2d"));
        const t = new THREE.CanvasTexture(cv);
        t.wrapS = t.wrapT = THREE.RepeatWrapping;
        t.encoding = THREE.sRGBEncoding;
        t.anisotropy = 8;
        return t;
      };
      // アスファルト: 細かい石の粒だけを描く(補修跡・ひび・マンホールは別の薄い絵で、場所ごとに置く)。
      // でこぼこ(法線)と、つや(粗さ)の絵も一緒に作って、光の当たり方でざらつきが見えるようにする
      const AS = 512, hgt = new Float32Array(AS * AS);
      const acv = document.createElement("canvas");
      acv.width = acv.height = AS;
      {
        const c = acv.getContext("2d");
        c.fillStyle = "#55585c";
        c.fillRect(0, 0, AS, AS);
        // 石の粒(明るい石・暗いすき間)。大きめの石も少しまぜる
        for (let i = 0; i < 60000; i++) {
          const x = Math.floor(hash(i + 1e4) * AS), y = Math.floor(hash(i + 2e4) * AS), k = hash(i), sz = k < 0.012 ? 3 : k < 0.07 ? 2 : 1;
          const v = k < 0.5 ? 38 + Math.floor(hash(i + 5e4) * 40) : 108 + Math.floor(hash(i + 6e4) * 84), w = hash(i + 7e4) < 0.12 ? 8 : 0;
          c.fillStyle = `rgba(${v + w},${v + Math.round(w * 0.6)},${v + 3 - w},${sz > 1 ? 0.85 : 0.5})`;
          c.fillRect(x, y, sz, sz);
          for (let a = 0; a < sz; a++) for (let b = 0; b < sz; b++) hgt[((y + b) % AS) * AS + ((x + a) % AS)] += v > 100 ? 0.9 : -0.7;
        }
      }
      const asph = new THREE.CanvasTexture(acv);
      asph.wrapS = asph.wrapT = THREE.RepeatWrapping;
      asph.encoding = THREE.sRGBEncoding;
      asph.anisotropy = 16;
      // 高さ → 法線の絵 と 粗さの絵(石の頭はすり減って少しつやがあり、すき間はざらざら。緑の成分を粗さに使う)
      const ncv = document.createElement("canvas"), rcv = document.createElement("canvas");
      ncv.width = ncv.height = rcv.width = rcv.height = AS;
      {
        const c = ncv.getContext("2d"), im = c.createImageData(AS, AS), c2 = rcv.getContext("2d"), im2 = c2.createImageData(AS, AS);
        const hAt = (x, y) => hgt[((y + AS) % AS) * AS + ((x + AS) % AS)];
        for (let y = 0; y < AS; y++)
          for (let x = 0; x < AS; x++) {
            const dx = (hAt(x + 1, y) - hAt(x - 1, y)) * 0.5, dy = (hAt(x, y + 1) - hAt(x, y - 1)) * 0.5, l = Math.hypot(dx, dy, 1), o = (y * AS + x) * 4, hh = hAt(x, y);
            im.data[o] = 128 - (dx / l) * 127;
            im.data[o + 1] = 128 + (dy / l) * 127;
            im.data[o + 2] = 128 + (1 / l) * 127;
            im.data[o + 3] = 255;
            im2.data[o] = im2.data[o + 2] = 0;
            im2.data[o + 1] = hh > 0.5 ? 168 : hh < -0.5 ? 250 : 222;
            im2.data[o + 3] = 255;
          }
        c.putImageData(im, 0, 0);
        c2.putImageData(im2, 0, 0);
      }
      const asphN = new THREE.CanvasTexture(ncv);
      asphN.wrapS = asphN.wrapT = THREE.RepeatWrapping;
      asphN.anisotropy = 8;
      const asphR = new THREE.CanvasTexture(rcv);
      asphR.wrapS = asphR.wrapT = THREE.RepeatWrapping;
      asphR.anisotropy = 4;
      // 広い範囲のむら(色・つや)に使う、つなぎ目のない雲もよう。赤・緑・青に別々の模様
      const macro = (() => {
        const N = 256, data = new Uint8Array(N * N * 4);
        const lat = (ch, o, x, y, per) => hash((((x % per) + per) % per) * 131 + (((y % per) + per) % per) * 7919 + ch * 977 + o * 3301);
        for (let y = 0; y < N; y++)
          for (let x = 0; x < N; x++)
            for (let ch = 0; ch < 3; ch++) {
              let v = 0, amp = 0.5, per = 4;
              for (let o = 0; o < 5; o++, amp *= 0.5, per *= 2) {
                const fx = (x / N) * per, fy = (y / N) * per, x0 = Math.floor(fx), y0 = Math.floor(fy);
                let tx = fx - x0, ty = fy - y0;
                (tx = tx * tx * (3 - 2 * tx)), (ty = ty * ty * (3 - 2 * ty));
                const a = lat(ch, o, x0, y0, per), b = lat(ch, o, x0 + 1, y0, per), c = lat(ch, o, x0, y0 + 1, per), d = lat(ch, o, x0 + 1, y0 + 1, per);
                v += amp * (a + (b - a) * tx + (c - a) * ty + (a - b - c + d) * tx * ty);
              }
              data[(y * N + x) * 4 + ch] = Math.max(0, Math.min(255, (v - 0.5) * 1.7 * 255 + 128));
            }
        for (let i = 3; i < data.length; i += 4) data[i] = 255;
        const t = new THREE.DataTexture(data, N, N, THREE.RGBAFormat);
        t.wrapS = t.wrapT = THREE.RepeatWrapping;
        t.magFilter = THREE.LinearFilter;
        t.minFilter = THREE.LinearMipmapLinearFilter;
        t.generateMipmaps = true;
        t.needsUpdate = true;
        return t;
      })();
      // アスファルトの材質: 同じ絵を、向きと大きさを変えた2枚で場所ごとにまぜ(繰り返しを目立たなくする)、
      // 広い範囲の色むら・つやのむら(古い舗装のあせ、すり減り、しみ)を、場所(世界の x,z)から決める
      const asphMat = new THREE.MeshStandardMaterial({ map: asph, normalMap: asphN, normalScale: new THREE.Vector2(0.9, 0.9), roughnessMap: asphR, roughness: 0.95, metalness: 0, envMapIntensity: 0.55 });
      asphMat.onBeforeCompile = (sh) => {
        sh.uniforms.uClip = clipU.uClip;
        sh.uniforms.uMacro = { value: macro };
        sh.fragmentShader = "uniform float uClip;\nuniform sampler2D uMacro;\n" + sh.fragmentShader
          .replace("#include <clipping_planes_fragment>", "if (length(vViewPosition) > uClip) discard;\n#include <clipping_planes_fragment>")
          .replace("#include <map_fragment>", `
            vec2 rdW = vUv * 3.0; // 世界の x,z(m)
            vec3 rdA = texture2D(uMacro, rdW * 0.0137).rgb;
            vec3 rdB = texture2D(uMacro, rdW.yx * 0.071 + 0.37).rgb;
            vec4 rdT1 = texture2D(map, vUv);
            vec4 rdT2 = texture2D(map, vec2(vUv.x * 0.62 - vUv.y * 0.78, vUv.x * 0.78 + vUv.y * 0.62) * 0.77 + 0.19);
            vec4 sampledDiffuseColor = mix(rdT1, rdT2, smoothstep(0.42, 0.58, rdB.b));
            sampledDiffuseColor.rgb *= 0.72 + 0.4 * rdA.r + 0.22 * (rdB.r - 0.5);
            sampledDiffuseColor.rgb = mix(sampledDiffuseColor.rgb, sampledDiffuseColor.rgb * vec3(1.1, 1.05, 0.96) + 0.012, smoothstep(0.35, 0.8, rdA.g));
            // 黒っぽいしみ(油・水のあと)
            sampledDiffuseColor.rgb *= 1.0 - 0.3 * smoothstep(0.66, 0.8, rdB.g) * smoothstep(0.4, 0.6, rdA.b);
            diffuseColor *= sampledDiffuseColor;`)
          .replace("#include <roughnessmap_fragment>", "#include <roughnessmap_fragment>\n roughnessFactor = clamp(roughnessFactor * (0.8 + 0.34 * rdA.b - 0.1 * smoothstep(0.66, 0.8, rdB.g)), 0.25, 1.0);");
      };
      asphMat.customProgramCacheKey = () => "asph2";
      GT = { asph, asphN, macro };
      // 縁石: コンクリートのブロック(長さ0.6m)のつなぎ目と、よごれ
      const curbT = tex((c) => {
        c.fillStyle = "#a9a8a2";
        c.fillRect(0, 0, 256, 256);
        for (let i = 0; i < 5000; i++) {
          const v = 120 + Math.floor(hash(i * 3 + 9) * 90);
          c.fillStyle = `rgba(${v},${v},${v - 4},0.35)`;
          c.fillRect(hash(i * 5 + 1) * 256, hash(i * 7 + 2) * 256, 1.5, 1.5);
        }
        for (let i = 0; i < 14; i++) {
          const x = hash(i * 11 + 3) * 256, w = 6 + hash(i * 13) * 26, g = c.createLinearGradient(0, 0, 0, 256);
          g.addColorStop(0, "rgba(40,38,34,0)");
          g.addColorStop(1, "rgba(40,38,34,0.3)");
          c.fillStyle = g;
          c.fillRect(x, 0, w, 256);
        }
        c.fillStyle = "rgba(30,30,30,0.7)";
        for (const x of [0, 128]) c.fillRect(x, 0, 3, 256);
        c.fillStyle = "rgba(255,255,255,0.18)";
        c.fillRect(0, 0, 256, 10);
        c.fillStyle = "rgba(25,25,25,0.4)";
        c.fillRect(0, 236, 256, 20);
      });
      // 歩道: インターロッキングブロック(20×10cm、半分ずらし)。1枚の絵 = 1.2m 四方 = 6×12個。
      // ブロックごとに色と高さを少し変え、角の面取りと目地(すき間の砂)を描く。でこぼこは法線の絵にして、光で目地が見えるようにする
      const WS = 512, wh = new Float32Array(WS * WS), wcv = document.createElement("canvas");
      wcv.width = wcv.height = WS;
      {
        const c = wcv.getContext("2d"), im = c.createImageData(WS, WS), bw = WS / 6, bh = WS / 12;
        // 色の組(グレー系とベージュ系の2種類を、場所でまぜる)
        const tones = [[176, 172, 164], [160, 157, 150], [190, 184, 172], [146, 142, 136], [182, 170, 152], [168, 160, 146]];
        for (let y = 0; y < WS; y++)
          for (let x = 0; x < WS; x++) {
            const row = Math.floor(y / bh), xo = row % 2 ? bw / 2 : 0, col = Math.floor((x + xo) / bw) % 6;
            const id = row * 7 + col, fx = ((x + xo) % bw) / bw, fy = (y % bh) / bh;
            // ふちからの距離(ブロックの大きさに対する割合を cm に直す)
            const ex = Math.min(fx, 1 - fx) * 20, ey = Math.min(fy, 1 - fy) * 10, e = Math.min(ex, ey);
            const t = tones[Math.floor(hash(id * 13 + 5) * tones.length)], k = 0.92 + hash(id * 3 + 1) * 0.14;
            const n = hash(x * 31 + y * 17 + 3) * 22 - 11, sp = hash(x * 7 + y * 29) < 0.012 ? -30 : 0;
            let r = t[0] * k + n + sp, g = t[1] * k + n + sp, b = t[2] * k + n + sp;
            let h = 1 + (hash(id * 5 + 2) - 0.5) * 0.25;
            if (e < 0.5) ((r = 92 + n * 0.5), (g = 88 + n * 0.5), (b = 80 + n * 0.5), (h = 0)); // 目地
            else if (e < 1.3) {
              const f = (e - 0.5) / 0.8; // 面取り
              h *= f;
              r *= 0.8 + f * 0.2;
              g *= 0.8 + f * 0.2;
              b *= 0.8 + f * 0.2;
            }
            const o = (y * WS + x) * 4;
            im.data[o] = Math.max(0, Math.min(255, r));
            im.data[o + 1] = Math.max(0, Math.min(255, g));
            im.data[o + 2] = Math.max(0, Math.min(255, b));
            im.data[o + 3] = 255;
            wh[y * WS + x] = h;
          }
        c.putImageData(im, 0, 0);
      }
      const walk = new THREE.CanvasTexture(wcv);
      walk.wrapS = walk.wrapT = THREE.RepeatWrapping;
      walk.encoding = THREE.sRGBEncoding;
      walk.anisotropy = 16;
      const wncv = document.createElement("canvas");
      wncv.width = wncv.height = WS;
      {
        const c = wncv.getContext("2d"), im = c.createImageData(WS, WS);
        const hA = (x, y) => wh[((y + WS) % WS) * WS + ((x + WS) % WS)];
        for (let y = 0; y < WS; y++)
          for (let x = 0; x < WS; x++) {
            const dx = (hA(x + 1, y) - hA(x - 1, y)) * 1.6, dy = (hA(x, y + 1) - hA(x, y - 1)) * 1.6, l = Math.hypot(dx, dy, 1), o = (y * WS + x) * 4;
            im.data[o] = 128 - (dx / l) * 127;
            im.data[o + 1] = 128 + (dy / l) * 127;
            im.data[o + 2] = 128 + (1 / l) * 127;
            im.data[o + 3] = 255;
          }
        c.putImageData(im, 0, 0);
      }
      const walkN = new THREE.CanvasTexture(wncv);
      walkN.wrapS = walkN.wrapT = THREE.RepeatWrapping;
      walkN.anisotropy = 8;
      // 歩道の材質: 広い範囲のよごれ・色あせ・雨のしみを、場所(世界の x,z)から決める(アスファルトと同じ雲もよう)
      const walkMat = new THREE.MeshStandardMaterial({ map: walk, normalMap: walkN, normalScale: new THREE.Vector2(0.8, 0.8), roughness: 0.86, metalness: 0, envMapIntensity: 0.45 });
      walkMat.onBeforeCompile = (sh) => {
        sh.uniforms.uClip = clipU.uClip;
        sh.uniforms.uMacro = { value: macro };
        sh.fragmentShader = "uniform float uClip;\nuniform sampler2D uMacro;\n" + sh.fragmentShader
          .replace("#include <clipping_planes_fragment>", "if (length(vViewPosition) > uClip) discard;\n#include <clipping_planes_fragment>")
          .replace("#include <map_fragment>", `
            vec2 wkW = vUv * 1.2; // 世界の x,z(m)
            vec3 wkA = texture2D(uMacro, wkW * 0.021 + 0.53).rgb;
            vec3 wkB = texture2D(uMacro, wkW.yx * 0.11 + 0.21).rgb;
            vec4 sampledDiffuseColor = texture2D(map, vUv);
            sampledDiffuseColor.rgb *= 0.78 + 0.34 * wkA.r + 0.16 * (wkB.g - 0.5);
            // ところどころ、ベージュがかった古いブロック・黒いしみ
            sampledDiffuseColor.rgb = mix(sampledDiffuseColor.rgb, sampledDiffuseColor.rgb * vec3(1.08, 1.0, 0.86), smoothstep(0.45, 0.75, wkA.g));
            sampledDiffuseColor.rgb *= 1.0 - 0.28 * smoothstep(0.68, 0.82, wkB.r) * smoothstep(0.4, 0.6, wkA.b);
            diffuseColor *= sampledDiffuseColor;`)
          .replace("#include <roughnessmap_fragment>", "#include <roughnessmap_fragment>\n roughnessFactor = clamp(roughnessFactor - 0.18 * smoothstep(0.68, 0.82, wkB.r), 0.4, 1.0);");
      };
      walkMat.customProgramCacheKey = () => "walk2";
      M = {
        asph: asphMat,
        walk: walkMat,
        curb: new THREE.MeshLambertMaterial({ map: curbT, polygonOffset: true, polygonOffsetFactor: -1, polygonOffsetUnits: -2 }),
        // 道の外側の土間コンクリート(1枚の絵 = 2.4m 四方。目地と、よごれ・こけ)。ほかの地面より奥に置き、重なったらほかを見せる
        front: new THREE.MeshLambertMaterial({
          polygonOffset: true,
          polygonOffsetFactor: 2,
          polygonOffsetUnits: 4,
          map: tex((c) => {
            c.fillStyle = "#8e8c86";
            c.fillRect(0, 0, 256, 256);
            for (let i = 0; i < 9000; i++) {
              const v = 105 + Math.floor(hash(i * 3 + 41) * 70);
              c.fillStyle = `rgba(${v},${v - 2},${v - 6},0.4)`;
              c.fillRect(hash(i * 5 + 43) * 256, hash(i * 7 + 47) * 256, 2, 2);
            }
            for (let i = 0; i < 18; i++) {
              const x = hash(i * 11 + 53) * 256, y = hash(i * 13 + 59) * 256, r = 14 + hash(i * 17) * 40, g = c.createRadialGradient(x, y, 0, x, y, r);
              g.addColorStop(0, i % 3 ? "rgba(52,50,44,0.3)" : "rgba(70,84,52,0.3)");
              g.addColorStop(1, "rgba(52,50,44,0)");
              c.fillStyle = g;
              c.fillRect(x - r, y - r, r * 2, r * 2);
            }
            c.fillStyle = "rgba(40,40,38,0.55)";
            c.fillRect(0, 0, 256, 2);
            c.fillRect(0, 0, 2, 256);
          }),
        }),
        // 島・植樹帯の上: 土と、すき間なく生えた低い下草(1枚の絵 = 2m 四方)
        isl: new THREE.MeshLambertMaterial({
          map: tex((c) => {
            c.fillStyle = "#4a3f31";
            c.fillRect(0, 0, 256, 256);
            for (let i = 0; i < 2600; i++) {
              const x = hash(i * 3 + 11) * 256, y = hash(i * 5 + 13) * 256, l = 40 + hash(i * 7 + 17) * 70, r = 2 + hash(i * 11 + 19) * 5;
              c.fillStyle = `rgb(${Math.floor(l * 0.55)},${Math.floor(l)},${Math.floor(l * 0.4)})`;
              c.beginPath();
              c.ellipse(x, y, r, r * 0.6, hash(i * 13) * 3.14, 0, 6.29);
              c.fill();
            }
          }),
        }),
        // 路面に貼る薄い絵(標示・ふた・補修跡)。路面とちらつかないよう、奥行きを少し手前に寄せる
        decal: new THREE.MeshStandardMaterial({ map: markAtlas(), transparent: true, depthWrite: false, polygonOffset: true, polygonOffsetFactor: -2, polygonOffsetUnits: -6, roughness: 0.72, metalness: 0, envMapIntensity: 0.5, vertexColors: true }),
        pole: new THREE.MeshLambertMaterial({ color: 0x9d9c97 }),
        dark: new THREE.MeshLambertMaterial({ color: 0x4a4c50 }),
        wire: new THREE.LineBasicMaterial({ color: 0x1c1c1e }),
        trunk: new THREE.MeshLambertMaterial({ color: 0x5a4632 }),
        leaf: new THREE.MeshLambertMaterial({ color: 0xffffff }),
        // 葉のかたまりの絵(すき間のある葉むら)。板に貼って、いろいろな向きに重ねる
        // 葉むらの絵(小枝と、先のとがった葉。葉には葉脈と明るいふち、奥の葉は暗く)。板に貼って、いろいろな向きに重ねる
        leafCard: (() => {
          const cv = document.createElement("canvas");
          cv.width = cv.height = 512;
          const c = cv.getContext("2d");
          // 小枝
          c.strokeStyle = "#4a3a28";
          c.lineCap = "round";
          for (let i = 0; i < 9; i++) {
            let x = 256, y = 256, a = (i / 9) * 6.28 + hash(i * 3) * 0.5;
            c.lineWidth = 5;
            c.beginPath();
            c.moveTo(x, y);
            for (let k = 0; k < 7; k++) ((a += (hash(i * 7 + k) - 0.5) * 0.7), (x += Math.cos(a) * 30), (y += Math.sin(a) * 30), c.lineTo(x, y));
            c.stroke();
          }
          // 葉: 奥(暗い)→ 手前(明るい)の順に重ねる
          for (let i = 0; i < 900; i++) {
            const layer = i / 900, a = hash(i * 3) * 6.28, r = Math.sqrt(hash(i * 5 + 1)) * 226, x = 256 + Math.cos(a) * r, y = 256 + Math.sin(a) * r * 0.94;
            const l = (70 + layer * 110 + hash(i * 7) * 50) * (0.7 + (1 - y / 512) * 0.45), L2 = 11 + hash(i * 13) * 10, W2 = 4.5 + hash(i * 17) * 4;
            c.save();
            c.translate(x, y);
            c.rotate(hash(i * 11) * 6.28);
            c.fillStyle = `rgb(${Math.floor(l * (0.78 + hash(i * 19) * 0.08))},${Math.floor(l)},${Math.floor(l * 0.6)})`;
            c.beginPath();
            c.moveTo(-L2, 0);
            c.quadraticCurveTo(0, -W2 * 1.5, L2, 0);
            c.quadraticCurveTo(0, W2 * 1.5, -L2, 0);
            c.fill();
            c.strokeStyle = `rgba(${Math.floor(l * 0.98)},${Math.min(255, Math.floor(l * 1.22))},${Math.floor(l * 0.74)},0.8)`;
            c.lineWidth = 0.8;
            c.beginPath();
            c.moveTo(-L2, 0);
            c.lineTo(L2, 0);
            c.stroke();
            c.restore();
          }
          const t = new THREE.CanvasTexture(cv);
          t.encoding = THREE.sRGBEncoding;
          t.anisotropy = 8;
          const lm = new THREE.MeshLambertMaterial({ map: t, alphaTest: 0.5, side: THREE.DoubleSide, color: 0xffffff });
          // 風でゆれる(葉むらごとに、少しずつずれて)。Googleの3Dと組み合わせるときは、遠くを描かない
          lm.onBeforeCompile = (sh) => {
            sh.uniforms.uT = popU.uPopT;
            sh.uniforms.uClip = clipU.uClip;
            sh.vertexShader = "uniform float uT;\n" + sh.vertexShader.replace("#include <begin_vertex>", `#include <begin_vertex>
              #ifdef USE_INSTANCING
                float wph = instanceMatrix[3][0] * 0.7 + instanceMatrix[3][2] * 0.9 + instanceMatrix[3][1] * 1.3;
                transformed.x += sin(uT * 1.7 + wph) * 0.05 + sin(uT * 3.9 + wph * 2.0 + position.y * 2.0) * 0.02;
                transformed.y += sin(uT * 2.3 + wph * 1.3 + position.x * 2.0) * 0.03;
              #endif`);
            sh.fragmentShader = "uniform float uClip;\n" + sh.fragmentShader.replace("#include <clipping_planes_fragment>", "if (length(vViewPosition) > uClip) discard;\n#include <clipping_planes_fragment>");
          };
          lm.customProgramCacheKey = () => "leafwind";
          return lm;
        })(),
        // 幹: 樹皮のたてのすじ
        bark: (() => {
          const cv = document.createElement("canvas");
          cv.width = 64;
          cv.height = 128;
          const c = cv.getContext("2d");
          c.fillStyle = "#6a5642";
          c.fillRect(0, 0, 64, 128);
          for (let i = 0; i < 90; i++) {
            const v = 50 + Math.floor(hash(i * 3) * 70);
            c.fillStyle = `rgba(${v + 20},${v + 5},${v - 10},0.55)`;
            c.fillRect(hash(i * 5) * 64, hash(i * 7) * 128, 1 + hash(i * 11) * 2.5, 8 + hash(i * 13) * 34);
          }
          const t = new THREE.CanvasTexture(cv);
          t.encoding = THREE.sRGBEncoding;
          t.wrapS = t.wrapT = THREE.RepeatWrapping;
          return new THREE.MeshLambertMaterial({ map: t });
        })(),
        soil: new THREE.MeshLambertMaterial({ color: 0x4a3c2c }),
        grate: new THREE.MeshLambertMaterial({ color: 0x8c8a84 }),
        rail: new THREE.MeshLambertMaterial({ color: 0xf4f4f0, side: THREE.DoubleSide }),
        stripe: new THREE.MeshBasicMaterial({ color: 0x35d6ff, transparent: true, opacity: 0.42, depthWrite: false, side: THREE.DoubleSide, forceSinglePass: true }),
      };
      // ガードパイプは細いので、写真の街の写真は貼らない(写真では後ろの景色が写っていて、宙に浮いた帯に見える)
      M.rail.userData.noPv = true;
      // 色だけの材質は、見た目の色で書いてあるので、描く色に直す(前は電柱も幹も土も白っぽかった)
      for (const k of ["pole", "dark", "trunk", "soil", "grate", "rail"]) M[k].color.convertSRGBToLinear();
      for (const k in M) clipMat(M[k]);
      return M;
    }
    // ---- 路面の標示・ふた・補修跡の絵(1枚にまとめる) ----
    // 白線・停止線・横断歩道・「止まれ」・矢印・速度の数字・自転車ナビマーク・マンホール・側溝のふた・補修跡・ひびを、
    // かすれやよごれをつけて描く。路面に薄い板として貼る(厚みはない)。CELLS[名前] = [u0, 上のv, u1, 下のv]
    let CELLS = null;
    function markAtlas() {
      const THREE = T(), S = 2048, PAD = 6;
      const cv = document.createElement("canvas");
      cv.width = cv.height = S;
      const c0 = cv.getContext("2d");
      CELLS = {};
      const fills = [];
      let px = PAD, py = PAD, rowH = 0;
      const add = (name, w, h, bleed, draw) => {
        if (px + w + PAD > S) (px = PAD), (py += rowH + PAD * 2), (rowH = 0);
        const t = document.createElement("canvas");
        t.width = w;
        t.height = h;
        draw(t.getContext("2d"), w, h);
        c0.drawImage(t, px, py);
        CELLS[name] = [(px + 0.5) / S, (py + 0.5) / S, (px + w - 0.5) / S, (py + h - 0.5) / S];
        fills.push([px - PAD, py - PAD, w + PAD * 2, h + PAD * 2, bleed]);
        px += w + PAD * 2;
        rowH = Math.max(rowH, h);
      };
      const rnd = (seed) => {
        let s = seed * 7919;
        return () => hash((s += 104729));
      };
      const WHITE = [236, 234, 227], YEL = [232, 164, 30], BLUE = [44, 108, 206], IRON = [58, 56, 54], DARK = [30, 31, 33], CONC = [160, 158, 151];
      const css = (k, a = 1) => `rgba(${k[0]},${k[1]},${k[2]},${a})`;
      // 塗料のかすれ・はがれ・ひび・よごれ(すでに描いた形の中だけに効く)。amt: 0=新しい 〜 1=かなり古い
      const wear = (c, w, h, seed, amt) => {
        const r = rnd(seed), big = Math.max(w, h);
        c.globalCompositeOperation = "destination-out";
        for (let i = 0, n = w * h * 0.02 * amt; i < n; i++) {
          c.fillStyle = `rgba(0,0,0,${0.3 + r() * 0.7})`;
          const s = r() < 0.12 ? 3 : r() < 0.5 ? 2 : 1;
          c.fillRect(r() * w, r() * h, s, s * (1 + r() * 2));
        }
        for (let i = 0; i < 2 + 4 * amt; i++) {
          const x = r() * w, y = r() * h, rad = (0.1 + r() * 0.3) * big, g = c.createRadialGradient(x, y, 0, x, y, rad);
          g.addColorStop(0, `rgba(0,0,0,${0.15 + 0.5 * amt * r()})`);
          g.addColorStop(1, "rgba(0,0,0,0)");
          c.fillStyle = g;
          c.fillRect(x - rad, y - rad, rad * 2, rad * 2);
        }
        c.strokeStyle = "rgba(0,0,0,0.9)";
        for (let i = 0; i < 2 + amt * 5; i++) {
          let x = r() * w, y = r() * h, a = r() * 6.28;
          c.lineWidth = 0.8 + r() * 1.4;
          c.beginPath();
          c.moveTo(x, y);
          for (let k = 0; k < 14; k++) ((a += (r() - 0.5) * 1.2), (x += Math.cos(a) * (4 + r() * 8)), (y += Math.sin(a) * (4 + r() * 8)), c.lineTo(x, y));
          c.stroke();
        }
        c.globalCompositeOperation = "source-atop";
        c.fillStyle = `rgba(92,88,80,${0.1 + 0.1 * amt})`;
        c.fillRect(0, 0, w, h);
        for (let i = 0; i < 7; i++) {
          const x = r() * w, y = r() * h, rad = (0.08 + r() * 0.25) * big, g = c.createRadialGradient(x, y, 0, x, y, rad);
          g.addColorStop(0, `rgba(56,52,46,${0.12 + 0.2 * r()})`);
          g.addColorStop(1, "rgba(56,52,46,0)");
          c.fillStyle = g;
          c.fillRect(x - rad, y - rad, rad * 2, rad * 2);
        }
        c.globalCompositeOperation = "source-over";
      };
      // 砂目(コンクリート・鉄・補修したアスファルトのざらつき)
      const speck = (c, w, h, seed, n, lo, hi, a) => {
        const r = rnd(seed);
        for (let i = 0; i < n; i++) {
          const v = lo + Math.floor(r() * (hi - lo));
          c.fillStyle = `rgba(${v},${v},${v},${a})`;
          c.fillRect(r() * w, r() * h, 1 + r() * 1.5, 1 + r() * 1.5);
        }
      };
      const paint = (name, w, h, col, seed, amt, shape) =>
        add(name, w, h, col, (c) => {
          c.fillStyle = css(col, 0.96);
          c.strokeStyle = css(col, 0.96);
          shape(c, w, h);
          wear(c, w, h, seed, amt);
        });
      // 背の高い絵を先に1段にならべる
      paint("zebra0", 96, 768, WHITE, 5, 0.5, (c, w, h) => c.fillRect(0, 0, w, h));
      paint("zebra1", 96, 768, WHITE, 6, 1, (c, w, h) => c.fillRect(0, 0, w, h));
      // 「止まれ」(進む向きに 止→ま→れ の順にならぶ。たてに引きのばした字)
      paint("tomare", 200, 868, WHITE, 7, 0.6, (c, w) => {
        c.font = "900 175px 'Hiragino Kaku Gothic ProN','Hiragino Sans','Noto Sans JP','Noto Sans CJK JP','Yu Gothic',sans-serif";
        c.textAlign = "center";
        c.textBaseline = "middle";
        ["れ", "ま", "止"].forEach((ch, i) => {
          c.save();
          c.translate(w / 2, 132 + i * 302);
          c.scale(1.08, 1.5);
          c.fillText(ch, 0, 7, 178);
          c.restore();
        });
      });
      // 進行方向の矢印: 直進 / 直進と左折
      const arrow = (c, x) => {
        c.beginPath();
        c.moveTo(x, 0), c.lineTo(x + 70, 300), c.lineTo(x + 17, 300), c.lineTo(x + 17, 800), c.lineTo(x - 17, 800), c.lineTo(x - 17, 300), c.lineTo(x - 70, 300);
        c.fill();
      };
      paint("arrowS", 144, 800, WHITE, 8, 0.55, (c) => arrow(c, 72));
      paint("arrowSL", 240, 800, WHITE, 9, 0.6, (c) => {
        arrow(c, 180);
        c.lineWidth = 34;
        c.beginPath();
        c.moveTo(180, 640), c.lineTo(96, 420);
        c.stroke();
        c.beginPath();
        c.moveTo(6, 410), c.lineTo(112, 318), c.lineTo(112, 500);
        c.fill();
      });
      // 制限速度の数字(黄色。たてに引きのばした字)
      for (const n of ["30", "40", "50"])
        paint("n" + n, 280, 800, YEL, 10 + Number(n), 0.55, (c, w, h) => {
          c.font = "900 250px 'Helvetica Neue',Arial,sans-serif";
          c.textAlign = "center";
          c.textBaseline = "middle";
          c.translate(w / 2, h / 2);
          c.scale(1, 3.3);
          c.fillText(n, 0, 8, 262);
          c.setTransform(1, 0, 0, 1, 0, 0);
        });
      // 自転車ナビマーク(白い自転車の絵と、進む向きの矢印)
      paint("bike", 180, 640, WHITE, 20, 0.5, (c) => {
        c.beginPath();
        c.moveTo(90, 0), c.lineTo(176, 150), c.lineTo(176, 215), c.lineTo(90, 70), c.lineTo(4, 215), c.lineTo(4, 150);
        c.fill();
        c.translate(0, 250);
        c.scale(1, 1.7);
        c.lineWidth = 11;
        c.lineJoin = c.lineCap = "round";
        for (const x of [45, 135]) (c.beginPath(), c.arc(x, 150, 36, 0, 7), c.stroke());
        c.beginPath();
        c.moveTo(45, 150), c.lineTo(72, 92), c.lineTo(122, 92), c.lineTo(135, 150);
        c.moveTo(72, 92), c.lineTo(92, 150), c.lineTo(45, 150);
        c.moveTo(92, 150), c.lineTo(122, 92), c.lineTo(116, 68), c.lineTo(134, 62);
        c.moveTo(60, 76), c.lineTo(84, 76);
        c.moveTo(72, 92), c.lineTo(72, 76);
        c.stroke();
        c.setTransform(1, 0, 0, 1, 0, 0);
      });
      // 白線(2種類)・黄色の線・停止線・横断歩道の白い帯(2種類)
      paint("line0", 768, 32, WHITE, 1, 0.45, (c, w, h) => c.fillRect(0, 0, w, h));
      paint("line1", 768, 32, WHITE, 2, 0.9, (c, w, h) => c.fillRect(0, 0, w, h));
      paint("lineY", 768, 32, YEL, 3, 0.6, (c, w, h) => c.fillRect(0, 0, w, h));
      paint("stopln", 768, 96, WHITE, 4, 0.55, (c, w, h) => c.fillRect(0, 0, w, h));
      // 側溝のふた(コンクリートのふたが4枚ならぶ。両はしに手をかける切り欠き)
      add("lids", 768, 116, CONC, (c, w, h) => {
        c.fillStyle = "#8f8d86";
        c.fillRect(0, 0, w, h);
        speck(c, w, h, 31, 9000, 90, 180, 0.4);
        const r = rnd(32);
        for (let i = 0; i < 4; i++) {
          const x = i * 192;
          c.fillStyle = `rgba(${r() < 0.5 ? "0,0,0" : "255,255,255"},${0.03 + r() * 0.07})`;
          c.fillRect(x, 0, 192, h);
          c.fillStyle = "rgba(20,20,20,0.85)";
          c.fillRect(x - 1.5, 0, 3, h);
          for (const y of [8, h - 8]) (c.beginPath(), c.ellipse(x + 96, y, 16, 6, 0, 0, 7), c.fill());
        }
        c.fillStyle = "rgba(20,20,20,0.7)";
        c.fillRect(0, 0, w, 3);
        c.fillRect(0, h - 3, w, 3);
        for (let i = 0; i < 8; i++) {
          const x = r() * w, y = r() * h, rad = 20 + r() * 60, g = c.createRadialGradient(x, y, 0, x, y, rad);
          g.addColorStop(0, `rgba(50,52,40,${0.12 + r() * 0.2})`);
          g.addColorStop(1, "rgba(50,52,40,0)");
          c.fillStyle = g;
          c.fillRect(x - rad, y - rad, rad * 2, rad * 2);
        }
      });
      // 街渠(縁石の足もとのコンクリートの帯)。上が縁石側: 縁石ぎわに土やよごれがたまる
      add("apron", 768, 160, CONC, (c, w, h) => {
        c.fillStyle = "#96948d";
        c.fillRect(0, 0, w, h);
        speck(c, w, h, 41, 12000, 95, 190, 0.4);
        const g = c.createLinearGradient(0, 0, 0, h);
        g.addColorStop(0, "rgba(48,44,36,0.55)");
        g.addColorStop(0.3, "rgba(48,44,36,0.12)");
        g.addColorStop(1, "rgba(48,44,36,0)");
        c.fillStyle = g;
        c.fillRect(0, 0, w, h);
        const r = rnd(42);
        for (let i = 0; i < 10; i++) {
          const x = r() * w, rad = 14 + r() * 50, gg = c.createRadialGradient(x, 6, 0, x, 6, rad);
          gg.addColorStop(0, `rgba(40,42,30,${0.2 + r() * 0.3})`);
          gg.addColorStop(1, "rgba(40,42,30,0)");
          c.fillStyle = gg;
          c.fillRect(x - rad, 0, rad * 2, rad + 6);
        }
        c.fillStyle = "rgba(22,22,22,0.75)";
        c.fillRect(0, h - 3, w, 3);
        c.fillRect(-1, 0, 3, h);
        c.fillRect(383, 0, 2, h);
      });
      // 四角い小さなふた(しま鋼板)と、水道の小さな丸いふた
      add("hh", 160, 160, IRON, (c, w) => {
        c.fillStyle = "rgba(22,22,23,0.9)";
        c.fillRect(0, 0, w, w);
        c.fillStyle = "#77736c";
        c.fillRect(4, 4, w - 8, w - 8);
        c.fillStyle = "#4b4a4a";
        c.fillRect(11, 11, w - 22, w - 22);
        c.fillStyle = "rgba(20,20,21,0.7)";
        for (let y = 18; y < w - 20; y += 12) for (let x = 18; x < w - 20; x += 12) (c.save(), c.translate(x + 4, y + 4), c.rotate(((x + y) / 12) & 1 ? 0.785 : -0.785), c.fillRect(-4.5, -1.3, 9, 2.6), c.restore());
        speck(c, w, w, 71, 1800, 90, 220, 0.2);
      });
      add("valve", 96, 96, IRON, (c, w) => {
        c.fillStyle = "rgba(22,22,23,0.9)";
        c.beginPath(), c.arc(48, 48, 47, 0, 7), c.fill();
        c.fillStyle = "#7a7062";
        c.beginPath(), c.arc(48, 48, 43, 0, 7), c.fill();
        c.fillStyle = "#3f4a5c";
        c.beginPath(), c.arc(48, 48, 35, 0, 7), c.fill();
        c.strokeStyle = "rgba(15,15,16,0.8)";
        c.lineWidth = 4;
        c.beginPath(), c.arc(48, 48, 20, 0, 7), c.moveTo(20, 48), c.lineTo(76, 48), c.stroke();
        c.globalCompositeOperation = "source-atop";
        speck(c, w, w, 72, 700, 60, 210, 0.25);
        c.globalCompositeOperation = "source-over";
      });
      // 掘り返して埋めた跡(細長い帯)。長い辺にシールの黒い線
      add("trench", 768, 160, DARK, (c, w, h) => {
        c.fillStyle = "rgba(34,35,38,0.62)";
        c.fillRect(0, 0, w, h);
        speck(c, w, h, 51, 14000, 20, 110, 0.35);
        const r = rnd(52);
        c.strokeStyle = "rgba(8,8,9,0.85)";
        for (const y0 of [3, h - 3]) {
          c.lineWidth = 3.5;
          c.beginPath();
          c.moveTo(0, y0);
          for (let x = 0; x <= w; x += 24) c.lineTo(x, y0 + (r() - 0.5) * 3);
          c.stroke();
        }
      });
      // 自転車ナビライン(青い矢羽根・2種類)
      for (const k of [0, 1])
        paint("chev" + k, 150, 300, BLUE, 22 + k, 0.45 + k * 0.45, (c) => {
          c.beginPath();
          c.moveTo(75, 0), c.lineTo(150, 170), c.lineTo(150, 300), c.lineTo(75, 130), c.lineTo(0, 300), c.lineTo(0, 170);
          c.fill();
        });
      // マンホールのふた(3種類: 同心円 / 格子 / 放射。実在の柄ではない)
      for (const k of [0, 1, 2])
        add("mh" + k, 224, 224, IRON, (c, w) => {
          const R = w / 2, r = rnd(60 + k);
          c.translate(R, R);
          c.fillStyle = "rgba(24,24,25,0.9)";
          c.beginPath(), c.arc(0, 0, R - 1, 0, 7), c.fill();
          c.fillStyle = "#6e6a64";
          c.beginPath(), c.arc(0, 0, R - 5, 0, 7), c.fill();
          c.fillStyle = "#1b1b1c";
          c.beginPath(), c.arc(0, 0, R - 15, 0, 7), c.fill();
          const g = c.createRadialGradient(-20, -24, 6, 0, 0, R);
          g.addColorStop(0, ["#6a655f", "#5d5c5e", "#6b5f55"][k]);
          g.addColorStop(1, ["#45423f", "#3c3c3f", "#473e37"][k]);
          c.fillStyle = g;
          c.beginPath(), c.arc(0, 0, R - 18, 0, 7), c.fill();
          c.strokeStyle = "rgba(18,18,19,0.85)";
          c.fillStyle = "rgba(18,18,19,0.85)";
          c.lineWidth = 5;
          if (k === 0) {
            for (const q of [78, 58, 38]) (c.beginPath(), c.arc(0, 0, q, 0, 7), c.stroke());
            for (let i = 0; i < 24; i++) (c.rotate(6.2832 / 24), c.fillRect(-2.5, 62, 5, 14), i % 2 || c.fillRect(-2.5, 42, 5, 13));
            c.beginPath(), c.arc(0, 0, 16, 0, 7), c.fill();
          } else if (k === 1) {
            c.save();
            c.beginPath(), c.arc(0, 0, R - 24, 0, 7), c.clip();
            for (let y = -96; y < 96; y += 19) for (let x = -96; x < 96; x += 19) c.fillRect(x + ((y / 19) & 1 ? 9 : 0), y, 11, 11);
            c.restore();
          } else {
            for (let i = 0; i < 16; i++) (c.rotate(6.2832 / 16), c.beginPath(), c.ellipse(0, 54, 9, 26, 0, 0, 7), c.stroke());
            c.beginPath(), c.arc(0, 0, 22, 0, 7), c.stroke();
          }
          // かぎ穴と、すり減って光った所・さび
          for (const a of [0.4, 3.54]) (c.beginPath(), c.arc(Math.cos(a) * 80, Math.sin(a) * 80, 5, 0, 7), c.fill());
          c.setTransform(1, 0, 0, 1, 0, 0);
          c.globalCompositeOperation = "source-atop";
          for (let i = 0; i < 2600; i++) {
            const v = r() < 0.6 ? 150 + r() * 70 : 30;
            c.fillStyle = `rgba(${v},${v * 0.97},${v * 0.92},${0.1 + r() * 0.25})`;
            c.fillRect(r() * w, r() * w, 1 + r() * 2, 1 + r() * 2);
          }
          for (let i = 0; i < 5; i++) {
            const x = r() * w, y = r() * w, rad = 20 + r() * 50, gg = c.createRadialGradient(x, y, 0, x, y, rad);
            gg.addColorStop(0, `rgba(120,70,36,${0.1 + r() * 0.16})`);
            gg.addColorStop(1, "rgba(120,70,36,0)");
            c.fillStyle = gg;
            c.fillRect(x - rad, y - rad, rad * 2, rad * 2);
          }
          c.globalCompositeOperation = "source-over";
        });
      // グレーチング(鉄の格子のふた)
      add("grate", 256, 192, IRON, (c, w, h) => {
        c.fillStyle = "#0d0d0e";
        c.fillRect(0, 0, w, h);
        c.fillStyle = "#74777a";
        for (let x = 10; x < w - 8; x += 13) c.fillRect(x, 8, 4.5, h - 16);
        c.fillStyle = "#8b8e90";
        for (let y = 36; y < h - 20; y += 40) c.fillRect(8, y, w - 16, 3);
        c.strokeStyle = "#8a8c8c";
        c.lineWidth = 9;
        c.strokeRect(4.5, 4.5, w - 9, h - 9);
        c.strokeStyle = "rgba(15,15,15,0.8)";
        c.lineWidth = 2;
        c.strokeRect(1, 1, w - 2, h - 2);
        const r = rnd(73);
        for (let i = 0; i < 1500; i++) {
          c.fillStyle = `rgba(${r() < 0.5 ? "110,66,34" : "30,30,30"},${0.1 + r() * 0.25})`;
          c.fillRect(r() * w, r() * h, 1 + r() * 2, 1 + r() * 3);
        }
      });
      // 補修跡(四角。新しくて黒い / 古くて白っぽい)
      for (const k of [0, 1])
        add("patch" + k, 320, 240, k ? [118, 116, 110] : DARK, (c, w, h) => {
          const r = rnd(80 + k);
          c.fillStyle = k ? "rgba(132,130,124,0.4)" : "rgba(30,31,34,0.66)";
          c.fillRect(3, 3, w - 6, h - 6);
          speck(c, w, h, 81 + k, 9000, k ? 70 : 18, k ? 190 : 105, 0.33);
          c.strokeStyle = k ? "rgba(20,20,21,0.55)" : "rgba(8,8,9,0.9)";
          c.lineWidth = k ? 2.5 : 4;
          c.beginPath();
          const pts = [[3, 3], [w - 3, 3], [w - 3, h - 3], [3, h - 3], [3, 3]];
          c.moveTo(3, 3);
          for (let i = 0; i < 4; i++) for (let t = 1; t <= 10; t++) c.lineTo(pts[i][0] + ((pts[i + 1][0] - pts[i][0]) * t) / 10 + (r() - 0.5) * 2.5, pts[i][1] + ((pts[i + 1][1] - pts[i][1]) * t) / 10 + (r() - 0.5) * 2.5);
          c.stroke();
        });
      // ひび(1本のひび / 亀の甲のひび / ひびをふさいだ黒いシール)
      for (const k of [0, 1, 2])
        add("crack" + k, 448, 224, [14, 14, 15], (c, w, h) => {
          const r = rnd(90 + k);
          c.lineCap = c.lineJoin = "round";
          const walk = (x, y, a, n, lw, al, wob) => {
            c.strokeStyle = `rgba(12,12,13,${al})`;
            c.lineWidth = lw;
            c.beginPath();
            c.moveTo(x, y);
            for (let i = 0; i < n; i++) {
              a += (r() - 0.5) * wob;
              (x += Math.cos(a) * 9), (y += Math.sin(a) * 9);
              if (x < 6 || x > w - 6 || y < 6 || y > h - 6) break;
              c.lineTo(x, y);
              if (k < 2 && lw > 1.2 && r() < 0.07) (c.stroke(), walk(x, y, a + (r() < 0.5 ? 1 : -1) * (0.6 + r() * 0.6), 12, lw * 0.6, al * 0.85, wob), (c.strokeStyle = `rgba(12,12,13,${al})`), (c.lineWidth = lw), c.beginPath(), c.moveTo(x, y));
            }
            c.stroke();
          };
          if (k === 0) (walk(10, 110 + r() * 40, 0, 56, 2.2, 0.8, 0.7), walk(140, 30, 0.9, 30, 1.4, 0.6, 0.9));
          else if (k === 1) {
            for (let i = 0; i < 26; i++) walk(60 + r() * (w - 120), 40 + r() * (h - 80), r() * 6.28, 7 + r() * 8, 1.1 + r() * 1.1, 0.5 + r() * 0.3, 1.3);
          } else (walk(8, 90 + r() * 70, 0.05, 56, 6.5, 0.92, 0.5), walk(200, 20, 1.2, 22, 5.5, 0.9, 0.5));
        });
      if (py + rowH > S) console.warn("路面の絵が1枚に入りきっていません");
      // 透明な所の色を、まわりの絵の色にしておく(遠くで縮めたとき、ふちが黒ずまないように)
      const im = c0.getImageData(0, 0, S, S), d = im.data;
      for (const [fx, fy, fw, fh, col] of fills)
        for (let y = Math.max(0, fy); y < Math.min(S, fy + fh); y++)
          for (let x = Math.max(0, fx), o = (y * S + x) * 4; x < Math.min(S, fx + fw); x++, o += 4) if (d[o + 3] === 0) (d[o] = col[0]), (d[o + 1] = col[1]), (d[o + 2] = col[2]);
      const tex = new THREE.DataTexture(new Uint8Array(d.buffer), S, S, THREE.RGBAFormat);
      tex.encoding = THREE.sRGBEncoding;
      tex.magFilter = THREE.LinearFilter;
      tex.minFilter = THREE.LinearMipmapLinearFilter;
      tex.generateMipmaps = true;
      tex.anisotropy = 16;
      tex.needsUpdate = true;
      return tex;
    }
    // ---- 路面の高さ: 路面の三角形を4mのマスに分けて覚えておき、標示をのせる点の高さを「面」から求める ----
    // (地面の高さをじかに使うと、大きな三角形の途中で標示が路面より浮いたり埋まったりする)
    const SC = 4, surf = new Map(); // "x:z" → { a: [頂点の配列…], o: [三角形の先頭…] }
    function* surfAdd(arr) {
      const keys = new Set();
      for (let o = 0; o < arr.length; o += 1800, yield) surfPart(arr, o, Math.min(arr.length, o + 1800), keys); // 200枚ずつ
      return keys;
    }
    function surfPart(arr, o0, o1, keys) {
      for (let o = o0; o + 8 < o1; o += 9) {
        const x0 = Math.floor(Math.min(arr[o], arr[o + 3], arr[o + 6]) / SC), x1 = Math.floor(Math.max(arr[o], arr[o + 3], arr[o + 6]) / SC);
        const z0 = Math.floor(Math.min(arr[o + 2], arr[o + 5], arr[o + 8]) / SC), z1 = Math.floor(Math.max(arr[o + 2], arr[o + 5], arr[o + 8]) / SC);
        for (let x = x0; x <= x1; x++)
          for (let z = z0; z <= z1; z++) {
            const k = gk(x, z);
            let c = surf.get(k);
            if (!c) surf.set(k, (c = { a: [], o: [] }));
            c.a.push(arr), c.o.push(o), keys.add(k);
          }
      }
      scx = NaN;
    }
    function surfDrop(arr, keys) {
      for (const k of keys) {
        const c = surf.get(k);
        if (!c) continue;
        const a = [], o = [];
        for (let i = 0; i < c.a.length; i++) if (c.a[i] !== arr) (a.push(c.a[i]), o.push(c.o[i]));
        if (a.length) (c.a = a), (c.o = o);
        else surf.delete(k);
      }
      scx = NaN;
    }
    let scx = NaN, scz = NaN, scc = null; // 前に調べたマス
    function surfY(x, z) {
      const cx = Math.floor(x / SC), cz = Math.floor(z / SC);
      if (cx !== scx || cz !== scz) (scx = cx), (scz = cz), (scc = surf.get(gk(cx, cz)));
      const c = scc;
      let best = -1e9;
      if (c)
        for (let i = 0; i < c.o.length; i++) {
          const a = c.a[i], o = c.o[i], ax = a[o], az = a[o + 2], bx = a[o + 3], bz = a[o + 5], cx = a[o + 6], cz = a[o + 8];
          const d = (bz - cz) * (ax - cx) + (cx - bx) * (az - cz);
          if (Math.abs(d) < 1e-9) continue;
          const u = ((bz - cz) * (x - cx) + (cx - bx) * (z - cz)) / d, v = ((cz - az) * (x - cx) + (ax - cx) * (z - cz)) / d, w = 1 - u - v;
          if (u < -1e-3 || v < -1e-3 || w < -1e-3) continue;
          const y = u * a[o + 1] + v * a[o + 4] + w * a[o + 7];
          if (y > best) best = y;
        }
      return best > -1e8 ? best : H(x, z) + 0.062;
    }
    // ---- 薄い絵をためて、1つのメッシュにする(区画ごと・ルートの区間ごとに1つ) ----
    function batch() {
      const THREE = T(), decalMat = mats().decal; // (絵と CELLS は mats() が1回だけ作る)
      let pos = new Float32Array(9000), uv = new Float32Array(6000), col = new Float32Array(9000), nv0 = 0; // nv0: 点の数
      let P = new Float64Array(5 * 64);
      const room = (k) => {
        if ((nv0 + k) * 3 <= pos.length) return;
        const m = Math.max(nv0 + k, nv0 * 2), g = (a, s) => {
          const b = new Float32Array(m * s);
          b.set(a.subarray(0, nv0 * s));
          return b;
        };
        (pos = g(pos, 3)), (uv = g(uv, 2)), (col = g(col, 3));
      };
      const put = (k, sh) => {
        const o = nv0 * 3, q = nv0 * 2, i = k * 5;
        (pos[o] = P[i]), (pos[o + 1] = P[i + 1]), (pos[o + 2] = P[i + 2]);
        (uv[q] = P[i + 3]), (uv[q + 1] = P[i + 4]);
        col[o] = col[o + 1] = col[o + 2] = sh;
        nv0++;
      };
      // 四角い絵: 中心(cx,cz)、絵の上の向き(fx,fz)、幅 w(横)・長さ l(たて)。1.4m以下のマスに割って路面にそわせる
      const quad = (name, cx, cz, fx, fz, w, l, sh = 1, ua = 0, ub = 1) => {
        const cl = CELLS[name];
        if (!cl) return;
        const rx = -fz, rz = fx, nu = Math.max(1, Math.ceil(w / 1.4)), nv = Math.max(1, Math.ceil(l / 1.4));
        const U0 = cl[0] + (cl[2] - cl[0]) * ua, U1 = cl[0] + (cl[2] - cl[0]) * ub;
        if (P.length < 5 * (nu + 1) * (nv + 1)) P = new Float64Array(5 * (nu + 1) * (nv + 1) * 2);
        for (let j = 0, o = 0; j <= nv; j++)
          for (let i = 0; i <= nu; i++, o += 5) {
            const a = i / nu - 0.5, b = j / nv - 0.5, x = cx + rx * a * w + fx * b * l, z = cz + rz * a * w + fz * b * l;
            (P[o] = x), (P[o + 1] = surfY(x, z) + 0.006), (P[o + 2] = z), (P[o + 3] = U0 + ((U1 - U0) * i) / nu), (P[o + 4] = cl[3] + ((cl[1] - cl[3]) * j) / nv);
          }
        room(nu * nv * 6);
        for (let j = 0; j < nv; j++)
          for (let i = 0; i < nu; i++) {
            const a = j * (nu + 1) + i, b = a + 1, d = a + nu + 1, c = d + 1;
            put(a, sh), put(b, sh), put(c, sh), put(a, sh), put(c, sh), put(d, sh);
          }
      };
      // 帯: a → b を幅 w で。絵の横の長さが per m にあたる。絵の上は、進む向きの左側。seed を渡すと、絵の使う場所を区切りごとに変える
      const band = (name, ax, az, bx, bz, w, per, sh = 1, seed = -1) => {
        const L = Math.hypot(bx - ax, bz - az);
        if (L < 0.05) return;
        const n = Math.ceil(L / Math.min(per, 2.4)), len = L / n, sp = Math.min(1, len / per), dx = (bx - ax) / L, dz = (bz - az) / L;
        for (let k = 0; k < n; k++) {
          const ua = seed < 0 ? 0 : hash(seed + k * 31 + Math.round(ax * 7 + az * 13)) * (1 - sp), t = (k + 0.5) * len;
          quad(name, ax + dx * t, az + dz * t, dz, -dx, len, w, sh, ua, ua + sp);
        }
      };
      const mesh = function* (order) {
        if (!nv0) return null;
        const geo = new THREE.BufferGeometry(), nor = new Float32Array(nv0 * 3);
        for (let i = 1; i < nor.length; i += 3) nor[i] = 1;
        geo.setAttribute("position", new THREE.BufferAttribute(pos.slice(0, nv0 * 3), 3));
        geo.setAttribute("normal", new THREE.BufferAttribute(nor, 3));
        yield;
        geo.setAttribute("uv", new THREE.BufferAttribute(uv.slice(0, nv0 * 2), 2));
        geo.setAttribute("color", new THREE.BufferAttribute(col.slice(0, nv0 * 3), 3));
        yield;
        geo.computeBoundingSphere();
        const m = new THREE.Mesh(geo, decalMat);
        m.receiveShadow = true;
        m.renderOrder = order;
        return m;
      };
      return { quad, band, mesh };
    }
    // 道ばたの物の材質と絵(1回だけ作る)
    let PM = null;
    function propMats() {
      if (PM) return PM;
      const THREE = T();
      const cvs = (w, h, draw) => {
        const cv = document.createElement("canvas");
        cv.width = w;
        cv.height = h;
        draw(cv.getContext("2d"), w, h);
        const t = new THREE.CanvasTexture(cv);
        t.encoding = THREE.sRGBEncoding;
        t.anisotropy = 4;
        return t;
      };
      // 標識の表は光を受ける板(夜は、ライトを返す分だけ少し明るい)。裏は、同じ形の灰色の板と、柱に留める金具
      // (前は1枚の板の両面に表の絵が出て、裏から見ると「30」や「止まれ」が左右逆に見えた)
      const sign = (draw) => {
        const map = cvs(128, 128, draw);
        const back = cvs(128, 128, (c, w, h) => {
          draw(c, w, h);
          c.globalCompositeOperation = "source-in";
          c.fillStyle = "#9da1a4";
          c.fillRect(0, 0, w, h);
          c.globalCompositeOperation = "source-atop";
          for (const y of [34, 82]) (c.fillStyle = "#7d8184"), c.fillRect(0, y, w, 9), (c.fillStyle = "#b9bdbf"), c.fillRect(0, y, w, 2.5);
        });
        // 影は表の板だけが、両面で落とす(葉の影と同じ描き方なので、走っている途中で新しいシェーダーを作らない)
        const O = { transparent: true, alphaTest: 0.5, shadowSide: THREE.DoubleSide };
        const m = new THREE.MeshLambertMaterial(Object.assign({ map, emissive: 0xffffff, emissiveMap: map, emissiveIntensity: 0.12 }, O));
        m.userData.back = new THREE.MeshLambertMaterial(Object.assign({ map: back }, O));
        return m;
      };
      PM = {
        // 自販機の正面
        vend: new THREE.MeshBasicMaterial({
          map: cvs(128, 256, (c, w, h) => {
            c.fillStyle = "#f3f3f0";
            c.fillRect(0, 0, w, h);
            const gr = c.createLinearGradient(0, 14, 0, 130);
            gr.addColorStop(0, "#eef4f7");
            gr.addColorStop(1, "#b9c6ce");
            c.fillStyle = gr;
            c.fillRect(8, 14, w - 16, 118);
            const col = ["#d83a3a", "#2f7dd0", "#e8b020", "#3aa860", "#f4f4f0", "#7a4ab0", "#e07030", "#20a0a8"];
            for (let r = 0; r < 3; r++) for (let q = 0; q < 8; q++) ((c.fillStyle = col[(q + r * 3) % 8]), c.fillRect(13 + q * 13, 22 + r * 37, 9, 26)), ((c.fillStyle = "rgba(255,255,255,0.75)"), c.fillRect(13 + q * 13, 50 + r * 37, 9, 4));
            c.fillStyle = "#2a2d31";
            c.fillRect(86, 142, 30, 44);
            c.fillStyle = "#9aa0a6";
            c.fillRect(92, 150, 18, 6);
            c.fillStyle = "#16181b";
            c.fillRect(12, 198, w - 24, 40);
            c.fillStyle = "#d0d4d8";
            c.fillRect(14, 142, 60, 44);
          }),
        }),
        // 自販機の箱の側面(白い絵に、機械ごとの色をかける): 板の合わせ目・下の空気の抜ける所・台・ふちの明るい線
        vendBody: new THREE.MeshLambertMaterial({
          map: cvs(128, 256, (c, w, h) => {
            c.fillStyle = "#fff";
            c.fillRect(0, 0, w, h);
            const gr = c.createLinearGradient(0, h * 0.72, 0, h);
            gr.addColorStop(0, "rgba(60,55,50,0)");
            gr.addColorStop(1, "rgba(60,55,50,0.28)");
            c.fillStyle = gr;
            c.fillRect(0, h * 0.7, w, h * 0.3);
            c.fillStyle = "rgba(0,0,0,0.42)";
            c.fillRect(w * 0.2, 0, 1.6, h * 0.95);
            c.fillRect(w * 0.8, 0, 1.6, h * 0.95);
            c.fillStyle = "rgba(255,255,255,0.5)";
            c.fillRect(w * 0.2 + 1.8, 0, 1, h * 0.95);
            for (let i = 0; i < 7; i++) (c.fillStyle = "rgba(0,0,0,0.5)"), c.fillRect(w * 0.32, h * 0.8 + i * 4.6, w * 0.36, 2);
            c.fillStyle = "#2c2d2f";
            c.fillRect(0, h * 0.955, w, h * 0.045);
          }),
        }),
        body: new THREE.MeshLambertMaterial({ color: 0xffffff }),
        metal: new THREE.MeshLambertMaterial({ color: 0xb4b8bc }),
        orange: new THREE.MeshLambertMaterial({ color: 0xe8791c }),
        mirror: new THREE.MeshStandardMaterial({ color: 0xdde6ee, metalness: 1, roughness: 0.04, envMapIntensity: 1.5 }),
        pot: new THREE.MeshLambertMaterial({ color: 0xffffff }),
        // 電柱の黄色と黒のしま
        tiger: new THREE.MeshLambertMaterial({
          map: cvs(64, 32, (c, w, h) => {
            c.fillStyle = "#f2c81e";
            c.fillRect(0, 0, w, h);
            c.fillStyle = "#1a1a1a";
            for (let x = -h; x < w; x += 16) {
              c.beginPath();
              c.moveTo(x, h);
              c.lineTo(x + h, 0);
              c.lineTo(x + h + 8, 0);
              c.lineTo(x + 8, h);
              c.fill();
            }
          }),
        }),
        // 標識: 止まれ・最高速度30・一方通行
        stop: sign((c) => {
          c.fillStyle = "#fff";
          c.beginPath();
          c.moveTo(4, 8);
          c.lineTo(124, 8);
          c.lineTo(64, 122);
          c.fill();
          c.fillStyle = "#d21f1f";
          c.beginPath();
          c.moveTo(14, 14);
          c.lineTo(114, 14);
          c.lineTo(64, 110);
          c.fill();
          c.fillStyle = "#fff";
          c.font = "900 27px sans-serif";
          c.textAlign = "center";
          c.fillText("止まれ", 64, 52);
        }),
        s30: sign((c) => {
          c.fillStyle = "#d21f1f";
          c.beginPath();
          c.arc(64, 64, 60, 0, 7);
          c.fill();
          c.fillStyle = "#fff";
          c.beginPath();
          c.arc(64, 64, 45, 0, 7);
          c.fill();
          c.fillStyle = "#1c3f94";
          c.font = "900 54px sans-serif";
          c.textAlign = "center";
          c.fillText("30", 64, 84);
        }),
        oneway: sign((c) => {
          c.fillStyle = "#1c57b4";
          c.fillRect(2, 38, 124, 52);
          c.fillStyle = "#fff";
          c.fillRect(22, 56, 54, 16);
          c.beginPath();
          c.moveTo(72, 44);
          c.lineTo(110, 64);
          c.lineTo(72, 84);
          c.fill();
        }),
      };
      for (const k of ["metal", "orange"]) PM[k].color.convertSRGBToLinear();
      for (const k in PM) clipMat(PM[k]), PM[k].userData.back && clipMat(PM[k].userData.back);
      return PM;
    }
    // 道ばたの物を置く。同じ形はまとめて描く(数が多くても重くならない)
    function streetProps(g, props, poles) {
      const THREE = T(), pm = propMats();
      const mt = new THREE.Matrix4(), ro = new THREE.Matrix4(), tr = new THREE.Matrix4(), c = new THREE.Color();
      // 向き: 自分の +z を、道の外向き(ox, oz)に合わせる
      const at = (p, lx, ly, lz, extraY = 0) => mt.makeTranslation(p.x, H(p.x, p.z) + 0.05, p.z).multiply(ro.makeRotationY(Math.atan2(p.ox, p.oz))).multiply(tr.makeTranslation(lx, ly, lz)).multiply(ro.makeRotationY(extraY));
      // colors: 見た目の色(sRGB)。描く色(リニア)に直して渡す。raw = 描く色で決めてある物(葉)
      const inst = (geo, mat, list, fn, colors, raw) => {
        if (!list.length) return null;
        const im = new THREE.InstancedMesh(geo, mat, list.length);
        list.forEach((p, i) => {
          im.setMatrixAt(i, fn(p, i));
          if (colors) c.set(colors(p, i)), raw || c.convertSRGBToLinear(), im.setColorAt(i, c);
        });
        im.castShadow = true;
        g.add(im);
        return im;
      };
      // 自販機(白・赤・青)
      const vend = props.filter((p) => p.kind === "vend");
      inst(new THREE.BoxGeometry(1.0, 1.83, 0.7), pm.vendBody, vend, (p) => at(p, 0, 0.915, 0.2), (p) => (p.r < 0.5 ? 0xe6e6e2 : p.r < 0.75 ? 0xb0242a : 0x24549c));
      inst(new THREE.PlaneGeometry(0.94, 1.76), pm.vend, vend, (p) => at(p, 0, 0.92, -0.155, Math.PI));
      // カーブミラー(オレンジの柱と、ふちつきの丸い鏡)
      const mir = props.filter((p) => p.kind === "mirror");
      inst(new THREE.CylinderGeometry(0.045, 0.045, 2.9, 8), pm.orange, mir, (p) => at(p, 0, 1.45, 0.1));
      const disc = new THREE.CylinderGeometry(0.36, 0.36, 0.05, 20);
      disc.rotateX(Math.PI / 2);
      inst(disc, pm.orange, mir, (p) => at(p, 0, 2.75, 0.02).multiply(ro.makeRotationX(0.25)));
      const glassD = new THREE.CircleGeometry(0.31, 20);
      inst(glassD, pm.mirror, mir, (p) => at(p, 0, 2.75, -0.012, Math.PI).multiply(ro.makeRotationX(-0.25)));
      // 標識(柱と板。板は道の向きに立てて、走ってくる人から見えるように)
      const signs = props.filter((p) => p.kind === "stop" || p.kind === "s30" || p.kind === "oneway");
      inst(new THREE.CylinderGeometry(0.03, 0.03, 2.7, 6), pm.metal, signs, (p) => at(p, 0, 1.35, 0.1));
      for (const k of ["stop", "s30", "oneway"]) {
        const sz = k === "stop" ? 0.8 : 0.6;
        const l = signs.filter((p) => p.kind === k);
        inst(new THREE.PlaneGeometry(sz, sz), pm[k], l, (p) => at(p, 0.035, 2.35, 0.1, Math.PI / 2));
        const bk = inst(new THREE.PlaneGeometry(sz, sz), pm[k].userData.back, l, (p) => at(p, 0.033, 2.35, 0.1, -Math.PI / 2));
        if (bk) bk.castShadow = false;
      }
      // 植木ばち(鉢と葉)
      const pl = props.filter((p) => p.kind === "plant");
      inst(new THREE.CylinderGeometry(0.2, 0.15, 0.34, 8), pm.pot, pl, (p) => at(p, 0, 0.17, 0.12), (p) => (p.r < 0.4 ? 0xa8623e : p.r < 0.7 ? 0x8c8e90 : 0xd8d2c4));
      // 鉢の草木: 葉むらの板を十字に2枚。3つに1つは花(小さな色の玉)がつく
      const lc = mats().leafCard;
      for (const ry of [0, Math.PI / 2]) inst(new THREE.PlaneGeometry(0.85, 0.85), lc, pl, (p) => at(p, 0, 0.66 + p.r * 0.12, 0.12, ry + p.r * 3).multiply(tr.makeScale(1, 1 + p.r * 0.5, 1)), (p) => c.setHSL(0.26 + p.r * 0.07, 0.2, 0.2 + p.r * 0.07).getHex(), true);
      const fl = pl.filter((p) => p.r > 0.62);
      for (const [dx, dy, dz] of [[0.12, 0.8, 0.1], [-0.1, 0.72, 0.2], [0.02, 0.9, 0.02], [-0.14, 0.84, 0.06]]) inst(new THREE.IcosahedronGeometry(0.05, 0), pm.body, fl, (p) => at(p, dx, dy, dz + 0.12), (p) => [0xe8506a, 0xf2c230, 0xf4f4f0, 0xb060d8][Math.floor(p.r * 31) % 4]);
      // 電柱: 足もとの黄色と黒のしま、広告の板(色だけ)
      const pp = poles.map((q) => ({ x: q.x, z: q.z, ox: Math.sin(q.ang), oz: -Math.cos(q.ang), r: hash(Math.round(q.x * 9) + Math.round(q.z * 4)) }));
      inst(new THREE.CylinderGeometry(0.19, 0.2, 0.9, 10), pm.tiger, pp.filter((q) => q.r < 0.55), (p) => at(p, 0, 1.0, 0));
      inst(new THREE.BoxGeometry(0.42, 1.2, 0.04), pm.body, pp.filter((q) => q.r > 0.35), (p) => at(p, 0, 2.9, -0.22), (p) => [0x1f5fae, 0x2f8a4e, 0xf4f4f0, 0xb3261e, 0xe8b020][Math.floor(p.r * 97) % 5]);
    }
    // 木を植える(3種類)。trees: [x, z, 根もとの高さ(省くと地面), 大きさの倍率]。pit: 根もとの植えます(歩道の木)
    function plantTrees(g, trees, pit) {
      const THREE = T(), m = mats();
      // 幹は枝分かれした1つの形(幹 + 太い枝3本)。葉は、葉むらの絵を貼った板を 18枚、いろいろな向きに重ねる。
      // 中に暗い緑のかたまりを1つ入れて、すき間から向こうが見えすぎないようにする
      // 木の種類を3つ(丸く広がる木 / 背の高い細い木 / 低く横に広い木)。葉むらの板は1本に30枚
      const K = 30;
      const tg = [];
      const cyl = (r0, r1, len, px, py, pz, rx, rz) => {
        const q = new THREE.CylinderGeometry(r0, r1, len, 7);
        q.translate(0, len / 2, 0);
        q.applyMatrix4(new THREE.Matrix4().compose(new THREE.Vector3(px, py, pz), new THREE.Quaternion().setFromEuler(new THREE.Euler(rx, 0, rz)), new THREE.Vector3(1, 1, 1)));
        return q.toNonIndexed();
      };
      // 幹(根もとが少し広がる)と、太い枝5本、その先の細い枝
      tg.push(cyl(0.1, 0.2, 0.5, 0, 0, 0, 0, 0), cyl(0.085, 0.1, 2.1, 0, 0.45, 0, 0.03, -0.02));
      for (const [rx, rz, y0] of [[0.55, 0.25, 2.3], [-0.5, -0.4, 2.2], [0.1, 0.65, 2.45], [-0.25, -0.6, 2.45], [0.02, 0.05, 2.5]]) {
        tg.push(cyl(0.045, 0.085, 1.5, 0, y0, 0, rx, rz));
        const ex = -Math.sin(rz) * 1.4, ey = y0 + Math.cos(rz) * Math.cos(rx) * 1.4, ez = Math.sin(rx) * 1.4;
        tg.push(cyl(0.02, 0.04, 0.9, ex, ey, ez, rx * 1.6 + 0.2, rz * 0.5), cyl(0.02, 0.04, 0.8, ex, ey, ez, rx * 0.4 - 0.3, rz * 1.7));
      }
      const tpos = [], tnor = [], tuv = [];
      for (const q of tg) (tpos.push(...q.attributes.position.array), tnor.push(...q.attributes.normal.array), tuv.push(...q.attributes.uv.array));
      const trunkG = new THREE.BufferGeometry();
      trunkG.setAttribute("position", new THREE.Float32BufferAttribute(tpos, 3));
      trunkG.setAttribute("normal", new THREE.Float32BufferAttribute(tnor, 3));
      trunkG.setAttribute("uv", new THREE.Float32BufferAttribute(tuv, 2));
      const trunk = new THREE.InstancedMesh(trunkG, m.bark, trees.length);
      const card = new THREE.InstancedMesh(new THREE.PlaneGeometry(2.0, 2.0), m.leafCard, trees.length * K);
      const core = new THREE.InstancedMesh(new THREE.IcosahedronGeometry(1, 1), m.leaf, trees.length);
      // 根もと: 土の植えます(四角)と、低い下草(葉むらの板を3枚)
      const pitM = new THREE.InstancedMesh(new THREE.BoxGeometry(1.3, 0.06, 1.3), m.soil, trees.length);
      const rimM = new THREE.InstancedMesh(new THREE.BoxGeometry(1.5, 0.04, 1.5), m.grate, trees.length);
      const bush = new THREE.InstancedMesh(new THREE.PlaneGeometry(1.1, 0.7), m.leafCard, trees.length * 3);
      const mt = new THREE.Matrix4(), sc = new THREE.Matrix4(), ro = new THREE.Matrix4(), c = new THREE.Color(), eu = new THREE.Euler();
      trees.forEach(([x, z, y, big], i) => {
        const hs = (n) => hash(Math.round(x * 5) * 3 + Math.round(z * 3) * 7 + n * 131);
        const kind = hs(3) < 0.5 ? 0 : hs(3) < 0.8 ? 1 : 2; // 丸い / 細くて高い / 低くて広い
        const s = (0.85 + hs(0) * 0.5) * [1, 1.15, 0.85][kind] * (big || 1), h = y != null ? y : H(x, z) + 0.17, yaw = hs(2) * 6.28;
        const hue = [0.25, 0.2, 0.3][kind] + hs(1) * 0.06, sx = [1.25, 0.75, 1.5][kind], sy = [1.05, 1.7, 0.8][kind], cy = [3.8, 4.3, 3.4][kind];
        trunk.setMatrixAt(i, mt.makeTranslation(x, h, z).multiply(ro.makeRotationY(yaw)).multiply(sc.makeScale(s, s * (kind === 1 ? 1.15 : 1), s)));
        for (let k = 0; k < K; k++) {
          // 葉むらは、木の上のほうの範囲(種類ごとの形)の、外側に多く散らす
          const a = hs(10 + k) * 6.28, el = (hs(20 + k) - 0.3) * 1.7, rr = (0.45 + Math.sqrt(hs(30 + k)) * 0.75) * s;
          const px = Math.cos(a) * Math.cos(el) * rr * sx, py = cy * s + Math.sin(el) * rr * sy, pz = Math.sin(a) * Math.cos(el) * rr * sx, rs = (0.7 + hs(40 + k) * 0.5) * s;
          card.setMatrixAt(i * K + k, mt.makeTranslation(x + px, h + py, z + pz).multiply(ro.makeRotationFromEuler(eu.set((hs(50 + k) - 0.5) * 1.6, hs(60 + k) * 6.28, (hs(70 + k) - 0.5) * 1.2))).multiply(sc.makeScale(rs, rs, rs)));
          // 上と外側の葉は明るく、下と内側は暗く
          card.setColorAt(i * K + k, c.setHSL(hue + (hs(80 + k) - 0.5) * 0.04, 0.2 + hs(90 + k) * 0.1, 0.13 + Math.max(0, Math.sin(el)) * 0.11 + (rr / s - 0.45) * 0.05 + hs(95 + k) * 0.04));
        }
        core.setMatrixAt(i, mt.makeTranslation(x, h + cy * s, z).multiply(sc.makeScale(0.8 * s * sx, 0.8 * s * sy, 0.8 * s * sx)));
        core.setColorAt(i, c.setHSL(hue, 0.4, 0.1));
        pitM.setMatrixAt(i, mt.makeTranslation(x, h + 0.03, z).multiply(ro.makeRotationY(yaw)));
        rimM.setMatrixAt(i, mt.makeTranslation(x, h + 0.015, z).multiply(ro.makeRotationY(yaw)));
        for (let k = 0; k < 3; k++) {
          bush.setMatrixAt(i * 3 + k, mt.makeTranslation(x, h + 0.36, z).multiply(ro.makeRotationY(yaw + (k * Math.PI) / 3)));
          bush.setColorAt(i * 3 + k, c.setHSL(hue + 0.03, 0.26, 0.13 + hs(100 + k) * 0.05));
        }
      });
      if (pit) g.add(pitM, rimM);
      trunk.castShadow = card.castShadow = core.castShadow = true;
      g.add(trunk, card, core, bush);
    }
    // furnOnly: 道ばたの物(電柱・街灯・標識・自販機・木・柵など)だけを作り直す(路面は作らない)。
    // 道ばたの物は g.userData.furn の組に入れる(あとから届いたとなりの区画の道の形で、置き場所を調べ直すため)
    // 大きい区画では、全部で1秒ほどかかることがある。途中(yield の所)で区切って、何コマかに分けて進める
    function* buildTile(polys, rect, furnOnly) {
      const THREE = T();
      const m = mats();
      const g = new THREE.Group(), fg = new THREE.Group();
      g.userData.furn = fg;
      const near = (p) => {
        const b = p.box;
        return isNear([b[0], b[1]]) || isNear([b[2], b[3]]) || isNear([(b[0] + b[2]) / 2, (b[1] + b[3]) / 2]) || isNear([b[0], b[3]]) || isNear([b[2], b[1]]);
      };
      const A = { asph: [[], []], walk: [[], []], curb: [[], []], isl: [[], []], front: [[], []] }; // [位置, uv]
      // 路面に貼る薄い絵は、路面ができてから置く(高さを路面から引くため)。下から順に: 補修跡・帯 / ひび・ふた / 塗料
      const B = batch(), dP = [], dC = [], dL = [];
      const hs = (x, z, n) => hash(Math.round(x * 7) * 13 + Math.round(z * 5) * 29 + n * 101);
      // 道のふちに沿う帯(ふちから inset m 内側。絵の上が外側になる向きで)
      const along = (list, name, ax, az, bx, bz, ox, oz, inset, w, per, seed) => {
        if (furnOnly) return;
        const x0 = ax - ox * inset, z0 = az - oz * inset, x1 = bx - ox * inset, z1 = bz - oz * inset;
        const fwd = (bx - ax) * -oz + (bz - az) * ox > 0;
        list.push(() => (fwd ? B.band(name, x0, z0, x1, z1, w, per, 1, seed) : B.band(name, x1, z1, x0, z0, w, per, 1, seed)));
      };
      // 路面の小物(17mごとに、場所から決まる確率で): マンホール・小さなふた・掘り返した跡・補修跡・ひび
      let litRun = 0, grRun = 0;
      const litter = (ax, az, ex, ez, ox, oz, L) => {
        if (furnOnly) return;
        for (let t = (17 - litRun) % 17; t < L; t += 17) {
          const px = ax + ex * t, pz = az + ez * t, h0 = hs(px, pz, 1), h1 = hs(px, pz, 2), h2 = hs(px, pz, 3);
          const d = 0.9 + h1 * 2.0, x = px - ox * d, z = pz - oz * d;
          if (!isCar(kindAt(x, z)) || !isCar(kindAt(x - ox * 0.7, z - oz * 0.7))) continue;
          const ang = h2 * 6.283, fx = Math.cos(ang), fz = Math.sin(ang);
          if (h0 < 0.2) {
            // マンホール(3つに1つは、まわりを四角く補修してある)
            if (h2 < 0.33) dP.push(() => B.quad("patch" + (h1 < 0.5 ? 0 : 1), x, z, ex, ez, 1.5, 1.5, 1));
            dC.push(() => B.quad("mh" + Math.floor(h1 * 2.999), x, z, fx, fz, 0.66, 0.66, 0.85 + h2 * 0.3));
          } else if (h0 < 0.27) dC.push(() => B.quad("hh", x, z, ex, ez, 0.45, 0.45, 0.9));
          else if (h0 < 0.36) dC.push(() => B.quad("valve", px - ox * 0.75, pz - oz * 0.75, fx, fz, 0.26, 0.26, 0.95));
          else if (h0 < 0.5) {
            const len = Math.min(L - t, 3 + h2 * 9), w = 0.6 + h1 * 0.5;
            if (len > 1.5) dP.push(() => B.band("trench", x, z, x + ex * len, z + ez * len, w, 3.6, 0.9 + h2 * 0.25, 5));
          } else if (h0 < 0.57) dP.push(() => B.quad("patch" + (h2 < 0.5 ? 0 : 1), x, z, ex, ez, 1.1 + h1 * 1.6, 0.9 + h2 * 1.4, 1));
          else if (h0 < 0.8) {
            // ひび(だいたい道に沿う向き)
            const a2 = (h1 - 0.5) * 0.9, co = Math.cos(a2), si = Math.sin(a2);
            dC.push(() => B.quad("crack" + Math.floor(h2 * 2.999), x, z, -ox * co + oz * si, -ox * si - oz * co, 2.2 + h1 * 1.2, 1.1 + h1 * 0.6, 1));
          }
        }
        litRun = (litRun + L) % 17;
      };
      // ふちのグレーチング(per mごと)
      const grates = (ax, az, ex, ez, ox, oz, L, per, inset, l) => {
        if (furnOnly) return;
        for (let t = (per - grRun) % per; t < L - 0.3; t += per) {
          const x = ax + ex * t - ox * inset, z = az + ez * t - oz * inset;
          dC.push(() => B.quad("grate", x, z, -ox, -oz, 0.5, l, 0.95));
        }
        grRun = (grRun + L) % per;
      };
      const q = (key, pts, uvs) => furnOnly || (A[key][0].push(...pts), A[key][1].push(...uvs));
      let made = 0; // 前の区切りから作った三角形の数
      const flat = function* (p, y, key, sc) {
        if (furnOnly) return;
        const V = (r) => {
          const a = [];
          for (let i = 0; i < r.length; i += 2) a.push(new THREE.Vector2(r[i], r[i + 1]));
          if (a.length > 1 && a[0].equals(a[a.length - 1])) a.pop();
          return a;
        };
        const outer = V(p.rings[0]), holes = p.rings.slice(1).map(V);
        let tri;
        try {
          tri = THREE.ShapeUtils.triangulateShape(outer, holes);
        } catch (e) {
          return;
        }
        const all = outer.concat(...holes);
        // 大きな三角形は、辺が5.5m以下になるまで細かく割って、1点ずつ地面の高さに合わせる。
        // (割らないと、坂やでこぼこの所で道の面が本当の地面より上に出て、自転車が道に埋もれて見える)
        // 「長い辺は必ず真ん中で割る」決まりなので、となりの三角形と割れ目の位置がそろい、すき間はできない
        const emit = (ax, az, bx, bz, cx, cz, d) => {
          const ab = (bx - ax) ** 2 + (bz - az) ** 2, bc = (cx - bx) ** 2 + (cz - bz) ** 2, ca = (ax - cx) ** 2 + (az - cz) ** 2;
          const mx = Math.max(ab, bc, ca);
          // アンダーパスのふちをまたぐ三角形は、もっと細かく割る(段の斜めの面が、擁壁の内側へはみ出さないように)
          const edge = mx > 1.7 && d <= 16 && Xing.any() && ((za) => za !== (Xing.zone(bx, bz) > 0) || za !== (Xing.zone(cx, cz) > 0))(Xing.zone(ax, az) > 0);
          if (!edge && (mx <= 64 || d > 8)) { // 辺が8m以下(道のまわりの高さはなめらかにしてあるので、これで足りる)
            // アンダーパスの中: 地上の歩道や島(データでは同じ場所に重なっている)は作らない
            if (key !== "asph" && Xing.any() && Xing.zone((ax + bx + cx) / 3, (az + bz + cz) / 3)) return;
            q(key, [ax, y + H(ax, az), az, bx, y + H(bx, bz), bz, cx, y + H(cx, cz), cz], [ax / sc, az / sc, bx / sc, bz / sc, cx / sc, cz / sc]);
            made++;
            return;
          }
          if (mx === ab) {
            const px = (ax + bx) / 2, pz = (az + bz) / 2;
            emit(ax, az, px, pz, cx, cz, d + 1), emit(px, pz, bx, bz, cx, cz, d + 1);
          } else if (mx === bc) {
            const px = (bx + cx) / 2, pz = (bz + cz) / 2;
            emit(ax, az, bx, bz, px, pz, d + 1), emit(ax, az, px, pz, cx, cz, d + 1);
          } else {
            const px = (cx + ax) / 2, pz = (cz + az) / 2;
            emit(ax, az, bx, bz, px, pz, d + 1), emit(px, pz, bx, bz, cx, cz, d + 1);
          }
        };
        for (const t of tri) {
          const a = all[t[0]], b = all[t[2]], c = all[t[1]];
          emit(a.x, a.y, b.x, b.y, c.x, c.y, 0);
          if (made > 60) (made = 0), yield;
        }
      };
      // 縁石: 多角形のふちに、低い壁
      const walls = function* (p, y0, y1) {
        if (furnOnly) return;
        for (const r of p.rings)
          for (let i = 0, j = r.length - 2; i < r.length; j = i, i += 2) {
            if (made > 60) (made = 0), yield;
            const ax = r[j], az = r[j + 1], bx = r[i], bz = r[i + 1];
            const L0 = Math.hypot(bx - ax, bz - az);
            if (L0 < 0.05) continue;
            // 長い辺は4.5mごとに区切って、地面の高さにそわせる
            const nS = Math.max(1, Math.ceil(L0 / 4.5));
            made += nS * 2;
            for (let k = 0; k < nS; k++) {
              const x0 = ax + ((bx - ax) * k) / nS, z0 = az + ((bz - az) * k) / nS, x1 = ax + ((bx - ax) * (k + 1)) / nS, z1 = az + ((bz - az) * (k + 1)) / nS, L = L0 / nS;
              if (Xing.any() && Xing.zone((x0 + x1) / 2, (z0 + z1) / 2)) continue;
              const ha = H(x0, z0), hb = H(x1, z1);
              const u0 = (k * L) / 1.2, u1 = ((k + 1) * L) / 1.2; // 絵の1枚 = ブロック2つ(1.2m)
              q("curb", [x0, y0 + ha, z0, x1, y0 + hb, z1, x1, y1 + hb, z1, x0, y0 + ha, z0, x1, y1 + hb, z1, x0, y1 + ha, z0], [u0, 0, u1, 0, u1, 1, u0, 0, u1, 1, u0, 1]);
              q("curb", [x0, y0 + ha, z0, x1, y1 + hb, z1, x1, y0 + hb, z1, x0, y0 + ha, z0, x0, y1 + ha, z0, x1, y1 + hb, z1], [u0, 0, u1, 1, u1, 0, u0, 0, u0, 1, u1, 1]);
            }
          }
      };
      const poles = [], trees = [], posts = [], rails = [[], []], props = [], slamps = [], shrubs = [];
      // 道の外側のふち(建物の側)に、幅1.4mの土間コンクリートの帯。道と建物のあいだの、何もない平らな地面を埋める
      // (帯の先が道や区画の外・掘り下げた所にかかる所は作らない。建物の下に入った分は見えない)
      const front = (ax, az, ex, ez, ox, oz, L) => {
        if (furnOnly) return;
        const nS = Math.max(1, Math.ceil(L / 3));
        for (let k = 0; k < nS; k++) {
          const s0 = (L * k) / nS, s1 = (L * (k + 1)) / nS;
          const P = (s, d) => [ax + ex * s + ox * d, az + ez * s + oz * d];
          const pts = [P(s0, 0.03), P(s1, 0.03), P(s1, 1.4), P(s0, 1.4)];
          if ([P((s0 + s1) / 2, 0.7), pts[2], pts[3]].some(([x, z]) => !inR(x, z) || kindAt(x, z) !== -1 || Curb.onCar(x, z, 0) || (Xing.any() && Xing.zone(x, z)))) continue;
          const v = pts.map(([x, z]) => [x, H(x, z) + 0.03, z]);
          const tri = (a, b, c) => {
            const cy = (b[2] - a[2]) * (c[0] - a[0]) - (b[0] - a[0]) * (c[2] - a[2]);
            for (const w of cy > 0 ? [a, b, c] : [a, c, b]) q("front", w, [w[0] / 2.4, w[2] / 2.4]);
          };
          tri(v[0], v[1], v[2]);
          tri(v[0], v[2], v[3]);
        }
      };
      let slampRun = 0;
      let propRun = 0;
      let ran = 0; // 前の区切りから進んだ長さ(m)
      const edges = function* (p, fn) {
        for (const r of p.rings)
          for (let i = 0, j = r.length - 2; i < r.length; j = i, i += 2) {
            if (ran > 24) (ran = 0), yield;
            const ax = r[j], az = r[j + 1], bx = r[i], bz = r[i + 1];
            const L = Math.hypot(bx - ax, bz - az);
            if (L < 0.4) continue;
            const ex = (bx - ax) / L, ez = (bz - az) / L;
            let ox = -ez, oz = ex; // 外向き(多角形の外側)
            const mx = (ax + bx) / 2, mz = (az + bz) / 2;
            if (inPoly(p, mx + ox * 0.05, mz + oz * 0.05)) (ox = -ox), (oz = -oz);
            ran += L + 2;
            if (Xing.any() && Xing.zone(mx, mz)) continue; // アンダーパスの中には、地上の交差点の飾り(横断歩道・縁石まわり)を置かない
            fn(ax, az, bx, bz, L, ex, ez, ox, oz, kindAt(mx + ox * 0.6, mz + oz * 0.6));
          }
      };
      const hasL2 = polys.some((p) => p.f !== 4);
      let poleRun = 0, treeRun = 0, postRun = 0, lastPole = null;
      // 道ばたの物は、この区画の四角の中だけに置く。区画のふちで切られた形の辺(道を横切る線)に置いてしまわないように。
      // となりの区画の物は、となりの区画を作るときに置く(二重にもならない)
      const inR = (x, z) => !rect || (x > rect[0] + 0.3 && x < rect[2] - 0.3 && z > rect[1] + 0.3 && z < rect[3] - 0.3);
      // 置ける所を探す(車道にかかるなら、外へ押し出すか道に沿ってずらす。見つからなければ null)
      const spot = (x, z, ox, oz, ex, ez, r, out) => (inR(x, z) ? Curb.spot(x, z, ox, oz, ex, ez, r, out) : null);
      for (const p of polys) {
        if (!near(p)) continue;
        yield;
        if (p.f === 4) {
          yield* flat(p, 0.055, "asph", 3);
          // 歩道のない道: ふちに路側帯の白線、その外側に電柱
          yield* edges(p, (ax, az, bx, bz, L, ex, ez, ox, oz, out) => {
            const mx = (ax + bx) / 2, mz = (az + bz) / 2;
            if (out === 4 || out === 0 || out === 1) return; // となりも道路(つなぎ目)
            if (hasL2 && kindAt(mx - ox * 0.6, mz - oz * 0.6) !== 4) return; // 詳しいデータ(歩道あり)の所
            // ふちに側溝のふた(コンクリートのふたの列と、ところどころグレーチング)、その内側に路側帯の白線
            along(dP, "lids", ax, az, bx, bz, ox, oz, 0.2, 0.36, 2.4, -1);
            grates(ax, az, ex, ez, ox, oz, L, 12, 0.2, 0.36);
            along(dL, hs(mx, mz, 7) < 0.5 ? "line0" : "line1", ax, az, bx, bz, ox, oz, 0.55, 0.15, 3.6, 3);
            litter(ax, az, ex, ez, ox, oz, L);
            if (out === -1) front(ax, az, ex, ez, ox, oz, L);
            for (let t = (32 - poleRun) % 32; t < L; t += 32) {
              const x0 = ax + ex * t + ox * 0.35, z0 = az + ez * t + oz * 0.35;
              if (hash(Math.round(x0) * 73 + Math.round(z0) * 31) < 0.45) continue;
              const sp = spot(x0, z0, ox, oz, ex, ez, 0.25, 1.5);
              if (!sp) continue;
              const [x, z] = sp;
              poles.push({ x, z, rx: -ox, rz: -oz, ang: Math.atan2(ez, ex), prev: lastPole && Math.hypot(lastPole.x - x, lastPole.z - z) < 48 ? lastPole : null, tr: hash(Math.round(x * 3) + Math.round(z)) < 0.3 });
              lastPole = poles[poles.length - 1];
            }
            poleRun = (poleRun + L) % 32;
            // 道ばたの物(19mごとに、場所から決まる確率で): 自販機・カーブミラー・標識・植木
            for (let t = (19 - propRun) % 19; t < L; t += 19) {
              const px = ax + ex * t, pz = az + ez * t, hx = hash(Math.round(px * 7) * 13 + Math.round(pz * 5) * 29);
              const kind = hx < 0.1 ? "vend" : hx < 0.16 ? "mirror" : hx < 0.21 ? "stop" : hx < 0.27 ? "s30" : hx < 0.31 ? "oneway" : hx < 0.45 ? "plant" : null;
              if (!kind) continue;
              // 自販機は奥行きがあるので、箱の真ん中で調べる
              const c = kind === "vend" ? 0.38 : 0.26, sp = spot(px + ox * c, pz + oz * c, ox, oz, ex, ez, 0.3, 1.5);
              if (sp) props.push({ kind, x: sp[0] - ox * (c - 0.18), z: sp[1] - oz * (c - 0.18), ox, oz, ex, ez, r: hash(Math.round(px * 3) + Math.round(pz * 11)) });
            }
            propRun = (propRun + L) % 19;
          });
        } else if (p.f === 0 || p.f === 1) {
          yield* flat(p, p.f === 1 ? 0.065 : 0.06, "asph", 3);
          if (p.f === 0)
            yield* edges(p, (ax, az, bx, bz, L, ex, ez, ox, oz, out) => {
              if (out === 1) {
                // 交差点の入口: 横断歩道(しま模様。白い帯は道に沿う向き、幅0.45m・間隔0.45m、長さ4m)
                if (L < 3 || L > 34) return;
                const zb = hs(ax, az, 5) < 0.6 ? "zebra0" : "zebra1";
                for (let t = 0.6; t < L - 0.4; t += 0.9) {
                  const x = ax + ex * t - ox * 2.6, z = az + ez * t - oz * 2.6;
                  dL.push(() => B.quad(zb, x, z, -ox, -oz, 0.45, 4, 1));
                }
                return;
              }
              if (out === 0) return;
              if (out === 2) {
                // 歩道のある所: 縁石の足もとに街渠(コンクリートの帯)と雨水ます、その内側に車道外側線
                along(dP, "apron", ax, az, bx, bz, ox, oz, 0.25, 0.5, 2.4, -1);
                grates(ax, az, ex, ez, ox, oz, L, 14, 0.25, 0.4);
                along(dL, hs(ax, az, 7) < 0.5 ? "line0" : "line1", ax, az, bx, bz, ox, oz, 0.62, 0.15, 3.6, 3);
              } else if (out !== 4 && ![1, 1.5, 2.5].some((d) => isCar(kindAt((ax + bx) / 2 + ox * d, (az + bz) / 2 + oz * d))) && kindAt((ax + bx) / 2 - ox * 0.2, (az + bz) / 2 - oz * 0.2) !== 1) along(dL, "line0", ax, az, bx, bz, ox, oz, 0.2, 0.15, 3.6, 3); // (面と面のすき間には引かない)
              litter(ax, az, ex, ez, ox, oz, L);
            });
        } else if (p.f === 2) {
          yield* flat(p, 0.17, "walk", 1.2);
          yield* walls(p, 0.0, 0.17);
          yield* edges(p, (ax, az, bx, bz, L, ex, ez, ox, oz, out) => {
            if (isCar(out)) {
              // 車道に面したふち: 縁石の上の面(幅15cm。歩道の面よりわずかに上)
              const nS = Math.max(1, Math.ceil(L / 4.5)), up = ez * -ox - ex * -oz > 0;
              for (let k = 0; k < nS; k++) {
                const x0 = ax + (ex * L * k) / nS, z0 = az + (ez * L * k) / nS, x1 = ax + (ex * L * (k + 1)) / nS, z1 = az + (ez * L * (k + 1)) / nS;
                const ha = H(x0, z0) + 0.178, hb = H(x1, z1) + 0.178, u0 = (k * L) / nS / 1.2, u1 = ((k + 1) * L) / nS / 1.2;
                const a = [x0, ha, z0, u0, 1], b = [x1, hb, z1, u1, 1], c = [x1 - ox * 0.15, hb, z1 - oz * 0.15, u1, 0.82], d = [x0 - ox * 0.15, ha, z0 - oz * 0.15, u0, 0.82];
                for (const v of up ? [a, b, c, a, c, d] : [a, c, b, a, d, c]) q("curb", [v[0], v[1], v[2]], [v[3], v[4]]);
              }
            }
            if (out === -1) front(ax, az, ex, ez, ox, oz, L);
            if (out !== 0) return;
            // 車道に面したふち: ガードパイプ(2.4mごとの柱と2本の横棒)と、街路樹(11mごと)
            const ix = -ox, iz = -oz;
            const wide = kindAt((ax + bx) / 2 + ix * 2.4, (az + bz) / 2 + iz * 2.4) === 2;
            for (let t = (2.4 - postRun) % 2.4; t < L; t += 2.4) posts.push([ax + ex * t + ix * 0.3, az + ez * t + iz * 0.3]);
            postRun = (postRun + L) % 2.4;
            for (const [k, yy] of [[0, 0.78], [1, 0.45]]) rails[k].push([ax + ix * 0.3, az + iz * 0.3, bx + ix * 0.3, bz + iz * 0.3, yy]);
            // 歩道の街灯(26mごと。車道のふちから55cm内側に立て、腕を車道へ張り出す)
            for (let t = (26 - slampRun) % 26; t < L; t += 26) {
              const sp = spot(ax + ex * t + ix * 0.55, az + ez * t + iz * 0.55, ix, iz, ex, ez, 0.2, 1.2);
              if (sp) slamps.push({ x: sp[0], z: sp[1], rx: ox, rz: oz, own: true });
            }
            slampRun = (slampRun + L) % 26;
            if (wide) {
              for (let t = (11 - treeRun) % 11; t < L; t += 11) {
                const sp = spot(ax + ex * t + ix * 1.0, az + ez * t + iz * 1.0, ix, iz, ex, ez, 0.45, 1.0);
                if (sp) trees.push([sp[0], sp[1]]);
              }
              treeRun = (treeRun + L) % 11;
            }
          });
        } else if (p.f === 3) {
          yield* flat(p, 0.2, "isl", 2);
          yield* walls(p, 0.0, 0.2);
          // 島・植樹帯には、低い植え込みを植える(1.5mおき。ふちから0.45m内側まで。走る所と区画の外には植えない)
          const b = p.box;
          if ((b[2] - b[0]) * (b[3] - b[1]) < 6000)
            for (let x = Math.ceil(b[0] / 1.5) * 1.5; x < b[2]; x += 1.5) {
              yield;
              for (let z = Math.ceil(b[1] / 1.5) * 1.5; z < b[3]; z += 1.5) {
                const jx = x + (hash(Math.round(x * 3) * 7 + Math.round(z * 5)) - 0.5) * 0.6, jz = z + (hash(Math.round(x * 5) + Math.round(z * 3) * 11) - 0.5) * 0.6;
                if (!inR(jx, jz) || !inPoly(p, jx, jz) || [[0.45, 0], [-0.45, 0], [0, 0.45], [0, -0.45]].some(([dx, dz]) => !inPoly(p, jx + dx, jz + dz))) continue;
                if ((Xing.any() && Xing.zone(jx, jz)) || Curb.routeCar(jx, jz, 0.8)) continue;
                shrubs.push([jx, jz]);
              }
            }
        }
      }
      for (const [key, mat] of [["asph", m.asph], ["walk", m.walk], ["curb", m.curb], ["isl", m.isl], ["front", m.front]]) {
        const [pos, uv] = A[key];
        if (furnOnly || !pos.length) continue;
        const geo = new THREE.BufferGeometry();
        geo.setAttribute("position", new THREE.Float32BufferAttribute(pos, 3));
        yield;
        geo.setAttribute("uv", new THREE.Float32BufferAttribute(uv, 2));
        yield* flatNormals(geo);
        geo.computeBoundingSphere();
        yield;
        const mesh = new THREE.Mesh(geo, mat);
        mesh.receiveShadow = true;
        g.add(mesh);
        // 路面の三角形を覚えておく(標示の高さを引くため。区画を片づけるときに忘れる)
        if (key === "asph") g.userData.surf = { arr: geo.attributes.position.array, keys: yield* surfAdd(geo.attributes.position.array) };
      }
      // 路面に貼る薄い絵(区画ごとに1つのメッシュ)
      if (!furnOnly) {
        for (const list of [dP, dC, dL]) for (const f of list) f(), yield;
        const dm = yield* B.mesh(1);
        if (dm) g.add(dm);
      }
      g.add(fg);
      yield;
      // 掘り下げた所(アンダーパス)には、地上の柵・木・電柱を置かない
      if (Xing.any()) {
        const keep = (a) => {
          for (let i = a.length - 1; i >= 0; i--) {
            const q = a[i], x = q.x !== undefined ? q.x : q.length >= 4 ? (q[0] + q[2]) / 2 : q[0], z = q.z !== undefined ? q.z : q.length >= 4 ? (q[1] + q[3]) / 2 : q[1];
            if (Xing.zone(x, z)) a.splice(i, 1);
          }
        };
        for (const a of [posts, trees, rails[0], rails[1], poles]) keep(a);
        for (const q of poles) if (q.prev && poles.indexOf(q.prev) < 0) q.prev = null;
      }
      // ガードパイプ
      if (posts.length) {
        const im = new THREE.InstancedMesh(new THREE.CylinderGeometry(0.03, 0.03, 0.85, 6), m.rail, posts.length);
        const mt = new THREE.Matrix4();
        posts.forEach(([x, z], i) => im.setMatrixAt(i, mt.makeTranslation(x, 0.17 + 0.42 + H(x, z), z)));
        fg.add(im);
        const rp = [];
        for (const list of rails)
          for (const [ax, az, bx, bz, y] of list) {
            const ha = H(ax, az) + 0.17 + y, hb = H(bx, bz) + 0.17 + y;
            rp.push(ax, ha, az, bx, hb, bz, bx, hb + 0.05, bz, ax, ha, az, bx, hb + 0.05, bz, ax, ha + 0.05, az);
          }
        const rg = new THREE.BufferGeometry();
        rg.setAttribute("position", new THREE.Float32BufferAttribute(rp, 3));
        rg.computeVertexNormals();
        fg.add(new THREE.Mesh(rg, m.rail));
        yield;
      }
      // 街路樹: 幹と、葉のかたまり(大きさ・位置・色を少しずつ変えて、こんもりした形にする)と、根もとの植え込み
      if (trees.length) plantTrees(fg, trees, true), yield;
      // 島の植え込み: 葉むらの板を3枚ずつ十字に(大きさ・色を少しずつ変える)
      if (shrubs.length) {
        const bush = new THREE.InstancedMesh(new THREE.PlaneGeometry(1.5, 0.75), m.leafCard, shrubs.length * 3);
        const mt = new THREE.Matrix4(), ro = new THREE.Matrix4(), sc = new THREE.Matrix4(), c = new THREE.Color();
        shrubs.forEach(([x, z], i) => {
          const hs = (n) => hash(Math.round(x * 7) * 5 + Math.round(z * 3) * 13 + n * 71), k = 0.75 + hs(1) * 0.5, h = H(x, z) + 0.2;
          for (let j = 0; j < 3; j++) {
            bush.setMatrixAt(i * 3 + j, mt.makeTranslation(x, h + 0.3 * k, z).multiply(ro.makeRotationY(hs(2) * 3 + (j * Math.PI) / 3)).multiply(sc.makeScale(k, k, k)));
            bush.setColorAt(i * 3 + j, c.setHSL(0.24 + hs(3) * 0.06, 0.22, 0.15 + hs(4 + j) * 0.07));
          }
        });
        fg.add(bush);
        yield;
      }
      // 道ばたの物
      if (props.length) streetProps(fg, props, poles), yield;
      // 歩道の街灯の柱(細い鋼管)
      if (slamps.length) {
        const mt0 = new THREE.Matrix4();
        const sh = new THREE.InstancedMesh(new THREE.CylinderGeometry(0.06, 0.09, 7.6, 8), m.dark, slamps.length);
        slamps.forEach((p, i) => {
          p.h = H(p.x, p.z) + 0.18;
          sh.setMatrixAt(i, mt0.makeTranslation(p.x, p.h + 3.8, p.z));
        });
        sh.castShadow = true;
        fg.add(sh);
        yield;
      }
      // 電柱と電線
      if (poles.length || slamps.length) {
        const n = poles.length;
        const shaft = new THREE.InstancedMesh(new THREE.CylinderGeometry(0.13, 0.18, 10.5, 8), m.pole, n);
        const arm = new THREE.InstancedMesh(new THREE.BoxGeometry(0.1, 0.1, 1.5), m.dark, n);
        const trs = poles.filter((p) => p.tr);
        const tr = trs.length ? new THREE.InstancedMesh(new THREE.CylinderGeometry(0.28, 0.28, 0.9, 10), m.pole, trs.length) : null;
        const mt = new THREE.Matrix4(), rot = new THREE.Matrix4();
        const wires = [];
        poles.forEach((p, i) => {
          const h = H(p.x, p.z);
          shaft.setMatrixAt(i, mt.makeTranslation(p.x, h + 5.25, p.z));
          arm.setMatrixAt(i, mt.makeTranslation(p.x, h + 9.6, p.z).multiply(rot.makeRotationY(-p.ang)));
          p.h = h;
        });
        trs.forEach((p, i) => tr.setMatrixAt(i, mt.makeTranslation(p.x + Math.sin(p.ang) * 0.35, p.h + 8.2, p.z - Math.cos(p.ang) * 0.35)));
        for (const p of poles) {
          const a = p.prev;
          if (!a) continue;
          // 腕の両端と真ん中の3本、少し下に通信線。たるみをつける
          const sa = Math.sin(a.ang), ca = Math.cos(a.ang), sb = Math.sin(p.ang), cb = Math.cos(p.ang);
          for (const [o, y] of [[-0.65, 9.62], [0, 9.62], [0.65, 9.62], [0.2, 7.6]]) {
            const x0 = a.x + sa * o, z0 = a.z - ca * o, y0 = a.h + y, x1 = p.x + sb * o, z1 = p.z - cb * o, y1 = p.h + y;
            const L = Math.hypot(x1 - x0, z1 - z0), sag = L * 0.025;
            let px = x0, py = y0, pz = z0;
            for (let k = 1; k <= 8; k++) {
              const t = k / 8, x = x0 + (x1 - x0) * t, z = z0 + (z1 - z0) * t, yy = y0 + (y1 - y0) * t - Math.sin(t * Math.PI) * sag;
              wires.push(px, py, pz, x, yy, z);
              (px = x), (py = yy), (pz = z);
            }
          }
        }
        yield;
        // 街灯: 電柱の半分ほどに、道の上へ張り出した腕とLEDの灯具。夕方・夜は灯具が光り、足もとの道を丸く照らす
        const lit = poles.filter((p) => p.rx != null && hash(Math.round(p.x * 7) * 13 + Math.round(p.z * 5)) < 0.55).concat(slamps);
        if (lit.length) {
          const LM = lampMats();
          const bk = new THREE.InstancedMesh(new THREE.BoxGeometry(0.06, 0.06, 1.3), m.dark, lit.length);
          const hd = new THREE.InstancedMesh(new THREE.BoxGeometry(0.22, 0.07, 0.5), m.dark, lit.length);
          const ld = new THREE.InstancedMesh(new THREE.BoxGeometry(0.18, 0.02, 0.42), LM.head, lit.length);
          const pl = new THREE.InstancedMesh(new THREE.CircleGeometry(1, 28).rotateX(-Math.PI / 2), LM.pool, lit.length);
          const q = new THREE.Quaternion(), e = new THREE.Euler(), sc = new THREE.Vector3(1, 1, 1), pos = new THREE.Vector3();
          lit.forEach((p, i) => {
            const yaw = Math.atan2(p.rx, p.rz); // 腕(ローカル +z)を道の側へ向ける
            q.setFromEuler(e.set(-0.18, yaw, 0));
            bk.setMatrixAt(i, mt.compose(pos.set(p.x + p.rx * 0.65, p.h + 7.35, p.z + p.rz * 0.65), q, sc));
            q.setFromEuler(e.set(-0.05, yaw, 0));
            hd.setMatrixAt(i, mt.compose(pos.set(p.x + p.rx * 1.45, p.h + 7.5, p.z + p.rz * 1.45), q, sc));
            ld.setMatrixAt(i, mt.compose(pos.set(p.x + p.rx * 1.45, p.h + 7.455, p.z + p.rz * 1.45), q, sc));
            const cx = p.x + p.rx * 2.2, cz = p.z + p.rz * 2.2;
            pl.setMatrixAt(i, mt.compose(pos.set(cx, H(cx, cz) + 0.085, cz), q.identity(), sc.set(5.5, 1, 5.5)));
            sc.set(1, 1, 1);
          });
          pl.renderOrder = 2;
          bk.castShadow = hd.castShadow = true;
          // 灯具のまわりのにじむ光(夜だけ)
          const gp = [];
          for (const p of lit) gp.push(p.x + p.rx * 1.45, p.h + 7.38, p.z + p.rz * 1.45);
          const gg = new THREE.BufferGeometry();
          gg.setAttribute("position", new THREE.Float32BufferAttribute(gp, 3));
          const halo = new THREE.Points(gg, LM.halo);
          halo.renderOrder = 3;
          halo.userData.lamps = true; // 写真の街: 夜と夕方は、この灯具の位置から写真を照らす
          lampObjs.add(halo); // 写真の壁と地面の写真も、夜と夕方はこの灯具の近くだけ照らす(lampsUpdate)
          fg.add(bk, hd, ld, pl, halo);
        }
        shaft.castShadow = arm.castShadow = true;
        fg.add(shaft, arm);
        if (tr) fg.add(tr);
        if (wires.length) {
          const wg = new THREE.BufferGeometry();
          wg.setAttribute("position", new THREE.Float32BufferAttribute(wires, 3));
          fg.add(new THREE.LineSegments(wg, m.wire));
        }
      }
      return g;
    }
    // 面ごとの向き(法線)。three.js の computeVertexNormals と同じ計算を、三角形500枚ずつ(点を共有しない形なので、3点とも面の向き)
    function* flatNormals(geo) {
      const P = geo.attributes.position.array, N = new Float32Array(P.length);
      for (let o = 0; o < P.length; o += 4500, yield) facePart(P, N, o, Math.min(P.length, o + 4500));
      geo.setAttribute("normal", new (T().BufferAttribute)(N, 3));
    }
    function facePart(P, N, o0, o1) {
      for (let o = o0; o + 8 < o1; o += 9) {
        const bx = P[o + 3], by = P[o + 4], bz = P[o + 5];
        const cx = P[o + 6] - bx, cy = P[o + 7] - by, cz = P[o + 8] - bz, ax = P[o] - bx, ay = P[o + 1] - by, az = P[o + 2] - bz;
        const x = cy * az - cz * ay, y = cz * ax - cx * az, z = cx * ay - cy * ax, k = 1 / (Math.sqrt(x * x + y * y + z * z) || 1);
        N[o] = N[o + 3] = N[o + 6] = x * k;
        N[o + 1] = N[o + 4] = N[o + 7] = y * k;
        N[o + 2] = N[o + 5] = N[o + 8] = z * k;
      }
    }
    // ---- ルート上の標示(走っている道だけ。測った道幅から) ----
    // センターライン・車線の線・停止線・横断歩道・「止まれ」・進行方向の矢印・制限速度の数字・自転車ナビマーク(青い矢羽根)。
    // ルートを120mごとの区間に分け、区間ごとに1つのメッシュにまとめて1回だけ作る(道幅の測定や信号が増えたときだけ作り直す)
    const CH = 120, chunks = new Map(); // 区間の番号 → { sig, mesh }
    const okAt = (i) => !!raw[i] && !raw[i].cross && raw[i].L + raw[i].R > 2;
    // ルートの along の所から、左へ o m の点と、道の向き
    const lat = (al, o) => {
      const p = at(al);
      return [p.x + p.tz * o, p.z - p.tx * o, p.tx, p.tz];
    };
    // 道の真ん中のずれ(左が+)と幅を、前後の測定でならす(線がガタガタしないように)
    function mid(i) {
      let c = 0, w = 0, n = 0;
      for (let k = i - 2; k <= i + 2; k++) if (okAt(k)) (c += (raw[k].L - raw[k].R) / 2), (w += raw[k].L + raw[k].R), n++;
      return n ? { c: c / n, W: w / n } : null;
    }
    function crossings() {
      const out = [];
      let a = null;
      for (let i = 0; i < raw.length; i++) {
        const c = raw[i] && raw[i].cross;
        if (c && a == null) a = i * STEP;
        if (!c && a != null) out.push([a, i * STEP]), (a = null);
      }
      return out;
    }
    function chunkSig(c) {
      const i0 = Math.floor((c * CH) / STEP) - 3, i1 = Math.floor(((c + 1) * CH) / STEP) + 3;
      let n = 0, s = 0, g = 0;
      for (let i = i0; i <= i1; i++) if (raw[i]) n++, (s += raw[i].L + raw[i].R + (raw[i].cross ? 100 : 0));
      for (const sg of Signals.list()) if (sg.along > c * CH - 60 && sg.along < (c + 1) * CH + 60) g += Math.round(sg.along);
      // この区間の下の路面ができているか(標示は路面の高さにのせるので、できたら作り直す)
      let r = 0;
      for (let k = 0; k <= 2; k++) {
        const p = at(Math.min(route.length, (c + k / 2) * CH)), t = tl.get(keyAt(p.x, p.z));
        if (t && t.state === "ok") r |= 1 << k;
      }
      return n + ":" + Math.round(s * 4) + ":" + g + ":" + r;
    }
    function buildChunk(c) {
      const B = batch(), a0 = c * CH, a1 = a0 + CH;
      const sigs = Signals.list(), xs = crossings();
      const nearSig = (al, before, after) => sigs.some((s) => al > s.along - 6 - before && al < s.along + after);
      const inX = (al, m) => xs.some(([x0, x1]) => al > x0 - m && al < x1 + m);
      const idx = (al) => Math.round(al / STEP);
      // 自分の車線の真ん中(左が+)。せまい道は道の真ん中
      const laneC = (md) => {
        if (md.W < 5.5) return md.c;
        const half = md.W / 2, lanes = Math.max(1, Math.floor(half / 3));
        return md.c + half * (1 - 1 / (2 * lanes));
      };
      // 停止線: 左のふちから、センターラインまで(せまい道は道幅いっぱい)
      const stopLine = (al, md) => {
        const P = lat(al, md.c + md.W / 2 - 0.6), Q = lat(al, md.W >= 5.5 ? md.c + 0.2 : md.c - md.W / 2 + 0.6);
        B.band("stopln", P[0], P[1], Q[0], Q[1], 0.45, 3.6, 1, Math.round(al));
      };
      // 1) センターラインと車線の線
      for (let i = Math.ceil(a0 / STEP); i * STEP < a1; i++) {
        if (!okAt(i) || !okAt(i + 1)) continue;
        const ma = mid(i), mb = mid(i + 1), W = (ma.W + mb.W) / 2;
        if (W < 5.5) continue;
        const al = i * STEP, half = W / 2, lanes = Math.max(1, Math.floor(half / 3));
        // 片側2車線以上は実線。片側1車線は破線(4mおき)で、信号の手前30mは黄色の実線(はみ出し禁止)
        const yel = lanes < 2 && nearSig(al, 30, 0);
        if (lanes >= 2 || yel || i % 2 === 0) {
          const P = lat(al, ma.c), Q = lat(al + STEP, mb.c);
          B.band(yel ? "lineY" : i % 5 ? "line0" : "line1", P[0], P[1], Q[0], Q[1], 0.15, 3.6, 1, i);
        }
        if (lanes >= 2 && i % 4 < 2)
          for (let k = 1; k < lanes; k++)
            for (const sg of [-1, 1]) {
              const o = (sg * half * k) / lanes, P = lat(al, ma.c + o), Q = lat(al + STEP, mb.c + o);
              B.band("line0", P[0], P[1], Q[0], Q[1], 0.12, 3.6, 1, i + k * 7);
            }
      }
      // 2) 信号: 停止線(信号の6m手前 = 止まる位置)、横断歩道、手前に進行方向の矢印
      for (const s of sigs) {
        const st = s.along - 6;
        if (st < a0 || st >= a1) continue;
        const md = mid(idx(st)) || mid(idx(st) - 2) || mid(idx(st) - 4);
        if (!md) continue;
        stopLine(st, md);
        // 横断歩道は、交差点の面のデータがない所だけ(ある所は、区画のほうで入口に描いてある)
        if (!inX(st + 5, 9)) for (let o = md.c + md.W / 2 - 0.5; o > md.c - md.W / 2 + 0.3; o -= 0.9) {
          const P = lat(st + 3.2, o);
          B.quad(hash(Math.round(o * 9 + st)) < 0.6 ? "zebra0" : "zebra1", P[0], P[1], P[2], P[3], 0.45, 3, 1);
        }
        if (md.W >= 5.5)
          for (const [d, k] of [[10, 0], [34, 1]]) {
            const al = st - d, m2 = mid(idx(al));
            if (!m2 || m2.W < 5.5 || inX(al, 3)) continue;
            const two = hash(Math.round(s.along) + k * 5) < 0.5, P = lat(al, laneC(m2) + (two ? 0.3 : 0));
            B.quad(two ? "arrowSL" : "arrowS", P[0], P[1], P[2], P[3], two ? 1.5 : 0.9, 5, 1);
          }
      }
      // 3) 信号のない交差点: 自分がせまい道から広い道へ出る所に、停止線と「止まれ」
      for (const [x0, x1] of xs) {
        if (x0 < a0 || x0 >= a1 || x0 < 30) continue;
        if (sigs.some((s) => s.along > x0 - 25 && s.along < x1 + 25)) continue;
        const md = mid(idx(x0 - 6)) || mid(idx(x0 - 10));
        if (!md || md.W >= 7) continue;
        if (x1 - x0 < md.W && hash(Math.round(x0) * 17) > 0.55) continue;
        if (xs.some(([, y1]) => y1 <= x0 && y1 > x0 - 40)) continue; // 交差点が続く所は、最初の1つだけ
        // 交差点の入口の正確な位置(測定は4mおきなので、細かく探す)。入口に横断歩道がある道では、その手前に引く
        let e = x0;
        for (let a = x0 - STEP; a < x0; a += 0.25) {
          const p = at(a);
          if (kindAt(p.x, p.z) === 1) {
            e = a;
            break;
          }
        }
        const pz = at(e - 2), st = e - (kindAt(pz.x, pz.z) === 0 ? 5.9 : 1.0);
        stopLine(st, md);
        const P = lat(st - 4.6, laneC(md));
        B.quad("tomare", P[0], P[1], P[2], P[3], Math.min(1.2, md.W * 0.34), 5.2, 1);
      }
      // 4) 制限速度の数字(180mおき。交差点・信号の近くには書かない)
      for (let k = Math.ceil((a0 - 70) / 180); 70 + k * 180 < a1; k++) {
        const al = 70 + k * 180, i = idx(al), md = mid(i);
        if (al < 40 || !md || !okAt(i - 1) || !okAt(i) || !okAt(i + 1) || inX(al, 12) || nearSig(al, 45, 20)) continue;
        const P = lat(al, laneC(md));
        B.quad(md.W < 5.5 ? "n30" : md.W < 9 ? "n40" : "n50", P[0], P[1], P[2], P[3], Math.min(1.4, md.W * 0.36), 4.2, 1);
      }
      // 5) 自転車ナビマーク(120mおき)と、広い道の自転車ナビライン(青い矢羽根・10mおき)。走る位置のすぐ右に
      for (let al = Math.ceil(a0 / 10) * 10; al < a1; al += 10) {
        const r = ride(al), big = al % 120 === 40;
        if (al < 20 || al > route.length - 15 || !r || r.W < 2.6 || (r.W < 5.5 && !big)) continue;
        if (big ? inX(al, 8) || nearSig(al, 14, 8) : nearSig(al, 1.5, -5)) continue;
        const P = lat(al, r.off - (r.W >= 5.5 ? 0.4 : 0.1));
        if (big) B.quad("bike", P[0], P[1], P[2], P[3], 0.9, 3.2, 1);
        else B.quad("chev" + (hash(al * 3 + 1) < 0.6 ? 0 : 1), P[0], P[1], P[2], P[3], 0.75, 1.5, 1);
      }
      return whole(B.mesh(2));
    }
    function paintRoute(along) {
      const c0 = Math.max(0, Math.floor((along - 80) / CH)), c1 = Math.floor(Math.min(route.length, along + 460) / CH);
      let made = 0;
      for (let c = c0; c <= c1 && made < 2; c++) {
        const sig = chunkSig(c), ch = chunks.get(c);
        if (ch && ch.sig === sig) continue;
        if (ch && ch.mesh) scene.remove(ch.mesh), ch.mesh.geometry.dispose();
        const mesh = buildChunk(c);
        if (mesh) (mesh.visible = visible), scene.add(mesh);
        chunks.set(c, { sig, mesh });
        made++;
      }
      // 通り過ぎた区間は片づける
      for (const [c, ch] of chunks)
        if (c < c0 - 1 || c > c1 + 1) {
          if (ch.mesh) scene.remove(ch.mesh), ch.mesh.geometry.dispose();
          chunks.delete(c);
        }
    }
    // ---- 読み込み ----
    function startWorker() {
      if (worker) return;
      const me = document.querySelector('script[src*="js/city.js"]');
      const v = me && me.src.includes("?") ? "?" + me.src.split("?")[1] : "";
      worker = new Worker("js/plateau-worker.js" + v);
      worker.postMessage({ type: "init", route: { xy: route.xy, lat0: route.lat0, lon0: route.lon0, kx: route.kx, kz: route.kz }, clear: 3.5 });
      worker.onmessage = (e) => {
        const w = waiting.get(e.data.id);
        waiting.delete(e.data.id);
        if (w) w(e.data);
      };
    }
    // flag.soft: 「無い」と決まったわけではない失敗(通信の不調など)があった
    async function get(url, flag) {
      try {
        const c = await caches.open("city-roads-v1");
        const hit = await c.match(url);
        if (hit) return hit.status === 204 ? null : hit.arrayBuffer();
        const res = await fetch(url);
        if (res.status === 404 || res.status === 403) {
          c.put(url, new Response(null, { status: 204 })).catch(() => {});
          return null;
        }
        if (!res.ok) throw new Error(res.status);
        c.put(url, res.clone()).catch(() => {});
        return res.arrayBuffer();
      } catch (e) {
        const res = await fetch(url);
        if (!res.ok) return flag && (flag.soft = true), null;
        return res.arrayBuffer();
      }
    }
    function want(along) {
      if (!IDX.length) return;
      const need = new Map();
      const ahead = Math.min(2500, Math.max(typeof G3 !== "undefined" && G3.on() ? 750 : 500, (sim ? sim.v * sim.speedX : 7) * 18));
      for (let d = -100; d <= ahead; d += 150) {
        const p = at(along + d);
        const lat = route.lat0 - p.z / route.kz, lon = route.lon0 + p.x / route.kx;
        const cx = Math.floor(((lon + 180) / 360) * NT), cy = Math.floor(((1 - Math.asinh(Math.tan((lat * Math.PI) / 180)) / Math.PI) / 2) * NT);
        for (let dx = -1; dx <= 1; dx++)
          for (let dy = -1; dy <= 1; dy++) {
            const r = tileRect(cx + dx, cy + dy);
            const dist = Math.hypot(Math.max(r[0] - p.x, 0, p.x - r[2]), Math.max(r[1] - p.z, 0, p.z - r[3]));
            const key = cx + dx + ":" + (cy + dy);
            if (dist < 160 && (!need.has(key) || need.get(key) > dist + Math.max(0, d))) need.set(key, dist + Math.max(0, d));
          }
      }
      for (const key of need.keys()) {
        const t = tl.get(key);
        if (!t) tl.set(key, { state: "wait" }), queue.push(key);
        else if (t.state === "data" || (t.pre && (t.state === "wait" || t.state === "load"))) {
          // 先読み(道の形だけ)の区画: 形を読み終えていれば、見た目だけ作る。まだなら、先に読む
          t.pre = false;
          if (!queue.includes(key)) queue.push(key);
        } else if (t.state === "ok" && !t.group) {
          // 通り過ぎて片づけた区画に戻ってきた(遠くまで走ってからの「もう一度」など): 形は残してあるので、見た目だけ作り直す
          t.state = "data";
          t.t = performance.now();
          if (!queue.includes(key)) queue.push(key);
        }
      }
      queue = queue.filter((k) => {
        const t = tl.get(k);
        if (!need.has(k)) {
          if (t && t.state === "wait") tl.delete(k); // まだ読んでいない区画は、また要るときに読み直せるように忘れる
          return false;
        }
        return t && (t.state === "wait" || t.state === "data" || (t.state === "load" && !t.polys));
      });
      queue.sort((a, b) => need.get(a) - need.get(b));
      // 通り過ぎた区画の見た目は片づける(道幅の値は残す)
      const p0 = at(along);
      for (const [key, t] of tl) {
        if (!t.group || need.has(key)) continue;
        const r = t.rect;
        if (Math.hypot(Math.max(r[0] - p0.x, 0, p0.x - r[2]), Math.max(r[1] - p0.z, 0, p0.z - r[3])) > 700) {
          scene.remove(t.group);
          if (t.group.userData.surf) surfDrop(t.group.userData.surf.arr, t.group.userData.surf.keys);
          t.group.traverse((o) => (o.geometry && o.geometry.dispose(), o.isInstancedMesh && o.dispose()));
          t.group = null;
        }
      }
      // 道の形だけの先読み: 見た目(道の面・白線・道ばたの物)を作る範囲より先も、走る道ぞい(中心線の左右16m)の区画は、
      // 形と道幅だけ読んでおく(見た目は作らない)。建物の区画は 800m ほど先まで読むので、道の外の家を建ててよいかを、
      // 道の形がそろってから決められるように(nearReady)
      for (let d = ahead + 50; d <= ahead + 1000; d += 50) {
        const p = at(along + d);
        for (const s of [-16, 0, 16]) {
          const key = keyAt(p.x + p.tz * s, p.z - p.tx * s);
          if (!tl.has(key) && !(preFail.get(key) > performance.now())) tl.set(key, { state: "wait", pre: true }), preQ.push(key);
        }
      }
      pump();
    }
    // (x, z) を含む区画(z16)の名前
    function keyAt(x, z) {
      const lat = route.lat0 - z / route.kz, lon = route.lon0 + x / route.kx;
      return Math.floor(((lon + 180) / 360) * NT) + ":" + Math.floor(((1 - Math.asinh(Math.tan((lat * Math.PI) / 180)) / Math.PI) / 2) * NT);
    }
    // (x, z) を含む区画の道の形の読みこみの様子: "ok"(形を読めた。形の無い区画も)・"fail"・"wait"・"load"・undefined(読む予定がない)
    function stateAt(x, z) {
      const t = tl.get(keyAt(x, z));
      return !t ? undefined : t.polys ? "ok" : t.state;
    }
    const touching = (a, b) => !!a && a[0] <= b[2] + 40 && a[2] >= b[0] - 40 && a[1] <= b[3] + 40 && a[3] >= b[1] - 40; // となりどうし
    let born = 0; // 道の形を読み終えた順の番号
    // 読みこみは2つの係に分ける。形を読む係は通信を待つことが多く、見た目を作る係は計算が長いので、別々に進める。
    // となりの区画の形が先にそろうほど、ふちの縁石や道ばたの物が1回で正しく決まり、建物を建ててよいか(nearReady)も早く決まる
    let reading = 0, making = false, againT = 0;
    function pump() {
      read(), read(), make();
    }
    // 形を読む係: 走る道に近い区画から2つずつ。そのあと、先読みの区画
    async function read() {
      if (reading >= 2) return;
      let key = queue.find((k) => tl.get(k).state === "wait");
      while (key === undefined && preQ.length) {
        const k = preQ.shift(), t = tl.get(k);
        if (t && t.pre && t.state === "wait") key = k;
      }
      if (key === undefined) return;
      const t = tl.get(key);
      t.state = "load";
      reading++;
      try {
        await readPolys(key, t, slicer(3, 60));
        t.state = "data";
        t.t = performance.now();
      } catch (e) {
        if (t.pre) {
          // 先読みで読めなかった区画: 見た目を作るときに、もう一度読む。先読みは30秒あけてから
          tl.delete(key);
          preFail.set(key, performance.now() + 30000);
        } else {
          console.error("道を読めませんでした", e);
          fails++;
          t.state = "fail";
        }
      }
      reading--;
      pump();
    }
    // まわり8区画に、これから形を読む区画が残っていないか
    function around8(key) {
      const [x, y] = key.split(":").map(Number);
      for (let i = -1; i <= 1; i++)
        for (let j = -1; j <= 1; j++) {
          const t = tl.get(x + i + ":" + (y + j));
          if (t && !t.polys && (t.state === "wait" || t.state === "load")) return false;
        }
      return true;
    }
    // 見た目を作る係: 1区画ずつ、近い順に。まわりの形を読み終えた区画から作る(待つのは3秒まで)
    async function make() {
      if (making) return;
      const now = performance.now(), data = queue.filter((k) => tl.get(k).state === "data");
      const key = data.find((k) => now - tl.get(k).t > 3000 || around8(k));
      if (key === undefined) {
        if (data.length && !againT) againT = setTimeout(() => ((againT = 0), pump()), 500);
        return;
      }
      queue.splice(queue.indexOf(key), 1);
      const t = tl.get(key);
      t.state = "load";
      making = true;
      try {
        const rest = slicer(4, 60), b0 = born, g = await grow(buildTile(t.polys, t.rect), rest);
        rest.end();
        t.group = g;
        g.visible = visible;
        // 遠くの区画なので、GPU へは少しずつ送る(1コマにまとめて送ると、そのコマが遅れる)
        for (const ch of g.children) (ch.visible = false), reveal.push(ch);
        scene.add(g);
        t.state = "ok";
        // 作っている間に、となりの区画の道の形が届いていたら、この区画の道ばたの物も置き直す
        for (const t2 of tl.values()) if (t2 !== t && t2.born > b0 && touching(t2.rect, t.rect)) redo(key);
        Yard.dirty(t.rect); // 塀・門も、この区画の道の形を見て置き直す
        // となりの区画の道ばたの物は、この区画の道の形を知らずに置かれている(区画のふちの交差点・横切る道の上に
        // 立っていることがある)。この区画にかかる所の物を、あとで1区画ずつ置き直す
        for (const [k2, t2] of tl) if (t2 !== t && t2.state === "ok" && t2.group && touching(t2.rect, t.rect)) redo(k2);
      } catch (e) {
        console.error("道を作れませんでした", e);
        fails++;
        t.state = "fail";
      }
      making = false;
      pump();
    }
    // 区画(z16)の道の形を読む(保存した形があればそれを、なければ元データから)。道路の面を足して、道幅を測り直す
    async function readPolys(key, t, rest) {
      const [x, y] = key.split(":").map(Number);
      const lat = latOf(y + 0.5), lon = lonOf(x + 0.5);
      const srcs = [];
      for (const c of IDX)
        for (const [u, b, mz, lod] of [[c[2], c[3], c[4], 2], [c[5], c[6], c[7], 1]]) {
          if (!u || !b || lon < b[0] - 0.01 || lon > b[2] + 0.01 || lat < b[1] - 0.01 || lat > b[3] + 0.01) continue;
          if (mz && mz < Z) continue;
          srcs.push({ url: u.replace("{z}", Z).replace("{x}", x).replace("{y}", y), lod });
        }
      let polys = [];
      if (srcs.length) {
        startWorker();
        const ask = (msg, tr) =>
          new Promise((res) => {
            const id = Math.random();
            waiting.set(id, res);
            worker.postMessage(Object.assign(msg, { id }), tr || []);
          });
        // 保存してある道の形があれば、それを読むだけ
        const skey = ["r", Saved.proj(), Saved.hash(srcs.map((q) => q.lod + q.url).join("|"))].join("|");
        let d = await ask({ type: "load", kind: "mvt", key: skey });
        if (!d || d.miss || d.error || !d.polys) {
          const bufs = [], flag = {};
          for (const q of srcs) {
            const buf = await get(q.url, flag);
            if (buf) bufs.push({ buf, lod: q.lod });
          }
          // 元データが無い区画も、空の結果として保存する(次から問い合わせない)。通信の不調で取れなかったときは保存しない
          d = await ask({ type: "mvt", bufs, z: Z, x, y, key: flag.soft ? null : skey }, bufs.map((b) => b.buf));
        }
        if (d.error) throw new Error(d.error);
        d.saved ? Saved.stat.rHit++ : Saved.stat.rNew++;
        polys = d.polys;
      }
      for (const p of polys) addPoly(p), rest.due() && (await rest());
      t.rect = tileRect(x, y);
      Land.touch(t.rect, true); // 地面の印(側溝を描く道か)も、この道の形を見て決める
      await measureRect(t.rect, rest);
      t.polys = polys; // (道幅を測り終えてから。stateAt が "ok" になる)
      t.born = ++born;
    }
    function update(along, dt) {
      refurnStep(riding() ? share(2) : 30);
      if ((paintT += dt) > 1.2) (paintT = 0), paintRoute(along);
    }
    return {
      want,
      update,
      ride,
      edge,
      forget,
      plantTrees,
      kindAt,
      mats,
      groundTex: () => (mats(), GT),
      // 走り出す前に描いておく見本: 自販機(数が少ないので、走っている途中で初めて見えた瞬間に、影の描き方が新しく作られていた)
      samples: () => [[propMats().vendBody, "c"]],
      // ルート上の交差点の区間 [始まり, 終わり](m)
      crossings,
      stateAt,
      // (x, z) の道が街に出たか(読む予定のない所・読めなかった所は、待っても出ないので true)
      shown(x, z) {
        const t = visible && tl.get(keyAt(x, z));
        return !t || (t.group ? !unseen(t.group) : t.state === "fail");
      },
      left: () => queue.length + (making ? 1 : 0),
      refurnLeft: () => refurn.size + (rj ? 1 : 0),
      fails: () => fails,
      setVisible(v) {
        visible = v;
        for (const t of tl.values()) if (t.group) t.group.visible = v;
        for (const ch of chunks.values()) if (ch.mesh) ch.mesh.visible = v;
      },
      // (x, z) を含む区画の、道の形が読めているか(形が1つでもある区画だけ)
      covered(x, z) {
        for (const t of tl.values()) if (t.state === "ok" && t.polys && t.polys.length && t.rect && x >= t.rect[0] && x <= t.rect[2] && z >= t.rect[1] && z <= t.rect[3]) return true;
        return false;
      },
    };
  })();

  // ---------- 道ばたの物を置ける所か(電柱・街灯・標識・自販機・植木・木・店・信号の柱など、すべてこの判定を使う) ----------
  // 「車道の上か」を、手に入るすべての道の形で調べる:
  //   1) PLATEAU の道路の面(車道・交差点・歩道と区別のない道路の面。ルートに無い道も、交差点も)
  //   2) 地図タイルの道の線(すべての車の通る道。PLATEAU に無い道や、まだ読めていない所のため)
  //   3) 走っているルートの車道(測った本当の幅で)
  // 置く物の半径 r だけ余裕をみて、まわり8方向の点も調べる。車道の上なら、道の外へ押し出すか、道に沿って少しずらし、
  // それでも置けなければ置かない(数はなるべく減らさない)
  const Curb = (() => {
    const osm = new Map(); // 地図タイルの区画 → 車の通る道の線のマス目(16m)
    const C = 16;
    async function addOsm(key, data, rest) {
      const g = new Map(), bb = [1e9, 1e9, -1e9, -1e9];
      for (const e of (data && data.r) || []) {
        if (rest.due()) await rest();
        const [, kind, ll, tunnel, lv] = e;
        const w = ROAD_W[kind];
        if (tunnel || lv > 0 || kind === "rail" || !w || w <= 3 || kind === "pedestrian" || kind === "track") continue;
        const pts = [];
        for (let i = 0; i < ll.length; i += 2) pts.push(project(ll[i], ll[i + 1]));
        for (const q of pts) (bb[0] = Math.min(bb[0], q[0])), (bb[1] = Math.min(bb[1], q[1])), (bb[2] = Math.max(bb[2], q[0])), (bb[3] = Math.max(bb[3], q[1]));
        for (let i = 0; i + 1 < pts.length; i++) {
          const a = pts[i], b = pts[i + 1], s = [a[0], a[1], b[0], b[1], w / 2], m = w / 2 + 3;
          for (let x = Math.floor((Math.min(a[0], b[0]) - m) / C); x <= Math.floor((Math.max(a[0], b[0]) + m) / C); x++)
            for (let z = Math.floor((Math.min(a[1], b[1]) - m) / C); z <= Math.floor((Math.max(a[1], b[1]) + m) / C); z++) {
              const k = gk(x, z);
              let l = g.get(k);
              if (!l) g.set(k, (l = []));
              l.push(s);
            }
        }
      }
      osm.set(key, g);
      if (bb[0] < bb[2]) Yard.dirty(bb); // 先に置いた塀・門も、この道の線を見て置き直す
    }
    const dropOsm = (key) => osm.delete(key);
    const segD = (x, z, ax, az, bx, bz) => {
      const vx = bx - ax, vz = bz - az, L = vx * vx + vz * vz, t = L ? Math.max(0, Math.min(1, ((x - ax) * vx + (z - az) * vz) / L)) : 0;
      const dx = x - ax - vx * t, dz = z - az - vz * t;
      return Math.sqrt(dx * dx + dz * dz);
    };
    // 地図タイルの道の線から: 車道の半分の幅 × k + r より近いか
    function osmCar(x, z, r, k) {
      const ck = gk(Math.floor(x / C), Math.floor(z / C));
      for (const g of osm.values()) {
        const l = g.get(ck);
        if (!l) continue;
        for (let i = 0; i < l.length; i++) {
          const s = l[i];
          if (segD(x, z, s[0], s[1], s[2], s[3]) < s[4] * k + r) return true;
        }
      }
      return false;
    }
    // ルートの車道(測った幅。左が+)の上か
    function routeCar(x, z, r) {
      if (!route || !route.grid) return false;
      const best = routeProj(x, z);
      if (!best || best.d > 25) return false;
      const w = Roads.ride(best.al);
      const lo = w ? w.off + 0.9 - Math.min(w.W, 14) : -3, hi = w ? w.off + 0.9 : 3; // (交差点で測った幅が広すぎる所は、14mまで)
      return best.lat > lo - r && best.lat < hi + r;
    }
    const isCarK = (k) => k === 0 || k === 1 || k === 4;
    const DX = [1, -1, 0, 0, 0.707, -0.707, 0.707, -0.707], DZ = [0, 0, 1, -1, 0.707, 0.707, -0.707, -0.707]; // まわり8方向(2つずつ、反対の向き)
    const gapCar = (x, z, dx, dz, r) => isCarK(Roads.kindAt(x + dx * (r + 0.6), z + dz * (r + 0.6))) || isCarK(Roads.kindAt(x + dx * (r + 1.3), z + dz * (r + 1.3)));
    // (x, z) に半径 r の物を置くと、車道にかかるか
    function onCar(x, z, r = 0.3) {
      const k0 = Roads.kindAt(x, z);
      if (isCarK(k0)) return true;
      if (r > 0) for (let i = 0; i < 8; i++) if (isCarK(Roads.kindAt(x + DX[i] * r, z + DZ[i] * r))) return true;
      // 道の形どうしのすき間(交差点のつなぎ目など): 反対どうしの両側に、すぐ車道がある
      if (k0 === -1) for (let i = 0; i < 8; i += 2) if (gapCar(x, z, DX[i], DZ[i], r) && gapCar(x, z, -DX[i], -DZ[i], r)) return true;
      // PLATEAU の形がある所では、それを正しいとする。地図の線(位置は数mずれることがあり、幅は道の種類からの見積もり)は、
      // PLATEAU に無い道を見つけるためだけに、線のすぐ近くだけを使う(歩道や道ばたの物まで動かさないように)
      const pl = Roads.covered(x, z);
      if (k0 !== 2 && k0 !== 3 && osmCar(x, z, r, pl ? 0.2 : 1)) return true;
      // ルートの幅は PLATEAU の形から測った値(交差点や駅前では、横の道や広場まで入って広すぎることがある)。
      // 形がある所では上の判定で足りるので、形がまだ無い所だけ使う
      return !pl && routeCar(x, z, r);
    }
    // (x, z) の近くで置ける所を探す。まず外向き(ox, oz)へ out m まで押し出し、だめなら道の向き(ex, ez)に前後へずらす。
    // 見つからなければ null
    function spot(x, z, ox, oz, ex, ez, r = 0.3, out = 1.5) {
      for (const s of [0, 1.2, -1.2, 2.4, -2.4, 3.6, -3.6])
        for (let d = 0; d <= out + 1e-6; d += 0.3) {
          const px = x + ox * d + ex * s, pz = z + oz * d + ez * s;
          if (!onCar(px, pz, r)) return [px, pz, d, s];
        }
      return null;
    }
    return { addOsm, dropOsm, onCar, spot, osmCar, routeCar };
  })();
  // ---------- 戸建ての前の塀・門・生け垣 ----------
  // 建物の輪郭(凸包。ワーカーの foot)から、道に向いた辺を探して、その前(敷地のふち)にブロック塀・フェンス・生け垣と、
  // 門柱(灯りと表札)・門扉を置く。車の出入りする所(駐車場)と門は、すき間をあける。
  // 道の形は画面側にしかないので、ここで調べる。車道・歩道・走るルートの上(道ばたの物と同じ Curb の判定)と、ほかの建物には置かない。
  // 道の形が後から届いたら(Yard.dirty)、その辺りを置き直す。作るのは1コマに少しずつ(画面を止めない)
  const Yard = (() => {
    const C = 20, grid = new Map(), owners = new Map(), queue = [], gates = [];
    let job = null;
    const ck = (x, z) => gk(Math.floor(x / C), Math.floor(z / C));
    // 凸包の中か(r: 外へ r m まで中とみなす)
    function inHull(h, x, z, r) {
      const b = h.box;
      if (x < b[0] - r || x > b[2] + r || z < b[1] - r || z > b[3] + r) return false;
      const p = h.p;
      for (let i = 0; i < p.length; i++) {
        const a = p[i], q = p[(i + 1) % p.length], ex = q[0] - a[0], ez = q[1] - a[1];
        if (ex * (z - a[1]) - ez * (x - a[0]) < -r * Math.hypot(ex, ez)) return false;
      }
      return true;
    }
    // ほかの建物(見えている物だけ)にかかるか。self: 調べない建物
    function blocked(x, z, r, self) {
      for (const h of grid.get(ck(x, z)) || []) if (h !== self && h.o.parent.visible && inHull(h, x, z, r)) return true;
      return false;
    }
    // 道の上か: 車道(Curb.onCar)・歩道や島(PLATEAU の道の形)・走るルートの車道と歩道のぶん
    function road(x, z, r) {
      const k = Roads.kindAt(x, z);
      return k === 2 || k === 3 || Curb.onCar(x, z, r) || Curb.routeCar(x, z, r + 2.6);
    }
    function parse(foot, o) {
      const list = [];
      for (let i = 0; i + 4 <= foot.length; ) {
        const n = foot[i + 3], p = [];
        let x0 = 1e9, z0 = 1e9, x1 = -1e9, z1 = -1e9;
        for (let k = 0; k < n; k++) {
          const x = foot[i + 4 + k * 2], z = foot[i + 5 + k * 2];
          p.push([x, z]);
          (x0 = Math.min(x0, x)), (x1 = Math.max(x1, x)), (z0 = Math.min(z0, z)), (z1 = Math.max(z1, z));
        }
        list.push({ yard: foot[i], y0: foot[i + 1], seed: foot[i + 2], p, box: [x0, z0, x1, z1], o });
        i += 4 + n * 2;
      }
      return list;
    }
    const cells = (h, fn) => {
      for (let x = Math.floor((h.box[0] - 1) / C); x <= Math.floor((h.box[2] + 1) / C); x++) for (let z = Math.floor((h.box[1] - 1) / C); z <= Math.floor((h.box[3] + 1) / C); z++) fn(gk(x, z));
    };
    // parent: 置く先(見えないときは、その建物は無いものとする)。abs: 高さを地面から取る(地図の建物)
    function attach(key, foot, parent, abs) {
      detach(key);
      const o = { key, parent, abs, group: null };
      o.list = parse(foot || [], o);
      if (!o.list.length) return;
      let x0 = 1e9, z0 = 1e9, x1 = -1e9, z1 = -1e9;
      for (const h of o.list) {
        (x0 = Math.min(x0, h.box[0])), (z0 = Math.min(z0, h.box[1])), (x1 = Math.max(x1, h.box[2])), (z1 = Math.max(z1, h.box[3]));
        cells(h, (k) => {
          let l = grid.get(k);
          if (!l) grid.set(k, (l = []));
          l.push(h);
        });
      }
      o.rect = [x0, z0, x1, z1];
      owners.set(key, o);
      queue.push(o);
    }
    function clearMesh(o) {
      if (!o.group) return;
      o.parent.remove(o.group);
      o.group.traverse((m) => (m.geometry && m.geometry.dispose(), m.isInstancedMesh && m.dispose()));
      o.group = null;
    }
    function detach(key) {
      const o = owners.get(key);
      if (!o) return;
      owners.delete(key);
      clearMesh(o);
      for (const h of o.list)
        cells(h, (k) => {
          const l = grid.get(k);
          if (!l) return;
          const i = l.indexOf(h);
          if (i >= 0) l.splice(i, 1);
          if (!l.length) grid.delete(k);
        });
      const qi = queue.indexOf(o);
      if (qi >= 0) queue.splice(qi, 1);
      if (job && job.o === o) job = null;
    }
    // 道の形が届いた範囲 [x0, z0, x1, z1] の塀を、置き直す
    function dirty(r) {
      for (const o of owners.values())
        if (o.rect[0] < r[2] + 20 && o.rect[2] > r[0] - 20 && o.rect[1] < r[3] + 20 && o.rect[3] > r[1] - 20) {
          // 作っている途中なら、作り終えてからもう一度
          if (job && job.o === o) o.redo = true;
          else if (!queue.includes(o)) (o.again = !!o.group || o.again), (o.t = performance.now()), queue.push(o);
        }
    }
    // 次に作る物。置き直しは、これから作る道の区画が残っている間は待つ(道の区画ができるたびに置き直すと、何度も作り直すことになる)。長くても8秒
    function nextJob() {
      const busy = Roads.left() > 0, now = performance.now();
      const i = queue.findIndex((o) => !busy || !o.again || now - o.t > 8000);
      return i < 0 ? null : queue.splice(i, 1)[0];
    }
    const BLK = [[158, 156, 150], [178, 170, 156], [138, 136, 132], [196, 186, 166]], FEN = [[84, 70, 58], [176, 180, 184], [46, 46, 48]], HED = [[50, 82, 40], [62, 94, 46], [44, 72, 38]];
    // 1軒ぶん。out: 部品の15個の数の並び(ワーカーの inst と同じ)
    function house(h, out) {
      const P = h.p, n = P.length, s = h.seed, si = Math.floor(s * 1e6);
      if (s < 0.12) return; // 塀のない家(前が開いている)
      let cx = 0, cz = 0;
      for (const q of P) (cx += q[0]), (cz += q[1]);
      (cx /= n), (cz /= n);
      // 道に向いた辺: 外へまっすぐ進んで、ほかの建物に当たらずに道に出る辺のうち、道がいちばん近いもの(2か所から調べる)
      let best = null;
      for (let i = 0; i < n; i++) {
        const a = P[i], b = P[(i + 1) % n], L = Math.hypot(b[0] - a[0], b[1] - a[1]);
        if (L < 3) continue;
        const ex = (b[0] - a[0]) / L, ez = (b[1] - a[1]) / L, nx = ez, nz = -ex;
        let D0 = 1e9, D1 = 0;
        for (const f of [0.25, 0.75]) {
          const sx = a[0] + ex * L * f, sz = a[1] + ez * L * f;
          let hit = 1e9;
          for (let d = 0.5; d < 9.6; d += 1) {
            const x = sx + nx * d, z = sz + nz * d;
            if (blocked(x, z, 0, h)) break;
            if (road(x, z, 0)) {
              hit = d;
              for (let e = d - 0.25; e > d - 1 && e > 0; e -= 0.25) if (road(sx + nx * e, sz + nz * e, 0)) hit = e;
              break;
            }
          }
          (D0 = Math.min(D0, hit)), (D1 = Math.max(D1, hit));
        }
        if (D0 < 1.6 || D1 > 9.6) continue;
        if (!best || D0 < best.D) best = { a, L, ex, ez, nx, nz, D: D0 };
      }
      if (!best) return;
      const { a, L, ex, ez, nx, nz, D } = best, dw = D - 0.4;
      const put = (kit, t, d, y, sx, sy, sz, c, rx, rz) => {
        const x = a[0] + ex * t + nx * d, z = a[1] + ez * t + nz * d, yy = h.o.abs ? H(x, z) - 0.08 : h.y0 - 0.06;
        // 色は見た目の色(sRGB)のまま渡す(部品の材質が、描く色に直す)
        out.push(kit, x, yy + y, z, Math.atan2(rx == null ? nx : rx, rz == null ? nz : rz), sx, sy, sz, c[0] / 255, c[1] / 255, c[2] / 255, cx, yy, cz, 0);
      };
      const free = (t, d, r) => {
        const x = a[0] + ex * t + nx * d, z = a[1] + ez * t + nz * d;
        return !road(x, z, r) && !blocked(x, z, r, null);
      };
      // 塀の線(辺から dw 外)の上で、置ける所を 0.4m ごとに調べる。家の角より少し外まで(となりとの境)
      const ext = 0.4 + hash(si + 3) * 1.4, ST = 0.4, ok = [];
      for (let t = -ext; t <= L + ext + 1e-6; t += ST) ok.push(free(t, dw, 0.22));
      // 門と駐車場の場所(すき間)
      const s2 = hash(si + 7), s3 = hash(si + 11), s4 = hash(si + 13), gaps = [];
      let td = null;
      if (L + ext * 2 >= 7.5 && s3 < 0.7) (td = s4 < 0.5 ? 1.5 : L - 1.5), gaps.push([td - 1.4, td + 1.4]);
      let te = L * (0.3 + 0.4 * s2);
      if (td != null && Math.abs(te - td) < 2.4) te = td < L / 2 ? Math.min(L - 0.7, td + 2.5) : Math.max(0.7, td - 2.5);
      const gw = 1.0;
      gaps.push([te - gw / 2 - 0.25, te + gw / 2 + 0.25]); // 門(門柱のぶんも)
      const inGap = (t) => gaps.some(([g0, g1]) => t > g0 && t < g1);
      // 種類: 0=ブロック塀 1=低いブロック+フェンス 2=低いブロック+生け垣 3=高めのブロック塀(色ちがい)
      const kind = s < 0.55 ? 0 : s < 0.74 ? 1 : s < 0.92 ? 2 : 3;
      const bc = kind === 3 ? BLK[3] : BLK[Math.floor(s2 * 3)], th = 0.12, hw = kind === 3 ? 1.35 : 0.95 + s3 * 0.25;
      const fc = FEN[Math.floor(s4 * FEN.length)], gc = HED[Math.floor(s3 * HED.length)];
      const seg = (t0, t1) => {
        const len = t1 - t0, tm = (t0 + t1) / 2;
        if (len < 0.3) return;
        if (kind === 0 || kind === 3) {
          put(KIT.BLOCK, tm, dw - th / 2, 0, len, hw, th, bc);
          put(KIT.BOX6, tm, dw - th / 2 - 0.02, hw, len + 0.02, 0.05, th + 0.04, [190, 188, 182]); // 笠木
        } else {
          put(KIT.BLOCK, tm, dw - th / 2, 0, len, 0.45, th, bc);
          if (kind === 1) {
            put(KIT.BARS, tm, dw - 0.02, 0.45, len, 0.75, 0.04, fc); // アルミのフェンス
            put(KIT.BOX6, tm, dw - 0.03, 1.18, len, 0.04, 0.06, fc);
          } else put(KIT.HEDGE, tm, dw - 0.64, 0.25, len, 0.95 + s4 * 0.45, 0.56, gc); // 生け垣(低いブロックの内側)
        }
      };
      // 区間の端が家の角より外なら、家の方へ曲げる(となりとの境の塀)
      const ret = (t) => {
        for (let d = 0.2; d <= dw - 0.1; d += ST) if (!free(t, d, 0.18)) return;
        if (kind === 2) put(KIT.HEDGE, t - 0.25, (0.2 + dw) / 2, 0, dw - 0.3, 1.1, 0.5, gc, ex, ez);
        else put(KIT.BLOCK, t - th / 2, (0.2 + dw) / 2, 0, dw - 0.2, kind === 1 ? 0.45 : hw, th, bc, ex, ez);
      };
      // 置ける所が続く区間ごとに塀を立てる
      let r0 = null;
      const N = ok.length;
      for (let i = 0; i <= N; i++) {
        const t = -ext + i * ST, good = i < N && ok[i] && !inGap(t);
        if (good && r0 == null) r0 = t;
        if (!good && r0 != null) {
          const t1 = t - ST;
          seg(Math.max(-ext, r0 - ST / 2), Math.min(L + ext, t1 + ST / 2));
          if (r0 <= -ext + 1e-6 && ext > 0.6) ret(-ext + 0.06);
          if (t1 >= L + ext - ST - 1e-6 && ext > 0.6) ret(L + ext - 0.06);
          r0 = null;
        }
      }
      // 門: 門柱(両側。片方に灯り・表札・インターホン)と門扉(アルミの格子)。門の所が置けるときだけ
      if (free(te - gw / 2 - 0.2, dw, 0.25) && free(te + gw / 2 + 0.2, dw, 0.25) && free(te, dw, 0.25)) {
        const pc = kind === 3 ? BLK[3] : s4 < 0.4 ? [92, 88, 84] : bc, ph = 1.3, sg0 = s2 < 0.5 ? -1 : 1;
        for (const sg of [-1, 1]) {
          const tp = te + sg * (gw / 2 + 0.2);
          put(KIT.BLOCK, tp, dw - 0.2, 0, 0.4, ph, 0.4, pc);
          put(KIT.BOX6, tp, dw - 0.22, ph, 0.46, 0.06, 0.44, [204, 202, 196]);
        }
        const tl = te + sg0 * (gw / 2 + 0.2);
        put(KIT.EBOX, tl, dw + 0.2, ph - 0.36, 0.16, 0.2, 0.06, [255, 232, 184]); // 門灯
        put(KIT.BOX, tl, dw + 0.2, ph - 0.72, 0.26, 0.12, 0.02, [222, 214, 196]); // 表札(文字なし)
        put(KIT.BOX, tl + sg0 * 0.1, dw + 0.2, 0.62, 0.1, 0.15, 0.03, [70, 72, 76]); // インターホン
        put(KIT.BARS, te, dw - 0.02, 0.06, gw, 1.0, 0.04, fc); // 門扉
        if (gates.length < 4000) gates.push([a[0] + ex * te + nx * dw, a[1] + ez * te + nz * dw, nx, nz, h.o]); // (調べる用: 門の場所)
        put(KIT.BOX6, te, dw - 0.03, 1.06, gw, 0.04, 0.06, fc);
        put(KIT.BOX6, te, dw - 0.03, 0.04, gw, 0.04, 0.06, fc);
      }
      // 駐車場: 車止めだけ置く(塀のすき間が車の出入り口とわかるように)
      if (td != null && free(td, 1.4, 0.3)) for (const o of [-0.7, 0.7]) put(KIT.BOX6, td + o, 1.4, 0, 0.5, 0.1, 0.14, [176, 174, 168]);
    }
    // 1コマに ms ミリ秒まで進める
    function update(ms = 2.5) {
      if (!job && !queue.length) return;
      const t0 = performance.now();
      ms = riding() ? Math.max(0.3, Math.min(share(ms), share(6) - Perf.busy)) : 12;
      do {
        if (!job) {
          const o = nextJob();
          if (!o) break;
          job = { o, i: 0, out: [] };
        }
        const { o } = job;
        for (; job.i < o.list.length && performance.now() - t0 < ms; job.i++) if (o.list[job.i].yard) house(o.list[job.i], job.out);
        if (job.i < o.list.length) break;
        // 部品を並べ、見えるかどうかも決まったら、前の塀と入れかえる(決まる前に入れかえると、塀がいったん消える)
        if (job.out.length && !job.km) (job.km = Kit.add(new Float32Array(job.out), o.again, o.parent)), (job.t = t0);
        if (job.km && !Kit.ready(job.km) && t0 - job.t < 3000) break;
        clearMesh(o);
        if (job.out.length) {
          const g = new (T().Group)();
          g.userData.yard = true;
          // 建物の形を1コマに少しずつ見せている途中なら、そのあとに見せる(建物より先に塀だけが出ないように)
          if (!o.again) (g.visible = false), reveal.push(g);
          g.add(job.km);
          o.group = g;
          o.parent.add(g);
        }
        job = null;
        if (o.redo) (o.redo = false), (o.again = true), (o.t = performance.now()), queue.push(o);
      } while (performance.now() - t0 < ms);
      Perf.span("塀を置く", performance.now() - t0, true);
    }
    return { attach, detach, dirty, update, left: () => queue.length + (job ? 1 : 0), gates: () => gates.filter((g) => owners.get(g[4].key) === g[4]) };
  })();
  // ルートの帯(走る位置にそって細く)。もとの値(道幅・掘り下げ)が変わった所だけを、1コマに少しずつ作り直し、できたらまとめて差し替える。
  // (前は 2.5秒ごとに、道の始まりから終わりまで全部を一度に作り直していて、そのたびに画面が止まった)
  const Strip = (() => {
    const SP = 1.5; // 1.5mごと(角の丸みがなめらかに見えるように)
    let n = 0, pt = null, attr = null, i0 = 0, i1 = -1, w0 = 1e9, w1 = -1; // i0〜i1: これから計算する点 / w0〜w1: 計算が済んで、まだ絵に入れていない点
    function init() {
      const THREE = T(), geo = new THREE.BufferGeometry();
      n = Math.ceil(route.length / SP);
      pt = new Float64Array((n + 1) * 3);
      attr = new THREE.BufferAttribute(new Float32Array(n * 18), 3);
      geo.setAttribute("position", attr);
      geo.boundingSphere = new THREE.Sphere(new THREE.Vector3(), 1e9); // いつも描く(道の始まりから終わりまでの1本)
      (i0 = 0), (i1 = n), (w0 = 1e9), (w1 = -1);
      return geo;
    }
    // 道のり a0〜a1(m)の値が変わった
    function dirty(a0, a1) {
      if (!attr) return;
      const k0 = Math.max(0, Math.floor(a0 / SP)), k1 = Math.min(n, Math.ceil(a1 / SP));
      if (k1 >= k0) i1 < i0 ? ((i0 = k0), (i1 = k1)) : ((i0 = Math.min(i0, k0)), (i1 = Math.max(i1, k1)));
    }
    function step(ms) {
      if (!attr || i1 < i0) return;
      const t0 = performance.now();
      w0 = Math.min(w0, i0);
      while (i0 <= i1) {
        const al = Math.min(route.length, i0 * SP), r = rideAt(al), p = lane(al, r ? r.off : 0), o = i0 * 3; // 自分が走る線と同じ(角は丸める)
        pt[o] = p.x;
        pt[o + 1] = H(p.x, p.z) + 0.072; // 路面(約+6.5cm)のすぐ上
        pt[o + 2] = p.z;
        w1 = Math.max(w1, i0++);
        if (!(i0 & 7) && performance.now() - t0 > ms) return void (Perf.busy += performance.now() - t0);
      }
      // できた: 変わった点の、前後の面を書きかえる
      const A = attr.array, k0 = Math.max(1, w0), k1 = Math.min(n, w1 + 1);
      for (let k = k0; k <= k1; k++) {
        const a = k * 3 - 3, x0 = pt[a], y0 = pt[a + 1], z0 = pt[a + 2], x = pt[a + 3], y = pt[a + 4], z = pt[a + 5];
        const dx = x - x0, dz = z - z0, L = Math.hypot(dx, dz) || 1, nx = (-dz / L) * 0.32, nz = (dx / L) * 0.32;
        let o = (k - 1) * 18;
        const put = (X, Y, Z) => ((A[o++] = X), (A[o++] = Y), (A[o++] = Z));
        put(x0 - nx, y0, z0 - nz), put(x - nx, y, z - nz), put(x + nx, y, z + nz), put(x0 - nx, y0, z0 - nz), put(x + nx, y, z + nz), put(x0 + nx, y0, z0 + nz);
      }
      // GPU へ送るのは、書きかえた所だけ。前の分がまだ送られていなければ(描いていない間に2回変わったとき)、合わせて送る
      const u = attr.updateRange;
      let e0 = (k0 - 1) * 18, e1 = k1 * 18;
      if (u.count > 0) (e0 = Math.min(e0, u.offset)), (e1 = Math.max(e1, u.offset + u.count));
      if (k1 >= k0) (u.offset = e0), (u.count = e1 - e0), (attr.needsUpdate = true);
      (w0 = 1e9), (w1 = -1);
      Perf.busy += performance.now() - t0;
    }
    return { init, dirty, step, left: () => Math.max(0, i1 - i0 + 1), arr: () => attr && attr.array };
  })();
  // 走る線のもとになる値(道幅・掘り下げ)が、道のり a0〜a1(m)の所で変わった: 覚えてある値のうち、影響が届く範囲だけを捨てる。
  // 届く範囲: 走る線は前後64mまでのデータを見て(rideGap)、その1つずつが、前後24mの点の、そのまた前後24mの道幅から決まる
  function rideChanged(a0, a1) {
    Roads.forget(a0 - 52, a1 + 52);
    Traffic.forget(a0, a1);
    (a0 -= 124), (a1 += 124);
    cvForget(a0, a1);
    Strip.dirty(a0, a1);
  }
  // 地面の高さ(出発地点=0)
  const H = (x, z) => Terrain.h(x, z);

  // ---------- 街の人(歩行者とほかの自転車の人): 本物の人体モデル ----------
  // ガレージと同じ Microsoft Rocketbox のモデル(MITライセンス)を使う。普段着の "Wood_Male_01"(整備士)と、サイクルウェアの "Sports_Male_01"(乗り手)。
  // 歩く・こぐ姿勢の計算は重いので、1周期を 24コマに分けて、骨の行列だけを先に作っておく。描くときは、前後のコマの行列を混ぜる(何コマの画面でも、なめらかに動く)。
  // (前は、24コマの頂点を全部焼き込んで差し替えていたので、1秒に 24枚ほどのパラパラ絵に見えた。使うメモリーも、いまは ずっと少ない)
  // 服の色・帽子・ひげ・髪は、テクスチャを塗り分けた版を作って使い回す。コマ作りと塗り分けは、1コマに少しずつ進める
  // 女の人・子ども・お年寄りも、同じ Rocketbox のモデル(MIT)を使う(assets/people/)。男の人の2体がそろってから、あとから読み込んで足していく
  const Crowd = (() => {
    const N_WALK = 24, N_PEDAL = 24, STRIDE = 1.22; // 1周期のコマ数・歩く1周期で進む距離(m)
    let THREE = null, started = false, ready = false, srcM = null, srcR = null, pumping = false;
    const anims = {}, mats = {}, jobs = [], allMats = [];
    // 足すモデル: h 身長(m)、cm 元のモデルの身長(cm)。kinds: 作っておく歩き方。mama: ママチャリに乗る
    const EXTRA = {
      f05: { h: 1.59, cm: 173.6, sex: "f", kinds: ["walk", "phone", "carry", "lead"], mama: true }, // ジャケットとジーンズ
      f02: { h: 1.6, cm: 173.1, sex: "f", kinds: ["walk", "phone", "carry", "lead"], mama: true }, // ブラウスとスカート
      bf3: { h: 1.6, cm: 174.3, sex: "f", kinds: ["walk", "phone", "carry"] }, // スカートのスーツ
      bf2: { h: 1.52, cm: 172.9, sex: "f", old: true, kinds: ["old", "oldR"] }, // お年寄り(女・めがね)
      m03: { h: 1.65, cm: 180.6, sex: "m", old: true, kinds: ["old", "oldR"] }, // お年寄り(男・白髪)
      cm1: { h: 1.42, cm: 143.4, kid: true, kinds: ["walk", "held", "sit"] }, // 男の子
      cf1: { h: 1.4, cm: 143.1, kid: true, kinds: ["walk", "held", "sit"] }, // 女の子
    };
    const X = {}; // key → { rg, tex, kit, anims, mats, ready }
    // 形をまとめる(頂点の色つき)。parts: [{ geo, m, c }]
    function merge(parts) {
      const pos = [], nor = [], col = [], cc = new THREE.Color();
      for (const pt of parts) {
        const g = pt.geo.index ? pt.geo.toNonIndexed() : pt.geo.clone();
        if (pt.m) g.applyMatrix4(pt.m);
        const a = g.attributes.position, n = g.attributes.normal;
        cc.set(pt.c == null ? 0xffffff : pt.c).convertSRGBToLinear();
        for (let k = 0; k < a.count; k++) pos.push(a.getX(k), a.getY(k), a.getZ(k)), nor.push(n.getX(k), n.getY(k), n.getZ(k)), col.push(cc.r, cc.g, cc.b);
        g.dispose();
      }
      const out = new THREE.BufferGeometry();
      out.setAttribute("position", new THREE.Float32BufferAttribute(pos, 3));
      out.setAttribute("normal", new THREE.Float32BufferAttribute(nor, 3));
      out.setAttribute("color", new THREE.Float32BufferAttribute(col, 3));
      return out;
    }
    let nightK = 0;
    // ---- 読み込み ----
    function load() {
      if (started || !window.GLTFLoader) return;
      started = true;
      THREE = T();
      const tl = new THREE.TextureLoader();
      const img = (u) => new Promise((ok, ng) => tl.load(u, (t) => ok(t), undefined, ng));
      const glb = (u) => new Promise((ok, ng) => new window.GLTFLoader().load(u, ok, undefined, ng));
      Promise.all([glb("assets/mechanic/mechanic.glb"), glb("assets/rider/rider.glb"), img("assets/mechanic/body_color.jpg"), img("assets/mechanic/head_color.jpg"), img("assets/mechanic/body_normal.jpg"), img("assets/mechanic/head_normal.jpg"), img("assets/rider/body_color.jpg"), img("assets/rider/head_color.jpg"), img("assets/rider/body_normal.jpg"), img("assets/rider/head_normal.jpg")])
        .then(([gm, gr, mb, mh, mbn, mhn, rb, rh, rbn, rhn]) => {
          srcM = rigOf(gm.scene);
          srcR = rigOf(gr.scene);
          srcM.tex = { body: mb, head: mh, bodyN: mbn, headN: mhn };
          srcR.tex = { body: rb, head: rh, bodyN: rbn, headN: rhn };
          const men = plan();
          jobs.push(() => {
            ready = true;
            men();
            loadExtra(img, glb);
          });
          pump();
        })
        .catch((e) => console.warn("crowd", e && e.message));
    }
    // 女の人・子ども・お年寄りのモデルを、1体ずつ読み込んで、コマを作る(届いた順)
    function loadExtra(img, glb) {
      for (const key of Object.keys(EXTRA)) {
        const b = "assets/people/" + key + "/", e = EXTRA[key];
        const opt = (u) => img(u).catch(() => null);
        Promise.all([glb(b + "model.glb"), img(b + "body_color.jpg"), img(b + "head_color.jpg"), img(b + "body_normal.jpg"), img(b + "head_normal.jpg"), img(b + "mask.png"), e.kid ? null : opt(b + "opacity.webp"), key === "bf2" ? opt(b + "glasses.webp") : null])
          .then(([g, bo, he, bn, hn, mk, op, gl]) => {
            const rg = rigOf(g.scene, e.h, e.cm);
            rg.tex = { body: bo, head: he, bodyN: bn, headN: hn, mask: mk, hair: op, glasses: gl };
            X[key] = { key, e, rg, anims: {}, mats: {}, ready: false };
            planExtra(X[key]);
            jobs.push(() => (X[key].ready = true));
            planCheer(X[key].anims, X[key].K, [rg], e.old ? ["clap", "wave"] : CHEER, { k: X[key].k, ka: rg.rest.R_Foot.p.y / srcM.rest.R_Foot.p.y });
            pump();
          })
          .catch((er) => console.warn("crowd", key, er && er.message));
      }
    }
    // 1コマに使う時間(ms)を決めて、仕事を少しずつ進める
    function pump() {
      if (pumping || !jobs.length) return;
      pumping = true;
      const t0 = performance.now(), ms = riding() ? Math.min(share(4), share(6) - Perf.busy) : 4;
      try {
        do jobs.shift()();
        while (jobs.length && performance.now() - t0 < ms);
      } catch (e) {
        // 作れなければ、いままでの簡単な形のまま
        console.warn("crowd", e && e.message);
        jobs.length = 0;
      }
      pumping = false;
      Perf.busy += performance.now() - t0;
      if (!jobs.length || pumpT) return;
      const go = () => {
        if (!pumpT) return;
        clearTimeout(pumpT);
        (pumpT = 0), pump();
      };
      pumpT = setTimeout(go, riding() ? 80 : 0);
      if (riding()) requestAnimationFrame(go); // 走っている間は、1コマに1回だけ
    }
    let pumpT = 0;
    // ---- 骨組み ----
    // 前が +x・上が +y・右が +z、単位 m、足の裏が y=0 になるように置く(交通の車や人と同じ向き)
    // h: 身長(m)、cm: 元のモデルの身長(cm)
    function rigOf(scene, h = 1.72, cm = 181) {
      const P = new THREE.Group();
      P.add(scene);
      P.rotation.y = Math.PI / 2; // モデルは +z が前
      const s = h / cm;
      P.scale.setScalar(s);
      P.updateMatrixWorld(true);
      const B = {};
      scene.traverse((o) => o.isBone && (B[o.name.replace(/^Bip0\d_/, "")] = o));
      const rest = {};
      for (const k of Object.keys(B)) rest[k] = { p: B[k].getWorldPosition(new THREE.Vector3()), q: B[k].getWorldQuaternion(new THREE.Quaternion()), lq: B[k].quaternion.clone(), lp: B[k].position.clone(), M: B[k].matrixWorld.clone() };
      const meshes = [];
      scene.traverse((o) => o.isSkinnedMesh && meshes.push(o));
      const len = (a, b) => rest[a].p.distanceTo(rest[b].p);
      // 左右: z の符号(モデルの左は -z に来る)
      const side = { R: Math.sign(rest.R_Thigh.p.z), L: Math.sign(rest.L_Thigh.p.z) };
      return { P, B, rest, meshes, side, leg: [len("R_Thigh", "R_Calf"), len("R_Calf", "R_Foot")], arm: [len("R_UpperArm", "R_Forearm"), len("R_Forearm", "R_Hand")] };
    }
    const V3 = (x, y, z) => new THREE.Vector3(x, y, z);
    const Z = () => V3(0, 0, 1);
    // 主軸 a と目印 h から、向き(クォータニオン)を作る
    function basis(a, h) {
      const x = a.clone().normalize(), z = new THREE.Vector3().crossVectors(x, h);
      if (z.lengthSq() < 1e-8) z.crossVectors(x, V3(0, 1, 0.01));
      z.normalize();
      const y = new THREE.Vector3().crossVectors(z, x);
      return new THREE.Quaternion().setFromRotationMatrix(new THREE.Matrix4().makeBasis(x, y, z));
    }
    // 骨の世界での向きを Q にする(親はもう決まっている)
    function setWQ(rg, name, Q) {
      const b = rg.B[name];
      const pq = b.parent.getWorldQuaternion(new THREE.Quaternion());
      b.quaternion.copy(pq.invert().multiply(Q));
      b.updateMatrixWorld(true);
    }
    // 基準の姿勢から、世界で R だけ回す
    const rotW = (rg, name, R) => setWQ(rg, name, R.clone().multiply(rg.rest[name].q));
    // 骨を、基準の向き(restDir, restHint)から(dir, hint)へ向ける
    function aim(rg, name, restDir, restHint, dir, hint) {
      const R = basis(dir, hint).multiply(basis(restDir, restHint).invert());
      rotW(rg, name, R);
    }
    const wp = (rg, n) => rg.B[n].getWorldPosition(new THREE.Vector3());
    const rdir = (rg, a, b) => rg.rest[b].p.clone().sub(rg.rest[a].p);
    // 2本の骨の届く位置(ひざ・ひじ)。pole の向きへ曲げる
    function ik(A, T0, L1, L2, pole) {
      const d = T0.clone().sub(A), dist = Math.min(d.length(), L1 + L2 - 0.001), dn = d.normalize();
      const al = (L1 * L1 - L2 * L2 + dist * dist) / (2 * dist), h = Math.sqrt(Math.max(0, L1 * L1 - al * al));
      const n = pole.clone().addScaledVector(dn, -pole.dot(dn)).normalize();
      return { K: A.clone().addScaledVector(dn, al).addScaledVector(n, h), E: A.clone().addScaledVector(dn, dist) };
    }
    const qAx = (ax, a) => new THREE.Quaternion().setFromAxisAngle(ax, a);
    // 姿勢をつける。o: { hip: 腰の中心, lean: 前傾(rad), yaw: 腰のひねり, head: 頭の前傾, feet: {R,L: {A: 足首, p: つま先の上がり}}, hands: {R,L: {W: 手首の位置 | swing, pole}}, grip: 指の曲げ }
    function pose(rg, o) {
      const r = rg.rest;
      for (const k of Object.keys(rg.B)) rg.B[k].quaternion.copy(r[k].lq), rg.B[k].position.copy(r[k].lp);
      rg.P.updateMatrixWorld(true);
      const yaw = o.yaw || 0, lean = o.lean || 0;
      // 腰
      const pel = rg.B.Pelvis;
      const hip0 = r.R_Thigh.p.clone().add(r.L_Thigh.p).multiplyScalar(0.5);
      const pw = o.hip.clone().add(r.Pelvis.p).sub(hip0);
      pel.position.copy(pel.parent.worldToLocal(pw));
      pel.updateMatrixWorld(true);
      const Ry = (a) => qAx(V3(0, 1, 0), a), Rz = (a) => qAx(Z(), -a); // Rz: 前へ倒す
      rotW(rg, "Pelvis", Ry(yaw).multiply(Rz(lean * 0.55)));
      rotW(rg, "Spine", Ry(yaw * 0.6).multiply(Rz(lean * 0.8)));
      rotW(rg, "Spine1", Ry(yaw * 0.1).multiply(Rz(lean * 0.95)));
      rotW(rg, "Spine2", Ry(-yaw * 0.5).multiply(Rz(lean * 1.02)));
      const Rs2 = Ry(-yaw * 0.5).multiply(Rz(lean * 1.02));
      const nk = o.neck != null ? o.neck : lean * 0.7, hd = o.head != null ? o.head : 0;
      rotW(rg, "Neck", Ry(-yaw * 0.6).multiply(Rz(nk)));
      rotW(rg, "Head", Ry(-yaw * 0.6 + (o.look || 0)).multiply(Rz(hd)));
      for (const sd of ["R", "L"]) rotW(rg, sd + "_Clavicle", Rs2.clone().multiply(Rz(o.shrug ? -o.shrug : 0)));
      // 脚
      for (const sd of ["R", "L"]) {
        const f = o.feet[sd], H = wp(rg, sd + "_Thigh");
        const { K, E } = ik(H, f.A, rg.leg[0], rg.leg[1], f.pole || V3(1, 0, 0));
        aim(rg, sd + "_Thigh", rdir(rg, sd + "_Thigh", sd + "_Calf"), Z(), K.clone().sub(H), Z());
        aim(rg, sd + "_Calf", rdir(rg, sd + "_Calf", sd + "_Foot"), Z(), E.clone().sub(K), Z());
        const fd = rdir(rg, sd + "_Foot", sd + "_Toe0").applyAxisAngle(V3(0, 1, 0), (f.yaw || 0) + yaw * 0.3).applyAxisAngle(Z(), f.p || 0);
        aim(rg, sd + "_Foot", rdir(rg, sd + "_Foot", sd + "_Toe0"), Z(), fd, Z());
        rotW(rg, sd + "_Toe0", qAx(Z(), Math.max(f.toe != null ? f.toe : f.p || 0, 0)));
      }
      // 腕
      for (const sd of ["R", "L"]) {
        const h = o.hands[sd], S = wp(rg, sd + "_UpperArm");
        let Wt = h.W;
        if (!Wt) {
          // 振る腕: 肩から下へ、前後に sw(rad) 振る。ひじは前へ曲げる
          const zs = rg.side[sd];
          const up = V3(Math.sin(h.swing) * 0.98, -Math.cos(h.swing), zs * 0.12).normalize();
          const E0 = S.clone().addScaledVector(up, rg.arm[0]);
          const fa = h.swing + (h.bend != null ? h.bend : 0.25 + Math.max(0, h.swing) * 0.6);
          Wt = E0.clone().addScaledVector(V3(Math.sin(fa), -Math.cos(fa), zs * 0.06).normalize(), rg.arm[1]);
        }
        const { K: E, E: Hd } = ik(S, Wt, rg.arm[0], rg.arm[1], h.pole || V3(-0.3, -0.2, rg.side[sd] * 0.6));
        const u = E.clone().sub(S).normalize(), f = Hd.clone().sub(E).normalize();
        let hu = f.clone().addScaledVector(u, -u.dot(f)), hf = u.clone().addScaledVector(f, -f.dot(u)).negate();
        if (hu.lengthSq() < 1e-4) (hu = V3(1, 0, 0)), (hf = hu.clone());
        aim(rg, sd + "_UpperArm", rdir(rg, sd + "_UpperArm", sd + "_Forearm"), V3(1, 0, 0), u, hu);
        aim(rg, sd + "_Forearm", rdir(rg, sd + "_Forearm", sd + "_Hand"), V3(1, 0, 0), f, hf);
        const hdir = h.hdir || f;
        aim(rg, sd + "_Hand", rdir(rg, sd + "_Forearm", sd + "_Hand"), V3(1, 0, 0), hdir, hf);
        const g = h.grip != null ? h.grip : 0.3;
        for (let i = 0; i <= 4; i++)
          for (const j of ["", "1", "2"]) {
            const fb = rg.B[`${sd}_Finger${i}${j}`];
            if (!fb) continue;
            fb.quaternion.copy(r[`${sd}_Finger${i}${j}`].lq).multiply(qAx(Z(), i === 0 ? g * 0.4 : g * (j === "" ? 0.9 : 1)));
          }
      }
      rg.P.updateMatrixWorld(true);
    }
    // ---- 1人ぶんの体: 形(キット)と、混ぜた骨の行列。acc: 体につける小物 ----
    // K: キット、st: 髪型、ml: 材質
    function bodyOf(K, st, ml) {
      const sk = new THREE.Skeleton(K.bones, K.inv);
      sk.update = () => {}; // 行列は setPose が書く
      sk.computeBoneTexture();
      const mesh = new THREE.SkinnedMesh(K.geos[st], ml);
      mesh.bindMode = "detached"; // 行列は、この人の座標のまま
      mesh.bind(sk, new THREE.Matrix4());
      mesh.castShadow = true;
      return mesh;
    }
    // 動き A の f コマ目(小数)の形にする。w: 立ち止まりのコマ(A.n 番目)を混ぜる割合(0〜1)
    // 前後の4コマを通る曲線(Catmull-Rom)でつなぐ(2コマをまっすぐつなぐと、コマの所で動く速さが急に変わる)
    function setPose(mesh, acc, A, f, w = 0) {
      const n = A.n, k = Math.floor(f), t = f - k, F = A.frames, fr = (i) => F[(i + n) % n] || F[0], a = fr(k - 1), b = fr(k), c = fr(k + 1), d = fr(k + 2), e = (w > 0 && F[n]) || b, g = 1 - w;
      const wa = g * t * (t * (1 - t / 2) - 0.5), wb = g * (1 + t * t * (1.5 * t - 2.5)), wc = g * t * (0.5 + t * (2 - 1.5 * t)), wd = g * t * t * (t - 1) * 0.5;
      const mix = (o, A, B, C, D, E) => {
        for (let i = 0; i < A.length; i++) o[i] = A[i] * wa + B[i] * wb + C[i] * wc + D[i] * wd + E[i] * w;
      };
      const sk = mesh.skeleton;
      mix(sk.boneMatrices, a.B, b.B, c.B, d.B, e.B);
      if (sk.boneTexture) sk.boneTexture.needsUpdate = true;
      for (const { m, bone } of acc) mix(m.matrix.elements, a.att[bone].elements, b.att[bone].elements, c.att[bone].elements, d.att[bone].elements, e.att[bone].elements), (m.matrixWorldNeedsUpdate = true);
    }
    // 街からいなくなった人の、その人だけの物(小物の形・骨の行列の絵)を捨てる
    function drop(obj) {
      obj.traverse((o) => {
        if (o.userData.own) o.geometry.dispose();
        if (o.isSkinnedMesh && o.skeleton) o.skeleton.dispose();
      });
    }
    // 形の組(キット): 使う部品(材質の名前で選ぶ)から、頂点の組と、髪型ごとの三角形の並びを作る
    // parts: [{ rg, mat: /正規表現/, slot: 材質の番号, style: 髪型の名前 | null(全部に入る), drop: 除く三角形, move: 頂点の位置を直す(基準の姿勢の座標), two: 表も裏も描く板 }]
    function kit(parts) {
      // 髪の房・めがねは、同じ場所に表用と裏用の三角形が2枚重なっていて、裏用は頂点の向きがこわれている(黒いすじに見えていた)。両面を描くので、2枚目は使わない
      const met = new Set();
      const twin = (p, L) => {
        const k = L.map((i) => [p.getX(i), p.getY(i), p.getZ(i)].map((q) => q.toFixed(2)).join()).sort().join("|");
        return met.has(k) || !met.add(k);
      };
      const vsets = new Map(); // mesh(位置を共有する最初のもの) → { mesh, verts: [], map: Map }
      const byAttr = new Map();
      const styles = {};
      const seen = new Set();
      for (const pt of parts)
        for (const sm of pt.rg.meshes) {
          if (!pt.mat.test(sm.material.name)) continue;
          const pa = sm.geometry.attributes.position;
          if (!byAttr.has(pa)) {
            const vs = { mesh: sm, verts: [], map: new Map(), move: pt.move };
            byAttr.set(pa, vs);
            vsets.set(sm, vs);
          }
          const vs = byAttr.get(pa), ix = sm.geometry.index.array;
          // 同じ三角形の並びが2回入っているモデルがあるので、1回だけにする
          const key = pa.count + ":" + ix.length + ":" + ix[0] + "," + ix[1] + "," + ix[ix.length - 1] + ":" + (pt.style || "");
          if (seen.has(key)) continue;
          seen.add(key);
          const list = [];
          for (let k = 0; k < ix.length; k += 3) {
            if (pt.drop && pt.drop(sm, ix[k], ix[k + 1], ix[k + 2])) continue;
            if (pt.two && twin(pa, [ix[k], ix[k + 1], ix[k + 2]])) continue;
            for (let q = 0; q < 3; q++) {
              const i = ix[k + q];
              if (!vs.map.has(i)) vs.map.set(i, -1), vs.verts.push(i);
              list.push(i);
            }
          }
          for (const st of pt.style ? [pt.style] : ["*"]) {
            (styles[st] = styles[st] || []).push({ vs, list, slot: pt.slot, uvAttr: sm.geometry.attributes.uv });
          }
        }
      // 頂点の通し番号と、値(位置・向き・絵の場所・動かす骨と重み)。骨は、使う物だけに番号をつけ直す
      const sets = [...vsets.values()], count = sets.reduce((n, vs) => n + vs.verts.length, 0);
      const pos = new Float32Array(count * 3), nor = new Float32Array(count * 3), uv = new Float32Array(count * 2), si = new Uint16Array(count * 4), sw = new Float32Array(count * 4);
      const tv = new THREE.Vector3();
      let o = 0, nb = 0;
      for (const vs of sets) {
        const at = vs.mesh.geometry.attributes, P = at.position.array, N = at.normal.array, U = at.uv, J = at.skinIndex.array, Wa = at.skinWeight, W = Wa.array, re = new Map();
        const wk = Wa.normalized ? 1 / (W instanceof Uint8Array ? 255 : W instanceof Uint16Array ? 65535 : 1) : 1;
        (vs.b0 = nb), (vs.use = []);
        for (const i of vs.verts) {
          for (let k = 0; k < 3; k++) (pos[o * 3 + k] = P[i * 3 + k]), (nor[o * 3 + k] = N[i * 3 + k]);
          if (vs.move) (tv.fromArray(pos, o * 3).applyMatrix4(vs.mesh.matrixWorld), vs.move(tv), tv.applyMatrix4(vs.mv || (vs.mv = vs.mesh.matrixWorld.clone().invert())).toArray(pos, o * 3));
          (uv[o * 2] = U.getX(i)), (uv[o * 2 + 1] = U.getY(i));
          for (let k = 0; k < 4; k++) {
            const w = W[i * 4 + k] * wk, j = J[i * 4 + k];
            if (!w) continue;
            if (!re.has(j)) re.set(j, nb++), vs.use.push(j);
            (si[o * 4 + k] = re.get(j)), (sw[o * 4 + k] = w);
          }
          vs.map.set(i, o++);
        }
      }
      // 髪型ごとの三角形(材質の番号ごとにまとめる)
      const at = { position: new THREE.BufferAttribute(pos, 3), normal: new THREE.BufferAttribute(nor, 3), uv: new THREE.BufferAttribute(uv, 2), skinIndex: new THREE.BufferAttribute(si, 4), skinWeight: new THREE.BufferAttribute(sw, 4) };
      const geos = {}, ball = new THREE.Sphere(V3(0, 0.95, 0), 1.45); // 体が入る球(画面の外にいるかの判定に使う。頂点の値は、骨で動かす前のものなので、自分で決める)
      const names = Object.keys(styles).filter((s) => s !== "*");
      for (const st of names.length ? names : ["*"]) {
        const ps = (styles["*"] || []).concat(st === "*" ? [] : styles[st]);
        ps.sort((a, b) => a.slot - b.slot);
        const arr = [], groups = [];
        for (const p of ps) {
          const g0 = arr.length;
          for (const i of p.list) arr.push(p.vs.map.get(i));
          const last = groups[groups.length - 1];
          if (last && last.slot === p.slot) last.count += arr.length - g0;
          else groups.push({ start: g0, count: arr.length - g0, slot: p.slot });
        }
        const g = (geos[st] = new THREE.BufferGeometry());
        for (const k in at) g.setAttribute(k, at[k]);
        g.setIndex(new THREE.BufferAttribute(count > 65535 ? new Uint32Array(arr) : new Uint16Array(arr), 1));
        for (const gr of groups) g.addGroup(gr.start, gr.count, gr.slot);
        g.boundingSphere = ball;
      }
      // (Skeleton に渡す骨は、数だけ合わせた空の物。行列は setPose が直接書く)
      const none = new THREE.Bone(), one = new THREE.Matrix4();
      return { sets, nb, geos, bones: new Array(nb).fill(none), inv: new Array(nb).fill(one) };
    }
    // ---- かばんと、そのひも ----
    // ひもは、基準の姿勢の胴を平面で切り、切り口に糸を巻いた形(凸包)にそわせた帯。体と同じ骨で動くので、体がねじれても離れない
    // K.bag = { side 肩かけかばんを置く所, back 背負うかばんを置く所, sling 肩かけのひもの形, packs 背負うかばんのひも2本の形 }
    function bagsOf(K, rg, thin) {
      const g0 = Object.values(K.geos)[0], vs = K.sets[0], m = vs.verts.length, ix = g0.index.array.filter((q, i, a) => a[i - (i % 3)] < m), r = rg.rest;
      const at = (n) => g0.attributes[n].array, si = at("skinIndex"), sw = at("skinWeight"), MW = vs.mesh.matrixWorld, inv = MW.clone().invert(), nM = new THREE.Matrix3().getNormalMatrix(MW);
      // 胴の頂点だけを使う(腕・首・頭は除く)。ももの骨は腰の骨として数える(ひもは、脚にはついていかない)
      const nm = vs.use.map((j) => vs.mesh.skeleton.bones[j].name.replace(/^Bip0\d_/, "")), pel = nm.indexOf("Pelvis");
      const good = nm.map((q) => /^(Pelvis|Spine\d?|[RL]_(Clavicle|Thigh))$/.test(q)), to = nm.map((q, i) => (/Thigh/.test(q) ? pel : i));
      const W = new Float32Array(m * 3), Nw = new Float32Array(m * 3), ok = [], on = new Uint8Array(m), v = new THREE.Vector3();
      for (let i = 0; i < m; i++) {
        let w = 0;
        for (let k = 0; k < 4; k++) if (good[si[i * 4 + k]]) w += sw[i * 4 + k];
        v.fromArray(at("position"), i * 3).applyMatrix4(MW).toArray(W, i * 3);
        v.fromArray(at("normal"), i * 3).applyMatrix3(nM).normalize().toArray(Nw, i * 3);
        if (w > 0.6) ok.push(i), (on[i] = 1);
      }
      // 条件に合う頂点のうち、f がいちばん大きい所
      const far = (f, c) => {
        let b = -1e9, p = V3(0, 0, 0);
        for (const i of ok) if (c(v.fromArray(W, i * 3)) && f(v) > b) (b = f(v)), p.copy(v);
        return { b, p };
      };
      const h = r.Neck.p.y / 1.445, zs = Math.abs(r.L_UpperArm.p.z), top = (z) => far((p) => p.y, (p) => Math.abs(p.z - z) < 0.014 * h && Math.abs(p.x + 0.02 * h) < 0.05 * h).b;
      // 平面(点 P・向き N)で切った輪を帯にする。more: ひもの両はし(かばんの角。この間は、かばんに隠れるので作らない)、wd: 幅、tk: 厚み、low: これより下の体は使わない
      const loop = (P, N, more, wd, tk, low = 0) => {
        const E1 = new THREE.Vector3().crossVectors(Math.abs(N.y) < 0.9 ? V3(0, 1, 0) : V3(1, 0, 0), N).normalize(), E2 = new THREE.Vector3().crossVectors(N, E1);
        const d = new Float32Array(m), q = more.map((p) => [v.copy(p).sub(P).dot(E1), v.dot(E2)]), a = V3(0, 0, 0), b = V3(0, 0, 0), gap = new THREE.Line3(...more);
        for (const i of ok) d[i] = v.fromArray(W, i * 3).sub(P).dot(N);
        for (let k = 0; k < ix.length; k += 3) {
          if ([0, 1, 2].some((e) => !on[ix[k + e]] || W[ix[k + e] * 3 + 1] < low)) continue;
          for (let e = 0; e < 3; e++) {
            const i = ix[k + e], j = ix[k + ((e + 1) % 3)];
            if (d[i] * d[j] < 0) a.fromArray(W, i * 3).lerp(b.fromArray(W, j * 3), d[i] / (d[i] - d[j])).sub(P), q.push([a.dot(E1), a.dot(E2)]);
          }
        }
        q.sort((s, t) => s[0] - t[0] || s[1] - t[1]);
        const half = (L) => {
          const H = [];
          for (const p of L) {
            for (let n; (n = H.length) > 1 && (H[n - 1][0] - H[n - 2][0]) * (p[1] - H[n - 2][1]) - (H[n - 1][1] - H[n - 2][1]) * (p[0] - H[n - 2][0]) <= 0; ) H.pop();
            H.push(p);
          }
          return H.slice(0, -1);
        };
        const H = half(q).concat(half(q.slice().reverse())), at2 = (p) => P.clone().addScaledVector(E1, p[0]).addScaledVector(E2, p[1]);
        // 同じ間隔の点にする
        let L = 0;
        const seg = H.map((p, i) => ((p = [p, H[(i + 1) % H.length]]), (L += p[2] = Math.hypot(p[1][0] - p[0][0], p[1][1] - p[0][1])), p));
        const n = Math.round(L / 0.016), C = [];
        for (let i = 0, k = 0, s0 = 0; i < n; i++) {
          const s = (i / n) * L;
          while (s0 + seg[k][2] < s) s0 += seg[k++][2];
          const [p0, p1, l] = seg[k], t = (s - s0) / l;
          C.push({ p: at2([p0[0] + (p1[0] - p0[0]) * t, p0[1] + (p1[1] - p0[1]) * t]) });
        }
        // 角をならす
        for (let k = 0; k < 3; k++) C.map((c, i) => c.p.clone().multiplyScalar(2).add(C[(i + 1) % n].p).add(C[(i + n - 1) % n].p).multiplyScalar(0.25)).forEach((p, i) => (C[i].p = p));
        // 向き(体の面の向きに合わせる)と、骨の重み(近い頂点5つの平均)
        C.forEach((c, i) => {
          c.t = C[(i + 1) % n].p.clone().sub(C[(i + n - 1) % n].p).normalize();
          const near = [], o = new THREE.Vector3().crossVectors(c.t, N), bn = V3(0, 0, 0), w = new Map();
          for (const j of ok) {
            const D = (W[j * 3] - c.p.x) ** 2 + (W[j * 3 + 1] - c.p.y) ** 2 + (W[j * 3 + 2] - c.p.z) ** 2;
            if (near.length < 5 || D < near[4][0]) near.push([D, j]), near.sort((s, t) => s[0] - t[0]), near.length > 5 && near.pop();
          }
          for (const [D, j] of near) {
            const e = 1 / (D + 1e-4);
            bn.addScaledVector(v.fromArray(Nw, j * 3), e);
            for (let k = 0; k < 4; k++) if (sw[j * 4 + k] && good[si[j * 4 + k]]) w.set(to[si[j * 4 + k]], (w.get(to[si[j * 4 + k]]) || 0) + e * sw[j * 4 + k]);
          }
          const lie = near[0][0] < 0.0004 ? 0.65 : 0;
          c.n = o.multiplyScalar(1 - lie).addScaledVector(bn.normalize(), lie);
          c.w = [...w].sort((s, t) => t[1] - s[1]).slice(0, 4);
        });
        const nn = C.map((c, i) => [-2, -1, 0, 1, 2].reduce((s, k) => s.add(C[(i + k + n) % n].n), V3(0, 0, 0)));
        C.forEach((c, i) => ((c.n = nn[i].addScaledVector(c.t, -nn[i].dot(c.t)).normalize()), (c.b = new THREE.Vector3().crossVectors(c.n, c.t)), (c.on = v.copy(c.p).sub(gap.closestPointToPoint(c.p, true, a)).length() > 0.004)));
        // 切れ目のすぐあとから並べる
        const s0 = Math.max(0, C.findIndex((c, i) => c.on && !C[(i + n - 1) % n].on)), run = [];
        for (let i = 0; i < n && C[(s0 + i) % n].on; i++) run.push(C[(s0 + i) % n]);
        // 上の面と、左右のふち
        const o = { p: [], n: [], j: [], w: [], x: [] };
        for (const [u0, h0, u1, h1, nx] of [[-1, 1, 1, 1, 0], [-1, 0, -1, 1, -1], [1, 1, 1, 0, 1]])
          run.forEach((c, i) => {
            const b0 = o.p.length / 3;
            for (const [u, hh] of [[u0, h0], [u1, h1]]) {
              o.p.push(...v.copy(c.p).addScaledVector(c.b, (u * wd) / 2).addScaledVector(c.n, hh ? 0.004 + tk : -0.006).applyMatrix4(inv).toArray());
              o.n.push(...v.copy(nx ? c.b : c.n).multiplyScalar(nx || 1).transformDirection(inv).toArray());
              const T = c.w.reduce((s, q) => s + q[1], 0);
              for (let k = 0; k < 4; k++) o.j.push(c.w[k] ? c.w[k][0] : 0), o.w.push(c.w[k] ? c.w[k][1] / T : 0);
            }
            if (i + 1 < run.length) o.x.push(b0, b0 + 2, b0 + 1, b0 + 1, b0 + 2, b0 + 3);
          });
        return o;
      };
      const geo = (L) => {
        const g = new THREE.BufferGeometry(), x = [];
        let n = 0;
        for (const o of L) (x.push(...o.x.map((i) => i + n)), (n += o.p.length / 3));
        const put = (k, a, c) => g.setAttribute(k, new THREE.BufferAttribute(a, c));
        put("position", new Float32Array(L.flatMap((o) => o.p)), 3), put("normal", new Float32Array(L.flatMap((o) => o.n)), 3);
        put("skinIndex", new Uint16Array(L.flatMap((o) => o.j)), 4), put("skinWeight", new Float32Array(L.flatMap((o) => o.w)), 4);
        g.setIndex(x);
        g.boundingSphere = g0.boundingSphere;
        return g;
      };
      const R = rg.side.R, M = () => new THREE.Matrix4(), B = (K.bag = { h }), L = [];
      // リュック: 肩の高さ yt・背中の位置 x0・ひもの位置(肩で z0、わきの下 ya で za)
      const z0 = 0.62 * zs, yt = top(z0), ya = yt - 0.36 * h;
      let x0 = 0, za = 0;
      const pack = (sd) => {
        const zAt = (y) => sd * (z0 + ((za - z0) * (yt - y)) / (yt - ya)), pt = (y, d) => V3(x0 - d, y, zAt(y));
        L.push(loop(V3(0, yt, sd * z0), new THREE.Vector3().crossVectors(V3(1, 0, 0), V3(0, ya - yt, sd * (za - z0))).normalize(), [pt(yt - 0.14 * h, 0.045), pt(yt - 0.4 * h, -0.004)], 0.042 * h, 0.009, ya - 0.01 * h));
      };
      // 重いので3つに分けて返す(1つずつ別のコマで行う)
      return [
        // 肩かけ: 右の腰の後ろに置き、ひもは左の肩へ。胸と背中をななめに通る
        () => {
          const u = V3(-0.72, 0, 0.69 * R).normalize(), eh = new THREE.Vector3().crossVectors(V3(0, 1, 0), u), yb = r.R_Thigh.p.y - 0.005 * h;
          const hip = far((p) => p.dot(u), (p) => Math.abs(p.y - yb) < 0.09 * h), c0 = eh.clone().multiplyScalar(hip.p.dot(eh)).addScaledVector(u, hip.b + 0.03 * h).setY(yb);
          B.side = M().makeBasis(eh, V3(0, 1, 0), u).setPosition(c0).multiply(M().makeScale(h, h, h));
          const zA = -R * 0.6 * zs, A = V3(-0.02 * h, top(zA), zA), c1 = V3(-0.11, 0.08, 0).applyMatrix4(B.side), c2 = V3(0.11, 0.08, 0).applyMatrix4(B.side);
          B.sling = geo([loop(A, new THREE.Vector3().crossVectors(c1.clone().sub(A), c2.clone().sub(A)).normalize(), [c1, c2], (thin ? 0.013 : 0.024) * h, 0.002)]);
        },
        // 背負うかばん: ひも2本は、肩からわきの下を通って、かばんの下へ
        () => {
          x0 = -far((p) => -p.x, (p) => Math.abs(p.z) < 0.1 * h && p.y < yt - 0.08 * h && p.y > yt - 0.42 * h).b;
          B.back = M().compose(V3(x0, yt - 0.07 * h, 0), new THREE.Quaternion(), V3(h, h, h));
          za = far((p) => Math.abs(p.z), (p) => Math.abs(p.y - ya) < 0.03 * h && Math.abs(p.x) < 0.06 * h).b + 0.002;
          pack(1);
        },
        () => (pack(-1), (B.packs = geo(L))),
      ];
    }
    // かばんとひもを、その人に付ける。kind: "side" 肩かけ / "pack" リュック / "ran" ランドセル
    // (ひもの材質にも、白い1点の絵を付ける。絵がないと、影の描き方がもう1種類いることになり、その人が出た瞬間に作られて引っかかる)
    const bandM = {};
    let dot = null;
    function bandMat(c) {
      if (!dot) (dot = new THREE.DataTexture(new Uint8Array([255, 255, 255, 255]), 1, 1)).needsUpdate = true;
      return bandM[c] || (bandM[c] = new THREE.MeshStandardMaterial({ map: dot, color: new THREE.Color(c).convertSRGBToLinear(), roughness: 0.75, metalness: 0 }));
    }
    function wear(K, mesh, add, kind, c) {
      add(kind === "side" ? P.shoulder(c, K) : kind === "pack" ? P.backpack(c, K) : P.randoseru(c, K), kind === "ran" ? P.mat.shiny : null);
      const m = new THREE.SkinnedMesh(kind === "side" ? K.bag.sling : K.bag.packs, bandMat(kind === "ran" ? c : 0x1a1a1c));
      m.bindMode = "detached";
      m.bind(mesh.skeleton, new THREE.Matrix4());
      m.castShadow = true;
      mesh.parent.add(m);
    }
    // 1コマ分の姿勢を計算して、骨の行列(元の頂点 → +x が前の座標)と、小物をつける所の行列を取り出す
    function bakeFrame(K, rgs, poseFn, fi) {
      for (const rg of rgs) poseFn(rg, fi);
      const B = new Float32Array(K.nb * 16), M = new THREE.Matrix4(), pre = new THREE.Matrix4();
      for (const vs of K.sets) {
        const sm = vs.mesh;
        sm.updateMatrixWorld(true);
        sm.skeleton.update();
        pre.multiplyMatrices(sm.matrixWorld, sm.bindMatrixInverse);
        vs.use.forEach((j, q) => M.fromArray(sm.skeleton.boneMatrices, j * 16).premultiply(pre).multiply(sm.bindMatrix).toArray(B, (vs.b0 + q) * 16));
      }
      // 小物を付ける骨の位置と向き(基準の姿勢から、いまの姿勢へ動かす行列)
      const rg = rgs[0], att = {};
      for (const n of ["Pelvis", "Spine2", "Head", "R_Hand", "L_Hand"]) {
        att[n] = new THREE.Matrix4().multiplyMatrices(rg.B[n].matrixWorld, rg.rest[n].M.clone().invert());
      }
      // 手でぶら下げる物は、手の位置だけ(向きはまっすぐ下)
      for (const sd of ["R", "L"]) att[sd + "_Grip"] = new THREE.Matrix4().makeTranslation(...wp(rg, sd + "_Hand").addScaledVector(wp(rg, sd + "_Hand").sub(wp(rg, sd + "_Forearm")).normalize(), 0.07).toArray());
      // スマホ: 左手の先で、画面を顔へ向ける
      {
        const hp = wp(rg, "L_Hand"), f = hp.clone().sub(wp(rg, "L_Forearm")).normalize(), pp = hp.addScaledVector(f, 0.065).add(V3(0, 0.02, 0));
        const n = wp(rg, "Head").add(V3(0.1, 0.08, 0)).sub(pp).normalize(), up = V3(0, 1, 0).addScaledVector(n, -n.y).normalize(), x = new THREE.Vector3().crossVectors(up, n);
        att.L_Phone = new THREE.Matrix4().makeBasis(x, up, n).setPosition(pp);
      }
      return { B, att };
    }
    // ---- 動き ----
    // 歩く: 周期 ph(0〜1)の、片足の足首の位置と、つま先の上がり
    const FOOT = { toe: [0.127, -0.095], heel: [-0.05, -0.09] }; // 足首から見た、つま先の付け根とかかと(平らに立ったとき)
    // g: 歩き方 { stance 足が着いている割合, hs 着地点, stride 1周期の距離, lift 振り出す足の高さ, push けり出しのつま先の角度 }
    const GAIT = { stance: 0.6, hs: 0.29, stride: STRIDE, lift: 0.065, push: 0.85 };
    // お年寄り: 歩幅が狭く、すり足ぎみで、けり出しが弱い
    const GAIT_OLD = { stance: 0.66, hs: 0.2, stride: 0.82, lift: 0.04, push: 0.4 };
    function stepFoot(ph, g = GAIT) {
      const stance = g.stance, hs = g.hs, travel = g.stride * stance, ankY = 0.097, push = g.push;
      let x, y, p;
      if (ph < stance) {
        const u = ph / stance;
        const F = hs - travel * u; // 平らに置いたときの足首
        if (u < 0.15) {
          // かかとから着く
          p = 0.26 * (1 - u / 0.15) ** 1.5;
          const hx = F + FOOT.heel[0], hy = ankY + FOOT.heel[1];
          x = hx + Math.cos(p) * -FOOT.heel[0] - Math.sin(p) * -FOOT.heel[1];
          y = hy + Math.sin(p) * -FOOT.heel[0] + Math.cos(p) * -FOOT.heel[1];
        } else if (u < 0.55) (p = 0), (x = F), (y = ankY);
        else {
          // かかとを上げ、つま先で地面を押す
          p = -push * ((u - 0.55) / 0.45) ** 1.6;
          const tx = F + FOOT.toe[0], ty = ankY + FOOT.toe[1];
          x = tx + Math.cos(p) * -FOOT.toe[0] - Math.sin(p) * -FOOT.toe[1];
          y = ty + Math.sin(p) * -FOOT.toe[0] + Math.cos(p) * -FOOT.toe[1];
        }
      } else {
        // 振り出す
        const v = (ph - stance) / (1 - stance), e = 0.5 - 0.5 * Math.cos(Math.PI * v);
        const a0 = stepFoot(stance - 1e-6, g), a1 = stepFoot(0, g);
        x = a0.x + (a1.x - a0.x) * e;
        y = a0.y + (a1.y - a0.y) * e + Math.sin(Math.PI * Math.min(1, v * 1.25)) * g.lift;
        p = v < 0.3 ? -push + (v / 0.3) * (push - 0.1) : -0.1 + ((v - 0.3) / 0.7) * 0.36;
      }
      return { x, y, p };
    }
    // 歩く姿勢。kind: "walk" | "phone" | "carry" | "lead"(右手で子どもの手を引く) | "held"(左手を親に引かれる) | "old" | "oldR"(お年寄り。oldR は右手で杖か袋を持つ) | "sit"(自転車の子ども用の座席)
    // fi: コマ(N_WALK で立ち止まり)。opt: { k 脚の長さの比(男の人の基準 = 1), hold 手をつなぐ位置 }
    function walkPose(kind, opt = {}) {
      // ka: 足首の高さの比(足首から足の裏まで。モデルごとに違う)
      const k = opt.k || 1, ka = opt.ka || k, old = kind === "old" || kind === "oldR", G = old ? GAIT_OLD : GAIT;
      return (rg, fi) => {
        const stand = fi >= N_WALK, ph = fi / N_WALK;
        const feet = {}, hands = {};
        let bob = 0;
        if (kind === "sit") return pose(rg, sitPose(rg, k));
        for (const sd of ["R", "L"]) {
          const zs = rg.side[sd];
          if (stand) feet[sd] = { A: V3((sd === "R" ? 0.02 : -0.03) * k, 0.097 * ka, zs * 0.1 * k), p: 0, yaw: -zs * 0.12 };
          else {
            const f = stepFoot((ph + (sd === "R" ? 0 : 0.5)) % 1, G);
            feet[sd] = { A: V3(f.x * k, f.y * ka, zs * (old ? 0.09 : 0.078) * k), p: f.p, yaw: -zs * (old ? 0.14 : 0.08) };
          }
        }
        if (!stand) bob = (-0.012 * Math.cos(ph * Math.PI * 4) - 0.022) * (old ? 0.6 : 1);
        // お年寄りは、ひざを少し曲げて腰が低い
        const hip = V3(old ? -0.03 * k : 0, rg.rest.R_Thigh.p.y + (-0.008 + bob - (old ? 0.035 : 0)) * k, 0);
        const sw = stand ? 0 : Math.sin(ph * Math.PI * 2);
        for (const sd of ["R", "L"]) hands[sd] = { swing: stand ? 0.02 : (sd === "R" ? -1 : 1) * sw * 0.33, grip: 0.35 };
        const o = { hip, lean: 0.05, yaw: stand ? 0 : sw * 0.07, feet, hands, neck: 0.02, head: -0.04 };
        if (kind === "phone") {
          // 左手でスマホを胸の前に持ち、画面を見る
          const S = rg.rest.L_UpperArm.p;
          o.hands.L = { W: V3(0.26 * k, S.y - 0.34 * k, rg.side.L * 0.06 * k), pole: V3(-0.4, -1, rg.side.L * 0.5), hdir: V3(0.5, 0.75, -rg.side.L * 0.4), grip: 0.55 };
          o.neck = 0.25;
          o.head = 0.42;
          o.hands.R.swing *= 0.8;
        } else if (kind === "carry") {
          // 右手で袋を提げる: 腕はあまり振らない
          o.hands.R = { swing: stand ? 0.04 : -sw * 0.1 + 0.03, bend: 0.12, grip: 0.95 };
        } else if (kind === "lead" || kind === "held") {
          // 手をつなぐ: つなぐ手は決まった位置(体の横)に置き、反対の手だけ振る
          const sd = kind === "lead" ? "R" : "L", W = opt.hold;
          o.hands[sd] = { W: V3(W[0], W[1], W[2]), pole: V3(-0.2, -0.6, rg.side[sd] * 0.8), hdir: V3(0.35, -1, rg.side[sd] * (kind === "lead" ? -0.25 : 0.5)).normalize(), grip: 0.85 };
          if (kind === "held") (o.lean = 0.02), (o.head = -0.1), (o.look = rg.side.L * 0.12); // 少し親の方を見上げる
        } else if (old) {
          // 背中が丸く(腰から前へ)、首を前に出して前を見る。腕はあまり振らない
          o.lean = 0.3;
          o.neck = 0.18;
          o.head = -0.12;
          o.shrug = 0.05;
          for (const sd of ["R", "L"]) o.hands[sd] = { swing: (stand ? 0.05 : (sd === "R" ? -1 : 1) * sw * 0.16) + 0.08, bend: 0.4, grip: 0.5 };
          // 右手で杖(や袋)を持つ: 手は体の少し前に止める
          if (kind === "oldR") o.hands.R = { swing: stand ? 0.2 : 0.2 - sw * 0.06, bend: 0.55, grip: 1.0 };
        }
        pose(rg, o);
      };
    }
    // 道ばたの人の動き: clap 拍手 / wave 片手を振る / jump 両手を上げて跳ねる / give 袋を前に差し出す(補給所)
    // 1周期 N_CHEER コマ。N_CHEER 番目は、ふつうに立つ形
    const N_CHEER = 12, CHEER = ["clap", "wave", "jump"];
    function cheerPose(kind, opt = {}) {
      const k = opt.k || 1, ka = opt.ka || k, still = walkPose("walk", opt);
      return (rg, fi) => {
        if (fi >= N_CHEER) return still(rg, N_WALK);
        const a = (fi / N_CHEER) * Math.PI * 2, sn = Math.sin(a), cs = Math.cos(a), sy = rg.rest.L_UpperArm.p.y, sz = Math.abs(rg.rest.L_UpperArm.p.z), jump = kind === "jump";
        // up: 足が地面から離れる高さ、dip: ひざを曲げて沈む深さ
        const up = jump ? 0.12 * k * Math.max(0, sn) : 0, dip = k * (jump ? 0.08 * Math.max(0, -sn) : kind === "give" ? 0.006 * (1 + sn) : 0.012 * (1 + Math.cos(2 * a))), y = up - dip;
        const feet = {}, hands = {}, o = { lean: 0.05, yaw: 0, feet, hands, neck: 0.02, head: -0.06 };
        for (const sd of ["R", "L"]) {
          const zs = rg.side[sd];
          feet[sd] = { A: V3((sd === "R" ? 0.02 : -0.03) * k, 0.097 * ka + up, zs * 0.1 * k), p: -0.6 * Math.min(1, up / (0.06 * k)), yaw: -zs * 0.14 };
          if (kind === "clap") {
            const w = 0.5 - 0.5 * Math.cos(2 * a); // 開きぐあい
            hands[sd] = { W: V3((0.27 - 0.03 * w) * k, sy + y + (-0.17 + 0.02 * w) * k, zs * (0.04 + 0.13 * w) * k), pole: V3(-0.2, -1, zs * 0.9), hdir: V3(0.5, 0.85, zs * (0.45 * w - 0.12)).normalize(), grip: 0.12 };
          } else if (jump) hands[sd] = { W: V3((0.1 + 0.05 * cs) * k, sy + y + (0.3 + 0.13 * sn) * k, zs * (sz + (0.1 - 0.03 * sn) * k)), pole: V3(-0.1, -0.5, zs), hdir: V3(0.05, 1, zs * 0.12).normalize(), grip: 1 };
          else hands[sd] = { swing: 0.12 + 0.05 * sn, bend: 0.45, grip: 0.4 };
        }
        if (kind === "wave") {
          hands.R = { W: V3(0.1 * k, sy + y + 0.4 * k, rg.side.R * (sz + (0.08 + 0.17 * sn) * k)), pole: V3(-0.2, -0.4, rg.side.R), hdir: V3(0.12, 1, rg.side.R * (0.1 + 0.55 * Math.sin(a - 0.5))).normalize(), grip: 0.1 };
          (o.yaw = 0.04 * sn), (o.look = 0.03 * sn);
        } else if (kind === "give") {
          hands.R = { W: V3(0.42 * k, sy + y + (-0.03 + 0.012 * sn) * k, rg.side.R * (sz * 0.6 + 0.01 * k * cs)), pole: V3(-0.2, -1, rg.side.R * 0.6), hdir: V3(1, -0.1, 0).normalize(), grip: 1 };
          o.lean = 0.12;
        } else if (jump) (o.lean = 0.02 + 0.09 * Math.max(0, -sn)), (o.head = -0.12);
        o.hip = V3(-0.02 * k * (dip / (0.08 * k)), rg.rest.R_Thigh.p.y - 0.03 * k + y, 0);
        pose(rg, o);
      };
    }
    function planCheer(anims, K, rgs, kinds, opt) {
      for (const kind of kinds) {
        const fr = { frames: [], n: N_CHEER, kit: K }, fn = cheerPose(kind, opt);
        for (let i = 0; i <= N_CHEER; i++) jobs.push(() => fr.frames.push(bakeFrame(K, rgs, fn, i)));
        jobs.push(() => (anims[kind] = fr)); // 全部できてから使えるようにする
      }
    }
    // 自転車の子ども用の座席に座る姿勢(後ろの荷台の上)。腰の位置は、立った時と同じ高さ(置く時に下げる)
    function sitPose(rg, k) {
      const hy = rg.rest.R_Thigh.p.y, feet = {}, hands = {};
      for (const sd of ["R", "L"]) {
        const zs = rg.side[sd];
        // ひざは前へ、足は下へ(足のせに置く)
        feet[sd] = { A: V3(rg.leg[0] * 0.85, hy - rg.leg[1] * 0.92, zs * 0.11 * k), p: 0.2, yaw: -zs * 0.1, pole: V3(1, 0.4, zs * 0.1) };
        // 前の手すりを両手でにぎる
        hands[sd] = { W: V3(0.2 * k, hy + 0.2 * k, zs * 0.12 * k), pole: V3(-0.3, -1, zs * 0.6), grip: 1.0, hdir: V3(0.6, -0.3, zs * 0.2).normalize() };
      }
      return { hip: V3(0, hy, 0), lean: 0.06, feet, hands, neck: 0.04, head: -0.06 };
    }
    // 自転車をこぐ姿勢。b: 自転車の寸法(bikeDims)
    function pedalPose(b) {
      return (rg, fi) => {
        const th = (fi / N_PEDAL) * Math.PI * 2;
        const feet = {};
        for (const sd of ["R", "L"]) {
          const zs = rg.side[sd];
          const a = th + (sd === "R" ? 0 : Math.PI);
          const px = Math.sin(a) * b.crank, py = b.bb[1] + Math.cos(a) * b.crank;
          const p = -0.18 - 0.16 * Math.sin(a + 0.6); // つま先は少し下げ、踏み下ろすところで水平に近く
          const A = V3(px - (Math.cos(p) * FOOT.toe[0] - Math.sin(p) * FOOT.toe[1]) + 0.02, py + 0.035 - (Math.sin(p) * FOOT.toe[0] + Math.cos(p) * FOOT.toe[1]), zs * b.q);
          feet[sd] = { A, p, toe: p * 0.3, yaw: -zs * 0.05, pole: V3(1, 0.15, zs * 0.08) };
        }
        const hands = {};
        for (const sd of ["R", "L"]) {
          const zs = rg.side[sd];
          hands[sd] = { W: V3(b.grip[0] - 0.06, b.grip[1] + 0.025, zs * b.gw), pole: V3(-0.2, -1, zs * 0.9), grip: 1.0, hdir: V3(0.85, -0.25, zs * 0.1).normalize() };
        }
        pose(rg, { hip: V3(b.hip[0], b.hip[1], 0), lean: b.lean, yaw: Math.sin(th) * 0.04, feet, hands, neck: b.lean * 0.72, head: b.lean * 0.32 - 0.05 });
      };
    }
    // 自転車の寸法(+x 前、地面 y=0)。乗る人の体(脚の長さ)に合わせて、サドルの高さを決める
    function bikeDims(type, rg) {
      const L = rg.leg[0] + rg.leg[1];
      const d = {
        road: { R: 0.335, rear: -0.405, front: 0.58, bb: [0, 0.27], crank: 0.1725, seatA: 1.27, ext: 0.97, gripD: [0.6, -0.08], gw: 0.2, q: 0.085 },
        cross: { R: 0.34, rear: -0.43, front: 0.62, bb: [0, 0.28], crank: 0.17, seatA: 1.25, ext: 0.94, gripD: [0.5, 0.03], gw: 0.29, q: 0.09 },
        mama: { R: 0.33, rear: -0.48, front: 0.66, bb: [0, 0.265], crank: 0.165, seatA: 1.1, ext: 0.86, gripD: [0.36, 0.17], gw: 0.27, q: 0.095 },
      }[type];
      // サドル上の腰の位置: 一番下のペダルで、ひざが少し曲がる距離
      const dist = L * d.ext + 0.13;
      d.hip = [d.bb[0] - Math.cos(d.seatA) * (dist - d.crank * 0.3), d.bb[1] + Math.sin(d.seatA) * (dist - d.crank * 0.3)];
      d.saddle = [d.hip[0] - 0.01, d.hip[1] - 0.105];
      d.grip = [d.hip[0] + d.gripD[0], d.hip[1] + d.gripD[1]];
      // 前傾: 肩から手までが、腕の長さの 9割ほどになる角度
      const sh = rg.rest.R_UpperArm.p.y - rg.rest.R_Thigh.p.y, arm = rg.arm[0] + rg.arm[1];
      let best = 0, err = 9;
      for (let a = 0; a < 1.3; a += 0.01) {
        const sx = d.hip[0] + Math.sin(a) * sh, sy = d.hip[1] + Math.cos(a) * sh;
        const e = Math.abs(Math.hypot(d.grip[0] - 0.06 - sx, d.grip[1] - sy) - arm * 0.86);
        if (e < err) (err = e), (best = a);
      }
      d.lean = best;
      d.type = type;
      return d;
    }
    // ---- 服の色(テクスチャを塗り分ける) ----
    function canvasOf(tex, size = 512) {
      const c = document.createElement("canvas");
      c.width = c.height = size;
      const x = c.getContext("2d", { willReadFrequently: true });
      x.drawImage(tex.image, 0, 0, size, size);
      return { c, x, d: x.getImageData(0, 0, size, size) };
    }
    const rgbOf = (hex) => [(hex >> 16) & 255, (hex >> 8) & 255, hex & 255];
    // 領域の中を、明るさの濃淡を残して target の色に塗る(Lm: 元の平均の明るさ)
    function recolor(D, size, inside, target, Lm, gamma = 1) {
      const t = rgbOf(target), a = D.data;
      for (let y = 0; y < size; y++)
        for (let x = 0; x < size; x++) {
          const k = inside(x / size, y / size);
          if (!k) continue;
          const i = (y * size + x) * 4, L = (a[i] * 0.3 + a[i + 1] * 0.55 + a[i + 2] * 0.15) / 255;
          if (L < 0.02) continue;
          const f = Math.pow(L / Lm, gamma);
          for (let c = 0; c < 3; c++) a[i + c] = Math.min(255, a[i + c] * (1 - k) + t[c] * f * k);
        }
    }
    function texOf(cv) {
      cv.x.putImageData(cv.d, 0, 0);
      const t = new THREE.CanvasTexture(cv.c);
      t.encoding = THREE.sRGBEncoding;
      t.anisotropy = 4;
      return t;
    }
    // 普段着の体: { shirt, pants, shoes, short(半そで) }
    function casualBody(o) {
      const S = 512, cv = canvasOf(srcM.tex.body, S), D = cv.d;
      // 胸のロゴは、下の生地で上書きする
      cv.x.putImageData(D, 0, 0);
      cv.x.drawImage(cv.c, 0.39 * S, 0.52 * S, 0.14 * S, 0.05 * S, 0.39 * S, 0.448 * S, 0.14 * S, 0.05 * S);
      const D2 = cv.x.getImageData(0, 0, S, S);
      cv.d = D2;
      const pants = (u, v) => (u < 0.285 || u > 0.715) && v < 0.44 && v > 0.022;
      const shirt = (u, v) => (u > 0.31 && u < 0.69 && v < 0.82) || ((u < 0.31 || u > 0.69) && v > 0.44 && v < 0.82);
      const shoes = (u, v) => v > 0.8 && ((u > 0.22 && u < 0.43) || (u > 0.57 && u < 0.78));
      recolor(D2, S, (u, v) => (pants(u, v) ? 1 : 0), o.pants, 0.36, 1.1);
      recolor(D2, S, (u, v) => (shirt(u, v) ? 1 : 0), o.shirt, 0.62, 1.25);
      recolor(D2, S, (u, v) => (shoes(u, v) ? 1 : 0), o.shoes, 0.35, 1);
      if (o.short) recolor(D2, S, (u, v) => ((u < 0.31 || u > 0.69) && v > 0.64 && v < 0.82 ? 1 : 0), 0xc99474, 0.62, 0.55); // 半そで: ひじから先は肌
      if (o.belt != null) recolor(D2, S, (u, v) => ((u < 0.285 || u > 0.715) && v <= 0.022 ? 1 : 0), o.belt, 0.3, 1);
      return texOf(cv);
    }
    // 普段着の頭(帽子つき): { cap 帽子の色, shave ひげを剃る }
    function capHead(o) {
      const S = 512, cv = canvasOf(srcM.tex.head, S), D = cv.d;
      const cap = (u, v) => v < 0.215 || (v > 0.712 && u > Math.max(0.19, 0.278 - (v - 0.715) * 0.8)); // (左の下のふちは、となりの目の絵にかからないように斜め)
      recolor(D, S, (u, v) => (cap(u, v) ? 1 : 0), o.cap, 0.55, 1.1);
      if (o.shave) {
        // あごひげと口ひげを、まわりの肌の色で消す
        const a = D.data, sk = [0, 0, 0];
        let n = 0;
        for (let y = 0.4 * S; y < 0.46 * S; y++)
          for (let x = 0.32 * S; x < 0.37 * S; x++) {
            const i = ((y | 0) * S + (x | 0)) * 4;
            sk[0] += a[i];
            sk[1] += a[i + 1];
            sk[2] += a[i + 2];
            n++;
          }
        for (let c = 0; c < 3; c++) sk[c] /= n;
        for (let y = 0; y < S; y++)
          for (let x = 0; x < S; x++) {
            const u = x / S, v = y / S, e = ((u - 0.5) / 0.115) ** 2 + ((v - 0.445) / 0.12) ** 2;
            if (e > 1) continue;
            const i = (y * S + x) * 4, L = (a[i] + a[i + 1] + a[i + 2]) / 3;
            const k = Math.min(1, Math.max(0, (sk[0] * 0.85 - L) / 60)) * Math.min(1, (1 - e) * 4);
            for (let c = 0; c < 3; c++) a[i + c] = a[i + c] * (1 - k) + sk[c] * (0.92 + 0.08 * Math.random()) * k;
          }
      }
      return texOf(cv);
    }
    // 髪の頭(乗り手のモデルの頭): { hair 髪の色, neck 首の下の色 }
    function hairHead(o) {
      const S = 512, cv = canvasOf(srcR.tex.head, S), D = cv.d, a = D.data, a0 = a.slice();
      const h = rgbOf(o.hair);
      for (let y = 0; y < S; y++)
        for (let x = 0; x < S; x++) {
          const u = x / S, v = y / S, i = (y * S + x) * 4;
          const L = (a[i] + a[i + 1] + a[i + 2]) / 3;
          const face = u > 0.36 && u < 0.64 && v > 0.13 && v < 0.6;
          const wedge = o.neck != null && v > 0.405 && v < 0.5 && ((u > 0.17 && u < 0.36) || (u > 0.64 && u < 0.83)) && L < 160;
          if (wedge) {
            // 耳の下の小さな切れ端(えり)は、すぐ上(あご)とすぐ下(首)の肌の色を、上下でなめらかにつないで埋める
            // (決まった色を混ぜると、まわりの肌と明るさが合わず、灰色の影のように見えていた)
            const yt = Math.round(0.396 * S), yb = Math.round(0.508 * S), w = (y - yt) / (yb - yt);
            const it = (yt * S + x) * 4, ib = (yb * S + x) * 4, k = Math.min(1, Math.max(0, (175 - L) / 45));
            for (let c = 0; c < 3; c++) a[i + c] = a[i + c] * (1 - k) + (a0[it + c] * (1 - w) + a0[ib + c] * w) * k;
          } else if ((v < 0.415 || (v < 0.52 && L > 55)) && L < 150 && L > 8 && a[i] - a[i + 2] < 70) {
            // 顔の枠のふち(こめかみ・額の生えぎわ)は、内側へ向けて少しずつ弱める(枠の線で髪の色が切れないように)
            const dist = face ? Math.min(u - 0.36, 0.64 - u, v - 0.13) : 0, wt = face ? Math.max(0, 1 - dist / 0.035) * Math.min(1, (150 - L) / 30) : 1;
            if (wt > 0) {
              const f = Math.pow(L / 95, 1.2);
              for (let c = 0; c < 3; c++) a[i + c] = a[i + c] * (1 - wt) + Math.min(255, h[c] * f) * wt;
            }
          } else if (o.neck != null && v > 0.38 && L < 45 && !(u < 0.37 && v > 0.6)) {
            // ジャージのえり(首の下)は肌の色に
            const t = rgbOf(o.neck);
            for (let c = 0; c < 3; c++) a[i + c] = t[c] * (0.85 + L / 300);
          }
        }
      return texOf(cv);
    }
    // サイクルウェア: { jersey, accent }
    function sportBody(o) {
      const S = 512, cv = canvasOf(srcR.tex.body, S), D = cv.d;
      const top = (u, v) => (u > 0.31 && u < 0.69 && v < 0.82) || ((u < 0.31 || u > 0.69) && v > 0.45 && v < 0.62);
      recolor(D, S, (u, v) => (top(u, v) ? 1 : 0), o.jersey, 0.14, 0.8);
      return texOf(cv);
    }
    // 人の絵は、できたらすぐ描画の装置へ送っておく(その人が初めて出てきた瞬間に送ると、引っかかる)。スマホはメモリが少ないので、出てきたときに送る
    const sent = new WeakSet(), early = !matchMedia("(pointer: coarse)").matches;
    function sendNow(...L) {
      for (const t of L) if (early && t && !sent.has(t)) sent.add(t), jobs.unshift(() => renderer.initTexture(t));
    }
    function material(map, normal, rough) {
      sendNow(map, normal);
      const m = new THREE.MeshStandardMaterial({ map, normalMap: normal, normalScale: new THREE.Vector2(0.6, 0.6), roughness: rough, metalness: 0, envMapIntensity: 0.4, emissive: 0xffffff, emissiveMap: map, emissiveIntensity: nightK });
      allMats.push(m);
      return m;
    }
    // ---- 小物(形は、基準の姿勢で立った人のまわりに作る) ----
    function props() {
      const M4 = (x, y, z, rx, ry, rz, sx, sy, sz) => new THREE.Matrix4().compose(V3(x, y, z), new THREE.Quaternion().setFromEuler(new THREE.Euler(rx || 0, ry || 0, rz || 0)), V3(sx || 1, sy || sx || 1, sz || sx || 1));
      const rb = (w, h, d, r) => {
        // 角の丸い箱
        const g = new THREE.BoxGeometry(w, h, d, 3, 3, 3), p = g.attributes.position, v = new THREE.Vector3();
        for (let i = 0; i < p.count; i++) {
          v.fromBufferAttribute(p, i);
          const q = V3(Math.max(-w / 2 + r, Math.min(w / 2 - r, v.x)), Math.max(-h / 2 + r, Math.min(h / 2 - r, v.y)), Math.max(-d / 2 + r, Math.min(d / 2 - r, v.z)));
          const dd = v.clone().sub(q);
          if (dd.lengthSq() > 1e-9) v.copy(q.add(dd.normalize().multiplyScalar(r)));
          p.setXYZ(i, v.x, v.y, v.z);
        }
        g.computeVertexNormals();
        return g;
      };
      const mk = (parts) => merge(parts);
      const cl = (c, o) => new THREE.MeshStandardMaterial(Object.assign({ vertexColors: true, roughness: 0.7, metalness: 0 }, o || {}));
      const P = {};
      // 背負う物・肩かけは、体の形(K.bag)に合わせて置く。原点は、背中(腰)の面
      P.backpack = (c, K) => ({ bone: "Spine2", fit: true, geo: mk([{ geo: rb(0.15, 0.4, 0.3, 0.05), m: M4(-0.063, -0.2, 0), c }, { geo: rb(0.05, 0.16, 0.24, 0.03), m: M4(-0.153, -0.27, 0), c }, { geo: new THREE.TorusGeometry(0.028, 0.006, 5, 10, Math.PI), m: M4(-0.045, -0.005, 0, 0, Math.PI / 2, 0), c: 0x18191b }]).applyMatrix4(K.bag.back) });
      P.shoulder = (c, K) => ({ bone: "Pelvis", fit: true, geo: mk([{ geo: rb(0.26, 0.2, 0.07, 0.02), c }, { geo: rb(0.264, 0.125, 0.012, 0.005), m: M4(0, 0.036, 0.034), c: new THREE.Color(c).multiplyScalar(0.8).getHex() }, { geo: rb(0.034, 0.03, 0.008, 0.003), m: M4(0, -0.02, 0.041), c: 0xb8a878 }]).applyMatrix4(K.bag.side) });
      // 手提げ(買い物袋・紙袋・トート)。手の位置から下へ
      P.bag = (c, kind) => ({ bone: "R_Grip", geo: mk(kind === "paper" ? [{ geo: rb(0.26, 0.3, 0.11, 0.004), m: M4(0, -0.2, 0), c }, { geo: new THREE.TorusGeometry(0.045, 0.004, 4, 10, Math.PI), m: M4(0, -0.05, 0), c: 0x6a5030 }] : kind === "tote" ? [{ geo: rb(0.32, 0.3, 0.05, 0.01), m: M4(0, -0.28, 0, 0, 0.3, 0), c }, { geo: new THREE.TorusGeometry(0.08, 0.008, 4, 10, Math.PI), m: M4(0, -0.13, 0, 0, 0.3, 0), c }] : [{ geo: new THREE.SphereGeometry(0.13, 10, 8), m: M4(0, -0.24, 0, 0, 0, 0, 0.95, 1.2, 0.6), c }, { geo: new THREE.SphereGeometry(0.06, 8, 6), m: M4(0.0, -0.06, 0, 0, 0, 0, 0.5, 1.2, 0.5), c }]) });
      // 傘(閉じて、先を下に)
      P.umbrella = (c) => ({ bone: "R_Grip", geo: mk([{ geo: new THREE.CylinderGeometry(0.012, 0.012, 0.75, 6), m: M4(0.05, -0.38, 0, 0, 0, 0.12), c: 0x2a2a2a }, { geo: new THREE.ConeGeometry(0.045, 0.55, 8), m: M4(0.07, -0.5, 0, Math.PI, 0, 0.12, 1, 1, 1), c }, { geo: new THREE.TorusGeometry(0.035, 0.009, 5, 10, Math.PI), m: M4(0.0, 0.02, 0, 0, 0, Math.PI), c: 0x5a3a22 }]) });
      // スマホ(左手の中): 手の向きに付ける
      P.phone = () => ({ bone: "L_Phone", geo: mk([{ geo: rb(0.072, 0.15, 0.009, 0.004), c: 0x101214 }, { geo: new THREE.PlaneGeometry(0.064, 0.138), m: M4(0, 0, 0.0047), c: 0x3a5470 }]) });
      // マスク(顔)
      P.mask = () => ({ bone: "Head", geo: mk([{ geo: new THREE.SphereGeometry(0.1, 14, 8, -0.9, 1.8, 1.72, 0.9), m: M4(0.0, 1.61, 0, 0, Math.PI, 0, 1.02, 1.0, 0.86), c: 0xf2f3f4 }]) });
      // ヘルメット(頭)
      P.helmet = (c) => ({ bone: "Head", geo: mk([{ geo: new THREE.SphereGeometry(0.135, 16, 10, 0, Math.PI * 2, 0, Math.PI * 0.52), m: M4(-0.005, 1.612, 0, 0, 0, 0.12, 1.15, 0.95, 0.95), c }, { geo: new THREE.SphereGeometry(0.137, 16, 4, 0, Math.PI * 2, Math.PI * 0.48, Math.PI * 0.05), m: M4(-0.005, 1.612, 0, 0, 0, 0.12, 1.15, 0.95, 0.95), c: 0x15171a }]) });
      // 杖(右手から地面まで。len: 手の高さ)
      P.cane = (len, c) => ({ bone: "R_Grip", geo: mk([{ geo: new THREE.CylinderGeometry(0.011, 0.009, len, 8), m: M4(0.02, -len / 2 + 0.02, 0), c }, { geo: new THREE.TorusGeometry(0.04, 0.011, 6, 12, Math.PI), m: M4(-0.02, 0.02, 0), c }, { geo: new THREE.CylinderGeometry(0.013, 0.013, 0.03, 8), m: M4(0.02, -len + 0.035, 0), c: 0x1a1a1a }]) });
      // ランドセル(背中。四角くて、ふたが丸い)
      P.randoseru = (c, K) => ({ bone: "Spine2", fit: true, geo: mk([{ geo: rb(0.19, 0.36, 0.3, 0.05), m: M4(-0.085, -0.19, 0), c }, { geo: rb(0.03, 0.3, 0.3, 0.02), m: M4(0.002, -0.14, 0), c }]).applyMatrix4(K.bag.back) });
      // 通学の黄色い帽子(頭。つばつき)
      P.kidhat = (c) => ({ bone: "Head", geo: mk([{ geo: new THREE.SphereGeometry(0.128, 16, 8, 0, Math.PI * 2, 0, Math.PI * 0.5), m: M4(-0.008, 1.63, 0, 0, 0, 0.08, 1.12, 0.9, 0.98), c }, { geo: new THREE.CylinderGeometry(0.2, 0.2, 0.008, 20, 1, false, Math.PI * 0.1, Math.PI * 0.8), m: M4(0.0, 1.63, 0, 0, 0, 0.12, 0.85, 1, 0.82), c }]) });
      P.mat = { cloth: cl(), shiny: cl(0, { roughness: 0.35 }) };
      return P;
    }
    // ---- 自転車(+x 前) ----
    function bikeGeo(d, color) {
      const parts = [], blk = 0x16171a, chrome = 0xc9ccd0, M4 = (x, y, z, rx, ry, rz) => new THREE.Matrix4().compose(V3(x, y, z), new THREE.Quaternion().setFromEuler(new THREE.Euler(rx || 0, ry || 0, rz || 0)), V3(1, 1, 1));
      const tube = (a, b, r, c, r2) => {
        const A = V3(...a), Bv = V3(...b), dv = Bv.clone().sub(A);
        const g = new THREE.CylinderGeometry(r2 || r, r, dv.length(), 10, 1);
        const m = new THREE.Matrix4().compose(A.clone().addScaledVector(dv, 0.5), new THREE.Quaternion().setFromUnitVectors(V3(0, 1, 0), dv.normalize()), V3(1, 1, 1));
        parts.push({ geo: g, m, c });
      };
      const curve = (pts, r, c, seg = 24) => parts.push({ geo: new THREE.TubeGeometry(new THREE.CatmullRomCurve3(pts.map((p) => V3(...p))), seg, r, 8, false), c });
      const { R, rear, front, bb, saddle, grip } = d;
      const ra = [rear, R, 0], fa = [front, R, 0], B = [bb[0], bb[1], 0];
      let ht0, ht1; // ヘッドチューブの下と上
      const hx = (y) => front - (y - R) * 0.32; // フォークの傾き(約72°)
      if (d.type === "mama") {
        ht0 = [hx(0.6), 0.6, 0];
        ht1 = [hx(0.82), 0.82, 0];
        const st = [saddle[0] + 0.05, saddle[1] - 0.18, 0];
        // 低いまたぎ(U字の下パイプ)
        curve([ht1, [ht0[0] - 0.05, 0.66, 0], [0.32, 0.36, 0], [0.12, 0.27, 0], B], 0.022, color);
        tube(B, st, 0.02, color);
        tube(st, [saddle[0], saddle[1] - 0.04, 0], 0.013, chrome);
        tube(B, ra, 0.011, color);
        tube([st[0] + 0.01, st[1] - 0.02, 0], ra, 0.01, color);
        // 泥よけ(前後)
        parts.push({ geo: new THREE.TorusGeometry(R + 0.035, 0.022, 4, 24, Math.PI * 0.95), m: M4(rear, R, 0, 0, 0, 0.1), c: chrome });
        parts.push({ geo: new THREE.TorusGeometry(R + 0.035, 0.022, 4, 24, Math.PI * 0.8), m: M4(front, R, 0, 0, 0, 0.35), c: chrome });
        // チェーンケース(前は丸く大きく、後ろは小さく)
        {
          const sh = new THREE.Shape(), r0 = 0.115, r1 = 0.07, dx = rear - bb[0], dy = R - bb[1], L0 = Math.hypot(dx, dy), an = Math.atan2(dy, dx);
          const k = Math.asin((r0 - r1) / L0);
          sh.absarc(0, 0, r0, an + Math.PI / 2 + k, an - Math.PI / 2 - k + Math.PI * 2, false);
          sh.absarc(dx, dy, r1, an - Math.PI / 2 - k, an + Math.PI / 2 + k, false);
          const g = new THREE.ExtrudeGeometry(sh, { depth: 0.018, bevelEnabled: true, bevelSize: 0.008, bevelThickness: 0.008, bevelSegments: 2, curveSegments: 16 });
          parts.push({ geo: g, m: M4(bb[0], bb[1], 0.055), c: color });
        }
        // 後ろの荷台
        const rk = [rear - 0.08, R + 0.42, 0];
        for (const s of [-1, 1]) {
          tube([rear - 0.22, rk[1], s * 0.07], [rear + 0.12, rk[1], s * 0.07], 0.007, chrome);
          tube([rear - 0.12, rk[1], s * 0.07], [rear, R, s * 0.06], 0.006, chrome);
          tube([rear + 0.1, rk[1], s * 0.07], [st[0], st[1] + 0.02, s * 0.02], 0.005, chrome);
        }
        for (let i = 0; i < 4; i++) tube([rear - 0.2 + i * 0.1, rk[1], -0.07], [rear - 0.2 + i * 0.1, rk[1], 0.07], 0.005, chrome);
        // スタンド
        for (const s of [-1, 1]) tube([rear + 0.02, R - 0.02, s * 0.08], [rear - 0.18, 0.08, s * 0.12], 0.008, chrome);
        // 前かご(針金のかご)
        const bx = front + 0.1, by = 0.78, bw = 0.38, bd = 0.32, bh = 0.24;
        for (let i = 0; i <= 6; i++) {
          const t = i / 6;
          tube([bx - bd / 2 + bd * t, by, -bw / 2], [bx - bd / 2 + bd * t, by + bh, -bw / 2], 0.0035, 0x2a2b2d);
          tube([bx - bd / 2 + bd * t, by, bw / 2], [bx - bd / 2 + bd * t, by + bh, bw / 2], 0.0035, 0x2a2b2d);
          tube([bx - bd / 2, by, -bw / 2 + bw * t], [bx - bd / 2, by + bh, -bw / 2 + bw * t], 0.0035, 0x2a2b2d);
          tube([bx + bd / 2, by, -bw / 2 + bw * t], [bx + bd / 2, by + bh, -bw / 2 + bw * t], 0.0035, 0x2a2b2d);
          tube([bx - bd / 2 + bd * t, by, -bw / 2], [bx - bd / 2 + bd * t, by, bw / 2], 0.0035, 0x2a2b2d);
        }
        for (const y of [by + bh, by + bh * 0.5, by])
          for (const [p0, p1] of [[[bx - bd / 2, y, -bw / 2], [bx + bd / 2, y, -bw / 2]], [[bx - bd / 2, y, bw / 2], [bx + bd / 2, y, bw / 2]], [[bx - bd / 2, y, -bw / 2], [bx - bd / 2, y, bw / 2]], [[bx + bd / 2, y, -bw / 2], [bx + bd / 2, y, bw / 2]]]) tube(p0, p1, 0.005, 0x2a2b2d);
        tube([bx + bd / 2 - 0.02, by, 0], fa, 0.007, chrome);
        tube([bx - bd / 2, by + 0.05, 0], ht1, 0.007, chrome);
        // ライト(前)とベル
        parts.push({ geo: new THREE.CylinderGeometry(0.035, 0.03, 0.07, 10), m: M4(front + 0.03, R + 0.25, 0.05, 0, 0, -Math.PI / 2), c: 0xe8e8e8 });
        parts.push({ geo: new THREE.SphereGeometry(0.022, 8, 6), m: M4(grip[0] + 0.07, grip[1] + 0.03, -0.17), c: chrome });
        // ハンドル(手前に曲がった形)
        const hs = [hx(0.82) + 0.02, ht1[1] + 0.12, 0];
        tube(ht1, hs, 0.013, chrome);
        for (const s of [-1, 1]) {
          curve([[hs[0], hs[1], 0], [hs[0] + 0.03, hs[1] + 0.01, s * 0.12], [grip[0] + 0.12, grip[1] + 0.01, s * (d.gw - 0.02)], [grip[0] + 0.02, grip[1], s * d.gw]], 0.011, chrome, 12);
          tube([grip[0] - 0.08, grip[1], s * d.gw], [grip[0] + 0.05, grip[1], s * d.gw], 0.016, 0x3a2a22);
        }
        // サドル(大きくてばねつき)
        parts.push({ geo: new THREE.SphereGeometry(0.13, 14, 8), m: new THREE.Matrix4().compose(V3(saddle[0] - 0.01, saddle[1] - 0.025, 0), new THREE.Quaternion(), V3(1.05, 0.28, 0.85)), c: 0x2a201c });
        for (const s of [-1, 1]) parts.push({ geo: new THREE.CylinderGeometry(0.014, 0.014, 0.06, 8), m: M4(saddle[0] - 0.1, saddle[1] - 0.07, s * 0.05), c: chrome });
      } else {
        const road = d.type === "road";
        ht1 = [hx(grip[1] - (road ? 0.07 : 0.1)), grip[1] - (road ? 0.07 : 0.1), 0];
        ht0 = [hx(ht1[1] - (road ? 0.14 : 0.15)), ht1[1] - (road ? 0.14 : 0.15), 0];
        const st = [saddle[0] + 0.07, saddle[1] - 0.17, 0];
        const r1 = road ? 0.019 : 0.021;
        tube(B, ht0, r1 * 1.25, color);
        tube(st, ht1, r1, color);
        tube(B, st, r1 * 1.05, color);
        tube(ht0, ht1, r1 * 1.2, color);
        tube([st[0], st[1] + 0.005, 0], [saddle[0], saddle[1] - 0.03, 0], 0.0135, road ? blk : 0x2a2c30);
        for (const s of [-1, 1]) {
          tube([B[0], B[1], s * 0.03], [rear, R, s * 0.06], 0.009, color);
          tube([st[0], st[1], s * 0.015], [rear, R, s * 0.06], 0.0075, color);
          tube([ht0[0], ht0[1], s * 0.03], [front, R, s * 0.05], 0.011, color, 0.016); // フォーク
        }
        // サドル(細い)
        parts.push({ geo: new THREE.SphereGeometry(0.1, 14, 8), m: new THREE.Matrix4().compose(V3(saddle[0] - 0.02, saddle[1] - 0.02, 0), new THREE.Quaternion(), V3(1.4, 0.22, 0.38)), c: 0x141516 });
        // ステムとハンドル
        const stemE = [grip[0] - (road ? 0.02 : 0.1), ht1[1] + 0.035, 0];
        tube([ht1[0], ht1[1] + 0.03, 0], stemE, 0.016, blk);
        if (road) {
          // ドロップハンドル
          for (const s of [-1, 1]) {
            curve([[stemE[0], stemE[1], 0], [stemE[0], stemE[1], s * 0.15], [stemE[0] + 0.07, stemE[1] - 0.005, s * 0.2], [stemE[0] + 0.1, stemE[1] - 0.06, s * 0.2], [stemE[0] + 0.06, stemE[1] - 0.13, s * 0.2], [stemE[0] - 0.03, stemE[1] - 0.14, s * 0.2]], 0.0125, 0x111214, 16);
            parts.push({ geo: new THREE.BoxGeometry(0.075, 0.045, 0.028), m: M4(stemE[0] + 0.09, stemE[1] + 0.01, s * 0.2, 0, 0, -0.3), c: 0x202124 }); // ブラケット
          }
        } else {
          tube([stemE[0], stemE[1], -d.gw - 0.03], [stemE[0], stemE[1], d.gw + 0.03], 0.0125, blk);
          for (const s of [-1, 1]) tube([stemE[0], stemE[1], s * (d.gw - 0.06)], [stemE[0], stemE[1], s * (d.gw + 0.05)], 0.017, 0x222326);
        }
        // ボトル(クロスとロード)
        parts.push({ geo: new THREE.CylinderGeometry(0.035, 0.035, 0.2, 10), m: new THREE.Matrix4().compose(V3(B[0] + (ht0[0] - B[0]) * 0.42, B[1] + (ht0[1] - B[1]) * 0.42 + 0.045, 0), new THREE.Quaternion().setFromUnitVectors(V3(0, 1, 0), V3(ht0[0] - B[0], ht0[1] - B[1], 0).normalize()), V3(1, 1, 1)), c: road ? 0xf0f0f0 : 0x2a6ad0 });
        if (!road) parts.push({ geo: new THREE.CylinderGeometry(0.02, 0.022, 0.05, 8), m: M4(ht1[0] + 0.04, ht1[1] - 0.04, 0, 0, 0, -Math.PI / 2), c: 0x222222 }); // ライト
      }
      // チェーン(上と下)
      tube([B[0], B[1] + 0.1, 0.045], [rear, R + 0.04, 0.045], 0.004, 0x4a4c50);
      tube([B[0], B[1] - 0.1, 0.045], [rear, R - 0.04, 0.045], 0.004, 0x4a4c50);
      parts.push({ geo: new THREE.CylinderGeometry(0.035, 0.035, 0.07, 10), m: M4(B[0], B[1], 0, Math.PI / 2, 0, 0), c: 0x2a2b2e });
      return merge(parts);
    }
    function wheelGeo(R, w, road) {
      const parts = [], M4 = (x, y, z, rx, ry, rz) => new THREE.Matrix4().compose(V3(x, y, z), new THREE.Quaternion().setFromEuler(new THREE.Euler(rx || 0, ry || 0, rz || 0)), V3(1, 1, 1));
      parts.push({ geo: new THREE.TorusGeometry(R - w, w, 8, 40), c: 0x151516 });
      parts.push({ geo: new THREE.TorusGeometry(R - w * 2 - 0.006, road ? 0.012 : 0.008, 6, 40), m: new THREE.Matrix4().makeScale(1, 1, road ? 1.6 : 1.4), c: road ? 0x18191b : 0xb8bcc0 });
      parts.push({ geo: new THREE.CylinderGeometry(0.022, 0.022, 0.1, 10), m: M4(0, 0, 0, Math.PI / 2, 0, 0), c: 0xa8acb0 });
      const n = 32, rr = R - w * 2 - 0.01;
      for (let i = 0; i < n; i++) {
        const a = (i / n) * Math.PI * 2, s = i % 2 ? 1 : -1;
        const A = V3(Math.cos(a + 0.12 * s) * 0.02, Math.sin(a + 0.12 * s) * 0.02, s * 0.035), Bv = V3(Math.cos(a) * rr, Math.sin(a) * rr, s * 0.004), dv = Bv.clone().sub(A);
        parts.push({ geo: new THREE.CylinderGeometry(0.0012, 0.0012, dv.length(), 3, 1), m: new THREE.Matrix4().compose(A.clone().addScaledVector(dv, 0.5), new THREE.Quaternion().setFromUnitVectors(V3(0, 1, 0), dv.normalize()), V3(1, 1, 1)), c: 0xc8ccd0 });
      }
      return merge(parts);
    }
    function crankGeo(d) {
      const parts = [], cr = d.crank;
      parts.push({ geo: new THREE.CylinderGeometry(d.type === "road" ? 0.1 : 0.09, d.type === "road" ? 0.1 : 0.09, 0.006, 32), m: new THREE.Matrix4().compose(V3(0, 0, 0.05), new THREE.Quaternion().setFromEuler(new THREE.Euler(Math.PI / 2, 0, 0)), V3(1, 1, 1)), c: d.type === "mama" ? 0xb8bcc0 : 0x2a2b2e });
      for (const s of [-1, 1]) parts.push({ geo: new THREE.BoxGeometry(0.026, cr + 0.03, 0.012), m: new THREE.Matrix4().makeTranslation(0, (s * cr) / 2, s * 0.068), c: 0x303236 });
      return merge(parts);
    }
    function pedalGeo() {
      return merge([{ geo: new THREE.BoxGeometry(0.09, 0.022, 0.1), c: 0x1a1b1d }]);
    }
    const BIKE_COL = { mama: [0xf2f2ee, 0x2a2c30, 0x8a9a7a, 0xc8b89a, 0x6a1c22, 0x3a5a8a], cross: [0x2a2c30, 0xd8d8d4, 0x2a4a6a, 0x4a5a3a], road: [0x16181b, 0xe8e8e8, 0xb81c24, 0x1f4fa0] };
    // ---- 組み立ての計画(仕事を並べる) ----
    let P = null;
    function plan() {
      const rgM = srcM, rgR = srcR;
      // 頭の組み合わせ: cap(整備士の頭・帽子)と hair(乗り手の頭・髪)
      // 整備士の体の首の上の部分(帽子の頭の内側に隠れていた所)は、髪の頭のときは除く
      const yW = (sm, i) => new THREE.Vector3().fromBufferAttribute(sm.geometry.attributes.position, i).applyMatrix4(sm.matrixWorld).y;
      const neckTop = (sm, a, b, c) => Math.min(yW(sm, a), yW(sm, b), yW(sm, c)) > 1.49;
      // 乗り手の頭は、首の下(ジャージのえり)まで続いている。普段着の体に付けるときは、えりを首の太さまで細くして、シャツの中へ入れる
      // (えりを除くと、あごの下とシャツの間に穴があいて、向こうが見えていた)
      const deep = (sm, a, b, c) => Math.max(yW(sm, a), yW(sm, b), yW(sm, c)) < 1.385;
      const slim = (p) => {
        const x = p.x + 0.02, r = Math.hypot(x, p.z), k = 0.0595 + (0.0155 * x) / r;
        if (p.y < 1.462 && r > k) (p.x = (x * k) / r - 0.02), (p.z *= k / r);
      };
      rgM.P.updateMatrixWorld(true);
      const KA = kit([{ rg: rgM, mat: /body/, slot: 0, style: "cap" }, { rg: rgM, mat: /body/, slot: 0, style: "hair", drop: neckTop }, { rg: rgM, mat: /head/, slot: 1, style: "cap" }, { rg: rgR, mat: /head/, slot: 3, style: "hair", drop: deep, move: slim }]);
      jobs.push(() => jobs.unshift(...bagsOf(KA, rgM)));
      const KB = kit([{ rg: rgR, mat: /body/, slot: 2 }, { rg: rgR, mat: /head/, slot: 3 }]);
      // 骨組みは2体とも同じなので、両方に同じ姿勢をつけて焼く
      const both = [rgM, rgR];
      for (const kind of ["walk", "phone", "carry"]) {
        const fr = (anims[kind] = { frames: [], n: N_WALK, kit: KA });
        const fn = walkPose(kind);
        for (let i = 0; i <= N_WALK; i++) jobs.push(() => fr.frames.push(bakeFrame(KA, both, fn, i)));
      }
      for (const type of ["mama", "cross", "road"]) {
        const d = bikeDims(type, rgM);
        const fr = (anims[type] = { frames: [], n: N_PEDAL, kit: type === "road" ? KB : KA, dims: d });
        const fn = pedalPose(d);
        for (let i = 0; i < N_PEDAL; i++) jobs.push(() => fr.frames.push(bakeFrame(fr.kit, both, fn, i)));
        jobs.push(() => {
          fr.wheel = wheelGeo(d.R, type === "road" ? 0.013 : type === "cross" ? 0.018 : 0.02, type === "road");
          fr.crankG = crankGeo(d);
          fr.pedalG = pedalGeo();
          fr.bikes = [];
        });
        // 自転車の形は、色ごとに先に作っておく(走っている途中で作ると、その瞬間に引っかかる)
        for (const col of BIKE_COL[type]) jobs.push(() => fr.bikes.push({ col, geo: bikeGeo(d, col) }));
      }
      // 服の組み合わせ(通勤・学生・買い物・普段)
      const OUT = [
        { shirt: 0xf2f2f0, pants: 0x22252b, shoes: 0x16140f, belt: 0x1a1612, tag: "suit" }, // 白いシャツと紺のスラックス
        { shirt: 0xdfe8f2, pants: 0x2c2f36, shoes: 0x1c1a17, belt: 0x1a1612, tag: "suit" },
        { shirt: 0x26282d, pants: 0x1d1f23, shoes: 0x121212, tag: "suit" }, // 黒っぽいスーツ
        { shirt: 0xf4f4f2, pants: 0x1a1d26, shoes: 0x141414, short: true, tag: "student" }, // 学生(白い半そでと黒のズボン)
        { shirt: 0xeef0f2, pants: 0x242838, shoes: 0xe8e8e4, tag: "student" },
        { shirt: 0x8a6a4a, pants: 0xc8bba0, shoes: 0x5a4030, tag: "casual" }, // 茶色のシャツとベージュ
        { shirt: 0x5a7a5a, pants: 0x3a4a6a, shoes: 0xe0e0dc, short: true, tag: "casual" },
        { shirt: 0xb84a4a, pants: 0x2a3550, shoes: 0xf0f0ec, short: true, tag: "casual" },
        { shirt: 0xe6dcc8, pants: 0x6a6e74, shoes: 0x2a2a2a, tag: "casual" },
        { shirt: 0x3a4f7a, pants: 0x3c5674, shoes: 0x8a6a4a, tag: "casual" }, // ジーンズ
        { shirt: 0xd9c08a, pants: 0x30343a, shoes: 0xf2f2f0, tag: "casual" },
        { shirt: 0x7a8a9a, pants: 0x1e2024, shoes: 0x1a1a1a, tag: "casual" },
      ];
      mats.body = [];
      for (const o of OUT) jobs.push(() => mats.body.push({ tag: o.tag, m: material(casualBody(o), srcM.tex.bodyN, 0.82) }));
      mats.cap = [];
      for (const [c, sh] of [[0x22252b, true], [0x2a3a5a, true], [0xe8e6e0, false], [0x6a5a40, true], [0x1a1a1a, false]]) jobs.push(() => mats.cap.push(material(capHead({ cap: c, shave: sh }), srcM.tex.headN, 0.6)));
      mats.hair = [];
      for (const [h, n] of [[0x16120f, 0xd9a58a], [0x231a14, 0xd29c80], [0x0e0c0b, 0xe0b096], [0x3a2a1e, 0xd09a7c]]) jobs.push(() => mats.hair.push(material(hairHead({ hair: h, neck: n }), srcR.tex.headN, 0.55)));
      mats.roadHead = [];
      for (const h of [0x16120f, 0x231a14, 0x0e0c0b]) jobs.push(() => mats.roadHead.push(material(hairHead({ hair: h }), srcR.tex.headN, 0.55)));
      mats.sport = [];
      for (const j of [0x1a1b1e, 0x1f4fa0, 0xb81c24, 0xf0f0f0, 0x1d7a4a, 0xe8a020]) jobs.push(() => mats.sport.push(material(sportBody({ jersey: j }), srcR.tex.bodyN, 0.6)));
      jobs.push(() => (P = props()));
      return () => planCheer(anims, KA, both, [...CHEER, "give"]);
    }
    // ---- 女の人・子ども・お年寄り ----
    // 服の組み合わせ(top 上着、bot ズボン・スカート、shoe 靴。null はもとのまま)。o: もとの服のまま
    const LOOKS = {
      f05: [
        { o: 1, tag: "casual" },
        { top: 0x26272c, bot: 0x202126, shoe: 0x141414, tag: "suit" }, // 黒のスーツ(パンツ)
        { top: 0xc9b48e, bot: 0x2a3142, tag: "casual" }, // ベージュの上着と紺
        { top: 0xe9e6df, bot: 0x8aa3c0, tag: "casual" }, // 白い上着と明るいジーンズ
        { top: 0x2d3a55, bot: 0xb9ad94, tag: "casual" }, // 紺の上着とベージュ
        { top: 0x6b7457, bot: 0x26282c, tag: "casual" }, // カーキ
      ],
      f02: [
        { o: 1, tag: "casual" },
        { top: 0xf3f2ee, bot: 0x252a3a, shoe: 0x1c1a18, tag: "suit" }, // 白いブラウスと紺のスカート
        { top: 0xd6e2ef, bot: 0x1d1e22, tag: "suit" }, // 水色のブラウスと黒のスカート
        { top: 0xd8c7a6, bot: 0x5b4636, tag: "casual" }, // ベージュのニットと茶色のスカート
        { top: 0xe8c9c8, bot: 0x6f7279, tag: "casual" }, // 薄いピンクとグレー
        { top: 0xf4f3ef, bot: 0x263048, shoe: 0x2a2018, tag: "student" }, // 制服(白いブラウスと紺のスカート)
      ],
      bf3: [
        { o: 1, tag: "suit" },
        { top: 0x25262b, bot: 0x25262b, shoe: 0x121212, tag: "suit" }, // 黒のスーツ
        { top: 0x283147, bot: 0x283147, shoe: 0x15151a, tag: "suit" }, // 紺のスーツ
        { top: 0x6e7076, bot: 0x6e7076, shoe: 0x1a1a1a, tag: "suit" }, // グレーのスーツ
        { top: 0xcfc6b3, bot: 0xcfc6b3, shoe: 0x6a5240, tag: "suit" }, // ベージュ
      ],
      bf2: [
        { o: 1, tag: "old" },
        { top: 0x6a5470, bot: 0x5c5e63, tag: "old" }, // 紫のカーディガンとグレー
        { top: 0xbfb08f, bot: 0x5a4a3c, tag: "old" }, // ベージュと茶色
        { top: 0x56624e, bot: 0x3c3e44, tag: "old" }, // 深い緑
        { top: 0x2f3a52, bot: 0x8c8a86, tag: "old" }, // 紺と明るいグレー
      ],
      m03: [
        { o: 1, tag: "old" },
        { top: 0x5e6268, bot: 0x3a3c40, tag: "old" }, // グレーの上着
        { top: 0xb8ab88, bot: 0x6a6658, tag: "old" }, // ベージュのジャンパー
        { top: 0x2b3446, bot: 0x8a8070, tag: "old" }, // 紺とカーキ
        { top: 0x4f5843, bot: 0x2c2e33, tag: "old" }, // 深い緑
      ],
      cm1: [
        { o: 1, tag: "kid" },
        { top: 0xf2f2f0, bot: 0x1c1f2a, shoe: 0xe8e8e4, tag: "student" }, // 制服(白いシャツと黒のズボン)
        { top: 0x1a1b20, bot: 0x1a1b20, shoe: 0x1c1a18, tag: "student" }, // 学生服(黒)
        { top: 0xc8423a, bot: 0x2e3a55, tag: "kid" }, // 赤いトレーナーと紺
        { top: 0x3f7a55, bot: 0x8c7f68, tag: "kid" }, // 緑とベージュ
        { top: 0xe0b23a, bot: 0x3a4a6a, tag: "kid" }, // 黄色
      ],
      cf1: [
        { o: 1, tag: "kid" },
        { top: 0x22283a, bot: 0x22283a, shoe: 0x1c1a18, tag: "student" }, // 紺の制服
        { top: 0xf2f1ed, bot: 0x2a3148, shoe: 0xeeeeea, tag: "student" }, // 白いシャツと紺
        { top: 0x9ac0e0, bot: 0x3c4a6a, tag: "kid" }, // 水色
        { top: 0xf0d27a, bot: 0x8aa0c0, tag: "kid" }, // 黄色
        { top: 0xd98aa8, bot: 0x4a4e58, tag: "kid" }, // ピンク
      ],
    };
    // 髪の色(null はもとのまま)。お年寄りは白髪・グレー、染めた茶色も
    const HAIRS = {
      f05: [null, 0x1a1411, 0x3a2a1e, 0x5a3e2a],
      f02: [null, 0x15110f, 0x4a3324],
      bf3: [null, 0x120f0d, 0x3d2b20],
      bf2: [0xb8b6b2, 0x8e8c88, 0xd8d6d0, 0x4a3a2e],
      m03: [null], // 地肌の透ける白髪は、塗ると まだらになるので、もとのまま
      cm1: [0x151210, 0x2a1f17],
      cf1: [0x14110f, 0x2c2118, 0x3a2a1e],
    };
    // 手をつないで歩く親子: 子どもは親の右に dz、大きさ ks。つなぐ手の位置 P(親の体の座標)
    const PAIR = { dz: 0.5, ks: 0.8, P: [0.06, 0.74, 0.28] };
    // 大きな絵を何コマかに分けて塗る。row(d, size, y0, y1) で行ごとに塗り、done(texture) で受け取る
    function paint(img, size, row, done) {
      let cv = null;
      jobs.push(() => (cv = canvasOf({ image: img }, size)));
      for (let y0 = 0; y0 < size; y0 += 64) jobs.push(() => row(cv.d.data, size, y0, Math.min(size, y0 + 64)));
      jobs.push(() => done(texOf(cv)));
    }
    const lumOf = (a, i) => (a[i] * 0.3 + a[i + 1] * 0.55 + a[i + 2] * 0.15) / 255;
    function planExtra(x) {
      const rg = x.rg, e = x.e, T = rg.tex, key = x.key;
      for (const t of [T.body, T.head, T.hair, T.glasses]) if (t) (t.encoding = THREE.sRGBEncoding), (t.anisotropy = 4);
      rg.P.updateMatrixWorld(true);
      const K = kit([{ rg, mat: /body/, slot: 0 }, { rg, mat: /head/, slot: 1 }, { rg, mat: /opacity/, slot: 2, two: true }, { rg, mat: /glasses/, slot: 3, two: true }]);
      jobs.push(() => jobs.unshift(...bagsOf(K, rg, e.sex === "f")));
      // 脚の長さの比(歩幅・足の大きさを合わせる)
      const k = (rg.leg[0] + rg.leg[1]) / (srcM.leg[0] + srcM.leg[1]);
      (x.k = k), (x.K = K);
      for (const kind of e.kinds) {
        let hold = null;
        if (kind === "lead") hold = [PAIR.P[0], PAIR.P[1], rg.side.R * PAIR.P[2]];
        if (kind === "held") hold = [PAIR.P[0] / PAIR.ks, PAIR.P[1] / PAIR.ks, (rg.side.R * (PAIR.P[2] - PAIR.dz)) / PAIR.ks];
        const fr = (x.anims[kind] = { frames: [], n: N_WALK, kit: K, stride: (kind === "old" || kind === "oldR" ? GAIT_OLD.stride : STRIDE) * k });
        const fn = walkPose(kind, { k, ka: rg.rest.R_Foot.p.y / srcM.rest.R_Foot.p.y, hold });
        const nf = kind === "sit" ? 1 : N_WALK + 1;
        for (let i = 0; i < nf; i++) jobs.push(() => fr.frames.push(bakeFrame(K, [rg], fn, i)));
        // 杖の長さ: 右手の高さ(コマの平均)
        if (kind === "oldR") jobs.push(() => (fr.gripY = fr.frames.slice(0, N_WALK).reduce((s, f) => s + f.att.R_Grip.elements[13], 0) / N_WALK));
      }
      if (e.mama) {
        const d = bikeDims("mama", rg);
        const fr = (x.anims.mama = { frames: [], n: N_PEDAL, kit: K, dims: d });
        const fn = pedalPose(d);
        for (let i = 0; i < N_PEDAL; i++) jobs.push(() => fr.frames.push(bakeFrame(K, [rg], fn, i)));
        jobs.push(() => {
          fr.wheel = wheelGeo(d.R, 0.02, false);
          fr.crankG = crankGeo(d);
          fr.pedalG = pedalGeo();
          fr.bikes = [];
          fr.seatG = childSeatGeo(d);
        });
        for (const col of BIKE_COL.mama) jobs.push(() => fr.bikes.push({ col, geo: bikeGeo(d, col) }));
      }
      // 塗り分けの印(左: 体、右: 頭)と、もとの色の明るさ(印ごとの平均)
      const mk = {};
      jobs.push(() => {
        const c = document.createElement("canvas");
        c.width = 1024;
        c.height = 512;
        const cx = c.getContext("2d", { willReadFrequently: true });
        cx.drawImage(T.mask.image, 0, 0, 1024, 512);
        mk.d = cx.getImageData(0, 0, 1024, 512).data;
        // 512 で見た平均の明るさ
        const b = canvasOf(T.body, 512).d.data, h = canvasOf(T.head, 512).d.data;
        const sum = [0, 0, 0, 0], w = [1e-6, 1e-6, 1e-6, 1e-6];
        for (let y = 0; y < 512; y++)
          for (let xx = 0; xx < 512; xx++) {
            const i = (y * 512 + xx) * 4, j = (y * 1024 + xx) * 4, L = lumOf(b, i);
            for (let c2 = 0; c2 < 3; c2++) {
              const m = mk.d[j + c2] / 255;
              if (m > 0.5) (sum[c2] += L), (w[c2] += 1);
            }
            const mh = mk.d[j + 2048] / 255;
            if (mh > 0.5) (sum[3] += lumOf(h, i)), (w[3] += 1);
          }
        mk.Lm = sum.map((s, i) => Math.max(0.03, s / w[i]));
      });
      // 体(服の色)
      x.mats.body = [];
      const MS = 512;
      for (const lk of LOOKS[key]) {
        if (lk.o) {
          jobs.push(() => x.mats.body.push({ tag: lk.tag, m: material(T.body, T.bodyN, 0.8) }));
          continue;
        }
        const ops = [[0, lk.top], [1, lk.bot], [2, lk.shoe]].filter((q) => q[1] != null).map(([ch, col]) => [ch, rgbOf(col)]);
        paint(T.body.image, MS, (a, S, y0, y1) => {
            const sc = 512 / S;
            for (let y = y0; y < y1; y++)
              for (let xx = 0; xx < S; xx++) {
                const i = (y * S + xx) * 4, j = (((y * sc) | 0) * 1024 + ((xx * sc) | 0)) * 4;
                for (let q = 0; q < ops.length; q++) {
                  const ch = ops[q][0], kk = mk.d[j + ch] / 255;
                  if (kk < 0.02) continue;
                  const L = lumOf(a, i), f = Math.min(1.9, Math.pow(L / mk.Lm[ch], ch === 2 ? 1 : 1.15)), t = ops[q][1];
                  for (let c = 0; c < 3; c++) a[i + c] = Math.min(255, a[i + c] * (1 - kk) + t[c] * f * kk);
                }
              }
          }, (tex) => x.mats.body.push({ tag: lk.tag, m: material(tex, T.bodyN, 0.82) }));
      }
      // 頭(髪の色)と、髪の房(透ける絵)。同じ番号で組にする
      x.mats.hair = [];
      let LmCard = 0.3;
      if (T.hair)
        jobs.push(() => {
          const d = canvasOf(T.hair, 256).d.data;
          let s = 0, n = 1e-6;
          for (let i = 0; i < d.length; i += 4) if (d[i + 3] > 128) (s += lumOf(d, i)), (n += 1);
          LmCard = Math.max(0.03, s / n);
        });
      for (const hc of HAIRS[key]) {
        const it = { head: null, card: null, glasses: null };
        jobs.push(() => x.mats.hair.push(it));
        if (hc == null) jobs.push(() => (it.head = material(T.head, T.headN, 0.55)));
        else
          paint(T.head.image, MS, (a, S, y0, y1) => {
              const sc = 512 / S, t = rgbOf(hc);
              for (let y = y0; y < y1; y++)
                for (let xx = 0; xx < S; xx++) {
                  const i = (y * S + xx) * 4, kk = mk.d[(((y * sc) | 0) * 1024 + 512 + ((xx * sc) | 0)) * 4] / 255;
                  if (kk < 0.02) continue;
                  const f = Math.min(1.8, Math.pow(lumOf(a, i) / mk.Lm[3], 1.1));
                  for (let c = 0; c < 3; c++) a[i + c] = Math.min(255, a[i + c] * (1 - kk) + t[c] * f * kk);
                }
            }, (tex) => (it.head = material(tex, T.headN, 0.55)));
        if (T.hair) {
          if (hc == null) jobs.push(() => (it.card = cardMaterial(T.hair)));
          else
            paint(T.hair.image, 1024, (a, S, y0, y1) => {
                const t = rgbOf(hc);
                for (let i = y0 * S * 4; i < y1 * S * 4; i += 4) {
                  if (!a[i + 3]) continue;
                  const f = Math.min(1.8, Math.pow(lumOf(a, i) / LmCard, 1.1));
                  for (let c = 0; c < 3; c++) a[i + c] = Math.min(255, t[c] * f);
                }
              }, (tex) => (it.card = cardMaterial(tex)));
        }
        if (T.glasses) jobs.push(() => (it.glasses = x.glassMat || (x.glassMat = glassMaterial(T.glasses))));
      }
    }
    // 髪の房: 透ける所は描かない(影も同じ形になる)。表と裏の両方
    function cardMaterial(map) {
      sendNow(map);
      const m = new THREE.MeshStandardMaterial({ map, alphaTest: 0.42, side: THREE.DoubleSide, roughness: 0.6, metalness: 0, envMapIntensity: 0.3, emissive: 0xffffff, emissiveMap: map, emissiveIntensity: nightK });
      allMats.push(m);
      return m;
    }
    // めがね(レンズは半分透ける)
    function glassMaterial(map) {
      sendNow(map);
      const m = new THREE.MeshStandardMaterial({ map, transparent: true, depthWrite: false, side: THREE.DoubleSide, forceSinglePass: true, roughness: 0.25, metalness: 0.2 });
      return m;
    }
    // 角の丸い箱(w, h, d: 大きさ、r: 角の丸み)
    function rbox(w, h, d, r) {
      const g = new THREE.BoxGeometry(w, h, d, 4, 4, 4), p = g.attributes.position, v = new THREE.Vector3();
      for (let i = 0; i < p.count; i++) {
        v.fromBufferAttribute(p, i);
        const q = V3(Math.max(-w / 2 + r, Math.min(w / 2 - r, v.x)), Math.max(-h / 2 + r, Math.min(h / 2 - r, v.y)), Math.max(-d / 2 + r, Math.min(d / 2 - r, v.z)));
        const dd = v.clone().sub(q);
        if (dd.lengthSq() > 1e-9) v.copy(q.add(dd.normalize().multiplyScalar(r)));
        p.setXYZ(i, v.x, v.y, v.z);
      }
      g.computeVertexNormals();
      return g;
    }
    // 自転車の後ろの子ども用の座席(荷台の上): 丸いからの座面と背もたれ(頭の横まで)、横の囲い、足のせ、前の手すり
    function childSeatGeo(d) {
      const M4 = (x, y, z, rx, ry, rz) => new THREE.Matrix4().compose(V3(x, y, z), new THREE.Quaternion().setFromEuler(new THREE.Euler(rx || 0, ry || 0, rz || 0)), V3(1, 1, 1));
      const R = d.R, x0 = d.rear - 0.07, y0 = R + 0.44, shell = 0x2c2e33, pad = 0x4a5a70, bar = 0x8a8c90;
      const parts = [
        { geo: rbox(0.3, 0.05, 0.3, 0.02), m: M4(x0, y0 + 0.035, 0), c: shell }, // 座面
        { geo: rbox(0.24, 0.035, 0.24, 0.015), m: M4(x0 + 0.01, y0 + 0.07, 0), c: pad },
        { geo: rbox(0.06, 0.56, 0.32, 0.025), m: M4(x0 - 0.15, y0 + 0.32, 0, 0, 0, 0.1), c: shell }, // 背もたれ
        { geo: rbox(0.03, 0.4, 0.24, 0.012), m: M4(x0 - 0.115, y0 + 0.29, 0, 0, 0, 0.1), c: pad },
        { geo: new THREE.CylinderGeometry(0.012, 0.012, 0.26, 8), m: M4(x0 + 0.16, y0 + 0.24, 0, Math.PI / 2, 0, 0), c: bar }, // 前の手すり
      ];
      for (const s of [-1, 1]) {
        parts.push({ geo: rbox(0.26, 0.16, 0.03, 0.012), m: M4(x0 - 0.02, y0 + 0.15, s * 0.155), c: shell }); // 横の囲い
        parts.push({ geo: rbox(0.08, 0.16, 0.05, 0.02), m: M4(x0 - 0.15, y0 + 0.52, s * 0.15, 0, 0, 0.1), c: shell }); // 頭の横
        parts.push({ geo: new THREE.CylinderGeometry(0.01, 0.01, 0.2, 6), m: M4(x0 + 0.16, y0 + 0.14, s * 0.13), c: bar });
        parts.push({ geo: rbox(0.1, 0.025, 0.08, 0.01), m: M4(x0 + 0.17, R + 0.1, s * 0.13), c: shell }); // 足のせ
        parts.push({ geo: new THREE.CylinderGeometry(0.009, 0.009, 0.36, 6), m: M4(x0 + 0.12, R + 0.28, s * 0.13, 0, 0, -0.2), c: bar });
      }
      return merge(parts);
    }
    // ---- 1人を出す ----
    // 男の人の歩行者: { obj, step(dt, v) }
    function pedMan(rnd, force, mv = gaitOf) {
      const pick = (a) => a[Math.floor(rnd() * a.length) % a.length];
      const r = rnd();
      const kind = force || (r < 0.16 ? "phone" : r < 0.36 ? "carry" : "walk");
      const A = anims[kind];
      const hair = rnd() < 0.6;
      const body = pick(mats.body);
      const ml = [body.m, pick(mats.cap), null, pick(mats.hair)];
      ml[2] = ml[0];
      if (!ml[1]) ml[1] = ml[0];
      const st = hair ? "hair" : "cap";
      const g = new THREE.Group();
      const mesh = bodyOf(A.kit, st, ml);
      g.add(mesh);
      const acc = [];
      const add = (pr, mat) => {
        const m = new THREE.Mesh(pr.geo, mat || P.mat.cloth);
        m.userData.own = true; // その人だけの形(いなくなったら捨てる)
        m.matrixAutoUpdate = false;
        m.castShadow = true;
        g.add(m);
        acc.push({ m, bone: pr.bone });
      };
      if (kind === "phone") add(P.phone(), P.mat.shiny);
      if (kind === "carry") {
        const k = rnd();
        add(k < 0.35 ? P.bag(0xf4f4f0, "plastic") : k < 0.65 ? P.bag(0xb08a5a, "paper") : k < 0.85 ? P.bag(pick([0x2a2c30, 0x6a5a48, 0xc8c0b0]), "tote") : P.umbrella(pick([0x1a1b1f, 0x2a3a5a, 0x7a1c22, 0xe0e0e0])));
      }
      if (kind === "give") add(P.bag(pick([0xf4f4f0, 0xe8b830, 0x2f6fd0]), "tote"));
      const b2 = kind === "give" ? 1 : rnd();
      if (b2 < (body.tag === "student" ? 0.7 : 0.25)) wear(A.kit, mesh, add, "pack", pick([0x1c1d20, 0x2a3550, 0x3a3a3a, 0x6a3a2a]));
      else if (b2 < 0.45 && body.tag !== "student") wear(A.kit, mesh, add, "side", pick([0x4a3424, 0x1c1c1e, 0x8a7a5a]));
      if (rnd() < 0.12) add(P.mask());
      // 体つき(身長と、肩幅・胴の厚み)
      const tall = 0.94 + rnd() * 0.1, wide = 0.95 + rnd() * 0.1;
      g.scale.set(tall * wide, tall, tall * wide);
      const gait = mv((f, w) => setPose(mesh, acc, A, f, w), A.n, STRIDE * tall, rnd());
      g.userData.size = [0.75, 0.75];
      g.userData.crowd = true;
      return { obj: g, step: gait };
    }
    // 歩く・立ち止まる(1人ぶん)。set(f, w): f コマ目(小数)・立ち姿の割合 w の形にする。stride: 1周期で進む距離、ph: はじめの足の位置(0〜1)
    // 止まるとき・歩き出すときは、歩く形と立つ形の間を 0.3秒ほどでつなぐ(前は、1コマで切りかわっていた)
    function gaitOf(set, n, stride, ph) {
      let w = null;
      set(ph * n, 0);
      return (dt, v) => {
        const go = v < 0.15 ? 1 : 0;
        w = w == null ? go : go ? Math.min(1, w + dt / 0.3) : Math.max(0, w - dt / 0.3);
        if (!go) ph = (ph + (v * dt) / stride) % 1;
        set(ph * n, w * w * (3 - 2 * w));
      };
    }
    // 女の人・子ども・お年寄りの1人分(形と材質と小物)。kind: 焼き込んだ歩き方。o: { tag 服の種類, look 服の番号, hair 髪の番号 }
    function figure(x, kind, rnd, o = {}) {
      const pick = (a) => a[Math.floor(rnd() * a.length) % a.length];
      const A = x.anims[kind];
      const bl = x.mats.body.filter((b) => !o.tag || o.tag.includes(b.tag));
      const body = o.look != null ? x.mats.body[o.look % x.mats.body.length] : pick(bl.length ? bl : x.mats.body);
      const hr = o.hair != null ? x.mats.hair[o.hair % x.mats.hair.length] : pick(x.mats.hair);
      const ml = [body.m, hr.head, hr.card || body.m, hr.glasses || body.m];
      const g = new THREE.Group();
      const mesh = bodyOf(A.kit, "*", ml);
      g.add(mesh);
      const acc = [];
      // 小物は男の人の大きさで作ってあるので、この人の体に合わせる(頭の物は頭の位置へ)
      const sp = x.e.h / 1.72, hk = x.e.kid ? 0.93 : x.e.sex === "f" ? 0.96 : 1;
      const hp0 = srcM.rest.Head.p, hp1 = x.rg.rest.Head.p;
      const add = (pr, mat) => {
        const geo = pr.geo;
        if (pr.bone === "Head") geo.applyMatrix4(new THREE.Matrix4().makeTranslation(hp1.x, hp1.y, hp1.z).multiply(new THREE.Matrix4().makeScale(hk, hk, hk)).multiply(new THREE.Matrix4().makeTranslation(-hp0.x, -hp0.y, -hp0.z)));
        else if (!pr.fit && !/Grip|Phone/.test(pr.bone)) geo.applyMatrix4(new THREE.Matrix4().makeScale(sp, sp, sp * (x.e.sex === "f" ? 0.92 : 1)));
        const m = new THREE.Mesh(geo, mat || P.mat.cloth);
        m.userData.own = true;
        m.matrixAutoUpdate = false;
        m.castShadow = true;
        g.add(m);
        acc.push({ m, bone: pr.bone });
      };
      const set = (f, w) => setPose(mesh, acc, A, f, w);
      return { g, mesh, acc, A, body, add, wear: (kd, c) => wear(A.kit, mesh, add, kd, c), set, pick };
    }
    // 歩く1人(または手をつないだ親子)を動かす。parts: [{ f: figure, tall }]
    function walker(parts, vk, size) {
      const G = new THREE.Group();
      const gait = parts.map((p) => (G.add(p.f.g), gaitOf(p.f.set, p.f.A.n, p.f.A.stride * p.tall, p.ph)));
      G.userData.size = size;
      G.userData.crowd = true;
      return {
        obj: G,
        vk,
        step(dt, v) {
          for (const g of gait) g(dt, v);
        },
      };
    }
    const xr = (...ks) => ks.map((k) => X[k]).filter((x) => x && x.ready);
    // その場の動き(1秒に hz 回)。step(dt, on): on = 1 の間だけ動き、0 ならふつうに立つ(0.5秒でつなぐ)
    const cheerOf = (hz) => (set, n, _, ph) => {
      let w = 1;
      set(ph * n, 1);
      return (dt, on) => {
        const w0 = w;
        w = Math.min(1, Math.max(0, w + (on ? -dt : dt) / 0.5));
        if (w === 1 && w0 === 1) return;
        ph = (ph + dt * hz) % 1;
        set(ph * n, w * w * (3 - 2 * w));
      };
    };
    // 道ばたで応援する人(force: "give" なら補給所の係の人、"f05/jump" なら人と動きを決める)。まだ用意できていなければ null
    function fan(rnd, force) {
      if (!ready || !anims.give) return null;
      if (force === "give") return pedMan(rnd, force, cheerOf(0.45));
      const pick = (a) => a[Math.floor(rnd() * a.length) % a.length], r = rnd(), [who, kd] = force ? force.split("/") : [];
      const L = (who ? xr(who) : r < 0.42 ? [] : xr(...(r < 0.68 ? ["f05", "f02", "bf3"] : r < 0.88 ? ["cm1", "cf1"] : ["bf2", "m03"]))).filter((x) => x.anims.wave), x = L.length ? pick(L) : null;
      let kind = kd || pick(x && x.e.old ? ["clap", "wave"] : ["clap", "clap", "wave", "jump", "jump"]);
      if (x && !x.anims[kind]) kind = "wave";
      const mv = cheerOf({ clap: 1.5, wave: 1.15, jump: 1.75 }[kind] * (0.88 + rnd() * 0.24));
      if (!x) return pedMan(rnd, kind, mv);
      const f = figure(x, kind, rnd, { tag: ["casual", "kid", "student"] }), b = rnd(), g = new THREE.Group();
      if (b < 0.4) f.wear(b < 0.2 ? "side" : "pack", pick([0x1c1d20, 0x2a3550, 0x8a7a5a, 0x6a2a2a]));
      f.g.scale.setScalar(x.e.kid ? 0.84 + rnd() * 0.28 : 0.95 + rnd() * 0.08);
      g.add(f.g);
      g.userData.size = [0.75, 0.75];
      g.userData.crowd = true;
      return { obj: g, step: mv(f.set, N_CHEER, 0, rnd()) };
    }
    // 歩行者: { obj, step(dt, v), vk 歩く速さの倍率 }。まだ用意できていなければ null
    // 東京の街の人: 男の人(通勤・学生・買い物)、女の人、中高生、親子、小学生、お年寄り
    // force: 男の人の歩き方("walk" など)、または "who/kind"(例 "f05/phone"、"pair/f02/cm1"、"m03/oldR")
    function ped(rnd, force) {
      if (!ready) return null;
      const pick = (a) => a[Math.floor(rnd() * a.length) % a.length];
      let who = null, kind = null, r = rnd();
      if (force) {
        if (!force.includes("/")) return pedMan(rnd, force);
        [who, kind] = force.split("/");
        r = who === "pair" ? 0.7 : 1;
      }
      const W = xr("f05", "f02", "bf3"), K = xr("cm1", "cf1"), O = xr("bf2", "m03");
      const mom = xr("f05", "f02");
      if (!force && (r < 0.3 || (!W.length && !O.length))) return pedMan(rnd);
      // 手をつないだ親子
      if (who === "pair" || (!force && r >= 0.66 && r < 0.73 && mom.length && K.length)) {
        const mx = force ? X[kind] : pick(mom), kx = force ? X[force.split("/")[2]] : pick(K);
        if (!mx || !kx || !mx.ready || !kx.ready) return pedMan(rnd);
        const f1 = figure(mx, "lead", rnd, { tag: ["casual"] }), f2 = figure(kx, "held", rnd, { tag: ["kid"] });
        f2.g.scale.setScalar(PAIR.ks);
        f2.g.position.z = mx.rg.side.R * PAIR.dz;
        if (rnd() < 0.4) f2.add(P.kidhat(0xf0d030));
        if (rnd() < 0.5) f1.wear("side", pick([0x4a3424, 0x1c1c1e, 0x8a7a5a, 0xc8b8a0]));
        else if (rnd() < 0.5) f1.wear("pack", pick([0x1c1d20, 0x3a3a3a, 0x6a5a48]));
        return walker([{ f: f1, tall: 1, ph: rnd() }, { f: f2, tall: PAIR.ks, ph: rnd() }], 0.82, [0.8, 1.4]);
      }
      let x, f, tall, vk = 1;
      if (who ? EXTRA[who] && EXTRA[who].old : !force && r >= 0.77) {
        // お年寄り: ゆっくり、背中を丸めて。半分は杖か買い物袋を右手に
        x = who ? X[who] : O.length ? pick(O) : null;
        if (!x || !x.ready) return pedMan(rnd);
        kind = kind || (rnd() < 0.55 ? "oldR" : "old");
        f = figure(x, kind, rnd);
        if (kind === "oldR") {
          if (rnd() < 0.6) f.add(P.cane(f.A.gripY + 0.01, pick([0x3a2a1e, 0x2a2a2c, 0x5a4a3a])), P.mat.shiny);
          else f.add(P.bag(pick([0xf4f4f0, 0xe8e4dc, 0x4a5a6a, 0x6a5a48]), pick(["plastic", "tote"])));
        } else if (rnd() < 0.35) f.wear("pack", pick([0x3a4a3a, 0x2a3550, 0x5a4a3a]));
        else if (rnd() < 0.4) f.wear("side", pick([0x4a3424, 0x2c2c2e]));
        if (rnd() < 0.25) f.add(P.mask());
        tall = 0.96 + rnd() * 0.06;
        vk = 0.62 + rnd() * 0.12;
      } else if (who ? EXTRA[who] && EXTRA[who].kid : !force && r >= 0.58 && r < 0.77 && K.length) {
        // 子ども: 中高生(制服・リュック)、小学生(ランドセル・黄色い帽子)
        x = who ? X[who] : pick(K);
        if (!x || !x.ready) return pedMan(rnd);
        const teen = who ? kind !== "small" : r < 0.66 || rnd() < 0.3;
        f = figure(x, "walk", rnd, { tag: teen ? ["student"] : ["kid", "student"] });
        if (teen) {
          tall = 1.05 + rnd() * 0.08; // 150〜160cm
          if (rnd() < 0.75) f.wear("pack", pick([0x1c1d20, 0x2a3550, 0x3a3a3a, 0x24242a]));
          else f.wear("side", pick([0x1c1d20, 0x2a3550]));
        } else {
          tall = 0.84 + rnd() * 0.08; // 120〜130cm
          f.wear("ran", pick([0x1a1a1c, 0x8a1c22, 0x5a2a22, 0x2a3a5a, 0xb05a7a]));
          if (rnd() < 0.5) f.add(P.kidhat(0xf0d030));
        }
      } else {
        // 女の人: 通勤・買い物・普段
        x = who ? X[who] : pick(W);
        if (!x || !x.ready) return pedMan(rnd);
        kind = kind || (r < 0.37 ? "phone" : r < 0.47 ? "carry" : "walk");
        if (!x.anims[kind]) kind = "walk";
        f = figure(x, kind, rnd, { tag: ["casual", "suit"] });
        if (kind === "phone") f.add(P.phone(), P.mat.shiny);
        if (kind === "carry") {
          const q = rnd();
          f.add(q < 0.35 ? P.bag(0xf4f4f0, "plastic") : q < 0.6 ? P.bag(pick([0xb08a5a, 0xe8e0d0]), "paper") : q < 0.85 ? P.bag(pick([0x2a2c30, 0x6a5a48, 0xc8c0b0, 0x8a2a30]), "tote") : P.umbrella(pick([0x1a1b1f, 0x7a1c22, 0xe0e0e0, 0x5a6a8a])));
        }
        const b2 = rnd();
        if (b2 < 0.5) f.wear("side", pick([0x4a3424, 0x1c1c1e, 0x8a7a5a, 0xc8b8a0, 0x6a2a2a]));
        else if (b2 < 0.62) f.wear("pack", pick([0x1c1d20, 0x3a3a3a, 0x6a5a48]));
        if (rnd() < 0.15) f.add(P.mask());
        tall = 0.95 + rnd() * 0.08;
      }
      f.g.scale.setScalar(tall);
      return walker([{ f, tall, ph: rnd() }], vk, [0.75, 0.75]);
    }
    // 自転車の人: { obj, step(dt, v) }
    function cyclist(rnd, force) {
      if (!ready) return null;
      const pick = (a) => a[Math.floor(rnd() * a.length) % a.length];
      const r = rnd();
      // force: "mama" | "cross" | "road"、または "f05/mama"(女の人のママチャリ)・"f05/mama/seat"(子どもを後ろに乗せる)
      const fs = force && force.includes("/") ? force.split("/") : null;
      const type = fs ? "mama" : force || (r < 0.55 ? "mama" : r < 0.8 ? "cross" : "road");
      // ママチャリの半分くらいは女の人(ときどき、後ろの座席に子ども)
      const moms = xr("f05", "f02");
      const fx = fs ? (X[fs[0]] && X[fs[0]].ready ? X[fs[0]] : null) : type === "mama" && moms.length && rnd() < 0.55 ? pick(moms) : null;
      const A = fx ? fx.anims.mama : anims[type], d = A.dims;
      const g = new THREE.Group();
      // 自転車の形(色ごとに1つ作って使い回す)
      const bg = pick(A.bikes);
      const frame = new THREE.Mesh(bg.geo, bikeMat());
      const wheels = [d.rear, d.front].map((x) => {
        const w = new THREE.Mesh(A.wheel, bikeMat());
        w.position.set(x, d.R, 0);
        return w;
      });
      const crank = new THREE.Mesh(A.crankG, bikeMat());
      crank.position.set(d.bb[0], d.bb[1], 0);
      const pedals = [1, -1].map(() => new THREE.Mesh(A.pedalG, bikeMat()));
      g.add(frame, ...wheels, crank, ...pedals);
      // 乗る人
      let st, ml, pack = 0;
      const acc = [];
      const add = (pr, mat) => {
        const m = new THREE.Mesh(pr.geo, mat || P.mat.cloth);
        m.userData.own = true; // その人だけの形(いなくなったら捨てる)
        m.matrixAutoUpdate = false;
        m.castShadow = true;
        g.add(m);
        acc.push({ m, bone: pr.bone });
      };
      if (type === "road") {
        st = "*";
        const sm = pick(mats.sport), hm = pick(mats.roadHead);
        ml = [sm, sm, sm, hm];
        add(P.helmet(pick([0xf2f2f2, 0x1a1b1e, 0xb81c24, 0x1f4fa0])), P.mat.shiny);
      } else if (!fx) {
        const body = pick(mats.body.filter((b) => (type === "cross" ? b.tag !== "student" : true)));
        st = rnd() < 0.65 ? "hair" : "cap";
        ml = [body.m, pick(mats.cap), body.m, pick(mats.hair)];
        if (body.tag === "student" || rnd() < 0.2) pack = pick([0x1c1d20, 0x2a3550, 0x3a3a3a]);
        if (type === "cross" && rnd() < 0.3) add(P.helmet(pick([0xf2f2f2, 0x1a1b1e])), P.mat.shiny);
      }
      if (type === "mama" && rnd() < 0.6) {
        // 前かごの荷物
        const m = new THREE.Mesh(P.bag(pick([0xf4f4f0, 0xb08a5a, 0x2a2c30]), rnd() < 0.5 ? "plastic" : "paper").geo, P.mat.cloth);
        m.userData.own = true;
        m.position.set(d.front + 0.1, 0.78 + 0.26, 0);
        m.rotation.y = rnd() * 3;
        g.add(m);
      }
      let mesh;
      if (fx) {
        // 女の人の乗り手: 体の形も材質も、その人のもの
        const fg = figure(fx, "mama", rnd, { tag: ["casual", "suit"] });
        st = "*";
        mesh = fg.mesh;
        g.add(fg.g);
        acc.push(...fg.acc);
        const kids = xr("cm1", "cf1");
        if (kids.length && (fs ? fs[2] === "seat" : rnd() < 0.4)) {
          // 後ろの子ども用の座席と、座った子ども(ヘルメット)
          g.add(new THREE.Mesh(A.seatG, bikeMat()));
          const kx = pick(kids), kf = figure(kx, "sit", rnd, { tag: ["kid"] }), ks = 0.72;
          kf.add(P.helmet(pick([0xf2f2f2, 0xe86a8a, 0x5a9ad8, 0xf0c020])), P.mat.shiny);
          kf.set(0, 0);
          kf.g.scale.setScalar(ks);
          kf.g.position.set(d.rear - 0.1, d.R + 0.44 + 0.085 + 0.065 - kx.rg.rest.R_Thigh.p.y * ks, 0);
          g.add(kf.g);
        }
      } else {
        mesh = bodyOf(A.kit, st, ml);
        g.add(mesh);
        if (pack) wear(A.kit, mesh, add, "pack", pack);
      }
      g.traverse((o) => o.isMesh && (o.castShadow = true));
      let th = rnd() * Math.PI * 2;
      const set = () => {
        setPose(mesh, acc, A, (th / (Math.PI * 2)) * A.n);
        crank.rotation.z = -th;
        pedals.forEach((p, i) => {
          const aa = th + (i ? Math.PI : 0);
          p.position.set(d.bb[0] + Math.sin(aa) * d.crank, d.bb[1] + Math.cos(aa) * d.crank, (i ? -1 : 1) * 0.1);
        });
      };
      set();
      g.userData.size = [1.9, 0.8];
      g.userData.crowd = true;
      return {
        obj: g,
        type,
        step(dt, v) {
          for (const w of wheels) w.rotation.z -= (v * dt) / d.R;
          // ケイデンス: 速さに合わせて(ギア比の代わり)
          if (v > 0.5) th = (th + ((v * dt) / d.R) * (type === "mama" ? 0.42 : 0.33)) % (Math.PI * 2);
          set();
        },
      };
    }
    let bm = null;
    const bikeMat = () => bm || (bm = new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.42, metalness: 0.35, envMapIntensity: 0.8 }));
    // 夜: 暗くなりすぎないよう、服の色を少しだけ自分で光らせる(街の照明の照り返しの代わり)
    function setNight(k) {
      if (k === nightK) return;
      nightK = k;
      for (const m of allMats) m.emissiveIntensity = k;
    }
    // 走り出す前に描いておく見本(人のモデルは1体ずつあとから届くので、同じ描き方の物を先に1つずつ作る)
    function samples() {
      THREE = T();
      const t = new THREE.DataTexture(new Uint8Array([128, 128, 255, 255]), 1, 1);
      t.needsUpdate = true;
      const L = [material(t, t, 0.8), cardMaterial(t), glassMaterial(t), bandMat(0x1a1a1c), new THREE.MeshStandardMaterial({ vertexColors: true })];
      allMats.length -= 2; // (見本は、夜の明るさの調整に入れない)
      return L.map((m, i) => [m, i < 4 ? "s" : "m"]);
    }
    return { load, ped, fan, cyclist, drop, setNight, samples, ready: () => ready, _anims: anims, _X: X, _extra: () => Object.keys(X).filter((k) => X[k].ready), _jobs: () => jobs.length, _flush: () => { while (jobs.length) jobs.shift()(); ready = true; } };
  })();

  // ---------- 地面の形: 川・池(護岸と水面)・公園(芝生・柵・植え込み・園路・木)・駐車場・地上の線路・校庭 ----------
  // 地図タイルの面(water / landcover / landuse)・線(waterway / 線路)・点(駐車場)から、区画ごとに1回作る。同じ形はまとめて描く。
  // 川や池の所は、航空写真の地面に穴をあける(水面は地面より低い)。穴の形は、自分のまわりの「地面の印」の絵に描き、シェーダーで読む。
  //   印の絵: 赤 = 水(地面を描かない) / 緑 = 車道(芝生や土を描かない)
  const Land = (() => {
    const FR = 420; // 建物の輪郭を描く範囲(真ん中から縦横に m)
    const MS = 1600, MP = 2048; // 印の絵: 1600m 四方を 2048 点(1点 約0.8m)
    const U = { uLandM: { value: null }, uLandC: { value: null } };
    // tex: いま使っている印。tex2: 裏の印(次の絵を cx に少しずつ描いて、帯に分けて送る)。送り終えたら入れかえる
    let cx = null, tex = null, tex2 = null, ctr = null, dirty = true, M = null, nightK = -1, bcv = null, bcx = null, job = null, jobC = null;
    function maskTex() {
      if (tex) return tex;
      const THREE = T();
      const mk = () => {
        const t = Rows.empty(MP, MP);
        t.flipY = false;
        t.generateMipmaps = false;
        t.minFilter = t.magFilter = THREE.LinearFilter;
        return t;
      };
      (tex = mk()), (tex2 = mk());
      U.uLandM.value = tex;
      U.uLandC.value = new THREE.Vector4(0, 0, MS, 0); // 中心x・中心z・幅・使うか
      return tex;
    }
    // 材質に「印の所は描かない」を足す。road: 車道の所も描かない(芝生・土など)
    function maskMat(m, road) {
      maskTex();
      const prev = m.onBeforeCompile, pk = m.customProgramCacheKey;
      m.onBeforeCompile = (sh, r) => {
        if (prev) prev.call(m, sh, r);
        Object.assign(sh.uniforms, U);
        sh.vertexShader = "varying vec2 vLandW;\n" + sh.vertexShader.replace("#include <project_vertex>", "#include <project_vertex>\nvLandW = (modelMatrix * vec4(transformed, 1.0)).xz;");
        sh.fragmentShader =
          `#define LAND_MASK ${MP}.0\n` + "varying vec2 vLandW;\nuniform sampler2D uLandM;\nuniform vec4 uLandC;\n" +
          sh.fragmentShader.replace(
            "#include <clipping_planes_fragment>",
            `if (uLandC.w > 0.5) {
              vec2 lq = (vLandW - uLandC.xy) / uLandC.z + 0.5;
              if (lq.x > 0.002 && lq.x < 0.998 && lq.y > 0.002 && lq.y < 0.998) {
                vec4 lm = texture2D(uLandM, lq);
                if (lm.r > 0.5${road ? " || lm.g > 0.5" : ""}) discard;
              }
            }
            #include <clipping_planes_fragment>`
          );
      };
      const key = road ? "|land2" : "|land";
      m.customProgramCacheKey = () => (pk ? pk.call(m) : "") + key;
      return m;
    }
    // 印の絵を描き直す(区画ができたとき・250m 動いたとき)。途中(yield の所)で区切って、何コマかに分けて描く
    function* redraw(px, pz) {
      maskTex();
      // willReadFrequently: 描いた点の値を、帯に分けて読むため
      const page = () => {
        const q = document.createElement("canvas");
        q.width = q.height = MP;
        return q.getContext("2d", { willReadFrequently: true });
      };
      if (!cx) cx = page();
      const c = cx, k = MP / MS;
      const dry = (x) => void x.getImageData(0, 0, 1, 1); // ここまでの分を、いま塗り終える(あとでまとめて塗られると、使った時間を測れない)
      let cnt = 0;
      c.setTransform(1, 0, 0, 1, 0, 0);
      c.globalCompositeOperation = "source-over";
      // 下地は不透明の黒にする(透明のままだと、ふちの濃淡が透明度のほうに入ってしまい、読み出した色ではふちが階段のようにギザギザになる)
      c.fillStyle = "#000";
      c.fillRect(0, 0, MP, MP);
      c.setTransform(k, 0, 0, k, MP / 2 - px * k, MP / 2 - pz * k);
      const L = [];
      for (const t of tiles.values()) if (t.group && t.group.userData.land) L.push(t.group.userData.land);
      const path = (pts) => {
        c.beginPath();
        c.moveTo(pts[0][0], pts[0][1]);
        for (let i = 1; i < pts.length; i++) c.lineTo(pts[i][0], pts[i][1]);
      };
      c.lineCap = c.lineJoin = "round";
      c.fillStyle = "#f00";
      dry(c);
      yield;
      for (const l of L) for (const pts of l.water) (path(pts), c.closePath(), c.fill());
      dry(c);
      yield;
      // 水の穴は、護岸の線より少し内側まで(穴のふちが、護岸の天端の下にかくれるように)
      c.strokeStyle = "#000";
      c.lineWidth = 0.7;
      for (const l of L) for (const pts of l.water) (path(pts), c.closePath(), c.stroke());
      // 橋の所は地面(橋の床)を残す
      for (const l of L) for (const [pts, w] of l.bridge) ((c.lineWidth = w), path(pts), c.stroke());
      dry(c);
      yield;
      // 車道。まず全部を緑 160 で引き、次に「ふちに側溝を描く所」だけを緑 255 で引き直す(側溝は、写真の地面の材質 groundDetail が描く)。
      // 側溝を描くのは、道の詳しい形(Roads)がふちまで届いていない所だけ。Roads の道(種類4)には、もう側溝が付いている
      const bare = []; // [点の列, 幅]
      const pick = (pts, w) => {
        let run = null;
        for (let i = 0; i + 1 < pts.length; i++) {
          const a = pts[i], e = pts[i + 1], D = Math.hypot(e[0] - a[0], e[1] - a[1]);
          if (D < 0.01) continue;
          const nx = ((e[1] - a[1]) / D) * (w / 2 + 0.5), nz = (-(e[0] - a[0]) / D) * (w / 2 + 0.5), n = Math.ceil(D / 12);
          for (let s = 0; s < n; s++) {
            const x = a[0] + ((e[0] - a[0]) * (s + 0.5)) / n, z = a[1] + ((e[1] - a[1]) * (s + 0.5)) / n;
            const q = [a[0] + ((e[0] - a[0]) * (s + 1)) / n, a[1] + ((e[1] - a[1]) * (s + 1)) / n];
            if (Math.abs(x - px) < FR && Math.abs(z - pz) < FR && Roads.kindAt(x, z) !== 4 && Roads.kindAt(x + nx, z + nz) < 0 && Roads.kindAt(x - nx, z - nz) < 0) {
              if (!run) bare.push([(run = [[a[0] + ((e[0] - a[0]) * s) / n, a[1] + ((e[1] - a[1]) * s) / n]]), w]);
              run.push(q);
            } else run = null;
          }
        }
      };
      c.strokeStyle = "#00a000";
      for (const l of L)
        for (const [pts, w] of l.road) {
          (c.lineWidth = w), path(pts), c.stroke(), pick(pts, w);
          if (++cnt % 24 === 0) dry(c), yield;
        }
      // 走る道
      if (route) {
        let run = [];
        const flush = () => {
          if (run.length > 1) (c.lineWidth = 9), path(run), c.stroke(), pick(run, 9);
          run = [];
        };
        for (const q of route.xy) {
          if (Math.abs(q[0] - px) > MS * 0.6 || Math.abs(q[1] - pz) > MS * 0.6) flush();
          else run.push(q);
        }
        flush();
      }
      dry(c);
      yield;
      c.strokeStyle = "#0f0";
      for (const [pts, w] of bare) {
        (c.lineWidth = w), path(pts), c.stroke();
        if (++cnt % 24 === 0) dry(c), yield;
      }
      // 建物の輪郭(青): 地面の航空写真のうち、屋根が写っている所。写真の地面の材質が、ここを舗装に置きかえる(groundDetail)
      //  ・走る道に重なって外した建物(cut): 建物は建てないのに、写真には屋根が写っていて、道ぞいの地面に屋根の絵がべったり見える。
      //    輪郭と、その外へ 2.5m まで(写真の屋根は、建物の高さのぶん横へずれて写るので)。
      //    敷地ごとに、アスファルト(駐車場のような所)かコンクリートにする
      //  ・建てた建物: 写真の屋根が、ずれとひさしの分だけ建物の外へはみ出して地面に見える。輪郭の外へ 1.2m(コンクリート)
      // 青はどれも 255(ふちは、青が半分の所。マスの大きさ 0.8m より細かく、まっすぐに出る)。
      // アスファルトの敷地には、赤を青の 60/255 だけ混ぜる(青との比で見るので、ふちで薄くなっても種類は変わらない)
      // 別の絵に描いてから、青だけを足す(赤=水・緑=道の印はそのまま)。近く(写真の屋根が気になる範囲)の建物だけ描く
      if (!bcv) (bcx = page()), (bcv = bcx.canvas);
      dry(c);
      yield;
      const b = bcx;
      b.setTransform(1, 0, 0, 1, 0, 0);
      b.clearRect(0, 0, MP, MP);
      b.setTransform(k, 0, 0, k, MP / 2 - px * k, MP / 2 - pz * k);
      b.lineJoin = "round";
      const far = (x, z) => Math.abs(x - px) > FR || Math.abs(z - pz) > FR;
      // 輪郭は1つずつ引く(1つの道筋にまとめて引くと、向きの逆な輪郭が重なった所に穴が空き、かえって遅い)
      const ring = (P, o, n) => {
        b.beginPath();
        b.moveTo(P[o], P[o + 1]);
        for (let i = 1; i < n; i++) b.lineTo(P[o + i * 2], P[o + i * 2 + 1]);
        b.closePath();
      };
      const ringXZ = (q) => {
        b.beginPath();
        b.moveTo(q[0][0], q[0][1]);
        for (let i = 1; i < q.length; i++) b.lineTo(q[i][0], q[i][1]);
        b.closePath();
      };
      const PL = [...Plateau._loaded().values()].filter((t) => t.state === "ok");
      // 建てた建物のまわりの帯は、走る道から NB m 以内の建物だけ描く(道から見える地面は、ほぼこの中。
      // 範囲の中の数千の建物を全部描くと、描き直しが重い)。範囲を 8m のマスに分け、道の線の近くのマスに印をつける
      const NB = 60, CS = 8, GN = Math.ceil((FR * 2) / CS) + 1, gx0 = px - FR, gz0 = pz - FR, rr = Math.ceil(NB / CS);
      const nearM = new Uint8Array(GN * GN);
      if (route && route.xy) {
        const xy = route.xy;
        for (let i = 0; i + 1 < xy.length; i++) {
          const a = xy[i], e = xy[i + 1];
          if (Math.max(a[0], e[0]) < gx0 - NB || Math.min(a[0], e[0]) > px + FR + NB || Math.max(a[1], e[1]) < gz0 - NB || Math.min(a[1], e[1]) > pz + FR + NB) continue;
          const n = Math.max(1, Math.ceil(Math.hypot(e[0] - a[0], e[1] - a[1]) / CS));
          for (let s = 0; s <= n; s++) {
            const X0 = Math.floor((a[0] + ((e[0] - a[0]) * s) / n - gx0) / CS), Z0 = Math.floor((a[1] + ((e[1] - a[1]) * s) / n - gz0) / CS);
            for (let dz = -rr; dz <= rr; dz++) {
              const Z = Z0 + dz;
              if (Z < 0 || Z >= GN) continue;
              const w = Math.floor(Math.sqrt(rr * rr - dz * dz));
              for (let X = Math.max(0, X0 - w), X1 = Math.min(GN - 1, X0 + w); X <= X1; X++) nearM[Z * GN + X] = 1;
            }
          }
        }
      }
      const nearRoute = (x, z) => {
        const X = Math.floor((x - gx0) / CS), Z = Math.floor((z - gz0) / CS);
        return X >= 0 && Z >= 0 && X < GN && Z < GN && nearM[Z * GN + X] === 1;
      };
      yield;
      // 建てた建物のまわり(先に描く。外した建物の敷地が重なったら、そちらを上に)
      b.strokeStyle = "rgb(0,0,255)";
      b.lineWidth = 2.4;
      // foot: [種類, 足もとy, 選びの値, 点の数 n, x0, z0, …]
      for (const t of PL) {
        const foot = t.foot;
        if (foot)
          for (let o = 0; o + 5 < foot.length; o += 4 + foot[o + 3] * 2) {
            if (nearRoute(foot[o + 4], foot[o + 5])) (ring(foot, o + 4, foot[o + 3]), b.stroke());
            if (++cnt % 40 === 0) dry(b), yield;
          }
      }
      // 地図の建物は、見えている塊(PLATEAU の無い所)だけ
      for (const t of tiles.values())
        for (const ch of (t.group && t.group.userData.chunks) || []) {
          if (!ch.mesh.visible || far(ch.cx, ch.cz)) continue;
          for (const q of ch.fp || []) {
            if (nearRoute(q[0][0], q[0][1])) (ringXZ(q), b.stroke());
            if (++cnt % 40 === 0) dry(b), yield;
          }
        }
      // 外した建物の敷地
      b.lineWidth = 5;
      dry(b);
      yield;
      const lot = (x, z) => (b.fillStyle = b.strokeStyle = hash(Math.round(x * 3) * 7 + Math.round(z * 3) * 131) < 0.6 ? "rgb(60,0,255)" : "rgb(0,0,255)");
      for (const t of PL) {
        const cut = t.cut;
        if (cut)
          for (let o = 0; o + 2 < cut.length; o += 1 + cut[o] * 2) {
            if (!far(cut[o + 1], cut[o + 2])) (lot(cut[o + 1], cut[o + 2]), ring(cut, o + 1, cut[o]), b.fill(), b.stroke());
            if (++cnt % 40 === 0) dry(b), yield;
          }
      }
      for (const t of tiles.values()) for (const q of (t.group && t.group.userData.bcut) || []) if (!far(q[0][0], q[0][1])) (lot(q[0][0], q[0][1]), ringXZ(q), b.fill(), b.stroke());
      dry(b);
      yield;
      // 青を足しながら、上から 64 行ずつ裏の印へ送る(1枚まとめて送ると、その瞬間に画面が止まる)
      c.setTransform(1, 0, 0, 1, 0, 0);
      c.globalCompositeOperation = "lighter";
      for (let y = 0; y < MP; y += 64) {
        c.drawImage(bcv, 0, y, MP, 64, 0, y, MP, 64);
        Rows.send(tex2, c.getImageData(0, y, MP, 64), y);
        yield;
      }
      // 送り終えた印と入れかえる
      const q = tex;
      (tex = tex2), (tex2 = q);
      U.uLandM.value = tex;
      U.uLandC.value.set(px, pz, MS, 1);
      ctr = [px, pz];
      drawnT = performance.now();
    }
    let drawnT = -1e9;
    function update(p) {
      if (!tex) return;
      // 区画ができた・消えたとき(dirty)は、続けて何度も描き直さないよう、1秒に1回まで(実物の建物の区画は次々に届くため)
      const t0 = performance.now();
      if (!dirty && soon.length && soon.some((r) => p.x > r[0] - 150 && p.x < r[2] + 150 && p.z > r[1] - 150 && p.z < r[3] + 150)) dirty = true;
      if (!job && ((dirty && t0 - drawnT > 1000) || !ctr || Math.hypot(p.x - ctr[0], p.z - ctr[1]) > 250)) (dirty = false), (soon.length = 0), (jobC = [p.x, p.z]), (job = redraw(p.x, p.z));
      if (job) {
        const ms = riding() ? share(2) : 40;
        while (job && performance.now() - t0 < ms) if (job.next().done) job = null;
        Perf.span("地面の印を描く", performance.now() - t0, true);
      }
      U.uLandC.value.w = G3.on() ? 0 : 1;
      // 水面とレールの映り込み: まわりを撮った絵がまだ無い間は、昼の空のかんたんな絵が映る。
      // 夕方・夜はそれが明るすぎて光って見えるので、時間帯に合わせて弱める(撮った絵なら、夜の街がそのまま映る)
      if (M) {
        const live = Refl.used(), k = timeMode === "night" ? (live ? 0.9 : 0.1) : timeMode === "dusk" ? (live ? 1 : 0.38) : 1;
        M.water.envMapIntensity = 0.7 * k;
        M.rail.envMapIntensity = k;
        // 夜・夕方の地面(芝生・土・舗装・砂利・踏切の板): 道路(光を受けない材質)と比べて暗くなりすぎ、真っ黒に見えるので、
        // 月明かりのような青みの光を少し足す(模様の絵に掛けるので、のっぺりしない)
        const nk = timeMode === "night" ? 1 : timeMode === "dusk" ? 0.3 : 0;
        if (nk !== nightK) {
          nightK = nk;
          for (const n of ["lawn", "dirt", "path", "asph", "line", "ballast", "grav", "deck"]) {
            const f = nk * (n === "line" ? 0.12 : n === "ballast" || n === "grav" ? 0.45 : 1); // 白線は絵が無いので弱く。砂利は明るい絵なので弱く
            M[n].emissive.setRGB(0.3 * f, 0.33 * f, 0.45 * f);
          }
          // 遮断かんの黄と黒の帯: 反射材のように、黄色の所が少し光って見える
          M.xarm.emissive.setRGB(0.55 * nk, 0.5 * nk, 0.42 * nk);
        }
      }
    }
    // 区画ができた・消えた: 次のコマで印を描き直す
    // r: 実物の建物の区画の四角。印に描くのは真ん中から FR m までの建物だけなので、そこにかからない区画なら描き直さない
    // later: 道の形の区画。側溝が見えるのは近くだけなので、150m まで近づいてから描き直す(その前に、250m ごとの描き直しが来れば、それで済む)
    const soon = [];
    const touch = (r, later) => {
      if (later && r) return void soon.push(r);
      const c = (job && jobC) || ctr; // 描いている途中なら、その絵の真ん中
      if (!r || !c || (r[0] < c[0] + FR + 40 && r[2] > c[0] - FR - 40 && r[1] < c[1] + FR + 40 && r[3] > c[1] - FR - 40)) dirty = true;
    };

    // ---- 材料の絵 ----
    function mats() {
      if (M) return M;
      const THREE = T();
      const cvs = (S, draw, rep = true) => {
        const c = document.createElement("canvas");
        c.width = c.height = S;
        draw(c.getContext("2d"), S);
        const t = new THREE.CanvasTexture(c);
        t.encoding = THREE.sRGBEncoding;
        if (rep) t.wrapS = t.wrapT = THREE.RepeatWrapping;
        t.anisotropy = 8;
        return t;
      };
      const rnd = (s) => () => (s = (s * 16807) % 2147483647) / 2147483647;
      // 芝生: 細かい葉(短い線)を何層にも。明るい葉・暗いすき間・枯れた葉を少し
      const grass = cvs(512, (c, S) => {
        const r = rnd(11);
        c.fillStyle = "#546238";
        c.fillRect(0, 0, S, S);
        for (let i = 0; i < 26000; i++) {
          const x = r() * S, y = r() * S, l = 3 + r() * 7, a = -1.57 + (r() - 0.5) * 1.3, dry = r() < 0.07;
          const v = 0.55 + r() * 0.75;
          c.strokeStyle = dry ? `rgba(${150 * v},${140 * v},${92 * v},0.8)` : `rgba(${74 * v},${102 * v},${50 * v},0.85)`;
          c.lineWidth = 0.8 + r() * 0.9;
          c.beginPath();
          c.moveTo(x, y);
          c.lineTo(x + Math.cos(a) * l, y + Math.sin(a) * l);
          c.stroke();
        }
        for (let i = 0; i < 1600; i++) ((c.fillStyle = `rgba(24,28,16,${0.25 + r() * 0.3})`), c.fillRect(r() * S, r() * S, 1.5, 1.5));
      });
      // 土のグラウンド: 細かい砂の粒と、小石・足あとのむら
      const dirt = cvs(512, (c, S) => {
        const r = rnd(23);
        c.fillStyle = "#a8957a";
        c.fillRect(0, 0, S, S);
        for (let i = 0; i < 40; i++) {
          const x = r() * S, y = r() * S, rr = 20 + r() * 60, g = c.createRadialGradient(x, y, 0, x, y, rr);
          g.addColorStop(0, r() < 0.5 ? "rgba(120,104,82,0.25)" : "rgba(200,186,160,0.22)");
          g.addColorStop(1, "rgba(0,0,0,0)");
          c.fillStyle = g;
          c.fillRect(x - rr, y - rr, rr * 2, rr * 2);
        }
        for (let i = 0; i < 50000; i++) {
          const v = 120 + r() * 110;
          c.fillStyle = `rgba(${v},${v * 0.9},${v * 0.74},0.5)`;
          c.fillRect(r() * S, r() * S, 1, 1);
        }
        for (let i = 0; i < 600; i++) {
          const v = 90 + r() * 120, s = 1.5 + r() * 2.5;
          c.fillStyle = `rgb(${v},${v * 0.95},${v * 0.88})`;
          c.fillRect(r() * S, r() * S, s, s * 0.8);
        }
      });
      // 園路: 踏みかためた土に、細かい砂利
      const path = cvs(256, (c, S) => {
        const r = rnd(5);
        c.fillStyle = "#9c8c72";
        c.fillRect(0, 0, S, S);
        for (let i = 0; i < 16000; i++) {
          const v = 100 + r() * 120;
          c.fillStyle = `rgba(${v},${v * 0.92},${v * 0.8},0.6)`;
          c.fillRect(r() * S, r() * S, 1 + r() * 1.5, 1 + r());
        }
      });
      // 護岸: コンクリートのブロック(目地)・たてのしみ・水あか
      const conc = cvs(256, (c, S) => {
        const r = rnd(41);
        c.fillStyle = "#a9a69d";
        c.fillRect(0, 0, S, S);
        for (let i = 0; i < 9000; i++) {
          const v = 120 + r() * 90;
          c.fillStyle = `rgba(${v},${v},${v * 0.96},0.35)`;
          c.fillRect(r() * S, r() * S, 1.5, 1.5);
        }
        // 間知ブロック(ななめに並べた四角)の目地
        c.strokeStyle = "rgba(70,68,62,0.55)";
        c.lineWidth = 2;
        for (let k = -S; k < S * 2; k += 32) {
          c.beginPath();
          c.moveTo(k, 0);
          c.lineTo(k + S, S);
          c.stroke();
          c.beginPath();
          c.moveTo(k, 0);
          c.lineTo(k - S, S);
          c.stroke();
        }
        for (let i = 0; i < 46; i++) {
          const x = r() * S, w = 2 + r() * 9, h = 40 + r() * 200;
          const g = c.createLinearGradient(0, 0, 0, h);
          g.addColorStop(0, "rgba(60,58,50,0.28)");
          g.addColorStop(1, "rgba(60,58,50,0)");
          c.fillStyle = g;
          c.fillRect(x, 0, w, h);
        }
      });
      // 線路の砂利(バラスト)
      const ballast = cvs(256, (c, S) => {
        const r = rnd(77);
        c.fillStyle = "#77736c";
        c.fillRect(0, 0, S, S);
        for (let i = 0; i < 5200; i++) {
          const v = 70 + r() * 120, x = r() * S, y = r() * S, s = 2 + r() * 4;
          c.fillStyle = `rgb(${v},${v * 0.97},${v * 0.92})`;
          c.beginPath();
          c.ellipse(x, y, s, s * (0.6 + r() * 0.4), r() * 3, 0, 6.3);
          c.fill();
        }
        // 錆びた茶色(レールの下の汚れ)
        c.fillStyle = "rgba(110,72,40,0.18)";
        c.fillRect(0, 0, S, S);
      });
      // 金網(ひし形)。網の所だけ描く
      const chain = cvs(128, (c, S) => {
        c.clearRect(0, 0, S, S);
        c.strokeStyle = "#cfd3cf";
        c.lineWidth = 3;
        for (let k = -S; k < S * 2; k += 16) {
          c.beginPath();
          c.moveTo(k, 0);
          c.lineTo(k + S, S);
          c.stroke();
          c.beginPath();
          c.moveTo(k, 0);
          c.lineTo(k - S, S);
          c.stroke();
        }
      });
      // 植え込み(すき間の少ない、こまかい葉)
      const hedge = cvs(256, (c, S) => {
        const r = rnd(9);
        c.fillStyle = "#24361c";
        c.fillRect(0, 0, S, S);
        for (let i = 0; i < 5000; i++) {
          const v = 0.5 + r() * 0.8, x = r() * S, y = r() * S;
          c.fillStyle = `rgb(${46 * v},${82 * v},${34 * v})`;
          c.beginPath();
          c.ellipse(x, y, 3 + r() * 3, 1.6 + r() * 1.5, r() * 3, 0, 6.3);
          c.fill();
        }
      });
      // アスファルト(駐車場)
      const asph = cvs(256, (c, S) => {
        const r = rnd(3);
        c.fillStyle = "#4e5155";
        c.fillRect(0, 0, S, S);
        for (let i = 0; i < 26000; i++) {
          const v = 50 + r() * 90;
          c.fillStyle = `rgba(${v},${v},${v + 4},0.55)`;
          c.fillRect(r() * S, r() * S, 1, 1);
        }
        for (let i = 0; i < 14; i++) {
          const x = r() * S, y = r() * S, rr = 15 + r() * 45, g = c.createRadialGradient(x, y, 0, x, y, rr);
          g.addColorStop(0, "rgba(30,30,32,0.25)");
          g.addColorStop(1, "rgba(0,0,0,0)");
          c.fillStyle = g;
          c.fillRect(x - rr, y - rr, rr * 2, rr * 2);
        }
      });
      // 踏切の敷板: 濃い灰色のゴムに、すべり止めの粒と継ぎ目。レールの頭(鋼)と、内側のみぞ(黒)
      const xdeck = cvs(512, (c, S) => {
        const r = rnd(61), U = (o) => ((o + 1.35) / 2.7) * S;
        c.fillStyle = "#3b3c3f";
        c.fillRect(0, 0, S, S);
        for (let i = 0; i < 30000; i++) {
          const v = 40 + r() * 40;
          c.fillStyle = `rgba(${v},${v},${v + 3},0.5)`;
          c.fillRect(r() * S, r() * S, 1.5, 1.5);
        }
        // すべり止め(小さな四角の粒を並べる)
        c.fillStyle = "rgba(90,91,95,0.55)";
        for (let y = 6; y < S; y += 18) for (let x = (y / 18) % 2 ? 4 : 13; x < S; x += 18) c.fillRect(x, y, 7, 5);
        // 車輪の通る所は、すれて少し明るい
        for (const o of [-1.0, -0.15, 0.15, 1.0]) {
          const g = c.createLinearGradient(U(o - 0.25), 0, U(o + 0.25), 0);
          g.addColorStop(0, "rgba(120,118,112,0)");
          g.addColorStop(0.5, "rgba(120,118,112,0.18)");
          g.addColorStop(1, "rgba(120,118,112,0)");
          c.fillStyle = g;
          c.fillRect(U(o - 0.25), 0, U(o + 0.25) - U(o - 0.25), S);
        }
        // 板の継ぎ目(長さ 1m ごと・中央)と、外のふちの鋼の押さえ
        c.fillStyle = "#1e1f21";
        c.fillRect(0, 0, S, 3);
        c.fillRect(U(0) - 1.5, 0, 3, S);
        c.fillStyle = "#6d6c68";
        c.fillRect(0, 0, U(-1.3), S);
        c.fillRect(U(1.3), 0, S - U(1.3), S);
        for (const sd of [-1, 1]) {
          const g = sd * 0.5335;
          // みぞ(車輪のつばが通る所): レールの内側
          c.fillStyle = "#0d0d0e";
          c.fillRect(U(sd > 0 ? g - 0.1025 : g + 0.0325), 0, U(0.07) - U(0), S);
          // レールの頭(車輪で磨かれて、まん中が明るい)
          const x0 = U(g - 0.0325), x1 = U(g + 0.0325), gg = c.createLinearGradient(x0, 0, x1, 0);
          gg.addColorStop(0, "#55524d");
          gg.addColorStop(0.3, "#b9b5ad");
          gg.addColorStop(0.7, "#c4c0b8");
          gg.addColorStop(1, "#55524d");
          c.fillStyle = gg;
          c.fillRect(x0, 0, x1 - x0, S);
          // 外側のすき間
          c.fillStyle = "#18181a";
          c.fillRect(sd > 0 ? x1 : x0 - 3, 0, 3, S);
        }
      });
      // 警報機の柱: 上は明るい灰色、下 1.6m は黄と黒の斜めのしま(u は柱のまわり、v は高さ。上が v=1)
      const xpole = cvs(64, (c, S) => {
        c.fillStyle = "#c9c9c4";
        c.fillRect(0, 0, S, S * 0.52);
        c.fillStyle = "#e7b416";
        c.fillRect(0, S * 0.52, S, S * 0.48);
        c.fillStyle = "#141414";
        c.save();
        c.beginPath();
        c.rect(0, S * 0.52, S, S * 0.48);
        c.clip();
        for (let k = -2; k < 6; k++) {
          c.beginPath();
          c.moveTo(0, S * 0.52 + k * 8);
          c.lineTo(S, S * 0.52 + k * 8 - 10);
          c.lineTo(S, S * 0.52 + k * 8 - 6);
          c.lineTo(0, S * 0.52 + k * 8 + 4);
          c.fill();
        }
        c.restore();
      });
      // ×の板: 黄色の地に、黒の斜めのしま
      const xboard = cvs(128, (c, S) => {
        c.fillStyle = "#e9b512";
        c.fillRect(0, 0, S, S);
        c.fillStyle = "#121212";
        for (let k = -1; k < 9; k++) {
          c.beginPath();
          c.moveTo(k * 16, 0);
          c.lineTo(k * 16 + 8, 0);
          c.lineTo(k * 16 + 8 + S * 0.25, S);
          c.lineTo(k * 16 + S * 0.25, S);
          c.fill();
        }
      });
      // 遮断かん: 黄と黒の帯(長さ 4.4m に 11 本)
      const xarm = cvs(64, (c, S) => {
        for (let k = 0; k < 11; k++) {
          c.fillStyle = k % 2 ? "#141414" : "#ecb817";
          c.fillRect(0, (k * S) / 11, S, S / 11 + 1);
        }
      });
      const L = (o) => new THREE.MeshLambertMaterial(o);
      // 遮断かん: 夜は黄色の帯が車や街灯の光を返して光って見える(反射材)。emissive は時間帯で update() が決める。
      // かんの上の小さな赤い灯(aLamp = 1 の所): かんが下りている間だけ点滅する。下りているかは、置き場所の向き(かんの上向きが横に倒れたか)で見る
      const armMat = (m) => {
        m.emissiveMap = m.map;
        m.onBeforeCompile = (sh) => {
          sh.uniforms.uClip = clipU.uClip;
          sh.uniforms.uT = popU.uPopT;
          sh.vertexShader =
            "attribute float aLamp;\nvarying float vLamp;\nvarying float vLampOn;\nuniform float uT;\n" +
            sh.vertexShader.replace(
              "#include <begin_vertex>",
              `#include <begin_vertex>
              vLamp = aLamp;
              float armLow = 0.0;
              #ifdef USE_INSTANCING
                armLow = 1.0 - (instanceMatrix * vec4(0.0, 1.0, 0.0, 0.0)).y;
              #endif
              vLampOn = smoothstep(0.82, 0.92, armLow) * step(0.45, fract(uT * 0.8333));`
            );
          sh.fragmentShader =
            "uniform float uClip;\nvarying float vLamp;\nvarying float vLampOn;\n" +
            sh.fragmentShader
              .replace("#include <clipping_planes_fragment>", "if (length(vViewPosition) > uClip) discard;\n#include <clipping_planes_fragment>")
              .replace(
                "#include <emissivemap_fragment>",
                `#include <emissivemap_fragment>
                if (vLamp > 0.5) {
                  diffuseColor.rgb = vec3(0.3, 0.03, 0.02);
                  totalEmissiveRadiance = vec3(0.05, 0.004, 0.002) + vec3(3.2, 0.12, 0.05) * vLampOn;
                }`
              );
        };
        m.customProgramCacheKey = () => "xarm";
        return m;
      };
      // 水面: 少し濁った緑灰色。空とまわりが映る(つるつる)。ゆっくり動くさざ波で、面の向きを揺らす
      const water = new THREE.MeshStandardMaterial({ color: 0x121a12, roughness: 0.08, metalness: 0.05, envMapIntensity: 0.7 });
      water.onBeforeCompile = (sh) => {
        sh.uniforms.uT = popU.uPopT;
        sh.vertexShader = "varying vec2 vWatW;\n" + sh.vertexShader.replace("#include <project_vertex>", "#include <project_vertex>\nvWatW = (modelMatrix * vec4(transformed, 1.0)).xz;");
        sh.fragmentShader = "varying vec2 vWatW;\nuniform float uT;\n" + sh.fragmentShader.replace(
          "#include <normal_fragment_maps>",
          `#include <normal_fragment_maps>
          {
            vec2 wp = vWatW; float t = uT;
            vec2 gr = vec2(0.0);
            // 向きと長さの違う波をいくつか重ねる(流れの向きに少し寄せる)
            vec2 d1 = vec2(0.94, 0.34), d2 = vec2(-0.42, 0.91), d3 = vec2(0.72, -0.69), d4 = vec2(-0.85, -0.52), d5 = vec2(0.2, 0.98);
            gr += d1 * 1.6 * 0.020 * cos(dot(wp, d1) * 1.6 + t * 1.1);
            gr += d2 * 2.3 * 0.012 * cos(dot(wp, d2) * 2.3 + t * 1.5);
            gr += d3 * 3.7 * 0.007 * cos(dot(wp, d3) * 3.7 - t * 1.9);
            gr += d4 * 5.9 * 0.004 * cos(dot(wp, d4) * 5.9 + t * 2.6);
            gr += d5 * 9.1 * 0.0025 * cos(dot(wp, d5) * 9.1 - t * 3.1 + sin(wp.x * 0.7) * 2.0);
            vec3 nw = normalize(vec3(-gr.x, 1.0, -gr.y));
            normal = normalize((viewMatrix * vec4(nw, 0.0)).xyz);
          }`
        );
      };
      water.customProgramCacheKey = () => "landwater";
      const rep = (t, n) => ((t.repeat.set(n, n), t));
      // (この画面の光は強い。ほかの物に合わせて、色は暗めにしておく)
      M = {
        lawn: maskMat(L({ map: grass, vertexColors: true, color: 0x686864 }), true),
        dirt: maskMat(L({ map: dirt, vertexColors: true, color: 0x585858 }), true),
        path: maskMat(L({ map: path, vertexColors: true, color: 0x5a5a5a }), false),
        asph: maskMat(L({ map: asph, vertexColors: true, color: 0x7a7a7a }), false),
        line: L({ color: 0x52524f }),
        water,
        conc: L({ map: conc, vertexColors: true, color: 0x5c5c5a, side: THREE.DoubleSide }),
        stone: L({ color: 0x3e3c38 }),
        fence: L({ color: 0x262c28, side: THREE.DoubleSide }),
        brown: L({ color: 0x2a231c, side: THREE.DoubleSide }),
        white: L({ color: 0x52524f, side: THREE.DoubleSide }),
        chain: L({ map: chain, alphaTest: 0.5, side: THREE.DoubleSide, color: 0x3c3e3c }),
        hedge: L({ map: rep(hedge, 1), color: 0x787878 }),
        ballast: L({ map: ballast, vertexColors: true, color: 0x5d5d5d }),
        grav: L({ map: ballast, vertexColors: true, color: 0x58574f }), // 線路わきの砂利(バラストより少し暗い)
        sleeper: L({ color: 0x383836 }),
        rail: new THREE.MeshStandardMaterial({ color: 0x8b847c, metalness: 0.75, roughness: 0.4 }),
        mast: L({ color: 0x3a3b3a, side: THREE.DoubleSide }),
        wire: L({ color: 0x101010, side: THREE.DoubleSide }),
        stop: L({ color: 0x404040 }),
        sign: L({
          color: 0x6a6a6a,
          map: cvs(
            128,
            (c, S) => {
              c.fillStyle = "#1d4fa8";
              c.fillRect(0, 0, S, S);
              c.fillStyle = "#fff";
              c.font = "900 104px sans-serif";
              c.textAlign = "center";
              c.textBaseline = "middle";
              c.fillText("P", S / 2, S / 2 + 6);
            },
            false
          ),
        }),
        // 踏切の敷板(ゴム)。幅 2.7m を u、長さ 1m を v に。レールの頭とみぞも絵に描く(路面と同じ高さにして、段を作らない)
        deck: L({ map: xdeck, color: 0x6e6e6e, polygonOffset: true, polygonOffsetFactor: -4, polygonOffsetUnits: -40 }),
        // 警報機の柱(下が黄と黒のしま)・×の板・遮断かん・黒い箱・赤い灯
        xpole: L({ map: xpole, color: 0x707070 }),
        xboard: L({ map: xboard, color: 0x6a6a6a, side: THREE.DoubleSide }),
        xarm: armMat(L({ map: xarm, color: 0x707070 })),
        xdark: L({ color: 0x0f0f10, side: THREE.DoubleSide }),
        xlens: new THREE.MeshBasicMaterial({ color: 0xffffff, toneMapped: false }), // 色は置き場所ごと(消えている = 暗い赤、点いている = 明るい赤。昼でも光って見える)
      };
      // 夜の明るさを足すための光(色は update() が時間帯で決める)は、模様の絵に掛ける
      for (const k of ["lawn", "dirt", "path", "asph", "ballast", "grav", "deck"]) M[k].emissiveMap = M[k].map;
      // 細い物・小さい物(柵・レール・架線・柱・標識・踏切の警報機)には、写真の街の写真を貼らない
      for (const k of ["fence", "brown", "white", "chain", "rail", "mast", "wire", "stop", "sign", "xpole", "xboard", "xarm", "xdark", "xlens"]) M[k].userData.noPv = true;
      for (const k in M) clipMat(M[k]);
      return M;
    }

    // ---- 形を作る道具 ----
    // b: { p: 位置, u: uv, c: 色 }。A〜D は表から見て左回り
    const mk = () => ({ p: [], u: [], c: [] });
    function quad(b, A, B, C, D, uA, uB, uC, uD, cA = 1, cB = cA, cC = cB, cD = cA) {
      for (const [q, u, c] of [[A, uA, cA], [B, uB, cB], [C, uC, cC], [A, uA, cA], [C, uC, cC], [D, uD, cD]]) {
        b.p.push(q[0], q[1], q[2]);
        b.u.push(u[0], u[1]);
        if (Array.isArray(c)) b.c.push(c[0], c[1], c[2]);
        else b.c.push(c, c, c);
      }
    }
    // a → e の細長い箱(横 w・たて h)。下面とはしは省く
    function bar(b, a, e, w, h, col = 1) {
      const dx = e[0] - a[0], dz = e[2] - a[2], L = Math.hypot(dx, dz) || 1, sx = (-dz / L) * w * 0.5, sz = (dx / L) * w * 0.5;
      const P = (q, s, y) => [q[0] + sx * s, q[1] + y, q[2] + sz * s];
      const z2 = [0, 0];
      quad(b, P(a, 1, 0), P(e, 1, 0), P(e, 1, h), P(a, 1, h), z2, [L, 0], [L, h], [0, h], col);
      quad(b, P(e, -1, 0), P(a, -1, 0), P(a, -1, h), P(e, -1, h), z2, [L, 0], [L, h], [0, h], col);
      quad(b, P(a, 1, h), P(e, 1, h), P(e, -1, h), P(a, -1, h), z2, [L, 0], [L, w], [0, w], col);
    }
    function toMesh(b, mat, shadow = true, recv = true) {
      if (!b.p.length) return null;
      const THREE = T(), geo = new THREE.BufferGeometry();
      geo.setAttribute("position", new THREE.Float32BufferAttribute(b.p, 3));
      geo.setAttribute("uv", new THREE.Float32BufferAttribute(b.u, 2));
      geo.setAttribute("color", new THREE.Float32BufferAttribute(b.c, 3));
      geo.computeVertexNormals();
      const m = new THREE.Mesh(geo, mat);
      m.castShadow = shadow;
      m.receiveShadow = recv;
      return m;
    }
    // 同じ形をまとめて置く。list: [x, y, z, 向き, 横の倍率, たての倍率, 色]
    function inst(g, geo, mat, list, shadow = true) {
      if (!list.length) return null;
      const THREE = T(), im = new THREE.InstancedMesh(geo, mat, list.length), mt = new THREE.Matrix4(), ro = new THREE.Matrix4(), sc = new THREE.Matrix4(), c = new THREE.Color();
      list.forEach((q, i) => {
        im.setMatrixAt(i, mt.makeTranslation(q[0], q[1], q[2]).multiply(ro.makeRotationY(q[3] || 0)).multiply(sc.makeScale(q[4] || 1, q[5] || 1, q[6] || 1)));
        if (q[7] != null) im.setColorAt(i, c.set(q[7]));
      });
      im.castShadow = shadow;
      im.receiveShadow = true;
      g.add(im);
      return im;
    }
    const vnoise = (x, z, s, sd = 0) => {
      const X = Math.floor(x / s), Z = Math.floor(z / s), fx = x / s - X, fz = z / s - Z;
      const h = (i, j) => hash(((X + i) * 73856093) ^ ((Z + j) * 19349663) ^ (sd * 83492791));
      const sx = fx * fx * (3 - 2 * fx), sz = fz * fz * (3 - 2 * fz);
      return (h(0, 0) * (1 - sx) + h(1, 0) * sx) * (1 - sz) + (h(0, 1) * (1 - sx) + h(1, 1) * sx) * sz;
    };
    function inPoly(P, x, z) {
      if (x < P.box[0] || x > P.box[2] || z < P.box[1] || z > P.box[3]) return false;
      let c = false;
      const r = P.pts;
      for (let i = 0, j = r.length - 1; i < r.length; j = i++) {
        const a = r[i], b = r[j];
        if (a[1] > z !== b[1] > z && x < ((b[0] - a[0]) * (z - a[1])) / (b[1] - a[1]) + a[0]) c = !c;
      }
      return c;
    }
    const segD = (x, z, ax, az, bx, bz) => {
      const vx = bx - ax, vz = bz - az, L = vx * vx + vz * vz;
      const t = L ? Math.max(0, Math.min(1, ((x - ax) * vx + (z - az) * vz) / L)) : 0;
      const dx = x - ax - vx * t, dz = z - az - vz * t;
      return Math.sqrt(dx * dx + dz * dz);
    };
    // 線分の検索(16m のマス目)。dist: いちばん近い線分のふちまでの距離(中なら負)
    function segIndex() {
      const g = new Map(), C = 16;
      const add = (a, b, hw, tag) => {
        const s = [a[0], a[1], b[0], b[1], hw, tag], m = hw + 5;
        for (let x = Math.floor((Math.min(a[0], b[0]) - m) / C); x <= Math.floor((Math.max(a[0], b[0]) + m) / C); x++)
          for (let z = Math.floor((Math.min(a[1], b[1]) - m) / C); z <= Math.floor((Math.max(a[1], b[1]) + m) / C); z++) {
            const k = gk(x, z);
            let l = g.get(k);
            if (!l) g.set(k, (l = []));
            l.push(s);
          }
      };
      const dist = (x, z, test, skip) => {
        const l = g.get(gk(Math.floor(x / C), Math.floor(z / C)));
        let best = 1e9;
        if (l)
          for (const s of l) {
            if ((test && !test(s[5])) || s[5] === skip) continue;
            const d = segD(x, z, s[0], s[1], s[2], s[3]) - s[4];
            if (d < best) best = d;
          }
        return best;
      };
      return { add, dist };
    }
    // 多角形の検索(25m のマス目)
    function polyIndex() {
      const g = new Map(), C = 25;
      const add = (P) => {
        for (let x = Math.floor(P.box[0] / C); x <= Math.floor(P.box[2] / C); x++)
          for (let z = Math.floor(P.box[1] / C); z <= Math.floor(P.box[3] / C); z++) {
            const k = gk(x, z);
            let l = g.get(k);
            if (!l) g.set(k, (l = []));
            l.push(P);
          }
      };
      const hit = (x, z, test) => {
        const l = g.get(gk(Math.floor(x / C), Math.floor(z / C)));
        if (l) for (let i = 0; i < l.length; i++) if ((!test || test(l[i])) && inPoly(l[i], x, z)) return l[i];
        return null;
      };
      const inBox = (x0, z0, x1, z1) => {
        const out = new Set();
        for (let x = Math.floor(x0 / C); x <= Math.floor(x1 / C); x++) for (let z = Math.floor(z0 / C); z <= Math.floor(z1 / C); z++) for (const P of g.get(gk(x, z)) || []) out.add(P);
        return out;
      };
      return { add, hit, inBox };
    }
    const mkPoly = (pts, extra) => {
      let x0 = 1e9, z0 = 1e9, x1 = -1e9, z1 = -1e9, a = 0;
      for (let i = 0; i < pts.length; i++) {
        const p = pts[i], q = pts[(i + 1) % pts.length];
        (x0 = Math.min(x0, p[0])), (x1 = Math.max(x1, p[0])), (z0 = Math.min(z0, p[1])), (z1 = Math.max(z1, p[1]));
        a += p[0] * q[1] - q[0] * p[1];
      }
      if (a < 0) pts.reverse(); // 左回りにそろえる(外向き = 進む向きの右)
      return Object.assign({ pts, box: [x0, z0, x1, z1], area: Math.abs(a) / 2 }, extra);
    };
    // ルートの線から r m 以内か(近くのマスだけ調べる)
    function routeNear(x, z, r) {
      const l = segsNear(x, z), xy = route.xy;
      for (let i = 0; i < l.length; i++) {
        const a = xy[l[i]], b = xy[l[i] + 1];
        if (segD(x, z, a[0], a[1], b[0], b[1]) < r) return true;
      }
      return false;
    }
    // 多角形を c m のマス目で切って、三角形を出す(地面の起伏にそわせるため)。ok(x, z): そのマスを使うか
    async function fillPoly(P, c, ok, emit, rest) {
      const edge = new Set(), r = P.pts;
      for (let i = 0; i < r.length; i++) {
        const a = r[i], b = r[(i + 1) % r.length], n = Math.ceil(Math.hypot(b[0] - a[0], b[1] - a[1]) / (c / 3));
        for (let k = 0; k <= n; k++) edge.add(gk(Math.floor((a[0] + ((b[0] - a[0]) * k) / n) / c), Math.floor((a[1] + ((b[1] - a[1]) * k) / n) / c)));
      }
      const THREE = T();
      let cnt = 0;
      for (let ix = Math.floor(P.box[0] / c); ix <= Math.floor(P.box[2] / c); ix++) {
        for (let iz = Math.floor(P.box[1] / c); iz <= Math.floor(P.box[3] / c); iz++) {
          const x0 = ix * c, z0 = iz * c, x1 = x0 + c, z1 = z0 + c;
          if ((++cnt & 31) === 0 && rest.due()) await rest();
          if (!ok(x0 + c / 2, z0 + c / 2)) continue;
          if (!edge.has(gk(ix, iz))) {
            if (inPoly(P, x0 + c / 2, z0 + c / 2)) emit([[x0, z0], [x0, z1], [x1, z1]]), emit([[x0, z0], [x1, z1], [x1, z0]]);
            continue;
          }
          // マスの四角で多角形を切る(Sutherland–Hodgman)
          let poly = r;
          for (const [ax, v, keepLess] of [[0, x0, false], [0, x1, true], [1, z0, false], [1, z1, true]]) {
            const out = [];
            const inside = (q) => (keepLess ? q[ax] <= v : q[ax] >= v);
            for (let i = 0; i < poly.length; i++) {
              const p = poly[i], q = poly[(i + 1) % poly.length], pi = inside(p), qi = inside(q);
              if (pi) out.push(p);
              if (pi !== qi) {
                const t = (v - p[ax]) / (q[ax] - p[ax]);
                out.push([p[0] + (q[0] - p[0]) * t, p[1] + (q[1] - p[1]) * t]);
              }
            }
            poly = out;
            if (poly.length < 3) break;
          }
          if (poly.length < 3) continue;
          let tri;
          try {
            tri = THREE.ShapeUtils.triangulateShape(poly.map((q) => new THREE.Vector2(q[0], q[1])), []);
          } catch (e) {
            continue;
          }
          for (const t of tri) emit([poly[t[0]], poly[t[1]], poly[t[2]]]);
        }
      }
    }
    // 三角形(x, z の3点)を、上向きの面として足す
    const flat = (b, tri, yOf, su, colOf) => {
      const [a, e, f] = tri;
      // 上から見て左回りにする(表が上)
      const cr = (e[0] - a[0]) * (f[1] - a[1]) - (e[1] - a[1]) * (f[0] - a[0]);
      const list = cr < 0 ? [a, e, f] : [a, f, e];
      for (const q of list) {
        b.p.push(q[0], yOf(q[0], q[1]), q[1]);
        b.u.push(q[0] / su, q[1] / su);
        const c = typeof colOf === "function" ? colOf(q[0], q[1]) : colOf == null ? 1 : colOf;
        if (Array.isArray(c)) b.c.push(c[0], c[1], c[2]);
        else b.c.push(c, c, c);
      }
    };
    // 線を step m ごとの点に
    function resample(pts, step) {
      const out = [pts[0]];
      for (let i = 1; i < pts.length; i++) {
        const a = pts[i - 1], b = pts[i], n = Math.max(1, Math.ceil(Math.hypot(b[0] - a[0], b[1] - a[1]) / step));
        for (let k = 1; k <= n; k++) out.push([a[0] + ((b[0] - a[0]) * k) / n, a[1] + ((b[1] - a[1]) * k) / n]);
      }
      return out;
    }
    const tanAt = (s, i) => {
      const a = s[Math.max(0, i - 1)], b = s[Math.min(s.length - 1, i + 1)], L = Math.hypot(b[0] - a[0], b[1] - a[1]) || 1;
      return [(b[0] - a[0]) / L, (b[1] - a[1]) / L];
    };

    // ---- 区画ごとに作る ----
    const LAWN = /^lc:grass\/(park|grass|recreation_ground|village_green|garden|meadow|grassland)$/, WOOD = /^lc:wood\//, SCRUB = /^lc:grass\/(scrub|shrubbery|flowerbed|heath)$/, DIRT = /^(lu:(pitch|track|playground)\/|lc:sand\/)/;
    const WW = { river: 9, canal: 7, stream: 3.4, drain: 2.4, ditch: 1.8 };
    async function build(data, ix, iy, group, xp, rest) {
      const THREE = T(), m = mats();
      const h0 = Terrain.h0;
      const land = { water: [], bridge: [], road: [] };
      group.userData.land = land;
      // 区画の四角(となりの区画と同じ物を二重に作らないため、物はこの中だけに置く)
      const ta = project(tileLat(iy), tileLon(ix)), tb = project(tileLat(iy + 1), tileLon(ix + 1));
      const X0 = Math.min(ta[0], tb[0]), X1 = Math.max(ta[0], tb[0]), Z0 = Math.min(ta[1], tb[1]), Z1 = Math.max(ta[1], tb[1]);
      const inTile = (x, z) => x > X0 && x <= X1 && z > Z0 && z <= Z1;
      const near = (x, z) => isNear([x, z]);
      const proj = (ll) => {
        const pts = [];
        for (let i = 0; i < ll.length; i += 2) pts.push(project(ll[i], ll[i + 1]));
        return pts;
      };
      const ring = (ll) => {
        const pts = proj(ll);
        if (pts.length > 3 && pts[0][0] === pts[pts.length - 1][0] && pts[0][1] === pts[pts.length - 1][1]) pts.pop();
        return pts.length >= 3 ? pts : null;
      };
      // 道(地図タイルの線): 車道・歩道・橋
      const roads = segIndex(), paths = [];
      for (let ri = 0; ri < data.r.length; ri++) {
        const [, kind, ll, tunnel, lv] = data.r[ri];
        if (tunnel || kind === "rail" || (xp && xp.elev.has(ri))) continue;
        if (rest.due()) await rest();
        const pts = proj(ll);
        if (!pts.some(isNear)) continue;
        const w = ROAD_W[kind] || 4, foot = w <= 3 || kind === "pedestrian";
        for (let i = 0; i + 1 < pts.length; i++) roads.add(pts[i], pts[i + 1], w / 2, foot ? 2 : 1);
        if (lv > 0) land.bridge.push([pts, w + 1.2]);
        else if (!foot) land.road.push([pts, w]);
        if (foot) paths.push([kind, pts, w]);
      }
      const car = (t) => t === 1;
      // 建物(地図タイル)
      const blds = polyIndex();
      for (const [, , ll] of data.b) {
        if (rest.due()) await rest();
        const pts = ring(ll);
        if (pts && near(pts[0][0], pts[0][1])) blds.add(mkPoly(pts));
      }
      const inBld = (x, z, r = 0) => !!blds.hit(x, z) || (r > 0 && (!!blds.hit(x + r, z) || !!blds.hit(x - r, z) || !!blds.hit(x, z + r) || !!blds.hit(x, z - r)));
      const zoneAt = (x, z) => (Xing.any() ? Xing.zone(x, z) : 0);
      // 置いてよい所(道・建物・掘り下げた所・ルートの上ではない)
      // (道ばたの物と同じ「車道の上か」の判定 Curb.onCar も使う: となりの区画の道・ルートの本当の幅も見る)
      const free = (x, z, rr = 1, rt = 7) => !routeNear(x, z, rt) && roads.dist(x, z) > rr && !inBld(x, z, rr * 0.7) && !zoneAt(x, z) && !(Roads.kindAt(x, z) >= 0) && !Curb.onCar(x, z, rr * 0.5);
      await rest();

      // ===== 川・池 =====
      const waters = polyIndex(), wlist = [];
      for (const [kind, ll, cls] of data.a || []) {
        if (kind !== "water" || !cls || /swimming_pool/.test(cls)) continue;
        const pts = ring(ll);
        if (!pts || !pts.some((q) => near(q[0], q[1]))) continue;
        const P = mkPoly(pts, { cls, river: /^w:(river|canal|stream|drain|ditch)/.test(cls) });
        if (P.area < 4) continue;
        waters.add(P);
        wlist.push(P);
      }
      // 面のない細い川・水路は、線に幅をつけて面にする
      for (const [cls, ll, br] of data.w || []) {
        if (br) continue;
        const pts = resample(proj(ll), 2), w = WW[cls] || 3;
        if (!pts.some((q) => near(q[0], q[1]))) continue;
        let run = [];
        const flush = () => {
          if (run.length >= 3) {
            const L = [], R = [];
            for (let i = 0; i < run.length; i++) {
              const t = tanAt(run, i);
              L.push([run[i][0] - t[1] * w * 0.5, run[i][1] + t[0] * w * 0.5]);
              R.push([run[i][0] + t[1] * w * 0.5, run[i][1] - t[0] * w * 0.5]);
            }
            const P = mkPoly(L.concat(R.reverse()), { cls: "w:" + cls, river: true, line: true });
            waters.add(P);
            wlist.push(P);
          }
          run = [];
        };
        for (const q of pts) {
          if (waters.hit(q[0], q[1], (P) => !P.line)) flush();
          else run.push(q);
        }
        flush();
      }
      const bidx = segIndex();
      if (wlist.length) {
        for (let ri = 0; ri < data.r.length; ri++) {
          const [, kind, ll, tunnel, lv] = data.r[ri];
          if (tunnel || (xp && xp.elev.has(ri))) continue;
          if (rest.due()) await rest();
          const pts = proj(ll);
          if (!pts.some(isNear)) continue;
          const w = kind === "rail" ? 4 : ROAD_W[kind] || 4, s = resample(pts, 1.5);
          let wet = lv > 0;
          for (let i = 0; i < s.length && !wet; i++) if (waters.hit(s[i][0], s[i][1])) wet = true;
          if (!wet) continue;
          for (let i = 0; i + 1 < s.length; i++) bidx.add(s[i], s[i + 1], w / 2 + 2.5, 0); // 歩道の分も
          if (!(lv > 0)) land.bridge.push([pts, w + 1.2]);
        }
        const surf = mk(), wall = mk(), cope = mk(), rail = mk(), posts = [];
        for (const P of wlist) {
          land.water.push(P.pts);
          const D = !P.river ? 0.45 : /stream|drain|ditch/.test(P.cls) ? 1.6 : 2.6;
          // 岸の高さ: ふちにそって 2m ごと。外へ少し出た所の地面も見る(標高のデータでは、ふちが川底に入っていることがある)
          const bank = [], bg = new Map();
          const r = P.pts;
          for (let i = 0; i < r.length; i++) {
            const a = r[i], b = r[(i + 1) % r.length], L = Math.hypot(b[0] - a[0], b[1] - a[1]);
            if (rest.due()) await rest();
            if (L < 0.01) continue;
            const n = Math.max(1, Math.ceil(L / 2)), ox = (b[1] - a[1]) / L, oz = -(b[0] - a[0]) / L;
            for (let k = 0; k < n; k++) {
              const x = a[0] + ((b[0] - a[0]) * k) / n, z = a[1] + ((b[1] - a[1]) * k) / n;
              const s = { x, z, ox, oz, g: h0(x, z), hb: Math.max(h0(x, z), h0(x + ox * 3, z + oz * 3)) };
              bank.push(s);
            }
          }
          if (bank.length < 3) continue;
          await rest();
          for (const s of bank) {
            const k = Math.floor(s.x / 12) + ":" + Math.floor(s.z / 12);
            let l = bg.get(k);
            if (!l) bg.set(k, (l = []));
            l.push(s);
          }
          let lo = 1e9;
          for (const s of bank) lo = Math.min(lo, s.hb);
          // 水面の高さ: 近くの岸の高さ(距離で重みをつけた平均)から D 下
          const level = (x, z) => {
            let sw = 0, sv = 0;
            const cx = Math.floor(x / 12), cz = Math.floor(z / 12);
            for (let R = 1; R <= 4 && sw === 0; R += 3)
              for (let i = cx - R; i <= cx + R; i++)
                for (let j = cz - R; j <= cz + R; j++)
                  for (const s of bg.get(i + ":" + j) || []) {
                    const w = 1 / ((s.x - x) ** 2 + (s.z - z) ** 2 + 4);
                    (sw += w), (sv += w * s.hb);
                  }
            return (sw ? sv / sw : lo) - D;
          };
          // 水面(4m のマス目で、岸の高さにそわせる)
          await fillPoly(P, 4, (x, z) => inTile(x, z) && !zoneAt(x, z), (t) => flat(surf, t, level, 4), rest);
          // 護岸の壁: ふちの 2m ごとに。橋の下・道の上・ルートの上には作らない
          const wallOK = (x, z) => inTile(x, z) && !zoneAt(x, z) && !routeNear(x, z, 6) && bidx.dist(x, z) > 0.3 && !(Roads.kindAt(x, z) >= 0); // 道路(橋の上)にはかけない
          for (let i = 0; i < bank.length; i++) {
            const a = bank[i], b = bank[(i + 1) % bank.length];
            const mx = (a.x + b.x) / 2, mz = (a.z + b.z) / 2;
            if (Math.hypot(b.x - a.x, b.z - a.z) > 3 || !wallOK(mx, mz)) continue;
            if (rest.due()) await rest();
            const ta2 = a.g + 0.03, tb2 = b.g + 0.03, la = level(a.x, a.z) - 0.3, lb = level(b.x, b.z) - 0.3;
            const L = Math.hypot(b.x - a.x, b.z - a.z), u0 = i * 2, u1 = u0 + L;
            if (P.river) {
              // 壁(少し斜め: 下ほど川の中へ)。水ぎわは水あかで暗く
              const ba = (ta2 - la) * 0.22, bb = (tb2 - lb) * 0.22;
              const A = [a.x - a.ox * ba, la, a.z - a.oz * ba], B = [b.x - b.ox * bb, lb, b.z - b.oz * bb];
              const C = [b.x - b.ox * 0.1, tb2, b.z - b.oz * 0.1], Dd = [a.x - a.ox * 0.1, ta2, a.z - a.oz * 0.1];
              const dk = [0.46, 0.5, 0.42], wl = Math.min(1, D * 0.4);
              quad(wall, A, B, C, Dd, [u0 / 2, la / 2], [u1 / 2, lb / 2], [u1 / 2, tb2 / 2], [u0 / 2, ta2 / 2], dk, dk, wl, wl);
              // 天端(コンクリートの帯。ふちの少し内から外まで、地面より少し高く)
              const ci = 0.45, co = 0.3, ch = 0.12;
              const I = (s, t) => [s.x - s.ox * ci, t + ch, s.z - s.oz * ci], O = (s, t) => [s.x + s.ox * co, t + ch, s.z + s.oz * co];
              quad(cope, I(a, ta2), I(b, tb2), O(b, tb2), O(a, ta2), [u0, 0], [u1, 0], [u1, 0.75], [u0, 0.75], 0.95);
              quad(cope, [a.x - a.ox * ci, ta2 - 0.5, a.z - a.oz * ci], [b.x - b.ox * ci, tb2 - 0.5, b.z - b.oz * ci], I(b, tb2), I(a, ta2), [u0, 0], [u1, 0], [u1, 0.6], [u0, 0.6], 0.85);
              quad(cope, O(a, ta2), O(b, tb2), [b.x + b.ox * co, tb2 - 0.05, b.z + b.oz * co], [a.x + a.ox * co, ta2 - 0.05, a.z + a.oz * co], [u0, 0], [u1, 0], [u1, 0.2], [u0, 0.2], 0.85);
              // 柵: 天端の上。道のふちにかかる所は省く
              if (roads.dist(mx, mz) > 0.35) {
                const fa = [a.x + a.ox * 0.08, ta2 + ch, a.z + a.oz * 0.08], fb = [b.x + b.ox * 0.08, tb2 + ch, b.z + b.oz * 0.08];
                for (const y of [0.5, 1.05]) bar(rail, [fa[0], fa[1] + y, fa[2]], [fb[0], fb[1] + y, fb[2]], 0.05, 0.06);
                posts.push([fa[0], fa[1], fa[2], 0, 1, 1, 1]);
              }
            } else {
              // 池: 低い石のふち
              const lv2 = level(a.x, a.z) + 0.3, lv3 = level(b.x, b.z) + 0.3;
              const A = [a.x - a.ox * 0.35, lv2 - 0.6, a.z - a.oz * 0.35], B = [b.x - b.ox * 0.35, lv3 - 0.6, b.z - b.oz * 0.35];
              const top = (s, t) => [s.x - s.ox * 0.35, t, s.z - s.oz * 0.35];
              quad(wall, A, B, top(b, tb2 + 0.12), top(a, ta2 + 0.12), [u0 / 2, 0], [u1 / 2, 0], [u1 / 2, 0.3], [u0 / 2, 0.3], 0.7, 0.7, 0.95, 0.95);
              quad(cope, top(a, ta2 + 0.12), top(b, tb2 + 0.12), [b.x + b.ox * 0.25, tb2 + 0.12, b.z + b.oz * 0.25], [a.x + a.ox * 0.25, ta2 + 0.12, a.z + a.oz * 0.25], [u0, 0], [u1, 0], [u1, 0.3], [u0, 0.3], 0.8);
            }
          }
        }
        // 橋: 水の上を通る道の両わきに、橋げたの側面
        const fas = mk();
        for (const [pts, w] of land.bridge) {
          const s = resample(pts, 1.5);
          if (rest.due()) await rest();
          for (let i = 0; i + 1 < s.length; i++) {
            const a = s[i], b = s[i + 1], mx = (a[0] + b[0]) / 2, mz = (a[1] + b[1]) / 2;
            if (!inTile(mx, mz) || !waters.hit(mx, mz)) continue;
            const t = tanAt(s, i), hw = (w - 1.2) / 2;
            for (const sd of [-1, 1]) {
              const ox = -t[1] * sd * hw, oz = t[0] * sd * hw;
              // 道路の面の中(実物の道路の形がある所)や走る道のそばには作らない
              const fx = mx + ox * (1 + 0.4 / hw), fz = mz + oz * (1 + 0.4 / hw);
              if (routeNear(fx, fz, 8) || Roads.kindAt(fx, fz) >= 0) continue;
              const ya = h0(a[0], a[1]) + 0.06, yb = h0(b[0], b[1]) + 0.06;
              const A = [a[0] + ox, ya - 1.1, a[1] + oz], B = [b[0] + ox, yb - 1.1, b[1] + oz], C = [b[0] + ox, yb, b[1] + oz], Dd = [a[0] + ox, ya, a[1] + oz];
              if (sd > 0) quad(fas, A, B, C, Dd, [0, 0], [0.75, 0], [0.75, 0.5], [0, 0.5], 0.8);
              else quad(fas, B, A, Dd, C, [0, 0], [0.75, 0], [0.75, 0.5], [0, 0.5], 0.8);
            }
            // 橋げたの下の面
            {
              const ox = -t[1] * hw, oz = t[0] * hw, ya = h0(a[0], a[1]) - 1.04, yb = h0(b[0], b[1]) - 1.04;
              quad(fas, [a[0] - ox, ya, a[1] - oz], [b[0] - ox, yb, b[1] - oz], [b[0] + ox, yb, b[1] + oz], [a[0] + ox, ya, a[1] + oz], [0, 0], [1, 0], [1, 1], [0, 1], 0.5);
            }
          }
        }
        const ws = toMesh(surf, m.water, false, true);
        if (ws) group.add(ws);
        for (const [b, mat] of [[wall, m.conc], [cope, m.conc], [fas, m.conc], [rail, m.fence]]) {
          const q = toMesh(b, mat);
          if (q) group.add(q);
        }
        inst(group, new THREE.BoxGeometry(0.06, 1.12, 0.06).translate(0, 0.56, 0), m.fence, posts);
        touch();
      }
      await rest();

      // ===== 公園・緑地・林・植え込み・校庭 =====
      const greens = polyIndex(), glist = [], dirts = polyIndex(), dlist = [];
      for (const [kind, ll, cls] of data.a || []) {
        if (!cls) continue;
        const lawn = LAWN.test(cls), wood = WOOD.test(cls), scrub = SCRUB.test(cls), dirt = DIRT.test(cls);
        if (!lawn && !wood && !scrub && !dirt) continue;
        const pts = ring(ll);
        if (!pts || !pts.some((q) => near(q[0], q[1]))) continue;
        const P = mkPoly(pts, { cls, wood, scrub, park: /park$/.test(cls) });
        if (P.area < 6) continue;
        if (dirt) dirts.add(P), dlist.push(P);
        else greens.add(P), glist.push(P);
      }
      const lawnB = mk(), dirtB = mk();
      const lawnCol = (x, z) => {
        const a = vnoise(x, z, 14), b = vnoise(x, z, 4.5, 1), dry = vnoise(x, z, 37, 2);
        const v = 0.78 + a * 0.3 + b * 0.14, d = Math.max(0, dry - 0.55) * 1.4;
        // 東京の公園の芝(少し黄みがかった、くすんだ緑)。この画面の強い光でも、あざやかになりすぎないように青を足して緑をおさえる
        return [v * (1.4 + d * 0.45), v * (1.15 + d * 0.1), v * (1.8 - d * 0.6)];
      };
      const woodCol = (x, z) => {
        const v = 0.55 + vnoise(x, z, 6) * 0.25;
        return [v * 1.05, v * 0.95, v * 0.7];
      };
      for (const P of glist) {
        const col = P.wood ? woodCol : lawnCol;
        await fillPoly(P, 4, (x, z) => inTile(x, z) && near(x, z) && !zoneAt(x, z), (t) => flat(lawnB, t, (x, z) => h0(x, z) + 0.035, 2.6, col), rest);
      }
      for (const P of dlist) await fillPoly(P, 4, (x, z) => inTile(x, z) && near(x, z) && !zoneAt(x, z), (t) => flat(dirtB, t, (x, z) => h0(x, z) + 0.045, 3.2, (x, z) => 0.86 + vnoise(x, z, 9) * 0.22), rest);
      const gm = toMesh(lawnB, m.lawn, false, true), dm = toMesh(dirtB, m.dirt, false, true);
      if (gm) group.add(gm);
      if (dm) group.add(dm);
      if (glist.length || dlist.length) touch();
      // 園路: 公園の中の歩く道(踏みかためた土)
      const pathB = mk(), pidx = segIndex();
      if (glist.length)
        for (const [kind, pts0, w0] of paths) {
          const s = resample(pts0, 2), w = Math.max(1.8, w0 + 0.4);
          for (let i = 0; i + 1 < s.length; i++) {
            if (rest.due()) await rest();
            const a = s[i], b = s[i + 1], mx = (a[0] + b[0]) / 2, mz = (a[1] + b[1]) / 2;
            if (!inTile(mx, mz) || !greens.hit(mx, mz) || routeNear(mx, mz, 5) || zoneAt(mx, mz)) continue;
            pidx.add(a, b, w / 2, 0);
            const ta3 = tanAt(s, i), tb3 = tanAt(s, i + 1), hw = w / 2;
            const P0 = [a[0] - ta3[1] * hw, a[1] + ta3[0] * hw], P1 = [a[0] + ta3[1] * hw, a[1] - ta3[0] * hw], P2 = [b[0] + tb3[1] * hw, b[1] - tb3[0] * hw], P3 = [b[0] - tb3[1] * hw, b[1] + tb3[0] * hw];
            flat(pathB, [P0, P1, P2], (x, z) => h0(x, z) + 0.05, 2, (x, z) => 0.9 + vnoise(x, z, 5) * 0.15);
            flat(pathB, [P0, P2, P3], (x, z) => h0(x, z) + 0.05, 2, (x, z) => 0.9 + vnoise(x, z, 5) * 0.15);
          }
        }
      const pm2 = toMesh(pathB, m.path, false, true);
      if (pm2) group.add(pm2);
      await rest();
      // 公園のまわり: 低い柵か植え込み(辺ごとに決める)
      const fenceB = mk(), fposts = [], hedges = [];
      for (const P of glist) {
        if (!P.park) continue;
        const r = P.pts;
        for (let i = 0; i < r.length; i++) {
          const a = r[i], b = r[(i + 1) % r.length], L = Math.hypot(b[0] - a[0], b[1] - a[1]);
          if (L < 1) continue;
          if (rest.due()) await rest();
          const tx = (b[0] - a[0]) / L, tz = (b[1] - a[1]) / L, ox = tz, oz = -tx, hedge = hash(Math.round(a[0] * 3) + Math.round(a[1] * 7) * 31) < 0.45;
          const n = Math.ceil(L / 2);
          for (let k = 0; k < n; k++) {
            const s0 = (k * L) / n, s1 = ((k + 1) * L) / n, inset = hedge ? 0.6 : 0.25;
            const x0 = a[0] + tx * s0 - ox * inset, z0 = a[1] + tz * s0 - oz * inset, x1 = a[0] + tx * s1 - ox * inset, z1 = a[1] + tz * s1 - oz * inset;
            const mx = (x0 + x1) / 2, mz = (z0 + z1) / 2;
            if (!inTile(mx, mz) || !near(mx, mz) || !free(mx, mz, 0.6, 4.5) || waters.hit(mx, mz) || pidx.dist(mx, mz) < 0.5) continue;
            if (hedge) hedges.push([mx, h0(mx, mz) + 0.03, mz, Math.atan2(-tz, tx), (s1 - s0) * 1.02, 0.7 + hash(i + k) * 0.25, 1, 0xffffff]);
            else {
              const ya = h0(x0, z0) + 0.03, yb = h0(x1, z1) + 0.03;
              for (const y of [0.35, 0.65]) bar(fenceB, [x0, ya + y, z0], [x1, yb + y, z1], 0.04, 0.045);
              fposts.push([x0, ya, z0, 0]);
            }
          }
        }
      }
      const fm = toMesh(fenceB, m.brown);
      if (fm) group.add(fm);
      inst(group, new THREE.BoxGeometry(0.07, 0.72, 0.07).translate(0, 0.36, 0), m.brown, fposts);
      inst(group, new THREE.BoxGeometry(1, 1, 0.75).translate(0, 0.5, 0), m.hedge, hedges);
      // 木: 公園はまばらに、林は多く。道・建物・園路・水・グラウンドを避ける
      const trees = [], bushes = [];
      for (const P of glist) {
        const sp = P.wood ? 5.5 : P.scrub ? 2.6 : 8.5, keep = P.wood ? 0.85 : P.scrub ? 0.8 : /garden/.test(P.cls) ? 0.3 : 0.55;
        let cnt = 0;
        for (let gx = Math.floor(P.box[0] / sp); gx <= Math.floor(P.box[2] / sp); gx++)
          for (let gz = Math.floor(P.box[1] / sp); gz <= Math.floor(P.box[3] / sp); gz++) {
            const hs = (n) => hash(gx * 7919 + gz * 104729 + n * 31 + (P.wood ? 5 : 0));
            if (hs(0) > keep) continue;
            if ((++cnt & 31) === 0 && rest.due()) await rest();
            const x = (gx + 0.15 + hs(1) * 0.7) * sp, z = (gz + 0.15 + hs(2) * 0.7) * sp;
            if (!inTile(x, z) || !near(x, z) || !inPoly(P, x, z)) continue;
            if (P.scrub) {
              if (!free(x, z, 0.8, 6) || waters.hit(x, z) || pidx.dist(x, z) < 0.6) continue;
              bushes.push([x, h0(x, z) + 0.03, z, hs(3) * 6.28, 0.8 + hs(4) * 0.7, 0.7 + hs(5) * 0.6, 1]);
              continue;
            }
            if (trees.length > 3200 || !free(x, z, 2.2, 8) || waters.hit(x, z) || waters.hit(x + 2, z) || waters.hit(x - 2, z) || dirts.hit(x, z) || pidx.dist(x, z) < 1.4) continue;
            trees.push([x, z, h0(x, z) + 0.03, (P.wood ? 1.05 : 1) * (0.85 + hs(6) * 0.45)]);
          }
      }
      land.stat = { water: wlist.length, green: glist.length, dirt: dlist.length, trees: trees.length, bushes: bushes.length };
      if (trees.length) Roads.plantTrees(group, trees, false);
      if (bushes.length) {
        const lc = Roads.mats().leafCard, c = new THREE.Color();
        for (const ry of [0, Math.PI / 3, (Math.PI * 2) / 3])
          inst(
            group,
            new THREE.PlaneGeometry(1.3, 0.9).translate(0, 0.42, 0),
            lc,
            bushes.map((q) => [q[0], q[1], q[2], q[3] + ry, q[4], q[5], q[4], c.setHSL(0.26 + hash(Math.round(q[0] * 9)) * 0.06, 0.2, 0.16 + hash(Math.round(q[2] * 7)) * 0.06).getHex()])
          );
      }
      await rest();

      // ===== 駐車場(地図の点から、まわりの建物と道を避けて四角い敷地を決める) =====
      const lots = [];
      {
        const aB = mk(), lineB = mk(), stops = [], lposts = [], lfence = mk(), cars = new Map(), signs = [];
        let tpl = null;
        try {
          tpl = Traffic._tpl().cars.slice(0, 16);
        } catch (e) {}
        for (const ll of data.pk || []) {
          const q = project(ll[0], ll[1]);
          if (!inTile(q[0], q[1]) || routeDist(q) > 130 || lots.length >= 14) continue;
          // いちばん近い車道の向き
          let best = null;
          for (let ri = 0; ri < data.r.length; ri++) {
            const e = data.r[ri];
            if (e[3] || e[1] === "rail" || !(ROAD_W[e[1]] > 3)) continue;
            if (rest.due()) await rest();
            const pts = proj(e[2]);
            for (let i = 0; i + 1 < pts.length; i++) {
              const a = pts[i], b = pts[i + 1], d = segD(q[0], q[1], a[0], a[1], b[0], b[1]);
              if (!best || d < best.d) best = { d, a, b, hw: ROAD_W[e[1]] / 2 };
            }
          }
          if (!best || best.d > 30) continue;
          const L0 = Math.hypot(best.b[0] - best.a[0], best.b[1] - best.a[1]) || 1, tx = (best.b[0] - best.a[0]) / L0, tz = (best.b[1] - best.a[1]) / L0;
          let nx = -tz, nz = tx;
          const sgn = (q[0] - best.a[0]) * nx + (q[1] - best.a[1]) * nz;
          if (sgn < 0) (nx = -nx), (nz = -nz);
          const along0 = (q[0] - best.a[0]) * tx + (q[1] - best.a[1]) * tz;
          // 道のふちから奥へ。広い順に、建物や道にかからない大きさを探す
          const front = best.hw + 1.2;
          let got = null;
          for (const [W, D] of [[22, 16], [18, 16], [22, 11], [16, 11], [13, 11], [12, 6], [10, 6], [7.5, 6]]) {
            for (const shift of [0, -W / 3, W / 3]) {
              const c0 = [best.a[0] + tx * (along0 + shift) + nx * front, best.a[1] + tz * (along0 + shift) + nz * front];
              const P = (u, v) => [c0[0] + tx * u + nx * v, c0[1] + tz * u + nz * v];
              let ok = true;
              for (let u = -W / 2; u <= W / 2 + 0.01 && ok; u += W / 6)
                for (let v = 0.3; v <= D + 0.01 && ok; v += D / 5) {
                  const p = P(u, v);
                  if (inBld(p[0], p[1]) || roads.dist(p[0], p[1], car) < 0.2 || Curb.onCar(p[0], p[1], 0.2) || waters.hit(p[0], p[1]) || routeNear(p[0], p[1], 7) || zoneAt(p[0], p[1]) || lots.some((l) => inPoly(l, p[0], p[1]))) ok = false;
                }
              if (!ok) continue;
              // 建物の角が敷地の中に入っていないか
              const lp = mkPoly([P(-W / 2, 0), P(W / 2, 0), P(W / 2, D), P(-W / 2, D)]);
              for (const B of blds.inBox(lp.box[0], lp.box[1], lp.box[2], lp.box[3])) if (ok && B.pts.some((p) => inPoly(lp, p[0], p[1]))) ok = false;
              if (ok) {
                got = { W, D, P, lp };
                break;
              }
            }
            if (got) break;
          }
          if (!got) continue;
          const { W, D, P, lp } = got;
          lots.push(lp);
          await rest();
          // 舗装(1m のマスで地面にそわせる)
          const yOf = (x, z) => h0(x, z) + 0.045;
          for (let u = -W / 2; u < W / 2 - 0.01; u += 1.5)
            for (let v = 0; v < D - 0.01; v += 1.5) {
              const u1 = Math.min(W / 2, u + 1.5), v1 = Math.min(D, v + 1.5);
              const A = P(u, v), B = P(u1, v), C = P(u1, v1), Dd = P(u, v1);
              flat(aB, [A, B, C], yOf, 4, 0.95);
              flat(aB, [A, C, Dd], yOf, 4, 0.95);
            }
          // 駐車枠: 奥に1列(奥行き16mなら手前にもう1列)。白線と車止め
          const rows = D >= 15 ? [[D - 5, D, -1], [0.0, 5, 1]] : [[D - 5, D, -1]];
          const n = Math.floor(W / 2.5), u0 = -(n * 2.5) / 2;
          for (const [v0, v1, dir] of rows) {
            for (let k = 0; k <= n; k++) {
              const u = u0 + k * 2.5;
              const A = P(u - 0.06, v0), B = P(u + 0.06, v0), C = P(u + 0.06, v1), Dd = P(u - 0.06, v1);
              flat(lineB, [A, B, C], (x, z) => yOf(x, z) + 0.008, 1);
              flat(lineB, [A, C, Dd], (x, z) => yOf(x, z) + 0.008, 1);
            }
            // 枠の前の横線
            const vf = dir < 0 ? v0 : v1;
            {
              const A = P(u0, vf - 0.06), B = P(-u0, vf - 0.06), C = P(-u0, vf + 0.06), Dd = P(u0, vf + 0.06);
              flat(lineB, [A, B, C], (x, z) => yOf(x, z) + 0.008, 1);
              flat(lineB, [A, C, Dd], (x, z) => yOf(x, z) + 0.008, 1);
            }
            for (let k = 0; k < n; k++) {
              const u = u0 + (k + 0.5) * 2.5, vs = dir < 0 ? v1 - 0.75 : v0 + 0.75, p = P(u, vs);
              stops.push([p[0], yOf(p[0], p[1]), p[1], Math.atan2(-tz, tx), 1, 1, 1]);
              // 止まっている車(6割くらい)
              const hs = hash(Math.round(p[0] * 13) * 7 + Math.round(p[1] * 11) * 3);
              if (tpl && tpl.length && hs < 0.62) {
                const ti = Math.floor(hash(Math.round(p[0] * 5) + Math.round(p[1] * 17) * 13) * tpl.length), cp = P(u, (v0 + v1) / 2 + (dir < 0 ? 0.15 : -0.15));
                // 車の前(+x)を、枠の奥へ向ける
                const fx = -nx * dir, fz = -nz * dir;
                const ang = Math.atan2(-fz, fx) + (hash(k * 3 + 1) - 0.5) * 0.05;
                if (!cars.has(ti)) cars.set(ti, []);
                cars.get(ti).push([cp[0], yOf(cp[0], cp[1]) + 0.005, cp[1], ang]);
              }
            }
          }
          // まわりの柵(奥と両わき。道の側はあける)と、看板
          const ring2 = [P(-W / 2, 0.3), P(-W / 2, D), P(W / 2, D), P(W / 2, 0.3)];
          for (let i = 0; i + 1 < ring2.length; i++) {
            const a = ring2[i], b = ring2[i + 1], L = Math.hypot(b[0] - a[0], b[1] - a[1]), nn = Math.max(1, Math.ceil(L / 2));
            for (let k = 0; k < nn; k++) {
              const pa = [a[0] + ((b[0] - a[0]) * k) / nn, a[1] + ((b[1] - a[1]) * k) / nn], pb = [a[0] + ((b[0] - a[0]) * (k + 1)) / nn, a[1] + ((b[1] - a[1]) * (k + 1)) / nn];
              const ya = yOf(pa[0], pa[1]), yb = yOf(pb[0], pb[1]);
              for (const y of [0.45, 0.9]) bar(lfence, [pa[0], ya + y, pa[1]], [pb[0], yb + y, pb[1]], 0.045, 0.045);
              lposts.push([pa[0], ya, pa[1], 0]);
            }
            lposts.push([b[0], yOf(b[0], b[1]), b[1], 0]);
          }
          const sp2 = P(-W / 2 + 0.4, 0.5);
          signs.push([sp2[0], yOf(sp2[0], sp2[1]), sp2[1], Math.atan2(-tz, tx) + Math.PI / 2]);
        }
        land.stat.lots = lots.map((l) => l.pts[0].map(Math.round));
        const am = toMesh(aB, m.asph, false, true), lm = toMesh(lineB, m.line, false, true), fm2 = toMesh(lfence, m.white);
        for (const q of [am, lm, fm2]) if (q) group.add(q);
        inst(group, new THREE.BoxGeometry(1.5, 0.15, 0.12).translate(0, 0.075, 0), m.stop, stops);
        inst(group, new THREE.CylinderGeometry(0.035, 0.035, 0.95, 6).translate(0, 0.475, 0), m.white, lposts);
        if (signs.length) {
          inst(group, new THREE.CylinderGeometry(0.04, 0.04, 2.6, 6).translate(0, 1.3, 0), m.white, signs);
          inst(group, new THREE.BoxGeometry(0.6, 0.6, 0.04).translate(0, 2.55, 0.05), m.sign, signs);
        }
        // 車: 形ごとに、部品をまとめて置く
        if (tpl)
          for (const [ti, list] of cars) {
            const g0 = tpl[ti];
            g0.updateMatrixWorld(true);
            g0.traverse((o) => {
              if (!o.isMesh || !o.visible || o.userData.beam || o.userData.brake) return;
              const im = new THREE.InstancedMesh(o.geometry.clone(), o.material, list.length), mt = new THREE.Matrix4(), ro = new THREE.Matrix4();
              list.forEach((q, i) => im.setMatrixAt(i, mt.makeTranslation(q[0], q[1], q[2]).multiply(ro.makeRotationY(q[3])).multiply(o.matrixWorld)));
              im.castShadow = true;
              group.add(im);
            });
          }
      }
      await rest();

      // ===== 地上の線路: 砂利・まくら木・レール・架線柱と架線・線路わきの柵・踏切 =====
      {
        const tracks = [], ridx = segIndex();
        for (let ri = 0; ri < data.r.length; ri++) {
          const e = data.r[ri];
          if (e[1] !== "rail" || e[3] || (xp && xp.elev.has(ri)) || /tram|monorail|funicular|subway/.test(e[6] || "")) continue;
          const pts = proj(e[2]);
          if (!pts.some(isNear)) continue;
          const s = resample(pts, 2);
          tracks.push({ s, ri, pres: e[6] === "preserved" });
          for (let i = 0; i + 1 < s.length; i++) ridx.add(s[i], s[i + 1], 0, ri);
        }
        const stations = [];
        for (const [, cls, sub, la, lo] of data.poi || []) if (cls === "railway" && /station|halt/.test(sub)) stations.push(project(la, lo));
        const nearSt = (x, z) => stations.some((p) => Math.hypot(p[0] - x, p[1] - z) < 170);
        // 踏切を探すための、地上の道(橋・トンネル・階段を除く)
        const gnd = segIndex(), gsegs = [];
        if (tracks.length)
          for (let ri = 0; ri < data.r.length; ri++) {
            const [, kind, ll, tunnel, lv] = data.r[ri];
            if (tunnel || lv > 0 || kind === "rail" || kind === "steps" || (xp && xp.elev.has(ri))) continue;
            const pts = proj(ll);
            if (!pts.some(isNear)) continue;
            const hw = Math.max(1.1, (ROAD_W[kind] || 4) / 2);
            for (let i = 0; i + 1 < pts.length; i++) (gnd.add(pts[i], pts[i + 1], hw, 1), gsegs.push([pts[i], pts[i + 1]]));
          }
        const isCarK = (k) => k === 0 || k === 1 || k === 4;
        // 地上の道の上か(車道の形・道の線・走る道)。橋の上の道は、近くに地上の道の線が無いので外れる
        const onRoad = (x, z) => {
          const d = gnd.dist(x, z);
          return d < 2.5 && (d < 0 || isCarK(Roads.kindAt(x, z)) || routeNear(x, z, 3.2));
        };
        const bal = mk(), grav = mk(), rl = mk(), wire = mk(), fen = mk(), deckB = mk(), sleepers = [], masts = [], arms = [], fposts2 = [], xs = [];
        // 列車が走る線(区画の中の分)と踏切(警報機・遮断機を動かすため)。Trains が区画をまたいでつなぐ
        const rail = { runs: [], xgs: [] };
        group.userData.rail = rail;
        const okAt = (x, z) => inTile(x, z) && near(x, z) && Xing.zone(x, z) !== 1 && !routeNear(x, z, 6) && roads.dist(x, z, car) > 0.4 && !waters.hit(x, z) && !(Roads.kindAt(x, z) >= 0) && !Curb.onCar(x, z, 0.2);
        // 踏切に近づく所: 道や走る道のそばでも描く(道の上は除く)
        const okNear = (x, z) => inTile(x, z) && near(x, z) && Xing.zone(x, z) !== 1 && !waters.hit(x, z) && !onRoad(x, z);
        // 線路わきの砂利を敷いてよい所(道・建物・走る道・水の上には敷かない)
        const apronOK = (x, z) => inTile(x, z) && near(x, z) && Xing.zone(x, z) !== 1 && !routeNear(x, z, 5.5) && roads.dist(x, z) > 0.8 && !inBld(x, z, 0.3) && !waters.hit(x, z) && !(Roads.kindAt(x, z) >= 0) && !Curb.onCar(x, z, 0.4) && !onRoad(x, z);
        const cumOf = (s) => {
          const c = [0];
          for (let i = 1; i < s.length; i++) c.push(c[i - 1] + Math.hypot(s[i][0] - s[i - 1][0], s[i][1] - s[i - 1][1]));
          return c;
        };
        const lerp2 = (A, B, f) => [A[0] + (B[0] - A[0]) * f, A[1] + (B[1] - A[1]) * f];
        for (const T0 of tracks) {
          let s = T0.s,
            cum = cumOf(s);
          // ---- 踏切: 線路が地上の道を横切る所(道の上の区間が 40m より短い所) ----
          const X = [];
          {
            const rd = s.map((q) => onRoad(q[0], q[1]));
            // A(道の外)から B(道の上)へ、道のふちまでの割合
            const edge = (A, B) => {
              let lo = 0,
                hi = 1;
              for (let k = 0; k < 7; k++) {
                const f = (lo + hi) / 2,
                  p = lerp2(A, B, f);
                if (onRoad(p[0], p[1])) hi = f;
                else lo = f;
              }
              return lo;
            };
            for (let i = 0; i < s.length; ) {
              if (!rd[i]) {
                i++;
                continue;
              }
              let j = i;
              while (j + 1 < s.length && rd[j + 1]) j++;
              if (i > 0 && j < s.length - 1 && cum[j] - cum[i] < 40) {
                let ok = true;
                for (let k = Math.max(0, i - 5); k <= Math.min(s.length - 1, j + 5) && ok; k++) if (zoneAt(s[k][0], s[k][1]) === 1 || waters.hit(s[k][0], s[k][1])) ok = false;
                if (ok) {
                  const e0 = cum[i - 1] + edge(s[i - 1], s[i]) * (cum[i] - cum[i - 1]),
                    e1 = cum[j + 1] - edge(s[j + 1], s[j]) * (cum[j + 1] - cum[j]);
                  // 線路の両側に道が続いているか(線路のわきで行き止まりの道は、踏切ではない)
                  const k = Math.max(i, Math.min(j, Math.round((i + j) / 2))),
                    t = tanAt(s, k),
                    q = s[k];
                  if (onRoad(q[0] - t[1] * 2.6, q[1] + t[0] * 2.6) && onRoad(q[0] + t[1] * 2.6, q[1] - t[0] * 2.6)) X.push([e0 - 1.2, e1 + 1.2]);
                }
              }
              i = j + 1;
            }
          }
          if (X.length) {
            // 敷板のはしに点を足す(区間の切れ目を、敷板のはしにそろえる)
            const cuts = X.flat().sort((a, b) => a - b),
              s2 = [s[0]];
            let ci = 0;
            for (let i = 1; i < s.length; i++) {
              while (ci < cuts.length && cuts[ci] <= cum[i - 1]) ci++;
              while (ci < cuts.length && cuts[ci] < cum[i]) {
                const f = (cuts[ci] - cum[i - 1]) / (cum[i] - cum[i - 1]);
                if (f > 0.03 && f < 0.97) s2.push(lerp2(s[i - 1], s[i], f));
                ci++;
              }
              s2.push(s[i]);
            }
            s = s2;
            cum = cumOf(s);
          }
          const inDeck = (d) => X.some(([a, b]) => d > a && d < b);
          // 敷板のはしからの距離(踏切の前後 9m は、砂利とレールを路面の高さへ下ろす)
          const toDeck = (d) => {
            let m = 1e9;
            for (const [a, b] of X) m = Math.min(m, d < a ? a - d : d > b ? d - b : 0);
            return m;
          };
          const RAMP = 9;
          const rampK = (d) => {
            const f = Math.min(1, toDeck(d) / RAMP);
            return f * f * (3 - 2 * f);
          };
          // 高さ(地面から): 砂利の上・レールの頭。踏切では、レールの頭が路面と同じ高さ
          const topAt = (d) => 0.05 + (0.28 - 0.05) * rampK(d),
            railAt = (d) => 0.068 + (0.28 + 0.18 - 0.068) * rampK(d);
          // 列車の通り道: 区画の中・ルートの近くの点(x, レールの頭の高さ, z)。保存鉄道は走らせない
          if (!T0.pres) {
            let run = null;
            for (let i = 0; i + 1 < s.length; i++) {
              const mx = (s[i][0] + s[i + 1][0]) / 2,
                mz = (s[i][1] + s[i + 1][1]) / 2;
              if (!(inTile(mx, mz) && near(mx, mz))) {
                run = null;
                continue;
              }
              if (!run) rail.runs.push((run = [[s[i][0], h0(s[i][0], s[i][1]) + railAt(cum[i]), s[i][1]]]));
              run.push([s[i + 1][0], h0(s[i + 1][0], s[i + 1][1]) + railAt(cum[i + 1]), s[i + 1][1]]);
            }
          }
          let cnt = 0;
          for (let i = 0; i + 1 < s.length; i++) {
            const a = s[i],
              b = s[i + 1],
              mx = (a[0] + b[0]) / 2,
              mz = (a[1] + b[1]) / 2,
              md = (cum[i] + cum[i + 1]) / 2;
            const deck = inDeck(md);
            if (deck ? !(inTile(mx, mz) && near(mx, mz)) : toDeck(md) < RAMP + 2 ? !okNear(mx, mz) : !okAt(mx, mz)) continue;
            if ((++cnt & 63) === 0) await rest();
            const ta4 = tanAt(s, i),
              tb4 = tanAt(s, i + 1),
              ya = h0(a[0], a[1]),
              yb = h0(b[0], b[1]);
            const off = (p, t, o, y) => [p[0] - t[1] * o, y, p[1] + t[0] * o];
            if (deck) {
              // 踏切の敷板: 路面(地面 +6.5cm)とほぼ同じ高さ。左・中・右の3点で地面にそわせる
              const P3 = (p, t) =>
                [-1.35, 0, 1.35].map((o) => {
                  const q = off(p, t, o, 0);
                  q[1] = Terrain.h(q[0], q[2]) + 0.068;
                  return q;
                });
              const A = P3(a, ta4),
                B = P3(b, tb4),
                v0 = cum[i],
                v1 = cum[i + 1];
              quad(deckB, A[0], A[1], B[1], B[0], [0, v0], [0.5, v0], [0.5, v1], [0, v1], 1);
              quad(deckB, A[1], A[2], B[2], B[1], [0.5, v0], [1, v0], [1, v1], [0.5, v1], 1);
            } else {
              // 砂利の盛り土(上の幅 2.6m・高さ 0.28m、すそは 3.4m)。踏切の前後は低く
              const TA = topAt(cum[i]),
                TB = topAt(cum[i + 1]),
                RA = railAt(cum[i]),
                RB = railAt(cum[i + 1]);
              const A1 = off(a, ta4, -1.7, ya),
                A2 = off(a, ta4, -1.3, ya + TA),
                A3 = off(a, ta4, 1.3, ya + TA),
                A4 = off(a, ta4, 1.7, ya);
              const B1 = off(b, tb4, -1.7, yb),
                B2 = off(b, tb4, -1.3, yb + TB),
                B3 = off(b, tb4, 1.3, yb + TB),
                B4 = off(b, tb4, 1.7, yb);
              const v0 = cum[i] * 0.35,
                v1 = cum[i + 1] * 0.35;
              quad(bal, A1, A2, B2, B1, [0, v0], [0.15, v0], [0.15, v1], [0, v1], 0.8);
              quad(bal, A2, A3, B3, B2, [0.15, v0], [0.85, v0], [0.85, v1], [0.15, v1], 1);
              quad(bal, A3, A4, B4, B3, [0.85, v0], [1, v0], [1, v1], [0.85, v1], 0.8);
              // レール2本(軌間 1.067m・高さ 0.15m)。まくら木の上に載せる
              for (const g of [-0.5335, 0.5335]) bar(rl, off(a, ta4, g, ya + RA - 0.15), off(b, tb4, g, yb + RB - 0.15), 0.07, 0.15);
              // まくら木(0.6m おき)。踏切のそばでは砂利に埋める
              const L = cum[i + 1] - cum[i];
              for (let d = (0.6 - (cum[i] % 0.6)) % 0.6; d < L; d += 0.6) {
                const f = d / L,
                  x = a[0] + (b[0] - a[0]) * f,
                  z = a[1] + (b[1] - a[1]) * f,
                  dd = cum[i] + d;
                sleepers.push([x, ya + (yb - ya) * f + Math.min(topAt(dd) - 0.06, railAt(dd) - 0.26), z, Math.atan2(-ta4[1], ta4[0]), 1, 1, 1]);
              }
              // 線路わきの砂利(盛り土のすそから外へ 1.6m)。地面の航空写真(建物の影などが焼き込まれていて、
              // 低い角度から見ると暗い青みのしみに見える)を、線路のすぐわきでは見せない。上の uv は場所で決める(重なっても同じ模様)
              for (const sd of [-1, 1]) {
                const px = mx - ((ta4[1] + tb4[1]) / 2) * sd * 2.5,
                  pz = mz + ((ta4[0] + tb4[0]) / 2) * sd * 2.5;
                if (!apronOK(px, pz)) continue;
                const o1 = sd > 0 ? 1.65 : -3.3,
                  o2 = sd > 0 ? 3.3 : -1.65,
                  P = [off(a, ta4, o1, ya + 0.012), off(a, ta4, o2, ya + 0.012), off(b, tb4, o2, yb + 0.012), off(b, tb4, o1, yb + 0.012)],
                  uv = (q) => [q[0] / 1.3, q[2] / 1.3],
                  ci = sd > 0 ? [0.9, 0.78] : [0.78, 0.9];
                quad(grav, P[0], P[1], P[2], P[3], uv(P[0]), uv(P[1]), uv(P[2]), uv(P[3]), ci[0], ci[1], ci[1], ci[0]);
              }
            }
            if (T0.pres) continue;
            // 架線(トロリー線 5.1m・ちょう架線 6.1m)。踏切の上も渡す
            for (const [hgt, w2] of [
              [5.1, 0.014],
              [6.1, 0.018],
            ])
              bar(wire, off(a, ta4, 0, ya + 0.28 + hgt), off(b, tb4, 0, yb + 0.28 + hgt), w2, w2);
            // 架線柱(50m おき)。となりの線路がない側に立てる
            if (i % 25 === 0 && !deck) {
              for (const sd of [1, -1]) {
                const p = off(a, ta4, sd * 2.7, 0);
                if (ridx.dist(p[0], p[2], null, T0.ri) < 2.2 || !free(p[0], p[2], 0.4, 6)) continue;
                const yg = h0(p[0], p[2]);
                masts.push([p[0], yg, p[2], Math.atan2(-ta4[1], ta4[0]), 1, 1, 1]);
                const ang = Math.atan2(-ta4[1], ta4[0]) + (sd > 0 ? 0 : Math.PI);
                arms.push([p[0], yg + 0.28 + 6.25, p[2], ang]);
                break;
              }
            }
          }
          // 踏切ごとに、まん中の位置と線路の向き(警報機・遮断機を置くため)
          for (const [a0, b0] of X) {
            const dm = (a0 + b0) / 2;
            let i = 0;
            while (i + 2 < s.length && cum[i + 1] < dm) i++;
            const f = (dm - cum[i]) / (cum[i + 1] - cum[i] || 1),
              p = lerp2(s[i], s[i + 1], f),
              t = tanAt(s, i);
            xs.push({ x: p[0], z: p[1], tx: t[0], tz: t[1], hl: (b0 - a0) / 2 });
          }
          // 線路わきの柵(外側の線路から 3.4m。駅のまわりは省く)
          for (const sd of [1, -1]) {
            let prev = null;
            for (let i = 0; i < s.length; i++) {
              const t = tanAt(s, i),
                p = [s[i][0] - t[1] * sd * 3.4, s[i][1] + t[0] * sd * 3.4];
              const ok = inTile(p[0], p[1]) && near(p[0], p[1]) && ridx.dist(p[0], p[1], null, T0.ri) > 3.0 && free(p[0], p[1], 0.5, 6) && !nearSt(p[0], p[1]) && !waters.hit(p[0], p[1]);
              if (ok && prev) {
                const ya = h0(prev[0], prev[1]),
                  yb = h0(p[0], p[1]),
                  L = Math.hypot(p[0] - prev[0], p[1] - prev[1]);
                if (L < 3) {
                  const A = [prev[0], ya, prev[1]],
                    B = [p[0], yb, p[1]];
                  quad(fen, A, B, [B[0], yb + 1.8, B[2]], [A[0], ya + 1.8, A[2]], [0, 0], [L / 0.9, 0], [L / 0.9, 2], [0, 2], 1);
                  bar(rl, [A[0], ya + 1.78, A[2]], [B[0], yb + 1.78, B[2]], 0.04, 0.04);
                  fposts2.push([p[0], yb, p[1], 0]);
                }
              }
              prev = ok ? p : null;
            }
          }
        }
        // 高架・橋の上の線路(Xing が桁とレールを描く)も、電車の通り道にする。レールの頭 = 桁の上の面 +0.16m
        // (地上の線路が高架へ上がる所で、電車が消えたり、線の途中で止まったりしないように)
        if (xp)
          for (const A of xp.list) {
            if (A.grp !== "rail" || !A.tracks || !A.top) continue;
            if (A.src.some((ri) => !data.r[ri] || /tram|monorail|funicular|subway|preserved/.test(data.r[ri][6] || ""))) continue;
            for (const tr of A.tracks) {
              let run = null;
              for (let k = 0; k + 1 < tr.length; k++) {
                const a = tr[k], b = tr[k + 1], L = Math.hypot(b[0] - a[0], b[1] - a[1]);
                if (L < 0.5 || L > 10 || A.skip[a[2]] || A.skip[b[2]] || !inTile((a[0] + b[0]) / 2, (a[1] + b[1]) / 2)) {
                  run = null;
                  continue;
                }
                if (!run) rail.runs.push((run = [[a[0], A.top[a[2]] + 0.16, a[1]]]));
                run.push([b[0], A.top[b[2]] + 0.16, b[1]]);
              }
            }
          }
        for (const [b, mat, sh] of [
          [bal, m.ballast, false],
          [grav, m.grav, false],
          [rl, m.rail, true],
          [wire, m.wire, false],
          [fen, m.chain, false],
          [deckB, m.deck, false],
        ]) {
          const q = toMesh(b, mat, sh);
          if (q) group.add(q);
        }
        land.stat.tracks = tracks.length;
        land.stat.sleepers = sleepers.length;
        inst(group, new THREE.BoxGeometry(0.24, 0.16, 2.0), m.sleeper, sleepers, false);
        inst(group, new THREE.BoxGeometry(0.3, 7.0, 0.3).translate(0, 3.5, 0), m.mast, masts);
        inst(group, new THREE.BoxGeometry(0.12, 0.12, 3.2).translate(0, 0, -1.5), m.mast, arms);
        inst(group, new THREE.CylinderGeometry(0.04, 0.04, 1.85, 6).translate(0, 0.92, 0), m.mast, fposts2);

        // ---- 踏切の警報機と遮断機: 線路の両側で、道の両はしに1本ずつ ----
        // 複線は1つの踏切にまとめる(まん中が 14m 以内)
        const groups = [];
        for (const c of xs) {
          const g = groups.find((G) => Math.hypot(G[0].x - c.x, G[0].z - c.z) < 14);
          if (g) g.push(c);
          else groups.push([c]);
        }
        const posts = [],
          gates = [];
        for (const G of groups) {
          const cx = G.reduce((s0, c) => s0 + c.x, 0) / G.length,
            cz = G.reduce((s0, c) => s0 + c.z, 0) / G.length;
          if (!inTile(cx, cz)) continue;
          // 踏切の印(列車が近づくと、警報機が光り、遮断かんが下りる)
          const xg = { x: cx, z: cz, hl: Math.max(...G.map((c) => c.hl)) + Math.max(...G.map((c) => Math.hypot(c.x - cx, c.z - cz))), posts: [], gates: [] };
          rail.xgs.push(xg);
          // 道の向き: いちばん近い地上の道の線(走る道も見る)
          let best = 1e9,
            rx = 0,
            rz = 0;
          const look = (a, b) => {
            const d = segD(cx, cz, a[0], a[1], b[0], b[1]),
              L = Math.hypot(b[0] - a[0], b[1] - a[1]);
            if (d < best && L > 0.5) (best = d), (rx = (b[0] - a[0]) / L), (rz = (b[1] - a[1]) / L);
          };
          for (const [a, b] of gsegs) look(a, b);
          {
            const gx = Math.floor(cx / 50),
              gz = Math.floor(cz / 50);
            for (let i = gx - 1; i <= gx + 1; i++) for (let j = gz - 1; j <= gz + 1; j++) for (const k of route.grid.get(gk(i, j)) || []) look(route.xy[k], route.xy[k + 1]);
          }
          if (best > 6) continue;
          // 線路の向き(そろえて平均)と、道の横向き
          let tx = 0,
            tz = 0;
          for (const c of G) {
            const sg = c.tx * G[0].tx + c.tz * G[0].tz < 0 ? -1 : 1;
            (tx += c.tx * sg), (tz += c.tz * sg);
          }
          const tl = Math.hypot(tx, tz) || 1;
          (tx /= tl), (tz /= tl);
          const rn = Math.max(0.45, Math.abs(rx * -tz + rz * tx)),
            qx = -rz,
            qz = rx;
          for (const sg of [1, -1]) {
            // 線路から道にそって離れた所(いちばん外の線路の敷板から 1.9m)
            let pr = sg > 0 ? -1e9 : 1e9;
            for (const c of G) {
              const v = (c.x - cx) * rx + (c.z - cz) * rz;
              pr = sg > 0 ? Math.max(pr, v) : Math.min(pr, v);
            }
            for (const sd of [1, -1]) {
              let D = pr + (sg * (1.35 + 1.9)) / rn,
                got = null;
              for (let tr = 0; tr < 8 && !got; tr++, D += sg * 0.5) {
                const gx = cx + rx * D,
                  gz = cz + rz * D;
                if (!onRoad(gx, gz)) break;
                let t = 0;
                while (t < 15 && onRoad(gx + qx * sd * (t + 0.25), gz + qz * sd * (t + 0.25))) t += 0.25;
                if (t >= 15) break;
                const px = gx + qx * sd * (t + 0.55),
                  pz = gz + qz * sd * (t + 0.55);
                if (ridx.dist(px, pz) < 2.9) continue;
                if (routeNear(px, pz, 2.2) || inBld(px, pz, 0.3) || waters.hit(px, pz) || zoneAt(px, pz)) break;
                got = [px, pz];
              }
              if (!got) continue;
              const [px, pz] = got,
                fx = rx * sg,
                fz = rz * sg,
                ang = Math.atan2(fx, fz),
                y = Terrain.h(px, pz) + 0.06;
              xg.posts.push(posts.length);
              posts.push([px, y, pz, ang]);
              // 遮断かん: 機械の、道の側。ふだんは上げた形。k: 下ろすときに倒す向き(道の側へ)
              xg.gates.push({ i: gates.length, x: px + fx * 0.55 - qx * sd * 0.24, y, z: pz + fz * 0.55 - qz * sd * 0.24, ang, k: sg * sd });
              gates.push([px + fx * 0.55 - qx * sd * 0.24, y, pz + fz * 0.55 - qz * sd * 0.24, ang]);
            }
          }
        }
        if (posts.length) {
          const M4 = (x, y, z, ax = 0, ay = 0, az = 0) => new THREE.Matrix4().compose(new THREE.Vector3(x, y, z), new THREE.Quaternion().setFromEuler(new THREE.Euler(ax, ay, az)), new THREE.Vector3(1, 1, 1));
          // 形をつないで1つにする(位置・向き・uv)
          const join = (parts) => {
            const P = [],
              N = [],
              Uv = [];
            for (const [g0, mt] of parts) {
              const g = (g0.index ? g0.toNonIndexed() : g0).applyMatrix4(mt);
              for (const v of g.attributes.position.array) P.push(v);
              for (const v of g.attributes.normal.array) N.push(v);
              for (const v of g.attributes.uv.array) Uv.push(v);
            }
            const geo = new THREE.BufferGeometry();
            geo.setAttribute("position", new THREE.Float32BufferAttribute(P, 3));
            geo.setAttribute("normal", new THREE.Float32BufferAttribute(N, 3));
            geo.setAttribute("uv", new THREE.Float32BufferAttribute(Uv, 2));
            return geo;
          };
          const Cy = (r, h, n, open, t0, tl) => new THREE.CylinderGeometry(r, r, h, n, 1, !!open, t0 || 0, tl || Math.PI * 2);
          const Bx = (w, h, d) => new THREE.BoxGeometry(w, h, d);
          const LY = 2.32,
            LX = 0.42,
            H2 = Math.PI / 2;
          // 柱(高さ 3.4m)・×の板(1.15m を2枚)
          inst(
            group,
            join([
              [Cy(0.076, 3.4, 14), M4(0, 1.7, 0)],
              [Cy(0.06, 0.04, 14), M4(0, 3.42, 0)],
            ]),
            m.xpole,
            posts
          );
          inst(
            group,
            join([
              [Bx(1.15, 0.17, 0.025), M4(0, 3.0, 0.1, 0, 0, 0.62)],
              [Bx(1.15, 0.17, 0.025), M4(0, 3.0, 0.125, 0, 0, -0.62)],
            ]),
            m.xboard,
            posts
          );
          // 黒い部品: 灯の腕・上の箱(警報の音)・方向の表示・遮断機の機械と軸・灯の背板(前後)・ひさし
          const dk = [
            [Bx(1.12, 0.08, 0.06), M4(0, LY, 0)],
            [Bx(0.22, 0.28, 0.2), M4(0, 3.56, 0)],
            [Bx(0.5, 0.17, 0.08), M4(0, 1.98, 0.07)],
            [Bx(0.34, 1.0, 0.36), M4(0, 0.5, 0.55)],
          ];
          for (const sx of [-LX, LX])
            for (const sz of [1, -1]) {
              dk.push([Cy(0.24, 0.025, 20), M4(sx, LY, sz * 0.05, H2)]);
              dk.push([Cy(0.145, 0.17, 16, true, H2, Math.PI), M4(sx, LY, sz * 0.15, sz * H2)]);
            }
          inst(group, join(dk), m.xdark, posts);
          // 赤い灯(前後に2つずつ)。左の組と右の組を、別々の置き場所にする(交互に点くように)。
          // 1本の柱に置き場所2つ: 2i = 左、2i+1 = 右。色(消えている・点いている)は Trains が置き場所ごとに変える
          const ln = [];
          for (const sz of [1, -1]) ln.push([Cy(0.115, 0.02, 18), M4(-LX, LY, sz * 0.075, H2)]);
          const lp = [];
          for (const q of posts) lp.push(q, q);
          const lens = inst(group, join(ln), m.xlens, lp, false);
          {
            const mt = new THREE.Matrix4(), sh = new THREE.Matrix4().makeTranslation(2 * LX, 0, 0), off = new THREE.Color().setRGB(0.13, 0.018, 0.012);
            for (let i = 0; i < lp.length; i++) {
              if (i & 1) lens.getMatrixAt(i, mt), lens.setMatrixAt(i, mt.multiply(sh));
              lens.setColorAt(i, off);
            }
            lens.frustumCulled = false;
          }
          // 遮断かん(4.4m・上げた形)と、根元の軸・おもり
          // かんの上の赤い灯(3つ。両面に見えるよう、かんを貫く短い円柱)。aLamp で見分ける
          const armGeo = join([[Bx(0.075, 4.4, 0.075), M4(0, 0.84 + 2.2, 0)], ...[1.35, 2.75, 4.05].map((y) => [Cy(0.042, 0.15, 10), M4(0, 0.84 + y, 0, H2)])]);
          {
            const n = armGeo.attributes.position.count, la = new Float32Array(n);
            for (let i = 36; i < n; i++) la[i] = 1; // はじめの 36 頂点が、かん(箱)
            armGeo.setAttribute("aLamp", new THREE.BufferAttribute(la, 1));
          }
          const arm = inst(group, armGeo, m.xarm, gates);
          if (arm) arm.frustumCulled = false;
          for (const xg of rail.xgs) (xg.lens = lens), (xg.arm = arm);
          inst(
            group,
            join([
              [Bx(0.14, 0.4, 0.16), M4(0, 0.84 - 0.25, 0)],
              [Cy(0.07, 0.2, 10), M4(0, 0.84, 0, 0, 0, H2)],
            ]),
            m.xdark,
            gates
          );
          touch();
        }
        land.stat.xings = posts.length;
      }
    }
    // 走り出す前に描いておく見本(踏切の部品。走る道に踏切が出てくるのは、ずっと先のことが多い)
    const samples = () => {
      const m = mats();
      return [[m.xpole, "i"], [m.xboard, "i"], [m.xdark, "i"], [m.xarm, "i"], [m.xlens, "c"]];
    };
    return { build, maskMat, update, touch, samples };
  })();

  // ---------- 列車と踏切 ----------
  // 地上の線路(Land が区画ごとに作る通り道)を区画をまたいでつなぎ、ときどき通勤電車を走らせる。
  // 電車は、どこの鉄道会社のものでもない、銀色の車体に青緑の帯の、ふつうの通勤電車(5両)。形は最初に1回だけ作り、
  // 全部の電車を、部品ごとに1回ずつまとめて描く(車体・窓・運転台の顔・ライト・パンタグラフ = 5回)。
  // 踏切: 電車が近づくと警報機の赤い灯が交互に光り、遮断かんが約4秒で下りる。電車が通り過ぎると上がる。
  // 約束: 主人公とライバルは、踏切で止まらない・電車に当たらない。電車のほうが、二人が踏切を通る時間を避ける
  // (走り出す時間を遅らせる・踏切の手前の信号で止まって待つ)。街の車と人は、警報機が鳴っている踏切の手前で止まる。
  const Trains = (() => {
    const NC = 5, CL = 19.5, PITCH = 20, BOG = 6.9; // 両数・車体の長さ・1両ぶんの間隔・台車の中心(車体の中心から)
    const ALARM = 14, DROP = 2.5, MOVE = 4, UP = 4; // 鳴りはじめは電車が着く14秒前・鳴って2.5秒で下りはじめ・4秒で下りる/上がる
    const ZONE = 12; // 踏切のまん中から、走る道にそって前後 12m を「踏切の上」とみなす
    const MAXT = 8;
    // 線のはしの先: 線路の地図が途切れる所(読んだ範囲のはし・地下へ入る所など)でも、電車は線の向きのまま先へ走りつづける。
    // 電車を出す・消すのは、カメラに写らない所(画面の外か、かすみの向こう)だけ。1両ずつ現れたり消えたりしない
    const EXT = 1600;
    let lines = [], xgs = [], sigKey = "", scanT = 9, trains = [], M = null, lastTod = "", seed = 7;
    const rnd = () => ((seed = (seed * 16807) % 2147483647) / 2147483647);
    const STAT0 = { lines: 0, xgs: 0, routeX: 0, spawned: 0, delayed: 0, skipped: 0, held: 0, forced: 0, passes: 0, minGap: Infinity, minRival: Infinity, underAlarm: 0, trafficIn: 0, farSpawn: 0, despawn: 0, lost: 0 };
    const stat = Object.assign({}, STAT0);
    let lastRoute = null;
    const P3 = () => [0, 0, 0];
    // 線の上の d m の所(x, y, z)
    function at(L, d, o) {
      const c = L.cum, p = L.p;
      if (d <= 0 || d >= L.len) {
        // 線のはしの先(まっすぐ延ばした所。高さは、はしの高さに、地面の起伏の分を足す)
        const E = d <= 0 ? L.e0 : L.e1;
        let u = Math.min(EXT + 200, d <= 0 ? -d : d - L.len);
        if (!E) {
          const q = d <= 0 ? p[0] : p[p.length - 1];
          return (o[0] = q[0]), (o[1] = q[1]), (o[2] = q[2]), o;
        }
        const f = u / 25, i = Math.min(E.dy.length - 2, Math.floor(f)), r = Math.min(1, f - i);
        o[0] = E.x + E.tx * u;
        o[1] = E.y + E.dy[i] + (E.dy[i + 1] - E.dy[i]) * r;
        o[2] = E.z + E.tz * u;
        return o;
      }
      let lo = 0, hi = c.length - 1;
      while (hi - lo > 1) {
        const m = (lo + hi) >> 1;
        if (c[m] <= d) lo = m;
        else hi = m;
      }
      const a = p[lo], b = p[hi], f = (d - c[lo]) / (c[hi] - c[lo] || 1);
      o[0] = a[0] + (b[0] - a[0]) * f;
      o[1] = a[1] + (b[1] - a[1]) * f;
      o[2] = a[2] + (b[2] - a[2]) * f;
      return o;
    }
    // 点(x, z)にいちばん近い線の上の位置 [d, 距離]
    function proj(L, x, z) {
      let best = 1e9, bd = 0;
      const p = L.p;
      for (let i = 0; i + 1 < p.length; i++) {
        const a = p[i], b = p[i + 1], vx = b[0] - a[0], vz = b[2] - a[2], l2 = vx * vx + vz * vz;
        const t = l2 ? Math.max(0, Math.min(1, ((x - a[0]) * vx + (z - a[2]) * vz) / l2)) : 0;
        const dx = x - a[0] - vx * t, dz = z - a[2] - vz * t, d = Math.sqrt(dx * dx + dz * dz);
        if (d < best) (best = d), (bd = L.cum[i] + t * (L.cum[i + 1] - L.cum[i]));
      }
      return [bd, best];
    }
    const tanOf = (L, d) => {
      const a = at(L, d - 3, P3()), b = at(L, d + 3, P3()), l = Math.hypot(b[0] - a[0], b[2] - a[2]) || 1;
      return [(b[0] - a[0]) / l, (b[2] - a[2]) / l];
    };
    // 走る道(踏切のほか)に重なる線路には、電車を走らせない: 地図の線路は道の所で切れていて、電車はその先もまっすぐ走るので、
    // ゴールの近くなどで、電車が走っている選手に重なっていた。電車の幅は約3m なので、走る線から 6m より近ければ重なると見る
    const onRoad = (x, y, z) => {
      const q = Terrain.locate(x, z);
      return !!q && q[0] < 6 && Math.abs(y - Terrain.h0(x, z)) < 4.5;
    };
    const CLEAR = 450; // 線のはしから、これより先で道に重なる分は気にしない(電車は、はしを過ぎて見えなくなったら消える)
    // 線のはしの先の形: はしの点・外向き(はしから 25m の向き)・25m ごとの地面の起伏(地上のはしだけ。高架はそのままの高さ)。
    // 地面の高さを調べるのは少し重いので、同じはしは覚えておく
    const extCache = new Map();
    function endExt(p, last) {
      const n = p.length, q = last ? p[n - 1] : p[0];
      let k = last ? n - 1 : 0, len = 0;
      while (len < 25 && (last ? k > 0 : k < n - 1)) {
        const k2 = last ? k - 1 : k + 1;
        len += Math.hypot(p[k2][0] - p[k][0], p[k2][2] - p[k][2]);
        k = k2;
      }
      const tx0 = q[0] - p[k][0], tz0 = q[2] - p[k][2], tl = Math.hypot(tx0, tz0);
      if (tl < 1) return null;
      const tx = tx0 / tl, tz = tz0 / tl, key = Math.round(q[0] * 2) + ":" + Math.round(q[2] * 2) + ":" + Math.round(tx * 50) + ":" + Math.round(tz * 50);
      let E = extCache.get(key);
      if (E) return E;
      const dy = [], g0 = Terrain.h0(q[0], q[2]), ground = q[1] - g0 < 1.5;
      for (let u = 0; u <= EXT + 250; u += 25) {
        const h = ground ? Terrain.h0(q[0] + tx * u, q[2] + tz * u) - g0 : 0;
        dy.push(isFinite(h) ? Math.max(-25, Math.min(25, h)) : dy.length ? dy[dy.length - 1] : 0);
      }
      // 起伏はなだらかに(電車が上下に揺れないように)
      for (let r = 0; r < 2; r++) for (let i = 1; i + 1 < dy.length; i++) dy[i] = (dy[i - 1] + dy[i] * 2 + dy[i + 1]) / 4;
      dy[0] = 0;
      E = { x: q[0], y: q[1], z: q[2], tx, tz, dy, lim: Infinity };
      for (let u = 0; u <= EXT + 200; u += 5) {
        const i = Math.floor(u / 25);
        if (onRoad(E.x + tx * u, E.y + dy[i] + ((dy[i + 1] - dy[i]) * (u - i * 25)) / 25, E.z + tz * u)) {
          E.lim = u;
          break;
        }
      }
      if (extCache.size > 400) extCache.clear();
      extCache.set(key, E);
      return E;
    }
    // 点(x, z)にいちばん近い位置 [d, 距離]。線のはしの先(まっすぐ延ばした所)も見る
    function projX(L, x, z) {
      const r = proj(L, x, z);
      for (const [E, s] of [[L.e0, -1], [L.e1, 1]]) {
        if (!E) continue;
        const u = Math.max(0, Math.min(EXT + 200, (x - E.x) * E.tx + (z - E.z) * E.tz)), dd = Math.hypot(x - E.x - E.tx * u, z - E.z - E.tz * u);
        if (dd < r[1]) (r[0] = s < 0 ? -u : L.len + u), (r[1] = dd);
      }
      return r;
    }
    // 線の上の dA〜dB(電車1本ぶん)が、カメラに写るか(画面の中で、かすみの手前)。建物のかげは見ない(写るほうに倒す)
    let frus = null, pmx = null, sph = null, cpos = null;
    function seen(L, dA, dB) {
      if (!camera) return true;
      const THREE = T();
      if (!frus) (frus = new THREE.Frustum()), (pmx = new THREE.Matrix4()), (sph = new THREE.Sphere()), (cpos = new THREE.Vector3());
      pmx.multiplyMatrices(camera.projectionMatrix, camera.matrixWorldInverse);
      frus.setFromProjectionMatrix(pmx);
      cpos.setFromMatrixPosition(camera.matrixWorld);
      const far = scene.fog ? scene.fog.far * 0.98 : 1e9, lo = Math.min(dA, dB), hi = Math.max(dA, dB), q = P3();
      for (let d = lo; d < hi + 9.9; d += 10) {
        at(L, Math.min(d, hi), q);
        if (Math.hypot(q[0] - cpos.x, q[1] - cpos.y, q[2] - cpos.z) > far) continue;
        sph.center.set(q[0], q[1] + 2, q[2]);
        sph.radius = 7;
        if (frus.intersectsSphere(sph)) return true;
      }
      return false;
    }
    // 踏切が走る道のどこにあるか(ルートの線から 9m 以内を通る所。何度も通るなら全部)
    function routeAlongs(xg) {
      const out = [], cx = Math.floor(xg.x / 50), cz = Math.floor(xg.z / 50), seen = new Set();
      for (let i = cx - 1; i <= cx + 1; i++)
        for (let j = cz - 1; j <= cz + 1; j++)
          for (const s of route.grid.get(gk(i, j)) || []) {
            if (seen.has(s)) continue;
            seen.add(s);
            const a = route.xy[s], b = route.xy[s + 1], vx = b[0] - a[0], vz = b[1] - a[1], l2 = vx * vx + vz * vz;
            const t = l2 ? Math.max(0, Math.min(1, ((xg.x - a[0]) * vx + (xg.z - a[1]) * vz) / l2)) : 0;
            const d = Math.hypot(xg.x - a[0] - vx * t, xg.z - a[1] - vz * t);
            if (d < 9) out.push([route.cum[s] + t * (route.cum[s + 1] - route.cum[s]), d]);
          }
      out.sort((p, q) => p[0] - q[0]);
      const al = [];
      for (const [a, d] of out) {
        const l = al[al.length - 1];
        if (l && a - l[0] < 30) {
          if (d < l[1]) (l[0] = a), (l[1] = d);
        } else al.push([a, d]);
      }
      return al.map((q) => q[0]);
    }

    // ---- 区画の通り道を、区画をまたいでつなぐ ----
    function rebuild() {
      const runs = [];
      xgs = [];
      for (const t of tiles.values()) {
        const r = t.state === "ok" && t.group && t.group.userData.rail;
        if (!r) continue;
        for (const q of r.runs) if (q.length > 1) runs.push(q);
        for (const x of r.xgs) {
          if (!x.al) x.al = routeAlongs(x);
          if (!x.st) x.st = { on: false, ta: 0, gate: 0, lit: -1, shown: 0 };
          xgs.push(x);
        }
      }
      const ch = runs.map((r) => r.slice());
      const endT = (c, last) => {
        const a = last ? c[c.length - 2] : c[1], b = last ? c[c.length - 1] : c[0], l = Math.hypot(b[0] - a[0], b[2] - a[2]) || 1;
        return [(b[0] - a[0]) / l, (b[2] - a[2]) / l]; // はしの外向き
      };
      for (let merged = true; merged; ) {
        merged = false;
        for (let i = 0; i < ch.length && !merged; i++)
          for (let j = 0; j < ch.length && !merged; j++) {
            if (i === j) continue;
            for (let k = 0; k < 4 && !merged; k++) {
              const e = k & 1 ? ch[i][0] : ch[i][ch[i].length - 1], s = k & 2 ? ch[j][ch[j].length - 1] : ch[j][0];
              if (Math.abs(e[1] - s[1]) > 1.2 || (e[0] - s[0]) ** 2 + (e[2] - s[2]) ** 2 > 2.8 * 2.8) continue;
              const a = k & 1 ? ch[i].slice().reverse() : ch[i], b = k & 2 ? ch[j].slice().reverse() : ch[j];
              const ta = endT(a, true), tb = endT(b, false);
              if (ta[0] * -tb[0] + ta[1] * -tb[1] < 0.8) continue;
              ch[i] = a.concat(Math.hypot(e[0] - s[0], e[2] - s[2]) < 0.4 ? b.slice(1) : b);
              ch.splice(j, 1);
              merged = true;
            }
          }
      }
      const old = lines;
      lines = [];
      for (const p of ch) {
        const cum = [0];
        for (let i = 1; i < p.length; i++) cum.push(cum[i - 1] + Math.hypot(p[i][0] - p[i - 1][0], p[i][2] - p[i - 1][2]));
        const len = cum[cum.length - 1];
        if (len < 200) continue;
        const L = { p, cum, len, xs: [], trains: [], pref: 0, next: 0, lastDir: rnd() < 0.5 ? 1 : -1 };
        L.e0 = endExt(p, false);
        L.e1 = endExt(p, true);
        lines.push(L);
      }
      // 複線: となりの線が進む向きの右にあれば、この線は「前へ」(日本の鉄道は左側を走る)
      for (const L of lines) {
        const m = at(L, L.len / 2, P3()), t = tanOf(L, L.len / 2);
        for (const O of lines) {
          if (O === L) continue;
          const [od, dd] = proj(O, m[0], m[2]);
          if (dd < 2.5 || dd > 6.5) continue;
          const ot = tanOf(O, od);
          if (Math.abs(ot[0] * t[0] + ot[1] * t[1]) < 0.9) continue;
          const q = at(O, od, P3());
          L.pref = (q[0] - m[0]) * -t[1] + (q[2] - m[2]) * t[0] > 0 ? 1 : -1;
          break;
        }
        // 前の線の予定を引き継ぐ(区画が増えるたびに作り直すので)
        let got = null;
        for (const O of old) {
          const q = at(O, O.len / 2, P3());
          if (proj(L, q[0], q[2])[1] < 2) {
            got = O;
            break;
          }
        }
        if (got) (L.next = got.next), (L.lastDir = got.lastDir);
        else L.next = (sim ? sim.t : 0) + 4 + rnd() * 16;
        // 線を通る踏切
        for (const xg of xgs) {
          const [d, dd] = proj(L, xg.x, xg.z);
          if (dd < 6 && d > 5 && d < L.len - 5 && Math.abs(at(L, d, P3())[1] - Terrain.h0(xg.x, xg.z)) < 2.5) L.xs.push({ xg, d, hl: xg.hl + 0.8 });
        }
        L.xs.sort((a, b) => a.d - b.d);
        // 走る道に重なる所(bad)。線の上か、はしのすぐ先にあれば、この線には電車を出さない(off)
        L.bad = [];
        for (let i = 0, d = 0; d < L.len; d += 4) {
          while (i + 2 < L.p.length && L.cum[i + 1] < d) i++;
          const a = L.p[i], b = L.p[i + 1], f = (d - L.cum[i]) / (L.cum[i + 1] - L.cum[i] || 1);
          if (onRoad(a[0] + (b[0] - a[0]) * f, a[1] + (b[1] - a[1]) * f, a[2] + (b[2] - a[2]) * f) && !L.xs.some((x) => x.xg.al.length && Math.abs(x.d - d) < x.hl + 24)) L.bad.push(d);
        }
        L.off = L.bad.length > 0;
        for (const [E, k] of [[L.e0, -1], [L.e1, 1]])
          if (E && E.lim < Infinity) {
            L.bad.push(k < 0 ? -E.lim : L.len + E.lim);
            if (E.lim < CLEAR) L.off = true;
          }
      }
      // 走っている電車は、新しい線へ乗りかえる
      const keep = [];
      for (const tr of trains) {
        const h = at(tr.L, tr.d, P3()), t0 = tanOf(tr.L, tr.d);
        let moved = false;
        for (const L of lines) {
          const [d, dd] = projX(L, h[0], h[2]);
          if (dd > 1.5 || Math.abs(at(L, d, P3())[1] - h[1]) > 1.5) continue;
          const t = tanOf(L, d);
          tr.dir = t[0] * t0[0] + t[1] * t0[1] > 0 ? tr.dir : -tr.dir;
          tr.L = L;
          tr.d = d;
          L.trains.push(tr);
          moved = true;
          break;
        }
        // 乗りかえる線がない(区画が消えた): 消えた線の形のまま走らせ、見えない所で消す(急に消さない)
        if (!moved && !tr.lost) (tr.lost = true), stat.lost++;
        keep.push(tr);
      }
      trains = keep;
      stat.lines = lines.length;
      stat.xgs = xgs.length;
      stat.routeX = xgs.filter((x) => x.al.length).length;
    }

    // ---- 時間の見積もり ----
    // 今の速さ v から、決めた速さ vc まで 0.7m/s² で加速して、D m 進む時間
    function tTo(D, v, vc) {
      if (D <= 0) return 0;
      if (v >= vc) return D / Math.max(1, vc);
      const A = 0.7, dA = (vc * vc - v * v) / (2 * A);
      if (D <= dA) return (-v + Math.sqrt(v * v + 2 * A * D)) / A;
      return (vc - v) / A + (D - dA) / vc;
    }
    // 自転車が D m 進むいちばん短い時間(1m/s² で加速しつづけると見る。実際より早めに見積もる)
    const tKin = (D, v) => (D <= 0 ? 0 : -v + Math.sqrt(v * v + 2 * D));
    // 踏切が、時間 t0〜t1(秒・今から)のあいだ、主人公・ライバル・街の人や車に使われないか
    function freeAt(xg, t0, t1) {
      const s = sim;
      if (!xg.al.length || !s) return true;
      for (const A of xg.al) {
        if (!s.done)
          for (const [a, v] of [
            [s.along, s.v],
            [s.rAlong, s.rV],
          ]) {
            const dist = A - a;
            if (dist < -ZONE || a >= route.length - 0.5) continue;
            const tmin = tKin(dist - ZONE, v), tmax = (dist + ZONE) / Math.max(0.8, v * 0.5);
            if (t1 >= tmin && t0 <= tmax) return false;
          }
        // 踏切の上にいる人や車(渡りきるまで)
        // (止まって待っている所は 9m 手前なので、入らない)
        if (t0 < 12) for (const e of Traffic.list()) if (Math.abs(e.along - A) < 7) return false;
      }
      return true;
    }

    // ---- 形(最初に1回だけ) ----
    function build() {
      if (M) return M;
      const THREE = T();
      const parts = { body: [], win: [], cab: [], lamp: [], panto: [] };
      const box = (k, w, h, d, x, y, z, c, rz = 0) => parts[k].push({ g: new THREE.BoxGeometry(w, h, d), m: new THREE.Matrix4().compose(new THREE.Vector3(x, y, z), new THREE.Quaternion().setFromEuler(new THREE.Euler(0, 0, rz)), new THREE.Vector3(1, 1, 1)), c });
      const SILVER = 0xc6cbd1, ROOF = 0x8d949b, BAND = 0x2f8a86, DARK = 0x26282c, DOOR = 0xb4bac1, GANG = 0x3b3d42;
      const H = CL / 2;
      // 車体(銀色)・屋根・帯(窓の上と下)・ドア(片側4つ)・床下の機器・台車と車輪・つなぎ目のほろ
      box("body", CL, 2.55, 2.9, 0, 2.275, 0, SILVER);
      box("body", CL - 0.1, 0.1, 2.76, 0, 3.6, 0, ROOF);
      box("body", CL - 0.3, 0.12, 2.4, 0, 3.7, 0, ROOF);
      for (const x of [-5.2, 5.2]) box("body", 2.4, 0.3, 1.3, x, 3.85, 0, 0x7d848b); // 屋根の冷房
      box("body", CL + 0.02, 0.2, 2.92, 0, 3.12, 0, BAND);
      box("body", CL + 0.02, 0.1, 2.92, 0, 1.72, 0, BAND);
      for (const x of [-7.2, -2.4, 2.4, 7.2]) for (const z of [1.466, -1.466]) box("body", 1.3, 1.9, 0.03, x, 2.1, z, DOOR);
      box("body", 15, 0.45, 2.3, 0, 0.8, 0, DARK);
      for (const x of [-BOG, BOG]) {
        box("body", 2.6, 0.32, 2.0, x, 0.62, 0, DARK);
        for (const ax of [-1.05, 1.05])
          for (const z of [0.62, -0.62]) {
            const g = new THREE.CylinderGeometry(0.43, 0.43, 0.12, 12);
            parts.body.push({ g, m: new THREE.Matrix4().compose(new THREE.Vector3(x + ax, 0.43, z), new THREE.Quaternion().setFromEuler(new THREE.Euler(Math.PI / 2, 0, 0)), new THREE.Vector3(1, 1, 1)), c: 0x1c1d20 });
          }
      }
      for (const x of [-H - 0.12, H + 0.12]) box("body", 0.26, 1.95, 1.1, x, 2.1, 0, GANG);
      // 窓(夜は中の明かりで光る)
      for (const [x, w] of [[0, 3.4], [-4.8, 3.2], [4.8, 3.2], [-9.05, 0.8], [9.05, 0.8]]) for (const z of [1.463, -1.463]) box("win", w, 0.88, 0.03, x, 2.42, z);
      for (const x of [-7.2, -2.4, 2.4, 7.2]) for (const dx of [-0.33, 0.33]) for (const z of [1.484, -1.484]) box("win", 0.42, 0.85, 0.02, x + dx, 2.5, z);
      for (const x of [-H - 0.006, H + 0.006]) for (const z of [0.95, -0.95]) box("win", 0.02, 0.75, 0.45, x, 2.5, z);
      // 運転台の顔(車体の +x のはし): 黒い窓まわり・帯・行き先の表示
      box("cab", 0.24, 2.5, 2.88, H + 0.12, 2.27, 0, SILVER);
      box("cab", 0.06, 1.05, 2.6, H + 0.25, 2.55, 0, 0x14171b);
      box("cab", 0.06, 0.22, 2.9, H + 0.25, 1.74, 0, BAND);
      box("cab", 0.07, 0.24, 1.0, H + 0.26, 3.22, 0, 0x101317);
      box("cab", 0.08, 0.42, 2.0, H + 0.2, 0.95, 0, DARK); // 下のスカート
      // ライト(前は白、後ろは赤。色は置き場所ごと)
      for (const z of [1.0, -1.0]) box("lamp", 0.04, 0.15, 0.36, H + 0.29, 1.42, z);
      // パンタグラフ(ひし形ではなく、くの字の1本腕)
      box("panto", 1.3, 0.12, 1.1, 0, 3.82, 0, DARK);
      const arm = (x0, y0, x1, y1) => box("panto", Math.hypot(x1 - x0, y1 - y0), 0.07, 0.07, (x0 + x1) / 2, (y0 + y1) / 2, 0, 0x4a4d52, Math.atan2(y1 - y0, x1 - x0));
      for (const z of [0.3, -0.3]) parts.panto.push({ g: new THREE.BoxGeometry(1.2, 0.06, 0.06), m: new THREE.Matrix4().compose(new THREE.Vector3(-0.05, 4.13, z), new THREE.Quaternion().setFromEuler(new THREE.Euler(0, 0, Math.atan2(0.5, 1.15))), new THREE.Vector3(1, 1, 1)), c: 0x4a4d52 });
      arm(0.55, 4.38, -0.35, 4.86);
      box("panto", 0.22, 0.06, 1.9, -0.38, 4.9, 0, 0x2c2e32);
      const merge = (list) => {
        const pos = [], nor = [], col = [], cc = new THREE.Color();
        for (const q of list) {
          const g = q.g.toNonIndexed().applyMatrix4(q.m), a = g.attributes.position, n = g.attributes.normal;
          cc.set(q.c == null ? 0xffffff : q.c).convertSRGBToLinear();
          for (let i = 0; i < a.count; i++) pos.push(a.getX(i), a.getY(i), a.getZ(i)), nor.push(n.getX(i), n.getY(i), n.getZ(i)), col.push(cc.r, cc.g, cc.b);
          g.dispose();
          q.g.dispose();
        }
        const out = new THREE.BufferGeometry();
        out.setAttribute("position", new THREE.Float32BufferAttribute(pos, 3));
        out.setAttribute("normal", new THREE.Float32BufferAttribute(nor, 3));
        out.setAttribute("color", new THREE.Float32BufferAttribute(col, 3));
        return out;
      };
      const metal = new THREE.MeshPhongMaterial({ vertexColors: true, shininess: 60, specular: 0x4a4a4a });
      const win = new THREE.MeshLambertMaterial({ color: 0x232c34, emissive: 0x000000 });
      const lamp = new THREE.MeshBasicMaterial({ color: 0xffffff, toneMapped: false });
      for (const m of [metal, win, lamp]) m.userData.noPv = true;
      const mk = (geo, mat, n, sh) => {
        const im = new THREE.InstancedMesh(geo, mat, n);
        im.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
        im.count = 0;
        im.visible = false;
        im.frustumCulled = false; // 置き場所は毎コマ変わる(形のまわりの球では、見えるかを決められない)
        im.castShadow = sh;
        im.receiveShadow = true;
        im.userData.train = true;
        scene.add(im);
        return im;
      };
      const n = MAXT * NC;
      M = {
        body: mk(merge(parts.body), metal, n, true),
        win: mk(merge(parts.win), win, n, false),
        cab: mk(merge(parts.cab), metal, MAXT * 2, true),
        lamp: mk(merge(parts.lamp), lamp, MAXT * 2, false),
        panto: mk(merge(parts.panto), metal, MAXT * 2, false),
        winMat: win,
      };
      M.lamp.setColorAt(0, new THREE.Color(1, 1, 1));
      return M;
    }

    // ---- 電車を出す ----
    function trySpawn(L, t) {
      const dir = L.pref || -L.lastDir;
      if (L.off || trains.length >= MAXT) return false;
      // 単線で向こうから来る電車がいる・同じ向きの前の電車がまだ近い
      for (const o of L.trains) {
        if (o.dir !== dir) return false;
        if ((dir > 0 ? o.d - o.len : L.len - (o.d + o.len)) < 400) return false;
      }
      const vc = (60 + rnd() * 30) / 3.6;
      // 線のはしより14秒ぶん手前から走らせる(線のはしのすぐ先に踏切があっても、遮断かんが下りきってから着く)
      let d0 = dir > 0 ? -ALARM * vc : L.len + ALARM * vc;
      // 出す所がカメラに写るなら、線のはしの先のもっと遠くから出す(それでも写るなら、あとで出す)
      for (let k = 0; seen(L, d0, d0 - dir * NC * PITCH); k++) {
        if (k >= 24) return false;
        d0 -= dir * 50;
        if (!k) stat.farSpawn++;
      }
      for (const c of L.bad) if (dir * (c - d0) > -NC * PITCH - 10 && dir * (c - d0) < dir * ((dir > 0 ? 0 : L.len) - d0)) return false; // 出す所から線のはしまでの間に、走る道がある
      // 走る道を横切る踏切を、二人が通る時間と重ならないか(重なるなら、少し待ってから出す)
      for (const x of L.xs) {
        if (!x.xg.al.length) continue;
        const dIn = dir > 0 ? x.d - x.hl - d0 : d0 - (x.d + x.hl);
        const tIn = dIn / vc, tOut = (dIn + 2 * x.hl + NC * PITCH) / vc;
        if (!freeAt(x.xg, tIn - ALARM - 1, tOut + UP + 1.5)) return null;
      }
      const tr = { L, dir, d: d0, v: vc, vc, len: NC * PITCH - 0.5, go: new Set(), forced: new Set(), hitHd: null, id: ++stat.spawned };
      trains.push(tr);
      L.trains.push(tr);
      L.lastDir = dir;
      return true;
    }

    const OFF = [0.11, 0.015, 0.01], ON = [1, 0.025, 0.012]; // 色は linear(画面では 消えている = 暗い赤、点いている = 強い赤)
    let c3 = null, mA = null, mB = null, mC = null, qa = null, vA = null, eu = null, one = null;
    function setGate(xg) {
      const st = xg.st, arm = xg.arm;
      if (!arm || !xg.gates.length || Math.abs(st.gate - st.shown) < 1e-4) return;
      st.shown = st.gate;
      const g0 = st.gate, th = (g0 * g0 * (3 - 2 * g0)) * 1.52;
      for (const g of xg.gates) {
        mA.makeTranslation(g.x, g.y + 0.84, g.z).multiply(mB.makeRotationY(g.ang)).multiply(mB.makeRotationZ(-g.k * th)).multiply(mB.makeTranslation(0, -0.84, 0));
        arm.setMatrixAt(g.i, mA);
      }
      arm.instanceMatrix.needsUpdate = true;
    }
    function setLamps(xg, ph) {
      // ph: 0 = 消えている、1 = 左が点く、2 = 右が点く
      const st = xg.st, lens = xg.lens;
      if (!lens || st.lit === ph || !xg.posts.length) return;
      st.lit = ph;
      for (const i of xg.posts)
        for (const s of [0, 1]) {
          const c = ph && ph - 1 === s ? ON : OFF;
          lens.setColorAt(2 * i + s, c3.setRGB(c[0], c[1], c[2]));
        }
      lens.instanceColor.needsUpdate = true;
    }

    function update(dt) {
      const s = sim;
      if (!s || !route || !scene) return;
      const THREE = T();
      // 新しく走りはじめた(ルートが変わった・場面を作り直した)
      if (route !== lastRoute) (lastRoute = route), (lines = []), (xgs = []), (trains = []), (sigKey = ""), (scanT = 9), extCache.clear(), Object.assign(stat, STAT0);
      if (M && M.body.parent !== scene) for (const k of ["body", "win", "cab", "lamp", "panto"]) scene.add(M[k]);
      if (!c3) (c3 = new THREE.Color()), (mA = new THREE.Matrix4()), (mB = new THREE.Matrix4()), (mC = new THREE.Matrix4()), (qa = new THREE.Quaternion()), (vA = new THREE.Vector3()), (eu = new THREE.Euler(0, 0, 0, "YZX")), (one = new THREE.Vector3(1, 1, 1));
      // 区画が増えた・減ったら、線をつなぎ直す(1秒に1回だけ調べる)
      if ((scanT += Math.max(dt, 0.016)) > 1) {
        scanT = 0;
        let k = "";
        for (const [key, t] of tiles) if (t.state === "ok" && t.group && t.group.userData.rail) k += key + ",";
        if (k !== sigKey) (sigKey = k), rebuild();
      }
      const t = s.t;
      if (dt > 0) {
        for (const xg of xgs) xg.need = false;
        // 出す
        for (const L of lines) {
          if (t < L.next) continue;
          const r = trySpawn(L, t);
          if (r === null) {
            // 二人と重なる: 4秒あとにもう一度。1分待っても出せなければ、この電車はやめる
            if (!L.wait) L.wait = t;
            if (t - L.wait > 60) (L.wait = 0), (L.next = t + 40 + rnd() * 50), stat.skipped++;
            else (L.next = t + 4), stat.delayed++;
          } else {
            L.wait = 0;
            L.next = t + (r ? 40 + rnd() * 50 : 6);
          }
        }
        // 進める
        for (let i = trains.length - 1; i >= 0; i--) {
          const tr = trains[i], L = tr.L;
          let vt = tr.vc;
          // 前の電車(同じ線・同じ向き)に近づきすぎない
          for (const o of L.trains) {
            if (o === tr || o.dir !== tr.dir) continue;
            const gap = tr.dir * (o.d - o.dir * o.len - tr.d);
            if (gap > 0) vt = Math.min(vt, Math.sqrt(2 * 0.9 * Math.max(0, gap - 80)));
          }
          tr.hold = null;
          // 走る道に重なる所の手前で止まる(線をつなぎ直して、先に道があるとわかったとき。写らなくなったら消える)
          for (const c of L.bad) {
            const g = tr.dir * (c - tr.d) - 8;
            if (g > -8) vt = Math.min(vt, Math.sqrt(2 * 0.9 * Math.max(0, g)));
            if (g > -8 && g < 2) tr.lost = true;
          }
          for (const x of L.xs) {
            const entry = tr.dir > 0 ? x.d - x.hl : x.d + x.hl, dIn = tr.dir * (entry - tr.d), dOut = dIn + 2 * x.hl + tr.len;
            if (dOut < 0) continue;
            if (dIn <= 0) {
              x.xg.need = true; // 踏切の上
              continue;
            }
            const tIn = tTo(dIn, tr.v, tr.vc), tOut = tTo(dOut, tr.v, tr.vc);
            if (!tr.go.has(x.xg)) {
              const ok = freeAt(x.xg, tIn - ALARM - 1, tOut + UP + 1.5), stopD = dIn - 30;
              if (!ok && stopD > 0 && (tr.v * tr.v) / (2 * stopD) < 1.3) {
                // 踏切の手前(30m)の信号で止まって待つ
                vt = Math.min(vt, Math.sqrt(2 * 0.9 * stopD));
                if (!tr.held) (tr.held = true), stat.held++;
                tr.hold = x;
                break;
              }
              if (!ok && !tr.forced.has(x.xg)) tr.forced.add(x.xg), stat.forced++;
              if (tIn <= ALARM) tr.go.add(x.xg); // 警報機が鳴りはじめたら、もう止まらない
            }
            if (tIn <= ALARM) x.xg.need = true;
          }
          if (!tr.hold) tr.held = false;
          if (tr.v < vt) tr.v = Math.min(vt, tr.v + 0.7 * dt);
          else tr.v = Math.max(vt, tr.v - 1.5 * dt);
          tr.d += tr.dir * tr.v * dt;
          // 消す: 線のはしを過ぎきって、カメラに写らなくなったら(線のはしの先の終わりまで来たら、必ず)。
          // 乗りかえる線がなくなった電車は、写らなくなったらすぐ
          const tail = tr.d - tr.dir * tr.len, past = tr.dir > 0 ? tail - L.len : -tail;
          if (past > EXT - 5 || ((past > 0 || tr.lost) && !seen(L, tail, tr.d))) {
            stat.despawn++;
            trains.splice(i, 1);
            const li = L.trains.indexOf(tr);
            if (li >= 0) L.trains.splice(li, 1);
          }
        }
      }
      // 踏切: 警報機と遮断かん(止めている間は、そのまま)
      if (dt > 0)
      for (const xg of xgs) {
        const st = xg.st;
        if (xg.need) {
          if (!st.on) (st.on = true), (st.ta = 0);
          st.ta += dt;
        } else st.on = false;
        const want = st.on && st.ta > DROP ? 1 : 0;
        st.gate += Math.max(-dt / UP, Math.min(dt / MOVE, want - st.gate));
        setGate(xg);
        setLamps(xg, st.on ? (Math.floor(t / 0.6) & 1) + 1 : 0);
      }
      // 確かめ: 電車が踏切の上にいるとき、二人がどれだけ離れているか。警報機が鳴っている踏切を通ったか
      for (const L of lines)
        for (const x of L.xs) {
          if (!x.xg.al.length) continue;
          let occ = false;
          for (const tr of L.trains) {
            const hd = tr.dir * tr.d, lo = tr.dir * (x.d - tr.dir * x.hl), hi = tr.dir * (x.d + tr.dir * x.hl);
            if (hd >= Math.min(lo, hi) && hd - tr.len <= Math.max(lo, hi)) {
              occ = true;
              if (!tr.passed) tr.passed = new Set();
              if (!tr.passed.has(x.xg)) tr.passed.add(x.xg), stat.passes++;
            }
          }
          if (!occ) continue;
          for (const A of x.xg.al) {
            stat.minGap = Math.min(stat.minGap, Math.abs(s.along - A));
            stat.minRival = Math.min(stat.minRival, Math.abs(s.rAlong - A));
            for (const e of Traffic.list()) if (Math.abs(e.along - A) < 4) stat.trafficIn++;
          }
        }
      for (const xg of xgs) if ((xg.st.on || xg.st.gate > 0.01) && xg.al.some((A) => Math.abs(s.along - A) < ZONE || Math.abs(s.rAlong - A) < ZONE)) stat.underAlarm++;
      draw();
    }

    function draw() {
      if (!trains.length && !M) return;
      const m = build();
      const night = timeMode === "night" ? 1 : timeMode === "dusk" ? 0.55 : 0;
      if (lastTod !== timeMode) {
        lastTod = timeMode;
        m.winMat.emissive.setRGB(1, 0.92, 0.75).multiplyScalar(night ? 0.85 * night : 0.05);
        m.winMat.color.set(night ? 0x5a5040 : 0x232c34);
      }
      let nc = 0, ne = 0, np = 0;
      const pa = P3(), pb = P3();
      for (const tr of trains) {
        const L = tr.L;
        for (let k = 0; k < NC; k++) {
          const dc = tr.d - tr.dir * (k * PITCH + CL / 2);
          // 後ろの車両は、運転台が後ろを向くように逆向きに置く
          const fw = k === NC - 1 ? -tr.dir : tr.dir;
          at(L, dc + fw * BOG, pa);
          at(L, dc - fw * BOG, pb);
          const fx = pa[0] - pb[0], fy = pa[1] - pb[1], fz = pa[2] - pb[2], hl = Math.hypot(fx, fz) || 1;
          eu.set(0, Math.atan2(-fz, fx), Math.atan2(fy, hl));
          mA.compose(vA.set((pa[0] + pb[0]) / 2, (pa[1] + pb[1]) / 2, (pa[2] + pb[2]) / 2), qa.setFromEuler(eu), one);
          m.body.setMatrixAt(nc, mA);
          m.win.setMatrixAt(nc, mA);
          nc++;
          if (k === 0 || k === NC - 1) {
            m.cab.setMatrixAt(ne, mA);
            m.lamp.setMatrixAt(ne, mA);
            m.lamp.setColorAt(ne, k === 0 ? c3.setRGB(1.6, 1.55, 1.35) : c3.setRGB(1.4, 0.05, 0.03));
            ne++;
          }
          if (k === 1 || k === NC - 2) m.panto.setMatrixAt(np++, mA);
        }
      }
      for (const [im, n] of [
        [m.body, nc],
        [m.win, nc],
        [m.cab, ne],
        [m.lamp, ne],
        [m.panto, np],
      ]) {
        im.count = n;
        im.visible = n > 0;
        if (n) im.instanceMatrix.needsUpdate = true;
      }
      if (ne && m.lamp.instanceColor) m.lamp.instanceColor.needsUpdate = true;
    }

    // 街の車・人: 警報機が鳴っている(遮断かんが上がりきっていない)踏切の手前 9m で止まる
    function limit(along, dir, v) {
      for (const xg of xgs) {
        const st = xg.st;
        if (!(st.on || st.gate > 0.02) || !xg.al.length) continue;
        for (const A of xg.al) {
          const d = dir > 0 ? A - 9 - along : along - (A + 9);
          if (d < -1 || d > 70) continue;
          v = Math.min(v, d <= 0.3 ? 0 : Math.sqrt(5 * Math.max(0, d)));
        }
      }
      return v;
    }

    // 音のための情報(RideAudio へ渡す): いちばん近い鳴っている踏切と、いちばん近い電車。
    // hits: 自分のいちばん近くのレールの継ぎ目を、車輪が通る時刻(秒・今から)。「ガタンゴトン」
    function sound(px, pz, fx, fz, look, sx) {
      const out = { xing: null, train: null };
      for (const xg of xgs) {
        if (!xg.st.on) continue;
        const rx = xg.x - px, rz = xg.z - pz, d = Math.hypot(rx, rz);
        if (d < 400 && (!out.xing || d < out.xing.d)) out.xing = { d, pan: (rz * fx - rx * fz) / (d + 3) };
      }
      let best = null;
      const q = P3();
      for (const tr of trains) {
        const L = tr.L;
        // 先頭が、聞こえる範囲(320m)に電車の長さを足した分より遠ければ、電車のどこも聞こえない
        at(L, tr.d, q);
        if (Math.hypot(q[0] - px, q[2] - pz) > 330 + tr.len) continue;
        const [J] = proj(L, px, pz), hd = tr.dir * tr.d;
        // 電車の上で、自分にいちばん近い所
        const lo = Math.min(tr.d, tr.d - tr.dir * tr.len), hi = Math.max(tr.d, tr.d - tr.dir * tr.len);
        at(L, Math.max(lo, Math.min(hi, J)), q);
        const rx = q[0] - px, rz = q[2] - pz, d = Math.hypot(rx, rz);
        if (d > 320 || (best && d >= best.d)) continue;
        at(L, J, q);
        best = { tr, d, pan: (rz * fx - rx * fz) / (d + 3), v: tr.v, dj: Math.hypot(q[0] - px, q[2] - pz), J, hd };
      }
      for (const tr of trains) if (!best || best.tr !== tr) tr.hitHd = null;
      if (best) {
        const { tr, J, hd } = best, hits = [], ahead = hd + tr.v * look * sx;
        if (tr.hitHd == null || tr.hitHd < hd - 5 || tr.hitHd > ahead + 5) tr.hitHd = hd;
        if (tr.v > 1)
          for (let k = 0; k < NC; k++)
            for (const o of [1.8, 3.9, 15.6, 17.7]) {
              const h = tr.dir * J + k * PITCH + o; // この車輪が継ぎ目を通るときの、先頭の位置
              if (h > tr.hitHd && h <= ahead) hits.push((h - hd) / tr.v / sx);
            }
        tr.hitHd = ahead;
        out.train = { d: best.d, pan: best.pan, v: best.v, dj: best.dj, hits };
      }
      return out;
    }

    // 試験用: 踏切 i を通る電車を、t 秒後に踏切に着くように出す(二人との約束は守る)
    function testSpawn(i, inSec) {
      const xg = xgs[i];
      if (!xg) return null;
      const L = lines.find((l) => l.xs.some((x) => x.xg === xg));
      if (!L) return null;
      const x = L.xs.find((q) => q.xg === xg), dir = L.pref || 1, vc = 75 / 3.6;
      const d0 = x.d - dir * (x.hl + vc * inSec);
      const tr = { L, dir, d: d0, v: vc, vc, len: NC * PITCH - 0.5, go: new Set(), forced: new Set(), hitHd: null, id: ++stat.spawned };
      trains.push(tr);
      L.trains.push(tr);
      return { id: tr.id, d0, len: L.len, x: x.d };
    }
    return {
      update,
      limit,
      sound,
      stat,
      prep: () => void build(), // 走り出す前に呼ぶ(電車の形を先に作っておく)
      list: () => trains,
      lines: () => lines,
      xings: () => xgs,
      testSpawn,
      debug: () => ({ ...stat, trains: trains.map((tr) => ({ id: tr.id, d: Math.round(tr.d), dir: tr.dir, v: +tr.v.toFixed(1), len: Math.round(tr.L.len), hold: !!tr.hold })), xs: xgs.filter((x) => x.al.length).map((x) => ({ x: Math.round(x.x), z: Math.round(x.z), al: x.al.map(Math.round), on: x.st.on, gate: +x.st.gate.toFixed(2), posts: x.posts.length, gates: x.gates.length })) }),
    };
  })();

  // ---------- 道の上の人と車: 後ろから来る車・対向車・歩行者・ほかの自転車 ----------
  // 自分の前後(後ろ60m〜前250m)にだけ置く。道の幅(Roads で測った値)で、車が通れる道か・車線の位置を決める。
  // 車に近くで抜かれたら「ヒヤリ」、人や自転車を抜いたら「抜いた人」、近くをすり抜けたら「すり抜け」。
  const Traffic = (() => {
    const list = [];
    let tpl = null, score = 0, passed = 0, spawnT = 0, seed = 1;
    const rnd = () => ((seed = (seed * 16807) % 2147483647) / 2147483647);
    const KM = 1 / 3.6;
    // 形をいくつか1つにまとめる(描く回数を減らす)。parts: [{ geo, m(置き場所), c(色) }]
    function merge(parts) {
      const THREE = T();
      const pos = [], nor = [], col = [];
      const cc = new THREE.Color();
      for (const pt of parts) {
        const g = pt.geo.index ? pt.geo.toNonIndexed() : pt.geo.clone();
        if (pt.m) g.applyMatrix4(pt.m);
        const a = g.attributes.position, n = g.attributes.normal;
        cc.set(pt.c == null ? 0xffffff : pt.c).convertSRGBToLinear(); // 色は画面用の値なので、光の計算用に直す(直さないと白っぽくなる)
        for (let k = 0; k < a.count; k++) {
          pos.push(a.getX(k), a.getY(k), a.getZ(k));
          nor.push(n.getX(k), n.getY(k), n.getZ(k));
          col.push(cc.r, cc.g, cc.b);
        }
        g.dispose();
      }
      const out = new THREE.BufferGeometry();
      out.setAttribute("position", new THREE.Float32BufferAttribute(pos, 3));
      out.setAttribute("normal", new THREE.Float32BufferAttribute(nor, 3));
      out.setAttribute("color", new THREE.Float32BufferAttribute(col, 3));
      return out;
    }
    function templates() {
      if (tpl) return tpl;
      const THREE = T();
      Crowd.load(); // 本物の人体モデル(届くまでは、下の簡単な形を使う)
      const M4 = (x, y, z, rx, ry, rz, sx, sy, sz) => new THREE.Matrix4().compose(new THREE.Vector3(x, y, z), new THREE.Quaternion().setFromEuler(new THREE.Euler(rx || 0, ry || 0, rz || 0)), new THREE.Vector3(sx || 1, sy || sx || 1, sz || sx || 1));
      // 材質: 塗装(つやがあって空が映る)・ガラス(暗くてよく映る)・つやなし(タイヤ・ライトなど、そのままの色)
      const paint = new THREE.MeshPhysicalMaterial({ vertexColors: true, metalness: 0.45, roughness: 0.42, envMapIntensity: 0.9, clearcoat: 1, clearcoatRoughness: 0.06 }); // つやのある上塗り
      const glassM = new THREE.MeshStandardMaterial({ color: 0x0d141b, metalness: 0.85, roughness: 0.06, envMapIntensity: 1.6 });
      const flat = new THREE.MeshBasicMaterial({ vertexColors: true });
      const cloth = new THREE.MeshLambertMaterial({ vertexColors: true });
      // 乗用車のガラス: 中が見える、うすい色つき。空やまわりが映る
      const glass2 = new THREE.MeshStandardMaterial({ color: 0x1a2630, metalness: 0.6, roughness: 0.05, envMapIntensity: 1.5, transparent: true, opacity: 0.62, depthWrite: false });
      // ヘッドライトが路面を照らす光(夕方と夜)。左右2つのライトから前へ、遠いほど広く・弱く。ふちへ向かって自然に消える
      // (前は、幅3.4mの板のふちでまだ明るく、道に四角い光の板が置いてあるように見えた)。アスファルトの粒も一緒に照らす。
      // uv = 車の先端から前へ・左右の位置(m)。uv.x = -9 の点は、ランプそのものの光(色は点の色)
      const beamG = new THREE.PlaneGeometry(15, 9, 5, 2);
      beamG.rotateX(-Math.PI / 2);
      beamG.translate(7.5, 0, 0);
      {
        const p = beamG.attributes.position, u = beamG.attributes.uv;
        for (let i = 0; i < p.count; i++) u.setXY(i, p.getX(i), p.getZ(i));
        beamG.setAttribute("color", new THREE.BufferAttribute(new Float32Array(p.count * 3).fill(1), 3));
      }
      const beamM = new THREE.MeshBasicMaterial({ vertexColors: true, transparent: true, depthWrite: false, blending: THREE.AdditiveBlending, polygonOffset: true, polygonOffsetFactor: -5, polygonOffsetUnits: -8 });
      beamM.onBeforeCompile = (sh) => {
        sh.uniforms.uAsph = { value: Roads.groundTex().asph };
        sh.vertexShader = "varying vec2 vBm;\nvarying vec2 vBp;\n" + sh.vertexShader.replace("#include <begin_vertex>", "#include <begin_vertex>\n vBm = uv;\n vBp = (modelMatrix * vec4(position, 1.0)).xz;");
        sh.fragmentShader = "varying vec2 vBm;\nvarying vec2 vBp;\nuniform sampler2D uAsph;\n" + sh.fragmentShader.replace("#include <map_fragment>", `
          if (vBm.x > -1.0) {
            float d = vBm.x, w = 0.55 + d * 0.17, a = vBm.y - 0.6, b = vBm.y + 0.6;
            float k = (exp(-a * a / (w * w)) + exp(-b * b / (w * w))) * smoothstep(0.1, 2.4, d) * (1.0 - smoothstep(7.0, 14.6, d)) * (1.0 - smoothstep(3.2, 4.4, abs(vBm.y))) / (1.0 + d * d * 0.012);
            diffuseColor.rgb = vec3(1.0, 0.94, 0.8) * k * 0.13 * (0.35 + 6.5 * texture2D(uAsph, vBp * 0.667).g);
          }`);
      };
      beamM.customProgramCacheKey = () => "beam2";
      // 足もとの丸い影(本物の影を使わない端末で、地面に浮いて見えないように)
      const sc = document.createElement("canvas");
      sc.width = sc.height = 64;
      const sg = sc.getContext("2d"), gr = sg.createRadialGradient(32, 32, 4, 32, 32, 31);
      gr.addColorStop(0, "rgba(0,0,0,0.75)");
      gr.addColorStop(0.6, "rgba(0,0,0,0.35)");
      gr.addColorStop(1, "rgba(0,0,0,0)");
      sg.fillStyle = gr;
      sg.fillRect(0, 0, 64, 64);
      const blobM = new THREE.MeshBasicMaterial({ map: new THREE.CanvasTexture(sc), transparent: true, depthWrite: false, opacity: 0.8 });
      const blobG = new THREE.PlaneGeometry(1, 1);
      blobG.rotateX(-Math.PI / 2);
      const blob = (lx, lz) => {
        const b = new THREE.Mesh(blobG, blobM);
        b.scale.set(lx, 1, lz);
        b.position.y = 0.04;
        b.renderOrder = 1;
        b.userData.blob = true;
        return b;
      };
      const useBlob = () => !(lights.sun && lights.sun.castShadow);
      // 横から見た輪郭(前が +x)を、幅の方向に押し出して角を丸める
      const extr = (pts, wid, bev) => {
        const sh = new THREE.Shape();
        pts.forEach((q, k) => {
          if (!k) sh.moveTo(q[0], q[1]);
          else if (q.length === 4) sh.quadraticCurveTo(q[2], q[3], q[0], q[1]);
          else sh.lineTo(q[0], q[1]);
        });
        const g = new THREE.ExtrudeGeometry(sh, { depth: wid - bev * 2, bevelEnabled: true, bevelSize: bev, bevelThickness: bev, bevelSegments: 2, curveSegments: 5 });
        g.translate(0, 0, -(wid - bev * 2) / 2);
        return g;
      };
      const boxG = (w, h, d) => new THREE.BoxGeometry(w, h, d);
      // ---- ここから car・car2 は「名前のない車の形」。ふだんは使わない: 街の車は、実在の車種(js/cars.js)で作る。
      //      cars.js が読めなかったとき(古いキャッシュなど)だけ、この形で間に合わせる ----
      // 車(前が +x)。o: 長さL・幅W・高さH・窓の下の線 belt・ボンネットの高さ hood・後ろの高さ trunk・
      //   客室の後ろ/前 cabR/cabF・窓の傾き rakeR/rakeF・タイヤの半径 wr・色・屋根の行灯 sign・荷台/箱 cargo
      const car = (o) => {
        const { L, W, H: Ht, belt, hood, trunk, cabR, cabF, rakeR, rakeF, wr, color } = o;
        const cl = 0.19, x0 = -L / 2, x1 = L / 2;
        const body = [], gl = [], fl = [];
        // 下半分の車体
        body.push({ geo: extr([[x0 + 0.12, cl], [x0, cl + 0.22, x0, cl], [x0 + 0.03, trunk - 0.08], [x0 + 0.18, trunk, x0 + 0.03, trunk], [cabR, belt], [cabF, belt], [x1 - 0.25, hood, (cabF + x1) / 2, belt - 0.02], [x1, hood - 0.2, x1, hood], [x1 - 0.02, cl + 0.2], [x1 - 0.14, cl, x1, cl]], W, 0.09), c: color });
        if (!o.cargo) {
          // 窓(客室)と屋根
          gl.push({ geo: extr([[cabR, belt - 0.02], [cabR + rakeR, Ht - 0.04], [cabF - rakeF, Ht - 0.04], [cabF, belt - 0.02]], W * 0.88, 0.06) });
          body.push({ geo: extr([[cabR + rakeR - 0.03, Ht - 0.07], [cabR + rakeR + 0.02, Ht, cabR + rakeR - 0.03, Ht], [cabF - rakeF - 0.04, Ht], [cabF - rakeF + 0.04, Ht - 0.07, cabF - rakeF + 0.04, Ht]], W * 0.86, 0.05), c: color });
          // 柱(前・中・後ろ)
          const mid = (cabR + cabF) / 2 - 0.1;
          body.push({ geo: boxG(0.07, Ht - belt - 0.05, W * 0.885), m: M4(mid, (Ht + belt) / 2 - 0.03, 0), c: color });
          for (const [xa, xb] of [[cabR + 0.02, cabR + rakeR], [cabF - 0.02, cabF - rakeF]]) {
            const ang = Math.atan2(Ht - 0.06 - belt, xb - xa), len = Math.hypot(Ht - 0.06 - belt, xb - xa);
            body.push({ geo: boxG(len, 0.06, W * 0.885), m: M4((xa + xb) / 2, (Ht - 0.06 + belt) / 2, 0, 0, 0, ang), c: color });
          }
        } else {
          // 運転席(前)と、荷台か箱
          const cf = x1 - 0.25, cr = cf - 1.25;
          gl.push({ geo: extr([[cr, belt - 0.02], [cr + 0.03, Ht - 0.05], [cf - 0.35, Ht - 0.05], [cf, belt - 0.02]], W * 0.9, 0.05) });
          body.push({ geo: extr([[cr, Ht - 0.08], [cr, Ht], [cf - 0.36, Ht], [cf - 0.3, Ht - 0.08]], W * 0.88, 0.04), c: color });
          body.push({ geo: boxG(0.07, Ht - belt, W * 0.905), m: M4(cr + 0.03, (Ht + belt) / 2 - 0.02, 0), c: color });
          if (o.cargo === "box") body.push({ geo: extr([[x0 + 0.05, belt - 0.2], [x0 + 0.05, o.boxH], [cr - 0.08, o.boxH], [cr - 0.08, belt - 0.2]], W * 1.02, 0.03), c: 0xf2f2ee });
          else {
            for (const sz of [-1, 1]) body.push({ geo: boxG(cr - x0 - 0.12, 0.3, 0.04), m: M4((x0 + cr) / 2, belt + 0.1, sz * (W / 2 - 0.03)), c: color });
            body.push({ geo: boxG(0.04, 0.3, W - 0.06), m: M4(x0 + 0.06, belt + 0.1, 0), c: color });
          }
        }
        if (o.sign) fl.push({ geo: boxG(0.42, 0.14, 0.2), m: M4((cabR + cabF) / 2, Ht + 0.07, 0), c: o.sign });
        // 下まわり(黒)・グリル・ナンバー・ライト
        fl.push({ geo: boxG(L * 0.9, 0.12, W * 0.9), m: M4(0, cl + 0.03, 0), c: 0x121314 });
        fl.push({ geo: boxG(0.03, 0.14, W * 0.5), m: M4(x1 + 0.005, hood - 0.33, 0), c: 0x16181a });
        fl.push({ geo: boxG(0.02, 0.11, 0.33), m: M4(x1 + 0.012, cl + 0.2, 0), c: 0xf4f4f0 });
        fl.push({ geo: boxG(0.02, 0.11, 0.33), m: M4(x0 - 0.012, trunk - 0.32, 0), c: 0xf4f4f0 });
        for (const sz of [-1, 1]) {
          fl.push({ geo: boxG(0.05, 0.11, W * 0.2), m: M4(x1 - 0.03, hood - 0.16, sz * W * 0.33), c: 0xfff6d8 });
          fl.push({ geo: boxG(0.05, 0.1, W * 0.22), m: M4(x0 + 0.015, trunk - 0.14, sz * W * 0.32), c: 0xd0181c });
          fl.push({ geo: boxG(0.12, 0.07, 0.05), m: M4(cabF - 0.25, belt + 0.07, sz * (W / 2 + 0.03)), c: 0x18191b }); // ミラー
        }
        // タイヤとホイール
        const tg = new THREE.CylinderGeometry(wr, wr, 0.2, 16), rg = new THREE.CylinderGeometry(wr * 0.62, wr * 0.62, 0.21, 12), hg = new THREE.CylinderGeometry(wr * 0.2, wr * 0.2, 0.22, 8);
        for (const wx of [x0 + L * 0.19, x1 - L * 0.18])
          for (const sz of [-1, 1]) {
            const m = M4(wx, wr, sz * (W / 2 - 0.075), Math.PI / 2, 0, 0); // 車体より少し外に出す
            fl.push({ geo: tg, m, c: 0x0e0e0f }, { geo: rg, m, c: 0xaab0b6 }, { geo: hg, m, c: 0x54585c });
            // タイヤの上の黒いふち(タイヤハウス)
            body.push({ geo: new THREE.TorusGeometry(wr + 0.06, 0.04, 6, 14, Math.PI), m: M4(wx, wr, sz * (W / 2 - 0.01)), c: 0x101112 });
          }
        const g = new THREE.Group();
        g.add(new THREE.Mesh(merge(body), paint), new THREE.Mesh(merge(gl), glassM), new THREE.Mesh(merge(fl), flat));
        g.userData.size = [L * 1.25, W * 1.5];
        return g;
      };
      // 乗用車: 車体を、前から後ろへ並べた断面をつないで作る(ロフト)。
      // 上から見ると前後が細く、屋根はゆるく丸く、窓は上へ行くほど内側へ傾く。窓・柱・ライト・ドアの線・ホイールを付ける。
      // o: L 長さ・W 幅・H 屋根・belt 窓の下の線・hood ボンネット・deck トランク(無い車は後ろの窓の下)・
      //    xG0 後ろの窓の下の位置・xR0/xR1 屋根の後ろ/前・xW1 フロントガラスの下・wr タイヤの半径・pillars 柱(屋根の範囲の割合)
      const car2 = (o) => {
        const { L, W, H: Ht, belt, hood, deck, xG0, xR0, xR1, xW1, wr, color } = o;
        const NS = 34, x0 = -L / 2, x1 = L / 2, cl = 0.18;
        const ss = (a, b, x) => {
          const t = Math.max(0, Math.min(1, (x - a) / (b - a)));
          return t * t * (3 - 2 * t);
        };
        // 上の線(横から見た輪郭)
        const top = (x) => {
          let y;
          if (x < xG0) y = deck - 0.2 * (1 - ss(x0, x0 + 0.28, x)); // 後ろの端は丸く落とす
          else if (x < xR0) y = deck + (Ht - deck) * ss(xG0, xR0, x);
          else if (x < xR1) y = Ht - 0.035 * ((x - (xR0 + xR1) / 2) / ((xR1 - xR0) / 2)) ** 2 + 0.035;
          else if (x < xW1) y = hood + 0.05 + (Ht - hood - 0.05) * (1 - ss(xR1, xW1, x));
          else y = hood + 0.05 - 0.09 * ss(xW1, x1 - 0.35, x) - 0.24 * ss(x1 - 0.35, x1, x);
          return y;
        };
        const half = (x) => {
          const u = Math.abs(x) / (L / 2);
          return (W / 2) * (1 - 0.05 * u * u - 0.15 * Math.pow(u, 9)); // 前後を少し絞り、角は丸める
        };
        const st = [];
        for (let i = 0; i <= NS; i++) {
          // 端のほうは断面を細かく(丸みが出るように)
          const t = i / NS, x = x0 + L * (0.5 - 0.5 * Math.cos(Math.PI * t) * 0.35 + (t - 0.5) * 0.65);
          const tp = top(x), w = half(x), ys = Math.min(belt + 0.02 * (-x / (L / 2)), tp - 0.03), g = Math.max(0, Math.min(1, (tp - ys) / 0.4));
          const yb = cl + 0.1 * (ss(x1 - 0.5, x1, x) + (1 - ss(x0, x0 + 0.45, x))); // 前後の下は少し上げる
          const wt = w * (0.93 - 0.15 * g); // 屋根の幅(窓は内側へ傾く)
          st.push({ x, tp, ys, g, pts: [[0, yb], [w * 0.8, yb], [w * 0.965, yb + 0.1], [w, yb + (ys - yb) * 0.45], [w * 0.992, ys - 0.08], [w * 0.955, ys], [(w * 0.955 + wt) / 2, ys + (tp - ys) * 0.55], [wt, tp - 0.045], [wt * 0.88, tp - 0.008], [wt * 0.48, tp + 0.012 * g], [0, tp + 0.016 * g]] });
        }
        const R = 20, P = [];
        for (const q of st) {
          for (let k = 0; k <= 10; k++) P.push(q.x, q.pts[k][1], q.pts[k][0]);
          for (let k = 9; k >= 1; k--) P.push(q.x, q.pts[k][1], -q.pts[k][0]);
        }
        // 端のふた(真ん中の1点へ集める)
        const capA = P.length / 3;
        P.push(x0 - 0.02, (st[0].pts[0][1] + st[0].tp) / 2, 0);
        const capB = P.length / 3;
        P.push(x1 + 0.02, (st[NS].pts[0][1] + st[NS].tp) / 2, 0);
        const iB = [], iG = [];
        const pil = (o.pillars || [0.5]).map((f) => xR0 + (xR1 - xR0) * f);
        const tri = (list, a, b, c) => {
          // 外向きになるように、向きをそろえる
          const ax = P[a * 3], ay = P[a * 3 + 1], az = P[a * 3 + 2], ux = P[b * 3] - ax, uy = P[b * 3 + 1] - ay, uz = P[b * 3 + 2] - az, vx = P[c * 3] - ax, vy = P[c * 3 + 1] - ay, vz = P[c * 3 + 2] - az;
          const nx = uy * vz - uz * vy, ny = uz * vx - ux * vz, nz = ux * vy - uy * vx;
          const mx = (ax + P[b * 3] + P[c * 3]) / 3, my = (ay + P[b * 3 + 1] + P[c * 3 + 1]) / 3, mz = (az + P[b * 3 + 2] + P[c * 3 + 2]) / 3;
          const cx = Math.max(x0 + 0.5, Math.min(x1 - 0.5, mx));
          if (nx * (mx - cx) + ny * (my - 0.7) + nz * mz >= 0) list.push(a, b, c);
          else list.push(a, c, b);
        };
        for (let i = 0; i < NS; i++) {
          const a = st[i], b = st[i + 1], xm = (a.x + b.x) / 2;
          const roofZone = a.x >= xR0 - 0.02 && b.x <= xR1 + 0.02, isPil = pil.some((px) => Math.abs(px - xm) < (b.x - a.x) * 0.55 + 0.03);
          const glassTop = (xm > xR1 + 0.04 && xm < xW1 - 0.04) || (xm > xG0 + 0.05 && xm < xR0 - 0.04 && o.rearGlass !== false);
          for (let j = 0; j < R; j++) {
            const k = j < 10 ? j : 19 - j; // 右と左で同じ番号
            const side = k === 5 || k === 6, upper = k >= 7;
            const gl = (side && roofZone && !isPil && a.x > xR0 + 0.06 && b.x < xR1 - 0.02) || (upper && k <= 9 && glassTop && !(k === 7 && false));
            const v00 = i * R + j, v01 = i * R + ((j + 1) % R), v10 = (i + 1) * R + j, v11 = (i + 1) * R + ((j + 1) % R);
            const list = gl ? iG : iB;
            tri(list, v00, v10, v11);
            tri(list, v00, v11, v01);
          }
        }
        for (let j = 0; j < R; j++) (tri(iB, capA, j, (j + 1) % R), tri(iB, capB, NS * R + j, NS * R + ((j + 1) % R)));
        const mk = (idx) => {
          const g = new THREE.BufferGeometry();
          g.setAttribute("position", new THREE.Float32BufferAttribute(P, 3));
          g.setIndex(idx);
          g.computeVertexNormals();
          return g;
        };
        const body = [{ geo: mk(iB), c: color }], gl = [{ geo: mk(iG) }], fl = [];
        const hw = (x) => half(x);
        // 下まわり・グリル・ナンバー・ライト(前はボンネットの下、後ろはトランクの下)
        fl.push({ geo: boxG(L * 0.86, 0.1, W * 0.86), m: M4(0, cl + 0.04, 0), c: 0x111213 });
        const nH = top(x1 - 0.06), tH = top(x0 + 0.08);
        fl.push({ geo: boxG(0.04, 0.16, W * 0.46), m: M4(x1 - 0.005, nH - 0.3, 0), c: 0x121416 }); // グリル
        fl.push({ geo: boxG(0.04, 0.1, W * 0.62), m: M4(x1 - 0.03, cl + 0.2, 0), c: 0x17191b }); // 下の吸気口
        fl.push({ geo: boxG(0.02, 0.11, 0.33), m: M4(x1 + 0.012, nH - 0.47, 0), c: 0xf4f4f0 });
        fl.push({ geo: boxG(0.02, 0.11, 0.33), m: M4(x0 - 0.012, tH - 0.42, 0), c: 0xf4f4f0 });
        fl.push({ geo: boxG(0.03, 0.08, W * 0.7), m: M4(x0 + 0.02, cl + 0.2, 0), c: 0x17191b });
        for (const sz of [-1, 1]) {
          // ヘッドライト(角に回りこむ形)とテールライト
          fl.push({ geo: boxG(0.2, 0.1, W * 0.2), m: M4(x1 - 0.13, nH - 0.12, sz * W * 0.335, 0, -sz * 0.5, 0), c: 0xfff8e0 });
          fl.push({ geo: boxG(0.06, 0.035, W * 0.16), m: M4(x1 - 0.12, nH - 0.19, sz * W * 0.345, 0, -sz * 0.5, 0), c: 0xffc040 });
          fl.push({ geo: boxG(0.16, 0.11, W * 0.19), m: M4(x0 + 0.1, tH - 0.13, sz * W * 0.34, 0, sz * 0.45, 0), c: 0xc8161a });
          fl.push({ geo: boxG(0.05, 0.05, W * 0.1), m: M4(x0 + 0.06, tH - 0.24, sz * W * 0.35, 0, sz * 0.45, 0), c: 0xffffff });
          // ミラー
          body.push({ geo: new THREE.SphereGeometry(0.085, 8, 6), m: M4(xW1 - 0.42, belt + 0.09, sz * (hw(xW1 - 0.42) + 0.07), 0, 0, 0, 0.75, 0.62, 1.15), c: color });
          // ドアの線と取っ手
          const sill = cl + 0.14;
          for (const dx of [xW1 - 0.52, ...pil, xR0 + 0.12]) fl.push({ geo: boxG(0.009, belt - sill - 0.04, 0.012), m: M4(dx, (belt + sill) / 2, sz * (hw(dx) * 0.992 + 0.004)), c: 0x0c0c0d });
          for (const px of pil) fl.push({ geo: boxG(0.16, 0.03, 0.02), m: M4(px - 0.2, belt - 0.11, sz * (hw(px) * 0.985 + 0.012)), c: 0x1a1b1d });
          fl.push({ geo: boxG(0.16, 0.03, 0.02), m: M4(xR0 + 0.32, belt - 0.11, sz * (hw(xR0) * 0.985 + 0.012)), c: 0x1a1b1d });
          // 窓の下のふち
          fl.push({ geo: boxG(xW1 - 0.3 - (xR0 - 0.1), 0.022, 0.012), m: M4((xW1 - 0.3 + xR0 - 0.1) / 2, belt + 0.005, sz * (hw(0) * 0.957 + 0.004)), c: 0x0e0f10 });
        }
        // タイヤ・ホイール・タイヤハウス
        const tg = new THREE.CylinderGeometry(wr, wr, 0.21, 22), rg = new THREE.CylinderGeometry(wr * 0.66, wr * 0.66, 0.215, 18), hg = new THREE.CylinderGeometry(wr * 0.16, wr * 0.16, 0.225, 8);
        const arch = new THREE.RingGeometry(wr * 0.97, wr + 0.085, 20, 1, 0, Math.PI);
        for (const wx of [x0 + L * 0.19, x1 - L * 0.185])
          for (const sz of [-1, 1]) {
            const zz = sz * (hw(wx) - 0.1);
            const m = M4(wx, wr, zz, Math.PI / 2, 0, 0);
            // タイヤは角を丸く(ドーナツの形)、ホイールは奥にへこませる
            fl.push({ geo: new THREE.TorusGeometry(wr - 0.085, 0.085, 10, 26), m: M4(wx, wr, zz), c: 0x0d0d0e }, { geo: new THREE.TorusGeometry(wr - 0.1, 0.07, 8, 26), m: M4(wx, wr, zz + sz * 0.04), c: 0x16171a });
            fl.push({ geo: new THREE.CylinderGeometry(wr * 0.7, wr * 0.7, 0.16, 20), m, c: 0x0d0d0e }, { geo: rg, m: M4(wx, wr, zz + sz * 0.02, Math.PI / 2, 0, 0), c: 0xb4bac0 }, { geo: hg, m: M4(wx, wr, zz + sz * 0.05, Math.PI / 2, 0, 0), c: 0x3c4044 });
            fl.push({ geo: new THREE.TorusGeometry(wr * 0.66, 0.012, 6, 26), m: M4(wx, wr, zz + sz * 0.13), c: 0xe4e8ec }); // リムのふち
            // スポークのすき間(暗い板を5枚)
            for (let q = 0; q < 5; q++) fl.push({ geo: boxG(wr * 0.13, wr * 0.36, 0.01), m: M4(wx + Math.sin((q / 5) * 6.283) * wr * 0.4, wr + Math.cos((q / 5) * 6.283) * wr * 0.4, zz + sz * 0.135, 0, 0, -(q / 5) * 6.283), c: 0x1a1c1e });
            fl.push({ geo: arch, m: M4(wx, wr, sz * (hw(wx) + 0.004), 0, sz > 0 ? 0 : Math.PI, 0), c: 0x0b0b0c });
          }
        if (o.sign) fl.push({ geo: boxG(0.42, 0.14, 0.2), m: M4((xR0 + xR1) / 2, Ht + 0.09, 0), c: o.sign });
        // ---- 細部 ----
        // 室内(ガラスごしに見える): 座席・背もたれ・ヘッドレスト・ダッシュボード・ハンドル・運転している人
        const inn = [], seatY = belt - 0.34, fx = xW1 - 1.15, rx2 = xR0 + 0.45, zw = W * 0.2;
        for (const sx of [fx, rx2])
          for (const sz of [-1, 1]) {
            inn.push({ geo: boxG(0.48, 0.14, 0.44), m: M4(sx, seatY, sz * zw), c: 0x2c2e33 });
            inn.push({ geo: boxG(0.12, 0.58, 0.44), m: M4(sx - 0.25, seatY + 0.32, sz * zw, 0, 0, 0.18), c: 0x33363b });
            inn.push({ geo: boxG(0.1, 0.17, 0.24), m: M4(sx - 0.31, seatY + 0.7, sz * zw), c: 0x2c2e33 });
          }
        inn.push({ geo: boxG(0.35, 0.22, W * 0.8), m: M4(xW1 - 0.42, belt - 0.08, 0), c: 0x1e2024 }); // ダッシュボード
        inn.push({ geo: new THREE.TorusGeometry(0.17, 0.02, 6, 16), m: M4(xW1 - 0.7, belt + 0.02, zw, 0, Math.PI / 2 - 0.0, 0.0), c: 0x101113 }); // ハンドル(右)
        inn.push({ geo: new THREE.CapsuleGeometry(0.17, 0.3, 4, 8), m: M4(fx - 0.06, seatY + 0.38, zw, 0, 0, 0.1), c: [0x39445a, 0x5a3d3a, 0x3d4a3c, 0x6a6a6e][Math.floor(rnd() * 4)] }); // 運転している人
        inn.push({ geo: new THREE.SphereGeometry(0.105, 10, 8), m: M4(fx - 0.02, seatY + 0.78, zw), c: 0xd9a27e });
        inn.push({ geo: new THREE.SphereGeometry(0.108, 10, 8, 0, 6.3, 0, 1.7), m: M4(fx - 0.035, seatY + 0.8, zw), c: 0x1a1512 });
        // ワイパー・屋根のアンテナ・マフラー・泥よけの下の黒い帯・バンパーの継ぎ目
        for (const sz of [-1, 1]) fl.push({ geo: boxG(0.02, 0.02, W * 0.34), m: M4(xW1 - 0.05, top(xW1 - 0.05) + 0.015, sz * W * 0.17 + 0.05, 0, 0.12, 0), c: 0x0c0c0d });
        body.push({ geo: new THREE.ConeGeometry(0.035, 0.16, 6), m: M4(xR0 + 0.15, Ht + 0.06, 0, 0, 0, 0.5, 1.6, 1, 0.5), c: 0x101113 });
        fl.push({ geo: new THREE.CylinderGeometry(0.03, 0.03, 0.14, 8), m: M4(x0 + 0.04, cl + 0.07, -W * 0.28, 0, 0, Math.PI / 2), c: 0x8a8d90 });
        for (const sz of [-1, 1]) {
          fl.push({ geo: boxG(L * 0.5, 0.07, 0.012), m: M4(0, cl + 0.1, sz * (hw(0) * 0.972 + 0.004)), c: 0x101113 });
          fl.push({ geo: boxG(0.008, 0.32, 0.012), m: M4(x1 - 0.42, cl + 0.36, sz * (hw(x1 - 0.42) * 0.99 + 0.004)), c: 0x0c0c0d });
          fl.push({ geo: boxG(0.008, 0.32, 0.012), m: M4(x0 + 0.4, cl + 0.36, sz * (hw(x0 + 0.4) * 0.99 + 0.004)), c: 0x0c0c0d });
          // ヘッドライトの中のレンズ(丸い目)と、テールライトの中の白い部分
          fl.push({ geo: new THREE.SphereGeometry(0.045, 10, 8), m: M4(x1 - 0.07, nH - 0.12, sz * W * 0.3, 0, 0, 0, 0.5, 1, 1), c: 0xffffff });
          fl.push({ geo: new THREE.TorusGeometry(0.055, 0.008, 6, 14), m: M4(x1 - 0.055, nH - 0.12, sz * W * 0.3, 0, Math.PI / 2, 0), c: 0x9aa0a6 });
        }
        // ブレーキランプ(止まるとき・減速するときに光る)と、ヘッドライトの光(夕方と夜)
        const bk = [];
        for (const sz of [-1, 1]) bk.push({ geo: boxG(0.17, 0.12, W * 0.2), m: M4(x0 + 0.095, tH - 0.13, sz * W * 0.34, 0, sz * 0.45, 0), c: 0xff3020 });
        bk.push({ geo: boxG(0.03, 0.03, W * 0.3), m: M4(xG0 + 0.05, top(xG0 + 0.05) + 0.02, 0), c: 0xff3020 }); // 上の3つ目のランプ
        const brake = new THREE.Mesh(merge(bk), flat);
        brake.userData.brake = true;
        brake.visible = false;
        const beam = new THREE.Mesh(beamG, beamM);
        beam.position.set(x1 - 0.2, 0.06, 0);
        beam.userData.beam = true;
        beam.visible = false;
        const lampOn = [];
        for (const sz of [-1, 1]) lampOn.push({ geo: new THREE.SphereGeometry(0.09, 8, 6), m: M4(x1 - 0.05, nH - 0.12, sz * W * 0.31, 0, 0, 0, 0.4, 1, 1.6), c: 0xfffbe6 });
        const lamp = new THREE.Mesh(merge(lampOn), flat);
        lamp.userData.beam = true;
        lamp.visible = false;
        const g = new THREE.Group();
        g.add(new THREE.Mesh(merge(inn), cloth), new THREE.Mesh(merge(body), paint), new THREE.Mesh(merge(fl), flat), brake, lamp, beam, new THREE.Mesh(merge(gl), glass2));
        g.userData.size = [L * 1.25, W * 1.5];
        return g;
      };
      const sedan = (c, sign) => car2({ L: 4.6, W: 1.78, H: 1.43, belt: 0.9, hood: 0.8, deck: 0.98, xG0: -1.62, xR0: -0.95, xR1: 0.22, xW1: 1.02, wr: 0.32, color: c, sign });
      const hatch = (c) => car2({ L: 4.0, W: 1.7, H: 1.5, belt: 0.9, hood: 0.82, deck: 1.02, xG0: -1.88, xR0: -1.45, xR1: 0.18, xW1: 0.95, wr: 0.31, color: c });
      const kei = (c) => car2({ L: 3.4, W: 1.48, H: 1.74, belt: 0.95, hood: 0.92, deck: 1.05, xG0: -1.62, xR0: -1.42, xR1: 0.55, xW1: 1.05, wr: 0.28, color: c, pillars: [0.48] });
      const van = (c) => car2({ L: 4.8, W: 1.8, H: 1.86, belt: 1.0, hood: 0.95, deck: 1.1, xG0: -2.32, xR0: -2.08, xR1: 0.75, xW1: 1.55, wr: 0.33, color: c, pillars: [0.36, 0.7] });
      const suv = (c) => car2({ L: 4.5, W: 1.84, H: 1.68, belt: 1.02, hood: 0.98, deck: 1.12, xG0: -2.1, xR0: -1.7, xR1: 0.2, xW1: 0.92, wr: 0.36, color: c, pillars: [0.42, 0.78] });
      const ktruck = (c) => car({ L: 3.4, W: 1.48, H: 1.78, belt: 0.95, hood: 0.95, trunk: 0.72, cabR: -1.6, cabF: 1.45, rakeR: 0, rakeF: 0, wr: 0.28, color: c, cargo: "bed" });
      const box2t = (c) => car({ L: 4.7, W: 1.75, H: 2.0, belt: 1.05, hood: 1.05, trunk: 0.8, cabR: -2.2, cabF: 2.1, rakeR: 0, rakeF: 0, wr: 0.34, color: c, cargo: "box", boxH: 2.55 });
      // 歩行者: 胴・頭・髪・腕をまとめた1つと、歩く脚2本
      const SKIN = [0xe8b896, 0xd9a27e, 0xc68e6a, 0xf0c8a8], HAIR = [0x1a1512, 0x2a1e16, 0x3a2a1c, 0x555555, 0x101010];
      const person = (shirt, pants) => {
        const g = new THREE.Group();
        const sk = SKIN[Math.floor(rnd() * SKIN.length)], hr = HAIR[Math.floor(rnd() * HAIR.length)], tall = 0.94 + rnd() * 0.12, wide = 0.92 + rnd() * 0.2;
        const cap = (r, l) => new THREE.CapsuleGeometry(r, l, 4, 10);
        const parts = [
          { geo: cap(0.15, 0.32), m: M4(0, 1.2, 0, 0, 0, 0, 0.8 * wide, 1, 1.22 * wide), c: shirt }, // 胴
          { geo: cap(0.13, 0.08), m: M4(0, 0.93, 0, 0, 0, 0, 0.82 * wide, 1, 1.15 * wide), c: pants }, // 腰
          { geo: new THREE.CylinderGeometry(0.045, 0.05, 0.08, 8), m: M4(0, 1.5, 0), c: sk },
          { geo: new THREE.SphereGeometry(0.108, 14, 10), m: M4(0.005, 1.62, 0, 0, 0, 0, 1, 1.12, 0.94), c: sk },
          { geo: new THREE.SphereGeometry(0.114, 12, 8, 0, Math.PI * 2, 0, Math.PI * 0.55), m: M4(-0.012, 1.635, 0, 0, 0, 0.25, 1, 1.1, 0.97), c: hr }, // 髪
        ];
        // 顔(目と口)・耳・えり。3人に1人は、肩かけかばんかリュック
        for (const sz of [-1, 1]) (parts.push({ geo: new THREE.SphereGeometry(0.012, 6, 5), m: M4(0.098, 1.635, sz * 0.04), c: 0x1c1410 }), parts.push({ geo: new THREE.SphereGeometry(0.022, 6, 5), m: M4(0, 1.62, sz * 0.105, 0, 0, 0, 0.6, 1, 0.5), c: sk }));
        parts.push({ geo: boxG(0.012, 0.01, 0.04), m: M4(0.1, 1.575, 0), c: 0x7a3a34 });
        parts.push({ geo: new THREE.CylinderGeometry(0.075, 0.085, 0.04, 8), m: M4(0, 1.46, 0), c: shirt });
        const bagK = rnd();
        if (bagK < 0.2) parts.push({ geo: boxG(0.14, 0.36, 0.3), m: M4(-0.17, 1.2, 0), c: [0x2a2c30, 0x3a4a6a, 0x6a3a2a][Math.floor(rnd() * 3)] }); // リュック
        else if (bagK < 0.36) (parts.push({ geo: boxG(0.3, 0.22, 0.08), m: M4(0.02, 0.95, 0.27 * wide), c: [0x4a3424, 0x1c1c1e, 0x8a7a5a][Math.floor(rnd() * 3)] }), parts.push({ geo: boxG(0.02, 0.62, 0.02), m: M4(0, 1.22, 0.14 * wide, 0.42, 0, 0), c: 0x1c1c1e }));
        const body = new THREE.Mesh(merge(parts), cloth);
        // 腕は肩を支点に振る(歩くとき、脚と逆に動く)
        const armG = merge([{ geo: cap(0.045, 0.24), m: M4(0, -0.17, 0), c: shirt }, { geo: cap(0.038, 0.22), m: M4(0.02, -0.44, 0), c: sk }, { geo: new THREE.SphereGeometry(0.045, 8, 6), m: M4(0.03, -0.62, 0), c: sk }]);
        const armL = new THREE.Mesh(armG, cloth), armR = new THREE.Mesh(armG, cloth);
        armL.position.set(0, 1.42, -0.215 * wide);
        armR.position.set(0, 1.42, 0.215 * wide);
        g.add(armL, armR);
        g.userData.arms = [armL, armR];
        g.userData.body = body;
        const legG = merge([{ geo: cap(0.068, 0.62), m: M4(0, -0.39, 0), c: pants }, { geo: boxG(0.24, 0.07, 0.1), m: M4(0.05, -0.8, 0), c: 0x202024 }]);
        const legL = new THREE.Mesh(legG, cloth), legR = new THREE.Mesh(legG, cloth);
        legL.position.set(0, 0.86, -0.085 * wide);
        legR.position.set(0, 0.86, 0.085 * wide);
        g.add(body, legL, legR);
        g.scale.setScalar(tall);
        g.userData.legs = [legL, legR];
        g.userData.size = [0.75, 0.75];
        return g;
      };
      // 車の形: 実在の車種(js/cars.js。実際の寸法から作った形・エンブレム・車名・ナンバー)。
      // cars.js が読めなかったときだけ、上の「名前のない形」(sedan・hatch など)で間に合わせる
      const pool = []; // { g 形, kind 種類, w 出やすさ }
      let real = null;
      try {
        if (typeof Cars !== "undefined") real = Cars.build(THREE, { small: typeof innerWidth === "number" && innerWidth < 900 });
      } catch (e) {
        console.error(e);
        real = null;
      }
      if (real) {
        // 夜の光: 「ヘッドライトが路面を照らす光」と「ライト・テールランプそのものの光」(cars.js が作った形)を、1つの形にまとめる
        // (どちらも足し算の光で描く。夜の描く回数が、1台につき1つ減る)。形は車種ごとに1つだけ作り、色ちがいで使い回す
        const beamN = beamG.toNonIndexed(), glowG = new Map();
        const glow = (md, lg) => {
          const bp = beamN.attributes.position, bu = beamN.attributes.uv, lp = lg ? lg.attributes.position : null, lc = lg ? lg.attributes.color : null, n = bp.count + (lp ? lp.count : 0);
          const pos = new Float32Array(n * 3), uv = new Float32Array(n * 2), col = new Float32Array(n * 3);
          for (let i = 0; i < bp.count; i++) {
            (pos[i * 3] = bp.getX(i) + md.L / 2 - 0.2), (pos[i * 3 + 1] = bp.getY(i) + 0.06), (pos[i * 3 + 2] = bp.getZ(i));
            (uv[i * 2] = bu.getX(i)), (uv[i * 2 + 1] = bu.getY(i));
            col[i * 3] = col[i * 3 + 1] = col[i * 3 + 2] = 1;
          }
          for (let i = 0, o = bp.count; lp && i < lp.count; i++, o++) {
            (pos[o * 3] = lp.getX(i)), (pos[o * 3 + 1] = lp.getY(i)), (pos[o * 3 + 2] = lp.getZ(i));
            (uv[o * 2] = -9), (uv[o * 2 + 1] = 0);
            (col[o * 3] = lc.getX(i)), (col[o * 3 + 1] = lc.getY(i)), (col[o * 3 + 2] = lc.getZ(i));
          }
          const g = new THREE.BufferGeometry();
          g.setAttribute("position", new THREE.BufferAttribute(pos, 3));
          g.setAttribute("uv", new THREE.BufferAttribute(uv, 2));
          g.setAttribute("color", new THREE.BufferAttribute(col, 3));
          return g;
        };
        for (const e of real.list) {
          const lamp = e.g.children.find((o) => o.userData.beam);
          if (!glowG.has(e.md.id)) glowG.set(e.md.id, glow(e.md, lamp ? lamp.geometry : null));
          if (lamp) e.g.remove(lamp);
          const beam = new THREE.Mesh(glowG.get(e.md.id), beamM);
          beam.userData.beam = true;
          beam.visible = false;
          e.g.add(beam);
          pool.push({ g: e.g, kind: e.md.kind, w: e.w, parked: e.parked });
        }
      }
      const has = (k) => pool.some((p) => p.kind === k);
      const gen = (kind, mk) => {
        if (has(kind) || (real && kind === "suv")) return;
        for (const g of mk()) pool.push({ g, kind, w: 1 });
      };
      gen("sedan", () => [sedan(0xf2f2ee), sedan(0x24272c), sedan(0x9aa3ab), sedan(0x7a1c22)]);
      gen("compact", () => [hatch(0xe8e9e6), hatch(0x2c5f9e), hatch(0xb9bfc4)]);
      gen("kei", () => [kei(0xdfe7ee), kei(0xf0d9a8), kei(0x8fb7a8)]);
      gen("minivan", () => [van(0xf4f4f1), van(0x30343a)]);
      gen("suv", () => [suv(0x1e2226), suv(0xe6e6e2)]);
      gen("ktruck", () => [ktruck(0xf1f1ee)]);
      gen("truck", () => [box2t(0x3a6ea8)]);
      gen("taxi", () => [sedan(0x16181b, 0x3ec46a), sedan(0xe9c43a, 0xffffff), sedan(0x1d4f3c, 0xffe27a)]);
      // 道の広さで、出やすい種類を変える: [狭い道(5.5m未満), 2車線, 広い道(9m以上)]。
      // 軽・小型車は住宅地の道、タクシー・バン・トラックは広い道。スポーツカーはめったに出ない(広い道で少し)
      const MIX = { kei: [4, 2.5, 1.6], compact: [2.5, 2.2, 1.8], sedan: [1.2, 1.8, 2], minivan: [0.8, 1.5, 1.8], suv: [0.8, 1.2, 1.4], taxi: [0.4, 1.4, 2.2], van: [0.6, 1.2, 1.5], ktruck: [1.2, 0.5, 0.25], truck: [0.15, 0.8, 1.5], sport: [0.03, 0.12, 0.3] };
      const sum = {};
      for (const p of pool) sum[p.kind] = (sum[p.kind] || 0) + p.w;
      for (const p of pool) p.wk = (MIX[p.kind] || [1, 1, 1]).map((m) => (m * p.w) / sum[p.kind]);
      // 駐車場に並べる車(Land が cars の先頭16個を使う): ふつうの乗用車・バン・軽トラックを、出やすい順に。タクシーやスポーツカーは後ろへ。
      // 駐車場の車には、運転している人を乗せない(parked = 人のいない同じ車)
      const PARK = { kei: 1, compact: 1, sedan: 1, minivan: 1, suv: 1, van: 1, ktruck: 1 };
      const park = pool.filter((p) => PARK[p.kind]).sort((a, b) => b.wk[1] - a.wk[1]).slice(0, 16), rest = pool.filter((p) => !park.includes(p));
      tpl = {
        cars: [...park.map((p) => (p.parked ? p.parked() : p.g)), ...rest.map((p) => p.g)],
        pool, person, blob, useBlob,
      };
      return tpl;
    }
    // 道の幅 W(m)に合わせて、車を1台えらぶ
    function pickCar(W) {
      const pool = templates().pool, c = W < 5.5 ? 0 : W < 9 ? 1 : 2;
      let tot = 0;
      for (const p of pool) tot += p.wk[c];
      let r = rnd() * tot;
      for (const p of pool) if ((r -= p.wk[c]) <= 0) return p;
      return pool[pool.length - 1];
    }
    // ハザードランプ(4すみのオレンジの灯り)。レースで選手とぶつかった車が点滅させる(js/race.js が userData.rcHaz の visible を切りかえる)。
    // 車種ごとの大きさに合わせて、1台につき1つの形で用意しておく(ふだんは見えない)
    const hazG = new Map();
    let hazM = null;
    function hazard(obj) {
      const THREE = T(), md = obj.userData.model;
      if (!md) return;
      if (!hazG.has(md.id)) {
        const parts = [], b = new THREE.BoxGeometry(0.1, 0.09, 0.26);
        for (const sx of [-1, 1]) for (const sz of [-1, 1]) parts.push({ geo: b, m: new THREE.Matrix4().makeTranslation(sx * (md.L / 2 - 0.03), md.kind === "sport" ? 0.62 : 0.78, sz * (md.W / 2 - 0.2)), c: 0xffffff });
        hazG.set(md.id, merge(parts));
      }
      if (!hazM) hazM = new THREE.MeshBasicMaterial({ color: new THREE.Color(2.2, 0.9, 0.1), toneMapped: false });
      const hz = new THREE.Mesh(hazG.get(md.id), hazM);
      hz.visible = false;
      obj.add(hz);
      obj.userData.rcHaz = hz;
    }
    function spawn(kind, along, dir) {
      const THREE = T();
      const t = templates();
      let obj, v, w;
      let model = null;
      if (kind === "car") {
        // 走っている道の広さに合った車種を出す。ナンバーは1台ごとにちがう番号
        const rr = Roads.ride(along), pk = pickCar(rr ? rr.W : 4);
        obj = pk.g.clone();
        model = obj.userData.model || { id: "", maker: "", name: "", kind: pk.kind };
        if (obj.userData.model) (Cars.newPlate(obj, rnd), hazard(obj));
        v = (dir > 0 ? 34 + rnd() * 12 : 30 + rnd() * 12) * KM * (pk.kind === "truck" || pk.kind === "ktruck" ? 0.92 : pk.kind === "sport" ? 1.06 : 1);
        w = model.W || 1.75;
      } else if (kind === "ped") {
        const cp = Crowd.ped(rnd);
        let vk = 1;
        if (cp) (obj = cp.obj), (obj.userData.step = cp.step), (vk = cp.vk || 1);
        else {
          const shirts = [0x2f5d9a, 0xe8e2d8, 0x3a3a3a, 0x9a3a3a, 0x6a7a4a, 0xd9c08a];
          obj = t.person(shirts[Math.floor(rnd() * shirts.length)], 0x2a2e36);
        }
        v = (3.6 + rnd() * 1.6) * KM * vk; // お年寄りや親子は、ゆっくり
        w = 0.5;
      } else {
        const cp = Crowd.cyclist(rnd);
        if (cp) (obj = cp.obj), (obj.userData.step = cp.step), (v = (cp.type === "road" ? 20 + rnd() * 6 : cp.type === "cross" ? 15 + rnd() * 5 : 11 + rnd() * 4) * KM);
        else {
          const b = makeBiker([0x2b6fd6, 0x3a3a3a, 0xe8e8e8, 0x1d8a5a][Math.floor(rnd() * 4)], [0x222222, 0x6a6a6a, 0x9a3a3a][Math.floor(rnd() * 3)]);
          obj = b.g;
          obj.userData.pose = b.pose;
          v = (14 + rnd() * 6) * KM;
        }
        w = 0.6;
      }
      obj.traverse((o) => o.isMesh && (o.castShadow = true));
      // 足もとの丸い影(本物の影がない端末だけ)
      if (t.useBlob()) {
        const sz = obj.userData.size || [1.9, 0.8];
        obj.add(t.blob(sz[0], sz[1]));
      }
      scene.add(obj);
      const e = { kind, dir, along, v, w, obj, lane: rnd(), rel0: null, seen: false };
      if (model) e.model = model; // 車種(メーカー・車名・種類)。ほかの所が名前を出すときに使える
      list.push(e);
      return e;
    }
    // 車・人が通る道の、左の端 L と幅 W(m)。もとの値は4mごとで、交差点では横の道のぶんまで広がったり、測れなかったりする。
    // 前後16m の中でいちばん内側の端を使い、それを前後12m でならす(走る線の rideAt と同じ考え方)。どこも測れていなければ null
    // (前は、4mごとの値をそのまま使っていて、交差点の近くで、車が1コマで10m以上 横へ瞬間移動していた。人も、歩道と道の端の間を飛び移った)
    const edgeRaw = new Map(), edgeIn = new Map();
    // 道幅の値が a0〜a1(m)で変わったら、その前後の覚えた値を捨てる(rideChanged が呼ぶ)
    function forget(a0, a1) {
      for (const [m, g] of [[edgeRaw, 7], [edgeIn, 11]]) for (const k of m.keys()) if (k >= a0 / 4 - g && k <= a1 / 4 + g) m.delete(k);
    }
    function edgeAt(k) {
      let v = edgeIn.get(k);
      if (v !== undefined) return v;
      let L = 1e9, R = -1e9;
      for (let i = k - 4; i <= k + 4; i++) {
        let q = edgeRaw.get(i);
        if (q === undefined) edgeRaw.set(i, (q = Roads.edge(i * 4)));
        if (q) (L = Math.min(L, q.L)), (R = Math.max(R, q.R));
      }
      if (L > 1e8) v = null;
      else {
        if (L - R < 2.5) (v = (L + R) / 2), (L = v + 1.25), (R = v - 1.25); // 左右がずれている所でも、2.5m はあける
        v = { L, R };
      }
      if (edgeIn.size > 3000) edgeRaw.clear(), edgeIn.clear();
      edgeIn.set(k, v);
      return v;
    }
    function roadAt(along, out) {
      const f = along / 4, i0 = Math.floor(f);
      let w = 0, L = 0, R = 0;
      for (let i = i0 - 2; i <= i0 + 3; i++) {
        const q = edgeAt(i), k = 1 - Math.abs(i - f) / 3;
        if (q && k > 0) (w += k), (L += q.L * k), (R += q.R * k);
      }
      if (!(w > 0)) return null;
      (out.L = L / w), (out.W = (L - R) / w);
      return out;
    }
    // その種類の通る位置(センターラインから左へ何m。+が左)。q: roadAt の値。ro: 自転車の走る線(rideAt)
    function laneOff(e, q, ro) {
      const W = q ? q.W : 4, L = q ? q.L : 2; // 左端までの距離
      if (e.kind === "car") {
        if (W < 5.5) return e.dir > 0 ? L - W / 2 + 0.2 : L - W / 2 - 0.6; // 狭い道は真ん中あたりを通る
        const lanes = Math.max(1, Math.floor(W / 2 / 3));
        const k = Math.floor(e.lane * lanes);
        return e.dir > 0 ? L - 1.95 - k * 3.1 : L - W + 1.9 + k * 3.1;
      }
      // 広い道は歩道、狭い道は道の端。向こうから来る人は少し外側を歩く(すれ違う人が重ならないように)
      if (e.kind === "ped") return W >= 5.5 ? L + (e.dir > 0 ? 1.25 : 1.95) + e.lane * 0.6 : L - 0.2 - e.lane * 0.15 - (e.dir > 0 ? 0 : 0.5);
      return ro + (e.lane - 0.5) * 0.4; // ほかの自転車も左端
    }
    const rideOff = (along) => {
      const o = rideAt(along);
      return o ? o.off : 0;
    };
    // e の横の位置(e.off: センターラインから左へ何m)を1コマ進める。e.bo: 車線の位置(ばねで追う)、e.sh・e.wk: よける分。
    // 横へは、前へ進んでいる分だけ動く(止まったまま 横へすべらない)
    const Q = {};
    function placeOff(e, dt, v, ro, block) {
      const q = roadAt(e.along, Q), T = q || e.bo == null ? laneOff(e, q, ro) : e.bT; // 測れていない所(交差点の中など)では、前の車線のまま まっすぐ
      e.bT = T;
      e.W = q ? q.W : e.W || 4;
      e.L = q ? q.L : e.L == null ? 2 : e.L;
      if (e.bo == null) (e.bo = T), (e.bv = 0);
      else if (e.kind === "bike") e.bo = T; // 走る線は、もうなめらか
      else {
        const car = e.kind === "car", h = dt * Math.min(1, v / (car ? 3 : 0.8)), w = car ? 2 : 1.5, d = e.bo - T, m = (e.bv + w * d) * h, f = Math.exp(-w * h);
        (e.bo = T + (d + m) * f), (e.bv = (e.bv - w * m) * f);
      }
      const hs = dt * Math.min(1, v / 2);
      ease2(e, "sh", e.shift || 0, 7, hs);
      if (e.wk == null) (e.wk = e.wkA = block); // 出てきたばかりの車は、はじめから よけた位置
      else ease2(e, "wk", block, 6, hs);
      e.off = e.bo + e.sh + e.wk;
      e.sd = ro - e.off; // 自転車の走る線から右へ何m(レースの当たり・よける計算が使う。sideOf)
    }
    function update(dt) {
      const s = sim;
      // レース: 自分がゴールしたあとも、街は動き続ける(選手は流して走っているのに、車と人だけが その場で固まっていた)。
      // ゴールのあとは、新しくは出さない・得点や注意の表示もしない。信号などの時計は、ゴールからの時間(s.aft)を足して進める
      const aft = !!(s && s.done && raceOn());
      if (!s || s.paused || (s.done && !aft)) return;
      if (aft) s.aft = (s.aft || 0) + dt;
      const now = s.t + (s.aft || 0);
      // 出す
      if (!aft && (spawnT -= dt) <= 0) {
        spawnT = 0.7 / Math.max(1, s.speedX * 0.6);
        const r = Roads.ride(s.along + 200), W = r ? r.W : 4;
        const n = (k) => list.filter((e) => e.kind === k).length;
        if (W >= 5.5 && n("car") < 10 && rnd() < 0.55) {
          // 後ろから来る車(自分より速い)と、向こうから来る車
          if (rnd() < 0.5) spawn("car", s.along - 60, 1);
          else spawn("car", s.along + 240, -1);
        } else if (W < 5.5 && n("car") < 3 && rnd() < 0.18) spawn("car", rnd() < 0.5 ? s.along - 50 : s.along + 220, rnd() < 0.5 ? 1 : -1);
        if (n("ped") < 14 && rnd() < 0.6) spawn("ped", s.along + 150 + rnd() * 100, rnd() < 0.5 ? 1 : -1);
        if (n("bike") < 3 && rnd() < 0.12) spawn("bike", s.along + 180 + rnd() * 60, 1);
      }
      for (let i = list.length - 1; i >= 0; i--) {
        const e = list[i];
        // 進む(車は前に自分がいたら速さを合わせる)
        let v = e.v;
        if (e.kind === "car" && e.dir > 0) {
          // 前の車(同じ車線)との間をあける: 7mより近づいたら止まる(信号待ちで重ならないように)
          let ahead = null;
          for (const o of list) if (o !== e && o.kind === "car" && o.dir > 0 && o.along > e.along && o.along - e.along < 14 && (!ahead || o.along < ahead.along)) ahead = o;
          if (ahead) v = Math.min(v, Math.max(0, (ahead.cv || 0) + (ahead.along - e.along - 7) * 0.9)); // (前は、7m を切ると その場で止まり、また走り出すのをくり返して、ガクガクした)
        }
        // 車は自転車(自分)をひかない: 後ろから来た車は、横に1m以上あけて追い越す。あけられない狭い道では、後ろについて走る。
        // 前を走る車に自分が追いついたら、車のほうが先へ逃げる
        let ro = rideOff(e.along), acc = e.kind === "car" ? 3 : e.kind === "ped" ? 1.6 : 2;
        if (e.off == null) placeOff(e, 0, e.v, ro, raceOn() && e.dir > 0 && e.kind !== "ped" ? blockOf(e, ro) : 0);
        const base = e.bo;
        if (e.kind === "car" && e.dir > 0) {
          const rel0 = e.along - s.along, half = (e.obj.userData.size ? e.obj.userData.size[1] / 1.5 : 1.75) / 2;
          const myOff0 = ro - (s.dodge || 0), need = half + 0.3 + 1.0; // 車の半分 + 自分の半分 + あける幅
          // レース・モードでは、後ろで待つ車は12mあける(カメラに車がかぶらないように。スタートの列の後ろでも)
          const gapB = raceOn() ? 12 : 7;
          if (rel0 > -gapB - 7 && rel0 < 7) {
            const minOff = e.L - e.W + half + 0.15; // 道の右端いっぱい
            const want = Math.min(base, myOff0 - need);
            e.shift = Math.max(Math.min(base, minOff), want) - base; // (なめらかに動かすのは placeOff)
            if (want < minOff) {
              // よけきれない: 追い越さない
              if (rel0 < 0) v = Math.min(v, rel0 > -gapB ? Math.max(0, s.v - 0.5) : s.v + 2);
              else (v = Math.max(v, s.v + 2)), (acc = 9);
            }
          } else e.shift = 0;
        }
        // レース: 工事の車線規制(js/race.js)でふさがった左の端を、同じ向きの車・自転車は右へよけて通る(シティデュエルでは何もしない)
        const block = raceOn() && e.dir > 0 && e.kind !== "ped" ? blockOf(e, ro) : 0;
        // 信号: 車・人・ほかの自転車も、赤と(止まれる)黄色では停止線で止まる
        if (e.dir > 0) v = Math.min(v, Signals.limit(e.along, now, v));
        else
          for (const sg of Signals.list()) {
            const d = e.along - (sg.along + 6); // 向こうから来るものは、交差点の向こう側の停止線
            if (d < -1 || d > 70) continue;
            const st = Signals.stateAt(sg, now);
            if (st === "g" || (st === "y" && d < (v * v) / 6 - 1)) continue;
            v = Math.min(v, d <= 0.3 ? 0 : Math.sqrt(5 * Math.max(0, d)));
          }
        // 踏切: 警報機が鳴っている間は、手前で止まる(どちら向きも)
        v = Math.min(v, Trains.limit(e.along, e.dir, v));
        if (e.raceHold > now) v = 0; // レース: 選手とぶつかった車・人は、少しの間その場で止まる
        // 向こうから来る車どうしも、前の車との間をあける
        if (e.kind === "car" && e.dir < 0) for (const o of list) if (o !== e && o.kind === "car" && o.dir < 0 && o.along < e.along && e.along - o.along < 14) v = Math.min(v, Math.max(0, (o.cv || 0) + (e.along - o.along - 7) * 0.9));
        // レース: 選手には、入っていかない(ゴールして流している・止まっている選手の手前で待つ。遅い選手を 後ろから通り抜けない。出してよい速さは js/race.js の yieldV)
        if (raceOn() && Race.yieldV) {
          const sz = e.kind === "car" && e.obj.userData.size;
          v = Math.min(v, Race.yieldV(e.along, e.sd, e.dir, e.kind === "car" ? (sz ? sz[1] / 3 : 0.85) : 0.3, e.kind === "car" ? (sz ? sz[0] / 2.5 : 1.9) : 0.4));
        }
        // 人・自転車: すぐ前で止まっている人(同じ向き・同じ線)には、入っていかない(信号や、選手の手前で待つ人どうしが、1か所に重ならないように)
        if (e.kind !== "car" && v > 0)
          for (const o of list) {
            if (o === e || o.kind === "car" || o.dir !== e.dir || (o.cv || 0) > 0.2) continue;
            const d = (o.along - e.along) * e.dir;
            if (d <= 0 || d > 0.9 || Math.abs((o.off == null ? 99 : o.off) - e.off) > 0.45) continue;
            v = 0;
            break;
          }
        // 速さは、すぐには変わらない(前は、1コマで止まり、1コマで全速になっていた)。止まる強さは、選手や前の車の手前で止まりきれるだけ強い。
        // 選手とぶつかったとき(raceHold)は、その場で止まる
        {
          const v0 = e.cv == null ? v : e.cv, stop = e.raceHold > now;
          const v1 = stop ? 0 : v > v0 ? Math.min(v, v0 + acc * dt) : Math.max(v, v0 - (e.kind === "car" ? 25 : 8) * dt);
          if (v < v0 - 0.02 - dt || (v < 0.3 && v1 < 0.5)) e.brkT = now + 0.25; // ブレーキの灯り(すぐに ちらつかないように、少し残す)
          v = v1;
        }
        e.cv = v;
        if (e.kind !== "car") Crowd.setNight(timeMode === "night" ? 0.14 : timeMode === "dusk" ? 0.06 : 0);
        if (e.kind === "car") {
          if (e.lamps === undefined) e.lamps = e.obj.children.filter((o) => o.userData.brake || o.userData.beam);
          const night = timeMode !== "day";
          for (const o of e.lamps) o.visible = o.userData.brake ? e.brkT > now : night;
        }
        e.along += e.dir * v * dt;
        ro = rideOff(e.along);
        const off0 = e.off;
        placeOff(e, dt, v, ro, block);
        const off = e.off;
        // 角を丸めた線(自分と同じ線)から横へずらした所。車・自転車は角をなめらかに曲がる
        // 道(ルート)の終わりより先は、終わりの向きのまま まっすぐ進む・まっすぐ来る(前は、終わりの1点に 車や人が重なって たまった。
        // レースでは、ゴールの先を流して走るので、道の終わりが目に入る)
        const p = lane(e.along, off), ex = Math.max(0, e.along - route.length), x = p.x + p.tx * ex, z = p.z + p.tz * ex;
        // 歩く人の高さ: 歩道の上(道の左の端より外)なら 17cm 上。上り下りは 0.2秒ほどで
        if (e.kind === "ped") {
          const hy = e.W >= 5.5 ? 0.17 * Math.max(0, Math.min(1, (off - e.L - 0.1) / 0.5)) : 0;
          e.hy = e.hy == null ? hy : e.hy + (hy - e.hy) * (1 - Math.exp(-dt * 9));
        }
        e.obj.position.set(x, H(x, z) + (e.hy || 0), z);
        // 向き: 実際に動いている向き(車線を変えるときは、少しななめを向く)。ばねで、なめらかに
        {
          const vf = Math.max(e.kind === "ped" ? 0.8 : 3, v) * e.dir, od = dt > 0 ? (off - off0) / dt : 0;
          e.obj.rotation.y = -angSpring(e.yw || (e.yw = {}), Math.atan2(p.tz * vf - p.tx * od, p.tx * vf + p.tz * od), e.kind === "ped" ? 6 : 10, dt);
        }
        if (e.obj.userData.step) e.obj.userData.step(dt, v);
        else if (e.kind === "ped") {
          const ph = (now * 6 + e.lane * 10) % (Math.PI * 2);
          // 止まっているとき(信号待ち)は動かさない
          const k = Math.min(1, v / 0.6), ud = e.obj.userData;
          ud.legs[0].rotation.z = Math.sin(ph) * 0.45 * k;
          ud.legs[1].rotation.z = -Math.sin(ph) * 0.45 * k;
          if (ud.arms) (ud.arms[0].rotation.z = -Math.sin(ph) * 0.4 * k), (ud.arms[1].rotation.z = Math.sin(ph) * 0.4 * k);
          if (ud.body) (ud.body.position.y = Math.abs(Math.cos(ph)) * 0.025 * k), (ud.body.rotation.y = Math.sin(ph) * 0.07 * k);
        } else if (e.kind === "bike") e.obj.userData.pose(dt * 7, (v * dt) / 0.34);
        // 自分との位置関係
        const rel = e.along - s.along;
        const myOff = ro;
        if (!aft && e.rel0 != null && Math.sign(rel) !== Math.sign(e.rel0) && Math.abs(rel) < 20) {
          const gap = Math.abs(off - myOff) - e.w / 2 - 0.35;
          if (e.kind === "car" && e.dir > 0 && rel > 0 && gap < 1.1) pop("ヒヤリ!", 300, "warn");
          else if ((e.kind === "ped" || e.kind === "bike") && rel < 0 && e.dir > 0) {
            passed++;
            if (gap < 0.9) pop("すり抜け", 50);
          } else if ((e.kind === "ped" || e.kind === "bike") && rel < 0) passed += 0; // すれ違い
        }
        e.rel0 = rel;
        if (rel < -80 || rel > 300) {
          scene.remove(e.obj);
          Crowd.drop(e.obj); // 小物の形などは、その人だけのもの
          list.splice(i, 1);
        }
      }
      if (aft) return;
      // 車線の注意: 後ろから車・向こうから車(狭い道)
      const back = list.some((e) => e.kind === "car" && e.dir > 0 && e.along < s.along && s.along - e.along < 35);
      const r0 = Roads.ride(s.along);
      const front = r0 && r0.W < 5.5 && list.some((e) => e.kind === "car" && e.dir < 0 && e.along > s.along && e.along - s.along < 60);
      const el = $("ct-lane");
      el.textContent = back ? "後ろから車 ⚠" : front ? "対向車 ⚠" : r0 ? (r0.W >= 9 ? "車道の左端" : r0.W >= 5.5 ? "車道の左端(2車線)" : "狭い道(左端)") : "";
      el.className = "ct-lane" + (back || front ? " warn" : "");
      $("ct-score").innerHTML = `<b>${score.toLocaleString()}</b><small>抜いた人 ${passed}</small>`;
    }
    // レース: 工事の車線規制をよけて、右へ寄る幅(マイナス)
    function blockOf(e, ro) {
      const b = Math.max(Race.block(e.along - 3), Race.block(e.along + 3), Race.block(e.along + 12), Race.block(e.along + 24)), half = e.kind === "car" ? (e.obj.userData.size ? e.obj.userData.size[1] / 1.5 : 1.75) / 2 : 0.35;
      return b > -50 ? -Math.max(0, b + half + 0.45 - (ro - ((e.bo == null ? laneOff(e, roadAt(e.along, Q), ro) : e.bo) + (e.sh || 0)))) : 0;
    }
    // 画面の真ん中に、得点の小さな文字を浮かべる
    function pop(text, pts, cls = "") {
      // レース・モードでは、得点の表示は出さない(ヒヤリは、小さなダッシュになる)
      if (raceOn()) return void Race.near(text);
      score += pts;
      const el = document.createElement("div");
      el.className = "ct-pop " + cls;
      el.textContent = `${text} +${pts}`;
      $("ct-pops").appendChild(el);
      setTimeout(() => el.remove(), 1400);
      if (pts >= 300) banner(`${text}+${pts}`, 1.6);
    }
    // 自分の前(-2〜+8m)の、走る線の近くに人や自転車がいたら、右へよける幅(m)
    function dodge(along) {
      const r = Roads.ride(along), my = r ? r.off : 0;
      let d = 0;
      for (const e of list) {
        if (e.kind === "car") continue;
        const rel = e.along - along;
        if (rel < -2 || rel > 8) continue;
        const off = e.off == null ? laneOff(e, roadAt(e.along, Q), rideOff(e.along)) : e.off;
        // 相手の右側を、肩と肩で約0.55m あけて通る(自分の半分の幅 0.25m)。off は大きいほど左。
        // 歩道を歩く人など、もう十分はなれている相手(off - my が大きい)は、よけない
        const need = e.w / 2 + 0.8 - (off - my);
        if (off > my - 1.2 && need > d) d = need;
      }
      return Math.min(1.2, Math.max(0, d));
    }
    // レース用: 車・人の横の位置(自転車の走る線から右へ何m。riderPos の side と同じ向き)
    const sideOf = (e) => {
      if (e.sd != null) return e.sd;
      const ro = rideOff(e.along);
      return ro - laneOff(e, roadAt(e.along, Q), ro);
    };
    return { update, dodge, forget, side: sideOf, score: () => score, passed: () => passed, _tpl: templates, objs: () => list.map((e) => e.obj), list: () => list };
  })();

  // ---------- 信号と交差点 ----------
  // OpenStreetMap の信号の点(日本では交差点名が付いていることが多い)を、走り出す前にルートのまわりだけ取る。
  // 取れなかったときは、PLATEAU の道路データの「交差点」から、広い道どうしの交差点に信号があるとみなす(推定)。
  // 信号は 60秒の周期(青35・黄3・赤22)で変わり、赤と黄では自分もライバルも停止線で止まる。
  const Signals = (() => {
    let list = []; // { along, name, phase, est, mesh, lamps }
    let source = "";
    const CYCLE = 60, G = 35, Y = 3;
    const OVERPASS = ["https://overpass-api.de/api/interpreter", "https://overpass.kumi.systems/api/interpreter", "https://overpass.private.coffee/api/interpreter"];
    function stateAt(sg, t) {
      const x = (((t + sg.phase) % CYCLE) + CYCLE) % CYCLE;
      return x < G ? "g" : x < G + Y ? "y" : "r";
    }
    function left(sg, t) {
      const x = (((t + sg.phase) % CYCLE) + CYCLE) % CYCLE;
      return x < G ? G - x : x < G + Y ? G + Y - x : CYCLE - x;
    }
    // 点をルートに投影(ルートから18m以内のものだけ)
    function onRoute(lat, lon) {
      const [x, z] = project(lat, lon);
      let best = 18, along = null;
      const { xy, cum } = route;
      for (let i = 0; i < xy.length - 1; i++) {
        const a = xy[i], b = xy[i + 1], vx = b[0] - a[0], vz = b[1] - a[1], L2 = vx * vx + vz * vz;
        if (!L2) continue;
        const t = Math.max(0, Math.min(1, ((x - a[0]) * vx + (z - a[1]) * vz) / L2));
        const d = Math.hypot(x - a[0] - vx * t, z - a[1] - vz * t);
        if (d < best) (best = d), (along = cum[i] + Math.sqrt(L2) * t);
      }
      return along;
    }
    async function prepare() {
      const key = "city_sig:" + route.points.length + ":" + route.length.toFixed(0) + ":" + route.points[0].join(",");
      try {
        const c = JSON.parse(localStorage.getItem(key) || "null");
        if (c && Date.now() - c.t < 14 * 864e5) return use(c.nodes, "OpenStreetMap");
      } catch (e) {}
      let la0 = 90, la1 = -90, lo0 = 180, lo1 = -180;
      for (const [la, lo] of route.points) (la0 = Math.min(la0, la)), (la1 = Math.max(la1, la)), (lo0 = Math.min(lo0, lo)), (lo1 = Math.max(lo1, lo));
      const m = 0.0015, box = `${(la0 - m).toFixed(5)},${(lo0 - m).toFixed(5)},${(la1 + m).toFixed(5)},${(lo1 + m).toFixed(5)}`;
      const q = `[out:json][timeout:20];(node["highway"="traffic_signals"](${box});node["crossing"="traffic_signals"](${box}););out;`;
      for (const url of OVERPASS) {
        try {
          const ctl = new AbortController(), to = setTimeout(() => ctl.abort(), 15000);
          const res = await fetch(url, { method: "POST", body: "data=" + encodeURIComponent(q), headers: { "Content-Type": "application/x-www-form-urlencoded" }, signal: ctl.signal });
          clearTimeout(to);
          if (!res.ok) continue;
          const j = await res.json();
          const nodes = (j.elements || []).map((e) => [e.lat, e.lon, (e.tags && (e.tags.name || e.tags["name:ja"])) || ""]);
          try {
            localStorage.setItem(key, JSON.stringify({ t: Date.now(), nodes }));
          } catch (e) {}
          return use(nodes, "OpenStreetMap");
        } catch (e) {}
      }
      source = "";
    }
    function use(nodes, src) {
      const pts = [];
      for (const [la, lo, name] of nodes) {
        const a = onRoute(la, lo);
        if (a != null) pts.push({ along: a, name });
      }
      pts.sort((a, b) => a.along - b.along);
      // ひとつの交差点の信号(四隅・歩行者用)を、まとめる
      list = [];
      for (const p of pts) {
        const last = list[list.length - 1];
        if (last && p.along - last.along < 35) {
          if (!last.name && p.name) last.name = p.name;
          continue;
        }
        list.push({ along: p.along, name: p.name, phase: hash(Math.round(p.along)) * CYCLE, est: false });
      }
      list = list.filter((s) => s.along > 25 && s.along < route.length - 15);
      source = src;
    }
    // データがないときの推定: 道路の交差点のうち、走っている道が広い(5.5m以上)ところ
    function infer() {
      if (source) return;
      const xs = Roads.crossings();
      const have = new Set(list.map((s) => Math.round(s.along / 30)));
      for (const [a0, a1] of xs) {
        const c = (a0 + a1) / 2, r = Roads.ride(a0 - 10) || Roads.ride(a1 + 10);
        if (!r || r.W < 5.5 || have.has(Math.round(c / 30)) || c < 25 || c > route.length - 15) continue;
        if (list.some((s) => Math.abs(s.along - c) < 40)) continue;
        list.push({ along: c, name: "", phase: hash(Math.round(c)) * CYCLE, est: true });
        have.add(Math.round(c / 30));
      }
      list.sort((a, b) => a.along - b.along);
    }
    // 次の信号(along より先)
    const next = (along) => list.find((s) => s.along > along - 2);
    // 止まるべきなら、その場所で出せる最高速度(m/s)を返す(止まらなくてよければ 99)
    // 止まるのは大きな交差点だけ。小さな交差点の信号と、信号で左折する所は、見えていても止まらずに進む
    function must(sg) {
      if (sg.must != null && sg.mustN > 3) return sg.must;
      const a = at(Math.max(0, sg.along - 14)), b = at(Math.min(route.length, sg.along + 14));
      const left = a.tx * b.tz - a.tz * b.tx < -0.55;
      let span = 0;
      for (const [a0, a1] of Roads.crossings()) if (a0 - 8 < sg.along && a1 + 8 > sg.along) span = Math.max(span, a1 - a0);
      const r = Roads.ride(sg.along - 12) || Roads.ride(sg.along + 12);
      // 横切る道の幅(交差点の長さ)が14m以上か、自分の道が11m以上なら「大きな交差点」
      const big = span >= 14 || (r && r.W >= 11);
      sg.mustN = (sg.mustN || 0) + (span > 0 || r ? 4 : 1); // 道の形が届くまでは決めきらない
      return (sg.must = big && !left);
    }
    function limit(along, t, v) {
      const sg = next(along);
      if (!sg || !must(sg)) return 99;
      const stop = sg.along - 6, d = stop - along; // 停止線は信号の6m手前
      if (d < -1) return 99;
      const st = stateAt(sg, t);
      // 黄色: 止まれる距離なら止まる。止まれなければそのまま行く
      if (st === "g") return 99;
      // 黄色のうちに停止線を越えられるときだけ、そのまま行く
      if (st === "y" && d < v * left(sg, t) - 0.5) return 99;
      return d <= 0.3 ? 0 : Math.sqrt(2 * 2.5 * Math.max(0, d));
    }
    // 赤のあいだは、停止線を絶対に越えさせない(a0 から a1 へ進もうとしたときの、進んでよい位置を返す)
    function gate(a0, a1, t) {
      for (const sg of list) {
        const stop = sg.along - 6;
        if (stop < a0 - 0.5) continue;
        if (stop >= a1) break;
        if (must(sg) && stateAt(sg, t) === "r") return Math.max(a0, stop);
      }
      return a1;
    }
    // ---- 3D: 停止線の向こう側(左)に、横向きの信号機(左から青・黄・赤) ----
    let M = null;
    function build(sg) {
      const THREE = T();
      if (!M) M = { pole: new THREE.MeshLambertMaterial({ color: 0x8e9196 }), box: new THREE.MeshLambertMaterial({ color: 0x2b2d31 }), off: new THREE.MeshLambertMaterial({ color: 0x1a1c1f }), g: new THREE.MeshBasicMaterial({ color: 0x19e8a8 }), y: new THREE.MeshBasicMaterial({ color: 0xffb21a }), r: new THREE.MeshBasicMaterial({ color: 0xff2a2a }), line: new THREE.MeshBasicMaterial({ color: 0xf2f2ee }) };
      if (!M.lin) (M.lin = true), [M.pole, M.box, M.off].forEach((m) => m.color.convertSRGBToLinear()); // 見た目の色 → 描く色
      const g = new THREE.Group();
      const p = at(sg.along + 4), r = Roads.ride(sg.along + 4) || Roads.ride(sg.along - 12);
      const Lft = r ? r.off + 1.6 : 4; // 道の左端の外
      let x = p.x + p.tz * Lft, z = p.z - p.tx * Lft, out = 0;
      // 柱は、横切る道の車道の上には立てない(道の外へ押し出すか、前後にずらす。押し出した分だけ腕を長くする)
      sg.cov = Roads.covered(x, z);
      sg.cx = x;
      sg.cz = z;
      const sp = Curb.spot(x, z, p.tz, -p.tx, p.tx, p.tz, 0.2, 3);
      if (sp) [x, z, out] = sp;
      const y = H(x, z);
      const pole = new THREE.Mesh(new THREE.CylinderGeometry(0.11, 0.13, 6.2, 8), M.pole);
      pole.position.set(0, 3.1, 0);
      g.add(pole);
      const reach = Math.min(6, (r ? r.W : 5) * 0.55) + Math.min(2.5, out); // 腕が道の上へ伸びる
      const arm = new THREE.Mesh(new THREE.BoxGeometry(0.1, 0.1, reach), M.pole);
      arm.position.set(0, 5.9, reach / 2);
      g.add(arm);
      const head = new THREE.Group();
      head.position.set(-0.2, 5.6, reach - 0.4);
      const body = new THREE.Mesh(new THREE.BoxGeometry(0.28, 0.42, 1.25), M.box);
      head.add(body);
      const lamps = {};
      [["g", -0.4], ["y", 0], ["r", 0.4]].forEach(([k, zz]) => {
        const l = new THREE.Mesh(new THREE.CircleGeometry(0.14, 16), M.off);
        l.rotation.y = -Math.PI / 2;
        l.position.set(-0.15, 0, zz);
        head.add(l);
        lamps[k] = l;
      });
      g.add(head);
      g.position.set(x, y, z);
      // 腕(+z)が道の中央(右)へ、ランプ(−x)が自分(手前)を向くように
      g.rotation.y = -Math.atan2(p.tz, p.tx);
      // 停止線は Roads が路面にそわせて描く(止まる位置 = 信号の6m手前)
      g.traverse((o) => o.isMesh && (o.castShadow = true));
      scene.add(g);
      sg.mesh = g;
      sg.lamps = lamps;
    }
    function update(along, t) {
      infer();
      for (const sg of list) {
        const d = sg.along - along;
        if (d > -60 && d < 450) {
          // 道の形が届く前に立てた柱は、届いたら立て直す(車道の上に立たないように)
          if (sg.mesh && !sg.cov && Roads.covered(sg.cx, sg.cz)) (scene.remove(sg.mesh), (sg.mesh = null));
          if (!sg.mesh) build(sg);
          const st = stateAt(sg, t);
          for (const k of ["g", "y", "r"]) sg.lamps[k].material = k === st ? M[k] : M.off;
        } else if (sg.mesh) {
          scene.remove(sg.mesh);
          if (sg.line) scene.remove(sg.line);
          sg.mesh = sg.line = null;
        }
      }
      // 次の信号: 上の「次:」と、左下の表示
      const sg = next(along), el = $("ct-sig");
      if (!sg || sg.along - along > 600) {
        el.textContent = "";
        return null;
      }
      const st = stateAt(sg, t), sec = Math.ceil(left(sg, t));
      el.innerHTML = `<i class="sig ${st}"></i>${sg.name ? esc(sg.name) : "交差点"}${sg.est ? "(推定)" : ""} ${Math.max(0, Math.round(sg.along - along))}m <small>${st === "g" ? "青" : st === "y" ? "黄" : "赤"} あと${sec}秒</small>`;
      return sg;
    }
    return { prepare, update, limit, gate, next, stateAt, list: () => list, source: () => source };
  })();

  // ---------- 大きな見出し(町名・目印・ラスト1km・ゴール) ----------
  let bannerTo = 0, lastTown = "", lastBanner = "";
  function banner(text, sec = 2.6) {
    const el = $("ct-banner");
    if (!el || (text === lastBanner && !el.hidden)) return;
    lastBanner = text;
    el.textContent = text;
    el.hidden = false;
    el.classList.remove("in");
    void el.offsetWidth;
    el.classList.add("in");
    clearTimeout(bannerTo);
    bannerTo = setTimeout(() => (el.hidden = true), (sec * 1000) / Math.min(3, Math.max(1, sim ? sim.speedX / 2 : 1)));
  }
  // 次の目印(この先1.5km以内の駅・施設)までの距離
  function nextMark() {
    let best = null;
    for (const t of tiles.values()) {
      const inf = t.state === "ok" && t.group && t.group.userData.info;
      for (const lm of (inf && inf.lms) || []) {
        const d = lm.along - sim.along;
        if (d > 20 && d < 1500 && (!best || d < best.d || (lm.big && !best.big && d < best.d + 300))) best = { name: lm.name, icon: lm.icon, d, big: lm.big };
      }
    }
    const left = Math.max(0, goalLen() - sim.along);
    $("ct-next").textContent = best && best.d < left ? `次: ${best.icon} ${best.name} ${Math.round(best.d)}m` : `ゴールまで ${left >= 1000 ? (left / 1000).toFixed(1) + "km" : Math.round(left) + "m"}`;
  }
  function townBanner(town) {
    if (town && town !== lastTown) {
      if (lastTown) banner(town.replace(/[一二三四五六七八九十]+丁目$/, ""));
      lastTown = town;
    }
    const left = goalLen() - sim.along;
    if (left < 1000 && left > 960) banner("ラスト1km");
    if (left < 300 && left > 270) banner("ゴール目前!");
  }

  // 実物の建物が届いた所では、地図の(仮の)建物を隠す
  function syncPlaceholders() {
    const g = typeof G3 !== "undefined" && G3.on();
    for (const t of tiles.values())
      for (const ch of (t.group && t.group.userData.chunks) || []) {
        ch.mesh.visible = !g && !(plateauOn && Plateau.hasAt(ch.cx, ch.cz));
        osmDetailMaybe(ch);
      }
    // まとめた形(地図の建物の細部)も、見える塊に合わせてすぐ作り直す
    for (const t of tiles.values()) if (t.group && t.group.userData.chunks) osmMerge(t.group);
  }

  // ---------- Googleの3D(Photorealistic 3D Tiles: Googleマップの3Dと同じ写真の街) ----------
  // 使う人の Google Maps Platform の APIキー(端末にだけ保存)で読む。Googleマップのロゴと、データの出典を画面に出す。
  // 3D Tiles の座標(地心)を、アプリの平面(x=東, y=上, z=南)に合わせる。誤差が出ないよう、自分の近くを基準点にして400mごとに置き直す。
  const G3 = (() => {
    let tiles = null, on = false, starting = null, anchor = null, groundH = 80, err = "", models = 0, t0 = 0;
    const ray = { caster: null, tick: 0, me: 0, rival: 0 };
    const getKey = () => {
      try {
        return localStorage.getItem("city_gkey") || "";
      } catch (e) {
        return "";
      }
    };
    // 使った回数(この端末・今月と今日)。Googleの料金は「開始1回」ごとに数えるので、無料の範囲(月1,000回)を
    // 超えないように、この端末では 月450回・1日20回 で止める(PCとスマホの2台で使っても900回まで)
    const CAP_M = 450, CAP_D = 20;
    const usage = () => {
      const d = new Date(), m = d.getFullYear() + "-" + (d.getMonth() + 1), day = m + "-" + d.getDate();
      let u = null;
      try {
        u = JSON.parse(localStorage.getItem("city_g3use") || "null");
      } catch (e) {}
      if (!u || u.m !== m) u = { m, n: 0, day, dn: 0 };
      if (u.day !== day) (u.day = day), (u.dn = 0);
      return u;
    };
    const overCap = () => {
      const u = usage();
      return u.n >= CAP_M ? `今月の上限(${CAP_M}回)に達しました` : u.dn >= CAP_D ? `今日の上限(${CAP_D}回)に達しました` : "";
    };
    const countUse = () => {
      const u = usage();
      u.n++;
      u.dn++;
      try {
        localStorage.setItem("city_g3use", JSON.stringify(u));
      } catch (e) {}
    };
    async function start() {
      if (tiles || starting) return starting;
      if (overCap()) return (err = overCap() + "。料金がかからないように、Googleの3Dを止めています"), null;
      countUse();
      starting = (async () => {
        const THREE = T();
        const [lib, plug, { GLTFLoader }, { DRACOLoader }] = await Promise.all([
          import("3d-tiles-renderer"),
          import("3d-tiles-renderer/plugins"),
          import("three/examples/jsm/loaders/GLTFLoader.js"),
          import("three/examples/jsm/loaders/DRACOLoader.js"),
        ]);
        tiles = new lib.TilesRenderer();
        tiles.registerPlugin(new plug.GoogleCloudAuthPlugin({ apiToken: getKey(), autoRefreshToken: true }));
        // 細かさ(小さいほど細かい)。スマホは軽めに
        tiles.errorTarget = innerWidth < 900 ? 12 : 6;
        // 同時に取りに行く数・ほどく数を増やす(はじめの粗い形から、細かい形に早く切り替わるように)
        try {
          tiles.downloadQueue.maxJobs = innerWidth < 900 ? 12 : 24;
          tiles.parseQueue.maxJobs = innerWidth < 900 ? 3 : 6;
        } catch (e) {}
        tiles.lruCache.minSize = innerWidth < 900 ? 300 : 900;
        tiles.lruCache.maxSize = innerWidth < 900 ? 500 : 1600;
        const draco = new DRACOLoader();
        draco.setDecoderPath("js/vendor/draco/");
        const gl = new GLTFLoader(tiles.manager);
        gl.setDRACOLoader(draco);
        tiles.manager.addHandler(/\.gltf$/, gl);
        tiles.addEventListener("load-model", (e) => {
          models++;
          if (e && e.scene) flatPatch(e.scene);
        });
        tiles.setCamera(camera);
        tiles.setResolutionFromRenderer(camera, renderer);
        tiles.group.matrixAutoUpdate = false;
        scene.add(tiles.group);
        ray.caster = new THREE.Raycaster();
        ray.caster.firstHitOnly = true;
        t0 = Date.now();
        place(sim ? sim.along : 0, true);
      })().catch((e) => {
        err = "読み込めませんでした(" + String((e && e.message) || e).slice(0, 40) + ")";
        tiles = null;
        starting = null;
      });
      return starting;
    }
    // ---- 近くの補正 ----
    // Googleの3Dは空から撮った写真で作った形なので、道の高さから見ると建物も道も溶けて見える。
    // そこで自分のまわり(600mまで)は、Googleの形を地面の高さへ押しつぶして「写真を貼った地面」にし、
    // その上に、形のきれいな建物(国のデータ)と道路を立てる。700mより先は Google の街をそのまま見せる(遠くはきれいに見える)。
    const FL = { R1: 600, R2: 700, size: 1760, n: 128 };
    const flatU = { uFlatH: { value: null }, uFlatC: { value: null }, uFlatR: { value: null } };
    let flatAt = null;
    function flatPatch(root) {
      const THREE = T();
      if (!flatU.uFlatC.value) (flatU.uFlatC.value = new THREE.Vector4(0, 0, FL.size, 0)), (flatU.uFlatR.value = new THREE.Vector4(0, 0, FL.R1, FL.R2));
      root.traverse((o) => {
        const m = o.isMesh && o.material;
        if (!m || m.userData.flat) return;
        m.userData.flat = true;
        m.onBeforeCompile = (sh) => {
          Object.assign(sh.uniforms, flatU);
          sh.vertexShader = "uniform sampler2D uFlatH;\nuniform vec4 uFlatC;\nuniform vec4 uFlatR;\n" + sh.vertexShader.replace("#include <project_vertex>", `
            vec4 mvPosition = modelMatrix * vec4(transformed, 1.0);
            if (uFlatC.w > 0.5) {
              float fk = smoothstep(uFlatR.z, uFlatR.w, distance(mvPosition.xz, uFlatR.xy));
              float fh = texture2D(uFlatH, (mvPosition.xz - uFlatC.xy) / uFlatC.z + 0.5).r;
              // 近く: 地面の高さ(少し下)へ。高さの順番だけは残す(屋根や木の上が上になる。空から見た写真と同じ)
              mvPosition.y = mix(fh - 0.1 + (mvPosition.y - fh) * 0.003, mvPosition.y, fk);
            }
            mvPosition = viewMatrix * mvPosition;
            gl_Position = projectionMatrix * mvPosition;`);
        };
        m.customProgramCacheKey = () => "g3flat";
        m.needsUpdate = true;
      });
    }
    // 自分のまわりの地面の高さを、小さな絵(128×128・1760m四方)にして渡す。90m動くごとに作り直す
    function flatUpdate(p) {
      const THREE = T();
      if (!flatU.uFlatC.value) (flatU.uFlatC.value = new THREE.Vector4(0, 0, FL.size, 0)), (flatU.uFlatR.value = new THREE.Vector4(0, 0, FL.R1, FL.R2));
      flatU.uFlatR.value.set(p.x, p.z, FL.R1, FL.R2);
      flatU.uFlatC.value.w = 1;
      if (flatAt && Math.hypot(p.x - flatAt[0], p.z - flatAt[1]) < 90) return;
      flatAt = [p.x, p.z];
      const n = FL.n, a = new Float32Array(n * n);
      for (let j = 0; j < n; j++) for (let i = 0; i < n; i++) a[j * n + i] = H(p.x + ((i + 0.5) / n - 0.5) * FL.size, p.z + ((j + 0.5) / n - 0.5) * FL.size);
      const old = flatU.uFlatH.value;
      const tx = new THREE.DataTexture(a, n, n, THREE.RedFormat, THREE.FloatType);
      tx.magFilter = tx.minFilter = renderer.extensions.has("OES_texture_float_linear") ? THREE.LinearFilter : THREE.NearestFilter;
      tx.needsUpdate = true;
      flatU.uFlatH.value = tx;
      flatU.uFlatC.value.set(p.x, p.z, FL.size, 1);
      if (old) old.dispose();
    }
    // 基準点(自分のいる所)を置き直し、地心座標 → アプリの平面 の変換を作る
    function place(along, force) {
      if (!tiles) return;
      const THREE = T();
      const p = at(along);
      if (!force && anchor && Math.hypot(p.x - anchor.x, p.z - anchor.z) < 400) return;
      anchor = { x: p.x, z: p.z };
      const lat = route.lat0 - p.z / route.kz, lon = route.lon0 + p.x / route.kx;
      const D = Math.PI / 180, A = 6378137, E2 = 0.00669437999014;
      const sl = Math.sin(lat * D), N = A / Math.sqrt(1 - E2 * sl * sl), M = (A * (1 - E2)) / Math.pow(1 - E2 * sl * sl, 1.5);
      const sx = route.kx / (N * Math.cos(lat * D) * D), sz = route.kz / (M * D);
      const enu = new THREE.Matrix4();
      tiles.ellipsoid.getEastNorthUpFrame(lat * D, lon * D, enu);
      const toApp = new THREE.Matrix4().set(1, 0, 0, 0, 0, 0, 1, 0, 0, -1, 0, 0, 0, 0, 0, 1); // (東, 北, 上) → (x, y, z) = (東, 上, -北)
      // 縮尺は東西と南北でわずかに違う(0.3%ほど)。3D Tiles の細かさの計算が狂わないよう、平均の1つにそろえる(400mで1m未満の差)
      const k = (sx + sz) / 2;
      const m = new THREE.Matrix4().makeTranslation(p.x, -groundH, p.z).multiply(new THREE.Matrix4().makeScale(k, k, k)).multiply(toApp).multiply(enu.invert());
      tiles.group.matrix.copy(m);
      tiles.group.matrixWorldNeedsUpdate = true;
      tiles.group.updateMatrixWorld(true);
    }
    // 地面の高さ: 自分の真下を測って、道路の面が y=0 になるようにする
    function groundAt(x, z) {
      const THREE = T();
      // タイヤの下の狭い範囲を9点測り、低いほうから3番目を路面とする
      // (いちばん低い点だと、くぼみに合わせてしまいタイヤが沈む。高い点は車や木)
      const ys = [];
      for (const [dx, dz] of [[0, 0], [0.5, 0], [-0.5, 0], [0, 0.5], [0, -0.5], [0.9, 0.9], [-0.9, 0.9], [0.9, -0.9], [-0.9, -0.9]]) {
        ray.caster.set(new THREE.Vector3(x + dx, 400, z + dz), new THREE.Vector3(0, -1, 0));
        const hit = ray.caster.intersectObject(tiles.group, true)[0];
        if (hit) ys.push(hit.point.y);
      }
      if (!ys.length) return null;
      ys.sort((a, b) => a - b);
      return ys[Math.min(ys.length - 1, 2)];
    }
    function update(dt) {
      if (!on || !tiles) return;
      const s = sim;
      place(s.along);
      if ((ray.tick += dt) > 0.12) {
        ray.tick = 0;
        const p = at(s.along);
        // 道のまん中ではなく、自分のタイヤの真下で測る
        const mp = typeof me !== "undefined" && me && me.g ? me.g.position : p;
        const g = groundAt(mp.x, mp.z);
        const want = typeof me !== "undefined" && me && me.g ? mp.y : H(p.x, p.z);
        if (g != null && Math.abs(g - want) < 60) {
          groundH += (g - want) * 0.85;
          place(s.along, true);
        }
        // ライバルも、実際に走っている所(角を丸めた線の上)の真下で測る
        const r = riderPos(s.rAlong, 1.1);
        const gr = Math.hypot(r.x - p.x, r.z - p.z) < 600 ? groundAt(r.x, r.z) : null;
        ray.rival = gr != null && Math.abs(gr - H(r.x, r.z)) < 40 ? gr : H(r.x, r.z);
      }
      flatUpdate(at(s.along));
      camera.updateMatrixWorld();
      tiles.setResolutionFromRenderer(camera, renderer);
      tiles.update();
      if (!err && !models && Date.now() - t0 > 20000) {
        // 届かないときは、自前の街に戻して走り続ける
        err = "街が届きません。APIキーと、Map Tiles API の有効化・請求先の設定を確かめてください";
        on = false;
        tiles.group.visible = false;
        $("ct-google").checked = false;
        syncGoogle();
        ticker("Googleの3Dが読めないので、いつもの街で走ります", "opp");
      }
    }
    function credits() {
      if (!tiles) return "";
      const list = [];
      try {
        for (const a of tiles.getAttributions()) if (a.type === "string" && a.value) list.push(a.value);
      } catch (e) {}
      return list.join(" ・ ");
    }
    return {
      usage: () => Object.assign(usage(), { capM: CAP_M, capD: CAP_D, over: overCap() }),
      _flat: [flatPatch, flatUpdate],
      getKey,
      setKey(k) {
        try {
          localStorage.setItem("city_gkey", (k || "").trim());
        } catch (e) {}
      },
      async set(v) {
        on = v && !!getKey();
        if (on) await start();
        if (on && !tiles && !starting) on = false; // 上限で始められなかった
        if (tiles) tiles.group.visible = on;
        return on;
      },
      on: () => on && !!tiles,
      // 細かい形まで届いたか(取りに行っているものがなくなって1秒たった)。走り出す前に待つのに使う
      ready() {
        if (!on || err) return true;
        if (!tiles) return false;
        const st = tiles.stats || {};
        const busy = (st.downloading || 0) + (st.parsing || 0);
        if (busy || models < 30) return (ray.idle = 0), false;
        if (!ray.idle) ray.idle = Date.now();
        return Date.now() - ray.idle > 1000;
      },
      update,
      credits,
      rivalY: () => ray.rival,
      err: () => err,
      models: () => models,
    };
  })();
  // ---------- ストリートビュー(道の目線の、本物の写真)で走る ----------
  // Google の地図の部品(Maps JavaScript API)のストリートビューを画面いっぱいに出し、走った分だけ写真を先へ進める。
  // 写真は十数mおきにしかないので、景色は数秒ごとに切り替わる(なめらかな3Dにはならない)。
  // 料金は「ストリートビューを開いた回数」で数えるはずなので、1回のライドで1回だけ開く。この端末では1日20回・月450回で止める。
  const SV = (() => {
    let on = false, err = "", el = null, lastAlong = -1e9, busy = false, lastId = "", hdg = null, povT = 0, miss = 0, failed = false, tryAt = 0, why = "", told = false;
    const CAP_M = 450, CAP_D = 20;
    const usage = () => {
      const d = new Date(), m = d.getFullYear() + "-" + (d.getMonth() + 1), day = m + "-" + d.getDate();
      let u = null;
      try {
        u = JSON.parse(localStorage.getItem("city_svuse") || "null");
      } catch (e) {}
      if (!u || u.m !== m) u = { m, n: 0, day, dn: 0 };
      if (u.day !== day) (u.day = day), (u.dn = 0);
      return u;
    };
    const over = () => {
      const u = usage();
      return u.n >= CAP_M ? `今月の上限(${CAP_M}回)に達しました` : u.dn >= CAP_D ? `今日の上限(${CAP_D}回)に達しました` : "";
    };
    // ストリートビューは、別のページ(sv.html)を画面いっぱいに埋めこんで出す。
    // この画面の中に直接作ると、見た目の決まり(CSS)や大きさの影響で、写真が真っ黒になることがあった。
    let frame = null, ready = false, hello = false, status = "", draw = "", logs = "", toldLog = false;
    const post = (m) => frame && frame.contentWindow && frame.contentWindow.postMessage(Object.assign({ sv: 1 }, m), location.origin);
    function fail(text) {
      err = text;
      failed = true;
      stop();
      try {
        localStorage.setItem("city_sv", "0");
      } catch (e) {}
      ticker("ストリートビューを表示できないので、3Dの街に戻しました。" + err, "opp");
    }
    window.addEventListener("message", (e) => {
      const d = e.data;
      if (e.origin !== location.origin || !d || !d.sv || !frame || e.source !== frame.contentWindow) return;
      if (d.t === "hello") (hello = true), post({ t: "key", key: G3.getKey() });
      else if (d.t === "ready") ready = true;
      else if (d.t === "auth") fail("キーで Maps JavaScript API が使えません。Google Cloud で「Maps JavaScript API」を有効にして、キーの「API の制限」にも加えてください");
      else if (d.t === "fail") fail(d.why || "");
      else if (d.t === "status") status = d.s;
      else if (d.t === "draw") draw = d.s;
      else if (d.t === "log") {
        logs = (logs + " / " + d.why).slice(-160);
        if (!toldLog) (toldLog = true), ticker("ストリートビューの中でエラー: " + d.why, "opp");
      }
      else if (d.t === "ok") (busy = false), (miss = 0), (lastId = d.id);
      else if (d.t === "miss") {
        busy = false;
        miss++;
        why = d.why || "";
        // 3回続けて取れなかったら、理由を1度だけ知らせる
        if (miss === 3 && !told) (told = true), ticker(`ストリートビューの写真を取れません(${why || "理由不明"})。3Dの街で走ります`, "opp");
      }
    });
    async function start() {
      err = "";
      if (!G3.getKey()) return (err = "APIキーを入れてください"), false;
      if (failed) return (err = "キーで Maps JavaScript API が使えません(Google Cloud で有効にして、キーの「API の制限」に加えたあと、ページを読み込み直してください)"), false;
      if (!frame && over()) return (err = over() + "。料金がかからないように止めています"), false;
      if (!el) {
        el = document.createElement("div");
        el.className = "ct-sv off";
        el.innerHTML = `<iframe class="ct-sv-pano" title="ストリートビュー" tabindex="-1"></iframe><div class="ct-sv-rival" hidden><i></i><b></b></div><div class="ct-sv-bike"></div>`;
        $("ct-view").appendChild(el);
      }
      if (!frame) {
        const u = usage();
        u.n++;
        u.dn++;
        try {
          localStorage.setItem("city_svuse", JSON.stringify(u));
        } catch (e) {}
        frame = el.firstChild;
        const me = document.querySelector('script[src*="js/city.js"]');
        frame.src = "sv.html" + (me && me.src.includes("?") ? "?" + me.src.split("?")[1] : "");
      }
      el.classList.add("off"); // 最初の写真が届いてから出す
      on = true;
      lastAlong = -1e9;
      lastId = "";
      miss = 0;
      busy = false;
      return true;
    }
    function stop() {
      on = false;
      if (el) el.classList.add("off");
      const c = $("ct-sv");
      if (c) c.checked = false;
    }
    // 走っている向き(北=0・東=90)
    const heading = (p) => ((Math.atan2(p.tx, -p.tz) * 180) / Math.PI + 360) % 360;
    function update(dt, p, s) {
      if (!on || !ready) return;
      // 向き: 道の向きへ、なめらかに回す
      const want = heading(p);
      if (hdg == null || isNaN(hdg)) hdg = want;
      hdg = (hdg + ((((want - hdg) % 360) + 540) % 360 - 180) * Math.min(1, dt * 2.5) + 360) % 360;
      // 向きは、変わったときだけ送る(毎回送ると、写真の読み込みのじゃまになることがある)
      if ((povT += dt) > 0.15 && !isNaN(hdg) && (sentH == null || Math.abs(hdg - sentH) > 0.4)) (povT = 0), (sentH = hdg), post({ t: "pov", h: hdg });
      // いまの道のりを毎コマ知らせる(写真を、進んだ分だけ大きくして、前へ進んで見せるため)
      post({ t: "at", a: s.along });
      // 写真を先へ進める: 25mごと(速いときは、3秒に1回までに間引く)。
      // まだ1枚も出せていない間(出発地点のそばに写真が無いなど)は、2秒おきに、範囲を広げて探し直す
      const step = Math.max(25, s.v * s.speedX * 3), now = performance.now();
      if (busy && now - tryAt > 6000) busy = false; // 返事が来ないとき
      const retry = (!lastId || miss > 0) && now - tryAt > 2000;
      if (!busy && (Math.abs(s.along - lastAlong) >= step || retry)) {
        lastAlong = s.along;
        tryAt = now;
        busy = true;
        const q = at(s.along + 6);
        post({ t: "find", a: s.along + 6, wait: 1300, lat: route.lat0 - q.z / route.kz, lng: route.lon0 + q.x / route.kx, r: miss > 0 || !lastId ? 150 : 35, outdoor: !(miss > 1) });
      }
      // 写真を出せている間だけ、写真の画面にする。出せない間は、下の3Dの街を見せる(真っ黒にしない)
      const show = !!lastId && miss < 3;
      if (el.classList.contains("off") === show) {
        el.classList.toggle("off", !show);
        if (!show && lastId) ticker("このあたりはストリートビューの写真がないので、3Dの街で走ります", "opp");
      }
      // ライバル: 前にいるときだけ、距離に合わせた大きさで出す
      const d = s.rAlong - s.along, rv = el.querySelector(".ct-sv-rival");
      rv.hidden = !(d > 4 && d < 120);
      if (!rv.hidden) {
        const k = Math.min(1, 9 / d);
        rv.style.transform = `translate(-50%, 0) scale(${k.toFixed(3)})`;
        rv.lastChild.textContent = `${Math.round(d)}m`;
      }
    }
    let sentH = null;
    const info = () => `準備 ${hello ? "○" : "×"}/${ready ? "○" : "×"}・写真 ${lastId ? "あり" : "なし"}・状態 ${status || "-"}・失敗 ${miss}${why ? "(" + why + ")" : ""}<br>${draw}${logs ? "<br>エラー: " + esc(logs) : ""}`;
    return { start, stop, update, info, heading: () => (hdg == null || isNaN(hdg) ? 0 : hdg), on: () => on, showing: () => on && !!el && !el.classList.contains("off"), err: () => err, usage: () => Object.assign(usage(), { capM: CAP_M, capD: CAP_D, over: over() }) };
  })();

  // 地図の区画のうち、施設の看板だけは残す(Googleの3Dでも、どこを走っているかわかるように)
  function hideOwnCity(group, g) {
    for (const ch of group.children) if (!ch.userData.sign) ch.visible = !g;
  }
  // Googleの3Dを使うときは、自前の街(地図の建物・道・PLATEAU・航空写真)を隠す
  function syncGoogle() {
    const g = G3.on();
    for (const t of tiles.values()) if (t.group) hideOwnCity(t.group, g);
    syncPlaceholders();
    // Googleの3Dのとき: 近くは、きれいな建物(国のデータ)と道路を立てる。地面の写真と仮の建物は Google のものを使う
    if (ground) ground.position.y = g ? -3 : 0;
    for (const [, m] of photos) m.visible = !g && !!m.material.map;
    if (sim) Xing.sync(sim.along);
    Plateau.setVisible(true);
    Roads.setVisible(true);
    clipU.uClip.value = g ? 660 : 1e9;
    if (!popU.uG3.value) popU.uG3.value = new (T().Vector4)(0, 0, 0, 0);
    if (!g) popU.uG3.value.w = 0;
    $("ct-gm").hidden = !g;
  }

  // ---------- 地面の航空写真(国土地理院の地図タイル) ----------
  // 近くだけ細かい写真(ズーム18・1枚 約120m)。早送りのときは粗い写真にして、取りに行く枚数を減らす
  let photos = new Map(), photoOn = true;
  // 写真の色(昼は 0xa9aec4)。夕方・夜は、建物の壁の写真と同じ割合(setTime の photo)で暗くする。
  // (前は時間帯で変えていなかったので、夜でも昼の明るさのままで、地面が雪のように白く見えた)
  const PHOTO_GROUND = 0xa9aec4;
  function photoGroundColor() {
    const THREE = T();
    return new THREE.Color(PHOTO_GROUND).multiply(new THREE.Color(photoTint));
  }
  // 地図の線から描いた道。写真に重ねているときは、近く(地面を舗装の絵にしている所。groundDetail)では消す(二重の帯に見えるため)
  const roadNearU = { value: 0 };
  function roadFade(m) {
    m.onBeforeCompile = (sh) => {
      sh.uniforms.uRdNear = roadNearU;
      sh.fragmentShader = "uniform float uRdNear;\n" + sh.fragmentShader.replace("#include <map_fragment>", "#include <map_fragment>\n diffuseColor.a *= mix(uRdNear, 1.0, smoothstep(40.0, 85.0, length(vViewPosition)));");
    };
    m.customProgramCacheKey = () => "roadfade";
    return m;
  }
  function photoStyle() {
    // 写真があるときは、描いた道をうすくして写真の道を見せる。公園などの色ぬりは消す
    roadNearU.value = photoOn ? 0 : 1;
    mats.road.transparent = true;
    mats.road.opacity = photoOn ? 0.28 : 1;
    mats.road.depthWrite = !photoOn;
    mats.area.visible = !photoOn;
  }
  // これから見せる物。初めて描くときに形が GPU へ送られるので、走っている間は1コマに2つまで・合わせて 3MB まで
  const reveal = [];
  function gpuBytes(o) {
    let n = 0;
    o.traverse((m) => {
      const g = m.geometry;
      if (!g) return;
      for (const k in g.attributes) n += g.attributes[k].array.byteLength;
      if (g.index) n += g.index.array.byteLength;
      if (m.isInstancedMesh) n += m.instanceMatrix.array.byteLength + (m.instanceColor ? m.instanceColor.array.byteLength : 0);
    });
    return n;
  }
  function revealStep() {
    const go = riding(), n = go ? 2 : held() ? 24 : 6;
    for (let i = 0, b = 0; i < n && reveal.length; ) {
      const o = reveal[0], live = inScene(o); // (もう片づけた区画の物は、数に入れずに飛ばす)
      if (live && go && (b += gpuBytes(o)) > 3e6 && i) break;
      reveal.shift();
      o.visible = true;
      if (live) i++;
    }
  }
  const inScene = (o) => {
    while (o.parent) o = o.parent;
    return o === scene;
  };
  const unseen = (g) => g.children.some((c) => reveal.includes(c)); // まだ見せていない物が残っているか
  // 道の外の地面。遠くは航空写真、近くは舗装の絵にする。
  // 写真は 1目が約60cm なので、自転車の高さから見ると、ぼけた灰色の面と白いしみにしか見えなかった(すぐ横の道は石の粒まで見えるのに)。
  // 近く(約40mまで。85mで写真に戻す)は、写真の色を大きくならして「草・土・舗装」と明るさだけを読み取り、
  // 道と同じアスファルトの粒・コンクリートの目地・ひび・補修の跡を、場所(世界の x,z)から描く。太陽の影も落とす。
  let detailTex = null;
  const GROUND_GLSL = `uniform sampler2D uDetail; uniform float uDetailRep;
    uniform sampler2D uGAsph; uniform sampler2D uGAsphN; uniform sampler2D uGMacro; uniform vec2 uGDir; uniform vec3 uGSky; uniform vec3 uGNear;
    varying vec3 vLampP;
    #if __VERSION__ >= 300
      #define gTex(s, uv, gx, gy) textureGrad(s, uv, gx, gy)
    #else
      #define gTex(s, uv, gx, gy) texture2D(s, uv)
    #endif
    #ifdef LAND_MASK
      // 印を、まわり4点の重みつき平均(3次の B スプライン)でなめらかに読む。ふつうに読むと、ななめのふちが波打つ
      vec4 gMask(sampler2D s, vec2 uv) {
        vec2 t = uv * LAND_MASK - 0.5, i = floor(t), f = t - i, f2 = f * f, f3 = f2 * f;
        vec2 w0 = (1.0 - f) * (1.0 - f) * (1.0 - f) / 6.0, w1 = (4.0 - 6.0 * f2 + 3.0 * f3) / 6.0, w3 = f3 / 6.0, w2 = 1.0 - w0 - w1 - w3;
        vec2 g0 = w0 + w1, g1 = w2 + w3, a = (i - 0.5 + w1 / g0) / LAND_MASK, b = (i + 1.5 + w3 / g1) / LAND_MASK;
        return g0.y * (g0.x * texture2D(s, a) + g1.x * texture2D(s, vec2(b.x, a.y))) + g1.y * (g0.x * texture2D(s, vec2(a.x, b.y)) + g1.x * texture2D(s, b));
      }
      // なめらかに読んだ印の値(ふちで 0.5)から、ふちまでの長さ(m。内側が +)。1.6m より遠くは頭打ち
      float gDist(float v) { v = clamp(v, 0.005, 0.995); return 0.296 * log(v / (1.0 - v)); }
    #endif
    float gRnd(vec2 p) { vec3 q = fract(vec3(p.xyx) * 0.1031); q += dot(q, q.yzx + 33.33); return fract((q.x + q.y) * q.z); }
    // 近くの舗装。w: 世界の x,z(m)、gx・gy: 画素1つぶんの動き、con: コンクリートの割合、fine: 細い線(目地・ひび)を描く強さ。nw: 面の向き(返す)
    vec3 gPave(vec2 w, vec2 gx, vec2 gy, vec3 mA, vec3 mB, float con, float fine, out vec3 nw) {
      float px = max(max(length(gx), length(gy)) * 0.5, 0.002); // 画素の大きさ(m)
      vec2 st = vec2(dot(w, uGDir), dot(w, vec2(-uGDir.y, uGDir.x))); // 通りにそった向き・横切る向き
      // --- アスファルト: 道と同じ粒の絵を、向きを変えた2枚でまぜる
      const mat2 R = mat2(0.4774, 0.6006, -0.6006, 0.4774);
      vec2 ua = w / 3.0, ga = gx / 3.0, gb = gy / 3.0;
      float k2 = smoothstep(0.42, 0.58, mB.b);
      // (この面は画面の広い所をしめるので、答えに効かない絵は読まない。読むのは、この計算の中でいちばん重い)
      vec3 as = vec3(0.0), nt = vec3(0.0);
      if (k2 < 1.0) (as = gTex(uGAsph, ua, ga, gb).rgb * (1.0 - k2)), (nt = gTex(uGAsphN, ua, ga, gb).xyz * (1.0 - k2));
      if (k2 > 0.0) (as += gTex(uGAsph, R * ua + 0.19, R * ga, R * gb).rgb * k2), (nt += gTex(uGAsphN, R * ua + 0.19, R * ga, R * gb).xyz * k2);
      nt = nt * 2.0 - 1.0;
      float gr = dot(as, vec3(0.333)) / 0.11 - 1.0; // 粒の明るさのむら(コンクリートでも、弱めて使う)
      as *= 3.3 * (0.76 + 0.36 * mA.r + 0.24 * (mB.r - 0.5));
      as = mix(as, as * vec3(1.09, 1.04, 0.96) + 0.02, smoothstep(0.35, 0.8, mA.g)); // 古くて白っぽくなった所
      as *= 1.0 - 0.32 * smoothstep(0.64, 0.8, mB.g) * smoothstep(0.38, 0.6, mA.b); // 油・水のしみ
      // 四角い補修の跡(新しくて黒い)と、管を埋めた細長い跡。通りの向きにそろえる。ふちには、つなぎ目のタール
      vec2 pc = floor(st / 9.0), pf = st - (pc + 0.5) * 9.0;
      float h0 = gRnd(pc), h1 = gRnd(pc + 17.3), h2 = gRnd(pc + 41.7), h3 = gRnd(pc + 73.1);
      vec2 hs = vec2(0.6 + 2.2 * h1 * h1, 0.45 + 1.3 * h2), pd = abs(pf - (vec2(h2, h3) - 0.5) * (8.4 - 2.0 * hs)) - hs;
      float sd = h0 < 0.4 ? max(pd.x, pd.y) : 9.0, tr = floor(st.y / 14.0), sg = floor(st.x / 37.0 + gRnd(vec2(tr, 3.0)));
      float td = gRnd(vec2(tr, sg)) < 0.38 ? abs(st.y - (tr + 0.15 + 0.7 * gRnd(vec2(tr, 9.0))) * 14.0) - 0.36 : 9.0;
      float dd = min(sd, td), wob = (mB.r - 0.5) * 0.05, aa = px * 0.75;
      dd += wob;
      float ins = 1.0 - smoothstep(-aa, aa, dd), seam = (1.0 - smoothstep(0.014, 0.014 + aa, abs(dd))) * min(1.0, 0.028 / px);
      as *= mix(1.0, sd < td ? 0.66 + 0.3 * h3 : 0.8, ins);
      as *= 1.0 - 0.55 * seam;
      vec3 c = as;
      // --- コンクリート: 目地(縦 3.6m・横 2.7m)で区切った板。板ごとに少し色がちがい、目地のきわは黒ずむ
      if (con > 0.0) {
        vec3 mC = gTex(uGMacro, w * 0.29 + 0.71, gx * 0.29, gy * 0.29).rgb; // こまかいむら(大きさ 1m〜数cm)
        vec2 js = vec2(3.6, 2.7), jc = floor(st / js), jf = abs(fract(st / js) - 0.5) * js, jd = js * 0.5 - jf;
        float je = min(jd.x, jd.y) + wob * 0.2;
        vec3 co = vec3(0.49, 0.482, 0.455) * (0.92 + 0.14 * gRnd(jc + 5.0)) * (0.72 + 0.3 * mA.g + 0.36 * (mB.g - 0.5) + 0.16 * mC.r);
        co *= 1.0 - 0.17 * smoothstep(0.6, 0.72, mC.g) * smoothstep(0.35, 0.7, mB.b); // 小さなしみ
        co *= 1.0 + 0.3 * gr; // 砂の粒
        co *= 1.0 - 0.2 * smoothstep(0.55, 0.8, mB.r) - 0.16 * (1.0 - smoothstep(0.0, 0.35, je)) * (0.4 + mB.b);
        co *= 1.0 - 0.62 * fine * (1.0 - smoothstep(0.006, 0.006 + aa, je)) * min(1.0, 0.016 / px);
        co = mix(co, co * vec3(0.8, 0.86, 0.68), smoothstep(0.6, 0.85, mB.g) * smoothstep(0.45, 0.7, mA.b) * 0.7); // うすい苔
        c = mix(as, co, con);
      }
      // --- ひび: 雲もようの等高線(くねくねした細い線)。ひびの多い所と、ほとんど無い所がある
      float cn = abs(mB.g - 0.5) / max(length(vec2(dFdx(mB.g), dFdy(mB.g))), 1e-4); // 線までの画素の数
      c *= 1.0 - 0.5 * fine * (1.0 - smoothstep(0.35, 1.1, cn)) * min(1.0, 0.012 / px) * smoothstep(0.5, 0.68, mA.r) * (1.0 - ins);
      nw = normalize(vec3(nt.x, max(nt.z, 0.3), nt.y) * vec3(1.0 - 0.7 * con, 1.0, 1.0 - 0.7 * con));
      return c;
    }`;
  function groundDetail(mat, tileM, dir) {
    const THREE = T();
    if (!detailTex) {
      const cv = document.createElement("canvas");
      cv.width = cv.height = 256;
      const c = cv.getContext("2d"), im = c.createImageData(256, 256);
      let sd = 7;
      const r = () => ((sd = (sd * 16807) % 2147483647) / 2147483647);
      for (let i = 0; i < 65536; i++) {
        const v = 128 + (r() - 0.5) * 120 + (r() < 0.04 ? 60 : 0) - (r() < 0.05 ? 70 : 0);
        im.data[i * 4] = im.data[i * 4 + 1] = im.data[i * 4 + 2] = Math.max(0, Math.min(255, v));
        im.data[i * 4 + 3] = 255;
      }
      c.putImageData(im, 0, 0);
      detailTex = new THREE.CanvasTexture(cv);
      detailTex.wrapS = detailTex.wrapT = THREE.RepeatWrapping;
      detailTex.anisotropy = 4;
    }
    const rep = Math.max(8, Math.round(tileM / 2.2)); // 1枚の模様が約2.2m
    lampInit();
    const day = new THREE.Color(PHOTO_GROUND), G = Roads.groundTex(); // day: 昼の地面の写真の色(街灯の近くは、この色に電球色を掛けて見せる)
    mat.onBeforeCompile = (sh) => {
      sh.uniforms.uDetail = { value: detailTex };
      sh.uniforms.uDetailRep = { value: rep };
      sh.uniforms.uGAsph = { value: G.asph };
      sh.uniforms.uGAsphN = { value: G.asphN };
      sh.uniforms.uGMacro = { value: G.macro };
      sh.uniforms.uGDir = { value: dir };
      sh.uniforms.uGSky = groundSkyU;
      sh.uniforms.uGNear = groundNearU;
      Object.assign(sh.uniforms, lampU);
      // 面の向きは、いつも真上とみなす(影の計算に使うだけ。形のデータを軽くするため、向きは持たせていない)
      sh.vertexShader = "varying vec3 vLampP;\n" + sh.vertexShader
        .replace("#include <beginnormal_vertex>", "vec3 objectNormal = vec3(0.0, 1.0, 0.0);")
        .replace("#include <project_vertex>", "#include <project_vertex>\nvLampP = (modelMatrix * vec4(transformed, 1.0)).xyz;");
      sh.fragmentShader = GROUND_GLSL + "\n" + sh.fragmentShader
        .replace("#include <map_fragment>", `
        vec3 gN = vec3(0.0, 1.0, 0.0);
        float gLampK = 0.82; // 街灯の光で見せる明るさ(舗装の絵は、写真より明るい色なので弱める)
        #ifdef USE_MAP
          vec2 gw = vLampP.xz, gdx = dFdx(gw), gdy = dFdy(gw), gux = dFdx(vUv), guy = dFdy(vUv);
          vec3 gP = vec3(0.0);
          // --- Land の印: 青 = 写真に屋根が写っている所(外した建物の敷地・建てた建物のまわり)、緑 = 車道(1.0 = ふちに側溝を描く道 / 0.63 = 描かない道)。
          // gLot: 敷地か、gCon: コンクリートの割合、gLotD: 敷地のふちまでの長さ(m)、gGutD: 側溝を描く道のふちから内側へ何m、gGutA: 道にそった長さ
          float gD = length(vViewPosition), gNear = 1.0 - smoothstep(40.0, 85.0, gD), gLot = 0.0, gCon = 0.0, gLotD = 9.0, gGutD = 9.0, gGutA = 0.0;
          float gPx = max(max(length(gdx), length(gdy)) * 0.5, 0.002), gAA = gPx * 0.75; // 画素の大きさ(m)と、ふちのぼかし
          #ifdef LAND_MASK
            if (uLandC.w > 0.5) {
              vec2 bq = (vLandW - uLandC.xy) / uLandC.z + 0.5;
              if (bq.x > 0.002 && bq.x < 0.998 && bq.y > 0.002 && bq.y < 0.998) {
                vec4 gm = gNear > 0.0 ? gMask(uLandM, bq) : texture2D(uLandM, bq);
                float dL = gDist(gm.b), dR = gDist(gm.g), t = clamp(gPx * 0.16, 0.004, 0.1);
                float road = smoothstep(-gAA, gAA, dR);
                gLot = smoothstep(-gAA, gAA, dL);
                gCon = gLot * (1.0 - road) * (1.0 - smoothstep(0.118 - t, 0.118 + t, gm.r / max(gm.b, 0.02)));
                gLotD = abs(dL) + road * 9.0;
                if (gNear > 0.0 && dR > -0.1 && dR < 0.75) {
                  // 印の値の傾き(画面の上の変わり方から、地面の上の向きに直す)= ふちに直角の向き
                  vec2 dg = vec2(dFdx(gm.g), dFdy(gm.g)), gr = vec2(gdy.y * dg.x - gdx.y * dg.y, gdx.x * dg.y - gdy.x * dg.x) * sign(gdx.x * gdy.y - gdx.y * gdy.x);
                  gr /= max(length(gr), 1e-9);
                  if (texture2D(uLandM, bq + gr * 1.6 / uLandC.z).g > 0.83) {
                    gGutD = dR;
                    // 継ぎ目は、道にそった長さで決める(向きは、通りの向きから 22.5度きざみ)
                    float an = atan(dot(gr, vec2(-uGDir.y, uGDir.x)), dot(gr, uGDir));
                    an = floor(an / 0.3927 + 0.5) * 0.3927;
                    gGutA = dot(vLandW, mat2(uGDir, vec2(-uGDir.y, uGDir.x)) * vec2(-sin(an), cos(an)));
                  }
                }
              }
            }
          #endif
          gNear = max(gNear, gLot); // (屋根が写っている所は、遠くでも舗装にする)
          // --- 遠く: 航空写真。
          // 写真に焼き込まれた影(建物の影の空き地など)は、空の光だけで照らされて青みがかった暗い灰色になっていて、
          // 低い角度から見ると、青黒いしみ(水面や反射のよう)に見える(この画面では影を自分で落とすので、二重にもなる)。
          // 青みがかった暗めの所(=影)だけ、青みを抜いて明るくする(木の緑・屋根の赤などの色は残す)
          if (gNear < 1.0) {
            vec3 sc = gTex(map, vUv, gux, guy).rgb;
            float tl = dot(sc, vec3(0.2126, 0.7152, 0.0722));
            float shd = smoothstep(0.012, 0.05, sc.b - sc.r) * smoothstep(0.012, 0.04, sc.b - sc.g * 0.85) * (1.0 - smoothstep(0.14, 0.26, tl));
            shd = max(shd, 1.0 - smoothstep(0.02, 0.06, tl)); // とても暗い所(真っ黒な影)も
            vec3 lift = mix(vec3(tl) * vec3(1.04, 1.0, 0.92), sc, 0.25) * clamp(0.2 / max(tl, 0.01), 1.0, 2.4);
            gP = mix(sc, lift, shd * 0.8);
            float r1 = uDetailRep, r2 = uDetailRep * 0.23;
            gP *= 0.8 + 0.28 * gTex(uDetail, vUv * r1, gux * r1, guy * r1).r + 0.14 * gTex(uDetail, vUv * r2 + 0.37, gux * r2, guy * r2).r;
          }
          if (gNear > 0.002) {
            vec3 mA = gTex(uGMacro, gw * 0.0137, gdx * 0.0137, gdy * 0.0137).rgb, mB = gTex(uGMacro, gw.yx * 0.071 + 0.37, gdx.yx * 0.071, gdy.yx * 0.071).rgb;
            // 写真を大きくならした色(約5m)。写真のふちの近くは、となりの写真とつながるように、ならす幅をせまくする
            #if __VERSION__ >= 300
              vec2 eb = min(vUv, 1.0 - vUv) * vec2(textureSize(map, 0));
              vec3 gL = textureLod(map, vUv, clamp(log2(max(min(eb.x, eb.y), 0.5) * 2.0), 0.0, 3.0)).rgb;
            #else
              vec3 gL = texture2D(map, vUv).rgb;
            #endif
            gL *= vec3(1.05, 1.0, 0.92); // 写真の青みを抜く
            float tl = dot(gL, vec3(0.2126, 0.7152, 0.0722)), wB = 1.0 - gLot;
            float veg = wB * smoothstep(0.09, 0.15, (gL.g - max(gL.r, gL.b)) / (tl + 0.02) + (mB.b - 0.5) * 0.16);
            float soil = wB * (1.0 - veg) * smoothstep(0.34, 0.42, (gL.r - gL.b) / (tl + 0.02) + (mB.r - 0.5) * 0.3);
            float fine = 1.0 - smoothstep(16.0, 42.0, gD);
            float n1 = 0.5, n2 = 0.5; // 側溝・ふちの草・土・草にだけ使うむら
            if (gGutD < 1.0 || gLotD < 0.2 || soil > 0.0 || veg > 0.0) (n1 = gTex(uDetail, gw / 1.9, gdx / 1.9, gdy / 1.9).r), (n2 = gTex(uDetail, gw.yx / 7.3 + 0.4, gdx.yx / 7.3, gdy.yx / 7.3).r);
            vec3 c = gPave(gw, gdx, gdy, mA, mB, gCon, fine, gN) * clamp(1.0 + (tl - 0.24) * 0.7 * wB, 0.84, 1.2);
            // 車道のふちの側溝(コンクリートのふた。幅 45cm、60cm ごとに継ぎ目)
            if (gGutD < 1.0) {
              float on = smoothstep(-gAA, gAA, gGutD) * (1.0 - smoothstep(0.45 - gAA, 0.45 + gAA, gGutD)), jt = 0.3 - abs(fract(gGutA / 0.6) - 0.5) * 0.6;
              vec3 gc = vec3(0.5, 0.492, 0.465) * (0.84 + 0.3 * mB.g) * (0.88 + 0.24 * n1) * (0.94 + 0.12 * gRnd(vec2(floor(gGutA / 0.6 + 0.5), 3.0)));
              gc *= 1.0 - 0.5 * fine * (1.0 - smoothstep(0.005, 0.005 + gAA, jt)) * min(1.0, 0.012 / gPx);
              c = mix(c, gc, on) * (1.0 - 0.5 * fine * (1.0 - smoothstep(0.01, 0.01 + gAA, min(abs(gGutD), abs(gGutD - 0.45)))) * min(1.0, 0.02 / gPx));
            }
            // 舗装の種類の境目: 細いすき間と、ところどころに、すき間から生えた草
            {
              float ed = (1.0 - smoothstep(0.01, 0.01 + gAA, gLotD)) * min(1.0, 0.02 / gPx), wd = 1.0 - smoothstep(0.02, 0.12, gLotD + (n2 - 0.5) * 0.12);
              c *= 1.0 - 0.6 * ed * fine;
              c = mix(c, vec3(0.13, 0.18, 0.065) * (0.45 + 0.9 * n1), wd * smoothstep(0.5, 0.56, mB.b * 0.7 + n2 * 0.3) * smoothstep(0.5, 0.62, mA.g) * 0.9);
            }
            // 土・砂利 と 草
            if (soil > 0.0) c = mix(c, vec3(0.43, 0.365, 0.285) * (0.62 + 0.5 * n1 + 0.26 * n2) * (0.8 + 0.4 * mA.r), soil);
            if (veg > 0.0) c = mix(c, vec3(0.15, 0.215, 0.085) * (0.4 + 0.75 * n1 + 0.5 * n2) * (0.62 + 0.75 * mB.r) * mix(vec3(1.0), vec3(1.35, 1.15, 0.8), smoothstep(0.5, 0.8, mA.r)), veg);
            gN = normalize(mix(gN, vec3((n1 - 0.5) * 0.5, 1.0, (n2 - 0.5) * 0.5), max(veg, soil)));
            // この色は、写真に掛ける青みがかった色(PHOTO_GROUND)を打ち消して、見た目どおりの灰色にする
            gP = mix(gP, c * vec3(${(day.g / day.r).toFixed(4)}, 1.0, ${(day.g / day.b).toFixed(4)}), gNear);
            gN = normalize(mix(vec3(0.0, 1.0, 0.0), gN, gNear));
          }
          gLampK = mix(0.6, 0.5, gNear);
          diffuseColor.rgb = diffuse * gP * mix(vec3(1.0), uGNear, gNear);
        #endif`)
        // ライトでは照らさない(写真に、昼の光まで写っているため)。太陽の影と、粒のでこぼこの陰だけをつける
        .replace("#include <lights_lambert_fragment>", "").replace("#include <lights_fragment_begin>", "").replace("#include <lights_fragment_maps>", "").replace("#include <lights_fragment_end>", "")
        .replace("#include <shadowmap_pars_fragment>", "#include <shadowmap_pars_fragment>\n#include <shadowmask_pars_fragment>")
        .replace("vec3 outgoingLight = reflectedLight.directDiffuse + reflectedLight.indirectDiffuse + totalEmissiveRadiance;", `
        float gSun = 1.0, gVd = length(vViewPosition);
        if (gVd < 78.0) gSun = mix(getShadowMask(), 1.0, smoothstep(62.0, 78.0, gVd));
        #if NUM_DIR_LIGHTS > 0
          vec3 gUp = normalize((viewMatrix * vec4(0.0, 1.0, 0.0, 0.0)).xyz);
          gSun *= clamp(dot(normalize((viewMatrix * vec4(gN, 0.0)).xyz), directionalLights[0].direction) / max(dot(gUp, directionalLights[0].direction), 0.2), 0.3, 1.6);
        #endif
        vec3 outgoingLight = diffuseColor.rgb * (uGSky + (1.0 - uGSky) * gSun);
        // 夕方と夜: 街灯の真下のまわりだけ、地面を電球色の光で見せる(ほかは時間帯の暗さのまま)
        #if NUM_POINT_LIGHTS > 0
          outgoingLight = mix(outgoingLight, diffuseColor.rgb / max(diffuse, vec3(0.002)) * vec3(${day.r.toFixed(4)}, ${day.g.toFixed(4)}, ${day.b.toFixed(4)}) * vec3(1.0, 0.9, 0.74) * gLampK, lampLit(vLampP, vec3(0.0, 1.0, 0.0)));
        #endif`);
    };
    mat.customProgramCacheKey = () => "gdetail7";
    mat.extensions = { derivatives: true }; // (古い WebGL1 でも dFdx を使えるように)
    return mat;
  }
  // (x, z) の近くの通りの向き(3度きざみ。1枚ごとに少しずつ違うと、写真のつなぎ目で目地や補修の跡がずれるため)
  function streetDir(x, z) {
    let best = 1e18, a = 0;
    const xy = (route && route.xy) || [];
    for (let i = 0; i + 1 < xy.length; i++) {
      const p = xy[i], q = xy[i + 1], ex = q[0] - p[0], ez = q[1] - p[1], l2 = ex * ex + ez * ez;
      if (l2 < 1) continue;
      const u = Math.max(0, Math.min(1, ((x - p[0]) * ex + (z - p[1]) * ez) / l2)), d = (x - p[0] - ex * u) ** 2 + (z - p[1] - ez * u) ** 2;
      if (d < best) (best = d), (a = Math.atan2(ez, ex));
    }
    const st = Math.PI / 60;
    a = Math.round((((a % (Math.PI / 2)) + Math.PI / 2) % (Math.PI / 2)) / st) * st; // 縦横は同じ模様なので、直角のぶんは無視してよい
    return new (T().Vector2)(Math.cos(a), Math.sin(a));
  }
  let photoMore = 0;
  function wantPhotos(along) {
    const THREE = T();
    const need = new Set();
    if (photoOn) {
      const z = sim.speedX >= 10 ? 16 : sim.speedX >= 5 ? 17 : 18, n = 2 ** z;
      const R = z === 18 ? 240 : z === 17 ? 430 : 820;
      for (const d of [0, R * 0.8]) {
        const p = at(along + d);
        const lat = route.lat0 - p.z / route.kz, lon = route.lon0 + p.x / route.kx;
        const size = (40075016 * Math.cos((lat * Math.PI) / 180)) / n, k = Math.ceil(R / size);
        const cx = Math.floor(((lon + 180) / 360) * n), cy = Math.floor(((1 - Math.asinh(Math.tan((lat * Math.PI) / 180)) / Math.PI) / 2) * n);
        for (let dx = -k; dx <= k; dx++) for (let dy = -k; dy <= k; dy++) if (Math.hypot(dx, dy) * size < R + size * 0.75) need.add(`${z}/${cx + dx}/${cy + dy}`);
      }
    }
    // 走っている間は、1回に2枚まで作る(まとめて作ると、その瞬間に引っかかる)
    let made = 0;
    photoMore = 0;
    for (const key of need) {
      if (photos.has(key)) continue;
      if (running && sim && !sim.paused && made >= 2) {
        photoMore++;
        continue;
      }
      made++;
      const [z, x, y] = key.split("/").map(Number), n = 2 ** z;
      const lonOf = (v) => (v / n) * 360 - 180, latOf = (v) => (Math.atan(Math.sinh(Math.PI * (1 - (2 * v) / n))) * 180) / Math.PI;
      const a = project(latOf(y), lonOf(x)), b = project(latOf(y), lonOf(x + 1)), c = project(latOf(y + 1), lonOf(x + 1)), d = project(latOf(y + 1), lonOf(x));
      const h = z === 18 ? -0.03 : z === 17 ? -0.04 : -0.05;
      // 坂にそわせるため、細かく分けて高さをつける(標高の目の細かさ=約4mに合わせる。
      // 粗いと、でこぼこした所で写真の地面が道や自転車より上に出て、埋もれて見える)
      const N = z === 18 ? 30 : 32, P = [], U = [];
      const Q = []; // 格子の点
      for (let j = 0; j <= N; j++)
        for (let i = 0; i <= N; i++) {
          const u = i / N, v = j / N;
          const x = a[0] + (b[0] - a[0]) * u + (d[0] - a[0]) * v, z = a[1] + (b[1] - a[1]) * u + (d[1] - a[1]) * v;
          Q.push([x, h + Terrain.h0(x, z), z, u, 1 - v]);
        }
      for (let j = 0; j < N; j++)
        for (let i = 0; i < N; i++) {
          const o = j * (N + 1) + i;
          for (const k of [o, o + N + 1, o + N + 2, o, o + N + 2, o + 1]) {
            const q = Q[k];
            P.push(q[0], q[1], q[2]);
            U.push(q[3], q[4]);
          }
        }
      const geo = new THREE.BufferGeometry();
      geo.setAttribute("position", new THREE.Float32BufferAttribute(P, 3));
      geo.setAttribute("uv", new THREE.Float32BufferAttribute(U, 2));
      const mesh = new THREE.Mesh(geo, Land.maskMat(Xing.holeMat(groundDetail(new THREE.MeshLambertMaterial({ color: photoGroundColor(), polygonOffset: true, polygonOffsetFactor: 2, polygonOffsetUnits: 6 }), Math.hypot(b[0] - a[0], b[1] - a[1]), streetDir((a[0] + c[0]) / 2, (a[1] + c[1]) / 2)))));
      mesh.receiveShadow = true;
      mesh.renderOrder = 1; // 道・建物・選手よりあとに描く。隠れて見えない所の重い計算(groundDetail)を、GPU が飛ばせる(見た目は同じ)
      mesh.visible = false;
      mesh.userData.g3hide = true;
      photos.set(key, mesh);
      scene.add(mesh);
      savedImg(`https://cyberjapandata.gsi.go.jp/xyz/seamlessphoto/${key}.jpg`).then((src) => {
        if (!src || photos.get(key) !== mesh) return savedDone(src);
        const ld = new THREE.TextureLoader();
        ld.setCrossOrigin("anonymous");
        ld.load(
          src,
          (tex) => {
            savedDone(src);
            if (photos.get(key) !== mesh) return tex.dispose();
            tex.encoding = THREE.sRGBEncoding;
            tex.anisotropy = 8;
            mesh.material.map = tex;
            mesh.material.needsUpdate = true;
            mesh.visible = !G3.on();
          },
          undefined,
          () => savedDone(src)
        );
      });
    }
    if (photoMore) return; // まだ作り終えていない間は、古い写真を消さない
    for (const [key, mesh] of photos) {
      if (need.has(key)) continue;
      scene.remove(mesh);
      mesh.geometry.dispose();
      if (mesh.material.map) mesh.material.map.dispose();
      mesh.material.dispose();
      photos.delete(key);
    }
  }

  // 新しくできた建物は、地面からばねのように立ち上がる(急にパッと出ない)
  const rising = [];
  function riseIn(group) {
    let i = 0;
    for (const ch of group.userData.chunks || []) {
      if (!ch.mesh.visible) continue;
      ch.mesh.position.y = -45;
      rising.push({ m: ch.mesh, y: -45, v: 0, wait: 0.12 * i++ });
    }
  }
  function riseUpdate(dt) {
    for (let i = rising.length - 1; i >= 0; i--) {
      const r = rising[i];
      if ((r.wait -= dt) > 0) continue;
      // ばね(少し行きすぎて戻る)。こまかく刻んで、コマ落ちしても同じ動きにする
      for (let n = Math.max(1, Math.ceil(dt * 120)), h = dt / n, k = 0; k < n; k++) {
        r.v += (-38 * r.y - 9.5 * r.v) * h;
        r.y += r.v * h;
      }
      if (Math.abs(r.y) < 0.02 && Math.abs(r.v) < 0.05) (r.y = 0), rising.splice(i, 1);
      r.m.position.y = r.y;
    }
  }
  async function pump() {
    if (loading) return;
    if (!queue.length) return prefetch();
    const key = queue.shift();
    const t = tiles.get(key);
    if (!t || t.state !== "wait") return pump();
    loading++;
    hudMap();
    try {
      const data = await fetchTile(t.ix, t.iy);
      const g = tiles.get(key) === t ? await buildTile(data, t.ix, t.iy) : null;
      if (g && tiles.get(key) === t) {
        t.group = g;
        t.state = "ok";
        Land.touch();
        if (G3.on()) hideOwnCity(t.group, true);
        riseIn(t.group);
        scene.add(t.group);
      } else if (g) g.traverse((o) => o.geometry && o.geometry.dispose());
    } catch (e) {
      // 3回までやり直す(混んでいるだけのことが多い)
      t.tries = (t.tries || 0) + 1;
      if (t.tries < 3) {
        t.state = "wait";
        setTimeout(() => (tiles.get(key) === t && queue.push(key), pump()), 6000 * t.tries);
      } else (t.state = "fail"), failed++;
    }
    loading--;
    hudMap();
    setTimeout(pump, 400); // 地図サーバーに続けて送りすぎない
  }
  // 手が空いているときに、この先のルートの街を先に取って端末に保存しておく(表示は近づいてから)
  async function prefetch() {
    if (!route || !sim || sim.done) return;
    if (!ahead) {
      ahead = [];
      const got = new Set();
      for (let d = 0; d <= route.length; d += 200) {
        const p = at(d);
        const k = tileX(route.lon0 + p.x / route.kx) + ":" + tileY(route.lat0 - p.z / route.kz);
        if (!got.has(k)) got.add(k), ahead.push(k);
      }
    }
    const key = ahead.shift();
    if (!key) return;
    const [ix, iy] = key.split(":").map(Number);
    loading++;
    try {
      // この先の立体交差も先に調べる(まだ街を作っていない、4km以上先だけ掘り下げる)
      Xing.learn(await fetchTile(ix, iy), ix, iy, sim.along + 4000);
    } catch (e) {}
    loading--;
    setTimeout(pump, 1200);
  }
  function hudMap() {
    const el = $("ct-map-state");
    if (!el) return;
    const n = queue.length + loading;
    const pn = typeof Plateau !== "undefined" && plateauOn && !G3.on() ? Plateau.left() : 0;
    el.textContent = (n ? `街を読み込み中… 残り${n}区画` : failed ? `読めなかった区画 ${failed}(道と建物が出ない所があります)` : "") + (pn ? ` 実物の建物を読み込み中… 残り${pn}区画` : "") + (lastErr ? ` ・地図サーバー: ${lastErr}` : "") + (G3.err() ? ` ・Googleの3D: ${G3.err()}` : "");
  }

  // ---------- 自転車と人(かんたんな形) ----------
  function makeBiker(color, color2) {
    const THREE = T();
    const g = new THREE.Group();
    const M = (c, o) => new THREE.MeshStandardMaterial(Object.assign({ color: c, roughness: 0.55, metalness: 0.2 }, o || {}));
    const frameM = M(color, { metalness: 0.5, roughness: 0.35 }), black = M(0x15171a), skin = M(0xd9a27e), kit = M(color2), white = M(0xf1f1f1);
    const cyl = (a, b, r, m) => {
      const A = new THREE.Vector3(...a), B = new THREE.Vector3(...b), d = B.clone().sub(A);
      const me2 = new THREE.Mesh(new THREE.CylinderGeometry(r, r, d.length(), 10), m);
      me2.position.copy(A).addScaledVector(d, 0.5);
      me2.quaternion.setFromUnitVectors(new THREE.Vector3(0, 1, 0), d.normalize());
      return me2;
    };
    const R = 0.34;
    const wheels = [];
    for (const x of [-0.5, 0.52]) {
      const w = new THREE.Group();
      w.add(new THREE.Mesh(new THREE.TorusGeometry(R - 0.02, 0.022, 8, 28), black));
      for (let i = 0; i < 8; i++) {
        const a = (i / 8) * Math.PI;
        w.add(cyl([Math.cos(a) * (R - 0.03), Math.sin(a) * (R - 0.03), 0], [-Math.cos(a) * (R - 0.03), -Math.sin(a) * (R - 0.03), 0], 0.003, white));
      }
      w.position.set(x, R, 0);
      g.add(w);
      wheels.push(w);
    }
    const bb = [0, 0.28, 0], seat = [-0.17, 0.86, 0], head = [0.4, 0.84, 0], headB = [0.44, 0.7, 0], rear = [-0.5, R, 0], front = [0.52, R, 0], bar = [0.46, 0.93, 0];
    for (const [a, b, r] of [[bb, seat, 0.017], [seat, head, 0.016], [bb, headB, 0.019], [head, headB, 0.018], [bb, rear, 0.011], [seat, rear, 0.009], [headB, front, 0.013], [head, bar, 0.013]]) g.add(cyl(a, b, r, frameM));
    g.add(cyl([-0.19, 0.93, 0], seat, 0.012, black));
    const saddle = new THREE.Mesh(new THREE.BoxGeometry(0.24, 0.03, 0.12), black);
    saddle.position.set(-0.2, 0.95, 0);
    g.add(saddle);
    g.add(cyl([0.5, 0.93, -0.2], [0.5, 0.93, 0.2], 0.012, black));
    for (const s of [-1, 1]) g.add(cyl([0.5, 0.93, s * 0.2], [0.57, 0.84, s * 0.2], 0.012, black));
    // 体
    const hip = [-0.16, 0.98, 0], sh = [0.3, 1.33, 0];
    // 上半身(胴・頭・腕)は、腰を軸に前へ倒せるように、ひとまとめにする(b.grip: 0 = ブラケット 〜 1 = 下ハン。placeBiker が倒す)
    const up = new THREE.Group();
    up.position.set(hip[0], hip[1], 0);
    up.userData.hip = hip;
    g.add(up);
    const addUp = (m) => (m.position.x -= hip[0], m.position.y -= hip[1], up.add(m));
    const torso = cyl(hip, sh, 0.12, kit);
    torso.scale.z = 1.25;
    addUp(torso);
    const hd = new THREE.Mesh(new THREE.SphereGeometry(0.1, 14, 10), skin);
    hd.position.set(0.4, 1.47, 0);
    const helmet = new THREE.Mesh(new THREE.SphereGeometry(0.115, 14, 10, 0, Math.PI * 2, 0, Math.PI * 0.55), white);
    helmet.position.set(0.39, 1.49, 0);
    helmet.scale.set(1.25, 1, 1);
    addUp(hd), addUp(helmet);
    for (const s of [-1, 1]) {
      addUp(cyl([sh[0], sh[1], s * 0.17], [0.42, 1.08, s * 0.2], 0.04, skin));
      addUp(cyl([0.42, 1.08, s * 0.2], [0.55, 0.9, s * 0.2], 0.035, skin));
    }
    // 脚(クランクに合わせて動く)
    const legs = [];
    for (const s of [-1, 1]) {
      const thigh = new THREE.Mesh(new THREE.CylinderGeometry(0.065, 0.05, 1, 10), black);
      const shank = new THREE.Mesh(new THREE.CylinderGeometry(0.045, 0.035, 1, 10), skin);
      const foot = new THREE.Mesh(new THREE.BoxGeometry(0.24, 0.05, 0.08), white);
      const crank = new THREE.Mesh(new THREE.BoxGeometry(0.02, 0.17, 0.015), black);
      g.add(thigh, shank, foot, crank);
      legs.push({ s, thigh, shank, foot, crank });
    }
    const ringM = new THREE.Mesh(new THREE.CylinderGeometry(0.095, 0.095, 0.008, 24), black);
    ringM.rotation.x = Math.PI / 2;
    ringM.position.set(0, 0.28, 0.05);
    g.add(ringM);
    const place = (mesh, a, b) => {
      const A = new THREE.Vector3(...a), B = new THREE.Vector3(...b), d = B.clone().sub(A);
      mesh.scale.y = d.length();
      mesh.position.copy(A).addScaledVector(d, 0.5);
      mesh.quaternion.setFromUnitVectors(new THREE.Vector3(0, 1, 0), d.normalize());
    };
    let th = 0;
    const pose = (dAngle, spin) => {
      th += dAngle;
      for (const w of wheels) w.rotation.z -= spin;
      for (const L of legs) {
        const a = th + (L.s > 0 ? 0 : Math.PI), z = L.s * 0.11;
        const px = Math.sin(a) * 0.17, py = 0.28 + Math.cos(a) * 0.17;
        const ax = px - 0.1, ay = py + 0.11; // 足首
        const dx = ax - hip[0], dy = ay - hip[1], D = Math.min(0.89, Math.hypot(dx, dy));
        const l1 = 0.46, l2 = 0.44;
        const al = Math.atan2(dy, dx) + Math.acos(Math.max(-1, Math.min(1, (l1 * l1 + D * D - l2 * l2) / (2 * l1 * D))));
        const kx = hip[0] + Math.cos(al) * l1, ky = hip[1] + Math.sin(al) * l1;
        place(L.thigh, [hip[0], hip[1], z * 0.8], [kx, ky, z]);
        place(L.shank, [kx, ky, z], [ax, ay, z]);
        L.foot.position.set(px + 0.02, py + 0.04, z);
        L.crank.position.set(px / 2, 0.28 + (py - 0.28) / 2, L.s * 0.085);
        L.crank.rotation.z = -a;
      }
    };
    pose(0, 0);
    return { g, pose, up };
  }
  // ---------- ガレージと同じ3Dのバイクとライダー ----------
  // 自分: ガレージで組んだ「いま選んでいる構成」。ライバル: 同じモデルを複製して、フレームを赤に塗る
  let GB = null;
  // ガレージのバイクは、部品1つ1つが別の物体(約130個)で、1コマに部品の数だけ「描く命令」が出る(影や映り込みでも、もう一度)。
  // いっしょに動く部品(同じ部位・同じ回る軸の下)で、材質の中身が同じもの同士を1つの形にまとめる。
  // 頂点の数も見た目も同じで、描く命令の数だけが減る。まとめられない部品(透ける物・写真を貼る物など)はそのまま。
  // across: 部位(フレーム・フォーク・サドル…)をまたいでまとめる(部位を動かさない、レースのほかの選手のバイク)
  function mergeBike(bikeG, across) {
    const THREE = T();
    const moving = (o) => !!(o.userData && (o.userData.spin || o.userData.crank || o.userData.pedal || (!across && o.userData.slot)));
    // 材質の中身を文字にする(同じ文字なら、同じ見た目)。比べられない物が入っていたら null
    const matSig = (m) => {
      const out = [m.type];
      for (const k of Object.keys(m).sort()) {
        if (k === "uuid" || k === "name" || k === "version") continue;
        const v = m[k];
        if (v == null || typeof v === "number" || typeof v === "string" || typeof v === "boolean") out.push(k + "=" + v);
        else if (v.isColor) out.push(k + "=" + v.r + "," + v.g + "," + v.b);
        else if (v.isTexture) out.push(k + "=t" + v.uuid);
        else if (v.isVector2 || v.isVector3) out.push(k + "=" + v.toArray().join(","));
        else if (Array.isArray(v) && v.every((x) => typeof x === "number")) out.push(k + "=[" + v.join(",") + "]");
        else if (k === "defines" || k === "userData") {
          for (const d of Object.keys(v)) if (typeof v[d] === "object" && v[d] !== null) return null;
          out.push(k + "=" + JSON.stringify(v));
        } else return null;
      }
      return out.join(";");
    };
    bikeG.updateMatrixWorld(true);
    const sets = new Map();
    bikeG.traverse((o) => {
      if (!o.isMesh || o.isInstancedMesh || o.isSkinnedMesh || o.children.length || moving(o) || o.userData.decal) return;
      const m = o.material, g = o.geometry;
      if (!m || Array.isArray(m) || m.transparent || !g || !g.attributes.position || !g.attributes.normal) return;
      if (Object.keys(g.morphAttributes || {}).length || g.drawRange.start !== 0 || g.drawRange.count !== Infinity) return;
      const names = Object.keys(g.attributes).sort();
      for (const n of names) {
        const at = g.attributes[n];
        if (!["position", "normal", "uv", "color"].includes(n) || at.isInterleavedBufferAttribute || at.normalized || !(at.array instanceof Float32Array)) return;
      }
      if (g.index && g.index.count % 3) return;
      // いっしょに動く親(部位か、回る軸)を探す。途中に見えない物があれば、まとめない
      let a = o;
      while (a === o || !(a === bikeG || moving(a))) {
        if (!a.visible || !a.parent) return;
        a = a.parent;
      }
      const sig = matSig(m);
      if (!sig) return;
      const key = [a.uuid, sig, o.castShadow, o.receiveShadow, o.renderOrder, o.layers.mask, o.frustumCulled, names.map((n) => n + g.attributes[n].itemSize).join(",")].join("|");
      if (!sets.has(key)) sets.set(key, { anchor: a, names, list: [] });
      sets.get(key).list.push(o);
    });
    // まず全部の形を作ってから、最後に入れ替える(途中で失敗しても、もとのバイクのまま)
    const jobs = [];
    const inv = new THREE.Matrix4(), rel = new THREE.Matrix4(), nm = new THREE.Matrix3(), v = new THREE.Vector3();
    for (const { anchor, names, list } of sets.values()) {
      if (list.length < 2) continue;
      inv.copy(anchor.matrixWorld).invert();
      let nv = 0, ni = 0;
      for (const o of list) (nv += o.geometry.attributes.position.count), (ni += o.geometry.index ? o.geometry.index.count : o.geometry.attributes.position.count);
      const arr = {};
      for (const n of names) arr[n] = new Float32Array(nv * list[0].geometry.attributes[n].itemSize);
      const idx = nv > 65535 ? new Uint32Array(ni) : new Uint16Array(ni);
      let v0 = 0, i0 = 0;
      for (const o of list) {
        const g = o.geometry, cnt = g.attributes.position.count;
        rel.multiplyMatrices(inv, o.matrixWorld);
        nm.getNormalMatrix(rel);
        const flip = rel.determinant() < 0; // 鏡うつしの部品は、面の表裏を入れ替える
        for (const n of names) {
          const at = g.attributes[n], sz = at.itemSize;
          arr[n].set(at.array.subarray(0, cnt * sz), v0 * sz);
        }
        for (let i = v0; i < v0 + cnt; i++) {
          v.fromArray(arr.position, i * 3).applyMatrix4(rel).toArray(arr.position, i * 3);
          v.fromArray(arr.normal, i * 3).applyMatrix3(nm).normalize().toArray(arr.normal, i * 3);
        }
        const ix = g.index ? g.index.array : null, n3 = ix ? g.index.count : cnt;
        for (let i = 0; i < n3; i += 3) {
          const p = ix ? ix[i] : i, q = ix ? ix[i + 1] : i + 1, r = ix ? ix[i + 2] : i + 2;
          idx[i0++] = v0 + p;
          idx[i0++] = v0 + (flip ? r : q);
          idx[i0++] = v0 + (flip ? q : r);
        }
        v0 += cnt;
      }
      const geo = new THREE.BufferGeometry();
      for (const n of names) geo.setAttribute(n, new THREE.BufferAttribute(arr[n], list[0].geometry.attributes[n].itemSize));
      geo.setIndex(new THREE.BufferAttribute(idx, 1));
      const f = list[0], mesh = new THREE.Mesh(geo, f.material);
      mesh.castShadow = f.castShadow;
      mesh.receiveShadow = f.receiveShadow;
      mesh.renderOrder = f.renderOrder;
      mesh.layers.mask = f.layers.mask;
      mesh.frustumCulled = f.frustumCulled;
      jobs.push({ anchor, list, mesh });
    }
    let cut = 0;
    for (const { anchor, list, mesh } of jobs) {
      for (const o of list) o.parent.remove(o);
      anchor.add(mesh);
      cut += list.length - 1;
    }
    return cut;
  }
  // orDefault: ガレージの保存データがなくても、ふつうの体格(172cm・65kg)とTCRの形で作る(レース: ほかの選手と同じ作りにそろえる)
  function garageBikers(meFallback, rivalFallback, orDefault) {
    const THREE = T();
    let root = null, spriteOn = false;
    try {
      const G = typeof Store !== "undefined" && Store.garage;
      if (typeof View3D === "undefined" || typeof Fit === "undefined") return null;
      let b = G && G.builds ? G.builds[G.active] || G.builds.current : null, body = G && G.body;
      if (!b || !b.geo || !b.parts || !body) {
        if (!orDefault || typeof Parts === "undefined") return null;
        (b = { parts: {}, geo: {}, pos: {} }), (body = { height: 1.72, weight: 65 });
      }
      const tire = (b.parts.tires && b.parts.tires.attrs && b.parts.tires.attrs.width) || 28;
      // ガレージの保存データを書き換えないよう、複製して使う
      const bc = JSON.parse(JSON.stringify(b));
      // 装着済み(いまのバイク)で走るときは、実車の形(小さいアルミフレーム・一体型ハンドル)。乗り換えの構成なら TCR の形
      bc.look = G && G.builds && b === G.builds.current ? "mine" : "tcr";
      // 写真から作ったバイクで走るときは、乗り手の姿勢をそのバイクの形に合わせる。
      // (絵のバイクは、ガレージのバイクとサドル・ブラケットの位置が違う。そのままだと手が届かず、サドルから浮く)
      try {
        // 写真のバイク(1枚の絵)は使わない。絵は決まった角度からの見た目しか持たないので、見る向きによって
        // 体の向きとずれ、手がハンドルから外れ、サドルから浮いて見える。体に合わせて作る3Dのバイク(黒いTCRの形)だけにした
        spriteOn = false;
      } catch (e) {}
      if (spriteOn) {
        // 絵(横向きのコマ)の中で測った位置。BB を原点に、前が+x・上が+y。単位は「車輪の半径=150」のときの長さ
        const K = (0.311 + tire / 1000) / 150;
        const P = { saddle: [-93.4, 325], hood: [280.3, 298.2], rear: [-182.8, 40.6] };
        const sd = P.saddle, rr = P.rear;
        bc.geo = Object.assign({}, bc.geo, { seatAngle: (Math.atan2(sd[1], -sd[0]) * 180) / Math.PI, chainstay: Math.hypot(rr[0], rr[1]) * K, bbDrop: rr[1] * K });
        bc.pos = Object.assign({}, bc.pos, { saddleHeight: Math.hypot(sd[0], sd[1]) * K, saddleSetback: 0, reachAdj: 0, dropAdj: 0 });
        const h0 = Fit.bike(bc.geo, bc.pos, { radius: 0.311 + tire / 1000 }).grips.hoods.pt;
        bc.pos.reachAdj = P.hood[0] * K - h0.x;
        bc.pos.dropAdj = -(P.hood[1] * K - h0.y);
      }
      const fit = Fit.compute({ geo: bc.geo, pos: bc.pos, aero: Parts.aeroOf(b.parts), wheelRadius: 0.311 + tire / 1000 }, body);
      root = View3D.headless(fit, bc, body);
    } catch (e) {
      return null;
    }
    if (!root) return null;
    // 自分: 簡単な形は隠して、ガレージのモデルを入れる(名札などはそのまま)
    for (const c of meFallback.g.children) c.visible = false;
    meFallback.g.add(root);
    meFallback.pose = () => {};
    meFallback.ownRock = true;
    // 写真から作ったバイク(コマ画像)に差し替える: 3Dのバイクは隠し、カメラから見た角度のコマを板に貼って立てる。
    // ライダーは3Dのまま。ライバルはガレージの3Dのバイク(赤)のまま
    let imp = null, bikeG = null;
    try {
      const on = spriteOn;
      bikeG = View3D.bikeObj && View3D.bikeObj();
      // バイクの部品をまとめて、描く命令を減らす(失敗しても、もとのまま走れる)
      try {
        if (bikeG && !on) Perf.merged = mergeBike(bikeG);
      } catch (e) {
        console.error(e);
      }
      if (on && bikeG && typeof BikeSpin !== "undefined") {
        const S = BikeSpin.SMALL, Rw = View3D.wheelRadius();
        const m = Rw / 150; // もとの動画で、車輪の半径は150px
        const W = 780 * m, H = 550 * m; // 切り出した1コマは 780×550px、地面(回る軸の足もと)は下から70px
        root.updateMatrixWorld(true);
        // 前後のタイヤの真ん中に立てる(地面はタイヤの接地点)
        let tiresObj = null;
        bikeG.traverse((o) => !tiresObj && o.userData && o.userData.slot === "tires" && (tiresObj = o));
        const box = new THREE.Box3().setFromObject(tiresObj || bikeG);
        const ctr = root.worldToLocal(box.getCenter(new THREE.Vector3()));
        const tex = new THREE.TextureLoader().load(S.src);
        if ("colorSpace" in tex) tex.colorSpace = THREE.SRGBColorSpace;
        else tex.encoding = THREE.sRGBEncoding;
        tex.repeat.set(1 / S.cols, 1 / S.rows);
        tex.generateMipmaps = false;
        tex.minFilter = THREE.LinearFilter;
        const mesh = new THREE.Mesh(new THREE.PlaneGeometry(W, H), new THREE.MeshBasicMaterial({ map: tex, alphaTest: 0.45, side: THREE.DoubleSide }));
        // 絵の中の BB(中心から 40.6 後ろ・94.7 下)を、3Dの BB(原点)に重ねる
        mesh.position.set(40.6 * m, 94.7 * m, ctr.z);
        mesh.userData.impostor = true;
        root.add(mesh);
        bikeG.visible = false;
        const v = new THREE.Vector3();
        imp = {
          mesh,
          face(cam) {
            if (!cam) return;
            v.copy(cam.position);
            root.worldToLocal(v);
            const a = Math.atan2(v.x - mesh.position.x, v.z - mesh.position.z); // 右横(+z)から見て0、正面(+x)から見て90度
            mesh.rotation.y = a;
            const f = ((Math.round((a / (Math.PI * 2)) * S.n) % S.n) + S.n) % S.n;
            tex.offset.set((f % S.cols) / S.cols, 1 - (Math.floor(f / S.cols) + 1) / S.rows);
          },
        };
      }
    } catch (e) {
      console.error(e);
      imp = null;
    }
    const R = View3D.wheelRadius();
    const st = { crank: 90, wheel: 0, rCrank: 270, rWheel: 0, drop: 0, rDrop: 0, clone: null, src: null, dst: null, busy: false };
    async function makeRival() {
      st.busy = true;
      try {
        const { clone } = await import("three/examples/jsm/utils/SkeletonUtils.js");
        View3D.poseAt(st.crank, st.wheel);
        const c = clone(root);
        // フレームとフォークを赤に
        c.traverse((o) => {
          if (o.userData && (o.userData.slot === "frame" || o.userData.slot === "fork"))
            o.traverse((m) => {
              if (m.isMesh && m.material && m.material.color && !m.material.map) {
                m.material = m.material.clone();
                m.material.color.setHex(0xc81e3a);
              }
            });
        });
        st.src = [];
        st.dst = [];
        root.traverse((o) => st.src.push(o));
        c.traverse((o) => st.dst.push(o));
        if (st.src.length !== st.dst.length) return;
        for (const ch of rivalFallback.g.children) if (!ch.isSprite) ch.visible = false;
        rivalFallback.g.add(c);
        rivalFallback.pose = () => {};
        rivalFallback.ownRock = true;
        st.clone = c;
      } catch (e) {
        // 複製できなければ、ライバルは簡単な形のまま
      } finally {
        st.busy = false;
      }
    }
    return {
      // mySp / rvSp: スプリント中か。手はドロップの下へ(0.25秒ほどで持ち替え)、回転も上がる(約85→110rpm)
      update(dt, myPed, myV, rvPed, rvV, mySp, rvSp) {
        // 手の位置(drop): スプリント中か、レースで下ハンを持っているとき(me.grip / rival.grip)。腰を浮かせるの(stand)は、スプリント中だけ
        ease2(st, "stand", mySp ? 1 : 0, 9, dt);
        ease2(st, "rStand", rvSp ? 1 : 0, 9, dt);
        ease2(st, "drop", Math.max(mySp ? 1 : 0, me.grip || 0), 9, dt);
        ease2(st, "rDrop", Math.max(rvSp ? 1 : 0, rival.grip || 0), 9, dt);
        if (myPed) st.crank = (st.crank + dt * (me.cadO > 0 ? me.cadO * 57.2958 : 510 * (1 + 0.3 * st.stand))) % 360;
        st.wheel += (myV * dt) / R;
        if (rvPed) st.rCrank = (st.rCrank + dt * 510 * (1 + 0.3 * st.rStand)) % 360;
        st.rWheel += (rvV * dt) / R;
        // rivalFallback.noClone: レースでは、ライバルもほかの選手と同じ作り(自分の複製ではなく、ライバルの色と体格)にするので、複製しない
        if (!st.clone && !st.busy && !rivalFallback.noClone && View3D.hasRig() && (st.tries = (st.tries || 0) + 1) < 4) makeRival();
        if (st.clone) {
          View3D.poseAt(st.rCrank, st.rWheel, st.rDrop, st.rStand);
          const a = st.src, b = st.dst;
          for (let i = 0; i < a.length; i++) {
            b[i].position.copy(a[i].position);
            b[i].quaternion.copy(a[i].quaternion);
            b[i].scale.copy(a[i].scale);
            // ライバルは3Dのバイクのまま(写真のバイクの板は出さない)
            b[i].visible = imp && a[i] === bikeG ? true : imp && a[i] === imp.mesh ? false : a[i].visible;
          }
        }
        View3D.poseAt(st.crank, st.wheel, st.drop, st.stand);
        if (imp) imp.face(camera);
      },
    };
  }

  // ---------- レースのほかの選手: 自分と同じ作り方(ガレージの3Dのバイクと人体モデル) ----------
  // バイクの型ごとに1台を作り、こぐ姿勢を前もって作っておく(View3D.bakeRider)。選手ごとには、それを複製して、
  // 色(フレーム・ジャージ・ヘルメット・グローブ・シューズ)と体格(大きさ・体の横幅)を変える。形(ジオメトリ)は、同じ型どうしで共有する
  const CpuBike = (() => {
    // 型ごとのバイクの形(形で見分けられるように)
    //   エアロ: 太く平たいエアロのパイプ・60mmのディープリム・後ろはディスクホイール・エアロのハンドル
    //   スプリント: エアロのパイプ・45mmのリム / オールラウンド: 前下がりのトップチューブ(TCRの形)・30mm・28C
    //   クリテ: TCRの形・38mm・ステム一体のハンドル・細い25C / ヘビー: 水平な丸いパイプ・22mmの低いリム・太い32C
    const TYPES = {
      aero: { shape: "plain", frame: "aero", rimF: 60, rimR: 60, disc: true, bar: "aero", tire: 25 },
      sprint: { shape: "plain", frame: "aero", rimF: 45, rimR: 45, disc: false, bar: "aero", tire: 25 },
      all: { shape: "tcr", frame: "round", rimF: 30, rimR: 30, disc: false, bar: "round", tire: 28 },
      crit: { shape: "tcr", frame: "round", rimF: 38, rimR: 38, disc: false, bar: "integrated", tire: 25 },
      heavy: { shape: "plain", frame: "round", rimF: 22, rimR: 22, disc: false, bar: "round", tire: 32 },
    };
    const H0 = 1.72; // 型の1台の身長(選手ごとの身長は、全体の大きさで変える)
    const masters = new Map(), looks = new Map();
    let lib = null, libP = null, mask = null;
    function prep() {
      if (libP) return libP;
      libP = (async () => {
        const { clone } = await import("three/examples/jsm/utils/SkeletonUtils.js");
        const load = (u) =>
          new Promise((ok) => {
            const im = new Image();
            im.onload = () => ok(im);
            im.onerror = () => ok(null);
            im.src = u;
          });
        const [img, head] = await Promise.all([load("assets/rider/body_color.jpg"), load("assets/rider/head_color.jpg")]);
        return (lib = { clone, img, head });
      })();
      return libP;
    }
    // 型の1台のバイクを、見た目を変えずに描く命令の少ない形にする(部位を動かさない、レースのほかの選手のバイク):
    //  1) 同じ軸で回る物(車輪・タイヤ・スプロケット / クランクとチェーンリング)は、軸ごとに1つの台にまとめる
    //  2) 同じ台の中の部品を、材質の種類ごとに1つの形にまとめる。色・つや(粗さ)・金属らしさが部品ごとに違っても、
    //     色は頂点の色に、粗さと金属らしさは頂点ごとの値(rm)にして、もとの部品と同じ見え方のまま1回で描く
    function packBike(bikeG) {
      const THREE = T();
      const moving = (o) => !!(o.userData && (o.userData.spin || o.userData.crank || o.userData.pedal));
      // 回る物の角度を0に戻してから(作るときに回した角度が残っている)
      bikeG.traverse((o) => (o.userData.spin || o.userData.crank) && (o.rotation.z = 0));
      bikeG.updateMatrixWorld(true);
      const inv = new THREE.Matrix4().copy(bikeG.matrixWorld).invert();
      const zAx = new THREE.Vector3();
      for (const flag of ["spin", "crank"]) {
        const list = [];
        bikeG.traverse((o) => {
          if (!o.userData[flag]) return;
          for (let a = o.parent; a && a !== bikeG; a = a.parent) if (moving(a)) return; // 回る物の中の回る物は、そのまま
          list.push(o);
        });
        const piv = new Map();
        for (const o of list) {
          const m = new THREE.Matrix4().multiplyMatrices(inv, o.matrixWorld);
          const p = new THREE.Vector3().setFromMatrixPosition(m);
          zAx.set(m.elements[8], m.elements[9], m.elements[10]).normalize();
          if (zAx.z < 0.9999) continue; // 軸が横(z)向きでない物は、そのまま
          const key = Math.round(p.x * 2000) + "," + Math.round(p.y * 2000);
          let P = piv.get(key);
          if (!P) {
            P = new THREE.Group();
            P.position.set(p.x, p.y, 0);
            P.userData[flag] = true;
            bikeG.add(P);
            P.updateMatrixWorld(true);
            piv.set(key, P);
          }
          const lm = new THREE.Matrix4().copy(P.matrixWorld).invert().multiply(o.matrixWorld);
          o.parent.remove(o);
          lm.decompose(o.position, o.quaternion, o.scale);
          delete o.userData[flag];
          P.add(o);
        }
      }
      bikeG.updateMatrixWorld(true);
      // 材質の種類(色・粗さ・金属らしさ以外が同じ物)
      const clsOf = (m) => {
        const out = [m.type];
        for (const k of Object.keys(m).sort()) {
          if (k === "uuid" || k === "name" || k === "version" || k === "color" || k === "roughness" || k === "metalness" || k[0] === "_") continue;
          const v = m[k];
          if (v == null || typeof v === "number" || typeof v === "string" || typeof v === "boolean") out.push(k + "=" + v);
          else if (v.isColor) out.push(k + "=" + v.r + "," + v.g + "," + v.b);
          else if (v.isTexture) out.push(k + "=t" + v.uuid);
          else if (v.isVector2 || v.isVector3) out.push(k + "=" + v.toArray().join(","));
          else if (Array.isArray(v) && v.every((x) => typeof x === "number")) out.push(k + "=[" + v.join(",") + "]");
          else if (k === "defines" || k === "userData") {
            for (const d of Object.keys(v)) if (typeof v[d] === "object" && v[d] !== null) return null;
            out.push(k + "=" + JSON.stringify(v));
          } else return null;
        }
        return out.join(";");
      };
      const texOf = (m) => Object.keys(m).some((k) => m[k] && m[k].isTexture);
      const sets = new Map();
      bikeG.traverse((o) => {
        if (!o.isMesh || o.isSkinnedMesh || o.isInstancedMesh || o.children.length || moving(o) || o.userData.decal) return;
        const m = o.material, g = o.geometry;
        if (!m || Array.isArray(m) || m.transparent || m.vertexColors || !g || !g.attributes.position || !g.attributes.normal) return;
        if (Object.keys(g.morphAttributes || {}).length || g.drawRange.start !== 0 || g.drawRange.count !== Infinity) return;
        const tex = texOf(m);
        for (const n of Object.keys(g.attributes)) {
          const at = g.attributes[n];
          if (!["position", "normal", "uv", "uv2"].includes(n) || at.isInterleavedBufferAttribute || at.normalized || !(at.array instanceof Float32Array)) return;
        }
        if (tex && !g.attributes.uv) return;
        if (g.index && g.index.count % 3) return;
        let a = o.parent;
        if (!o.visible) return;
        while (a !== bikeG && !moving(a)) {
          if (!a || !a.visible) return;
          a = a.parent;
        }
        const cls = clsOf(m);
        if (!cls) return;
        const key = [a.uuid, cls, o.castShadow, o.receiveShadow, o.renderOrder, o.layers.mask, o.frustumCulled].join("|");
        if (!sets.has(key)) sets.set(key, { anchor: a, tex, list: [] });
        sets.get(key).list.push(o);
      });
      const rel = new THREE.Matrix4(), nm = new THREE.Matrix3(), v = new THREE.Vector3();
      let cut = 0;
      for (const { anchor, tex, list } of sets.values()) {
        if (list.length < 2) continue;
        const ainv = new THREE.Matrix4().copy(anchor.matrixWorld).invert();
        const m0 = list[0].material;
        const cols = new Set(list.map((o) => o.material.color ? o.material.color.getHex() : 0)), rms = new Set(list.map((o) => o.material.roughness + "," + o.material.metalness));
        const useCol = cols.size > 1 && !!m0.color, useRM = rms.size > 1 && !m0.roughnessMap && !m0.metalnessMap && m0.roughness != null;
        let nv = 0, ni = 0;
        for (const o of list) (nv += o.geometry.attributes.position.count), (ni += o.geometry.index ? o.geometry.index.count : o.geometry.attributes.position.count);
        const P = new Float32Array(nv * 3), N = new Float32Array(nv * 3), UV = tex ? new Float32Array(nv * 2) : null, CO = useCol ? new Float32Array(nv * 3) : null, RM = useRM ? new Float32Array(nv * 2) : null;
        const idx = nv > 65535 ? new Uint32Array(ni) : new Uint16Array(ni);
        let v0 = 0, i0 = 0;
        for (const o of list) {
          const g = o.geometry, cnt = g.attributes.position.count, mt = o.material;
          rel.multiplyMatrices(ainv, o.matrixWorld);
          nm.getNormalMatrix(rel);
          const flip = rel.determinant() < 0;
          for (let i = 0; i < cnt; i++) {
            v.fromBufferAttribute(g.attributes.position, i).applyMatrix4(rel).toArray(P, (v0 + i) * 3);
            v.fromBufferAttribute(g.attributes.normal, i).applyMatrix3(nm).normalize().toArray(N, (v0 + i) * 3);
            if (UV) (UV[(v0 + i) * 2] = g.attributes.uv.getX(i)), (UV[(v0 + i) * 2 + 1] = g.attributes.uv.getY(i));
            if (CO) (CO[(v0 + i) * 3] = mt.color.r), (CO[(v0 + i) * 3 + 1] = mt.color.g), (CO[(v0 + i) * 3 + 2] = mt.color.b);
            if (RM) (RM[(v0 + i) * 2] = mt.roughness), (RM[(v0 + i) * 2 + 1] = mt.metalness);
          }
          const ix = g.index ? g.index.array : null, n3 = ix ? g.index.count : cnt;
          for (let i = 0; i < n3; i += 3) {
            const p = ix ? ix[i] : i, q = ix ? ix[i + 1] : i + 1, r = ix ? ix[i + 2] : i + 2;
            idx[i0++] = v0 + p;
            idx[i0++] = v0 + (flip ? r : q);
            idx[i0++] = v0 + (flip ? q : r);
          }
          v0 += cnt;
        }
        const geo = new THREE.BufferGeometry();
        geo.setAttribute("position", new THREE.BufferAttribute(P, 3));
        geo.setAttribute("normal", new THREE.BufferAttribute(N, 3));
        if (UV) geo.setAttribute("uv", new THREE.BufferAttribute(UV, 2));
        if (CO) geo.setAttribute("color", new THREE.BufferAttribute(CO, 3));
        if (RM) geo.setAttribute("rm", new THREE.BufferAttribute(RM, 2));
        geo.setIndex(new THREE.BufferAttribute(idx, 1));
        let mat = m0;
        if (useCol || useRM) {
          mat = m0.clone();
          if (useCol) mat.color.setRGB(1, 1, 1), (mat.vertexColors = true);
          if (useRM) {
            mat.onBeforeCompile = (sh) => {
              sh.vertexShader = sh.vertexShader.replace("#include <common>", "#include <common>\nattribute vec2 rm;\nvarying vec2 vRM;").replace("#include <begin_vertex>", "#include <begin_vertex>\nvRM = rm;");
              sh.fragmentShader = sh.fragmentShader.replace("#include <common>", "#include <common>\nvarying vec2 vRM;").replace("#include <roughnessmap_fragment>", "float roughnessFactor = vRM.x;").replace("#include <metalnessmap_fragment>", "float metalnessFactor = vRM.y;");
            };
            mat.customProgramCacheKey = () => "cpuRM";
          }
        }
        const f = list[0], mesh = new THREE.Mesh(geo, mat);
        mesh.castShadow = f.castShadow;
        mesh.receiveShadow = f.receiveShadow;
        mesh.renderOrder = f.renderOrder;
        mesh.layers.mask = f.layers.mask;
        mesh.frustumCulled = f.frustumCulled;
        for (const o of list) o.parent.remove(o);
        anchor.add(mesh);
        cut += list.length - 1;
      }
      // 空になった入れ物は外す
      const empty = [];
      bikeG.traverse((o) => o !== bikeG && !o.isMesh && !moving(o) && !o.children.length && o.type === "Group" && empty.push(o));
      for (const o of empty) o.parent && o.parent.remove(o);
      return cut;
    }
    // 人体モデルは8つの部分(8つの物と骨組み)に分かれている(材質は顔と体の2種類だけ)。1つの物と1つの骨組みにまとめ、
    // 同じ種類の材質どうしを並べ直して、2回で描く(8→2)。形の頂点は自分のモデルと共用のまま、並べ方(index)だけ新しくする。
    // 姿勢で体は動くので、「画面の外なら描かない」判定には、こぐ姿勢が入る大きめの球を使う
    function mergeSkin(rc) {
      const THREE = T();
      const list = [];
      rc.traverse((o) => o.isSkinnedMesh && list.push(o));
      if (!list.length) return;
      const f = list[0], g0 = f.geometry, par = f.parent, isHead = (m) => /head/i.test((m && m.name) || "");
      if (list.some((o) => o.parent !== par || Array.isArray(o.material) || !o.geometry.index || o.skeleton.bones.length !== f.skeleton.bones.length || o.skeleton.bones.some((b, i) => b !== f.skeleton.bones[i]))) return;
      for (const o of list) for (const k of Object.keys(g0.attributes)) if (o.geometry.attributes[k] !== g0.attributes[k]) return;
      const body = list.find((o) => !isHead(o.material)), head = list.find((o) => isHead(o.material));
      if (!body || !head) return;
      // 1つの物の中の部分(groups)も数える
      const parts = [];
      for (const o of list) {
        const ix = o.geometry.index.array, gs = o.geometry.groups.length ? o.geometry.groups : [{ start: 0, count: o.geometry.index.count }];
        for (const gr of gs) parts.push({ head: isHead(o.material), arr: ix.subarray(gr.start, gr.start + gr.count) });
      }
      const n = parts.reduce((a, p) => a + p.arr.length, 0), idx = g0.attributes.position.count > 65535 ? new Uint32Array(n) : new Uint16Array(n);
      const geo = new THREE.BufferGeometry();
      let at = 0;
      [false, true].forEach((want, mi) => {
        const st = at;
        for (const p of parts) if (p.head === want) idx.set(p.arr, at), (at += p.arr.length);
        geo.addGroup(st, at - st, mi);
      });
      for (const k of Object.keys(g0.attributes)) geo.setAttribute(k, g0.attributes[k]);
      geo.setIndex(new THREE.BufferAttribute(idx, 1));
      geo.computeBoundingSphere();
      geo.boundingSphere.radius *= 1.8;
      const sk = new THREE.SkinnedMesh(geo, [body.material, head.material]);
      sk.name = f.name;
      sk.position.copy(f.position);
      sk.quaternion.copy(f.quaternion);
      sk.scale.copy(f.scale);
      sk.bind(f.skeleton, f.bindMatrix);
      sk.frustumCulled = true;
      for (const o of list) par.remove(o);
      par.add(sk);
    }
    // 型の1台(作れなければ null)。自分のモデル(ガレージの人体モデル)が読み込まれたあとに作る
    function master(type) {
      if (masters.has(type)) return masters.get(type);
      const t = TYPES[type] || TYPES.all;
      const parts = { frame: { attrs: { aero: t.frame } }, wheels: { attrs: { rimFront: t.rimF, rimRear: t.rimR, discRear: t.disc } }, tires: { attrs: { width: t.tire } }, handlebar: { attrs: { type: t.bar } } };
      const body = { height: H0, weight: 66 };
      let m = null;
      try {
        const fit = Fit.compute({ geo: {}, pos: {}, aero: Parts.aeroOf(parts), wheelRadius: 0.311 + t.tire / 1000 }, body);
        m = View3D.bakeRider(fit, { parts, look: "cpu", shape: t.shape, color: "#0b0c0e", geo: {}, pos: {} }, body, lib.clone);
        if (m) {
          const THREE = T();
          // まっすぐな円柱(パイプ・軸・スポーク)の、長さ方向の細かい区切りをなくす。円柱の面は長さ方向にまっすぐなので、
          // 区切りがなくても描いた見た目(形・光・影)は同じ(区切りは、ガレージの写真モードの光の計算のためのもの)
          m.bike.traverse((o) => {
            const g = o.geometry, p = g && g.parameters;
            if (!(o.isMesh || o.isInstancedMesh) || !g || g.type !== "CylinderGeometry" || !p || p.heightSegments <= 1) return;
            const ng = new THREE.CylinderGeometry(p.radiusTop, p.radiusBottom, p.height, p.radialSegments, 1, p.openEnded, p.thetaStart, p.thetaLength);
            if (g.userData.flat) ng.scale(1, 1, g.userData.flat), (ng.userData.flat = g.userData.flat);
            // 作ったあとに形を動かした円柱は、そのまま(大きさの箱が同じときだけ入れかえる)
            g.computeBoundingBox();
            ng.computeBoundingBox();
            if (g.boundingBox.min.distanceTo(ng.boundingBox.min) + g.boundingBox.max.distanceTo(ng.boundingBox.max) > 1e-6) return ng.dispose();
            o.geometry = ng;
          });
          // バイクの部品を、材質ごとにまとめる(描く命令を減らす。見た目は同じ)
          try {
            packBike(m.bike);
          } catch (e) {
            console.error(e);
          }
          try {
            mergeSkin(m.root);
          } catch (e) {
            console.error(e);
          }
          // 影: 小さな動く部品(ペダル・クランク・プーリー・ハブ・スポーク・スプロケット)とサングラスも落とさない。
          // 車輪の影は、タイヤとリム(ディスク)で出る
          m.root.traverse((o) => {
            if (!o.isMesh) return;
            o.castShadow = o.receiveShadow = true;
            for (let a = o; a && a !== m.root; a = a.parent) {
              if (a.userData.pedal || a.userData.crank || a.name === "glasses") o.userData.nsh = true;
              if (a.userData.spin && !(o.material && o.material.map)) o.userData.nsh = true;
            }
          });
        }
      } catch (e) {
        console.error(e);
        m = null;
      }
      masters.set(type, m);
      return m;
    }
    // 人体モデルのテクスチャの上で、どこがジャージ・パンツ・手(グローブ)・足(シューズ)かの地図(三角形をいちばん強く引っぱる骨で分ける)。
    // 体の絵と、顔の絵(首とえりもとのジャージも描かれている)の2枚ぶん
    function kitMask(m) {
      if (mask) return mask;
      let sk = null;
      m.root.traverse((o) => !sk && o.isSkinnedMesh && (sk = o));
      if (!sk || !lib.img || !lib.head) return null;
      const g = sk.geometry, uv = g.attributes.uv, si = g.attributes.skinIndex, sw = g.attributes.skinWeight, idx = g.index;
      const mats = Array.isArray(sk.material) ? sk.material : [sk.material];
      const bodyMi = mats.findIndex((x) => !/head/i.test(x.name || "")), headMi = mats.findIndex((x) => /head/i.test(x.name || ""));
      if (bodyMi < 0 || headMi < 0 || !g.groups.length) return null;
      const S = 512;
      // 体: 1=ジャージ 2=パンツ 3=グローブ 4=シューズ(えりもとはジャージ。首の肌は明るい色なので、色を変える所(暗い生地)には入らない)
      // 顔の絵: ジャージ(えりもと)だけ。髪・まゆ・ひげは顔の骨なので入らない
      const kindB = (n) => (/Spine|Clavicle|UpperArm|Neck|Head/.test(n) ? 1 : /Pelvis|Thigh/.test(n) ? 2 : /Hand|Finger/.test(n) ? 3 : /Foot|Toe/.test(n) ? 4 : 0);
      const kindH = (n) => (/Spine|Clavicle|Neck$/.test(n) ? 1 : 0);
      const bones = sk.skeleton.bones.map((b) => b.name || "");
      // 2通りの向き(テクスチャの上下)で塗って、ジャージの所がテクスチャの黒い生地に重なる方を使う
      // ジャージの胴の部分(テクスチャの上でつながった1つの島)の下の方は、腰の骨が強いのでパンツに分かれてしまう。
      // つながった島ごとに、ジャージが多い島は、島じゅうをジャージにする(すそがギザギザに黒く残らないように)。
      // 太ももの島(パンツが9割より多い島)の上のふちにも、背骨の骨が強い三角形が1列まじっていて、ジャージの色の歯が
      // 腰のまわりにギザギザに並んでいた。そういう島のジャージの三角形は、パンツにする(すそは、胴の島と太ももの島の
      // つなぎ目になる。腰をひとまわりする、なめらかな線)
      const islands = (mi, names) => {
        const par = new Int32Array(uv.count).map((_, i) => i);
        const find = (x) => {
          while (par[x] !== x) x = par[x] = par[par[x]];
          return x;
        };
        const tri = [];
        for (const r of g.groups.filter((r) => r.materialIndex === mi))
          for (let i = r.start; i + 2 < r.start + r.count; i += 3) {
            const a = idx.getX(i), b = idx.getX(i + 1), d = idx.getX(i + 2);
            par[find(b)] = find(a);
            par[find(d)] = find(a);
            const ar = Math.abs((uv.getX(b) - uv.getX(a)) * (uv.getY(d) - uv.getY(a)) - (uv.getX(d) - uv.getX(a)) * (uv.getY(b) - uv.getY(a)));
            let best = 0, bw = -1;
            const wv = [sw.getX(a), sw.getY(a), sw.getZ(a), sw.getW(a)], iv = [si.getX(a), si.getY(a), si.getZ(a), si.getW(a)];
            for (let k = 0; k < 4; k++) if (wv[k] > bw) (bw = wv[k]), (best = iv[k]);
            tri.push([a, names[best] || 0, ar]);
          }
        const sum = new Map();
        for (const [a, k, ar] of tri) {
          const rt = find(a), e = sum.get(rt) || [0, 0, 0];
          e[0] += ar;
          if (k === 1) e[1] += ar;
          if (k === 2) e[2] += ar;
          sum.set(rt, e);
        }
        // 1 = ジャージの島・2 = パンツの島・0 = どちらでもない(腕の島は、ジャージの袖と素肌と手で、そのまま)
        return (v) => {
          const e = sum.get(find(v));
          return !e ? 0 : e[1] > e[0] * 0.5 ? 1 : e[2] > 0 && e[2] > (e[1] + e[2]) * 0.9 ? 2 : 0;
        };
      };
      // 顔の絵に描いた襟(首のまわりのジャージ)は、首や顔の骨の三角形にもかかる。体の上の高さ(モデルの寸法: cm・上が+z)が
      // 襟の高さより下の三角形も、ジャージに入れる(色を変えるのは暗い生地の所だけなので、首の肌は変わらない)。
      // 襟の高さは、前(のど)で低く、横と後ろで高い(assets/rider/head_color.jpg に描いた襟と同じ決まり)
      const P = g.attributes.position;
      let zTop = -1e9;
      for (let i = 0; i < P.count; i++) zTop = Math.max(zTop, P.getZ(i));
      const cmZ = zTop > 150 && zTop < 200; // この寸法のモデルのときだけ
      const collar = (a, b, d) => {
        if (!cmZ) return false;
        const x = (P.getX(a) + P.getX(b) + P.getX(d)) / 3, y = (P.getY(a) + P.getY(b) + P.getY(d)) / 3, z = (P.getZ(a) + P.getZ(b) + P.getZ(d)) / 3;
        const ang = (Math.atan2(Math.abs(x), 2 - y) * 180) / Math.PI;
        const h = ang < 30 ? 150.6 + (0.3 * ang) / 30 : ang < 60 ? 150.9 + (1.5 * (ang - 30)) / 30 : ang < 90 ? 152.4 + (2.2 * (ang - 60)) / 30 : 154.6;
        return z < h + 0.4 && z < 157;
      };
      const paint = (mi, kind, flip) => {
        const names = bones.map(kind), island = islands(mi, names);
        const cv = document.createElement("canvas");
        cv.width = cv.height = S;
        const c = cv.getContext("2d");
        // 三角形の縁はなめらかに塗られて薄くなるので、線でもなぞる(すき間が残ると、元の黒い生地が網の目のように残る)
        // (下地は不透明な黒。透明なままだと、縁のほとんど透明な点の色が、読み出すときに大きな値になる)
        const col = ["#000", "rgb(50,0,0)", "rgb(100,0,0)", "rgb(150,0,0)", "rgb(200,0,0)"];
        c.fillStyle = "#000";
        c.fillRect(0, 0, S, S);
        c.lineWidth = 1.6;
        c.lineJoin = "round";
        for (const r of g.groups.filter((r) => r.materialIndex === mi))
          for (let i = r.start; i + 2 < r.start + r.count; i += 3) {
            const a = idx.getX(i), b = idx.getX(i + 1), d = idx.getX(i + 2);
            let best = 0, bw = -1;
            const wv = [sw.getX(a), sw.getY(a), sw.getZ(a), sw.getW(a)], iv = [si.getX(a), si.getY(a), si.getZ(a), si.getW(a)];
            for (let k = 0; k < 4; k++) if (wv[k] > bw) (bw = wv[k]), (best = iv[k]);
            let kd = names[best] || 0;
            if (kd === 1 || kd === 2) kd = island(a) || kd; // ジャージの島はジャージ、パンツの島はパンツ
            if (!kd && mi === headMi && collar(a, b, d)) kd = 1;
            if (!kd) continue;
            c.fillStyle = c.strokeStyle = col[kd];
            c.beginPath();
            [a, b, d].forEach((v, j) => {
              const x = uv.getX(v) * S, y = (flip ? 1 - uv.getY(v) : uv.getY(v)) * S;
              j ? c.lineTo(x, y) : c.moveTo(x, y);
            });
            c.closePath();
            c.fill();
            c.stroke();
          }
        const px = c.getImageData(0, 0, S, S).data;
        const out = new Uint8Array(S * S);
        for (let i = 0; i < S * S; i++) out[i] = Math.min(4, Math.round(px[i * 4] / 50));
        return out;
      };
      const tex = document.createElement("canvas");
      tex.width = tex.height = S;
      const tc = tex.getContext("2d");
      tc.drawImage(lib.img, 0, 0, S, S);
      const tp = tc.getImageData(0, 0, S, S).data;
      const score = (mk) => {
        let n = 0, hit = 0;
        for (let i = 0; i < S * S; i++)
          if (mk[i] === 1) {
            n++;
            const r = tp[i * 4], gg = tp[i * 4 + 1], b = tp[i * 4 + 2], mx = Math.max(r, gg, b), mn = Math.min(r, gg, b);
            if (mx < 95 && mx - mn < 32) hit++;
          }
        return n ? hit / n : 0;
      };
      const A = paint(bodyMi, kindB, true), B = paint(bodyMi, kindB, false), sa = score(A), sb = score(B), flip = sa >= sb;
      mask = { S, body: flip ? A : B, head: paint(headMi, kindH, flip), score: Math.max(sa, sb) };
      return mask;
    }
    const small = () => (typeof matchMedia === "function" && matchMedia("(pointer: coarse)").matches) || innerWidth < 900;
    // 選手ごとの服の絵(体と顔の2枚): もとのテクスチャの黒い生地のところだけ、選手の色にする(しわの陰はそのまま)
    function kitTex(d) {
      const THREE = T();
      if (!mask) return null;
      const rgb = (h) => [(h >> 16) & 255, (h >> 8) & 255, h & 255];
      const C = [null, rgb(d.kit), rgb(d.shorts != null ? d.shorts : 0x16171a), rgb(d.acc), rgb(d.shoe != null ? d.shoe : 0xf2f2f2)];
      const one = (img, M) => {
        const S = small() ? 512 : 1024, MS = mask.S;
        const cv = document.createElement("canvas");
        cv.width = cv.height = S;
        const c = cv.getContext("2d");
        c.drawImage(img, 0, 0, S, S);
        const im = c.getImageData(0, 0, S, S), p = im.data;
        for (let y = 0; y < S; y++) {
          const my = ((y * MS) / S) | 0;
          for (let x = 0; x < S; x++) {
            const i = (y * S + x) * 4, r = p[i], g = p[i + 1], b = p[i + 2], mx = Math.max(r, g, b);
            if (mx > 95 || mx - Math.min(r, g, b) > 32) continue;
            const k = M[my * MS + (((x * MS) / S) | 0)];
            if (!k || (k === 2 && d.shorts == null)) continue;
            const L = r * 0.3 + g * 0.59 + b * 0.11, f = Math.max(0.42, Math.min(1.45, L / 34)), q = C[k];
            p[i] = Math.min(255, q[0] * f);
            p[i + 1] = Math.min(255, q[1] * f);
            p[i + 2] = Math.min(255, q[2] * f);
          }
        }
        c.putImageData(im, 0, 0);
        const t = new THREE.CanvasTexture(cv);
        t.encoding = THREE.sRGBEncoding;
        t.anisotropy = 4;
        return t;
      };
      return { body: one(lib.img, mask.body), head: one(lib.head, mask.head) };
    }
    // ヘルメットの絵(つや消しの黒・深い通気口・灰色の線と文字)の、黒いところを選手の色に(通気口は暗いまま、文字はそのまま)
    function helmetTex(src, hex) {
      const THREE = T(), im = src && src.image;
      if (!im || !im.width) return null;
      const cv = document.createElement("canvas");
      cv.width = im.width;
      cv.height = im.height;
      const c = cv.getContext("2d");
      c.drawImage(im, 0, 0);
      const d = c.getImageData(0, 0, cv.width, cv.height), p = d.data, q = [(hex >> 16) & 255, (hex >> 8) & 255, hex & 255];
      for (let i = 0; i < p.length; i += 4) {
        const L = p[i] * 0.3 + p[i + 1] * 0.59 + p[i + 2] * 0.11;
        if (L > 120) continue;
        const f = Math.max(0.16, Math.min(1.35, L / 46));
        for (let k = 0; k < 3; k++) p[i + k] = Math.min(255, q[k] * f);
      }
      c.putImageData(d, 0, 0);
      const t = new THREE.CanvasTexture(cv);
      t.encoding = src.encoding;
      t.wrapS = src.wrapS;
      t.wrapT = src.wrapT;
      t.repeat.copy(src.repeat);
      t.anisotropy = src.anisotropy;
      return t;
    }
    // 1人分を作る。d: { bike, kit, acc, frame, h(身長m), wt(体の横幅の倍率), shoe, shorts }。作れなければ null
    async function make(d) {
      if (typeof View3D === "undefined" || !View3D.bakeRider || typeof Fit === "undefined" || typeof Parts === "undefined") return null;
      // 自分のガレージのモデル(人体モデル)が読み込まれるまで待つ(最大 約30秒)
      for (let i = 0; i < 150 && !View3D.hasRig(); i++) await new Promise((r) => setTimeout(r, 200));
      if (!View3D.hasRig()) return null;
      await prep();
      const m = master(d.bike);
      if (!m) return null;
      kitMask(m);
      const obj = lib.clone(m.root);
      const inner = obj.getObjectByName("cpuInner");
      const bones = m.bones.map((b) => obj.getObjectByName(b.name));
      const helmet = obj.getObjectByName("helmet"), glasses = obj.getObjectByName("glasses"), rigC = obj.getObjectByName("cpuRig");
      if (!inner || bones.some((b) => !b) || !helmet || !glasses || !rigC) return null;
      const cranks = [], pedals = [], spins = [];
      // 選手ごとの材質(フレームの塗装・ヘルメット・服の絵の体)。同じ見た目どうし(やり直したレース・アシスト列車の3人)は使い回す
      const key = [d.bike, d.kit, d.acc, d.frame, d.shoe, d.shorts].join("|");
      let lk = looks.get(key);
      if (!lk) {
        lk = { paint: new Map(), helmet: null, body: new Map() };
        looks.set(key, lk);
      }
      obj.traverse((o) => {
        if (o.userData.crank) cranks.push(o);
        if (o.userData.pedal) pedals.push(o);
        if (o.userData.spin) spins.push(o);
        // フレームとフォークの塗装だけ、選手のフレームの色に(つやのある塗装)
        if (o.isMesh && !o.isSkinnedMesh && o.material && o.material.userData && o.material.userData.paint) {
          if (!lk.paint.has(o.material)) {
            const pm = o.material.clone();
            pm.color.setHex(d.frame);
            Object.assign(pm, { roughness: 0.36, metalness: 0.08, clearcoat: 1, clearcoatRoughness: 0.08 });
            lk.paint.set(o.material, pm);
          }
          o.material = lk.paint.get(o.material);
        }
      });
      if (!lk.helmet) {
        lk.helmet = helmet.material.clone();
        const ht = helmetTex(helmet.material.map, d.kit);
        if (ht) lk.helmet.map = ht;
        else lk.helmet.color.setHex(d.kit);
      }
      helmet.material = lk.helmet;
      // 体と顔(えりもと): ジャージ・グローブ・シューズの色を変えた絵
      if (lk.tex === undefined) lk.tex = kitTex(d);
      if (lk.tex)
        rigC.traverse((o) => {
          if (!o.isSkinnedMesh) return;
          const ms = Array.isArray(o.material) ? o.material : [o.material];
          const out = ms.map((x) => {
            if (!lk.body.has(x)) {
              const n = x.clone();
              n.map = /head/i.test(x.name || "") ? lk.tex.head : lk.tex.body;
              lk.body.set(x, n);
            }
            return lk.body.get(x);
          });
          o.material = Array.isArray(o.material) ? out : out[0];
        });
      // カメラと自分の間に入ったときに、細かい網目で透かせる材質へ(nfApply)
      nfApply(obj);
      // 体格: 全体の大きさ(身長。バイクも体に合わせた大きさ)と、体の横幅(がっしり・細め)
      const sc = (d.h || H0) / H0;
      obj.scale.setScalar(sc);
      rigC.scale.z = d.wt || 1;
      // こぐ姿勢: 前もって作った姿勢(クランク10度ごと × 4通り)を、いまの角度と持ち方・立ちこぎで混ぜる
      const K = m.keys, P = m.per, nK = m.nK, nb = bones.length, extra = [helmet, glasses];
      const ws = new Float32Array(8), base = new Int32Array(8);
      const st = { crank: Math.random() * 360, wheel: 0, drop: 0, stand: 0, t: performance.now() };
      const setNode = (n, o, withScale) => {
        let px = 0, py = 0, pz = 0, qx = 0, qy = 0, qz = 0, qw = 0, sx = 0, sy = 0, sz = 0, rx = 0, ry = 0, rz = 0, rw = 0, first = true;
        for (let k = 0; k < 8; k++) {
          const w = ws[k];
          if (!w) continue;
          const b = base[k] + o;
          px += K[b] * w;
          py += K[b + 1] * w;
          pz += K[b + 2] * w;
          let x = K[b + 3], y = K[b + 4], z = K[b + 5], q = K[b + 6];
          if (first) (rx = x), (ry = y), (rz = z), (rw = q), (first = false);
          else if (x * rx + y * ry + z * rz + q * rw < 0) (x = -x), (y = -y), (z = -z), (q = -q);
          qx += x * w;
          qy += y * w;
          qz += z * w;
          qw += q * w;
          if (withScale) (sx += K[b + 7] * w), (sy += K[b + 8] * w), (sz += K[b + 9] * w);
        }
        n.position.set(px, py, pz);
        const l = Math.hypot(qx, qy, qz, qw) || 1;
        n.quaternion.set(qx / l, qy / l, qz / l, qw / l);
        if (withScale) n.scale.set(sx, sy, sz);
      };
      return {
        obj,
        st,
        // dc: クランクの進み(ラジアン)、dw: 車輪の回転(半径0.34mとしたときのラジアン)。
        // b2: レースの選手の見た目の入れ物(grip=下ハン・sp=スプリント・dyn.stand=立ちこぎ を読む)
        pose(dc, dw, b2) {
          const now = Pace.now(), dt = Math.min(0.1, Math.max(0, (now - st.t) / 1000));
          st.t = now;
          st.crank = (((st.crank + (dc * 180) / Math.PI) % 360) + 360) % 360;
          st.wheel = (st.wheel + (dw * 0.34) / (m.R * sc)) % (Math.PI * 2);
          const sp = !!(b2 && b2.sp), stand = b2 && b2.dyn ? b2.dyn.stand || 0 : 0;
          ease2(st, "drop", Math.max(sp ? 1 : 0, (b2 && b2.grip) || 0), 9, dt);
          ease2(st, "stand", Math.max(stand, sp ? 1 : 0), 10, dt);
          const f = st.crank / 10, i0 = Math.floor(f) % nK, i1 = (i0 + 1) % nK, t = f - Math.floor(f);
          const dr = Math.max(0, Math.min(1, st.drop)), sd = Math.max(0, Math.min(1, st.stand));
          const W = [(1 - dr) * (1 - sd), dr * (1 - sd), dr * sd, (1 - dr) * sd]; // [ブラケット, 下ハン, 下ハンで立ちこぎ, ブラケットで立ちこぎ]
          for (let s = 0; s < 4; s++) {
            ws[s * 2] = W[s] * (1 - t);
            ws[s * 2 + 1] = W[s] * t;
            base[s * 2] = (s * nK + i0) * P;
            base[s * 2 + 1] = (s * nK + i1) * P;
          }
          let o = 0;
          for (let j = 0; j < nb; j++, o += 7) setNode(bones[j], o, false);
          for (let j = 0; j < 2; j++, o += 10) setNode(extra[j], o, true);
          let rx = 0, py = 0, pz = 0;
          for (let k = 0; k < 8; k++) {
            const w = ws[k];
            if (!w) continue;
            const bb = base[k] + o;
            rx += K[bb] * w;
            py += K[bb + 1] * w;
            pz += K[bb + 2] * w;
          }
          inner.rotation.x = rx;
          inner.position.y = py;
          inner.position.z = pz;
          const cr = (st.crank * Math.PI) / 180;
          for (const n of cranks) n.rotation.z = -cr;
          for (const n of pedals) {
            const th = cr + (n.userData.pedal < 0 ? Math.PI : 0);
            n.position.set(Math.sin(th) * m.crank, Math.cos(th) * m.crank, n.userData.pedal * 0.1);
          }
          for (const n of spins) n.rotation.z = -st.wheel;
        },
        // 形と材質は、ほかの選手・次のレースと共用しているので捨てない(見た目の種類は10ほどなので、ためておく)。
        // 骨の行列の絵は1人ずつの物なので、捨てる(前は「もう一度」のたびに6枚ずつ残った)
        dispose: () => obj.traverse((o) => o.isSkinnedMesh && o.skeleton && o.skeleton.dispose()),
      };
    }
    // カメラと自分の間に入った選手(自分のすぐ後ろを走る選手など)を、細かい網目(ディザ)で透かす。
    // レースのカメラは自分の約3〜5m後ろにあり、すぐ後ろの選手がカメラと自分の間に入ると、大きく映って自分の自転車がかくれていた。
    // 透かすのは、画面で自分に重なっている所だけ(自分のまわりの円の中)。自分より約0.9m手前から薄くし、カメラに近いほど薄く
    // (いちばん薄くて2割は見せる)。カメラから1.6mより近い所は、画面のどこでも薄くする(すぐ横を抜く選手が、画面をふさがない)。
    // 影はそのまま落とす。材質は選手用に複製してから変える(自分のモデルと共用の材質があるので、もとの材質は変えない。
    // 同じ材質の複製は使い回す)。透かすのは、レースの後ろからの視点で街をふつうに描くときだけ(nearFade。一人称・ハンドルの視点、
    // 見せ場、映り込み、スタートの画面の見本では、値が 0 のまま)
    const nfU = { uNearFade: { value: null }, uNfMe: { value: null } };
    const nfMats = new WeakMap();
    let nfV = null;
    const NF_GLSL = `uniform vec2 uNearFade;
      uniform vec4 uNfMe;
      varying float vNfZ;
      varying vec3 vNfC;
      float nfB2(vec2 a) { a = floor(a); return fract(dot(a, vec2(0.5, a.y * 0.75))); }`;
    // uNearFade: x = いちばん薄くなる奥行き、y = 薄くし始める奥行き(0 = 使わない)。uNfMe: 自分の画面の位置(xy)・円の半径(z)・画面の横長の比(w)
    const NF_MAIN = `void main() {
      if (uNearFade.y > 0.0) {
        vec2 q = vNfC.xy / vNfC.z - uNfMe.xy;
        q.x *= uNfMe.w;
        float cover = 1.0 - smoothstep(uNfMe.z * 0.75, uNfMe.z * 1.25, length(q));
        float v = mix(1.0, max(0.2, smoothstep(uNearFade.x, uNearFade.y, vNfZ)), cover) * smoothstep(0.8, 1.6, vNfZ);
        if (v <= nfB2(gl_FragCoord.xy * 0.5) * 0.25 + nfB2(gl_FragCoord.xy)) discard; // 4×4 の網目の順(0〜1)より、見せる割合が小さい点を描かない
      }`;
    function nfInit() {
      if (nfV) return;
      const THREE = T();
      (nfU.uNearFade.value = new THREE.Vector2(0, 0)), (nfU.uNfMe.value = new THREE.Vector4(0, 0, 0, 1)), (nfV = new THREE.Vector3());
    }
    function nfMat(m) {
      if (!m || m.isShaderMaterial) return m;
      let n = nfMats.get(m);
      if (n) return n;
      n = m.clone();
      const ob = m.onBeforeCompile, k0 = m.customProgramCacheKey();
      n.onBeforeCompile = (sh, r) => {
        ob.call(n, sh, r);
        nfInit();
        Object.assign(sh.uniforms, nfU);
        sh.vertexShader = "varying float vNfZ;\nvarying vec3 vNfC;\n" + sh.vertexShader.replace("#include <project_vertex>", "#include <project_vertex>\n vNfZ = -mvPosition.z;\n vNfC = gl_Position.xyw;");
        sh.fragmentShader = NF_GLSL + "\n" + sh.fragmentShader.replace("void main() {", NF_MAIN);
      };
      n.customProgramCacheKey = () => "nf2|" + k0;
      nfMats.set(m, n);
      return n;
    }
    function nfApply(obj) {
      obj.traverse((o) => {
        if (!o.isMesh || !o.material) return;
        o.material = Array.isArray(o.material) ? o.material.map(nfMat) : nfMat(o.material);
      });
    }
    // cam と自分の位置(足もと)を渡すと透かす。なし(null)で止める
    function nearFade(cam, at) {
      nfInit();
      const F = nfU.uNearFade.value;
      if (!cam || !at) return void F.set(0, 0);
      cam.updateMatrixWorld();
      const v = nfV.set(at.x, at.y + 0.85, at.z).applyMatrix4(cam.matrixWorldInverse), z = -v.z; // 自分の(体のまん中の)奥行き
      if (!(z > 1.2)) return void F.set(0, 0);
      v.applyMatrix4(cam.projectionMatrix);
      // 円の半径: 自分の背の高さ(約1.75m)が画面に映る高さの 0.62 倍(画面の縦を 2 とした大きさ)
      nfU.uNfMe.value.set(v.x, v.y, (1.75 / (z * Math.tan((cam.fov * Math.PI) / 360))) * 0.62, cam.aspect);
      const far = Math.max(1.6, z - 0.9);
      F.set(Math.max(1.0, Math.min(far - 0.6, z * 0.42)), far);
    }
    return { make, TYPES, masters, looks, mask: () => mask, nearFade };
  })();

  // レースのはじめの画面(js/race.js)の、選んだバイクの3Dの見本: ほかの選手と同じ作り(CpuBike)で1台作る。
  // 人体モデルは自分のモデル(View3D)から作るので、まだなければ、標準の体と自転車で先に読み込み始める(走り始めるときに、ガレージの設定で作り直す)
  let menuRig = false;
  function menuBike(d) {
    try {
      if (typeof View3D === "undefined" || !View3D.headless || typeof Fit === "undefined" || typeof Parts === "undefined") return Promise.resolve(null);
      if (!menuRig && !View3D.hasRig()) {
        menuRig = true;
        const body = { height: 1.72, weight: 65 }, b = { parts: {}, geo: {}, pos: {} };
        View3D.headless(Fit.compute({ geo: b.geo, pos: b.pos, aero: Parts.aeroOf(b.parts), wheelRadius: 0.339 }, body), b, body);
      }
    } catch (e) {
      console.error(e);
      return Promise.resolve(null);
    }
    return CpuBike.make(d).catch((e) => (console.error(e), null));
  }

  // ---------- 召喚中のモンスター: 自転車の後ろについて浮かぶ ----------
  const Mons = (() => {
    const live = new Map(); // "side:uid" → { obj, side, slot, born, gone, seen }
    const cache = new Map();
    let loader = null;
    // 大きさ: レベルが高いほど大きい(Lv4で約1.2m・Lv8で約1.9m・Lv10で約2.2m)。エースはさらに一回り大きく
    // 名前で一回り大きくするモンスター(ケイデンス・ナイトは大剣を構える魔法騎士、スプロケット・エンペラーは歯車の皇帝)
    // 高レベル(Lv8〜10)は1割ほど、伝説(Lv12)は2割ほど大きくする(伝説は約3m。どのモンスターよりも大きい)
    const BIG = { "ケイデンス・ナイト": 1.18, "スプロケット・エンペラー": 1.1, "スプロケット・パラディン": 1.05, "グランピーク・ギガス": 1.12, "ミッドナイト・ランタン・レイス": 1.08, "クロノ・トライアル・ゼファー": 1.08, "ボルテックス・スプリント・ライノ": 1.1, "ヘリオス・サミット・ドラゴン": 1.22, "ゼニス・ヴェロ・フェニックス": 1.22 };
    const size = (m) => (0.6 + 0.16 * Math.max(1, Math.min(12, m.lv || 4))) * (m.ace ? 1.15 : 1) * (BIG[m.name] || 1);
    // ガレージで登録した3Dモデル(なければ null)。高さ1・足もとが原点・前が +x
    function template(m, side) {
      const key = side + "|" + m.name;
      if (!cache.has(key))
        cache.set(
          key,
          (async () => {
            const THREE = T();
            if (typeof MonsterArt === "undefined" || !MonsterArt.glb || !window.GLTFLoader) return null;
            const g = await MonsterArt.glb(m, side);
            if (!g) return null;
            loader = loader || new window.GLTFLoader();
            const gltf = await new Promise((res, rej) => loader.parse(g.buf, "", res, rej));
            const inner = new THREE.Group();
            inner.add(gltf.scene);
            inner.rotation.set(g.tf.flip ? Math.PI : 0, (g.tf.rotY || 0) + Math.PI / 2, 0);
            const wrap = new THREE.Group();
            wrap.add(inner);
            let box = new THREE.Box3().setFromObject(wrap);
            const sz = box.getSize(new THREE.Vector3());
            inner.scale.setScalar(1 / Math.max(sz.y, sz.x * 0.7, sz.z * 0.7, 1e-3));
            box = new THREE.Box3().setFromObject(wrap);
            const c = box.getCenter(new THREE.Vector3());
            inner.position.set(-c.x, -box.min.y, -c.z);
            return wrap;
          })().catch(() => null)
        );
      return cache.get(key);
    }
    // 3Dモデルがないときは、絵(ガレージで焼いた絵)か絵文字を光の中に浮かべる
    function sprite(m, side) {
      const THREE = T();
      const cv = document.createElement("canvas");
      cv.width = cv.height = 256;
      const c = cv.getContext("2d");
      const col = side === "you" ? "120,200,255" : "255,90,120";
      const gr = c.createRadialGradient(128, 128, 10, 128, 128, 128);
      gr.addColorStop(0, `rgba(${col},0.55)`);
      gr.addColorStop(0.6, `rgba(${col},0.18)`);
      gr.addColorStop(1, `rgba(${col},0)`);
      c.fillStyle = gr;
      c.fillRect(0, 0, 256, 256);
      const tex = new THREE.CanvasTexture(cv);
      tex.encoding = THREE.sRGBEncoding;
      const url = typeof MonsterArt !== "undefined" && MonsterArt.src(m, side);
      if (url) {
        const im = new Image();
        im.onload = () => {
          const k = Math.min(220 / im.width, 220 / im.height);
          c.drawImage(im, 128 - (im.width * k) / 2, 128 - (im.height * k) / 2, im.width * k, im.height * k);
          tex.needsUpdate = true;
        };
        im.src = url;
      } else {
        c.font = "150px sans-serif";
        c.textAlign = "center";
        c.textBaseline = "middle";
        c.fillText(m.icon || "❔", 128, 140);
      }
      const sp = new THREE.Sprite(new THREE.SpriteMaterial({ map: tex, transparent: true, depthWrite: false }));
      sp.center.set(0.5, 0.08);
      return sp;
    }
    // 姿の組み立て(形・色・模様・羽ばたき)は js/monbuild.js に分けた(ガレージでも3Dで見せるため。2026-12-07)
    const { proc, tex, glowTex, geoOf, G, TEXC, STATIC } = MonBuild;
    function atkTag(m, side) {
      const THREE = T();
      const cv = document.createElement("canvas");
      cv.width = 256;
      cv.height = 64;
      const c = cv.getContext("2d");
      c.fillStyle = side === "you" ? "rgba(10,40,110,0.82)" : "rgba(110,10,36,0.82)";
      c.fillRect(20, 10, 216, 44);
      c.fillStyle = "#ffd23d";
      c.fillRect(20, 10, 216, 3);
      c.font = "700 30px sans-serif";
      c.textAlign = "center";
      c.textBaseline = "middle";
      c.fillStyle = "#fff";
      c.fillText(`ATK ${m.atk}${m.lv ? "  ★" + m.lv : ""}`, 128, 34);
      const t = new THREE.CanvasTexture(cv);
      t.encoding = THREE.sRGBEncoding;
      const sp = new THREE.Sprite(new THREE.SpriteMaterial({ map: t, transparent: true, depthWrite: false }));
      sp.scale.set(0.9, 0.225, 1);
      return sp;
    }
    // ---- まわりの演出(魔法陣・光の柱・地面の光・舞う粒・衝撃の輪) ----
    // 模様を1周に巻いた平たい輪(水平)
    const ringG = (r0) =>
      G("fxring:" + r0, () => {
        const n = 72, pos = [], uv = [], idx = [];
        for (let i = 0; i <= n; i++) {
          const a = (i / n) * 6.2832;
          pos.push(Math.cos(a) * r0, 0, Math.sin(a) * r0, Math.cos(a), 0, Math.sin(a));
          uv.push(i / n, 0, i / n, 1);
          if (i < n) idx.push(i * 2, i * 2 + 1, i * 2 + 2, i * 2 + 2, i * 2 + 1, i * 2 + 3);
        }
        return geoOf(pos, null, uv, idx);
      });
    // 光の柱(下が明るく、上へ消える。たてのすじ入り)と、衝撃の輪の画像
    function fxTex(kind) {
      if (TEXC.has("fx:" + kind)) return TEXC.get("fx:" + kind);
      const cv = document.createElement("canvas");
      cv.width = cv.height = 128;
      const c = cv.getContext("2d");
      if (kind === "beam") {
        const g = c.createLinearGradient(0, 128, 0, 0);
        g.addColorStop(0, "rgba(255,255,255,0)");
        g.addColorStop(0.05, "rgba(255,255,255,0.9)");
        g.addColorStop(0.3, "rgba(255,255,255,0.4)");
        g.addColorStop(1, "rgba(255,255,255,0)");
        c.fillStyle = g;
        c.fillRect(0, 0, 128, 128);
        c.globalCompositeOperation = "destination-out";
        for (let x = 0; x < 128; x += 4) ((c.fillStyle = `rgba(0,0,0,${0.7 * hash(x * 7 + 3)})`), c.fillRect(x, 0, 4, 128));
      } else {
        const g = c.createRadialGradient(64, 64, 30, 64, 64, 64);
        g.addColorStop(0, "rgba(255,255,255,0)");
        g.addColorStop(0.72, "rgba(255,255,255,0.12)");
        g.addColorStop(0.9, "rgba(255,255,255,1)");
        g.addColorStop(1, "rgba(255,255,255,0)");
        c.fillStyle = g;
        c.fillRect(0, 0, 128, 128);
      }
      const t = new (T().CanvasTexture)(cv);
      TEXC.set("fx:" + kind, t);
      return t;
    }
    // 舞う粒: 1体につき点の集まり1つ(1回で描く)。光を足し合わせる、やわらかい丸と十字のきらめき
    let PMAT = null;
    const partMat = () => {
      if (PMAT) return PMAT;
      const THREE = T();
      PMAT = new THREE.ShaderMaterial({
        uniforms: { uScale: { value: 600 }, uA: { value: 1 } },
        vertexShader: `attribute vec4 aCol;
attribute float aSz;
uniform float uScale, uA;
varying vec4 vCol;
varying float vK;
void main() {
  vec4 mv = modelViewMatrix * vec4(position, 1.0);
  gl_Position = projectionMatrix * mv;
  vK = aSz < 0.0 ? 1.0 : 0.0;
  gl_PointSize = min(uScale * 0.07, abs(aSz) * uScale / max(0.1, -mv.z)); // 近くに寄っても大きくなりすぎない
  vCol = vec4(aCol.rgb, aCol.a * uA);
}`,
        fragmentShader: `varying vec4 vCol;
varying float vK;
void main() {
  vec2 p = gl_PointCoord * 2.0 - 1.0;
  float d = dot(p, p);
  float a = exp(-d * 5.0) * (1.0 - smoothstep(0.7, 1.0, d));
  a += vK * (exp(-abs(p.x) * 26.0 - abs(p.y) * 3.2) + exp(-abs(p.y) * 26.0 - abs(p.x) * 3.2)) * (1.0 - smoothstep(0.6, 1.0, d));
  gl_FragColor = vec4(vCol.rgb, vCol.a * a);
  #include <encodings_fragment>
}`,
        transparent: true,
        blending: THREE.AdditiveBlending,
        depthWrite: false,
        toneMapped: false,
      });
      return PMAT;
    };
    // 属性ごとの粒: c0→c1 色 / v 速さ(上・ばらつき・後ろへ流れる) / g 重力 / life 寿命 / sz 大きさ / tw きらめく十字の割合 / sw 渦
    const ELEM = {
      炎: { c0: [1, 0.62, 0.18], c1: [1, 0.16, 0.03], up: 1.1, jit: 0.35, back: 0.4, g: 0.5, life: 1.1, sz: 0.085, tw: 0.15, sw: 0 }, // 火の粉が立ちのぼる
      水: { c0: [0.55, 0.88, 1], c1: [0.2, 0.5, 1], up: 0.25, jit: 0.5, back: 0.5, g: -1.6, life: 1.1, sz: 0.075, tw: 0.2, sw: 0 }, // しずくが落ちる
      風: { c0: [0.75, 1, 0.9], c1: [0.3, 0.95, 0.7], up: 0.1, jit: 0.3, back: 2.6, g: 0.1, life: 0.9, sz: 0.06, tw: 0.35, sw: 2.2 }, // 風に流れる葉の光
      地: { c0: [1, 0.86, 0.5], c1: [0.8, 0.5, 0.2], up: 0.5, jit: 0.45, back: 0.3, g: -2.2, life: 1.0, sz: 0.07, tw: 0.25, sw: 0 }, // 砂金がこぼれる
      光: { c0: [1, 0.98, 0.8], c1: [1, 0.85, 0.45], up: 0.3, jit: 0.22, back: 0.2, g: 0.15, life: 1.6, sz: 0.11, tw: 0.75, sw: 0.6 }, // 光の粒がただよう
      闇: { c0: [0.8, 0.45, 1], c1: [0.35, 0.1, 0.7], up: -0.25, jit: 0.3, back: 0.3, g: -0.2, life: 1.5, sz: 0.1, tw: 0.2, sw: -1.6 }, // 闇のもやが沈む
      雷: { c0: [0.9, 0.95, 1], c1: [0.55, 0.7, 1], up: 0.2, jit: 2.2, back: 0.2, g: 0, life: 0.28, sz: 0.13, tw: 0.9, sw: 0 }, // 火花が散る
    };
    function mkParts(n) {
      const THREE = T(), g = new THREE.BufferGeometry();
      const P = { n, cur: 0, acc: 0, pos: new Float32Array(n * 3), col: new Float32Array(n * 4), sz: new Float32Array(n), vel: new Float32Array(n * 3), age: new Float32Array(n).fill(9), life: new Float32Array(n).fill(1), c0: new Float32Array(n * 3), c1: new Float32Array(n * 3), s0: new Float32Array(n), grav: new Float32Array(n), sw: new Float32Array(n) };
      g.setAttribute("position", new THREE.BufferAttribute(P.pos, 3));
      g.setAttribute("aCol", new THREE.BufferAttribute(P.col, 4));
      g.setAttribute("aSz", new THREE.BufferAttribute(P.sz, 1));
      P.pts = new THREE.Points(g, partMat());
      P.pts.frustumCulled = false;
      P.pts.renderOrder = 5;
      return P;
    }
    let pseed = 1;
    const prnd = () => hash((pseed = (pseed + 1) | 0));
    // 粒を1つ出す。x,y,z=場所 vx,vy,vz=速さ E=属性の設定 k=大きさの倍率
    function emit(P, x, y, z, vx, vy, vz, E, k = 1, lifeK = 1) {
      const i = P.cur;
      P.cur = (i + 1) % P.n;
      P.pos.set([x, y, z], i * 3);
      P.vel.set([vx, vy, vz], i * 3);
      P.c0.set(E.c0, i * 3);
      P.c1.set(E.c1, i * 3);
      P.age[i] = 0;
      P.life[i] = E.life * (0.6 + 0.8 * prnd()) * lifeK;
      P.s0[i] = E.sz * k * (0.6 + 0.8 * prnd()) * (prnd() < E.tw ? -1.9 : 1);
      P.grav[i] = E.g;
      P.sw[i] = E.sw;
    }
    function stepParts(P, dt, cx, cz) {
      const { pos, vel, age, life, col, sz } = P;
      for (let i = 0; i < P.n; i++) {
        if (age[i] >= life[i]) {
          if (sz[i] !== 0) ((sz[i] = 0), (col[i * 4 + 3] = 0));
          continue;
        }
        age[i] += dt;
        const j = i * 3, u = Math.min(1, age[i] / life[i]);
        vel[j + 1] += P.grav[i] * dt;
        if (P.sw[i]) {
          // 中心のまわりを回る(渦)
          const rx = pos[j] - cx, rz = pos[j + 2] - cz;
          vel[j] += -rz * P.sw[i] * dt;
          vel[j + 2] += rx * P.sw[i] * dt;
        }
        const dmp = 1 - Math.min(1, dt * 1.2);
        vel[j] *= dmp;
        vel[j + 2] *= dmp;
        pos[j] += vel[j] * dt;
        pos[j + 1] += vel[j + 1] * dt;
        pos[j + 2] += vel[j + 2] * dt;
        const a = Math.sin(Math.PI * Math.pow(u, 0.6)), k = i * 4;
        col[k] = P.c0[j] + (P.c1[j] - P.c0[j]) * u;
        col[k + 1] = P.c0[j + 1] + (P.c1[j + 1] - P.c0[j + 1]) * u;
        col[k + 2] = P.c0[j + 2] + (P.c1[j + 2] - P.c0[j + 2]) * u;
        col[k + 3] = a * (P.s0[i] < 0 ? 0.6 + 0.4 * Math.sin(age[i] * 23 + i) : 0.85);
        sz[i] = P.s0[i] * (0.5 + 0.5 * a);
      }
      const at = P.pts.geometry.attributes;
      at.position.needsUpdate = at.aCol.needsUpdate = at.aSz.needsUpdate = true;
    }
    // まとめて散らす(召喚・命中・破壊)
    function burst(P, x, y, z, n, E, spd, up, k = 1.4) {
      for (let i = 0; i < n; i++) {
        const a = prnd() * 6.2832, e = (prnd() - 0.5) * 2.4, c = Math.cos(e), v = spd * (0.35 + 0.65 * prnd());
        emit(P, x, y, z, Math.cos(a) * c * v, Math.sin(e) * v + up, Math.sin(a) * c * v, E, k, 0.8);
      }
    }
    // 衝撃の輪と光(命中したところ)。使い回す
    const shocks = [];
    function shock(x, y, z, col, size) {
      const THREE = T();
      let sh = shocks.find((q) => q.t >= 1);
      if (!sh) {
        if (shocks.length >= 6) return;
        const ring = new THREE.Sprite(new THREE.SpriteMaterial({ map: fxTex("ring"), blending: THREE.AdditiveBlending, depthWrite: false, transparent: true }));
        const flash = new THREE.Sprite(new THREE.SpriteMaterial({ map: glowTex(), blending: THREE.AdditiveBlending, depthWrite: false, transparent: true }));
        ring.renderOrder = flash.renderOrder = 6;
        shocks.push((sh = { ring, flash, t: 1, size: 1 }));
      }
      sh.t = 0;
      sh.size = size;
      for (const o of [sh.ring, sh.flash]) (o.position.set(x, y, z), o.material.color.copy(col), scene.add(o));
    }
    function stepShocks(dt) {
      for (const sh of shocks) {
        if (sh.t >= 1) continue;
        sh.t += dt / 0.45;
        if (sh.t >= 1) {
          scene.remove(sh.ring, sh.flash);
          continue;
        }
        const e = 1 - Math.pow(1 - sh.t, 3);
        sh.ring.scale.setScalar(sh.size * (0.3 + 2.2 * e));
        sh.ring.material.opacity = 1 - sh.t;
        sh.flash.scale.setScalar(sh.size * (2.6 - 1.4 * sh.t));
        sh.flash.material.opacity = Math.pow(1 - sh.t, 2) * 0.9;
      }
    }
    function spawn(m, side) {
      const THREE = T();
      const L0 = {};
      const obj = new THREE.Group();
      const body = new THREE.Group();
      obj.add(body);
      const s = size(m);
      const sideC = new THREE.Color(side === "you" ? 0x6cc8ff : 0xff5a78);
      const ADD = { transparent: true, blending: THREE.AdditiveBlending, depthWrite: false, side: THREE.DoubleSide };
      // 足もとの魔法陣(側の色。自分=青・相手=赤): 文字の帯の輪と、細い輪を2本
      const ring = new THREE.Group();
      const NB = { transparent: true, depthWrite: false, side: THREE.DoubleSide };
      const rm = new THREE.MeshBasicMaterial(Object.assign({ color: sideC, alphaMap: tex("rune", 4, 1), opacity: 0.95 }, NB));
      const rm2 = new THREE.MeshBasicMaterial(Object.assign({ color: sideC, opacity: 0.8 }, NB));
      ring.add(new THREE.Mesh(ringG(0.74), rm), new THREE.Mesh(ringG(0.96), rm2));
      const inner = new THREE.Mesh(ringG(0.93), rm2);
      inner.scale.setScalar(0.68);
      ring.add(inner);
      ring.scale.setScalar(s * 0.5);
      obj.add(ring);
      const tag = atkTag(m, side);
      tag.position.y = s + 0.22;
      obj.add(tag);
      // 3Dモデルを登録していないカードは、部品から組み立てた姿で出す(絵文字は使わない)
      let fb;
      try {
        fb = proc(m, side);
        fb.scale.setScalar(s);
      } catch (e) {
        console.error(e);
        fb = sprite(m, side);
        fb.scale.set(s * 1.2, s * 1.2, 1);
      }
      body.add(fb);
      const ud = fb.userData || {}, tier = ud.tier || 0, glow = ud.glow ? ud.glow.clone() : sideC.clone();
      // 地面に落ちる光(体の色)。高く飛ぶほど淡い。格が高いと、地面にも魔法陣が出る
      const gnd = new THREE.Group();
      const gm = new THREE.MeshBasicMaterial(Object.assign({ color: glow, map: glowTex(), opacity: 0.5 }, ADD));
      const gp = new THREE.Mesh(new THREE.PlaneGeometry(1, 1), gm);
      gp.rotation.x = -Math.PI / 2;
      gp.scale.setScalar(s * 1.9);
      gnd.add(gp);
      let gring = null;
      if (tier >= 3) {
        gring = new THREE.Mesh(ringG(0.8), new THREE.MeshBasicMaterial(Object.assign({ color: glow, map: tex("rune", 6, 1), opacity: 0.8 }, ADD)));
        gring.scale.setScalar(s * (tier >= 4 ? 1.15 : 0.8));
        gnd.add(gring);
      }
      obj.add(gnd);
      // 光の柱: 召喚の時にだけ立つ
      const bm = new THREE.MeshBasicMaterial(Object.assign({ color: glow.clone().lerp(new THREE.Color(1, 1, 1), 0.35), map: fxTex("beam"), opacity: 0 }, ADD));
      const beam = new THREE.Mesh(G("fxbeam", () => {
        const g = new THREE.CylinderGeometry(1, 1, 1, 28, 1, true);
        g.translate(0, 0.5, 0);
        return g;
      }), bm);
      beam.renderOrder = 4;
      // 芯(細くて明るい)を重ねて、ガラスの筒ではなく光の柱に見せる
      const core = new THREE.Mesh(beam.geometry, bm);
      core.scale.set(0.45, 1, 0.45);
      core.rotation.y = 1;
      beam.add(core);
      obj.add(beam);
      // 伝説: 背中に大きな光
      let aura = null;
      if (tier >= 4) {
        aura = new THREE.Sprite(new THREE.SpriteMaterial({ map: glowTex(), color: glow, blending: THREE.AdditiveBlending, depthWrite: false, transparent: true, opacity: 0.4 }));
        aura.position.y = s * 0.55;
        aura.scale.set(s * 4.2, s * 4.2, 1);
        obj.add(aura);
      }
      const parts = mkParts(tier >= 4 ? 260 : 70 + tier * 30);
      scene.add(parts.pts);
      template(m, side).then((tpl) => {
        if (!tpl) return;
        const c = tpl.clone(true);
        c.scale.setScalar(s);
        body.remove(fb);
        body.add(c);
        L0.fb = null;
      });
      obj.scale.setScalar(0.01);
      scene.add(obj);
      L0.obj = obj;
      Object.assign(L0, { body, ring, tag, gnd, gp, gring, beam, aura, parts, tier, glow, E: ELEM[ud.elem] || ELEM.光, s, side, born: sim ? sim.t : 0, gone: null, m, fb });
      return L0;
    }
    // 攻撃の合図(1ターンの出来事から)。順番に少しずつずらして見せる
    const acts = [];
    let actT = 0;
    function act(ev) {
      if (!sim || !ev || !ev.steps) return;
      for (const st of ev.steps) {
        if (st.t !== "attack" || !st.mon) continue;
        const sd = st.side || ev.side;
        actT = Math.max(actT + 0.8, sim.t + 0.25);
        acts.push({ key: sd + ":" + st.mon.uid, tkey: st.target ? (sd === "you" ? "opp" : "you") + ":" + st.target.uid : null, foe: sd === "you" ? "opp" : "you", t0: actT });
        // 攻撃が終わるまでは、やられたモンスターも場に残す(当たってから消える)
        for (const k of [sd + ":" + st.mon.uid, st.target && (sd === "you" ? "opp" : "you") + ":" + st.target.uid]) {
          const L = k && live.get(k);
          if (L) L.hold = Math.max(L.hold || 0, actT + 0.75);
        }
      }
      while (acts.length > 12) acts.shift();
    }
    const ease3 = (u) => 1 - Math.pow(1 - Math.max(0, Math.min(1, u)), 3);
    function update(dt) {
      if (!sim || !sim.ride.duel) return;
      const THREE = T();
      const b = Battle.state(sim.ride);
      for (const L of live.values()) L.seen = false;
      for (const side of ["you", "opp"])
        (b[side].field || []).forEach((m, i) => {
          if (!m) return;
          const key = side + ":" + m.uid;
          let L = live.get(key);
          if (!L) live.set(key, (L = spawn(m, side)));
          L.slot = i;
          L.seen = true;
          L.gone = null;
        });
      const t = sim.t;
      // 攻撃の合図を、時刻が来たら始める
      for (let i = acts.length - 1; i >= 0; i--) {
        const a = acts[i];
        if (t < a.t0) continue;
        acts.splice(i, 1);
        const A = live.get(a.key);
        if (A && t - a.t0 < 2) A.atk = { t0: t, tg: a.tkey ? live.get(a.tkey) || null : null, foe: a.foe, hit: false };
      }
      // 暗さ(0=昼 1=夜): 夜はふちの光を強め、体もうっすら自分で光る(闇にとけない)
      // (明かりの強さそのものではなく、時間帯の元の値から決める。仕上げの明かりの配分を変えても、昼が夜あつかいにならない)
      const night = Math.max(0, Math.min(1, (1.0 - ((WD ? World.look() : TIMES[timeMode]) || TIMES.day).hemi[2]) / 0.5));
      if (PMAT) PMAT.uniforms.uA.value = 0.55 + 0.45 * night; // 昼は粒をひかえめに(明るい背景で白く飛ばない)
      if (PMAT && camera && renderer) PMAT.uniforms.uScale.value = renderer.domElement.height / (2 * Math.tan(((camera.fov || 60) * Math.PI) / 360));
      const first = { you: null, opp: null };
      for (const L of live.values()) if (L.gone == null && L.p && (!first[L.side] || L.slot < first[L.side].slot)) first[L.side] = L;
      for (const [key, L] of live) {
        if (!L.seen && L.gone == null && t >= (L.hold || 0)) {
          L.gone = t;
          // 破壊: 光の粒になって散る
          if (L.p) (burst(L.parts, L.obj.position.x, L.obj.position.y + L.s * 0.5, L.obj.position.z, Math.min(L.parts.n, 70), L.E, 3.2, 0.8, 1.7), shock(L.obj.position.x, L.obj.position.y + L.s * 0.5, L.obj.position.z, L.glow, L.s * 1.2));
        }
        const bike = L.side === "you" ? me.g : rival.g;
        const yaw = bike.rotation.y, dx = Math.cos(-yaw), dz = Math.sin(-yaw);
        // 自転車の斜め後ろの上を飛ぶ(カメラから自転車が隠れないように、左右と上に分ける)
        const back = L.slot === 2 ? 2.6 : 1.8, lat = L.slot === 0 ? 1.7 : L.slot === 1 ? -1.7 : 0;
        // 飛ぶ道すじ: 上下に大きく波うち、左右は8の字、前後にも出入りする。ときどき深く急降下して舞い上がる
        const ph = t * 0.9 + L.slot * 2.1, dive = Math.max(0, Math.sin(ph * 0.37)) ** 6;
        const oy = Math.sin(ph) * 0.6 + Math.sin(ph * 2.3 + 1) * 0.2 - dive * 0.8;
        const oz = Math.sin(ph * 0.5 + 0.5) * 0.6 + Math.sin(ph * 1.3) * 0.15;
        const ox = Math.cos(ph * 0.5 + 0.5) * 0.45 + dive * 0.5;
        // 道の幅の中だけを飛ぶ(翼が建物にめり込まないように)。自転車は道の左端から約0.9m。左が正
        const rr = Roads.ride(L.side === "you" ? sim.along : sim.rAlong), RW = rr ? rr.W : 6;
        const bikeL = 0.9 + (L.side === "you" ? sim.dodge || 0 : 1.1), span0 = size(L.m) * 0.85;
        // 大きなモンスター(伝説は約3m・翼の半分で約2.6m)は、住宅街の細い道(幅3mほど)では翼が両側の家にめり込む。
        // 道の幅に翼が収まるまで一回り小さくして飛ぶ(6割まで。広い道に出ると元の大きさに戻る)
        const fitT = Math.max(0.6, Math.min(1, (RW / 2 - 0.15) / span0));
        L.fit = L.fit == null ? fitT : L.fit + (fitT - L.fit) * Math.min(1, dt * 1.5);
        const span = span0 * L.fit;
        let lo = -(RW - bikeL) + span, hi = bikeL - span, narrow = 0;
        if (lo > hi) (lo = hi = (lo + hi) / 2), (narrow = 1); // 翼より狭い道: 道のまん中を、縦に並んで高めに飛ぶ
        L.nar = (L.nar || 0) + (narrow - (L.nar || 0)) * Math.min(1, dt * 2);
        const latT = Math.max(lo, Math.min(hi, lat + oz));
        const backT = back - ox + L.nar * L.slot * 1.6;
        // 細い道で左右に逃げられず、乗り手の真うしろ(カメラと乗り手の間)に来るときは、急降下をやめて高めに飛ぶ(乗り手を隠さない)。
        // 翼より狭い道(縦に並ぶ時)も、急降下だけはやめる
        const bh = Math.max(0, 1 - Math.abs(latT) / 1.4) * (1 - L.nar);
        L.bh = (L.bh || 0) + (bh - (L.bh || 0)) * Math.min(1, dt * 2);
        const tx = bike.position.x - dx * backT + dz * latT, tz = bike.position.z - dz * backT - dx * latT, ty = bike.position.y + (L.slot === 2 ? 3.6 : 2.6) + oy + L.nar * (1.2 + L.slot * 0.9 + dive * 0.8) + L.bh * (1.3 + dive * 0.8);
        const k = 1 - Math.exp(-dt * 5);
        const o = L.obj;
        if (L.gone == null) o.visible = true;
        // L.p = いつもの居場所(なめらかに追う)。攻撃・被弾のときは、そこからの動きを足す
        if (!L.p) L.p = new THREE.Vector3(tx, ty, tz);
        L.p.x += (tx - L.p.x) * k;
        L.p.y += (ty - L.p.y) * k;
        L.p.z += (tz - L.p.z) * k;
        o.position.copy(L.p);
        o.rotation.y = yaw;
        // 動く向きに体を合わせる: 上昇で頭を上げ、下降で下げる。横へ動くとき・道を曲がるときは内側へ傾く
        let dyaw = yaw - (L.yaw == null ? yaw : L.yaw);
        dyaw -= Math.round(dyaw / (2 * Math.PI)) * 2 * Math.PI;
        L.yaw = yaw;
        const q = L.pv || (L.pv = { oy, oz, vy: 0, vz: 0, yr: 0 }), e = Math.min(1, dt * 4), idt = dt > 1e-4 ? 1 / dt : 0;
        const cl = (v, a) => Math.max(-a, Math.min(a, v));
        q.vy += ((oy - q.oy) * idt - q.vy) * e;
        q.vz += ((oz - q.oz) * idt - q.vz) * e;
        q.yr += (cl(dyaw * idt, 2) - q.yr) * e;
        q.oy = oy;
        q.oz = oz;
        L.body.rotation.y = cl(q.vz * 0.25, 0.4);
        L.body.rotation.z = cl(q.vy * 0.42, 0.6);
        L.body.rotation.x = cl(-q.vz * 0.6 - q.yr * 0.5, 0.7);
        L.ring.rotation.y -= dt * 1.5;
        const sz = L.s * L.fit, cy = o.position.y + sz * 0.5;
        // ---- 攻撃: ためる(後ろへ引いて身を起こす)→ 突っこむ → 当たる → 戻る ----
        let pose = 0, flash = 0;
        if (L.atk) {
          const A = L.atk, u = t - A.t0, fb = A.foe === "you" ? me.g : rival.g;
          const T0 = A.tg && A.tg.p ? A.tg.p : null;
          const gx = (T0 ? T0.x : fb.position.x) - L.p.x, gy = (T0 ? T0.y : fb.position.y + 1.1) - L.p.y, gz = (T0 ? T0.z : fb.position.z) - L.p.z, D = Math.hypot(gx, gy, gz) || 1;
          const reach = Math.max(0.6, Math.min(7, D - sz * 0.7 - (A.tg ? A.tg.s * 0.4 : 0.6)));
          let f;
          if (u < 0.38) ((f = -0.16 * ease3(u / 0.38)), (pose = ease3(u / 0.3)));
          else if (u < 0.54) {
            const w = (u - 0.38) / 0.16;
            f = -0.16 + (1 + 0.16) * w * w;
            pose = 1;
          } else ((f = 1 - ease3((u - 0.54) / 0.7)), (pose = Math.max(0, 1 - (u - 0.54) / 0.4)));
          const mv = f * reach;
          o.position.x += (gx / D) * mv;
          o.position.y += (gy / D) * mv + Math.sin(Math.min(1, u / 0.38) * Math.PI * 0.5) * 0.25 * (u < 0.54 ? 1 : Math.max(0, 1 - (u - 0.54) * 3));
          o.position.z += (gz / D) * mv;
          // 相手のほうへ体を向け、ためる間は身を起こし、突っこむ時は頭から
          L.body.rotation.y += cl(Math.atan2(gx * dz - gz * dx, gx * dx + gz * dz), 1.2) * pose * 0.8;
          L.body.rotation.z += (u < 0.38 ? 0.45 * pose : -0.35 * pose) + cl(Math.asin(gy / D), 0.6) * pose * 0.6;
          if (u >= 0.54 && !A.hit) {
            A.hit = true;
            const hx = T0 ? T0.x : fb.position.x, hy = T0 ? T0.y + A.tg.s * 0.5 : fb.position.y + 1.2, hz = T0 ? T0.z : fb.position.z;
            shock(hx, hy, hz, L.glow, 0.9 + L.s * 0.6);
            burst(L.parts, hx, hy, hz, Math.min(L.parts.n >> 1, 36 + L.tier * 8), L.E, 4.5, 0.6, 1.8);
            if (A.tg) A.tg.hurt = { t0: t, x: gx / D, y: gy / D, z: gz / D };
          }
          if (u > 1.3) L.atk = null;
        }
        // ---- 被弾: 打たれた向きへはじかれて、ふるえながら戻る。体が白く光る ----
        if (L.hurt) {
          const u = t - L.hurt.t0, kb = Math.exp(-u * 5) * Math.cos(u * 17) * 0.75;
          o.position.x += L.hurt.x * kb;
          o.position.y += L.hurt.y * kb * 0.5;
          o.position.z += L.hurt.z * kb;
          L.body.rotation.x += Math.exp(-u * 4) * Math.sin(u * 26) * 0.35;
          L.body.rotation.z += Math.exp(-u * 4) * 0.4 * Math.cos(u * 9);
          flash = Math.exp(-u * 7);
          if (u > 1) L.hurt = null;
        }
        const fbU = L.fb && L.fb.userData;
        if (fbU && fbU.tick) {
          // 上昇中は強く速く羽ばたき、下降中は翼をたたんで滑空する。首と尾は遅れてついてくる。
          // 頭は、相手のいちばん手前のモンスター(いなければ相手の乗り手)のほうを向く
          const F = first[L.side === "you" ? "opp" : "you"], fb2 = L.side === "you" ? rival.g : me.g;
          const lx0 = (F ? F.p.x : fb2.position.x) - o.position.x, ly0 = (F ? F.p.y + F.s * 0.5 : fb2.position.y + 1.2) - cy, lz0 = (F ? F.p.z : fb2.position.z) - o.position.z;
          const fx0 = lx0 * dx + lz0 * dz, sd0 = lx0 * dz - lz0 * dx, ang = Math.atan2(sd0, fx0);
          const near = Math.hypot(lx0, lz0) < 40 && Math.abs(ang) < 2.3;
          fbU.drive = { climb: cl(q.vy * 0.9, 1), turn: cl(q.vz * 0.6 + q.yr * 0.6, 1), lookY: near ? cl(ang, 1.1) : null, lookP: near ? cl(Math.atan2(ly0, Math.hypot(lx0, lz0)), 0.6) : 0, atk: pose };
          fbU.tick(performance.now() / 1000 + L.slot * 1.3);
          // 羽ばたきに合わせて体が上下する
          L.body.position.y = (fbU.lift || 0) * size(L.m);
        } else L.body.position.y = 0;
        // ---- 現れる・消える ----
        // 現れる: 足もとから上へ、光のふちを先頭に形ができていく。光の柱が立ち、魔法陣が広がる。
        // 消える: 体が欠けて光の粒になって散る
        const U = fbU && fbU.U, age = t - L.born;
        const life = L.gone == null ? Math.min(1, age / 0.6) : Math.max(0, 1 - (t - L.gone) / (U ? 0.85 : 0.5));
        let sc;
        if (L.gone == null) sc = Math.max(0.01, life < 1 ? 1 - Math.pow(1 - life, 3) + Math.sin(life * Math.PI) * 0.18 : 1);
        else sc = U ? 1 + (1 - life) * 0.12 : Math.max(0.01, life);
        o.scale.setScalar(sc * L.fit);
        if (U) {
          U.uMonY.value = o.position.y + L.body.position.y - sz * 0.12;
          U.uMonH.value = sz * 1.3;
          if (L.gone == null) ((U.uMix.value = 0), (U.uVis.value = age < 1.0 ? 0.05 + age * 1.2 : 1.2), (U.uFade.value = Math.min(1, age / 0.9)));
          else ((U.uMix.value = 1), (U.uVis.value = life * 1.05 - 0.03), (U.uFade.value = life * life));
          U.uRimK.value = 0.3 + 0.3 * night + pose * 0.5;
          U.uFill.value = 0.06 * night;
          if (L.nightK !== night) fbU.night((L.nightK = night));
          U.uFlash.value = flash * 0.85;
        }
        const out = L.gone == null ? 1 : life;
        L.tag.material.opacity = out;
        L.ring.children[0].material.opacity = 0.95 * out;
        L.ring.children[1].material.opacity = 0.8 * out;
        // 召喚のとき、魔法陣は大きく広がってから落ち着く
        L.ring.scale.setScalar(L.s * (0.5 + (L.gone == null ? Math.pow(Math.max(0, 1 - age / 0.9), 2) * 0.9 : 0)));
        // 地面の光(乗り手の走る路面の高さ)
        const gy0 = bike.position.y + 0.05, hgt = Math.max(0, o.position.y - gy0);
        L.gnd.position.y = -hgt / Math.max(0.05, o.scale.y);
        L.gp.material.opacity = out * (0.1 + 0.03 * L.tier + 0.14 * night) * Math.max(0.25, 1 - hgt / 9);
        if (L.gring) ((L.gring.rotation.y += dt * 0.5), (L.gring.material.opacity = out * (0.35 + 0.3 * night)));
        // 光の柱
        // (細くして、すぐ消す。太いと、すぐ前を走る乗り手にかぶさる)
        const bo = L.gone == null ? Math.pow(Math.max(0, 1 - age / 1.0), 1.5) : 0;
        L.beam.visible = bo > 0.004;
        if (L.beam.visible) {
          const bw = L.s * (0.1 + 0.12 * Math.min(1, age / 0.2));
          L.beam.position.y = L.gnd.position.y;
          L.beam.scale.set(bw, (hgt + L.s * 6) / Math.max(0.05, o.scale.y), bw);
          L.beam.material.opacity = Math.min(1, bo) * 0.7;
          L.beam.rotation.y += dt * 0.8;
        }
        if (L.aura) L.aura.material.opacity = out * (0.3 + 0.08 * Math.sin(t * 1.7)) * (0.7 + 0.5 * night);
        // ---- 舞う粒 ----
        const P = L.parts, E = L.E;
        if (L.gone == null) {
          if (age < 0.9 && !L.sb && age > 0.05) ((L.sb = true), burst(P, o.position.x, cy, o.position.z, Math.min(P.n >> 1, 40), E, 2.4, 1.6, 1.5));
          P.acc += dt * (16 + 10 * L.tier + (L.tier >= 4 ? 24 : 0) + pose * 70);
          const bxk = (bike === me.g ? sim.v || 0 : sim.rV || 0) * 0.7 - E.back;
          while (P.acc >= 1) {
            P.acc -= 1;
            const a = prnd() * 6.2832, r = sz * (0.25 + 0.5 * prnd());
            const px = Math.cos(a) * r, pz = Math.sin(a) * r * 0.9;
            emit(P, o.position.x + px * dx + pz * dz, cy + (prnd() - 0.5) * sz * 0.9, o.position.z + px * dz - pz * dx, dx * bxk + (prnd() - 0.5) * E.jit, E.up * (0.5 + prnd()) + (prnd() - 0.5) * E.jit, dz * bxk + (prnd() - 0.5) * E.jit, E, 0.8 + 0.06 * L.tier);
          }
        }
        stepParts(P, dt, o.position.x, o.position.z);
        if (L.gone != null && t - L.gone > (U ? 1.5 : 0.5)) {
          scene.remove(o, P.pts);
          P.pts.geometry.dispose();
          // このモンスターだけの物を片づける(使い回す形と模様は残す)
          if (L.tag.material.map) L.tag.material.map.dispose();
          const sks = new Set();
          o.traverse((c) => {
            if (c.geometry && !STATIC.has(c.geometry)) c.geometry.dispose();
            if (c.material) for (const x of Array.isArray(c.material) ? c.material : [c.material]) x.dispose();
            if (c.skeleton) sks.add(c.skeleton);
          });
          for (const sk of sks) sk.dispose();
          live.delete(key);
        } else if (L.gone != null && life <= 0) o.visible = false;
      }
      stepShocks(dt);
    }
    // 画面のキャンバスの隅に一度だけ描いて、正方形の絵として切り出す(描く前の設定は元に戻す)
    function snap(sc, cam) {
      const THREE = T();
      const cv = renderer.domElement, S = Math.min(cv.width, cv.height, 900);
      const vp = renderer.getViewport(new THREE.Vector4()), sci = renderer.getScissor(new THREE.Vector4()), st = renderer.getScissorTest();
      const cc = renderer.getClearColor(new THREE.Color()), ca = renderer.getClearAlpha(), ac = renderer.autoClear, pr = renderer.getPixelRatio();
      const rt = renderer.getRenderTarget();
      renderer.setRenderTarget(null);
      renderer.setViewport(0, 0, S / pr, S / pr);
      renderer.setScissor(0, 0, S / pr, S / pr);
      renderer.setScissorTest(true);
      renderer.setClearColor(0x000000, 0);
      renderer.autoClear = true;
      renderer.render(sc, cam);
      const out = document.createElement("canvas");
      out.width = out.height = S;
      out.getContext("2d").drawImage(cv, 0, cv.height - S, S, S, 0, 0, S, S);
      renderer.setViewport(vp);
      renderer.setScissor(sci);
      renderer.setScissorTest(st);
      renderer.setClearColor(cc, ca);
      renderer.autoClear = ac;
      renderer.setRenderTarget(rt);
      return out.toDataURL("image/png");
    }
    // 見せ場に出す人物: 実際に走っている3Dの乗り手(自分・ライバル)を、ななめ前の低い位置から撮る
    const riderShots = new Map();
    function riderPortrait(side, view) {
      const b = side === "opp" ? rival : me;
      if (!b || !b.g || !renderer) return null;
      const key = side + "|" + (view || "bust");
      if (riderShots.has(key)) return riderShots.get(key);
      let url = null;
      const g = b.g, parent = g.parent;
      try {
        const THREE = T();
        const sc = new THREE.Scene();
        sc.environment = scene.environment;
        sc.add(new THREE.HemisphereLight(0xe6eeff, 0x2a2430, 0.9));
        const yaw = g.rotation.y, cx = Math.cos(yaw), sx = Math.sin(yaw);
        const L = (lx, ly, lz) => new THREE.Vector3(g.position.x + lx * cx + lz * sx, g.position.y + ly, g.position.z - lx * sx + lz * cx);
        const k1 = new THREE.DirectionalLight(0xfff0dc, 2.6), k2 = new THREE.DirectionalLight(side === "opp" ? 0xff5a7a : 0x6fd0ff, 2.4);
        k1.position.copy(L(3, 3, 2.5));
        k1.target.position.copy(L(0.2, 1.2, 0));
        k2.position.copy(L(-2.5, 2, -2.5));
        k2.target.position.copy(L(0.2, 1.2, 0));
        sc.add(k1, k1.target, k2, k2.target);
        sc.add(g);
        const V = { bust: [[1.75, 1.02, 0.78], [0.3, 1.28, 0.0], 30], face: [[1.25, 1.42, 0.3], [0.42, 1.52, 0.0], 22], side: [[0.5, 1.2, 2.2], [0.25, 1.15, 0], 34] }[view || "bust"];
        const cam = new THREE.PerspectiveCamera(V[2], 1, 0.05, 50);
        cam.position.copy(L(...V[0]));
        cam.lookAt(L(...V[1]));
        url = snap(sc, cam);
      } catch (e) {
        console.error(e);
      }
      if (parent) parent.add(g);
      riderShots.set(key, url);
      return url;
    }
    window.RiderPortrait = riderPortrait;
    // 見せ場(Cinema)に出す姿: 組み立てた3Dのモンスターを、ななめ前から撮った絵にする(名前と側ごとに1回だけ)。
    // 画面のキャンバスの右下に一瞬だけ描いて切り抜く。見せ場は画面全体をおおうので、描いたあとが見えることはない
    const shots = new Map();
    function portrait(m, side) {
      if (!m || !renderer || !scene) return null;
      const key = (m.name || "") + "|" + side;
      if (shots.has(key)) return shots.get(key);
      let url = null;
      try {
        const THREE = T();
        const fb = proc(m, side);
        const sc = new THREE.Scene();
        sc.environment = scene.environment;
        sc.add(new THREE.HemisphereLight(0xdfeaff, 0x302838, 1.1));
        const key1 = new THREE.DirectionalLight(0xfff2e0, 2.4);
        key1.position.set(3, 4, 4);
        const rim = new THREE.DirectionalLight(side === "opp" ? 0xff6a8a : 0x7fd8ff, 2.2);
        rim.position.set(-4, 2, -3);
        sc.add(key1, rim, fb);
        fb.updateMatrixWorld(true);
        const box = fb.userData.bbox || new THREE.Box3().setFromObject(fb), ctr = box.getCenter(new THREE.Vector3()), sz = box.getSize(new THREE.Vector3());
        const R = Math.max(sz.x, sz.y, sz.z) * 0.62;
        const cam = new THREE.PerspectiveCamera(30, 1, 0.01, 100);
        // ななめ前・少し下から見上げる(強そうに見える角度)
        const yaw = 0.75, pit = -0.14, d = (R / Math.tan((15 * Math.PI) / 180)) * 0.82;
        cam.position.set(ctr.x + Math.cos(pit) * Math.cos(yaw) * d, ctr.y + Math.sin(pit) * d + R * 0.05, ctr.z + Math.cos(pit) * Math.sin(yaw) * d);
        cam.lookAt(ctr);
        url = snap(sc, cam);
        sc.remove(fb);
      } catch (e) {
        console.error(e);
      }
      shots.set(key, url);
      return url;
    }
    window.MonPortrait = portrait;
    return { update, act, portrait, _proc: proc, objs: () => [...live.values()].map((L) => L.obj) };
  })();

  function nameTag(text, color) {
    const THREE = T();
    const cv = document.createElement("canvas");
    cv.width = 256;
    cv.height = 64;
    const c = cv.getContext("2d");
    c.fillStyle = "rgba(8,10,14,0.75)";
    c.fillRect(0, 8, 256, 48);
    c.fillStyle = color;
    c.fillRect(0, 8, 6, 48);
    c.font = "700 30px sans-serif";
    c.fillStyle = "#fff";
    c.textBaseline = "middle";
    c.fillText(text.slice(0, 12), 16, 33);
    const sp = new THREE.Sprite(new THREE.SpriteMaterial({ map: new THREE.CanvasTexture(cv), depthTest: false }));
    sp.scale.set(2.4, 0.6, 1);
    sp.position.y = 2.15;
    return sp;
  }

  // ---------- 3Dの用意 ----------
  // 時間帯。昼は航空写真や壁の写真と同じ光(リアル優先)、夕方・夜は窓に明かり
  const lights = {};
  let timeMode = (() => {
    try {
      return localStorage.getItem("city_time") || "day";
    } catch (e) {
      return "day";
    }
  })();
  // ---------- 本格的な映り込み: 自分のまわりの景色を、6方向ぶん撮って「映り込み用の絵」にする ----------
  // 車の塗装・窓ガラス・カーブミラー・路面に、まわりの建物や空が実際に映る。重いので、1コマおきに1方向ずつ撮る
  // (6方向そろうのに12コマ=約0.2秒)。コマ数が足りない端末では自動でやめる。
  const Refl = (() => {
    let rt = null, cube = null, face = 0, due = false, on = true, used = false;
    try {
      on = localStorage.getItem("city_refl") !== "0";
    } catch (e) {}
    // n: 何コマめか(影の地図を作り直すコマは、n が Rate.every() で割り切れるとき)
    function update(p, n) {
      if (!on || !renderer) return;
      const THREE = T(), E = Rate.every();
      if (!rt) {
        rt = new THREE.WebGLCubeRenderTarget(256, { generateMipmaps: false });
        cube = new THREE.CubeCamera(1.8, 700, rt);
      }
      // 6方向そろったら、映り込み用にぼかした絵を作り直す。速い画面では、撮ったコマと重ならないよう次のコマで
      if (due) (due = false), (rt.texture.needsPMREMUpdate = true);
      // 最初の1回は、6方向を一度に撮る(走る前から本番の映り込みにする。あとから切りかえると、そのとき金属の描き方が全部作り直しになって引っかかる)
      if (!used) {
        const sm = renderer.shadowMap;
        if (sm.enabled) (sm.autoUpdate = false), (sm.needsUpdate = true);
        for (face = 0; face < 6; face++) shoot(p);
        face = 0;
        rt.texture.needsPMREMUpdate = true;
        scene.environment = rt.texture;
        used = true;
        return;
      }
      // 1方向を撮るのは1秒に約30回(60Hzなら1コマおき、120Hzなら4コマに1回)。6方向そろう時間は画面の速さによらず同じ。
      // 影の地図を作り直すコマとは、必ずずらす(同じコマに重なると、そのコマだけ重くなって、動きがガタつく)
      if (n % E !== E >> 1) return;
      shoot(p);
      if (++face >= 6) {
        face = 0;
        if (E > 2) due = true;
        else rt.texture.needsPMREMUpdate = true;
      }
    }
    // 1方向(face)を撮る
    function shoot(p) {
      if (face === 0) {
        cube.position.set(p.x, p.y + 2.3, p.z);
        cube.updateMatrixWorld(true);
      }
      const tm = renderer.toneMapping, vis = me && me.g.visible, bg = scene.background, rs = routeStrip && routeStrip.visible;
      renderer.toneMapping = T().NoToneMapping;
      if (me) me.g.visible = false; // 自分は映さない(撮る場所が自分の中なので)
      if (routeStrip) routeStrip.visible = false; // 水色の走行ラインも映さない(すぐ足もとにあるので、店の大きなガラスが水色一色に見えていた)
      if (skyFlat) scene.background = skyFlat;
      renderer.setRenderTarget(rt, face);
      renderer.render(scene, cube.children[face]);
      renderer.setRenderTarget(null);
      scene.background = bg;
      if (me) me.g.visible = vis;
      if (routeStrip) routeStrip.visible = rs;
      renderer.toneMapping = tm;
    }
    return {
      update,
      on: () => on,
      // まわりを撮った絵を、映り込みに使い始めたか
      used: () => used,
      set(v, keep) {
        on = v;
        if (!keep)
          try {
            localStorage.setItem("city_refl", v ? "1" : "0");
          } catch (e) {}
      },
    };
  })();
  // ---------- 描く準備を、走り出す前に済ませる ----------
  // 物が初めて画面に出る瞬間に、ブラウザは、その物の描き方(シェーダー)を作り、絵を GPU へ送る。1つに数ミリ〜数十ミリ秒かかるので、
  // 走っている途中だと、そこで画面が引っかかる(マグマの1レースで、走り出してから55個作っていた。1度に12個のこともあった)。
  // 待っている間とスタートの合図の間に、まだ隠れている物・遠くの物も1回ずつ描いて、先に作っておく。
  // 描く先は、本番と同じ形式の小さな絵(画面・映り込み・影の3つ)。見えている画面・影の地図・映り込みの絵には、触らない
  const Warm = (() => {
    const LAYER = 29; // 描く準備だけに使う層
    const seen = new Set(), sigs = new WeakMap();
    let queue = [], cam = null, cubeT = null, shT = null, size = 6, nextAt = 0, count = 0, fail = 0, spent = 0;
    const kept = new WeakSet();
    let nKept = 0, box = null, tri = null;
    // 形の作り(点ごとの値の種類)。同じ材質でも、これが違うと描き方が別になる
    function sigOf(g) {
      let t = sigs.get(g);
      if (t == null) {
        t = Object.keys(g.morphAttributes || {}).join("+") + "|";
        for (const k in g.attributes) {
          const a = g.attributes[k], d = (a.data || a).array;
          t += k + a.itemSize + (a.normalized ? "n" : "") + (d ? d.constructor.name[0] + d.BYTES_PER_ELEMENT : "") + ";";
        }
        sigs.set(g, t);
      }
      return t;
    }
    // まだ描いていない「材質 × 物の種類 × 形の作り」を探して、1つずつ列に入れる
    function scan() {
      scene.traverse((o) => {
        const m = o.material, g = o.geometry, q = g && g.attributes && g.attributes.position;
        if (!m || !q || !q.count || o.userData.noWarm) return;
        const k = (Array.isArray(m) ? m.map((x) => x && x.uuid).join() : m.uuid) + o.type + (o.isSkinnedMesh ? "s" : o.isInstancedMesh ? (o.instanceColor ? "c" : "i") : "") + (o.castShadow ? "+" : "") + sigOf(g);
        if (seen.has(k)) return;
        seen.add(k);
        queue.push(o);
      });
    }
    function draw(list) {
      const THREE = T(), back = [], sun = lights.sun, sh = sun.shadow, sm = renderer.shadowMap;
      const set = (o, k, v) => o[k] !== v && (back.push(o, k, o[k]), (o[k] = v));
      if (!cam) {
        // 何もない所を向いたカメラ(描く先が小さいうえに、形は画面の外なので、塗る仕事はほとんどない)
        cam = new THREE.PerspectiveCamera(20, 1, 0.1, 1);
        cam.position.set(0, -9000, 0);
        cam.lookAt(0, -9999, 1);
        cam.layers.set(LAYER);
        cubeT = new THREE.WebGLCubeRenderTarget(16, { generateMipmaps: false });
        shT = new THREE.WebGLRenderTarget(16, 16, { minFilter: THREE.NearestFilter, magFilter: THREE.NearestFilter });
        lights.hemi.layers.enable(LAYER);
        sun.layers.enable(LAYER);
      }
      for (const o of list) {
        set(o.layers, "mask", o.layers.mask | (1 << LAYER));
        set(o, "frustumCulled", false);
        for (let a = o; a; a = a.parent) set(a, "visible", true);
        for (const m of Array.isArray(o.material) ? o.material : [o.material]) m && set(m, "visible", true);
        if (o.isInstancedMesh && !(o.count > 0) && o.instanceMatrix.count > 0) set(o, "count", 1);
        const g = o.geometry;
        if (!(g.drawRange.count > 0)) set(g.drawRange, "count", 3);
        if (g.isInstancedBufferGeometry && !(g.instanceCount > 0)) set(g, "instanceCount", 1);
      }
      set(scene, "background", null);
      set(scene, "matrixWorldAutoUpdate", false);
      const tm = renderer.toneMapping, w = sh.mapSize.x, h = sh.mapSize.y, auto = sm.autoUpdate, need = sm.needsUpdate;
      try {
        // 影(影の地図は、小さな絵に取りかえて描く)と、本番の画面
        const t = typeof Post !== "undefined" && Post.tiny ? Post.tiny() : null, big = sh.map;
        if (t) renderer.toneMapping = THREE.NoToneMapping;
        sm.autoUpdate = false;
        sm.needsUpdate = sm.enabled && sun.castShadow;
        (sh.map = shT), sh.mapSize.set(16, 16);
        try {
          renderer.setRenderTarget(t);
          renderer.render(scene, cam);
        } finally {
          (sh.map = big), sh.mapSize.set(w, h);
        }
        // 映り込み
        if (Refl.on()) {
          renderer.toneMapping = THREE.NoToneMapping;
          sm.needsUpdate = false;
          renderer.setRenderTarget(cubeT, 0);
          renderer.render(scene, cam);
        }
      } finally {
        renderer.setRenderTarget(null);
        renderer.toneMapping = tm;
        (sm.autoUpdate = auto), (sm.needsUpdate = need);
        for (let i = back.length - 3; i >= 0; i -= 3) back[i][back[i + 1]] = back[i + 2];
      }
    }
    return {
      // 走り出す前のコマで呼ぶ。ms: このコマで使ってよい長さ(いちばん初めの物は、長くかかっても必ず描く)
      step(ms) {
        const t0 = performance.now();
        if (t0 > nextAt) scan(), (nextAt = performance.now() + 300);
        while (queue.length) {
          const t1 = performance.now(), n = queue.splice(0, size);
          try {
            draw(n);
          } catch (e) {
            // 描けない物(値がまだ入っていないなど)が混ざっていた: 1つずつ描いて、描けない物だけ飛ばす
            for (const o of n.length > 1 ? n : []) {
              try {
                draw([o]);
              } catch (e2) {
                fail++;
              }
            }
          }
          count += n.length;
          const d = performance.now() - t1;
          size = d > 12 ? Math.max(4, size >> 1) : d < 4 ? Math.min(64, size * 2) : size;
          if (performance.now() - t0 > ms) break;
        }
        spent += performance.now() - t0;
      },
      idle: () => !queue.length && nextAt > 0,
      // やり直し(もう一度)のとき: 作り直した物を、すぐ探す
      again: () => (nextAt = 0),
      // あとから街に出てくる物の見本: 同じ材質の小さな三角(画面には出ない)を置いて、走り出す前に描いておく。
      // L: [[材質, "m" ふつう / "s" 骨で動く物 / "i" まとめて描く物 / "c" まとめて描く物で色つき], …]
      sample(L) {
        const THREE = T();
        if (!box) {
          (box = new THREE.Group()).visible = false;
          tri = new THREE.BufferGeometry();
          for (const [k, n] of [["position", 3], ["normal", 3], ["uv", 2], ["color", 3], ["skinIndex", 4], ["skinWeight", 4]]) tri.setAttribute(k, new THREE.BufferAttribute(new Float32Array(3 * n), n));
        }
        if (box.parent !== scene) scene.add(box);
        for (const [m, k] of L) {
          if (!m) continue;
          const o = k === "m" ? new THREE.Mesh(tri, m) : k === "s" ? new THREE.SkinnedMesh(tri, m) : new THREE.InstancedMesh(tri, m, 1);
          if (k === "s") o.bind(new THREE.Skeleton([new THREE.Bone()]), new THREE.Matrix4());
          if (k === "c") o.setColorAt(0, new THREE.Color(1, 1, 1));
          o.castShadow = true;
          box.add(o);
        }
        nextAt = 0;
      },
      // 毎コマ、描いたあとに呼ぶ: 一度作ったシェーダーは、使う物が街から無くなっても捨てない。
      // three.js は使う物が0になると捨てるので、次にまた同じ物が出てきた瞬間に作り直しになって、画面が止まる(建物の壁で、6km に 12回起きていた)
      keep() {
        const L = renderer.info.programs;
        if (!L || L.length === nKept) return;
        for (const p of L) if (!kept.has(p)) kept.add(p), p.usedTimes++;
        nKept = L.length;
      },
      info: () => ({ left: queue.length, count, fail, kinds: seen.size, ms: Math.round(spent), size }),
    };
  })();
  // ---------- 写真の街: 道で撮った写真(Google のストリートビューの画像)を、3Dの街の形に貼って走る ----------
  // ストリートビューの画面を切り替えて見せるのではなく、写真を「光」のように3Dの建物・道・地面へ映す。
  // 形は国のデータ(建物)と道路、色は写真。カメラは3Dの中を自由に動けるので、写真の実写感のまま、奥行きのある空間として走れる。
  // 画像は Map Tiles API の Street View Tiles から取る(保存はしない)。料金がかからないよう、この端末では月の枚数に上限を付ける。
  const PV = (() => {
    const STEP = 28, Z = 2, CAP_M = 24000; // 28mごとに1枚。1枚=タイル8枚(2048×1024)。月の上限(タイルの枚数)
    // 時間帯ごとの、写真の見せ方: [空からの光の色(写真に掛ける), 街灯の強さ]。昼は写真のまま
    const NLAMP = 10, TOD = { day: [1, 1, 1, 0], dusk: [0.8, 0.7, 0.7, 0.5], night: [0.27, 0.31, 0.43, 1] };
    let lampPts = []; // 読み込んである街灯の灯具の位置(x,y,z, x,y,z, …)。mark() で集める
    let on = false, session = null, sessionP = null, err = "", mat = null, walkT = 0, stT = 0, told = false, copy = "";
    const panos = new Map(); // i(道のり/STEP) → { state, tex, x, y, z, hd, al }
    const usage = () => {
      const d = new Date(), m = d.getFullYear() + "-" + (d.getMonth() + 1);
      let u = null;
      try {
        u = JSON.parse(localStorage.getItem("city_pvuse") || "null");
      } catch (e) {}
      return u && u.m === m ? u : { m, n: 0 };
    };
    const count = (k) => {
      const u = usage();
      u.n += k;
      try {
        localStorage.setItem("city_pvuse", JSON.stringify(u));
      } catch (e) {}
    };
    const api = "https://tile.googleapis.com/v1/";
    async function getSession() {
      if (session) return session;
      if (!sessionP)
        sessionP = fetch(api + "createSession?key=" + encodeURIComponent(G3.getKey()), { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ mapType: "streetview", language: "ja-JP", region: "JP" }) }).then(async (r) => {
          const j = await r.json().catch(() => ({}));
          if (!r.ok || !j.session) throw new Error((j.error && j.error.message) || "HTTP " + r.status);
          return (session = j.session);
        }).catch((e) => {
          sessionP = null; // 失敗を覚えたままにしない(次に写真を取るときに、もう一度つなぐ)
          throw e;
        });
      return sessionP;
    }
    async function load(i) {
      const P = { state: "load", al: i * STEP };
      panos.set(i, P);
      try {
        const ses = await getSession(), q = `session=${ses}&key=${encodeURIComponent(G3.getKey())}`;
        const a = at(P.al), lat = route.lat0 - a.z / route.kz, lng = route.lon0 + a.x / route.kx;
        const md = await (await fetch(`${api}streetview/metadata?${q}&lat=${lat}&lng=${lng}&radius=40`)).json();
        if (!md.panoId) throw new Error((md.error && md.error.message) || "写真なし");
        // 道で撮った Google の写真だけ使う(店の中などで撮られた、投稿の写真は使わない)
        if (md.copyright && !/Google/i.test(md.copyright)) throw new Error("道の写真なし");
        // 同じ写真をもう持っていれば使い回す
        for (const o of panos.values()) if (o !== P && o.id === md.panoId && o.tex) return Object.assign(P, { state: "ok", tex: o.tex, small: o.small, shared: true, id: o.id, x: o.x, y: o.y, z: o.z, hd: o.hd });
        const cols = 2 ** Z, rows = 2 ** (Z - 1), tw = md.tileWidth || 512, th = md.tileHeight || 512;
        if (usage().n + cols * rows > CAP_M) throw new Error("今月の上限");
        count(cols * rows);
        const cv = document.createElement("canvas");
        // 写真の実際の大きさ(このズームでの幅と高さ)。端のタイルは、はみ出しぶんが黒いので切り落とす
        const fullW = md.imageWidth / 2 ** (5 - Z), fullH = md.imageHeight / 2 ** (5 - Z);
        cv.width = Math.min(cols * tw, Math.round(fullW) || cols * tw);
        cv.height = Math.min(rows * th, Math.round(fullH) || rows * th);
        const c = cv.getContext("2d");
        await Promise.all(
          Array.from({ length: cols * rows }, async (_, k) => {
            const tx = k % cols, ty = Math.floor(k / cols);
            const r = await fetch(`${api}streetview/tiles/${Z}/${tx}/${ty}?${q}&panoId=${encodeURIComponent(md.panoId)}`);
            if (!r.ok) return;
            const bm = await createImageBitmap(await r.blob());
            c.drawImage(bm, tx * tw, ty * th);
          })
        );
        // 写真の中の「© Google」の表示は、Google の規約で消したり隠したりしてはいけないので、そのまま残す
        const THREE = T();
        const tex = new THREE.CanvasTexture(cv);
        tex.wrapS = THREE.RepeatWrapping;
        // 縮めて貼る所(遠い壁・浅い角度の道)で、写真の細かい模様が1コマごとにちらつかないように、縮めた絵(ミップマップ)も作る
        tex.minFilter = THREE.LinearMipmapLinearFilter;
        tex.generateMipmaps = true;
        tex.anisotropy = Math.min(8, renderer.capabilities.getMaxAnisotropy());
        // 建物の壁の色を写真に合わせるための、小さくぼかした写真(64×32)
        let small = null;
        try {
          let src = cv;
          for (const [w, h] of [[512, 256], [128, 64], [64, 32]]) {
            const c2 = document.createElement("canvas");
            c2.width = w;
            c2.height = h;
            const x2 = c2.getContext("2d");
            x2.imageSmoothingQuality = "high";
            x2.drawImage(src, 0, 0, w, h);
            src = c2;
          }
          small = new THREE.CanvasTexture(src);
          small.wrapS = THREE.RepeatWrapping;
          small.minFilter = THREE.LinearFilter;
          small.generateMipmaps = false;
        } catch (e) {}
        const [x, z] = project(md.lat, md.lng);
        copy = md.copyright || copy;
        Object.assign(P, { state: "ok", tex, small, id: md.panoId, x, z, y: H(x, z) + 2.5, hd: ((md.heading || 0) * Math.PI) / 180 });
      } catch (e) {
        P.state = "fail";
        P.failT = performance.now();
        err = String((e && e.message) || e).slice(0, 80);
        // 期限切れなどで写真が取れなくなったら、つなぎ直す
        if (/session|expired|unauth|40[13]/i.test(err)) session = null;
        if (!told) (told = true), ticker("写真の街: 写真を取れません(" + err + ")", "opp");
      }
    }
    let wmark = 0;
    // 写真を貼るための材質。もとの街をふつうに描いたあと、その上に重ねて描く。
    // 写真を撮った場所から見えない面(建物の裏・かげ)や、遠すぎる面には貼らない(もとの3Dの絵がそのまま見える)
    // 写真は3枚まで同時に使う(いま使う2枚と、後ろの1枚)。どの枠にどの写真が入っても同じ計算なので、入れかわっても絵は変わらない
    // 位置はすべて「カメラからの差」で計算する(街の座標は数千mあり、そのままだと細かい差が丸められて、面の向きが1画素ごとにぶれてちらつく)
    const RES = () => Math.min(renderer.capabilities.maxCubemapSize || 1024, matchMedia("(pointer: coarse)").matches ? 512 : 1024);
    function material() {
      if (mat) return mat;
      const THREE = T();
      const U = (v) => ({ value: v });
      const VS = `attribute vec4 anc; uniform vec3 uShops[16]; uniform vec3 uO; varying vec3 vR;
          void main() {
            vec4 p = vec4(position, 1.0);
            #ifdef USE_INSTANCING
              p = instanceMatrix * p;
            #endif
            vec4 w = modelMatrix * p;
            // 店を専用の形で建てた敷地の、もとの建物は描かない(ふつうの描き方と同じ決まり)
            if (anc.w > 1.5) for (int si = 0; si < 16; si++) if (uShops[si].z > 0.0 && distance(anc.xz, uShops[si].xy) < uShops[si].z) w.y = -500.0;
            vR = w.xyz - uO;
            gl_Position = projectionMatrix * viewMatrix * w;
          }`;
      mat = new THREE.ShaderMaterial({
        extensions: { derivatives: true },
        // depthWrite: 重なった面(道と、その下の地面など)の両方に写真を重ねると、そこだけ2度ぬりになって濃さがちらつく。
        // いちばん手前の面にだけ貼るように、貼った所の深さを書く(この後に描く物は無い)
        side: THREE.DoubleSide, transparent: true, depthWrite: true, polygonOffset: true, polygonOffsetFactor: -1, polygonOffsetUnits: -2,
        uniforms: {
          t0: U(null), t1: U(null), t2: U(null), d0: U(null), d1: U(null), d2: U(null),
          c0: U(new THREE.Vector4()), c1: U(new THREE.Vector4()), c2: U(new THREE.Vector4()),
          q0: U(new THREE.Vector4()), q1: U(new THREE.Vector4()), q2: U(new THREE.Vector4()),
          uO: U(new THREE.Vector3()), uEye: U(new THREE.Vector3()), uFade: U(0), uTex: U(256), uScrH: U(720), uShops: popU.uShops,
          uPost: U(0), // きれいな絵づくり(js/post.js)の中で描くときは、仕上げの色の処理を通っても写真の色のままになるよう、逆の計算をして渡す
          // 時間帯: 写真は昼に撮ったものなので、夕方と夜は、空からの光の色と暗さを掛け、街灯の近くだけ元の色に戻す
          uTod: U(new THREE.Vector4(1, 1, 1, 0)), // rgb=空からの光(写真に掛ける色)、w=街灯の強さ(0=昼。昼は何もしない)
          uLamp: U(Array.from({ length: NLAMP }, () => new THREE.Vector4())), // xyz=灯具の位置(カメラからの差)、w=強さ(遠い灯具は、なめらかに0へ)
        },
        vertexShader: VS,
        // その点が、写真を撮った場所から見てどの向きにあるかで、写真のどこを貼るかを決める(北=-z・東=+x)
        // c: 撮った場所(カメラからの差)と向き。q: x=いまの重み、y=控えとして使える度合い(読み込み・入れかわりで、なめらかに増減)、z=写真の幅(画素)、w=使うか
        fragmentShader: `uniform sampler2D t0; uniform sampler2D t1; uniform sampler2D t2; uniform samplerCube d0; uniform samplerCube d1; uniform samplerCube d2;
          uniform vec4 c0; uniform vec4 c1; uniform vec4 c2; uniform vec4 q0; uniform vec4 q1; uniform vec4 q2;
          uniform vec3 uEye; uniform float uFade; uniform float uTex; uniform float uScrH; uniform float uPost;
          uniform vec4 uTod; uniform vec4 uLamp[${NLAMP}];
          ${typeof Post !== "undefined" && Post.INV_GLSL ? Post.INV_GLSL : "vec3 postInv(vec3 c, float e){ return c; }"}
          varying vec3 vR;
          vec3 nn;
          // 夕方と夜: 昼の写真を、その時間の明るさと色にする(昼は何もしない)
          vec3 relight(vec3 c) {
            if (uTod.w <= 0.001) return c;
            // 暗い所では色が分かりにくい(夜ほど色をぬく)。空と月の光は青く暗い
            float l = dot(c, vec3(0.3, 0.59, 0.11));
            float nk = clamp((0.8 - uTod.g) / 0.45, 0.0, 1.0); // 0=夕方、1=夜
            vec3 amb = mix(c, vec3(l), 0.3 * nk) * uTod.rgb;
            // 明るい所(白い壁・空の映りこみ)は、夜は強めに落とす(暗い中で白く光って見えないように)
            amb *= 1.0 - 0.3 * nk * smoothstep(0.55, 0.95, l);
            // 街灯: 灯具に近く、灯具のほうを向いた面ほど、電球色の光で元の色が見える(建物のかげは調べない)
            vec3 nv = dot(nn, vR) > 0.0 ? -nn : nn; // カメラのほうを向いた面の向き
            float lit = 0.0;
            for (int i = 0; i < ${NLAMP}; i++) {
              vec3 dl = uLamp[i].xyz - vR;
              float d2 = dot(dl, dl);
              float ndl = max(dot(nv, dl) * inversesqrt(d2 + 1e-3), 0.0);
              lit += uLamp[i].w * (0.08 + 0.92 * ndl) / (1.0 + d2 / 42.0);
            }
            lit = clamp(lit * 1.7 * uTod.w, 0.0, 1.0);
            return mix(amb, c * vec3(1.0, 0.92, 0.78) * 0.95, lit);
          }
          // 距離の絵の1点: 撮った場所から、この向きでいちばん手前にある面までの距離とくらべる(0〜1でなめらかに)
          float tap(samplerCube dm, vec3 dir, float dist, float slack) {
            vec4 e = textureCube(dm, dir);
            float hitD = (e.r + e.g / 255.0) * 800.0;
            return clamp((hitD + slack - dist) / 1.4, 0.0, 1.0);
          }
          float seen(samplerCube dm, vec3 v, float dist, vec3 d, float gz) {
            float px = 2.0 / uTex; // 距離の絵の1目の角度(おおよそ)
            // 撮った場所から浅い角度で見る面ほど、となりの目との距離の差が大きいので、許すずれを広げる
            float slack = 2.2 + dist * (0.04 + px * 1.5 / max(gz, 0.15));
            // 面から、撮った場所のほうへ少し浮かせた所で調べる(自分の面で自分をかくしてしまう、しま模様を消す)
            vec3 n = dot(nn, d) > 0.0 ? -nn : nn;
            vec3 dd = normalize(v + n * dist * px);
            vec3 a1 = normalize(cross(dd, abs(dd.y) < 0.9 ? vec3(0.0, 1.0, 0.0) : vec3(1.0, 0.0, 0.0))) * px * 0.9;
            vec3 a2 = cross(dd, a1);
            // 5か所で調べて平均する。目の境目が段々(ギザギザ)にならず、カメラが少し動いても、ぱたぱた切りかわらない
            return (tap(dm, dd, dist, slack) + tap(dm, dd + a1 + a2, dist, slack) + tap(dm, dd + a1 - a2, dist, slack) + tap(dm, dd - a1 + a2, dist, slack) + tap(dm, dd - a1 - a2, dist, slack)) * 0.2;
          }
          vec4 pano(sampler2D t, samplerCube dm, vec4 c, vec4 q, out float al) {
            vec3 v = vR - c.xyz;
            float dist = length(v);
            vec3 d = v / dist;
            float u = (atan(d.x, -d.z) - c.w) / 6.2831853 + 0.5;
            // 写真の左右のつなぎ目で、縮めた絵(ミップマップ)の選び方が狂って線が出ないように、つなぎ目の位置をずらした2通りから選ぶ
            float ua = fract(u), ub = fract(u + 0.5) - 0.5;
            vec2 uv = vec2(fwidth(ua) <= fwidth(ub) + 1e-6 ? ua : ub, 0.5 + asin(clamp(d.y, -1.0, 1.0)) / 3.14159265);
            vec4 tx = texture2D(t, uv);
            // 透かしの文字を消した所は透明(a=0)。色は、まわりとまぜて薄まったぶんを戻す
            float vis = smoothstep(0.5, 0.95, tx.a);
            vec3 col = tx.rgb / max(tx.a, 0.02);
            // 写真の1目が、画面でどれくらいの大きさに引きのばされているか(縦と横の平均。tpp = 画面の1点あたりの写真の目の数)。
            // カメラのすぐ近くの壁や道は、写真の目が何点にも広がってぼやけ、写っている電線・電柱やその影が太い黒い帯になる。
            // 目が画面の高さの約1/330より大きく広がる所から写真をうすくし、約1/150で消して、もとの3Dの外壁・部品・道を見せる
            // (建物の部品の消し方 pvVis も、同じ決まりで計算する)
            vec2 tsz = vec2(q.z, q.z * 0.5);
            float tpp = sqrt(max(min(fwidth(ua), fwidth(ub)) * tsz.x * fwidth(uv.y) * tsz.y, 1e-12));
            float scr = 1.0 / (tpp * uScrH); // 写真の1目の大きさ(画面の高さに対する割合)
            vis *= 1.0 - smoothstep(1.0 / 330.0, 1.0 / 150.0, scr);
            // 細くて暗い線(電線・電柱・その影)は、写真の目が数点に広がると太い帯に見える。となりの目(左右・上下に約1.6目)が
            // 両側とも明るいのに、ここだけ暗い所は、写真を貼らずにもとの絵を見せる(引きのばされている所だけ)
            float lw = smoothstep(1.2, 2.6, 1.0 / tpp);
            if (lw > 0.001) {
              vec2 o = 1.6 / tsz;
              float l0 = dot(col, vec3(0.3, 0.59, 0.11));
              float lx = min(dot(texture2D(t, uv + vec2(o.x, 0.0)).rgb, vec3(0.3, 0.59, 0.11)), dot(texture2D(t, uv - vec2(o.x, 0.0)).rgb, vec3(0.3, 0.59, 0.11)));
              float ly = min(dot(texture2D(t, uv + vec2(0.0, o.y)).rgb, vec3(0.3, 0.59, 0.11)), dot(texture2D(t, uv - vec2(0.0, o.y)).rgb, vec3(0.3, 0.59, 0.11)));
              float br = max(lx, ly);
              vis *= 1.0 - lw * smoothstep(0.07, 0.16, br - l0) * smoothstep(0.75, 0.55, l0 / max(br, 0.02));
            }
            float gz = abs(dot(nn, d));
            vis *= seen(dm, v, dist, d, gz);
            // いま見ている向きと、写真を撮った向きの近さ(cos)。向きが近いほど、形が実物と少しずれていても崩れが目立たない。
            // 向きが大きく違う所では、形に無い物(止まっている車・人・植え込み・柱)が地面や壁に長く引きのばされて見えるので、もとの絵に戻す
            // 見る位置は、カメラの小さなゆれを除いた位置(uEye)。ゆれで境目が行ったり来たりしない
            float par = dot(normalize(vR - uEye), d);
            // 地面: 撮った場所の近く(約16mまで)だけ。遠い所・浅い角度の所は、写真の1点が地面の長い帯になって流れて見える。
            // 撮った場所の真下(撮った車・ぼかし)も貼らない
            float vg = smoothstep(0.10, 0.18, gz) * (1.0 - smoothstep(13.0, 21.0, dist)) * smoothstep(0.70, 0.90, par) * (1.0 - smoothstep(0.80, 0.92, -d.y));
            // 壁: 斜めから見る所は写真が引きのばされて崩れるので、もとの絵に戻す
            float vw = clamp((gz - 0.22) / 0.22, 0.0, 1.0) * clamp((60.0 - dist) / 22.0, 0.0, 1.0) * smoothstep(-0.1, 0.35, par);
            // 壁なのに写真では空が写っている所(実物より形が高い・ずれている)は貼らない
            float lum = dot(col, vec3(0.3, 0.59, 0.11));
            vw *= 1.0 - smoothstep(0.01, 0.05, d.y) * smoothstep(0.62, 0.8, lum) * smoothstep(-0.03, 0.03, col.b + 0.03 - col.r);
            // 地面か壁かは、面の向きでなめらかに分ける
            vis *= mix(vw, vg, smoothstep(0.62, 0.78, abs(nn.y)));
            al = vis * clamp(max(q.x, q.y), 0.0, 1.0);
            return vec4(col, vis * (q.x + 0.02 * q.y));
          }
          void main() {
            nn = normalize(cross(dFdx(vR), dFdy(vR)));
            float a0 = 0.0, a1 = 0.0, a2 = 0.0;
            vec4 p0 = q0.w > 0.5 ? pano(t0, d0, c0, q0, a0) : vec4(0.0);
            vec4 p1 = q1.w > 0.5 ? pano(t1, d1, c1, q1, a1) : vec4(0.0);
            vec4 p2 = q2.w > 0.5 ? pano(t2, d2, c2, q2, a2) : vec4(0.0);
            // 色は重みで混ぜる。重みの小さい写真(控え)は、ほかの写真が見えない所だけを、うすく埋める
            float sw = p0.a + p1.a + p2.a;
            float al = max(a0, max(a1, a2)) * uFade;
            if (sw < 1e-5 || al < 0.004) discard;
            vec3 oc = (p0.rgb * p0.a + p1.rgb * p1.a + p2.rgb * p2.a) / sw;
            oc = relight(oc);
            gl_FragColor = vec4(uPost > 0.0 ? postInv(oc, uPost) : oc, al);
          }`,
      });
      // 距離を測るための材質(写真を撮った場所から、まわりの面までの距離を6方向ぶん撮る)
      distMat = new THREE.ShaderMaterial({
        side: THREE.DoubleSide,
        uniforms: { uO: U(new THREE.Vector3()), uShops: popU.uShops },
        vertexShader: VS,
        fragmentShader: `varying vec3 vR;
          void main() {
            float v = clamp(length(vR) / 800.0, 0.0, 0.9999) * 255.0;
            gl_FragColor = vec4(floor(v) / 255.0, fract(v), 0.0, 1.0);
          }`,
      });
      return mat;
    }
    let distMat = null, cubeT = 0, sig = 0;
    // 距離の絵(6面)を撮る。1コマに1面ずつ(6面を一度に撮ると、そのコマだけ重くなって、かくっと止まって見える)。
    // 6面そろったら使いはじめる(そろうまでは、その写真は使わない)
    function depthStep(P) {
      const THREE = T();
      if (!P.rt) {
        const R = RES();
        P.rt = new THREE.WebGLCubeRenderTarget(R, { generateMipmaps: false, minFilter: THREE.NearestFilter, magFilter: THREE.NearestFilter });
        P.cam = new THREE.CubeCamera(0.5, 800, P.rt);
        for (const ch of P.cam.children) ch.layers.set(2);
        P.res = R;
      }
      if (!P.job) (P.job = 0), (P.jobSig = sig);
      P.cam.position.set(P.x, P.y, P.z);
      P.cam.updateMatrixWorld(true);
      distMat.uniforms.uO.value.set(P.x, P.y, P.z);
      const bg = scene.background, fog = scene.fog, tm = renderer.toneMapping, sm = renderer.shadowMap.autoUpdate, cc = renderer.getClearColor(new THREE.Color()), ca = renderer.getClearAlpha(), rt0 = renderer.getRenderTarget();
      scene.background = null;
      scene.fog = null;
      scene.overrideMaterial = distMat;
      renderer.toneMapping = THREE.NoToneMapping;
      renderer.shadowMap.autoUpdate = false;
      renderer.setClearColor(0xffff00, 1); // 何もない向き = いちばん遠い
      renderer.setRenderTarget(P.rt, P.job);
      renderer.render(scene, P.cam.children[P.job]);
      renderer.setRenderTarget(rt0);
      renderer.setClearColor(cc, ca);
      renderer.shadowMap.autoUpdate = sm;
      renderer.toneMapping = tm;
      scene.overrideMaterial = null;
      scene.background = bg;
      scene.fog = fog;
      if (++P.job >= 6) (P.job = 0), (P.depthAt = performance.now()), (P.sig = P.jobSig);
    }
    // 細い物・小さい物か(信号機の柱・腕・灯器、標識、柵など)。写真では、その物の後ろの景色(木・空・建物)が
    // 写っていることが多く、貼ると宙に浮いた写真の切れはしに見える。形の大きさ(世界での箱)で決めて、覚えておく
    const thinMemo = new WeakMap();
    function thin(o) {
      let r = thinMemo.get(o);
      if (r !== undefined) return r;
      const THREE = T(), g = o.geometry;
      if (!g.boundingBox) g.computeBoundingBox();
      o.updateWorldMatrix(true, false);
      const s = g.boundingBox.clone().applyMatrix4(o.matrixWorld).getSize(new THREE.Vector3()), d = [s.x, s.y, s.z].sort((a, b) => a - b);
      // いちばん長い辺が3m未満(小物)か、2番目に長い辺が0.8m未満(棒・帯)
      r = !(d[2] >= 3 && d[1] >= 0.8);
      thinMemo.set(o, r);
      return r;
    }
    // 材質に「写真を貼らない」印があるか(材質が組のときは、全部に印があるときだけ)
    const noPv = (m) => (Array.isArray(m) ? m.length > 0 && m.every((x) => x && x.userData && x.userData.noPv) : !!(m.userData && m.userData.noPv));
    // 写真を貼る物(動かない建物・道・地面)に2番の印を付ける
    function mark() {
      const dyn = new Set([me.g, rival.g, ...Traffic.objs(), ...Mons.objs()]);
      let h = 0; // 写真を貼る物の組の印(変わったときだけ、距離の絵を撮り直す)
      const lp = [];
      const walk = (o) => {
        if (!o || dyn.has(o)) return;
        if (o.isPoints && o.userData.lamps && o.geometry.attributes.position) {
          // 街灯の灯具の位置(その区画の置き場所ぶんを足して、街の中の位置にする)
          o.updateWorldMatrix(true, false);
          const a = o.geometry.attributes.position.array, e = o.matrixWorld.elements;
          for (let i = 0; i + 2 < a.length; i += 3) lp.push(e[0] * a[i] + e[4] * a[i + 1] + e[8] * a[i + 2] + e[12], e[1] * a[i] + e[5] * a[i + 1] + e[9] * a[i + 2] + e[13], e[2] * a[i] + e[6] * a[i + 1] + e[10] * a[i + 2] + e[14]);
        }
        if (o.isMesh && !o.isInstancedMesh && !o.isSkinnedMesh && o.material && !o.material.transparent && o.material.depthTest !== false && !o.userData.blob && !o.userData.sign) {
          // アンダーパスの近くでは、穴をあけた地面には写真を貼らない(穴をふさいでしまう)
          // 材質が組(配列)のメッシュもある。userData の無い材質で止まらないように調べる
          const holed = Array.isArray(o.material) ? o.material.some((x) => x && x.userData && x.userData.holed) : o.material.userData && o.material.userData.holed;
          if ((holed && Xing.near(sim.along)) || noPv(o.material) || thin(o)) o.layers.disable(2);
          else o.layers.enable(2), (h = (h * 31 + o.id) | 0);
        }
        for (const ch of o.children) walk(ch);
      };
      walk(scene);
      sig = h;
      lampPts = lp;
    }
    // 夕方と夜: 写真に掛ける色と、近くの街灯(NLAMP 本まで)を材質へ渡す
    // 街灯は、カメラの少し先(写真が貼られる範囲のまん中あたり)に近い順。遠いものは強さをなめらかに0へ(入れかわりで、ぱっと変わらない)
    const lampSel = [];
    function tod(u, cp, cam) {
      const c = TOD[timeMode] || TOD.day, uL = u.uLamp.value;
      u.uTod.value.set(c[0], c[1], c[2], c[3]);
      if (!c[3]) return;
      const fx = -cam.matrixWorld.elements[8], fz = -cam.matrixWorld.elements[10], fl = Math.hypot(fx, fz) || 1;
      const ox = cp.x + (fx / fl) * 18, oz = cp.z + (fz / fl) * 18;
      lampSel.length = 0;
      for (let i = 0; i + 2 < lampPts.length; i += 3) {
        const d = Math.hypot(lampPts[i] - ox, lampPts[i + 2] - oz);
        if (d < 80) lampSel.push(d, i);
      }
      // 近い順に NLAMP 本(本数は少ないので、選ぶたびにいちばん近いものを探す)
      for (let j = 0; j < NLAMP; j++) {
        let best = -1;
        for (let k = j * 2; k < lampSel.length; k += 2) if (best < 0 || lampSel[k] < lampSel[best]) best = k;
        if (best < 0) {
          uL[j].set(0, 0, 0, 0);
          continue;
        }
        const d = lampSel[best], i = lampSel[best + 1];
        (lampSel[best] = lampSel[j * 2]), (lampSel[best + 1] = lampSel[j * 2 + 1]), (lampSel[j * 2] = d), (lampSel[j * 2 + 1] = i);
        uL[j].set(lampPts[i] - cp.x, lampPts[i + 1] - cp.y, lampPts[i + 2] - cp.z, 1 - ss(55, 78, d));
      }
      // NLAMP 本より多いときは、選ばれた中でいちばん遠いあたりを弱めて、次の1本との入れかわりを目立たなくする
      if (lampSel.length > NLAMP * 2) {
        const dn = lampSel[NLAMP * 2 - 2]; // 選んだ中でいちばん遠い
        let nx = 1e9;
        for (let k = NLAMP * 2; k < lampSel.length; k += 2) nx = Math.min(nx, lampSel[k]);
        const edge = (dn + nx) / 2; // ここより遠い街灯は選ばれない
        for (let j = 0; j < NLAMP; j++) uL[j].w *= 1 - ss(edge - 10, edge, lampSel[j * 2]);
      }
    }
    // 写真の街として描く。描けたら true(ふつうの描き方は、この中で済ませる)
    // 写真の入れかわりは、すべて時間をかけてなめらかに(ぱっと切りかわると、その瞬間に建物や道の絵が跳んで、ちらついて見える)
    let fadeAll = 0, eye = null, tmpV2 = null;
    const ss = (a, b, x) => {
      const t = Math.min(1, Math.max(0, (x - a) / (b - a)));
      return t * t * (3 - 2 * t);
    };
    function render(p, s, real) {
      pvU.on.value = 0; // 写真を重ねるコマだけ 1 にする(建物の細部と色合わせ)
      if (!on) return false;
      const i0 = Math.floor(s.along / STEP);
      for (const i of [i0, i0 + 1, i0 + 2]) {
        const P = panos.get(i);
        // 取れなかった所は、写真が無い所を除いて20秒おきに取り直す
        if (P && P.state === "fail" && !/写真なし|道の写真なし|今月の上限/.test(err) && performance.now() - P.failT > 20000) panos.delete(i);
        if (i * STEP <= route.length && !panos.has(i)) load(i);
      }
      // チェックの横に、いまの状態を出す(止まっているのに気づけるように)
      if ((stT = (stT || 0) + 1) % 30 === 0) {
        let ok = 0, ng = 0;
        for (const P of panos.values()) P.state === "ok" ? ok++ : P.state === "fail" && ng++;
        const st = !ok && ng ? `止まっています: ${err}` : usage().n + 8 > CAP_M ? "今月の上限" : "";
        for (const id of ["ct-pv-st"]) if ($(id) && $(id).textContent !== st) $(id).textContent = st;
      }
      for (const [i, P] of panos)
        if (i < i0 - 2 || i > i0 + 5) {
          if (P.tex && ![...panos.values()].some((o) => o !== P && o.tex === P.tex)) P.tex.dispose(), P.small && P.small.dispose();
          if (P.rt) P.rt.dispose();
          panos.delete(i);
        }
      const m = material(), u = m.uniforms;
      if ((walkT -= real) <= 0) (walkT = 0.7), mark();
      // 距離の絵: まだ無い写真(近い順)を先に。街が読み込まれて形が変わったときだけ、2秒以上たってから撮り直す
      // (形が変わっていないのに撮り直すと、境目が少し動いてちらつく)
      let job = null;
      for (const P of panos.values()) if (P.job) job = P; // 撮りかけ
      if (!job)
        for (const i of [i0, i0 + 1, i0 + 2, i0 - 1]) {
          const P = panos.get(i);
          if (P && P.state === "ok" && !P.depthAt) {
            job = P;
            break;
          }
        }
      if (!job && (cubeT -= real) <= 0) {
        cubeT = 0.25;
        for (const i of [i0, i0 + 1, i0 + 2, i0 - 1]) {
          const P = panos.get(i);
          if (P && P.depthAt && P.sig !== sig && performance.now() - P.depthAt > 2000) {
            job = P;
            break;
          }
        }
      }
      if (job) depthStep(job);
      // それぞれの写真の重み。使える(写真と距離の絵がそろった)写真は、0.5秒かけて出てくる
      const kt = 1 - Math.exp(-real / 0.15), rd = (P) => (P && P.state === "ok" && P.depthAt ? P.fade || 0 : 0);
      for (const P of panos.values()) P.fade = P.state === "ok" && P.depthAt ? Math.min(1, (P.fade || 0) + real / 0.5) : 0;
      // いま使う2枚(A=手前・B=先)は、進み具合で入れかえる。2枚を半々に混ぜると二重にぶれて見えるので、短い区間で一気に
      const f = s.along / STEP - i0, k = ss(0.25, 0.75, f), mk = ss(0.35, 0.65, k);
      const A = panos.get(i0), B = panos.get(i0 + 1), C = panos.get(i0 - 1), rA = rd(A), rB = rd(B), rC = rd(C);
      // 片方がまだ使えなければ、使えるほうに。どちらもまだなら、後ろの写真(C)を使い続ける(写真が消えて、もとの絵に戻らないように)
      const tA = (1 - mk) * rA + mk * (1 - rB) * rA, tB = mk * rB + (1 - mk) * (1 - rA) * rB, tC = Math.max(0, 1 - tA - tB) * rC;
      for (const [i, P] of panos) {
        const t = P === A ? tA : P === B ? tB : P === C && i === i0 - 1 ? tC : 0;
        P.w = (P.w || 0) + (t - (P.w || 0)) * kt;
        // 控え: その写真が見える所で、ほかの写真が見えない所を埋める。前後の写真の範囲を、道のりでなめらかに増減する
        const rel = s.along / STEP - i;
        P.lk = rd(P) * ss(-1, -0.5, rel) * (1 - ss(1.3, 1.9, rel));
      }
      const use = [...panos.values()].filter((P) => P.state === "ok" && P.depthAt && (P.w > 0.002 || P.lk > 0.002)).sort((x, y) => y.w + y.lk - (x.w + x.lk)).slice(0, 3);
      // 掘り下げた道(アンダーパス)では写真を貼らない。写真は地上の高さで撮られていることが多く、
      // 壁や天井に地上の景色が引き伸ばされて、別の世界のように見えてしまう
      const want = use.length && !Xing.list().some((d) => s.along > d.s0 - 40 && s.along < d.s1 + 40) ? 1 : 0;
      fadeAll += (want - fadeAll) * (1 - Math.exp(-real / 0.25));
      if (!use.length || (!want && fadeAll < 0.003)) return (fadeAll = want ? fadeAll : 0), false; // まだ1枚もない間は、ふつうの3Dの街
      // 建物の細部と壁の色を、この写真に合わせる(ふつうに描く前に入れる)。写真の場所は世界の座標のまま
      pvUinit();
      pvU.on.value = Math.min(1, fadeAll);
      // 建物の部品の消し方(pvVis)用: 写真の1目の角度 ÷ 画面の高さの角度(写真が近くで引きのばされてぼやける所は、部品を残す)
      const pw = (use[0].tex && use[0].tex.image && use[0].tex.image.width) || 2048;
      pvU.m.value = (2 * Math.PI) / pw / (2 * Math.tan(((camera.fov || 60) * Math.PI) / 360));
      for (let j = 0; j < 3; j++) {
        const P = use[j];
        pvU.k.value.setComponent(j, P ? Math.min(1, Math.max(P.w, P.lk)) : 0);
        if (!P) continue;
        pvU.p[j].value.set(P.x, P.y, P.z, P.hd);
        pvU.d[j].value = P.rt.texture;
        pvU.s[j].value = P.small || null;
      }
      // 1) ふつうに描く(もとの3Dの街と、動く物)
      renderer.render(scene, camera);
      // 2) その上に、写真を重ねる
      const cp = camera.position;
      // 見る向きを調べる位置は、カメラの小さなゆれを除く(なめらかに追いかける)
      if (!eye || eye.distanceTo(cp) > 8) eye = cp.clone();
      else eye.lerp(cp, 1 - Math.exp(-real / 0.3));
      u.uO.value.copy(cp);
      u.uEye.value.copy(eye).sub(cp);
      u.uFade.value = Math.min(1, fadeAll);
      u.uPost.value = typeof Post !== "undefined" && Post.drawing() ? Post.exposure() : 0;
      tod(u, cp, camera);
      u.uTex.value = (use[0] && use[0].res) || RES();
      // 画面の高さ(点)。写真がどれくらい引きのばされているかを、画面に対する大きさで決める(画面の細かさによらず同じ見え方に)
      u.uScrH.value = renderer.getDrawingBufferSize(tmpV2 || (tmpV2 = new (T().Vector2)())).y || 720;
      for (let j = 0; j < 3; j++) {
        const P = use[j], q = u["q" + j].value;
        if (!P) {
          q.set(0, 0, 0, 0);
          continue;
        }
        u["t" + j].value = P.tex;
        u["d" + j].value = P.rt.texture;
        u["c" + j].value.set(P.x - cp.x, P.y - cp.y, P.z - cp.z, P.hd);
        q.set(P.w, P.lk, (P.tex.image && P.tex.image.width) || 2048, 1);
      }
      const bg = scene.background, fog = scene.fog;
      scene.background = null;
      scene.fog = null;
      scene.overrideMaterial = m;
      camera.layers.set(2);
      renderer.autoClear = false;
      renderer.render(scene, camera);
      renderer.autoClear = true;
      scene.overrideMaterial = null;
      camera.layers.set(0);
      scene.background = bg;
      scene.fog = fog;
      return true;
    }
    return {
      render,
      on: () => on,
      set(v) {
        on = v && !!G3.getKey();
        if (!on) err = "";
        return on;
      },
      info: () => `写真の街: 今月のタイル ${usage().n}/${CAP_M}・持っている写真 ${[...panos.values()].filter((x) => x.state === "ok").length}${err ? "・" + err : ""}`,
      credit: () => copy,
      _panos: () => panos,
      _wm: () => wmark,
    };
  })();
  // ---------- きれいな絵づくり(js/post.js): 陰・明かりのにじみ・色の仕上げ。PCは最初から入、スマホは切 ----------
  // 設定の「きれいな絵づくり」で入/切。使えない端末(WebGL2なし等)では、入れても今までどおりに描く
  const Pretty = (() => {
    const has = () => typeof Post !== "undefined";
    const LIGHT = { day: [1.9, 0.54], dusk: [1.9, 0.72], night: [1.3, 1.0] }; // [太陽, 空からの光] の倍率
    let on = false;
    try {
      const phone = innerWidth < 900 || (typeof matchMedia === "function" && matchMedia("(pointer: coarse)").matches);
      on = !phone;
      const v = localStorage.getItem("city_pretty");
      if (v === "1" || v === "0") on = v === "1";
    } catch (e) {}
    function init() {
      if (!has() || !renderer) return;
      Post.init(renderer, T());
      Post.onFail = () => {
        if ($("ct-pretty")) ($("ct-pretty").checked = false), ($("ct-pretty").disabled = true);
        apply();
      };
      Post.set(on);
    }
    // 街の側の合わせ: 明かり(街灯の灯具)は、にじみが出るように「まぶしい明るさ」にする
    function apply() {
      if (!has()) return;
      Post.setTime(WD ? World.postLook() : timeMode, lights.sun && lights.sun.userData.dir);
      if (LAMP) lampTime(timeMode);
      // 日なたと日かげの差をはっきりさせる(太陽を強く、空からの回りこみを弱く)。切のときは元の明るさ。異世界のコースは、ワールドの光のまま
      const c = WD ? World.look() : TIMES[timeMode] || TIMES.day, k = !WD && Pretty.on() ? LIGHT[timeMode] || [1, 1] : [1, 1];
      if (lights.sun) lights.sun.intensity = c.sun[1] * k[0];
      if (lights.hemi) lights.hemi.intensity = c.hemi[2] * k[1];
    }
    return {
      init,
      time: apply,
      on: () => on && has() && !Post.failed(),
      set(v) {
        if (!has()) return;
        on = !!v;
        try {
          localStorage.setItem("city_pretty", on ? "1" : "0");
        } catch (e) {}
        Post.set(on);
        apply();
      },
    };
  })();
  // 夜: 写真(壁・地面)は昼の光で撮ったものなので、夜は「夜の光 ÷ 昼の光」ほど暗くする(photo)。
  // 前の 0x6a6e80 では、夜の写真の壁が昼とほぼ同じ明るさで、暗い空の下に白い建物が浮いて見えた。
  // 写真を貼らない建物(手で作った家・形だけの建物)も、空と月の光を少し弱めて、夜らしい暗さにそろえる
  const TIMES = {
    day: { sky: [[0, "#3f7fd0"], [0.5, "#8fbbe8"], [0.7, "#d6e4f0"], [1, "#e4ebf0"]], fog: 0xc9d6e2, near: 220, far: 1100, hemi: [0xe6efff, 0x8a8478, 1.05], sun: [0xfff4e2, 1.1, [-0.35, 0.8, 0.45]], glow: 0, win: 0, ground: 0x3b3d40, photo: 0xffffff },
    dusk: { sky: [[0, "#0b1230"], [0.45, "#27306a"], [0.62, "#b0567a"], [0.72, "#f0a060"], [1, "#f0a060"]], fog: 0x6a4a66, near: 120, far: 620, hemi: [0xaab4ff, 0x3a3038, 0.85], sun: [0xffb070, 0.9, [-0.6, 0.35, 0.5]], glow: 0.85, win: 0.75, ground: 0x23272b, photo: 0xb8aab4 },
    night: { sky: [[0, "#02040c"], [0.6, "#0a1430"], [0.75, "#1c2340"], [1, "#2a2a3a"]], fog: 0x141a2c, near: 90, far: 520, hemi: [0x5a6aa0, 0x10121a, 0.4], sun: [0x8aa0ff, 0.2, [0.3, 0.6, -0.4]], glow: 1.1, win: 1, ground: 0x15171a, photo: 0x2c3042 },
  };
  let skyFlat = null;
  // 街灯の灯具と、足もとの光の輪(昼は消える)。材質は1つずつにして、時間帯で明るさだけ変える
  let LAMP = null;
  function lampMats() {
    if (LAMP) return LAMP;
    const THREE = T();
    const cv = document.createElement("canvas");
    cv.width = cv.height = 128;
    const x = cv.getContext("2d"), gr = x.createRadialGradient(64, 64, 0, 64, 64, 64);
    gr.addColorStop(0, "rgba(255,236,196,1)");
    gr.addColorStop(0.35, "rgba(255,226,180,0.55)");
    gr.addColorStop(0.75, "rgba(255,214,160,0.12)");
    gr.addColorStop(1, "rgba(255,210,150,0)");
    x.fillStyle = gr;
    x.fillRect(0, 0, 128, 128);
    const tex = new THREE.CanvasTexture(cv);
    LAMP = {
      head: new THREE.MeshBasicMaterial({ color: 0x55575b }),
      pool: new THREE.MeshBasicMaterial({ map: tex, transparent: true, opacity: 0, blending: THREE.AdditiveBlending, depthWrite: false, polygonOffset: true, polygonOffsetFactor: -4, polygonOffsetUnits: -8, fog: false }),
    };
    // 近く(約60mまで)は、道そのものを照らす(lampInit)ので、光の輪の板は遠くだけに置く
    LAMP.pool.onBeforeCompile = (sh) => {
      sh.vertexShader = "varying float vPoolD;\n" + sh.vertexShader.replace("#include <project_vertex>", "#include <project_vertex>\n vPoolD = length(mvPosition.xyz);");
      sh.fragmentShader = "varying float vPoolD;\n" + sh.fragmentShader.replace("#include <map_fragment>", "#include <map_fragment>\n diffuseColor.a *= 0.6 * smoothstep(45.0, 78.0, vPoolD);");
    };
    LAMP.pool.customProgramCacheKey = () => "pool1";
    LAMP.halo = new THREE.PointsMaterial({ map: tex, size: 2.6, sizeAttenuation: true, transparent: true, opacity: 0, blending: THREE.AdditiveBlending, depthWrite: false, fog: false });
    LAMP.pool.visible = LAMP.halo.visible = false;
    return LAMP;
  }
  function lampTime(m) {
    const L = lampMats(), on = m === "night" ? 1 : m === "dusk" ? 0.55 : 0;
    L.head.color.setHex(on ? 0xfff4dc : 0x55575b);
    if (on && Pretty.on()) L.head.color.multiplyScalar(m === "night" ? 3.2 : 2.2); // きれいな絵づくり: 灯具をまぶしく(光がにじむ)
    L.pool.opacity = on * 0.6;
    L.halo.opacity = on * 0.85;
    L.pool.visible = L.halo.visible = on > 0;
  }
  function setTime(m) {
    // 異世界のコース: 光と空は、そのワールドのもの(暗い世界なので、明かりなどは「夜」の扱い)。選んだ時間帯の保存は変えない
    const wl = WD ? World.look() : null;
    if (wl) m = "night";
    lampTime(TIMES[m] ? m : "day");
    const THREE = T();
    const c = wl || TIMES[m] || TIMES.day;
    timeMode = TIMES[m] ? m : "day";
    lights.lamp.visible = !WD && timeMode !== "day";
    if (!wl)
      try {
        localStorage.setItem("city_time", timeMode);
      } catch (e) {}
    // 空: ぐるり360度の絵にして、雲・太陽(夜は月と星)・地平線のかすみを描く。窓や車にも、この空が映る
    const cv = document.createElement("canvas"), SW = 2048, SH = 1024;
    cv.width = SW;
    cv.height = SH;
    const x = cv.getContext("2d"), gr = x.createLinearGradient(0, 0, 0, SH / 2);
    // 色の変わり目を地平線の近くに寄せる(空の高い所まで青く。寄せないと、見える範囲がほとんど白っぽくなる)
    for (const [o, col] of c.sky) gr.addColorStop(Math.pow(o, 0.4), col);
    x.fillStyle = gr;
    x.fillRect(0, 0, SW, SH / 2);
    x.fillStyle = c.sky[c.sky.length - 1][1];
    x.fillRect(0, SH / 2, SW, SH / 2);
    const sdir = new THREE.Vector3(...c.sun[2]).normalize();
    const sunX = (Math.atan2(sdir.z, sdir.x) / (2 * Math.PI) + 0.5) * SW, sunY = (0.5 - Math.asin(sdir.y) / Math.PI) * SH;
    const night = m === "night", dusk = m === "dusk";
    if (wl) World.sky(x, SW, SH); // 噴煙の雲・遠くの山なみ(星・月・白い雲は描かない)
    else {
    // 星(夜)
    if (night) for (let i = 0; i < 700; i++) ((x.fillStyle = `rgba(255,255,${220 + Math.floor(hash(i * 3) * 35)},${0.3 + hash(i * 5) * 0.7})`), x.fillRect(hash(i * 7) * SW, hash(i * 11) * SH * 0.46, hash(i * 13) < 0.1 ? 2 : 1, hash(i * 13) < 0.1 ? 2 : 1));
    // 太陽(月)と、そのまわりの光
    for (const ox of [0, SW, -SW]) {
      const g2 = x.createRadialGradient(sunX + ox, sunY, 0, sunX + ox, sunY, night ? 90 : 420);
      g2.addColorStop(0, night ? "rgba(235,240,255,0.9)" : dusk ? "rgba(255,220,170,1)" : "rgba(255,255,244,1)");
      g2.addColorStop(night ? 0.14 : 0.035, night ? "rgba(235,240,255,0.85)" : dusk ? "rgba(255,200,140,0.95)" : "rgba(255,255,240,0.95)");
      g2.addColorStop(night ? 0.2 : 0.09, night ? "rgba(160,180,255,0.18)" : dusk ? "rgba(255,170,100,0.5)" : "rgba(255,250,225,0.45)");
      g2.addColorStop(1, "rgba(255,255,255,0)");
      x.fillStyle = g2;
      x.fillRect(sunX + ox - 430, sunY - 430, 860, 860);
    }
    // 雲: やわらかい丸を重ねたかたまり。上が明るく、下が少し暗い。地平線に近いほど小さく、つぶれて見える
    const cl = night ? [40, 46, 70] : dusk ? [255, 190, 160] : [255, 255, 255], sh2 = night ? [20, 24, 40] : dusk ? [120, 80, 110] : [176, 188, 204];
    for (let i = 0; i < 46; i++) {
      const cx = hash(i * 17 + 3) * SW, v = 0.06 + hash(i * 19 + 5) * 0.4, cy = v * SH, k = 0.35 + v * 1.6, w = (60 + hash(i * 23) * 150) / k, n = 14 + Math.floor(hash(i * 29) * 14);
      for (let pass = 0; pass < 2; pass++)
        for (let q = 0; q < n; q++) {
          const px = cx + (hash(i * 31 + q * 7) - 0.5) * w * 2.2, py = cy + (hash(i * 37 + q * 11) - 0.5) * w * 0.34 + (pass ? -w * 0.08 : w * 0.06), r = w * (0.22 + hash(i * 41 + q * 13) * 0.3);
          const col = pass ? cl : sh2;
          for (const ox of [0, SW, -SW]) {
            const g3 = x.createRadialGradient(px + ox, py, 0, px + ox, py, r);
            g3.addColorStop(0, `rgba(${col[0]},${col[1]},${col[2]},${pass ? 0.5 : 0.34})`);
            g3.addColorStop(1, `rgba(${col[0]},${col[1]},${col[2]},0)`);
            x.fillStyle = g3;
            x.save();
            x.translate(px + ox, py);
            x.scale(1, 0.5);
            x.fillRect(-r, -r, r * 2, r * 2);
            x.restore();
          }
        }
    }
    }
    // 地平線のかすみ
    const hz = x.createLinearGradient(0, SH * 0.445, 0, SH * 0.51);
    const fc = new THREE.Color(c.fog), fs = `${Math.round(fc.r * 255)},${Math.round(fc.g * 255)},${Math.round(fc.b * 255)}`;
    hz.addColorStop(0, `rgba(${fs},0)`);
    hz.addColorStop(0.8, `rgba(${fs},0.75)`);
    hz.addColorStop(1, `rgba(${fs},1)`);
    x.fillStyle = hz;
    x.fillRect(0, SH * 0.445, SW, SH * 0.6);
    const tx = new THREE.CanvasTexture(cv);
    tx.encoding = THREE.sRGBEncoding;
    tx.mapping = THREE.EquirectangularReflectionMapping;
    // 映り込みを撮るとき用の、かんたんな空(色のぼかしだけ)。360度の絵は、映り込みの撮影では黒く写ってしまうため
    const fcv = document.createElement("canvas");
    fcv.width = 4;
    fcv.height = 256;
    const fx = fcv.getContext("2d"), fg = fx.createLinearGradient(0, 0, 0, 256);
    for (const [o, col] of c.sky) fg.addColorStop(o, col);
    fx.fillStyle = fg;
    fx.fillRect(0, 0, 4, 256);
    if (skyFlat) skyFlat.dispose();
    skyFlat = new THREE.CanvasTexture(fcv);
    skyFlat.encoding = THREE.sRGBEncoding;
    if (scene.background && scene.background.dispose) scene.background.dispose();
    scene.background = tx;
    // 窓に映る空の色(真上と、地平線のあたり)。夜は映り込みを弱める
    if (facU.uZen.value) {
      facU.uZen.value.set(c.sky[0][1]).convertSRGBToLinear();
      facU.uHor.value.set(c.sky[Math.min(2, c.sky.length - 1)][1]).convertSRGBToLinear();
      facU.uRefl.value = m === "night" ? 0.45 : 1;
    }
    scene.fog.color.setHex(c.fog);
    scene.fog.near = c.near;
    scene.fog.far = c.far;
    lights.hemi.color.setHex(c.hemi[0]);
    lights.hemi.groundColor.setHex(c.hemi[1]);
    lights.hemi.intensity = c.hemi[2];
    lights.sun.color.setHex(c.sun[0]);
    lights.sun.intensity = c.sun[1];
    lights.sun.position.set(...c.sun[2]);
    const sd = new THREE.Vector3(...c.sun[2]).normalize();
    lights.sun.userData.dir = [sd.x, sd.y, sd.z];
    Pretty.time();
    if (mats) {
      mats.bld.emissiveIntensity = c.glow;
      for (const f of mats.fac) f.emissiveIntensity = c.win;
    }
    kitU.uWin.value = c.win;
    if (ground) ground.material.color.setHex(c.ground);
    photoTint = c.photo;
    scene.traverse((o) => o.isMesh && o.material && (o.material.isMeshBasicMaterial || o.material.isMeshLambertMaterial) && o.material.map && o.userData.photo && o.material.color.setHex(c.photo));
    // 実物の建物の写真の壁: 影の所を暗くする割合(夜は月あかりだけなので、ほとんど暗くしない)
    photoShadeU.value = timeMode === "night" ? 0.12 : timeMode === "dusk" ? 0.3 : 0.42;
    groundSkyU.value = GROUND_SKY[timeMode].slice();
    groundNearU.value = GROUND_NEAR[timeMode].slice();
    // 地面の航空写真も、壁の写真と同じ割合で暗くする
    for (const m of photos.values()) m.material.color.copy(photoGroundColor());
    const sel = $("ct-tod");
    if (sel) sel.value = timeMode;
  }
  let photoTint = 0xffffff;

  // 地面: 自分のまわり1.6km四方を、標高にそった網にする(200m動いたら作り直す)
  let groundAt = null;
  function updateGround(p) {
    const THREE = T();
    if (groundAt && Math.hypot(p.x - groundAt[0], p.z - groundAt[1]) < 200) return;
    groundAt = [p.x, p.z];
    const S = 1600, N = 64;
    const geo = new THREE.PlaneGeometry(S, S, N, N);
    geo.rotateX(-Math.PI / 2);
    const a = geo.attributes.position;
    for (let i = 0; i < a.count; i++) {
      const x = a.getX(i) + p.x, z = a.getZ(i) + p.z;
      a.setXYZ(i, x, Terrain.h0(x, z) - 0.12, z);
    }
    geo.computeVertexNormals();
    ground.geometry.dispose();
    ground.geometry = geo;
    ground.rotation.x = 0;
    ground.position.set(0, 0, 0);
    ground.receiveShadow = true;
  }

  function init3D() {
    const THREE = T();
    lampInit();
    const el = $("ct-view");
    renderer = new THREE.WebGLRenderer({ antialias: true, alpha: true, powerPreference: "high-performance" }); // alpha: ストリートビューの上に、乗り手だけを重ねて描くため
    renderer.setPixelRatio(Math.min(2, window.devicePixelRatio || 1));
    renderer.outputEncoding = THREE.sRGBEncoding;
    // 明るい所が白く飛ばず、影がしまる(映画のフィルムに近い色の出し方)
    renderer.toneMapping = THREE.ACESFilmicToneMapping;
    renderer.toneMappingExposure = 1.25;
    orbitInit(renderer.domElement);
    el.appendChild(renderer.domElement);
    Pretty.init();
    scene = new THREE.Scene();
    scene.fog = new THREE.Fog(0x6a4a66, 120, 620);
    lights.hemi = new THREE.HemisphereLight(0xaab4ff, 0x3a3038, 0.85);
    lights.sun = new THREE.DirectionalLight(0xffb070, 0.9);
    scene.add(lights.hemi, lights.sun, lights.sun.target);
    lights.hemi.layers.enable(1); // 1番の層 = ストリートビューに重ねる物(自分とライバル)
    lights.sun.layers.enable(1);
    // 街灯の計算を組み込む印(光らない点のライト。lampU の説明を見る)。夕方と夜だけ見える物にする(setTime)
    lights.lamp = new THREE.PointLight(0, 0, 1);
    lights.lamp.visible = false;
    lights.lamp.layers.enableAll();
    scene.add(lights.lamp);
    // 影(PCだけ。自分のまわり140m四方に、建物・木・電柱・自転車の影を落とす)
    if (innerWidth >= 900) {
      renderer.shadowMap.enabled = true;
      renderer.shadowMap.type = THREE.PCFSoftShadowMap;
      const sh = lights.sun.shadow;
      lights.sun.castShadow = true;
      // 4096点で160m四方(1点 約4cm)。前方を広く取るよう、中心は乗り手の少し先に置く(下の光の追従で)
      sh.mapSize.set(4096, 4096);
      Object.assign(sh.camera, { left: -80, right: 80, top: 80, bottom: -80, near: 1, far: 500 });
      sh.bias = -0.0008;
      sh.normalBias = 0.04;
    }
    camera = new THREE.PerspectiveCamera(60, 1, 0.3, 1400);
    // 目のあらい網(1目25m)なので、上の写真の地面より数cm高くなる所があり、そこだけ黒いしみに見えていた。描く順番の奥へ下げて、写真を必ず上に見せる
    ground = new THREE.Mesh(new THREE.PlaneGeometry(4000, 4000), Land.maskMat(Xing.holeMat(new THREE.MeshLambertMaterial({ color: 0x23272b, polygonOffset: true, polygonOffsetFactor: 14, polygonOffsetUnits: 30 }))));
    ground.renderOrder = 2; // 写真の地面よりもあと(ほとんど隠れている)
    ground.rotation.x = -Math.PI / 2;
    scene.add(ground);
    // 金属や塗装(ガレージのバイク)に空が映り込むように、周りの景色を作る
    try {
      const cv = document.createElement("canvas");
      cv.width = 64;
      cv.height = 32;
      const x = cv.getContext("2d"), gr = x.createLinearGradient(0, 0, 0, 32);
      gr.addColorStop(0, "#9cc4ee");
      gr.addColorStop(0.48, "#e8eef4");
      gr.addColorStop(0.52, "#7a7c80");
      gr.addColorStop(1, "#3a3c40");
      x.fillStyle = gr;
      x.fillRect(0, 0, 64, 32);
      const et = new THREE.CanvasTexture(cv);
      et.mapping = THREE.EquirectangularReflectionMapping;
      et.encoding = THREE.sRGBEncoding;
      const pm = new THREE.PMREMGenerator(renderer);
      scene.environment = pm.fromEquirectangular(et).texture;
      pm.dispose();
    } catch (e) {}
    buildMats();
    if (!WD) Kit.init();
    for (const m of [mats.bld, mats.pcol]) popMat(m);
    for (const m of mats.fac) facMat(m);
    setTime(timeMode);
    const resize = () => {
      const w = el.clientWidth, h = el.clientHeight;
      if (!w || !h) return;
      renderer.setSize(w, h);
      camera.aspect = w / Math.max(1, h);
      camera.updateProjectionMatrix();
    };
    window.addEventListener("resize", resize);
    resize();
  }
  // ゴールの門: 道をまたぐアーチと、市松もようの幕・「GOAL」。ゴールの線の少し手前(8m)に立てる。
  // 柱は、走る幅の外に立てる。場所と向きは、乗り手が走る線(riderPos)で決める: 道の線(at)は、角の近くでは走る線からずれて向きも違うので、
  // 角の近くに立てると、柱が走る所に立ってしまう(レースのゴールは、道の終わりより手前 = 角の近くにもなる)
  let goalG = null;
  const goalEnds = () => {
    const al = Math.max(0, goalLen() - 8), r = Roads.ride(al);
    const c = r ? (r.W || 4) / 2 - 0.9 : 0, h = Math.max(5, (r ? r.W : 5) + 1.2) / 2; // 柱の横の位置(乗り手の side と同じ数え方): まん中 c、左右へ h ずつ
    return [riderPos(al, c - h), riderPos(al, c + h)];
  };
  const goalSig = () => goalEnds().map((q) => q.x.toFixed(1) + "," + q.z.toFixed(1) + "," + H(q.x, q.z).toFixed(1)).join("/");
  function buildGoal() {
    const THREE = T();
    if (goalG) {
      scene.remove(goalG);
      goalG.traverse((o) => {
        if (!o.isMesh) return;
        o.geometry.dispose();
        for (const m of Array.isArray(o.material) ? o.material : [o.material]) m.map && m.map.dispose(), m.dispose();
      });
      goalG = null;
    }
    const [pa, pb] = goalEnds();
    const W = Math.max(3, Math.hypot(pb.x - pa.x, pb.z - pa.z));
    const g = new THREE.Group();
    g.userData.sig = goalSig();
    const post = new THREE.MeshStandardMaterial({ color: 0xe8e8ec, metalness: 0.6, roughness: 0.3 });
    const cv = document.createElement("canvas");
    cv.width = 1024;
    cv.height = 128;
    const c = cv.getContext("2d");
    for (let y = 0; y < 4; y++) for (let x = 0; x < 32; x++) ((c.fillStyle = (x + y) % 2 ? "#111" : "#fff"), c.fillRect(x * 32, y * 32, 32, 32));
    c.fillStyle = "#d8302a";
    c.fillRect(352, 0, 320, 128);
    c.fillStyle = "#fff";
    c.font = "900 96px sans-serif";
    c.textAlign = "center";
    c.textBaseline = "middle";
    c.fillText("GOAL", 512, 68);
    const tex = new THREE.CanvasTexture(cv);
    tex.encoding = THREE.sRGBEncoding;
    const banner = new THREE.Mesh(new THREE.BoxGeometry(0.12, 0.9, W), [new THREE.MeshBasicMaterial({ map: tex }), new THREE.MeshBasicMaterial({ map: tex }), post, post, post, post]);
    banner.position.y = 4.6;
    g.add(banner);
    for (const sz of [-1, 1]) {
      const q = new THREE.Mesh(new THREE.CylinderGeometry(0.12, 0.14, 5.1, 12), post);
      q.position.set(0, 2.55, (sz * W) / 2);
      const base = new THREE.Mesh(new THREE.BoxGeometry(0.7, 0.3, 0.7), new THREE.MeshLambertMaterial({ color: 0x2a2c30 }));
      base.position.set(0, 0.15, (sz * W) / 2);
      g.add(q, base);
    }
    // 路面のゴールライン
    const line = new THREE.Mesh(new THREE.PlaneGeometry(0.9, W), new THREE.MeshBasicMaterial({ map: tex }));
    line.rotation.x = -Math.PI / 2;
    line.position.y = 0.09;
    g.add(line);
    const x = (pa.x + pb.x) / 2, z = (pa.z + pb.z) / 2;
    g.position.set(x, H(x, z), z);
    g.rotation.y = Math.atan2(pb.x - pa.x, pb.z - pa.z);
    g.traverse((o) => o.isMesh && (o.castShadow = true));
    scene.add(g);
    goalG = g;
  }
  function buildRouteStrip() {
    const THREE = T(), geo = Strip.init();
    routeStrip = new THREE.Mesh(geo, new THREE.MeshBasicMaterial({ color: 0x35d6ff, transparent: true, opacity: 0.5, side: THREE.DoubleSide, forceSinglePass: true, depthWrite: false, polygonOffset: true, polygonOffsetFactor: -3, polygonOffsetUnits: -6 }));
    scene.add(routeStrip);
    // ゴールの門
    const g = at(goalLen());
    const gate = new THREE.Mesh(new THREE.TorusGeometry(5, 0.35, 8, 24, Math.PI), new THREE.MeshBasicMaterial({ color: 0xffc44d }));
    gate.position.set(g.x, H(g.x, g.z), g.z);
    gate.rotation.y = -Math.atan2(g.tz, g.tx) + Math.PI / 2;
    scene.add(gate);
  }

  // ---------- ゲームの進行 ----------
  const KMH = 3.6;
  function start(opts) {
    const THREE = T();
    const prof = (typeof Store !== "undefined" && Store.profile) || {};
    const bikeKg = (prof.useGarage && prof.bikeKg) || 9;
    sim = {
      t: 0, along: 0, v: 0, rAlong: 0, rV: 0, pedal: false, brake: false, sprint: false, auto: !!opts.auto, speedX: 1,
      stamina: 1, mass: (prof.weightKg || 70) + bikeKg, rivalV: opts.rivalKmh / KMH, done: false, paused: false, cad: 0,
      ride: { startedAt: 1700000000000 + Math.floor(Math.random() * 1e6), distance: 0, last: { t: 0 } },
      camPos: null,
    };
    sim.ride.last.t = sim.ride.startedAt;
    me = makeBiker(0xff8a1f, 0x1b2f6b);
    rival = makeBiker(0xd22b3a, 0x161616);
    scene.add(me.g, rival.g);
    const foe = Battle.foeOf(Battle.state(sim.ride));
    rival.g.add(nameTag(foe.name, "#ff4455"));
    GB = garageBikers(me, rival, !!opts.race);
    for (const b of [me, rival]) b.g.traverse((o) => o.isMesh && (o.castShadow = true));
    // レース・モード(js/race.js): ハンドル操作・ほかの選手・アイテム・ブーストレーン。オフなら何もしない
    runOut = opts.race && route.length > 600 ? RUN_OUT : 0;
    if (typeof Race !== "undefined") Race.start(raceCtx, !!opts.race);
    if (typeof Post !== "undefined" && Post.motionReady) Post.motionReady(raceOn());
    if (typeof MonsterArt !== "undefined") MonsterArt.load();
    Battle.deal(sim.ride);
    if (WD) {
      // 異世界のコース: 地図・建物・写真は読まない。溶岩の海・道・岩を、ここで一度に作る
      ground.visible = false;
      ground.userData.noWarm = true; // 使わないので、描く準備もしない
      World.build({ scene });
      // 遠くの火山まで描く(街は 1.4km まで。ここは物が少ないので、遠くまで描いても軽い)
      camera.far = 6000;
      camera.updateProjectionMatrix();
    } else {
      buildRouteStrip();
      wantTiles(0);
      Xing.sync(0);
      photoStyle();
      wantPhotos(0);
      Plateau.want(0);
      Roads.want(0);
    }
    buildGoal();
    // 車・人・電車の形と、あとから出てくる物の見本は、待っている間に作っておく(走り出してから作ると、その瞬間に引っかかる)
    if (!WD) Traffic._tpl(), Trains.prep(), Warm.sample([...Crowd.samples(), ...Land.samples(), ...Roads.samples()]);
    hudDuel();
    // 最初の街が出るまで待つ(長くても40秒。出なければ道の線だけで走り出す)。異世界のコースは、もうできているので待たない
    sim.paused = true;
    const wait = $("ct-wait");
    wait.hidden = WD;
    const t0 = Date.now();
    const iv = setInterval(() => {
      const g3 = $("ct-google") && $("ct-google").checked && !SV.on();
      const ok = WD || ([...tiles.values()].some((t) => t.state === "ok") && Plateau.ready() && (!g3 || G3.ready()));
      const sec = Math.round((Date.now() - t0) / 1000);
      wait.querySelector("small").textContent = `${sec}秒${g3 && !G3.ready() ? ` ・Googleの3Dを読み込み中(${G3.models()}個)` : ""}${lastErr ? " ・地図サーバー: " + lastErr + "(やり直し中)" : ""}`;
      if (ok || sec >= (g3 ? 75 : 40)) {
        clearInterval(iv);
        wait.hidden = true;
        sim.paused = false;
        if (raceOn()) say("レース、スタートの列についた。信号を見ろ");
        else {
          ticker(`ライディング・デュエル、アクセラレーション! 相手は${foe.name}`, "you");
          if (typeof DuelLines !== "undefined") sayLine(DuelLines.accel());
        }
        if (!ok) ticker("街を読めていません。道の線だけで走ります", "opp");
      }
    }, 300);
    running = true;
    Pace.reset();
    Res.start();
    loop();
  }

  function physics(dt) {
    const s = sim;
    // レース・モード: 自分もライバルもほかの選手も、同じ走りの式(js/race.js)で進む。ライバルの位置は Race.step が決める
    if (raceOn()) {
      Race.drive(s, dt);
      s.t += dt;
      return;
    }
    const want = s.auto || s.pedal;
    if (s.sprint && s.stamina > 0.02 && want) s.stamina = Math.max(0, s.stamina - dt / 14);
    else s.stamina = Math.min(1, s.stamina + dt / 45);
    const P = s.brake ? 0 : want ? (s.sprint && s.stamina > 0.02 ? 620 : s.auto && !s.pedal ? 150 : 270) : 0;
    const v = Math.max(s.v, 1.2);
    // 勾配: 上りは重力が後ろへ、下りは前へ(sin ≒ 勾配/100)
    s.grade = Terrain.grade(s.along);
    let F = P / v - 0.5 * 1.2 * 0.32 * s.v * s.v - 0.005 * s.mass * 9.81 * (s.v > 0.05 ? 1 : 0) - s.mass * 9.81 * (s.grade / 100);
    if (s.brake) F -= s.mass * 4;
    if (raceOn()) F += Race.accel(s, dt) * s.mass; // レース: ダッシュ・スリップストリーム・ふらつき
    // 曲がり角では、曲がれる速さまで自動で落とす(角の半径から決めた速さに、手前からゆっくりブレーキ。角を出たら、こいで加速)
    const turn = cornerV(s.along, s.dodge || 0);
    // 信号: 主人公とライバルは信号待ちをしない(赤でもそのまま進む。信号は街の車と人だけが守る)
    const vsig = 99;
    const vmax = Math.min(turn, vsig);
    s.v = Math.max(0, s.v + (F / s.mass) * dt);
    if (s.v > vmax) s.v = Math.max(vmax, s.v - 4 * dt);
    s.waiting = vsig === 0 && s.v < 0.3;
    s.along = Math.min(route.length, s.along + s.v * dt);
    s.power = P;
    // ライバル: 決めたペースを中心に、少し速くなったり遅くなったりする
    const rmax = cornerV(s.rAlong, 1.1);
    // ライバルも、上りでは遅く・下りでは速く(1%で約7%)
    const rg = Terrain.grade(s.rAlong);
    const target = Math.min(rmax, s.rivalV * Math.max(0.45, Math.min(1.3, 1 - rg * 0.07)) * (1 + 0.09 * Math.sin(s.t / 37) + 0.05 * Math.sin(s.t / 11 + 2)));
    s.rV += Math.max(-4, Math.min(0.55, target - s.rV)) * Math.min(1, dt * 1.2);
    if (s.rV > rmax) s.rV = Math.max(rmax, s.rV - 4 * dt); // 角の手前では、自分と同じようにブレーキ
    // ライバルも信号待ちはしない
    s.rAlong = Math.min(route.length, s.rAlong + s.rV * dt);
    s.t += dt;
  }

  function stepDuel() {
    const s = sim;
    s.ride.distance = s.along;
    s.ride.last.t = s.ride.startedAt + s.t * 1000;
    const ev = Battle.step(s.ride, s.rivalV);
    // 逆転チャンスの区間: 走りに合わせて予告の色・ゲージ・鼓動を画面の縁に出す(×5以上は文字だけ)
    if (typeof Cinema !== "undefined" && Cinema.chance) Cinema.chance(Battle.chanceTick(s.ride, s.rivalV), { fast: s.speedX > 2, clean: $("ct-hud").classList.contains("clean"), sound: !!($("ct-bgm") && $("ct-bgm").checked), say: sayLine, ticker });
    if (!ev) return;
    const names = { you: "YOU", opp: ev.foe ? ev.foe.name : "相手" };
    for (const line of turnLines(ev, names)) ticker(line[0], line[1]);
    hudDuel(ev);
    // 早送り(×5以上)のときは、演出を出さずに文だけ流す
    Bgm.heat(Battle.state(s.ride).you.lp <= 3000 || goalLen() - s.along < 1000);
    if (s.speedX > 2) return;
    Mons.act(ev); // 攻撃したモンスターが、街の中でも相手へ突っこむ
    // ふつうのターンは、画面の右上に小さな盤面を出して、1手ずつ動かして見せる
    const sc = ev.drama ? ev.drama.score : 0;
    const big = typeof Cinema !== "undefined" && sc >= 7 && (s.t - (s.cineT || -99) > 45 || (ev.chance && ev.chance.stage === "climax"));
    if (!big && typeof Board !== "undefined" && ev.before && !(typeof Cinema !== "undefined" && Cinema.busy())) {
      try {
        Board.play(ev, names);
      } catch (e) {}
    }
    if (!big) duelVoice(ev);
    // 見せ場だけ、走りを止めて全画面の演出を入れる
    if (big) {
      try {
        const ok = Cinema.play(ev, (c) => say(c.line, c.vside || c.side, c.tone), () => (s.paused = false));
        if (ok) (s.paused = true), (s.cineT = s.t), setTimeout(() => (s.paused = false), 16000);
      } catch (e) {
        s.paused = false;
      }
    }
  }
  // 1ターンの出来事を、短い文にする
  function turnLines(ev, names) {
    const out = [];
    const who = (sd) => names[sd] || "";
    for (const st of ev.steps) {
      const sd = st.side || ev.side;
      if (st.t === "newfoe") out.push([`新たなライバル ${st.foe.name}(${st.foe.deckName})`, "opp"]);
      else if (st.t === "summon") out.push([`${who(sd)}: ${st.mon.name} を${st.how === "synchro" ? "シンクロ召喚" : st.how === "ace" ? "エース召喚" : st.how === "legend" ? "伝説召喚" : st.how === "baton" ? "バトン召喚" : "召喚"} ATK${st.mon.atk}`, sd]);
      else if (st.t === "spell") out.push([`${who(sd)}: ${st.card.name} 発動`, sd]);
      else if (st.t === "attack") out.push([`${who(sd)}: ${st.mon.name} の攻撃${st.dmg ? ` −${st.dmg}` : ""}`, sd]);
      else if (st.t === "burn") out.push([`${who(sd === "you" ? "opp" : "you")} に効果ダメージ −${st.dmg}`, sd]);
      else if (st.t === "destroy") out.push([`${st.mon.name} 破壊`, sd]);
      else if (st.t === "chain") out.push([Battle.chainText ? Battle.chainText(st) : `チェーン${st.links.length}!`, sd]);
      else if (st.t === "win") out.push([st.side === "you" ? `${st.foe} を撃破!` : "ライフがゼロに…", st.side]);
      else if ((st.t === "effect" || st.t === "info") && st.text) out.push([st.text, sd]);
    }
    // 5行まで。多い時も、伝説の封印・伝説の召喚の行は落とさない(順番はそのまま)
    if (out.length <= 5) return out;
    const big = (l) => /伝説|🔓/.test(l[0]), imp = out.filter(big), rest = out.filter((l) => !big(l)).slice(0, Math.max(0, 5 - imp.length));
    return out.filter((l) => imp.includes(l) || rest.includes(l)).slice(0, 5);
  }
  function ticker(text, side) {
    const el = $("ct-ticker");
    if (!el) return;
    el.insertAdjacentHTML("beforeend", `<div class="ct-line ${side || ""}">${esc(text)}</div>`);
    while (el.children.length > 5) el.firstElementChild.remove();
  }
  // 声: 設定してあればAIの声(アプリ本体と同じ音声パック)、なければ端末の読み上げ
  function say(text, side = "you", tone = "") {
    if (!text || !$("ct-voice") || !$("ct-voice").checked) return;
    const tts = () => {
      if (!window.speechSynthesis) return;
      try {
        speechSynthesis.cancel();
        const u = new SpeechSynthesisUtterance(text);
        u.lang = "ja-JP";
        u.rate = 1.15;
        u.pitch = side === "opp" ? 0.7 : 0.9;
        speechSynthesis.speak(u);
      } catch (e) {}
    };
    try {
      if (typeof AIVoice !== "undefined" && AIVoice.enabled() && AIVoice.say(text, { side, tone, fallback: tts })) return;
    } catch (e) {}
    tts();
  }
  const sayLine = (l) => l && say(l[0], l[1], l[2]);
  const sfx = (name, delay) => typeof Cinema !== "undefined" && $("ct-bgm") && $("ct-bgm").checked && Cinema.sfx(name, delay);
  // 1ターンで、いちばんの見せ場を一言だけ話す。効果音も鳴らす
  function duelVoice(ev) {
    if (typeof DuelLines === "undefined") return;
    const DL = DuelLines;
    let best = null, pri = 0;
    const put = (p, l) => p > pri && ((pri = p), (best = l));
    for (const st of ev.steps) {
      const sd = st.side || ev.side;
      if (st.t === "win") put(9, st.side === "you" ? DL.ko(st.foe) : DL.lifeZero()), sfx("shine");
      else if (st.t === "summon" && (st.how === "synchro" || st.how === "ace")) put(8, st.how === "ace" ? DL.aceCall(st.mon.name, sd) : DL.synchroCall(st.mon.name, sd)), sfx("riser"), sfx("shine", 0.5);
      else if (st.t === "chain" && st.links.length >= 2) put(6, DL.chain(st.links.length, sd)), sfx("clink");
      else if (st.t === "attack") put(st.target ? 4 : 5, DL.attack(st.mon.name, sd, !st.target)), sfx("hit", 0.2);
      else if (st.t === "burn") put(4, DL.burn(sd)), sfx("stab");
      else if (st.t === "spell" && sd === "you") put(3, DL.activate(st.card.name)), sfx("whoosh");
      else if (st.t === "summon") put(2, DL.summonCry(st.mon.name, sd)), sfx("whoosh");
    }
    if (!best && ev.side === "you") best = DL.myDraw();
    sayLine(best);
  }

  // ---------- バトルBGM(その場で音を作って鳴らす。オリジナルの曲。曲のデータと鳴らし方は js/bgm.js) ----------
  const Bgm = CityBgm;
  // 走る音(風・タイヤ・フリーホイールなど)も「BGM・効果音」に合わせて出す・止める
  const rideSound = (on) => typeof RideAudio !== "undefined" && (on ? RideAudio.start(Bgm.ctx()) : RideAudio.stop());
  function hudDuel() {
    const b = Battle.state(sim.ride);
    const foe = Battle.foeOf(b);
    const pct = (lp) => Math.max(0, Math.min(100, (lp / Battle.LP0) * 100));
    $("ct-lp").innerHTML = `
      <div class="ct-lpb you"><span>YOU</span><b>${b.you.lp}</b><i><u style="width:${pct(b.you.lp)}%"></u></i></div>
      <div class="ct-turn">TURN ${b.turn}<small>${b.wins || 0}勝 ${b.losses || 0}敗</small></div>
      <div class="ct-lpb opp"><span>${esc(foe.name)}</span><b>${b.opp.lp}</b><i><u style="width:${pct(b.opp.lp)}%"></u></i></div>`;
    const hand = b.you.hand.slice(0, 5).map((k) => Battle.cardOf(k));
    $("ct-hand").innerHTML = hand.map((c) => `<span class="ct-card ${c.kind}">${c.icon || ""}<small>${esc(c.name)}</small></span>`).join("");
  }
  function hud() {
    const s = sim;
    if ((s.mapT = (s.mapT || 0) + 1) % 10 === 1) hudMap();
    if (G3.on() && (s.credT = (s.credT || 0) + 1) % 8 === 1) $("ct-gm-cred").textContent = G3.credits();
    $("ct-speed").textContent = (s.v * KMH).toFixed(0);
    if ((s.whereT = (s.whereT || 0) + 1) % 6 === 1) whereAmI();
    const gr = Terrain.grade(s.along);
    $("ct-power").textContent = `${s.power || 0} W`;
    const ge = $("ct-grade");
    ge.textContent = Terrain.ok() ? `${gr >= 0 ? "▲" : "▼"} ${Math.abs(gr).toFixed(1)}%` : "";
    ge.className = "ct-grade " + (gr > 2 ? "up" : gr < -2 ? "down" : "");
    $("ct-remain").textContent = `ゴールまで ${(Math.max(0, goalLen() - s.along) / 1000).toFixed(2)} km`;
    const gap = s.along - s.rAlong;
    const el = $("ct-gap");
    el.textContent = Math.abs(gap) < 1 ? "ライバルと並走" : gap > 0 ? `リード +${gap.toFixed(0)} m` : `ビハインド ${gap.toFixed(0)} m`;
    el.className = "ct-gap " + (gap >= 0 ? "lead" : "behind");
    $("ct-stam").style.width = (s.stamina * 100).toFixed(0) + "%";
    const m = Math.floor(s.t / 60), sec = Math.floor(s.t % 60);
    $("ct-time").textContent = `${m}:${String(sec).padStart(2, "0")}`;
    drawMini();
  }
  // 右上の地図: 地図アプリ風(淡い色の地図・青いルート・青い現在地)。＋−やホイールで拡大縮小、「全体」でルート全体
  // 左下のつまみを引っぱると大きさを自由に変えられる(端末ごとに覚える)。中を引っぱると地図を動かせる(◎で自分の位置へ戻る)
  let miniZ = 16.2, miniFit = false;
  let miniPan = [0, 0], miniLastZ = 16.2; // 動かした量(メルカトルの0〜1の座標)と、最後に描いたときの拡大の段
  let miniSize = null, miniBig = false; // 利用者が決めた大きさ{w,h}(CSSのpx)。null なら標準の大きさ
  const MINI_KEY = "city_minimap_size";
  try {
    const v = JSON.parse(localStorage.getItem(MINI_KEY) || "null");
    if (v && v.w > 0 && v.h > 0) miniSize = { w: +v.w, h: +v.h };
  } catch (e) {}
  // 大きさの範囲: ボタンが収まる最小から、画面のほとんど(下のこぐボタンにはかからない)まで
  function miniLimits() {
    const box = $("ct-mapbox"), top = box ? box.getBoundingClientRect().top : 70, VW = window.innerWidth;
    let w1 = VW - 16;
    // 広い画面では、左上の設定の欄(やめる等)にはかぶせない。狭い画面(スマホ)は横いっぱいまで
    const op = document.querySelector("#ct-hud .ct-opts"), or = op && op.offsetParent ? op.getBoundingClientRect() : null;
    if (VW >= 700 && or && or.width > 0 && VW - or.right - 16 >= VW * 0.5) w1 = VW - or.right - 16;
    // 下は、こぐボタンや手札にかからないところまで(かなり下にあるときだけ。そうでなければ画面の下から96px)
    let bot = window.innerHeight - 96;
    for (const id of ["ct-hand", "ct-ctrl"]) {
      const el = id === "ct-ctrl" ? document.querySelector("#ct-hud .ct-ctrl") : $(id), r = el && el.offsetParent ? el.getBoundingClientRect() : null;
      if (r && r.height > 0 && r.top - 8 > top + 200) bot = Math.min(bot, r.top - 8);
    }
    return { w0: 130, h0: 130, w1: Math.max(130, w1), h1: Math.max(130, bot - Math.max(0, top)) };
  }
  function miniApply() {
    const cv = $("ct-mini");
    if (!cv) return;
    const L = miniLimits();
    let sz = miniSize;
    if (miniBig) sz = { w: Math.min(L.w1, 720), h: Math.min(L.h1, 560) };
    if (sz) {
      cv.style.width = Math.round(Math.max(L.w0, Math.min(L.w1, sz.w))) + "px";
      cv.style.height = Math.round(Math.max(L.h0, Math.min(L.h1, sz.h))) + "px";
    } else cv.style.width = cv.style.height = "";
    $("ct-mapbox").classList.toggle("big", miniBig);
    // 縦に長くしたときは、下の実況(ティッカー)がこぐボタンに重なるので隠す
    $("ct-mapbox").classList.toggle("tall", cv.getBoundingClientRect().height > window.innerHeight * 0.42);
    if (sim && route) drawMini();
  }
  function miniSave() {
    try {
      if (miniSize) localStorage.setItem(MINI_KEY, JSON.stringify({ w: Math.round(miniSize.w), h: Math.round(miniSize.h) }));
      else localStorage.removeItem(MINI_KEY);
    } catch (e) {}
  }
  function miniRecenter() {
    miniPan = [0, 0];
    $("ct-mz-me").hidden = true;
    if (sim && route) drawMini();
  }
  const mapImgs = new Map();
  function mapTile(z, x, y) {
    const key = z + "/" + x + "/" + y;
    let im = mapImgs.get(key);
    if (!im) {
      im = new Image();
      im.crossOrigin = "anonymous";
      im.src = `https://cyberjapandata.gsi.go.jp/xyz/pale/${key}.png`;
      mapImgs.set(key, im);
      if (mapImgs.size > 260) mapImgs.delete(mapImgs.keys().next().value);
    }
    return im.complete && im.naturalWidth ? im : null;
  }
  const merc = (lat, lon) => [(lon + 180) / 360, (1 - Math.asinh(Math.tan((lat * Math.PI) / 180)) / Math.PI) / 2];
  function miniZoom(d) {
    if (miniFit && route && route.fitZ) miniZ = route.fitZ;
    miniFit = false;
    miniZ = Math.max(11, Math.min(18.6, miniZ + d));
    if (sim && route) drawMini();
  }
  // 地図の上での指・マウス: 引っぱると動かす、2本指でつまむと拡大縮小、動かさずに離すと大きい地図と切りかえ
  function miniPointers() {
    const cv = $("ct-mini"), grip = $("ct-mgrip"), pts = new Map();
    let moved = false, pinch0 = 0;
    cv.addEventListener("pointerdown", (e) => {
      if (e.button) return;
      pts.set(e.pointerId, [e.clientX, e.clientY]);
      if (pts.size === 1) moved = false;
      if (pts.size === 2) {
        const [a, b] = [...pts.values()];
        pinch0 = Math.hypot(a[0] - b[0], a[1] - b[1]);
        moved = true;
      }
      try {
        cv.setPointerCapture(e.pointerId);
      } catch (er) {}
    });
    cv.addEventListener("pointermove", (e) => {
      const q = pts.get(e.pointerId);
      if (!q) return;
      const dx = e.clientX - q[0], dy = e.clientY - q[1];
      if (pts.size >= 2) {
        q[0] = e.clientX;
        q[1] = e.clientY;
        const [a, b] = [...pts.values()], d = Math.hypot(a[0] - b[0], a[1] - b[1]);
        if (pinch0 > 0 && d > 0 && Math.abs(Math.log2(d / pinch0)) > 0.02) miniZoom(Math.log2(d / pinch0)), (pinch0 = d);
        return;
      }
      if (!moved && Math.hypot(dx, dy) < 6) return; // 少しのぶれはタップのまま
      moved = true;
      q[0] = e.clientX;
      q[1] = e.clientY;
      const n = 256 * 2 ** miniLastZ;
      miniPan[0] -= dx / n;
      miniPan[1] -= dy / n;
      $("ct-mz-me").hidden = false;
      if (sim && route) drawMini();
    });
    const up = (e) => {
      if (!pts.delete(e.pointerId)) return;
      if (e.type === "pointerup" && !moved && pts.size === 0) (miniBig = !miniBig), miniApply();
      if (pts.size < 2) pinch0 = 0;
    };
    cv.addEventListener("pointerup", up);
    cv.addEventListener("pointercancel", up);
    cv.addEventListener("wheel", (e) => (e.preventDefault(), miniZoom(e.deltaY < 0 ? 0.35 : -0.35)), { passive: false });
    // 左下のつまみ: 地図は右上にとめてあるので、左へ・下へ引っぱるほど大きくなる
    let g = null;
    grip.addEventListener("pointerdown", (e) => {
      e.preventDefault();
      e.stopPropagation();
      const r = cv.getBoundingClientRect();
      g = { id: e.pointerId, x: e.clientX, y: e.clientY, w: r.width, h: r.height };
      try {
        grip.setPointerCapture(e.pointerId);
      } catch (er) {}
    });
    grip.addEventListener("pointermove", (e) => {
      if (!g || e.pointerId !== g.id) return;
      const L = miniLimits();
      miniBig = false;
      miniSize = { w: Math.max(L.w0, Math.min(L.w1, g.w + (g.x - e.clientX))), h: Math.max(L.h0, Math.min(L.h1, g.h + (e.clientY - g.y))) };
      miniApply();
    });
    const gUp = (e) => {
      if (!g || e.pointerId !== g.id) return;
      g = null;
      miniSave();
    };
    grip.addEventListener("pointerup", gUp);
    grip.addEventListener("pointercancel", gUp);
    // つまみをダブルクリックすると標準の大きさへ戻す
    grip.addEventListener("dblclick", () => ((miniSize = null), (miniBig = false), miniSave(), miniApply()));
    window.addEventListener("resize", miniApply);
    miniApply();
  }
  function drawMini() {
    const cv = $("ct-mini");
    // 画面の細かさそのまま(4Kでもにじまない)。ただし描く面は一辺4096pxまで
    const dpr = Math.max(1, Math.min(window.devicePixelRatio || 1, 4096 / Math.max(1, cv.clientWidth, cv.clientHeight)));
    const cw = Math.round(cv.clientWidth * dpr) || 200, ch = Math.round(cv.clientHeight * dpr) || 200;
    if (cv.width !== cw || cv.height !== ch) (cv.width = cw), (cv.height = ch);
    const c = cv.getContext("2d"), W = cw, H = ch;
    const ll = (x, z) => merc(route.lat0 - z / route.kz, route.lon0 + x / route.kx);
    if (!route.mxy) {
      route.mxy = route.xy.map(([x, z]) => ll(x, z));
      let x0 = 9, x1 = -9, y0 = 9, y1 = -9;
      for (const [x, y] of route.mxy) (x0 = Math.min(x0, x)), (x1 = Math.max(x1, x)), (y0 = Math.min(y0, y)), (y1 = Math.max(y1, y));
      route.mbox = { x0, x1, y0, y1 };
    }
    const p = at(sim.along);
    // 自分とライバルの印・進む向きの扇は、実際に走っている線(角を丸めた線)の上に置く(折れ線のままだと、角で数mとぶ)
    const pm = riderPos(sim.along, sim.dodge || 0);
    let cx, cy, z;
    if (miniFit) {
      const b = route.mbox;
      z = Math.min(17, Math.log2(Math.min((W / dpr - 36) / Math.max(1e-9, (b.x1 - b.x0) * 256), (H / dpr - 36) / Math.max(1e-9, (b.y1 - b.y0) * 256))));
      route.fitZ = z;
      cx = (b.x0 + b.x1) / 2;
      cy = (b.y0 + b.y1) / 2;
    } else {
      [cx, cy] = ll(pm.x, pm.z);
      z = miniZ;
    }
    cx += miniPan[0];
    cy += miniPan[1];
    miniLastZ = z;
    const Z = Math.max(5, Math.min(18, Math.ceil(z - 0.15))), n = 2 ** Z * 256, k = 2 ** (z - Z) * dpr;
    const x0 = cx * n - W / 2 / k, y0 = cy * n - H / 2 / k;
    // 異世界のコース: 地図の絵は読まない(実際の場所ではない)。暗い地に、道の線だけを描く
    const wm = WD ? World.def().mini : null;
    c.fillStyle = wm ? wm.bg : "#f2efe9";
    c.fillRect(0, 0, W, H);
    if (!wm)
      for (let tx = Math.floor(x0 / 256); tx <= Math.floor((x0 + W / k) / 256); tx++)
        for (let ty = Math.floor(y0 / 256); ty <= Math.floor((y0 + H / k) / 256); ty++) {
          const im = mapTile(Z, tx, ty);
          if (im) c.drawImage(im, (tx * 256 - x0) * k, (ty * 256 - y0) * k, 256 * k + 0.5, 256 * k + 0.5);
        }
    const M = ([mx, my]) => [(mx * n - x0) * k, (my * n - y0) * k];
    const toPx = (x, zz) => M(ll(x, zz));
    // ルート: 白いふち+青。走り終えたところは灰色
    let done = 0;
    while (done < route.cum.length - 1 && route.cum[done + 1] < sim.along) done++;
    const line = (i0, i1, w, col, extra) => {
      c.strokeStyle = col;
      c.lineWidth = w * dpr;
      c.beginPath();
      for (let i = i0; i <= i1; i++) {
        const [qx, qy] = M(route.mxy[i]);
        if (i === i0) c.moveTo(qx, qy);
        else c.lineTo(qx, qy);
      }
      if (extra) c.lineTo(extra[0], extra[1]);
      c.stroke();
    };
    c.lineCap = c.lineJoin = "round";
    const me = toPx(pm.x, pm.z), last = route.mxy.length - 1;
    line(0, last, 7.5, wm ? wm.edge : "#ffffff");
    line(0, last, 5, wm ? wm.road : "#4285f4");
    line(0, done, 5, wm ? wm.done : "#9aa7b8", me);
    // ゴールの赤いピン(レースは、ゴールの線の所。道の終わりより手前)
    const gq = runOut ? at(goalLen()) : null;
    const [gx, gy] = gq ? toPx(gq.x, gq.z) : M(route.mxy[last]);
    c.fillStyle = "#ea4335";
    c.strokeStyle = "#fff";
    c.lineWidth = 1.5 * dpr;
    c.beginPath();
    c.arc(gx, gy - 11 * dpr, 6.5 * dpr, Math.PI * 0.85, Math.PI * 0.15);
    c.lineTo(gx, gy);
    c.closePath();
    c.fill();
    c.stroke();
    c.fillStyle = "#fff";
    c.beginPath();
    c.arc(gx, gy - 11 * dpr, 2.3 * dpr, 0, Math.PI * 2);
    c.fill();
    // レース・モードのほかの選手(ジャージの色の小さな丸)
    if (raceOn())
      Race.dots((x, z, col) => {
        const [ax, ay] = toPx(x, z);
        c.fillStyle = col;
        c.beginPath();
        c.arc(ax, ay, 3.6 * dpr, 0, Math.PI * 2);
        c.fill();
      });
    // ライバル(赤い丸)
    const r = riderPos(sim.rAlong, 1.1), [rx, ry] = toPx(r.x, r.z);
    c.fillStyle = "#ff4455";
    c.lineWidth = 2 * dpr;
    c.beginPath();
    c.arc(rx, ry, 5 * dpr, 0, Math.PI * 2);
    c.fill();
    c.stroke();
    // 自分: 青い丸と、進む向きの扇
    const ang = Math.atan2(pm.tz, pm.tx);
    const gr = c.createRadialGradient(me[0], me[1], 0, me[0], me[1], 34 * dpr);
    gr.addColorStop(0, "rgba(66,133,244,0.55)");
    gr.addColorStop(1, "rgba(66,133,244,0)");
    c.fillStyle = gr;
    c.beginPath();
    c.moveTo(me[0], me[1]);
    c.arc(me[0], me[1], 34 * dpr, ang - 0.5, ang + 0.5);
    c.closePath();
    c.fill();
    c.fillStyle = "#4285f4";
    c.strokeStyle = "#fff";
    c.lineWidth = 2.5 * dpr;
    c.beginPath();
    c.arc(me[0], me[1], 7 * dpr, 0, Math.PI * 2);
    c.fill();
    c.stroke();
    // 縮尺
    const lat = route.lat0 - p.z / route.kz;
    const mpp = (40075016 * Math.cos((lat * Math.PI) / 180)) / (256 * 2 ** z); // 画面1pxあたりのm
    let bar = 50;
    for (const v of [20, 50, 100, 200, 500, 1000, 2000, 5000]) if (v / mpp <= 70) bar = v;
    const bw = (bar / mpp) * dpr;
    c.fillStyle = "rgba(255,255,255,0.85)";
    // 左下はつまみがあるので、縮尺はその右に置く
    c.fillRect(36 * dpr, H - 18 * dpr, bw + 8 * dpr, 14 * dpr);
    c.fillStyle = "#444";
    c.fillRect(40 * dpr, H - 8 * dpr, bw, 1.5 * dpr);
    c.font = `${9 * dpr}px sans-serif`;
    c.fillText(bar >= 1000 ? bar / 1000 + "km" : bar + "m", 40 * dpr, H - 10 * dpr);
    if (wm) return;
    c.fillStyle = "rgba(255,255,255,0.85)";
    c.fillRect(W - 50 * dpr, H - 13 * dpr, 50 * dpr, 13 * dpr);
    c.fillStyle = "#555";
    c.fillText("地理院地図", W - 47 * dpr, H - 3.5 * dpr);
  }

  // ---------- カメラが壁にめりこまないように ----------
  // 乗り手の頭から、カメラを置きたい所へ線をのばし、建物(PLATEAU・OSMの建物)やアンダーパスの擁壁に当たったら、
  // その手前へカメラを寄せる(狭い道の「すぐ後ろ」で、カメラが建物の壁の中に入って、画面が壁の裏側になるのを防ぐ)。
  // 毎コマ使うので軽くする:
  //  ・当てる形は、作るときに印をつけた物(mark)だけ。怪物・木・粒・乗り手・人や車・写真の重ね描きは入れない
  //  ・0.5秒ごと(か20m進んだら)に、近くの形だけを選んでおく
  //  ・形ごとに三角形を、その形の座標の8mのマス目(上から見て)に分けておく(初めて近づいたときに1回。1コマに約2万個ずつ)
  //  ・線が通るマスの三角形だけを調べる。毎コマ、新しい物は作らない
  const CamHit = (() => {
    const CELL = 8, NEAR_R = 70, all = new Set(), idx = new WeakMap(), near = [];
    let nearN = 0, refT = 9, rx = 1e9, rz = 1e9, stamp = 1;
    // 形に印をつける(重ね描きの部品 InstancedMesh は入れない)
    function mark(m) {
      if (m && m.isMesh && !m.isInstancedMesh) all.add(m);
      return m;
    }
    // 0 = 場面に入っていない、1 = 入っているが隠れている、2 = 見えている
    function stateOf(o) {
      let vis = true;
      for (; o; o = o.parent) {
        if (o === scene) return vis ? 2 : 1;
        if (!o.visible) vis = false;
      }
      return 0;
    }
    // 三角形のマス目を、少しずつ作る(lim 個まで)。できたら true
    function build(g, lim) {
      let e = idx.get(g);
      const pos = g.attributes.position;
      if (!pos || pos.isInterleavedBufferAttribute || pos.itemSize !== 3 || pos.normalized) return null;
      const ix = g.index ? g.index.array : null, n = Math.floor((ix ? ix.length : pos.count) / 3);
      if (!e) idx.set(g, (e = { cells: new Map(), i: 0, n, seen: null, done: false }));
      if (e.done) return e;
      const P = pos.array, end = Math.min(n, e.i + lim);
      for (let t = e.i; t < end; t++) {
        const a = (ix ? ix[t * 3] : t * 3) * 3, b = (ix ? ix[t * 3 + 1] : t * 3 + 1) * 3, c = (ix ? ix[t * 3 + 2] : t * 3 + 2) * 3;
        const x0 = Math.floor(Math.min(P[a], P[b], P[c]) / CELL), x1 = Math.floor(Math.max(P[a], P[b], P[c]) / CELL);
        const z0 = Math.floor(Math.min(P[a + 2], P[b + 2], P[c + 2]) / CELL), z1 = Math.floor(Math.max(P[a + 2], P[b + 2], P[c + 2]) / CELL);
        if (x1 - x0 > 40 || z1 - z0 > 40) continue; // とても大きい面(地面のような物)は入れない
        for (let x = x0; x <= x1; x++)
          for (let z = z0; z <= z1; z++) {
            const k = (x + 32768) * 65536 + (z + 32768);
            let l = e.cells.get(k);
            if (!l) e.cells.set(k, (l = []));
            l.push(t);
          }
      }
      e.i = end;
      if (end >= n) (e.done = true), (e.seen = new Uint32Array(n));
      return e;
    }
    // 近くの形を選び直す。形ごとの「世界の座標 → 形の座標」の行列も、ここで出しておく(建物は動かないので)
    function refresh(px, pz) {
      const THREE = T();
      nearN = 0;
      for (const m of all) {
        const st = stateOf(m);
        if (st === 0) {
          if (m.userData.camSeen) all.delete(m); // 一度場面に入って、はずされた物(捨てた区画など)
          continue;
        }
        m.userData.camSeen = true;
        if (st !== 2 || !m.geometry) continue;
        const g = m.geometry;
        if (!g.boundingSphere) g.computeBoundingSphere();
        const bs = g.boundingSphere, me = m.matrixWorld.elements;
        // 立ち上がる途中(高さを縮めてある)の形は入れない(形の座標が引きのばされて、調べるマスがとても多くなる)
        const sx = Math.hypot(me[0], me[1], me[2]), sy = Math.hypot(me[4], me[5], me[6]), sz = Math.hypot(me[8], me[9], me[10]);
        if (Math.min(sx, sy, sz) < 0.95 || Math.max(sx, sy, sz) > 1.05) continue;
        const cx = me[0] * bs.center.x + me[4] * bs.center.y + me[8] * bs.center.z + me[12];
        const cz = me[2] * bs.center.x + me[6] * bs.center.y + me[10] * bs.center.z + me[14];
        if (Math.hypot(cx - px, cz - pz) > bs.radius + NEAR_R) continue;
        let r = near[nearN];
        if (!r) near.push((r = { m: null, g: null, inv: new THREE.Matrix4() }));
        (r.m = m), (r.g = g), r.inv.copy(m.matrixWorld).invert();
        nearN++;
      }
      (rx = px), (rz = pz), (refT = 0);
    }
    // 毎コマ: 選び直し(ときどき)と、マス目作り(少しずつ)
    function update(px, pz, dt) {
      if ((refT += dt) > 0.5 || Math.hypot(px - rx, pz - rz) > 20) refresh(px, pz);
      let lim = 20000 * Math.min(1, 60 / Rate.hz());
      for (let i = 0; i < nearN && lim > 0; i++) {
        const e = idx.get(near[i].g);
        if (e && e.done) continue;
        const before = e ? e.i : 0, e2 = build(near[i].g, lim);
        if (e2) lim -= e2.i - before;
      }
    }
    // 世界の座標の a → b の線が、印のついた形に最初に当たる所(0〜1)。当たらなければ 1
    function cast(ax, ay, az, bx, by, bz) {
      let best = 1;
      for (let i = 0; i < nearN; i++) {
        const r = near[i], e = idx.get(r.g);
        if (!e || !e.done) continue;
        const M = r.inv.elements;
        const ox = M[0] * ax + M[4] * ay + M[8] * az + M[12], oy = M[1] * ax + M[5] * ay + M[9] * az + M[13], oz = M[2] * ax + M[6] * ay + M[10] * az + M[14];
        const ex = M[0] * bx + M[4] * by + M[8] * bz + M[12], ey = M[1] * bx + M[5] * by + M[9] * bz + M[13], ez = M[2] * bx + M[6] * by + M[10] * bz + M[14];
        const dx = ex - ox, dy = ey - oy, dz = ez - oz;
        // 形を囲む球に、線が届かなければ飛ばす
        const bs = r.g.boundingSphere, L2 = dx * dx + dy * dy + dz * dz || 1e-9;
        const u = Math.max(0, Math.min(1, ((bs.center.x - ox) * dx + (bs.center.y - oy) * dy + (bs.center.z - oz) * dz) / L2));
        const qx = ox + dx * u - bs.center.x, qy = oy + dy * u - bs.center.y, qz = oz + dz * u - bs.center.z;
        if (qx * qx + qy * qy + qz * qz > bs.radius * bs.radius) continue;
        const P = r.g.attributes.position.array, ix = r.g.index ? r.g.index.array : null, seen = e.seen, sn = ++stamp;
        const gx0 = Math.floor(Math.min(ox, ex) / CELL), gx1 = Math.floor(Math.max(ox, ex) / CELL);
        const gz0 = Math.floor(Math.min(oz, ez) / CELL), gz1 = Math.floor(Math.max(oz, ez) / CELL);
        if (!((gx1 - gx0 + 1) * (gz1 - gz0 + 1) <= 400)) continue; // 念のため(線がとても長いとき・行列がおかしいとき)
        for (let gx = gx0; gx <= gx1; gx++)
          for (let gz = gz0; gz <= gz1; gz++) {
            const l = e.cells.get((gx + 32768) * 65536 + (gz + 32768));
            if (!l) continue;
            for (let j = 0; j < l.length; j++) {
              const t = l[j];
              if (seen[t] === sn) continue;
              seen[t] = sn;
              const a = (ix ? ix[t * 3] : t * 3) * 3, b = (ix ? ix[t * 3 + 1] : t * 3 + 1) * 3, c = (ix ? ix[t * 3 + 2] : t * 3 + 2) * 3;
              // 線と三角形の交わり(Möller–Trumbore。裏表どちらからでも当たる)
              const e1x = P[b] - P[a], e1y = P[b + 1] - P[a + 1], e1z = P[b + 2] - P[a + 2];
              const e2x = P[c] - P[a], e2y = P[c + 1] - P[a + 1], e2z = P[c + 2] - P[a + 2];
              const px = dy * e2z - dz * e2y, py = dz * e2x - dx * e2z, pz = dx * e2y - dy * e2x;
              const det = e1x * px + e1y * py + e1z * pz;
              if (det > -1e-9 && det < 1e-9) continue;
              const iv = 1 / det, tx = ox - P[a], ty = oy - P[a + 1], tz = oz - P[a + 2];
              const uu = (tx * px + ty * py + tz * pz) * iv;
              if (uu < 0 || uu > 1) continue;
              const qx2 = ty * e1z - tz * e1y, qy2 = tz * e1x - tx * e1z, qz2 = tx * e1y - ty * e1x;
              const vv = (dx * qx2 + dy * qy2 + dz * qz2) * iv;
              if (vv < 0 || uu + vv > 1) continue;
              const tt = (e2x * qx2 + e2y * qy2 + e2z * qz2) * iv;
              if (tt > 0 && tt < best) best = tt;
            }
          }
      }
      return best;
    }
    // 頭(h)からカメラ(c)への線を、少し太くして(左右に sw m ずらした線も)調べる。
    // 当たったら、当たる所の margin m 手前までの割合(0〜1)。当たらなければ 1
    function clip(hx, hy, hz, cx, cy, cz, sx, sz, sw, margin) {
      let f = cast(hx, hy, hz, cx, cy, cz);
      f = Math.min(f, cast(hx, hy, hz, cx + sx * sw, cy, cz + sz * sw), cast(hx, hy, hz, cx - sx * sw, cy, cz - sz * sw));
      if (f >= 1) return 1;
      const L = Math.hypot(cx - hx, cy - hy, cz - hz) || 1;
      return Math.max(0, f - margin / L);
    }
    return { mark, update, clip, cast, info: () => nearN + "/" + all.size };
  })();
  // 走る位置(道の中心から左へ何m)。道幅の値は4mごと(Roads の STEP)なので、前後16mを三角形の重みでならす
  // (4mごとに段がついて横にピクッと動いたり、道幅が変わる所で急に横へ寄ったりしないように。3m寄るのに25mほどかける)
  function rideAt(along) {
    let sw = 0, so = 0, r = null, rd = 9;
    for (let i = Math.ceil((along - 16) / 4), i1 = Math.floor((along + 16) / 4); i <= i1; i++) {
      const q = Roads.ride(i * 4);
      if (!q) continue;
      const u = Math.abs(along - i * 4), w = 1 - u / 16;
      if (w <= 0) continue;
      (sw += w), (so += q.off * w);
      if (u < rd) (rd = u), (r = q);
    }
    if (!(sw > 0)) return rideGap(along);
    let off = so / sw;
    // アンダーパスの中は、ならしても擁壁の内側におさめる(Roads.ride と同じ範囲)
    const d = Xing.any() && Xing.dipOf(along);
    if (d) off = Math.max(d.lo + 3.2, Math.min(off, d.hi - 2.4));
    return { off, r };
  }
  // 道幅のデータが前後16mに無い所(交差点の中・広場・まだ読みこんでいない所)。前は中心線(0)へ一度に戻していたので、
  // 線が横へ何mも飛んで、角の建物の当たりを横切ることがあった。いちばん近い前と後ろの値から、離れるほど 0 へ寄せる(40mかけて)。
  // 16mの所では、ふつうの計算(三角形の重みでならす)とほぼ同じ値になるので、つなぎ目で線がとばない。r は null のまま(道の面の上ではない扱い)
  const GAP_FADE = 40, GAP_LOOK = 64;
  function rideGap(along) {
    let vs = 0, ws = 0;
    for (const sg of [-1, 1]) {
      // along から sg の向きに、いちばん近いデータ(4mごと)
      for (let i = sg < 0 ? Math.ceil((along - 16) / 4) : Math.floor((along + 16) / 4), n = 0; n < GAP_LOOK / 4; n++, i += sg) {
        const q = Roads.ride(i * 4);
        if (!q) continue;
        const dist = Math.max(16, Math.abs(along - i * 4));
        if (dist > GAP_LOOK) break;
        // 重み: 16m の所(つなぎ目)ではその側だけになるように、16m を越えた分の逆数
        const k = Math.max(0, 1 - (dist - 16) / GAP_FADE), w = 1 / (dist - 16 + 0.25);
        (vs += q.off * k * w), (ws += w);
        break;
      }
    }
    if (!(ws > 0)) return null;
    let off = vs / ws;
    const d = Xing.any() && Xing.dipOf(along);
    if (d) off = Math.max(d.lo + 3.2, Math.min(off, d.hi - 2.4));
    return { off, r: null };
  }
  // 角を曲がるときの、横向きの加速度の上限(m/s²): ゲームとして、ほぼそのままの速さで曲がる(半径5mの角で約30km/h)。本物の摩擦の限界よりずっと大きい値にしてある。
  // A_BRK: 角の手前で、ゆっくり速さを落とすときの減速(m/s²)
  // W_MAX: 向きを変える速さの上限(rad/s。約137度/秒)。Uターンに近い、小さく続けて曲がる所で、その場でくるっと回るように見えないように
  const A_LAT = 14, A_BRK = 4.5, W_MAX = 2.4;
  // side: 走る位置(車道の左端から約0.9m)から、さらに右へ何m
  // 位置は、角を丸めた線(atS)から横へずらした線の上。向きはその線の向き(前後0.5mの位置の差)、kr はその線の曲がり具合
  function riderPos(along, side) {
    const ro = rideAt(along), r = ro && ro.r, o = (ro ? ro.off : 0) - side;
    const p = lane(along, o);
    {
      const a = rideAt(along - 0.5), b = rideAt(along + 0.5);
      const q0 = lane(along - 0.5, (a ? a.off : 0) - side), q1 = lane(along + 0.5, (b ? b.off : 0) - side);
      const dx = q1.x - q0.x, dz = q1.z - q0.z, L = Math.hypot(dx, dz);
      if (L > 1e-3) (p.tx = dx / L), (p.tz = dz / L);
    }
    // 道の面(アスファルト)は地面より約6.5cm上に敷いてある。その面にタイヤを乗せる(地面の高さのままだとタイヤが沈む)
    return { x: p.x, z: p.z, y: H(p.x, p.z) + (r ? 0.068 : 0), tx: p.tx, tz: p.tz, kr: p.kr, up: r ? 1 : 0 };
  }
  // この先で、角を曲がれる速さまで落とすための上限の速さ(m/s)。
  // 角の手前 x m の所では、そこからゆっくりブレーキ(A_BRK)をかけて、角で v = √(A_LAT × 半径) になる速さ
  // 曲がり具合は、実際に走る線(riderPos と同じ: 走る位置のずれも、ならした rideAt の値)から測る(laneTurn):
  // 半径から決めた速さ √(A_LAT × 半径) と、向きを変える速さが W_MAX をこえない速さ(W_MAX ÷ ka)の、遅い方。
  // 調べる点は along 2mごとのます目にそろえて、その点で出せる速さを覚えておく(rideAt は少し重いので、毎回は測らない)。
  // 道の形(走る位置のずれ)はあとから届くので、変わった所の値は捨てる(rideChanged → cvForget)。
  // 多くなったら、しばらく使っていない値を捨てる(全部を一度に捨てると、次のコマで全員分を計算し直すことになり、そのコマが遅れる)
  let cvMemo = new Map(), cvOld = new Map();
  function cvForget(a0, a1) {
    for (const m of [cvMemo, cvOld])
      for (const k of m.keys()) {
        const g = Math.round(k / 128);
        if (g >= a0 && g <= a1) m.delete(k);
      }
  }
  function cornerVAt(g, side) {
    const key = g * 128 + Math.max(-60, Math.min(60, Math.round(side * 10)));
    let vc = cvMemo.get(key);
    if (vc !== undefined) return vc;
    vc = cvOld.get(key);
    if (vc === undefined) {
      const ro = rideAt(g), t = laneTurn(g, (ro ? ro.off : 0) - side, true);
      vc = t.kr < 0.004 && t.ka < 0.004 ? 99 : Math.min(Math.sqrt(A_LAT / Math.max(1e-3, t.kr)), W_MAX / Math.max(1e-3, t.ka));
    }
    if (cvMemo.size > 4000) (cvOld = cvMemo), (cvMemo = new Map());
    cvMemo.set(key, vc);
    return vc;
  }
  function cornerV(along, side) {
    let vm = 99;
    for (let g = Math.ceil(along / 2); g * 2 <= along + 48; g++) {
      const vc = cornerVAt(g * 2, side);
      if (vc < 99) vm = Math.min(vm, Math.sqrt(vc * vc + 2 * A_BRK * (g * 2 - along)));
    }
    return vm;
  }
  // o[k] を to へ、2段で追わせる(動き出しも止まりぎわも なめらか。w: 1段の速さ。およそ 2/w 秒おくれる)。
  // 1段だと、動き出しの1コマで いきなり最高の速さになる(スプリントで手と腰が、1コマに2cm 飛んで見えた)
  function ease2(o, k, to, w, dt) {
    const a = 1 - Math.exp(-dt * w), m = k + "A";
    o[m] = (o[m] || 0) + (to - (o[m] || 0)) * a;
    return (o[k] = (o[k] || 0) + (o[m] - (o[k] || 0)) * a);
  }
  // 角度 a と b の差(-π〜π。近い方の回り方)
  const angD = (a, b) => Math.atan2(Math.sin(a - b), Math.cos(a - b));
  // 角度のばね(ちょうど振動しない強さ: 行き過ぎず、すっと追いつく)。st = { a: 角度, w: 回る速さ }。
  // dt が大きいときは細かく刻む。大きく飛んだとき(場所を移したときなど)は、すぐ合わせる
  function angSpring(st, target, om, dt) {
    if (st.a == null || Math.abs(angD(target, st.a)) > 1.4 || dt > 0.5) return (st.a = target), (st.w = 0), st.a;
    for (let n = Math.max(1, Math.ceil(dt * 120)), h = dt / n; n > 0; n--) {
      const e = angD(target, st.a);
      st.w += (om * om * e - 2 * om * st.w) * h;
      st.a += st.w * h;
    }
    return st.a;
  }
  // P: レースで自由に走るときの場所と向き({ x, z, tx, tz, kr, road })。あれば、道の線の上ではなく、そこに置く
  function placeBiker(b, along, side, dt, v, pedaling, P) {
    const p = P ? { x: P.x, z: P.z, y: H(P.x, P.z) + (P.road ? 0.068 : 0), tx: P.tx, tz: P.tz, kr: P.kr, up: P.road ? 1 : 0 } : riderPos(along, side);
    // 実際のロードバイクらしい動き: コーナーでは速さと曲がり具合に合わせて車体を倒す、坂では前後に傾く、
    // 立ちこぎ(スプリント・きつい上り)では車体を左右に振る、下りの速い所は脚を止める、止まったら少し左へ傾けて足をつく
    const d = b.dyn || (b.dyn = { lean: 0, pitch: 0, ph: 0, cad: 0 });
    // 道の面(地面より6.8cm上)に乗る・おりるときの段は、0.1秒ほどで上り下りする(前は1コマで飛んだ。スタートの瞬間や、縁石をこえるたびに、自転車とカメラがガクッと動いた)
    d.up = d.up == null ? p.up : d.up + (p.up - d.up) * (1 - Math.exp(-dt * 22));
    p.y += 0.068 * (d.up - p.up);
    // 地面の高さの小さな段も、0.15秒ほどでならす(角で、いちばん近い道の線が入れかわる所など。前は1コマで 4cm 上下した)。
    // go: 本当の高さとの差。10cm をこえる変わり(コースへ戻る・やり直し)は、ならさない。
    // gk: 前のコマで段をならした。2コマ続けて変わるのは段ではなく坂の始まりなので、新しい速さ gv に合わせる(ならし続けると、坂の間ずっと沈む)
    if (dt > 0) {
      const e = d.gy == null ? 0 : p.y - d.gy - d.gv * dt, w = 20, k = Math.exp(-w * dt);
      if (d.gy == null || Math.abs(e) > 0.1) d.go = d.gs = d.gv = d.gk = 0;
      else if (Math.abs(e) > 0.004 + 20 * dt * dt && !d.gk) (d.go -= e), (d.gk = 1);
      else (d.gv = (p.y - d.gy) / dt), (d.gk = 0);
      d.gy = p.y;
      const m = (d.gs + w * d.go) * dt;
      (d.go = (d.go + m) * k), (d.gs = (d.gs - w * m) * k);
    }
    p.y += d.go || 0;
    b.g.position.set(p.x, p.y, p.z);
    // 向き: 走る線の向きに、ばねでなめらかに合わせる(線の向きはもうなめらかなので、遅れは0.1秒ほど)
    const yaw = angSpring(d.yaw || (d.yaw = {}), Math.atan2(p.tz, p.tx), 16, dt);
    const gr = Terrain.grade(along) / 100;
    // コーナーの傾き: tan(傾き) = v² × 曲がり具合 / g(右が正)。30度まで。止まっているときは左足をつく
    const cl = v < 0.4 ? -0.06 : Math.max(-0.52, Math.min(0.52, Math.atan((v * v * p.kr) / 9.8)));
    angSpring(d.cl || (d.cl = {}), cl, 7, dt);
    const coast = gr < -0.035 && v > 9.5;
    // b.cadO: レースの自分は、ギアから計算したケイデンス(rad/秒)で脚を回す(計器の数字と同じ)
    const cadW = !pedaling || coast ? 0 : b.cadO > 0 ? b.cadO : Math.max(5.5, Math.min(10.8, 3.2 + v * 0.62 - Math.max(0, gr) * 28)) * (b.sp ? 1.18 : 1);
    d.cad += (cadW - d.cad) * Math.min(1, dt * 3);
    d.ph += d.cad * dt;
    const stand = pedaling && (b.sp || gr > 0.055) ? 1 : 0;
    d.stand = (d.stand || 0) + (stand - (d.stand || 0)) * Math.min(1, dt * 4);
    // 立ちこぎの振り・ゆっくりのときのふらつきは、コーナーの傾きとは別にならして足す(打ち消し合わないように)
    // ガレージの3Dモデル(ownRock)のスプリントは、クランクの角度に合わせて View3D.poseAt で振るので、ここでは振らない
    // b.ownStand: レースのほかの選手(前もって作った姿勢)は、上りの立ちこぎも自分の姿勢で振るので、ここでは振らない
    let rock = 0;
    if (!(b.ownRock && (b.sp || b.ownStand))) rock += Math.sin(d.ph) * 0.085 * d.stand;
    if (v >= 0.4 && v < 3) rock += Math.sin(d.ph * 0.5) * 0.02;
    d.rk = (d.rk || 0) + (rock - (d.rk || 0)) * Math.min(1, dt * 5);
    d.lean = d.cl.a + d.rk;
    d.pitch += (Math.atan(gr) - d.pitch) * Math.min(1, dt * 4);
    b.g.rotation.order = "YXZ";
    b.g.rotation.y = -yaw - d.rk * 0.12 * d.stand;
    b.g.rotation.x = d.lean;
    b.g.rotation.z = d.pitch;
    // ハンドルを持つ位置(レース): 下ハンのときは、上半身を腰から前へ倒す(簡単な形の乗り手。ガレージの形の乗り手は GB.update が手と体を動かす)
    if (b.up) b.up.rotation.z = -0.2 * (b.grip || 0);
    b.pose(d.cad * dt, (v * dt) / 0.34);
    return p;
  }

  // 画面の書きかえの速さ(1秒に何回。60/90/120/144…)を、起動時に requestAnimationFrame の間隔から測る。
  // 120Hz の画面なら120コマを目指す(下の Res の判定や、影・映り込みを作り直す間隔に使う)
  const Rate = (() => {
    const KNOWN = [48, 50, 60, 72, 75, 90, 100, 120, 144, 165, 180, 240];
    let hz = 60, done = false, round = 0;
    const near = (raw) => KNOWN.reduce((best, k) => (Math.abs(k - raw) < Math.abs(best - raw) ? k : best), 60);
    function measure() {
      if (typeof requestAnimationFrame !== "function") return;
      const ts = [];
      const step = (t) => {
        ts.push(t);
        if (ts.length < 50) return requestAnimationFrame(step);
        // はじめの10コマは読み込みで乱れるので捨てて、間隔の真ん中の値を使う
        const gaps = [];
        for (let i = 11; i < ts.length; i++) gaps.push(ts[i] - ts[i - 1]);
        gaps.sort((x, y) => x - y);
        const raw = 1000 / Math.max(1, gaps[gaps.length >> 1]);
        // 45より遅いのは、画面ではなく端末が重いだけ(測れていない)なので、60のままにする
        if (raw >= 45) hz = done ? Math.max(hz, near(raw)) : near(raw);
        done = true;
        // 読み込みの間は遅めに測れることがあるので、少しあとでも測り直して、速いほうを使う
        if (++round < 4) setTimeout(measure, 2500);
      };
      requestAnimationFrame(step);
    }
    return {
      measure,
      hz: () => hz,
      done: () => done,
      near,
      // 走っている間に、もっと速い書きかえが続けて見えたら、そちらに直す(起動のときは読み込みで重く、遅めに測れてしまうことがある)
      seen(raw) {
        const k = near(raw);
        if (done && k > hz && Math.abs(raw - k) < k * 0.06) hz = k;
      },
      // どれだけ粗くしても、決まった遅い間隔のままのとき(窓を遅い画面へ移したなど): 画面の速さをそちらに直す(Res から)
      slower(raw) {
        const k = near(raw);
        if (k < hz && k >= 48 && Math.abs(raw - k) < k * 0.02) hz = k;
      },
      goal: () => hz, // 目標のコマ数(画面の書きかえと同じ。120Hzなら120コマ)
      // 影と映り込みは1秒に約30回作り直す(60Hzで2コマに1回、120Hzで4コマに1回。見え方は60Hzのときと同じ)
      every: () => Math.max(2, Math.round(hz / 30)),
    };
  })();

  // 1コマで進める時間。画面の書きかえの時刻(requestAnimationFrame が渡す時刻)から測る。
  // 前は、処理が始まった時刻で測っていた。始まりは、画面の書きかえから 0〜数ミリ秒ずれるので、コマ数が足りていても1コマに進む量がばらつき、
  // 道や縁石が細かくガタついて見えた(始まりが 0〜2ms ずれるだけで、カメラの進みは、真ん中で16%・大きいときは46%ばらついた)。
  // さらに、ふだんの間隔のちょうど整数倍に合わせる(時刻が粗いブラウザでも、進む量がそろう)。合わせた分のずれは ためておいて、少しずつ返す(時計は遅れも進みもしない)
  const Pace = (() => {
    const N = 48, gaps = new Float64Array(N), buf = new Float64Array(N);
    let last = null, n = 0, per = 0, gap = 0, err = 0, lost = 0, clk = null, lag = 0;
    // 画面の書きかえ1回ぶんの長さ(per。ミリ秒)を、最近の48コマから求める。
    // gap = ふだんの間隔(短いほうから4割の所の値)。重くて毎回2回ぶんかかっているときは per の2倍になるので、画面の速さ(Rate)の整数倍かどうかで見分ける
    function learn() {
      const m = Math.min(n, N);
      buf.fill(1e9).set(m < N ? gaps.subarray(0, m) : gaps);
      buf.sort();
      gap = buf[Math.floor(m * 0.4)];
      if (!(gap > 2 && gap < 60)) return void (per = gap = 0);
      Rate.seen(1000 / gap);
      const R = 1000 / Rate.hz(), P = Math.abs(gap - Math.max(1, Math.round(gap / R)) * R) < R * 0.1 ? R : gap;
      // 画面の速さが決まった値(60・120など)から少しずれていても時計がずれないよう、かかった時間の合計 ÷ 書きかえの回数 で確かめる
      let sum = 0, cnt = 0;
      for (let i = 0; i < m; i++) {
        const d = gaps[i], k = Math.max(1, Math.round(d / P));
        if (Math.abs(d - k * P) < P * 0.3) (sum += d), (cnt += k);
      }
      per = cnt >= 12 && Math.abs(sum / cnt - P) > P * 0.005 ? sum / cnt : P;
    }
    return {
      // 走り始め・止めたあと。次のコマは、間隔を測らない
      reset() {
        (last = null), (err = 0), (lost = 0);
      },
      step(t) {
        const t0 = performance.now();
        if (!(t > 0)) t = t0;
        const d = last == null ? 0 : t - last;
        last = t;
        lost = 0;
        lag = Math.max(0, t0 - t);
        if (!(d > 0.2)) return (clk = clk == null ? t : clk), 1 / Rate.hz();
        // ほかの画面を見ていたあとなど。時間は、いちばん長くて0.1秒ぶんだけ進める
        if (d > 250) return (clk = t), (err = 0), 0.1;
        gaps[n++ % N] = d;
        if (n >= 24 && n % 12 === 0) learn();
        let out = d;
        const k = Math.max(1, Math.round(d / (per || 1000 / Rate.hz())));
        lost = k - 1;
        if (per) {
          const q = k * per;
          if (Math.abs(d - q) < per * 0.3) {
            err += d - q;
            const c = Math.max(-0.04 * per, Math.min(0.04 * per, err * 0.1));
            err -= c;
            out = q + c;
          }
        }
        clk += out;
        return Math.min(0.1, out / 1000);
      },
      now: () => (clk == null ? performance.now() : clk), // いまのコマの時刻(ミリ秒。performance.now() と同じ数え方で、画面の書きかえにそろえてある)
      lag: () => lag, // 画面の書きかえから、このコマの処理が始まるまでの遅れ(ミリ秒)。長いときは、ほかの仕事(街を作るなど)が割りこんでいた
      lost: () => lost, // 直前のコマまでに、画面の書きかえに間に合わなかった回数(0 なら間に合った)
      per: () => per || 1000 / Rate.hz(), // 画面の書きかえ1回ぶんの長さ(ミリ秒)
      gap: () => gap || per || 1000 / Rate.hz(), // ふだんのコマの間隔(ミリ秒)
    };
  })();

  // 画面の細かさ(画素の倍率)を、端末の速さに合わせて決める。画面の書きかえに間に合わないコマ(コマ落ち)が続いたら少し粗くして、なめらかさを優先する。
  // 前は、目標の83%(120Hzなら100コマ)を下回るまで何もしなかったので、100〜114コマのまま止まると、1秒に6〜20回のコマ落ちがずっと続いた。
  // さらに、余裕があると4秒ごとに7%ずつ細かくしては、落ちて12%粗く戻す、を繰り返していた(変えるたびに絵の置き場を作り直すので、そこでも引っかかる)。
  // いまは、コマ落ちの割合で見る。落ちなくなる細かさまで一度に近づけて、そこで止める。細かくしてみるのは間をあけて1回ずつで、だめなら戻して、次はもっと長く待つ。
  // 決まった細かさは この端末に覚えておき、次のレースはそこから始める
  const Res = (() => {
    const KEY = "city_pr", top = () => Math.min(2, window.devicePixelRatio || 1), low = () => Math.min(1, top()); // 等倍より粗くはしない(ぼやけて見えるため)
    let pr = null, want = null, clk = 0, t = 0, n = 0, lost = 0, skip = 0;
    let good = 0, bad = 0, avg = 1, nw = 0, up = null, upAt = 0, wait = 45, seq = null, offAt = 0, off = 90, other = 0, nShadow = 0, nRefl = 0, id = "";
    const sizeId = () => (WD ? "world" : "city") + "|" + innerWidth + "x" + innerHeight + "|" + top();
    const load = () => {
      try {
        return JSON.parse(localStorage.getItem(KEY) || "{}") || {};
      } catch (e) {
        return {};
      }
    };
    function save() {
      const m = load();
      if (Math.abs((m[id] || 0) - pr) < 0.01) return;
      delete m[id];
      m[id] = +pr.toFixed(3);
      for (const k of Object.keys(m).slice(0, -8)) delete m[k]; // 覚えるのは、最近の8通りまで
      try {
        localStorage.setItem(KEY, JSON.stringify(m));
      } catch (e) {}
    }
    function go(v) {
      v = Math.max(low(), Math.min(top(), v));
      if (Math.abs(v - pr) < 0.01) return false;
      pr = want = v;
      skip = 0.5; // 変えた直後の乱れは数えない
      good = bad = nw = 0;
      return true;
    }
    // 1.2秒ごとの判定。r = 間に合った割合(1 = コマ落ちなし)、fps = 実際のコマ数
    function judge(r, fps) {
      const dn = low();
      // いちばん粗くしてもコマ数が足りないときは、まず本格的な映り込みをやめ、次に影をやめる(見た目が変わるので、本当に遅いときだけ)
      if (pr <= dn + 0.01 && fps < 42 && Refl.on()) {
        if (++nRefl >= 3) {
          Refl.set(false, true);
          if ($("ct-refl")) $("ct-refl").checked = false;
          ticker("動きを優先して、映り込みを軽くしました", "opp");
        }
        return;
      }
      if (pr <= dn + 0.01 && fps < 45 && renderer.shadowMap.enabled) {
        if (++nShadow >= 3) {
          renderer.shadowMap.enabled = false;
          lights.sun.castShadow = false;
          scene.traverse((o) => o.material && (Array.isArray(o.material) ? o.material.forEach((m) => (m.needsUpdate = true)) : (o.material.needsUpdate = true)));
        }
      } else nShadow = 0;
      good = r > 0.993 ? good + 1 : 0;
      bad = r < 0.96 ? bad + 1 : 0;
      avg = nw++ ? avg + (r - avg) * 0.3 : r; // この細かさにしてからの、間に合った割合のならし(約4秒)
      // 細かくしてみた直後: だめなら、すぐ前の細かさへ戻す。次に試すまでの間は、だめなたびに倍に(いちばん長くて6分)
      if (up) {
        if (r < 0.975 || (nw >= 3 && avg < 0.99)) {
          const b = up.from;
          (up = null), (wait = Math.min(360, wait * 2)), (upAt = clk + wait);
          return void go(b);
        }
        if (nw >= 4) (up = null), save();
        return;
      }
      // コマ落ちが、はっきり多い・2回続けて多い・少しだけれど長く続く(1秒に約1.5回より多い)
      if ((r < 0.86 || bad >= 2 || (nw >= 4 && avg < 0.988)) && clk >= offAt) {
        if (!seq) seq = { from: pr, r, fps, n: 0 };
        // 3回粗くしても、コマ落ちがほとんど減らない: 細かさのせいではないので、元の細かさに戻して、しばらく変えない(次は、その倍の間)
        if (seq.n >= 3 && r < seq.r + (1 - seq.r) * 0.3 && fps >= 48) {
          const b = seq.from;
          (seq = null), (offAt = upAt = clk + off), (off = Math.min(720, off * 2));
          Rate.slower(1000 / Pace.gap());
          return void go(b);
        }
        seq.n++;
        upAt = clk + wait;
        // 描く量は細かさの2乗。1コマの時間の92%に収まる細かさへ、一度に近づける
        return void go(pr * Math.max(0.6, Math.min(0.97, Math.sqrt(0.92 * r))));
      }
      if (good >= 3) {
        seq = null;
        if (pr < top() - 0.005 && clk >= upAt) {
          up = { from: pr };
          upAt = clk + 4;
          if (!go(pr * 1.05)) up = null;
        } else if (good === 5) save();
      }
    }
    return {
      // 走り始めるとき: 前に決まった細かさから始める
      start() {
        id = sizeId();
        pr = renderer.getPixelRatio();
        const v = load()[id];
        if (v > 0.5 && v < top() - 0.01) go(v);
        (up = seq = null), (wait = 45), (upAt = clk + 45), (offAt = 0), (off = 90), (t = n = lost = other = 0);
      },
      // 描き始める前に呼ぶ。描いたあとに変えると、描いた絵が消えて、そのコマだけ何も映らない
      apply() {
        if (want == null) return;
        renderer.setPixelRatio(want);
        want = null;
      },
      // 毎コマの終わりに呼ぶ。hold = 走り出す前(準備で重いので数えない)
      step(dt, hold) {
        clk += dt;
        if (pr == null) pr = renderer.getPixelRatio();
        if ((skip -= dt) > 0 || hold || document.hidden) return void ((t = 0), (n = 0), (lost = 0));
        (t += dt), n++;
        // コマの外の仕事(街を作るなど)が長くて遅れたコマは、細かさを変えても直らないので数えない(遅れは、あとの2コマにも残る)
        other = Perf.other > Pace.per() * 0.6 ? 3 : Math.max(0, other - 1);
        if (!other) lost += Math.min(4, Pace.lost());
        if (t < 1.2) return;
        const r = n / (n + lost), fps = n / t;
        t = n = lost = 0;
        if (id !== sizeId()) return void this.start(); // 窓の大きさが変わった
        judge(r, fps);
      },
      pr: () => pr,
      info: () => ({ pr, up: !!up, wait, upAt: +(upAt - clk).toFixed(1), off: Math.max(0, +(offAt - clk).toFixed(1)) }),
    };
  })();

  // 性能の記録: 1コマの中の、どの部分にどれだけ時間がかかったか(引っかかりの原因を探すため)
  const Perf = {
    t: 0, sum: {}, max: {}, n: 0, gaps: [], last: 0,
    usual: 0,
    busy: 0, // コマの外で動いた仕事(街を作るなど)の長さ。1コマごとに other へ移す
    other: 0,
    begin() {
      (this.other = this.busy), (this.busy = 0);
      const now = performance.now();
      if (this.last) {
        const gap = now - this.last;
        this.gaps.push(gap), this.gaps.length > 600 && this.gaps.shift();
        // ふだんの1コマの長さ: 短くなったらすぐ、長くなったら少しずつ合わせる(たまの遅いコマでは変わらない)
        this.usual = gap < this.usual ? gap : this.usual + (Math.min(1000, gap) - this.usual) * 0.05;
        // このアプリの処理以外で待った時間(画面に出すまでの待ち・ほかの仕事)
        this.span("描画待ち・その他", gap - (this.loopMs || 0));
      }
      this.t0 = this.last = this.t = now;
      this.n++;
    },
    lap(k) {
      const now = performance.now(), d = now - this.t;
      this.t = now;
      this.sum[k] = (this.sum[k] || 0) + d;
      if (d > (this.max[k] || 0)) this.max[k] = d;
    },
    // コマの外で動く仕事(街を作るなど)の長さ。main = 画面と同じ所で動いた仕事(その間は、次のコマを始められない)
    span(k, ms, main) {
      if (main) this.busy += ms;
      if (ms > (this.max[k] || 0)) this.max[k] = ms;
    },
    report() {
      const g = this.gaps.slice().sort((a, b) => a - b), q = (p) => g[Math.floor((g.length - 1) * p)] || 0;
      const top = Object.entries(this.max).sort((a, b) => b[1] - a[1]).slice(0, 5).map(([k, v]) => `${k} ${v.toFixed(0)}`);
      const avg = Object.entries(this.sum).sort((a, b) => b[1] - a[1]).slice(0, 4).map(([k, v]) => `${k} ${(v / Math.max(1, this.n)).toFixed(1)}`);
      const ms = g.length ? g.reduce((a, b) => a + b, 0) / g.length : 0; // 1コマの平均時間
      // work: そのうち、このアプリの処理(描く命令を出すまで)にかかった平均
      const work = Object.entries(this.sum).reduce((a, [k, v]) => a + (k === "描画待ち・その他" ? 0 : v), 0) / Math.max(1, this.n);
      // 遅いコマ: 画面の書きかえ1回に間に合わなかったコマ(1.5回ぶんより長くかかったコマ。120Hzなら12.5ms)
      const lim = 1500 / Rate.hz();
      const r = { fps: ms ? 1000 / ms : 0, ms, work, p50: q(0.5), p99: q(0.99), worst: q(1), slow: g.filter((x) => x > lim).length, n: g.length, top, avg };
      return r;
    },
    reset() {
      (this.sum = {}), (this.max = {}), (this.n = 0), (this.gaps = []);
    },
  };
  let setSVfn = null, starting = false;
  const orbit = { yaw: 0, pit: 0, down: false, hold: 0, x: 0, y: 0 };
  function orbitInit(el) {
    el.style.touchAction = "none";
    el.addEventListener("pointerdown", (e) => ((orbit.down = true), (orbit.x = e.clientX), (orbit.y = e.clientY), el.setPointerCapture && el.setPointerCapture(e.pointerId)));
    el.addEventListener("pointermove", (e) => {
      if (!orbit.down) return;
      orbit.yaw = Math.max(-Math.PI, Math.min(Math.PI, orbit.yaw + ((e.clientX - orbit.x) / Math.max(200, innerWidth)) * 4.5));
      orbit.pit = Math.max(-0.25, Math.min(0.9, orbit.pit + ((e.clientY - orbit.y) / Math.max(200, innerHeight)) * 2));
      (orbit.x = e.clientX), (orbit.y = e.clientY);
    });
    const up = () => ((orbit.down = false), (orbit.hold = performance.now() + 2500));
    el.addEventListener("pointerup", up);
    el.addEventListener("pointercancel", up);
  }
  // 視点。レースのページ(street.html)では、レースだけの視点(一人称 fp・ハンドル bar。js/race.js がカメラを置く)も選べる。
  // デュエルの視点を変えないよう、レースの視点は city_race_view に覚える(はじめはデュエルの視点を引きつぐ)
  const RACE_PAGE = typeof window !== "undefined" && window.CITY_MODE === "race";
  const VIEW_KEY = RACE_PAGE ? "city_race_view" : "city_view";
  const isFP = (v) => v === "fp" || v === "bar";
  let viewMode = "auto";
  try {
    viewMode = localStorage.getItem(VIEW_KEY) || (RACE_PAGE && localStorage.getItem("city_view")) || "auto";
  } catch (e) {}
  if (!RACE_PAGE && isFP(viewMode)) viewMode = "auto";
  // 後ろから見る視点のうち、最後に選んだもの(V キーで 後ろ → 一人称 → ハンドル → 後ろ と回すときに戻る先)
  let rearView = isFP(viewMode) ? "auto" : viewMode;
  function setView(v) {
    if (!v || (!RACE_PAGE && isFP(v))) return;
    viewMode = v;
    if (!isFP(v)) rearView = v;
    try {
      localStorage.setItem(VIEW_KEY, v);
    } catch (e) {}
    const sel = typeof document !== "undefined" && document.getElementById("ct-view-sel");
    if (sel && sel.value !== v) sel.value = v;
  }
  let camWant = null, camLook = null; // カメラを置きたい場所・見る所(毎コマ作り直さない)
  // 抜き去り演出に渡すもの(ゲッターなので、走るたびに作り直した sim や scene もそのまま届く)
  const otCtx = {
    get sim() { return sim; },
    get scene() { return scene; },
    get camera() { return camera; },
    get renderer() { return renderer; },
    get rival() { return rival; },
    get THREE() { return T(); },
    banner: (t, sec) => banner(t, sec),
    say: (l) => sayLine(l),
    sfx: (n, d, a) => sfx(n, d, a),
    $: (id) => $(id),
  };
  // レース・モード(js/race.js)に渡すもの(ゲッター)
  const raceOn = () => typeof Race !== "undefined" && Race.on();
  const raceCtx = {
    get sim() { return sim; },
    get scene() { return scene; },
    get camera() { return camera; },
    get me() { return me; },
    get rival() { return rival; },
    get THREE() { return T(); },
    get Roads() { return Roads; },
    get Traffic() { return Traffic; },
    get Trains() { return Trains; },
    get Terrain() { return Terrain; },
    otCtx,
    routeLen: () => goalLen(), // ゴールの線まで
    roadLen: () => route.length, // 道の終わりまで(ゴールの先の、流して走る区間を入れた長さ)
    foeName: () => Battle.foeOf(Battle.state(sim.ride)).name,
    riderPos: (a, sd) => riderPos(a, sd),
    placeBiker: (b, a, sd, dt, v, ped) => placeBiker(b, a, sd, dt, v, ped),
    makeBiker: (c1, c2) => makeBiker(c1, c2),
    // ほかの選手の、自分と同じ作りのモデル(Promise。作れなければ null)。d: { bike, kit, acc, frame, h, wt }
    cpuBike: (d) => CpuBike.make(d).catch((e) => (console.error(e), null)),
    // 視点(js/race.js の V キー・⚙ の中のボタン): いまの視点・切りかえる・後ろの視点のうち最後に選んだもの
    view: () => viewMode,
    setView: (v) => setView(v),
    rearView: () => rearView,
    nameTag: (t, c) => nameTag(t, c),
    cornerV: (a, sd) => cornerV(a, sd),
    banner: (t, sec) => banner(t, sec),
    ticker: (t, sd) => ticker(t, sd),
    audio: () => Bgm.ctx(),
    heat: (on) => Bgm.heat(on),
    grip: () => A_LAT,
    // 建物・塀: (x0,z0) から (x1,z1) へ進めるか(腰の高さの線を、左右に0.3mずらした線も調べる)。当たる所までの割合(0〜1)。当たらなければ 1
    wall: (x0, z0, x1, z1, sx, sz) => {
      if (WD) return World.wall(x0, z0, x1, z1); // 異世界のコース: 道の両側のガードレール
      const y = H(x0, z0) + 0.8;
      return CamHit.clip(x0, y, z0, x1, y, z1, sx, sz, 0.3, 0);
    },
    // 異世界のコース(js/world.js)を走っているときだけ: 区間(テーマ)と、置く仕掛け。実際の街なら null
    world: () => (WD ? World.race() : null),
    turnV: (a, sd) => cornerVAt(Math.round(a / 2) * 2, sd), // その場所の角を曲がれる速さ(手前のブレーキの分は入れない)
    // レースのやり直し: 時間・位置・ゴールの画面・音を、はじめの状態へ戻す(街やルートは、そのまま使う)
    restart: () => {
      Object.assign(sim, { t: 0, aft: 0, along: 0, v: 0, rAlong: 0, rV: 0, pedal: false, brake: false, sprint: false, stamina: 1, done: false, paused: false, cad: 0, camPos: null, tileT: 9 });
      Warm.again();
      $("ct-result").hidden = true;
      // 目印の「〇〇 付近」の知らせを、もう一度の走りでも出せるように戻す
      if (whereAmI.said) whereAmI.said.clear();
      for (const t of tiles.values()) for (const lm of (t.group && t.group.userData.info && t.group.userData.info.lms) || []) lm.said = false;
      Bgm.heat(false);
      if ($("ct-bgm").checked) Bgm.start(), rideSound(true);
    },
    $: (id) => $(id),
    // レースの補給所の係の人(街の人のモデル。用意できていなければ null)・昼か夜か
    person: (rnd, force) => Crowd.ped(rnd, force),
    fan: (rnd, force) => Crowd.fan(rnd, force),
    timeMode: () => timeMode,
    now: () => Pace.now() / 1000, // いまのコマの時刻(秒)。画面の書きかえにそろえてあるので、ゆれる・回る動きが細かくガタつかない
    // スタートの合図を始めてよいか: 描く準備(Warm)が済んで、走り始める所の道と建物が見えている(街で、道が出る前に走り出さないように)
    ready: () => Warm.idle() && (!!WD || [0, 50, 100].every((d) => { const p = at(sim.along + d); return Roads.shown(p.x, p.z) && (d > 50 || Plateau.shown(p.x, p.z)); })),
  };
  function loop(ts) {
    if (!running) return;
    raf = requestAnimationFrame(loop);
    const THREE = T();
    const real = Pace.step(ts); // このコマで進める時間(秒)。画面の書きかえに合わせる
    const s = sim;
    Perf.begin();
    if (!s.paused && !s.done) {
      const n = s.speedX;
      for (let i = 0; i < n; i++) {
        physics(real);
        // レース・モードでは、カードのデュエルは止める(画面をすっきりさせて、レースに集中する)
        if (raceOn()) Race.step(real);
        else stepDuel();
        if (s.paused) break;
      }
      if (s.along >= goalLen() - 0.5) finish();
      Perf.lap("対戦");
      if (!WD && (s.tileT = (s.tileT || 0) + real) > 1.5) (s.tileT = 0), wantTiles(s.along), Xing.sync(s.along), Roads.want(s.along), Plateau.want(s.along), G3.on() || wantPhotos(s.along);
    }
    // レース: ゴールのあとは、こがずに流して止まる(ほかの選手も、ゴールしてから流す)。時間・順位・入力は止まったまま
    else if (s.done && !s.paused && raceOn() && Race.after) Race.after(real);
    // ゴールの門は、近づいて 道の幅・走る線・地面の高さが分かったら、立て直す(はじめは遠くて、まだ分かっていないことがある。すぐ手前では動かさない)
    if (goalG && !WD && !s.done && (s.goalT = (s.goalT || 0) + real) > 1) {
      s.goalT = 0;
      const d = goalLen() - 8 - s.along;
      if (d > 40 && d < 700 && goalSig() !== goalG.userData.sig) buildGoal();
    }
    // 走るラインの帯: 道の形が届いて変わった所を、少しずつ敷き直す
    if (!WD) Strip.step(s.paused ? 8 : share(1.5));
    if (!WD && photoMore && !G3.on() && (s.phT = (s.phT || 0) + real) > 0.15) (s.phT = 0), wantPhotos(s.along);
    Perf.lap("街の予約");
    // 道の端の人をよける(なめらかに右へ寄って、また左へ戻る)
    // レース・モードでは、横の位置は自分のハンドル操作(js/race.js)
    if (raceOn()) Race.settle(s.paused ? 0 : real * s.speedX), (s.dodge = Race.side());
    else s.dodge = (s.dodge || 0) + (Traffic.dodge(s.along) - (s.dodge || 0)) * Math.min(1, real * s.speedX * 3);
    const p = placeBiker(me, s.along, s.dodge, real * s.speedX, s.v, (s.auto || s.pedal) && !s.brake && !s.paused && !s.done, raceOn() ? Race.pose() : null);
    placeBiker(rival, s.rAlong, raceOn() ? Race.rivalSide() : 1.1, real * s.speedX, s.rV, !s.paused);
    if (G3.on()) rival.g.position.y = G3.rivalY();
    const myPed = (s.auto || s.pedal) && !s.brake && !s.paused && !s.done;
    const mySp = myPed && s.sprint && s.stamina > 0.02;
    me.sp = mySp;
    // ライバルは、ゴール前500mか、ぐっと加速しているときにスプリント
    const rvSp = !s.paused && !s.done && (route.length - s.rAlong < 500 || s.rV > s.rivalV * 1.06);
    rival.sp = rvSp;
    if (GB) GB.update(real * s.speedX, myPed, s.paused ? 0 : s.v, !s.paused && !s.done, s.paused ? 0 : s.rV, mySp, rvSp);
    Mons.update(real * Math.min(4, s.speedX));
    Perf.lap("乗り手");
    // 異世界のコースには、車・人・電車・信号はない
    if (!WD) Traffic.update(real * s.speedX), Trains.update(s.paused ? 0 : real * s.speedX);
    Perf.lap("人と車");
    const sg = WD ? null : Signals.update(s.along, s.t + (s.aft || 0)); // (レース: ゴールのあとも、信号は進む。Traffic.update の s.aft)
    Perf.lap("信号");
    if (sg && sg.name && !s.done && sg.along - s.along < 70 && sg.along - s.along > 40 && sg.bannered !== true) (sg.bannered = true), banner(sg.name.replace(/交差点$/, "") + " 交差点", 2.2);
    if (s.waiting && !s.wasWaiting) banner("信号待ち", 1.6);
    s.wasWaiting = s.waiting;
    // 追いかけるカメラ(後ろ上から。速いほど少し引いて、視野を広げる)
    // 視点: 近く(すぐ後ろ)/上から(ドローンのように)/空から。Googleの3Dは空から撮った街なので、
    // 道のすぐ上から見ると溶けたように見える。「おまかせ」では、Googleの3Dのときだけ上から見る
    // 「すぐ後ろ」は、乗り手の肩ごしに近くから見る(3人称のゲームのような見え方)。
    // (一人称・ハンドルの視点では、後ろの視点も「すぐ後ろ」で動かし続ける。落車やゴールのあとは、こちらへ切りかわる)
    const vm = viewMode === "auto" || isFP(viewMode) ? "close" : viewMode;
    if (G3.on() && popU.uG3.value) popU.uG3.value.set(p.x, p.z, 585, 670);
    // レースの「すぐ後ろ」は、前より近く・低く・広い視野で(速さを感じる画角。近い分、広角でも自分は同じ大きさに映る)。
    // ダッシュ中は、少し引く(Race.camKick: 0〜1。自分が前へ飛び出して見える)
    const rcClose = raceOn() && vm === "close", rk = rcClose && Race.camKick ? Race.camKick() : 0;
    // カメラが使う速さ(s.cv): 本当の速さを 0.2秒ほどで追う。当たって急に遅くなった・ダッシュで急に速くなったときに、画角が1コマで何度も飛ばないように
    s.cv = s.cv == null ? s.v : s.cv + (s.v - s.cv) * (1 - Math.exp(-real * s.speedX * 5));
    const VW = { close: rcClose ? [3.5 + s.cv * 0.05 + rk * 0.9, 1.6 + s.cv * 0.015, 8, 0.45, 54] : [3.7 + s.v * 0.09, 1.75 + s.v * 0.02, 7, 0.45, 50], near: [6.5 + s.v * 0.18, 2.9 + s.v * 0.05, 9, 0, 58], high: [30, 26, 16, 0, 58], sky: [60, 75, 22, 0, 58] }[vm] || [6.5, 2.9, 9, 0, 58];
    s.vw = s.vw && s.vw.length === 5 ? s.vw : VW.slice();
    for (let i = 0; i < 5; i++) s.vw[i] += (VW[i] - s.vw[i]) * Math.min(1, real * 2.2); // 切り替えはなめらかに
    // 画面を引くと、乗り手のまわりを回って見られる。手を離して少したつと、後ろに戻る
    if (!orbit.down && performance.now() > orbit.hold) {
      const k = Math.min(1, real * 2.5);
      (orbit.yaw -= orbit.yaw * k), (orbit.pit -= orbit.pit * k);
    }
    // カメラの向き: 乗り手の向きに、ばねでなめらかについていく(角でカメラが急に振られない)。
    // 曲がり始めは、曲がる先を少しのぞきこむ(少し先の線の向きを3割まぜる)
    {
      const q = atS(s.along + 5 + s.cv * 0.7), hy = Math.atan2(p.tz, p.tx);
      const ty = hy + 0.3 * angD(Math.atan2(q.tz, q.tx), hy);
      if (!s.camPos) s.camYaw = s.camF = s.camW = s.camJ = s.camFv = s.camKp = s.cv = null; // 置き直し(やり直し・3Dの街に戻ったとき)
      angSpring(s.camYaw || (s.camYaw = {}), ty, vm === "close" ? 5 : 4, real * Math.max(1, s.speedX));
    }
    const cyx = Math.cos(s.camYaw.a), cyz = Math.sin(s.camYaw.a);
    const oy = orbit.yaw, cs = Math.cos(oy), sn = Math.sin(oy);
    const bx = -(cyx * cs - cyz * sn), bz = -(cyx * sn + cyz * cs); // 後ろ向きを、回した分だけ回す
    const back = s.vw[0], up = Math.max(0.5, s.vw[1] + back * Math.tan(orbit.pit)), side = s.vw[3] * Math.max(0, 1 - Math.abs(oy) * 2);
    const want = (camWant || (camWant = new THREE.Vector3())).set(p.x + bx * back + cyz * side, p.y + up, p.z + bz * back - cyx * side);
    // 壁: 後ろから追う視点(すぐ後ろ・近く)では、置きたい所が建物や擁壁の向こうなら、乗り手の頭から見て
    // 当たる所の少し手前へ寄せ、寄せた分だけ少し上げる(上から肩ごしに見る)。寄せた所へも、ふだんのばねで動く
    const hx = p.x, hy = p.y + 1.45, hz = p.z, chase = vm === "close" || vm === "near";
    let pullIn = false, camHi = false;
    if (chase || raceOn()) CamHit.update(p.x, p.z, real); // レースでは、建物にぶつかる判定にも使う
    if (chase) {
      const f = CamHit.clip(hx, hy, hz, want.x, want.y, want.z, cyz, -cyx, 0.3, 0.35);
      if (f < 1) {
        const g = Math.max(0.12, f);
        want.set(hx + (want.x - hx) * g, hy + (want.y - hy) * g + (1 - g) * 0.8, hz + (want.z - hz) * g);
        pullIn = true;
        // レース(自由に走れる): 道の外・歩道・建物のすぐそばでは、壁よけでカメラが頭まで寄ってしまい、自分の自転車が画面から消える。
        // 後ろへ 2m 引けないときは、まず斜め後ろ・横(左右 30〜90度)で 2.6m 引ける所をさがして、そこから追う(0.25秒ごとに見直す)。
        // どこにもなければ、自分の真上に近い所(後ろへは引ける分だけ・最大 1.2m。上 3.4m)から見下ろす。
        // 行ったり来たりしないように、真後ろへ戻すのは 2.6m 引けるようになってから
        if (raceOn() && g * back < (s.camBlk ? 2.6 : 2)) {
          s.camBlk = true;
          const rot = (a) => [bx * Math.cos(a) - bz * Math.sin(a), bx * Math.sin(a) + bz * Math.cos(a)];
          if (!(s.camAltT > s.t) || s.camAltT - s.t > 1) {
            s.camAltT = s.t + 0.25;
            const sg = s.camAlt < 0 ? -1 : 1;
            s.camAlt = null;
            for (const a of [0.55, 1.05, 1.55]) {
              for (const k of [sg, -sg]) {
                const [rx, rz] = rot(a * k);
                if (CamHit.clip(hx, hy, hz, p.x + rx * back, p.y + up, p.z + rz * back, rz, -rx, 0.3, 0.35) * back >= 2.6) {
                  s.camAlt = a * k;
                  break;
                }
              }
              if (s.camAlt != null) break;
            }
          }
          if (s.camAlt != null) {
            const [rx, rz] = rot(s.camAlt);
            want.set(p.x + rx * back, p.y + up, p.z + rz * back);
            const f2 = CamHit.clip(hx, hy, hz, want.x, want.y, want.z, rz, -rx, 0.3, 0.35);
            if (f2 < 1) {
              const g2 = Math.max(0.12, f2);
              want.set(hx + (want.x - hx) * g2, hy + (want.y - hy) * g2 + (1 - g2) * 0.8, hz + (want.z - hz) * g2);
            }
          } else {
            camHi = true;
            const bk = Math.max(0, Math.min(1.2, g * back - 0.6));
            want.set(p.x + bx * bk, p.y + 3.4, p.z + bz * bk);
          }
        } else (s.camBlk = false), (s.camAlt = null);
      } else (s.camBlk = false), (s.camAlt = null);
    }
    s.camHi = (s.camHi || 0) + ((camHi ? 1 : 0) - (s.camHi || 0)) * Math.min(1, real * 6);
    // 壁よけで、置きたい所が急に変わったとき(斜め後ろ・真上へ切りかえる・壁が切れる): 変わった分(J)を 0.4秒ほどでならしてから、ばねに渡す
    // (前は、カメラが急に 1コマ24cm の速さで動き出した)。v は減る速さ(ばね。動き出しも なめらか)
    if (raceOn()) {
      const J = s.camJ || (s.camJ = { x: 0, y: 0, z: 0, v: [0, 0, 0], a: null, b: 0, c: 0 }), a = want.x - p.x, b = want.y - p.y, c = want.z - p.z;
      if (J.a != null && !orbit.down && Math.hypot(a - J.a, b - J.b, c - J.c) > Math.max(0.2, real * 12)) (J.x += J.a - a), (J.y += J.b - b), (J.z += J.c - c);
      (J.a = a), (J.b = b), (J.c = c);
      const k = Math.exp(-real * 11);
      ["x", "y", "z"].forEach((n, i) => {
        const m = (J.v[i] + 11 * J[n]) * real;
        (J[n] = (J[n] + m) * k), (J.v[i] = (J.v[i] - 11 * m) * k);
      });
      (want.x += J.x), (want.y += J.y), (want.z += J.z);
    }
    if (!s.camPos) s.camPos = want.clone();
    // レース: 自分が前へ進んだ分の8割は、カメラもそのまま一緒に進める(ばねは、残りの2割と、曲がる・上下・壁よけの動きを追う)。
    // 前は、進む分もばねで追っていたので、速さに比例して遅れた(遅れ = 速さ ÷ ばねの強さ。60km/h で 3.3m)。
    // 速いときにカメラが自分の 7〜9m うしろまで下がって、自分の自転車が小さく遠くなり、横の選手のほうが大きく見えた。
    // 2割ぶんの遅れは残す(ダッシュや加速のときに、自分が少し前へ出て見える)。横へ動いた分(ハンドル)は、前と同じくばねで追う
    else if (raceOn() && s.camLast) {
      const L = s.camLast, dx = p.x - L.x, dz = p.z - L.z;
      if (dx * dx + dz * dz < 400 && !s.paused) {
        // 進む速さは 0.07秒でならす(s.camFv)。車にぶつかって急に止まったとき、カメラまで1コマで止まらない
        const fv = (dx * cyx + dz * cyz) / Math.max(1e-4, real);
        s.camFv = s.camFv == null ? fv : s.camFv + (fv - s.camFv) * (1 - Math.exp(-real * 14));
        const f = s.camFv * real * 0.8;
        (s.camPos.x += cyx * f), (s.camPos.y += (p.y - L.y) * 0.8), (s.camPos.z += cyz * f);
      }
    }
    (s.camLast || (s.camLast = new THREE.Vector3())).set(p.x, p.y, p.z);
    // 早送りでもカメラが遅れないように、追いつく速さも倍速に合わせる。壁の手前へ寄るときは、速めに寄る
    const inward = pullIn && (s.camPos.x - hx) ** 2 + (s.camPos.z - hz) ** 2 > (want.x - hx) ** 2 + (want.z - hz) ** 2;
    // 追いつく速さの切りかえも、なめらかに(1コマで切りかえると、遅れている分だけ急に動き出す)
    const kp = orbit.down ? 14 : inward ? 12 : vm === "close" ? 5 : 3.2;
    s.camKp = s.camKp == null ? kp : s.camKp + (kp - s.camKp) * (1 - Math.exp(-real * 8));
    s.camPos.lerp(want, 1 - Math.exp(-real * s.camKp * Math.max(1, s.speedX)));
    if (s.camPos.distanceTo(want) > 30) s.camPos.copy(want);
    camera.position.copy(s.camPos);
    // ばねが追いつく前に、まだ壁の向こうにいるときは、そのコマだけ壁の手前に置く(s.camPos はそのまま。ばねの動きは変えない)
    if (chase) {
      const c = camera.position, f0 = CamHit.clip(hx, hy, hz, c.x, c.y, c.z, cyz, -cyx, 0.3, 0.3);
      // レースでは、頭の位置までは寄せない(3割まで)。寄せすぎると、カメラが自分の体に入って見えなくなる
      let f1 = raceOn() ? Math.max(f0, 0.3) : f0;
      // 先読み(レース): 今の動きのまま 0.1・0.2・0.3秒 進んだ所でも調べて、壁が来る前から少しずつ寄り始める(毎コマ1つずつ、順ぐりに調べる)。
      // 行く先に壁があるとき(ぶつかる直前)は、先読みしない
      if (raceOn()) {
        const W = s.camW || (s.camW = { k: 0, f: [1, 1, 1], l: [hx, hz, s.camPos.x, s.camPos.z], u: [0, 0, 0, 0] }), q = 1 - Math.exp(-real * 10);
        for (let i = 0; i < 4; i++) {
          const n = i === 0 ? hx : i === 1 ? hz : i === 2 ? s.camPos.x : s.camPos.z, m = n - W.l[i];
          (W.u[i] += ((Math.abs(m) < 2 ? m / Math.max(1e-4, real) : 0) - W.u[i]) * q), (W.l[i] = n);
        }
        const j = (W.k = (W.k + 1) % 3), t = 0.1 * (j + 1), ax = hx + W.u[0] * t, az = hz + W.u[1] * t;
        W.f[j] = CamHit.cast(hx, hy, hz, ax, hy, az) < 1 ? 1 : 1 - (1 - CamHit.clip(ax, hy, az, c.x + W.u[2] * t, c.y, c.z + W.u[3] * t, cyz, -cyx, 0.3, 0.3)) * (0.8 - 0.25 * j);
        f1 = Math.max(0.3, Math.min(f1, W.f[0], W.f[1], W.f[2]));
      }
      // 寄るのは速く(0.2秒ほど)、壁がなくなって戻るのは ゆっくり(0.4秒ほど)。どちらも、動き出しと止まりぎわは なめらかに(加速の上限 70)
      // (前は、建物の角をすぎた瞬間に、カメラが1コマで3m動いた)
      const F = s.camF || (s.camF = { a: f1, f: f1, v: 0 }), nf = Math.max(1, Math.ceil(real / 0.009));
      F.a += (f1 - F.a) * (f1 < F.a ? 1 : 1 - Math.exp(-real * 4));
      for (let i = 0, h = real / nf; i < nf; i++) (F.v += Math.max(-70, Math.min(70, 324 * (F.a - F.f) - 36 * F.v)) * h), (F.f += F.v * h);
      if (F.f > 1 || F.f < 0.12) (F.f = Math.max(0.12, Math.min(1, F.f))), (F.v = 0);
      const f = F.f;
      if (f < 0.999) c.set(hx + (c.x - hx) * f, hy + (c.y - hy) * f, hz + (c.z - hz) * f);
    }
    // 回して見ているときは乗り手を、ふだんは少し先を見る
    // 上から見下ろしている間(s.camHi)は、自分のすぐ前の足もとを見る
    const la = s.vw[2] * Math.max(0, 1 - Math.abs(oy) * 1.5) * (1 - s.camHi) + 2.2 * s.camHi;
    // レースの「すぐ後ろ」: 止まっている・ゆっくりの間(〜5m/s)は、見る先を少し下げる(近いカメラでも、後輪の下まで画面に入る)
    const look = (camLook || (camLook = new THREE.Vector3())).set(p.x + cyx * la, p.y + 1.2 - (rcClose ? 0.55 * Math.max(0, 1 - s.cv / 5) : 0) - 0.8 * s.camHi, p.z + cyz * la);
    camera.fov = s.vw[4] + (rcClose ? Math.min(18, s.cv * 1.2) : Math.min(16, s.cv * 1.1));
    if (raceOn()) {
      // レース: 自分の自転車が、いつも画面に入るように。見る向きと「自分(腰の高さ)への向き」の角度 th が、縦の視野の半分の6割(lim)をこえたら、
      // こえた分 r だけ自分の方へ向ける(ふつうに走っているときは、こえないので変わらない)。効き始めは、前後 0.08 の幅で なめらかに
      const c = camera.position, ax = look.x - c.x, ay = look.y - c.y, az = look.z - c.z, al = Math.hypot(ax, ay, az) || 1;
      const ex = p.x - c.x, ey = p.y + 0.8 - c.y, ez = p.z - c.z, el = Math.hypot(ex, ey, ez);
      const th = Math.acos(Math.max(-1, Math.min(1, (ax * ex + ay * ey + az * ez) / (al * (el || 1))))), lim = ((camera.fov * Math.PI) / 360) * 0.6;
      const x = th - lim, r = x < -0.08 ? 0 : x < 0.08 ? (x + 0.08) ** 2 / 0.32 : x;
      if (el > 0.3 && r > 0) {
        if (th > 3) look.set(p.x, p.y + 0.8, p.z);
        else {
          const ka = Math.sin(th - r) / Math.sin(th) / al, ke = Math.sin(r) / Math.sin(th) / el;
          look.set(c.x + ax * ka + ex * ke, c.y + ay * ka + ey * ke, c.z + az * ka + ez * ke);
        }
      }
    }
    camera.lookAt(look);
    camera.updateProjectionMatrix();
    if (!WD) signFx(real); // 目印の看板が画面の上で重ならないように(カメラを決めたあと)
    // レース・モード: ほかの選手・カプセル・ブーストレーン・アイテムの見た目と表示(ダッシュ中は視野を広げる)
    if (raceOn()) Race.frame(real, p);
    // ライバルを抜き去ったときの演出(js/overtake.js)。カメラを決めたあと・描く前に
    if (typeof Overtake !== "undefined") Overtake.frame(real, p, otCtx);
    rideAudio(real, p, myPed, mySp);
    if (WD) World.update(real, p, camera); // 溶岩の流れ・火の玉(カメラの場所が決まったあとに)
    else updateGround(p), Land.update(p);
    popU.uPopT.value = Pace.now() / 1000;
    if (!WD && (s.frameN % 30 === 0 || !popU.uShops.value)) Shops.update(p.x, p.z);
    // 影の地図は1秒に約30回だけ作り直す(60Hzなら2コマに1回)。光の位置も同じコマでだけ動かす(ずれると影がガタガタ揺れる)
    s.frameN = (s.frameN || 0) + 1;
    const shadowNow = s.frameN % Rate.every() === 0;
    if (lights.sun.castShadow && shadowNow) {
      const d = lights.sun.userData.dir || [0, 1, 0];
      // 影の範囲の中心: 進む向きへ35m先(カメラに映る所を広く覆う)。光から見た面の上で、影の地図の1点ずつに合わせて動かす
      // (半端に動くと、影のふちがちらちら揺れる)
      let cx = p.x + p.tx * 35, cy = p.y, cz = p.z + p.tz * 35;
      {
        const dl = Math.hypot(d[0], d[1], d[2]) || 1, lx = d[0] / dl, ly = d[1] / dl, lz = d[2] / dl;
        let rx = lz, rz = -lx; // 横の軸 = 上(0,1,0) × 光の向き
        const rl = Math.hypot(rx, rz) || 1;
        (rx /= rl), (rz /= rl);
        const ux = ly * rz, uy = lz * rx - lx * rz, uz = -ly * rx; // 縦の軸 = 光の向き × 横
        const sc = lights.sun.shadow.camera, tex = (sc.right - sc.left) / lights.sun.shadow.mapSize.x;
        const a = cx * rx + cz * rz, b = cx * ux + cy * uy + cz * uz, c = cx * lx + cy * ly + cz * lz;
        const a2 = Math.round(a / tex) * tex, b2 = Math.round(b / tex) * tex;
        cx = rx * a2 + ux * b2 + lx * c;
        cy = uy * b2 + ly * c;
        cz = rz * a2 + uz * b2 + lz * c;
      }
      lights.sun.position.set(cx + d[0] * 200, cy + d[1] * 200, cz + d[2] * 200);
      lights.sun.target.position.set(cx, cy, cz);
      lights.sun.target.updateMatrixWorld();
    }
    Perf.lap("カメラ・地面");
    if (!WD) Roads.update(s.along, real), Yard.update();
    Perf.lap("道");
    if (!WD) SV.update(real, p, s);
    // ストリートビューのときは、3Dの街は描かない(下に隠れて見えないので、その分軽くする)
    if (!WD && SV.showing()) {
      svRender(p);
      if ((s.hudT = (s.hudT || 0) + real) > 0.12) (s.hudT = 0), hud();
      if ((s.perfT = (s.perfT || 0) + real) > 1) (s.perfT = 0), perfHud();
      return;
    }
    G3.update(real);
    riseUpdate(real);
    revealStep();
    if (!WD) Kit.update(p); // 建物の細部の出し入れ(建物を見せたあと・描く前)
    Perf.lap("Google3D");
    Res.apply();
    // 走り出す前(待っている間・スタートの合図の間): まだ描いていない物の、描く準備を先に済ませる
    if (s.paused || (raceOn() && Race.waiting())) Warm.step(20);
    Refl.update(p, s.frameN);
    lampsUpdate(real, camera);
    Perf.lap("映り込み");
    // 影は数コマに1回だけ作り直す(上の shadowNow と同じコマ)
    if (renderer.shadowMap.enabled) (renderer.shadowMap.autoUpdate = false), (renderer.shadowMap.needsUpdate = shadowNow);
    // 見せ場(Cinema)が全画面をおおっている間は、下に隠れた3Dの街を描かない(その分、演出がなめらかに動く)
    const cineOn = typeof Cinema !== "undefined" && Cinema.busy();
    // きれいな絵づくり(js/post.js)が入っているときは、街をいったん別の絵に描いて、陰・にじみ・色の仕上げをかけてから画面に出す
    const post = !cineOn && typeof Post !== "undefined" && Post.begin();
    try {
      if (!cineOn) {
        // レースの後ろからの視点: カメラと自分の間に入った選手を透かす(CpuBike.nearFade。写真を重ねて描くとき PV も同じ)。描き終えたら戻す
        const nf = raceOn() && !isFP(viewMode) && (vm === "close" || vm === "near") && me && me.g;
        CpuBike.nearFade(nf ? camera : null, nf ? me.g.position : null);
        try {
          if (!(!WD && PV.render(p, s, real))) renderer.render(scene, camera);
        } finally {
          CpuBike.nearFade(null);
        }
      }
    } finally {
      if (post) Post.end(camera);
    }
    Warm.keep();
    Perf.lap("描く");
    Res.step(real, s.paused || (raceOn() && Race.waiting()));
    if ((s.hudT = (s.hudT || 0) + real) > 0.12) (s.hudT = 0), hud();
    Perf.lap("表示");
    Perf.loopMs = performance.now() - Perf.t0;
    if ((s.perfT = (s.perfT || 0) + real) > 1) (s.perfT = 0), perfHud();
  }
  // ストリートビューの写真の上に、3Dの自分とライバルだけを重ねて描く(街は描かない。背景は透明)。
  // カメラは、写真を撮った車の屋根の高さ(約2.4m)で、自分の5.5m後ろから、写真と同じ向き・同じ画角で見る
  let svLayered = false;
  function svRender(p) {
    const THREE = T();
    if (!svLayered) {
      svLayered = true;
      for (const b of [me, rival]) b.g.traverse((o) => o.layers.enable(1));
    }
    const h = (SV.heading() * Math.PI) / 180, dx = Math.sin(h), dz = -Math.cos(h); // 北=0・東=90
    camera.position.set(p.x - dx * 5.5, p.y + 2.4, p.z - dz * 5.5);
    camera.lookAt(camera.position.x + dx * 10, camera.position.y - Math.tan((4 * Math.PI) / 180) * 10, camera.position.z + dz * 10);
    // ストリートビューの標準の画角は、横に90度
    camera.fov = (2 * Math.atan(1 / Math.max(0.3, camera.aspect)) * 180) / Math.PI;
    camera.updateProjectionMatrix();
    const bg = scene.background, fog = scene.fog, env = scene.environment;
    scene.background = null;
    scene.fog = null;
    camera.layers.set(1);
    renderer.setClearColor(0x000000, 0);
    renderer.render(scene, camera);
    camera.layers.set(0);
    scene.background = bg;
    scene.fog = fog;
    scene.environment = env;
    sim.camPos = null; // 3Dの街に戻ったとき、カメラを置き直す
  }
  // 性能の表示(左上のパネルの「性能を表示」)。カクつくときに、何が重いかを見る
  function perfHud() {
    const el = $("ct-perf");
    if (!el || el.hidden) return;
    const r = Perf.report(), inf = renderer.info.render;
    const sv = Saved.stat;
    el.innerHTML = `<b>${r.fps.toFixed(0)}コマ/秒</b> 目標 ${Rate.goal()}コマ(画面 ${Rate.hz()}Hz${Rate.done() ? "" : "・計測中"})・1コマ平均 ${r.ms.toFixed(1)}ms(うち処理 ${r.work.toFixed(1)}ms)<br>遅いコマ ${r.slow}/${r.n} ・最悪 ${r.worst.toFixed(0)}ms ・保存から読んだ形: 建物 ${sv.bHit}/${sv.bHit + sv.bNew}・道 ${sv.rHit}/${sv.rHit + sv.rNew}<br>描く量 ${(inf.triangles / 10000).toFixed(0)}万面・${inf.calls}回 ・細かさ×${renderer.getPixelRatio().toFixed(2)}${renderer.shadowMap.enabled ? "・影あり" : ""}<br>平均: ${r.avg.join(" / ")}<br>最悪: ${r.top.join(" / ")}${SV.on() ? `<br>ストリートビュー: ${SV.info()}` : ""}${PV.on() ? `<br>${PV.info()}` : ""}`;
    if ((Perf.resetT = (Perf.resetT || 0) + 1) >= 10) (Perf.resetT = 0), (Perf.max = {}), (Perf.sum = {}), (Perf.n = 0);
  }

  // 走る音(js/rideaudio.js)へ、今の走りを1秒に約20回だけ渡す。近くの車は、近い順に3台まで
  let raT = 0;
  const raCars = [];
  function rideAudio(real, p, ped, sp) {
    if (typeof RideAudio === "undefined" || !RideAudio.on() || (raT += real) < 0.05) return;
    raT = 0;
    const s = sim;
    raCars.length = 0;
    const tl = Math.hypot(p.tx, p.tz) || 1, fx = p.tx / tl, fz = p.tz / tl;
    for (const e of Traffic.list()) {
      if (e.kind !== "car" || !e.obj) continue;
      const rx = e.obj.position.x - p.x, rz = e.obj.position.z - p.z, d = Math.hypot(rx, rz);
      if (d > 80) continue;
      raCars.push({ id: e, d, pan: (rz * fx - rx * fz) / (d + 3) }); // 右が+(進む向きの右)
    }
    raCars.sort((a, b) => a.d - b.d);
    if (raCars.length > 3) raCars.length = 3;
    // 脚を止めている: こいでいない・ブレーキ中・速い下りで脚を止めた(乗り手の脚の回り方を見る)
    const legs = ped && !(me && me.dyn && me.dyn.cad < 1);
    // 踏切の警報機の音と、電車の音(いちばん近いものだけ)
    const ts = Trains.sound(p.x, p.z, fx, fz, 0.2, Math.max(1, s.speedX));
    RideAudio.update({ v: s.v, ped: legs, sprint: sp, paused: s.paused || s.done, tod: timeMode, fast: s.speedX > 2, cars: raCars, xing: ts.xing, train: ts.train });
  }

  function finish() {
    const s = sim;
    s.done = true;
    const v = Battle.verdict(Battle.state(s.ride));
    const first = s.along >= s.rAlong;
    const rc = raceOn() ? Race.result() : null; // レースの順位表
    const m = Math.floor(s.t / 60), sec = Math.floor(s.t % 60);
    // レースは、順位とタイムの大きな文字を js/race.js が出す(Race.result の shout)。こちらの文字は、スタートの合図の前の時間も数えていて タイムが食い違うので 出さない
    if (!rc) banner(`ゴール ${m}分${sec}秒`, 4);
    $("ct-result").hidden = false;
    // レース: 順位・順位表・自分の走りの数は js/race.js が作る(rc.html)。街のデュエル用の文(ライバルより先に・ライドの得点)は出さない
    $("ct-result").classList.toggle("rc-ron", !!rc);
    if (rc)
      $("ct-result").innerHTML = `<div class="ct-res-box rc-rbox">${rc.html}
      <div class="rc-rbtn"><button class="btn start" id="ct-again">もう一度</button><a class="btn sub" href="race.html">コース・バイクを選び直す</a><a class="btn sub" href="index.html">アプリに戻る</a></div></div>`;
    else
      $("ct-result").innerHTML = `<div class="ct-res-box">
      <small>GOAL</small>
      <h2>${v.winner === "you" ? "デュエルに勝利" : v.winner === "opp" ? "デュエルに敗北" : "デュエルは引き分け"}</h2>
      <p>${first ? "ライバルより先にゴール" : "ライバルが先にゴール"} ・ ${m}分${sec}秒 ・ ${(route.length / 1000).toFixed(1)}km ・ 平均 ${((route.length / Math.max(1, s.t)) * KMH).toFixed(1)}km/h</p>
      <p>LP ${v.you} − ${v.opp}(${v.wins}勝 ${v.losses}敗 / ${v.turns}ターン)</p>
      <p>ライドの得点 ${Traffic.score().toLocaleString()} ・ 抜いた人 ${Traffic.passed()}</p>
      <button class="btn start" id="ct-again">もう一度</button> <a class="btn sub" href="index.html">アプリに戻る</a></div>`;
    // レースは、同じコースでスタートの列からやり直す(ページを読み直さない)。デュエルは、これまでどおり読み直す
    $("ct-again").onclick = () => (rc ? Race.restart() : location.reload());
    Bgm.stop();
    rideSound(false);
    say(rc ? (rc.dnf ? "途中で脱落か。次は最後まで残るぜ" : rc.rank === 1 ? "優勝だ。最高のレースだったぜ" : `${rc.rank}位でゴール。次はもっと上を狙う`) : v.winner === "you" ? "俺の勝ちだ。いいライディングだったぜ" : "次は必ず追い抜く");
  }

  // ---------- はじめの画面 ----------
  // 自宅: この端末にだけ保存(住所は公開のページに書かない)
  const homeOf = () => {
    try {
      return JSON.parse(localStorage.getItem("city_home") || "null");
    } catch (e) {
      return null;
    }
  };
  function placeOptions() {
    const list = STATIONS.slice();
    const home = homeOf();
    if (home && home.lat) list.unshift({ name: "🏠 自宅", lat: home.lat, lon: home.lon });
    const saved = (typeof Store !== "undefined" && Store.places) || [];
    for (const p of saved) if (p.lat && p.lon) list.push({ name: "📍 " + p.name, lat: p.lat, lon: p.lon, via: p.via || [] });
    return list;
  }
  async function begin() {
    const list = placeOptions();
    const from = list[+$("ct-from").value], to = list[+$("ct-to").value];
    const msg = $("ct-msg");
    // 異世界のコース(js/world.js): 地図のルートのかわりに、作り物のコースを走る(場所は選ばない。通信もしない)
    const wd = typeof World !== "undefined" ? World.begin() : null;
    WD = !!wd;
    if (!wd && (!from || !to || (from.lat === to.lat && from.lon === to.lon))) return (msg.textContent = "出発と目的地を別の場所にしてください");
    $("ct-go").disabled = true;
    msg.textContent = wd ? "コースを作っています…" : "ルートを調べています…";
    try {
      if (wd) {
        makeRoute(wd.points);
        // 走る線は、ワールドが設計したなめらかな線をそのまま使う(地図の折れ線の角を丸める処理は、作り物の弧には合わない)
        const sm = World.smooth(route);
        if (sm) route.sm = SM_R.map(() => sm);
        // 道の高さ・道幅・ガードレールは、ワールドが答える(Terrain と Roads の関数を差し替える)
        World.install({ THREE: T(), route, lane, Terrain, Roads, viewH: () => (renderer ? renderer.domElement.height : 720) });
      } else {
      // 行きは目的地の経由地を順に、帰り(登録した場所から出る)は逆の順に通る
      const via = (to.via && to.via.length ? to.via : (from.via || []).slice().reverse()) || [];
      const key = `city_route:${from.lat},${from.lon}:${to.lat},${to.lon}:${via.map((v) => v.lat.toFixed(4) + "," + v.lon.toFixed(4)).join("|")}`;
      let pts = null;
      try {
        pts = JSON.parse(localStorage.getItem(key) || "null");
      } catch (e) {}
      if (!pts) {
        const r = await Nav.fetchRoute(from, to, via);
        pts = r.points;
        try {
          localStorage.setItem(key, JSON.stringify(pts));
        } catch (e) {}
      }
      makeRoute(pts);
      msg.textContent = "坂(標高)を調べています…";
      try {
        await Terrain.prepare();
        msg.textContent = "立体交差を調べています…";
        await Xing.prepare();
        msg.textContent = "信号を調べています…";
        await Signals.prepare();
      } catch (e) {}
      }
    } catch (e) {
      $("ct-go").disabled = false;
      if (wd) console.error(e);
      return (msg.textContent = wd ? "コースを作れませんでした。もう一度お試しください" : "ルートを取れませんでした。通信を確かめて、もう一度お試しください");
    }
    // 音は、押したとき(ここ)に準備しないと鳴らせない
    try {
      if (typeof Cinema !== "undefined") Cinema.unlock();
      if (typeof AIVoice !== "undefined") AIVoice.unlock();
    } catch (e) {}
    if ($("ct-bgm").checked) Bgm.start(), rideSound(true);
    $("ct-setup").hidden = true;
    $("ct-hud").hidden = false;
    init3D();
    if (!wd) G3.setKey($("ct-gkey").value);
    start({ rivalKmh: +$("ct-rival").value, auto: $("ct-auto0").checked, race: !!($("ct-race0") && $("ct-race0").checked) });
    if (wd) worldHud();
    else {
      $("ct-google").checked = $("ct-google0").checked;
      // ストリートビューで走るときは、Googleの3Dは読まない(画面に出ないのに、回数だけ使ってしまう)
      const sv0 = $("ct-sv0") && $("ct-sv0").checked && !!G3.getKey();
      if ($("ct-google0").checked && !sv0) G3.set(true).then(syncGoogle);
      if (sv0 && setSVfn) (starting = true), setSVfn(true);
    }
    $("ct-auto").checked = sim.auto;
  }
  // 異世界のコース: 実際の街だけに関わる切りかえ(航空写真・実物の建物・Googleの3D・写真の街・ストリートビュー・時間帯)と、地図の出どころの表示を隠す。
  // 設定そのもの(チェックの入り切り・保存した値)は変えない。実際の街を走るときは、今までどおり
  function worldHud() {
    for (const id of ["ct-photo", "ct-plateau", "ct-google", "ct-pv", "ct-sv", "ct-tod"]) {
      const lb = $(id) && $(id).closest("label");
      if (lb) lb.hidden = true;
    }
    if (PV.on()) PV.set(false);
    const osm = document.querySelector("#ct-hud .ct-osm");
    if (osm) osm.hidden = true;
    $("ct-hud").classList.add("world");
  }
  function bind() {
    // 出発・目的地の選択肢。前回選んだもの(なければ 出発=自宅か荻窪駅、目的地=池袋駅)
    const fill = () => {
      const list = placeOptions();
      let last = {};
      try {
        last = JSON.parse(localStorage.getItem("city_last") || "{}");
      } catch (e) {}
      const idx = (name, def) => {
        const i = list.findIndex((p) => p.name === name);
        return i >= 0 ? i : Math.max(0, list.findIndex((p) => p.name === def));
      };
      const opt = (sel) => list.map((p, i) => `<option value="${i}" ${i === sel ? "selected" : ""}>${esc(p.name)}</option>`).join("");
      $("ct-from").innerHTML = opt(idx(last.from, homeOf() ? "🏠 自宅" : "荻窪駅"));
      $("ct-to").innerHTML = opt(idx(last.to, "池袋駅"));
    };
    fill();
    const saveLast = () => {
      const list = placeOptions();
      try {
        localStorage.setItem("city_last", JSON.stringify({ from: (list[+$("ct-from").value] || {}).name, to: (list[+$("ct-to").value] || {}).name }));
      } catch (e) {}
    };
    const showVia = () => {
      const el = $("ct-via");
      if (!el) return;
      const list = placeOptions(), to = list[+$("ct-to").value], from = list[+$("ct-from").value];
      const via = (to && to.via && to.via.length ? to.via : ((from && from.via) || []).slice().reverse()) || [];
      el.innerHTML = via.length ? `経由地: ${via.map((v) => esc(v.name)).join(" → ")}` : `経由地: なし <a href="index.html">(走る画面の 設定 → 目的地 →「経由地」で登録できます)</a>`;
    };
    $("ct-from").onchange = $("ct-to").onchange = () => (saveLast(), showVia());
    showVia();
    // 自宅の登録: 住所を国土地理院の住所検索で緯度経度にして、この端末に保存
    const hm = homeOf();
    $("ct-home-now").textContent = hm ? `登録済み: ${hm.label || ""}` : "未登録";
    $("ct-home-save").onclick = async () => {
      const q = $("ct-home").value.trim();
      if (!q) return;
      $("ct-home-now").textContent = "住所を調べています…";
      try {
        const res = await fetch("https://msearch.gsi.go.jp/address-search/AddressSearch?q=" + encodeURIComponent(q));
        const r = (await res.json())[0];
        if (!r) throw new Error("none");
        const [lon, lat] = r.geometry.coordinates;
        localStorage.setItem("city_home", JSON.stringify({ lat, lon, label: r.properties.title }));
        localStorage.setItem("city_last", JSON.stringify({ from: "🏠 自宅", to: (placeOptions()[+$("ct-to").value] || {}).name || "池袋駅" }));
        $("ct-home").value = "";
        $("ct-home-now").textContent = `登録済み: ${r.properties.title}`;
        fill();
      } catch (e) {
        $("ct-home-now").textContent = "住所が見つかりませんでした。番地まで入れてみてください";
      }
    };
    $("ct-go").onclick = () => (saveLast(), begin());
    const hold = (id, key) => {
      const el = $(id);
      const on = (e) => (e.preventDefault(), sim && (sim[key] = true));
      const off = () => sim && (sim[key] = false);
      el.addEventListener("pointerdown", on);
      for (const ev of ["pointerup", "pointerleave", "pointercancel"]) el.addEventListener(ev, off);
    };
    hold("ct-pedal", "pedal");
    hold("ct-brake", "brake");
    hold("ct-sprint", "sprint");
    $("ct-sprint").addEventListener("pointerdown", () => sim && (sim.pedal = true));
    $("ct-sprint").addEventListener("pointerup", () => sim && (sim.pedal = false));
    $("ct-auto").onchange = (e) => sim && (sim.auto = e.target.checked);
    $("ct-x").onchange = (e) => sim && (sim.speedX = +e.target.value);
    $("ct-bgm").onchange = (e) => (e.target.checked ? Bgm.start() : Bgm.stop(), rideSound(e.target.checked));
    // 曲: おまかせ / 曲の名前 / 順番に(選んだものは、この端末に覚えておく)
    if ($("ct-bgm-sel")) {
      const sel = $("ct-bgm-sel"), seq = sel.querySelector('option[value="seq"]');
      for (const t of Bgm.tracks()) {
        const op = document.createElement("option");
        op.value = t.id;
        op.textContent = t.name;
        sel.insertBefore(op, seq);
      }
      sel.value = Bgm.choice();
      sel.onchange = (e) => Bgm.select(e.target.value);
    }
    miniPointers();
    $("ct-mz-in").onclick = () => miniZoom(0.6);
    $("ct-mz-out").onclick = () => miniZoom(-0.6);
    $("ct-mz-all").onclick = () => ((miniFit = !miniFit), miniRecenter());
    $("ct-mz-big").onclick = () => ((miniBig = !miniBig), miniApply());
    $("ct-mz-me").onclick = miniRecenter;
    $("ct-tod").value = timeMode;
    $("ct-tod").onchange = (e) => sim && setTime(e.target.value);
    const gk = $("ct-gkey");
    gk.value = G3.getKey();
    const gOn = (() => {
      try {
        return localStorage.getItem("city_google") === "1";
      } catch (e) {
        return false;
      }
    })();
    $("ct-google0").checked = $("ct-google").checked = gOn && !!G3.getKey();
    // 写真の街は、Googleの3D・ストリートビューと同時には使わない(あとから選んだほうを残す)
    const pvOff = () => {
      if (!PV.on()) return;
      PV.set(false);
      for (const k of ["ct-pv", "ct-pv0"]) if ($(k)) $(k).checked = false;
      try {
        localStorage.setItem("city_pv", "0");
      } catch (e) {}
    };
    const setGoogle = async (v) => {
      if (v && !G3.getKey()) {
        $("ct-google0").checked = $("ct-google").checked = false;
        $("ct-msg").textContent = "Googleの3Dを使うには、スタート画面でAPIキーを入れてください";
        return;
      }
      $("ct-google0").checked = $("ct-google").checked = v;
      if (v) pvOff();
      try {
        localStorage.setItem("city_google", v ? "1" : "0");
      } catch (e) {}
      if (sim) {
        await G3.set(v);
        syncGoogle();
      }
    };
    const gu = G3.usage();
    if ($("ct-g3use")) $("ct-g3use").textContent = `この端末で使った回数: 今月 ${gu.n}/${gu.capM}回・今日 ${gu.dn}/${gu.capD}回${gu.over ? `(${gu.over}。Googleの3Dは止まります)` : ""}`;
    gk.onchange = () => {
      G3.setKey(gk.value);
      if (gk.value.trim()) setGoogle(true);
    };
    $("ct-google0").onchange = (e) => setGoogle(e.target.checked);
    $("ct-google").onchange = (e) => setGoogle(e.target.checked);
    // ストリートビュー
    const setSV = async (v) => {
      if (v) pvOff();
      try {
        localStorage.setItem("city_sv", v ? "1" : "0");
      } catch (err) {}
      for (const id of ["ct-sv", "ct-sv0"]) if ($(id)) $(id).checked = v;
      if (!running && !starting) return; // スタート画面では、チェックを覚えるだけ
      if (v) {
        const ok = await SV.start();
        if (!ok) {
          for (const id of ["ct-sv", "ct-sv0"]) if ($(id)) $(id).checked = false;
          ticker("ストリートビュー: " + SV.err(), "opp");
        }
      } else {
        SV.stop();
        // ストリートビューをやめたら、Googleの3Dにチェックがあれば、そちらを始める
        if ($("ct-google") && $("ct-google").checked && !G3.on()) G3.set(true).then(syncGoogle);
      }
    };
    setSVfn = setSV;
    for (const id of ["ct-sv", "ct-sv0"]) if ($(id)) $(id).onchange = (e) => setSV(e.target.checked);
    try {
      if ($("ct-sv0")) $("ct-sv0").checked = localStorage.getItem("city_sv") === "1" && !!G3.getKey();
    } catch (err) {}
    const su = SV.usage();
    if ($("ct-svuse")) $("ct-svuse").textContent = `ストリートビューを開いた回数(この端末): 今月 ${su.n}/${su.capM}回・今日 ${su.dn}/${su.capD}回`;
    // 右上のデュエルの盤面を出す/出さない
    for (const id of ["ct-board"])
      if ($(id)) {
        let v = true;
        try {
          v = localStorage.getItem("city_board") !== "0";
        } catch (e) {}
        $(id).checked = v;
        document.body.classList.toggle("no-board", !v);
        $(id).onchange = (e) => {
          document.body.classList.toggle("no-board", !e.target.checked);
          try {
            localStorage.setItem("city_board", e.target.checked ? "1" : "0");
          } catch (err) {}
        };
      }
    if ($("ct-perf0")) $("ct-perf0").onchange = (e) => ($("ct-perf").hidden = !e.target.checked);
    // 写真の街
    for (const id of ["ct-pv", "ct-pv0"])
      if ($(id)) {
        try {
          $(id).checked = localStorage.getItem("city_pv") === "1" && !!G3.getKey();
        } catch (err) {}
        $(id).onchange = (e) => {
          const v = PV.set(e.target.checked);
          // 写真の街は、形のきれいな3Dの街に貼る。Googleの3D(溶けた形)やストリートビューとは一緒に使わない
          if (v) {
            for (const k of ["ct-google", "ct-google0"]) if ($(k) && $(k).checked) (($(k).checked = false), $(k).onchange({ target: $(k) }));
            for (const k of ["ct-sv", "ct-sv0"]) if ($(k) && $(k).checked) (($(k).checked = false), $(k).onchange({ target: $(k) }));
          }
          for (const k of ["ct-pv", "ct-pv0"]) if ($(k)) $(k).checked = v;
          try {
            localStorage.setItem("city_pv", v ? "1" : "0");
          } catch (err) {}
          if (e.target.checked && !v) $("ct-msg").textContent = "写真の街を使うには、APIキーを入れてください";
          $("ct-gm").hidden = !(v || G3.on());
        };
      }
    if ($("ct-pv0") && $("ct-pv0").checked) (PV.set(true), $("ct-pv0").onchange({ target: $("ct-pv0") }));
    if ($("ct-refl")) {
      $("ct-refl").checked = Refl.on();
      $("ct-refl").onchange = (e) => Refl.set(e.target.checked);
    }
    if ($("ct-pretty")) {
      $("ct-pretty").checked = Pretty.on();
      $("ct-pretty").onchange = (e) => Pretty.set(e.target.checked);
    }
    // すっきり表示: カードや記録の表示を隠して、景色を広く見る
    if ($("ct-clean")) {
      let cl = false;
      try {
        cl = localStorage.getItem("city_clean") === "1";
      } catch (err) {}
      $("ct-clean").checked = cl;
      $("ct-hud").classList.toggle("clean", cl);
      $("ct-clean").onchange = (e) => {
        $("ct-hud").classList.toggle("clean", e.target.checked);
        try {
          localStorage.setItem("city_clean", e.target.checked ? "1" : "0");
        } catch (err) {}
      };
    }
    if ($("ct-view-sel")) {
      $("ct-view-sel").value = viewMode;
      $("ct-view-sel").onchange = (e) => setView(e.target.value);
    }
    $("ct-plateau").checked = plateauOn;
    $("ct-plateau0").checked = plateauOn;
    const setPlateau = (on) => {
      plateauOn = on;
      $("ct-plateau").checked = $("ct-plateau0").checked = on;
      try {
        localStorage.setItem("city_plateau", on ? "1" : "0");
      } catch (e) {}
      if (!sim) return;
      Plateau.want(sim.along);
      syncPlaceholders();
    };
    $("ct-plateau").onchange = (e) => setPlateau(e.target.checked);
    $("ct-plateau0").onchange = (e) => setPlateau(e.target.checked);
    if ($("ct-tcr0")) {
      try {
        $("ct-tcr0").checked = localStorage.getItem("city_tcr2") === "1";
      } catch (e) {}
      $("ct-tcr0").onchange = (e) => {
        try {
          localStorage.setItem("city_tcr2", e.target.checked ? "1" : "0");
        } catch (er) {}
      };
    }
    $("ct-photo").onchange = (e) => {
      photoOn = e.target.checked;
      if (sim) photoStyle(), wantPhotos(sim.along);
    };
    // 保存した街(組み立てた形)の大きさと、消すボタン
    if ($("ct-saved")) {
      const show = () =>
        Saved.size().then((b) => {
          $("ct-saved").textContent = b == null ? "保存した街: この端末では保存できません" : `保存した街: ${b < 1048576 && b > 0 ? "1MB未満" : Math.round(b / 1048576) + "MB"}`;
        });
      show();
      $("ct-saved-clear").onclick = async () => {
        if (!confirm("保存した街を消しますか?(次に走るとき、もう一度ダウンロードします)")) return;
        $("ct-saved-clear").disabled = true;
        await Saved.clear();
        $("ct-saved-clear").disabled = false;
        show();
      };
    }
    // キー: こぐ = Space・↑・W、ブレーキ = ↓・S、スプリント = Shift(レースの左右とアイテムは js/race.js、操作の説明は js/keyguide.js)
    const keys = { " ": "pedal", ArrowUp: "pedal", w: "pedal", W: "pedal", ArrowDown: "brake", s: "brake", S: "brake", Shift: "sprint" };
    window.addEventListener("keydown", (e) => {
      if (e.target && /INPUT|SELECT|TEXTAREA/.test(e.target.tagName) && e.target.type !== "checkbox") return;
      if (sim && keys[e.key]) (sim[keys[e.key]] = true), e.key === "Shift" && (sim.pedal = true), e.preventDefault();
    });
    window.addEventListener("keyup", (e) => {
      if (sim && keys[e.key]) (sim[keys[e.key]] = false), e.key === "Shift" && (sim.pedal = false);
    });
  }

  if (typeof document !== "undefined") document.addEventListener("DOMContentLoaded", bind), Rate.measure();
  return { at, turnAhead, readTile, menuBike, places: () => placeOptions(), _H: (x, z) => H(x, z), _state: () => ({ RideAudio: typeof RideAudio !== "undefined" ? RideAudio : null, CamHit, Kit, Curb, Yard, Crowd, Xing, Terrain, PV, Shops, Mons, G3, popU, clipU, sim, route, tiles, failed, camera, Plateau, Roads, scene, me, rival, CpuBike, Traffic, Trains, Signals, renderer, Perf, Saved, Rate, Pace, Warm, Refl, Res, nearStat, nearOK }), ride: (a) => Roads.ride(a) };
})();
