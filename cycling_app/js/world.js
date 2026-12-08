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
  let G = null, U = null, sea = null, erupt = null, glowSp = null, tNow = 0;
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
  // 三角形をためて、最後に1つの形にする(面ごとに色を少し変えた、角ばった岩の見た目)
  // glowY = 下からの赤い光が始まる高さ(ふつうは溶岩の海の面で、15m 上まで届く)。
  // 谷では、道のすぐ下に溶岩が流れているものとして、道の高さから始める(壁が近いので、届くのは 8.5m・強さは 0.34 倍。強いと壁が一面オレンジになる)
  const GLOW_CANYON = [8.5, 0.34];
  function Bag() {
    const p = [], c = [], gy = [];
    const B = { glowY: null };
    const tri = (a, b, d, col) => {
      p.push(a[0], a[1], a[2], b[0], b[1], b[2], d[0], d[1], d[2]);
      const cy = B.glowY != null, y = cy ? B.glowY : D.lava, rg = cy ? GLOW_CANYON[0] : 15, k = cy ? GLOW_CANYON[1] : 1;
      for (let i = 0; i < 3; i++) c.push(col[0], col[1], col[2]), gy.push(y, rg, k);
    };
    return Object.assign(B, {
      p,
      tri,
      // a-b が手前の辺、d-e が奥の辺(a→d, b→e が同じ向き)
      quad(a, b, d, e, col, col2) {
        tri(a, b, d, col), tri(b, e, d, col2 || col);
      },
      count: () => p.length / 9,
      geo(THREE) {
        const g = new THREE.BufferGeometry();
        g.setAttribute("position", new THREE.Float32BufferAttribute(p, 3));
        g.setAttribute("color", new THREE.Float32BufferAttribute(c, 3));
        g.setAttribute("aGlow", new THREE.Float32BufferAttribute(gy, 3));
        g.computeVertexNormals();
        g.computeBoundingSphere();
        return g;
      },
    });
  }
  // 400m のマスごとに分けてためる(見えないマスは描かれない)
  function Bags() {
    const m = new Map();
    return {
      at(x, z) {
        const k = gkey(Math.floor(x / 400), Math.floor(z / 400));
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
  // とがった岩: 下の輪から上へ細くなる。面ごとに色を変え、点を少しずらして、ごつごつさせる
  function spire(bag, x, z, yb, h, rad, r, tone, blunt) {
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
    for (let k = 0; k < rings.length - 1; k++)
      for (let i = 0; i < n; i++) {
        const j = (i + 1) % n;
        bag.quad(rings[k][j], rings[k][i], rings[k + 1][j], rings[k + 1][i], rockCol(r, tone), rockCol(r, tone));
      }
    const top = rings[rings.length - 1], apex = [x + lx, yb + h * (blunt ? 1 : 1 + 0.02), z + lz];
    for (let i = 0; i < n; i++) bag.tri(top[(i + 1) % n], top[i], apex, rockCol(r, tone));
  }
  // 点の列にそった、岩の管(アーチ・柱)
  function tube(bag, pts, rads, r, tone, n) {
    n = n || 6;
    const rings = [];
    for (let k = 0; k < pts.length; k++) {
      const p = pts[k], q0 = pts[Math.max(0, k - 1)], q1 = pts[Math.min(pts.length - 1, k + 1)];
      let tx = q1[0] - q0[0], ty = q1[1] - q0[1], tz = q1[2] - q0[2];
      const tl = Math.hypot(tx, ty, tz) || 1;
      (tx /= tl), (ty /= tl), (tz /= tl);
      // 向きに直角な2本の軸
      let ux = -tz, uy = 0, uz = tx;
      let ul = Math.hypot(ux, uz);
      if (ul < 1e-3) (ux = 1), (uz = 0), (ul = 1);
      (ux /= ul), (uz /= ul);
      const vx = ty * uz - tz * uy, vy = tz * ux - tx * uz, vz = tx * uy - ty * ux;
      const ring = [];
      for (let i = 0; i < n; i++) {
        const a = (i / n) * 6.283 + (r() - 0.5) * 0.3, rr = rads[k] * (0.82 + r() * 0.36), c = Math.cos(a) * rr, s = Math.sin(a) * rr;
        ring.push([p[0] + ux * c + vx * s, p[1] + uy * c + vy * s, p[2] + uz * c + vz * s]);
      }
      rings.push(ring);
    }
    for (let k = 0; k < rings.length - 1; k++)
      for (let i = 0; i < n; i++) {
        const j = (i + 1) % n;
        bag.quad(rings[k][j], rings[k][i], rings[k + 1][j], rings[k + 1][i], rockCol(r, tone), rockCol(r, tone));
      }
  }

  // ---------- 材質 ----------
  // 岩: 角ばった面。溶岩に近い足もとは、赤く光る(下から照らされているように)
  // far = 遠くの大きな山(火山)用: ふつうのかすみ(1.3km で見えなくなる)をかけず、もっと遠くまで、うすく かすませる(コースのどこからでも、山の影が見える)
  function rockMat(THREE, far) {
    const m = new THREE.MeshStandardMaterial({ color: 0xffffff, vertexColors: true, roughness: 0.92, metalness: 0.02, flatShading: true, side: THREE.DoubleSide, fog: !far });
    m.onBeforeCompile = (sh) => {
      sh.uniforms.uGlow = U.glow;
      if (far) {
        sh.uniforms.uHaze = U.haze;
        sh.fragmentShader = sh.fragmentShader
          .replace("#include <common>", "#include <common>\nuniform vec3 uHaze;")
          .replace("#include <fog_fragment>", "#include <fog_fragment>\n{ float hd = length(vViewPosition); gl_FragColor.rgb = mix(gl_FragColor.rgb, uHaze, clamp((hd - 200.0) / 1900.0, 0.0, 0.84)); }");
      }
      sh.vertexShader = sh.vertexShader.replace("#include <common>", "#include <common>\nattribute vec3 aGlow;\nvarying float vRockY;\nvarying vec3 vGlow;").replace("#include <begin_vertex>", "#include <begin_vertex>\nvRockY = (modelMatrix * vec4(transformed, 1.0)).y;\nvGlow = aGlow;");
      sh.fragmentShader = sh.fragmentShader
        .replace("#include <common>", "#include <common>\nvarying float vRockY;\nvarying vec3 vGlow;\nuniform float uGlow;")
        .replace("#include <emissivemap_fragment>", "#include <emissivemap_fragment>\n{ float g = 1.0 - smoothstep(vGlow.x, vGlow.x + vGlow.y, vRockY); totalEmissiveRadiance += vec3(1.0, 0.2, 0.025) * uGlow * vGlow.z * (g * g * 1.25 + g * 0.1); }");
    };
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
  // 道の面の絵: 黒い玄武岩の舗装(細かい粒・うすいひび)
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
    c.strokeStyle = "rgba(10,7,6,0.55)";
    for (let i = 0; i < 22; i++) {
      let x = r() * 512, y = r() * 512;
      c.lineWidth = 0.6 + r() * 1.2;
      c.beginPath();
      c.moveTo(x, y);
      for (let k = 0; k < 7; k++) (x += (r() - 0.5) * 60), (y += (r() - 0.5) * 60), c.lineTo(x, y);
      c.stroke();
    }
    const t = new THREE.CanvasTexture(cv);
    t.wrapS = t.wrapT = THREE.RepeatWrapping;
    t.encoding = THREE.sRGBEncoding;
    t.anisotropy = 8;
    return t;
  }
  const hdr = (THREE, r, g, b, o) => new THREE.MeshBasicMaterial(Object.assign({ color: new THREE.Color().setRGB(r, g, b) }, o || {}));

  // ---------- 見た目を作る ----------
  function build(ctx) {
    const THREE = A.THREE, L = D.len, W = D.W, HW = W / 2;
    U = { time: { value: 0 }, camH: { value: 10 }, pix: { value: 0.001 }, glow: { value: 1 }, haze: { value: ctx.scene.fog ? ctx.scene.fog.color : new THREE.Color(D.look.fog) } };
    G = new THREE.Group();
    G.name = "world";
    const rock = rockMat(THREE);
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
    const dTex = deckTex(THREE), deckM = new THREE.MeshStandardMaterial({ map: dTex, roughness: 0.86, metalness: 0.04 });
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
    const bags = Bags(), bagsC = Bags(), rj = rng(2027); // bagsC = 谷の高い岩(道に影を落とさない。落とすと、谷の道が真っ暗になる)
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
    let prev = null;
    for (let k = 0; k < IDX.length; k++) {
      const i = IDX[k], cur = [section(i, 1), section(i, -1)];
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
        bag.glowY = tone ? SY[i] - 1.5 : null;
        for (const s of [0, 1]) {
          const a = prev.c[s], b = cur[s];
          for (let j = 0; j < a.length - 1; j++) {
            // 色は、9m ごと・段ごとに決める(同じ色の面が続いて、大きな岩はだに見える)。壁(j < 5)は、細かく変えない
            const blk = Math.floor((alOf(i) + PRE) / (j < 5 ? 24 : 9)), hh = hash(blk * 5.3 + j * 17.1 + s * 41.7), tn = j < 5 ? 0 : tone;
            bag.quad(a[j], a[j + 1], b[j], b[j + 1], rockColH(hh, rj(), tn), rockColH(hh, rj(), tn));
          }
        }
        bag.glowY = null;
        // 橋げたの底
        if (SB[i]) bag.quad(prev.c[0][6], prev.c[1][6], cur[0][6], cur[1][6], rockCol(rj, 0));
      } else if (prev) {
        // 橋と土台の境め: 土台の切り口を、岩の壁でふさぐ
        const land = SB[i] ? prev.c : cur, bag = bags.at(SX[i], SZ[i]);
        for (let j = 5; j < land[0].length - 1; j++) bag.quad(land[0][j], land[1][j], land[0][j + 1], land[1][j + 1], rockCol(rj, 0), rockCol(rj, 0));
      }
      prev = { i, c: cur };
    }
    // 橋の柱(44m ごと): 溶岩から橋げたまで。上が広がる
    const pillar = (a) => {
      const p = cl(a, 0), y = deckY(a), bag = bags.at(p.x, p.z);
      tube(bag, [[p.x, D.lava - 3, p.z], [p.x, y - 6, p.z], [p.x, y - 3.2, p.z], [p.x, y - 1.45, p.z]], [3.3, 2.3, 2.5, 4.4], rj, 0, 7);
    };
    for (const b of D.bridges)
      for (let a = b[0] + 26; a < b[1] - 12; a += 44) {
        if (JZ.some((j) => a > j.k0 - 16 && a < j.l1 + 16)) continue;
        pillar(a);
      }
    for (const j of JZ) pillar(j.a0 - 5), pillar(j.a1 + 5);
    // 4) 岩
    const rr = rng(909), inCanyon = (al) => al > D.canyon[0] && al < D.canyon[1], onBridge = (al) => D.bridges.some((b) => al > b[0] - 20 && al < b[1] + 20);
    // 道のそばの岩: 中心から dist m の所に、てっぺんが道より top m 高い岩を立てる(道にかからない太さまで)
    const sideRock = (al, sg, dist, top, tone, fat, canyon) => {
      const p = cl(al, sg * dist), q = near(p.x, p.z);
      if (q.d < 7.6) return;
      const yDeck = q.y, drop = Math.max(0, q.d - HW - 1) * 1.7, yb = Math.max(D.lava - 2.5, yDeck - 1.5 - drop - 3), h = yDeck + top - yb;
      const rad = Math.min(q.d - 7.2, Math.max(2.2, h * (fat || 0.2)));
      if (h < 3 || rad < 1.2) return;
      const bag = (canyon ? bagsC : bags).at(p.x, p.z);
      bag.glowY = canyon ? yDeck - 1.5 : null;
      spire(bag, p.x, p.z, yb, h, rad, rr, tone);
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
      tube(ab, pts, rads, rr, 1, 6);
      ab.glowY = null;
    }
    // 谷の、光る むらさきの結晶(壁のすぐ外に、かたまりで生える。黒い岩と赤い光の中の、色の変化)
    const cry = Bag(), rc2 = rng(606);
    for (let al = D.canyon[0] + 12; al < D.canyon[1] - 8; al += 17 + rc2() * 22) {
      const sg = rc2() < 0.5 ? 1 : -1, n = 3 + Math.floor(rc2() * 4), al0 = al + rc2() * 4, lat0 = HW + 1.5 + rc2() * 1.6;
      for (let k = 0; k < n; k++) {
        const p = cl(al0 + (rc2() - 0.5) * 3.4, sg * (lat0 + (rc2() - 0.5) * 1.6)), y = deckY(al0), h = (k ? 1.1 : 2.6) + rc2() * (k ? 2.4 : 3.2), rad = 0.16 + h * 0.07;
        const lx = (rc2() - 0.5) * h * 0.5, lz = (rc2() - 0.5) * h * 0.5, a0 = rc2() * 6.283, bot = [], top = [];
        for (let i = 0; i < 6; i++) {
          const a = a0 + (i / 6) * 6.283;
          bot.push([p.x + Math.cos(a) * rad, y - 1.2, p.z + Math.sin(a) * rad]);
          top.push([p.x + lx * 0.8 + Math.cos(a) * rad * 0.8, y - 1.2 + (h + 1.2) * 0.8, p.z + lz * 0.8 + Math.sin(a) * rad * 0.8]);
        }
        const apex = [p.x + lx, y + h, p.z + lz];
        for (let i = 0; i < 6; i++) {
          const j = (i + 1) % 6, f = 0.5 + 0.5 * hash(i * 1.7 + al0 + k * 3.3), col = [0.5 * f, 0.13 * f, 1.05 * f];
          cry.quad(bot[j], bot[i], top[j], top[i], col);
          cry.tri(top[j], top[i], apex, [col[0] * 1.5, col[1] * 1.7, col[2] * 1.3]);
        }
      }
    }
    if (cry.count()) G.add(new THREE.Mesh(cry.geo(THREE), new THREE.MeshBasicMaterial({ vertexColors: true, side: THREE.DoubleSide })));
    // 道の両端をふさぐ岩(スタートのうしろ・ゴールの先)
    for (const [al, tone] of [[-PRE + 4, 0], [L + POST - 4, 2]])
      for (let k = 0; k < 9; k++) {
        const p = cl(al + (al < 0 ? -1 : 1) * (2 + rr() * 9), (k - 4) * 2.6 + (rr() - 0.5) * 2), y = deckY(al);
        spire(bags.at(p.x, p.z), p.x, p.z, y - 12, 22 + rr() * 30, 4 + rr() * 3, rr, tone);
      }
    // 溶岩の海の島と、遠くの岩(コースから 45m 以上はなれた所)
    let x0 = 1e9, x1 = -1e9, z0 = 1e9, z1 = -1e9;
    for (let i = 0; i < N; i++) (x0 = Math.min(x0, SX[i])), (x1 = Math.max(x1, SX[i])), (z0 = Math.min(z0, SZ[i])), (z1 = Math.max(z1, SZ[i]));
    for (let k = 0; k < 520; k++) {
      const x = x0 - 520 + rr() * (x1 - x0 + 1040), z = z0 - 520 + rr() * (z1 - z0 + 1040), q = near(x, z);
      if (q.d < 45) continue;
      const big = rr() < 0.22, h = big ? 60 + rr() * 120 : 8 + rr() * 46, rad = h * (big ? 0.4 + rr() * 0.3 : 0.3 + rr() * 0.5);
      if (q.d < rad + 30) continue;
      if (rr() < 0.3) spire(bags.at(x, z), x, z, D.lava - 3, 5 + rr() * 16, 14 + rr() * 40, rr, rr() < 0.2 ? 2 : 0, true); // 平らな島
      else spire(bags.at(x, z), x, z, D.lava - 3, h, rad, rr, rr() < 0.12 ? 2 : 0);
    }
    for (const b of bags.all()) {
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
    const L = D.len, e = cl(L, 0), r = rng(4242), bag = Bag(), lavaB = [];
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
    where,
    look: () => D.look,
    postLook: () => "world_" + D.key,
    // レース(js/race.js)へ渡すもの: 区間(テーマと始まり・終わり)・テーマの表・置く仕掛け・落ちてくる物の区間・溶岩の海の高さ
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
