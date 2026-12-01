// シティデュエルの「レース」モード(ロードバイクで自分で操作して競う。このアプリのオリジナルのルールと見た目)。
// - ハンドル: ←→ / A・D / 画面の ◀ ▶ / ゲームパッドの左スティックで、車道の中を左右に動く。角は道に沿って自動で曲がる
// - ほかの選手6人 + ライバル + 自分 = 8人で順位を争う。抜いたら抜き去りの演出(js/overtake.js の Overtake.pass)
// - 道の上に浮かぶ「ボトルカプセル」(光るボトルの形・中で歯車が回る)を取ると、アイテムを1つ持てる(E / Enter / アイテムボタン)
// - 路面の「ブーストレーン」(光る矢じるしの帯)を通るとダッシュ。すぐ後ろについて走る(スリップストリーム)と、ためて飛び出せる
// - 車・人にぶつかると、速さが落ちてふらつく(止まらない)
// city.js からは: Race.start(ctx, on) / Race.step(dt)(走りの計算1回ごと) / Race.accel(s, dt)(自分の加速 m/s²) /
//   Race.side() / Race.rivalSide() / Race.frame(real, p)(カメラを決めたあと・描く前) / Race.result()(ゴールの順位表 HTML)
// 毎コマ新しい物を作らない(使い回す)。音は「BGM・効果音」がオンのときだけ、共有の AudioContext で鳴らす。

