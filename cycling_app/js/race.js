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
  // レースデュエル(2026-12-06): 全員に「ガッツ」(100)と「ハート」(3つ)。アイテム・押し合い・車でガッツが減り、0になると転倒(ハートが1つ減って、
  // 起き上がるとガッツは満タン)。ハートが0になると脱落(道ばたに止まる。自分は、順位なしで走り続けられる)
  const GUT0 = 100, HEART0 = 3;
  // 当たった物ごとのダメージ(ガッツ)。同じ人に続けて当てると、コンボで大きくなる(dmg)
  // meteor 隕石・rock 落石(道に残った岩も)・lava 溶岩はね: 異世界のコースで、落ちてくる物(js/hazard.js)
  const DMG = { splash: 32, cone: 30, fire: 36, imo: 55, mir: 12, bal: 12, head: 12, shove: 18, car: 24, wall: 18, out: 10, meteor: 34, rock: 20, lava: 16 };
  const AI_DEF = [
    // pw: こぐ力(基準に掛ける)、react: GO から動き出すまでの秒、aggr: 攻める度合い(スプリント・風よけ・アイテムの思い切り)
    // 見た目: kit = ジャージとヘルメット、acc = グローブとシューズ、frame = フレームの色、h = 身長(m)、wt = 体の横幅(がっしり > 1 > 細め)
    { name: "アオイ", acc: 0xffffff, frame: 0x0b6f64, kit: 0x18c6b0, css: "#18c6b0", pw: 1.02, react: 0.17, aggr: 0.8, bike: "aero", h: 1.77, wt: 0.98 },
    { name: "ツムギ", acc: 0xffd23d, frame: 0x2a1840, kit: 0xb34dff, css: "#b34dff", pw: 0.99, react: 0.36, aggr: 0.5, bike: "crit", h: 1.62, wt: 0.93 },
    { name: "コマチ", acc: 0x1c1c1c, frame: 0x1c1c1c, kit: 0xffd23d, css: "#ffd23d", pw: 1.0, react: 0.27, aggr: 0.65, bike: "all", h: 1.68, wt: 0.97 },
    { name: "ミナト", acc: 0xff5a5a, frame: 0xdfe8ff, kit: 0x2f7bff, css: "#2f7bff", pw: 0.98, react: 0.44, aggr: 0.4, bike: "heavy", h: 1.86, wt: 1.08 },
    { name: "カエデ", acc: 0x2a2a2a, frame: 0x3a2214, kit: 0xff6a3d, css: "#ff6a3d", pw: 1.03, react: 0.21, aggr: 0.95, bike: "sprint", h: 1.79, wt: 1.05 },
    { name: "ソラ", acc: 0xffffff, frame: 0x173a1e, kit: 0x9be03a, css: "#9be03a", pw: 0.97, react: 0.52, aggr: 0.3, bike: "all", h: 1.71, wt: 0.95 },
  ];
  // ライバル(赤)とアシスト列車(白と黄)の見た目
  const RIVAL_LOOK = { bike: "aero", kit: 0xe2283c, acc: 0xffffff, frame: 0xb3122a, h: 1.8, wt: 1.03 };
  const TOW_LOOK = { bike: "aero", kit: 0xffc83d, acc: 0xffffff, frame: 0xf4f6fa, h: 1.75, wt: 1 };
  // 強さ(はじめの画面で選ぶ。端末に覚える)。pw: こぐ力の基準(W。自分は こぐ=270W・スプリント=620W で、同じ式で走る)。
  // 集団がばらけすぎないようにする加減(ペース合わせ): 選手ごとに「自分(プレイヤー)から何m前・後ろにいたいか」(tg: いちばん強い選手〜いちばん弱い選手)があり、
  //   そこより前に出たら、こぐ力を抜く(down: 最大でどれだけ)。遅れたら、少しだけ上げる(up)。走りの式は全員同じで、変えるのは こぐ力 だけ。
  //   やさしい = ほとんどの選手が自分の後ろ、ふつう = 自分が集団のまん中、つよい = 強い選手はどんどん前へ行き、あまり待たない
  //   いたい場所より前にいる選手は、速さの上限も、自分の速さ(いまの速さと、最近8秒のならし vRef の、速い方)に合わせる:
  //   いたい場所で 自分の速さ × lead、そこから 60m 前に出ると × (lead − fall)。ダッシュ(アイテム・スリップストリーム・ブーストレーン)も、この上限まで。
  //   だから、自分が転んでも何百mも離されない。いたい場所より後ろの選手は、上限なしで(こぐ力を up まで上げて)追いついてくる
  // spr: スプリントの思い切り、wait: アイテムを使うまでの間の長さ、err: 角で入りすぎる割合、
  // car: 車を見落とす割合(見落とした車には、よけずにぶつかる)、save: 見えている車にぶつかりそうなとき、落車せずに持ちこたえる割合、
  // shv: 肩で押し合ったときに、ほかの選手のスタミナが減る割合(小さいほど押し合いに強い。自分の減り方は、どの強さでも同じ)
  // 測った最終順位(補助なしで、こぎ続け・車をよけ・宝箱を取って使い・スプリントもするボット、全コース 10.3km を各10回):
  //   やさしい 平均1.8位(10回とも表彰台)、ふつう 4.4位、つよい 5.6位(表彰台0回)。補助ありで こぐだけ(押し合いが多い)のボットでも、つよいは 4.0位(5回)。
  //   数を変えたら、Race._diff で強さを変えて測り直す(Race._diff は、いたい場所 tg も、その強さのものにする)
  const DIFFS = {
    easy: { name: "やさしい", k: 0.93, tg: [5, -70], down: 0.6, up: 0.1, lead: 1.03, fall: 0.25, spr: 0.45, wait: 1.7, err: 0.06, car: 0.018, save: 0.2, shv: 1, dme: 0.4, hzm: 0.08 },
    normal: { name: "ふつう", k: 0.99, tg: [36, -40], down: 0.5, up: 0.25, lead: 1.07, fall: 0.2, spr: 0.8, wait: 1, err: 0.035, car: 0.009, save: 0.5, shv: 1, dme: 0.55, hzm: 0.05 },
    hard: { name: "つよい", k: 1.07, tg: [60, -20], down: 0.3, up: 0.5, lead: 1.1, fall: 0.15, spr: 1.1, wait: 0.7, err: 0.015, car: 0.0012, save: 0.9, shv: 0.6, dme: 0.8, hzm: 0.025 },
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
  // アイテムのアイコン(このアプリのオリジナルの絵)。ひと目で分かるように: 太い黒いふち・明るい色・上からのつやの光(立体に見える)。64×64
  // g: [上の色, 下の色]。中の id は、アイテムごとに分ける(同じページに何枚あっても混ざらない)
  const OL = "#1b1030";
  const ICO = (k, g, body) =>
    `<svg viewBox="0 0 64 64" width="100%" height="100%" fill="none" stroke-linecap="round" stroke-linejoin="round"><defs>` +
    `<linearGradient id="ri-${k}a" gradientUnits="userSpaceOnUse" x1="0" y1="6" x2="0" y2="58"><stop offset="0" stop-color="${g[0]}"/><stop offset="1" stop-color="${g[1]}"/></linearGradient>` +
    `<linearGradient id="ri-${k}g" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#fff" stop-opacity=".95"/><stop offset="1" stop-color="#fff" stop-opacity="0"/></linearGradient>` +
    `</defs>${body.replace(/§a/g, `url(#ri-${k}a)`).replace(/§g/g, `url(#ri-${k}g)`)}</svg>`;
  // 太い線(黒いふち → 色 → 細い光)
  const FAT = (d, w = 6) => `<path d="${d}" stroke="${OL}" stroke-width="${w + 5}"/><path d="${d}" stroke="§a" stroke-width="${w}"/><path d="${d}" stroke="#fff" stroke-opacity=".55" stroke-width="${Math.max(1.4, w / 3.5)}" transform="translate(-0.8 -1.2)"/>`;
  // ふちどりした面
  const FILL = (d, fill = "§a", w = 3.4) => `<path d="${d}" fill="${fill}" stroke="${OL}" stroke-width="${w}"/>`;
  const ICONS = {
    // 追い風: 先が丸まった3本の風(水色)と、飛ばされる葉っぱ
    wind: ICO("wind", ["#d4fbff", "#16a6e0"], FAT("M7 21H33a8 8 0 1 0-8-8") + FAT("M7 33H45a8 8 0 1 1-8 8") + FAT("M7 45H25") + FILL("M44 55c5-9 12-11 16-8c-4 7-10 10-16 8z", "#7dff8a", 3) + `<path d="M46 54l10-6" stroke="${OL}" stroke-width="1.8"/>`),
    // エナジージェル: 切り口のある袋(オレンジ)に、黄色の稲妻
    gel: ICO("gel", ["#ffe08a", "#ff6a12"], FILL("M17 12h30l-3 7v29a9 9 0 0 1-9 9h-6a9 9 0 0 1-9-9V19z") + FILL("M22 12l3-6h14l3 6z", "#fff6e0", 3) + `<path d="M31 6v6" stroke="${OL}" stroke-width="2"/>` + FILL("M35 21l-10 15h8l-4 14 13-18h-8l5-11z", "#fff35a", 3) + `<ellipse cx="23" cy="27" rx="3.2" ry="9" fill="§g" opacity=".85"/>`),
    // スリップストリーム: 前の人の後ろにできる、空気のすき間(しずく形・紫)に、白い ≫
    draft: ICO("draft", ["#f0d4ff", "#8a34ff"], FILL("M6 32C8 17 30 11 58 32C30 53 8 47 6 32z") + `<path d="M20 23l9 9-9 9M32 23l9 9-9 9" stroke="${OL}" stroke-width="9"/><path d="M20 23l9 9-9 9M32 23l9 9-9 9" stroke="#fff" stroke-width="4.5"/>` + `<ellipse cx="22" cy="21" rx="11" ry="4" fill="§g" opacity=".8"/>`),
    // 水しぶきボトル: 自転車の補給ボトル(青)と、飛びちる水
    splash: ICO("splash", ["#b8eeff", "#1680e0"], FILL("M21 19h22v32a7 7 0 0 1-7 7h-8a7 7 0 0 1-7-7z") + FILL("M23 11h18v8H23z", "#f4f7fb", 3) + FILL("M29 4h6v7h-6z", "#ff5a7a", 2.6) + `<path d="M22 31h20M22 37h20" stroke="${OL}" stroke-width="2" opacity=".55"/>` + `<rect x="24.5" y="21" width="4" height="30" rx="2" fill="§g" opacity=".9"/>` + FILL("M53 15c3 4 4 6 4 8a4 4 0 0 1-8 0c0-2 1-4 4-8z", "#bff3ff", 2.6) + FILL("M10 24c2.4 3 3 4.6 3 6a3 3 0 0 1-6 0c0-1.4.6-3 3-6z", "#bff3ff", 2.4) + FILL("M54 34c2 2.6 2.6 4 2.6 5.2a2.6 2.6 0 0 1-5.2 0c0-1.2.6-2.6 2.6-5.2z", "#bff3ff", 2.2)),
    // 紙吹雪コーン: しまのとんがり(ピンク)から、紙吹雪が飛び出す
    cone: ICO("cone", ["#ffb0d8", "#e01e78"], FILL("M8 57L22 21l21 21z") + `<path d="M13.5 43l14 14M18 32l18 18" stroke="#ffe14a" stroke-width="4.5"/>` + FILL("M27 15l5-2 2 5-5 2z", "#ffe14a", 2.4) + FILL("M42 10l5 1-1 5-5-1z", "#5ef0ff", 2.4) + FILL("M50 24l5 2-2 5-5-2z", "#7dff8a", 2.4) + `<circle cx="37" cy="21" r="3" fill="#fff" stroke="${OL}" stroke-width="2.4"/><circle cx="55" cy="13" r="2.6" fill="#ffe14a" stroke="${OL}" stroke-width="2.2"/><circle cx="46" cy="32" r="2.6" fill="#ff6ad5" stroke="${OL}" stroke-width="2.2"/>` + `<path d="M31 9l-1-5M52 38l5 2M38 4l1 3" stroke="${OL}" stroke-width="2.6"/>`),
    // ウインドベスト: 前あきのベスト(緑)と、守りのきらめき
    vest: ICO("vest", ["#c8ffe0", "#14b85c"], FILL("M19 7l13 11 13-11 10 7-4 14v24a4 4 0 0 1-4 4H17a4 4 0 0 1-4-4V28L9 14z") + `<path d="M32 18v38" stroke="${OL}" stroke-width="3"/><path d="M32 22v4M32 31v4M32 40v4M32 49v4" stroke="#fff" stroke-width="2"/>` + `<path d="M16 17l6 5" stroke="#fff" stroke-opacity=".8" stroke-width="3"/>` + FILL("M51 33l2.5 6.5L60 42l-6.5 2.5L51 51l-2.5-6.5L42 42l6.5-2.5z", "#fffbe0", 2.4)),
    // アシスト列車: 先頭を引く金色の自転車と、後ろに続く2台(列で走る)
    train: ICO("train", ["#fff6b0", "#ffa800"],
      `<g opacity=".55"><circle cx="9" cy="44" r="5" stroke="${OL}" stroke-width="5"/><circle cx="9" cy="44" r="5" stroke="#ffd23d" stroke-width="2.4"/><circle cx="20" cy="33" r="5" stroke="${OL}" stroke-width="5"/><circle cx="20" cy="33" r="5" stroke="#ffd23d" stroke-width="2.4"/></g>` +
      `<circle cx="27" cy="46" r="9" stroke="${OL}" stroke-width="9"/><circle cx="27" cy="46" r="9" stroke="§a" stroke-width="4.5"/><circle cx="51" cy="46" r="9" stroke="${OL}" stroke-width="9"/><circle cx="51" cy="46" r="9" stroke="§a" stroke-width="4.5"/>` +
      FAT("M27 46l9-15h12l3 15M36 31l-2-6h-5M48 31l2-7h6", 4) + FILL("M5 15h17M2 23h13", OL, 0) + `<path d="M4 16h16M2 24h12" stroke="#fff" stroke-width="3.4"/>` + `<circle cx="40" cy="15" r="7" fill="§a" stroke="${OL}" stroke-width="3"/><path d="M34 14h12" stroke="${OL}" stroke-width="3"/>`),
    // 峠おろし: 雪をかぶった山(緑)と、山から吹きおろす強い風
    jet: ICO("jet", ["#b8ffd0", "#1c9a5c"], FILL("M3 57L24 19l9 13 8-9 20 34z") + FILL("M24 19l6 9-3-1-3 4-3-4-3 1z", "#ffffff", 2.6) + `<path d="M5 12C22 7 38 18 46 30" stroke="${OL}" stroke-width="11"/><path d="M5 12C22 7 38 18 46 30" stroke="#5ef0ff" stroke-width="6"/>` + FILL("M50 22l3 15-14-6z", "#5ef0ff", 3) + `<path d="M6 11C16 8 26 10 32 14" stroke="#fff" stroke-width="2" stroke-opacity=".8"/>`),
    // 逆風: 前の人たちへ向かい風を吹きつける、重たい雲(青紫)
    head: ICO("head", ["#e8ecff", "#6f7cff"], FILL("M14 33a10 10 0 0 1 9-13a13 13 0 0 1 24 1a9 9 0 0 1 4 17H20a7 7 0 0 1-6-5z") + `<ellipse cx="27" cy="23" rx="8" ry="3.4" fill="§g" opacity=".9"/>` + FAT("M58 46H18M58 55H30", 4.5) + FILL("M22 41l-10 5 10 5z", "#9fb0ff", 2.8) + FILL("M34 50l-10 5 10 5z", "#9fb0ff", 2.8) + `<path d="M40 30l-3 4 3 1-2 4" stroke="#ffe14a" stroke-width="3"/>`),
    // あべこべミラー: 金の柄の手鏡(紫)。鏡の中に、入れかわる左右の矢じるし
    mir: ICO("mir", ["#f6eeff", "#8f5cff"], FILL("M27 40L19 57a3.2 3.2 0 0 0 5.6 2.6L35 44z", "#ffcf5a", 3) + `<circle cx="37" cy="25" r="20" fill="§a" stroke="${OL}" stroke-width="3.4"/><circle cx="37" cy="25" r="13.5" fill="#e8f7ff" stroke="${OL}" stroke-width="2.4"/>` + `<path d="M29 21h15M40 17l4 4-4 4M45 30H30M34 26l-4 4 4 4" stroke="#7a3cff" stroke-width="3"/>` + `<ellipse cx="30" cy="15" rx="6" ry="2.6" fill="§g" opacity=".9"/>`),
    // あつあつ焼きいも: 皮の赤い焼きいも(切り口が黄色)と、立ちのぼる湯気
    imo: ICO("imo", ["#ff9cbc", "#a8204f"], `<path d="M20 19c-3-3 3-5 0-9M31 17c-3-3 3-5 0-9M42 19c-3-3 3-5 0-9" stroke="${OL}" stroke-width="5"/><path d="M20 19c-3-3 3-5 0-9M31 17c-3-3 3-5 0-9M42 19c-3-3 3-5 0-9" stroke="#fff" stroke-width="2.4"/>` + FILL("M6 41c0-10 15-19 31-19c12 0 19 5 19 11c0 9-14 18-30 18C14 51 6 47 6 41z") + FILL("M49 25c6 2 9 6 8 10s-6 7-11 6c-3-5-2-12 3-16z", "#ffd84a", 3) + `<path d="M19 33c3 2 3 7 0 10M30 29c3 3 3 9 0 13" stroke="${OL}" stroke-width="2" opacity=".45"/>` + `<ellipse cx="22" cy="32" rx="7" ry="2.4" fill="§g" opacity=".85"/>`),
    // おみくじ: 赤い六角の箱から棒が1本。金のきらめき
    kuji: ICO("kuji", ["#ffb3a6", "#d41f2c"], `<g transform="rotate(-12 32 38)">` + FILL("M29 4h6v20h-6z", "#ffe7a8", 2.6) + FILL("M29 4h6v5h-6z", "#ff4d5a", 2.2) + FILL("M14 25l9-5h18l9 5v27l-9 5H23l-9-5z") + `<path d="M23 20v37M41 20v37" stroke="${OL}" stroke-width="2.2" opacity=".5"/>` + FILL("M23 32h18v14H23z", "#fff8e8", 2.4) + `<path d="M28 36.5h8M28 41.5h8" stroke="#d41f2c" stroke-width="2.6"/><ellipse cx="18.5" cy="36" rx="2.2" ry="9" fill="§g" opacity=".8"/></g>` + FILL("M53 8l2.4 6 6 2.4-6 2.4L53 25l-2.4-6.2-6-2.4 6-2.4z", "#ffe14a", 2.4)),
    // でかふうせん: 大きな丸いふうせん(ピンク)と、うしろへ流れる風
    bal: ICO("bal", ["#ffc8e4", "#ff2d7a"], `<path d="M32 55c-5 3 5 5 0 8" stroke="${OL}" stroke-width="2.4"/>` + FILL("M32 4c12 0 21 9 21 21c0 13-10 22-21 26C21 47 11 38 11 25C11 13 20 4 32 4z") + FILL("M28.5 50h7l-3.5 5.5z", "§a", 2.4) + `<ellipse cx="23" cy="17" rx="4.5" ry="8" fill="§g" opacity=".9" transform="rotate(28 23 17)"/>` + `<path d="M55 30h7M53 39h8" stroke="${OL}" stroke-width="5"/><path d="M55 30h7M53 39h8" stroke="#fff" stroke-width="2.2"/>`),
    // やまびこベル: 金のベルと、両側へ返る音の波
    bell: ICO("bell", ["#fff3a0", "#ee9a00"], `<path d="M9 18c-5 7-5 15 0 22M55 18c5 7 5 15 0 22" stroke="${OL}" stroke-width="5.5"/><path d="M9 18c-5 7-5 15 0 22M55 18c5 7 5 15 0 22" stroke="#fff" stroke-width="2.4"/>` + FILL("M29 4h6v6h-6z", "§a", 2.4) + FILL("M32 9c-9 0-14 7-14 16v9l-5 8h38l-5-8v-9c0-9-5-16-14-16z") + FILL("M12 42h40v5H12z", "§a", 2.8) + `<circle cx="32" cy="52" r="4.2" fill="#ffe14a" stroke="${OL}" stroke-width="2.6"/><ellipse cx="26" cy="22" rx="3" ry="8" fill="§g" opacity=".9"/>`),
    // ねずみ花火: うずまきの花火(赤〜黄)と、はじける火花
    fire: ICO("fire", ["#ffe36a", "#ff3d2e"], FAT("M29 32a3 3 0 1 1 6 0a7 7 0 1 1-14 0a11 11 0 1 1 22 0a15 15 0 1 1-30 0", 4.2) + `<path d="M9 39l-5 6M13 44l-2 8M6 31H1" stroke="${OL}" stroke-width="5"/><path d="M9 39l-5 6M13 44l-2 8M6 31H1" stroke="#ffe14a" stroke-width="2.4"/>` + FILL("M54 6l2 5 5 2-5 2-2 5-2-5-5-2 5-2z", "#fff35a", 2.2) + FILL("M57 44l1.6 4 4 1.6-4 1.6-1.6 4-1.6-4-4-1.6 4-1.6z", "#ff9a3d", 2)),
  };
  const ITEMS = {
    wind: { name: "追い風", note: "3秒ダッシュ", col: "#7fe0ff", ic: ICONS.wind },
    gel: { name: "エナジージェル", note: "スタミナ満タン+小ダッシュ", col: "#ffb84d", ic: ICONS.gel },
    draft: { name: "スリップストリーム", note: "前の選手へ吸い寄せ→飛び出し", col: "#c58bff", ic: ICONS.draft },
    splash: { name: "水しぶきボトル", note: "前の選手に投げる(ふらつく)", col: "#4dc3ff", ic: ICONS.splash },
    cone: { name: "紙吹雪コーン", note: "後ろに置く(当たると減速)", col: "#ff5fa8", ic: ICONS.cone },
    vest: { name: "ウインドベスト", note: "1回だけ攻撃・衝突を防ぐ", col: "#7dffb0", ic: ICONS.vest },
    // 2026-12-06 追加(トリッキーなもの)。名前・決まり・絵は、このアプリのオリジナル
    mir: { name: "あべこべミラー", note: "前の選手の ←→ を3.5秒 逆にする", col: "#c9a8ff", ic: ICONS.mir },
    imo: { name: "あつあつ焼きいも", note: "前の選手に投げる。ぶつかると渡せる。7秒で あちち!", col: "#ff9a4d", ic: ICONS.imo },
    kuji: { name: "おみくじ", note: "大吉〜凶の運だめし(吉はもう1回アイテム)", col: "#ff6a6a", ic: ICONS.kuji },
    bal: { name: "でかふうせん", note: "前の選手に付ける(空気の抵抗が大きくなる。後ろの人の風よけにもなる)", col: "#ff7ac8", ic: ICONS.bal },
    bell: { name: "やまびこベル", note: "投げられた物を1回、投げた人へはね返す", col: "#ffd84a", ic: ICONS.bell },
    fire: { name: "ねずみ花火", note: "後ろへ走って、後ろの選手を追いかける", col: "#ff8a3d", ic: ICONS.fire },
    // 一発逆転のアイテム(big)。3位より下で、先頭との差が大きいほど出やすい(choose)。1位・2位には出ない
    train: { name: "アシスト列車", note: "チームの列が前へ運ぶ(差が大きいほど長い。その間は落車しない)", col: "#ffd23d", big: true, ic: ICONS.train },
    jet: { name: "峠おろし", note: "8秒の強い追い風", col: "#7dffb0", big: true, ic: ICONS.jet },
    head: { name: "逆風", note: "前の全員に向かい風(前にいる人ほど強い)", col: "#9fb4ff", big: true, ic: ICONS.head },
  };
  const KEYS = Object.keys(ITEMS), BIGK = KEYS.filter((k) => ITEMS[k].big), SMALLK = KEYS.filter((k) => !ITEMS[k].big);
  // 先頭との差(m)。自分が先頭なら 0
  const gapLead = (r) => {
    let g = 0;
    for (const o of R) if (o !== r && !o.dnf) g = Math.max(g, (o.done ? C.routeLen() : o.along) - r.along);
    return g;
  };

  // ---------- 状態 ----------
  let R = []; // 走る人: [0]=自分, [1]=ライバル, [2..]=ほかの選手
  let rows = [], pads = [], cones = [], shots = [], bends = [], fires = [], steams = [], fx2 = [];
  let rollT = 0, rollPick = null, rollIx = 0, rollBig = false;
  let input = { l: 0, r: 0, tl: 0, tr: 0, gx: 0, d: 0, lastT: -99 };
  let draftT = 0, draftCD = 0, draftOn = false, padFlash = 0, hitFlash = 0, kickFov = 0, kickA = 0, passCD = 0, bumpCD = 0;
  let rank = 8, rankShown = 0, hudT = 0, started = false, lastRank = 8;
  let autoMe = false, driftFx = 0, lastKm = false, GRIP = 14, rumT = 0, sqT = 0, emitAcc = 0;
  const FREE_GRIP = 1.1; // 自由に走る自分の横のグリップ(GRIP の何倍か)
  // スタート: cdT = GO までの秒(4→0)。GO のあと0.3秒以内に こぐ を押し始めるとスタートダッシュ
  let cdT = 0, goAt = null, holdAt = 0, nMake = 0, pedPrev = false, pedAt = null, grid = [0, 0], shakeT = 0, shK = 0, shP = 0, arch = null;
  let seed = 7, rig = null; // rig: 試験用に、次のルーレットの結果を決めておく
  const dbg = []; // 試験用: コース復帰の記録(いつ・どこで・なぜ)
  const rnd = () => ((seed = (seed * 16807) % 2147483647) / 2147483647);
  // 3Dの物(作るのは start のときだけ)
  let G = null;

  function mkRacer(kind, name, css) {
    return { kind, name, css, along: 0, v: 0, side: 0, sideV: 0, tSide: 0, base: 0.2, lineT: 0, lo: -0.55, hi: 2.4, item: null, useT: 0, shieldT: 0, wobT: 0, boostT: 0, magT: 0, mag: null, done: false, ft: 0, b: null, cvT: 0, cv: 99, dodgeT: 0, dodge: 0, carNear: false, lean: 0, pw: 1, react: 0.25, aggr: 0.6, st: 1, sprOn: false, sprT: 0, sprCD: 0, go: false, draftT: 0, draftCD: 0, drafting: false, holdT: 0, passDir: 0, bk: perfOf([3, 3, 3, 3, 3]), bike: "all", pwK: 1, P: 0, kr: 0, krT: 0, stRate: 0, pos: 0, posK: 0, posT: 0, under: 0, warn: 0, eR: 3, crash: null, invT: 0, dropT: 0, shoveT: 0, stumT: 0, mist: 1, towT: 0, towT0: 0, jetT: 0, headT: 0, headK: 0, slickT: 0, tailT: 0, windT: 0, windDir: 0, wkT: 0, pA: null, train: 0, gi: 0, zoneG: null, curbT: 0, curbS: 0, inC: false, shCD: 0, duelT: 0, duelHit: 0, loseT: 0, hitT: 0, pushV: 0, touch: null, leanT: 0, leanCD: 3, leanO: null, tgt: 0, eT: 0, rescCD: 0, W: 4, nCar: 0, nOut: 0, drift: false, driftT: 0, hitCD: 0, sprNow: false, armA: false, armB: false, prevRel: null, shadow: true, vis: true, ix: 0, revT: 0, revJ: 0, revS: 0, imoT: 0, imoBy: null, imoFrom: null, imoSafe: 0, balT: 0, balD: false, bellT: 0, dgT: 0, dgOk: false, gut: GUT0, hearts: HEART0, dnf: false, dnfAt: 0, nKO: 0, nDown: 0, lastBy: null, lastByT: -99, cmb: 0, cmbT: 0, wetT: 0, hotT: 0, gustT: 0, gutLag: GUT0, gutHold: 0, dragT: 0, fogT: 0, tagSig: "" };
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
    // 異世界のコース(js/world.js): 区間(テーマ)と、置く仕掛けは、ワールドが決める。実際の街なら null
    WR = C.world ? C.world() : null;
    if (WR) Object.assign(THEMES, WR.themes);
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
      cpuModel(r.b, Object.assign({ shoe: d.acc }, d), () => R.includes(r));
    }
    // ライバルも、自分の複製(同じ服)ではなく、ライバルの色と体格の選手に(ページを開いている間は使い続ける)
    if (C.cpuBike && C.rival && !C.rival.cpu) {
      C.rival.noClone = true;
      // (作れなかったときは、これまでどおり自分の複製(赤いフレーム)に)
      cpuModel(C.rival, Object.assign({ shoe: RIVAL_LOOK.acc }, RIVAL_LOOK), () => true, () => (C.rival.noClone = false));
    }
    // アシスト列車の3人の型と服の絵を、先に作っておく(使うときに画面が止まらないように)
    if (C.cpuBike) C.cpuBike(Object.assign({ shoe: TOW_LOOK.acc }, TOW_LOOK)).then((m) => m && m.dispose());
    // 名札にハートを描く(ライバルの名札は city.js の物を使う)
    if (C.rival && C.rival.g) R[1].tag = C.rival.g.children.find((o) => o.isSprite && o.material && o.material.map && o.material.map.image && o.material.map.image.width === 256) || null;
    (gutFlash = 0), (nElim = 0), (dst = { rx: {}, down: {}, cmb: [0, 0, 0, 0, 0], dm: {}, dmMe: 0 }), (tally = { pass: 0, top: 0, hit: 0 }), (aftT = 0), (nFin = 0), (toldRk = 0);
    dK = Math.max(0.9, Math.min(1.6, Math.sqrt(9000 / Math.max(1000, C.routeLen() || 9000))));
    for (const r of R) drawTag(r);
    aim();
    rank = R.length;
    layout();
    findBends();
    layoutGims();
    layoutTheme();
    build3D();
    buildHud();
    hzStart();
    started = false;
  }
  // 落ちてくる物(js/hazard.js): 異世界のコースで、ワールドが区間(hz)を決めているときだけ。物は、レースの入れ物(G.root)の中に作る
  // busy: 落とさない所(ジャンプ台のまわり・宝箱の列・ブーストレーン・区間スプリントの門) / miss: ほかの選手が、落ちる所の しるし を見落とす割合
  function hzStart() {
    if (typeof Hazard === "undefined") return;
    if (!WR || !WR.hz || !WR.hz.length || !G) return void Hazard.stop();
    const busy = (al) =>
      jumpNear(al - 20, al + 40) ||
      rows.some((w) => Math.abs(w.along - al) < 7) ||
      pads.some((p) => al > p.along - 5 && al < p.along + 15) ||
      gims.some((g) => g.type === "sprint" && (Math.abs(g.along - al) < 12 || Math.abs(g.along + g.len - al) < 12));
    Hazard.start({
      C, root: G.root, WR, R: () => R, rnd, out, busy, mulV, snd, pop,
      miss: () => D.hzm || 0.05,
      // 区間に入るときの知らせ(画面の上の大きな文字)。ほかの文字・追い抜きの演出が出ている間は、出さずに待つ(false)
      tell: (title, sub, col) => shoutT <= 0.15 && !secQ && !(typeof Overtake !== "undefined" && Overtake.active()) && (shout(title, sub, col), true),
      hit: (r, kind) => hit(r, kind, null),
      dmg: (r, n, why) => dmg(r, n, null, why),
      mark: (r, mk) => mark(r, mk, null),
      burst: (r, k) => near(r) && burst(r, k),
      shake: (k) => (shakeT = Math.max(shakeT, k)),
      burn: (t) => (burnT = Math.max(burnT, t)),
    });
  }
  // ペース合わせの「いたい場所」: 強い選手(こぐ力と思い切り)から順に、D.tg[0] 〜 D.tg[1]
  function aim() {
    R.slice(1).sort((a, b) => b.pw + b.aggr * 0.05 - (a.pw + a.aggr * 0.05)).forEach((r, i, arr) => (r.tgt = D.tg[0] + ((D.tg[1] - D.tg[0]) * i) / (arr.length - 1)));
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
  // ほかの選手(とライバル)を、自分と同じ作りのモデル(ガレージの3Dのバイクと人体モデル)に入れかえる。
  // 作り終わるまで(作れないときはずっと)は、簡単な形のまま。名札(板)はそのまま使う
  function cpuModel(b, look, still, fail) {
    if (!C || !C.cpuBike) return;
    nMake++; // いま作っている選手のモデルの数(スタートの合図は、できあがってから始める)
    C.cpuBike(look).then((m) => {
      nMake--;
      if (!m) return fail && fail();
      if (!on || !still() || b.cpu) return m.dispose();
      for (const o of b.g.children) if (!o.isSprite) o.visible = false;
      b.g.add(m.obj);
      b.cpu = m;
      b.up = null;
      b.pose = (dc, dw) => m.pose(dc, dw, b);
      b.ownRock = b.ownStand = true;
      const sh = b.shadowOn !== false;
      m.obj.traverse((o) => o.isMesh && (o.castShadow = sh && !o.userData.nsh));
    });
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
    // 一人称の視点で隠した自分の頭を戻す(次のコマで、まだ一人称ならまた隠す)
    fpHead(false);
    fpHands(false);
    fpOn = false;
    fpV = "";
    // 速さのぶれも止める(シティデュエルへ戻ったときに残らないように)
    mbK = 0;
    if (typeof Post !== "undefined" && Post.motion) Post.motion(0);
    // レースで作った物(ほかの選手・宝箱など)は、形と材質も GPU から消す(やり直すたびに増えないように)
    const drop = (g) =>
      g.traverse((o) => {
        if (o.geometry) o.geometry.dispose();
        const ms = o.material ? (Array.isArray(o.material) ? o.material : [o.material]) : [];
        for (const m of ms) m.map && m.map.dispose(), m.dispose();
        if (o.isInstancedMesh) o.dispose();
      });
    // 自分と同じ作りのモデルは、形と材質をほかの選手・次のレースと共用しているので、捨てずに外すだけ
    const unCpu = (b) => b && b.cpu && (b.g.remove(b.cpu.obj), b.cpu.dispose(), (b.cpu = null));
    for (const r of R) if (r.b && r.b.g.parent) unCpu(r.b), r.b.g.parent.remove(r.b.g), drop(r.b.g);
    if (G && G.tow) G.tow.forEach(unCpu);
    if (R[1] && R[1].tag) drawTag(R[1], true); // ライバルの名札は街の物。名前だけに戻す
    R = [];
    // 補給所の係の人は、街の人と形・材質を共用している。その人だけの小物の形だけ捨てる
    if (G && G.staffRoot) G.staffRoot.parent && G.staffRoot.parent.remove(G.staffRoot), dropPpl(G.staffRoot);
    if (typeof Hazard !== "undefined") Hazard.stop(); // 落ちてくる物(形と材質は G.root の中にあるので、下でまとめて捨てる)
    if (G && G.root && G.root.parent) G.root.parent.remove(G.root), drop(G.root);
    G = null;
    lineC = null;
    rstAt = 0;
    Object.assign(GEAR, { f: 1, r: 7, shT: 0, cd: 0, cad: 0 });
    rows = [];
    pads = [];
    cones = [];
    shots = [];
    fires = [];
    steams = [];
    fx2 = [];
    bends = [];
    (gims = []), (loose = []), (zoneHud = null), (mission = null), (missT = 35);
    (secs = []), (deco = []), (dI = 0), (secIx = -1), (xsT = -99), (secQ = null), (shoutT = 0);
    rollT = 0;
    rollPick = null;
    draftT = 0;
    for (const id of ["rc-hud", "rc-prog", "rc-slotw", "rc-list", "rc-gauge", "rc-cd", "rc-shout", "rc-turn", "rc-edgeL", "rc-edgeR", "rc-feed", "rc-off", "rc-zone", "rc-miss", "rc-rst", "rc-optb", "rc-fog"]) {
      const h = document.getElementById(id);
      if (h) h.remove();
    }
    cdT = 0;
    goAt = null;
    arch = null;
    if (typeof document !== "undefined") document.body.classList.remove("rc");
    const row = document.getElementById("rc-row");
    if (row) row.remove();
    // 大きな文字のために かくした表示・下げた知らせを、もとに戻す
    const hud0 = document.getElementById("ct-hud"), pops0 = document.getElementById("ct-pops");
    if (hud0) hud0.classList.remove("rc-sh");
    if (pops0) pops0.style.top = "";
  }
  // カプセルの列(300〜500mごと)とブーストレーン(列と列の間に、ときどき)
  function layout() {
    const L = C.routeLen();
    let a = 170;
    let k = 0;
    while (a < L - 120) {
      // ジャンプ台の手前 40m から、着地の先 25m までには置かない(空中に浮いてしまう)
      const jz = WR && WR.jumps && WR.jumps.find((j) => a > j.k0 - 40 && a < j.l1 + 25);
      if (jz) {
        a = jz.l1 + 25 + rnd() * 30;
        continue;
      }
      const n = 3 + (rnd() < 0.5 ? 1 : 0);
      const caps = [];
      for (let i = 0; i < n; i++) caps.push({ u: (i + 0.5) / n, side: 0, until: -1, x: 0, y: 0, z: 0, ok: false });
      rows.push({ along: a, caps, sideT: -99, posT: -99 });
      const next = a + 300 + rnd() * 200;
      if (k % 2 === 0 || rnd() < 0.4) {
        const pa = a + (next - a) * (0.4 + rnd() * 0.2);
        if (pa < L - 80 && !jumpNear(pa - 60, pa + 35)) pads.push({ along: pa, u: rnd(), side: 0, sideT: -99, posT: -99, pts: [0, 1, 2, 3, 4].map(() => ({ x: 0, y: 0, z: 0, yaw: 0 })), hitBy: new Set() });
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
    if (gims.length) {
      const e = Math.max(worksEdge(r.along + 3), worksEdge(r.along + 9));
      if (e > -0.6) r.lo = Math.min(r.hi - 0.2, Math.max(r.lo, e + 0.45));
    }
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
    // (forceSinglePass: 半透明で両面の物を、three.js は「裏だけ・表だけ」の2回に分けて描き、そのたびに材質を作り直す。足し算で光る物や、色が同じ薄い板は、
    //  1回で描いても見た目が同じなので、1回にする。描く命令が半分になり、毎コマの作り直しもなくなる)
    const beamM = new THREE.MeshBasicMaterial({ color: new THREE.Color(0x9f8bff).convertSRGBToLinear(), toneMapped: false, transparent: true, opacity: 0.3, depthWrite: false, blending: THREE.AdditiveBlending, side: THREE.DoubleSide, forceSinglePass: true });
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
    const stars = new THREE.Points(sGeo, nearCap(new THREE.PointsMaterial({ size: 0.7, map: new THREE.CanvasTexture(scv), vertexColors: true, transparent: true, depthWrite: false, blending: THREE.AdditiveBlending, toneMapped: false }), 3, 0.8, 2));
    stars.frustumCulled = false;
    root.add(stars);
    const wRingG = new THREE.RingGeometry(0.82, 1, 36);
    wRingG.rotateX(-Math.PI / 2);
    const crownG = new THREE.CylinderGeometry(0.62, 0.45, 0.9, 24, 1, true);
    crownG.translate(0, 0.45, 0);
    const waves = [];
    for (let i = 0; i < 4; i++) {
      const wm = new THREE.MeshBasicMaterial({ color: 0xffffff, transparent: true, opacity: 0, depthWrite: false, blending: THREE.AdditiveBlending, side: THREE.DoubleSide, forceSinglePass: true, toneMapped: false });
      const g = new THREE.Group();
      g.add(new THREE.Mesh(wRingG, wm), new THREE.Mesh(crownG, wm));
      g.visible = false;
      root.add(g);
      waves.push({ g, m: wm, t: 9, col: new THREE.Color() });
    }
    // ダッシュ中の光の筋(自分の後ろ): 足もと(タイヤの通った所)に1本と、両手の高さに2本(TRAIL)。
    // 1本は横に5点(外のふち・光のふち・芯・光のふち・外のふち)で、芯だけ明るく、外へ向かって消える。
    // (前は、足もとと肩の高さに幅の広い帯を2本出していた。後ろから追うカメラでは、帯が自分の体と自転車の前に重なり、白くかすんだ四角い箱に見えた)
    const TN = 28, TS = 3, TK = 5, trG = new THREE.BufferGeometry();
    trG.setAttribute("position", new THREE.BufferAttribute(new Float32Array(TN * TS * TK * 3), 3).setUsage(THREE.DynamicDrawUsage));
    trG.setAttribute("color", new THREE.BufferAttribute(new Float32Array(TN * TS * TK * 4), 4).setUsage(THREE.DynamicDrawUsage));
    const tIdx = [];
    for (let s = 0; s < TS; s++)
      for (let i = 0; i < TN - 1; i++)
        for (let c = 0; c < TK - 1; c++) {
          const a = (s * TN + i) * TK + c, b = a + TK;
          tIdx.push(a, a + 1, b, a + 1, b + 1, b);
        }
    trG.setIndex(tIdx);
    const trM = new THREE.Mesh(trG, new THREE.MeshBasicMaterial({ vertexColors: true, transparent: true, depthWrite: false, blending: THREE.AdditiveBlending, side: THREE.DoubleSide, forceSinglePass: true, toneMapped: false }));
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
    // 柱(2本)・足・板の上の細い灯り。異世界のコースは、道の外に地面がない(溶岩への斜面)ので、
    // 道のわきの低い岩の壁の上(高さ WT)に、1本の柱を立てて、板をうしろから支える
    const TOP = BY + BH / 2, WT = 0.46;
    const postG = mergeG([
      ...(WR
        ? [
            new THREE.CylinderGeometry(0.06, 0.08, TOP - WT, 14).translate(0, (TOP + WT) / 2, -0.12),
            new THREE.CylinderGeometry(0.16, 0.2, 0.1, 16).translate(0, WT + 0.05, -0.12),
            new THREE.BoxGeometry(BW * 0.8, 0.09, 0.06).translate(0, BY + 0.2, -0.06),
            new THREE.BoxGeometry(BW * 0.8, 0.09, 0.06).translate(0, BY - 0.2, -0.06),
          ]
        : [
            new THREE.CylinderGeometry(0.045, 0.055, TOP, 10).translate(-BW / 2 + 0.12, TOP / 2, 0),
            new THREE.CylinderGeometry(0.045, 0.055, TOP, 10).translate(BW / 2 - 0.12, TOP / 2, 0),
            new THREE.CylinderGeometry(0.2, 0.26, 0.1, 12).translate(-BW / 2 + 0.12, 0.05, 0),
            new THREE.CylinderGeometry(0.2, 0.26, 0.1, 12).translate(BW / 2 - 0.12, 0.05, 0),
          ]),
      new THREE.BoxGeometry(BW + 0.12, 0.06, 0.12).translate(0, TOP + 0.03, 0),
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
    const gm = buildGims(THREE, root, mergeG, chevG), tm = buildTheme(THREE, root, mergeG), staffRoot = new THREE.Group();
    C.scene.add(staffRoot);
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
    // ---- 2026-12-06 の新しいアイテムの物(形も色も、このアプリのオリジナル) ----
    const V2 = (a) => a.map((p) => new THREE.Vector2(p[0], p[1]));
    const goldM = new THREE.MeshStandardMaterial({ color: 0xffc83d, metalness: 0.8, roughness: 0.25, emissive: 0x6a4000, emissiveIntensity: 0.55, side: THREE.DoubleSide });
    // あべこべミラー(飛ぶ手鏡): 銀の鏡と金のふち
    const mirG = new THREE.CylinderGeometry(0.21, 0.21, 0.025, 22).rotateX(Math.PI / 2), mirRimG = new THREE.TorusGeometry(0.21, 0.035, 8, 26);
    const mirM = new THREE.MeshStandardMaterial({ color: 0xeaf6ff, metalness: 0.95, roughness: 0.08, emissive: 0x7a4cff, emissiveIntensity: 0.6 });
    // 焼きいも: 赤紫の皮と、黄色い切り口(長い向きは x)
    const imoG = new THREE.LatheGeometry(V2([[0, -0.29], [0.07, -0.25], [0.12, -0.16], [0.152, -0.05], [0.15, 0.06], [0.13, 0.14], [0.11, 0.185]]), 14).rotateZ(-Math.PI / 2);
    const imoCutG = new THREE.CircleGeometry(0.11, 14).rotateX(-Math.PI / 2).translate(0, 0.185, 0).rotateZ(-Math.PI / 2);
    const imoM = new THREE.MeshStandardMaterial({ color: 0x6e1b3f, roughness: 0.85, emissive: 0xff5a00, emissiveIntensity: 0.06, side: THREE.DoubleSide });
    const imoCutM = new THREE.MeshBasicMaterial({ color: 0xffd23d, side: THREE.DoubleSide });
    // でかふうせん: 少したてに長い玉と結び目。ひもは細い円柱を、2点の間にのばす
    const balG = new THREE.SphereGeometry(0.62, 22, 16).scale(1, 1.16, 1), knotG = new THREE.ConeGeometry(0.07, 0.15, 8).translate(0, -0.79, 0);
    const balM = new THREE.MeshStandardMaterial({ color: 0xff3d8f, roughness: 0.2, metalness: 0.05, emissive: 0x6a0a30, emissiveIntensity: 0.55 });
    const strG = new THREE.CylinderGeometry(0.009, 0.009, 1, 4).translate(0, 0.5, 0), strM = new THREE.MeshBasicMaterial({ color: 0xf4f4f4 });
    // やまびこベル: 金のベル(頭の上でゆれる)と、体のまわりの金の輪
    const bellG = new THREE.LatheGeometry(V2([[0.215, -0.09], [0.21, -0.06], [0.17, -0.02], [0.14, 0.05], [0.13, 0.14], [0.11, 0.23], [0.06, 0.28], [0, 0.295]]), 18);
    const clapG = new THREE.SphereGeometry(0.05, 10, 8).translate(0, -0.08, 0), loopG = new THREE.TorusGeometry(0.045, 0.014, 6, 14).translate(0, 0.33, 0);
    const haloG = new THREE.TorusGeometry(0.62, 0.02, 6, 48).rotateX(Math.PI / 2);
    // あべこべのうず: 頭の上で回る、2本の曲がった矢じるし(紫)
    const th = Math.PI * 0.8, arcG = new THREE.TorusGeometry(0.3, 0.035, 6, 20, th).rotateX(Math.PI / 2);
    const tipG = new THREE.ConeGeometry(0.08, 0.18, 8).applyQuaternion(new THREE.Quaternion().setFromUnitVectors(new THREE.Vector3(0, 1, 0), new THREE.Vector3(-Math.sin(th), 0, Math.cos(th)))).translate(Math.cos(th) * 0.3, 0, Math.sin(th) * 0.3);
    const swirlG = mergeG([arcG, tipG, arcG.clone().rotateY(Math.PI), tipG.clone().rotateY(Math.PI)]);
    const swirlM = new THREE.MeshBasicMaterial({ color: new THREE.Color(0xc39bff).convertSRGBToLinear().multiplyScalar(1.3), toneMapped: false });
    // ねずみ花火: 平たい輪と芯(だいだいと黄色で点滅。まわりに火花の粒)
    const fwG = mergeG([new THREE.TorusGeometry(0.2, 0.07, 6, 18).rotateX(Math.PI / 2), new THREE.SphereGeometry(0.09, 8, 6)]), fwGlowG = new THREE.SphereGeometry(0.5, 14, 10);
    const fwGlowM = new THREE.MeshBasicMaterial({ color: new THREE.Color(0xff7a2a).convertSRGBToLinear(), transparent: true, opacity: 0.42, depthWrite: false, blending: THREE.AdditiveBlending, toneMapped: false });
    const fwA = new THREE.Color(0xff6a2a).convertSRGBToLinear().multiplyScalar(1.5), fwB = new THREE.Color(0xffe14a).convertSRGBToLinear().multiplyScalar(1.4);
    const fwM = new THREE.MeshBasicMaterial({ color: fwA.clone(), toneMapped: false });
    const grp = (...ms) => {
      const g = new THREE.Group();
      g.add(...ms);
      g.visible = false;
      root.add(g);
      return g;
    };
    // 飛んでいく物(種類ごとに4つ)
    const fly = { mir: [], imo: [], bal: [] };
    for (let i = 0; i < 4; i++) {
      fly.mir.push(grp(new THREE.Mesh(mirG, mirM), new THREE.Mesh(mirRimG, goldM)));
      fly.imo.push(grp(new THREE.Mesh(imoG, imoM), new THREE.Mesh(imoCutG, imoCutM)));
      fly.bal.push(grp(new THREE.Mesh(balG, balM), new THREE.Mesh(knotG, balM)));
    }
    // 人ごと(8人分): 持っている焼きいも(残りが少ないほど赤く光るので、材質は1つずつ)・ふうせんとひも・ベルと輪・あべこべのうず
    const imos = [], bals = [], strs = [], bells = [], revs = [];
    for (let i = 0; i < 8; i++) {
      const m = imoM.clone();
      const p = grp(new THREE.Mesh(imoG, m), new THREE.Mesh(imoCutG, imoCutM));
      p.userData.m = m;
      imos.push(p);
      const b = grp(new THREE.Mesh(balG, balM), new THREE.Mesh(knotG, balM));
      b.children[0].castShadow = true;
      bals.push(b);
      const st = new THREE.Mesh(strG, strM);
      st.visible = false;
      root.add(st);
      strs.push(st);
      const bb = new THREE.Group();
      bb.add(new THREE.Mesh(bellG, goldM), new THREE.Mesh(clapG, goldM), new THREE.Mesh(loopG, goldM));
      const hl = new THREE.Mesh(haloG, new THREE.MeshBasicMaterial({ color: new THREE.Color(0xffd84a).convertSRGBToLinear().multiplyScalar(1.4), transparent: true, opacity: 0.55, depthWrite: false, blending: THREE.AdditiveBlending, toneMapped: false }));
      hl.position.y = 1.0;
      const bl = grp(bb, hl);
      Object.assign(bl.userData, { bell: bb, halo: hl });
      bells.push(bl);
      const rv = new THREE.Mesh(swirlG, swirlM);
      rv.visible = false;
      root.add(rv);
      revs.push(rv);
    }
    const fws = [];
    for (let i = 0; i < 6; i++) fws.push(grp(new THREE.Mesh(fwG, fwM), new THREE.Mesh(fwGlowG, fwGlowM)));
    // 水しぶき・紙吹雪の粒(使い回し)
    const NP = 240;
    const pPos = new Float32Array(NP * 3), pCol = new Float32Array(NP * 3);
    for (let i = 0; i < NP; i++) pPos[i * 3 + 1] = -1e5;
    const pGeo = new THREE.BufferGeometry();
    pGeo.setAttribute("position", new THREE.BufferAttribute(pPos, 3).setUsage(THREE.DynamicDrawUsage));
    pGeo.setAttribute("color", new THREE.BufferAttribute(pCol, 3).setUsage(THREE.DynamicDrawUsage));
    // 粒の形: ふちが少しぼやけた丸(前は形を付けずに描いていて、カメラのそばの水しぶきや砂ぼこりが、四角い紙のように見えた)。
    // 丸のぶん見た目が小さくなるので、大きさを少し上げた(0.11 → 0.14)
    const pcv = document.createElement("canvas");
    (pcv.width = 32), (pcv.height = 32);
    {
      const c = pcv.getContext("2d"), gr = c.createRadialGradient(16, 16, 0, 16, 16, 15.5);
      gr.addColorStop(0, "rgba(255,255,255,1)"), gr.addColorStop(0.55, "rgba(255,255,255,.95)"), gr.addColorStop(0.8, "rgba(255,255,255,.45)"), gr.addColorStop(1, "rgba(255,255,255,0)");
      (c.fillStyle = gr), c.fillRect(0, 0, 32, 32);
    }
    const pts = new THREE.Points(pGeo, nearCap(new THREE.PointsMaterial({ size: 0.14, map: new THREE.CanvasTexture(pcv), vertexColors: true, transparent: true, opacity: 0.95, depthWrite: false }), 2.5, 0.5, 1.5));
    pts.frustumCulled = false;
    root.add(pts);
    // ---- レースデュエル ----
    // ガッツのバー: 名札のすぐ下(カメラの方を向く板)。下地・減った分(白)・残り(緑 → 黄 → 赤)の3枚を、8人分ずつ1回で描く
    const gbBg = new THREE.InstancedMesh(dmG, new THREE.MeshBasicMaterial({ color: 0x06080e, transparent: true, opacity: 0.85, depthTest: false, depthWrite: false, toneMapped: false }), 8);
    const gbLag = new THREE.InstancedMesh(dmG, new THREE.MeshBasicMaterial({ color: new THREE.Color(1.5, 1.5, 1.5), transparent: true, opacity: 0.9, depthTest: false, depthWrite: false, toneMapped: false }), 8);
    const gbFill = new THREE.InstancedMesh(dmG, new THREE.MeshBasicMaterial({ color: 0xffffff, transparent: true, depthTest: false, depthWrite: false, toneMapped: false }), 8);
    [gbBg, gbLag, gbFill].forEach((m, i) => ((m.count = 0), (m.frustumCulled = false), m.instanceMatrix.setUsage(THREE.DynamicDrawUsage), (m.renderOrder = 32 + i), root.add(m)));
    for (let i = 0; i < 8; i++) gbFill.setColorAt(i, dmC);
    // 頭の上に浮かぶ文字(ダメージの数・コンボ・反応・しるし)。8枚を使い回す(文字を書き直すのは、出すときだけ)
    const nums = [];
    for (let i = 0; i < 8; i++) {
      const cv = document.createElement("canvas");
      cv.width = 512;
      cv.height = 96;
      const tx = new THREE.CanvasTexture(cv);
      tx.encoding = THREE.sRGBEncoding;
      const sp = new THREE.Sprite(new THREE.SpriteMaterial({ map: tx, transparent: true, depthTest: false, depthWrite: false, toneMapped: false }));
      sp.renderOrder = 40;
      sp.visible = false;
      sp.userData = { cv, tx, t0: -9, r: null, k: 1, w: 1 };
      root.add(sp);
      nums.push(sp);
    }
    // 湯けむり: やわらかい白い玉(1つの湯気に5つ)。4つまで
    const puffCv = document.createElement("canvas");
    puffCv.width = puffCv.height = 64;
    {
      const c = puffCv.getContext("2d"), g = c.createRadialGradient(32, 32, 2, 32, 32, 32);
      g.addColorStop(0, "rgba(255,255,255,0.95)");
      g.addColorStop(0.45, "rgba(255,255,255,0.55)");
      g.addColorStop(1, "rgba(255,255,255,0)");
      c.fillStyle = g;
      c.fillRect(0, 0, 64, 64);
    }
    const puffTx = new THREE.CanvasTexture(puffCv), clouds = [];
    for (let i = 0; i < 4; i++) {
      const m = new THREE.SpriteMaterial({ map: puffTx, color: 0xf4f8ff, transparent: true, opacity: 0, depthWrite: false });
      const ps = [];
      for (let k = 0; k < 5; k++) {
        const sp = new THREE.Sprite(m);
        sp.visible = false;
        sp.userData.o = [rnd() * 2 - 1, rnd() * 2 - 1, rnd()];
        root.add(sp);
        ps.push(sp);
      }
      clouds.push({ m, ps });
    }
    // 風船とばし: 風に持っていかれるふうせん(2つまで)
    const aways = [];
    for (let i = 0; i < 2; i++) aways.push(grp(new THREE.Mesh(balG, balM), new THREE.Mesh(knotG, balM)));
    C.scene.add(root);
    G = {
      root, cBody, cLid, cSeamB, cSeamL, dRoot, dLid, dGear, halo, beam, gear, ring, trM, boardR, boardL, posts, dmBg, dmFill, gm, tm, staffRoot,
      stars, NS, sPos, sCol, sv: new Float32Array(NS * 3), sl: new Float32Array(NS), sAlive: 0, sNext: 0, waves, wNext: 0, TN, TS, TK, th: new Float32Array(TN * 5), thN: 0, chev, strip, conesM, bots, shields, pts, NP, pPos, pCol,
      pv: new Float32Array(NP * 3), pl: new Float32Array(NP), alive: 0, pNext: 0,
      cA: new THREE.Color(0xff2d95).convertSRGBToLinear(), cB: new THREE.Color(0xffd23d).convertSRGBToLinear(),
      m4: new THREE.Matrix4(), q: new THREE.Quaternion(), qB: new THREE.Quaternion(), e: new THREE.Euler(0, 0, 0, "YXZ"), v3: new THREE.Vector3(), s3: new THREE.Vector3(1, 1, 1), col: new THREE.Color(),
      fx: null,
      fly, imos, bals, strs, bells, revs, fws, fwM, fwA, fwB, up: new THREE.Vector3(0, 1, 0), v3b: new THREE.Vector3(),
      gbBg, gbLag, gbFill, nums, nNext: 0, clouds, aways,
    };
  }

  // ---------- コースの仕掛け(レースだけ) ----------
  // 平らで長い区間でも何かが起きるように、120〜220m ごとに1つ置く。形・名前・決まりは、このアプリのオリジナル(本物の自転車レースや街の場面から):
  //  sprint 区間スプリント(150m): 入口と出口に門。入口から出口までの時間を計り、それまでで一番速い人に「区間賞」(アイテム。持っていればスタミナ +30%)
  //  tail   追い風の区間(70m): 空気の抵抗が 35% 減る(みんな速くなる。前を引いても損が小さい)
  //  cross  横風の区間(45m): 横へ流される(下ハン・人の後ろは流されにくい)
  //  works  工事の車線規制(車線が2本ある広い道だけ・36m): 左の端がバリケードでふさがる。手前で右へ出る(車も右へよける)。ぶつかると、ふらついて遅れる
  //  feed   補給所(30m): 道の左の外で、係の人が補給の袋を持って立っている。すぐ横(左の端)を通ると受け取れる(エナジージェル。持っていればスタミナ +40%)
  //  puddle 水たまり: 1.5秒、タイヤがすべりやすい(グリップ ×0.6)
  // ほかに: ミッション(この先で、すぐ前の選手を抜く)・落とし物(落車・被弾・競り負けで、持っていたアイテムがボトルになって道に落ちる。後ろの人が拾える)・
  //  トレイン(3人以上の列の後ろは、空気の抵抗がさらに減り、スリップストリームも早くたまる)
  let gims = [], loose = [], zoneHud = null, mission = null, missT = 35;
  let WR = null; // 異世界のコースを走っているとき: { key, name, secs, themes, gims, jumps }
  // ---------- ジャンプ台(異世界のコース) ----------
  // 橋の切れ目を、発射台で飛びこえる。乗り手の高さは js/world.js が決める(切れ目の所は放物線なので、全員がその線の上を飛ぶ)。
  // ここで決めるのは: 台での加速・空中の速さ・物を置かない範囲・飛んでいる間のカメラ(camFx)
  // jumps: { k0: 台の始まり, a0: 台の先, a1: 着地, l1: 着地の坂の終わり(m), g: その間の、もとの道の坂(%), camRight: 横から見る側 }
  const JUMP_V = 14; // 台の上と空中では、この速さ(約50km/h)までは強く押し出される(遅い人も、向こうまで届く)
  const jumpOf = (al) => {
    if (WR && WR.jumps) for (const j of WR.jumps) if (al >= j.k0 && al <= j.l1) return j;
    return null;
  };
  const jumpNear = (a0, a1) => !!(WR && WR.jumps && WR.jumps.some((j) => a1 > j.k0 && a0 < j.l1));
  const hzOn = () => typeof Hazard !== "undefined" && Hazard.on(); // 落ちてくる物(js/hazard.js)が動いている
  const airAt = (al) => { const j = jumpOf(al); return !!(j && al > j.a0 && al < j.a1); };
  const inAir = (r) => airAt(r.along); // いまいる場所で決める(脱落した選手は ride() を通らないので、r.jz は古いことがある)
  let jumpW = 0, jumpSd = 0; // 飛んでいる間の「横からのカメラ」の強さ(0〜1)と、見る側(+1 右 / -1 左。0 = まだ決めていない)
  const GLEN = { sprint: 150, tail: 70, cross: 45, works: 36, feed: 30, puddle: 0 };
  const GDECK = ["tail", "puddle", "works", "cross", "feed", "puddle", "tail", "sprint", "works", "cross", "puddle", "tail", "feed", "works"];
  const WK_IN = 12, WK_OUT = 5; // 工事: 入口で寄せる長さ・出口で戻す長さ(m)
  function layoutGims() {
    const L = C.routeLen(), bendIn = (a0, a1, ang) => bends.some((b) => b.along > a0 && b.along < a1 && Math.abs(b.ang) > ang);
    // 異世界のコースは、そのワールドの仕掛けだけ(工事・補給所・水たまりは、街のもの)
    const DECK = WR && WR.gims && WR.gims.length ? WR.gims : GDECK;
    let a = 140, k = Math.floor(rnd() * DECK.length), lastFeed = -1e9, lastSprint = -1e9;
    while (a < L - 180) {
      let type = DECK[k++ % DECK.length];
      // ジャンプ台のまわり(手前 40m から、着地の先 20m)には置かない
      const jz = WR && WR.jumps && WR.jumps.find((j) => a + GLEN[type] > j.k0 - 40 && a < j.l1 + 20);
      if (jz) {
        a = jz.l1 + 20 + rnd() * 30;
        continue;
      }
      // 宝箱の列・ブーストレーンと重ならないように、ずらす
      for (const row of rows) if (row.along > a - 22 && row.along < a + GLEN[type] + 12) a = row.along + 24;
      for (const p of pads) if (a > p.along - 16 && a < p.along + 26) a = p.along + 28;
      // 区間スプリントは、きつい角のない 150m だけ(1.4km に1回まで)。補給所は 1.1km に1回まで。工事・風は、きつい角の近くには置かない
      if (type === "sprint" && (a - lastSprint < 1400 || a > L - 450 || bendIn(a - 12, a + 152, 0.55))) type = "tail";
      if (type === "feed" && (a - lastFeed < 1100 || bendIn(a - 20, a + 40, 0.45))) type = bendIn(a - 5, a + GLEN.tail, 1.0) ? "puddle" : "tail";
      if (type === "works" && bendIn(a - WK_IN - 25, a + GLEN.works + 15, 0.45)) type = "puddle";
      if ((type === "tail" || type === "cross") && bendIn(a - 5, a + GLEN[type], 1.0)) type = "puddle";
      if (WR && type === "puddle") {
        // 異世界のコースには水たまりを置かない(きつい角の所は、何も置かずに先へ)
        a += 60;
        continue;
      }
      if (a + GLEN[type] > L - 140) break;
      gims.push({ type, along: a, len: GLEN[type], u: rnd(), dir: rnd() < 0.5 ? -1 : 1, ph: rnd() * 6.28, side: 0, W: 0, lo: -0.3, hi: 2, cut: 0.85, posT: -99, ok: false, pts: [], st: { got: new Set(), fl: [] }, seen: new Map(), obj: null });
      if (type === "sprint") lastSprint = a;
      if (type === "feed") lastFeed = a;
      a += GLEN[type] + 70 + rnd() * 90;
    }
  }
  // 場所を決める(道幅が届いてから。近い間は2秒ごとに決め直す)。工事は、車線が2本ある広い道だけ(狭い道では、水たまりに替える)
  function gimPos(g, s) {
    const rd = C.Roads.ride(g.along);
    if (!rd) return;
    g.posT = s.t;
    const W = (g.W = rd.W), hi = (g.hi = Math.max(0.5, Math.min(W - 1.5, 3.6)));
    if (!g.ok && g.type === "works" && W < 6.4) {
      // 狭い道の工事は、風の区間に替える(きつい角があれば水たまり)
      const ty = g.u < 0.5 ? "cross" : "tail";
      g.type = bends.some((b) => b.along > g.along - 5 && b.along < g.along + GLEN[ty] && Math.abs(b.ang) > 1.0) ? "puddle" : ty;
      g.len = GLEN[g.type];
    }
    g.ok = true;
    g.side = g.lo + g.u * (hi - g.lo);
    const put = (i, al, sd) => {
      const q = C.riderPos(al, sd), pt = g.pts[i] || (g.pts[i] = {});
      (pt.x = q.x), (pt.y = q.y), (pt.z = q.z), (pt.a = al), (pt.s = sd), (pt.yaw = -Math.atan2(q.tz, q.tx)), (pt.tx = q.tx), (pt.tz = q.tz);
      return pt;
    };
    if (g.type === "tail" || g.type === "cross") for (let i = 0; i < 5; i++) put(i, g.along + 4 + (i * (g.len - 8)) / 4, 0.4 + (i % 2) * Math.min(1.6, hi - 0.6));
    else if (g.type === "sprint") {
      (g.eL = -1.5), (g.eR = Math.min(W, 16) - 0.3);
      put(0, g.along, (g.eL + g.eR) / 2), put(1, g.along + g.len, (g.eL + g.eR) / 2);
    } else if (g.type === "works") {
      // バリケード(3mごと)・入口と出口のコーン(ななめに並べる)・入口の矢印板
      let i = 0;
      for (let al = g.along; al <= g.along + g.len + 0.01; al += 3) put(i++, al, g.cut - 0.12);
      g.nPan = i;
      for (let k = 0; k <= 4; k++) put(i++, g.along - WK_IN + (k * WK_IN) / 4.4, -0.9 + ((g.cut + 0.9) * k) / 4.4);
      for (let k = 1; k <= 2; k++) put(i++, g.along + g.len + (k * WK_OUT) / 2.4, g.cut + ((-0.9 - g.cut) * k) / 2.4);
      g.nCone = i - g.nPan;
      put(i++, g.along - WK_IN - 4, -0.35);
    } else if (g.type === "feed") for (let i = 0; i < 4; i++) put(i, g.along + 3 + i * 8, -1.5);
    else put(0, g.along, g.side);
  }
  // 工事の車線規制: その場所で、左の端からどこまでふさがっているか(走る線から右へ何m。ふさがっていなければ -99)。入口と出口は、ななめに寄せる
  function worksEdge(al) {
    for (const g of gims) {
      if (g.along - WK_IN > al) return -99; // gims は along の順
      if (g.type !== "works" || !g.ok || al > g.along + g.len + WK_OUT) continue;
      if (al < g.along) return -0.9 + (g.cut + 0.9) * ((al - (g.along - WK_IN)) / WK_IN);
      if (al <= g.along + g.len) return g.cut;
      return g.cut + (-0.9 - g.cut) * ((al - g.along - g.len) / WK_OUT);
    }
    return -99;
  }
  const nudge = (r, d) => ((r.side += d), r.free && ((r.fx -= r.rtz * d), (r.fz += r.rtx * d)));
  // ジャンプの空中には、物を置かない(宙に浮いて見えるので): 前へ落とす物は 着地の先へ、後ろへ置く物は ふみ切りの手前へ
  const groundAl = (al, fwd) => {
    if (WR && WR.jumps) for (const j of WR.jumps) if (al > j.a0 - 1 && al < j.a1 + 1) return fwd ? j.a1 + 3 + rnd() * 5 : j.a0 - 1.5 - rnd() * 2;
    return al;
  };
  // 落とし物(補給ボトルに入ったアイテム。14秒で消える。落とした本人は 2.5秒は拾えない)
  function spawnLoose(along, side, from, key, fall) {
    const t = C.sim.t;
    let o = loose.find((x) => x.until < t);
    if (!o) {
      if (loose.length < 12) loose.push((o = {}));
      else o = loose.reduce((a, b) => (a.until < b.until ? a : b));
    }
    Object.assign(o, { along: groundAl(Math.max(1, Math.min(C.routeLen() - 2, along)), true), side, from, key, t0: t, until: t + 14, safe: t + 2.5, fall: fall || 0, x: null });
  }
  // 落とす: 持っていたアイテムを、ボトルにして少し前の道へ。落車のときは、持っていなくても半分の割合で(中身は、拾った人の順位で決まる)
  function dropItem(r, crash) {
    const key = r.item;
    if (!key && !(crash && rnd() < 0.5)) return;
    r.item = null;
    spawnLoose(r.along + 2.5 + rnd() * 3 + r.v * 0.25, Math.max(-0.4, Math.min(r.hi, r.side + (rnd() - 0.5) * 1.6)), r, key, 0.55);
    if (isMe(r)) key && pop(`${ITEMS[key].name}を落とした…(後ろの人が拾える)`, "#ff9a8a");
    else if (near(r)) feed(`${r.kind === "rival" ? short(r.name) : r.name} がボトルを落とした(拾える)`, key ? ITEMS[key].col : "#c9b8ff");
  }
  function gimStep(s, dt) {
    const M = R[0], L = C.routeLen(), t = s.t;
    for (const r of R) {
      if (r.slickT > 0) r.slickT -= dt;
      if (r.tailT > 0) r.tailT -= dt;
      if (r.windT > 0) r.windT -= dt;
      if (r.wkT > 0) r.wkT -= dt;
    }
    for (const g of gims) {
      if (g.along > M.along + 420) break;
      if (g.along + g.len < M.along - 500) continue;
      if (!g.ok || (t - g.posT > 2 && Math.abs(g.along - M.along) < 320)) gimPos(g, s);
      if (!g.ok) continue;
      if (g.type === "feed" && !g.st.warned && M.along > g.along - 75) (g.st.warned = true), pop("この先 補給所: 左の端を通ると、補給の袋を受け取れる", "#ffb84d");
      if (g.type === "works" && !g.st.warned && M.along > g.along - WK_IN - 45) (g.st.warned = true), pop("この先 工事: 左の端がふさがっている → 右へ", "#ffb020");
      for (const r of R) {
        if (out(r) || r.crash) continue;
        const d = r.along - g.along, pA = r.pA == null ? r.along : r.pA;
        if (d < -WK_IN - 2 || d > g.len + WK_OUT + 2) continue;
        if (g.type === "sprint") {
          if (pA < g.along && r.along >= g.along) {
            g.seen.set(r, t);
            r.zoneG = g;
            if (isMe(r)) (zoneHud = { g, t0: t }), snd("beep"), pop("区間スプリント! 出口の門までのタイムを競う", "#ffd23d");
          } else if (pA < g.along + g.len && r.along >= g.along + g.len && g.seen.has(r)) {
            const tm = t - g.seen.get(r), best = g.st.best;
            g.seen.delete(r);
            r.zoneG = null;
            const top = !(best <= tm), times = g.st.times || (g.st.times = []), place = 1 + times.filter((x) => x < tm).length;
            times.push(tm);
            let bonus = "";
            if (top) {
              (g.st.best = tm), (g.st.who = r);
              // 区間賞: アイテム(持っていれば、スタミナ +30%)
              if (!r.item && !(isMe(r) && rollT > 0)) (r.item = rnd() < 0.5 ? "wind" : "gel"), (r.useT = 1 + rnd() * 2), (r.holdT = 0), (bonus = ITEMS[r.item].name);
              else addSt(r, 0.3), (bonus = "スタミナ +30%");
            }
            const nm = r.kind === "rival" ? short(r.name) : r.name;
            if (isMe(r)) (zoneHud = null), shout(top ? "区間賞!" : `区間 ${place}位`, `${tm.toFixed(2)}秒` + (top ? `  ごほうび: ${bonus}` : `  トップは ${best.toFixed(2)}秒`), top ? "#ffd23d" : "#7fe0ff"), snd(top ? "rank" : "pass");
            else if (top && near(r)) feed(`${nm} 区間賞 ${tm.toFixed(2)}秒`, r.css), rowFx(r, "⏱");
          }
        } else if (g.type === "tail") {
          if (d < 0 || d > g.len) continue;
          if (isMe(r) && !(r.tailT > 0)) snd("whoosh"), pop("追い風の区間! 空気の抵抗 −35%", "#9dffd0");
          r.tailT = 0.25;
        } else if (g.type === "cross") {
          if (d < 0 || d > g.len) continue;
          // 横風: 下ハン・人の後ろは、流されにくい。強さはゆっくり波うつ
          const w = g.dir * 1.7 * (r.pos ? 0.6 : 1) * (r.drafting ? 0.5 : 1) * (0.75 + 0.25 * Math.sin(t * 2.6 + g.ph)) * Math.min(1, d / 5, (g.len - d) / 5 + 0.2);
          if (isMe(r) && !(r.windT > 0)) snd("whoosh"), pop(`横風! ${g.dir > 0 ? "右" : "左"}へ流される(下ハンだと流されにくい)`, "#cff6ff");
          nudge(r, w * dt);
          r.windT = 0.25;
          r.windDir = g.dir;
        } else if (g.type === "puddle") {
          const pt = g.pts[0];
          if (!pt || Math.abs(r.along - pt.a) > 2.1 || Math.abs(r.side - pt.s) > 1.3) continue;
          if (!(r.slickT > 0.6)) {
            mulV(r, 0.96);
            if (near(r)) burst(r, "splash"), isMe(r) && (snd("splash", 0.6), pop("水たまり! すべる", "#6fd0ff"));
            if (!isMe(r) && r.cv < 60) r.mist = Math.max(r.mist, 1.1); // 角の手前で踏むと、ふくらむ
            mark(r, "wet", null); // 💧ぬれ(🔥・🌀と反応する)
          }
          r.slickT = 1.5;
        } else if (g.type === "works") {
          // バリケード・コーンに当たった: ふらついて遅れ、右へはじかれる(1.2秒に1回まで)。その間も、ふさがった所へは入れない
          const e = worksEdge(r.along);
          if (e > -0.6 && r.side < e + 0.05 && r.side > -1.4) {
            if (r.wkT > 0) nudge(r, e + 0.05 - r.side);
            else {
              r.wkT = 1.2;
              mulV(r, 0.78);
              r.wobT = Math.max(r.wobT, 1);
              nudge(r, e + 0.5 - r.side);
              r.sideV = Math.max(0, r.sideV);
              if (near(r)) burst(r, "spark"), burst(r, "dust");
              if (isMe(r)) (shakeT = 0.45), snd("clank"), pop("バリケードに接触!", "#ffb020");
              else if (near(r)) snd("clank", 0.4), feed(`${r.kind === "rival" ? short(r.name) : r.name} がバリケードに接触`, "#ffb020");
            }
          }
        } else if (g.type === "feed") {
          // 補給所: 係の人のすぐ横(左の端)を通ると、袋を受け取れる(1つの補給所で1回)
          if (g.st.got.has(r) || r.side > -0.05) continue;
          for (let i = 0; i < g.pts.length; i++) {
            const pt = g.pts[i];
            if (Math.abs(r.along - pt.a) > 1.3 || g.st.fl[i] > t) continue;
            g.st.got.add(r);
            g.st.fl[i] = t + 2.5; // 渡した人は、2.5秒で次の袋を持つ
            let what;
            if (!r.item && !(isMe(r) && rollT > 0)) (r.item = "gel"), (r.useT = (0.6 + rnd() * 2) * D.wait), (r.holdT = 0), (what = ITEMS.gel.name);
            else addSt(r, 0.4), (what = "スタミナ +40%");
            // ガッツも 35 もどる(へっているときだけ)
            const heal = r.crash ? 0 : Math.min(35, GUT0 - r.gut);
            if (heal > 0) (r.gut += heal), (r.gutLag = Math.max(r.gutLag, r.gut)), (what += ` ・ ガッツ +${Math.round(heal)}`), isMe(r) || !near(r) || num(r, `ガッツ +${Math.round(heal)}`, "#7dffb0", 0.9);
            if (near(r)) burst(r, "pick");
            if (isMe(r)) snd("feed"), pop(`補給! ${what}`, "#ffb84d");
            break;
          }
        }
      }
    }
    // 落とし物を拾う(持っていない人だけ。逆転アイテムは、出ない順位の人が拾うと、ふつうのアイテムに変わる)
    for (const o of loose) {
      if (o.until < t || t - o.t0 < o.fall) continue;
      for (const r of R) {
        if (out(r) || r.crash || r.item || (isMe(r) && rollT > 0) || (r === o.from && t < o.safe) || Math.abs(r.along - o.along) > 1.1 || Math.abs(r.side - o.side) > 0.8) continue;
        const rk = rankOf(r), gp = gapLead(r);
        r.item = o.key && !(ITEMS[o.key].big && bigP(rk, gp) <= 0) ? o.key : choose(rk, gp);
        (r.useT = (0.6 + rnd() * 2) * D.wait), (r.holdT = 0);
        if (isMe(r)) snd("got"), pop(`ボトルを拾った: ${ITEMS[r.item].name}`, ITEMS[r.item].col);
        if (near(r)) burst(r, "pick");
        o.until = -1;
        break;
      }
    }
    // ミッション: この先(次の角か 280m 先)までに、すぐ前の選手を抜く。成功: 追い風のアイテム(持っていればスタミナ +35%)
    if (!mission) {
      if ((missT -= dt) <= 0 && raceT > 18 && L - M.along > 700 && !M.crash && !M.dnf && cdT <= 0) {
        missT = 6;
        const a = aheadOf(M, 34);
        if (a && a.along - M.along > 5) {
          const b = bends.find((x) => x.along > M.along + 110 && Math.abs(x.ang) > 0.45);
          mission = { r: a, end: Math.min(M.along + 300, b ? b.along : M.along + 280), corner: !!(b && b.along < M.along + 300) };
          snd("beep");
          feed(`${a.kind === "rival" ? short(a.name) : a.name}:「${["ここは ゆずらない!", "ついてこられるかな", "前は わたさないよ"][Math.floor(rnd() * 3)]}」`, a.css);
        }
      }
    } else {
      const a = mission.r;
      if (M.along > a.along + 0.5) {
        let bonus = "スタミナ +35%";
        if (!M.item && rollT <= 0) (M.item = "wind"), (bonus = ITEMS.wind.name);
        else addSt(M, 0.35);
        shout("ミッション成功!", `ごほうび: ${bonus}`, "#7dffb0");
        snd("rank");
        (mission = null), (missT = 45 + rnd() * 25);
      } else if (a.dnf || M.dnf) (mission = null), (missT = 25);
      else if (M.along >= mission.end || a.done || L - M.along < 300) pop("ミッション失敗…", "#ff9a8a"), (mission = null), (missT = 30 + rnd() * 20);
    }
    if (zoneHud && (M.along > zoneHud.g.along + zoneHud.g.len + 6 || M.along < zoneHud.g.along - 6 || M.crash)) zoneHud = null;
    for (const r of R) r.pA = r.along;
  }

  // ---------- 仕掛けの形(はじめに1回だけ作る。同じ形は、まとめて1回で描く) ----------
  function buildGims(THREE, root, mergeG, chevG) {
    const inst = (geo, mat, n, shadow) => {
      const m = new THREE.InstancedMesh(geo, mat, n);
      (m.count = 0), (m.frustumCulled = false), m.instanceMatrix.setUsage(THREE.DynamicDrawUsage), (m.castShadow = !!shadow), root.add(m);
      return m;
    };
    const lin = (hex, k) => new THREE.Color(hex).convertSRGBToLinear().multiplyScalar(k || 1);
    const glow = (hex, k, op) => new THREE.MeshBasicMaterial({ color: lin(hex, k), toneMapped: false, transparent: op != null, opacity: op == null ? 1 : op, depthWrite: op == null, blending: op == null ? THREE.NormalBlending : THREE.AdditiveBlending, side: THREE.DoubleSide, forceSinglePass: true });
    const canvasTex = (w, h, draw, rep) => {
      const cv = document.createElement("canvas");
      (cv.width = w), (cv.height = h);
      draw(cv.getContext("2d"), w, h);
      const tx = new THREE.CanvasTexture(cv);
      (tx.encoding = THREE.sRGBEncoding), (tx.anisotropy = 4);
      if (rep) (tx.wrapS = THREE.RepeatWrapping), tx.repeat.set(rep, 1);
      return tx;
    };
    const steel = new THREE.MeshStandardMaterial({ color: 0x2a2f3a, roughness: 0.42, metalness: 0.75 });
    const gm = { steel }, cW = new THREE.Color(1, 1, 1);
    // 風の筋(流れる白い線)・路面の矢じるし(色は区間ごと)。
    // 筋は、カメラのそばを通るとき 太い白い帯になって画面をふさぐので、4m より近い所は画面の上の太さを止めて、2.5m → 1m で消す(遠くの見え方は そのまま)
    gm.streak = inst(new THREE.PlaneGeometry(1, 0.07), nearThin(new THREE.MeshBasicMaterial({ color: 0xffffff, toneMapped: false, transparent: true, opacity: 0.8, depthWrite: false, side: THREE.DoubleSide, forceSinglePass: true }), 4, 1, 2.5), 80);
    for (let i = 0; i < 80; i++) gm.streak.setColorAt(i, cW);
    // 区間の入口の看板(左の道ばた。柱つき): 追い風区間(緑)・横風注意(黄と黒)
    const signTex = (txt, bg, fg) =>
      canvasTex(256, 128, (c, w, h) => {
        c.fillStyle = bg;
        c.fillRect(0, 0, w, h);
        (c.strokeStyle = fg), (c.lineWidth = 8), c.strokeRect(8, 8, w - 16, h - 16);
        c.fillStyle = fg;
        c.font = "900 50px system-ui, sans-serif";
        (c.textAlign = "center"), (c.textBaseline = "middle");
        c.fillText(txt, w / 2, h / 2 + 3);
      });
    const signG = new THREE.PlaneGeometry(1.5, 0.75).rotateY(-Math.PI / 2).translate(0, 2.35, 0);
    gm.signT = inst(signG, new THREE.MeshStandardMaterial({ map: signTex("追い風区間", "#12a866", "#ffffff"), roughness: 0.5, emissive: 0xffffff, emissiveIntensity: 0.25, side: THREE.DoubleSide }), 4, true);
    gm.signC = inst(signG, new THREE.MeshStandardMaterial({ map: signTex("横風注意", "#ffd21a", "#16181d"), roughness: 0.5, emissive: 0xffffff, emissiveIntensity: 0.25, side: THREE.DoubleSide }), 4, true);
    gm.signPole = inst(mergeG([new THREE.CylinderGeometry(0.045, 0.055, 2.75, 8).translate(0.05, 1.37, 0), new THREE.BoxGeometry(0.06, 0.8, 1.56).translate(0.035, 2.35, 0)]), steel, 8, true);
    gm.arr = inst(chevG, new THREE.MeshBasicMaterial({ color: 0xffffff, toneMapped: false, transparent: true, opacity: 0.8, depthWrite: false, polygonOffset: true, polygonOffsetFactor: -6, polygonOffsetUnits: -12 }), 24);
    gm.arr.renderOrder = 4;
    for (let i = 0; i < 24; i++) gm.arr.setColorAt(i, cW);
    // 吹き流し: 柱 + しまの布(風の向きへ伸びる)
    gm.sockPole = inst(mergeG([new THREE.CylinderGeometry(0.035, 0.05, 3.3, 8).translate(0, 1.65, 0), new THREE.CylinderGeometry(0.16, 0.2, 0.08, 10).translate(0, 0.04, 0), new THREE.TorusGeometry(0.2, 0.018, 6, 16).rotateY(Math.PI / 2).translate(0.02, 3.2, 0)]), steel, 6, true);
    const sockTex = canvasTex(256, 32, (c, w, h) => {
      for (let i = 0; i < 5; i++) (c.fillStyle = i % 2 ? "#ffffff" : "#ff5a1e"), c.fillRect((i * w) / 5, 0, w / 5 + 1, h);
    });
    gm.sock = inst(new THREE.CylinderGeometry(0.2, 0.07, 1.25, 14, 1, true).rotateZ(Math.PI / 2).translate(0.66, 3.2, 0), new THREE.MeshStandardMaterial({ map: sockTex, roughness: 0.7, side: THREE.DoubleSide, emissive: 0x331100, emissiveIntensity: 0.4 }), 6, true);
    // 水たまり: つやのある暗い水 + 広がる輪
    gm.pud = inst(new THREE.CircleGeometry(1, 30).rotateX(-Math.PI / 2), new THREE.MeshStandardMaterial({ color: 0x1c4660, roughness: 0.03, metalness: 0.8, transparent: true, opacity: 0.88, depthWrite: false, polygonOffset: true, polygonOffsetFactor: -4, polygonOffsetUnits: -8, emissive: 0x0c3050, emissiveIntensity: 0.6 }), 10);
    gm.rip = inst(new THREE.RingGeometry(0.88, 1, 30).rotateX(-Math.PI / 2), glow(0x9fe6ff, 1, 0.45), 20);
    // 工事: バリケード(しまの板2枚 + 白い脚)・赤白のコーン・点滅する工事灯・矢印板(右へ寄れ)
    const stripeTex = canvasTex(256, 32, (c, w, h) => {
      c.fillStyle = "#ffd21a";
      c.fillRect(0, 0, w, h);
      c.fillStyle = "#16181d";
      for (let x = -32; x < w + 32; x += 48) c.beginPath(), c.moveTo(x, h), c.lineTo(x + 24, h), c.lineTo(x + 48, 0), c.lineTo(x + 24, 0), c.fill();
    });
    const stripeM = new THREE.MeshStandardMaterial({ map: stripeTex, roughness: 0.45, metalness: 0.1, emissive: 0x2a2000, emissiveIntensity: 0.5 });
    const whiteM = new THREE.MeshStandardMaterial({ color: 0xf2f2ee, roughness: 0.5, metalness: 0.1 });
    gm.panel = inst(mergeG([new THREE.BoxGeometry(2.6, 0.22, 0.04).translate(0, 0.95, 0), new THREE.BoxGeometry(2.6, 0.22, 0.04).translate(0, 0.5, 0)]), stripeM, 16, true);
    gm.legs = inst(mergeG([-1.15, 1.15].flatMap((x) => [new THREE.BoxGeometry(0.06, 1.15, 0.06).rotateX(0.22).translate(x, 0.56, 0.12), new THREE.BoxGeometry(0.06, 1.15, 0.06).rotateX(-0.22).translate(x, 0.56, -0.12)])), whiteM, 16, true);
    gm.lamp = inst(new THREE.SphereGeometry(0.075, 10, 8).translate(0, 1.16, 0), glow(0xffa020, 2.2), 16);
    gm.lampBase = inst(new THREE.CylinderGeometry(0.05, 0.06, 0.1, 8).translate(0, 1.08, 0), steel, 16);
    gm.wcone = inst(mergeG([new THREE.ConeGeometry(0.16, 0.7, 14).translate(0, 0.37, 0), new THREE.BoxGeometry(0.4, 0.04, 0.4).translate(0, 0.02, 0)]), new THREE.MeshStandardMaterial({ color: 0xff3a1a, roughness: 0.5, emissive: 0x3a0800, emissiveIntensity: 0.6 }), 24, true);
    gm.wband = inst(new THREE.CylinderGeometry(0.093, 0.118, 0.14, 14, 1, true).translate(0, 0.42, 0), new THREE.MeshStandardMaterial({ color: 0xffffff, roughness: 0.3, emissive: 0x555555, side: THREE.DoubleSide }), 24);
    const ledTex = canvasTex(256, 192, (c, w, h) => {
      c.fillStyle = "#0b0c10";
      c.fillRect(0, 0, w, h);
      c.fillStyle = "#ffd21a";
      c.font = "900 30px system-ui, sans-serif";
      (c.textAlign = "center"), (c.textBaseline = "middle");
      c.fillText("工事中", w / 2, 26);
      // 点の矢じるし(右へ寄れ): 横の棒と、右の先で集まる2本のななめの列
      const on = (x, y) => (c.beginPath(), c.arc(x, y, 6.5, 0, 6.283), c.fill());
      c.fillStyle = "#ffb21a";
      for (let x = 36; x <= 196; x += 16) on(x, 120);
      for (let k = 1; k <= 4; k++) on(212 - k * 15, 120 - k * 15), on(212 - k * 15, 120 + k * 15);
      on(212, 120);
    });
    gm.board = inst(new THREE.PlaneGeometry(1.7, 1.28).rotateY(-Math.PI / 2).translate(0, 1.75, 0), new THREE.MeshStandardMaterial({ map: ledTex, emissiveMap: ledTex, emissive: 0xffffff, emissiveIntensity: 1, roughness: 0.6, side: THREE.DoubleSide }), 4);
    gm.boardFrame = inst(mergeG([new THREE.BoxGeometry(0.1, 1.42, 1.84).translate(0.06, 1.75, 0), new THREE.CylinderGeometry(0.05, 0.05, 1.1, 8).translate(0.08, 0.55, -0.5), new THREE.CylinderGeometry(0.05, 0.05, 1.1, 8).translate(0.08, 0.55, 0.5), new THREE.BoxGeometry(0.9, 0.08, 1.4).translate(0.3, 0.04, 0)]), steel, 4, true);
    // 落とし物: 補給ボトル(ふた・飲み口つき。中身のアイテムの色)+ まわりの光 + 足もとの輪
    gm.bottle = inst(mergeG([new THREE.CylinderGeometry(0.085, 0.08, 0.24, 16).translate(0, 0.12, 0), new THREE.CylinderGeometry(0.06, 0.085, 0.05, 16).translate(0, 0.265, 0), new THREE.CylinderGeometry(0.02, 0.025, 0.05, 8).translate(0, 0.31, 0), new THREE.TorusGeometry(0.083, 0.012, 6, 16).rotateX(Math.PI / 2).translate(0, 0.06, 0)]), new THREE.MeshStandardMaterial({ color: 0xffffff, roughness: 0.22, metalness: 0.2, emissive: 0x222222 }), 12, true);
    gm.bHalo = inst(new THREE.SphereGeometry(0.42, 12, 8), new THREE.MeshBasicMaterial({ color: 0xffffff, toneMapped: false, transparent: true, opacity: 0.3, side: THREE.BackSide, depthWrite: false, blending: THREE.AdditiveBlending }), 12);
    gm.bRing = inst(new THREE.RingGeometry(0.34, 0.5, 24).rotateX(-Math.PI / 2), new THREE.MeshBasicMaterial({ color: 0xffffff, toneMapped: false, transparent: true, opacity: 0.55, depthWrite: false, blending: THREE.AdditiveBlending, polygonOffset: true, polygonOffsetFactor: -4, polygonOffsetUnits: -8 }), 12);
    // 遠くからでも分かる、細い光の柱
    gm.bBeam = inst(new THREE.CylinderGeometry(0.05, 0.16, 4, 8, 1, true).translate(0, 2, 0), new THREE.MeshBasicMaterial({ color: 0xffffff, toneMapped: false, transparent: true, opacity: 0.4, depthWrite: false, blending: THREE.AdditiveBlending, side: THREE.DoubleSide, forceSinglePass: true }), 12);
    for (let i = 0; i < 12; i++) for (const m of [gm.bottle, gm.bHalo, gm.bRing, gm.bBeam]) m.setColorAt(i, cW);
    // 門・補給所のテントの幕(近づいたときに作る)
    const banner = (txt, c0, c1) =>
      canvasTex(1024, 128, (c, w, h) => {
        const gr = c.createLinearGradient(0, 0, w, 0);
        gr.addColorStop(0, c0), gr.addColorStop(1, c1);
        c.fillStyle = gr;
        c.fillRect(0, 0, w, h);
        c.fillStyle = "rgba(255,255,255,.18)";
        for (let x = -40; x < w; x += 56) c.beginPath(), c.moveTo(x, h), c.lineTo(x + 18, h), c.lineTo(x + 58, 0), c.lineTo(x + 40, 0), c.fill();
        c.fillStyle = "rgba(255,255,255,.9)";
        c.fillRect(0, 0, w, 7), c.fillRect(0, h - 7, w, 7);
        c.font = "italic 900 74px system-ui, sans-serif";
        (c.textAlign = "center"), (c.textBaseline = "middle"), (c.lineWidth = 10), (c.lineJoin = "round");
        c.strokeStyle = "#1a0a2a";
        c.strokeText(txt, w / 2, h / 2 + 4);
        c.fillStyle = "#fff";
        c.fillText(txt, w / 2, h / 2 + 4);
      });
    const bm = (tx) => new THREE.MeshStandardMaterial({ map: tx, emissiveMap: tx, emissive: 0xffffff, emissiveIntensity: 0.7, roughness: 0.5, side: THREE.DoubleSide });
    gm.gateIn = bm(banner("区間スプリント", "#ff9a2e", "#ff3d7a"));
    gm.gateOut = bm(banner("区間スプリント ここまで", "#2f7bff", "#18c6b0"));
    gm.feedBan = bm(banner("補給所", "#ff8a1e", "#ffc23a"));
    gm.lineM = glow(0xffd23d, 1.2, 0.75);
    gm.gatePostA = new THREE.MeshStandardMaterial({ color: 0xff5a2e, roughness: 0.35, metalness: 0.3, emissive: 0x401000, emissiveIntensity: 0.6 });
    gm.gatePostB = new THREE.MeshStandardMaterial({ color: 0x2f8bff, roughness: 0.35, metalness: 0.3, emissive: 0x001840, emissiveIntensity: 0.6 });
    gm.tentM = new THREE.MeshStandardMaterial({ color: 0xfff4e0, roughness: 0.8, side: THREE.DoubleSide });
    gm.bagM = [0xff5a1e, 0x2f7bff, 0x18c6b0, 0xffc23a].map((c) => new THREE.MeshStandardMaterial({ color: c, roughness: 0.75 }));
    // 走っている途中で作る物(区間スプリントの門・補給所・区間の入口の門・ゴールのアーチ・車のハザード)の材質の見本。見えない板に貼っておくと、
    // 走り出す前の描く準備(city.js の Warm)でいっしょに用意されて、近づいた瞬間に引っかからない
    const wait = new THREE.Group(), wG = new THREE.PlaneGeometry(0.01, 0.01), wB = (o) => new THREE.MeshBasicMaterial(Object.assign({ toneMapped: false }, o));
    wait.visible = false;
    for (const m of [gm.gateIn, gm.gateOut, gm.feedBan, gm.gatePostA, gm.gatePostB, gm.tentM, ...gm.bagM, wB(), wB({ map: gm.gateIn.map, side: THREE.DoubleSide })]) {
      const q = new THREE.Mesh(wG, m);
      q.castShadow = true;
      wait.add(q);
    }
    root.add(wait);
    return gm;
  }
  // 区間スプリントの門: 2本の柱 + はり + 幕 + 路面の線(道幅に合わせて作る。入口と出口)
  function mkGate(g) {
    const THREE = C.THREE, gm = G.gm, grp = new THREE.Group();
    for (let k = 0; k < 2; k++) {
      const a = C.riderPos(g.pts[k].a, g.eL), b = C.riderPos(g.pts[k].a, g.eR), span = Math.hypot(b.x - a.x, b.z - a.z);
      if (!(span > 1)) continue;
      const one = new THREE.Group();
      for (const sx of [-1, 1]) {
        const post = new THREE.Mesh(new THREE.CylinderGeometry(0.13, 0.15, 4.7, 12), k ? gm.gatePostB : gm.gatePostA);
        post.position.set((sx * span) / 2, 2.35, 0);
        const foot = new THREE.Mesh(new THREE.CylinderGeometry(0.3, 0.36, 0.12, 12), gm.steel);
        foot.position.set((sx * span) / 2, 0.06, 0);
        one.add(post, foot);
      }
      const beam = new THREE.Mesh(new THREE.BoxGeometry(span + 0.3, 0.2, 0.2), k ? gm.gatePostB : gm.gatePostA);
      beam.position.y = 4.62;
      const ban = new THREE.Mesh(new THREE.PlaneGeometry(span - 0.3, Math.min(1.1, span * 0.14)), k ? gm.gateOut : gm.gateIn);
      ban.position.y = 3.95;
      const line = new THREE.Mesh(new THREE.PlaneGeometry(span, 0.5).rotateX(-Math.PI / 2), gm.lineM);
      line.position.y = 0.07;
      one.add(beam, ban, line);
      one.position.set((a.x + b.x) / 2, Math.min(a.y, b.y) - 0.06, (a.z + b.z) / 2);
      one.rotation.y = -Math.atan2(b.z - a.z, b.x - a.x);
      one.traverse((o) => o.isMesh && o !== line && (o.castShadow = true));
      grp.add(one);
    }
    G.root.add(grp);
    return grp;
  }
  // 補給所: 道の左の外にテント(屋根 + 幕)。係の人(街の人のモデル。袋を持つ)は、用意できたら立たせる
  function mkFeed(g) {
    const THREE = C.THREE, gm = G.gm, grp = new THREE.Group();
    const a = C.riderPos(g.along + 2, -3.4), b = C.riderPos(g.along + 28, -3.4);
    const len = Math.hypot(b.x - a.x, b.z - a.z), one = new THREE.Group();
    for (const [x, z] of [[-len / 2, -1.1], [len / 2, -1.1], [-len / 2, 1.1], [len / 2, 1.1]]) {
      const post = new THREE.Mesh(new THREE.CylinderGeometry(0.04, 0.04, 2.5, 8), gm.steel);
      post.position.set(x, 1.25, z);
      one.add(post);
    }
    const roof = new THREE.Mesh(new THREE.BoxGeometry(len + 0.3, 0.12, 2.6), gm.tentM);
    roof.position.y = 2.56;
    const ban = new THREE.Mesh(new THREE.PlaneGeometry(len, 0.5), gm.feedBan);
    ban.position.set(0, 2.25, 1.31);
    ban.rotation.y = 0;
    one.add(roof, ban);
    one.position.set((a.x + b.x) / 2, Math.min(a.y, b.y), (a.z + b.z) / 2);
    // はりの向き: 道に沿う(幕は道の方を向く)
    one.rotation.y = -Math.atan2(b.z - a.z, b.x - a.x);
    one.traverse((o) => o.isMesh && (o.castShadow = true));
    grp.add(one);
    G.root.add(grp);
    return grp;
  }
  // 係の人(街の人のモデルを借りる。形は街と共用なので、片づけるときは、その人だけの小物だけ捨てる)
  function feedStaff(g) {
    if (g.staff || !C.fan || !G.staffRoot) return;
    const list = [];
    for (let i = 0; i < g.pts.length; i++) {
      const p = C.fan(rnd, "give"); // 袋を道の方へ差し出して待つ
      if (!p) return list.forEach((q) => (G.staffRoot.remove(q.obj), dropPpl(q.obj)));
      const pt = g.pts[i];
      p.obj.position.set(pt.x, pt.y, pt.z);
      p.obj.rotation.y = Math.atan2(-pt.tx, -pt.tz); // 道の方を向く
      p.step(1, 1);
      G.staffRoot.add(p.obj);
      list.push(p);
    }
    g.staff = list;
  }
  function setX(im, i, x, y, z, yaw, rx, rz, sx, sy, sz) {
    G.e.set(rx, yaw, rz, "YXZ");
    G.q.setFromEuler(G.e);
    G.v3.set(x, y, z);
    G.s3.set(sx, sy, sz);
    G.m4.compose(G.v3, G.q, G.s3);
    im.setMatrixAt(i, G.m4);
  }
  function drawGims(s, t, real) {
    const gm = G.gm;
    let ns = 0, na = 0, nk = 0, np = 0, nq = 0, nb = 0, nl = 0, nc = 0, nw = 0, no = 0, ng = 0, ngT = 0, ngC = 0;
    const night = !!(C.timeMode && C.timeMode() !== "day");
    for (const g of gims) {
      const d = g.along - s.along;
      const vis = g.ok && d > -45 - g.len && d < 300;
      if (g.obj && g.obj.visible !== vis) g.obj.visible = vis;
      if (g.staff) for (const p of g.staff) p.obj.visible = vis;
      if (!vis) continue;
      if (g.type === "tail" || g.type === "cross") {
        // 流れる筋(追い風は前へ、横風は道を横切る)・路面の矢じるし・入口の吹き流し
        const tail = g.type === "tail", col = tail ? 0x1eff7a : 0x2ec8ff, scol = tail ? 0x9dffcc : 0xe8f8ff;
        for (let i = 0; i < g.pts.length; i++) {
          const pt = g.pts[i];
          if (na < 24) gm.arr.setColorAt(na, G.col.set(col)), setX(gm.arr, na++, pt.x, pt.y + 0.05, pt.z, pt.yaw + (tail ? 0 : g.dir > 0 ? -Math.PI / 2 : Math.PI / 2), 0, 0, 1.4, 1.4, 1.4);
          for (let k = 0; k < 3 && ns < 80; k++) {
            const u = (t * (tail ? 0.7 : 0.9) + i * 0.37 + k * 0.33 + g.ph) % 1;
            if (tail) {
              const off = (k - 1) * 1.3 + Math.sin(i * 2.1 + k) * 0.4, al = (u - 0.5) * 12;
              const x = pt.x - pt.tz * off + pt.tx * al, z = pt.z + pt.tx * off + pt.tz * al;
              gm.streak.setColorAt(ns, G.col.set(scol));
              setX(gm.streak, ns++, x, pt.y + 0.45 + k * 0.5 + Math.sin(u * 6.28 + k) * 0.12, z, pt.yaw, 0, 0, 2.4 + u * 1.8, Math.sin(u * Math.PI), 1);
            } else {
              const off = (u - 0.5) * 9 * g.dir, al = (k - 1) * 2.6;
              const x = pt.x - pt.tz * off + pt.tx * al, z = pt.z + pt.tx * off + pt.tz * al;
              gm.streak.setColorAt(ns, G.col.set(scol));
              setX(gm.streak, ns++, x, pt.y + 0.5 + k * 0.55 + Math.sin(u * 6.28) * 0.1, z, pt.yaw + Math.PI / 2, 0, 0, 1.8 + u * 2, Math.sin(u * Math.PI), 1);
            }
          }
        }
        // 吹き流し(左の道ばたに2本。風の向きへ伸びる)と、入口の看板
        for (const k of [0, 3]) {
          const q = g.pts[k];
          if (!q || nk >= 6) continue;
          const sd = -1.75 - q.s, x = q.x + q.tz * -sd, z = q.z - q.tx * -sd;
          const yw = q.yaw + (tail ? 0 : g.dir > 0 ? -Math.PI / 2 : Math.PI / 2) + Math.sin(t * 3 + g.ph + k) * 0.16;
          setX(gm.sockPole, nk, x, q.y - 0.07, z, 0, 0, 0, 1, 1, 1);
          setX(gm.sock, nk++, x, q.y - 0.07, z, yw, 0, Math.sin(t * 5 + g.ph + k) * 0.06 - 0.06, 1, 1, 1);
        }
        const q0 = g.pts[0];
        if (q0 && ng < 4) {
          const sd = -1.6 - q0.s, x = q0.x + q0.tz * -sd - q0.tx * 6, z = q0.z - q0.tx * -sd - q0.tz * 6;
          setX(tail ? gm.signT : gm.signC, tail ? ngT++ : ngC++, x, q0.y - 0.07, z, q0.yaw, 0, 0, 1, 1, 1);
          setX(gm.signPole, ng++, x, q0.y - 0.07, z, q0.yaw, 0, 0, 1, 1, 1);
        }
      } else if (g.type === "puddle") {
        const pt = g.pts[0];
        if (!pt) continue;
        if (np < 10) setX(gm.pud, np++, pt.x, pt.y + 0.025, pt.z, pt.yaw, 0, 0, 2.2, 1, 1.35);
        for (let k = 0; k < 2 && nq < 20; k++) {
          const u = (t * 0.5 + k * 0.5 + g.ph) % 1;
          setX(gm.rip, nq++, pt.x, pt.y + 0.035, pt.z, pt.yaw, 0, 0, 2.2 * u, Math.max(0.01, 1 - u), 1.35 * u);
        }
      } else if (g.type === "works") {
        for (let i = 0; i < g.nPan && nb < 16; i++) {
          const pt = g.pts[i];
          setX(gm.panel, nb, pt.x, pt.y, pt.z, pt.yaw, 0, 0, 1, 1, 1);
          setX(gm.legs, nb, pt.x, pt.y, pt.z, pt.yaw, 0, 0, 1, 1, 1);
          setX(gm.lampBase, nb++, pt.x, pt.y, pt.z, pt.yaw, 0, 0, 1, 1, 1);
          // 工事灯: となりどうしで、かわりばんこに点滅
          const lit = Math.floor(t * 2.4 + i) % 2 === 0;
          setX(gm.lamp, nl++, pt.x, pt.y, pt.z, 0, 0, 0, lit ? 1.25 : 0.001, lit ? 1.25 : 0.001, lit ? 1.25 : 0.001);
        }
        for (let i = g.nPan; i < g.nPan + g.nCone && nc < 24; i++) {
          const pt = g.pts[i];
          setX(gm.wcone, nc, pt.x, pt.y, pt.z, pt.yaw, 0, 0, 1, 1, 1);
          setX(gm.wband, nc++, pt.x, pt.y, pt.z, pt.yaw, 0, 0, 1, 1, 1);
        }
        const bp = g.pts[g.nPan + g.nCone];
        if (bp && nw < 4) setX(gm.board, nw, bp.x, bp.y, bp.z, bp.yaw, 0, 0, 1, 1, 1), setX(gm.boardFrame, nw++, bp.x, bp.y, bp.z, bp.yaw, 0, 0, 1, 1, 1);
      } else if (g.type === "sprint") {
        if (!g.obj && g.pts.length > 1) g.obj = mkGate(g);
      } else if (g.type === "feed") {
        if (!g.obj && g.pts.length) g.obj = mkFeed(g);
        if (!g.staff && d < 160 && !(g.staffT > s.t)) (g.staffT = s.t + 2), feedStaff(g);
        // 袋を渡した人は、少しの間 手ぶら
        if (g.staff) g.staff.forEach((p, i) => (d < 90 && p.step(real, 1), p.obj.children.forEach((c) => c.userData.own && (c.visible = !(g.st.fl[i] > s.t)))));
      }
    }
    // 落とし物(落ちてくる間は、上から)。消える前の3秒は点滅
    for (const o of loose) {
      if (o.until < s.t || Math.abs(o.along - s.along) > 220 || no >= 12) continue;
      if (o.x == null) {
        const q = C.riderPos(o.along, o.side);
        (o.x = q.x), (o.y = q.y), (o.z = q.z);
      }
      if (o.until - s.t < 3 && Math.floor(t * 8) % 2) continue;
      const f = o.fall ? Math.max(0, 1 - (s.t - o.t0) / o.fall) : 0, y = o.y + f * f * 2.2, sc = 2.2;
      G.col.set(o.key && ITEMS[o.key] ? ITEMS[o.key].col : "#c9b8ff").convertSRGBToLinear();
      for (const m of [gm.bottle, gm.bHalo, gm.bRing, gm.bBeam]) m.setColorAt(no, G.col);
      setX(gm.bBeam, no, o.x, o.y, o.z, 0, 0, 0, 1, 1, 1);
      setX(gm.bottle, no, o.x, y + 0.42 + Math.sin(t * 2.2 + o.along) * 0.07, o.z, t * 1.8 + o.along, 0.25, 0, sc, sc, sc);
      setX(gm.bHalo, no, o.x, y + 0.75, o.z, 0, 0, 0, 1.3, 1.3, 1.3);
      setX(gm.bRing, no++, o.x, o.y + 0.04, o.z, 0, 0, 0, 1 + 0.15 * Math.sin(t * 4), 1, 1 + 0.15 * Math.sin(t * 4));
    }
    const set = (m, n) => ((m.count = n), (m.instanceMatrix.needsUpdate = true));
    set(gm.streak, ns), set(gm.arr, na), set(gm.sockPole, nk), set(gm.sock, nk), set(gm.pud, np), set(gm.rip, nq), set(gm.signT, ngT), set(gm.signC, ngC), set(gm.signPole, ng);
    if (ns && gm.streak.instanceColor) gm.streak.instanceColor.needsUpdate = true;
    set(gm.panel, nb), set(gm.legs, nb), set(gm.lampBase, nb), set(gm.lamp, nl), set(gm.wcone, nc), set(gm.wband, nc), set(gm.board, nw), set(gm.boardFrame, nw);
    set(gm.bottle, no), set(gm.bHalo, no), set(gm.bRing, no), set(gm.bBeam, no);
    if (na && gm.arr.instanceColor) gm.arr.instanceColor.needsUpdate = true;
    if (no) for (const m of [gm.bottle, gm.bHalo, gm.bRing, gm.bBeam]) m.instanceColor && (m.instanceColor.needsUpdate = true);
    gm.board.material.emissiveIntensity = Math.floor(t * 2) % 2 ? 1.1 : 0.35; // 矢印板は点滅
    gm.lamp.material.color.setScalar(night ? 2.6 : 2.2);
  }

  // ---------- コースの世界(レースだけ): 区間ごとのテーマと飾り ----------
  // 本物の街の道は、そのまま。その上に、レースの飾りだけを足す(形も名前も、このアプリのオリジナル)。
  // コースを 3〜5 の区間に分けて、区間ごとにテーマを変える。2つめからの区間の入口には、名前を書いた門と、さくの後ろで応援する人
  //  sakura  桜吹雪ストリート: 桃色ののぼり旗・道の両側のぼんぼり(紙の灯り)・舞う花びら
  //  neon    ネオン・ライン: 道をまたぐ光の輪(水色と紫。走る向きへ光が流れる)・光るのぼり・光の粒
  //  matsuri 夏祭りロード: 道をまたぐちょうちんの綱(赤と白)・赤と黄色ののぼり
  //  sky     星くずハイウェイ: 道の両側に浮かぶ光の玉・青いのぼり・きらめく粒
  // 飾りは車道の端(道の中)に置くので、建物や塀にめりこまない。交差点の中には置かない。応援の人は、道の形(歩道など)の中だけに立たせる
  const THEMES = {
    sakura: { name: "桜吹雪ストリート", c: [0xff6fae, 0xffd6e8], ban: ["#ff5fa2", "#ffb8d8"], dust: [1, 0.72, 0.85], fall: 0.75, size: 0.2 },
    neon: { name: "ネオン・ライン", c: [0x18d8ff, 0xb84dff], ban: ["#120c34", "#5e22e6"], dust: [0.45, 0.95, 1], fall: 0.12, size: 0.1 },
    matsuri: { name: "夏祭りロード", c: [0xff3a2a, 0xffc21a], ban: ["#e3261c", "#ffa61a"], dust: null },
    sky: { name: "星くずハイウェイ", c: [0x3a7bff, 0xaef0ff], ban: ["#0c1f62", "#3a7bff"], dust: [1, 0.96, 0.72], fall: 0.08, size: 0.11 },
  };
  const hexOf = (c) => "#" + c.toString(16).padStart(6, "0");
  let secs = [], deco = [], dI = 0, secIx = -1, xsC = [], xsT = -99, secQ = null, shoutT = 0;
  const bendNear = (a0, a1, ang) => bends.some((b) => b.along > a0 && b.along < a1 && Math.abs(b.ang) > ang);
  function layoutTheme() {
    // テーマは、実際の街のもの(world の印がないもの)から選ぶ。異世界のコースは、ワールドが決めた区間をそのまま使う
    const L = C.routeLen(), n = WR ? WR.secs.length : Math.max(3, Math.min(5, Math.round(L / 2300))), keys = Object.keys(THEMES).filter((k) => !THEMES[k].world), k0 = Math.floor(rnd() * keys.length);
    secs = [];
    // 区間の境め(門の場所)は、角のない所へずらす。仕掛け(スプリントの門・補給所・工事など)と重ならない所を先にさがす
    const gimNear = (a) => gims.some((g) => a > g.along - 40 && a < g.along + g.len + 35);
    const cut = [0];
    for (let i = 1; i < n; i++) {
      const a0 = (L * i) / n;
      let best = a0;
      look: for (const pass of [0, 1])
        for (let k = 0; k <= 50; k++) {
          const a = a0 + (k % 2 ? 1 : -1) * Math.ceil(k / 2) * 10;
          if (!bendNear(a - 60, a + 30, 0.3) && (pass || !gimNear(a))) {
            best = a;
            break look;
          }
        }
      cut.push(best);
    }
    cut.push(L);
    if (WR) for (const w of WR.secs) secs.push({ key: w.key, a0: w.a0, a1: w.a1, gate: null });
    else for (let i = 0; i < n; i++) secs.push({ key: keys[(k0 + i) % keys.length], a0: cut[i], a1: cut[i + 1], gate: null });
    deco = [];
    const add = (k, a, o) => deco.push(Object.assign({ k, a, st: 0, ph: rnd() * 6.28 }, o));
    secs.forEach((sc, i) => {
      const T = sc.key, b0 = sc.a0 + (i ? 24 : 70), b1 = sc.a1 - 12;
      for (let a = b0, j = 0; a < b1; a += 30, j++) if (!jumpNear(a - 3, a + 3)) add("nob", a, { T, r: j % 2, n: j }); // ジャンプ台の切れ目には立てない
      if (T === "sakura") for (let a = b0 + 7, j = 0; a < b1; a += 14, j++) add("bon", a, { T, r: j % 2, n: j });
      if (T === "neon") for (let a = b0 + 20, j = 0; a < b1; a += 40, j++) add("ring", a, { T, n: j });
      if (T === "matsuri") for (let a = b0 + 15, j = 0; a < b1; a += 36, j++) add("lan", a, { T, n: j });
      if (T === "sky") for (let a = b0 + 4, j = 0; a < b1; a += 14, j++) add("orb", a, { T, r: j % 2, n: j });
      if (i) for (const r of [0, 1]) add("fans", sc.a0 - 17, { T, r, len: 14 });
    });
    for (const r of [0, 1]) add("fans", L - 40, { T: secs[n - 1].key, r, len: 24 }); // ゴール前
    deco.sort((x, y) => x.a - y.a);
    (dI = 0), (secIx = -1);
  }
  const secOf = (a) => secs.find((x) => a < x.a1) || secs[secs.length - 1];
  // 交差点の中か(交差点の区間は、2秒ごとに読み直す)
  function inCross(a, m) {
    const t = C.sim.t;
    if (t - xsT > 2 || t < xsT) (xsT = t), (xsC = C.Roads.crossings ? C.Roads.crossings() : []);
    for (const x of xsC) if (a > x[0] - m && a < x[1] + m) return true;
    return false;
  }
  // 置き場所を決める(道幅が分かってから)。車道の左の端 = 走る線から左へ0.9m、右の端 = 道幅 − 0.9m
  function decoPos(d) {
    const rd = C.Roads.ride(d.a);
    if (!rd) return;
    if (inCross(d.a, d.k === "ring" || d.k === "lan" || d.k === "fans" ? 5 : 2.5)) return void (d.st = -1);
    // 角の所は、道の端の線が走る所に食いこむので置かない
    if (d.k === "fans" ? bendNear(d.a - 20, d.a + d.len + 20, 0.3) : bendNear(d.a - 22, d.a + 22, 0.3)) return void (d.st = -1);
    const W = rd.W, eL = -0.86, eR = W - 0.94;
    if (d.k === "ring" || d.k === "lan") {
      if (W > 24) return void (d.st = -1);
      const a = C.riderPos(d.a, eL), b = C.riderPos(d.a, eR), span = Math.hypot(b.x - a.x, b.z - a.z);
      if (!(span > 2.5)) return void (d.st = -1);
      Object.assign(d, { x: (a.x + b.x) / 2, y: Math.min(a.y, b.y), z: (a.z + b.z) / 2, ax: a.x, az: a.z, bx: b.x, bz: b.z, span, yaw: -Math.atan2(b.z - a.z, b.x - a.x) });
    } else if (d.k === "fans") {
      // さく(2mごと)と、その後ろに立つ人の場所。どちらも道の形の中(交差点の外)だけ
      const kd = (x, z) => (C.Roads.kindAt ? C.Roads.kindAt(x, z) : -1), okK = (k) => k === 0 || k === 2 || k === 3 || k === 4;
      const sF = d.r ? W - 0.72 : -1.08, sP = d.r ? W - 0.1 : -1.7;
      (d.bar = []), (d.spots = []);
      for (let u = 1; u < d.len; u += 2) {
        const q = C.riderPos(d.a + u, sF);
        if (okK(kd(q.x, q.z))) d.bar.push({ x: q.x, y: q.y, z: q.z, yaw: -Math.atan2(q.tz, q.tx) + (d.r ? Math.PI : 0), n: d.bar.length });
      }
      for (let u = 0.7; u < d.len; u += 1.25) {
        const q = C.riderPos(d.a + u + (rnd() - 0.5) * 0.3, sP + (rnd() - 0.5) * 0.3);
        if (!okK(kd(q.x, q.z))) continue;
        // 道の方を向く(少し、来る選手の方へ)。人の形は +X が前
        const rx = -q.tz, rz = q.tx, s = d.r ? -1 : 1, fx = rx * s * 0.85 - q.tx * 0.5, fz = rz * s * 0.85 - q.tz * 0.5;
        d.spots.push({ x: q.x, y: q.y, z: q.z, ry: Math.atan2(-fz, fx) });
      }
      d.ppl = null;
    } else {
      // ぼんぼりの笠は太いので、少しだけ外へ(走る人の頭にかからない)
      const o = d.k === "bon" ? 0.12 : 0, q = C.riderPos(d.a, d.r ? eR + o : eL - o);
      Object.assign(d, { x: q.x, y: q.y, z: q.z, yaw: -Math.atan2(q.tz, q.tx) });
    }
    d.st = 1;
  }
  // 街の人から借りた人(応援の人・補給所の係の人)を帰すとき: 形と材質は街と共用なので、その人だけの物(小物の形・骨の行列の絵)だけを捨てる
  function dropPpl(root) {
    root.traverse((o) => {
      if (o.userData.own && o.geometry) o.geometry.dispose();
      if (o.isSkinnedMesh && o.skeleton) o.skeleton.dispose();
    });
  }
  // 応援の人を立たせる・帰す(街の人のモデルを借りる)
  function fansUp(d, t) {
    const L = d.ppl || (d.ppl = []);
    if (L.length >= d.spots.length || !C.fan || !G.staffRoot || d.upT > t) return;
    // 1コマに1人ずつ(全員をいちどに作ると、引っかかる)
    const sp = d.spots[L.length], p = C.fan(rnd);
    if (!p) return void (d.upT = t + 1);
    p.obj.position.set(sp.x, sp.y, sp.z);
    p.obj.rotation.y = sp.ry;
    p.from = 45 + rnd() * 50; // 応援を始める距離(人ごとに違う)
    G.staffRoot.add(p.obj);
    L.push(p);
  }
  function fansDown(d) {
    if (!d.ppl) return;
    for (const p of d.ppl) G.staffRoot.remove(p.obj), dropPpl(p.obj);
    d.ppl = null;
  }
  // のぼり旗の布(テーマごとの柄。左右どちらから見ても同じに見える柄)
  function nobTex(k) {
    const cv = document.createElement("canvas");
    (cv.width = 64), (cv.height = 192);
    const c = cv.getContext("2d"), th = THEMES[k];
    const gr = c.createLinearGradient(0, 0, 0, 192);
    gr.addColorStop(0, th.ban[1]), gr.addColorStop(1, th.ban[0]);
    c.fillStyle = gr;
    c.fillRect(0, 0, 64, 192);
    c.fillStyle = k === "neon" ? "#18d8ff" : "#fff";
    c.fillRect(0, 0, 64, 16), c.fillRect(0, 186, 64, 6);
    const star = (x, y, r, col) => {
      c.beginPath();
      for (let i = 0; i < 10; i++) {
        const a = -Math.PI / 2 + (i * Math.PI) / 5, rr = i % 2 ? r * 0.45 : r;
        c.lineTo(x + Math.cos(a) * rr, y + Math.sin(a) * rr);
      }
      c.closePath();
      (c.fillStyle = col), c.fill();
    };
    if (k === "sakura")
      for (const [y, r] of [[48, 17], [100, 14], [148, 17]]) {
        // 桜の花(5まいの花びら)
        c.fillStyle = "#fff";
        for (let i = 0; i < 5; i++) {
          const a = -Math.PI / 2 + (i * 2 * Math.PI) / 5;
          c.beginPath();
          c.ellipse(32 + Math.cos(a) * r * 0.55, y + Math.sin(a) * r * 0.55, r * 0.42, r * 0.3, a, 0, Math.PI * 2);
          c.fill();
        }
        c.fillStyle = "#ffd23d";
        c.beginPath(), c.arc(32, y, r * 0.18, 0, Math.PI * 2), c.fill();
      }
    else if (k === "neon") {
      c.strokeStyle = "#18d8ff";
      c.lineWidth = 3;
      c.strokeRect(6, 22, 52, 160);
      for (let i = 0; i < 4; i++) {
        const y = 48 + i * 36;
        c.strokeStyle = i % 2 ? "#18d8ff" : "#d870ff";
        c.lineWidth = 4;
        c.beginPath(), c.moveTo(32, y - 14), c.lineTo(46, y), c.lineTo(32, y + 14), c.lineTo(18, y), c.closePath(), c.stroke();
      }
    } else if (k === "matsuri") {
      // 波の柄(半円を重ねる)
      c.strokeStyle = "rgba(255,240,200,.85)";
      c.lineWidth = 3;
      for (let row = 0; row < 7; row++)
        for (let i = -1; i < 4; i++) {
          const x = i * 22 + (row % 2 ? 11 : 0), y = 44 + row * 20;
          for (const r of [10, 6]) c.beginPath(), c.arc(x, y, r, Math.PI, 0), c.stroke();
        }
      c.fillStyle = "#fff6e0";
      c.fillRect(0, 16, 64, 6);
    } else {
      for (const [x, y, r, col] of [[32, 50, 15, "#ffe14a"], [22, 96, 8, "#fff"], [44, 118, 10, "#ffe14a"], [28, 152, 13, "#fff6c0"]]) star(x, y, r, col);
    }
    return cv;
  }
  function buildTheme(THREE, root, mergeG) {
    const inst = (geo, mat, n, shadow) => {
      const m = new THREE.InstancedMesh(geo, mat, n);
      (m.count = 0), (m.frustumCulled = false), m.instanceMatrix.setUsage(THREE.DynamicDrawUsage), (m.castShadow = !!shadow);
      root.add(m);
      return m;
    };
    const cW = new THREE.Color(1, 1, 1), tm = { nob: {}, nobM: {} };
    const tint = (m, n) => {
      for (let i = 0; i < n; i++) m.setColorAt(i, cW);
      return m;
    };
    const glowM = (o) => new THREE.MeshBasicMaterial(Object.assign({ color: 0xffffff, toneMapped: false }, o || {}));
    const addM = (o) => glowM(Object.assign({ transparent: true, depthWrite: false, blending: THREE.AdditiveBlending }, o));
    const metal = new THREE.MeshStandardMaterial({ color: 0xd4d8e0, roughness: 0.38, metalness: 0.65 });
    // のぼり旗(テーマごとに1つ)と柱(上の横棒・足の重りつき)
    const nobG = new THREE.PlaneGeometry(0.6, 1.8).translate(0.33, 2.4, 0);
    for (const k of Object.keys(THEMES)) {
      const tx = new THREE.CanvasTexture(nobTex(k));
      (tx.encoding = THREE.sRGBEncoding), (tx.anisotropy = 4);
      tm.nobM[k] = new THREE.MeshStandardMaterial({ map: tx, emissiveMap: tx, emissive: 0xffffff, emissiveIntensity: 0.15, roughness: 0.8, side: THREE.DoubleSide });
      tm.nob[k] = inst(nobG, tm.nobM[k], 16, true);
    }
    tm.nobPole = inst(mergeG([new THREE.CylinderGeometry(0.026, 0.03, 3.36, 6).translate(0, 1.68, 0), new THREE.CylinderGeometry(0.016, 0.016, 0.64, 5).rotateZ(Math.PI / 2).translate(0.32, 3.31, 0), new THREE.CylinderGeometry(0.15, 0.17, 0.12, 10).translate(0, 0.06, 0)]), metal, 64, true);
    // ぼんぼり(紙の灯り。骨の線の模様)
    const rib = document.createElement("canvas");
    (rib.width = 64), (rib.height = 64);
    {
      const c = rib.getContext("2d");
      (c.fillStyle = "#fff"), c.fillRect(0, 0, 64, 64);
      c.fillStyle = "rgba(120,60,70,.55)";
      for (let i = 0; i < 6; i++) c.fillRect(i * 10.67, 0, 2, 64);
      c.fillRect(0, 0, 64, 3), c.fillRect(0, 61, 64, 3);
    }
    const ribT = new THREE.CanvasTexture(rib);
    ribT.encoding = THREE.sRGBEncoding;
    tm.bonShade = tint(inst(new THREE.CylinderGeometry(0.17, 0.15, 0.42, 6).translate(0, 1.79, 0), glowM({ map: ribT }), 48), 48);
    tm.bonPost = inst(mergeG([new THREE.CylinderGeometry(0.032, 0.036, 1.58, 6).translate(0, 0.79, 0), new THREE.ConeGeometry(0.22, 0.14, 6).translate(0, 2.07, 0), new THREE.SphereGeometry(0.035, 8, 6).translate(0, 2.17, 0), new THREE.BoxGeometry(0.26, 0.06, 0.26).translate(0, 0.03, 0)]), new THREE.MeshStandardMaterial({ color: 0x6e1018, roughness: 0.45, metalness: 0.1 }), 48, true);
    // 光の輪(道をまたぐ半円): 細い芯 + まわりの光。
    // 道幅と高さに合わせて横と縦にのばすが、管の太さは変わらないようにする(管の中心 aC だけをのばし、中心からのずれは回すだけ)
    const arch = (r) => {
      const g = new THREE.TorusGeometry(1, r, 8, 56, Math.PI), p = g.attributes.position, c = new Float32Array(p.count * 3);
      for (let i = 0; i < p.count; i++) {
        const x = p.getX(i), y = p.getY(i), l = Math.hypot(x, y) || 1;
        (c[i * 3] = x / l), (c[i * 3 + 1] = y / l);
      }
      g.setAttribute("aC", new THREE.BufferAttribute(c, 3));
      return g;
    };
    const archM = (m) => {
      m.onBeforeCompile = (sh) => {
        sh.vertexShader = sh.vertexShader.replace("#include <common>", "#include <common>\nattribute vec3 aC;").replace(
          "#include <project_vertex>",
          "vec4 mvPosition = vec4(transformed, 1.0);\n#ifdef USE_INSTANCING\nmvPosition = instanceMatrix * vec4(aC, 1.0) + vec4(mat3(normalize(instanceMatrix[0].xyz), normalize(instanceMatrix[1].xyz), normalize(instanceMatrix[2].xyz)) * (transformed - aC), 0.0);\n#endif\nmvPosition = modelViewMatrix * mvPosition;\ngl_Position = projectionMatrix * mvPosition;"
        );
      };
      return m;
    };
    tm.ring = tint(inst(arch(0.06), archM(glowM()), 12), 12);
    tm.ringGlow = tint(inst(arch(0.2), archM(addM({ opacity: 0.45 })), 12), 12);
    tm.ringFoot = tint(inst(new THREE.CylinderGeometry(0.16, 0.2, 0.3, 10).translate(0, 0.15, 0), glowM(), 24), 24);
    // ちょうちんの綱: 両端の柱・綱・ちょうちん(骨の線)・上下のふち
    const lrib = document.createElement("canvas");
    (lrib.width = 64), (lrib.height = 64);
    {
      const c = lrib.getContext("2d");
      (c.fillStyle = "#fff"), c.fillRect(0, 0, 64, 64);
      c.fillStyle = "rgba(90,30,20,.35)";
      for (let i = 0; i < 9; i++) c.fillRect(0, 4 + i * 7, 64, 1.6);
    }
    const lribT = new THREE.CanvasTexture(lrib);
    lribT.encoding = THREE.sRGBEncoding;
    tm.lan = tint(inst(new THREE.SphereGeometry(0.2, 14, 10).scale(1, 1.3, 1), glowM({ map: lribT }), 96), 96);
    tm.lanCap = inst(mergeG([new THREE.CylinderGeometry(0.11, 0.11, 0.06, 10).translate(0, 0.27, 0), new THREE.CylinderGeometry(0.11, 0.11, 0.06, 10).translate(0, -0.27, 0), new THREE.CylinderGeometry(0.006, 0.006, 0.12, 4).translate(0, 0.36, 0)]), new THREE.MeshStandardMaterial({ color: 0x18181c, roughness: 0.6 }), 96);
    tm.rope = inst(new THREE.CylinderGeometry(0.012, 0.012, 1, 4).rotateZ(Math.PI / 2), new THREE.MeshStandardMaterial({ color: 0x2a2a30, roughness: 0.8 }), 48);
    tm.lanPole = inst(mergeG([new THREE.CylinderGeometry(0.05, 0.06, 4.8, 8).translate(0, 2.4, 0), new THREE.CylinderGeometry(0.2, 0.22, 0.12, 10).translate(0, 0.06, 0)]), new THREE.MeshStandardMaterial({ color: 0x5a3a22, roughness: 0.7 }), 24, true);
    // 光の玉(浮かぶ)と、まわりの光
    tm.orb = tint(inst(new THREE.SphereGeometry(0.2, 14, 10), glowM(), 56), 56);
    tm.orbHalo = tint(inst(new THREE.SphereGeometry(0.5, 14, 10), addM({ opacity: 0.28 }), 56), 56);
    // さく(金属の枠 + テーマの色の幕)
    tm.bar = inst(mergeG([new THREE.BoxGeometry(1.98, 0.05, 0.05).translate(0, 1.05, 0), new THREE.BoxGeometry(1.98, 0.05, 0.05).translate(0, 0.26, 0), new THREE.BoxGeometry(0.05, 1.05, 0.05).translate(-0.97, 0.55, 0), new THREE.BoxGeometry(0.05, 1.05, 0.05).translate(0.97, 0.55, 0), new THREE.BoxGeometry(0.06, 0.04, 0.62).translate(-0.97, 0.02, 0), new THREE.BoxGeometry(0.06, 0.04, 0.62).translate(0.97, 0.02, 0)]), metal, 48, true);
    const pcv = document.createElement("canvas");
    (pcv.width = 128), (pcv.height = 48);
    {
      const c = pcv.getContext("2d");
      (c.fillStyle = "#fff"), c.fillRect(0, 0, 128, 48);
      c.fillStyle = "#e9e9ee";
      for (let i = 0; i < 8; i++) c.beginPath(), c.arc(8 + i * 16, 24, 5, 0, Math.PI * 2), c.fill();
      c.fillStyle = "#fff";
      c.fillRect(0, 0, 128, 5), c.fillRect(0, 43, 128, 5);
    }
    const pT = new THREE.CanvasTexture(pcv);
    pT.encoding = THREE.sRGBEncoding;
    tm.barPanel = tint(inst(new THREE.PlaneGeometry(1.9, 0.6).translate(0, 0.66, 0.035), new THREE.MeshStandardMaterial({ map: pT, roughness: 0.7, side: THREE.DoubleSide }), 48), 48);
    // 舞う粒(花びら・光の粒): カメラのまわり 40m の箱の中を、ゆっくり落ちる・流れる(世界に止まっていて、走ると横を流れていく)
    const NP = 300, pos = new Float32Array(NP * 3);
    for (let i = 0; i < NP; i++) (pos[i * 3] = (rnd() - 0.5) * 40), (pos[i * 3 + 1] = rnd() * 16 - 4), (pos[i * 3 + 2] = (rnd() - 0.5) * 40);
    const pg = new THREE.BufferGeometry();
    pg.setAttribute("position", new THREE.BufferAttribute(pos, 3).setUsage(THREE.DynamicDrawUsage));
    // 粒の形: ふちがぼやけた丸
    const dcv = document.createElement("canvas");
    (dcv.width = 32), (dcv.height = 32);
    {
      const c = dcv.getContext("2d"), gr = c.createRadialGradient(16, 16, 0, 16, 16, 16);
      gr.addColorStop(0, "rgba(255,255,255,1)"), gr.addColorStop(0.45, "rgba(255,255,255,.9)"), gr.addColorStop(1, "rgba(255,255,255,0)");
      (c.fillStyle = gr), c.fillRect(0, 0, 32, 32);
    }
    const dm = new THREE.PointsMaterial({ size: 0.16, map: new THREE.CanvasTexture(dcv), color: 0xffffff, transparent: true, opacity: 0.92, depthWrite: false, toneMapped: false });
    // カメラのすぐそばを通る粒が、大きな丸に見えないように(画面の高さの 3.5% まで)
    dm.onBeforeCompile = (sh) => (sh.vertexShader = sh.vertexShader.replace("#include <fog_vertex>", "gl_PointSize = min(gl_PointSize, scale * 0.07);\n#include <fog_vertex>"));
    tm.dust = new THREE.Points(pg, dm);
    (tm.dust.frustumCulled = false), (tm.dust.visible = false), (tm.dustP = pos), (tm.NP = NP), (tm.dust0 = false);
    root.add(tm.dust);
    return tm;
  }
  // 区間の門: 2本の柱(テーマの色)+ はり + 幕(区間の番号と名前)+ 柱の上の光
  function mkSecGate(sc, i) {
    const THREE = C.THREE, th = THEMES[sc.key], rd = C.Roads.ride(sc.a0 + 4);
    if (!rd) return null;
    const a = C.riderPos(sc.a0 + 4, -0.82), b = C.riderPos(sc.a0 + 4, rd.W - 0.98), span = Math.hypot(b.x - a.x, b.z - a.z);
    if (!(span > 2)) return false;
    const cv = document.createElement("canvas");
    (cv.width = 1024), (cv.height = 192);
    const c = cv.getContext("2d"), gr = c.createLinearGradient(0, 0, 1024, 0);
    gr.addColorStop(0, th.ban[0]), gr.addColorStop(0.5, th.ban[1]), gr.addColorStop(1, th.ban[0]);
    c.fillStyle = gr;
    c.fillRect(0, 0, 1024, 192);
    c.fillStyle = "rgba(255,255,255,.9)";
    c.fillRect(0, 0, 1024, 9), c.fillRect(0, 183, 1024, 9);
    (c.textAlign = "center"), (c.textBaseline = "middle"), (c.lineJoin = "round");
    c.font = "italic 900 38px system-ui, sans-serif";
    (c.lineWidth = 8), (c.strokeStyle = "rgba(10,6,30,.8)");
    const t1 = `SECTION ${i + 1} / ${secs.length}`;
    c.strokeText(t1, 512, 44), (c.fillStyle = "#fff"), c.fillText(t1, 512, 44);
    c.font = "900 84px system-ui, sans-serif";
    (c.lineWidth = 12), c.strokeText(th.name, 512, 122), c.fillText(th.name, 512, 122);
    const tx = new THREE.CanvasTexture(cv);
    (tx.encoding = THREE.sRGBEncoding), (tx.anisotropy = 4);
    const banM = new THREE.MeshStandardMaterial({ map: tx, emissiveMap: tx, emissive: 0xffffff, emissiveIntensity: 0.55, roughness: 0.5, side: THREE.DoubleSide });
    const postM = new THREE.MeshStandardMaterial({ color: th.c[0], roughness: 0.32, metalness: 0.35, emissive: th.c[0], emissiveIntensity: 0.22 });
    const topM = new THREE.MeshBasicMaterial({ color: new THREE.Color(th.c[1]).convertSRGBToLinear().multiplyScalar(1.4), toneMapped: false });
    const g = new THREE.Group();
    g.userData.ends = [];
    for (const sx of [-1, 1]) {
      const post = new THREE.Mesh(new THREE.CylinderGeometry(0.15, 0.19, 5.7, 12), postM);
      post.position.set((sx * span) / 2, 2.85, 0);
      const top = new THREE.Mesh(new THREE.SphereGeometry(0.3, 16, 12), topM);
      top.position.set((sx * span) / 2, 5.95, 0);
      g.add(post, top);
      const e = sx < 0 ? a : b;
      g.userData.ends.push([e.x, e.z, post, top]); // カメラと自分の間に入ったら、その柱だけ消す
    }
    const beam = new THREE.Mesh(new THREE.BoxGeometry(span + 0.4, 0.26, 0.26), postM);
    beam.position.y = 5.55;
    const bh = Math.min(1.6, (span - 0.5) * 0.19), ban = new THREE.Mesh(new THREE.PlaneGeometry(span - 0.5, bh), banM);
    ban.position.y = 5.3 - bh / 2;
    g.add(beam, ban);
    g.position.set((a.x + b.x) / 2, Math.min(a.y, b.y), (a.z + b.z) / 2);
    g.rotation.y = -Math.atan2(b.z - a.z, b.x - a.x);
    g.traverse((o) => o.isMesh && o.material !== topM && (o.castShadow = true));
    G.root.add(g);
    return g;
  }
  function drawTheme(s, t, real) {
    const tm = G.tm, A = s.along, col = G.col, cp = C.camera.position;
    if (!tm || !secs.length || !R[0]) return;
    // 自分の選手がカメラから見えなくならないように: カメラと自分の間にある柱・のぼり・さくと、カメラのすぐ横を通る物は描かない
    const me = R[0], mp = me.free ? null : C.riderPos(A, me.side), px = mp ? mp.x : me.fx, pz = mp ? mp.z : me.fz;
    const vx = px - cp.x, vz = pz - cp.z, vl = vx * vx + vz * vz || 1;
    const hide = (x, z, r, rc) => {
      const dx = x - cp.x, dz = z - cp.z, u = (dx * vx + dz * vz) / vl;
      if (dx * dx + dz * dz < rc * rc) return true;
      if (u < 0 || u > 1.15) return false;
      const qx = dx - vx * u, qz = dz - vz * u;
      return qx * qx + qz * qz < r * r;
    };
    const night = !!(C.timeMode && C.timeMode() !== "day");
    // 区間: 入ったら名前を出す(左上の箱にも)
    const si = secs.indexOf(secOf(A));
    if (si !== secIx) {
      const th = THEMES[secs[si].key];
      if (secIx >= 0 && si > secIx && cdT <= 0) secQ = [`SECTION ${si + 1}`, th.name, hexOf(th.c[0])];
      secIx = si;
      if (el && el.sec) (el.sec.textContent = `${si + 1}/${secs.length} ${th.name}`), (el.sec.style.color = hexOf(th.c[1]));
    }
    // 区間の名前は、「抜いた!」の大きな演出と重ならないように、それが終わってから出す
    if (secQ && !(typeof Overtake !== "undefined" && Overtake.active())) shout(...secQ), snd("pass"), (secQ = null);
    if (tm.night !== night) {
      tm.night = night;
      tm.orbHalo.material.opacity = night ? 0.3 : 0.1;
      tm.ringGlow.material.opacity = night ? 0.55 : 0.4;
      for (const k in tm.nobM) tm.nobM[k].emissiveIntensity = night ? (k === "neon" ? 0.95 : 0.5) : k === "neon" ? 0.4 : 0.15;
    }
    // 門(近づいたら作る)
    for (let i = 1; i < secs.length; i++) {
      const sc = secs[i], d = sc.a0 - A;
      if (sc.gate === null && d < 330 && d > -30) sc.gate = mkSecGate(sc, i);
      if (sc.gate) sc.gate.visible = d < 380 && d > -60;
      if (sc.gate && sc.gate.visible) for (const e of sc.gate.userData.ends) e[2].visible = e[3].visible = !hide(e[0], e[1], 0.7, 2.2);
    }
    // 飾り(dI: いま見る範囲の始まり。コースへ戻る・やり直しで後ろへ戻ったときは、さかのぼる)
    while (dI > 0 && deco[dI - 1].a > A - 50) dI--;
    // (ゴールのあとは消さない。後から来る選手を、ゴール前の人が応援している)
    while (!s.done && dI < deco.length && deco[dI].a + (deco[dI].len || 0) < A - 50) {
      const d = deco[dI++];
      if (d.k === "fans") fansDown(d);
    }
    const cnt = { sakura: 0, neon: 0, matsuri: 0, sky: 0 };
    let np = 0, nbo = 0, nr = 0, nf = 0, nl = 0, nro = 0, nlp = 0, no = 0, nb = 0;
    for (let i = dI; i < deco.length; i++) {
      const d = deco[i], rel = d.a - A;
      if (rel > 340) break;
      if (!d.st) decoPos(d);
      if (d.st !== 1) continue;
      const th = THEMES[d.T];
      if (d.k === "nob") {
        const m = tm.nob[d.T];
        if (cnt[d.T] >= 16 || np >= 64 || hide(d.x, d.z, 1, 2.6)) continue;
        // 布は、カメラの方へゆっくり向く(風で回るように)。いつも柱の、道の外の側に出す(走る所にかからない)
        const fl = Math.hypot(d.x - cp.x, d.z - cp.z) || 1, ux = (d.x - cp.x) / fl, uz = (d.z - cp.z) / fl;
        const o = (-uz * Math.sin(d.yaw) + ux * Math.cos(d.yaw)) * (d.r ? 1 : -1) > 0 ? 1 : -1, want = Math.atan2(-o * ux, -o * uz);
        if (d.cy == null) d.cy = want;
        d.cy += Math.atan2(Math.sin(want - d.cy), Math.cos(want - d.cy)) * Math.min(1, real * 2.5);
        const yw = d.cy;
        setX(tm.nobPole, np++, d.x, d.y, d.z, yw, 0, 0, 1, 1, 1);
        setX(m, cnt[d.T]++, d.x, d.y, d.z, yw + Math.sin(t * 2.3 + d.ph) * 0.07, 0, Math.sin(t * 3.1 + d.ph) * 0.015, 1, 1, 1);
      } else if (d.k === "bon" && nbo < 48 && !hide(d.x, d.z, 0.7, 2.2)) {
        col.set(d.n % 2 ? th.c[1] : th.c[0]).convertSRGBToLinear().multiplyScalar(night ? 1.5 : 1.15);
        tm.bonShade.setColorAt(nbo, col);
        setX(tm.bonPost, nbo, d.x, d.y, d.z, d.yaw, 0, 0, 1, 1, 1);
        setX(tm.bonShade, nbo++, d.x, d.y, d.z, d.yaw, 0, 0, 1, 1, 1);
      } else if (d.k === "ring" && nr < 12) {
        // 光が走る向きへ流れる
        const pulse = Math.max(0, Math.sin(t * 5 - d.n * 0.9));
        col.set(th.c[d.n % 2]).convertSRGBToLinear().multiplyScalar(0.9 + pulse * 0.9);
        if (nf < 24) for (const [x, z] of [[d.ax, d.az], [d.bx, d.bz]]) tm.ringFoot.setColorAt(nf, col), setX(tm.ringFoot, nf++, x, d.y, z, d.yaw, 0, 0, 1, 1, 1);
        tm.ring.setColorAt(nr, col);
        // カメラが輪の足のすぐ横を通るときは、まわりの光をうすくする(画面をふさがない)
        const dl = Math.min(Math.hypot(d.ax - cp.x, d.az - cp.z), Math.hypot(d.bx - cp.x, d.bz - cp.z));
        tm.ringGlow.setColorAt(nr, col.multiplyScalar(Math.min(1, Math.max(0, (dl - 2) / 4))));
        // 狭い道でも、てっぺんは 3.6m より上(選手や車に当たって見えない高さ)
        const k = d.span / 2 + 0.2, ky = Math.max(k, 3.6);
        setX(tm.ring, nr, d.x, d.y, d.z, d.yaw, 0, 0, k, ky, 1);
        setX(tm.ringGlow, nr++, d.x, d.y, d.z, d.yaw, 0, 0, k, ky, 1);
      } else if (d.k === "lan" && nlp < 24 && nl < 96 - 9) {
        const top = 4.65, sag = Math.min(0.55, d.span * 0.045), nL = Math.max(4, Math.min(9, Math.round(d.span / 1.5)));
        const dx = (d.bx - d.ax) / d.span, dz = (d.bz - d.az) / d.span, yAt = (u) => d.y + top - 4 * sag * u * (1 - u);
        if (!hide(d.ax, d.az, 0.7, 2.2)) setX(tm.lanPole, nlp++, d.ax, d.y, d.az, d.yaw, 0, 0, 1, 1, 1);
        if (!hide(d.bx, d.bz, 0.7, 2.2)) setX(tm.lanPole, nlp++, d.bx, d.y, d.bz, d.yaw, 0, 0, 1, 1, 1);
        for (let k = 0; k < 4 && nro < 48; k++) {
          const u0 = k / 4, u1 = (k + 1) / 4, um = (u0 + u1) / 2, y0 = yAt(u0), y1 = yAt(u1), len = d.span / 4;
          setX(tm.rope, nro++, d.ax + dx * d.span * um, (y0 + y1) / 2, d.az + dz * d.span * um, d.yaw, 0, Math.atan2(y1 - y0, len), Math.hypot(len, y1 - y0), 1, 1);
        }
        for (let k = 0; k < nL; k++) {
          const u = (k + 0.5) / nL, sw = Math.sin(t * 1.7 + d.ph + k * 0.7) * 0.07;
          col.set(k % 2 ? 0xfff0dc : 0xff3a24).convertSRGBToLinear().multiplyScalar(night ? 1.45 : 1.1);
          tm.lan.setColorAt(nl, col);
          setX(tm.lan, nl, d.ax + dx * d.span * u, yAt(u) - 0.38, d.az + dz * d.span * u, d.yaw, sw, 0, 1, 1, 1);
          setX(tm.lanCap, nl++, d.ax + dx * d.span * u, yAt(u) - 0.38, d.az + dz * d.span * u, d.yaw, sw, 0, 1, 1, 1);
        }
      } else if (d.k === "orb" && no < 56) {
        // 頭の上 4m あたりに浮かぶ(カメラの横を通るときは、まわりの光を消す。昼は青と水色、夜は水色と星の黄色)
        const y = d.y + 4.2 + Math.sin(t * 1.2 + d.ph) * 0.28, k = 1 + 0.14 * Math.sin(t * 3 + d.ph);
        const fade = Math.min(1, Math.max(0, (Math.hypot(d.x - cp.x, y - cp.y, d.z - cp.z) - 3) / 8));
        col.set(d.n % 4 < 2 ? (night ? th.c[1] : 0x4aa8ff) : night ? 0xfff0a0 : 0x8fe0ff).convertSRGBToLinear().multiplyScalar(night ? 1.6 : 1.1);
        tm.orb.setColorAt(no, col), tm.orbHalo.setColorAt(no, col.multiplyScalar(fade));
        setX(tm.orb, no, d.x, y, d.z, 0, 0, 0, 1, 1, 1);
        setX(tm.orbHalo, no++, d.x, y, d.z, 0, 0, 0, k, k, k);
      } else if (d.k === "fans") {
        for (const b of d.bar) {
          if (nb >= 48) break;
          if (hide(b.x, b.z, 0.8, 2.2)) continue;
          col.set(th.c[b.n % 2]);
          tm.barPanel.setColorAt(nb, col);
          setX(tm.bar, nb, b.x, b.y, b.z, b.yaw, 0, 0, 1, 1, 1);
          setX(tm.barPanel, nb++, b.x, b.y, b.z, b.yaw, 0, 0, 1, 1, 1);
        }
        if (rel < 170 && rel > -40) fansUp(d, s.t);
        // 選手(自分も、ほかの人も)が近づくと、拍手をしたり、手を振ったり、跳ねたりする
        if (d.ppl) {
          let q = 1e9;
          for (const r of R) if (d.a + d.len - r.along > -30) q = Math.min(q, d.a - r.along);
          for (const p of d.ppl) p.step(real, q < p.from ? 1 : 0);
        }
      }
    }
    const set = (m, n, c) => ((m.count = n), (m.instanceMatrix.needsUpdate = true), c && n && m.instanceColor && (m.instanceColor.needsUpdate = true));
    for (const k in tm.nob) set(tm.nob[k], cnt[k]);
    set(tm.nobPole, np), set(tm.bonPost, nbo), set(tm.bonShade, nbo, 1), set(tm.ring, nr, 1), set(tm.ringGlow, nr, 1), set(tm.ringFoot, nf, 1);
    set(tm.lanPole, nlp), set(tm.rope, nro), set(tm.lan, nl, 1), set(tm.lanCap, nl), set(tm.orb, no, 1), set(tm.orbHalo, no, 1), set(tm.bar, nb), set(tm.barPanel, nb, 1);
    // 舞う粒(桜吹雪の区間は花びら、星くず・ネオンの区間は光の粒)
    const th = THEMES[secs[Math.max(0, secIx)].key], cam = cp, P = tm.dustP;
    tm.dust.visible = !!th.dust;
    if (tm.dust.visible) {
      tm.dust.material.color.setRGB(th.dust[0], th.dust[1], th.dust[2]);
      tm.dust.material.size = th.size;
      tm.dust.material.opacity = night && th !== THEMES.sakura ? 1 : 0.9;
      const wrap = (v, c, h) => c + ((((v - c + h) % (2 * h)) + 2 * h) % (2 * h)) - h;
      for (let i = 0; i < tm.NP; i++) {
        const j = i * 3;
        P[j] = wrap(P[j] + Math.sin(t * 0.7 + i) * real * 0.7 + real * 0.4, cam.x, 20);
        P[j + 1] = wrap(P[j + 1] - th.fall * real * (0.6 + (i % 5) * 0.18), cam.y + 3, 8);
        P[j + 2] = wrap(P[j + 2] + Math.cos(t * 0.6 + i * 1.3) * real * 0.7, cam.z, 20);
      }
      tm.dust.geometry.attributes.position.needsUpdate = true;
    }
  }

  // ---------- アイテムを決める(後ろの人ほど強いもの。自分もほかの選手も、同じ決まりで引く) ----------
  // 順位(rk)と、先頭との差(gap m)の両方で決める。
  // 1) 一発逆転のアイテム(アシスト列車・峠おろし・逆風)が出る割合(bigP) = 差の重み × 順位の重み。1位・2位には出ない。
  //    差の重み: 先頭から 30m までは 0。そこから増えて、220m で頭打ち。順位の重み(頭打ちの高さ): 3位 32% 〜 最下位 78%。
  //    だから、最下位でも先頭のすぐ後ろなら出ない(50m 差で約5%)。大きく離された最下位なら、4回に3回は逆転アイテム
  // 2) 出なかったときは、ふつうのアイテム。上位ほど守り(ベスト・コーン)、下位ほどダッシュ(追い風・スリップストリーム)が多い
  const BIGW = { train: 0.45, jet: 0.3, head: 0.25 };
  function bigP(rk, gap) {
    if (rk < 3 || R.length < 4) return 0;
    const n = Math.max(0, Math.min(1, ((gap || 0) - 30) / 190));
    return Math.pow(n, 1.2) * (0.32 + (0.46 * (rk - 3)) / Math.max(1, R.length - 3));
  }
  function choose(rk, gap) {
    if (rnd() < bigP(rk, gap)) {
      let x = rnd();
      for (const k of BIGK) if ((x -= BIGW[k]) <= 0) return k;
      return BIGK[0];
    }
    const q = (rk - 1) / Math.max(1, R.length - 1); // 0=1位、1=最下位
    // 2026-12-06 の6つ: 前へ投げる物(ミラー・ふうせん)は後ろの人ほど、守り・後ろへの仕掛け(ベル・花火)は前の人ほど出やすい。焼きいも・おみくじは、どこでも
    const w = { wind: 0.8 + 4 * q, gel: 2 + q, draft: rk === 1 ? 0 : 0.3 + 4 * q, splash: rk === 1 ? 0.4 : 2 + q, cone: 3 - 2 * q, vest: 3 - 2.2 * q, mir: rk === 1 ? 0.3 : 1 + 0.8 * q, imo: 1 + 0.4 * q, kuji: 1.2, bal: rk === 1 ? 0.3 : 1 + q, bell: 1.6 - 0.8 * q, fire: 1.4 - 0.6 * q };
    let sum = 0;
    for (const k of SMALLK) sum += w[k];
    let x = rnd() * sum;
    for (const k of SMALLK) if ((x -= w[k]) <= 0) return k;
    return "wind";
  }
  // 順位の並び: ゴールした人(早い順)→ 走っている人(前から)→ 脱落した人(あとまで残った人が上)。o が r より上なら true
  function before(o, r) {
    if (o.dnf || r.dnf) return o.dnf && r.dnf ? o.dnfAt > r.dnfAt : !o.dnf;
    if (o.done || r.done) return o.done && r.done ? o.ft < r.ft : o.done;
    return o.along > r.along;
  }
  const byRank = (a, b) => (before(a, b) ? -1 : before(b, a) ? 1 : 0);
  // もう競っていない人(ゴールした・脱落した)。当てる相手・押し合い・アイテムを拾う人から外す
  const out = (r) => !r || r.done || r.dnf;
  function rankOf(r) {
    let n = 1;
    for (const o of R) if (o !== r && before(o, r)) n++;
    return n;
  }
  function behindOf(r, maxD) {
    let best = null, bd = maxD;
    for (const o of R) {
      if (o === r || out(o)) continue;
      const d = r.along - o.along;
      if (d > 0.5 && d < bd) (bd = d), (best = o);
    }
    return best;
  }
  function aheadOf(r, maxD) {
    let best = null, bd = maxD;
    for (const o of R) {
      if (o === r || out(o)) continue;
      const d = o.along - r.along;
      if (d > 0.5 && d < bd) (bd = d), (best = o);
    }
    return best;
  }

  // コンボをねらう: 前の選手のうち、このアイテムと反応する「しるし」が付いている人と、あと少しで転ぶ人を先にねらう(少し遠くても)
  const RXW = { splash: ["hotT", "revT"], mir: ["wetT"], bal: ["hotT", "gustT"], imo: ["wetT", "balT", "gustT"] };
  function aimAt(r, k, maxD, quiet) {
    const ws = RXW[k];
    let best = null, bs = 1e9;
    for (const o of R) {
      if (o === r || out(o)) continue;
      const d = o.along - r.along;
      if (d <= 0.5 || d >= maxD) continue;
      let sc = d;
      if (ws && !o.crash && o.shieldT <= 0 && o.invT <= 0) {
        if (ws.some((w) => o[w] > 1.2)) sc -= 45; // 届くまでに消えないくらい残っている
        if (o.gut <= (DMG[k] || 8) * 1.5) sc -= 25;
      }
      if (sc < bs) (bs = sc), (best = o);
    }
    if (best && isMe(r) && !quiet) {
      const n = aheadOf(r, maxD);
      if (n && n !== best) pop(`🎯 ねらいやすい ${snOf(best)}へ`, "#ffd23d");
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

  // 当たらない・防いだ: 走り終えた人・落車中・復帰の直後・アシスト列車の間は、だまって外れる。ベストは1回だけ防ぐ(true なら防いだ)
  function blocked(r, by) {
    if (out(r) || r.crash || r.invT > 0 || r.towT > 0) return true;
    if (r.shieldT > 0) {
      r.shieldT = 0;
      if (near(r)) burst(r, "vest");
      if (isMe(r)) pop("ベストが防いだ!", "#7dffb0"), snd("shield");
      else if (by && isMe(by)) pop(`${r.name}のベストに防がれた`, "#7dffb0"), snd("shield");
      return true;
    }
    return false;
  }
  const snOf = (x) => (isMe(x) ? "YOU" : x.kind === "rival" ? short(x.name) : x.name);

  // ---------- レースデュエル: ダメージ・コンボ・転倒・脱落 ----------
  // ダメージ(ガッツ)を受ける。by: 当てた人(車・壁など、自分で転んだときは null)。
  // 同じ人に2.5秒以内に続けて当てると「コンボ」: 2回目 ×1.25・3回目 ×1.5・4回目から ×2(だれが当てても数える)。
  // ガッツが0になったら転倒。最後に当てた人(3.5秒以内)が「倒した」人(押し出してコースアウトさせても、倒したことになる)
  const CMBK = [1, 1, 1.25, 1.5, 2];
  // dK: コースが短いほど少し強く(短いレースでも、転倒・脱落が起きるように)。自分が受ける分は、強さの設定で変える(D.dme)
  let gutFlash = 0, nElim = 0, dK = 1, dst = { rx: {}, down: {}, cmb: [0, 0, 0, 0, 0], dm: {}, dmMe: 0 }; // dst: 試験用の数(反応・転倒の原因・コンボの長さ)
  // 自分の走りの数(ゴールの画面に出す): 抜いた回数・いちばん速かった速さ(m/秒)・相手に当てた回数
  let tally = { pass: 0, top: 0, hit: 0 };
  // ゴールのあとの走り抜け(coast・after): 自分がゴールしてからの秒・ゴールした人の数(止まる場所を、着いた順に手前へずらす)
  let aftT = 0, nFin = 0, toldRk = 0; // toldRk: 最後に知らせた自分の順位(0 = まだ)
  function dmg(r, n, by, why) {
    if (!on || out(r) || !(n > 0) || cdT > 0 || (r.crash && r.crash.ko)) return 0; // 転倒している間は、それ以上減らない
    const t = C.sim.t, atk = by && by !== r ? by : null;
    if (r.cmbT > 0 && (atk || r.cmb > 0)) r.cmb++;
    else r.cmb = atk ? 1 : 0;
    r.cmbT = 2.5;
    if (atk) (r.lastBy = atk), (r.lastByT = t);
    if (atk && isMe(atk)) tally.hit++;
    const k = CMBK[Math.min(4, r.cmb)] || 1, d = Math.max(1, Math.round(n * k * dK * (isMe(r) ? D.dme || 1 : 1)));
    dst.cmb[Math.min(4, r.cmb)]++;
    dst.dm[why] = (dst.dm[why] || 0) + d;
    if (isMe(r)) dst.dmMe += d;
    r.gut = Math.max(0, r.gut - d);
    r.gutHold = 0.5; // 減った分(白い帯)は、少し待ってから縮む
    const kb = r.lastBy && t - r.lastByT < 3.5 ? r.lastBy : null;
    if (!numMute && !isMe(r) && near(r)) num(r, r.cmb >= 2 ? `${r.cmb}コンボ −${d}` : `−${d}`, r.cmb >= 2 ? "#ffd23d" : "#ff8080", r.cmb >= 3 ? 1.3 : r.cmb >= 2 ? 1.12 : 1);
    if (isMe(r)) gutFlash = 1;
    if (kb && isMe(kb) && r.cmb >= 2 && r.gut > 0) pop(`${r.cmb}コンボ! ×${k}`, "#ffd23d"), snd("combo", r.cmb);
    if (r.gut <= 0) down(r, why);
    return d;
  }
  // ガッツが0: 転倒(3秒)。ハートが1つ減る(起き上がるとガッツは満タン)。ハートがなくなったら脱落
  function down(r, why) {
    const t = C.sim.t, by = r.lastBy && t - r.lastByT < 3.5 && r.lastBy !== r ? r.lastBy : null, fin = r.cmb >= 3;
    if (r.crash) r.crash.T = Math.max(r.crash.T, 3); // 車・壁で転んだ: そのまま転倒に
    else if (!crashStart(r, "ko", rnd() < 0.5 ? -1 : 1)) return void (r.gut = 1); // いまは転べない(アシスト列車など): 1だけ残す
    r.crash.ko = true;
    dst.down[why] = (dst.down[why] || 0) + 1;
    r.gut = 0;
    r.hearts = Math.max(0, r.hearts - 1);
    r.nDown++;
    (r.cmb = 0), (r.cmbT = 0);
    if (by) by.nKO++;
    const last = r.hearts <= 0, nm = snOf(r);
    if (near(r)) num(r, last ? "脱落!" : fin ? "フィニッシュ!" : "ダウン!", last ? "#ff4f6a" : "#ffd23d", 1.6);
    feed(`${by ? snOf(by) + " → " : ""}${nm} ${last ? "脱落!" : `ダウン(ハート残り${r.hearts})`}${fin ? " フィニッシュ" : ""}`, last ? "#ff6a6a" : "#ffd23d");
    rowFx(r, last ? "✕" : "↓", last ? "#ff4f6a" : "#ffb020");
    if (isMe(r)) {
      shakeT = 0.9;
      if (!last) shout("ダウン!", `ハート残り ${r.hearts}${by ? `(${snOf(by)}に倒された)` : ""}`, "#ff6a6a");
    } else if (by && isMe(by)) {
      shout(last ? "脱落させた!" : fin ? "フィニッシュ!" : "KO!", last ? `${nm}は脱落` : `${nm}がダウン(ハート残り${r.hearts})`, "#ffd23d");
      snd("ko");
      swing("hit", r);
    } else if (near(r)) snd("ko", 0.35);
    if (by && !out(by)) koReward(by, fin);
    drawTag(r);
    if (last) eliminate(r, by);
  }
  // 脱落: 道ばたに止まる(順位は、脱落した人の中で、あとまで残った人が上)。自分は、順位なしで走り続けられる
  function eliminate(r, by) {
    r.dnf = true;
    r.dnfAt = raceT + nElim++ * 1e-3;
    Object.assign(r, { item: null, imoT: 0, balT: 0, revT: 0, bellT: 0, shieldT: 0, boostT: 0, magT: 0, mag: null, sprOn: false, wetT: 0, hotT: 0, gustT: 0, dragT: 0, cmb: 0, cmbT: 0 });
    if (isMe(r)) {
      (rollT = 0), (rollPick = null);
      shout("脱落…", "ハートがなくなった。ここからは順位なしで走れます(R 長押しで やり直し)", "#ff6a6a");
      snd("elim");
    } else if (near(r)) snd("elim", by && isMe(by) ? 0.8 : 0.4);
    drawTag(r);
    // 残っているのが1人だけになったら、その人に知らせる(自分なら「生き残り!」)
    const left = R.filter((o) => !o.dnf && !o.done);
    if (left.length === 1 && isMe(left[0])) shout("最後の1人!", "ほかの全員が脱落した。あとはゴールまで", "#ffd23d");
  }
  // 倒したごほうび: アイテムを持っていなければ1つ(自分はルーレット)。フィニッシュ(3コンボ以上)なら2秒のダッシュも
  function koReward(by, fin) {
    if (!by.item && !(isMe(by) && rollT > 0)) {
      const k = choose(rankOf(by), gapLead(by));
      if (isMe(by)) (rollPick = k), (rollBig = !!ITEMS[k].big), (rollT = rollBig ? 2.1 : 1.0);
      else (by.item = k), (by.useT = (0.6 + rnd()) * D.wait), (by.holdT = 0);
    }
    by.boostT = Math.max(by.boostT, fin ? 2 : 0.8);
    if (!by.crash) (by.gut = Math.min(GUT0, by.gut + 20)), (by.gutLag = Math.max(by.gutLag, by.gut)); // 倒すと元気が出る(ガッツ +20)
  }
  // 当たったときの強さ: [速さが何割落ちるか, ふらつく秒, 順位表のしるし, 足もとの輪の色, 音]
  const HITK = {
    splash: [0.4, 1.4, "💧", 0x6fd0ff, "splash"], cone: [0.32, 1.0, "✸", 0xff7ac0, "pop"], imo: [0.38, 1.3, "♨", 0xff9a4d, "atsu"], fire: [0.3, 1.2, "✹", 0xff8a3d, "bang"],
    meteor: [0.55, 1.6, "☄", 0xff6a2a, "atsu"], rock: [0.42, 1.2, "◆", 0xc9a27a, "bonk"], lava: [0.28, 1.0, "♨", 0xff8a3d, "atsu"],
  };
  // 落ちてくる物(js/hazard.js)の名前と、自分に当たったときの文字
  const HZN = {
    meteor: { name: "隕石", col: "#ff7a4a", me: "隕石が直撃!", tip: "赤い輪が出たら、輪の外へ" },
    rock: { name: "落石", col: "#ffc23a", me: "岩に ぶつかった!", tip: "黄色い輪と、道に残った岩をよけよう" },
    lava: { name: "溶岩", col: "#ff9a3d", me: "溶岩を かぶった!", tip: "だいだいの輪をよけよう" },
  };
  // 当たった(水しぶき・コーン・焼きいも・ねずみ花火・落ちてくる物)。ベストがあれば1回だけ防ぐ
  function hit(r, kind, by) {
    if (blocked(r, by)) return false;
    const K = HITK[kind] || [0.25, 1.0, "✸", 0xff7ac0, "pop"], hz = HZN[kind], hot = kind === "imo" || kind === "fire" || kind === "meteor" || kind === "lava";
    mulV(r, 1 - K[0] * Math.min(1.25, 80 / r.bk.mass));
    r.wobT = K[1];
    r.spinT = r.spinD = 1; // 自転車がくるっと回る(約1秒。spinD: 回る時間。leanAdd が、進み具合を出すのに使う)
    r.spinDir = rnd() < 0.5 ? -1 : 1;
    if (r.item && rnd() < 0.5) dropItem(r, false); // 当たると、半分の割合で持っていたアイテムを落とす
    const item = hz || ITEMS[HITK[kind] ? kind : "cone"], sn = (x) => (x.kind === "rival" ? short(x.name) : x.name);
    if (near(r)) burst(r, hot ? "fire" : kind), burst(r, "spark"), burst(r, "dust"), burst(r, "star"), wave(r, K[3]);
    // 順位表: 当たった選手の行が光る。下に「だれ → だれ に 何が命中」
    rowFx(r, K[2]);
    if (kind === "imo") feed(by && by !== r ? `${sn(r)} の焼きいもが あちち!(${sn(by)}から)` : `${sn(r)} の焼きいもが あちち!`, item.col);
    else feed(by && by !== r ? `${sn(by)} → ${sn(r)} に ${item.name}命中!` : `${sn(r)} が ${item.name}に当たった`, item.col);
    if (isMe(r)) {
      shakeT = 0.6;
      if (hot) burnT = 0.9;
      else hitFlash = kind === "splash" ? 1 : 0.4;
      snd(K[4]);
      if (kind === "imo") shout("あちちっ!", "焼きいもが はじけた", "#ff9a4d");
      else if (hz) shout(hz.me, hz.tip, hz.col);
      else shout("やられた!", by && by !== r ? `${sn(by)}の${item.name}` : item.name, "#ff7ab0");
      swing("me", r);
    } else if (by && isMe(by)) {
      snd(K[4]);
      snd("rank");
      shout("HIT!", kind === "imo" ? `${sn(r)}の焼きいもが あちち!` : `${sn(r)}に命中`, "#7fe0ff");
      swing("hit", r);
    } else if (near(r)) snd(K[4], 0.5);
    // ダメージ(続けて当てるとコンボ)と、しるし(水しぶき 💧ぬれ・花火と焼きいも・隕石と溶岩 🔥あつい)
    dmg(r, DMG[kind] || 8, by, kind);
    if (kind === "splash") mark(r, "wet", by);
    else if (hot) mark(r, "hot", by);
    return true;
  }

  // ---------- しるし と 反応 ----------
  // 当たると4秒「しるし」が付く: 💧ぬれ(水しぶき・水たまり)・🔥あつい(花火・焼きいも)・🍃かぜ(逆風・峠おろしの人に抜かれる)。
  // 🎈(でかふうせん)・🌀(あべこべミラー)は、その効果の間ずっと しるし になる。ちがう しるし が重なると「反応」が起きる:
  //   💧+🔥 湯けむり(道に湯気が残り、中に入ると前が見えない)・🎈+🔥 大破裂(大きなダメージで横へ吹っ飛ぶ)・🎈+🍃 風船とばし(後ろへ引っぱられる)・
  //   🔥+🍃 火の竜巻(まわりの人にも🔥がうつる。うつった先でも反応する)・🌀+💧 つるりん(スピン)
  const MKN = { wet: ["💧ぬれ", "#6fd0ff"], hot: ["🔥あつい", "#ff8a3d"], gust: ["🍃かぜ", "#9fe8b0"], bal: ["🎈ふうせん", "#ff7ac8"], rev: ["🌀あべこべ", "#c9a8ff"] };
  const RX = {
    steam: { name: "湯けむり", col: "#eaf6ff", n: 14, sub: "湯気で前が見えない" },
    burst: { name: "大破裂", col: "#ff5fa8", n: 50, sub: "ふうせんが熱で はじけた" },
    fly: { name: "風船とばし", col: "#9fe8ff", n: 16, sub: "ふうせんが風に引っぱられる" },
    whirl: { name: "火の竜巻", col: "#ff8a3d", n: 18, sub: "まわりにも🔥がうつる" },
    slip: { name: "つるりん", col: "#9fd8ff", n: 22, sub: "あべこべで ぬれた道…スピン" },
  };
  let rxDepth = 0, numMute = false;
  function mark(r, mk, by) {
    if (out(r) || r.crash || cdT > 0) return null;
    const has = { wet: r.wetT > 0, hot: r.hotT > 0, gust: r.gustT > 0, bal: r.balT > 0, rev: r.revT > 0 };
    const pair = (a, b) => (mk === a && has[b]) || (mk === b && has[a]);
    const rx = pair("hot", "bal") ? "burst" : pair("hot", "wet") ? "steam" : pair("gust", "bal") ? "fly" : pair("hot", "gust") ? "whirl" : pair("wet", "rev") ? "slip" : null;
    if (rx && rxDepth < 3) return react(r, rx, by), rx;
    if (mk === "wet") r.wetT = 4;
    else if (mk === "hot") r.hotT = 4;
    else if (mk === "gust") r.gustT = 4;
    const nm = MKN[mk];
    // 新しく付いたしるしを、頭の上に小さく出す。自分が付けたときは、何と反応するかも知らせる
    if (nm && (mk === "wet" || mk === "hot" || mk === "gust") && !isMe(r) && near(r)) num(r, nm[0], nm[1], 0.85);
    if (isMe(r) && (mk === "wet" || mk === "hot" || mk === "gust") && by) pop(`${nm[0]} がついた(4秒)`, nm[1]);
    if (by && isMe(by) && !isMe(r)) feed(`${snOf(r)}に ${nm[0]} → ${{ wet: "🔥か🌀", hot: "💧🎈🍃", gust: "🎈か🔥", bal: "🔥か🍃", rev: "💧" }[mk]}を当てると反応`, nm[1]);
    return null;
  }
  function react(r, rx, by) {
    const X = RX[rx], side = r.side > (r.lo + r.hi) / 2 ? 1 : -1;
    dst.rx[rx] = (dst.rx[rx] || 0) + 1;
    rxDepth++;
    try {
      if (rx === "steam") (r.wetT = r.hotT = 0), addSteam(r.along, r.side, by);
      else if (rx === "burst") {
        (r.balT = 0), (r.hotT = 0);
        r.pushV += side * 3.4;
        r.shoveT = Math.max(r.shoveT, 1.2); // 道の外まで飛ばされることがある
        r.wobT = Math.max(r.wobT, 1.6);
        r.spinT = r.spinD = 1.1;
        r.spinDir = side;
        mulV(r, 0.72);
        if (near(r) && G) posOf(r, G.v3), starBurst(G.v3.x, G.v3.y + 2.6, G.v3.z, PAL.bal, 46, 5.5), starBurst(G.v3.x, G.v3.y + 1.4, G.v3.z, PAL.fire, 26, 4), wave(r, 0xff5fa8);
      } else if (rx === "fly") {
        (r.balT = 0), (r.gustT = 0);
        r.dragT = 1.8;
        r.wobT = Math.max(r.wobT, 1);
        if (near(r) && G) flyAway(r);
      } else if (rx === "whirl") {
        (r.gustT = 0), (r.hotT = 4);
        whirlAt(r);
        // まわり(前後5m・左右2.2m)の人にも 🔥 がうつる(うつった先で、また反応することがある)
        for (const o of R) {
          if (o === r || out(o) || o.crash || o.invT > 0 || o.towT > 0 || Math.abs(o.along - r.along) > 5 || Math.abs(o.side - r.side) > 2.2) continue;
          dmg(o, 14, by, "whirl");
          if (!o.crash) mark(o, "hot", by);
        }
      } else if (rx === "slip") {
        (r.wetT = 0), (r.spinT = r.spinD = 1.3), (r.spinDir = rnd() < 0.5 ? -1 : 1);
        r.wobT = Math.max(r.wobT, 1.4);
        mulV(r, 0.75);
        if (near(r)) burst(r, "splash");
      }
      feed(`${by && by !== r ? snOf(by) + " → " : ""}${snOf(r)}: ${X.name}!`, X.col);
      rowFx(r, "!", X.col);
      if (isMe(r)) shout(`${X.name}!`, X.sub, X.col), snd(rx === "burst" ? "boom" : "react"), (shakeT = Math.max(shakeT, rx === "burst" ? 0.8 : 0.4));
      else if (by && isMe(by)) shout(`${X.name}!`, `${snOf(r)}に反応! ${X.sub}`, X.col), snd(rx === "burst" ? "boom" : "react"), swing("hit", r);
      else if (near(r)) snd(rx === "burst" ? "boom" : "react", 0.4);
      numMute = true;
      const d = dmg(r, X.n, by, rx);
      numMute = false;
      if (near(r) && !isMe(r)) num(r, d ? `${X.name}! −${d}` : `${X.name}!`, X.col, 1.4);
    } finally {
      numMute = false;
      rxDepth--;
    }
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
      const t = aimAt(r, k, 100);
      throwAt(r, t);
      if (isMe(r)) snd("throw");
    } else if (k === "cone") {
      dropCone(r);
      if (isMe(r)) snd("drop"), pop("紙吹雪コーンを置いた", "#ff5fa8");
    } else if (k === "vest") {
      r.shieldT = 14;
      if (isMe(r)) snd("shield"), pop("ウインドベスト!", "#7dffb0");
    } else if (k === "train") {
      // アシスト列車: チームの3人の列が前に出て、高速で引いてくれる(最高 72km/h。角は自動で落とす)。先頭との差が大きいほど長い(5〜15秒)。その間は、当たらない・落車しない
      r.towT = r.towT0 = Math.max(5, Math.min(15, 4 + gapLead(r) / 22));
      (r.wobT = 0), (r.headT = 0);
      if (isMe(r)) snd("jack"), shout("アシスト列車!", `チームの列が ${r.towT.toFixed(0)}秒 引いてくれる`, "#ffd23d");
    } else if (k === "jet") {
      // 峠おろし: 8秒の強い追い風(ふつうのダッシュより速い: +2.5 m/s)。横風に流されない
      r.jetT = 8;
      r.boostT = Math.max(r.boostT, 8);
      if (isMe(r)) snd("boost"), shout("峠おろし!", "8秒の強い追い風", "#7dffb0");
    } else if (k === "head") {
      // 逆風: 自分より前の全員に向かい風。先頭がいちばん強く長い(6秒・20km/hまで落ちる)、すぐ前の人は弱く短い(4.5秒)。ベストで防げる
      const tg = R.filter((o) => o !== r && !out(o) && o.along > r.along + 1).sort((a, b) => b.along - a.along);
      tg.forEach((o, j) => headHit(o, r, 1 - 0.5 * (tg.length > 1 ? j / (tg.length - 1) : 0)));
      if (isMe(r)) snd("boost"), shout("逆風!", tg.length ? `前の ${tg.length}人に向かい風` : "前にだれもいない…", "#9fb4ff");
    } else if (k === "mir") {
      // あべこべミラー: すぐ前(70m以内)の選手へ、まっすぐ速く飛ぶ
      const t = aimAt(r, k, 70);
      throwAt(r, t, "mir");
      if (isMe(r)) snd("throw"), snd("mirror", 0.4), t || pop("前にだれもいない…", ITEMS.mir.col);
    } else if (k === "imo") {
      // あつあつ焼きいも: 近くの選手へ投げる(前を先に。いなければ後ろ)。近くにだれもいなければ、持ったまま
      const t = aimAt(r, k, 35) || behindOf(r, 20) || aimAt(r, k, 120) || behindOf(r, 80);
      if (!t) {
        r.item = k;
        if (isMe(r)) pop("近くにだれもいない(焼きいもは持ったまま)", ITEMS.imo.col);
        return false;
      }
      throwAt(r, t, "imo");
      if (isMe(r)) snd("throw"), pop(`焼きいも → ${snOf(t)}`, ITEMS.imo.col);
    } else if (k === "kuji") {
      kuji(r);
    } else if (k === "bal") {
      // でかふうせん: すぐ前(70m以内)の選手へ、ふわっと飛んでいって付く
      const t = aimAt(r, k, 70);
      throwAt(r, t, "bal");
      if (isMe(r)) snd("inflate", 0.5), t || pop("前にだれもいない…", ITEMS.bal.col);
    } else if (k === "bell") {
      r.bellT = 12;
      if (isMe(r)) snd("bell"), pop("やまびこベル! 投げられた物を1回はね返す(12秒)", ITEMS.bell.col);
    } else if (k === "fire") {
      dropFire(r);
      if (isMe(r)) snd("fire"), pop("ねずみ花火! 後ろの選手を追いかける", ITEMS.fire.col);
    }
    // 逆転アイテムは、だれが使ったかを、順位表(行が金色に光って ★)と知らせで出す(自分が使ったときも)
    if (ITEMS[k].big) {
      const nm = isMe(r) ? "YOU" : r.kind === "rival" ? short(r.name) : r.name;
      feed(`★ ${nm} が ${ITEMS[k].name}!`, ITEMS[k].col);
      rowFx(r, "★", "#ffb020");
      if (!isMe(r)) pop(`★ ${nm}: ${ITEMS[k].name}!`, ITEMS[k].col), snd("jack", 0.35);
    }
    if (!isMe(r) && near(r) && C.ticker && TICK.has(k)) C.ticker(`${r.name}: ${ITEMS[k].name}`, "opp");
    return true;
  }
  const TICK = new Set(["splash", "cone", "draft", "mir", "imo", "kuji", "bal", "bell", "fire"]); // ほかの選手が使ったら、知らせに出すもの
  function headHit(o, by, st) {
    if (o.towT > 0 || o.crash) return;
    if (o.shieldT > 0) {
      o.shieldT = 0;
      if (near(o)) burst(o, "vest");
      if (isMe(o)) snd("shield"), pop("ベストが逆風を防いだ!", "#7dffb0");
      return;
    }
    (o.headT = 3 + 3 * st), (o.headK = st), (o.boostT = 0), (o.jetT = 0), (o.sprOn = false);
    rowFx(o, "≋");
    if (isMe(o)) {
      const nm = by.kind === "rival" ? short(by.name) : by.name;
      shout("向かい風!", `${nm}の逆風 ${o.headT.toFixed(0)}秒`, "#9fb4ff"), snd("down");
    }
    dmg(o, DMG.head, by, "head");
    mark(o, "gust", by); // 🍃(🎈・🔥と反応する)
  }
  // 投げる(kind: splash 水しぶき・mir ミラー・imo 焼きいも・bal ふうせん)。refl: やまびこベルにはね返された物(もうはね返らない)
  function throwAt(r, t, kind, refl) {
    const sh = shots.find((x) => !x.on) || (shots.length < 10 ? (shots[shots.length] = { on: false }) : null);
    if (!sh) return;
    const kd = kind || "splash", d = t ? Math.abs(t.along - r.along) : 40;
    const T = kd === "mir" ? 0.2 + d / 150 : kd === "bal" ? 0.45 + d / 70 : kd === "imo" ? 0.35 + d / 80 : 0.35 + d / 95;
    Object.assign(sh, { on: true, kind: kd, refl: !!refl, from: r, to: t, t: 0, T, sx: null, along: r.along, side: r.side, bot: -1 });
  }
  // 投げた物が着いた。相手がやまびこベルを鳴らしていれば、1回だけ投げた人へはね返す
  function land(sh) {
    const t = sh.to, by = sh.from, kd = sh.kind || "splash";
    if (out(t)) return;
    if (t.bellT > 0 && by && by !== t && !out(by) && !sh.refl && !t.crash && !(t.towT > 0)) {
      t.bellT = 0;
      bellFx(t, by, kd);
      throwAt(t, by, kd, true);
      return;
    }
    if (kd === "splash") hit(t, "splash", by);
    else if (kd === "mir") mirHit(t, by);
    else if (kd === "bal") balHit(t, by);
    else if (kd === "imo") {
      if (blocked(t, by)) return;
      if (t.imoT > 0) {
        // もう持っている人に、もう1個: 残りの時間が2秒へる
        t.imoT = Math.max(1.2, t.imoT - 2);
        rowFx(t, "♨");
        if (isMe(t)) shout("焼きいもが もう1個!", `あと ${t.imoT.toFixed(1)}秒`, ITEMS.imo.col), snd("atsu", 0.6);
        return;
      }
      imoTake(t, by, by, 7);
    }
  }
  function bellFx(r, by, kd) {
    const nm = ITEMS[kd].name, loud = isMe(r) || isMe(by);
    if (near(r)) burst(r, "bell"), wave(r, 0xffd84a);
    if (loud || near(r)) snd("bell", loud ? 1 : 0.4);
    rowFx(r, "🔔");
    feed(`${snOf(r)} のやまびこベル! ${nm}が ${snOf(by)} へ`, ITEMS.bell.col);
    if (isMe(r)) shout("やまびこ!", `${nm}を ${snOf(by)} へはね返した`, ITEMS.bell.col);
    else if (isMe(by)) shout("はね返された!", `${snOf(r)}のやまびこベル`, ITEMS.bell.col);
  }
  // あべこべミラー: 3.5秒、ハンドルの左右が逆になる(自分: ←→ が逆。ほかの選手: ふらふら左右へ・少し遅くなる)
  function mirHit(r, by) {
    if (blocked(r, by)) return;
    (r.revT = 3.5), (r.revJ = 0);
    rowFx(r, "⇄");
    feed(by && by !== r ? `${snOf(by)} → ${snOf(r)} に あべこべミラー!` : `${snOf(r)} が あべこべに`, ITEMS.mir.col);
    if (near(r)) burst(r, "mir"), wave(r, 0xb98cff);
    if (isMe(r)) shout("あべこべ!", "3.5秒、←→ が逆になる", ITEMS.mir.col), snd("mirror"), (shakeT = Math.max(shakeT, 0.3));
    else if (by && isMe(by)) shout("あべこべ!", `${snOf(r)}のハンドルが逆に`, ITEMS.mir.col), snd("mirror"), swing("hit", r);
    else if (near(r)) snd("mirror", 0.35);
    dmg(r, DMG.mir, by, "mir");
    mark(r, "rev", by); // 🌀(💧と反応する)
  }
  // でかふうせん: 6秒、空気の抵抗が大きくなる(×3)。そのかわり、すぐ後ろの人には大きな風よけになる
  function balHit(r, by) {
    if (blocked(r, by)) return;
    r.balT = 6;
    rowFx(r, "🎈");
    feed(by && by !== r ? `${snOf(by)} → ${snOf(r)} に でかふうせん!` : `${snOf(r)} に でかふうせん`, ITEMS.bal.col);
    if (near(r)) burst(r, "bal"), snd("inflate", isMe(r) || (by && isMe(by)) ? 1 : 0.4);
    if (isMe(r)) shout("でかふうせん!", "6秒、空気の抵抗が大きい(後ろの人には風よけ)", ITEMS.bal.col);
    else if (by && isMe(by)) shout("ふうせん命中!", `${snOf(r)}が重くなる`, ITEMS.bal.col), swing("hit", r);
    dmg(r, DMG.bal, by, "bal");
    mark(r, "bal", by); // 🎈(🔥・🍃と反応する)
  }
  // 焼きいもを持つ(by: はじめに投げた人、from: 渡した人。渡した人へは1.2秒もどせない)
  function imoTake(o, by, from, fuse) {
    Object.assign(o, { imoT: fuse, imoBy: by, imoFrom: from, imoSafe: C.sim.t + 1.2 });
    rowFx(o, "♨");
    if (isMe(o)) shout("焼きいもが来た!", `${fuse.toFixed(0)}秒で あちち! だれかにぶつけて渡せ`, ITEMS.imo.col), snd("atsu", 0.6);
    else if (from && isMe(from)) pop(`焼きいもを ${snOf(o)} に渡した!`, ITEMS.imo.col), snd("toss");
    else if (near(o)) feed(`${from ? snOf(from) + " → " : ""}${snOf(o)} に 焼きいも`, ITEMS.imo.col), snd("toss", 0.4);
  }
  // 持っている人がほかの選手にぶつかると、焼きいもが渡る(残りの時間は少しのびる・最低2.5秒)。ベストで防がれたら持ったまま
  function imoStep(s, dt) {
    for (const h of R) {
      if (!(h.imoT > 0)) continue;
      if (out(h) || h.crash) {
        h.imoT = 0;
        continue;
      }
      if ((h.imoT -= dt) <= 0) {
        h.imoT = 0;
        hit(h, "imo", h.imoFrom && h.imoFrom !== h ? h.imoFrom : null);
        continue;
      }
      for (const o of R) {
        if (o === h || out(o) || o.crash || o.imoT > 0 || (o === h.imoFrom && s.t < h.imoSafe)) continue;
        if (Math.abs(o.along - h.along) > 1.8 || Math.abs(o.side - h.side) > 1.0) continue;
        if (blocked(o, h)) {
          (h.imoFrom = o), (h.imoSafe = s.t + 1.2);
          break;
        }
        const f = h.imoT;
        h.imoT = 0;
        if (near(h)) burst(o, "fire");
        imoTake(o, h.imoBy, h, Math.max(2.5, f + 0.5));
        break;
      }
    }
  }
  // おみくじ: 順位が下の人ほど、大吉が出やすく凶が出にくい。吉は、もう1回アイテム(ルーレット)
  function kuji(r) {
    const s = C.sim, q = (rankOf(r) - 1) / Math.max(1, R.length - 1), x = rnd();
    const pD = 0.1 + 0.12 * q, pC = pD + 0.24, pS = pC + 0.24, pK = pS + 0.18;
    let res, sub, col;
    if (x < pD) (res = "大吉"), (sub = "6秒ダッシュ+守り"), (col = "#ffd23d"), (r.boostT = Math.max(r.boostT, 6)), (r.shieldT = Math.max(r.shieldT, 6));
    else if (x < pC) (res = "中吉"), (sub = "4秒ダッシュ"), (col = "#ffb84d"), (r.boostT = Math.max(r.boostT, 4));
    else if (x < pS) {
      (res = "小吉"), (sub = "スタミナ満タン+小ダッシュ"), (col = "#7fe0ff"), (r.st = 1), (r.boostT = Math.max(r.boostT, 1.5));
      if (isMe(r)) s.stamina = 1;
    } else if (x < pK) {
      (res = "吉"), (sub = "もう1回アイテム"), (col = "#7dffb0");
      let k2 = "kuji";
      for (let n = 0; n < 6 && k2 === "kuji"; n++) k2 = choose(rankOf(r), gapLead(r));
      if (k2 === "kuji") k2 = "wind";
      if (isMe(r)) (rollPick = k2), (rollBig = !!ITEMS[k2].big), (rollT = rollBig ? 2.1 : 1.0);
      else (r.item = k2), (r.useT = 0.8 + rnd()), (r.holdT = 0);
    } else (res = "凶"), (sub = "ふらふら… 少し遅くなる"), (col = "#9fb4ff"), (r.wobT = Math.max(r.wobT, 1.6)), (r.boostT = 0), mulV(r, 0.88);
    if (near(r) && G) {
      posOf(r, G.v3);
      starBurst(G.v3.x, G.v3.y + 1.6, G.v3.z, res === "凶" ? PAL.steam : PAL.kuji, res === "大吉" ? 30 : 16, 3.5);
    }
    rowFx(r, res.slice(0, 1), res === "大吉" ? "#ffb020" : undefined);
    if (isMe(r)) shout(`${res}!`, sub, col), snd("kuji"), snd(res === "凶" ? "down" : res === "大吉" ? "jack" : "got");
    else if (near(r)) feed(`${snOf(r)} のおみくじ: ${res}`, col);
    return res;
  }
  // ねずみ花火: 道に沿って後ろへ走り(6m/秒)、後ろ30m以内のいちばん近い選手へ寄っていく(ジグザグ)。5.5秒で消える
  function dropFire(r) {
    let f = fires.find((x) => !x.on);
    if (!f) {
      if (fires.length < 6) (f = { on: false }), fires.push(f);
      else f = fires.reduce((a, b) => (a.t > b.t ? a : b));
    }
    Object.assign(f, { on: true, along: Math.max(0, r.along - 1.6), side: r.side, owner: r, t: 0, T: 5.5, ph: rnd() * 6.28, eAcc: 0, tgt: null });
  }
  function fireStep(s, dt) {
    for (const f of fires) {
      if (!f.on) continue;
      if ((f.t += dt) > f.T || f.along < 0.5) {
        f.on = false;
        if (G && Math.abs(f.along - s.along) < 80) {
          const q = C.riderPos(f.along, f.side);
          starBurst(q.x, q.y + 0.2, q.z, PAL.fire, 10, 2.2);
        }
        continue;
      }
      f.along -= 6 * dt;
      let tg = null, bd = 30;
      for (const o of R) {
        if (o === f.owner || out(o) || o.crash) continue;
        const d = f.along - o.along;
        if (d > -1 && d < bd) (bd = d), (tg = o);
      }
      f.tgt = tg;
      if (tg) f.side += Math.max(-1, Math.min(1, (tg.side - f.side) * 1.2)) * 2.0 * dt;
      f.side = Math.max(-0.5, Math.min(tg ? tg.hi : 3, f.side + Math.sin(f.t * 9 + f.ph) * 1.4 * dt));
      for (const o of R) {
        if (o === f.owner || out(o) || o.crash || o.invT > 0) continue;
        if (Math.abs(o.along - f.along) < 0.9 && Math.abs(o.side - f.side) < 0.7) {
          f.on = false;
          hit(o, "fire", f.owner);
          break;
        }
      }
    }
  }
  // 湯けむり: 道に4.5秒残る湯気(前後4.5m・左右2.4m)。中に入ると前が見えない(ほかの選手は ゆるめて ふらつく。自分は画面が白くなる)
  function addSteam(along, side, by) {
    let c = steams.find((x) => !x.on);
    if (!c) {
      if (steams.length < 4) (c = { on: false }), steams.push(c);
      else c = steams.reduce((a, b) => (a.t > b.t ? a : b));
    }
    Object.assign(c, { on: true, along, side, t: 0, T: 4.5, by, acc: 0 });
  }
  function steamStep(s, dt) {
    for (const c of steams) {
      if (!c.on) continue;
      if ((c.t += dt) > c.T) {
        c.on = false;
        continue;
      }
      for (const r of R) {
        if (out(r) || r.crash || Math.abs(r.along - c.along) > 4.5 || Math.abs(r.side - c.side) > 2.4) continue;
        r.fogT = 0.5;
        if (!isMe(r)) r.wobT = Math.max(r.wobT, 0.25);
      }
    }
  }
  function dropCone(r) {
    let c = cones.find((x) => !x.on);
    if (!c) {
      if (cones.length < 8) (c = { on: false }), cones.push(c);
      else c = cones.reduce((a, b) => (a.until < b.until ? a : b));
    }
    Object.assign(c, { on: true, along: groundAl(Math.max(0, r.along - 2.6), false), side: r.side, until: C.sim.t + 30, owner: r, safe: C.sim.t + 1.2, x: null });
  }

  // ---------- 走りの計算(sim の1回ごと) ----------
  function step(dt) {
    if (!on || !C) return;
    const s = C.sim;
    if (!s || s.paused || s.done || !R.length) return;
    const L = C.routeLen();
    const M = R[0], RV = R[1];
    if (!started) (started = true), (cdT = 4), (holdAt = performance.now()), (grid = [s.along, s.rAlong]), (pedPrev = !!s.pedal), (pedAt = null);
    // カウントダウン中は、全員スタートの列で止まって待つ(早くこいでも進まない)
    if (cdT > 0) {
      M.along = s.along = grid[0];
      RV.along = s.rAlong = grid[1];
      RV.v = 0;
      raceT = 0;
      rank = rankOf(M);
      // 選手のモデルと、描く準備(city.js の Warm)ができるまでは、信号を始めずに待つ(長くても5秒)。走り出してから作ると、そこで画面が引っかかる
      const prev = cdT, hold = cdT === 4 && (nMake > 0 || (C.ready && !C.ready())) && performance.now() - holdAt < 5000;
      if (!hold) cdT -= dt;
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
    let u = Math.max(-1, Math.min(1, input.r + input.tr - input.l - input.tl + input.gx));
    if (u !== 0) input.lastT = s.t;
    if (M.revT > 0) u = -u; // あべこべミラー: ←→ が逆
    curU = u;
    const manual = s.t - input.lastT < 4;
    autoMe = !!s.auto && !manual;
    M.drift = !!(input.d || input.gd) && !assist && !autoMe && !M.crash && s.v > 4;
    // ハンドル補助なし: 道の線にしばられず、自由に走る(場所と向き)。補助あり・自動: 道の線に沿って、横の位置だけ動かす
    // アシスト列車に引かれている間は、道の線に沿って自動で運ばれる(ハンドルを切らなければ、車・人もよける)
    const towed = M.towT > 0;
    if (!assist && !autoMe && !towed) freeStep(M, dt, u, s);
    else {
      M.free = false;
      if (M.crash) slide(M, dt);
      else if (towed && u === 0 && !autoMe) plan(M, dt), steer(M, dt, null, false);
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
      else if (r.dnf) steer(r, dt, null, true);
      else if (r.done) steer(r, dt, null, false);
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
    gimStep(s, dt);
    // 投げた物(ボトル・ミラー・焼きいも・ふうせん)
    for (const sh of shots) {
      if (!sh.on) continue;
      sh.t += dt;
      if (sh.t >= sh.T) {
        sh.on = false;
        land(sh);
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
        if (out(r) || (r === c.owner && s.t < c.safe)) continue;
        if (Math.abs(r.along - c.along) < 0.9 && Math.abs(r.side - c.side) < 0.62) {
          c.on = false;
          hit(r, "cone", c.owner);
          break;
        }
      }
    }
    fireStep(s, dt);
    imoStep(s, dt);
    steamStep(s, dt);
    if (hzOn()) Hazard.step(s, dt);
    // 時間で減るもの
    for (const r of R) {
      if (r.invT > 0) r.invT -= dt;
      if (r.dropT > 0) r.dropT -= dt;
      if (r.shoveT > 0) r.shoveT -= dt;
      if (r.stumT > 0) r.stumT -= dt;
      if (r.curbT > 0) r.curbT -= dt;
      if (r.hopT > 0) r.hopT -= dt;
      if (r.jetT > 0) r.jetT -= dt;
      if (r.headT > 0) r.headT -= dt;
      if (r.towT > 0 && (r.towT -= dt) <= 0 && isMe(r)) pop("列車が離れた。ここからは自分の脚で!", "#ffd23d");
      if (r.crash) {
        // ジャンプの空中では、起き上がる所(終わりの0.5秒)の手前で待つ: 着地してから起き上がる
        r.crash.t = inAir(r) && r.crash.kind !== "lift" ? Math.max(r.crash.t, Math.min(r.crash.t + dt, r.crash.T - 0.55)) : r.crash.t + dt;
        if (r.crash.t >= r.crash.T) crashEnd(r);
      }
      if (r.shieldT > 0) r.shieldT -= dt;
      if (r.bellT > 0) r.bellT -= dt;
      if (r.revT > 0) r.revT -= dt;
      // しるし・コンボ・ガッツの白い帯(減った分は、少し待ってから縮む)
      if (r.wetT > 0) r.wetT -= dt;
      if (r.hotT > 0) r.hotT -= dt;
      if (r.gustT > 0) r.gustT -= dt;
      if (r.dragT > 0) r.dragT -= dt;
      if (r.fogT > 0) r.fogT -= dt;
      if (r.cmbT > 0 && (r.cmbT -= dt) <= 0) r.cmb = 0;
      if (r.gutHold > 0) r.gutHold -= dt;
      else if (r.gutLag > r.gut) r.gutLag = Math.max(r.gut, r.gutLag - 40 * dt);
      if (r.gutLag < r.gut) r.gutLag = r.gut;
      // 峠おろしの人に、すぐ横を抜かれると 🍃かぜ(🎈・🔥と反応する)
      if (r.jetT > 0 && !out(r) && !r.crash)
        for (const o of R) if (o !== r && !(o.gustT > 0) && !out(o) && !o.crash && !(o.invT > 0) && !(o.towT > 0) && Math.abs(o.along - r.along) < 1.2 && Math.abs(o.side - r.side) < 1.8) mark(o, "gust", r);
      if (r.balT > 0 && (r.balT -= dt) <= 0) {
        // ふうせんが割れる
        if (G && near(r)) {
          posOf(r, G.v3);
          starBurst(G.v3.x, G.v3.y + 3, G.v3.z, PAL.bal, 14, 3);
          snd("bpop", isMe(r) ? 1 : 0.4);
        }
        if (isMe(r)) pop("ふうせんが割れた!", ITEMS.bal.col);
      }
      if (r.wobT > 0) r.wobT -= dt;
      if (r.boostT > 0) r.boostT -= dt;
      if (r.magT > 0) {
        r.magT -= dt;
        // 吸い寄せ: 相手のすぐ後ろ(4m)に来たら、飛び出す
        const t = r.mag;
        if (out(t) || t.along - r.along < 4 || r.magT <= 0) {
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
      if (out(r)) continue;
      if (r.draftCD > 0) {
        r.draftCD -= dt;
        r.draftT = 0;
        continue;
      }
      if (r.v > 4)
        for (const o of R) {
          if (o === r || out(o)) continue;
          const d = o.along - r.along;
          // でかふうせんを付けた人の後ろは、大きな風よけ(少し離れていても・少し横でも入れる。たまるのも速い)
          const bw = o.balT > 0;
          if (d > 0.8 && d < (bw ? 11 : 7) && Math.abs(o.side - r.side) < (bw ? 1.0 : 0.7)) {
            r.drafting = true;
            r.balD = bw;
            // トレイン: 前の選手も、だれかの後ろについている(3人以上の列)。空気の抵抗がさらに減り、たまるのも速い
            r.train = o.drafting ? Math.min(4, (o.train || 1) + 1) : 1;
            break;
          }
        }
      if (!r.drafting) r.train = 0;
      if (!r.drafting) r.balD = false;
      r.draftT = r.drafting ? r.draftT + dt * (r.train >= 2 ? 1.4 : 1) * (r.balD ? 1.6 : 1) : Math.max(0, r.draftT - dt * 0.8);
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
      if (rollT <= 0) {
        (M.item = rollPick), (rollPick = null);
        if (rollBig) snd("jack"), pop(`★ 逆転チャンス! ${ITEMS[M.item].name}`, ITEMS[M.item].col);
        else snd("got");
      }
    }
    // ほかの選手のアイテム
    for (let i = 1; i < R.length; i++) aiItem(R[i], s, dt);
    if (s.auto && !manual && M.item && (M.useT -= dt) <= 0) aiItem(M, s, dt, true);
    // 抜いた・抜かれた
    if (passCD > 0) passCD -= dt;
    // (ライバル R[1] も、ほかの選手と同じに知らせる。前は 2人目から数えていて、ライバルを抜いたときだけ 何も出なかった)
    let jp = null; // この計算のコマで抜いた相手
    for (let i = 1; i < R.length; i++) {
      const r = R[i], rel = M.along - r.along;
      if (r.dnf || M.dnf) (r.armA = r.armB = false);
      else if (r.prevRel != null && Math.abs(rel - r.prevRel) < 40 && s.t > 2) {
        if (rel <= -3) r.armA = true;
        if (rel >= 3) r.armB = true;
        // (この追い抜きで1位に立つなら、すぐ下で「トップ!」の大きな文字を出す。同じ知らせを小さく重ねない)
        if (r.armA && rel > 0.3 && r.prevRel <= 0.3) (r.armA = false), passed(r, s, lastRank !== 1 && raceT > 3 && !M.done && rankOf(M) === 1), (jp = r);
        else if (r.armB && rel < -0.3 && r.prevRel >= -0.3) (r.armB = false), C.ticker && C.ticker(`${r.name}に抜かれた`, "opp");
      }
      r.prevRel = rel;
    }
    rank = rankOf(M);
    if (rank !== lastRank) {
      // 順位が変わった: 上がったら明るい音と「▲」、下がったら低い音と「▼」
      if (raceT > 3 && !M.done && !M.dnf) {
        if (rank === 1) {
          // 抜いて1位に立ったとき: 相手(さっきまで 3m 以上前にいて、いま すぐ後ろにいる人)の名前を、大きな文字に入れる。
          // 追い抜きの線と風の帯も出すが、「OVERTAKE!」の文字は出さない(同じ場所に「トップ!」が出るので)。少しあとの「〇〇を抜いた!」も出さない
          let by = jp;
          if (!by) {
            // (何人か当てはまるときは、いちばん近い人。抜いたばかりの相手は、すぐ後ろにいる)
            for (const r of R) {
              const d = M.along - r.along;
              if (r !== M && !r.dnf && !r.done && r.armA && d > 0 && d < 2 && (!by || d < M.along - by.along)) by = r;
            }
            if (by) (by.armA = false), passed(by, s, true);
          }
          shout("トップ!", by ? `${snOf(by)}を抜いて 1位` : "1位に立った", "#ffd23d"), swing("first", M);
        }
        snd(rank < lastRank ? "rank" : "down");
      }
      lastRank = rank;
    }
    // 「▲ N位」「▼ N位」は、最後に知らせた順位(toldRk)から変わったときに出す:
    // ・1位は、大きな文字「トップ!」で知らせる(同じ知らせを、すぐ下に小さく重ねない)
    // ・人を抜いて上がるときは、すぐ「〇〇を抜いた! いま N位」が出る(上の passed。相手が 0.3m 後ろになった時)ので、それを待つ(前は「▲ N位」も重ねて出ていた)
    // ・抜ききれずに元の順位へ戻ったら、何も出さない(上がったと知らせていないのに、「▼」だけが出ないように)
    // ・抜く相手がいないのに上がったとき(並んで競っている相手の前に出た・前の人の脱落 など)は、「▲ N位」で知らせる
    if (raceT > 3 && !M.done && !M.dnf) {
      if (!toldRk || rank === 1) toldRk = rank;
      else if (rank !== toldRk && !(rank < toldRk && R.some((r) => r !== M && r.armA && !r.dnf && M.along > r.along && M.along - r.along <= 0.3)))
        pop(rank < toldRk ? `▲ ${rank}位` : `▼ ${rank}位`, rank < toldRk ? "#ffd23d" : "#ff9a8a"), (toldRk = rank);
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
    const jz0 = jumpOf(s.along);
    s.grade = jz0 ? jz0.g : C.Terrain.grade(s.along); // ジャンプ台と空中は、もとの道の坂で(台のせり上がり・放物線の傾きで、遅くなったり速くなったりしない)
    s.waiting = false;
    if (!M || !started || cdT > 0) return void ((s.v = 0), (s.power = 0));
    if (M.free && Math.abs(s.along - M.along) > 30) M.free = false; // 外から場所を移された(試験など): その場所の道の線から走り直す
    (M.v = s.v), (M.along = s.along), (M.st = s.stamina);
    if (s.v > tally.top && !M.done) tally.top = s.v;
    CTL.ped = s.auto || s.pedal ? 1 : 0;
    CTL.brake = !!s.brake;
    CTL.sprint = !!s.sprint && !autoMe;
    CTL.auto = assist || autoMe || M.towT > 0;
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
    // ジャンプ台: 台に入ったら、ダッシュがかかる(1回ずつ)
    const jz = jumpOf(r.along);
    if (jz !== (r.jz || null)) {
      r.jz = jz;
      if (jz && r.along < jz.a0 && !r.crash) {
        r.boostT = Math.max(r.boostT, 1.6);
        addV(r, 2.5, 17);
        if (isMe(r)) (padFlash = 1), snd("pad"), pop("ジャンプ台!", "#ffb84a");
      }
    }
    // 台の先から飛び出した・着地した: 風の音 / ドンという音・土けむり・小さなゆれ
    const air = !!(jz && r.along > jz.a0 && r.along < jz.a1);
    if (air !== !!r.air) {
      r.air = air;
      if (air) isMe(r) && snd("whoosh", 0.8);
      else if (jz && r.along >= jz.a1) {
        if (isMe(r)) snd("bonk", 0.4), (shakeT = Math.max(shakeT, 0.18));
        if (G && near(r)) burst(r, "dust");
      }
    }
    if (r.crash) {
      // 転んでいる間: すべって止まる(車に当たったときは、少しはね返る)。空中では止まらない(向こうへ着くまで、そのまま飛ぶ)
      const cr = r.crash;
      r.v = inAir(r) ? Math.max(r.v, 9) : Math.max(0, r.v - 9 * dt);
      cr.bv *= Math.max(0, 1 - dt * 4);
      if (!(c.free && isMe(r))) r.along = Math.max(0, Math.min(L - 1, r.along + (r.v + cr.bv) * dt));
      r.P = 0;
      r.sprNow = false;
      return;
    }
    const g = jz ? jz.g : isMe(r) ? s.grade : C.Terrain.grade(r.along);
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
    let a = (P * (1 + B.low * Math.max(0, 1 - r.v / 11))) / Math.max(r.v, 1.2) / B.mass - (0.6 * B.cda * ps.cda * (slip ? (r.train >= 2 || r.balD ? 0.72 : 0.8) : 1) * (r.tailT > 0 ? 0.65 : 1) * (r.balT > 0 ? 3 : 1) * r.v * r.v) / B.mass - (r.v > 0.05 ? 0.049 : 0) - 9.81 * (g / 100);
    if (c.brake) a -= 4.5;
    if (jz && r.v < JUMP_V) a += 16; // ジャンプ台・空中: 遅い人は、強く押し出される
    if ((r.cvT -= dt) <= 0) (r.cvT = 0.1), (r.cv = C.cornerV(r.along, r.side) * B.gripV);
    // 自動でブレーキをかける人(ハンドル補助あり・ほかの選手)は、曲がれる速さをこえてまでダッシュしない
    let vmax = c.vmax;
    if (c.auto) vmax = Math.min(vmax, r.cv * RAIL * 0.94 * r.mist);
    // 向かい風(逆風を受けた): 速さの上限が下がる(先頭にいた人ほど低い: 20〜30km/h)。ダッシュもできない
    if (r.headT > 0) vmax = Math.min(vmax, 11 - 5.5 * r.headK);
    const room = r.v < vmax - 0.3, tow = r.towT > 0;
    // ダッシュ。アシスト列車は、こがなくても強く引かれる(72km/hまで)。峠おろしは、ふつうのダッシュより速い
    if ((r.boostT > 0 || tow) && r.v < (tow ? 20 : r.jetT > 0 ? B.boostV + 2.5 : B.boostV) && room && !(r.headT > 0)) a += tow ? 9 : 6;
    if (r.magT > 0 && r.mag && r.v < B.boostV - 1 && room) a += 3;
    if (slip) a += 0.3;
    if (r.wobT > 0) a -= 1.2;
    if (r.revT > 0 && !isMe(r)) a -= 0.45; // あべこべ(ほかの選手): ハンドルに迷って、少し遅くなる
    if (r.dragT > 0) a -= 4.2; // 風船とばし: ふうせんが風をはらんで、後ろへ引っぱられる
    if (r.fogT > 0 && !isMe(r)) a -= 0.8; // 湯けむりの中: 前が見えず、ゆるめる
    // ドリフト・グリップいっぱいの曲がり: 速さは少しだけ落ちる(角で大きく遅くならず、流れるように曲がれる。2027.1.120 で 0.7 → 0.4、0.2倍・上限2.5 → 0.1倍・上限1.2)
    if (r.drift) a -= 0.4;
    if (r.under > 0) a -= Math.min(1.2, r.under * 0.1); // タイヤがすべる分、速さが落ちる
    // 車道の外(歩道・敷地・広場): 路面が悪いので少し遅い。ダッシュ中は、ほとんど落ちない(ダッシュで近道を切る)。
    // 出てすぐ(0.3秒まで)は 35% だけで、そこから1秒かけて元の強さになる(角の内側で歩道を少しかすめただけでは、大きく遅くならない。2027.1.120)
    if (r.free && r.onRoad === false) a -= r.boostT > 0 ? 0.1 : (0.25 + 0.006 * r.v * r.v) * (0.35 + 0.65 * Math.max(0, Math.min(1, (r.offT || 0) - 0.3)));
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
      (M.stx = (M.stx || 0) + cy * d), (M.stz = (M.stz || 0) + sy * d);
      if (d < 0 || !C.wall || C.wall(M.fx, M.fz, M.fx + cy * (d + 0.5), M.fz + sy * (d + 0.5), -sy, cy) >= 1) (M.fx += cy * d), (M.fz += sy * d);
      M.fom = 0;
    } else {
      M.uS += (u - M.uS) * Math.min(1, dt * 9);
      // 横のグリップ(FREE_GRIP): 前は 0.75 倍(「目安」の速さの 87% でしか道なりに曲がれず、ほかの選手は 122% で曲がるので、角で大きく離された)。
      // 1.1 倍にして、目安の速さなら道なりに曲がれるように。ドリフトすると、ほかの選手と同じくらい(約1.2倍の速さ)で曲がれる
      const wmax = Math.min(2.5 * B.steer * POS[M.pos ? 1 : 0].steer, (GRIP * FREE_GRIP * B.grip * (M.drift ? 1.35 : 1) * (M.wobT > 0 ? 0.8 : 1) * (M.slickT > 0 ? 0.6 : 1)) / Math.max(M.v, 0.5));
      M.fom = M.uS * wmax;
      M.fyaw += M.fom * dt;
      // グリップいっぱいで曲がっている間は、タイヤが鳴って、砂ぼこりが出る
      M.under = Math.abs(M.uS) > 0.9 && wmax < 2.2 * B.steer && M.v > 8 && !inAir(M) ? 1.5 + (M.v - 8) * 0.5 : 0; // 空中(ジャンプ)では、タイヤは鳴らない
      let step = M.v * dt, hit = false;
      (M.stx = (M.stx || 0) + Math.cos(M.fyaw) * step), (M.stz = (M.stz || 0) + Math.sin(M.fyaw) * step);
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
            if ((sd > 0 ? fr : fl) >= 1) (M.fx += Math.cos(M.fyaw + sd * 0.6) * step * 0.85), (M.fz += Math.sin(M.fyaw + sd * 0.6) * step * 0.85);
            M.fyaw += sd * 2.6 * dt;
            if (M.scrT <= 0) {
              setV(M, M.v * 0.9);
              shakeT = Math.max(shakeT, 0.25);
              snd("bonk", 0.6);
              if (G) burst(M, "spark");
            } else setV(M, Math.max(2.5, M.v - 2.5 * dt)); // こすっている間(前は 毎秒5m/s ずつ・1.2m/s まで落ちて、角で止まりそうになった)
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
        for (const o of R) if (o !== r && !out(o) && Math.abs(o.along - a) < 2.5 && Math.abs(o.side - sd) < 0.8) ok = false;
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
    (POSE.x = M.fx + (M.px ? M.px.e : 0)), (POSE.z = M.fz + (M.pz ? M.pz.e : 0)); // なめらかにした場所(settle)
    (POSE.tx = Math.cos(M.fyaw)), (POSE.tz = Math.sin(M.fyaw)), (POSE.kr = M.kr), (POSE.road = M.onRoad !== false);
    return POSE;
  }
  // 転んでいる間の横の動き(すべって止まる)
  // 道の外の壁(異世界のコースのガードレール = 低い岩の壁・街の塀や建物)の手前 0.35m で、壁に当たって少しはね返る。
  // (前は、道のふちで転んだ選手が、そのまま壁の中まですべって、岩の壁に 50cm ほどめりこんで見えた)
  function slide(r, dt) {
    r.sideV *= Math.max(0, 1 - dt * 3);
    const ds = r.sideV * dt;
    if (Math.abs(r.sideV) > 0.02 && C.wall) {
      const p0 = C.riderPos(r.along, r.side), p1 = C.riderPos(r.along, r.side + ds + Math.sign(ds) * 0.35);
      if (C.wall(p0.x, p0.z, p1.x, p1.z, 0, 0) < 1) r.sideV *= -0.3;
    }
    r.side += r.sideV * dt;
    r.under = 0;
    r.warn = 0;
  }
  // すぐ横(1m 以内)に壁があるか: -1 = 左に壁 / 1 = 右に壁 / 0 = ない(両側にあるときも 0)
  function wallSide(r) {
    if (!C.wall) return 0;
    let x, z, xl, zl, xr, zr;
    if (r.free) {
      // 自由に走っているとき(自分): 向き fyaw の左は (sin, −cos)
      const lx = Math.sin(r.fyaw), lz = -Math.cos(r.fyaw);
      (x = r.fx), (z = r.fz), (xl = x + lx), (zl = z + lz), (xr = x - lx), (zr = z - lz);
    } else {
      const p = C.riderPos(r.along, r.side), a = C.riderPos(r.along, r.side - 1), b = C.riderPos(r.along, r.side + 1);
      (x = p.x), (z = p.z), (xl = a.x), (zl = a.z), (xr = b.x), (zr = b.z);
    }
    const wl = C.wall(x, z, xl, zl, 0, 0) < 1, wr = C.wall(x, z, xr, zr, 0, 0) < 1;
    return wl === wr ? 0 : wl ? -1 : 1;
  }
  const setV = (r, v) => ((r.v = v), isMe(r) && (C.sim.v = v));
  // 落車・コースアウト。kind: "out"(道の外へ出た)/"car"(車にぶつかった)。dir: はじかれる向き(+1 = 右)。
  // 2〜3秒は動けない。そのあと、道の中へ戻って(コースアウト)・その場で乗り直して(落車)、少しの間は点滅して当たらない
  function crashStart(r, kind, dir) {
    if (r.crash || r.invT > 0 || r.done || (r.towT > 0 && kind !== "lift")) return false;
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
    r.crash = { kind, t: 0, T: kind === "out" ? 2.3 : kind === "lift" ? 2.0 : kind === "ko" ? 3 : 2.8, dir, spin: rnd() < 0.5 ? -1 : 1, bv: back ? -Math.min(5, 2 + r.v * 0.35) : 0 };
    // 壁のすぐ横で転んだら、自転車は道に沿う向きに寝かせて(道を横切る向きだと、車輪が壁に入る)、体は道の側へ倒す
    const ws = kind === "lift" ? 0 : wallSide(r);
    if (ws) (r.crash.spin = -ws), (r.crash.yk = 0.25);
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
    dropItem(r, true); // 落車・コースアウト: 持っていたアイテムを道に落とす(後ろの人が拾える)
    if (near(r)) burst(r, "dust"), burst(r, "spark"), burst(r, "star");
    if (kind === "ko") {
      // ガッツが0で転倒: 知らせは down() で出す
      if (isMe(r)) snd("crash");
      else if (near(r)) snd("crash", 0.45);
      return true;
    }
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
    // 落車・コースアウトもダメージ(押されて落ちたときは、押した人が「倒した」人になる)
    dmg(r, DMG[kind] || 10, null, kind);
    return true;
  }
  function crashEnd(r) {
    const cr = r.crash;
    r.crash = null;
    r.invT = 2.4;
    r.sideV = 0;
    r.kr = 0;
    if (cr.ko) {
      // 転倒から起き上がる: ガッツは満タン。脱落したほかの選手は、起き上がらずに道ばたに残る
      if (r.dnf && !isMe(r)) return void ((r.invT = 0), setV(r, 0), (r.side = Math.max(r.lo, Math.min(r.hi, r.side))));
      if (!r.dnf) (r.gut = r.gutLag = GUT0), (r.gutHold = 0);
      if (!r.free) r.side = Math.max(r.lo, Math.min(r.hi, r.side));
      setV(r, 0);
      if (isMe(r)) r.dnf ? pop("ここからは順位なしで走れます", "#9fb4ff") : (pop("起き上がった! ガッツ満タン", "#7dffb0"), snd("rescue"));
      return;
    }
    if (cr.kind === "out" || cr.kind === "lift") {
      // 道のまん中あたりの、車・人・ほかの選手がいない所へ降ろす。向きは、いつも道の進む向き
      const sp = safeSpot(r, !!r.free);
      r.side = sp ? sp.sd : Math.max(r.lo + 0.3, Math.min(r.hi - 0.3, 0.9));
      if (sp && r.free) (r.along = sp.a), isMe(r) && (C.sim.along = sp.a);
      (r.dropT = 0.7), (r.dropH = cr.kind === "lift" ? 2.2 : 1.6); // 持ち上げられていたら、その高さから降りる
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
  // lead: 抜いて1位に立ったとき(呼んだ側が、すぐ「トップ!」の大きな文字を出す)。線と風の帯は出すが、文字は そちらにゆずる
  function passed(r, s, lead) {
    const rk = rankOf(R[0]);
    toldRk = rk; // この順位は、ここで知らせる(「〇〇を抜いた! いま N位」か、1位なら「トップ!」)。「▲ N位」は重ねない
    tally.pass++;
    snd("pass");
    // 大きな文字(区間の名前・CRASH! など)が出ている間は、小さな知らせだけ(文字が重ならないように)
    if (s.speedX > 2 || passCD > 0 || shoutT > 0 || (typeof Overtake !== "undefined" && Overtake.active())) {
      if (!lead) pop(`${r.name}を抜いた! ${rk}位`, "#7fe0ff");
      return;
    }
    passCD = 2.5;
    const b = bikeOf(r);
    if (typeof Overtake !== "undefined" && Overtake.pass) Overtake.pass(`${r.name}を抜いた!  いま ${rk}位 / ${R.length}`, b && b.g, C.otCtx, el && [{ el: el.turn, max: 0.345 }, el.zone]);
  }
  const sideOf = (r) => r.side;

  // ほかの選手とライバル: 自分と同じ走りの式(ride)。こぐ力に掛けるのは、選手ごとの少しの差 × 強さの設定 × ゆらぎ × 追いつき(離れすぎない。数%)。
  // GO のあと、選手ごとの反応の時間だけ遅れて動き出す。角は曲がれる速さで入るが、ときどき入りすぎて外へふくらむ
  function move(r, dt, s, L) {
    if (r.dnf) {
      // 脱落: 道ばた(左の端の外)へ寄って止まる
      // (ジャンプの空中では止まらない: 向こうへ着いてから止まる)
      (r.tSide = r.lo - 0.25), (r.v = airAt(r.along) ? Math.max(r.v, 9) : Math.max(0, r.v - 5 * dt));
      r.along = Math.min(L, r.along + r.v * dt);
      return;
    }
    // ゴールした: 線の上で止まらず、その先を流して止まる
    if (r.done) return void coast(r, dt);
    if (raceT < r.react) return void (r.v = 0);
    if (!r.go) {
      r.go = true;
      // 思い切りのいい選手は、スタートで少しスプリントする。反応のいい選手は、ときどきスタートダッシュを決める
      if (r.aggr > 0.45 && rnd() < 0.4 + D.spr * 0.4) (r.sprOn = true), (r.sprT = 1 + r.aggr * 2 * D.spr);
      if (r.react < 0.3 && rnd() < 0.6 * D.spr) startDash(r);
    }
    const me = R[0], gap = me.done ? 0 : r.along - me.along;
    // いたい場所(r.tgt。ゆっくり ±8m ゆれる)より何m前にいるか = e。前なら力を抜き、後ろなら少し上げる
    // (自分がゴールしたあとは、合わせる相手がいない: e = 0 = 力を足しも引きもせず、自分の力でゴールまで走る)
    const e = me.done ? 0 : gap - (r.tgt + 8 * Math.sin(s.t / (23 + r.ix * 5) + r.ix * 2.1));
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
    // すぐ前の同じ線に選手がいたら、追突しない(横へ出て抜く)。ゴールして流している人にも(線のすぐ先にいる)。
    // ただし、線のすぐ先で もう止まりかけている人(2 m/秒 より遅い)には合わせない: 線の手前で止まったまま、ゴールできなくなるので
    for (const o of R) {
      if (o === r || o.dnf || (o.done && o.v < 2)) continue;
      const d = o.along - r.along;
      if (d > 0 && d < 2.1 && Math.abs(o.side - r.side) < 0.5) vmax = Math.min(vmax, Math.max(0, o.v + (d - 1.7) * 2));
    }
    // 速さの上限(ペース合わせ): いたい場所より前にいる間だけ。後ろにいる間は、上限なし(自分の力で追いつく)。ゴール前 400m は、少しゆるめる
    // アシスト列車に引かれている選手は、いたい場所に着いたら列車が離れる(それより前へは運ばれない)
    if (r.towT > 0 && e > 6) r.towT = Math.min(r.towT, 0.3);
    if (!me.done && e > 0 && !(r.towT > 0)) {
      const vr = Math.max(6.5, vRef, s.v), lead = D.lead + (L - r.along < 400 ? 0.05 : 0);
      vmax = Math.min(vmax, Math.max(5, vr * (lead - D.fall * Math.min(1, e / 60))));
    }
    CTL.vmax = vmax;
    ride(r, dt, CTL, s);
    if (r.along >= L - 0.5) finished(r, s.t + aftT);
  }
  // ゴールした: 時刻と、着いた順番
  const FIN_U = [0.3, 0.72, 0.5, 0.92, 0.12, 0.62, 0.4, 0.82];
  const AFT_T = ["invT", "dropT", "shoveT", "stumT", "curbT", "hopT", "jetT", "headT", "towT", "shieldT", "bellT", "revT", "wetT", "hotT", "gustT", "dragT", "fogT", "wobT", "boostT", "balT"]; // 自分がゴールしたあとも、時間で減らすもの(after)
  function finished(r, t) {
    r.done = true;
    r.ft = t;
    r.fin = nFin++;
    r.finU = FIN_U[r.fin % FIN_U.length];
    r.finS = r.finS0 = r.side; // 線をこえたときの横の位置(finS0 は動かさない: よける幅の中心。finS は、よけたあと「いまの線」に置き直すことがある)
    if (r.towT > 0.6) r.towT = 0.6; // アシスト列車は、線をこえたら すぐ離れる
    // 流すときのブレーキの強さ(m/秒²): ふつうは 1.5。ゆっくり線をこえた人は弱くして、線から 14〜32m は流れるように(線のすぐ先に かたまらない。
    // 先に着いた人ほど遠くまで: 全員がゆっくり着いても、横一列に並んで止まらない)
    r.finDec = Math.max(0.7, Math.min(1.5, (r.v * r.v) / (2 * (32 - 2.6 * Math.min(7, r.fin)))));
  }
  // 横の あいている所をさがす(ゴールして流している人・その先の車や人を よけるのに使う)。
  // じゃまな物は n 個: BS[i] = 横の位置、BC[i] = あける間隔。lo〜hi = 走ってよい幅。
  // pref(行きたい所)があいていれば そこ。次に、前のコマで選んだ所 last。どちらも だめなら、いまの場所 cur にいちばん近い あいている所(じゃまな物の すぐ横)。無ければ null。
  // はじめは、じゃまな物の向こう側を えらばない(その後ろを横切らずに、いまいる側を通る。真後ろ(横 0.45m 以内)にいるときは、どちら側でもよい)。
  // それで見つからず、canCross のときだけ、向こう側も えらぶ(後ろを横切って、反対側を通る。街で、車が いまいる側をふさいでいるとき)
  const BS = [], BC = [], FO = [];
  const sideOk = (c, cur, n, lo, hi, cross) => {
    if (c < lo - 0.001 || c > hi + 0.001) return false;
    for (let i = 0; i < n; i++) {
      if (Math.abs(c - BS[i]) < BC[i] - 0.001) return false;
      if (!cross && (BS[i] - cur) * (BS[i] - c) < 0 && Math.abs(BS[i] - cur) > 0.45) return false;
    }
    return true;
  };
  function freeSide(pref, last, cur, n, lo, hi, canCross) {
    for (let cross = 0; cross < (canCross ? 2 : 1); cross++) {
      if (sideOk(pref, cur, n, lo, hi, cross)) return pref;
      if (last != null && sideOk(last, cur, n, lo, hi, cross)) return last;
      let best = null, bd = 99;
      for (let i = 0; i < n; i++)
        for (let k = -1; k <= 1; k += 2) {
          const c = BS[i] + k * (BC[i] + 0.1);
          if (Math.abs(c - cur) < bd && sideOk(c, cur, n, lo, hi, cross)) (bd = Math.abs(c - cur)), (best = c);
        }
      if (best != null) return best;
    }
    return null;
  }
  // ゴールのあと: こがずに流して、ゆっくり止まる。前は、ゴールした人が線の上でぴたりと止まり、線の上に かたまっていた(あとから着く人が、その中へ突っこむ)。
  // ゴールの線は、道の終わりより手前に引いてある(city.js の runOut。C.routeLen がゴール、C.roadLen が道の終わり)。その間を使う。
  // ・前後: ゆるいブレーキ(finDec)。止まる場所の限度(先に着いた人ほど奥。5m ずつ手前へ)までに止まれない速さなら、止まれる強さで かける
  // ・左右: 線をこえたときの位置から、少しだけ(±1.2m)ばらける。実際の街(車や人がいる道)では、道の左の端のほう(幅 1.6m まで)へ寄る(車の通る所を ふさがない)
  // ・ほかの人と重ならない: 前の遅い人は、追いつく前に あいている所へよける(freeSide。よけきれなければ、後ろで速さを合わせる)。並んでいる人の方へは寄らない
  function coast(r, dt) {
    const end = C.roadLen ? C.roadLen() : C.routeLen();
    const room = end - 5 - 5 * (r.fin || 0) - r.along;
    const dec = Math.max(r.finDec || 1.5, (r.v * r.v) / (2 * Math.max(0.5, room)));
    const town = !(C.world && C.world()), sL = r.lo + 0.3, sR = Math.max(sL, r.hi - 0.3), u = r.finU == null ? 0.5 : r.finU;
    // 行きたい所(横)
    let pref = town ? sL + Math.min(sR - sL, 1.6) * u : Math.max(sL, Math.min(sR, (r.finS == null ? r.side : r.finS) + (u - 0.5) * 2.4));
    // 人をよけて大きく横へ出たあと(行きたい所から 1.3m より遠い)は、もとの所へ戻らない(抜いた人の前を、また横切らない): いまの線を「行きたい所」にする
    // (街では戻る: 道の左の端へ寄って、車の通る所をあける)
    if (!town && Math.abs(pref - r.side) > 1.3) (pref = Math.max(sL, Math.min(sR, r.side))), (r.finS = pref - (u - 0.5) * 2.4);
    let vmax = 99, alL = false, alR = false, away = 0, apart = 9, n = 0, nf = 0, cars = false;
    for (const o of R) {
      if (o === r || o.dnf) continue;
      const d = o.along - r.along, ds = o.side - r.side;
      if (o.done && d > 0) {
        // 前の遅い人: 追いつく前に(ブレーキが要る近さになる前に)、よける相手に入れる(横 0.9m あける)
        if (d < Math.max(4 + Math.max(0, r.v - o.v) * 1.5, 3.9 + (r.v * r.v - o.v * o.v) / 8)) (BS[n] = o.side), (BC[n++] = 0.9);
        // 同じ線の前にいる人(ブレーキが要るかは、横の行き先を決めたあとで見る)
        if (Math.abs(ds) < 0.55) FO[nf++] = o;
      }
      // 並んでいる(前後 1.9m より近い): その人の方へは寄らない。近すぎたら(横 0.7m)、少し離れる
      if (Math.abs(d) < 1.9 && Math.abs(ds) < 1.25) {
        if (ds > 0) alR = true;
        else alL = true;
        if (Math.abs(ds) < 0.7 && Math.abs(ds) < apart) (apart = Math.abs(ds)), (away = ds > 0 ? -1 : 1);
      }
    }
    // 実際の街: 前の遅い車・人も、よける相手に入れる。よけきれなければ、追突せずに後ろで待つ。
    // 向こうから来る車・人は、ゴールした選手の手前で止まって待つ(yieldV)。止まったら(速さ 0.5 m/秒 より下)、ここで よける相手に入る
    // (街の車・人は、自分がゴールしたあとも動き続ける。city.js の Traffic.update)
    if (town) {
      for (const e of C.Traffic.list()) {
        const d = e.along - r.along;
        if (!e.obj || d < 0.5 || d > 24) continue;
        const car = e.kind === "car", ev = (e.dir || 1) * (e.cv || 0), es = C.Traffic.side(e), half = car ? carHalf(e) : 0.3;
        if (ev < -0.5 || ev >= r.v) continue;
        if (d < 4 + (r.v - Math.max(0, ev)) * 1.5) (BS[n] = es), (BC[n++] = half + 0.6), (cars = true);
        if (d > 14 || Math.abs(es - r.side) > half + (car ? 0.45 : 0.4)) continue;
        const gap = d - (car ? (e.obj.userData.size ? e.obj.userData.size[0] / 2.5 : 1.9) + 0.9 : 1.2);
        vmax = Math.min(vmax, Math.max(0, Math.max(0, ev) + gap * 2));
      }
    }
    // 横の行き先: 行きたい所が ふさがっていたら、あいている所へ(無ければ、いまの線のまま 後ろで待つ)
    // ・選手だけをよけるとき: 線をこえたときの位置から 2.2m まで(道いっぱいに、ふらふら動かない。あいていなければ、後ろで待つ)
    // ・車・人がいるとき(街): 走ってよい幅いっぱいまで使い、いまいる側が ふさがっていたら 車の後ろを横切って反対側へ(レース中に車の横をすり抜けるのと同じ)
    const fs = r.finS0 == null ? r.side : r.finS0;
    const want = !n ? pref : cars ? freeSide(pref, r.finT, r.side, n, r.lo, r.hi, true) : freeSide(pref, r.finT, r.side, n, Math.max(sL, Math.min(r.side, fs - 2.2)), Math.min(sR, Math.max(r.side, fs + 2.2)), false);
    r.finT = n ? want : null;
    const tgt = want == null ? r.side : want, hold = tgt > r.side ? alR : alL;
    // 同じ線の前にいる遅い人: 追突しない。横へ抜けるのが間に合うなら、ブレーキは かけない(先に よける)。
    // 間に合わないなら、その人の後ろで止まれる速さまで ゆるく落とす(4 m/秒² の見つもり。足りなければ、下の式で 9 m/秒² まで)
    for (let i = 0; i < nf; i++) {
      const o = FO[i], d = o.along - r.along, dv = r.v - o.v;
      if (dv > 0 && !hold && !away && Math.abs(tgt - o.side) >= 0.85) {
        const need = tgt > o.side ? o.side + 0.6 - r.side : r.side - (o.side - 0.6); // 横へ あと何m 動けば、抜けられるか
        if ((d - 1.9) / dv >= 0.3 + Math.max(0, need) / Math.min(0.7, 0.25 * r.v)) continue;
      }
      vmax = Math.min(vmax, Math.sqrt(o.v * o.v + 8 * Math.max(0, d - 1.9)));
    }
    r.v = room > 0 ? Math.max(0, Math.min(r.v - dec * dt, Math.max(vmax, r.v - 9 * dt))) : 0;
    r.along = Math.min(Math.max(r.along, end - 2), r.along + r.v * dt);
    // 横へ動く速さは、前へ進む速さの3割まで(止まった自転車が、横へすべっていかない)
    // (もし重なって止まってしまったら(横 0.5m より近い)、足をついて ゆっくり横へずれる)
    const lim = (0.3 * r.v) / 2.6, creep = away && apart < 0.5 ? 0.1 : 0;
    // (走りながら肩がふれる近さ(横 0.7m)になったら、レースの押し合いと同じに、すぐ横へ離れる。線をこえる前から並んでいた人どうしで起きる)
    if (away && r.v > 2) r.side = Math.max(r.lo, Math.min(r.hi, r.side + away * 1.3 * dt));
    r.sideV = Math.max(-0.3 * r.v - creep * 2.6, Math.min(0.3 * r.v + creep * 2.6, r.sideV));
    r.tSide = away ? Math.max(r.lo, Math.min(r.hi, r.side + away * Math.max(creep, Math.min(lim, 0.4)))) : hold ? r.side : r.side + Math.max(-lim, Math.min(lim, tgt - r.side));
    (r.P = 0), (r.sprNow = false), (r.sprOn = false), (r.drift = false), (r.boostT = 0);
  }
  // 街の車・人・自転車が、選手に 入っていかないための速さ(city.js の Traffic.update が、1台ごとに毎コマ聞く)。
  // al・sd: 相手の位置(道のり・横)、dir: 進む向き(+1 = 選手と同じ向き、-1 = 向こうから)、half: 幅の半分、len: 長さの半分。
  // ・ゴールして流している・止まっている選手: どちら向きの車・人も、手前で止まって待つ
  // ・まだ走っている ほかの選手: 同じ向きの車・人が、後ろから重ならない(スタート直後や上りで、車より遅いとき。前は、後ろから通り抜けた)。
  //   自分は入れない(city.js の車が、横をあけて追い越すか、後ろについて走る)。向こうから来る車は、今までどおり 選手の側がよける
  // 進む先の、横の近く(車は 0.7m・人や自転車は 0.3m より近くを通ることになる)に選手がいたら、その手前で止まれる速さを返す
  // (前の車について走るのと同じ式: 相手の速さ + あいだ × 0.9。あいだが無くなったら 止まって待つ)
  function yieldV(al, sd, dir, half, len) {
    if (!on || !R.length) return 99;
    const car = half > 0.5, lat = half + 0.3 + (car ? 0.7 : 0.3), stop = len + (car ? 2.5 : 1.5); // 止まる所: 選手のまん中から stop m 手前(車は、車の先が 2.5m 手前)
    let cap = 99, lead = 0;
    for (let i = 0; i < R.length; i++) {
      const r = R[i];
      if (r.dnf) continue;
      if (r.along > lead) lead = r.along;
      if (!r.done && (dir < 0 || !i)) continue;
      const d = (r.along - al) * dir;
      if (d < -1 || d > 45 || Math.abs(r.side - sd) > lat) continue;
      cap = Math.min(cap, Math.max(0, r.v * dir + (d - stop) * 0.9));
    }
    // レースの終わりごろ(先頭がゴールまで 250m を切ってから)は、向こうから来る車を、道の終わりの少し先で待たせる。
    // ゴールの先の「流して走る所」へ入って止まると、その後ろに選手や車が詰まって、線の近くまで ふさがるので。もう中にいる車は、そのまま出ていく
    if (car && dir < 0 && (nFin || lead > C.routeLen() - 250)) {
      const z = (C.roadLen ? C.roadLen() : C.routeLen()) + 6;
      if (al > z - 0.5) cap = Math.min(cap, Math.max(0, (al - z) * 0.9));
    }
    return cap;
  }
  // 自分がゴールしたあと(city.js が毎コマ呼ぶ): 時間・順位・入力は止まったまま、選手だけが動き続ける。
  // 自分とゴールした人は、流して止まる。まだ走っている人は、ゴールまで走ってから流す(アイテム・当たり・落ちてくる物の計算は、もうしない)
  function after(dt) {
    if (!on || !C || !R.length) return;
    const s = C.sim, M = R[0], RV = R[1], L = C.routeLen();
    if (!s || s.paused || !M.done) return;
    dt = Math.min(dt, 0.05);
    aftT += dt;
    if (rollT > 0) (rollT = 0), (rollPick = null); // 回っている途中のアイテムのルーレットは、止める(もう使えない。前は、ゴールのあとも回り続けた)
    for (const r of R) lims(r, dt);
    // 時間で切れるもの(転んだ人が起き上がる・点滅・列車・向かい風・ベスト・ふうせん など)は、進める。新しい当たりは もう起きない
    for (const r of R) {
      for (const k of AFT_T) if (r[k] > 0) r[k] -= dt;
      if (r.magT > 0) (r.magT = 0), (r.mag = null);
      if (r.crash) {
        r.crash.t = inAir(r) && r.crash.kind !== "lift" ? Math.max(r.crash.t, Math.min(r.crash.t + dt, r.crash.T - 0.55)) : r.crash.t + dt;
        if (r.crash.t >= r.crash.T) crashEnd(r);
      }
    }
    // 落ちてくる物(js/hazard.js)・道の火の玉・湯けむり: 見た目だけ進めて、時間が来たら消す(当たりは もう計算しない)。
    // 前は、ゴールした瞬間に止まり、落ちてくる途中の隕石や岩が空中で止まって、輪も点滅し続けていた
    if (hzOn()) Hazard.coast(dt);
    for (const f of fires) {
      if (!f.on) continue;
      f.along -= 6 * dt;
      if ((f.t += dt) > f.T || f.along < 0.5) {
        f.on = false;
        if (G && Math.abs(f.along - s.along) < 80) {
          const q = C.riderPos(f.along, f.side);
          starBurst(q.x, q.y + 0.2, q.z, PAL.fire, 10, 2.2);
        }
      }
    }
    for (const c of steams) if (c.on && (c.t += dt) > c.T) c.on = false;
    M.free = false;
    // (転んだまま線をこえたときは、すべって止まり、起き上がってから)
    if (M.crash) slide(M, dt), (M.v = Math.max(0, M.v - 9 * dt)), (M.along = Math.min((C.roadLen ? C.roadLen() : L) - 2, M.along + M.v * dt));
    else coast(M, dt), steer(M, dt, null, false);
    (s.along = M.along), (s.v = M.v), (s.power = 0);
    for (let i = 1; i < R.length; i++) {
      const r = R[i];
      move(r, dt, s, L);
      if (r.crash) slide(r, dt);
      else if (r.dnf) steer(r, dt, null, true);
      else if (r.done) steer(r, dt, null, false);
      else plan(r, dt), steer(r, dt, null, true);
    }
    if (RV) (s.rAlong = RV.along), (s.rV = RV.v);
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
    // 区間スプリントの中: スタミナがあれば、思い切りのいい選手ほど全力で(区間賞をねらう)
    if (r.zoneG && r.st > 0.5 && rnd() < (0.25 + 0.5 * r.aggr) * D.spr) return void ((r.sprOn = true), (r.sprT = 4 + 4 * r.aggr));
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
    // ゴールして流している人(もう競っていない。遅い)が前にいる: 追いつく前に、あいている所へよける(freeSide)
    // (ゴールの線の前後で起きる。前は「いない人」として、そのまま突っこんでいた)
    if (nFin) {
      let n = 0;
      for (const o of R) {
        if (o === r || !o.done || o.dnf) continue;
        const d = o.along - r.along;
        if (d > 0.5 && r.v > o.v && d < 4 + (r.v - o.v) * 1.5) (BS[n] = o.side), (BC[n++] = 0.9);
      }
      const c = n ? freeSide(t, r.finT, r.side, n, r.lo, r.hi, false) : null;
      r.finT = c;
      if (c != null) t = c;
    }
    // 仕掛け: 補給所(スタミナが減った選手・アイテムのない選手は、左の端へ寄って受け取る)・落とし物(アイテムのない選手は拾いに行く)・
    // 水たまり(思い切りのいい選手のほかは、よける)。工事の車線規制は、lims で左の端を右へ寄せてある
    if (!aim && gims.length) {
      while (r.gi < gims.length && gims[r.gi].along + gims[r.gi].len + 6 < r.along) r.gi++;
      for (let k = r.gi; k < gims.length && gims[k].along < r.along + 45; k++) {
        const g = gims[k], p0 = g.pts[0];
        if (!g.ok || !p0) continue;
        if (g.type === "feed" && !g.st.got.has(r) && (r.st < 0.75 || !r.item || r.gut < 70) && r.along < g.along + g.len - 4) t = -0.3;
        else if (g.type === "puddle" && r.aggr < 0.8 && p0.a + 2 > r.along && Math.abs(t - p0.s) < 1.5) t = p0.s + (t >= p0.s ? 1.6 : -1.6);
      }
      if (!r.item) for (const o of loose) if (o.until > s.t && o.along > r.along + 1 && o.along < r.along + 30 && !(o.from === r && s.t < o.safe)) {
        t = o.side;
        break;
      }
    }
    // 競り合い: 強気な選手は、横にならんだ相手へ自分から寄せていく(ときどき。1.6秒)。弱気な選手・スタミナのない選手は、ふれたら離れる
    if (!aim && (r.leanCD -= dt) <= 0) {
      r.leanCD = 1;
      if (r.aggr >= 0.6 && r.st > 0.45 && r.loseT <= 0 && r.eT < 15)
        for (const o of R) {
          if (o === r || out(o) || o.crash || Math.abs(o.along - r.along) > 1.5 || Math.abs(o.side - r.side) > 1.7) continue;
          if (rnd() < 0.3 * r.aggr * (isMe(o) ? D.spr : 0.6)) (r.leanO = o), (r.leanT = 1.6), (r.leanCD = 18 + rnd() * 22);
          break;
        }
    }
    if (r.leanT > 0) {
      r.leanT -= dt;
      const o = r.leanO;
      if (o && !o.crash && !out(o) && Math.abs(o.along - r.along) < 2.2) t = o.side + (r.side >= o.side ? 0.5 : -0.5);
      else r.leanT = 0;
    } else if (r.touch && (r.aggr < 0.42 || r.st < 0.15)) t = r.touch.side + (r.side >= r.touch.side ? 1.15 : -1.15);
    // 焼きいも: 持っている選手は、近く(前後18m)の選手へ寄せて、ぶつけて渡す(前の人なら、スプリントで追う)。
    // 持っていない選手は、持っている人が近くにいたら、半分くらいがよける(1秒ごとに決め直す)
    if (r.imoT > 0) {
      let o2 = null, bd = 18;
      for (const o of R) {
        if (o === r || out(o) || o.crash || o.imoT > 0 || (o === r.imoFrom && s.t < r.imoSafe)) continue;
        const d = Math.abs(o.along - r.along);
        if (d < bd) (bd = d), (o2 = o);
      }
      if (o2) {
        t = o2.side;
        if (!isMe(r) && o2.along > r.along + 1 && r.st > 0.15) (r.sprOn = true), (r.sprT = Math.max(r.sprT, 0.6));
      }
    } else {
      if ((r.dgT -= dt) <= 0) (r.dgT = 1), (r.dgOk = rnd() < 0.55);
      if (r.dgOk) for (const o of R) if (o !== r && o.imoT > 0 && Math.abs(o.along - r.along) < 6 && Math.abs(o.side - t) < 1.1) t = o.side + (t >= o.side ? 1.2 : -1.2);
    }
    // 車: 前(32m以内)の車の横をすり抜ける。向こうから来る車は左へ、同じ向きの車は近い側(空いていれば)へ。どちらも無理なら、後ろで待つ
    r.blockV = 99;
    let carL = null, carD = 99;
    for (const e of C.Traffic.list()) {
      if (e.kind !== "car") continue;
      const d = e.along - r.along;
      if (d < -2.5 || d > (e.dir < 0 ? 75 : 32)) continue;
      const cs = C.Traffic.side(e), half = carHalf(e) + 0.8;
      if (Math.abs(t - cs) >= half && Math.abs(r.side - cs) >= half) {
        // 縁石の上へよけて、ちょうど車の横が空いた所にいる: 車が通りすぎるまで、そのまま待つ
        // (前は、空いたとたんに「よけ終わり」になって道へ戻り、また車の前へ出ていた。0.8秒ごとに、横へ50cm飛ぶのをくり返した)
        if (r.curbT > 0 && e.dir < 0 && r.side < r.lo - 0.02 && cs - half < r.lo) (r.curbT = 0.5), (t = Math.min(t, r.curbS)), (r.blockV = Math.min(r.blockV, 4.5));
        continue;
      }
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
    // ねずみ花火(前から向かってくる): よけようとする(追いかけてくるので、よけきれないこともある)
    for (const f of fires) {
      if (!f.on || f.owner === r) continue;
      const d = f.along - r.along;
      if (d > 0 && d < 20 && Math.abs(f.side - t) < 1.0) t = f.side + (t >= f.side ? 1.3 : -1.3);
    }
    // 落ちてくる物(隕石・落石・溶岩はね): 落ちる所の輪・道に残った岩・熱い溶岩だまりをよける(ときどき見落とす)
    if (hzOn()) t = Hazard.dodge(r, t);
    // あべこべミラー: ハンドルが逆になって、ふらふら左右へ
    if (r.revT > 0) {
      if ((r.revJ -= dt) <= 0) (r.revJ = 0.35 + rnd() * 0.3), (r.revS = (rnd() < 0.5 ? -1 : 1) * (0.7 + rnd() * 0.9));
      t = r.side + r.revS;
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
      const grip = GRIP * B.grip * (1 + 0.2 * Math.max(0, (want / vmax) * sg)) * (r.drift ? 1.3 : 1) * (r.wobT > 0 ? 0.85 : 1) * (r.slickT > 0 ? 0.6 : 1);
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
    if (r.side < lo) (r.side = Math.min(lo, r.side + 4 * dt)), (r.sideV = Math.max(0, r.sideV)); // 1コマで飛ばさずに戻す(右の端と同じ)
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
    // スタミナの減り方: ほかの選手は、強さの設定(shv)を掛ける(つよい選手は押し合いでなかなか負けない)
    addSt(a, -0.1 * Math.pow(80 / a.bk.mass, 2) * (isMe(a) ? 1 : D.shv));
    addSt(b, -0.13 * Math.pow(80 / b.bk.mass, 2) * (isMe(b) ? 1 : D.shv));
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
    dropItem(l, false); // 競り負け: 持っていたアイテムを落とす
    w.boostT = Math.max(w.boostT, 0.6);
    w.duelT = l.duelT = 1.2;
    w.nWin = (w.nWin || 0) + 1;
    const sn = (x) => (x.kind === "rival" ? short(x.name) : x.name);
    if (isMe(w)) shout("競り勝ち!", `${sn(l)}を押しのけた`, "#ffd23d"), snd("rank"), rowFx(l, "▶");
    else if (isMe(l)) shout("競り負け…", `${sn(w)}に押し出された`, "#ff9a8a"), snd("down"), (shakeT = 0.5);
    if (near(l)) feed(`${sn(w)} が ${sn(l)} に競り勝ち`, w.css), burst(l, "dust");
    dmg(l, DMG.shove, w, "shove");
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
        if (out(a) || out(b) || a.crash || b.crash || a.invT > 0 || b.invT > 0) continue;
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
        if (!o || r.shCD > 0 || r.loseT > 0 || r.crash || out(r) || r.st <= 0.02) continue;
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
        if (out(r) || r.crash || Math.abs(r.along - row.along) > 1.3) continue;
        for (const c of row.caps) {
          if (c.until >= s.t || Math.abs(c.side - r.side) > 0.75) continue;
          c.until = s.t + 5; // 5秒で、また出てくる
          c.openT = s.t; // ふたが開いて、光って消える
          if (!isMe(r) && near(r)) burst(r, "pick");
          if (isMe(r)) {
            // 逆転アイテムを引いたときは、ルーレットが長く、最後は逆転アイテムだけが回る(「当たり」と分かる)
            if (!r.item && rollT <= 0) (rollPick = rig || choose(rankOf(r), gapLead(r))), (rollBig = !!ITEMS[rollPick].big), (rollT = rollBig ? 2.1 : 1.0), (rig = null), (r.useT = 1.5 + rnd() * 2);
            snd("pick");
            if (near(r)) burst(r, "pick");
          } else if (!r.item) (r.item = choose(rankOf(r), gapLead(r))), (r.useT = (0.6 + rnd() * 2) * D.wait), (r.holdT = 0);
          break;
        }
      }
    }
    for (const p of pads) {
      const d0 = p.along - s.along;
      if (d0 < -200 || d0 > 320) continue;
      if (s.t - p.sideT > 2) (p.sideT = s.t), (p.side = bandSide(p.along, p.u));
      for (const r of R) {
        if (out(r) || r.crash) continue;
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
    if (!r.item || out(r) || r.crash) return;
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
      const t = aimAt(r, k, 60, true);
      go = !!t && (t.shieldT <= 0 || r.holdT > 5);
      if (!t && late) go = true;
    } else if (k === "draft") {
      const t = aheadOf(r, 110);
      go = (!!t && t.along - r.along > 10) || late;
    } else if (k === "cone") {
      const b = behindOf(r, 22);
      go = (!!b && r.along - b.along > 3 && Math.abs(b.side - r.side) < 1.3) || late;
    } else if (k === "vest") {
      // 狙われた・上位にいる・焼きいもがはじけそう(ベストで防げる)
      go = shots.some((sh) => sh.on && sh.to === r) || (r.imoT > 0 && r.imoT < 1.2) || (rankOf(r) <= 2 && r.holdT > 2) || r.holdT > 8;
    } else if (k === "mir" || k === "bal") {
      // ミラー・ふうせん: 前に、守りのない・まだ同じものを受けていない相手がいるとき
      const t = aimAt(r, k, k === "mir" ? 45 : 60, true);
      go = (!!t && t.shieldT <= 0 && !(k === "mir" ? t.revT > 0 : t.balT > 0)) || (!!t && r.holdT > 6) || (!t && late);
    } else if (k === "imo") go = !!(aheadOf(r, 30) || behindOf(r, 12)) || (late && !!(aheadOf(r, 120) || behindOf(r, 80)));
    else if (k === "kuji") go = (r.cv > r.v + 2.5 && r.boostT <= 0 && r.wobT <= 0) || r.holdT > 6;
    else if (k === "bell") go = shots.some((sh) => sh.on && sh.to === r && !sh.refl) || (rankOf(r) <= 3 && r.holdT > 3) || r.holdT > 9;
    else if (k === "fire") {
      const b = behindOf(r, 30);
      go = (!!b && r.along - b.along > 4) || late;
    } else if (k === "train") go = gapLead(r) > 30 || r.holdT > 4;
    else if (k === "jet") go = (r.cv > r.v + 2.5 && r.boostT <= 0) || r.holdT > 8;
    else if (k === "head") go = R.filter((o) => o !== r && !out(o) && o.along > r.along + 2 && o.along < r.along + 160).length >= 2 || r.holdT > 7;
    if (!go) return;
    use(r);
    if (mine) r.useT = 1.5;
  }

  const accel = () => 0; // (前の版の入口。いまは drive が自分の走りを全部決める)
  const wob = (r, t) => (r.wk > 0 ? Math.sin(t * 13 + r.ix) * 0.22 * r.wk : 0); // ふらつき(r.wk: 強さ。settle が、なめらかに付けて、なめらかに消す)
  function side() {
    if (!on || !R.length) return 0;
    return seen(R[0]) + wob(R[0], C.sim.t);
  }
  function rivalSide() {
    if (!on || R.length < 2) return 1.1;
    return seen(R[1]) + wob(R[1], C.sim.t);
  }
  // ---------- 画面に置く場所を、なめらかにする ----------
  // 計算の上の場所は、肩のふれ合い・道のはしの止め・壁こすりで、1コマに 1〜50cm 飛ぶことがある
  // (ふれ合っている間は、1cm の飛びが数コマおきに続いて、細かくふるえて見えた)。
  // 絵に置くのは、飛んだ分だけを 0.2秒ほどでならした場所。ふつうに動いている間は、計算の場所と同じ(遅れない)。当たりの計算は、前のまま。
  // q.e: 計算の場所とのずれ(m)、q.w: ずれの速さ、q.u: 飛んだ分を ならした速さ。jump: この1コマで飛んだ量、dv: なめらかなはずの速さが、急に変わった量
  function soft(q, jump, dv, dt) {
    if (!(Math.abs(jump) < 2.5)) return void (q.e = q.w = q.u = 0); // 場所を移したとき(コースへ戻る など)は、ならさない
    const u0 = q.u, W = 12;
    q.u += (jump / dt - u0) * (1 - Math.exp(-dt * 10));
    const x = q.e - jump + q.u * dt, v = q.w + u0 - q.u - dv, k = (v + W * x) * dt, f = Math.exp(-W * dt);
    (q.e = (x + k) * f), (q.w = (v - W * k) * f);
  }
  const seen = (r) => (r.vs == null ? r.side : r.vs);
  // 毎コマ、置く前に1回(city.js が呼ぶ)。dt: このコマで進んだ時間(止まっている間は 0)。
  // r.vs: 画面での横の位置、r.vv: 画面での横の速さ・r.sv: 進む速さ(どちらも、向き・傾きに使う)、r.wk: ふらつきの強さ。自由に走る自分は、横ではなく場所(X・Z)をならす(M.px・M.pz)
  function settle(dt) {
    if (!on || !C) return;
    for (const r of R) {
      const q = r.sq || (r.sq = { e: 0, w: 0, u: 0, s: r.side, v: r.sideV });
      if (dt > 0) {
        if (r.free) q.e = q.w = q.u = 0;
        else soft(q, r.side - q.s - r.sideV * dt, r.sideV - q.v, dt);
        r.sv = r.sv == null ? r.v : r.sv + (r.v - r.sv) * (1 - Math.exp(-dt * 8));
        r.wk = (r.wk || 0) + (Math.max(0, Math.min(1, r.wobT)) - (r.wk || 0)) * (1 - Math.exp(-dt * 10));
        if (r.wk < 0.002) r.wk = 0;
      }
      (q.s = r.side), (q.v = r.sideV);
      (r.vs = r.side + q.e), (r.vv = r.free ? 0 : r.sideV + q.u + q.w);
    }
    const M = R[0];
    if (!M) return;
    const X = M.px || (M.px = { e: 0, w: 0, u: 0 }), Z = M.pz || (M.pz = { e: 0, w: 0, u: 0 });
    if (M.free) {
      if (M.f0) {
        // stx・stz: このコマで、なめらかに進んだはずの量(freeStep が足す)
        if (dt > 0) soft(X, M.fx - M.f0x - M.stx, 0, dt), soft(Z, M.fz - M.f0z - M.stz, 0, dt);
      } else {
        // 道の線に沿う走り(自動・補助)から移ったとき: 横のずれを引きつぐ
        const e = M.ve || 0;
        (X.e = -M.rtz * e), (Z.e = M.rtx * e), (X.w = X.u = Z.w = Z.u = 0);
      }
      (M.f0 = true), (M.f0x = M.fx), (M.f0z = M.fz);
    } else {
      if (M.f0) {
        const q = M.sq;
        (q.e = Z.e * M.rtx - X.e * M.rtz), (q.w = q.u = 0), (M.vs = M.side + q.e);
        X.e = X.w = X.u = Z.e = Z.w = Z.u = 0;
      }
      (M.f0 = false), (M.ve = M.sq.e);
    }
    M.stx = M.stz = 0;
  }

  // いまのコマの時刻(秒)。画面の書きかえにそろえてある(city.js の Pace)
  const clockS = () => (C && C.now ? C.now() : performance.now() / 1000);
  // ---------- 毎コマ(見た目・音・入力・表示) ----------
  function frame(real, p) {
    if (!on || !C || !G || !R.length) return;
    const s = C.sim;
    pollPad();
    const t = clockS();
    const M = R[0];
    // ほかの選手を置く(近くの人だけ。影は40m以内だけ)
    const blink = (r) => r.invT > 0 && !r.crash && Math.floor(t * 15) % 3 === 0; // 復帰の直後は点滅(その間は当たらない)。消えるのは3回に1回(見失わない)
    // カメラのすぐそば(自分のすぐ後ろ)に来た選手は、いったん消す(近いカメラだと、ヘルメットや背中が画面をふさぐ)。1.7m で消えて、2.1m で戻る
    const cp = C.camera.position;
    const camHide = (r, g) => {
      if (fpOn) return (r.camHide = false);
      const dx = g.position.x - cp.x, dz = g.position.z - cp.z, dy = g.position.y + 1.1 - cp.y;
      return (r.camHide = dx * dx + dz * dz + dy * dy * 0.5 < (r.camHide ? 4.4 : 2.9));
    };
    C.me.g.visible = fpOn || !blink(M);
    C.rival.g.visible = !blink(R[1]) && !camHide(R[1], C.rival.g);
    for (let i = 2; i < R.length; i++) {
      const r = R[i], d = r.along - s.along;
      const near2 = d > -70 && d < 180, vis = near2 && !blink(r) && !(d > -12 && d < 6 && camHide(r, r.b.g));
      if (r.b.g.visible !== vis) r.b.g.visible = vis;
      // 遠くて置かない選手: 回る動き(spinT。置くときにだけ進む)は、ここで終わりにする(あとで近づいたときに、理由なく回り出さないように)
      if (!near2) {
        if (r.spinT > 0) r.spinT = 0;
        continue;
      }
      // 名札は、カメラのすぐ前(自分の横や少し後ろ)では大きくかぶるので隠す
      const tv = d > 9 || d < -14;
      if (r.tag.visible !== tv) r.tag.visible = tv;
      const sh = Math.abs(d) < 40;
      if (sh !== r.shadow) (r.shadow = sh), (r.b.shadowOn = sh), r.b.g.traverse((o) => o.isMesh && (o.castShadow = sh && !o.userData.nsh));
      C.placeBiker(r.b, r.along, seen(r) + wob(r, s.t), real * s.speedX, s.paused ? 0 : r.v, !s.paused && !r.done && r.v > 0.3);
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
    // アシスト列車: 引いてくれる3人(自分が引かれているときは自分の前。そうでなければ、近くで引かれている選手の前)
    {
      let tw = M.towT > 0 ? M : null;
      if (!tw) for (const r of R) if (r.towT > 0 && near(r)) tw = tw || r;
      if (tw && !G.tow) {
        G.tow = [0, 1, 2].map(() => {
          const b = C.makeBiker(0xf4f6fa, 0xffc83d);
          kit(b, { acc: 0xffffff, kit: 0xffc83d });
          mergeStatic(b);
          b.g.traverse((o) => o.isMesh && (o.castShadow = true));
          G.root.add(b.g);
          const g0 = G;
          cpuModel(b, Object.assign({ shoe: TOW_LOOK.acc }, TOW_LOOK), () => G === g0);
          return b;
        });
      }
      if (G.tow)
        G.tow.forEach((b, k) => {
          b.g.visible = !!tw;
          if (!tw) return;
          C.placeBiker(b, Math.min((C.roadLen ? C.roadLen() : C.routeLen()) - 1, tw.along + 1.9 * (k + 1)), tw.side + Math.sin(t * 1.3 + k) * 0.06, real * s.speedX, s.paused ? 0 : tw.v, !s.paused);
          (b.sp = true), (b.grip = 1);
        });
      // 向かい風を受けている選手: 前から風の粒が当たる
      if (!s.paused)
        for (const r of R) {
          if (!(r.headT > 0) || !near(r) || rnd() > real * 26) continue;
          const q = C.riderPos(r.along, r.side);
          posOf(r, G.v3);
          emit(G.v3.x + q.tx * 2.4 + (rnd() - 0.5), G.v3.y + 0.4 + rnd() * 1.2, G.v3.z + q.tz * 2.4 + (rnd() - 0.5), "splash", -q.tx * 2, -q.tz * 2);
        }
    }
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
    drawGims(s, t, s.paused ? 0 : real);
    if (shoutT > 0 && (shoutT -= real) <= 0) shoutClear(false);
    drawTheme(s, t, s.paused ? 0 : real);
    drawPads(s, t);
    drawCones(s, t);
    drawShots(s);
    drawShields(s, t);
    // 止まっている間(見せ場の演出など)は、粒や画面の効果も止めておく
    const fr = s.paused ? 0 : real;
    drawCarry(t, fr);
    drawFires(s, t, fr);
    if (hzOn()) Hazard.frame(s, fr);
    drawNums(t);
    drawClouds(fr);
    drawFx2(fr);
    drawMarks(fr);
    if (burnT > 0) burnT = Math.max(0, burnT - fr);
    if (gutFlash > 0) gutFlash = Math.max(0, gutFlash - fr * 2.2);
    stepParticles(fr);
    camFx(real, p, s, M);
    sycon(s, M, real);
    // カメラ: ダッシュ中は視野を広げる。ブーストレーンでは一瞬ぐっと広げる
    const bk = M.boostT > 0 ? Math.min(1, M.boostT * 2) : 0;
    // 2段で追う(広がり始めも、なめらか。前は、ダッシュの瞬間に 1コマで 0.6度 広がり始めていた)
    kickA += (bk * 12 + padFlash * 8 - kickA) * (1 - Math.exp(-real * 11));
    kickFov += (kickA - kickFov) * (1 - Math.exp(-real * 11));
    if (padFlash > 0) padFlash = Math.max(0, padFlash - fr * 1.6);
    if (kickFov > 0.05) (C.camera.fov += kickFov * (fpOn ? 0.6 : 1) * (1 - jumpW)), C.camera.updateProjectionMatrix(); // 一人称・ハンドルはもとが広いので、広げるのは少なめ
    // 当たった・ぶつかったときは、カメラを少しゆらす
    // なめらかな波(1秒に6〜13回)で、当たった瞬間から始まって、すぐおさまる(shK: いまの強さ、shP: 始まってからの秒)。
    // 前は、1コマごとに でたらめな場所へ最大12cm 飛ばしていた。120コマの画面では、画面全体がガタガタふるえて見えた
    shK += (shakeT - shK) * (1 - Math.exp(-fr * 40));
    if (shakeT > 0) shakeT = Math.max(0, shakeT - fr);
    if (shK > 0.004) {
      shP += fr;
      const cam = C.camera, k = shK * (0.5 + 0.5 * shK) * (fpOn ? 0.35 : 1) * (reduce() ? 0.35 : 1), w = (hz) => Math.sin(shP * hz * Math.PI * 2);
      cam.translateX(k * 0.06 * (w(6.3) + 0.5 * w(11.1)));
      cam.translateY(k * -0.09 * (w(7.7) + 0.4 * w(13.3)));
      cam.rotateX(k * 0.005 * w(8.9));
      cam.rotateZ(k * 0.01 * w(5.7));
    } else shP = 0;
    blurFx(real, s, M);
    drawDuel(); // 競り合いのメーターも、カメラを決めたあと(ジャンプの横からの視点・ゆれのあと)
    tagFx(real);
    drawGuts(); // ガッツのバーは、名札を置いたあと(上がった名札に合わせる)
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
    overlay(real, bk * (1 - jumpW)); // 横から見ている間(ジャンプ)は、速さの線を出さない(線は、後ろから見る形に合わせてある)
    if (hitFlash > 0) hitFlash = Math.max(0, hitFlash - fr * 0.9);
    if ((hudT += real) > 0.1) (hudT = 0), hud(s), s.done && resLive();
  }
  // 名札の重なり(集団のとき): カメラに近い選手の名札から順に置き、先に置いた名札と画面の上で重なるときは、そのすぐ上へずらす(なめらかに動かす)。
  // 前は自分の名札の高さずつ3段までだったので、遠くの小さな名札は、近くの大きな名札をこえられずに、うすくなって重なったままだった。
  // 遠い名札は小さく・うすく(はっきり読めるのは近くの人)。こみあって上げすぎになる名札は、なめらかに消す(近くの名札の上に重ねて残さない)
  const TAG = { y: 2.15, w: 2.4, h: 0.6 };
  function tagFx(real) {
    const cam = C.camera, THREE = C.THREE;
    if (!G.tagV) (G.tagV = new THREE.Vector3()), (G.tagL = []), (G.tagP = []);
    const v = G.tagV, L = G.tagL, P = G.tagP;
    cam.updateMatrixWorld();
    const tv = Math.tan((cam.fov * Math.PI) / 360), asp = cam.aspect || 1;
    L.length = 0;
    for (const r of R) {
      if (r.kind === "me") continue;
      const tg = r.kind === "rival" ? G.rtag : r.tag, b = bikeOf(r);
      if (!tg || !tg.isSprite || !b || !b.g.visible || !tg.visible) continue;
      v.set(b.g.position.x, b.g.position.y + TAG.y, b.g.position.z).applyMatrix4(cam.matrixWorldInverse);
      const z = -v.z;
      if (!(z > 0.5)) continue;
      const far = Math.max(0, Math.min(1, (z - 25) / 55)), k = 1 - 0.35 * far;
      L.push({ tg, z, k, a: 1 - 0.45 * far, x: v.x / (z * tv * asp), y: v.y / (z * tv), hw: (TAG.w * k) / (2 * z * tv * asp), hh: (TAG.h * k) / (2 * z * tv), gp: 0.12 / (z * tv) });
    }
    L.sort((a, b) => a.z - b.z);
    let np = 0;
    for (const t of L) {
      let y = t.y, hit = true;
      for (let k = 0; k < 6 && hit; k++) {
        hit = false;
        for (let i = 0; i < np; i++) {
          const q = P[i];
          // すきま q.gp: 下の名札の上には、ガッツのバーが乗る(drawGuts)
          if (Math.abs(t.x - q.x) < (t.hw + q.hw) * 0.94 && Math.abs(y - q.y) < (t.hh + q.hh) * 0.96) (y = Math.max(y, q.y + q.hh + q.gp + t.hh)), (hit = true);
        }
      }
      // 置けない名札(上げすぎ = 画面の高さの1/5より上・画面の上のアイテムの箱の高さ(上から約19%)まで上がる)は、なめらかに消す。
      // 前は うすくして その場に残していたので、近くの読みたい名札の上に重なっていた。消した名札は、あとの名札の じゃまにしない
      const crowd = hit || y - t.y > 0.4 || (y > t.y && y + t.hh > 0.62);
      if (!crowd) {
        if (!P[np]) P[np] = {};
        Object.assign(P[np++], { x: t.x, y, hw: t.hw, hh: t.hh, gp: t.gp });
      }
      const u = t.tg.userData, lift = (y - t.y) * t.z * tv; // 画面の上でずらす高さを、その選手の遠さでの高さ(m)に直す
      // 消えていく間は、いまの高さのまま(下へもどりながら消えると、ほかの名札の上を横切る)
      if (u.lift == null) u.lift = crowd ? 0 : lift;
      else if (!crowd) u.lift += (lift - u.lift) * Math.min(1, real * 8);
      t.tg.position.y = TAG.y + u.lift;
      t.tg.scale.set(TAG.w * t.k, TAG.h * t.k, 1);
      const op = crowd ? 0 : t.a;
      u.op = u.op == null ? op : Math.abs(u.op - op) < 0.01 ? op : u.op + (op - u.op) * Math.min(1, real * 8);
      t.tg.material.opacity = u.op;
    }
  }
  // 速さのぶれ(js/post.js。きれいな絵づくりが入のときだけ働く): 速いほど画面のはしが流れる。ダッシュ・峠おろし・アシスト列車でさらに強く。
  // ⚙ の「速さのぶれ」で切れる。動きを減らす設定の端末では弱く(3分の1ほど)。止まっている間・ゴールの後・転んだときは流さない
  let mbK = 0, mbUse = null;
  function mbOn() {
    if (mbUse === null) {
      mbUse = true;
      try {
        mbUse = localStorage.getItem("city_race_mblur") !== "0";
      } catch (e) {}
    }
    return mbUse;
  }
  function blurFx(real, s, M) {
    if (typeof Post === "undefined" || !Post.motion) return;
    if (!mbOn()) return void ((mbK = 0), Post.motion(0)); // 切ったら、すぐ止める
    let want = 0;
    if (!s.paused && !s.done && !M.crash) {
      want = 0.04 * Math.pow(Math.max(0, Math.min(1, ((s.v || 0) - 6) / 11)), 1.2); // 22km/h から流れはじめ、61km/h でいっぱい
      if (M.boostT > 0) want += 0.026 * Math.min(1, M.boostT * 2);
      if (M.jetT > 0) want += 0.034 * Math.min(1, M.jetT);
      if (M.towT > 0) want += 0.03 * Math.min(1, M.towT);
      want = Math.min(0.075, want); // 重なっても、流しすぎない
      want *= 1 - 0.8 * jumpW; // ジャンプを横から見ている間は、ほとんど流さない(流れは、後ろから見る形に合わせた「画面のはしが奥へ流れる」形なので)
      if (reduce()) want *= 0.35;
    }
    mbK += (want - mbK) * Math.min(1, real * 5);
    if (want === 0 && mbK < 0.002) mbK = 0;
    // 流さない近さ: 後ろの視点は自分の体まで(+1.2m)、一人称・ハンドルは手とハンドルまで
    const g = C.me.g, e = g.matrixWorld.elements;
    Post.motion(mbK, e[0], e[1], e[2], fpOn ? 0.9 : C.camera.position.distanceTo(g.position) + 1.2);
  }
  // カメラのひとふり(0.75秒): 当てた・当てられた・1位に立ったとき、横の低い所から見て、すぐ戻る。
  // ハンドルを大きく切っている間・早送り(×5以上)・抜き去りの演出の間・動きを減らす設定では、やらない
  let sw = null, swCD = 0;
  function swing(kind, tgt) {
    const s = C.sim, M = R[0];
    if (!s || s.speedX >= 5 || reduce() || sw || swCD > 0 || M.crash || fpOn || jumpW > 0 || M.jz) return;
    if (Math.abs(M.sideV) > 1.1 || Math.abs(M.uS || 0) > 0.5 || Math.abs(input.r + input.tr - input.l - input.tl + input.gx) > 0.5) return;
    if (typeof Overtake !== "undefined" && Overtake.active()) return;
    sw = { kind, tgt, t: 0, T: 1, sd: 0 }; // (前は 0.75秒。横へ回りこむのが 0.17秒しかなく、画面が飛んで見えた)
    swCD = 3;
  }
  function camFx(real, p, s, M) {
    const cam = C.camera;
    if (swCD > 0) swCD -= real;
    // 一人称・ハンドルの視点: カメラを目の前・ステムの上に置く(横からのひとふり・傾け・持つ位置の高さは、後ろの視点だけ)
    if (fpCam(real, s, M)) return void ((sw = null), (jumpW = jumpSd = 0));
    // 角では、車体の傾きに合わせてカメラも少し傾け、速いほど少し低くする。
    // ひとふり・ジャンプの視点より先に付ける(そこから なめらかに移り、なめらかに戻る。前は、その間だけ付けていなくて、終わりの1コマで カメラが10cm・傾きが最大12度飛んだ)
    {
      const d = C.me.dyn, lean = ((d && d.cl && d.cl.a) || 0) + M.lean;
      // 曲がる向きへ、カメラも傾ける(2027.1.120: 0.3倍・上限0.16 → 0.42倍・上限0.22。曲がっている感じを強く)
      camRoll += (Math.max(-0.22, Math.min(0.22, lean * 0.42)) - camRoll) * Math.min(1, real * 5);
      if (!reduce()) {
        cam.rotateZ(-camRoll);
        // 持つ位置: ブラケットは目線が少し高く(前が見やすい)、下ハンは低い(速く感じる)
        cam.position.y += 0.05 - 0.15 * M.posK - Math.min(0.3, Math.abs(camRoll) * 1.6) * Math.min(1, (s.cv == null ? s.v : s.cv) / 9);
      }
    }
    // ジャンプ台: 飛んでいる間は、横の少し前から見る(台の先から回りこみ、着地のときに後ろへ戻る)。
    // 火山が乗り手のうしろに映る側から。早送り・動きを減らす設定では、やらない(後ろから追うまま)
    {
      const jz = M.jz, sm = (x) => x * x * (3 - 2 * x), c01 = (x) => Math.max(0, Math.min(1, x));
      let w = 0;
      // 回りこむのは、台の先をこえてから(カメラがレールの線を横切るのが、橋の切れ目の上になる。台の先の柱やレールのすぐそばを通らない)。戻るのも、着地の手前の切れ目の上で
      if (jz && !reduce() && s.speedX < 5 && !s.done) w = sm(c01((M.along - (jz.a0 - 2)) / 10)) * sm(c01((jz.a1 + 2 - M.along) / 11));
      jumpW = w;
      if (w <= 0.001) jumpSd = 0;
      else {
        sw = null;
        const hx = M.rtx != null && M.free ? M.rtx : p.tx, hz = M.rtx != null && M.free ? M.rtz : p.tz, tl = Math.hypot(hx, hz) || 1, fx = hx / tl, fz = hz / tl, rx = -fz, rz = fx; // 道の向き・右向き
        // 見る側: いつもは、火山が後ろに映る側。そちらの すぐ横に ほかの選手がいて自分が隠れるときだけ、反対側から(回りこみ始めに決めて、途中では変えない)。
        // 隠れる = カメラと自分を結ぶ線の上(カメラは 2.2m 前にいるので、横に d はなれた人は 0.34×d だけ前)に、自転車1台ぶんの近さでいる
        if (!jumpSd) {
          const d0 = jz.camRight || 1;
          const blk = (sd) => R.some((o) => {
            if (o === M || o.done) return false;
            const d = (o.side - M.side) * sd;
            return d > 0.3 && d < 6 && Math.abs(o.along - M.along - 0.34 * d) < 1.4;
          });
          jumpSd = blk(d0) && !blk(-d0) ? -d0 : d0;
        }
        const u = c01((M.along - jz.a0) / (jz.a1 - jz.a0)), sd = jumpSd, tall = cam.aspect < 1, far = tall ? 8.6 : 6.4;
        // 横 6.4m・前 2.2m(たて長の画面では 8.6m。横の幅がせまいので、はなれて見る)。高さは、はじめと終わりは腰の上、まん中は足もとより下(見上げる形になって、高く飛んで見える)
        G.v3.set(p.x + rx * far * sd + fx * 2.2, p.y + 0.9 - 1.4 * Math.sin(Math.PI * u), p.z + rz * far * sd + fz * 2.2);
        cam.position.lerp(G.v3, w);
        G.q.copy(cam.quaternion);
        G.v3.set(p.x + fx * 0.5, p.y + 0.95, p.z + fz * 0.5);
        cam.lookAt(G.v3);
        G.qB.copy(cam.quaternion);
        cam.quaternion.copy(G.q).slerp(G.qB, sm(c01(w * 1.7))); // 向きは、場所より早く乗り手へ向け、戻るときも あとまで乗り手を見る(回りこむ間も、自分が画面のまん中にいる)
        // 横からは、少し望遠で(広角のままだと、乗り手が小さい)
        cam.fov += ((tall ? 58 : 46) - cam.fov) * w;
        cam.updateProjectionMatrix();
      }
    }
    if (sw) {
      if (!s.paused) sw.t += real;
      const a = sw.t / sw.T, hard = Math.abs(M.uS || 0) > 0.6 || Math.abs(M.sideV) > 1.4;
      // 途中でハンドルを大きく切ったら、0.2秒で後ろへ戻す(前は1コマで戻って、画面が飛んだ)
      if (sw.out == null && hard && a < 0.5) sw.out = 1;
      if (sw.out != null && !s.paused) sw.out -= real / 0.2;
      if (a >= 1 || sw.out <= 0) sw = null;
      else {
        const k = (x) => x * x * (3 - 2 * x), w = k(Math.min(1, a / 0.34)) * k(Math.min(1, (1 - a) / 0.4)) * 0.92 * (sw.out == null ? 1 : k(sw.out));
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
      }
    }
  }
  let camRoll = 0;
  // ---------- 視点: 一人称(自分の目)・ハンドル(ステムの上) ----------
  // V キー・⚙ の中のボタン・設定の「視点」で、後ろ → 一人称 → ハンドル → 後ろ。選んだ視点は city.js が覚える(city_race_view。デュエルの視点とは別)。
  // 落車・くるっと回る・コースへ戻る間と、ゴールのあとは、いつもの後ろの視点にする(体の中が映らないように・ゴールの演出が見えるように)
  const VIEW_NAME = { fp: "一人称", bar: "ハンドル" };
  let fpOn = false, fpHid = false, fpV = "", fpRoll = 0;
  const viewOf = () => {
    const v = C && C.view ? C.view() : "";
    return v === "fp" || v === "bar" ? v : "";
  };
  function cycleView() {
    if (!C || !C.setView) return;
    const v = viewOf(), nx = v === "fp" ? "bar" : v === "bar" ? C.rearView() : "fp";
    C.setView(nx);
    pop("視点: " + (VIEW_NAME[nx] || "後ろ"), "#7fe0ff");
    viewBtn();
  }
  function viewBtn() {
    const b = typeof document !== "undefined" && document.querySelector("#rc-optb .vw b");
    if (b) b.textContent = VIEW_NAME[viewOf()] || "後ろ";
  }
  // ハンドルのサイコン: 自分のバイクのハンドルの前(アウトフロントのマウント)に付ける小さな画面(このアプリのオリジナルの形。ロゴは描かない)。
  // 速さ・時間・順位・ケイデンス・パワー・残りの距離を出す。一人称・ハンドルの視点では1秒に5回、ほかは1秒に1回だけ書きかえる
  let scn = null;
  function sycon(s, M, real) {
    const V = typeof View3D !== "undefined" ? View3D : null;
    const bg = V && V.bikeObj ? V.bikeObj() : null, bk = V && V.fitBike ? V.fitBike() : null;
    if (!bg || !bk || !bk.barClamp || !C.me) return;
    // 自分の乗り手の中にあるバイクだけ(ほかの選手を作っている間などは、つけない)
    let o = bg;
    while (o && o !== C.me.g) o = o.parent;
    if (!o) return;
    if (!scn || scn.bg !== bg) {
      if (scn && scn.g.parent) scn.g.parent.remove(scn.g);
      scn = makeSycon(bg, bk);
    }
    if (!scn.g.parent) bg.add(scn.g);
    if ((scn.t -= real) > 0) return;
    scn.t = fpOn ? 0.2 : 1;
    drawSycon(s, M);
  }
  function makeSycon(bg, bk) {
    const THREE = C.THREE;
    const g = new THREE.Group();
    g.name = "rcSycon";
    g.position.set(bk.barClamp.x, bk.barClamp.y, 0);
    const blk = new THREE.MeshStandardMaterial({ color: 0x15171b, roughness: 0.42, metalness: 0.35 });
    // マウントの腕(ハンドルのまん中から前へ)
    const arm = new THREE.Mesh(new THREE.BoxGeometry(0.075, 0.009, 0.018), blk);
    arm.position.set(0.042, -0.012, 0);
    // 本体は少し手前へ傾けて、画面が乗り手の方を向くように
    const head = new THREE.Group();
    head.position.set(0.088, -0.004, 0);
    head.rotation.z = 0.28;
    const body = new THREE.Mesh(new THREE.BoxGeometry(0.084, 0.017, 0.054), blk);
    const cv = document.createElement("canvas");
    cv.width = 256;
    cv.height = 160;
    const tex = new THREE.CanvasTexture(cv);
    tex.anisotropy = 4;
    if ("colorSpace" in tex) tex.colorSpace = THREE.SRGBColorSpace;
    else tex.encoding = THREE.sRGBEncoding;
    const scr = new THREE.Mesh(new THREE.PlaneGeometry(0.07, 0.044), new THREE.MeshBasicMaterial({ map: tex, toneMapped: false }));
    // 画面の向き: 上(+y)を向き、文字の上が前(+x)、文字の右が乗り手の右(+z)
    scr.quaternion.setFromRotationMatrix(new THREE.Matrix4().makeBasis(new THREE.Vector3(0, 0, 1), new THREE.Vector3(1, 0, 0), new THREE.Vector3(0, 1, 0)));
    scr.position.y = 0.0088;
    head.add(body, scr);
    g.add(arm, head);
    return { g, bg, cv, ctx: cv.getContext("2d"), tex, t: 0 };
  }
  function drawSycon(s, M) {
    const c = scn.ctx, W = 256, H = 160, RL = C.routeLen();
    const rt = Math.max(0, s.t - (goAt == null ? s.t : goAt));
    c.fillStyle = "#06090d";
    c.fillRect(0, 0, W, H);
    c.fillStyle = "rgba(255,255,255,.16)";
    c.fillRect(8, 36, W - 16, 2);
    c.fillRect(8, 112, W - 16, 2);
    c.textBaseline = "alphabetic";
    // 上の段: 時間と順位
    c.font = "700 22px system-ui, sans-serif";
    c.textAlign = "left";
    c.fillStyle = "#9fb3c8";
    c.fillText(fmtT(rt).slice(0, -3), 10, 27);
    c.textAlign = "right";
    c.fillStyle = RCOL[rank - 1] || "#ffffff";
    c.fillText(rank + " / " + R.length, W - 10, 27);
    // まん中: 速さ(ダッシュ中は金色)
    c.font = "800 66px system-ui, sans-serif";
    c.fillStyle = M.boostT > 0 ? "#ffd23d" : "#ffffff";
    c.fillText((s.v * 3.6).toFixed(1), W - 66, 98);
    c.font = "700 20px system-ui, sans-serif";
    c.fillStyle = "#9fb3c8";
    c.fillText("km/h", W - 10, 98);
    // 下の段: ケイデンス・パワー・残りの距離
    const cad = M.crash || s.v < 0.3 || !(M.P > 0) ? 0 : Math.round(GEAR.cad), pw = Math.round((M.P || 0) / 5) * 5;
    c.font = "700 23px system-ui, sans-serif";
    c.fillStyle = "#7fe0ff";
    c.textAlign = "left";
    c.fillText(cad + "rpm", 10, 143);
    c.textAlign = "center";
    c.fillText(pw + "W", W / 2 + 4, 143);
    c.textAlign = "right";
    c.fillText((Math.max(0, RL - s.along) / 1000).toFixed(1) + "km", W - 10, 143);
    scn.tex.needsUpdate = true;
  }
  // 自分の頭(顔・ヘルメット・サングラス)を見えなくする・戻す(影は残る。js/garage/view3d.js)
  function fpHead(on) {
    if (on === fpHid) return;
    fpHid = on;
    if (typeof View3D !== "undefined" && View3D.hideHead) View3D.hideHead(on);
  }
  // 一人称・ハンドルの視点の間だけ、黒いグローブを少し明るい灰色に(暗い道で、指先だけが浮いて見えないように。js/garage/view3d.js)。
  // 絵の読みこみを待つことがあるので、毎コマ呼ぶ(変わらなければ、すぐ戻る)
  function fpHands(on) {
    if (typeof View3D !== "undefined" && View3D.brightHands) View3D.brightHands(on);
  }
  function fpCam(real, s, M) {
    const v = viewOf(), cam = C.camera, g = C.me && C.me.g;
    const on = !!v && !!g && !s.done && !M.crash && !(M.spinT > 0) && !(M.dropT > 0);
    fpHead(on && v === "fp");
    fpHands(on);
    fpOn = on;
    if (!on) {
      if (cam.near !== 0.3) (cam.near = 0.3), cam.updateProjectionMatrix();
      fpV = "";
      return false;
    }
    const THREE = C.THREE, V3 = G.fpP || (G.fpP = new THREE.Vector3()), L = G.fpL || (G.fpL = new THREE.Vector3());
    g.updateWorldMatrix(true, false);
    let ok = null;
    const V = typeof View3D !== "undefined" ? View3D : null;
    if (v === "fp") ok = V && V.eyeWorld ? V.eyeWorld(V3) : null;
    else {
      // ステムの上: ハンドルの付け根(barClamp)から 11cm 後ろ・15cm 上
      const bk = V && V.fitBike ? V.fitBike() : null, bg = V && V.bikeObj ? V.bikeObj() : null;
      if (bk && bk.barClamp && bg && bg.parent) bg.updateWorldMatrix(true, false), (ok = V3.set(bk.barClamp.x - 0.11, bk.barClamp.y + 0.15, 0).applyMatrix4(bg.matrixWorld));
    }
    // 3Dのモデルがないとき(簡単な形の乗り手): 目・ハンドルの上の、だいたいの位置
    if (!ok) g.localToWorld(v === "fp" ? V3.set(0.42, 1.52, 0) : V3.set(0.5, 1.2, 0));
    // 体の揺れはそのまま使うが、細かいぶれはならす(自転車に対する位置で)。立ちこぎの左右の振れは、一人称では小さく
    g.worldToLocal(V3);
    if (v === "fp") {
      V3.z *= 0.35;
      // 一人称は、目から頭のすぐ後ろ上へ下げる(ロードバイクでは手がほぼ目の真下にあって、目からだと手とハンドルが画面に入らない)。
      // 頭は隠してあるので前は見え、体(首・背中)の中には入らない高さ。下ハンでは手が低く前になるので、少し多く下げる
      V3.x -= 0.25 + 0.06 * (M.posK || 0);
      V3.y += 0.04;
    }
    if (fpV !== v) L.copy(V3), (fpV = v), (fpRoll = 0);
    else L.lerp(V3, 1 - Math.exp(-real * 28));
    cam.position.copy(L);
    g.localToWorld(cam.position);
    // 向き: 自転車の向きと坂の傾き。コーナーの傾きは、一人称は半分ほど・ハンドルは8割(画面が回りすぎないように)
    const e = G.fpE || (G.fpE = new THREE.Euler()), q = G.fpQ || (G.fpQ = new THREE.Quaternion());
    fpRoll += (g.rotation.x * (v === "fp" ? 0.5 : 0.8) - fpRoll) * Math.min(1, real * 10);
    e.set(reduce() ? 0 : fpRoll, g.rotation.y, g.rotation.z, "YXZ");
    cam.quaternion.setFromEuler(e);
    // カメラの前(-z)を自転車の前(+x)へ。少し下を向けて、手とハンドル(とサイコン)が画面の下に入るように
    const pitch = v === "fp" ? 0.4 : 0.17;
    e.set(-pitch, -Math.PI / 2, 0, "YXZ");
    cam.quaternion.multiply(q.setFromEuler(e));
    // 画角: 縦 80・68度から(速いほど少し広く)。一人称は広め(手とブラケットが画面の下に入るように)。縦長の画面(スマホ)では、横に70度は入るように広げる(最大 92度)
    const fromW = (2 * Math.atan(Math.tan((70 * Math.PI) / 360) / Math.max(0.3, cam.aspect || 1)) * 180) / Math.PI;
    cam.fov = Math.min(92, Math.max((v === "fp" ? 80 : 68) + Math.min(8, (s.cv == null ? s.v : s.cv) * 0.45), fromW));
    cam.near = 0.06;
    cam.updateProjectionMatrix();
    return true;
  }
  function leanAdd(r, b, real, v) {
    const w = r.wk > 0 ? Math.sin(C.sim.t * 17 + r.ix) * 0.12 * r.wk : 0, vv = r.vv || 0;
    // ドリフトの倒し方と向き(r.dk: −1〜1): 始まり・終わり・曲がる向きが変わるときも、0.1秒ほどでなめらかに変わる
    // (前は、自転車の向きが1コマで 13〜25度飛んでいた。まっすぐの所では、向きを変えない)
    const sg = Math.max(-1, Math.min(1, r.kr * 60));
    r.dk = (r.dk || 0) + ((r.drift ? sg : 0) - (r.dk || 0)) * (1 - Math.exp(-real * 10));
    const want = Math.max(-0.3, Math.min(0.3, vv * 0.14)) + w + r.dk * 0.2 + (r.under > 0 ? sg * Math.min(0.12, r.under * 0.02) : 0);
    r.lean += (want - r.lean) * Math.min(1, real * 8);
    b.g.rotation.x += r.lean;
    // 横へ動く向き: 画面での横の速さ(r.vv。settle)から(前は計算の速さをそのまま使っていて、人にぶつかった瞬間に 1コマで約40度向きが変わった)
    // 肩がふれ合っている間は、横の速さが細かくゆれるので、向きは 0.1秒ほどでならす(前輪が、小きざみに左右へふるえて見えた)
    r.yv = (r.yv || 0) + (Math.atan2(vv, Math.max(3, r.sv == null ? v : r.sv)) - (r.yv || 0)) * (1 - Math.exp(-real * 12));
    b.g.rotation.y += r.yv - 0.22 * r.dk;
    // 当たったとき: くるっと1回転(はじめ速く、終わりゆっくり)しながら、ぴょんとはねる。回る時間(r.spinD)は 1秒(はじける 1.1秒・すべる 1.3秒)
    // 進み具合 u は、回る時間で割って 0〜1 にする(前は「1 − 残り秒」だったので、1秒より長い回り方では はじめの 0.1〜0.3秒が負になり、
    // その間、逆向きに回って、自転車が道に 20〜42cm 沈んでいた)
    // r.spA: いま回っている角度・r.spH: いま はねている高さ・r.spR: いまの横ゆれ。回っている途中で また当たったとき・転んだときも、いまの形から続ける
    // (前は、そこで角度が 0 に戻って、1コマで100度以上飛んでいた)
    if (r.spinT > 0) {
      if (!C.sim.paused) r.spinT = Math.max(0, r.spinT - real);
      const u = Math.max(0, 1 - r.spinT / Math.max(1, r.spinD || 1)), TP = Math.PI * 2;
      if (!(r.spU <= u)) (r.spA0 = Math.atan2(Math.sin(r.spA || 0), Math.cos(r.spA || 0))), (r.spH0 = r.spH || 0), (r.spR0 = r.spR || 0); // 回り始め・回り直し
      r.spU = u;
      // 速さは、0.1秒で上がりきって、だんだんゆっくりになる
      const f = u < 0.1 ? u * u * 10 : 1 - ((1 - u) * (1 - u)) / 0.9, k = Math.max(0, 1 - u * 4);
      r.spA = r.spA0 + (r.spinDir * TP - r.spA0) * f;
      r.spH = Math.max(Math.sin(Math.min(1, u * 1.6) * Math.PI) * 0.42, r.spH0 * k * k);
      r.spR = Math.sin(u * Math.PI * 3) * 0.25 * (1 - u) + r.spR0 * k * k;
    } else if (r.spA || r.spH || r.spR) {
      const k = Math.exp(-real * 9);
      (r.spU = 9), (r.spA = Math.atan2(Math.sin(r.spA), Math.cos(r.spA)) * k), (r.spH *= k), (r.spR *= k);
      if (Math.abs(r.spA) + r.spH + Math.abs(r.spR) < 0.004) r.spA = r.spH = r.spR = 0;
    }
    if (r.spA || r.spH || r.spR) (b.g.rotation.y += r.spA), (b.g.position.y += r.spH), (b.g.rotation.x += r.spR);
    if (r.hopT > 0) b.g.position.y += (0.5 - 0.5 * Math.cos((1 - r.hopT / 0.25) * Math.PI * 2)) * 0.14; // はね始めと着地も、なめらか
    // 人や自転車にぶつかった: よろける(軽く)
    if (r.stumT > 0) {
      // ゆれは、ぶつかった瞬間から数える(前は時計の途中から始まって、1コマで最大17度・10cm 飛んだ)
      const a = 1 - Math.min(1, r.stumT), k = (1 - a) * Math.min(1, a * 6);
      b.g.rotation.x += Math.sin(a * 15) * 0.3 * k;
      b.g.position.y += Math.abs(Math.sin(a * 10)) * 0.1 * k;
    }
    // 落車・コースアウト: 前へ1回転して、はずみながら横倒しになる → 終わりの0.5秒で起き上がる
    if (r.crash && r.crash.kind === "lift") {
      const u = r.crash.t / r.crash.T;
      b.g.position.y += Math.min(1, u * 2.5) * 2.2 + Math.sin(C.sim.t * 6) * 0.06;
      b.g.rotation.y += u * u * Math.PI * 2;
    } else if (r.crash) {
      // 回り始めは 0.1秒で速さが上がりきる(前は、1コマ目から最高の速さ)。起き上がりは、動き出しも終わりも なめらかに
      const cr = r.crash, a = Math.min(1, cr.t / 0.95), e = a < 0.12 ? (a * a) / 0.12 : 1 - ((1 - a) * (1 - a)) / 0.88, u0 = Math.max(0, Math.min(1, (cr.T - cr.t) / 0.5)), up = u0 * u0 * (3 - 2 * u0);
      // ジャンプの空中で転んだら、見えない床に寝ないで、前へくるくる回りつづける(着地したら、近いほうの「ちょうど何回転」へ寄せて止め、そこで横倒しになる)
      if (!C.sim.paused) {
        const air = inAir(r), q = 1 - Math.exp(-real * 15), W = 10;
        cr.airA = (cr.airA || 0) + ((air ? 1 : 0) - (cr.airA || 0)) * q; // 2段でならす(切りかわりが急にならないように)
        cr.airK = (cr.airK || 0) + (cr.airA - (cr.airK || 0)) * q;
        if (air) (cr.tum = (cr.tum || 0) + real * 6.2), (cr.tumV = 6.2), (cr.tumTo = null);
        else if (cr.tum) {
          // 着地したら、回っていた勢いのまま、ばねで止める(前は、着地の瞬間に回る速さが急に変わり、前輪が1コマで 30cm 飛んだ)
          if (cr.tumTo == null) cr.tumTo = Math.round((cr.tum + 1.2) / (Math.PI * 2)) * Math.PI * 2;
          const x = cr.tum - cr.tumTo, m = (cr.tumV + W * x) * real, d = Math.exp(-W * real);
          (cr.tum = cr.tumTo + (x + m) * d), (cr.tumV = (cr.tumV - W * m) * d);
        }
      }
      const k = cr.airK || 0, lie = 1 - 0.9 * k, ph = e * Math.PI * 2 + (cr.tum || 0);
      // 横倒しは、前転がおおむね終わってから(進み具合 0.5〜0.9。前転の途中で倒すと、さかさまの間に体が反対の横へ大きく振れて、道の外の壁に入った)
      const lu = Math.max(0, Math.min(1, (a - 0.5) / 0.4)), roll = cr.spin * 1.42 * lu * lu * (3 - 2 * lu) * up * lie;
      b.g.rotation.z -= ph;
      b.g.rotation.x += roll;
      b.g.rotation.y += cr.spin * e * 1.3 * up * lie * (cr.yk || 1);
      b.g.position.y += crashUp(ph, roll, k, a);
      // 空中では、腰のあたり(0.9m 上)を中心に回る(足もとを中心に回ると、大きくふり回されて見える)
      if (k > 0.001) {
        const f = -0.9 * Math.sin(ph) * k;
        b.g.position.x += Math.cos(b.g.rotation.y) * f;
        b.g.position.z -= Math.sin(b.g.rotation.y) * f;
      }
    }
    // コースへ戻る: 上から降りてきて、小さくはずむ
    if (r.dropT > 0) {
      const u = 1 - r.dropT / 0.7;
      b.g.position.y += u < 0.6 ? (r.dropH || 1.6) * (1 - u / 0.6) * (1 - u / 0.6) : Math.sin(((u - 0.6) / 0.4) * Math.PI) * 0.18;
    }
  }
  // 転んで回っているとき、足もとを何m 持ち上げるか。ph: 前転の角度、roll: 横倒しの角度、k: 空中(0〜1)、a: 転び始めてからの進み具合(0〜1)
  // 腰(前 0.1m・上 0.9m)の高さで決める: 立つ・横たわるときは、体が地面に付く高さ(n0)。回っている間は、どの向きでも頭も車輪も地面に入らない高さ(nx)で、
  // 45度のうちに行き来する。そこへ、ひと山の小さな跳ね(13cm)を足す。
  // (前は、いちばん低い所が地面に付くように毎コマ持ち上げていたので、下になる所が前輪からヘルメットに変わった瞬間に、上へ 1コマ9cm 突き上げられた)
  function crashUp(ph, roll, k, a) {
    const cr = Math.cos(roll), sr = Math.abs(Math.sin(roll)), T = Math.PI * 2, u = Math.min(1, a / 0.65);
    const n0 = 0.9 * cr + lieLift(cr, sr), nx = Math.max(n0, 1.13 * cr + 0.22 * sr), w = Math.sin(Math.min(Math.PI / 2, Math.abs(ph - Math.round(ph / T) * T) * 2));
    return n0 + (nx - n0) * (w + (1 - w) * k) + 0.52 * u * (1 - u) * (1 - k) - (0.9 * Math.cos(ph) - 0.1 * Math.sin(ph)) * cr;
  }
  // 横倒しにした自転車+乗り手の、いちばん低い所が、足もとより何m下か(0 以上)
  // 形の要所 [上 y, 横の半分の幅 z](自転車の向きの座標・m): 車輪・ペダルの足・ハンドルの はし・肩・背中・ヘルメット。なめらかに混ぜる(K: 混ぜる強さ)
  const CR_PTS = [[0, 0.03], [0.12, 0.03], [0.34, 0.03], [0.55, 0.03], [0.1, 0.15], [1.0, 0.22], [1.45, 0.22], [1.17, 0.18], [1.6, 0.12], [1.86, 0.12]];
  function lieLift(cr, sr) {
    const K = 28;
    let a = 0, b = 0;
    for (const [y, z] of CR_PTS) (a += Math.exp(-K * (y * cr - z * sr))), (b += Math.exp(-K * y));
    return Math.max(0, Math.log(a / b) / K);
  }
  const bikeOf = (r) => (r.kind === "me" ? C.me : r.kind === "rival" ? C.rival : r.b);
  // 街の車・人・自転車にぶつかった(選手ごと。px,pz: 位置、fx,fz: 進む向き)。車は落車(はね返って転ぶ。車もゆれて止まり、ハザードを点ける)、
  // 人や自転車は、おたがいによろける(短く・やさしく)
  const carHalf = (e) => (e.obj && e.obj.userData.size ? e.obj.userData.size[1] / 3 : 0.85);
  function bumpTraffic(r, dt, s) {
    if (r.hitCD > 0) return void (r.hitCD -= dt);
    if (r.crash || r.invT > 0 || r.done || r.towT > 0 || (r.dnf && !isMe(r))) return; // 脱落したほかの選手は、道の端で止まっている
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
      // 軽くぶつかった: 速さは 7割ほど残る(前は半分以下になり、ふらつきも1秒以上。角の先の人や車で、何度も止まりそうになった)
      setV(r, Math.max(1.5, r.v * (car ? 0.7 : 0.72)));
      r.wobT = car ? 0.6 : 0.7;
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

  // 粒(きらめき・土けむり)が、カメラのそばで大きくなりすぎないようにする(近いカメラだと、すぐ横を通る粒が、画面をふさぐ大きな板に見える)。
  // zc m より近い粒は、zc m のときの大きさで止める。z0〜z1 m の間は、近いほどうすくして消す
  function nearCap(mat, zc, z0, z1) {
    const f = (v) => v.toFixed(2);
    mat.onBeforeCompile = (sh) => {
      sh.vertexShader = sh.vertexShader
        .replace("void main() {", "varying float vNearK;\nvoid main() {\n\tvNearK = 1.0;")
        .replace("gl_PointSize *= ( scale / - mvPosition.z );", `gl_PointSize *= ( scale / max( - mvPosition.z, ${f(zc)} ) );\n\t\tvNearK = smoothstep( ${f(z0)}, ${f(z1)}, - mvPosition.z );`);
      sh.fragmentShader = sh.fragmentShader.replace("void main() {", "varying float vNearK;\nvoid main() {").replace("#include <color_fragment>", "#include <color_fragment>\n\tdiffuseColor.a *= vNearK;");
    };
    mat.customProgramCacheKey = () => "nearCap" + [zc, z0, z1].map(f).join(",");
    return mat;
  }
  // 細長い板(風の筋。uv の y が太さの向き)が、カメラのそばで太い帯にならないようにする。
  // zc m より近い所は、板のまん中だけを描いて、画面の上の太さを zc m のときのまま止める。z0〜z1 m の間は、近いほどうすくして消す。
  // 点ごとの距離で決めるので、長い筋の「カメラに近い部分だけ」が細く・うすくなる(遠い部分と、zc m より先の筋は、もとのまま)
  function nearThin(mat, zc, z0, z1) {
    const f = (v) => v.toFixed(2);
    mat.onBeforeCompile = (sh) => {
      sh.vertexShader = sh.vertexShader.replace("void main() {", "varying vec3 vNearP;\nvarying float vNearV;\nvoid main() {").replace("#include <project_vertex>", "#include <project_vertex>\n\tvNearP = mvPosition.xyz;\n\tvNearV = uv.y;");
      sh.fragmentShader = sh.fragmentShader
        .replace("void main() {", "varying vec3 vNearP;\nvarying float vNearV;\nvoid main() {")
        .replace("#include <color_fragment>", `#include <color_fragment>\n\tfloat nearD = length( vNearP );\n\tfloat nearW = abs( vNearV - 0.5 ) * 2.0 * max( 1.0, ${f(zc)} / max( nearD, 0.05 ) );\n\tdiffuseColor.a *= smoothstep( ${f(z0)}, ${f(z1)}, nearD ) * ( 1.0 - smoothstep( 1.0, 1.15, nearW ) );`);
    };
    mat.customProgramCacheKey = () => "nearThin" + [zc, z0, z1].map(f).join(",");
    return mat;
  }
  // ダッシュの光の筋: 通った所(0.3mごと)を覚えて、後ろへ細くなる筋にする。
  // 1本ごとに [横の位置(m, 右が +), 道からの高さ(m), 芯の半分の幅, 光のふちの半分の幅, 濃さ, 上下のゆれ(m)]
  const TRAIL = [
    [0, 0.06, 0.05, 0.28, 0.75, 0], // 足もと: タイヤの通った所
    [-0.22, 1.0, 0.035, 0.16, 0.85, 0.035], // 左手の高さ
    [0.22, 1.0, 0.035, 0.16, 0.85, 0.035], // 右手の高さ
  ];
  const TRA = [0, 0.3, 1, 0.3, 0]; // 横の5点(外のふち・芯のふち・芯・芯のふち・外のふち)の濃さの割合
  function trail(p, bk, t) {
    const H = G.th, N = G.TN, K = G.TK;
    if (G.thN === 0 || Math.hypot(p.x - H[0], p.z - H[2]) > 0.3) {
      H.copyWithin(5, 0, (N - 1) * 5);
      (H[0] = p.x), (H[1] = p.y), (H[2] = p.z), (H[3] = p.tx), (H[4] = p.tz);
      G.thN = Math.min(N, G.thN + 1);
    }
    const on = bk > 0.02 && G.thN > 3;
    G.trM.visible = on;
    if (!on) return;
    const pos = G.trM.geometry.attributes.position.array, col = G.trM.geometry.attributes.color.array;
    const cp = C.camera.position;
    const dk = driftFx > 0 ? 1 : 0;
    for (let s2 = 0; s2 < G.TS; s2++) {
      const [off, hy, wc, wh, k0, wob] = TRAIL[s2], xs = [-wh, -wc, 0, wc, wh];
      for (let i = 0; i < N; i++) {
        const j = Math.min(i, G.thN - 1) * 5, u = i / (N - 1);
        const nx = -H[j + 4], nz = H[j + 3];
        const tp = 1 - u * 0.7, y = H[j + 1] + hy + (wob ? Math.sin(u * 8 - t * 12 + s2 * 1.7) * wob : 0);
        // カメラのそば(2m より近く)では消す。4.5m より先で、もとの濃さ(近いカメラの真下を筋が通ると、画面の下をふさぐため)
        const near = Math.min(1, Math.max(0, (Math.hypot(H[j] - cp.x, H[j + 2] - cp.z) - 2) / 2.5));
        const a = (i >= G.thN ? 0 : (1 - u) * Math.min(1, u * 12)) * bk * k0 * near;
        // 暖かい色(金 → 桃色)。ドリフト中は青緑
        const r = dk ? 0.3 : 1, g = dk ? 1 : 0.75 - u * 0.45, b = dk ? 0.75 + u * 0.2 : 0.25 + u * 0.4;
        for (let c = 0; c < K; c++) {
          const o = ((s2 * N + i) * K + c) * 3, oc = ((s2 * N + i) * K + c) * 4;
          const k = off + xs[c] * tp;
          (pos[o] = H[j] + nx * k), (pos[o + 1] = y), (pos[o + 2] = H[j + 2] + nz * k);
          (col[oc] = r), (col[oc + 1] = g), (col[oc + 2] = b), (col[oc + 3] = a * TRA[c]);
        }
      }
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
    const R0 = G.dRoot, Ld = G.dLid, Gr = G.dGear, cp = C.camera.position;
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
        // カメラのすぐ近くの箱は、小さくして消す(箱の中心から 2.5m で縮みはじめ、1.1m で消える)。
        // 後ろから追うカメラは、取った箱(開いてふくらむ)と、となりの列の箱のすぐ上を通る。そのままだと、
        // 箱のふた・紫の光の玉・光の柱が画面いっぱいにかぶる。光の玉(開くと半径2mほど)の中にもカメラが入らない
        const qx = c.x - cp.x, qy = y + 0.45 - cp.y, qz = c.z - cp.z, nk = (Math.sqrt(qx * qx + qy * qy + qz * qz) - 1.1) / 1.4;
        if (nk <= 0) continue;
        if (nk < 1) sc *= nk;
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
        const out = WR ? 0.71 : 1.0; // 道のはしから外へ(m)。異世界のコースは、岩の壁のまん中
        const sd = b.dir > 0 ? -0.9 - out : Math.min(W, 14) - 0.9 + out; // 右へ曲がるなら左の外、左へ曲がるなら右の外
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
  // 飛んでいる物: 投げた人から相手へ、山なりに。ミラーは低く速く(回りながら)、焼きいもは高く、ふうせんはふわっと上へ(相手の頭の上に着く)
  const ARC = { splash: 2.2, mir: 0.7, imo: 2.8, bal: 1.4 }, LANDY = { splash: 1.1, mir: 1.2, imo: 2.0, bal: 2.8 }, nShot = { splash: 0, mir: 0, imo: 0, bal: 0 };
  function drawShots(s) {
    for (const m of G.bots) m.visible = false;
    for (const k in G.fly) for (const m of G.fly[k]) m.visible = false;
    for (const k in nShot) nShot[k] = 0;
    for (const sh of shots) {
      if (!sh.on) continue;
      const kd = sh.kind || "splash", pool = kd === "splash" ? G.bots : G.fly[kd];
      if (!pool || nShot[kd] >= pool.length) continue;
      if (!near(sh.from) && !(sh.to && near(sh.to))) continue;
      const m = pool[nShot[kd]++];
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
      tmpA.y = sh.sy + (G.v3.y + LANDY[kd] - sh.sy) * a + Math.sin(a * Math.PI) * ARC[kd];
      m.position.set(tmpA.x, tmpA.y, tmpA.z);
      if (kd === "mir") m.rotation.set(0, sh.t * 22, 0);
      else if (kd === "imo") m.rotation.set(sh.t * 4, sh.t * 9, sh.t * 6), m.scale.setScalar(1.3);
      else if (kd === "bal") m.rotation.set(0, sh.t * 2, Math.sin(sh.t * 7) * 0.3), m.scale.setScalar(0.35 + 0.65 * a);
      else m.rotation.set(sh.t * 14, 0, sh.t * 9);
      m.visible = true;
    }
  }
  // 人に付いている物: 焼きいも(頭の上で跳ねる。残りが少ないほど赤く光って、速く跳ねる)・あべこべのうず・やまびこベル(と体のまわりの金の輪)・でかふうせん(ひもで後ろの上に)
  function drawCarry(t, fr) {
    for (let i = 0; i < 8; i++) {
      const r = R[i], b = r && bikeOf(r), show = !!(r && b && b.g.visible && !r.done && near(r));
      const pot = G.imos[i], bal = G.bals[i], str = G.strs[i], bel = G.bells[i], rev = G.revs[i];
      const hI = show && r.imoT > 0, hB = show && r.balT > 0, hL = show && r.bellT > 0, hR = show && r.revT > 0;
      if (pot.visible !== hI) pot.visible = hI;
      if (bal.visible !== hB) (bal.visible = hB), (str.visible = hB);
      if (bel.visible !== hL) bel.visible = hL;
      if (rev.visible !== hR) rev.visible = hR;
      if (!(hI || hB || hL || hR)) continue;
      const p = b.g.position, me = isMe(r);
      // 頭の上: 名札(2.15m)のある選手は、名札の上に。自分は頭のすぐ上(一人称・ハンドルの視点では、カメラにかぶるので出さない)
      let top = me ? 2.05 : 2.8;
      if (me && fpOn) (pot.visible = rev.visible = false), (bel.userData.bell.visible = false);
      else bel.userData.bell.visible = true;
      if (hI) {
        const u = 1 - Math.min(1, r.imoT / 7), f = 5 + 14 * u;
        pot.position.set(p.x, p.y + top + Math.abs(Math.sin(t * f)) * (0.12 + 0.1 * u), p.z);
        pot.rotation.set(Math.sin(t * 9) * 0.25, t * 2.2, Math.sin(t * 7) * 0.3);
        pot.scale.setScalar(1.3);
        pot.userData.m.emissiveIntensity = 0.08 + u * 0.9 * (0.55 + 0.45 * Math.sin(t * f * 2));
        if (fr > 0 && rnd() < fr * 12) emit(pot.position.x, pot.position.y + 0.18, pot.position.z, "steam", 0, 0);
        top += 0.5;
      }
      if (hR) {
        rev.position.set(p.x, p.y + top + 0.05, p.z);
        rev.rotation.set(Math.sin(t * 3) * 0.2, t * 7, 0);
        top += 0.35;
      }
      if (hL) {
        bel.position.copy(p);
        const bb = bel.userData.bell, hl = bel.userData.halo;
        bb.position.y = top + 0.22;
        bb.rotation.z = Math.sin(t * 6) * 0.4;
        hl.rotation.y = t * 1.5;
        hl.material.opacity = r.bellT < 2 && Math.sin(t * 20) < 0 ? 0.12 : 0.5;
      }
      if (hB) {
        // ほかの選手: 後ろの上(3.4m)。自分: カメラの前をふさがないように、右の横の上に小さめに
        const q = C.riderPos(r.along, r.side), sw = (me ? 1.05 : 0) + Math.sin(t * 1.7 + i) * 0.18, bk = me ? 0.15 : 1.0;
        const bx = p.x - q.tx * bk - q.tz * sw, bz = p.z - q.tz * bk + q.tx * sw, by = p.y + (me ? 2.7 : 3.4) + Math.sin(t * 2.3 + i) * 0.08;
        // 付いた直後はふくらみ、終わる前(1秒)はしぼむ
        const k = (me ? 0.62 : 1) * (r.balT < 1 ? 0.6 + 0.4 * r.balT : Math.min(1, 0.3 + (6 - r.balT) * 3));
        bal.position.set(bx, by, bz);
        bal.rotation.set(Math.sin(t * 1.3 + i) * 0.12, 0, sw * 0.5);
        bal.scale.setScalar(k);
        // ひも: サドルの後ろの上から、ふうせんの結び目まで
        const sx = p.x - q.tx * 0.3, sy = p.y + 1.1, sz = p.z - q.tz * 0.3;
        G.v3b.set(bx - sx, by - 0.86 * k - sy, bz - sz);
        const len = G.v3b.length() || 1;
        str.position.set(sx, sy, sz);
        str.quaternion.setFromUnitVectors(G.up, G.v3b.divideScalar(len));
        str.scale.set(1, len, 1);
      }
    }
  }
  // ねずみ花火: 地面で回る輪(だいだいと黄色で点滅)と、まわりに飛ぶ火花
  function drawFires(s, t, fr) {
    G.fwM.color.copy(Math.floor(t * 12) % 2 ? G.fwA : G.fwB);
    for (let i = 0; i < G.fws.length; i++) {
      const f = fires[i], m = G.fws[i], vis = !!(f && f.on && Math.abs(f.along - s.along) < 150);
      if (m.visible !== vis) m.visible = vis;
      if (!vis) continue;
      const q = C.riderPos(f.along, f.side);
      m.position.set(q.x, q.y + 0.12, q.z);
      m.rotation.y = t * 28;
      m.children[1].scale.setScalar(0.8 + 0.35 * Math.abs(Math.sin(t * 17 + i)));
      if (fr > 0 && Math.abs(f.along - s.along) < 90) {
        f.eAcc += fr * 55;
        while (f.eAcc >= 1) {
          f.eAcc -= 1;
          const a = rnd() * 6.283;
          emit(q.x, q.y + 0.15, q.z, "fire", Math.cos(a), Math.sin(a));
          // ときどき、大きな星の火花も(遠くからでも見える)
          if (rnd() < 0.12) starBurst(q.x, q.y + 0.25, q.z, PAL.fire, 1, 1.6);
        }
      }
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
  // ---------- レースデュエルの見た目 ----------
  // 頭の上に浮かぶ文字(ダメージの数・コンボ・反応・しるし)。少し上がって 1.15秒で消える。同じ人に続けて出すときは、前の文字の上へ
  function num(r, text, col, k = 1) {
    if (!G || !G.nums || !r) return;
    const sp = G.nums[(G.nNext = (G.nNext + 1) % G.nums.length)], u = sp.userData, c = u.cv.getContext("2d"), now = clockS();
    c.clearRect(0, 0, 512, 96);
    c.font = "900 62px sans-serif";
    c.textAlign = "center";
    c.textBaseline = "middle";
    c.lineJoin = "round";
    c.lineWidth = 12;
    c.strokeStyle = "rgba(8,10,18,0.92)";
    c.strokeText(text, 256, 50, 490);
    c.fillStyle = col;
    c.fillText(text, 256, 50, 490);
    u.tx.needsUpdate = true;
    u.tw = Math.min(1, (c.measureText(text).width + 26) / 512); // 文字の幅(重ならないように並べるのに使う)
    let stack = 0;
    for (const o of G.nums) if (o !== sp && o.visible && o.userData.r === r && now - o.userData.t0 < 0.7) stack++;
    Object.assign(u, { t0: now, r, k, lift: Math.min(3, stack) * 0.4 });
    sp.visible = true;
  }
  const numL = [], numP = [];
  function drawNums(t) {
    const cam = C.camera, th = Math.tan(((cam.fov || 60) * Math.PI) / 360), asp = cam.aspect || 1.6;
    numL.length = numP.length = 0;
    for (const sp of G.nums) if (sp.visible) numL.push(sp);
    numL.sort((a, b) => a.userData.t0 - b.userData.t0); // 先に出た文字はその場所。あとの文字が重なったら上へずらす
    for (const sp of numL) {
      const u = sp.userData, a = t - u.t0, b = u.r && bikeOf(u.r);
      if (a > 1.15 || a < 0 || !b || !b.g.visible) {
        sp.visible = false;
        u.r = null;
        continue;
      }
      const p = b.g.position, d = cam.position.distanceTo(p);
      sp.position.set(p.x, p.y + (isMe(u.r) ? 2.5 : 3.1) + a * 0.55, p.z);
      const pop = a < 0.12 ? 0.6 + (a / 0.12) * 0.55 : a < 0.22 ? 1.15 - ((a - 0.12) / 0.1) * 0.15 : 1;
      const sc = 0.6 * u.k * pop * Math.max(1, Math.min(2.6, d / 16));
      sp.scale.set(sc * 5.33, sc, 1);
      sp.material.opacity = a > 0.8 ? Math.max(0, 1 - (a - 0.8) / 0.35) : 1;
      // 画面の上で、前に置いた文字と重なっていたら、その上へ
      const d2 = Math.max(1, cam.position.distanceTo(sp.position));
      G.v3b.copy(sp.position).project(cam);
      if (G.v3b.z > 1) continue;
      const hh = (sc * 0.7) / (2 * d2 * th), hw = (sc * 5.33 * (u.tw || 1)) / (2 * d2 * th * asp);
      let y = G.v3b.y;
      const x = G.v3b.x;
      for (let k = 0; k < 6; k++) {
        const o = numP.find((q) => Math.abs(q.x - x) < q.hw + hw && Math.abs(q.y - y) < q.hh + hh);
        if (!o) break;
        const dy = o.y + o.hh + hh + 0.006 - y;
        y += dy;
        sp.position.y += dy * d2 * th;
      }
      numP.push({ x, y, hw, hh });
    }
  }
  // 名札: 名前と、ハート(残りの数)。脱落したら灰色で「脱落」。plain: レースの前の名札(名前だけ)に戻す
  function heart(c, x, y, sz, col) {
    c.fillStyle = col;
    c.beginPath();
    c.moveTo(x, y + sz * 0.85);
    c.bezierCurveTo(x - sz * 1.25, y - sz * 0.05, x - sz * 0.85, y - sz * 1.15, x, y - sz * 0.45);
    c.bezierCurveTo(x + sz * 0.85, y - sz * 1.15, x + sz * 1.25, y - sz * 0.05, x, y + sz * 0.85);
    c.fill();
  }
  function drawTag(r, plain) {
    const sp = r && r.tag, cv = sp && sp.material && sp.material.map && sp.material.map.image;
    if (!cv || !cv.getContext) return;
    const sig = plain ? "p" : r.dnf ? "x" : "h" + r.hearts;
    if (r.tagSig === sig) return;
    r.tagSig = sig;
    const c = cv.getContext("2d"), W = cv.width, x = !plain && r.dnf, room = plain ? W - 24 : W - 114;
    c.clearRect(0, 0, W, cv.height);
    c.fillStyle = x ? "rgba(36,36,42,0.7)" : "rgba(8,10,14,0.75)";
    c.fillRect(0, 8, W, 48);
    c.fillStyle = x ? "#666" : r.css;
    c.fillRect(0, 8, 6, 48);
    c.textBaseline = "middle";
    c.textAlign = "left";
    let fs = 30;
    c.font = `700 ${fs}px sans-serif`;
    const tw = c.measureText(r.name).width;
    if (tw > room) (fs = Math.max(18, Math.floor((fs * room) / tw))), (c.font = `700 ${fs}px sans-serif`);
    c.fillStyle = x ? "#9a9aa2" : "#fff";
    c.fillText(r.name, 16, 33, room);
    if (!plain) {
      if (x) (c.font = "900 27px sans-serif"), (c.fillStyle = "#ff5a6a"), (c.textAlign = "right"), c.fillText("脱落", W - 10, 34), (c.textAlign = "left");
      else for (let k = 0; k < HEART0; k++) heart(c, W - 22 - (HEART0 - 1 - k) * 29, 34, 12, k < r.hearts ? "#ff4f6a" : "rgba(255,255,255,0.2)");
    }
    sp.material.map.needsUpdate = true;
  }
  // ガッツのバー(名札のすぐ上)。近くの選手だけ。自分は計器に出す。下地・減った分(白)・残り(緑 → 黄 → 赤。当たった瞬間は白く光る)
  // 名札が重なりをよけて上がったときも、いっしょに上がる(前は 2.45m のままで、上がった名札の名前の上にかぶっていた)。名札の大きさにも合わせる。
  // 名札を置いたあと(tagFx のあと)に呼ぶ
  function drawGuts() {
    let n = 0;
    const q = C.camera.quaternion, s = C.sim;
    G.v3.set(1, 0, 0).applyQuaternion(q);
    const rx = G.v3.x, ry = G.v3.y, rz = G.v3.z;
    for (const r of R) {
      if (isMe(r) || r.dnf || r.done || n >= 8) continue;
      const d = r.along - s.along;
      if (d > 50 || d < -30 || (d < 9 && d > -14)) continue; // 名札と同じ: カメラのすぐ前では出さない
      if (r.gut >= GUT0 && r.gutLag >= GUT0 - 0.5) continue; // 満タンの人には出さない(減った人だけ)
      const b = bikeOf(r);
      if (!b || !b.g.visible) continue;
      const tg = r.kind === "rival" ? G.rtag : r.tag, f = Math.max(0, r.gut / GUT0), lg = Math.max(f, r.gutLag / GUT0);
      let px = b.g.position.x, pz = b.g.position.z, y = b.g.position.y + 2.45, kb = 1;
      if (tg && tg.isSprite) {
        if (!tg.visible || tg.material.opacity < 0.3) continue; // バーは名札につくもの: 名札が出ていない・消えかけのときは出さない(バーだけ宙に浮かないように)
        // 名札の札(絵の上下の透明な所を除く)の上のふちの、すぐ上
        tg.getWorldPosition(G.v3);
        kb = tg.scale.x / TAG.w;
        (px = G.v3.x), (pz = G.v3.z), (y = G.v3.y + tg.scale.y * 0.375 + 0.075 * kb);
      }
      const W = 2.3 * kb;
      G.s3.set(W + 0.07 * kb, 0.13 * kb, 1);
      G.v3.set(px, y, pz);
      G.m4.compose(G.v3, q, G.s3);
      G.gbBg.setMatrixAt(n, G.m4);
      let off = (-W * (1 - lg)) / 2;
      G.s3.set(Math.max(0.001, W * lg), 0.075 * kb, 1);
      G.v3.set(px + rx * off, y + ry * off, pz + rz * off);
      G.m4.compose(G.v3, q, G.s3);
      G.gbLag.setMatrixAt(n, G.m4);
      off = (-W * (1 - f)) / 2;
      G.s3.set(Math.max(0.001, W * f), 0.075 * kb, 1);
      G.v3.set(px + rx * off, y + ry * off, pz + rz * off);
      G.m4.compose(G.v3, q, G.s3);
      G.gbFill.setMatrixAt(n, G.m4);
      if (r.gutHold > 0.38) G.col.setRGB(1.8, 1.8, 1.8);
      else if (f > 0.5) G.col.setRGB(0.35, 1.25, 0.55);
      else if (f > 0.25) G.col.setRGB(1.35, 1.0, 0.2);
      else G.col.setRGB(1.45, 0.28, 0.25);
      G.gbFill.setColorAt(n, G.col);
      n++;
    }
    G.s3.set(1, 1, 1);
    G.gbBg.count = G.gbLag.count = G.gbFill.count = n;
    if (n) (G.gbBg.instanceMatrix.needsUpdate = G.gbLag.instanceMatrix.needsUpdate = G.gbFill.instanceMatrix.needsUpdate = true), (G.gbFill.instanceColor.needsUpdate = true);
  }
  // 湯けむり(白い玉が5つ、ゆっくり広がって消える)と、湯気の粒
  function drawClouds(fr) {
    const s = C.sim;
    for (let i = 0; i < G.clouds.length; i++) {
      const c = steams[i], cl = G.clouds[i], vis = !!(c && c.on && Math.abs(c.along - s.along) < 120);
      if (cl.ps[0].visible !== vis) for (const sp of cl.ps) sp.visible = vis;
      if (!vis) continue;
      const u = c.t / c.T, fade = Math.min(1, c.t / 0.3) * Math.min(1, (c.T - c.t) / 1.3);
      cl.m.opacity = 0.7 * fade;
      for (const sp of cl.ps) {
        const o = sp.userData.o, q = C.riderPos(c.along + o[0] * 2.4, c.side + o[1] * 1.2), sc = 2.4 + 1.8 * u + o[2] * 1.3;
        sp.position.set(q.x, q.y + 0.75 + o[2] * 0.9 + u * 0.7, q.z);
        sp.scale.set(sc, sc * 0.82, 1);
      }
      if (fr > 0 && fade > 0.3) {
        c.acc = (c.acc || 0) + fr * 26;
        while (c.acc >= 1) {
          c.acc -= 1;
          const q = C.riderPos(c.along + (rnd() - 0.5) * 7, c.side + (rnd() - 0.5) * 3.6);
          emit(q.x, q.y + 0.3 + rnd() * 1.4, q.z, "steam", 0, 0);
        }
      }
    }
  }
  // 反応の見た目: 火の竜巻(人のまわりを回りながら上がる火の粉)・風船とばし(ふうせんが風に持っていかれる)
  function whirlAt(r) {
    fx2.push({ k: "whirl", r, t: 0, T: 1.4, acc: 0 });
  }
  function flyAway(r) {
    const b = bikeOf(r);
    if (b) fx2.push({ k: "away", x: b.g.position.x, y: b.g.position.y + 3.2, z: b.g.position.z, t: 0, T: 2.2 });
  }
  function drawFx2(fr) {
    let na = 0;
    for (let i = fx2.length - 1; i >= 0; i--) {
      const f = fx2[i];
      f.t += fr;
      if (f.t > f.T) {
        fx2.splice(i, 1);
        continue;
      }
      if (f.k === "whirl") {
        const b = f.r && bikeOf(f.r);
        if (!b || !near(f.r)) continue;
        const p = b.g.position;
        f.acc += fr * 80;
        while (f.acc >= 1) {
          f.acc -= 1;
          const a = f.t * 14 + rnd() * 6.28, h = rnd() * 2.8, rad = 0.45 + h * 0.4;
          emit(p.x + Math.cos(a) * rad, p.y + 0.15 + h, p.z + Math.sin(a) * rad, "fire", -Math.sin(a) * 0.7, Math.cos(a) * 0.7);
        }
      } else if (f.k === "away" && na < G.aways.length) {
        const m = G.aways[na++], u = f.t / f.T;
        m.visible = true;
        m.position.set(f.x + Math.sin(f.t * 3) * 0.35, f.y + f.t * 2.2 + f.t * f.t * 0.7, f.z + Math.cos(f.t * 2.3) * 0.25);
        m.rotation.set(Math.sin(f.t * 5) * 0.45, f.t * 2.4, Math.cos(f.t * 4) * 0.35);
        m.scale.setScalar(Math.max(0.05, 1 - Math.max(0, u - 0.7) * 3));
      }
    }
    for (let i = na; i < G.aways.length; i++) if (G.aways[i].visible) G.aways[i].visible = false;
  }
  // しるしの粒: 🔥 火の粉が上がる・💧 しずくが落ちる・🍃 風の筋
  function drawMarks(fr) {
    if (fr <= 0) return;
    for (const r of R) {
      if (out(r) || r.crash || !(r.wetT > 0 || r.hotT > 0 || r.gustT > 0) || !near(r) || (isMe(r) && fpOn)) continue;
      const b = bikeOf(r);
      if (!b || !b.g.visible) continue;
      const p = b.g.position;
      if (r.hotT > 0 && rnd() < fr * 24) emit(p.x + (rnd() - 0.5) * 0.5, p.y + 0.9 + rnd() * 0.8, p.z + (rnd() - 0.5) * 0.5, "fire", 0, 0);
      if (r.wetT > 0 && rnd() < fr * 16) emit(p.x + (rnd() - 0.5) * 0.6, p.y + 0.8 + rnd() * 0.7, p.z + (rnd() - 0.5) * 0.6, "splash", 0, 0);
      if (r.gustT > 0 && rnd() < fr * 18) emit(p.x + (rnd() - 0.5) * 0.9, p.y + 0.5 + rnd() * 1.3, p.z + (rnd() - 0.5) * 0.9, "gust", 0, 0);
    }
  }
  // 乗り手の頭の骨(人体モデル。体の大きさ・前かがみ・立ちこぎで高さが変わる)。モデルを読みこむ前や作り直したあとは、30コマごとに探し直す
  function headOf(b) {
    let h = b.hdBone, o = h;
    while (o && o !== b.g) o = o.parent;
    if (o) return h;
    if ((b.hdT = (b.hdT || 0) - 1) > 0) return null;
    b.hdT = 30;
    h = null;
    b.g.traverse((x) => !h && x.isBone && /Head$/.test(x.name) && (h = x));
    return (b.hdBone = h);
  }
  // 競り合いのメーター(カメラの方を向く板)。緑 → 黄 → 赤。押された瞬間は白く光って少し大きくなる。
  // 頭のすぐ上(ヘルメットの少し上。名札より下)に、小さく出す。前は自転車の位置から 2.02m の高さに幅 0.95m で出していたので、
  // カメラの近くの選手(自分も)では大きな棒が頭から離れて空に浮いて見え(名札のないガッツのバーのように見えた)、
  // 横にならんだ2人の棒は1本につながって見えた。近い選手ほど小さく(画面の上で、8m 先のときの大きさより大きくしない)。
  // 一人称・ハンドルの視点の自分と、カメラと自分の間(自分の後ろ)にいる選手には出さない。カメラを決めたあと(ジャンプの横からの視点・ゆれのあと)に呼ぶ
  function drawDuel() {
    let n = 0;
    const cam = C.camera, q = cam.quaternion, cp = cam.position, mp = C.me.g.position;
    G.v3.set(1, 0, 0).applyQuaternion(q);
    const rx = G.v3.x, ry = G.v3.y, rz = G.v3.z, dMe = Math.hypot(mp.x - cp.x, mp.y + 1.2 - cp.y, mp.z - cp.z);
    for (const r of R) {
      if (!(r.duelT > 0) || !near(r) || n >= 8) continue;
      if (fpOn && isMe(r)) continue; // 自分のスタミナは計器に出ている(頭の上の棒は、カメラにかぶる)
      const b = bikeOf(r);
      if (!b || !b.g.visible) continue;
      const p = b.g.position, h = headOf(b);
      let x = p.x, y = p.y + 1.8, z = p.z; // 頭の骨がまだないとき(モデルを読みこむ前)
      if (h) h.getWorldPosition(G.v3), (x = G.v3.x), (y = G.v3.y + 0.31), (z = G.v3.z); // 頭の骨は頭の付け根。ヘルメットのてっぺんは約0.25m 上
      const dc = Math.hypot(x - cp.x, y - cp.y, z - cp.z);
      if (dc < 1.2 || (!fpOn && !isMe(r) && dc < dMe - 2)) continue;
      const st = Math.max(0.03, r.st), k = (r.duelHit > 0 ? 1.25 : 1) * Math.min(1, r.duelT * 4) * Math.min(1, dc / 8), w = 0.7 * k;
      y += 0.065 * k; // 下のふちを、頭の上に
      G.s3.set(w + 0.06 * k, 0.13 * k, 1);
      G.v3.set(x, y, z);
      G.m4.compose(G.v3, q, G.s3);
      G.dmBg.setMatrixAt(n, G.m4);
      const off = (-w * (1 - st)) / 2;
      G.s3.set(w * st, 0.08 * k, 1);
      G.v3.set(x + rx * off, y + ry * off, z + rz * off);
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
    rock: [[0.42, 0.36, 0.33], [0.26, 0.23, 0.24], [0.6, 0.52, 0.45]],
    fire: [[1, 0.55, 0.15], [1, 0.85, 0.3], [1, 0.3, 0.1], [1, 1, 0.7]],
    steam: [[0.95, 0.95, 0.95], [0.85, 0.86, 0.9], [1, 0.92, 0.82]],
    mir: [[0.78, 0.6, 1], [0.95, 0.9, 1], [0.55, 0.75, 1]],
    bal: [[1, 0.3, 0.6], [1, 0.75, 0.9], [1, 1, 1]],
    bell: [[1, 0.85, 0.3], [1, 1, 0.75], [1, 0.7, 0.2]],
    kuji: [[1, 1, 1], [1, 0.25, 0.3], [1, 0.85, 0.3]],
    gust: [[0.85, 1, 0.92], [1, 1, 1], [0.7, 0.95, 0.85]],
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
    const pal = PAL[kind] || PAL.pick, n = kind === "cone" ? 60 : kind === "splash" ? 50 : kind === "spark" || kind === "fire" ? 40 : 30;
    const dust = kind === "dust", spk = kind === "spark" || kind === "fire";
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
    const i = G.pNext, pal = PAL[kind] || PAL.dust, c = pal[(i * 7) % pal.length], spk = kind === "spark" || kind === "fire";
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
  // 画面のふちの色: 焼きいもを持っている(だいだい。残りが少ないほど強く、速く点滅)・あべこべ(紫)・やけど(焼きいも・花火が当たった直後)
  let burnT = 0;
  function tintOf(M, t) {
    if (!M || M.done) return null;
    if (M.imoT > 0) {
      const u = 1 - Math.min(1, M.imoT / 7), b = 0.5 + 0.5 * Math.sin(t * (5 + 16 * u));
      return [255, 120, 40, 0.08 + 0.06 * b + 0.22 * u * b];
    }
    if (M.revT > 0) return [170, 110, 255, 0.17 + 0.08 * Math.sin(t * 9)];
    if (burnT > 0) return [255, 140, 50, 0.32 * Math.min(1, burnT)];
    if (M.dragT > 0) return [150, 230, 255, 0.22];
    // しるしが付いている間は、うすく色を付ける(🔥だいだい・💧水色・🍃緑)
    if (M.hotT > 0) return [255, 120, 40, 0.1 + 0.04 * Math.sin(t * 7)];
    if (M.wetT > 0) return [90, 190, 255, 0.1];
    if (M.gustT > 0) return [150, 255, 190, 0.09];
    return null;
  }
  let fogK = 0, fogEl = null;
  function overlay(real, bk) {
    const k = Math.max(bk, padFlash), tc = tintOf(R[0], clockS()), M0 = R[0];
    // 湯けむりの中: 画面が白くかすむ(入ると すぐ、出ると ゆっくり晴れる)
    fogK += ((M0 && M0.fogT > 0 && !M0.done ? 1 : 0) - fogK) * Math.min(1, real * (M0 && M0.fogT > 0 ? 6 : 1.6));
    // 霧は、計器の下に置いた板で(計器は読めるまま)
    const fo = fogK >= 0.02 ? Math.round(fogK * 40) / 40 : 0;
    if (fo || (fogEl && fogEl._o)) {
      if (!fogEl || !fogEl.isConnected) {
        fogEl = document.createElement("div");
        fogEl.id = "rc-fog";
        const hud = C.$("ct-hud"), h = hud || document.body;
        fogEl.style.cssText = `position:fixed;inset:0;pointer-events:none;opacity:0;${hud ? "z-index:-3;" : ""}background:radial-gradient(ellipse at 50% 46%,rgba(246,249,255,.92),rgba(236,242,250,.74) 70%,rgba(228,235,246,.62))`;
        h.insertBefore(fogEl, h.firstChild);
      }
      if (fogEl._o !== fo) (fogEl._o = fo), (fogEl.style.opacity = fo);
    }
    if (k < 0.02 && hitFlash < 0.02 && !tc && gutFlash < 0.02) {
      if (cvOn && g2) g2.clearRect(0, 0, cv.width, cv.height), (cv.style.display = "none"), (cvOn = false); // 何も描かない間は板ごと外す(画面いっぱいの透明な板を、毎コマ重ねない)
      return;
    }
    if (!cv || !cv.isConnected) {
      cv = document.createElement("canvas");
      cv.id = "rc-fx";
      // 速さの線・ふちの光・水しぶきは、計器の下に描く(順位表・メーター・地図は読めるまま)。霧(-3)よりは上
      const hud = C.$("ct-hud");
      cv.style.cssText = `position:fixed;inset:0;width:100%;height:100%;pointer-events:none;z-index:${hud ? -2 : 6}`;
      (hud || document.body).appendChild(cv);
      g2 = cv.getContext("2d");
    }
    const W = Math.round(innerWidth * Math.min(1.5, devicePixelRatio || 1)), H = Math.round(innerHeight * Math.min(1.5, devicePixelRatio || 1));
    if (cv.width !== W || cv.height !== H) (cv.width = W), (cv.height = H);
    g2.clearRect(0, 0, W, H);
    if (!cvOn) (cv.style.display = ""), (cvOn = true);
    const cx = W / 2, cy = H * 0.47, t = clockS();
    if (tc) {
      const R0 = Math.hypot(W, H) * 0.5, gr = g2.createRadialGradient(cx, cy, R0 * 0.45, cx, cy, R0 * 1.02);
      gr.addColorStop(0, `rgba(${tc[0]},${tc[1]},${tc[2]},0)`);
      gr.addColorStop(1, `rgba(${tc[0]},${tc[1]},${tc[2]},${tc[3].toFixed(3)})`);
      g2.fillStyle = gr;
      g2.fillRect(0, 0, W, H);
    }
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
    if (gutFlash >= 0.02) {
      // ダメージを受けた: 画面のふちが赤く光る
      const R0 = Math.hypot(W, H) * 0.5, gr = g2.createRadialGradient(cx, cy, R0 * 0.42, cx, cy, R0 * 1.02);
      gr.addColorStop(0, "rgba(255,40,60,0)");
      gr.addColorStop(1, `rgba(255,40,60,${(0.42 * gutFlash).toFixed(3)})`);
      g2.fillStyle = gr;
      g2.fillRect(0, 0, W, H);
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
/* PC: 「街を読み込み中…」は、アイテムの枠の右の空いた所へ(まん中の下に出すと、枠の下の「E で使う」に重なった) */
@media (min-width:900px){.ct-hud.rc-on .ct-map-state{top:calc(16px + env(safe-area-inset-top))!important;left:calc(50% + 62px);transform:none;max-width:calc(50% - 76px);white-space:normal;text-align:left;line-height:1.35}}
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
.rc-pbox .sec{font-size:.7rem;font-weight:900;margin-top:2px;white-space:nowrap;text-shadow:0 1px 2px rgba(0,0,0,.6)}
.rc-pbox .tm{font-size:1rem;font-weight:800;font-variant-numeric:tabular-nums}
.rc-slotw{left:50%;top:calc(8px + env(safe-area-inset-top));transform:translateX(-50%);display:grid;justify-items:center;gap:3px;pointer-events:none}
.rc-slot{position:relative;width:84px;height:84px;display:grid;place-items:center;border-radius:22px;background:radial-gradient(circle at 50% 35%,rgba(40,52,80,.9),rgba(8,12,22,.85));border:3px solid rgba(255,255,255,.55);box-shadow:0 6px 20px rgba(0,0,0,.45),inset 0 0 18px rgba(120,200,255,.25);color:#7fe0ff;overflow:hidden}
.rc-slot .rc-ic{width:54px;height:54px;filter:drop-shadow(0 0 6px currentColor)}
.rc-slot.roll .rc-ic{animation:rc-sp .12s linear infinite}
.rc-slot.has{border-color:currentColor;box-shadow:0 0 22px currentColor,inset 0 0 18px currentColor;animation:rc-gl 1.2s ease-in-out infinite}
.rc-slot.got{animation:rc-got .35s ease-out}
.rc-slot.big{border-color:#ffd23d;box-shadow:0 0 30px #ffd23d,inset 0 0 22px #ffb020;animation:rc-bigp .32s ease-in-out infinite alternate}
.rc-slot.big.jack{animation:rc-jack 1.1s cubic-bezier(.2,1.6,.4,1),rc-bigp .32s ease-in-out 1.1s infinite alternate}
@keyframes rc-bigp{to{box-shadow:0 0 48px #fff3a0,inset 0 0 30px #ffd23d;transform:scale(1.07)}}
@keyframes rc-jack{0%{transform:scale(2) rotate(-9deg)}30%{transform:scale(.9) rotate(3deg)}52%{transform:scale(1.14)}100%{transform:scale(1)}}
.rc-iname{font-size:.72rem;font-weight:800}
.rc-key{display:inline-grid;place-items:center;min-width:22px;height:20px;padding:0 6px;font:800 .7rem/1 system-ui;border-radius:5px;background:linear-gradient(180deg,#3a4152,#232834);border:1px solid #59627a;border-bottom-width:3px;color:#fff}
.rc-list{position:relative;width:228px;margin-top:6px;pointer-events:none}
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
.rc-stm .bar.gut i{position:absolute;left:0;top:0;bottom:0;width:100%;border-radius:.36em;background:rgba(255,255,255,.75)}
.rc-stm .bar.gut u{position:relative;background:#7dffb0;transition:width .1s linear}
.rc-stm .bar.gut.hit{animation:rc-guth .45s ease-out}
@keyframes rc-guth{0%{transform:translateX(-4px);box-shadow:0 0 14px #ff4f6a}30%{transform:translateX(4px)}60%{transform:translateX(-2px)}100%{transform:none}}
.rc-stm .rt.hp{color:#ff4f6a;letter-spacing:.05em}
.rc-stm .rt.hp q{quotes:none;color:rgba(255,255,255,.2)}
.rc-stm .rt.hp.dnf{color:#ff5a6a;letter-spacing:.1em}
.rc-big.dnf b{font-size:clamp(40px,4.2em,140px);color:#8a8a94!important}
.rc-big.dnf .un small{display:none}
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
.rc-cd{left:50%;top:30%;transform:translateX(-50%);display:grid;justify-items:center;gap:10px;pointer-events:none}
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
@media (max-width:899px){.rc-slot{width:64px;height:64px;border-radius:16px}.rc-slot .rc-ic{width:40px;height:40px}.rc-slotw{top:calc(58px + env(safe-area-inset-top))}.rc-list{width:168px}.rc-list .row .hp{font-size:.5rem}.rc-pbox{min-width:130px}.rc-pbox .d{font-size:1.1rem}}
/* せまい画面(スマホ・大きく拡大したとき): 計器は速さとスタミナだけにして、順位は大きいまま */
@media (max-width:760px){.rc-posr em,.rc-posr .rc-key{display:none}.rc-ins{display:none}.rc-cl{grid-template-columns:auto;padding:.5em .6em}.rc-gw{grid-row:auto;width:9.6em;height:7.8em}.rc-gw .v b{font-size:3em}.rc-stm{min-width:0}.rc-big b{font-size:clamp(58px,6.4em,120px)}}
.rc-list .row s{text-decoration:none;font-size:.56rem;font-weight:700;opacity:.62;letter-spacing:.02em}
.rc-list .row .hp{font:inherit;font-size:.6rem;color:#ff4f6a;letter-spacing:-.06em;white-space:nowrap}
.rc-list .row .hp q{quotes:none;color:rgba(255,255,255,.22)}
.rc-list .row.dnf{background:rgba(30,30,36,.55);color:#8a8a94}
.rc-list .row.dnf i{opacity:.35;box-shadow:none}
.rc-list .row.dnf .hp{color:#ff5a6a;font-weight:900;font-size:.62rem;letter-spacing:.04em}
.rc-list .row .fx{position:absolute;right:-22px;top:1px;width:20px;height:20px;display:grid;place-items:center;border-radius:50%;background:#ff4f7a;color:#fff;font-size:.74rem;font-weight:900;text-decoration:none;opacity:0;box-shadow:0 0 10px #ff4f7a}
.rc-list .row.hitfx{animation:rc-rowhit 1.5s ease-out}
.rc-list .row.hitfx .fx{animation:rc-rowfx 1.8s ease-out}
.rc-list .row.bigfx{animation:rc-rowbig 2.4s ease-out}
.rc-list .row.bigfx .fx{animation:rc-rowfx 2.6s ease-out}
@keyframes rc-rowbig{0%,24%,48%{background:rgba(255,190,40,.95);box-shadow:0 0 18px #ffd23d}12%,36%{background:rgba(255,250,200,.95)}100%{}}
@keyframes rc-rowhit{0%,30%,60%{background:rgba(255,80,120,.95);box-shadow:0 0 14px #ff4f7a}15%,45%{background:rgba(255,220,120,.95)}100%{}}
@keyframes rc-rowfx{0%{opacity:0;transform:scale(2)}15%{opacity:1;transform:scale(1)}80%{opacity:1}100%{opacity:0}}
.rc-feed{position:absolute;left:10px;top:calc(162px + env(safe-area-inset-top));max-width:min(60vw,340px);display:grid;grid-template-columns:minmax(0,1fr);justify-items:start;gap:3px;pointer-events:none}
.rc-feed div{max-width:100%;box-sizing:border-box;padding:3px 8px;font-size:.7rem;font-weight:700;background:rgba(8,12,22,.72);border-left:3px solid #7fe0ff;border-radius:0 6px 6px 0;animation:rc-fd 4.2s ease-out both;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
@keyframes rc-fd{0%{opacity:0;transform:translateX(-20px)}6%{opacity:1;transform:none}85%{opacity:1}100%{opacity:0}}
.ct-hud.rc-on .ct-pops{top:calc(34% + 18px)}
.ct-hud.rc-sh .rc-zone,.ct-hud.rc-sh .rc-turn{visibility:hidden}
.rc-rst{left:50%;top:46%;transform:translate(-50%,-50%);display:flex;align-items:center;gap:8px;padding:10px 18px;border-radius:14px;background:rgba(8,12,22,.86);border:2px solid #7fe0ff;font-weight:800;font-size:1rem;pointer-events:none;z-index:8;white-space:nowrap}
.rc-rst i{display:block;width:120px;height:8px;border-radius:4px;background:rgba(255,255,255,.18);overflow:hidden}
.rc-rst u{display:block;height:100%;width:0;background:linear-gradient(90deg,#7fe0ff,#7dffb0)}
.rc-optb{display:grid;grid-template-columns:1fr 1fr;gap:8px;margin:0 0 10px}
.rc-optb button{padding:9px 8px;border-radius:10px;border:1px solid rgba(127,224,255,.6);background:rgba(20,40,60,.85);color:#fff;font:inherit;font-weight:800;font-size:.86rem;cursor:pointer;pointer-events:auto}
.rc-optb button small{display:block;font-weight:400;font-size:.66rem;opacity:.7}
.rc-optb button.rb{border-color:rgba(255,255,255,.3);background:rgba(255,255,255,.08)}
.rc-optb button.vw{grid-column:1/-1;border-color:rgba(255,210,61,.6);background:rgba(60,48,10,.8)}
.rc-optb button.vw b{color:#ffd23d}
.rc-zone{left:50%;top:calc(202px + env(safe-area-inset-top));transform:translateX(-50%);padding:5px 16px;border-radius:12px;background:linear-gradient(90deg,rgba(255,140,40,.94),rgba(255,61,122,.94));border:2px solid rgba(255,255,255,.7);font-weight:900;font-size:1rem;white-space:nowrap;pointer-events:none;font-variant-numeric:tabular-nums;z-index:6}
.rc-zone small{font-weight:700;margin-left:10px;color:#fff;font-size:.74rem}
.rc-miss{left:10px;top:calc(120px + env(safe-area-inset-top));max-width:min(72vw,380px);padding:6px 12px;border-radius:10px;background:rgba(8,12,22,.82);border-left:4px solid #7dffb0;font-size:.82rem;font-weight:800;pointer-events:none}
.rc-miss b{color:#7dffb0;margin-right:4px}
.rc-miss em{font-style:normal;color:#ffd23d;margin-left:8px;font-variant-numeric:tabular-nums}
@media (max-width:899px){.rc-zone{top:calc(214px + env(safe-area-inset-top));font-size:.8rem}.rc-miss{top:calc(108px + env(safe-area-inset-top));font-size:.72rem}}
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
@media (max-width:899px){.rc-turn{top:calc(176px + env(safe-area-inset-top));font-size:.74rem}.rc-feed{top:calc(250px + env(safe-area-inset-top));max-width:190px}.rc-list .row s{display:none}}
/* はじめの画面(レース): 1 コース・2 バイク(回る3Dの見本・性能の棒・ひとこと)・3 強さ。スマホは縦に1列、広い画面は左にバイク・右にコースと強さ */
body.race .ct-setup.rm{max-width:none;justify-content:flex-start;align-items:center;gap:12px;padding:calc(12px + env(safe-area-inset-top)) 16px calc(16px + env(safe-area-inset-bottom));background:radial-gradient(120% 70% at 50% 0%,#1b2438 0%,#0b0e16 58%,#050608 100%)}
body.race .ct-setup.rm>*{width:100%;max-width:1120px;flex:none}
.rm-top{display:grid;gap:2px}
.rm-top h1{font-size:2.1rem}
.rm-top .ct-lead{margin:0}
.rm-grid{display:grid;gap:12px;grid-template-columns:minmax(0,1fr)}
.rm-card{background:linear-gradient(180deg,rgba(26,32,47,.94),rgba(14,18,28,.94));border:1px solid rgba(255,255,255,.1);border-radius:14px;padding:12px 14px;box-shadow:0 8px 24px rgba(0,0,0,.35);min-width:0}
.rm-card h2{margin:0 0 8px;padding:0;border:0;font-size:1rem;letter-spacing:.08em;display:flex;align-items:baseline;gap:8px;color:#fff}
.rm-card h2 i{font-style:normal;display:inline-grid;place-items:center;width:22px;height:22px;border-radius:50%;background:#ff9a2e;color:#111;font-size:.8rem;font-weight:800;align-self:center}
.rm-card h2 small{font-weight:400;font-size:.72rem;color:#9aa3b2;letter-spacing:0}
.rm-route{display:grid;grid-template-columns:minmax(0,1fr) auto minmax(0,1fr);gap:8px;align-items:end}
.rm-route select{width:100%}
.rm-swap{height:42px;width:42px;border-radius:50%;border:1px solid rgba(255,255,255,.25);background:rgba(255,255,255,.06);color:#fff;font-size:1.1rem;cursor:pointer}
.rm-swap:hover{background:rgba(255,154,46,.25)}
.rm-dist{margin:8px 0 4px;font-size:.8rem;color:#cfd5df;line-height:1.5}
.rm-dist b{color:#fff}
.rm-world{grid-template-columns:repeat(2,minmax(0,1fr));margin-bottom:10px}
.rm-route[hidden]{display:none}
.rm-seg{display:grid;grid-template-columns:repeat(3,minmax(0,1fr));gap:6px}
.rm-seg button{padding:9px 4px;border-radius:10px;border:2px solid rgba(255,255,255,.18);background:rgba(255,255,255,.05);color:#eef1f6;font:inherit;cursor:pointer;display:grid;gap:1px;justify-items:center}
.rm-seg button b{font-size:.98rem}
.rm-seg button span{font-size:.7rem;color:#ffd23d;letter-spacing:.12em}
.rm-seg button.on{border-color:#ff9a2e;background:rgba(255,150,30,.2);box-shadow:0 0 14px rgba(255,150,30,.4)}
.rm-dnote{margin:8px 0 0;font-size:.8rem;color:#cfd5df;line-height:1.5}
.rm-go{display:grid;gap:6px;align-content:start}
.rm-go .btn.start{font-size:1.25rem;padding:15px;letter-spacing:.24em;background:linear-gradient(115deg,#ff7a1f 0%,#ff4f6a 100%);color:#fff;box-shadow:0 6px 20px rgba(255,100,40,.35)}
.rm-go .btn.start:disabled{opacity:.6}
.rm-course .ct-note a{color:#7fe0ff}
.rm-keys{margin:0;font-size:.72rem;color:#9aa3b2;text-align:center;line-height:1.9}
.rm-keys:empty{display:none}
.rm-keys kbd{display:inline-grid;place-items:center;min-width:20px;height:20px;padding:0 4px;margin:0 1px;box-sizing:border-box;font:700 .68rem/1 system-ui,sans-serif;color:#fff;background:linear-gradient(180deg,#3a4152,#232834);border:1px solid #59627a;border-bottom-width:2px;border-radius:4px}
.rm-more{border:1px solid rgba(255,255,255,.1);border-radius:12px;padding:8px 12px;background:rgba(12,15,22,.8);display:grid;gap:10px}
.rm-more>summary{cursor:pointer;color:#cfd5df;font-size:.86rem}
.rm-more[open]>summary{margin-bottom:6px}
.rm :focus-visible{outline:2px solid #ffd23d;outline-offset:2px}
.rc-setup{color:#eef1f6}
.rc-setup select{max-width:100%;width:100%}
.rc-setup label{color:#cfd5df}
.rs-stage{position:relative;aspect-ratio:16/9;border-radius:12px;overflow:hidden;background:radial-gradient(85% 90% at 50% 38%,#2c3854 0%,#141a29 62%,#0a0d14 100%);border:1px solid rgba(255,255,255,.08)}
.rs-cv{position:absolute;inset:0;width:100%;height:100%;display:block;opacity:0;transition:opacity .4s}
.rs-stage.on .rs-cv{opacity:1}
.rs-load{position:absolute;inset:0;display:grid;place-items:center;color:#9aa3b2;font-size:.84rem;text-align:center;padding:0 40px}
.rs-name{position:absolute;left:14px;top:10px;text-shadow:0 2px 10px #000;pointer-events:none}
.rs-name b{display:block;font-size:1.45rem;font-style:italic;letter-spacing:.05em;line-height:1.1}
.rs-name small{font-size:.76rem;color:#ffd23d;letter-spacing:.08em}
.rs-arw{position:absolute;top:50%;transform:translateY(-50%);width:38px;height:54px;border:0;border-radius:10px;background:rgba(0,0,0,.38);color:#fff;font-size:1rem;cursor:pointer}
.rs-arw:hover{background:rgba(255,154,46,.45)}
.rs-arw.l{left:6px}.rs-arw.r{right:6px}
.rs-types{display:grid;grid-template-columns:repeat(5,minmax(0,1fr));gap:5px;margin-top:8px}
.rs-types button{padding:8px 2px;border-radius:9px;border:2px solid rgba(255,255,255,.18);background:rgba(255,255,255,.05);color:#eef1f6;font:inherit;cursor:pointer;min-width:0}
.rs-types button b{display:block;font-size:.84rem;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
.rs-types button.on{border-color:#ff9a2e;background:rgba(255,150,30,.22);box-shadow:0 0 12px rgba(255,150,30,.45)}
.rs-note{margin:8px 0 6px;font-size:.84rem;color:#fff;line-height:1.5}
.rs-bars{display:grid;gap:4px}
.rs-row{display:grid;grid-template-columns:8.6em minmax(0,1fr) 2.2em;align-items:center;gap:8px;font-size:.76rem;color:#cfd5df}
.rs-row i{position:relative;display:block;height:10px;border-radius:5px;background:rgba(255,255,255,.1);overflow:hidden}
.rs-row i::after{content:"";position:absolute;inset:0;background:repeating-linear-gradient(90deg,transparent 0 calc(100%/6 - 2px),#121725 calc(100%/6 - 2px) calc(100%/6))}
.rs-row u{display:block;height:100%;background:linear-gradient(90deg,#ffb020,#ff5fa8);transition:width .3s cubic-bezier(.3,1.4,.5,1)}
.rs-row i.up u{background:linear-gradient(90deg,#ffb020,#7dffb0)}
.rs-row i.dn u{background:linear-gradient(90deg,#ffb020,#ff6a5a)}
.rs-row em{font-style:normal;font-weight:800;color:#fff;text-align:right;font-variant-numeric:tabular-nums}
.rs-parts{display:grid;grid-template-columns:repeat(3,minmax(0,1fr));gap:6px;margin-top:10px}
.rs-parts label{font-size:.76rem;margin:0}
.rs-parts label.as{grid-column:1/-1}
@media (max-width:899px){.rm-go{position:sticky;bottom:calc(-16px - env(safe-area-inset-bottom));z-index:2;padding:10px 0 calc(12px + env(safe-area-inset-bottom));background:linear-gradient(rgba(5,6,8,0),#06080d 28%)}}
@media (min-width:900px){
.rm-grid{grid-template-columns:minmax(0,1.3fr) minmax(0,1fr);grid-template-areas:"bike course" "bike diff" "bike go";grid-template-rows:auto auto 1fr;align-items:start}
.rm-course{grid-area:course}.rm-bike{grid-area:bike}.rm-diff{grid-area:diff}.rm-go{grid-area:go}
.rs-stage{aspect-ratio:auto;height:clamp(210px,36vh,330px)}
.rs-parts{grid-template-columns:repeat(4,minmax(0,1fr))}
.rs-parts label.as{grid-column:auto}
}
.rc-resb{min-width:min(92vw,460px)}
.rc-res{margin:12px auto 0;border-collapse:separate;border-spacing:0 4px;font-size:.92rem;width:100%}
.rc-res td{padding:5px 10px;text-align:left;color:#dfe4ec;background:rgba(255,255,255,.05)}
.rc-res td:first-child{border-radius:8px 0 0 8px;font-weight:900;font-style:italic;width:3em}
.rc-res td:last-child{border-radius:0 8px 8px 0;text-align:right;font-variant-numeric:tabular-nums}
.rc-res tr.me td{color:#1a0d00;background:linear-gradient(90deg,#ffd23d,#ff9a2e);font-weight:800}
.rc-res tr.p1 td:first-child{color:#ffd23d}
.rc-res i{display:inline-block;width:.75em;height:.75em;border-radius:50%;margin-right:6px}
.rc-res .ko{margin-left:8px;padding:1px 7px;border-radius:99px;background:rgba(255,79,106,.85);color:#fff;font-size:.72em;font-weight:900;font-style:normal;white-space:nowrap}
.rc-res tr.dnf td{color:#8a8a94;background:rgba(255,255,255,.025)}
.rc-res tr.dnf td:last-child{color:#ff5a6a;font-weight:800}
.rc-res tr.p2 td:first-child{color:#d9e2ee}
.rc-res tr.p3 td:first-child{color:#e8a36a}
.rc-res tr.me td:first-child{color:#1a0d00}
.rc-res tr.nf td{animation:rc-nf 1.4s ease-out}
@keyframes rc-nf{0%{background:rgba(255,214,90,.42)}100%{background:rgba(255,255,255,.05)}}
/* ゴールの画面(レース): 間をおいて出る(ゴールの瞬間と、線をこえて流していく所が見えるように。「FINISH!」の大きな文字が消えてから)。大きな順位(1位 金・2位 銀・3位 銅)・自分の走りの数・レースの色のボタン */
.ct-result.rc-ron{animation:rc-rbg .5s 1.7s both}
@keyframes rc-rbg{0%{background:rgba(4,6,10,0)}100%{background:rgba(4,6,10,.7)}}
.ct-res-box.rc-rbox{box-sizing:border-box;width:min(94vw,468px);max-width:none;max-height:calc(100vh - 20px);overflow-y:auto;padding:18px 22px 20px;border:1px solid rgba(255,255,255,.14);border-radius:18px;background:linear-gradient(180deg,rgba(24,29,46,.97),rgba(9,12,20,.98));box-shadow:0 18px 60px rgba(0,0,0,.6);animation:rc-rin .5s 1.8s cubic-bezier(.2,1.15,.4,1) both}
@keyframes rc-rin{0%{opacity:0;visibility:hidden;transform:translateY(26px) scale(.96)}1%{visibility:visible}100%{opacity:1;visibility:visible;transform:none}}
.rc-rhead{--rk:#fff;--rkS:#1b2a52;--rkG:rgba(140,200,255,.4);display:grid;justify-items:center;gap:2px;margin:0 0 12px}
.rc-rhead.p1{--rk:#ffd23d;--rkS:#6a2a00;--rkG:rgba(255,200,60,.6)}
.rc-rhead.p2{--rk:#e6edf7;--rkS:#2b3550;--rkG:rgba(200,220,255,.45)}
.rc-rhead.p3{--rk:#f0a868;--rkS:#4a2208;--rkG:rgba(240,150,80,.45)}
.rc-rhead.dnf{--rk:#9aa0ad;--rkS:#20242e;--rkG:rgba(0,0,0,0)}
.ct-res-box .rc-rhead small{letter-spacing:.42em;font-size:.72rem;font-weight:900;color:var(--rk);padding-left:.42em}
.rc-rhead .rk{display:flex;align-items:baseline;gap:4px;font-style:italic;font-weight:900;color:var(--rk);line-height:1;text-shadow:0 4px 0 var(--rkS),0 0 26px var(--rkG)}
.rc-rhead .rk b{font-size:4.6rem;letter-spacing:-.02em}
.rc-rhead .rk i{font-size:1.9rem;font-style:italic}
.rc-rhead .rk span{margin-left:8px;font-size:1.05rem;font-style:normal;color:#cfd5df;text-shadow:none;padding:2px 10px;border-radius:99px;background:rgba(255,255,255,.08)}
.rc-rhead.dnf .rk{margin-top:5px}
.rc-rhead.dnf .rk b{font-size:3rem}
.rc-rhead .tm{margin-top:6px;font-size:.92rem;color:#cfd5df}
.rc-rhead .tm b{margin-left:4px;font-size:1.25rem;font-style:italic;color:#fff;font-variant-numeric:tabular-nums}
.rc-rbox .rc-res{margin-top:0}
.rc-rtiles{display:grid;grid-template-columns:repeat(3,minmax(0,1fr));gap:6px;margin-top:10px}
.rc-rtiles div{padding:7px 4px 6px;border-radius:10px;background:rgba(255,255,255,.055);border:1px solid rgba(255,255,255,.07)}
.rc-rtiles b{display:block;font-size:1.3rem;font-style:italic;font-weight:900;line-height:1.1;color:#fff;font-variant-numeric:tabular-nums}
.rc-rtiles .hp b{font-style:normal;color:#ff5a7a;letter-spacing:.06em}
.rc-rtiles .hp s{text-decoration:none;color:rgba(255,255,255,.2)}
.ct-res-box .rc-rtiles small{display:block;margin-top:2px;letter-spacing:.04em;font-size:.68rem;color:#9aa4b5}
.rc-rbtn{display:grid;grid-template-columns:1fr 1fr;gap:8px;margin-top:14px}
.ct-res-box .rc-rbtn .btn{margin:0;display:block;box-sizing:border-box;width:100%}
.rc-rbtn .btn.start{grid-column:1/-1;font-size:1.15rem;padding:13px;letter-spacing:.2em;background:linear-gradient(115deg,#ff7a1f 0%,#ff4f6a 100%);color:#fff;box-shadow:0 6px 20px rgba(255,100,40,.35)}
.rc-rbtn .btn.sub{padding:11px 6px;font-size:.86rem;font-weight:800;color:#e8ecf4;background:rgba(255,255,255,.08);border:1px solid rgba(255,255,255,.16)}
/* 大きな画面では、箱ごと大きくする(計器や順位表と同じくらいの見え方に) */
@media (min-width:1600px) and (min-height:900px){.ct-res-box.rc-rbox{zoom:1.25}}
@media (min-width:2200px) and (min-height:1200px){.ct-res-box.rc-rbox{zoom:1.6}}
@media (prefers-reduced-motion:reduce){.ct-result.rc-ron,.ct-res-box.rc-rbox,.rc-res tr.nf td{animation-duration:.01s;animation-delay:0s}}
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
    const prog = mk("rc-prog", "rc-prog", `<button class="rc-gear" type="button" title="設定" aria-label="設定">⚙</button><div class="rc-pbox"><div class="k">ゴールまで</div><div class="d"><span id="rc-rem">0.00</span><small>km</small></div><div class="rc-pbar"><u id="rc-pb"></u></div><div class="tm" id="rc-tm">0:00.00</div><div class="sec" id="rc-sec"></div></div>`);
    prog.querySelector(".rc-gear").addEventListener("click", () => hud.classList.toggle("rc-opts"));
    mk("rc-slotw", "rc-slotw", `<div class="rc-slot" id="rc-slot"><span class="rc-ic" id="rc-ic"></span></div><div class="rc-iname" id="rc-iname">アイテムなし</div><div><span class="rc-key">E</span> <small style="opacity:.75">で使う</small></div>`);
    // 順位の一覧は、右上の地図の下に入れる(地図の大きさが変わっても重ならない)
    const right = hud.querySelector(".ct-right");
    const list = mk("rc-list", "rc-list", R.map((r, i) => `<div class="row${i === 0 ? " me" : ""}" data-i="${i}"><b></b><i style="background:${r.css};color:${r.css}"></i><span>${esc(r.kind === "rival" ? short(r.name) : r.name)}</span><s>${(BIKES[r.bike] || BIKES.all).tag}</s><kbd class="hp"></kbd><em></em><u class="fx"></u></div>`).join(""), right || hud);
    // 短い知らせ(だれが だれに 何を当てたか・落車・コースアウト): 画面の左、進み具合の箱とミッションの下に出す。
    // (前は、右の列の中に 上からの高さだけで置いていた。地図の高さのぶん ずれて、順位表の上の行に重なっていた)
    const fd = mk("rc-feed", "rc-feed", "");
    const shoutEl = mk("rc-shout", "rc-shout", "");
    const turnEl = mk("rc-turn", "rc-turn", "");
    turnEl.hidden = true;
    const offEl = mk("rc-off", "rc-off", "");
    offEl.hidden = true;
    const zoneEl = mk("rc-zone", "rc-zone", ""), missEl = mk("rc-miss", "rc-miss", "");
    zoneEl.hidden = missEl.hidden = true;
    const edge = [mk("rc-edgeL", "rc-edge l", ""), mk("rc-edgeR", "rc-edge r", "")];
    list.style.height = R.length * 27 + "px";
    if (!right) (list.style.position = "absolute"), (list.style.right = "8px"), (list.style.top = "330px");
    // 右下: 計器(速さ・ケイデンス・ギア・パワー・スタミナ)と、大きな順位。数字はどれも、走りの計算の値そのまま
    const ticks = Array.from({ length: 14 }, (_, k) => {
      const a = ((225 - (k / 13) * 270) * Math.PI) / 180, r0 = k % 2 ? 44.5 : 42.5, r1 = 47, c = Math.cos(a), sn = Math.sin(a);
      return `<path d="M${(66 + c * r0).toFixed(1)} ${(62 - sn * r0).toFixed(1)}L${(66 + c * r1).toFixed(1)} ${(62 - sn * r1).toFixed(1)}" stroke="rgba(255,255,255,${k % 2 ? 0.28 : 0.6})" stroke-width="${k % 2 ? 1 : 1.6}"/>`;
    }).join("");
    const ARC = "M27.8 100.2 A54 54 0 1 1 104.2 100.2";
    mk("rc-gauge", "rc-gauge", `<div class="rc-cl"><div class="rc-gw"><svg viewBox="0 0 132 110"><defs><linearGradient id="rc-gg" x1="0" x2="1"><stop offset="0" stop-color="#4fd8ff"/><stop offset="1" stop-color="#b48bff"/></linearGradient><linearGradient id="rc-gb" x1="0" x2="1"><stop offset="0" stop-color="#ffd23d"/><stop offset="1" stop-color="#ff4f6a"/></linearGradient></defs><path d="${ARC}" fill="none" stroke="rgba(255,255,255,.1)" stroke-width="9" stroke-linecap="round"/><path id="rc-arc" d="${ARC}" fill="none" stroke="url(#rc-gg)" stroke-width="9" stroke-linecap="round" pathLength="100" stroke-dasharray="0 100"/>${ticks}</svg><div class="v"><b id="rc-kmh">0</b><small>km/h</small></div><div class="dr" id="rc-draft" title="スリップストリーム"><u id="rc-dbar"></u></div></div><div class="rc-ins"><div class="i"><small>CADENCE</small><b><span id="rc-cad">0</span><em>rpm</em></b></div><div class="i" id="rc-gearb"><small>GEAR</small><b id="rc-gear">50×17</b></div><div class="i"><small>POWER</small><b><span id="rc-pw">0</span><em>W</em></b></div></div><div class="rc-stm"><span class="lb">STAMINA</span><span class="rt" id="rc-strate">+0.0%/秒</span><div class="bar" title="スタミナ"><u id="rc-stb"></u></div><span class="lb">ガッツ</span><span class="rt hp" id="rc-hp"></span><div class="bar gut" id="rc-gutw" title="ガッツ: 0になると転ぶ(ハートが1つ減る)"><i id="rc-gutl"></i><u id="rc-gut"></u></div><div class="rc-posr" id="rc-posr"><svg viewBox="0 0 44 41"><circle cx="9" cy="33" r="6.2"/><circle cx="35" cy="33" r="6.2"/><path d="M9 33L17 22L30 22L35 33M17 22L22 33L30 22M15 19.5h5" class="fr"/><g id="rc-posg"><path d="M18 20L27 8L33 17" class="bd"/><circle cx="30.5" cy="4.5" r="3.4" class="hd"/></g></svg><b id="rc-posn">ブラケット</b><em id="rc-post"></em><span class="rc-key">Q</span></div></div></div><div class="rc-big" id="rc-big"><b id="rc-pos">${R.length}</b><span class="un"><small>位</small><span class="of">/ ${R.length}人</span></span></div><div class="rc-st" id="rc-st"></div>`);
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
      ob.innerHTML = `<button type="button" class="rs">↺ レースをやり直す<small>R を押し続けても同じ</small></button><button type="button" class="rb">コース・バイクを選び直す</button><button type="button" class="vw">視点: <b>後ろ</b><small>押すたびに 後ろ → 一人称 → ハンドル(V キーでも)</small></button>`;
      opts.prepend(ob);
      ob.querySelector(".rs").addEventListener("click", restart);
      ob.querySelector(".vw").addEventListener("click", cycleView);
      viewBtn();
      ob.querySelector(".rb").addEventListener("click", () => location.reload());
    }
    // 速さのぶれの入・切(street.html の ⚙ の中。レースだけに覚える)
    const mbc = document.getElementById("ct-mblur");
    if (mbc) {
      mbc.checked = mbOn();
      mbc.onchange = (e) => {
        mbUse = !!e.target.checked;
        try {
          localStorage.setItem("city_race_mblur", mbUse ? "1" : "0");
        } catch (err) {}
      };
    }
    el = { rem: hud.querySelector("#rc-rem"), pb: hud.querySelector("#rc-pb"), tm: hud.querySelector("#rc-tm"), sec: hud.querySelector("#rc-sec"), slot: hud.querySelector("#rc-slot"), ic: hud.querySelector("#rc-ic"), iname: hud.querySelector("#rc-iname"), rows: [...list.children], arc: hud.querySelector("#rc-arc"), kmh: hud.querySelector("#rc-kmh"), draft: hud.querySelector("#rc-draft"), dbar: hud.querySelector("#rc-dbar"), big: hud.querySelector("#rc-big"), pos: hud.querySelector("#rc-pos"), st: hud.querySelector("#rc-st"), cd, cdn: cd.querySelector("#rc-cdn"), lights: [...cd.querySelectorAll("i")], last: {}, shout: shoutEl, turn: turnEl, off: offEl, zone: zoneEl, miss: missEl, edge, feed: fd, rst, rstBar: rst.querySelector("u"), stb: hud.querySelector("#rc-stb"), cad: hud.querySelector("#rc-cad"), gear: hud.querySelector("#rc-gear"), gearb: hud.querySelector("#rc-gearb"), pw: hud.querySelector("#rc-pw"), strate: hud.querySelector("#rc-strate"), posr: hud.querySelector("#rc-posr"), posn: hud.querySelector("#rc-posn"), post: hud.querySelector("#rc-post"), posg: hud.querySelector("#rc-posg"), gutw: hud.querySelector("#rc-gutw"), gut: hud.querySelector("#rc-gut"), gutl: hud.querySelector("#rc-gutl"), hp: hud.querySelector("#rc-hp") };
    for (const row of el.rows) (row._em = row.querySelector("em")), (row._fx = row.querySelector(".fx")), (row._hp = row.querySelector(".hp"));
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
  // スタートの信号と数字の場所(はじめと、画面の大きさが変わったときに決める)。かたまり(信号 + 数字)の「上」で決める:
  // 前は かたまりのまん中を画面の 30% に合わせていたので、数字が出たとたんに信号が上へ動き、背の低い画面では アイテムの枠と その下の文字にかぶっていた。
  // 数字が出ているときの かたまりのまん中が 30% に来る高さ。ただし、アイテムの枠(その下の文字まで)より上へは出さない
  function cdPos() {
    const hud = el.cd.offsetParent, sw = C.$("rc-slotw");
    if (!hud) return false;
    const nH = parseFloat(getComputedStyle(el.cdn).fontSize) || 190, lH = el.cd.firstElementChild ? el.cd.firstElementChild.offsetHeight : 58;
    let top = hud.clientHeight * 0.3 - (lH + 10 + nH) / 2;
    if (sw && sw.offsetHeight) top = Math.max(top, sw.offsetTop + sw.offsetHeight + 8);
    el.cd.style.top = Math.round(top) + "px";
    return true;
  }
  // カウントダウンの表示(毎コマ。変わったときだけ書きかえる)
  function cdHud() {
    if (!el) return;
    const L = el.last;
    const show = cdT > 0 || cdT > -0.9;
    if (el.cd.hidden === show) el.cd.hidden = !show;
    if (!show) return;
    const n = cdT > 3 ? "" : cdT > 0 ? String(Math.ceil(cdT)) : "GO!";
    if ((L.cdW !== innerWidth || L.cdH !== innerHeight) && cdPos()) (L.cdW = innerWidth), (L.cdH = innerHeight);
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
    el.pb.style.width = Math.min(100, (100 * s.along) / RL).toFixed(1) + "%";
    el.tm.textContent = fmtT(rt);
    const rk = M.dnf ? "x" : rank;
    if (L.rank !== rk) {
      el.pos.textContent = M.dnf ? "脱落" : rank;
      el.big.style.color = M.dnf ? "#8a8a94" : RCOL[rank - 1] || "#fff";
      el.big.classList.toggle("dnf", M.dnf);
      if (L.rank) el.big.classList.remove("pop"), void el.big.offsetWidth, el.big.classList.add("pop");
      L.rank = rk;
    }
    // ガッツ(当たると減る。0で転ぶ)とハート(残り)
    const gw = M.dnf ? 0 : Math.round(M.gut), gl = M.dnf ? 0 : Math.round(Math.max(M.gut, M.gutLag));
    if (L.gw !== gw) {
      if (L.gw != null && gw < L.gw) el.gutw.classList.remove("hit"), void el.gutw.offsetWidth, el.gutw.classList.add("hit");
      L.gw = gw;
      el.gut.style.width = gw + "%";
      el.gut.style.background = gw > 50 ? "#7dffb0" : gw > 25 ? "#ffd23d" : "#ff5a5a";
    }
    if (L.gl !== gl) (L.gl = gl), (el.gutl.style.width = gl + "%");
    const hk = M.dnf ? "x" : M.hearts;
    if (L.hk !== hk) {
      L.hk = hk;
      el.hp.innerHTML = M.dnf ? "脱落" : "♥".repeat(M.hearts) + `<q>${"♥".repeat(Math.max(0, HEART0 - M.hearts))}</q>`;
      el.hp.classList.toggle("dnf", M.dnf);
    }
    // アイテム枠: ルーレット中はアイコンを次々に替える
    let key = M.item, rolling = rollT > 0;
    const bigEnd = rolling && rollBig && rollT < 0.85; // 逆転アイテムが当たるとき: 最後は逆転アイテムだけが回る
    if (rolling) key = bigEnd ? BIGK[(rollIx = (rollIx + 1) % BIGK.length)] : KEYS[(rollIx = (rollIx + 1) % KEYS.length)];
    const bigNow = bigEnd || (!rolling && !!M.item && !!ITEMS[M.item].big);
    if (L.bigNow !== bigNow) (L.bigNow = bigNow), el.slot.classList.toggle("big", bigNow), bigEnd && snd("roll");
    const sig = (key || "") + (rolling ? "r" : "");
    if (L.sig !== sig) {
      const got = L.sig && L.sig.endsWith("r") && !rolling && M.item;
      L.sig = sig;
      el.ic.innerHTML = key ? ITEMS[key].ic : "";
      el.slot.style.color = key ? ITEMS[key].col : "#7fe0ff";
      el.slot.classList.toggle("roll", rolling);
      el.slot.classList.toggle("has", !!M.item && !rolling);
      if (got) el.slot.classList.remove("got", "jack"), void el.slot.offsetWidth, el.slot.classList.add(ITEMS[M.item].big ? "jack" : "got");
      el.iname.textContent = rolling ? (bigEnd ? "★ 逆転チャンス…" : "ルーレット…") : M.item ? (ITEMS[M.item].big ? "★ " : "") + ITEMS[M.item].name : "アイテムなし";
      el.iname.style.color = M.item && !rolling ? ITEMS[M.item].col : "#fff";
      if (el.use) el.use.classList.toggle("has", !!M.item && !rolling);
    }
    // 順位の一覧: 行を順位の位置へ動かす(CSS のアニメーション)
    const order = R.slice().sort(byRank);
    for (let k = 0; k < order.length; k++) {
      const r = order[k], row = el.rows[R.indexOf(r)];
      const sig2 = k + (r.dnf ? "x" : "h" + r.hearts) + (r === M || r.dnf ? "" : r.along > M.along ? "+" + Math.round(r.along - M.along) : String(Math.round(r.along - M.along)));
      if (row._s === sig2) continue;
      row._s = sig2;
      row.style.transform = `translateY(${k * 27}px)`;
      row.children[0].textContent = r.dnf ? "−" : k + 1;
      row.children[0].style.color = r.dnf ? "#8a8a94" : RCOL[k] || "#fff";
      row.classList.toggle("dnf", r.dnf);
      const hk = r.dnf ? "x" : r.hearts;
      if (row._hk !== hk) (row._hk = hk), (row._hp.innerHTML = r.dnf ? "脱落" : "♥".repeat(r.hearts) + `<q>${"♥".repeat(Math.max(0, HEART0 - r.hearts))}</q>`);
      row._em.textContent = r === M || r.dnf ? "" : r.done ? "ゴール" : (r.along > M.along ? "+" : "") + Math.round(r.along - M.along) + "m";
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
    // 区間スプリントの時計・ミッション
    {
      const zg = zoneHud && zoneHud.g, zs = zg ? (s.t - zoneHud.t0).toFixed(1) : "";
      if (L.zone !== zs) {
        L.zone = zs;
        el.zone.hidden = !zg;
        if (zg) el.zone.innerHTML = `区間スプリント ${zs}秒<small>${zg.st.best ? `トップ ${zg.st.best.toFixed(2)}秒(${esc(zg.st.who.kind === "rival" ? short(zg.st.who.name) : zg.st.who.name)})` : "まだ記録なし: いちばん速ければ区間賞"}</small>`;
      }
      const ms = mission ? mission.r.name + Math.round((mission.end - M.along) / 5) : "";
      if (L.miss !== ms) {
        L.miss = ms;
        el.miss.hidden = !mission;
        if (mission) el.miss.innerHTML = `<b>ミッション</b> ${mission.corner ? "次の角" : "この先"}までに ${esc(mission.r.kind === "rival" ? short(mission.r.name) : mission.r.name)} を抜け<em>あと ${Math.max(0, mission.end - M.along).toFixed(0)}m</em>`;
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
    const mk = (M.wetT > 0 ? "💧ぬれ " : "") + (M.hotT > 0 ? "🔥あつい " : "") + (M.gustT > 0 ? "🍃かぜ " : "");
    // ゴールしたあと(流している間)は、何も出さない(操作は きかないので、「競り合い!」「ダッシュ!」などが残っていると おかしい)
    const st = M.done ? "" : M.dnf ? "脱落: 順位なしで走っています" : (mk ? mk + " " : "") + (M.shieldT > 0 ? `ウインドベスト ${M.shieldT.toFixed(0)}秒  ` : "") + (M.bellT > 0 ? `ベル ${M.bellT.toFixed(0)}秒  ` : "") + (M.imoT > 0 ? `焼きいも あと${M.imoT.toFixed(1)}秒! ぶつけて渡せ` : M.revT > 0 ? `あべこべ! ←→が逆 あと${M.revT.toFixed(1)}秒` : M.balT > 0 ? `でかふうせん: 空気の抵抗 ×3 あと${M.balT.toFixed(1)}秒` : M.towT > 0 ? `アシスト列車 あと ${M.towT.toFixed(1)}秒(当たらない)` : M.headT > 0 ? `向かい風… あと ${M.headT.toFixed(1)}秒` : M.jetT > 0 ? `峠おろし あと ${M.jetT.toFixed(1)}秒` : M.touch && !M.crash ? "競り合い! 相手の方へハンドルで押す" : M.wkT > 0 ? "バリケードに接触…" : M.windT > 0 ? (M.windDir > 0 ? "横風 →→" : "←← 横風") + (M.pos ? "(下ハンで流されにくい)" : "(下ハンにすると流されにくい)") : M.slickT > 0 ? "水たまり: すべる!" : M.tailT > 0 ? "追い風の区間(空気の抵抗 −35%)" : M.train >= 2 ? `トレイン ×${M.train + 1}(よく進む)` : M.boostT > 0 ? "ダッシュ!" : M.free && M.onRoad === false ? "道の外(少し遅い)" : M.drift ? "ドリフト…" : M.under > 1 ? "ふくらんでいる!" : draftOn ? "スリップストリーム…" : "");
    if (L.st !== st) (el.st.textContent = st), (L.st = st);
  }
  // 画面のまん中上の大きな文字(CRASH! / コースアウト! / HIT! / ラスト1km!)
  function shout(text, sub, col) {
    if (!el || !el.shout) return;
    shoutT = 1.5; // 文字が見えている間(アニメーションは 1.6秒)
    el.shout.innerHTML = `<b>${esc(text)}</b>${sub ? `<span>${esc(sub)}</span>` : ""}`;
    el.shout.style.color = col || "#fff";
    el.shout.classList.remove("in");
    void el.shout.offsetWidth;
    el.shout.classList.add("in");
    // 同じ場所に出ている文字は、この文字の間だけ ゆずる(文字どうしを重ねない):
    // 「OVERTAKE!」の見出しは消す(線と風の帯は そのまま)。背の低い画面では、区間スプリントの時計・カーブの知らせも同じ高さなので かくす。小さな知らせは、この文字の下へ
    if (typeof Overtake !== "undefined" && Overtake.hush) Overtake.hush();
    shoutClear(true);
    popsY();
  }
  // 大きな文字と同じ高さの表示(区間スプリントの時計・カーブの知らせ)を、文字の間だけ かくす / 戻す。背の高い画面では重ならないので、何もしない
  function shoutClear(on) {
    const hud = C && C.$("ct-hud");
    if (hud) hud.classList.toggle("rc-sh", !!on && el.shout.offsetTop < 250);
  }
  // 小さな知らせ(まん中の上。ct-pops)の高さ: 大きな文字が出ている間は、その下。ふだんは、CSS で決めた場所
  function popsY() {
    const box = C && C.$("ct-pops");
    if (!box) return;
    let top = "", b = 0;
    // +20: 知らせは、消えるまでに 17px ほど上へ動く(そのぶんも空ける)
    if (shoutT > 0 && el && el.shout) b = el.shout.offsetTop + el.shout.offsetHeight + 20;
    // 追い抜きの「OVERTAKE!」の見出しが、カーブの知らせを避けて下がっているときも、その下へ(js/overtake.js)
    const ob = typeof Overtake !== "undefined" && Overtake.headBottom ? Overtake.headBottom() : 0;
    if (ob) b = Math.max(b, ob + 20);
    if (b) {
      const base = (box.offsetParent ? box.offsetParent.clientHeight : innerHeight) * 0.34 + 18;
      if (b > base) top = Math.round(b) + "px";
    }
    if (box.style.top !== top) box.style.top = top;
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
  // 順位表のその選手の行を光らせて、しるしを出す(col: しるしの色。逆転アイテムは金色に光る)
  function rowFx(r, icon, col) {
    const row = el && el.rows[R.indexOf(r)];
    if (!row) return;
    row._fx.textContent = icon;
    row._fx.style.background = col || "";
    row._fx.style.boxShadow = col ? `0 0 12px ${col}` : "";
    row.classList.remove("hitfx", "bigfx");
    void row.offsetWidth;
    row.classList.add(col ? "bigfx" : "hitfx");
  }
  const esc = (x) => String(x).replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]);
  function pop(text, col) {
    const box = C && C.$("ct-pops");
    if (!box) return;
    // 大きな文字が出ている間は、その下に出す。文字が消えたあとは、前の知らせが残っていない時に、もとの高さへ戻す(出ている知らせを、途中で動かさない)
    if (shoutT > 0 || !box.children.length || (typeof Overtake !== "undefined" && Overtake.head && Overtake.head())) popsY();
    const d = document.createElement("div");
    d.className = "ct-pop";
    d.textContent = text;
    if (col) d.style.color = col;
    box.appendChild(d);
    while (box.children.length > 4) box.firstElementChild.remove();
    setTimeout(() => d.remove(), 1400);
  }
  // ゴールの画面の順位表の1行。右の欄は、ゴールした人はタイム・まだ走っている人は残りの距離・脱落は「脱落」
  const resT = (r, t0, L) => (r.dnf ? "脱落" : r.done ? fmtT(Math.max(0, r.ft - t0)) : `あと${Math.max(0, L - r.along).toFixed(0)}m`);
  const resRow = (r, i, M, t0, L) =>
    `<tr class="${r === M ? "me" : ""}${r.dnf ? " dnf" : ""} p${i + 1}"><td>${r.dnf ? "−" : i + 1 + "位"}</td><td><i style="background:${r.css}"></i>${esc(r.kind === "rival" ? short(r.name) : r.name)}${r.nKO ? `<small class="ko">倒した ${r.nKO}</small>` : ""}</td><td>${resT(r, t0, L)}</td></tr>`;
  // 表の並びのしるし(だれが何番目か・脱落・倒した数)。これが変わったら、表を作り直す
  const resKey = (list) => list.map((r) => R.indexOf(r) + (r.dnf ? "x" : "") + "k" + (r.nKO || 0)).join(",");
  let resOrd = "";
  // 自分がゴールしたあとも、レースは続く。結果の画面の順位表を、いまの順位・残りの距離・タイムに書き直す(hud() と同じ 0.1秒ごと)。
  // 前は、ゴールした瞬間の表のままで、あとからゴールした人も「あと37m」のままだった。新しくゴールした人の行は、少し光らせる
  function resLive() {
    const box = C && C.$ ? C.$("ct-result") : null,
      tb = box && !box.hidden ? box.querySelector("table.rc-res") : null;
    if (!tb) return;
    const list = R.slice().sort(byRank), M = R[0], t0 = goAt || 0, L = C.routeLen(), ord = resKey(list);
    if (ord !== resOrd) {
      // 並びが変わった(まだ走っている人どうしが入れかわった・脱落した): 表を作り直す
      resOrd = ord;
      tb.innerHTML = list.map((r, i) => resRow(r, i, M, t0, L)).join("");
      return;
    }
    // 並びは同じ: 右の欄の文字だけ書きかえる(行の光り方を途中で切らない)
    const trs = tb.rows;
    for (let i = 0; i < list.length && i < trs.length; i++) {
      const r = list[i], td = trs[i].cells[2], tx = resT(r, t0, L);
      if (!td || td.textContent === tx) continue;
      const fin = r.done && td.textContent.startsWith("あと");
      td.textContent = tx;
      if (fin) trs[i].classList.remove("nf"), void trs[i].offsetWidth, trs[i].classList.add("nf");
    }
  }
  // ゴールの画面(自分がゴールした時点で、まだ走っている人は今の位置の順。そのあとは resLive が書き直す)。{ rank, dnf, ko, title, html }
  // html: 大きな順位とタイム → 順位表 → 自分の走りの数(平均・最高の速さ、抜いた回数、当てた回数、倒した人数、残りのハート)
  function result() {
    if (!on || !R.length) return null;
    const s = C.sim, M = R[0];
    const t0 = goAt || 0;
    finished(M, s.t);
    const list = R.slice().sort(byRank);
    const L = C.routeLen();
    resOrd = resKey(list);
    const rows2 = list.map((r, i) => resRow(r, i, M, t0, L)).join("");
    const my = list.indexOf(M) + 1, kos = M.nKO ? ` ・ 倒した ${M.nKO}人` : "";
    if (el) el.cd.hidden = true;
    const rt = Math.max(0, M.ft - t0), dnf = !!M.dnf;
    // 見出し: 1位は金・2位は銀・3位は銅。脱落は灰色
    const head = dnf
      ? `<div class="rc-rhead dnf"><small>RETIRED</small><div class="rk"><b>脱落</b></div><div class="tm">ハートがなくなって脱落(順位なし) ・ ${R.length}人のレース</div></div>`
      : `<div class="rc-rhead p${Math.min(my, 4)}"><small>${my === 1 ? "WINNER" : my <= 3 ? "PODIUM" : "FINISH"}</small><div class="rk"><b>${my}</b><i>位</i><span>/ ${R.length}人</span></div><div class="tm">タイム <b>${fmtT(rt)}</b></div></div>`;
    // ゴールの瞬間の大きな文字(結果の画面は、少し間をおいて、この上に出る: css の rc-rin)
    if (!dnf) shout(my === 1 ? "優勝!" : "FINISH!", `${my}位 / ${R.length}人 ・ タイム ${fmtT(rt)}`, my === 1 ? "#ffd23d" : "#fff");
    // 残りのハート(なくした分は、同じ形のうすい色)
    const hearts = "♥".repeat(Math.max(0, M.hearts)) + `<s>${"♥".repeat(Math.max(0, HEART0 - M.hearts))}</s>`;
    const tile = (v, k, c) => `<div${c ? ` class="${c}"` : ""}><b>${v}</b><small>${k}</small></div>`;
    const tiles = `<div class="rc-rtiles">${dnf ? tile(M.nDown, "転んだ回数") : tile(((L / Math.max(1, rt)) * 3.6).toFixed(1), "平均 km/h")}${tile((tally.top * 3.6).toFixed(0), "最高 km/h")}${tile(tally.pass, "抜いた回数")}${tile(tally.hit, "当てた回数")}${tile(M.nKO, "倒した人数")}${tile(hearts, "残りのハート", "hp")}</div>`;
    return { rank: my, dnf, ko: M.nKO, title: dnf ? `レース 脱落 / ${R.length}人${kos}` : `レース ${my}位 / ${R.length}人${kos}`, html: `${head}<table class="rc-res">${rows2}</table>${tiles}` };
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
      else if ((k === "v" || k === "V") && !e.repeat && !e.ctrlKey && !e.metaKey && !e.altKey) cycleView(), e.preventDefault();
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
        // レースのページ(street.html)では、いつもレース。レースの設定は city_race_* に覚える(デュエルの設定とは別)
        cb.checked = window.CITY_MODE === "race" || localStorage.getItem("city_race") === "1";
        const k = localStorage.getItem("city_race_diff");
        if (df && DIFFS[k]) df.value = k;
      } catch (e) {}
      if (menu && df) menu.setDiff(df.value);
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
  // はじめの画面(street.html): 1 コース・2 バイク・3 強さ。バイクは、選んだ型の3Dの見本(回る)・性能の棒・ひとことの説明。
  // パソコンはキーボードだけで選べる(← → バイク、Tab で項目を移り、強さの所では ← → 、Enter でスタート)
  const DIFF_NOTE = {
    easy: "はじめての人に。ほかの選手はゆっくりめで、ミスも多い。表彰台をねらえる",
    normal: "いい勝負。アイテムと近道をうまく使えば、上位に入れる",
    hard: "ほかの選手が速く、うまい。押し合いにも強く、1位はなかなか取れない",
  };
  const BKEYS = Object.keys(BIKES);
  let menu = null;
  function setupUI() {
    const box = document.getElementById("ct-rsetup");
    if (!box) return;
    css();
    loadPick();
    box.innerHTML =
      `<div class="rs-stage"><canvas class="rs-cv" aria-hidden="true"></canvas><div class="rs-load">3Dの見本を用意しています…</div>` +
      `<button type="button" class="rs-arw l" aria-label="前のバイク" tabindex="-1">◀</button><button type="button" class="rs-arw r" aria-label="次のバイク" tabindex="-1">▶</button>` +
      `<div class="rs-name" aria-live="polite"><b></b><small></small></div></div>` +
      `<div class="rs-types" role="radiogroup" aria-label="バイクの型">${BKEYS.map((k) => `<button type="button" role="radio" data-t="${k}" title="${BIKES[k].name}(${BIKES[k].sub})"><b>${BIKES[k].tag}</b></button>`).join("")}</div>` +
      `<p class="rs-note"></p>` +
      `<div class="rs-bars">${STAT.map((n, i) => `<div class="rs-row"><span>${n}</span><i><u data-b="${i}"></u></i><em data-n="${i}"></em></div>`).join("")}</div>` +
      `<div class="rs-parts">${Object.keys(PARTS).map((k) => `<label>${PARTS[k].name}<select data-p="${k}">${Object.keys(PARTS[k].opts).map((o) => `<option value="${o}">${PARTS[k].opts[o][0]}</option>`).join("")}</select></label>`).join("")}` +
      `<label class="as">ハンドル補助<select id="ct-rassist"><option value="off">なし(自由に走る・近道も)</option><option value="on">あり(道に沿って自動で曲がる)</option></select></label></div>`;
    const upd = () => {
      const st = statsOf(pick), B = BIKES[pick.type];
      box.querySelectorAll("[data-t]").forEach((b) => {
        const on = b.dataset.t === pick.type;
        b.classList.toggle("on", on);
        b.setAttribute("aria-checked", on ? "true" : "false");
        b.tabIndex = on ? 0 : -1;
      });
      box.querySelectorAll("[data-b]").forEach((u) => {
        const i = +u.dataset.b, d = st[i] - B.st[i];
        u.style.width = (st[i] / 6) * 100 + "%";
        u.parentNode.classList.toggle("up", d > 0);
        u.parentNode.classList.toggle("dn", d < 0);
      });
      box.querySelectorAll("[data-n]").forEach((e) => (e.textContent = (+st[+e.dataset.n].toFixed(1)).toString()));
      box.querySelector(".rs-note").textContent = B.note;
      box.querySelector(".rs-name b").textContent = B.name;
      box.querySelector(".rs-name small").textContent = B.sub;
      box.querySelectorAll("[data-p]").forEach((s) => (s.value = pick[s.dataset.p]));
      Prev.show(pick.type);
      try {
        localStorage.setItem("city_race_bike", JSON.stringify(pick));
      } catch (e) {}
    };
    const stepBike = (d) => {
      const i = BKEYS.indexOf(pick.type);
      pick.type = BKEYS[(i + d + BKEYS.length) % BKEYS.length];
      upd();
    };
    box.addEventListener("click", (e) => {
      const b = e.target.closest("[data-t]");
      if (b) (pick.type = b.dataset.t), upd();
      const ar = e.target.closest(".rs-arw");
      if (ar) stepBike(ar.classList.contains("l") ? -1 : 1);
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
    // 3 強さ: 3つのボタン(隠した選択肢 #ct-rdiff と同じ値にする。走り始めるときは、そちらを読む)
    const df = document.getElementById("ct-rdiff"), dg = document.getElementById("rm-diff"), dn = document.getElementById("rm-dnote");
    const dKeys = Object.keys(DIFFS);
    const setDiff = (k, focus) => {
      if (!df || !DIFFS[k]) return;
      if (df.value !== k) (df.value = k), df.dispatchEvent(new Event("change"));
      if (dg)
        dg.querySelectorAll("[data-d]").forEach((b) => {
          const on = b.dataset.d === k;
          b.classList.toggle("on", on);
          b.setAttribute("aria-checked", on ? "true" : "false");
          b.tabIndex = on ? 0 : -1;
          if (on && focus) b.focus();
        });
      if (dn) dn.textContent = DIFF_NOTE[k] || "";
    };
    if (dg) {
      dg.innerHTML = dKeys.map((k, i) => `<button type="button" role="radio" data-d="${k}" class="d${i}"><b>${DIFFS[k].name}</b><span>${"★".repeat(i + 1)}${"☆".repeat(2 - i)}</span></button>`).join("");
      dg.addEventListener("click", (e) => {
        const b = e.target.closest("[data-d]");
        if (b) setDiff(b.dataset.d);
      });
    }
    // 1 コース: 出発と目的地を入れかえる・まっすぐ測った距離
    const fr = document.getElementById("ct-from"), to = document.getElementById("ct-to"), dist = document.getElementById("rm-dist");
    const showDist = () => {
      if (typeof World !== "undefined" && World.picked()) return; // 異世界のコースを選んでいる間は、その説明を出す(showWorld)
      if (!dist || !fr || !to || typeof City === "undefined" || !City.places) return;
      const L = City.places(), A = L[+fr.value], B = L[+to.value];
      if (!A || !B) return void (dist.textContent = "");
      const km = (Math.hypot((B.lat - A.lat) * 110.54, (B.lon - A.lon) * 111.32 * Math.cos((A.lat * Math.PI) / 180)) || 0);
      dist.innerHTML = A === B ? "出発と目的地が同じです" : `<b>${esc(A.name.replace(/^\S+ /, ""))}</b> → <b>${esc(B.name.replace(/^\S+ /, ""))}</b> ・ まっすぐ測って約 ${km.toFixed(1)}km(走る道は、もう少し長くなります)`;
    };
    if (fr && to) {
      fr.addEventListener("change", showDist);
      to.addEventListener("change", showDist);
      setTimeout(showDist, 0);
    }
    const sw = document.getElementById("rm-swap");
    if (sw && fr && to)
      sw.addEventListener("click", () => {
        const a = fr.value;
        fr.value = to.value;
        to.value = a;
        if (fr.onchange) fr.onchange({ target: fr });
        showDist();
      });
    // 走る世界: 実際の街(地図の道)か、異世界のコース(js/world.js。地図は読まない)。選んだものは、この端末に覚える
    const wb = document.getElementById("rm-world"), rt = document.getElementById("rm-route"), via = document.getElementById("ct-via");
    const showWorld = () => {
      if (!wb || typeof World === "undefined") return;
      const k = World.picked(), w = World.list().find((x) => x.key === k);
      wb.querySelectorAll("[data-w]").forEach((b) => (b.classList.toggle("on", b.dataset.w === k), b.setAttribute("aria-checked", b.dataset.w === k ? "true" : "false")));
      if (rt) rt.hidden = !!w;
      if (via) via.hidden = !!w;
      if (w && dist) dist.innerHTML = `<b>${esc(w.name)}</b> ・ ${esc(w.lead)}`;
      else showDist();
    };
    if (wb && typeof World !== "undefined") {
      wb.innerHTML =
        `<button type="button" role="radio" data-w=""><b>🗾 実際の街</b><span>地図の道</span></button>` +
        World.list().map((w) => `<button type="button" role="radio" data-w="${esc(w.key)}"><b>${esc(w.name)}</b><span>異世界</span></button>`).join("");
      wb.addEventListener("click", (e) => {
        const b = e.target.closest("[data-w]");
        if (b) World.pick(b.dataset.w), showWorld();
      });
      setTimeout(showWorld, 0);
    }
    // 操作の案内(マウスのある端末だけ)
    const keys = document.getElementById("rm-keys");
    if (keys && window.matchMedia && window.matchMedia("(pointer: fine)").matches)
      keys.innerHTML = `<kbd>←</kbd><kbd>→</kbd> バイク ・ <kbd>Tab</kbd> 項目を移る(強さは <kbd>←</kbd><kbd>→</kbd>) ・ <kbd>Enter</kbd> スタート`;
    menu = { upd, stepBike, setDiff, dKeys, df };
    // 3Dの見本
    Prev.init(box.querySelector(".rs-stage"));
    upd();
  }
  // はじめの画面のキーボード: ← → (A・D)でバイク、強さのボタンにいるときは強さ。Enter でスタート(ボタン・リンクの上では、それを押す)
  if (typeof window !== "undefined")
    window.addEventListener("keydown", (e) => {
      const st = document.getElementById("ct-setup");
      if (!menu || on || !st || st.hidden || e.ctrlKey || e.metaKey || e.altKey) return;
      const t = e.target, tag = (t && t.tagName) || "";
      if (/INPUT|SELECT|TEXTAREA/.test(tag)) return;
      const k = e.key, inD = !!(t && t.closest && t.closest("#rm-diff")), inT = !!(t && t.closest && t.closest(".rs-types"));
      const d = k === "ArrowLeft" || k === "a" || k === "A" || (k === "ArrowUp" && (inD || inT)) ? -1 : k === "ArrowRight" || k === "d" || k === "D" || (k === "ArrowDown" && (inD || inT)) ? 1 : 0;
      if (d) {
        e.preventDefault();
        if (inD) {
          const i = menu.dKeys.indexOf(menu.df.value);
          menu.setDiff(menu.dKeys[Math.max(0, Math.min(menu.dKeys.length - 1, i + d))], true);
        } else {
          menu.stepBike(d);
          if (inT) {
            const b = document.querySelector(`.rs-types [data-t="${pick.type}"]`);
            if (b) b.focus();
          }
        }
      } else if (k === "Enter" && !/BUTTON|^A$|SUMMARY/.test(tag)) {
        e.preventDefault();
        const go = document.getElementById("ct-go");
        if (go && !go.disabled) go.click();
      }
    });
  // 選んだバイクの3Dの見本: ほかの選手と同じ作り(js/city.js の City.menuBike)。ゆっくり回りながら、ペダルをこぐ。
  // 自分の色(オレンジのジャージ・紺のフレーム)で、型ごとの形(パイプ・リムの高さ・ハンドル)が分かる。始めたら(はじめの画面が消えたら)捨てる
  const Prev = (() => {
    const LOOK = { kit: 0xff8a1f, acc: 0xffffff, frame: 0x1b2f6b, shoe: 0xf2f2f2, h: 1.76, wt: 1 };
    let rd = null, sc = null, cam = null, turn = null, stage = null, cv = null, ld = null, raf = 0, last = 0, want = "", cur = null, failed = false, W = 0, H = 0, ang = -0.65;
    const ms = new Map(); // 型 → { p: Promise, m: 見本 }
    const ride = { sp: false, grip: 0, dyn: { stand: 0 } };
    function init(el) {
      if (rd || failed || !el) return;
      stage = el;
      cv = el.querySelector("canvas");
      ld = el.querySelector(".rs-load");
      const THREE = window.THREE;
      if (!THREE || typeof City === "undefined" || !City.menuBike) return fail();
      try {
        rd = new THREE.WebGLRenderer({ canvas: cv, antialias: true, alpha: true, powerPreference: "low-power" });
      } catch (e) {
        return fail();
      }
      rd.setPixelRatio(Math.min(2, window.devicePixelRatio || 1));
      rd.outputEncoding = THREE.sRGBEncoding;
      rd.toneMapping = THREE.ACESFilmicToneMapping;
      rd.toneMappingExposure = 1.0;
      rd.setClearColor(0x000000, 0);
      sc = new THREE.Scene();
      cam = new THREE.PerspectiveCamera(24, 16 / 9, 0.1, 40);
      // ショールームのような光: 上からの主な光・横からの青い光・後ろからの縁の光と、写り込む周りの景色(空と床のグラデーション)
      sc.add(new THREE.HemisphereLight(0xdfe8ff, 0x302820, 0.45));
      const key = new THREE.DirectionalLight(0xfff2e0, 1.5);
      key.position.set(2.2, 4, 3);
      const fill = new THREE.DirectionalLight(0x9cc0ff, 0.55);
      fill.position.set(-3, 2, 1.5);
      const rim = new THREE.DirectionalLight(0xffd0a0, 0.9);
      rim.position.set(-1, 2.5, -3.5);
      sc.add(key, fill, rim);
      try {
        const ec = document.createElement("canvas");
        (ec.width = 64), (ec.height = 32);
        const x = ec.getContext("2d"), gr = x.createLinearGradient(0, 0, 0, 32);
        gr.addColorStop(0, "#5a6f90");
        gr.addColorStop(0.47, "#e9edf2");
        gr.addColorStop(0.53, "#5a5048");
        gr.addColorStop(1, "#1a1816");
        x.fillStyle = gr;
        x.fillRect(0, 0, 64, 32);
        const et = new THREE.CanvasTexture(ec);
        et.mapping = THREE.EquirectangularReflectionMapping;
        et.encoding = THREE.sRGBEncoding;
        const pm = new THREE.PMREMGenerator(rd);
        sc.environment = pm.fromEquirectangular(et).texture;
        pm.dispose();
        et.dispose();
      } catch (e) {}
      // 足もとの丸い影と、光る輪(台)
      const fc = document.createElement("canvas");
      (fc.width = 256), (fc.height = 256);
      const g2 = fc.getContext("2d"), rg = g2.createRadialGradient(128, 128, 8, 128, 128, 128);
      rg.addColorStop(0, "rgba(0,0,0,.62)");
      rg.addColorStop(0.55, "rgba(0,0,0,.28)");
      rg.addColorStop(0.86, "rgba(255,154,46,.0)");
      rg.addColorStop(0.93, "rgba(255,154,46,.55)");
      rg.addColorStop(1, "rgba(255,154,46,0)");
      g2.fillStyle = rg;
      g2.fillRect(0, 0, 256, 256);
      const ft = new THREE.CanvasTexture(fc);
      ft.encoding = THREE.sRGBEncoding;
      const floor = new THREE.Mesh(new THREE.PlaneGeometry(2.6, 2.6), new THREE.MeshBasicMaterial({ map: ft, transparent: true, depthWrite: false }));
      floor.rotation.x = -Math.PI / 2;
      floor.position.y = 0.002;
      sc.add(floor);
      turn = new THREE.Group();
      sc.add(turn);
      // はじめの画面が消えたら(走り始めたら)捨てる
      const st = document.getElementById("ct-setup");
      if (st && window.MutationObserver) new MutationObserver(() => st.hidden && dispose()).observe(st, { attributes: true, attributeFilter: ["hidden"] });
      document.addEventListener("visibilitychange", () => !document.hidden && kick());
      window.addEventListener("resize", kick);
      kick();
    }
    function fail() {
      failed = true;
      if (stage) stage.classList.add("no3d");
      if (ld) ld.textContent = "この端末では3Dの見本を出せません";
    }
    function show(type) {
      want = type;
      if (!rd) return;
      let e = ms.get(type);
      if (!e) {
        e = { m: null, p: City.menuBike(Object.assign({ bike: type }, LOOK)) };
        ms.set(type, e);
        e.p.then((m) => {
          if (!rd) return;
          e.m = m;
          if (!m) {
            if (![...ms.values()].some((x) => x.m)) fail();
            return;
          }
          m.obj.position.set(-0.12, 0, 0); // 前後のまん中を回る軸に
          if (want === type) place(e);
        });
      }
      if (e.m) place(e);
      else if (ld) (ld.hidden = false), (ld.textContent = cur ? "読み込み中…" : "3Dの見本を用意しています…");
      kick();
    }
    function place(e) {
      if (cur === e.m) return;
      if (cur) turn.remove(cur.obj);
      cur = e.m;
      turn.add(cur.obj);
      if (ld) ld.hidden = true;
      stage.classList.add("on");
      // 型を替えたときは、少しはずむ
      turn.userData.pop = 1;
      kick();
    }
    function kick() {
      if (!rd || raf || document.hidden) return;
      last = performance.now();
      raf = requestAnimationFrame(loop);
    }
    function loop(now) {
      raf = 0;
      const st = document.getElementById("ct-setup");
      if (!rd || !st || st.hidden || document.hidden) return;
      const dt = Math.min(0.05, Math.max(0, (now - last) / 1000));
      last = now;
      const w = stage.clientWidth, h = stage.clientHeight;
      if (w && h && (w !== W || h !== H)) {
        (W = w), (H = h);
        rd.setSize(w, h, false);
        cam.aspect = w / h;
        // 乗り手とバイクが、縦(高さ 約1.5m)にも横(回ると長さ 約1.8m)にも入るように
        const fv = (cam.fov * Math.PI) / 360, fh = Math.atan(Math.tan(fv) * cam.aspect), dist = Math.max(1.02 / Math.tan(fv), 1.12 / Math.tan(fh));
        cam.position.set(0, 0.84 + dist * 0.1, dist);
        cam.lookAt(0, 0.82, 0);
        cam.updateProjectionMatrix();
      }
      const slow = window.matchMedia && window.matchMedia("(prefers-reduced-motion: reduce)").matches;
      ang += dt * (slow ? 0.18 : 0.42);
      turn.rotation.y = ang;
      const pp = turn.userData.pop || 0;
      if (pp > 0) (turn.userData.pop = Math.max(0, pp - dt * 3)), turn.scale.setScalar(1 + Math.sin(pp * Math.PI) * 0.04);
      if (cur) cur.pose(dt * 8.5, dt * 26, ride);
      rd.render(sc, cam);
      raf = requestAnimationFrame(loop);
    }
    function dispose() {
      if (!rd) return;
      if (raf) cancelAnimationFrame(raf), (raf = 0);
      // 形と材質はレースのほかの選手と共用しているので捨てない(描き先だけ捨てる)
      if (cur) turn.remove(cur.obj);
      cur = null;
      try {
        rd.dispose();
        rd.forceContextLoss();
      } catch (e) {}
      rd = null;
    }
    return { init, show, dispose, _st: () => ({ rd: !!rd, cur: !!cur, want, failed, n: ms.size }) };
  })();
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
        case "jack": // 逆転アイテムが当たった・使われた: ファンファーレ
          [659, 784, 988, 1319].forEach((f, i) => tone(a, t + i * 0.07, f, f, i === 3 ? 0.5 : 0.1, "square", 0.07 * v));
          [330, 494, 659].forEach((f) => tone(a, t + 0.21, f, f, 0.5, "triangle", 0.07 * v));
          noise(a, t + 0.21, 0.6, "highpass", 3000, 7000, 0.12 * v, 0.5);
          break;
        case "roll": // 逆転アイテムのルーレットの最後: ドラムロール
          for (let i = 0; i < 9; i++) noise(a, t + i * 0.085, 0.05, "bandpass", 420, 300, 0.22 * v, 2);
          break;
        case "whoosh": // 風の区間に入った: ヒューッ
          noise(a, t, 0.8, "bandpass", 400, 1500, 0.32 * v, 1.4);
          break;
        case "clank": // バリケードに当たった: ガシャン
          tone(a, t, 520, 470, 0.16, "square", 0.06 * v);
          tone(a, t, 1240, 1180, 0.22, "triangle", 0.1 * v);
          noise(a, t, 0.2, "highpass", 2500, 5000, 0.25 * v, 1);
          break;
        case "feed": // 補給の袋を受け取った: ガサッ + 上がる2音
          noise(a, t, 0.16, "bandpass", 1400, 900, 0.3 * v, 1.2);
          tone(a, t + 0.08, 660, 660, 0.1, "triangle", 0.18 * v);
          tone(a, t + 0.16, 990, 990, 0.18, "triangle", 0.18 * v);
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
        case "mirror": // あべこべミラー: 下がって上がる、きらきらした音
          tone(a, t, 1700, 420, 0.22, "triangle", 0.12 * v);
          tone(a, t + 0.16, 420, 1700, 0.24, "triangle", 0.12 * v);
          noise(a, t, 0.4, "highpass", 4000, 7000, 0.12 * v, 0.6);
          break;
        case "bell": // やまびこベル: カーン(少しおくれて、小さなこだま)
          for (const [d, k] of [[0, 1], [0.28, 0.35]]) {
            tone(a, t + d, 1320, 1316, 1.1, "sine", 0.16 * v * k);
            tone(a, t + d, 1985, 1980, 0.8, "sine", 0.09 * v * k);
            tone(a, t + d, 3310, 3300, 0.45, "sine", 0.05 * v * k);
          }
          break;
        case "inflate": // ふうせんがふくらむ
          tone(a, t, 190, 520, 0.45, "sine", 0.13 * v);
          noise(a, t, 0.4, "bandpass", 500, 1400, 0.12 * v, 2);
          break;
        case "bpop": // ふうせんが割れる: パン
          noise(a, t, 0.12, "highpass", 1400, 400, 0.6 * v, 0.8);
          tone(a, t, 300, 90, 0.08, "square", 0.1 * v);
          break;
        case "fire": // ねずみ花火に火がつく: シュルシュル
          noise(a, t, 0.7, "bandpass", 2800, 5200, 0.3 * v, 3);
          tone(a, t, 1700, 2600, 0.6, "triangle", 0.04 * v);
          break;
        case "bang": // ねずみ花火が当たった: パパン
          noise(a, t, 0.18, "lowpass", 5000, 600, 0.7 * v, 0.7);
          for (let i = 0; i < 4; i++) noise(a, t + 0.06 + i * 0.07, 0.05, "highpass", 2500, 1500, 0.35 * v, 1);
          break;
        case "atsu": // 焼きいも: ジュワッ
          noise(a, t, 0.5, "highpass", 4200, 2400, 0.3 * v, 1);
          tone(a, t, 900, 300, 0.3, "sawtooth", 0.05 * v);
          break;
        case "toss": // 焼きいもを渡した: ポンッ
          tone(a, t, 520, 940, 0.1, "triangle", 0.15 * v);
          noise(a, t, 0.06, "bandpass", 1400, 1000, 0.15 * v, 2);
          break;
        case "kuji": // おみくじの箱をふる: カラカラ
          for (let i = 0; i < 4; i++) noise(a, t + i * 0.06, 0.05, "bandpass", 1900, 1500, 0.3 * v, 3);
          break;
        case "combo": // コンボ: 数が増えるほど高くなる2音(vol に 2〜4 のコンボ数を入れる。音量は一定)
          {
            const n = Math.max(2, Math.min(5, vol)), f = 660 * Math.pow(1.122, n * 2);
            tone(a, t, f, f, 0.07, "square", 0.06);
            tone(a, t + 0.06, f * 1.5, f * 1.5, 0.16, "triangle", 0.16);
          }
          break;
        case "ko": // 転倒させた: 重い一撃と、鐘
          tone(a, t, 120, 40, 0.35, "sine", 0.6 * v);
          noise(a, t, 0.35, "lowpass", 2200, 200, 0.5 * v, 0.8);
          [523, 659, 784, 1046].forEach((f, i) => tone(a, t + 0.12 + i * 0.07, f, f, 0.3, "triangle", 0.12 * v));
          break;
        case "elim": // 脱落: 下がっていく3音と、低い響き
          [392, 330, 262].forEach((f, i) => tone(a, t + i * 0.16, f, f * 0.98, 0.3, "triangle", 0.18 * v));
          tone(a, t + 0.5, 98, 70, 0.9, "sine", 0.35 * v);
          break;
        case "react": // 反応(湯けむり・大破裂など): はじける音と、上がるうなり
          noise(a, t, 0.5, "bandpass", 600, 4000, 0.55 * v, 1.2);
          tone(a, t, 220, 880, 0.35, "sawtooth", 0.07 * v);
          tone(a, t + 0.18, 1320, 1760, 0.25, "triangle", 0.12 * v);
          break;
        case "boom": // 大破裂: ドカン
          tone(a, t, 90, 30, 0.6, "sine", 0.8 * v);
          noise(a, t, 0.7, "lowpass", 3000, 150, 0.8 * v, 0.6);
          break;
        // ---- 落ちてくる物(js/hazard.js) ----
        case "hzwarn": // 自分の先に落ちてくる: 短い警報(2回)
          [0, 0.12].forEach((d) => tone(a, t + d, 1046, 880, 0.08, "square", 0.055 * v));
          break;
        case "meteor": // 隕石が落ちてくる: 高い所から下がってくる風切り音(近づくほど大きくなる。2.5秒)
          {
            const dur = 2.5, src = a.ac.createBufferSource(), f = a.ac.createBiquadFilter(), g = a.ac.createGain(), o = a.ac.createOscillator(), g2 = a.ac.createGain();
            (src.buffer = a.noise), (src.loop = true), (f.type = "bandpass"), (f.Q.value = 2.2);
            f.frequency.setValueAtTime(2600, t), f.frequency.exponentialRampToValueAtTime(260, t + dur);
            g.gain.setValueAtTime(0.0001, t), g.gain.exponentialRampToValueAtTime(0.5 * v, t + dur - 0.05), g.gain.exponentialRampToValueAtTime(0.0001, t + dur + 0.08);
            src.connect(f).connect(g).connect(a.out);
            src.start(t), src.stop(t + dur + 0.1);
            (o.type = "sawtooth"), o.frequency.setValueAtTime(700, t), o.frequency.exponentialRampToValueAtTime(110, t + dur);
            g2.gain.setValueAtTime(0.0001, t), g2.gain.exponentialRampToValueAtTime(0.045 * v, t + dur - 0.05), g2.gain.exponentialRampToValueAtTime(0.0001, t + dur + 0.08);
            o.connect(g2).connect(a.out);
            o.start(t), o.stop(t + dur + 0.1);
          }
          break;
        case "impact": // 隕石が落ちた: 地ひびきと、はじける音、ぱらぱら落ちる かけら
          tone(a, t, 72, 24, 0.95, "sine", 0.9 * v);
          noise(a, t, 0.95, "lowpass", 2600, 90, 0.9 * v, 0.6);
          noise(a, t, 0.1, "highpass", 3200, 1400, 0.35 * v, 0.8);
          for (let i = 0; i < 5; i++) noise(a, t + 0.22 + i * 0.09, 0.05, "bandpass", 1500 - i * 150, 800, 0.2 * v, 2);
          break;
        case "thud": // 落石が道に落ちた: ドスン
          tone(a, t, 96, 40, 0.24, "sine", 0.6 * v);
          noise(a, t, 0.2, "lowpass", 900, 150, 0.5 * v, 0.8);
          break;
        case "crack": // 岩が砕けた: バキッ、ぱらぱら
          noise(a, t, 0.12, "bandpass", 2200, 700, 0.6 * v, 1.2);
          tone(a, t, 180, 60, 0.16, "square", 0.1 * v);
          for (let i = 0; i < 3; i++) noise(a, t + 0.07 + i * 0.05, 0.05, "highpass", 1800, 1200, 0.22 * v, 1);
          break;
        case "splat": // 溶岩が落ちた: ベチャッ、ジュウ
          noise(a, t, 0.28, "lowpass", 1400, 220, 0.6 * v, 1);
          tone(a, t, 240, 70, 0.22, "sine", 0.28 * v);
          noise(a, t + 0.05, 0.4, "highpass", 3800, 2200, 0.14 * v, 1);
          break;
        case "blub": // 溶岩が はね上がる: ボコッ
          tone(a, t, 120, 360, 0.2, "sine", 0.3 * v);
          tone(a, t + 0.11, 200, 520, 0.15, "sine", 0.16 * v);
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
    settle,
    frame,
    camKick: () => (on && R[0] && R[0].boostT > 0 ? Math.min(1, R[0].boostT * 2) : 0), // ダッシュの強さ(0〜1)。後ろから追うカメラを少し引くのに使う
    result,
    after,
    on: () => on,
    restart,
    waiting: () => on && (!started || cdT > 0), // スタートの合図の前か(描く準備を先に済ませるのに使う)
    held: () => on && (!started || cdT === 4), // 合図がまだ動き出していないか(スタート地点の道などが、できあがるのを待っている間)
    // 工事の車線規制: その場所で、左の端からどこまでふさがっているか(走る線から右へ何m。なければ -99)。city.js の車が右へよける
    block: (al) => (on && gims.length ? worksEdge(al) : -99),
    yieldV,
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
    _st: () => ({ nMake, R, rows, pads, cones, shots, fires, rank, rollT, draftT, input, raceT, diff: diffKey, cdT, D, assist, pick, dbg, gims, loose, mission, zoneHud, bends, secs, deco, dst }),
    _assist: (v) => (assist = !!v),
    _pos: (a, sd) => C.riderPos(a, sd),
    _bike: (k) => BIKES[k] && R.length && ((R[0].bike = k), (R[0].bk = perfOf(BIKES[k].st))),
    _crash: (i, kind, dir) => R[i] && crashStart(R[i], kind || "out", dir || 1),
    drive,
    near: nearMiss,
    BIKES,
    _choose: (rk, gap) => choose(rk, gap),
    _diff: (k) => DIFFS[k] && ((diffKey = k), (D = DIFFS[k]), aim(), true), // 試験用(いたい場所も、その強さのものにする)
    _give: (k) => R.length && ((R[0].item = k), (rollT = 0)),
    _drop: (i) => R[i] && dropItem(R[i], true),
    _hit: (i, kind, by) => R[i] && hit(R[i], kind, by == null ? null : R[by]),
    _dmg: (i, n, by) => R[i] && dmg(R[i], n, by == null ? null : R[by], "test"),
    _mark: (i, mk, by) => R[i] && mark(R[i], mk, by == null ? null : R[by]),
    use: useMine,
    _rig: (k) => (rig = k),
    // 試験用: 今の位置でスタートの列に並び直して、カウントダウンからやり直す
    _grid() {
      const s = C.sim;
      for (let i = 2; i < R.length; i++) (R[i].along = s.along + 4 + 4 * (2 - Math.floor((i - 2) / 2))), (R[i].side = (i - 2) % 2 ? 1.3 : 0.15), (R[i].v = 0), (R[i].prevRel = null);
      for (const r of R) Object.assign(r, { go: false, st: 1, sprOn: false, sprT: 0, item: null, boostT: 0, wobT: 0, shieldT: 0, draftT: 0, draftCD: 0, done: false, ft: 0, finT: null, passDir: 0, revT: 0, imoT: 0, imoBy: null, imoFrom: null, balT: 0, balD: false, bellT: 0 });
      for (const r of R) Object.assign(r, { gut: GUT0, gutLag: GUT0, gutHold: 0, hearts: HEART0, dnf: false, dnfAt: 0, nKO: 0, nDown: 0, lastBy: null, lastByT: -99, cmb: 0, cmbT: 0, wetT: 0, hotT: 0, gustT: 0, dragT: 0, fogT: 0 }), drawTag(r);
      for (const f of fires) f.on = false;
      for (const c of steams) c.on = false;
      (fx2.length = 0), (nElim = 0), (gutFlash = 0), (dst = { rx: {}, down: {}, cmb: [0, 0, 0, 0, 0], dm: {}, dmMe: 0 }), (tally = { pass: 0, top: 0, hit: 0 }), (aftT = 0), (nFin = 0), (toldRk = 0);
      s.rAlong = s.along;
      (R[1].along = s.along), (R[1].v = 0), (R[1].side = R[1].tSide = 1.1), (R[1].prevRel = null);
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
