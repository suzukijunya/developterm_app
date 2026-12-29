// 異世界のコース(js/world.js): 実際の街(地図)のかわりに、作り物の世界を走るレース用のコース。いまは「マグマの谷」だけ。
// 形・色・名前は、このアプリのオリジナル(ほかのゲームの絵・コース・名前は使わない)。
//  ・コースの線は、まっすぐと弧をつないで作る(shape)。街のプログラム(city.js)へは、地図のルートと同じ形(緯度経度の列)で渡す。
//    実際の場所ではないので、緯度経度は 0,0 のまわりの作り物(地図・建物・写真は読まない。通信もしない)
//  ・道の高さ・道幅・「道の上か」・ガードレール(壁)は、ここで答える。走るあいだだけ、city.js の Terrain / Roads の関数を差し替える
//  ・道の面は、乗り手が走る線(city.js の lane)から作る。乗り手のタイヤは、いつも道の面の上にのる(沈まない)
//  ・見た目(溶岩の海・道・岩・橋・火山・空)は build() で一度に作る
const World = (() => {
  const KEY = "city_race_world";
  const STEP = 2, PRE = 60, POST = 90; // 中心線の点の間(m)・スタートの手前とゴールの先に、道をのばす長さ(m)
  const LIFT = 0.068; // city.js は「地面 + 0.068m」にタイヤを置く。地面の高さは、道の面からこの分だけ下と答える
  const CELL = 12;

  // ---------- ワールドの表 ----------
  // segs: ["s", 長さm] = まっすぐ / ["a", 半径m, 角度°] = 弧(右へ曲がるのが正)
  // prof: [スタートからの距離m, 道の高さm](溶岩の海が 0)。間はまっすぐ結んでから、なめらかにならす
  const DEFS = {
    magma: {
      key: "magma", icon: "🌋", name: "マグマの谷", W: 9, lava: 0,
      lead: "煮えたぎる溶岩の海をわたる、作り物の世界のコース(約3.9km)。車も信号もなし。ガードレールの外は溶岩。橋の切れ目は、ジャンプ台で飛びこえる",
      segs: [
        ["s", 220], ["a", 160, 35], ["s", 110], ["a", 90, -60], ["s", 140], ["a", 70, 85], ["s", 120],
        ["a", 13, 172], ["s", 150], ["a", 13, -172], ["s", 110], ["a", 110, 40],
        ["s", 240], ["a", 85, -42], ["a", 85, 42], ["s", 280], ["a", 55, 95], ["s", 160],
        ["a", 120, -55], ["s", 90], ["a", 60, 75], ["s", 70], ["a", 60, -80], ["s", 130], ["a", 30, 50], ["a", 30, -50], ["s", 160],
        ["a", 100, 80], ["s", 320], ["a", 150, -45], ["s", 330],
      ],
      prof: [[0, 62], [220, 62], [662, 47], [886, 39], [1224, 21], [1301, 17], [1541, 9.5], [1740, 11.5], [1946, 8.5], [2197, 12], [2480, 18], [2764, 14], [2976, 16], [3436, 33], [3554, 36], [3884, 39]],
      // 区間(レースのテーマ): [テーマの名前, 始まりm]
      secs: [["magma1", 0], ["magma2", 1301], ["magma3", 2197], ["magma4", 2976]],
      bridges: [[1322, 2180]], // 橋(下は溶岩の海。橋げたと柱)
      // ジャンプ(橋が切れている所を、発射台で飛びこえる): [台の先(スタートからm), 切れ目の長さm, 飛ぶ線の高さm(台の先と着地を結んだ線から、いちばん高い所まで)]
      // まっすぐな所だけに置く(空中では曲がれない)
      jumps: [[1796, 42, 3.4]],
      canyon: [2215, 2965], // 岩の谷(両側に高い岩)
      // 落ちてくる物(js/hazard.js): [種類, 始まりm, 終わりm]。meteor 隕石 / lava 溶岩はね(橋の上だけ) / rock 落石(岩の谷だけ)
      // スタートの直後・ヘアピン・ジャンプ台の前後・ゴールの手前には、置かない
      // (岩の谷の きつい S 字(2764〜2816m・半径30m)にも、落石は落とさない)
      hz: [["meteor", 330, 860], ["lava", 1345, 1735], ["lava", 1885, 2165], ["rock", 2240, 2745], ["rock", 2835, 2950], ["meteor", 3010, 3790]],
      arches: [0.14, 0.4, 0.63, 0.9], // 岩の谷の、道をまたぐ岩のアーチ(谷の始まりから終わりまでの、どのあたりか。落石は、この真下には落とさない)
      // レースのテーマ(のぼり旗の色・舞う粒)。fall が負 = 火の粉が上へのぼる
      themes: {
        magma1: { name: "火口のふち", c: [0xff5a1a, 0xffc24a], ban: ["#2a0a05", "#ff5a1a"], dust: [1, 0.55, 0.18], fall: -1.5, size: 0.12, world: "magma" },
        magma2: { name: "溶岩の橋", c: [0xff3a12, 0xffa02a], ban: ["#3a0d05", "#ff8a1a"], dust: [1, 0.48, 0.14], fall: -2.2, size: 0.13, world: "magma" },
        magma3: { name: "黒曜石の谷", c: [0x9a5cff, 0xff6a3a], ban: ["#14101f", "#8a4dff"], dust: [1, 0.6, 0.3], fall: -0.9, size: 0.1, world: "magma" },
        magma4: { name: "噴火口ストレート", c: [0xff2a0a, 0xffd23a], ban: ["#3a0703", "#ffb01a"], dust: [1, 0.5, 0.12], fall: -2.6, size: 0.14, world: "magma" },
      },
      gims: ["tail", "cross", "tail", "sprint", "cross", "tail"], // 置く仕掛け(追い風・横風・区間スプリントだけ。工事・補給所・水たまりは置かない)
      // 光と空(city.js の時間帯の表と同じ形)
      // 上からは、噴煙ごしの冷たい光(青むらさき)。下からは、溶岩の赤い照り返し。岩と乗り手に、青と赤の両方の色がのる
      look: { sky: [[0, "#05040b"], [0.5, "#120a14"], [0.82, "#4a1a10"], [1, "#6a240c"]], fog: 0x260c03, near: 80, far: 1300, hemi: [0x6a6690, 0xff5a1e, 0.9], sun: [0xffcfa8, 0.6, [0.35, 0.75, -0.4]], glow: 1.1, win: 1, ground: 0x120604, photo: 0xffffff },
      // きれいな絵づくり(js/post.js)の仕上げ: 光るのは溶岩の割れ目と明かりだけ(にじみは弱め。強いと、画面じゅうが赤くかすむ)。暗い所は、少し青むらさきに
      post: { exp: 1.15, con: 1.05, sat: 1.12, lift: [0.004, 0.003, 0.014], gain: [1.04, 0.99, 0.94], bloom: 0.22, thr: 1.2, sky: 0.3, ao: 0.9, vig: 0.32, haze: [1.0, 0.45, 0.15, 0.0] },
      mini: { bg: "#1c0705", road: "#ff8a3a", edge: "#3a120a", done: "#7a4a3a" },
    },
  };
  const LIST = Object.keys(DEFS).map((k) => DEFS[k]);
  let pick = "";
  try {
    pick = localStorage.getItem(KEY) || "";
  } catch (e) {}
  if (!DEFS[pick]) pick = "";

  let D = null; // いま走っているワールド(スタートで決まる。なければ null = 実際の街)
  let A = null; // city.js から受け取る道具 { THREE, route, lane, Terrain, Roads }
  let N = 0, SX = null, SZ = null, SY = null, SB = null, grid = null, coarse = null, saved = null;
  let G = null, U = null, sea = null, erupt = null, glowSp = null, dome = null, tNow = 0;
  let jumpM = []; // ジャンプ台の矢印の材質(順に光らせる)
  let JZ = []; // ジャンプ: { i0, i1(台の先・着地の点の番号), k0, a0, a1, l1(台の始まり・台の先・着地・坂の終わり m), g(その間の、もとの道の坂 %), camRight }
  const JK = 7, JL = 8; // 発射台・着地の坂の長さ(点の数。14m・16m)
  const inAir = (al) => JZ.some((j) => al > j.a0 + 0.01 && al < j.a1 - 0.01);

  // ---------- 乱数(いつも同じ世界になるように、種を決めた乱数を使う) ----------
  function rng(seed) {
    let a = seed >>> 0;
    return () => {
      a = (a + 0x6d2b79f5) >>> 0;
      let t = a;
      t = Math.imul(t ^ (t >>> 15), t | 1);
      t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
      return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    };
  }
  const hash = (n) => {
    const s = Math.sin(n * 127.1 + 311.7) * 43758.5453;
    return s - Math.floor(s);
  };

  // ---------- コースの線 ----------
  // 設計は、まっすぐ(曲がり具合 0)と弧(1/半径)のつなぎ。そのままだと、弧の入口で曲がり具合がいきなり変わる(ハンドルを一瞬で切ることになる)ので、
  // 曲がり具合を前後 6m でならしてから、向きと位置を積み上げる(入口・出口で、少しずつ切りこむ・戻す線になる)。DS m ごとの表にする
  const DS = 0.25;
  let PT = null, PIDX = null;
  function path(segs) {
    let ks = [];
    for (const s of segs) {
      const len = s[0] === "s" ? s[1] : Math.abs((s[2] * Math.PI) / 180) * s[1], k = s[0] === "s" ? 0 : Math.sign(s[2]) / s[1];
      const n = Math.max(1, Math.round(len / DS)), kk = (k * len) / (n * DS); // 曲がる角度の合計が、設計どおりになるように
      for (let i = 0; i < n; i++) ks.push(kk);
    }
    for (let pass = 0; pass < 2; pass++) {
      const R = 12, m = ks.length, o = new Float64Array(m), cs = new Float64Array(m + 1);
      for (let i = 0; i < m; i++) cs[i + 1] = cs[i] + ks[i];
      for (let i = 0; i < m; i++) o[i] = (cs[Math.min(m, i + R + 1)] - cs[Math.max(0, i - R)]) / (2 * R + 1);
      ks = o;
    }
    const n = ks.length + 1, X = new Float64Array(n), Z = new Float64Array(n), TH = new Float64Array(n), K = new Float64Array(n);
    let th = 0, x = 0, z = 0;
    for (let i = 0; i < n; i++) {
      (X[i] = x), (Z[i] = z), (TH[i] = th), (K[i] = i === 0 ? ks[0] : i >= ks.length ? ks[ks.length - 1] : (ks[i - 1] + ks[i]) / 2);
      if (i < ks.length) {
        const tm = th + ks[i] * DS * 0.5;
        (x += Math.cos(tm) * DS), (z += Math.sin(tm) * DS), (th += ks[i] * DS);
      }
    }
    return { n, X, Z, TH, K, len: ks.length * DS };
  }
  // city.js の makeRoute へ渡す折れ線: なめらかな線の上の点(まっすぐは 3m ごと、きつい曲がりは 1.5m ごと)
  function polyline(P) {
    const idx = [0];
    let last = 0;
    for (let i = 1; i < P.n - 1; i++) if (i - last >= (Math.abs(P.K[i]) > 0.03 ? 6 : 12)) idx.push(i), (last = i);
    if (P.n - 1 - last < 4) idx.pop();
    idx.push(P.n - 1);
    return idx;
  }
  // 走る線(city.js の「角を丸めた線」のかわり): 地図の折れ線の角を丸める処理は、作り物のなめらかな弧には合わない(弧が、短い直線と小さな角の
  // くり返しになって、車体がカクカク傾く)。設計したなめらかな線を、そのまま 0.5m ごとの点(位置・向き・曲がり具合)にして渡す。形は city.js の smoothRoute と同じ
  function smooth(route) {
    const P = PT, cum = route.cum, L = route.length, SD = 0.5, n = Math.floor(L / SD) + 2;
    if (!P || !PIDX || cum.length !== PIDX.length) return null;
    const XX = new Float32Array(n), ZZ = new Float32Array(n), TX = new Float32Array(n), TZ = new Float32Array(n), K = new Float32Array(n), KN = new Float32Array(n), KP = new Float32Array(n);
    let seg = 0;
    for (let k = 0; k < n; k++) {
      const al = Math.min(L, k * SD);
      while (seg < cum.length - 2 && cum[seg + 1] < al) seg++;
      const f = Math.max(0, Math.min(1, (al - cum[seg]) / Math.max(1e-9, cum[seg + 1] - cum[seg]))), u = PIDX[seg] + (PIDX[seg + 1] - PIDX[seg]) * f, i = Math.min(P.n - 2, Math.floor(u)), g = u - i;
      const th = P.TH[i] + (P.TH[i + 1] - P.TH[i]) * g;
      (XX[k] = P.X[i] + (P.X[i + 1] - P.X[i]) * g), (ZZ[k] = P.Z[i] + (P.Z[i + 1] - P.Z[i]) * g), (TX[k] = Math.cos(th)), (TZ[k] = Math.sin(th)), (K[k] = P.K[i] + (P.K[i + 1] - P.K[i]) * g);
    }
    // 角の内側へ寄せる量を決めるための曲がり具合(前後 6.5m でいちばんきつい所。city.js と同じ決め方)
    const WN = 13, WF = 5;
    for (let k = 0; k < n; k++) {
      let a = 0, b = 0;
      for (let d = -WN; d <= WN; d++) {
        const i = k + d;
        if (i < 0 || i >= n) continue;
        const q = K[i] * Math.min(1, (WN + 1 - Math.abs(d)) / (WN + 1 - WF));
        if (-q > a) a = -q;
        if (q > b) b = q;
      }
      (KN[k] = a), (KP[k] = b);
    }
    const at = (along) => {
      const u = Math.max(0, Math.min(n - 1.0001, along / SD)), i = Math.floor(u), f = u - i;
      const x0 = XX[i], z0 = ZZ[i], x1 = XX[i + 1], z1 = ZZ[i + 1], Ls = Math.hypot(x1 - x0, z1 - z0);
      const mx0 = TX[i] * Ls, mz0 = TZ[i] * Ls, mx1 = TX[i + 1] * Ls, mz1 = TZ[i + 1] * Ls;
      const f2 = f * f, f3 = f2 * f, h00 = 2 * f3 - 3 * f2 + 1, h10 = f3 - 2 * f2 + f, h01 = 3 * f2 - 2 * f3, h11 = f3 - f2;
      const d00 = 6 * f2 - 6 * f, d10 = 3 * f2 - 4 * f + 1, d11 = 3 * f2 - 2 * f;
      let tx = d00 * (x0 - x1) + d10 * mx0 + d11 * mx1, tz = d00 * (z0 - z1) + d10 * mz0 + d11 * mz1, T = Math.hypot(tx, tz);
      if (T < 1e-6) (tx = TX[i] + (TX[i + 1] - TX[i]) * f), (tz = TZ[i] + (TZ[i + 1] - TZ[i]) * f), (T = Math.hypot(tx, tz) || 1);
      return { x: h00 * x0 + h10 * mx0 + h01 * x1 + h11 * mx1, z: h00 * z0 + h10 * mz0 + h01 * z1 + h11 * mz1, tx: tx / T, tz: tz / T, k: K[i] + (K[i + 1] - K[i]) * f, kn: KN[i] + (KN[i + 1] - KN[i]) * f, kp: KP[i] + (KP[i + 1] - KP[i]) * f };
    };
    return { at, K, SD, n };
  }
  // city.js の makeRoute へ渡す形(緯度経度の列)。はじめの点を 0,0 にして、1度 = 110540m(南北)・111320m(東西)で割り戻す
  const toLatLon = (pts) => pts.map(([x, z]) => [-z / 110540, x / 111320]);

  // 中心から左へ off m の線の上の点(コースの外は、端の向きにまっすぐのばす)。乗り手が走る線(city.js の lane)と同じ
  function cl(al, off) {
    const a = Math.max(0, Math.min(D.len, al)), p = A.lane(a, off || 0);
    if (al !== a) (p.x += p.tx * (al - a)), (p.z += p.tz * (al - a));
    return p;
  }
  const alOf = (i) => i * STEP - PRE;
  function deckY(al) {
    const u = Math.max(0, Math.min(N - 1.001, (al + PRE) / STEP)), i = Math.floor(u), f = u - i;
    return SY[i] + (SY[i + 1] - SY[i]) * f;
  }
  const grade = (al) => ((deckY(al + 3) - deckY(al - 3)) / 6) * 100;
  const gkey = (cx, cz) => (cx + 4096) * 8192 + cz + 4096;
  // 点を中心線に投げる: { al: スタートからの距離, lat: 横のずれ(左が正) }。近く(12m以内)に線がなければ null
  const PQ = { al: 0, lat: 0 };
  function proj(x, z) {
    const cx = Math.floor(x / CELL), cz = Math.floor(z / CELL);
    let bi = -1, bd = 1e18;
    for (let i = cx - 1; i <= cx + 1; i++)
      for (let j = cz - 1; j <= cz + 1; j++) {
        const l = grid.get(gkey(i, j));
        if (!l) continue;
        for (let k = 0; k < l.length; k++) {
          const s = l[k], dx = x - SX[s], dz = z - SZ[s], d = dx * dx + dz * dz;
          if (d < bd) (bd = d), (bi = s);
        }
      }
    if (bi < 0) return null;
    let dm = 1e18;
    for (let s = Math.max(0, bi - 1); s <= Math.min(N - 2, bi); s++) {
      const ax = SX[s], az = SZ[s], ex = SX[s + 1] - ax, ez = SZ[s + 1] - az, L2 = ex * ex + ez * ez || 1;
      const t = Math.max(0, Math.min(1, ((x - ax) * ex + (z - az) * ez) / L2)), px = ax + ex * t, pz = az + ez * t, d = (x - px) * (x - px) + (z - pz) * (z - pz);
      if (d < dm) (dm = d), (PQ.al = (s + t) * STEP - PRE), (PQ.lat = ((x - px) * ez - (z - pz) * ex) / Math.sqrt(L2));
    }
    return PQ;
  }
  // コースの線までの、おおよその距離(岩を置く場所決め用。80m より遠ければ 999)と、いちばん近い所の道の高さ
  const CQ = { d: 999, y: 0, al: 0 };
  function near(x, z) {
    const cx = Math.floor(x / 40), cz = Math.floor(z / 40);
    let bd = 1e18, bi = -1;
    for (let i = cx - 2; i <= cx + 2; i++)
      for (let j = cz - 2; j <= cz + 2; j++) {
        const l = coarse.get(gkey(i, j));
        if (!l) continue;
        for (let k = 0; k < l.length; k++) {
          const s = l[k], dx = x - SX[s], dz = z - SZ[s], d = dx * dx + dz * dz;
          if (d < bd) (bd = d), (bi = s);
        }
      }
    if (bi < 0) return (CQ.d = 999), (CQ.y = 0), (CQ.al = 0), CQ;
    return (CQ.d = Math.sqrt(bd)), (CQ.y = SY[bi]), (CQ.al = alOf(bi)), CQ;
  }
  // 地面の高さ(city.js の Terrain.h のかわり): 道とそのまわり(線から12m)は「道の面 − LIFT」。遠くは溶岩の海
  function hAt(x, z) {
    const q = proj(x, z);
    return q ? deckY(q.al) - LIFT : D.lava - 0.5;
  }
  // ガードレール: (x0,z0) から (x1,z1) へ進めるか。進める割合(0〜1)。レールの外へ出る向きのときだけ止める(内へ戻るのは自由)
  function wall(x0, z0, x1, z1) {
    const q1 = proj(x1, z1);
    if (!q1) return 0;
    const l1 = Math.abs(q1.lat), a1 = q1.al, q0 = proj(x0, z0), l0 = q0 ? Math.abs(q0.lat) : 0, a0 = q0 ? q0.al : a1;
    const RAIL = D.W / 2 + 0.5;
    if (l1 > RAIL && l1 > l0) return Math.max(0, Math.min(0.98, (RAIL - l0) / Math.max(1e-3, l1 - l0)));
    // 道の両端(スタートのうしろ・ゴールの先)は、岩でふさがっている
    if ((a1 < 14 - PRE && a1 < a0) || (a1 > D.len + POST - 14 && a1 > a0)) return 0;
    return 1;
  }

  // ---------- city.js の関数を差し替える(走るあいだだけ) ----------
  function install(api) {
    A = api;
    const L = (D.len = A.route.length);
    N = Math.ceil((L + PRE + POST) / STEP) + 1;
    (SX = new Float32Array(N)), (SZ = new Float32Array(N)), (SB = new Uint8Array(N));
    grid = new Map();
    coarse = new Map();
    for (let i = 0; i < N; i++) {
      const al = alOf(i), p = cl(al, 0);
      (SX[i] = p.x), (SZ[i] = p.z);
      SB[i] = D.bridges.some((b) => al >= b[0] && al <= b[1]) ? 1 : 0;
      const k = gkey(Math.floor(p.x / CELL), Math.floor(p.z / CELL));
      if (!grid.has(k)) grid.set(k, []);
      grid.get(k).push(i);
      if (i % 5 === 0) {
        const k2 = gkey(Math.floor(p.x / 40), Math.floor(p.z / 40));
        if (!coarse.has(k2)) coarse.set(k2, []);
        coarse.get(k2).push(i);
      }
    }
    // 高さ: 表の点をまっすぐ結び、前後 24m の平均を3回かけて、坂の変わり目をなめらかにする
    const prof = D.prof, sc = L / prof[prof.length - 1][0];
    const lin = (a) => {
      let j = 0;
      while (j < prof.length - 2 && a > prof[j + 1][0] * sc) j++;
      const a0 = prof[j][0] * sc, a1 = prof[j + 1][0] * sc;
      return prof[j][1] + (prof[j + 1][1] - prof[j][1]) * Math.max(0, Math.min(1, (a - a0) / (a1 - a0)));
    };
    let y = new Float32Array(N);
    for (let i = 0; i < N; i++) y[i] = lin(Math.max(0, Math.min(L, alOf(i))));
    for (let pass = 0; pass < 3; pass++) {
      const o = new Float32Array(N), R = 12;
      for (let i = 0; i < N; i++) {
        let s = 0;
        for (let j = -R; j <= R; j++) s += y[Math.max(0, Math.min(N - 1, i + j))];
        o[i] = s / (2 * R + 1);
      }
      y = o;
    }
    // ジャンプ: 発射台(手前 14m で、せり上がる)→ 空中(道の面はない。高さは放物線)→ 着地の坂(16m で、もとの高さへ)。
    // 乗り手の高さは「道の面の高さ」をたどるので、切れ目の所の高さを放物線にしておけば、全員がその線の上を飛ぶ(沈まない・落ちない)
    JZ = [];
    for (const [aj, len, H] of D.jumps || []) {
      const i0 = Math.round((aj * sc + PRE) / STEP), ng = Math.round(len / STEP), i1 = i0 + ng, Lg = ng * STEP, Lk = JK * STEP, Ll = JL * STEP;
      if (i0 - JK < 2 || i1 + JL > N - 3) continue;
      const bA = y[i0], bB = y[i1], sA = (y[i0 + 1] - y[i0 - 1]) / (2 * STEP), sB = (y[i1 + 1] - y[i1 - 1]) / (2 * STEP);
      const g = ((y[i1 + JL] - y[i0 - JK]) / ((ng + JK + JL) * STEP)) * 100;
      // 台の高さ hk と、着地の坂の高さ hl: 台の先と着地の所で、道の傾きと放物線の傾きがつながるように決める(2つの式を解く)
      const a11 = 2 / Lk + 1 / Lg, a12 = -1 / Lg, b1 = (bB - bA) / Lg + (4 * H) / Lg - sA;
      const a21 = 1 / Lg, a22 = -2 / Ll - 1 / Lg, b2 = (bB - bA) / Lg - (4 * H) / Lg - sB;
      const det = a11 * a22 - a12 * a21, hk = (b1 * a22 - a12 * b2) / det, hl = (a11 * b2 - b1 * a21) / det;
      const yA = bA + hk, yB = bB + hl;
      for (let k = 1; k <= JK; k++) y[i0 - JK + k] += hk * (k / JK) ** 2;
      for (let k = 1; k < ng; k++) {
        const u = k / ng;
        y[i0 + k] = yA + (yB - yA) * u + 4 * H * u * (1 - u);
        SB[i0 + k] = 2; // 2 = 空中(道の面・橋げた・レールを作らない)
      }
      for (let k = 0; k < JL; k++) y[i1 + k] += hl * (1 - k / JL) ** 2;
      JZ.push({ i0, i1, k0: alOf(i0 - JK), a0: alOf(i0), a1: alOf(i1), l1: alOf(i1 + JL), g, hk, hl, H, camRight: 1 });
    }
    SY = y;
    // 飛んでいる間、横から見るカメラの側: そこから いちばん大きく見える火山(高さ ÷ 距離)が、乗り手のうしろに映る側
    // (火山が左にあるなら、カメラは右。cl の2つめは「中心から左へ何m」)
    for (const j of JZ) {
      const m = cl((j.a0 + j.a1) / 2, 0), ml = cl((j.a0 + j.a1) / 2, 1);
      let best = 0;
      for (const v of volcSpots()) {
        const dx = v.x - m.x, dz = v.z - m.z, sc = v.H / Math.max(1, Math.hypot(dx, dz));
        if (sc > best) (best = sc), (j.camRight = dx * (ml.x - m.x) + dz * (ml.z - m.z) > 0 ? 1 : -1);
      }
    }
    const T = A.Terrain, R = A.Roads, RIDE = Object.freeze({ off: D.W / 2 - 0.9, W: D.W });
    saved = { T, R, h: T.h, h0: T.h0, grade: T.grade, ok: T.ok, profAt: T.profAt, ride: R.ride, kindAt: R.kindAt, crossings: R.crossings };
    T.h = T.h0 = hAt;
    T.grade = grade;
    T.ok = () => true;
    T.profAt = (al) => deckY(al) - LIFT;
    R.ride = () => RIDE; // 走る線は、道の左の端から 0.9m(実際の街と同じ決まり)
    R.kindAt = (x, z) => {
      const q = proj(x, z);
      return q && Math.abs(q.lat) <= D.W / 2 ? 0 : -1;
    };
    R.crossings = () => [];
    // きれいな絵づくりの仕上げ(このワールド用)を足す
    try {
      if (typeof Post !== "undefined" && Post.look) Post.look()["world_" + D.key] = D.post;
    } catch (e) {}
  }

  // ---------- 形を作る道具 ----------
  // 点をためて、最後に1つの形にする。岩は、点ごとの向き(法線)を持つので、なめらかな所と、割れた角の両方が出る。
  // glowY = 下からの赤い光が始まる高さ(ふつうは溶岩の海の面で、15m 上まで届く)。
  // 谷では、道のすぐ下に溶岩が流れているものとして、道の高さから始める(壁が近いので、届くのは 8.5m・強さは 0.34 倍。強いと壁が一面オレンジになる)
  const GLOW_CANYON = [8.5, 0.34];
  // のびる数の列(点が増えるたびに、倍の大きさの列へ移す)
  const grow = (T) => {
    const o = { a: new T(6144), n: 0 };
    o.room = (k) => {
      if (o.n + k > o.a.length) {
        const b = new T(Math.max(o.a.length * 2, o.n + k));
        b.set(o.a.subarray(0, o.n)), (o.a = b);
      }
      return o.a;
    };
    o.cut = () => o.a.slice(0, o.n);
    return o;
  };
  // スマホなど(指でさわる画面)では、岩の点の間を広くする(メモリを使いすぎないように)
  const FINE = typeof matchMedia === "function" && matchMedia("(pointer: coarse)").matches ? 2 : 1;
  const COLK = 8; // 岩の色は暗い(0.1 以下)ので、8倍して 0〜255 で持つ(材質の色で 1/8 に戻す)
  // plain = true: 色をそのままの数で持つ(落ちてくる岩の形用)
  function Bag(plain) {
    const p = grow(Float32Array), nm = grow(Float32Array), c = grow(plain ? Float32Array : Uint8Array), rk = grow(Float32Array), ix = grow(Uint32Array);
    // tone = 1: 黒曜石 / sc = 岩はだの絵の大きさ(1 = 11m で1回り)
    const B = { glowY: null, tone: 0, sc: 1 };
    const put = (x, y, z, nx, ny, nz, col, k) => {
      const i = p.n / 3, P = p.room(3), M = nm.room(3), C = c.room(4), R = rk.room(4), cy = B.glowY != null;
      (P[p.n] = x), (P[p.n + 1] = y), (P[p.n + 2] = z), (p.n += 3);
      (M[nm.n] = nx), (M[nm.n + 1] = ny), (M[nm.n + 2] = nz), (nm.n += 3);
      for (let j = 0; j < 3; j++) C[c.n + j] = plain ? col[j] * k : Math.min(255, col[j] * k * COLK * 255 + 0.5);
      (C[c.n + 3] = plain ? 1 : 255), (c.n += 4);
      (R[rk.n] = (y - (cy ? B.glowY : D.lava)) / (cy ? GLOW_CANYON[0] : 15)), (R[rk.n + 1] = cy ? GLOW_CANYON[1] : 1), (R[rk.n + 2] = B.tone), (R[rk.n + 3] = B.sc), (rk.n += 4);
      return i;
    };
    const tri = (a, b, d, col) => {
      const ux = b[0] - a[0], uy = b[1] - a[1], uz = b[2] - a[2], vx = d[0] - a[0], vy = d[1] - a[1], vz = d[2] - a[2];
      let x = uy * vz - uz * vy, y = uz * vx - ux * vz, z = ux * vy - uy * vx;
      const l = Math.hypot(x, y, z) || 1;
      (x /= l), (y /= l), (z /= l);
      const I = ix.room(3);
      for (const q of [a, b, d]) I[ix.n++] = put(q[0], q[1], q[2], x, y, z, col, 1);
    };
    return Object.assign(B, {
      tri,
      // a-b が手前の辺、d-e が奥の辺(a→d, b→e が同じ向き)
      quad(a, b, d, e, col, col2) {
        tri(a, b, d, col), tri(b, e, d, col2 || col);
      },
      // 格子の形(nu × nv 点。g = 位置、m = 向き、k = 点ごとの明るさ)。wrap: まわりが1周つながっている
      grid(g, m, k, nu, nv, wrap, colOf) {
        const o = p.n / 3, I = (ix.room((nu - (wrap ? 0 : 1)) * (nv - 1) * 6), ix);
        for (let i = 0; i < nu * nv; i++) put(g[i * 3], g[i * 3 + 1], g[i * 3 + 2], m[i * 3], m[i * 3 + 1], m[i * 3 + 2], colOf(i), k[i]);
        for (let v = 0; v < nv - 1; v++)
          for (let u = 0; u < nu - (wrap ? 0 : 1); u++) {
            const a = o + v * nu + u, b = o + v * nu + ((u + 1) % nu);
            I.a[I.n++] = b, I.a[I.n++] = a, I.a[I.n++] = b + nu, I.a[I.n++] = a, I.a[I.n++] = a + nu, I.a[I.n++] = b + nu;
          }
      },
      count: () => ix.n / 3,
      points: () => p.n / 3,
      geo(THREE) {
        const g = new THREE.BufferGeometry();
        g.setAttribute("position", new THREE.BufferAttribute(p.cut(), 3));
        g.setAttribute("normal", new THREE.BufferAttribute(nm.cut(), 3));
        g.setAttribute("color", new THREE.BufferAttribute(c.cut(), 4, !plain));
        if (!plain) g.setAttribute("aRock", new THREE.BufferAttribute(rk.cut(), 4));
        g.setIndex(new THREE.BufferAttribute(ix.cut(), 1));
        g.computeBoundingSphere();
        return g;
      },
    });
  }
  // マス(size m)ごとに分けてためる(見えないマスは描かれない)
  function Bags(size) {
    const m = new Map();
    return {
      at(x, z) {
        const k = gkey(Math.floor(x / size), Math.floor(z / size));
        if (!m.has(k)) m.set(k, Bag());
        return m.get(k);
      },
      all: () => [...m.values()],
    };
  }
  // 岩の色(暗い玄武岩。tone: 0=ふつう 1=黒曜石(青みのある黒) 2=赤茶)
  // 明るさは「光をはね返す割合」(0.03 = ほぼ黒)。明るくしすぎると、砂岩に見える
  const ROCK = [
    [[0.034, 0.03, 0.03], [0.05, 0.043, 0.042], [0.024, 0.021, 0.022], [0.062, 0.05, 0.046]],
    [[0.018, 0.018, 0.028], [0.03, 0.029, 0.044], [0.012, 0.012, 0.02], [0.045, 0.04, 0.062]],
    [[0.06, 0.03, 0.022], [0.045, 0.026, 0.02], [0.08, 0.04, 0.026], [0.034, 0.022, 0.019]],
  ];
  const rockCol = (r, tone) => {
    const pal = ROCK[tone || 0], c = pal[Math.floor(r() * pal.length)], k = 0.82 + r() * 0.36;
    return [c[0] * k, c[1] * k, c[2] * k];
  };
  // 場所で決まる岩の色(となりの面と同じ色が続いて、大きな岩はだに見える)。h = 0〜1 の数、v = 細かいむら(0〜1)
  const rockColH = (h, v, tone) => {
    const pal = ROCK[tone || 0], c = pal[Math.floor(h * pal.length) % pal.length], k = 0.88 + v * 0.24;
    return [c[0] * k, c[1] * k, c[2] * k];
  };
  // 場所で決まる、なめらかなむら(0〜1。3方向)
  const h3 = (x, y, z) => {
    let h = Math.imul(x, 374761393) ^ Math.imul(y, 668265263) ^ Math.imul(z, 1440662683);
    h = Math.imul(h ^ (h >>> 13), 1274126177);
    return ((h ^ (h >>> 16)) >>> 0) / 4294967296;
  };
  function vn3(x, y, z) {
    const i = Math.floor(x), j = Math.floor(y), k = Math.floor(z);
    let u = x - i, v = y - j, w = z - k;
    (u = u * u * (3 - 2 * u)), (v = v * v * (3 - 2 * v)), (w = w * w * (3 - 2 * w));
    const a = h3(i, j, k), b = h3(i + 1, j, k), c = h3(i, j + 1, k), d = h3(i + 1, j + 1, k), e = h3(i, j, k + 1), f = h3(i + 1, j, k + 1), g = h3(i, j + 1, k + 1), h = h3(i + 1, j + 1, k + 1);
    const p = a + (b - a) * u, q = c + (d - c) * u, r = e + (f - e) * u, s = g + (h - g) * u, m = p + (q - p) * v;
    return m + (r + (s - r) * v - m) * w;
  }
  const cr = (a, b, c, d, t) => b + 0.5 * t * (c - a + t * (2 * a - 5 * b + 4 * c - d + t * (3 * (b - c) + d - a))); // 4つの点を通る、なめらかな線
  // 格子の点ごとの向き(まわりの面の向きの、広さをかけた平均)
  let gN = new Float32Array(0), gG = new Float32Array(0), gK = new Float32Array(0), gC = new Float32Array(0);
  function gridN(g, nu, nv, wrap, m) {
    m.fill(0, 0, nu * nv * 3);
    for (let v = 0; v < nv - 1; v++)
      for (let u = 0; u < nu - (wrap ? 0 : 1); u++) {
        const a = (v * nu + u) * 3, b = (v * nu + ((u + 1) % nu)) * 3, c = a + nu * 3, d = b + nu * 3;
        // 2本の対角線の外積 = 四角い面の向き × 広さ
        const x1 = g[c] - g[b], y1 = g[c + 1] - g[b + 1], z1 = g[c + 2] - g[b + 2], x2 = g[d] - g[a], y2 = g[d + 1] - g[a + 1], z2 = g[d + 2] - g[a + 2];
        const x = y1 * z2 - z1 * y2, y = z1 * x2 - x1 * z2, z = x1 * y2 - y1 * x2;
        for (const q of [a, b, c, d]) (m[q] += x), (m[q + 1] += y), (m[q + 2] += z);
      }
    // 輪が1つの点に集まる所(先・底): 向きもそろえる
    for (const v of [0, nv - 1]) {
      const a = v * nu * 3, e = a + nu * 3;
      if (!wrap || Math.abs(g[a] - g[a + 3 * (nu >> 1)]) + Math.abs(g[a + 2] - g[a + 3 * (nu >> 1) + 2]) > 1e-4) continue;
      let x = 0, y = 0, z = 0;
      for (let i = a; i < e; i += 3) (x += m[i]), (y += m[i + 1]), (z += m[i + 2]);
      for (let i = a; i < e; i += 3) (m[i] = x), (m[i + 1] = y), (m[i + 2] = z);
    }
    for (let i = 0; i < nu * nv * 3; i += 3) {
      const l = Math.hypot(m[i], m[i + 1], m[i + 2]) || 1;
      (m[i] /= l), (m[i + 1] /= l), (m[i + 2] /= l);
    }
  }
  const room = (n) => {
    if (gG.length < n * 3) (gG = new Float32Array(n * 3)), (gN = new Float32Array(n * 3)), (gK = new Float32Array(n));
  };
  // 格子の形(gG に入っている nu × nv 点)を、本物の岩のように削って、袋へ入れる。
  // snap = 先を折る長さ(m。0 なら折らない)
  // rad = 太さの目安 / rowR(v) = その高さでの太さの割合(細い先は、ひかえめに削る)/ cuts = 割れた平らな面の数
  function carve(bag, nu, nv, rad, rowR, cuts, q, tone, amp, clamp, snap) {
    const g = gG, m = gN, n = nu * nv, f1 = 1.05 / rad, f2 = 2.7 / rad, f3 = 6.5 / rad, sd = q() * 900;
    gridN(g, nu, nv, true, m);
    // 1) 大きな でこぼこ
    for (let i = 0; i < n; i++) {
      const j = i * 3, k = rad * amp * Math.min(1, rowR((i / nu) | 0) * 1.6), x = g[j] + sd, y = g[j + 1] * 0.62, z = g[j + 2];
      const d = k * (0.34 * (vn3(x * f1, y * f1, z * f1) - 0.5) + 0.2 * (0.5 - Math.abs(vn3(x * f2, y * f2, z * f2) * 2 - 1)));
      (g[j] += m[j] * d), (g[j + 1] += m[j + 1] * d * 0.5), (g[j + 2] += m[j + 2] * d);
    }
    // 岩のしん(高さごとの、まん中の点)
    if (gC.length < nv * 3) gC = new Float32Array(nv * 3);
    for (let v = 0; v < nv; v++) {
      let x = 0, y = 0, z = 0;
      for (let u = 0, j = v * nu * 3; u < nu; u++, j += 3) (x += g[j]), (y += g[j + 1]), (z += g[j + 2]);
      (gC[v * 3] = x / nu), (gC[v * 3 + 1] = y / nu), (gC[v * 3 + 2] = z / nu);
    }
    // 2) 平らに割る: えらんだ点の少し内側を通る面で、その外へ出ている所を、面の上まで削る
    for (let c = 0; c < cuts; c++) {
      const v = 1 + Math.floor(q() * (nv - 2)), i0 = (v * nu + Math.floor(q() * nu)) * 3, rr = rad * Math.min(1, rowR(v) * 1.5), rho = rr * (0.6 + q() * 0.9), dep = rr * (0.05 + q() * 0.2);
      let nx = m[i0] + (q() - 0.5) * 0.5, ny = m[i0 + 1] * 0.5 + (q() - 0.4) * 0.5, nz = m[i0 + 2] + (q() - 0.5) * 0.5;
      const l = Math.hypot(nx, ny, nz) || 1;
      (nx /= l), (ny /= l), (nz /= l);
      const px = g[i0], py = g[i0 + 1], pz = g[i0 + 2], off = px * nx + py * ny + pz * nz - dep, r2 = rho * rho;
      for (let v = 0; v < nv; v++) {
        // 削る向き: 面にまっすぐではなく、その高さの岩のしんへ向かって削る(針のように飛び出す所ができない)
        const cx = gC[v * 3] - px, cy = gC[v * 3 + 1] - py, cz = gC[v * 3 + 2] - pz, sc = (cx + px) * nx + (cy + py) * ny + (cz + pz) * nz - off;
        for (let i = v * nu * 3, e1 = i + nu * 3; i < e1; i += 3) {
          const dx = g[i] - px, dy = (g[i + 1] - py) * 0.6, dz = g[i + 2] - pz, d2 = dx * dx + dy * dy + dz * dz;
          if (d2 > r2) continue;
          const s = g[i] * nx + g[i + 1] * ny + g[i + 2] * nz - off;
          if (s <= 0) continue;
          const e = d2 / r2, w = (e < 0.6 ? 1 : 1 - (e - 0.6) / 0.4) * (sc < 0 ? s / (s - sc) : 0);
          (g[i] += (cx + px - g[i]) * w), (g[i + 1] += (cy + py - g[i + 1]) * w), (g[i + 2] += (cz + pz - g[i + 2]) * w);
        }
      }
    }
    // とがった先は、ななめに折れている(1〜2回、上向きのななめの面で切る)
    for (let c = snap ? 1 + Math.floor(q() * 2) : 0; c > 0; c--) {
      const a = q() * 6.283, t = 0.35 + q() * 0.75, nx = Math.cos(a) * Math.sin(t), nz = Math.sin(a) * Math.sin(t), ny = Math.cos(t), e = (nv - 1) * nu * 3, off = g[e] * nx + g[e + 1] * ny + g[e + 2] * nz - snap * (0.6 + q() * 0.8);
      // 面より上の点は、面の下のしん(軸の上の点)へ向かって、面の上まで下ろす
      let k = nv - 1;
      while (k > 0 && gC[k * 3] * nx + gC[k * 3 + 1] * ny + gC[k * 3 + 2] * nz - off > -snap * 0.5) k--;
      const cx = gC[k * 3], cy = gC[k * 3 + 1], cz = gC[k * 3 + 2], sc = cx * nx + cy * ny + cz * nz - off;
      for (let i = 0; i < n * 3 && sc < 0; i += 3) {
        const s = g[i] * nx + g[i + 1] * ny + g[i + 2] * nz - off, w = s / (s - sc);
        if (s > 0) (g[i] += (cx - g[i]) * w), (g[i + 1] += (cy - g[i + 1]) * w), (g[i + 2] += (cz - g[i + 2]) * w);
      }
    }
    // 3) 細かい でこぼこと、点ごとの明るさ(へこんだ所は暗く)
    gridN(g, nu, nv, true, m);
    for (let i = 0; i < n; i++) {
      const j = i * 3, k = rad * amp * Math.min(1, rowR((i / nu) | 0) * 1.6), a = vn3(g[j] * f2 + sd, g[j + 1] * f2 * 0.7, g[j + 2] * f2), b = vn3(g[j] * f3, g[j + 1] * f3 * 0.8 + sd, g[j + 2] * f3);
      const d = k * (0.07 * (a - 0.5) + 0.05 * (b - 0.5));
      (g[j] += m[j] * d), (g[j + 1] += m[j + 1] * d), (g[j + 2] += m[j + 2] * d);
      gK[i] = 0.72 + 0.34 * a + 0.26 * b;
    }
    if (clamp) for (let i = 0; i < n * 3; i += 3) clamp(g, i);
    gridN(g, nu, nv, true, m);
    const c0 = rockCol(q, tone), c1 = rockCol(q, tone), mix = [0, 0, 0], fc = 0.8 / rad;
    bag.grid(g, m, gK, nu, nv, true, (i) => {
      const t = vn3(g[i * 3] * fc + 7, g[i * 3 + 1] * fc * 0.6, g[i * 3 + 2] * fc);
      for (let j = 0; j < 3; j++) mix[j] = c0[j] + (c1[j] - c0[j]) * t;
      return mix;
    });
  }
  // とがった岩の、おおまかな形: 下の輪から上へ細くなる(6〜7角。点を少しずらす)
  function cage(x, z, yb, h, rad, r, blunt) {
    const n = 6 + Math.floor(r() * 2), TT = blunt ? [0, 0.34, 0.7, 1] : [0, 0.3, 0.62, 0.88], RR = blunt ? [1.12, 1, 0.9, 0.78] : [1, 0.72, 0.42, 0.17];
    const lx = (r() - 0.5) * rad * (blunt ? 0.2 : 0.9), lz = (r() - 0.5) * rad * (blunt ? 0.2 : 0.9), a0 = r() * 6.283, rings = [];
    for (let k = 0; k < TT.length; k++) {
      const ring = [];
      for (let i = 0; i < n; i++) {
        const a = a0 + (i / n) * 6.283 + (r() - 0.5) * 0.35, rr = rad * RR[k] * (0.8 + r() * 0.42);
        ring.push([x + lx * TT[k] + Math.cos(a) * rr, yb + h * TT[k] + (k ? (r() - 0.5) * h * 0.07 : 0), z + lz * TT[k] + Math.sin(a) * rr]);
      }
      rings.push(ring);
    }
    const apex = [x + lx, yb + h * (blunt ? 1 : 1.02), z + lz];
    rings.push(new Array(n).fill(apex));
    // 輪から輪までの長さ(面にそって)。点を、同じくらいの間で並べるため
    const S = [0];
    for (let k = 1; k < rings.length; k++) S.push(S[k - 1] + Math.hypot(rad * ((RR[k] || 0) - RR[k - 1]), h * ((k < 4 ? TT[k] : 1) - TT[k - 1])));
    return { n, rings, RR: [...RR, 0], S };
  }
  // おおまかな形を、edge m ごとの細かい格子にして、削る
  function rockOf(bag, C, rad, edge, q, tone, cuts, clamp) {
    const nu = Math.max(9, Math.min(36, Math.round((6 * rad) / edge))), nv = Math.max(7, Math.min(40, Math.round(C.S[4] / edge)));
    room(nu * nv);
    const kOf = (v) => {
      const s = (v / (nv - 1)) * C.S[4];
      let k = 0;
      while (k < 3 && s > C.S[k + 1]) k++;
      return k + (s - C.S[k]) / Math.max(1e-6, C.S[k + 1] - C.S[k]);
    };
    const n = C.n, R = C.rings, RW = [];
    for (let v = 0; v < nv; v++) {
      const kk = Math.min(3.9999, kOf(v)), k = Math.floor(kk), t = kk - k, A0 = R[Math.max(0, k - 1)], A1 = R[k], A2 = R[k + 1], A3 = R[Math.min(4, k + 2)];
      RW.push(v === nv - 1 ? 0 : C.RR[k] + (C.RR[k + 1] - C.RR[k]) * t);
      for (let u = 0; u < nu; u++) {
        const w = (u / nu) * n, i = Math.floor(w), f = w - i, i0 = (i + n - 1) % n, i1 = i % n, i2 = (i + 1) % n, i3 = (i + 2) % n, o = (v * nu + u) * 3;
        for (let c = 0; c < 3; c++) {
          const e = (Q) => cr(Q[i0][c], Q[i1][c], Q[i2][c], Q[i3][c], f);
          gG[o + c] = v === nv - 1 ? R[4][0][c] : cr(e(A0), e(A1), e(A2), e(A3), t);
        }
      }
    }
    carve(bag, nu, nv, rad, (v) => RW[v], cuts, q, tone, 1, clamp, C.RR[3] < 0.5 ? rad * 0.42 : 0);
  }
  // とがった岩: まん中の大きな岩と、足もとに寄りそう小さな岩。far = 道からの距離(m)。遠いほど、点の間を広くする(画面での細かさは同じくらい)
  function spire(bag, x, z, yb, h, rad, r, tone, blunt, far, clamp) {
    const C = cage(x, z, yb, h, rad, r, blunt);
    for (let i = C.n * 14; i > 0; i--) r(), r(); // 前の作り方と同じ数だけ乱数を進める(ほかの岩の場所が変わらないように)
    const q = rng(Math.floor(x * 7310 + z * 1970 + h * 73)), edgeOf = (R) => Math.max(0.45, (far || 0) * 0.034, R * (far > 60 ? 0.26 : 0.21)) * FINE;
    (bag.tone = tone === 1 ? 1 : 0), (bag.sc = Math.max(1, Math.min(5, (far || 0) / 45)));
    rockOf(bag, C, rad, edgeOf(rad), q, tone, 10 + Math.floor(q() * 8), clamp);
    for (let k = blunt || rad < 1.8 ? 0 : 1 + Math.floor(q() * 3); k > 0; k--) {
      const a = q() * 6.283, d = rad * (0.5 + q() * 0.3), r2 = rad * (0.3 + q() * 0.2), h2 = h * (0.24 + q() * 0.4);
      rockOf(bag, cage(x + Math.cos(a) * d, z + Math.sin(a) * d, yb, h2, r2, q, q() < 0.25), r2, Math.max(edgeOf(r2), r2 * 0.31 * FINE), q, tone, 6 + Math.floor(q() * 5), clamp);
    }
    (bag.tone = 0), (bag.sc = 1);
  }
  // 点の列にそった、岩の管(アーチ・柱)
  function tube(bag, pts, rads, r, tone, n, edge) {
    n = n || 6;
    for (let i = pts.length * n * 2 + (pts.length - 1) * n * 4; i > 0; i--) r(); // (乱数の数を、前の作り方とそろえる)
    const q = rng(Math.floor(pts[0][0] * 7310 + pts[0][2] * 1970)), K = pts.length, L = [0];
    for (let k = 1; k < K; k++) L.push(L[k - 1] + Math.hypot(pts[k][0] - pts[k - 1][0], pts[k][1] - pts[k - 1][1], pts[k][2] - pts[k - 1][2]));
    const rm = Math.max(...rads), nu = Math.max(12, Math.min(48, Math.round((6 * rm) / edge))), nv = Math.max(8, Math.min(120, Math.round(L[K - 1] / edge)));
    room(nu * nv);
    const at = (v, o) => {
      const s = (Math.max(0, Math.min(nv - 1, v)) / (nv - 1)) * L[K - 1];
      let k = 0;
      while (k < K - 2 && s > L[k + 1]) k++;
      const t = (s - L[k]) / (L[k + 1] - L[k]), a = pts[Math.max(0, k - 1)], b = pts[k], c = pts[k + 1], d = pts[Math.min(K - 1, k + 2)];
      for (let j = 0; j < 3; j++) o[j] = cr(a[j], b[j], c[j], d[j], t);
      return cr(rads[Math.max(0, k - 1)], rads[k], rads[k + 1], rads[Math.min(K - 1, k + 2)], t);
    };
    const o = [0, 0, 0], o0 = [0, 0, 0], o1 = [0, 0, 0];
    for (let v = 0; v < nv; v++) {
      const rad = at(v, o);
      at(v - 0.5, o0), at(v + 0.5, o1);
      let tx = o1[0] - o0[0], ty = o1[1] - o0[1], tz = o1[2] - o0[2];
      const tl = Math.hypot(tx, ty, tz) || 1;
      (tx /= tl), (ty /= tl), (tz /= tl);
      // 向きに直角な2本の軸
      let ux = -tz, uz = tx;
      const ul = Math.hypot(ux, uz);
      if (ul < 1e-3) (ux = 1), (uz = 0);
      else (ux /= ul), (uz /= ul);
      const vx = ty * uz, vy = tz * ux - tx * uz, vz = -ty * ux;
      for (let u = 0; u < nu; u++) {
        const a = (u / nu) * 6.283185, c = Math.cos(a) * rad, s = Math.sin(a) * rad, j = (v * nu + u) * 3;
        (gG[j] = o[0] + ux * c + vx * s), (gG[j + 1] = o[1] + vy * s), (gG[j + 2] = o[2] + uz * c + vz * s);
      }
    }
    bag.tone = tone === 1 ? 1 : 0;
    carve(bag, nu, nv, rm, () => 0.8, Math.round(L[K - 1] / rm) * 3, q, tone, 0.8);
    bag.tone = 0;
  }

  // 落ちてくる岩の形(半径 約1 の、割れた岩。js/hazard.js が使う)。色は、点ごとの明るさだけ
  function boulder(THREE) {
    const nu = 44, nv = 27, b = Bag(true), q = rng(4711);
    room(nu * nv);
    for (let v = 0; v < nv; v++) {
      const t = (v / (nv - 1)) * Math.PI, w = v === 0 || v === nv - 1 ? 0 : Math.sin(t) * 1.04;
      for (let u = 0; u < nu; u++) {
        const a = (u / nu) * 6.283185, j = (v * nu + u) * 3;
        (gG[j] = Math.cos(a) * w), (gG[j + 1] = -Math.cos(t) * 0.94), (gG[j + 2] = Math.sin(a) * w);
      }
    }
    carve(b, nu, nv, 1, (v) => Math.sin((v / (nv - 1)) * Math.PI), 18, q, 0, 1.1);
    const g = b.geo(THREE), c = new Float32Array(nu * nv * 3);
    for (let i = 0; i < c.length; i++) c[i] = gK[(i / 3) | 0] * 0.86;
    g.setAttribute("color", new THREE.BufferAttribute(c, 3));
    return g;
  }

  // ---------- 材質 ----------
  // 岩はだの絵(assets/world/rock.jpg): R,G = 横・たての傾き、B = くぼみ(暗い)〜出っぱり(明るい)。このアプリ用に、計算で作った物(写真や素材は使っていない)。
  // 読みこむまでは、平らな岩として描く(uRockOn = 0)
  let rockT = null;
  const rockOn = { value: 0 };
  function rockTex(THREE) {
    if (!rockT) {
      rockT = new THREE.TextureLoader().load("assets/world/rock.jpg", () => (rockOn.value = 1));
      rockT.wrapS = rockT.wrapT = THREE.RepeatWrapping;
      rockT.anisotropy = 8;
    }
    return rockT;
  }
  // 岩: 形の面に、岩はだの絵を3方向(東西・上・南北)から映す。大きい模様(11m で1回り)と細かい模様(1.9m)の2枚重ね。
  // 溶岩に近い足もとは、下からの赤い光を受ける(下や横を向いた面ほど明るい。くぼみは暗い)。溶岩にふれる所と、深い割れ目の奥は、赤く焼けている
  // far = 遠くの大きな山(火山)用: ふつうのかすみ(1.3km で見えなくなる)をかけず、もっと遠くまで、うすく かすませる(コースのどこからでも、山の影が見える)
  function rockMat(THREE, far) {
    const m = new THREE.MeshStandardMaterial({ color: new THREE.Color().setRGB(1 / COLK, 1 / COLK, 1 / COLK), vertexColors: true, roughness: 0.9, metalness: 0, side: THREE.DoubleSide, fog: !far });
    const tex = rockTex(THREE);
    m.onBeforeCompile = (sh) => {
      sh.uniforms.uGlow = U.glow;
      sh.uniforms.uRock = { value: tex };
      sh.uniforms.uRockOn = rockOn;
      if (far) {
        sh.uniforms.uHaze = U.haze;
        sh.fragmentShader = sh.fragmentShader
          .replace("#include <common>", "#include <common>\nuniform vec3 uHaze;")
          .replace("#include <fog_fragment>", "#include <fog_fragment>\n{ float hd = length(vViewPosition); gl_FragColor.rgb = mix(gl_FragColor.rgb, uHaze, clamp((hd - 200.0) / 1900.0, 0.0, 0.84)); }");
      }
      sh.vertexShader = sh.vertexShader
        .replace("#include <common>", "#include <common>\nattribute vec4 aRock;\nvarying vec3 vRP;\nvarying vec3 vRN;\nvarying vec4 vRk;")
        .replace("#include <begin_vertex>", "#include <begin_vertex>\nvRP = (modelMatrix * vec4(transformed, 1.0)).xyz;\nvRN = mat3(modelMatrix) * objectNormal;\nvRk = aRock;");
      sh.fragmentShader = sh.fragmentShader
        .replace(
          "#include <common>",
          `#include <common>
          varying vec3 vRP; varying vec3 vRN; varying vec4 vRk; uniform float uGlow, uRockOn; uniform sampler2D uRock;
          // 3方向から映した岩はだ。xyz = 傾き(世界の向き)、w = くぼみ〜出っぱり
          vec4 rkTri(vec3 p, vec3 w){
            vec3 a = texture2D(uRock, p.zy).xyz, b = texture2D(uRock, p.xz + 0.37).xyz, c = texture2D(uRock, p.xy + vec2(0.71, 0.0)).xyz;
            a.xy = a.xy * 2.0 - 1.0; b.xy = b.xy * 2.0 - 1.0; c.xy = c.xy * 2.0 - 1.0;
            return vec4(w.x * vec3(0.0, a.y, a.x) + w.y * vec3(b.x, 0.0, b.y) + w.z * vec3(c.x, c.y, 0.0), w.x * a.z + w.y * b.z + w.z * c.z);
          }`
        )
        .replace(
          "#include <map_fragment>",
          `vec3 rkN; float rkA, rkB;
          {
            vec3 n0 = normalize(vRN) * (gl_FrontFacing ? 1.0 : -1.0), nf = normalize(cross(dFdx(vRP), dFdy(vRP)));
            n0 = normalize(mix(n0, dot(nf, n0) < 0.0 ? -nf : nf, 0.35)); // 形の面の角を、少しだけ残す
            vec3 w = pow(abs(n0), vec3(5.0)); w /= w.x + w.y + w.z;
            vec4 a = mix(vec4(0.0, 0.0, 0.0, 0.5), rkTri(vRP / (11.0 * vRk.w), w), uRockOn), b = mix(vec4(0.0, 0.0, 0.0, 0.5), rkTri(vRP / (1.9 * vRk.w) + 0.19, w), uRockOn);
            float nr = 1.0 - smoothstep(9.0, 42.0, length(vViewPosition) / vRk.w); // 細かい模様は、近くだけ(遠くでは、ぶつぶつに見えるので弱める)
            b = mix(vec4(0.0, 0.0, 0.0, 0.6), b, 0.12 + 0.88 * nr);
            vec3 g = a.xyz * 1.6 + b.xyz * 0.8;
            g -= n0 * dot(g, n0);
            rkN = normalize(n0 - g); rkA = a.w; rkB = b.w;
          }`
        )
        .replace(
          "#include <color_fragment>",
          `#include <color_fragment>
          diffuseColor.rgb *= mix(0.4, 1.55, rkA) * mix(0.66, 1.26, rkB);
          // 上を向いた面に、灰がうすく積もる
          diffuseColor.rgb = mix(diffuseColor.rgb, vec3(0.088, 0.08, 0.078) * mix(0.7, 1.2, rkB), smoothstep(0.5, 0.95, rkN.y) * smoothstep(0.3, 0.62, rkA) * (0.72 - 0.5 * vRk.z));`
        )
        .replace("#include <roughnessmap_fragment>", "#include <roughnessmap_fragment>\nroughnessFactor = mix(mix(0.95, 0.72, rkA), mix(0.62, 0.26, rkA), vRk.z); roughnessFactor = mix(roughnessFactor, 0.92, smoothstep(40.0, 260.0, length(vViewPosition)));")
        .replace("#include <normal_fragment_maps>", "normal = normalize((viewMatrix * vec4(rkN, 0.0)).xyz);")
        .replace(
          "#include <emissivemap_fragment>",
          `#include <emissivemap_fragment>
          {
            float g = 1.0 - smoothstep(0.0, 1.0, vRk.x), occ = mix(0.25, 1.15, rkA) * mix(0.6, 1.2, rkB);
            totalEmissiveRadiance += vec3(1.0, 0.2, 0.025) * uGlow * vRk.y * (g * g * 1.1 + g * 0.1) * clamp(0.55 - 0.7 * rkN.y, 0.04, 1.0) * occ * occ;
            // 溶岩にふれている所: 出っぱりは冷えて黒い皮になり、くぼみと割れ目が焼けている(前は一面が同じ明るさで、岩のでこぼこが消えていた)
            float hot = 1.0 - smoothstep(0.0, 0.075, vRk.x + (rkA - 0.5) * 0.09);
            totalEmissiveRadiance += vec3(1.9, 0.38, 0.036) * uGlow * vRk.y * hot * (0.07 + 0.93 * smoothstep(0.6, 0.26, rkA * 0.55 + rkB * 0.45));
            totalEmissiveRadiance += vec3(2.2, 0.46, 0.045) * uGlow * vRk.y * smoothstep(0.17, 0.05, rkA) * smoothstep(0.35, 0.95, g);                      // 割れ目の奥
          }`
        );
    };
    m.customProgramCacheKey = () => "worldRock" + (far ? "F" : "");
    return m;
  }
  // 溶岩の海: 冷えて黒くなった皮のすきまから、明るい溶岩がのぞく。皮はゆっくり流れる。遠くは、細かい模様をならす(ちらつかない)
  function lavaMat(THREE) {
    const m = new THREE.MeshBasicMaterial({ color: 0xffffff });
    m.onBeforeCompile = (sh) => {
      sh.uniforms.uLavaT = U.time;
      sh.uniforms.uCamH = U.camH;
      sh.uniforms.uPix = U.pix;
      sh.vertexShader = sh.vertexShader
        .replace("#include <common>", "#include <common>\nvarying vec2 vLavaW;\nvarying float vLavaD;")
        .replace("#include <project_vertex>", "#include <project_vertex>\nvLavaW = (modelMatrix * vec4(transformed, 1.0)).xz;\nvLavaD = -mvPosition.z;");
      sh.fragmentShader = sh.fragmentShader
        .replace(
          "#include <common>",
          `#include <common>
          varying vec2 vLavaW; varying float vLavaD; uniform float uLavaT, uCamH, uPix;
          float lvHash(vec2 p){ p = fract(p * vec2(123.34, 456.21)); p += dot(p, p + 45.32); return fract(p.x * p.y); }
          float lvNoise(vec2 p){ vec2 i = floor(p), f = fract(p); f = f * f * (3.0 - 2.0 * f);
            return mix(mix(lvHash(i), lvHash(i + vec2(1.0, 0.0)), f.x), mix(lvHash(i + vec2(0.0, 1.0)), lvHash(i + vec2(1.0, 1.0)), f.x), f.y); }
          float lvFbm(vec2 p){ float a = 0.5, s = 0.0; for (int i = 0; i < 4; i++) { s += a * lvNoise(p); p = p * 2.03 + vec2(17.1, 9.2); a *= 0.5; } return s; }
          vec2 lvCell(vec2 p){ vec2 i = floor(p), f = fract(p); float d1 = 9.0, d2 = 9.0;
            for (int y = -1; y <= 1; y++) for (int x = -1; x <= 1; x++) { vec2 g = vec2(float(x), float(y)); vec2 o = vec2(lvHash(i + g), lvHash(i + g + 31.7)); vec2 r = g + o - f; float d = dot(r, r);
              if (d < d1) { d2 = d1; d1 = d; } else if (d < d2) { d2 = d; } }
            return vec2(sqrt(d1), sqrt(d2)); }
          vec3 lavaColor(vec2 w, float t, float dist){
            vec2 big = w / 120.0;
            float heat = lvFbm(big + vec2(t * 0.003, -t * 0.002));             // 大きなむら: 熱い所は、皮が割れて溶岩がのぞく
            float river = 1.0 - smoothstep(0.0, 0.07, abs(lvFbm(big * 0.5 + 3.7) - 0.5)); // 明るい溶岩の川(細い帯)
            float open = clamp(smoothstep(0.52, 0.74, heat) + river * 0.9, 0.0, 1.0);     // 1 = 皮のない、むき出しの溶岩(全体の2〜3割)
            vec3 cool = vec3(0.02, 0.008, 0.007), ember = vec3(0.5, 0.055, 0.006), hot = vec3(1.7, 0.36, 0.03), white = vec3(2.7, 1.1, 0.2);
            vec3 far = mix(vec3(0.1, 0.02, 0.008), vec3(1.0, 0.22, 0.026), open);          // 遠くの色(細かい模様をならした色)
            float foot = dist * dist * uPix / max(uCamH, 2.0);                 // 画面の1点が、溶岩の上で何mにあたるか
            float lod = smoothstep(1.6, 9.0, foot);
            if (lod > 0.995) return far;
            vec2 p = (w + vec2(t * 0.5, t * 0.2)) / 17.0;
            p += (vec2(lvFbm(p * 0.6 + t * 0.02), lvFbm(p * 0.6 + 7.3 - t * 0.017)) - 0.5) * 1.7;
            vec2 c = lvCell(p);
            float crack = 1.0 - smoothstep(0.012, 0.1 + 0.19 * open, c.y - c.x); // 皮の割れ目(むき出しの所ほど広い)
            float glow = crack * (0.5 + 0.5 * open) + open * 0.3 + 0.05 * lvNoise(p * 7.0);
            glow *= 0.86 + 0.14 * sin(t * 1.3 + heat * 9.0 + c.x * 5.0);
            vec3 col = mix(cool, ember, smoothstep(0.02, 0.3, glow));   // 冷えた皮 → 暗い赤
            col = mix(col, hot, smoothstep(0.3, 0.78, glow));           // → オレンジ
            col = mix(col, white, smoothstep(0.9, 1.3, glow));          // → 割れ目のまん中だけ、白っぽい黄色
            col += cool * 1.6 * lvNoise(p * 3.1) * (1.0 - min(1.0, glow * 3.0)); // 皮の板ごとの、うすい濃淡
            return mix(col, far, lod);
          }`
        )
        .replace("#include <color_fragment>", "#include <color_fragment>\ndiffuseColor.rgb = lavaColor(vLavaW, uLavaT, vLavaD);");
    };
    return m;
  }
  // 道の面の絵: 黒い玄武岩の舗装(細かい粒)。ひびと、うすい でこぼこは、deckMat で岩はだの絵から
  function deckTex(THREE) {
    const cv = document.createElement("canvas");
    cv.width = cv.height = 512;
    const c = cv.getContext("2d"), r = rng(77);
    c.fillStyle = "#2c2725";
    c.fillRect(0, 0, 512, 512);
    for (let i = 0; i < 9000; i++) {
      const v = 26 + Math.floor(r() * 46), s = r() < 0.08 ? 3 : r() < 0.4 ? 2 : 1;
      c.fillStyle = `rgba(${v + 8},${v + 2},${v},${0.25 + r() * 0.5})`;
      c.fillRect(r() * 512, r() * 512, s, s);
    }
    const t = new THREE.CanvasTexture(cv);
    t.wrapS = t.wrapT = THREE.RepeatWrapping;
    t.encoding = THREE.sRGBEncoding;
    t.anisotropy = 8;
    return t;
  }
  function deckMat(THREE) {
    const m = new THREE.MeshStandardMaterial({ map: deckTex(THREE), roughness: 0.86, metalness: 0.04 }), tex = rockTex(THREE);
    m.onBeforeCompile = (sh) => {
      sh.uniforms.uRock = { value: tex };
      sh.uniforms.uRockOn = rockOn;
      sh.vertexShader = sh.vertexShader.replace("#include <common>", "#include <common>\nvarying vec3 vRP;").replace("#include <begin_vertex>", "#include <begin_vertex>\nvRP = (modelMatrix * vec4(transformed, 1.0)).xyz;");
      sh.fragmentShader = sh.fragmentShader
        .replace("#include <common>", "#include <common>\nvarying vec3 vRP; uniform float uRockOn; uniform sampler2D uRock;\nvec3 dkS; float dkC;")
        .replace(
          "#include <map_fragment>",
          `#include <map_fragment>
          {
            // 7m で1回りの大きな絵と、向きを変えた 2.3m の絵。深い割れ目 = 道のひび
            vec3 a = texture2D(uRock, vRP.xz / 7.3).xyz, b = texture2D(uRock, vec2(vRP.z * 0.8 - vRP.x * 0.6, vRP.x * 0.8 + vRP.z * 0.6) / 2.3).xyz;
            float big = texture2D(uRock, vRP.xz / 61.0 + 0.31).z;
            dkC = smoothstep(0.2, 0.06, a.z) * uRockOn;
            dkS = vec3((a.x * 2.0 - 1.0) * 0.22 + (b.x * 2.0 - 1.0) * 0.12, 0.0, (a.y * 2.0 - 1.0) * 0.22) * uRockOn;
            diffuseColor.rgb *= mix(1.0, mix(0.7, 1.3, big) * mix(0.82, 1.14, b.z) * (1.0 - 0.72 * dkC), uRockOn);
          }`
        )
        .replace("#include <roughnessmap_fragment>", "#include <roughnessmap_fragment>\nroughnessFactor = mix(roughnessFactor, 0.97, dkC);")
        .replace("#include <normal_fragment_maps>", "#include <normal_fragment_maps>\nnormal = normalize(normal - (viewMatrix * vec4(dkS, 0.0)).xyz * (1.0 - smoothstep(18.0, 70.0, length(vViewPosition))));");
    };
    m.customProgramCacheKey = () => "worldDeck";
    return m;
  }
  // 光る結晶: 六角の柱。中のにごり(白いもや)と割れを、面の奥にずらして見せる。根もとは暗く、先ほど澄んで明るい。ふちは、光が集まって細く光る
  function cryMat(THREE) {
    const m = new THREE.MeshStandardMaterial({ color: 0xffffff, roughness: 0.14, metalness: 0, envMapIntensity: 1.6 }), tex = rockTex(THREE);
    m.onBeforeCompile = (sh) => {
      sh.uniforms.uRock = { value: tex };
      sh.uniforms.uRockOn = rockOn;
      sh.uniforms.uGlow = U.glow;
      sh.vertexShader = sh.vertexShader.replace("#include <common>", "#include <common>\nattribute vec4 aCry;\nattribute float aCw;\nvarying float vCw;\nvarying vec4 vCy;\nvarying vec3 vCp;\nvarying vec3 vCn;").replace("#include <begin_vertex>", "#include <begin_vertex>\nvCy = aCry; vCw = aCw;\nvCp = (modelMatrix * vec4(transformed, 1.0)).xyz;\nvCn = normal;");
      sh.fragmentShader = sh.fragmentShader
        .replace("#include <common>", "#include <common>\nvarying vec4 vCy; varying float vCw; varying vec3 vCp; varying vec3 vCn; uniform float uRockOn, uGlow; uniform sampler2D uRock;\nvec3 cyE;")
        .replace(
          "#include <map_fragment>",
          `{
            vec3 V = normalize(vCp - cameraPosition), N = normalize(vCn), R = refract(V, N, 0.65);
            float t = clamp(vCy.y / vCy.z, 0.0, 1.0), fr = pow(1.0 - abs(dot(V, N)), 3.0);
            // 面の奥 7cm・20cm・45cm の、にごりと割れ(見る向きで、ずれて見える)
            vec3 q1 = vCp + R * 0.07, q2 = vCp + R * 0.2, q3 = vCp + R * 0.45;
            float a1 = texture2D(uRock, vec2(q1.x + q1.z, q1.y * 0.7) * 0.62 + vCy.w).z, a2 = texture2D(uRock, vec2(q2.x - q2.z, q2.y * 0.55) * 0.47 + vCy.w * 1.7).z, a3 = texture2D(uRock, vec2(q3.x + q3.z, q3.y * 0.35) * 0.23 + vCy.w * 2.9).z;
            float veil = smoothstep(0.55, 0.95, a1) * 0.45 + smoothstep(0.5, 0.95, a2) * 0.5 + smoothstep(0.45, 0.9, a3) * 0.55, flaw = smoothstep(0.2, 0.07, a1) + 0.7 * smoothstep(0.2, 0.07, a2);
            veil = mix(0.6, veil, uRockOn); flaw *= uRockOn;
            vec3 deep = vec3(0.055, 0.008, 0.2), mid = vec3(0.27, 0.05, 0.74), tip = vec3(0.72, 0.42, 1.25);
            vec3 body = mix(mix(deep, mid, smoothstep(0.02, 0.6, t)), tip, smoothstep(0.62, 1.02, t) * 0.6);
            float edge = smoothstep(0.03, 0.004, vCw - abs(vCy.x)) * (0.25 + 0.75 * t);
            diffuseColor.rgb = body * 0.35 + 0.02;
            cyE = body * (0.3 + 0.95 * veil * veil) + vec3(0.75, 0.55, 1.15) * (flaw * 0.22 * (0.3 + t) + edge * 0.5) + body * fr * 0.7;
            // 根もとは、下の溶岩の赤い光が入りこむ
            cyE += vec3(1.0, 0.2, 0.03) * uGlow * 0.42 * pow(1.0 - t, 3.0) * (0.35 + veil);
          }`
        )
        .replace("#include <roughnessmap_fragment>", "#include <roughnessmap_fragment>\nroughnessFactor = 0.1 + 0.25 * texture2D(uRock, vec2(vCp.x + vCp.z, vCp.y) * 1.3).z;")
        .replace("#include <emissivemap_fragment>", "#include <emissivemap_fragment>\ntotalEmissiveRadiance += cyE;");
    };
    m.customProgramCacheKey = () => "worldCry";
    return m;
  }
  const hdr = (THREE, r, g, b, o) => new THREE.MeshBasicMaterial(Object.assign({ color: new THREE.Color().setRGB(r, g, b) }, o || {}));

  // ---------- 空: 噴煙の雲と、遠くの山なみ ----------
  // 1点ごとに計算して描くので、4K の画面でもぼやけない(前は 2048×1024 の絵を360度に引きのばしていて、山のふちがにじんでいた)。
  // 雲は、もやの絵(cloudTex)を大きさを変えて重ね、ゆっくり流す。上は暗い灰色、下は溶岩の光で赤い
  function cloudTex(THREE) {
    const S = 512, px = new Uint8Array(S * S * 4), F = [new Float32Array(S * S), new Float32Array(S * S)];
    // くり返しても つぎ目が出ない、なめらかなむら(マスの数を倍々にした 6枚の重ね)
    F.forEach((f, c) => {
      for (let o = 0, N = 4, am = 1; o < 6; o++, N *= 2, am *= 0.55) {
        const L = new Float32Array(N * N), r = rng(100 + c * 50 + o), W = [];
        for (let i = 0; i < L.length; i++) L[i] = r() - 0.5;
        for (let x = 0; x < S; x++) {
          const u = (x / S) * N, i = Math.floor(u), t = u - i;
          W.push([i, (i + 1) % N, t * t * (3 - 2 * t)]);
        }
        for (let y = 0, k = 0; y < S; y++) {
          const [j0, j1, v] = W[y], a = j0 * N, b = j1 * N;
          for (let x = 0; x < S; x++, k++) {
            const [i0, i1, u] = W[x], p = L[a + i0] + (L[a + i1] - L[a + i0]) * u, q = L[b + i0] + (L[b + i1] - L[b + i0]) * u;
            f[k] += am * (c ? Math.abs(p + (q - p) * v) * 2 - 0.35 : p + (q - p) * v);
          }
        }
      }
    });
    for (let k = 0; k < S * S; k++) (px[k * 4] = Math.max(0, Math.min(255, 128 + F[0][k] * 150))), (px[k * 4 + 1] = Math.max(0, Math.min(255, 128 + F[1][k] * 150))), (px[k * 4 + 3] = 255);
    const t = new THREE.DataTexture(px, S, S, THREE.RGBAFormat);
    t.wrapS = t.wrapT = THREE.RepeatWrapping;
    (t.magFilter = THREE.LinearFilter), (t.minFilter = THREE.LinearMipmapLinearFilter), (t.generateMipmaps = true), (t.needsUpdate = true);
    return t;
  }
  function skyDome(THREE, fog) {
    const m = new THREE.ShaderMaterial({
      uniforms: { uT: U.time, uC: { value: cloudTex(THREE) }, uFog: { value: fog } },
      vertexShader: "varying vec3 vD;\nvoid main() { vD = position; vec4 p = projectionMatrix * modelViewMatrix * vec4(position, 1.0); gl_Position = p.xyww; }",
      fragmentShader: `
        varying vec3 vD; uniform float uT; uniform sampler2D uC; uniform vec3 uFog;
        float h1(float n) { return fract(sin(n * 127.1) * 43758.5453); }
        // 山の線: とがった山なみ(角度 a での高さ 0〜1)。per = 1周のマスの数
        float rg(float a, float per, float sd) {
          float s = 0.0, am = 0.5, w = 1.0;
          for (int o = 0; o < 7; o++) {
            float u = a * per, i = floor(u), f = u - i;
            float n = mix(h1(mod(i, per) + sd), h1(mod(i + 1.0, per) + sd), f * f * (3.0 - 2.0 * f));
            n = 1.0 - abs(n * 2.0 - 1.0); n *= n;
            s += n * am * w; w = clamp(n * 1.6, 0.25, 1.0); am *= 0.52; per *= 2.0; sd += 17.3;
          }
          return s;
        }
        void main() {
          vec3 d = normalize(vD); float el = d.y, az = atan(d.z, d.x) / 6.2831853 + 0.5;
          // もとの空: 真上は青むらさきがかった黒、地平線は溶岩の照り返しで赤い
          float e = clamp(el, 0.0, 1.0);
          vec3 col = mix(vec3(0.225, 0.035, 0.006), vec3(0.052, 0.0075, 0.006), smoothstep(0.0, 0.2, e));
          col = mix(col, vec3(0.0075, 0.0028, 0.0062), smoothstep(0.12, 0.5, e)); col = mix(col, vec3(0.0014, 0.001, 0.003), smoothstep(0.42, 1.0, e));
          // 遠い噴火の明かり(ところどころ)
          float far = texture2D(uC, vec2(az * 2.0, 0.13)).r; col += vec3(0.62, 0.17, 0.03) * pow(smoothstep(0.52, 0.86, far), 1.5) * exp(-e * 11.0);
          // 噴煙の雲(頭の上の平らな層に映す。地平線に近いほど、つぶれて細かく見える)
          vec2 p = d.xz / (e + 0.17) * 0.33; float t = uT * 0.0016;
          vec2 w = texture2D(uC, p * 0.45 + vec2(t * 0.7, t * 0.4)).rg - 0.5;
          vec2 q = p + w * 0.3; vec2 mv = vec2(t, t * 0.35);
          vec2 a = texture2D(uC, q * 0.62 + mv).rg, b = texture2D(uC, q * 1.9 + w * 0.25 + mv * 1.7).rg, c = texture2D(uC, q * 5.7 + w * 0.4 + mv * 2.6).rg, g = texture2D(uC, q * 16.0 + mv * 4.0).rg;
          float n = a.r * 0.56 + b.r * 0.25 + (1.0 - c.g) * 0.13 + (1.0 - g.g) * 0.06;
          // 少しずらした所の濃さとの差 = もくもくの、光の当たる側
          vec2 ld = normalize(d.xz + 1e-4) * 0.035;
          vec2 a2 = texture2D(uC, (q + ld) * 0.62 + mv).rg, b2 = texture2D(uC, (q + ld * 0.5) * 1.9 + w * 0.25 + mv * 1.7).rg, c2 = texture2D(uC, (q + ld * 0.2) * 5.7 + w * 0.4 + mv * 2.6).rg;
          float n2 = a2.r * 0.56 + b2.r * 0.25 + (1.0 - c2.g) * 0.13 + (1.0 - g.g) * 0.06, lit = clamp(0.42 + (n - n2) * 5.0, 0.0, 1.0);
          float dens = smoothstep(0.4, 0.62, n), under = smoothstep(0.75, 0.05, e);
          vec3 dark = vec3(0.0065, 0.0042, 0.0085), red = mix(vec3(0.2, 0.024, 0.006), vec3(0.52, 0.085, 0.012), smoothstep(0.35, 0.0, e));
          vec3 cl = mix(dark, red, lit * lit * under * (1.0 - 0.45 * smoothstep(0.6, 0.85, n))) ;
          col = mix(col, cl, dens * smoothstep(-0.01, 0.05, el));
          // 遠くの山なみ(3列。遠いほど、もやで明るい)
          if (el < 0.24) {
            float fw = max(fwidth(el), 1e-5), r1 = 0.03 + 0.15 * rg(az, 13.0, 3.0), r2 = 0.018 + 0.105 * rg(az, 19.0, 71.0), r3 = 0.006 + 0.06 * rg(az, 31.0, 211.0);
            vec2 uv = vec2(az * 60.0, el * 9.0);
            float tx = texture2D(uC, uv).g * 0.6 + texture2D(uC, uv * 3.7).g * 0.4;
            float m1 = smoothstep(fw, -fw, el - r1), m2 = smoothstep(fw, -fw, el - r2), m3 = smoothstep(fw, -fw, el - r3);
            col = mix(col, mix(vec3(0.052, 0.0105, 0.0075), vec3(0.026, 0.0062, 0.0062), clamp(el / r1, 0.0, 1.0)) * (0.7 + 0.6 * tx), m1);
            col = mix(col, mix(vec3(0.034, 0.0066, 0.0045), vec3(0.0125, 0.0036, 0.0042), clamp(el / r2, 0.0, 1.0)) * (0.7 + 0.6 * tx), m2);
            col = mix(col, mix(vec3(0.02, 0.0042, 0.0026), vec3(0.0058, 0.002, 0.0026), clamp(el / r3, 0.0, 1.0)) * (0.7 + 0.6 * tx), m3);
          }
          // 地平線のかすみ。地平線より下は、かすみの色
          col = mix(col, uFog, smoothstep(0.075, -0.012, el) * 0.88);
          // 細かい粒(色の段が見えないように)
          col += (fract(52.9829189 * fract(dot(gl_FragCoord.xy, vec2(0.06711056, 0.00583715)))) - 0.5) * 0.0016 * (0.4 + col * 12.0);
          gl_FragColor = vec4(max(col, 0.0), 1.0);
          #include <encodings_fragment>
        }`,
      side: THREE.BackSide,
      depthWrite: false,
      fog: false,
      toneMapped: false,
    });
    const o = new THREE.Mesh(new THREE.SphereGeometry(500, 48, 32), m);
    (o.frustumCulled = false), (o.renderOrder = 900); // ほかの物のあとに描く(隠れている所は、計算しなくてすむ)
    return o;
  }

  // ---------- 見た目を作る ----------
  function build(ctx) {
    const THREE = A.THREE, L = D.len, W = D.W, HW = W / 2;
    U = { time: { value: 0 }, camH: { value: 10 }, pix: { value: 0.001 }, glow: { value: 1 }, haze: { value: ctx.scene.fog ? ctx.scene.fog.color : new THREE.Color(D.look.fog) } };
    G = new THREE.Group();
    G.name = "world";
    const rock = rockMat(THREE);
    G.add((dome = skyDome(THREE, U.haze.value)));
    // 使う中心線の点: まっすぐな所は 4m ごと、曲がっている所は 2m ごと
    const IDX = [];
    for (let i = 0; i < N; i++) {
      const al = Math.max(0, Math.min(L, alOf(i)));
      if (i % 2 === 0 || i === N - 1 || Math.abs(A.lane(al, 0).k) > 0.012 || JZ.some((j) => i >= j.i0 - JK - 1 && i <= j.i1 + JL + 1)) IDX.push(i);
    }
    const P = (i, lat, dy) => {
      const p = cl(alOf(i), lat);
      return [p.x, SY[i] + (dy || 0), p.z];
    };
    // 1) 道の面(200m ごとに分ける)
    const deckM = deckMat(THREE);
    const strip = (i0, i1, la, lb, dy, mat, uv) => {
      const pos = [], uvs = [], ix = [];
      for (let k = i0; k <= i1; k++) {
        const i = IDX[k], a = P(i, la, dy), b = P(i, lb, dy), v = alOf(i) / W;
        pos.push(a[0], a[1], a[2], b[0], b[1], b[2]);
        uvs.push(0, v, 1, v);
        if (k > i0 && SB[i] !== 2 && SB[IDX[k - 1]] !== 2) {
          const o = (k - i0 - 1) * 2;
          ix.push(o, o + 1, o + 2, o + 1, o + 3, o + 2);
        }
      }
      const g = new THREE.BufferGeometry();
      g.setAttribute("position", new THREE.Float32BufferAttribute(pos, 3));
      if (uv) g.setAttribute("uv", new THREE.Float32BufferAttribute(uvs, 2));
      g.setIndex(ix);
      g.computeVertexNormals();
      const m = new THREE.Mesh(g, mat);
      G.add(m);
      return m;
    };
    const CH = 70;
    for (let k = 0; k < IDX.length - 1; k += CH) {
      const k1 = Math.min(IDX.length - 1, k + CH);
      strip(k, k1, HW + 0.1, -HW - 0.1, 0, deckM, true).receiveShadow = true;
    }
    // 2) 道の線: 両はしの光る線と、まん中の点線(道の面のすぐ上。面とちらつかないよう、奥行きを少し手前にずらす)
    const lineO = { polygonOffset: true, polygonOffsetFactor: -3, polygonOffsetUnits: -3 };
    const edgeM = hdr(THREE, 1.5, 0.42, 0.06, lineO), dashM = hdr(THREE, 0.8, 0.44, 0.2, lineO);
    for (let k = 0; k < IDX.length - 1; k += CH) {
      const k1 = Math.min(IDX.length - 1, k + CH);
      strip(k, k1, HW - 0.24, HW - 0.36, 0.012, edgeM);
      strip(k, k1, -HW + 0.36, -HW + 0.24, 0.012, edgeM);
    }
    {
      const pos = [], ix = [];
      for (let a = 4; a < L - 4; a += 14) {
        if (JZ.some((j) => a + 5 > j.a0 - 0.5 && a < j.a1 + 0.5)) continue; // 橋の切れ目
        const o = pos.length / 3;
        for (const al of [a, a + 2.5, a + 5]) {
          const y = deckY(al) + 0.012, p = cl(al, 0.08), q = cl(al, -0.08);
          pos.push(p.x, y, p.z, q.x, y, q.z);
        }
        ix.push(o, o + 1, o + 2, o + 1, o + 3, o + 2, o + 2, o + 3, o + 4, o + 3, o + 5, o + 4);
      }
      const g = new THREE.BufferGeometry();
      g.setAttribute("position", new THREE.Float32BufferAttribute(pos, 3));
      g.setIndex(ix);
      G.add(new THREE.Mesh(g, dashM));
    }
    // 3) 路肩・ガードレール(低い岩の壁)・土台(岩の斜面。橋の区間は、橋げた)
    const bags = Bags(90), bagsC = Bags(90), bagsI = Bags(260), rj = rng(2027); // bagsI = 溶岩の海の島 / bagsC = 谷の高い岩(道に影を落とさない。落とすと、谷の道が真っ暗になる)
    // 断面(道の中心から外へ lat m、道の面から dy m)。土台の下の点は、道の高さに合わせて外へ広がる
    // 点のずらし方は、13m ごとの決まった数のあいだを、なめらかにつなぐ(点ごとにばらばらにずらすと、細いひだのくり返しに見える)
    const J = (i, j) => {
      const u = (alOf(i) + PRE) / 13, a = Math.floor(u), f = u - a, w = f * f * (3 - 2 * f);
      const h = (n, q) => hash(n * 7.13 + j * 3.7 + q * 11.9);
      return [h(a, 0) + (h(a + 1, 0) - h(a, 0)) * w, h(a, 1) + (h(a + 1, 1) - h(a, 1)) * w];
    };
    // 斜面の広がり方も、46m ごとの数をなめらかにつなぐ
    const runK = (i, sg) => {
      const u = (alOf(i) + PRE) / 46, a = Math.floor(u), f = u - a, w = f * f * (3 - 2 * f), h = (n) => hash(n * 3.1 + sg);
      return 0.8 + 0.45 * (h(a) + (h(a + 1) - h(a)) * w);
    };
    const section = (i, sg) => {
      const h = SY[i] - D.lava, br = SB[i], out = [];
      const add = (lat, dy) => out.push(P(i, sg * lat, dy));
      add(HW + 0.1, 0), add(HW + 0.22, -LIFT), add(HW + 0.5, -LIFT), add(HW + 0.5, 0.48), add(HW + 0.92, 0.48), add(HW + 1.0, -0.4);
      if (br) add(HW + 1.0, -1.5);
      else {
        // 斜面: 高いほど外へ広がる。場所ごとに、張り出し方を少し変える
        const run = (h * 0.5 + 2.5) * runK(i, sg), j1 = J(i, sg > 0 ? 1 : 4), j2 = J(i, sg > 0 ? 2 : 5), j3 = J(i, sg > 0 ? 3 : 6);
        add(HW + 1.0 + run * (0.26 + j1[0] * 0.14), -h * (0.3 + j1[1] * 0.1) - 0.4);
        add(HW + 1.0 + run * (0.62 + j2[0] * 0.16), -h * (0.68 + j2[1] * 0.1) - 0.4);
        add(HW + 1.0 + run * (1.0 + j3[0] * 0.2), -h - 3);
      }
      return out;
    };
    // 土台の斜面: 断面の点(ガードレールの下から溶岩まで)を、なめらかな線でつないだ細かい格子にして、岩らしいでこぼこを付ける。
    // いちばん上の線は動かさない(ガードレールとの間にすきまができないように)。橋の境めも動かさない(切り口をふさぐ壁と合うように)
    const runs = [[], []];
    const slope = (s, end) => {
      const R = runs[s], first = R.open !== false;
      runs[s] = end ? [] : Object.assign([R[R.length - 1]], { open: false }); // 続きは、同じ断面から始める
      if (R.length < 2) return;
      const mid = R[R.length >> 1], hh = SY[mid.i] - D.lava, sub = 2, nu = (R.length - 1) * sub + 1, nv = Math.max(6, Math.min(30, Math.round((hh * 1.2 + 3) / (1.1 * FINE)))), sg = s ? -1 : 1, al = alOf(mid.i), tone = al > D.canyon[0] && al < D.canyon[1] ? 1 : 0;
      room(nu * nv);
      const g = gG, m = gN, pt = [0, 0, 0], at = (a, t, o) => {
        // a: 断面 / t: 0 = 上 〜 3 = 溶岩の下
        const k = Math.min(2, Math.floor(t)), f = t - k, c = a.p;
        for (let j = 0; j < 3; j++) o[j] = cr(c[Math.max(0, k - 1)][j], c[k][j], c[k + 1][j], c[Math.min(3, k + 2)][j], f);
        return o;
      };
      for (let u = 0; u < nu; u++) {
        // 左右で、点の並びの向きを変える(面の表が、外を向くように)
        const uu = (s ? u : nu - 1 - u) / sub, i0 = Math.min(R.length - 2, Math.floor(uu)), f = uu - i0, A = R[i0], B = R[i0 + 1], q = [0, 0, 0];
        for (let v = 0; v < nv; v++) {
          const t = (v / (nv - 1)) * 3, j = (v * nu + u) * 3;
          at(A, t, pt), at(B, t, q);
          for (let c = 0; c < 3; c++) g[j + c] = pt[c] + (q[c] - pt[c]) * f;
        }
      }
      gridN(g, nu, nv, false, m);
      for (let u = 0; u < nu; u++) {
        const uu = (s ? u : nu - 1 - u) / sub, e = Math.min(1, (first ? uu : 9) / 3, (end ? R.length - 1 - uu : 9) / 3);
        for (let v = 0; v < nv; v++) {
          const i = v * nu + u, j = i * 3, w = Math.min(1, v / (nv * 0.22)) * Math.max(0, e), x = g[j], y = g[j + 1], z = g[j + 2], n1 = vn3(x * 0.13, y * 0.17, z * 0.13), n2 = vn3(x * 0.37 + 9, y * 0.45, z * 0.37), n3 = vn3(x * 0.95, y * 1.1, z * 0.95 + 5);
          const d = w * (3.4 * (n1 - 0.38) + 1.5 * (0.5 - Math.abs(n2 * 2 - 1)) + 0.5 * (n3 - 0.5));
          (g[j] += m[j] * d), (g[j + 1] += m[j + 1] * d * 0.6), (g[j + 2] += m[j + 2] * d);
          gK[i] = 0.7 + 0.35 * n2 + 0.25 * n3;
        }
      }
      gridN(g, nu, nv, false, m);
      const p0 = mid.p[0], bag = bags.at(p0[0], p0[2]), q = rng(mid.i * 31 + s), c0 = rockCol(q, tone), c1 = rockCol(q, 0), mix = [0, 0, 0];
      (bag.glowY = tone ? SY[mid.i] - 1.5 : null), (bag.tone = tone);
      bag.grid(g, m, gK, nu, nv, false, (i) => {
        const t = vn3(g[i * 3] * 0.05 + 3, g[i * 3 + 1] * 0.09, g[i * 3 + 2] * 0.05);
        for (let j = 0; j < 3; j++) mix[j] = c0[j] + (c1[j] - c0[j]) * t;
        return mix;
      });
      (bag.glowY = null), (bag.tone = 0);
    };
    let prev = null;
    for (let k = 0; k < IDX.length; k++) {
      const i = IDX[k], cur = [section(i, 1), section(i, -1)];
      for (const s of [0, 1]) {
        if (SB[i] || (prev && SB[prev.i])) slope(s, true);
        if (!SB[i]) runs[s].push({ i, p: cur[s].slice(5) });
        if (runs[s].length > 26) slope(s, false);
      }
      if (prev && (SB[i] === 2 || SB[prev.i] === 2)) {
        // 橋の切れ目: 空中には何も作らない。切れた はしは、橋げたとレールの切り口をふさぐ
        const end = SB[i] === 2 ? (SB[prev.i] === 2 ? null : prev.c) : cur;
        if (end) {
          const bag = bags.at(SX[i], SZ[i]);
          bag.quad(end[0][0], end[1][0], end[0][5], end[1][5], rockCol(rj, 0), rockCol(rj, 0)); // 道の面のすぐ下
          bag.quad(end[0][5], end[1][5], end[0][6], end[1][6], rockCol(rj, 0), rockCol(rj, 0)); // 橋げた
          for (const sd of end) bag.quad(sd[2], sd[3], sd[5], sd[4], rockCol(rj, 0), rockCol(rj, 0)), bag.tri(sd[0], sd[2], sd[5], rockCol(rj, 0)); // レールの切り口
        }
      } else if (prev && SB[i] === SB[prev.i]) {
        const bag = bags.at(SX[i], SZ[i]), tone = alOf(i) > D.canyon[0] && alOf(i) < D.canyon[1] ? 1 : 0;
        for (const s of [0, 1]) {
          const a = prev.c[s], b = cur[s];
          for (let j = 0; j < a.length - 1; j++) {
            // 色は、9m ごと・段ごとに決める(同じ色の面が続いて、大きな岩はだに見える)。壁(j < 5)は、細かく変えない
            bag.glowY = tone && j >= 5 ? SY[i] - 1.5 : null;
            const blk = Math.floor((alOf(i) + PRE) / (j < 5 ? 24 : 9)), hh = hash(blk * 5.3 + j * 17.1 + s * 41.7), tn = j < 5 ? 0 : tone;
            bag.tone = tn;
            const q1 = rj(), q2 = rj();
            if (j < 5 || SB[i]) bag.quad(a[j], a[j + 1], b[j], b[j + 1], rockColH(hh, q1, tn), rockColH(hh, q2, tn)); // (橋でない所の斜面は、slope が作る)
          }
        }
        (bag.glowY = null), (bag.tone = 0);
        // 橋げたの底
        if (SB[i]) bag.quad(prev.c[0][6], prev.c[1][6], cur[0][6], cur[1][6], rockCol(rj, 0));
      } else if (prev) {
        // 橋と土台の境め: 土台の切り口を、岩の壁でふさぐ
        const land = SB[i] ? prev.c : cur, bag = bags.at(SX[i], SZ[i]);
        for (let j = 5; j < land[0].length - 1; j++) bag.quad(land[0][j], land[1][j], land[0][j + 1], land[1][j + 1], rockCol(rj, 0), rockCol(rj, 0));
      }
      prev = { i, c: cur };
    }
    slope(0, true), slope(1, true);
    // 橋の柱(44m ごと): 溶岩から橋げたまで。上が広がる
    const pillar = (a) => {
      const p = cl(a, 0), y = deckY(a), bag = bags.at(p.x, p.z);
      tube(bag, [[p.x, D.lava - 3, p.z], [p.x, y - 6, p.z], [p.x, y - 3.2, p.z], [p.x, y - 1.45, p.z]], [3.3, 2.3, 2.5, 4.4], rj, 0, 7, 0.7 * FINE);
    };
    for (const b of D.bridges)
      for (let a = b[0] + 26; a < b[1] - 12; a += 44) {
        if (JZ.some((j) => a > j.k0 - 16 && a < j.l1 + 16)) continue;
        pillar(a);
      }
    for (const j of JZ) pillar(j.a0 - 5), pillar(j.a1 + 5);
    // 4) 岩
    const rr = rng(909), inCanyon = (al) => al > D.canyon[0] && al < D.canyon[1], onBridge = (al) => D.bridges.some((b) => al > b[0] - 20 && al < b[1] + 20);
    // 岩の点が、道とガードレールの上(道の面の 1.2m 下から 9m 上まで)へ出ないように、外へ寄せる
    const keepOut = (g, i) => {
      const q = proj(g[i], g[i + 2]);
      if (!q || Math.abs(q.lat) >= HW + 1.7) return;
      const y = deckY(q.al);
      if (g[i + 1] < y - 1.2 || g[i + 1] > y + 9) return;
      const e = cl(q.al, (q.lat < 0 ? -1 : 1) * (HW + 1.7));
      (g[i] = e.x), (g[i + 2] = e.z);
    };
    // 道のそばの岩: 中心から dist m の所に、てっぺんが道より top m 高い岩を立てる(道にかからない太さまで)
    const sideRock = (al, sg, dist, top, tone, fat, canyon) => {
      const p = cl(al, sg * dist), q = near(p.x, p.z);
      if (q.d < 7.6) return;
      const yDeck = q.y, drop = Math.max(0, q.d - HW - 1) * 1.7, yb = Math.max(D.lava - 2.5, yDeck - 1.5 - drop - 3), h = yDeck + top - yb;
      const rad = Math.min(q.d - 7.2, Math.max(2.2, h * (fat || 0.2)));
      if (h < 3 || rad < 1.2) return;
      const bag = (canyon ? bagsC : bags).at(p.x, p.z), far = Math.max(0, q.d - rad - HW);
      bag.glowY = canyon ? yDeck - 1.5 : null;
      spire(bag, p.x, p.z, yb, h, rad, rr, tone, false, far, canyon || far < 14 ? keepOut : null);
      bag.glowY = null;
    };
    for (let al = -PRE + 6; al < L + POST - 6; al += 11) {
      if (onBridge(al)) continue;
      const can = inCanyon(al);
      for (const sg of [1, -1]) {
        if (can) continue;
        if (rr() < 0.55) sideRock(al + rr() * 8, sg, 10.5 + rr() * 9, -3 + rr() * 14, rr() < 0.15 ? 2 : 0);
        if (rr() < 0.3) sideRock(al + rr() * 8, sg, 22 + rr() * 30, 4 + rr() * 34, 0, 0.26);
      }
    }
    // 黒曜石の谷: 両側に高い岩が続く(手前の列と、うしろの大きな列)
    for (let al = D.canyon[0]; al < D.canyon[1]; al += 6.5)
      for (const sg of [1, -1]) {
        sideRock(al + rr() * 4, sg, 10.2 + rr() * 3.5, 9 + rr() * 30, rr() < 0.8 ? 1 : 0, 0.16, true);
        if (rr() < 0.7) sideRock(al + rr() * 5, sg, 19 + rr() * 16, 26 + rr() * 52, 1, 0.24, true);
      }
    // 谷の岩のアーチ(道をまたぐ)
    for (const f of D.arches) {
      const al = D.canyon[0] + (D.canyon[1] - D.canyon[0]) * f, y = deckY(al), pts = [], rads = [];
      for (let k = 0; k <= 8; k++) {
        const a = (k / 8) * Math.PI, lat = Math.cos(a) * (10.6 + rr() * 0.8), p = cl(al + (rr() - 0.5) * 2.5, lat);
        pts.push([p.x, y - 6 + Math.sin(a) * (20 + rr() * 2.5), p.z]);
        rads.push(2.6 - Math.sin(a) * 0.9);
      }
      const ab = bagsC.at(pts[4][0], pts[4][2]);
      ab.glowY = y - 1.5;
      tube(ab, pts, rads, rr, 1, 6, 0.6 * FINE);
      ab.glowY = null;
    }
    // 谷の、光る むらさきの結晶(壁のすぐ外に、かたまりで生える。黒い岩と赤い光の中の、色の変化)
    const cry = { p: [], n: [], a: [], w: [] }, rc2 = rng(606), rc3 = rng(607);
    // 結晶1本: 根もとの点 b から、向き ax へ長さ len。六角の太さは少し不ぞろいで、先の6つの面は高さがそろわない(本物の水晶と同じ)
    const crystal = (b, ax, len, rad, a0) => {
      const l = Math.hypot(ax[0], ax[1], ax[2]), A = [ax[0] / l, ax[1] / l, ax[2] / l], ul = Math.hypot(A[1], A[0]) || 1, X = [A[1] / ul, -A[0] / ul, 0], Y = [A[1] * X[2] - A[2] * X[1], A[2] * X[0] - A[0] * X[2], A[0] * X[1] - A[1] * X[0]];
      const at = (c, s, k, h) => [0, 1, 2].map((j) => b[j] + A[j] * h + (X[j] * c + Y[j] * s) * k), seed = rc3(), tip = rad * (1.25 + rc3() * 0.7), R = [], bot = [], top = [], H = [];
      for (let i = 0; i < 6; i++) {
        const t = a0 + (i / 6) * 6.283185 + (rc3() - 0.5) * 0.3, k = rad * (0.84 + rc3() * 0.32);
        R.push(k), H.push(len - tip * (0.7 + rc3() * 0.6));
        bot.push(at(Math.cos(t), Math.sin(t), k * 0.92, 0)), top.push(at(Math.cos(t), Math.sin(t), k * 0.96, H[i]));
      }
      const apex = at(rc3() - 0.5, rc3() - 0.5, rad * 0.3, len);
      const face = (V, al, ac, w) => {
        const [a, c, d] = V, x1 = c[0] - a[0], y1 = c[1] - a[1], z1 = c[2] - a[2], x2 = d[0] - a[0], y2 = d[1] - a[1], z2 = d[2] - a[2];
        let nx = y1 * z2 - z1 * y2, ny = z1 * x2 - x1 * z2, nz = x1 * y2 - y1 * x2;
        const m = Math.hypot(nx, ny, nz) || 1, o = (a[0] - b[0] - A[0] * al[0]) * nx + (a[1] - b[1] - A[1] * al[0]) * ny + (a[2] - b[2] - A[2] * al[0]) * nz < 0 ? -1 : 1;
        for (const i of V.length > 3 ? (o > 0 ? [0, 1, 2, 0, 2, 3] : [0, 2, 1, 0, 3, 2]) : o > 0 ? [0, 1, 2] : [0, 2, 1]) cry.p.push(...V[i]), cry.n.push((nx / m) * o, (ny / m) * o, (nz / m) * o), cry.a.push(ac[i], al[i], len, seed), cry.w.push(w[i]);
      };
      for (let i = 0; i < 6; i++) {
        const j = (i + 1) % 6, w = Math.hypot(top[i][0] - top[j][0], top[i][1] - top[j][1], top[i][2] - top[j][2]) / 2;
        face([bot[i], bot[j], top[j], top[i]], [0, 0, H[j], H[i]], [-w, w, w, -w], [w, w, w, w]);
        face([top[i], top[j], apex], [H[i], H[j], len], [-w, w, 0], [w, w, 0]);
      }
    };
    for (let al = D.canyon[0] + 12; al < D.canyon[1] - 8; al += 17 + rc2() * 22) {
      const sg = rc2() < 0.5 ? 1 : -1, n = 3 + Math.floor(rc2() * 4), al0 = al + rc2() * 4, lat0 = HW + 1.5 + rc2() * 1.6, y = deckY(al0);
      for (let k = 0; k < n; k++) {
        const p = cl(al0 + (rc2() - 0.5) * 3.4, sg * (lat0 + (rc2() - 0.5) * 1.6)), h = (k ? 1.1 : 2.6) + rc2() * (k ? 2.4 : 3.2), rad = 0.16 + h * 0.07;
        const lx = (rc2() - 0.5) * h * 0.5, lz = (rc2() - 0.5) * h * 0.5, a0 = rc2() * 6.283;
        crystal([p.x, y - 1.2, p.z], [lx, h + 1.2, lz], Math.hypot(lx, h + 1.2, lz), rad, a0);
      }
      // 足もとの、小さな結晶(まわりへ開くように生える)
      for (let k = 6 + Math.floor(rc3() * 6); k > 0; k--) {
        const da = (rc3() - 0.5) * 5, dl = Math.max(HW + 1.25, lat0 + (rc3() - 0.5) * 2.2), p = cl(al0 + da, sg * dl), c = cl(al0, sg * lat0), h = 0.5 + rc3() * 1.1, t = 0.25 + rc3() * 0.5;
        const ox = p.x - c.x, oz = p.z - c.z, ol = Math.hypot(ox, oz) || 1;
        crystal([p.x, y - 0.5, p.z], [(ox / ol) * t, 1, (oz / ol) * t], h + 0.5, 0.06 + h * 0.075, rc3() * 6.283);
      }
    }
    if (cry.w.length) {
      const g = new THREE.BufferGeometry();
      g.setAttribute("position", new THREE.Float32BufferAttribute(cry.p, 3));
      g.setAttribute("normal", new THREE.Float32BufferAttribute(cry.n, 3));
      g.setAttribute("aCry", new THREE.Float32BufferAttribute(cry.a, 4));
      g.setAttribute("aCw", new THREE.Float32BufferAttribute(cry.w, 1));
      G.add(new THREE.Mesh(g, cryMat(THREE)));
    }
    // 道の両端をふさぐ岩(スタートのうしろ・ゴールの先)
    for (const [al, tone] of [[-PRE + 4, 0], [L + POST - 4, 2]])
      for (let k = 0; k < 9; k++) {
        const p = cl(al + (al < 0 ? -1 : 1) * (2 + rr() * 9), (k - 4) * 2.6 + (rr() - 0.5) * 2), y = deckY(al);
        spire(bags.at(p.x, p.z), p.x, p.z, y - 12, 22 + rr() * 30, 4 + rr() * 3, rr, tone, false, 12);
      }
    // 溶岩の海の島と、遠くの岩(コースから 45m 以上はなれた所)
    let x0 = 1e9, x1 = -1e9, z0 = 1e9, z1 = -1e9;
    for (let i = 0; i < N; i++) (x0 = Math.min(x0, SX[i])), (x1 = Math.max(x1, SX[i])), (z0 = Math.min(z0, SZ[i])), (z1 = Math.max(z1, SZ[i]));
    for (let k = 0; k < 520; k++) {
      const x = x0 - 520 + rr() * (x1 - x0 + 1040), z = z0 - 520 + rr() * (z1 - z0 + 1040), q = near(x, z);
      if (q.d < 45) continue;
      const big = rr() < 0.22, h = big ? 60 + rr() * 120 : 8 + rr() * 46, rad = h * (big ? 0.4 + rr() * 0.3 : 0.3 + rr() * 0.5);
      if (q.d < rad + 30) continue;
      const far = Math.min(300, q.d) - rad;
      if (rr() < 0.3) spire(bagsI.at(x, z), x, z, D.lava - 3, 5 + rr() * 16, 14 + rr() * 40, rr, rr() < 0.2 ? 2 : 0, true, far); // 平らな島
      else spire(bagsI.at(x, z), x, z, D.lava - 3, h, rad, rr, rr() < 0.12 ? 2 : 0, false, far);
    }
    for (const b of [...bags.all(), ...bagsI.all()]) {
      const m = new THREE.Mesh(b.geo(THREE), rock);
      (m.castShadow = true), (m.receiveShadow = true);
      G.add(m);
    }
    for (const b of bagsC.all()) {
      const m = new THREE.Mesh(b.geo(THREE), rock);
      m.receiveShadow = true;
      G.add(m);
    }
    // 5) ガードレールの上の明かり(12m ごと。道の先まで、点の列になって見える)
    {
      const spots = [];
      for (let a = -PRE + 8; a < L + POST - 8; a += 12) if (!inAir(a)) for (const sg of [1, -1]) spots.push([a, sg]);
      const im = new THREE.InstancedMesh(new THREE.BoxGeometry(0.5, 0.11, 0.2), hdr(THREE, 4.2, 1.25, 0.2), spots.length), M4 = new THREE.Matrix4(), q = new THREE.Quaternion(), up = new THREE.Vector3(0, 1, 0), v = new THREE.Vector3(), one = new THREE.Vector3(1, 1, 1);
      spots.forEach(([a, sg], n) => {
        const p = cl(a, sg * (HW + 0.71));
        q.setFromAxisAngle(up, -Math.atan2(p.tz, p.tx));
        im.setMatrixAt(n, M4.compose(v.set(p.x, deckY(a) + 0.53, p.z), q, one));
      });
      im.instanceMatrix.needsUpdate = true;
      im.frustumCulled = false;
      G.add(im);
    }
    // 5b) ジャンプ台の目じるし: 台と着地の坂の面に、光る矢印(進む向き。手前から順に光る)。台の先と着地の はしに、光る線。両わきに、光る柱
    jumpM = [];
    const decO = Object.assign({ side: THREE.DoubleSide }, lineO);
    for (const j of JZ) {
      // 面の上の四角(道の面のすぐ上): pts = [スタートからの距離, 中心から左へ] を4つ(手前の2点・奥の2点)
      const decal = (pos, ix, pts) => {
        const o = pos.length / 3;
        for (const [al, lat] of pts) {
          const q = cl(al, lat);
          pos.push(q.x, deckY(al) + 0.014, q.z);
        }
        ix.push(o, o + 1, o + 2, o + 1, o + 3, o + 2);
      };
      const mesh = (pos, ix, mat) => {
        const g = new THREE.BufferGeometry();
        g.setAttribute("position", new THREE.Float32BufferAttribute(pos, 3));
        g.setIndex(ix);
        G.add(new THREE.Mesh(g, mat));
      };
      // 矢印(山形): 外(±3.3m)から中へ、前へ 2.4m 進む帯(太さ 0.85m)。面の曲がりにそうように、横に5つに分ける
      const chev = (base, c) => {
        const pos = [], ix = [], mat = hdr(THREE, 2.6, 1.2, 0.18, decO);
        for (const sg of [1, -1])
          for (let t = 0; t < 5; t++) {
            const la = 3.3 * (1 - t / 5), lb = 3.3 * (1 - (t + 1) / 5), aa = base + (t / 5) * 2.4, ab = base + ((t + 1) / 5) * 2.4;
            decal(pos, ix, [[aa, sg * la], [aa + 0.85, sg * la], [ab, sg * lb], [ab + 0.85, sg * lb]]);
          }
        mesh(pos, ix, mat);
        jumpM.push({ mat, c });
      };
      for (let c = 0; c < 3; c++) chev(j.k0 + 1.6 + c * 3.9, c);
      for (let c = 0; c < 2; c++) chev(j.a1 + 3.5 + c * 5, c + 3.6);
      // 台の先・着地の はしの線
      const pos = [], ix = [], w = HW - 0.4;
      decal(pos, ix, [[j.a0 - 0.5, w], [j.a0 - 0.5, -w], [j.a0 - 0.03, w], [j.a0 - 0.03, -w]]);
      decal(pos, ix, [[j.a1 + 0.03, w], [j.a1 + 0.03, -w], [j.a1 + 0.5, w], [j.a1 + 0.5, -w]]);
      mesh(pos, ix, hdr(THREE, 3.4, 1.5, 0.3, decO));
      // 両わきの柱(レールの上。台の先と着地の はしに1本ずつ)
      const post = new THREE.InstancedMesh(new THREE.BoxGeometry(0.16, 3.2, 0.16), hdr(THREE, 3.6, 1.1, 0.18), 4), M4 = new THREE.Matrix4();
      [[j.a0 - 0.4, 1], [j.a0 - 0.4, -1], [j.a1 + 0.4, 1], [j.a1 + 0.4, -1]].forEach(([a, sg], n) => {
        const q = cl(a, sg * (HW + 0.71));
        post.setMatrixAt(n, M4.makeTranslation(q.x, deckY(a) + 0.48 + 1.6, q.z));
      });
      post.instanceMatrix.needsUpdate = true;
      post.frustumCulled = false;
      G.add(post);
    }
    // 6) 溶岩の海(自分のまわり 2.8km 四方。カメラについて動く。模様は世界に止まっている)
    sea = new THREE.Mesh(new THREE.PlaneGeometry(2800, 2800).rotateX(-Math.PI / 2), lavaMat(THREE));
    sea.position.y = D.lava;
    sea.frustumCulled = false;
    sea.renderOrder = -1;
    G.add(sea);
    // 7) 大きな火山(ゴールの先)と、小さな火山
    volcano(THREE, rock);
    ctx.scene.add(G);
    return G;
  }
  // 火山の場所と大きさ: [0] ゴールの先 560m(道の向きの先)の大きな火山。そのあとは、コースの外の小さな火山(コースに近すぎる所には作らない)
  function volcSpots() {
    const e = cl(D.len, 0), out = [{ x: e.x + e.tx * 560, z: e.z + e.tz * 560, R: 430, H: 340 }];
    let x0 = 1e9, x1 = -1e9, z0 = 1e9, z1 = -1e9;
    for (let i = 0; i < N; i++) (x0 = Math.min(x0, SX[i])), (x1 = Math.max(x1, SX[i])), (z0 = Math.min(z0, SZ[i])), (z1 = Math.max(z1, SZ[i]));
    for (const [fx, fz, R, H] of [[0.2, -0.42, 300, 210], [1.28, 0.55, 340, 250]]) {
      const x = x0 + (x1 - x0) * fx, z = z0 + (z1 - z0) * fz;
      if (near(x, z).d >= R + 60) out.push({ x, z, R, H, face: Math.atan2((z0 + z1) / 2 - z, (x0 + x1) / 2 - x) }); // face: コースのまん中の向き(溶岩の川を流す面)
    }
    return out;
  }
  // 火山: ゴールの先に、溶岩の川が流れ落ちる大きな山。火口から、火の玉が飛ぶ
  function volcano(THREE, rock) {
    const L = D.len, e = cl(L, 0), r = rng(4242), bag = Object.assign(Bag(), { sc: 9 }), lavaB = [];
    const cone = (cx, cz, R, Hh, rc, streams) => {
      // 山の形は、きれいな円すい(点をずらさない)。溶岩の川を、山の面のすぐ上に正しくのせるため。面ごとの色で、ごつごつに見せる
      const n = 22, TT = [0, 0.16, 0.36, 0.58, 0.8, 1], rings = [], a0 = r() * 6.283;
      const rad = (t) => rc + (R - rc) * Math.pow(1 - t, 1.75);
      for (let k = 0; k < TT.length; k++) {
        const ring = [];
        for (let i = 0; i < n; i++) {
          const a = a0 + (i / n) * 6.283, rr = rad(TT[k]);
          ring.push([cx + Math.cos(a) * rr, D.lava - 4 + (Hh + 4) * TT[k], cz + Math.sin(a) * rr]);
        }
        rings.push(ring);
      }
      for (let k = 0; k < rings.length - 1; k++)
        for (let i = 0; i < n; i++) {
          const j = (i + 1) % n;
          bag.quad(rings[k][j], rings[k][i], rings[k + 1][j], rings[k + 1][i], rockCol(r, k > 2 ? 2 : 0), rockCol(r, 0));
        }
      // 火口の中の溶岩
      const top = rings[rings.length - 1];
      for (let i = 0; i < n; i++) lavaB.push(top[i], top[(i + 1) % n], [cx, Hh - 9, cz]);
      // 山はだを流れ落ちる溶岩の川(山の面より少し上)
      for (const sa of streams) {
        let prevL = null, prevR = null;
        for (let k = 0; k <= 14; k++) {
          const t = 1 - (k / 14) * 0.93, a = sa + Math.sin(k * 0.9 + sa * 3) * 0.07 * (k / 14), rr = rad(t) + 5, y = D.lava - 4 + (Hh + 4) * t + 1, w = (5 + k * 1.3) / Math.max(40, rr);
          const pl = [cx + Math.cos(a - w) * rr, y, cz + Math.sin(a - w) * rr], pr = [cx + Math.cos(a + w) * rr, y, cz + Math.sin(a + w) * rr];
          if (prevL) lavaB.push(prevL, prevR, pl, prevR, pr, pl);
          (prevL = pl), (prevR = pr);
        }
      }
      return { x: cx, z: cz, y: Hh };
    };
    // ゴールの先 560m(道の向きの先)に、大きな火山。川は、コースの方を向いた面に流す
    const spots = volcSpots(), back = Math.atan2(-e.tz, -e.tx), main = cone(spots[0].x, spots[0].z, spots[0].R, spots[0].H, 62, [back - 0.75, back - 0.3, back + 0.12, back + 0.55, back + 1.0]);
    // コースの外に、小さな火山を2つ
    for (const v of spots.slice(1)) cone(v.x, v.z, v.R, v.H, 44, [v.face - 0.5, v.face + 0.1, v.face + 0.6]);
    const m = new THREE.Mesh(bag.geo(THREE), rockMat(THREE, true));
    G.add(m);
    const lg = new THREE.BufferGeometry(), lp = [];
    for (const p of lavaB) lp.push(p[0], p[1], p[2]);
    lg.setAttribute("position", new THREE.Float32BufferAttribute(lp, 3));
    G.add(new THREE.Mesh(lg, hdr(THREE, 3.0, 0.74, 0.07, { side: THREE.DoubleSide, fog: false }))); // 光る溶岩は、遠くからでも見える
    // 火口の上の光(大きなぼんやりした丸)と、飛ぶ火の玉
    const cv = document.createElement("canvas");
    cv.width = cv.height = 128;
    const c = cv.getContext("2d"), gr = c.createRadialGradient(64, 64, 0, 64, 64, 64);
    gr.addColorStop(0, "rgba(255,230,170,1)"), gr.addColorStop(0.18, "rgba(255,150,60,.62)"), gr.addColorStop(0.45, "rgba(255,80,24,.24)"), gr.addColorStop(0.75, "rgba(255,50,14,.07)"), gr.addColorStop(1, "rgba(255,40,10,0)");
    (c.fillStyle = gr), c.fillRect(0, 0, 128, 128);
    const dot = new THREE.CanvasTexture(cv);
    glowSp = new THREE.Sprite(new THREE.SpriteMaterial({ map: dot, color: new THREE.Color().setRGB(0.85, 0.4, 0.15), transparent: true, depthWrite: false, blending: THREE.AdditiveBlending, fog: false }));
    glowSp.position.set(main.x, main.y + 40, main.z);
    glowSp.scale.set(460, 360, 1);
    G.add(glowSp);
    const NP = 70, pos = new Float32Array(NP * 3), vel = new Float32Array(NP * 3), life = new Float32Array(NP);
    const pg = new THREE.BufferGeometry();
    pg.setAttribute("position", new THREE.BufferAttribute(pos, 3).setUsage(THREE.DynamicDrawUsage));
    const pm = new THREE.PointsMaterial({ size: 9, map: dot, color: new THREE.Color().setRGB(3.2, 1.3, 0.3), transparent: true, depthWrite: false, blending: THREE.AdditiveBlending, fog: false, sizeAttenuation: true });
    // 火の玉がカメラのすぐそばを通っても、画面いっぱいの光にならないようにする(40m より近くでは、40m のときの大きさで止める)
    pm.onBeforeCompile = (sh) => {
      sh.vertexShader = sh.vertexShader.replace("gl_PointSize *= ( scale / - mvPosition.z );", "gl_PointSize *= ( scale / max( - mvPosition.z, 40.0 ) );");
    };
    const pts = new THREE.Points(pg, pm);
    pts.frustumCulled = false;
    G.add(pts);
    erupt = { NP, pos, vel, life, pts, main, r: rng(5150) };
    for (let i = 0; i < NP; i++) (life[i] = -erupt.r() * 6), (pos[i * 3 + 1] = -999);
  }

  // ---------- 毎コマ ----------
  function update(dt, p, camera) {
    if (!G) return;
    tNow += dt;
    U.time.value = tNow;
    U.camH.value = Math.max(2, camera.position.y - D.lava);
    const el = A.viewH ? A.viewH() : 720; // 画面の高さ(点の数)
    U.pix.value = (2 * Math.tan((camera.fov * Math.PI) / 360)) / Math.max(200, el);
    for (const m of jumpM) {
      const k = 0.35 + 0.65 * Math.pow(Math.max(0, Math.sin(tNow * 7 - m.c * 1.5)), 2);
      m.mat.color.setRGB(2.6 * k, 1.2 * k, 0.18 * k);
    }
    dome.position.copy(camera.position);
    sea.position.x = Math.round(camera.position.x / 50) * 50;
    sea.position.z = Math.round(camera.position.z / 50) * 50;
    if (erupt) {
      const E = erupt, P = E.pos, V = E.vel, m = E.main, r = E.r;
      for (let i = 0; i < E.NP; i++) {
        const j = i * 3;
        E.life[i] += dt;
        if (E.life[i] < 0) continue;
        if (P[j + 1] < D.lava - 5 || E.life[i] > 9) {
          // 火口から、ななめ上へ打ち出す
          const a = r() * 6.283, s = 14 + r() * 34;
          (P[j] = m.x + (r() - 0.5) * 50), (P[j + 1] = m.y - 6), (P[j + 2] = m.z + (r() - 0.5) * 50);
          (V[j] = Math.cos(a) * s), (V[j + 1] = 46 + r() * 52), (V[j + 2] = Math.sin(a) * s);
          E.life[i] = -r() * 2.5;
          continue;
        }
        V[j + 1] -= 24 * dt;
        (P[j] += V[j] * dt), (P[j + 1] += V[j + 1] * dt), (P[j + 2] += V[j + 2] * dt);
      }
      E.pts.geometry.attributes.position.needsUpdate = true;
      const k = 1 + 0.12 * Math.sin(tNow * 1.7) + 0.06 * Math.sin(tNow * 4.3);
      glowSp.scale.set(460 * k, 360 * k, 1);
    }
  }

  // ---------- 空(city.js の空の絵のかわり。360度の絵の上半分に描く) ----------
  function sky(x, SW, SH) {
    const H2 = SH / 2, gr = x.createLinearGradient(0, 0, 0, H2);
    // 真上は、青むらさきがかった黒。地平線へ向かって、溶岩の照り返しで赤く明るくなる
    gr.addColorStop(0, "#04030a"), gr.addColorStop(0.42, "#0b0712"), gr.addColorStop(0.68, "#1e0b14"), gr.addColorStop(0.85, "#4f1810"), gr.addColorStop(0.95, "#9a380e"), gr.addColorStop(1, "#bf4c10");
    x.fillStyle = gr;
    x.fillRect(0, 0, SW, H2);
    // 地平線より下は、かすみの色(溶岩の海の先に続いて見える)。かすみ(look.fog)が画面に出たときの色に合わせてある
    x.fillStyle = "#7d3216";
    x.fillRect(0, H2, SW, H2);
    const r = rng(31337);
    const blob = (px, py, rad, col, al, sy) => {
      for (const ox of [0, SW, -SW]) {
        const g3 = x.createRadialGradient(px + ox, py, 0, px + ox, py, rad);
        g3.addColorStop(0, `rgba(${col[0]},${col[1]},${col[2]},${al})`);
        g3.addColorStop(1, `rgba(${col[0]},${col[1]},${col[2]},0)`);
        x.fillStyle = g3;
        x.save();
        x.translate(px + ox, py);
        x.scale(1, sy);
        x.translate(-(px + ox), -py);
        x.fillRect(px + ox - rad, py - rad, rad * 2, rad * 2);
        x.restore();
      }
    };
    // 地平線の、遠い噴火の明かり(ところどころが、ぼんやり明るい)
    for (let i = 0; i < 9; i++) blob(r() * SW, H2 - 4, 110 + r() * 230, [255, 150 + Math.floor(r() * 50), 60], 0.3 + r() * 0.3, 0.3);
    // 噴煙の雲: 上は暗い青むらさき、下の面は溶岩の光で赤い
    for (let i = 0; i < 60; i++) {
      const cx = r() * SW, v = 0.07 + r() * 0.37, cy = v * SH, k = 0.35 + v * 1.6, w = (70 + r() * 170) / k, n = 12 + Math.floor(r() * 12);
      for (let pass = 0; pass < 2; pass++)
        for (let q = 0; q < n; q++) {
          const px = cx + (r() - 0.5) * w * 2.2, py = cy + (r() - 0.5) * w * 0.34 + (pass ? w * 0.1 : -w * 0.05), rad = w * (0.22 + r() * 0.3);
          blob(px, py, rad, pass ? [170 + Math.floor(v * 170), 56 + Math.floor(v * 40), 20] : [16, 13, 24], pass ? 0.16 + v * 0.16 : 0.55, 0.5);
        }
    }
    // 遠くの山なみ(明るい地平線の前に立つ、暗い影。2列)
    for (const [amp, base, col] of [[0.05, 0.489, "#240d0c"], [0.03, 0.4975, "#120708"]]) {
      x.fillStyle = col;
      x.beginPath();
      x.moveTo(0, H2 + 4);
      const y0 = [];
      for (let i = 0; i <= 256; i++) y0.push(r());
      for (let i = 0; i <= 256; i++) {
        const u = i / 256, a = y0[i % 256] * 0.5 + y0[(i * 3) % 256] * 0.3 + y0[(i * 7) % 256] * 0.2, pk = Math.pow(Math.abs(Math.sin(u * 31 + amp * 40)), 3);
        x.lineTo(u * SW, SH * (base - amp * (0.25 + a * 0.5 + pk * 0.5)));
      }
      x.lineTo(SW, H2 + 4);
      x.closePath();
      x.fill();
    }
  }

  // ---------- 小さな地図(city.js の地図のかわり): 暗い地に、道の線だけ ----------
  const where = (al) => {
    if (!D) return "";
    let name = "";
    for (const [k, a0] of D.secs) if (al >= a0 * (D.len / D.prof[D.prof.length - 1][0])) name = D.themes[k].name;
    return `${D.icon} ${D.name}${name ? " ・ " + name : ""}`;
  };

  return {
    // はじめの画面: 選べるワールド・いま選んでいるもの(""= 実際の街)
    list: () => LIST.map((d) => ({ key: d.key, name: `${d.icon} ${d.name}`, lead: d.lead })),
    picked: () => pick,
    pick(k) {
      pick = DEFS[k] ? k : "";
      try {
        localStorage.setItem(KEY, pick);
      } catch (e) {}
      return pick;
    },
    // スタート: 選んだワールドで走る。city.js の makeRoute へ渡す点の列を返す(実際の街なら null)
    begin() {
      D = DEFS[pick] || null;
      if (!D) return null;
      PT = path(D.segs);
      PIDX = polyline(PT);
      return { points: toLatLon(PIDX.map((i) => [PT.X[i], PT.Z[i]])), def: D };
    },
    on: () => !!D,
    def: () => D,
    smooth,
    install,
    build,
    update,
    sky,
    wall,
    // 落ちてくる岩(js/hazard.js)へ渡す、岩の形と岩はだの絵
    boulder,
    rockSkin: (THREE) => ({ tex: rockTex(THREE), on: rockOn }),
    where,
    look: () => D.look,
    postLook: () => "world_" + D.key,
    // レース(js/kart/street.js)へ渡すもの: 区間(テーマと始まり・終わり)・テーマの表・置く仕掛け・落ちてくる物の区間・溶岩の海の高さ
    race() {
      if (!D) return null;
      const sc = D.len / D.prof[D.prof.length - 1][0], secs = D.secs.map(([key, a0], i) => ({ key, a0: a0 * sc, a1: i + 1 < D.secs.length ? D.secs[i + 1][1] * sc : D.len }));
      const hz = (D.hz || []).map(([kind, a0, a1]) => ({ kind, a0: a0 * sc, a1: a1 * sc }));
      // over: 道の上をまたぐ物(岩のアーチ)のある場所。落石は、その前後には落とさない
      const over = D.canyon && D.arches ? D.arches.map((f) => D.canyon[0] + (D.canyon[1] - D.canyon[0]) * f) : [];
      return { key: D.key, name: D.name, secs, themes: D.themes, gims: D.gims, hz, over, lava: D.lava, jumps: JZ.map((j) => ({ k0: j.k0, a0: j.a0, a1: j.a1, l1: j.l1, g: j.g, camRight: j.camRight })) };
    },
    // 調べる用
    _dbg: () => ({ N, len: D && D.len, deckY, grade, JZ, SB, proj: (x, z) => { const q = proj(x, z); return q ? { al: q.al, lat: q.lat } : null; }, cl, group: G, hAt }),
  };
})();