const Race = (() => {
  let C = null; // city.js から渡される道具(ゲッター)
  let on = false;
  const N_AI = 6;
  const AI_DEF = [
    // pw: こぐ力(基準に掛ける)、react: GO から動き出すまでの秒、aggr: 攻める度合い(スプリント・風よけ・アイテムの思い切り)
    { name: "アオイ", acc: 0xffffff, frame: 0x0b6f64, kit: 0x18c6b0, css: "#18c6b0", pw: 1.02, react: 0.17, aggr: 0.8, bike: "aero" },
    { name: "ツムギ", acc: 0xffd23d, frame: 0x2a1840, kit: 0xb34dff, css: "#b34dff", pw: 0.99, react: 0.36, aggr: 0.5, bike: "crit" },
    { name: "コマチ", acc: 0x1c1c1c, frame: 0x1c1c1c, kit: 0xffd23d, css: "#ffd23d", pw: 1.0, react: 0.27, aggr: 0.65, bike: "all" },
    { name: "ミナト", acc: 0xff5a5a, frame: 0xdfe8ff, kit: 0x2f7bff, css: "#2f7bff", pw: 0.98, react: 0.44, aggr: 0.4, bike: "heavy" },
    { name: "カエデ", acc: 0x2a2a2a, frame: 0x3a2214, kit: 0xff6a3d, css: "#ff6a3d", pw: 1.03, react: 0.21, aggr: 0.95, bike: "sprint" },
    { name: "ソラ", acc: 0xffffff, frame: 0x173a1e, kit: 0x9be03a, css: "#9be03a", pw: 0.97, react: 0.52, aggr: 0.3, bike: "all" },
  ];
  // 強さ(はじめの画面で選ぶ。端末に覚える)。pw: こぐ力の基準(W。自分は こぐ=270W・スプリント=620W で、同じ式で走る)。
  // 集団がばらけすぎないようにする加減(ペース合わせ): 選手ごとに「自分(プレイヤー)から何m前・後ろにいたいか」(tg: いちばん強い選手〜いちばん弱い選手)があり、
  //   そこより前に出たら、こぐ力を抜く(down: 最大でどれだけ)。遅れたら、少しだけ上げる(up)。走りの式は全員同じで、変えるのは こぐ力 だけ。
  //   やさしい = ほとんどの選手が自分の後ろ、ふつう = 自分が集団のまん中、つよい = 強い選手はどんどん前へ行き、あまり待たない
  //   いたい場所より前にいる選手は、速さの上限も、自分の速さ(いまの速さと、最近8秒のならし vRef の、速い方)に合わせる:
  //   いたい場所で 自分の速さ × lead、そこから 60m 前に出ると × (lead − fall)。ダッシュ(アイテム・スリップストリーム・ブーストレーン)も、この上限まで。
  //   だから、自分が転んでも何百mも離されない。いたい場所より後ろの選手は、上限なしで(こぐ力を up まで上げて)追いついてくる
  // spr: スプリントの思い切り、wait: アイテムを使うまでの間の長さ、err: 角で入りすぎる割合、
  // car: 車を見落とす割合(見落とした車には、よけずにぶつかる)、save: 見えている車にぶつかりそうなとき、落車せずに持ちこたえる割合
  const DIFFS = {
    easy: { name: "やさしい", k: 0.93, tg: [5, -70], down: 0.6, up: 0.1, lead: 1.03, fall: 0.25, spr: 0.45, wait: 1.7, err: 0.06, car: 0.018, save: 0.2 },
    normal: { name: "ふつう", k: 0.99, tg: [36, -40], down: 0.5, up: 0.25, lead: 1.07, fall: 0.2, spr: 0.8, wait: 1, err: 0.035, car: 0.009, save: 0.5 },
    hard: { name: "つよい", k: 1.04, tg: [60, -20], down: 0.3, up: 0.3, lead: 1.1, fall: 0.15, spr: 1.1, wait: 0.7, err: 0.015, car: 0.0012, save: 0.9 },
  };
  let D = DIFFS.normal, diffKey = "normal", raceT = 0, vRef = 9.5;
  // バイクの型(名前と性能はこのアプリのオリジナル。メーカー・商品の名前は使わない)。性能は [最高速, 加速, ハンドリング, 重さ(当たり強さ), スタミナ](1〜6)
  const STAT = ["最高速", "加速", "ハンドリング", "重さ(当たり強さ)", "スタミナ"];
  const BIKES = {
    aero: { name: "エアロ", sub: "スピード型", tag: "エアロ", st: [5, 2, 2, 3, 3], note: "直線がよく伸びる。角とふみ出しは少し苦手" },
    sprint: { name: "スプリンター", sub: "パワー・加速型", tag: "スプリ", st: [3, 5, 3, 3, 2], note: "ふみ出しとスプリントが鋭い。スタミナは短め" },
    all: { name: "オールラウンダー", sub: "バランス型", tag: "万能", st: [3, 3, 3, 3, 4], note: "くせがなく、長くふめる" },
    crit: { name: "クリテリウム", sub: "ハンドリング型", tag: "クリテ", st: [2, 4, 5, 2, 3], note: "角をするどく曲がれる。軽いので当たりには弱い" },
    heavy: { name: "ヘビー", sub: "当たりに強い", tag: "ヘビー", st: [4, 2, 2, 5, 3], note: "ぶつかっても弾かれにくい。ふみ出しは重い" },
  };
  const PARTS = {
    wheel: { name: "ホイール", opts: { std: ["標準", [0, 0, 0, 0, 0]], light: ["軽量", [-0.5, 1, 0, -0.5, 0]], deep: ["ディープ", [1, -0.5, -0.5, 0, 0]] } },
    tire: { name: "タイヤ", opts: { std: ["標準", [0, 0, 0, 0, 0]], grip: ["グリップ", [-0.5, 0, 1, 0, 0]], roll: ["転がり", [0.5, 0, -0.5, 0, 0.5]] } },
    gear: { name: "ギア", opts: { std: ["標準", [0, 0, 0, 0, 0]], accel: ["加速より", [-1, 1, 0, 0, 0]], speed: ["最高速より", [1, -1, 0, 0, 0]] } },
  };
  let pick = { type: "all", wheel: "std", tire: "std", gear: "std" }, assist = false;
  function statsOf(p) {
    const st = (BIKES[p.type] || BIKES.all).st.slice();
    for (const k of Object.keys(PARTS)) {
      const o = PARTS[k].opts[p[k]] || PARTS[k].opts.std;
      for (let i = 0; i < 5; i++) st[i] += o[1][i];
    }
    return st.map((x) => Math.max(1, Math.min(6, x)));
  }
  // 性能の数字 → 走りの式の値(全員同じ式。3 がふつう)
  function perfOf(st) {
    const [top, acc, hand, wt, stam] = st;
    return {
      cda: 0.32 * (1 - 0.045 * (top - 3)), boostV: 17.2 * (1 + 0.015 * (top - 3)), low: Math.max(0, 0.3 + 0.18 * (acc - 3)), sprP: 620 * (1 + 0.03 * (acc - 3)),
      grip: 1 + 0.07 * (hand - 3), gripV: Math.sqrt(1 + 0.07 * (hand - 3)), steer: 1 + 0.1 * (hand - 3), mass: 80 + 5 * (wt - 3),
      drainT: 14 * (1 + 0.14 * (stam - 3)), recT: 45 / (1 + 0.1 * (stam - 3)),
    };
  }
  const CTL = { ped: 0, brake: false, sprint: false, auto: false, free: false, vmax: 99 };
  // ハンドルを持つ位置(本物のロードバイクと同じ考え方)。走っている間、いつでも切りかえられる(Q・画面のボタン)。全員同じ決まり:
  //   下ハン(pos = 1): 体を低くして空気の抵抗を減らす(−10% → 平地で約 +3.5% 速い)。体がきゅうくつなので、スタミナの戻りは遅い(×0.45)。ハンドルは少し重い
  //   ブラケット(pos = 0): 体を起こす。空気の抵抗が増えて(+6%)最高速は落ちるが、スタミナがはっきり速く戻る(×1.8)。ハンドルは軽く、前も見やすい
  // 攻めるとき・下り・人の後ろにつくときは下ハン、回復したいときはブラケット。スプリントはどちらでもできる(下ハンの方が伸びる)
  const POS = [
    { name: "ブラケット", cda: 1.06, rec: 1.8, steer: 1.05, note: "回復 ×1.8 ・ 空気抵抗 +6%" },
    { name: "下ハン", cda: 0.9, rec: 0.45, steer: 0.9, note: "空気抵抗 −10% ・ 回復 ×0.45" },
  ];
  let myPos = 0;
  function togglePos() {
    const M = R[0], s = C && C.sim;
    if (!on || !M || !s || s.paused || s.done) return;
    M.pos = myPos = M.pos ? 0 : 1;
    snd("pos");
    pop(`${POS[M.pos].name}: ${POS[M.pos].note}`, M.pos ? "#7fe0ff" : "#7dffb0");
  }
  // ギア(前2枚 × 後ろ11枚の、よくある組み合わせ)。ケイデンス(1分間の回転数)が 80〜100 におさまるように、自動で変速する(スプリント中は 92〜112)。
  // ケイデンス = 速さ ÷ (タイヤの外周 × ギア比) × 60。変速の一瞬(後ろ0.18秒・前0.35秒)は、こぐ力が少し抜ける。自分のバイクだけ(計器に出す)
  const RINGS = [50, 34], COGS = [11, 12, 13, 14, 15, 17, 19, 21, 23, 25, 28], CIRC = 2.105;
  const GEAR = { f: 1, r: 7, shT: 0, cd: 0, cad: 0 };
  function gearStep(v, dt, spr, ped) {
    const g = GEAR, cadOf = (f, r) => (v / (CIRC * (RINGS[f] / COGS[r]))) * 60;
    if (g.shT > 0) g.shT -= dt;
    if ((g.cd -= dt) <= 0 && v > 0.5) {
      const cad = cadOf(g.f, g.r), hi = spr ? 112 : 98, lo = spr ? 92 : 80;
      let f = g.f, r = g.r;
      // 前: 速くなったら大きい方(約24km/hから)、遅くなったら小さい方(約17km/hまで)。替えたときは、後ろを近いギア比に合わせる
      const wantF = f === 1 ? (v > 6.7 ? 0 : 1) : v < 4.7 ? 1 : 0;
      if (wantF !== f) {
        const ratio = RINGS[f] / COGS[r];
        let bd = 9;
        for (let i = 0; i < COGS.length; i++) if (Math.abs(RINGS[wantF] / COGS[i] - ratio) < bd) (bd = Math.abs(RINGS[wantF] / COGS[i] - ratio)), (r = i);
        f = wantF;
      } else if (cad > hi && r > 0) r -= cad > hi + 22 && r > 1 ? 2 : 1; // 急に速くなったとき(ダッシュ)は、2枚ずつ
      else if (cad < lo && r < 10) r += cad < lo - 22 && r < 9 ? 2 : 1;
      if (f !== g.f || r !== g.r) {
        const front = f !== g.f;
        (g.f = f), (g.r = r), (g.shT = front ? 0.35 : 0.18), (g.cd = front ? 0.9 : 0.42);
        snd("shift", front ? 1 : 0.6);
      }
    }
    g.cad += ((ped ? cadOf(g.f, g.r) : 0) - g.cad) * Math.min(1, dt * (ped ? 8 : 4));
  }
  // 道の線に沿って走る人(ほかの選手・ハンドル補助あり)は、道幅を使って大きく回れない分、角を少し速く曲がれることにする
  // (自由に走る人は、外から入って内へ切る・歩道をかすめる、で同じくらいの速さで曲がれる)
  const RAIL = 1.3;
  // アイテム(名前・説明・アイコンはこのアプリのオリジナル)
  const SVG = (d) => `<svg viewBox="0 0 32 32" width="100%" height="100%" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round">${d}</svg>`;
  const ITEMS = {
    wind: { name: "追い風", note: "3秒ダッシュ", col: "#7fe0ff", ic: SVG('<path d="M4 11h14a4 4 0 1 0-4-4"/><path d="M4 17h20a4 4 0 1 1-4 4"/><path d="M4 23h9"/>') },
    gel: { name: "エナジージェル", note: "スタミナ満タン+小ダッシュ", col: "#ffb84d", ic: SVG('<path d="M11 4h10l-1 4v15a5 5 0 0 1-8 0V8z"/><path d="M13 14h6M13 18h6"/>') },
    draft: { name: "スリップストリーム", note: "前の選手へ吸い寄せ→飛び出し", col: "#c58bff", ic: SVG('<path d="M5 9l7 7-7 7"/><path d="M14 9l7 7-7 7"/><circle cx="26" cy="16" r="2.5"/>') },
    splash: { name: "水しぶきボトル", note: "前の選手に投げる(ふらつく)", col: "#4dc3ff", ic: SVG('<path d="M13 3h6v4l2 3v17a2 2 0 0 1-2 2h-6a2 2 0 0 1-2-2V10l2-3z"/><path d="M11 15h10"/><path d="M26 8l2-2M27 13h3M4 8L2 6M5 13H2"/>') },
    cone: { name: "紙吹雪コーン", note: "後ろに置く(当たると減速)", col: "#ff5fa8", ic: SVG('<path d="M16 4l8 22H8z"/><path d="M10.5 19h11M13 12h6"/><path d="M4 27h24"/>') },
    vest: { name: "ウインドベスト", note: "1回だけ攻撃・衝突を防ぐ", col: "#7dffb0", ic: SVG('<path d="M11 4l5 5 5-5 6 4-2 8v12H7V16L5 8z"/><path d="M16 9v19"/>') },
  };
  const KEYS = Object.keys(ITEMS);

  // ---------- 状態 ----------
  let R = []; // 走る人: [0]=自分, [1]=ライバル, [2..]=ほかの選手
  let rows = [], pads = [], cones = [], shots = [], bends = [];
  let rollT = 0, rollPick = null, rollIx = 0;
  let input = { l: 0, r: 0, tl: 0, tr: 0, gx: 0, d: 0, lastT: -99 };
  let draftT = 0, draftCD = 0, draftOn = false, padFlash = 0, hitFlash = 0, kickFov = 0, passCD = 0, bumpCD = 0;
  let rank = 8, rankShown = 0, hudT = 0, started = false, lastRank = 8;
  let autoMe = false, driftFx = 0, lastKm = false, GRIP = 14, rumT = 0, sqT = 0, emitAcc = 0;
  // スタート: cdT = GO までの秒(4→0)。GO のあと0.3秒以内に こぐ を押し始めるとスタートダッシュ
  let cdT = 0, goAt = null, pedPrev = false, pedAt = null, grid = [0, 0], shakeT = 0, arch = null;
  let seed = 7, rig = null; // rig: 試験用に、次のルーレットの結果を決めておく
  const dbg = []; // 試験用: コース復帰の記録(いつ・どこで・なぜ)
  const rnd = () => ((seed = (seed * 16807) % 2147483647) / 2147483647);
  // 3Dの物(作るのは start のときだけ)
  let G = null;

  function mkRacer(kind, name, css) {
    return { kind, name, css, along: 0, v: 0, side: 0, sideV: 0, tSide: 0, base: 0.2, lineT: 0, lo: -0.55, hi: 2.4, item: null, useT: 0, shieldT: 0, wobT: 0, boostT: 0, magT: 0, mag: null, done: false, ft: 0, b: null, cvT: 0, cv: 99, dodgeT: 0, dodge: 0, carNear: false, lean: 0, pw: 1, react: 0.25, aggr: 0.6, st: 1, sprOn: false, sprT: 0, sprCD: 0, go: false, draftT: 0, draftCD: 0, drafting: false, holdT: 0, passDir: 0, bk: perfOf([3, 3, 3, 3, 3]), bike: "all", pwK: 1, P: 0, kr: 0, krT: 0, stRate: 0, pos: 0, posK: 0, posT: 0, under: 0, warn: 0, eR: 3, crash: null, invT: 0, dropT: 0, shoveT: 0, stumT: 0, mist: 1, curbT: 0, curbS: 0, inC: false, shCD: 0, duelT: 0, duelHit: 0, loseT: 0, hitT: 0, pushV: 0, touch: null, leanT: 0, leanCD: 3, leanO: null, tgt: 0, eT: 0, rescCD: 0, W: 4, nCar: 0, nOut: 0, drift: false, driftT: 0, hitCD: 0, sprNow: false, armA: false, armB: false, prevRel: null, shadow: true, vis: true, ix: 0 };
  }
  const isMe = (r) => r.kind === "me";
  const sfxOn = () => !!(C && C.$("ct-bgm") && C.$("ct-bgm").checked);

  // ---------- 始める ----------
  function start(ctx, want) {
    C = ctx;
    cleanup();
    on = !!want;
    const hud = C.$("ct-hud");
    if (hud) hud.classList.toggle("rc-on", on);
    if (!on) return;
    seed = 7 + Math.floor(Math.random() * 1e5);
    GRIP = (C.grip && C.grip()) || 14;
    const s = C.sim;
    R = [mkRacer("me", "YOU", "#ff8a1f"), mkRacer("rival", (C.foeName && C.foeName()) || "ライバル", "#ff4455")];
    try {
      const k = (C.$("ct-rdiff") && C.$("ct-rdiff").value) || localStorage.getItem("city_race_diff") || "normal";
      diffKey = DIFFS[k] ? k : "normal";
    } catch (e) {
      diffKey = "normal";
    }
    D = DIFFS[diffKey];
    raceT = 0;
    vRef = 9.5;
    // ライバルも、レースではほかの選手と同じように自分で走る(強い方の一人)
    Object.assign(R[1], { side: 1.1, tSide: 1.1, pw: 1.02, react: 0.23, aggr: 0.75, ix: 6, bike: "aero", bk: perfOf(BIKES.aero.st) });
    loadPick();
    R[0].bike = pick.type;
    R[0].bk = perfOf(statsOf(pick));
    lastKm = false;
    R[0].side = 0.15;
    R[0].pos = myPos; // 持つ位置は、やり直しても覚えている
    for (let i = 0; i < N_AI; i++) {
      const d = AI_DEF[i], r = mkRacer("ai", d.name, d.css);
      (r.pw = d.pw), (r.react = d.react), (r.aggr = d.aggr), (r.bike = d.bike), (r.bk = perfOf(BIKES[d.bike].st));
      r.ix = i;
      // スタート: 2列のスタートの列(自分とライバルはいちばん後ろの列。抜いていく楽しさ)
      r.along = 4 + 4 * (2 - Math.floor(i / 2));
      r.side = i % 2 ? 1.3 : 0.15;
      r.tSide = r.side;
      r.base = rnd() * 0.5;
      r.b = C.makeBiker(d.frame, d.kit);
      kit(r.b, d);
      mergeStatic(r.b);
      r.tag = C.nameTag(d.name, d.css);
      r.b.g.add(r.tag);
      r.b.g.traverse((o) => o.isMesh && (o.castShadow = true));
      C.scene.add(r.b.g);
      R.push(r);
    }
    // ペース合わせの「いたい場所」: 強い選手(こぐ力と思い切り)から順に、D.tg[0] 〜 D.tg[1]
    R.slice(1).sort((a, b) => b.pw + b.aggr * 0.05 - (a.pw + a.aggr * 0.05)).forEach((r, i, arr) => (r.tgt = D.tg[0] + ((D.tg[1] - D.tg[0]) * i) / (arr.length - 1)));
    rank = R.length;
    layout();
    findBends();
    build3D();
    buildHud();
    started = false;
  }
  // やり直し: いまのコースとバイクのまま、スタートの列からもう一度(ページは読み直さない)。R を0.6秒押し続ける・⚙ の中のボタン・ゴールの画面の「もう一度」
  let rstAt = 0;
  function restart() {
    if (!on || !C || !C.restart) return;
    C.restart(); // city.js: 時間・位置・ゴールの画面・音を、はじめの状態へ
    start(C, true);
    const hud = C.$("ct-hud");
    if (hud) hud.classList.remove("rc-opts");
    pop("スタートの列から、もう一度!", "#7fe0ff");
  }
  // ジャージの柄(胸と腰の2本の帯・肩の色)とヘルメットの色を、選手ごとに(このアプリのオリジナルの柄。ロゴは描かない)
  function kit(b, d) {
    const THREE = C.THREE;
    // 上半身の物(帯・ヘルメット)は、腰を軸に倒れる入れ物(b.up)に入れる
    const hp = b.up && b.up.userData.hip, addU = (m) => (hp ? ((m.position.x -= hp[0]), (m.position.y -= hp[1]), b.up.add(m)) : b.g.add(m));
    const accM = new THREE.MeshStandardMaterial({ color: d.acc, roughness: 0.5, metalness: 0.1 });
    const kitM = new THREE.MeshStandardMaterial({ color: d.kit, roughness: 0.35, metalness: 0.25 });
    const A = new THREE.Vector3(-0.16, 0.98, 0), B = new THREE.Vector3(0.3, 1.33, 0), ax = B.clone().sub(A), L = ax.length();
    ax.normalize();
    const q = new THREE.Quaternion().setFromUnitVectors(new THREE.Vector3(0, 1, 0), ax);
    for (const [u, h, m] of [[0.42, 0.07, accM], [0.58, 0.035, accM], [0.12, 0.09, kitM]]) {
      const band = new THREE.Mesh(new THREE.CylinderGeometry(0.126, 0.126, h, 14, 1, true), m);
      band.position.copy(A).addScaledVector(ax, L * u);
      band.quaternion.copy(q);
      band.scale.z = 1.26;
      addU(band);
    }
    // ヘルメット: 選手の色の殻に、まん中の1本線
    const shell = new THREE.Mesh(new THREE.SphereGeometry(0.121, 14, 8, 0, Math.PI * 2, 0, Math.PI * 0.42), kitM);
    shell.position.set(0.39, 1.495, 0);
    shell.scale.set(1.26, 1, 1);
    const stripe = new THREE.Mesh(new THREE.SphereGeometry(0.124, 14, 6, 0, Math.PI * 2, 0, Math.PI * 0.42), accM);
    stripe.position.copy(shell.position);
    stripe.scale.set(1.27, 1, 0.22);
    addU(shell), addU(stripe);
  }
  // 乗り手の形(約55個の部品)のうち、こぐ動きで動かない部品を、同じ材質ごとに1つにまとめる(描く命令を約55→約17に)。
  // 動く部品は、pose を1回動かして位置が変わったもので見分ける(脚・クランク)。車輪は回るので、車輪ごとにまとめる
  function mergeStatic(b) {
    const THREE = C.THREE;
    const snap = (o) => o.position.toArray().concat(o.quaternion.toArray(), o.scale.toArray()).join(",");
    const before = new Map();
    b.g.traverse((o) => o.isMesh && before.set(o, snap(o)));
    b.pose(0.9, 0);
    b.pose(-0.9, 0);
    b.pose(0.4, 0);
    const groups = new Map(); // parent → material → [mesh]
    for (const [o, sg] of before) {
      if (snap(o) !== sg) continue; // 動いた
      const par = o.parent;
      if (!groups.has(par)) groups.set(par, new Map());
      const gm = groups.get(par);
      if (!gm.has(o.material)) gm.set(o.material, []);
      gm.get(o.material).push(o);
    }
    for (const [par, gm] of groups)
      for (const [mat, list] of gm) {
        if (list.length < 2) continue;
        const pos = [], nor = [];
        for (const o of list) {
          o.updateMatrix();
          const gg = (o.geometry.index ? o.geometry.toNonIndexed() : o.geometry.clone()).applyMatrix4(o.matrix);
          const pa = gg.attributes.position.array, na = gg.attributes.normal.array;
          for (let i = 0; i < pa.length; i++) pos.push(pa[i]), nor.push(na[i]);
          gg.dispose();
          par.remove(o);
          o.geometry.dispose();
        }
        const geo = new THREE.BufferGeometry();
        geo.setAttribute("position", new THREE.Float32BufferAttribute(pos, 3));
        geo.setAttribute("normal", new THREE.Float32BufferAttribute(nor, 3));
        par.add(new THREE.Mesh(geo, mat));
      }
  }
  function cleanup() {
    // レースで作った物(ほかの選手・宝箱など)は、形と材質も GPU から消す(やり直すたびに増えないように)
    const drop = (g) =>
      g.traverse((o) => {
        if (o.geometry) o.geometry.dispose();
        const ms = o.material ? (Array.isArray(o.material) ? o.material : [o.material]) : [];
        for (const m of ms) m.map && m.map.dispose(), m.dispose();
        if (o.isInstancedMesh) o.dispose();
      });
    for (const r of R) if (r.b && r.b.g.parent) r.b.g.parent.remove(r.b.g), drop(r.b.g);
    R = [];
    if (G && G.root && G.root.parent) G.root.parent.remove(G.root), drop(G.root);
    G = null;
    lineC = null;
    rstAt = 0;
    Object.assign(GEAR, { f: 1, r: 7, shT: 0, cd: 0, cad: 0 });
    rows = [];
    pads = [];
    cones = [];
    shots = [];
    bends = [];
    rollT = 0;
    rollPick = null;
    draftT = 0;
    for (const id of ["rc-hud", "rc-prog", "rc-slotw", "rc-list", "rc-gauge", "rc-cd", "rc-shout", "rc-turn", "rc-edgeL", "rc-edgeR", "rc-feed", "rc-off", "rc-rst", "rc-optb"]) {
      const h = document.getElementById(id);
      if (h) h.remove();
    }
    cdT = 0;
    goAt = null;
    arch = null;
    if (typeof document !== "undefined") document.body.classList.remove("rc");
    const row = document.getElementById("rc-row");
    if (row) row.remove();
  }
  // カプセルの列(300〜500mごと)とブーストレーン(列と列の間に、ときどき)
  function layout() {
    const L = C.routeLen();
    let a = 170;
    let k = 0;
    while (a < L - 120) {
      const n = 3 + (rnd() < 0.5 ? 1 : 0);
      const caps = [];
      for (let i = 0; i < n; i++) caps.push({ u: (i + 0.5) / n, side: 0, until: -1, x: 0, y: 0, z: 0, ok: false });
      rows.push({ along: a, caps, sideT: -99, posT: -99 });
      const next = a + 300 + rnd() * 200;
      if (k % 2 === 0 || rnd() < 0.4) {
        const pa = a + (next - a) * (0.4 + rnd() * 0.2);
        if (pa < L - 80) pads.push({ along: pa, u: rnd(), side: 0, sideT: -99, posT: -99, pts: [0, 1, 2, 3, 4].map(() => ({ x: 0, y: 0, z: 0, yaw: 0 })), hitBy: new Set() });
      }
      a = next;
      k++;
    }
  }
  // コースの曲がる所・分かれ道(24m の間に向きが 20度以上変わる所)を、はじめに全部ひろっておく。そこに「コースはこちら」の矢印板を立てる
  function findBends() {
    const L = C.routeLen();
    let last = -99;
    for (let a = 30; a < L - 25; a += 4) {
      const p = C.riderPos(a - 12, 0), q = C.riderPos(a + 12, 0);
      const ang = Math.atan2(p.tx * q.tz - p.tz * q.tx, p.tx * q.tx + p.tz * q.tz); // 右へ曲がるとき正
      if (Math.abs(ang) < 0.35) continue;
      if (a - last < 30) {
        const b = bends[bends.length - 1];
        if (Math.abs(ang) > Math.abs(b.ang) && ang * b.ang > 0) (b.along = a), (b.ang = ang);
        if (ang * b.ang > 0) continue;
      }
      bends.push({ along: a, ang, dir: ang > 0 ? 1 : -1, posT: -99, pts: [0, 1, 2].map(() => ({ x: 0, y: 0, z: 0, yaw: 0 })) });
      last = a;
    }
  }
  // 横の範囲: 車道の左端(走る線から左へ0.9m)の少し内側から、右端の少し内側まで。広い道でも7.5mまで
  function lims(r, dt) {
    const q = C.Roads.ride(Math.max(0, r.along)), W = q ? q.W : 4;
    const hi = Math.max(0.5, Math.min(W - 1.5, 7.5));
    r.W = W;
    r.hi = dt > 0 ? r.hi + (hi - r.hi) * Math.min(1, dt * 2) : hi;
    r.lo = -0.55;
    r.eR = W - 1.5 > 7.5 ? 99 : r.hi + 0.6; // 車道の右の端(とても広い道は、端まで行かせない)
  }
  // 物を置く横の位置(自転車が走る左寄りの範囲: 右端か3.6mの近い方まで)
  function bandSide(along, u) {
    const q = C.Roads.ride(Math.max(0, along)), W = q ? q.W : 4;
    const hi = Math.max(0.5, Math.min(W - 1.5, 3.6)), lo = -0.4;
    return lo + u * (hi - lo);
  }

  // ---------- 3Dの物 ----------
  function build3D() {
    const THREE = C.THREE;
    const root = new THREE.Group();
    root.name = "race";
    // 宝箱(アイテム): ふた付きの箱。合わせ目が光り、正面に歯車のしるし。足もとの光の輪と、遠くから見える光の柱。
    // 取ると、ふたがぱかっと開いて光があふれ、少しして消える(数秒でまた出てくる)。形も色も、このアプリのオリジナル
    const mergeG = (list) => {
      const pos = [], nor = [];
      for (const g0 of list) {
        const g = g0.index ? g0.toNonIndexed() : g0;
        for (const x of g.attributes.position.array) pos.push(x);
        for (const x of g.attributes.normal.array) nor.push(x);
      }
      const out = new THREE.BufferGeometry();
      out.setAttribute("position", new THREE.Float32BufferAttribute(pos, 3));
      out.setAttribute("normal", new THREE.Float32BufferAttribute(nor, 3));
      return out;
    };
    const CW = 0.74, CD = 0.48, CH = 0.36, CR = CD / 2;
    const halfCyl = (r, w, z) => new THREE.CylinderGeometry(r, r, w, 14, 1, false, 0, Math.PI).rotateX(Math.PI / 2).rotateZ(Math.PI / 2).translate(-CR, 0, z);
    const bodyG = mergeG([new THREE.BoxGeometry(CD, CH, CW).translate(0, CH / 2, 0), new THREE.BoxGeometry(CD + 0.07, 0.05, CW + 0.07).translate(0, 0.025, 0)]);
    const lidG = halfCyl(CR, CW, 0);
    const seamBG = mergeG([new THREE.BoxGeometry(CD + 0.025, CH + 0.01, 0.07).translate(0, CH / 2, -0.24), new THREE.BoxGeometry(CD + 0.025, CH + 0.01, 0.07).translate(0, CH / 2, 0.24), new THREE.BoxGeometry(CD + 0.03, 0.035, CW + 0.03).translate(0, CH - 0.018, 0)]);
    const seamLG = mergeG([halfCyl(CR + 0.013, 0.07, -0.24), halfCyl(CR + 0.013, 0.07, 0.24)]);
    const chestM = new THREE.MeshStandardMaterial({ color: 0x4a2fb0, emissive: 0x24107a, emissiveIntensity: 0.75, roughness: 0.32, metalness: 0.5 });
    const seamM = new THREE.MeshBasicMaterial({ color: new THREE.Color(0x7fffe0).convertSRGBToLinear().multiplyScalar(1.5), toneMapped: false });
    const gs = new THREE.Shape();
    const TEETH = 8;
    for (let i = 0; i < TEETH * 2; i++) {
      const a0 = (i / (TEETH * 2)) * Math.PI * 2, a1 = ((i + 1) / (TEETH * 2)) * Math.PI * 2, rr = i % 2 ? 0.085 : 0.11;
      if (i === 0) gs.moveTo(Math.cos(a0) * rr, Math.sin(a0) * rr);
      else gs.lineTo(Math.cos(a0) * rr, Math.sin(a0) * rr);
      gs.lineTo(Math.cos(a1) * rr, Math.sin(a1) * rr);
    }
    const hole = new THREE.Path();
    hole.absarc(0, 0, 0.035, 0, Math.PI * 2, true);
    gs.holes.push(hole);
    const gearG = new THREE.ExtrudeGeometry(gs, { depth: 0.03, bevelEnabled: false });
    gearG.translate(0, 0, -0.015);
    gearG.rotateY(Math.PI / 2);
    const gearM = new THREE.MeshBasicMaterial({ color: new THREE.Color(0xffc83d).convertSRGBToLinear().multiplyScalar(1.3), toneMapped: false });
    const ringG = new THREE.RingGeometry(0.36, 0.56, 28);
    ringG.rotateX(-Math.PI / 2);
    const ringM = new THREE.MeshBasicMaterial({ color: new THREE.Color(0x6ff7d8).convertSRGBToLinear(), toneMapped: false, transparent: true, opacity: 0.5, depthWrite: false, blending: THREE.AdditiveBlending, polygonOffset: true, polygonOffsetFactor: -4, polygonOffsetUnits: -8 });
    const MAXC = 64;
    const cBody = new THREE.InstancedMesh(bodyG, chestM, MAXC), cLid = new THREE.InstancedMesh(lidG, chestM, MAXC), cSeamB = new THREE.InstancedMesh(seamBG, seamM, MAXC), cSeamL = new THREE.InstancedMesh(seamLG, seamM, MAXC);
    const gear = new THREE.InstancedMesh(gearG, gearM, MAXC), ring = new THREE.InstancedMesh(ringG, ringM, MAXC);
    for (const m of [cBody, cLid, cSeamB, cSeamL, gear, ring]) (m.count = 0), (m.frustumCulled = false), m.instanceMatrix.setUsage(THREE.DynamicDrawUsage), root.add(m);
    cBody.castShadow = cLid.castShadow = true;
    // まわりの光(やわらかい玉を、足し算で光らせる。開くときに大きくふくらむ)
    const haloM = new THREE.MeshBasicMaterial({ color: new THREE.Color(0x8a6bff).convertSRGBToLinear(), toneMapped: false, transparent: true, opacity: 0.3, side: THREE.BackSide, depthWrite: false, blending: THREE.AdditiveBlending });
    const halo = new THREE.InstancedMesh(new THREE.SphereGeometry(0.62, 14, 10), haloM, MAXC);
    (halo.count = 0), (halo.frustumCulled = false), halo.instanceMatrix.setUsage(THREE.DynamicDrawUsage), (halo.renderOrder = 2), root.add(halo);
    // 遠くからでも見える、細い光の柱(ゆらゆら光る)
    const beamG = new THREE.CylinderGeometry(0.07, 0.2, 7, 8, 1, true);
    beamG.translate(0, 3.5, 0);
    const beamM = new THREE.MeshBasicMaterial({ color: new THREE.Color(0x9f8bff).convertSRGBToLinear(), toneMapped: false, transparent: true, opacity: 0.3, depthWrite: false, blending: THREE.AdditiveBlending, side: THREE.DoubleSide });
    const beam = new THREE.InstancedMesh(beamG, beamM, MAXC);
    (beam.count = 0), (beam.frustumCulled = false), beam.instanceMatrix.setUsage(THREE.DynamicDrawUsage), root.add(beam);
    // 箱・ふた・しるしの置き場所を計算するための、見えない入れ物(ふたは後ろの辺を軸に開く)
    const dRoot = new THREE.Object3D(), dLid = new THREE.Object3D(), dGear = new THREE.Object3D();
    dLid.position.set(CR, CH, 0);
    dGear.position.set(-CR - 0.02, CH * 0.62, 0);
    dRoot.add(dLid, dGear);
    // 当たったとき・取ったときの、星の形のきらめき(大きめの粒)と、広がる水の輪
    const scv = document.createElement("canvas");
    scv.width = scv.height = 64;
    const sc2 = scv.getContext("2d");
    sc2.translate(32, 32);
    const sg2 = sc2.createRadialGradient(0, 0, 0, 0, 0, 30);
    sg2.addColorStop(0, "rgba(255,255,255,1)");
    sg2.addColorStop(0.25, "rgba(255,255,255,.55)");
    sg2.addColorStop(1, "rgba(255,255,255,0)");
    sc2.fillStyle = sg2;
    sc2.beginPath();
    for (let i = 0; i < 8; i++) {
      const a = (i / 8) * Math.PI * 2, rr = i % 2 ? 6 : 30;
      sc2[i ? "lineTo" : "moveTo"](Math.cos(a) * rr, Math.sin(a) * rr);
    }
    sc2.closePath();
    sc2.fill();
    const NS = 160, sPos = new Float32Array(NS * 3), sCol = new Float32Array(NS * 3);
    for (let i = 0; i < NS; i++) sPos[i * 3 + 1] = -1e5;
    const sGeo = new THREE.BufferGeometry();
    sGeo.setAttribute("position", new THREE.BufferAttribute(sPos, 3).setUsage(THREE.DynamicDrawUsage));
    sGeo.setAttribute("color", new THREE.BufferAttribute(sCol, 3).setUsage(THREE.DynamicDrawUsage));
    const stars = new THREE.Points(sGeo, new THREE.PointsMaterial({ size: 0.7, map: new THREE.CanvasTexture(scv), vertexColors: true, transparent: true, depthWrite: false, blending: THREE.AdditiveBlending, toneMapped: false }));
    stars.frustumCulled = false;
    root.add(stars);
    const wRingG = new THREE.RingGeometry(0.82, 1, 36);
    wRingG.rotateX(-Math.PI / 2);
    const crownG = new THREE.CylinderGeometry(0.62, 0.45, 0.9, 24, 1, true);
    crownG.translate(0, 0.45, 0);
    const waves = [];
    for (let i = 0; i < 4; i++) {
      const wm = new THREE.MeshBasicMaterial({ color: 0xffffff, transparent: true, opacity: 0, depthWrite: false, blending: THREE.AdditiveBlending, side: THREE.DoubleSide, toneMapped: false });
      const g = new THREE.Group();
      g.add(new THREE.Mesh(wRingG, wm), new THREE.Mesh(crownG, wm));
      g.visible = false;
      root.add(g);
      waves.push({ g, m: wm, t: 9, col: new THREE.Color() });
    }
    // ダッシュ中の光の帯(自分の後ろ。足もとと肩の高さの2本)
    const TN = 28, trG = new THREE.BufferGeometry();
    trG.setAttribute("position", new THREE.BufferAttribute(new Float32Array(TN * 4 * 3), 3).setUsage(THREE.DynamicDrawUsage));
    trG.setAttribute("color", new THREE.BufferAttribute(new Float32Array(TN * 4 * 4), 4).setUsage(THREE.DynamicDrawUsage));
    const tIdx = [];
    for (const o of [0, TN * 2]) for (let i = 0; i < TN - 1; i++) tIdx.push(o + i * 2, o + i * 2 + 1, o + i * 2 + 2, o + i * 2 + 1, o + i * 2 + 3, o + i * 2 + 2);
    trG.setIndex(tIdx);
    const trM = new THREE.Mesh(trG, new THREE.MeshBasicMaterial({ vertexColors: true, transparent: true, depthWrite: false, blending: THREE.AdditiveBlending, side: THREE.DoubleSide, toneMapped: false }));
    trM.frustumCulled = false;
    trM.visible = false;
    root.add(trM);
    // ブーストレーン: 路面の矢じるし(前向き)と、下の帯。矢じるしは前へ流れるように光る
    const ch = new THREE.Shape();
    ch.moveTo(0.55, 0);
    ch.lineTo(-0.02, 0.74);
    ch.lineTo(-0.52, 0.74);
    ch.lineTo(0.04, 0);
    ch.lineTo(-0.52, -0.74);
    ch.lineTo(-0.02, -0.74);
    ch.closePath();
    const chevG = new THREE.ShapeGeometry(ch);
    chevG.rotateX(-Math.PI / 2);
    const chevM = new THREE.MeshBasicMaterial({ color: 0xffffff, toneMapped: false, transparent: true, opacity: 0.95, depthWrite: false, polygonOffset: true, polygonOffsetFactor: -6, polygonOffsetUnits: -12, fog: false });
    const stripG = new THREE.PlaneGeometry(2.05, 2.6);
    stripG.rotateX(-Math.PI / 2);
    const stripM = new THREE.MeshBasicMaterial({ color: new THREE.Color(0x5a1a9a).convertSRGBToLinear(), toneMapped: false, transparent: true, opacity: 0.72, depthWrite: false, polygonOffset: true, polygonOffsetFactor: -5, polygonOffsetUnits: -10 });
    const MAXP = 60;
    const chev = new THREE.InstancedMesh(chevG, chevM, MAXP), strip = new THREE.InstancedMesh(stripG, stripM, MAXP);
    for (const m of [chev, strip]) (m.count = 0), (m.frustumCulled = false), m.instanceMatrix.setUsage(THREE.DynamicDrawUsage), root.add(m);
    chev.renderOrder = 4;
    const c0 = new THREE.Color();
    for (let i = 0; i < MAXP; i++) chev.setColorAt(i, c0.set(0xff3d9a));
    // コースの矢印板: 曲がる所・分かれ道の外側に、車の屋根より高く立てる(2本の柱 + 光る矢じるしの板。矢じるしは曲がる向きへ流れる)。
    // 右向きと左向きで、絵を1枚ずつ(このアプリのオリジナルの絵。文字は「COURSE」だけ)
    const arrowTex = (dir) => {
      const cvs = document.createElement("canvas");
      cvs.width = 512;
      cvs.height = 160;
      const g = cvs.getContext("2d");
      const bg = g.createLinearGradient(0, 0, 0, 160);
      bg.addColorStop(0, "#1a1030");
      bg.addColorStop(1, "#0a0a18");
      g.fillStyle = bg;
      g.fillRect(0, 0, 512, 160);
      g.lineJoin = "round";
      for (let i = 0; i < 4; i++) {
        const x = dir > 0 ? 12 + i * 128 : 500 - i * 128, d = dir > 0 ? 1 : -1;
        g.beginPath();
        g.moveTo(x, 22);
        g.lineTo(x + 46 * d, 22);
        g.lineTo(x + 104 * d, 80);
        g.lineTo(x + 46 * d, 138);
        g.lineTo(x, 138);
        g.lineTo(x + 58 * d, 80);
        g.closePath();
        g.fillStyle = i % 2 ? "#ffd23d" : "#ff5fa8";
        g.fill();
      }
      g.fillStyle = "rgba(255,255,255,.9)";
      g.fillRect(0, 0, 512, 6);
      g.fillRect(0, 154, 512, 6);
      const tex = new THREE.CanvasTexture(cvs);
      tex.encoding = THREE.sRGBEncoding;
      tex.anisotropy = 4;
      tex.wrapS = THREE.RepeatWrapping;
      return tex;
    };
    const BW = 2.6, BH = 0.82, BY = 3.05;
    const edgeM = new THREE.MeshStandardMaterial({ color: 0x20242e, roughness: 0.4, metalness: 0.7 });
    const mkBoard = (dir) => {
      const tex = arrowTex(dir);
      const face = new THREE.MeshStandardMaterial({ map: tex, emissiveMap: tex, emissive: 0xffffff, emissiveIntensity: 0.85, roughness: 0.45, metalness: 0.1 });
      const m = new THREE.InstancedMesh(new THREE.BoxGeometry(BW, BH, 0.07).translate(0, BY, 0), [edgeM, edgeM, edgeM, edgeM, face, face], 24);
      (m.count = 0), (m.frustumCulled = false), m.instanceMatrix.setUsage(THREE.DynamicDrawUsage), (m.castShadow = true), root.add(m);
      return { m, face };
    };
    const boardR = mkBoard(1), boardL = mkBoard(-1);
    // 柱(2本)・足・板の上の細い灯り
    const postG = mergeG([
      new THREE.CylinderGeometry(0.045, 0.055, BY + BH / 2, 10).translate(-BW / 2 + 0.12, (BY + BH / 2) / 2, 0),
      new THREE.CylinderGeometry(0.045, 0.055, BY + BH / 2, 10).translate(BW / 2 - 0.12, (BY + BH / 2) / 2, 0),
      new THREE.CylinderGeometry(0.2, 0.26, 0.1, 12).translate(-BW / 2 + 0.12, 0.05, 0),
      new THREE.CylinderGeometry(0.2, 0.26, 0.1, 12).translate(BW / 2 - 0.12, 0.05, 0),
      new THREE.BoxGeometry(BW + 0.12, 0.06, 0.12).translate(0, BY + BH / 2 + 0.03, 0),
    ]);
    const posts = new THREE.InstancedMesh(postG, edgeM, 48);
    (posts.count = 0), (posts.frustumCulled = false), posts.instanceMatrix.setUsage(THREE.DynamicDrawUsage), (posts.castShadow = true), root.add(posts);
    // 競り合いのメーター: 押し合っている選手の頭の上に出る小さな棒(その選手のスタミナ。なくなった方が負け)。8人分を2回で描く
    const dmG = new THREE.PlaneGeometry(1, 1);
    const dmBg = new THREE.InstancedMesh(dmG, new THREE.MeshBasicMaterial({ color: 0x0a0e18, transparent: true, opacity: 0.9, depthTest: false, depthWrite: false, toneMapped: false }), 8);
    const dmFill = new THREE.InstancedMesh(dmG, new THREE.MeshBasicMaterial({ color: 0xffffff, transparent: true, depthTest: false, depthWrite: false, toneMapped: false }), 8);
    for (const m of [dmBg, dmFill]) (m.count = 0), (m.frustumCulled = false), m.instanceMatrix.setUsage(THREE.DynamicDrawUsage), root.add(m);
    (dmBg.renderOrder = 30), (dmFill.renderOrder = 31);
    const dmC = new THREE.Color(1, 1, 1);
    for (let i = 0; i < 8; i++) dmFill.setColorAt(i, dmC);
    // 紙吹雪コーン: しま模様の円すい+てっぺんの金の玉(8個まで)
    const coneG = new THREE.ConeGeometry(0.24, 0.6, 14);
    coneG.translate(0, 0.3, 0);
    const bandG = new THREE.CylinderGeometry(0.135, 0.17, 0.1, 14, 1, true);
    bandG.translate(0, 0.27, 0);
    const ballG = new THREE.SphereGeometry(0.06, 10, 8);
    ballG.translate(0, 0.62, 0);
    const coneM = new THREE.MeshStandardMaterial({ color: 0xff4f9a, roughness: 0.5, emissive: 0x401028 });
    const bandM = new THREE.MeshStandardMaterial({ color: 0xffffff, roughness: 0.5, side: THREE.DoubleSide });
    const ballM = new THREE.MeshBasicMaterial({ color: 0xffd23d });
    const conesM = [];
    for (let i = 0; i < 8; i++) {
      const g = new THREE.Group();
      g.add(new THREE.Mesh(coneG, coneM), new THREE.Mesh(bandG, bandM), new THREE.Mesh(ballG, ballM));
      g.visible = false;
      root.add(g);
      conesM.push(g);
    }
    // 投げたボトル(4本まで)
    const botG = new THREE.CylinderGeometry(0.06, 0.06, 0.24, 10);
    const botM = new THREE.MeshStandardMaterial({ color: 0x4dc3ff, emissive: 0x0a3a5a, roughness: 0.3 });
    const bots = [];
    for (let i = 0; i < 4; i++) {
      const m = new THREE.Mesh(botG, botM);
      m.visible = false;
      root.add(m);
      bots.push(m);
    }
    // ウインドベストの守り(うすい風の殻。人数分)
    const shG = new THREE.SphereGeometry(1, 20, 14), shWG = new THREE.SphereGeometry(1.01, 10, 6);
    const shM = new THREE.MeshBasicMaterial({ color: 0x7dffb0, transparent: true, opacity: 0.16, depthWrite: false, blending: THREE.AdditiveBlending });
    const shW = new THREE.MeshBasicMaterial({ color: 0x7dffb0, transparent: true, opacity: 0.09, wireframe: true, depthWrite: false, blending: THREE.AdditiveBlending });
    const shields = [];
    for (let i = 0; i < 8; i++) {
      const g = new THREE.Group();
      g.add(new THREE.Mesh(shG, shM), new THREE.Mesh(shWG, shW));
      g.scale.set(1.05, 0.95, 0.62);
      g.visible = false;
      root.add(g);
      shields.push(g);
    }
    // 水しぶき・紙吹雪の粒(使い回し)
    const NP = 240;
    const pPos = new Float32Array(NP * 3), pCol = new Float32Array(NP * 3);
    for (let i = 0; i < NP; i++) pPos[i * 3 + 1] = -1e5;
    const pGeo = new THREE.BufferGeometry();
    pGeo.setAttribute("position", new THREE.BufferAttribute(pPos, 3).setUsage(THREE.DynamicDrawUsage));
    pGeo.setAttribute("color", new THREE.BufferAttribute(pCol, 3).setUsage(THREE.DynamicDrawUsage));
    const pts = new THREE.Points(pGeo, new THREE.PointsMaterial({ size: 0.11, vertexColors: true, transparent: true, opacity: 0.95, depthWrite: false }));
    pts.frustumCulled = false;
    root.add(pts);
    C.scene.add(root);
    G = {
      root, cBody, cLid, cSeamB, cSeamL, dRoot, dLid, dGear, halo, beam, gear, ring, trM, boardR, boardL, posts, dmBg, dmFill,
      stars, NS, sPos, sCol, sv: new Float32Array(NS * 3), sl: new Float32Array(NS), sAlive: 0, sNext: 0, waves, wNext: 0, TN, th: new Float32Array(TN * 5), thN: 0, chev, strip, conesM, bots, shields, pts, NP, pPos, pCol,
      pv: new Float32Array(NP * 3), pl: new Float32Array(NP), alive: 0, pNext: 0,
      cA: new THREE.Color(0xff2d95).convertSRGBToLinear(), cB: new THREE.Color(0xffd23d).convertSRGBToLinear(),
      m4: new THREE.Matrix4(), q: new THREE.Quaternion(), qB: new THREE.Quaternion(), e: new THREE.Euler(0, 0, 0, "YXZ"), v3: new THREE.Vector3(), s3: new THREE.Vector3(1, 1, 1), col: new THREE.Color(),
      fx: null,
    };
  }

  // ---------- アイテムを決める(後ろの人ほど強いもの) ----------
  function choose(rk) {
    const q = (rk - 1) / Math.max(1, R.length - 1); // 0=1位、1=最下位
    const w = { wind: 0.8 + 4 * q, gel: 2 + q, draft: rk === 1 ? 0 : 0.3 + 4 * q, splash: rk === 1 ? 0.4 : 2 + q, cone: 3 - 2 * q, vest: 3 - 2.2 * q };
    let sum = 0;
    for (const k of KEYS) sum += w[k];
    let x = rnd() * sum;
    for (const k of KEYS) if ((x -= w[k]) <= 0) return k;
    return "wind";
  }
  function rankOf(r) {
    let n = 1;
    for (const o of R) if (o !== r && (o.done ? !r.done || o.ft < r.ft : !r.done && o.along > r.along)) n++;
    return n;
  }
  function behindOf(r, maxD) {
    let best = null, bd = maxD;
    for (const o of R) {
      if (o === r || o.done) continue;
      const d = r.along - o.along;
      if (d > 0.5 && d < bd) (bd = d), (best = o);
    }
    return best;
  }
  function aheadOf(r, maxD) {
    let best = null, bd = maxD;
    for (const o of R) {
      if (o === r || o.done) continue;
      const d = o.along - r.along;
      if (d > 0.5 && d < bd) (bd = d), (best = o);
    }
    return best;
  }

  // ---------- 速さを変える(自分は sim.v、ライバルは sim.rV、ほかは r.v) ----------
  function mulV(r, k) {
    const s = C.sim;
    if (r.kind === "me") s.v *= k;
    else r.v *= k;
  }
  function addV(r, dv, cap) {
    const s = C.sim;
    if (r.kind === "me") s.v = Math.max(s.v, Math.min(cap, s.v + dv));
    else r.v = Math.max(r.v, Math.min(cap, r.v + dv));
  }
  const near = (r) => Math.abs(r.along - C.sim.along) < 140;

  // 当たった(水しぶき・コーン・ぶつかった)。ベストがあれば1回だけ防ぐ
  function hit(r, kind, by) {
    if (r.crash || r.invT > 0) return false;
    if (r.shieldT > 0) {
      r.shieldT = 0;
      if (near(r)) burst(r, "vest");
      if (isMe(r)) pop("ベストが防いだ!", "#7dffb0"), snd("shield");
      else if (by && isMe(by)) pop(`${r.name}のベストに防がれた`, "#7dffb0"), snd("shield");
      return false;
    }
    mulV(r, 1 - (kind === "splash" ? 0.4 : kind === "cone" ? 0.32 : 0.25) * Math.min(1.25, 80 / r.bk.mass));
    r.wobT = kind === "splash" ? 1.4 : 1.0;
    r.spinT = 1; // 自転車がくるっと回る(約1秒)
    r.spinDir = rnd() < 0.5 ? -1 : 1;
    const item = ITEMS[kind === "splash" ? "splash" : "cone"], sn = (x) => (x.kind === "rival" ? short(x.name) : x.name);
    if (near(r)) burst(r, kind), burst(r, "spark"), burst(r, "dust"), burst(r, "star"), wave(r, kind === "splash" ? 0x6fd0ff : 0xff7ac0);
    // 順位表: 当たった選手の行が光る。下に「だれ → だれ に 何が命中」
    rowFx(r, kind === "splash" ? "💧" : "✸");
    feed(by && by !== r ? `${sn(by)} → ${sn(r)} に ${item.name}命中!` : `${sn(r)} が ${item.name}に当たった`, item.col);
    if (isMe(r)) {
      shakeT = 0.6;
      hitFlash = kind === "splash" ? 1 : 0.4;
      snd(kind === "splash" ? "splash" : "pop");
      shout("やられた!", by && by !== r ? `${sn(by)}の${item.name}` : item.name, "#ff7ab0");
      swing("me", r);
    } else if (by && isMe(by)) {
      snd(kind === "splash" ? "splash" : "pop");
      snd("rank");
      shout("HIT!", `${sn(r)}に命中`, "#7fe0ff");
      swing("hit", r);
    } else if (near(r)) snd(kind === "splash" ? "splash" : "pop", 0.5);
    return true;
  }

  // ---------- アイテムを使う ----------
  function use(r) {
    const k = r.item;
    if (!k) return false;
    r.item = null;
    const s = C.sim;
    if (k === "wind") {
      r.boostT = Math.max(r.boostT, 3);
      if (isMe(r)) snd("boost"), pop("追い風!", "#7fe0ff");
    } else if (k === "gel") {
      r.boostT = Math.max(r.boostT, 1.2);
      r.st = 1;
      if (isMe(r)) (s.stamina = 1), snd("gel"), pop("エナジージェル! スタミナ満タン", "#ffb84d");
    } else if (k === "draft") {
      const t = aheadOf(r, 140);
      r.magT = 2.6;
      r.mag = t;
      if (isMe(r)) snd("sling"), pop(t ? `スリップストリーム → ${t.name}` : "スリップストリーム", "#c58bff");
      if (!t) (r.magT = 0), (r.boostT = Math.max(r.boostT, 1.5));
    } else if (k === "splash") {
      const t = aheadOf(r, 100);
      throwAt(r, t);
      if (isMe(r)) snd("throw");
    } else if (k === "cone") {
      dropCone(r);
      if (isMe(r)) snd("drop"), pop("紙吹雪コーンを置いた", "#ff5fa8");
    } else if (k === "vest") {
      r.shieldT = 14;
      if (isMe(r)) snd("shield"), pop("ウインドベスト!", "#7dffb0");
    }
    if (!isMe(r) && near(r) && C.ticker && (k === "splash" || k === "cone" || k === "draft")) C.ticker(`${r.name}: ${ITEMS[k].name}`, "opp");
    return true;
  }
  function throwAt(r, t) {
    const sh = shots.find((x) => !x.on) || (shots.length < 6 ? (shots[shots.length] = { on: false }) : null);
    if (!sh) return;
    const d = t ? t.along - r.along : 40;
    Object.assign(sh, { on: true, from: r, to: t, t: 0, T: 0.35 + d / 95, sx: null, along: r.along, side: r.side, bot: -1 });
  }
  function dropCone(r) {
    let c = cones.find((x) => !x.on);
    if (!c) {
      if (cones.length < 8) (c = { on: false }), cones.push(c);
      else c = cones.reduce((a, b) => (a.until < b.until ? a : b));
    }
    Object.assign(c, { on: true, along: Math.max(0, r.along - 2.6), side: r.side, until: C.sim.t + 30, owner: r, safe: C.sim.t + 1.2, x: null });
  }

  // ---------- 走りの計算(sim の1回ごと) ----------
  function step(dt) {
    if (!on || !C) return;
    const s = C.sim;
    if (!s || s.paused || s.done || !R.length) return;
    const L = C.routeLen();
    const M = R[0], RV = R[1];
    if (!started) (started = true), (cdT = 4), (grid = [s.along, s.rAlong]), (pedPrev = !!s.pedal), (pedAt = null);
    // カウントダウン中は、全員スタートの列で止まって待つ(早くこいでも進まない)
    if (cdT > 0) {
      M.along = s.along = grid[0];
      RV.along = s.rAlong = grid[1];
      RV.v = 0;
      raceT = 0;
      rank = rankOf(M);
      const prev = cdT;
      cdT -= dt;
      for (const k of [3, 2, 1]) if (prev > k && cdT <= k) snd("beep");
      s.v = 0;
      s.along = grid[0];
      s.rV = 0;
      s.rAlong = grid[1];
      for (let i = 2; i < R.length; i++) R[i].v = 0;
      if (s.pedal && !pedPrev) pedAt = cdT; // 押し始めた時(GO までの秒)
      pedPrev = !!s.pedal;
      if (cdT <= 0) {
        goAt = s.t;
        snd("go");
        if (pedAt != null && pedAt <= 0.3) startDash(M);
      }
      return;
    }
    if (goAt != null && s.t - goAt < 0.3 && s.pedal && !pedPrev && !M.sd) startDash(M);
    if (goAt == null) goAt = s.t;
    pedPrev = !!s.pedal;
    if (cdT > -1) cdT -= dt;
    raceT = goAt == null ? 0 : s.t - goAt;
    M.along = s.along;
    M.v = s.v;
    // 自分の最近の速さ(ほかの選手のペース合わせに使う)。スタートから12秒と、転んでいる間は数えない
    if (raceT > 12 && !M.crash) vRef += (Math.max(4, Math.min(16, s.v)) - vRef) * Math.min(1, dt / 8);
    for (const r of R) lims(r, dt);
    // 自分の横の動き: 入力があれば入力、なければ(自動でこぐとき)ほかの選手と同じように自分で走る線を選ぶ
    const u = Math.max(-1, Math.min(1, input.r + input.tr - input.l - input.tl + input.gx));
    if (u !== 0) input.lastT = s.t;
    curU = u;
    const manual = s.t - input.lastT < 4;
    autoMe = !!s.auto && !manual;
    M.drift = !!(input.d || input.gd) && !assist && !autoMe && !M.crash && s.v > 4;
    // ハンドル補助なし: 道の線にしばられず、自由に走る(場所と向き)。補助あり・自動: 道の線に沿って、横の位置だけ動かす
    if (!assist && !autoMe) freeStep(M, dt, u, s);
    else {
      M.free = false;
      if (M.crash) slide(M, dt);
      else if (M.magT > 0 && M.mag && u === 0) (M.tSide = sideOf(M.mag)), steer(M, dt, null, false);
      else if (autoMe) plan(M, dt), steer(M, dt, null, false);
      else steer(M, dt, u, false);
    }
    driftStep(M, dt);
    // ほかの選手とライバル(ライバルの位置と速さは、city.js の計算ではなく、ここで決めたものを使う)
    for (let i = 1; i < R.length; i++) {
      const r = R[i];
      move(r, dt, s, L);
      if (r.crash) slide(r, dt);
      else plan(r, dt), steer(r, dt, null, true);
    }
    s.rAlong = RV.along;
    s.rV = RV.v;
    const side0 = M.side;
    contacts(dt);
    // 自由に走っているときは、肩で押された分を、そのまま場所にうつす
    if (M.free && M.side !== side0) (M.fx -= M.rtz * (M.side - side0)), (M.fz += M.rtx * (M.side - side0)), (M.sideV = 0);
    for (const r of R) bumpTraffic(r, dt, s);
    pickups(s);
    // 投げたボトル
    for (const sh of shots) {
      if (!sh.on) continue;
      sh.t += dt;
      if (sh.t >= sh.T) {
        sh.on = false;
        if (sh.to && !sh.to.done) hit(sh.to, "splash", sh.from);
      }
    }
    // コーン
    for (const c of cones) {
      if (!c.on) continue;
      if (s.t > c.until) {
        c.on = false;
        continue;
      }
      for (const r of R) {
        if (r.done || (r === c.owner && s.t < c.safe)) continue;
        if (Math.abs(r.along - c.along) < 0.9 && Math.abs(r.side - c.side) < 0.62) {
          c.on = false;
          hit(r, "cone", c.owner);
          break;
        }
      }
    }
    // 時間で減るもの
    for (const r of R) {
      if (r.invT > 0) r.invT -= dt;
      if (r.dropT > 0) r.dropT -= dt;
      if (r.shoveT > 0) r.shoveT -= dt;
      if (r.stumT > 0) r.stumT -= dt;
      if (r.curbT > 0) r.curbT -= dt;
      if (r.hopT > 0) r.hopT -= dt;
      if (r.crash && (r.crash.t += dt) >= r.crash.T) crashEnd(r);
      if (r.shieldT > 0) r.shieldT -= dt;
      if (r.wobT > 0) r.wobT -= dt;
      if (r.boostT > 0) r.boostT -= dt;
      if (r.magT > 0) {
        r.magT -= dt;
        // 吸い寄せ: 相手のすぐ後ろ(4m)に来たら、飛び出す
        const t = r.mag;
        if (!t || t.done || t.along - r.along < 4 || r.magT <= 0) {
          r.magT = 0;
          r.mag = null;
          r.boostT = Math.max(r.boostT, 1.6);
          if (isMe(r)) snd("sling"), pop("スリングショット!", "#c58bff");
        }
      }
    }
    // スリップストリーム(すぐ後ろについて1.5秒で、飛び出しのダッシュ)。ほかの選手も同じ決まりで使う(少し弱く、間も長い)
    for (const r of R) {
      r.drafting = false;
      if (r.done) continue;
      if (r.draftCD > 0) {
        r.draftCD -= dt;
        r.draftT = 0;
        continue;
      }
      if (r.v > 4)
        for (const o of R) {
          if (o === r || o.done) continue;
          const d = o.along - r.along;
          if (d > 0.8 && d < 7 && Math.abs(o.side - r.side) < 0.7) {
            r.drafting = true;
            break;
          }
        }
      r.draftT = r.drafting ? r.draftT + dt : Math.max(0, r.draftT - dt * 0.8);
      if (r.draftT >= 1.5) {
        r.draftT = 0;
        r.draftCD = 3;
        r.boostT = Math.max(r.boostT, 1.5);
        if (isMe(r)) snd("sling"), pop("スリップストリーム → スリングショット!", "#c58bff");
      }
    }
    draftOn = M.drafting;
    draftT = M.draftT;
    // 自分のアイテムのルーレット
    if (rollT > 0) {
      rollT -= dt;
      if (rollT <= 0) (M.item = rollPick), (rollPick = null), snd("got");
    }
    // ほかの選手のアイテム
    for (let i = 1; i < R.length; i++) aiItem(R[i], s, dt);
    if (s.auto && !manual && M.item && (M.useT -= dt) <= 0) aiItem(M, s, dt, true);
    // 抜いた・抜かれた
    if (passCD > 0) passCD -= dt;
    for (let i = 2; i < R.length; i++) {
      const r = R[i], rel = M.along - r.along;
      if (r.prevRel != null && Math.abs(rel - r.prevRel) < 40 && s.t > 2) {
        if (rel <= -3) r.armA = true;
        if (rel >= 3) r.armB = true;
        if (r.armA && rel > 0.3 && r.prevRel <= 0.3) (r.armA = false), passed(r, s);
        else if (r.armB && rel < -0.3 && r.prevRel >= -0.3) (r.armB = false), C.ticker && C.ticker(`${r.name}に抜かれた`, "opp");
      }
      r.prevRel = rel;
    }
    rank = rankOf(M);
    if (rank !== lastRank) {
      // 順位が変わった: 上がったら明るい音と「▲」、下がったら低い音と「▼」
      if (raceT > 3 && !M.done) {
        if (rank === 1) shout("トップ!", "1位に立った", "#ffd23d"), swing("first", M);
        snd(rank < lastRank ? "rank" : "down");
        pop(rank < lastRank ? `▲ ${rank}位` : `▼ ${rank}位`, rank < lastRank ? "#ffd23d" : "#ff9a8a");
      }
      lastRank = rank;
    }
    // ゴールまで1km: 知らせて、音楽を速くする
    if (!lastKm && L > 1600 && L - s.along < 1000) {
      lastKm = true;
      shout("ラスト1km!", `いま ${rank}位`, "#ffd23d");
      snd("last");
      if (C.heat) C.heat(true);
    }
  }
  function startDash(r) {
    r.sd = true;
    // 1列ぶん前へ出るくらい(全員を一気に抜くほどではない)
    r.boostT = Math.max(r.boostT, 0.8);
    addV(r, 2, 8);
    if (isMe(r)) snd("sling"), pop("スタートダッシュ!", "#ffd23d");
  }
  // 自分の走り(city.js の physics から。sim の1回ごと)。ほかの選手と同じ式(ride)で進む
  function drive(s, dt) {
    const M = R[0];
    s.grade = C.Terrain.grade(s.along);
    s.waiting = false;
    if (!M || !started || cdT > 0) return void ((s.v = 0), (s.power = 0));
    if (M.free && Math.abs(s.along - M.along) > 30) M.free = false; // 外から場所を移された(試験など): その場所の道の線から走り直す
    (M.v = s.v), (M.along = s.along), (M.st = s.stamina);
    CTL.ped = s.auto || s.pedal ? 1 : 0;
    CTL.brake = !!s.brake;
    CTL.sprint = !!s.sprint && !autoMe;
    CTL.auto = assist || autoMe;
    CTL.free = !CTL.auto; // 自由に走るときは、ここでは速さだけ決める(場所は freeStep が進める)
    CTL.vmax = 99;
    M.pwK = 1;
    ride(M, dt, CTL, s);
    (s.v = M.v), (s.along = M.along), (s.stamina = M.st), (s.power = M.P);
  }
  // 全員同じ走りの式: こぐ力 ÷ 速さ(ふみ出しはバイクの「加速」で強く) − 空気の抵抗(「最高速」) − 転がり − 坂。
  // スプリントはスタミナがある間だけ。c.auto(ハンドル補助あり・ほかの選手)は、曲がれる速さまで自動でブレーキ
  function ride(r, dt, c, s) {
    const B = r.bk, L = C.routeLen();
    if (r.crash) {
      // 転んでいる間: すべって止まる(車に当たったときは、少しはね返る)
      const cr = r.crash;
      r.v = Math.max(0, r.v - 9 * dt);
      cr.bv *= Math.max(0, 1 - dt * 4);
      if (!(c.free && isMe(r))) r.along = Math.max(0, Math.min(L - 1, r.along + (r.v + cr.bv) * dt));
      r.P = 0;
      r.sprNow = false;
      return;
    }
    const g = isMe(r) ? s.grade : C.Terrain.grade(r.along);
    const spr = c.sprint && c.ped && !c.brake && r.st > 0.02;
    const ps = POS[r.pos ? 1 : 0], rec = ps.rec / B.recT;
    r.stRate = spr ? -1 / B.drainT : r.st < 1 ? rec : 0; // スタミナの増え方(1秒あたり。計器に出す)
    r.st = spr ? Math.max(0, r.st - dt / B.drainT) : Math.min(1, r.st + dt * rec);
    r.sprNow = spr;
    let P = c.brake || !c.ped ? 0 : (spr ? B.sprP : 270) * r.pwK;
    if (isMe(r)) {
      gearStep(r.v, dt, spr, P > 0);
      if (GEAR.shT > 0) P *= 0.75;
    }
    r.P = P;
    const slip = r.drafting && r.draftCD <= 0;
    let a = (P * (1 + B.low * Math.max(0, 1 - r.v / 11))) / Math.max(r.v, 1.2) / B.mass - (0.6 * B.cda * ps.cda * (slip ? 0.8 : 1) * r.v * r.v) / B.mass - (r.v > 0.05 ? 0.049 : 0) - 9.81 * (g / 100);
    if (c.brake) a -= 4.5;
    if ((r.cvT -= dt) <= 0) (r.cvT = 0.1), (r.cv = C.cornerV(r.along, r.side) * B.gripV);
    // 自動でブレーキをかける人(ハンドル補助あり・ほかの選手)は、曲がれる速さをこえてまでダッシュしない
    let vmax = c.vmax;
    if (c.auto) vmax = Math.min(vmax, r.cv * RAIL * 0.94 * r.mist);
    const room = r.v < vmax - 0.3;
    if (r.boostT > 0 && r.v < B.boostV && room) a += 6;
    if (r.magT > 0 && r.mag && r.v < B.boostV - 1 && room) a += 3;
    if (slip) a += 0.3;
    if (r.wobT > 0) a -= 1.2;
    if (r.drift) a -= 0.7;
    if (r.under > 0) a -= Math.min(2.5, r.under * 0.2); // タイヤがすべる分、速さが落ちる
    // 車道の外(歩道・敷地・広場): 路面が悪いので少し遅い。ダッシュ中は、ほとんど落ちない(ダッシュで近道を切る)
    if (r.free && r.onRoad === false) a -= r.boostT > 0 ? 0.1 : 0.25 + 0.006 * r.v * r.v;
    r.v = Math.max(0, r.v + a * dt);
    if (r.v > vmax) r.v = Math.max(vmax, r.v - 4.5 * dt);
    if (!(c.free && isMe(r))) r.along = Math.min(L, r.along + r.v * dt);
  }
  // ---------- 自由に走る(ハンドル補助なしの自分) ----------
  // 場所(fx,fz)と向き(fyaw)を持ち、←→ で向きを変える。速いほど小さくは曲がれない(横のグリップまで。ドリフトで少し小さく曲がれる)。
  // 道の線は目安で、歩道・駐車場・広場など、建物や塀のない所はどこでも走れる(角を内側へ切る近道もできる)。
  // 順位と進んだ距離は、道の線の上のいちばん近い点(along)。side は、道の線から右へ何m(ほかの選手・カプセル・車との当たりに使う)
  function freeStep(M, dt, u, s) {
    const B = M.bk, L = C.routeLen();
    if (!M.free) {
      const q = C.riderPos(M.along, M.side);
      Object.assign(M, { fx: q.x, fz: q.z, fyaw: Math.atan2(q.tz, q.tx), fom: 0, uS: 0, free: true, wrongT: 0, wrongA: 0, wrongSaid: false, stuckT: 0, farT: 0, rescCD: 0, offD2: 0, outBy: 0, rtx: q.tx, rtz: q.tz, scrT: 0 });
    }
    const cy = Math.cos(M.fyaw), sy = Math.sin(M.fyaw), px0 = M.fx, pz0 = M.fz;
    if (M.crash) {
      // 転んでいる間: 向いている方へすべって止まる(壁・車に当たったときは、はね返る)
      const d = (M.v + M.crash.bv) * dt;
      if (d < 0 || !C.wall || C.wall(M.fx, M.fz, M.fx + cy * (d + 0.5), M.fz + sy * (d + 0.5), -sy, cy) >= 1) (M.fx += cy * d), (M.fz += sy * d);
      M.fom = 0;
    } else {
      M.uS += (u - M.uS) * Math.min(1, dt * 9);
      const wmax = Math.min(2.3 * B.steer * POS[M.pos ? 1 : 0].steer, (GRIP * 0.75 * B.grip * (M.drift ? 1.35 : 1) * (M.wobT > 0 ? 0.8 : 1)) / Math.max(M.v, 0.5));
      M.fom = M.uS * wmax;
      M.fyaw += M.fom * dt;
      // グリップいっぱいで曲がっている間は、タイヤが鳴って、砂ぼこりが出る
      M.under = Math.abs(M.uS) > 0.9 && wmax < 2.2 * B.steer && M.v > 8 ? 1.5 + (M.v - 8) * 0.5 : 0;
      let step = M.v * dt, hit = false;
      if (M.v > 0.3 && C.wall) {
        const c2 = Math.cos(M.fyaw), s2 = Math.sin(M.fyaw);
        // 車道の中は、いつでも通れる(高架・歩道橋・道にかぶった建物の箱で、道そのものがふさがって動けなくならないように)。
        // 壁に当たるのは、車道の外(歩道・敷地)にいるか、これから出るときだけ
        const sdEnd = M.side + (step + 0.7) * (c2 * -M.rtz + s2 * M.rtx), rdR = (M.W || 4) - 0.6;
        const inRoad = M.side > -1.2 && M.side < rdR && sdEnd > -1.2 && sdEnd < rdR;
        if (!inRoad && C.wall(M.fx, M.fz, M.fx + c2 * (step + 0.7), M.fz + s2 * (step + 0.7), -s2, c2) < 1) {
          // 建物・塀: 左右35度の先が空いていれば、こすりながらそちらへそれる。どちらもふさがっていて速ければ、落車
          hit = true;
          const Lr = step + 1.8;
          const fl = C.wall(M.fx, M.fz, M.fx + Math.cos(M.fyaw - 0.6) * Lr, M.fz + Math.sin(M.fyaw - 0.6) * Lr, 0, 0);
          const fr = C.wall(M.fx, M.fz, M.fx + Math.cos(M.fyaw + 0.6) * Lr, M.fz + Math.sin(M.fyaw + 0.6) * Lr, 0, 0);
          if (fl < 1 && fr < 1 && M.v > 7.5) {
            crashStart(M, "wall", fr >= fl ? 1 : -1);
          } else {
            // それる向き: 空いている側。どちらも同じなら、コースの道がある側(左の外にいるなら右へ)。こすっている間は、向きを変えない(左右にふれて動けなくならない)
            let sd = fr >= 1 && fl < 1 ? 1 : fl >= 1 && fr < 1 ? -1 : M.scrT > 0 && M.scrDir ? M.scrDir : M.side < 0 ? 1 : M.side > rdR ? -1 : fr >= fl ? 1 : -1;
            // 道の向きから大きくそれていて(80度以上)、それる先もふさがっているときは、道の向きへ戻す(壁に後ろ向きにされない)
            if (c2 * M.rtx + s2 * M.rtz < 0.2 && (sd > 0 ? fr : fl) < 1) sd = c2 * M.rtz - s2 * M.rtx >= 0 ? 1 : -1;
            M.scrDir = sd;
            if (M.fom * sd < 0) M.fyaw -= M.fom * dt; // 壁の方へ切っていても、壁に押されて向きが変わる(押し付けたまま動けなくならない)
            // こすりながら、空いている側へすべって進む(その場で止まったままにならない)
            if ((sd > 0 ? fr : fl) >= 1) (M.fx += Math.cos(M.fyaw + sd * 0.6) * step * 0.7), (M.fz += Math.sin(M.fyaw + sd * 0.6) * step * 0.7);
            M.fyaw += sd * 2.6 * dt;
            if (M.scrT <= 0) {
              setV(M, M.v * 0.82);
              shakeT = Math.max(shakeT, 0.25);
              snd("bonk", 0.6);
              if (G) burst(M, "spark");
            } else setV(M, Math.max(1.2, M.v - 5 * dt));
            M.scrT = 0.3;
            step = 0;
          }
        }
      }
      if (M.scrT > 0 && !hit) M.scrT -= dt;
      if (!M.crash) (M.fx += Math.cos(M.fyaw) * step), (M.fz += Math.sin(M.fyaw) * step);
    }
    // 道の線の上の、いまいる所(project: 近くの点を全部くらべて決める)
    const q = project(M, L), a = q.a;
    M.along = s.along = a;
    M.side = (M.fx - q.x) * -q.tz + (M.fz - q.z) * q.tx;
    M.offD2 = Math.hypot(M.fx - q.x, M.fz - q.z);
    (M.rtx = q.tx), (M.rtz = q.tz);
    M.sideV = 0;
    M.kr = M.fom / Math.max(M.v, 2);
    M.warn = 0;
    const onRoad = M.side > -0.9 && M.side < M.eR;
    if (onRoad !== M.onRoad && M.onRoad != null && M.v > 2) M.hopT = 0.25; // 縁石をこえる: 小さくはねる
    M.onRoad = onRoad;
    if (M.crash) return void (M.offT = 0);
    // 近道: 車道の外を通って、道なりより短く進めたら知らせる(道の線の上で進んだ距離 − 実際に走った距離)
    if (!onRoad) {
      if (!M.offT) (M.offT = 0), (M.offA = a), (M.offD = 0);
      M.offT += dt;
      M.offD += M.v * dt;
    } else if (M.offT) {
      const gain = a - M.offA - M.offD;
      if (M.offT > 0.8 && gain > 2.5 && M.v > 3) pop(`ショートカット! −${(gain / Math.max(5, M.v)).toFixed(1)}秒`, "#7dffb0"), snd("rank");
      M.offT = 0;
    }
    // 助け舟(道のまん中へ戻す。約2秒の損): 次のどれかのときだけ。1回戻したら、8秒は戻さない(続けて何度も戻さない)
    //   逆走: 道の向きと反対を向いて走り、道の上の位置も実際に 4m 以上戻った(向きだけでは数えない。3秒)
    //   道から 40m 以上はなれたまま 1.5秒 / こいでいるのに動けないまま 3秒
    const head = Math.cos(M.fyaw) * q.tx + Math.sin(M.fyaw) * q.tz;
    if (head < -0.25 && M.v > 1.5) {
      if (!(M.wrongT > 0)) M.wrongA = a;
      M.wrongT += dt;
      if (a > M.wrongA + 1) (M.wrongT = 0), (M.wrongSaid = false); // 進んでいる: 逆走ではない
    } else (M.wrongT = 0), (M.wrongSaid = false);
    const back = M.wrongT > 0 ? M.wrongA - a : 0;
    // コースの道(車道の幅)から、外へ何m出ているか。広い道の反対側を走っているだけなら 0
    M.outBy = Math.max(0, -1.2 - M.side, M.side - ((M.W || 4) - 0.6));
    M.farT = M.outBy > 40 ? (M.farT || 0) + dt : 0;
    // 動けない: こいでいるのに、実際の場所がほとんど動いていない(壁をこすり続けている間は、速さの数字は0にならないので、場所で見る)
    M.stuckT = Math.hypot(M.fx - px0, M.fz - pz0) < 0.7 * dt && (s.pedal || s.auto) && !s.brake && raceT > 3 ? M.stuckT + dt : 0;
    if (M.rescCD > 0) return void (M.rescCD -= dt);
    if (M.wrongT > 1 && back > 2 && !M.wrongSaid) (M.wrongSaid = true), shout("逆走!", "道の向きへ戻ろう", "#ff6a5a");
    const why = M.farT > 1.5 ? "far" : M.wrongT > 3 && back > 4 ? "wrong" : M.stuckT > 3 ? "stuck" : null;
    if (why) {
      dbg.push({ t: +raceT.toFixed(1), a: Math.round(a), why, side: +M.side.toFixed(1), head: +head.toFixed(2), v: +M.v.toFixed(1), back: +back.toFixed(1) });
      M.rescWhy = why;
      crashStart(M, "lift", 0);
    }
  }
  // ---------- 道の線の上の、いまいる所(自由に走る自分) ----------
  // 道の線の点を 2m ごとに覚えておき(道の形はあとから届くので、3秒ごとに取り直す)、いまの along の手前14m〜先34m(+速さ)の点を全部くらべる。
  // 前は「いまの点から、道の向きに沿って少しずつ寄せる」だけだったので、角の内側を回ると(線の曲がりの中心より内側)、
  // 角の手前の直線に引っかかったままになり、正しく進んでいても「道から離れた」「逆走」になっていた。
  // 選び方: 近さ + 向きの合い方(進んでいる向きと、線の向きが合う点をえらぶ。折り返しの道で、反対向きの線へ飛ばない) + いまの所からの遠さ(少し)。
  // 6m以上はなれた点へ移るのは、1m以上はっきり近いときだけ(道が近くを2回通っても、行ったり来たりしない)
  const LSTEP = 2, PJ = { a: 0, x: 0, z: 0, tx: 1, tz: 0 };
  let lineC = null;
  function project(M, L) {
    if (!lineC || lineC.L !== L) {
      const n = Math.ceil(L / LSTEP) + 2;
      lineC = { L, n, x: new Float32Array(n), z: new Float32Array(n), tx: new Float32Array(n), tz: new Float32Array(n), at: new Float64Array(n).fill(-1e9) };
    }
    const c = lineC, now = C.sim.t, mov = M.v > 1.5 && !M.crash;
    const hx = Math.cos(M.fyaw), hz = Math.sin(M.fyaw);
    const g0 = Math.max(0, Math.floor((M.along - 14) / LSTEP)), g1 = Math.min(c.n - 1, Math.ceil(Math.min(L, M.along + 34 + M.v * 0.6) / LSTEP));
    let best = g0, bc = 1e9, bd = 0, nearG = -1, nc = 1e9, nd = 0;
    for (let g = g0; g <= g1; g++) {
      if (!(now - c.at[g] < 3)) {
        const p = C.riderPos(Math.min(L, g * LSTEP), 0);
        (c.x[g] = p.x), (c.z[g] = p.z), (c.tx[g] = p.tx), (c.tz[g] = p.tz), (c.at[g] = now + (g % 8) * 0.1);
      }
      const d = Math.hypot(M.fx - c.x[g], M.fz - c.z[g]), da = Math.abs(g * LSTEP - M.along);
      const cost = d + (mov ? 2.5 * (1 - (hx * c.tx[g] + hz * c.tz[g])) : 0) + da * 0.02;
      if (cost < bc) (bc = cost), (best = g), (bd = d);
      if (da <= 5 && cost < nc) (nc = cost), (nearG = g), (nd = d);
    }
    if (nearG >= 0 && Math.abs(best * LSTEP - M.along) > 6 && bc + 1 > nc) (best = nearG), (bd = nd);
    // 点と点の間は、線の向きに沿って寄せる(±1.5m まで)。寄せて遠くなるとき(角の内側の奥)は、点のまま
    const t = (M.fx - c.x[best]) * c.tx[best] + (M.fz - c.z[best]) * c.tz[best];
    const a = Math.max(0, Math.min(L, best * LSTEP + Math.max(-1.5, Math.min(1.5, t))));
    const p = C.riderPos(a, 0);
    if (Math.hypot(M.fx - p.x, M.fz - p.z) <= bd + 0.05) return (PJ.a = a), (PJ.x = p.x), (PJ.z = p.z), (PJ.tx = p.tx), (PJ.tz = p.tz), PJ;
    return (PJ.a = Math.min(L, best * LSTEP)), (PJ.x = c.x[best]), (PJ.z = c.z[best]), (PJ.tx = c.tx[best]), (PJ.tz = c.tz[best]), PJ;
  }
  // 戻す場所: 道の上で、車・人・自転車がいない所(横の位置を変えて探し、なければ少し先・手前)。向きは、いつも道の進む向き
  function safeSpot(r, shift) {
    const L = C.routeLen(), list = C.Traffic.list();
    let fb = null;
    for (const da of shift ? [0, 7, -7, 14, 21] : [0]) {
      const a = Math.max(2, Math.min(L - 2, r.along + da));
      const q = C.Roads.ride(a), W = q ? q.W : 4, hi = Math.max(0.5, Math.min(W - 1.5, 7.5));
      for (const sd0 of [0.9, 0.3, 1.7, 2.6, -0.2]) {
        const sd = Math.max(-0.25, Math.min(hi - 0.3, sd0));
        let ok = true;
        for (const e of list) {
          const fw = e.along - a;
          if (fw < -7 || fw > 10) continue;
          if (Math.abs(C.Traffic.side(e) - sd) < (e.kind === "car" ? carHalf(e) + 1.0 : 1.0)) {
            ok = false;
            break;
          }
        }
        for (const o of R) if (o !== r && !o.done && Math.abs(o.along - a) < 2.5 && Math.abs(o.side - sd) < 0.8) ok = false;
        if (!fb) fb = { a, sd };
        if (ok) return { a, sd };
      }
    }
    return fb;
  }
  // 自分で「コースへ戻る」(R を短く押す): 迷ったとき・はさまったとき。補助なしで走っている間だけ(約2秒の損)
  function rescueMe() {
    const M = R[0], s = C && C.sim;
    if (!on || !M || !s || s.paused || s.done || !M.free || M.crash || cdT > 0) return;
    dbg.push({ t: +raceT.toFixed(1), a: Math.round(M.along), why: "manual", side: +M.side.toFixed(1) });
    M.rescWhy = "manual";
    M.invT = 0;
    crashStart(M, "lift", 0);
  }
  // 自分の場所と向き(city.js が、自転車とカメラを置くのに使う)。道の線に沿って走っているときは null
  const POSE = { x: 0, z: 0, tx: 1, tz: 0, kr: 0, road: true };
  function pose() {
    const M = R[0];
    if (!on || !M || !M.free) return null;
    (POSE.x = M.fx), (POSE.z = M.fz), (POSE.tx = Math.cos(M.fyaw)), (POSE.tz = Math.sin(M.fyaw)), (POSE.kr = M.kr), (POSE.road = M.onRoad !== false);
    return POSE;
  }
  // 転んでいる間の横の動き(すべって止まる)
  function slide(r, dt) {
    r.sideV *= Math.max(0, 1 - dt * 3);
    r.side += r.sideV * dt;
    r.under = 0;
    r.warn = 0;
  }
  const setV = (r, v) => ((r.v = v), isMe(r) && (C.sim.v = v));
  // 落車・コースアウト。kind: "out"(道の外へ出た)/"car"(車にぶつかった)。dir: はじかれる向き(+1 = 右)。
  // 2〜3秒は動けない。そのあと、道の中へ戻って(コースアウト)・その場で乗り直して(落車)、少しの間は点滅して当たらない
  function crashStart(r, kind, dir) {
    if (r.crash || r.invT > 0 || r.done) return false;
    if (kind === "car" && r.shieldT > 0) {
      r.shieldT = 0;
      r.invT = 0.8;
      if (near(r)) burst(r, "vest");
      if (isMe(r)) snd("shield"), pop("ベストが防いだ!", "#7dffb0");
      return false;
    }
    const back = kind === "car" || kind === "wall";
    if (kind === "car") r.nCar++;
    else if (kind === "out") r.nOut++;
    r.crash = { kind, t: 0, T: kind === "out" ? 2.3 : kind === "lift" ? 2.0 : 2.8, dir, spin: rnd() < 0.5 ? -1 : 1, bv: back ? -Math.min(5, 2 + r.v * 0.35) : 0 };
    setV(r, back || kind === "lift" ? 0 : r.v * 0.6);
    r.sideV = dir * (kind === "out" ? 1.6 : 2.4);
    if (kind === "lift") {
      // 助け舟(転ばない): 持ち上げて、道のまん中へ運ぶ
      Object.assign(r, { boostT: 0, magT: 0, mag: null, drift: false, driftT: 0, under: 0, wrongT: 0, stuckT: 0, farT: 0 });
      if (isMe(r)) shout("コース復帰", r.rescWhy === "wrong" ? "逆走していたので、コースへ戻します" : r.rescWhy === "far" ? "コースの道から40m以上はなれたので、戻します" : r.rescWhy === "stuck" ? "動けないので、コースへ戻します" : "コースのまん中へ戻ります", "#7fe0ff"), snd("rescue");
      r.rescWhy = null;
      return true;
    }
    Object.assign(r, { boostT: 0, magT: 0, mag: null, wobT: 0, sprOn: false, draftT: 0, drift: false, driftT: 0, under: 0 });
    if (near(r)) burst(r, "dust"), burst(r, "spark"), burst(r, "star");
    if (isMe(r)) {
      shakeT = 0.8;
      shout(kind === "out" ? "コースアウト!" : "CRASH!", kind === "out" ? "道の外へ出た" : kind === "wall" ? "壁にぶつかった…" : "落車…", kind === "out" ? "#ffb36b" : "#ff6a6a");
      snd("crash");
    } else if (near(r)) {
      snd("crash", 0.45);
      const nm = r.kind === "rival" ? short(r.name) : r.name;
      feed(kind === "car" ? `${nm}が車に接触! 落車` : `${nm} ${kind === "out" ? "コースアウト" : "落車"}`, r.css);
      if (kind === "car" && Math.abs(r.along - C.sim.along) < 45) pop(`${nm}が車に接触!`, r.css);
      rowFx(r, kind === "out" ? "↷" : "✕");
    }
    return true;
  }
  function crashEnd(r) {
    const cr = r.crash;
    r.crash = null;
    r.invT = 2.4;
    r.sideV = 0;
    r.kr = 0;
    if (cr.kind === "out" || cr.kind === "lift") {
      // 道のまん中あたりの、車・人・ほかの選手がいない所へ降ろす。向きは、いつも道の進む向き
      const sp = safeSpot(r, !!r.free);
      r.side = sp ? sp.sd : Math.max(r.lo + 0.3, Math.min(r.hi - 0.3, 0.9));
      if (sp && r.free) (r.along = sp.a), isMe(r) && (C.sim.along = sp.a);
      r.dropT = 0.7;
      setV(r, 3);
      r.rescCD = 8;
      if (r.free) {
        const q = C.riderPos(r.along, r.side);
        (r.fx = q.x), (r.fz = q.z), (r.fyaw = Math.atan2(q.tz, q.tx)), (r.wrongT = r.stuckT = r.farT = 0), (r.wrongSaid = false);
        (r.rtx = q.tx), (r.rtz = q.tz), (r.onRoad = true), (r.offT = 0);
      }
      if (isMe(r) && cr.kind === "out") pop("コース復帰", "#7fe0ff"), snd("rescue");
    } else {
      if (!r.free) r.side = Math.max(r.lo, Math.min(r.hi, r.side));
      else if (cr.kind === "wall") r.fyaw = Math.atan2(r.rtz, r.rtx); // 壁のあとは、道の向きへ向き直る
      setV(r, 0);
      if (isMe(r)) pop("乗り直して再スタート", "#7fe0ff"), snd("rescue");
    }
  }
  // ドリフト(深く倒す): 角で押している間、グリップが増えて小さく曲がれる(速さは少し落ちる)。0.7秒以上つづけて角を出ると、小さなダッシュ
  function driftStep(M, dt) {
    const inC = Math.abs(M.kr) > 1 / 70;
    if (M.drift && inC) M.driftT += dt;
    else {
      if (M.driftT >= 0.7 && !M.crash) {
        const k = Math.min(1, (M.driftT - 0.5) / 1.5);
        M.boostT = Math.max(M.boostT, 0.6 + 0.9 * k);
        driftFx = 1.6;
        snd("sling");
        pop(k > 0.55 ? "ロングドリフト! ダッシュ" : "ドリフトダッシュ!", "#7dffb0");
      }
      M.driftT = 0;
    }
    if (driftFx > 0) driftFx -= dt;
  }
  // 車の近くをすり抜けた(city.js の「ヒヤリ」)。レースでは、得点の代わりに小さなダッシュ
  function nearMiss(text) {
    const M = R[0];
    if (!on || !M || M.crash || !/ヒヤリ/.test(text)) return;
    M.boostT = Math.max(M.boostT, 0.7);
    pop("ヒヤリ! ミニダッシュ", "#ffb36b");
    snd("pad", 0.6);
  }
  function passed(r, s) {
    const rk = rankOf(R[0]);
    snd("pass");
    if (s.speedX > 2 || passCD > 0 || (typeof Overtake !== "undefined" && Overtake.active())) {
      pop(`${r.name}を抜いた! ${rk}位`, "#7fe0ff");
      return;
    }
    passCD = 2.5;
    if (typeof Overtake !== "undefined" && Overtake.pass) Overtake.pass(`${r.name}を抜いた!  いま ${rk}位 / ${R.length}`, r.b && r.b.g, C.otCtx);
  }
  const sideOf = (r) => r.side;

  // ほかの選手とライバル: 自分と同じ走りの式(ride)。こぐ力に掛けるのは、選手ごとの少しの差 × 強さの設定 × ゆらぎ × 追いつき(離れすぎない。数%)。
  // GO のあと、選手ごとの反応の時間だけ遅れて動き出す。角は曲がれる速さで入るが、ときどき入りすぎて外へふくらむ
  function move(r, dt, s, L) {
    if (r.done) {
      r.v = Math.max(0, r.v - 3 * dt);
      return;
    }
    if (raceT < r.react) return void (r.v = 0);
    if (!r.go) {
      r.go = true;
      // 思い切りのいい選手は、スタートで少しスプリントする。反応のいい選手は、ときどきスタートダッシュを決める
      if (r.aggr > 0.45 && rnd() < 0.4 + D.spr * 0.4) (r.sprOn = true), (r.sprT = 1 + r.aggr * 2 * D.spr);
      if (r.react < 0.3 && rnd() < 0.6 * D.spr) startDash(r);
    }
    const me = R[0], gap = me.done ? 0 : r.along - me.along;
    // いたい場所(r.tgt。ゆっくり ±8m ゆれる)より何m前にいるか = e。前なら力を抜き、後ろなら少し上げる
    const e = gap - (r.tgt + 8 * Math.sin(s.t / (23 + r.ix * 5) + r.ix * 2.1));
    r.eT = e;
    const k = e > 0 ? 1 - D.down * Math.min(1, e / 40) - Math.max(0, Math.min(1, (e - 80) / 150)) * 0.12 : 1 + D.up * Math.min(1, -e / 50) + Math.max(0, Math.min(1, (-e - 120) / 200)) * 0.15;
    r.pwK = D.k * r.pw * k * (1 + 0.04 * Math.sin(s.t / (19 + r.ix * 4) + r.ix * 1.7));
    if (!r.crash) aiSprint(r, dt, L, gap), aiPos(r, dt, L);
    const inC = r.cv < 90;
    if (inC && !r.inC) r.mist = rnd() < D.err * (0.4 + r.aggr) ? 1.1 + rnd() * 0.16 : 1;
    r.inC = inC;
    CTL.ped = 1;
    CTL.brake = false;
    CTL.sprint = r.sprOn;
    CTL.auto = true;
    CTL.free = false;
    let vmax = r.blockV == null ? 99 : r.blockV;
    // 踏切は、警報機が鳴っていたら手前で待つ(電車が通る踏切にはいない)
    if (C.Trains && C.Trains.limit) vmax = Math.min(vmax, C.Trains.limit(r.along, 1, 99));
    // すぐ前の同じ線に選手がいたら、追突しない(横へ出て抜く)
    for (const o of R) {
      if (o === r || o.done) continue;
      const d = o.along - r.along;
      if (d > 0 && d < 2.1 && Math.abs(o.side - r.side) < 0.5) vmax = Math.min(vmax, Math.max(0, o.v + (d - 1.7) * 2));
    }
    // 速さの上限(ペース合わせ): いたい場所より前にいる間だけ。後ろにいる間は、上限なし(自分の力で追いつく)。ゴール前 400m は、少しゆるめる
    if (!me.done && e > 0) {
      const vr = Math.max(6.5, vRef, s.v), lead = D.lead + (L - r.along < 400 ? 0.05 : 0);
      vmax = Math.min(vmax, Math.max(5, vr * (lead - D.fall * Math.min(1, e / 60))));
    }
    CTL.vmax = vmax;
    ride(r, dt, CTL, s);
    if (r.along >= L - 0.5) (r.done = true), (r.ft = s.t);
  }
  // ほかの選手の、ハンドルを持つ位置: 攻める(スプリント・ダッシュ・前を追う)・下り・人の後ろ・ゴール前は下ハン。スタミナが半分を切ったら、ブラケットで回復(9割まで)
  function aiPos(r, dt, L) {
    if ((r.posT -= dt) > 0) return;
    r.posT = 0.5;
    const attack = r.sprOn || r.boostT > 0 || r.drafting || L - r.along < 500 || C.Terrain.grade(r.along) < -2 || r.eT < -25;
    if (attack) r.pos = 1;
    else if (r.pos && r.st < 0.55) r.pos = 0;
    else if (!r.pos && r.st > 0.9) r.pos = 1;
  }
  // ほかの選手のスプリント: 前の選手を追うとき・後ろから迫られたとき・ゴール前。スタミナ(自分と同じ: 約14秒で空・約45秒で戻る)がある間だけ。
  // 自分よりずっと前にいる選手は、スプリントしない(離れすぎない)
  function aiSprint(r, dt, L, gap) {
    const rem = L - r.along;
    if (r.sprOn) {
      r.sprT -= dt;
      if (r.st < 0.04 || (r.sprT <= 0 && rem > 380) || (r.eT > 12 && rem > 380)) r.sprOn = false;
      return;
    }
    if ((r.sprCD -= dt) > 0) return;
    r.sprCD = 0.5;
    if (r.wobT > 0 || r.cv < r.v + 1.5) return;
    if (rem < 380) {
      // ゴール前: 思い切りのいい選手(強さの設定で変わる)だけが、残りのスタミナを全部使う
      if (r.st > 0.1 && r.aggr * D.spr > 0.5) (r.sprOn = true), (r.sprT = 99);
      return;
    }
    if (r.eT > 20) return; // いたい場所よりずっと前にいる間は、スプリントしない
    let p = 0;
    const a = aheadOf(r, 22), b = behindOf(r, 9);
    if (a && r.st > 0.6 - 0.25 * r.aggr) p = 0.1 + 0.2 * r.aggr;
    if (b && b.v > r.v + 0.4 && r.st > 0.65) p = Math.max(p, 0.08 + 0.14 * r.aggr);
    if (r.eT < -30 && r.st > 0.5) p = Math.max(p * 1.6, 0.12);
    // いたい場所より後ろにいて、スタミナが8割あれば、スプリントして追いつく(自分と同じ決まり: 約14秒で空・戻るまで待つ。回復はブラケットで)
    const chase = r.eT < -6 && r.st > 0.8;
    if (chase) p = Math.max(p, 0.5);
    if (p > 0 && rnd() < p * D.spr) (r.sprOn = true), (r.sprT = chase ? 11 : 2.5 + rnd() * 3.5 * (0.6 + r.aggr));
  }
  // 走る線を選ぶ: ふだんは左寄りの好きな線。アイテムがなければカプセル、ときどきブーストレーン。
  // 人や自転車はよけ、車が近いときは左端へ寄る。置かれたコーンもよける
  function plan(r, dt) {
    const s = C.sim;
    if ((r.lineT -= dt) <= 0) (r.lineT = 3 + rnd() * 5), (r.base = rnd() * 0.55);
    let t = r.lo + r.base * (Math.min(r.hi, 2.2) - r.lo);
    let aim = false;
    if (!r.item && !(isMe(r) && rollT > 0)) {
      for (const row of rows) {
        const d = row.along - r.along;
        if (d < 1 || d > 70) continue;
        let best = null, bd = 9;
        for (const c of row.caps) if (c.until < s.t && Math.abs(c.side - r.side) < bd) (bd = Math.abs(c.side - r.side)), (best = c);
        if (best) (t = best.side), (aim = true);
        break;
      }
    }
    if (!aim)
      for (const p of pads) {
        const d = p.along - r.along;
        if (d < 0 || d > 55) continue;
        if ((r.ix + Math.floor(p.along)) % 3 !== 0) t = p.side;
        break;
      }
    if ((r.dodgeT -= dt) <= 0) {
      r.dodgeT = 0.25;
      r.dodge = C.Traffic.dodge(r.along);
    }
    // 前の選手: 少し離れていれば真後ろについて風よけ(スリップストリームをためる)。追いついたら、空いている側へ出て抜く
    if (!aim) {
      const a = aheadOf(r, 14);
      if (a) {
        const d = a.along - r.along;
        if (d < 3.4 && r.v >= a.v - 0.4) {
          if (!r.passDir) r.passDir = r.hi - a.side > 1.2 ? 1 : -1;
          t = a.side + r.passDir * 1.05;
        } else {
          r.passDir = 0;
          if (r.draftCD <= 0 && r.aggr > 0.35 && Math.abs(a.side - r.side) < 2.2) t = a.side;
        }
      } else r.passDir = 0;
    }
    // 競り合い: 強気な選手は、横にならんだ相手へ自分から寄せていく(ときどき。1.6秒)。弱気な選手・スタミナのない選手は、ふれたら離れる
    if (!aim && (r.leanCD -= dt) <= 0) {
      r.leanCD = 1;
      if (r.aggr >= 0.6 && r.st > 0.45 && r.loseT <= 0 && r.eT < 15)
        for (const o of R) {
          if (o === r || o.done || o.crash || Math.abs(o.along - r.along) > 1.5 || Math.abs(o.side - r.side) > 1.7) continue;
          if (rnd() < 0.3 * r.aggr * (isMe(o) ? D.spr : 0.6)) (r.leanO = o), (r.leanT = 1.6), (r.leanCD = 18 + rnd() * 22);
          break;
        }
    }
    if (r.leanT > 0) {
      r.leanT -= dt;
      const o = r.leanO;
      if (o && !o.crash && !o.done && Math.abs(o.along - r.along) < 2.2) t = o.side + (r.side >= o.side ? 0.5 : -0.5);
      else r.leanT = 0;
    } else if (r.touch && (r.aggr < 0.42 || r.st < 0.15)) t = r.touch.side + (r.side >= r.touch.side ? 1.15 : -1.15);
    // 車: 前(32m以内)の車の横をすり抜ける。向こうから来る車は左へ、同じ向きの車は近い側(空いていれば)へ。どちらも無理なら、後ろで待つ
    r.blockV = 99;
    let carL = null, carD = 99;
    for (const e of C.Traffic.list()) {
      if (e.kind !== "car") continue;
      const d = e.along - r.along;
      if (d < -2.5 || d > (e.dir < 0 ? 75 : 32)) continue;
      const cs = C.Traffic.side(e), half = carHalf(e) + 0.8;
      if (Math.abs(t - cs) >= half && Math.abs(r.side - cs) >= half) continue;
      // 見落とし: ほかの選手は、ときどき車に気づかない(強さの設定 D.car × 性格)。気づかなかった車はよけないので、本当にぶつかる(落車)。
      // 車ごと・選手ごとに、よける必要が出たときに1回だけ決める
      if (!isMe(r)) {
        const bit = 1 << r.ix;
        if (!((e.rcSeen || 0) & bit)) {
          e.rcSeen = (e.rcSeen || 0) | bit;
          r.nSee = (r.nSee || 0) + 1;
          if (rnd() < D.car * (0.6 + 0.8 * r.aggr)) e.rcBlind = (e.rcBlind || 0) | bit;
        }
        if ((e.rcBlind || 0) & bit) continue;
      }
      const l = cs - half, rt = cs + half, okL = l >= r.lo - 0.15, okR = rt <= r.hi;
      if (okL && (e.dir < 0 || !okR || Math.abs(r.side - l) <= Math.abs(r.side - rt))) (t = Math.min(t, l)), (carL = carL == null ? l : Math.min(carL, l)), (carD = Math.min(carD, Math.abs(d)));
      else if (okR && e.dir > 0) t = rt;
      else if (e.dir < 0) {
        // 向こうから来る車で、車道の中によける場所がない(狭い道): 車道の端のさらに外(縁石の上)へよけて、ゆっくりすれ違う。車をすり抜けない
        (r.curbT = 0.5), (r.curbS = l), (t = l);
        r.blockV = Math.min(r.blockV, 4.5);
      } else {
        t = r.lo;
        if (d > 0) r.blockV = Math.min(r.blockV, Math.max(0, (e.cv || 0) + (d - 4.5) * 0.9));
      }
    }
    // 人をよける(右へ)。車の左をすり抜けている間で、人と車の間が足りないときだけ、速さを落として待つ
    if (r.dodge > 0 && t < r.dodge) {
      if (carL == null || r.dodge <= carL) t = r.dodge;
      else if (carD < 16) r.blockV = Math.min(r.blockV, 4.5);
    }
    for (const c of cones) {
      if (!c.on) continue;
      const d = c.along - r.along;
      if (d > 0 && d < 25 && Math.abs(c.side - t) < 0.8) t = c.side + (t >= c.side ? 0.95 : -0.95);
    }
    r.tSide = Math.max(r.curbT > 0 ? Math.min(r.lo, r.curbS) : r.lo, Math.min(r.hi, t));
  }
  // 横に動く(慣性つき)。u: 入力(-1〜1)、null なら tSide へ向かう。
  // free(ハンドル補助なしの自分・ほかの選手): 角で速すぎると、グリップをこえた分だけ外へふくらむ(内側へ切る・ドリフトでグリップが増える)。
  // 車道の外へ出たらコースアウト。free でなければ、道の中におさまる(やさしい動き)
  function steer(r, dt, u, free) {
    const B = r.bk;
    const vmax = (1.5 + Math.min(1.5, r.v * 0.12)) * B.steer * POS[r.pos ? 1 : 0].steer * (r.drift ? 1.2 : 1);
    let want = u != null ? u * vmax : Math.max(-vmax * 0.8, Math.min(vmax * 0.8, (r.tSide - r.side) * 2.6));
    r.under = 0;
    if ((r.krT -= dt) <= 0) (r.krT = isMe(r) ? 0.06 : 0.2), (r.kr = C.riderPos(r.along, r.side).kr || 0);
    const vc = free ? C.turnV(r.along, r.side) : 99;
    if (vc < 90) {
      // その場所を曲がるのに要る横の力(曲がれる速さ vc のとき、ちょうど GRIP)と、いまのグリップの差だけ、外へ流れる
      const need = GRIP * (r.v / (vc * RAIL)) * (r.v / (vc * RAIL)), sg = r.kr > 0 ? 1 : -1;
      const grip = GRIP * B.grip * (1 + 0.2 * Math.max(0, (want / vmax) * sg)) * (r.drift ? 1.3 : 1) * (r.wobT > 0 ? 0.85 : 1);
      const ex = need - grip;
      if (ex > 0) (r.under = ex), (want -= sg * Math.min(6, ex * 0.5));
    }
    r.sideV += (want - r.sideV) * Math.min(1, dt * (u ? 5 : 4));
    r.side += r.sideV * dt;
    // ほかの選手が道の外へ出るのは、角に入りすぎたとき(mist)か、自分に押されたときだけ
    const out = free && r.invT <= 0 && (isMe(r) || (r.under > 0 && r.mist > 1) || r.shoveT > 0);
    if (out) {
      const eL = -0.9, eR = r.eR;
      r.warn = Math.max(0, 1 - Math.min(r.side - eL, eR - r.side) / 0.55);
      r.warnDir = r.side - eL < eR - r.side ? -1 : 1;
      if (r.side < eL - 0.3) return void crashStart(r, "out", -1);
      if (eR < 90 && r.side > eR + 0.3) return void crashStart(r, "out", 1);
      if (eR > 90 && r.side > r.hi) (r.side = Math.max(r.hi, r.side - 4 * dt)), (r.sideV = Math.min(0, r.sideV));
      return;
    }
    r.warn = 0;
    // 縁石の上へよけている間(curbT)は、車道の端より外まで行ける
    const lo = r.curbT > 0 ? Math.min(r.lo, r.curbS) : r.lo;
    if (r.side < lo) (r.side = lo), (r.sideV = Math.max(0, r.sideV));
    if (r.side > r.hi) (r.side = Math.max(r.hi, r.side - 4 * dt)), (r.sideV = Math.min(0, r.sideV));
  }
  // ---------- 肩と肩の競り合い ----------
  // 選手どうしが横に重なったら、肩で押し合って左右に分かれる(重いバイクほど弾かれにくい)。
  // 横にならんで触れている間に、相手の方へハンドルを切ると「肩で押す」。押すたびに、二人ともスタミナを使う(軽いバイクほど多く、押された方が少し多く)。
  // スタミナが先になくなった方が「競り負け」: 横へ押し出されて、1.5秒ふらついて遅れる(転ばない。道の外や壁まで押し出されたときだけ、コースアウト)。
  // ほかの選手も、性格(思い切り aggr)で使う: 強気な選手は自分から寄せて押し、ふつうの選手は押されたら押し返し、弱気な選手はよける
  let curU = 0;
  const addSt = (r, d) => ((r.st = Math.max(0, Math.min(1, r.st + d))), isMe(r) && (C.sim.stamina = r.st));
  function shove(a, b, dir) {
    addSt(a, -0.1 * Math.pow(80 / a.bk.mass, 2));
    addSt(b, -0.13 * Math.pow(80 / b.bk.mass, 2));
    a.shCD = isMe(a) ? 0.5 : 0.75 + rnd() * 0.45;
    b.hitT = 2.2;
    const ka = (2 * a.bk.mass) / (a.bk.mass + b.bk.mass);
    (b.pushV += dir * 1.5 * ka), (a.pushV -= dir * 0.45 * (2 - ka));
    (a.duelT = b.duelT = 2.4), (a.duelHit = 0.2), (b.duelHit = 0.35);
    a.nShove = (a.nShove || 0) + 1;
    const mine = isMe(a) || isMe(b);
    if (near(a) && G) {
      // 肩が当たった所に火花
      posOf(a, G.v3);
      const ax = G.v3.x, ay = G.v3.y, az = G.v3.z;
      posOf(b, G.v3);
      starBurst((ax + G.v3.x) / 2, (ay + G.v3.y) / 2 + 1.15, (az + G.v3.z) / 2, PAL.spark, 9, 2.6);
      snd("shove", mine ? 1 : 0.4);
    }
    if (mine) shakeT = Math.max(shakeT, 0.28);
    if (isMe(a)) b.shoveT = 0.9; // 自分に押された選手は、道の外まで押し出されることがある
    if (b.st <= 0.001) duelEnd(a, b, dir);
  }
  function duelEnd(w, l, dir) {
    l.pushV += dir * 2.8;
    l.wobT = Math.max(l.wobT, 1.5);
    l.loseT = 1.8;
    l.shoveT = 1.6;
    l.sprOn = false;
    mulV(l, 0.86);
    w.boostT = Math.max(w.boostT, 0.6);
    w.duelT = l.duelT = 1.2;
    w.nWin = (w.nWin || 0) + 1;
    const sn = (x) => (x.kind === "rival" ? short(x.name) : x.name);
    if (isMe(w)) shout("競り勝ち!", `${sn(l)}を押しのけた`, "#ffd23d"), snd("rank"), rowFx(l, "▶");
    else if (isMe(l)) shout("競り負け…", `${sn(w)}に押し出された`, "#ff9a8a"), snd("down"), (shakeT = 0.5);
    if (near(l)) feed(`${sn(w)} が ${sn(l)} に競り勝ち`, w.css), burst(l, "dust");
  }
  function contacts(dt) {
    const M = R[0];
    for (const r of R) {
      if (r.shCD > 0) r.shCD -= dt;
      if (r.duelT > 0) r.duelT -= dt;
      if (r.duelHit > 0) r.duelHit -= dt;
      if (r.loseT > 0) r.loseT -= dt;
      if (r.hitT > 0) r.hitT -= dt;
      if (r.pushV) {
        r.side += r.pushV * dt;
        r.pushV *= Math.max(0, 1 - dt * 5);
        if (Math.abs(r.pushV) < 0.05) r.pushV = 0;
      }
      r.touch = null;
    }
    for (let i = 0; i < R.length; i++)
      for (let j = i + 1; j < R.length; j++) {
        const a = R[i], b = R[j];
        if (a.done || b.done || a.crash || b.crash || a.invT > 0 || b.invT > 0) continue;
        const da = b.along - a.along;
        if (da > 1.8 || da < -1.8) continue;
        const ds = b.side - a.side, ad = Math.abs(ds);
        if (ad > 0.85) continue;
        // 肩がふれる近さ: いちばん近い相手を覚える
        if (!a.touch || Math.abs(a.touch.side - a.side) > ad) a.touch = b;
        if (!b.touch || Math.abs(b.touch.side - b.side) > ad) b.touch = a;
        if (ad > 0.62) continue;
        const push = (ds >= 0 ? 1 : -1) * 2.2 * dt * 2, ka = (2 * b.bk.mass) / (a.bk.mass + b.bk.mass), kb = 2 - ka;
        (a.sideV -= push * 3 * ka), (a.side -= push * 0.3 * ka);
        (b.sideV += push * 3 * kb), (b.side += push * 0.3 * kb);
        if (a === M || b === M) {
          (a === M ? b : a).shoveT = Math.max((a === M ? b : a).shoveT, 0.7); // 自分に押された選手は、道の外まで押し出されることがある
          if (bumpCD <= 0) (bumpCD = 0.8), snd("rub");
        }
      }
    // 肩で押す(自分: 相手の方へハンドル。ほかの選手: 性格で決める)
    if (cdT <= 0)
      for (const r of R) {
        const o = r.touch;
        if (!o || r.shCD > 0 || r.loseT > 0 || r.crash || r.done || r.st <= 0.02) continue;
        const dir = o.side >= r.side ? 1 : -1;
        let go;
        if (isMe(r) && !autoMe) {
          // 自分: 肩がふれる近さ(0.76m)で、相手の方へ 0.1秒以上ハンドルを切ったとき(よけているだけでは押さない)
          r.shHold = curU * dir > 0.5 && Math.abs(o.side - r.side) < 0.76 ? (r.shHold || 0) + dt : 0;
          go = r.shHold > 0.1;
        } else {
          // ほかの選手: 自分から寄せたとき(強気な選手だけ・ときどき)か、押されたので押し返すとき(弱気な選手は押し返さない)
          go = r.leanT > 0 && r.leanO === o ? r.st > 0.25 : r.hitT > 0 && r.aggr >= 0.42 && r.st > 0.2;
          if (go && r.wobT > 0) go = false;
          // 自分(プレイヤー)に対しては、強さの設定で加減する(やさしい: あまり押してこない)
          if (go && isMe(o) && rnd() > D.spr * 0.9) (go = false), (r.shCD = 0.9);
        }
        if (go) shove(r, o, dir);
      }
    if (bumpCD > 0) bumpCD -= dt;
  }
  // カプセル・ブーストレーン
  function pickups(s) {
    for (const row of rows) {
      const d0 = row.along - s.along;
      if (d0 < -200 || d0 > 320) continue;
      if (s.t - row.sideT > 2) {
        row.sideT = s.t;
        for (const c of row.caps) c.side = bandSide(row.along, c.u);
      }
      for (const r of R) {
        if (r.done || r.crash || Math.abs(r.along - row.along) > 1.3) continue;
        for (const c of row.caps) {
          if (c.until >= s.t || Math.abs(c.side - r.side) > 0.75) continue;
          c.until = s.t + 5; // 5秒で、また出てくる
          c.openT = s.t; // ふたが開いて、光って消える
          if (!isMe(r) && near(r)) burst(r, "pick");
          if (isMe(r)) {
            if (!r.item && rollT <= 0) (rollT = 1.0), (rollPick = rig || choose(rankOf(r))), (rig = null), (r.useT = 1.5 + rnd() * 2);
            snd("pick");
            if (near(r)) burst(r, "pick");
          } else if (!r.item) (r.item = choose(rankOf(r))), (r.useT = (0.6 + rnd() * 2) * D.wait), (r.holdT = 0);
          break;
        }
      }
    }
    for (const p of pads) {
      const d0 = p.along - s.along;
      if (d0 < -200 || d0 > 320) continue;
      if (s.t - p.sideT > 2) (p.sideT = s.t), (p.side = bandSide(p.along, p.u));
      for (const r of R) {
        if (r.done || r.crash) continue;
        const d = r.along - p.along;
        if (d < 0 || d > 10 || Math.abs(r.side - p.side) > 1.35 || p.hitBy.has(r)) continue;
        p.hitBy.add(r);
        r.boostT = Math.max(r.boostT, 1.8);
        addV(r, 3, 17);
        if (isMe(r)) (padFlash = 1), snd("pad"), pop("ブーストレーン!", "#ff7ad0");
      }
      // 通りすぎたら、次に来たときのために忘れる
      if (d0 < -30 && p.hitBy.size) p.hitBy.clear();
    }
  }
  // ほかの選手のアイテムの使い方(自分が「自動」のときも同じ)
  function aiItem(r, s, dt, mine) {
    if (!r.item || r.done || r.crash) return;
    r.holdT += dt;
    if (!mine && (r.useT -= dt) > 0) return;
    // 使いどころを選ぶ: ダッシュは直線で(前を追う・後ろから迫られた・ゴール前)、水しぶきは前に相手がいるとき(守りのない相手を先に)、
    // コーンは後ろの同じ線に相手がいるとき、ベストは狙われたとき・上位にいるとき。持ちすぎたら使う
    const k = r.item, late = r.holdT > 13;
    let go = false;
    if (k === "wind" || k === "gel") {
      const straight = r.cv > r.v + 2.5;
      go = r.boostT <= 0 && r.wobT <= 0 && straight && (!!aheadOf(r, 35) || !!behindOf(r, 10) || C.routeLen() - r.along < 500 || r.holdT > 6);
    } else if (k === "splash") {
      const t = aheadOf(r, 60);
      go = !!t && (t.shieldT <= 0 || r.holdT > 5);
      if (!t && late) go = true;
    } else if (k === "draft") {
      const t = aheadOf(r, 110);
      go = (!!t && t.along - r.along > 10) || late;
    } else if (k === "cone") {
      const b = behindOf(r, 22);
      go = (!!b && r.along - b.along > 3 && Math.abs(b.side - r.side) < 1.3) || late;
    } else if (k === "vest") {
      go = shots.some((sh) => sh.on && sh.to === r) || (rankOf(r) <= 2 && r.holdT > 2) || r.holdT > 8;
    }
    if (!go) return;
    use(r);
    if (mine) r.useT = 1.5;
  }

  const accel = () => 0; // (前の版の入口。いまは drive が自分の走りを全部決める)
  const wob = (r, t) => (r.wobT > 0 ? Math.sin(t * 13 + r.ix) * 0.22 * Math.min(1, r.wobT) : 0);
  function side() {
    if (!on || !R.length) return 0;
    return R[0].side + wob(R[0], C.sim.t);
  }
  function rivalSide() {
    if (!on || R.length < 2) return 1.1;
    return R[1].side + wob(R[1], C.sim.t);
  }

  // ---------- 毎コマ(見た目・音・入力・表示) ----------
  function frame(real, p) {
    if (!on || !C || !G || !R.length) return;
    const s = C.sim;
    pollPad();
    const t = performance.now() / 1000;
    const M = R[0];
    // ほかの選手を置く(近くの人だけ。影は40m以内だけ)
    const blink = (r) => r.invT > 0 && !r.crash && Math.floor(t * 14) % 2 === 0; // 復帰の直後は点滅(その間は当たらない)
    C.me.g.visible = !blink(M);
    C.rival.g.visible = !blink(R[1]);
    for (let i = 2; i < R.length; i++) {
      const r = R[i], d = r.along - s.along;
      const near2 = d > -70 && d < 180, vis = near2 && !blink(r);
      if (r.b.g.visible !== vis) r.b.g.visible = vis;
      if (!near2) continue;
      // 名札は、カメラのすぐ前(自分の横や少し後ろ)では大きくかぶるので隠す
      const tv = d > 9 || d < -14;
      if (r.tag.visible !== tv) r.tag.visible = tv;
      const sh = Math.abs(d) < 40;
      if (sh !== r.shadow) (r.shadow = sh), r.b.g.traverse((o) => o.isMesh && (o.castShadow = sh));
      C.placeBiker(r.b, r.along, r.side + wob(r, s.t), real * s.speedX, s.paused ? 0 : r.v, !s.paused && !r.done && r.v > 0.3);
      r.b.sp = r.boostT > 0 || (r.sprOn && r.st > 0.02);
      leanAdd(r, r.b, real, s.paused ? 0 : r.v);
    }
    // 持つ位置の見た目: 0.3秒ほどで持ちかえる(b.grip = 0 ブラケット 〜 1 下ハン。city.js の乗り手の姿勢が使う)
    for (const r of R) {
      r.posK += ((r.pos ? 1 : 0) - r.posK) * Math.min(1, real * 6);
      const b = bikeOf(r);
      if (b) b.grip = r.posK;
    }
    C.me.cadO = GEAR.cad * 0.10472; // 自分の脚は、ギアから計算したケイデンスで回す(rad/秒)
    leanAdd(M, C.me, real, s.v);
    leanAdd(R[1], C.rival, real, s.paused ? 0 : R[1].v);
    C.rival.sp = R[1].boostT > 0 || (R[1].sprOn && R[1].st > 0.02);
    // ライバルの名札も、すぐ近くでは隠す(画面に大きくかぶるので)
    if (!G.rtag) G.rtag = C.rival.g.children.find((o) => o.isSprite) || { visible: true };
    G.rtag.visible = Math.abs(s.rAlong - s.along) > 9 || s.rAlong < s.along - 14;
    // ぶつかる(車・人・ほかの自転車)
    trafficFx(s.paused ? 0 : real, t);
    edgeFx(M, s.paused ? 0 : real, p);
    // すぐ後ろの車(カメラと自分の間)は隠す。止まって待つスタートの列などで、画面が車でふさがらないように
    {
      const tl = Math.hypot(p.tx, p.tz) || 1, fx = p.tx / tl, fz = p.tz / tl;
      for (const e of C.Traffic.list()) {
        if (e.kind !== "car" || !e.obj) continue;
        const dx = e.obj.position.x - p.x, dz = e.obj.position.z - p.z, fw = dx * fx + dz * fz, lat = -dx * fz + dz * fx;
        const hide = fw > -11 && fw < 3 && Math.abs(lat) < (fw < -1.5 ? 2.6 : 1.6);
        if (e.obj.visible === hide) e.obj.visible = !hide;
      }
    }
    drawCaps(s, t);
    drawBends(s, t);
    drawPads(s, t);
    drawCones(s, t);
    drawShots(s);
    drawShields(s, t);
    drawDuel();
    // 止まっている間(見せ場の演出など)は、粒や画面の効果も止めておく
    const fr = s.paused ? 0 : real;
    stepParticles(fr);
    camFx(real, p, s, M);
    // カメラ: ダッシュ中は視野を広げる。ブーストレーンでは一瞬ぐっと広げる
    const bk = M.boostT > 0 ? Math.min(1, M.boostT * 2) : 0;
    kickFov += (bk * 12 + padFlash * 8 - kickFov) * Math.min(1, real * 6);
    if (padFlash > 0) padFlash = Math.max(0, padFlash - fr * 1.6);
    if (kickFov > 0.05) (C.camera.fov += kickFov), C.camera.updateProjectionMatrix();
    // 当たった・ぶつかったときは、カメラを少しゆらす
    if (shakeT > 0) {
      const k = shakeT * 0.25;
      C.camera.position.x += (rnd() - 0.5) * k;
      C.camera.position.y += (rnd() - 0.5) * k;
      shakeT = Math.max(0, shakeT - fr);
    }
    trail(p, bk, t);
    // R を押し続けたら、やり直し(0.6秒)
    if (el && el.rst) {
      const k = rstAt ? Math.min(1, (performance.now() - rstAt) / 600) : 0;
      if (el.rst.hidden === k > 0) el.rst.hidden = !(k > 0);
      if (k > 0) el.rstBar.style.width = (k * 100).toFixed(0) + "%";
      if (k >= 1) return void restart();
    }
    if (!arch && C.routeLen() - s.along < 600) buildArch();
    cdHud();
    overlay(real, bk);
    if (hitFlash > 0) hitFlash = Math.max(0, hitFlash - fr * 0.9);
    if ((hudT += real) > 0.1) (hudT = 0), hud(s);
  }
  // カメラのひとふり(0.75秒): 当てた・当てられた・1位に立ったとき、横の低い所から見て、すぐ戻る。
  // ハンドルを大きく切っている間・早送り(×5以上)・抜き去りの演出の間・動きを減らす設定では、やらない
  let sw = null, swCD = 0;
  function swing(kind, tgt) {
    const s = C.sim, M = R[0];
    if (!s || s.speedX >= 5 || reduce() || sw || swCD > 0 || M.crash) return;
    if (Math.abs(M.sideV) > 1.1 || Math.abs(M.uS || 0) > 0.5 || Math.abs(input.r + input.tr - input.l - input.tl + input.gx) > 0.5) return;
    if (typeof Overtake !== "undefined" && Overtake.active()) return;
    sw = { kind, tgt, t: 0, T: 0.75, sd: 0 };
    swCD = 3;
  }
  function camFx(real, p, s, M) {
    const cam = C.camera;
    if (swCD > 0) swCD -= real;
    if (sw) {
      sw.t += real;
      const a = sw.t / sw.T, hard = Math.abs(M.uS || 0) > 0.6 || Math.abs(M.sideV) > 1.4;
      if (a >= 1 || s.paused || (hard && a < 0.5)) sw = null;
      else {
        const k = (x) => x * x * (3 - 2 * x), w = k(Math.min(1, a / 0.22)) * k(Math.min(1, (1 - a) / 0.3)) * 0.92;
        const tl = Math.hypot(p.tx, p.tz) || 1, fx = p.tx / tl, fz = p.tz / tl, rx = -fz, rz = fx; // 右向き
        if (!sw.sd) {
          // 右(道のまん中の側)から。壁でふさがっていれば左から
          sw.sd = !C.wall || C.wall(p.x, p.z, p.x + rx * 2.9 - fx * 1.5, p.z + rz * 2.9 - fz * 1.5, 0, 0) >= 1 ? 1 : -1;
        }
        const back = sw.kind === "hit" ? 1.9 : 0.8, out = sw.kind === "hit" ? 3.0 : 3.3;
        G.v3.set(p.x + rx * out * sw.sd - fx * back, p.y + 0.62, p.z + rz * out * sw.sd - fz * back);
        cam.position.lerp(G.v3, w);
        G.q.copy(cam.quaternion);
        if (sw.kind === "hit" && sw.tgt && !isMe(sw.tgt)) posOf(sw.tgt, G.v3), (G.v3.y += 1.0);
        else G.v3.set(p.x + fx * 1.2, p.y + 1.05, p.z + fz * 1.2);
        cam.lookAt(G.v3);
        G.qB.copy(cam.quaternion);
        cam.quaternion.copy(G.q).slerp(G.qB, w);
        return;
      }
    }
    // 角では、車体の傾きに合わせてカメラも少し傾け、速いほど少し低くする
    const d = C.me.dyn, lean = ((d && d.cl && d.cl.a) || 0) + M.lean;
    camRoll += (Math.max(-0.16, Math.min(0.16, lean * 0.3)) - camRoll) * Math.min(1, real * 5);
    if (Math.abs(camRoll) > 0.002 && !reduce()) {
      cam.rotateZ(-camRoll);
      cam.position.y -= Math.min(0.3, Math.abs(camRoll) * 1.6) * Math.min(1, s.v / 9);
    }
    // 持つ位置: ブラケットは目線が少し高く(前が見やすい)、下ハンは低い(速く感じる)
    if (!reduce()) cam.position.y += 0.05 - 0.15 * M.posK;
  }
  let camRoll = 0;
  function leanAdd(r, b, real, v) {
    const w = r.wobT > 0 ? Math.sin(C.sim.t * 17 + r.ix) * 0.12 * Math.min(1, r.wobT) : 0;
    const sg = r.kr > 0 ? 1 : -1;
    const want = Math.max(-0.3, Math.min(0.3, r.sideV * 0.14)) + w + (r.drift ? sg * 0.2 : 0) + (r.under > 0 ? sg * Math.min(0.12, r.under * 0.02) : 0);
    r.lean += (want - r.lean) * Math.min(1, real * 8);
    b.g.rotation.x += r.lean;
    b.g.rotation.y += Math.atan2(r.sideV, Math.max(3, v)) + (r.drift ? sg * -0.22 : 0);
    // 当たったとき: 1秒でくるっと1回転(はじめ速く、終わりゆっくり)しながら、ぴょんとはねる
    if (r.spinT > 0) {
      if (!C.sim.paused) r.spinT = Math.max(0, r.spinT - real);
      const u = 1 - r.spinT;
      b.g.rotation.y += r.spinDir * Math.PI * 2 * (1 - (1 - u) * (1 - u));
      b.g.position.y += Math.sin(Math.min(1, u * 1.6) * Math.PI) * 0.42;
      b.g.rotation.x += Math.sin(u * Math.PI * 3) * 0.25 * (1 - u);
    }
    if (r.hopT > 0) b.g.position.y += Math.sin((1 - r.hopT / 0.25) * Math.PI) * 0.14;
    // 人や自転車にぶつかった: よろける(軽く)
    if (r.stumT > 0) {
      const k = Math.min(1, r.stumT);
      b.g.rotation.x += Math.sin(C.sim.t * 15) * 0.3 * k;
      b.g.position.y += Math.abs(Math.sin(C.sim.t * 10)) * 0.1 * k;
    }
    // 落車・コースアウト: 前へ1回転して、はずみながら横倒しになる → 終わりの0.5秒で起き上がる
    if (r.crash && r.crash.kind === "lift") {
      const u = r.crash.t / r.crash.T;
      b.g.position.y += Math.min(1, u * 2.5) * 2.2 + Math.sin(C.sim.t * 6) * 0.06;
      b.g.rotation.y += u * u * Math.PI * 2;
    } else if (r.crash) {
      const cr = r.crash, a = Math.min(1, cr.t / 0.95), e = 1 - (1 - a) * (1 - a), up = Math.max(0, Math.min(1, (cr.T - cr.t) / 0.5));
      b.g.rotation.z -= e * Math.PI * 2;
      b.g.rotation.x += cr.spin * 1.42 * Math.min(1, a * 1.6) * up;
      b.g.rotation.y += cr.spin * e * 1.3 * up;
      b.g.position.y += Math.abs(Math.sin(a * Math.PI * 2.5)) * 1.0 * (1 - a) + 0.12 * Math.min(1, a * 3) * up;
    }
    // コースへ戻る: 上から降りてきて、小さくはずむ
    if (r.dropT > 0) {
      const u = 1 - r.dropT / 0.7;
      b.g.position.y += u < 0.6 ? 1.6 * (1 - u / 0.6) * (1 - u / 0.6) : Math.sin(((u - 0.6) / 0.4) * Math.PI) * 0.18;
    }
  }
  const bikeOf = (r) => (r.kind === "me" ? C.me : r.kind === "rival" ? C.rival : r.b);
  // 街の車・人・自転車にぶつかった(選手ごと。px,pz: 位置、fx,fz: 進む向き)。車は落車(はね返って転ぶ。車もゆれて止まり、ハザードを点ける)、
  // 人や自転車は、おたがいによろける(短く・やさしく)
  const carHalf = (e) => (e.obj && e.obj.userData.size ? e.obj.userData.size[1] / 3 : 0.85);
  function bumpTraffic(r, dt, s) {
    if (r.hitCD > 0) return void (r.hitCD -= dt);
    if (r.crash || r.invT > 0 || r.done) return;
    const me = isMe(r);
    for (const e of C.Traffic.list()) {
      const fw = e.along - r.along;
      // ぶつかったばかりで止まっている車・人には、続けてぶつからない
      if (!e.obj || fw > 6 || fw < -6 || e.rfx || e.raceHold > s.t) continue;
      const car = e.kind === "car", sz = car && e.obj.userData.size;
      const lat = r.side - C.Traffic.side(e); // 正 = 相手が左
      // 車は、車の幅の半分 + 自転車の半分(0.3m)より近いときだけ(横をすり抜けられる)
      const LF = car ? (sz ? sz[0] / 2.5 : 1.9) + 0.4 : e.kind === "bike" ? 1.0 : 0.5, LW = car ? carHalf(e) + 0.2 : 0.55;
      // 後ろから来た物(車は自分をよけて追い越す)とは、ぶつけない。前か横で重なったときだけ
      if (fw > LF || fw < (car ? -1.2 : -0.3) || Math.abs(lat) > LW) continue;
      // 向こうから来る車: 左によける場所がない狭い道では、ぶつけない(よけようがない事故はなし)
      if (car && e.dir < 0 && r.side - lat - carHalf(e) - 0.35 < r.lo && (me || !((e.rcBlind || 0) & (1 << r.ix)))) {
        if (!r.ghT || s.t - r.ghT > 3) r.nGhost = (r.nGhost || 0) + 1; // 試験用: よけきれずに重なった回数
        r.ghT = s.t;
        continue;
      }
      r.hitCD = 1.2;
      const dir = lat > 0 ? 1 : -1; // ぶつかった物と反対へはじかれる
      const close = r.v - (e.dir || 1) * (e.cv || 0);
      // ほかの選手は、見えている車なら、強さの設定の割合で持ちこたえる(落車せず、ゴツンとふらつく)。見落とした車には、必ず落車
      if (car && close > 2.5 && (me || (e.rcBlind || 0) & (1 << r.ix) || rnd() >= D.save)) {
        if (crashStart(r, "car", dir)) {
          e.raceHold = C.sim.t + 2.6;
          e.rfx = { t: 0, kind: rnd() < 0.5 ? "tip" : "spin", dir: -dir };
          if (near(r)) snd("horn", me ? 1 : 0.4);
        }
        return;
      }
      r.sideV += dir * 2.6;
      if (r.shieldT > 0) {
        r.shieldT = 0;
        if (near(r)) burst(r, "vest");
        if (me) snd("shield"), pop("ベストが防いだ!", "#7dffb0");
        return;
      }
      setV(r, Math.max(1.5, r.v * (car ? 0.5 : 0.45)));
      r.wobT = car ? 1.0 : 1.2;
      if (!car) (r.stumT = 1), (e.raceHold = C.sim.t + 1.1), (e.rfx = { t: 0, kind: "ped", dir: -dir });
      if (near(r)) burst(r, "dust"), burst(r, "star");
      if (me) {
        shakeT = 0.35;
        snd("bonk");
        pop(car ? "ゴツン! 車にぶつかった" : "おっとっと! ごめんなさい", "#ffb36b");
      }
      return;
    }
  }
  // ぶつかった車・人の動き(毎コマ。city.js が位置と向きを決めたあと)。
  // 車: 片側の車輪が浮くほどゆれる(tip)か、くるっと4分の1回って戻る(spin)。ハザードを点滅。人: よろけて止まる
  function trafficFx(fr, t) {
    for (const e of C.Traffic.list()) {
      const f = e.rfx;
      if (!f || !e.obj) continue;
      f.t += fr;
      const o = e.obj, T = f.kind === "ped" ? 1.1 : 2.6;
      o.rotation.order = "YXZ";
      if (f.t >= T) {
        o.rotation.x = 0;
        o.rotation.z = 0;
        if (o.userData.rcHaz) o.userData.rcHaz.visible = false;
        e.rfx = null;
        continue;
      }
      if (f.kind === "ped") {
        const k = 1 - f.t / T;
        o.rotation.x = Math.sin(f.t * 13) * 0.32 * k;
        o.position.y += Math.abs(Math.sin(f.t * 9)) * 0.08 * k;
        continue;
      }
      const a = Math.min(1, f.t / 0.9);
      if (f.kind === "tip") {
        o.rotation.x = f.dir * (Math.sin(a * Math.PI) * 0.34 + (a >= 1 ? Math.sin((f.t - 0.9) * 16) * 0.05 * Math.exp(-(f.t - 0.9) * 3) : 0));
        o.position.y += Math.sin(a * Math.PI) * 0.22;
      } else {
        const back = Math.max(0, Math.min(1, (T - f.t) / 0.7)), e2 = 1 - (1 - a) * (1 - a);
        o.rotation.y += f.dir * (Math.PI / 2) * e2 * back * back * (3 - 2 * back);
        o.rotation.x = Math.sin(f.t * 14) * 0.06 * Math.exp(-f.t * 2);
      }
      // ハザード(4すみのオレンジの灯り。車ごとに1回だけ作る)
      let hz = o.userData.rcHaz;
      if (!hz) {
        const THREE = C.THREE;
        hz = new THREE.Group();
        if (!G.hazG) (G.hazG = new THREE.BoxGeometry(0.16, 0.12, 0.3)), (G.hazM = new THREE.MeshBasicMaterial({ color: new THREE.Color(2.2, 0.9, 0.1), toneMapped: false }));
        for (const sx of [-1, 1]) for (const sz of [-1, 1]) {
          const m = new THREE.Mesh(G.hazG, G.hazM);
          m.position.set(sx * 2.02, 0.72, sz * 0.68);
          hz.add(m);
        }
        o.add(hz);
        o.userData.rcHaz = hz;
      }
      hz.visible = Math.floor(f.t * 3.2) % 2 === 0;
    }
  }

  // ダッシュの光の帯: 通った所(0.3mごと)を覚えて、後ろへ細くなる帯にする
  function trail(p, bk, t) {
    const H = G.th, N = G.TN;
    if (G.thN === 0 || Math.hypot(p.x - H[0], p.z - H[2]) > 0.3) {
      H.copyWithin(5, 0, (N - 1) * 5);
      (H[0] = p.x), (H[1] = p.y), (H[2] = p.z), (H[3] = p.tx), (H[4] = p.tz);
      G.thN = Math.min(N, G.thN + 1);
    }
    const on = bk > 0.02 && G.thN > 3;
    G.trM.visible = on;
    if (!on) return;
    const pos = G.trM.geometry.attributes.position.array, col = G.trM.geometry.attributes.color.array;
    for (let s2 = 0; s2 < 2; s2++)
      for (let i = 0; i < N; i++) {
        const j = Math.min(i, G.thN - 1) * 5, u = i / (N - 1);
        const nx = -H[j + 4], nz = H[j + 3];
        const w = (s2 ? 0.36 : 0.66) * (1 - u * 0.7), y = H[j + 1] + (s2 ? 1.15 + Math.sin(u * 8 - t * 12) * 0.04 : 0.12);
        const o = (s2 * N + i) * 6;
        pos[o] = H[j] - nx * w;
        pos[o + 1] = y;
        pos[o + 2] = H[j + 2] - nz * w;
        pos[o + 3] = H[j] + nx * w;
        pos[o + 4] = y;
        pos[o + 5] = H[j + 2] + nz * w;
        const a = (i >= G.thN ? 0 : (1 - u) * Math.min(1, u * 12)) * bk * (s2 ? 0.8 : 0.65), oc = (s2 * N + i) * 8;
        // 暖かい色(金 → 桃色)
        const dk = driftFx > 0 ? 1 : 0, r = dk ? 0.3 : 1, g = dk ? 1 : 0.75 - u * 0.45, b = dk ? 0.75 + u * 0.2 : 0.25 + u * 0.4;
        for (let q = 0; q < 2; q++) (col[oc + q * 4] = r), (col[oc + q * 4 + 1] = g), (col[oc + q * 4 + 2] = b), (col[oc + q * 4 + 3] = a);
      }
    G.trM.geometry.attributes.position.needsUpdate = true;
    G.trM.geometry.attributes.color.needsUpdate = true;
  }
  // ゴールのアーチ(2本の柱と、市松の帯に「GOAL」。このアプリのオリジナルの絵)
  function buildArch() {
    const THREE = C.THREE, L = C.routeLen();
    const q = C.Roads.ride(L - 2), W = q ? q.W : 6;
    const a = C.riderPos(L, -1.2), b = C.riderPos(L, Math.max(1.5, W - 0.6));
    const dx = b.x - a.x, dz = b.z - a.z, span = Math.hypot(dx, dz);
    if (!(span > 1)) return;
    const g = new THREE.Group();
    const postM = new THREE.MeshStandardMaterial({ color: 0x1b2a52, roughness: 0.4, metalness: 0.4 });
    for (const pt of [a, b]) {
      const post = new THREE.Mesh(new THREE.CylinderGeometry(0.18, 0.22, 5.2, 12), postM);
      post.position.set(pt.x, pt.y + 2.6, pt.z);
      g.add(post);
    }
    const cv = document.createElement("canvas");
    cv.width = 1024;
    cv.height = 160;
    const c = cv.getContext("2d");
    for (let x = 0; x < 64; x++) for (let y = 0; y < 2; y++) (c.fillStyle = (x + y) % 2 ? "#111" : "#fff"), c.fillRect(x * 16, y * 16, 16, 16), c.fillRect(x * 16, 128 + y * 16, 16, 16);
    const gr = c.createLinearGradient(0, 32, 0, 128);
    gr.addColorStop(0, "#ff9a2e");
    gr.addColorStop(1, "#ff3d7a");
    c.fillStyle = gr;
    c.fillRect(0, 32, 1024, 96);
    c.font = "italic 900 80px system-ui, sans-serif";
    c.textAlign = "center";
    c.textBaseline = "middle";
    c.lineWidth = 10;
    c.strokeStyle = "#3a0a20";
    c.strokeText("GOAL  ゴール  GOAL", 512, 82);
    c.fillStyle = "#fff";
    c.fillText("GOAL  ゴール  GOAL", 512, 82);
    const tex = new THREE.CanvasTexture(cv);
    tex.encoding = THREE.sRGBEncoding;
    const ban = new THREE.Mesh(new THREE.PlaneGeometry(span + 0.4, 1.2), new THREE.MeshBasicMaterial({ map: tex, side: THREE.DoubleSide, toneMapped: false }));
    ban.position.set((a.x + b.x) / 2, Math.max(a.y, b.y) + 4.7, (a.z + b.z) / 2);
    ban.rotation.y = -Math.atan2(dz, dx);
    g.add(ban);
    G.root.add(g);
    arch = g;
  }

  // ---------- 3Dの物を置く ----------
  function setM(im, i, x, y, z, yaw, rx, sc) {
    G.e.set(rx || 0, yaw, 0, "YXZ");
    G.q.setFromEuler(G.e);
    G.v3.set(x, y, z);
    G.s3.set(sc, sc, sc);
    G.m4.compose(G.v3, G.q, G.s3);
    im.setMatrixAt(i, G.m4);
  }
  function drawCaps(s, t) {
    let n = 0;
    const R0 = G.dRoot, Ld = G.dLid, Gr = G.dGear;
    for (const row of rows) {
      const d = row.along - s.along;
      if (d < -25 || d > 420) continue;
      if (s.t - row.posT > 2 || !row.caps[0].ok) {
        row.posT = s.t;
        for (const c of row.caps) {
          if (s.t - row.sideT > 2.5) c.side = bandSide(row.along, c.u);
          const q = C.riderPos(row.along, c.side);
          (c.x = q.x), (c.y = q.y), (c.z = q.z), (c.ok = true);
          c.yaw = -Math.atan2(q.tz, q.tx);
        }
      }
      for (let i = 0; i < row.caps.length && n < 64; i++) {
        const c = row.caps[i];
        let sc = 1, lid = 0, glow = 1;
        if (c.until >= s.t) {
          // 取られた: 0.22秒でふたが開き、ふくらんで、0.65秒までに消える
          const op = c.openT != null ? s.t - c.openT : 99;
          if (op > 0.65) continue;
          const a = Math.min(1, op / 0.22);
          lid = (1 - (1 - a) * (1 - a)) * 2.0 + Math.sin(a * Math.PI) * 0.25;
          sc = op < 0.4 ? 1 + Math.sin((op / 0.4) * Math.PI) * 0.22 : Math.max(0, 1 - (op - 0.4) / 0.25);
          glow = 2.6;
        } else if (c.until > 0) {
          // また出てくる: ふくらみながら(少し行きすぎて戻る)
          const g = Math.min(1, (s.t - c.until) * 2);
          sc = g + Math.sin(g * Math.PI) * 0.18;
        }
        const bob = Math.sin(t * 2.2 + i * 1.3 + row.along) * 0.08, y = c.y + 0.55 + bob;
        R0.position.set(c.x, y, c.z);
        R0.rotation.set(Math.sin(t * 1.3 + i) * 0.07, c.yaw + Math.sin(t * 0.9 + i * 2) * 0.45, Math.sin(t * 1.7 + i) * 0.06);
        R0.scale.setScalar(1.8 * sc);
        Ld.rotation.z = -lid;
        Gr.rotation.x = t * 1.4 + i;
        R0.updateMatrixWorld(true);
        G.cBody.setMatrixAt(n, R0.matrixWorld);
        G.cSeamB.setMatrixAt(n, R0.matrixWorld);
        G.cLid.setMatrixAt(n, Ld.matrixWorld);
        G.cSeamL.setMatrixAt(n, Ld.matrixWorld);
        G.gear.setMatrixAt(n, Gr.matrixWorld);
        setM(G.halo, n, c.x, y + 0.3, c.z, 0, 0, sc * glow * (1 + 0.1 * Math.sin(t * 5 + i)));
        setM(G.beam, n, c.x, c.y, c.z, t * 2 + i, 0, sc * (0.85 + 0.15 * Math.sin(t * 7 + i * 2.1)));
        setM(G.ring, n, c.x, c.y + 0.03, c.z, 0, 0, sc * (1 + 0.12 * Math.sin(t * 4 + i)));
        n++;
      }
    }
    for (const m of [G.cBody, G.cLid, G.cSeamB, G.cSeamL, G.halo, G.beam, G.gear, G.ring]) (m.count = n), (m.instanceMatrix.needsUpdate = true);
  }
  // コースの矢印板(近くの曲がり角だけ)。場所は、道幅が届いてから決め直す(2秒ごと)。曲がる外側の、車道のすぐ外に3枚ならべる
  function drawBends(s, t) {
    let nR = 0, nL = 0, nP = 0;
    for (const b of bends) {
      const d = b.along - s.along;
      if (d < -30 || d > 260) continue;
      if (s.t - b.posT > 2) {
        b.posT = s.t;
        const rd = C.Roads.ride(b.along), W = rd ? rd.W : 5;
        const sd = b.dir > 0 ? -1.9 : Math.min(W, 14) - 0.9 + 1.0; // 右へ曲がるなら左の外、左へ曲がるなら右の外
        const eye = C.riderPos(Math.max(0, b.along - 16), 0.6);
        for (let k = 0; k < 3; k++) {
          const q = C.riderPos(b.along - 5 + k * 5.5, sd), pt = b.pts[k];
          (pt.x = q.x), (pt.y = q.y - 0.07), (pt.z = q.z);
          pt.yaw = Math.atan2(eye.x - q.x, eye.z - q.z); // 手前から来る選手の方を向く
        }
      }
      const B = b.dir > 0 ? G.boardR : G.boardL;
      for (let k = 0; k < 3; k++) {
        const pt = b.pts[k], n = b.dir > 0 ? nR : nL;
        if (n >= 24 || nP >= 48) break;
        setM(B.m, n, pt.x, pt.y, pt.z, pt.yaw, 0, 1);
        setM(G.posts, nP++, pt.x, pt.y, pt.z, pt.yaw, 0, 1);
        b.dir > 0 ? nR++ : nL++;
      }
    }
    (G.boardR.m.count = nR), (G.boardL.m.count = nL), (G.posts.count = nP);
    G.boardR.m.instanceMatrix.needsUpdate = G.boardL.m.instanceMatrix.needsUpdate = G.posts.instanceMatrix.needsUpdate = true;
    // 矢じるしが、曲がる向きへ流れる
    G.boardR.face.map.offset.x = -((t * 0.55) % 1);
    G.boardL.face.map.offset.x = (t * 0.55) % 1;
    G.boardR.face.emissiveIntensity = G.boardL.face.emissiveIntensity = 0.75 + 0.25 * Math.sin(t * 6);
  }
  function drawPads(s, t) {
    let n = 0;
    for (const p of pads) {
      const d = p.along - s.along;
      if (d < -15 || d > 320) continue;
      if (s.t - p.posT > 2) {
        p.posT = s.t;
        for (let k = 0; k < 5; k++) {
          const q = C.riderPos(p.along + k * 2 + 1, p.side), pt = p.pts[k];
          (pt.x = q.x), (pt.y = q.y), (pt.z = q.z), (pt.yaw = -Math.atan2(q.tz, q.tx));
        }
      }
      for (let k = 0; k < 5 && n < 60; k++) {
        const pt = p.pts[k];
        setM(G.strip, n, pt.x, pt.y + 0.035, pt.z, pt.yaw, 0, 1);
        setM(G.chev, n, pt.x, pt.y + 0.05, pt.z, pt.yaw, 0, 1.6);
        // 後ろから前へ流れる光(ピンク → 金)
        const w = 0.5 + 0.5 * Math.sin(t * 11 - k * 1.3);
        G.col.copy(G.cA).lerp(G.cB, w);
        G.chev.setColorAt(n, G.col);
        n++;
      }
    }
    for (const m of [G.chev, G.strip]) (m.count = n), (m.instanceMatrix.needsUpdate = true);
    if (G.chev.instanceColor) G.chev.instanceColor.needsUpdate = true;
  }
  function drawCones(s, t) {
    for (let i = 0; i < G.conesM.length; i++) {
      const c = cones[i], g = G.conesM[i];
      const vis = !!(c && c.on && Math.abs(c.along - s.along) < 200);
      g.visible = vis;
      if (!vis) continue;
      if (c.x == null) {
        const q = C.riderPos(c.along, c.side);
        (c.x = q.x), (c.y = q.y), (c.z = q.z);
      }
      g.position.set(c.x, c.y, c.z);
      g.rotation.y = t * 1.5;
    }
  }
  function posOf(r, out) {
    if (r.kind === "me") return out.copy(C.me.g.position);
    if (r.kind === "rival") return out.copy(C.rival.g.position);
    return out.copy(r.b.g.position);
  }
  const tmpA = { x: 0, y: 0, z: 0 };
  function drawShots(s) {
    for (let i = 0; i < G.bots.length; i++) G.bots[i].visible = false;
    let k = 0;
    for (const sh of shots) {
      if (!sh.on || k >= G.bots.length) continue;
      if (!near(sh.from) && !(sh.to && near(sh.to))) continue;
      const m = G.bots[k++];
      if (sh.sx == null) {
        posOf(sh.from, G.v3);
        (sh.sx = G.v3.x), (sh.sy = G.v3.y + 1.3), (sh.sz = G.v3.z);
      }
      if (sh.to) posOf(sh.to, G.v3);
      else {
        const q = C.riderPos(sh.along + 40, sh.side);
        G.v3.set(q.x, q.y, q.z);
      }
      const a = Math.min(1, sh.t / sh.T);
      tmpA.x = sh.sx + (G.v3.x - sh.sx) * a;
      tmpA.z = sh.sz + (G.v3.z - sh.sz) * a;
      tmpA.y = sh.sy + (G.v3.y + 1.1 - sh.sy) * a + Math.sin(a * Math.PI) * 2.2;
      m.position.set(tmpA.x, tmpA.y, tmpA.z);
      m.rotation.set(sh.t * 14, 0, sh.t * 9);
      m.visible = true;
    }
  }
  function drawShields(s, t) {
    for (let i = 0; i < G.shields.length; i++) {
      const r = R[i], g = G.shields[i];
      const vis = !!(r && r.shieldT > 0 && near(r) && (r.kind !== "ai" || r.b.g.visible));
      g.visible = vis;
      if (!vis) continue;
      const b = r.kind === "me" ? C.me : r.kind === "rival" ? C.rival : r.b;
      g.position.set(b.g.position.x, b.g.position.y + 0.95, b.g.position.z);
      g.rotation.y = b.g.rotation.y + t * 0.6;
      // 切れる前は点滅
      g.children[0].material.opacity = r.shieldT < 2 ? 0.08 + 0.1 * (Math.sin(t * 20) > 0 ? 1 : 0) : 0.16;
    }
  }
  // 競り合いのメーター(カメラの方を向く板)。緑 → 黄 → 赤。押された瞬間は白く光って少し大きくなる
  function drawDuel() {
    let n = 0;
    const q = C.camera.quaternion;
    G.v3.set(1, 0, 0).applyQuaternion(q);
    const rx = G.v3.x, ry = G.v3.y, rz = G.v3.z;
    for (const r of R) {
      if (!(r.duelT > 0) || !near(r) || n >= 8) continue;
      const b = bikeOf(r);
      if (!b || !b.g.visible) continue;
      const p = b.g.position, y = p.y + 2.02, st = Math.max(0.03, r.st), k = (r.duelHit > 0 ? 1.25 : 1) * Math.min(1, r.duelT * 4), w = 0.95 * k;
      G.s3.set(w + 0.08, 0.17 * k, 1);
      G.v3.set(p.x, y, p.z);
      G.m4.compose(G.v3, q, G.s3);
      G.dmBg.setMatrixAt(n, G.m4);
      const off = (-w * (1 - st)) / 2;
      G.s3.set(w * st, 0.1 * k, 1);
      G.v3.set(p.x + rx * off, y + ry * off, p.z + rz * off);
      G.m4.compose(G.v3, q, G.s3);
      G.dmFill.setMatrixAt(n, G.m4);
      if (r.duelHit > 0) G.col.setRGB(1.6, 1.6, 1.6);
      else if (st > 0.5) G.col.setRGB(0.35, 1.2, 0.6);
      else if (st > 0.25) G.col.setRGB(1.3, 0.95, 0.2);
      else G.col.setRGB(1.4, 0.3, 0.25);
      G.dmFill.setColorAt(n, G.col);
      n++;
    }
    G.s3.set(1, 1, 1);
    (G.dmBg.count = n), (G.dmFill.count = n);
    if (n) (G.dmBg.instanceMatrix.needsUpdate = G.dmFill.instanceMatrix.needsUpdate = true), (G.dmFill.instanceColor.needsUpdate = true);
  }
  // 粒: 水しぶき(青白)・紙吹雪(いろいろな色)・カプセルを取ったとき(水色と金)・ベストが防いだ(緑)
  const PAL = {
    splash: [[0.55, 0.85, 1], [1, 1, 1], [0.3, 0.7, 1]],
    cone: [[1, 0.3, 0.6], [1, 0.85, 0.2], [0.4, 0.9, 1], [0.6, 1, 0.4], [0.8, 0.5, 1]],
    pick: [[0.45, 1, 0.9], [1, 0.8, 0.25]],
    vest: [[0.5, 1, 0.7], [0.85, 1, 0.9]],
    spark: [[1, 0.95, 0.4], [1, 1, 1], [1, 0.6, 0.15], [1, 0.4, 0.8]],
    star: [[1, 0.9, 0.3], [1, 1, 1], [0.5, 0.95, 1], [1, 0.5, 0.75]],
    dust: [[0.62, 0.56, 0.48], [0.75, 0.7, 0.62], [0.5, 0.46, 0.4]],
  };
  // 星の形のきらめき(大きい粒)を、その場所から飛ばす
  function starBurst(x, y, z, pal, n, sp) {
    for (let k = 0; k < n; k++) {
      const i = G.sNext, c = pal[k % pal.length], a = rnd() * Math.PI * 2;
      G.sNext = (G.sNext + 1) % G.NS;
      (G.sPos[i * 3] = x), (G.sPos[i * 3 + 1] = y), (G.sPos[i * 3 + 2] = z);
      (G.sv[i * 3] = Math.cos(a) * sp * (0.3 + rnd())), (G.sv[i * 3 + 1] = 1.5 + rnd() * 4.5), (G.sv[i * 3 + 2] = Math.sin(a) * sp * (0.3 + rnd()));
      (G.sCol[i * 3] = c[0]), (G.sCol[i * 3 + 1] = c[1]), (G.sCol[i * 3 + 2] = c[2]);
      G.sl[i] = 0.5 + rnd() * 0.6;
    }
    G.sAlive = G.NS;
    G.stars.geometry.attributes.color.needsUpdate = true;
  }
  // 足もとから広がる輪と、立ち上がるしぶきの筒(水しぶき・紙吹雪が当たったとき)
  function wave(r, hex) {
    if (!G) return;
    const w = G.waves[(G.wNext = (G.wNext + 1) % G.waves.length)];
    posOf(r, G.v3);
    w.g.position.copy(G.v3);
    w.g.position.y += 0.06;
    w.m.color.set(hex).convertSRGBToLinear().multiplyScalar(1.4);
    w.t = 0;
    w.g.visible = true;
  }
  function burst(r, kind) {
    if (!G) return;
    posOf(r, G.v3);
    if (kind === "star") return starBurst(G.v3.x, G.v3.y + 1.1, G.v3.z, PAL.star, 26, 4.5);
    const pal = PAL[kind] || PAL.pick, n = kind === "cone" ? 60 : kind === "splash" ? 50 : kind === "spark" ? 40 : 30;
    const dust = kind === "dust", spk = kind === "spark";
    for (let k = 0; k < n; k++) {
      const i = G.pNext;
      G.pNext = (G.pNext + 1) % G.NP;
      const c = pal[k % pal.length];
      G.pPos[i * 3] = G.v3.x;
      G.pPos[i * 3 + 1] = G.v3.y + (dust ? 0.08 : kind === "cone" ? 0.6 : 1.2);
      G.pPos[i * 3 + 2] = G.v3.z;
      const a = rnd() * Math.PI * 2, sp = spk ? 4.5 : dust ? 1.4 : kind === "cone" ? 2.6 : 2;
      G.pv[i * 3] = Math.cos(a) * sp * rnd();
      G.pv[i * 3 + 1] = dust ? 0.4 + rnd() * 0.8 : spk ? 1 + rnd() * 4 : 2 + rnd() * (kind === "cone" ? 4 : 2.5);
      G.pv[i * 3 + 2] = Math.sin(a) * sp * rnd();
      G.pCol[i * 3] = c[0];
      G.pCol[i * 3 + 1] = c[1];
      G.pCol[i * 3 + 2] = c[2];
      G.pl[i] = 0.9 + rnd() * 0.8;
    }
    G.alive = G.NP;
    G.pts.geometry.attributes.color.needsUpdate = true;
  }
  function emit(x, y, z, kind, bx, bz) {
    if (!G) return;
    const i = G.pNext, pal = PAL[kind] || PAL.dust, c = pal[(i * 7) % pal.length], spk = kind === "spark";
    G.pNext = (G.pNext + 1) % G.NP;
    (G.pPos[i * 3] = x), (G.pPos[i * 3 + 1] = y), (G.pPos[i * 3 + 2] = z);
    const sp = spk ? 3.5 : 1.6;
    G.pv[i * 3] = bx * sp * (0.5 + rnd()) + (rnd() - 0.5) * 1.6;
    G.pv[i * 3 + 1] = spk ? 1 + rnd() * 2.2 : 0.4 + rnd() * 0.9;
    G.pv[i * 3 + 2] = bz * sp * (0.5 + rnd()) + (rnd() - 0.5) * 1.6;
    (G.pCol[i * 3] = c[0]), (G.pCol[i * 3 + 1] = c[1]), (G.pCol[i * 3 + 2] = c[2]);
    G.pl[i] = spk ? 0.35 + rnd() * 0.3 : 0.6 + rnd() * 0.5;
    G.alive = G.NP;
    G.pts.geometry.attributes.color.needsUpdate = true;
  }
  // 道の端に近い: 画面のその側が光って、ガタガタと音がする。タイヤがすべっている・ドリフト中: 後ろのタイヤから砂ぼこりと火花
  function edgeFx(M, fr, p) {
    const w = M.crash ? 0 : M.warn;
    if (el && el.edge) {
      const sd = M.warnDir < 0 ? 0 : 1;
      for (let i = 0; i < 2; i++) {
        const v = i === sd ? Math.round(w * 10) / 10 : 0;
        if (el.edge[i]._v !== v) (el.edge[i]._v = v), (el.edge[i].style.opacity = v);
      }
    }
    if (fr <= 0) return;
    if (w > 0.25 && (rumT -= fr) <= 0) (rumT = 0.09), snd("rumble", 0.4 + w * 0.6);
    const slipK = M.crash ? 0 : Math.max(M.under > 0.5 ? Math.min(1, M.under / 6) : 0, M.drift ? 0.7 : 0);
    if (slipK > 0 && C.sim.v > 4) {
      if ((sqT -= fr) <= 0) (sqT = 0.16), snd("squeal", 0.3 + slipK * 0.5);
      emitAcc += fr * (30 + 50 * slipK);
      while (emitAcc >= 1) (emitAcc -= 1), emit(p.x - p.tx * 0.5, p.y + 0.06, p.z - p.tz * 0.5, M.drift && rnd() < 0.5 ? "spark" : "dust", -p.tx, -p.tz);
    }
  }
  function stepParticles(dt) {
    if (dt > 0) {
      for (const w of G.waves) {
        if (w.t > 0.7) continue;
        w.t += dt;
        const u = w.t / 0.7;
        if (u >= 1) {
          w.g.visible = false;
          continue;
        }
        w.g.scale.set(0.4 + u * 2.3, 0.5 + Math.sin(u * Math.PI) * 1.3, 0.4 + u * 2.3);
        w.m.opacity = 0.85 * (1 - u) * (1 - u);
      }
      if (G.sAlive) {
        let al = 0;
        const P = G.sPos, V = G.sv;
        for (let i = 0; i < G.NS; i++) {
          if (G.sl[i] <= 0) continue;
          if ((G.sl[i] -= dt) <= 0) {
            P[i * 3 + 1] = -1e5;
            continue;
          }
          al++;
          V[i * 3 + 1] -= 7 * dt;
          (P[i * 3] += V[i * 3] * dt), (P[i * 3 + 1] += V[i * 3 + 1] * dt), (P[i * 3 + 2] += V[i * 3 + 2] * dt);
        }
        G.sAlive = al;
        G.stars.geometry.attributes.position.needsUpdate = true;
      }
    }
    if (!G.alive || dt <= 0) return;
    let alive = 0;
    const P = G.pPos, V = G.pv;
    for (let i = 0; i < G.NP; i++) {
      if (G.pl[i] <= 0) continue;
      G.pl[i] -= dt;
      if (G.pl[i] <= 0) {
        P[i * 3 + 1] = -1e5;
        continue;
      }
      alive++;
      V[i * 3 + 1] -= 6 * dt;
      V[i * 3] *= 1 - dt * 0.8;
      V[i * 3 + 2] *= 1 - dt * 0.8;
      P[i * 3] += V[i * 3] * dt;
      P[i * 3 + 1] += V[i * 3 + 1] * dt;
      P[i * 3 + 2] += V[i * 3 + 2] * dt;
    }
    G.alive = alive;
    G.pts.geometry.attributes.position.needsUpdate = true;
  }

  // ---------- 画面にかぶせる絵(ダッシュの集中線・水しぶき) ----------
  let cv = null, g2 = null, cvOn = false;
  const LN = 56, lnA = new Float32Array(LN), lnP = new Float32Array(LN), lnW = new Float32Array(LN);
  for (let i = 0; i < LN; i++) (lnA[i] = Math.random() * Math.PI * 2), (lnP[i] = Math.random()), (lnW[i] = 0.5 + Math.random() * 1.5);
  const DROPS = Array.from({ length: 14 }, () => [Math.random(), Math.random(), 0.03 + Math.random() * 0.07]);
  function overlay(real, bk) {
    const k = Math.max(bk, padFlash);
    if (k < 0.02 && hitFlash < 0.02) {
      if (cvOn && g2) g2.clearRect(0, 0, cv.width, cv.height), (cvOn = false);
      return;
    }
    if (!cv || !cv.isConnected) {
      cv = document.createElement("canvas");
      cv.id = "rc-fx";
      cv.style.cssText = "position:fixed;inset:0;width:100%;height:100%;pointer-events:none;z-index:6";
      (C.$("ct-hud") || document.body).appendChild(cv);
      g2 = cv.getContext("2d");
    }
    const W = Math.round(innerWidth * Math.min(1.5, devicePixelRatio || 1)), H = Math.round(innerHeight * Math.min(1.5, devicePixelRatio || 1));
    if (cv.width !== W || cv.height !== H) (cv.width = W), (cv.height = H);
    g2.clearRect(0, 0, W, H);
    cvOn = true;
    const cx = W / 2, cy = H * 0.47, t = performance.now() / 1000;
    if (k >= 0.02) {
      // ダッシュ中は、画面のふちを水色に光らせる
      const R0 = Math.hypot(W, H) * 0.5, gr = g2.createRadialGradient(cx, cy, R0 * 0.5, cx, cy, R0 * 1.02);
      gr.addColorStop(0, "rgba(80,220,255,0)");
      gr.addColorStop(1, `rgba(80,220,255,${(0.28 * k).toFixed(3)})`);
      g2.fillStyle = gr;
      g2.fillRect(0, 0, W, H);
    }
    if (k >= 0.02 && !reduce()) {
      g2.lineCap = "round";
      for (let i = 0; i < LN; i++) {
        const u = (lnP[i] + t * 1.6) % 1, r0 = 0.55 + u * 0.55, r1 = r0 + 0.12 + u * 0.18;
        const ux = Math.cos(lnA[i]) * W * 0.5, uy = Math.sin(lnA[i]) * H * 0.5;
        g2.strokeStyle = i % 3 ? `rgba(255,255,255,${(0.55 * k * u).toFixed(3)})` : `rgba(120,220,255,${(0.6 * k * u).toFixed(3)})`;
        g2.lineWidth = lnW[i] * (1 + u * 2.5);
        g2.beginPath();
        g2.moveTo(cx + ux * r0, cy + uy * r0);
        g2.lineTo(cx + ux * r1, cy + uy * r1);
        g2.stroke();
      }
    }
    if (hitFlash >= 0.02) {
      // 水しぶきが画面にかかったように見せる(すぐ消える)
      const a = Math.min(1, hitFlash);
      for (const d of DROPS) {
        g2.fillStyle = `rgba(120,200,255,${(0.5 * a).toFixed(3)})`;
        g2.beginPath();
        g2.arc(d[0] * W, d[1] * H * 0.8, d[2] * Math.min(W, H), 0, Math.PI * 2);
        g2.fill();
        g2.strokeStyle = `rgba(255,255,255,${(0.75 * a).toFixed(3)})`;
        g2.lineWidth = 2;
        g2.stroke();
      }
    }
  }
  const reduce = () => !!(window.matchMedia && window.matchMedia("(prefers-reduced-motion: reduce)").matches);

  // ---------- 表示 ----------
  function css() {
    if (document.getElementById("rc-css")) return;
    const st = document.createElement("style");
    st.id = "rc-css";
    st.textContent = `
/* レース中は、デュエルの表示と長い設定の欄を隠して、画面をすっきりさせる(設定は ⚙ で開く) */
.ct-hud.rc-on .ct-lp,.ct-hud.rc-on .ct-hand,.ct-hud.rc-on .ct-ticker,.ct-hud.rc-on .ct-left,.ct-hud.rc-on .ct-where,.ct-hud.rc-on .ct-next,.ct-hud.rc-on .ct-near{display:none!important}
.ct-hud.rc-on:not(.rc-opts) .ct-opts{display:none!important}
.ct-hud.rc-on.rc-opts .ct-opts{top:calc(96px + env(safe-area-inset-top));max-height:calc(100vh - 200px);overflow-y:auto}
body.rc .bd{display:none!important}
.rc-b{font-family:system-ui,"Hiragino Sans","Noto Sans JP",sans-serif;color:#fff;text-shadow:0 2px 4px rgba(0,0,0,.6)}
.rc-prog{left:10px;top:calc(10px + env(safe-area-inset-top));display:flex;gap:8px;align-items:flex-start;pointer-events:auto}
.rc-gear{width:34px;height:34px;border-radius:10px;border:1px solid rgba(255,255,255,.25);background:rgba(8,12,20,.6);color:#fff;font-size:1.1rem;cursor:pointer}
.rc-pbox{min-width:170px;padding:7px 12px 8px;background:linear-gradient(135deg,rgba(10,16,28,.78),rgba(10,16,28,.45));border-radius:12px;border-left:4px solid #ffb020}
.rc-pbox .k{font-size:.66rem;letter-spacing:.12em;opacity:.75}
.rc-pbox .d{font-size:1.45rem;font-weight:900;font-style:italic;font-variant-numeric:tabular-nums;line-height:1.05}
.rc-pbox .d small{font-size:.7rem;margin-left:3px}
.rc-pbar{height:5px;margin:5px 0 4px;background:rgba(255,255,255,.18);border-radius:3px;overflow:hidden}
.rc-pbar u{display:block;height:100%;width:0;background:linear-gradient(90deg,#ffb020,#ff5fa8);border-radius:3px}
.rc-pbox .tm{font-size:1rem;font-weight:800;font-variant-numeric:tabular-nums}
.rc-slotw{left:50%;top:calc(8px + env(safe-area-inset-top));transform:translateX(-50%);display:grid;justify-items:center;gap:3px;pointer-events:none}
.rc-slot{position:relative;width:84px;height:84px;display:grid;place-items:center;border-radius:22px;background:radial-gradient(circle at 50% 35%,rgba(40,52,80,.9),rgba(8,12,22,.85));border:3px solid rgba(255,255,255,.55);box-shadow:0 6px 20px rgba(0,0,0,.45),inset 0 0 18px rgba(120,200,255,.25);color:#7fe0ff;overflow:hidden}
.rc-slot .rc-ic{width:54px;height:54px;filter:drop-shadow(0 0 6px currentColor)}
.rc-slot.roll .rc-ic{animation:rc-sp .12s linear infinite}
.rc-slot.has{border-color:currentColor;box-shadow:0 0 22px currentColor,inset 0 0 18px currentColor;animation:rc-gl 1.2s ease-in-out infinite}
.rc-slot.got{animation:rc-got .35s ease-out}
.rc-iname{font-size:.72rem;font-weight:800}
.rc-key{display:inline-grid;place-items:center;min-width:22px;height:20px;padding:0 6px;font:800 .7rem/1 system-ui;border-radius:5px;background:linear-gradient(180deg,#3a4152,#232834);border:1px solid #59627a;border-bottom-width:3px;color:#fff}
.rc-list{position:relative;width:190px;margin-top:6px;pointer-events:none}
.rc-list .row{position:absolute;left:0;right:0;height:24px;display:flex;align-items:center;gap:6px;padding:0 8px;border-radius:7px;background:rgba(8,12,22,.62);font-size:.78rem;font-weight:700;transition:transform .45s cubic-bezier(.3,1.4,.5,1)}
.rc-list .row b{width:18px;text-align:right;font-style:italic;font-variant-numeric:tabular-nums}
.rc-list .row i{width:10px;height:10px;border-radius:50%;box-shadow:0 0 6px currentColor}
.rc-list .row span{flex:1;overflow:hidden;white-space:nowrap;text-overflow:ellipsis}
.rc-list .row em{font-style:normal;font-size:.66rem;opacity:.75;font-variant-numeric:tabular-nums}
.rc-list .row.me{background:linear-gradient(90deg,rgba(255,150,30,.85),rgba(255,90,60,.7));box-shadow:0 0 12px rgba(255,140,40,.6)}
/* 右下の計器(サイコンのような表示)と順位。大きさは画面の幅と高さの小さい方に合わせる(--rcu = 1em)。1280〜3840 の幅でも、ブラウザーの拡大でも、
   画面の端から必ず離す(右・下に 1.4em 以上)。順位の数字は右下を軸に大きくなるので、動いても端で切れない */
.ct-hud.rc-on{--rcu:clamp(10px,min(.95vw,1.7vh),34px)}
.rc-gauge{right:max(16px,calc(env(safe-area-inset-right) + 10px),calc(var(--rcu)*1.4));bottom:max(14px,calc(env(safe-area-inset-bottom) + 10px),calc(var(--rcu)*1.2));display:flex;align-items:flex-end;gap:.9em;pointer-events:none;font-size:var(--rcu);max-width:calc(100vw - 24px)}
.rc-cl{position:relative;display:grid;grid-template-columns:auto auto;grid-template-rows:auto auto;gap:.35em .7em;padding:.7em .9em .65em .6em;border-radius:1.3em;background:linear-gradient(160deg,rgba(16,22,36,.86),rgba(6,9,16,.78));border:1px solid rgba(160,200,255,.22);box-shadow:0 .5em 1.6em rgba(0,0,0,.45),inset 0 1px 0 rgba(255,255,255,.12);backdrop-filter:blur(6px);-webkit-backdrop-filter:blur(6px)}
.rc-cl:before{content:"";position:absolute;left:1.2em;right:1.2em;top:0;height:2px;border-radius:2px;background:linear-gradient(90deg,transparent,#4fd8ff,#b48bff,transparent);opacity:.8}
.rc-gw{position:relative;width:11.4em;height:9.2em;grid-row:1/3}
.rc-gw svg{position:absolute;inset:0;width:100%;height:100%}
.rc-gw .v{position:absolute;left:0;right:0;top:54%;transform:translateY(-50%);display:grid;justify-items:center;gap:.1em;line-height:1}
.rc-gw .v b{font-size:3.6em;font-weight:900;font-style:italic;font-variant-numeric:tabular-nums;letter-spacing:-.02em;line-height:.95}
.rc-gw .v small{font-size:.82em;letter-spacing:.22em;opacity:.7;font-weight:800}
.rc-gw .dr{position:absolute;left:2.6em;right:2.6em;bottom:.15em;height:.34em;border-radius:.2em;background:rgba(255,255,255,.14);overflow:hidden;opacity:.3;transition:opacity .2s}
.rc-gw .dr.on{opacity:1}
.rc-gw .dr u{display:block;height:100%;width:0;background:linear-gradient(90deg,#8a5bff,#e3b8ff)}
.rc-ins{display:grid;grid-template-columns:repeat(3,auto);gap:.2em 1.1em;align-content:end;justify-content:end}
.rc-ins .i{display:grid;justify-items:end;line-height:1.05}
.rc-ins small{font-size:.8em;font-weight:800;letter-spacing:.14em;opacity:.72}
.rc-ins b{font-size:1.85em;font-weight:800;font-variant-numeric:tabular-nums;letter-spacing:-.01em;white-space:nowrap}
.rc-ins b em{font-style:normal;font-size:.5em;font-weight:700;opacity:.65;margin-left:.2em;letter-spacing:.05em}
.rc-ins .i.sh b{color:#ffd23d;transition:none}
.rc-ins .i b{transition:color .5s}
.rc-stm{display:grid;grid-template-columns:1fr auto;align-items:center;gap:.15em .6em;min-width:13.5em}
.rc-stm .lb{font-size:.8em;font-weight:800;letter-spacing:.14em;opacity:.72}
.rc-stm .rt{font-size:.95em;font-weight:800;font-variant-numeric:tabular-nums;text-align:right;color:#7dffb0;white-space:nowrap}
.rc-stm .rt.dn{color:#ff8a6a}
.rc-stm .bar{grid-column:1/3;position:relative;height:.72em;border-radius:.36em;background:rgba(255,255,255,.13);overflow:hidden;box-shadow:inset 0 1px 2px rgba(0,0,0,.5)}
.rc-stm .bar u{display:block;height:100%;width:100%;border-radius:.36em;background:linear-gradient(90deg,#ffd23d,#7dffb0);transition:width .15s linear}
.rc-stm .bar:after{content:"";position:absolute;inset:0;background:repeating-linear-gradient(90deg,transparent 0 calc(10% - 1.5px),rgba(6,9,16,.75) calc(10% - 1.5px) 10%)}
.rc-posr{grid-column:1/3;display:flex;align-items:center;gap:.5em;margin-top:.15em;white-space:nowrap}
.rc-posr svg{width:3.1em;height:2.9em;overflow:visible;fill:none;stroke:#9fb0c8;stroke-width:1.7;stroke-linecap:round;stroke-linejoin:round}
.rc-posr svg .bd{stroke:#7dffb0;stroke-width:3.2}
.rc-posr svg .hd{fill:#7dffb0;stroke:none}
.rc-posr #rc-posg{transition:transform .25s;transform-origin:18px 20px;transform-box:view-box}
.rc-posr b{font-size:1.15em;font-weight:900;color:#7dffb0}
.rc-posr em{font-style:normal;font-size:.8em;font-weight:700;opacity:.8;flex:1}
.rc-posr .rc-key{font-size:.75em;min-width:1.7em;height:1.6em;padding:0 .4em}
.rc-posr.dr b{color:#7fe0ff}
.rc-posr.dr svg .bd{stroke:#7fe0ff}
.rc-posr.dr svg .hd{fill:#7fe0ff}
.rc-big{position:relative;display:flex;align-items:flex-end;gap:.25em;padding:0 .5em .1em .3em;font-weight:900;font-style:italic;line-height:.86;white-space:nowrap;transform-origin:100% 100%;paint-order:stroke fill;filter:drop-shadow(0 .25em .5em rgba(0,0,0,.55))}
.rc-big b{font-size:clamp(64px,7.6em,260px);font-variant-numeric:tabular-nums;-webkit-text-stroke:.045em rgba(8,10,18,.8);paint-order:stroke fill;letter-spacing:-.03em}
.rc-big .un{display:grid;justify-items:start;gap:.3em;padding-bottom:.55em;font-style:normal}
.rc-gauge small{color:inherit}
.rc-big .un small{font-size:clamp(22px,2.5em,84px);font-weight:900;line-height:1;text-shadow:0 0 .1em rgba(8,10,18,.9),0 .05em .02em rgba(8,10,18,.9),0 -.03em .02em rgba(8,10,18,.6)}
.rc-big .of{font-size:clamp(13px,1.25em,42px);font-weight:800;line-height:1;padding:.22em .6em;border-radius:99px;background:rgba(8,12,22,.72);border:1px solid rgba(255,255,255,.25);color:#fff;letter-spacing:.04em}
.rc-big.pop{animation:rc-up .5s cubic-bezier(.3,1.6,.5,1)}
.rc-st{position:absolute;right:0;bottom:calc(100% + .5em);font-size:clamp(11px,1.05em,30px);font-weight:800;color:#7dffb0;white-space:nowrap}
.rc-cd{left:50%;top:30%;transform:translate(-50%,-50%);display:grid;justify-items:center;gap:10px;pointer-events:none}
.rc-cd .lights{display:flex;gap:14px;padding:10px 16px;border-radius:18px;background:rgba(10,12,18,.85);border:2px solid rgba(255,255,255,.2)}
.rc-cd .lights i{width:34px;height:34px;border-radius:50%;background:#2a2d36;box-shadow:inset 0 3px 6px rgba(0,0,0,.6)}
.rc-cd .lights i.r{background:radial-gradient(circle at 40% 35%,#ff9a8a,#e8202a);box-shadow:0 0 22px #ff3040}
.rc-cd .lights i.g{background:radial-gradient(circle at 40% 35%,#b8ffb0,#20c84a);box-shadow:0 0 26px #30ff70}
.rc-cd .n{font-size:min(26vw,190px);font-weight:900;font-style:italic;line-height:1;color:#fff;-webkit-text-stroke:5px #1b2a52;text-shadow:0 8px 0 #1b2a52,0 0 40px rgba(120,200,255,.7)}
.rc-cd .n.go{color:#ffd23d;-webkit-text-stroke-color:#6a2a00;text-shadow:0 8px 0 #6a2a00,0 0 50px rgba(255,200,60,.9)}
.rc-cd .n.anim{animation:rc-cdn .9s cubic-bezier(.2,1.5,.4,1) both}
@keyframes rc-cdn{0%{transform:scale(2.4);opacity:0}25%{transform:scale(.92);opacity:1}40%{transform:scale(1.04)}100%{transform:scale(1);opacity:.95}}
@keyframes rc-up{0%{transform:scale(1.28)}100%{transform:scale(1)}}
@keyframes rc-sp{0%{transform:translateY(-14px) scale(.8);opacity:.3}50%{opacity:1}100%{transform:translateY(14px) scale(.8);opacity:.3}}
@keyframes rc-gl{50%{box-shadow:0 0 34px currentColor,inset 0 0 24px currentColor}}
@keyframes rc-got{0%{transform:scale(1.35)}100%{transform:scale(1)}}
/* 操作ガイド(左下)は、右下の計器にかからない幅で折り返す */
.ct-hud.rc-on .kg{flex-wrap:wrap;row-gap:4px;max-width:calc(100vw - 46 * var(--rcu) - 26px)}
.ct-hud.rc-on .ct-ctrl .rc-row{grid-column:1/-1;display:grid;grid-template-columns:1fr 1fr 1.2fr 1.3fr;gap:6px}
.ct-hud.rc-on .rc-posb{background:rgba(20,60,70,.85);border-color:#7fe0ff;font-size:.92rem!important}
.ct-hud.rc-on .rc-posb small,.ct-hud.rc-on .rc-use small{display:block;font-size:.58rem;opacity:.8}
.ct-hud.rc-on .ct-ctrl .rc-row .ct-btn{height:52px;font-size:1.25rem}
.ct-hud.rc-on .rc-use{background:rgba(60,30,90,.85);border-color:#c58bff;font-size:1rem!important}
.ct-hud.rc-on .rc-use.has{background:rgba(120,60,200,.9);box-shadow:0 0 12px #c58bff}
.ct-hud.rc-on:not(.kb) .rc-gauge{bottom:calc(150px + env(safe-area-inset-bottom))}
.ct-hud.rc-on .ct-banner{bottom:calc(270px + env(safe-area-inset-bottom))}
.ct-hud.rc-on.kb .ct-banner{bottom:150px!important}
@media (max-width:899px){.rc-slot{width:64px;height:64px;border-radius:16px}.rc-slot .rc-ic{width:40px;height:40px}.rc-slotw{top:calc(58px + env(safe-area-inset-top))}.rc-list{width:150px}.rc-pbox{min-width:130px}.rc-pbox .d{font-size:1.1rem}}
/* せまい画面(スマホ・大きく拡大したとき): 計器は速さとスタミナだけにして、順位は大きいまま */
@media (max-width:760px){.rc-posr em,.rc-posr .rc-key{display:none}.rc-ins{display:none}.rc-cl{grid-template-columns:auto;padding:.5em .6em}.rc-gw{grid-row:auto;width:9.6em;height:7.8em}.rc-gw .v b{font-size:3em}.rc-stm{min-width:0}.rc-big b{font-size:clamp(58px,6.4em,120px)}}
.rc-list .row s{text-decoration:none;font-size:.56rem;font-weight:700;opacity:.62;letter-spacing:.02em}
.rc-list .row .fx{position:absolute;right:-22px;top:1px;width:20px;height:20px;display:grid;place-items:center;border-radius:50%;background:#ff4f7a;color:#fff;font-size:.74rem;font-weight:900;text-decoration:none;opacity:0;box-shadow:0 0 10px #ff4f7a}
.rc-list .row.hitfx{animation:rc-rowhit 1.5s ease-out}
.rc-list .row.hitfx .fx{animation:rc-rowfx 1.8s ease-out}
@keyframes rc-rowhit{0%,30%,60%{background:rgba(255,80,120,.95);box-shadow:0 0 14px #ff4f7a}15%,45%{background:rgba(255,220,120,.95)}100%{}}
@keyframes rc-rowfx{0%{opacity:0;transform:scale(2)}15%{opacity:1;transform:scale(1)}80%{opacity:1}100%{opacity:0}}
.rc-feed{position:absolute;left:0;width:210px;display:grid;gap:3px;pointer-events:none}
.rc-feed div{padding:3px 8px;font-size:.7rem;font-weight:700;background:rgba(8,12,22,.72);border-left:3px solid #7fe0ff;border-radius:0 6px 6px 0;animation:rc-fd 4.2s ease-out both;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
@keyframes rc-fd{0%{opacity:0;transform:translateX(20px)}6%{opacity:1;transform:none}85%{opacity:1}100%{opacity:0}}
.rc-rst{left:50%;top:46%;transform:translate(-50%,-50%);display:flex;align-items:center;gap:8px;padding:10px 18px;border-radius:14px;background:rgba(8,12,22,.86);border:2px solid #7fe0ff;font-weight:800;font-size:1rem;pointer-events:none;z-index:8;white-space:nowrap}
.rc-rst i{display:block;width:120px;height:8px;border-radius:4px;background:rgba(255,255,255,.18);overflow:hidden}
.rc-rst u{display:block;height:100%;width:0;background:linear-gradient(90deg,#7fe0ff,#7dffb0)}
.rc-optb{display:grid;grid-template-columns:1fr 1fr;gap:8px;margin:0 0 10px}
.rc-optb button{padding:9px 8px;border-radius:10px;border:1px solid rgba(127,224,255,.6);background:rgba(20,40,60,.85);color:#fff;font:inherit;font-weight:800;font-size:.86rem;cursor:pointer;pointer-events:auto}
.rc-optb button small{display:block;font-weight:400;font-size:.66rem;opacity:.7}
.rc-optb button.rb{border-color:rgba(255,255,255,.3);background:rgba(255,255,255,.08)}
.rc-shout{left:50%;top:21%;transform:translateX(-50%);text-align:center;pointer-events:none;opacity:0;white-space:nowrap;z-index:7}
.rc-shout.in{animation:rc-sh 1.6s ease-out both}
.rc-shout b{display:block;font-size:min(13vw,104px);font-weight:900;font-style:italic;line-height:1;-webkit-text-stroke:4px #1a0a2a;text-shadow:0 7px 0 #1a0a2a,0 0 36px currentColor;letter-spacing:.02em}
.rc-shout span{display:inline-block;margin-top:10px;padding:3px 16px;font-size:clamp(.95rem,3.2vw,1.35rem);font-weight:900;color:#fff;background:rgba(10,12,22,.78);border-radius:999px;border:2px solid currentColor}
@keyframes rc-sh{0%{opacity:0;transform:translateX(-50%) scale(2.4) rotate(-8deg)}10%{opacity:1;transform:translateX(-50%) scale(.92) rotate(-3deg)}18%{transform:translateX(-50%) scale(1.06) rotate(-3deg)}26%{transform:translateX(-50%) scale(1) rotate(-3deg)}78%{opacity:1}100%{opacity:0;transform:translateX(-50%) scale(1) rotate(-3deg) translateY(-14px)}}
.rc-turn{left:50%;top:calc(156px + env(safe-area-inset-top));transform:translateX(-50%);display:flex;align-items:center;gap:8px;padding:4px 14px;border-radius:999px;background:rgba(8,12,22,.7);border:2px solid #ffd23d;color:#ffd23d;font-weight:800;font-size:.86rem;pointer-events:none;white-space:nowrap}
.rc-turn b{font-size:1.25rem;letter-spacing:-.15em;animation:rc-tn .6s ease-in-out infinite alternate}
.rc-turn em{font-style:normal;font-size:.74rem;color:#fff;opacity:.9}
.rc-turn.hot{border-color:#ff4f4f;color:#ff6a5a;background:rgba(60,6,10,.82);animation:rc-hot .28s steps(2) infinite}
.rc-turn.hot em{color:#ffe08a;font-weight:900}
@keyframes rc-tn{to{transform:translateX(3px)}}
@keyframes rc-hot{50%{box-shadow:0 0 22px #ff3030}}
.rc-off{left:50%;top:34%;transform:translateX(-50%);display:grid;grid-template-columns:auto auto;align-items:center;gap:2px 12px;padding:8px 18px 8px 14px;border-radius:16px;background:rgba(8,12,22,.82);border:2px solid #7fe0ff;color:#7fe0ff;pointer-events:none;white-space:nowrap;z-index:7}
.rc-off b{grid-row:1/4;font-size:2.6rem;line-height:1;transition:transform .15s;text-shadow:0 0 14px currentColor}
.rc-off span{font-size:1.05rem;font-weight:900;color:#fff}
.rc-off em{font-style:normal;font-size:.8rem;font-weight:700}
.rc-off small{font-size:.7rem;color:#fff;opacity:.85}
.rc-off.hot{border-color:#ffb020;color:#ffb020;animation:rc-hot .5s steps(2) infinite}
.rc-edge{top:0;bottom:0;width:22vw;opacity:0;pointer-events:none;transition:opacity .08s}
.rc-edge.l{left:0;background:linear-gradient(90deg,rgba(255,70,40,.75),rgba(255,160,40,.25) 45%,transparent)}
.rc-edge.r{right:0;background:linear-gradient(270deg,rgba(255,70,40,.75),rgba(255,160,40,.25) 45%,transparent)}
@media (max-width:899px){.rc-turn{top:calc(176px + env(safe-area-inset-top));font-size:.74rem}.rc-feed{width:150px}.rc-list .row s{display:none}}
.rc-setup{margin:2px 0 10px;padding:12px;border:1px solid rgba(255,160,40,.6);border-radius:12px;background:#121722;color:#eef1f6}
.rc-setup select{max-width:100%}
.rc-setup label{color:#cfd5df}
.rc-setup .rs-h{font-weight:800;margin-bottom:8px;color:#fff}
.rc-setup .rs-h small{display:block;font-weight:400;opacity:.7;font-size:.76rem}
.rc-setup .rs-types{display:grid;grid-template-columns:repeat(auto-fit,minmax(118px,1fr));gap:6px}
.rc-setup .rs-types button{padding:8px 6px;border-radius:10px;border:2px solid rgba(255,255,255,.22);background:rgba(255,255,255,.07);color:#eef1f6;font:inherit;cursor:pointer;text-align:center}
.rc-setup .rs-types button b{display:block;font-size:.92rem}
.rc-setup .rs-types button small{display:block;font-size:.68rem;opacity:.7}
.rc-setup .rs-types button.on{border-color:#ff9a2e;background:rgba(255,150,30,.22);box-shadow:0 0 12px rgba(255,150,30,.45)}
.rc-setup .rs-bars{margin:10px 0 2px;display:grid;gap:5px}
.rc-setup .rs-row{display:grid;grid-template-columns:9.5em 1fr;align-items:center;gap:8px;font-size:.78rem}
.rc-setup .rs-row i{display:block;height:9px;border-radius:5px;background:rgba(255,255,255,.12);overflow:hidden}
.rc-setup .rs-row u{display:block;height:100%;border-radius:5px;background:linear-gradient(90deg,#ffb020,#ff5fa8);transition:width .25s cubic-bezier(.3,1.4,.5,1)}
.rc-setup .rs-note{margin:4px 0 8px;font-size:.76rem;opacity:.8}
.rc-setup .rs-parts{display:grid;grid-template-columns:repeat(3,1fr);gap:6px;margin-bottom:6px}
.rc-setup .rs-parts label{font-size:.76rem;margin:0}
.rc-resb{min-width:min(92vw,460px)}
.rc-res{margin:12px auto 0;border-collapse:separate;border-spacing:0 4px;font-size:.92rem;width:100%}
.rc-res td{padding:5px 10px;text-align:left;color:#dfe4ec;background:rgba(255,255,255,.05)}
.rc-res td:first-child{border-radius:8px 0 0 8px;font-weight:900;font-style:italic;width:3em}
.rc-res td:last-child{border-radius:0 8px 8px 0;text-align:right;font-variant-numeric:tabular-nums}
.rc-res tr.me td{color:#1a0d00;background:linear-gradient(90deg,#ffd23d,#ff9a2e);font-weight:800}
.rc-res tr.p1 td:first-child{color:#ffd23d}
.rc-res i{display:inline-block;width:.75em;height:.75em;border-radius:50%;margin-right:6px}
`;
    document.head.appendChild(st);
  }
  // 順位の色(1位 金・2位 銀・3位 銅・ほかは白)
  const RCOL = ["#ffd23d", "#dfe6f0", "#ff9a5a"];
  const short = (n) => (n.length > 6 && n.includes("の") ? n.slice(n.lastIndexOf("の") + 1) : n);
  let el = null;
  function buildHud() {
    css();
    const hud = C.$("ct-hud");
    if (!hud) return;
    document.body.classList.add("rc");
    const mk = (id, cls, html, parent) => {
      const d = document.createElement("div");
      d.id = id;
      d.className = cls + " rc-b";
      d.innerHTML = html;
      (parent || hud).appendChild(d);
      return d;
    };
    const prog = mk("rc-prog", "rc-prog", `<button class="rc-gear" type="button" title="設定" aria-label="設定">⚙</button><div class="rc-pbox"><div class="k">ゴールまで</div><div class="d"><span id="rc-rem">0.00</span><small>km</small></div><div class="rc-pbar"><u id="rc-pb"></u></div><div class="tm" id="rc-tm">0:00.00</div></div>`);
    prog.querySelector(".rc-gear").addEventListener("click", () => hud.classList.toggle("rc-opts"));
    mk("rc-slotw", "rc-slotw", `<div class="rc-slot" id="rc-slot"><span class="rc-ic" id="rc-ic"></span></div><div class="rc-iname" id="rc-iname">アイテムなし</div><div><span class="rc-key">E</span> <small style="opacity:.75">で使う</small></div>`);
    // 順位の一覧は、右上の地図の下に入れる(地図の大きさが変わっても重ならない)
    const right = hud.querySelector(".ct-right");
    const list = mk("rc-list", "rc-list", R.map((r, i) => `<div class="row${i === 0 ? " me" : ""}" data-i="${i}"><b></b><i style="background:${r.css};color:${r.css}"></i><span>${esc(r.kind === "rival" ? short(r.name) : r.name)}</span><s>${(BIKES[r.bike] || BIKES.all).tag}</s><em></em><u class="fx"></u></div>`).join(""), right || hud);
    // 順位表の下の短い知らせ(だれが だれに 何を当てたか・落車・コースアウト)
    const fd = mk("rc-feed", "rc-feed", "", right || hud);
    fd.style.top = R.length * 27 + 12 + "px";
    const shoutEl = mk("rc-shout", "rc-shout", "");
    const turnEl = mk("rc-turn", "rc-turn", "");
    turnEl.hidden = true;
    const offEl = mk("rc-off", "rc-off", "");
    offEl.hidden = true;
    const edge = [mk("rc-edgeL", "rc-edge l", ""), mk("rc-edgeR", "rc-edge r", "")];
    list.style.height = R.length * 27 + "px";
    if (!right) (list.style.position = "absolute"), (list.style.right = "8px"), (list.style.top = "330px");
    // 右下: 計器(速さ・ケイデンス・ギア・パワー・スタミナ)と、大きな順位。数字はどれも、走りの計算の値そのまま
    const ticks = Array.from({ length: 14 }, (_, k) => {
      const a = ((225 - (k / 13) * 270) * Math.PI) / 180, r0 = k % 2 ? 44.5 : 42.5, r1 = 47, c = Math.cos(a), sn = Math.sin(a);
      return `<path d="M${(66 + c * r0).toFixed(1)} ${(62 - sn * r0).toFixed(1)}L${(66 + c * r1).toFixed(1)} ${(62 - sn * r1).toFixed(1)}" stroke="rgba(255,255,255,${k % 2 ? 0.28 : 0.6})" stroke-width="${k % 2 ? 1 : 1.6}"/>`;
    }).join("");
    const ARC = "M27.8 100.2 A54 54 0 1 1 104.2 100.2";
    mk("rc-gauge", "rc-gauge", `<div class="rc-cl"><div class="rc-gw"><svg viewBox="0 0 132 110"><defs><linearGradient id="rc-gg" x1="0" x2="1"><stop offset="0" stop-color="#4fd8ff"/><stop offset="1" stop-color="#b48bff"/></linearGradient><linearGradient id="rc-gb" x1="0" x2="1"><stop offset="0" stop-color="#ffd23d"/><stop offset="1" stop-color="#ff4f6a"/></linearGradient></defs><path d="${ARC}" fill="none" stroke="rgba(255,255,255,.1)" stroke-width="9" stroke-linecap="round"/><path id="rc-arc" d="${ARC}" fill="none" stroke="url(#rc-gg)" stroke-width="9" stroke-linecap="round" pathLength="100" stroke-dasharray="0 100"/>${ticks}</svg><div class="v"><b id="rc-kmh">0</b><small>km/h</small></div><div class="dr" id="rc-draft" title="スリップストリーム"><u id="rc-dbar"></u></div></div><div class="rc-ins"><div class="i"><small>CADENCE</small><b><span id="rc-cad">0</span><em>rpm</em></b></div><div class="i" id="rc-gearb"><small>GEAR</small><b id="rc-gear">50×17</b></div><div class="i"><small>POWER</small><b><span id="rc-pw">0</span><em>W</em></b></div></div><div class="rc-stm"><span class="lb">STAMINA</span><span class="rt" id="rc-strate">+0.0%/秒</span><div class="bar" title="スタミナ"><u id="rc-stb"></u></div><div class="rc-posr" id="rc-posr"><svg viewBox="0 0 44 41"><circle cx="9" cy="33" r="6.2"/><circle cx="35" cy="33" r="6.2"/><path d="M9 33L17 22L30 22L35 33M17 22L22 33L30 22M15 19.5h5" class="fr"/><g id="rc-posg"><path d="M18 20L27 8L33 17" class="bd"/><circle cx="30.5" cy="4.5" r="3.4" class="hd"/></g></svg><b id="rc-posn">ブラケット</b><em id="rc-post"></em><span class="rc-key">Q</span></div></div></div><div class="rc-big" id="rc-big"><b id="rc-pos">${R.length}</b><span class="un"><small>位</small><span class="of">/ ${R.length}人</span></span></div><div class="rc-st" id="rc-st"></div>`);
    const cd = mk("rc-cd", "rc-cd", `<div class="lights"><i></i><i></i><i></i></div><div class="n" id="rc-cdn"></div>`);
    cd.hidden = true;
    // やり直しの知らせ(R を押している間、まん中に出る)と、⚙ の中のボタン
    const rst = mk("rc-rst", "rc-rst", `<span class="rc-key">R</span> 押し続けて、やり直し<i><u></u></i>`);
    rst.hidden = true;
    const opts = hud.querySelector(".ct-opts");
    if (opts) {
      const ob = document.createElement("div");
      ob.id = "rc-optb";
      ob.className = "rc-optb";
      ob.innerHTML = `<button type="button" class="rs">↺ レースをやり直す<small>R を押し続けても同じ</small></button><button type="button" class="rb">コース・バイクを選び直す</button>`;
      opts.prepend(ob);
      ob.querySelector(".rs").addEventListener("click", restart);
      ob.querySelector(".rb").addEventListener("click", () => location.reload());
    }
    el = { rem: hud.querySelector("#rc-rem"), pb: hud.querySelector("#rc-pb"), tm: hud.querySelector("#rc-tm"), slot: hud.querySelector("#rc-slot"), ic: hud.querySelector("#rc-ic"), iname: hud.querySelector("#rc-iname"), rows: [...list.children], arc: hud.querySelector("#rc-arc"), kmh: hud.querySelector("#rc-kmh"), draft: hud.querySelector("#rc-draft"), dbar: hud.querySelector("#rc-dbar"), big: hud.querySelector("#rc-big"), pos: hud.querySelector("#rc-pos"), st: hud.querySelector("#rc-st"), cd, cdn: cd.querySelector("#rc-cdn"), lights: [...cd.querySelectorAll("i")], last: {}, shout: shoutEl, turn: turnEl, off: offEl, edge, feed: fd, rst, rstBar: rst.querySelector("u"), stb: hud.querySelector("#rc-stb"), cad: hud.querySelector("#rc-cad"), gear: hud.querySelector("#rc-gear"), gearb: hud.querySelector("#rc-gearb"), pw: hud.querySelector("#rc-pw"), strate: hud.querySelector("#rc-strate"), posr: hud.querySelector("#rc-posr"), posn: hud.querySelector("#rc-posn"), post: hud.querySelector("#rc-post"), posg: hud.querySelector("#rc-posg") };
    for (const row of el.rows) (row._em = row.querySelector("em")), (row._fx = row.querySelector(".fx"));
    // ◀ ▶ とアイテムのボタン(こぐ・ブレーキの上の段。タッチの端末だけ出る)
    const ctrl = hud.querySelector(".ct-ctrl");
    if (ctrl) {
      const row = document.createElement("div");
      row.id = "rc-row";
      row.className = "rc-row";
      row.innerHTML = `<button class="ct-btn rc-l" type="button" aria-label="左へ">◀</button><button class="ct-btn rc-r" type="button" aria-label="右へ">▶</button><button class="ct-btn rc-posb" type="button">持ち方<small>下ハン ⇄ ブラケット</small></button><button class="ct-btn rc-use" type="button">アイテム<small>E / Enter</small></button>`;
      row.querySelector(".rc-posb").addEventListener("pointerdown", (e) => (e.preventDefault(), togglePos()));
      ctrl.prepend(row);
      const hold = (b, k) => {
        const dn = (e) => (e.preventDefault(), (input[k] = 1));
        const up = () => (input[k] = 0);
        b.addEventListener("pointerdown", dn);
        for (const ev of ["pointerup", "pointercancel", "pointerleave"]) b.addEventListener(ev, up);
      };
      hold(row.querySelector(".rc-l"), "tl");
      hold(row.querySelector(".rc-r"), "tr");
      row.querySelector(".rc-use").addEventListener("pointerdown", (e) => (e.preventDefault(), useMine()));
      el.use = row.querySelector(".rc-use");
    }
  }
  // カウントダウンの表示(毎コマ。変わったときだけ書きかえる)
  function cdHud() {
    if (!el) return;
    const L = el.last;
    const show = cdT > 0 || cdT > -0.9;
    if (el.cd.hidden === show) el.cd.hidden = !show;
    if (!show) return;
    const n = cdT > 3 ? "" : cdT > 0 ? String(Math.ceil(cdT)) : "GO!";
    if (L.cd !== n) {
      L.cd = n;
      el.cdn.textContent = n;
      el.cdn.className = "n" + (n === "GO!" ? " go" : "");
      void el.cdn.offsetWidth;
      if (n) el.cdn.classList.add("anim");
      const lit = cdT > 3 ? 0 : cdT > 0 ? 4 - Math.ceil(cdT) : 3;
      el.lights.forEach((x, i) => (x.className = cdT <= 0 ? "g" : i < lit ? "r" : ""));
    }
  }
  const fmtT = (t) => `${Math.floor(t / 60)}:${String(Math.floor(t % 60)).padStart(2, "0")}.${String(Math.floor((t * 100) % 100)).padStart(2, "0")}`;
  function hud(s) {
    if (!el) return;
    const M = R[0], L = el.last, RL = C.routeLen();
    const rt = Math.max(0, s.t - (goAt == null ? s.t : goAt));
    el.rem.textContent = (Math.max(0, RL - s.along) / 1000).toFixed(2);
    el.pb.style.width = ((100 * s.along) / RL).toFixed(1) + "%";
    el.tm.textContent = fmtT(rt);
    if (L.rank !== rank) {
      el.pos.textContent = rank;
      el.big.style.color = RCOL[rank - 1] || "#fff";
      if (L.rank) el.big.classList.remove("pop"), void el.big.offsetWidth, el.big.classList.add("pop");
      L.rank = rank;
    }
    // アイテム枠: ルーレット中はアイコンを次々に替える
    let key = M.item, rolling = rollT > 0;
    if (rolling) key = KEYS[(rollIx = (rollIx + 1) % KEYS.length)];
    const sig = (key || "") + (rolling ? "r" : "");
    if (L.sig !== sig) {
      const got = L.sig && L.sig.endsWith("r") && !rolling && M.item;
      L.sig = sig;
      el.ic.innerHTML = key ? ITEMS[key].ic : "";
      el.slot.style.color = key ? ITEMS[key].col : "#7fe0ff";
      el.slot.classList.toggle("roll", rolling);
      el.slot.classList.toggle("has", !!M.item && !rolling);
      if (got) el.slot.classList.remove("got"), void el.slot.offsetWidth, el.slot.classList.add("got");
      el.iname.textContent = rolling ? "ルーレット…" : M.item ? ITEMS[M.item].name : "アイテムなし";
      el.iname.style.color = M.item && !rolling ? ITEMS[M.item].col : "#fff";
      if (el.use) el.use.classList.toggle("has", !!M.item && !rolling);
    }
    // 順位の一覧: 行を順位の位置へ動かす(CSS のアニメーション)
    const order = R.slice().sort((a, b) => (a.done && b.done ? a.ft - b.ft : a.done ? -1 : b.done ? 1 : b.along - a.along));
    for (let k = 0; k < order.length; k++) {
      const r = order[k], row = el.rows[R.indexOf(r)];
      const sig2 = k + (r === M ? "" : r.along > M.along ? "+" + Math.round(r.along - M.along) : String(Math.round(r.along - M.along)));
      if (row._s === sig2) continue;
      row._s = sig2;
      row.style.transform = `translateY(${k * 27}px)`;
      row.children[0].textContent = k + 1;
      row.children[0].style.color = RCOL[k] || "#fff";
      row._em.textContent = r === M ? "" : r.done ? "ゴール" : (r.along > M.along ? "+" : "") + Math.round(r.along - M.along) + "m";
    }
    // 速さのメーター(ダッシュ中は暖かい色)
    const kmh = s.v * 3.6;
    el.kmh.textContent = kmh.toFixed(0);
    el.arc.setAttribute("stroke-dasharray", `${Math.min(100, (kmh / 65) * 100).toFixed(1)} 100`);
    const warm = M.boostT > 0;
    if (L.warm !== warm) (L.warm = warm), el.arc.setAttribute("stroke", warm ? "url(#rc-gb)" : "url(#rc-gg)"), (el.kmh.style.color = warm ? "#ffd23d" : "#fff");
    el.draft.classList.toggle("on", draftOn || draftT > 0.05);
    el.dbar.style.width = Math.min(100, (draftT / 1.5) * 100).toFixed(0) + "%";
    const stw = Math.round(s.stamina * 50) * 2;
    if (L.stw !== stw) (L.stw = stw), (el.stb.style.width = stw + "%"), (el.stb.style.background = stw < 20 ? "#ff6a5a" : "");
    // ケイデンス・ギア・パワー・スタミナの増え方(1秒あたり)
    const cad = M.crash || s.v < 0.3 || !(M.P > 0) ? 0 : Math.round(GEAR.cad), gtx = RINGS[GEAR.f] + "×" + COGS[GEAR.r], pw = Math.round(M.P / 5) * 5;
    if (L.cad !== cad) (L.cad = cad), (el.cad.textContent = cad);
    if (L.gtx !== gtx) (L.gtx = gtx), (el.gear.textContent = gtx);
    const shifting = GEAR.shT > 0;
    if (L.shf !== shifting) (L.shf = shifting), el.gearb.classList.toggle("sh", shifting);
    if (L.pw !== pw) (L.pw = pw), (el.pw.textContent = pw);
    if (L.pos !== M.pos) {
      L.pos = M.pos;
      el.posn.textContent = POS[M.pos ? 1 : 0].name;
      el.post.textContent = POS[M.pos ? 1 : 0].note;
      el.posr.classList.toggle("dr", !!M.pos);
      el.posg.style.transform = M.pos ? "rotate(24deg) translate(1.5px,1px)" : "none";
    }
    const rate = Math.round(M.stRate * 1000) / 10, rtx = (rate >= 0 ? "+" : "−") + Math.abs(rate).toFixed(1) + "%/秒";
    if (L.rtx !== rtx) (L.rtx = rtx), (el.strate.textContent = rtx), el.strate.classList.toggle("dn", rate < 0);
    // 次の角: 向きと、曲がれる速さの目安。補助なしで、いまの速さでは曲がりきれないときは「ブレーキ!」
    {
      let dir = 0, dist = 0, vOk = 99;
      for (let d = 4; d <= 76; d += 6) {
        const vc = C.turnV(s.along + d, M.side) * M.bk.gripV;
        if (vc < 19) {
          if (!dir) (dist = d), (dir = (C.riderPos(s.along + d, M.side).kr || 0) > 0 ? 1 : -1);
          vOk = Math.min(vOk, vc);
        } else if (dir && d - dist > 18) break;
      }
      const hot = !!dir && !assist && !autoMe && s.v > M.cv * 0.99;
      if (cdT > -0.9 || M.crash) dir = 0; // カウントダウンの間・転んでいる間は出さない
      const sig3 = dir ? dir + ":" + dist + ":" + Math.round(vOk * 1.8) + (hot ? "!" : "") : "";
      if (L.turn !== sig3) {
        L.turn = sig3;
        el.turn.hidden = !dir;
        if (dir) {
          el.turn.className = "rc-turn rc-b" + (hot ? " hot" : "");
          el.turn.innerHTML = `<b>${dir > 0 ? "▶▶" : "◀◀"}</b><span>${dir > 0 ? "右" : "左"}カーブ ${dist}m</span><em>${hot ? "ブレーキ! / ドリフト" : "目安 " + Math.round(vOk * 3.6) + "km/h"}</em>`;
        }
      }
    }
    // コースの道から外れているとき: コースの向き(矢じるし)と、あと何mで戻されるかを出す(分かれ道で、知らないうちに外れないように)
    {
      const off = M.free && !M.crash && cdT <= 0 ? M.outBy || 0 : 0, show = off > 5;
      let sig4 = "";
      if (show) {
        // 少し先(20m)のコースの点が、自分から見てどちらにあるか
        const q = C.riderPos(Math.min(RL, M.along + 20), 0.5), dx = q.x - M.fx, dz = q.z - M.fz, hx = Math.cos(M.fyaw), hz = Math.sin(M.fyaw);
        const ang = Math.round((Math.atan2(hx * dz - hz * dx, hx * dx + hz * dz) * 180) / Math.PI / 10) * 10;
        sig4 = ang + ":" + Math.round(off / 2) + (off > 25 ? "!" : "");
        if (L.off !== sig4) {
          el.off.className = "rc-off rc-b" + (off > 25 ? " hot" : "");
          el.off.innerHTML = `<b style="transform:rotate(${ang}deg)">▲</b><span>コースは こちら</span><em>${off > 25 ? `あと${Math.max(0, 40 - off).toFixed(0)}mはなれると、コースへ戻します` : `コースの道から ${off.toFixed(0)}m`}</em><small><span class="rc-key">R</span> で、すぐ戻る</small>`;
        }
      }
      if (L.off !== sig4) (L.off = sig4), (el.off.hidden = !show);
    }
    const st = (M.shieldT > 0 ? `ウインドベスト ${M.shieldT.toFixed(0)}秒  ` : "") + (M.touch && !M.crash ? "競り合い! 相手の方へハンドルで押す" : M.boostT > 0 ? "ダッシュ!" : M.free && M.onRoad === false ? "道の外(少し遅い)" : M.drift ? "ドリフト…" : M.under > 1 ? "ふくらんでいる!" : draftOn ? "スリップストリーム…" : "");
    if (L.st !== st) (el.st.textContent = st), (L.st = st);
  }
  // 画面のまん中上の大きな文字(CRASH! / コースアウト! / HIT! / ラスト1km!)
  function shout(text, sub, col) {
    if (!el || !el.shout) return;
    el.shout.innerHTML = `<b>${esc(text)}</b>${sub ? `<span>${esc(sub)}</span>` : ""}`;
    el.shout.style.color = col || "#fff";
    el.shout.classList.remove("in");
    void el.shout.offsetWidth;
    el.shout.classList.add("in");
  }
  function feed(text, col) {
    if (!el || !el.feed) return;
    const d = document.createElement("div");
    d.textContent = text;
    if (col) d.style.borderLeftColor = col;
    el.feed.appendChild(d);
    while (el.feed.children.length > 4) el.feed.firstElementChild.remove();
    setTimeout(() => d.remove(), 4200);
  }
  // 順位表のその選手の行を光らせて、しるしを出す
  function rowFx(r, icon) {
    const row = el && el.rows[R.indexOf(r)];
    if (!row) return;
    row._fx.textContent = icon;
    row.classList.remove("hitfx");
    void row.offsetWidth;
    row.classList.add("hitfx");
  }
  const esc = (x) => String(x).replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]);
  function pop(text, col) {
    const box = C && C.$("ct-pops");
    if (!box) return;
    const d = document.createElement("div");
    d.className = "ct-pop";
    d.textContent = text;
    if (col) d.style.color = col;
    box.appendChild(d);
    while (box.children.length > 4) box.firstElementChild.remove();
    setTimeout(() => d.remove(), 1400);
  }
  // ゴールの順位表(自分がゴールした時点で、まだ走っている人は今の位置の順)。{ title, html }
  function result() {
    if (!on || !R.length) return null;
    const s = C.sim, M = R[0];
    const t0 = goAt || 0;
    M.done = true;
    M.ft = s.t;
    const list = R.slice().sort((a, b) => (a.done && b.done ? a.ft - b.ft : a.done ? -1 : b.done ? 1 : b.along - a.along));
    const L = C.routeLen();
    const rows2 = list
      .map((r, i) => {
        const t = r.done ? fmtT(Math.max(0, r.ft - t0)) : `あと${Math.max(0, L - r.along).toFixed(0)}m`;
        return `<tr class="${r === M ? "me" : ""} p${i + 1}"><td>${i + 1}位</td><td><i style="background:${r.css}"></i>${esc(r.kind === "rival" ? short(r.name) : r.name)}</td><td>${t}</td></tr>`;
      })
      .join("");
    const my = list.indexOf(M) + 1;
    if (el) el.cd.hidden = true;
    return { rank: my, title: `レース ${my}位 / ${R.length}人`, html: `<table class="rc-res">${rows2}</table>` };
  }

  // ---------- 入力 ----------
  function useMine() {
    if (!on || !R.length || rollT > 0) return;
    const s = C.sim;
    if (!s || s.paused || s.done || R[0].crash) return;
    use(R[0]);
  }
  if (typeof window !== "undefined") {
    const typing = (e) => e.target && /INPUT|SELECT|TEXTAREA/.test(e.target.tagName) && e.target.type !== "checkbox";
    window.addEventListener("keydown", (e) => {
      if (!on || typing(e)) return;
      const k = e.key;
      if (k === "ArrowLeft" || k === "a" || k === "A") (input.l = 1), e.preventDefault();
      else if (k === "ArrowRight" || k === "d" || k === "D") (input.r = 1), e.preventDefault();
      else if ((k === "e" || k === "E" || k === "Enter") && !e.repeat) useMine(), e.preventDefault();
      else if (k === "x" || k === "X" || k === "c" || k === "C" || k === "/") (input.d = 1), e.preventDefault();
      else if ((k === "r" || k === "R") && !e.repeat && !e.ctrlKey && !e.metaKey) rstAt = performance.now();
      else if ((k === "q" || k === "Q") && !e.repeat) togglePos(), e.preventDefault();
    });
    window.addEventListener("keyup", (e) => {
      const k = e.key;
      if (k === "ArrowLeft" || k === "a" || k === "A") input.l = 0;
      else if (k === "ArrowRight" || k === "d" || k === "D") input.r = 0;
      else if (k === "x" || k === "X" || k === "c" || k === "C" || k === "/") input.d = 0;
      else if (k === "r" || k === "R") {
        // 短く押して離した: コースへ戻る(長く押すと、やり直し)
        if (rstAt && performance.now() - rstAt < 350) rescueMe();
        rstAt = 0;
      }
    });
    window.addEventListener("blur", () => ((input.l = input.r = input.tl = input.tr = input.d = 0), (rstAt = 0)));
    // 始める前の画面の「レースモード」は、この端末に覚えておく
    document.addEventListener("DOMContentLoaded", () => {
      const cb = document.getElementById("ct-race0"), df = document.getElementById("ct-rdiff"), rs = document.getElementById("ct-rsetup");
      if (!cb) return;
      setupUI();
      const show = () => (df && df.closest("label") && (df.closest("label").hidden = !cb.checked), rs && (rs.hidden = !cb.checked));
      try {
        // レースのページ(race.html)では、いつもレース。レースの設定は city_race_* に覚える(デュエルの設定とは別)
        cb.checked = window.CITY_MODE === "race" || localStorage.getItem("city_race") === "1";
        const k = localStorage.getItem("city_race_diff");
        if (df && DIFFS[k]) df.value = k;
      } catch (e) {}
      show();
      cb.addEventListener("change", () => {
        show();
        try {
          localStorage.setItem("city_race", cb.checked ? "1" : "0");
        } catch (e) {}
      });
      if (df)
        df.addEventListener("change", () => {
          try {
            localStorage.setItem("city_race_diff", df.value);
          } catch (e) {}
        });
    });
  }
  // バイクの型・部品・ハンドル補助(この端末に覚える)。補助は、決めていなければ、マウスの端末は「なし」・指の端末は「あり」
  function loadPick() {
    try {
      const p = JSON.parse(localStorage.getItem("city_race_bike") || "null");
      if (p && BIKES[p.type]) pick = Object.assign({ type: "all", wheel: "std", tire: "std", gear: "std" }, p);
      const a = localStorage.getItem("city_race_assist");
      assist = a === "on" ? true : a === "off" ? false : !(window.matchMedia && window.matchMedia("(pointer: fine)").matches);
    } catch (e) {}
  }
  function setupUI() {
    const box = document.getElementById("ct-rsetup");
    if (!box) return;
    css();
    loadPick();
    box.innerHTML =
      `<div class="rs-h">バイクを選ぶ<small>型で走りが変わります。ほかの選手も、それぞれの型で同じ決まりで走ります</small></div>` +
      `<div class="rs-types">${Object.keys(BIKES).map((k) => `<button type="button" data-t="${k}"><b>${BIKES[k].name}</b><small>${BIKES[k].sub}</small></button>`).join("")}</div>` +
      `<div class="rs-bars">${STAT.map((n, i) => `<div class="rs-row"><span>${n}</span><i><u data-b="${i}"></u></i></div>`).join("")}</div><p class="rs-note"></p>` +
      `<div class="rs-parts">${Object.keys(PARTS).map((k) => `<label>${PARTS[k].name}<select data-p="${k}">${Object.keys(PARTS[k].opts).map((o) => `<option value="${o}">${PARTS[k].opts[o][0]}</option>`).join("")}</select></label>`).join("")}</div>` +
      `<label>ハンドル補助<select id="ct-rassist"><option value="off">なし(自由に走る・近道もできる)</option><option value="on">あり(道に沿って自動で曲がる)</option></select></label>`;
    const upd = () => {
      const st = statsOf(pick);
      box.querySelectorAll("[data-t]").forEach((b) => b.classList.toggle("on", b.dataset.t === pick.type));
      box.querySelectorAll("[data-b]").forEach((u) => (u.style.width = (st[+u.dataset.b] / 6) * 100 + "%"));
      box.querySelector(".rs-note").textContent = BIKES[pick.type].note;
      box.querySelectorAll("[data-p]").forEach((s) => (s.value = pick[s.dataset.p]));
      try {
        localStorage.setItem("city_race_bike", JSON.stringify(pick));
      } catch (e) {}
    };
    box.addEventListener("click", (e) => {
      const b = e.target.closest("[data-t]");
      if (b) (pick.type = b.dataset.t), upd();
    });
    box.addEventListener("change", (e) => {
      const p = e.target.dataset && e.target.dataset.p;
      if (p) (pick[p] = e.target.value), upd();
      else if (e.target.id === "ct-rassist") {
        assist = e.target.value === "on";
        try {
          localStorage.setItem("city_race_assist", e.target.value);
        } catch (e2) {}
      }
    });
    box.querySelector("#ct-rassist").value = assist ? "on" : "off";
    upd();
  }
  // ゲームパッド: 左スティックでハンドル、A(下のボタン)でアイテム
  let padSeen = false, padA = false, padD = false, padY = false;
  if (typeof window !== "undefined") window.addEventListener("gamepadconnected", () => (padSeen = true));
  function pollPad() {
    if (!padSeen || !navigator.getGamepads) return;
    const gp = navigator.getGamepads()[0];
    if (!gp) return;
    const x = gp.axes[0] || 0;
    input.gx = Math.abs(x) > 0.18 ? x : 0;
    input.gd = (gp.buttons[1] && gp.buttons[1].pressed) || (gp.buttons[5] && gp.buttons[5].pressed) ? 1 : 0;
    const a = !!(gp.buttons[0] && gp.buttons[0].pressed);
    if (a && !padA) useMine();
    padA = a;
    const y = !!(gp.buttons[3] && gp.buttons[3].pressed);
    if (y && !padY) togglePos();
    padY = y;
  }

  // ---------- 音(その場で作る。「BGM・効果音」がオンのときだけ) ----------
  let A = null; // { ac, out, noise }
  function audio() {
    const ac = C && C.audio && C.audio();
    if (!ac) return null;
    if (A && A.ac === ac) return A;
    const out = ac.createGain();
    out.gain.value = 0.32;
    out.connect(ac.destination);
    const buf = ac.createBuffer(1, ac.sampleRate, ac.sampleRate), d = buf.getChannelData(0);
    for (let i = 0; i < d.length; i++) d[i] = Math.random() * 2 - 1;
    A = { ac, out, noise: buf };
    return A;
  }
  function tone(a, t, f0, f1, dur, type, vol) {
    const o = a.ac.createOscillator(), g = a.ac.createGain();
    o.type = type;
    o.frequency.setValueAtTime(f0, t);
    if (f1 !== f0) o.frequency.exponentialRampToValueAtTime(f1, t + dur);
    g.gain.setValueAtTime(0.0001, t);
    g.gain.exponentialRampToValueAtTime(vol, t + 0.01);
    g.gain.exponentialRampToValueAtTime(0.0001, t + dur);
    o.connect(g).connect(a.out);
    o.start(t);
    o.stop(t + dur + 0.02);
  }
  function noise(a, t, dur, type, f0, f1, vol, q) {
    const src = a.ac.createBufferSource(), f = a.ac.createBiquadFilter(), g = a.ac.createGain();
    src.buffer = a.noise;
    f.type = type;
    f.Q.value = q || 1;
    f.frequency.setValueAtTime(f0, t);
    f.frequency.exponentialRampToValueAtTime(f1, t + dur);
    g.gain.setValueAtTime(0.0001, t);
    g.gain.exponentialRampToValueAtTime(vol, t + Math.min(0.05, dur * 0.3));
    g.gain.exponentialRampToValueAtTime(0.0001, t + dur);
    src.connect(f).connect(g).connect(a.out);
    src.start(t, Math.random() * 0.5);
    src.stop(t + dur + 0.02);
  }
  function snd(name, vol = 1) {
    if (!sfxOn() || (C.sim && C.sim.speedX > 5)) return;
    const a = audio();
    if (!a) return;
    const t = a.ac.currentTime + 0.01, v = vol;
    try {
      switch (name) {
        case "pick": // 取った: 上がる3音(ペンタトニック)とキラッ
          [880, 1175, 1568].forEach((f, i) => tone(a, t + i * 0.055, f, f, 0.16, "triangle", 0.25 * v));
          tone(a, t + 0.17, 2637, 3136, 0.25, "sine", 0.08 * v);
          break;
        case "got": // ルーレットが止まった
          tone(a, t, 1046, 1046, 0.1, "square", 0.08 * v);
          tone(a, t + 0.08, 1568, 1568, 0.22, "triangle", 0.2 * v);
          break;
        case "boost": // 追い風: 風が吹き上がる
          noise(a, t, 0.9, "bandpass", 300, 2600, 0.5 * v, 1.2);
          tone(a, t, 110, 330, 0.7, "sawtooth", 0.06 * v);
          break;
        case "gel":
          tone(a, t, 520, 780, 0.12, "sine", 0.2 * v);
          tone(a, t + 0.1, 780, 1170, 0.18, "sine", 0.2 * v);
          noise(a, t + 0.05, 0.4, "bandpass", 500, 1800, 0.25 * v, 1);
          break;
        case "pad": // ブーストレーン: 短い上がり調子
          tone(a, t, 500, 1700, 0.18, "square", 0.07 * v);
          tone(a, t + 0.05, 750, 2400, 0.2, "triangle", 0.15 * v);
          noise(a, t, 0.35, "highpass", 1200, 5000, 0.2 * v, 0.7);
          break;
        case "sling": // 飛び出し
          tone(a, t, 180, 760, 0.38, "sawtooth", 0.07 * v);
          noise(a, t + 0.1, 0.5, "bandpass", 600, 3000, 0.3 * v, 2);
          break;
        case "throw":
          noise(a, t, 0.3, "highpass", 900, 3500, 0.3 * v, 0.8);
          break;
        case "splash": // バシャッ
          noise(a, t, 0.45, "lowpass", 4200, 500, 0.6 * v, 0.6);
          for (let i = 0; i < 4; i++) tone(a, t + 0.04 + i * 0.05, 900 + i * 260, 1500 + i * 200, 0.06, "sine", 0.05 * v);
          break;
        case "pop": // 紙吹雪がはじける
          noise(a, t, 0.08, "bandpass", 2500, 1500, 0.5 * v, 3);
          for (let i = 0; i < 6; i++) tone(a, t + 0.03 + i * 0.035, 1800 + ((i * 397) % 1300), 2400, 0.05, "triangle", 0.05 * v);
          break;
        case "drop":
          tone(a, t, 400, 220, 0.12, "triangle", 0.15 * v);
          break;
        case "shield": // ベスト: きらめく和音
          [784, 1175, 1568].forEach((f) => tone(a, t, f, f * 1.01, 0.5, "sine", 0.08 * v));
          noise(a, t, 0.3, "highpass", 3000, 6000, 0.1 * v, 0.5);
          break;
        case "bonk": // ゴツン(低い音)
          tone(a, t, 150, 55, 0.2, "sine", 0.5 * v);
          noise(a, t, 0.12, "lowpass", 900, 200, 0.3 * v, 0.7);
          break;
        case "rub": // 肩が触れる
          noise(a, t, 0.1, "bandpass", 700, 500, 0.12 * v, 2);
          break;
        case "pass": // 抜いた
          tone(a, t, 660, 990, 0.12, "triangle", 0.12 * v);
          break;
        case "beep": // カウントダウン
          tone(a, t, 660, 660, 0.18, "square", 0.12 * v);
          break;
        case "go":
          tone(a, t, 1320, 1320, 0.45, "square", 0.12 * v);
          tone(a, t, 1980, 1980, 0.45, "triangle", 0.1 * v);
          break;
        case "crash": // 落車・コースアウト: ガシャン(低い音+金属の音+ころがる音)
          tone(a, t, 180, 45, 0.3, "sawtooth", 0.3 * v);
          noise(a, t, 0.5, "lowpass", 3200, 300, 0.7 * v, 0.6);
          for (let i = 0; i < 5; i++) tone(a, t + 0.05 + i * 0.07, 2100 + ((i * 613) % 1700), 900, 0.07, "square", 0.05 * v);
          for (let i = 0; i < 3; i++) noise(a, t + 0.35 + i * 0.22, 0.12, "bandpass", 500, 260, 0.3 * v * (1 - i * 0.25), 1.5);
          break;
        case "horn": // 車のクラクション(2つの音を重ねる)
          tone(a, t + 0.15, 392, 392, 0.5, "sawtooth", 0.1 * v);
          tone(a, t + 0.15, 494, 494, 0.5, "sawtooth", 0.1 * v);
          break;
        case "rumble": // 道の端のガタガタ
          tone(a, t, 86, 70, 0.07, "square", 0.16 * v);
          noise(a, t, 0.06, "lowpass", 420, 200, 0.25 * v, 1);
          break;
        case "squeal": // タイヤがすべる
          noise(a, t, 0.2, "bandpass", 2300, 1700, 0.16 * v, 9);
          break;
        case "rescue": // コースへ戻る: 上がる音
          [523, 784, 1046].forEach((f, i) => tone(a, t + i * 0.07, f, f * 1.02, 0.2, "sine", 0.16 * v));
          break;
        case "down": // 順位が下がった
          tone(a, t, 520, 390, 0.12, "square", 0.05 * v);
          tone(a, t + 0.1, 390, 260, 0.2, "square", 0.05 * v);
          break;
        case "last": // ラスト1km: 3連のファンファーレ
          [784, 784, 1046, 1318].forEach((f, i) => tone(a, t + i * 0.11, f, f, i === 3 ? 0.5 : 0.1, "square", 0.08 * v));
          [392, 523, 659].forEach((f) => tone(a, t + 0.33, f, f, 0.5, "triangle", 0.08 * v));
          break;
        case "pos": // 持ちかえる: 手がハンドルに当たる軽い音
          noise(a, t, 0.05, "bandpass", 900, 600, 0.3 * v, 2);
          noise(a, t + 0.09, 0.05, "bandpass", 1100, 700, 0.25 * v, 2);
          break;
        case "shove": // 肩で押す: ドスッ
          tone(a, t, 190, 70, 0.13, "sine", 0.42 * v);
          noise(a, t, 0.09, "bandpass", 900, 380, 0.35 * v, 1.4);
          break;
        case "shift": // 変速: カチッ
          noise(a, t, 0.035, "bandpass", 3400, 2200, 0.3 * v, 4);
          tone(a, t + 0.012, 1500, 900, 0.03, "square", 0.04 * v);
          break;
        case "rank":
          tone(a, t, 1318, 1318, 0.08, "square", 0.05 * v);
          tone(a, t + 0.07, 1760, 1760, 0.14, "square", 0.05 * v);
          break;
      }
    } catch (e) {}
  }

  return {
    start,
    step,
    accel,
    manual: () => on && !assist && !autoMe,
    pose,
    side,
    rivalSide,
    frame,
    result,
    on: () => on,
    restart,
    // 地図に描く: ほかの選手の位置と色
    dots(cb) {
      if (!on) return;
      for (let i = 2; i < R.length; i++) {
        const r = R[i];
        if (r.b.g.visible) cb(r.b.g.position.x, r.b.g.position.z, r.css);
        else {
          const q = C.riderPos(r.along, r.side);
          cb(q.x, q.z, r.css);
        }
      }
    },
    // 試験・開発用
    _st: () => ({ R, rows, pads, cones, shots, rank, rollT, draftT, input, raceT, diff: diffKey, cdT, D, assist, pick, dbg }),
    _assist: (v) => (assist = !!v),
    _pos: (a, sd) => C.riderPos(a, sd),
    _bike: (k) => BIKES[k] && R.length && ((R[0].bike = k), (R[0].bk = perfOf(BIKES[k].st))),
    _crash: (i, kind, dir) => R[i] && crashStart(R[i], kind || "out", dir || 1),
    drive,
    near: nearMiss,
    BIKES,
    _diff: (k) => DIFFS[k] && ((diffKey = k), (D = DIFFS[k])),
    _give: (k) => R.length && ((R[0].item = k), (rollT = 0)),
    _hit: (i, kind, by) => R[i] && hit(R[i], kind, by == null ? null : R[by]),
    use: useMine,
    _rig: (k) => (rig = k),
    // 試験用: 今の位置でスタートの列に並び直して、カウントダウンからやり直す
    _grid() {
      const s = C.sim;
      for (let i = 2; i < R.length; i++) (R[i].along = s.along + 4 + 4 * (2 - Math.floor((i - 2) / 2))), (R[i].side = (i - 2) % 2 ? 1.3 : 0.15), (R[i].v = 0), (R[i].prevRel = null);
      for (const r of R) Object.assign(r, { go: false, st: 1, sprOn: false, sprT: 0, item: null, boostT: 0, wobT: 0, shieldT: 0, draftT: 0, draftCD: 0, done: false, ft: 0, passDir: 0 });
      s.rAlong = s.along;
      (R[1].along = s.along), (R[1].v = 0), (R[1].side = R[1].tSide = 1.1);
      R[0].side = 0.15;
      R[0].sd = false;
      R[0].free = false;
      started = false;
      goAt = null;
      vRef = 9.5;
    },
    ITEMS,
  };
})();

if (typeof module !== "undefined") module.exports = Race;
